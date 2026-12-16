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

import { describe, it, expect, vi } from 'vitest';
import { PrisonerSystem } from './PrisonerSystem.js';

function makeSystem(options = {}) {
  const reinforced = [];
  const costs = [];
  const released = [];
  const system = new PrisonerSystem({
    getDay: () => 10,
    getCommandCap: () => 1000,
    getTroops: () => 100,
    getAttributes: () => ({ command: 50, politics: 80 }),
    consumeRecruitCost: payload => { costs.push(payload); return { ok: true }; },
    reinforceArmy: payload => { reinforced.push(payload); return { ok: true, added: payload.count }; },
    releaseToCity: payload => { released.push(payload); return { ok: true }; },
    rng: () => 0.5,
    ...options
  });
  return { system, reinforced, costs, released };
}

describe('PrisonerSystem 来源幂等与容量', () => {
  it('同 battleId+resultId 只入账一次；超额进入待处理', () => {
    const { system } = makeSystem();
    const first = system.admit({ armyId: 'a1', battleId: 'b1', resultId: 'r1', count: 120 });
    expect(first).toMatchObject({ ok: true, count: 120, accepted: 100, overflow: 20 });
    expect(system.getPrisoners('a1')).toBe(120);
    const replay = system.admit({ armyId: 'a1', battleId: 'b1', resultId: 'r1', count: 120 });
    expect(replay).toMatchObject({ ok: true, idempotent: true });
    expect(system.getPrisoners('a1')).toBe(120);
    expect(system.getPendingOverflow('b1', 'r1')).toBe(20);
  });

  it('容量最低 8；不同 resultId 不互相去重', () => {
    const { system } = makeSystem({ getCommandCap: () => 0 });
    expect(system.getCapacity('a1')).toBe(8);
    system.admit({ armyId: 'a1', battleId: 'b1', resultId: 'r1', count: 1 });
    system.admit({ armyId: 'a1', battleId: 'b1', resultId: 'r2', count: 1 });
    expect(system.getPrisoners('a1')).toBe(2);
    expect(system.sources.size).toBe(2);
  });

  it('释放超额：外部城市效果成功后扣池并清来源 overflow', () => {
    const { system, released } = makeSystem();
    system.admit({ armyId: 'a1', battleId: 'b1', resultId: 'r1', count: 150 });
    const result = system.resolveOverflow({
      armyId: 'a1', battleId: 'b1', resultId: 'r1', action: 'release', count: 50, cityId: 'c1'
    });
    expect(result).toMatchObject({ ok: true, count: 50, sourceOverflow: 0, prisoners: 100 });
    expect(released[0]).toMatchObject({ cityId: 'c1', count: 50 });
  });

  it('外部释放失败不扣俘虏', () => {
    const { system } = makeSystem({ releaseToCity: () => ({ ok: false, code: 'cityDown' }) });
    system.admit({ armyId: 'a1', battleId: 'b1', count: 10 });
    const result = system.release({ armyId: 'a1', count: 5, cityId: 'c1' });
    expect(result).toMatchObject({ ok: false, code: 'cityDown' });
    expect(system.getPrisoners('a1')).toBe(10);
  });
});

describe('PrisonerSystem 过夜招降', () => {
  it('按名额逐个判定，只移除招降与逃跑者，收取 30% 征兵成本', () => {
    let roll = 0;
    const { system, reinforced, costs } = makeSystem({
      // 0.5 用于名额；后续交替 0（成功）/0.99（逃跑或继续，按概率边界）
      rng: () => { roll += 1; return roll === 1 ? 0.5 : (roll % 2 === 0 ? 0 : 0.5); }
    });
    system.admit({ armyId: 'a1', battleId: 'b1', count: 200 });
    const result = system.recruitOvernight({ armyId: 'a1', day: 10 });
    expect(result.ok).toBe(true);
    expect(result.processed).toBeGreaterThan(0);
    expect(result.recruited).toBeGreaterThan(0);
    expect(reinforced).toHaveLength(1);
    expect(costs[0]).toMatchObject({
      food: result.processed * 3,
      coin: result.processed * 300
    });
    expect(system.getPrisoners('a1')).toBe(result.remaining);
  });

  it('领兵上限已满：不扣资源、不招人，返回明确提示', () => {
    const { system, costs } = makeSystem({ getTroops: () => 1000 });
    system.admit({ armyId: 'a1', battleId: 'b1', count: 20 });
    const result = system.recruitOvernight({ armyId: 'a1' });
    expect(result).toMatchObject({ ok: false, code: 'legionFull' });
    expect(result.message).toContain('领兵上限');
    expect(costs).toHaveLength(0);
    expect(system.getPrisoners('a1')).toBe(20);
  });

  it('同日重复过夜幂等；资源不足不扣俘虏', () => {
    const { system, costs } = makeSystem();
    // 俘虏数大于每晚处理名额，保证首次结算后池中仍有人，才能验证“同日已休整”幂等。
    system.admit({ armyId: 'a1', battleId: 'b1', count: 5000 });
    const first = system.recruitOvernight({ armyId: 'a1', day: 10 });
    const second = system.recruitOvernight({ armyId: 'a1', day: 10 });
    expect(second).toMatchObject({ ok: true, skipped: true, code: 'alreadyRested' });
    expect(costs).toHaveLength(1);

    const poor = makeSystem({ consumeRecruitCost: () => ({ ok: false, code: 'insufficientResources' }) });
    poor.system.admit({ armyId: 'a1', battleId: 'b2', count: 20 });
    const failed = poor.system.recruitOvernight({ armyId: 'a1', day: 11 });
    expect(failed).toMatchObject({ ok: false, code: 'insufficientResources' });
    expect(poor.system.getPrisoners('a1')).toBe(20);
    expect(first.ok).toBe(true);
  });
});

describe('P2 俘虏后勤', () => {
  it('随军粮耗按人数计算；入狱后不再占军团军粮', () => {
    const { system } = makeSystem();
    system.admit({ armyId: 'a1', battleId: 'b1', count: 10 });
    expect(system.getDailyFoodConsumption('a1', 0.4)).toBe(4);
    const pool = system.pools.get('a1');
    pool.prisonCityId = 'city.1';
    expect(system.getDailyFoodConsumption('a1', 0.4)).toBe(0);
  });

  it('行军减速随俘虏比例增加，封顶 30%', () => {
    const { system } = makeSystem({ getTroops: () => 100 });
    system.admit({ armyId: 'a1', battleId: 'b1', count: 50 });
    expect(system.getMarchSpeedMultiplier('a1')).toBeCloseTo(0.7);
    system.admit({ armyId: 'a1', battleId: 'b2', count: 1000 });
    expect(system.getMarchSpeedMultiplier('a1')).toBe(0.7);
  });

  it('断粮时俘虏逃跑或死亡并从池中扣除', () => {
    const { system } = makeSystem({ rng: () => 0.5 });
    system.admit({ armyId: 'a1', battleId: 'b1', count: 100 });
    const result = system.settleStarvation('a1', { severity: 2, day: 12 });
    expect(result.escaped + result.dead).toBeGreaterThan(0);
    expect(result.remaining).toBe(100 - result.escaped - result.dead);
    expect(system.getPrisoners('a1')).toBe(result.remaining);
  });
});

describe('P2 AI 监狱循环', () => {
  it('每 30 日处理一轮，三轮后出售剩余俘虏', () => {
    const sold = [];
    const { system } = makeSystem({
      // 0.8 高于招降成功率（约 0.77）且低于逃跑判定阈值，保证既不被招走也不逃跑。
      rng: () => 0.8,
      resolvePrisonCity: () => ({ cityId: 'city.ai', factionId: 'han' }),
      sellPrisoners: payload => { sold.push(payload); return { ok: true }; }
    });
    system.admit({ armyId: 'ai1', battleId: 'b1', count: 20, day: 1 });
    system.settleAiAfterBattle('ai1', { day: 1 });
    expect(system.pools.get('ai1').prisonCityId).toBe('city.ai');
    expect(system.settlePrisonDay('ai1', { day: 20 }).skipped).toBe(true);
    expect(system.settlePrisonDay('ai1', { day: 31 }).round).toBe(1);
    expect(system.settlePrisonDay('ai1', { day: 61 }).round).toBe(2);
    const third = system.settlePrisonDay('ai1', { day: 91 });
    expect(third.round).toBe(3);
    expect(sold).toHaveLength(1);
    expect(sold[0].count).toBe(third.sold);
    expect(system.getPrisoners('ai1')).toBe(0);
  });
});

describe('P3 押送与营救', () => {
  function makeEscortSystem(extra = {}) {
    const units = new Map();
    const rescued = [];
    const bandits = [];
    const system = new PrisonerSystem({
      getDay: () => 10,
      getCommandCap: () => 1000,
      getTroops: () => 500,
      getArmyContext: () => ({ factionId: 'player', position: { x: 0, y: 0 } }),
      deductGuards: ({ armyId, count }) => ({ ok: true, applied: count }),
      registerEscortUnit: escort => { units.set(escort.escortId, { ...escort }); return { ok: true }; },
      unregisterEscortUnit: ({ escortId }) => { units.delete(escortId); return { ok: true }; },
      rescuePrisoners: payload => { rescued.push(payload); return { ok: true, rescued: payload.count }; },
      spawnBandits: payload => { bandits.push(payload); return { ok: true, spawned: 1 }; },
      ...extra
    });
    return { system, units, rescued, bandits };
  }

  it('派出押送队从军团池扣除俘虏并注册大地图单位；抵达城市后入狱', () => {
    const { system, units } = makeEscortSystem();
    system.admit({ armyId: 'player', battleId: 'b1', count: 20 });
    const created = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'enemy', count: 20, destinationCityId: 'city.1', day: 10
    });
    expect(created.ok).toBe(true);
    expect(created.escort.guards).toBe(4);
    expect(system.getPrisoners('player')).toBe(0);
    expect(units.has(created.escortId)).toBe(true);
    const arrived = system.arriveEscort(created.escortId, { day: 12 });
    expect(arrived.ok).toBe(true);
    expect(system.pools.get('player').prisonCityId).toBe('city.1');
    expect(system.getPrisoners('player')).toBe(20);
    expect(units.size).toBe(0);
  });

  it('押送队被同一阵营击败：俘虏救回胜方，不化盗匪', () => {
    const { system, rescued, bandits } = makeEscortSystem();
    system.admit({ armyId: 'player', battleId: 'b1', count: 20 });
    const created = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'enemy', count: 20, destinationCityId: 'city.1', day: 10
    });
    const defeated = system.defeatEscort(created.escortId, {
      winnerArmyId: 'enemy.army', winnerFactionId: 'enemy', day: 11
    });
    expect(defeated).toMatchObject({ ok: true, count: 20, rescued: 20, bandits: 0, dispersed: 0 });
    expect(rescued[0]).toMatchObject({ armyId: 'enemy.army', count: 20 });
    expect(bandits).toHaveLength(0);
  });

  it('押送队被其他阵营击败：部分化盗匪，其余流散', () => {
    const { system, rescued, bandits } = makeEscortSystem();
    system.admit({ armyId: 'player', battleId: 'b1', count: 20 });
    const created = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'enemy', count: 20, destinationCityId: 'city.1', day: 10
    });
    const defeated = system.defeatEscort(created.escortId, {
      winnerArmyId: 'bandit.army', winnerFactionId: 'bandit', day: 11
    });
    expect(defeated).toMatchObject({ ok: true, rescued: 0, bandits: 6, dispersed: 14 });
    expect(rescued).toHaveLength(0);
    expect(bandits[0]).toMatchObject({ count: 6 });
  });

  it('城市易主时监狱归属更新', () => {
    const { system } = makeEscortSystem();
    system.admit({ armyId: 'ai1', battleId: 'b1', count: 10 });
    system.pools.get('ai1').prisonCityId = 'city.1';
    system.pools.get('ai1').prisonFactionId = 'han';
    const changed = system.transferCityPrisons({ cityId: 'city.1', toFactionId: 'yellow_turban' });
    expect(changed.ok).toBe(true);
    expect(changed.changed).toHaveLength(1);
    expect(system.pools.get('ai1').prisonFactionId).toBe('yellow_turban');
  });
});

describe('P4 武将战俘、赎金与保护名单', () => {
  function makeHeroSystem(extra = {}) {
    const paid = [];
    const enlisted = [];
    const executed = [];
    const system = new PrisonerSystem({
      getDay: () => 20,
      getCommandCap: () => 1000,
      getTroops: () => 500,
      getHeroInfo: ({ heroId }) => ({
        heroId,
        factionId: heroId === 'hero.protected' ? 'yellow_turban' : 'han',
        level: 4,
        command: 50,
        politics: 40,
        rankValue: 32
      }),
      payRansom: payload => { paid.push(payload); return { ok: true, paid: payload.amount }; },
      enlistHero: payload => { enlisted.push(payload); return { ok: true }; },
      executeHeroEffects: payload => { executed.push(payload); return { ok: true }; },
      config: { hero: { protectedFactions: ['yellow_turban'], protectedHeroes: ['hero.plot'] } },
      ...extra
    });
    return { system, paid, enlisted, executed };
  }

  it('保护名单内武将不可俘、不可处斩；普通武将可俘且不占普通容量', () => {
    const { system } = makeHeroSystem();
    expect(system.captureHero({ heroId: 'hero.plot', captorArmyId: 'player' }))
      .toMatchObject({ ok: false, code: 'heroProtected' });
    expect(system.captureHero({ heroId: 'hero.protected', captorArmyId: 'player' }))
      .toMatchObject({ ok: false, code: 'heroProtected' });
    const captured = system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han', battleId: 'b1'
    });
    expect(captured.ok).toBe(true);
    expect(system.listHeroPrisoners('player')).toEqual(['hero.generic']);
    expect(system.getPrisoners('player')).toBe(0);
    expect(system.getCapacity('player')).toBe(100);
    expect(system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player' }))
      .toMatchObject({ ok: true, idempotent: true });
    // 把普通武将移出清单后才可处斩（保护武将始终拒绝）
    expect(system.executeHero({ heroId: 'hero.plot' })).toMatchObject({ ok: false, code: 'heroNotPrisoner' });
  });

  it('赎金按统御/官职/等级/政治定价；付款失败不移除战俘', () => {
    let fail = true;
    const paid = [];
    const { system } = makeHeroSystem({
      payRansom: payload => {
        if (fail) return { ok: false, code: 'insufficientCopper' };
        paid.push(payload);
        return { ok: true };
      }
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const price = system.getHeroRansom('hero.generic');
    expect(price.amount).toBe(300 + 50 * 30 + 32 * 80 + 4 * 120 + 40 * 10);
    const failed = system.ransomHero({ heroId: 'hero.generic', payerFactionId: 'han' });
    expect(failed).toMatchObject({ ok: false, code: 'insufficientCopper' });
    expect(system.listHeroPrisoners('player')).toEqual(['hero.generic']);
    fail = false;
    const done = system.ransomHero({ heroId: 'hero.generic', payerFactionId: 'han' });
    expect(done).toMatchObject({ ok: true, status: 'ransomed', factionId: 'han', amount: price.amount });
    expect(paid[0]).toMatchObject({ heroId: 'hero.generic', amount: price.amount, payerFactionId: 'han' });
    expect(system.listHeroPrisoners('player')).toEqual([]);
  });

  it('劝降武将调用 enlisting 端口并归入招降方；押送途中不可招降', () => {
    const { system, enlisted } = makeHeroSystem({
      getArmyContext: ({ armyId }) => ({ factionId: armyId === 'player' ? 'yellow_turban' : 'han', position: { x: 0, y: 0 } }),
      deductGuards: ({ count }) => ({ ok: true, applied: count }),
      registerEscortUnit: () => ({ ok: true }),
      unregisterEscortUnit: () => ({ ok: true })
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const recruited = system.recruitHero({ heroId: 'hero.generic', armyId: 'player' });
    expect(recruited).toMatchObject({ ok: true, status: 'recruited', factionId: 'yellow_turban', armyId: 'player' });
    expect(enlisted[0]).toMatchObject({ heroId: 'hero.generic', factionId: 'yellow_turban', armyId: 'player' });
    expect(system.listHeroPrisoners('player')).toEqual([]);

    system.captureHero({ heroId: 'hero.other', captorArmyId: 'player', originFactionId: 'han' });
    const escort = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'han', count: 0, heroIds: ['hero.other'],
      destinationCityId: 'city.1', day: 20
    });
    expect(escort.ok).toBe(true);
    expect(system.recruitHero({ heroId: 'hero.other', armyId: 'player' }))
      .toMatchObject({ ok: false, code: 'heroInTransit' });
  });

  it('押送队抵达归还武将；被同阵营击败时救回武将', () => {
    const rescued = [];
    const units = new Map();
    const { system } = makeHeroSystem({
      getArmyContext: () => ({ factionId: 'player', position: { x: 0, y: 0 } }),
      deductGuards: ({ count }) => ({ ok: true, applied: count }),
      registerEscortUnit: e => { units.set(e.escortId, e); return { ok: true }; },
      unregisterEscortUnit: ({ escortId }) => { units.delete(escortId); return { ok: true }; },
      rescuePrisoners: payload => { rescued.push(payload); return { ok: true, rescued: payload.count, heroIds: payload.heroIds }; }
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'enemy' });
    // 武将不占普通俘虏数：押送 5 名普通俘虏需先有普通兵源入账。
    system.admit({ armyId: 'player', battleId: 'b.ordinary', count: 5 });
    const arrived = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'enemy', count: 5, heroIds: ['hero.generic'],
      destinationCityId: 'city.1', day: 20
    });
    expect(arrived.ok).toBe(true);
    system.arriveEscort(arrived.escortId, { day: 22 });
    expect(system.listHeroPrisoners('player')).toEqual(['hero.generic']);

    const second = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'enemy', count: 5, heroIds: ['hero.generic'],
      destinationCityId: 'city.1', day: 23
    });
    const defeated = system.defeatEscort(second.escortId, {
      winnerArmyId: 'enemy.army', winnerFactionId: 'enemy', day: 24
    });
    expect(defeated).toMatchObject({ ok: true, heroesRescued: ['hero.generic'], heroesReleased: [] });
    expect(rescued[0].heroIds).toEqual(['hero.generic']);
  });
});

describe('PrisonerSystem 快照', () => {
  it('序列化/恢复保留池子、来源幂等键与最近招降日', () => {
    const { system } = makeSystem();
    // 多于每晚名额，确保招降后仍有剩余俘虏，读档后才会命中 lastRecruitDay 幂等分支。
    system.admit({ armyId: 'a1', battleId: 'b1', resultId: 'r1', count: 5000 });
    system.recruitOvernight({ armyId: 'a1', day: 10 });
    const snapshot = system.serialize();
    const restored = makeSystem().system;
    expect(restored.restore(snapshot)).toMatchObject({ ok: true, pools: 1, sources: 1 });
    expect(restored.getSource('b1', 'r1')).toMatchObject({ count: 5000 });
    const replay = restored.admit({ armyId: 'a1', battleId: 'b1', resultId: 'r1', count: 5000 });
    expect(replay.idempotent).toBe(true);
    expect(restored.recruitOvernight({ armyId: 'a1', day: 10 }).code).toBe('alreadyRested');
  });
});
