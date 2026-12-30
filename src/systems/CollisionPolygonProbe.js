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
 * CollisionPolygonProbe - 碰撞多边形快速阻挡查询 + 队伍区块划分工具
 *
 * - 碰撞多边形按形状对象缓存为「扁平 Float64Array 顶点 + 包围盒」，
 *   动态碰撞体增减产生新形状对象即自动失效；isBlocked 先做包围盒拒绝再射线法判定。
 * - signature() 产出形状集合身份签名：碰撞集合变化（营门/缺口/栅栏/切 chunk）时变化，
 *   供寻路缓存整体失效。
 * - 方阵区块工具：partitionSquadBlocks（最小区块，默认队级上限 25）、resolveEdgeBlockIndices（凸包边界=边缘区块）。
 */

/** 军队寻路最小区块：5×5 方阵块 25 人上限（2026-12-31 新军制：战斗最小寻路单位为 5×5）。 */
export const SQUAD_BLOCK_SIZE = 25;

/** 局部避障转向：扇面步进 15°、最多 ±180°；前探采样步长必须小于薄栅栏厚度（12px）。 */
const STEER_FAN_TURN_RAD = Math.PI / 12;
const STEER_FAN_MAX_TURNS = 12;
const SEGMENT_SAMPLE_STEP = 8;

/**
 * 贪心局部避障转向：沿期望方向前探一小段，直线受阻时按 ±15° 扇面找最近可通行方向，
 * 并保持同一绕行侧（preferredSide）避免贴着栅栏左右抖动。
 * 供单位移动（军团姿态机 / AI）在直撞栅栏时沿障碍侧滑绕行，不承担全局寻路。
 * @param {Object} options
 * @param {{x:number,y:number}} options.from - 当前坐标
 * @param {{x:number,y:number}} options.to - 目标坐标
 * @param {number} [options.lookAhead=18] - 前探距离（应大于实体半径）
 * @param {(x:number,y:number)=>boolean} options.isBlocked - 点阻挡查询
 * @param {number} [options.preferredSide=1] - 偏好绕行侧（1 / -1）
 * @returns {{x:number,y:number,side:number}|null} 单位方向向量；四周皆堵返回 null
 */
export function resolveSteerDirection({ from, to, lookAhead = 18, isBlocked, preferredSide = 1 } = {}) {
  const fx = Number(from?.x);
  const fy = Number(from?.y);
  const dx = Number(to?.x) - fx;
  const dy = Number(to?.y) - fy;
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(fx) || !Number.isFinite(fy) || !(distance > 1e-6)
    || typeof isBlocked !== 'function') return null;
  const side = preferredSide === -1 ? -1 : 1;
  const reach = Math.max(2, Number(lookAhead) || 18);
  const probe = (dirX, dirY) => {
    const steps = Math.max(1, Math.ceil(reach / SEGMENT_SAMPLE_STEP));
    for (let index = 1; index <= steps; index += 1) {
      const t = (reach * index) / steps;
      if (isBlocked(fx + dirX * t, fy + dirY * t)) return false;
    }
    return true;
  };
  const directX = dx / distance;
  const directY = dy / distance;
  if (probe(directX, directY)) return { x: directX, y: directY, side };
  const baseAngle = Math.atan2(dy, dx);
  for (let turn = 1; turn <= STEER_FAN_MAX_TURNS; turn += 1) {
    for (let branch = 0; branch < 2; branch += 1) {
      const branchSide = branch === 0 ? side : -side;
      const angle = baseAngle + branchSide * turn * STEER_FAN_TURN_RAD;
      const dirX = Math.cos(angle);
      const dirY = Math.sin(angle);
      if (probe(dirX, dirY)) return { x: dirX, y: dirY, side: branchSide };
    }
  }
  return null;
}

/** 扁平顶点数组 [x0,y0,x1,y1...] 的射线法点内判定（无分配、无逐点 Number 转换）。 */
export function pointInPolygonFlat(coords, x, y) {
  let inside = false;
  const count = coords.length;
  for (let i = 0, j = count - 2; i < count; j = i, i += 2) {
    const xi = coords[i];
    const yi = coords[i + 1];
    const xj = coords[j];
    const yj = coords[j + 1];
    if (((yi > y) !== (yj > y))
      && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || Number.EPSILON) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 按给定条目顺序划分寻路区块（默认队级 25 人上限）。
 * @param {Array<Object>} entries - 任意成员条目（单位实体等）
 * @param {number} [size=SQUAD_BLOCK_SIZE]
 * @returns {Array<Array<Object>>}
 */
export function partitionSquadBlocks(entries, size = SQUAD_BLOCK_SIZE) {
  const list = Array.isArray(entries) ? entries : [];
  const blockSize = Math.max(1, Math.floor(Number(size) || SQUAD_BLOCK_SIZE));
  const blocks = [];
  for (let index = 0; index < list.length; index += blockSize) {
    blocks.push(list.slice(index, index + blockSize));
  }
  return blocks;
}

function isPointOnSegment(point, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = point.x - a.x;
  const apy = point.y - a.y;
  const length = Math.hypot(abx, aby);
  if (length <= 1e-6) return Math.hypot(apx, apy) <= 1e-6;
  const cross = abx * apy - aby * apx;
  if (Math.abs(cross) > 1e-6 * length + 1e-4) return false;
  const dot = apx * abx + apy * aby;
  const len2 = abx * abx + aby * aby;
  return dot >= -1e-4 && dot <= len2 + 1e-4;
}

/**
 * 边缘区块=位于区块中心点集凸包边界上的区块（含共线边界点）。
 * 军队寻路只对这些「最外圈」区块做阻挡探测，内部区块不检测、跟随同一路线偏移。
 * @param {Array<{x:number,y:number}>} blockCenters
 * @returns {Set<number>} 边缘区块下标集合
 */
export function resolveEdgeBlockIndices(blockCenters) {
  const list = Array.isArray(blockCenters) ? blockCenters : [];
  const count = list.length;
  const all = new Set();
  for (let index = 0; index < count; index += 1) all.add(index);
  if (count <= 2) return all;
  const points = list.map((center, index) => ({
    x: Number(center?.x) || 0,
    y: Number(center?.y) || 0,
    index
  }));
  const sorted = [...points].sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const build = sequence => {
    const hull = [];
    for (const point of sequence) {
      while (hull.length >= 2
        && cross(hull[hull.length - 2], hull[hull.length - 1], point) <= 0) {
        hull.pop();
      }
      hull.push(point);
    }
    hull.pop();
    return hull;
  };
  const hull = [...build(sorted), ...build([...sorted].reverse())];
  const edge = new Set();
  if (hull.length <= 2) {
    // 全共线：两端 + 中间全在边界
    all.forEach(index => edge.add(index));
    return edge;
  }
  for (const point of points) {
    for (let index = 0; index < hull.length; index += 1) {
      const a = hull[index];
      const b = hull[(index + 1) % hull.length];
      if (isPointOnSegment(point, a, b)) {
        edge.add(point.index);
        break;
      }
    }
  }
  return edge.size ? edge : all;
}

/**
 * 碰撞形状集合的快速阻挡查询器（弱缓存，形状对象/顶点数组变更自动失效）。
 * 约定：isBlocked 前先调用 signature() 或 sync() 同步当前形状集合。
 */
export class CollisionShapeProbe {
  /**
   * @param {() => Array<Object>} getShapes - 返回当前碰撞多边形列表（每个带 points）
   */
  constructor(getShapes) {
    this._getShapes = typeof getShapes === 'function' ? getShapes : () => [];
    this._entries = [];
    this._shapeRefs = [];
    this._shapeGeometry = new WeakMap();
    this._shapeIds = new WeakMap();
    this._shapeIdSeq = 0;
    this._signature = '0';
    this._synced = false;
  }

  /** 同步形状集合：列表内容（引用）未变则零工作；变化则重建过滤后的几何条目与签名。 */
  sync() {
    const shapes = this._getShapes() || [];
    const refs = this._shapeRefs;
    let same = this._synced && shapes.length === refs.length;
    if (same) {
      for (let index = 0; index < shapes.length; index += 1) {
        if (shapes[index] !== refs[index]) {
          same = false;
          break;
        }
      }
    }
    if (same) return;
    refs.length = 0;
    const entries = [];
    let signature = String(shapes.length);
    for (let index = 0; index < shapes.length; index += 1) {
      const shape = shapes[index];
      refs.push(shape);
      const entry = this._geometry(shape);
      if (entry) entries.push(entry);
      let id = this._shapeIds.get(shape);
      if (id === undefined) {
        this._shapeIdSeq += 1;
        id = this._shapeIdSeq;
        this._shapeIds.set(shape, id);
      }
      signature += `,${id}`;
    }
    this._entries = entries;
    this._signature = signature;
    this._synced = true;
  }

  /** 当前碰撞集合身份签名（先 sync）。 */
  signature() {
    this.sync();
    return this._signature;
  }

  /** 点阻挡查询（需先 sync/signature）。 */
  isBlocked(x, y) {
    const entries = this._entries;
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (x < entry.minX || x > entry.maxX || y < entry.minY || y > entry.maxY) continue;
      if (pointInPolygonFlat(entry.coords, x, y)) return true;
    }
    return false;
  }

  /**
   * 线段阻挡查询（需先 sync/signature）：先按包围盒拒绝形状，再以 ≤8px 步长采样判点内
   * （步长小于栅栏厚度，防跨薄墙漏检）；起点与终点本身落在多边形内也视为受阻。
   */
  isSegmentBlocked(fromX, fromY, toX, toY) {
    const x1 = Number(fromX);
    const y1 = Number(fromY);
    const x2 = Number(toX);
    const y2 = Number(toY);
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      return false;
    }
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    const distance = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(distance / SEGMENT_SAMPLE_STEP));
    const entries = this._entries;
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (maxX < entry.minX || minX > entry.maxX || maxY < entry.minY || minY > entry.maxY) continue;
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        if (pointInPolygonFlat(entry.coords, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return true;
      }
    }
    return false;
  }

  /** 形状 → 扁平顶点数组 + 包围盒（WeakMap 缓存，points 引用变化即重建）。 */
  _geometry(shape) {
    const points = shape?.points;
    if (!Array.isArray(points) || points.length < 3) return null;
    const cached = this._shapeGeometry.get(shape);
    if (cached && cached.points === points) return cached;
    const coords = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index];
      const px = Number(Array.isArray(point) ? point[0] : point?.x);
      const py = Number(Array.isArray(point) ? point[1] : point?.y);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      coords.push(px, py);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (coords.length < 6) return null;
    const entry = {
      points,
      coords: Float64Array.from(coords),
      minX,
      minY,
      maxX,
      maxY
    };
    this._shapeGeometry.set(shape, entry);
    return entry;
  }
}

export default {
  SQUAD_BLOCK_SIZE,
  pointInPolygonFlat,
  partitionSquadBlocks,
  resolveEdgeBlockIndices,
  resolveSteerDirection,
  CollisionShapeProbe
};
