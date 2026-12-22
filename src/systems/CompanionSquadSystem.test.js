/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @date      2026-11-10
 ************************************************************/

import { describe, expect, it } from 'vitest';
import { CompanionSquadSystem, COMPANION_STANCES, resolveCommandCap } from './CompanionSquadSystem.js';

function createSystem(overrides = {}) {
  let now = 0;
  const events = [];
  const spawned = [];
  const system = new CompanionSquadSystem({
    rule: overrides.rule,
    now: () => now,
    getCommand: overrides.getCommand || (() => 60),
    getRankValue: overrides.getRankValue || (() => 20),
    spawnMember: overrides.spawnMember || (unitId => {
      spawned.push(unitId);
      return true;
    }),
    onEvent: (event, payload) => events.push({ event, payload })
  });
  return { system, events, spawned, advance: ms => { now += ms; }, get now() { return now; } };
}

describe('M3 3A · CompanionSquadSystem 兵力池', () => {
  it('可统兵 = (统率 + 官职值) × 50，封顶 10000；同屏上限缺省取 capacityMax', () => {
    const { system } = createSystem({ getCommand: () => 88, getRankValue: () => 0 });
    expect(system.getCommandCap()).toBe(4400);
    expect(system.getCapacity()).toBe(2000);
    const maxed = createSystem({ getCommand: () => 100, getRankValue: () => 100 });
    expect(maxed.system.getCommandCap()).toBe(10000);
    const clamped = createSystem({
      rule: { capacityMax: 30 },
      getCommand: () => 100,
      getRankValue: () => 100
    });
    expect(clamped.system.getCapacity()).toBe(30);
    expect(clamped.system.getCommandCap()).toBe(10000);
  });

  it('同屏上限 screenCap 可配置，且不得高于 capacityMax', () => {
    expect(createSystem({ rule: { capacityMax: 100, screenCap: 60 } }).system.getCapacity()).toBe(60);
    expect(createSystem({ rule: { capacityMax: 30, screenCap: 80 } }).system.getCapacity()).toBe(30);
  });

  it('纯函数口径唯一：可统兵非负、封顶可传', () => {
    expect(resolveCommandCap({ command: 20, rankValue: 0 })).toBe(1000);
    expect(resolveCommandCap({ command: 88, rankValue: 0 })).toBe(4400);
    expect(resolveCommandCap({ command: 88, rankValue: 32 })).toBe(6000);
    expect(resolveCommandCap({ command: 100, rankValue: 100 })).toBe(10000);
    expect(resolveCommandCap({ command: 100, rankValue: 100, cap: 5000 })).toBe(5000);
    expect(resolveCommandCap({ command: -10, rankValue: -10 })).toBe(0);
  });

  it('超出同屏上限的名册/编入被拒绝（不静默截断）', () => {
    const { system } = createSystem({ rule: { capacityMax: 10 } });
    expect(system.getCapacity()).toBe(10);
    const ids = Array.from({ length: 11 }, (_, index) => `u${index}`);
    expect(system.setRoster({ unitIds: ids })).toMatchObject({ ok: false, code: 'capacityExceeded' });
    expect(system.setRoster({ unitIds: ids.slice(0, 10) })).toMatchObject({ ok: true, count: 10 });
    expect(system.assign(['u10'])).toMatchObject({ ok: false, code: 'capacityExceeded' });
  });

  it('总兵力 = 在册 + 后备；超可统兵的编入被拒绝（legionFull）', () => {
    const { system } = createSystem({ getCommand: () => 2, getRankValue: () => 0 });
    expect(system.getCommandCap()).toBe(100);
    system.setRoster({ unitIds: ['a', 'b'], reserve: 3 });
    expect(system.getTroops()).toBe(5);
    expect(system.getReserve()).toBe(3);
    system.addReserve(95);
    expect(system.getTroops()).toBe(100);
    expect(system.assign(['c'])).toMatchObject({ ok: false, code: 'legionFull' });
    system.addReserve(-98);
    expect(system.getReserve()).toBe(0);
    // 已入后备的出兵位：重入 spawn / 读档时按已消耗跳过
    system.consumePlacement('S02-army-guard-3');
    expect(system.isConsumedPlacement('S02-army-guard-3')).toBe(true);
    expect(system.isConsumedPlacement('S02-army-guard-4')).toBe(false);
  });
});

describe('M3 3A · CompanionSquadSystem 士气账', () => {
  it('初值 60；休整 +3/日不重复；驻扎同日取高不叠乘', () => {
    const { system } = createSystem();
    expect(system.getSnapshot().morale).toBe(60);
    expect(system.rest(3)).toMatchObject({ ok: true, applied: true });
    expect(system.getSnapshot().morale).toBe(63);
    expect(system.rest(3)).toMatchObject({ ok: true, applied: false });
    expect(system.camp(3)).toMatchObject({ ok: true, applied: false });
    // 同一天先驻扎(+2)再休整(+3)：只补差 1，不叠乘成 +5
    expect(system.camp(4)).toMatchObject({ ok: true, applied: true });
    expect(system.getSnapshot().morale).toBe(65);
    expect(system.rest(4)).toMatchObject({ ok: true, applied: true });
    expect(system.getSnapshot().morale).toBe(66);
  });

  it('阵亡 -2/人、单场封顶 -10；胜利 +5 按 battleId 幂等', () => {
    const { system } = createSystem();
    system.setRoster({ unitIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] });
    for (let index = 0; index < 7; index += 1) {
      system.reportMemberDowned(['a', 'b', 'c', 'd', 'e', 'f', 'g'][index], { battleId: 'b1' });
    }
    expect(system.getSnapshot().morale).toBe(50);
    system.reportMemberDowned('a', { battleId: 'b2' });
    expect(system.getSnapshot().morale).toBe(48);
    expect(system.reportBattleResult({ battleId: 'b2', victory: true })).toMatchObject({ applied: true });
    expect(system.getSnapshot().morale).toBe(53);
    expect(system.reportBattleResult({ battleId: 'b2', victory: true })).toMatchObject({ idempotent: true });
    expect(system.getSnapshot().morale).toBe(53);
  });

  it('士气 < 10 锁定防守档并拒绝冲锋档', () => {
    const { system } = createSystem();
    system.setRoster({ unitIds: ['a'], morale: 9 });
    expect(system.setStance('charge')).toMatchObject({ ok: false, code: 'moraleLocked' });
    expect(system.setStance('assault')).toMatchObject({ ok: false, code: 'moraleLocked' });
    expect(system.setStance('hold')).toMatchObject({ ok: true, stance: 'hold' });
  });

  it('连续 3 日未休整 -3/日；休整清零计时', () => {
    const { system } = createSystem();
    system.setRoster({ unitIds: ['a'], day: 1 });
    expect(system.onDayChanged(2)).toMatchObject({ decayed: false });
    expect(system.onDayChanged(4)).toMatchObject({ decayed: true });
    expect(system.getSnapshot().morale).toBe(57);
    expect(system.onDayChanged(4)).toMatchObject({ idempotent: true });
    system.rest(4);
    expect(system.onDayChanged(5)).toMatchObject({ decayed: false });
  });
});

describe('M3 3A · CompanionSquadSystem 五档与冲锋', () => {
  it('五档全集可切；冲锋 4s 后自动转进攻', () => {
    const { system, events } = createSystem();
    for (const stance of COMPANION_STANCES) {
      expect(system.setStance(stance.key)).toMatchObject({ ok: true, stance: stance.key });
    }
    expect(system.setStance('charge')).toMatchObject({ ok: true, stance: 'charge' });
    expect(system.tick(3999)).toMatchObject({ chargeConverted: false });
    expect(system.tick(1)).toMatchObject({ chargeConverted: true });
    expect(system.getStance()).toBe('assault');
    expect(events.some(entry => entry.event === 'companion.stanceChanged' && entry.payload.to === 'assault')).toBe(true);
  });

  it('玩家倒地自动防守，起立恢复原档', () => {
    const { system } = createSystem();
    system.setStance('assault');
    system.setPlayerDowned(true);
    expect(system.getStance()).toBe('hold');
    system.setPlayerDowned(false);
    expect(system.getStance()).toBe('assault');
  });
});

describe('M3 3A · CompanionSquadSystem 补位', () => {
  it('阵亡扣后备 1 兵，约 8s 后补位；后备为空中断并上报', () => {
    const { system, spawned, advance, events } = createSystem();
    system.setRoster({ unitIds: ['a', 'b'], reserve: 1 });
    system.reportMemberDowned('a', { battleId: 'b1' });
    expect(system.reserve).toBe(0);
    advance(7999);
    expect(system.tick(0).reinforced).toEqual([]);
    advance(1);
    expect(system.tick(0).reinforced).toEqual(['a']);
    expect(spawned).toEqual(['a']);
    expect(system.members.get('a').state).toBe('active');

    system.reportMemberDowned('b', { battleId: 'b1' });
    expect(events.some(entry => entry.event === 'companion.replenishBlocked')).toBe(true);
    expect(system.reinforcements.length).toBe(0);
  });

  it('逐帧重复上报倒地不重复扣后备；阵亡后已付账的补位照常到场', () => {
    const { system, advance } = createSystem();
    system.setRoster({ unitIds: ['a'], reserve: 5 });
    system.reportMemberDowned('a', { battleId: 'b1' });
    system.reportMemberDowned('a', { battleId: 'b1' });
    expect(system.reserve).toBe(4);
    system.reportMemberKilled('a', { battleId: 'b1' });
    expect(system.hasPendingRefill('a')).toBe(true);
    expect(system.reserve).toBe(4);
    advance(8000);
    expect(system.tick(0).reinforced).toEqual(['a']);
    expect(system.members.get('a').state).toBe('active');
    // 无补位在途的阵亡：refillFromReserve 扣 1 后备并登记补位
    system.reportMemberKilled('a', { battleId: 'b1' });
    expect(system.reserve).toBe(3);
    expect(system.hasPendingRefill('a')).toBe(true);
  });
});

describe('P0 兵力统一 · 战略减员', () => {
  it('先扣后备再移除可牺牲名册位，受保护将领保留', () => {
    const { system } = createSystem();
    system.setRoster({ unitIds: ['general', 'soldier.a', 'soldier.b'], reserve: 2 });
    const result = system.applyStrategicLosses(4, { protectedIds: ['general'] });
    expect(result).toMatchObject({
      requested: 4,
      applied: 4,
      reserveLost: 2,
      unapplied: 0,
      unitIds: ['soldier.b', 'soldier.a']
    });
    expect(system.reserve).toBe(0);
    expect(system.unitIds).toEqual(['general']);
    expect(system.getTroops()).toBe(1);
  });

  it('超过可牺牲兵力时返回 unapplied，不删除受保护将领', () => {
    const { system } = createSystem();
    system.setRoster({ unitIds: ['general'], reserve: 0 });
    const result = system.applyStrategicLosses(3, { protectedIds: ['general'] });
    expect(result).toMatchObject({ applied: 0, unapplied: 3, unitIds: [] });
    expect(system.unitIds).toEqual(['general']);
  });
});

describe('M3 3A · CompanionSquadSystem 快照', () => {
  it('serialize/restore 往返保持名册、档位、士气、后备与补位在途', () => {
    const { system } = createSystem();
    system.setRoster({ unitIds: ['a', 'b'], morale: 42, reserve: 3 });
    system.setStance('retreat');
    system.getBlueprint = () => ({ definitionId: 'enemy.x', faction: 'ally' });
    system.reportMemberDowned('a', { battleId: 'b1' });
    const snapshot = system.serialize();

    const fresh = createSystem().system;
    expect(fresh.restore(snapshot)).toMatchObject({ ok: true });
    expect(fresh.unitIds).toEqual(['a', 'b']);
    expect(fresh.getStance()).toBe('retreat');
    expect(fresh.getSnapshot().morale).toBe(40);
    expect(fresh.reserve).toBe(2);
    expect(fresh.reinforcements).toHaveLength(1);
    expect(fresh.reinforcements[0]).toMatchObject({ unitId: 'a', blueprint: { definitionId: 'enemy.x' } });
    expect(fresh.hasPendingRefill('a')).toBe(true);
    expect(fresh.restore(null)).toMatchObject({ ok: false, code: 'invalidSnapshot' });
  });
});
