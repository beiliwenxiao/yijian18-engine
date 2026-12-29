/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import {
  createBlueprintRegistry,
  resolveBlueprintCosts,
  evaluateBlueprintRequires,
  toLedgerResourceKey
} from '../../../src/core/blueprint/BuildingBlueprints.js';
import {
  planMultiSourceTransfer,
  CAMP_TRANSPORT_LABELS,
  resourceLabel,
  formatResourceEntries
} from '../../../src/systems/MultiSourceDispatch.js';

/**
 * 固定工位/任务建成建筑 ↔ 蓝图对象去重映射（对比叠加）：
 * 任务流程已经把这类建筑建出来的，蓝图布局套用时跳过同名对象，不重复生成；
 * 键 = 任务/工位建筑键（S10 四件套 siteKey），值 = 蓝图对象键（blueprintObjectKey）。
 */
const TASK_BUILT_BLUEPRINT_SKIP_KEYS = Object.freeze({
  campfire: ['camp-fire'],
  arrowTower: ['camp-arrow-tower-1']
});

/**
 * CampUpgradeTransportFlow - 营地升级与粮草运输子模块（B3-13 从 CampFoundationFlow 抽出）。
 *
 * 覆盖：营地升级快照/费用与紧急升级判定、升级申请（本区/远程/自动运输线）、升级内容落地与等级演出、
 * 蓝图实例对账与剧情等级同步、自动运输路线登记与持久化、手动运输与劫掠结算提示、逐帧自动运输推进。
 * 状态字段（_autoTransportRoutes、_campUpgradeBusy、_campUpgradePerformance 等）全部保留在宿主 CampFoundationFlow：
 * 本类通过注入的 `host` 引用读写宿主字段并调回宿主既有方法，原类保留同名薄委托以兼容全部外部与内部调用。
 */
export class CampUpgradeTransportFlow {
  /** @param {CampFoundationFlow} host 营地基础 Flow 宿主 */
  constructor(host) {
    this.host = host;
  }

  /** 解析建筑蓝图来源并缓存只读注册表（不修改源数据）。 */
  _getBlueprintRegistry() {
    const host = this.host;
    let source = typeof host._blueprintSource === 'function' ? host._blueprintSource() : host._blueprintSource;
    if (!source) {
      const project = host.scene.gameLoader?.project || null;
      source = project?.buildingBlueprints || project?.blueprints || null;
    }
    if (!source) return null;
    if (host._blueprintSourceCache === source && host._blueprintRegistry) return host._blueprintRegistry;
    host._blueprintSourceCache = source;
    host._blueprintRegistry = createBlueprintRegistry(source);
    return host._blueprintRegistry;
  }

  /** 升级消耗与缺口（按蓝图 requiredResources 逐项对照营地仓）。 */
  _campUpgradeCostState(camp, blueprint) {
    const host = this.host;
    const costs = resolveBlueprintCosts(blueprint?.requiredResources).map(entry => {
      const have = host._campResourceHave(camp, entry.key);
      return { ...entry, have, missing: Math.max(0, entry.quantity - have) };
    });
    const missingTotal = costs.reduce((sum, entry) => sum + entry.missing, 0);
    return { costs, missingTotal };
  }

  /** 紧急调拨资格：军团断粮/濒饿或士气低于阈值（缺省 50）。 */
  isCampUpgradeEmergencyEligible(campId = null) {
    const host = this.host;
    const ledger = host.scene.foodLedgerSystem;
    const id = host._resolveCampId(campId);
    const camp = ledger?.getCamp?.(id) || null;
    const armyId = camp?.ownerArmyId || host._getPlayerArmyId?.() || null;
    const army = armyId && ledger?.getArmy ? ledger.getArmy(armyId) : null;
    if (!army) return false;
    const state = String(army.supply?.state || '');
    const starved = army.supply?.starved === true || state === 'empty' || state === 'collapse';
    const morale = Number(army.morale);
    const lowMorale = Number.isFinite(morale) && morale < Number(host.campUpgradeConfig.emergencyMoraleThreshold);
    return starved || lowMorale;
  }

  /** 远程调拨/一键调度的运费（铜钱）：基础 + 每缺 1 单位加价。 */
  computeCampTransportFee(missingTotal = 0) {
    const host = this.host;
    const base = Math.max(0, Math.floor(Number(host.campUpgradeConfig.transportFeeBase) || 0));
    const perUnit = Math.max(0, Number(host.campUpgradeConfig.transportFeePerUnit) || 0);
    return Math.max(0, Math.ceil(base + Math.max(0, Number(missingTotal) || 0) * perUnit));
  }

  /**
   * 扣运费（铜钱）：优先玩家背包 currency.copper，其次营地仓 copper，最后可用粮草抵扣。
   * 紧急调拨不因费用不足阻断升级（尽量扣，返回实际扣缴）。
   */
  _chargeCampTransportFee(fee, campId, operationId = null, { allowCampFoodFallback = true } = {}) {
    const host = this.host;
    let remaining = Math.max(0, Math.floor(Number(fee) || 0));
    if (remaining <= 0) return { ok: true, paid: 0, source: 'none' };
    const ledger = host.scene.foodLedgerSystem;
    if (operationId && ledger?.appliedOperations?.has?.(operationId)) {
      return { ok: true, paid: 0, source: 'idempotent', idempotent: true };
    }
    let paid = 0;
    const inventory = host.scene.playerEntity?.getComponent?.('inventory');
    if (inventory?.removeItem) {
      const removed = Math.max(0, Math.floor(Number(inventory.removeItem('currency.copper', remaining)) || 0));
      paid += removed;
      remaining -= removed;
    }
    const id = host._resolveCampId(campId);
    // 个人钱包铜钱（stats.gold）与军饷账本（inventory.ledger['currency.copper']）——实物铜钱道具通常不入格
    const stats = host.scene.playerEntity?.getComponent?.('stats');
    if (remaining > 0 && stats && Number(stats.gold) > 0) {
      const gold = Math.max(0, Math.floor(Number(stats.gold) || 0));
      const take = Math.min(gold, remaining);
      stats.gold = gold - take;
      paid += take;
      remaining -= take;
    }
    if (remaining > 0 && inventory?.getLedgerCount && inventory?.removeLedger) {
      const ledgerCopper = Math.max(0, Math.floor(Number(inventory.getLedgerCount('currency.copper')) || 0));
      const take = Math.min(ledgerCopper, remaining);
      if (take > 0 && inventory.removeLedger('currency.copper', take) !== false) {
        paid += take;
        remaining -= take;
      }
    }
    if (remaining > 0 && ledger?.takeFromCamp) {
      const camp = ledger.getCamp?.(id);
      const copper = Math.max(0, Math.floor(Number(camp?.stock?.copper) || 0));
      if (copper > 0) {
        const take = Math.min(copper, remaining);
        const taken = ledger.takeFromCamp({
          campId: id,
          entries: { copper: take },
          operationId: operationId ? `${operationId}:copper` : null
        });
        if (taken?.ok === true) {
          paid += take;
          remaining -= take;
        }
      }
    }
    if (allowCampFoodFallback !== false && remaining > 0 && ledger?.takeFromCamp) {
      const camp = ledger.getCamp?.(id);
      const food = Math.max(0, Math.floor(Number(camp?.stock?.food) || 0));
      if (food > 0) {
        const take = Math.min(food, remaining);
        const taken = ledger.takeFromCamp({
          campId: id,
          entries: { food: take },
          operationId: operationId ? `${operationId}:food` : null
        });
        if (taken?.ok === true) {
          paid += take;
          remaining -= take;
        }
      }
    }
    if (operationId && ledger?.appliedOperations) ledger.appliedOperations.add(operationId);
    return { ok: true, paid, shortfall: remaining, source: paid > 0 ? 'deducted' : 'none' };
  }

  /**
   * 某营地升级快照（CampBuildPanel 升级行数据源）。
   * @param {{campId?:string}} [options]
   */
  getCampUpgradeSnapshot({ campId = null } = {}) {
    const host = this.host;
    const ledger = host.scene.foodLedgerSystem;
    const id = host._resolveCampId(campId);
    if (!ledger?.getCamp || !id) return null;
    const camp = ledger.getCamp(id);
    if (!camp) return null;
    const level = Math.max(1, Math.floor(Number(camp.level) || 1));
    const registry = host._getBlueprintRegistry();
    const next = registry ? registry.getNext('camp', level) : null;
    const maxLevel = registry ? registry.getMaxLevel('camp') : level;
    const { costs, missingTotal } = next
      ? host._campUpgradeCostState(camp, next)
      : { costs: [], missingTotal: 0 };
    const story = host.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const requirements = next ? evaluateBlueprintRequires(next.requires, story) : [];
    const requirementsMet = requirements.every(entry => entry.met === true);
    const requirementErrors = requirements.filter(entry => entry.met !== true);
    const fee = missingTotal > 0 ? host.computeCampTransportFee(missingTotal) : 0;
    // D4-A：紧急调粮资格只看目标军团断粮/士气，与升级建材缺口解耦
    const emergencyEligible = host.isCampUpgradeEmergencyEligible(id);
    const emergencyArmyId = camp.ownerArmyId || host._getPlayerArmyId?.() || null;
    const emergencyPreview = emergencyArmyId && ledger.previewEmergencyRations
      ? ledger.previewEmergencyRations(emergencyArmyId)
      : null;
    const emergencyFoodQuantity = emergencyPreview?.ok === true ? emergencyPreview.foodQuantity : 0;
    const emergencyFoodFee = emergencyEligible ? host.computeCampTransportFee(emergencyFoodQuantity) : 0;
    const playerFactionId = this._playerFactionId();
    // 单趟/自动路线候选源：其他玩家营地 + 己方非围城城池
    const transportSources = [];
    if (typeof ledger?.listCamps === 'function') {
      for (const other of ledger.listCamps({ ownerFactionId: 'player' }) || []) {
        if (!other?.campId || other.campId === id) continue;
        transportSources.push({ sourceKind: 'camp', sourceId: other.campId, label: other.campId });
      }
    }
    const cityAdmin = this._cityAdmin();
    if (cityAdmin?.listCities) {
      for (const city of cityAdmin.listCities({ factionId: playerFactionId }) || []) {
        if (!city?.id || city.status === 'UNDER_SIEGE') continue;
        transportSources.push({ sourceKind: 'city', sourceId: city.id, label: `${city.name || city.id}（己方城池）` });
      }
    }
    let autoRouteSourceId = null;
    let autoRouteSourceKind = 'camp';
    if (next && missingTotal > 0) {
      for (const source of transportSources) {
        const stock = this._getTransportSourceStock(source.sourceKind, source.sourceId);
        const hasMissing = costs.some(entry => entry.missing > 0 && (Number(stock?.[entry.key]) || 0) > 0);
        if (hasMissing) {
          autoRouteSourceId = source.sourceId;
          autoRouteSourceKind = source.sourceKind;
          break;
        }
      }
    }
    const performingUntil = Number(host._campUpgradePerformingUntil) || 0;
    return {
      campId: id,
      campReady: host.isCampReady(),
      level,
      maxLevel,
      nextLevel: next?.level ?? null,
      nextName: next?.name || null,
      nextBlueprintId: next?.id || null,
      costs,
      missingTotal,
      requirements,
      requirementsMet,
      requirementErrors,
      canUpgrade: Boolean(next) && missingTotal === 0 && requirementsMet && host._campUpgradeBusy !== true,
      canDispatch: Boolean(next) && missingTotal > 0 && requirementsMet && host._campUpgradeBusy !== true,
      emergencyEligible,
      emergencyArmyId,
      emergencyFoodQuantity,
      emergencyFoodFee,
      autoRouteAvailable: Boolean(autoRouteSourceId),
      autoRouteSourceId,
      autoRouteSourceKind,
      transportSources,
      transportFee: fee,
      canEmergencyTransfer: emergencyEligible && host._campUpgradeBusy !== true,
      canAutoRoute: Boolean(autoRouteSourceId) && host._campUpgradeBusy !== true,
      manualTransportAvailable: Boolean(autoRouteSourceId),
      canManualTransport: Boolean(autoRouteSourceId) && requirementsMet && host._campUpgradeBusy !== true,
      performing: performingUntil > Date.now(),
      busy: host._campUpgradeBusy === true,
      hint: !next
        ? '营地已达最高等级'
        : (!requirementsMet
          ? `前置条件未满足：${requirementErrors.map(entry => `${entry.path}${entry.op === 'equals' ? '=' : entry.op}${Array.isArray(entry.value) ? entry.value.join('/') : entry.value}`).join('；')}`
          : (missingTotal > 0
            ? `仓库缺口：${costs.filter(entry => entry.missing > 0).map(entry => `${resourceLabel(entry.key)} ${entry.missing}`).join('、')}`
            : (host._campUpgradeBusy ? '升级处理中…' : null)))
    };
  }

  /**
   * 请求营地升级到下一等级（一键确认）。
   * 资源从营地本地仓库/粮账扣除；缺资源时可选择一键调度运输或紧急远程直调（扣运费）。
   * 跨场景可调用（campId 指向任意玩家营地；蓝图与粮账为全局持久事实）。
   * @param {{campId?:string, storyAuto?:boolean, emergencyRemote?:boolean, dispatchTransport?:boolean, silent?:boolean}} [options]
   */
  async requestCampUpgrade({
    campId = null,
    storyAuto = false,
    emergencyRemote = false,
    dispatchTransport = false,
    silent = false
  } = {}) {
    const host = this.host;
    const scene = host.scene;
    const ledger = scene.foodLedgerSystem;
    const id = host._resolveCampId(campId);
    if (!ledger?.getCamp || !id) return { ok: false, code: 'campUnavailable' };
    if (host._campUpgradeBusy === true) return { ok: false, code: 'campUpgradeBusy' };
    const camp = ledger.getCamp(id);
    if (!camp) return { ok: false, code: 'unknownCamp' };
    const level = Math.max(1, Math.floor(Number(camp.level) || 1));
    const registry = host._getBlueprintRegistry();
    const next = registry ? registry.getNext('camp', level) : null;
    if (!next) {
      if (!silent) scene._showScreenTip?.('营地已达最高等级。', { title: '营地等级' });
      return { ok: false, code: 'maxCampLevel', level };
    }
    const { costs, missingTotal } = host._campUpgradeCostState(camp, next);
    const requirements = evaluateBlueprintRequires(next.requires, scene.gameLoader?.blackboard?.get?.('storyState') || {});
    const unmetRequirements = requirements.filter(entry => entry.met !== true);
    if (unmetRequirements.length > 0 && storyAuto !== true) {
      if (!silent) {
        scene._showScreenTip?.(
          `升级前置条件未满足：${unmetRequirements.map(entry => entry.path).join('、')}`,
          { title: '营地升级' }
        );
      }
      return { ok: false, code: 'campUpgradeRequirementUnmet', level, nextLevel: next.level, requirements: unmetRequirements };
    }
    if (storyAuto !== true && (emergencyRemote === true || dispatchTransport === true)) {
      // D4-A：紧急调拨改走仅限军粮保命直补；一键调度改走多源真库存凑货，不再虚空补建材。
      if (emergencyRemote === true) return this.requestEmergencyFoodRelief({ campId: id, silent });
      return this.dispatchCampUpgradeFromSources({ campId: id, silent });
    }
    if (missingTotal > 0 && storyAuto !== true) {
      if (!silent) {
        scene._showScreenTip?.(
          `升级营地需要：${costs.filter(entry => entry.missing > 0).map(entry => `${resourceLabel(entry.key)}×${entry.missing}`).join('、')}。可使用「${CAMP_TRANSPORT_LABELS.dispatch}」从本方各营地与己方城池调货，或「${CAMP_TRANSPORT_LABELS.purchaseFromCity}」。`,
          { title: '营地仓库不足' }
        );
      }
      return { ok: false, code: 'campUpgradeResourcesMissing', level, nextLevel: next.level, costs, missingTotal };
    }
    host._campUpgradeBusy = true;
    const upgradeOperationId = `camp-upgrade-cost:${id}:${level}->${next.level}`;
    try {
      const deductEntries = {};
      if (missingTotal > 0 && storyAuto) {
        // 剧情自动升级：本地有多少扣多少，缺口由剧情补给兜底（不阻断剧情节奏）。
        for (const entry of costs) {
          const take = Math.min(entry.have, entry.quantity);
          if (take > 0) deductEntries[entry.key] = (deductEntries[entry.key] || 0) + take;
        }
      } else {
        for (const entry of costs) {
          deductEntries[entry.key] = (deductEntries[entry.key] || 0) + entry.quantity;
        }
      }
      if (Object.keys(deductEntries).length > 0) {
        // 升级扣费使用确定性 operationId（campId + 等级跃迁）：崩溃/重进重试时不重复扣资源。
        const taken = ledger.takeFromCamp({ campId: id, entries: deductEntries, operationId: upgradeOperationId });
        if (taken?.ok !== true) {
          return { ok: false, code: taken?.code || 'campUpgradeDeductFailed', detail: taken };
        }
      }
      const paidFee = 0;
      const remoteFilled = 0;
      // 等级落地（粮账为持久事实源）
      const baseCapacity = next.capacity?.food != null ? Math.floor(Number(next.capacity.food)) : null;
      ledger.registerCamp({
        campId: id,
        level: next.level,
        stock: null,
        ownerArmyId: camp.ownerArmyId != null ? camp.ownerArmyId : (host._getPlayerArmyId?.() || null),
        ownerFactionId: camp.ownerFactionId || 'player',
        extraCapacity: camp.extraCapacity != null ? camp.extraCapacity : null,
        garrisonCapacity: null,
        baseCapacity
      });
      host._syncCampCapacityFor(id, { level: next.level });
      // 蓝图内容落地：事实/退场/分组生成（S02 由 levelContent 配置驱动）
      // S02 模板等级内容只作用于 S02 主营地（固定 defaultCampId，不随跨场景升级漂移）；
      // 跨场景升级其他营地（如 S10）不触发 S02 事实门，只做蓝图实例/等级/容量结算。
      const templateCampId = host.defaultCampId || 'camp.s02.field';
      const content = id === templateCampId ? (host._levelContent?.[String(next.level)] || null) : null;
      if (content) {
        await host._applyLevelContent(id, next.level, content, { storyAuto, silent });
      } else {
        // 蓝图纯实例路径（跨场景/无模板内容）：演出窗口同样按营地中心锚点播放
        host._beginUpgradePerformance(id, next.level);
      }
      if (host._blueprintContentMode === 'blueprint') {
        await host._syncCampBlueprintInstance(id, next.level, { silent }).catch(error => {
          console.warn('[CampFoundationFlow] 营地蓝图实例升级失败', error);
        });
        host._syncCampCapacityFor(id, { level: next.level });
      }
      if (id === templateCampId) host._applyBlueprintFenceDefaults(next.level);
      // 跨场景升级其他营地不改变本流绑定的主营地（S02 营建面板/升级行继续按主营地取数）
      if (!host.campId || id === templateCampId) host.campId = id;
      if (!silent) {
        scene._showScreenTip?.(`营地升级为「${next.name}」，等级 L${next.level}。`, { title: '营地升级' });
      }
      try { scene.gameLoader?.triggerSystem?.fire?.('camp.levelUp', { campId: id, level: next.level }); } catch (error) { /* 忽略 */ }
      void host._requestCheckpoint('checkpoint.camp.upgraded').catch(error => {
        console.warn('[CampFoundationFlow] 升级检查点失败（重进场景按等级/事实对账）', error);
      });
      return { ok: true, campId: id, previousLevel: level, level: next.level, blueprintId: next.id, paidFee, remoteFilled };
    } finally {
      host._campUpgradeBusy = false;
    }
  }

  /** 一键调度运输升级缺口（D4-A：多源真库存凑货 → 入目标仓 → 满足全部需求时接续升级）。 */
  requestCampUpgradeTransport({ campId = null, silent = false } = {}) {
    return this.dispatchCampUpgradeFromSources({ campId, silent });
  }

  /** 紧急调拨（D4-A 重定位：仅限断粮/低士气军团的军粮保命直补，拒绝一切建材；保留旧入口名兼容命令路由）。 */
  requestCampUpgradeEmergencyRemote({ campId = null, armyId = null, resource = 'food', operationId = null, silent = false } = {}) {
    return this.requestEmergencyFoodRelief({ campId, armyId, resource, operationId, silent });
  }

  /**
   * D4-A 紧急军粮调拨：向缺粮军团随身粮账 army.supply.food 补入脱离断粮安全线所需 food，
   * 按 computeCampTransportFee(补粮数量) 合并收一次运费；建材一律拒绝。
   */
  requestEmergencyFoodRelief({ campId = null, armyId = null, resource = 'food', operationId = null, silent = false } = {}) {
    const host = this.host;
    const scene = host.scene;
    const ledger = scene.foodLedgerSystem;
    const resourceKey = toLedgerResourceKey(resource);
    if (resourceKey !== 'food') {
      const codeMessage = '紧急调拨仅限军粮保命，木材铁料请使用一键调度或采购';
      if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.emergencyFoodTitle });
      return { ok: false, code: 'emergencyFoodOnly', codeMessage, tipShown: !silent };
    }
    if (!ledger?.getArmy) return { ok: false, code: 'logisticsUnavailable', codeMessage: '粮草账本未就绪' };
    const campIdResolved = host._resolveCampId(campId);
    const targetArmyId = armyId || ledger.getCamp?.(campIdResolved)?.ownerArmyId || host._getPlayerArmyId?.() || null;
    if (operationId && ledger.appliedOperations?.has?.(String(operationId))) {
      return { ok: true, idempotent: true, mode: 'emergencyFoodRelief', armyId: targetArmyId, foodDelivered: 0, upgraded: false };
    }
    const army = targetArmyId ? ledger.getArmy(targetArmyId) : null;
    if (!army) {
      const codeMessage = '未找到可补给的缺粮军团';
      if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.emergencyFoodTitle });
      return { ok: false, code: 'unknownArmy', codeMessage, tipShown: !silent };
    }
    const state = String(army.supply?.state || '');
    const starved = army.supply?.starved === true || state === 'empty' || state === 'collapse';
    const morale = Number(army.morale);
    const threshold = Number(host.campUpgradeConfig?.emergencyMoraleThreshold ?? 50);
    const lowMorale = Number.isFinite(morale) && morale < threshold;
    if (!starved && !lowMorale) {
      const codeMessage = '仅在军队断粮或士气低于阈值时可用紧急军粮调拨';
      if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.emergencyFoodTitle });
      return { ok: false, code: 'emergencyNotEligible', codeMessage, tipShown: !silent };
    }
    const preview = ledger.previewEmergencyRations(targetArmyId);
    const foodQuantity = preview?.ok === true ? preview.foodQuantity : 0;
    if (foodQuantity <= 0) {
      const codeMessage = '该军团随身粮袋已满，无需紧急补粮';
      if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.emergencyFoodTitle });
      return { ok: false, code: 'emergencyCapFull', codeMessage, tipShown: !silent };
    }
    const opKey = operationId ? String(operationId) : host._transportOperationId('emergency-food', `${targetArmyId}`);
    const granted = ledger.grantEmergencyRations({
      armyId: targetArmyId,
      amount: foodQuantity,
      operationId: opKey
    });
    if (granted?.idempotent === true) {
      return { ok: true, idempotent: true, mode: 'emergencyFoodRelief', armyId: targetArmyId, foodDelivered: 0, upgraded: false };
    }
    if (granted?.ok !== true) {
      return { ok: false, code: granted?.code || 'emergencyGrantFailed', codeMessage: granted?.codeMessage || '紧急军粮补入失败' };
    }
    const fee = host.computeCampTransportFee(granted.gained);
    const charged = host._chargeCampTransportFee(fee, campIdResolved, `${opKey}:fee`);
    const paidFee = charged?.paid || 0;
    scene.syncFoodLedgerArmies?.();
    scene.syncWarLogisticsState?.();
    if (!silent) {
      scene._showScreenTip?.(
        `紧急军粮调拨：向军团「${targetArmyId}」补入随身军粮 ${granted.gained}（现粮 ${granted.food}，运费 ${paidFee} 铜钱）。`,
        { title: CAMP_TRANSPORT_LABELS.emergencyFoodTitle }
      );
    }
    try {
      scene.gameLoader?.triggerSystem?.fire?.('camp.emergencyFoodRelief', {
        campId: campIdResolved, armyId: targetArmyId, foodDelivered: granted.gained, paidFee
      });
    } catch (_error) { /* 触发器异常不影响粮账 */ }
    return {
      ok: true,
      mode: 'emergencyFoodRelief',
      campId: campIdResolved,
      armyId: targetArmyId,
      foodDelivered: granted.gained,
      foodAfter: granted.food,
      supplyState: granted.state,
      fee,
      paidFee,
      upgraded: false,
      tipShown: !silent
    };
  }

  _playerFactionId() {
    return String(this._cityAdmin()?.config?.market?.playerFactionId || 'yellow_turban');
  }

  _cityAdmin() {
    return this.host.scene.cityAdministrationService || null;
  }

  /** 目标营仓剩余可容纳新增货物容量（排除 devout_villager 等不占容资源）。 */
  _campCapacityRoom(camp) {
    if (!camp) return 0;
    const ledger = this.host.scene.foodLedgerSystem;
    const used = typeof ledger?._stockUsedForCapacity === 'function'
      ? ledger._stockUsedForCapacity(camp.stock || {})
      : Object.entries(camp.stock || {}).reduce(
        (sum, [key, value]) => sum + (ledger?._isUncappedStockResource?.(key) ? 0 : Math.max(0, Number(value) || 0)),
        0
      );
    return Math.max(0, Math.floor(Number(camp.capacity) || 0) - used);
  }

  /** 多源候选（确定性顺序：先本方其他营地按 listCamps 顺序，后己方非围城城池按 listCities 顺序）。 */
  _buildMultiSourceCandidates(targetCampId) {
    const host = this.host;
    const ledger = host.scene.foodLedgerSystem;
    const list = [];
    if (typeof ledger?.listCamps === 'function') {
      for (const camp of ledger.listCamps({ ownerFactionId: 'player' }) || []) {
        if (!camp?.campId || String(camp.campId) === String(targetCampId)) continue;
        list.push({ sourceKind: 'camp', sourceId: String(camp.campId), stock: camp.stock || {} });
      }
    }
    const cityAdmin = this._cityAdmin();
    if (cityAdmin?.listCities) {
      for (const city of cityAdmin.listCities({ factionId: this._playerFactionId() }) || []) {
        if (!city?.id || city.status === 'UNDER_SIEGE') continue;
        list.push({ sourceKind: 'city', sourceId: String(city.id), stock: city.resources || {} });
      }
    }
    return list;
  }

  _getTransportSourceStock(sourceKind, sourceId) {
    const host = this.host;
    const id = String(sourceId || '');
    if (!id) return null;
    if (sourceKind === 'city') {
      const city = this._cityAdmin()?.getCity?.(id) || null;
      if (!city || city.status === 'UNDER_SIEGE') return null;
      return city.resources || {};
    }
    const camp = host.scene.foodLedgerSystem?.getCamp?.(id) || null;
    return camp ? (camp.stock || {}) : null;
  }

  _takeTransportSource({ sourceKind = 'camp', sourceId = null, entries = {}, operationId = null } = {}) {
    const host = this.host;
    const ledger = host.scene.foodLedgerSystem;
    const kind = sourceKind === 'city' ? 'city' : 'camp';
    const id = String(sourceId || '');
    if (!id) return { ok: false, code: 'sourceRequired' };
    if (kind === 'camp') {
      const taken = ledger?.takeFromCamp?.({ campId: id, entries, operationId });
      if (taken?.ok !== true) return { ok: false, code: taken?.code || 'insufficientCampStock', detail: taken };
      return { ok: true, sourceKind: kind, sourceId: id, entries: { ...entries } };
    }
    const cityAdmin = this._cityAdmin();
    const city = cityAdmin?.getCity?.(id) || null;
    if (!city) return { ok: false, code: 'unknownCity' };
    if (city.status === 'UNDER_SIEGE') return { ok: false, code: 'siegeNoTransportOut', codeMessage: '源城池正处于围城中，不可出粮' };
    const nextResources = { ...(city.resources || {}) };
    for (const [key, amount] of Object.entries(entries)) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty <= 0) continue;
      const have = Math.max(0, Number(nextResources[key]) || 0);
      if (have < qty) return { ok: false, code: 'insufficientResource', resource: key, required: qty, available: have };
      nextResources[key] = have - qty;
    }
    cityAdmin.setCity({ ...city, resources: nextResources });
    return { ok: true, sourceKind: kind, sourceId: id, entries: { ...entries } };
  }

  _refundTransportSource({ sourceKind = 'camp', sourceId = null, entries = {}, operationId = null } = {}) {
    const host = this.host;
    const kind = sourceKind === 'city' ? 'city' : 'camp';
    const id = String(sourceId || '');
    if (kind === 'camp') {
      return host.scene.foodLedgerSystem?.addCampStock?.({ campId: id, entries, operationId }) || { ok: false };
    }
    const cityAdmin = this._cityAdmin();
    const city = cityAdmin?.getCity?.(id) || null;
    if (!city) return { ok: false, code: 'unknownCity' };
    const nextResources = { ...(city.resources || {}) };
    for (const [key, amount] of Object.entries(entries)) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty > 0) nextResources[key] = (Number(nextResources[key]) || 0) + qty;
    }
    cityAdmin.setCity({ ...city, resources: nextResources });
    return { ok: true, sourceKind: kind, sourceId: id };
  }

  _commitCityChangesIfNeeded(touchedCity = false) {
    if (!touchedCity) return;
    const cityAdmin = this._cityAdmin();
    cityAdmin?.commitCities?.();
    this.host.scene.syncWarLogisticsState?.();
  }

  /**
   * D4-A 一键调度：从本方其他营地 + 己方非围城城池真库存多源凑货，合并计一次运费，
   * 过遇袭损耗入目标仓；仅当目标仓实时库存满足全部升级需求时才接续升级。
   */
  async dispatchCampUpgradeFromSources({ campId = null, silent = false } = {}) {
    const host = this.host;
    const scene = host.scene;
    const ledger = scene.foodLedgerSystem;
    const id = host._resolveCampId(campId);
    if (!ledger?.getCamp || !id) return { ok: false, code: 'campUnavailable' };
    if (host._campUpgradeBusy === true) return { ok: false, code: 'campUpgradeBusy' };
    const camp = ledger.getCamp(id);
    if (!camp) return { ok: false, code: 'unknownCamp' };
    const level = Math.max(1, Math.floor(Number(camp.level) || 1));
    const registry = host._getBlueprintRegistry();
    const next = registry ? registry.getNext('camp', level) : null;
    if (!next) {
      if (!silent) scene._showScreenTip?.('营地已达最高等级。', { title: '营地等级' });
      return { ok: false, code: 'maxCampLevel', level, tipShown: !silent };
    }
    const story = scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const requirementsMet = evaluateBlueprintRequires(next.requires, story).every(entry => entry.met === true);
    if (!requirementsMet) {
      const codeMessage = '营地升级前置条件未满足';
      if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.dispatch });
      return { ok: false, code: 'campUpgradeRequirementUnmet', codeMessage, tipShown: !silent };
    }
    const { costs, missingTotal } = host._campUpgradeCostState(camp, next);
    if (missingTotal <= 0) {
      return this.requestCampUpgrade({ campId: id, silent });
    }
    const capacityRoom = this._campCapacityRoom(camp);
    if (capacityRoom <= 0) {
      const codeMessage = '目标营地仓库已满，请先腾挪库存或建造粮仓扩容后再调度';
      if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.dispatch });
      return { ok: false, code: 'campCapacityExceeded', codeMessage, tipShown: !silent };
    }
    const deficits = {};
    for (const entry of costs) if (entry.missing > 0) deficits[entry.key] = entry.missing;
    const plan = planMultiSourceTransfer({
      targetCampId: id,
      deficits,
      sources: this._buildMultiSourceCandidates(id),
      capacityRoom
    });

    if (plan.totalMovedQty <= 0) {
      const codeMessage = '本方其他营地与己方城池暂无缺口物资库存，可野外开采或从己方城池采购';
      if (!silent) {
        scene._showScreenTip?.(
          `${codeMessage}。可「${CAMP_TRANSPORT_LABELS.viewProspectedSites}」或「${CAMP_TRANSPORT_LABELS.purchaseFromCity}」。`,
          { title: CAMP_TRANSPORT_LABELS.dispatch }
        );
      }
      return {
        ok: false,
        code: 'partialMultiSourceStock',
        codeMessage,
        filledEntries: {},
        lost: {},
        paidFee: 0,
        totalMovedQty: 0,
        remainingDeficits: plan.remainingDeficits,
        remainingMissingTotal: plan.remainingMissingTotal,
        tipShown: !silent
      };
    }

    // 原子扣各源库存：任一失败逆序全额退回已扣源并中止（不留半扣状态）
    const takenItems = [];
    let touchedCity = false;
    for (const item of plan.sourcePlan) {
      const taken = this._takeTransportSource({
        sourceKind: item.sourceKind,
        sourceId: item.sourceId,
        entries: item.entries,
        operationId: host._transportOperationId('dispatch-take', `${item.sourceKind}:${item.sourceId}->${id}`)
      });
      if (taken?.ok !== true) {
        for (let index = takenItems.length - 1; index >= 0; index -= 1) {
          const rollback = takenItems[index];
          this._refundTransportSource({
            sourceKind: rollback.sourceKind,
            sourceId: rollback.sourceId,
            entries: rollback.entries,
            operationId: host._transportOperationId('dispatch-rollback', `${rollback.sourceId}->${id}`)
          });
        }
        this._commitCityChangesIfNeeded(touchedCity || item.sourceKind === 'city');
        scene.syncWarLogisticsState?.();
        const codeMessage = '部分货源库存发生变化，本次调度已中止并全额退回，请重试';
        if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.dispatch });
        return { ok: false, code: taken?.code || 'sourceDeductFailed', codeMessage, detail: taken, tipShown: !silent };
      }
      takenItems.push(item);
      if (item.sourceKind === 'city') touchedCity = true;
    }

    const ambush = host._resolveTransportAmbush(plan.filledEntries);
    const delivered = ambush.entries || {};
    const hasDelivered = Object.keys(delivered).length > 0;
    if (hasDelivered) {
      const added = ledger.addCampStock({
        campId: id,
        entries: delivered,
        operationId: host._transportOperationId('dispatch-add', `${id}`)
      });
      if (added?.ok !== true) {
        // 极端并发容量变化：全额退回原始取货量（释放出的空间必然装得下原取货量）
        for (let index = takenItems.length - 1; index >= 0; index -= 1) {
          const rollback = takenItems[index];
          this._refundTransportSource({
            sourceKind: rollback.sourceKind,
            sourceId: rollback.sourceId,
            entries: rollback.entries,
            operationId: host._transportOperationId('dispatch-refund', `${rollback.sourceId}->${id}`)
          });
        }
        this._commitCityChangesIfNeeded(touchedCity);
        scene.syncWarLogisticsState?.();
        const codeMessage = '目标营仓容量不足，调度已取消并退回各源仓库';
        if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.dispatch });
        return { ok: false, code: added?.code || 'campCapacityExceeded', codeMessage, tipShown: !silent };
      }
    }

    const fee = host.computeCampTransportFee(plan.totalMovedQty);
    const charged = fee > 0
      ? host._chargeCampTransportFee(fee, id, host._transportOperationId('dispatch-fee', `${id}`), { allowCampFoodFallback: false })
      : { paid: 0 };
    const paidFee = charged?.paid || 0;
    if (ambush.ambushed) {
      host._notifyTransportAmbush({ sourceCampId: 'multi-source', targetCampId: id, lost: ambush.lost });
    }
    this._commitCityChangesIfNeeded(touchedCity);
    scene.syncFoodLedgerArmies?.();
    scene.syncWarLogisticsState?.();

    const freshCamp = ledger.getCamp(id);
    const { costs: freshCosts, missingTotal: freshMissing } = host._campUpgradeCostState(freshCamp, next);
    const freshDeficits = {};
    for (const entry of freshCosts) if (entry.missing > 0) freshDeficits[entry.key] = entry.missing;

    if (freshMissing === 0 && requirementsMet) {
      const upgradeResult = await this.requestCampUpgrade({ campId: id, silent: true });
      if (upgradeResult?.ok === true) {
        if (!silent) {
          scene._showScreenTip?.(
            `多源调度到货 ${formatResourceEntries(delivered)}（运费 ${paidFee} 铜钱），已补足条件并升级为「${next.name}」L${upgradeResult.level}。`,
            { title: CAMP_TRANSPORT_LABELS.dispatch }
          );
        }
        return {
          ...upgradeResult,
          mode: 'multiSourceDispatch',
          filledEntries: delivered,
          lost: ambush.lost,
          ambushed: ambush.ambushed,
          transportFee: paidFee,
          upgraded: true,
          tipShown: !silent
        };
      }
      return { ...upgradeResult, filledEntries: delivered, paidFee, remainingDeficits: freshDeficits, remainingMissingTotal: freshMissing };
    }

    const code = plan.fullyCovered ? 'transportLossShortage' : 'partialMultiSourceStock';
    const codeMessage = plan.fullyCovered
      ? '运输途中折损导致尚缺少量物资，可补运或采购后再升级'
      : '本方库存不足以凑齐缺口';
    if (!silent) {
      scene._showScreenTip?.(
        `${codeMessage}。本次已到货 ${formatResourceEntries(delivered) || '无'}，剩余缺口 ${formatResourceEntries(freshDeficits)}（已付运费 ${paidFee} 铜钱）。可「${CAMP_TRANSPORT_LABELS.viewProspectedSites}」或「${CAMP_TRANSPORT_LABELS.purchaseFromCity}」。`,
        { title: CAMP_TRANSPORT_LABELS.dispatch }
      );
    }
    return {
      ok: false,
      code,
      codeMessage,
      filledEntries: delivered,
      delivered,
      lost: ambush.lost,
      ambushed: ambush.ambushed,
      fee,
      paidFee,
      totalMovedQty: plan.totalMovedQty,
      remainingDeficits: freshDeficits,
      remainingMissingTotal: freshMissing,
      remainingCosts: freshCosts,
      actions: [CAMP_TRANSPORT_LABELS.viewProspectedSites, CAMP_TRANSPORT_LABELS.purchaseFromCity],
      tipShown: !silent
    };
  }

  /** 城池 → 营地 单趟调运（情形 B 适配器：复用真源手动运输链，实扣城库、收运费、过遇袭、入营仓，失败退城）。 */
  requestCityToCampTransport({ cityId = null, targetCampId = null, items = null, entries = null, silent = false } = {}) {
    const host = this.host;
    const runManual = typeof host.requestCampManualTransport === 'function'
      ? args => host.requestCampManualTransport(args)
      : args => this.requestCampManualTransport(args);
    const result = runManual({
      sourceKind: 'city',
      sourceCityId: cityId,
      targetCampId,
      entries: entries || items
    });
    if (result?.ok === true) {
      if (!silent) {
        host.scene._showScreenTip?.(
          `已从城池调运 ${formatResourceEntries(result.delivered || result.entries)} 入营（运费 ${result.fee || 0} 铜钱${result.ambushed ? `，遇袭损失 ${formatResourceEntries(result.lost)}` : ''}）。`,
          { title: '城池调运' }
        );
      }
      return { ...result, tipShown: !silent };
    }
    const codeMessages = {
      siegeNoTransportOut: '城池正处于围城中，无法出粮',
      unknownCity: '源城池不存在',
      insufficientResource: '城池库存不足以发出该批物资',
      insufficientCampStock: '城库可用库存不足',
      campCapacityExceeded: '目标营地粮仓容量不足，调运已退回城库'
    };
    return { ...result, codeMessage: codeMessages[result?.code] || result?.codeMessage || '城池调运未完成' };
  }

  /**
   * 向己方城池采购资源并运抵目标营地（M4 §5.3）：
   * 扣玩家私房铜钱（stats.gold，其次军饷 currency.copper）→ 扣城库存、货款全额进城金库 coin →
   * 过遇袭入目标营仓（容量不足全额退款退城）→ 扣一次运费；幂等 operationId 随城状态持久。
   */
  requestCityPurchaseForCamp({
    cityId = null,
    targetCampId = null,
    resourceKey = 'iron',
    quantity = 10,
    operationId = null,
    silent = false
  } = {}) {
    const host = this.host;
    const scene = host.scene;
    const cityAdmin = this._cityAdmin();
    const ledger = scene.foodLedgerSystem;
    const fail = (code, codeMessage, extra = {}) => {
      if (!silent) scene._showScreenTip?.(codeMessage, { title: CAMP_TRANSPORT_LABELS.purchase });
      return { ok: false, code, codeMessage, tipShown: !silent, ...extra };
    };
    if (!cityAdmin?.getCity || !ledger?.addCampStock) {
      return fail('serviceUnavailable', '内政或粮草服务未就绪');
    }
    const targetId = host._resolveCampId(targetCampId);
    const camp = ledger.getCamp?.(targetId) || null;
    if (!camp) return fail('unknownCamp', '目标营地不存在');
    const city = cityAdmin.getCity(String(cityId || ''));
    if (!city) return fail('unknownCity', '城池不存在');
    const market = cityAdmin.config?.market || {};
    const playerFactionId = String(market.playerFactionId || this._playerFactionId());
    const resource = toLedgerResourceKey(resourceKey);
    const qty = Math.floor(Number(quantity) || 0);
    const batchMax = Math.max(1, Math.floor(Number(market.purchaseBatchMax) || 50));
    if (city.status === 'UNDER_SIEGE') return fail('siegeNoTransportOut', '城池正处于围城中，无法出货采买');
    if (city.factionId == null || String(city.factionId) !== playerFactionId) {
      return fail('cityNotOwnedForPurchase', '非本方城池，无法采买');
    }
    const allowedResources = Array.isArray(market.allowedResources) ? market.allowedResources : ['food', 'wood', 'iron'];
    if (!allowedResources.includes(resource)) return fail('resourceNotPurchasable', '该物资暂不开放城池采买');
    if (qty <= 0) return fail('invalidCount', '采购数量需为正整数');
    if (qty > batchMax) return fail('batchExceeded', `单次采购上限为 ${batchMax} 件`);
    const availableStock = Math.max(0, Number(city.resources?.[resource]) || 0);
    if (availableStock < qty) return fail('insufficientResource', `城池库存不足，当前仅剩 ${Math.floor(availableStock)}`);

    const opKey = operationId ? String(operationId) : null;
    if (opKey && Array.isArray(city.purchaseOperations) && city.purchaseOperations.includes(opKey)) {
      return { ok: true, idempotent: true, cityId: city.id, targetCampId: targetId, resourceKey: resource, quantity: qty };
    }
    const unitPrice = Math.max(0, Number(market.prices?.[resource]) || 0);
    const totalPrice = unitPrice * qty;

    const player = scene.playerEntity || null;
    const stats = player?.getComponent?.('stats') || null;
    const inventory = player?.getComponent?.('inventory') || null;
    const personalGold = Math.max(0, Math.floor(Number(stats?.gold) || 0));
    const ledgerCopper = inventory?.getLedgerCount
      ? Math.max(0, Math.floor(Number(inventory.getLedgerCount('currency.copper')) || 0))
      : 0;
    if (personalGold + ledgerCopper < totalPrice) {
      return fail('insufficientCopper', `铜钱不足，需 ${totalPrice}（个人铜钱 ${personalGold}、军饷 ${ledgerCopper}）`);
    }

    // 容量预检（采购为付费货物，容量不够装下这批货则不入账，防付全款收半货）
    const capacityRoom = this._campCapacityRoom(camp);
    if (capacityRoom < qty) {
      return fail('campCapacityExceeded', `目标营地粮仓空余容量不足（需 ${qty}，仅剩 ${Math.floor(capacityRoom)}），请先腾挪或扩容`);
    }

    const purchaseOperationKey = opKey || host._transportOperationId('purchase-city', `${city.id}:${targetId}:${resource}`);
    const purchased = cityAdmin.purchaseResources({
      cityId: city.id,
      resourceKey: resource,
      quantity: qty,
      operationId: purchaseOperationKey,
      buyerFactionId: playerFactionId
    });
    if (purchased?.ok !== true) {
      return fail(purchased?.code || 'purchaseRejected', purchased?.codeMessage || '城池采购未通过');
    }

    // 扣玩家铜钱：优先个人钱包 stats.gold，其次军饷 currency.copper（全部数值型，回滚精确无损）
    let remainingCost = totalPrice;
    let goldPaid = 0;
    let ledgerPaid = 0;
    if (stats) {
      goldPaid = Math.min(personalGold, remainingCost);
      stats.gold = personalGold - goldPaid;
    }
    remainingCost -= goldPaid;
    if (remainingCost > 0 && inventory?.removeLedger) {
      if (inventory.removeLedger('currency.copper', remainingCost) !== false) {
        ledgerPaid = remainingCost;
        remainingCost = 0;
      }
    }
    if (remainingCost > 0) {
      if (stats) stats.gold = Math.max(0, (Number(stats.gold) || 0) + goldPaid);
      if (ledgerPaid > 0 && inventory?.addLedger) inventory.addLedger('currency.copper', ledgerPaid);
      cityAdmin.rollbackPurchase({
        cityId: city.id, resourceKey: resource, quantity: qty, totalPrice, operationId: purchaseOperationKey
      });
      cityAdmin.commitCities?.();
      scene.syncWarLogisticsState?.();
      return fail('insufficientCopper', '铜钱扣减失败，采购已取消并全额退款');
    }

    const ambush = host._resolveTransportAmbush({ [resource]: qty });
    const added = Object.keys(ambush.entries).length > 0
      ? ledger.addCampStock({
        campId: targetId,
        entries: ambush.entries,
        operationId: host._transportOperationId('purchase-add', `${targetId}`)
      })
      : { ok: true };
    if (added?.ok !== true) {
      if (stats && goldPaid > 0) stats.gold = (Number(stats.gold) || 0) + goldPaid;
      if (ledgerPaid > 0 && inventory?.addLedger) inventory.addLedger('currency.copper', ledgerPaid);
      cityAdmin.rollbackPurchase({
        cityId: city.id, resourceKey: resource, quantity: qty, totalPrice, operationId: purchaseOperationKey
      });
      cityAdmin.commitCities?.();
      scene.syncWarLogisticsState?.();
      return fail(added?.code || 'campCapacityExceeded', '目标营地粮仓入库失败，采购已取消并全额退款');
    }

    const freightFee = host.computeCampTransportFee(qty);
    const freightPaid = freightFee > 0 ? (host._chargeCampTransportFee(freightFee, targetId, `${purchaseOperationKey}:freight`, { allowCampFoodFallback: false })?.paid || 0) : 0;
    cityAdmin.commitCities?.();
    scene.syncWarLogisticsState?.();
    if (ambush.ambushed) {
      host._notifyTransportAmbush({ sourceCampId: city.id, targetCampId: targetId, lost: ambush.lost });
    }
    const lostText = ambush.ambushed ? `，途中遇袭损失 ${formatResourceEntries(ambush.lost)}` : '';
    if (!silent) {
      scene._showScreenTip?.(
        `向「${city.name || city.id}」采购${resourceLabel(resource)}×${qty} 并运抵营地：货款 ${totalPrice}、运费 ${freightPaid} 铜钱${lostText}（货款已入城金库）。`,
        { title: CAMP_TRANSPORT_LABELS.purchase }
      );
    }
    return {
      ok: true,
      mode: 'cityPurchase',
      cityId: city.id,
      targetCampId: targetId,
      resourceKey: resource,
      quantity: qty,
      delivered: ambush.entries,
      lost: ambush.lost,
      ambushed: ambush.ambushed,
      totalPrice,
      freightFee: freightPaid,
      operationId: purchaseOperationKey,
      tipShown: !silent
    };
  }

  /**
   * 抢修辖区产业（city.siteRepair / city.hinterland.repair 命令入口）：
   * 扣玩家背包材料（默认木材 + 少量铁料，可传 costEntries 覆盖）后调用 cityAdmin.repairSite 清除损毁/剧情标记。
   */
  requestHinterlandSiteRepair({
    siteId = null,
    targetDamageRatio = 0,
    clearStoryTag = true,
    costEntries = null,
    silent = false
  } = {}) {
    const host = this.host;
    const scene = host.scene;
    const cityAdmin = this._cityAdmin();
    const siteState = cityAdmin?.getSiteState?.(siteId) || null;
    const sites = cityAdmin?.hinterlandSites || [];
    const site = sites.find(entry => entry.id === String(siteId || '')) || null;
    if (!site || !siteState) {
      return { ok: false, code: 'unknownHinterlandSite', codeMessage: '未找到对应的辖区产业点' };
    }
    if (siteState.damageRatio <= 0 && !siteState.storyDamageTag) {
      return { ok: true, unchanged: true, siteId: site.id, codeMessage: '该产业完好无损，无需抢修' };
    }
    const costs = costEntries && typeof costEntries === 'object'
      ? { ...costEntries }
      : { wood: Math.max(4, Math.ceil(Number(site.baseYieldPerDay || 10) * 0.5)), ...(site.kind === 'mine' ? { iron: 4 } : {}) };
    const player = scene.playerEntity || null;
    const inventory = player?.getComponent?.('inventory') || null;
    if (!inventory?.getItemCount || !inventory?.removeItem) {
      return { ok: false, code: 'inventoryUnavailable', codeMessage: '背包不可用，无法支付抢修材料' };
    }
    for (const [key, amount] of Object.entries(costs)) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty <= 0) continue;
      const itemId = String(key).startsWith('resource.') ? String(key) : `resource.${key}`;
      if (inventory.getItemCount(itemId) < qty) {
        return { ok: false, code: 'insufficientMaterial', codeMessage: `背包${resourceLabel(key)}不足，抢修需要 ${resourceLabel(key)}×${qty}` };
      }
    }
    const spent = [];
    for (const [key, amount] of Object.entries(costs)) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty <= 0) continue;
      const itemId = String(key).startsWith('resource.') ? String(key) : `resource.${key}`;
      const removed = inventory.removeItem(itemId, qty);
      if (removed < qty) {
        for (const prev of spent) this._refundBackpackItem(prev.itemId, prev.qty);
        return { ok: false, code: 'insufficientMaterial', codeMessage: '抢修材料扣减失败，已退还材料' };
      }
      spent.push({ itemId, qty: removed });
    }
    const repaired = cityAdmin.repairSite({ siteId: site.id, targetDamageRatio, clearStoryTag });
    if (repaired?.ok !== true) {
      for (const prev of spent) this._refundBackpackItem(prev.itemId, prev.qty);
      return { ok: false, code: repaired?.code || 'repairFailed', codeMessage: '抢修未完成，材料已退还' };
    }
    if (!silent) {
      scene._showScreenTip?.(`${site.name || site.id}抢修完成（已付 ${formatResourceEntries(costs)}），明日日结恢复产能。`, { title: '产业抢修' });
    }
    return { ...repaired, tipShown: !silent };
  }

  _refundBackpackItem(itemId, quantity) {
    const scene = this.host.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    if (!inventory?.addItem || quantity <= 0) return;
    const definition = scene.itemRuntimeFactory?.resolveDefinition?.(itemId)
      || scene.gameLoader?.getRegistry?.('items')?.get?.(itemId)
      || { id: itemId, name: resourceLabel(itemId), type: 'material', maxStack: 999 };
    inventory.addItem(definition, quantity);
  }

  /** 为下一等级升级缺口设置自动循环运输路线（其他玩家营地或己方城池 → 目标营地，缺货自动补运）。 */
  setupCampUpgradeAutoRoute({ campId = null, sourceCampId = null, sourceCityId = null, sourceKind = null } = {}) {
    const host = this.host;
    const scene = host.scene;
    const snapshot = host.getCampUpgradeSnapshot({ campId });
    if (!snapshot) return { ok: false, code: 'campUnavailable' };
    if (!snapshot.nextLevel) return { ok: false, code: 'maxCampLevel' };
    if (snapshot.missingTotal <= 0) {
      scene._showScreenTip?.('当前营地仓库已满足升级资源，无需调度运输。', { title: '自动运输' });
      return { ok: false, code: 'noMissingResources' };
    }
    const kind = sourceKind === 'city' || sourceKind === 'camp'
      ? sourceKind
      : (sourceCityId ? 'city' : (sourceCampId ? 'camp' : (snapshot.autoRouteSourceKind || 'camp')));
    let source = kind === 'city' ? (sourceCityId || null) : (sourceCampId || null);
    if (!source && !sourceCampId && !sourceCityId) source = snapshot.autoRouteSourceId || null;
    if (!source) {
      scene._showScreenTip?.('本方其他营地与己方城池暂无本次缺口资源，无法设置自动运输路线。', { title: '自动运输' });
      return { ok: false, code: 'noTransportSource' };
    }
    const entries = {};
    for (const entry of snapshot.costs || []) {
      if (entry.missing > 0) entries[entry.key] = (entries[entry.key] || 0) + entry.missing;
    }
    if (Object.keys(entries).length === 0) return { ok: false, code: 'noMissingResources' };
    const register = typeof host.registerAutoTransportRoute === 'function'
      ? route => host.registerAutoTransportRoute(route)
      : route => this.registerAutoTransportRoute(route);
    const result = register({
      sourceKind: kind,
      sourceId: source,
      targetCampId: snapshot.campId,
      entries
    });
    if (result?.ok === true) {
      scene._showScreenTip?.(
        `已设置自动运输路线：${kind === 'city' ? '城池' : '营地'} ${source} → ${snapshot.campId}，缺口资源将按库存自动补运（扣运费）。`,
        { title: '自动运输' }
      );
    }
    return result;
  }

  /** 蓝图等级内容落地：提交事实、退场替换件、按等级差分批 spawn（2~4 秒演出）。 */
  async _applyLevelContent(campId, level, content, { silent = false } = {}) {
    const host = this.host;
    const scene = host.scene;
    const placements = scene.context?.services?.placements;
    const performanceMs = Math.max(0, Math.floor(Number(content.performanceMs ?? host.campUpgradeConfig.performanceMs) || 0));
    if (performanceMs > 0) host._beginUpgradePerformance(campId, level, performanceMs);
    for (const tombstone of Array.isArray(content.tombstones) ? content.tombstones : []) {
      const id = typeof tombstone === 'string' ? tombstone : tombstone?.id;
      if (!id) continue;
      try {
        await Promise.resolve(placements?.tombstonePlacement?.(id, {
          reason: tombstone?.reason || `campLevel${level}`
        }));
      } catch (error) {
        console.warn('[CampFoundationFlow] 升级退场失败', id, error);
      }
    }
    for (const fact of Array.isArray(content.facts) ? content.facts : (content.fact ? [content.fact] : [])) {
      if (!fact) continue;
      try {
        const result = await host._submitFact(fact);
        if (result?.ok === false && result?.code !== 'preconditionFailed') {
          console.warn('[CampFoundationFlow] 升级事实提交失败', fact, result?.code);
        }
      } catch (error) {
        console.warn('[CampFoundationFlow] 升级事实提交异常', fact, error);
      }
    }
    const groups = Array.isArray(content.groups) ? content.groups : [];
    const staggerMs = groups.length > 1 ? Math.min(220, Math.floor(performanceMs / Math.max(1, groups.length))) : 0;
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index];
      const spawn = () => Promise.resolve(placements?.spawn?.({ group })).catch(error => {
        console.warn('[CampFoundationFlow] 升级分组生成失败', group, error);
      });
      if (staggerMs > 0 && scene.resourceScope?.setTimeout) {
        scene.resourceScope.setTimeout(() => { void spawn(); }, index * staggerMs);
      } else {
        await spawn();
      }
    }
    // 内容生成后按新等级重算容量（粮仓/营房存活数计入）
    const syncCapacity = () => host._syncCampCapacityFor(campId, { level });
    const syncDelay = Math.max(0, (groups.length - 1) * staggerMs + 120);
    if (syncDelay > 0 && scene.resourceScope?.setTimeout) {
      scene.resourceScope.setTimeout(syncCapacity, syncDelay);
    } else {
      syncCapacity();
    }
    if (!silent) scene.gameLoader?.triggerSystem?.fire?.('camp.levelContent', { campId, level });
  }

  /**
   * 开启升级演出窗口：记录播放锚点（营地中心）与时长。
   * @param {string} campId - 营地 id
   * @param {number} level - 目标等级（演出展示用）
   * @param {number} [performanceMs] - 演出时长，缺省读 campUpgradeConfig.performanceMs
   */
  _beginUpgradePerformance(campId, level, performanceMs = null) {
    const host = this.host;
    const ms = Math.max(0, Math.floor(Number(performanceMs ?? host.campUpgradeConfig.performanceMs) || 0));
    if (ms <= 0) return null;
    host._campUpgradePerformingUntil = Date.now() + ms;
    host._campUpgradePerformance = {
      campId: host._resolveCampId(campId),
      level: Math.max(1, Math.floor(Number(level) || 1)),
      center: host._resolveCampPerformanceCenter(campId),
      durationMs: ms,
      startedAt: Date.now()
    };
    return host._campUpgradePerformance;
  }

  /**
   * 升级演出状态（公开读取）：
   * @returns {{active:boolean, campId?:string, level?:number, center?:{x,y}, progress?:number, imageId?:string|null}}
   *          progress 0→1；imageId 来自 campUpgradeConfig.performanceImage（可换美术图）。
   */
  getCampUpgradePerformance() {
    const host = this.host;
    const until = Number(host._campUpgradePerformingUntil) || 0;
    const now = Date.now();
    if (until <= now) return { active: false };
    const info = host._campUpgradePerformance || null;
    const durationMs = Math.max(1, Number(info?.durationMs) || 1);
    const elapsed = Math.min(durationMs, Math.max(0, now - (Number(info?.startedAt) || (now - durationMs))));
    return {
      active: true,
      campId: info?.campId || null,
      level: info?.level || null,
      center: info?.center || host._resolveCampPerformanceCenter(info?.campId),
      progress: Math.min(1, Math.max(0, elapsed / durationMs)),
      imageId: host.campUpgradeConfig.performanceImage || null
    };
  }

  /**
   * 绘制升级演出（renderWorldOverlay 调用；锚点 = 营地中心，2.5D 地面椭圆环）：
   * 配置 performanceImage 时按图片播放（放大淡出），缺省播放内置金环扩散 + 尘土升腾动画。
   * 纯 canvas 原语（无逐帧渐变/shadowBlur），开销与可见元素数线性。
   */
  _drawUpgradePerformance(ctx, camera, performance) {
    const host = this.host;
    const center = performance?.center;
    if (!center) return;
    const screen = camera.worldToScreen?.(center.x, center.y);
    if (!screen) return;
    const progress = Math.min(1, Math.max(0, Number(performance?.progress) || 0));
    const imageId = performance?.imageId;
    const image = imageId ? host.scene.assetManager?.getImage?.(imageId) : null;
    if (image) {
      const size = 96 + 64 * progress;
      ctx.globalAlpha = Math.max(0, 1 - progress * 0.9);
      ctx.drawImage(image, screen.x - size / 2, screen.y - size * 0.75, size, size);
      ctx.globalAlpha = 1;
      return;
    }
    for (let ring = 0; ring < 2; ring += 1) {
      const phase = Math.min(1, Math.max(0, progress * 1.4 - ring * 0.35));
      if (phase <= 0 || phase >= 1) continue;
      const radius = 18 + 90 * phase;
      ctx.strokeStyle = `rgba(240, 208, 128, ${((1 - phase) * 0.85).toFixed(3)})`;
      ctx.lineWidth = 3 - 1.5 * phase;
      ctx.beginPath();
      ctx.ellipse(screen.x, screen.y, radius, radius * 0.6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let puff = 0; puff < 5; puff += 1) {
      const phase = (progress * 1.6 + puff * 0.23) % 1;
      const px = screen.x + Math.sin(puff * 2.4 + progress * 6) * (14 + 26 * phase);
      const py = screen.y - 10 - 64 * phase;
      ctx.fillStyle = `rgba(214, 196, 156, ${((1 - phase) * 0.55).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, 3 + 4 * phase, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** 取运行时蓝图实例化服务（由 SanguoWorldRuntimeCoordinator 注入）。 */
  _getBlueprintRuntimeService() {
    const host = this.host;
    const scene = host.scene;
    return scene.sanguoWorldRuntimeCoordinator?.blueprintRuntimeService
      || scene.blueprintRuntimeService
      || null;
  }

  /**
   * 营地蓝图内容同步（§2.2）：blueprint 模式下按当前等级实例化/升级到场景；
   * template 模式（S02 等）仍由模板事实门驱动，不重复生成。
   */
  async _syncCampBlueprintInstance(campId, level, { silent = false, skipObjectKeys = null } = {}) {
    const host = this.host;
    if (host._blueprintContentMode !== 'blueprint') {
      return { ok: true, skipped: true, reason: 'templateMode' };
    }
    const service = host._getBlueprintRuntimeService();
    if (!service) return { ok: false, code: 'blueprintRuntimeUnavailable' };
    const id = host._resolveCampId(campId);
    if (!id) return { ok: false, code: 'campUnavailable' };
    const instanceId = `camp:${id}`;
    const ledger = host.scene.foodLedgerSystem;
    const camp = ledger?.getCamp?.(id) || null;
    const existing = service.getInstance(instanceId);
    const templateCampId = host.defaultCampId || 'camp.s02.field';
    const currentSceneId = host.scene.currentSceneId || null;
    // 实例所属场景 = 营地所属场景（跨场景升级 S02/S10 营地时不得把实例搬去当前场景）。
    const targetSceneId = existing?.sceneId || camp?.sceneId || currentSceneId || null;
    const site = id === templateCampId ? (host._campState()?.site || null) : null;
    const hasSiteWorld = site?.world && Number.isFinite(Number(site.world.x)) && Number.isFinite(Number(site.world.y));
    const hasCampPosition = camp?.position && Number.isFinite(Number(camp.position.x)) && Number.isFinite(Number(camp.position.y));
    let center = null;
    if (hasSiteWorld) center = { x: Number(site.world.x), y: Number(site.world.y) };
    else if (hasCampPosition) center = { x: Number(camp.position.x), y: Number(camp.position.y) };
    else if (existing?.center && Number.isFinite(Number(existing.center.x)) && Number.isFinite(Number(existing.center.y))) {
      center = { x: Number(existing.center.x), y: Number(existing.center.y) };
    } else if (!targetSceneId || targetSceneId === currentSceneId) {
      center = host.getCampCenter();
    }
    if (existing) {
      return service.upgradeInstance({
        instanceId,
        toLevel: level,
        center,
        sceneId: targetSceneId,
        spawn: true,
        skipObjectKeys
      });
    }
    if (!center) return { ok: false, code: 'campCenterUnavailable' };
    return service.instantiate({
      blueprintType: 'camp',
      level,
      instanceId,
      sceneId: targetSceneId,
      center,
      spawn: true,
      skipObjectKeys
    });
  }

  /** 任务建成键 → 蓝图 skipObjectKeys（无映射命中返回 null，不产生空 skip）。 */
  _resolveBlueprintSkipKeys(taskBuiltKeys = null) {
    const host = this.host;
    if (!Array.isArray(taskBuiltKeys) || taskBuiltKeys.length === 0) return null;
    const skip = new Set();
    for (const key of taskBuiltKeys) {
      for (const objectKey of TASK_BUILT_BLUEPRINT_SKIP_KEYS[key] || []) skip.add(objectKey);
    }
    return skip.size > 0 ? [...skip] : null;
  }

  /**
   * 按蓝图等级直接设定某营地等级并套用对应蓝图布局（固定工位等已付材料后的结算入口；不扣资源）。
   * 用于 S10 四件套工事完成后营地直接套用 L2 蓝图布局（对比叠加：任务已建成的对象不重复生成）。
   * @param {string} campId - 营地 id（跨场景可用）
   * @param {number} level - 目标蓝图等级
   * @param {{silent?:boolean, taskBuiltKeys?:string[]}} [options]
   *        taskBuiltKeys：任务/固定工位已建成的建筑键（campfire/arrowTower 等），映射为蓝图 skip 对象。
   */
  applyCampLevelByBlueprint(campId, level, { silent = false, taskBuiltKeys = null } = {}) {
    const host = this.host;
    const ledger = host.scene.foodLedgerSystem;
    const id = host._resolveCampId(campId);
    if (!ledger?.getCamp || !id) return { ok: false, code: 'campUnavailable' };
    const camp = ledger.getCamp(id);
    if (!camp) return { ok: false, code: 'unknownCamp' };
    const targetLevel = Math.max(1, Math.floor(Number(level) || 1));
    const blueprint = host.getCampBlueprint(targetLevel);
    ledger.registerCamp({
      campId: id,
      level: targetLevel,
      stock: null,
      ownerArmyId: camp.ownerArmyId != null ? camp.ownerArmyId : (host._getPlayerArmyId?.() || null),
      ownerFactionId: camp.ownerFactionId || 'player',
      extraCapacity: null,
      garrisonCapacity: null,
      baseCapacity: blueprint?.capacity?.food != null ? Math.floor(Number(blueprint.capacity.food)) : null
    });
    host._syncCampCapacityFor(id, { level: targetLevel });
    // 直接套用对应等级蓝图布局（对比叠加）：任务/固定工位已建成的对象记入实例 skip，
    // 其余蓝图对象全部落位；跨场景（实例不在当前场景）由服务 deferred，读档对账补齐。
    if (host._blueprintContentMode === 'blueprint') {
      const skipObjectKeys = host._resolveBlueprintSkipKeys(taskBuiltKeys);
      host._beginUpgradePerformance(id, targetLevel);
      void host._syncCampBlueprintInstance(id, targetLevel, { silent, skipObjectKeys }).then(() => {
        host._syncCampCapacityFor(id, { level: targetLevel });
      }).catch(error => {
        console.warn('[CampFoundationFlow] 营地蓝图布局套用失败', error);
      });
    }
    if (!silent) {
      host.scene._showScreenTip?.(`营地按蓝图达到「${blueprint?.name || `L${targetLevel}`}」（L${targetLevel}）。`, { title: '营地等级' });
    }
    return { ok: true, campId: id, level: targetLevel, blueprintId: blueprint?.id || null };
  }

  /** 营地等级事实初始化（读档/进场景时补齐老档缺失的 s02CampL2/L3 字段，模板 false 门依赖）。 */
  _ensureCampLevelFlags() {
    const host = this.host;
    if (host._campLevelFlagsInitialized === true) return;
    const scene = host.scene;
    const blackboard = scene.gameLoader?.blackboard;
    const story = blackboard?.get?.('storyState') || null;
    if (!blackboard || !story) return;
    if (story.s02CampLaid !== true) return;
    host._campLevelFlagsInitialized = true;
    if (story.s02CampL2 !== undefined && story.s02CampL3 !== undefined) return;
    blackboard.set('storyState', {
      ...story,
      s02CampL2: story.s02CampL2 === true,
      s02CampL3: story.s02CampL3 === true
    });
  }

  /** 蓝图模式营地实例对账：读档/旧档缺失 blueprintInstances 时按粮账等级补实例化（幂等一次）。 */
  _reconcileBlueprintCampInstance() {
    const host = this.host;
    if (host._blueprintContentMode !== 'blueprint' || host._blueprintInstanceReconciled === true) return;
    const scene = host.scene;
    const service = host._getBlueprintRuntimeService();
    if (!service) return;
    const id = host._resolveCampId(null);
    const camp = scene.foodLedgerSystem?.getCamp?.(id);
    if (!camp || host.isCampReady() !== true) return;
    const currentSceneId = scene.currentSceneId || null;
    if (camp.sceneId && currentSceneId && camp.sceneId !== currentSceneId) return;
    host._blueprintInstanceReconciled = true;
    if (service.getInstance(`camp:${id}`)) return;
    void host._syncCampBlueprintInstance(id, Math.max(1, Math.floor(Number(camp.level) || 1))).catch(error => {
      console.warn('[CampFoundationFlow] 营地蓝图实例对账失败', error);
    });
  }

  /** 剧情自动升级对账（S02 战后营地交接 → L2；幂等）。 */
  _reconcileStoryLevelUpgrade() {
    const host = this.host;
    const cfg = host.storyLevelUpgrade;
    if (!cfg || host._campUpgradeBusy === true) return;
    const story = host.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const values = Array.isArray(cfg.values) ? cfg.values : [cfg.value ?? true];
    const matched = values.includes(story[cfg.factKey]);
    if (!matched) return;
    const campId = cfg.campId || host._resolveCampId(null);
    const ledger = host.scene.foodLedgerSystem;
    if (!ledger?.getCamp?.(campId)) return;
    const currentLevel = host.getCampLevel(campId);
    const targetLevel = Math.max(1, Math.floor(Number(cfg.toLevel) || 2));
    const content = host._levelContent?.[String(targetLevel)] || null;
    const verifyFact = content?.verifyFact ? story[content.verifyFact] === true : true;
    // 旧“庇护所→营帐”单独施工链可能已把粮账等级推到 2 但未执行 L2 模板内容；
    // 交接对账需同时核对等级与等级事实，缺内容时仅补内容（不重复扣费/不跳到 L3）。
    if (currentLevel >= targetLevel) {
      if (verifyFact || !content) {
        host._storyUpgradeAttempted = true;
        return;
      }
      if (host._storyUpgradeAttempted === true) return;
      host._storyUpgradeAttempted = true;
      void host._applyLevelContent(campId, targetLevel, content, { silent: false }).then(() => {
        host._syncCampCapacityFor(campId, { level: targetLevel });
      }).catch(error => {
        host._storyUpgradeAttempted = false;
        console.warn('[CampFoundationFlow] 剧情等级内容补落失败', error);
      });
      return;
    }
    if (host._storyUpgradeAttempted === true) return;
    host._storyUpgradeAttempted = true;
    void Promise.resolve(host.requestCampUpgrade({
      campId,
      storyAuto: true,
      silent: false
    })).then(result => {
      if (result?.ok !== true) host._storyUpgradeAttempted = false;
    }).catch(() => { host._storyUpgradeAttempted = false; });
  }

  /** 紧急军粮调拨提示（D4-A：断粮/低士气提示补军队口粮；建材缺口引导一键调度多源调货，不再提供直补建材）。 */
  _checkEmergencyUpgradePrompt() {
    const host = this.host;
    const now = Date.now();
    const cooldown = Math.max(0, Number(host.campUpgradeConfig.emergencyPromptCooldownMs) || 60000);
    if (now - host._lastEmergencyPromptAt < cooldown) return;
    const ledger = host.scene.foodLedgerSystem;
    if (!ledger?.getCamp) return;
    const campId = host._resolveCampId(null);
    const camp = ledger.getCamp(campId);
    if (!camp) return;
    const snapshot = host.getCampUpgradeSnapshot({ campId });
    if (!snapshot?.emergencyEligible) return;
    host._lastEmergencyPromptAt = now;
    const panel = host.scene.context?.ui?.campBuild;
    if (panel?.open && panel.visible !== true) {
      panel.open();
    }
    const foodQty = snapshot.emergencyFoodQuantity ?? 0;
    const foodFee = snapshot.emergencyFoodFee ?? host.computeCampTransportFee(foodQty);
    host.scene._showScreenTip?.(
      `军情紧急：缺粮军团可用「${CAMP_TRANSPORT_LABELS.emergencyFood}」补入随身口粮 ${foodQty}（运费 ${foodFee} 铜钱）。营地建材缺口请用「${CAMP_TRANSPORT_LABELS.dispatch}」（${CAMP_TRANSPORT_LABELS.dispatchHint}）。`,
      { title: CAMP_TRANSPORT_LABELS.emergencyFoodTitle }
    );
  }

  /** 自动循环运输路线登记（源支持 camp 玩家营地 / city 己方城池；旧档路线缺省 sourceKind 视为 camp）。 */
  registerAutoTransportRoute(route = {}) {
    const host = this.host;
    const targetCampId = String(route.targetCampId || route.campId || host.campId || '').trim();
    const sourceKind = route.sourceKind === 'city' || (route.sourceCityId && !route.sourceCampId && !route.sourceId) ? 'city' : 'camp';
    const rawSourceId = route.sourceId || (sourceKind === 'city' ? (route.sourceCityId || route.sourceCampId) : route.sourceCampId);
    const sourceId = String(rawSourceId || '').trim();
    if (!targetCampId || !sourceId || (sourceKind === 'camp' && sourceId === targetCampId)) {
      return { ok: false, code: 'invalidTransportRoute' };
    }
    const entries = route.entries && typeof route.entries === 'object'
      ? Object.fromEntries(Object.entries(route.entries)
        .map(([key, amount]) => [toLedgerResourceKey(key), Math.max(0, Math.floor(Number(amount) || 0))])
        .filter(([, amount]) => amount > 0))
      : null;
    if (!entries || Object.keys(entries).length === 0) return { ok: false, code: 'entriesRequired' };
    host._loadAutoTransportRoutes();
    const existing = host._autoTransportRoutes.find(item =>
      item.targetCampId === targetCampId
      && (item.sourceKind || 'camp') === sourceKind
      && String(item.sourceId || item.sourceCampId) === sourceId
    );
    const nextRoute = {
      sourceKind,
      sourceId,
      sourceCampId: sourceKind === 'camp' ? sourceId : null,
      targetCampId,
      entries,
      enabled: route.enabled !== false
    };
    if (existing) Object.assign(existing, nextRoute);
    else host._autoTransportRoutes.push(nextRoute);
    host._persistAutoTransportRoutes();
    return { ok: true, route: { ...nextRoute, entries: { ...entries } } };
  }

  _loadAutoTransportRoutes() {
    const host = this.host;
    if (host._autoTransportRoutesLoaded === true) return;
    host._autoTransportRoutesLoaded = true;
    const story = host.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    if (Array.isArray(story.campTransportRoutes)) {
      host._autoTransportRoutes = story.campTransportRoutes.map(route => {
        const sourceKind = route?.sourceKind === 'city' ? 'city' : 'camp';
        const sourceId = String(route?.sourceId || route?.sourceCampId || route?.sourceCityId || '');
        return {
          sourceKind,
          sourceId,
          sourceCampId: sourceKind === 'camp' ? sourceId : null,
          targetCampId: String(route?.targetCampId || ''),
          entries: { ...(route?.entries || {}) },
          enabled: route?.enabled !== false
        };
      }).filter(route => route.sourceId && route.targetCampId);
    }
  }

  _persistAutoTransportRoutes() {
    const host = this.host;
    const blackboard = host.scene.gameLoader?.blackboard;
    if (!blackboard?.set) return;
    const story = blackboard.get('storyState') || {};
    blackboard.set('storyState', {
      ...story,
      campTransportRoutes: host._autoTransportRoutes.map(route => ({
        sourceKind: route.sourceKind || 'camp',
        sourceId: String(route.sourceId || route.sourceCampId || ''),
        sourceCampId: (route.sourceKind || 'camp') === 'camp' ? String(route.sourceId || route.sourceCampId || '') : null,
        targetCampId: route.targetCampId,
        entries: { ...(route.entries || {}) },
        enabled: route.enabled !== false
      }))
    });
  }

  /** 运输操作幂等键（含 boot nonce，读档重进不撞旧账本）。 */
  _transportOperationId(kind, detail = '') {
    const host = this.host;
    host._transportSequence += 1;
    return `camp-transport:${kind}:${detail}:${host._transportNonce}:${host._transportSequence}`;
  }

  /**
   * 跨场景运输遇袭判定（运费之外的风险成本）：按配置概率损失部分货物
   * （每堆至少保留 1 件；数量为 1 的堆不掉）。返回实际送达/损失清单。
   */
  _resolveTransportAmbush(entries = {}) {
    const host = this.host;
    const normalized = {};
    for (const [key, amount] of Object.entries(entries && typeof entries === 'object' ? entries : {})) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty > 0) normalized[key] = qty;
    }
    const chance = Math.max(0, Math.min(1, Number(host.campUpgradeConfig.transportAmbushChance) || 0));
    const empty = { ambushed: false, entries: normalized, lost: {}, lostTotal: 0 };
    if (Object.keys(normalized).length === 0 || chance <= 0) return empty;
    const roll = Math.max(0, Math.min(1, Number(host._campTransportRng()) || 0));
    if (roll >= chance) return empty;
    const ratio = Math.max(0, Math.min(1, Number(host.campUpgradeConfig.transportAmbushLossRatio) || 0));
    const delivered = {};
    const lost = {};
    let lostTotal = 0;
    for (const [key, qty] of Object.entries(normalized)) {
      const loss = Math.min(qty - 1, Math.max(0, Math.floor(qty * ratio)));
      if (loss > 0) {
        lost[key] = loss;
        lostTotal += loss;
      }
      const remain = qty - loss;
      if (remain > 0) delivered[key] = remain;
    }
    return { ambushed: true, entries: delivered, lost, lostTotal };
  }

  _notifyTransportAmbush({ sourceCampId, targetCampId, lost = {} } = {}) {
    const host = this.host;
    const desc = formatResourceEntries(lost);
    if (!desc) return;
    host.scene.gameLoader?.triggerSystem?.fire?.('camp.transportAmbushed', {
      sourceCampId, targetCampId, lost: { ...lost }
    });
    const now = Date.now();
    if (now - host._lastTransportAmbushTipAt < 4000) return;
    host._lastTransportAmbushTipAt = now;
    host.scene._showScreenTip?.(
      `运输队途中遇袭：货物损失 ${desc}（已送达剩余部分，运费照扣）。`,
      { title: '粮道遇袭' }
    );
  }

  /**
   * 手动单趟运输（源为玩家营地或己方城池 → 目标营地；真实扣源库存，收运费，过遇袭入目标仓）：
   * 支持 sourceKind:'city' + sourceCityId / sourceId；旧调用传 sourceCampId 自动按 'camp' 处理。
   */
  requestCampManualTransport({
    sourceCampId = null,
    sourceCityId = null,
    sourceKind = null,
    sourceId = null,
    targetCampId = null,
    entries = null
  } = {}) {
    const host = this.host;
    const ledger = host.scene.foodLedgerSystem;
    const kind = sourceKind === 'city' || (sourceCityId && !sourceCampId && !sourceId)
      ? 'city'
      : (sourceKind === 'camp' ? 'camp' : (sourceKind || 'camp'));
    const from = String(sourceId || (kind === 'city' ? (sourceCityId || sourceCampId) : sourceCampId) || '').trim();
    const to = String(targetCampId || host._resolveCampId(null) || '').trim();
    if (!ledger?.addCampStock) return { ok: false, code: 'campLedgerUnavailable' };
    if (!from || !to || (kind === 'camp' && from === to)) return { ok: false, code: 'invalidTransportRoute', codeMessage: '无效的运输路线' };
    const normalized = {};
    for (const [rawKey, amount] of Object.entries(entries && typeof entries === 'object' ? entries : {})) {
      const key = toLedgerResourceKey(rawKey);
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (key && qty > 0) normalized[key] = (normalized[key] || 0) + qty;
    }
    if (Object.keys(normalized).length === 0) return { ok: false, code: 'entriesRequired' };
    if (!ledger.getCamp?.(to)) return { ok: false, code: 'unknownCamp' };
    const capacityRoom = this._campCapacityRoom(ledger.getCamp(to));
    const total = Object.values(normalized).reduce((sum, value) => sum + value, 0);
    if (total > capacityRoom) {
      return { ok: false, code: 'campCapacityExceeded', codeMessage: '目标营地粮仓空余容量不足，请先腾挪或扩容' };
    }
    const fee = host.computeCampTransportFee(total);
    const taken = this._takeTransportSource({
      sourceKind: kind,
      sourceId: from,
      entries: normalized,
      operationId: host._transportOperationId('manual-take', `${kind}:${from}->${to}`)
    });
    if (taken?.ok !== true) {
      const codeMessages = {
        unknownCamp: '源营地不存在',
        unknownCity: '源城池不存在',
        siegeNoTransportOut: '源城池正处于围城中，不可出粮',
        insufficientCampStock: '源营地库存不足',
        insufficientResource: '源城池库存不足'
      };
      return { ok: false, code: taken?.code || 'insufficientCampStock', codeMessage: taken?.codeMessage || codeMessages[taken?.code] || '货源扣减未成功' };
    }
    const ambush = host._resolveTransportAmbush(normalized);
    const hasDelivered = Object.keys(ambush.entries).length > 0;
    const added = hasDelivered
      ? ledger.addCampStock({
        campId: to,
        entries: ambush.entries,
        operationId: host._transportOperationId('manual-add', `${kind}:${from}->${to}`)
      })
      : { ok: true };
    if (added?.ok !== true) {
      this._refundTransportSource({
        sourceKind: kind,
        sourceId: from,
        entries: normalized,
        operationId: host._transportOperationId('manual-refund', `${kind}:${from}->${to}`)
      });
      this._commitCityChangesIfNeeded(kind === 'city');
      return { ok: false, code: added?.code || 'campCapacityExceeded', codeMessage: '目标营地仓库已满，运输货物已退回源仓库' };
    }
    const charged = fee > 0
      ? host._chargeCampTransportFee(fee, to, host._transportOperationId('manual-fee', `${kind}:${from}->${to}`), { allowCampFoodFallback: false })
      : { paid: 0 };
    this._commitCityChangesIfNeeded(kind === 'city');
    host.scene.syncFoodLedgerArmies?.();
    host.scene.syncWarLogisticsState?.();
    if (ambush.ambushed) host._notifyTransportAmbush({ sourceCampId: from, targetCampId: to, lost: ambush.lost });
    return {
      ok: true,
      sourceKind: kind,
      sourceId: from,
      sourceCampId: kind === 'camp' ? from : null,
      sourceCityId: kind === 'city' ? from : null,
      targetCampId: to,
      entries: normalized,
      delivered: ambush.entries,
      lost: ambush.lost,
      ambushed: ambush.ambushed,
      fee: charged.paid || 0
    };
  }

  /**
   * 手动单趟运输补齐升级缺口（源支持营地或己方城池；按源现有库存有多少装多少，运费/遇袭走同一运输通道；
   * 不自动升级——补满后由玩家点击「升级」）。
   */
  requestCampManualTransportForUpgrade({
    campId = null,
    sourceCampId = null,
    sourceCityId = null,
    sourceKind = null
  } = {}) {
    const host = this.host;
    const scene = host.scene;
    const snapshot = host.getCampUpgradeSnapshot({ campId });
    if (!snapshot) return { ok: false, code: 'campUnavailable' };
    if (!snapshot.nextLevel) return { ok: false, code: 'maxCampLevel' };
    if (snapshot.missingTotal <= 0) {
      scene._showScreenTip?.('当前营地仓库已满足升级资源，可直接升级。', { title: '单趟运输' });
      return { ok: false, code: 'noMissingResources' };
    }
    const kind = sourceKind === 'city' || sourceKind === 'camp'
      ? sourceKind
      : (sourceCityId ? 'city' : (sourceCampId ? 'camp' : (snapshot.autoRouteSourceKind || 'camp')));
    let source = kind === 'city' ? (sourceCityId || null) : (sourceCampId || null);
    if (!source && !sourceCampId && !sourceCityId) source = snapshot.autoRouteSourceId;
    if (!source) {
      scene._showScreenTip?.('本方其他营地与己方城池暂无本次缺口资源。', { title: '单趟运输' });
      return { ok: false, code: 'noTransportSource' };
    }
    const stock = this._getTransportSourceStock(kind, source);
    if (!stock) {
      const code = kind === 'city' ? 'unknownCity' : 'unknownCamp';
      const city = kind === 'city' ? this._cityAdmin()?.getCity?.(source) : null;
      if (city?.status === 'UNDER_SIEGE') {
        scene._showScreenTip?.('源城池正处于围城中，不可出粮。', { title: '单趟运输' });
        return { ok: false, code: 'siegeNoTransportOut', codeMessage: '源城池正处于围城中，不可出粮' };
      }
      return { ok: false, code, codeMessage: kind === 'city' ? '源城池不存在' : '源营地不存在' };
    }
    const entries = {};
    for (const entry of snapshot.costs || []) {
      if (!(entry.missing > 0)) continue;
      const have = Math.max(0, Math.floor(Number(stock[entry.key]) || 0));
      const take = Math.min(entry.missing, have);
      if (take > 0) entries[entry.key] = take;
    }
    if (Object.keys(entries).length === 0) {
      scene._showScreenTip?.(`${kind === 'city' ? '源城池' : '源营地'}没有本次升级缺口资源。`, { title: '单趟运输' });
      return { ok: false, code: 'noTransportSourceStock', codeMessage: `${kind === 'city' ? '源城池' : '源营地'}没有本次升级缺口资源。` };
    }
    const result = this.requestCampManualTransport({
      sourceKind: kind,
      sourceId: source,
      targetCampId: snapshot.campId,
      entries
    });
    if (result?.ok === true) {
      const lostDesc = result.ambushed
        ? `，途中遇袭损失 ${formatResourceEntries(result.lost)}`
        : '';
      scene._showScreenTip?.(
        `已从 ${source} 单趟运输至 ${snapshot.campId}：${formatResourceEntries(entries)}${lostDesc}（运费 ${result.fee || 0} 铜钱）。`,
        { title: '单趟运输' }
      );
      result.tipShown = true;
    }
    return result;
  }

  /** 自动循环运输推进（节流 1s；源营地/城池 → 目标营地真实扣源，扣运费，遇袭风险；缺货或围城中静默等待）。 */
  _processAutoTransportRoutes(deltaTime = 0) {
    const host = this.host;
    host._loadAutoTransportRoutes();
    if (!Array.isArray(host._autoTransportRoutes) || host._autoTransportRoutes.length === 0) return;
    host._autoTransportClock += Math.max(0, Number(deltaTime) || 0);
    if (host._autoTransportClock < 1000) return;
    host._autoTransportClock = 0;
    const ledger = host.scene.foodLedgerSystem;
    if (!ledger?.addCampStock) return;
    let touchedCity = false;
    let movedAny = false;
    for (const route of host._autoTransportRoutes) {
      if (route.enabled === false) continue;
      const kind = route.sourceKind === 'city' ? 'city' : 'camp';
      const sourceId = String(route.sourceId || route.sourceCampId || '');
      if (!sourceId || (kind === 'camp' && sourceId === route.targetCampId)) continue;
      const target = ledger.getCamp?.(route.targetCampId);
      if (!target) continue;
      const stock = this._getTransportSourceStock(kind, sourceId);
      if (!stock) continue;
      const capacityRoom = this._campCapacityRoom(target);
      if (capacityRoom <= 0) continue;
      const entries = {};
      let room = capacityRoom;
      for (const [key, want] of Object.entries(route.entries || {})) {
        if (room <= 0) break;
        const have = Math.max(0, Math.floor(Number(stock[key]) || 0));
        const take = Math.min(have, Math.max(0, Math.floor(Number(want) || 0)), room);
        if (take > 0) { entries[key] = take; room -= take; }
      }
      if (Object.keys(entries).length === 0) continue;
      const taken = this._takeTransportSource({
        sourceKind: kind,
        sourceId,
        entries,
        operationId: host._transportOperationId('auto-take', `${kind}:${sourceId}->${route.targetCampId}`)
      });
      if (taken?.ok !== true) continue;
      if (kind === 'city') touchedCity = true;
      movedAny = true;
      const ambush = host._resolveTransportAmbush(entries);
      const hasDelivered = Object.keys(ambush.entries).length > 0;
      const added = hasDelivered
        ? ledger.addCampStock({
          campId: route.targetCampId,
          entries: ambush.entries,
          operationId: host._transportOperationId('auto-add', `${kind}:${sourceId}->${route.targetCampId}`)
        })
        : { ok: true };
      if (added?.ok !== true) {
        this._refundTransportSource({
          sourceKind: kind,
          sourceId,
          entries,
          operationId: host._transportOperationId('auto-refund', `${kind}:${sourceId}->${route.targetCampId}`)
        });
        continue;
      }
      const total = Object.values(entries).reduce((sum, value) => sum + value, 0);
      const fee = host.computeCampTransportFee(total);
      if (fee > 0) host._chargeCampTransportFee(fee, route.targetCampId, host._transportOperationId('auto-fee', `${kind}:${sourceId}->${route.targetCampId}`), { allowCampFoodFallback: false });
      if (ambush.ambushed) {
        host._notifyTransportAmbush({ sourceCampId: sourceId, targetCampId: route.targetCampId, lost: ambush.lost });
      }
    }
    if (touchedCity) this._commitCityChangesIfNeeded(true);
    if (movedAny) {
      host.scene.syncFoodLedgerArmies?.();
      host.scene.syncWarLogisticsState?.();
    }
  }
}
