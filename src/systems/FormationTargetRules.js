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
 * FormationTargetRules - 阵破后排目标解锁规则（模块 17）
 *
 * 只认军阵阵破（formationBreak / isFormationBroken），不做宽度/绕过几何判定：
 * 未阵破时，敌方后排目标（远程单位、后勤单位、主将大旗）不可被直接选中/攻击；
 * 阵破后（本队阵破或同阵营任一军阵阵破标记有效期内）解锁。
 */
import { isFormationBroken, resolveMemberUnitClass } from './FormationPool.js';

const REAR_TAGS = Object.freeze(['logistics', 'supply', 'rear', 'mainBanner']);

/** 是否后排关键目标（远程 / 后勤 / 主将大旗）。 */
export function isRearTarget(entity) {
  if (!entity) return false;
  if (entity.isMainBanner === true) return true;
  if (Array.isArray(entity.tags) && entity.tags.some(tag => REAR_TAGS.includes(tag))) return true;
  return resolveMemberUnitClass(entity) === 'ranged';
}

/** 阵营/归属侧键（与 NpcSquadSystem groupKey 的阵营段一致）。 */
export function resolveTargetSideKey(entity) {
  const groupKey = entity?.npcSquad?.groupKey;
  if (groupKey) return String(groupKey).split('|')[0];
  const member = entity?.getComponent?.('squadMember');
  return String(member?.armyId || entity?.armyId || entity?.factionId || entity?.faction || 'neutral');
}

/**
 * 后排目标是否仍被阵型保护（锁定不可攻击）。
 * @param {Object} attacker
 * @param {Object} target
 * @param {Object|null} npcSquadSystem
 * @param {number} [now=Date.now()]
 */
export function isRearTargetLocked(attacker, target, npcSquadSystem = null, now = Date.now()) {
  if (!attacker || !target || attacker === target) return false;
  if (!isRearTarget(target)) return false;
  const attackerSide = resolveTargetSideKey(attacker);
  const targetSide = resolveTargetSideKey(target);
  if (attackerSide !== 'neutral' && attackerSide === targetSide) return false;
  // 主将大旗：主将未阵亡（旗帜未倒下）前永久不可被攻击；主将阵亡倒旗后才可被攻击/夺取
  if (target.isMainBanner === true) return target.bannerFallen !== true;
  // 无编组系统（单测/未装配场景）不做锁定，避免误伤普通远程单位
  if (!npcSquadSystem) return false;
  if (npcSquadSystem.isSideBroken?.(targetSide, now) === true) return false;
  const squad = target?.npcSquad;
  if (squad) {
    if (isFormationBroken(squad, now)) return false;
    const big = squad.big;
    const qu = big?.qu;
    const bu = qu?.bu;
    if (isFormationBroken(big, now) || isFormationBroken(qu, now) || isFormationBroken(bu, now)) return false;
  }
  // 目标方已无前排护屏（近战/骑兵）时后排直接暴露，不再锁定
  if (typeof npcSquadSystem.hasSideScreen === 'function'
    && npcSquadSystem.hasSideScreen(targetSide) === false) {
    return false;
  }
  return true;
}

export default { isRearTarget, resolveTargetSideKey, isRearTargetLocked };
