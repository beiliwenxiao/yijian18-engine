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
import {
  PrisonerSystem,
  resolveHeroCaptureChance,
  rollHeroBattleOutcome
} from './PrisonerSystem.js';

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

  it('Q7：自动选城接收 battleId/resultId；手动释放按批次 pool 数生成种子', () => {
    const calls = [];
    const { system } = makeSystem({
      resolveReleaseCity: payload => {
        calls.push(payload);
        return { ok: true, cityId: 'c1' };
      }
    });
    system.admit({ armyId: 'a1', battleId: 'b1', count: 10 });
    system.release({ armyId: 'a1', count: 2 });
    expect(calls[0]).toMatchObject({
      armyId: 'a1', count: 2, battleId: 'release:a1:10', resultId: 'n:2'
    });

    system.resolveOverflow({
      armyId: 'a1', battleId: 'b1', resultId: 'r1',
      action: 'release', count: 1
    });
    expect(calls[1]).toMatchObject({ battleId: 'b1', resultId: 'r1', count: 1 });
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

  it('增员后扣款失败：回滚已增员且不扣俘虏，避免免费增员', () => {
    const rollbacks = [];
    const { system, reinforced } = makeSystem({
      // 保证招降成功 >0：第一次 rng 用于名额，后续全部 roll 0 → 成功
      rng: () => 0,
      reinforceArmy: ({ armyId, count }) => {
        reinforced.push({ armyId, count });
        return { ok: true, added: count };
      },
      consumeRecruitCost: () => ({ ok: false, code: 'coinDeductionFailed' }),
      rollbackReinforce: payload => {
        rollbacks.push(payload);
        return { ok: true, applied: payload.count };
      }
    });
    system.admit({ armyId: 'a1', battleId: 'b3', count: 20 });
    const result = system.recruitOvernight({ armyId: 'a1', day: 12 });
    expect(result).toMatchObject({
      ok: false, code: 'coinDeductionFailed', reinforcementRolledBack: true
    });
    expect(reinforced.length).toBe(1);
    expect(rollbacks).toEqual([
      expect.objectContaining({ armyId: 'a1', count: reinforced[0].count })
    ]);
    expect(system.getPrisoners('a1')).toBe(20);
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
    expect(system.pools.get('ai1').prisonCityId).toBeNull();
    expect(system.getCityPrison('city.ai')).toMatchObject({ count: 20 });
    expect(system.settlePrisonDay('city.ai', { day: 20, isCityPool: true }).skipped).toBe(true);
    expect(system.settlePrisonDay('city.ai', { day: 31, isCityPool: true }).round).toBe(1);
    expect(system.settlePrisonDay('city.ai', { day: 61, isCityPool: true }).round).toBe(2);
    const third = system.settlePrisonDay('city.ai', { day: 91, isCityPool: true });
    expect(third.round).toBe(3);
    expect(sold).toHaveLength(1);
    expect(sold[0].count).toBe(third.sold);
    expect(system.getPrisoners('ai1')).toBe(0);
    expect(system.getCityPrison('city.ai').count).toBe(0);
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
    expect(system.pools.get('player').prisonCityId).toBeNull();
    expect(system.getPrisoners('player')).toBe(0);
    expect(system.getCityPrison('city.1')).toMatchObject({ count: 20 });
    expect(units.size).toBe(0);
  });

  it('押送单位注册失败：俘虏与武将全部归还，护卫退款；退款失败记台账', () => {
    const refunds = [];
    const { system } = makeEscortSystem({
      registerEscortUnit: () => ({ ok: false, code: 'registerFailed' }),
      reinforceArmy: payload => {
        refunds.push(payload);
        return payload.count > 0 ? { ok: false, code: 'legionFull' } : { ok: true };
      }
    });
    system.admit({ armyId: 'player', battleId: 'b1', count: 20 });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const created = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'enemy', count: 20,
      heroIds: ['hero.generic'], destinationCityId: 'city.1', day: 10
    });
    expect(created).toMatchObject({ ok: false, code: 'registerFailed' });
    expect(system.getPrisoners('player')).toBe(20);
    expect(system.listHeroPrisoners('player')).toEqual(['hero.generic']);
    expect(system.listEscorts()).toHaveLength(0);
    expect(refunds[0]).toMatchObject({ armyId: 'player', count: 4, reason: 'escortGuardsRefund' });
    expect(system.ledger.some(entry =>
      entry.type === 'escortGuardRefundFailed' && entry.code === 'legionFull'
    )).toBe(true);
  });

  it('押送创建成功后的事件回调抛错不回滚押送账，只记通知失败', () => {
    const { system } = makeEscortSystem({
      onEvent: event => {
        if (event === 'prisoner.escortCreated') throw new Error('mockEscortListener');
      }
    });
    system.admit({ armyId: 'player', battleId: 'b1', count: 5 });
    const created = system.createEscort({
      ownerArmyId: 'player', count: 5, destinationCityId: 'city.1', day: 10
    });
    expect(created.ok).toBe(true);
    expect(system.listEscorts()).toHaveLength(1);
    expect(system.ledger.some(entry => entry.type === 'escortCreateNotifyFailed')).toBe(true);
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

describe('D6 武将分层被俘与唯一战役结局', () => {
  it('普通将领/主将基础率、残血、官职与等级修正符合公式并夹取上下限', () => {
    const hero = { hpRatio: 1, rankValue: 0, targetLevel: 1, captorLevel: 1 };
    expect(resolveHeroCaptureChance(hero)).toBeCloseTo(0.35, 10);
    expect(resolveHeroCaptureChance({ ...hero, isCommander: true })).toBeCloseTo(0.20, 10);
    expect(resolveHeroCaptureChance({ ...hero, hpRatio: 0 })).toBeCloseTo(0.60, 10);
    expect(resolveHeroCaptureChance({ ...hero, rankValue: 100 })).toBeCloseTo(0.45, 10);
    expect(resolveHeroCaptureChance({ ...hero, targetLevel: 20 })).toBeCloseTo(0.25, 10);
    expect(resolveHeroCaptureChance({ ...hero, targetLevel: 999, captorLevel: 1 })).toBeCloseTo(0.25, 10);
    expect(resolveHeroCaptureChance({
      ...hero, hpRatio: 0, rankValue: 999, capturePolicy: { baseChance: 0.45 }
    })).toBe(0.80);
  });

  it('保护/必逃/必死标签优先；守方胜禁止被俘', () => {
    expect(rollHeroBattleOutcome({ protected: true, rng: () => 0 })).toMatchObject({ outcome: 'protected' });
    expect(rollHeroBattleOutcome({ capturePolicy: { mustEscape: true }, rng: () => 0 }))
      .toMatchObject({ outcome: 'escaped', forced: true });
    expect(rollHeroBattleOutcome({ capturePolicy: { mustDie: true }, rng: () => 0 }))
      .toMatchObject({ outcome: 'killed', forced: true });
    const defenderWon = rollHeroBattleOutcome({
      hpRatio: 0, allowCapture: false,
      rng: salt => (salt === 'death' ? 0.99 : 0.99)
    });
    expect(defenderWon).toMatchObject({ outcome: 'escaped', captureForbidden: true });
    expect(defenderWon.rolls.capture).toBeNull();
  });

  it('同一 battle/result/hero 只 roll 一次；被俘后清原主将，逃脱进入恢复期', () => {
    const cleared = [];
    let rolls = 0;
    const { system } = makeHeroSystem({
      clearArmyCommander: payload => { cleared.push(payload); return { ok: true, cleared: [payload] }; }
    });
    system.rng = () => { rolls += 1; return 0.99; };
    const first = system.resolveHeroBattleOutcome({
      heroId: 'hero.generic', battleId: 'b1', resultId: 'r1',
      captorArmyId: 'winner', loserArmyId: 'loser', originFactionId: 'han',
      isCommander: true, hpRatio: 0, day: 20,
      rng: salt => (salt === 'death' || salt === 'escape' ? 0.99 : 0)
    });
    expect(first).toMatchObject({ ok: true, outcome: 'captured', captureChance: 0.47 });
    const replay = system.resolveHeroBattleOutcome({
      heroId: 'hero.generic', battleId: 'b1', resultId: 'r1',
      captorArmyId: 'winner', loserArmyId: 'loser', originFactionId: 'han', day: 20
    });
    expect(replay).toMatchObject({ ok: true, idempotent: true, outcome: 'captured' });
    expect(cleared).toHaveLength(1);
    expect(cleared[0]).toMatchObject({ heroId: 'hero.generic', armyId: 'loser', reason: 'captured' });
    expect(rolls).toBe(0);

    const escaped = system.resolveHeroBattleOutcome({
      heroId: 'hero.other', battleId: 'b2', resultId: 'r1',
      captorArmyId: 'winner', loserArmyId: 'loser2', originFactionId: 'han',
      isCommander: true, day: 20,
      rng: salt => (salt === 'death' ? 0.99 : 0)
    });
    expect(escaped).toMatchObject({ ok: true, outcome: 'recovering', recoverDay: 23 });
    expect(system.recoverEscapedHeroes({ day: 22 }).recovered).toHaveLength(0);
    expect(system.recoverEscapedHeroes({ day: 23 }).recovered).toHaveLength(1);
  });
});

describe('P4 武将战俘、赎金与保护名单', () => {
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

  it('劝降：enlist 端口失败时不移除俘虏；场景登场跳过返回 warning 时记账但仍成功', () => {
    const { system } = makeHeroSystem({
      enlistHero: () => ({ ok: false, code: 'heroEnlistSpawnFailed', spawnCode: 'heroSpawnFailed' })
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const refused = system.recruitHero({ heroId: 'hero.generic', armyId: 'player', factionId: 'yellow_turban' });
    expect(refused).toMatchObject({ ok: false, code: 'heroEnlistSpawnFailed' });
    expect(system.listHeroPrisoners('player')).toEqual(['hero.generic']);
    expect(system.getHeroState('hero.generic').status).toBe('captured');

    const warning = makeHeroSystem({
      enlistHero: () => ({ ok: true, spawnCode: 'heroSpawnUnavailable', warning: 'sceneSpawnSkipped' })
    });
    warning.system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const recruited = warning.system.recruitHero({
      heroId: 'hero.generic', armyId: 'player', factionId: 'yellow_turban'
    });
    expect(recruited.ok).toBe(true);
    expect(warning.system.ledger.some(entry =>
      entry.type === 'heroRecruitSpawnSkipped' && entry.code === 'heroSpawnUnavailable'
    )).toBe(true);
  });

  it('处斩：押送途中拒绝（与招降/释放同口径），抵达后可处决', () => {
    const { system } = makeHeroSystem({
      getArmyContext: ({ armyId }) => ({ factionId: armyId === 'player' ? 'yellow_turban' : 'han', position: { x: 0, y: 0 } }),
      deductGuards: ({ count }) => ({ ok: true, applied: count }),
      registerEscortUnit: () => ({ ok: true }),
      unregisterEscortUnit: () => ({ ok: true })
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const escort = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'han', count: 0, heroIds: ['hero.generic'],
      destinationCityId: 'city.1', day: 20
    });
    expect(escort.ok).toBe(true);
    expect(system.executeHero({ heroId: 'hero.generic' }))
      .toMatchObject({ ok: false, code: 'heroInTransit' });
    expect(system.arriveEscort(escort.escortId, { day: 22 }).ok).toBe(true);
    expect(system.executeHero({ heroId: 'hero.generic' })).toMatchObject({
      ok: true, status: 'executed'
    });
  });

  it('处斩：主将清理端口抛错不阻断主提交，只记清理失败台账', () => {
    const { system } = makeHeroSystem({
      clearArmyCommander: () => { throw new Error('mockCommanderPortFailure'); }
    });
    system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han', originArmyId: 'army.han'
    });
    const result = system.executeHero({ heroId: 'hero.generic' });
    expect(result).toMatchObject({ ok: true, status: 'executed' });
    expect(system.getHeroState('hero.generic').status).toBe('executed');
    expect(system.ledger.some(entry =>
      entry.type === 'heroCommanderClearFailed' && entry.code === 'commanderClearThrew'
    )).toBe(true);
  });

  it('释放：提交成功后通知回调抛错仍返回 ok，并记通知失败台账', () => {
    const { system } = makeHeroSystem({
      onEvent: event => {
        if (event === 'prisoner.heroReleased') throw new Error('mockReleaseListener');
      }
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const result = system.releaseHero({ heroId: 'hero.generic' });
    expect(result).toMatchObject({ ok: true, status: 'released' });
    expect(system.getHeroState('hero.generic').status).toBe('released');
    expect(system.ledger.some(entry => entry.type === 'heroReleaseNotifyFailed')).toBe(true);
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

  it('ransomHero：付款后提交异常 → 恢复俘虏/状态/报价并退款，返回明确失败', () => {
    const refunds = [];
    const { system } = makeHeroSystem({
      payRansom: () => ({ ok: true, cityId: 'city.paidFrom' }),
      refundRansom: payload => { refunds.push(payload); return { ok: true }; }
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    system.heroRansomOffers.set('hero.generic', {
      heroId: 'hero.generic', cityId: 'city.1', amount: 123, monthKey: 1
    });
    const originalSet = system._setHeroState.bind(system);
    let failOnce = true;
    system._setHeroState = state => {
      if (failOnce && state.status === 'ransomed') {
        failOnce = false;
        throw new Error('mockCommitFailure');
      }
      return originalSet(state);
    };

    const result = system.ransomHero({ heroId: 'hero.generic', payerFactionId: 'han' });
    expect(result).toMatchObject({ ok: false, code: 'ransomCommitFailed' });
    expect(system.listHeroPrisoners('player')).toEqual(['hero.generic']);
    expect(system.getHeroState('hero.generic').status).toBe('captured');
    expect(system.listHeroRansomOffers()).toHaveLength(1);
    expect(refunds).toEqual([expect.objectContaining({
      direction: 'refundPayer', payerFactionId: 'han', reason: 'ransomCommitFailed',
      cityId: 'city.paidFrom'
    })]);
  });

  it('ransomHero：提交成功后事件回调抛错不回滚交易，仍返回 ok 并记通知失败台账', () => {
    const { system } = makeHeroSystem({
      onEvent: event => {
        if (event === 'prisoner.heroRansomed') throw new Error('mockListenerFailure');
      }
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const result = system.ransomHero({ heroId: 'hero.generic', payerFactionId: 'han' });
    expect(result).toMatchObject({ ok: true, status: 'ransomed' });
    expect(system.getHeroState('hero.generic').status).toBe('ransomed');
    expect(system.listHeroPrisoners('player')).toEqual([]);
    expect(system.ledger.some(entry => entry.type === 'heroRansomNotifyFailed')).toBe(true);
  });

  it('押送途中禁止赎金交易：ransomHero/acceptHeroRansom 均在付款前拒绝', () => {
    let paid = 0;
    const { system } = makeHeroSystem({
      payRansom: () => { paid += 1; return { ok: true }; },
      getArmyContext: ({ armyId }) => ({ factionId: armyId === 'player' ? 'yellow_turban' : 'han', position: { x: 0, y: 0 } }),
      deductGuards: ({ count }) => ({ ok: true, applied: count }),
      registerEscortUnit: () => ({ ok: true }),
      unregisterEscortUnit: () => ({ ok: true })
    });
    system.captureHero({ heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han' });
    const escort = system.createEscort({
      ownerArmyId: 'player', originFactionId: 'han', count: 0, heroIds: ['hero.generic'],
      destinationCityId: 'city.1', day: 20
    });
    expect(escort.ok).toBe(true);
    expect(system.ransomHero({ heroId: 'hero.generic', payerFactionId: 'han' }))
      .toMatchObject({ ok: false, code: 'heroInTransit' });
    expect(system.acceptHeroRansom({ heroId: 'hero.generic', payerFactionId: 'han' }))
      .toMatchObject({ ok: false, code: 'heroInTransit' });
    expect(system.offerHeroRansom({ heroId: 'hero.generic', payerFactionId: 'han' }))
      .toMatchObject({ ok: false, code: 'heroInTransit' });
    expect(paid).toBe(0);
    expect(system.getHeroState('hero.generic').status).toBe('captured');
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
    expect(system.getCityPrison('city.1')).toMatchObject({ count: 5, heroes: ['hero.generic'] });
    expect(system.listHeroPrisoners('player')).toEqual([]);
    expect(system.getPrisoners('player')).toBe(0);
    expect(system.extractFromCity({ cityId: 'city.1', armyId: 'player', count: 5, day: 22 }).ok).toBe(true);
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

describe('任务包 C 城市监狱', () => {
  it('归属未知的旧档监狱：不得按 AI 出售；城市端口补全后按玩家监狱结算', () => {
    let faction = null;
    const sold = [];
    const { system } = makeSystem({
      getCityFaction: () => faction,
      sellPrisoners: payload => { sold.push(payload); return { ok: true }; }
    });
    const city = system._cityPrison('city.legacy', { create: true });
    Object.assign(city, {
      count: 500, prisonRound: 99, nextPrisonRecruitDay: 1,
      ownerFactionId: null
    });
    const unknown = system.settleAllPrisons({ day: 60, playerFactionId: 'yellow_turban' });
    expect(unknown.results[0]).toMatchObject({
      ok: true, skipped: true, code: 'prisonOwnerUnknown'
    });
    expect(city.count).toBe(500);
    expect(sold).toHaveLength(0);
    expect(system.ledger.some(entry => entry.type === 'prisonOwnerUnknown')).toBe(true);

    faction = 'yellow_turban';
    const resolved = system.settleAllPrisons({
      day: 90, playerFactionId: 'yellow_turban',
      resolvePlayerArmy: () => 'army.player'
    });
    expect(city.ownerFactionId).toBe('yellow_turban');
    // 玩家池只招降、永不出售；即使 prisonRound 已超过 AI 上限也不能卖。
    expect(resolved.results[0]).not.toMatchObject({ code: 'prisonOwnerUnknown' });
    expect(sold).toHaveLength(0);
  });

  it('多支军团并入同一城市池；提取时进入指定军团，旧军团池不重复计数', () => {
    const { system } = makeSystem();
    system.admit({ armyId: 'a1', battleId: 'b1', count: 3 });
    system.admit({ armyId: 'a2', battleId: 'b2', count: 4 });
    system.pools.get('a1').prisonCityId = 'city.1';
    system.pools.get('a2').prisonCityId = 'city.1';
    // 直接构造已抵达城市池，模拟两批押送抵达后的合并结果。
    const city = system._cityPrison('city.1', { create: true });
    city.count = 7;
    system.pools.get('a1').count = 0;
    system.pools.get('a2').count = 0;
    const extracted = system.extractFromCity({ cityId: 'city.1', armyId: 'a2', count: 5 });
    expect(extracted).toMatchObject({ ok: true, count: 5, remaining: 2 });
    expect(system.getPrisoners('a1')).toBe(0);
    expect(system.getPrisoners('a2')).toBe(5);
  });

  it('玩家监狱 30 日才结算；领兵已满时不推进日期、不出售，武将保持不动', () => {
    let troopsFull = true;
    const { system, reinforced, costs } = makeSystem({
      getTroops: () => (troopsFull ? 1000 : 100),
      getCommandCap: () => 1000,
      rng: () => 0
    });
    const city = system._cityPrison('city.player', { create: true });
    Object.assign(city, {
      ownerFactionId: 'yellow_turban', count: 20, heroes: ['hero.generic'],
      nextPrisonRecruitDay: 30
    });
    expect(system.settlePlayerPrison('city.player', {
      armyId: 'a1', playerFactionId: 'yellow_turban', day: 20
    }).skipped).toBe(true);
    const full = system.settlePlayerPrison('city.player', {
      armyId: 'a1', playerFactionId: 'yellow_turban', day: 30
    });
    expect(full).toMatchObject({ ok: false, code: 'legionFull' });
    expect(city.nextPrisonRecruitDay).toBe(30);
    expect(city.count).toBe(20);
    expect(city.heroes).toEqual(['hero.generic']);
    expect(reinforced).toHaveLength(0);
    expect(costs).toHaveLength(0);
    troopsFull = false;
    const done = system.settlePlayerPrison('city.player', {
      armyId: 'a1', playerFactionId: 'yellow_turban', day: 30
    });
    expect(done).toMatchObject({ ok: true, sold: 0, remaining: 0, nextDay: 60 });
    expect(city.heroes).toEqual(['hero.generic']);
  });

  it('接受敌方赎金：敌方付款、玩家收款后释放，区别于玩家赎回己方武将', () => {
    const paid = [];
    const received = [];
    const { system } = makeHeroSystem({
      payRansom: payload => { paid.push(payload); return { ok: true }; },
      receiveRansom: payload => { received.push(payload); return { ok: true }; }
    });
    system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'player', captorFactionId: 'yellow_turban',
      originFactionId: 'han'
    });
    const offer = system.offerHeroRansom({ heroId: 'hero.generic' });
    expect(offer).toMatchObject({ ok: true, direction: 'enemyPaysCaptor', payerFactionId: 'han' });
    const accepted = system.acceptHeroRansom({ heroId: 'hero.generic' });
    expect(accepted).toMatchObject({ ok: true, status: 'ransomed', direction: 'enemyPaysPlayer' });
    expect(paid[0]).toMatchObject({ payerFactionId: 'han', direction: 'enemyPaysPlayer' });
    expect(received[0]).toMatchObject({ payeeFactionId: 'yellow_turban', amount: offer.amount });
    expect(system.getHeroState('hero.generic')).toMatchObject({
      status: 'ransomed', amount: offer.amount
    });
    expect(system.getHandbookState('hero.generic')).toMatchObject({
      captured: true, ransomed: true, released: false
    });
    expect(system.acceptHeroRansom({ heroId: 'hero.generic' }))
      .toMatchObject({ ok: false, code: 'heroNotPrisoner' });
    expect(paid).toHaveLength(1);
  });

  it('接受赎金：收款失败时退还敌方付款，武将仍在押', () => {
    const refunds = [];
    const { system } = makeHeroSystem({
      receiveRansom: () => ({ ok: false, code: 'ransomReceiveFailed' }),
      refundRansom: payload => { refunds.push(payload); return { ok: true }; }
    });
    system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'player', captorFactionId: 'yellow_turban',
      originFactionId: 'han'
    });
    const result = system.acceptHeroRansom({ heroId: 'hero.generic' });
    expect(result).toMatchObject({ ok: false, code: 'ransomReceiveFailed' });
    expect(refunds).toEqual([expect.objectContaining({
      direction: 'refundPayer', payerFactionId: 'han', reason: 'ransomReceiveFailed'
    })]);
    expect(system.getHeroState('hero.generic').status).toBe('captured');
  });

  it('接受赎金：释放失败时扣回玩家收款并退还敌方，不留下单向账目', () => {
    const refunds = [];
    const { system } = makeHeroSystem({
      receiveRansom: () => ({ ok: true }),
      releaseHero: () => ({ ok: false, code: 'releaseBlocked' }),
      refundRansom: payload => { refunds.push(payload); return { ok: true }; }
    });
    system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'player', captorFactionId: 'yellow_turban',
      originFactionId: 'han'
    });
    const result = system.acceptHeroRansom({ heroId: 'hero.generic' });
    expect(result).toMatchObject({ ok: false, code: 'releaseBlocked' });
    expect(refunds.map(entry => entry.direction)).toEqual(['clawbackPayee', 'refundPayer']);
    expect(system.getHeroState('hero.generic').status).toBe('captured');
  });

  it('同一城市的节点/ref 显式别名池合并，武将位置与招募日归一', () => {
    const { system } = makeHeroSystem();
    const nodePool = system._cityPrison('city.s09', { create: true });
    Object.assign(nodePool, { count: 4, nextPrisonRecruitDay: 40 });
    const refPool = system._cityPrison('city.s09_guangzong_camp', { create: true });
    Object.assign(refPool, { count: 3, nextPrisonRecruitDay: 35 });
    system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han'
    });
    // 模拟该武将已先打入 ref 城市池；直接迁移位置以构造同城两池的前置事实。
    system.mergePrisonPools({ fromArmyId: 'player', toArmyId: 'city:ref:staging' });
    const staging = system.pools.get('city:ref:staging');
    refPool.heroes = [...staging.heroes];
    staging.heroes = [];
    const heroState = system.getHeroState('hero.generic');
    system._setHeroState({ ...heroState, armyId: null, locationCityId: 'city.s09_guangzong_camp' });
    const merged = system.consolidateCityPrisons({
      cityIds: ['city.s09', 'city.s09_guangzong_camp'],
      canonicalCityId: 'city.s09_guangzong_camp'
    });
    expect(merged).toMatchObject({
      cityId: 'city.s09_guangzong_camp', count: 7,
      heroes: ['hero.generic'], nextPrisonRecruitDay: 35
    });
    expect(system.getCityPrison('city.s09')).toBeNull();
    expect(system.getHeroState('hero.generic')).toMatchObject({
      armyId: null, locationCityId: 'city.s09_guangzong_camp'
    });
  });

  it('旧档军团监狱恢复时迁移到城市池，原军团池清零', () => {
    const { system } = makeSystem();
    system.restore({
      pools: [['old.army', {
        count: 12, heroes: ['hero.old'], prisonCityId: 'city.old',
        prisonFactionId: 'yellow_turban', nextPrisonRecruitDay: 40
      }]],
      heroStates: [['hero.old', { status: 'captured', originFactionId: 'han' }]]
    });
    expect(system.getPrisoners('old.army')).toBe(0);
    expect(system.getPool('old.army').prisonCityId).toBeNull();
    expect(system.getCityPrison('city.old')).toMatchObject({
      count: 12, heroes: ['hero.old'], nextPrisonRecruitDay: 40
    });
  });
});

describe('任务包 D 武将长期数据', () => {
  it('盗匪劫掠队俘虏池可并入老巢；剿灭时由胜方营救且不重复迁移', () => {
    const rescued = [];
    const { system } = makeHeroSystem({
      rescuePrisoners: payload => {
        rescued.push(payload);
        return { ok: true, rescued: payload.count, heroIds: payload.heroIds };
      }
    });
    system.admit({ armyId: 'raid.1', battleId: 'b1', count: 7 });
    system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'raid.1', originFactionId: 'han'
    });
    expect(system.mergePrisonPools({ fromArmyId: 'raid.1', toArmyId: 'lair.1' }))
      .toMatchObject({ ok: true, count: 7, heroes: ['hero.generic'] });
    expect(system.getPrisoners('raid.1')).toBe(0);
    expect(system.getPrisoners('lair.1')).toBe(7);
    const result = system.rescuePool({ armyId: 'lair.1', winnerArmyId: 'player', day: 20 });
    expect(result).toMatchObject({ ok: true, rescued: 7, heroIds: ['hero.generic'] });
    expect(rescued[0]).toMatchObject({ armyId: 'player', count: 7, sourceArmyId: 'lair.1' });
    expect(system.getHeroState('hero.generic').status).toBe('rescued');
    expect(system.getPrisoners('lair.1')).toBe(0);
  });

  it('装备/技能快照与图鉴遭遇状态序列化、恢复；旧 heroStates 自动补图鉴', () => {
    const { system } = makeHeroSystem();
    system.markHeroEncountered('hero.generic', { day: 12, source: 'spawn' });
    system.saveHeroLoadout('hero.generic', {
      equipment: { mainhand: { id: 'iron_sword', stats: { attack: 5 } } },
      skillLoadout: ['cleave']
    });
    system.captureHero({
      heroId: 'hero.generic', captorArmyId: 'player', originFactionId: 'han', day: 20
    });
    const snapshot = system.serialize();
    const restored = makeHeroSystem().system;
    restored.restore(snapshot);
    expect(restored.getHandbookState('hero.generic')).toMatchObject({
      encountered: true,
      firstEncounteredDay: 12,
      source: 'spawn',
      captured: true,
      lastStatus: 'captured'
    });
    expect(restored.getHeroLoadout('hero.generic')).toMatchObject({
      heroId: 'hero.generic',
      equipment: { mainhand: { id: 'iron_sword', stats: { attack: 5 } } },
      skillLoadout: ['cleave']
    });

    const legacy = makeHeroSystem().system;
    legacy.restore({
      heroStates: [['hero.legacy', { status: 'killed', day: 8 }]]
    });
    expect(legacy.getHandbookState('hero.legacy')).toMatchObject({
      encountered: true, executed: true, captured: false, lastStatus: 'killed'
    });
  });
});

describe('PrisonerSystem 杀俘效果', () => {
  it('未传惩罚值时取配置默认声望/士气，显式传 0 时保持 0', () => {
    const executed = [];
    const { system } = makeSystem({
      executeEffects: payload => { executed.push(payload); return { ok: true }; }
    });
    system.admit({ armyId: 'a1', battleId: 'b.exec', count: 2, day: 10 });
    const defaults = system.execute({ armyId: 'a1', count: 1 });
    expect(defaults).toMatchObject({ ok: true, reputationPenalty: 8, moralePenalty: 6 });
    expect(executed[0]).toMatchObject({ armyId: 'a1', reputationPenalty: 8, moralePenalty: 6 });
    const explicitZero = system.execute({ armyId: 'a1', count: 1, reputationPenalty: 0, moralePenalty: 0 });
    expect(explicitZero).toMatchObject({ ok: true, reputationPenalty: 0, moralePenalty: 0 });
    expect(executed[1]).toMatchObject({ reputationPenalty: 0, moralePenalty: 0 });
  });
});

describe('D15：AI 城市监狱武将月度循环', () => {
  it('非玩家武将：招降失败后按定价向原属势力赎卖，武将归还原势力', () => {
    const events = [];
    const { system, paid } = makeHeroSystem({
      rng: () => 0.99, // 招降概率 0.61，roll 0.99 必失败 → 走赎卖
      onEvent: (event, data) => { if (event) events.push({ event, data }); }
    });
    const prison = system._cityPrison('city.1', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.generic'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'wu', factionId: 'han', armyId: null
    });
    const cycle = system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    expect(cycle.offers).toHaveLength(0);
    expect(cycle.results).toEqual([{
      heroId: 'hero.generic', cityId: 'city.1', outcome: 'ransomed', amount: 5240, day: 35
    }]);
    expect(paid).toEqual([expect.objectContaining({ payerFactionId: 'wu', amount: 5240 })]);
    expect(prison.heroes).toEqual([]);
    expect(system.getHeroState('hero.generic')).toMatchObject({
      status: 'ransomed', factionId: 'wu'
    });
    expect(events.some(entry => entry.event === 'prisoner.heroRansomed')).toBe(true);
  });

  it('非玩家武将：招降成功归入监狱主势力军团', () => {
    const { system, enlisted } = makeHeroSystem({ rng: () => 0.01 }); // roll < 0.61 → 招降
    const prison = system._cityPrison('city.2', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.generic'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'wu', factionId: 'han', armyId: null
    });
    const cycle = system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    expect(cycle.results[0]).toMatchObject({ outcome: 'recruited' });
    expect(enlisted).toEqual([expect.objectContaining({ heroId: 'hero.generic', factionId: 'han' })]);
    expect(prison.heroes).toEqual([]);
    expect(system.getHeroState('hero.generic')).toMatchObject({
      status: 'recruited', factionId: 'han', armyId: 'army.han'
    });
  });

  it('赎卖付款失败则继续关押，不处斩不出售', () => {
    const { system } = makeHeroSystem({
      rng: () => 0.99,
      payRansom: () => ({ ok: false, code: 'ransomFundsUnavailable' })
    });
    const prison = system._cityPrison('city.3', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.generic'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'wu', factionId: 'han', armyId: null
    });
    const cycle = system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    expect(cycle.results[0]).toMatchObject({ outcome: 'held', reason: 'ransomFundsUnavailable' });
    expect(prison.heroes).toEqual(['hero.generic']);
    expect(system.getHeroState('hero.generic').status).toBe('captured');
  });

  it('玩家被俘武将：每月生成一次赎金报价并保持关押；同月幂等，清后下月再报', () => {
    const events = [];
    const { system } = makeHeroSystem({
      rng: () => 0.01,
      onEvent: (event, data) => { if (event) events.push({ event, data }); }
    });
    const prison = system._cityPrison('city.4', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.player'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    system._setHeroState({
      heroId: 'hero.player', status: 'captured',
      originFactionId: 'yellow_turban', factionId: 'han', armyId: null
    });
    const first = system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    expect(first.offers).toHaveLength(1);
    expect(first.offers[0]).toMatchObject({
      heroId: 'hero.player', cityId: 'city.4', amount: 5240, monthKey: 1
    });
    expect(events.some(entry => entry.event === 'prisoner.heroRansomOfferPending')).toBe(true);
    expect(prison.heroes).toEqual(['hero.player']);
    expect(system.getHeroState('hero.player').status).toBe('captured');
    expect(system.listHeroRansomOffers()).toHaveLength(1);

    const replay = system.settleCityPrisonHeroes({ day: 40, playerFactionId: 'yellow_turban' });
    expect(replay.offers).toHaveLength(0);

    expect(system.clearHeroRansomOffer('hero.player')).toBe(true);
    expect(system.listHeroRansomOffers()).toHaveLength(0);
    const nextMonth = system.settleCityPrisonHeroes({ day: 65, playerFactionId: 'yellow_turban' });
    expect(nextMonth.offers).toHaveLength(1);
    expect(nextMonth.offers[0]).toMatchObject({ heroId: 'hero.player', monthKey: 2 });
  });

  it('D15 收尾：赎回成功（任意入口）立即清本月报价，防残留已赎回武将弹窗', () => {
    const { system, paid } = makeHeroSystem({ rng: () => 0.01 });
    const prison = system._cityPrison('city.5', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.player'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    system._setHeroState({
      heroId: 'hero.player', status: 'captured',
      originFactionId: 'yellow_turban', factionId: 'han', armyId: null
    });
    system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    expect(system.listHeroRansomOffers()).toHaveLength(1);

    const result = system.ransomHero({ heroId: 'hero.player', day: 36 });
    expect(result).toMatchObject({ ok: true, heroId: 'hero.player', status: 'ransomed' });
    expect(paid).toHaveLength(1);
    expect(system.listHeroRansomOffers()).toHaveLength(0);
    expect(prison.heroes).toEqual([]);
  });

  it('玩家自己的监狱不参与 AI 月度循环；快照保留未决报价', () => {
    const { system } = makeHeroSystem({ rng: () => 0.01 });
    const playerPrison = system._cityPrison('city.mine', { create: true });
    Object.assign(playerPrison, {
      count: 0, heroes: ['hero.generic'], ownerFactionId: 'yellow_turban', recruitArmyId: 'army.player'
    });
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'wu', factionId: 'yellow_turban', armyId: null
    });
    const cycle = system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    expect(cycle.offers).toHaveLength(0);
    expect(cycle.results).toHaveLength(0);
    expect(playerPrison.heroes).toEqual(['hero.generic']);
    expect(system.getHeroState('hero.generic').status).toBe('captured');

    const source = makeHeroSystem({ rng: () => 0.99 }).system;
    const aiPrison = source._cityPrison('city.9', { create: true });
    Object.assign(aiPrison, {
      count: 0, heroes: ['hero.generic'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    source._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'yellow_turban', factionId: 'han', armyId: null
    });
    source.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    const restored = makeHeroSystem({ rng: () => 0.99 }).system;
    expect(restored.restore(source.serialize())).toMatchObject({ ok: true });
    expect(restored.listHeroRansomOffers()).toHaveLength(1);
    expect(restored.listHeroRansomOffers()[0]).toMatchObject({
      heroId: 'hero.generic', cityId: 'city.9', monthKey: 1
    });
    expect(restored._cityPrison('city.9').heroCycleMonthKey).toBe(1);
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

describe('城市易主释放己方被俘武将', () => {
  it('城市池内归属新势力的在押武将转 rescued，其余武将保留', () => {
    const states = [];
    const { system } = makeHeroSystem({
      onHeroStateChanged: state => { if (state) states.push(state); }
    });
    const city = system._cityPrison('city.1', { create: true });
    Object.assign(city, {
      count: 4,
      heroes: ['hero.generic', 'hero.other'],
      ownerFactionId: 'han'
    });
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'yellow_turban', factionId: 'han', armyId: null, locationCityId: 'city.1'
    });
    system._setHeroState({
      heroId: 'hero.other', status: 'captured',
      originFactionId: 'han', factionId: 'han', armyId: null, locationCityId: 'city.1'
    });
    const transferred = system.transferCityPrisons({ cityId: 'city.1', toFactionId: 'yellow_turban' });
    expect(transferred.ok).toBe(true);
    expect(transferred.liberatedHeroIds).toEqual(['hero.generic']);
    expect(city.ownerFactionId).toBe('yellow_turban');
    expect(city.heroes).toEqual(['hero.other']);
    expect(system.getHeroState('hero.generic')).toMatchObject({
      status: 'rescued', factionId: 'yellow_turban', armyId: null, locationCityId: null
    });
    expect(system.getHeroState('hero.other').status).toBe('captured');
    expect(states.some(state => state.heroId === 'hero.generic' && state.status === 'rescued')).toBe(true);
    expect(system.ledger.some(entry => entry.type === 'heroRescued' && entry.heroId === 'hero.generic')).toBe(true);
    expect(system.ledger.some(entry => entry.type === 'prisonChangedOwner'
      && Array.isArray(entry.liberatedHeroIds) && entry.liberatedHeroIds.includes('hero.generic'))).toBe(true);
    // 重复结算不重复释放/发事件
    const before = states.length;
    const replay = system.transferCityPrisons({ cityId: 'city.1', toFactionId: 'yellow_turban' });
    expect(replay.liberatedHeroIds).toEqual([]);
    expect(states.length).toBe(before);
  });

  it('旧军团监狱池路径同样释放己方武将并保留归属变更流水', () => {
    const { system } = makeHeroSystem();
    system.admit({ armyId: 'ai1', battleId: 'b1', count: 3 });
    const pool = system.pools.get('ai1');
    pool.prisonCityId = 'city.2';
    pool.prisonFactionId = 'han';
    pool.heroes = ['hero.generic'];
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'yellow_turban', factionId: 'han', armyId: 'ai1'
    });
    const transferred = system.transferCityPrisons({ cityId: 'city.2', toFactionId: 'yellow_turban' });
    expect(transferred.ok).toBe(true);
    expect(transferred.liberatedHeroIds).toEqual(['hero.generic']);
    expect(pool.prisonFactionId).toBe('yellow_turban');
    expect(pool.heroes).toEqual([]);
    expect(transferred.changed[0]).toMatchObject({ armyId: 'ai1', count: 3 });
    expect(system.getHeroState('hero.generic').status).toBe('rescued');
  });

  it('非 captured 状态的武将在城市易主时不被重复释放', () => {
    const { system } = makeHeroSystem();
    const city = system._cityPrison('city.3', { create: true });
    Object.assign(city, { count: 0, heroes: ['hero.generic'], ownerFactionId: 'han' });
    system._setHeroState({ heroId: 'hero.generic', status: 'ransomed', originFactionId: 'yellow_turban' });
    const transferred = system.transferCityPrisons({ cityId: 'city.3', toFactionId: 'yellow_turban' });
    expect(transferred.liberatedHeroIds).toEqual([]);
    expect(city.heroes).toEqual(['hero.generic']);
    expect(system.getHeroState('hero.generic').status).toBe('ransomed');
  });

  it('换旗清空旧 recruitArmyId；AI 武将月度招降只使用按新势力解析的军团', () => {
    const resolved = [];
    const { system, enlisted } = makeHeroSystem({
      rng: () => 0.01, // 必招降成功
      resolvePrisonRecruitArmy: payload => {
        resolved.push(payload);
        // 模拟装配器：新主 han 只有 army.han，旧玩家军团不可用。
        return payload.factionId === 'han' ? { armyId: 'army.han' } : null;
      }
    });
    const prison = system._cityPrison('city.4', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.generic'], ownerFactionId: 'yellow_turban',
      recruitArmyId: 'army.player'
    });
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'wu', factionId: 'yellow_turban', armyId: null
    });

    system.transferCityPrisons({ cityId: 'city.4', toFactionId: 'han' });
    expect(prison.recruitArmyId).toBeNull();

    const cycle = system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    expect(cycle.results[0]).toMatchObject({ outcome: 'recruited' });
    expect(resolved[0]).toMatchObject({
      cityId: 'city.4', factionId: 'han', preferredArmyId: null
    });
    expect(enlisted[0]).toMatchObject({ heroId: 'hero.generic', factionId: 'han' });
    expect(system.getHeroState('hero.generic')).toMatchObject({ armyId: 'army.han' });
  });

  it('换旗后无同势力军团：AI 武将不招降也不误补进旧军团，继续关押并尝试赎卖', () => {
    const { system, enlisted } = makeHeroSystem({
      rng: () => 0.01,
      resolvePrisonRecruitArmy: () => null
    });
    const prison = system._cityPrison('city.5', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.generic'], ownerFactionId: 'han',
      recruitArmyId: 'army.player'
    });
    system._setHeroState({
      heroId: 'hero.generic', status: 'captured',
      originFactionId: 'wu', factionId: 'han', armyId: null
    });
    const cycle = system.settleCityPrisonHeroes({ day: 35, playerFactionId: 'yellow_turban' });
    // roll 虽低，但没有接收军团 → 不走招降；继续走赎卖（赎卖成功则离开监狱）。
    expect(enlisted).toHaveLength(0);
    expect(cycle.results[0].outcome).not.toBe('recruited');
  });
});
