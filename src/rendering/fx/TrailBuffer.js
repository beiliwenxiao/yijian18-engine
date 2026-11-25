/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

/**
 * TrailBuffer - 区域痕迹缓存（水滩涟漪/湿痕、沙滩压痕的 Canvas2D 实现）
 *
 * 设计（scene-visual-fx 设计文档 §5 M2）：
 *   - 每个带痕迹特效的区域绑定一张 **offscreen 痕迹缓存**（分辨率减半）；
 *   - 实体进入区域时"盖印"（涟漪圈/湿痕/压痕 = 不同图样），同一实体按间距
 *     门控（走出 trailSpacing 才盖下一印），避免原地刷印；
 *   - 痕迹随时间衰减淡出：destination-out 只作用于 **离屏缓存**（绝不碰主画布），
 *     以 FADE_INTERVAL 降频步进（≈每 3-4 帧），衰减节奏由墙钟驱动、渲染被
 *     视口剔除时自然冻结（离屏视口不更新）；
 *   - 预设渲染层每帧把缓存 composite 回主画布（裁剪到 shape）。
 *
 * 性能约定：
 *   - 盖印是少量矢量绘制（每印 ≤3 次 stroke/fill），零逐像素计算；
 *   - 缓存单边像素有上限（MAX_EDGE），超长区域自动再降分辨率，内存有界；
 *   - 缓存条目按最近活动时间回收（场景重载/删除 shape 防泄漏）。
 */

import { ShapeRenderer } from '../ShapeRenderer.js';

/** 衰减步进间隔（秒）：≈ 每 3-4 帧（30fps），降频降低离屏回读成本 */
const FADE_INTERVAL = 0.12;
/** 痕迹缓存分辨率（相对 shape 包围盒）：减半省内存与 composite 带宽 */
const RESOLUTION = 0.5;
/** 缓存单边像素上限：超长区域按此自动再降分辨率 */
const MAX_EDGE = 768;
/** 缓存条目上限：超出后回收最久未活动的痕迹缓存 */
const MAX_ENTRIES = 32;
/** 单区域行走者记忆上限：超出后清理 20s 未更新的条目 */
const MAX_WALKERS = 96;

const PI2 = Math.PI * 2;

/** 痕迹统一倾斜角（2026-11-25 用户裁定：不要正圆痕迹，一律斜 45° 椭圆） */
const TILT_45 = Math.PI / 4;
/** 痕迹椭圆纵横比（短轴/长轴） */
const TRAIL_ECCENTRICITY = 0.55;

/** 解析 '#rrggbb' → [r,g,b]；非法回退灰白 */
function _hexToRgb(hex) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!m) return [0xe8, 0xe8, 0xe8];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 颜色明暗调整：amt ∈ [-1,1]，负变暗正变亮；返回 rgb() 字符串 */
function _shade(hex, amt) {
  const [r, g, b] = _hexToRgb(hex);
  const f = (c) => Math.max(0, Math.min(255, Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt))));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

/**
 * 射线法判断点是否在闭合多边形内（points 支持 [[x,y]] 与 {x,y} 两种顶点格式）。
 * 与 SceneTerrainCollision 的私有实现同款算法——痕迹命中不需要碰撞解算的
 * 推出/穿越逻辑，独立携带轻量版避免渲染层反向依赖碰撞模块。
 */
export function pointInPolygon(points, x, y) {
  if (!Array.isArray(points) || points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const current = points[i], previous = points[j];
    const xi = Array.isArray(current) ? current[0] : current.x;
    const yi = Array.isArray(current) ? current[1] : current.y;
    const xj = Array.isArray(previous) ? previous[0] : previous.x;
    const yj = Array.isArray(previous) ? previous[1] : previous.y;
    if (((yi > y) !== (yj > y)) &&
        (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/**
 * 点是否在 shape 内（polygon/path 射线法；circle/ellipse/rect 解析式）。
 * 与碰撞侧的语义一致：编辑器形状即命中形状。
 */
export function pointInShape(shape, x, y) {
  if (!shape) return false;
  if ((shape.shapeType === 'polygon' || shape.shapeType === 'path') && Array.isArray(shape.points)) {
    return pointInPolygon(shape.points, x, y);
  }
  const bx = shape.x || 0, by = shape.y || 0;
  const bw = shape.width || 0, bh = shape.height || 0;
  if (shape.shapeType === 'circle') {
    return Math.hypot(x - (bx + bw / 2), y - (by + bh / 2)) <= Math.min(bw, bh) / 2;
  }
  if (shape.shapeType === 'ellipse') {
    const nx = (x - (bx + bw / 2)) / (bw / 2 || 1);
    const ny = (y - (by + bh / 2)) / (bh / 2 || 1);
    return nx * nx + ny * ny <= 1;
  }
  return x >= bx && x <= bx + bw && y >= by && y <= by + bh;
}

/** 默认离屏表面工厂；无 2d 上下文环境（jsdom 等）返回 null → 痕迹静默降级 */
function _defaultCreateSurface(w, h) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx } : null;
}

/** 默认秒级时间源 */
function _defaultNow() {
  return typeof performance !== 'undefined' && performance.now
    ? performance.now() / 1000
    : Date.now() / 1000;
}

/**
 * 单个区域的痕迹缓存：世界坐标 → 降分辨率离屏画布。
 * 缓存像素 (bx,by) = (世界坐标 - 包围盒原点) × scale；composite 时按包围盒
 * 原尺寸画回（drawImage 自动放大），裁剪到 shape 在管理器完成。
 */
class TrailBuffer {
  constructor(shape, createSurface) {
    this.shape = shape;
    this.bb = ShapeRenderer.getBBox(shape);
    const scale = Math.min(RESOLUTION, MAX_EDGE / Math.max(this.bb.w, this.bb.h, 1));
    this.scale = scale;
    this.surface = createSurface(this.bb.w * scale, this.bb.h * scale);
  }

  /** 包围盒是否仍然匹配（编辑器拖顶点会改变包围盒，失配则由管理器重建缓存） */
  matches(shape) {
    const bb = ShapeRenderer.getBBox(shape);
    return Math.abs(bb.x - this.bb.x) < 0.5 && Math.abs(bb.y - this.bb.y) < 0.5 &&
      Math.abs(bb.w - this.bb.w) < 0.5 && Math.abs(bb.h - this.bb.h) < 0.5;
  }

  /** 盖印一个痕迹图样（世界坐标） */
  stamp(x, y, params) {
    const g = this.surface.ctx;
    const bx = (x - this.bb.x) * this.scale;
    const by = (y - this.bb.y) * this.scale;
    const mode = params.trailMode;
    const size = Math.max(1, params.trailSize) * this.scale;
    const alpha = Math.max(0, Math.min(1, params.trailAlpha));
    if (mode === 'ripple') {
      // 涟漪：柔心 + 双环（水滩踩水/涉水的扩散水纹）——斜 45° 椭圆（用户裁定，不要正圆）
      g.save();
      g.translate(bx, by);
      g.rotate(TILT_45);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, size * 0.9);
      grad.addColorStop(0, `rgba(255,255,255,${alpha * 0.5})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.save();
      g.scale(1, TRAIL_ECCENTRICITY); // 径向渐变本身是圆，沿旋转后短轴压扁成椭圆
      g.beginPath();
      g.arc(0, 0, size * 0.9, 0, PI2);
      g.fill();
      g.restore();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.4;
      g.globalAlpha = alpha;
      g.beginPath();
      g.ellipse(0, 0, size, size * TRAIL_ECCENTRICITY, 0, 0, PI2);
      g.stroke();
      g.globalAlpha = alpha * 0.6;
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(0, 0, size * 1.7, size * 1.7 * TRAIL_ECCENTRICITY, 0, 0, PI2);
      g.stroke();
      g.restore();
      g.globalAlpha = 1;
    } else if (mode === 'footprint') {
      // 湿痕/脚印：偏亮的小椭圆（水滩边走过留下的湿印）
      g.globalAlpha = alpha;
      g.fillStyle = _shade(params.tint, 0.45);
      g.beginPath();
      g.ellipse(bx, by, size, size * TRAIL_ECCENTRICITY, TILT_45, 0, PI2);
      g.fill();
      g.globalAlpha = 1;
    } else {
      // press 压痕：偏暗的扁椭圆（沙滩/泥地踩出的凹陷）
      g.globalAlpha = alpha * 0.85;
      g.fillStyle = _shade(params.tint, -0.3);
      g.beginPath();
      g.ellipse(bx, by, size * 1.3, size * 0.7, TILT_45, 0, PI2);
      g.fill();
      g.globalAlpha = 1;
    }
  }

  /** 衰减一步：destination-out 作用于离屏缓存（绝不碰主画布） */
  fade(fadeSeconds) {
    const g = this.surface.ctx;
    // 线性感知：trailFade 秒后剩余 ≈ e^-3（视觉上已消失）
    const a = Math.min(0.5, (3 * FADE_INTERVAL) / Math.max(0.1, fadeSeconds));
    g.save();
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = `rgba(0,0,0,${a})`;
    g.fillRect(0, 0, this.surface.canvas.width, this.surface.canvas.height);
    g.restore();
  }

  /** 把痕迹缓存贴回主画布（调用方负责世界坐标系；本方法裁剪到 shape） */
  composite(ctx) {
    const bb = this.bb;
    ctx.save();
    ShapeRenderer.buildPath(ctx, this.shape);
    ctx.clip();
    ctx.drawImage(this.surface.canvas, bb.x, bb.y, bb.w, bb.h);
    ctx.restore();
  }
}

/**
 * TrailFXManager - 痕迹缓存管理器（每个 ZoneFXRenderer 实例持有一份）
 *
 * 职责：
 *   - shape → 痕迹缓存的懒创建/校验/回收；
 *   - 盖印入口：包围盒粗筛 → 点命中 → 间距门控 → 画入缓存；
 *   - 衰减推进：墙钟驱动、FADE_INTERVAL 降频、离屏视口自然冻结；
 *   - composite：预设渲染层每帧调用，先把衰减推进到当前时刻再贴回主画布。
 */
export class TrailFXManager {
  /**
   * @param {Object} [options]
   * @param {() => number} [options.now] - 秒为单位的时间源（默认 performance.now/1000）
   * @param {(w:number,h:number) => {canvas:Object,ctx:Object}|null} [options.createSurface]
   *   - 离屏表面工厂（测试注入记录式 mock）
   */
  constructor(options = {}) {
    this._now = typeof options.now === 'function' ? options.now : _defaultNow;
    this._createSurface = typeof options.createSurface === 'function'
      ? options.createSurface
      : _defaultCreateSurface;
    /** shape → { buffer, walkers: Map(key→{x,y,t}), fadeSeconds, lastActive } */
    this._entries = new Map();
    this._lastFade = this._now();
  }

  /**
   * 盖印入口（游戏实体 / 编辑器虚拟行走者共用）。
   * @param {Object} shape - 带 fx 的 shape
   * @param {Object} params - 已 coerce 的预设参数（须含 trailMode 才是痕迹区域）
   * @param {number} x - 世界坐标（实体脚点）
   * @param {number} y
   * @param {string|number} walkerKey - 行走者标识（实体 id / '__preview'），间距记忆按此隔离
   */
  stamp(shape, params, x, y, walkerKey) {
    if (!params || !params.trailMode) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    // 包围盒粗筛（不创建缓存）：区域外零成本返回
    const bb = ShapeRenderer.getBBox(shape);
    if (x < bb.x || x > bb.x + bb.w || y < bb.y || y > bb.y + bb.h) return;
    if (!pointInShape(shape, x, y)) return;
    const entry = this._entry(shape);
    if (!entry || !entry.buffer.surface) return;
    const now = this._now();
    // 间距门控：同一行走者走出 trailSpacing 才盖下一印，原地不重复刷印
    const walkers = entry.walkers;
    const last = walkers.get(walkerKey);
    if (last) {
      const dx = x - last.x, dy = y - last.y;
      const spacing = Math.max(1, params.trailSpacing);
      if (dx * dx + dy * dy < spacing * spacing) return;
    }
    if (walkers.size >= MAX_WALKERS) {
      for (const [key, item] of walkers) {
        if (now - item.t > 20) walkers.delete(key);
      }
    }
    walkers.set(walkerKey, { x, y, t: now });
    entry.lastActive = now;
    entry.fadeSeconds = params.trailFade;
    entry.buffer.stamp(x, y, params);
  }

  /**
   * 预设渲染层每帧调用：先推进衰减（墙钟+降频），再把缓存贴回主画布。
   * 区域在视口外时渲染被剔除、本方法不会被调 → 缓存自然冻结（离屏不更新）。
   */
  composite(ctx, shape, params) {
    const entry = this._entry(shape);
    if (!entry || !entry.buffer.surface) return;
    if (params?.trailFade) entry.fadeSeconds = params.trailFade;
    entry.lastActive = this._now();
    this._advanceFade();
    entry.buffer.composite(ctx);
  }

  /** 释放全部痕迹缓存（渲染器销毁/测试隔离时调用） */
  dispose() {
    this._entries.clear();
  }

  /**
   * 取或创建 shape 的缓存条目；包围盒失配（编辑器拖顶点）时原地重建。
   * @private
   */
  _entry(shape) {
    if (!shape || !shape.fx?.preset) return null;
    let entry = this._entries.get(shape);
    if (entry && !entry.buffer.matches(shape)) {
      // 包围盒变了：旧缓存作废重建（痕迹清空，编辑器语义正确）
      entry.buffer = new TrailBuffer(shape, this._createSurface);
    }
    if (!entry) {
      entry = {
        buffer: new TrailBuffer(shape, this._createSurface),
        walkers: new Map(),
        fadeSeconds: 3,
        lastActive: this._now()
      };
      this._entries.set(shape, entry);
      this._prune(entry);
    }
    return entry;
  }

  /**
   * 衰减推进：全部活跃缓存按步进间隔衰减（降频，每步 destination-out 一次）。
   * @private
   */
  _advanceFade() {
    const now = this._now();
    const elapsed = now - this._lastFade;
    if (elapsed < FADE_INTERVAL) return;
    const steps = Math.min(4, Math.floor(elapsed / FADE_INTERVAL));
    for (const entry of this._entries.values()) {
      if (!entry.buffer.surface) continue;
      for (let i = 0; i < steps; i++) entry.buffer.fade(entry.fadeSeconds);
    }
    this._lastFade += steps * FADE_INTERVAL;
    if (now - this._lastFade > FADE_INTERVAL * 6) this._lastFade = now;
  }

  /**
   * 缓存条目回收：超出上限时按最近活动时间淘汰最老条目（场景重载/删除 shape
   * 与突发加载都防泄漏）。刚创建的条目不参与本轮淘汰。
   * @private
   */
  _prune(keep) {
    while (this._entries.size > MAX_ENTRIES) {
      let oldestKey = null, oldestTime = Infinity;
      for (const [shape, entry] of this._entries) {
        if (entry === keep) continue;
        if (entry.lastActive < oldestTime) {
          oldestTime = entry.lastActive;
          oldestKey = shape;
        }
      }
      if (!oldestKey) return; // 只剩刚创建的条目
      this._entries.delete(oldestKey);
    }
  }
}

export default TrailFXManager;
