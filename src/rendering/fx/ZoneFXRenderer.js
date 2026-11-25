/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

/**
 * ZoneFXRenderer - 区域视觉特效渲染器（区域"着色器"统一入口）
 *
 * 职责：
 *   - 收集/过滤带 fx 声明的 shape（shape.fx = { preset, params }）；
 *   - 视口裁剪（包围盒外扩，容纳泡沫/条纹溢出）；
 *   - 时间驱动：默认内部时钟（performance.now），可注入 now 便于测试与暂停；
 *   - 按预设注册表分发渲染（ZoneFXPresets），编辑器画布与游戏地形共用同一实现
 *     —— 编辑器所见即运行时所得。
 *
 * 性能约定（设计文档 §性能护栏）：
 *   - 零逐像素计算、不用 ctx.filter，全部为 clip + 贴图平移 + 混合；
 *   - 屏外区域零开销（本类负责剔除）；活动区域数预算由调用方/平台档控制。
 */

import { ShapeRenderer } from '../ShapeRenderer.js';
import { ZoneFXPresets } from './ZoneFXPresets.js';
import { TrailFXManager } from './TrailBuffer.js';
import { SoftEdgeManager } from './SoftEdge.js';

/** 视口剔除时的包围盒外扩（px）：泡沫描边/高光条纹可溢出 shape 包围盒 */
const CULL_MARGIN = 64;

function _defaultNow() {
  return typeof performance !== 'undefined' && performance.now
    ? performance.now() / 1000
    : Date.now() / 1000;
}

/** shape → 闭合多边形顶点（polygon 用 points；rect 用四角；其余 null） */
function _shapePoints(shape) {
  if (Array.isArray(shape?.points) && shape.points.length >= 3) return shape.points;
  if (shape?.shapeType === 'rect' && Number.isFinite(shape.width) && Number.isFinite(shape.height)) {
    const x2 = shape.x + shape.width;
    const y2 = shape.y + shape.height;
    return [[shape.x, shape.y], [x2, shape.y], [x2, y2], [shape.x, y2]];
  }
  return null;
}

/** 多边形周界均匀重采样：返回 {samples:[{x,y,angle}], centroid, total, step}（角度=段切向） */
function _buildFoamPath(shape, step) {
  const points = _shapePoints(shape);
  if (!points) return null;
  // 质心（顶点平均）：泡沫贴岸定向用（指向质心 = 指向水域，与顶点顺序无关）
  let cx = 0;
  let cy = 0;
  for (const [px, py] of points) {
    cx += px;
    cy += py;
  }
  const centroid = { x: cx / points.length, y: cy / points.length };
  const rings = [];
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len <= 0.0001) continue;
    rings.push({ x1, y1, x2, y2, len, angle: Math.atan2(y2 - y1, x2 - x1) });
    total += len;
  }
  if (total < step) return null;
  const samples = [];
  for (let s = 0; s < total; s += step) {
    let remain = s;
    for (const seg of rings) {
      if (remain <= seg.len) {
        const t = remain / seg.len;
        samples.push({
          x: seg.x1 + (seg.x2 - seg.x1) * t,
          y: seg.y1 + (seg.y2 - seg.y1) * t,
          angle: seg.angle
        });
        break;
      }
      remain -= seg.len;
    }
  }
  return { samples, centroid, total, step };
}

export class ZoneFXRenderer {
  /**
   * @param {Object} [options]
   * @param {() => number} [options.now] - 秒为单位的时间源（默认 performance.now/1000）
   */
  constructor(options = {}) {
    this._now = typeof options.now === 'function' ? options.now : _defaultNow;
    /** 贴图图片解析器（imageId → HTMLImageElement）：游戏=assetManager，编辑器=loadedImages 懒加载 */
    this._getImage = typeof options.getImage === 'function' ? options.getImage : null;
    this._patternCache = new Map(); // ctx → Map(`variant:scale` → CanvasPattern)
    // 痕迹缓存管理器（M2 水滩/沙滩）：与渲染器同生命周期，时间源共用
    this._trails = new TrailFXManager({
      now: this._now,
      createSurface: typeof options.createSurface === 'function' ? options.createSurface : undefined
    });
    // 软边合成管理器（河流边缘软化方案 B）：预设经 helpers.soft.composite 走离屏羽化
    this._soft = new SoftEdgeManager({
      createSurface: typeof options.createSurface === 'function' ? options.createSurface : undefined
    });
    /** 浪花贴图沿岸采样缓存（shape 引用 → {samples, total, step}） */
    this._foamPaths = new WeakMap();
    this._helpers = this._makeHelpers();
  }

  /** 注入贴图图片解析器（切画布/换资产源时调用；缺省无贴图 → 程序化兜底） */
  setImageResolver(fn) {
    this._getImage = typeof fn === 'function' ? fn : null;
  }

  _makeHelpers() {
    const cache = this._patternCache;
    const renderer = this;
    return {
      WATER_TILE_SIZE: 256,
      trails: this._trails,
      soft: this._soft,
      getImage(imageId) {
        if (!imageId || !renderer._getImage) return null;
        return renderer._getImage(imageId) || null;
      },
      /** 资产贴图 pattern（按 ctx+imageId 缓存；图片未就绪返回 null → 程序化兜底） */
      imagePattern(ctx, imageId) {
        if (!imageId || typeof ctx.createPattern !== 'function') return null;
        const image = renderer._getImage?.(imageId);
        if (!image) return null;
        let perCtx = cache.get(ctx);
        if (!perCtx) {
          perCtx = new Map();
          cache.set(ctx, perCtx);
        }
        const key = `img:${imageId}`;
        let pat = perCtx.get(key);
        if (!pat) {
          pat = ctx.createPattern(image, 'repeat');
          if (pat) perCtx.set(key, pat);
        }
        return pat || null;
      },
      /**
       * 多边形周界均匀重采样（浪花沿岸 stamping 用）：shape → {samples, total, step}。
       * samples 每项 {x, y, angle}（angle=局部切向，浪花贴图按此旋转贴岸）。
       * 仅支持 polygon/rect（ellipse 等返回 null → 泡沫虚线兜底）。按 shape 引用缓存。
       */
      foamPath(shape, step = 8) {
        if (!shape) return null;
        const cached = renderer._foamPaths.get(shape);
        if (cached && cached.step === step) return cached;
        const built = _buildFoamPath(shape, step);
        if (built) renderer._foamPaths.set(shape, built);
        return built;
      },
      pattern(ctx, variant = 'a') {
        let perCtx = cache.get(ctx);
        if (!perCtx) {
          perCtx = new Map();
          cache.set(ctx, perCtx);
        }
        let pat = perCtx.get(variant);
        if (!pat) {
          pat = ZoneFXPresets.createPattern(ctx, variant);
          if (pat) perCtx.set(variant, pat);
        }
        return pat || null;
      }
    };
  }

  /**
   * 渲染一批对象中所有带 fx 的 shape（游戏地形 / 编辑器图层共用入口）
   * @param {CanvasRenderingContext2D} ctx - 已应用相机变换（世界坐标系）
   * @param {Array} shapes - shape 对象数组（只处理 type==='shape' 且带 fx.preset 的条目）
   * @param {{left,top,right,bottom}} [viewBounds] - 相机世界视野；缺省不剔除
   */
  renderShapes(ctx, shapes, viewBounds = null) {
    if (!Array.isArray(shapes) || shapes.length === 0) return;
    const time = this._now();
    for (const shape of shapes) {
      if (!shape || shape.fx == null || !shape.fx.preset) continue;
      if (shape.type !== undefined && shape.type !== 'shape') continue;
      if (viewBounds && !ZoneFXRenderer.isInView(shape, viewBounds)) continue;
      this.renderShape(ctx, shape, time);
    }
  }

  /**
   * 渲染单个 fx shape（编辑器单对象预览也走这里）
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} shape
   * @param {number} [time] - 秒；缺省用内部时钟
   */
  renderShape(ctx, shape, time = this._now()) {
    const fx = shape?.fx;
    if (!fx || !fx.preset) return;
    const preset = ZoneFXPresets.get(fx.preset);
    if (!preset || typeof preset.render !== 'function') return;
    const params = ZoneFXPresets.coerceParams(fx.preset, fx.params);
    preset.render(ctx, shape, params, time, this._helpers);
  }

  /**
   * 扭曲预览通道（编辑器）：预设声明 renderWarped 时走扭曲通道——河道区域下的
   * 图片（含 paintUnder 静态填充：先于扭曲绘制、随河底一起入快照被扭）按 S 型波
   * 行条位移，水体自身画一次不扭。预设未声明 renderWarped 时回退普通 render
   * （paintUnder 静态绘制一次）。
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} shape
   * @param {Function} [paintUnder] - 河底扭曲之前绘制的底层内容回调
   * @param {number} [time] - 秒；缺省用内部时钟
   * @returns {boolean} 是否按扭曲通道渲染
   */
  renderShapeWarped(ctx, shape, paintUnder = null, time = this._now()) {
    const fx = shape?.fx;
    if (!fx || !fx.preset) return false;
    const preset = ZoneFXPresets.get(fx.preset);
    if (!preset) return false;
    const params = ZoneFXPresets.coerceParams(fx.preset, fx.params);
    if (typeof preset.renderWarped === 'function') {
      preset.renderWarped(ctx, shape, params, time, this._helpers, paintUnder);
      return true;
    }
    preset.render(ctx, shape, params, time, this._helpers);
    paintUnder?.(ctx);
    return false;
  }

  /**
   * fx shape 视口可见性（包围盒外扩 CULL_MARGIN）
   * @param {Object} shape
   * @param {{left,top,right,bounds:right,bottom}} viewBounds
   */
  static isInView(shape, viewBounds) {
    const bb = ShapeRenderer.getBBox(shape);
    return !(
      bb.x - CULL_MARGIN > viewBounds.right ||
      bb.x + bb.w + CULL_MARGIN < viewBounds.left ||
      bb.y - CULL_MARGIN > viewBounds.bottom ||
      bb.y + bb.h + CULL_MARGIN < viewBounds.top
    );
  }

  /**
   * 场景对象数组中是否存在可见层的 fx shape（编辑器预览循环的门控条件）
   * @param {Array<{visible:boolean, objects:Array}>} layers
   */
  static sceneHasFX(layers) {
    if (!Array.isArray(layers)) return false;
    for (const layer of layers) {
      if (!layer || layer.visible === false) continue;
      const objects = layer.objects;
      if (!Array.isArray(objects)) continue;
      for (const obj of objects) {
        if (obj && obj.type === 'shape' && obj.fx?.preset) return true;
      }
    }
    return false;
  }

  /**
   * 痕迹盖印（游戏侧）：一批实体位置喂给单个带痕迹特效的区域。
   * 每区域只做一次参数矫正；命中检测/间距门控/绘制由 TrailFXManager 承担。
   * 非 trail 预设（river/waterStill）静默无操作。
   * @param {Object} shape - 带 fx 的 shape
   * @param {Array} entities - 实体数组（读 transform.position 作为脚点）
   */
  stampTrailShape(shape, entities) {
    const fx = shape?.fx;
    if (!fx || !fx.preset || !Array.isArray(entities)) return;
    const params = ZoneFXPresets.coerceParams(fx.preset, fx.params);
    if (!params.trailMode) return;
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      const position = entity.getComponent?.('transform')?.position;
      if (!position) continue;
      const key = entity.id != null ? entity.id : `e${i}`;
      this._trails.stamp(shape, params, position.x, position.y, key);
    }
  }

  /**
   * 痕迹盖印（编辑器预览）：单点虚拟行走者（李萨如轨迹由编辑器循环喂送）。
   * @param {Object} shape
   * @param {number} x - 世界坐标
   * @param {number} y
   * @param {string|number} [walkerKey] - 行走者标识，默认 '__preview'
   */
  stampTrailAt(shape, x, y, walkerKey = '__preview') {
    const fx = shape?.fx;
    if (!fx || !fx.preset) return;
    const params = ZoneFXPresets.coerceParams(fx.preset, fx.params);
    if (!params.trailMode) return;
    this._trails.stamp(shape, params, x, y, walkerKey);
  }

  /** 释放按 ctx 缓存的 CanvasPattern 与全部痕迹/软边缓存（切画布/销毁时调用可选） */
  dispose() {
    this._patternCache.clear();
    this._trails.dispose();
    this._soft.dispose();
  }
}

export default ZoneFXRenderer;
