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
 * 前臂加手（微微握拳）：player-girl-002 前臂图底部原本只有斜切口 + 两个小凸点，
 * 没有手掌——在 y38 起画出圆角拳头（指节褶皱 + 拇指扣侧 + 指尖暗部），
 * 配色取自前臂自身的四段肤色带，画布/锚点/声明矩形不变（内容纵向跨度不变）。
 * 用法：node scripts/generate-girl-002-forearm-fist.mjs
 */

import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(root, 'example/sanguo_zhangjiao/assets/images/player-girl-002/parts-humanoid/forearm.png');

// 前臂自身四段肤色带（左→右：暗/亮/中/中暗）
const DARK = [199, 143, 110, 255];
const HIGH = [253, 226, 200, 255];
const MID = [246, 205, 174, 255];
const MIDDARK = [224, 169, 134, 255];
const CREASE = [186, 128, 96, 255];   // 指节/腕纹（比 DARK 再深一档）
const TIP = [214, 158, 122, 255];     // 指尖暗部
const TRANSPARENT = [0, 0, 0, 0];

const { data, info } = await sharp(FILE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width;
const H = info.height;
const at = (x, y) => (y * W + x) * 4;
const set = (x, y, color) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = at(x, y);
  data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = color[3];
};
const get = (x, y) => {
  const i = at(x, y);
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
};

// 1) 清空手部区域（y36 起含旧拇指凸点与斜切口）
for (let y = 36; y < H; y++) {
  for (let x = 0; x < W; x++) set(x, y, TRANSPARENT);
}

// 2) 腕部过渡（y36-39）：沿用前臂带的列分布（x4-23），保持肘→腕连续
for (let y = 36; y <= 39; y++) {
  for (let x = 4; x <= 23; x++) {
    set(x, y, get(x, 34));
  }
}

// 3) 拳头主体（y40-55，圆角 23×16：x3-26）
//    列配色：x3 暗 | x4-7 暗 | x8-11 亮 | x12-15 中 | x16-19 中暗 | x20-23 暗 | x24-26 中(拇指)
const bandOf = x => (x <= 3 ? DARK : x <= 7 ? DARK : x <= 11 ? HIGH : x <= 15 ? MID : x <= 19 ? MIDDARK : x <= 23 ? DARK : MID);
for (let y = 40; y <= 55; y++) {
  const x0 = y === 40 || y === 55 ? 4 : 3;
  const x1 = y === 40 ? 24 : y === 55 ? 25 : 26;
  for (let x = x0; x <= x1; x++) {
    // 拇指区圆角（上 41/下 54 内缩）
    if (x >= 24 && (y === 41 || y === 54)) continue;
    if (x === 26 && (y <= 42 || y >= 53)) continue;
    set(x, y, bandOf(x));
  }
}

// 4) 腕纹（y40 上沿一条暗线）
for (let x = 4; x <= 23; x++) set(x, 40, CREASE);

// 5) 指节竖褶（x9/x14/x19，y44-50）—— 微微握拳的指缝
for (const cx of [9, 14, 19]) {
  for (let y = 44; y <= 50; y++) set(cx, y, CREASE);
}

// 6) 指尖暗部（y52-55：亮带压暗成指尖卷拢）
for (let y = 52; y <= 55; y++) {
  const x0 = y === 55 ? 4 : 3;
  const x1 = y === 55 ? 25 : 26;
  for (let x = x0; x <= x1; x++) {
    const color = get(x, y);
    if (color[3] === 0) continue;
    if (color[0] === HIGH[0] && color[1] === HIGH[1]) set(x, y, MID);
    else if (color[0] === MID[0]) set(x, y, TIP);
    else if (color[0] === MIDDARK[0]) set(x, y, TIP);
  }
}

// 7) 拇指扣侧上沿高光（y43 一行亮色，突出扣握立体感）
for (let x = 24; x <= 25; x++) set(x, 43, HIGH);

await sharp(data, { raw: { width: W, height: H, channels: 4 } }).png().toFile(FILE);
console.log(`已重绘 ${FILE}（${W}×${H}，画布与锚点不变）`);
