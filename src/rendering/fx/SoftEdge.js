/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { ShapeRenderer } from '../ShapeRenderer.js';

/**
 * SoftEdge - 区域特效软边管理器（M4.5 河流边缘软化 · 方案 B）
 *
 * 问题：区域特效用 clip() 把水色严格裁在多边形边界上，半透明底色到边界
 * 一刀切断，与背景美术没有过渡带（视觉生硬）。
 *
 * 方案：复用 TrailBuffer（M2）的离屏管线——
 *   1. 底色/焦散等内容层画进**离屏区域缓存**（半分辨率 + bbox 外扩边距）；
 *   2. 用预烘焙的**羽化 mask**（shape 填充 + 多层递减 alpha 外扩描边）做
 *      destination-in —— destination 系操作只作用于离屏缓存（主画布禁用
 *      约束不适用，与 M2 同口径）；
 *   3. 回贴主画布：边缘产生「向岸上渐隐」的浸润过渡带（宽度 = edgeFade）。
 *
 * 条纹/泡沫等贴边细节仍在主画布 clip 内绘制（它们本来就该贴水边）。
 *
 * 护栏：条目上限 8（软边区域通常个位数），签名（尺寸+羽化宽）变化原地重建，
 * shape 引用替换后旧条目按 lastUsed 淘汰；jsdom 无 2d 上下文时 composite
 * 返回 false，调用方回落普通 clip 路径（静默降级，与 M2 同款）。
 */

/** 离屏分辨率（M2 同款：0.5，超长区域自动再降） */
const RESOLUTION = 0.5;
/** 离屏单边上限（px，超出自动降分辨率） */
const MAX_EDGE = 768;
/** 条目上限 */
const MAX_ENTRIES = 8;

/** 默认离屏表面工厂（jsdom 无 2d 上下文返回 null → 调用方降级） */
function _defaultCreateSurface(w, h) {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) return null;
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return { canvas, ctx };
}

export class SoftEdgeManager {
  /**
   * @param {Object} [options]
   * @param {(w: number, h: number) => {canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D}|null} [options.createSurface]
   *   离屏表面工厂（测试注入记录式 mock；缺省 document.createElement）
   */
  constructor(options = {}) {
    this._createSurface = typeof options.createSurface === 'function'
      ? options.createSurface
      : _defaultCreateSurface;
    /** shape 引用 → entry {canvas, offCtx, mask, offsetX, offsetY, scale, width, height, signature, lastUsed} */
    this._entries = new Map();
    this._counter = 0;
  }

  /**
   * 软边合成主入口。
   * @param {CanvasRenderingContext2D} ctx - 主画布（世界坐标系）
   * @param {Object} shape - 源 shape（条目 key；引用 + 签名共同决定重建）
   * @param {{x:number,y:number,w:number,h:number}} bb - shape 包围盒
   * @param {number} edgeFade - 向外羽化带宽度（px）
   * @param {(offCtx: CanvasRenderingContext2D) => void} drawContent - 内容绘制回调：
   *   离屏已应用 scale(RES)+translate(-offset)，回调内直接用**世界坐标**绘制
   * @returns {boolean} 是否完成合成（false = 离屏不可用，调用方回落普通路径）
   */
  composite(ctx, shape, bb, edgeFade, drawContent) {
    if (!ctx || typeof drawContent !== 'function') return false;
    const entry = this._ensureEntry(shape, bb, edgeFade);
    if (!entry) return false;
    entry.lastUsed = ++this._counter;

    const { canvas, offCtx, mask, offsetX, offsetY, scale, width, height } = entry;

    // 1 内容层：世界坐标直画（离屏已换算坐标），画完清空边距外的残留
    offCtx.save();
    offCtx.clearRect(0, 0, width, height);
    offCtx.scale(scale, scale);
    offCtx.translate(-offsetX, -offsetY);
    drawContent(offCtx);
    offCtx.restore();

    // 2 羽化 mask：destination-in 只作用于离屏（主画布禁用约束不适用）
    offCtx.save();
    offCtx.globalCompositeOperation = 'destination-in';
    offCtx.drawImage(mask, 0, 0);
    offCtx.restore();

    // 3 回贴主画布（设备像素 → 世界尺寸）
    ctx.drawImage(canvas, offsetX, offsetY, width / scale, height / scale);
    return true;
  }

  /**
   * 取/建条目（签名 = 包围盒尺寸 + 羽化宽度；变化即原地重建，痕迹清空语义正确）。
   * mask 烘焙 = shape 填充 + 多层递减 alpha 外扩描边（描边中心在边界，外半可见
   * → 天然向外羽化；mask 内部 alpha=1 保持水色浓度）。
   */
  _ensureEntry(shape, bb, edgeFade) {
    const signature = `${Math.round(bb.w)}x${Math.round(bb.h)}|${Math.round(edgeFade)}`;
    const hit = this._entries.get(shape);
    if (hit && hit.signature === signature) return hit;

    const fade = Math.max(2, Math.min(32, edgeFade || 0));
    const margin = Math.ceil(fade * 2) + 4;
    const worldW = bb.w + margin * 2;
    const worldH = bb.h + margin * 2;
    const scale = Math.min(RESOLUTION, MAX_EDGE / Math.max(worldW, worldH));
    const width = Math.max(1, Math.ceil(worldW * scale));
    const height = Math.max(1, Math.ceil(worldH * scale));
    const offsetX = bb.x - margin;
    const offsetY = bb.y - margin;

    const surface = this._createSurface(width, height);
    const maskSurface = this._createSurface(width, height);
    if (!surface?.ctx || !maskSurface?.ctx) return null;

    // 烘焙羽化 mask（静态，签名不变则不重画）
    const mctx = maskSurface.ctx;
    mctx.save();
    mctx.scale(scale, scale);
    mctx.translate(-offsetX, -offsetY);
    mctx.fillStyle = '#ffffff';
    this._buildShapePath(mctx, shape);
    mctx.fill();
    // 向外羽化层：4 层递减 alpha（浸润带），描边中心在边界、外半可见
    const layers = [
      [fade * 0.5, 0.5], [fade * 1.0, 0.32], [fade * 1.5, 0.18], [fade * 2.0, 0.08]
    ];
    for (const [lw, alpha] of layers) {
      this._buildShapePath(mctx, shape);
      mctx.strokeStyle = `rgba(255,255,255,${alpha})`;
      mctx.lineWidth = Math.max(1, lw);
      mctx.stroke();
    }
    // 内缘柔化（destination-out 只作用于 mask 离屏）：边界内侧水色稍透，
    // 与外扩羽化合成双向过渡——消除"水色主体到边界 1px 全浓度硬切"
    mctx.save();
    mctx.globalCompositeOperation = 'destination-out';
    const innerLayers = [[fade * 0.6, 0.14], [fade * 0.3, 0.07]];
    for (const [lw, alpha] of innerLayers) {
      this._buildShapePath(mctx, shape);
      mctx.strokeStyle = `rgba(0,0,0,${alpha})`;
      mctx.lineWidth = Math.max(1, lw);
      mctx.stroke();
    }
    mctx.restore();
    mctx.restore();

    const entry = {
      canvas: surface.canvas,
      offCtx: surface.ctx,
      mask: maskSurface.canvas,
      offsetX, offsetY, scale, width, height,
      signature,
      lastUsed: ++this._counter
    };
    this._entries.set(shape, entry);
    this._evict();
    return entry;
  }

  /** shape 路径构建（与渲染层同源 ShapeRenderer，不反向依赖碰撞模块） */
  _buildShapePath(ctx, shape) {
    ShapeRenderer.buildPath(ctx, shape);
  }

  /** 超上限淘汰最久未活动条目 */
  _evict() {
    if (this._entries.size <= MAX_ENTRIES) return;
    const entries = [...this._entries.entries()]
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (this._entries.size > MAX_ENTRIES) {
      const [oldest] = entries.shift();
      this._entries.delete(oldest);
    }
  }

  /** 释放全部离屏缓存（切画布/销毁时可选调用） */
  dispose() {
    this._entries.clear();
  }
}

export default SoftEdgeManager;
