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

import { ProspectSurveyService } from '../../../src/systems/ProspectSurveyService.js';
import { resolveCommandRoute } from '../../../src/systems/CommandIntentRouter.js';
import { getArmyCommandLabel, resolveArmyCommandHint } from '../../../src/systems/ArmyCommandCatalog.js';
import { FramePhase } from '../../../src/core/scene/GameSceneRuntime.js';

/**
 * ResourceSurveyFlow - 勘探经济 M2 领域 Flow 接线层
 *
 * 职责边界：
 * - 持有纯逻辑 ProspectSurveyService 并注入真实执行者位置/粮账扣减/战略行军（九键 move/defend）/
 *   指针移动/事件发布与教程信号适配器；
 * - 适配 CommandIntentRouter 'army.survey' 路由产物（surveyOrder）与场景地面点选模式；
 * - 向 CampSitePanel / LegionPanel / WorldMapPanel 提供只读快照与标记 provider，不修改九键军令表。
 */
export class ResourceSurveyFlow {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.veinLedger = options.veinLedger || scene._getVeinLedgerService?.() || scene.veinLedgerService || null;
    this._uiPersonalSurvey = options.personalSurveyDefault === true;
    this._pendingScenePick = null;
    this._worldInputRuntime = null;
    this._offWorldInput = null;
    this._previewCache = { at: 0, wx: NaN, wy: NaN, sceneId: null, preview: null };

    const hinterlandSites = scene.gameLoader?.project?.cityAdmin?.hinterlandSites || [];
    this.service = new ProspectSurveyService({
      veinLedger: this.veinLedger,
      prospecting: scene.gameLoader?.project?.resourceDeposits?.prospecting || null,
      hinterlandSites,
      getStoryState: () => scene.gameLoader?.blackboard?.get?.('storyState') || {},
      commitStoryState: next => { scene.gameLoader?.blackboard?.set?.('storyState', next); },
      publishApplicationEvent: (type, payload, meta) => this._publishEvent(type, payload, meta),
      notifyTutorial: (signal, payload) => this._notifyTutorial(signal, payload),
      getCurrentDay: () => Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
      getExecutorPosition: rt => this._getExecutorWorldPosition(rt),
      isExecutorValid: rt => this._checkExecutorValid(rt),
      isExecutorInCombat: rt => this._isExecutorInCombat(rt),
      isExecutorCombatOrStoryLocked: rt => this._isExecutorCombatOrStoryLocked(rt),
      isExecutorOrderReplaced: rt => this._isExecutorOrderReplaced(rt),
      resolveSceneIdAtWorld: (wx, wy) => this.resolveSceneIdAtWorld(wx, wy),
      consumeSurveyFood: req => this._consumeSurveyFood(req),
      moveExecutorTo: rt => this._moveExecutorTo(rt),
      holdExecutor: rt => this._holdExecutor(rt),
      releaseExecutorHold: rt => this._releaseExecutorHold(rt),
      onFeedback: (text, meta) => this._onFeedback(text, meta)
    });

    // 已探明事实更新后地图标记立即可见（provider 内部 O(1) 脏引用检查缓存）
    this._ensureWorldInputHook();
    void this._rehydratePlacementsAfterLoad();
  }

  _getFoodLedger() {
    return this.scene.foodLedgerSystem || this.scene.context?.services?.foodLedger || null;
  }

  _showTip(text, title = '勘探') {
    if (!text) return;
    this.scene._showScreenTip?.(String(text).replace(/\n/g, ' '), { title });
  }

  _onFeedback(text, meta = {}) {
    this.scene._showScreenTip?.(text, { title: '勘探' });
    void meta;
  }

  _publishEvent(type, payload, { operationId, sceneId } = {}) {
    const fn = this.scene.publishApplicationEvent
      ? this.scene.publishApplicationEvent.bind(this.scene)
      : null;
    if (!fn) return { ok: false, code: 'applicationEventUnavailable' };
    return fn(type, payload, { operationId, sceneId: sceneId || this.scene.currentSceneId });
  }

  _notifyTutorial(signal, payload) {
    const tutorialFlow = this.scene.context?.services?.tutorialFlow
      || this.scene._tutorialFlow
      || this.scene.tutorialFlow;
    tutorialFlow?.notify?.(signal, payload);
  }

  /** 揭示后刷新当前场景 placement（统一走 PlacementsRuntime.spawn({ placementIds }) + 账本对齐）。 */
  revealAndRefresh(depositIds, { operationId, source = 'external' } = {}) {
    return this.veinLedger?.revealAndRefresh?.(depositIds, { operationId, source }) || { ok: false, code: 'veinLedgerUnavailable' };
  }

  async _rehydratePlacementsAfterLoad() {
    try {
      await this.scene._worldLoadPromise;
      this.veinLedger?.refreshWorldOffsets?.();
      this.veinLedger?.alignLoadedProspectedEntities?.();
    } catch (_) { /* 世界加载失败由场景主链报告 */ }
  }

  // ─── 坐标与执行者解析（世界坐标统一口径） ──────────────────

  getSceneOffset(sceneId) {
    return this.scene._worldLoadResult?.worldIndex?.getOffset?.(sceneId)
      || this.scene._worldIndex?.getOffset?.(sceneId)
      || { x: 0, y: 0 };
  }

  /** worldIndex 网格反查 (worldX, worldY) 所属场景 sceneId（不可通行/空格无 sceneId 时回退 null）。 */
  resolveSceneIdAtWorld(worldX, worldY) {
    const wx = Number(worldX);
    const wy = Number(worldY);
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return null;
    const index = this.scene._worldLoadResult?.worldIndex || this.scene._worldIndex || null;
    if (index) {
      try {
        const region = index.getRegion?.(0) || null;
        const cw = Number(region?.chunkWidth) || 1280;
        const ch = Number(region?.chunkHeight) || 720;
        const row = Math.floor(wy / ch);
        const col = Math.floor(wx / cw);
        const cell = (region && index.getCell?.(region.id, row, col))
          || index.getGlobalCells?.(row, col, { includeEmpty: true })?.[0]
          || null;
        const sceneId = cell?.sceneId || null;
        if (sceneId && index.isLoadable) {
          if (index.isLoadable(sceneId) === false) return null;
        }
        if (sceneId) return sceneId;
      } catch (_) { /* 回退当前场景 */ }
    }
    // 无世界索引（纯局部场景测试）时回退当前场景
    return this.scene.currentSceneId || null;
  }

  resolvePlayerArmyId() {
    const scene = this.scene;
    return scene.playerArmyId
      || scene.armyOrderSystem?.getPlayerArmyId?.()
      || scene.s02ArmyRescueCoordinator?._playerArmyId?.()
      || null;
  }

  resolveSelectedArmyId() {
    const scene = this.scene;
    return scene._selectedArmyId
      || scene.worldMapPanel?._selected?.kind === 'army' && scene.worldMapPanel?._selected?.id
      || scene.s02ArmyRescueCoordinator?._selectedArmyId
      || this.resolvePlayerArmyId();
  }

  _getExecutorWorldPosition(rt) {
    if (rt.personal) {
      const pos = this.scene.playerEntity?.getComponent?.('transform')?.position;
      return pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? { x: pos.x, y: pos.y } : null;
    }
    const state = this.scene.armyOrderSystem?.getUnit?.(rt.unitId);
    const pos = state?.position;
    if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y))) {
      return { x: Number(pos.x), y: Number(pos.y) };
    }
    return null;
  }

  _checkExecutorValid(rt) {
    const scene = this.scene;
    if (rt.personal) {
      const player = scene.playerEntity;
      if (!player || player.isDead === true || player.isSoulState === true || scene.isPlayerDowned?.() === true) {
        return { ok: false, code: 'unitLost', hint: '主角当前无法执行勘探' };
      }
      return { ok: true };
    }
    const unit = scene.armyOrderSystem?.getUnit?.(rt.unitId);
    if (!unit) {
      if (!scene.armyOrderSystem?.getUnit) return { ok: true };
      return { ok: false, code: 'unitLost', hint: '未找到该军团' };
    }
    if (unit.status === 'destroyed' || unit.status === 'routed' || unit.captured === true) {
      return { ok: false, code: 'unitLost', hint: '该军团已溃散或被俘，无法勘探' };
    }
    const manpower = Number(unit.manpower ?? unit.troops);
    if (Number.isFinite(manpower) && manpower <= 0) {
      return { ok: false, code: 'unitLost', hint: '该军团兵力已尽，无法勘探' };
    }
    if (unit.siege) {
      return { ok: false, code: 'siegeInProgress', hint: '围城中的军团无法抽身勘探' };
    }
    return { ok: true };
  }

  _isExecutorInCombat(rt) {
    const scene = this.scene;
    if (scene.battleSystem?.state === 'active' || scene.combatSystem?.state === 'active') {
      return true;
    }
    if (rt.unitId && scene.armyOrderSystem?.getUnit?.(rt.unitId)?.deployment?.lockedBattleId) return true;
    return false;
  }

  _isExecutorCombatOrStoryLocked(rt) {
    // 远勘进行中被强制卷入战斗或主角剧情硬锁死则中断（普通对话/采集不算战斗硬锁）
    if (this.scene.battleSystem?.state === 'active' && (rt.personal || rt.sceneId === this.scene.currentSceneId)) {
      return true;
    }
    if (rt.personal && this.scene.playerEntity?.isDead === true) return true;
    return false;
  }

  _isExecutorOrderReplaced(rt) {
    if (!rt.unitId || rt.personal) return false;
    const order = this.scene.armyOrderSystem?.getUnit?.(rt.unitId)?.order || null;
    if (!order) {
      // 行军半路（尚未进入目标圈）order 被清空 = 玩家点了「取消军令」→ 判 orderReplaced；
      // 已在圈内停下（distance <= radius）属于自然抵达，不误判，交由相位切换进入 surveying。
      if (rt.phase === 'marching' && Number.isFinite(rt.lastDistance) && rt.lastDistance > rt.radius) return true;
      return false;
    }
    const expected = rt.phase === 'surveying' ? 'defend' : 'move';
    if (order.type !== expected) return true;
    // 同类型但目标点被外部改成远离本勘探圆心的新行军点：视为改令
    if (rt.phase === 'marching' && order.target && Number.isFinite(Number(order.target.x))) {
      const d = Math.hypot(Number(order.target.x) - rt.worldX, Number(order.target.y) - rt.worldY);
      if (d > rt.radius) return true;
    }
    return false;
  }

  // ─── 粮草扣除（军团随身粮优先；personal 可回退背包粮食；不远程扣营仓） ──

  _consumeSurveyFood({ unitId, personal, foodCost, operationId }) {
    const ledger = this._getFoodLedger();
    const cost = Math.max(0, Math.floor(Number(foodCost) || 0));
    if (cost <= 0) return { ok: true };

    const playerArmyId = this.resolvePlayerArmyId();
    const targetArmyId = unitId || (personal ? playerArmyId : null);
    const army = targetArmyId && ledger?.getArmy ? ledger.getArmy(targetArmyId) : null;
    const armyFood = Math.floor(Number(army?.supply?.food) || 0);

    if (army && armyFood >= cost) {
      const res = ledger.consume({
        campId: null, // 显式不传 campId：只扣随身粮，不自动远程扣营地仓
        armyId: targetArmyId,
        entries: { food: cost },
        operationId
      });
      if (res?.ok) return { ok: true };
      return { ok: false, code: res?.code || 'insufficientFood', hint: res?.hint || `该队伍军粮不足，派遣勘探需要 ${cost} 粮草` };
    }

    if (!personal) {
      return { ok: false, code: 'insufficientFood', hint: `该队伍军粮不足，派遣勘探需要 ${cost} 粮草（请先调拨随身粮，不自动扣营仓）` };
    }

    // 主角亲往且军团随身粮不足（或无军团随身粮）：回退扣背包 resource.food
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    const tx = this.scene.inventoryTransactions || this.scene.context?.services?.inventoryTransactions || null;
    if (inventory?.getItemCount?.('resource.food') >= cost && tx?.commit) {
      const removal = tx.commit({
        type: 'remove',
        inventory,
        itemId: 'resource.food',
        quantity: cost,
        allowPartial: false,
        operationId
      });
      if (removal?.ok) return { ok: true };
    }
    return {
      ok: false,
      code: 'insufficientFood',
      hint: `随身军粮不足，派遣勘探需要 ${cost} 粮草（军团随身粮或背包粮食）`
    };
  }

  // ─── 行军与驻留（复用既有九键 move / defend，绝不新增 ARMY_ORDER_TYPES） ──

  _issueStrategicOrder(unitId, orderType, target, operationId) {
    const system = this.scene.armyOrderSystem;
    if (system?.issueOrder) {
      return system.issueOrder({ unitId, order: orderType, target, operationId });
    }
    return { ok: false, code: 'armyOrderSystemUnavailable' };
  }

  _moveExecutorTo(rt) {
    if (rt.personal) {
      this._setPlayerPointerGoal(rt.worldX, rt.worldY);
      return { ok: true };
    }
    if (!rt.unitId) return { ok: false, code: 'unitRequired' };
    const result = this._issueStrategicOrder(
      rt.unitId, 'move',
      { x: rt.worldX, y: rt.worldY },
      `survey:march:${rt.surveyId}`
    );
    if (result?.ok === false) {
      // 离逻辑道路较远的目标尝试经权威网关 unit.order 正规化（与大地图十字选点行军完全同路）
      const gateway = this.scene.sceneRuntime?.commandGateway;
      if (gateway?.execute) {
        return gateway.execute({
          intentType: 'unit.order',
          actorRef: 'resource-survey',
          operationId: `survey:march:${rt.surveyId}`,
          payload: { unitId: rt.unitId, order: 'move', target: { x: rt.worldX, y: rt.worldY } }
        });
      }
    }
    return result;
  }

  _holdExecutor(rt) {
    if (rt.personal || !rt.unitId) return;
    this._issueStrategicOrder(rt.unitId, 'defend', null, `survey:hold:${rt.surveyId}`);
  }

  _releaseExecutorHold(rt) {
    // 部队保持当前原地驻守待命（defend 为 persistent，不自动开矿、不自动回城、不再改令）；
    // 主角保持自由控制（不触碰玩家移动输入锁）。
    void rt;
  }

  _setPlayerPointerGoal(worldX, worldY) {
    try {
      const player = this.scene.playerEntity;
      const movementSystem = this.scene.movementSystem;
      if (!player || !movementSystem) return false;
      if (typeof movementSystem._setPointerNavigationIntent === 'function') {
        movementSystem._setPointerNavigationIntent(player, { x: worldX, y: worldY });
      }
      // 尝试按现有点地寻路算法生成 path 交给 movement.setPath（失败仅提示玩家手动前往，不锁输入）
      const pathfinding = movementSystem.pathfindingSystem;
      const transform = player.getComponent?.('transform');
      const movement = player.getComponent?.('movement');
      if (pathfinding?.findPath && transform?.position && typeof movement?.setPath === 'function') {
        const start = { x: transform.position.x, y: transform.position.y };
        const goal = { x: worldX, y: worldY };
        const margin = Math.max(256, Math.hypot(goal.x - start.x, goal.y - start.y) * 0.4);
        const path = pathfinding.findPath({
          start,
          goal,
          bounds: {
            minX: Math.min(start.x, goal.x) - margin,
            minY: Math.min(start.y, goal.y) - margin,
            maxX: Math.max(start.x, goal.x) + margin,
            maxY: Math.max(start.y, goal.y) + margin
          },
          isBlocked: () => false,
          cellSize: movementSystem.pathfindingCellSize || 32,
          maxVisited: 2000,
          allowDiagonal: true
        });
        if (Array.isArray(path) && path.length > 0) movement.setPath(path);
      }
      return true;
    } catch (error) {
      console.warn('[ResourceSurveyFlow] 主角移动目标设置失败（可手动前往目标圈）', error);
      return false;
    }
  }

  // ─── 路由入口（CommandIntentRouter → surveyOrder） ─────────

  /** 接收 CommandIntentRouter executor='surveyOrder' 的 route.payload 并执行。 */
  startSurveyFromRoute(routePayload = {}) {
    const route = routePayload.executor === 'surveyOrder'
      ? routePayload
      : { ok: true, executor: 'surveyOrder', payload: routePayload };
    const p = route.payload || {};
    let worldX = Number(p.worldX);
    let worldY = Number(p.worldY);
    let sceneId = p.sceneId || null;
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) {
      const x = Number(p.x);
      const y = Number(p.y);
      if (p.targetDomain === 'scenePoint') {
        // 入口适配层：scenePoint 局部坐标 → 世界全局坐标（M2 §2.3 强制契约）
        sceneId = sceneId || this.scene.currentSceneId || null;
        const offset = this.getSceneOffset(sceneId);
        worldX = x + (offset.x || 0);
        worldY = y + (offset.y || 0);
      } else {
        // mapPoint 本身即世界全局坐标，直接传入
        worldX = x;
        worldY = y;
      }
    }
    return this.startSurveyAtWorld({
      worldX,
      worldY,
      sceneId,
      targetDomain: p.targetDomain || 'mapPoint',
      unitId: p.unitId ? String(p.unitId) : null,
      personal: p.personal === true
    });
  }

  startSurveyAtWorld({ worldX, worldY, sceneId = null, targetDomain = 'mapPoint', unitId = null, personal = false } = {}) {
    const result = this.service.startSurvey({
      intentTarget: { targetDomain, worldX, worldY, sceneId },
      unitId: personal ? null : (unitId || null),
      personal: personal === true
    });
    if (!result.ok) {
      this._showTip(result.hint || '当前无法执行勘探');
    } else {
      const label = getArmyCommandLabel('survey');
      this._showTip(`${label}已派遣（耗 ${result.order?.foodCost ?? this.service.prospecting.surveyFoodCost} 粮草），抵达目标圈后驻扎 ${this.service.prospecting.surveySeconds} 秒完成。`, label);
    }
    return result;
  }

  /** UI「勘探」意图统一入口（与大地图指令环共用 intent 'army.survey' 与路由器）。 */
  dispatchSurveyIntent({ unitId = null, personal = false, targetDomain = 'mapPoint', x, y } = {}) {
    const route = resolveCommandRoute({
      intent: 'army.survey',
      unitId: personal ? null : unitId,
      ...(personal ? { personal: true } : {}),
      target: { domain: targetDomain, x, y }
    });
    if (!route.ok) {
      this._showTip(route.message || '勘探目标无效');
      return route;
    }
    return this.startSurveyFromRoute(route);
  }

  // ─── 场景地面选点模式（LegionPanel「勘探」按钮点击后点选地面目标） ──

  _ensureWorldInputHook() {
    const runtime = this.scene.sceneRuntime;
    if (!runtime || this._worldInputRuntime === runtime) return;
    if (typeof runtime.onFramePhase === 'function') {
      this._worldInputRuntime = runtime;
      this._offWorldInput = runtime.onFramePhase(
        FramePhase.AFTER_SCENE,
        () => this._handleSurveyPickWorldInput(),
        'resourceSurveyWorldInput'
      );
    }
  }

  enterSceneSurveyPickMode({ unitId = null, personal = false } = {}) {
    const resolvedUnit = unitId ? String(unitId) : (this.resolveSelectedArmyId() || null);
    const usePersonal = personal === true || !resolvedUnit;
    this._pendingScenePick = { unitId: usePersonal ? null : resolvedUnit, personal: usePersonal };
    this._ensureWorldInputHook();
    const hint = resolveArmyCommandHint('survey');
    this._showTip(`${hint}（左键点地面确认目标，右键取消；派遣方式：${usePersonal ? '主角亲往' : '当前队伍'}）`, getArmyCommandLabel('survey'));
    return { ok: true, pending: { ...this._pendingScenePick } };
  }

  cancelSceneSurveyPickMode() {
    if (!this._pendingScenePick) return false;
    this._pendingScenePick = null;
    return true;
  }

  _handleSurveyPickWorldInput() {
    const pending = this._pendingScenePick;
    if (!pending) return false;
    const scene = this.scene;
    const mouse = scene.inputManager?.mouse;
    const camera = scene.camera;
    if (!mouse || !camera?.screenToWorld) return false;

    const elements = scene.uiClickHandler?.uiElements || [];
    for (const el of elements) {
      if (el?.visible === true && Number.isFinite(el.x) && Number.isFinite(el.width)
        && mouse.x >= el.x && mouse.x <= el.x + el.width
        && mouse.y >= el.y && mouse.y <= el.y + el.height) {
        return false; // 点击落在 UI 面板上不当地面选点
      }
    }

    if (mouse.clicked === true && mouse.clickedButton === 0 && mouse.dragged !== true) {
      mouse.clicked = false;
      mouse.clickedButton = -1;
      const world = camera.screenToWorld(mouse.x, mouse.y);
      this._pendingScenePick = null;
      if (!world) return true;
      this.startSurveyAtWorld({
        worldX: Number(world.x),
        worldY: Number(world.y),
        targetDomain: 'mapPoint',
        unitId: pending.unitId,
        personal: pending.personal
      });
      return true;
    }
    if (mouse.clicked === true && mouse.clickedButton === 2) {
      mouse.clicked = false;
      mouse.clickedButton = -1;
      this._pendingScenePick = null;
      this._showTip('已取消勘探选点');
      return true;
    }
    return false;
  }

  // ─── 初勘（落营自动 + 旧营手动补勘）与面板快照 ──────────────

  commitCampInitialProspect(campId, { worldPos = null } = {}) {
    const foundation = this.scene.campFoundation || this.scene.s02ArmyRescueCoordinator?.campFoundation || null;
    const cid = campId || foundation?.campId || null;
    if (!cid) return { ok: false, code: 'campIdRequired' };
    let wx = Number(worldPos?.x);
    let wy = Number(worldPos?.y);
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
      const center = foundation?.getCampCenter?.() || worldPos;
      wx = Number(center?.x);
      wy = Number(center?.y);
    }
    const sceneId = foundation?.scene?.currentSceneId || this.resolveSceneIdAtWorld(wx, wy) || this.scene.currentSceneId || null;
    const result = this.service.commitCampInitialProspect(cid, {
      sceneId: sceneId || (wx != null ? this.resolveSceneIdAtWorld(wx, wy) : null),
      worldX: wx,
      worldY: wy
    });
    if (result.ok && !result.idempotent && result.summaryText) {
      this._showTip(result.summaryText, '营地初勘');
    } else if (!result.ok) {
      this._showTip(result.hint || '初勘未能完成，请稍后再试', '营地初勘');
    }
    return result;
  }

  getSiteSurveyPreview(input) {
    return this.service.getSiteSurveyPreview(input);
  }

  /** 地面预览圈方位点查询（与 CampSitePanel 同一节流缓存：位移 >32px 或间隔 ≥150ms 才重算）。 */
  getCachedWorldSurveyPreview(wx, wy) {
    const sceneId = this.scene.currentSceneId || this.resolveSceneIdAtWorld(wx, wy) || null;
    const offset = this.getSceneOffset(sceneId);
    const now = Date.now();
    const c = this._previewCache;
    if (c.preview && Math.hypot(wx - c.wx, wy - c.wy) <= 32 && now - c.at < 150) {
      return c.preview;
    }
    const preview = this.service.getSiteSurveyPreview({
      sceneId,
      localX: wx - (offset.x || 0),
      localY: wy - (offset.y || 0)
    });
    c.at = now;
    c.wx = wx;
    c.wy = wy;
    c.sceneId = sceneId;
    c.preview = preview;
    return preview;
  }

  getCampSurveyUiSnapshot(campId = null) {
    const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const initialDone = Boolean(campId && story.campInitialProspect?.[campId]);
    const active = this.service.getActiveSurveysSnapshot();
    const selectedUnit = this.resolveSelectedArmyId();
    const personalMode = this._uiPersonalSurvey || !selectedUnit;
    return {
      initialDone,
      initialButtonLabel: initialDone ? '已完成初勘' : '勘察周边',
      surveyLabel: getArmyCommandLabel('survey'),
      surveyHint: resolveArmyCommandHint('survey'),
      foodCost: Number(this.service.prospecting.surveyFoodCost) || 0,
      personalMode,
      dispatchModeLabel: `派遣：${personalMode ? '主角亲往' : '当前队伍'}`,
      cancelLabel: '取消勘探',
      cancelNote: '中途撤回不退粮草',
      active
    };
  }

  toggleSurveyDispatchMode() {
    const selectedUnit = this.resolveSelectedArmyId();
    if (!selectedUnit) {
      this._uiPersonalSurvey = true;
      this._showTip('当前没有可派遣军团，默认由主角亲往勘探。', '勘探');
      return { ok: true, personalMode: true };
    }
    this._uiPersonalSurvey = !this._uiPersonalSurvey;
    return { ok: true, personalMode: this._uiPersonalSurvey };
  }

  getResourceMapMarkers() {
    return this.service.getResourceMapMarkers();
  }

  getActiveSurveysSnapshot() {
    return this.service.getActiveSurveysSnapshot();
  }

  flushProgressToBlackboard() {
    return this.service.flushProgressToBlackboard();
  }

  update(deltaTime = 0) {
    this.service.update(deltaTime);
  }

  /** 命令入口（scenario.command / resource.survey.* 与触发器共用）。 */
  executeCommand(command, params = {}, context = {}) {
    const operationId = params.operationId || context.operationId || null;
    if (command === 'resource.survey.start') {
      const personal = params.personal === true || params.mode === 'personal';
      if (Number.isFinite(Number(params.worldX)) && Number.isFinite(Number(params.worldY))) {
        return this.startSurveyAtWorld({
          worldX: Number(params.worldX),
          worldY: Number(params.worldY),
          sceneId: params.sceneId || null,
          targetDomain: params.targetDomain || 'mapPoint',
          unitId: personal ? null : (params.unitId || null),
          personal
        });
      }
      return this.dispatchSurveyIntent({
        unitId: personal ? null : (params.unitId || null),
        personal,
        targetDomain: params.targetDomain || (params.target?.domain) || 'mapPoint',
        x: Number(params.x ?? params.target?.x),
        y: Number(params.y ?? params.target?.y)
      });
    }
    if (command === 'resource.survey.cancel') {
      if (params.surveyId) return this.service.cancelSurvey(String(params.surveyId));
      if (params.unitId) {
        return this.service.handleExternalOrderForUnit(String(params.unitId));
      }
      let count = 0;
      for (const item of this.service.getActiveSurveysSnapshot()) {
        const r = this.service.cancelSurvey(item.surveyId);
        if (r.ok && !r.idempotent) count += 1;
      }
      return { ok: true, cancelled: count };
    }
    if (command === 'resource.revealVeins' || command === 'resource.grantVeinReport') {
      const opKey = operationId || (params.sceneId ? `grant-report:${params.sceneId}:${this.service._nowDay()}` : null);
      return this.veinLedger?.executeCommand?.(command, { ...params, operationId: params.operationId || opKey })
        || { ok: false, code: 'veinLedgerUnavailable' };
    }
    return { ok: false, code: 'unknownResourceSurveyCommand', command };
  }
}

export default ResourceSurveyFlow;
