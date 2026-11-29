/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-29
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 ************************************************************/

// 程序化生成 S02「稻草铺」（主角躺卧的干草铺）：96×40 PNG + manifest 幂等登记。
// 纯 node（zlib 内置），与 gen-wolf-hide-armor-parts.mjs 同款编码。
//   node scripts/gen-s02-straw-bed.mjs
//
// 画布：96×40，pivot 底部中心（y=1）——放置点坐标即草铺落地点；
// 内容：底层暗影 → 三层金黄草秆（错行交错）→ 顶部亮草穗，边缘不规则毛边。
import { deflateSync } from 'node:zlib';
import { writeFileSync, readFileSync } from 'node:fs';

const WIDTH = 96;
const HEIGHT = 40;
const OUT_FILE = 'example/sanguo_zhangjiao/assets/images/s02/straw-bed.png';
const MANIFEST = 'example/sanguo_zhangjiao/assets/manifests/assets.json';

/* ---------------- PNG 编码（与 gen-wolf-hide-armor-parts.mjs 同款，尺寸参数化） ---------------- */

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

function encodePNG(pixels, width = WIDTH, height = HEIGHT) {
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

const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);

function put(x, y, [r, g, b, a = 255]) {
  if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
  const offset = (y * WIDTH + x) * 4;
  const prevA = pixels[offset + 3];
  if (a >= 255 || prevA === 0) {
    pixels[offset] = r; pixels[offset + 1] = g; pixels[offset + 2] = b; pixels[offset + 3] = a;
    return;
  }
  const blend = a / 255;
  const nextA = Math.max(prevA, a);
  pixels[offset] = Math.round(pixels[offset] * (1 - blend) + r * blend);
  pixels[offset + 1] = Math.round(pixels[offset + 1] * (1 - blend) + g * blend);
  pixels[offset + 2] = Math.round(pixels[offset + 2] * (1 - blend) + b * blend);
  pixels[offset + 3] = nextA;
}

// 确定性伪随机（草秆错落，不依赖 Math.random 保证幂等）
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xFFFFFFFF;
  };
}

/* ---------------- 稻草铺绘制 ---------------- */
// 草铺轮廓：水平椭圆（中心 y=30，半径 x 44 / y 12），边缘随机毛边；
// 三层草秆：底层暗 (#a8842f) → 中层主色 (#c9a03f/#d9b45a) → 顶层亮穗 (#e6cd7a/#f2df9a)。

const random = seeded(0x5CA9B);
const STRAW_COLORS = [
  [201, 160, 63],   // 主秆
  [217, 180, 90],   // 亮秆
  [168, 132, 47],   // 暗秆
  [230, 205, 122],  // 草穗
  [242, 223, 154]   // 顶亮穗
];

const inBed = (x, y) => {
  const dx = (x - WIDTH / 2) / 44;
  const dy = (y - 30) / 12;
  return dx * dx + dy * dy <= 1;
};

// 底层暗影（略大于草体，向下偏移 2px）
for (let y = 0; y < HEIGHT; y += 1) {
  for (let x = 0; x < WIDTH; x += 1) {
    const dx = (x - WIDTH / 2) / 45;
    const dy = (y - 31) / 12;
    if (dx * dx + dy * dy <= 1) put(x, y, [92, 70, 30, 165]);
  }
}

// 草秆层：横向短笔画（长 6~14px，随机层色），逐行铺满草体并保留边缘毛刺
for (let y = 14; y < HEIGHT; y += 1) {
  for (let x = 4; x < WIDTH - 4; x += 1) {
    if (!inBed(x, y)) continue;
    const edge = !inBed(x - 1, y) || !inBed(x + 1, y) || !inBed(x, y - 1) || !inBed(x, y + 1);
    if (edge && random() < 0.35) continue; // 毛边缺口
    const roll = random();
    const color = roll < 0.34 ? STRAW_COLORS[0] : roll < 0.58 ? STRAW_COLORS[1]
      : roll < 0.78 ? STRAW_COLORS[2] : roll < 0.92 ? STRAW_COLORS[3] : STRAW_COLORS[4];
    put(x, y, [color[0], color[1], color[2], edge ? 225 : 255]);
  }
}

// 顶部亮草穗：随机短竖线（向上挑出的草穗尖）
for (let index = 0; index < 46; index += 1) {
  const x = Math.round(WIDTH / 2 + (random() - 0.5) * 76);
  const baseY = 26 + Math.round(random() * 6);
  const length = 3 + Math.round(random() * 5);
  for (let d = 0; d < length; d += 1) {
    const y = baseY - d;
    if (!inBed(x, y) && d > 2) break;
    const color = random() < 0.5 ? STRAW_COLORS[3] : STRAW_COLORS[4];
    put(x, y, [color[0], color[1], color[2], 235]);
  }
}

// 横向压痕（躺卧感的两道浅色凹槽）
for (let y = 0; y < HEIGHT; y += 1) {
  for (let x = 0; x < WIDTH; x += 1) {
    if (!inBed(x, y)) continue;
    const groove = Math.abs(y - 27) <= 1 && Math.abs(x - WIDTH / 2) < 26;
    if (groove && random() < 0.5) put(x, y, [186, 146, 55, 235]);
  }
}

writeFileSync(OUT_FILE, encodePNG(pixels));

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
if (!Array.isArray(manifest.assets)) throw new Error('manifest.assets 缺失');
const byId = new Map(manifest.assets.map(asset => [asset.assetId, asset]));
const assetId = 's02.prop.strawBed';
byId.set(assetId, {
  assetId,
  imageId: assetId,
  category: 'environment-module',
  usage: ['S02', 'straw', 'rest'],
  sourceFile: 'assets/images/s02/straw-bed.png',
  runtime2D: { path: 'assets/images/s02/straw-bed.png', mode: 'image' },
  runtime3D: { mode: 'billboard', sourceAssetId: assetId },
  pivot: { x: 0.5, y: 1 },
  bounds: { width: WIDTH, height: HEIGHT },
  animations: [],
  targetPhase: 'P1',
  status: 'placeholder',
  revision: 1
});
manifest.assets = [...byId.values()];
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`written: ${OUT_FILE} (${WIDTH}x${HEIGHT}), manifest upserted: ${assetId}`);
