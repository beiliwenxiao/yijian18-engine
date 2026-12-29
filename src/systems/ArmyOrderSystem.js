/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-10
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * ArmyOrderSystem - 武装单位战略指令系统（模块 3 · 3B）
 *
 * 设计依据：.trae/specs/military-supply-strategy/m3-implementation/spec.md §3/§5/§10
 *
 * 领域边界（不依赖 Blackboard / 场景实体，全部经注入适配器）：
 * 1. armyStates：四 kind（army 军团 / city 城池 / pass 关隘 / camp 营寨）的纯数据运行态，
 *    字段对齐 spec §3 表（roster / deployment / order / morale / supply）。
 * 2. 军令（模块 15 后共 9 项）：一级 4 项（出征 = 行军 move / 攻击 attack / 伏兵 ambush /
 *    攻城 assault / 围城 siege / 劫掠 raid；驻守 defend；运输 transport；扎营 camp），
 *    指令定义查 game.project.json 的 armyOrders.orders 表；另有战术撤军 retreat（士气代价）。
 * 3. 战略刻：500ms（config.tickMs）按 deltaMs 累积推进，不复用帧循环语义；
 *    每刻交给执行器（executors）推进，执行器返回 executing / completed / failed。
 * 4. 战前部署：army.deploy.commit 提交默认值（非战斗可改）、army.deploy.temp 本场临时覆盖、
 *    battle.deploy.lock 接战锁——锁后部署类改动一律 DEPLOYMENT_LOCKED。
 * 5. 将令（battleOrder）：只写 battleOrder，不写 order（战略指令跨场持续）；身份门控见
 *    `_resolveBattleIdentity`（当前按 BattleMode 推断；M6 v4.4 定稿：将令仅 takeover 受理，
 *    support / observe 一律无将令，见 m6-implementation/tasks.md §E6）。
 */

import { BattleMode } from './BattleSystem.js';
import { ARMY_ORDER_TYPES, buildArmyOrderDefinitions } from './ArmyCommandCatalog.js';

/** armyStates 的单位类别（spec §3）。 */
export const ARMY_UNIT_KINDS = Object.freeze(['army', 'city', 'pass', 'camp', 'banditLair']);

/**
 * 战略军令键（模块 15：出征二级 move/attack/ambush/assault/siege/raid + 一级 defend/transport/camp）。
 * 单一配置源在 ArmyCommandCatalog，此处重导出保持既有 import 路径。
 */
export { ARMY_ORDER_TYPES };

/** 军团级战术撤军（非五指令；下达即扣 config.tacticalRetreatMorale 士气）。 */
export const ARMY_TACTICAL_RETREAT = 'retreat';

/** 将令种类。 */
export const ARMY_BATTLE_ORDER_KINDS = Object.freeze(['stance', 'focus', 'retreat']);

/** 将令可切换的姿态集合（军团姿态表子集）。 */
export const ARMY_BATTLE_ORDER_STANCES = Object.freeze([
  'escort', 'assault', 'hold', 'advance', 'charge', 'retreat', 'garrison'
]);

/**
 * 可将令的战斗身份集合。
 * M6 v4.4 定稿：仅 takeover 受理将令（support / observe 一律无将令，见
 * `.trae/specs/military-supply-strategy/m6-implementation/tasks.md` §E6）；
 * BattleEntryService 的三身份 takeover / support / observe 本身不受影响。
 */
export const ARMY_BATTLE_ORDERS = Object.freeze(['takeover']);

/** 部署锁定拒绝码（跨命令统一）。 */
export const DEPLOYMENT_LOCKED = 'DEPLOYMENT_LOCKED';

/** 部署三件套的主将/副将可选槽位。 */
export const DEPLOYMENT_SLOTS = Object.freeze(['front', 'mid', 'rear']);

/** armyOrders 缺省表（game.project.json 未配置时兜底，由军令目录派生，与内容表同构）。 */
export const DEFAULT_ARMY_ORDER_CONFIG = Object.freeze({
  tickMs: 500,
  tacticalRetreatMorale: 3,
  marchSpeed: 120,
  arrivalRadius: 24,
  orders: Object.freeze(buildArmyOrderDefinitions())
});

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function normalizePoint(value) {
  if (!value || typeof value !== 'object') return null;
  const x = Number(value.x);
  const y = Number(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(1, Math.max(0, number));
}

function clampMorale(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, number));
}

function normalizeRoster(roster) {
  if (!roster || typeof roster !== 'object' || Array.isArray(roster)) return {};
  const next = {};
  for (const [key, value] of Object.entries(roster)) {
    if (Array.isArray(value)) next[key] = value.map(entry => String(entry));
    else next[key] = Number.isFinite(Number(value)) ? Number(value) : value;
  }
  return next;
}

/** 遭遇冷却（撤退/结算后该边或节点免遭遇 N 刻）。 */
function normalizeCooldown(value) {
  if (!value || typeof value !== 'object') return null;
  const edgeId = value.edgeId != null ? String(value.edgeId) : null;
  const nodeId = value.nodeId != null ? String(value.nodeId) : null;
  const unitId = value.unitId != null ? String(value.unitId) : null;
  const rawRadius = Number(value.releaseRadius);
  const releaseRadius = Number.isFinite(rawRadius) ? Math.max(0, rawRadius) : null;
  const remainingTicks = Math.max(0, Math.floor(Number(value.remainingTicks) || 0));
  if ((!edgeId && !nodeId && !unitId) || remainingTicks <= 0) return null;
  return { edgeId, nodeId, unitId, releaseRadius, remainingTicks };
}

/**
 * 战略指令系统。
 */
export class ArmyOrderSystem {
  /**
   * @param {Object} [config]
   * @param {Object} [config.armyOrders] - game.project.json 的 armyOrders 表
   * @param {Function} [config.now] - 挂钟（毫秒）
   * @param {Function} [config.getDay] - 当前游戏日（缺省 1）
   * @param {Object|null} [config.battleAgent] - { getActiveBattleId(), getBattleState(battleId) }
   * @param {Function|null} [config.formationExists] - formationId => boolean（阵法校验）
   * @param {Function|null} [config.resolveTargetPoint] - target => {x,y}|null（目标引用解析）
   * @param {Object} [config.executors] - { march, defend, transport, camp } 执行器覆盖
   * @param {Function|null} [config.encounterDetector] - (state, order) => encounter|null
   * @param {Function|null} [config.routePlanner] - ({unitId,state,order,target,point}) => route|null|{ok:false,code}
   * @param {Function|null} [config.resolveRaidTarget] - (target) => {ok:true,nodeId,kind:'village'}|{ok:false,code}（劫掠目标校验）
   * @param {Function|null} [config.canIssueOrder] - ({state,type,target,isRetreat,definition}) => {ok:true}|{ok:false,code,...}（断粮锁等战略令附加闸门）
   * @param {Function|null} [config.onEvent] - (event, payload) => void
   */
  constructor({
    armyOrders = null,
    now = null,
    getDay = null,
    battleAgent = null,
    formationExists = null,
    resolveTargetPoint = null,
    executors = null,
    encounterDetector = null,
    routePlanner = null,
    resolveSiegeTarget = null,
    resolveRaidTarget = null,
    canIssueOrder = null,
    battleIdentityProvider = null,
    onEvent = null
  } = {}) {
    this.config = this._mergeConfig(armyOrders || {});
    this.now = typeof now === 'function' ? now : (() => Date.now());
    this.getDay = typeof getDay === 'function' ? getDay : (() => 1);
    this.battleAgent = battleAgent || null;
    /** M6：入场身份权威来源（BattleEntryService.getIdentity）；缺省回落 BattleMode 推断 */
    this.battleIdentityProvider = typeof battleIdentityProvider === 'function' ? battleIdentityProvider : null;
    this.formationExists = typeof formationExists === 'function' ? formationExists : null;
    this.resolveTargetPoint = typeof resolveTargetPoint === 'function' ? resolveTargetPoint : null;
    this.encounterDetector = typeof encounterDetector === 'function' ? encounterDetector : null;
    this.routePlanner = typeof routePlanner === 'function' ? routePlanner : null;
    /** 攻城/围城目标校验：(target) => {ok:true,nodeId,kind,friendly?}|{ok:false,code}；null = 不校验。 */
    this.resolveSiegeTarget = typeof resolveSiegeTarget === 'function' ? resolveSiegeTarget : null;
    /** 劫掠目标校验：(target) => {ok:true,nodeId,kind:'village'}|{ok:false,code}；null = 不校验。 */
    this.resolveRaidTarget = typeof resolveRaidTarget === 'function' ? resolveRaidTarget : null;
    /** 战略指令附加闸门（如断粮锁）：({state, type, target, isRetreat, definition}) => {ok:true}|{ok:false,code,...}；null = 不拦截。 */
    this.canIssueOrder = typeof canIssueOrder === 'function' ? canIssueOrder : null;
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;

    /** @type {Map<string, Object>} armyId → 运行态（spec §3 表） */
    this.states = new Map();
    /** @type {Map<string, {unitIds:Set<string>, lockedAt:number}>} battleId → 部署锁 */
    this.deployLocks = new Map();
    /** @type {Map<string, {fingerprint:string, result:Object}>} operationId 幂等账 */
    this._operations = new Map();
    /** @type {Map<string, Object>} 指令定义键 → 定义 */
    this._orderDefs = new Map(this.config.orders.map(definition => [definition.key, definition]));
    /** 执行器（缺省 march/defend；transport/camp 由场景装配注入） */
    this.executors = {
      march: context => this._defaultMarch(context),
      defend: () => ({ status: 'executing', progress: 1 }),
      ...(executors && typeof executors === 'object' ? executors : {})
    };
    this._accumulator = 0;
  }

  // ─── 配置 ────────────────────────────────────────────────

  _mergeConfig(raw) {
    const orders = Array.isArray(raw.orders) && raw.orders.length > 0
      ? raw.orders
        .filter(entry => entry && entry.key)
        .map(entry => ({
          key: String(entry.key),
          label: entry.label ? String(entry.label) : String(entry.key),
          executor: entry.executor ? String(entry.executor) : 'march',
          requiresTarget: entry.requiresTarget !== false,
          persistent: entry.persistent === true
        }))
      : DEFAULT_ARMY_ORDER_CONFIG.orders.map(entry => ({ ...entry }));
    return {
      tickMs: Math.max(100, Math.floor(Number(raw.tickMs) || DEFAULT_ARMY_ORDER_CONFIG.tickMs)),
      tacticalRetreatMorale: Math.max(0, raw.tacticalRetreatMorale != null
        ? Number(raw.tacticalRetreatMorale)
        : DEFAULT_ARMY_ORDER_CONFIG.tacticalRetreatMorale),
      marchSpeed: Math.max(1, Number(raw.marchSpeed) || DEFAULT_ARMY_ORDER_CONFIG.marchSpeed),
      arrivalRadius: Math.max(1, Number(raw.arrivalRadius) || DEFAULT_ARMY_ORDER_CONFIG.arrivalRadius),
      orders
    };
  }

  getOrderDefinitions() {
    return this.config.orders.map(entry => ({ ...entry }));
  }

  // ─── armyStates 生命周期（army.form / army.disband）────────

  /**
   * 注册/覆盖一个武装单位（army.form）。已是存量时只补齐缺省字段，不清运行态。
   * @param {Object} input - { id|armyId, kind, factionId, sceneId, position, roster, ... }
   * @returns {{ok:boolean, code?:string, state?:Object}}
   */
  registerUnit(input = {}) {
    const id = String(input.id || input.armyId || input.unitId || '');
    if (!id) return { ok: false, code: 'unitIdRequired' };
    const existing = this.states.get(id);
    if (existing) {
      this._mergeUnitInput(existing, input);
      return { ok: true, state: existing, created: false };
    }
    const state = this._createState(id, input);
    this.states.set(id, state);
    this._emit('army.formed', { unitId: id, kind: state.kind });
    return { ok: true, state, created: true };
  }

  /** 解散军团（army.disband）：移出 armyStates 与部署锁。 */
  disbandUnit(unitId) {
    const id = String(unitId || '');
    const state = this.states.get(id);
    if (!state) return { ok: false, code: 'unknownUnit', unitId: id };
    this.states.delete(id);
    for (const [battleId, lock] of this.deployLocks) {
      lock.unitIds.delete(id);
      if (lock.unitIds.size === 0) this.deployLocks.delete(battleId);
    }
    this._emit('army.disbanded', { unitId: id, kind: state.kind });
    return { ok: true, unitId: id };
  }

  /**
   * 只清运行时军事指挥引用；不修改战役 JSON、任务目标或英雄剧情状态。
   * armyId 省略时清理所有仍由该英雄担任主将的军团。
   */
  clearCommander({ heroId = null, armyId = null, reason = null, day = null } = {}) {
    const id = heroId != null ? String(heroId) : '';
    if (!id) return { ok: false, code: 'heroIdRequired' };
    const targetId = armyId != null ? String(armyId) : null;
    const cleared = [];
    for (const state of this.states.values()) {
      if (targetId && String(state.id) !== targetId) continue;
      if (state.commanderHeroId == null || String(state.commanderHeroId) !== id) continue;
      state.commanderHeroId = null;
      state.commanderCleared = true;
      if (state.deployment && typeof state.deployment === 'object') {
        state.deployment.commanderHeroId = null;
      }
      cleared.push({ armyId: state.id, reason: reason || null, day: day ?? null });
      this._emit('army.commanderCleared', {
        unitId: state.id, heroId: id, reason: reason || null, day: day ?? null
      });
    }
    return { ok: true, heroId: id, cleared };
  }

  getUnit(unitId) {
    return this.states.get(String(unitId || '')) || null;
  }

  listUnits() {
    return [...this.states.values()];
  }

  _createState(id, input = {}) {
    const kind = ARMY_UNIT_KINDS.includes(input.kind) ? input.kind : 'army';
    const deployment = input.deployment && typeof input.deployment === 'object' ? input.deployment : {};
    return {
      id,
      kind,
      factionId: input.factionId != null ? String(input.factionId) : null,
      sceneId: input.sceneId != null ? String(input.sceneId) : null,
      position: normalizePoint(input.position) || { x: 0, y: 0 },
      roster: normalizeRoster(input.roster),
      commanderHeroId: input.commanderHeroId != null ? String(input.commanderHeroId) : null,
      // 运行时清空过主将后，场景实体聚合不得每帧按军团定义把旧主将写回。
      commanderCleared: input.commanderCleared === true,
      formationId: input.formationId != null ? String(input.formationId) : null,
      deployment: {
        committed: deployment.committed === true,
        committedAt: Number.isFinite(Number(deployment.committedAt)) ? Number(deployment.committedAt) : null,
        roster: normalizeRoster(deployment.roster),
        formationId: deployment.formationId != null ? String(deployment.formationId) : null,
        commanderSlot: DEPLOYMENT_SLOTS.includes(deployment.commanderSlot) ? deployment.commanderSlot : 'mid',
        deputySlots: Array.isArray(deployment.deputySlots)
          ? deployment.deputySlots.filter(slot => DEPLOYMENT_SLOTS.includes(slot))
          : [],
        lockedBattleId: deployment.lockedBattleId != null ? String(deployment.lockedBattleId) : null
      },
      order: this._normalizeOrder(input.order),
      route: this._normalizeRoute(input.route),
      encounterCooldown: normalizeCooldown(input.encounterCooldown),
      // 围城/对峙（2026-12-03 攻城制）：{nodeId, kind, startDay, durationDays, losses, report...}
      siege: input.siege && typeof input.siege === 'object' ? clone(input.siege) : null,
      morale: input.morale != null ? clampMorale(input.morale) : 80,
      // P3 押送队：以轻量军团单位挂在大地图（可被敌对军团遭遇），不参与军团日结/指令。
      prisonerEscort: input.prisonerEscort === true,
      escortOwnerArmyId: input.escortOwnerArmyId != null ? String(input.escortOwnerArmyId) : null,
      // 盗匪老巢守军/出征队：lairId 关联长期账；banditRaid 标记有劫掠粮行为。
      banditLairId: input.banditLairId != null ? String(input.banditLairId) : null,
      banditRaid: input.banditRaid === true,
      raidTargetNodeId: input.raidTargetNodeId != null ? String(input.raidTargetNodeId) : null,
      // 总兵力（后勤/战略统一口径）：旧档缺省 undefined（序列化时不落键），
      // 由首次账本登记按 roster 初始化；不能在这里默认成 roster 数量——
      // 玩家军团的后备 reserve 只存在于 CompanionSquadSystem。
      manpower: input.manpower != null ? Math.max(0, Math.floor(Number(input.manpower) || 0)) : undefined,
      prisonerSpeedMultiplier: input.prisonerSpeedMultiplier != null
        ? Math.max(0.1, Math.min(1, Number(input.prisonerSpeedMultiplier) || 1))
        : 1,
      initialManpower: input.initialManpower != null
        ? Math.max(0, Math.floor(Number(input.initialManpower) || 0))
        : undefined,
      supply: input.supply && typeof input.supply === 'object' ? clone(input.supply) : {},
      battleDeployment: input.battleDeployment && typeof input.battleDeployment === 'object'
        ? clone(input.battleDeployment)
        : {},
      battleOrder: input.battleOrder && typeof input.battleOrder === 'object' ? clone(input.battleOrder) : null
    };
  }

  _normalizeOrder(order) {
    if (!order || typeof order !== 'object' || !order.type) return null;
    return {
      type: String(order.type),
      target: order.target && typeof order.target === 'object' ? clone(order.target) : null,
      issuedDay: Number.isFinite(Number(order.issuedDay)) ? Number(order.issuedDay) : this.getDay(),
      state: ['executing', 'completed', 'failed'].includes(order.state) ? order.state : 'executing',
      progress: clamp01(order.progress),
      totalDistance: Number.isFinite(Number(order.totalDistance)) ? Number(order.totalDistance) : null,
      issuedAt: Number.isFinite(Number(order.issuedAt)) ? Number(order.issuedAt) : this.now(),
      pendingEncounter: order.pendingEncounter && typeof order.pendingEncounter === 'object'
        ? clone(order.pendingEncounter)
        : null,
      encounterResolvedAt: Number.isFinite(Number(order.encounterResolvedAt))
        ? Number(order.encounterResolvedAt)
        : null
    };
  }

  /**
   * 逻辑路径（WorldRouteLayer.shortestPath 的产物）：节点链 + 边链 + 进度。
   * 缺省/非法返回 null（旧档无 route 走直线兜底）。
   */
  _normalizeRoute(route) {
    if (!route || typeof route !== 'object') return null;
    const nodeIds = Array.isArray(route.nodeIds) ? route.nodeIds.filter(id => id != null).map(String) : [];
    const edgeIds = Array.isArray(route.edgeIds) ? route.edgeIds.filter(id => id != null).map(String) : [];
    const points = Array.isArray(route.points)
      ? route.points.map(entry => normalizePoint(entry)).filter(Boolean)
      : [];
    const direct = route.direct === true && points.length >= 2;
    if (!direct && nodeIds.length < 2) return null;
    const maxIndex = Math.max(1, nodeIds.length - 1);
    const rawIndex = Number(route.index);
    const index = Number.isFinite(rawIndex)
      ? Math.min(maxIndex, Math.max(1, Math.floor(rawIndex)))
      : 1;
    const totalDistance = Number(route.totalDistance);
    const travelled = Number(route.travelled);
    return {
      nodeIds,
      edgeIds,
      points,
      direct,
      fallbackReason: route.fallbackReason != null ? String(route.fallbackReason) : null,
      index,
      totalDistance: Number.isFinite(totalDistance) && totalDistance > 0 ? totalDistance : null,
      travelled: Number.isFinite(travelled) && travelled > 0 ? travelled : 0,
      progress: clamp01(route.progress),
      revision: Number.isFinite(Number(route.revision)) ? Number(route.revision) : null,
      status: route.status != null ? String(route.status) : 'marching',
      blockedReason: route.blockedReason != null ? String(route.blockedReason) : null
    };
  }

  _mergeUnitInput(state, input = {}) {
    if (input.position) {
      const point = normalizePoint(input.position);
      if (point) state.position = point;
    }
    if (input.roster && typeof input.roster === 'object') state.roster = normalizeRoster(input.roster);
    if (input.factionId != null) state.factionId = String(input.factionId);
    if (input.sceneId != null) state.sceneId = String(input.sceneId);
    if (input.commanderHeroId != null) {
      state.commanderHeroId = String(input.commanderHeroId);
      state.commanderCleared = false;
    }
    if (input.commanderCleared === true && state.commanderHeroId == null) {
      state.commanderCleared = true;
    }
    if (input.formationId != null) state.formationId = String(input.formationId);
    if (input.morale != null) state.morale = clampMorale(input.morale);
    if (input.manpower != null) state.manpower = Math.max(0, Math.floor(Number(input.manpower) || 0));
    if (input.initialManpower != null) {
      state.initialManpower = Math.max(0, Math.floor(Number(input.initialManpower) || 0));
    }
    if (input.prisonerSpeedMultiplier != null) {
      state.prisonerSpeedMultiplier = Math.max(0.1, Math.min(1, Number(input.prisonerSpeedMultiplier) || 1));
    }
    if (typeof input.prisonerEscort === 'boolean') state.prisonerEscort = input.prisonerEscort === true;
    if (input.escortOwnerArmyId != null) state.escortOwnerArmyId = String(input.escortOwnerArmyId);
    if (input.supply && typeof input.supply === 'object') state.supply = clone(input.supply);
  }

  // ─── 战略指令（unit.order / unit.order.cancel）─────────────

  /**
   * 下达战略指令（每单位同时只持 1 条；新指令覆盖旧指令）。
   * 围城中不接受新指令（2026-12-03）：军团钉在城下，撤围/介入走 siege 专用通道。
   * @param {Object} payload - { unitId, order, target, issuedDay, operationId }
   */
  issueOrder({ unitId = null, armyId = null, order, target = null, issuedDay = null, operationId = null } = {}) {
    const id = unitId || armyId;
    return this._runOperation(operationId, { id, order, target, issuedDay }, () => {
      const state = this.states.get(String(id || ''));
      if (!state) return { ok: false, code: 'unknownUnit', unitId: id };
      if (state.siege) return { ok: false, code: 'siegeInProgress', unitId: state.id, nodeId: state.siege.nodeId };
      const requestedType = String(order || '');
      const definition = this._orderDefs.get(requestedType);
      const isRetreat = requestedType === ARMY_TACTICAL_RETREAT;
      if (!definition && !isRetreat) return { ok: false, code: 'unknownOrder', order: requestedType };
      let type = requestedType;
      let convertedFrom = null;
      const lockBattleId = this._lockedBattleFor(state.id);
      if (lockBattleId) {
        return { ok: false, code: 'BATTLE_ACTIVE', battleId: lockBattleId, message: '已接战不可改战略指令' };
      }
      const requiresTarget = definition ? definition.requiresTarget : true;
      if (requiresTarget && !target) return { ok: false, code: 'targetRequired', order: type };
      if ((type === 'siege' || type === 'assault') && this.resolveSiegeTarget) {
        const siegeTarget = this.resolveSiegeTarget(target);
        if (!siegeTarget || siegeTarget.ok !== true) {
          return { ok: false, code: siegeTarget?.code || 'siegeTargetInvalid', order: type };
        }
        if (siegeTarget.friendly === true) {
          // 2026-12-10 二次裁定：向本方城池/关隘/要塞「攻城/围城」不是反叛，而是行军驻防——
          // 自动改写为 move（同一目标节点，executor 同为 march，选路/抵达逻辑零改动）。
          convertedFrom = type;
          type = 'move';
        }
      }
      if (type === 'raid' && this.resolveRaidTarget) {
        const raidTarget = this.resolveRaidTarget(target);
        if (!raidTarget || raidTarget.ok !== true) {
          return { ok: false, code: raidTarget?.code || 'raidTargetInvalid', order: type };
        }
      }
      if (this.canIssueOrder) {
        const gate = this.canIssueOrder({ state, type, target, isRetreat, definition });
        if (gate && gate.ok === false) return { unitId: state.id, ...gate };
      }
      const point = this._resolvePoint(target);
      // 选路：只有 march 类执行器走逻辑图；planner 返回 null = 无逻辑图，直线兜底；
      // 返回 {ok:false} = 不可达，拒绝下令（不写 order、不扣士气）。
      let route = null;
      if (this.routePlanner && definition && definition.executor === 'march') {
        let planned = null;
        try {
          planned = this.routePlanner({ unitId: state.id, state, order: { type, target }, target, point });
        } catch (error) {
          planned = { ok: false, code: 'routePlannerError' };
        }
        if (planned && planned.ok === false) {
          return {
            ok: false,
            code: planned.code || 'noPath',
            unitId: state.id,
            order: type,
            detail: clone(planned)
          };
        }
        if (planned && planned.ok === true) route = this._normalizeRoute(planned);
      }
      if (isRetreat && this.config.tacticalRetreatMorale > 0) {
        state.morale = clampMorale(state.morale - this.config.tacticalRetreatMorale);
      }
      const distance = route?.totalDistance != null
        ? route.totalDistance
        : (point ? Math.hypot(point.x - state.position.x, point.y - state.position.y) : null);
      const replaced = state.order != null;
      if (replaced) {
        const previousOrder = clone(state.order);
        this._emit('unit.orderCancelled', {
          unitId: state.id,
          order: previousOrder,
          orderType: previousOrder?.type || null,
          route: clone(state.route),
          reason: 'replaced',
          replacedBy: type
        });
      }
      state.order = {
        type,
        target: target && typeof target === 'object' ? clone(target) : null,
        issuedDay: Number.isFinite(Number(issuedDay)) ? Number(issuedDay) : this.getDay(),
        state: 'executing',
        progress: 0,
        totalDistance: distance,
        issuedAt: this.now()
      };
      state.route = route;
      const payloadOrder = clone(state.order);
      this._emit('unit.orderIssued', {
        unitId: state.id,
        order: payloadOrder,
        route: clone(route),
        morale: state.morale
      });
      if (convertedFrom) {
        // 己方据点攻城/围城 → 移动驻防：供场景提示「己方据点无需攻城，已转为行军驻防」。
        this._emit?.('army.siegeConverted', {
          unitId: state.id,
          convertedFrom,
          target: target && typeof target === 'object' ? clone(target) : null
        });
      }
      return { ok: true, unitId: state.id, order: payloadOrder, route: clone(route), replaced,
        ...(convertedFrom ? { convertedFrom } : {}) };
    });
  }

  /** 撤销战略指令，回到 IDLE。 */
  cancelOrder({ unitId = null, armyId = null, operationId = null } = {}) {
    const id = unitId || armyId;
    return this._runOperation(operationId, { id }, () => {
      const state = this.states.get(String(id || ''));
      if (!state) return { ok: false, code: 'unknownUnit', unitId: id };
      if (!state.order) return { ok: false, code: 'noOrder', unitId: state.id };
      const cancelled = clone(state.order);
      const cancelledRoute = clone(state.route);
      state.order = null;
      state.route = null;
      this._emit('unit.orderCancelled', {
        unitId: state.id,
        order: cancelled,
        orderType: cancelled.type || null,
        route: cancelledRoute,
        reason: 'cancel'
      });
      return { ok: true, unitId: state.id, cancelled, cancelledRoute };
    });
  }

  // ─── 战前部署（army.deploy.commit / army.deploy.temp / battle.deploy.lock）──

  /** 提交战前部署默认值（非战斗可改；接战锁后拒绝）。 */
  commitDeployment({
    unitId = null,
    armyId = null,
    roster = null,
    formationId = undefined,
    commanderSlot = undefined,
    deputySlots = undefined,
    battleId = null,
    operationId = null
  } = {}) {
    const id = unitId || armyId;
    return this._runOperation(operationId, { id, roster, formationId, commanderSlot, deputySlots, battleId }, () => {
      const state = this.states.get(String(id || ''));
      if (!state) return { ok: false, code: 'unknownUnit', unitId: id };
      const lockBattleId = this._lockedBattleFor(state.id, battleId);
      if (lockBattleId) return { ok: false, code: DEPLOYMENT_LOCKED, battleId: lockBattleId };
      const formationError = this._validateFormation(formationId);
      if (formationError) return formationError;
      const deployment = state.deployment;
      if (roster && typeof roster === 'object') deployment.roster = normalizeRoster(roster);
      if (formationId !== undefined && formationId !== null) {
        deployment.formationId = String(formationId);
        state.formationId = String(formationId);
      }
      if (commanderSlot !== undefined) {
        if (!DEPLOYMENT_SLOTS.includes(commanderSlot)) return { ok: false, code: 'unknownSlot', slot: commanderSlot };
        deployment.commanderSlot = commanderSlot;
      }
      if (Array.isArray(deputySlots)) {
        const invalid = deputySlots.find(slot => !DEPLOYMENT_SLOTS.includes(slot));
        if (invalid) return { ok: false, code: 'unknownSlot', slot: invalid };
        deployment.deputySlots = [...new Set(deputySlots)];
      }
      deployment.committed = true;
      deployment.committedAt = this.now();
      this._emit('deployment.committed', { unitId: state.id, deployment: clone(deployment) });
      return { ok: true, unitId: state.id, deployment: clone(deployment) };
    });
  }

  /** 本场临时部署（只写 battleDeployment[battleId]；setAsDefault 时回写默认值）。 */
  applyTempDeployment({
    battleId = null,
    unitId = null,
    armyId = null,
    roster = null,
    formationId = undefined,
    commanderSlot = undefined,
    deputySlots = undefined,
    setAsDefault = false,
    operationId = null
  } = {}) {
    const id = unitId || armyId;
    return this._runOperation(
      operationId,
      { battleId, id, roster, formationId, commanderSlot, deputySlots, setAsDefault },
      () => {
        if (!battleId) return { ok: false, code: 'battleIdRequired' };
        const state = this.states.get(String(id || ''));
        if (!state) return { ok: false, code: 'unknownUnit', unitId: id };
        const lockBattleId = this._lockedBattleFor(state.id, battleId);
        if (lockBattleId) return { ok: false, code: DEPLOYMENT_LOCKED, battleId: lockBattleId };
        const formationError = this._validateFormation(formationId);
        if (formationError) return formationError;
        const override = state.battleDeployment[String(battleId)] || {};
        if (roster && typeof roster === 'object') override.roster = normalizeRoster(roster);
        if (formationId !== undefined && formationId !== null) override.formationId = String(formationId);
        if (commanderSlot !== undefined) {
          if (!DEPLOYMENT_SLOTS.includes(commanderSlot)) return { ok: false, code: 'unknownSlot', slot: commanderSlot };
          override.commanderSlot = commanderSlot;
        }
        if (Array.isArray(deputySlots)) {
          const invalid = deputySlots.find(slot => !DEPLOYMENT_SLOTS.includes(slot));
          if (invalid) return { ok: false, code: 'unknownSlot', slot: invalid };
          override.deputySlots = [...new Set(deputySlots)];
        }
        override.updatedAt = this.now();
        state.battleDeployment[String(battleId)] = override;
        let defaultApplied = null;
        if (setAsDefault) {
          // 回写默认值（入口 ② 勾选"设为默认"）：复用 commit 语义但不走 operationId 幂等
          const committed = this.commitDeployment({
            unitId: state.id, roster, formationId, commanderSlot, deputySlots, battleId
          });
          defaultApplied = committed.ok ? committed.deployment : null;
        }
        return {
          ok: true,
          unitId: state.id,
          battleId: String(battleId),
          override: clone(override),
          defaultApplied
        };
      }
    );
  }

  /** 接战锁：冻结指定（缺省全部）单位的兵种/阵法/主将位置。 */
  lockDeployment({ battleId = null, unitIds = null, operationId = null } = {}) {
    return this._runOperation(operationId, { battleId, unitIds }, () => {
      if (!battleId) return { ok: false, code: 'battleIdRequired' };
      const battleKey = String(battleId);
      const targets = Array.isArray(unitIds) && unitIds.length > 0
        ? unitIds.map(id => String(id)).filter(id => this.states.has(id))
        : [...this.states.keys()];
      if (targets.length === 0) return { ok: false, code: 'noUnits', battleId: battleKey };
      let lock = this.deployLocks.get(battleKey);
      if (!lock) {
        lock = { unitIds: new Set(), lockedAt: this.now() };
        this.deployLocks.set(battleKey, lock);
      }
      for (const id of targets) {
        lock.unitIds.add(id);
        const state = this.states.get(id);
        if (state) state.deployment.lockedBattleId = battleKey;
      }
      const lockedUnits = [...lock.unitIds];
      this._emit('army.deployLocked', { battleId: battleKey, unitIds: lockedUnits });
      return { ok: true, battleId: battleKey, unitIds: lockedUnits };
    });
  }

  /** 战斗结束解除锁。 */
  releaseDeployment(battleId = null) {
    const battleKey = String(battleId || '');
    const lock = this.deployLocks.get(battleKey);
    if (!lock) return { ok: false, code: 'noLock', battleId: battleKey };
    for (const id of lock.unitIds) {
      const state = this.states.get(id);
      if (state && state.deployment.lockedBattleId === battleKey) state.deployment.lockedBattleId = null;
    }
    this.deployLocks.delete(battleKey);
    return { ok: true, battleId: battleKey, released: [...lock.unitIds] };
  }

  isDeployLocked(unitId, battleId = null) {
    return Boolean(this._lockedBattleFor(String(unitId || ''), battleId));
  }

  _lockedBattleFor(unitId, battleId = null) {
    if (battleId != null) {
      const lock = this.deployLocks.get(String(battleId));
      return lock && lock.unitIds.has(unitId) ? String(battleId) : null;
    }
    for (const [battleKey, lock] of this.deployLocks) {
      if (lock.unitIds.has(unitId)) return battleKey;
    }
    return null;
  }

  /** 设置阵法（部署类；战斗中拒绝）。 */
  setFormation({ unitId = null, armyId = null, formationId, battleId = null, operationId = null } = {}) {
    const id = unitId || armyId;
    return this._runOperation(operationId, { id, formationId, battleId }, () => {
      const state = this.states.get(String(id || ''));
      if (!state) return { ok: false, code: 'unknownUnit', unitId: id };
      const lockBattleId = this._lockedBattleFor(state.id, battleId);
      if (lockBattleId) return { ok: false, code: DEPLOYMENT_LOCKED, battleId: lockBattleId };
      const formationError = this._validateFormation(formationId, { required: true });
      if (formationError) return formationError;
      const key = String(formationId);
      state.formationId = key;
      state.deployment.formationId = key;
      return { ok: true, unitId: state.id, formationId: key };
    });
  }

  _validateFormation(formationId, { required = false } = {}) {
    if (formationId === undefined || formationId === null || formationId === '') {
      return required ? { ok: false, code: 'formationRequired' } : null;
    }
    if (this.formationExists && this.formationExists(String(formationId)) !== true) {
      return { ok: false, code: 'unknownFormation', formationId: String(formationId) };
    }
    return null;
  }

  // ─── 将令（unit.battleOrder）───────────────────────────────

  /**
   * 将令：姿态 / 集火 / 撤退——只影响本次战斗，不写 state.order。
   */
  issueBattleOrder({
    unitId = null,
    armyId = null,
    battleId = null,
    kind = 'stance',
    stance = null,
    targetId = null,
    operationId = null
  } = {}) {
    const id = unitId || armyId;
    return this._runOperation(operationId, { id, battleId, kind, stance, targetId }, () => {
      const state = this.states.get(String(id || ''));
      if (!state) return { ok: false, code: 'unknownUnit', unitId: id };
      const identity = this._resolveBattleIdentity(battleId);
      if (!ARMY_BATTLE_ORDERS.includes(identity)) {
        return { ok: false, code: 'commandNotAllowed', identity };
      }
      if (!ARMY_BATTLE_ORDER_KINDS.includes(kind)) {
        return { ok: false, code: 'unknownBattleOrder', kind };
      }
      if (kind === 'stance' && !ARMY_BATTLE_ORDER_STANCES.includes(stance)) {
        return { ok: false, code: 'unknownStance', stance };
      }
      if (kind === 'focus' && !targetId) return { ok: false, code: 'targetRequired', kind };
      const resolvedBattleId = battleId ? String(battleId) : (this.battleAgent?.getActiveBattleId?.() || null);
      state.battleOrder = {
        battleId: resolvedBattleId,
        kind,
        stance: kind === 'stance' ? stance : null,
        targetId: targetId != null ? String(targetId) : null,
        identity,
        issuedAt: this.now()
      };
      const payload = clone(state.battleOrder);
      this._emit('army.battleOrderIssued', { unitId: state.id, ...payload });
      return { ok: true, unitId: state.id, battleOrder: payload };
    });
  }

  /**
   * 将令身份单点解析（唯一判定点）。
   *
   * M6 起优先读 `battleIdentityProvider`（BattleEntryService.getIdentity，三种身份
   * takeover / support / observe 的权威来源）；未接线时回落到 M3 的 BattleMode 推断，
   * 保证旧战斗零变化：
   * - INTERVENE（接管）→ 'takeover'（可将令）
   * - OBSERVE（观战）  → 'observe'（不可将令）
   * - 其他/无战斗      → 'unknown'（不可将令）
   *
   * `support` 身份**不可发将令**（06 §3.6：只指挥自己的亲卫小队），
   * 因此 `ARMY_BATTLE_ORDERS` 仍只含 'takeover'。
   * @param {string|null} battleId
   * @returns {'takeover'|'support'|'observe'|'unknown'}
   */
  _resolveBattleIdentity(battleId = null) {
    if (typeof this.battleIdentityProvider === 'function') {
      const provided = this.battleIdentityProvider(battleId || null);
      if (provided === 'command') return 'takeover';
      if (provided === 'takeover' || provided === 'support' || provided === 'observe') return provided;
    }
    const id = battleId || this.battleAgent?.getActiveBattleId?.() || null;
    const battleState = id ? this.battleAgent?.getBattleState?.(id) : null;
    const mode = battleState?.mode ?? null;
    if (mode === BattleMode.INTERVENE) return 'takeover';
    if (mode === BattleMode.OBSERVE) return 'observe';
    return 'unknown';
  }

  getBattleIdentity(battleId = null) {
    return this._resolveBattleIdentity(battleId);
  }

  // ─── 战略刻 ──────────────────────────────────────────────

  /**
   * 按 500ms 战略刻推进（与帧循环解耦；挂起后不刷爆，单次最多补 20 刻）。
   * @param {number} deltaMs
   * @returns {{steps:number}}
   */
  tick(deltaMs = 0) {
    const dt = Number(deltaMs);
    if (!Number.isFinite(dt) || dt <= 0) return { steps: 0 };
    this._accumulator += dt;
    let steps = 0;
    while (this._accumulator >= this.config.tickMs && steps < 20) {
      this._accumulator -= this.config.tickMs;
      this._strategicStep(this.config.tickMs);
      steps += 1;
    }
    return { steps };
  }

  /** 遭遇冷却按战略刻递减（撤退后该边免遭遇）。 */
  _tickEncounterCooldown(state) {
    const cooldown = state.encounterCooldown;
    if (!cooldown) return;
    cooldown.remainingTicks = Math.max(0, Number(cooldown.remainingTicks) - 1);
    if (cooldown.remainingTicks <= 0) state.encounterCooldown = null;
  }

  _strategicStep(stepMs) {
    for (const state of this.states.values()) {
      const order = state.order;
      if (!order || order.state !== 'executing') continue;
      this._tickEncounterCooldown(state);
      // 待决遭遇（4C）：暂停该单位战略刻，等玩家四选；其余单位照常推进。
      if (order.pendingEncounter) continue;
      if (this.encounterDetector) {
        let encounter = null;
        try {
          encounter = this.encounterDetector(state, order);
        } catch (error) {
          encounter = null;
        }
        if (encounter) {
          order.pendingEncounter = clone(encounter);
          this._emit('unit.encounterPending', {
            unitId: state.id, encounter: clone(encounter), order: clone(order)
          });
          // 本刻不推进（spec §6.2：消耗 1 个战略刻 = 本刻不推进）
          continue;
        }
      }
      const definition = this._orderDefs.get(order.type);
      const executorKey = definition ? definition.executor : 'march';
      const executor = this.executors[executorKey];
      if (!executor) {
        this._failOrder(state, 'executorUnavailable', { executor: executorKey });
        continue;
      }
      let result;
      try {
        result = executor({ state, order, stepMs, system: this, now: this.now });
      } catch (error) {
        this._failOrder(state, 'executorError', { message: error?.message || String(error) });
        continue;
      }
      this._applyExecutorResult(state, order, result);
    }
  }

  _applyExecutorResult(state, order, result) {
    if (!result || typeof result !== 'object') return;
    if (result.position) {
      const point = normalizePoint(result.position);
      if (point) state.position = point;
    }
    if (result.progress !== undefined) order.progress = clamp01(result.progress);
    if (result.encounter) {
      order.pendingEncounter = clone(result.encounter);
      this._emit('unit.encounterPending', {
        unitId: state.id, encounter: clone(result.encounter), order: clone(order)
      });
      return;
    }
    if (result.status === 'completed') {
      this._completeOrder(state, result);
    } else if (result.status === 'failed') {
      this._failOrder(state, result.code || 'orderFailed', result);
    }
  }

  _completeOrder(state, extra = {}) {
    const order = state.order;
    if (!order) return;
    order.state = 'completed';
    order.progress = 1;
    const payload = clone(order);
    state.order = null;
    state.route = null;
    this._emit('unit.orderCompleted', {
      unitId: state.id,
      order: payload,
      orderType: payload.type || null,
      code: extra.code || null
    });
  }

  _failOrder(state, code, detail = {}) {
    const order = state.order;
    if (!order) return;
    order.state = 'failed';
    const payload = clone(order);
    state.order = null;
    state.route = null;
    this._emit('unit.orderFailed', {
      unitId: state.id,
      order: payload,
      orderType: payload.type || null,
      code,
      detail: clone(detail)
    });
    // 行军途中路径失效（敌占关隘/封路）单独发事件，供面板提示并触发重规划。
    if (code === 'routeBlocked') {
      this._emit('unit.routeBlocked', { unitId: state.id, order: payload, code, detail: clone(detail) });
    }
  }

  /** 缺省行军执行器：按 marchSpeed 向目标点直线推进，到达即完成。 */
  _defaultMarch({ state, order, stepMs }) {
    const point = this._resolvePoint(order.target);
    if (!point) return { status: 'failed', code: 'targetUnresolved' };
    const dx = point.x - state.position.x;
    const dy = point.y - state.position.y;
    const distance = Math.hypot(dx, dy);
    const prisonerFactor = Number.isFinite(Number(state.prisonerSpeedMultiplier))
      ? Math.max(0.1, Math.min(1, Number(state.prisonerSpeedMultiplier)))
      : 1;
    const travel = (this.config.marchSpeed * prisonerFactor * stepMs) / 1000;
    if (distance <= this.config.arrivalRadius || distance <= travel) {
      return { status: 'completed', position: point, progress: 1 };
    }
    const ratio = travel / distance;
    const total = order.totalDistance && order.totalDistance > 0 ? order.totalDistance : distance;
    return {
      status: 'executing',
      progress: clamp01(1 - (distance - travel) / total),
      position: { x: state.position.x + dx * ratio, y: state.position.y + dy * ratio }
    };
  }

  _resolvePoint(target) {
    if (!target) return null;
    const direct = normalizePoint(target);
    if (direct) return direct;
    if (this.resolveTargetPoint) {
      try {
        return normalizePoint(this.resolveTargetPoint(target));
      } catch (error) {
        return null;
      }
    }
    return null;
  }

  /** 供场景层复用：指令目标 → 世界坐标（含目标引用解析）。 */
  resolveOrderPoint(target) {
    return this._resolvePoint(target);
  }

  /** 供场景层复用：无场景实体军团走纯数据行军位移。 */
  advanceMarch(context) {
    return this._defaultMarch(context);
  }

  // ─── 快照（gameplay.armyStrategic）─────────────────────────

  serialize() {
    return {
      schemaVersion: 1,
      tickAccumulator: this._accumulator,
      units: [...this.states.values()].map(state => clone({
        id: state.id,
        kind: state.kind,
        factionId: state.factionId,
        sceneId: state.sceneId,
        position: state.position,
        roster: state.roster,
        commanderHeroId: state.commanderHeroId,
        commanderCleared: state.commanderCleared === true,
        formationId: state.formationId,
        deployment: state.deployment,
        order: state.order,
        route: state.route,
        encounterCooldown: state.encounterCooldown,
        siege: state.siege,
        morale: state.morale,
        manpower: state.manpower,
        initialManpower: state.initialManpower,
        prisonerSpeedMultiplier: state.prisonerSpeedMultiplier,
        prisonerEscort: state.prisonerEscort === true,
        escortOwnerArmyId: state.escortOwnerArmyId || null,
        banditLairId: state.banditLairId || null,
        banditRaid: state.banditRaid === true,
        raidTargetNodeId: state.raidTargetNodeId || null,
        supply: state.supply,
        battleDeployment: state.battleDeployment,
        battleOrder: state.battleOrder
      })),
      deployLocks: [...this.deployLocks.entries()].map(([battleId, lock]) => ({
        battleId,
        unitIds: [...lock.unitIds],
        lockedAt: lock.lockedAt
      }))
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false, code: 'invalidSnapshot' };
    if (snapshot.schemaVersion !== 1) return { ok: false, code: 'unsupportedVersion' };
    this.states.clear();
    this.deployLocks.clear();
    this._operations.clear();
    this._accumulator = Number(snapshot.tickAccumulator) || 0;
    for (const unit of Array.isArray(snapshot.units) ? snapshot.units : []) {
      if (!unit?.id) continue;
      this.states.set(String(unit.id), this._createState(String(unit.id), unit));
    }
    for (const entry of Array.isArray(snapshot.deployLocks) ? snapshot.deployLocks : []) {
      if (!entry?.battleId) continue;
      this.deployLocks.set(String(entry.battleId), {
        unitIds: new Set((entry.unitIds || []).map(id => String(id))),
        lockedAt: Number(entry.lockedAt) || this.now()
      });
    }
    return { ok: true, units: this.states.size };
  }

  // ─── 内部工具 ────────────────────────────────────────────

  _runOperation(operationId, payload, run) {
    const id = String(operationId || '');
    if (!id) return run();
    const fingerprint = JSON.stringify(payload);
    const known = this._operations.get(id);
    if (known) {
      return known.fingerprint === fingerprint
        ? { ...clone(known.result), idempotent: true }
        : { ok: false, code: 'operationIdConflict', operationId: id };
    }
    const result = run();
    if (result?.ok) this._operations.set(id, { fingerprint, result: clone(result) });
    return result;
  }

  _emit(event, payload) {
    if (!this.onEvent) return;
    try {
      this.onEvent(event, payload);
    } catch (error) {
      // 事件消费方异常不影响战略刻/指令状态机
    }
  }
}

export default ArmyOrderSystem;
