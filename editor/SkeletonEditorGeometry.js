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
 * SkeletonEditorGeometry.js - 骨骼编辑器画布几何纯函数
 *
 * 从 SkeletonEditor.js 抽出的可单测内核（无 DOM 依赖）：
 *   - 挂图跟随模式（follow）换算：挂图是否跟随所在骨骼的缩放
 *   - 骨骼长度末端世界坐标：length 只影响骨条视觉长度，不进变换矩阵
 *   - 挂点锚点世界坐标：与运行时 SkeletonRenderer 同一口径
 */

import { followScaleFor } from '../src/animation/SkeletonPose.js';

/**
 * 挂图锚点/偏移跟随模式的缩放系数（与运行时 SkeletonRenderer 同一口径）：
 *   follow='bone'    —— 挂图完全跟随骨骼变换（含缩放，用于 squash & stretch 压扁拉伸）
 *   follow='noScale' —— 挂图只跟随骨骼位置与旋转，不跟随缩放（缺省；拖骨骼缩放不让图片变形）
 * 注意：锚点与挂点偏移永远按「全额」骨骼缩放——图片位置始终钉在骨骼局部坐标上
 * （与装配态对齐一致）；「形变强度 followMix」只作用于图片自身形变（见 followDrawScale），
 * 不作用于位置，否则极端缩放关键帧下相邻部件会互相漂移脱离。
 * @param {string} [follow] - 槽位跟随模式
 * @param {Object} [boneWorld] - 骨骼世界变换 { x, y, rot, sx, sy }
 * @returns {{sx:number, sy:number}}
 */
export function followScale(follow, boneWorld) {
  if (follow === 'bone') return { sx: boneWorld?.sx || 1, sy: boneWorld?.sy || 1 };
  return { sx: 1, sy: 1 };
}

/**
 * 挂图绘制尺寸的缩放系数（= 锚点缩放 × 形变强度）：
 *   follow='bone' 时实际绘制缩放 = 1 + mix × (骨骼世界缩放 − 1)——
 *   mix=1（缺省）完全跟随；mix=0.25 只变形一点点，极端 squash/stretch
 *   关键帧不全额作用到图片。锚点位置仍按 followScale 全额跟随骨骼。
 * @param {string} [follow] - 槽位跟随模式
 * @param {Object} [boneWorld] - 骨骼世界变换 { sx, sy }
 * @param {number} [mix] - 形变强度 0~1（仅 follow='bone' 时生效；缺省 1）
 * @returns {{sx:number, sy:number}}
 */
export function followDrawScale(follow, boneWorld, mix = 1) {
  return followScaleFor(follow, boneWorld, mix);
}

/**
 * 骨骼长度末端世界坐标（Spine 式）：沿骨骼自身方向（世界 rot）的 length 末端。
 * length 只影响骨条视觉长度，不进入任何变换矩阵——拖它不会让挂图变形。
 * @param {Object} bone - 骨骼定义（用 length）
 * @param {Object} boneWorld - 骨骼世界变换 { x, y, rad, sx, sy }
 * @returns {{x:number, y:number}}
 */
export function boneLengthTipWorld(bone, boneWorld) {
  const length = Math.max(2, bone?.length || 0);
  return {
    x: boneWorld.x + Math.cos(boneWorld.rad) * length * (boneWorld.sx || 1),
    y: boneWorld.y + Math.sin(boneWorld.rad) * length * (boneWorld.sy || 1)
  };
}

/**
 * 按显式挂点偏移求世界锚点（挂点 = 骨骼原点 + 偏移，经骨骼旋转）。
 * 偏移永远按「全额」骨骼缩放（follow='bone' 时），形变强度不影响位置——
 * 保证动画任何时刻图片锚点与装配态对齐一致（相邻部件不漂移）。
 * @param {Object} boneWorld - 骨骼世界变换 { x, y, rad }
 * @param {Object} offset - 挂点偏移 { x, y }
 * @param {string} [follow] - 槽位跟随模式（noScale 时偏移不被骨骼缩放放大）
 * @returns {{x:number, y:number}}
 */
export function anchorWorldForOffset(boneWorld, offset, follow) {
  const scale = followScale(follow, boneWorld);
  const cos = Math.cos(boneWorld.rad);
  const sin = Math.sin(boneWorld.rad);
  const lx = (offset.x || 0) * scale.sx;
  const ly = (offset.y || 0) * scale.sy;
  return { x: boneWorld.x + lx * cos - ly * sin, y: boneWorld.y + lx * sin + ly * cos };
}
