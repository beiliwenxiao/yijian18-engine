/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { InputEventType, PointerButton, InputDevice } from '../input/InputEvent.js';
import { normalizeSceneObjectSelector, resolveSceneObjects } from './SceneObjectSelector.js';
import { createSpatialTriggerBinding } from './SpatialTriggerBinding.js';
import { resolveSceneSpatialGeometry } from './SceneSpatialGeometry.js';

const EMPTY_TARGETS = Object.freeze([]);

/** 传送点/目标点语义：目标对象带这些角色、或 ID 含出口/检查点/撤离语义时，地面绘制发光光圈。 */
const GROUND_MARKER_ROLES = new Set(['travelCheckpoint', 'travelMarker', 'rescueObjective', 'storyMarker']);
const GROUND_MARKER_ID_PATTERN = /(?:exit|checkpoint|retreat)/i;

/**
 * 场景空间触发器绑定：只处理已投影到世界坐标的 binding，行为始终由 TriggerSystem 执行。
 */
export class SceneTriggerBindingSystem {
  constructor({
    triggerSystem = null,
    getPlayer = null,
    getConditionRoot = null,
    isTutorialCompleted = null,
    resolveDynamicTarget = null,
    eventJournal = null,
    getLogicalTime = () => 0,
    logger = null,
    onPromptChange = null,
    onInteractChoices = null,
    canInteract = null,
    isCombatActive = null,
    onTravelDiscover = null,
    onTravelMenuOpen = null
  } = {}) {
    this.triggerSystem = triggerSystem;
    this.getPlayer = typeof getPlayer === 'function' ? getPlayer : () => null;
    this.getConditionRoot = typeof getConditionRoot === 'function' ? getConditionRoot : () => undefined;
    this.isTutorialCompleted = typeof isTutorialCompleted === 'function'
      ? isTutorialCompleted
      : () => false;
    this.resolveDynamicTarget = typeof resolveDynamicTarget === 'function' ? resolveDynamicTarget : null;
    this.eventJournal = eventJournal || null;
    this.getLogicalTime = typeof getLogicalTime === 'function' ? getLogicalTime : () => 0;
    this.logger = typeof logger === 'function' ? logger : null;
    this.onPromptChange = typeof onPromptChange === 'function' ? onPromptChange : null;
    // 同位置多交互候选时由场景弹出选择窗；返回 true 表示已消费本次交互
    this.onInteractChoices = typeof onInteractChoices === 'function' ? onInteractChoices : null;
    // 交互准入守卫（如对话激活时禁止交互绑定消费输入），返回 false 时 handleInteract 不命中
    this.canInteract = typeof canInteract === 'function' ? canInteract : null;
    // 战斗守卫：战斗中传送点不显示、不触发（含 enter/approach/interact 全部路径）
    this.isCombatActive = typeof isCombatActive === 'function' ? isCombatActive : null;
    // 路牌驿站（2026-12-07 巫师3式传送）：
    // - onTravelDiscover：玩家进入 travel.checkpoint 绑定范围即点亮（场景写档发现状态）；
    // - onTravelMenuOpen：E 在路牌上且存在其他已发现路牌时回调（返回 true 消费本次交互，
    //   否则回落原剧情链——首次随军直达等不受影响）。
    this.onTravelDiscover = typeof onTravelDiscover === 'function' ? onTravelDiscover : null;
    this.onTravelMenuOpen = typeof onTravelMenuOpen === 'function' ? onTravelMenuOpen : null;
    this.bindings = [];
    this.sceneObjects = [];
    this._inside = new Map();
    this._completedBindings = new Set();
    this._travelNotified = new Set();
    this._selectors = new Map();
    this._staticSpatialContexts = new Map();
    this._spatialContexts = new Map();
    /**
     * 目标几何偏移（targetId → {x,y}）：已投影 sceneObjects 坐标的整组平移量
     * （营地选址等整组平移场景用）。targetMode=id 的静态目标几何在
     * binding.anchorOffset 之外再叠加该偏移；见 setTargetOffsets。
     * @type {Map<string, {x:number, y:number}>}
     */
    this._targetOffsets = new Map();
    this._activePromptBindingId = null;
    this._disposed = false;
  }

  setTriggerSystem(triggerSystem) {
    this.triggerSystem = triggerSystem || null;
    return this;
  }

  setEventJournal(eventJournal, getLogicalTime = this.getLogicalTime) {
    this.eventJournal = eventJournal || null;
    this.getLogicalTime = typeof getLogicalTime === 'function' ? getLogicalTime : () => 0;
    return this;
  }

  setBindings(bindings = [], sceneObjects = []) {
    if (this._disposed) return this;
    const ids = new Set();
    this.sceneObjects = Array.isArray(sceneObjects) ? sceneObjects : [];
    this.bindings = (bindings || []).flatMap(rawBinding => {
      if (!rawBinding || rawBinding.type !== 'trigger' || rawBinding.enabled === false) return [];
      let binding;
      try {
        binding = createSpatialTriggerBinding(rawBinding);
      } catch (error) {
        console.warn('SceneTriggerBindingSystem: binding 无效', rawBinding?.id, error);
        return [];
      }
      if (!binding.id || !binding.triggerId || ids.has(binding.id)) {
        console.warn('SceneTriggerBindingSystem: binding.id/triggerId 缺失或 id 重复', binding.id);
        return [];
      }
      const definition = this.triggerSystem?.getById?.(binding.triggerId);
      if (definition && !this._matchesSceneEventReference(binding, definition)) {
        const expected = this._resolveFlowGroupId(definition);
        const actual = this._resolveFlowGroupId(binding);
        this.logger?.('sceneEventMismatch', binding, {
          expectedFlowGroupId: expected,
          expectedSceneEventId: expected,
          actualFlowGroupId: actual,
          actualSceneEventId: actual
        });
      }
      ids.add(binding.id);
      return [binding];
    });
    this._setActivePrompt(null);
    this._inside.clear();
    this._completedBindings.clear();
    this._selectors.clear();
    this._staticSpatialContexts.clear();
    this._spatialContexts.clear();
    for (const binding of this.bindings) {
      this._inside.set(binding.id, false);
      const selector = binding.selector || normalizeSceneObjectSelector({ sceneId: binding.sceneId });
      this._selectors.set(binding.id, selector);
      this._staticSpatialContexts.set(binding.id, this._createStaticSpatialContext(binding, selector));
    }
    return this;
  }

  /**
   * 注册「目标几何偏移」（targetId → {x,y}；世界系平移量，传 null/空对象清除）。
   * 用于整组平移已投影场景内容（营地选址等）：targetMode=id 的绑定在解析静态目标
   * 几何时把该偏移叠加到 binding.anchorOffset 上，交互命中框/提示/任务标记随之移动。
   * 立即重建全部绑定的静态空间快照并复位 inside/提示状态；不影响 _completedBindings。
   * @param {Object<string, {x:number,y:number}>|null} [offsets]
   * @returns {SceneTriggerBindingSystem}
   */
  setTargetOffsets(offsets = null) {
    if (this._disposed) return this;
    this._targetOffsets.clear();
    if (offsets && typeof offsets === 'object') {
      for (const [targetId, offset] of Object.entries(offsets)) {
        if (!offset) continue;
        const x = Number(offset.x);
        const y = Number(offset.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        this._targetOffsets.set(String(targetId), { x, y });
      }
    }
    this._spatialContexts.clear();
    this._setActivePrompt(null);
    for (const binding of this.bindings) {
      const selector = this._selectors.get(binding.id) || this._selector(binding);
      this._staticSpatialContexts.set(binding.id, this._createStaticSpatialContext(binding, selector));
      this._inside.set(binding.id, false);
    }
    return this;
  }

  /** 目标几何偏移解析：仅 targetMode=id 的 selector 按目标对象 id 查表。 */
  _targetOffsetFor(selector) {
    if (!selector || selector.mode !== 'id' || !selector.value) return null;
    if (this._targetOffsets.size === 0) return null;
    return this._targetOffsets.get(String(selector.value)) || null;
  }

  /**
   * 按 bindingId 解析绑定当前几何锚点（含目标偏移；未命中返回 null）。
   * 供任务标记等读取「绑定实际指向的位置」——不执行 trigger、不改状态。
   * @param {string} bindingId
   * @returns {{x:number, y:number}|null}
   */
  resolveBindingAnchor(bindingId) {
    if (this._disposed) return null;
    const id = String(bindingId || '').trim();
    if (!id) return null;
    const binding = this.bindings.find(entry => entry.id === id);
    if (!binding) return null;
    const geometry = this._geometry(binding, this._resolveSpatialCached(binding));
    return geometry ? { x: geometry.anchor.x, y: geometry.anchor.y } : null;
  }

  update() {
    if (this._disposed || !this.triggerSystem) return 0;
    const position = this._playerPosition();
    if (!position) return 0;
    const combatActive = this.isCombatActive?.() === true;
    this._spatialContexts.clear();
    let fired = 0;
    for (const binding of this.bindings) {
      const eventType = this._eventType(binding);
      if (eventType !== 'approach' && eventType !== 'enter' && eventType !== 'leave') continue;
      if (!this._isBindingActive(binding)) {
        this._inside.set(binding.id, false);
        continue;
      }
      // 战斗中传送点不生效：inside 置 false，脱战后重新踏入才会正常触发。
      if (combatActive && this._isTravelBinding(binding)) {
        this._inside.set(binding.id, false);
        continue;
      }
      const spatial = this._resolveSpatialCached(binding);
      const inside = this._contains(binding, position.x, position.y, false, spatial);
      const wasInside = this._inside.get(binding.id) === true;
      this._inside.set(binding.id, inside);
      if (inside && !wasInside && (eventType === 'approach' || eventType === 'enter')) {
        if (this._fire(binding, eventType, spatial)) fired++;
      } else if (!inside && wasInside && eventType === 'leave') {
        if (this._fire(binding, eventType, spatial)) fired++;
      }
    }
    // 路牌发现：进入 travel.checkpoint 范围即点亮（interact 型绑定不走上方 enter 循环）
    this._updateTravelDiscovery(position, combatActive);
    this._updatePrompt(position);
    return fired;
  }

  /**
   * 路牌发现（2026-12-07 巫师3式传送）：玩家进入 travel.checkpoint 绑定范围即上报发现
   * （场景侧写 storyState.travel.discovered 入档）；战斗中不点亮（与传送点抑制口径一致）；
   * 本侧 _travelNotified 防会话内重复上报，场景侧 facts 幂等。
   */
  _updateTravelDiscovery(position, combatActive) {
    if (typeof this.onTravelDiscover !== 'function') return;
    for (const binding of this.bindings) {
      const checkpoint = String(binding?.travel?.checkpoint || '');
      if (!checkpoint || this._travelNotified.has(checkpoint)) continue;
      if (!this._isBindingActive(binding)) continue;
      if (combatActive) continue;
      const spatial = this._resolveSpatialCached(binding);
      if (!this._contains(binding, position.x, position.y, false, spatial)) continue;
      this._travelNotified.add(checkpoint);
      this.onTravelDiscover(this._travelInteractionPayload(binding, spatial));
    }
  }

  /** 路牌交互负载（发现回调 / 菜单回调共用）。 */
  _travelInteractionPayload(binding, spatial = null) {
    const anchor = spatial?.geometry?.anchor
      || this._resolveSpatialCached(binding)?.geometry?.anchor
      || { x: Number(binding?.x) || 0, y: Number(binding?.y) || 0 };
    return Object.freeze({
      checkpoint: String(binding.travel?.checkpoint || ''),
      name: String(binding.travel?.checkpointName || binding.travel?.toSceneName || binding.name || ''),
      sceneId: binding.sceneId || null,
      toSceneId: binding.travel?.toSceneId || null,
      anchor: Object.freeze({ x: anchor.x, y: anchor.y })
    });
  }

  /** 传送点语义：带 travel 元数据的显式传送绑定（战斗中显示与触发一并抑制）。 */
  _isTravelBinding(binding) {
    return binding?.travel != null && typeof binding.travel === 'object';
  }

  _resolveSpatialCached(binding) {
    if (!this._spatialContexts.has(binding.id)) {
      this._spatialContexts.set(binding.id, this._resolveSpatialContext(binding));
    }
    return this._spatialContexts.get(binding.id);
  }

  _updatePrompt(position) {
    let bestBinding = null;
    let bestDistance = Infinity;
    for (const binding of this.bindings) {
      if (this._eventType(binding) !== 'interact' || !binding.prompt
        || this._completedBindings.has(binding.id) || !this._isBindingActive(binding)) continue;
      const definition = this.triggerSystem?.getById?.(binding.triggerId);
      if (definition?.once && this.triggerSystem.hasFiredOnce?.(binding.triggerId)) continue;
      const spatial = this._resolveSpatialCached(binding);
      if (!this._contains(binding, position.x, position.y, false, spatial)) continue;
      const distance = this._distanceSq(binding, position, spatial);
      if (distance >= bestDistance) continue;
      bestBinding = binding;
      bestDistance = distance;
    }
    this._setActivePrompt(bestBinding);
  }

  _setActivePrompt(binding) {
    const id = binding?.id || null;
    if (id === this._activePromptBindingId) return;
    this._activePromptBindingId = id;
    this.onPromptChange?.(binding?.prompt || '', binding || null);
  }

  _collectInteractCandidates(event = null) {
    if (this._disposed || !this.triggerSystem) return [];
    const player = this._playerPosition();
    if (!player) return [];
    const isPointer = event?.type === InputEventType.POINTER_DOWN
      && event.button === PointerButton.LEFT;
    const combatActive = this.isCombatActive?.() === true;
    this._spatialContexts.clear();
    return this.bindings
      .filter(binding => this._eventType(binding) === 'interact')
      .filter(binding => !(combatActive && this._isTravelBinding(binding)))
      .map(binding => ({ binding, spatial: this._resolveSpatialCached(binding) }))
      .filter(candidate => this._contains(candidate.binding, player.x, player.y, false, candidate.spatial))
      .filter(candidate => this._isBindingActive(candidate.binding))
      .filter(candidate => !this._completedBindings.has(candidate.binding.id))
      .filter(candidate => {
        const definition = this.triggerSystem?.getById?.(candidate.binding.triggerId);
        return !definition?.once || !this.triggerSystem.hasFiredOnce?.(candidate.binding.triggerId);
      })
      .filter(candidate => !isPointer || !event.world
        || this._contains(candidate.binding, event.world.x, event.world.y, true, candidate.spatial))
      .map(candidate => ({
        ...candidate,
        distanceSq: this._distanceSq(candidate.binding, player, candidate.spatial)
      }))
      .sort((left, right) => {
        const priority = (Number(right.binding.interactionPriority) || 0)
          - (Number(left.binding.interactionPriority) || 0);
        if (priority !== 0) return priority;
        const activePrompt = Number(right.binding.id === this._activePromptBindingId)
          - Number(left.binding.id === this._activePromptBindingId);
        if (activePrompt !== 0) return activePrompt;
        if (left.distanceSq !== right.distanceSq) return left.distanceSq - right.distanceSq;
        return left.binding.id.localeCompare(right.binding.id);
      });
  }

  _projectInteractCandidates(candidates) {
    return Object.freeze(candidates.map(({ binding, distanceSq }) => Object.freeze({
      bindingId: binding.id,
      triggerId: binding.triggerId,
      choiceLabel: binding.choiceLabel || '',
      interactionPriority: Number(binding.interactionPriority) || 0,
      prompt: binding.prompt || '',
      distanceSq,
      isActivePrompt: binding.id === this._activePromptBindingId
    })));
  }

  /** 返回当前玩家可执行的只读空间交互候选，并使用稳定的产品优先级排序。 */
  listInteractCandidates(event = null) {
    return this._projectInteractCandidates(this._collectInteractCandidates(event));
  }

  /** 按稳定 binding ID 重新校验空间和条件后执行，业务拒绝也保持本次交互已处理。 */
  executeInteractBinding(bindingId, event = null) {
    const id = String(bindingId || '').trim();
    const candidate = this._collectInteractCandidates(event)
      .find(item => item.binding.id === id);
    if (!candidate) {
      return Object.freeze({ handled: false, accepted: false, bindingId: id, triggerId: '' });
    }
    const accepted = this._fire(candidate.binding, 'interact', candidate.spatial) === true;
    return Object.freeze({
      handled: true,
      accepted,
      bindingId: candidate.binding.id,
      triggerId: candidate.binding.triggerId
    });
  }

  /** 处理统一交互事件；存在有效候选时返回 true 并消费输入，不代表后续业务动作已提交成功。 */
  handleInteract(event) {
    if (this._disposed || !this.triggerSystem) return false;
    // 交互准入守卫：对话等模态状态下交互绑定不得消费输入（否则对话选项的
    // 指针点击会在 UI 点击路由之前被此处吞掉，导致选项无法点击）
    if (this.canInteract && this.canInteract() !== true) return false;
    const isKey = event?.type === InputEventType.KEY_PRESS && event.key === 'e';
    const isPointer = event?.type === InputEventType.POINTER_DOWN && event.button === PointerButton.LEFT;
    if (!isKey && !isPointer) return false;

    const candidates = this._collectInteractCandidates(event);
    if (candidates.length === 0) {
      // 触屏手指落点偏差大：点击未精确命中绑定区域时，触屏设备放宽为
      // "玩家已处于交互范围内"即触发最近候选（区域精确命中路径不受影响）。
      if (isPointer && event?.device === InputDevice.TOUCH) {
        const nearby = this._collectInteractCandidates(null);
        if (nearby.length > 0) {
          if (!this._maybeOpenTravelMenu(nearby[0].binding)) {
            this._fire(nearby[0].binding, 'interact', nearby[0].spatial);
          }
          return true;
        }
      }
      return false;
    }
    // 同位置存在多个可交互绑定时弹出选择窗（如篝火旁「放入柴火 / 烤制食物」），
    // 由玩家选择要执行的动作；单候选仍直接执行最优者。
    if (candidates.length > 1 && this.onInteractChoices) {
      try {
        const handled = this.onInteractChoices(this._projectInteractCandidates(candidates), event) === true;
        if (handled) return true;
      } catch (error) {
        this.logger?.('interactionChoiceError', null, error);
        console.error('SceneTriggerBindingSystem: 打开交互选择失败', error);
        return true;
      }
    }
    const best = candidates[0];
    // 路牌驿站（2026-12-07 巫师3式传送）：travel.checkpoint 绑定在「存在其他已发现
    // 路牌」时 E = 打开传送菜单（场景回调返回 true 消费）；无目的地时回落原剧情链
    // （首次随军直达等剧情不受影响，没真实到过的地方不出现传送）。
    if (!this._maybeOpenTravelMenu(best.binding)) {
      this._fire(best.binding, 'interact', best.spatial);
    }
    return true;
  }

  /** 路牌 E 分流：返回 true = 场景已消费（打开传送菜单）；false = 回落原剧情链。 */
  _maybeOpenTravelMenu(binding) {
    if (!binding?.travel?.checkpoint || typeof this.onTravelMenuOpen !== 'function') return false;
    return this.onTravelMenuOpen(this._travelInteractionPayload(binding)) === true;
  }

  /** 当前是否有空间 trigger 占用交互提示。 */
  hasActivePrompt() {
    return this._activePromptBindingId !== null;
  }

  /**
   * 传送点/目标点地面光圈锚点：仅收集当前激活的旅行/目标语义绑定。
   * 供渲染层在背景之后绘制发光椭圆；不执行 trigger、不改状态。
   * @returns {Array<{x:number, y:number, radius:number}>}
   */
  getGroundMarkerAnchors() {
    if (this._disposed) return EMPTY_TARGETS;
    const combatActive = this.isCombatActive?.() === true;
    const markers = [];
    for (const binding of this.bindings) {
      if (!this._isBindingActive(binding) || this._completedBindings.has(binding.id)) continue;
      const definition = this.triggerSystem?.getById?.(binding.triggerId);
      if (definition?.once && this.triggerSystem.hasFiredOnce?.(binding.triggerId)) continue;
      const spatial = this._resolveSpatialCached(binding);
      const target = spatial.targets[0] || null;
      const role = String(target?.semanticRole || binding.semanticRole || '');
      const targetId = String(target?.id || binding.target || '');
      // 带 travel 元数据的绑定是显式传送点；语义角色与 ID 模式保留为旧数据兼容路径。
      const hasTravelMetadata = this._isTravelBinding(binding);
      // 战斗中传送点不显示（任务目标点金色光圈不受影响）。
      if (combatActive && hasTravelMetadata) continue;
      if (!hasTravelMetadata && !GROUND_MARKER_ROLES.has(role) && !GROUND_MARKER_ID_PATTERN.test(targetId)) continue;
      const anchor = spatial.geometry.anchor;
      const radius = Math.min(48, Math.max(22, (Number(binding.radius) || 0) * 0.42));
      markers.push(Object.freeze({
        x: anchor.x,
        y: anchor.y,
        radius,
        // 路牌驿站（2026-12-07）：travel.checkpoint 绑定在光圈旁插旗帜（马车驿站观感）
        flag: binding.travel?.checkpoint != null
      }));
    }
    return markers;
  }

  /** 返回只读调试快照；仅解析空间事实，不执行 trigger 或修改业务状态。 */
  getDebugHotspotSnapshot() {
    if (this._disposed) return Object.freeze([]);
    const snapshots = this.bindings.map(binding => {
      const spatial = this._resolveSpatialContext(binding);
      const definition = this.triggerSystem?.getById?.(binding.triggerId);
      const onceCompleted = definition?.once === true
        && this.triggerSystem?.hasFiredOnce?.(binding.triggerId) === true;
      const geometry = spatial.geometry;
      const active = Boolean(definition) && this._isBindingActive(binding)
        && !this._completedBindings.has(binding.id) && !onceCompleted;
      return Object.freeze({
        bindingId: binding.id,
        triggerId: binding.triggerId,
        flowGroupId: this._resolveFlowGroupId(binding),
        sceneEventId: this._resolveFlowGroupId(binding),
        sceneId: binding.sceneId,
        eventType: this._eventType(binding),
        prompt: binding.prompt || '',
        active,
        inside: this._inside.get(binding.id) === true,
        radius: Math.max(0, Number(binding.radius) || 0),
        pointerRadius: Math.max(0, Number(binding.pointerRadius ?? binding.radius) || 0),
        anchor: Object.freeze({ ...geometry.anchor }),
        bounds: Object.freeze({
          x: geometry.x,
          y: geometry.y,
          width: geometry.width,
          height: geometry.height
        })
      });
    });
    return Object.freeze(snapshots);
  }

  clear() {
    this._setActivePrompt(null);
    this.bindings = [];
    this.sceneObjects = [];
    this._inside.clear();
    this._completedBindings.clear();
    this._selectors.clear();
    this._staticSpatialContexts.clear();
    this._spatialContexts.clear();
    this._targetOffsets.clear();
  }

  dispose() {
    if (this._disposed) return false;
    this.clear();
    this.triggerSystem = null;
    this._disposed = true;
    return true;
  }

  resetBinding(id) {
    if (!id) return false;
    const existed = this._completedBindings.delete(id);
    this._inside.set(id, false);
    if (this._activePromptBindingId === id) this._setActivePrompt(null);
    return existed;
  }

  _resolveFlowGroupId(obj) {
    if (!obj) return '';
    const fromFg = typeof obj.flowGroupId === 'string' ? obj.flowGroupId.trim() : '';
    if (fromFg) return fromFg;
    return typeof obj.sceneEventId === 'string' ? obj.sceneEventId.trim() : '';
  }

  _matchesSceneEventReference(binding, definition) {
    // 不写成默认参数 `definition = this.triggerSystem?.getById?.(...)`：
    // esbuild 0.21 在 es2018 降级该写法时会生成作用域外的临时变量，
    // 打包产物运行即抛 ReferenceError（开发模式不降级，故只在生产包黑屏）。
    if (definition === undefined) {
      const triggerSystem = this.triggerSystem;
      definition = triggerSystem ? triggerSystem.getById?.(binding?.triggerId) : undefined;
    }
    if (!definition) return false;
    // 空值视为不参与外键校验（等价于无归属的 Trigger，允许在任何场景下 binding）
    const expected = this._resolveFlowGroupId(definition);
    if (!expected) return true;
    const actual = this._resolveFlowGroupId(binding);
    return expected === actual;
  }

  _isBindingActive(binding) {
    if (binding?.enabled === false || !this._matchesSceneEventReference(binding)) return false;
    if (!binding?.activeWhen) return true;
    try {
      return this._evaluateCondition(binding.activeWhen);
    } catch (error) {
      this.logger?.('activeConditionError', binding, error);
      return false;
    }
  }

  /** activeWhen 与 placement spawnWhen 共享基础比较语义，并支持组合及教学完成状态。 */
  _evaluateCondition(condition) {
    if (!condition || typeof condition !== 'object') return true;
    if (Array.isArray(condition.all)) return condition.all.every(item => this._evaluateCondition(item));
    if (Array.isArray(condition.any)) return condition.any.some(item => this._evaluateCondition(item));
    if (condition.not) return !this._evaluateCondition(condition.not);
    if (condition.tutorialId) {
      const completed = this.isTutorialCompleted(String(condition.tutorialId));
      return completed === (condition.completed !== false);
    }

    let value = this.getConditionRoot(condition.blackboardKey || 'storyState');
    for (const segment of String(condition.path || '').split('.').filter(Boolean)) {
      value = value && typeof value === 'object' ? value[segment] : undefined;
    }
    if (condition.exists === true && value === undefined) return false;
    if (condition.exists === false && value !== undefined) return false;
    if (Object.prototype.hasOwnProperty.call(condition, 'equals') && value !== condition.equals) return false;
    if (Object.prototype.hasOwnProperty.call(condition, 'gte') && !(Number(value) >= Number(condition.gte))) return false;
    if (Object.prototype.hasOwnProperty.call(condition, 'lte') && !(Number(value) <= Number(condition.lte))) return false;
    if (Array.isArray(condition.in) && !condition.in.includes(value)) return false;
    return true;
  }

  _eventType(binding) {
    return this.triggerSystem?.getById?.(binding.triggerId)?.when?.type || '';
  }

  _fire(binding, eventType = this._eventType(binding), spatial = this._resolveSpatialContext(binding)) {
    const definition = this.triggerSystem?.getById?.(binding.triggerId);
    if (!this._matchesSceneEventReference(binding, definition)) {
      const expected = this._resolveFlowGroupId(definition);
      const actual = this._resolveFlowGroupId(binding);
      this.logger?.('sceneEventMismatch', binding, {
        expectedFlowGroupId: expected,
        expectedSceneEventId: expected,
        actualFlowGroupId: actual,
        actualSceneEventId: actual
      });
      return false;
    }
    if (!this._isBindingActive(binding)) return false;
    if (!binding.triggerId) {
      this.logger?.('missingTriggerId', binding);
      return false;
    }
    const { selector, targets, geometry } = spatial;
    if (selector.value && targets.length === 0) {
      this.logger?.('missingTarget', binding);
      return false;
    }

    const params = {
      target: targets[0]?.id ?? '',
      targetSelector: selector,
      targetObject: targets[0] || null,
      targetObjects: targets,
      targetIds: targets.map(object => object.id).filter(Boolean),
      targetAnchor: { ...geometry.anchor },
      targetGeometry: {
        x: geometry.x,
        y: geometry.y,
        width: geometry.width,
        height: geometry.height,
        center: { ...geometry.center }
      },
      triggerId: binding.triggerId,
      flowGroupId: this._resolveFlowGroupId(binding),
      sceneEventId: this._resolveFlowGroupId(binding),
      bindingId: binding.id,
      sceneId: binding.sceneId
    };
    const eventPayload = { ...params };
    delete eventPayload.targetObject;
    delete eventPayload.targetObjects;
    const eventJournal = this.eventJournal
      || this.triggerSystem?.eventJournal
      || this.triggerSystem?.ctx?.scene?.sceneRuntime?.eventJournal
      || null;
    const journalEvent = eventJournal?.create?.({
      eventDefinitionId: binding.sceneEventId || binding.flowGroupId || binding.triggerId,
      type: eventType,
      source: {
        kind: 'spatialTriggerBinding',
        bindingId: binding.id,
        triggerId: binding.triggerId,
        sceneId: binding.sceneId || null
      },
      sceneId: binding.sceneId || null,
      payload: eventPayload,
      logicalTime: this.getLogicalTime(),
      persistent: true
    }) || null;
    if (journalEvent?.eventId) {
      params.eventId = journalEvent.eventId;
      params.eventDefinitionId = journalEvent.eventDefinitionId;
      params.eventSource = journalEvent.source;
      params.eventActorRef = journalEvent.actorRef;
      params.eventSceneId = journalEvent.sceneId;
      params.eventPayloadFingerprint = journalEvent.payloadFingerprint;
      params.sourceEventType = journalEvent.type;
      params.sourceEventDefinitionId = journalEvent.eventDefinitionId;
      params.sourceEventSource = journalEvent.source;
      params.sourceEventActorRef = journalEvent.actorRef;
      params.sourceEventSceneId = journalEvent.sceneId;
      params.sourceEventPayload = journalEvent.payload;
    }
    const fired = this.triggerSystem.fireById(binding.triggerId, eventType, params);
    if (!fired) {
      // 诊断告警：绑定已命中但触发器被拒绝（冷却/once/重入/前置不满足）——
      // 此前这里静默吞掉，「提示在按 E 无反应」无从排查。
      // 同一绑定同一事件类型 5 秒内只告警一次：前置不满足时逐帧重试会刷屏。
      const rejectKey = `${binding.id || binding.triggerId}|${eventType}`;
      const nowMs = Date.now();
      const lastLoggedAt = this._rejectLogAt?.get(rejectKey) || 0;
      if (nowMs - lastLoggedAt > 5000) {
        this._rejectLogAt = this._rejectLogAt || new Map();
        this._rejectLogAt.set(rejectKey, nowMs);
        this.logger?.('triggerRejected', binding, {
          triggerId: binding.triggerId,
          eventType,
          reason: this.triggerSystem?.describeRejection?.(binding.triggerId, eventType, params) || null
        });
      }
    }
    return fired;
  }

  _selector(binding) {
    return this._selectors.get(binding.id)
      || binding.selector
      || normalizeSceneObjectSelector({ sceneId: binding.sceneId });
  }

  _resolveDynamicTargets(binding, selector = this._selector(binding)) {
    if (!this.resolveDynamicTarget || selector.mode !== 'id' || !selector.value) return EMPTY_TARGETS;
    try {
      const resolved = this.resolveDynamicTarget(selector.value, binding, selector);
      if (!resolved) return EMPTY_TARGETS;
      const targets = Array.isArray(resolved) ? resolved : [resolved];
      return targets.filter(target => target?.id === selector.value
        && (!selector.sceneId || !target.sceneId || target.sceneId === selector.sceneId));
    } catch (error) {
      this.logger?.('dynamicTargetError', binding, error);
      return EMPTY_TARGETS;
    }
  }

  _createStaticSpatialContext(binding, selector = this._selector(binding)) {
    const targets = selector.value ? resolveSceneObjects(this.sceneObjects, selector) : EMPTY_TARGETS;
    const targetOffset = this._targetOffsetFor(selector);
    const geometry = resolveSceneSpatialGeometry(targets[0] || binding, {
      fallback: binding,
      offsetX: (Number(binding.anchorOffsetX) || 0) + (Number(targetOffset?.x) || 0),
      offsetY: (Number(binding.anchorOffsetY) || 0) + (Number(targetOffset?.y) || 0)
    });
    return { selector, targets, geometry };
  }

  /** 每帧只探测 O(1) 动态 ID；不存在动态实体时直接复用 setBindings 阶段的静态空间快照。 */
  _resolveSpatialContext(binding) {
    const selector = this._selector(binding);
    const dynamicTargets = this._resolveDynamicTargets(binding, selector);
    if (dynamicTargets.length === 0) {
      return this._staticSpatialContexts.get(binding.id)
        || this._createStaticSpatialContext(binding, selector);
    }
    const targetOffset = this._targetOffsetFor(selector);
    const geometry = resolveSceneSpatialGeometry(dynamicTargets[0], {
      fallback: binding,
      offsetX: (Number(binding.anchorOffsetX) || 0) + (Number(targetOffset?.x) || 0),
      offsetY: (Number(binding.anchorOffsetY) || 0) + (Number(targetOffset?.y) || 0)
    });
    return { selector, targets: dynamicTargets, geometry };
  }

  _playerPosition() {
    const player = this.getPlayer();
    const transform = player?.getComponent?.('transform');
    return transform?.position || player?.position || null;
  }

  _geometry(binding, spatial = null) {
    return (spatial || this._resolveSpatialContext(binding)).geometry;
  }

  _center(binding, spatial = null) {
    return this._geometry(binding, spatial).center;
  }

  _contains(binding, x, y, pointer = false, spatial = null) {
    const geometry = this._geometry(binding, spatial);
    const radius = Math.max(0, Number(pointer ? (binding.pointerRadius ?? binding.radius) : binding.radius) || 0);
    if (radius > 0) {
      const deltaX = x - geometry.anchor.x;
      const deltaY = y - geometry.anchor.y;
      return deltaX * deltaX + deltaY * deltaY <= radius * radius;
    }
    return x >= geometry.x && x <= geometry.x + geometry.width
      && y >= geometry.y && y <= geometry.y + geometry.height;
  }

  _distanceSq(binding, point, spatial = null) {
    const anchor = this._geometry(binding, spatial).anchor;
    return (anchor.x - point.x) ** 2 + (anchor.y - point.y) ** 2;
  }
}

export default SceneTriggerBindingSystem;