/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

/**
 * ZoneFXPresets - 区域视觉特效预设注册表（Canvas2D 程序化"着色器"）
 *
 * 设计（scene-visual-fx 设计文档）：
 *   - 效果声明与实现分离：shape.fx = { preset, params }，策划只编辑声明；
 *   - 每个预设 = { id, name, schema, render(ctx, shape, params, time, helpers) }；
 *   - Canvas2D 伪着色器 = clip 多边形 + 烘焙 pattern 平移（贴图采样）+ 混合，
 *     逐帧零逐像素计算、不使用 ctx.filter（移动端全兼容）；
 *   - schema 同时驱动编辑器参数表单（所见即所得）与运行时参数矫正。
 *
 * 注意：预设内不要使用 ShapeRenderer 的 edgeFade（destination-out 会擦掉
 * 主画布已有内容），边缘表现用泡沫描边等"加法"手段实现。
 */

import { ShapeRenderer } from '../ShapeRenderer.js';

/** 水面焦散纹理烘焙尺寸（px） */
const WATER_TILE_SIZE = 256;
/** 伪随机数生成（确定性种子，烘焙结果跨帧稳定） */
function _seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 解析 '#rrggbb' → [r,g,b]；非法回退天蓝 */
function _hexToRgb(hex) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!m) return [0x2e, 0x6f, 0xb3];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 颜色明暗调整：amt ∈ [-1,1]，负变暗正变亮；返回 rgb() 字符串 */
function _shade(hex, amt) {
  const [r, g, b] = _hexToRgb(hex);
  const f = (c) => Math.max(0, Math.min(255, Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt))));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

/** rgba(color, alpha) 字符串 */
function _rgba(hex, alpha) {
  const [r, g, b] = _hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * 烘焙一张可平铺的水面焦散纹理（透明底 + 白色柔光斑块）。
 * 只在首次渲染时执行一次（烘焙成本不进每帧路径）；
 * 不用 ctx.filter（weapp 兼容），柔边用径向渐变实现；
 * 每个斑块以 3×3 环绕重复绘制保证平铺无缝。
 */
function _bakeWaterTile(variant) {
  const size = WATER_TILE_SIZE;
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) return null;
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return null;  // 无 2d 上下文环境（jsdom 等）：水面层静默降级，基础色/条纹/泡沫照常
  const rand = _seededRandom(variant === 'b' ? 0x9e3779b9 : 0x1f2e3d45);
  const blobs = variant === 'b' ? 14 : 26;
  for (let i = 0; i < blobs; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = (variant === 'b' ? 10 : 16) + rand() * (variant === 'b' ? 22 : 34);
    const ry = rx * (0.35 + rand() * 0.4);
    const rot = rand() * Math.PI;
    const peak = variant === 'b' ? 0.35 : 0.5;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        g.save();
        g.translate(cx + ox * size, cy + oy * size);
        g.rotate(rot);
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, rx);
        grad.addColorStop(0, `rgba(255,255,255,${peak})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.beginPath();
        g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
  }
  return canvas;
}

/** 全局纹理画布缓存（画布跨 ctx 安全，CanvasPattern 不跨 ctx 缓存） */
const _tileCache = new Map();

/**
 * 烘焙熔岩裂纹纹理（M4）：透明底 + 沿随机游走的亮色柔斑链（发光裂缝）。
 * 逐斑 3×3 环绕绘制保证平铺无缝；只在首次渲染时执行一次。
 */
function _bakeLavaTile() {
  const size = WATER_TILE_SIZE;
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) return null;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const rand = _seededRandom(0x0f11a2e7);
  for (let vein = 0; vein < 7; vein++) {
    let x = rand() * size;
    let y = rand() * size;
    let angle = rand() * Math.PI * 2;
    const steps = 8 + Math.floor(rand() * 6);
    for (let s = 0; s < steps; s++) {
      angle += (rand() - 0.5) * 1.2;
      const len = 14 + rand() * 22;
      x += Math.cos(angle) * len;
      y += Math.sin(angle) * len;
      const rx = 3 + rand() * 7;
      const ry = 2 + rand() * 4;
      const glow = 0.45 + rand() * 0.5;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          g.save();
          g.translate(x + ox * size, y + oy * size);
          g.rotate(angle);
          const grad = g.createRadialGradient(0, 0, 0, 0, 0, rx);
          grad.addColorStop(0, `rgba(255,214,120,${glow})`);
          grad.addColorStop(0.45, `rgba(255,138,60,${glow * 0.7})`);
          grad.addColorStop(1, 'rgba(255,90,40,0)');
          g.fillStyle = grad;
          g.beginPath();
          g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
      }
    }
  }
  return canvas;
}

/**
 * 烘焙雾团纹理（M4）：透明底 + 大型白色柔雾斑（低 alpha 叠加出体积感）。
 * 逐斑 3×3 环绕绘制保证平铺无缝。
 */
function _bakeFogTile() {
  const size = WATER_TILE_SIZE;
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) return null;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const rand = _seededRandom(0x9091ca7f);
  for (let i = 0; i < 12; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const r = 40 + rand() * 70;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const grad = g.createRadialGradient(
          cx + ox * size, cy + oy * size, 0,
          cx + ox * size, cy + oy * size, r
        );
        grad.addColorStop(0, 'rgba(255,255,255,0.16)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.beginPath();
        g.ellipse(cx + ox * size, cy + oy * size, r, r * 0.7, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  return canvas;
}

/* ------------------------------------------------------------------ */
/* river / waterStill：流动水面（焦散视差滚动 + 高光条纹 + 泡沫描边）     */
/* ------------------------------------------------------------------ */

/**
 * 在裁剪后的 shape 内铺一层平移焦散 pattern。
 * 平移 ctx 而非 pattern.setTransform（DOMMatrix 兼容性），
 * 填充矩形按 tile 尺寸外扩，保证任意偏移下仍覆盖 shape 包围盒。
 */
function _fillPatternLayer(ctx, bb, helpers, { variant, dist, angle, scale, alpha }) {
  const pat = helpers.pattern(ctx, variant, scale);
  if (!pat) return;
  const gx = Math.cos(angle) * dist;
  const gy = Math.sin(angle) * dist;
  const tile = WATER_TILE_SIZE * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(gx, gy);
  ctx.scale(scale, scale);
  ctx.fillStyle = pat;
  const pad = WATER_TILE_SIZE * 2;
  ctx.fillRect(
    (bb.x - pad - gx) / scale, (bb.y - pad - gy) / scale,
    (bb.w + pad * 2) / scale, (bb.h + pad * 2) / scale
  );
  ctx.restore();
}

/**
 * 资产贴图流动层：任意尺寸图片 pattern 平移（贴图采样，零逐像素）。
 * 图片未就绪返回 false（调用方回落程序化焦散）。tileSize 按图片自然宽度换算。
 */
function _fillImageLayer(ctx, bb, helpers, { imageId, dist, angle, scale, alpha }) {
  const pat = helpers.imagePattern?.(ctx, imageId);
  if (!pat) return false;
  const image = helpers.getImage?.(imageId);
  const natural = image?.naturalWidth || image?.width || 128;
  const tile = natural * scale;
  const gx = Math.cos(angle) * dist;
  const gy = Math.sin(angle) * dist;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(gx, gy);
  ctx.scale(scale, scale);
  ctx.fillStyle = pat;
  const pad = natural * 2;
  ctx.fillRect(
    (bb.x - pad - gx) / scale, (bb.y - pad - gy) / scale,
    (bb.w + pad * 2) / scale, (bb.h + pad * 2) / scale
  );
  ctx.restore();
  return true;
}

/** 浪花步进节拍缺省值（0.1 秒切换一次）：贴图 stamping 漂移 + 帧切换共用节奏，可由 foamInterval 参数覆盖 */
const FOAM_STEP_INTERVAL = 0.1;
/** 浪花序列组帧数（gen 脚本 FOAM_FRAMES 同值；每组缺帧自动截断，无需配置） */
const FOAM_FRAME_COUNT = 12;

/**
 * 浪花贴图沿岸 stamping（用户裁定：恢复图片帧动画方式，去掉粒子动画）：
 * 浪花条沿多边形周界闭环排布，按局部切向旋转贴岸，随时间沿岸连续漂移
 * （闭环弧长 % total——回绕恒等吸收，永不跳）。
 * 分布：内向法向（指向质心 = 指向水域，与顶点顺序无关）——浪花主体贴在水侧
 * 岸线上；形态播放（2026-11-25 用户裁定）：**同一朵浪花的循环**——形态图是
 * 同一布局的连续相位帧（涌起→展开→破碎→消散），按帧序循环播放；每条浪花按
 * 沿岸槽位错相（相邻槽错 3 帧，8 帧 gcd=1 全相位覆盖），不齐刷刷。
 * 形态图集合：基础 id = 第 0 帧，`.f1`.. 变体按 FOAM_FRAME_COUNT 逐个探测、首个
 * 缺失截断（实际存在几张用几张，循环取模实际张数）。
 * 播放节奏：foamInterval（秒/帧，缺省 0.1）——换帧与沿岸漂移共用。
 */
function _stampFoamEdge(ctx, shape, p, time, helpers) {
    const interval = Number(p.foamInterval) > 0
    ? Math.max(0.033, Number(p.foamInterval))
    : FOAM_STEP_INTERVAL;
  const frameCount = FOAM_FRAME_COUNT;
  // 岸边泡沫开关与密度并入水波效果勾选（rippleShore 'on,qty'）：未勾选不画；
  // 密度映射沿岸间距（0→1.5×条宽稀疏、100→0.5×条宽稠密）
  const shoreSetup = String(p.rippleShore ?? '1,60').split(',');
  if (shoreSetup[0]?.trim() !== '1') return 0;
  const shoreQty = Math.max(0, Math.min(100, Number.parseFloat(shoreSetup[1]) || 0));
  const shoreId = 's01.vfx.foamEdgeStrip';
  // 形态图集合：基础图必有，`.f1`.. 逐个探测、首个缺失截断（缺帧不重试不报错）
  const images = [helpers.getImage?.(shoreId) || null];
  if (images[0]) {
    for (let f = 1; f < frameCount; f++) {
      const img = helpers.getImage?.(`${shoreId}.f${f}`);
      if (!img) break;
      images.push(img);
    }
  }
  if (!images[0]) return 0;
  const cycle = images.length;
  const foamPath = helpers.foamPath?.(shape, 8);
  if (!foamPath) return 0;
  const { samples, total, step } = foamPath;
  const naturalH = images[0].naturalHeight || images[0].height || 48;
  const naturalW = images[0].naturalWidth || images[0].width || 96;
  // 条高 = 泡沫大小（贴图尺寸，foamSize）；离岸偏移范围 = 泡沫范围（foamWidth）
  // ——两个职责拆分（2026-11-26 用户裁定：范围不该影响大小）
  const stripH = Math.max(6, p.foamSize || p.foamWidth);
  const stripW = stripH * (naturalW / naturalH);
  // 间距由岸边泡沫密度驱动：0→1.5×条宽（稀疏）、100→0.5×条宽（稠密）
  // 沿岸位置表：条宽 + 随机间隔累积——均匀间隔太机械不真实（2026-11-26 用户
  // 裁定"间隔随机改为 5-30 像素"，原 10-100 太大）；随机间隔固定 5~30px，
  // 条宽基础间距由密度驱动（见上）；固定 seed 一次生成跨帧稳定
  const gapRand = _seededRandom(0x6f0a77e5);
  const baseScale = 1.5 - shoreQty / 100;
  const positions = [];
  let acc = 0;
  while (acc < total && positions.length < 300) {
    positions.push(acc);
    acc += stripW * baseScale + 5 + gapRand() * 25;
  }
  const stampCount = positions.length;
  // 无泡沫侧（多选）：勾选侧的岸线段不显示泡沫——按 stamp 外法向（指向岸上）
  // 的主轴判定侧别，S 形河道自然分段
  const skipSides = String(p.foamSkipSides ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const hasSkip = skipSides.length > 0;
  // 多边形绕向（shoelace 有向面积）：决定切向左侧法向 N=(-sin,cos) 指向内部还是
  // 外部——绕向对整条周界一致（凹凸多边形都正确），替代不可靠的质心逐点判断
  let signedArea = 0;
  const outline = Array.isArray(shape.points) ? shape.points : null;
  if (outline && outline.length >= 3) {
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % outline.length];
      signedArea += a[0] * b[1] - b[0] * a[1];
    }
  }
  const innerSign = signedArea >= 0 ? 1 : -1;
  // 沿岸漂移：闭环弧长 s0 连续增长（% total 在闭环上恒等——回绕被吸收）。
  // 旧版 offset = time*px % spacing：回绕（周期 spacing/pxPerStep ≈ 10~13s）
  // 时逻辑弧长整体跳一个 spacing——绑 floor(s/spacing) 的参数与物理位置错位
  // 一格 = 全局花纹瞬间跳变（2026-11-26 用户反馈"10 秒后严重跳帧"的根因）
  const pxPerStep = Math.max(2, p.speed * 0.055);
  const s0 = (time * pxPerStep) % total;
  // 泡沫浓度：独立参数 foamAlpha（白色泡沫本就该比水色实）；缺省回退按水色
  // alpha 提升换算且保底 0.55——水色调淡时泡沫仍保持存在感（2026-11-25 用户
  // 反馈"泡沫不够明显"：此前绑死 p.alpha，S01 水色 0.3 → 泡沫仅 0.36）
  const alphaBase = Number(p.foamAlpha) > 0
    ? Math.max(0, Math.min(1, Number(p.foamAlpha)))
    : Math.max(0.55, Math.min(1, p.alpha * 1.6));
  let stamps = 0;
  for (let k = 0; k < stampCount; k++) {
    // 物理弧长（闭环连续：s0 增长 + 随机位置表偏移，% total 吸收回绕）——整条
    // 链连续沿岸平移，条间随机间隔保持不变
    const s = (s0 + positions[k]) % total;
    // 参数绑逻辑条索引 k（漂移/回绕中恒定）：大小/离岸偏移/帧错相全稳定
    const h1 = Math.sin(k * 12.9898) * 43758.5453;
    const frac = h1 - Math.floor(h1);
    const sizeScale = 0.55 + frac * 0.5;
    const sw = stripW * sizeScale;
    const sh = stripH * sizeScale;
    // 内向偏移 = (0.6~1.1) × 泡沫范围（foamWidth），贴岸排布。2026-11-26 用户
    // 终态裁定：泡沫位置贴岸不变，但**允许出现在河道边缘外**——绘制移出 clip
    // 后大条外半越岸自然铺在岸上，不再被裁出直边中断（截断问题的根治）
    const offN = (0.6 + frac * 0.5) * p.foamWidth;
    // 同一朵浪花的循环：槽位错相（×5：相邻槽错 5 帧，gcd(5, 12)=1 → 12 帧
    // 全相位覆盖）+ **帧间交叉淡化**（整帧替换的形态突变即跳动——相位帧连续
    // 混合后动画线性平滑）
    const frameF = (time / interval + Math.floor(frac * cycle) * 5) % cycle;
    const iA = Math.floor(frameF);
    const blend = frameF - iA;
    // 采样插值（闭环：末段从最后采样点插回起点——位置与切向角都平滑）
    const si = s / step;
    const i0 = Math.min(samples.length - 1, Math.floor(si));
    const i1 = (i0 + 1) % samples.length;
    const ft = Math.min(1, si - i0);
    const p0 = samples[i0];
    const p1 = samples[i1];
    let da = p1.angle - p0.angle;
    if (da > Math.PI) da -= Math.PI * 2;
    else if (da < -Math.PI) da += Math.PI * 2;
    const px = p0.x + (p1.x - p0.x) * ft;
    const py = p0.y + (p1.y - p0.y) * ft;
    const pa = p0.angle + da * ft;
    // 内向法向 N=(-sin,cos) = 切向的代数左侧法向；其朝向（内/外）由**多边形绕向**
    // 统一决定——shoelace 有向面积 ≥0（代数 CCW）时 N 指向内部。绕向对整条周界
    // 一致，凹凸多边形都正确；旧版质心判断 ((P-质心)·N 符号) 对**凹多边形**不可
    // 靠——河道 S 形凹段符号翻转 → innerSign 反 → 泡沫偏出边界被 clip 裁掉
    // （"右侧泡沫未显示"的根因，2026-11-26）
    const nxRaw = -Math.sin(pa);
    const nyRaw = Math.cos(pa);
    // 无泡沫侧判定（2026-11-26 用户裁定收紧）：外法向与该侧基准方向的夹角
    // **≤5°** 才隐藏——勾"上"只隐藏水平段，倾斜段仍显示泡沫（主轴判定太宽泛，
    // 略微倾斜的岸线也被整段隐藏）。屏幕坐标 y 向下：+π/2 = 下、-π/2 = 上
    if (hasSkip) {
      const ex = -innerSign * nxRaw;
      const ey = -innerSign * nyRaw;
      const ang = Math.atan2(ey, ex);
      const TOL = Math.PI / 36; // 5°
      const near = (base) =>
        Math.abs(Math.atan2(Math.sin(ang - base), Math.cos(ang - base))) <= TOL;
      const side = near(0) ? 'right'
        : near(Math.PI) ? 'left'
        : near(Math.PI / 2) ? 'bottom'
        : near(-Math.PI / 2) ? 'top'
        : null;
      if (side && skipSides.includes(side)) continue;
    }
    ctx.save();
    ctx.translate(px + nxRaw * innerSign * offN, py + nyRaw * innerSign * offN);
    ctx.rotate(pa);
    // 浪花是柔边特效（非像素画本体）：显式开启插值，缩放/旋转贴岸不吃锯齿
    // （save/restore 包裹不外泄）
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // 相位波动：浪花亮度沿岸错落起伏（错相绑 k 恒定 + time 连续波动，不绑 s
    // ——s 绕闭环一圈跳回 0 会造成相位突跳）
    const alphaWave = alphaBase * (0.85 + 0.15 * Math.sin(time * 1.6 + k * 2.399));
    ctx.globalAlpha = alphaWave * (1 - blend);
    ctx.drawImage(images[iA], -sw / 2, -sh / 2, sw, sh);
    if (blend > 0.02) {
      ctx.globalAlpha = alphaWave * blend;
      ctx.drawImage(images[(iA + 1) % cycle], -sw / 2, -sh / 2, sw, sh);
    }
    ctx.restore();
    stamps++;
  }
  return stamps;
}

/** 河底折射扭曲的离屏快照池（ctx → {canvas, ctx, srcW, srcH}；主画布尺寸变化时重建） */
const _distortBuffers = new Map();

/** 快照池尺寸量化块（设备像素）：按块只增不减，相机移动使可见区 ±1px 抖动时不逐帧重建 */
const SNAPSHOT_BLOCK = 128;

/** 扭曲行条高度（世界 px）：条内位移用线性剪切逼近位移场，8px 下曲率误差 < 0.05px */
const WARP_STRIP_WORLD_H = 8;

/**
 * 解析 ctx 的轴对齐相机变换（设备像素 = 世界 × scale + offset）。
 * 坐标系约定：ctx 已应用相机变换（世界坐标系），而 drawImage(ctx.canvas, ...) 的
 * 源矩形是画布设备像素——快照源必须把世界包围盒经相机矩阵变换到设备像素并与画布
 * 可见区求交（旧实现直接把世界坐标当设备像素用，相机移动/缩放后抓到错误区域）。
 * 非轴对齐（含旋转/剪切）或矩阵不可读时返回 null（调用方跳过扭曲）。
 * @returns {{scaleX, scaleY, offsetX, offsetY} | null}
 */
function _resolveDeviceTransform(ctx) {
  let m = null;
  try { m = typeof ctx?.getTransform === 'function' ? ctx.getTransform() : null; } catch { m = null; }
  if (!m || ![m.a, m.b, m.c, m.d, m.e, m.f].every(Number.isFinite)) return null;
  if (m.a <= 0 || m.d <= 0 || m.b || m.c) return null;
  return { scaleX: m.a, scaleY: m.d, offsetX: m.e, offsetY: m.f };
}

/**
 * 快照河道包围盒的可见设备像素区（此刻画布 = 河底/背景内容，任何水色之前），
 * 左右各多抓 marginX 设备像素供位移取源（1:1 回贴，不拉伸）。
 * @returns {{entry, devX0, sw, sh, worldX0, worldY0} | null}
 */
function _prepareBedSnapshot(ctx, bb, tf, marginX) {
  const canvas = ctx.canvas;
  const { scaleX, scaleY, offsetX, offsetY } = tf;
  const devX0 = Math.max(0, Math.floor(bb.x * scaleX + offsetX) - marginX);
  const devY0 = Math.max(0, Math.floor(bb.y * scaleY + offsetY));
  const devX1 = Math.min(canvas.width, Math.ceil((bb.x + bb.w) * scaleX + offsetX) + marginX);
  const devY1 = Math.min(canvas.height, Math.ceil((bb.y + bb.h) * scaleY + offsetY));
  const sw = devX1 - devX0;
  const sh = devY1 - devY0;
  if (sw <= 0 || sh <= 0) return null;
  let entry = _distortBuffers.get(ctx);
  // 主画布尺寸变了（窗口/DPR 变化）→ 旧缓冲作废
  if (entry && (entry.srcW !== canvas.width || entry.srcH !== canvas.height)) entry = null;
  const needW = Math.ceil(sw / SNAPSHOT_BLOCK) * SNAPSHOT_BLOCK;
  const needH = Math.ceil(sh / SNAPSHOT_BLOCK) * SNAPSHOT_BLOCK;
  if (!entry || entry.canvas.width < needW || entry.canvas.height < needH) {
    const off = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    const g = off?.getContext('2d') || null;
    if (!off || !g) return null;
    // 离屏画布必须显式设尺寸：document.createElement('canvas') 缺省 300×150，
    // 不设则快照只剩左上角一块——其余区域行条回贴落空（河底不扭；水色若分带画，
    // 还会在带重叠处叠加成横向条纹线）。
    off.width = Math.max(needW, entry?.canvas.width || 0);
    off.height = Math.max(needH, entry?.canvas.height || 0);
    entry = { canvas: off, ctx: g, srcW: canvas.width, srcH: canvas.height };
    _distortBuffers.set(ctx, entry);
  }
  entry.ctx.clearRect(0, 0, sw, sh);
  entry.ctx.drawImage(canvas, devX0, devY0, sw, sh, 0, 0, sw, sh);
  return {
    entry, devX0, sw, sh,
    worldX0: (devX0 - offsetX) / scaleX,
    worldY0: (devY0 - offsetY) / scaleY
  };
}

/**
 * S 型波纹位移场（用户裁定 2026-11-24：河水扭曲应是 S 型曲线的扭动，
 * 随机各种大小的 S 型曲线——而不是竖直块的摆动）：
 * 位移量只随「世界 y + 时间」变化（同一水平行上位移一致 → 行内无竖直接缝）；
 * dx 沿 y 平滑变化 → 河底中的竖直特征被扭成大小不一的 S 型曲线，并随时间
 * 沿 y 游动。三频叠加 = 大缓 S 弯 + 中等起伏 + 小涟漪随机叠加。
 */
function _warpPhase(wy, t, speed) {
  return 0.5 * Math.sin(t * 1.1 * speed + wy * 0.016)
    + 0.3 * Math.sin(t * 0.6 * speed - wy * 0.031)
    + 0.2 * Math.sin(t * 1.9 * speed + wy * 0.007);
}

/**
 * 行扫描跨度：世界 y 处 shape 的水平线段 x 范围 [minX, maxX]，不相交返回 null。
 * polygon/path 逐边求交（精确）；其余形状按包围盒（clip 负责裁掉 shape 外部分）。
 */
function _rowSpanX(shape, bb, y) {
  if (y < bb.y || y >= bb.y + bb.h) return null;
  const pts = (shape.shapeType === 'polygon' || shape.shapeType === 'path') ? shape.points : null;
  if (!Array.isArray(pts) || pts.length < 3) return [bb.x, bb.x + bb.w];
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0, n = pts.length; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if ((a[1] > y) === (b[1] > y)) continue;
    const x = a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  return minX <= maxX ? [minX, maxX] : null;
}

/**
 * 河底折射扭曲（用户裁定：河道区域下的所有图片在河道中按 S 型曲线扭动，类似摆动；
 * 扭动的对象是河道下的图片，不是河道区域本身）。
 *
 * 此刻画布上的内容（河底/背景 + 编辑器静态填充）= 快照源：包围盒可见设备区快照到
 * 离屏（左右各多抓 amp 供位移取源，1:1 回贴不拉伸）→ clip 到 shape 内按行条位移回贴。
 *
 * - 行条 = 8 世界 px 的设备行组，条内用线性剪切 ctx.transform(1,0,k,1,c,0) 逼近位移场：
 *   条边界位移与相邻条相等（连续）、条内逐行渐变（曲率误差 < 0.05px）——不存在
 *   可见的条带边界。竖直特征被扭成大小不一的 S 型曲线并随时间沿 y 游动。
 * - 每条只回贴「该条设备行与 shape 相交的列段 ± amp」（对角河道在竖长包围盒里
 *   只占少量列；±amp 保证位移后条内全程有源，不会露出未扭的河底边）。
 * - 只扭河底：水色/岸线/泡沫由调用方在扭曲之后画一次。水色若随行条分带画，
 *   条重叠处会叠加出横向条纹线（用户裁定 2026-11-24：不要条纹）。
 *
 * 零逐像素（快照一次 + 每条一次 drawImage）；离屏/2d 不可用（jsdom 等）或相机
 * 非轴对齐时返回 false（调用方按未扭曲处理）。
 *
 * @returns {boolean} 是否完成了扭曲
 */
function _warpBed(ctx, shape, p, time) {
  if (!ctx?.canvas) return false;
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return false;
  const tf = _resolveDeviceTransform(ctx);
  if (!tf) return false;
  const amp = Math.max(0, p.distort || 0);
  const speed = Math.max(0, p.distortSpeed ?? 1);
  const ampDev = amp * tf.scaleX;
  const prepared = _prepareBedSnapshot(ctx, bb, tf, Math.ceil(ampDev) + 1);
  if (!prepared) return false;
  const { entry, devX0, sw, sh, worldX0, worldY0 } = prepared;
  const { scaleX, scaleY, offsetX, offsetY } = tf;
  const stripRows = Math.max(1, Math.round(WARP_STRIP_WORLD_H * scaleY));
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();
  // 亚像素位移需要插值采样（关闭则位移逐行整数跳变）；save/restore 包裹不外泄
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  for (let r0 = 0; r0 < sh; r0 += stripRows) {
    const r1 = Math.min(sh, r0 + stripRows);
    // 条内逐设备行求 shape 跨度并集 → 只回贴河道实际占据的列段
    let minX = Infinity;
    let maxX = -Infinity;
    for (let r = r0; r < r1; r++) {
      const span = _rowSpanX(shape, bb, worldY0 + (r + 0.5) / scaleY);
      if (!span) continue;
      if (span[0] < minX) minX = span[0];
      if (span[1] > maxX) maxX = span[1];
    }
    if (minX > maxX) continue;
    const yT = worldY0 + r0 / scaleY;
    const yB = worldY0 + r1 / scaleY;
    const dT = amp * _warpPhase(yT, time, speed);
    const dB = amp * _warpPhase(yB, time, speed);
    // 条内线性剪切：x' = x + dT + (y − yT)·k（条顶 = dT、条底 = dB，与相邻条连续）
    const k = (dB - dT) / (yB - yT);
    const sx0 = Math.max(0, Math.floor(minX * scaleX + offsetX - devX0 - ampDev) - 1);
    const sx1 = Math.min(sw, Math.ceil(maxX * scaleX + offsetX - devX0 + ampDev) + 1);
    if (sx1 <= sx0) continue;
    ctx.save();
    ctx.transform(1, 0, k, 1, dT - k * yT, 0);
    ctx.drawImage(entry.canvas, sx0, r0, sx1 - sx0, r1 - r0,
      worldX0 + sx0 / scaleX, yT, (sx1 - sx0) / scaleX, yB - yT);
    ctx.restore();
  }
  ctx.restore();
  return true;
}

/** 水色底：沿流向深浅渐变 + 向内湿边（调用方保证已在 clip 内；softEdge 时画进离屏） */
function renderWaterBase(ctx, shape, p, waterImage = null) {
  const bb = ShapeRenderer.getBBox(shape);
  const angle = (p.angle * Math.PI) / 180;
  const gx = Math.cos(angle);
  const gy = Math.sin(angle);
  const grad = ctx.createLinearGradient(
    bb.cx - gx * bb.w * 0.5, bb.cy - gy * bb.h * 0.5,
    bb.cx + gx * bb.w * 0.5, bb.cy + gy * bb.h * 0.5
  );
  grad.addColorStop(0, _shade(p.tint, -0.25));
  grad.addColorStop(1, p.tint);
  // 资产贴图在场时底色减淡（贴图承载主要水面观感，平涂只补色）
  ctx.globalAlpha = waterImage ? p.alpha * 0.55 : p.alpha;
  ctx.fillStyle = grad;
  ctx.fillRect(bb.x - 2, bb.y - 2, bb.w + 4, bb.h + 4);
  ctx.globalAlpha = 1;
  // 向内湿边：clip 内描边只显示内半 → 深水色向内羽化（岸线自然变深，美术惯例）
  if (p.shoreFade) {
    const wet = _shade(p.tint, -0.45);
    const layers = [[p.edgeFade * 1.8, 0.16], [p.edgeFade, 0.12], [p.edgeFade * 0.5, 0.08]];
    for (const [lw, alpha] of layers) {
      ShapeRenderer.buildPath(ctx, shape);
      ctx.strokeStyle = _rgba(wet, alpha);
      ctx.lineWidth = Math.max(1, lw);
      ctx.stroke();
    }
  }
}

/** 向外浸润：无 clip 外扩描边，水色向岸上渐隐（仅普通路径；softEdge 由 mask 外扩替代） */
function renderShoreBleed(ctx, shape, p) {
  const layers = [[p.edgeFade * 3.0, 0.12], [p.edgeFade * 1.8, 0.08], [p.edgeFade * 0.9, 0.05]];
  for (const [lw, alpha] of layers) {
    ShapeRenderer.buildPath(ctx, shape);
    ctx.strokeStyle = _rgba(p.tint, alpha);
    ctx.lineWidth = Math.max(1, lw);
    ctx.stroke();
  }
}

/** 边缘泡沫：浪花贴图沿岸 stamping；贴图未就绪/非多边形回落流动虚线 */
/** 边缘泡沫（岸边泡沫）：开关并入水波效果勾选（rippleShore）；未勾选不画（含虚线兜底）。
 * 贴图未就绪/非多边形回落流动虚线 */
function _drawFoamEdge(ctx, shape, p, time, helpers) {
  const shoreOn = String(p.rippleShore ?? '1,60').split(',')[0]?.trim() === '1';
  if (!shoreOn) return;
  if (!(helpers?.getImage && _stampFoamEdge(ctx, shape, p, time, helpers) > 0)) {
    ShapeRenderer.buildPath(ctx, shape);
    ctx.strokeStyle = _rgba('#ffffff', 0.4);
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 16]);
    ctx.lineDashOffset = -time * p.speed * 0.55;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}


/** 水面随机水波实例帧序列缓存（id → {frames, age}）：60 帧后重探（捕捉懒加载完成） */
const _rippleFramesCache = new Map();

/** 水波实例生命周期（秒）：随机位置淡入 → 驻留播放帧动画 → 淡出 → 随机新位置重生 */
const RIPPLE_LIFE = 4;

/**
 * 水面波纹 stamping：5 种水波图 × 12 帧，**事件式随机出现**（2026-11-25 用/** 探测某水波效果的帧序列（基础 id + `.f1`.. 逐个探测、首个缺失截断） */
function _rippleFrames(id, helpers) {
  let cache = _rippleFramesCache.get(id);
  if (!cache || cache.age > 60) {
    const base = helpers.getImage?.(id);
    if (!base) return null; // 贴图未就绪：不缓存，下帧重探
    const frames = [base];
    for (let f = 1; f < FOAM_FRAME_COUNT; f++) {
      const img = helpers.getImage?.(`${id}.f${f}`);
      if (!img) break;
      frames.push(img);
    }
    cache = { frames, age: 0 };
    _rippleFramesCache.set(id, cache);
  }
  cache.age++;
  return cache.frames;
}

/** 水面随机水波效果清单：key（densityRow 参数）→ 贴图序列 id；slow = 帧节奏减速倍数
 * （帧间隔 = 播放间隔 × slow，缺省 1——环形涟漪扩散慢，专属减速） */
const RIPPLE_DEFS = [
  { key: 'rippleRapid', id: 's01.vfx.foamRapidStrip' },
  { key: 'rippleRing', id: 's01.vfx.foamRingStrip', slow: 3 },
  { key: 'rippleSpeckle', id: 's01.vfx.foamSpeckleStrip' },
  { key: 'rippleArc', id: 's01.vfx.waterRipple1' },
  { key: 'rippleBlob', id: 's01.vfx.waterRipple2' },
  { key: 'rippleMesh', id: 's01.vfx.waterRipple3' },
  { key: 'rippleConc', id: 's01.vfx.waterRipple4' },
  { key: 'rippleGlint', id: 's01.vfx.waterRipple5' }
];
/** 密度→实例数：0-100 映射到 0~12 个同时存在的水波 */
const RIPPLE_MAX_INSTANCES = 12;
/**
 * 水面随机水波 stamping：每项效果按 densityRow（勾选 + 密度 0-100）独立控制——
 * 数量映射**同时存在的水波实例数**（0~12）；实例随机位置**淡入 → 播放帧动画 →
 * 淡出 → 换随机新位置重生**（RIPPLE_LIFE 4s，淡入/淡出各占 22%，轮次参与位置
 * seed → 每轮换位置/旋转/缩放；实例错相 lifeOffset 不齐起齐落；位置用 _rowSpanX
 * 行跨度做形状内检测失败重试）。组内帧序循环（错相 ×5）+ 帧间交叉淡化。
 */
function _stampRipples(ctx, shape, bb, p, time, helpers) {
  if (!helpers?.getImage) return;
  // 帧节奏接「播放间隔(秒)」（foamInterval）——与岸边泡沫同口径（2026-11-26
  // 用户裁定：所有水波动画按播放间隔设置播放，而非固定 0.1s 直接播放）
  const interval = Number(p.foamInterval) > 0
    ? Math.max(0.033, Number(p.foamInterval))
    : FOAM_STEP_INTERVAL;
  const rand = _seededRandom(0x7e51a7e5);
  for (const def of RIPPLE_DEFS) {
    const setup = String(p[def.key] ?? '0,0').split(',');
    if (setup[0]?.trim() !== '1') continue;
    let qty = Number.parseFloat(setup[1]);
    if (!Number.isFinite(qty)) qty = 0;
    const count = Math.round((Math.max(0, Math.min(100, qty)) / 100) * RIPPLE_MAX_INSTANCES);
    if (count <= 0) continue;
    const frames = _rippleFrames(def.id, helpers);
    if (!frames || frames.length === 0) continue;
    const cycle = frames.length;
    for (let n = 0; n < count; n++) {
      // 实例固定参数（消耗顺序固定 → 跨帧稳定；错相 lifeOffset 不齐起齐落）
      const lifeOffset = rand();
      const posSeed = (rand() * 0x7fffffff) | 0;
      const sizeK = 0.6 + rand() * 0.8;
      // 旋转 ±0.35rad 微摆（全周随机会打散贴图长轴朝向——环形涟漪等已按
      // 水平扁椭圆绘制，方向统一才有贴地透视感）
      const rotBase = (rand() - 0.5) * 0.7;
      const flip = rand() < 0.5 ? -1 : 1;
      const shift = Math.floor(rand() * cycle);
      const breathePhase = rand() * Math.PI * 2;
      // 生命周期轮次与相位
      const life = time / RIPPLE_LIFE + lifeOffset;
      const lifeCycle = Math.floor(life);
      const frac = life - lifeCycle;
      // 淡入/淡出包络（前后各 22% 生命周期）
      const fade = Math.min(1, Math.min(frac, 1 - frac) / 0.22);
      if (fade <= 0.02) continue;
      // 本轮随机位置（轮次参与 seed → 每轮换位置；行跨度检测形状内，失败重试）
      const prand = _seededRandom((posSeed ^ Math.imul(lifeCycle + 1, 0x9e3779b9)) >>> 0);
      let x = 0;
      let y = 0;
      let placed = false;
      for (let tries = 0; tries < 4 && !placed; tries++) {
        x = bb.x + prand() * bb.w;
        y = bb.y + prand() * bb.h;
        const span = _rowSpanX(shape, bb, y);
        if (span && x >= span[0] && x <= span[1]) placed = true;
      }
      if (!placed) continue;
      // 帧序循环（错相 ×5，gcd(5,12)=1 全相位覆盖）+ 帧间交叉淡化；
      // 帧节奏 = 播放间隔 × def.slow（环形涟漪慢 3 倍，2026-11-26 用户裁定）
      const frameF = (time / (interval * (def.slow || 1)) + shift * 5) % cycle;
      const iA = Math.floor(frameF);
      const blend = frameF - iA;
      const size = Math.max(48, 112 * p.scale) * sizeK;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotBase);
      ctx.scale(flip, 1);
      // 浪花同款柔边插值；alpha = 淡入淡出包络 × 轻微呼吸
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const aBase = Math.min(1, 0.42 * fade * (0.82 + 0.18 * Math.sin(time * 0.9 + breathePhase)));
      ctx.globalAlpha = aBase * (1 - blend);
      ctx.drawImage(frames[iA], -size / 2, -size / 2, size, size);
      if (blend > 0.02) {
        ctx.globalAlpha = aBase * blend;
        ctx.drawImage(frames[(iA + 1) % cycle], -size / 2, -size / 2, size, size);
      }
      ctx.restore();
    }
  }
}
/** 闪光星点：固定种子散布 + 呼吸高光（位置跨帧稳定） */
function _drawSparkles(ctx, bb, p, time) {
  const sparkles = Math.round(p.sparkles || 0);
  if (sparkles <= 0) return;
  const rand = _seededRandom(0x51f1a7e5);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < sparkles; i++) {
    const sx = bb.x + rand() * bb.w;
    const sy = bb.y + rand() * bb.h;
    const phase = rand() * Math.PI * 2;
    const size = 1 + rand() * 1.4;
    const tw = Math.sin(time * 2.4 + phase);
    if (tw <= 0.08) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, tw) * 0.85;
    ctx.beginPath();
    ctx.arc(sx, sy, size, 0, Math.PI * 2);
    ctx.fill();
    if (tw > 0.55) {
      const arm = size * 3.2 * ((tw - 0.55) / 0.45);
      ctx.fillRect(sx - arm, sy - 0.5, arm * 2, 1);
      ctx.fillRect(sx - 0.5, sy - arm, 1, arm * 2);
    }
    ctx.restore();
  }
}

/** 水面细节（静态路径）：水波纹 + 星点（调用方保证已在 clip 内）。岸边泡沫不在此画——
 * 由 renderRiver 在 clip 外调用（2026-11-26 用户终态裁定：泡沫允许出现在河道边缘外，
 * 大条外半越岸不再被裁出直边中断） */
function renderSurfaceDetail(ctx, shape, p, time, bb, helpers) {
  _stampRipples(ctx, shape, bb, p, time, helpers);
  _drawSparkles(ctx, bb, p, time);
}

/** 水面层（用户裁定：河流类去掉贴图与波纹粒子）——水体色彩由 renderWaterBase
 * 底色渐变承担，闪光星点（renderSurfaceDetail）承担高光；焦散/贴图平铺层全部移除。
 * 贴图分支保留为可选扩展位（显式传 waterTexture 参数时生效，默认 schema 未声明）。 */
function renderWaterLayers(ctx, bb, helpers, p, time, waterImage, angle, scale, span, dist) {
  if (waterImage) {
    const tileW = waterImage.naturalWidth || waterImage.width || 128;
    const spanTex = Math.max(8, tileW * scale);
    _fillImageLayer(ctx, bb, helpers, {
      imageId: p.waterTexture, dist: (time * p.speed) % spanTex, angle, scale, alpha: 0.45
    });
    _fillImageLayer(ctx, bb, helpers, {
      imageId: p.waterTexture,
      dist: spanTex - ((time * p.speed * 0.6) % spanTex),
      angle: angle + 0.35,
      scale: scale * 1.4,
      alpha: 0.22
    });
  }
  // 程序化路径：无任何平铺层——底色 + 闪光星点即全部（波纹粒子已按用户裁定移除）
}

/**
 * 河流/流水渲染。扭曲模式（distort > 0）：先画底层静态填充（编辑器 paintUnder），
 * 再把此刻画布（= 河道区域下的图片）按 S 型波行条位移回贴（_warpBed），然后走下方
 * 常规路径把水体自身（水色/岸线/水面细节）画一次——扭动的是河道下的图片，
 * 不是河道区域本身；水色不分带叠加（分带叠加会在带重叠处叠出横向条纹线）。
 * @param {Function} [paintUnder] - 河底扭曲之前绘制的底层内容（编辑器传
 *   ShapeRenderer.render 静态填充，随河底一起入快照被扭；游戏侧 fx shape
 *   不画静态填充，传 null）
 */
function renderRiver(ctx, shape, p, time, helpers, paintUnder = null) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;
  const angle = (p.angle * Math.PI) / 180;
  const scale = p.scale;
  const span = WATER_TILE_SIZE * scale;
  const dist = (time * p.speed) % span;
  const waterImage = p.waterTexture ? (helpers.getImage?.(p.waterTexture) || null) : null;

  // 河底折射扭曲（S 型波）：静态填充先画入快照 → 河道下的图片行条位移回贴；水体自身不扭
  paintUnder?.(ctx);
  if (p.distort > 0) _warpBed(ctx, shape, p, time);

  // 软边模式（方案 B）：底色+湿边+水面层画进离屏 → 羽化 mask 合成 → 回贴主画布；
  // 星点仍画主画布 clip 内；岸边泡沫画 clip 外（允许越岸，2026-11-26 终态）。
  // 离屏不可用（jsdom 等）回落普通路径。
  if (p.softEdge && helpers.soft?.composite) {
    const ok = helpers.soft.composite(ctx, shape, bb, p.edgeFade, (offCtx) => {
      renderWaterBase(offCtx, shape, p, waterImage);
      renderWaterLayers(offCtx, bb, helpers, p, time, waterImage, angle, scale, span, dist);
    });
    if (ok) {
      ctx.save();
      ShapeRenderer.buildPath(ctx, shape);
      ctx.clip();
      renderSurfaceDetail(ctx, shape, p, time, bb, helpers);
      ctx.restore();
      // 岸边泡沫画在 clip 外（2026-11-26 用户裁定：泡沫允许越岸，不再截断）
      _drawFoamEdge(ctx, shape, p, time, helpers);
      return;
    }
  }

  ctx.save();
  // A0 向外浸润（方案 A 前半）：无 clip 外扩描边，水色向岸上渐隐
  if (p.shoreFade) renderShoreBleed(ctx, shape, p);
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();

  // A 基础色调 + 向内湿边（方案 A 后半）
  renderWaterBase(ctx, shape, p, waterImage);

  // B/C 水面层：资产贴图底色（可选扩展）/ 程序化底色
  renderWaterLayers(ctx, bb, helpers, p, time, waterImage, angle, scale, span, dist);

  // D/E 水面细节（泡沫移至 clip 外画）
  renderSurfaceDetail(ctx, shape, p, time, bb, helpers);

  ctx.restore();
  // 岸边泡沫画在 clip 外（2026-11-26 用户裁定：泡沫允许越岸，不再截断）
  _drawFoamEdge(ctx, shape, p, time, helpers);
}

/* ------------------------------------------------------------------ */
/* waterTrail / sandTrail：带痕迹的水滩/沙滩（M2 TrailBuffer）           */
/* ------------------------------------------------------------------ */

/**
 * 痕迹预设 schema：水面/沙滩底 + 痕迹参数（trailMode 用 select，编辑器下拉）。
 * options 为 [value, label] 二元组数组，coerceParams/coerceField 按首列收敛。
 */
const TRAIL_SCHEMA = Object.freeze([
  { key: 'tint', label: '底色', type: 'color', default: '#2e6fb3' },
  { key: 'alpha', label: '底色不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.45 },
  { key: 'speed', label: '波纹流速(px/秒)', type: 'number', min: 0, max: 200, step: 1, default: 8 },
  { key: 'angle', label: '流向(度)', type: 'number', min: -360, max: 360, step: 5, default: 0 },
  { key: 'scale', label: '波纹尺度', type: 'number', min: 0.5, max: 3, step: 0.1, default: 1 },
  { key: 'trailMode', label: '痕迹样式', type: 'select', default: 'ripple',
    options: [['ripple', '涟漪'], ['footprint', '脚印/湿痕'], ['press', '压痕']] },
  { key: 'trailFade', label: '痕迹消退(秒)', type: 'number', min: 0.5, max: 20, step: 0.5, default: 3 },
  { key: 'trailSpacing', label: '痕迹间距(px)', type: 'number', min: 4, max: 64, step: 2, default: 14 },
  { key: 'trailSize', label: '痕迹大小(px)', type: 'number', min: 2, max: 24, step: 1, default: 7 },
  { key: 'trailAlpha', label: '痕迹浓度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.5 },
  { key: 'distort', label: '河底扭曲(px)', type: 'number', min: 0, max: 10, step: 0.5, default: 3 },
  { key: 'distortSpeed', label: '扭动速度', type: 'number', min: 0.2, max: 3, step: 0.1, default: 1 },
  { key: 'foamWidth', label: '泡沫范围(px)', type: 'number', min: 8, max: 96, step: 2, default: 28 },
  { key: 'foamSize', label: '泡沫大小(px)', type: 'number', min: 6, max: 64, step: 2, default: 22 },
  { key: 'foamAlpha', label: '泡沫浓度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.9 },
  { key: 'foamInterval', label: '播放间隔(秒)', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.1 },
  { key: 'foamSkipSides', label: '无泡沫侧(多选)', type: 'multiselect', default: '',
    options: [['top', '上'], ['bottom', '下'], ['left', '左'], ['right', '右']] },
  { key: 'shoreFade', label: '岸线羽化(湿边+浸润)', type: 'checkbox', default: false },
  { key: 'softEdge', label: '离屏真软边', type: 'checkbox', default: true },
  { key: 'edgeFade', label: '羽化带宽(px)', type: 'number', min: 2, max: 32, step: 2, default: 14 }
]);

/** 水滩痕迹：静水底（river 渲染函数，低流速无条纹）+ 痕迹层 composite */
function renderTrailWater(ctx, shape, p, time, helpers) {
  renderRiver(ctx, shape, p, time, helpers);
  helpers.trails?.composite?.(ctx, shape, p);
}

/** 沙色底：垂直渐变平涂 + 向内湿边（调用方保证已在 clip 内；softEdge 时画进离屏） */
function renderSandBase(ctx, shape, p) {
  const bb = ShapeRenderer.getBBox(shape);
  const grad = ctx.createLinearGradient(bb.x, bb.y, bb.x, bb.y + bb.h);
  grad.addColorStop(0, _shade(p.tint, 0.06));
  grad.addColorStop(1, _shade(p.tint, -0.08));
  ctx.globalAlpha = p.alpha;
  ctx.fillStyle = grad;
  ctx.fillRect(bb.x - 2, bb.y - 2, bb.w + 4, bb.h + 4);
  ctx.globalAlpha = 1;
  // 向内湿边：深沙色沿边界向内羽化（湿润沙沿读感）
  if (p.shoreFade) {
    const wet = _shade(p.tint, -0.3);
    const layers = [[p.edgeFade * 1.8, 0.14], [p.edgeFade, 0.1], [p.edgeFade * 0.5, 0.07]];
    for (const [lw, alpha] of layers) {
      ShapeRenderer.buildPath(ctx, shape);
      ctx.strokeStyle = _rgba(wet, alpha);
      ctx.lineWidth = Math.max(1, lw);
      ctx.stroke();
    }
  }
}

/** 沙滩痕迹：沙色平涂底 + 痕迹层 composite（无焦散/条纹，避免水感） */
function renderTrailSand(ctx, shape, p, time, helpers) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;

  // 软边模式：沙色底走离屏羽化合成，痕迹层仍主画布 clip 内
  if (p.softEdge && helpers.soft?.composite) {
    const ok = helpers.soft.composite(ctx, shape, bb, p.edgeFade, (offCtx) => {
      renderSandBase(offCtx, shape, p);
    });
    if (ok) {
      ctx.save();
      ShapeRenderer.buildPath(ctx, shape);
      ctx.clip();
      helpers.trails?.composite?.(ctx, shape, p);
      ctx.restore();
      return;
    }
  }

  ctx.save();
  // 向外浸润（无 clip）：沙色向岸上渐隐
  if (p.shoreFade) renderShoreBleed(ctx, shape, p);
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();
  renderSandBase(ctx, shape, p);
  ctx.restore();
  helpers.trails?.composite?.(ctx, shape, p);
}

/* ------------------------------------------------------------------ */
/* M4 预设库：熔岩/雾区/光柱/传送门/符文/雨涟漪/四季色温                  */
/* （预设即代码注册，不改框架；全部零逐像素计算、不用 ctx.filter）         */
/* ------------------------------------------------------------------ */

/** 熔岩：暗色地壳 + 发光裂纹贴图滚动 + 热斑脉动 + 边缘辉光 */
const LAVA_SCHEMA = Object.freeze([
  { key: 'crust', label: '地壳色', type: 'color', default: '#3a1410' },
  { key: 'tint', label: '热斑光色', type: 'color', default: '#ff8a3c' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.85 },
  { key: 'speed', label: '流动速度(px/秒)', type: 'number', min: 0, max: 120, step: 1, default: 14 },
  { key: 'angle', label: '流向(度)', type: 'number', min: -360, max: 360, step: 5, default: 0 },
  { key: 'scale', label: '裂纹尺度', type: 'number', min: 0.5, max: 3, step: 0.1, default: 1 },
  { key: 'embers', label: '热斑数', type: 'number', min: 0, max: 16, step: 1, default: 8 },
  { key: 'glow', label: '边缘辉光', type: 'checkbox', default: true }
]);

function renderLava(ctx, shape, p, time, helpers) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();

  // A 地壳底色：垂直深浅渐变
  const grad = ctx.createLinearGradient(bb.x, bb.y, bb.x, bb.y + bb.h);
  grad.addColorStop(0, _shade(p.crust, 0.1));
  grad.addColorStop(1, _shade(p.crust, -0.25));
  ctx.globalAlpha = p.alpha;
  ctx.fillStyle = grad;
  ctx.fillRect(bb.x - 2, bb.y - 2, bb.w + 4, bb.h + 4);
  ctx.globalAlpha = 1;

  // B 熔岩裂纹层：烘焙发光裂缝贴图缓慢平移（贴图采样，零逐像素）
  const angle = (p.angle * Math.PI) / 180;
  const span = WATER_TILE_SIZE * p.scale;
  _fillPatternLayer(ctx, bb, helpers, {
    variant: 'lava', dist: (time * p.speed) % span, angle, scale: p.scale, alpha: 0.85
  });

  // C 热斑脉动：确定性散布（种子固定 → 所有熔岩区相对布局一致），呼吸式发光
  const rand = _seededRandom(0x1a2b3c4d);
  const count = Math.round(p.embers);
  for (let i = 0; i < count; i++) {
    const cx = bb.x + rand() * bb.w;
    const cy = bb.y + rand() * bb.h;
    const r = (8 + rand() * 18) * p.scale;
    const pulse = 0.45 + 0.55 * Math.sin(time * 2.1 + i * 2.4);
    ctx.save();
    ctx.globalAlpha = p.alpha * pulse * 0.6;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    glow.addColorStop(0, _rgba(p.tint, 0.9));
    glow.addColorStop(1, _rgba(p.tint, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // D 边缘辉光：加法感双描边（不用 destination-out）
  if (p.glow) {
    ShapeRenderer.buildPath(ctx, shape);
    ctx.strokeStyle = _rgba(p.tint, 0.2);
    ctx.lineWidth = 10;
    ctx.stroke();
    ShapeRenderer.buildPath(ctx, shape);
    ctx.strokeStyle = _rgba(p.tint, 0.45);
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  ctx.restore();
}

/** 雾区：底色 + 两层雾团贴图视差漂移 + 明暗呼吸 */
const FOG_SCHEMA = Object.freeze([
  { key: 'tint', label: '雾色', type: 'color', default: '#cfd8dc' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.32 },
  { key: 'speed', label: '漂移速度(px/秒)', type: 'number', min: 0, max: 120, step: 1, default: 10 },
  { key: 'angle', label: '漂移方向(度)', type: 'number', min: -360, max: 360, step: 5, default: 0 },
  { key: 'scale', label: '雾团尺度', type: 'number', min: 0.5, max: 3, step: 0.1, default: 1.4 },
  { key: 'breathe', label: '明暗呼吸', type: 'number', min: 0, max: 0.5, step: 0.05, default: 0.15 }
]);

function renderFogZone(ctx, shape, p, time, helpers) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;
  const breathe = 1 + p.breathe * Math.sin(time * 0.5);
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();

  // A 雾色底
  ctx.globalAlpha = p.alpha * 0.45 * breathe;
  ctx.fillStyle = p.tint;
  ctx.fillRect(bb.x - 2, bb.y - 2, bb.w + 4, bb.h + 4);
  ctx.globalAlpha = 1;

  // B/C 两层雾团贴图视差漂移（第二层反向 1.4 倍速 + 角偏 + 放大）
  const angle = (p.angle * Math.PI) / 180;
  const span = WATER_TILE_SIZE * p.scale;
  const dist = (time * p.speed) % span;
  _fillPatternLayer(ctx, bb, helpers, { variant: 'fog', dist, angle, scale: p.scale, alpha: 0.5 * breathe });
  _fillPatternLayer(ctx, bb, helpers, {
    variant: 'fog', dist: span - dist * 1.4, angle: angle + 0.4, scale: p.scale * 1.35, alpha: 0.3 * breathe
  });

  ctx.restore();
}

/** 光柱：加法混合斜向光带（顶端亮、落地衰减）+ 轻摆与闪烁 */
const BEAM_SCHEMA = Object.freeze([
  { key: 'tint', label: '光色', type: 'color', default: '#ffe9b0' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.35 },
  { key: 'beams', label: '光柱数', type: 'number', min: 1, max: 8, step: 1, default: 3 },
  { key: 'angle', label: '倾斜角(度)', type: 'number', min: -60, max: 60, step: 1, default: 15 },
  { key: 'width', label: '柱宽(px)', type: 'number', min: 10, max: 200, step: 2, default: 46 },
  { key: 'sway', label: '摆幅(px)', type: 'number', min: 0, max: 60, step: 1, default: 12 },
  { key: 'flicker', label: '闪烁强度', type: 'number', min: 0, max: 1, step: 0.05, default: 0.25 }
]);

function renderLightBeam(ctx, shape, p, time) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();
  // 'lighter' 加法混合：光带叠加处更亮（允许使用；禁用的是 destination-out）
  ctx.globalCompositeOperation = 'lighter';
  const angle = (p.angle * Math.PI) / 180;
  const diag = Math.hypot(bb.w, bb.h) + 40;
  const count = Math.round(p.beams);
  for (let i = 0; i < count; i++) {
    const spread = count > 1 ? i / (count - 1) : 0.5;
    const baseX = bb.x + bb.w * (0.12 + 0.76 * spread);
    const sway = Math.sin(time * 0.5 + i * 1.9) * p.sway;
    const flicker = 1 - p.flicker * (0.5 + 0.5 * Math.sin(time * 1.7 + i * 2.13));
    const grad = ctx.createLinearGradient(0, 0, 0, diag);
    grad.addColorStop(0, _rgba(p.tint, p.alpha * flicker));
    grad.addColorStop(0.75, _rgba(p.tint, p.alpha * 0.35 * flicker));
    grad.addColorStop(1, _rgba(p.tint, 0));
    ctx.save();
    ctx.translate(baseX + sway, bb.y - 12);
    ctx.rotate(angle);
    ctx.fillStyle = grad;
    ctx.fillRect(-p.width / 2, 0, p.width, diag);
    ctx.restore();
  }
  ctx.restore();
}

/** 传送门：脉动核心辉光 + 多层虚线旋涡环（线帽游走模拟旋转）+ 边缘光环 */
const PORTAL_SCHEMA = Object.freeze([
  { key: 'tint', label: '能量色', type: 'color', default: '#8a5cff' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.7 },
  { key: 'speed', label: '旋涡速度(px/秒)', type: 'number', min: 0, max: 200, step: 1, default: 40 },
  { key: 'rings', label: '旋涡环数', type: 'number', min: 1, max: 5, step: 1, default: 3 },
  { key: 'core', label: '核心亮度', type: 'number', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'rim', label: '边缘光环', type: 'checkbox', default: true }
]);

function renderPortal(ctx, shape, p, time) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;
  const cx = bb.cx;
  const cy = bb.cy;
  const radius = Math.min(bb.w, bb.h) / 2;
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();

  // A 核心辉光：径向渐变呼吸脉动
  const corePulse = p.core * (0.75 + 0.25 * Math.sin(time * 1.6));
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.55);
  core.addColorStop(0, _rgba(p.tint, corePulse));
  core.addColorStop(1, _rgba(p.tint, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.55, 0, Math.PI * 2);
  ctx.fill();

  // B 旋涡环：交替反向的虚线圆，dashOffset 随时间游走（贴图采样级成本）
  const rings = Math.round(p.rings);
  for (let i = 0; i < rings; i++) {
    const r = radius * (0.3 + 0.6 * ((i + 1) / rings));
    const dir = i % 2 === 0 ? 1 : -1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.setLineDash([r * 0.55, r * 0.35]);
    ctx.lineDashOffset = -time * p.speed * dir * (1.2 - i * 0.2);
    ctx.strokeStyle = _rgba(p.tint, p.alpha * Math.max(0.15, 0.75 - i * 0.18));
    ctx.lineWidth = 3 + i;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // C 边缘光环：柔边双圈
  if (p.rim) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.95, 0, Math.PI * 2);
    ctx.strokeStyle = _rgba(p.tint, p.alpha * 0.18);
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.95, 0, Math.PI * 2);
    ctx.strokeStyle = _rgba(p.tint, p.alpha * 0.5);
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  ctx.restore();
}

/** 符文法阵：主环 + 反向旋转虚线环 + 环上刻痕 + 中心脉动（程序化刻痕，不依赖字体） */
const RUNE_SCHEMA = Object.freeze([
  { key: 'tint', label: '符文色', type: 'color', default: '#66e0ff' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.6 },
  { key: 'speed', label: '旋转速度(度/秒)', type: 'number', min: 0, max: 120, step: 1, default: 12 },
  { key: 'marks', label: '刻痕数', type: 'number', min: 0, max: 24, step: 1, default: 12 },
  { key: 'pulse', label: '中心脉动', type: 'checkbox', default: true }
]);

function renderRuneCircle(ctx, shape, p, time) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;
  const cx = bb.cx;
  const cy = bb.cy;
  const radius = Math.min(bb.w, bb.h) / 2;
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();

  const alpha = p.pulse ? p.alpha * (0.85 + 0.15 * Math.sin(time * 2)) : p.alpha;
  const rot = (time * p.speed * Math.PI) / 180;

  // A 主环 + 反向旋转虚线环
  ctx.strokeStyle = _rgba(p.tint, alpha * 0.8);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.94, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.8, 0, Math.PI * 2);
  ctx.setLineDash([radius * 0.22, radius * 0.14]);
  ctx.lineDashOffset = -time * p.speed;
  ctx.strokeStyle = _rgba(p.tint, alpha * 0.5);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);

  // B 环上刻痕：均匀分布的径向短线 + 小节点（随 rot 缓转）
  const marks = Math.round(p.marks);
  ctx.lineWidth = 2;
  ctx.strokeStyle = _rgba(p.tint, alpha * 0.65);
  ctx.fillStyle = _rgba(p.tint, alpha * 0.8);
  for (let i = 0; i < marks; i++) {
    const ang = rot + (i * Math.PI * 2) / marks;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    ctx.beginPath();
    ctx.moveTo(cx + cos * radius * 0.86, cy + sin * radius * 0.86);
    ctx.lineTo(cx + cos * radius * 0.98, cy + sin * radius * 0.98);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + cos * radius * 0.7, cy + sin * radius * 0.7, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // C 中心脉动辉光
  if (p.pulse) {
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.3);
    glow.addColorStop(0, _rgba(p.tint, alpha * 0.5));
    glow.addColorStop(1, _rgba(p.tint, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/** 雨涟漪：确定性散布点循环扩散圆环（椭圆压扁贴合 2.5D 地面透视） */
const RIPPLE_SCHEMA = Object.freeze([
  { key: 'tint', label: '涟漪色', type: 'color', default: '#ffffff' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.5 },
  { key: 'rate', label: '涟漪频率(次/秒)', type: 'number', min: 0, max: 12, step: 0.5, default: 2.5 },
  { key: 'size', label: '最大半径(px)', type: 'number', min: 4, max: 80, step: 1, default: 26 },
  { key: 'squash', label: '压扁比', type: 'number', min: 0.3, max: 1, step: 0.02, default: 0.62 }
]);

function renderRainRipple(ctx, shape, p, time) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0 || p.rate <= 0) return;
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();

  // 槽位数 = 频率 × 3 秒周期（封顶 24），种子固定 → 散布点跨帧稳定
  const slots = Math.min(24, Math.max(1, Math.round(p.rate * 3)));
  const rand = _seededRandom(0x5e17ab1e);
  ctx.lineWidth = 1.5;
  for (let i = 0; i < slots; i++) {
    const x = bb.x + rand() * bb.w;
    const y = bb.y + rand() * bb.h;
    const offset = rand();
    const cycle = (time * (p.rate / slots) + offset) % 1;
    const fade = cycle < 0.05 ? cycle / 0.05 : 1 - (cycle - 0.05) / 0.95;
    if (fade <= 0) continue;
    const r = Math.max(1, cycle * p.size);
    ctx.strokeStyle = _rgba(p.tint, p.alpha * fade);
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * p.squash, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

/** 四季色温：季节调色渐变罩 + 可选斜向流光带（留空 tint 跟随季节调色板） */
const SEASON_SCHEMA = Object.freeze([
  { key: 'season', label: '季节', type: 'select', default: 'spring',
    options: [['spring', '春·嫩绿'], ['summer', '夏·炽金'], ['autumn', '秋·橙红'], ['winter', '冬·冷蓝']] },
  { key: 'tint', label: '自定义色(留空跟随季节)', type: 'color', default: '' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.22 },
  { key: 'light', label: '流光带', type: 'checkbox', default: true }
]);

const SEASON_PALETTES = Object.freeze({
  spring: { hi: '#b8e08a', lo: '#4a7a3a' },
  summer: { hi: '#ffe08a', lo: '#8a6a2a' },
  autumn: { hi: '#ffb060', lo: '#7a3a1a' },
  winter: { hi: '#bfe0ff', lo: '#4a6a9a' }
});

function renderSeasonTint(ctx, shape, p, time) {
  const bb = ShapeRenderer.getBBox(shape);
  if (bb.w <= 0 || bb.h <= 0) return;
  const pal = SEASON_PALETTES[p.season] || SEASON_PALETTES.spring;
  const hi = p.tint || pal.hi;
  const lo = p.tint ? _shade(p.tint, -0.2) : pal.lo;
  ctx.save();
  ShapeRenderer.buildPath(ctx, shape);
  ctx.clip();

  // A 季节色温渐变罩
  const grad = ctx.createLinearGradient(bb.x, bb.y, bb.x, bb.y + bb.h);
  grad.addColorStop(0, hi);
  grad.addColorStop(1, lo);
  ctx.globalAlpha = p.alpha;
  ctx.fillStyle = grad;
  ctx.fillRect(bb.x - 2, bb.y - 2, bb.w + 4, bb.h + 4);
  ctx.globalAlpha = 1;

  // B 斜向流光带：低频扫过，给静态罩一点生命感
  if (p.light) {
    const cycle = ((time * 14) % (bb.w + 240)) - 120;
    const band = ctx.createLinearGradient(bb.x + cycle - 70, 0, bb.x + cycle + 70, 0);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.5, 'rgba(255,255,255,0.09)');
    band.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = band;
    ctx.fillRect(bb.x + cycle - 70, bb.y - 20, 140, bb.h + 40);
  }

  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* 预设注册表                                                           */
/* ------------------------------------------------------------------ */

const RIVER_SCHEMA = Object.freeze([
  { key: 'tint', label: '水色', type: 'color', default: '#2e6fb3' },
  { key: 'alpha', label: '不透明度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.6 },
  { key: 'speed', label: '流速(px/秒)', type: 'number', min: 0, max: 200, step: 1, default: 36 },
  { key: 'angle', label: '流向(度)', type: 'number', min: -360, max: 360, step: 5, default: 0 },
  { key: 'scale', label: '波纹尺度', type: 'number', min: 0.5, max: 3, step: 0.1, default: 1 },
  { key: 'sparkles', label: '闪光星点数', type: 'number', min: 0, max: 24, step: 1, default: 14 },
  // 水面动态效果清单（densityRow：勾选 + 密度 0-100，一行一项）——岸边泡沫走
  // 沿岸 stamping（效果不变），其余在水域内随机位置出现（2026-11-26 用户裁定：
  // 浪花序列选项并入水波效果勾选；数量控制出现密度）
  { key: 'rippleShore', label: '岸边泡沫', type: 'densityRow', default: '1,60' },
  { key: 'rippleRapid', label: '中心浪花', type: 'densityRow', default: '0,40' },
  { key: 'rippleRing', label: '环形涟漪', type: 'densityRow', default: '0,40' },
  { key: 'rippleSpeckle', label: '碎泡簇', type: 'densityRow', default: '0,40' },
  { key: 'rippleArc', label: '弧线组', type: 'densityRow', default: '1,50' },
  { key: 'rippleBlob', label: '透光斑', type: 'densityRow', default: '1,50' },
  { key: 'rippleMesh', label: '菱形浪网', type: 'densityRow', default: '1,50' },
  { key: 'rippleConc', label: '同心涟漪弧', type: 'densityRow', default: '1,50' },
  { key: 'rippleGlint', label: '波光碎线', type: 'densityRow', default: '1,50' },
  { key: 'distort', label: '河底扭曲(px)', type: 'number', min: 0, max: 16, step: 0.5, default: 7 },
  { key: 'distortSpeed', label: '扭动速度', type: 'number', min: 0.2, max: 3, step: 0.1, default: 1.1 },
  { key: 'foamWidth', label: '泡沫范围(px)', type: 'number', min: 8, max: 96, step: 2, default: 28 },
  { key: 'foamSize', label: '泡沫大小(px)', type: 'number', min: 6, max: 64, step: 2, default: 22 },
  { key: 'foamAlpha', label: '泡沫浓度', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.9 },
  { key: 'foamInterval', label: '播放间隔(秒)', type: 'number', min: 0.05, max: 1, step: 0.05, default: 0.1 },
  { key: 'foamSkipSides', label: '无泡沫侧(多选)', type: 'multiselect', default: '',
    options: [['top', '上'], ['bottom', '下'], ['left', '左'], ['right', '右']] },
  { key: 'shoreFade', label: '岸线羽化(湿边+浸润)', type: 'checkbox', default: true },
  { key: 'softEdge', label: '离屏真软边', type: 'checkbox', default: true },
  { key: 'edgeFade', label: '羽化带宽(px)', type: 'number', min: 2, max: 32, step: 2, default: 14 }
]);

const _presets = new Map();

function register(def) {
  if (!def || !def.id || typeof def.render !== 'function') return false;
  _presets.set(def.id, def);
  return true;
}

register({
  id: 'river',
  name: '河流/流水',
  schema: RIVER_SCHEMA,
  render: renderRiver,
  // 扭曲预览通道：编辑器传静态填充回调（先于河底扭曲绘制、随河底一起入快照被扭），水体自身画一次不扭
  renderWarped: (ctx, shape, p, time, helpers, paintUnder) => renderRiver(ctx, shape, p, time, helpers, paintUnder)
});

register({
  id: 'waterStill',
  name: '静水/池塘',
  schema: RIVER_SCHEMA,
  render: renderRiver,
  renderWarped: (ctx, shape, p, time, helpers, paintUnder) => renderRiver(ctx, shape, p, time, helpers, paintUnder),
  defaultOverrides: { speed: 6, foam: true }
});

register({
  id: 'waterTrail',
  name: '水滩痕迹',
  schema: TRAIL_SCHEMA,
  render: renderTrailWater
});

register({
  id: 'sandTrail',
  name: '沙滩痕迹',
  schema: TRAIL_SCHEMA,
  render: renderTrailSand,
  defaultOverrides: {
    tint: '#c9b477', alpha: 0.28, speed: 0,
    trailMode: 'press', trailFade: 8, trailAlpha: 0.4, trailSize: 8,
    shoreFade: true
  }
});

/* M4 预设库（预设即代码注册，不改框架） */
register({ id: 'lava', name: '熔岩', schema: LAVA_SCHEMA, render: renderLava });
register({ id: 'fogZone', name: '雾区', schema: FOG_SCHEMA, render: renderFogZone });
register({ id: 'lightBeam', name: '光柱', schema: BEAM_SCHEMA, render: renderLightBeam });
register({ id: 'portal', name: '传送门', schema: PORTAL_SCHEMA, render: renderPortal });
register({ id: 'rune', name: '符文法阵', schema: RUNE_SCHEMA, render: renderRuneCircle });
register({ id: 'rainRipple', name: '雨涟漪', schema: RIPPLE_SCHEMA, render: renderRainRipple });
register({ id: 'seasonTint', name: '四季色温', schema: SEASON_SCHEMA, render: renderSeasonTint });

export const ZoneFXPresets = {
  register,
  /**
   * 取可平铺焦散纹理的 CanvasPattern（按 ctx 缓存由 ZoneFXRenderer 负责；
   * 纹理缩放由调用方 ctx.scale 处理，pattern 本身只按 variant 区分）
   */
  createPattern(ctx, variant = 'a') {
    if (!ctx || typeof ctx.createPattern !== 'function') return null;
    let tile = _tileCache.get(variant);
    if (!tile) {
      // 变体路由：a/b=水面焦散，lava=熔岩裂纹，fog=雾团（各自确定性烘焙，首次执行）
      const baker = variant === 'a' || variant === 'b'
        ? () => _bakeWaterTile(variant)
        : variant === 'lava' ? _bakeLavaTile
          : variant === 'fog' ? _bakeFogTile
            : null;
      tile = baker ? baker() : null;
      if (tile) _tileCache.set(variant, tile);
    }
    return tile ? ctx.createPattern(tile, 'repeat') : null;
  },
  get(id) {
    return _presets.get(id) || null;
  },
  list() {
    return [..._presets.values()].map((p) => ({ id: p.id, name: p.name }));
  },
  /**
   * 预设默认参数（含 defaultOverrides），供编辑器新建 fx / 运行时兜底
   */
  getDefaults(id) {
    const preset = _presets.get(id);
    if (!preset) return null;
    const out = {};
    for (const field of preset.schema) out[field.key] = field.default;
    return { ...(out), ...(preset.defaultOverrides || {}) };
  },
  /**
   * 声明参数 + 预设默认值合并矫正（数字钳制、类型收敛），渲染路径每次调用
   */
  coerceParams(id, params) {
    const defaults = ZoneFXPresets.getDefaults(id);
    if (!defaults) return {};
    const merged = { ...defaults, ...(params && typeof params === 'object' ? params : {}) };
    const preset = _presets.get(id);
    for (const field of preset.schema) {
      const v = merged[field.key];
    if (field.type === 'number') {
        let n = typeof v === 'number' ? v : parseFloat(v);
        if (!Number.isFinite(n)) n = field.default;
        if (Number.isFinite(field.min)) n = Math.max(field.min, n);
        if (Number.isFinite(field.max)) n = Math.min(field.max, n);
        merged[field.key] = n;
      } else if (field.type === 'checkbox') {
        merged[field.key] = v === true || v === 'true';
      } else if (field.type === 'select') {
        const options = field.options || [];
        merged[field.key] = options.some((o) => o[0] === v) ? v : field.default;
      } else if (field.type === 'multiselect') {
        // 多选枚举：逗号分隔值，收敛到 options 合法子集；全不勾/全非法 = ''
        // （空 = 关闭语义，如水波全不勾不显示——不回退默认，否则"关"不可能）
        const options = field.options || [];
        const parts = String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        const valid = parts.filter((p) => options.some((o) => o[0] === p));
        merged[field.key] = valid.length ? valid.join(',') : '';
      } else if (field.type === 'densityRow') {
        const parts = String(v ?? '0,0').split(',');
        const on = parts[0]?.trim() === '1' ? '1' : '0';
        let q = Number.parseFloat(parts[1]);
        if (!Number.isFinite(q)) q = 0;
        merged[field.key] = `${on},${Math.max(0, Math.min(100, Math.round(q)))}`;
      } else if (field.type === 'image') {
        merged[field.key] = typeof v === 'string' ? v : field.default;
      }
    }
    return merged;
  },
  /**
   * 编辑器单参数写入的类型矫正（number/color/checkbox），非法输入回退默认
   */
  coerceField(id, key, raw) {
    const preset = _presets.get(id);
    const field = preset?.schema.find((f) => f.key === key);
    if (!field) return null;
    if (field.type === 'checkbox') return raw === true || raw === 'true' || raw === 1;
    if (field.type === 'select') {
      const options = field.options || [];
      return options.some((o) => o[0] === raw) ? raw : field.default;
    }
    if (field.type === 'multiselect') {
      const options = field.options || [];
      const parts = String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const valid = parts.filter((p) => options.some((o) => o[0] === p));
      // 全不勾 = ''（关闭语义，不回退默认——否则"关"不可能表达）
      return valid.length ? valid.join(',') : '';
    }
    if (field.type === 'number') {
      const n = typeof raw === 'number' ? raw : parseFloat(raw);
      if (!Number.isFinite(n)) return field.default;
      let out = n;
      if (Number.isFinite(field.min)) out = Math.max(field.min, out);
      if (Number.isFinite(field.max)) out = Math.min(field.max, out);
      return out;
    }
    return String(raw ?? field.default);
  }
};

export default ZoneFXPresets;
