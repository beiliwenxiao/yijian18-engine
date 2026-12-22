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

import { describe, it, expect } from 'vitest';
import { FormationCombatSystem } from './FormationCombatSystem.js';
import { resolveFormationPool, isFormationBroken } from './FormationPool.js';

function createSoldier(id, { hp = 100, maxHp = 100, x = 0, y = 0, attack = 10, extraComponents = null } = {}) {
  const stats = { hp, maxHp, defense: 0 };
  const components = {
    stats,
    transform: { position: { x, y } },
    combat: {
      attackRange: 40,
      attackCooldown: 1000,
      attack() { return true; }
    }
  };
  return {
    id: `s${id}`,
    type: 'enemy',
    npcSquadId: 'squad-1',
    npcSlotOffset: { x: 0, y: 0 },
    npcSquad: null,
    getComponent: name => extraComponents?.[name] || components[name] || null,
    _stats: stats
  };
}

function attachSquad(members) {
  const squad = { alive: members, aliveCount: members.length, big: null };
  for (const member of members) member.npcSquad = squad;
  return squad;
}

function createStubCombatSystem({ damage = 10 } = {}) {
  const damages = [];
  const stub = {
    calculated: [],
    damages,
    now: () => 1000,
    getAttackText: () => '攻击',
    showDamageNumber: () => {},
    calculateDamage(attacker, target) {
      this.calculated.push({ attacker, target });
      return typeof damage === 'function' ? damage(attacker, target) : damage;
    },
    applyDamage(target, amount, knockback, damageType, context = {}) {
      damages.push({ target, amount, damageType, context });
      if (context.formationBypass === true) {
        const stats = target.getComponent('stats');
        stats.hp = Math.max(0, stats.hp - amount);
        if (stats.hp <= 0) {
          target.isDead = true;
          target.isDying = true;
        }
      }
      return { target, appliedDamage: amount };
    }
  };
  return stub;
}

describe('FormationCombatSystem 军阵池化战斗', () => {
  it('军阵→军阵：按攻方池人数聚合出伤，进入守方共享 HP 池平摊并按阈值减员', () => {
    const attackers = Array.from({ length: 25 }, (_, index) => createSoldier(index));
    attachSquad(attackers);
    const defenders = Array.from({ length: 25 }, (_, index) => createSoldier(100 + index));
    attachSquad(defenders);
    // 外圈/前排优先级更高：让 0 号成为最外前排
    defenders[0].npcSlotOffset = { x: 64, y: 88 };

    const cs = createStubCombatSystem({ damage: 10 });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    const handled = formation.tryFormationAttack(attackers[0], defenders[0], 1000);

    expect(handled).toBe(true);
    // 25 人 × 10 = 250 总伤；守方池 2500 → 剩 2250 →  ceil(2250/100)=23 存活，2 人阵亡
    const dead = defenders.filter(member => member.isDead === true);
    expect(dead).toHaveLength(2);
    expect(dead).toContain(defenders[0]);
    const survivorStats = defenders.find(member => member.isDead !== true).getComponent('stats');
    expect(survivorStats.hp).toBeCloseTo(2250 / 23, 1);
    // 同一攻击间隔内再调用（其他成员）被池冷却吞掉
    expect(formation.tryFormationAttack(attackers[1], defenders[1], 1100)).toBe(true);
    expect(defenders.filter(member => member.isDead === true)).toHaveLength(2);
  });

  it('Boss/将领攻击军阵：单次伤害平摊进池，不由单个小兵吃满', () => {
    const defenders = Array.from({ length: 25 }, (_, index) => createSoldier(index));
    attachSquad(defenders);
    const cs = createStubCombatSystem({ damage: 20 });
    const formation = new FormationCombatSystem({ combatSystem: cs });

    const result = formation.interceptDamage(defenders[3], 200, 'Boss重击', { sourceEntity: { id: 'boss' } });
    expect(result?.intercepted).toBe(true);
    // 池总 HP 2500 - 200 = 2300 → 23 人存活（2 人减员）
    expect(defenders.filter(member => member.isDead === true)).toHaveLength(2);
    expect(result.appliedDamage).toBe(200);
  });

  it('军阵→Boss/将领：伤害平摊到 Boss/将领方成员池，每人各自过护甲，不秒杀 Boss', () => {
    const attackers = Array.from({ length: 25 }, (_, index) => createSoldier(index));
    attachSquad(attackers);
    const boss = createSoldier(500, { hp: 1000, maxHp: 1000 });
    boss.type = 'enemy';
    boss.isBoss = true;
    boss.npcSquadId = 'boss-squad';
    const guard = createSoldier(501, { hp: 500, maxHp: 500 });
    guard.npcSquadId = 'boss-squad';
    const bossSquad = { alive: [boss, guard], aliveCount: 2, big: null };
    boss.npcSquad = bossSquad;
    guard.npcSquad = bossSquad;

    // 每个成员分别按自己防御计算：为验证“各自护甲”，让 Boss 的 calc=8、护卫 calc=12
    const cs = createStubCombatSystem({
      damage: (attacker, target) => (target === boss ? 8 : 12)
    });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    const handled = formation.tryFormationAttack(attackers[0], boss, 1000);

    expect(handled).toBe(true);
    // 25 攻方 / 2 守方成员：Boss 吃 8×25/2=100，护卫吃 12×25/2=150（都应经 calculateDamage 各自结算）
    expect(boss.isDead).not.toBe(true);
    expect(boss.getComponent('stats').hp).toBe(900);
    expect(guard.getComponent('stats').hp).toBe(350);
    const bossDamage = cs.damages.find(entry => entry.target === boss);
    expect(bossDamage.amount).toBeCloseTo(100);
    expect(bossDamage.context.formationBypass).toBe(true);
  });

  it('Boss/将领不进入军阵平摊拦截；Boss 作为攻击者也不走军阵池聚合（互打直算）', () => {
    const boss = createSoldier(600, { hp: 1000, maxHp: 1000 });
    boss.isBoss = true;
    const otherBoss = createSoldier(601, { hp: 1000, maxHp: 1000 });
    otherBoss.isBoss = true;
    const cs = createStubCombatSystem();
    const formation = new FormationCombatSystem({ combatSystem: cs });

    expect(formation.interceptDamage(boss, 500, '攻击', { sourceEntity: otherBoss })).toBeNull();
    expect(formation.tryFormationAttack(boss, otherBoss, 1000)).toBe(false);
  });

  it('减员优先级：外圈/前排先倒', () => {
    const members = [
      createSoldier(0), createSoldier(1), createSoldier(2), createSoldier(3)
    ];
    members[0].npcSlotOffset = { x: 0, y: 0 };
    members[1].npcSlotOffset = { x: 64, y: 0 };
    members[2].npcSlotOffset = { x: 64, y: 44 };
    members[3].npcSlotOffset = { x: -64, y: 0 };
    const cs = createStubCombatSystem();
    const formation = new FormationCombatSystem({ combatSystem: cs });
    // 4 人池 400 HP；伤害 150 → 剩 250 → ceil(2.5)=3 存活 → 减 1 人（优先 (64,44) 外圈+前排）
    formation.applyFormationPoolDamage(members, 150, { damageType: 'test' });
    expect(members[2].isDead).toBe(true);
    expect(members.filter(m => m.isDead === true)).toHaveLength(1);
  });

  it('共享 HP 池不吞 Boss/将领：池内将领不参与均血与阈值减员', () => {
    const members = [createSoldier(0), createSoldier(1), createSoldier(2), createSoldier(3)];
    const boss = createSoldier(500, { hp: 1600, maxHp: 1600 });
    boss.isBoss = true;
    members.push(boss);
    attachSquad(members);
    const cs = createStubCombatSystem();
    const formation = new FormationCombatSystem({ combatSystem: cs });
    formation.applyFormationPoolDamage(members, 150, { damageType: 'test' });
    expect(boss.isDead).not.toBe(true);
    expect(boss.getComponent('stats').hp).toBe(1600);
    expect(members.filter(m => m !== boss && m.isDead === true)).toHaveLength(1);
  });

  it('陷阵·骑兵 charge：冲阵累积破阵值，满值阵破拆池并触发 HUD 事件', () => {
    const cavalry = createSoldier(0, {
      extraComponents: { commandState: { stance: 'charge' } }
    });
    cavalry.unitClass = 'cavalry';
    const attackers = [cavalry];
    for (let index = 1; index < 25; index += 1) attackers.push(createSoldier(index));
    attachSquad(attackers);
    const defenders = Array.from({ length: 25 }, (_, index) => createSoldier(100 + index));
    attachSquad(defenders);
    const breaks = [];
    const hud = { notifyFormationBreak: info => breaks.push(info), notifyFormationDamage: () => {} };
    const cs = createStubCombatSystem({ damage: 1 });
    const formation = new FormationCombatSystem({ combatSystem: cs, hud });
    const targetNode = resolveFormationPool(defenders[0]).node;

    let broke = false;
    for (let step = 0; step < 6 && !broke; step += 1) {
      formation.tryFormationAttack(cavalry, defenders[0], 1000 + step * 1000);
      broke = isFormationBroken(targetNode);
    }
    expect(broke).toBe(true);
    expect(breaks).toHaveLength(1);
    // 阵破后方阵块散为单兵（resolveFormationPool 返回 null，单体结算）
    expect(resolveFormationPool(defenders[0])).toBeNull();
  });

  it('陷阵·将领/亲卫冲阵特性：将领单次撞击军阵同样累积破阵值', () => {
    const defenders = Array.from({ length: 25 }, (_, index) => createSoldier(100 + index));
    attachSquad(defenders);
    const boss = createSoldier(600, { hp: 1600, maxHp: 1600 });
    boss.isBoss = true;
    boss.formationCharge = true;
    const guard = createSoldier(601);
    const bossSquad = { alive: [boss, guard], aliveCount: 2, big: null, commander: boss };
    boss.npcSquad = bossSquad;
    guard.npcSquad = bossSquad;
    const cs = createStubCombatSystem({ damage: 10 });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    const targetNode = resolveFormationPool(defenders[0]).node;

    formation.interceptDamage(defenders[0], 40, '撞击', { sourceEntity: boss });
    expect(Number(targetNode._formationBreakValue) || 0).toBeGreaterThan(0);
  });
});
