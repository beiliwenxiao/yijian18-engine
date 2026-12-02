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
 * S02 张角开场赠礼药瓶图标（2026-12-01 用户裁定：苏醒开场赠红瓶×10 + 蓝瓶×10）：
 * 手写 SVG → sharp 光栅化 → example/sanguo_zhangjiao/assets/images/s02/。
 * 红瓶（consumable.red_potion，回复生命）与蓝瓶（consumable.blue_potion，回复法力），
 * UI 图标居中 pivot（{x:0.5,y:0.5}），32×32。
 *
 * 用法：node scripts/gen-s02-potions.mjs
 */

import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'example', 'sanguo_zhangjiao', 'assets', 'images', 's02');

fs.mkdirSync(OUT_DIR, { recursive: true });

/** 药瓶通用造型：圆肚玻璃瓶 + 软木塞 + 瓶口缠绳（太平道草药风），液体颜色参数化。 */
function potionSvg({ liquid, liquidDark, liquidLight, glass, cork, wax }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <g>
    <rect x="13.5" y="3" width="5" height="4.5" rx="1" fill="${cork}"/>
    <rect x="13.5" y="3" width="5" height="1.6" rx="0.8" fill="#a87848" opacity="0.7"/>
    <rect x="12.8" y="7" width="6.4" height="2.2" rx="1" fill="${wax}"/>
    <path d="M12.5 9 L12.5 12 Q6 15.5 6 21.5 Q6 28 16 28 Q26 28 26 21.5 Q26 15.5 19.5 12 L19.5 9 Z"
          fill="${glass}" stroke="#2b3540" stroke-width="1.4"/>
    <path d="M8.2 17 Q12 15 16 17 Q20 19 23.8 17 Q25 19 25 21.5 Q25 26.6 16 26.6 Q7 26.6 7 21.5 Q7 19 8.2 17 Z"
          fill="${liquid}"/>
    <path d="M8.6 17.4 Q12 15.8 15 17.2 Q11 17.6 9.4 19 Z" fill="${liquidLight}" opacity="0.9"/>
    <ellipse cx="12" cy="22.5" rx="2.4" ry="1.5" fill="${liquidLight}" opacity="0.65"/>
    <path d="M21.5 13.5 Q23.5 16 23.6 19" stroke="#ffffff" stroke-width="1.2"
          fill="none" stroke-linecap="round" opacity="0.55"/>
    <ellipse cx="16" cy="26.2" rx="7" ry="1.6" fill="#1c232b" opacity="0.35"/>
  </g>
</svg>`;
}

const RED_POTION_SVG = potionSvg({
  liquid: '#c4392b', liquidDark: '#8f1f16', liquidLight: '#ff8a70',
  glass: 'rgba(210,228,235,0.42)', cork: '#9a6a3a', wax: '#7a4f28'
});
const BLUE_POTION_SVG = potionSvg({
  liquid: '#2e5fb8', liquidDark: '#1c3d80', liquidLight: '#7fb3ff',
  glass: 'rgba(210,228,235,0.42)', cork: '#9a6a3a', wax: '#7a4f28'
});

async function renderIcon(svg, outName) {
  const out = await sharp(Buffer.from(svg))
    .png()
    .toFile(path.join(OUT_DIR, outName));
  console.log(`[potion] ${outName}: ${out.width}x${out.height}`);
}

await renderIcon(RED_POTION_SVG, 'red-potion.png');
await renderIcon(BLUE_POTION_SVG, 'blue-potion.png');
console.log('S02 药瓶图标生成完成');
