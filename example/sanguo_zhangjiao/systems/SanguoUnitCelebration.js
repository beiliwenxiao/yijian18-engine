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
 * SanguoUnitCelebration.js - 黄巾单位入列/胜利欢呼演出（纯表现）
 *
 * - 村民被招募成黄巾信众：新入列实体做挥拳动作 + 头顶飘字「苍天已死、黄天当立」；
 * - 战斗胜利：场上全部己方存活士兵握拳挥舞 + 头顶飘字「胜利！胜利！」。
 *
 * 士兵/信众使用静态单图精灵，动作由 UnitGesture 程序化叠加；飘字走
 * scene.floatingTextManager（世界坐标，实体头顶）。纯表现、不改任何领域状态。
 */
import { playUnitGesture } from '../../../src/rendering/UnitGesture.js';

export const RECRUIT_SLOGAN = '苍天已死、黄天当立';
export const VICTORY_SHOUT = '胜利！胜利！';

function hashText(text) {
  const value = String(text ?? '');
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function headPointOf(entity) {
  const position = entity?.getComponent?.('transform')?.position;
  if (!position) return null;
  const x = Number(position.x);
  const y = Number(position.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const height = Number(entity.getComponent?.('sprite')?.height) || 40;
  return { x, y: y - height - 12 };
}

function addOverheadText(scene, entity, text, {
  color = '#ffe066',
  fontSize = 14,
  duration = 2.4,
  jitterX = 0,
  jitterY = 0
} = {}) {
  const manager = scene?.floatingTextManager || scene?.context?.presentation?.floatingTextManager;
  if (!manager?.add) return false;
  const point = headPointOf(entity);
  if (!point) return false;
  manager.add({
    x: point.x + jitterX,
    y: point.y + jitterY,
    text,
    color,
    fontSize,
    duration,
    velocity: { x: 0, y: -22 },
    fadeStart: 0.65
  });
  return true;
}

function isLivingRenderable(entity) {
  if (!entity || entity.isCorpse === true || entity.isDead === true || entity.isDying === true) return false;
  if (!entity.getComponent?.('transform')?.position || !entity.getComponent?.('sprite')) return false;
  return true;
}

/**
 * 新入列的黄巾信众：挥拳 + 头顶喊「苍天已死、黄天当立」。
 * @param {Object} scene
 * @param {Object|Object[]} entities
 * @param {{durationMs?:number, mark?:boolean}} [options]
 * @returns {number} 触发的实体数量
 */
export function celebrateRecruitedFollowers(scene, entities, { durationMs = 2600, mark = true } = {}) {
  const list = Array.isArray(entities) ? entities : [entities];
  let count = 0;
  for (const entity of list) {
    if (!isLivingRenderable(entity)) continue;
    if (mark && entity._recruitCheerDone === true) continue;
    playUnitGesture(entity, 'fist', durationMs);
    addOverheadText(scene, entity, RECRUIT_SLOGAN, {
      color: '#ffe066',
      fontSize: 14,
      duration: 2.4,
      jitterX: (count % 3 - 1) * 6,
      jitterY: -(count % 2) * 8
    });
    if (mark) entity._recruitCheerDone = true;
    count += 1;
  }
  return count;
}

/**
 * 判定己方存活士兵（军团信众/乡勇/将领；排除玩家本体、中立村民、NPC、载具等）。
 * @param {Object} entity
 * @returns {boolean}
 */
export function isPlayerSideSoldier(entity) {
  if (!isLivingRenderable(entity)) return false;
  // 士兵统一由 createEnemy 管线生成（type='enemy'）；玩家/载具/建筑/道具/NPC 不算士兵
  if (entity.type !== 'enemy') return false;
  if (entity.isSoulState === true) return false;
  const stats = entity.getComponent?.('stats');
  if (stats) {
    const alive = typeof stats.isAlive === 'function' ? stats.isAlive() !== false : (Number(stats.hp) || 0) > 0;
    if (!alive) return false;
  }
  const faction = String(entity.faction || '');
  const factionId = String(entity.factionId || '');
  return faction === 'ally'
    || factionId === 'yellow_turban'
    || factionId === 'player';
}

function collectPlayerSideSoldiers(scene) {
  const store = scene?.entityStore;
  if (!store) return [];
  const source = Array.isArray(store.all) ? store.all : (Array.isArray(store.enemies) ? store.enemies : []);
  const soldiers = [];
  for (const entity of source) {
    if (isPlayerSideSoldier(entity)) soldiers.push(entity);
  }
  // 稳定顺序（实体 id），保证阶段与抖动可复现
  soldiers.sort((a, b) => String(a?.id || '').localeCompare(String(b?.id || '')));
  return soldiers;
}

/**
 * 战斗胜利：全场己方存活士兵握拳挥舞 + 头顶飘字「胜利！胜利！」。
 * @param {Object} scene
 * @param {{durationMs?:number}} [options]
 * @returns {number} 触发的士兵数量
 */
export function celebrateBattleVictory(scene, { durationMs = 3600 } = {}) {
  const soldiers = collectPlayerSideSoldiers(scene);
  if (soldiers.length === 0) return 0;
  const startedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
  soldiers.forEach((entity, index) => {
    playUnitGesture(entity, 'cheer', durationMs, startedAt);
    const seed = hashText(entity.id || entity.name || index);
    addOverheadText(scene, entity, VICTORY_SHOUT, {
      color: '#ffe66b',
      fontSize: 13,
      duration: 2.2,
      jitterX: ((seed % 5) - 2) * 5,
      jitterY: -((seed % 3) * 7)
    });
  });
  return soldiers.length;
}

export default {
  RECRUIT_SLOGAN,
  VICTORY_SHOUT,
  celebrateRecruitedFollowers,
  celebrateBattleVictory,
  isPlayerSideSoldier
};
