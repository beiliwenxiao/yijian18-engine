/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-07
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

import { resolveMarkerRelation, isGeneralEntity } from './SceneHudUpdater.js';

/**
 * BattleInfoAdapter - 战场信息弹窗数据聚合（纯函数，2026-12-07 用户裁定）
 *
 * 军团战斗中（combatSystem.isInCombat 且军团有存活单位，与「军团战斗中」徽章同一判定）
 * 聚合当前战场敌我双方的战力 / 兵力 / 将领存活情况，供 BattleInfoPanel（屏幕中上部）渲染：
 * - 我方 = 玩家军团存活成员（squadMember.armyId = 军团 id；1 人 = 1 兵力，含入编武将——
 *   与 countAliveLegion 口径一致）+ 无 squadMember 的将领/玩家操控实体战力补录；
 * - 敌方 = 场上全部存活敌对实体（阵营关系经 resolveMarkerRelation 单源判定）；
 * - 将领：我方 = getLegionGenerals 实体列表（附身时含玩家）；敌方 = 敌对且 isGeneralEntity
 *   （库定义 isBoss / placement boss 标签）。三态：alive 存活 / downed 倒地 / dead 阵亡。
 *
 * 单实体战力公式（实时战力口径，与抽象战斗的因子链无关）：攻击 × 2 + 防御 + 生命 ÷ 10。
 * 阵型/克制加成已在实际伤害结算生效，不在此重复计入。
 */

/** 单实体战力：攻击 × 2 + 防御 + 生命 ÷ 10（无 stats 组件 = 0）。 */
export function entityBattlePower(entity) {
  const stats = entity?.getComponent?.('stats');
  if (!stats) return 0;
  return Math.round(
    (Number(stats.attack) || 0) * 2
    + (Number(stats.defense) || 0)
    + (Number(stats.maxHp) || Number(stats.hp) || 0) / 10
  );
}

/** 实体显示名（name 组件 name/displayName → 实体 name → id 尾段）。 */
export function entityDisplayName(entity) {
  const nameComponent = entity?.getComponent?.('name');
  const raw = nameComponent?.name || nameComponent?.displayName || entity?.name || '';
  const text = String(raw).trim();
  if (text) return text;
  const id = String(entity?.id || '');
  const tail = id.split(/[.:_-]/).filter(Boolean).pop();
  return tail || '将领';
}

/** 将领存活三态：阵亡（isDead/isDying）> 倒地（isDowned）> 存活。 */
export function generalState(entity) {
  if (!entity) return 'dead';
  if (entity.isDead === true || entity.isDying === true) return 'dead';
  if (entity.isDowned === true) return 'downed';
  return 'alive';
}

/**
 * 聚合战场快照；非军团战斗中（未接战 / 军团无存活单位）返回 null（弹窗隐藏）。
 * @param {Object} input
 * @param {Array<Object>} input.entities - 场景实体集（entityStore.all）
 * @param {Object|null} input.playerEntity - 当前操控实体（阵营关系参照方）
 * @param {string} input.legionId - 玩家军团 id（companionRule.armyId）
 * @param {Array<Object>} input.generalEntities - 我方将领实体列表（scene.getLegionGenerals）
 * @param {boolean} input.inCombat - 战斗中（combatSystem.isInCombat）
 * @param {boolean} input.armyAlive - 军团有存活单位（armyCommandFlow.hasAliveUnits）
 * @returns {null|{
 *   friendly: {power:number, troops:number, generals:Array<{name:string,state:string}>},
 *   enemy: {power:number, troops:number, generals:Array<{name:string,state:string}>}
 * }}
 */
export function buildBattleSnapshot({
  entities = [],
  playerEntity = null,
  legionId = '',
  generalEntities = [],
  inCombat = false,
  armyAlive = false
} = {}) {
  if (inCombat !== true || armyAlive !== true) return null;

  let friendlyTroops = 0;
  let friendlyPower = 0;
  let enemyTroops = 0;
  let enemyPower = 0;
  const enemyGenerals = [];
  /** 已计战力实体 id 集（将领去重：军团在册将领扫一遍已计入，无 squadMember 的将领/玩家补录） */
  const countedIds = new Set();

  for (const entity of entities) {
    if (!entity || entity.isDead === true || entity.isDying === true) continue;
    const relation = resolveMarkerRelation(entity, playerEntity, legionId);
    const id = String(entity.id ?? '');
    if (relation === 'self') {
      // 兵力口径 = 人数（含入编军团的武将将领，与 countAliveLegion 一致）
      friendlyTroops += 1;
      friendlyPower += entityBattlePower(entity);
      countedIds.add(id);
    } else if (relation === 'hostile') {
      enemyTroops += 1;
      enemyPower += entityBattlePower(entity);
      if (isGeneralEntity(entity)) {
        enemyGenerals.push({ name: entityDisplayName(entity), state: generalState(entity) });
      }
    }
    // ally/neutral 不进战场态势：兵力徽章口径 = 军团（§14 一张名册），同盟军另有阵营语义
  }

  // 我方将领名单（显示层；无 squadMember 的将领/玩家操控实体战力在此补录，按 id 去重）
  const friendlyGenerals = [];
  for (const entity of generalEntities) {
    if (!entity) continue;
    const id = String(entity.id ?? '');
    const state = generalState(entity);
    if (id && countedIds.has(id)) {
      friendlyGenerals.push({ name: entityDisplayName(entity), state });
      continue;
    }
    if (id) countedIds.add(id);
    if (state !== 'dead') friendlyPower += entityBattlePower(entity);
    friendlyGenerals.push({ name: entityDisplayName(entity), state });
  }

  return {
    friendly: { power: friendlyPower, troops: friendlyTroops, generals: friendlyGenerals },
    enemy: { power: enemyPower, troops: enemyTroops, generals: enemyGenerals }
  };
}

export default { buildBattleSnapshot, entityBattlePower, entityDisplayName, generalState };
