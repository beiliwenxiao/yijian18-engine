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
 * WorldLogicViewTransform - 世界逻辑层坐标 → 屏幕像素变换的唯一工具。
 *
 * 两种形态：
 * - grid：沿用大地图缩略图网格（格宽 thumbW/格高 thumbH + labelH + gap），
 *   供大地图页的内嵌逻辑叠加层使用；
 * - plane：连续平面（scale/offset），供独立据点与路径画布的缩放/平移使用。
 * 节点/边位置始终是 region 世界坐标，画布只做投影，写入前必须经 pixelToWorld 还原。
 */

const isFinitePoint = position => Boolean(position)
  && Number.isFinite(Number(position.x))
  && Number.isFinite(Number(position.y));

const finiteOr = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

/**
 * 缩略图网格变换（与 `.wme-grid` 格子布局一一对应；标签/间隙内返回 null）。
 * @param {Object} options
 * @param {Object} options.region - { chunkWidth, chunkHeight, cols, rows }
 * @param {Object} options.metrics - { thumbW, thumbH, labelH, gap }
 */
export function createGridLogicViewTransform({ region, metrics = {} } = {}) {
  const cols = Math.max(0, Math.floor(finiteOr(region?.cols, 0)));
  const rows = Math.max(0, Math.floor(finiteOr(region?.rows, 0)));
  const chunkWidth = finiteOr(region?.chunkWidth, 0);
  const chunkHeight = finiteOr(region?.chunkHeight, 0);
  const thumbW = finiteOr(metrics.thumbW, 0);
  const thumbH = finiteOr(metrics.thumbH, 0);
  const labelH = Math.max(0, finiteOr(metrics.labelH, 0));
  const gap = Math.max(0, finiteOr(metrics.gap, 0));
  const cellW = thumbW + gap;
  const cellH = thumbH + labelH + gap;
  const valid = cols > 0 && rows > 0 && chunkWidth > 0 && chunkHeight > 0 && thumbW > 0 && thumbH > 0;

  const worldToPixel = position => {
    if (!valid || !isFinitePoint(position)) return null;
    const x = Number(position.x);
    const y = Number(position.y);
    const colF = x / chunkWidth;
    const rowF = y / chunkHeight;
    if (colF < 0 || rowF < 0 || colF >= cols || rowF >= rows) return null;
    const col = Math.floor(colF);
    const row = Math.floor(rowF);
    return {
      x: col * cellW + (colF - col) * thumbW,
      y: row * cellH + (rowF - row) * thumbH
    };
  };

  const pixelToWorld = (pixelX, pixelY) => {
    if (!valid || !Number.isFinite(pixelX) || !Number.isFinite(pixelY)) return null;
    const col = Math.floor(pixelX / cellW);
    const row = Math.floor(pixelY / cellH);
    if (col < 0 || row < 0 || col >= cols || row >= rows) return null;
    const fracX = (pixelX - col * cellW) / thumbW;
    const fracY = (pixelY - row * cellH) / thumbH;
    if (fracX < 0 || fracX >= 1 || fracY < 0 || fracY >= 1) return null;
    return { x: (col + fracX) * chunkWidth, y: (row + fracY) * chunkHeight };
  };

  return {
    mode: 'grid',
    worldToPixel,
    pixelToWorld,
    bounds: { width: Math.max(0, cols * cellW - gap), height: Math.max(0, rows * cellH - gap) }
  };
}

/**
 * 连续平面变换：pixel = world * scale + offset。
 * @param {Object} [options]
 * @param {number} [options.scale=1] - 显示像素 / 世界像素
 * @param {number} [options.offsetX=0]
 * @param {number} [options.offsetY=0]
 */
export function createPlaneLogicViewTransform({ scale = 1, offsetX = 0, offsetY = 0 } = {}) {
  const s = Number.isFinite(Number(scale)) && Number(scale) > 0 ? Number(scale) : 1;
  const ox = Number.isFinite(Number(offsetX)) ? Number(offsetX) : 0;
  const oy = Number.isFinite(Number(offsetY)) ? Number(offsetY) : 0;

  return {
    mode: 'plane',
    scale: s,
    offsetX: ox,
    offsetY: oy,
    worldToPixel(position) {
      if (!isFinitePoint(position)) return null;
      return { x: Number(position.x) * s + ox, y: Number(position.y) * s + oy };
    },
    pixelToWorld(pixelX, pixelY) {
      if (!Number.isFinite(pixelX) || !Number.isFinite(pixelY)) return null;
      return { x: (pixelX - ox) / s, y: (pixelY - oy) / s };
    }
  };
}

/**
 * 把世界包围盒适配进视口（contain + 居中），用于「适配全图」。
 * @param {Object} options
 * @param {{minX:number,minY:number,maxX:number,maxY:number}|{x:number,y:number,width:number,height:number}} options.worldBounds
 * @param {{width:number,height:number}} options.viewport
 * @param {number} [options.padding=0]
 */
export function fitPlaneLogicViewTransform({ worldBounds, viewport = {}, padding = 0 } = {}) {
  const minX = finiteOr(worldBounds?.minX ?? worldBounds?.x, 0);
  const minY = finiteOr(worldBounds?.minY ?? worldBounds?.y, 0);
  const width = finiteOr(worldBounds?.width, finiteOr(worldBounds?.maxX, 0) - minX);
  const height = finiteOr(worldBounds?.height, finiteOr(worldBounds?.maxY, 0) - minY);
  const viewW = finiteOr(viewport.width, 0);
  const viewH = finiteOr(viewport.height, 0);
  const pad = Math.max(0, finiteOr(padding, 0));
  if (!(width > 0) || !(height > 0) || !(viewW > 0) || !(viewH > 0)) {
    return createPlaneLogicViewTransform();
  }
  const usableW = viewW - pad * 2;
  const usableH = viewH - pad * 2;
  if (!(usableW > 0) || !(usableH > 0)) return createPlaneLogicViewTransform();
  const scale = Math.min(usableW / width, usableH / height);
  if (!(scale > 0)) return createPlaneLogicViewTransform();
  return createPlaneLogicViewTransform({
    scale,
    offsetX: (viewW - width * scale) / 2 - minX * scale,
    offsetY: (viewH - height * scale) / 2 - minY * scale
  });
}

export default createPlaneLogicViewTransform;
