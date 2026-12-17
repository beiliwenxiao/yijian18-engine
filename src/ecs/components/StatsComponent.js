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
 * StatsComponent.js
 * 属性组件 - 管理实体的生命值、怒气和战斗属性
 */

import { Component } from '../Component.js';
import {
  SIX_ATTRIBUTE_KEYS,
  applyMightSplit,
  deriveAttack,
  deriveMaxHp,
  deriveDefense,
  deriveMaxStamina,
  resolveMoveSpeedMultiplier,
  resolveWeaponDamageAttribute
} from '../../systems/resolvers/AttributeMath.js';

/** 怒气上限（D2=A：键名 mp/maxMp 语义为怒气——恒 100，不随等级/属性/装备成长，2026-12-12 裁定）。 */
export const RAGE_MAX = 100;

/** 体力恢复：静止或普通行走时每 5 秒 10 点（每秒 2 点）。 */
export const STAMINA_REGEN_PER_SECOND = 2;
/** 奔跑消耗：每秒 10 点；设计值集中在此，便于后续平衡调整。 */
export const STAMINA_RUN_COST_PER_SECOND = 10;

/**
 * 属性组件
 * 存储角色的各项属性数据
 */
export class StatsComponent extends Component {
  /**
   * @param {Object} stats - 属性配置
   * @param {number} stats.maxHp - 最大生命值（deriveFromAttributes 时为派生公式覆盖）
   * @param {number} stats.maxMp - 已废弃（怒气上限恒 100，忽略此字段）
   * @param {number} stats.maxStamina - 最大体力值（deriveFromAttributes 时为派生公式覆盖）
   * @param {number} stats.stamina - 当前体力值
   * @param {number} stats.staminaRegen - 每秒体力恢复值
   * @param {number} stats.attack - 攻击力（deriveFromAttributes 时为派生公式覆盖）
   * @param {number} stats.defense - 防御力（deriveFromAttributes 时为派生公式覆盖）
   * @param {number} stats.speed - 移动速度
   * @param {number} stats.level - 等级
   * @param {number} stats.exp - 经验值
   * @param {number} stats.mainElement - 主元素类型
   * @param {Object} stats.elementAttack - 元素攻击力 {elementType: value}
   * @param {Object} stats.elementDefense - 元素防御力 {elementType: value}
   * @param {number} stats.unitType - 兵种类型
   * @param {Object} stats.attributes - 六项核心属性资质（力量/敏捷/体质/统御/谋略/政治）
   * @param {boolean} [stats.deriveFromAttributes] - 显式开启派生基线（攻击/生命/护甲/体力
   *        走 AttributeMath 公式）；仅主角等六项化实体声明，敌人/BOSS 面板保持直填快照
   */
  constructor(stats = {}) {
    super('stats');
    
    // 基础属性（不受属性点影响的原始值）
    this.baseMaxHp = stats.maxHp || 100;
    // 怒气（mp/maxMp 语义，D2=A）：上限恒 100 恒定；战斗外恒 0，开战由 CombatSystem 置 40
    this.baseMaxMp = RAGE_MAX;
    this.baseMaxStamina = stats.maxStamina || 100;
    this.baseStaminaRegen = stats.staminaRegen ?? STAMINA_REGEN_PER_SECOND;
    this.baseAttack = stats.attack || 10;
    this.baseDefense = stats.defense || 5;
    // 原始移速基座（M4 移速派生：敏捷系数乘在其上，装备 speed 词条走 live 差量）
    this._rawBaseSpeed = stats.speed || 100;
    this.baseSpeed = this._rawBaseSpeed;

    // 当前属性（应用属性点效果后的值）
    this.maxHp = this.baseMaxHp;
    this.hp = stats.hp !== undefined ? stats.hp : this.maxHp;
    this.maxMp = this.baseMaxMp;
    this.mp = 0;
    this.maxStamina = this.baseMaxStamina;
    this.stamina = stats.stamina !== undefined ? stats.stamina : this.maxStamina;
    this.staminaRegen = Math.max(0, Number(this.baseStaminaRegen) || 0);
    this.staminaRunCost = Math.max(0, Number(stats.staminaRunCost) || STAMINA_RUN_COST_PER_SECOND);
    this.attack = this.baseAttack;
    this.defense = this.baseDefense;
    this.speed = this.baseSpeed;
    
    // 等级和经验
    this.level = stats.level || 1;
    this.exp = stats.exp || 0;
    
    // 元素属性
    this.mainElement = stats.mainElement || 0; // 默认火元素
    this.elementAttack = stats.elementAttack || {}; // 各元素攻击力
    this.elementDefense = stats.elementDefense || {}; // 各元素防御力
    
    // 兵种属性
    this.unitType = stats.unitType || 0; // 默认刀盾步兵

    // 六项核心属性（2026-12-12 六项合并裁定）：力量/敏捷/体质/统御/谋略/政治
    // 语义 = 资质 X₀（角色配置/内容库声明）+ 加点 ΔX（账本按实体幂等应用）
    // 数据源：角色配置（CharactersConfig.attributes）> 内容库 players[].attributes > 默认 10
    // （2026-11-29 用户裁定：所有 NPC 都有默认值 10；旧八键 endurance/spirit/might 全引擎退役）
    const attributes = stats.attributes && typeof stats.attributes === 'object' ? stats.attributes : {};
    const pickAttribute = (key, fallback) => {
      const raw = attributes[key] !== undefined ? attributes[key] : stats[key];
      if (raw === null || raw === undefined || raw === '') return fallback;
      const value = Number(raw);
      return Number.isFinite(value) ? value : fallback;
    };
    for (const key of SIX_ATTRIBUTE_KEYS) {
      this[key] = pickAttribute(key, 10);
    }

    // M4.5 武力合并（2026-12-13 用户裁定）：力量+敏捷合并为武力 might——实际力量/敏捷
    // = 武力×2 按 力:敏 比例（mightRatio=力量份额 2~5，即 2:8/3:7/4:6/5:5）分配。
    // 数据层（heroes/绿档/CharactersConfig）仍固化六键资质：might 由 (声明力+声明敏)/2
    // 合成（总量守恒），也可显式声明 attributes.might 覆盖；mightRatio 为持久配置（入档）。
    const declaredMight = Number(attributes.might);
    this.might = Number.isFinite(declaredMight) && declaredMight > 0
      ? declaredMight
      : Math.round(((Number(this.strength) || 0) + (Number(this.agility) || 0)) / 2);
    this.mightRatio = Math.min(5, Math.max(2, Math.floor(Number(pickAttribute('mightRatio', 5)) || 5)));
    this.applyMightRatio();

    // 派生基线开关（显式声明才走公式）：开启后攻击/生命/护甲/体力上限由六项属性派生，
    // 属性加点/升级/主手武器变更时经 recomputeDerivedBaselines 重算；
    // 未声明（敌人四维直填、BOSS 面板裁定值）保持创建值不变（D6）。
    this.deriveFromAttributes = stats.deriveFromAttributes === true;
    if (this.deriveFromAttributes) {
      this.recomputeDerivedBaselines({ damageAttribute: stats.damageAttribute });
    }
    
    // 金币
    this.gold = stats.gold || 0;
    
    // 属性效果缓存
    this.attributeEffects = null;
  }

  /** 武力拆分（M4.5）：实际力量/敏捷 = 武力×2 按 力:敏 比例分配（敏拿余量防凑整漂移）。 */
  applyMightRatio() {
    this.mightRatio = Math.min(5, Math.max(2, Math.floor(Number(this.mightRatio) || 5)));
    const split = applyMightSplit(this.might, this.mightRatio);
    this.strength = split.strength;
    this.agility = split.agility;
  }

  /**
   * 重算派生基线（deriveFromAttributes 实体专用）：攻击/生命/护甲/体力/移速按六项属性
   * 与等级走 AttributeMath 公式；基线变化按差值平移 live 值，保留装备/职业/区域等
   * 已提交差量（差量更新语义红线）。hp/stamina 保持现值并夹取到新上限。
   * @param {Object} [options]
   * @param {'strength'|'agility'} [options.damageAttribute] - 主手武器伤害属性（缺省按力量）
   * @returns {boolean} 是否执行了重算（未开启派生开关时 false）
   */
  recomputeDerivedBaselines({ damageAttribute } = {}) {
    if (this.deriveFromAttributes !== true) return false;
    // 武力比例拆分先行（幂等）：加点投武力/比例调整后实际力敏在此刷新
    this.applyMightRatio();
    const level = Math.max(1, Math.floor(Number(this.level) || 1));
    const primaryValue = resolveWeaponDamageAttribute({ damageAttribute }) === 'agility'
      ? this.agility
      : this.strength;
    const nextBaseMaxHp = Math.round(deriveMaxHp(level, this.constitution));
    const nextBaseAttack = Math.round(deriveAttack(level, primaryValue));
    const nextBaseDefense = Math.round(deriveDefense(this.constitution));
    const nextBaseMaxStamina = Math.round(deriveMaxStamina(this.constitution, this.agility));
    // M4 移速派生（§3.1.2）：基础移速 × (1 + 0.25·L(敏捷))；坐骑系数暂缺（无坐骑系统）
    const nextBaseSpeed = Math.round(this._rawBaseSpeed * resolveMoveSpeedMultiplier(this.agility));

    this.maxHp = Math.max(1, this.maxHp + (nextBaseMaxHp - this.baseMaxHp));
    this.hp = Math.min(this.maxHp, Math.max(0, this.hp));
    this.attack = this.attack + (nextBaseAttack - this.baseAttack);
    this.defense = this.defense + (nextBaseDefense - this.baseDefense);
    this.maxStamina = Math.max(1, this.maxStamina + (nextBaseMaxStamina - this.baseMaxStamina));
    this.stamina = Math.min(this.maxStamina, Math.max(0, this.stamina));
    this.speed = this.speed + (nextBaseSpeed - this.baseSpeed);

    this.baseMaxHp = nextBaseMaxHp;
    this.baseAttack = nextBaseAttack;
    this.baseDefense = nextBaseDefense;
    this.baseMaxStamina = nextBaseMaxStamina;
    this.baseSpeed = nextBaseSpeed;
    return true;
  }

  /** 每帧恢复体力；deltaTime 使用引擎统一的秒单位。 */
  update(deltaTime) {
    const elapsed = Math.max(0, Number(deltaTime) || 0);
    if (elapsed <= 0 || this.stamina >= this.maxStamina || this.staminaRegen <= 0) return;
    // 奔跑消耗由 MovementSystem 在同一帧稍后结算，奔跑帧不叠加普通恢复。
    if (this.entity?._isRunning === true) return;
    this.stamina = Math.min(this.maxStamina, this.stamina + this.staminaRegen * elapsed);
  }

  /**
   * 受到伤害
   * @param {number} damage - 伤害值
   * @returns {number} 实际受到的伤害
   */
  takeDamage(damage) {
    const actualDamage = Math.max(0, damage);
    this.hp = Math.max(0, this.hp - actualDamage);
    return actualDamage;
  }

  /**
   * 恢复生命值
   * @param {number} amount - 恢复量
   * @returns {number} 实际恢复量
   */
  heal(amount) {
    const oldHp = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    return this.hp - oldHp;
  }

  /**
   * 消耗魔法值
   * @param {number} amount - 消耗量
   * @returns {boolean} 是否成功消耗
   */
  consumeMana(amount) {
    if (this.mp >= amount) {
      this.mp -= amount;
      return true;
    }
    return false;
  }

  /**
   * 恢复魔法值
   * @param {number} amount - 恢复量
   * @returns {number} 实际恢复量
   */
  restoreMana(amount) {
    const oldMp = this.mp;
    this.mp = Math.min(this.maxMp, this.mp + amount);
    return this.mp - oldMp;
  }

  /**
   * 反序列化恢复 HP（夹取到 [0, maxHp]；maxHp 缺失时以恢复值为准）
   * @param {number} hpValue - 持久化的 HP 值
   */
  applyRestoredHp(hpValue) {
    const maxHp = Number.isFinite(Number(this.maxHp)) ? Number(this.maxHp) : Number(hpValue);
    this.hp = Math.min(maxHp, Math.max(0, Number(hpValue)));
  }

  /**
   * 检查是否存活
   * @returns {boolean}
   */
  isAlive() {
    return this.hp > 0;
  }

  /**
   * 检查是否死亡
   * @returns {boolean}
   */
  isDead() {
    return this.hp <= 0;
  }

  /**
   * 获取生命值百分比
   * @returns {number} 0-1之间的值
   */
  getHpPercent() {
    return this.maxHp > 0 ? this.hp / this.maxHp : 0;
  }

  /**
   * 获取魔法值百分比
   * @returns {number} 0-1之间的值
   */
  getMpPercent() {
    return this.maxMp > 0 ? this.mp / this.maxMp : 0;
  }

  /**
   * 增加经验值
   * @param {number} amount - 经验值
   */
  addExp(amount) {
    this.exp += amount;
  }

  /**
   * 升到下一级所需经验（线性公式：等级 × 100）
   * @returns {number}
   */
  getExpToNextLevel() {
    return Math.max(1, this.level) * 100;
  }

  /**
   * 获得经验并按阈值自动升级（支持连升）
   * @param {number} amount - 经验增量
   * @returns {{gained: number, levelsGained: number, level: number}} 结算结果
   */
  gainExperience(amount) {
    const gained = Math.max(0, Math.floor(Number(amount) || 0));
    if (gained <= 0) return { gained: 0, levelsGained: 0, level: this.level };
    this.exp += gained;
    let levelsGained = 0;
    while (this.exp >= this.getExpToNextLevel()) {
      this.exp -= this.getExpToNextLevel();
      levelsGained += 1;
      this.levelUp();
    }
    return { gained, levelsGained, level: this.level };
  }

  /**
   * 升级
   */
  levelUp() {
    this.level++;
    // 等级基线 B(Lv) 与 (50+10·Lv) 随等级成长（派生实体）；回满血与体力。
    // 怒气是战斗内资源（开战 40/脱战清空），升级不回满怒气。
    this.recomputeDerivedBaselines();
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
  }

  /**
   * 完全恢复
   */
  fullRestore() {
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    // 怒气不在此恢复（战斗内资源：开战 40/脱战清空，打坐/复活不回怒）
  }

  /**
   * 设置主元素
   * @param {number} elementType - 元素类型
   */
  setMainElement(elementType) {
    this.mainElement = elementType;
  }

  /**
   * 获取主元素
   * @returns {number} 元素类型
   */
  getMainElement() {
    return this.mainElement;
  }

  /**
   * 设置元素攻击力
   * @param {number} elementType - 元素类型
   * @param {number} value - 攻击力值
   */
  setElementAttack(elementType, value) {
    this.elementAttack[elementType] = value;
  }

  /**
   * 获取元素攻击力
   * @param {number} elementType - 元素类型
   * @returns {number} 攻击力值
   */
  getElementAttack(elementType) {
    return this.elementAttack[elementType] || 0;
  }

  /**
   * 设置元素防御力
   * @param {number} elementType - 元素类型
   * @param {number} value - 防御力值
   */
  setElementDefense(elementType, value) {
    this.elementDefense[elementType] = value;
  }

  /**
   * 获取元素防御力
   * @param {number} elementType - 元素类型
   * @returns {number} 防御力值
   */
  getElementDefense(elementType) {
    return this.elementDefense[elementType] || 0;
  }

  /**
   * 增加元素攻击力
   * @param {number} elementType - 元素类型
   * @param {number} value - 增加值
   */
  addElementAttack(elementType, value) {
    this.elementAttack[elementType] = (this.elementAttack[elementType] || 0) + value;
  }

  /**
   * 增加元素防御力
   * @param {number} elementType - 元素类型
   * @param {number} value - 增加值
   */
  addElementDefense(elementType, value) {
    this.elementDefense[elementType] = (this.elementDefense[elementType] || 0) + value;
  }

  /**
   * 获取所有元素攻击力
   * @returns {Object} 元素攻击力对象
   */
  getAllElementAttack() {
    return { ...this.elementAttack };
  }

  /**
   * 获取所有元素防御力
   * @returns {Object} 元素防御力对象
   */
  getAllElementDefense() {
    return { ...this.elementDefense };
  }

  /**
   * 设置兵种类型
   * @param {number} unitType - 兵种类型
   */
  setUnitType(unitType) {
    this.unitType = unitType;
  }

  /**
   * 应用属性效果
   * @param {Object} effects - 属性效果对象
   */
  applyAttributeEffects(effects) {
    if (!effects) return;
    
    this.attributeEffects = effects;
    
    // 保存当前HP/MP比例
    const hpRatio = this.maxHp > 0 ? this.hp / this.maxHp : 1;
    const mpRatio = this.maxMp > 0 ? this.mp / this.maxMp : 1;
    
    // 应用属性加成
    this.maxHp = Math.floor(this.baseMaxHp + (effects.maxHpBonus || 0));
    this.maxMp = Math.floor(this.baseMaxMp + (effects.maxManaBonus || 0));
    this.attack = Math.floor((this.baseAttack + (effects.attackBonus || 0)) * (effects.weaponDamageMultiplier || 1));
    this.defense = Math.floor(this.baseDefense + (effects.defenseBonus || 0));
    this.speed = Math.floor(this.baseSpeed + (effects.speedBonus || 0));
    
    // 按比例调整当前HP/MP
    this.hp = Math.floor(this.maxHp * hpRatio);
    this.mp = Math.floor(this.maxMp * mpRatio);
    
    // 应用元素攻击力加成
    if (effects.elementAttackBonus) {
      for (const elementType in this.elementAttack) {
        this.elementAttack[elementType] += effects.elementAttackBonus;
      }
    }
    
    // 应用元素防御力加成
    if (effects.elementDefenseBonus) {
      for (const elementType in this.elementDefense) {
        this.elementDefense[elementType] += effects.elementDefenseBonus;
      }
    }
  }

  /**
   * 重置到基础属性
   */
  resetToBaseStats() {
    // 保存当前HP/MP比例
    const hpRatio = this.maxHp > 0 ? this.hp / this.maxHp : 1;
    const mpRatio = this.maxMp > 0 ? this.mp / this.maxMp : 1;
    
    // 重置为基础值
    this.maxHp = this.baseMaxHp;
    this.maxMp = this.baseMaxMp;
    this.attack = this.baseAttack;
    this.defense = this.baseDefense;
    this.speed = this.baseSpeed;
    
    // 按比例调整当前HP/MP
    this.hp = Math.floor(this.maxHp * hpRatio);
    this.mp = Math.floor(this.maxMp * mpRatio);
    
    this.attributeEffects = null;
  }

  /**
   * 获取兵种类型
   * @returns {number} 兵种类型
   */
  getUnitType() {
    return this.unitType;
  }
}
