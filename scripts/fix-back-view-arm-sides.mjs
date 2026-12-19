/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-19
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

// 背面系剪辑上臂左右锚点互换修复（2026-12-19 用户实锤「行走背后手交叉」）。
// 根因：背面/背斜向剪辑（*_up / *_NE / *_NW）生成时把 upperArmR/upperArmL 的
// x 锚点整体镜像（R 键在 +8.5 左侧、L 键在 −8.5 右侧），与静止姿态
// （R −8.5 / L +8.5）相反——播放时左右臂骑在对方身体侧，背后看即「手交叉」。
// 腿骨左右对称故未暴露；正面/侧面系与 sit/lie 系锚点正确，不受影响。
// 修复：仅对列出的背面系剪辑，把 upperArmR/L 关键帧 x 取反（y/rot 是姿态值不动）；
// 逐键守卫：只翻转「骑在错误一侧」的键（|x|>1 且符号与自身 rest 相反）。

import fs from 'node:fs';

const FILES = [
  'example/sanguo_zhangjiao/assets/skeletons/player-girl-002.json',
  'example/sanguo_zhangjiao/assets/skeletons/player.json'
];

// 背面/背斜向剪辑：上臂锚点被镜像的全部剪辑（sit/lie/stand_from/attack/jump_SE·NE 已验证正确，不在列）
const SWAPPED_CLIPS = new Set([
  'idle_up', 'idle_NE', 'idle_NW',
  'walk_up', 'walk_NE', 'walk_NW',
  'jump_up',
  'block_up'
]);

for (const file of FILES) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const perClip = [];
  for (const clip of doc.clips || []) {
    if (!SWAPPED_CLIPS.has(clip.name)) continue;
    let moved = 0;
    for (const track of clip.tracks || []) {
      if (track.bone !== 'upperArmR' && track.bone !== 'upperArmL') continue;
      const wrongSign = track.bone === 'upperArmR' ? 1 : -1; // R 应在 −x 侧，L 应在 +x 侧
      for (const key of track.keys || []) {
        if (key.x === undefined) continue;
        if (Math.abs(key.x) <= 1) continue; // 近中线的键不碰
        if (Math.sign(key.x) !== wrongSign) continue; // 已在正确一侧（手工重打过），跳过
        key.x = Math.round(-key.x * 1000) / 1000;
        moved += 1;
      }
    }
    if (moved > 0) perClip.push(`${clip.name}×${moved}`);
  }
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`${file}: 翻转 ${perClip.length ? perClip.join(', ') : '(无可翻转键)'}`);
}
