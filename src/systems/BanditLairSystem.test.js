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
import { BanditLairSystem } from './BanditLairSystem.js';

function makeSystem(options = {}) {
  const events = [];
  const system = new BanditLairSystem({
    definitions: [{
      id: 'bandit.lair.test',
      garrisonManpower: 60,
      raidManpower: 24,
      raidIntervalDays: 3,
      treasureCopper: 450,
      treasureFood: 80,
      leaderHeroId: 'hero.bandit.test'
    }],
    getDay: () => 10,
    onEvent: (type, payload) => events.push({ type, payload }),
    ...options,
    config: {
      treasureCopper: 450,
      treasureFood: 80,
      ...(options.config || {})
    }
  });
  return { system, events };
}

describe('BanditLairSystem 剿灭、宝藏与重建', () => {
  it('首次剿灭发完整宝藏且幂等；第 7 日重建并清空暂存赃粮', () => {
    const { system, events } = makeSystem();
    system.resolveRaidSuccess({ armyId: 'missing', availableFood: 100 });
    const raid = system.createRaid({ lairId: 'bandit.lair.test', armyId: 'raid.1', day: 10 });
    expect(raid.ok).toBe(true);
    expect(system.resolveRaidSuccess({ armyId: 'raid.1', availableFood: 1000, day: 10 }))
      .toMatchObject({ ok: true, stolenFood: 120 });
    const cleared = system.clearLair({ lairId: 'bandit.lair.test', armyId: 'player', day: 12 });
    expect(cleared.ok).toBe(true);
    expect(cleared.reward).toMatchObject({
      copper: 450, food: 80, recoveredStolenFood: 120, heroId: 'hero.bandit.test'
    });
    expect(cleared.state).toMatchObject({ status: 'cleared', rebuildDay: 19, clearedCount: 1 });
    const replay = system.clearLair({ lairId: 'bandit.lair.test', day: 12 });
    expect(replay).toMatchObject({ ok: true, idempotent: true, reward: null });
    expect(events.filter(event => event.type === 'banditLair.cleared')).toHaveLength(1);

    expect(system.settleDay({ day: 18 }).rebuilt).toEqual([]);
    const rebuilt = system.settleDay({ day: 19 });
    expect(rebuilt.rebuilt).toEqual([{ lairId: 'bandit.lair.test', day: 19 }]);
    expect(system.getState('bandit.lair.test')).toMatchObject({
      status: 'active', stolenFood: 0, clearedCount: 1, lastRaidDay: null
    });
  });

  it('劫掠按比例与上限扣粮，重复结算不重复增加赃粮', () => {
    const { system } = makeSystem();
    system.createRaid({ lairId: 'bandit.lair.test', armyId: 'raid.1' });
    const first = system.resolveRaidSuccess({ armyId: 'raid.1', availableFood: 1000 });
    expect(first.stolenFood).toBe(120);
    const replay = system.resolveRaidSuccess({ armyId: 'raid.1', availableFood: 1000 });
    expect(replay.idempotent).toBe(true);
    expect(system.getState('bandit.lair.test')).toMatchObject({
      raidsSucceeded: 1, stolenFood: 120, totalLootedFood: 120
    });

    system.createRaid({ lairId: 'bandit.lair.test', armyId: 'raid.2', day: 20 });
    expect(system.resolveRaidSuccess({
      armyId: 'raid.2', availableFood: 10000, ratio: 0.5
    }).stolenFood).toBe(240);
  });

  it('劫掠间隔与同时存活队伍数限制；击败与成功不重复记账', () => {
    const { system } = makeSystem();
    expect(system.canSpawnRaid('bandit.lair.test', { day: 10 }).ok).toBe(true);
    system.createRaid({ lairId: 'bandit.lair.test', armyId: 'raid.1', day: 10 });
    expect(system.canSpawnRaid('bandit.lair.test', { day: 11 })).toMatchObject({
      ok: false, code: 'raidCooldown', nextRaidDay: 13
    });
    expect(system.canSpawnRaid('bandit.lair.test', { day: 13, activeRaids: 1 }))
      .toMatchObject({ ok: false, code: 'raidActive' });
    system.resolveRaidDefeated({ armyId: 'raid.1' });
    system.resolveRaidSuccess({ armyId: 'raid.1', availableFood: 500 });
    expect(system.getState('bandit.lair.test')).toMatchObject({
      raidsDefeated: 1, raidsSucceeded: 0
    });
  });

  it('序列化/恢复保留重建日、赃粮与劫掠队；未知定义不凭空恢复', () => {
    const { system } = makeSystem();
    system.createRaid({ lairId: 'bandit.lair.test', armyId: 'raid.1' });
    system.resolveRaidSuccess({ armyId: 'raid.1', availableFood: 100 });
    system.clearLair({ lairId: 'bandit.lair.test', day: 10 });
    const snapshot = system.serialize();
    const restored = makeSystem().system;
    expect(restored.restore(snapshot)).toMatchObject({ ok: true, lairs: 1, raids: 1 });
    expect(restored.getState('bandit.lair.test')).toMatchObject({
      status: 'cleared', rebuildDay: 17, stolenFood: 12
    });
    expect(restored.getRaid('raid.1')).toMatchObject({ status: 'succeeded', stolenFood: 12 });
    restored.restore({ states: [['bandit.unknown', { status: 'active' }]] });
    expect(restored.getState('bandit.unknown')).toBeNull();
  });
});
