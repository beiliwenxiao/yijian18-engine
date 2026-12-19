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

// 前臂关键帧旧装配钉子重对齐（2026-12-19）。
// 根因：forearmR/forearmL 静止姿态在装配调整中挪到 (-2.2,17.6)/(4.5,16.9)，
// 但全部剪辑继承的关键帧仍钉在旧装配锚点 (0,17)——动画播放时前臂骨骼
// （连同挂图）整体偏离肘关节 2.2~4.5px，表现为「骨骼与图片脱节」。
// 规则：仅平移「距旧锚点更近」的 x/y 键（最近锚点守卫，已被手工重打
// 贴近新 rest 的键跳过）；rot 不动（摆臂是姿态值）；同时把当前装配
// 写入 meta.restBaseline，供编辑器「装配→全部动作」按钮后续使用。

import fs from 'node:fs';

const FILES = [
  'example/sanguo_zhangjiao/assets/skeletons/player-girl-002.json',
  'example/sanguo_zhangjiao/assets/skeletons/player.json'
];

const PLAN = [
  { bone: 'forearmR', oldPin: { x: 0, y: 17 }, rest: { x: -2.2, y: 17.6 } },
  { bone: 'forearmL', oldPin: { x: 0, y: 17 }, rest: { x: 4.5, y: 16.9 } }
];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

for (const file of FILES) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  let total = 0;
  const perClip = [];
  for (const plan of PLAN) {
    const delta = { x: plan.rest.x - plan.oldPin.x, y: plan.rest.y - plan.oldPin.y };
    for (const clip of doc.clips || []) {
      let moved = 0;
      for (const track of clip.tracks || []) {
        if (track.bone !== plan.bone) continue;
        for (const key of track.keys || []) {
          if (key.x === undefined || key.y === undefined) continue;
          const dOld = dist(key, plan.oldPin);
          const dNew = dist(key, plan.rest);
          if (dNew <= dOld) continue; // 已贴近新装配（手工重打过），跳过
          key.x = Math.round((key.x + delta.x) * 1000) / 1000;
          key.y = Math.round((key.y + delta.y) * 1000) / 1000;
          moved += 1;
        }
      }
      if (moved > 0) perClip.push(`${clip.name}:${plan.bone}×${moved}`);
      total += moved;
    }
  }
  // 装配基线写入 meta（编辑器「装配→全部动作」按钮的判定基准）
  doc.meta = doc.meta || {};
  doc.meta.restBaseline = Object.fromEntries(
    (doc.bones || []).map(bone => [bone.id, { x: bone.x ?? 0, y: bone.y ?? 0, rot: bone.rot ?? 0 }])
  );
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`${file}: 平移 ${total} 个关键帧`, perClip.length ? `\n  ${perClip.join('\n  ')}` : '(无钉子)');
}
