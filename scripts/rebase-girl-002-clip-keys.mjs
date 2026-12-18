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
 * 关键帧重对齐（关节接头修复）：骨骼静止姿态（rest）挪位后，把「仍钉在旧 rest
 * 绝对坐标」的剪辑关键帧整体平移到新 rest——动作形状不变、关节不再脱节。
 *
 * 判定口径（逐轨道）：
 *  - 骨骼 rest 相对 HEAD 无变化 → 跳过（用户手工调过的关键帧不动）；
 *  - 轨道中存在「距新 rest ≤ 0.45」的 x/y 键 → 视为已按新 rest 重打，跳过该轨道；
 *  - 否则该轨道全部键 x/y（及 rot，若 rest rot 也变了）按 delta 平移。
 *
 * 用法：node scripts/rebase-girl-002-clip-keys.mjs
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REL = 'example/sanguo_zhangjiao/assets/skeletons/player-girl-002.json';
const FILE = path.join(root, REL);
const EPSILON = 0.45;

const headRaw = execFileSync('git', ['show', `HEAD:${REL.replace(/\\/g, '/')}`], {
  cwd: root, encoding: 'utf8'
});
const headDoc = JSON.parse(headRaw);
const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const restOf = (doc, id) => doc.bones?.find(bone => bone.id === id) || null;

const changes = [];
for (const bone of doc.bones || []) {
  const before = restOf(headDoc, bone.id);
  if (!before) continue;
  const dx = (bone.x ?? 0) - (before.x ?? 0);
  const dy = (bone.y ?? 0) - (before.y ?? 0);
  const drot = (bone.rot ?? 0) - (before.rot ?? 0);
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(drot) < 1e-6) continue;
  changes.push({ id: bone.id, dx, dy, drot, from: before, to: bone });
}

let shiftedTracks = 0;
let skippedTracks = 0;
const report = [];
for (const change of changes) {
  let trackCount = 0;
  for (const clip of doc.clips || []) {
    for (const track of clip.tracks || []) {
      if (track.bone !== change.id) continue;
      const keys = Array.isArray(track.keys) ? track.keys : [];
      // 已按新 rest 重打的轨道（存在贴近新 rest 的 x/y 键）→ 不动
      const rekeyed = keys.some(key => key.x !== undefined && key.y !== undefined
        && Math.abs(key.x - change.to.x) <= EPSILON
        && Math.abs(key.y - change.to.y) <= EPSILON);
      if (rekeyed) { skippedTracks += 1; continue; }
      for (const key of keys) {
        if (key.x !== undefined) key.x += change.dx;
        if (key.y !== undefined) key.y += change.dy;
        if (change.drot !== 0 && key.rot !== undefined) key.rot += change.drot;
      }
      trackCount += 1;
      shiftedTracks += 1;
    }
  }
  report.push(`${change.id}: rest (${change.from.x},${change.from.y}) → (${change.to.x},${change.to.y})，平移轨道 ${trackCount} 条`);
}

fs.writeFileSync(FILE, JSON.stringify(doc, null, 2) + '\n', 'utf8');
console.log(report.join('\n'));
console.log(`共平移 ${shiftedTracks} 条轨道，跳过（已重打）${skippedTracks} 条`);
