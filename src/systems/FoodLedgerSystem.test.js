import { describe, it, expect } from 'vitest';
import {
  FoodLedgerSystem,
  SUPPLY_STATES,
  DEFAULT_LOGISTICS_CONFIG,
  resolveUnitCategory,
  normalizeRoster,
  computeDailyUpkeep
} from './FoodLedgerSystem.js';

function makeArmy(overrides = {}) {
  return {
    id: 'army.s02.guard',
    roster: { melee: 100 },
    manpower: 100,
    initialManpower: 100,
    morale: 80,
    supply: { food: 1000, cap: 2000 },
    ...overrides
  };
}

function makeSystem({ config = null, armies = [makeArmy()], rng = () => 0.9, autoResupply = null, resolveForageSource = null, consumeGranaryCosts = null, forageSourceStock = 100000 } = {}) {
  const events = [];
  let day = 1;
  // 默认可控测试来源：按真实转移扣减 sourceStock（验证 forage 不再凭空产粮）
  const sourceStock = { food: forageSourceStock };
  const defaultForageSource = ({ want }) => {
    const gained = Math.max(0, Math.min(Math.floor(Number(want) || 0), sourceStock.food));
    if (gained <= 0) return { ok: false, code: 'noForageSource', gained: 0 };
    sourceStock.food -= gained;
    return { ok: true, gained, sourceKind: 'camp', sourceId: 'camp.test.enemy', cityId: null };
  };
  const service = new FoodLedgerSystem({
    config,
    armies,
    now: () => 0,
    getDay: () => day,
    rng,
    autoResupply,
    resolveForageSource: resolveForageSource || defaultForageSource,
    consumeGranaryCosts,
    onEvent: (event, payload) => events.push({ event, payload })
  });
  return { service, events, setDay: value => { day = value; }, getDay: () => day, sourceStock };
}

describe('FoodLedgerSystem 日耗公式', () => {
  it('兵种类别解析：配置优先，其次按命名启发', () => {
    expect(resolveUnitCategory('s02_yellow_turban_soldier')).toBe('melee');
    expect(resolveUnitCategory('yt_archer')).toBe('archer');
    expect(resolveUnitCategory('yellow_turban_cavalry')).toBe('cavalry');
    expect(resolveUnitCategory('骑')).toBe('cavalry');
    expect(resolveUnitCategory('神秘兵种', { unitTypeCategory: { 神秘兵种: 'archer' } })).toBe('archer');
  });

  it('roster 支持对象与数组两种形态', () => {
    expect(normalizeRoster({ melee: 3, archer: 2 })).toEqual([
      { unitType: 'melee', count: 3 },
      { unitType: 'archer', count: 2 }
    ]);
    expect(normalizeRoster([{ unitType: 'melee', count: 5 }, { count: 9 }])).toEqual([
      { unitType: 'melee', count: 5 }
    ]);
    expect(normalizeRoster(null)).toEqual([]);
  });

  it('100 人步兵团日耗 10 斗（1斗=10人日）；混合编制按 0.1 / 0.1 / 0.2 累加', () => {
    expect(computeDailyUpkeep({ melee: 100 })).toBe(10);
    expect(computeDailyUpkeep({ melee: 50, archer: 20, cavalry: 5 })).toBe(8);
    expect(computeDailyUpkeep({ melee: 10 }, { ...DEFAULT_LOGISTICS_CONFIG, armyBaseUpkeep: 4 })).toBe(5);
  });

  it('军团注册补齐 initialManpower 与默认 supply 字段', () => {
    const { service } = makeSystem({ armies: [{ id: 'a1', roster: { melee: 30 } }] });
    const army = service.getArmy('a1');
    expect(army.manpower).toBe(30);
    expect(army.initialManpower).toBe(30);
    expect(army.supply.state).toBe(SUPPLY_STATES.NORMAL);
    expect(army.supply.cap).toBe(DEFAULT_LOGISTICS_CONFIG.armySupplyCap);
  });

  it('queryDays 给出可支撑天数', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 400, cap: 2000 } })] });
    const info = service.queryDays('army.s02.guard');
    expect(info.upkeep).toBe(10);
    expect(info.days).toBeCloseTo(40, 5);
  });
});

describe('FoodLedgerSystem 9A 日结四档', () => {
  it('饱食档扣粮 + 仓储损耗，士气向基准回升', () => {
    const { service } = makeSystem({ armies: [makeArmy({ morale: 60 })] });
    const result = service.settleDay({ day: 1 });
    const entry = result.armies[0];
    expect(entry.spoil).toBe(3);
    expect(entry.food).toBe(987);
    expect(entry.state).toBe(SUPPLY_STATES.NORMAL);
    expect(entry.morale).toBe(65);
    expect(service.getArmy('army.s02.guard').supply.days).toBeCloseTo(98.7, 5);
  });

  it('紧张档：库存不足 1 日耗 → 清零 + 士气 -3 + supplyLow', () => {
    const { service, events } = makeSystem({ armies: [makeArmy({ supply: { food: 5, cap: 2000 } })] });
    const entry = service.settleDay({ day: 1 }).armies[0];
    expect(entry.state).toBe(SUPPLY_STATES.TIGHT);
    expect(entry.food).toBe(0);
    expect(entry.morale).toBe(77);
    expect(events.some(item => item.event === 'army.supplyLow')).toBe(true);
  });

  it('断粮前 3 日只掉士气、不减员（护栏②）', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    const entry = service.settleDay({ day: 10 }).armies[0];
    expect(entry.state).toBe(SUPPLY_STATES.EMPTY);
    expect(entry.lost).toBe(0);
    expect(entry.morale).toBe(72);
    const army = service.getArmy('army.s02.guard');
    expect(army.supply.starved).toBe(true);
    expect(army.manpower).toBe(100);
    expect(service.listScattered({ day: 10 })).toHaveLength(0);
  });

  it('第 4 日起转饥溃：战力 ×0.7、逃散 3.5% 起逐日递增并封顶 8%', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    const trace = [];
    for (let day = 1; day <= 7; day += 1) {
      const entry = service.settleDay({ day }).armies[0];
      trace.push({ state: entry.state, lost: entry.lost, mult: entry.combatPowerMultiplier });
    }
    expect(trace).toEqual([
      { state: SUPPLY_STATES.EMPTY, lost: 0, mult: 1 },
      { state: SUPPLY_STATES.EMPTY, lost: 0, mult: 1 },
      { state: SUPPLY_STATES.EMPTY, lost: 0, mult: 1 },
      { state: SUPPLY_STATES.COLLAPSE, lost: 3, mult: 0.7 },
      { state: SUPPLY_STATES.COLLAPSE, lost: 4, mult: 0.7 },
      { state: SUPPLY_STATES.COLLAPSE, lost: 6, mult: 0.7 },
      { state: SUPPLY_STATES.COLLAPSE, lost: 6, mult: 0.7 }
    ]);
    // 80 - 8×3（断粮） - 15×4（饥溃）＜0 → 钳制到 0
    expect(service.getArmy('army.s02.guard').morale).toBe(0);
  });

  it('兵力地板 30%：长期饥溃也不跌破建制底线', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    for (let day = 1; day <= 30; day += 1) service.settleDay({ day });
    expect(service.getArmy('army.s02.guard').manpower).toBe(30);
  });

  it('noDesertion 白名单不产生逃散也不写散兵池', () => {
    const army = makeArmy({ supply: { food: 0, cap: 2000, noDesertion: true } });
    const { service } = makeSystem({ armies: [army] });
    for (let day = 1; day <= 6; day += 1) service.settleDay({ day });
    expect(service.getArmy('army.s02.guard').manpower).toBe(100);
    expect(service.listScattered({ day: 6 })).toHaveLength(0);
  });

  it('同一日重复结算幂等（alreadySettled 跳过，不双扣）', () => {
    const { service } = makeSystem();
    service.settleDay({ day: 5 });
    const second = service.settleDay({ day: 5 });
    expect(second.armies[0].skipped).toBe(true);
    expect(second.armies[0].code).toBe('alreadySettled');
    expect(service.getArmy('army.s02.guard').supply.food).toBe(987);
  });

  it('catchUp 最多补算 maxCatchUpDays 天', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    const result = service.catchUp({ fromDay: 1, toDay: 10 });
    expect(result.days).toBe(7);
    expect(service.getArmy('army.s02.guard').supply.settledDay).toBe(7);
    expect(service.getArmy('army.s02.guard').manpower).toBeLessThan(100);
  });

  it('断粮锁：empty / collapse 拒绝战略指令', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    expect(service.canIssueStrategicOrder('army.s02.guard').ok).toBe(true);
    service.settleDay({ day: 1 });
    const check = service.canIssueStrategicOrder('army.s02.guard');
    expect(check.ok).toBe(false);
    expect(check.code).toBe('armyStarved');
    expect(service.canIssueStrategicOrder('unknown').code).toBe('unknownArmy');
  });

  it('自动输送：补给到位当日止血并清空 emptyDays', () => {
    const { service } = makeSystem({
      armies: [makeArmy({ supply: { food: 0, cap: 2000, autoResupply: true } })],
      autoResupply: () => 200
    });
    const entry = service.settleDay({ day: 1 }).armies[0];
    expect(entry.delivered).toBe(200);
    expect(entry.state).toBe(SUPPLY_STATES.NORMAL);
    expect(entry.lost).toBe(0);
    expect(service.getArmy('army.s02.guard').supply.emptyDays).toBe(0);
  });
});

describe('FoodLedgerSystem P15 散兵池与招回', () => {
  it('regroup 招回窗口内散兵并清池', () => {
    const { service, events } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    for (let day = 1; day <= 4; day += 1) service.settleDay({ day });
    expect(service.getArmy('army.s02.guard').manpower).toBe(97);
    const pool = service.listScattered({ day: 4 });
    expect(pool).toHaveLength(1);
    expect(pool[0].count).toBe(3);
    expect(pool[0].expiresDay).toBe(34);

    const regrouped = service.regroup({ armyId: 'army.s02.guard', day: 20 });
    expect(regrouped.returned).toBe(3);
    expect(service.getArmy('army.s02.guard').manpower).toBe(100);
    expect(service.listScattered({ day: 20 })).toHaveLength(0);
    expect(events.some(item => item.event === 'army.regrouped')).toBe(true);
  });

  it('过期散兵不在 listScattered 中显示，也不可招回', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    for (let day = 1; day <= 4; day += 1) service.settleDay({ day });
    expect(service.listScattered({ armyId: 'army.s02.guard', day: 41 })).toHaveLength(0);
    expect(service.regroup({ armyId: 'army.s02.guard', day: 41 }).returned).toBe(0);
  });
});

describe('FoodLedgerSystem 9C 烧毁与抢掠', () => {
  it('常规焚粮 60%，20% 可抢回', () => {
    const { service, events } = makeSystem();
    const target = { kind: 'camp', id: 'camp.a', stock: { food: 100, wood: 10 } };
    const result = service.raze({ target, hasFireSource: true });
    expect(result.razed).toEqual({ food: 60, wood: 6 });
    expect(result.recovered).toEqual({ food: 12, wood: 1 });
    expect(target.stock).toEqual({ food: 40, wood: 4 });
    expect(events.some(item => item.event === 'army.supplyRazed')).toBe(true);
  });

  it('夜袭 90% / 守军在场 30% / 守方胜 0%', () => {
    const { service } = makeSystem();
    const night = { stock: { food: 100 } };
    expect(service.raze({ target: night, night: true, hasFireSource: true }).razed.food).toBe(90);
    const defended = { stock: { food: 100 } };
    expect(service.raze({ target: defended, defended: true, hasFireSource: true }).razed.food).toBe(30);
    const held = { stock: { food: 100 } };
    const result = service.raze({ target: held, defenderWins: true, hasFireSource: true });
    expect(result.razed).toEqual({});
    expect(held.stock.food).toBe(100);
  });

  it('无火种拒绝焚粮；可配置关闭火种要求', () => {
    const { service } = makeSystem();
    expect(service.raze({ target: { stock: { food: 100 } } }).code).toBe('fireSourceRequired');
    const permissive = makeSystem({
      config: { raze: { ...DEFAULT_LOGISTICS_CONFIG.raze, requiresFireSource: false } }
    });
    expect(permissive.service.raze({ target: { stock: { food: 100 } } }).razed.food).toBe(60);
  });

  it('operationId 幂等：重复烧毁不二次扣减', () => {
    const { service } = makeSystem();
    const target = { stock: { food: 100 } };
    service.raze({ target, hasFireSource: true, operationId: 'raze-1' });
    const again = service.raze({ target, hasFireSource: true, operationId: 'raze-1' });
    expect(again.idempotent).toBe(true);
    expect(target.stock.food).toBe(40);
  });

  it('forage 仅断粮档可用，从来源转移日耗 ×0.6，每日限 1 次且当日止血', () => {
    const { service, events, sourceStock } = makeSystem({
      armies: [makeArmy({ supply: { food: 0, cap: 2000 } })],
      rng: () => 0,
      forageSourceStock: 500
    });
    service.settleDay({ day: 1 });
    const result = service.forage({ armyId: 'army.s02.guard', operationId: 'forage-1' });
    expect(result.ok).toBe(true);
    expect(result.gained).toBe(6);
    expect(result.moraleCost).toBe(6);
    expect(result.renownCost).toBe(3);
    expect(result.alerted).toBe(true);
    expect(service.getArmy('army.s02.guard').supply.food).toBe(6);
    expect(events.some(item => item.event === 'army.foraged')).toBe(true);
    // 同 operationId 幂等重放优先于状态/日限判断
    expect(service.forage({ armyId: 'army.s02.guard', operationId: 'forage-1' }).idempotent).toBe(true);

    // 当日止血：状态脱离 empty/collapse，starved 解除、emptyDays 清零；记 transferred 不记 produced
    const after = service.getArmy('army.s02.guard').supply;
    expect(after.state).toBe(SUPPLY_STATES.TIGHT);
    expect(after.starved).toBe(false);
    expect(after.emptyDays).toBe(0);
    expect(service.supplyBalance.transferred).toBe(6);
    expect(service.supplyBalance.produced).toBe(0);
    expect(sourceStock.food).toBe(494);

    // 已当日止血处于 tight：非断粮档守卫先拦截，不加粮不扣源
    const notStarvedAgain = service.forage({ armyId: 'army.s02.guard', operationId: 'forage-not-starved' });
    expect(notStarvedAgain.ok).toBe(false);
    expect(notStarvedAgain.code).toBe('notStarved');

    // 当日再次被打回 empty：foragedDay 日限拦截，不再扣来源库存也不加粮
    const rawSupply = service.armies.get('army.s02.guard').supply;
    rawSupply.food = 0;
    rawSupply.state = SUPPLY_STATES.EMPTY;
    rawSupply.starved = true;
    const again = service.forage({ armyId: 'army.s02.guard', operationId: 'forage-2' });
    expect(again.ok).toBe(false);
    expect(again.code).toBe('forageDailyLimit');
    expect(sourceStock.food).toBe(494);
    expect(service.getArmy('army.s02.guard').supply.food).toBe(0);

    // 次日可再抢；来源库存不足时按存量封顶转移
    service.settleDay({ day: 2 });
    const nextDay = service.forage({ armyId: 'army.s02.guard', operationId: 'forage-day2', day: 2 });
    expect(nextDay.ok).toBe(true);
    expect(sourceStock.food).toBeLessThan(494);

    const wellFed = makeSystem({ armies: [makeArmy()] });
    expect(wellFed.service.forage({ armyId: 'army.s02.guard' }).code).toBe('notStarved');
  });

  it('forage 无来源适配器拒绝凭空造粮；来源无粮时不消耗当日次数', () => {
    const bare = new FoodLedgerSystem({
      armies: [makeArmy({ supply: { food: 0, cap: 2000 } })],
      getDay: () => 1
    });
    bare.settleDay({ day: 1 });
    expect(bare.forage({ armyId: 'army.s02.guard', operationId: 'f-bare' }).code).toBe('forageSourceUnavailable');
    expect(bare.getArmy('army.s02.guard').supply.food).toBe(0);

    const { service } = makeSystem({
      armies: [makeArmy({ supply: { food: 0, cap: 2000 } })],
      forageSourceStock: 0
    });
    service.settleDay({ day: 1 });
    expect(service.forage({ armyId: 'army.s02.guard', operationId: 'f-empty-src' }).ok).toBe(false);
    expect(service.getArmy('army.s02.guard').supply.foragedDay).toBeNull();
  });
});

describe('FoodLedgerSystem 9B 军营存取', () => {
  it('军营容量按等级增长并封顶 2000（通用仓原规格；大储粮由专用粮仓承担）', () => {
    const { service } = makeSystem();
    expect(service.registerCamp({ campId: 'camp.a', level: 1 }).camp.capacity).toBe(500);
    expect(service.registerCamp({ campId: 'camp.b', level: 3 }).camp.capacity).toBe(1000);
    expect(service.registerCamp({ campId: 'camp.c', level: 10 }).camp.capacity).toBe(2000);
    expect(service.registerCamp({}).code).toBe('campIdRequired');
  });

  it('deposit 扣军团粮入粮仓并同步镜像；粮仓容量不足或随身粮不足拒绝且不扣减', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 7000, cap: 20000 } })] });
    service.registerCamp({ campId: 'camp.a', level: 1, stock: { food: 400 } });
    const ok = service.deposit({ armyId: 'army.s02.guard', campId: 'camp.a', entries: { food: 100 } });
    expect(ok.ok).toBe(true);
    expect(service.getArmy('army.s02.guard').supply.food).toBe(6900);
    // 粮仓数值为唯一真源（基础营地粮仓容量 6000），camp.stock.food 为只读镜像
    expect(service.getCamp('camp.a').stock.food).toBe(500);

    const overflow = service.deposit({ armyId: 'army.s02.guard', campId: 'camp.a', entries: { food: 5600 } });
    expect(overflow.code).toBe('campCapacityExceeded');
    expect(service.getArmy('army.s02.guard').supply.food).toBe(6900);
    expect(service.getCamp('camp.a').stock.food).toBe(500);

    // 先把粮仓剩余 5500 空间灌满（总仓容 6000），再验证 bag 充足时因仓满拒存
    service.storeHostGranaryFood('camp.a', 5500);
    const fullReject = service.deposit({ armyId: 'army.s02.guard', campId: 'camp.a', entries: { food: 100 } });
    expect(fullReject.code).toBe('campCapacityExceeded');
    service.registerArmy({ id: 'army.s02.guard', supply: { food: 50, cap: 2000 } });
    const tooMuch = service.deposit({ armyId: 'army.s02.guard', campId: 'camp.a', entries: { food: 100 } });
    expect(tooMuch.code).toBe('insufficientSupply');
    expect(service.deposit({ armyId: 'army.s02.guard', campId: 'missing', entries: { food: 1 } }).code).toBe('unknownCamp');
  });

  it('withdraw 从军营取粮回军团库存，受 cap 限制；operationId 幂等', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 60 } })] });
    service.registerCamp({ campId: 'camp.a', level: 1, stock: { food: 300 } });
    const result = service.withdraw({ armyId: 'army.s02.guard', campId: 'camp.a', entries: { food: 100 }, operationId: 'w1' });
    expect(result.ok).toBe(true);
    expect(service.getArmy('army.s02.guard').supply.food).toBe(60);
    expect(service.getCamp('camp.a').stock.food).toBe(200);
    expect(service.withdraw({ armyId: 'army.s02.guard', campId: 'camp.a', entries: { food: 100 }, operationId: 'w1' }).idempotent).toBe(true);
    expect(service.withdraw({ armyId: 'army.s02.guard', campId: 'camp.a', entries: { food: 500 } }).code).toBe('insufficientCampStock');
  });
});

describe('FoodLedgerSystem 行军边结算（§5-④ 路面类型×路程）', () => {
  it('mud 路走 2560px（一天行程）：加收 (foodScale-1)×日耗，伤亡按期望值扣 manpower', () => {
    const { service, events } = makeSystem({ armies: [makeArmy({ manpower: 100, supply: { food: 1000, cap: 2000 } })] });
    // 100 melee → 日耗 10；mud foodScale 1.3 → 加收 10×0.3×1 = 3
    const result = service.marchCost({
      armyId: 'army.s02.guard', edgeId: 'e.mud', foodScale: 1.3, casualtyRisk: 0.04, distance: 2560, operationId: 'm1'
    });
    expect(result.ok).toBe(true);
    expect(result.foodCost).toBe(3);
    // 伤亡 = 100 × 0.04 × 1 = 4（期望值取整）
    expect(result.casualties).toBe(4);
    expect(result.manpower).toBe(96);
    expect(service.getArmy('army.s02.guard').supply.food).toBe(997);
    expect(events.some(e => e.event === 'army.marchCost')).toBe(true);
  });

  it('stone 路（foodScale=1）零加收零伤亡；distance 为零不结算', () => {
    const { service } = makeSystem({});
    const result = service.marchCost({
      armyId: 'army.s02.guard', foodScale: 1, casualtyRisk: 0, distance: 2560, operationId: 'm2'
    });
    expect(result.ok).toBe(true);
    expect(result.foodCost).toBe(0);
    expect(result.casualties).toBe(0);
    expect(service.getArmy('army.s02.guard').supply.food).toBe(1000);
  });

  it('幂等 operationId：同键重放不双扣', () => {
    const { service } = makeSystem({});
    const input = { armyId: 'army.s02.guard', foodScale: 1.5, casualtyRisk: 0.08, distance: 2560, operationId: 'm3' };
    const first = service.marchCost(input);
    expect(first.foodCost).toBe(5);   // 10 × 0.5 × 1
    expect(first.casualties).toBe(8);  // 100 × 0.08
    const replay = service.marchCost(input);
    expect(replay.idempotent).toBe(true);
    expect(replay.foodCost).toBe(0);
    expect(service.getArmy('army.s02.guard').supply.food).toBe(995);
    expect(service.getArmy('army.s02.guard').manpower).toBe(92);
  });

  it('库存不足时粮耗钳制到库存；伤亡保底不为负 manpower', () => {
    const { service } = makeSystem({ armies: [makeArmy({ manpower: 2, supply: { food: 10, cap: 2000 } })] });
    const result = service.marchCost({
      armyId: 'army.s02.guard', foodScale: 2, casualtyRisk: 1, distance: 2560 * 10, operationId: 'm4'
    });
    expect(result.foodCost).toBe(10);   // 钳到库存
    expect(result.casualties).toBe(2);  // 钳到 manpower
    expect(service.getArmy('army.s02.guard').manpower).toBe(0);
  });

  it('未知军团给 unknownArmy', () => {
    const { service } = makeSystem({});
    expect(service.marchCost({ armyId: 'nope', foodScale: 1.3, distance: 100 }).code).toBe('unknownArmy');
  });
});

describe('FoodLedgerSystem 通缩净粮流账与按日耗梯度损耗（20 文档）', () => {
  it('supplyBalance：紧张档只记实吃粮、营地维护记 consumed、烧粮记 destroyed，旧档恢复补默认字段', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 6, cap: 2000 } })] });
    service.registerCamp({ campId: 'camp.upkeep', level: 1, stock: { food: 100 }, ownerFactionId: 'player' });
    service.settleDay({ day: 1 });
    // 营地维护先扣 level1=1；军团库存 6 斗先损耗 0.018（计 spoiled）再吃 5.982（计 consumed）→ consumed = 1 + 5.982 = 6.982（总守恒 6 = 5.982+0.018）
    expect(service.supplyBalance.consumed).toBeCloseTo(6.982, 6);

    service.raze({ target: { stock: { food: 100 } }, hasFireSource: true, operationId: 'rz-b' });
    expect(service.supplyBalance.destroyed).toBe(60);

    service.recordProduction(120, 1);
    expect(service.supplyBalance.produced).toBe(120);

    const snapshot = service.serialize();
    const restored = new FoodLedgerSystem({ getDay: () => 1 });
    restored.restore(snapshot);
    expect(restored.supplyBalance.produced).toBe(120);
    expect(restored.supplyBalance.consumed).toBeCloseTo(6.982, 6);
    expect(restored.supplyBalance.destroyed).toBe(60);
    expect(restored.supplyBalance.transferred).toBe(0);

    const legacy = restored.serialize();
    delete legacy.supplyBalance.destroyed;
    delete legacy.supplyBalance.transferred;
    restored.restore(legacy);
    expect(restored.supplyBalance.destroyed).toBe(0);
    expect(restored.supplyBalance.transferred).toBe(0);
  });

  it('campSpoil 按各座粮仓容量半仓比例分级（半仓内 0.05%/日，超半仓合计 0.2%/日），镜像不重复计损', () => {
    const { service } = makeSystem();
    // L1 粮仓 capacity=6000 → 半仓 3000
    service.registerGranary({ granaryId: 'g.low', campId: 'host.low', level: 1, food: 100 });
    service.registerGranary({ granaryId: 'g.high', campId: 'host.high', level: 1, food: 3500 });

    const result = service.settleCampSpoil({ day: 1 });
    const normal = result.granaries.find(g => g.granaryId === 'g.low');
    const over = result.granaries.find(g => g.granaryId === 'g.high');
    expect(normal.spoiled).toBe(0.05); // 100×0.0005
    expect(over.spoiled).toBe(2.5);    // 3500×0.0005(1.75) + 500×0.0015(0.75)
    expect(service.supplyBalance.spoiled).toBeCloseTo(2.55, 6);

    const second = service.settleCampSpoil({ day: 1 });
    expect(second.camps).toHaveLength(0);
    expect(second.granaries).toHaveLength(0);
  });

  it('斗口径小库存随身粮损耗保留小数不归零：随身粮 50 斗日损 0.15', () => {
    const armyOnly = makeSystem({ armies: [makeArmy({ supply: { food: 50, cap: 100 } })] });
    const dayResult = armyOnly.service.settleDay({ day: 1 });
    expect(dayResult.armies.find(row => row.armyId === 'army.s02.guard').spoil).toBe(0.15);
    expect(armyOnly.service.supplyBalance.spoiled).toBe(0.15);
  });
});

describe('FoodLedgerSystem 专用粮仓（纯斗数不按格、等级定容不封顶、原位升级与新增）', () => {
  it('等级容量 L1=6000 / L2=12000 / L3=30000，表外延伸且不受通用仓 2000 封顶限制', () => {
    const { service } = makeSystem();
    expect(service.registerGranary({ granaryId: 'g1', level: 1 }).granary.capacity).toBe(6000);
    expect(service.registerGranary({ granaryId: 'g2', level: 2 }).granary.capacity).toBe(12000);
    expect(service.registerGranary({ granaryId: 'g3', level: 3 }).granary.capacity).toBe(30000);
    expect(service.registerGranary({ granaryId: 'g5', level: 5 }).granary.capacity).toBe(54000);
  });

  it('粮仓只按斗数存取：超容量与超库存整笔拒绝，数量守恒', () => {
    const { service } = makeSystem();
    service.registerGranary({ granaryId: 'g1', level: 1 });
    expect(service.depositGranary({ granaryId: 'g1', food: 5990 }).ok).toBe(true);
    expect(service.depositGranary({ granaryId: 'g1', food: 20 }).code).toBe('granaryCapacityExceeded');
    expect(service.getGranary('g1').food).toBe(5990);

    expect(service.withdrawGranary({ granaryId: 'g1', food: 6000 }).code).toBe('insufficientGranaryFood');
    expect(service.withdrawGranary({ granaryId: 'g1', food: 190 }).ok).toBe(true);
    expect(service.getGranary('g1').food).toBe(5800);
  });

  it('在原粮仓升级：扣方案 A 材料、保留原存粮、材料不足不升、幂等不跳级；未注入扣料器拒绝白嫖', () => {
    let canAfford = false;
    const calls = [];
    const consumeGranaryCosts = ({ costs }) => { calls.push(costs); return canAfford; };
    const { service } = makeSystem({ consumeGranaryCosts });
    service.registerGranary({ granaryId: 'g1', level: 1 });
    service.depositGranary({ granaryId: 'g1', food: 4000 });

    expect(service.upgradeGranary({ granaryId: 'g1', operationId: 'up-fail' }).code).toBe('granaryUpgradeMaterialsInsufficient');
    expect(service.getGranary('g1').level).toBe(1);
    expect(service.getGranary('g1').food).toBe(4000);

    canAfford = true;
    const up1 = service.upgradeGranary({ granaryId: 'g1', operationId: 'up-1' });
    expect(up1.granary).toMatchObject({ level: 2, capacity: 12000, food: 4000 });
    expect(calls.at(-1)).toEqual([
      { itemId: 'resource.wood', quantity: 120 },
      { itemId: 'resource.iron', quantity: 20 }
    ]);

    const replay = service.upgradeGranary({ granaryId: 'g1', operationId: 'up-1' });
    expect(replay.idempotent).toBe(true);
    expect(service.getGranary('g1').level).toBe(2);

    const up2 = service.upgradeGranary({ granaryId: 'g1', operationId: 'up-2' });
    expect(up2.granary).toMatchObject({ level: 3, capacity: 30000, food: 4000 });
    expect(calls.at(-1)).toEqual([
      { itemId: 'resource.wood', quantity: 300 },
      { itemId: 'resource.iron', quantity: 40 }
    ]);

    const bare = makeSystem();
    bare.service.registerGranary({ granaryId: 'gb', level: 1 });
    expect(bare.service.upgradeGranary({ granaryId: 'gb' }).code).toBe('granaryCostsUnavailable');
  });

  it('模块 21 粮仓唯一库存：扣加直接改粮仓数值并同步只读镜像，粮仓满拒存不进镜像池', () => {
    const { service } = makeSystem();
    service.registerCamp({ campId: 'camp.g', level: 1, stock: { food: 100 }, ownerArmyId: 'army.s02.guard' });
    service.registerGranary({ granaryId: 'g1', campId: 'camp.g', level: 1 });
    service.depositGranary({ granaryId: 'g1', food: 80 });

    // 宿主粮仓总数值 = 基础粮仓 100 + g1 80 = 180；camp.stock.food 镜像同步为 180
    expect(service.getHostGranaryStats('camp.g').food).toBe(180);
    expect(service.getCamp('camp.g').stock.food).toBe(180);

    const d1 = service.deliverFromCamp({ armyId: 'army.s02.guard', amount: 50 });
    expect(d1.delivered).toBe(50);
    expect(service.getHostGranaryStats('camp.g').food).toBe(130);
    expect(service.getCamp('camp.g').stock.food).toBe(130);

    // 装满全部粮仓（基础 6000 + g1 6000 = 12000），超容拒存且不污染镜像
    const fill = service.storeHostGranaryFood('camp.g', 99999);
    expect(fill.overflow).toBeGreaterThan(0);
    expect(service.getCamp('camp.g').stock.food).toBe(12000);
    const rejected = service.addCampStock({ campId: 'camp.g', entries: { food: 10 } });
    expect(rejected.code).toBe('campCapacityExceeded');
    expect(service.getCamp('camp.g').stock.food).toBe(12000);
  });

  it('粮仓草料独立半量额度：粮仓粮食装满 6000 仍可再放 3000 草且不挤占粮食容量', () => {
    const { service } = makeSystem();
    service.registerGranary({ granaryId: 'g.mix', campId: 'host.mix', level: 1, food: 6000 });
    const s0 = service.getHostGranaryStats('host.mix');
    expect(s0.food).toBe(6000);
    expect(s0.foodCapacity).toBe(6000);
    expect(s0.forageCapacity).toBe(3000);

    expect(service.storeHostGranaryForage('host.mix', 2000)).toEqual({ stored: 2000, overflow: 0 });
    expect(service.storeHostGranaryForage('host.mix', 1500)).toEqual({ stored: 1000, overflow: 500 });
    const s1 = service.getHostGranaryStats('host.mix');
    expect(s1.forage).toBe(3000);
    expect(s1.food).toBe(6000); // 粮食分毫未减

    expect(service.drawHostGranaryForage('host.mix', 1200)).toBe(1200);
    expect(service.getHostGranaryStats('host.mix').forage).toBe(1800);
    expect(service.getHostGranaryStats('host.mix').food).toBe(6000);
  });

  it('按粮仓建筑对账新建/注销；内置基础粮仓不受建筑对账误删；序列化恢复保留粮仓', () => {
    const { service } = makeSystem();
    service.registerCamp({ campId: 'camp.g', level: 1 });
    service.syncCampGranaries({ campId: 'camp.g', siteIds: ['site.camp.granary:1', 'site.camp.granary:2'] });
    expect(service.listGranaries({ campId: 'camp.g' }).filter(g => !g.builtin)).toHaveLength(2);

    service.depositGranary({ granaryId: 'site.camp.granary:1', food: 500 });
    service.depositGranary({ granaryId: 'site.camp.granary:2', food: 200 });
    const sync = service.syncCampGranaries({ campId: 'camp.g', siteIds: ['site.camp.granary:2'] });
    expect(sync.removed).toHaveLength(1);
    expect(service.getGranary('site.camp.granary:1')).toBeNull();
    expect(service.getGranary(`granary:camp:camp.g:base`)).toBeTruthy();
    expect(service.supplyBalance.destroyed).toBe(500);

    const snap = service.serialize();
    const restored = new FoodLedgerSystem({ getDay: () => 1 });
    restored.restore(snap);
    expect(restored.getGranary('site.camp.granary:2').food).toBe(200);
    expect(restored.listGranaries({ campId: 'camp.g' }).filter(g => !g.builtin)).toHaveLength(1);
  });
});

describe('FoodLedgerSystem 存档', () => {
  it('serialize / restore 保留军团、军营、散兵池与幂等键', () => {
    const { service } = makeSystem({ armies: [makeArmy({ supply: { food: 0, cap: 2000 } })] });
    service.registerCamp({ campId: 'camp.a', level: 2, stock: { food: 120 } });
    for (let day = 1; day <= 4; day += 1) service.settleDay({ day });
    service.raze({ target: { stock: { food: 10 } }, hasFireSource: true, operationId: 'raze-x' });
    const snapshot = service.serialize();

    const restored = new FoodLedgerSystem({ getDay: () => 4 });
    const result = restored.restore(snapshot);
    expect(result.ok).toBe(true);
    expect(restored.getArmy('army.s02.guard').supply.food).toBe(0);
    expect(restored.getArmy('army.s02.guard').manpower).toBe(97);
    expect(restored.getCamp('camp.a').stock.food).toBe(120);
    expect(restored.listScattered({ day: 4 })).toHaveLength(1);
    expect(restored.raze({ target: { stock: { food: 10 } }, hasFireSource: true, operationId: 'raze-x' }).idempotent).toBe(true);
  });

  it('旧档缺字段（无 camps / scatteredPool）仍可恢复', () => {
    const restored = new FoodLedgerSystem({ getDay: () => 1 });
    const result = restored.restore({ armies: [makeArmy()] });
    expect(result.ok).toBe(true);
    expect(restored.getCamp('missing')).toBeNull();
    expect(restored.listScattered({ day: 1 })).toEqual([]);
    expect(restored.restore(null).code).toBe('invalidSnapshot');
  });
});

describe('FoodLedgerSystem 战争物资核销（B4）', () => {
  it('营地仓优先，食物缺口再走军团随身粮；非食物只认营地仓', () => {
    const { service } = makeSystem({ armies: [{ id: 'a1', roster: { melee: 10 }, supply: { food: 30, cap: 500 } }] });
    service.registerCamp({ campId: 'camp.a', level: 2, stock: { food: 10, herb: 4, wood: 6 } });

    const plan = service.previewConsume({ campId: 'camp.a', armyId: 'a1', entries: { 'resource.food': 18, 'resource.herb': 3 } });
    expect(plan.ok).toBe(true);
    expect(plan.fromCamp).toEqual({ food: 10, herb: 3 });
    expect(plan.fromArmy).toEqual({ food: 8 });

    const consumed = service.consume({ campId: 'camp.a', armyId: 'a1', entries: { 'resource.food': 18, 'resource.herb': 3 }, operationId: 'cost:test' });
    expect(consumed.ok).toBe(true);
    expect(service.getCamp('camp.a').stock).toMatchObject({ food: 0, herb: 1, wood: 6 });
    expect(service.getArmy('a1').supply.food).toBe(22);
  });

  it('不足返回 missing；同 operationId 幂等不重复扣', () => {
    const { service } = makeSystem({ armies: [{ id: 'a1', roster: { melee: 10 }, supply: { food: 5, cap: 500 } }] });
    service.registerCamp({ campId: 'camp.a', level: 1, stock: { food: 10, herb: 1 } });

    const missing = service.consume({ campId: 'camp.a', armyId: 'a1', entries: { food: 20, herb: 3 } });
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('insufficientStock');
    expect(missing.missing).toEqual({ food: 5, herb: 2 });
    expect(service.getCamp('camp.a').stock).toMatchObject({ food: 10, herb: 1 });

    expect(service.consume({ campId: 'camp.a', armyId: 'a1', entries: { food: 12 }, operationId: 'cost:idem' }).ok).toBe(true);
    const again = service.consume({ campId: 'camp.a', armyId: 'a1', entries: { food: 12 }, operationId: 'cost:idem' });
    expect(again.idempotent).toBe(true);
    expect(service.getCamp('camp.a').stock.food).toBe(0);
    expect(service.getArmy('a1').supply.food).toBe(3);
  });
});
