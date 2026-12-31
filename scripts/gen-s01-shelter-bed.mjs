/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-31
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

// 生成 S01 庇护所内景「纯床+被盖（无睡觉的人）」与「睡觉时被盖覆盖层（透明底）」两张配套图，
// 并幂等登记到 assets.json。两张图共用同一 338×168 画布与几何坐标，场景中以同一 (x,y,width,height)
// 绘制即可像素级对齐：常态显示床+被盖；玩家睡觉时躺在床垫上并在其上叠放被盖覆盖层。
//   node scripts/gen-s01-shelter-bed.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const OUT_DIR = 'example/sanguo_zhangjiao/assets/images/s01';
const MANIFEST = 'example/sanguo_zhangjiao/assets/manifests/assets.json';
const W = 338;
const H = 168;

const OUTLINE = '#3a2818';
const WOOD_DARK = '#4f3722';
const WOOD_MID = '#6b4b2f';
const WOOD_LIGHT = '#85603e';
const QUILT_FILL = '#d8b06a';
const QUILT_CUFF = '#ecd08e';
const QUILT_FOLD = '#b78d48';
const PILLOW_FILL = '#f3ecda';

// 枕头区域（场景 169×84 坐标 = SVG / 2）：x≈19..43, y≈27..50（中心约 x=28）
// 被盖区域：SVG x≈86..312（场景 x≈43..156），睡觉玩家头在左侧枕头上露出、躯干与双腿被被盖盖住。
const QUILT_BODY = 'M 88 58 C 140 46, 240 48, 306 56 L 312 118 C 250 130, 150 128, 88 120 Z';
const QUILT_CUFF_PATH = 'M 90 58 C 140 46, 240 48, 306 56 L 305 72 C 240 64, 140 62, 90 74 Z';
// 覆盖层顶边略抬高（隆起盖过躺卧角色身体，不漏肩背），其余与床面被盖同形
const OVERLAY_BODY = 'M 86 50 C 138 30, 238 32, 306 48 L 312 118 C 250 130, 150 128, 86 120 Z';
const OVERLAY_CUFF_PATH = 'M 88 50 C 138 30, 238 32, 306 48 L 305 65 C 238 50, 138 48, 88 66 Z';

const quiltDetails = (body, cuff) => `
  <path d="${body}" fill="${QUILT_FILL}" stroke="${OUTLINE}" stroke-width="4" stroke-linejoin="round"/>
  <path d="M 124 64 C 122 84, 124 102, 128 120" fill="none" stroke="${QUILT_FOLD}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 176 60 C 174 82, 176 102, 180 122" fill="none" stroke="${QUILT_FOLD}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 232 60 C 230 82, 232 102, 236 122" fill="none" stroke="${QUILT_FOLD}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 282 62 C 280 84, 282 102, 286 120" fill="none" stroke="${QUILT_FOLD}" stroke-width="3" stroke-linecap="round"/>
  <path d="${cuff}" fill="${QUILT_CUFF}" stroke="${OUTLINE}" stroke-width="3.5" stroke-linejoin="round"/>
`;

const backFrameSvg = `
  <!-- 后侧床柱（后左、后右） -->
  <rect x="14" y="40" width="16" height="116" rx="4" fill="${WOOD_DARK}" stroke="${OUTLINE}" stroke-width="4"/>
  <circle cx="22" cy="40" r="11" fill="${WOOD_MID}" stroke="${OUTLINE}" stroke-width="4"/>
  <rect x="302" y="48" width="16" height="112" rx="4" fill="${WOOD_DARK}" stroke="${OUTLINE}" stroke-width="4"/>
  <circle cx="310" cy="48" r="10" fill="${WOOD_MID}" stroke="${OUTLINE}" stroke-width="4"/>
  <!-- 床板与床垫 -->
  <path d="M 22 88 L 314 94 L 320 136 L 26 132 Z" fill="${WOOD_MID}" stroke="${OUTLINE}" stroke-width="4" stroke-linejoin="round"/>
  <path d="M 34 72 L 304 78 L 310 120 L 36 116 Z" fill="#e6dac0" stroke="#5a4630" stroke-width="3" stroke-linejoin="round"/>
  <!-- 枕头（无任何人头/头发/身体） -->
  <path d="M 38 62 C 40 54, 76 54, 84 60 C 88 70, 88 88, 82 96 C 70 100, 46 100, 38 94 C 34 84, 34 70, 38 62 Z"
        fill="${PILLOW_FILL}" stroke="#6b563b" stroke-width="3"/>
  <path d="M 44 68 C 54 64, 68 64, 78 68" fill="none" stroke="#d9ccb2" stroke-width="3" stroke-linecap="round"/>
`;

const frontRailSvg = `
  <!-- 前侧床沿与床腿（盖在被盖前下缘之前形成收边） -->
  <path d="M 24 122 L 320 128 L 320 142 L 24 136 Z" fill="${WOOD_LIGHT}" stroke="${OUTLINE}" stroke-width="4" stroke-linejoin="round"/>
  <rect x="24" y="56" width="18" height="104" rx="4" fill="${WOOD_MID}" stroke="${OUTLINE}" stroke-width="4"/>
  <circle cx="33" cy="56" r="12" fill="${WOOD_LIGHT}" stroke="${OUTLINE}" stroke-width="4"/>
  <rect x="310" y="64" width="18" height="100" rx="4" fill="${WOOD_MID}" stroke="${OUTLINE}" stroke-width="4"/>
  <circle cx="319" cy="64" r="11" fill="${WOOD_LIGHT}" stroke="${OUTLINE}" stroke-width="4"/>
`;

const baseSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backFrameSvg}
  ${quiltDetails(QUILT_BODY, QUILT_CUFF_PATH)}
  ${frontRailSvg}
</svg>`;

const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${quiltDetails(OVERLAY_BODY, OVERLAY_CUFF_PATH)}
</svg>`;

const targets = [
  {
    assetId: 's01.prop.bedWithBlanket',
    name: '草铺木床（床与被盖）',
    file: 'bed-with-blanket.png',
    svg: baseSvg
  },
  {
    assetId: 's01.prop.bedBlanketCover',
    name: '被窝覆盖层（睡觉时盖身）',
    file: 'bed-blanket-cover.png',
    svg: overlaySvg
  }
];

for (const item of targets) {
  await sharp(Buffer.from(item.svg)).png().toFile(`${OUT_DIR}/${item.file}`);
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
for (const item of targets) {
  const entry = {
    assetId: item.assetId,
    imageId: item.assetId,
    category: 'story-prop',
    usage: ['S01-C01', 'sleep', 'bed'],
    sourceFile: `assets/images/s01/${item.file}`,
    runtime2D: { path: `assets/images/s01/${item.file}`, mode: 'image' },
    runtime3D: { mode: 'billboard', sourceAssetId: item.assetId },
    pivot: { x: 0, y: 0 },
    bounds: { width: W, height: H },
    grid: { columns: 1, rows: 1, cellWidth: W, cellHeight: H },
    animations: [],
    targetPhase: 'P1',
    status: 'final',
    revision: 1
  };
  const idx = manifest.assets.findIndex(a => a.assetId === item.assetId || a.imageId === item.assetId);
  if (idx >= 0) manifest.assets[idx] = entry;
  else manifest.assets.push(entry);
}
fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log('Generated and registered:', targets.map(t => t.assetId).join(', '));
