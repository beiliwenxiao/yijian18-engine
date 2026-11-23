/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

// 区域特效默认纹理生成（河流边缘软化 · 真实贴图质感）：
//   1. fx-water-ripple.png  128×128 可平铺水面纹理（手绘笔触波纹，整周期波形保证平铺）
//   2. fx-foam-edge.png      96×48  浪花沿岸条（中央泡沫带 + 气泡，透明底，沿岸 stamping 用）
//   node scripts/gen-fx-water-textures.mjs
//
// 纯 node（zlib 内置），PNG 编码与 gen-wolf-hide-armor-parts.mjs 同款；manifest 幂等登记。

import { deflateSync } from 'node:zlib';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';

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
  const foamDot = rgb('#ffffff');
  for (let i = 0; i < 7; i++) {
    const cx = rand() * W;
    const cy = rand() * H;
    const dots = 2 + Math.floor(rand() * 3);
    for (let d = 0; d < dots; d++) {
      const px = cx + (rand() - 0.5) * 7;
      const py = cy + (rand() - 0.5) * 5;
      put3(pixels, W, H, px, py, foamDot, Math.round(255 * (0.25 + rand() * 0.35)));
    }
  }
  return { pixels, width: W, height: H };
}

/* ---------------- 2. 浪花沿岸条 96×48（透明底，成团泡沫网风，4 帧形态动画） ----------------
 * 参考图岸浪形态：大小悬殊的泡沫团块沿中轴聚集（大团 + 碎泡 + 气泡），
 * 团间自然留缝（相邻 stamp 重叠时缝被盖住，连成网）。
 * 4 帧形态动画：每帧泡沫团布局/形态不同（种子偏移），运行时按步进节奏轮播
 * （约定：基础 id 为第 0 帧，变体 id = `{id}.f1`..`{id}.f{n-1}`，缺帧自动回退基础图）。 */

function drawFoamEdge(seed) {
  const W = 96;
  const H = 48;
  const pixels = newPixels(W, H);
  const rand = mulberry32(seed >>> 0);
  const foam = rgb('#ffffff');
  const foamSoft = rgb('#e2f1f6');

  /** 扁长浪头（3×3 环绕）：横向拉长的泡沫团——旋转贴岸后连成"沿岸浪线"，
   * 而非漂浮的圆团；中心浓、边缘碎化、下缘拖尾（浪头向水侧消散） */
  function foamBlob(cx, cy, r) {
    const lobes = 5 + Math.floor(rand() * 4);
    for (let l = 0; l < lobes; l++) {
      const lx = cx + (rand() - 0.5) * r * 2.2;    // 横向拉开（扁长）
      const ly = cy + (rand() - 0.5) * r * 0.7;
      const lr = r * (0.3 + rand() * 0.45);
      for (let dy = -lr - 1; dy <= lr + 1; dy++) {
        for (let dx = -lr * 1.6 - 1; dx <= lr * 1.6 + 1; dx++) {
          const d = Math.hypot(dx / (lr * 1.6), dy / lr);
          if (d > 1) continue;
          const a = (1 - d) * (1 - d);
          put3(pixels, W, H, lx + dx, ly + dy, foam, Math.round(255 * (0.35 + a * 0.62)));
        }
      }
    }
    // 浪头核心加亮（横向扁长）
    for (let dy = -r * 0.3; dy <= r * 0.3; dy++) {
      for (let dx = -r * 0.8; dx <= r * 0.8; dx++) {
        if (Math.hypot(dx / (r * 0.8), dy / (r * 0.3)) > 1) continue;
        put3(pixels, W, H, cx + dx, cy + dy, foam, 255);
      }
    }
    // 下缘拖尾：浪头向水侧方向散出 2~4 个碎点（消散感）
    const tailDir = rand() < 0.5 ? 1 : -1;
    for (let t = 0; t < 2 + Math.floor(rand() * 3); t++) {
      put3(pixels, W, H, cx + (rand() - 0.5) * r * 2.5, cy + tailDir * (r * 0.5 + rand() * r * 0.4),
        foam, Math.round(255 * (0.25 + rand() * 0.3)));
    }
  }

  // 大浪头 10 个（间距更密连成浪线：横向拉开后彼此重叠相接）
  for (let i = 0; i < 10; i++) {
    const cx = (i + 0.2 + rand() * 0.6) * (W / 10);
    const cy = 24 + (rand() - 0.5) * 9;
    foamBlob(cx, cy, 5 + rand() * 5);
  }
  // 碎泡填充：浪头间隙 1~2px 碎点（连缀成网）
  for (let i = 0; i < 40; i++) {
    const px = rand() * W;
    const py = 24 + (rand() - 0.5) * 14;
    const r = rand() < 0.7 ? 1 : 1.6;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.hypot(dx, dy) > r) continue;
        put3(pixels, W, H, px + dx, py + dy, foam, Math.round(255 * (0.4 + rand() * 0.5)));
      }
    }
  }
  // 底雾：主带下缘一层浅色软雾（贴岸融入水面）
  for (let x = 0; x < W; x++) {
    for (let y = 12; y < 38; y++) {
      const d = Math.abs(y - 24) / 14;
      if (d > 1) continue;
      put(pixels, W, H, x, y, foamSoft, Math.round(255 * 0.14 * (1 - d)));
    }
  }
  return { pixels, width: W, height: H };
}

/* ---------------- 写盘 + manifest 登记（幂等） ---------------- */

const FOAM_FRAMES = 8;
const TEXTURES = [
  {
    file: 'fx-water-ripple.png',
    assetId: 's01.vfx.waterRippleTile',
    draw: () => drawWaterRipple(),
    usage: ['zone-fx', 'water', 'tileable']
  }
];
// 浪花 4 帧：基础 id = 第 0 帧，变体 id = `{id}.f1`..（运行时按步进节奏轮播）
for (let frame = 0; frame < FOAM_FRAMES; frame++) {
  TEXTURES.push({
    file: frame === 0 ? 'fx-foam-edge.png' : `fx-foam-edge-f${frame}.png`,
    assetId: frame === 0 ? 's01.vfx.foamEdgeStrip' : `s01.vfx.foamEdgeStrip.f${frame}`,
    draw: () => drawFoamEdge(0xf0a77e5 + frame * 0x9e3779b9),
    usage: frame === 0 ? ['zone-fx', 'foam', 'shore-strip'] : ['zone-fx', 'foam', 'shore-strip', 'anim-frame']
  });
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

manifest.assets = [...byId.values()];
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`written: ${TEXTURES.length} fx textures under ${OUT_DIR}/, manifest upserted`);
