/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-11
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * WaterSourceResolver - 水源解析
 *
 * 水源数据契约：场景图层中 `semanticRole === "water"` 的 shape（河流/小溪/水井/涌泉
 * 统一以此表达，S01 河道先例）。shape 本身表达视觉（fx 预设 river/waterStill）与
 * 碰撞（collide 勾选），本模块只负责**几何查询**，不拥有渲染与阻挡语义。
 *
 * 查询策略：每次调用动态扫描 terrains 的原始图层数据（与跳跃路径探针同策略）——
 * 流式加载替换 chunk 后无需失效处理，编辑器热重载同实例数据也不产生陈旧缓存。
 * 返回坐标为**世界系**（按 terrain.worldOffset 投影一次），调用方（营地选址 ghost）
 * 直接用世界坐标查询，无需二次换算。
 */
export class WaterSourceResolver {
  /** 椭圆近似多边形的边数（距离查询用，精度足够）。 */
  static ELLIPSE_SIDES = 24;

  /**
   * 从场景聚合水源清单（世界坐标）。
   * @param {Object} scene - 游戏场景（读 _terrains，流式空时回退 terrain）
   * @returns {Array<{id:string, name:string, source:Object, points:Array<{x:number,y:number}>, bbox:{minX,minY,maxX,maxY}}>}
   */
  static fromScene(scene) {
    const terrains = scene?._terrains?.length
      ? scene._terrains
      : (scene?.terrain ? [scene.terrain] : []);
    return this.collectWaterSources(terrains);
  }

  /**
   * 聚合多个 terrain 的水源（数组或 Map 均可，与 scene._terrains 两种形态对齐）。
   * @param {Array|Map} terrains
   */
  static collectWaterSources(terrains) {
    const list = terrains instanceof Map ? [...terrains.values()] : (Array.isArray(terrains) ? terrains : []);
    const sources = [];
    for (const terrain of list) {
      const layers = terrain?._sceneDataRaw?.layers;
      if (!Array.isArray(layers)) continue;
      const offset = terrain.worldOffset || { x: 0, y: 0 };
      for (const layer of layers) {
        if (!layer || layer.visible === false || layer.hidden === true) continue;
        for (const obj of layer.objects || []) {
          if (!obj || obj.type !== 'shape') continue;
          if (obj.semanticRole !== 'water') continue;
          const points = this._shapePolygon(obj, offset);
          if (!points || points.length < 3) continue;
          sources.push({
            id: obj.id || '',
            name: obj.name || '',
            source: obj,
            points,
            bbox: this._boundingBox(points)
          });
        }
      }
    }
    return sources;
  }

  /**
   * 点到最近水源的距离（世界坐标）。在任一水源内部返回 0。
   * @returns {number} ≥ 0
   */
  static distanceTo(sources, x, y) {
    const nearest = this.nearestSource(sources, x, y);
    return nearest ? nearest.distance : Number.POSITIVE_INFINITY;
  }

  /**
   * 最近水源与其最近点（供选址 ghost 画「水源指示线」）。
   * @returns {null|{distance:number, point:{x:number,y:number}, sourceId:string, inside:boolean}}
   */
  static nearestSource(sources, x, y) {
    if (!Array.isArray(sources) || sources.length === 0) return null;
    const px = Number(x);
    const py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    let best = null;
    for (const entry of sources) {
      const box = entry.bbox;
      // 包围盒预剔除：距离下界 = 到 bbox 的距离；已命中更近候选时可整源跳过
      const boxDistance = this._distanceToBox(box, px, py);
      if (best && boxDistance >= best.distance && !this._inBox(box, px, py)) continue;
      const result = this._distanceToPolygon(entry.points, px, py);
      if (!result) continue;
      if (!best || result.distance < best.distance) {
        best = {
          distance: result.distance,
          point: result.point,
          sourceId: entry.id,
          inside: result.distance === 0
        };
      }
    }
    return best;
  }

  /** shape → 世界坐标多边形顶点（polygon 直取 points；rect/椭圆按边界近似）。 */
  static _shapePolygon(obj, offset) {
    const ox = Number(offset?.x) || 0;
    const oy = Number(offset?.y) || 0;
    if (Array.isArray(obj.points) && obj.points.length >= 3) {
      return obj.points
        .map(point => Array.isArray(point) ? { x: point[0] + ox, y: point[1] + oy } : null)
        .filter(Boolean);
    }
    const width = Number(obj.width);
    const height = Number(obj.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)
      || typeof obj.x !== 'number' || typeof obj.y !== 'number') return null;
    const cx = obj.x + width / 2 + ox;
    const cy = obj.y + height / 2 + oy;
    const rx = width / 2;
    const ry = height / 2;
    // rect：四角；椭圆/圆：均匀采样近似
    const isEllipse = obj.shapeType === 'ellipse' || obj.shapeType === 'circle';
    const sides = isEllipse ? this.ELLIPSE_SIDES : 4;
    const points = [];
    for (let index = 0; index < sides; index += 1) {
      const angle = (Math.PI * 2 * index) / sides;
      points.push({
        x: cx + Math.cos(angle) * rx * (isEllipse ? 1 : Math.SQRT1_2),
        y: cy + Math.sin(angle) * ry * (isEllipse ? 1 : Math.SQRT1_2)
      });
    }
    return points;
  }

  static _boundingBox(points) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const point of points) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
    return { minX, minY, maxX, maxY };
  }

  static _inBox(box, x, y) {
    return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
  }

  static _distanceToBox(box, x, y) {
    const dx = Math.max(box.minX - x, 0, x - box.maxX);
    const dy = Math.max(box.minY - y, 0, y - box.maxY);
    return Math.hypot(dx, dy);
  }

  /**
   * 点到多边形的距离：内部（偶奇规则）返回 0，否则取各边最近距离。
   * @returns {null|{distance:number, point:{x:number,y:number}}}
   */
  static _distanceToPolygon(points, px, py) {
    if (!Array.isArray(points) || points.length < 3) return null;
    if (this._pointInPolygon(points, px, py)) {
      return { distance: 0, point: { x: px, y: py } };
    }
    let best = null;
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      const candidate = this._distanceToSegment(a, b, px, py);
      if (!best || candidate.distance < best.distance) best = candidate;
    }
    return best;
  }

  /** 偶奇规则点在多边形内判定。 */
  static _pointInPolygon(points, px, py) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
      const xi = points[i].x;
      const yi = points[i].y;
      const xj = points[j].x;
      const yj = points[j].y;
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  /** 点到线段距离与最近点（参数 t 截断到 [0,1]）。 */
  static _distanceToSegment(a, b, px, py) {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lengthSquared = abx * abx + aby * aby;
    let t = 0;
    if (lengthSquared > 0) {
      t = ((px - a.x) * abx + (py - a.y) * aby) / lengthSquared;
      t = Math.max(0, Math.min(1, t));
    }
    const point = { x: a.x + abx * t, y: a.y + aby * t };
    return { distance: Math.hypot(px - point.x, py - point.y), point };
  }
}

export default WaterSourceResolver;
