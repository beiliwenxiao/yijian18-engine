/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

// 区域特效默认纹理生成（河流边缘软化 · 真实贴图质感）：
//   1. fx-water-ripple.png       128×128 可平铺水面纹理（手绘笔触波纹，整周期波形保证平铺）
//   2. fx-foam-edge-*.png        96×48   岸边泡沫沿岸条（12 帧相位循环）
//   3. fx-foam-rapid-*.png       128×64  中心浪花：河道湍流蜿蜒浪线（12 帧相位循环）
//   4. fx-foam-ring-*.png        128×128 环形涟漪：同心圆扩散环（12 帧相位循环）
//   5. fx-foam-speckle-*.png     64×64   碎泡簇：小气泡团点缀（12 帧相位循环）
//   6. fx-ripple-1..5-*.png      128×128 水波 stamping 图 5 种 × 12 帧（弧线组/透光斑/
//                                菱形浪网/同心涟漪弧/波光碎线，相位循环随机散布显示）
//   node scripts/gen-fx-water-textures.mjs
//
// 帧约定（2026-11-25 用户裁定）：每种 12 张 = **同一朵浪花的连续相位帧**
// （同 seed 同布局，仅涌起/破碎/扩散等相位参数不同），运行时按帧序循环、
// 每条浪花错相。基础 id 为第 0 帧，变体 id = `{id}.f1`..`{id}.f{n-1}`。
//
// 纯 node（zlib 内置），PNG 编码与 gen-wolf-hide-armor-parts.mjs 同款；manifest 幂等登记。

import { deflateSync } from 'node:zlib';
import { writeFileSync, readFileSync, mkdirSync, unlinkSync } from 'node:fs';

const OUT_DIR = 'example/sanguo_zhangjiao/assets/images/fx';
const MANIFEST = 'example/sanguo_zhangjiao/assets/manifests/assets.json';

/* ---------------- PNG 编码（尺寸参数化，RGBA8） ---------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) crc = (CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8)) >>> 0;
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePNG(pixels, width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function newPixels(w, h) { return Buffer.alloc(w * h * 4); }

function put(pixels, w, h, x, y, color, alpha = 255) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const offset = (y * w + x) * 4;
  // 标准 source-over（全 0..1 域）：out = src·sa + dst·da·(1-sa)
  const sa = ((color[3] ?? 255) / 255) * (alpha / 255);
  const da = pixels[offset + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) { pixels[offset + 3] = 0; return; }
  for (let c = 0; c < 3; c++) {
    const sc = (color[c] / 255) * sa;
    const dc = (pixels[offset + c] / 255) * da * (1 - sa);
    pixels[offset + c] = Math.min(255, Math.round(((sc + dc) / oa) * 255));
  }
  pixels[offset + 3] = Math.min(255, Math.round(oa * 255));
}

/** 确定性伪随机（纹理结果跨次生成一致） */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 14), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16)
];

/** 3×3 环绕写入（跨边元素平铺无缝） */
function put3(pixels, w, h, x, y, color, alpha) {
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      put(pixels, w, h, x + ox * w, y + oy * h, color, alpha);
    }
  }
}

/* ---------------- 通用泡沫绘制原语（浪花各组共享） ---------------- */

/** 超采样倍数（renderFrame 内部 3× 放大绘制，绘制闭包内坐标一律 ×SS） */
const SS = 3;

const FOAM_WHITE = rgb('#ffffff');
const FOAM_SOFT = rgb('#e2f1f6');

/**
 * 扁长浪头（超采样坐标，不环绕——单张 stamping 用）：横向拉长的泡沫团，
 * 中心浓、边缘碎化、下缘拖尾（浪头向水侧消散）。
 * opts: { stretchX 横向拉伸, body 主体透明度系数, core 核心加亮系数, tail 拖尾系数 }
 */
function foamBlob(hi, W, H, rand, cx, cy, r, opts = {}) {
  const stretchX = opts.stretchX ?? 1;
  const body = opts.body ?? 1;
  const core = opts.core ?? 1;
  const tail = opts.tail ?? 1;
  const lobes = 5 + Math.floor(rand() * 4);
  for (let l = 0; l < lobes; l++) {
    const lx = cx + (rand() - 0.5) * r * 2.2;    // 横向拉开（扁长）
    const ly = cy + (rand() - 0.5) * r * 0.7;
    const lr = r * (0.3 + rand() * 0.45);
    for (let dy = -lr - 1; dy <= lr + 1; dy++) {
      for (let dx = -lr * 1.6 - 1; dx <= lr * 1.6 + 1; dx++) {
        const d = Math.hypot(dx / (lr * 1.6 * stretchX), dy / lr);
        if (d > 1) continue;
        const a = (1 - d) * (1 - d);
        put(hi, W, H, lx + dx, ly + dy, FOAM_WHITE, Math.round(255 * body * (0.35 + a * 0.62)));
      }
    }
  }
  // 浪头核心加亮（横向扁长；核心收敛——实心大核即"棉花团"观感）
  for (let dy = -r * 0.22; dy <= r * 0.22; dy++) {
    for (let dx = -r * 0.55; dx <= r * 0.55; dx++) {
      if (Math.hypot(dx / (r * 0.55 * stretchX), dy / (r * 0.22)) > 1) continue;
      put(hi, W, H, cx + dx, cy + dy, FOAM_WHITE, Math.round(255 * core));
    }
  }
  // 下缘拖尾：浪头向水侧方向散出 2~4 个碎点（消散感）
  const tailDir = opts.tailDir ?? (rand() < 0.5 ? 1 : -1);
  for (let t = 0; t < 2 + Math.floor(rand() * 3); t++) {
    put(hi, W, H, cx + (rand() - 0.5) * r * 2.5 * stretchX,
      cy + tailDir * (r * 0.5 + rand() * r * 0.4),
      FOAM_WHITE, Math.round(255 * tail * (0.25 + rand() * 0.3)));
  }
}

/** 碎泡点（连缀成网的小颗粒） */
function foamDot(hi, W, H, rand, px, py, r, alphaMul = 1) {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (Math.hypot(dx, dy) > r) continue;
      put(hi, W, H, px + dx, py + dy, FOAM_WHITE, Math.round(255 * alphaMul * (0.4 + rand() * 0.5)));
    }
  }
}

/** 气泡：软边圆 + 左上高光（碎泡簇/涟漪用） */
function bubble(hi, W, H, cx, cy, r, alphaMul = 1) {
  for (let dy = -r - 1; dy <= r + 1; dy++) {
    for (let dx = -r - 1; dx <= r + 1; dx++) {
      const d = Math.hypot(dx, dy) / Math.max(1, r);
      if (d > 1) continue;
      const a = (1 - d) * (1 - d);
      put(hi, W, H, cx + dx, cy + dy, FOAM_WHITE, Math.round(255 * alphaMul * (0.45 + a * 0.5)));
    }
  }
  put(hi, W, H, cx - r * 0.35, cy - r * 0.35, FOAM_WHITE, Math.round(255 * alphaMul));
}

/**
 * 帧渲染通用管线：3× 超采样绘制 → 四周 8px 边缘渐隐 → alpha 加权盒式降采样。
 * 边缘渐隐：浪花条是**单张 stamping** 用（不平铺），图形贴边必须自然淡出
 * 而非生硬切断（2026-11-25 用户反馈"边缘是方的，像被切断"）；
 * 超采样：逐像素直绘的硬边在缩放/旋转贴岸后锯齿感明显（用户反馈"边缘锯齿"）。
 */
function renderFrame(w, h, drawHi) {
  const W = w * SS;
  const H = h * SS;
  const hi = newPixels(W, H);
  drawHi(hi, W, H);

  const FADE = 8 * SS;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      if (hi[o + 3] === 0) continue;
      const dist = Math.min(x + 1, y + 1, W - x, H - y);
      if (dist >= FADE) continue;
      hi[o + 3] = Math.round(hi[o + 3] * (dist / FADE));
    }
  }

  // 盒式降采样 SS×SS → w×h：RGB 按 alpha 加权平均（预乘口径）——透明区的
  // 黑色底不参与混色，边缘像素保持泡沫白，不会出现灰脏过渡
  const pixels = newPixels(w, h);
  const cells = SS * SS;
  for (let oy = 0; oy < h; oy++) {
    for (let ox = 0; ox < w; ox++) {
      let aSum = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const o = ((oy * SS + sy) * W + (ox * SS + sx)) * 4;
          const a = hi[o + 3] / 255;
          aSum += a;
          if (a > 0) {
            rSum += hi[o] * a;
            gSum += hi[o + 1] * a;
            bSum += hi[o + 2] * a;
          }
        }
      }
      const offset = (oy * w + ox) * 4;
      pixels[offset + 3] = Math.round(255 * (aSum / cells));
      if (aSum > 0) {
        pixels[offset] = Math.round(rSum / aSum);
        pixels[offset + 1] = Math.round(gSum / aSum);
        pixels[offset + 2] = Math.round(bSum / aSum);
      }
    }
  }
  return { pixels, width: w, height: h };
}

/* ---------------- 1. 水面纹理 128×128（可平铺，手绘水体风） ----------------
 * 参考吉卜力式手绘水面：大面积柔和色域（深潭/浅滩）+ 长而连续的弯曲波纹弧
 * （稀疏、粗细渐变、首尾淡出）+ 极轻噪点（颗粒过重会像磨砂）。 */

function drawWaterRipple() {
  const W = 128;
  const H = 128;
  const pixels = newPixels(W, H);
  const rand = mulberry32(0x51a7e1e5);

  const shallow = rgb('#66bfd0');
  const deep = rgb('#2e7ba3');
  // 底色：青绿渐变 + 极轻颗粒（±5，过重像磨砂）
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const base = shallow.map((c, i) => Math.round(c + (deep[i] - c) * t));
    for (let x = 0; x < W; x++) {
      const noise = Math.round((rand() - 0.5) * 5);
      put(pixels, W, H, x, y, [
        Math.max(0, Math.min(255, base[0] + noise)),
        Math.max(0, Math.min(255, base[1] + noise)),
        Math.max(0, Math.min(255, base[2] + noise))
      ]);
    }
  }

  /** 软椭圆色斑（3×3 环绕）：大块深浅水域，柔和过渡（水底透视感） */
  function blob(cx, cy, rx, ry, color, peakAlpha) {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let dy = -ry; dy <= ry; dy++) {
          for (let dx = -rx; dx <= rx; dx++) {
            const d = Math.hypot(dx / rx, dy / ry);
            if (d > 1) continue;
            const soft = 1 - d * d;
            put(pixels, W, H, cx + ox * W + dx, cy + oy * H + dy, color,
              Math.round(255 * peakAlpha * soft * soft));
          }
        }
      }
    }
  }
  // 深潭 2 块 + 浅滩 3 块（大而柔和：soft² 过渡无硬边）
  for (let i = 0; i < 2; i++) {
    blob(rand() * W, rand() * H, 22 + rand() * 26, 14 + rand() * 18, rgb('#1f5a78'), 0.4);
  }
  for (let i = 0; i < 3; i++) {
    blob(rand() * W, rand() * H, 16 + rand() * 20, 10 + rand() * 14, rgb('#8fd0d2'), 0.38);
  }

  /** 弯曲波纹弧线（3×3 环绕）：长而连续的弯弧——控制点连线 + 局部弯曲，
   * 比逐像素散点更接近手绘长笔触 */
  function arcStroke(x0, y0, len, baseAngle, width, alpha) {
    const steps = Math.max(10, Math.round(len));
    const bendDir = rand() < 0.5 ? 1 : -1;
    const bendAmp = (0.5 + rand() * 0.7) * bendDir;
    const wobbleFreq = 1.5 + rand() * 2;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      // 主向 + 弯曲（半程偏移最大）+ 局部摆动（弧线起伏）
      const angle = baseAngle + Math.sin(t * Math.PI) * bendAmp;
      const wobble = Math.sin(t * Math.PI * wobbleFreq) * 2.2;
      const x = x0 + Math.cos(angle) * len * t - Math.sin(angle) * wobble;
      const y = y0 + Math.sin(angle) * len * t + Math.cos(angle) * wobble
        + Math.sin(t * Math.PI) * bendAmp * len * 0.22;
      // 粗细：两端细中间粗（手绘笔触），首尾淡出
      const w = Math.max(0.6, width * Math.sin(t * Math.PI) ** 0.6);
      const fade = Math.min(1, Math.min(t, 1 - t) * 4 + 0.2);
      for (let dy = 0; dy < w; dy++) {
        put3(pixels, W, H, x, y + dy, rgb('#eaf7f9'),
          Math.round(255 * alpha * fade * (1 - dy / (w + 1))));
      }
      put3(pixels, W, H, x, y + w + 0.5, rgb('#245d80'), Math.round(255 * alpha * fade * 0.35));
    }
  }
  // 9 条长弧（22~52px，比首版更稀疏更连续）
  for (let i = 0; i < 9; i++) {
    arcStroke(
      rand() * W, rand() * H,
      26 + rand() * 46,
      (rand() - 0.5) * 0.8,
      1.4 + rand() * 2.0,
      0.32 + rand() * 0.36
    );
  }

  // 泡沫网点：极稀疏小簇（贴图自带少量白点，主泡沫交给浪花条）
  const foamDotColor = rgb('#ffffff');
  for (let i = 0; i < 7; i++) {
    const cx = rand() * W;
    const cy = rand() * H;
    const dots = 2 + Math.floor(rand() * 3);
    for (let d = 0; d < dots; d++) {
      const px = cx + (rand() - 0.5) * 7;
      const py = cy + (rand() - 0.5) * 5;
      put3(pixels, W, H, px, py, foamDotColor, Math.round(255 * (0.25 + rand() * 0.35)));
    }
  }
  return { pixels, width: W, height: H };
}

/* ---------------- 2. 岸边泡沫沿岸条 96×48（12 帧相位循环） ----------------
 * 参考图岸浪形态：大小悬殊的泡沫团块沿中轴聚集（大团 + 碎泡 + 气泡），
 * 团间自然留缝（相邻 stamp 重叠时缝被盖住，连成网）。
 * 生命周期相位：swell 涌起展开→收缩消散；breakup 破碎散开变淡。 */

function drawFoamEdge(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  const swell = Math.sin(phase * Math.PI);
  const breakup = phase > 0.4 ? Math.sin(((phase - 0.4) / 0.6) * Math.PI) : 0;
  const sizeK = 0.55 + 0.45 * swell;
  const bodyAlpha = 0.6 + 0.4 * swell;
  const coreAlpha = 0.65 + 0.35 * swell;
  const dotAlpha = 0.35 + 0.65 * swell;
  return renderFrame(96, 48, (hi, W, H) => {
    const rand = mulberry32(seed >>> 0);
    // 大浪头 10 个（两端内缩 12px 避免最外团中心贴边；布局 rand 每帧消耗
    // 一致，仅尺寸/高度/透明度随相位缩放——同一朵浪花涌起-消散）
    for (let i = 0; i < 10; i++) {
      const MARGIN = 12 * SS;
      const cx = MARGIN + (i + 0.2 + rand() * 0.6) * ((W - MARGIN * 2) / 10);
      const cy = 24 * SS + (rand() - 0.5) * 9 * SS - swell * 1.5 * SS;
      foamBlob(hi, W, H, rand, cx, cy, (4 + rand() * 3.5) * SS * sizeK, {
        stretchX: 1 + 0.3 * swell,
        body: bodyAlpha,
        core: coreAlpha,
        tail: dotAlpha
      });
    }
    // 碎泡填充：55 颗（密度提高，碎泡沫连缀成网——参考图浪线的碎感）
    for (let i = 0; i < 55; i++) {
      const px = rand() * W;
      const py = 24 * SS + (rand() - 0.5) * (14 + 8 * breakup) * SS;
      foamDot(hi, W, H, rand, px, py, (rand() < 0.7 ? 1 : 1.6) * SS * sizeK, dotAlpha);
    }
    // 底雾：主带下缘一层浅色软雾（贴岸融入水面；随浪花同步呼吸）
    for (let x = 0; x < W; x++) {
      for (let y = 12 * SS; y < 38 * SS; y++) {
        const d = Math.abs(y - 24 * SS) / (14 * SS);
        if (d > 1) continue;
        put(hi, W, H, x, y, FOAM_SOFT, Math.round(255 * 0.14 * bodyAlpha * (1 - d)));
      }
    }
  });
}

/* ---------------- 3. 中心浪花 128×64（12 帧相位循环） ----------------
 * 参考河流4/河流.jpg：河道中心的湍流浪线——横向蜿蜒的白色泡沫主带，
 * 沿线密布扁长浪头与碎沫；蜿蜒相位随帧连续位移（循环无缝）。 */

function drawFoamRapid(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  const swell = Math.sin(phase * Math.PI);
  const flow = phase * Math.PI * 2;              // 蜿蜒相位（12 帧位移 2π，循环无缝）
  const breakup = phase > 0.4 ? Math.sin(((phase - 0.4) / 0.6) * Math.PI) : 0;
  const sizeK = 0.6 + 0.4 * swell;
  const bodyAlpha = 0.6 + 0.4 * swell;
  const dotAlpha = 0.4 + 0.6 * swell;
  return renderFrame(128, 64, (hi, W, H) => {
    const rand = mulberry32((seed ^ 0x5bd1e995) >>> 0);
    const cy = H / 2;
    const amp = 6 * SS;
    const waveFreq = Math.PI * 4.4 / W;          // 主带约 2.2 个弯
    const meander = (x) => Math.sin(x * waveFreq + flow) * amp;
    // 主带沿线 12 个扁长浪头（湍流浪线：拉长更狠）
    for (let i = 0; i < 12; i++) {
      const MARGIN = 10 * SS;
      const cx = MARGIN + (i + 0.25 + rand() * 0.5) * ((W - MARGIN * 2) / 12);
      const y0 = cy + meander(cx) + (rand() - 0.5) * 4 * SS;
      foamBlob(hi, W, H, rand, cx, y0, (3.5 + rand() * 4) * SS * sizeK, {
        stretchX: 1.7 + 0.4 * swell,
        body: bodyAlpha,
        core: 0.7 + 0.3 * swell,
        tail: dotAlpha,
        tailDir: 1
      });
    }
    // 主带沿线密集碎沫（湍流碎沫网；破碎相位散得更宽）
    for (let i = 0; i < 60; i++) {
      const px = rand() * W;
      const py = cy + meander(px) + (rand() - 0.5) * (12 + 7 * breakup) * SS;
      foamDot(hi, W, H, rand, px, py, (rand() < 0.7 ? 1 : 1.6) * SS * sizeK, dotAlpha);
    }
    // 底雾
    for (let x = 0; x < W; x++) {
      const my = cy + meander(x);
      for (let y = my - 11 * SS; y <= my + 11 * SS; y++) {
        const d = Math.abs(y - my) / (11 * SS);
        if (d > 1) continue;
        put(hi, W, H, x, y, FOAM_SOFT, Math.round(255 * 0.12 * bodyAlpha * (1 - d)));
      }
    }
  });
}

/* ---------------- 4. 环形涟漪 128×128（12 帧相位循环） ----------------
 * 参考河流2：水面同心扩散环——环从中心出生、向外扩散变薄变淡；
 * 两道错相 0.5 的环保证任意时刻水面都有环（一圈散完中心再起新圈）。
 * **水平扁椭圆**（2026-11-26 用户裁定）：纵横比 0.55、长轴沿 x 轴平躺——
 * 俯视水面的涟漪环横向宽纵向窄（斜 45° 长轴看起来是"竖着的"，方向反了）。 */

function drawFoamRing(seed, frame, frameCount) {
  return renderFrame(128, 128, (hi, W, H) => {
    const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    const cx = W / 2;
    const cy = H / 2;
    const ASPECT = 0.55;                         // 短轴/长轴（长轴水平平躺）
    for (let k = 0; k < 2; k++) {
      const p = ((frame + 0.5) / frameCount + k * 0.5) % 1;
      const ease = p * (2 - p);                  // easeOut：出生快、扩散渐缓
      const r = (8 + ease * 48) * SS;            // 长轴半径 8→56（目标尺度）
      const ringW = (7 - 4 * p) * SS;            // 扩散变薄
      const alpha = (1 - p) * 0.72 + 0.08;       // 扩散变淡
      const ry = r * ASPECT;
      const norm = ringW / r;                    // 归一化环带半宽
      const bound = Math.ceil((r + ringW) * 1.25);
      // 环带：椭圆归一化距离场（长轴沿 x 轴），横向软边
      for (let y = Math.floor(cy - bound); y <= cy + bound; y++) {
        for (let x = Math.floor(cx - bound); x <= cx + bound; x++) {
          const e = Math.hypot((x - cx) / r, (y - cy) / ry);
          if (e < 1 - norm || e > 1 + norm) continue;
          const t = 1 - Math.abs(e - 1) / norm;
          if (t <= 0) continue;
          // 环带降实度（0.6）：白环抢眼即突兀——涟漪环应是水面微妙纹理
          put(hi, W, H, x, y, FOAM_WHITE, Math.round(255 * alpha * t * t * 0.6));
        }
      }
      // 沿环碎泡（椭圆参数化；角度布局 rand 固定）
      for (let i = 0; i < 18; i++) {
        const ang = rand() * Math.PI * 2;
        const wobble = 1 + (rand() - 0.5) * norm * 1.6;
        bubble(hi, W, H,
          cx + r * wobble * Math.cos(ang),
          cy + ry * wobble * Math.sin(ang),
          (1 + rand() * 2) * SS * (1 - p * 0.4), alpha * 0.55);
      }
    }
  });
}

/* ---------------- 5. 碎泡簇 64×64（12 帧相位循环） ----------------
 * 参考泡沫3/河流2：小簇气泡团——中心一撮软边气泡 + 周围散点颗粒，
 * 12 帧呼吸循环（sin 2π 整周期，循环无缝）。 */

function drawFoamSpeckle(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  const breathe = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);
  return renderFrame(64, 64, (hi, W, H) => {
    const rand = mulberry32((seed ^ 0x1f2e3d45) >>> 0);
    const cx = W / 2;
    const cy = H / 2;
    // 中心簇 6 颗气泡（半径/亮度呼吸）
    for (let i = 0; i < 6; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = (3 + rand() * 8) * SS;
      const r = (1.6 + rand() * 2.8) * SS * (0.75 + 0.35 * breathe);
      bubble(hi, W, H, cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist * 0.7,
        r, 0.55 + 0.45 * breathe);
    }
    // 周围散点颗粒 10 颗（呼吸微扩散）
    for (let i = 0; i < 10; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = (11 + rand() * 12) * SS * (0.88 + 0.24 * breathe);
      const r = (0.8 + rand() * 1.4) * SS;
      put(hi, W, H, cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist * 0.75,
        FOAM_WHITE, Math.round(255 * (0.3 + 0.5 * breathe) * (0.4 + rand() * 0.5)));
    }
  });
}

/* ---------------- 6. 水波 stamping 图 5 种 × 12 帧 128×128（随机显示在水面） ----------------
 * 参考吉卜力风溪流水面（河流/河流2/河流4/泡沫3）：波纹弧线组 / 透光水斑 /
 * 菱形浪网 / 同心涟漪弧 / 波光碎线。运行时在 shape 内固定种子随机散布
 * （随机选组 + 组内按帧序循环播放、相位错开），位置跨帧稳定不闪烁。
 * 12 帧 = 同一布局的相位帧（同 seed），相位驱动：弧线起伏流动（wobble 相位）、
 * 斑块呼吸、同心弧扩散（ring 模式双弧错相）、碎线错相闪烁。 */

const RIPPLE_TINT = rgb('#eaf7f9');   // 波纹线（极浅水白）
const RIPPLE_LIGHT = rgb('#bfe8ea');  // 透光斑（浅青）

/** 软边弧线（超采样坐标）：沿线弯曲笔触，横截面软渐变、首尾淡出；
 * phase ∈ [0,1) 驱动 wobble 相位（弧线起伏流动，2π 整周期循环无缝） */
function rippleArc(hi, W, H, rand, x0, y0, len, angle, width, color, alpha, phase = 0) {
  const steps = Math.max(12, Math.round(len));
  const bendDir = rand() < 0.5 ? 1 : -1;
  const bendAmp = (0.4 + rand() * 0.8) * bendDir;
  const wobbleFreq = 1.2 + rand() * 1.6;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const a2 = angle + Math.sin(t * Math.PI) * bendAmp;
    const wobble = Math.sin(t * Math.PI * wobbleFreq + phase * Math.PI * 2) * 2.5;
    const x = x0 + Math.cos(a2) * len * t - Math.sin(a2) * wobble;
    const y = y0 + Math.sin(a2) * len * t + Math.cos(a2) * wobble;
    const w = Math.max(1, width * Math.sin(t * Math.PI) ** 0.55);
    const fade = Math.min(1, Math.min(t, 1 - t) * 3.5 + 0.25);
    const nx = -Math.sin(a2);
    const ny = Math.cos(a2);
    for (let d = -w; d <= w; d += 0.75) {
      const cross = 1 - Math.abs(d) / (w + 0.8);
      put(hi, W, H, x + nx * d, y + ny * d, color,
        Math.round(255 * alpha * fade * cross * cross));
    }
  }
}

/** 同心弧段（超采样坐标）：圆心 + 半径 + 角度区间，径向软渐变 */
function rippleArcRing(hi, W, H, cx, cy, r, a0, a1, width, color, alpha) {
  const steps = Math.max(16, Math.round((r * (a1 - a0)) / 2));
  for (let s = 0; s <= steps; s++) {
    const ang = a0 + (a1 - a0) * (s / steps);
    const fade = Math.min(1, Math.min(s / steps, 1 - s / steps) * 4 + 0.2);
    const px = cx + Math.cos(ang) * r;
    const py = cy + Math.sin(ang) * r;
    for (let d = -width; d <= width; d += 0.75) {
      const cross = 1 - Math.abs(d) / (width + 0.8);
      put(hi, W, H, px + Math.cos(ang) * d, py + Math.sin(ang) * d, color,
        Math.round(255 * alpha * fade * cross * cross));
    }
  }
}

/** 软椭圆斑（超采样坐标）：soft² 径向衰减（水底透光/深浅色域） */
function rippleBlob(hi, W, H, cx, cy, rx, ry, color, peakAlpha) {
  for (let dy = -ry; dy <= ry; dy++) {
    for (let dx = -rx; dx <= rx; dx++) {
      const d = Math.hypot(dx / rx, dy / ry);
      if (d > 1) continue;
      const soft = 1 - d * d;
      put(hi, W, H, cx + dx, cy + dy, color, Math.round(255 * peakAlpha * soft * soft));
    }
  }
}

/** 1. 波纹弧线组：3 长弧 + 2 短弧（弯曲笔触起伏流动 + 亮度呼吸） */
function drawRippleArcs(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  const breathe = 0.78 + 0.22 * Math.sin(phase * Math.PI * 2);
  return renderFrame(128, 128, (hi, W, H) => {
    const rand = mulberry32(seed >>> 0);
    for (let i = 0; i < 3; i++) {
      rippleArc(hi, W, H, rand, (14 + rand() * 36) * SS, (30 + rand() * 68) * SS,
        (56 + rand() * 34) * SS, (rand() - 0.5) * 0.7, (2 + rand() * 1.6) * SS, RIPPLE_TINT,
        0.5 * breathe, phase + i * 0.13);
    }
    for (let i = 0; i < 2; i++) {
      rippleArc(hi, W, H, rand, (20 + rand() * 60) * SS, (24 + rand() * 80) * SS,
        (26 + rand() * 20) * SS, (rand() - 0.5) * 1.2, (1.6 + rand() * 1.2) * SS, RIPPLE_TINT,
        0.42 * breathe, phase + 0.37 + i * 0.13);
    }
  });
}

/** 2. 透光水斑：深浅水色域缓慢呼吸（水底透视感） */
function drawRippleBlob(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  const breathe = 0.85 + 0.15 * Math.sin(phase * Math.PI * 2);
  const glow = 0.8 + 0.2 * Math.sin(phase * Math.PI * 2 + 1.1);
  return renderFrame(128, 128, (hi, W, H) => {
    const rand = mulberry32(seed >>> 0);
    rippleBlob(hi, W, H, (40 + rand() * 24) * SS, (40 + rand() * 24) * SS,
      (24 + rand() * 12) * SS * breathe, (16 + rand() * 10) * SS * breathe, RIPPLE_LIGHT, 0.4 * breathe);
    rippleBlob(hi, W, H, (70 + rand() * 24) * SS, (60 + rand() * 24) * SS,
      (20 + rand() * 12) * SS * (1.7 - breathe), (14 + rand() * 8) * SS * (1.7 - breathe), RIPPLE_LIGHT, 0.32 * (1.6 - breathe));
    rippleBlob(hi, W, H, 64 * SS, 64 * SS, 30 * SS, 22 * SS, FOAM_WHITE, 0.14 * glow);
  });
}

/** 3. 菱形浪网：两组交叉弧线沿线流动（反向 wobble）+ 呼吸 */
function drawRippleMesh(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  const breathe = 0.78 + 0.22 * Math.sin(phase * Math.PI * 2);
  return renderFrame(128, 128, (hi, W, H) => {
    const rand = mulberry32(seed >>> 0);
    for (let i = 0; i < 3; i++) {
      rippleArc(hi, W, H, rand, (6 + i * 34 + rand() * 12) * SS, (10 + rand() * 34) * SS,
        (62 + rand() * 30) * SS, 0.42 + (rand() - 0.5) * 0.2, (1.8 + rand() * 1.2) * SS,
        RIPPLE_TINT, 0.45 * breathe, phase + i * 0.11);
      rippleArc(hi, W, H, rand, (120 - i * 32 + rand() * 12) * SS, (18 + rand() * 30) * SS,
        (62 + rand() * 30) * SS, -0.42 + (rand() - 0.5) * 0.2, (1.8 + rand() * 1.2) * SS,
        RIPPLE_TINT, 0.45 * breathe, 1 - phase + i * 0.11);
    }
    for (let i = 0; i < 5; i++) {
      bubble(hi, W, H, (30 + rand() * 68) * SS, (30 + rand() * 68) * SS,
        (1 + rand() * 1.6) * SS, 0.5 * breathe);
    }
  });
}

/** 4. 同心涟漪弧：双弧错相扩散（ring 模式：出生→扩散变细变淡→中心再起） */
function drawRippleConcentric(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  return renderFrame(128, 128, (hi, W, H) => {
    const rand = mulberry32(seed >>> 0);
    const cx = (46 + rand() * 18) * SS;
    const cy = (50 + rand() * 18) * SS;
    for (let k = 0; k < 2; k++) {
      const p = (phase + k * 0.5) % 1;
      const r = (20 + p * 18) * SS;            // 半径 20→38 扩散
      const width = (2.1 - p * 0.7) * SS;      // 扩散变细
      const alpha = (1 - p) * 0.42 + 0.08;     // 扩散变淡
      rippleArcRing(hi, W, H, cx, cy, r, 0.5, 2.6, width, RIPPLE_TINT, alpha);
    }
    bubble(hi, W, H, cx, cy, 1.6 * SS, 0.4 + 0.2 * Math.sin(phase * Math.PI * 2));
  });
}

/** 5. 波光碎线：短弧簇错相闪烁 + 亮点呼吸（水面粼粼波光） */
function drawRippleGlint(seed, frame, frameCount) {
  const phase = (frame + 0.5) / frameCount;
  return renderFrame(128, 128, (hi, W, H) => {
    const rand = mulberry32(seed >>> 0);
    for (let i = 0; i < 9; i++) {
      const tw = 0.25 + 0.45 * Math.max(0, Math.sin(phase * Math.PI * 2 + i * 1.7));
      rippleArc(hi, W, H, rand, (10 + rand() * 100) * SS, (14 + rand() * 100) * SS,
        (9 + rand() * 14) * SS, (rand() - 0.5) * 1.6, (1.4 + rand() * 1) * SS, RIPPLE_TINT,
        tw, phase + i * 0.09);
    }
    for (let i = 0; i < 6; i++) {
      bubble(hi, W, H, (16 + rand() * 96) * SS, (16 + rand() * 96) * SS,
        (1 + rand() * 1.4) * SS, 0.3 + 0.25 * Math.sin(phase * Math.PI * 2 + i * 2.1));
    }
  });
}

/* ---------------- 写盘 + manifest 登记（幂等） ---------------- */

const FOAM_FRAMES = 12;
const FOAM_SEED = 0xf0a77e5;

/** 浪花 4 组：岸边 / 中心 / 环形涟漪 / 碎泡簇——每组 12 帧相位循环 */
const FOAM_SETS = [
  {
    base: 'fx-foam-edge',
    id: 's01.vfx.foamEdgeStrip',
    draw: drawFoamEdge,
    usage: ['zone-fx', 'foam', 'shore-strip']
  },
  {
    base: 'fx-foam-rapid',
    id: 's01.vfx.foamRapidStrip',
    draw: drawFoamRapid,
    usage: ['zone-fx', 'foam', 'rapid-strip']
  },
  {
    base: 'fx-foam-ring',
    id: 's01.vfx.foamRingStrip',
    draw: drawFoamRing,
    usage: ['zone-fx', 'foam', 'ripple-ring']
  },
  {
    base: 'fx-foam-speckle',
    id: 's01.vfx.foamSpeckleStrip',
    draw: drawFoamSpeckle,
    usage: ['zone-fx', 'foam', 'bubble-cluster']
  }
];

const TEXTURES = [
  {
    file: 'fx-water-ripple.png',
    assetId: 's01.vfx.waterRippleTile',
    draw: () => drawWaterRipple(),
    usage: ['zone-fx', 'water', 'tileable']
  }
];
for (const set of FOAM_SETS) {
  for (let frame = 0; frame < FOAM_FRAMES; frame++) {
    TEXTURES.push({
      file: frame === 0 ? `${set.base}.png` : `${set.base}-f${frame}.png`,
      assetId: frame === 0 ? set.id : `${set.id}.f${frame}`,
      draw: () => set.draw(FOAM_SEED, frame, FOAM_FRAMES),
      usage: frame === 0 ? [...set.usage] : [...set.usage, 'anim-frame']
    });
  }
}

// 水波 stamping 图 5 种 × 12 帧（同一布局相位帧，运行时随机选组 + 帧序循环）
const RIPPLE_FRAMES = 12;
const RIPPLE_DRAWS = [drawRippleArcs, drawRippleBlob, drawRippleMesh, drawRippleConcentric, drawRippleGlint];
for (let v = 1; v <= RIPPLE_DRAWS.length; v++) {
  for (let frame = 0; frame < RIPPLE_FRAMES; frame++) {
    TEXTURES.push({
      file: frame === 0 ? `fx-ripple-${v}.png` : `fx-ripple-${v}-f${frame}.png`,
      assetId: frame === 0 ? `s01.vfx.waterRipple${v}` : `s01.vfx.waterRipple${v}.f${frame}`,
      draw: () => RIPPLE_DRAWS[v - 1](0xf0a77e5 + v * 0x9e37, frame, RIPPLE_FRAMES),
      usage: frame === 0
        ? ['zone-fx', 'water', 'ripple-stamp']
        : ['zone-fx', 'water', 'ripple-stamp', 'anim-frame']
    });
  }
}

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
if (!Array.isArray(manifest.assets)) throw new Error('manifest.assets 缺失');
mkdirSync(OUT_DIR, { recursive: true });
const byId = new Map(manifest.assets.map(asset => [asset.assetId, asset]));

for (const { file, assetId, draw, usage } of TEXTURES) {
  const { pixels, width, height } = draw();
  const relative = `assets/images/fx/${file}`;
  writeFileSync(`${OUT_DIR}/${file}`, encodePNG(pixels, width, height));
  byId.set(assetId, {
    assetId,
    imageId: assetId,
    category: 'environment-image',
    usage,
    sourceFile: relative,
    runtime2D: { path: relative, mode: 'image' },
    runtime3D: { mode: 'billboard', sourceAssetId: assetId },
    pivot: { x: 0.5, y: 0.5 },
    bounds: { width, height },
    grid: { columns: 1, rows: 1, cellWidth: width, cellHeight: height },
    animations: [],
    targetPhase: 'P1',
    status: 'ai-generated',
    revision: 1
  });
}

// 清理历史帧数残留（帧数收缩后，旧变体 PNG 与 manifest 条目一并移除）
const FOAM_ID_RE = /^s01\.vfx\.(foamEdgeStrip|foamRapidStrip|foamRingStrip|foamSpeckleStrip)\.f(\d+)$/;
const RIPPLE_ID_RE = /^s01\.vfx\.waterRipple(\d)\.f(\d+)$/;
let pruned = 0;
for (const [id] of byId) {
  const m = FOAM_ID_RE.exec(id) || RIPPLE_ID_RE.exec(id);
  // FOAM_FRAMES 与 RIPPLE_FRAMES 同为 12，统一按 12 阈值清理
  if (m && Number(m[2]) >= FOAM_FRAMES) {
    byId.delete(id);
    pruned++;
  }
}
for (const set of FOAM_SETS) {
  for (let frame = FOAM_FRAMES; frame < 16; frame++) {
    try { unlinkSync(`${OUT_DIR}/${set.base}-f${frame}.png`); pruned++; } catch { /* 不存在即无需清理 */ }
  }
}
for (let v = 1; v <= 5; v++) {
  for (let frame = FOAM_FRAMES; frame < 16; frame++) {
    try { unlinkSync(`${OUT_DIR}/fx-ripple-${v}-f${frame}.png`); pruned++; } catch { /* 不存在即无需清理 */ }
  }
}

manifest.assets = [...byId.values()];
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`written: ${TEXTURES.length} fx textures under ${OUT_DIR}/, manifest upserted` +
  (pruned > 0 ? `, pruned ${pruned} stale foam frame entries/files` : ''));
