/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * FactionRules.js
 * 阵营敌我规则 - 全引擎统一的敌对判定单一来源。
 *
 * 消费方：
 * - AISystem（索敌/敌对缓存）
 * - CombatSystem（AOE/直线/烈焰掌伤害与治疗过滤，替代历史硬编码 e.type !== 'enemy'）
 * - EnemySkillDirector（敌人编排技能的目标有效性）
 * - EntityRenderer2D（头顶血条分色：isHostileUnit = isHostileFaction(playerEntity, entity)，
 *   由 BaseGameScenePresentation 注入；敌对恒红、友方按血量渐变）
 *
 * 规则要点：
 * - canonical 战役单位（battleParticipant 标签）按 factionId 判敌我；
 * - 普通单位按 legacy faction/type 规则；
 * - 友方阵营（faction 'friendly'，如 S09 粮仓哨兵）不构成任何人的敌对目标，
 *   与近战锁定/军团结算的 e.faction !== 'friendly' 过滤保持一致，
 *   玩家 AOE 与敌方技能都不应误伤这类剧情守卫。
 */

const hasTag = (entity, tag) => Array.isArray(entity?.tags) && entity.tags.includes(tag);

/**
 * 友好势力对（2026-12-10 用户裁定）：不加入黄巾=玩家自建势力（player_faction），
 * 与黄巾军默认友好=友军。双侧对称； factionId 命中任一对即互为友军——
 * canonical battleParticipant 按 factionId 不等判敌对之前，先过本表。
 * 反叛（factionBetrayed 标签，2026-12-12 批次 A）豁免本表：isHostileFaction 见
 * betrayalInvolved 分支——叛离者与黄巾按参战阵营判敌对（独立线与反叛线共用
 * player_faction，不能靠表内剔除区分）。
 */
export const FRIENDLY_FACTION_PAIRS = Object.freeze([
  Object.freeze(['player_faction', 'yellow_turban'])
]);

/** 双方 factionId 是否构成友好势力对（任一侧缺失 factionId 不判定）。 */
export function isFriendlyFactionPair(factionIdA, factionIdB) {
  const a = factionIdA != null ? String(factionIdA) : '';
  const b = factionIdB != null ? String(factionIdB) : '';
  if (!a || !b) return false;
  return FRIENDLY_FACTION_PAIRS.some(([left, right]) =>
    (a === left && b === right) || (a === right && b === left));
}

/** 战场障碍的敌对关系：攻方 factionId 在障碍的 obstacleHostileFactionIds 名单内才视为敌对。 */
const isObstacleHostileTo = (entity, candidate) => (
  Array.isArray(candidate?.obstacleHostileFactionIds)
  && candidate.obstacleHostileFactionIds.includes(entity?.factionId)
);

/** canonical 战役单位只攻击其他参战阵营；普通敌人继续使用 legacy faction/type 规则。 */
export function isHostileTarget(entity, candidate) {
  if (candidate === entity || candidate?.isDead || candidate?.isDying || candidate?.isSoulState) return false;
  // 剧情倒地（如 S02 救援昏倒）：敌人不再索敌，避免剧情演出被击杀流程打断。
  if (candidate?.plotDowned) return false;
  // 载具乘员（骑乘中）：受载具保护不单独成为目标——攻击落点归载具/建筑本体
  // （如营寨箭塔：塔体吃伤害、乘员免受直接索敌，塔毁弹员后再回到普通目标池）。
  if (candidate.hasComponent?.('rider')) return false;
  // 玩家随行运输车：只由敌方单位攻击；玩家/友军的 AOE 与点选均不可伤害。
  if (candidate?.playerConvoy === true) {
    if (entity?.type === 'player' || entity?.faction === 'ally') return false;
    if (hasTag(entity, 'battleParticipant') || hasTag(entity, 'battleIntervenor')) {
      return !!entity.factionId && !!candidate.factionId
        && entity.factionId !== candidate.factionId;
    }
    return entity?.faction === 'enemy';
  }
  // 营地防御工事（camp-building-plan.md M3：栅栏/营门/箭塔，campDefense 标记）：
  // 敌方军团的合法攻击目标（围城惯例——营门是天然突破口，索敌加权见 AISystem）；
  // 友方/玩家阵营不将其视为敌对。**已摧毁工事退出目标池**（摧毁态是索敌语义，
  // 不进 isHostileFaction 的纯阵营关系判定）。
  if (candidate?.campDefense === true) {
    if (entity.faction !== 'enemy') return false;
    const building = candidate.getComponent?.('building');
    return building?.destroyed !== true;
  }
  // 战场障碍（S10 拒马在战役场景里的实体，battleObstacle 标记）：只对 obstacleHostileFactionIds
  // 里的阵营构成攻击目标（己方与玩家不误伤，也不计入战役参战人数）；已摧毁的障碍退出目标池。
  if (candidate?.battleObstacle === true) {
    return isObstacleHostileTo(entity, candidate)
      && candidate.getComponent?.('building')?.destroyed !== true;
  }
  return isHostileFaction(entity, candidate)
    // 休眠单位（placement aiActive:false / deactivateAI，待剧情激活）：激活前不构成任何人的
    // 敌对目标——否则友方 AI 会在剧情开战前就近攻击到场待命的敌人（如 S02 问罪现场的县兵）。
    && candidate?.aiActive !== false;
}

/**
 * 阵营敌对关系判定（纯关系，不含激活/剧情/倒地等**索敌状态守卫**）：
 * 「这单位的势力与我这方是否敌对」的身份判定，供头顶血条分色（2026-12-06 用户裁定：
 * 敌对势力血条恒红）等表现层敌我识别使用——休眠待命的县兵仍是敌对势力，只是暂时
 * 不索敌；索敌/伤害有效性继续走 isHostileTarget（含状态守卫）。
 */
export function isHostileFaction(entity, candidate) {
  if (!entity || !candidate || candidate === entity) return false;
  if (candidate?.isDead || candidate?.isDying) return false;
  // 营地防御工事（camp-building-plan.md M3）：敌方军团的合法攻击目标；
  // 友方/玩家阵营不将其视为敌对。
  if (candidate?.campDefense === true) return entity.faction === 'enemy';
  // 战场障碍（battleObstacle 标记）：仅对 obstacleHostileFactionIds 里的阵营敌对。
  if (candidate?.battleObstacle === true) return isObstacleHostileTo(entity, candidate);
  // 友方阵营守卫（faction friendly）：对任何施法者/攻击者都非敌对。
  if (candidate?.faction === 'friendly') return false;
  // 友好势力对（2026-12-10 自建势力⇄黄巾默认友军）：优先于 battleParticipant 的
  // factionId 不等判定——不同阵营不等于敌对。反叛豁免（2026-12-12 批次 A）：
  // 叛离黄巾（factionBetrayed 标签）后与黄巾参战单位互为敌对，友好对不再生效。
  const betrayalInvolved = hasTag(entity, 'factionBetrayed') || hasTag(candidate, 'factionBetrayed');
  if (!betrayalInvolved && isFriendlyFactionPair(entity?.factionId, candidate?.factionId)) return false;
  // battleIntervenor（亲自介入围城者）与参战者同按 factionId 判敌对（与 isHostileTarget
  // 的 playerConvoy 分支口径一致）。
  if (hasTag(entity, 'battleParticipant') || hasTag(entity, 'battleIntervenor')) {
    const candidateParticipates = hasTag(candidate, 'battleParticipant')
      || hasTag(candidate, 'battleIntervenor');
    return candidateParticipates
      && !!entity.factionId
      && !!candidate.factionId
      && entity.factionId !== candidate.factionId;
  }
  if (candidate?.faction === entity.faction) return false;
  if (entity.faction === 'enemy' && candidate?.type !== 'player' && candidate?.faction !== 'ally') return false;
  if (entity.faction === 'ally' && candidate?.type !== 'enemy') return false;
  return true;
}

export default { isHostileTarget, isHostileFaction, isFriendlyFactionPair, FRIENDLY_FACTION_PAIRS };
