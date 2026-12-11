/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 ************************************************************/

/**
 * CampFenceRing - 栅栏环纯函数规划（camp-building-plan.md M2，决策点 2）
 *
 * 数据模型（单一事实源）：栅栏环 = 顶点序列（闭合折线，世界坐标）+ 材质造型 + 门位边集合。
 * - 段不进存档：边按标准段长离散化生成段（位置/朝向/长度），顶点处放角柱；
 *   「调整模式」编辑顶点而非单段，重排后环始终闭合连续（决策点：视觉连续）。
 * - 门位边：该边不生成栅栏段而生成营门（决策点：栅栏环上要有营寨的门，每环限 1~2 门）。
 * - 形状三选：circle（半径采样顶点）/ square（四角）/ polygon（自由顶点，调整模式产出）。
 * - 2.5D：世界 y 轴按 0.6 压缩（引擎黄金角散布/复活圈同款透视比）。
 *
 * 全部为纯函数：输入顶点/参数，输出新数据或规划结果，不持有运行时状态。
 */

/** 圆形采样顶点数（顶点越密，近似弧线越平滑；段长离散化在边上二次切分）。 */
export const CIRCLE_VERTEX_COUNT = 12;
/** 环顶点数下限（低于 3 无法闭合）。 */
export const MIN_VERTEX_COUNT = 3;
/** 相邻顶点最小间距（px）：低于此值的移动/加点被拒绝，防止段退化重叠。 */
export const MIN_VERTEX_SPACING = 24;
/** 2.5D 纵向透视压缩比（与黄金角散布/复活圈同源）。 */
export const Y_SCALE = 0.6;

const distance = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);

/**
 * 形状 → 顶点序列（闭合折线，世界坐标）。
 * @param {{shape:'circle'|'square'|'hexagon'|'octagon', center:{x,y}, radius:number}} spec
 * @returns {Array<[number, number]>} 顶点数组（最后一个顶点不重复首顶点，环由遍历闭合）
 */
export function buildRingVertices({ shape = 'circle', center = { x: 0, y: 0 }, radius = 200 } = {}) {
  const cx = Number(center?.x) || 0;
  const cy = Number(center?.y) || 0;
  const r = Math.max(60, Number(radius) || 200);
  const vertices = [];
  if (shape === 'square') {
    // 方形营寨：宽 2r，高 2r×0.6（2.5D 纵向压缩），四角顶点
    vertices.push([cx - r, cy - r * Y_SCALE], [cx + r, cy - r * Y_SCALE],
      [cx + r, cy + r * Y_SCALE], [cx - r, cy + r * Y_SCALE]);
    return vertices;
  }
  if (shape === 'hexagon' || shape === 'octagon') {
    // 正多边形营寨（2026-12-11 营地选址）：从正北起顺时针采样，2.5D 纵向压缩与圆/方同源
    const sides = shape === 'hexagon' ? 6 : 8;
    for (let index = 0; index < sides; index += 1) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / sides;
      vertices.push([
        Math.round((cx + Math.cos(angle) * r) * 100) / 100,
        Math.round((cy + Math.sin(angle) * r * Y_SCALE) * 100) / 100
      ]);
    }
    return vertices;
  }
  // 圆形（椭圆近似）：从正北起顺时针采样
  for (let index = 0; index < CIRCLE_VERTEX_COUNT; index += 1) {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / CIRCLE_VERTEX_COUNT;
    vertices.push([
      Math.round((cx + Math.cos(angle) * r) * 100) / 100,
      Math.round((cy + Math.sin(angle) * r * Y_SCALE) * 100) / 100
    ]);
  }
  return vertices;
}

/** 顶点数/间距守卫：返回 null（合法）或拒绝原因码。 */
export function validateVertices(vertices = []) {
  if (!Array.isArray(vertices) || vertices.length < MIN_VERTEX_COUNT) return 'tooFewVertices';
  for (let index = 0; index < vertices.length; index += 1) {
    const [ax, ay] = vertices[index];
    const [bx, by] = vertices[(index + 1) % vertices.length];
    if (![ax, ay, bx, by].every(Number.isFinite)) return 'invalidVertex';
    if (distance(ax, ay, bx, by) < MIN_VERTEX_SPACING) return 'vertexTooClose';
  }
  return null;
}

/**
 * 顶点编辑操作（返回新顶点数组；非法时返回 null）。
 * - moveVertex：把 index 顶点移到 (x, y)；
 * - addVertexOnEdge：在 edgeIndex 边（vertices[edgeIndex] → 下一顶点）上按 t∈(0,1) 插入顶点；
 * - removeVertex：删除顶点（剩余顶点仍须 ≥3）。
 */
export function moveVertex(vertices, index, x, y) {
  if (!Array.isArray(vertices) || index < 0 || index >= vertices.length) return null;
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return null;
  const next = vertices.map((entry, entryIndex) => (
    entryIndex === index ? [Number(x), Number(y)] : [...entry]
  ));
  return validateVertices(next) === null ? next : null;
}

export function addVertexOnEdge(vertices, edgeIndex, x, y) {
  if (!Array.isArray(vertices) || edgeIndex < 0 || edgeIndex >= vertices.length) return null;
  const [ax, ay] = vertices[edgeIndex];
  const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
  const length = distance(ax, ay, bx, by);
  if (!(length > 0)) return null;
  // 投影到边上的垂足参数 t，并夹在两端留出最小间距
  const t = Math.max(0.12, Math.min(0.88, (((x - ax) * (bx - ax)) + ((y - ay) * (by - ay))) / (length * length)));
  const next = [...vertices.map(entry => [...entry])];
  next.splice(edgeIndex + 1, 0, [ax + (bx - ax) * t, ay + (by - ay) * t]);
  return validateVertices(next) === null ? next : null;
}

export function removeVertex(vertices, index) {
  if (!Array.isArray(vertices) || index < 0 || index >= vertices.length) return null;
  if (vertices.length - 1 < MIN_VERTEX_COUNT) return null;
  const next = vertices.filter((_, entryIndex) => entryIndex !== index).map(entry => [...entry]);
  return validateVertices(next) === null ? next : null;
}

/**
 * 环 → 段规划：边按段长离散化；门位边整条产出一个门件。
 * @param {Object} spec
 * @param {Array<[number, number]>} spec.vertices - 闭合折线顶点（世界坐标）
 * @param {number} spec.segmentLength - 标准段长（材质造型决定）
 * @param {number[]} [spec.gateEdges] - 门位边下标集合
 * @returns {{segments:Array, gates:Array, vertexPosts:Array, error:string|null}}
 *   segments: {x,y,angle,length}（中点/朝向/长度，angle 为边方向弧度）
 *   gates:    {edgeIndex,x,y,angle,length}
 *   vertexPosts: {x,y}（角柱，跳过与门位边相邻的角，避免与门件重叠）
 */
export function planRingSegments({ vertices = [], segmentLength = 96, gateEdges = [] } = {}) {
  const error = validateVertices(vertices);
  if (error) return { segments: [], gates: [], vertexPosts: [], error };
  const length = Math.max(48, Number(segmentLength) || 96);
  const gateSet = new Set((Array.isArray(gateEdges) ? gateEdges : [])
    .map(edge => Math.floor(Number(edge)))
    .filter(edge => Number.isInteger(edge) && edge >= 0 && edge < vertices.length));
  const segments = [];
  const gates = [];
  const gateVertexIndexes = new Set();
  for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
    const [ax, ay] = vertices[edgeIndex];
    const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
    const edgeLength = distance(ax, ay, bx, by);
    const angle = Math.atan2(by - ay, bx - ax);
    if (gateSet.has(edgeIndex)) {
      gates.push({ edgeIndex, x: (ax + bx) / 2, y: (ay + by) / 2, angle, length: edgeLength });
      gateVertexIndexes.add(edgeIndex);
      gateVertexIndexes.add((edgeIndex + 1) % vertices.length);
      continue;
    }
    const count = Math.max(1, Math.ceil(edgeLength / length));
    for (let piece = 0; piece < count; piece += 1) {
      const t0 = piece / count;
      const t1 = (piece + 1) / count;
      segments.push({
        edgeIndex,
        pieceIndex: piece,
        x: ax + (bx - ax) * (t0 + t1) / 2,
        y: ay + (by - ay) * (t0 + t1) / 2,
        angle,
        length: edgeLength * (t1 - t0)
      });
    }
  }
  const vertexPosts = vertices
    .map((entry, index) => ({ x: entry[0], y: entry[1], index }))
    .filter(entry => !gateVertexIndexes.has(entry.index));
  return { segments, gates, vertexPosts, error: null };
}

/**
 * 拾取辅助（调整模式交互）：
 * - pickVertex(vertices, x, y, tolerance)：最近顶点下标或 -1；
 * - pickEdge(vertices, x, y, tolerance)：最近边下标或 -1（点到线段距离）。
 */
export function pickVertex(vertices, x, y, tolerance = 18) {
  if (!Array.isArray(vertices)) return -1;
  let best = -1;
  let bestDistance = Math.max(4, Number(tolerance) || 18);
  for (let index = 0; index < vertices.length; index += 1) {
    const [vx, vy] = vertices[index];
    const value = distance(vx, vy, x, y);
    if (value <= bestDistance) {
      best = index;
      bestDistance = value;
    }
  }
  return best;
}

export function pickEdge(vertices, x, y, tolerance = 14) {
  if (!Array.isArray(vertices) || vertices.length < 2) return -1;
  let best = -1;
  let bestDistance = Math.max(4, Number(tolerance) || 14);
  for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
    const [ax, ay] = vertices[edgeIndex];
    const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
    const edgeLength = distance(ax, ay, bx, by);
    if (!(edgeLength > 0)) continue;
    const t = Math.max(0, Math.min(1, (((x - ax) * (bx - ax)) + ((y - ay) * (by - ay))) / (edgeLength * edgeLength)));
    const value = distance(x, y, ax + (bx - ax) * t, ay + (by - ay) * t);
    if (value <= bestDistance) {
      best = edgeIndex;
      bestDistance = value;
    }
  }
  return best;
}

/**
 * 栅栏段碰撞多边形：段线段沿法线向两侧偏移 thickness/2 的四边形（世界坐标）。
 * 门件同构（关门态整段阻挡；开门态由 M3 开关门交互摘除碰撞）。
 */
export function segmentColliderPolygon({ x, y, angle, length }, thickness = 10) {
  const half = Math.max(4, Number(length) || 48) / 2;
  const halfThickness = Math.max(3, Number(thickness) || 10) / 2;
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const normalX = -dirY;
  const normalY = dirX;
  return [
    [x - dirX * half + normalX * halfThickness, y - dirY * half + normalY * halfThickness],
    [x + dirX * half + normalX * halfThickness, y + dirY * half + normalY * halfThickness],
    [x + dirX * half - normalX * halfThickness, y + dirY * half - normalY * halfThickness],
    [x - dirX * half - normalX * halfThickness, y - dirY * half - normalY * halfThickness]
  ];
}

/** 顶点是否在营地半径内（2.5D 椭圆判定）。 */
export function isInsideCampRadius(point, center, radius) {
  const dx = (Number(point?.x) || 0) - (Number(center?.x) || 0);
  const dy = (Number(point?.y) || 0) - (Number(center?.y) || 0);
  const r = Math.max(60, Number(radius) || 260);
  return (dx * dx) / (r * r) + (dy * dy) / ((r * Y_SCALE) * (r * Y_SCALE)) <= 1;
}

export default {
  CIRCLE_VERTEX_COUNT,
  MIN_VERTEX_COUNT,
  MIN_VERTEX_SPACING,
  Y_SCALE,
  buildRingVertices,
  validateVertices,
  moveVertex,
  addVertexOnEdge,
  removeVertex,
  planRingSegments,
  pickVertex,
  pickEdge,
  segmentColliderPolygon,
  isInsideCampRadius
};
