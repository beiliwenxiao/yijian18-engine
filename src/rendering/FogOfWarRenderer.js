/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * FogOfWarRenderer.js
 * 局部战争迷雾离屏雾布渲染器（M1）：
 * - 离屏 canvas 尺寸 = cols × rows（1 格 = 1 texel），复用同一张 ImageData；
 * - 仅当 displayRevision 变化或底层 displayAlpha 缓冲被替换（读档重建网格）时 putImageData；
 * - 主画布每帧只做 1 次 9 参 drawImage（源矩形外扩 1 格并开双线性平滑，天然羽化无马赛克）；
 * - 严禁 destination-out 擦主画布、严禁逐格 fillRect、严禁设置 ctx.filter。
 */

export class FogOfWarRenderer {
  /**
   * @param {{createCanvas?:Function}} [options] 测试可注入离屏 canvas 工厂
   */
  constructor(options = {}) {
    this._createCanvas = typeof options.createCanvas === 'function'
      ? options.createCanvas
      : () => (typeof document !== 'undefined' && document.createElement
        ? document.createElement('canvas')
        : (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : null));
    this._canvas = null;
    this._ctx = null;
    this._imageData = null;
    this._width = 0;
    this._height = 0;
    this._lastDisplayRevision = -1;
    this._lastDisplayAlphaRef = null;
  }

  _resolveSnapshot(source) {
    if (!source) return null;
    if (typeof source.getLocalFogSnapshot === 'function') return source.getLocalFogSnapshot();
    if (source.displayAlpha && Number.isFinite(source.cols) && Number.isFinite(source.rows)) return source;
    return null;
  }

  _ensureBuffer(cols, rows) {
    const validSize = Number.isFinite(cols) && Number.isFinite(rows) && cols > 0 && rows > 0;
    if (!validSize) return false;
    if (this._canvas && this._width === cols && this._height === rows && this._imageData) return true;

    const canvas = this._canvas || this._createCanvas();
    if (!canvas) return false;
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    this._canvas = canvas;
    this._ctx = ctx;
    this._width = cols;
    this._height = rows;
    this._imageData = typeof ctx.createImageData === 'function'
      ? ctx.createImageData(cols, rows)
      : (typeof ctx.getImageData === 'function' ? ctx.getImageData(0, 0, cols, rows) : null);
    if (!this._imageData) return false;
    this._lastDisplayRevision = -1;
    this._lastDisplayAlphaRef = null;
    return true;
  }

  _syncPixels(snapshot) {
    if (snapshot.displayRevision === this._lastDisplayRevision
      && snapshot.displayAlpha === this._lastDisplayAlphaRef) {
      return;
    }
    const data = this._imageData.data;
    const alpha = snapshot.displayAlpha;
    const color = Array.isArray(snapshot.unexploredColor) ? snapshot.unexploredColor : [10, 14, 22];
    const r = color[0] | 0;
    const g = color[1] | 0;
    const b = color[2] | 0;
    const count = Math.min(this._width * this._height, alpha.length);
    for (let i = 0; i < count; i += 1) {
      const offset = i * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = alpha[i];
    }
    this._ctx.putImageData(this._imageData, 0, 0);
    this._lastDisplayRevision = snapshot.displayRevision;
    this._lastDisplayAlphaRef = snapshot.displayAlpha;
  }

  /**
   * 确保离屏雾布与 ImageData 已同步，返回 { canvas, snapshot } 供主画面与小地图共用同一张雾布。
   * 未激活局部迷雾或环境不支持离屏 canvas 时返回 null。
   */
  ensureFogCanvas(source) {
    const snapshot = this._resolveSnapshot(source);
    if (!snapshot) return null;
    if (!this._ensureBuffer(snapshot.cols, snapshot.rows)) return null;
    this._syncPixels(snapshot);
    return { canvas: this._canvas, snapshot };
  }

  /** 取已就绪的离屏雾布 canvas（未初始化或环境不支持时返回 null）。 */
  getFogCanvas(source = null) {
    if (source) return this.ensureFogCanvas(source)?.canvas || null;
    return this._canvas || null;
  }

  _unexploredFillStyle(snapshot) {
    const color = Array.isArray(snapshot.unexploredColor) ? snapshot.unexploredColor : [10, 14, 22];
    const alpha = Number.isFinite(snapshot.unexploredAlpha) ? snapshot.unexploredAlpha : 0.94;
    return `rgba(${color[0] | 0}, ${color[1] | 0}, ${color[2] | 0}, ${alpha})`;
  }

  /**
   * 在世界层（ctx 已应用世界相机变换）绘制局部迷雾。
   * 源格范围向外扩 1 格并用 9 参 drawImage 画对应世界矩形，双线性放大自带格中心间线性羽化。
   */
  drawWorldFog(ctx, viewBounds, source) {
    const snapshot = this._resolveSnapshot(source);
    if (!ctx || !snapshot || !viewBounds) return false;
    const { cols, rows, originX, originY, cellSize } = snapshot;
    if (!(cellSize > 0) || !(cols > 0) || !(rows > 0)) return false;

    const left = Number(viewBounds.left);
    const top = Number(viewBounds.top);
    const right = Number(viewBounds.right);
    const bottom = Number(viewBounds.bottom);
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return false;

    // 向外扩 1 格防双线性采样在源矩形边缘外溢半 texel 露亮线
    const sx0 = Math.max(0, Math.floor((left - originX) / cellSize) - 1);
    const sy0 = Math.max(0, Math.floor((top - originY) / cellSize) - 1);
    const sx1 = Math.min(cols, Math.ceil((right - originX) / cellSize) + 1);
    const sy1 = Math.min(rows, Math.ceil((bottom - originY) / cellSize) + 1);

    ctx.save();
    try {
      if (sx1 <= sx0 || sy1 <= sy0) {
        // 镜头完全在 region 网格外：纯色兜底（地图外恒为未探索墨黑，不露白底）
        ctx.fillStyle = this._unexploredFillStyle(snapshot);
        ctx.fillRect(left, top, right - left, bottom - top);
        return true;
      }
      const ready = this.ensureFogCanvas(snapshot);
      if (!ready) return false;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        ready.canvas,
        sx0, sy0, sx1 - sx0, sy1 - sy0,
        originX + sx0 * cellSize,
        originY + sy0 * cellSize,
        (sx1 - sx0) * cellSize,
        (sy1 - sy0) * cellSize
      );
      return true;
    } finally {
      ctx.restore();
    }
  }

  /**
   * 供小地图离屏缓存复用同一张雾布：把 srcWorldRect 对应的世界范围叠画到 dstRect（缓存 canvas 坐标）。
   * 使用双线性平滑一次 drawImage；部分重叠时精确换算目标子矩形，完全不重叠时以未探索色兜底。
   */
  drawFogToContext(ctx, srcWorldRect, dstRect, source) {
    const snapshot = this._resolveSnapshot(source);
    if (!ctx || !snapshot || !srcWorldRect || !dstRect) return false;
    const { cols, rows, originX, originY, cellSize } = snapshot;
    if (!(cellSize > 0) || !(cols > 0) || !(rows > 0)) return false;
    if (!(dstRect.width > 0) || !(dstRect.height > 0)) return false;

    const u0 = (srcWorldRect.left - originX) / cellSize;
    const v0 = (srcWorldRect.top - originY) / cellSize;
    const u1 = (srcWorldRect.right - originX) / cellSize;
    const v1 = (srcWorldRect.bottom - originY) / cellSize;
    if (![u0, v0, u1, v1].every(Number.isFinite) || u1 <= u0 || v1 <= v0) return false;

    const cu0 = Math.max(0, Math.min(cols, u0));
    const cv0 = Math.max(0, Math.min(rows, v0));
    const cu1 = Math.max(0, Math.min(cols, u1));
    const cv1 = Math.max(0, Math.min(rows, v1));

    ctx.save();
    try {
      if (cu1 <= cu0 || cv1 <= cv0) {
        ctx.fillStyle = this._unexploredFillStyle(snapshot);
        ctx.fillRect(dstRect.x, dstRect.y, dstRect.width, dstRect.height);
        return true;
      }
      const ready = this.ensureFogCanvas(snapshot);
      if (!ready) return false;
      const scaleX = dstRect.width / (u1 - u0);
      const scaleY = dstRect.height / (v1 - v0);
      const dx = dstRect.x + (cu0 - u0) * scaleX;
      const dy = dstRect.y + (cv0 - v0) * scaleY;
      const dw = (cu1 - cu0) * scaleX;
      const dh = (cv1 - cv0) * scaleY;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(ready.canvas, cu0, cv0, cu1 - cu0, cv1 - cv0, dx, dy, dw, dh);
      return true;
    } finally {
      ctx.restore();
    }
  }

  dispose() {
    if (this._canvas) {
      try {
        this._canvas.width = 0;
        this._canvas.height = 0;
      } catch (_error) { /* best-effort */ }
    }
    this._canvas = null;
    this._ctx = null;
    this._imageData = null;
    this._lastDisplayRevision = -1;
    this._lastDisplayAlphaRef = null;
  }
}

export default FogOfWarRenderer;
