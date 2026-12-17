/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * SkeletonPose.js - 骨骼姿态采样与变换组合（纯函数，与 DOM 解耦）
 *
 * 三个阶段：
 *   1. createRestLocalPose   —— 骨骼静止姿态（setup pose）
 *   2. sampleClip            —— 按时间采样动画剪辑，得到每根骨骼的局部变换
 *   3. composeWorldTransforms—— 沿父链组合成世界变换（供渲染/槽位附件使用）
 *
 * 坐标约定：角度制（度），y 轴向下（与 Canvas 一致）。
 * 世界变换组合：child_world = parent_world ∘ child_local
 *   wx = px + (lx·cos(pr) - ly·sin(pr))·psx
 *   wy = py + (lx·sin(pr) + ly·cos(pr))·psy
 *   wrot = pr + lrot；wsx = psx·lsx；wsy = psy·lsy
 */

import { segmentProgress, angleLerp } from './SkeletonCurve.js';

const DEG2RAD = Math.PI / 180;

/**
 * 静止局部姿态：Map(boneId -> { x, y, rot, sx, sy })。
 * 传入 formKey 时应用骨骼按方向形态的静止覆盖（bone.directionOffsets，缺字段回退顶层）；
 * sideL 未单独配置时回退 side（与附件形态图的 sideL→side 语义一致）。
 * @param {Object} skeleton - parseSkeletonAsset 产物
 * @param {string|null} [formKey] - 方向形态键（缺省 = 正面基准/共用静止姿态）
 */
export function createRestLocalPose(skeleton, formKey = null) {
  const pose = new Map();
  const useForm = !!formKey && skeleton.hasBoneDirectionOffsets === true;
  for (const bone of skeleton.bones.values()) {
    if (useForm && bone.directionOffsets) {
      const override = bone.directionOffsets[formKey]
        || (formKey === 'sideL' ? bone.directionOffsets.side : null);
      if (override) {
        pose.set(bone.id, {
          x: override.x !== undefined ? override.x : bone.x,
          y: override.y !== undefined ? override.y : bone.y,
          rot: override.rot !== undefined ? override.rot : bone.rot,
          sx: override.scaleX !== undefined ? override.scaleX : bone.scaleX,
          sy: override.scaleY !== undefined ? override.scaleY : bone.scaleY
        });
        continue;
      }
    }
    pose.set(bone.id, { x: bone.x, y: bone.y, rot: bone.rot, sx: bone.scaleX, sy: bone.scaleY });
  }
  return pose;
}

/** 插值缓动：linear 线性；easeInOut 平滑（smoothstep）。 */
export function applyEase(ease, t) {
  if (ease === 'easeInOut') return t * t * (3 - 2 * t);
  return t;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * 单字段插值：两键都缺省返回 null（由调用方回退静止姿态）。
 * 段插值语义统一委托给 SkeletonCurve.segmentProgress（hold → 贝塞尔手柄 →
 * 命名缓动 → 线性，单一来源），本函数只负责「按属性分列」的 null 回退。
 * loop=true 时尾段（最后关键帧 → durationMs）与第一关键帧插值（Unity 式自动环绕：
 * 隐式把首帧姿态复制到 t=durationMs），循环回绕点两侧姿态一致，消除循环跳变；
 * loop=false 保持 hold 最后一帧（攻击停格等一次性动作语义）。
 * rot 字段永远走最短路径（角度差归一化到 [-180,180]）——转动不绕远圈/反向绕圈；
 * 需要更大转动幅度时用关键帧逐段表达（每段 ≤180°）。
 */
function sampleField(keys, timeMs, field, loop, durationMs) {
  const mix = field === 'rot' ? angleLerp : lerp;
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (timeMs <= first.t) return first[field];
  if (timeMs >= last.t) {
    const shouldWrap = loop === true && durationMs > last.t;
    if (!shouldWrap) return last[field];
    const span = durationMs - last.t;
    const ratio = span > 0 ? (timeMs - last.t) / span : 0;
    const eased = segmentProgress(last, first, Math.max(0, Math.min(1, ratio)));
    const va = last[field];
    const vb = first[field];
    if (va === null && vb === null) return null;
    if (va === null) return vb;
    if (vb === null) return va;
    return mix(va, vb, eased);
  }

  let upper = 1;
  while (upper < keys.length && keys[upper].t < timeMs) upper += 1;
  const a = keys[upper - 1];
  const b = keys[upper];
  const span = b.t - a.t;
  const ratio = span > 0 ? (timeMs - a.t) / span : 0;
  const eased = segmentProgress(a, b, ratio);
  const va = a[field];
  const vb = b[field];
  if (va === null && vb === null) return null;
  if (va === null) return vb;
  if (vb === null) return va;
  return mix(va, vb, eased);
}

/**
 * 采样动画剪辑：返回 Map(boneId -> { x, y, rot, sx, sy })。
 * 无轨道的骨骼回退静止姿态；timeMs 会被钳制在 [0, durationMs]。
 * @param {Object} clip - parseSkeletonAsset 产出的 clip
 * @param {number} timeMs - 剪辑内时间（毫秒，调用方负责循环回绕）
 * @param {Map} restPose - createRestLocalPose 的结果
 * @returns {Map}
 */
export function sampleClip(clip, timeMs, restPose) {
  const pose = new Map();
  if (!clip) {
    for (const [boneId, value] of restPose) pose.set(boneId, { ...value });
    return pose;
  }
  const clamped = Math.max(0, Math.min(clip.durationMs, Number(timeMs) || 0));
  for (const boneId of restPose.keys()) {
    const rest = restPose.get(boneId);
    const keys = clip.tracks.get(boneId);
    if (!keys) {
      pose.set(boneId, { ...rest });
      continue;
    }
    const x = sampleField(keys, clamped, 'x', clip.loop === true, clip.durationMs);
    const y = sampleField(keys, clamped, 'y', clip.loop === true, clip.durationMs);
    const rot = sampleField(keys, clamped, 'rot', clip.loop === true, clip.durationMs);
    const sx = sampleField(keys, clamped, 'scaleX', clip.loop === true, clip.durationMs);
    const sy = sampleField(keys, clamped, 'scaleY', clip.loop === true, clip.durationMs);
    pose.set(boneId, {
      x: x === null ? rest.x : x,
      y: y === null ? rest.y : y,
      rot: rot === null ? rest.rot : rot,
      sx: sx === null ? rest.sx : sx,
      sy: sy === null ? rest.sy : sy
    });
  }
  return pose;
}

/**
 * 单骨世界变换组合（继承模式在此生效），结果写入 out（复用对象）。
 * @param {Object} bone - 骨骼定义（含 inherit）
 * @param {Object} local - 局部变换 { x, y, rot, sx, sy }
 * @param {Object|null} parent - 父骨世界变换
 * @param {Object} out - 写入目标 { x, y, rot, sx, sy, rad }
 */
function composeBoneWorldInto(bone, local, parent, out) {
  if (!parent) {
    out.x = local.x;
    out.y = local.y;
    out.rot = local.rot;
    out.sx = local.sx;
    out.sy = local.sy;
    out.rad = local.rot * DEG2RAD;
    return out;
  }
  const inherit = bone.inherit || 'normal';
  let x;
  let y;
  let rot;
  let sx;
  let sy;
  if (inherit === 'translationOnly') {
    // 只继承父级位移：局部偏移保持世界轴向
    x = parent.x + local.x;
    y = parent.y + local.y;
    rot = local.rot;
    sx = local.sx;
    sy = local.sy;
  } else if (inherit === 'noRotation') {
    // 继承父级位移+缩放，不继承父级旋转
    x = parent.x + local.x * parent.sx;
    y = parent.y + local.y * parent.sy;
    rot = local.rot;
    sx = parent.sx * local.sx;
    sy = parent.sy * local.sy;
  } else if (inherit === 'noScale') {
    // 继承父级位移+旋转，不继承父级缩放
    const parentRad = parent.rad;
    const cos = Math.cos(parentRad);
    const sin = Math.sin(parentRad);
    x = parent.x + (local.x * cos - local.y * sin);
    y = parent.y + (local.x * sin + local.y * cos);
    rot = parent.rot + local.rot;
    sx = local.sx;
    sy = local.sy;
  } else {
    const parentRad = parent.rad;
    const cos = Math.cos(parentRad);
    const sin = Math.sin(parentRad);
    x = parent.x + (local.x * cos - local.y * sin) * parent.sx;
    y = parent.y + (local.x * sin + local.y * cos) * parent.sy;
    rot = parent.rot + local.rot;
    sx = parent.sx * local.sx;
    sy = parent.sy * local.sy;
  }
  out.x = x;
  out.y = y;
  out.rot = rot;
  out.sx = sx;
  out.sy = sy;
  out.rad = rot * DEG2RAD;
  return out;
}

/**
 * 单骨世界变换组合（继承模式在此生效）。
 * @param {Object} bone - 骨骼定义（含 inherit）
 * @param {Object} local - 局部变换 { x, y, rot, sx, sy }
 * @param {Object|null} parent - 父骨世界变换
 * @returns {{x:number, y:number, rot:number, sx:number, sy:number, rad:number}}
 */
function composeBoneWorld(bone, local, parent) {
  return composeBoneWorldInto(bone, local, parent, {});
}

/**
 * 沿父链组合世界变换（skeleton.boneOrder 保证父先算）。
 *
 * 继承模式（bone.inherit，Spine Transform Mode 等价）决定本骨骼如何继承父级变换：
 *   normal         继承父级位移+旋转+缩放（默认，历史行为）
 *   noScale        继承父级位移+旋转，不继承父级缩放（父级缩放不改变本骨尺寸与子骨间距）
 *   noRotation     继承父级位移+缩放，不继承父级旋转（局部偏移不随父级旋转）
 *   translationOnly 只继承父级位移（局部偏移不随父级旋转/缩放）
 *
 * @returns {Map(boneId -> { x, y, rot, sx, sy, rad })} rad 为世界旋转弧度（渲染直用）
 */
export function composeWorldTransforms(skeleton, localPose) {
  const world = new Map();
  for (const boneId of skeleton.boneOrder) {
    const bone = skeleton.bones.get(boneId);
    const local = localPose.get(boneId) || { x: bone.x, y: bone.y, rot: bone.rot, sx: bone.scaleX, sy: bone.scaleY };
    const parent = bone.parent ? world.get(bone.parent) : null;
    world.set(boneId, composeBoneWorld(bone, local, parent));
  }
  return world;
}

/** 缺省局部姿态的复用草稿（composeWorldTransformsInto 内即时读即弃）。 */
const FALLBACK_LOCAL = { x: 0, y: 0, rot: 0, sx: 1, sy: 1 };

/**
 * composeWorldTransforms 的复用变体：世界变换 Map 与每骨对象跨帧复用，
 * 供 SkeletonComponent.getWorldPose 每帧重算时零分配。消费方须当帧读毕
 * （现有消费方：渲染器同帧读、IK 内部克隆后用——均满足）。
 * @param {Object} skeleton - parseSkeletonAsset 产物
 * @param {Map} localPose - 局部姿势
 * @param {Map} worldOut - 复用的世界变换 Map（boneId -> 对象，字段就地覆写）
 * @returns {Map} 同 worldOut
 */
export function composeWorldTransformsInto(skeleton, localPose, worldOut) {
  for (const boneId of skeleton.boneOrder) {
    const bone = skeleton.bones.get(boneId);
    let local = localPose.get(boneId);
    if (!local) {
      FALLBACK_LOCAL.x = bone.x;
      FALLBACK_LOCAL.y = bone.y;
      FALLBACK_LOCAL.rot = bone.rot;
      FALLBACK_LOCAL.sx = bone.scaleX;
      FALLBACK_LOCAL.sy = bone.scaleY;
      local = FALLBACK_LOCAL;
    }
    const parent = bone.parent ? worldOut.get(bone.parent) : null;
    let entry = worldOut.get(boneId);
    if (!entry) {
      entry = { x: 0, y: 0, rot: 0, sx: 1, sy: 1, rad: 0 };
      worldOut.set(boneId, entry);
    }
    composeBoneWorldInto(bone, local, parent, entry);
  }
  return worldOut;
}

/**
 * 从指定骨骼起重算其自身与全部后代的世界变换（原地更新 world Map）。
 * IK 迭代求解用：某骨局部朝向被改写后，其子孙的世界变换必须同步，
 * 否则下一轮 CCD 会拿旧的关节位置迭代而收敛到错误姿势。
 * @param {Object} skeleton - parseSkeletonAsset 产物
 * @param {Map} localPose - 局部姿势（Map boneId -> {x,y,rot,sx,sy}）
 * @param {Map} world - 世界变换（原地更新）
 * @param {string} boneId - 起算骨骼
 * @returns {Map} 同一个 world
 */
export function composeWorldTransformsFrom(skeleton, localPose, world, boneId) {
  const bone = skeleton.bones.get(boneId);
  if (!bone) return world;
  const local = localPose.get(boneId) || { x: bone.x, y: bone.y, rot: bone.rot, sx: bone.scaleX, sy: bone.scaleY };
  const parent = bone.parent ? world.get(bone.parent) : null;
  world.set(boneId, composeBoneWorld(bone, local, parent));
  for (const childId of bone.children || []) {
    composeWorldTransformsFrom(skeleton, localPose, world, childId);
  }
  return world;
}

/**
 * 挂图跟随模式的缩放系数（编辑器与运行时渲染器共用同一语义）：
 *   follow='bone'    —— 挂图跟随骨骼缩放，按形变强度 mix 部分跟随：
 *                       实际缩放 = 1 + mix × (骨骼世界缩放 − 1)；
 *                       mix=1（缺省）= 完全跟随（历史行为），mix=0.25 = 只变形一点点。
 *                       极端 squash/stretch 关键帧（如 0.11~2.75）不全额作用到图片，
 *                       避免「压成纸片/拉成面条」的观感。
 *   follow='noScale' —— 挂图不跟随骨骼缩放（返回 {1,1}）。
 * @param {string} [follow] - 槽位跟随模式
 * @param {Object} [boneWorld] - 骨骼世界变换 { sx, sy }
 * @param {number} [mix] - 形变强度 0~1（仅 follow='bone' 时生效；缺省 1）
 * @returns {{sx:number, sy:number}}
 */
export function followScaleFor(follow, boneWorld, mix = 1) {
  if (follow !== 'bone') return { sx: 1, sy: 1 };
  const ratio = Number.isFinite(Number(mix)) ? Math.max(0, Math.min(1, Number(mix))) : 1;
  const sx = boneWorld?.sx || 1;
  const sy = boneWorld?.sy || 1;
  return {
    sx: 1 + ratio * (sx - 1),
    sy: 1 + ratio * (sy - 1)
  };
}

/**
 * 一站式：静止姿态 → 采样 → 世界变换。
 * @param {Object} skeleton - parseSkeletonAsset 产物
 * @param {Object|null} clip - 剪辑（null=静止姿态）
 * @param {number} timeMs - 剪辑时间（毫秒）
 * @param {string|null} [formKey] - 方向形态键（应用骨骼方向静止覆盖；缺省正面基准）
 * @returns {{ local: Map, world: Map }}
 */
export function evaluateSkeletonPose(skeleton, clip, timeMs, formKey = null) {
  const rest = createRestLocalPose(skeleton, formKey);
  const local = sampleClip(clip, timeMs, rest);
  const world = composeWorldTransforms(skeleton, local);
  return { local, world };
}
