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

import { EquipmentComponent } from '../ecs/components/EquipmentComponent.js';

const clone = value => (value == null ? value : JSON.parse(JSON.stringify(value)));

function mergeStats(baseStats = {}, hero = null) {
  const combat = hero?.combatStats && typeof hero.combatStats === 'object' ? hero.combatStats : {};
  return {
    ...clone(baseStats || {}),
    ...clone(combat),
    attributes: {
      ...(baseStats?.attributes && typeof baseStats.attributes === 'object' ? baseStats.attributes : {}),
      ...(hero?.stats && typeof hero.stats === 'object' ? hero.stats : {})
    }
  };
}

/**
 * 把 hero.* 的角色表现/战斗字段合并到 enemies 定义。
 *
 * enemies 继续承载关卡AI、掉落、尸体、攻击动作与部署覆盖；hero 承载跨场景
 * 复用的六维、技能、头像/立绘、骨骼与初始装备。关卡 overrides 最后应用，
 * 因此剧情需要的临时面板/尺寸仍可覆盖英雄基础值。
 *
 * @param {Object} enemyDefinition - 敌人/士兵内容定义
 * @param {Object|null} hero - 关联的 hero 定义
 * @returns {Object} 可交给 EntityFactory 的定义副本
 */
export function mergeHeroCharacterDefinition(enemyDefinition, hero = null) {
  if (!enemyDefinition || typeof enemyDefinition !== 'object') return enemyDefinition;
  if (!hero) return { ...enemyDefinition };
  const visual = hero.visual && typeof hero.visual === 'object' ? hero.visual : {};
  const sprite = enemyDefinition.sprite && typeof enemyDefinition.sprite === 'object'
    ? enemyDefinition.sprite
    : {};
  const heroSprite = hero.sprite && typeof hero.sprite === 'object' ? hero.sprite : {};
  const skillIds = Array.isArray(hero.skillIds)
    ? hero.skillIds.map(id => String(id || '').trim()).filter(Boolean).slice(0, 3)
    : null;
  return {
    ...enemyDefinition,
    name: hero.name || enemyDefinition.name,
    level: Number(hero.level) > 0 ? hero.level : enemyDefinition.level,
    factionId: hero.factionId || enemyDefinition.factionId,
    heroId: hero.id,
    // unitId 是战略兵种（unit.spear 等）；场景 unitClass 由调用方按
    // unitTypes[unitId].class 解析后写入，不能把战略 ID 直接当 melee/ranged。
    imageId: hero.imageId || enemyDefinition.imageId || null,
    assetId: hero.assetId || hero.imageId || enemyDefinition.assetId || null,
    avatar: hero.avatar || enemyDefinition.avatar || null,
    dialogueAvatar: hero.dialogueAvatar || enemyDefinition.dialogueAvatar || null,
    portraitImage: hero.portraitImage || enemyDefinition.portraitImage || null,
    detailImage: hero.detailImage || enemyDefinition.detailImage || null,
    ...(skillIds ? { skills: skillIds } : {}),
    stats: mergeStats(enemyDefinition.stats, hero),
    sprite: {
      ...clone(sprite),
      ...clone(heroSprite),
      ...(Number(visual.width) > 0 ? { width: Number(visual.width) } : {}),
      ...(Number(visual.height) > 0 ? { height: Number(visual.height) } : {})
    },
    initialEquipment: clone(hero.initialEquipment || enemyDefinition.initialEquipment || {})
  };
}

/**
 * 用存档中的完整装备表替换英雄当前装备，并按前后加成差量更新 live 面板。
 *
 * `EquipmentComponent.loadEquipment` 只遍历存档里出现的槽位（合并语义），
 * 因此整表恢复前必须先清空全部槽位，否则已卸下的初始武器会在读档后复活。
 * 英雄工厂已把初始装备加成计入攻击/防御/生命，禁止再次全量叠加。
 *
 * @param {Object} entity - 含 equipment/stats 组件的实体
 * @param {Object} equipmentData - 各槽位完整物品或 definitionId 快照
 * @param {Object} [options]
 * @param {Object|null} [options.equipmentSystem] - 提供 updateEntityStats 的装备系统
 * @param {Function|null} [options.resolveItemDefinition] - definitionId 解析器
 * @returns {{ok:boolean, code?:string}}
 */
export function restoreHeroEquipment(entity, equipmentData, {
  equipmentSystem = null,
  resolveItemDefinition = null
} = {}) {
  if (!entity || typeof entity.getComponent !== 'function') {
    return { ok: false, code: 'entityRequired' };
  }
  if (!equipmentData || typeof equipmentData !== 'object') {
    return { ok: false, code: 'equipmentDataRequired' };
  }
  let equipment = entity.getComponent('equipment') || null;
  if (!equipment) {
    equipment = new EquipmentComponent({ equipment: {} });
    entity.addComponent?.(equipment);
  }
  if (typeof resolveItemDefinition === 'function') {
    equipment.setDefinitionResolver?.(definitionId => resolveItemDefinition(definitionId));
  }
  const previousBonus = typeof equipment.getBonusStats === 'function'
    ? equipment.getBonusStats()
    : null;
  if (previousBonus && typeof equipmentSystem?.updateEntityStats !== 'function') {
    // 不允许只换装备不结算属性：否则面板与实际装备永久不一致。
    return { ok: false, code: 'equipmentSystemUpdateRequired' };
  }
  const previousSlots = { ...(equipment.slots || {}) };
  for (const slotType of Object.keys(equipment.slots || {})) {
    equipment.slots[slotType] = null;
  }
  try {
    equipment.loadEquipment?.(equipmentData);
  } catch (error) {
    // 定义缺失等错误不能留下半张装备表；恢复原槽位与加成后把明确错误交给调用方。
    for (const [slotType, item] of Object.entries(previousSlots)) {
      equipment.slots[slotType] = item;
    }
    equipment.recalculateBonusStats?.();
    return {
      ok: false,
      code: 'equipmentLoadFailed',
      message: error?.message || String(error)
    };
  }
  if (previousBonus) equipmentSystem.updateEntityStats(entity, previousBonus);
  return { ok: true };
}

/** 英雄战略兵种 → 场景近战/远程分类；骑兵等尚无场景分类时返回空串。 */
export function resolveHeroUnitClass(hero, unitTypeRegistry = null) {
  const unitType = hero?.unitId && unitTypeRegistry?.get?.(hero.unitId);
  return unitType?.class === 'melee' || unitType?.class === 'ranged' ? unitType.class : '';
}

/** 从内容库解析敌人定义关联的武将；显式 heroId 优先，其次 leaderHeroId。 */
export function resolveHeroForEnemyDefinition(gameLoader, definition = null) {
  if (!definition) return null;
  const heroes = gameLoader?.getRegistry?.('heroes') || null;
  if (!heroes?.get) return null;
  const heroId = definition.heroId || definition.leaderHeroId || null;
  return heroId ? (heroes.get(String(heroId)) || null) : null;
}

/**
 * 应用英雄角色专有字段：固有技能、装备与定义解析器。
 * 幂等：同一个实体只初始化一次初始装备；后续读档装备恢复不会被覆盖。
 */
export function applyHeroCharacterComponents(entity, hero = null, options = {}) {
  if (!entity || !hero) return entity;
  entity.heroId = hero.id || entity.heroId || null;
  entity.heroDefinition = hero;
  const skillIds = Array.isArray(hero.skillIds)
    ? hero.skillIds.map(id => String(id || '').trim()).filter(Boolean)
    : [];
  entity.availableSkillIds = [...new Set([...(entity.availableSkillIds || []), ...skillIds])];
  if (!entity.skillIds) entity.skillIds = skillIds.slice(0, 3);

  // 玩家操控的武将：固有技能直接装入三槽快捷栏与 CombatComponent；
  // AI 的 attackActions 仍由 EnemySkillDirector 按敌人定义独立驱动。
  const combat = entity.getComponent?.('combat');
  if (combat && skillIds.length > 0) {
    const registry = options.skillRegistry || null;
    combat.skillLoadout = skillIds.slice(0, 3);
    combat.skills = [];
    combat.skillCooldowns?.clear?.();
    for (const skillId of skillIds.slice(0, 3)) {
      const definition = registry?.get?.(skillId) || null;
      if (!definition) continue;
      const view = typeof definition.resolveVariant === 'function'
        ? definition.resolveVariant(null)
        : definition;
      combat.addSkill?.({
        id: view.id || skillId,
        name: view.name || skillId,
        description: view.description || '',
        type: view.category,
        category: view.category,
        targeting: view.targeting,
        ...(view.params || {}),
        manaCost: view.costs?.mp || 0,
        staminaCost: view.costs?.stamina || 0,
        effectType: view.vfx?.effect || view.id || skillId
      });
    }
  }

  let equipment = entity.getComponent?.('equipment') || null;
  if (!equipment) {
    equipment = new EquipmentComponent({ equipment: {} });
    entity.addComponent?.(equipment);
  }
  if (typeof options.resolveItemDefinition === 'function') {
    equipment.setDefinitionResolver?.(definitionId => options.resolveItemDefinition(definitionId));
  }
  if (entity._heroInitialEquipmentApplied === true) return entity;
  entity._heroInitialEquipmentApplied = true;
  const initial = hero.initialEquipment && typeof hero.initialEquipment === 'object'
    ? hero.initialEquipment
    : {};
  for (const [slot, definitionId] of Object.entries(initial)) {
    if (!definitionId || equipment.getEquipment?.(slot)) continue;
    const definition = typeof options.resolveItemDefinition === 'function'
      ? options.resolveItemDefinition(String(definitionId))
      : null;
    // 无定义时不伪造可穿戴物品；内容校验/引用检查负责报告缺失。
    if (!definition) continue;
    equipment.equip?.(slot, clone(definition));
  }
  // 工厂创建时 StatsComponent 只有裸装基线；初始装备的加成必须显式计入 live 值。
  // 否则首次卸下时 EquipmentSystem 会按「先前加成已在面板中」做差量而多扣。
  const stats = entity.getComponent?.('stats');
  const bonus = equipment.getBonusStats?.();
  if (stats && bonus && stats.deriveFromAttributes !== true) {
    for (const key of ['attack', 'defense', 'speed']) {
      stats[key] = Math.max(0, (Number(stats[key]) || 0) + (Number(bonus[key]) || 0));
    }
    const maxHpBonus = Number(bonus.maxHp) || 0;
    if (maxHpBonus !== 0) {
      stats.maxHp = Math.max(1, stats.maxHp + maxHpBonus);
      stats.hp = Math.min(stats.maxHp, (Number(stats.hp) || 0) + maxHpBonus);
    }
  }
  return entity;
}

export default {
  mergeHeroCharacterDefinition,
  restoreHeroEquipment,
  resolveHeroUnitClass,
  resolveHeroForEnemyDefinition,
  applyHeroCharacterComponents
};
