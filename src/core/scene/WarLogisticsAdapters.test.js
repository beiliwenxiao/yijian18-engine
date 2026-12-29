import { describe, it, expect } from 'vitest';
import {
  toLogisticsArmy,
  createArmyLogisticsAdapter,
  createAutoResupplyAdapter,
  createCityWarAdapters,
  evaluateStarvedOrderGate,
  createForageSourceAdapter
} from './WarLogisticsAdapters.js';

function makeUnits() {
  return [
    { id: 'army.a', kind: 'army', roster: { melee: 10 }, morale: 70, supply: { food: 100, cap: 300 } },
    { id: 'army.b', kind: 'army', roster: { cavalry: 2 }, morale: 50, factionId: 'bandit', ai: true },
    { id: 'pass.1', kind: 'pass', roster: {} }
  ];
}

describe('WarLogisticsAdapters', () => {
  it('toLogisticsArmy 只搬运账本字段并保留阵营/AI 标记', () => {
    const army = toLogisticsArmy({ id: 7, roster: { melee: 3 }, morale: '60', factionId: 'bandit', ai: true });
    expect(army).toMatchObject({
      id: '7',
      roster: { melee: 3 },
      morale: 60,
      factionId: 'bandit',
      control: 'ai',
      ai: true
    });
    expect(toLogisticsArmy(null)).toBeNull();
  });

  it('军团适配器只列出 army 单位，写入时回写 supply/morale/manpower', () => {
    const units = makeUnits();
    const adapter = createArmyLogisticsAdapter({
      listUnits: () => units,
      getUnit: id => units.find(unit => unit.id === id) || null
    });
    expect(adapter.listArmies().map(army => army.id)).toEqual(['army.a', 'army.b']);

    const ok = adapter.writeArmy('army.a', {
      supply: { food: 42, cap: 300 },
      morale: 88,
      manpower: 9,
      initialManpower: 20
    });
    expect(ok).toBe(true);
    expect(units[0].supply.food).toBe(42);
    expect(units[0].morale).toBe(88);
    expect(units[0].manpower).toBe(9);
    expect(units[0].initialManpower).toBe(20);
    expect(adapter.writeArmy('missing', {})).toBe(false);
  });

  it('AI 自动输送按 aiSupplyEfficiency 乘算，玩家 1:1，未知军团 0', () => {
    const armies = {
      player: { id: 'player', factionId: 'yellow_turban' },
      ai: { id: 'ai', factionId: 'bandit' }
    };
    const deliver = createAutoResupplyAdapter({
      resolveArmy: id => armies[id] || null,
      isAiArmy: army => String(army.factionId) !== 'yellow_turban',
      aiSupplyEfficiency: 0.5,
      // 显式模拟真实源仓（无限测试源）以隔离验证 aiSupplyEfficiency 算术
      supplyFromReachableSource: (id, want) => want
    });
    expect(deliver('player', 10)).toBe(10);
    expect(deliver('ai', 10)).toBe(5);
    expect(deliver('ai', 7)).toBe(3);
    expect(deliver('unknown', 10)).toBe(0);
    expect(deliver('player', 0)).toBe(0);
  });

  it('未显式 isAiArmy 时按 control/ai 标记判定', () => {
    const deliver = createAutoResupplyAdapter({
      resolveArmy: id => ({ ai: id === 'ai', control: id === 'ai' ? 'ai' : undefined }),
      aiSupplyEfficiency: 0.25,
      supplyFromReachableSource: (id, want) => want
    });
    expect(deliver('ai', 8)).toBe(2);
    expect(deliver('human', 8)).toBe(8);
  });

  it('取消虚空粮：无仓且无真实源仓适配器时返回 0；有仓优先且不调用兜底源', () => {
    const base = { resolveArmy: id => ({ id, factionId: 'ally' }) };
    expect(createAutoResupplyAdapter(base)('a1', 50)).toBe(0);
    expect(createAutoResupplyAdapter({ ...base, supplyFromCamp: () => null })('a1', 50)).toBe(0);

    let fallbackCalls = 0;
    const withCamp = createAutoResupplyAdapter({
      ...base,
      supplyFromCamp: () => 30,
      supplyFromReachableSource: () => { fallbackCalls += 1; return 50; }
    });
    expect(withCamp('a1', 50)).toBe(30);
    expect(fallbackCalls).toBe(0);
  });

  it('无仓走真实源仓划扣：threatened 乘 0.5、cut 直接断供且不调用源回调', () => {
    let receivedWant = null;
    const source = (id, want) => { receivedWant = want; return want; };
    const threatened = createAutoResupplyAdapter({
      resolveArmy: () => ({ id: 'a1' }),
      resolveLane: () => 'threatened',
      supplyFromCamp: () => null,
      supplyFromReachableSource: source
    });
    expect(threatened('a1', 100)).toBe(50);
    expect(receivedWant).toBe(50);

    let cutCalled = false;
    const cut = createAutoResupplyAdapter({
      resolveArmy: () => ({ id: 'a1' }),
      resolveLane: () => 'cut',
      supplyFromCamp: () => null,
      supplyFromReachableSource: () => { cutCalled = true; return 100; }
    });
    expect(cut('a1', 100)).toBe(0);
    expect(cutCalled).toBe(false);
  });

  it('城池/战果适配器写入 battleLedgers 且保留 warState 其它键', () => {
    let warState = { battles: { b1: { winnerFactionId: 'player' } }, casualties: { b1: 5 } };
    const adapters = createCityWarAdapters({
      readWarState: () => warState,
      writeWarState: next => { warState = next; }
    });
    expect(adapters.readLedger('b1')).toBeNull();
    expect(adapters.writeLedger('b1', { defeated: 3, fled: 1 })).toBe(true);
    expect(warState.battles.b1.winnerFactionId).toBe('player');
    expect(warState.casualties.b1).toBe(5);
    expect(adapters.readLedger('b1')).toEqual({ defeated: 3, fled: 1 });
  });

  it('配置缺省时返回安全空实现', () => {
    const adapters = createCityWarAdapters();
    expect(adapters.readCities()).toEqual([]);
    expect(adapters.commitCities([])).toBe(false);
    expect(adapters.readArmy('x')).toBeNull();
    expect(adapters.writeArmy('x', {})).toBe(false);
    expect(adapters.readLedger('x')).toBeNull();
    expect(adapters.writeLedger('x', {})).toBe(false);
  });
});

describe('evaluateStarvedOrderGate（断粮锁：锁出征、放行撤退与回己方粮点）', () => {
  const routeLayer = {
    getNode: id => ({ node_friendly: { id, kind: 'city' }, node_enemy: { id, kind: 'city' }, node_camp: { id, kind: 'camp' } }[id] || null),
    getOwner: id => ({ node_friendly: 'ally', node_enemy: 'enemy', node_camp: 'ally' }[id] || null),
    resolveTarget: target => (typeof target === 'string' ? target : target?.nodeId || null)
  };
  const makeLedger = starved => ({
    canIssueStrategicOrder: () => ({ ok: !starved, starved, state: starved ? 'empty' : 'normal', code: starved ? 'armyStarved' : null }),
    getArmy: () => ({ factionId: 'ally', boundSettlement: { id: 'node_friendly', kind: 'city' } }),
    camps: new Map([['camp.own', { campId: 'camp.own', ownerArmyId: 'u1' }]])
  });
  const unit = { id: 'u1', kind: 'army', factionId: 'ally' };

  it('断粮时拒绝进攻与非己方点行军；放行撤退、己方城池与名下仓回援', () => {
    const ledger = makeLedger(true);
    expect(evaluateStarvedOrderGate({ ledger, unit, type: 'attack', target: 'node_enemy', routeLayer }).code).toBe('armyStarved');
    expect(evaluateStarvedOrderGate({ ledger, unit, type: 'raid', target: 'v1', routeLayer }).ok).toBe(false);
    expect(evaluateStarvedOrderGate({ ledger, unit, type: 'move', target: 'node_enemy', routeLayer }).code).toBe('armyStarved');
    expect(evaluateStarvedOrderGate({ ledger, unit, type: 'move', target: { x: 500, y: 500 }, routeLayer }).code).toBe('armyStarved');

    expect(evaluateStarvedOrderGate({ ledger, unit, type: 'retreat', isRetreat: true, routeLayer }).ok).toBe(true);
    expect(evaluateStarvedOrderGate({ ledger, unit, type: 'move', target: 'node_friendly', routeLayer }).ok).toBe(true);
    expect(evaluateStarvedOrderGate({ ledger, unit, type: 'move', target: 'camp.own', routeLayer }).ok).toBe(true);
  });

  it('未断粮或账本未跟踪时不拦截', () => {
    expect(evaluateStarvedOrderGate({ ledger: makeLedger(false), unit, type: 'attack', target: 'node_enemy', routeLayer }).ok).toBe(true);
    expect(evaluateStarvedOrderGate({ ledger: null, unit, type: 'attack', target: 'node_enemy', routeLayer }).ok).toBe(true);
  });
});

describe('createForageSourceAdapter（就地抢掠只取附近非本阵营真实库存）', () => {
  it('跳过本阵营与己方仓，按最近距离选源并调用对应原子扣减器', () => {
    const camps = [
      { campId: 'camp.self', ownerArmyId: 'u1', ownerFactionId: 'ally', position: { x: 10, y: 0 }, stock: { food: 500 } },
      { campId: 'camp.ally', ownerFactionId: 'ally', position: { x: 20, y: 0 }, stock: { food: 500 } },
      { campId: 'camp.enemy.far', ownerFactionId: 'enemy', position: { x: 900, y: 0 }, stock: { food: 500 } },
      { campId: 'camp.enemy.near', ownerFactionId: 'enemy', position: { x: 300, y: 0 }, stock: { food: 500 } }
    ];
    const cities = [{ id: 'city.enemy', factionId: 'enemy', position: { x: 200, y: 0 }, resources: { food: 60 } }];
    let cityCall = null;
    let campCall = null;
    const resolve = createForageSourceAdapter({
      radius: 1000,
      resolveArmyPosition: () => ({ x: 0, y: 0 }),
      listCamps: () => camps,
      listCities: () => cities,
      resolveNodePosition: id => (camps.find(c => c.campId === id)?.position || cities.find(c => c.id === id)?.position || null),
      takeCampFood: (id, amount) => { campCall = { id, amount }; return amount; },
      takeCityFood: (id, amount, moraleCost) => { cityCall = { id, amount, moraleCost }; return amount; }
    });

    // 最近的是 city.enemy(200)，其次 camp.enemy.near(300)；己方/本阵营更近的两个仓被跳过
    const r1 = resolve({ armyId: 'u1', factionId: 'ally', want: 48, moraleCost: 6 });
    expect(r1).toMatchObject({ ok: true, gained: 48, sourceKind: 'city', sourceId: 'city.enemy' });
    expect(cityCall).toEqual({ id: 'city.enemy', amount: 48, moraleCost: 6 });
    expect(campCall).toBeNull();

    // 单一最近源库存不足时不跨源凑满：city.enemy 只剩 10 粮 → 只拿 10，不继续抢 300px 处的敌营
    cities[0].resources.food = 10;
    const r2 = resolve({ armyId: 'u1', factionId: 'ally', want: 48, moraleCost: 6 });
    expect(r2).toMatchObject({ ok: true, gained: 10, sourceKind: 'city', sourceId: 'city.enemy' });
    expect(campCall).toBeNull();
  });
});
