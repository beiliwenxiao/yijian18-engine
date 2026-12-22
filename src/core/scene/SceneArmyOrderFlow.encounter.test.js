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

/**
 * SceneArmyOrderFlow 遭遇四选 / 关隘关税 集成测试（4C）
 * 覆盖：探测暂停 / 幂等确认 / 四选落地 / 不可见自动策略 / 超时撤退 / pass 易主 / 关税日结入城。
 */

import { describe, it, expect, vi } from 'vitest';
import { SceneArmyOrderFlow } from './SceneArmyOrderFlow.js';
import { ArmyOrderSystem } from '../../systems/ArmyOrderSystem.js';
import { EncounterResolver } from '../../systems/world/EncounterResolver.js';
import { PassTariffSystem } from '../../systems/world/PassTariffSystem.js';

const makeNode = (id, overrides = {}) => ({
  id,
  kind: 'junction',
  position: { x: 0, y: 0 },
  ownerFactionId: null,
  ...overrides
});

const makeEdge = (id, from, to, overrides = {}) => ({
  id,
  from,
  to,
  mode: 'road',
  cost: 100,
  conditions: {},
  ...overrides
});

function makeLayer({ nodes = [], edges = [], paths = {} } = {}) {
  const nodeMap = new Map(nodes.map(node => [String(node.id), node]));
  const edgeMap = new Map(edges.map(edge => [String(edge.id), edge]));
  const layer = {
    nodes: nodeMap,
    invalidations: [],
    getNode: id => nodeMap.get(String(id)) || null,
    getEdge: id => edgeMap.get(String(id)) || null,
    getOwner: id => nodeMap.get(String(id))?.ownerFactionId ?? null,
    getSnapshot: () => ({
      revision: 3,
      edges: Object.fromEntries(edges.map(edge => [String(edge.id), { passable: true, status: 'open', reasons: [] }]))
    }),
    shortestPath: (from, to, options = {}) => {
      const key = `${from}->${to}:${(options.avoidEdgeIds || []).join(',')}`;
      if (paths[key]) return paths[key];
      const direct = edges.find(edge => (
        (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from)
      ));
      if (!direct) return { ok: false, code: 'unreachable' };
      if ((options.avoidEdgeIds || []).includes(direct.id)) return { ok: false, code: 'unreachable' };
      return { ok: true, nodeIds: [from, to], edgeIds: [direct.id] };
    },
    resolveTarget: target => target?.nodeId ?? target?.id ?? null,
    findNearestNode: () => null,
    invalidate: reason => layer.invalidations.push(reason)
  };
  return layer;
}

function makeBoard(values = {}) {
  const store = new Map(Object.entries(values));
  return {
    get: key => store.get(key),
    set: (key, value) => store.set(key, value),
    values: store
  };
}

function makeFixture({ layer, panel = undefined, locationStates = null, currentSceneId = 'S01', now = () => 1000, getDay = () => 1 } = {}) {
  const board = makeBoard(locationStates ? { locationStates } : {});
  const scene = {
    entityStore: { all: [] },
    gameLoader: { blackboard: board, getRegistry: () => null },
    worldRouteLayer: layer,
    worldMapPanel: panel,
    currentSceneId,
    sceneRuntime: null
  };
  const system = new ArmyOrderSystem({
    armyOrders: { tickMs: 500, marchSpeed: 120, arrivalRadius: 24 },
    now,
    getDay
  });
  const encounterResolver = new EncounterResolver({
    combat: { engageRadius: 120, decisionTimeoutMs: 8000, decisionHoldTicks: 1, retreat: { moraleCost: 10, cooldownTicks: 4 } },
    rng: () => 0.5,
    now
  });
  const flow = new SceneArmyOrderFlow(scene, { system, encounterResolver, now });
  flow.attach();
  return { scene, system, flow, board, encounterResolver };
}

function registerArmy(system, overrides = {}) {
  const result = system.registerUnit({
    id: 'army.player',
    kind: 'army',
    factionId: 'yellow_turban',
    sceneId: 'S01',
    position: { x: 0, y: 0 },
    roster: { count: 30 },
    morale: 70,
    order: { type: 'move', state: 'executing', target: { nodeId: 'c' } },
    route: { nodeIds: ['a', 'b', 'c'], edgeIds: ['e1', 'e2'], index: 1, totalDistance: 200 },
    ...overrides
  });
  return result.state;
}

const eventsOf = system => {
  const events = [];
  system.onEvent = (event, payload) => events.push({ event, payload });
  return events;
};

describe('SceneArmyOrderFlow 遭遇探测与暂停', () => {
  it('撞见敌占城池（野战四选仍走 pendingEncounter；攻城见围城组用例）', () => {
    // 敌军单位占路：field 遭遇保留四选
    const layer = makeLayer({
      nodes: [
        makeNode('a', { position: { x: 0, y: 0 } }),
        makeNode('b', { position: { x: 100, y: 0 } }),
        makeNode('c', { position: { x: 200, y: 0 } })
      ],
      edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')]
    });
    const { system, flow } = makeFixture({ layer });
    registerArmy(system);
    system.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'enemy', sceneId: 'S01',
      position: { x: 30, y: 0 }, roster: { count: 30 }
    });
    const events = eventsOf(system);

    flow.update(500);

    const state = system.getUnit('army.player');
    expect(state.order.pendingEncounter).toMatchObject({ kind: 'field', defenderUnitId: 'army.enemy' });
    expect(state.position).toEqual({ x: 0, y: 0 });
    expect(events.some(entry => entry.event === 'unit.encounterPending')).toBe(true);
  });

  it('待决期间后续战略刻继续暂停（位置不动）', () => {
    const layer = makeLayer({
      nodes: [
        makeNode('a', { position: { x: 0, y: 0 } }),
        makeNode('b', { position: { x: 100, y: 0 } }),
        makeNode('c', { position: { x: 200, y: 0 } })
      ],
      edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')]
    });
    const { system, flow } = makeFixture({ layer, panel: { visible: true, open: () => {} } });
    registerArmy(system);
    system.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'enemy', sceneId: 'S01',
      position: { x: 30, y: 0 }, roster: { count: 30 }
    });
    flow.update(500);
    flow.update(500);
    flow.update(500);
    expect(system.getUnit('army.player').position).toEqual({ x: 0, y: 0 });
  });

  it('getPendingEncounter 返回最早一条并带倒计时', () => {
    const layer = makeLayer({
      nodes: [
        makeNode('a', { position: { x: 0, y: 0 } }),
        makeNode('b', { position: { x: 100, y: 0 } }),
        makeNode('c', { position: { x: 200, y: 0 } })
      ],
      edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')]
    });
    const { flow } = makeFixture({ layer, now: () => 1000 });
    registerArmy(flow.system);
    flow.system.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'enemy', sceneId: 'S01',
      position: { x: 30, y: 0 }, roster: { count: 30 }
    });
    flow.update(500);
    expect(flow.getPendingEncounter()).toMatchObject({
      unitId: 'army.player',
      kind: 'field',
      remainingMs: 8000
    });
  });
});

describe('SceneArmyOrderFlow 四选结算', () => {
  const fieldLayer = () => makeLayer({
    nodes: [
      makeNode('a', { position: { x: 0, y: 0 } }),
      makeNode('b', { position: { x: 100, y: 0 } }),
      makeNode('c', { position: { x: 200, y: 0 } })
    ],
    edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')]
  });

  const registerFieldPair = (system, attackerOverrides = {}) => {
    registerArmy(system, attackerOverrides);
    system.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'enemy', sceneId: 'S01',
      position: { x: 30, y: 0 }, roster: { count: 30 }
    });
  };

  it('decideEncounter 幂等：encounterId 不匹配拒绝，正确 id 清 pending 并发事件', () => {
    const { system, flow } = makeFixture({ layer: fieldLayer() });
    registerFieldPair(system);
    flow.update(500);
    const encounter = flow.getPendingEncounter();
    const events = eventsOf(system);

    expect(flow.decideEncounter({ unitId: 'army.player', encounterId: 'stale', choice: 'fight' }))
      .toMatchObject({ ok: false, code: 'staleEncounter' });
    const decided = flow.decideEncounter({ unitId: 'army.player', encounterId: encounter.id, choice: 'fight' });
    expect(decided.ok).toBe(true);

    const state = system.getUnit('army.player');
    expect(state.order.pendingEncounter).toBeNull();
    expect(state.order.encounterResolvedAt).toBe(1000);
    expect(events.some(entry => entry.event === 'unit.encounterResolved')).toBe(true);
  });

  it('撤退：士气 -10、清 route 回退上一节点、4 刻冷却', () => {
    const { system, flow } = makeFixture({ layer: fieldLayer() });
    registerFieldPair(system);
    flow.update(500);
    flow.decideEncounter({ unitId: 'army.player', choice: 'retreat' });

    const state = system.getUnit('army.player');
    expect(state.morale).toBe(60);
    expect(state.route).toBeNull();
    expect(state.order.type).toBe('move');
    expect(state.order.target).toEqual({ nodeId: 'a' });
    expect(state.encounterCooldown).toMatchObject({ edgeId: 'e1', remainingTicks: 4 });
  });

  it('绕道：改走替代路线且不耗刻', () => {
    const layer = makeLayer({
      nodes: [
        makeNode('a', { position: { x: 0, y: 0 } }),
        makeNode('b', { position: { x: 100, y: 0 } }),
        makeNode('c', { position: { x: 200, y: 0 } })
      ],
      edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')],
      paths: { 'a->c:e1': { ok: true, nodeIds: ['a', 'c'], edgeIds: ['e9'] } }
    });
    const { system, flow } = makeFixture({ layer });
    registerFieldPair(system);
    flow.update(500);
    expect(flow.getPendingEncounter().available.detour).toBe(true);
    flow.decideEncounter({ unitId: 'army.player', choice: 'detour' });

    const state = system.getUnit('army.player');
    expect(state.route.nodeIds).toEqual(['a', 'c']);
    expect(state.route.edgeIds).toEqual(['e9']);
    expect(state.encounterCooldown).toMatchObject({ unitId: 'army.enemy', remainingTicks: 6 });
  });

  it('绕道（野遭遇）后同一支游骑冷却期内不再弹窗，刻数递减', () => {
    const layer = makeLayer({
      nodes: [
        makeNode('a', { position: { x: 0, y: 0 } }),
        makeNode('b', { position: { x: 100, y: 0 } }),
        makeNode('c', { position: { x: 200, y: 0 } })
      ],
      edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')],
      paths: { 'a->c:e1': { ok: true, nodeIds: ['a', 'c'], edgeIds: ['e9'] } }
    });
    const { system, flow } = makeFixture({ layer });
    system.resolveTargetPoint = target => layer.getNode(target?.nodeId)?.position || null;
    registerFieldPair(system);

    flow.update(500);
    expect(flow.getPendingEncounter()).toMatchObject({ kind: 'field', defenderUnitId: 'army.enemy' });
    flow.decideEncounter({ unitId: 'army.player', choice: 'detour' });

    const state = system.getUnit('army.player');
    expect(state.encounterCooldown).toMatchObject({
      unitId: 'army.enemy', releaseRadius: 120, remainingTicks: 6
    });

    flow.update(500);
    expect(system.getUnit('army.player').order.pendingEncounter).toBeNull();
    expect(system.getUnit('army.player').encounterCooldown.remainingTicks).toBeLessThanOrEqual(5);
  });

  it('战败：按 casualties 扣减 roster.unitIds 并进 dead', () => {
    const layer = makeLayer({ nodes: [makeNode('a'), makeNode('b'), makeNode('c')], edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')] });
    const { system, flow } = makeFixture({ layer });
    registerArmy(system, { roster: { unitIds: ['u1', 'u2', 'u3', 'u4'] } });
    system.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'enemy',
      position: { x: 50, y: 0 }, roster: { count: 200 }
    });
    flow.update(500);
    flow.decideEncounter({ unitId: 'army.player', choice: 'fight' });

    const state = system.getUnit('army.player');
    expect(state.roster.unitIds.length).toBeLessThan(4);
    expect(state.roster.dead.length).toBeGreaterThan(0);
    expect(state.route).toBeNull();
    expect(state.order.target).toEqual({ nodeId: 'a' });
  });

  it('玩家不可见：按 autoPolicy 自动结算并标记 reason（野战）', () => {
    const layer = makeLayer({
      nodes: [
        makeNode('a', { position: { x: 0, y: 0 } }),
        makeNode('b', { position: { x: 100, y: 0 } }),
        makeNode('c', { position: { x: 200, y: 0 } })
      ],
      edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')]
    });
    const { system, flow } = makeFixture({ layer, currentSceneId: 'S02' });
    registerFieldPair(system);
    const events = eventsOf(system);
    flow.update(500);

    const resolved = events.find(entry => entry.event === 'unit.encounterResolved');
    expect(resolved?.payload.reason).toBe('autoPolicy');
    expect(system.getUnit('army.player').order.pendingEncounter).toBeNull();
  });

  it('超时：转撤退并标记 reason=timeout（野战 8 秒；攻城无超时走围城）', () => {
    const clock = { value: 1000 };
    const { system, flow } = makeFixture({
      layer: fieldLayer(),
      panel: { visible: true, open: () => {} },
      now: () => clock.value
    });
    registerFieldPair(system);
    flow.update(500);
    expect(flow.getPendingEncounter()).not.toBeNull();

    const events = eventsOf(system);
    clock.value = 9000;
    flow.update(0);

    const resolved = events.find(entry => entry.event === 'unit.encounterResolved');
    expect(resolved?.payload).toMatchObject({ choice: 'retreat', reason: 'timeout' });
    expect(system.getUnit('army.player').morale).toBe(60);
  });
});

describe('SceneArmyOrderFlow 关隘关税', () => {
  it('经过关隘按 cargoValue×tollRate 累计；跨日结入归属城池且不动其他字段', () => {
    const layer = makeLayer({
      nodes: [makeNode('a'), makeNode('p1', { kind: 'pass', ownerFactionId: 'enemy', level: 1, tollRate: 0.1 })],
      edges: [makeEdge('e1', 'a', 'p1')]
    });
    let day = 1;
    const locationStates = [{ id: 'city.x', kind: 'city', name: '广宗', factionId: 'enemy', resources: { food: 10, wood: 4 } }];
    const { system, flow, board } = makeFixture({ layer, locationStates, getDay: () => day });

    const mover = system.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban',
      position: { x: 0, y: 0 }, supply: { cargoValue: 200 }
    }).state;
    const pass = system.registerUnit({
      id: 'p1', kind: 'pass', factionId: 'enemy', position: { x: 100, y: 0 }
    }).state;

    const tariff = new PassTariffSystem({
      tariff: { rate: 0.05, defaultRate: 0.05, resource: 'food', defaultCargoValue: 100 },
      listPasses: () => system.listUnits(),
      getPass: id => system.getUnit(id),
      updatePassToll: (id, total) => {
        const target = system.getUnit(id);
        if (target) target.supply = { ...(target.supply || {}), toll: total };
      },
      resolveCityForPass: () => 'city.x',
      getDay: () => day
    });
    flow.passTariffSystem = tariff;

    flow.update(0);
    const collected = flow.handleEnterNode({ state: mover, nodeId: 'p1', node: layer.getNode('p1') });
    expect(collected).toMatchObject({ ok: true, exempt: false, tax: 20 });
    expect(pass.supply.toll).toBe(20);

    day = 2;
    flow.update(0);

    expect(tariff.serialize().lastSettledDay).toBe(2);
    expect(pass.supply.toll).toBe(0);
    const settled = board.get('locationStates');
    expect(settled[0]).toMatchObject({ id: 'city.x', name: '广宗' });
    expect(settled[0].resources).toEqual({ food: 30, wood: 4 });
  });

  it('同阵营过关免税；非关隘节点不计税', () => {
    const layer = makeLayer({
      nodes: [makeNode('a'), makeNode('p1', { kind: 'pass', ownerFactionId: 'yellow_turban', tollRate: 0.1 })],
      edges: [makeEdge('e1', 'a', 'p1')]
    });
    const { system, flow } = makeFixture({ layer });
    flow.passTariffSystem = new PassTariffSystem({ getPass: id => system.getUnit(id), updatePassToll: () => {} });
    const mover = system.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }, supply: { cargoValue: 200 }
    }).state;

    expect(flow.handleEnterNode({ state: mover, nodeId: 'p1', node: layer.getNode('p1') }))
      .toMatchObject({ ok: true, exempt: true, tax: 0 });
    expect(flow.handleEnterNode({ state: mover, nodeId: 'a', node: layer.getNode('a') })).toBeNull();
  });
});

describe('SceneArmyOrderFlow 围城（2026-12-03 攻城制）', () => {
  // level 决定基础守军数（level × garrisonPerLevel 缺省 1）：小城速破、大城耗满限期
  const cityLayer = (level = 5) => makeLayer({
    nodes: [makeNode('a'), makeNode('b', { kind: 'city', ownerFactionId: 'enemy', level, ref: { id: 'city.x' } }), makeNode('c')],
    edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')]
  });

  it('撞见敌城：开围城（不再四选）、行军暂停、发 army.siegeStarted', () => {
    let day = 1;
    const { system, flow } = makeFixture({ layer: cityLayer(), getDay: () => day });
    registerArmy(system);
    const events = eventsOf(system);

    flow.update(500);

    const state = system.getUnit('army.player');
    expect(state.siege).toMatchObject({ nodeId: 'b', kind: 'city', startDay: 1, durationDays: 30 });
    expect(state.order.pendingEncounter).toBeNull();
    expect(state.route).toBeNull();
    expect(events.some(entry => entry.event === 'army.siegeStarted')).toBe(true);
  });

  it('围城中不接受新指令（siegeInProgress）', () => {
    const { system, flow } = makeFixture({ layer: cityLayer() });
    registerArmy(system);
    flow.update(500);

    const issued = system.issueOrder({ unitId: 'army.player', order: 'move', target: { nodeId: 'c' } });
    expect(issued).toMatchObject({ ok: false, code: 'siegeInProgress' });
  });

  it('日切推进：每天一回合战报；守军耗尽 → 城破（captured + BattleResult + 城市换旗端口）', () => {
    let day = 1;
    const applied = [];
    const capturedCities = [];
    const { system, flow } = makeFixture({ layer: cityLayer(), getDay: () => day });
    flow.applyBattleResult = result => applied.push(result);
    flow.onCityCaptured = payload => { capturedCities.push(payload); return { ok: true }; };
    registerArmy(system, { roster: { count: 300 } });
    const events = eventsOf(system);
    flow.update(500);
    expect(system.getUnit('army.player').siege).not.toBeNull();

    // 推到守军耗尽或限期（30 日）为止
    const reports = [];
    for (day = 2; day <= 31; day += 1) {
      flow.update(0);
      const report = events.filter(entry => entry.event === 'army.siegeReport').pop();
      if (report) reports.push(report.payload);
      if (!system.getUnit('army.player').siege) break;
    }
    expect(reports.length).toBeGreaterThan(0);
    const ended = events.find(entry => entry.event === 'army.siegeEnded');
    expect(ended?.payload.winner).toBe('attacker');
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ winnerFactionId: 'yellow_turban', affectedCityId: 'city.x' });
    expect(events.some(entry => entry.event === 'city.captured')).toBe(true);
    expect(capturedCities).toEqual([expect.objectContaining({
      cityId: 'city.x', factionId: 'yellow_turban'
    })]);
    expect(system.getUnit('army.player').siege).toBeNull();
  });

  it('围城无回合限制（模块 17）：超过 30 日未破城仍持续围城，不因到期自动撤围', () => {
    let day = 1;
    const { system, flow } = makeFixture({ layer: cityLayer(400), getDay: () => day });
    registerArmy(system, { roster: { count: 2 } });
    const events = eventsOf(system);
    flow.update(500);

    for (day = 2; day <= 31; day += 1) {
      flow.update(0);
    }
    expect(events.some(entry => entry.event === 'army.siegeEnded' && entry.payload.reason === 'siegeTimeout')).toBe(false);
    const state = system.getUnit('army.player');
    expect(state.siege).not.toBeNull();
    expect(state.siege.phase).toBeTruthy();
  });

  it('亲自介入：intervened 暂停日切；finishSiegeIntervention 胜 → 城破，败 → 恢复', () => {
    let day = 1;
    const applied = [];
    const { system, flow } = makeFixture({ layer: cityLayer(), getDay: () => day });
    flow.applyBattleResult = result => applied.push(result);
    registerArmy(system);
    const events = eventsOf(system);
    flow.update(500);

    const intervention = flow.interveneSiege({ unitId: 'army.player' });
    expect(intervention.ok).toBe(true);
    expect(system.getUnit('army.player').siege.intervened).toBe(true);
    expect(events.some(entry => entry.event === 'army.siegeIntervened')).toBe(true);

    // 介入期间日切不结算
    day = 3;
    flow.update(0);
    expect(system.getUnit('army.player').siege).not.toBeNull();

    // 介入胜利 → 城破
    const finished = flow.finishSiegeIntervention({ unitId: 'army.player', victory: true, casualties: { attacker: 5, defender: 40 } });
    expect(finished).toMatchObject({ ok: true, resolved: true });
    expect(applied).toHaveLength(1);
    expect(system.getUnit('army.player').siege).toBeNull();
  });

  it('介入失败：恢复围城自动结算（intervened 清除）', () => {
    let day = 1;
    const { system, flow } = makeFixture({ layer: cityLayer(), getDay: () => day });
    registerArmy(system);
    flow.update(500);
    flow.interveneSiege({ unitId: 'army.player' });

    const result = flow.finishSiegeIntervention({ unitId: 'army.player', victory: false });
    expect(result).toMatchObject({ ok: true, resolved: false });
    expect(system.getUnit('army.player').siege.intervened).toBe(false);
  });
});

describe('SceneArmyOrderFlow 模块15：强攻与劫掠', () => {
  const assaultLayer = () => makeLayer({
    nodes: [
      makeNode('a'),
      makeNode('b', { kind: 'city', ownerFactionId: 'enemy', level: 1, ref: { id: 'city.x' } }),
      makeNode('c')
    ],
    edges: [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')]
  });

  it('攻城军令撞敌城：挂 assault 单回合 siege；宽限后自动结算并清订单', () => {
    let time = 1000;
    const { system, flow } = makeFixture({ layer: assaultLayer(), now: () => time });
    flow.applyBattleResult = vi.fn();
    flow.onCityCaptured = () => ({ ok: true });
    registerArmy(system, {
      order: { type: 'assault', state: 'executing', target: { nodeId: 'b' } },
      route: { nodeIds: ['a', 'b', 'c'], edgeIds: ['e1', 'e2'], index: 1, totalDistance: 200 },
      roster: { count: 300 }
    });
    const events = eventsOf(system);

    flow.update(500);
    const state = system.getUnit('army.player');
    expect(state.siege).toMatchObject({ mode: 'assault', formation: 'assault', durationDays: 1 });
    expect(state.order.pendingEncounter).toBeNull();
    expect(events.find(entry => entry.event === 'army.siegeStarted')?.payload)
      .toMatchObject({ mode: 'assault', formation: 'assault' });

    // 宽限内不结算（留给战役邀请/亲自介入弹窗）
    flow.update(500);
    expect(system.getUnit('army.player').siege).not.toBeNull();

    // 宽限后单回合强攻结算：清 siege、发 army.siegeEnded、清 assault 订单
    time += 2000;
    flow.update(500);
    expect(system.getUnit('army.player').siege).toBeNull();
    expect(events.some(entry => entry.event === 'army.siegeEnded' && entry.payload.mode === 'assault')).toBe(true);
    expect(system.getUnit('army.player').order).toBeNull();
  });

  it('劫掠军令抵达村镇：即时产出入账、声望扣减、冷却期内不重复产出', () => {
    let day = 1;
    const layer = makeLayer({
      nodes: [
        makeNode('a'),
        makeNode('v', {
          kind: 'village', ownerFactionId: 'han_government',
          loot: { food: 90, copper: 80, wood: 24, iron: 6 }
        })
      ],
      edges: [makeEdge('e1', 'a', 'v')]
    });
    const { system, flow, scene, board } = makeFixture({ layer, getDay: () => day });
    const ledgerGains = [];
    const itemGains = [];
    scene.playerEntity = {
      getComponent: type => (type === 'inventory' ? {
        addLedger: (itemId, quantity) => ledgerGains.push({ itemId, quantity }),
        addItem: (definition, quantity) => { itemGains.push({ id: definition.id, quantity }); return true; }
      } : null)
    };
    scene.reputationSystem = { adjust: vi.fn() };
    scene._showScreenTip = vi.fn();
    const raidOrder = () => ({
      order: { type: 'raid', state: 'executing', target: { nodeId: 'v' } },
      route: { nodeIds: ['a', 'v'], edgeIds: ['e1'], index: 1, totalDistance: 100 }
    });
    registerArmy(system, raidOrder());
    const events = eventsOf(system);

    flow.update(500);
    expect(events.some(entry => entry.event === 'army.raidResolved')).toBe(true);
    expect(ledgerGains).toEqual(expect.arrayContaining([
      { itemId: 'resource.food', quantity: 45 },
      { itemId: 'currency.copper', quantity: 40 }
    ]));
    expect(itemGains).toEqual(expect.arrayContaining([
      { id: 'resource.wood', quantity: 12 },
      { id: 'resource.iron', quantity: 3 }
    ]));
    expect(scene.reputationSystem.adjust).toHaveBeenCalledWith(expect.objectContaining({ delta: -5 }));
    expect(board.get('warState')?.villageRaids?.v).toEqual({ lastDay: 1, untilDay: 4 });
    expect(system.getUnit('army.player').order).toBeNull();

    // 冷却期内再次下令：不产出、不发第二次 raidResolved
    day = 2;
    const before = ledgerGains.length + itemGains.length;
    const state = system.getUnit('army.player');
    Object.assign(state, raidOrder());
    flow.update(500);
    expect(ledgerGains.length + itemGains.length).toBe(before);
    expect(events.filter(entry => entry.event === 'army.raidResolved')).toHaveLength(1);
  });
});

describe('SceneArmyOrderFlow 临时扎营虚拟节点接线', () => {
  it('扎营落成挂接虚拟营地并连最近节点，重复 tick 不重建，改令后移除', () => {
    const layer = makeLayer({
      nodes: [
        makeNode('a', { position: { x: 0, y: 0 } }),
        makeNode('b', { position: { x: 500, y: 0 } })
      ],
      edges: [makeEdge('e1', 'a', 'b')]
    });
    layer.upsertVirtualNode = vi.fn(spec => {
      layer.nodes.set(spec.id, {
        id: spec.id,
        kind: spec.kind,
        position: spec.position,
        ownerFactionId: spec.ownerFactionId,
        virtual: true
      });
      return { ok: true, id: spec.id, linkNodeId: 'b', edgeId: `edge.virtual.${spec.id}__b` };
    });
    layer.removeVirtualNode = vi.fn(id => layer.nodes.delete(String(id)));
    const startConstruction = vi.fn(() => ({ ok: true, phase: 'moving', count: 1 }));
    const { system, flow, scene } = makeFixture({ layer });
    scene.armyCommandFlow = {
      system: {
        applyStanceToArmy: vi.fn(),
        startConstruction
      }
    };
    registerArmy(system, {
      order: { type: 'camp', state: 'executing', target: { x: 480, y: 0 }, issuedAt: 1000 },
      route: null
    });

    flow.update(500);
    expect(startConstruction).toHaveBeenCalledWith('camp', { x: 480, y: 0 }, []);
    expect(layer.upsertVirtualNode).toHaveBeenCalledTimes(1);
    expect(layer.upsertVirtualNode).toHaveBeenCalledWith({
      id: 'camp.army.player',
      kind: 'camp',
      name: 'army.player临时营地',
      position: { x: 480, y: 0 },
      ownerFactionId: 'yellow_turban'
    });
    // 扎营军令本刻完成（order 已清空），虚拟营地仍保留
    expect(system.getUnit('army.player').order).toBeNull();
    expect(layer.nodes.has('camp.army.player')).toBe(true);

    // 后续 tick：已落成营地不重复 upsert
    flow.update(500);
    expect(layer.upsertVirtualNode).toHaveBeenCalledTimes(1);
    expect(layer.nodes.has('camp.army.player')).toBe(true);

    // 改令为移动（非扎营）→ 移除临时营地虚拟节点
    const moved = system.issueOrder({
      unitId: 'army.player',
      order: 'move',
      target: { x: 2000, y: 0 }
    });
    expect(moved.ok).toBe(true);
    flow.update(500);
    expect(layer.removeVirtualNode).toHaveBeenCalledWith('camp.army.player');
    expect(layer.nodes.has('camp.army.player')).toBe(false);
  });
});
