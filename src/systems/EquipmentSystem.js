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

import { Logger } from '../core/Logger.js';
import { resolveWeaponDamageAttribute } from './resolvers/AttributeMath.js';
import { resolveLifeToolSlot } from '../ecs/components/EquipmentComponent.js';

/**
 * EquipmentSystem.js
 * 装备系统 - 管理装备的穿戴、卸下和属性计算
 */

/**
 * 装备系统类
 */
export class EquipmentSystem {
  constructor(rng = null) {
    this.name = 'EquipmentSystem';
    // 随机装备槽：注入 rng（RNG 实例）时走确定性序列，否则退化为 Math.random
    this.rng = rng;
  }

  /** [0,1) 随机，注入 rng 时确定可复现 */
  _rng() {
    return this.rng ? this.rng.next() : Math.random();
  }

  /**
   * 更新装备系统
   * @param {number} deltaTime - 帧间隔时间
   * @param {Array} entities - 实体数组
   */
  update(deltaTime, entities) {
    // 装备系统主要处理装备变化时的属性重新计算
    // 这里可以添加装备耐久度损耗等逻辑
    for (const entity of entities) {
      const equipmentComponent = entity.getComponent('equipment');
      if (equipmentComponent) {
        this.updateEquipmentEffects(entity, equipmentComponent, deltaTime);
      }
    }
  }

  /**
   * 更新装备效果
   * @param {Entity} entity - 实体
   * @param {EquipmentComponent} equipmentComponent - 装备组件
   * @param {number} deltaTime - 帧间隔时间
   */
  updateEquipmentEffects(entity, equipmentComponent, deltaTime) {
    // 这里可以添加装备的特殊效果处理
    // 比如装备耐久度损耗、特殊装备的持续效果等
  }

  _normalizeBonusStats(bonusStats = {}) {
    const toFiniteNumber = value => {
      const number = Number(value);
      return Number.isFinite(number) ? number : 0;
    };
    const normalizeElementStats = values => Object.fromEntries(
      Object.entries(values || {}).map(([elementType, value]) => [elementType, toFiniteNumber(value)])
    );
    return {
      attack: toFiniteNumber(bonusStats.attack),
      defense: toFiniteNumber(bonusStats.defense),
      maxHp: toFiniteNumber(bonusStats.maxHp),
      maxMp: toFiniteNumber(bonusStats.maxMp),
      speed: toFiniteNumber(bonusStats.speed),
      elementAttack: normalizeElementStats(bonusStats.elementAttack),
      elementDefense: normalizeElementStats(bonusStats.elementDefense)
    };
  }

  _getEquipmentBonusSnapshot(equipmentComponent) {
    return this._normalizeBonusStats(equipmentComponent?.getBonusStats?.());
  }

  _applyElementBonusDelta(currentValues, previousValues, nextValues) {
    const result = currentValues && typeof currentValues === 'object' ? currentValues : {};
    const elementTypes = new Set([
      ...Object.keys(previousValues || {}),
      ...Object.keys(nextValues || {})
    ]);
    for (const elementType of elementTypes) {
      const current = Number(result[elementType]);
      result[elementType] = (Number.isFinite(current) ? current : 0)
        - (previousValues[elementType] || 0)
        + (nextValues[elementType] || 0);
    }
    return result;
  }

  /**
   * 装备物品
   * @param {Entity} entity - 实体
   * @param {string} slotType - 装备槽位
   * @param {Object} equipment - 装备数据
   * @returns {Object|null} 被替换的装备
   */
  equipItem(entity, slotType, equipment) {
    const equipmentComponent = entity.getComponent('equipment');
    if (!equipmentComponent) {
      console.warn('Entity does not have equipment component');
      return null;
    }

    const previousBonusStats = this._getEquipmentBonusSnapshot(equipmentComponent);
    const oldEquipment = equipmentComponent.equip(slotType, equipment);
    this.updateEntityStats(entity, previousBonusStats);
    return oldEquipment;
  }

  /**
   * 卸下装备
   * @param {Entity} entity - 实体
   * @param {string} slotType - 装备槽位
   * @returns {Object|null} 被卸下的装备
   */
  unequipItem(entity, slotType) {
    const equipmentComponent = entity.getComponent('equipment');
    if (!equipmentComponent) {
      console.warn('Entity does not have equipment component');
      return null;
    }

    const previousBonusStats = this._getEquipmentBonusSnapshot(equipmentComponent);
    const equipment = equipmentComponent.unequip(slotType);
    this.updateEntityStats(entity, previousBonusStats);
    return equipment;
  }

  /**
   * 以装备变更前后的加成差量更新 live StatsComponent。
   * 这样不会清除职业、成长、区域等已经提交的非装备效果。
   * @param {Entity} entity - 实体
   * @param {Object|null} previousBonusStats - 装备槽变更前的总加成；省略时仅规范当前值
   */
  updateEntityStats(entity, previousBonusStats = null) {
    const statsComponent = entity.getComponent('stats');
    const equipmentComponent = entity.getComponent('equipment');
    if (!statsComponent || !equipmentComponent) return;

    // 派生基线实体（2026-12-12 M1）：主手武器伤害属性（近战力量/远程敏捷，赤手按力量）
    // 决定攻击基线取哪项资质——先按新主手重算基线（差值平移 live 值），随后的装备
    // 加成差量结算在此之上叠加，两层差量互不覆盖。
    if (statsComponent.deriveFromAttributes === true) {
      const mainhand = equipmentComponent.getEquipment?.('mainhand') || null;
      statsComponent.recomputeDerivedBaselines({
        damageAttribute: resolveWeaponDamageAttribute(mainhand)
      });
    }

    const oldHp = statsComponent.hp;
    const oldMaxHp = statsComponent.maxHp;
    const oldMp = statsComponent.mp;
    const oldMaxMp = statsComponent.maxMp;
    const hpRatio = oldMaxHp > 0 ? oldHp / oldMaxHp : 1;
    const mpRatio = oldMaxMp > 0 ? oldMp / oldMaxMp : 1;
    const nextBonusStats = this._getEquipmentBonusSnapshot(equipmentComponent);
    const previous = previousBonusStats == null
      ? nextBonusStats
      : this._normalizeBonusStats(previousBonusStats);

    // maxMp 不参与差量（2026-12-12 M2 怒气：上限恒 100 不随装备成长，D2=A；
    // 装备 maxMp 词条保留在白名单中但不再生效，词条数据待后续清理）
    for (const statName of ['attack', 'defense', 'maxHp', 'speed']) {
      const current = Number(statsComponent[statName]);
      statsComponent[statName] = (Number.isFinite(current) ? current : 0)
        - previous[statName]
        + nextBonusStats[statName];
    }
    statsComponent.elementAttack = this._applyElementBonusDelta(
      statsComponent.elementAttack,
      previous.elementAttack,
      nextBonusStats.elementAttack
    );
    statsComponent.elementDefense = this._applyElementBonusDelta(
      statsComponent.elementDefense,
      previous.elementDefense,
      nextBonusStats.elementDefense
    );

    const nextHp = statsComponent.maxHp !== oldMaxHp
      ? Math.floor(statsComponent.maxHp * hpRatio)
      : oldHp;
    const nextMp = statsComponent.maxMp !== oldMaxMp
      ? Math.floor(statsComponent.maxMp * mpRatio)
      : oldMp;
    statsComponent.hp = Math.min(statsComponent.maxHp, Math.max(0, nextHp));
    statsComponent.mp = Math.min(statsComponent.maxMp, Math.max(0, nextMp));

    Logger.log('EquipmentSystem: 更新实体属性', {
      attack: statsComponent.attack,
      defense: statsComponent.defense,
      maxHp: statsComponent.maxHp,
      maxMp: statsComponent.maxMp,
      speed: statsComponent.speed
    });
  }

  /**
   * 旧存档/旧默认装备迁移：任何不在对应生活槽的工具都视为非法穿戴。
   * 优先移入空的对应生活槽；槽已占用或 toolType 不可装备时退回背包。
   * 必须在背包恢复完成后调用；返回迁移明细，调用方负责持久化/提示。
   *
   * @param {Entity} entity
   * @param {Object} [options]
   * @param {Object|null} [options.inventory] - 退回背包的目标，缺省取实体自身背包
   * @returns {{movedToLifeSlot:Array, returnedToInventory:Array, statCorrected:boolean}}
   */
  normalizeEquippedLifeTools(entity, { inventory = null } = {}) {
    const equipment = entity?.getComponent?.('equipment');
    if (!equipment?.slots) return { movedToLifeSlot: [], returnedToInventory: [], statCorrected: false };
    const bag = inventory || entity.getComponent?.('inventory') || null;
    const movedToLifeSlot = [];
    const returnedToInventory = [];
    let statChanged = false;

    for (const [slotType, originalItem] of Object.entries(equipment.slots)) {
      if (!originalItem) continue;
      const definitionId = originalItem.definitionId || originalItem.id;
      const definition = equipment.definitionResolver && definitionId
        ? equipment.definitionResolver(definitionId) : null;
      // 旧存档可能只有 definitionId/instanceId；用当前定义还原 toolType/capabilities。
      const item = definition ? { ...definition, ...originalItem } : originalItem;
      if (item !== originalItem) equipment.slots[slotType] = item;
      const expectedSlot = resolveLifeToolSlot(item);
      if (expectedSlot === null || expectedSlot === slotType) continue;

      const previousBonusStats = this._getEquipmentBonusSnapshot(equipment);
      equipment.slots[slotType] = null;
      statChanged = true;

      if (expectedSlot && !equipment.getEquipment?.(expectedSlot)
        && equipment.isValidEquipmentForSlot(item, expectedSlot)) {
        equipment.slots[expectedSlot] = item;
        equipment.recalculateBonusStats();
        this.updateEntityStats(entity, previousBonusStats);
        movedToLifeSlot.push({ from: slotType, to: expectedSlot, item });
        continue;
      }

      if (bag) {
        // 与卸下装备同口径：内部搬动不受新增格数限制，没有空格就扩一格，绝不销毁。
        bag.ensurePhysicalSlot?.();
        const quantity = Math.max(1, Number(item.quantity) || 1);
        const added = typeof bag.addItem === 'function' ? bag.addItem(item, quantity) : 0;
        if (added === quantity) {
          equipment.recalculateBonusStats();
          this.updateEntityStats(entity, previousBonusStats);
          returnedToInventory.push({ from: slotType, item });
          continue;
        }
      }

      // 没有可退背包或入库失败：恢复原槽并抛出，禁止静默吞掉物品。
      equipment.slots[slotType] = item;
      equipment.recalculateBonusStats();
      throw new Error(`lifeToolMigrationFailed:${entity.id}:${slotType}`);
    }

    return { movedToLifeSlot, returnedToInventory, statCorrected: statChanged };
  }

  /**
   * 计算装备总价值
   * @param {Entity} entity - 实体
   * @returns {number} 总价值
   */
  calculateTotalEquipmentValue(entity) {
    const equipmentComponent = entity.getComponent('equipment');
    if (!equipmentComponent) return 0;

    let totalValue = 0;
    const allEquipment = equipmentComponent.getAllEquipment();
    
    for (const slotType in allEquipment) {
      const equipment = allEquipment[slotType];
      if (equipment && equipment.value) {
        totalValue += equipment.value;
      }
    }
    
    return totalValue;
  }

  /**
   * 获取装备总属性加成
   * @param {Entity} entity - 实体
   * @returns {Object} 属性加成对象
   */
  getTotalEquipmentBonus(entity) {
    const equipmentComponent = entity.getComponent('equipment');
    if (!equipmentComponent) {
      return {
        attack: 0,
        defense: 0,
        maxHp: 0,
        maxMp: 0,
        speed: 0,
        elementAttack: {},
        elementDefense: {}
      };
    }

    return equipmentComponent.getBonusStats();
  }

  /**
   * 检查装备是否损坏
   * @param {Entity} entity - 实体
   * @returns {Array} 损坏的装备列表
   */
  getBrokenEquipment(entity) {
    const equipmentComponent = entity.getComponent('equipment');
    if (!equipmentComponent) return [];

    const brokenEquipment = [];
    const allEquipment = equipmentComponent.getAllEquipment();
    
    for (const slotType in allEquipment) {
      const equipment = allEquipment[slotType];
      if (equipment && equipment.durability <= 0) {
        brokenEquipment.push({ slotType, equipment });
      }
    }
    
    return brokenEquipment;
  }

  /**
   * 修复装备
   * @param {Entity} entity - 实体
   * @param {string} slotType - 装备槽位
   * @param {number} repairAmount - 修复量（0-100）
   * @returns {boolean} 是否修复成功
   */
  repairEquipment(entity, slotType, repairAmount = 100) {
    const equipmentComponent = entity.getComponent('equipment');
    if (!equipmentComponent) return false;

    const equipment = equipmentComponent.getEquipment(slotType);
    if (!equipment) return false;

    equipment.durability = Math.min(100, equipment.durability + repairAmount);
    return true;
  }

  /**
   * 按使用 / 受击扣减装备耐久（P17）。
   * 仅作用于声明了耐久配置（durabilityMax / durabilityPerUse / durabilityPerHit）的装备，
   * 未声明的旧装备完全不受影响。耐久归零后由 EquipmentComponent 折损加成。
   * @param {Entity} entity
   * @param {'use'|'hit'} kind - use=出手/使用；hit=受击
   * @param {number|null} amount - 显式扣减量；省略时按装备配置
   * @returns {Array<{slotType:string, equipment:Object, broken:boolean}>}
   */
  consumeDurability(entity, kind = 'use', amount = null) {
    const equipmentComponent = entity?.getComponent?.('equipment');
    if (!equipmentComponent) return [];
    const allEquipment = equipmentComponent.getAllEquipment?.() || {};
    const previousBonusStats = this._getEquipmentBonusSnapshot(equipmentComponent);
    const changed = [];
    for (const slotType in allEquipment) {
      const equipment = allEquipment[slotType];
      if (!equipment) continue;
      const perUse = Number(equipment.durabilityPerUse) || 0;
      const perHit = Number(equipment.durabilityPerHit) || 0;
      const configured = Number(equipment.durabilityMax) > 0 || perUse > 0 || perHit > 0;
      if (!configured) continue;
      const configuredAmount = amount != null
        ? Number(amount)
        : (kind === 'hit' ? perHit : perUse);
      if (!Number.isFinite(configuredAmount) || configuredAmount <= 0) continue;
      const before = Number(equipment.durability);
      if (!Number.isFinite(before) || before <= 0) continue;
      equipment.durability = Math.max(0, before - configuredAmount);
      changed.push({ slotType, equipment, broken: equipment.durability === 0 });
    }
    if (changed.length > 0) {
      equipmentComponent.recalculateBonusStats?.();
      this.updateEntityStats(entity, previousBonusStats);
    }
    return changed;
  }

  /**
   * 损坏装备（战斗中使用）
   * @param {Entity} entity - 实体
   * @param {number} damageAmount - 损坏量
   */
  damageEquipment(entity, damageAmount = 1) {
    const equipmentComponent = entity.getComponent('equipment');
    if (!equipmentComponent) return;

    const allEquipment = equipmentComponent.getAllEquipment();
    
    // 随机选择一件装备进行损坏
    const equippedSlots = Object.keys(allEquipment).filter(slot => allEquipment[slot] !== null);
    if (equippedSlots.length === 0) return;

    const randomSlot = equippedSlots[Math.floor(this._rng() * equippedSlots.length)];
    const equipment = allEquipment[randomSlot];
    
    if (equipment) {
      equipment.durability = Math.max(0, equipment.durability - damageAmount);
      
      // 如果装备完全损坏，可能需要特殊处理
      if (equipment.durability === 0) {
        Logger.log(`Equipment ${equipment.name} is broken!`);
        // 这里可以触发装备损坏事件
      }
    }
  }
}