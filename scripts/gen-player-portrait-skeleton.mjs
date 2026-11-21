/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @date      2026-11-21
 ************************************************************/

/**
 * gen-player-portrait-skeleton.mjs — 生成立绘级骨架资产（幂等）
 *
 * 从 assets/skeletons/player.json 程序化派生 assets/skeletons/player-portrait.json：
 * - 骨骼几何（x/y/length）、剪辑关键帧（x/y）、槽位附件（x/y/width/height）全部 ×4，
 *   旋转角不变——立绘骨架与 world 骨架同构，仅设计空间放大 4 倍；
 * - 附件 assetId 引用同一套部件图（64px 像素件放大绘制，imageSmoothingEnabled=false 硬边像素），
 *   零新增美术文件；后续替换手绘立绘级部件时，只换图片文件/assetId 即可；
 * - 装备槽位与 player.json 同构（armorTorso / armorBootL+R / helmet / armorWristL+R / weapon 系列槽），
 *   运行时 PlayerSkeletonStateMapper 对立绘实例跑同一套装备联动，穿脱装备即时同步；
 * - manifest 幂等登记 skeleton.player-portrait（mode:'skeleton'）。
 *
 * 用法：node scripts/gen-player-portrait-skeleton.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';

const SOURCE = 'example/sanguo_zhangjiao/assets/skeletons/player.json';
const OUT_FILE = 'example/sanguo_zhangjiao/assets/skeletons/player-portrait.json';
const MANIFEST = 'example/sanguo_zhangjiao/assets/manifests/assets.json';
const SCALE = 4;
const PORTRAIT_ID = 'player-portrait';

/** 数字字段 ×SCALE（非有限数字原样返回）。 */
const scale4 = value => (Number.isFinite(value) ? value * SCALE : value);

/**
 * PNG 尺寸（IHDR：宽高在字节 16-23，大端）。非 PNG/读取失败返回 null。
 * 附件未声明绘制尺寸（width=0）时渲染器回退图片原尺寸——那是 world 口径，
 * 在 4x 设计空间的立绘骨架上比例全错（部件散架的根因），必须显式回填 ×SCALE。
 */
function pngSize(path) {
  try {
    // manifest 的 path 相对于项目目录（example/sanguo_zhangjiao/）；脚本从仓库根运行需补前缀
    const buf = readFileSync(`example/sanguo_zhangjiao/${path}`);
    if (buf.length < 24 || buf.readUInt32BE(12) !== 0x49484452) return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } catch {
    return null;
  }
}

/** 深拷贝并缩放骨骼/剪辑/槽位几何。 */
function buildPortraitDoc(source, manifestById) {
  const doc = JSON.parse(JSON.stringify(source));

  doc.skeletonId = `skeleton.${PORTRAIT_ID}`;
  doc.meta = {
    ...doc.meta,
    width: scale4(doc.meta?.width),
    height: scale4(doc.meta?.height),
    portraitSource: 'skeleton.player',
    portraitUsage: 'backpack-portrait'
  };

  // 骨骼：位置/长度 ×4，旋转角不变
  doc.bones = (doc.bones || []).map(bone => ({
    ...bone,
    x: scale4(bone.x),
    y: scale4(bone.y),
    length: scale4(bone.length)
  }));

  // 槽位附件：偏移/绘制尺寸 ×4（assetId/rot/visible 不变），方向形态偏移同步 ×4。
  // 绘制尺寸缺省（width=0，渲染回退图片原尺寸=world 口径）的附件按源图实际尺寸回填 ×4，
  // 否则部件相对 4x 骨架过小、整体散架。
  const missingSizes = [];
  doc.slots = (doc.slots || []).map(slot => {
    const next = { ...slot };
    if (next.attachment) {
      const attachment = { ...next.attachment };
      attachment.x = scale4(attachment.x);
      attachment.y = scale4(attachment.y);
      attachment.width = scale4(attachment.width);
      attachment.height = scale4(attachment.height);
      // 回填缺省绘制尺寸：image=整图尺寸；slice=切片区域；sequence=最大帧尺寸
      if (!(Number(attachment.width) > 0) || !(Number(attachment.height) > 0)) {
        const assetId = attachment.assetId || attachment.spriteSheet || '';
        const entry = manifestById.get(assetId) || null;
        const imgPath = entry?.runtime2D?.path || null;
        let size = imgPath ? pngSize(imgPath) : null;
        if (attachment.type === 'sequence' && Array.isArray(attachment.frames) && attachment.frames.length > 0) {
          const maxSw = Math.max(...attachment.frames.map(f => Number(f.sw) || 0));
          const maxSh = Math.max(...attachment.frames.map(f => Number(f.sh) || 0));
          size = maxSw > 0 && maxSh > 0 ? { width: maxSw, height: maxSh } : size;
        } else if (attachment.type === 'slice' && size && Number(attachment.sw) > 0 && Number(attachment.sh) > 0) {
          size = { width: Number(attachment.sw), height: Number(attachment.sh) };
        }
        if (size) {
          if (!(Number(attachment.width) > 0)) attachment.width = size.width * SCALE;
          if (!(Number(attachment.height) > 0)) attachment.height = size.height * SCALE;
        } else {
          missingSizes.push(`${slot.id}:${assetId}`);
        }
      }
      if (attachment.directionOffsets && typeof attachment.directionOffsets === 'object') {
        attachment.directionOffsets = Object.fromEntries(
          Object.entries(attachment.directionOffsets).map(([form, offset]) => [
            form,
            { ...offset, x: scale4(offset?.x), y: scale4(offset?.y),
              width: scale4(offset?.width), height: scale4(offset?.height) }
          ])
        );
      }
      next.attachment = attachment;
    }
    return next;
  });
  if (missingSizes.length > 0) {
    console.warn(`警告：${missingSizes.length} 个附件无法回填绘制尺寸（manifest 缺条目或图片缺失）：\n  ${missingSizes.join('\n  ')}`);
  }

  // 剪辑关键帧：位移 ×4，时长/角度不变
  doc.clips = (doc.clips || []).map(clip => ({
    ...clip,
    tracks: (clip.tracks || []).map(track => ({
      ...track,
      keys: (track.keys || []).map(key => ({ ...key, x: scale4(key.x), y: scale4(key.y) }))
    }))
  }));

  return doc;
}

/* ---------------- manifest 登记（幂等：按 assetId 去重） ---------------- */

function upsertManifest(entry) {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (!Array.isArray(manifest.assets)) throw new Error('manifest.assets 缺失');
  const byId = new Map(manifest.assets.map(asset => [asset.assetId, asset]));
  const previous = byId.get(entry.assetId);
  if (previous) {
    entry.revision = (Number(previous.revision) || 0) + 1;
  }
  byId.set(entry.assetId, entry);
  manifest.assets = [...byId.values()];
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  return previous ? 'updated' : 'created';
}

/* ---------------- main ---------------- */

const source = JSON.parse(readFileSync(SOURCE, 'utf8'));
const manifestJson = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const manifestById = new Map((manifestJson.assets || []).map(entry => [String(entry?.assetId || ''), entry]));
const doc = buildPortraitDoc(source, manifestById);
writeFileSync(OUT_FILE, `${JSON.stringify(doc, null, 2)}\n`);

const result = upsertManifest({
  assetId: `skeleton.${PORTRAIT_ID}`,
  imageId: `skeleton.${PORTRAIT_ID}`,
  category: 'character-skeleton',
  usage: ['player-portrait'],
  sourceFile: `assets/skeletons/${PORTRAIT_ID}.json`,
  runtime2D: { path: `assets/skeletons/${PORTRAIT_ID}.json`, mode: 'skeleton' },
  runtime3D: { mode: 'billboard', sourceAssetId: `skeleton.${PORTRAIT_ID}` },
  pivot: { x: 0.5, y: 1 },
  bounds: { width: doc.meta.width, height: doc.meta.height },
  animations: [],
  targetPhase: 'P1',
  status: 'ai-generated',
  revision: 1
});

console.log(`written: ${OUT_FILE} (bones=${doc.bones.length} slots=${doc.slots.length} clips=${doc.clips.length} meta=${doc.meta.width}x${doc.meta.height})`);
console.log(`manifest ${result}: skeleton.${PORTRAIT_ID}`);
