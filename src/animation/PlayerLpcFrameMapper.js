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
 * PlayerLpcFrameMapper —— 整帧角色模式的状态映射器（LPC 素材）。
 *
 * ## 与部件骨骼模式的区别
 *   部件模式（PlayerSkeletonStateMapper）：按状态切「骨骼剪辑」，各槽位挂部件图。
 *   整帧模式（本文件）：角色是一整张 64×64 像素帧，按状态切「帧矩形列表 + 帧率」，
 *   写进 slot 覆盖层（setSlotOverride 的 frames/fps），SkeletonComponent 自动循环推进帧游标。
 *
 * ## 事实源：meta.clipFrames
 *   资产内 meta.clipFrames[clipName] = { fps, action, dirs: {down,left,up,right} → frames }
 *   —— 剪辑名是唯一事实源，引擎 mapper 与编辑器预览读同一份表：
 *     - 连续状态：按朝向选剪辑名（idle_down / walk_side / walk_SE …）
 *     - 离散剪辑：外部 playClip('attack') 之类，直接用该剪辑的帧表
 *
 * ## 方向
 *   LPC 只有 4 方向（up / left / down / right），左右是**独立手绘帧**（不是镜像），
 *   因此整帧模式不使用 sprite.flipX 表达朝向：
 *     down→down、left→left、right→right、up→up、
 *     斜前（SE/SW）→down、斜后（NE/NW）→up（引擎斜向回退语义一致）。
 */

import { resolveDirectionKey } from './SkeletonDirection.js';
import { resolveActionClip } from './AnimationActionResolver.js';

/** 引擎朝向 → LPC 4 方向。 */
const DIRECTION_MAP = {
  down: 'down',
  side: 'right',
  up: 'up',
  SE: 'down',
  SW: 'down',
  NE: 'up',
  NW: 'up'
};

/** 受击保持窗口（毫秒）：整帧帧表无剪辑时长，用固定窗口播放 hurt 后回归连续状态。 */
const HURT_HOLD_MS = 300;

/** 连续状态 → 剪辑名（与旧部件 mapper 的命名约定一致）。 */
const IDLE_CLIPS = {
  down: 'idle_down', side: 'idle_side', up: 'idle_up',
  SE: 'idle_SE', SW: 'idle_SW', NE: 'idle_NE', NW: 'idle_NW'
};
const WALK_CLIPS = {
  down: 'walk_down', side: 'walk_side', up: 'walk_up',
  SE: 'walk_SE', SW: 'walk_SW', NE: 'walk_NE', NW: 'walk_NW'
};

/** 离散剪辑（非连续状态）→ 连续状态不再干预的剪辑名白名单（其余剪辑视为离散动作）。 */
const CONTINUOUS_CLIPS = new Set([
  ...Object.values(IDLE_CLIPS),
  ...Object.values(WALK_CLIPS)
]);

/**
 * 创建整帧模式的状态映射器。
 * @param {Object} entity 实体（读 sprite/状态）
 * @returns {(skeletonComponent: Object) => void} stateHook
 */
export function createPlayerLpcFrameMapper(entity) {
  let lastKey = '';

  return (skeletonComponent) => {
    const asset = skeletonComponent?.skeletonAsset;
    const clipFrames = asset?.meta?.clipFrames;
    if (!clipFrames) return;
    const sprite = entity?.getComponent?.('sprite');
    if (!sprite) return;
    const rawDirection = sprite.direction || 'down';

    // 坐/躺姿态（场景坐/躺按钮置位 entity._posture）：移动/跳跃即自动起身（与部件模式同语义）。
    // 跳跃起身直接由跳跃剪辑接管（清除未完成的起身过渡），移动起身走 stand_from_* 过渡。
    if (entity?._jumping === true) entity._postureStandFrom = '';

    // 动作：离散剪辑优先（外部 playClip 触发），否则按连续状态选待机/行走/攀爬/跳跃/格挡/坐躺剪辑。
    // 攀爬（entity._climbing，ClimbSystem 置位）：硬状态，覆盖连续剪辑——
    //   优先级与部件模式 mapper 一致（攀爬 > 跳跃 > 受击 > 起身 > 格挡 > 坐/躺 > 行走 > 待机）；
    //   climb_back 用整帧资产的 8 向攀爬帧表，攀爬结束后从 climb_back 回归行走/待机。
    // 跳跃（entity._jumping，JumpSystem 置位）：硬状态，覆盖连续剪辑——
    //   整帧资产单一 jump 剪辑（meta.clipFrames.jump.dirs 8 向独立帧表），方向由下方 dirKey 选择；
    //   落地（_jumping 清除）后 jump 视为可覆盖剪辑，自然回归行走/待机。
    const key = resolveDirectionKey(rawDirection);
    let clip = skeletonComponent.currentClip;
    const jumping = entity?._jumping === true;
    const climbing = entity?._climbing === true;
    const blocking = entity?._blocking === true;
    const walking = sprite.isWalking === true && sprite.isStopping !== true;
    // 剪辑名统一经 AnimationActionResolver（与部件模式同回退链：
    // walk_SE 缺失 → walk_down → 裸 walk）；帧表缺失的动作（整帧资产未提供该动作）视为不可用。
    const resolveFrameClip = name => {
      const resolved = resolveActionClip(asset, name, rawDirection)?.clip;
      return resolved && clipFrames[resolved] ? resolved : '';
    };
    // 移动自动起身：把坐/躺姿态切成 stand_from_* 过渡（帧表缺失则直接回连续状态）
    if (entity?._posture && (jumping || walking)) {
      const posture = entity._posture;
      entity._posture = '';
      if (!jumping) {
        const standClip = resolveFrameClip(`stand_from_${posture}`);
        if (standClip) {
          entity._postureStandFrom = posture;
          entity._postureStandStartedAt = performance.now();
          entity._postureStandDurationMs = posture === 'lie' ? 640 : 480;
        }
      }
    }
    // 坐/躺姿态与受击（CombatSystem 写 entity._hurtAt）：
    // 缺帧表的整帧资产自然回退连续状态，零回归。
    const posture = entity?._posture === 'sit' || entity?._posture === 'lie' ? entity._posture : '';
    const hurtClip = Number(entity?._hurtAt) > 0 && performance.now() - Number(entity._hurtAt) < HURT_HOLD_MS
      ? resolveFrameClip('hurt') : '';
    const postureClip = posture ? resolveFrameClip(posture) : '';
    const blockClip = blocking ? resolveFrameClip('block') : '';
    // 起身过渡（_postureStandFrom）：stand_from_sit/stand_from_lie 系列播到过渡结束；
    // 期间场景抑制移动输入，避免 walk 打断。
    const standFrom = entity?._postureStandFrom === 'sit' || entity?._postureStandFrom === 'lie'
      ? entity._postureStandFrom
      : '';
    const standDurationMs = Number(entity?._postureStandDurationMs) || 0;
    const standActive = Boolean(standFrom) && standDurationMs > 0
      && performance.now() - (Number(entity._postureStandStartedAt) || 0) < standDurationMs;
    if (standFrom && !standActive) entity._postureStandFrom = '';
    const standClip = standActive ? resolveFrameClip(`stand_from_${standFrom}`) : '';

    let desired = '';
    if (climbing || jumping) desired = climbing ? 'climb_back' : 'jump';
    else if (hurtClip) desired = hurtClip;
    else if (standClip) desired = standClip;
    else if (blockClip) desired = blockClip;
    else if (postureClip) desired = postureClip;
    else {
      const action = walking ? 'walk' : 'idle';
      desired = resolveActionClip(asset, action, rawDirection)?.clip || (action === 'walk' ? 'walk_down' : 'idle_down');
    }

    // 连续状态可接管当前剪辑：连续剪辑 / 跳跃·攀爬解除 / 本映射器写入的受击·起身·格挡·坐躺剪辑；
    // 外部离散动作（attack/gather 等 playClip 触发）保持不动，由调用系统自行收尾。
    const managed = !clip || CONTINUOUS_CLIPS.has(clip)
      || clip === 'jump' || clip === 'climb_back'
      || clip === hurtClip || clip === standClip || clip === postureClip
      || /^block(_|$)/.test(clip) || /^stand_from_/.test(clip);
    if (managed && desired !== clip) {
      clip = desired;
      if (clip !== skeletonComponent.currentClip) skeletonComponent.playClip?.(clip);
    }

    const entry = clipFrames[clip];
    if (!entry) return;
    // 方向：side 需按实际朝向选 left/right（左右是独立手绘帧，不做镜像）；
    // 8 向素材优先用自身的斜向帧表（SE/SW/NE/NW），缺斜向帧时回退到 4 向映射。
    const dirKey = key === 'side'
      ? (String(sprite.direction || 'down') === 'left' ? 'left' : 'right')
      : key;
    const frames = entry.dirs?.[dirKey] || entry.dirs?.[DIRECTION_MAP[key]];
    if (!Array.isArray(frames) || frames.length === 0) return;

    const signature = `${clip}|${dirKey}`;
    if (signature === lastKey) return;

    lastKey = signature;
    // 覆盖层是持久合并（undefined 不清旧字段）：跳跃写入的 loop:false / keepFrameRatio:true
    // 会残留到后续所有剪辑——非跳跃分支必须显式写回，否则跳过一次后所有动作只播一轮就冻在末帧。
    // 跳跃/受击/坐躺是单次剪辑（播完停末帧）；其中跳跃切帧表按比例保留游标（不重播起跳动作）。
    const oneShot = clip === 'jump' || clip === hurtClip || clip === postureClip || clip === standClip;
    skeletonComponent.setSlotOverride?.('frame', {
      frames,
      fps: entry.fps,
      loop: !oneShot,
      keepFrameRatio: clip === 'jump'
    });
    // 整帧模式的左右由 LPC 帧本身表达，不再使用整体镜像
    if (sprite.flipX !== false) sprite.flipX = false;
  };
}

export default createPlayerLpcFrameMapper;
