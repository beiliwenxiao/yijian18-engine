/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-06
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * EntityInspectAdapter - 实体信息聚合适配器（点选弹窗数据源）。
 *
 * 把分散在各 ECS 组件 / 实体字段上的元数据聚合成信息弹窗条目结构：
 *   { name, typeLabel, attrs: [{label, value}], description }
 * 「没有对应信息则不显示对应条目」：缺项返回 null / 空数组，由弹窗按行跳过。
 * 纯读取、无副作用，PC / 触屏 / 手柄三种选中入口共用同一数据口径。
 */

/** 资源节点类型 → 弹窗类型标签（RESOURCE_NODE_TYPES：wood/iron/stone/herb/food） */
const RESOURCE_TYPE_LABELS = {
  wood: '木材点',
  iron: '铁矿点',
  stone: '石矿点',
  herb: '草药点',
  food: '食物点'
};

const RESOURCE_TYPE_NAMES = {
  wood: '木材',
  iron: '铁矿',
  stone: '石料',
  herb: '草药',
  food: '食物'
};

function text(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function finiteNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function tagList(entity) {
  return Array.isArray(entity?.tags) ? entity.tags : [];
}

function statsOf(entity) {
  return entity?.getComponent?.('stats') || null;
}

/** 地面物品的数量读取（实体投影 / 旧结构双兼容）。 */
function itemQuantity(entity) {
  const direct = finiteNumber(entity?.quantity);
  if (direct != null && direct > 0) return Math.floor(direct);
  const projection = entity?.getComponent?.('itemProjection')?.runtimeState
    ?? entity?.getComponent?.('itemProjection');
  const nested = finiteNumber(projection?.runtimeState?.quantity ?? projection?.quantity);
  return nested != null && nested > 0 ? Math.floor(nested) : null;
}

/** 物品定义解析（数量/属性/描述取自库定义；无 resolver 时降级实体字段）。 */
function definitionOf(entity, resolveDefinition) {
  if (typeof resolveDefinition !== 'function') return null;
  const id = entity?.itemData?.id
    || entity?.getComponent?.('itemProjection')?.runtimeState?.definitionId
    || entity?.definitionId
    || null;
  return id ? (resolveDefinition(id) || null) : null;
}

function classify(entity, { enemies = null, playerArmyId = '' } = {}) {
  const type = String(entity?.type || '');
  if (type === 'loot' || entity?.itemData || tagList(entity).includes('groundDrop')) return '物品';
  if (type === 'npc') {
    const faction = entity?.getComponent?.('npc')?.faction || entity?.faction;
    if (faction === 'hostile') return '敌对NPC';
    const memberArmyId = String(entity?.getComponent?.('squadMember')?.armyId || entity?.armyId || '');
    if (playerArmyId && memberArmyId && memberArmyId === String(playerArmyId)) return '我军';
    return 'NPC';
  }
  if (type === 'enemy' || tagList(entity).includes('enemy')) {
    if (entity?.isBoss === true) return 'Boss';
    const faction = entity?.faction;
    if (faction === 'enemy') return '敌人';
    if (faction === 'neutral') return '中立生物';
    if (faction && faction !== 'enemy') {
      // 我军：属于玩家当前军团的编制单位（squadMember.armyId / entity.armyId 命中，或无 armyId 的己方军团兵）
      const memberArmyId = String(entity?.getComponent?.('squadMember')?.armyId || entity?.armyId || '');
      const key = String(playerArmyId || '');
      if (key && memberArmyId === key) return '我军';
      if (!memberArmyId && (faction === 'ally' || faction === 'friendly') && entity?.factionId === 'player') return '我军';
      return '友军';
    }
    return '怪物';
  }
  const resourceNode = entity?.getComponent?.('resourceNode');
  if (resourceNode) return RESOURCE_TYPE_LABELS[resourceNode.resourceType] || '资源点';
  if (type === 'prop') return '静物';
  if (type === 'building') return '建筑';
  if (type === 'vehicle') return '载具';
  if (type === 'anchor') return '锚点';
  if (type === 'summon') return '召唤物';
  if (entity?.corpseDefinition || entity?.isCorpse === true) return '尸体';
  if (enemies?.includes?.(entity) === true) return '怪物';
  return type ? '物件' : '物体';
}

/** 战斗属性行（等级/生命/攻击/防御，有值才显示；无 StatsComponent 的建筑退 BuildingComponent 生命）。 */
function statsAttrs(entity) {
  const stats = statsOf(entity) || entity?.getComponent?.('building') || null;
  if (!stats) return [];
  const attrs = [];
  const level = finiteNumber(stats.level);
  if (level != null && level > 0) attrs.push({ label: '等级', value: String(Math.floor(level)) });
  const hp = finiteNumber(stats.hp);
  const maxHp = finiteNumber(stats.maxHp);
  if (hp != null && maxHp != null && maxHp > 0) {
    attrs.push({ label: '生命', value: `${Math.max(0, Math.floor(hp))}/${Math.floor(maxHp)}` });
  }
  const attack = finiteNumber(stats.attack);
  if (attack != null) attrs.push({ label: '攻击', value: String(Math.round(attack)) });
  const defense = finiteNumber(stats.defense);
  if (defense != null) attrs.push({ label: '防御', value: String(Math.round(defense)) });
  return attrs;
}

/** 资源节点属性行。 */
function resourceAttrs(entity) {
  const node = entity?.getComponent?.('resourceNode');
  if (!node) return [];
  const attrs = [];
  const typeName = RESOURCE_TYPE_NAMES[node.resourceType] || null;
  if (typeName) attrs.push({ label: '资源', value: typeName });
  const remaining = finiteNumber(node.remaining);
  const maxRemaining = finiteNumber(node.maxRemaining);
  if (remaining != null && maxRemaining != null && maxRemaining > 0) {
    attrs.push({ label: '剩余', value: `${Math.floor(remaining)}/${Math.floor(maxRemaining)}` });
  }
  const yieldPerGather = finiteNumber(node.yieldPerGather);
  if (yieldPerGather != null && yieldPerGather > 0) {
    attrs.push({ label: '单次产量', value: String(Math.floor(yieldPerGather)) });
  }
  if (node.requiredToolType) attrs.push({ label: '需要工具', value: String(node.requiredToolType) });
  return attrs;
}

/** 物品属性行（数量 + 库定义攻击/防御加成）。 */
function itemAttrs(entity, resolveDefinition) {
  const attrs = [];
  const quantity = itemQuantity(entity);
  if (quantity != null) attrs.push({ label: '数量', value: String(quantity) });
  const definition = definitionOf(entity, resolveDefinition);
  const attack = finiteNumber(definition?.attack);
  if (attack != null && attack > 0) attrs.push({ label: '攻击加成', value: `+${Math.round(attack)}` });
  const defense = finiteNumber(definition?.defense);
  if (defense != null && defense > 0) attrs.push({ label: '防御加成', value: `+${Math.round(defense)}` });
  return attrs;
}

/** NPC 属性行（称号 + 可交互标记）。 */
function npcAttrs(entity) {
  const npc = entity?.getComponent?.('npc');
  if (!npc) return [];
  const attrs = [];
  const title = text(npc.title);
  if (title) attrs.push({ label: '称号', value: title });
  if (npc.dialogueId) attrs.push({ label: '交互', value: '可对话' });
  if (npc.shopId) attrs.push({ label: '交互', value: '有商店' });
  return attrs;
}

export class EntityInspectAdapter {
  constructor({ resolveDefinition = null, getEnemies = null, getPlayerArmyId = null } = {}) {
    this.resolveDefinition = resolveDefinition;
    this.getEnemies = getEnemies;
    this.getPlayerArmyId = getPlayerArmyId;
  }

  /**
   * 实体 → 弹窗条目结构。无实体或完全无名称时返回 null（弹窗不显示）。
   * @param {Object} entity
   * @returns {{name: string, typeLabel: string, attrs: Array, description: string|null}|null}
   */
  inspect(entity) {
    if (!entity || entity.type === 'player') return null;
    const name = text(
      entity?.getComponent?.('name')?.name,
      entity?.name,
      entity?.itemData?.name
    );
    if (!name) return null;
    const enemies = typeof this.getEnemies === 'function' ? (this.getEnemies() || null) : null;
    const playerArmyId = typeof this.getPlayerArmyId === 'function' ? (this.getPlayerArmyId() || '') : '';
    const typeLabel = classify(entity, { enemies, playerArmyId });
    let attrs = [];
    if (entity?.getComponent?.('resourceNode')) attrs = resourceAttrs(entity);
    else if (typeLabel === '物品') attrs = itemAttrs(entity, this.resolveDefinition);
    else {
      // 战斗/NPC/建筑统一先取战斗属性（等级/生命/攻击/防御有值才显示），NPC 再补称号/交互行
      attrs = statsAttrs(entity);
      if (typeLabel === 'NPC' || typeLabel === '敌对NPC') attrs = [...attrs, ...npcAttrs(entity)];
    }
    const definition = typeLabel === '物品' ? definitionOf(entity, this.resolveDefinition) : null;
    const description = text(
      definition?.description,
      entity?.description,
      entity?.itemData?.description,
      entity?.meta?.description
    );
    return { name, typeLabel, attrs, description };
  }
}

export default EntityInspectAdapter;
