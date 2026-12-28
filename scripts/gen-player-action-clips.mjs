/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

/**
 * 生成玩家新动作骨骼剪辑（2026-12-29 需求 26）：
 *   run（跑步循环）、swim（游泳循环）、roll（地上打滚非循环整圈）、
 *   crouch / crouch_walk（蹲下与蹲行）、crawl / crawl_walk（跪着爬下与爬行）。
 * 用法：node scripts/gen-player-action-clips.mjs
 * 幂等：同名剪辑存在则覆盖更新，保留原骨架 bones/slots/其余 clips 不变。
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve('example/sanguo_zhangjiao/assets/skeletons');
const TARGET_FILES = [
  'player-girl-002.json',
  'player.json',
  'player-female.json',
  'player-humanoid.json',
  'player-girl-001.json'
];

const round = value => Math.round(Number(value) * 10) / 10;

/** 由时间点数组与每骨骼取值函数构造 tracks（自动跳过该骨架不存在的骨骼）。 */
function buildTracks(times, specByBone, boneSet) {
  const tracks = [];
  for (const [bone, valueFn] of Object.entries(specByBone)) {
    if (!boneSet.has(bone)) continue;
    const keys = times.map((t, i) => {
      const v = valueFn(i, t);
      const key = { t, ease: 'easeInOut' };
      if (v.x !== undefined) key.x = round(v.x);
      if (v.y !== undefined) key.y = round(v.y);
      if (v.rot !== undefined) key.rot = round(v.rot);
      return key;
    });
    tracks.push({ bone, keys });
  }
  return tracks;
}

function makeRunClip(name, durationMs, boneSet) {
  const times = [0, durationMs * 0.25, durationMs * 0.5, durationMs * 0.75, durationMs].map(Math.round);
  const cycle5 = arr => (i => arr[i % 5]);
  const spec = {
    hips: i => ({ y: [-48, -53, -48, -53, -48][i], rot: -4 }),
    spine: i => ({ rot: [8, 11, 8, 11, 8][i] }),
    head: () => ({ rot: -6 }),
    thighR: cycle5([-55, -20, 40, 10, -55]).bind(null),
    thighL: cycle5([40, 10, -55, -20, 40]).bind(null),
    shinR: cycle5([45, 75, 20, 85, 45]).bind(null),
    shinL: cycle5([20, 85, 45, 75, 20]).bind(null),
    footR: () => ({ rot: -90 }),
    footL: () => ({ rot: -90 }),
    upperArmR: cycle5([35, 10, -45, -15, 35]).bind(null),
    upperArmL: cycle5([-45, -15, 35, 10, -45]).bind(null),
    forearmR: () => ({ rot: 35 }),
    forearmL: () => ({ rot: 35 })
  };
  const wrapped = {};
  for (const [bone, fn] of Object.entries(spec)) wrapped[bone] = (i) => fn(i);
  return { name, durationMs, loop: true, tracks: buildTracks(times, wrapped, boneSet) };
}

function makeSwimClip(name, durationMs, boneSet) {
  const times = [0, durationMs * 0.25, durationMs * 0.5, durationMs * 0.75, durationMs].map(Math.round);
  const pick = arr => i => arr[i % 5];
  const spec = {
    hips: i => ({ y: [-13, -10, -13, -11, -13][i], rot: -72 }),
    spine: i => ({ rot: [-4, -10, -4, 4, -4][i] }),
    chest: i => ({ rot: [-2, -5, -2, 3, -2][i] }),
    head: () => ({ rot: 42 }),
    upperArmR: pick([50, -20, -110, -30, 50]),
    upperArmL: pick([-110, -30, 50, -20, -110]),
    forearmR: pick([25, 40, 10, 35, 25]),
    forearmL: pick([10, 35, 25, 40, 10]),
    thighR: pick([12, -14, 10, -10, 12]),
    thighL: pick([-12, 14, -10, 12, -12]),
    shinR: pick([25, 10, 30, 12, 25]),
    shinL: pick([10, 28, 12, 30, 10]),
    footR: () => ({ rot: -75 }),
    footL: () => ({ rot: -75 })
  };
  return { name, durationMs, loop: true, tracks: buildTracks(times, spec, boneSet) };
}

function makeRollClip(name, durationMs, boneSet) {
  const times = [0, Math.round(durationMs * 0.22), Math.round(durationMs * 0.5), Math.round(durationMs * 0.8), durationMs];
  const pick = arr => i => arr[i];
  const spec = {
    hips: i => ({ y: [-48, -24, -22, -28, -50][i], rot: [0, -95, -210, -310, -360][i] }),
    spine: pick([0, 28, 34, 20, 0]),
    chest: pick([0, 10, 12, 8, 0]),
    head: pick([0, 24, 28, 16, 0]),
    thighR: pick([0, -105, -110, -70, 0]),
    thighL: pick([0, -98, -105, -65, 0]),
    shinR: pick([0, 118, 122, 75, 0]),
    shinL: pick([0, 110, 118, 70, 0]),
    upperArmR: pick([4, 55, 62, 35, 0]),
    upperArmL: pick([-4, 52, 58, 32, 0]),
    forearmR: pick([5, 65, 70, 40, 0]),
    forearmL: pick([-5, 62, 68, 38, 0]),
    footR: () => ({ rot: -90 }),
    footL: () => ({ rot: -90 })
  };
  return { name, durationMs, loop: false, tracks: buildTracks(times, spec, boneSet) };
}

function crouchPose(phase = 0) {
  const s = Math.sin(phase * Math.PI * 2);
  const c = Math.cos(phase * Math.PI * 2);
  return {
    hips: { y: -29 + Math.abs(c) * -2, rot: 0 },
    spine: { rot: 20 },
    chest: { rot: 6 },
    head: { rot: -14 },
    thighR: { rot: -95 + s * 20 },
    thighL: { rot: -90 - s * 20 },
    shinR: { rot: 96 - s * 14 },
    shinL: { rot: 92 + s * 14 },
    upperArmR: { rot: 28 - s * 10 },
    upperArmL: { rot: 26 + s * 10 },
    forearmR: { rot: 24 },
    forearmL: { rot: 24 },
    footR: { rot: -90 },
    footL: { rot: -90 }
  };
}

function makeCrouchClip(name, durationMs, loop, boneSet) {
  const count = loop ? 8 : 2;
  const times = Array.from({ length: count }, (_, i) => Math.round((durationMs * i) / (count - 1)));
  const poses = times.map((_, i) => crouchPose(loop ? i / (count - 1) : i));
  const tracks = [];
  const bones = Object.keys(poses[0]).filter(b => boneSet.has(b));
  for (const bone of bones) {
    tracks.push({
      bone,
      keys: poses.map((p, i) => ({ t: times[i], x: undefined, y: p[bone].y, rot: p[bone].rot, ease: 'easeInOut' }))
        .map(k => { const clean = { t: k.t, rot: round(k.rot), ease: k.ease }; if (k.y !== undefined) clean.y = round(k.y); return clean; })
    });
  }
  return { name, durationMs, loop, tracks };
}

function crawlPose(phase = 0) {
  const s = Math.sin(phase * Math.PI * 2);
  const c = Math.cos(phase * Math.PI * 2);
  return {
    hips: { y: -25 + s * 2, rot: -50 + c * 3 },
    spine: { rot: -16 },
    chest: { rot: -6 },
    head: { rot: 36 },
    upperArmR: { rot: 56 + s * 24 },
    upperArmL: { rot: 56 - s * 24 },
    forearmR: { rot: 16 - s * 16 },
    forearmL: { rot: 16 + s * 16 },
    thighR: { rot: 34 - s * 20 },
    thighL: { rot: 34 + s * 20 },
    shinR: { rot: -64 + s * 14 },
    shinL: { rot: -64 - s * 14 },
    footR: { rot: -85 },
    footL: { rot: -85 }
  };
}

function makeCrawlClip(name, durationMs, loop, boneSet) {
  const count = loop ? 8 : 2;
  const times = Array.from({ length: count }, (_, i) => Math.round((durationMs * i) / (count - 1)));
  const poses = times.map((_, i) => crawlPose(loop ? i / (count - 1) : i));
  const tracks = [];
  const bones = Object.keys(poses[0]).filter(b => boneSet.has(b));
  for (const bone of bones) {
    tracks.push({
      bone,
      keys: poses.map((p, i) => {
        const clean = { t: times[i], rot: round(p[bone].rot), ease: 'easeInOut' };
        if (p[bone].y !== undefined) clean.y = round(p[bone].y);
        return clean;
      })
    });
  }
  return { name, durationMs, loop, tracks };
}

const FORMS = ['down', 'side', 'up', ''];

for (const file of TARGET_FILES) {
  const full = path.join(DIR, file);
  if (!fs.existsSync(full)) continue;
  const json = JSON.parse(fs.readFileSync(full, 'utf8'));
  const boneSet = new Set((json.bones || []).map(b => b.id));
  const clips = Array.isArray(json.clips) ? json.clips : [];
  const byName = new Map(clips.map(c => [c.name, c]));

  const upsert = clip => { byName.set(clip.name, clip); };

  for (const form of FORMS) {
    const suffix = form ? `_${form}` : '';
    upsert(makeRunClip(`run${suffix}`, 360, boneSet));
    upsert(makeSwimClip(`swim${suffix}`, 960, boneSet));
    upsert(makeRollClip(`roll${suffix}`, 680, boneSet));
    upsert(makeCrouchClip(`crouch${suffix}`, 340, false, boneSet));
    upsert(makeCrouchClip(`crouch_walk${suffix}`, 640, true, boneSet));
    upsert(makeCrawlClip(`crawl${suffix}`, 460, false, boneSet));
    upsert(makeCrawlClip(`crawl_walk${suffix}`, 880, true, boneSet));
  }

  json.clips = clips.map(c => byName.get(c.name) || c);
  for (const [name, clip] of byName) {
    if (!json.clips.some(c => c.name === name)) json.clips.push(clip);
  }
  fs.writeFileSync(full, JSON.stringify(json, null, 2) + '\n', 'utf8');
  console.log(`updated ${file}: +${byName.size - clips.length} clips (total ${json.clips.length})`);
}
