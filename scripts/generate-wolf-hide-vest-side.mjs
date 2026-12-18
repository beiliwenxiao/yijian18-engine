/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-18
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * 生成狼皮背心的侧面部件图（player.parts.wolf-hide-vest-side）：
 * 侧视为窄身竖板 + 顶部圆孔（领口/肩洞拱形开口），配色与正面图同源。
 * 64×64 逐像素设计 → nearest ×4 → 256×256 PNG（与 character-part 大图口径一致）。
 * 用法：node scripts/generate-wolf-hide-vest-side.mjs
 */

import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'example/sanguo_zhangjiao/assets/images/player/parts/wolf-hide-vest-side.png');

const SIZE = 64;
const SCALE = 4;

// 配色（与正面 wolf-hide-vest 同源）
const C = {
  outline: [74, 64, 52, 255],
  hole: [56, 48, 38, 255],
  light: [179, 167, 140, 255],
  base: [171, 157, 130, 255],
  mid: [156, 142, 115, 255],
  darkSpeckle: [143, 128, 105, 255],
  lightSpeckle: [193, 180, 155, 255],
  band: [135, 119, 87, 255],
  fringe: [110, 97, 72, 255],
  edgeFront: [183, 171, 144, 255],
  edgeBack: [146, 132, 103, 255],
  stitch: [126, 111, 86, 255],
  transparent: [0, 0, 0, 0]
};

const pixels = new Array(SIZE * SIZE).fill(null);
const set = (x, y, color) => {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  pixels[y * SIZE + x] = color;
};
const get = (x, y) => (x < 0 || y < 0 || x >= SIZE || y >= SIZE ? null : pixels[y * SIZE + x]);

// 竖板轮廓：x 24..40，顶部圆角；底部 y54 流苏
const slabTop = y => {
  if (y <= 13) return null;
  if (y === 14) return [27, 37];
  if (y === 15) return [25, 39];
  return [24, 40];
};

// 顶部圆孔：椭圆开口（领口/肩洞），中心 (32,21)，rx 4.2 ry 5.2
const inHole = (x, y) => {
  const dx = (x - 32) / 4.2;
  const dy = (y - 21) / 5.2;
  return dx * dx + dy * dy <= 1;
};

// 逐行填色：侧板基底（上部略亮、下部略暗）
for (let y = 14; y <= 52; y++) {
  const range = slabTop(y);
  if (!range) continue;
  const [x0, x1] = range;
  for (let x = x0; x <= x1; x++) {
    if (inHole(x, y)) continue;
    const tone = y <= 24 ? C.light : y <= 40 ? C.base : C.mid;
    set(x, y, tone);
  }
}

// 底部腰带段 + 流苏（与正面底边对齐）
for (let x = 24; x <= 40; x++) {
  set(x, 50, C.band);
  set(x, 51, C.band);
  set(x, 52, C.band);
}
for (let x = 25; x <= 39; x++) {
  if (x % 3 !== 1) set(x, 53, C.fringe);
  if (x % 4 !== 1) set(x, 54, C.fringe);
}

// 侧缝 stitches（右前缘一列短横纹）
for (const y of [27, 31, 35, 39, 43]) {
  for (let x = 34; x <= 37; x++) set(x, y, C.stitch);
}

// 麻点噪斑（确定性伪随机，与正面同风格）
for (let i = 0; i < 26; i++) {
  const x = 25 + ((i * 7) % 14);
  const y = 17 + ((i * 11) % 30);
  const current = get(x, y);
  if (!current || current === C.outline || current === C.stitch) continue;
  if (inHole(x, y)) continue;
  set(x, y, i % 4 === 0 ? C.lightSpeckle : C.darkSpeckle);
}

// 左缘（背侧）压暗、右缘（前侧）提亮
for (let y = 15; y <= 52; y++) {
  const range = slabTop(y);
  if (!range) continue;
  const [x0, x1] = range;
  if (get(x0, y) && !inHole(x0, y)) set(x0, y, C.edgeBack);
  if (get(x1, y) && !inHole(x1, y)) set(x1, y, C.edgeFront);
}

// 描边：与透明相邻的实心像素 → outline（含圆孔内缘）
const outlined = pixels.map((color, index) => {
  if (!color) return null;
  const x = index % SIZE;
  const y = Math.floor(index / SIZE);
  const neighbors = [get(x - 1, y), get(x + 1, y), get(x, y - 1), get(x, y + 1)];
  if (neighbors.some(n => n === null)) return C.outline;
  return color;
});

const rgba = Buffer.alloc(SIZE * SIZE * 4);
for (let i = 0; i < outlined.length; i++) {
  const color = outlined[i] || C.transparent;
  rgba[i * 4] = color[0];
  rgba[i * 4 + 1] = color[1];
  rgba[i * 4 + 2] = color[2];
  rgba[i * 4 + 3] = color[3];
}

await sharp(rgba, { raw: { width: SIZE, height: SIZE, channels: 4 } })
  .resize(SIZE * SCALE, SIZE * SCALE, { kernel: 'nearest' })
  .png()
  .toFile(OUT);

console.log(`已生成 ${OUT}（${SIZE * SCALE}×${SIZE * SCALE}，nearest ×${SCALE}）`);
