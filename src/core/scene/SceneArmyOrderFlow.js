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
 * SceneArmyOrderFlow - 武装单位战略指令场景装配流（模块 3 · 3B）
 *
 * 职责：
 * - 把场景里的军团实体（SquadMemberComponent）聚合成 ArmyOrderSystem 的 armyStates；
 * - 每帧把 deltaTime 交给 500ms 战略刻（system.tick），让指令自动执行；
 * - 注入场景执行器：march → ArmyCommandSystem.startMarch（复用既有行军循环）；
 *   transport → ConvoySystem.load + dispatch；camp → ArmyCommandSystem.startConstruction；
 *   各令场景姿态按 ArmyCommandCatalog.orderStance 查表投影；
 * - 入档：blackboard.armyStates（schema 见 ARMY_STATE_SCHEMA），读档时还原。
 *
 * 与 SceneCompanionSquadFlow 的分工：玩家军团 = 单一 unit（id = 军团 id companionRule.armyId），
 * 名册/五档由军团指挥条维护，本流只做场景实体 → armyStates 聚合与大地图战略指令桥接。
 */
import { FramePhase } from './GameSceneRuntime.js';
import { describeSiege, recordSiegeSupplyCheck, MAX_STRATEGIC_ROUNDS } from '../../systems/world/SiegeState.js';
import { evaluateSupplyLane } from '../../systems/ArmyProject.js';
import { getArmyOrderStance } from '../../systems/ArmyCommandCatalog.js';
import { BATTLE_REPORT_TYPES } from '../../systems/BattleReportSystem.js';

/** 强攻单回合结算前的宽限（毫秒）：给异步战役邀请/亲自介入弹窗留出打开窗口。 */
const ASSAULT_RESOLVE_GRACE_MS = 1200;

/**
 * 军团聚合（全场景实体扫描）与指令姿态应用的节流间隔（毫秒）。
 * 战略刻 500ms、大地图位置刷新 250ms，200ms 聚合一次足够；累加器初值=间隔保证首帧必同步。
 */
const ARMY_SYNC_INTERVAL_MS = 200;

export class SceneArmyOrderFlow {
  /**
   * @param {Object} scene - 游戏场景
   * @param {Object} options
   * @param {Object} options.system - ArmyOrderSystem
   * @param {Object|null} [options.marchExecutor] - WorldMarchExecutor（无实体/有 route 的逻辑行军）
   * @param {Object|null} [options.encounterResolver] - EncounterResolver（4C）
   * @param {Object|null} [options.passTariffSystem] - PassTariffSystem（4C）
   * @param {Function|null} [options.applyBattleResult] - BattleResult → CityWarSystem 适配器
   * @param {Function|null} [options.onBattleOutcome] - 战胜/战败领域账端口（同步，返回 {ok:false} 由调用方记录）
   * @param {Function} [options.now] - 挂钟（重入补算与入档时间戳）
   */
  constructor(scene, {
    system = null,
    marchExecutor = null,
    encounterResolver = null,
    passTariffSystem = null,
    applyBattleResult = null,
    onBattleOutcome = null,
    onCaptives = null,
    onEscortDefeated = null,
    onBanditLairCleared = null,
    onBanditRaidResolved = null,
    onHeroCapture = null,
    onCityCaptured = null,
    now = null
  } = {}) {
    this.scene = scene;
    this.system = system;
    this.marchExecutor = marchExecutor || null;
    this.encounterResolver = encounterResolver || null;
    this.passTariffSystem = passTariffSystem || null;
    this.applyBattleResult = typeof applyBattleResult === 'function' ? applyBattleResult : null;
    this.onBattleOutcome = typeof onBattleOutcome === 'function' ? onBattleOutcome : null;
    this.onCaptives = typeof onCaptives === 'function' ? onCaptives : null;
    this.onEscortDefeated = typeof onEscortDefeated === 'function' ? onEscortDefeated : null;
    this.onBanditLairCleared = typeof onBanditLairCleared === 'function' ? onBanditLairCleared : null;
    this.onBanditRaidResolved = typeof onBanditRaidResolved === 'function' ? onBanditRaidResolved : null;
    this.onHeroCapture = typeof onHeroCapture === 'function' ? onHeroCapture : null;
    this.onCityCaptured = typeof onCityCaptured === 'function' ? onCityCaptured : null;
    this.now = typeof now === 'function' ? now : (() => Date.now());
    /** @type {Map<string, {armyId:string, point:{x:number,y:number}, done:boolean}>} 指令键 → 行军态 */
    this._marches = new Map();
    /** @type {Set<string>} 已下发姿态的指令键（防每帧重复 applyStanceToArmy） */
    this._appliedOrders = new Set();
    /** @type {Map<string,{x:number,y:number}>} 已挂接的临时营地虚拟节点（armyId → 位置） */
    this._campVirtualNodes = new Map();
    this._dirty = true;
    this._attached = false;
    this._restored = false;
    this._lastTickAt = null;
    this._tariffDay = null;
    /** 粮尽士气惩罚：上次结算的游戏日（日切检测） */
    this._supplyMoraleDay = null;
    /** 围城日切：上次推进的游戏日 */
    this._siegeDay = null;
    /** 军团聚合节流累加器（初值=间隔：首帧 update 必定同步） */
    this._syncAccumMs = ARMY_SYNC_INTERVAL_MS;
    /** 领域事件队列（脱离 unit.order 网关同步栈后统一做本地清理与应用事件广播） */
    this._domainEventQueue = [];
    /** 战术接管触发的取消：对应 order 键跳过原地 hold（避免下一帧把刚下的新姿态覆盖掉） */
    this._skipHaltOrderKeys = new Set();
    this._playerOrderSeq = 0;
  }

  /** 系统就绪后调用一次：注入执行器、接管行军抵达回调、恢复入档、注册帧更新。 */
  attach() {
    if (this._attached) return this;
    this._attached = true;
    this._installExecutors();
    this._wireMarchComplete();
    this._installEncounterDetector();
    this._restoreFromBlackboard();
    this.scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      // AFTER_SCENE 的 deltaTime 是秒（GameEngine: dt = clampedDeltaMs / 1000），
      // 战略刻 tick 吃毫秒；直接透传会让 500ms 刻度约 500 秒才走一格（实机形同不动）。
      deltaTime => this.update(Math.max(0, Number(deltaTime) || 0) * 1000),
      'armyOrder'
    );
    this.syncArmies();
    return this;
  }

  /** @param {number} deltaTime - 毫秒 */
  update(deltaTime = 0) {
    if (!this.system) return;
    // 全场景实体聚合与姿态应用按 200ms 节流（热路径零每帧扫描）；战略刻/行军/遭遇仍每帧推进。
    this._syncAccumMs += deltaTime;
    const syncDue = this._syncAccumMs >= ARMY_SYNC_INTERVAL_MS;
    if (syncDue) {
      this._syncAccumMs = 0;
      this.syncArmies();
    }
    this.system.tick(deltaTime);
    this._lastTickAt = this.now();
    this._advancePrisonerEscorts(deltaTime);
    if (syncDue) {
      this._applyOrderStances();
      this._reconcileMarchProjection();
    }
    this._processEncounters();
    this._resolvePendingAssaults();
    this._settleSiegesIfNeeded();
    this.scene.settleBanditLairs?.();
    this._settleTariffsIfNeeded();
    this._updateMarchFatigue();
    this._settleSupplyMoraleIfNeeded();
    this._flushDomainEvents();
    if (this._dirty) this._persist();
  }

  /** 领域层事件入队（O(1) push，供装配层 onEvent 调用；同帧 update 末尾统一消费）。 */
  enqueueDomainEvent(event, payload) {
    if (!event) return;
    this._domainEventQueue.push({ event: String(event), payload: payload || null });
  }

  /** 撤销/完成/失败后的表现层行军清理与应用事件发布（队列消费，避免网关重入）。 */
  _flushDomainEvents() {
    if (this._domainEventQueue.length === 0) return;
    const batch = this._domainEventQueue.splice(0, this._domainEventQueue.length);
    const publisher = this.scene.publishApplicationEvent;
    for (const { event, payload } of batch) {
      const unitId = payload?.unitId || payload?.armyId || null;
      if (event === 'unit.orderCancelled' && unitId) {
        const key = `${unitId}:${payload?.order?.issuedAt ?? ''}`;
        const skipHalt = this._skipHaltOrderKeys.has(key) || payload?.reason === 'replaced';
        if (this._skipHaltOrderKeys.has(key)) this._skipHaltOrderKeys.delete(key);
        this.stopOrderProjection(unitId, { haltOnCancel: !skipHalt });
      } else if ((event === 'unit.orderCompleted' || event === 'unit.orderFailed') && unitId) {
        this.stopOrderProjection(unitId, { haltOnCancel: false });
      }
      if (typeof publisher === 'function') {
        const appPayload = {
          ...(payload && typeof payload === 'object' ? payload : {}),
          unitId: unitId ? String(unitId) : null,
          orderType: payload?.orderType || payload?.order?.type || null
        };
        try {
          Promise.resolve(publisher.call(this.scene, event, appPayload)).catch(() => {});
        } catch { /* 外部应用事件发布失败不影响战略刻 */ }
      }
    }
  }

  /** 取消军团在场景内的表现层行军（_marches 与 marchMission）；可按需原地 hold 站定。 */
  stopOrderProjection(armyId, { haltOnCancel = false, keepScenarioMarch = true } = {}) {
    const id = String(armyId || '');
    if (!id) return { stopped: false };
    for (const [key, march] of this._marches) {
      if (march?.armyId === id || key.startsWith(`${id}:`)) this._marches.delete(key);
    }
    const armySystem = this._armySystem();
    const mission = armySystem?.marchMission;
    let stopped = false;
    if (mission
      && mission.done !== true
      && (!mission.armyId || mission.armyId === id)
      && (!keepScenarioMarch || mission.source !== 'scenario')) {
      armySystem.cancelMarch();
      stopped = true;
    }
    if (haltOnCancel && armySystem?.applyStanceToArmy) {
      armySystem.applyStanceToArmy(id, 'hold');
    }
    this._dirty = true;
    return { ok: true, stopped };
  }

  /** 200ms 节流兜底：清掉已不属于当前战略令的行军记录与悬挂战略 marchMission（平时零开销）。 */
  _reconcileMarchProjection() {
    const mission = this._armySystem()?.marchMission || null;
    if (this._marches.size === 0 && !mission) return;
    for (const [key, march] of this._marches) {
      const state = this.system?.getUnit?.(march?.armyId);
      if (!state?.order || (march.issuedAt != null && state.order.issuedAt !== march.issuedAt)) {
        this._marches.delete(key);
      }
    }
    if (mission && mission.source === 'strategicOrder' && mission.done !== true) {
      const state = this.system?.getUnit?.(mission.armyId || '');
      if (!state?.order) this._armySystem()?.cancelMarch?.();
    }
  }

  /**
   * 玩家现场战术接管：取消该军团当前战略令（unit.order.cancel 权威网关）并停掉非剧情场景行军，
   * 随后由调用方下发新战术命令；取消后的清理不会把新战术姿态覆盖为 hold。
   */
  takeoverByPlayerCommand(armyId = null, reason = 'playerTactical') {
    const id = String(armyId || this.scene.playerArmyId || '');
    if (!id) return { ok: false, code: 'noArmy' };
    const state = this.system?.getUnit?.(id) || null;
    const order = state?.order || null;
    let cancelledOrder = false;
    if (order) {
      const orderKey = `${id}:${order.issuedAt ?? ''}`;
      this._skipHaltOrderKeys.add(orderKey);
      const operationId = `player-takeover:${this.scene.currentSceneId || 'scene'}:${id}:${this.now()}:${++this._playerOrderSeq}`;
      const gateway = this.scene.sceneRuntime?.commandGateway;
      if (gateway?.execute) {
        const result = gateway.execute({
          intentType: 'unit.order.cancel',
          actorRef: this.scene.playerEntity?.id || 'player-tactical',
          operationId,
          payload: { unitId: id }
        });
        cancelledOrder = result?.ok === true;
      } else {
        cancelledOrder = this.system.cancelOrder({ unitId: id })?.ok === true;
      }
      if (!cancelledOrder) this._skipHaltOrderKeys.delete(orderKey);
    }
    this.stopOrderProjection(id, { haltOnCancel: false, keepScenarioMarch: true });
    return { ok: true, cancelledOrder, reason };
  }

  /**
   * 场景实体 → armyStates 聚合：按 squadMember.armyId 分组，
   * 位置取质心、roster 记录存活/阵亡实体 id（不覆盖既有指令与部署）。
   */
  syncArmies() {
    const scene = this.scene;
    const entities = scene.entityStore?.all || [];
    const groups = new Map();
    for (const entity of entities) {
      const member = entity?.getComponent?.('squadMember');
      const armyId = this._resolveArmyId(member?.armyId);
      if (!armyId) continue;
      let group = groups.get(armyId);
      if (!group) {
        group = { x: 0, y: 0, samples: 0, alive: [], dead: [], factionId: null, sceneId: null, hidden: 0 };
        groups.set(armyId, group);
      }
      const position = entity.getComponent?.('transform')?.position;
      const x = Number(position?.x);
      const y = Number(position?.y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        group.x += x;
        group.y += y;
        group.samples += 1;
      }
      if (entity.isDead === true || entity.isDying === true) group.dead.push(entity.id);
      else {
        group.alive.push(entity.id);
        // 伏兵探查口径（2026-12-10）：埋伏姿态成员不计入「可被探查兵力」，
        // 大地图浮层按隐匿数另行显示（真实战力不变——战斗中伏兵照常参战）。
        if (entity.getComponent?.('commandState')?.stance === 'ambush') group.hidden += 1;
      }
      if (group.factionId == null && entity.faction != null) group.factionId = String(entity.faction);
      if (group.sceneId == null && entity.sceneId != null) group.sceneId = String(entity.sceneId);
    }

    let changed = false;
    for (const [armyId, group] of groups) {
      // 实体 transform 已是世界坐标（放置层 _localX + _worldOffset 落位），与世界逻辑节点同域，
      // 质心直接写 armyStates；再加块偏移会重复叠加（S09 实测 16000+15360=31360）。
      const position = group.samples > 0
        ? { x: group.x / group.samples, y: group.y / group.samples }
        : null;
      const state = this.system.getUnit(armyId);
      if (!state) {
        const definition = scene.gameLoader?.getRegistry?.('armies')?.get?.(armyId) || null;
        const registered = this.system.registerUnit({
          id: armyId,
          kind: 'army',
          factionId: group.factionId,
          sceneId: group.sceneId || scene.currentSceneId || scene.sceneId || null,
          position: position || { x: 0, y: 0 },
          roster: { unitIds: group.alive, dead: group.dead },
          commanderHeroId: definition?.commander?.heroId || null,
          formationId: definition?.defaultFormationId || null
        });
        if (registered.ok) {
          const created = this.system.getUnit(armyId);
          if (created && group.hidden > 0) created.scouting = { hiddenCount: group.hidden };
          changed = true;
        }
        continue;
      }
      // 定义只负责首次注册；运行时被俘/招降/死亡清空的主将不得被每帧补回。
      if (state.commanderHeroId == null && state.commanderCleared !== true) {
        const definition = scene.gameLoader?.getRegistry?.('armies')?.get?.(armyId) || null;
        const definedCommander = definition?.commander?.heroId || definition?.commanderHeroId || null;
        if (definedCommander) state.commanderHeroId = String(definedCommander);
      }
      // 位置权威（spec §4.4）：行军执行中且 route 有效 → 逻辑层/执行器独占写 position；
      // 实体质心只更新 roster。samples===0 时保留原值，不再写 {0,0}（防行军被拉回原点）。
      if (!this._isRouteAuthoritative(state) && position) state.position = position;
      state.roster = { ...(state.roster || {}), unitIds: group.alive, dead: group.dead };
      // 伏兵隐匿数（运行态派生，随 roster 每帧重算）：无伏兵时清字段防残留
      state.scouting = group.hidden > 0 ? { hiddenCount: group.hidden } : null;
    }
    // 玩家军团总兵力含 reserve（后备不生成实体）：每帧只在数值变化时更新镜像，
    // 大地图遭遇/围城因此与军团面板使用同一兵力口径。
    const playerState = this.system.getUnit?.(this.scene.playerArmyId || '');
    const playerSquad = this._playerSquadFor(playerState);
    if (playerState && playerSquad) {
      const troops = playerSquad.getTroops();
      if (playerState.manpower !== troops) {
        playerState.manpower = troops;
        changed = true;
      }
      if (Number(playerState.roster?.count) !== troops) {
        playerState.roster = { ...(playerState.roster || {}), count: troops };
        changed = true;
      }
    }
    if (changed) this._dirty = true;
  }

  /** 行军执行中 + route 有效 → 位置与进度由执行器权威（表现层不得覆盖）。 */
  _isRouteAuthoritative(state) {
    return state?.order?.state === 'executing'
      && (
        (Array.isArray(state.route?.nodeIds) && state.route.nodeIds.length >= 2)
        || (state.route?.direct === true
          && Array.isArray(state.route?.points)
          && state.route.points.length >= 2)
      );
  }

  /** 标记待入档（命令层改动后调用；下一帧写 blackboard.armyStates）。 */
  requestPersist() {
    this._dirty = true;
  }

  // ─── 执行器 ──────────────────────────────────────────────

  _installExecutors() {
    if (!this.system) return;
    this.system.executors = {
      ...this.system.executors,
      march: context => this._executeMarch(context),
      defend: () => ({ status: 'executing', progress: 1 }),
      transport: context => this._executeTransport(context),
      camp: context => this._executeCamp(context)
    };
  }

  /**
   * 行军执行器：有实体 → 委托 ArmyCommandSystem.startMarch（既有行军循环，
   * 抵达经 onMarchComplete 回填）；无实体（大地图/离场军团）→ 领域纯数据位移。
   */
  _executeMarch({ state, order, stepMs }) {
    if (state && this.scene.prisonerSystem?.getMarchSpeedMultiplier) {
      state.prisonerSpeedMultiplier = this.scene.prisonerSystem.getMarchSpeedMultiplier(state.id);
    }
    const hasRoute = this._isRouteAuthoritative(state);
    const point = this.system.resolveOrderPoint(order.target);
    // 目标点已是世界坐标，表现层实体同域，无需再做块偏移换算。
    // 有逻辑路线时目标点可缺省（终点由 route 末端节点给出）；无路线才要求可解析坐标。
    if (!point && !hasRoute) return { status: 'failed', code: 'targetUnresolved' };
    const armySystem = this._armySystem();
    const units = this._armyEntities(state.id);

    // 表现层：在场实体照旧走 ArmyCommandSystem 行军（仅启动一次；抵达回调只清视觉态）。
    // 有 route 时即使启动失败也不终止指令——逻辑行军的权威在 WorldMarchExecutor。
    if (point && units.length > 0 && armySystem?.startMarch) {
      const key = `${state.id}:${order.issuedAt}`;
      if (!this._marches.has(key)) {
        const started = armySystem.startMarch({
          armyId: state.id,
          waypoints: [point],
          source: 'strategicOrder'
        });
        if (started?.ok === true) {
          this._marches.set(key, { armyId: state.id, point, done: false, issuedAt: order.issuedAt });
        }
        else if (!hasRoute) return { status: 'failed', code: started?.code || 'marchUnavailable' };
      }
    }

    // 逻辑层：有 route → 执行器权威推进（syncArmies 不再用实体质心覆盖 position）。
    if (hasRoute && this.marchExecutor) {
      return this.marchExecutor.execute({ state, order, stepMs });
    }

    if (units.length === 0 || !armySystem?.startMarch) {
      return this.system.advanceMarch({ state, order, stepMs });
    }

    const key = `${state.id}:${order.issuedAt}`;
    const march = this._marches.get(key);
    if (march?.done) {
      this._marches.delete(key);
      return { status: 'completed', position: point, progress: 1 };
    }
    return { status: 'executing', progress: 0 };
  }

  /** 运输执行器：押运队装车 → 出发（载具生成/落点校验已在 ConvoySystem 内闭合）。 */
  _executeTransport({ state, order }) {
    const scene = this.scene;
    const convoySystem = scene.convoySystem;
    const target = order.target && typeof order.target === 'object' ? order.target : {};
    const convoyId = target.convoyId || target.id || null;
    // 营地资源运输接入：无 convoyId 但给出目标营地时，走营地账本手动单趟运输（扣运费）。
    if (!convoyId && (target.campId || target.targetCampId)) {
      const foundation = scene.s02ArmyRescueCoordinator?.campFoundation || scene.campFoundation || null;
      if (!foundation?.requestCampManualTransport) return { status: 'failed', code: 'transportUnavailable' };
      const result = foundation.requestCampManualTransport({
        sourceCampId: target.sourceCampId || null,
        targetCampId: target.campId || target.targetCampId,
        entries: target.entries || null
      });
      if (result?.ok !== true) return { status: 'failed', code: result?.code || 'campTransportFailed' };
      return { status: 'completed', progress: 1, campTransport: result };
    }
    if (!convoySystem) return { status: 'failed', code: 'transportUnavailable' };
    if (!convoyId) return { status: 'failed', code: 'transportTargetRequired' };
    const operationBase = `${state.id}:${order.issuedAt}`;
    const loaded = convoySystem.load({
      convoyId,
      orderId: target.orderId || null,
      operationId: `${operationBase}:load`
    });
    if (loaded?.ok !== true) return { status: 'failed', code: loaded?.code || 'loadFailed' };
    const dispatched = convoySystem.dispatch({
      convoyId,
      operationId: `${operationBase}:dispatch`
    });
    if (dispatched?.ok !== true) return { status: 'failed', code: dispatched?.code || 'dispatchFailed' };
    return { status: 'completed', progress: 1 };
  }

  /** 扎营执行器：委托既有建造命令（建造完成/扎营 buff 由 construction 链另行结算）。 */
  _executeCamp({ state, order }) {
    const armySystem = this._armySystem();
    if (!armySystem?.startConstruction) return { status: 'failed', code: 'campUnavailable' };
    const point = this.system.resolveOrderPoint(order.target) || { ...state.position };
    const started = armySystem.startConstruction('camp', point, this._armyEntities(state.id));
    if (started?.ok !== true) return { status: 'failed', code: started?.code || 'campUnavailable' };
    // 军令本刻即完成（state.order 会被清空），虚拟营地必须在执行成功时落地并记住
    this._upsertCampVirtualNode(state, point);
    return { status: 'completed', progress: 1 };
  }

  /** 指令首次推进时按 ArmyCommandCatalog.orderStance 下发对应场景姿态。 */
  _applyOrderStances() {
    const armySystem = this._armySystem();
    // 军团已被移除/解散 → 清理其临时营地虚拟节点（Map 迭代中删除当前项安全，避免展开拷贝）
    for (const armyId of this._campVirtualNodes.keys()) {
      if (this.system.getUnit?.(armyId)) continue;
      this._routeLayer()?.removeVirtualNode?.(`camp.${armyId}`);
      this._campVirtualNodes.delete(armyId);
    }
    // 直接迭代内部 states.values()，避免 listUnits() 每次拷贝数组
    const states = this.system.states?.values?.();
    const units = states || this.system.listUnits?.() || [];
    for (const state of units) {
      const order = state.order;
      this._syncCampVirtualNode(state);
      if (!order) continue;
      if (!armySystem?.applyStanceToArmy) continue;
      const key = `${state.id}:${order.issuedAt}:${order.type}`;
      if (this._appliedOrders.has(key)) continue;
      this._appliedOrders.add(key);
      const stanceKey = getArmyOrderStance(order.type);
      if (stanceKey) armySystem.applyStanceToArmy(state.id, stanceKey);
      this._dirty = true;
    }
  }

  /**
   * 临时扎营：在 WorldRouteLayer 动态挂一个虚拟营地节点并自动连最近逻辑节点；
   * 扎营落成后保留，改其他军令或军团消失后移除。不写回 game.project.json。
   */
  _syncCampVirtualNode(state) {
    const layer = this._routeLayer();
    if (!layer || typeof layer.upsertVirtualNode !== 'function') return;
    const campId = `camp.${state.id}`;
    const order = state.order;
    if (order && order.type !== 'camp') {
      if (this._campVirtualNodes.has(state.id) || layer.getNode?.(campId)) {
        if (typeof layer.removeVirtualNode === 'function') layer.removeVirtualNode(campId);
        this._campVirtualNodes.delete(state.id);
      }
      return;
    }
    if (order?.type === 'camp') {
      const point = this.system.resolveOrderPoint(order.target) || state.position;
      this._upsertCampVirtualNode(state, point);
    }
  }

  _upsertCampVirtualNode(state, point) {
    const layer = this._routeLayer();
    if (!layer || typeof layer.upsertVirtualNode !== 'function') return;
    if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) return;
    const campId = `camp.${state.id}`;
    const position = { x: Number(point.x), y: Number(point.y) };
    const tracked = this._campVirtualNodes.get(state.id);
    if (tracked && tracked.x === position.x && tracked.y === position.y && layer.getNode?.(campId)) return;
    layer.upsertVirtualNode({
      id: campId,
      kind: 'camp',
      name: `${state.id}临时营地`,
      position,
      ownerFactionId: state.factionId ?? null
    });
    this._campVirtualNodes.set(state.id, position);
  }

  // ─── 接线与入档 ───────────────────────────────────────────

  _wireMarchComplete() {
    const armySystem = this._armySystem();
    if (!armySystem) return;
    const previous = armySystem.onMarchComplete;
    armySystem.onMarchComplete = payload => {
      const armyId = payload?.armyId;
      for (const march of this._marches.values()) {
        if (armyId && march.armyId !== armyId) continue;
        march.done = true;
      }
      if (typeof previous === 'function') previous(payload);
    };
  }

  _armySystem() {
    return this.scene.armyCommandFlow?.system || null;
  }

  /**
   * 士兵归属军团 id：玩家军模板（armies 定义 owner 缺省或 'player'）归并到军团 id
   * （与 SceneArmyCommandFlow.syncUnits 的改写同口径；此处先行归并，避免实体改写前
   * 的一帧在 armyStates 留下模板 id 的幽灵军团）。非玩家军原样返回。
   */
  _resolveArmyId(armyId) {
    const legionId = this.scene.playerArmyId || '';
    if (!armyId || !legionId || armyId === legionId) return armyId || '';
    const owner = this.scene.gameLoader?.registries?.armies?.get?.(armyId)?.owner;
    return owner == null || owner === 'player' ? legionId : armyId;
  }

  /** 军团实体：squadMember.armyId 命中（一张名册：玩家士兵统一军团 id，无原编制双匹配）。 */
  _armyEntities(armyId) {
    const entities = this.scene.entityStore?.all || [];
    return entities.filter(entity => {
      const member = entity?.getComponent?.('squadMember');
      if (!member || this._resolveArmyId(member.armyId) !== armyId) return false;
      return entity.isDead !== true && entity.isDying !== true;
    });
  }

  // ─── 遭遇四选（4C）───────────────────────────────────────

  _installEncounterDetector() {
    if (!this.system || !this.encounterResolver) return;
    this.system.encounterDetector = (state, order) => this._detectEncounter(state, order);
  }

  _detectEncounter(state, order) {
    const layer = this._routeLayer();
    if (!layer) return null;
    return this.encounterResolver.detect({
      state,
      order,
      layer,
      units: this.system.listUnits(),
      day: this._day()
    });
  }

  /** 当前待决遭遇（最早创建的一条；供大地图确认框读取）。 */
  getPendingEncounter() {
    const pending = this._pendingEncounters();
    if (pending.length === 0) return null;
    const state = pending[0].state;
    const encounter = pending[0].encounter;
    const expiresAt = Number(encounter.expiresAt) || 0;
    return {
      ...encounter,
      unitId: state.id,
      expiresAt,
      remainingMs: expiresAt > 0 ? Math.max(0, expiresAt - this.now()) : 0,
      available: encounter.available || { ambush: false, detour: false, fight: true, retreat: true }
    };
  }

  /**
   * 四选确认（幂等）：选完才结算；写 armyStates 的唯一入口。
   * @param {Object} input - { unitId, encounterId?, choice, reason? }
   */
  decideEncounter({ unitId = null, encounterId = null, choice = 'fight', reason = 'player' } = {}) {
    if (!this.encounterResolver) return { ok: false, code: 'encounterUnavailable' };
    const state = this.system?.getUnit?.(unitId);
    if (!state?.order?.pendingEncounter) return { ok: false, code: 'noPendingEncounter' };
    const encounter = state.order.pendingEncounter;
    // 攻城/关隘常规不走四选（2026-12-03 围城制）：按 autoPolicy 兜底撤退，正常路径开围城；
    // 强攻（assault）遭遇允许 fight 单回合结算（模块 15）
    if (encounter.kind === 'city' || encounter.kind === 'pass') {
      const assaultFight = choice === 'fight' && encounter.assault === true;
      if (choice !== 'retreat' && !assaultFight) return { ok: false, code: 'siegeNotEncounter', kind: encounter.kind };
    }
    if (encounterId && String(encounterId) !== String(encounter.id)) {
      return { ok: false, code: 'staleEncounter' };
    }
    const outcome = this.encounterResolver.resolve({
      encounter,
      choice,
      layer: this._routeLayer(),
      state,
      units: this.system.listUnits(),
      day: this._day(),
      // 模块 17：强攻/野外遭遇最多 30 回合，未分胜负判平局；围城走日切状态机
      multiRound: choice === 'fight' && (encounter.kind === 'field' || encounter.assault === true),
      maxRounds: MAX_STRATEGIC_ROUNDS
    });
    if (!outcome.ok) return outcome;
    this._applyEncounterOutcome(state, encounter, { ...outcome, reason });
    return { ok: true, choice, outcome };
  }

  _applyEncounterOutcome(state, encounter, outcome) {
    const order = state?.order;
    if (!order) return;
    order.pendingEncounter = null;
    order.encounterResolvedAt = this.now();

    if (Number.isFinite(Number(outcome.moraleDelta)) && Number(outcome.moraleDelta) !== 0) {
      state.morale = Math.min(100, Math.max(0, Number(state.morale ?? 0) + Number(outcome.moraleDelta)));
    }
    // 冷却：撤退/战败按配置；其余选择给 2 刻防重复弹窗（同一节点/边结算后不立刻再触发）；
    // 绕道按 resolver 给的「只压这一支敌军 + 走出感应圈即解除」
    const cooldown = outcome.cooldown
      || { edgeId: encounter.edgeId, nodeId: encounter.nodeId, remainingTicks: 2 };
    if (cooldown && (cooldown.edgeId || cooldown.nodeId || cooldown.unitId)) {
      const rawRadius = Number(cooldown.releaseRadius);
      state.encounterCooldown = {
        edgeId: cooldown.edgeId ? String(cooldown.edgeId) : null,
        nodeId: cooldown.nodeId ? String(cooldown.nodeId) : null,
        unitId: cooldown.unitId != null ? String(cooldown.unitId) : null,
        releaseRadius: Number.isFinite(rawRadius) ? Math.max(0, rawRadius) : null,
        remainingTicks: Math.max(1, Math.floor(Number(cooldown.remainingTicks) || 1))
      };
    }
    if (outcome.battle) {
      this._applyCasualties(state, outcome.battle.casualties?.attacker);
      if (encounter.defenderUnitId) {
        const defender = this.system.getUnit(encounter.defenderUnitId);
        if (defender) this._applyCasualties(defender, outcome.battle.casualties?.defender);
      }
      this._recordFieldBattleReport(state, encounter, outcome);
      this._settleStrategicBattleOutcome(state, encounter, outcome);
      // P3 押送队被击败：攻方获胜即视为押送队溃散，按原属阵营决定救回或四散。
      if (outcome.battle.winner === 'attacker' && encounter.defenderUnitId) {
        const defender = this.system.getUnit(encounter.defenderUnitId);
        if (defender?.prisonerEscort === true) {
          this.onEscortDefeated?.({
            escortId: defender.id,
            winnerArmyId: state.id,
            winnerFactionId: state.factionId,
            day: this._day()
          });
        }
      }
      // D5/D6：只有攻方胜才产生普通/武将俘虏；守方胜只给败方攻方记战败，
      // 并允许其主将战死/逃脱，禁止被俘。每个 encounter 只走这一个统一出口。
      const winnerIsAttacker = outcome.battle.winner === 'attacker';
      const winnerUnitId = winnerIsAttacker ? state.id : encounter.defenderUnitId;
      const loserUnitId = winnerIsAttacker ? encounter.defenderUnitId : state.id;
      const winnerFactionId = winnerIsAttacker ? state.factionId : encounter.defenderFactionId;
      const loserFactionId = winnerIsAttacker ? encounter.defenderFactionId : state.factionId;
      if (loserUnitId && this.onHeroCapture) {
        this.onHeroCapture({
          battleId: `encounter.${encounter.id}`,
          resultId: outcome.battleResult?.resultId || `encounter.${encounter.id}`,
          winnerArmyId: winnerUnitId,
          winnerFactionId: winnerFactionId != null ? String(winnerFactionId) : null,
          loserArmyId: loserUnitId,
          loserFactionId: loserFactionId != null ? String(loserFactionId) : null,
          allowCapture: winnerIsAttacker,
          outcome: 'defeat',
          day: this._day()
        });
      }
      // 盗匪长期账必须在武将结局结算之后再解散守军，否则首领会查不到主将。
      const defender = encounter.defenderUnitId
        ? this.system.getUnit(encounter.defenderUnitId)
        : null;
      if (winnerIsAttacker && state?.banditRaid === true) {
        this.onBanditRaidResolved?.({
          raidId: state.id, lairId: state.banditLairId || null,
          winnerArmyId: state.id, loserArmyId: encounter.defenderUnitId || null,
          winnerFactionId: state.factionId || null,
          loserFactionId: encounter.defenderFactionId || null,
          outcome: 'succeeded', day: this._day()
        });
      } else if (defender?.banditRaid === true) {
        this.onBanditRaidResolved?.({
          raidId: defender.id, lairId: defender.banditLairId || null,
          winnerArmyId: winnerUnitId, loserArmyId: defender.id,
          winnerFactionId, loserFactionId,
          outcome: 'defeated', day: this._day()
        });
      }
      if (winnerIsAttacker && (encounter.kind === 'banditLair' || defender?.kind === 'banditLair')) {
        this.onBanditLairCleared?.({
          lairId: defender?.banditLairId || encounter.nodeId || defender?.id || null,
          armyId: state.id, winnerFactionId, day: this._day(), battle: outcome.battle
        });
      }
    }
    if (outcome.routeRequest) {
      this._applyRouteRequest(state, outcome.routeRequest);
    }
    if (outcome.captured) {
      this._applyCapture(state, encounter, outcome.captured);
    }
    if (outcome.battleResult && this.applyBattleResult) {
      try {
        this.applyBattleResult(outcome.battleResult);
      } catch (error) {
        this._emit('unit.battleResultFailed', {
          unitId: state.id,
          message: error?.message || String(error)
        });
      }
    }
    this._emit('unit.encounterResolved', {
      unitId: state.id,
      encounter: {
        id: encounter.id,
        kind: encounter.kind,
        nodeId: encounter.nodeId,
        edgeId: encounter.edgeId,
        defenderUnitId: encounter.defenderUnitId
      },
      choice: outcome.choice,
      reason: outcome.reason || 'player',
      battle: outcome.battle ? { ...outcome.battle } : null,
      strategicTicksSpent: outcome.strategicTicksSpent
    });
    this.requestPersist();
  }

  /**
   * 战略遭遇的战胜俘获账（M3 §3.3）。当前战略军是进攻方；玩家败北仍走既有
   * 撤退/战败链，不在此虚构战胜。敌方战损 = 守方 casualties，政治由端口读取。
   * 同 battleId 由 BattleSettlementService 的 events.victory 幂等。
   */
  _settleStrategicBattleOutcome(state, encounter, outcome) {
    if (!outcome?.battle) return null;
    // 30 回合打平（模块 17）：双方各按损耗收兵，不判胜负、不发俘虏、不触发 defeat 账
    if (outcome.battle.winner === 'draw' || outcome.battle.draw === true) {
      return { ok: true, skipped: true, code: 'battleDraw' };
    }
    // 每支军团各自携带俘虏：玩家军与 AI 军都按自己的 armyId 入账；
    // 只有本场景玩家直属军团的战果走 onBattleOutcome（胜负/逃亡两本账）。
    const playerArmyId = this.scene.playerArmyId || '';
    const resolvedArmyId = this._resolveArmyId(state?.id);
    const isPlayerArmy = state?.control === 'player'
      || (playerArmyId && resolvedArmyId === playerArmyId);
    const defenderState = encounter?.defenderUnitId
      ? this.system?.getUnit?.(encounter.defenderUnitId)
      : null;
    const defenderResolvedId = this._resolveArmyId(defenderState?.id);
    const isPlayerDefender = defenderState?.control === 'player'
      || (playerArmyId && defenderResolvedId === playerArmyId);
    const battleId = encounter?.id != null ? `encounter.${encounter.id}` : null;
    if (!battleId) return null;
    const resultId = outcome.battleResult?.resultId || battleId;
    const attackerWon = outcome.battle.winner === 'attacker';
    const playerWinner = attackerWon
      ? (isPlayerArmy ? state : null)
      : (isPlayerDefender ? defenderState : null);
    const playerLoser = attackerWon
      ? (isPlayerDefender ? defenderState : null)
      : (isPlayerArmy ? state : null);
    if (attackerWon && this.onCaptives) {
      try {
        const captured = this.onCaptives({
          winnerArmyId: state?.id || null,
          loserArmyId: encounter.defenderUnitId || null,
          loserFactionId: encounter.defenderFactionId || null,
          battleId, resultId,
          enemyLosses: outcome.battle.casualties?.defender || 0,
          day: this._day(), battle: outcome.battle
        });
        if (captured?.ok === false) {
          this._emit('unit.battleOutcomeFailed', {
            unitId: state?.id || null, battleId, code: captured.code || 'captiveAdmitRejected'
          });
          return captured;
        }
      } catch (error) {
        this._emit('unit.battleOutcomeFailed', {
          unitId: state?.id || null, battleId, message: error?.message || String(error)
        });
        return { ok: false, code: 'captiveSettlementFailed', message: error?.message || String(error) };
      }
    }
    if (playerLoser && this.onBattleOutcome) {
      try {
        const result = this.onBattleOutcome({
          outcome: 'defeat',
          event: 'defeat',
          battleId, resultId,
          army: playerLoser,
          armyId: playerLoser.id || null,
          initialManpower: playerLoser.initialManpower ?? null,
          troopsAlreadyApplied: true,
          appliedTroopLosses: attackerWon
            ? (outcome.battle.casualties?.defender || 0)
            : (outcome.battle.casualties?.attacker || 0),
          day: this._day(),
          battle: outcome.battle
        });
        this.scene.commitArmyStateToFoodLedger?.(playerLoser.id);
        this.scene.syncFoodLedgerArmies?.();
        if (result?.ok === false) this._reportBattleOutcomeFailure(playerLoser, battleId, result);
        return result;
      } catch (error) {
        this._reportBattleOutcomeFailure(playerLoser, battleId, null, error);
        return null;
      }
    }
    if (!playerWinner || !this.onBattleOutcome) {
      return { ok: true, skipped: true, code: 'playerArmyAbsent' };
    }
    try {
      const result = this.onBattleOutcome({
        outcome: 'victory',
        battleId,
        resultId,
        army: playerWinner,
        armyId: playerWinner.id || null,
        enemyLosses: attackerWon
          ? (outcome.battle.casualties?.defender || 0)
          : 0,
        captivesSettled: true,
        day: this._day(),
        battle: outcome.battle
      });
      this.scene.commitArmyStateToFoodLedger?.(playerWinner.id);
      this.scene.syncFoodLedgerArmies?.();
      if (result?.ok === false) this._reportBattleOutcomeFailure(playerWinner, battleId, result);
      return result;
    } catch (error) {
      this._reportBattleOutcomeFailure(playerWinner, battleId, null, error);
      return null;
    }
  }

  _reportBattleOutcomeFailure(state, battleId, result = null, error = null) {
    this._emit('unit.battleOutcomeFailed', {
      unitId: state?.id || null,
      battleId,
      code: result?.code || null,
      message: error?.message || result?.message || null
    });
  }

  /**
   * 战略减员统一入口（P0 兵力口径）：
   * 1) 后勤/战略总兵力 manpower 扣减；2) 玩家直属军团同步扣 reserve/名册实体；
   * 3) 无实体名册的 AI/守军同步 roster.count，防止旧推导把阵亡算回战力。
   * 将领与当前操控者受保护，不从战略名册删除（武将被俘/阵亡由独立战俘链处理）。
   */
  _applyCasualties(state, rawCount) {
    const count = Math.max(0, Math.floor(Number(rawCount) || 0));
    if (count === 0 || !state) return { applied: 0, manpower: state?.manpower ?? null };

    // 玩家直属军团：reserve/名册是战术事实源，扣完后把总兵力投影到 manpower。
    const squad = this._playerSquadFor(state);
    if (squad) {
      const result = squad.applyStrategicLosses(count, {
        protectedIds: this._protectedSoldierIds()
      });
      for (const entityId of result.unitIds) this._removeStrategicSoldier(entityId);
      if (result.unitIds.length > 0) {
        const roster = state.roster && typeof state.roster === 'object' ? state.roster : {};
        state.roster = {
          ...roster,
          dead: [...(Array.isArray(roster.dead) ? roster.dead : []), ...result.unitIds]
        };
      }
      this.scene.companionSquadFlow?.requestPersist?.();
      this._syncPlayerRosterProjection(state);
      state.manpower = squad.getTroops();
      return { applied: result.applied, unapplied: result.unapplied, manpower: state.manpower };
    }

    // AI/守军：manpower 为战略总兵力；没有该字段的旧档继续只扣 roster。
    const before = Math.max(0, Math.floor(Number(state.manpower) || 0));
    const hasManpower = state.manpower != null && Number.isFinite(Number(state.manpower));
    const appliedManpower = hasManpower ? Math.min(before, count) : 0;
    if (hasManpower) state.manpower = before - appliedManpower;

    const roster = state.roster && typeof state.roster === 'object' ? state.roster : {};
    let rosterApplied = 0;
    if (hasManpower) {
      // 总兵力已扣减；这里只移除等量的场景实体作为视觉投影，不能再次扣数量。
      if (Array.isArray(roster.unitIds)) {
        const removable = roster.unitIds.filter(id => !this._isProtectedSoldier(id));
        const removed = removable.slice(Math.max(0, removable.length - appliedManpower));
        if (removed.length > 0) {
          const removedSet = new Set(removed);
          state.roster = {
            ...roster,
            unitIds: roster.unitIds.filter(id => !removedSet.has(id)),
            dead: [...(Array.isArray(roster.dead) ? roster.dead : []), ...removed],
            count: state.manpower
          };
          for (const entityId of removed) this._removeStrategicSoldier(entityId);
        } else if (Number.isFinite(Number(roster.count))) {
          state.roster = { ...roster, count: state.manpower };
        }
      } else {
        state.roster = { ...roster, count: state.manpower };
      }
      rosterApplied = appliedManpower;
    } else if (Array.isArray(roster.unitIds)) {
      const removable = roster.unitIds.filter(id => !this._isProtectedSoldier(id));
      const removed = removable.slice(Math.max(0, removable.length - count));
      if (removed.length > 0) {
        const removedSet = new Set(removed);
        state.roster = {
          ...roster,
          unitIds: roster.unitIds.filter(id => !removedSet.has(id)),
          dead: [...(Array.isArray(roster.dead) ? roster.dead : []), ...removed]
        };
        for (const entityId of removed) this._removeStrategicSoldier(entityId);
        rosterApplied = removed.length;
      }
    } else if (Number(roster.count) > 0) {
      rosterApplied = Math.min(Math.max(0, Number(roster.count)), count);
      state.roster = { ...roster, count: Math.max(0, Number(roster.count) - rosterApplied) };
    }
    return {
      applied: hasManpower ? appliedManpower : rosterApplied,
      unapplied: Math.max(0, count - (hasManpower ? appliedManpower : rosterApplied)),
      manpower: state.manpower
    };
  }

  /**
   * 战略增员统一入口（招降/散兵归队/征兵）：玩家军团进 reserve（后续补位上场），
   * AI/守军增加 manpower 与 roster.count；领兵上限由调用方按 getCommandCap 校验。
   * @returns {{ok:boolean, added?:number, code?:string, manpower?:number}}
   */
  reinforceArmy(armyId, count = 1, { reason = 'reinforcement' } = {}) {
    const state = this.system?.getUnit?.(String(armyId || '')) || null;
    const amount = Math.max(0, Math.floor(Number(count) || 0));
    if (!state || amount === 0) return { ok: false, code: state ? 'invalidCount' : 'unknownArmy' };
    const squad = this._playerSquadFor(state);
    if (squad) {
      const cap = squad.getCommandCap();
      const room = Math.max(0, cap - squad.getTroops());
      // 旧「战斗俘虏立即转化」路径尚未切换为独立俘虏池（P1 删除）：保留其可超过
      // 领兵上限的既有行为，并在结果中显式返回 overCap；招降/征兵等常规增员严格受上限约束。
      const legacyCaptiveConversion = reason === 'captives' || reason === 'fieldCaptives';
      const added = legacyCaptiveConversion ? amount : Math.min(room, amount);
      if (added <= 0) return { ok: false, code: 'legionFull', manpower: squad.getTroops(), cap };
      squad.addReserve(added);
      this.scene.companionSquadFlow?.requestPersist?.();
      this._syncPlayerRosterProjection(state);
      state.manpower = squad.getTroops();
      const ledger = this.scene.foodLedgerSystem;
      ledger?.registerArmy?.({
        id: state.id,
        manpower: state.manpower,
        roster: this._playerRosterForLedger(state, state.manpower)
      });
      this.scene.syncFoodLedgerArmies?.();
      this._emit?.('army.reinforced', { armyId: state.id, added, reason, manpower: state.manpower });
      return {
        ok: true,
        added,
        manpower: state.manpower,
        overCap: state.manpower > cap,
        cap
      };
    }
    const before = Math.max(0, Math.floor(Number(state.manpower) || 0));
    state.manpower = before + amount;
    const roster = state.roster && typeof state.roster === 'object' ? state.roster : {};
    if (Array.isArray(roster.unitIds)) {
      state.roster = { ...roster, count: state.manpower };
    } else {
      state.roster = { ...roster, count: Math.max(0, Number(roster.count) || 0) + amount };
    }
    const ledger = this.scene.foodLedgerSystem;
    ledger?.registerArmy?.({ id: state.id, manpower: state.manpower, roster: state.roster });
    this.scene.syncFoodLedgerArmies?.();
    this.requestPersist();
    this._emit?.('army.reinforced', { armyId: state.id, added: amount, reason, manpower: state.manpower });
    return { ok: true, added: amount, manpower: state.manpower };
  }

  /**
   * 从军团抽调护卫（押送队护卫，不是阵亡）：玩家军团从 reserve 先扣，AI 军团扣 manpower。
   * 与 `_applyCasualties` 不同：不写入 roster.dead，也不触发俘虏/战果链。
   */
  withdrawSoldiers(armyId, count = 0, { reason = 'escortGuards' } = {}) {
    const state = this.system?.getUnit?.(String(armyId || '')) || null;
    const amount = Math.max(0, Math.floor(Number(count) || 0));
    if (!state || amount <= 0) return { ok: false, code: state ? 'invalidCount' : 'unknownArmy' };
    const squad = this._playerSquadFor(state);
    if (squad) {
      const result = squad.applyStrategicLosses(amount, { protectedIds: this._protectedSoldierIds() });
      for (const entityId of result.unitIds) this._removeStrategicSoldier(entityId);
      this.scene.companionSquadFlow?.requestPersist?.();
      this._syncPlayerRosterProjection(state);
      state.manpower = squad.getTroops();
      const ledger = this.scene.foodLedgerSystem;
      ledger?.registerArmy?.({
        id: state.id,
        manpower: state.manpower,
        roster: this._playerRosterForLedger(state, state.manpower)
      });
      this.scene.syncFoodLedgerArmies?.();
      return { ok: true, applied: result.applied, unapplied: result.unapplied, reason };
    }
    const before = Math.max(0, Math.floor(Number(state.manpower) || 0));
    const hasManpower = state.manpower != null && Number.isFinite(Number(state.manpower));
    const applied = hasManpower ? Math.min(before, amount) : 0;
    if (hasManpower) {
      state.manpower = before - applied;
      const roster = state.roster && typeof state.roster === 'object' ? state.roster : {};
      state.roster = { ...roster, count: state.manpower };
      this.scene.foodLedgerSystem?.registerArmy?.({ id: state.id, manpower: state.manpower, roster: state.roster });
      this.scene.syncFoodLedgerArmies?.();
    }
    return { ok: true, applied, unapplied: amount - applied, reason };
  }

  /**
   * 玩家军团后勤名册构成（模块 15 · M15-6）：按实体 unitClass 统计骑兵数，
   * 其余（含后备）计步兵；供 FoodLedgerSystem 日耗按骑兵 2.4 倍计。
   */
  _playerRosterForLedger(state, totalTroops) {
    const total = Math.max(0, Math.floor(Number(totalTroops) || 0));
    if (!state || total <= 0) return { soldier: total };
    const armySystem = this._armySystem();
    let cavalry = 0;
    for (const entity of this._armyEntities(state.id)) {
      if (armySystem?.isCavalryUnit?.(entity) === true) cavalry += 1;
    }
    cavalry = Math.min(cavalry, total);
    const melee = Math.max(0, total - cavalry);
    return cavalry > 0 ? { soldier: melee, cavalry } : { soldier: total };
  }

  /** 训练骑兵完成后立即同步玩家军团后勤名册（粮耗按骑兵计）。 */
  syncPlayerRosterComposition() {
    const state = this.system?.getUnit?.(this.scene.playerArmyId || '');
    const squad = state ? this._playerSquadFor(state) : null;
    if (!state || !squad) return false;
    const total = Math.max(0, Math.floor(squad.getTroops()));
    state.manpower = total;
    const ledger = this.scene.foodLedgerSystem;
    ledger?.registerArmy?.({ id: state.id, manpower: total, roster: this._playerRosterForLedger(state, total) });
    this.scene.syncFoodLedgerArmies?.();
    return true;
  }

  /**
   * P3 押送队大地图移动：沿路网最短路推进到目的地城市节点，抵达后入狱。
   * 无路网坐标时按游戏日兜底（跨过一日的下一次推进即到达）。
   */
  _advancePrisonerEscorts(deltaTime = 0) {
    const prisonerSystem = this.scene.prisonerSystem;
    const escorts = prisonerSystem?.listEscorts?.() || [];
    if (escorts.length === 0) return;
    const layer = this._routeLayer();
    const day = this._day();
    const cfg = prisonerSystem.config?.escort || {};
    const speed = Math.max(1, Number(cfg.speed) || 70);
    const arrivalRadius = Math.max(1, Number(cfg.arrivalRadius) || 24);
    const step = (speed * Math.max(0, Number(deltaTime) || 0)) / 1000;
    for (const escort of escorts) {
      if (escort.status !== 'marching') continue;
      const destinationNodeId = this._resolveEscortDestinationNodeId(layer, escort.destinationCityId);
      const target = destinationNodeId ? layer?.getNode?.(destinationNodeId)?.position || null : null;
      const targetX = Number(target?.x);
      const targetY = Number(target?.y);
      if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) {
        // D18：押送目的地必须有路网节点（出发时已硬校验）；运行期解析不到时
        // 原地待命，不做跨日到达或直线穿地形兜底。
        this._logEscortStall(escort, 'escortRouteNodeMissing');
        continue;
      }
      const pos = escort.position || { x: targetX, y: targetY };
      const posX = Number(pos.x);
      const posY = Number(pos.y);
      const distanceToTarget = Math.hypot(targetX - posX, targetY - posY);
      if (distanceToTarget <= arrivalRadius || distanceToTarget <= step) {
        const moved = prisonerSystem.moveEscort(escort.escortId, {
          position: { x: targetX, y: targetY },
          arrived: true,
          day
        });
        const state = this.system.getUnit?.(escort.escortId);
        if (state) state.position = { x: targetX, y: targetY };
        if (moved) {
          this.scene.syncWarLogisticsState?.();
          this.requestPersist();
        }
        continue;
      }
      if (step <= 0) continue;
      // D18：押送队只沿路网最短路逐路点推进，避免直线穿地形/跨水；
      // 解析不到路点（不在任何节点附近/无可达路径）时原地待命。
      const waypoint = this._resolveEscortWaypoint(layer, destinationNodeId, posX, posY);
      if (!waypoint) {
        this._logEscortStall(escort, 'escortRoutePathMissing');
        continue;
      }
      const goalX = waypoint.x;
      const goalY = waypoint.y;
      const dx = goalX - posX;
      const dy = goalY - posY;
      const distance = Math.hypot(dx, dy);
      if (distance <= 0) continue;
      const ratio = Math.min(1, step / distance);
      const next = { x: posX + dx * ratio, y: posY + dy * ratio };
      prisonerSystem.moveEscort(escort.escortId, { position: next });
      const state = this.system.getUnit?.(escort.escortId);
      if (state) state.position = next;
    }
  }

  /** 押送目的地城市 → 路网节点 id（兼容逻辑节点 id 与 city/ref.id 别名）。 */
  _resolveEscortDestinationNodeId(layer, destinationCityId) {
    if (!layer || destinationCityId == null || !String(destinationCityId)) return null;
    const cityId = String(destinationCityId);
    if (layer.getNode?.(cityId)) return cityId;
    const resolved = layer.resolveTarget?.({ cityId }) || null;
    if (resolved) return resolved;
    return layer.getNode?.(`city.${cityId}`) ? `city.${cityId}` : null;
  }

  /** 押送队停摆日志：同一 escort 每游戏日只记一次，避免逐帧刷屏。 */
  _logEscortStall(escort, code) {
    const day = this._day();
    if (!this._escortStallLogged) this._escortStallLogged = new Map();
    const previous = this._escortStallLogged.get(String(escort.escortId));
    if (previous && previous.day === day) return;
    this._escortStallLogged.set(String(escort.escortId), { code, day });
    console.warn(`[SceneArmyOrderFlow] 押送队 ${escort.escortId} 停摆：${code}（游戏日 ${day}）`);
  }

  /** 押送队当前位置最近节点 → 终点的最短路，取路径下一节点作为路点；无路网返回 null。 */
  _resolveEscortWaypoint(layer, destinationNodeId, posX, posY) {
    if (!layer || !destinationNodeId) return null;
    const nearest = layer.findNearestNode?.({ x: posX, y: posY }, { maxDistance: 320 }) || null;
    if (!nearest?.nodeId) return null;
    const path = layer.shortestPath?.(nearest.nodeId, destinationNodeId) || null;
    if (path?.ok !== true || !Array.isArray(path.nodeIds) || path.nodeIds.length < 2) return null;
    const position = layer.getNode?.(path.nodeIds[1])?.position || null;
    const x = Number(position?.x);
    const y = Number(position?.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  /** 仅玩家直属军团使用 CompanionSquadSystem 的 reserve/名册账。 */
  _playerSquadFor(state) {
    const squad = this.scene.companionSquadSystem || null;
    const playerArmyId = this.scene.playerArmyId || squad?.getArmyId?.() || '';
    if (!squad || !playerArmyId || String(state?.id) !== String(playerArmyId)) return null;
    return squad;
  }

  /** 将领/当前操控者不参与普通士兵战略减员；武将生死/被俘走独立链。 */
  _protectedSoldierIds() {
    const ids = new Set();
    const player = this.scene.playerEntity;
    if (player?.id != null) ids.add(String(player.id));
    const generals = typeof this.scene.getLegionGenerals === 'function'
      ? this.scene.getLegionGenerals() || []
      : [];
    for (const general of generals) {
      if (general?.id != null) ids.add(String(general.id));
    }
    return ids;
  }

  _isProtectedSoldier(entityId) {
    return this._protectedSoldierIds().has(String(entityId));
  }

  _removeStrategicSoldier(entityId) {
    const store = this.scene.entityStore;
    const entity = store?.getById?.(String(entityId))
      || (store?.all || []).find(entry => String(entry.id) === String(entityId))
      || null;
    if (entity) {
      this.scene.armyCommandFlow?.system?.unregisterUnit?.(entity);
      this.scene.entityStore?.remove?.(entity);
    }
  }

  /** 把玩家军团当前场上名册投影回 armyStates（后备不生成实体，但计入 manpower）。 */
  _syncPlayerRosterProjection(state) {
    const squad = this.scene.companionSquadSystem;
    if (!state || !squad) return;
    const roster = state.roster && typeof state.roster === 'object' ? state.roster : {};
    state.roster = {
      ...roster,
      unitIds: [...squad.unitIds],
      count: squad.getTroops()
    };
  }

  /** 路线请求落地：绕道 → 换 route 继续；撤退/战败 → 清 route 改令回退节点。 */
  _applyRouteRequest(state, request) {
    if (!request || typeof request !== 'object') return;
    const nodeIds = Array.isArray(request.nodeIds) ? request.nodeIds : [];
    if (nodeIds.length >= 2) {
      const route = this._buildRoute(request);
      state.route = route;
      state.order = {
        ...state.order,
        type: request.retreatTo ? 'move' : state.order.type,
        target: request.retreatTo ? { nodeId: request.retreatTo } : state.order.target,
        state: 'executing',
        progress: 0,
        totalDistance: route.totalDistance,
        issuedAt: this.now()
      };
      return;
    }
    if (request.retreatTo) {
      state.route = null;
      state.order = {
        ...state.order,
        type: 'move',
        target: { nodeId: request.retreatTo },
        state: 'executing',
        progress: 0,
        totalDistance: null,
        issuedAt: this.now()
      };
    }
  }

  _buildRoute(planned) {
    const layer = this._routeLayer();
    const nodeIds = (planned.nodeIds || []).map(String);
    const edgeIds = (planned.edgeIds || []).map(String);
    let totalDistance = 0;
    for (let index = 1; index < nodeIds.length; index += 1) {
      const from = layer?.getNode?.(nodeIds[index - 1])?.position;
      const to = layer?.getNode?.(nodeIds[index])?.position;
      if (!from || !to) continue;
      totalDistance += Math.hypot(Number(to.x) - Number(from.x), Number(to.y) - Number(from.y));
    }
    return {
      nodeIds,
      edgeIds,
      points: [],
      index: 1,
      totalDistance: totalDistance > 0 ? totalDistance : null,
      travelled: 0,
      progress: 0,
      revision: layer?.getSnapshot?.().revision ?? null,
      status: 'marching',
      blockedReason: null
    };
  }

  _applyCapture(state, encounter, captured) {
    const layer = this._routeLayer();
    const nodeId = captured.nodeId || encounter.nodeId;
    if (!nodeId) return;
    if (captured.kind === 'pass') {
      const pass = this.system.getUnit(nodeId);
      if (pass) pass.factionId = state.factionId;
      else {
        this.system.registerUnit({
          id: nodeId,
          kind: 'pass',
          factionId: state.factionId,
          position: layer?.getNode?.(nodeId)?.position || { x: 0, y: 0 }
        });
      }
      layer?.invalidate?.('passCaptured');
      this._emit('pass.captured', {
        passId: nodeId,
        nodeId,
        factionId: state.factionId,
        byUnitId: state.id
      });
      return;
    }
    // 城市行政账本与监狱归属必须经同一换旗口提交：否则 resolveVisitedPrisonCity
    // 的阵营校验、城市税收/招募会读旧 factionId，监狱却可能已单独易主。
    // 只同步归属，不重复执行 captureCity 的民心/损毁/资源转移
    // （这些在围城战损与 CityWarSystem 已结算）。
    let transferred = null;
    if (captured.cityId && this.onCityCaptured) {
      const synced = this.onCityCaptured({
        cityId: captured.cityId,
        nodeId,
        factionId: state.factionId,
        byUnitId: state.id
      });
      if (synced?.ok === false) {
        this._emit('city.captureSyncFailed', {
          cityId: captured.cityId, nodeId, code: synced.code || 'cityCaptureSyncFailed'
        });
      } else {
        transferred = { changed: synced?.transferred || [] };
      }
    } else if (captured.cityId) {
      // 独立使用 SceneArmyOrderFlow、未装配城市服务时的回退；
      // 完整场景有 onCityCaptured，禁止与统一口重复移交。
      transferred = this.scene.prisonerSystem?.transferCityPrisons?.({
        cityId: captured.cityId,
        toFactionId: state.factionId
      });
    }
    if (transferred?.changed?.length > 0) {
      this.scene.syncWarLogisticsState?.();
      this._emit('prisoner.prisonTransferred', {
        cityId: captured.cityId,
        toFactionId: state.factionId,
        pools: transferred.changed
      });
    }
    this._emit('city.captured', {
      cityId: captured.cityId,
      nodeId,
      factionId: state.factionId,
      byUnitId: state.id
    });
  }

  _pendingEncounters() {
    const pending = [];
    for (const state of this.system?.listUnits?.() || []) {
      const encounter = state?.order?.pendingEncounter;
      if (!encounter) continue;
      pending.push({ state, encounter });
    }
    pending.sort((left, right) => (
      Number(left.encounter.createdAt || 0) - Number(right.encounter.createdAt || 0)
    ));
    return pending;
  }

  /** 每帧：超时转撤退；玩家不可见按 autoPolicy 抽象结算；可见则交给大地图确认框。 */
  _processEncounters() {
    if (!this.encounterResolver) return;
    const now = this.now();
    const day = this._day();
    for (const entry of this._pendingEncounters()) {
      // 劫掠（模块 15 · M15-5）：村镇节点抵达即结算掠夺，不走四选/围城
      if (entry.encounter.kind === 'village') {
        this._resolveRaidEncounter(entry.state, entry.encounter, now);
        continue;
      }
      // 攻城/关隘遭遇（2026-12-03 裁定 + 模块 15 分叉）：
      // 攻城军令（assault）→ 抵达即单回合强攻（可亲自介入）；其余 → 开围城按日消耗
      if (entry.encounter.kind === 'city' || entry.encounter.kind === 'pass') {
        if (entry.encounter.assault === true) {
          this._beginAssault(entry.state, entry.encounter, day, now);
          continue;
        }
        const result = this.encounterResolver.beginSiege({
          state: entry.state,
          encounter: entry.encounter,
          day
        });
        if (result.ok) {
          result.siege.mode = 'siege';
          result.siege.formation = 'encircle';
          entry.state.siege = result.siege;
          entry.state.order.pendingEncounter = null;
          entry.state.order.encounterResolvedAt = now;
          // 行军停在该节点前：清 route 但保留 move 指令指向目标（围城中不推进）
          entry.state.route = null;
          // 围而不攻：部队分散到城池四周多方向驻扎（环形散布轻量版）
          this._applySiegeFormation(entry.state, result.siege);
          this._ensureSiegeReport(entry.state, result.siege, day);
          this._emit('army.siegeStarted', {
            unitId: entry.state.id,
            nodeId: result.siege.nodeId,
            kind: result.siege.kind,
            day: result.siege.startDay,
            durationDays: result.siege.durationDays,
            mode: 'siege',
            formation: 'encircle'
          });
          this.requestPersist();
        } else {
          // 开围城失败兜底：按旧路径撤退，避免永久卡死
          this.decideEncounter({
            unitId: entry.state.id,
            encounterId: entry.encounter.id,
            choice: 'retreat',
            reason: 'siegeStartFailed'
          });
        }
        continue;
      }
      const expiresAt = Number(entry.encounter.expiresAt) || 0;
      if (expiresAt > 0 && now >= expiresAt) {
        this.decideEncounter({
          unitId: entry.state.id,
          encounterId: entry.encounter.id,
          choice: 'retreat',
          reason: 'timeout'
        });
      }
    }
    const remaining = this._pendingEncounters();
    if (remaining.length === 0) return;
    const head = remaining[0];
    if (!this._isEncounterVisible(head.state)) {
      const policy = this._autoPolicy();
      for (const entry of remaining) {
        this.decideEncounter({
          unitId: entry.state.id,
          encounterId: entry.encounter.id,
          choice: this._autoChoice(entry.encounter, policy),
          reason: 'autoPolicy'
        });
      }
      return;
    }
    const panel = this.scene.worldMapPanel;
    if (panel?.open && panel.visible !== true) panel.open();
  }

  // ─── 强攻（攻城军令，模块 15 · M15-5）：抵达即单回合结算，可亲自介入 ──────

  _beginAssault(state, encounter, day, now) {
    const created = this.encounterResolver.beginSiege({ state, encounter, day });
    if (created?.ok !== true) {
      this.decideEncounter({
        unitId: state.id, encounterId: encounter.id, choice: 'retreat', reason: 'assaultStartFailed'
      });
      return;
    }
    const siege = created.siege;
    siege.mode = 'assault';
    siege.durationDays = 1;
    siege.maxTurns = MAX_STRATEGIC_ROUNDS;
    siege.formation = 'assault';
    siege.assaultAt = this.now();
    siege.encounter = { ...encounter, assault: true };
    state.siege = siege;
    state.order.pendingEncounter = null;
    state.order.encounterResolvedAt = now;
    // 暂停该订单的战略刻执行（避免下一 tick 行军执行器因 route 已清而判失败、把订单清掉）
    state.order.state = 'assaultPending';
    state.route = null;
    this._applyAssaultFormation(state, siege);
    this._ensureSiegeReport(state, siege, day);
    this._emit('army.siegeStarted', {
      unitId: state.id, nodeId: siege.nodeId, kind: siege.kind,
      day: siege.startDay, durationDays: 1, mode: 'assault', formation: 'assault'
    });
    this.requestPersist();
  }

  /**
   * 强攻待结算：无介入且无弹窗等待时按单回合强攻结算。
   * 延后 ASSAULT_RESOLVE_GRACE_MS 给异步「战役邀请/亲自介入」留窗口；
   * 玩家选随军参战 → siege.intervened=true 暂停，走既有 finishSiegeIntervention 回写。
   */
  _resolvePendingAssaults() {
    for (const state of this.system?.listUnits?.() || []) {
      const siege = state?.siege;
      if (!siege || siege.mode !== 'assault' || siege.intervened === true) continue;
      if (!state.order) { state.siege = null; continue; }
      if (this.scene.irreversibleChoiceView?.visible === true) continue;
      if (this.scene.context?.services?.input?.isWorldInputBlocked?.() === true) continue;
      const assaultAt = Number(siege.assaultAt) || 0;
      if (assaultAt > 0 && this.now() - assaultAt < ASSAULT_RESOLVE_GRACE_MS) continue;
      const encounter = siege.encounter || {
        id: `assault.${state.id}.${siege.nodeId}.${siege.startDay}`,
        unitId: String(state.id),
        kind: siege.kind,
        edgeId: null,
        nodeId: siege.nodeId,
        assault: true,
        defenderUnitId: null,
        defenderFactionId: siege.defenderFactionId || null,
        attackerFactionId: siege.attackerFactionId || state.factionId || null,
        day: siege.startDay,
        available: { ambush: false, detour: false, fight: true, retreat: true }
      };
      state.siege = null;
      const outcome = this.encounterResolver.resolve({
        encounter,
        choice: 'fight',
        layer: this._routeLayer(),
        state,
        units: this.system.listUnits(),
        day: this._day(),
        multiRound: true,
        maxRounds: MAX_STRATEGIC_ROUNDS
      });
      const winner = outcome?.ok === true && outcome.battle?.winner === 'attacker' ? 'attacker'
        : outcome?.ok === true && outcome.battle?.winner === 'draw' ? 'draw' : 'defender';
      if (outcome?.ok === true) {
        this._applyEncounterOutcome(state, encounter, { ...outcome, choice: 'fight', reason: 'assault' });
        const reports = this._battleReports();
        const sid = this._siegeReportSessionId(state, siege);
        if (reports && sid && reports.hasSession(sid)) {
          const battle = outcome.battle || null;
          const rounds = Array.isArray(battle?.rounds) && battle.rounds.length > 0
            ? battle.rounds
            : [{ round: 1, attackerLoss: battle?.casualties?.attacker || 0, defenderLoss: battle?.casualties?.defender || 0 }];
          for (const round of rounds) {
            reports.addRound(sid, {
              round: round.round,
              text: battle?.winner === 'draw'
                ? `第 ${round.round} 回合：强攻未分胜负（攻损 ${round.attackerLoss}，守损 ${round.defenderLoss}）。`
                : `第 ${round.round} 回合：强攻攻损 ${round.attackerLoss}，守损 ${round.defenderLoss}。`,
              metrics: { ...round }
            });
          }
          if (battle?.winner === 'draw') {
            reports.addMilestone(sid, { milestone: 'draw', text: `强攻打满 ${MAX_STRATEGIC_ROUNDS} 回合未分胜负，判定平局` });
          }
          if (typeof siege.attackerLosses !== 'number') siege.attackerLosses = 0;
          siege.attackerLosses = Math.max(siege.attackerLosses, Number(battle?.casualties?.attacker) || 0);
          siege.defenderLosses = Math.max(Number(siege.defenderLosses) || 0, Number(battle?.casualties?.defender) || 0);
          this._finalizeSiegeReport(state, siege, { winner, reason: 'assault', day: this._day() });
        }
      }
      // 单回合强攻已定胜负：未触发败退路线时清掉 assault 订单（避免下一战略刻 march 空目标失败）
      if (state.order?.type === 'assault' && !outcome?.routeRequest) {
        state.order = null;
        state.route = null;
      }
      this._emit('army.siegeEnded', {
        unitId: state.id, nodeId: siege.nodeId, kind: siege.kind, day: this._day(),
        winner, reason: 'assault', mode: 'assault', report: []
      });
      this.scene._showScreenTip?.(
        winner === 'attacker' ? '攻城得手：据点已破。' : '攻城受挫：军势受挫，退回整军。',
        { title: '攻城' }
      );
      this.requestPersist();
    }
  }

  /** 围城分散阵型（轻量版）：部队分散到城池四周多方向驻扎（hold 到各方向阵位）。 */
  _applySiegeFormation(state, siege) {
    this._spreadArmyAroundNode(state, siege, { mode: 'encircle' });
  }

  /** 攻城突击阵：部队集中到城池一侧一点突击。 */
  _applyAssaultFormation(state, siege) {
    this._spreadArmyAroundNode(state, siege, { mode: 'assault' });
  }

  _spreadArmyAroundNode(state, siege, { mode = 'encircle' } = {}) {
    const node = siege?.nodeId && this._routeLayer()?.getNode?.(siege.nodeId);
    const center = node?.position;
    if (!center) return;
    const currentSceneId = this.scene.currentSceneId || this.scene.sceneId || '';
    if (node.sceneId && String(node.sceneId) !== String(currentSceneId)) return;
    const units = this._armyEntities(state.id);
    if (units.length === 0) return;
    const cx = Number(center.x);
    const cy = Number(center.y);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    if (mode === 'encircle') {
      const groups = Math.min(8, Math.max(4, Math.ceil(units.length / 6)));
      const radius = 220;
      units.forEach((entity, index) => {
        const direction = index % groups;
        const ring = Math.floor(index / groups);
        const angle = (Math.PI * 2 * direction) / groups;
        const distance = radius + ring * 26;
        const tx = cx + Math.cos(angle) * distance;
        const ty = cy + Math.sin(angle) * distance * 0.6;
        const command = entity.getComponent?.('commandState');
        if (!command) return;
        command.stance = 'hold';
        command.post = { x: tx, y: ty };
        command.goal = { x: tx, y: ty };
      });
      return;
    }
    // assault：从军团质心方向集中到城池一侧同一点（突击阵）
    let sx = 0;
    let sy = 0;
    let samples = 0;
    for (const entity of units) {
      const position = entity.getComponent?.('transform')?.position;
      if (!position || !Number.isFinite(Number(position.x)) || !Number.isFinite(Number(position.y))) continue;
      sx += Number(position.x);
      sy += Number(position.y);
      samples += 1;
    }
    let ax = samples > 0 ? sx / samples - cx : 1;
    let ay = samples > 0 ? sy / samples - cy : 0;
    const length = Math.hypot(ax, ay);
    if (length < 1) { ax = 1; ay = 0; } else { ax /= length; ay /= length; }
    const approachX = cx + ax * 180;
    const approachY = cy + ay * 180;
    const lateralX = -ay;
    const lateralY = ax;
    units.forEach((entity, index) => {
      const column = index % 10;
      const row = Math.floor(index / 10);
      const lateral = (column - 4.5) * 22;
      const depth = row * 20;
      const tx = approachX + lateralX * lateral - ax * depth;
      const ty = approachY + lateralY * lateral - ay * depth;
      const command = entity.getComponent?.('commandState');
      if (!command) return;
      command.stance = 'assault';
      command.post = null;
      command.goal = { x: tx, y: ty };
    });
  }

  // ─── 劫掠（村镇节点，模块 15 · M15-5）：抵达即时产出 + 声望扣减 + 冷却 ────

  _villageRaidStates() {
    const board = this._blackboard();
    const warState = board?.get?.('warState') || {};
    const raids = warState.villageRaids && typeof warState.villageRaids === 'object'
      ? warState.villageRaids
      : {};
    return { board, warState, raids };
  }

  _recordVillageRaid(nodeId, day, cooldownDays) {
    const { board, warState, raids } = this._villageRaidStates();
    if (typeof board?.set !== 'function') return;
    const untilDay = Math.max(1, Math.floor(Number(day) || 1))
      + Math.max(1, Math.floor(Number(cooldownDays) || 1));
    board.set('warState', {
      ...warState,
      villageRaids: {
        ...raids,
        [String(nodeId)]: { lastDay: Math.max(1, Math.floor(Number(day) || 1)), untilDay }
      }
    });
  }

  _resolveRaidEncounter(state, encounter, now) {
    const scene = this.scene;
    const day = this._day();
    state.order.pendingEncounter = null;
    state.order.encounterResolvedAt = now;
    state.route = null;
    state.order = null;
    const { raids } = this._villageRaidStates();
    const existing = raids[String(encounter.nodeId || '')];
    if (existing && day < Number(existing.untilDay || 0)) {
      scene._showScreenTip?.('该村镇刚遭劫掠，需过几日再来。', { title: '劫掠' });
      this.requestPersist();
      return;
    }
    const outcome = this.encounterResolver.resolveRaid({
      state, encounter, layer: this._routeLayer(), day
    });
    if (outcome?.ok !== true) {
      this.requestPersist();
      return;
    }
    const granted = this._grantRaidLoot(outcome.gains);
    if (outcome.reputationDelta) {
      scene.reputationSystem?.adjust?.({
        factionId: outcome.defenderFactionId || null,
        delta: outcome.reputationDelta,
        reason: 'army.raid',
        at: day
      });
    }
    this._recordVillageRaid(encounter.nodeId, day, outcome.cooldownDays);
    this._emit('army.raidResolved', {
      unitId: state.id,
      nodeId: encounter.nodeId,
      gains: granted,
      reputationDelta: outcome.reputationDelta,
      day
    });
    const gainText = granted.length > 0
      ? granted.map(gain => `${String(gain.itemId).replace(/^(resource\.|currency\.)/, '')} +${gain.quantity}`).join('、')
      : '无所获';
    scene._showScreenTip?.(`劫掠得手：${gainText}（声望 ${outcome.reputationDelta}）。`, { title: '劫掠' });
    this.requestPersist();
  }

  /** 劫掠产出入账：粮草/军饷走账本，木材/铁料等走背包 batchAdd（失败则不记入 granted）。 */
  _grantRaidLoot(gains = []) {
    const scene = this.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const granted = [];
    for (const gain of Array.isArray(gains) ? gains : []) {
      const itemId = String(gain?.itemId || '');
      const quantity = Math.max(0, Math.floor(Number(gain?.quantity) || 0));
      if (!itemId || quantity <= 0) continue;
      if (itemId === 'resource.food' || itemId.startsWith('currency.')) {
        if (inventory?.addLedger) {
          inventory.addLedger(itemId, quantity);
          granted.push({ itemId, quantity });
          continue;
        }
      }
      const definition = scene.itemRuntimeFactory?.resolveDefinition?.(itemId)
        || scene.gameLoader?.registries?.items?.get?.(itemId)
        || { id: itemId, name: itemId, type: 'material', maxStack: 99 };
      if (scene.inventoryTransactions && inventory) {
        const result = scene.inventoryTransactions.commit({
          type: 'batchAdd',
          inventory,
          entries: [{ item: definition, quantity }],
          operationId: `raid-loot:${itemId}:${this.now()}:${quantity}`
        });
        if (result?.ok === true) granted.push({ itemId, quantity });
      } else if (inventory?.addItem) {
        const ok = inventory.addItem(definition, quantity);
        if (ok !== false) granted.push({ itemId, quantity });
      }
    }
    return granted;
  }

  // ─── 统一战报采集（模块 17）───────────────────────────────

  _battleReports() {
    return this.scene.battleReportSystem || null;
  }

  _troopsOf(state) {
    if (!state) return 0;
    const manpower = Number(state.manpower);
    if (Number.isFinite(manpower) && manpower >= 0) return Math.floor(manpower);
    if (Array.isArray(state.roster?.unitIds)) return state.roster.unitIds.length;
    return Math.max(0, Math.floor(Number(state.roster?.count) || 0));
  }

  _siegeReportSessionId(state, siege) {
    const reports = this._battleReports();
    if (!reports || !state || !siege) return null;
    return reports.openStrategicSessionId(
      siege.mode === 'assault' ? 'assault' : 'siege',
      state.id,
      siege.nodeId,
      siege.startDay
    );
  }

  _ensureSiegeReport(state, siege, day = null) {
    const reports = this._battleReports();
    if (!reports || !state || !siege) return null;
    const id = this._siegeReportSessionId(state, siege);
    const node = this._routeLayer()?.getNode?.(siege.nodeId) || null;
    const defender = this.system.getUnit?.(siege.nodeId) || null;
    const mode = siege.mode === 'assault' ? 'assault' : 'siege';
    const type = mode === 'assault'
      ? BATTLE_REPORT_TYPES.strategicAssault
      : BATTLE_REPORT_TYPES.strategicSiege;
    const currentDay = day != null ? day : this._day();
    reports.ensureSession(id, {
      type,
      tags: [mode === 'assault' ? 'assault' : 'siege', siege.kind || 'city', String(siege.nodeId || '')],
      location: {
        nodeId: siege.nodeId || null,
        name: node?.name || String(siege.nodeId || ''),
        kind: siege.kind || 'city'
      },
      gameDay: currentDay,
      sides: [
        {
          id: String(state.id),
          factionId: state.factionId || null,
          armyId: state.id,
          name: state.name || String(state.id),
          commanderHeroId: state.commanderHeroId || null,
          troopStart: this._troopsOf(state)
        },
        {
          id: `defender:${siege.nodeId}`,
          factionId: siege.defenderFactionId || defender?.factionId || null,
          armyId: defender?.id || siege.nodeId,
          name: node?.name || String(siege.nodeId || ''),
          commanderHeroId: defender?.commanderHeroId || null,
          troopStart: defender ? this._troopsOf(defender) : 0
        }
      ]
    });
    return id;
  }

  _recordSiegeReportRound(state, siege, round, day) {
    const reports = this._battleReports();
    if (!reports || !siege || !round) return;
    const id = this._ensureSiegeReport(state, siege, day);
    if (!id || !reports.hasSession(id)) return;
    reports.addRound(id, {
      round: Number(siege.rounds) || Math.max(1, Number(day) - Number(siege.startDay) + 1),
      day,
      text: round.text || '',
      metrics: {
        attackerLoss: Number(round.attackerLoss) || 0,
        defenderLoss: Number(round.defenderLoss) || 0,
        defenderTotal: Number(round.defenderTotal) || 0,
        phase: round.phase || siege.phase || null,
        wallHp: round.walls?.hp ?? null,
        gateHp: round.gates?.hp ?? null,
        landingEstablished: round.landing?.established === true
      }
    });
    reports.addCasualties(id, String(state.id), round.attackerLoss);
    reports.addCasualties(id, `defender:${siege.nodeId}`, round.defenderLoss);
    const events = Array.isArray(round.events) ? round.events : [];
    for (const event of events) {
      if (!event?.type) continue;
      reports.addMilestone(id, {
        milestone: event.type,
        text: event.text || '',
        metrics: event.metrics || null,
        round: Number(siege.rounds) || null
      });
    }
  }

  _finalizeSiegeReport(state, siege, { winner = 'defender', reason = null, day = null } = {}) {
    const reports = this._battleReports();
    if (!reports || !state || !siege) return;
    const id = this._siegeReportSessionId(state, siege);
    if (!id || !reports.hasSession(id)) return;
    const outcome = winner === 'attacker' ? 'attackerWin' : winner === 'draw' ? 'draw' : 'defenderWin';
    reports.updateSide(id, String(state.id), {
      troopEnd: this._troopsOf(state),
      casualties: Math.max(0, Number(siege.attackerLosses) || 0)
    });
    reports.updateSide(id, `defender:${siege.nodeId}`, {
      casualties: Math.max(0, Number(siege.defenderLosses) || 0)
    });
    const place = siege.kind === 'pass' ? '关隘' : '城池';
    const reasonText = reason === 'supplyBroken' ? '断粮断饷，被迫撤围'
      : reason === 'intervention' ? '主将亲自督战破城'
        : reason === 'garrisonExhausted' ? '守军耗尽'
          : reason === 'assault' ? '强攻结算'
            : reason || '战斗结束';
    const summary = `${place}围城结束：${outcome === 'attackerWin' ? '攻方得手' : outcome === 'draw' ? '双方打平' : '攻方撤围'}（${reasonText}）`;
    reports.finalizeSession(id, {
      outcome,
      summary,
      endedAt: this.now(),
      tags: [reason || 'siegeEnd'],
      metrics: {
        attackerLosses: Number(siege.attackerLosses) || 0,
        defenderLosses: Number(siege.defenderLosses) || 0,
        phase: siege.phase || null,
        reason: reason || null
      }
    });
  }

  _recordFieldBattleReport(state, encounter, outcome) {
    const reports = this._battleReports();
    const battle = outcome?.battle;
    if (!reports || !battle) return;
    if (encounter?.assault === true) return;
    const now = this.now();
    const type = encounter?.kind === 'city' || encounter?.kind === 'pass'
      ? BATTLE_REPORT_TYPES.strategicAssault
      : BATTLE_REPORT_TYPES.strategicField;
    const defender = encounter?.defenderUnitId ? this.system.getUnit?.(encounter.defenderUnitId) : null;
    const node = encounter?.nodeId ? this._routeLayer()?.getNode?.(encounter.nodeId) : null;
    const session = reports.beginSession({
      type,
      tags: [
        type === BATTLE_REPORT_TYPES.strategicAssault ? 'assault' : 'field',
        encounter?.kind || 'field',
        ...(encounter?.edgeId ? [String(encounter.edgeId)] : [])
      ],
      location: {
        nodeId: encounter?.nodeId || null,
        sceneId: encounter?.sceneId || this.scene.currentSceneId || null,
        name: node?.name || encounter?.nodeId || encounter?.edgeId || '野战'
      },
      gameDay: this._day(),
      startedAt: now,
      sides: [
        {
          id: String(state.id),
          factionId: state.factionId || null,
          armyId: state.id,
          name: state.name || String(state.id),
          commanderHeroId: state.commanderHeroId || null,
          troopStart: Number(battle.attackerTotal) || this._troopsOf(state)
        },
        ...(defender ? [{
          id: String(defender.id),
          factionId: defender.factionId || null,
          armyId: defender.id,
          name: defender.name || String(defender.id),
          commanderHeroId: defender.commanderHeroId || null,
          troopStart: Number(battle.defenderTotal) || this._troopsOf(defender)
        }] : [])
      ]
    });
    const rounds = Array.isArray(battle.rounds) && battle.rounds.length > 0
      ? battle.rounds
      : [{
        round: 1,
        winner: battle.winner,
        attackerLoss: Number(battle.casualties?.attacker) || 0,
        defenderLoss: Number(battle.casualties?.defender) || 0,
        attackerRemain: Math.max(0, (Number(battle.attackerTotal) || this._troopsOf(state)) - (Number(battle.casualties?.attacker) || 0)),
        defenderRemain: Math.max(0, (Number(battle.defenderTotal) || 0) - (Number(battle.casualties?.defender) || 0))
      }];
    for (const round of rounds) {
      reports.addRound(session.id, {
        round: round.round,
        text: battle.winner === 'draw'
          ? `第 ${round.round} 回合：攻方损 ${round.attackerLoss}，守方损 ${round.defenderLoss}（未分胜负）。`
          : `第 ${round.round} 回合：攻方损 ${round.attackerLoss}，守方损 ${round.defenderLoss}，余兵 ${round.attackerRemain}/${round.defenderRemain}。`,
        metrics: { ...round }
      });
      reports.addCasualties(session.id, String(state.id), round.attackerLoss);
      if (defender) reports.addCasualties(session.id, String(defender.id), round.defenderLoss);
    }
    const outcomeType = battle.winner === 'attacker' ? 'attackerWin'
      : battle.winner === 'draw' ? 'draw' : 'defenderWin';
    const summary = battle.winner === 'draw'
      ? `野战 ${rounds.length} 回合未分胜负，判定平局`
      : battle.winner === 'attacker' ? '野战告捷：攻方得胜' : '野战失利：守方得胜';
    reports.finalizeSession(session.id, {
      outcome: outcomeType,
      summary,
      endedAt: now,
      tags: [battle.winner === 'draw' ? 'draw' : 'battleEnd'],
      metrics: { rounds: rounds.length, casualties: { ...(battle.casualties || {}) } }
    });
  }

  // ─── 围城日切推进（2026-12-03：每天一回合；模块 17 扩展状态机 + 后勤/战报）───

  /** 日切推进所有围城；与 _settleTariffsIfNeeded 同款日切模式。 */
  _settleSiegesIfNeeded() {
    if (!this.encounterResolver) return;
    const day = this._day();
    if (this._siegeDay == null) {
      this._siegeDay = day;
      return;
    }
    if (day === this._siegeDay) return;
    this._siegeDay = day;
    for (const state of this.system?.listUnits?.() || []) {
      const siege = state?.siege;
      if (!siege) continue;
      this._advanceSiegeDay(state, siege, day);
    }
  }

  /**
   * 围城后勤检查（模块 17）：粮道连通 + 军粮 + 军饷；缺任一则无法持续围城。
   * 数据不足（测试/未装配账本）视为可继续，避免破坏既有最小夹具。
   */
  _evaluateSiegeSupply(state, siege) {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem || null;
    const armyId = state.armyId || state.id;
    const ledgerArmy = ledger?.getArmy?.(armyId) || null;
    const troops = Math.max(1, this._troopsOf(state) || Number(ledgerArmy?.manpower) || 1);
    // 粮道
    let hasRoute = true;
    const layer = this._routeLayer();
    if (layer) {
      const lane = evaluateSupplyLane({
        position: state.position,
        factionId: state.factionId,
        routeLayer: layer,
        armyStates: this.system.listUnits()
      });
      if (lane?.status) hasRoute = lane.status !== 'cut';
    }
    // 军粮
    let foodShort = false;
    let foodCost = 0;
    const foodRaw = ledgerArmy?.supply?.food ?? state.supply?.food;
    if (foodRaw !== undefined && foodRaw !== null) {
      // 斗口径：步兵 0.1 斗/人·日（100 人日耗 10 斗），接统一折算链时按链可用粮判断
      const meleeFactor = Number(ledger?.config?.personDayFactor?.melee) || 0.1;
      foodCost = Math.max(1, Math.ceil(troops * meleeFactor));
      if (scene.supplyChain) {
        const q = scene.supplyChain.query({ armyId: state.id, kind: 'food' });
        foodShort = Number(q?.available || 0) < foodCost;
      } else if (Number.isFinite(foodLeft)) {
        foodShort = foodLeft < foodCost;
      }
    }
    // 军饷：玩家军团走随身账本 currency.copper；其他军团读 state.supply?.pay（存在才校验）
    let payShort = false;
    let payCost = 0;
    let payDeducted = false;
    const inventory = scene.playerEntity?.getComponent?.('inventory') || null;
    const playerArmyId = scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || null;
    const isPlayerArmy = inventory != null && (!playerArmyId || String(state.id) === String(playerArmyId));
    let payLeft = null;
    if (isPlayerArmy && typeof inventory.getLedgerCount === 'function') {
      const count = Number(inventory.getLedgerCount('currency.copper'));
      if (Number.isFinite(count)) payLeft = count;
    } else if (state.supply?.pay !== undefined && state.supply?.pay !== null) {
      const pay = Number(state.supply.pay);
      if (Number.isFinite(pay)) payLeft = pay;
    }
    if (payLeft != null) {
      payCost = Math.max(1, Math.ceil(troops * 0.5));
      if (scene.supplyChain) {
        const q = scene.supplyChain.query({ armyId: state.id, kind: 'copper' });
        payLeft = Number(q?.available || 0);
        payShort = payLeft < payCost;
      } else {
        payShort = payLeft < payCost;
      }
      if (!payShort && payCost > 0 && scene.supplyChain) {
        const res = scene.supplyChain.consume({ armyId: state.id, kind: 'copper', amount: payCost, reason: 'siegePay' });
        payDeducted = Number(res?.consumed || 0) >= payCost;
        if (!payDeducted) payShort = true;
      } else if (!payShort && payCost > 0 && isPlayerArmy && typeof inventory.removeLedger === 'function') {
        payDeducted = inventory.removeLedger('currency.copper', payCost);
        if (!payDeducted) payShort = true;
      }
    }
    const canContinue = hasRoute && !foodShort && !payShort;
    if (canContinue) {
      recordSiegeSupplyCheck(siege, { day: this._day(), hasRoute, foodShort, payShort });
      return { canContinue: true, hasRoute, foodShort, payShort, foodCost, payCost, troops, payDeducted };
    }
    return { canContinue: false, hasRoute, foodShort, payShort, foodCost, payCost, troops, payDeducted };
  }

  /**
   * 推进一日围城：后勤检查 → 回合作战 → 战报/里程碑；守军耗尽 → 城破/关破；
   * 围城不设回合限制（仅因后勤断绝/城破/介入等结束）。
   * 介入期间（state.siege.intervened）暂停自动结算，等战斗结果回写。
   */
  _advanceSiegeDay(state, siege, day) {
    if (siege.intervened === true) return;
    this._ensureSiegeReport(state, siege, day);
    // 后勤检查：无粮道/缺军粮/缺军饷 → 无法持续围城（当日即中止撤围）
    const supply = this._evaluateSiegeSupply(state, siege);
    if (!supply.canContinue) {
      recordSiegeSupplyCheck(siege, { day, hasRoute: supply.hasRoute, foodShort: supply.foodShort, payShort: supply.payShort });
      const reasonText = !supply.hasRoute ? '粮道被断' : supply.foodShort ? '军粮不足' : '军饷不足';
      const text = `后勤断绝（${reasonText}）：无法持续围城，攻方被迫撤围。`;
      const event = { day, round: siege.rounds || 0, type: 'siegeAbortedSupply', text, metrics: { ...supply } };
      if (!Array.isArray(siege.events)) siege.events = [];
      siege.events.push(event);
      if (Array.isArray(siege.report) && siege.report.length < 60) {
        siege.report.push({ day, attackerLoss: 0, defenderLoss: 0, defenderTotal: 0, text, kind: 'milestone', milestone: 'siegeAbortedSupply' });
      }
      const sid = this._siegeReportSessionId(state, siege);
      if (sid && this._battleReports()?.hasSession(sid)) {
        this._battleReports().addMilestone(sid, {
          milestone: !supply.hasRoute ? 'supplyBroken' : supply.foodShort ? 'supplyBroken' : 'supplyBroken',
          text,
          metrics: { ...supply }
        });
      }
      this._emit('army.siegeReport', {
        unitId: state.id, nodeId: siege.nodeId, kind: siege.kind, day,
        line: text, defenderTotal: 0, summary: describeSiege(siege, day), events: [event]
      });
      this._finishSiege(state, siege, { winner: 'defender', day, reason: 'supplyBroken' });
      return;
    }
    const round = this.encounterResolver.resolveSiegeDay({
      state,
      siege,
      layer: this._routeLayer(),
      units: this.system.listUnits(),
      day
    });
    if (round.ok !== true) return;
    // 围城每日损耗必须落到军团总兵力；siegeRound 已把累计值写入 siege。
    const attackerLoss = Math.max(0, Number(round.round?.attackerLoss) || 0);
    const defenderLoss = Math.max(0, Number(round.round?.defenderLoss) || 0);
    if (attackerLoss > 0) this._applyCasualties(state, attackerLoss);
    if (defenderLoss > 0) {
      const defender = this.system.getUnit?.(siege.nodeId);
      if (defender) this._applyCasualties(defender, defenderLoss);
    }
    if (round.round?.decided !== true) {
      this._settleSiegeHeroOutcomes(state, siege, { day, phase: 'daily', winner: null });
    }
    this._recordSiegeReportRound(state, siege, round.round, day);
    this._emit('army.siegeReport', {
      unitId: state.id,
      nodeId: siege.nodeId,
      kind: siege.kind,
      day,
      line: round.round.text,
      defenderTotal: round.round.defenderTotal,
      summary: round.summary,
      events: round.round?.events || [],
      phase: round.round?.phase || siege.phase,
      walls: siege.walls,
      gates: siege.gates,
      landing: siege.landing,
      defenderSupply: siege.defenderSupply,
      supply: siege.supply
    });
    if (round.round.decided) {
      this._finishSiege(state, siege, { winner: 'attacker', day, reason: 'garrisonExhausted' });
    }
  }

  /**
   * 围城武将逐日判定：只处理攻方与守城方当前主将，复用 onHeroCapture 的
   * 战死→逃脱→被俘顺序、保护标签与唯一战役结局。每日 resultId 不同；
   * 已产生非 protected 结局的武将记入 siege.heroOutcomes，后续日期与收尾不再重复 roll。
   */
  _settleSiegeHeroOutcomes(attacker, siege, { day, phase = 'daily', winner = null } = {}) {
    if (!this.onHeroCapture || !siege) return [];
    const defender = this.system.getUnit?.(siege.nodeId) || null;
    const resolved = siege.heroOutcomes && typeof siege.heroOutcomes === 'object'
      ? siege.heroOutcomes
      : (siege.heroOutcomes = {});
    const sides = [
      {
        side: 'attacker',
        unit: attacker,
        loserFactionId: siege.attackerFactionId || attacker?.factionId || null,
        winnerUnit: defender,
        winnerFactionId: siege.defenderFactionId || defender?.factionId || null,
        // 攻方只有在城破/守方胜利时才可能被俘；日常消耗只允许战死/逃脱。
        allowCapture: winner === 'defender'
      },
      {
        side: 'defender',
        unit: defender,
        loserFactionId: siege.defenderFactionId || defender?.factionId || null,
        winnerUnit: attacker,
        winnerFactionId: siege.attackerFactionId || attacker?.factionId || null,
        allowCapture: winner === 'attacker'
      }
    ];
    const results = [];
    for (const entry of sides) {
      const heroId = entry.unit?.commanderHeroId || null;
      if (!heroId || resolved[heroId]) continue;
      const battleId = `siege.${attacker.id}.${siege.nodeId}.${siege.startDay}`;
      const resultId = phase === 'final'
        ? `${battleId}.final.${winner || 'timeout'}`
        : `${battleId}.day.${day}`;
      const result = this.onHeroCapture({
        heroId,
        battleId,
        resultId,
        winnerArmyId: entry.winnerUnit?.id || siege.nodeId || null,
        winnerFactionId: entry.winnerFactionId,
        loserArmyId: entry.unit.id,
        loserFactionId: entry.loserFactionId,
        allowCapture: entry.allowCapture && winner != null,
        outcome: winner ? 'defeat' : 'siegeDaily',
        isCommander: true,
        // 围城逐日没有逐实体 HP：用当前士气/残存兵力折算低血量加值。
        hpRatio: Math.max(0, Math.min(1,
          Number(entry.unit.morale ?? 60) / 100
          * (Number(entry.unit.manpower) > 0 ? 1 : 0.25))),
        day
      });
      if (result?.ok !== true) {
        this._emit('army.siegeHeroOutcomeFailed', {
          siegeId: battleId, heroId, day, code: result?.code || 'heroOutcomeFailed'
        });
        continue;
      }
      if (result.outcome !== 'protected') {
        resolved[heroId] = {
          day, phase, outcome: result.outcome, resultId,
          status: result.status || result.outcome
        };
      }
      results.push(result);
    }
    return results;
  }

  /**
   * 围城收尾：攻胜 → 复用城破/关破链（captured + BattleResult）；攻败 → 撤围回退上一节点。
   * @param {Object} state - armyStates 条目
   * @param {Object} siege
   * @param {{winner:'attacker'|'defender', day:number, reason:string}} result
   */
  _finishSiege(state, siege, { winner, day, reason }) {
    state.siege = null;
    // 强攻单回合已出结果：清掉 assault 订单（败退分支下方会经 _applyRouteRequest 重建 move 订单）
    if (state.order?.type === 'assault') {
      state.order = null;
      state.route = null;
    }
    const defender = this.system.getUnit?.(siege.nodeId) || null;
    const encounter = {
      id: `siege.${state.id}.${siege.nodeId}.${siege.startDay}`,
      unitId: String(state.id),
      kind: siege.kind,
      edgeId: null,
      nodeId: siege.nodeId,
      defenderUnitId: defender?.id || null,
      defenderFactionId: siege.defenderFactionId || defender?.factionId || null,
      attackerFactionId: siege.attackerFactionId,
      day: siege.startDay
    };
    if (winner === 'attacker') {
      const node = siege.nodeId && this._routeLayer()?.getNode
        ? this._routeLayer().getNode(siege.nodeId)
        : null;
      const cityId = node?.ref?.id != null ? String(node.ref.id) : null;
      const battle = {
        winner: 'attacker',
        casualties: { attacker: siege.attackerLosses, defender: siege.defenderLosses }
      };
      this._settleStrategicBattleOutcome(state, encounter, { battle, battleResult: null });
      this._settleSiegeHeroOutcomes(state, siege, { day, phase: 'final', winner: 'attacker' });
      const battleResult = this.encounterResolver.toBattleResult(encounter, battle, { day, cityId });
      if (battleResult && this.applyBattleResult) {
        try {
          this.applyBattleResult(battleResult);
        } catch (error) {
          this._emit('unit.battleResultFailed', {
            unitId: state.id,
            message: error?.message || String(error)
          });
        }
      }
      this._applyCapture(state, encounter, { nodeId: siege.nodeId, kind: siege.kind, cityId });
      this._finalizeSiegeReport(state, siege, { winner, reason, day });
      this._emit('army.siegeEnded', {
        unitId: state.id, nodeId: siege.nodeId, kind: siege.kind, day,
        winner, reason, report: [...(siege.report || [])]
      });
      this.requestPersist();
      return;
    }
    // 攻方围城失败：D5 不发俘虏；玩家军团走统一 defeat 账，兵力已由每日围城损耗扣除。
    const battle = {
      winner: 'defender',
      casualties: { attacker: siege.attackerLosses, defender: siege.defenderLosses }
    };
    this._settleStrategicBattleOutcome(state, encounter, { battle, battleResult: null });
    this._settleSiegeHeroOutcomes(state, siege, {
      day,
      phase: 'final',
      winner: reason === 'siegeTimeout' ? null : 'defender'
    });
    // 攻方撤围：士气代价 + 回退上一节点（复用 resolve 的撤退语义）
    const moraleCostRaw = Number(this.encounterResolver?.combat?.retreat?.moraleCost);
    const moraleCost = Number.isFinite(moraleCostRaw) ? moraleCostRaw : 10;
    state.morale = Math.max(0, Number(state.morale ?? 0) - Math.max(0, moraleCost));
    const layer = this._routeLayer();
    const previousNodeId = this.encounterResolver._previousNodeId(state);
    const retreatTo = this.encounterResolver._retreatNodeId(state, layer, previousNodeId);
    const retreatRoute = this.encounterResolver._routeTo(state, layer, retreatTo);
    if (retreatTo) this._applyRouteRequest(state, { retreatTo, ...(retreatRoute || {}) });
    this._finalizeSiegeReport(state, siege, { winner, reason, day });
    this._emit('army.siegeEnded', {
      unitId: state.id, nodeId: siege.nodeId, kind: siege.kind, day,
      winner, reason, report: [...(siege.report || [])]
    });
    this.requestPersist();
  }

  /**
   * 玩家亲自介入围城（2026-12-03 裁定：介入才切真实战斗）：围城标记 intervened，
   * 行军保持暂停；战斗结果经 finishSiegeIntervention 回写。
   * @param {{unitId?:string}} input
   * @returns {{ok:boolean, code?:string, battle?:Object}}
   */
  interveneSiege({ unitId = null } = {}) {
    const state = unitId ? this.system?.getUnit?.(unitId) : null;
    if (!state?.siege) return { ok: false, code: 'noSiege' };
    if (state.siege.intervened === true) return { ok: false, code: 'alreadyIntervened' };
    state.siege.intervened = true;
    this.requestPersist();
    const siege = state.siege;
    this._emit('army.siegeIntervened', {
      unitId: state.id,
      nodeId: siege.nodeId,
      kind: siege.kind,
      day: this._day()
    });
    return { ok: true, unitId: state.id, nodeId: siege.nodeId, kind: siege.kind };
  }

  /**
   * 介入战斗结果回写（场景战斗胜利/失败后由剧情/战斗协调器调用）：
   * 胜 → 城破；败 → 恢复围城自动结算（intervened 清除，当日继续按损耗推）。
   * @param {{unitId:string, victory:boolean, casualties?:{attacker?:number, defender?:number}}} input
   */
  finishSiegeIntervention({ unitId = null, victory = false, casualties = null } = {}) {
    const state = unitId ? this.system?.getUnit?.(unitId) : null;
    const siege = state?.siege;
    if (!siege) return { ok: false, code: 'noSiege' };
    const day = this._day();
    if (casualties) {
      const attackerLoss = Math.max(0, Math.floor(Number(casualties.attacker) || 0));
      const defenderLoss = Math.max(0, Math.floor(Number(casualties.defender) || 0));
      siege.attackerLosses += attackerLoss;
      siege.defenderLosses += defenderLoss;
      if (attackerLoss > 0) this._applyCasualties(state, attackerLoss);
      if (defenderLoss > 0) {
        const defender = this.system.getUnit?.(siege.nodeId);
        if (defender) this._applyCasualties(defender, defenderLoss);
      }
      const dayNumber = Math.max(1, day - siege.startDay + 1);
      siege.report.push(`第 ${dayNumber} 日：主将亲自督战，攻方损 ${casualties.attacker || 0}，守方损 ${casualties.defender || 0}。`);
      const reports = this._battleReports();
      const sid = this._siegeReportSessionId(state, siege);
      if (reports && sid && reports.hasSession(sid)) {
        reports.addRound(sid, {
          round: Math.max(1, Number(siege.rounds) || dayNumber),
          text: `第 ${dayNumber} 日：主将亲自督战，攻方损 ${casualties.attacker || 0}，守方损 ${casualties.defender || 0}。`,
          metrics: { ...casualties }
        });
        reports.addMilestone(sid, { milestone: 'intervention', text: '主将亲自督战' });
      }
    }
    if (victory) {
      this._finishSiege(state, siege, { winner: 'attacker', day, reason: 'intervention' });
      return { ok: true, resolved: true };
    }
    siege.intervened = false;
    this.requestPersist();
    return { ok: true, resolved: false };
  }

  /** 供大地图读取：全部进行中的围城摘要。 */
  listSieges() {
    const day = this._day();
    const list = [];
    for (const state of this.system?.listUnits?.() || []) {
      if (!state?.siege) continue;
      const node = state.siege.nodeId && this._routeLayer()?.getNode
        ? this._routeLayer().getNode(state.siege.nodeId)
        : null;
      const summary = describeSiege(state.siege, day);
      list.push({
        ...summary,
        unitId: state.id,
        nodeName: node?.name || state.siege.nodeId,
        intervened: state.siege.intervened === true,
        mode: state.siege.mode || 'siege',
        formation: state.siege.formation || null
      });
    }
    return list;
  }

  _autoPolicy() {
    const policy = this.encounterResolver?.combat?.autoPolicy;
    return ['ambush', 'detour', 'fight', 'retreat'].includes(policy) ? policy : 'fight';
  }

  /** autoPolicy 命中不可用选项时退回「战斗」（fight 恒可用）。 */
  _autoChoice(encounter, policy) {
    if (policy && encounter?.available?.[policy] !== false) return policy;
    return 'fight';
  }

  _isEncounterVisible(state) {
    const panel = this.scene.worldMapPanel;
    if (panel?.visible === true) return true;
    const currentSceneId = this.scene.currentSceneId || this.scene.sceneId || null;
    if (!currentSceneId) return false;
    return state?.sceneId != null && String(state.sceneId) === String(currentSceneId);
  }

  // ─── 关隘关税（4C）───────────────────────────────────────

  /** WorldMarchExecutor 进入节点回调：关隘经过即计税（当日累计）。 */
  handleEnterNode({ state = null, nodeId = null, node = null } = {}) {
    if (!this.passTariffSystem || !state || !node) return null;
    if (node.kind !== 'pass') return null;
    const owner = this._routeLayer()?.getOwner?.(nodeId) ?? node.ownerFactionId ?? null;
    const result = this.passTariffSystem.collect({
      passId: nodeId,
      moverFactionId: state.factionId,
      ownerFactionId: owner,
      cargoValue: state.supply?.cargoValue,
      rate: node.tollRate,
      day: this._day()
    });
    if (result.ok && !result.exempt && result.tax > 0) this.requestPersist();
    return result;
  }

  /**
   * 行军边结算（map-scene-mapping-design.md §5-④）：军团走完一条大地图边 →
   * 按「路面类型 × 路程」落粮耗/伤亡到 FoodLedger（幂等键含边 id，重启可复现）。
   * 幂等序号取军团行程进度（travelled），同边重复触发（重试/重放）不会双扣。
   */
  handleEdgeTraversed({ state = null, edgeId = null, edge = null, march = null, distance = 0 } = {}) {
    const ledger = this.scene.foodLedgerSystem;
    if (!ledger?.marchCost || !state || !march) return null;
    const armyId = state.armyId || state.id;
    if (!armyId) return null;
    const result = ledger.marchCost({
      armyId,
      edgeId,
      foodScale: march.foodScale,
      casualtyRisk: march.casualtyRisk,
      distance,
      operationId: `march:${armyId}:${edgeId || 'noedge'}:${Math.max(0, Math.round(Number(state.route?.travelled) || 0))}`,
      day: this._day()
    });
    if (result.ok && !result.idempotent && (result.foodCost > 0 || result.casualties > 0)) {
      this.requestPersist();
    }
    return result;
  }

  /** 跨日：关隘累计税 → 归属方最近城池（唯一写城点，与城池常规税收分离）。 */
  _settleTariffsIfNeeded() {
    if (!this.passTariffSystem) return;
    const day = this._day();
    if (this._tariffDay == null) {
      this._tariffDay = day;
      return;
    }
    if (day <= this._tariffDay) return;
    this._tariffDay = day;
    const result = this.passTariffSystem.settle({ day });
    if (!result.ok || result.transfers.length === 0) return;
    this._applyTariffTransfers(result.transfers);
  }

  _applyTariffTransfers(transfers) {
    const board = this._blackboard();
    const locations = board?.get?.('locationStates');
    if (!Array.isArray(locations)) return;
    const draft = locations.map(entry => ({
      ...entry,
      resources: entry?.resources && typeof entry.resources === 'object' ? { ...entry.resources } : entry?.resources
    }));
    let changed = false;
    for (const transfer of transfers) {
      const location = draft.find(entry => entry && String(entry.id) === String(transfer.cityId));
      if (!location) continue;
      if (!location.resources || typeof location.resources !== 'object') continue;
      const current = Number(location.resources[transfer.resource]) || 0;
      location.resources[transfer.resource] = current + Math.max(0, Number(transfer.amount) || 0);
      changed = true;
    }
    if (changed) board.set('locationStates', draft);
  }

  // ─── 粮尽士气惩罚（粮道一期）──────────────────────────────

  /**
   * 日切结算：漏登军团补入粮草账本（幂等）→ 9A 日结（粮耗/断粮状态机/士气衰减/逃散，
   * settledDay 防重、读档重入安全）→ 账本回写 armyStates → 士气跌破溃散阈值强制撤退。
   * 供给压力是粮道玩法的一部分：断粮军团士气每日下跌，玩家须经军营粮草转运供粮。
   */
  _settleSupplyMoraleIfNeeded() {
    const ledger = this.scene.foodLedgerSystem;
    if (!ledger?.armies || !this.system) return;
    const day = this._day();
    if (this._supplyMoraleDay == null) {
      this._supplyMoraleDay = day;
      return;
    }
    if (day <= this._supplyMoraleDay) return;
    // 漏日补结：逐日循环，每一天独立完整结算（不再跳多天只结最后一天）
    const start = this._supplyMoraleDay + 1;
    const maxCatch = Math.max(1, Math.floor(Number(ledger.config?.maxCatchUpDays || 30)) || 30);
    const from = Math.max(start, day - maxCatch + 1);
    for (let d = from; d <= day; d += 1) this.settleLogisticsDay(d);
  }

  /**
   * 行军疲劳（模块 21）：≥100 人成建制军队连续行军累积疲劳并掉士气（不推经济日）；
   * <100 人小股部队免疫；主动扎营休息清除疲劳。按实际位移差分统计，避免传送误判。
   */
  _updateMarchFatigue() {
    const ledger = this.scene.foodLedgerSystem;
    const cfg = ledger?.config?.marchFatigue || null;
    if (!cfg || !this.system) return;
    const minTroops = Math.max(1, Number(cfg.minTroops ?? 100));
    const distPerStage = Math.max(100, Number(cfg.distancePerStage ?? 1200));
    const drain = Math.max(0, Number(cfg.moraleDrainPerStage ?? 2));
    this._marchPrevPositions = this._marchPrevPositions || new Map();
    for (const state of this.system.listUnits()) {
      if (!state || state.kind !== 'army') continue;
      const pos = state.position;
      const prev = this._marchPrevPositions.get(state.id);
      this._marchPrevPositions.set(state.id, pos ? { x: pos.x, y: pos.y } : null);
      const troops = Math.max(0, Number(state.manpower) || 0);
      if (troops < minTroops) {
        if (state.marchFatigueDistance) state.marchFatigueDistance = 0;
        state.marchFatigueStage = 0;
        continue;
      }
      const isCamping = String(state.order?.type || state.order?.order || '') === 'camp';
      if (!pos || !prev || isCamping) continue;
      const moved = Math.hypot(Number(pos.x) - Number(prev.x), Number(pos.y) - Number(prev.y));
      if (!Number.isFinite(moved) || moved <= 0.5 || moved > 2000) continue; // 原地/传送不计
      const nextDist = Number(state.marchFatigueDistance || 0) + moved;
      state.marchFatigueDistance = nextDist;
      const stage = Math.floor(nextDist / distPerStage);
      const prevStage = Math.floor(Number(state.marchFatigueStage || 0));
      if (stage > prevStage) {
        state.marchFatigueStage = stage;
        state.morale = Math.max(0, Math.min(100, Number(state.morale ?? 80) - (stage - prevStage) * drain));
        ledger.registerArmy({ id: state.id, morale: state.morale });
        this._emit('army.marchFatigue', { armyId: state.id, fatigueStage: stage, morale: state.morale });
        this.scene._showScreenTip?.(`长途行军跋涉，部队已显疲态（士气 ${Math.round(state.morale)}），请扎营休息。`, { title: '行军疲劳' });
        this._dirty = true;
      }
    }
  }

  /** 单日完整后勤结算（供帧轮询漏日补结与 advanceDays 逐日调用；各子账 settledDay 幂等）。 */
  settleLogisticsDay(targetDay) {
    const ledger = this.scene.foodLedgerSystem;
    if (!ledger?.armies || !this.system) return null;
    const day = Math.max(1, Math.floor(Number(targetDay) || this._day()));
    this._supplyMoraleDay = Math.max(Number(this._supplyMoraleDay || 0), day);
    this.scene.syncCityFarmFields?.(day);
    // D6：逃脱武将经过配置的脱离天数后恢复为可归队状态；不自动复位原军团主将。
    const recovered = this.scene.prisonerSystem?.recoverEscapedHeroes?.({ day });
    if (recovered?.recovered?.length > 0) {
      this.scene.syncFoodLedgerArmies?.();
      this.scene.syncWarLogisticsState?.();
      this.requestPersist();
    }
    // 场景运行中新成的军不在账本（账本只在装配时从 armyStates 快照初始化）——按现状幂等补登
    for (const state of this.system.listUnits()) {
      if (state.kind !== 'army' || state.prisonerEscort === true) continue;
      const squad = this._playerSquadFor(state);
      const totalTroops = squad ? squad.getTroops() : null;
      if (squad) {
        // 玩家军团：战术名册 + 后备是总兵力事实源，日结前覆盖后勤镜像，
        // 防止场景阵亡/补员后仍按旧 manpower 计粮、计逃散。
        state.manpower = totalTroops;
        if (state.initialManpower == null) state.initialManpower = totalTroops;
        this._syncPlayerRosterProjection(state);
      }
      if (!ledger.armies.has(String(state.id))) {
        const alive = totalTroops ?? (Array.isArray(state.roster?.unitIds)
          ? state.roster.unitIds.length
          : Math.max(0, Math.floor(Number(state.roster?.count) || 0)));
        const food = Number(state.supply?.food);
        ledger.registerArmy({
          id: state.id,
          roster: this._playerRosterForLedger(state, alive),
          manpower: alive,
          initialManpower: state.initialManpower ?? alive,
          morale: state.morale,
          factionId: state.factionId,
          supply: { food: Number.isFinite(food) ? Math.max(0, food) : 0 }
        });
      } else if (squad) {
        ledger.registerArmy({
          id: state.id,
          roster: this._playerRosterForLedger(state, totalTroops),
          manpower: totalTroops,
          initialManpower: state.initialManpower ?? undefined
        });
      }
    }
    // 粮田日结前置（20 文档 §3.4「先收后支」）：当天屯田产出先入目标粮仓，随后军团日结/自动输送才能吃到；
    // 逐田 settledDay 幂等不变。梯度损耗仍在 settleDay 之后执行，当天新收粮不被当天烂掉。
    ledger.settleFields?.({ day });
    // M4 城池内政日结（先收后支：在军团日耗/营耗之前）：剧情损毁联动 → 归属对齐 → 城池日结 → 落 locationStates 与 warState 镜像
    const cityAdmin = this.scene?.cityAdministrationService || null;
    if (cityAdmin && typeof cityAdmin.settleDay === 'function') {
      const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
      cityAdmin.applyStoryDamageLinks?.(story);
      cityAdmin.alignFollowHostOwners?.();
      cityAdmin.settleDay({ day });
      if (typeof cityAdmin.commitCities === 'function') cityAdmin.commitCities();
      this.scene.syncWarLogisticsState?.();
    }
    // 9A 日结：日耗/断粮四档状态机/士气衰减/逃散散兵池（账本是 supply/morale 单一事实源）
    const settlementResults = ledger.settleDay({ day });
    // 留守兵断粮严格逃散提示（跟随规模调编留在据点的人同样严格执行断粮规则）
    for (const gr of Array.isArray(settlementResults?.campGarrisons) ? settlementResults.campGarrisons : []) {
      if (gr && Number(gr.lost) > 0) {
        this.scene._showScreenTip?.(`留守据点粮仓断粮，驻守兵逃散 ${gr.lost} 人（余 ${gr.count} 人）！`, { title: '军粮断炊' });
      }
    }
    // 逃散从后勤 manpower 扣减后，必须同步回玩家 reserve/名册，否则下一帧对账会把逃散加回来。
    for (const result of Array.isArray(settlementResults?.armies) ? settlementResults.armies : []) {
      if (!result || result.skipped === true || !(Number(result.lost) > 0)) continue;
      const state = this.system.getUnit?.(result.armyId);
      if (!state) continue;
      const squad = this._playerSquadFor(state);
      if (!squad) continue;
      const loss = squad.applyStrategicLosses(result.lost, {
        protectedIds: this._protectedSoldierIds()
      });
      for (const entityId of loss.unitIds) this._removeStrategicSoldier(entityId);
      if (loss.applied > 0) {
        this.scene.companionSquadFlow?.requestPersist?.();
        this._syncPlayerRosterProjection(state);
        state.manpower = squad.getTroops();
        ledger.registerArmy({
          id: state.id,
          manpower: state.manpower,
          roster: this._playerRosterForLedger(state, state.manpower)
        });
      }
    }
    // P2：俘虏断粮逃逸/死亡。severity 用断粮天数，状态 empty/collapse 才处理。
    for (const result of Array.isArray(settlementResults?.armies) ? settlementResults.armies : []) {
      if (!result || result.skipped === true) continue;
      const state = this.system.getUnit?.(result.armyId);
      if (!state) continue;
      if (result.state === 'empty' || result.state === 'collapse') {
        const severity = Math.max(1, Math.floor(Number(state.supply?.emptyDays) || 1));
        const starved = this.scene.prisonerSystem?.settleStarvation?.(result.armyId, { severity, day });
        if (starved && (starved.escaped > 0 || starved.dead > 0)) {
          this._emit('prisoner.starvationSettled', { armyId: result.armyId, day, ...starved });
        }
      }
      // AI 军团监狱：每 30 游戏日招降一轮，三轮后出售（玩家军团不自动处理）。
      const isAi = state.control === 'ai' || state.ai === true || state.factionId !== 'yellow_turban';
      if (isAi) {
        const prisoners = this.scene.prisonerSystem;
        prisoners?.settlePrisonDay?.(result.armyId, { day });
        // P3：随军未入狱的 AI 俘虏（押送队创建失败/尚未派出）每日重试派送。
        const pool = prisoners?.getPool?.(result.armyId) || null;
        if (pool && pool.count > 0 && !pool.prisonCityId) {
          const hasEscort = (prisoners.listEscorts?.() || [])
            .some(escort => String(escort.ownerArmyId) === String(result.armyId) && escort.status === 'marching');
          if (!hasEscort) prisoners.settleAiAfterBattle?.(result.armyId, { day });
        }
      }
    }
    // 城市监狱统一月切：玩家池只自动招兵、永不出售；AI 池保留三轮出售。
    if (this.scene.prisonerSystem?.settleAllPrisons) {
      this.scene.prisonerSystem.settleAllPrisons({
        day,
        playerFactionId: this.scene.prisonerSystem.config?.playerFactionId || 'yellow_turban',
        resolvePlayerArmy: () => this.scene.playerArmyId
          || this.scene.companionSquadSystem?.getArmyId?.() || null
      });
      this.scene.companionSquadFlow?.requestPersist?.();
    }
    // 草料日结（第 7 批遗留）：战马每匹日耗随身草料，连续缺草马匹离队（PlayerConvoyFlow）
    this.scene.s02ArmyRescueCoordinator?.playerConvoy?.settleForageDay?.({ day });
    // 军营梯度损耗（通缩阀门④，20 文档 §4.3）：按可支撑日耗天数分级追加损耗，逐仓幂等 spoiledDay
    ledger.settleCampSpoil?.({ day });
    // 账本 → armyStates 回写（supply/morale/manpower；军团运行态随下一帧入档）
    this.scene.syncFoodLedgerArmies?.();
    this.scene.syncWarLogisticsState?.();
    this.requestPersist();
    // 溃散：士气跌破阈值 → 强制撤退（撤向最近己方城/营节点；无路可撤就地溃散清指令）
    const threshold = Math.max(0, Number(ledger.config?.mutinyMorale ?? 15));
    for (const state of this.system.listUnits()) {
      if (state.kind !== 'army' || !state.order) continue;
      if (Number(state.morale) > threshold) continue;
      this._forceMutinyRetreat(state);
    }
    return settlementResults;
  }

  /** 溃散强制撤退：优先撤向最近己方城/营节点（逻辑路线）；无路可撤清指令就地溃散。 */
  _forceMutinyRetreat(state) {
    const layer = this._routeLayer();
    const factionId = state.factionId;
    let retreatNode = null;
    if (layer) {
      const attach = layer.findNearestNode?.(state.position) || null;
      for (const node of layer.nodes?.values?.() || []) {
        if (!node?.id || (node.kind !== 'city' && node.kind !== 'camp')) continue;
        const owner = layer.getOwner(String(node.id));
        if (owner == null || (factionId != null && String(owner) !== String(factionId))) continue;
        const x = Number(node.position?.x);
        const y = Number(node.position?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const distance = Math.hypot(x - Number(state.position?.x), y - Number(state.position?.y));
        if (!retreatNode || distance < retreatNode.distance) {
          retreatNode = { id: String(node.id), distance };
        }
      }
      if (retreatNode) {
        const fromId = attach?.nodeId ? String(attach.nodeId) : null;
        const path = fromId && fromId !== retreatNode.id
          ? layer.shortestPath(fromId, retreatNode.id)
          : { ok: true, nodeIds: fromId ? [fromId] : [], edgeIds: [] };
        if (path?.ok && Array.isArray(path.nodeIds) && path.nodeIds.length >= 1) {
          const nodeIds = path.nodeIds.map(String);
          state.route = nodeIds.length >= 2
            ? this._buildRoute({ nodeIds, edgeIds: (path.edgeIds || []).map(String) })
            : null;
          state.order = {
            type: 'move',
            target: { nodeId: retreatNode.id },
            state: 'executing',
            progress: 0,
            totalDistance: state.route?.totalDistance ?? null,
            issuedAt: this.now(),
            forced: 'mutiny'
          };
          this._emit('army.mutiny', { unitId: state.id, morale: state.morale, retreatTo: retreatNode.id });
          return;
        }
      }
    }
    state.order = null;
    state.route = null;
    this._emit('army.mutiny', { unitId: state.id, morale: state.morale, retreatTo: null });
  }

  _day() {
    if (typeof this.system?.getDay === 'function') return Number(this.system.getDay()) || 1;
    return 1;
  }

  _routeLayer() {
    return this.scene.worldRouteLayer || null;
  }

  _emit(event, payload) {
    if (typeof this.system?._emit === 'function') this.system._emit(event, payload);
  }

  _blackboard() {
    return this.scene.gameLoader?.blackboard || null;
  }

  _restoreFromBlackboard() {
    if (this._restored) return;
    this._restored = true;
    const board = this._blackboard();
    const armyStates = board?.get?.('armyStates');
    if (!armyStates || typeof armyStates !== 'object') return;
    const units = Object.entries(armyStates)
      .filter(([, state]) => state && typeof state === 'object')
      .map(([id, state]) => ({ id, ...state }));
    if (units.length === 0) return;
    const restored = this.system.restore({ schemaVersion: 1, units, deployLocks: [] });
    if (!restored.ok) return;
    // 旧档迁移：玩家军团的总兵力以前只存在于 companionSquad.reserve + unitIds。
    // 此处只补 manpower 镜像，不改 roster；下一帧 syncArmies 会再次按真实名册校准。
    let migratedManpower = false;
    const playerState = this.system.getUnit?.(this.scene.playerArmyId || '');
    const playerSquad = this._playerSquadFor(playerState);
    if (playerState && playerSquad && playerState.manpower == null) {
      playerState.manpower = playerSquad.getTroops();
      if (playerState.initialManpower == null) playerState.initialManpower = playerState.manpower;
      migratedManpower = true;
    }
    this._dirty = migratedManpower;
    // 重入补算（D1）：按上次入档时间补战略刻，单次 ≤20 刻（tick 内建上限），
    // 切场景回来行军继续推进而不是静止；旧档无 meta 则跳过。
    const meta = board?.get?.('armyStatesMeta');
    const lastTickAt = Number(meta?.lastTickAt);
    const now = this.now();
    if (Number.isFinite(lastTickAt) && lastTickAt > 0 && now > lastTickAt) {
      const elapsed = Math.min(now - lastTickAt, this.system.config.tickMs * 20);
      if (elapsed > 0) {
        this._catchUpSteps = this.system.tick(elapsed).steps;
      }
    }
    this._lastTickAt = now;
  }

  _persist() {
    this._dirty = false;
    const board = this._blackboard();
    if (!board?.get || !board?.set) return;
    const snapshot = this.system.serialize();
    const armyStates = {};
    for (const unit of snapshot.units) armyStates[unit.id] = unit;
    board.set('armyStates', armyStates);
    board.set('armyStatesMeta', {
      lastTickAt: Number.isFinite(this._lastTickAt) ? this._lastTickAt : this.now(),
      schemaVersion: snapshot.schemaVersion
    });
  }
}

export default SceneArmyOrderFlow;
