/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-30
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { toLedgerResourceKey } from '../../../src/core/blueprint/BuildingBlueprints.js';
import { resourceLabel } from '../../../src/systems/MultiSourceDispatch.js';

/**
 * CampVeinPorterFlow - 民夫外勤采矿子模块（勘探经济 M3）
 *
 * 宿主委托模式与 CampProductionStashFlow 一致：通过注入的 host（CampFoundationFlow 或测试夹具）读写
 * `_workerAssignments` / `_workerWalks` / `_workerAnchors` 与 `_walkWorkerTo` / `_releaseWorker`。
 *
 * 铁律：
 * 1. 每一单位矿都 1:1 来自 storyState.veins（veinLedger.consumeVein），绝无虚空 addCampStock；
 * 2. 玩家显式配置矿点与人数（storyState.campVeinAssignments[campId].counts），不自动派岗、不强拉工位民夫；
 * 3. 仓满不吞矿（民夫背着 carryQty 原地 waitingSpace 重试，不重复扣储量）；民夫外勤不耗玩家铁镐；
 * 4. 保护性停工明示原因（矿空清配额、仓满等位、战时避难、守敌未清、道路受阻、玩家召回）；
 * 5. 坐标一致性：`_walkWorkerTo`、`host.getCampCenter()`、`camp.position`、`entity.transform.position`
 *    在本引擎中全部为世界坐标，因此本模块移动与距离统一使用世界坐标（distance 对平移偏移不变）。
 */

const ITEM_NAME_FALLBACK = Object.freeze({ iron: '铁料', wood: '木材', food: '粮食', herb: '草药' });
const FULL_TIP_COOLDOWN_SEC = 60;

export const VEIN_PORTER_LABELS = Object.freeze({
  adjustAdd: '增派',
  adjustRemove: '减少',
  recallAll: '召回全部外勤',
  lockedHint: '民夫外勤采矿需营地升至 L2 军营解锁',
  guardedStatus: '守敌未清',
  tooFarHint: '距离过远，无法由本国民夫外勤（请亲采、建分营或走运输）'
});

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function itemLabelOf(key) {
  const label = resourceLabel(key);
  if (label && label !== key) return label;
  return ITEM_NAME_FALLBACK[key] || key;
}

export class CampVeinPorterFlow {
  constructor(host, options = {}) {
    this.host = host;
    this._options = options;
    this.veinLedger = options.veinLedger || host.veinLedger || null;
    this.foodLedger = options.foodLedger || host.foodLedger || null;

    /** @type {Map<string, Object>} workerId → PorterState */
    this.porters = new Map();
    /** 读档时 worker 实体暂未挂载的在途负重（绝不丢弃，挂载或代领入仓后清除） */
    this._pendingInTransit = new Map();

    this._clockSeconds = num(host._logisticsClock, 0);
    this._syncTimer = 1; // 首帧立即同步一次
    this._pendingTimer = 0;
    this._forceSync = false;
    this._wasWartime = host._wartimeSheltered === true;
    this._awaySinceMs = null;
    this._lastFullTipClock = -9999;
    this._lastBlockTipClock = -9999;
    this._depletedNotified = new Set();
    this._blockedUntil = new Map();
    this._snapshotCache = new Map();
    this._snapshotDirty = true;
    this._fallbackSeq = 0;
    this._restored = false;
    this._restoringOffline = false;

    this.restoreFromBlackboard();
  }

  // ─── 外部依赖与黑板读写 ─────────────────────────────────

  _veins() {
    return this.veinLedger
      || this.host.veinLedger
      || this.host.scene?._getVeinLedgerService?.()
      || this.host.scene?.veinLedgerService
      || this.host.scene?.context?.services?.veinLedger
      || null;
  }

  _ledger() {
    return this.foodLedger
      || this.host.foodLedger
      || this.host.scene?.foodLedgerSystem
      || this.host.scene?.context?.services?.foodLedger
      || null;
  }

  _blackboard() {
    return this.host.scene?.gameLoader?.blackboard
      || this.host.gameLoader?.blackboard
      || this.host.blackboard
      || null;
  }

  _readStory() {
    const value = this._blackboard()?.get?.('storyState');
    return isObj(value) ? value : {};
  }

  _writeStory(next) {
    const bb = this._blackboard();
    if (!bb?.set) return false;
    bb.set('storyState', next);
    return true;
  }

  _clock() {
    return this._clockSeconds;
  }

  _prospecting() {
    return this._veins()?.prospecting
      || this.host.scene?.gameLoader?.project?.resourceDeposits?.prospecting
      || {};
  }

  _mineSeconds() {
    return Math.max(0.5, num(this._prospecting().porterMineSeconds, 8));
  }

  _giveUpSeconds() {
    return Math.max(5, num(this._prospecting().porterUnreachableGiveUpSeconds, 45));
  }

  _maxPorterDistance() {
    return Math.max(100, num(this._prospecting().maxPorterDistance, 3600));
  }

  _defaultCampId() {
    if (this.host.campId) return String(this.host.campId);
    const list = this._ledger()?.listCamps?.({ ownerFactionId: 'player' });
    return list?.[0]?.campId || 'camp.s02.field';
  }

  _normalizeCampId(campId) {
    return String(campId || this._defaultCampId());
  }

  // ─── 营地/矿点静态与距离判定 ─────────────────────────────

  _getLedgerCamp(campId) {
    const ledger = this._ledger();
    return ledger?.getCamp ? ledger.getCamp(campId) : null;
  }

  /** 返回 { sceneId, x, y }（世界坐标营心），取不到返回 x/y = NaN。 */
  _campAnchor(campId) {
    const cid = this._normalizeCampId(campId);
    const camp = this._getLedgerCamp(cid);
    const hostSceneId = this.host.scene?.currentSceneId || null;
    const sceneId = camp?.sceneId || (cid === this.host.campId ? hostSceneId : null);
    if (camp?.position && Number.isFinite(num(camp.position.x, NaN)) && Number.isFinite(num(camp.position.y, NaN))) {
      return { sceneId, x: num(camp.position.x), y: num(camp.position.y) };
    }
    if (camp?.entryPosition && Number.isFinite(num(camp.entryPosition.x, NaN)) && Number.isFinite(num(camp.entryPosition.y, NaN))) {
      return { sceneId, x: num(camp.entryPosition.x), y: num(camp.entryPosition.y) };
    }
    if ((cid === this.host.campId || !camp) && typeof this.host.getCampCenter === 'function') {
      const center = this.host.getCampCenter();
      if (center && Number.isFinite(num(center.x, NaN)) && Number.isFinite(num(center.y, NaN))) {
        return { sceneId: sceneId || hostSceneId, x: num(center.x), y: num(center.y) };
      }
    }
    return { sceneId, x: NaN, y: NaN };
  }

  _distanceToCamp(campId, deposit) {
    if (!deposit) return { distance: Infinity, sceneMatch: false };
    const anchor = this._campAnchor(campId);
    const sceneMatch = Boolean(anchor.sceneId && deposit.sceneId === anchor.sceneId);
    const pos = this._veins()?.getWorldPosition?.(deposit);
    if (!pos || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
      return { distance: Infinity, sceneMatch };
    }
    return { distance: Math.hypot(pos.x - anchor.x, pos.y - anchor.y), sceneMatch };
  }

  _isLogisticsUnlocked(campId) {
    const cid = this._normalizeCampId(campId);
    if ((cid === this.host.campId || !this.host.campId) && typeof this.host.isBlueprintLogisticsAllowed === 'function') {
      return this.host.isBlueprintLogisticsAllowed() === true;
    }
    const camp = this._getLedgerCamp(cid);
    return Number(camp?.level || 1) >= 2;
  }

  _maxWorkerBudget(campId) {
    const cid = this._normalizeCampId(campId);
    const readCount = value => {
      if (isObj(value)) return num(value.count ?? value.number, NaN);
      return num(value, NaN);
    };
    if (typeof this.host.getCampBlueprint === 'function') {
      const camp = this._getLedgerCamp(cid);
      const level = cid === this.host.campId ? (this.host.getCampLevel?.() || camp?.level || 2) : (camp?.level || 2);
      const bp = this.host.getCampBlueprint(level);
      const n = readCount(bp?.staff?.worker);
      if (Number.isFinite(n) && n > 0) return Math.floor(n);
    }
    if (typeof this.host.getCampBlueprintStaffCount === 'function') {
      const n = num(this.host.getCampBlueprintStaffCount('worker'), 0);
      if (n > 0) return Math.floor(n);
    }
    return 3;
  }

  _canFitInCamp(campId, resourceKey, qty) {
    const ledger = this._ledger();
    const key = toLedgerResourceKey(resourceKey);
    const camp = this._getLedgerCamp(campId);
    if (!camp || !ledger) return { fits: false, room: 0, capacity: 0, used: 0 };
    if (typeof ledger._isUncappedStockResource === 'function' && ledger._isUncappedStockResource(key)) {
      return { fits: true, room: Infinity, capacity: camp.capacity, used: 0 };
    }
    if (key === 'food' && typeof ledger._campFoodStorageRoom === 'function') {
      // 粮食入专用粮仓（纯数值），按粮仓剩余容量判断，不占通用木铁容积
      const room = Math.max(0, Math.floor(ledger._campFoodStorageRoom(camp)));
      return { fits: room >= qty, room, capacity: room, used: 0 };
    }
    const used = typeof ledger._stockUsedForCapacity === 'function'
      ? ledger._stockUsedForCapacity(camp.stock || {})
      : Object.values(camp.stock || {}).reduce((sum, v) => sum + Math.max(0, num(v, 0)), 0);
    const capacity = Math.max(0, num(camp.capacity, 0));
    const room = Math.max(0, capacity - used);
    return { fits: room >= qty, room, capacity, used };
  }

  /** 守卫安全判定（§4.1 #6 精确定义：只约束 AI 民夫，不约束玩家亲采）。 */
  _areGuardsClear(deposit) {
    const guards = Array.isArray(deposit?.guardUnitIds) ? deposit.guardUnitIds : [];
    if (guards.length === 0) return true;
    const scene = this.host.scene;
    const placements = scene?.context?.services?.placements || scene?.placements || null;
    const playerFaction = scene?.gameLoader?.project?.cityAdmin?.market?.playerFactionId || 'yellow_turban';

    for (const guardId of guards) {
      let found = null;
      const store = scene?.entityStore || this.host.entityStore || null;
      if (typeof store?.getById === 'function') found = store.getById(String(guardId)) || null;
      if (!found && Array.isArray(store?.all)) {
        found = store.all.find(e => String(e?.id) === String(guardId) || String(e?.placementId) === String(guardId)) || null;
      }
      if (found) {
        if (found.isDead === true || found.isDying === true || found.picked === true) continue;
        const faction = found.factionId || found.faction || null;
        if (found.friendly === true || found.isFriendly === true || faction === 'player' || faction === 'yellow_turban' || (playerFaction && faction === playerFaction)) {
          continue;
        }
        return false; // 活敌守卫仍在
      }
      // 实体表查不到：必须有 removed:true 墓碑证明已清除，否则视为守卫状态未确认
      const states = placements?.pendingPlacementStates;
      const state = states instanceof Map
        ? states.get(String(guardId))
        : (states && typeof states === 'object' ? states[String(guardId)] : null);
      if (state?.removed === true) continue;
      return false;
    }
    return true;
  }

  _canDispatchMine(campId, deposit) {
    const veins = this._veins();
    if (!veins || !deposit || deposit.mode !== 'direct' || !deposit.placementId) return false;
    if (!this._isLogisticsUnlocked(campId)) return false;
    if (this.host._wartimeSheltered === true) return false;
    if (!veins.isProspected(deposit.id)) return false;
    if (veins.getRemaining(deposit.placementId) <= 0 || veins.isDepleted(deposit.placementId)) return false;
    const { distance, sceneMatch } = this._distanceToCamp(campId, deposit);
    if (!sceneMatch || distance > this._maxPorterDistance()) return false;
    if (!this._areGuardsClear(deposit)) return false;
    const key = toLedgerResourceKey(deposit.resourceKey || deposit.itemId);
    const nodeBase = veins.getNodeBase?.(deposit.nodeRef);
    const want = Math.max(1, Math.floor(num(nodeBase?.yieldPerGather, 1)));
    if (!this._canFitInCamp(campId, key, want).fits) return false;
    if ((this._blockedUntil.get(`${campId}|${deposit.placementId}`) || 0) > this._clock()) return false;
    return true;
  }

  // ─── 分配读写（storyState.campVeinAssignments）与命令 adjust ──

  _getCounts(campId) {
    const raw = this._readStory().campVeinAssignments?.[campId]?.counts;
    const out = {};
    if (isObj(raw)) {
      for (const [pid, value] of Object.entries(raw)) {
        const n = Math.floor(num(value, 0));
        if (n > 0) out[pid] = n;
      }
    }
    return out;
  }

  _writeCounts(campId, counts) {
    const story = this._readStory();
    const prevEntry = isObj(story.campVeinAssignments?.[campId]) ? story.campVeinAssignments[campId] : {};
    const all = { ...(isObj(story.campVeinAssignments) ? story.campVeinAssignments : {}) };
    all[campId] = { ...prevEntry, counts: { ...counts } };
    return this._writeStory({ ...story, campVeinAssignments: all });
  }

  /**
   * 外勤人数调整命令 camp.veinPorter.adjust：
   * payload { campId, placementId, delta } 或 { campId, clearAll: true }。
   * 全量预校验通过才改黑板，失败原样返回 { ok:false, code, hint } 不改部分数据。
   */
  adjust(params = {}) {
    const cid = this._normalizeCampId(params.campId);
    const story = this._readStory();
    void story;
    const ledger = this._ledger();
    if (!ledger) return { ok: false, code: 'logisticsUnavailable', hint: '营地粮仓账本尚未就绪' };

    const camp = this._getLedgerCamp(cid);
    if (!camp && typeof ledger.getCamp === 'function') {
      // 宿主内存里刚扎营尚未 registerCamp 的边界（仅允许宿主当前营）
      if (cid !== this.host.campId) {
        return { ok: false, code: 'unknownCamp', hint: '未找到该营地记录' };
      }
    }
    if (camp?.ownerFactionId && camp.ownerFactionId !== 'player') {
      return { ok: false, code: 'campNotOwned', hint: '只能调配己方营地的民夫' };
    }

    if (params.clearAll === true) {
      this._writeCounts(cid, {});
      this._snapshotDirty = true;
      this._syncAssignmentsForAllCamps();
      return { ok: true, campId: cid, clearAll: true, counts: {}, snapshot: this.getSnapshot(cid) };
    }

    const pid = params.placementId != null ? String(params.placementId).trim() : '';
    const delta = Math.trunc(num(params.delta, 0));
    if (!pid || delta === 0) {
      return { ok: false, code: 'invalidAdjust', hint: '请指定矿点与有效增减人数' };
    }
    const veins = this._veins();
    const deposit = veins?.getDepositByPlacementId?.(pid) || null;
    if (!deposit || deposit.mode !== 'direct' || !deposit.placementId) {
      return { ok: false, code: 'veinNotDirectMine', hint: '民夫外勤只能绑定已探明的野外矿脉（辖区产业矿场不可派民夫直采）' };
    }
    if (!veins.isProspected(deposit.id)) {
      return { ok: false, code: 'veinNotProspected', hint: '该矿点尚未探明，请先勘探揭示后再派民夫' };
    }
    if (veins.getRemaining(pid) <= 0 || veins.isDepleted(pid)) {
      return { ok: false, code: 'veinDepleted', hint: '该矿脉已采空，无需再派民夫' };
    }

    const counts = this._getCounts(cid);
    const prevCount = Math.max(0, Math.floor(num(counts[pid], 0)));
    const newCount = prevCount + delta;
    if (newCount < 0) {
      return { ok: false, code: 'porterCountNegative', hint: '该矿点外勤人数不能小于 0' };
    }

    if (delta > 0) {
      if (!this._isLogisticsUnlocked(cid)) {
        return { ok: false, code: 'logisticsLocked', hint: VEIN_PORTER_LABELS.lockedHint };
      }
      const { distance, sceneMatch } = this._distanceToCamp(cid, deposit);
      if (!sceneMatch || distance > this._maxPorterDistance()) {
        return { ok: false, code: 'porterTooFar', hint: VEIN_PORTER_LABELS.tooFarHint };
      }
      let otherTotal = 0;
      for (const [otherPid, value] of Object.entries(counts)) {
        if (otherPid !== pid) otherTotal += Math.max(0, Math.floor(num(value, 0)));
      }
      const totalAfter = otherTotal + newCount;
      const budget = this._maxWorkerBudget(cid);
      if (totalAfter > budget) {
        return {
          ok: false,
          code: 'porterBudgetExceeded',
          hint: `外勤人数超出营地民夫编制上限（最多 ${budget} 人），请先减少其它矿点人数或升级营地`
        };
      }
    }

    if (newCount > 0) counts[pid] = newCount;
    else delete counts[pid];
    this._writeCounts(cid, counts);
    this._snapshotDirty = true;
    this._forceSync = true;
    this._syncAssignmentsForAllCamps();
    this._snapshotDirty = true;

    let assignedTotal = 0;
    for (const v of Object.values(counts)) assignedTotal += num(v, 0);
    return {
      ok: true,
      campId: cid,
      placementId: pid,
      count: newCount,
      assignedTotal,
      snapshot: this.getSnapshot(cid)
    };
  }

  // ─── 快照（0.5s 节流缓存；render 只读缓存不逐帧扫实体） ─────

  getSnapshot(campId = null, { bypassCache = false } = {}) {
    const cid = this._normalizeCampId(campId);
    const nowMs = Date.now();
    const cached = this._snapshotCache.get(cid);
    if (!bypassCache && cached && !this._snapshotDirty && nowMs - cached.at < 500) {
      return cached.snapshot;
    }

    const veins = this._veins();
    const unlocked = this._isLogisticsUnlocked(cid);
    const maxWorkerBudget = this._maxWorkerBudget(cid);
    const counts = this._getCounts(cid);
    let assignedTotal = 0;
    for (const v of Object.values(counts)) assignedTotal += num(v, 0);

    const activePorters = [...this.porters.values()].filter(p => p.campId === cid);
    const workersInPorters = activePorters.length;

    // 列出本营地所属场景内已探明的 direct 矿点（未探明矿点绝不进列表，防透视剧透）
    const candidates = [];
    const anchor = this._campAnchor(cid);
    const deposits = veins?.deposits || [];
    for (const deposit of deposits) {
      if (deposit?.mode !== 'direct' || !deposit.placementId) continue;
      if (anchor.sceneId && deposit.sceneId !== anchor.sceneId) continue;
      if (!veins.isProspected(deposit.id)) continue;
      candidates.push(deposit);
    }

    const rows = candidates.map(deposit => {
      const pid = deposit.placementId;
      const assignedCount = Math.max(0, Math.floor(num(counts[pid], 0)));
      const remaining = veins.getRemaining(pid);
      const { distance } = this._distanceToCamp(cid, deposit);
      const key = toLedgerResourceKey(deposit.resourceKey || deposit.itemId);
      const itemName = itemLabelOf(key);
      const roomInfo = this._canFitInCamp(cid, key, 1);
      const guardsClear = this._areGuardsClear(deposit);
      const tooFar = (anchor.sceneId && deposit.sceneId !== anchor.sceneId) || distance > this._maxPorterDistance();

      let status = 'working';
      let statusText = '采集中';
      if (!unlocked) {
        status = 'working';
        statusText = '需 L2 军营解锁';
      } else if (remaining <= 0) {
        status = 'depleted';
        statusText = '已采空';
      } else if (tooFar) {
        status = 'tooFar';
        statusText = '距离过远';
      } else if (this.host._wartimeSheltered === true) {
        status = 'working';
        statusText = '战时避难中（战后自动复工）';
      } else if (!guardsClear) {
        status = 'guarded';
        statusText = '守敌未清';
      } else if (!roomInfo.fits) {
        status = 'full';
        statusText = '仓库已满·待卸货';
      } else if ((this._blockedUntil.get(`${cid}|${pid}`) || 0) > this._clock()) {
        status = 'working';
        statusText = '道路受阻（栅栏/地形）';
      } else if (deposit.tier === 'rich' || deposit.kind === 'mine') {
        statusText = assignedCount > 0 ? '采集中' : '可派民夫';
      }

      const hardOk = unlocked && deposit.mode === 'direct' && veins.isProspected(deposit.id)
        && remaining > 0 && !tooFar && guardsClear;
      return {
        placementId: pid,
        name: deposit.name || (deposit.tier === 'rich' ? '富铁矿脉' : (deposit.resourceType === 'iron' ? '贫铁矿脉' : '资源点')),
        resourceKey: key,
        itemName,
        distance: Math.round(distance),
        remaining,
        assignedCount,
        status,
        statusText,
        canAdd: hardOk && assignedTotal < maxWorkerBudget,
        canRemove: assignedCount > 0
      };
    });

    // 排序：已派人数多的排前面，玩家配置的矿点永远优先可见
    rows.sort((a, b) => (b.assignedCount - a.assignedCount) || (a.distance - b.distance));

    // 在途说明
    const noteParts = [];
    if (this.host._wartimeSheltered === true) noteParts.push('战时避难中（战后自动复工）');
    const waitingFull = activePorters.filter(p => p.phase === 'waitingSpace' && p.carryQty > 0);
    if (waitingFull.length > 0) noteParts.push(`仓满待卸：${waitingFull.length} 人（货在民夫身上不丢失）`);
    const carryingReturn = activePorters.filter(p => p.carryQty > 0 && p.phase === 'returning');
    if (carryingReturn.length > 0) {
      const totalQty = carryingReturn.reduce((sum, p) => sum + p.carryQty, 0);
      const label = carryingReturn[0].carryItemName || '铁料';
      noteParts.push(`${carryingReturn.length} 名民夫携带 ${totalQty} ${label}返程中`);
    }
    // 已配置名额超出当前已在岗外勤民夫数（说明有民夫还在工位或空闲不足）
    let inSlots = 0;
    for (const p of activePorters) if (!p.recallAfterUnload) inSlots += 1;
    if (unlocked && assignedTotal > inSlots) {
      const idle = this._freeWorkersForPorter().length;
      if (idle < assignedTotal - inSlots || activePorters.some(p => p.phase === 'idle' || p.phase === 'sheltering')) {
        noteParts.push('待有空闲民夫后上岗（当前空闲民夫不足）');
      }
    }

    const summaryParts = rows.filter(r => r.assignedCount > 0).slice(0, 2).map(r => `${r.assignedCount} 人 → ${r.name}`);
    const summaryText = summaryParts.length > 0
      ? `外勤采掘：${summaryParts.join('、')}`
      : (unlocked ? '外勤采掘：未派民夫' : '外勤采掘：需 L2 解锁');

    const snapshot = {
      unlocked,
      lockedHint: VEIN_PORTER_LABELS.lockedHint,
      workersInPorters,
      maxWorkerBudget,
      assignedTotal,
      inTransitNote: noteParts.join('；'),
      summaryText,
      labels: VEIN_PORTER_LABELS,
      rows
    };
    this._snapshotCache.set(cid, { at: nowMs, snapshot });
    this._snapshotDirty = false;
    return snapshot;
  }

  // ─── 派岗 / 撤岗同步与民夫池互斥 ──────────────────────────

  _stationKey(porter) {
    return porter.stationKey || ('porter:' + porter.placementId + ':' + porter.workerId);
  }

  _freeWorkersForPorter() {
    const host = this.host;
    const assignedIds = new Set();
    if (host._workerAssignments instanceof Map) {
      for (const e of host._workerAssignments.values()) if (e?.id != null) assignedIds.add(e.id);
    }
    const base = typeof host._freeWorkers === 'function' ? (host._freeWorkers() || []) : [];
    return base.filter(w => w && w.isDead !== true && !assignedIds.has(w.id));
  }

  _syncAssignmentsForAllCamps() {
    if (this._restoringOffline) return;
    const veins = this._veins();
    if (!veins) return;
    const story = this._readStory();
    const allAssign = isObj(story.campVeinAssignments) ? story.campVeinAssignments : {};
    const campIds = new Set(Object.keys(allAssign));
    if (this.host.campId) campIds.add(String(this.host.campId));
    const localCampId = String(this.host.campId || this._defaultCampId());

    for (const cid of campIds) {
      const counts = this._getCounts(cid);
      let countsChanged = false;
      const nextCounts = { ...counts };

      // 1. 矿脉采空自动清理配额（counts[pid] 清 0 写回黑板，提示一次）并撤回空手民夫、带矿民夫先卸货
      for (const [pid, count] of Object.entries(counts)) {
        if (count <= 0) continue;
        if (veins.getRemaining(pid) <= 0 || veins.isDepleted(pid)) {
          nextCounts[pid] = 0;
          countsChanged = true;
          this._notifyDepletedOnce(cid, pid);
        }
      }
      if (countsChanged) this._writeCounts(cid, nextCounts);

      if (cid !== localCampId) continue; // 非当前场景实体营地只维护配置与离线结算，不跨场景拉实体

      // 2. 处理该营所有内存 PorterState：采空撤回或玩家减员/召回
      for (const porter of [...this.porters.values()]) {
        if (porter.campId !== cid) continue;
        const desired = num(nextCounts[porter.placementId], 0);
        if (desired <= 0) {
          if (porter.carryQty > 0) {
            porter.recallAfterUnload = true;
            if (porter.phase === 'toMine' || porter.phase === 'mining' || porter.phase === 'idle') {
              porter.recallAfterUnload = true;
              this._startReturning(porter);
            }
          } else if (porter.phase !== 'sheltering') {
            this._releasePorterSlot(porter);
          }
        }
      }

      // 按矿点检查超额人数（同一矿点超过 counts[pid] 的名额）
      const byMine = new Map();
      for (const porter of this.porters.values()) {
        if (porter.campId !== cid) continue;
        if (!byMine.has(porter.placementId)) byMine.set(porter.placementId, []);
        byMine.get(porter.placementId).push(porter);
      }
      for (const [pid, list] of byMine) {
        const desired = Math.max(0, num(nextCounts[pid], 0));
        let activeKeepers = list.filter(p => !p.recallAfterUnload);
        // 优先保留已带矿返程/采集中途的，优先撤回空手未出发的
        activeKeepers.sort((a, b) => {
          const score = p => (p.carryQty > 0 ? 0 : (p.phase === 'mining' ? 1 : (p.phase === 'toMine' ? 2 : 3)));
          return score(a) - score(b);
        });
        for (let i = desired; i < activeKeepers.length; i += 1) {
          const excess = activeKeepers[i];
          if (excess.carryQty > 0) {
            excess.recallAfterUnload = true;
            if (excess.phase === 'toMine' || excess.phase === 'idle' || excess.phase === 'mining') {
              this._startReturning(excess);
            }
          } else if (excess.phase !== 'sheltering') {
            this._releasePorterSlot(excess);
          }
        }
      }

      // 3. 补足缺额（只从空闲池拉人，不强拉工位民夫；停工条件不满足时不派新趟）
      if (this.host._wartimeSheltered === true) continue;
      let freePool = null;
      for (const [pidRaw, desiredRaw] of Object.entries(nextCounts)) {
        const desired = Math.max(0, Math.floor(num(desiredRaw, 0)));
        if (desired <= 0) continue;
        const deposit = veins.getDepositByPlacementId(pidRaw);
        if (!deposit || deposit.mode !== 'direct') continue;
        const currentCount = [...this.porters.values()].filter(p => (
          p.campId === cid && p.placementId === pidRaw && !p.recallAfterUnload
        )).length;
        if (currentCount >= desired) continue;
        if (!this._canDispatchMine(cid, deposit)) continue;

        // 先派已驻营 idle 的 PorterState，再从空闲民夫池补足（每步重算在岗数，严格上限防死循环）
        const idleExisting = [...this.porters.values()].filter(p => (
          p.campId === cid && p.placementId === pidRaw && p.phase === 'idle' && !p.recallAfterUnload
          && (!p.retryAt || this._clock() >= p.retryAt)
        ));
        for (const porter of idleExisting) {
          const activeNow = [...this.porters.values()].filter(p => (
            p.campId === cid && p.placementId === pidRaw && !p.recallAfterUnload
          )).length;
          if (activeNow >= desired) break;
          this._walkToMine(porter);
        }

        let guard = 0;
        for (;;) {
          const activeNow = [...this.porters.values()].filter(p => (
            p.campId === cid && p.placementId === pidRaw && !p.recallAfterUnload
          )).length;
          if (activeNow >= desired || guard >= 20) break;
          guard += 1;
          const freeWorkers = this._freeWorkersForPorter();
          const worker = freeWorkers[0];
          if (!worker) break;
          const porter = this._spawnPorterForWorker(worker, cid, deposit);
          if (!porter) break;
          this._walkToMine(porter);
        }
      }
    }
    this._snapshotDirty = true;
  }

  _depositExists(placementId) {
    return Boolean(this._veins()?.getDepositByPlacementId?.(placementId));
  }

  _spawnPorterForWorker(worker, campId, deposit, existingState = null) {
    if (!worker?.id) return null;
    const wid = String(worker.id);
    if (this.porters.has(wid)) return this.porters.get(wid);
    const stationKey = 'porter:' + deposit.placementId + ':' + wid;
    const pos = worker.getComponent?.('transform')?.position;
    const homeAnchor = this.host._workerAnchors?.get?.(wid)
      || (pos && Number.isFinite(pos.x) ? { x: pos.x, y: pos.y } : (this.host.getCampCenter?.() || { x: 0, y: 0 }));

    if (this.host._workerAssignments instanceof Map) this.host._workerAssignments.set(stationKey, worker);
    if (this.host._workerAnchors instanceof Map && !this.host._workerAnchors.has(wid)) {
      this.host._workerAnchors.set(wid, { x: homeAnchor.x, y: homeAnchor.y });
    }

    const state = {
      worker,
      workerId: wid,
      campId,
      placementId: deposit.placementId,
      phase: 'idle',
      phaseEndsAt: 0,
      retryAt: 0,
      carryResourceKey: '',
      carryItemName: '',
      carryQty: 0,
      tripStashOpId: '',
      shelteredNotified: false,
      lastWarnCode: '',
      stationKey,
      homeAnchor: { x: homeAnchor.x, y: homeAnchor.y },
      walkEpoch: 0,
      startedWalkAt: this._clock(),
      recallAfterUnload: false,
      mineTarget: null,
      stashTarget: null,
      ...(existingState || {})
    };
    this.porters.set(wid, state);
    this._snapshotDirty = true;
    return state;
  }

  _releasePorterSlot(porter) {
    const host = this.host;
    const key = this._stationKey(porter);
    const anchor = host._workerAnchors?.get?.(porter.workerId) || porter.homeAnchor || null;
    if (host._workerWalks instanceof Map) host._workerWalks.delete(porter.workerId);
    try { host._releaseWorker?.(key); } catch (_) { /* best effort */ }
    if (host._workerAssignments instanceof Map && host._workerAssignments.get(key) === porter.worker) {
      host._workerAssignments.delete(key);
    }
    host._workerAnchors?.delete?.(porter.workerId);
    this.porters.delete(porter.workerId);
    if (porter.worker && anchor && typeof host._walkWorkerTo === 'function') {
      try { host._walkWorkerTo(porter.worker, anchor); } catch (_) { /* best effort */ }
    }
    this._snapshotDirty = true;
  }

  _notifyDepletedOnce(campId, placementId) {
    const key = `${campId}|${placementId}`;
    if (this._depletedNotified.has(key)) return;
    this._depletedNotified.add(key);
    this._markDepletedCountZero(campId, placementId);
    this._tip('矿脉已采空，外勤民夫已撤回');
  }

  _markDepletedCountZero(campId, placementId) {
    const story = this._readStory();
    const prevCounts = isObj(story.campVeinAssignments?.[campId]?.counts) ? story.campVeinAssignments[campId].counts : {};
    if (prevCounts[placementId] === 0) return;
    const prevEntry = isObj(story.campVeinAssignments?.[campId]) ? story.campVeinAssignments[campId] : {};
    // 保留显式 0 键以符合 §6「counts[placementId] 清 0 写回黑板」契约
    const nextCounts = { ...prevCounts, [placementId]: 0 };
    this._writeStory({
      ...story,
      campVeinAssignments: {
        ...(isObj(story.campVeinAssignments) ? story.campVeinAssignments : {}),
        [campId]: { ...prevEntry, counts: nextCounts }
      }
    });
  }

  _tip(text) {
    if (!text) return;
    this.host.scene?._showScreenTip?.(text, { title: '民夫外勤' });
  }

  // ─── 单趟状态机：idle/toMine → mining → returning/waitingSpace → 入仓 ──

  _walkToMine(porter) {
    const veins = this._veins();
    const deposit = veins?.getDepositByPlacementId?.(porter.placementId);
    if (!deposit || !porter.worker) return;
    const pos = veins.getWorldPosition(deposit);
    if (!pos) return;
    const target = { x: pos.x + 24, y: pos.y + 20 };
    porter.phase = 'toMine';
    porter.startedWalkAt = this._clock();
    porter.retryAt = 0;
    porter.mineTarget = { x: target.x, y: target.y };
    const epoch = ++porter.walkEpoch;
    try {
      this.host._walkWorkerTo?.(porter.worker, target, {
        onArrive: () => {
          if (porter.walkEpoch !== epoch || !this.porters.has(porter.workerId)) return;
          if (porter.phase !== 'toMine') return;
          this._enterMining(porter);
        }
      });
    } catch (error) {
      console.warn('[CampVeinPorterFlow] 民夫前往矿点寻路异常', error);
    }
    this._snapshotDirty = true;
  }

  _enterMining(porter) {
    if (!this.porters.has(porter.workerId)) return;
    if (porter.carryQty > 0) {
      this._startReturning(porter);
      return;
    }
    porter.phase = 'mining';
    porter.phaseEndsAt = this._clock() + this._mineSeconds();
    porter.retryAt = 0;
  }

  _stashTarget() {
    const host = this.host;
    const byPlacement = typeof host._placementPositionById === 'function'
      ? (host._placementPositionById('granary') || host._placementPositionById('camp-granary'))
      : null;
    if (byPlacement && Number.isFinite(byPlacement.x) && Number.isFinite(byPlacement.y)) {
      return { x: byPlacement.x, y: byPlacement.y };
    }
    const center = typeof host.getCampCenter === 'function' ? host.getCampCenter() : { x: 0, y: 0 };
    return { x: num(center?.x, 0) + 40, y: num(center?.y, 0) + 30 };
  }

  _startReturning(porter, { rePath = false } = {}) {
    if (!porter.worker) return;
    porter.phase = 'returning';
    if (!rePath) porter.startedWalkAt = this._clock();
    porter.retryAt = this._clock() + this._giveUpSeconds();
    if (!rePath || !porter.stashTarget) porter.stashTarget = this._stashTarget();
    const epoch = ++porter.walkEpoch;
    try {
      this.host._walkWorkerTo?.(porter.worker, porter.stashTarget, {
        onArrive: () => {
          if (porter.walkEpoch !== epoch || !this.porters.has(porter.workerId)) return;
          this.tryUnload(porter);
        }
      });
    } catch (error) {
      console.warn('[CampVeinPorterFlow] 民夫返程寻路异常', error);
    }
    this._snapshotDirty = true;
  }

  _syncLiveNode(placementId, res) {
    const placements = this.host.scene?.context?.services?.placements || this.host.scene?.placements || null;
    try {
      const live = placements?.findLivePlacementValue?.(placementId);
      const node = live?.getComponent?.('resourceNode');
      if (node) {
        node.remaining = res.remaining;
        node.depleted = res.depleted;
      }
      if (res.depleted) {
        placements?.tombstonePlacement?.(placementId, { reason: 'resourceNodeDepleted' });
      }
    } catch (error) {
      console.warn('[CampVeinPorterFlow] live 矿实体余量同步异常', error);
    }
  }

  _finishMiningTrip(porter) {
    const veins = this._veins();
    if (!veins || !porter) return;
    if (porter.carryQty > 0) {
      this._startReturning(porter);
      return;
    }
    const pid = porter.placementId;
    if (veins.getRemaining(pid) <= 0) {
      this._withdrawForDepleted(porter);
      return;
    }
    const deposit = veins.getDepositByPlacementId(pid);
    const nodeBase = veins.getNodeBase?.(deposit?.nodeRef);
    const want = Math.max(1, Math.floor(num(nodeBase?.yieldPerGather, 4)));
    const res = veins.consumeVein(pid, want, { autoOperationKeyPrefix: 'porter-mine:' + porter.campId });

    if (!res || res.ok !== true || res.accepted <= 0) {
      if (res?.code === 'veinDepleted' || veins.getRemaining(pid) <= 0) {
        this._withdrawForDepleted(porter);
      } else {
        // 其它异常：不虚空发货，回营短暂休整后由同步器重试
        porter.phase = 'idle';
        porter.retryAt = this._clock() + 2;
        porter.lastWarnCode = res?.code || 'consumeFailed';
      }
      return;
    }

    const key = toLedgerResourceKey(deposit.resourceKey || deposit.itemId);
    porter.carryQty = Math.floor(res.accepted);
    porter.carryResourceKey = key;
    porter.carryItemName = itemLabelOf(key);
    const seq = Number.isFinite(Number(res.nextSeq)) ? Number(res.nextSeq) : (++this._fallbackSeq);
    porter.tripStashOpId = 'porter:stash:' + porter.campId + ':' + seq;

    this._syncLiveNode(pid, res);
    this._startReturning(porter);
  }

  _withdrawForDepleted(porter) {
    this._notifyDepletedOnce(porter.campId, porter.placementId);
    if (porter.carryQty > 0) {
      porter.recallAfterUnload = true;
      this._startReturning(porter);
    } else {
      this._releasePorterSlot(porter);
    }
  }

  /**
   * 卸货入仓（§5.4）：仓满保留 carryQty 原地 waitingSpace 重试；
   * addCampStock 返回 ok（含幂等命中）才清零 carryQty；绝不丢矿、绝不重复加仓。
   */
  tryUnload(porter) {
    if (!porter || !this.porters.has(porter.workerId) || porter.carryQty <= 0) {
      return { ok: true, skipped: true };
    }
    const ledger = this._ledger();
    if (!ledger?.addCampStock) {
      porter.phase = 'waitingSpace';
      porter.retryAt = this._clock() + 5;
      return { ok: false, code: 'logisticsUnavailable' };
    }

    const key = toLedgerResourceKey(porter.carryResourceKey || 'iron');
    const qty = Math.max(0, Math.floor(porter.carryQty));
    // 若本趟 operationId 已在粮账幂等集合中（模拟入仓成功但内存未清后恢复），直接交 addCampStock 走幂等分支
    const alreadyApplied = ledger.appliedOperations instanceof Set
      && ledger.appliedOperations.has(porter.tripStashOpId);

    if (!alreadyApplied) {
      const roomCheck = this._canFitInCamp(porter.campId, key, qty);
      if (!roomCheck.fits) {
        porter.phase = 'waitingSpace';
        porter.retryAt = this._clock() + 3;
        if (this._clock() - this._lastFullTipClock >= FULL_TIP_COOLDOWN_SEC) {
          this._lastFullTipClock = this._clock();
          this._tip(`仓库已满：外勤民夫携带的${porter.carryItemName || itemLabelOf(key)}暂未卸货，请使用库存或扩建仓储后再运。`);
        }
        this._snapshotDirty = true;
        return { ok: false, code: 'campCapacityExceeded', waiting: true };
      }
    }

    const added = ledger.addCampStock({
      campId: porter.campId,
      entries: { [key]: qty },
      operationId: porter.tripStashOpId
    });

    if (added?.ok === true) {
      const isReplay = added.idempotent === true;
      const deliveredQty = porter.carryQty; // 先缓存局部变量再清零
      const itemName = porter.carryItemName || itemLabelOf(key);
      porter.carryQty = 0;
      porter.carryResourceKey = '';
      porter._waitReason = null;
      porter.retryAt = 0;

      const veins = this._veins();
      const deposit = veins?.getDepositByPlacementId?.(porter.placementId) || null;
      // 幂等重放（崩溃前已入仓、仅内存 carryQty 未清）只清负重，不重复飘字或重复发事件
      if (!isReplay) {
        const pos = porter.worker?.getComponent?.('transform')?.position || porter.stashTarget || { x: 0, y: 0 };
        this.host.scene?.floatingTextManager?.addText?.(
          num(pos.x, 0), num(pos.y, 0) - 20,
          `+${itemName}×${deliveredQty}`,
          '#8fd6a1'
        );
        this.host.scene?.syncWarLogisticsState?.();

        const payload = {
          campId: porter.campId,
          placementId: porter.placementId,
          workerId: porter.workerId,
          itemKey: key,
          itemId: deposit?.itemId || `resource.${key}`,
          quantity: deliveredQty,
          operationId: porter.tripStashOpId,
          day: num(this._readStory().day, 1)
        };
        this._publishDeliveryEvent(payload);
      }

      this._snapshotDirty = true;

      // 检查是否仍需该名额继续下一趟；不需要则卸完释放回空闲池
      if (this._shouldContinueNextTrip(porter)) {
        const dep = deposit || veins?.getDepositByPlacementId?.(porter.placementId);
        if (dep && this._canDispatchMine(porter.campId, dep)) {
          this._walkToMine(porter);
        } else {
          porter.phase = 'idle';
          porter.retryAt = 0;
        }
      } else {
        this._releasePorterSlot(porter);
      }
      return { ok: true, delivered: deliveredQty, itemKey: key };
    }

    if (added?.code === 'campCapacityExceeded') {
      porter.phase = 'waitingSpace';
      porter.retryAt = this._clock() + 3;
    } else {
      porter.phase = 'waitingSpace';
      porter.retryAt = this._clock() + 5;
      if (this._clock() - this._lastFullTipClock >= FULL_TIP_COOLDOWN_SEC) {
        this._lastFullTipClock = this._clock();
        console.warn('[CampVeinPorterFlow] 民夫卸货入仓未成功，保留负重稍后重试', added?.code || added);
      }
    }
    this._snapshotDirty = true;
    return { ok: false, code: added?.code || 'stashFailed' };
  }

  _shouldContinueNextTrip(porter) {
    if (porter.recallAfterUnload) return false;
    if (this.host._wartimeSheltered === true) return false;
    const counts = this._getCounts(porter.campId);
    const desired = Math.max(0, Math.floor(num(counts[porter.placementId], 0)));
    if (desired <= 0) return false;
    const veins = this._veins();
    if (veins && (veins.getRemaining(porter.placementId) <= 0 || veins.isDepleted(porter.placementId))) {
      this._notifyDepletedOnce(porter.campId, porter.placementId);
      return false;
    }
    const others = [...this.porters.values()].filter(p => (
      p.workerId !== porter.workerId
      && p.campId === porter.campId
      && p.placementId === porter.placementId
      && !p.recallAfterUnload
    )).length;
    return others < desired;
  }

  _publishDeliveryEvent(payload) {
    const scene = this.host.scene;
    try {
      const publish = scene?.publishApplicationEvent || this._options.publishApplicationEvent || null;
      if (publish) {
        const fn = scene?.publishApplicationEvent ? publish.bind(scene) : publish;
        Promise.resolve(fn('camp.veinDelivered', payload, {
          operationId: 'application:camp.veinDelivered:' + payload.operationId,
          sceneId: scene?.currentSceneId || null
        })).catch(error => console.warn('[CampVeinPorterFlow] camp.veinDelivered 事件发布异常（入仓已提交）', error));
      }
      const tutorialFlow = scene?.context?.services?.tutorialFlow || scene?._tutorialFlow || scene?.tutorialFlow;
      tutorialFlow?.notify?.('campVeinDelivered', payload);
    } catch (error) {
      console.warn('[CampVeinPorterFlow] camp.veinDelivered 通知异常（入仓已提交）', error);
    }
  }

  // ─── 战时避难（先保人，带矿不丢，战后自动续运） ─────────────

  _shelterPoint() {
    const host = this.host;
    const cfg = host.logisticsConfig?.shelterPoint || null;
    const byCfg = cfg?.placementId && typeof host._placementPositionById === 'function'
      ? host._placementPositionById(cfg.placementId)
      : null;
    const byFire = !byCfg && typeof host._placementPositionById === 'function'
      ? host._placementPositionById('camp-fire')
      : null;
    const p = byCfg || byFire || host.getCampCenter?.() || { x: 0, y: 0 };
    return { x: num(p.x, 0), y: num(p.y, 0) };
  }

  _enterWartimeShelter() {
    const shelter = this._shelterPoint();
    for (const porter of this.porters.values()) {
      if (porter.phase === 'sheltering') continue;
      porter.phaseBeforeShelter = porter.phase;
      porter.phase = 'sheltering';
      porter.retryAt = 0;
      porter.phaseEndsAt = 0;
      const epoch = ++porter.walkEpoch;
      try {
        this.host._walkWorkerTo?.(porter.worker, shelter, {
          onArrive: () => {
            if (porter.walkEpoch !== epoch || !this.porters.has(porter.workerId)) return;
            // 战停前留在火堆避难，不返回矿山
          }
        });
      } catch (_) { /* best effort */ }
    }
    this._snapshotDirty = true;
  }

  _exitWartimeShelter() {
    for (const porter of [...this.porters.values()]) {
      if (porter.phase !== 'sheltering') continue;
      porter.shelteredNotified = false;
      if (porter.carryQty > 0) {
        // 战后先把身上矿送回仓卸货（不丢矿）
        this._startReturning(porter);
        continue;
      }
      const counts = this._getCounts(porter.campId);
      const deposit = this._veins()?.getDepositByPlacementId?.(porter.placementId);
      if (num(counts[porter.placementId], 0) > 0 && deposit && this._canDispatchMine(porter.campId, deposit)) {
        this._walkToMine(porter);
      } else if (num(counts[porter.placementId], 0) > 0 && deposit && this._areGuardsClear(deposit) && num(this._veins()?.getRemaining(porter.placementId), 0) > 0) {
        // 其它暂时条件（如仓库暂时满）不满足时先留营 idle 等同步器恢复，不丢岗
        porter.phase = 'idle';
        porter.retryAt = 0;
      } else {
        this._releasePorterSlot(porter);
      }
    }
    this._snapshotDirty = true;
  }

  // ─── 帧更新（遍历内存 Map ≤5~20 项，零黑板写入） ────────────

  update(deltaTime = 0) {
    const dt = Math.max(0, num(deltaTime, 0));
    this._clockSeconds += dt;
    const clock = this._clockSeconds;

    try {
      // 跨场景离开与返回的离线聚合结算
      this._updateCrossSceneOfflineTransition();

      if (!this._restored) this.restoreFromBlackboard();

      const wartime = this.host._wartimeSheltered === true;
      if (wartime && !this._wasWartime) {
        this._wasWartime = true;
        this._enterWartimeShelter();
      } else if (!wartime && this._wasWartime) {
        this._wasWartime = false;
        this._exitWartimeShelter();
      }

      // 在途未挂实体负重补偿（读档/实体后挂载）
      this._pendingTimer += dt;
      if (this._pendingTimer >= 1) {
        this._pendingTimer = 0;
        this._drainPendingInTransit();
      }

      // 单趟状态推进
      const giveUp = this._giveUpSeconds();
      for (const porter of [...this.porters.values()]) {
        try {
          if (!porter.worker || porter.worker.isDead === true) {
            this._preserveDeadWorkerCarry(porter);
            continue;
          }
          if (porter.phase === 'mining' && !wartime) {
            if (clock >= porter.phaseEndsAt) this._finishMiningTrip(porter);
          } else if (porter.phase === 'waitingSpace') {
            if (clock >= porter.retryAt) this.tryUnload(porter);
          } else if (porter.phase === 'returning') {
            // 到达兜底（距离检测，避免极端寻路未回调卡住）
            const target = porter.stashTarget;
            const pos = porter.worker.getComponent?.('transform')?.position;
            if (target && pos && Math.hypot(pos.x - target.x, pos.y - target.y) < 14) {
              this.tryUnload(porter);
            } else if (clock - porter.startedWalkAt > giveUp && clock >= porter.retryAt) {
              // 返程超时：重寻路但不弃货、不改 tripStashOpId，提示开门/清障
              porter.retryAt = clock + 5;
              this._startReturning(porter, { rePath: true });
              if (clock - this._lastBlockTipClock >= FULL_TIP_COOLDOWN_SEC) {
                this._lastBlockTipClock = clock;
                this._tip('外勤民夫被栅栏/门阻挡，请开门或调整道路');
              }
            }
          } else if (porter.phase === 'toMine') {
            const target = porter.mineTarget;
            const pos = porter.worker.getComponent?.('transform')?.position;
            if (target && pos && Math.hypot(pos.x - target.x, pos.y - target.y) < 12) {
              this._enterMining(porter);
            } else if (clock - porter.startedWalkAt > giveUp) {
              // 空手去矿超时：放弃空跑释放回空闲池，标道路受阻冷却 60s，不在后台死循环空耗寻路
              const key = `${porter.campId}|${porter.placementId}`;
              this._blockedUntil.set(key, clock + FULL_TIP_COOLDOWN_SEC);
              this._releasePorterSlot(porter);
              if (clock - this._lastBlockTipClock >= FULL_TIP_COOLDOWN_SEC) {
                this._lastBlockTipClock = clock;
                this._tip('外勤民夫前往矿点道路受阻（请检查栅栏门或清理道路），已撤回民夫');
              }
            }
          }
        } catch (error) {
          console.warn('[CampVeinPorterFlow] 单民夫状态推进异常（已隔离，不影响其它民夫）', error);
        }
      }

      // 低频配置对账（1s 兜底 + adjust 立即触发）
      this._syncTimer += dt;
      if (this._forceSync || this._syncTimer >= 1) {
        this._syncTimer = 0;
        this._forceSync = false;
        this._syncAssignmentsForAllCamps();
      }
    } catch (error) {
      console.warn('[CampVeinPorterFlow] 帧更新异常（已捕获）', error);
    }
  }

  _preserveDeadWorkerCarry(porter) {
    if (porter.carryQty > 0 && porter.tripStashOpId) {
      const key = porter.tripStashOpId;
      this._pendingInTransit.set(key, {
        campId: porter.campId,
        placementId: porter.placementId,
        workerId: porter.workerId,
        carryResourceKey: porter.carryResourceKey,
        carryQty: porter.carryQty,
        tripStashOpId: key,
        nextAttemptAt: this._clock()
      });
    }
    // 死亡民夫不播走回锚点寻路，只清理分配表
    const host = this.host;
    const key = this._stationKey(porter);
    if (host._workerAssignments instanceof Map && host._workerAssignments.get(key) === porter.worker) {
      host._workerAssignments.delete(key);
    }
    host._workerAnchors?.delete?.(porter.workerId);
    if (host._workerWalks instanceof Map) host._workerWalks.delete(porter.workerId);
    this.porters.delete(porter.workerId);
  }

  // ─── 存档在途负重与恢复（storyState.campPorterInTransit） ────

  _persistInTransitForCamp(campId, { recordOffline = false } = {}) {
    const cid = this._normalizeCampId(campId);
    const list = [];
    for (const porter of this.porters.values()) {
      if (porter.campId !== cid || porter.carryQty <= 0) continue;
      list.push({
        workerId: porter.workerId,
        placementId: porter.placementId,
        carryResourceKey: porter.carryResourceKey,
        carryQty: porter.carryQty,
        tripStashOpId: porter.tripStashOpId || ('porter:stash:' + cid + ':saved:' + porter.workerId),
        phase: 'returning'
      });
    }
    // 合并内存中尚未挂载/代领的待入库项，防止覆盖丢失
    for (const rec of this._pendingInTransit.values()) {
      if (rec.campId === cid && rec.carryQty > 0 && !list.some(item => item.tripStashOpId === rec.tripStashOpId)) {
        list.push({
          workerId: rec.workerId || null,
          placementId: rec.placementId,
          carryResourceKey: rec.carryResourceKey,
          carryQty: rec.carryQty,
          tripStashOpId: rec.tripStashOpId,
          phase: 'returning'
        });
      }
    }
    const story = this._readStory();
    const campPorterInTransit = { ...(isObj(story.campPorterInTransit) ? story.campPorterInTransit : {}) };
    if (list.length > 0) campPorterInTransit[cid] = list;
    else delete campPorterInTransit[cid];

    let next = { ...story, campPorterInTransit };
    if (recordOffline) {
      const anchor = this._campAnchor(cid);
      next.campPorterOffline = {
        ...(isObj(story.campPorterOffline) ? story.campPorterOffline : {}),
        [cid]: { atMs: Date.now(), sceneId: anchor.sceneId || null }
      };
    }
    this._writeStory(next);
    return { ok: true, count: list.length };
  }

  captureInTransit() {
    this._persistInTransitForCamp(this._defaultCampId(), { recordOffline: true });
    // 其它也在内存里有负重的营地一并保存
    const campIds = new Set([...this.porters.values()].map(p => p.campId));
    for (const cid of campIds) this._persistInTransitForCamp(cid, { recordOffline: false });
    return { ok: true };
  }

  restoreFromBlackboard({ force = false } = {}) {
    if (this._restoringOffline) return { ok: false, code: 'restoring' };
    if (force) {
      this.porters.clear();
      this._pendingInTransit.clear();
      this._restored = false;
      this._snapshotDirty = true;
    }
    const story = this._readStory();
    const inTransit = isObj(story.campPorterInTransit) ? story.campPorterInTransit : {};

    // 恢复在途负重
    for (const [cid, list] of Object.entries(inTransit)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || item.carryQty <= 0 || !item.placementId || !item.tripStashOpId) continue;
        const tid = String(item.tripStashOpId);
        // 已在内存 PorterState 中的同一 tripStashOpId 跳过
        const alreadyTracked = [...this.porters.values()].some(p => p.tripStashOpId === tid);
        if (alreadyTracked) continue;
        const worker = this._findWorkerEntity(item.workerId);
        if (worker && !this.porters.has(String(worker.id))) {
          this._attachRestoredCarry(worker, cid, item);
        } else if (!worker) {
          this._pendingInTransit.set(tid, {
            campId: cid,
            placementId: item.placementId,
            workerId: item.workerId || null,
            carryResourceKey: toLedgerResourceKey(item.carryResourceKey || 'iron'),
            carryQty: num(item.carryQty, 0),
            tripStashOpId: tid,
            nextAttemptAt: this._clock()
          });
        }
      }
    }

    this._restored = true;

    // 跨存档离线时长结算（记录一次并清除时间戳，绝不重复结算）
    const offlineMap = isObj(story.campPorterOffline) ? story.campPorterOffline : {};
    const entries = Object.entries(offlineMap).filter(([, v]) => v && Number.isFinite(num(v.atMs, NaN)));
    if (entries.length > 0) {
      // 先清掉时间戳记录，防结算过程中再次进入
      const nextOffline = { ...offlineMap };
      for (const [cid] of entries) delete nextOffline[cid];
      this._writeStory({ ...this._readStory(), campPorterOffline: nextOffline });
      this._restoringOffline = true;
      try {
        for (const [cid, v] of entries) {
          const elapsedSec = Math.max(0, (Date.now() - Number(v.atMs)) / 1000);
          this.settleOffline(cid, elapsedSec);
        }
      } finally {
        this._restoringOffline = false;
      }
    }
    return { ok: true };
  }

  _findWorkerEntity(workerId) {
    if (!workerId) return null;
    const store = this.host.scene?.entityStore || this.host.entityStore || null;
    const id = String(workerId);
    if (typeof store?.getById === 'function') {
      const e = store.getById(id);
      if (e) return e;
    }
    if (Array.isArray(store?.all)) return store.all.find(item => String(item?.id) === id) || null;
    return null;
  }

  _attachRestoredCarry(worker, campId, item) {
    const veins = this._veins();
    const deposit = veins?.getDepositByPlacementId?.(item.placementId) || null;
    const porter = this._spawnPorterForWorker(worker, campId, deposit || { placementId: item.placementId }, {
      phase: 'returning',
      carryQty: num(item.carryQty, 0),
      carryResourceKey: toLedgerResourceKey(item.carryResourceKey || 'iron'),
      carryItemName: itemLabelOf(toLedgerResourceKey(item.carryResourceKey || 'iron')),
      tripStashOpId: item.tripStashOpId,
      recallAfterUnload: false
    });
    if (porter) {
      this._startReturning(porter);
      this.tryUnload(porter);
    }
  }

  _drainPendingInTransit() {
    for (const [tid, rec] of [...this._pendingInTransit.entries()]) {
      const worker = rec.workerId ? this._findWorkerEntity(rec.workerId) : null;
      if (worker && !this.porters.has(String(worker.id))) {
        this._pendingInTransit.delete(tid);
        this._attachRestoredCarry(worker, rec.campId, rec);
        continue;
      }
      if (this._clock() >= (rec.nextAttemptAt || 0)) {
        rec.nextAttemptAt = this._clock() + 3;
        this._directStashPendingRecord(rec);
      }
    }
  }

  _directStashPendingRecord(rec) {
    const ledger = this._ledger();
    if (!ledger?.addCampStock || rec.carryQty <= 0) return false;
    const key = toLedgerResourceKey(rec.carryResourceKey || 'iron');
    if (!this._canFitInCamp(rec.campId, key, rec.carryQty).fits
      && !(ledger.appliedOperations instanceof Set && ledger.appliedOperations.has(rec.tripStashOpId))) {
      return false; // 仓满保留负重，3 秒后重试
    }
    const added = ledger.addCampStock({
      campId: rec.campId,
      entries: { [key]: rec.carryQty },
      operationId: rec.tripStashOpId
    });
    if (added?.ok === true) {
      this._pendingInTransit.delete(rec.tripStashOpId);
      this.host.scene?.syncWarLogisticsState?.();
      this._publishDeliveryEvent({
        campId: rec.campId,
        placementId: rec.placementId,
        workerId: rec.workerId || null,
        itemKey: key,
        itemId: `resource.${key}`,
        quantity: rec.carryQty,
        operationId: rec.tripStashOpId,
        day: num(this._readStory().day, 1)
      });
      this._snapshotDirty = true;
      return true;
    }
    return false;
  }

  // ─── 跨场景/离线聚合结算（§8 定稿） ─────────────────────────

  _updateCrossSceneOfflineTransition() {
    const cid = this._defaultCampId();
    const anchor = this._campAnchor(cid);
    const sceneNow = this.host.scene?.currentSceneId || null;
    if (!anchor.sceneId || !sceneNow || anchor.sceneId === sceneNow) {
      if (this._awaySinceMs != null) {
        const elapsed = Math.max(0, (Date.now() - this._awaySinceMs) / 1000);
        this._awaySinceMs = null;
        // 恢复前先尝试入在途货，再按时间片聚合补账
        this._drainPendingInTransit();
        this.settleOffline(cid, elapsed, { fromAwayReturn: true });
      }
      return;
    }
    // 玩家当前不在营地所在场景：本场景实体行走表演暂停，离线产率交由返回时一次性折算
    if (this._awaySinceMs == null) {
      this._awaySinceMs = Date.now();
      this._persistInTransitForCamp(cid, { recordOffline: false });
    }
  }

  /**
   * 离线聚合结算（纯确定输入 elapsedSeconds，可单测）：
   * - 先把在途 carryQty 尝试入仓（入不了保留在 inTransit 不丢）；
   * - 单趟周期 = 采矿秒数 + 2 * distance / walkSpeed(70px/s)；完整趟数 = floor(elapsed / 周期) * 人数；
   * - 每批最多推进 min(完整趟数, 100) 趟，逐趟真扣 consumeVein + 真入 addCampStock；
   * - 装满仓库或矿采空（或守敌未清/战时）即停止剩余离线趟次，绝不虚空产矿也不吞已采矿。
   */
  settleOffline(campId, elapsedSeconds, { silent = false } = {}) {
    const cid = this._normalizeCampId(campId);
    const elapsed = Math.max(0, num(elapsedSeconds, 0));
    const veins = this._veins();
    const ledger = this._ledger();
    if (!veins || !ledger || elapsed < 1) {
      return { ok: true, elapsedSeconds: elapsed, tripsRun: 0, delivered: {}, stoppedReason: null };
    }

    this._restoringOffline = true;
    let tripsRun = 0;
    let stoppedReason = null;
    const delivered = {};
    try {
      // 1. 在途负重强制先尝试入仓（能入则入，入不了保留在内存 _pendingInTransit 或 campPorterInTransit）
      for (const rec of [...this._pendingInTransit.values()]) {
        if (rec.campId === cid) this._directStashPendingRecord(rec);
      }
      // 内存中 PorterState 身上带矿的也先尝试入仓（直接调 addCampStock 试一次，入不了保留）
      for (const porter of this.porters.values()) {
        if (porter.campId !== cid || porter.carryQty <= 0) continue;
        this.tryUnload(porter);
      }

      // 2. 未解锁 L2 或战时避难不做离线挖矿
      if (!this._isLogisticsUnlocked(cid) || this.host._wartimeSheltered === true) {
        return { ok: true, elapsedSeconds: elapsed, tripsRun: 0, delivered: {}, stoppedReason: 'lockedOrWartime' };
      }

      const walkSpeed = 70;
      const mineSec = this._mineSeconds();
      const slots = [];
      for (const [pid, rawCount] of Object.entries(this._getCounts(cid))) {
        const count = Math.max(0, Math.floor(num(rawCount, 0)));
        if (count <= 0) continue;
        const deposit = veins.getDepositByPlacementId(pid);
        if (!deposit || deposit.mode !== 'direct') continue;
        const { distance, sceneMatch } = this._distanceToCamp(cid, deposit);
        if (!sceneMatch || distance > this._maxPorterDistance()) continue;
        const tripCycle = Math.max(1, mineSec + (2 * distance) / walkSpeed);
        const fullTripsPerWorker = Math.floor(elapsed / tripCycle);
        const totalForMine = fullTripsPerWorker * count;
        for (let i = 0; i < totalForMine && slots.length < 100; i += 1) {
          slots.push({ pid, cycle: tripCycle });
          if (slots.length >= 100) break;
        }
        if (slots.length >= 100) break; // 每批最多 100 趟防死循环
      }

      const skipMines = new Set();
      for (const slot of slots) {
        const { pid } = slot;
        if (skipMines.has(pid)) continue;
        const deposit = veins.getDepositByPlacementId(pid);
        if (!deposit) { skipMines.add(pid); continue; }
        const key = toLedgerResourceKey(deposit.resourceKey || deposit.itemId);
        const nodeBase = veins.getNodeBase?.(deposit.nodeRef);
        const want = Math.max(1, Math.floor(num(nodeBase?.yieldPerGather, 4)));

        if (veins.getRemaining(pid) <= 0) {
          skipMines.add(pid);
          this._notifyDepletedOnce(cid, pid);
          stoppedReason = stoppedReason || 'depleted';
          continue;
        }
        if (!this._areGuardsClear(deposit)) {
          skipMines.add(pid);
          continue;
        }
        const effectiveWant = Math.min(want, veins.getRemaining(pid));
        if (!this._canFitInCamp(cid, key, effectiveWant).fits) {
          // 仓满：剩余离线时间停止结算（未扣矿的趟根本没采，绝不吞矿也不虚空补）
          stoppedReason = stoppedReason || 'campCapacityExceeded';
          break;
        }

        const res = veins.consumeVein(pid, want, { autoOperationKeyPrefix: 'porter-offline:' + cid });
        if (!res || res.ok !== true || res.accepted <= 0) {
          skipMines.add(pid);
          stoppedReason = stoppedReason || 'depleted';
          continue;
        }

        const seq = Number.isFinite(Number(res.nextSeq)) ? Number(res.nextSeq) : (++this._fallbackSeq);
        const stashOpId = `porter:stash:offline:${cid}:${seq}`;
        const added = ledger.addCampStock({
          campId: cid,
          entries: { [key]: res.accepted },
          operationId: stashOpId
        });
        if (added?.ok === true) {
          tripsRun += 1;
          delivered[key] = (delivered[key] || 0) + res.accepted;
          this._syncLiveNode(pid, res);
        } else {
          // 极端并发导致入仓失败：立即按原扣减量回补矿藏账本，保证 1:1 守恒不丢矿
          veins.refundVein?.(pid, res.accepted, { operationId: stashOpId + ':refund' });
          this._syncLiveNode(pid, { remaining: veins.getRemaining(pid), depleted: veins.isDepleted(pid) });
          stoppedReason = added?.code || 'stashFailed';
          break;
        }
      }
    } finally {
      this._restoringOffline = false;
    }

    if (!silent && (tripsRun > 0 || stoppedReason === 'campCapacityExceeded')) {
      const parts = Object.entries(delivered).map(([k, qty]) => `${itemLabelOf(k)}×${qty}`);
      let text = parts.length > 0 ? `离线期间外勤民夫运回：${parts.join('、')}` : '离线期间外勤民夫未能运回矿料';
      if (stoppedReason === 'campCapacityExceeded') text += '（仓库已满，外勤已提前停工）';
      this._tip(text);
    }
    this.host.scene?.syncWarLogisticsState?.();
    this._snapshotDirty = true;
    return { ok: true, elapsedSeconds: elapsed, tripsRun, delivered, stoppedReason };
  }
}

export default CampVeinPorterFlow;
