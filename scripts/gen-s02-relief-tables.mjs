/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * S02 施粥/发剑桌子素材生成（用户 2026-11-27 裁定：发放改在两张桌子后进行）：
 * - 粥桌：木桌 + 装满粥的大陶盆（带勺）+ 两只空碗；
 * - 铜钱桌：木桌 + 铜钱剑堆（红绳捆扎）+ 半打开的宝箱露出铜钱。
 * 手写 SVG → sharp 光栅化 → example/sanguo_zhangjiao/assets/images/s02/*.png。
 *
 * 用法：node scripts/gen-s02-relief-tables.mjs
 */

import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'example', 'sanguo_zhangjiao', 'assets', 'images', 's02');

fs.mkdirSync(OUT_DIR, { recursive: true });

/** 木桌（两桌共用的底座）：桌面板 + 前沿 + 四腿。 */
const TABLE_ART = `
  <g>
    <rect x="34" y="60" width="152" height="14" rx="4" fill="#9a6a3a"/>
    <rect x="34" y="60" width="152" height="5" rx="2.5" fill="#b07d45"/>
    <rect x="34" y="72" width="152" height="6" rx="2" fill="#7a4f28"/>
    <rect x="46" y="78" width="10" height="42" rx="3" fill="#6d4426"/>
    <rect x="164" y="78" width="10" height="42" rx="3" fill="#6d4426"/>
    <rect x="86" y="78" width="8" height="36" rx="3" fill="#5f3b20"/>
    <rect x="126" y="78" width="8" height="36" rx="3" fill="#5f3b20"/>
  </g>`;

/** 粥桌：满粥大陶盆（带长勺）+ 两只空碗 + 几缕热气。 */
const PORRIDGE_TABLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="132" viewBox="0 0 220 132">
  ${TABLE_ART}
  <g>
    <ellipse cx="86" cy="56" rx="30" ry="11" fill="#8a5f34"/>
    <path d="M56 56 Q58 84 86 86 Q114 84 116 56 Z" fill="#7a4f28"/>
    <ellipse cx="86" cy="55" rx="24" ry="8" fill="#5d3a1e"/>
    <ellipse cx="86" cy="54" rx="21" ry="6.5" fill="#e3d6ba"/>
    <path d="M70 53 Q80 50 90 53 Q98 55 102 53" stroke="#cfc0a0" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    <path d="M64 34 Q60 26 66 20" stroke="#f5efdf" stroke-width="3" fill="none" stroke-linecap="round" opacity="0.5"/>
    <path d="M92 32 Q96 24 90 17" stroke="#f5efdf" stroke-width="3" fill="none" stroke-linecap="round" opacity="0.4"/>
    <line x1="106" y1="30" x2="132" y2="56" stroke="#6d4426" stroke-width="4" stroke-linecap="round"/>
    <circle cx="103" cy="27" r="7" fill="#9aa3a8"/>
    <circle cx="103" cy="27" r="4.5" fill="#7d868c"/>
    <g>
      <path d="M148 58 L172 58 L168 74 L152 74 Z" fill="#b98a52"/>
      <ellipse cx="160" cy="58" rx="12" ry="4.5" fill="#8a5f34"/>
      <ellipse cx="160" cy="58" rx="8" ry="3" fill="#5d3a1e"/>
    </g>
    <g>
      <path d="M180 62 L202 62 L198 76 L184 76 Z" fill="#a87b45"/>
      <ellipse cx="191" cy="62" rx="11" ry="4" fill="#8a5f34"/>
      <ellipse cx="191" cy="62" rx="7" ry="2.6" fill="#4a2e18"/>
    </g>
  </g>
</svg>`;

/** 铜钱桌：铜钱剑堆（红绳捆扎的铜钱长串）+ 半开宝箱露出铜钱。 */
const COIN_TABLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="132" viewBox="0 0 220 132">
  ${TABLE_ART}
  <g>
    <g transform="rotate(-24 78 50)">
      <rect x="70" y="30" width="13" height="40" rx="4" fill="#d4a843"/>
      <rect x="70" y="36" width="13" height="2.4" fill="#a87f2c"/>
      <rect x="70" y="43" width="13" height="2.4" fill="#a87f2c"/>
      <rect x="70" y="50" width="13" height="2.4" fill="#a87f2c"/>
      <rect x="70" y="57" width="13" height="2.4" fill="#a87f2c"/>
      <rect x="68" y="60" width="17" height="7" rx="3" fill="#8a5f34"/>
      <rect x="69" y="26" width="15" height="5" rx="2.5" fill="#a03a2a"/>
    </g>
    <g transform="rotate(-10 100 52)">
      <rect x="93" y="34" width="13" height="36" rx="4" fill="#c99a3c"/>
      <rect x="93" y="40" width="13" height="2.4" fill="#9a742a"/>
      <rect x="93" y="47" width="13" height="2.4" fill="#9a742a"/>
      <rect x="93" y="54" width="13" height="2.4" fill="#9a742a"/>
      <rect x="91" y="58" width="17" height="7" rx="3" fill="#7a4f28"/>
      <rect x="92" y="30" width="15" height="5" rx="2.5" fill="#8f3225"/>
    </g>
    <g transform="rotate(-38 60 56)">
      <rect x="54" y="42" width="12" height="28" rx="4" fill="#caa047"/>
      <rect x="54" y="48" width="12" height="2.2" fill="#9a742a"/>
      <rect x="54" y="55" width="12" height="2.2" fill="#9a742a"/>
      <rect x="52" y="58" width="16" height="6" rx="3" fill="#7a4f28"/>
    </g>
    <g>
      <path d="M150 44 L196 44 L192 46 L154 46 Z" fill="#3a2412"/>
      <g transform="rotate(-38 154 44)">
        <rect x="148" y="20" width="50" height="24" rx="5" fill="#6d4426"/>
        <rect x="148" y="20" width="50" height="7" rx="3" fill="#7d5230"/>
        <rect x="148" y="30" width="50" height="4" fill="#8a6b2f"/>
      </g>
      <rect x="148" y="44" width="50" height="30" rx="4" fill="#5d3a1e"/>
      <rect x="148" y="44" width="50" height="6" fill="#4a2e18"/>
      <rect x="168" y="44" width="9" height="30" fill="#8a6b2f"/>
      <ellipse cx="173" cy="46" rx="20" ry="6" fill="#2a1a0e"/>
      <g fill="#e0b54e">
        <circle cx="162" cy="44" r="6"/>
        <circle cx="174" cy="42" r="6.5"/>
        <circle cx="186" cy="44" r="6"/>
        <circle cx="167" cy="49" r="5"/>
        <circle cx="180" cy="48" r="5"/>
      </g>
      <g fill="#b8912f">
        <circle cx="162" cy="44" r="3" opacity="0.9"/>
        <circle cx="174" cy="42" r="3.2" opacity="0.9"/>
        <circle cx="186" cy="44" r="3" opacity="0.9"/>
      </g>
      <circle cx="146" cy="76" r="6" fill="#e0b54e"/>
      <circle cx="146" cy="76" r="3" fill="#b8912f"/>
      <circle cx="204" cy="72" r="5.5" fill="#e0b54e"/>
      <circle cx="204" cy="72" r="2.8" fill="#b8912f"/>
    </g>
  </g>
</svg>`;

async function renderTable(svg, outName) {
    const out = await sharp(Buffer.from(svg))
        .resize({ height: 100 })
        .png()
        .toFile(path.join(OUT_DIR, outName));
    console.log(`[table] ${outName}: ${out.width}x${out.height}`);
}

await renderTable(PORRIDGE_TABLE_SVG, 'porridge-table.png');
await renderTable(COIN_TABLE_SVG, 'coin-table.png');
console.log('S02 施粥/发剑桌子素材生成完成');
