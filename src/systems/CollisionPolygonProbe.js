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

/** 军队寻路最小区块：队级方阵 25 人上限（方案一：10人=3×3+1，16=4×4，25=5×5）。 */
export const SQUAD_BLOCK_SIZE = 25;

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
  CollisionShapeProbe
};
