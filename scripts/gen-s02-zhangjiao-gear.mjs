/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-01
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * 大贤良师（附身张角）全身装备图标（2026-12-01 用户裁定：附身形态配全身装备）：
 * 黄天道冠 / 道缚裤 / 云履 三件（太平道袍、太平符囊复用既有 strategistRobe /
 * talisman 图，不重复生成）。手写 SVG → sharp 光栅化 →
 * example/sanguo_zhangjiao/assets/images/items/equipment-*.png（64×64，UI 图标居中）。
 *
 * 用法：node scripts/gen-s02-zhangjiao-gear.mjs
 */

import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'example', 'sanguo_zhangjiao', 'assets', 'images', 'items');

fs.mkdirSync(OUT_DIR, { recursive: true });

/** 黄天道冠：黄巾束发冠——黄布冠体 + 金线箍 + 太平记号（O 可读作「合气」符）。 */
const CROWN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <g>
    <path d="M14 46 Q14 26 32 24 Q50 26 50 46 Z" fill="#d8b34a"/>
    <path d="M18 46 Q18 30 32 28 Q46 30 46 46 Z" fill="#e8c65e"/>
    <rect x="12" y="44" width="40" height="7" rx="3" fill="#c49a34"/>
    <rect x="12" y="44" width="40" height="3" rx="1.5" fill="#9a742a"/>
    <path d="M14 24 Q32 12 50 24 L50 30 Q32 20 14 30 Z" fill="#a03a2a"/>
    <path d="M14 24 Q32 12 50 24" stroke="#7d2b1f" stroke-width="2" fill="none"/>
    <circle cx="32" cy="26" r="5" fill="#f2e3b8"/>
    <circle cx="32" cy="26" r="5" stroke="#9a742a" stroke-width="1.4" fill="none"/>
    <path d="M29 26 Q32 22.5 35 26" stroke="#8f6b22" stroke-width="1.2" fill="none" stroke-linecap="round"/>
    <path d="M22 40 L42 40" stroke="#a87f2c" stroke-width="2" stroke-dasharray="4 3"/>
  </g>
</svg>`;

/** 道缚裤：道士行走的绑腿裤——深靛裤体 + 麻绳三道绑扎。 */
const LEGWRAPS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <g>
    <path d="M20 10 L44 10 L46 34 L40 34 L40 52 L32 52 L31 36 L33 52 L25 52 L24 34 L18 34 Z" fill="#3d4a5c"/>
    <path d="M20 10 L44 10 L44.6 20 L19.4 20 Z" fill="#4d5c70"/>
    <path d="M18 32 L46 32" stroke="#2a3542" stroke-width="3"/>
    <path d="M22 24 L23 48" stroke="#8a6f4d" stroke-width="2.4" stroke-dasharray="5 4"/>
    <path d="M28 24 L28.6 50" stroke="#8a6f4d" stroke-width="2.4" stroke-dasharray="5 4"/>
    <path d="M35 24 L35.4 50" stroke="#8a6f4d" stroke-width="2.4" stroke-dasharray="5 4"/>
    <path d="M41 24 L41.8 48" stroke="#8a6f4d" stroke-width="2.4" stroke-dasharray="5 4"/>
    <rect x="17" y="7" width="30" height="5" rx="2" fill="#5d3a1e"/>
  </g>
</svg>`;

/** 云履：道士云头鞋——翘头履一双，鞋面绣云纹。 */
const CLOUD_SHOES_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <g>
    <path d="M8 44 Q8 36 18 36 L28 36 Q34 36 33 42 Q32 47 24 47 L10 47 Q8 47 8 44 Z" fill="#5d3a1e"/>
    <path d="M8 40 Q12 34 22 35 Q28 36 27 40" stroke="#7d5230" stroke-width="2" fill="none"/>
    <path d="M6 47 L30 47 L29 51 L9 51 Q6 51 6 47 Z" fill="#3d2814"/>
    <path d="M14 39 Q17 36.5 20 38" stroke="#d8b34a" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    <path d="M34 44 Q34 36 44 36 L54 36 Q60 36 59 42 Q58 47 50 47 L36 47 Q34 47 34 44 Z" fill="#5d3a1e"/>
    <path d="M34 40 Q38 34 48 35 Q54 36 53 40" stroke="#7d5230" stroke-width="2" fill="none"/>
    <path d="M32 47 L56 47 L55 51 L35 51 Q32 51 32 47 Z" fill="#3d2814"/>
    <path d="M40 39 Q43 36.5 46 38" stroke="#d8b34a" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  </g>
</svg>`;

async function renderIcon(svg, outName) {
  const out = await sharp(Buffer.from(svg))
    .png()
    .toFile(path.join(OUT_DIR, outName));
  console.log(`[gear] ${outName}: ${out.width}x${out.height}`);
}

await renderIcon(CROWN_SVG, 'equipment-taiping-crown.png');
await renderIcon(LEGWRAPS_SVG, 'equipment-dao-legwraps.png');
await renderIcon(CLOUD_SHOES_SVG, 'equipment-cloud-shoes.png');
console.log('大贤良师装备图标生成完成');
