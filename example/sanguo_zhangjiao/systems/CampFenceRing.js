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
 * CampFenceRing - 栅栏环纯函数规划（camp-building-plan.md M2，决策点 2）
 *
 * 环几何内核（buildRingVertices/validateVertices/planRingSegments/默认门位）已上移框架层
 * src/core/blueprint/BlueprintFenceGeometry.js（单一来源，2026-12-23 编辑器蓝图栅栏预览层
 * 接入）——本模块 re-export 保持既有引用不变，另保留顶点编辑/拾取/碰撞多边形等
 * 调整模式专用函数（营型模板自 2026-12-24 起由建筑蓝图 fenceDefaults.shapes 定义）。
 *
 * 数据模型（单一事实源）：栅栏环 = 顶点序列（闭合折线，世界坐标）+ 材质造型 + 门位边集合。
 * - 段不进存档：边按标准段长离散化生成段（位置/朝向/长度），顶点处放角柱；
 *   「调整模式」编辑顶点而非单段，重排后环始终闭合连续（决策点：视觉连续）。
 * - 门位边：该边不生成栅栏段而生成营门（决策点：栅栏环上要有营寨的门，每环限 1~2 门）。
 * - 2.5D：世界 y 轴按 0.6 压缩（引擎黄金角散布/复活圈同款透视比）。
 */

import {
  CIRCLE_VERTEX_COUNT,
  MIN_VERTEX_COUNT,
  MIN_VERTEX_SPACING,
  Y_SCALE,
  buildRingVertices,
  validateVertices,
  planRingSegments,
  defaultGateEdge,
  defaultGateEdges
} from '../../../src/core/blueprint/BlueprintFenceGeometry.js';

export {
  CIRCLE_VERTEX_COUNT,
  MIN_VERTEX_COUNT,
  MIN_VERTEX_SPACING,
  Y_SCALE,
  buildRingVertices,
  validateVertices,
  planRingSegments,
  defaultGateEdge,
  defaultGateEdges
};

// 营型（圆/方/八边/直营/六花/偃月等）自 2026-12-24 起由各等级建筑蓝图 fenceDefaults.shapes
// 定义并下发给选址面板；本模块只保留栅栏环几何/顶点编辑/碰撞多边形等通用内核与 buildRingVertices
// 预设几何（旧档/编辑模板按需调用），不再硬编码运行时营型清单。

const distance = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);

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
  planRingSegments,
  defaultGateEdge,
  defaultGateEdges,
  moveVertex,
  addVertexOnEdge,
  removeVertex,
  pickVertex,
  pickEdge,
  segmentColliderPolygon,
  isInsideCampRadius
};
