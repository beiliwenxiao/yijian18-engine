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
import {
  FormationCombatSystem,
  MELEE_MAX_STRIKE_ATTACKERS,
  RANGED_MAX_STRIKE_ATTACKERS,
  MELEE_IMPACT_RADIUS,
  RANGED_IMPACT_RADIUS
} from './FormationCombatSystem.js';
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
  it('军阵→军阵（P43）：仍按区块共享 HP 结算，但单次伤害按近战有效出力上限封顶、不再 25 倍瞬秒', () => {
    const attackers = Array.from({ length: 25 }, (_, index) => createSoldier(index));
    attachSquad(attackers);
    const defenders = Array.from({ length: 25 }, (_, index) => createSoldier(100 + index));
    attachSquad(defenders);
    defenders[0].npcSlotOffset = { x: 64, y: 88 };

    const cs = createStubCombatSystem({ damage: 10 });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    const handled = formation.tryFormationAttack(attackers[0], defenders[0], 1000);

    expect(handled).toBe(true);
    // 虽然 25 人都在射程内，近战单次最多按 MELEE_MAX_STRIKE_ATTACKERS(5) 人出力：总伤 5×10=50（旧规则会打 250 死 2 人）
    expect(MELEE_MAX_STRIKE_ATTACKERS).toBe(5);
    expect(defenders.filter(member => member.isDead === true)).toHaveLength(0);
    const survivorStats = defenders[0].getComponent('stats');
    expect(survivorStats.hp).toBeCloseTo(98, 1); // (2500 - 50) / 25 = 98
    // 同一攻击间隔内再调用（其他成员）被池冷却吞掉，伤害不再叠加
    expect(formation.tryFormationAttack(attackers[1], defenders[1], 1100)).toBe(true);
    expect(defenders[0].getComponent('stats').hp).toBeCloseTo(98, 1);
  });

  it('区块伤害只对攻击影响范围内的敌人结算：落点外的守方成员不掉血、不减员；减员优先离落点近者', () => {
    // 10 个近战兵贴脸围在目标周围（半径 30 内），另 10 名同池士兵在 400px 外追击/驻守
    const attackers = Array.from({ length: 10 }, (_, i) => createSoldier(i, { x: 0, y: 0 }));
    attachSquad(attackers);
    const near = Array.from({ length: 10 }, (_, i) => createSoldier(100 + i, { x: (i % 5) * 8, y: 0 }));
    const far = Array.from({ length: 10 }, (_, i) => createSoldier(200 + i, { x: 400 + i * 10, y: 300 }));
    const defenders = [...near, ...far];
    attachSquad(defenders);

    const cs = createStubCombatSystem({ damage: 18 });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    formation.tryFormationAttack(attackers[0], near[0], 1000);

    // 总伤 = 5(出力上限) × 18 = 90，只作用于 72px 半径内的 near 组（总 HP 1000 → 剩 910 → 无人减员、10 人均血各 91）
    expect(MELEE_IMPACT_RADIUS).toBe(72);
    for (const m of near) {
      expect(m.getComponent('stats').hp).toBeCloseTo(91, 5);
      expect(m.isDead).not.toBe(true);
    }
    // 400px 外的 10 名同池成员完全不掉血、不阵亡
    for (const m of far) {
      expect(m.getComponent('stats').hp).toBe(100);
      expect(m.isDead).not.toBe(true);
    }
    expect(cs.damages.every(entry => far.indexOf(entry.target) === -1)).toBe(true);
  });

  it('弓箭手同理（P43）：弓兵须自身在射程内才出力；齐射按有效箭数上限封顶，只伤箭矢落点范围内敌人', () => {
    const makeArcher = (id, x, y) => {
      const a = createSoldier(id, { x, y });
      a.unitClass = 'ranged';
      a.getComponent = (orig => name => name === 'squadMember' ? { unitClass: 'ranged' } : orig(name))(a.getComponent);
      a.getComponent('combat').attackRange = 260;
      return a;
    };
    // 12 名弓兵在射程 260 内（x = 0~110），另 3 名弓兵在 330px 外（超出 260+20 射程，不计入出力）
    const archers = [];
    for (let i = 0; i < 12; i += 1) archers.push(makeArcher(i, i * 10, 0));
    const outOfRange = [makeArcher(50, 330, 0), makeArcher(51, 350, 0), makeArcher(52, 380, 0)];
    const allArchers = [...archers, ...outOfRange];
    attachSquad(allArchers);

    // 目标落在敌方阵中：6 名敌人距落点 20px 内，4 名同池敌人距落点 200px 外
    const nearFoes = Array.from({ length: 6 }, (_, i) => createSoldier(300 + i, { x: i * 6, y: 0 }));
    const farFoes = Array.from({ length: 4 }, (_, i) => createSoldier(400 + i, { x: 200 + i * 15, y: 0 }));
    const foes = [...nearFoes, ...farFoes];
    attachSquad(foes);

    const cs = createStubCombatSystem({ damage: 25 });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    formation.tryFormationAttack(archers[0], nearFoes[0], 1000);

    // 落点影响半径为 RANGED_IMPACT_RADIUS(96)，只有 nearFoes(6 人, 600 HP) 承伤；farFoes(200px 外) HP 不变
    expect(RANGED_IMPACT_RADIUS).toBe(96);
    // 单次齐射最多按 RANGED_MAX_STRIKE_ATTACKERS(6) 份出力 → 总伤 = 6×25 = 150（不会因 12 名弓兵在射程内就打出 300）
    expect(RANGED_MAX_STRIKE_ATTACKERS).toBe(6);
    const nearPoolHp = nearFoes.reduce((sum, m) => sum + m.getComponent('stats').hp, 0);
    expect(nearPoolHp).toBeCloseTo(600 - 150, 1);
    for (const m of farFoes) expect(m.getComponent('stats').hp).toBe(100);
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

  it('军阵→Boss/将领（P42）：将领有队伍士兵时伤害由士兵分摊承受、本人不掉血；士兵死光后才能伤到将领', () => {
    const attackers = Array.from({ length: 25 }, (_, index) => createSoldier(index));
    attachSquad(attackers);
    const boss = createSoldier(500, { hp: 1000, maxHp: 1000 });
    boss.type = 'enemy';
    boss.isBoss = true;
    boss.npcSquadId = 'boss-squad';
    const guard = createSoldier(501, { hp: 60, maxHp: 500 });
    guard.npcSquadId = 'boss-squad';
    const bossSquad = { alive: [boss, guard], aliveCount: 2, big: null };
    boss.npcSquad = bossSquad;
    guard.npcSquad = bossSquad;

    const cs = createStubCombatSystem({
      damage: (attacker, target) => (target === boss ? 8 : 12)
    });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    const handled = formation.tryFormationAttack(attackers[0], boss, 1000);

    expect(handled).toBe(true);
    // P43 单次出力上限为 5：护卫承受 12×5=60（当前 60 血恰好阵亡），Boss 本人 1000 不变
    expect(boss.getComponent('stats').hp).toBe(1000);
    expect(guard.getComponent('stats').hp).toBe(0);
    expect(guard.isDead).toBe(true);
    expect(cs.damages.some(entry => entry.target === boss)).toBe(false);

    // 护卫死光后，军队伤害才直接打到 Boss 本人，且同样按出力上限折算（8×5 = 40）
    formation.tryFormationAttack(attackers[1], boss, 2000);
    expect(boss.getComponent('stats').hp).toBe(960);
  });

  it('只有将领能刺杀/点杀将领：单体伤害门控中士兵打有队伍的将由士兵分摊，将领/玩家打将直算不分摊', () => {
    const boss = createSoldier(700, { hp: 1000, maxHp: 1000 });
    boss.isBoss = true;
    boss.npcSquadId = 'boss-squad';
    const guard = createSoldier(701, { hp: 100, maxHp: 100 });
    guard.npcSquadId = 'boss-squad';
    const bossSquad = { alive: [boss, guard], aliveCount: 2, big: null, _dissolved: false, capacity: 5, members: [boss, guard] };
    boss.npcSquad = bossSquad;
    guard.npcSquad = bossSquad;

    const cs = createStubCombatSystem({ damage: 50 });
    const formation = new FormationCombatSystem({ combatSystem: cs });

    // 1) 普通士兵单体点射 Boss → interceptDamage 拦截，Boss 血不掉，由护卫承受（护卫 100 血被打死）
    const mob = createSoldier(800, { damage: 10 });
    const guardRes = formation.interceptDamage(boss, 100, '点射', { sourceEntity: mob });
    expect(guardRes?.intercepted).toBe(true);
    expect(guardRes?.commanderGuarded).toBe(true);
    expect(boss.getComponent('stats').hp).toBe(1000);
    expect(guard.isDead).toBe(true);

    // 2) 护卫已死：士兵单体再点 Boss → 返回 null 走普通单体结算（允许击杀已无亲兵的光杆 Boss）
    expect(formation.interceptDamage(boss, 50, '补刀', { sourceEntity: mob })).toBeNull();

    // 3) 重置一名护卫在场：将领（isBoss/isGeneral）或玩家（type=player）攻击 Boss → 返回 null 直扣 Boss 个人血，不分摊
    const guard2 = createSoldier(702, { hp: 100, maxHp: 100 });
    guard2.npcSquad = bossSquad;
    bossSquad.alive.push(guard2);
    bossSquad.members.push(guard2);
    const hero = createSoldier(900);
    hero.isGeneral = true;
    expect(formation.interceptDamage(boss, 120, '斩将', { sourceEntity: hero })).toBeNull();
    expect(formation.interceptDamage(boss, 120, '主将亲斩', { sourceEntity: { type: 'player', id: 'player-1' } })).toBeNull();

    // 4) 将领攻击将领时 tryFormationAttack 返回 false 不走军阵池分摊；普通士兵对无壳将领单体伤害在队伍存活时仍被分摊
    expect(formation.tryFormationAttack(hero, boss, 5000)).toBe(false);
    const interceptByMobWithAliveGuard = formation.interceptDamage(boss, 90, '士兵围攻', { sourceEntity: mob });
    expect(interceptByMobWithAliveGuard?.commanderGuarded).toBe(true);
    expect(boss.getComponent('stats').hp).toBe(1000);
  });

  it('真实单体精确命中（玩家/操控将领的箭矢 attackKind:ranged、刀光 melee）直入单体结算，不被区块均摊；外部 AOE 入池仍受范围限制', () => {
    const defenders = Array.from({ length: 12 }, (_, index) => createSoldier(300 + index));
    attachSquad(defenders);
    const cs = createStubCombatSystem({ damage: 20 });
    const formation = new FormationCombatSystem({ combatSystem: cs });

    // 玩家射出的箭命中 defenders[2]：interceptDamage 返回 null（交回 CombatDamageResolver 只扣 defenders[2] 个人血），不摊给周围人
    const archerPlayer = { id: 'player-1', type: 'player' };
    expect(formation.interceptDamage(defenders[2], 40, '远程攻击', { sourceEntity: archerPlayer, attackKind: 'ranged' })).toBeNull();
    expect(formation.interceptDamage(defenders[2], 40, '斩击', { sourceEntity: archerPlayer, attackKind: 'melee' })).toBeNull();
    expect(defenders[2].getComponent('stats').hp).toBe(100);
    expect(defenders.every(m => m.getComponent('stats').hp === 100)).toBe(true);

    // 外部无单体标记的溅射伤害入池：仍走范围分摊（只波及落点半径内成员，返回 intercepted）
    const splash = formation.interceptDamage(defenders[2], 60, '溅射', { sourceEntity: { id: 'hazard' } });
    expect(splash?.intercepted).toBe(true);
  });

  it('穿透箭连续射中同一军阵内多个不同成员：每次 attackKind:ranged 都走单体直算，各自掉各自血、互不摊血', () => {
    // 4 个士兵同属一个军阵块（模拟穿透箭一连穿过 3 人），位置紧凑都在落点附近
    const members = Array.from({ length: 4 }, (_, index) => createSoldier(500 + index, { x: index * 10, y: 0 }));
    attachSquad(members);
    const cs = createStubCombatSystem({ damage: 20 });
    const formation = new FormationCombatSystem({ combatSystem: cs });
    const archerPlayer = { id: 'player-1', type: 'player' };

    // 模拟穿透箭依次命中前 3 人，每次返回 null 后按 CombatDamageResolver 原生单体方式扣个人血
    for (let i = 0; i < 3; i += 1) {
      const target = members[i];
      const intercepted = formation.interceptDamage(target, 20, '远程攻击', { sourceEntity: archerPlayer, attackKind: 'ranged' });
      expect(intercepted).toBeNull();
      target.getComponent('stats').hp -= 20;
    }
    expect(members.map(m => m.getComponent('stats').hp)).toEqual([80, 80, 80, 100]);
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
