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

/**
 * SquadNavigationCache - 队伍级轻量寻路（模块：方阵区块 + 射线边缘绕行 + 格子缓存）
 *
 * 设计口径（用户 2026-12-22 裁定）：
 * - 最小区块 = 队级方阵（SQUAD_BLOCK_SIZE，上限 25 人；10 人=3×3+1 / 16=4×4 / 25=5×5）；
 *   阵型只对最外圈（边缘）区块做阻挡探测，
 *   内部区块不做障碍检测，直接跟随同一路线 + 各自阵型偏移。
 * - 不用 A*：采用「射线探测 + 边缘绕行」的贪心 feeler 绕障（速度快、不保证最短/最优）；
 *   直线可达时退化为直达，零搜索。
 * - 寻路只算一次：路线按 目标格 + 起始格 缓存，并沿路线把「下一航点」铺进格子缓存；
 *   后续队伍/单位路过同一格时 O(1) 取同一走向，而不是每个 NPC 重新计算。
 * - 阻挡集合变化（营门/缺口/栅栏/工程物/切 chunk）通过签名字符串失效缓存。
 */
import {
  SQUAD_BLOCK_SIZE,
  partitionSquadBlocks,
  resolveEdgeBlockIndices,
  resolveSteerDirection,
  CollisionShapeProbe
} from './CollisionPolygonProbe.js';

export {
  SQUAD_BLOCK_SIZE,
  partitionSquadBlocks,
  resolveEdgeBlockIndices,
  resolveSteerDirection,
  CollisionShapeProbe
};

const TURN_STEP_RAD = Math.PI / 12; // 15°
const MAX_TURN_STEPS = 12;          // ±180° 反向逃逸
const LOS_SAMPLE_STEP = 8;          // 射线采样步长必须小于栅栏厚度（12px），防穿薄墙漏检
const WAYPOINT_TURN_COS = Math.cos(Math.PI / 6); // 方向变化 > 30° 才记新航点（航点抽稀）

export class SquadNavigationCache {
  /**
   * @param {Object} [options]
   * @param {number} [options.cellSize=64] - 缓存格边长（像素）
   * @param {number} [options.probeStep=20] - 边缘绕行单步探测距离
   * @param {number} [options.maxSteps=96] - 单次绕行最大步数（防死循环）
   * @param {number} [options.maxEntries=2048] - 路线/格子缓存条目上限（超出整体清空）
   */
  constructor({ cellSize = 64, probeStep = 20, maxSteps = 96, maxEntries = 2048 } = {}) {
    this.cellSize = Math.max(8, Number(cellSize) || 64);
    this.probeStep = Math.max(4, Number(probeStep) || 20);
    this.maxSteps = Math.max(8, Number(maxSteps) || 96);
    this.maxEntries = Math.max(64, Number(maxEntries) || 2048);
    this._signature = '';
    /** `${goalCell}|${startCell}` → waypoints（同起止格直接复用整条路线） */
    this._routes = new Map();
    /** `${goalCell}|${cell}` → 下一航点引用（路过同一地点的后续队伍按同一走向走） */
    this._cells = new Map();
  }

  /** 清空缓存（阻挡集合变化 / 切换地图时亦可显式调用）。 */
  reset() {
    this._routes.clear();
    this._cells.clear();
    this._signature = '';
  }

  /** 阻挡签名变化即整体失效（签名由调用方提供，空串表示本次不参与失效判断）。 */
  _applySignature(signature) {
    const next = signature == null ? '' : String(signature);
    if (!next) return;
    if (next === this._signature) return;
    if (this._signature !== '') {
      this._routes.clear();
      this._cells.clear();
    }
    this._signature = next;
  }

  _cellKey(x, y) {
    const size = this.cellSize;
    return `${Math.floor(x / size)},${Math.floor(y / size)}`;
  }

  /**
   * 求一条路线（射线直达失败 → 边缘绕行），带路线与格子缓存。
   * @param {Object} options
   * @param {{x:number,y:number}} options.start - 起点（队伍中心 / 区块中心）
   * @param {{x:number,y:number}} options.goal - 终点
   * @param {(x:number,y:number)=>boolean} options.isBlocked - 阻挡查询（单点或队伍边缘区块探针）
   * @param {string} [options.signature] - 阻挡集合签名
   * @param {Array<{x:number,y:number}>|null} [options.probeOffsets] - 队伍边缘区块相对中心的偏移；
   *        给出时只对这些最外圈区块做阻挡检测（内部区块不检测）
   * @returns {{waypoints: Array<{x:number,y:number}>, cached: boolean}}
   */
  resolveRoute({ start, goal, isBlocked, signature = '', probeOffsets = null } = {}) {
    const sx = Number(start?.x);
    const sy = Number(start?.y);
    const gx = Number(goal?.x);
    const gy = Number(goal?.y);
    if (!Number.isFinite(sx) || !Number.isFinite(sy)
      || !Number.isFinite(gx) || !Number.isFinite(gy)
      || typeof isBlocked !== 'function') {
      return { waypoints: [], cached: false };
    }
    this._applySignature(signature);
    const goalKey = this._cellKey(gx, gy);
    const startKey = this._cellKey(sx, sy);
    const routeKey = `${goalKey}|${startKey}`;
    const cachedRoute = this._routes.get(routeKey);
    if (cachedRoute) return { waypoints: cachedRoute, cached: true };
    const offsets = Array.isArray(probeOffsets) ? probeOffsets : null;
    const blocked = offsets && offsets.length
      ? (x, y) => {
        for (let index = 0; index < offsets.length; index += 1) {
          const offset = offsets[index];
          if (isBlocked(x + (Number(offset?.x) || 0), y + (Number(offset?.y) || 0))) return true;
        }
        return false;
      }
      : isBlocked;
    // 路过已缓存地点：沿用该格缓存的统一走向（继承后续路线），不重新做边缘探测
    const inherited = this._cells.get(`${goalKey}|${startKey}`);
    if (inherited && Math.hypot(inherited.x - sx, inherited.y - sy) > 1) {
      if (Math.hypot(inherited.x - gx, inherited.y - gy) <= 1) {
        const direct = [{ x: gx, y: gy }];
        this._storeRoute(routeKey, goalKey, { x: sx, y: sy }, direct);
        return { waypoints: direct, cached: false };
      }
      const tail = this._traceRoute({ x: inherited.x, y: inherited.y }, { x: gx, y: gy }, blocked);
      if (tail && tail.length > 0) {
        const waypoints = [{ x: inherited.x, y: inherited.y }, ...tail];
        this._storeRoute(routeKey, goalKey, { x: sx, y: sy }, waypoints);
        return { waypoints, cached: false };
      }
    }
    const waypoints = this._traceRoute({ x: sx, y: sy }, { x: gx, y: gy }, blocked);
    if (!waypoints || waypoints.length === 0) return { waypoints: [], cached: false };
    this._storeRoute(routeKey, goalKey, { x: sx, y: sy }, waypoints);
    return { waypoints, cached: false };
  }

  /**
   * 格子缓存查询：当前位置（及邻格）是否落在已缓存路线上；命中返回该格统一的下一航点。
   * 供后续队伍 / 同军团内部区块复用，不触发任何阻挡检测或重新寻路。
   * @returns {{x:number,y:number}|null}
   */
  lookupNextPoint(position, goal, { signature = '', radiusCells = 1 } = {}) {
    const px = Number(position?.x);
    const py = Number(position?.y);
    const gx = Number(goal?.x);
    const gy = Number(goal?.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)
      || !Number.isFinite(gx) || !Number.isFinite(gy)) return null;
    this._applySignature(signature);
    if (this._cells.size === 0) return null;
    const size = this.cellSize;
    const prefix = `${this._cellKey(gx, gy)}|`;
    const baseX = Math.floor(px / size);
    const baseY = Math.floor(py / size);
    const radius = Math.max(0, Math.floor(Number(radiusCells) || 0));
    // 由近及远按格环查找：本格优先，其次邻格（不按缓存点距离挑，避免选中已走过头的前段航点）
    for (let ring = 0; ring <= radius; ring += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const point = this._cells.get(`${prefix}${baseX + dx},${baseY + dy}`);
          if (point) return point;
        }
      }
    }
    return null;
  }

  /** 路线写入：同时把「下一航点」按半格步长铺进格子缓存。 */
  _storeRoute(routeKey, goalKey, start, waypoints) {
    if (this._routes.size >= this.maxEntries) this._routes.clear();
    if (this._cells.size >= this.maxEntries * 4) this._cells.clear();
    this._routes.set(routeKey, waypoints);
    const halfCell = this.cellSize * 0.5;
    let from = start;
    for (let index = 0; index < waypoints.length; index += 1) {
      const to = waypoints[index];
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const distance = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(distance / halfCell));
      for (let step = 0; step < steps; step += 1) {
        const ratio = step / steps;
        const px = from.x + dx * ratio;
        const py = from.y + dy * ratio;
        this._cells.set(`${goalKey}|${this._cellKey(px, py)}`, to);
      }
      from = to;
    }
  }

  /** 线段射线采样（步长 ≤8px，保证不漏检薄栅栏）；终点本身阻挡视为不通。 */
  _isClear(from, to, blocked) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= 1e-6) return true;
    const steps = Math.max(1, Math.ceil(distance / LOS_SAMPLE_STEP));
    for (let index = 1; index <= steps; index += 1) {
      const ratio = index / steps;
      if (blocked(from.x + dx * ratio, from.y + dy * ratio)) return false;
    }
    return true;
  }

  /** 单步 feeler：优先朝目标直行，受阻则沿固定绕行侧按 15° 扇面展开找可通行方向。 */
  _pickStepDirection(current, baseAngle, hugSide, blocked) {
    const step = this.probeStep;
    for (let turn = 0; turn <= MAX_TURN_STEPS; turn += 1) {
      for (let branch = 0; branch < (turn === 0 ? 1 : 2); branch += 1) {
        const offset = turn === 0 ? 0 : (branch === 0 ? hugSide : -hugSide) * turn * TURN_STEP_RAD;
        const angle = baseAngle + offset;
        const dx = Math.cos(angle) * step;
        const dy = Math.sin(angle) * step;
        const front = { x: current.x + dx, y: current.y + dy };
        if (blocked(front.x, front.y)) continue;
        if (!this._isClear(current, front, blocked)) continue;
        return { dx, dy, offset };
      }
    }
    return null;
  }

  /**
   * 目标点被占（如工位/营地设施脚下）时，向外找最近的可站立点（射线近似，不建网格）。
   * 找不到返回 null（整条路线判为不可达）。
   */
  _resolveGoal(goal, blocked) {
    if (!blocked(goal.x, goal.y)) return goal;
    const ringStep = Math.max(10, this.probeStep * 0.6);
    for (let ring = 1; ring <= 4; ring += 1) {
      const radius = ring * ringStep;
      const samples = 8 * ring;
      for (let index = 0; index < samples; index += 1) {
        const angle = (Math.PI * 2 * index) / samples;
        const x = goal.x + Math.cos(angle) * radius;
        const y = goal.y + Math.sin(angle) * radius;
        if (!blocked(x, y)) return { x, y };
      }
    }
    return null;
  }

  /**
   * 射线 + 边缘绕行主体（无开放表/无 g 代价，零搜索）：
   * - 直线可达（含目标点可站立）→ 单航点直达；
   * - 受阻 → 沿障碍边缘按扇面 feeler 侧滑，直到重新获得目标视线；绕不出来返回 null。
   */
  _traceRoute(start, goal, blocked) {
    const target = this._resolveGoal(goal, blocked);
    if (!target) return null;
    if (this._isClear(start, target, blocked)) {
      return [{ x: target.x, y: target.y }];
    }
    const waypoints = [];
    let current = { x: start.x, y: start.y };
    let hugSide = 1;
    let lastDirX = 0;
    let lastDirY = 0;
    let hasDir = false;
    for (let iteration = 0; iteration < this.maxSteps; iteration += 1) {
      if (this._isClear(current, target, blocked)) {
        waypoints.push({ x: target.x, y: target.y });
        return waypoints;
      }
      const baseAngle = Math.atan2(target.y - current.y, target.x - current.x);
      let chosen = this._pickStepDirection(current, baseAngle, hugSide, blocked);
      if (!chosen) {
        // 当前侧被夹死：换另一侧再试一次（记录侧保持，避免来回抖动）
        hugSide = -hugSide;
        chosen = this._pickStepDirection(current, baseAngle, hugSide, blocked);
        if (!chosen) return null;
      }
      if (chosen.offset !== 0) hugSide = chosen.offset > 0 ? 1 : -1;
      const length = Math.hypot(chosen.dx, chosen.dy) || 1;
      const dirX = chosen.dx / length;
      const dirY = chosen.dy / length;
      // 航点抽稀：行进方向发生明显转弯时，把转弯前的位置记为航点
      if (hasDir && (dirX * lastDirX + dirY * lastDirY) < WAYPOINT_TURN_COS) {
        waypoints.push({ x: current.x, y: current.y });
      }
      lastDirX = dirX;
      lastDirY = dirY;
      hasDir = true;
      current = { x: current.x + chosen.dx, y: current.y + chosen.dy };
    }
    return null;
  }
}

export default SquadNavigationCache;
