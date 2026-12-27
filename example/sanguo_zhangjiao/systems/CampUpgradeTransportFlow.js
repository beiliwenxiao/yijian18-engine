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

import { createBlueprintRegistry, resolveBlueprintCosts, evaluateBlueprintRequires } from '../../../src/core/blueprint/BuildingBlueprints.js';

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
  _chargeCampTransportFee(fee, campId, operationId = null) {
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
    if (remaining > 0 && ledger?.takeFromCamp) {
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
    const emergencyEligible = missingTotal > 0 && host.isCampUpgradeEmergencyEligible(id);
    // 自动循环运输路线可用性：存在其他玩家营地持有本次缺口资源（跨营地自动补运）
    let autoRouteSourceId = null;
    if (next && missingTotal > 0 && Array.isArray(ledger.listCamps)) {
      const others = ledger.listCamps({ ownerFactionId: 'player' }).filter(other => other?.campId && other.campId !== id);
      for (const other of others) {
        const hasMissing = costs.some(entry => entry.missing > 0 && (Number(other.stock?.[entry.key]) || 0) > 0);
        if (hasMissing) {
          autoRouteSourceId = other.campId;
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
      autoRouteAvailable: Boolean(autoRouteSourceId),
      autoRouteSourceId,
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
            ? `仓库缺口：${costs.filter(entry => entry.missing > 0).map(entry => `${entry.itemId.replace(/^resource\./, '').replace(/^currency\./, '')} ${entry.missing}`).join('、')}`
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
    const emergencyEligible = host.isCampUpgradeEmergencyEligible(id);
    const useRemote = emergencyRemote === true || (emergencyEligible && (storyAuto === true || dispatchTransport === true));
    const useDispatch = dispatchTransport === true && !useRemote;
    if (missingTotal > 0 && !useRemote && !useDispatch && !storyAuto) {
      if (!silent) {
        scene._showScreenTip?.(
          `升级营地需要：${costs.filter(entry => entry.missing > 0).map(entry => `${entry.itemId.replace(/^resource\./, '')}×${entry.missing}`).join('、')}。可一键调度运输${emergencyEligible ? '或紧急远程调拨' : ''}。`,
          { title: '营地仓库不足' }
        );
      }
      return { ok: false, code: 'campUpgradeResourcesMissing', level, nextLevel: next.level, costs, missingTotal };
    }
    host._campUpgradeBusy = true;
    const upgradeOperationId = `camp-upgrade-cost:${id}:${level}->${next.level}`;
    const feeOperationId = `camp-upgrade-fee:${id}:${level}->${next.level}`;
    try {
      let paidFee = 0;
      let remoteFilled = 0;
      const deductEntries = {};
      if (missingTotal > 0 && (useRemote || useDispatch)) {
        if (useRemote) {
          const fee = host.computeCampTransportFee(missingTotal);
          const charged = host._chargeCampTransportFee(fee, id, feeOperationId);
          paidFee = charged.paid;
          remoteFilled = missingTotal;
        } else {
          // 一键调度运输：按缺口生成运输/采购单，直接扣运费并把缺口补入（不要求逐趟手搬）。
          const fee = host.computeCampTransportFee(missingTotal);
          const charged = host._chargeCampTransportFee(fee, id, feeOperationId);
          paidFee = charged.paid;
          remoteFilled = missingTotal;
        }
        // 本地已有部分照常扣除；缺口部分由调拨补足。
        for (const entry of costs) {
          const take = Math.min(entry.have, entry.quantity);
          if (take > 0) deductEntries[entry.key] = (deductEntries[entry.key] || 0) + take;
        }
      } else if (missingTotal > 0 && storyAuto) {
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
          // 资源在并发中变化：回退（运费已扣仍提示，不静默吞账）
          if (paidFee > 0) ledger.addCampStock({ campId: id, entries: { copper: paidFee }, operationId: `${upgradeOperationId}:feeRefund` });
          return { ok: false, code: taken?.code || 'campUpgradeDeductFailed', detail: taken };
        }
      }
      // 远程/调度补足的部分直接由调拨覆盖本次消耗，不再入仓转一圈；本地部分已在上面扣除。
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
        const suffix = paidFee > 0 ? `（${useRemote ? '紧急远程调拨' : '一键调度运输'}运费 ${paidFee} 铜钱）` : '';
        scene._showScreenTip?.(`营地升级为「${next.name}」，等级 L${next.level}。${suffix}`, { title: '营地升级' });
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

  /** 一键调度运输升级缺口：扣运费并补足缺口后立刻完成升级。 */
  requestCampUpgradeTransport({ campId = null } = {}) {
    const host = this.host;
    return host.requestCampUpgrade({ campId, dispatchTransport: true });
  }

  /** 紧急远程直接调拨：扣运费并补足缺口升级（军队濒饿/士气<50 时可用）。 */
  requestCampUpgradeEmergencyRemote({ campId = null } = {}) {
    const host = this.host;
    return host.requestCampUpgrade({ campId, emergencyRemote: true });
  }

  /** 为下一等级升级缺口设置自动循环运输路线（其他玩家营地 → 目标营地，缺货自动补运）。 */
  setupCampUpgradeAutoRoute({ campId = null, sourceCampId = null } = {}) {
    const host = this.host;
    const scene = host.scene;
    const snapshot = host.getCampUpgradeSnapshot({ campId });
    if (!snapshot) return { ok: false, code: 'campUnavailable' };
    if (!snapshot.nextLevel) return { ok: false, code: 'maxCampLevel' };
    if (snapshot.missingTotal <= 0) {
      scene._showScreenTip?.('当前营地仓库已满足升级资源，无需调度运输。', { title: '自动运输' });
      return { ok: false, code: 'noMissingResources' };
    }
    const source = sourceCampId || snapshot.autoRouteSourceId;
    if (!source) {
      scene._showScreenTip?.('没有其他营地持有本次升级缺口资源，无法设置自动运输路线。', { title: '自动运输' });
      return { ok: false, code: 'noTransportSource' };
    }
    const entries = {};
    for (const entry of snapshot.costs || []) {
      if (entry.missing > 0) entries[entry.key] = (entries[entry.key] || 0) + entry.missing;
    }
    if (Object.keys(entries).length === 0) return { ok: false, code: 'noMissingResources' };
    const result = host.registerAutoTransportRoute({
      sourceCampId: source,
      targetCampId: snapshot.campId,
      entries
    });
    if (result?.ok === true) {
      scene._showScreenTip?.(
        `已设置自动运输路线：${source} → ${snapshot.campId}，缺口资源将自动往返补运（扣运费）。`,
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

  /** 紧急升级弹窗提示：军团濒饿或士气 < 50 且升级有缺口时自动打开营地面板。 */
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
      host.scene._showScreenTip?.(
        `军情紧急：军团粮草/士气告急，可远程直接调拨营地升级物资（运费 ${snapshot.transportFee} 铜钱）。`,
        { title: '紧急调拨' }
      );
    }
  }

  /** 自动循环运输路线登记（轻 SLG 的自动运输档位：无路由时可配置源营地→目标营地）。 */
  registerAutoTransportRoute(route = {}) {
    const host = this.host;
    const targetCampId = String(route.targetCampId || route.campId || host.campId || '').trim();
    const sourceCampId = String(route.sourceCampId || '').trim();
    if (!targetCampId || !sourceCampId || sourceCampId === targetCampId) {
      return { ok: false, code: 'invalidTransportRoute' };
    }
    const entries = route.entries && typeof route.entries === 'object'
      ? Object.fromEntries(Object.entries(route.entries)
        .map(([key, amount]) => [key, Math.max(0, Math.floor(Number(amount) || 0))])
        .filter(([, amount]) => amount > 0))
      : null;
    if (!entries || Object.keys(entries).length === 0) return { ok: false, code: 'entriesRequired' };
    host._loadAutoTransportRoutes();
    const existing = host._autoTransportRoutes.find(item => item.targetCampId === targetCampId && item.sourceCampId === sourceCampId);
    if (existing) Object.assign(existing, { entries, enabled: route.enabled !== false });
    else host._autoTransportRoutes.push({ sourceCampId, targetCampId, entries, enabled: route.enabled !== false });
    host._persistAutoTransportRoutes();
    return { ok: true, route: { sourceCampId, targetCampId, entries } };
  }

  _loadAutoTransportRoutes() {
    const host = this.host;
    if (host._autoTransportRoutesLoaded === true) return;
    host._autoTransportRoutesLoaded = true;
    const story = host.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    if (Array.isArray(story.campTransportRoutes)) {
      host._autoTransportRoutes = story.campTransportRoutes.map(route => ({
        sourceCampId: String(route.sourceCampId || ''),
        targetCampId: String(route.targetCampId || ''),
        entries: { ...(route.entries || {}) },
        enabled: route.enabled !== false
      })).filter(route => route.sourceCampId && route.targetCampId);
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
        sourceCampId: route.sourceCampId,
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
    const desc = Object.entries(lost).map(([key, qty]) => `${key}×${qty}`).join('、');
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

  /** 手动单趟运输（源营地→目标营地，扣运费；遇袭按概率损耗；成功即到账，便于跨场景战略调度）。 */
  requestCampManualTransport({ sourceCampId = null, targetCampId = null, entries = null } = {}) {
    const host = this.host;
    const ledger = host.scene.foodLedgerSystem;
    const from = String(sourceCampId || '').trim();
    const to = String(targetCampId || host._resolveCampId(null) || '').trim();
    if (!ledger?.takeFromCamp || !ledger?.addCampStock) return { ok: false, code: 'campLedgerUnavailable' };
    if (!from || !to || from === to) return { ok: false, code: 'invalidTransportRoute' };
    const normalized = {};
    for (const [key, amount] of Object.entries(entries && typeof entries === 'object' ? entries : {})) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty > 0) normalized[key] = qty;
    }
    if (Object.keys(normalized).length === 0) return { ok: false, code: 'entriesRequired' };
    if (!ledger.getCamp?.(from) || !ledger.getCamp?.(to)) return { ok: false, code: 'unknownCamp' };
    const total = Object.values(normalized).reduce((sum, value) => sum + value, 0);
    const fee = host.computeCampTransportFee(total);
    const taken = ledger.takeFromCamp({
      campId: from,
      entries: normalized,
      operationId: host._transportOperationId('manual-take', `${from}->${to}`)
    });
    if (taken?.ok !== true) return { ok: false, code: taken?.code || 'insufficientCampStock' };
    const ambush = host._resolveTransportAmbush(normalized);
    const hasDelivered = Object.keys(ambush.entries).length > 0;
    const added = hasDelivered
      ? ledger.addCampStock({
        campId: to,
        entries: ambush.entries,
        operationId: host._transportOperationId('manual-add', `${from}->${to}`)
      })
      : { ok: true };
    if (added?.ok !== true) {
      ledger.addCampStock({
        campId: from,
        entries: normalized,
        operationId: host._transportOperationId('manual-refund', `${from}->${to}`)
      });
      return { ok: false, code: added?.code || 'campCapacityExceeded' };
    }
    const charged = fee > 0 ? host._chargeCampTransportFee(fee, to) : { paid: 0 };
    if (ambush.ambushed) host._notifyTransportAmbush({ sourceCampId: from, targetCampId: to, lost: ambush.lost });
    return {
      ok: true,
      sourceCampId: from,
      targetCampId: to,
      entries: normalized,
      delivered: ambush.entries,
      lost: ambush.lost,
      ambushed: ambush.ambushed,
      fee: charged.paid || 0
    };
  }

  /**
   * 手动单趟运输补齐升级缺口（升级面板「单趟运输」档位）：
   * 从源营地现有库存按缺口逐项装车（有多少运多少），运费/遇袭走同一运输通道；
   * 不自动升级——补满后由玩家点击「升级」。
   */
  requestCampManualTransportForUpgrade({ campId = null, sourceCampId = null } = {}) {
    const host = this.host;
    const scene = host.scene;
    const snapshot = host.getCampUpgradeSnapshot({ campId });
    if (!snapshot) return { ok: false, code: 'campUnavailable' };
    if (!snapshot.nextLevel) return { ok: false, code: 'maxCampLevel' };
    if (snapshot.missingTotal <= 0) {
      scene._showScreenTip?.('当前营地仓库已满足升级资源，可直接升级。', { title: '单趟运输' });
      return { ok: false, code: 'noMissingResources' };
    }
    const source = sourceCampId || snapshot.autoRouteSourceId;
    if (!source) {
      scene._showScreenTip?.('没有其他营地持有本次升级缺口资源。', { title: '单趟运输' });
      return { ok: false, code: 'noTransportSource' };
    }
    const sourceCamp = scene.foodLedgerSystem?.getCamp?.(source);
    if (!sourceCamp) return { ok: false, code: 'unknownCamp' };
    const entries = {};
    for (const entry of snapshot.costs || []) {
      if (!(entry.missing > 0)) continue;
      const have = Math.max(0, Math.floor(Number(sourceCamp.stock?.[entry.key]) || 0));
      const take = Math.min(entry.missing, have);
      if (take > 0) entries[entry.key] = take;
    }
    if (Object.keys(entries).length === 0) {
      scene._showScreenTip?.('源营地没有本次升级缺口资源。', { title: '单趟运输' });
      return { ok: false, code: 'noTransportSourceStock' };
    }
    const result = host.requestCampManualTransport({
      sourceCampId: source,
      targetCampId: snapshot.campId,
      entries
    });
    if (result?.ok === true) {
      const lostDesc = result.ambushed
        ? `，途中遇袭损失 ${Object.entries(result.lost || {}).map(([key, qty]) => `${key}×${qty}`).join('、')}`
        : '';
      scene._showScreenTip?.(
        `已从 ${source} 单趟运输至 ${snapshot.campId}：${Object.entries(entries).map(([key, qty]) => `${key}×${qty}`).join('、')}${lostDesc}（运费 ${result.fee || 0} 铜钱）。`,
        { title: '单趟运输' }
      );
    }
    return result;
  }

  /** 自动循环运输推进（节流 1s；源营地→目标营地转移，扣运费，遇袭风险；缺货静默等待）。 */
  _processAutoTransportRoutes(deltaTime = 0) {
    const host = this.host;
    host._loadAutoTransportRoutes();
    if (!Array.isArray(host._autoTransportRoutes) || host._autoTransportRoutes.length === 0) return;
    host._autoTransportClock += Math.max(0, Number(deltaTime) || 0);
    if (host._autoTransportClock < 1000) return;
    host._autoTransportClock = 0;
    const ledger = host.scene.foodLedgerSystem;
    if (!ledger?.takeFromCamp || !ledger?.addCampStock) return;
    for (const route of host._autoTransportRoutes) {
      if (route.enabled === false) continue;
      const source = ledger.getCamp?.(route.sourceCampId);
      const target = ledger.getCamp?.(route.targetCampId);
      if (!source || !target) continue;
      const entries = {};
      for (const [key, want] of Object.entries(route.entries || {})) {
        const have = Math.max(0, Math.floor(Number(source.stock?.[key]) || 0));
        const take = Math.min(have, Math.max(0, Math.floor(Number(want) || 0)));
        if (take > 0) entries[key] = take;
      }
      if (Object.keys(entries).length === 0) continue;
      const total = Object.values(entries).reduce((sum, value) => sum + value, 0);
      const fee = host.computeCampTransportFee(total);
      const taken = ledger.takeFromCamp({
        campId: route.sourceCampId,
        entries,
        operationId: host._transportOperationId('auto-take', `${route.sourceCampId}->${route.targetCampId}`)
      });
      if (taken?.ok !== true) continue;
      const ambush = host._resolveTransportAmbush(entries);
      const hasDelivered = Object.keys(ambush.entries).length > 0;
      const added = hasDelivered
        ? ledger.addCampStock({
          campId: route.targetCampId,
          entries: ambush.entries,
          operationId: host._transportOperationId('auto-add', `${route.sourceCampId}->${route.targetCampId}`)
        })
        : { ok: true };
      if (added?.ok !== true) {
        // 目标仓满：退回源营地（避免吞货）
        ledger.addCampStock({
          campId: route.sourceCampId,
          entries,
          operationId: host._transportOperationId('auto-refund', `${route.sourceCampId}->${route.targetCampId}`)
        });
        continue;
      }
      if (fee > 0) host._chargeCampTransportFee(fee, route.targetCampId);
      if (ambush.ambushed) {
        host._notifyTransportAmbush({ sourceCampId: route.sourceCampId, targetCampId: route.targetCampId, lost: ambush.lost });
      }
    }
  }
}
