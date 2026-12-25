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

/** 点是否在闭合顶点环内（射线法；顶点支持 [x,y] 数组）。 */
export function isPointInFenceRing(vertices, x, y) {
  if (!Array.isArray(vertices) || vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = Number(vertices[i]?.[0]);
    const yi = Number(vertices[i]?.[1]);
    const xj = Number(vertices[j]?.[0]);
    const yj = Number(vertices[j]?.[1]);
    if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function segmentsIntersect2D(ax, ay, bx, by, cx, cy, dx, dy) {
  const cross = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const onSeg = (px, py, qx, qy, rx, ry) => (
    rx >= Math.min(px, qx) - 1e-6 && rx <= Math.max(px, qx) + 1e-6
    && ry >= Math.min(py, qy) - 1e-6 && ry <= Math.max(py, qy) + 1e-6
  );
  const abC = cross(ax, ay, bx, by, cx, cy);
  const abD = cross(ax, ay, bx, by, dx, dy);
  const cdA = cross(cx, cy, dx, dy, ax, ay);
  const cdB = cross(cx, cy, dx, dy, bx, by);
  if (((abC > 0 && abD < 0) || (abC < 0 && abD > 0)) && ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0))) return true;
  return (abC === 0 && onSeg(ax, ay, bx, by, cx, cy))
    || (abD === 0 && onSeg(ax, ay, bx, by, dx, dy))
    || (cdA === 0 && onSeg(cx, cy, dx, dy, ax, ay))
    || (cdB === 0 && onSeg(cx, cy, dx, dy, bx, by));
}

function segmentIntersectsAnyCollider(from, to, colliders) {
  const segMinX = Math.min(from.x, to.x);
  const segMaxX = Math.max(from.x, to.x);
  const segMinY = Math.min(from.y, to.y);
  const segMaxY = Math.max(from.y, to.y);
  for (let index = 0; index < colliders.length; index += 1) {
    const points = colliders[index];
    if (!Array.isArray(points) || points.length < 3) continue;
    // 包围盒快速拒绝（路线检测对每个路点段都要扫全部栅栏段，这里是寻路热路径）
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let p = 0; p < points.length; p += 1) {
      const px = Number(points[p]?.[0]);
      const py = Number(points[p]?.[1]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (!Number.isFinite(minX) || segMaxX < minX || segMinX > maxX || segMaxY < minY || segMinY > maxY) continue;
    for (let edge = 0; edge < points.length; edge += 1) {
      const a = points[edge];
      const b = points[(edge + 1) % points.length];
      if (segmentsIntersect2D(from.x, from.y, to.x, to.y, Number(a[0]), Number(a[1]), Number(b[0]), Number(b[1]))) {
        return true;
      }
    }
    if (isPointInFenceRing(points, from.x, from.y) || isPointInFenceRing(points, to.x, to.y)) return true;
  }
  return false;
}

/** 环外绕行通道离环顶点/边的径向净空（单位半径 12 + 栅栏半厚 ~6 + 余量）。 */
const FENCE_ROUTE_CLEARANCE = 36;

/** 沿环心径向把顶点外扩 clearance：得到环外绕行折线（星形栅栏环不穿自身）。 */
function expandRingOutward(vertices, clearance) {
  const count = vertices.length;
  let cx = 0;
  let cy = 0;
  for (const vertex of vertices) {
    cx += Number(vertex?.[0]) || 0;
    cy += Number(vertex?.[1]) || 0;
  }
  cx /= Math.max(1, count);
  cy /= Math.max(1, count);
  return vertices.map(vertex => {
    const x = Number(vertex?.[0]) || 0;
    const y = Number(vertex?.[1]) || 0;
    const dx = x - cx;
    const dy = y - cy;
    const length = Math.hypot(dx, dy);
    if (!(length > 1e-6)) return [x, y];
    const scale = (length + clearance) / length;
    return [cx + dx * scale, cy + dy * scale];
  });
}

/** 折线路径长度（不含到起点的距离：使路线只与最近环节点/门位有关，便于多单位共享缓存）。 */
function ringWalkLength(points) {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  }
  return total;
}

/** 去掉与当前位置几乎重合（≤8px）的开头路点，避免原地判定到达。 */
function trimRouteStart(route, fx, fy) {
  const points = route?.points;
  if (!Array.isArray(points) || points.length === 0) return route;
  let start = 0;
  while (start < points.length - 1
    && Math.hypot(fx - points[start].x, fy - points[start].y) <= 8) {
    start += 1;
  }
  if (start === 0) return route;
  return { points: points.slice(start), gateSegId: route.gateSegId ?? null };
}

/**
 * 营地栅栏门洞路线（跟随回营/出营防卡死）：
 * 当单位与目标分别位于栅栏环内外、且当前启用的栅栏碰撞体阻断直线时：
 * - 环外→环内：沿外扩环外围绕行到所选开放营门外侧站位 → 穿过门洞到内侧站位；
 * - 环内→环外：先到开放营门内侧站位 → 穿门洞到外侧站位；
 * 返回完整路点数组（按顺序消费），回到目标同侧或直线已通时返回 null。
 * routeCache（Map，随栅栏/营门状态失效）按「方向 + 最近环节点」共享已算路线：
 * 同批小兵聚集在同一侧时只有第一个计算，后续直接复用（只按自身位置裁掉重合首点）。
 * routeBudget（{remaining:number}|null）：SC1 式寻路分片预算——缓存未命中时每次新路线计算
 * 消耗 1 点预算，超额本帧直接返回 null（下一帧重置预算再算），避免一帧内集中爆发计算。
 * @param {{from:{x:number,y:number}, to:{x:number,y:number}, vertices:Array<Array<number>>,
 *   gates?:Array<{segId?:string,x:number,y:number,angle:number}>,
 *   colliders?:Array<Array<Array<number>>>, approachOffset?:number,
 *   routeCache?:Map|null, routeBudget?:{remaining:number}|null}} options
 * @returns {{points:Array<{x:number,y:number}>, gateSegId:string|null}|null}
 */
export function resolveCampFenceNavigationRoute({
  from = null,
  to = null,
  vertices = [],
  gates = [],
  colliders = [],
  approachOffset = 30,
  routeCache = null,
  routeBudget = null
} = {}) {
  const fx = Number(from?.x);
  const fy = Number(from?.y);
  const tx = Number(to?.x);
  const ty = Number(to?.y);
  if (![fx, fy, tx, ty].every(Number.isFinite)) return null;
  if (!Array.isArray(vertices) || vertices.length < 3) return null;
  const fromInside = isPointInFenceRing(vertices, fx, fy);
  const toInside = isPointInFenceRing(vertices, tx, ty);
  // 环内同侧（绝大多数跟随/驻守帧）：直接交直线/局部避障，不扫描碰撞体（热路径）
  if (fromInside && toInside) return null;
  if (!Array.isArray(colliders) || colliders.length === 0) return null;
  const offset = Math.max(18, Number(approachOffset) || 30);
  const expanded = expandRingOutward(vertices, FENCE_ROUTE_CLEARANCE);
  const ringCount = expanded.length;
  const nearestVertexIndex = point => {
    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < ringCount; index += 1) {
      const vertex = expanded[index];
      const distance = Math.hypot(point.x - vertex[0], point.y - vertex[1]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    return bestIndex;
  };
  const startIndex = nearestVertexIndex({ x: fx, y: fy });
  // 环外→环内：优先命中多小兵共享路线缓存（同最近环节点直接沿用上一名小兵的路径，零重算）
  const outInCacheKey = routeCache && !fromInside && toInside ? `oi|${startIndex}` : null;
  if (outInCacheKey) {
    const cached = routeCache.get(outInCacheKey);
    if (cached) return trimRouteStart(cached, fx, fy);
  }
  // 直线已被缺口/门洞打通（或本就无阻挡）→ 直达
  if (!segmentIntersectsAnyCollider({ x: fx, y: fy }, { x: tx, y: ty }, colliders)) return null;
  if (!fromInside && !toInside) {
    // 环外同侧被栅栏隔开（比如绕营行走）：沿外扩环外围绕到目标最近顶点
    const goalIndex = nearestVertexIndex({ x: tx, y: ty });
    if (startIndex === goalIndex) return null;
    const cacheKey = routeCache ? `oo|${startIndex}|${goalIndex}` : null;
    const cached = cacheKey ? routeCache.get(cacheKey) : null;
    if (cached) return trimRouteStart(cached, fx, fy);
    // 缓存未命中：按帧预算分片计算（超额本帧回退局部避障，下一帧再算）
    if (cacheKey && routeBudget && routeBudget.remaining <= 0) return null;
    const buildPerimeter = step => {
      const list = [];
      let index = startIndex;
      for (let guard = 0; guard <= ringCount; guard += 1) {
        const vertex = expanded[index];
        list.push({ x: vertex[0], y: vertex[1] });
        if (index === goalIndex) break;
        index = (index + step + ringCount) % ringCount;
      }
      return list;
    };
    const clockwise = buildPerimeter(1);
    const counterClockwise = buildPerimeter(-1);
    const clockwiseLength = ringWalkLength(clockwise);
    const counterLength = ringWalkLength(counterClockwise);
    const route = {
      points: clockwiseLength <= counterLength ? clockwise : counterClockwise,
      gateSegId: null
    };
    if (cacheKey) {
      routeCache.set(cacheKey, route);
      if (routeBudget) routeBudget.remaining -= 1;
    }
    return trimRouteStart(route, fx, fy);
  }
  if (!Array.isArray(gates) || gates.length === 0) return null;
  // 环外→环内缓存未命中：同样走每帧寻路预算，超额先让位（下帧继续计算）
  if (outInCacheKey && routeBudget && routeBudget.remaining <= 0) return null;
  let bestRoute = null;
  for (const gate of gates) {
    const gx = Number(gate?.x);
    const gy = Number(gate?.y);
    const angle = Number(gate?.angle);
    if (![gx, gy, angle].every(Number.isFinite)) continue;
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    // 门洞法线朝环内还是环外：以偏移测试点是否落入环内判定
    const probeInside = isPointInFenceRing(vertices, gx + nx * 24, gy + ny * 24);
    const inX = probeInside ? nx : -nx;
    const inY = probeInside ? ny : -ny;
    const insidePoint = { x: gx + inX * offset, y: gy + inY * offset };
    const outsidePoint = { x: gx - inX * offset, y: gy - inY * offset };
    let points = [];
    let cost = 0;
    if (fromInside) {
      // 环内→环外：门内站位 → 门外站位
      points = [insidePoint, outsidePoint];
      cost = Math.hypot(fx - insidePoint.x, fy - insidePoint.y)
        + Math.hypot(outsidePoint.x - tx, outsidePoint.y - ty);
    } else {
      // 环外→环内：先沿外扩环外围绕到该门外侧，再穿门洞到内侧
      const gateIndex = nearestVertexIndex(outsidePoint);
      const buildWalk = step => {
        const list = [];
        let index = startIndex;
        for (let guard = 0; guard <= ringCount; guard += 1) {
          const vertex = expanded[index];
          list.push({ x: vertex[0], y: vertex[1], isRing: true });
          if (index === gateIndex) break;
          index = (index + step + ringCount) % ringCount;
        }
        list.push({ x: outsidePoint.x, y: outsidePoint.y });
        list.push({ x: insidePoint.x, y: insidePoint.y });
        return { list, length: ringWalkLength(list) };
      };
      const clockwise = buildWalk(1);
      const counterClockwise = buildWalk(-1);
      const walk = clockwise.length <= counterClockwise.length ? clockwise : counterClockwise;
      points = walk.list;
      cost = walk.length;
    }
    // 可通行性：外扩环自身绕行段按构造已净空 36px（跳过逐段扫描，热路径），
    // 只检查末环点→门外 → 穿门洞这些可能与栅栏相交的段（路线计算与具体起点无关，便于共享复用）。
    let clear = true;
    let previous = null;
    for (const point of points) {
      if (previous && !(previous.isRing === true && point.isRing === true)
        && segmentIntersectsAnyCollider(previous, point, colliders)) {
        clear = false;
        break;
      }
      previous = point;
    }
    if (!bestRoute || (clear && !bestRoute.clear) || (clear === bestRoute.clear && cost < bestRoute.cost)) {
      bestRoute = { gate, points, clear, cost };
    }
  }
  if (!bestRoute) return null;
  const route = {
    points: bestRoute.points,
    gateSegId: bestRoute.gate?.segId ?? null
  };
  if (outInCacheKey && routeCache && !routeCache.has(outInCacheKey)) {
    routeCache.set(outInCacheKey, route);
    if (routeBudget) routeBudget.remaining -= 1;
  }
  return trimRouteStart(route, fx, fy);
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
  isInsideCampRadius,
  isPointInFenceRing,
  resolveCampFenceNavigationRoute
};
