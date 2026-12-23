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
 * FenceSpriteDraw - 2.5D 贴图体积厚度绘制（运行时 EntityRenderer2D、蓝图编辑器预览共用）
 *
 * 栅栏段/营门（groundAlign）与据点建筑原本都是单张平面贴图直立在底边中点上，侧看像纸片。
 * 这里按贴图 alpha 剪影沿挤出方向叠出暗色侧壁（不使用亮色描边，避免出现「白线/贴纸边」），
 * 缓存为离屏画布（每张贴图每种参数只构建一次，逐帧仅多一次 drawImage），原贴图仍画在最上层：
 * - 栅栏：挤出方向 = 屏幕下方 + 沿墙面法线倾斜（由 resolveFenceExtrudeLean 按边角计算），
 *   墙体像有真实厚度的土/木/石墙，而不是垂直向下的投影；
 * - 建筑：沿右下斜向挤出（leanRatio≈0.5），露出右侧与底部暗面，形成 3/4 体积；
 * - 软组织阴影（低 alpha 像素，如贴图自带地面椭圆）在构建剪影时剔除，避免被重复叠画成黑条；
 * - 原贴图本体区域用 destination-out 扣掉，露出的厚度只出现在轮廓外侧，不污染本体。
 *
 * 调用约定：必须在「已 translate 到底边中点 + 已应用 groundAlign/旋转变换」的局部坐标系内调用，
 * 局部原点为底边中点，向上为负 y（与 EntityRenderer2D._renderSprite 的静态贴图绘制一致）。
 * 建筑顶左坐标便捷入口 drawIsoBuildingSprite 供编辑器 ref 渲染与运行时 building 实体共用，
 * 保证「预览 = 落成表现」。
 */

/** 栅栏侧厚相对贴图渲染高度的比例（100px 高栅栏约 12px 侧面厚度）。 */
export const FENCE_SPRITE_EXTRUDE_RATIO = 0.12;
/** 栅栏侧壁颜色（暗木/暗土色，比主体暗一档，不是纯黑）。 */
const FENCE_EXTRUDE_TINT = '#2e2014';

/** 建筑底部侧厚比例与右下挤出倾斜（斜 45° 3/4 建筑体积）。 */
export const BUILDING_SPRITE_BOTTOM_RATIO = 0.09;
export const BUILDING_SPRITE_LEAN_RATIO = 0.5;
const BUILDING_EXTRUDE_TINT = '#2b2018';

/** alpha 低于该值的像素（地面椭圆阴影、柔光）不参与挤出，避免阴影被叠成厚黑条。 */
const SILHOUETTE_ALPHA_THRESHOLD = 56;

/** image → canvas|null：剔除软组织阴影后的原始轮廓遮罩（每张贴图只读一次像素）。 */
const maskedSilhouetteCache = new WeakMap();
/** image → Map(tint, canvas|null)：按颜色缓存的同尺寸单色剪影画布。 */
const tintedSilhouetteCache = new WeakMap();
/** image → Map(key, rim|null)：按厚度参数缓存的体积画布。 */
const rimCanvasCache = new WeakMap();

function sourceSize(image) {
  if (!image) return null;
  const width = Number(image.naturalWidth || image.width) || 0;
  const height = Number(image.naturalHeight || image.height) || 0;
  if (!(width > 0) || !(height > 0)) return null;
  return { width, height };
}

/**
 * 计算栅栏沿墙面法线的挤出倾斜比（局部 x 偏移 / 局部 y 挤出高度）：
 * 让侧壁朝向屏幕下方（观察者），左右两条斜边分别向左右外侧挤出，避免直上直下的「纸壳」感。
 * @param {number} angle - 栅栏段方向角（弧度）
 * @param {number} xAxis - groundAlign 剪切的水平轴系数（已按 GROUND_ALIGN_MIN_COS 钳制，带符号）
 * @returns {number}
 */
export function resolveFenceExtrudeLean(angle, xAxis) {
  const axis = Number(xAxis);
  const sin = Math.sin(Number(angle) || 0);
  if (!Number.isFinite(axis) || Math.abs(axis) < 1e-6) return 0;
  const denom = axis * axis + sin * sin;
  if (!(denom > 1e-6)) return 0;
  return Math.max(-1, Math.min(1, -sin / denom));
}

/** 构建剔除低 alpha 软组织后的轮廓遮罩（保持抗锯齿边缘 alpha；每张贴图只读一次像素）。 */
function getMaskedSilhouette(image) {
  if (!image || typeof image !== 'object' || typeof document === 'undefined') return null;
  if (maskedSilhouetteCache.has(image)) return maskedSilhouetteCache.get(image);
  const size = sourceSize(image);
  if (!size) {
    maskedSilhouetteCache.set(image, null);
    return null;
  }
  const { width, height } = size;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    maskedSilhouetteCache.set(image, null);
    return null;
  }
  ctx.drawImage(image, 0, 0, width, height);
  try {
    const imageData = ctx.getImageData(0, 0, width, height);
    const pixels = imageData.data;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] < SILHOUETTE_ALPHA_THRESHOLD) pixels[index] = 0;
    }
    ctx.putImageData(imageData, 0, 0);
  } catch (error) {
    // 跨域/非 DOM 环境无法读写像素时退回完整 alpha 剪影，不中断绘制
  }
  maskedSilhouetteCache.set(image, canvas);
  return canvas;
}

/** 由轮廓遮罩派生单色剪影（无像素回读，只做一次 source-in 着色）。 */
function buildTintedSilhouette(image, tint) {
  const masked = getMaskedSilhouette(image);
  if (!masked) return null;
  const canvas = document.createElement('canvas');
  canvas.width = masked.width;
  canvas.height = masked.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(masked, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

function getTintedSilhouette(image, tint) {
  let map = tintedSilhouetteCache.get(image);
  if (!map) {
    map = new Map();
    tintedSilhouetteCache.set(image, map);
  }
  if (map.has(tint)) return map.get(tint);
  const silhouette = buildTintedSilhouette(image, tint);
  map.set(tint, silhouette);
  return silhouette;
}

function normalizeVolumeSpec({
  bottomRatio = 0,
  leanRatio = 0,
  bottomTint = '#2b2018'
} = {}) {
  const bottom = Number(bottomRatio);
  const lean = Number(leanRatio);
  return {
    bottomRatio: Number.isFinite(bottom) && bottom > 0 ? bottom : 0,
    leanRatio: Number.isFinite(lean) ? Math.max(-1, Math.min(1, lean)) : 0,
    bottomTint: typeof bottomTint === 'string' && bottomTint ? bottomTint : '#2b2018'
  };
}

/** 构建体积画布（底面暗侧；原贴图本体区域被扣空，只留轮廓外侧厚度）。 */
function buildRimCanvas(image, spec) {
  if (!image || typeof document === 'undefined') return null;
  const size = sourceSize(image);
  if (!size) return null;
  const { width: srcW, height: srcH } = size;
  const bottomPx = spec.bottomRatio > 0 ? Math.max(2, Math.round(srcH * spec.bottomRatio)) : 0;
  if (!(bottomPx > 0)) return null;
  const leanPx = Math.round(bottomPx * spec.leanRatio);
  const padLeft = Math.max(0, -leanPx);
  const padRight = Math.max(0, leanPx);
  const canvas = document.createElement('canvas');
  canvas.width = srcW + padLeft + padRight;
  canvas.height = srcH + bottomPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const baseX = padLeft;
  const baseY = 0;
  const tinted = getTintedSilhouette(image, spec.bottomTint);
  const original = tinted;
  if (!tinted) return null;
  // 沿 (leanPx, bottomPx) 逐层叠出连续侧壁（步长 2px，兼顾平滑与构建耗时）
  const steps = Math.max(1, Math.ceil(bottomPx / 2));
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    ctx.drawImage(tinted, baseX + leanPx * t, baseY + bottomPx * t, srcW, srcH);
  }
  // 扣掉原贴图轮廓：厚度只显示在本体外侧，本体由调用方用原图覆盖
  if (original) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(original, baseX, baseY, srcW, srcH);
    ctx.globalCompositeOperation = 'source-over';
  }
  return { canvas, srcW, srcH, bottomPx, padLeft };
}

function getRimCanvas(image, spec) {
  let map = rimCanvasCache.get(image);
  if (!map) {
    map = new Map();
    rimCanvasCache.set(image, map);
  }
  const key = `${spec.bottomRatio}|${spec.leanRatio}|${spec.bottomTint}`;
  if (map.has(key)) return map.get(key);
  const rim = buildRimCanvas(image, spec);
  map.set(key, rim);
  return rim;
}

/** 在当前局部坐标系（原点=底边中点、向上为负 y）绘制体积层，返回底面挤出像素高度。 */
function drawRimLayer(ctx, image, width, height, spec) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!ctx || !image || !(w > 0) || !(h > 0)) return 0;
  const rim = getRimCanvas(image, spec);
  if (!rim) return 0;
  const scaleX = w / rim.srcW;
  const scaleY = h / rim.srcH;
  ctx.drawImage(
    rim.canvas,
    -w / 2 - rim.padLeft * scaleX,
    -h,
    rim.canvas.width * scaleX,
    rim.canvas.height * scaleY
  );
  return h * spec.bottomRatio;
}

/**
 * 只绘制栅栏贴图的体积厚度（画在正贴图之前）。
 * @param {CanvasRenderingContext2D} ctx - 已处于地面贴合局部坐标系的上下文
 * @param {CanvasImageSource} image - 栅栏/营门贴图
 * @param {{width:number, height:number, extrudeRatio?:number, leanRatio?:number}} spec - 与正贴图相同的渲染宽高
 * @returns {number} 实际底部侧厚像素（未生成剪影时为 0）
 */
export function drawFenceSpriteThickness(ctx, image, {
  width,
  height,
  extrudeRatio = FENCE_SPRITE_EXTRUDE_RATIO,
  leanRatio = 0
} = {}) {
  const bottomRatio = Number(extrudeRatio) > 0 ? Number(extrudeRatio) : FENCE_SPRITE_EXTRUDE_RATIO;
  return drawRimLayer(ctx, image, width, height, normalizeVolumeSpec({
    bottomRatio,
    leanRatio,
    bottomTint: FENCE_EXTRUDE_TINT
  }));
}

/**
 * 绘制带厚度的 2.5D 栅栏贴图（先底面暗侧、再正贴图；局部坐标原点 = 底边中点）。
 * @param {CanvasRenderingContext2D} ctx - 已处于地面贴合局部坐标系的上下文
 * @param {CanvasImageSource} image - 栅栏/营门贴图
 * @param {{width:number, height:number, extrudeRatio?:number, leanRatio?:number}} spec
 */
export function drawFenceSprite(ctx, image, {
  width,
  height,
  extrudeRatio = FENCE_SPRITE_EXTRUDE_RATIO,
  leanRatio = 0
} = {}) {
  if (!ctx || !image) return;
  drawFenceSpriteThickness(ctx, image, { width, height, extrudeRatio, leanRatio });
  ctx.drawImage(image, -width / 2, -height, width, height);
}

/**
 * 在底边中点局部坐标系内绘制建筑 2.5D 体积层（右下挤出暗侧），不画原贴图。
 * @returns {number} 底部挤出像素高度
 */
export function drawIsoBuildingVolume(ctx, image, {
  width,
  height,
  bottomRatio = BUILDING_SPRITE_BOTTOM_RATIO,
  leanRatio = BUILDING_SPRITE_LEAN_RATIO
} = {}) {
  const bottomValue = Number(bottomRatio);
  const leanValue = Number(leanRatio);
  return drawRimLayer(ctx, image, width, height, normalizeVolumeSpec({
    bottomRatio: Number.isFinite(bottomValue) ? bottomValue : BUILDING_SPRITE_BOTTOM_RATIO,
    leanRatio: Number.isFinite(leanValue) ? leanValue : BUILDING_SPRITE_LEAN_RATIO,
    bottomTint: BUILDING_EXTRUDE_TINT
  }));
}

/**
 * 顶左坐标绘制带 2.5D 体积厚度的建筑贴图（先厚度层、再正贴图）。
 * 编辑器 SceneEditorCanvas ref 建筑预览与运行时 EntityRenderer2D building 实体共用同一入口。
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} image
 * @param {{x:number, y:number, width:number, height:number}} bounds - 顶左坐标与渲染宽高
 * @param {Object} [options] - 覆盖 bottomRatio/leanRatio
 */
export function drawIsoBuildingSprite(ctx, image, {
  x,
  y,
  width,
  height,
  ...options
} = {}) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!ctx || !image || !(w > 0) || !(h > 0)) return;
  const left = Number(x) || 0;
  const top = Number(y) || 0;
  ctx.save();
  ctx.translate(left + w / 2, top + h);
  drawIsoBuildingVolume(ctx, image, { ...options, width: w, height: h });
  ctx.drawImage(image, -w / 2, -h, w, h);
  ctx.restore();
}
