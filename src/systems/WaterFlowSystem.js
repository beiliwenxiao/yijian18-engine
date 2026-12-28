/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-18
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

const DEFAULT_CONFIG = Object.freeze({
  // 落水瞬间先顺流固定冲走一段距离（期间失控）
  sweepDistance: 110,
  sweepDuration: 0.9,
  // 冲走结束后河水持续推力 = 玩家移动速度 × currentSpeedRatio（顺着河流方向）
  currentSpeedRatio: 0.5,
  // 玩家挣扎游动速度 = 玩家移动速度 × swimSpeedRatio
  swimSpeedRatio: 0.5,
  fallbackMoveSpeed: 150,
  minAxisMagnitude: 0.05,
  maxSubstep: 8
});

/**
 * WaterFlowSystem - 落水冲走与挣扎上岸（框架级）。
 *
 * 跳跃落地落入水道（semanticRole === 'water' 的 collide shape）时不回退近岸，
 * 而是进入落水状态并全程保持「躺下」姿态：
 *   1. sweeping：先沿水流被固定冲走一段距离（期间失控）；
 *   2. swimming：冲走结束后持续受到顺河水流推力（= 玩家移动速度的 1/2），
 *      同时玩家可用移动键以 1/2 移动速度挣扎游动；
 *   3. 水流/玩家靠岸时会被岸边拦停，但不会自动站起；只有玩家主动向岸上移动
 *      离开水体并到达可站立点时才站起上岸。
 * 只消耗时间/位置，不扣血；水体与岸边判定经注入的地形查询回调完成。
 */
export class WaterFlowSystem {
  constructor({
    resolveWaterShape = null,
    isStandableAt = null,
    rememberPosition = null,
    onSweepStart = null,
    onShoreExit = null,
    sweepDistance = DEFAULT_CONFIG.sweepDistance,
    sweepDuration = DEFAULT_CONFIG.sweepDuration,
    currentSpeedRatio = DEFAULT_CONFIG.currentSpeedRatio,
    swimSpeedRatio = DEFAULT_CONFIG.swimSpeedRatio,
    fallbackMoveSpeed = DEFAULT_CONFIG.fallbackMoveSpeed
  } = {}) {
    this._resolveWaterShape = typeof resolveWaterShape === 'function' ? resolveWaterShape : null;
    this._isStandableAt = typeof isStandableAt === 'function' ? isStandableAt : null;
    this._rememberPosition = typeof rememberPosition === 'function' ? rememberPosition : null;
    this._onSweepStart = typeof onSweepStart === 'function' ? onSweepStart : null;
    this._onShoreExit = typeof onShoreExit === 'function' ? onShoreExit : null;
    this.sweepDistance = Math.max(0, Number(sweepDistance) || 0);
    this.sweepDuration = Math.max(0.05, Number(sweepDuration) || DEFAULT_CONFIG.sweepDuration);
    this.currentSpeedRatio = Math.max(0, Number(currentSpeedRatio) || 0);
    this.swimSpeedRatio = Math.max(0, Number(swimSpeedRatio) || 0);
    this.fallbackMoveSpeed = Math.max(1, Number(fallbackMoveSpeed) || DEFAULT_CONFIG.fallbackMoveSpeed);
    this.minAxisMagnitude = DEFAULT_CONFIG.minAxisMagnitude;
    /** entity -> 落水状态 */
    this._states = new Map();
    /** water shape -> 单位流向（缓存） */
    this._flowCache = new WeakMap();
  }

  /** 实体是否处于落水状态。 */
  isActiveFor(entity) {
    return this._states.has(entity);
  }

  /** 当前落水阶段：'sweeping' | 'swimming' | null。 */
  getPhase(entity) {
    return this._states.get(entity)?.phase || null;
  }

  /**
   * 落水入口：跳跃落地落在水道内时由 SceneTerrainCollision 调用。
   * @param {Object} entity
   * @param {{x:number,y:number,shape:Object,landing?:Object}} info
   * @returns {boolean} true 表示已接管（调用方应跳过落地回退/推出）
   */
  startLanding(entity, { x, y, shape, landing = null } = {}) {
    if (!entity || !shape) return false;
    if (this._states.has(entity)) return true;
    const flow = this._resolveFlowDirection(shape);
    const state = {
      phase: 'sweeping',
      elapsed: 0,
      sweptDistance: 0,
      flowX: flow.x,
      flowY: flow.y,
      startX: Number.isFinite(Number(x)) ? Number(x) : null,
      startY: Number.isFinite(Number(y)) ? Number(y) : null,
      landingDirection: landing
        ? { x: Number(landing.dirX) || 0, y: Number(landing.dirY) || 0 }
        : null
    };
    this._states.set(entity, state);
    this._applyLyingPose(entity);
    if (this._rememberPosition) this._rememberPosition(entity);
    this._onSweepStart?.(entity, {
      x: state.startX,
      y: state.startY,
      flow: { x: flow.x, y: flow.y },
      wet: true
    });
    return true;
  }

  /**
   * 每帧推进：
   *  - sweeping：固定冲走一段距离（期间忽略玩家输入）；
   *  - swimming：玩家挣扎移动 + 持续水流推力；只有玩家主动向岸上移动才站起上岸。
   */
  update(deltaTime, { inputAxis = null } = {}) {
    if (this._states.size === 0) return;
    const dt = Math.max(0, Number(deltaTime) || 0);
    if (!(dt > 0)) return;
    for (const [entity, state] of this._states) {
      const transform = entity?.getComponent?.('transform');
      if (!transform || entity.isDead === true || entity.isDestroyed === true) {
        this._states.delete(entity);
        entity._waterSwimming = false;
        this._clearLyingPose(entity);
        continue;
      }
      if (state.phase === 'sweeping') {
        this._updateSweeping(entity, state, transform, dt);
        continue;
      }
      entity._waterSwimming = false;
      const moveSpeed = this._resolveMoveSpeed(entity);
      // 先处理玩家主动移动：只有玩家控制越过水线并站到可站立点时才上岸站起。
      if (this._updatePlayerSwim(entity, state, transform, dt, inputAxis, moveSpeed)) continue;
      // 冲走结束后持续施加河水推力：靠岸被水体边界拦停，但不自动站起。
      this._applyCurrentDrift(entity, state, transform, moveSpeed * this.currentSpeedRatio * dt);
    }
  }

  /** 落水瞬间固定距离冲走（期间失去控制）；提前被岸边拦停则直接进入 swimming。 */
  _updateSweeping(entity, state, transform, dt) {
    state.elapsed = Math.min(this.sweepDuration, state.elapsed + dt);
    const targetDistance = this.sweepDistance * (state.elapsed / this.sweepDuration);
    const remaining = targetDistance - state.sweptDistance;
    if (remaining > 1e-4) {
      const moved = this._moveAlongFlowInsideWater(state, transform, remaining);
      state.sweptDistance += moved;
      if (moved > 0 && this._rememberPosition) this._rememberPosition(entity);
      if (moved < remaining - 1e-4) state.elapsed = this.sweepDuration;
    }
    if (state.elapsed >= this.sweepDuration - 1e-6) state.phase = 'swimming';
  }

  cleanup() {
    for (const entity of this._states.keys()) {
      entity._waterSwimming = false;
      this._clearLyingPose(entity);
    }
    this._states.clear();
  }

  _resolveMoveSpeed(entity) {
    const speed = Number(entity?.getComponent?.('stats')?.speed);
    return Number.isFinite(speed) && speed > 0 ? speed : this.fallbackMoveSpeed;
  }

  _updatePlayerSwim(entity, state, transform, dt, inputAxis, moveSpeed) {
    const rawX = Number(inputAxis?.x) || 0;
    const rawY = Number(inputAxis?.y) || 0;
    const length = Math.hypot(rawX, rawY);
    if (length < this.minAxisMagnitude) return false;
    // 河流里从躺着起身（按方向挣扎/按 Z 起身）进入爬行姿态；划水推进时播游泳动作
    entity._waterSwimming = true;
    if (entity._posture === 'lie') {
      entity._posture = 'crawl';
      entity._postureFrom = 'lie';
      entity._postureStartedAt = performance.now();
      entity._postureDurationMs = 420;
    }
    entity._postureStandFrom = '';
    const sprite = entity.getComponent?.('sprite');
    sprite?.setDirectionFromVelocity?.(rawX / length, rawY / length);
    const dirX = rawX / length;
    const dirY = rawY / length;
    const magnitude = Math.min(1, Math.max(0, Number(inputAxis?.magnitude) || length));
    const step = moveSpeed * this.swimSpeedRatio * magnitude * dt;
    const dx = dirX * step;
    const dy = dirY * step;
    if (this._tryPlayerSwimStep(entity, state, transform, dx, dy)) return true;
    // 贴岸时单轴滑动，避免斜向顶岸完全卡住。
    if (Math.abs(dx) > 1e-4 && this._tryPlayerSwimStep(entity, state, transform, dx, 0)) return true;
    if (Math.abs(dy) > 1e-4 && this._tryPlayerSwimStep(entity, state, transform, 0, dy)) return true;
    return false;
  }

  /** 玩家主动移动一步：水中可游动；越过水线到可站立岸上则站起结束落水态。 */
  _tryPlayerSwimStep(entity, state, transform, dx, dy) {
    const nx = transform.position.x + dx;
    const ny = transform.position.y + dy;
    const inWater = this._resolveWaterShape ? Boolean(this._resolveWaterShape(nx, ny)) : false;
    if (inWater) {
      transform.position.x = nx;
      transform.position.y = ny;
      if (this._rememberPosition) this._rememberPosition(entity);
      return false;
    }
    // 出水面必须可站立（非水、非阻挡 shape，或踏入踏石等 walkable 区域）。
    if (this._isStandableAt && !this._isStandableAt(nx, ny)) return false;
    transform.position.x = nx;
    transform.position.y = ny;
    this._states.delete(entity);
    entity._waterSwimming = false;
    if (entity._posture === 'crawl') {
      // 从爬行状态游/爬到岸：上岸后仍保持爬行，按 Z 切到站起
      entity._postureStandFrom = '';
      entity._postureFrom = '';
      entity._postureDurationMs = 0;
    } else {
      this._clearLyingPose(entity);
    }
    if (this._rememberPosition) this._rememberPosition(entity);
    this._onShoreExit?.(entity, { x: nx, y: ny });
    return true;
  }

  /** 持续河水推力：顺流推进，只允许留在水体内部，靠岸即被边界拦停（不自动站起）。 */
  _applyCurrentDrift(entity, state, transform, distance) {
    if (!(distance > 1e-4)) return;
    const moved = this._moveAlongFlowInsideWater(state, transform, distance);
    if (moved > 0 && this._rememberPosition) this._rememberPosition(entity);
  }

  /** 沿水流方向分段推进（每段 ≤8px），出水面即停，返回实际移动距离。 */
  _moveAlongFlowInsideWater(state, transform, distance) {
    let moved = 0;
    while (distance - moved > 1e-4) {
      const chunk = Math.min(DEFAULT_CONFIG.maxSubstep, distance - moved);
      const nx = transform.position.x + state.flowX * chunk;
      const ny = transform.position.y + state.flowY * chunk;
      if (this._resolveWaterShape && !this._resolveWaterShape(nx, ny)) break;
      transform.position.x = nx;
      transform.position.y = ny;
      moved += chunk;
    }
    return moved;
  }

  /** 落水期间强制玩家处于「躺下」姿态（与坐/躺按钮同一套 _posture 机制）。 */
  _applyLyingPose(entity) {
    if (!entity) return;
    entity._posture = 'lie';
    entity._postureFrom = '';
    entity._postureStartedAt = 0;
    entity._postureDurationMs = 0;
    entity._postureStandFrom = '';
    entity._postureStandStartedAt = 0;
    entity._postureStandDurationMs = 0;
    // 落水移动由本系统驱动，停止行走状态避免状态映射器按「移动自动起身」清掉躺姿
    const sprite = entity.getComponent?.('sprite');
    if (sprite) {
      sprite.isWalking = false;
      sprite.isStopping = false;
    }
  }

  /** 上岸/清理时恢复站立姿态（仅由玩家主动上岸或清理触发）。 */
  _clearLyingPose(entity) {
    if (!entity) return;
    entity._posture = '';
    entity._postureFrom = '';
    entity._postureStandFrom = '';
  }

  /** 水道流向：优先 shape.flowDirection，否则取多边形主轴并定向为下游（x/y 正向）。 */
  _resolveFlowDirection(shape) {
    const cached = this._flowCache.get(shape);
    if (cached) return cached;
    const explicit = shape?.flowDirection || shape?.waterFlow || null;
    let fx = Number(explicit?.x);
    let fy = Number(explicit?.y);
    let length = Math.hypot(fx, fy);
    if (!Number.isFinite(length) || length < 1e-6) {
      const points = Array.isArray(shape?.points) ? shape.points : [];
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (const point of points) {
        const px = Array.isArray(point) ? Number(point[0]) : Number(point?.x);
        const py = Array.isArray(point) ? Number(point[1]) : Number(point?.y);
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        sumX += px;
        sumY += py;
        count++;
      }
      if (count >= 2) {
        const meanX = sumX / count;
        const meanY = sumY / count;
        let cxx = 0;
        let cxy = 0;
        let cyy = 0;
        for (const point of points) {
          const px = Array.isArray(point) ? Number(point[0]) - meanX : Number(point?.x) - meanX;
          const py = Array.isArray(point) ? Number(point[1]) - meanY : Number(point?.y) - meanY;
          if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
          cxx += px * px;
          cxy += px * py;
          cyy += py * py;
        }
        const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
        fx = Math.cos(angle);
        fy = Math.sin(angle);
      } else {
        fx = 1;
        fy = 0;
      }
    }
    // 定向下游：横向为主取 x 正方向，纵向为主取 y 正方向（自上/左向下/右）。
    if (Math.abs(fx) >= Math.abs(fy)) {
      if (fx < 0) { fx = -fx; fy = -fy; }
    } else if (fy < 0) {
      fx = -fx; fy = -fy;
    }
    length = Math.hypot(fx, fy) || 1;
    const flow = Object.freeze({ x: fx / length, y: fy / length });
    this._flowCache.set(shape, flow);
    return flow;
  }
}

export default WaterFlowSystem;
