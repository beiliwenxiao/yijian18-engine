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

import { resolveUnitClass } from '../../../src/systems/ArmyCommandSystem.js';

/** 训练骑兵（模块 15 · M15-6）：单兵训练时长（毫秒）/ 每座训练场队列容量 / 购马具军饷价。 */
const TRAIN_CAVALRY_MS = 12000;
const TRAIN_QUEUE_CAPACITY_PER_GROUND = 5;
const HARNESS_PRICE_COPPER = 150;
/** 马具物品 id（library.json items）。 */
const HARNESS_ITEM_ID = 'item.horse.harness';

/**
 * S02CampDecreeProduction - 营地对内政令面板与军备/骑兵/征兵生产子模块（B3-13 从 S02ArmyRescueFlow 抽出）。
 *
 * 覆盖：政令可用性/消耗/缺失文案与快照、政令执行分发与账本退款、购马具、战马购置、运输车打造、
 * 士兵征募、骑兵训练队列（训练/推进/完训结算）。
 * 账本/队列状态与场景引用仍归 S02ArmyRescueCoordinator：本类通过注入的 `host` 引用读写宿主字段与方法，
 * 原类保留同名薄委托以兼容外部面板与既有测试。
 */
export class S02CampDecreeProduction {
  /** @param {S02ArmyRescueCoordinator} host 原协调器宿主 */
  constructor(host) {
    this.host = host;
  }

  /** 政令页是否可执行：营地已立 + 当前在 S02 营地场景 + 人在营地范围内（需在营地内整备）。 */
  _decreeAvailability() {
    const host = this.host;
    const scene = host.scene;
    if (scene.currentSceneId !== 'S02') {
      return { ok: false, hint: '需在营地内整备（回军营营帐可下达政令）。' };
    }
    if (host.campFoundation.isCampReady() !== true) {
      return { ok: false, hint: '先完成扎营，才能下达政令。' };
    }
    if (host.campFoundation.isPlayerInCamp() !== true) {
      return { ok: false, hint: '需在营地内整备（回到营地范围内）。' };
    }
    return { ok: true, hint: null };
  }

  /** 政令价格表（资源缺口文案 + 成本说明共用；缺料按实际持有量算差多少）。 */
  _decreeCostText(entries) {
    const host = this.host;
    return entries.map(entry => `${entry.label} ${entry.quantity}`).join(' · ');
  }

  /** 政令资源缺口：返回 [{label, amount}]（amount = 还差多少）。 */
  _decreeMissing(entries, inventory) {
    const host = this.host;
    const missing = [];
    for (const entry of entries) {
      let have = 0;
      if (entry.itemId === 'resource.food') have = Number(inventory?.getLedgerCount?.('resource.food')) || 0;
      else if (entry.itemId === 'currency.copper') have = Number(inventory?.getLedgerCount?.('currency.copper')) || 0;
      else have = Number(inventory?.getItemCount?.(entry.itemId)) || 0;
      if (have < entry.quantity) missing.push({ label: entry.label, amount: entry.quantity - have });
    }
    return missing;
  }

  /**
   * 政令页快照（CampBuildPanel 数据源）：资源行 + 政令行 + 已拥有计数。
   * 行结构 { key, name, detail, buttonLabel, disabled, reason }。
   * 工坊器械（M15-7 本期不做）不列入政令行，扩展记录仅保留在规格文档。
   */
  getDecreeSnapshot() {
    const host = this.host;
    const scene = host.scene;
    if (scene.currentSceneId !== 'S02') {
      return {
        campReady: false, inCamp: false, hint: '需在营地内整备（回军营营帐可下达政令）。',
        resources: null, rows: [], footer: ''
      };
    }
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const resources = {
      food: Math.max(0, Math.floor(Number(inventory?.getLedgerCount?.('resource.food')) || 0)),
      copper: Math.max(0, Math.floor(Number(inventory?.getLedgerCount?.('currency.copper')) || 0)),
      wood: Math.max(0, Math.floor(Number(inventory?.getItemCount?.('resource.wood')) || 0)),
      iron: Math.max(0, Math.floor(Number(inventory?.getItemCount?.('resource.iron')) || 0))
    };
    const availability = host._decreeAvailability();
    const inCamp = availability.ok === true;
    const inCombat = scene.combatSystem?.isInCombat?.() === true;
    const rowState = (entries, extraDisabled = false, extraReason = '') => {
      const missing = host._decreeMissing(entries, inventory);
      const disabled = !inCamp || missing.length > 0 || extraDisabled;
      let reason = '';
      if (!inCamp) reason = '需在营地内整备';
      else if (missing.length > 0) reason = `差 ${missing.map(m => `${m.label} ${m.amount}`).join('、')}`;
      else if (extraDisabled) reason = extraReason;
      return { disabled, reason };
    };
    const towerCosts = (scene.constructionSystem?.getDefinition?.('construction.camp.arrow_tower')?.costs || [])
      .map(entry => ({ ...entry, label: entry.itemId === 'resource.wood' ? '木材' : '铁料' }));
    const convoyEntries = [
      { itemId: 'resource.wood', label: '木材', quantity: 60 },
      { itemId: 'resource.iron', label: '铁料', quantity: 10 }
    ];
    const horseEntries = [{ itemId: 'currency.copper', label: '军饷', quantity: 600 }];
    const recruitEntries = [
      { itemId: 'resource.food', label: '军粮', quantity: 10 },
      { itemId: 'currency.copper', label: '军饷', quantity: 1000 }
    ];
    const admission = scene.armyCommandFlow?.getLegionAdmission?.();
    const legionFull = admission != null && admission.ok !== true;
    const charityEntries = [{ itemId: 'resource.food', label: '军粮', quantity: 10 }, { itemId: 'currency.copper', label: '军饷', quantity: 50 }];
    const devoutPoolCount = Number(scene.s02ArmyRescueCoordinator?.getDevoutVillagerCount?.()) || 0;
    const rows = [
      {
        key: 'craftConvoy', name: '造车', buttonLabel: '制造',
        detail: `运输车（跟随军团）· ${host._decreeCostText(convoyEntries)}`,
        ...rowState(convoyEntries)
      },
      {
        key: 'buyHorse', name: '购马', buttonLabel: '购买',
        detail: `战马（牵引运输车）· ${host._decreeCostText(horseEntries)}`,
        ...rowState(horseEntries)
      },
      {
        key: 'buildTower', name: '造箭塔', buttonLabel: '建造',
        detail: `营地固定防御塔（选址建造）· ${host._decreeCostText(towerCosts)}`,
        ...rowState(towerCosts)
      },
      {
        key: 'recruit', name: '征兵', buttonLabel: '征募',
        detail: `黄巾信众 1 名 · ${host._decreeCostText(recruitEntries)}`,
        ...rowState(recruitEntries, inCombat || legionFull,
          inCombat ? '战斗中' : '军团已满员')
      },
      {
        key: 'devoutRelief', name: '施粥发钱周济', buttonLabel: '周济',
        detail: `施粥发钱周济村民，概率感召虔诚的村民入兵源池（现有虔诚的村民 ${devoutPoolCount}）· ${host._decreeCostText(charityEntries)}`,
        ...rowState(charityEntries, inCombat, '战斗中')
      },
      ...host._decreeTrainingRows(inventory, inCamp)
    ];
    const carts = [...(host.playerConvoy?.carts?.values?.() || [])]
      .filter(entry => entry?.destroyed !== true).length;
    const horses = host.playerConvoy?.horses?.size || 0;
    const towers = host.campFoundation.countCompletedCampBuildings('arrowTower');
    const trainingGrounds = host.campFoundation.countCompletedCampBuildings('trainingGround');
    const harnesses = Math.max(0, Math.floor(Number(inventory?.getItemCount?.(HARNESS_ITEM_ID)) || 0));
    return {
      campReady: true,
      inCamp,
      hint: availability.hint,
      resources,
      rows,
      footer: `已拥有：运输车 ${carts} · 战马 ${horses} · 马具 ${harnesses} · 箭塔 ${towers} · 训练场 ${trainingGrounds}`
    };
  }

  /**
   * M15-6 政令行：购马具（军饷 150）+ 训练骑兵（1 步兵+1 马匹+1 马具+1 武器→1 骑兵）。
   * 训练队列按训练场计容量（每座默认 1 批 5 人），逐人完成；行内显示训练进度与剩余时间。
   */
  _decreeTrainingRows(inventory, inCamp) {
    const host = this.host;
    const harnessCount = Math.max(0, Math.floor(Number(inventory?.getItemCount?.(HARNESS_ITEM_ID)) || 0));
    const harnessEntries = [{ itemId: 'currency.copper', label: '军饷', quantity: HARNESS_PRICE_COPPER }];
    const harnessMissing = host._decreeMissing(harnessEntries, inventory);
    let harnessReason = '';
    if (!inCamp) harnessReason = '需在营地内整备';
    else if (harnessMissing.length > 0) harnessReason = `差 ${harnessMissing.map(m => `${m.label} ${m.amount}`).join('、')}`;
    const trainingGrounds = host.campFoundation.countCompletedCampBuildings('trainingGround');
    const queue = host._cavalryTrainingQueue();
    const capacity = Math.max(0, trainingGrounds * TRAIN_QUEUE_CAPACITY_PER_GROUND);
    const queued = queue.length;
    const laneHeads = [];
    for (let lane = 0; lane < Math.max(1, trainingGrounds); lane += 1) {
      const head = queue.find(entry => (
        (Math.max(0, Number(entry?.lane) || 0) % Math.max(1, trainingGrounds)) === lane
      ));
      if (head) laneHeads.push(Math.max(0, Math.ceil(Number(head.remainingMs) || 0)));
    }
    const remainingMs = laneHeads.length > 0 ? Math.max(...laneHeads) : 0;
    const remainingText = `${Math.floor(remainingMs / 60000)}:${String(Math.ceil((remainingMs % 60000) / 1000)).padStart(2, '0')}`;
    const candidates = host._trainingCandidates();
    const horses = Number(host.playerConvoy?.horses?.size) || 0;
    const weapon = host._trainingWeaponEntry();
    const cavalryAllowed = host.campFoundation?.isBlueprintCavalryTrainingAllowed?.() ?? true;
    let trainReason = '';
    if (!inCamp) trainReason = '需在营地内整备';
    else if (!cavalryAllowed) trainReason = '需大营蓝图开放骑兵训练';
    else if (trainingGrounds < 1) trainReason = '需先建成训练场';
    else if (candidates.length < 1) trainReason = '无可训练的步兵';
    else if (horses < 1) trainReason = '缺战马';
    else if (harnessCount < 1) trainReason = '缺马具';
    else if (!weapon) trainReason = '缺武器';
    else if (queued >= capacity) trainReason = '训练队列已满';
    const queueText = trainingGrounds < 1
      ? '需训练场'
      : (queued > 0 ? `训练中 ${queued}/${capacity} · 剩余 ${remainingText}` : `队列 ${queued}/${capacity}`);
    return [
      {
        key: 'buyHarness', name: '购马具', buttonLabel: '购买',
        detail: `马具 1 套（骑兵训练用，现有 ${harnessCount}）· 军饷 ${HARNESS_PRICE_COPPER}`,
        disabled: !inCamp || harnessMissing.length > 0,
        reason: harnessReason
      },
      {
        key: 'trainCavalry', name: '训练骑兵', buttonLabel: '训练',
        detail: `步兵+战马+马具+武器 → 骑兵 · ${queueText}`,
        disabled: Boolean(trainReason),
        reason: trainReason
      }
    ];
  }

  /** 政令页按钮执行（CampBuildPanel.onDecreeAction）：预检在快照置灰 + 执行层兜底。 */
  executeDecreeAction(key) {
    const host = this.host;
    const scene = host.scene;
    const availability = host._decreeAvailability();
    if (availability.ok !== true) {
      scene._showScreenTip?.(availability.hint || '需在营地内整备。', { title: '政令' });
      return { ok: false, code: 'notInCamp' };
    }
    const armyId = host._playerArmyId();
    if (key === 'craftConvoy') return host._craftConvoy(armyId);
    if (key === 'buyHorse') return host.buyHorse(armyId);
    if (key === 'buildTower') {
      const result = host.campFoundation.startBuildPlacement('arrowTower');
      if (result?.ok === true) {
        scene._showScreenTip?.('左键在营地范围内选择箭塔位置（右键取消）。', { title: '造箭塔' });
      } else if (result?.code === 'buildModeBusy') {
        scene._showScreenTip?.('当前有其他建造操作进行中。', { title: '造箭塔' });
      }
      return result;
    }
    if (key === 'recruit') return host.recruitSoldier();
    if (key === 'buyHarness') return host.buyHarness();
    if (key === 'trainCavalry') return host.trainCavalry();
    if (key === 'devoutRelief') return this._devoutCharityRelief();
    return { ok: false, code: 'unknownDecree' };
  }

  /** 施粥发钱周济政令：耗军粮 10 + 军饷 50 做一次周济，按概率感召虔诚的村民入兵源池。 */
  _devoutCharityRelief() {
    const host = this.host;
    const scene = host.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    if (!scene.inventoryTransactions || !inventory?.addLedger) {
      return { ok: false, code: 'inventoryUnavailable' };
    }
    const entries = [{ itemId: 'resource.food', quantity: 10 }, { itemId: 'currency.copper', quantity: 50 }];
    const food = Math.max(0, Number(inventory.getLedgerCount?.('resource.food')) || 0);
    const copper = Math.max(0, Number(inventory.getLedgerCount?.('currency.copper')) || 0);
    if (food < 10 || copper < 50) {
      scene._showScreenTip?.(`周济需军粮 10、军饷 50（现有军粮 ${food}、军饷 ${copper}）。`, { title: '施粥发钱周济' });
      return { ok: false, code: 'insufficientResources' };
    }
    const operationId = `devout-charity:${Date.now().toString(36)}:${Math.floor(Math.random() * 10000)}`;
    const paid = scene.inventoryTransactions.commit({
      type: 'ledgerRemove', inventory, entries, operationId
    });
    if (paid?.ok !== true) {
      scene._showScreenTip?.('周济结算未通过，请稍后再试。', { title: '施粥发钱周济' });
      return { ok: false, code: paid?.code || 'paymentFailed' };
    }
    const result = host.ritual?.grantDevoutCharity?.() || { ok: true, gained: 0 };
    return { ok: true, gained: result.gained || 0 };
  }

  /** 政令失败退还战略物资（ledger 加回；失败仅记录告警，不阻断错误提示）。 */
  _refundLedger(inventory, entries, operationId) {
    const host = this.host;
    const transactions = host.scene.inventoryTransactions;
    if (!transactions || !inventory || !Array.isArray(entries) || entries.length === 0) return false;
    const result = transactions.commit({
      type: 'ledgerAdd',
      inventory,
      entries,
      operationId
    });
    return result?.ok === true;
  }

  /** 马具购买：军饷 150 换 1 套马具入背包（扣款与入包分两步，入包失败退还军饷）。 */
  buyHarness() {
    const host = this.host;
    const scene = host.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    if (!scene.inventoryTransactions || !inventory?.addLedger) {
      return { ok: false, code: 'inventoryUnavailable' };
    }
    const copper = Math.max(0, Math.floor(Number(inventory.getLedgerCount?.('currency.copper')) || 0));
    if (copper < HARNESS_PRICE_COPPER) {
      scene._showScreenTip?.(`购马具需要军饷 ${HARNESS_PRICE_COPPER}（现有军饷 ${copper}）。`, { title: '购马具' });
      return { ok: false, code: 'insufficientResources' };
    }
    const operationId = `harness-buy:${Date.now().toString(36)}:${++host._recruitSeq}`;
    const paid = scene.inventoryTransactions.commit({
      type: 'ledgerRemove',
      inventory,
      entries: [{ itemId: 'currency.copper', quantity: HARNESS_PRICE_COPPER }],
      operationId
    });
    if (paid?.ok !== true) {
      scene._showScreenTip?.('购马具失败：军饷账本结算未通过。', { title: '购马具' });
      return { ok: false, code: paid?.code || 'paymentFailed' };
    }
    const definition = scene.itemRuntimeFactory?.resolveDefinition?.(HARNESS_ITEM_ID)
      || scene.gameLoader?.registries?.items?.get?.(HARNESS_ITEM_ID)
      || { id: HARNESS_ITEM_ID, name: '马具', type: 'material', maxStack: 99 };
    const added = scene.inventoryTransactions.commit({
      type: 'batchAdd',
      inventory,
      entries: [{ item: definition, quantity: 1 }],
      operationId: `${operationId}:item`
    });
    if (added?.ok !== true) {
      scene.inventoryTransactions.commit({
        type: 'ledgerAdd',
        inventory,
        entries: [{ itemId: 'currency.copper', quantity: HARNESS_PRICE_COPPER }],
        operationId: `${operationId}:refund`
      });
      scene._showScreenTip?.('购马具失败：背包无法放入马具，军饷已退还。', { title: '购马具' });
      return { ok: false, code: added?.code || 'addFailed' };
    }
    scene._showScreenTip?.(`购得马具 1 套（军饷-${HARNESS_PRICE_COPPER}）。`, { title: '购马具' });
    return { ok: true, itemId: HARNESS_ITEM_ID };
  }

  /** 训练队列（storyState.cavalryTraining.queue；跨场景/读档保留进度）。 */
  _cavalryTrainingQueue() {
    const host = this.host;
    const training = host._story()?.cavalryTraining;
    return Array.isArray(training?.queue) ? training.queue : [];
  }

  _setCavalryTrainingQueue(queue) {
    const host = this.host;
    const board = host.scene.gameLoader?.blackboard;
    if (typeof board?.set !== 'function') return;
    const story = board.get('storyState') || {};
    board.set('storyState', {
      ...story,
      cavalryTraining: { queue: Array.isArray(queue) ? queue : [] }
    });
  }

  /** 可训练为骑兵的步兵候选：玩家军团存活近战实体（排除已在本队列预约的）。 */
  _trainingCandidates() {
    const host = this.host;
    const scene = host.scene;
    const armyId = host._playerArmyId();
    if (!armyId) return [];
    const reserved = new Set(host._cavalryTrainingQueue().map(entry => String(entry?.soldierUnitId || '')));
    return (scene.entityStore?.all || []).filter(entity => {
      if (!entity || entity.isDead === true || entity.isDying === true) return false;
      if (entity === scene.playerEntity) return false;
      const member = entity.getComponent?.('squadMember');
      if (!member || member.armyId !== armyId) return false;
      if (reserved.has(String(entity.id))) return false;
      const declared = String(member.unitClass || entity.unitClass || '').trim().toLowerCase();
      return resolveUnitClass(entity, declared) === 'melee';
    });
  }

  /** 训练消耗的武器：背包中第一件武器类物品（subType weapon/bow 或 type weapon）。 */
  _trainingWeaponEntry() {
    const host = this.host;
    const inventory = host.scene.playerEntity?.getComponent?.('inventory');
    const slots = Array.isArray(inventory?.slots) ? inventory.slots : [];
    for (const stack of slots) {
      const quantity = Math.floor(Number(stack?.quantity) || 0);
      const item = stack?.item;
      if (!item || quantity <= 0) continue;
      const subType = String(item.subType || '').toLowerCase();
      const type = String(item.type || '').toLowerCase();
      if (subType === 'weapon' || subType === 'bow' || type === 'weapon') {
        return { itemId: String(item.id || ''), quantity };
      }
    }
    return null;
  }

  /**
   * 训练骑兵（政令）：预检 ≥1 训练场/营地内/步兵/战马/马具/武器/队列空位 →
   * 原子扣减（马具+武器走 inventoryTransactions，战马实体移除）→ 入队列排队计时；
   * 逐人完成时把预约步兵改为 unitClass='cavalry' 并同步粮耗。
   */
  trainCavalry() {
    const host = this.host;
    const scene = host.scene;
    const availability = host._decreeAvailability();
    if (availability.ok !== true) {
      scene._showScreenTip?.(availability.hint || '需在营地内整备。', { title: '训练骑兵' });
      return { ok: false, code: 'notInCamp' };
    }
    const trainingGrounds = host.campFoundation.countCompletedCampBuildings('trainingGround');
    if ((host.campFoundation?.isBlueprintCavalryTrainingAllowed?.() ?? true) !== true) {
      scene._showScreenTip?.('当前营地蓝图未开放骑兵训练（需大营 L3）。', { title: '训练骑兵' });
      return { ok: false, code: 'blueprintCavalryLocked' };
    }
    if (trainingGrounds < 1) {
      scene._showScreenTip?.('训练骑兵需要先建成训练场。', { title: '训练骑兵' });
      return { ok: false, code: 'trainingGroundRequired' };
    }
    const queue = [...host._cavalryTrainingQueue()];
    const capacity = Math.max(1, trainingGrounds * TRAIN_QUEUE_CAPACITY_PER_GROUND);
    if (queue.length >= capacity) {
      scene._showScreenTip?.('训练队列已满，等待现有训练完成。', { title: '训练骑兵' });
      return { ok: false, code: 'queueFull' };
    }
    const candidates = host._trainingCandidates();
    if (candidates.length < 1) {
      scene._showScreenTip?.('麾下没有可训练的步兵。', { title: '训练骑兵' });
      return { ok: false, code: 'noSoldier' };
    }
    const horses = Number(host.playerConvoy?.horses?.size) || 0;
    if (horses < 1) {
      scene._showScreenTip?.('训练骑兵需要 1 匹战马（可在政令页购马）。', { title: '训练骑兵' });
      return { ok: false, code: 'noHorse' };
    }
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const harnessCount = Math.max(0, Math.floor(Number(inventory?.getItemCount?.(HARNESS_ITEM_ID)) || 0));
    if (harnessCount < 1) {
      scene._showScreenTip?.('训练骑兵需要 1 套马具（可在政令页购马具，或工坊制作）。', { title: '训练骑兵' });
      return { ok: false, code: 'noHarness' };
    }
    const weapon = host._trainingWeaponEntry();
    if (!weapon) {
      scene._showScreenTip?.('训练骑兵需要 1 件武器（背包中备一件武器）。', { title: '训练骑兵' });
      return { ok: false, code: 'noWeapon' };
    }
    const soldier = candidates[0];
    const operationId = `train-cavalry:${Date.now().toString(36)}:${++host._recruitSeq}`;
    const deducted = scene.inventoryTransactions?.commit({
      type: 'batchRemove',
      inventory,
      entries: [
        { itemId: HARNESS_ITEM_ID, quantity: 1 },
        { itemId: weapon.itemId, quantity: 1 }
      ],
      operationId
    });
    if (deducted?.ok !== true) {
      scene._showScreenTip?.('训练骑兵扣料失败：马具或武器不足。', { title: '训练骑兵' });
      return { ok: false, code: deducted?.code || 'deductFailed' };
    }
    const horseConsumed = host.playerConvoy?.consumeHorse?.();
    if (horseConsumed?.ok !== true) {
      // 战马不足：退还扣料
      const harnessDef = scene.itemRuntimeFactory?.resolveDefinition?.(HARNESS_ITEM_ID)
        || scene.gameLoader?.registries?.items?.get?.(HARNESS_ITEM_ID)
        || { id: HARNESS_ITEM_ID, name: '马具', type: 'material', maxStack: 99 };
      const weaponDef = scene.itemRuntimeFactory?.resolveDefinition?.(weapon.itemId)
        || scene.gameLoader?.registries?.items?.get?.(weapon.itemId)
        || { id: weapon.itemId, name: weapon.itemId, maxStack: 99 };
      scene.inventoryTransactions.commit({
        type: 'batchAdd',
        inventory,
        entries: [{ item: harnessDef, quantity: 1 }, { item: weaponDef, quantity: 1 }],
        operationId: `${operationId}:refund`
      });
      scene._showScreenTip?.('训练骑兵失败：战马不足，材料已退还。', { title: '训练骑兵' });
      return { ok: false, code: 'noHorse' };
    }
    // 训练道分配（多训练场并行）：各训练场一条道，选当前排队人数最少的道
    const grounds = Math.max(1, trainingGrounds);
    const laneLoads = new Array(grounds).fill(0);
    for (const queued of queue) {
      const lane = Math.max(0, Math.min(grounds - 1, Number(queued?.lane) || 0));
      laneLoads[lane] += 1;
    }
    const lane = laneLoads.indexOf(Math.min(...laneLoads));
    const entry = {
      id: `${operationId}:${soldier.id}`,
      soldierUnitId: String(soldier.id),
      remainingMs: TRAIN_CAVALRY_MS,
      totalMs: TRAIN_CAVALRY_MS,
      lane,
      startedAt: Date.now()
    };
    queue.push(entry);
    host._setCavalryTrainingQueue(queue);
    const longestLane = Math.max(...laneLoads.map((load, index) => (index === lane ? load + 1 : load)));
    scene._showScreenTip?.(
      `训练开始：${soldier.name || '步兵'} 入队（队列 ${queue.length} 人，约 ${Math.ceil((longestLane * TRAIN_CAVALRY_MS) / 1000)} 秒完成）。`,
      { title: '训练骑兵' }
    );
    return { ok: true, queueLength: queue.length, entry };
  }

  /**
   * 每帧推进训练队列（S02 协调器 update 调用；deltaTime 秒）：
   * 每座训练场一条训练道并行，道内逐人完成（队首计时）；无可用步兵时保留进度等待补员。
   */
  _updateCavalryTraining(deltaTime = 0) {
    const host = this.host;
    const queue = host._cavalryTrainingQueue();
    if (queue.length === 0) {
      host._trainingLastSec = null;
      return;
    }
    const grounds = Math.max(1, host.campFoundation.countCompletedCampBuildings('trainingGround'));
    const dtMs = Math.max(0, Number(deltaTime) || 0) * 1000;
    let changed = false;
    for (let lane = 0; lane < grounds; lane += 1) {
      const headIndex = queue.findIndex(entry => (
        (Math.max(0, Number(entry?.lane) || 0) % grounds) === lane
      ));
      if (headIndex < 0) continue;
      const head = queue[headIndex];
      head.remainingMs = Math.max(0, Number(head.remainingMs) - dtMs);
      if (head.remainingMs > 0) continue;
      // 无可用步兵（阵亡/不在场）时保留队首等待补员，不误加后备、不丢训练进度
      if (!host._completeCavalryTraining(head)) continue;
      queue.splice(headIndex, 1);
      changed = true;
    }
    const activeHeads = [];
    for (let lane = 0; lane < grounds; lane += 1) {
      const head = queue.find(entry => (Math.max(0, Number(entry?.lane) || 0) % grounds) === lane);
      if (head) activeHeads.push(Number(head.remainingMs) || 0);
    }
    const remainingSec = activeHeads.length > 0 ? Math.ceil(Math.max(...activeHeads) / 1000) : null;
    if (changed || remainingSec !== host._trainingLastSec) {
      host._trainingLastSec = remainingSec;
      host._setCavalryTrainingQueue(queue);
    }
  }

  /** 单个士兵训练完成：把预约步兵改为骑兵（unitClass='cavalry'）并同步后勤粮耗口径。 */
  _completeCavalryTraining(entry) {
    const host = this.host;
    const scene = host.scene;
    const armyId = host._playerArmyId();
    const findEntity = id => (scene.entityStore?.all || []).find(entity => (
      String(entity?.id || '') === String(id || '')
      && entity.isDead !== true && entity.isDying !== true
    ));
    let entity = findEntity(entry?.soldierUnitId);
    if (!entity) {
      // 原预约实体已不在（读档重建/阵亡）：回退同军团任一未预约近战士兵
      const reserved = new Set(host._cavalryTrainingQueue().map(row => String(row?.soldierUnitId || '')));
      entity = (scene.entityStore?.all || []).find(candidate => {
        if (!candidate || candidate.isDead === true || candidate.isDying === true) return false;
        if (candidate === scene.playerEntity) return false;
        const member = candidate.getComponent?.('squadMember');
        if (!member || member.armyId !== armyId) return false;
        if (reserved.has(String(candidate.id))) return false;
        const declared = String(member.unitClass || candidate.unitClass || '').trim().toLowerCase();
        return resolveUnitClass(candidate, declared) === 'melee';
      }) || null;
    }
    if (!entity) return false;
    entity.unitClass = 'cavalry';
    const member = entity.getComponent?.('squadMember');
    if (member) member.unitClass = 'cavalry';
    // 军令系统单位表 unitClass 缓存同步（兵种克制/骑兵冲锋判定口径）
    const armySystem = scene.armyCommandFlow?.system || null;
    const unit = armySystem?.units?.get?.(entity.id);
    if (unit) unit.unitClass = 'cavalry';
    scene.armyOrderFlow?.syncPlayerRosterComposition?.();
    scene.companionSquadFlow?.requestPersist?.();
    scene._showScreenTip?.(`训练完成：${entity.name || '步兵'} 转为骑兵（骑兵冲锋可用）。`, { title: '训练骑兵' });
    return true;
  }

  /**
   * 购马（2026-12-10 马匹来源）：军饷 600 买一匹战马，军团质心旁生成实体。
   * 马不进背包：闲置无骑手时按 140px 计入运输车牵引（1 匹 100%、2 匹 200%）。
   * 扣款走 story.s02.horse.buy 原子事务，结算未通过不生成（与征兵同式）。
   */
  buyHorse(armyId) {
    const host = this.host;
    const scene = host.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const copper = Math.max(0, Number(inventory?.getLedgerCount?.('currency.copper')) || 0);
    if (copper < 600) {
      scene._showScreenTip?.(`购马需要军饷 600（现有军饷 ${copper}）。`, { title: '购马' });
      return { ok: false, code: 'insufficientResources' };
    }
    const gateway = scene.sceneRuntime?.commandGateway;
    const actorRef = scene.playerEntity?.id;
    if (!gateway || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    const request = gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:story.s02.horse.buy:s02horse:${++host._recruitSeq}`,
      payload: { definitionId: 'story.s02.horse.buy' }
    });
    Promise.resolve(request)
      .then(result => {
        if (result?.ok === false) {
          scene._showScreenTip?.('购马失败：物资账本结算未通过。', { title: '购马' });
          return;
        }
        const origin = host._armyCentroid(armyId);
        const spawned = host.playerConvoy?.spawnHorse?.({ position: origin });
        if (spawned?.ok !== true) {
          // 扣款已提交但战马未能生成：按政令语义全额退还军饷（避免扣钱不给马）
          host._refundLedger(inventory, [{ itemId: 'currency.copper', quantity: 600 }],
            `story.horse.refund:${Date.now().toString(36)}:${host._recruitSeq}`);
          scene._showScreenTip?.('购马失败：战马未能生成，军饷已退还。', { title: '购马' });
          return;
        }
        scene._showScreenTip?.(
          '购得战马一匹（军饷-600）：停在军团旁，靠近运输车即可牵引（1 匹 100%、2 匹 200%）。',
          { title: '购马' }
        );
      })
      .catch(() => {
        scene._showScreenTip?.('购马失败：命令网关不可用。', { title: '购马' });
      });
    return { ok: true };
  }

  /** 征兵入口（军团面板按钮）：战斗中拒绝；军团满员拒绝（不允许超上限）；资源不足提示；
   *  成功扣资源并生成 1 名信众入列。 */
  recruitSoldier() {
    const host = this.host;
    const scene = host.scene;
    if (scene.combatSystem?.isInCombat?.() === true) {
      scene._showScreenTip?.('战斗结束后才能征兵。', { title: '征兵' });
      return { ok: false, code: 'inCombat' };
    }
    if (scene.armyCommandFlow?.getLegionAdmission?.().ok !== true) {
      scene._showScreenTip?.('军团已满员，无法征兵。', { title: '征兵' });
      return { ok: false, code: 'legionFull' };
    }
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const food = Math.max(0, Number(inventory?.getLedgerCount?.('resource.food')) || 0);
    const copper = Math.max(0, Number(inventory?.getLedgerCount?.('currency.copper')) || 0);
    if (food < 10 || copper < 1000) {
      scene._showScreenTip?.(
        `征兵需要军粮10、军饷1000（现有军粮 ${food}、军饷 ${copper}）。`,
        { title: '征兵' }
      );
      return { ok: false, code: 'insufficientResources' };
    }
    const gateway = scene.sceneRuntime?.commandGateway;
    const actorRef = scene.playerEntity?.id;
    if (!gateway || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    const request = gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:story.s02.recruit.one:s02recruit:${++host._recruitSeq}`,
      payload: { definitionId: 'story.s02.recruit.one' }
    });
    Promise.resolve(request)
      .then(result => {
        if (result?.ok === false) {
          scene._showScreenTip?.('征兵失败：物资账本结算未通过。', { title: '征兵' });
          return;
        }
        const spawned = host._spawnRecruit();
        if (spawned?.ok === true) {
          scene._showScreenTip?.(spawned.reserved === true
            ? '同屏已满，新兵编入后备（军粮-10，军饷-1000）；有人阵亡时自动补位上场。'
            : '征兵一名黄巾信众入列（军粮-10，军饷-1000）。', { title: '征兵' });
        } else {
          // 扣粮饷已提交但士兵未能生成：全额退还（与购马/购马具同款失败退还语义）
          host._refundLedger(inventory, [
            { itemId: 'resource.food', quantity: 10 },
            { itemId: 'currency.copper', quantity: 1000 }
          ], `story.recruit.refund:${Date.now().toString(36)}:${host._recruitSeq}`);
          scene._showScreenTip?.('征兵失败：士兵未能生成，军粮与军饷已退还。', { title: '征兵' });
        }
      })
      .catch(() => {
        scene._showScreenTip?.('征兵失败：命令网关不可用。', { title: '征兵' });
      });
    return { ok: true };
  }

  /**
   * 生成征兵实体：黄巾信众走友军管线（spawnCompanionMember），squadMember 挂军团 id
   * （companionRule.armyId；一张名册——入列前已由 recruitSoldier 校验统兵上限）。
   * 生成后立即 syncUnits（注册 + 入列不必等下一帧）。
   */
  _spawnRecruit() {
    const host = this.host;
    const scene = host.scene;
    // 同屏已满：不生成实体，编入军团后备（阵亡后自动补位上场）
    const admission = scene.armyCommandFlow?.getLegionAdmission?.();
    if (admission && admission.deploy === false) {
      scene.companionSquadSystem?.addReserve?.(1);
      scene.companionSquadFlow?.requestPersist?.();
      return { ok: true, reserved: true };
    }
    const spawn = scene.spawnCompanionMember;
    if (typeof spawn !== 'function') return { ok: false, code: 'companionSpawnUnavailable' };
    const store = scene.entityStore;
    let unitId = '';
    do {
      host._recruitSeq += 1;
      unitId = `army.recruit.${host._recruitSeq}`;
    } while (store?.getById?.(unitId));
    const anchor = scene.playerEntity?.getComponent?.('transform')?.position || { x: 0, y: 0 };
    const spread = (host._recruitSeq % 5) - 2;
    const entity = spawn({
      unitId,
      blueprint: {
        definitionId: 'enemy.s02_believer',
        faction: 'ally',
        name: '黄巾信众',
        squadMember: { armyId: host._playerArmyId(), formationIndex: 0 }
      },
      position: { x: (Number(anchor.x) || 0) + spread * 24, y: (Number(anchor.y) || 0) + 48 }
    });
    if (!entity) return { ok: false, code: 'spawnFailed' };
    scene.armyCommandFlow?.syncUnits?.();
    host._stewardProjectionTicks = Math.max(host._stewardProjectionTicks, 30);
    host._projectStewardMilestones();
    return { ok: true, unitId };
  }

  /**
   * 造车（2026-12-10 运输车重做）：木材 60 + 铁料 10 → 军团质心旁生成运输车实体
   * （不进背包；可制造、可损毁）。材料原子扣减；生成失败全额退还。
   */
  _craftConvoy(armyId) {
    const host = this.host;
    const scene = host.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    if (!scene.inventoryTransactions || !inventory) return { ok: false, code: 'inventoryUnavailable' };
    const resolveDef = id => scene.itemRuntimeFactory?.resolveDefinition?.(id)
      || scene.gameLoader?.registries?.items?.get?.(id)
      || { id, maxStack: 99 };
    const materialEntries = [
      { itemId: 'resource.wood', quantity: 60 },
      { itemId: 'resource.iron', quantity: 10 }
    ];
    const operationId = `craft-convoy:${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    const committed = scene.inventoryTransactions.commit({
      type: 'batchRemove', inventory,
      entries: materialEntries.map(entry => ({ itemId: entry.itemId, quantity: entry.quantity })),
      operationId
    });
    if (committed?.ok !== true) {
      scene._showScreenTip?.('制造运输车需要木材 60、铁料 10，材料不足。', { title: '造车' });
      return { ok: false, code: committed?.code || 'insufficientMaterials' };
    }
    const origin = host._armyCentroid(armyId);
    const result = host.playerConvoy?.spawnCart?.({ position: origin, mode: 'follow' });
    if (result?.ok !== true) {
      // 生成失败：全额退还材料（forget 后重新提交，保证可重试）
      scene.inventoryTransactions.forgetOperation?.(operationId);
      scene.inventoryTransactions.commit({
        type: 'batchAdd', inventory,
        entries: materialEntries.map(entry => ({ item: resolveDef(entry.itemId), quantity: entry.quantity })),
        operationId: `${operationId}:refund`
      });
      scene._showScreenTip?.('运输车制造失败：材料已退还。', { title: '造车' });
      return result || { ok: false, code: 'spawnFailed' };
    }
    scene._showScreenTip?.(
      '运输车造成：停在军团旁（跟随模式）。走到车旁即可装卸货物，靠近营地仓库会自动交货。',
      { title: '造车' }
    );
    return result;
  }
}
