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

    // 动作：离散剪辑优先（外部 playClip 触发），否则按连续状态选待机/行走/攀爬/跳跃/格挡剪辑。
    // 攀爬（entity._climbing，ClimbSystem 置位）：硬状态，覆盖连续剪辑——
    //   优先级与部件模式 mapper 一致（攀爬 > 跳跃 > 格挡 > 行走 > 待机）；
    //   climb_back 用整帧资产的 8 向攀爬帧表，攀爬结束后从 climb_back 回归行走/待机。
    // 跳跃（entity._jumping，JumpSystem 置位）：硬状态，覆盖连续剪辑——
    //   整帧资产单一 jump 剪辑（meta.clipFrames.jump.dirs 8 向独立帧表），方向由下方 dirKey 选择；
    //   落地（_jumping 清除）后 jump 视为可覆盖剪辑，自然回归行走/待机。
    const key = resolveDirectionKey(sprite.direction || 'down');
    let clip = skeletonComponent.currentClip;
    const jumping = entity?._jumping === true;
    const climbing = entity?._climbing === true;
    const blocking = entity?._blocking === true;
    if (!clip || CONTINUOUS_CLIPS.has(clip)
      || (clip === 'jump' && !jumping)
      || (clip === 'climb_back' && !climbing)) {
      if (climbing || jumping) {
        clip = climbing ? 'climb_back' : 'jump';
      } else {
        // 剪辑名统一经 AnimationActionResolver（与部件模式同回退链：
        // walk_SE 缺失 → walk_down → 裸 walk）；解析不出保留旧兜底名。
        // 格挡（entity._blocking）优先取 block 帧表，整帧资产没有 block 时回退行走/待机。
        const action = (sprite.isWalking === true && sprite.isStopping !== true) ? 'walk' : 'idle';
        let resolved = resolveActionClip(asset, action, sprite.direction || 'down')?.clip;
        if (blocking) {
          resolved = resolveActionClip(asset, 'block', sprite.direction || 'down')?.clip || resolved;
        }
        clip = resolved || (action === 'walk' ? 'walk_down' : 'idle_down');
      }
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
    skeletonComponent.setSlotOverride?.('frame', clip === 'jump'
      // 跳跃：非循环（播完停末帧，不再循环起跳动作）；空中换向切帧表按比例保留游标（不重播起跳）
      ? { frames, fps: entry.fps, loop: false, keepFrameRatio: true }
      : { frames, fps: entry.fps, loop: true, keepFrameRatio: false });
    // 整帧模式的左右由 LPC 帧本身表达，不再使用整体镜像
    if (sprite.flipX !== false) sprite.flipX = false;
  };
}

export default createPlayerLpcFrameMapper;
