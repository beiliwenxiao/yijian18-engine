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

  it('100 人百人满编时解析为百人大队池；不足百人落回方阵块', () => {
    const full = spawnArmy(100);
    const fullPool = resolveFormationPool(full.entities[0]);
    expect(fullPool.kind).toBe('big');
    expect(fullPool.capacity).toBe(100);
    expect(getFormationPoolMembers(fullPool)).toHaveLength(100);

    const partial = spawnArmy(40);
    const partialPool = resolveFormationPool(partial.entities[0]);
    expect(partialPool.kind).toBe('squad');
    expect(partialPool.tier).toBe('5x5');
    expect(partialPool.aliveCount).toBe(25);
  });

  it('方阵块规格：10 人 3×3+1 / 16 人 4×4 / 25 人 5×5 / 9 人 3×3', () => {
    expect(resolveBlockFormationSpec(10)).toMatchObject({ tier: '3x3+1', capacity: 10 });
    expect(resolveBlockFormationSpec(16)).toMatchObject({ tier: '4x4', capacity: 16 });
    expect(resolveBlockFormationSpec(25)).toMatchObject({ tier: '5x5', capacity: 25 });
    expect(resolveBlockFormationSpec(9)).toMatchObject({ tier: '3x3', capacity: 9 });

    const ten = spawnArmy(10);
    const pool = resolveFormationPool(ten.entities[0]);
    expect(pool.kind).toBe('squad');
    expect(pool.tier).toBe('3x3+1');
    expect(getFormationPoolMembers(pool)).toHaveLength(10);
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
    expect(squad.members).toHaveLength(11);
    expect(squad.members.filter(member => member !== boss)).toHaveLength(10);
    expect(guards.every(guard => system.getSquad(guard) === squad)).toBe(true);
    expect(resolveFormationPool(boss).kind).toBe('squad');
    expect(getFormationPoolMembers(resolveFormationPool(boss))).toHaveLength(11);
  });

  it('阵破降级：高层满编池阵破时回退方阵块，方阵块阵破时散为单兵（到期自动恢复）', () => {
    const full = spawnArmy(100);
    const bigPool = resolveFormationPool(full.entities[0], 1000);
    expect(bigPool.kind).toBe('big');
    const broke = accumulateFormationBreak(bigPool.node, 100, 1000, 8000);
    expect(broke.brokeNow).toBe(true);
    expect(isFormationBroken(bigPool.node, 1001)).toBe(true);
    const fallback = resolveFormationPool(full.entities[0], 1001);
    expect(fallback.kind).toBe('squad');
    expect(fallback.tier).toBe('5x5');
    // 到期自动恢复
    expect(isFormationBroken(bigPool.node, 9001)).toBe(false);
    expect(resolveFormationPool(full.entities[0], 9001).kind).toBe('big');

    const ten = spawnArmy(10);
    const squadPool = resolveFormationPool(ten.entities[0], 1000);
    expect(squadPool.kind).toBe('squad');
    expect(accumulateFormationBreak(squadPool.node, 100, 1000, 8000).brokeNow).toBe(true);
    expect(resolveFormationPool(ten.entities[0], 1001)).toBeNull();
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
