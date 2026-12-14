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
 * EquipmentComponent.js
 * 装备组件 - 管理实体的装备系统
 */

import { Logger } from '../../core/Logger.js';
import { Component } from '../Component.js';

/**
 * 生活技能槽位（2026-12-07 用户裁定「工具=生活装备」）：剥皮/伐木/采矿/钓鱼 4 槽。
 * 工具（subType: tool）装备到对应生活槽——不占主手、stats 不计入战斗加成（功能+外观）；
 * 未装备放背包持有即可用（GatheringSystem 采集不受影响）。
 */
export const LIFE_SKILL_SLOTS = Object.freeze(['skinning', 'logging', 'mining', 'fishing']);
const LIFE_SKILL_SLOT_SET = new Set(LIFE_SKILL_SLOTS);

/** toolType → 生活槽位映射；未映射的 toolType（如 shovel）不可装备，背包持有即可用。 */
export const TOOL_SLOT_BY_TYPE = Object.freeze({
  skinningKnife: 'skinning',
  axe: 'logging',
  pickaxe: 'mining',
  fishingRod: 'fishing'
});

/**
 * 是否为生活工具。不能只看 subType：旧物品/其他内容可能把 tool 能力留在
 * capabilities 里而 subType 仍是 weapon/mainhand；这类物品同样禁止进入主副手。
 */
function itemCapabilities(item) {
  const raw = item?.capabilities;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([id, value]) => ({
      id,
      ...(value && typeof value === 'object' ? value : {})
    }));
  }
  return [];
}

export function resolveLifeToolType(item) {
  if (!item || typeof item !== 'object') return null;
  const declaredType = String(item.toolType || '').trim();
  if (TOOL_SLOT_BY_TYPE[declaredType]) return declaredType;
  for (const capability of itemCapabilities(item)) {
    const id = capability?.id || capability?.capabilityId;
    if (id !== 'tool') continue;
    const toolType = capability?.parameters?.toolType || capability?.toolType || null;
    if (TOOL_SLOT_BY_TYPE[toolType]) return toolType;
  }
  return declaredType || null;
}

export function isLifeTool(item) {
  return item?.subType === 'tool'
    || Boolean(resolveLifeToolType(item))
    || itemCapabilities(item).some(value => (value?.id || value?.capabilityId) === 'tool');
}

/** 工具唯一允许进入的槽；非工具返回 null，未映射生活技能的工具返回空串。 */
export function resolveLifeToolSlot(item) {
  if (!isLifeTool(item)) return null;
  return TOOL_SLOT_BY_TYPE[resolveLifeToolType(item)] || '';
}

/**
 * 装备组件
 * 管理角色的装备槽位和装备属性加成
 */
export class EquipmentComponent extends Component {
  /**
   * @param {Object} options - 装备配置
   */
  constructor(options = {}) {
    super('equipment');
    this.definitionResolver = typeof options.definitionResolver === 'function' ? options.definitionResolver : null;

    // 装备槽位（与 PlayerInfoPanel 保持一致）
    this.slots = {
      accessory: null,    // 饰品
      helmet: null,       // 头盔
      necklace: null,     // 项链
      mainhand: null,     // 主手武器
      armor: null,        // 胸甲
      offhand: null,      // 副手武器
      ring1: null,        // 戒指1
      belt: null,         // 腰带
      ring2: null,        // 戒指2
      pants: null,        // 裤子/裙子
      trinket1: null,     // 饰品栏1
      trinket2: null,     // 饰品栏2
      instrument: null,   // 器械
      boots: null,        // 鞋子
      mount: null,        // 坐骑
      skinning: null,     // 生活装备·剥皮
      logging: null,      // 生活装备·伐木
      mining: null,       // 生活装备·采矿
      fishing: null       // 生活装备·钓鱼
    };
    
    // 装备属性加成缓存
    this.bonusStats = {
      attack: 0,
      defense: 0,
      maxHp: 0,
      maxMp: 0,
      speed: 0,
      elementAttack: {},
      elementDefense: {}
    };
    
    // 初始化装备
    if (options.equipment) {
      this.loadEquipment(options.equipment);
    }
  }

  setDefinitionResolver(definitionResolver) {
    this.definitionResolver = typeof definitionResolver === 'function' ? definitionResolver : null;
    return this;
  }

  /**
   * 装备物品
   * @param {string} slotType - 装备槽位类型
   * @param {Object} equipment - 装备数据
   * @returns {Object|null} 被替换的装备，如果没有则返回null
   */
  equip(slotType, equipment) {
    Logger.log(`尝试装备到槽位 ${slotType}:`, equipment);
    
    if (!this.slots.hasOwnProperty(slotType)) {
      console.warn(`Invalid equipment slot: ${slotType}`);
      return null;
    }

    // 检查装备类型是否匹配槽位
    if (!this.isValidEquipmentForSlot(equipment, slotType)) {
      console.warn(`Equipment ${equipment.id} (subType: ${equipment.subType}) cannot be equipped in slot ${slotType}`);
      return null;
    }

    // 保存被替换的装备
    const oldEquipment = this.slots[slotType];
    
    // 装备新物品
    this.slots[slotType] = equipment;
    
    // 重新计算属性加成
    this.recalculateBonusStats();
    
    Logger.log(`成功装备到槽位 ${slotType}，属性加成:`, this.bonusStats);
    
    return oldEquipment;
  }

  /**
   * 卸下装备
   * @param {string} slotType - 装备槽位类型
   * @returns {Object|null} 被卸下的装备
   */
  unequip(slotType) {
    if (!this.slots.hasOwnProperty(slotType)) {
      console.warn(`Invalid equipment slot: ${slotType}`);
      return null;
    }

    const equipment = this.slots[slotType];
    this.slots[slotType] = null;
    
    // 重新计算属性加成
    this.recalculateBonusStats();
    
    return equipment;
  }

  /**
   * 获取指定槽位的装备
   * @param {string} slotType - 装备槽位类型
   * @returns {Object|null}
   */
  getEquipment(slotType) {
    return this.slots[slotType];
  }

  /**
   * 获取所有装备
   * @returns {Object} 所有装备的副本
   */
  getAllEquipment() {
    return { ...this.slots };
  }

  /**
   * 检查装备是否适合指定槽位
   * @param {Object} equipment - 装备数据
   * @param {string} slotType - 槽位类型
   * @returns {boolean}
   */
  isValidEquipmentForSlot(equipment, slotType) {
    if (!equipment) return false;

    // 生活工具是独立装备类别：无论旧数据的 subType 写成 weapon/mainhand，
    // 都只能进入 toolType 对应的生活槽，主手/副手及其余战斗槽一律拒绝。
    const lifeToolSlot = resolveLifeToolSlot(equipment);
    if (lifeToolSlot !== null) return lifeToolSlot === slotType && lifeToolSlot !== '';

    if (!equipment.subType) return false;
    const validTypes = {
      accessory: ['accessory'],
      helmet: ['helmet'],
      necklace: ['necklace'],
      mainhand: ['mainhand', 'weapon'],          // 主手纯战斗武器——工具改走生活装备槽（2026-12-07 D1）
      armor: ['armor'],
      offhand: ['offhand', 'shield', 'ammo'],
      ring1: ['ring'],
      belt: ['belt'],
      ring2: ['ring'],
      pants: ['pants', 'skirt'],                 // 裤子栏：可穿裤子或裙子
      trinket1: ['trinket', 'accessory'],        // 饰品栏：饰品/饰物类通用
      trinket2: ['trinket', 'accessory'],
      instrument: ['instrument'],
      boots: ['boots'],
      mount: ['mount']
    };

    return validTypes[slotType] && validTypes[slotType].includes(equipment.subType);
  }

  /**
   * 重新计算装备属性加成
   */
  recalculateBonusStats() {
    // 重置加成
    this.bonusStats = {
      attack: 0,
      defense: 0,
      maxHp: 0,
      maxMp: 0,
      speed: 0,
      elementAttack: {},
      elementDefense: {}
    };

    // 遍历所有装备槽位
    for (const slotType in this.slots) {
      // 生活装备槽（D2 裁定）：stats 不计入战斗加成——生活槽 = 功能 + 外观，防白嫖攻击词条
      if (LIFE_SKILL_SLOT_SET.has(slotType)) continue;
      const equipment = this.slots[slotType];
      if (equipment && equipment.stats) {
        this.addEquipmentStats(equipment.stats, this._equipmentStatMultiplier(equipment));
      }
    }
  }

  /**
   * 装备损坏折损系数：仅在装备声明了耐久配置（durabilityMax / perUse / perHit）
   * 且当前耐久为 0 时，把该槽位加成按 brokenMultiplier（默认 0.5）折算。
   * 未声明耐久的装备恒为 1，保证旧装备零变化。
   * @param {Object} equipment
   * @returns {number}
   */
  _equipmentStatMultiplier(equipment) {
    if (!equipment) return 1;
    const declared = Number(equipment.durabilityMax) > 0
      || Number(equipment.durabilityPerUse) > 0
      || Number(equipment.durabilityPerHit) > 0;
    if (!declared) return 1;
    if (Number(equipment.durability) > 0) return 1;
    const multiplier = Number(equipment.brokenMultiplier);
    return Number.isFinite(multiplier) && multiplier >= 0 ? multiplier : 0.5;
  }

  /**
   * 添加装备属性到加成中
   * @param {Object} stats - 装备属性
   * @param {number} multiplier - 属性折损系数（损坏装备 < 1）
   */
  addEquipmentStats(stats, multiplier = 1) {
    const scale = Number.isFinite(multiplier) && multiplier >= 0 ? multiplier : 1;
    // 基础属性加成
    if (stats.attack) this.bonusStats.attack += stats.attack * scale;
    if (stats.defense) this.bonusStats.defense += stats.defense * scale;
    if (stats.maxHp) this.bonusStats.maxHp += stats.maxHp * scale;
    if (stats.maxMp) this.bonusStats.maxMp += stats.maxMp * scale;
    if (stats.speed) this.bonusStats.speed += stats.speed * scale;

    // 元素攻击力加成
    if (stats.elementAttack) {
      for (const elementType in stats.elementAttack) {
        if (!this.bonusStats.elementAttack[elementType]) {
          this.bonusStats.elementAttack[elementType] = 0;
        }
        this.bonusStats.elementAttack[elementType] += stats.elementAttack[elementType] * scale;
      }
    }

    // 元素防御力加成
    if (stats.elementDefense) {
      for (const elementType in stats.elementDefense) {
        if (!this.bonusStats.elementDefense[elementType]) {
          this.bonusStats.elementDefense[elementType] = 0;
        }
        this.bonusStats.elementDefense[elementType] += stats.elementDefense[elementType] * scale;
      }
    }
  }

  /**
   * 获取装备属性加成
   * @returns {Object} 属性加成对象
   */
  getBonusStats() {
    return { ...this.bonusStats };
  }

  /**
   * 获取指定属性的加成值
   * @param {string} statType - 属性类型
   * @returns {number}
   */
  getBonusStat(statType) {
    return this.bonusStats[statType] || 0;
  }

  /**
   * 获取元素攻击力加成
   * @param {number} elementType - 元素类型
   * @returns {number}
   */
  getElementAttackBonus(elementType) {
    return this.bonusStats.elementAttack[elementType] || 0;
  }

  /**
   * 获取元素防御力加成
   * @param {number} elementType - 元素类型
   * @returns {number}
   */
  getElementDefenseBonus(elementType) {
    return this.bonusStats.elementDefense[elementType] || 0;
  }

  /**
   * 检查是否有装备
   * @returns {boolean}
   */
  hasAnyEquipment() {
    return Object.values(this.slots).some(equipment => equipment !== null);
  }

  /**
   * 获取装备数量
   * @returns {number}
   */
  getEquipmentCount() {
    return Object.values(this.slots).filter(equipment => equipment !== null).length;
  }

  /**
   * 加载装备数据
   * @param {Object} equipmentData - 装备数据
   */
  loadEquipment(equipmentData) {
    for (const slotType in equipmentData) {
      if (!this.slots.hasOwnProperty(slotType) || !equipmentData[slotType]) continue;
      const saved = equipmentData[slotType];
      if (saved.definitionId) {
        const definition = this.definitionResolver?.(saved.definitionId);
        if (!definition) throw new Error(`equipmentDefinitionMissing:${saved.definitionId}`);
        this.slots[slotType] = saved.instanceId
          ? { ...definition, instanceId: saved.instanceId, ...(saved.mutable || {}) }
          : definition;
      } else {
        this.slots[slotType] = saved;
      }
    }
    this.recalculateBonusStats();
  }

  exportRuntimeState() {
    const data = {};
    for (const [slotType, item] of Object.entries(this.slots)) {
      if (!item) continue;
      const definitionId = item.definitionId || item.id;
      if (!item.instanceId) {
        data[slotType] = { definitionId, quantity: 1 };
        continue;
      }
      const mutable = {};
      for (const key of ['durability', 'binding', 'charges', 'container']) {
        if (item[key] !== undefined) mutable[key] = structuredClone(item[key]);
      }
      data[slotType] = { definitionId, instanceId: item.instanceId, mutable };
    }
    return data;
  }

  /**
   * 导出装备数据
   * @returns {Object} 装备数据
   */
  exportEquipment() {
    const data = {};
    for (const slotType in this.slots) {
      if (this.slots[slotType]) {
        data[slotType] = { ...this.slots[slotType] };
      }
    }
    return data;
  }
}