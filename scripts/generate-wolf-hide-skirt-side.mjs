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
 * 生成狼皮裙的侧面部件图（player.parts.wolf-hide-skirt-side）：
 * 侧视为窄身梯形裙 + 顶部腰带（带扣），配色与正面图同源。
 * 64×64 逐像素设计 → nearest ×4 → 256×256 PNG（与 character-part 大图口径一致）。
 * 用法：node scripts/generate-wolf-hide-skirt-side.mjs
 */

import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'example/sanguo_zhangjiao/assets/images/player/parts/wolf-hide-skirt-side.png');

const SIZE = 64;
const SCALE = 4;

// 配色（与正面 wolf-hide-skirt 同源）
const C = {
  outline: [63, 52, 40, 255],
  band: [92, 67, 39, 255],
  bandEdge: [74, 52, 32, 255],
  buckle: [216, 208, 184, 255],
  base: [163, 148, 122, 255],
  dark: [147, 134, 108, 255],
  speckle: [126, 112, 87, 255],
  fringe: [133, 120, 96, 255],
  edgeFront: [173, 158, 132, 255],
  edgeBack: [140, 127, 102, 255],
  transparent: [0, 0, 0, 0]
};

const pixels = new Array(SIZE * SIZE).fill(null);
const set = (x, y, color) => {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  pixels[y * SIZE + x] = color;
};
const get = (x, y) => (x < 0 || y < 0 || x >= SIZE || y >= SIZE ? null : pixels[y * SIZE + x]);

// 腰带：y22..29，x26..38（窄身段）；带扣浅色小方块
for (let y = 22; y <= 29; y++) {
  for (let x = 26; x <= 38; x++) set(x, y, C.band);
}
for (let y = 24; y <= 26; y++) {
  for (let x = 31; x <= 33; x++) set(x, y, C.buckle);
}

// 裙身：y30..56 窄梯形，向下微扩（27..37 → 23..41）
for (let y = 30; y <= 56; y++) {
  const spread = Math.floor(((y - 30) * 4) / 26);
  const x0 = 27 - spread;
  const x1 = 37 + spread;
  for (let x = x0; x <= x1; x++) set(x, y, C.base);
}

// 麻点噪斑（确定性伪随机，与正面同风格）
for (let i = 0; i < 18; i++) {
  const x = 25 + ((i * 5) % 14);
  const y = 32 + ((i * 9) % 22);
  if (!get(x, y) || get(x, y) === C.dark) continue;
  set(x, y, C.speckle);
}

// 左缘（背侧）压暗、右缘（前侧）提亮
for (let y = 30; y <= 56; y++) {
  const spread = Math.floor(((y - 30) * 4) / 26);
  if (get(27 - spread, y)) set(27 - spread, y, C.edgeBack);
  if (get(37 + spread, y)) set(37 + spread, y, C.edgeFront);
}
for (let x = 26; x <= 38; x++) {
  if (get(x, 22)) set(x, 22, C.bandEdge);
}

// 底部流苏（与正面底边同款锯齿）
for (let x = 24; x <= 40; x++) {
  if (x % 3 !== 1) set(x, 57, C.fringe);
  if (x % 4 !== 1) set(x, 58, C.fringe);
}

// 描边：与透明相邻的实心像素 → outline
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
