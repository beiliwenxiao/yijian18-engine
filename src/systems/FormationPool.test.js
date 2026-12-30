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
import { NpcSquadSystem } from './NpcSquadSystem.js';
import {
  resolveBlockFormationSpec,
  resolveFormationPool,
  getFormationPoolMembers,
  partitionFormationPoolByUnitClass,
  computeFormationPoolHp,
  derivePoolAliveCount,
  accumulateFormationBreak,
  isFormationBroken
} from './FormationPool.js';

function createMockEntity(id, { unitClass = 'melee', attackRange = 30, hp = 100, maxHp = 100 } = {}) {
  const components = {
    transform: { position: { x: (id % 40) * 32, y: Math.floor(id / 40) * 32 } },
    stats: { hp, maxHp },
    squadMember: { unitClass },
    combat: { attackRange }
  };
  return {
    id: `e${id}`,
    type: 'enemy',
    getComponent: name => components[name] || null
  };
}

function spawnArmy(count) {
  const system = new NpcSquadSystem();
  const entities = [];
  for (let index = 0; index < count; index += 1) entities.push(createMockEntity(index));
  system.sync(entities);
  return { system, entities };
}

describe('FormationPool 军制树与池化', () => {
  it('1000 人形成 1 部 / 2 曲 / 10 百人大队并解析为部池', () => {
    const { system, entities } = spawnArmy(1000);
    expect(system.buGroups()).toHaveLength(1);
    expect(system.buGroups()[0].memberCount).toBe(1000);
    expect(system.quGroups()).toHaveLength(2);
    expect(system.quGroups().every(qu => qu.memberCount === 500)).toBe(true);
    expect(system.bigSquads()).toHaveLength(10);
    expect(system.bigSquads().every(big => big.memberCount === 100)).toBe(true);

    const pool = resolveFormationPool(entities[123]);
    expect(pool.kind).toBe('bu');
    expect(pool.capacity).toBe(1000);
    expect(getFormationPoolMembers(pool)).toHaveLength(1000);
  });

  it('500 人曲满编时解析为曲池（高于百人大队）', () => {
    const { entities } = spawnArmy(500);
    const pool = resolveFormationPool(entities[0]);
    expect(pool.kind).toBe('qu');
    expect(pool.capacity).toBe(500);
    expect(getFormationPoolMembers(pool)).toHaveLength(500);
  });

  it('100 人百人满编解析为屯(big=100)壳；40 人小队仍为队(50)壳（内部 25 + 15/25，不出现 25 人队）', () => {
    const full = spawnArmy(100);
    const fullPool = resolveFormationPool(full.entities[0]);
    expect(fullPool.kind).toBe('big');
    expect(fullPool.capacity).toBe(100);
    expect(getFormationPoolMembers(fullPool)).toHaveLength(100);

    const partial = spawnArmy(40);
    const partialPool = resolveFormationPool(partial.entities[0]);
    expect(partialPool.kind).toBe('team');
    expect(partialPool.tier).toBe('team');
    expect(partialPool.capacity).toBe(50);
    expect(partialPool.aliveCount).toBe(40);
    // 内部由两个 25 容量的 5×5 内部块承载（25 人 + 15 人），内部块不充当对外池
    const internalBlocks = partial.system.squads().filter(s => s.aliveCount > 0);
    expect(internalBlocks).toHaveLength(2);
    expect(internalBlocks.every(s => s._internalBlock === true && s.capacity === 25)).toBe(true);
    expect(internalBlocks.map(s => s.aliveCount).sort((a, b) => a - b)).toEqual([15, 25]);
    for (const e of partial.entities) expect(resolveFormationPool(e).node).toBe(partialPool.node);
  });

  it('方阵块规格（新军制）：5 人 5×1 伍 / 10 人 5×2 什 / 25 人 5×5 最小寻路块；少于 5 人按单个算', () => {
    expect(resolveBlockFormationSpec(5)).toMatchObject({ tier: '5x1', capacity: 5, cols: 5, rows: 1 });
    expect(resolveBlockFormationSpec(10)).toMatchObject({ tier: '5x2', capacity: 10, cols: 5, rows: 2 });
    expect(resolveBlockFormationSpec(25)).toMatchObject({ tier: '5x5', capacity: 25, cols: 5, rows: 5 });
    expect(resolveBlockFormationSpec(3)).toBeNull();
    expect(resolveBlockFormationSpec(4)).toBeNull();

    const ten = spawnArmy(10);
    const pool = resolveFormationPool(ten.entities[0]);
    expect(pool.kind).toBe('squad');
    expect(pool.tier).toBe('5x2');
    expect(getFormationPoolMembers(pool)).toHaveLength(10);

    const three = spawnArmy(3);
    for (const e of three.entities) expect(three.system.getSquad(e)).toBeNull();
    expect(resolveFormationPool(three.entities[0])).toBeNull();
  });

  it('初始可见壳按队(50)→什(10)→伍(5)分档：11~50 人一律成队壳（如 18 人也是队 18/50），6~10 人成什、5 人成伍、1~4 人散兵', () => {
    const s18 = spawnArmy(18);
    const p18 = resolveFormationPool(s18.entities[0]);
    expect(p18.kind).toBe('team');
    expect(p18.capacity).toBe(50);
    expect(p18.aliveCount).toBe(18);
    expect(s18.entities.every(e => !!s18.system.getSquad(e))).toBe(true);

    const s8 = spawnArmy(8);
    const p8 = resolveFormationPool(s8.entities[0]);
    expect([p8.kind, p8.tier, p8.capacity, p8.aliveCount]).toEqual(['squad', '5x2', 10, 8]);

    const s5 = spawnArmy(5);
    const p5 = resolveFormationPool(s5.entities[0]);
    expect([p5.kind, p5.tier, p5.capacity, p5.aliveCount]).toEqual(['squad', '5x1', 5, 5]);

    const s3 = spawnArmy(3);
    expect(s3.entities.every(e => !s3.system.getSquad(e))).toBe(true);
  });

  it('共享 HP 池推导存活人数（阈值渐进减员）', () => {
    const base = { capacity: 25, maxHp: 2500, unitMaxHp: 100 };
    expect(derivePoolAliveCount({ ...base, hp: 2500 })).toBe(25);
    expect(derivePoolAliveCount({ ...base, hp: 2401 })).toBe(25);
    expect(derivePoolAliveCount({ ...base, hp: 2400 })).toBe(24);
    expect(derivePoolAliveCount({ ...base, hp: 101 })).toBe(2);
    expect(derivePoolAliveCount({ ...base, hp: 0 })).toBe(0);
  });

  it('编组优先保证 Boss/将领成员池：同阵营不同模板士兵优先补入将领队伍', () => {
    const system = new NpcSquadSystem();
    const guards = [];
    for (let index = 0; index < 10; index += 1) {
      const guard = createMockEntity(index);
      guard.factionId = 'han_government';
      guard.templateId = 'han_soldier';
      guards.push(guard);
    }
    const boss = createMockEntity(900);
    boss.factionId = 'han_government';
    boss.templateId = 'han_elite';
    boss.isBoss = true;
    // Boss 排在最后：编组仍须优先处理 Boss 并让同阵营士兵优先补入其成员池
    system.sync([...guards, boss]);

    const squad = system.getSquad(boss);
    expect(squad).toBeTruthy();
    expect(squad.commander).toBe(boss);
    expect(squad.members).toContain(boss);
    // P42：Boss + 10 护卫共 11 人属于 11~50 人队壳区间，整编为「队 11/50」（内部 1 个 25 容量 5×5 内部块），不拆 10+1 丢散兵
    expect(squad._internalBlock).toBe(true);
    expect(squad.capacity).toBe(25);
    expect(squad.members).toHaveLength(11);
    expect(guards.filter(guard => system.getSquad(guard) === squad)).toHaveLength(10);
    expect(guards.filter(guard => system.getSquad(guard) == null)).toHaveLength(0);
    const pool = resolveFormationPool(boss);
    expect(pool.kind).toBe('team');
    expect(pool.tier).toBe('team');
    expect(pool.capacity).toBe(50);
    expect(pool.aliveCount).toBe(11);
    expect(getFormationPoolMembers(pool)).toHaveLength(11);
  });

  it('人数壳阵破下钻（P41）：屯破只解本层壳由下层未破队壳接棒、不自动合回；什破拆伍、伍破散单兵', () => {
    const full = spawnArmy(100);
    const bigPool = resolveFormationPool(full.entities[0], 1000);
    expect(bigPool.kind).toBe('big');
    expect(bigPool.capacity).toBe(100);
    const broke = accumulateFormationBreak(bigPool.node, 100, 1000, 8000);
    expect(broke.brokeNow).toBe(true);
    expect(bigPool.node._dissolved).toBe(true);
    // 屯壳解散后不再占破阵计时，下层未破 50 人队壳立即接棒
    expect(isFormationBroken(bigPool.node, 1001)).toBe(false);
    const fallback = resolveFormationPool(full.entities[0], 1001);
    expect(fallback.kind).toBe('team');
    expect(fallback.capacity).toBe(50);
    expect(fallback.aliveCount).toBe(50);
    expect(full.entities[0].npcSquad).toBeTruthy();
    // 本场单向不可逆：到期也不会合回 100 人屯壳
    expect(resolveFormationPool(full.entities[0], 9001).kind).toBe('team');

    // 无 _sys 的裸节点保持原 8 秒阵破计时语义
    const bareNode = {};
    expect(accumulateFormationBreak(bareNode, 100, 1000, 8000).brokeNow).toBe(true);
    expect(isFormationBroken(bareNode, 1001)).toBe(true);
    expect(isFormationBroken(bareNode, 9001)).toBe(false);

    // 什 6/10 破 → 伍 5/5 + 1 散兵；伍壳破阵值满值不拆编制；伍 2/5→1/5 才破为 1 名无壳单兵
    const ten = spawnArmy(10);
    for (let i = 0; i < 4; i += 1) ten.entities[i].isDead = true;
    ten.system.sync(ten.entities);
    const shiPool = resolveFormationPool(ten.entities[5], 1000);
    expect(shiPool.kind).toBe('squad');
    expect(shiPool.tier).toBe('5x2');
    expect(shiPool.capacity).toBe(10);
    expect(shiPool.aliveCount).toBe(6);

    expect(accumulateFormationBreak(shiPool.node, 100, 1000, 8000).brokeNow).toBe(true);
    const inWu = ten.entities.filter(e => !e.isDead && e.npcSquad);
    const singlesAfterShi = ten.entities.filter(e => !e.isDead && !e.npcSquad);
    expect(inWu).toHaveLength(5);
    expect(singlesAfterShi).toHaveLength(1);
    expect(resolveFormationPool(singlesAfterShi[0], 1001)).toBeNull();

    const wuPool = resolveFormationPool(inWu[0], 1001);
    expect(wuPool.kind).toBe('squad');
    expect(wuPool.tier).toBe('5x1');
    expect(wuPool.capacity).toBe(5);
    expect(wuPool.aliveCount).toBe(5);

    // 伍破阵值满值：只进入阵破状态，伍壳保留不拆成 5 个单兵
    expect(accumulateFormationBreak(wuPool.node, 100, 1001, 8000).brokeNow).toBe(true);
    expect(wuPool.node._dissolved).toBe(false);
    expect(isFormationBroken(wuPool.node, 1002)).toBe(true);
    for (const member of inWu) {
      expect(member.npcSquad).toBe(wuPool.node);
      expect(resolveFormationPool(member, 1002).aliveCount).toBe(5);
    }

    // 减员到伍 2/5 仍保伍编制与分母 5
    inWu[2].isDead = true; inWu[3].isDead = true; inWu[4].isDead = true;
    ten.system.sync(ten.entities);
    const wu2 = resolveFormationPool(inWu[0], 9001);
    expect([wu2.tier, wu2.capacity, wu2.aliveCount]).toEqual(['5x1', 5, 2]);
    expect(inWu[0].npcSquad).toBe(wuPool.node);

    // 2/5 变 1/5：伍壳破，剩余 1 人立即按无壳单兵处理，sync 后正式摘除编制属性
    inWu[1].isDead = true;
    expect(resolveFormationPool(inWu[0], 9002)).toBeNull();
    ten.system.sync(ten.entities);
    expect(inWu[0].npcSquad).toBeNull();
    expect(inWu[0].npcSquadId).toBeNull();
    expect(resolveFormationPool(inWu[0])).toBeNull();
  });

  it('池 HP 汇总与同兵种分池', () => {
    const members = [
      createMockEntity(0, { unitClass: 'melee', hp: 80, maxHp: 100 }),
      createMockEntity(1, { unitClass: 'melee', hp: 60, maxHp: 100 }),
      createMockEntity(2, { unitClass: 'ranged', hp: 40, maxHp: 100 })
    ];
    const hp = computeFormationPoolHp(members);
    expect(hp.hp).toBe(180);
    expect(hp.maxHp).toBe(300);
    expect(hp.ratio).toBeCloseTo(0.6);
    expect(hp.unitMaxHp).toBeCloseTo(100);

    const groups = partitionFormationPoolByUnitClass(members);
    expect(groups.map(group => group.unitClass).sort()).toEqual(['melee', 'ranged']);
    expect(groups.find(group => group.unitClass === 'melee').members).toHaveLength(2);
  });
});
