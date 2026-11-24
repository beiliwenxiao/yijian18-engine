/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-24
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

// 程序化生成张角骨骼资产（NPC 骨骼统一到 skeleton.player 模式 · 第一个 NPC）：
//   骨骼（bones）与剪辑（clips）逐字节复用 skeleton.player——零动画差异；
//   槽位结构沿用 player.json（含三态头/发、directionOffsets、镜像语义），
//   仅附件美术替换为张角专属部件（黄巾 + 灰须 + 赭黄道袍 + 九节杖）。
//   腿/脚/颈复用 player.humanoid 通用部件；玩家专属武器/防具槽位删除，
//   九节杖改挂「talismanStaff」装饰槽（不含 weapon- 命名 → 映射器不接管，常驻手持）。
// 纯 node（zlib 内置），可重复执行：node scripts/gen-zhangjiao-skeleton.mjs
// 产出：16 张部件 PNG + assets/skeletons/zhangjiao.json + manifest 幂等登记
//       + Temp/zhangjiao-preview.png（三朝向 idle 合成目检图）。
import { deflateSync, inflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';

const ROOT = 'example/sanguo_zhangjiao';
const IMG_ROOT = `${ROOT}/assets/images/zhangjiao/parts`;
const SKELETON_SRC = `${ROOT}/assets/skeletons/player.json`;
const SKELETON_OUT = `${ROOT}/assets/skeletons/zhangjiao.json`;
const MANIFEST = `${ROOT}/assets/manifests/assets.json`;
const PREVIEW_OUT = 'Temp/zhangjiao-preview.png';
const SKELETON_ID = 'skeleton.zhangjiao';

/* ---------------- PNG 编码 ---------------- */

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

function encodePNG(width, height, pixels) {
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

/** 解码 PNG（RGBA/RGB 非交错），用于预览合成时读取部件图。 */
function decodePNG(path) {
  const buf = readFileSync(path);
  let pos = 8;
  let width = 0, height = 0;
  const idat = [];
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    if (type === 'IHDR') {
      width = buf.readUInt32BE(pos + 8);
      height = buf.readUInt32BE(pos + 12);
      if (buf[pos + 8 + 8] !== 8) throw new Error(`unsupported bit depth: ${path}`);
      if (buf[pos + 8 + 9] !== 6) throw new Error(`not RGBA: ${path}`);
      if (buf[pos + 8 + 12] !== 0) throw new Error(`interlaced PNG unsupported: ${path}`);
    }
    if (type === 'IDAT') idat.push(buf.subarray(pos + 8, pos + 8 + len));
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4 + 1;
  const pixels = Buffer.alloc(width * height * 4);
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  };
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * stride];
    for (let x = 0; x < width * 4; x += 1) {
      const i = y * stride + 1 + x;
      const left = x >= 4 ? pixels[y * width * 4 + x - 4] : 0;
      const up = y > 0 ? pixels[(y - 1) * width * 4 + x] : 0;
      const ul = (y > 0 && x >= 4) ? pixels[(y - 1) * width * 4 + x - 4] : 0;
      let v = raw[i];
      if (filter === 1) v += left;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (left + up) >> 1;
      else if (filter === 4) v += paeth(left, up, ul);
      pixels[y * width * 4 + x] = v & 0xff;
    }
  }
  return { width, height, pixels };
}

/* ---------------- 画布与绘制原语 ---------------- */

function newPixels(w, h) { return Buffer.alloc(w * h * 4); }

const rgb = hex => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16)
];

function put(pixels, w, h, x, y, color, alpha = 255) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const [r, g, b] = typeof color === 'string' ? rgb(color) : color;
  const o = (y * w + x) * 4;
  const a = pixels[o + 3];
  if (a === 0 || alpha === 255) {
    pixels[o] = r; pixels[o + 1] = g; pixels[o + 2] = b; pixels[o + 3] = alpha;
  } else {
    // 简单 alpha 叠加（描边过渡更柔和）
    const t = alpha / 255;
    pixels[o] = Math.round(r * t + pixels[o] * (1 - t));
    pixels[o + 1] = Math.round(g * t + pixels[o + 1] * (1 - t));
    pixels[o + 2] = Math.round(b * t + pixels[o + 2] * (1 - t));
    pixels[o + 3] = Math.max(a, alpha);
  }
}

function fillEllipse(pixels, w, h, cx, cy, rx, ry, fill, outline) {
  if (outline) {
    for (let y = Math.floor(cy - ry) - 1; y <= Math.ceil(cy + ry) + 1; y += 1) {
      for (let x = Math.floor(cx - rx) - 1; x <= Math.ceil(cx + rx) + 1; x += 1) {
        const nx = (x + 0.5 - cx) / (rx + 0.5);
        const ny = (y + 0.5 - cy) / (ry + 0.5);
        const inOuter = nx * nx + ny * ny <= 1;
        const irx = Math.max(0.5, rx - 1.2), iry = Math.max(0.5, ry - 1.2);
        const inInner = (x + 0.5 - cx) / irx * ((x + 0.5 - cx) / irx) + (y + 0.5 - cy) / iry * ((y + 0.5 - cy) / iry) <= 1;
        if (inOuter && !inInner) put(pixels, w, h, x, y, outline);
      }
    }
  }
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
      const nx = (x + 0.5 - cx) / rx;
      const ny = (y + 0.5 - cy) / ry;
      if (nx * nx + ny * ny <= 1) put(pixels, w, h, x, y, fill);
    }
  }
}

function fillRect(pixels, w, h, x0, y0, x1, y1, fill, outline) {
  if (outline) {
    for (let y = y0 - 1; y <= y1 + 1; y += 1) {
      for (let x = x0 - 1; x <= x1 + 1; x += 1) {
        if (x < x0 || x > x1 || y < y0 || y > y1) put(pixels, w, h, x, y, outline);
      }
    }
  }
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) put(pixels, w, h, x, y, fill);
  }
}

/** 梯形（上宽 topW → 下宽 bottomW，均指全宽）：道袍身形。 */
function fillTrapezoid(pixels, w, h, cx, yTop, yBottom, topW, bottomW, fill, outline) {
  const halfT = topW / 2, halfB = bottomW / 2;
  for (let y = yTop; y <= yBottom; y += 1) {
    const t = (y - yTop) / Math.max(1, yBottom - yTop);
    const half = Math.round(halfT + (halfB - halfT) * t);
    for (let x = Math.round(cx - half); x <= Math.round(cx + half); x += 1) put(pixels, w, h, x, y, fill);
  }
  if (outline) {
    for (let y = yTop; y <= yBottom; y += 1) {
      const t = (y - yTop) / Math.max(1, yBottom - yTop);
      const half = Math.round(halfT + (halfB - halfT) * t);
      put(pixels, w, h, cx - half - 1, y, outline);
      put(pixels, w, h, cx + half + 1, y, outline);
    }
    for (let x = Math.round(cx - halfB - 1); x <= Math.round(cx + halfB + 1); x += 1) put(pixels, w, h, x, yBottom + 1, outline);
  }
}

/** 粗斜线段（杖身/衣纹）：p0→p1，宽度 lineWidth。 */
function strokeLine(pixels, w, h, x0, y0, x1, y1, lineWidth, fill) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
  const half = lineWidth / 2;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const px = x0 + (x1 - x0) * t;
    const py = y0 + (y1 - y0) * t;
    for (let dy = -half; dy <= half; dy += 0.5) {
      for (let dx = -half; dx <= half; dx += 0.5) {
        if (dx * dx + dy * dy <= half * half) put(pixels, w, h, px + dx, py + dy, fill);
      }
    }
  }
}

/* ---------------- 配色（黄巾 / 灰须 / 赭黄道袍 / 九节杖） ---------------- */

const OUT = '#26201a';     // 深描边
const SKIN = '#d8a878';    // 肤色（与 player.humanoid 一致）
const GRAY = '#9a8a76';    // 灰褐须发
const YEL = '#d9b34a';     // 黄巾主色
const YEL_D = '#b8942e';   // 黄巾暗部
const ROBE = '#6e5f38';    // 道袍主色（赭黄）
const ROBE_D = '#57492a';  // 道袍暗部
const TRIM = '#d4b05a';    // 领缘/袖口黄边
const BELT = '#3e3626';    // 腰带深色
const WOOD = '#6e4f2e';    // 杖身木色
const RING = '#c9c2ae';    // 九节铜环
const ORNA = '#e8c766';    // 杖首 ornament

/* ---------------- 部件绘制（画布尺寸与内容区域对齐 player 对应部件） ---------------- */

/** 头·正面（256×256，内容 ≈ [100,100]-[159,159]）：脸 + 灰须，黄巾画在 hair 槽。 */
function drawHeadFront(pixels, W) {
  const H = 256;
  fillEllipse(pixels, W, H, 130, 128, 24, 27, SKIN, OUT);          // 脸
  fillEllipse(pixels, W, H, 106, 126, 4, 6, SKIN, OUT);            // 左耳
  fillEllipse(pixels, W, H, 154, 126, 4, 6, SKIN, OUT);            // 右耳
  fillRect(pixels, W, H, 117, 119, 123, 120, GRAY);                // 眉
  fillRect(pixels, W, H, 137, 119, 143, 120, GRAY);
  fillRect(pixels, W, H, 119, 124, 121, 127, OUT);                 // 眼
  fillRect(pixels, W, H, 139, 124, 141, 127, OUT);
  fillEllipse(pixels, W, H, 130, 150, 19, 10, GRAY, OUT);          // 长须（下颌）
  fillRect(pixels, W, H, 121, 138, 139, 139, OUT);                 // 唇线（须上缘）
  fillEllipse(pixels, W, H, 130, 158, 10, 4, GRAY, OUT);           // 须尖
}

/** 头·侧面（256×256，内容 ≈ [100,100]-[151,159]，基准朝左）：侧脸 + 须。 */
function drawHeadSide(pixels, W) {
  const H = 256;
  fillEllipse(pixels, W, H, 127, 128, 22, 27, SKIN, OUT);          // 头
  fillRect(pixels, W, H, 100, 122, 108, 130, SKIN);                // 鼻（左缘凸出）
  put(pixels, W, H, 99, 124, rgb(OUT)); put(pixels, W, H, 99, 125, rgb(OUT)); put(pixels, W, H, 99, 126, rgb(OUT));
  fillRect(pixels, W, H, 109, 120, 119, 121, GRAY);                // 眉
  fillRect(pixels, W, H, 111, 124, 113, 127, OUT);                 // 眼
  fillEllipse(pixels, W, H, 139, 128, 4, 6, SKIN, OUT);            // 耳
  fillEllipse(pixels, W, H, 120, 150, 15, 10, GRAY, OUT);          // 颌须（偏左）
  fillRect(pixels, W, H, 103, 143, 120, 144, OUT);                 // 须上缘
}

/** 头·背面（256×256，内容 ≈ [100,100]-[159,159]）：后脑 + 灰发缘。 */
function drawHeadBack(pixels, W) {
  const H = 256;
  fillEllipse(pixels, W, H, 130, 128, 24, 27, SKIN, OUT);
  fillEllipse(pixels, W, H, 130, 146, 22, 11, GRAY);               // 后脑灰发
  fillRect(pixels, W, H, 110, 140, 149, 141, OUT);                 // 发缘线
}

/** 发·正面（256×256，内容 ≈ [96,96]-[159,167]）：黄巾裹头 + 顶髻 + 两侧巾尾。 */
function drawHairFront(pixels, W) {
  const H = 256;
  fillEllipse(pixels, W, H, 130, 101, 11, 8, YEL, OUT);            // 顶髻
  fillRect(pixels, W, H, 105, 107, 155, 124, YEL, OUT);            // 巾带
  fillRect(pixels, W, H, 118, 107, 120, 124, YEL_D);               // 巾褶
  fillRect(pixels, W, H, 140, 107, 142, 124, YEL_D);
  fillRect(pixels, W, H, 105, 108, 155, 109, ORNA);                // 巾上缘亮线
  fillRect(pixels, W, H, 103, 124, 110, 142, YEL_D, OUT);          // 左巾尾
  fillRect(pixels, W, H, 150, 124, 157, 142, YEL_D, OUT);          // 右巾尾
}

/** 发·侧面（256×256，内容 ≈ [96,96]-[167,191]）：侧裹巾 + 脑后垂巾。 */
function drawHairSide(pixels, W) {
  const H = 256;
  fillRect(pixels, W, H, 106, 104, 150, 122, YEL, OUT);            // 巾带（侧）
  fillEllipse(pixels, W, H, 140, 99, 9, 7, YEL, OUT);              // 髻（偏后）
  fillRect(pixels, W, H, 106, 106, 150, 108, ORNA);
  fillRect(pixels, W, H, 142, 122, 154, 186, YEL_D, OUT);          // 脑后垂巾
  fillRect(pixels, W, H, 143, 180, 153, 186, OUT);                 // 巾尾描边
}

/** 发·背面（256×256，内容 ≈ [96,92]-[163,179]）：黄巾后裹 + 髻。 */
function drawHairBack(pixels, W) {
  const H = 256;
  fillEllipse(pixels, W, H, 130, 94, 10, 8, YEL, OUT);             // 髻
  fillEllipse(pixels, W, H, 130, 116, 27, 21, YEL, OUT);           // 巾罩
  fillRect(pixels, W, H, 104, 124, 156, 126, YEL_D);               // 巾缘褶
  fillRect(pixels, W, H, 103, 127, 157, 128, OUT);                 // 下缘描边
  fillRect(pixels, W, H, 122, 130, 138, 148, YEL_D, OUT);          // 垂巾角
}

/** 躯干·正面（128×128，内容 ≈ [16,28]-[115,111]）：赭黄道袍 + 交领。 */
function drawTorsoFront(pixels, W) {
  const H = 128;
  fillTrapezoid(pixels, W, H, 64, 34, 110, 62, 82, ROBE, OUT);     // 袍身（微展宽）
  strokeLine(pixels, W, H, 45, 34, 66, 60, 3.4, TRIM);             // 交领右衽
  strokeLine(pixels, W, H, 83, 34, 66, 60, 3.4, TRIM);
  strokeLine(pixels, W, H, 45, 34, 66, 60, 1.2, OUT);
  strokeLine(pixels, W, H, 83, 34, 66, 60, 1.2, OUT);
  strokeLine(pixels, W, H, 66, 60, 66, 108, 1.2, OUT);             // 中缝
  fillRect(pixels, W, H, 30, 108, 98, 110, ROBE_D);                // 下缘暗部
}

/** 躯干·侧面（104×80，内容 ≈ [28,4]-[75,79]）：道袍侧身。 */
function drawTorsoSide(pixels, W) {
  const H = 80;
  fillTrapezoid(pixels, W, H, 53, 8, 78, 34, 44, ROBE, OUT);
  strokeLine(pixels, W, H, 41, 10, 56, 30, 3, TRIM);               // 侧领斜线
  strokeLine(pixels, W, H, 41, 10, 56, 30, 1, OUT);
  fillRect(pixels, W, H, 34, 74, 72, 77, ROBE_D);
}

/** 躯干·背面（104×80，内容 ≈ [28,4]-[75,79]）：道袍背面 + 横领。 */
function drawTorsoUp(pixels, W) {
  const H = 80;
  fillTrapezoid(pixels, W, H, 53, 8, 78, 34, 44, ROBE, OUT);
  fillRect(pixels, W, H, 38, 9, 68, 17, YEL_D, OUT);               // 横领带
  strokeLine(pixels, W, H, 53, 18, 53, 76, 1.2, OUT);              // 背缝
}

/** 腰裙·正面（128×128，内容 ≈ [40,40]-[91,87]）：腰带 + 袍裾。 */
function drawSkirtFront(pixels, W) {
  const H = 128;
  fillTrapezoid(pixels, W, H, 64, 44, 86, 46, 52, ROBE, OUT);
  fillRect(pixels, W, H, 40, 42, 88, 49, BELT, OUT);               // 腰带
  fillRect(pixels, W, H, 40, 43, 88, 44, TRIM);                    // 带上缘黄线
  fillRect(pixels, W, H, 62, 50, 66, 84, ROBE_D);                  // 中缝褶
}

/** 腰裙·侧面（56×48，内容 ≈ [8,0]-[51,47]）。 */
function drawSkirtSide(pixels, W) {
  const H = 48;
  fillTrapezoid(pixels, W, H, 30, 8, 45, 30, 40, ROBE, OUT);
  fillRect(pixels, W, H, 9, 0, 51, 6, BELT, OUT);
}

/** 腰裙·背面（56×48，内容 ≈ [8,0]-[51,47]）。 */
function drawSkirtUp(pixels, W) {
  const H = 48;
  fillTrapezoid(pixels, W, H, 30, 8, 45, 30, 40, ROBE, OUT);
  fillRect(pixels, W, H, 9, 0, 51, 6, BELT, OUT);
  strokeLine(pixels, W, H, 30, 7, 30, 44, 1.2, OUT);               // 背缝
}

/** 袍裾·背面（256×256，内容 ≈ [80,20]-[171,87]）：后摆暗色垂布。 */
function drawSkirtBack(pixels, W) {
  const H = 256;
  fillTrapezoid(pixels, W, H, 125, 26, 84, 54, 88, ROBE_D, OUT);
  fillRect(pixels, W, H, 86, 80, 164, 82, OUT);                    // 下缘描边
  strokeLine(pixels, W, H, 105, 32, 100, 78, 1.4, OUT);            // 褶线
  strokeLine(pixels, W, H, 145, 32, 150, 78, 1.4, OUT);
}

/** 臂·上臂（28×68 满幅，内容顶=骨点）：道袍大袖 + 黄口。 */
function drawUpperArm(pixels, W) {
  const H = 68;
  fillRect(pixels, W, H, 3, 0, 25, 56, ROBE, OUT);
  fillRect(pixels, W, H, 5, 2, 9, 54, ROBE_D);                     // 内侧暗部
  fillRect(pixels, W, H, 2, 56, 26, 67, TRIM, OUT);                // 袖口黄边
}

/** 臂·前臂（28×56，内容 ≈ [4,0]-[27,55]）：袖筒 + 宽袖口。 */
function drawForearm(pixels, W) {
  const H = 56;
  fillRect(pixels, W, H, 5, 0, 26, 42, ROBE, OUT);
  fillRect(pixels, W, H, 7, 2, 11, 40, ROBE_D);
  fillRect(pixels, W, H, 4, 43, 27, 55, TRIM, OUT);                // 大袖口
}

/** 腿·大腿（256×256，内容 ≈ [112,64]-[143,191]，32×128 竖条，内容顶=骨点）：深色裤腿。 */
function drawThigh(pixels, W) {
  const H = 256;
  fillRect(pixels, W, H, 112, 64, 143, 191, '#4a4238', OUT);
  fillRect(pixels, W, H, 116, 66, 122, 189, '#3a342c');            // 内侧暗部
  fillRect(pixels, W, H, 112, 186, 143, 191, '#57492a');           // 膝下袍裾阴影
}

/** 腿·小腿（32×108 满幅，内容顶=骨点）：深色裤筒 + 绑腿。 */
function drawShin(pixels, W) {
  const H = 108;
  fillRect(pixels, W, H, 4, 0, 27, 95, '#4a4238', OUT);
  fillRect(pixels, W, H, 8, 2, 14, 93, '#3a342c');
  fillRect(pixels, W, H, 4, 78, 27, 84, YEL_D, OUT);               // 绑腿黄带
  fillRect(pixels, W, H, 4, 96, 27, 107, '#2e2a22', OUT);           // 鞋口
}

/** 九节杖（256×256，内容 ≈ [64,32]-[228,236]，杖首朝左上）：斜持九节杖。 */
function drawStaff(pixels, W) {
  const H = 256;
  strokeLine(pixels, W, H, 208, 226, 104, 72, 9, WOOD);             // 杖身
  strokeLine(pixels, W, H, 208, 226, 104, 72, 2, OUT);
  strokeLine(pixels, W, H, 206, 224, 102, 70, 4, WOOD);             // 高光
  for (let i = 1; i <= 9; i += 1) {                                // 九节铜环
    const t = i / 10;
    const px = 208 + (104 - 208) * t;
    const py = 226 + (72 - 226) * t;
    strokeLine(pixels, W, H, px - 5, py + 3, px + 5, py - 3, 2.4, RING);
  }
  fillEllipse(pixels, W, H, 94, 58, 15, 12, ORNA, OUT);            // 杖首
  fillEllipse(pixels, W, H, 90, 54, 5, 4, YEL_D);                  // 首纹
  strokeLine(pixels, W, H, 96, 70, 96, 82, 3, OUT);                // 杖首短柄
}

/* ---------------- 部件清单（画布尺寸 + 内容区域对齐 player 对应部件） ---------------- */

const PARTS = [
  { file: 'head-front',  canvas: [256, 256], draw: drawHeadFront },
  { file: 'head-side',   canvas: [256, 256], draw: drawHeadSide },
  { file: 'head-back',   canvas: [256, 256], draw: drawHeadBack },
  { file: 'hair-front',  canvas: [256, 256], draw: drawHairFront },
  { file: 'hair-side',   canvas: [256, 256], draw: drawHairSide },
  { file: 'hair-back',   canvas: [256, 256], draw: drawHairBack },
  { file: 'torso',       canvas: [128, 128], draw: drawTorsoFront },
  { file: 'torso-side',  canvas: [104, 80],  draw: drawTorsoSide },
  { file: 'torso-up',    canvas: [104, 80],  draw: drawTorsoUp },
  { file: 'skirt-front', canvas: [128, 128], draw: drawSkirtFront },
  { file: 'skirt-side',  canvas: [56, 48],   draw: drawSkirtSide },
  { file: 'skirt-up',    canvas: [56, 48],   draw: drawSkirtUp },
  { file: 'skirt-back',  canvas: [256, 256], draw: drawSkirtBack },
  { file: 'upper-arm',   canvas: [28, 68],   draw: drawUpperArm },
  { file: 'forearm',     canvas: [28, 56],   draw: drawForearm },
  { file: 'thigh',       canvas: [256, 256], draw: drawThigh },
  { file: 'shin',        canvas: [32, 108],  draw: drawShin },
  { file: 'staff',       canvas: [256, 256], draw: drawStaff }
];

/* ---------------- 骨骼资产：bones/clips 逐字节复用 player，槽位美术替换 ---------------- */

/** 槽位处置表：clone=保留 player 槽位原样；repaint=附件指向张角部件；drop=删除。 */
const SLOT_PLAN = {
  shadow:           'clone',
  headFront:        { repaint: 'zhangjiao.parts.head-front' },
  headSide:         { repaint: 'zhangjiao.parts.head-side' },
  headBack:         { repaint: 'zhangjiao.parts.head-back' },
  hairFront:        { repaint: 'zhangjiao.parts.hair-front' },
  hairSide:         { repaint: 'zhangjiao.parts.hair-side' },
  hairBack:         { repaint: 'zhangjiao.parts.hair-back' },
  torsoSlot:        { repaint: 'zhangjiao.parts.torso', offsets: { side: 'zhangjiao.parts.torso-side', up: 'zhangjiao.parts.torso-up', SE: 'zhangjiao.parts.torso', SW: 'zhangjiao.parts.torso', NE: 'zhangjiao.parts.torso-up', NW: 'zhangjiao.parts.torso-up' } },
  skirtFront:       { repaint: 'zhangjiao.parts.skirt-front', offsets: { side: 'zhangjiao.parts.skirt-side', up: 'zhangjiao.parts.skirt-up', SE: 'zhangjiao.parts.skirt-front', SW: 'zhangjiao.parts.skirt-front', NE: 'zhangjiao.parts.skirt-up', NW: 'zhangjiao.parts.skirt-up' } },
  skirtBack:        { repaint: 'zhangjiao.parts.skirt-back' },
  armUR:            { repaint: 'zhangjiao.parts.upper-arm' },
  armUL:            { repaint: 'zhangjiao.parts.upper-arm' },
  armFR:            { repaint: 'zhangjiao.parts.forearm' },
  armFL:            { repaint: 'zhangjiao.parts.forearm' },
  legThighR:        { repaint: 'zhangjiao.parts.thigh' },
  legThighL:        { repaint: 'zhangjiao.parts.thigh' },
  legCalfL:         { repaint: 'zhangjiao.parts.shin' },
  'part-calf-r':    { repaint: 'zhangjiao.parts.shin' },
  neckSlot:         'clone',
  footR:            'clone',
  footL:            'clone',
  weaponStaff:      { staff: 'zhangjiao.parts.staff' },
  weaponSpear:      'drop',
  weaponAxe:        'drop',
  weaponBow:        'drop',
  weaponSkinningKnife: 'drop',
  weaponWolfFang:   'drop',
  spearBack:        'drop',
  axeBack:          'drop',
  armorTorso:       'drop',
  armorSkirt:       'drop',
  armorBootL:       'drop',
  armorBootR:       'drop',
  armorWristL:      'drop',
  armorWristR:      'drop',
  helmet:           'drop'
};

function buildZhangjiaoDoc(player) {
  const slots = [];
  for (const slot of player.slots) {
    const plan = SLOT_PLAN[slot.id];
    if (plan === undefined) throw new Error(`SLOT_PLAN 缺少槽位: ${slot.id}`);
    if (plan === 'drop') continue;
    if (plan === 'clone') { slots.push(JSON.parse(JSON.stringify(slot))); continue; }
    const att = JSON.parse(JSON.stringify(slot.attachment || {}));
    if (plan.staff) {
      // 九节杖：继承 player weaponStaff 的挂点变换，仅换 assetId；
      // 槽位名 talismanStaff 不含 weapon- → 映射器不接管，常驻手持。
      att.assetId = plan.staff;
      delete att.partId;
      slots.push({ id: 'talismanStaff', bone: slot.bone, z: slot.z, attachment: att });
      continue;
    }
    att.assetId = plan.repaint;
    delete att.partId;
    if (plan.offsets && att.directionOffsets) {
      for (const [key, assetId] of Object.entries(plan.offsets)) {
        if (att.directionOffsets[key]) att.directionOffsets[key].assetId = assetId;
      }
    }
    slots.push({ ...JSON.parse(JSON.stringify(slot)), attachment: att });
  }
  return {
    schemaVersion: 1,
    skeletonId: SKELETON_ID,
    meta: JSON.parse(JSON.stringify(player.meta)),
    defaultClip: player.defaultClip,
    bones: JSON.parse(JSON.stringify(player.bones)),
    slots,
    clips: JSON.parse(JSON.stringify(player.clips))
  };
}

/* ---------------- manifest 登记（幂等：按 assetId 去重） ---------------- */

function upsertManifest(entries) {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (!Array.isArray(manifest.assets)) throw new Error('manifest.assets 缺失');
  const byId = new Map(manifest.assets.map(asset => [asset.assetId, asset]));
  for (const entry of entries) byId.set(entry.assetId, entry);
  manifest.assets = [...byId.values()];
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  return entries.length;
}

/* ---------------- 预览合成（与 SkeletonRenderer._attachmentAnchor 同款数学） ---------------- */

const DEG2RAD = Math.PI / 180;

function computeWorldPose(bones, overrides) {
  const byId = new Map(bones.map(b => [b.id, b]));
  const world = new Map();
  const resolve = boneId => {
    if (world.has(boneId)) return world.get(boneId);
    const bone = byId.get(boneId);
    const ov = overrides?.get(boneId) || {};
    const localRot = (ov.rot ?? bone.rot ?? 0) * DEG2RAD;
    const localX = ov.x ?? bone.x ?? 0;
    const localY = ov.y ?? bone.y ?? 0;
    let wx, wy, wrad;
    if (!bone.parent) {
      wx = localX; wy = localY; wrad = localRot;
    } else {
      const p = resolve(bone.parent);
      wrad = p.rad + localRot;
      wx = p.x + localX * Math.cos(p.rad) - localY * Math.sin(p.rad);
      wy = p.y + localX * Math.sin(p.rad) + localY * Math.cos(p.rad);
    }
    const w = { x: wx, y: wy, rad: wrad };
    world.set(boneId, w);
    return w;
  };
  for (const b of bones) resolve(b.id);
  return world;
}

/** 旋转贴图（逆映射采样 + 最近邻）：附件盒以锚点为中心，缩放到附件 w/h。 */
function blitAttachment(canvas, cw, ch, source, boneWorld, att, flipX) {
  const angle = boneWorld.rad + ((att.rot || 0)) * DEG2RAD;
  const cos = Math.cos(boneWorld.rad), sin = Math.sin(boneWorld.rad);
  const ax = boneWorld.x + (att.x || 0) * cos - (att.y || 0) * sin;
  const ay = boneWorld.y + (att.x || 0) * sin + (att.y || 0) * cos;
  const drawW = att.width || source.width, drawH = att.height || source.height;
  const cA = Math.cos(angle), sA = Math.sin(angle);
  // 变换后四角包围盒
  const corners = [[-drawW / 2, -drawH / 2], [drawW / 2, -drawH / 2], [drawW / 2, drawH / 2], [-drawW / 2, drawH / 2]];
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const [lx, ly] of corners) {
    const px = ax + lx * cA - ly * sA;
    const py = ay + lx * sA + ly * cA;
    minX = Math.min(minX, px); maxX = Math.max(maxX, px);
    minY = Math.min(minY, py); maxY = Math.max(maxY, py);
  }
  const scale = Math.max(1, PREVIEW_SCALE);
  for (let py = Math.floor(minY * scale); py <= Math.ceil(maxY * scale); py += 1) {
    for (let px = Math.floor(minX * scale); px <= Math.ceil(maxX * scale); px += 1) {
      // 预览整体放大：先除 scale 回骨架坐标
      const wx = px / scale, wy = py / scale;
      const dx = wx - ax, dy = wy - ay;
      // 逆旋转 → 附件局部（单位=绘制 px）→ 源图坐标
      const lx = dx * cA + dy * sA;
      const ly = -dx * sA + dy * cA;
      let sx = (lx / drawW + 0.5) * source.width;
      let sy = (ly / drawH + 0.5) * source.height;
      if (flipX) sx = source.width - sx;
      const six = Math.floor(sx), siy = Math.floor(sy);
      if (six < 0 || siy < 0 || six >= source.width || siy >= source.height) continue;
      const so = (siy * source.width + six) * 4;
      if (source.pixels[so + 3] < 20) continue;
      const co = (py * cw + px) * 4;
      canvas[co] = source.pixels[so];
      canvas[co + 1] = source.pixels[so + 1];
      canvas[co + 2] = source.pixels[so + 2];
      canvas[co + 3] = 255;
    }
  }
}

const PREVIEW_SCALE = 3;

function renderPreview(doc, images) {
  // 三朝向：down / side / up（head 三态 + directionOffsets 形态合并，语义与运行时一致）
  const facing = [
    { key: 'down', form: null,     head: 'Front' },
    { key: 'side', form: 'side',   head: 'Side', flipHead: true },
    { key: 'up',   form: 'up',     head: 'Back' }
  ];
  // idle_down 首帧姿态（与运行时 idle 起始近似）
  const idle = doc.clips[Object.keys(doc.clips).find(k => doc.clips[k].name === 'idle_down')] || { tracks: [] };
  const overrides = new Map();
  for (const track of idle.tracks || []) {
    const key = (track.keys || [])[0];
    if (key) overrides.set(track.bone, key);
  }
  const cellW = 96 * PREVIEW_SCALE, cellH = 112 * PREVIEW_SCALE;
  const canvas = newPixels(cellW * facing.length, cellH);
  for (let f = 0; f < facing.length; f += 1) {
    const { form, head, flipHead } = facing[f];
    const originX = f * 96 + 48; // 每格骨架宽 96（预览 scale=3 → 画布 288px/格）
    const pose = new Map();
    for (const [boneId, k] of overrides) pose.set(boneId, { rot: k.rot, x: k.x, y: k.y });
    const world = computeWorldPose(doc.bones, pose);
    const slots = [...doc.slots].sort((a, b) => (a.z || 0) - (b.z || 0));
    for (const slot of slots) {
      let att = slot.attachment;
      if (!att || att.type !== 'image') continue;
      // 头部三态显隐（resolveHeadSlotVisibility 同语义）
      const headMatch = /^(head|hair)(Front|Side|Back)$/.exec(slot.id);
      if (headMatch && headMatch[2] !== head) continue;
      // directionOffsets 形态合并
      if (form && att.directionOffsets && att.directionOffsets[form]) {
        att = { ...att, ...att.directionOffsets[form] };
      }
      const source = images[att.assetId];
      if (!source) { console.log(`preview skip (no image): ${att.assetId}`); continue; }
      const boneWorld = world.get(slot.bone);
      if (!boneWorld) continue;
      const flip = Boolean(flipHead && (slot.id === 'headSide' || slot.id === 'hairSide'));
      blitAttachment(canvas, cellW * facing.length, cellH, source,
        { ...boneWorld, x: boneWorld.x + originX, y: boneWorld.y + cellH / PREVIEW_SCALE - 6 },
        att, flip);
    }
  }
  // 底色
  for (let i = 0; i < canvas.length; i += 4) {
    if (canvas[i + 3] === 0) { canvas[i] = 64; canvas[i + 1] = 62; canvas[i + 2] = 56; canvas[i + 3] = 255; }
  }
  writeFileSync(PREVIEW_OUT, encodePNG(cellW * facing.length, cellH, canvas));
  console.log(`preview: ${PREVIEW_OUT} (${cellW * facing.length}x${cellH})`);
}

/* ---------------- 写盘 ---------------- */

mkdirSync(IMG_ROOT, { recursive: true });
mkdirSync('Temp', { recursive: true });

const manifestEntries = [];
for (const part of PARTS) {
  const [w, h] = part.canvas;
  const pixels = newPixels(w, h);
  part.draw(pixels, w);
  const path = `assets/images/zhangjiao/parts/${part.file}.png`;
  writeFileSync(`${ROOT}/${path}`, encodePNG(w, h, pixels));
  manifestEntries.push({
    assetId: `zhangjiao.parts.${part.file}`,
    imageId: `zhangjiao.parts.${part.file}`,
    category: 'character-part',
    usage: ['zhangjiao-skeleton-part'],
    sourceFile: path,
    runtime2D: { path, mode: 'image' },
    runtime3D: { mode: 'billboard', sourceAssetId: `zhangjiao.parts.${part.file}` },
    pivot: { x: 0.5, y: 0.5 },
    bounds: { width: w, height: h },
    grid: { columns: 1, rows: 1, cellWidth: w, cellHeight: h },
    animations: [],
    targetPhase: 'P1',
    status: 'ai-generated',
    revision: 1
  });
}

const player = JSON.parse(readFileSync(SKELETON_SRC, 'utf8'));
const doc = buildZhangjiaoDoc(player);
writeFileSync(SKELETON_OUT, `${JSON.stringify(doc, null, 2)}\n`);
console.log(`written: ${SKELETON_OUT} (bones=${doc.bones.length} slots=${doc.slots.length} clips=${Object.keys(doc.clips).length})`);

manifestEntries.push({
  assetId: SKELETON_ID,
  imageId: SKELETON_ID,
  category: 'character-skeleton',
  usage: ['npc', 'zhangjiao'],
  sourceFile: 'assets/skeletons/zhangjiao.json',
  runtime2D: { path: 'assets/skeletons/zhangjiao.json', mode: 'skeleton' },
  runtime3D: { mode: 'billboard', sourceAssetId: SKELETON_ID },
  pivot: { x: 0.5, y: 1 },
  bounds: { width: 96, height: 96 },
  animations: [],
  targetPhase: 'P1',
  status: 'ai-generated',
  revision: 1
});
upsertManifest(manifestEntries);
console.log(`manifest upserted: ${manifestEntries.length} entries (${PARTS.length} zhangjiao parts + skeleton)`);

// 预览合成：三朝向 idle 首帧（张角部件 + 复用的 humanoid 部件）
const images = {};
for (const part of PARTS) {
  images[`zhangjiao.parts.${part.file}`] = decodePNG(`${ROOT}/assets/images/zhangjiao/parts/${part.file}.png`);
}
for (const shared of ['neck', 'foot-down', 'foot', 'foot-up']) {
  images[`player.humanoid.${shared}`] = decodePNG(`${ROOT}/assets/images/player/parts-humanoid/${shared}.png`);
}
renderPreview(doc, images);
