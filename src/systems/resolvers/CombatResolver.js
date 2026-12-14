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
 * CombatResolver.js
 * 战斗结算纯函数（§13 约定1/5/6）—— 权威伤害裁决集中于此，便于将来 Golang 移植/服务器权威。
 *
 * authority: 'server'
 *
 * 设计：
 *   - 纯函数：输入快照 + 意图 → 输出 { damage, dead, targetHp, events }，不改渲染/DOM/全局。
 *   - 不直接扣血：调用方拿 damage 后自行 applyDamage（表现层订阅 events 做飘字/动画）。
 *   - 随机走注入的 RNG（ctx.rng: RNG 实例），禁止 Math.random（约定6）。
 *   - 元素/兵种相克等可注入计算器（ctx.elementCalc/ctx.unitCalc），保持解耦；缺省走基础公式。
 *
 * 主伤害公式（M4 2026-12-12，乘算制两层焊死，spec attribute-merge-five-core §3.5）：
 *   D = [ A × 技能倍率 + 20·L(谋略) ] × (1 + 0.30·军团气势P) × 兵种克制(±8%) × 目标衰减
 *   目标衰减：第 n 个目标 ×(1 − 0.06·(n−1))，下限 0.55；±10% 波动保留（注入 RNG）。
 *   看破（D8）：技能伤害目标侧 ×(1 − 30%·L(目标谋略))，封顶 30%；
 *   护甲（2026-12-15 补齐）：普攻目标侧 ×(1 − 40%·L(护甲))，技能不吃护甲。
 *   虚弱攻击（attacker.maxDamage）：独立简化通道保留（差值 ±10% clamp，剧情弱狼红线）。
 *
 * 快照(combatant snapshot)字段（从实体 stats 提取，纯数据、可序列化）：
 *   { attack, defense, hp, maxHp, element, unitType, moraleMultiplier, intelligence }
 *   （defense 以独立护甲承伤乘区作用于普攻；intelligence 供 20·L(谋略) 与看破——
 *     敌人快照缺省 0，D6 兼容）
 */

import { compression, resolveArmorReduction, resolveInsightReduction } from './AttributeMath.js';

/** 军团气势伤害乘区系数：D × (1 + 0.30·P)。 */
const TROOP_PRESSURE_DAMAGE = 0.3;
/** 目标衰减步长：第 n 个目标 ×(1 − 0.06·(n−1))。 */
const TARGET_FALLOFF_STEP = 0.06;
/** 目标衰减下限。 */
const TARGET_FALLOFF_MIN = 0.55;
/** 兵种克制注入结果的 ±8% 钳制区间（克制改区间制，表内组合不超此界）。 */
const COUNTER_CLAMP = { min: 0.92, max: 1.08 };

/** 目标衰减乘子：第 n 个目标 ×(1 − 0.06·(n−1))，下限 0.55；n 缺省 1（单体不衰减）。 */
function targetFalloff(ctx = {}) {
  const n = Math.max(1, Math.floor(Number(ctx.targetIndex) || 1));
  return Math.max(TARGET_FALLOFF_MIN, 1 - TARGET_FALLOFF_STEP * (n - 1));
}

/** 兵种克制钳制：注入结果限制在 ±8% 区间（乘算区间制）。 */
function clampCounter(baseDmg, counteredDmg) {
  return Math.min(baseDmg * COUNTER_CLAMP.max, Math.max(baseDmg * COUNTER_CLAMP.min, counteredDmg));
}

export const CombatResolver = {
  /**
   * 结算一次攻击（基础/技能通用）
   * @param {Object} args
   * @param {Object} args.attacker - 攻击者快照 { attack, element, unitType, moraleMultiplier, intelligence }
   * @param {Object} args.target   - 目标快照 { defense, hp, maxHp, element, unitType }
   * @param {Object} [args.skill]  - 技能 { power?, element?, multiplier? }（普攻可省）
   * @param {Object} ctx - { rng, elementCalc?, unitCalc?, troopPressure?, targetIndex? }
   *   rng: RNG 实例（必需，用于波动）；troopPressure: 军团气势 P（0~1，操控实体注入）；
   *   targetIndex: AOE 目标序号（1 起，缺省 1）；elementCalc/unitCalc 注入缝保留。
   * @returns {{ damage:number, dead:boolean, targetHp:number, events:Array }}
   */
  resolveAttack({ attacker, target, skill = null }, ctx = {}) {
    const events = [];
    if (!attacker || !target) return { damage: 0, dead: false, targetHp: target ? target.hp : 0, events };

    const rng = ctx.rng;
    const rand = rng ? () => rng.next() : Math.random; // 兜底（不推荐，联网需注入）

    // 属性（已含状态效果的修改值应由调用方传入快照）
    const attack = attacker.attack || 0;

    // 虚弱攻击（attacker.maxDamage）：独立简化结算——保留差值制通道（剧情弱狼红线，
    // 打不疼语义依赖攻防差值），跳过兵种/元素相克与通用乘区，仅 ±10% 波动后 clamp 上限。
    const maxDamage = (attacker.maxDamage != null && Number(attacker.maxDamage) >= 0)
      ? Number(attacker.maxDamage) : null;
    if (maxDamage != null) {
      let weakDmg = Math.max(1, attack - (target.defense || 0));
      const variance = 0.1;
      weakDmg = Math.floor(weakDmg * (1 + (rand() * 2 - 1) * variance));
      weakDmg = Math.min(weakDmg, maxDamage);
      const targetHp = Math.max(0, (target.hp || 0) - weakDmg);
      const dead = targetHp <= 0;
      events.push({ type: 'damage', amount: weakDmg, element: 0, dead });
      if (dead) events.push({ type: 'death' });
      return { damage: weakDmg, dead, targetHp, events };
    }

    // 士气加成（乘区：与军团气势 P 是两回事，叠加）
    let base = attack;
    if (attacker.moraleMultiplier) base *= attacker.moraleMultiplier;

    // 技能威力/倍率（普攻缺省 1）
    if (skill) {
      if (skill.multiplier) base *= skill.multiplier;
      if (skill.power) base += skill.power;
    }

    // 主伤害公式（乘算制，spec §3.5）：
    //   D = [ A × 技能倍率 + 20·L(谋略) ] × (1 + 0.30·P) × 克制(±8%) × 元素 × 目标衰减
    const rawBase = base + 20 * compression(attacker.intelligence);
    const pressure = Math.min(1, Math.max(0, Number(ctx.troopPressure) || 0));
    let dmg = rawBase * (1 + TROOP_PRESSURE_DAMAGE * pressure);

    // 兵种相克（可注入，结果钳制 ±8%）
    if (typeof ctx.unitCalc === 'function') {
      dmg = clampCounter(rawBase, ctx.unitCalc(attacker, target, dmg));
    }

    // 元素相克（可注入；谋略项 20·L(谋略) 即元素成长线）
    const elementType = (skill && skill.element != null) ? skill.element
      : (attacker.element != null ? attacker.element : 0);
    if (typeof ctx.elementCalc === 'function') {
      dmg = ctx.elementCalc(attacker, target, elementType, dmg);
    }

    // 目标衰减（AOE 多目标）
    dmg *= targetFalloff(ctx);

    // 护甲承伤乘区（2026-12-15 补齐）：只作用于普攻，技能走看破（D8）；
    // 虚弱通道在上方提前返回，不受此乘区影响（剧情弱狼红线）
    dmg *= 1 - resolveArmorReduction(target.defense);

    // ±10% 波动
    const variance = 0.1;
    const randomFactor = 1 + (rand() * 2 - 1) * variance;
    dmg = Math.floor(dmg * randomFactor);

    // 乘算制下限：保底 1（旧 1~5 随机下限随差值制废除）
    dmg = Math.max(1, dmg);

    // 结算目标血量（纯计算，不写回实体）
    const targetHp = Math.max(0, (target.hp || 0) - dmg);
    const dead = targetHp <= 0;

    events.push({ type: 'damage', amount: dmg, element: elementType, dead });
    if (dead) events.push({ type: 'death' });

    return { damage: dmg, dead, targetHp, events };
  },

  /**
   * 结算一次技能攻击
   * 与 resolveAttack 的区别：基础伤害 = 攻击 × 技能倍率(skill.damage) + 20·L(谋略)，
   * 目标侧吃看破减伤（×(1 − 30%·L(目标谋略))，封顶 30%），支持 damageMin/damageMax 定值随机。
   * @param {Object} args
   * @param {Object} args.caster - { attack, element, moraleMultiplier, intelligence }
   * @param {Object} args.target - { defense, hp, moraleMultiplier, intelligence }
   * @param {Object} args.skill  - { damage, damageMin?, damageMax?, type?, elementType? }
   * @param {Object} ctx - { rng, elementCalc?, unitCalc?, troopPressure?, targetIndex? }
   * @returns {{ damage:number, dead:boolean, targetHp:number, events:Array }}
   */
  resolveSkillAttack({ caster, target, skill = {} }, ctx = {}) {
    const events = [];
    if (!caster || !target) return { damage: 0, dead: false, targetHp: target ? target.hp : 0, events };
    const rng = ctx.rng;
    const rand = rng ? () => rng.next() : Math.random;

    // 定值随机伤害（damageMin/damageMax）优先：定值即技能设计值，不经攻倍率与乘区，
    // 仅吃目标侧看破（与倍率分支同一目标侧减伤口径）
    if (skill.damageMin !== undefined && skill.damageMax !== undefined) {
      const raw = Math.floor(rand() * (skill.damageMax - skill.damageMin + 1)) + skill.damageMin;
      const dmg = Math.max(1, Math.floor(raw * (1 - resolveInsightReduction(target.intelligence))));
      const targetHp = Math.max(0, (target.hp || 0) - dmg);
      const dead = targetHp <= 0;
      events.push({ type: 'damage', amount: dmg, dead });
      if (dead) events.push({ type: 'death' });
      return { damage: dmg, dead, targetHp, events };
    }

    // 士气加成（乘区）
    let base = caster.attack || 0;
    if (caster.moraleMultiplier) base *= caster.moraleMultiplier;

    // 主伤害公式（乘算制）：D = [ A × 技能倍率 + 20·L(谋略) ] × 乘区…
    const rawBase = base * (skill.damage != null ? skill.damage : 1)
      + 20 * compression(caster.intelligence);
    const pressure = Math.min(1, Math.max(0, Number(ctx.troopPressure) || 0));
    let dmg = rawBase * (1 + TROOP_PRESSURE_DAMAGE * pressure);

    // 兵种相克（可注入，结果钳制 ±8%）
    if (typeof ctx.unitCalc === 'function') {
      dmg = clampCounter(rawBase, ctx.unitCalc(caster, target, dmg));
    }

    const elementType = (skill.elementType !== undefined) ? skill.elementType
      : (caster.element != null ? caster.element : 0);
    if (typeof ctx.elementCalc === 'function') dmg = ctx.elementCalc(caster, target, elementType, dmg);

    // 目标衰减（AOE 多目标）+ 看破（目标侧技能减伤，封顶 30%）
    dmg *= targetFalloff(ctx);
    dmg *= 1 - resolveInsightReduction(target.intelligence);

    const variance = 0.1;
    const randomFactor = 1 + (rand() * 2 - 1) * variance;
    dmg = Math.max(1, Math.floor(dmg * randomFactor));

    const targetHp = Math.max(0, (target.hp || 0) - dmg);
    const dead = targetHp <= 0;
    events.push({ type: 'damage', amount: dmg, element: elementType, dead });
    if (dead) events.push({ type: 'death' });

    return { damage: dmg, dead, targetHp, events };
  },

  /**
   * 从实体提取战斗快照（便于调用方；仍是纯读取）
   * @param {Entity} entity
   * @returns {Object|null}
   */
  snapshot(entity) {
    if (!entity || !entity.getComponent) return null;
    const s = entity.getComponent('stats');
    if (!s) return null;
    return {
      attack: s.attack,
      defense: s.defense,
      hp: s.hp,
      maxHp: s.maxHp,
      element: (typeof s.getMainElement === 'function') ? s.getMainElement() : (s.mainElement || 0),
      unitType: s.unitType || 0,
      moraleMultiplier: s.moraleMultiplier || 1,
      intelligence: s.intelligence || 0
    };
  }
};

export default CombatResolver;
