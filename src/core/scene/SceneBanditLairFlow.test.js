/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-26
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect, vi } from 'vitest';
import { BanditLairSystem } from '../../systems/BanditLairSystem.js';
import { SceneBanditLairFlow } from './SceneBanditLairFlow.js';

function makeLairSystem({ dayRef, definitions, config } = {}) {
  return new BanditLairSystem({
    definitions: definitions || [{
      id: 'bandit.lair.a',
      position: { x: 100, y: 100 },
      garrisonManpower: 60,
      raidManpower: 24,
      raidIntervalDays: 3,
      treasureCopper: 450,
      treasureFood: 80,
      leaderHeroId: 'hero.bandit.test'
    }],
    getDay: () => dayRef.day,
    config: {
      treasureCopper: 450,
      treasureFood: 80,
      ...(config || {})
    }
  });
}

function makeArmySystem(options = {}) {
  const units = new Map();
  const registered = [];
  const orders = [];
  const disbanded = [];
  return {
    units,
    registered,
    orders,
    disbanded,
    listUnits: () => [...units.values()],
    getUnit: id => units.get(id) || null,
    registerUnit: vi.fn(data => {
      registered.push(data);
      units.set(data.id, { ...data, order: null });
      return { ok: true };
    }),
    issueOrder: vi.fn(({ unitId, order, target, issuedDay }) => {
      orders.push({ unitId, order, target, issuedDay });
      const result = options.issueOrderResult || { ok: true };
      if (result.ok === true) {
        const unit = units.get(unitId);
        if (unit) unit.order = { type: order, state: 'executing' };
      }
      return result;
    }),
    disbandUnit: vi.fn(id => {
      disbanded.push(id);
      units.delete(id);
    })
  };
}

function makeScene(overrides = {}) {
  const scene = {
    published: [],
    syncCalls: 0,
    worldRouteLayer: {
      nodes: { 'bandit.lair.c': { position: { x: 7, y: 9 } } },
      getNode(id) { return this.nodes[id] || null; },
      findNearestNode: vi.fn(() => ({ nodeId: 'node.target' })),
      shortestPath: vi.fn(() => ({ ok: true })),
      invalidated: [],
      invalidate(reason) { this.invalidated.push(reason); }
    },
    syncWarLogisticsState() { scene.syncCalls += 1; },
    publishApplicationEvent(type, payload) { scene.published.push({ type, payload }); },
    ...overrides
  };
  return scene;
}

describe('SceneBanditLairFlow · 守军补员', () => {
  it('只注册活跃老巢；已有守军只刷新归属字段，缺位置时回退到路径节点', () => {
    const dayRef = { day: 10 };
    const system = makeLairSystem({
      dayRef,
      definitions: [
        {
          id: 'bandit.lair.a', position: { x: 1, y: 2 }, garrisonManpower: 65, morale: 55,
          leaderHeroId: 'hero.a'
        },
        { id: 'bandit.lair.b', position: { x: 3, y: 4 }, garrisonManpower: 30 },
        { id: 'bandit.lair.c', garrisonManpower: 999 }
      ]
    });
    system.clearLair({ lairId: 'bandit.lair.b', day: 10 });
    const armySystem = makeArmySystem();
    armySystem.units.set('bandit.lair.a', { id: 'bandit.lair.a', kind: 'army', factionId: 'old' });
    const scene = makeScene();
    const flow = new SceneBanditLairFlow(scene);

    flow.spawnGarrisons(system, armySystem, scene.worldRouteLayer);

    expect(armySystem.registered.map(entry => entry.id)).toEqual(['bandit.lair.c']);
    expect(armySystem.getUnit('bandit.lair.a')).toMatchObject({
      kind: 'banditLair', banditLairId: 'bandit.lair.a'
    });
    expect(armySystem.getUnit('bandit.lair.a').position).toBeUndefined();
    expect(armySystem.getUnit('bandit.lair.c')).toMatchObject({
      id: 'bandit.lair.c', kind: 'banditLair', manpower: 999, initialManpower: 999,
      morale: 70, position: { x: 7, y: 9 }, banditLairId: 'bandit.lair.c'
    });
    expect(armySystem.getUnit('bandit.lair.b')).toBeNull();
  });
});

describe('SceneBanditLairFlow · 日切劫掠', () => {
  it('首次调用只记游标；跨日后向最近玩家军团派出劫掠队并同步后勤', () => {
    const dayRef = { day: 10 };
    const system = makeLairSystem({ dayRef });
    const armySystem = makeArmySystem();
    armySystem.units.set('army.player', {
      id: 'army.player', kind: 'army', factionId: 'player', position: { x: 40, y: 100 }, order: null
    });
    const scene = makeScene({ banditLairSystem: system, armyOrderSystem: armySystem, playerArmyId: 'army.player' });
    const flow = new SceneBanditLairFlow(scene);

    flow.settleIfNeeded();
    expect(armySystem.registered).toHaveLength(0);
    flow.settleIfNeeded();
    expect(armySystem.registered).toHaveLength(0);

    dayRef.day = 13;
    flow.settleIfNeeded();

    expect(armySystem.registered).toHaveLength(1);
    const raidUnit = armySystem.registered[0];
    expect(raidUnit).toMatchObject({
      kind: 'army', factionId: system.config.factionId, manpower: 24,
      banditLairId: 'bandit.lair.a', banditRaid: true, raidTargetNodeId: 'node.target'
    });
    expect(armySystem.orders).toEqual([{
      unitId: raidUnit.id, order: 'attack', target: { nodeId: 'node.target' }, issuedDay: 13
    }]);
    expect(scene.syncCalls).toBe(1);
  });

  it('派兵指令失败时解散劫掠队并按溃散结算，不留下原地不动的队伍', () => {
    const dayRef = { day: 10 };
    const system = makeLairSystem({ dayRef });
    const armySystem = makeArmySystem({ issueOrderResult: { ok: false, code: 'noPath' } });
    armySystem.units.set('army.player', {
      id: 'army.player', kind: 'army', factionId: 'player', position: { x: 40, y: 100 }
    });
    const scene = makeScene({ banditLairSystem: system, armyOrderSystem: armySystem, playerArmyId: 'army.player' });
    const flow = new SceneBanditLairFlow(scene);
    flow.markDay(10);

    dayRef.day = 13;
    flow.settleIfNeeded();

    expect(armySystem.registered).toHaveLength(1);
    const raidId = armySystem.registered[0].id;
    expect(armySystem.disbanded).toContain(raidId);
    expect(armySystem.getUnit(raidId)).toBeNull();
    expect(system.getRaid(raidId)).toMatchObject({ status: 'escaped', resolvedDay: 13 });
  });

  it('跨日重建老巢：清旧守军、补新守军并刷新路径层', () => {
    const dayRef = { day: 10 };
    const system = makeLairSystem({ dayRef });
    system.clearLair({ lairId: 'bandit.lair.a', day: 10 });
    const armySystem = makeArmySystem();
    const scene = makeScene({ banditLairSystem: system, armyOrderSystem: armySystem });
    const flow = new SceneBanditLairFlow(scene);
    flow.markDay(10);

    dayRef.day = 17;
    flow.settleIfNeeded();

    expect(armySystem.disbanded).toContain('bandit.lair.a');
    expect(armySystem.registered.map(entry => entry.id)).toEqual(['bandit.lair.a']);
    expect(scene.worldRouteLayer.invalidated).toContain('banditLairRebuilt');
  });
});

describe('SceneBanditLairFlow · 劫掠目标选择', () => {
  it('排除盗匪/城池/溃败军团，玩家与运输军团按 0.8 权重取最近', () => {
    const system = makeLairSystem({ dayRef: { day: 10 } });
    const armySystem = makeArmySystem();
    armySystem.units.set('army.player', {
      id: 'army.player', kind: 'army', factionId: 'player', position: { x: 200, y: 100 }
    });
    armySystem.units.set('army.transport', {
      id: 'army.transport', kind: 'army', factionId: 'han', position: { x: 180, y: 100 },
      order: { type: 'transport', state: 'executing' }
    });
    armySystem.units.set('army.bandit', {
      id: 'army.bandit', kind: 'army', factionId: 'bandit', position: { x: 101, y: 100 }
    });
    armySystem.units.set('city.one', {
      id: 'city.one', kind: 'city', factionId: 'han', position: { x: 101, y: 100 }
    });
    armySystem.units.set('army.dead', {
      id: 'army.dead', kind: 'army', factionId: 'han', position: { x: 101, y: 100 }, manpower: 0
    });
    const scene = makeScene({ banditLairSystem: system, armyOrderSystem: armySystem, playerArmyId: 'army.player' });
    const flow = new SceneBanditLairFlow(scene);

    const target = flow.selectRaidTarget({ id: 'bandit.lair.a', position: { x: 100, y: 100 } });
    // 运输军团距离 80×0.8=64，玩家 100×0.8=80，取运输军团
    expect(target).toEqual({
      unitId: 'army.transport', nodeId: 'node.target', position: { x: 180, y: 100 }
    });

    scene.worldRouteLayer.shortestPath.mockReturnValue({ ok: false, code: 'noPath' });
    expect(flow.selectRaidTarget({ id: 'bandit.lair.a', position: { x: 100, y: 100 } })).toBeNull();
  });
});

describe('SceneBanditLairFlow · 劫掠结算', () => {
  it('劫掠成功按战报口径扣败方军粮，并池俘虏、解散劫掠队', () => {
    const system = makeLairSystem({ dayRef: { day: 10 } });
    system.createRaid({ lairId: 'bandit.lair.a', armyId: 'raid.s', day: 10 });
    const armySystem = makeArmySystem();
    armySystem.units.set('raid.s', { id: 'raid.s', factionId: 'bandit' });
    const consume = vi.fn(() => ({ ok: true }));
    const scene = makeScene({
      banditLairSystem: system,
      armyOrderSystem: armySystem,
      prisonerSystem: { mergePrisonPools: vi.fn(), rescuePool: vi.fn() },
      foodLedgerSystem: {
        getArmy: id => (id === 'loser' ? { id: 'loser', supply: { food: 200 } } : null),
        consume
      },
      commitArmyStateToFoodLedger: vi.fn(),
      syncFoodLedgerArmies: vi.fn()
    });
    const flow = new SceneBanditLairFlow(scene);

    const result = flow.onRaidResolved({
      raidId: 'raid.s', lairId: 'bandit.lair.a', loserArmyId: 'loser', outcome: 'victory', day: 10
    });

    // 200 × 12% = 24 且不超过配置上限
    expect(result).toMatchObject({ ok: true, stolenFood: 24 });
    expect(consume).toHaveBeenCalledWith({
      armyId: 'loser',
      entries: { 'resource.food': 24 },
      operationId: 'banditRaid:raid.s:10'
    });
    expect(scene.commitArmyStateToFoodLedger).toHaveBeenCalledWith('loser');
    expect(scene.syncFoodLedgerArmies).toHaveBeenCalledTimes(1);
    expect(scene.prisonerSystem.mergePrisonPools).toHaveBeenCalledWith({
      fromArmyId: 'raid.s', toArmyId: 'bandit.lair.a'
    });
    expect(armySystem.disbanded).toContain('raid.s');
    expect(scene.syncCalls).toBe(1);
  });

  it('劫掠队被击溃：营救俘虏，余部并回老巢并解散队伍', () => {
    const system = makeLairSystem({ dayRef: { day: 10 } });
    system.createRaid({ lairId: 'bandit.lair.a', armyId: 'raid.d', day: 10 });
    const armySystem = makeArmySystem();
    const scene = makeScene({
      banditLairSystem: system,
      armyOrderSystem: armySystem,
      prisonerSystem: {
        rescuePool: vi.fn(() => ({ ok: true, remaining: 2 })),
        mergePrisonPools: vi.fn()
      }
    });
    const flow = new SceneBanditLairFlow(scene);

    const result = flow.onRaidResolved({
      raidId: 'raid.d', lairId: 'bandit.lair.a', winnerArmyId: 'army.player', outcome: 'defeated', day: 10
    });

    expect(result.ok).toBe(true);
    expect(result.rescued).toMatchObject({ ok: true, remaining: 2 });
    expect(scene.prisonerSystem.mergePrisonPools).toHaveBeenCalledWith({
      fromArmyId: 'raid.d', toArmyId: 'bandit.lair.a'
    });
    expect(armySystem.disbanded).toContain('raid.d');
    expect(flow.onRaidResolved({})).toMatchObject({ ok: false, code: 'raidUnavailable' });
  });
});

describe('SceneBanditLairFlow · 剿灭奖励', () => {
  it('玩家剿灭：财宝入账、实物入包、未入包与缺定义项随事件上报', () => {
    const system = makeLairSystem({
      dayRef: { day: 10 },
      definitions: [{
        id: 'bandit.lair.a', position: { x: 100, y: 100 }, garrisonManpower: 60, raidManpower: 24,
        treasureCopper: 450, treasureFood: 80,
        treasureItems: [
          { itemId: 'equipment.armor', quantity: 1 },
          { itemId: 'equipment.bracer', quantity: 2 },
          { itemId: 'resource.grain', quantity: 3 },
          { itemId: 'item.unknown', quantity: 2 }
        ]
      }]
    });
    const armySystem = makeArmySystem();
    armySystem.units.set('bandit.lair.a', { id: 'bandit.lair.a', banditLairId: 'bandit.lair.a' });
    armySystem.units.set('raid.x', { id: 'raid.x', banditLairId: 'bandit.lair.a' });
    armySystem.units.set('army.other', { id: 'army.other', banditLairId: 'bandit.other' });
    const inventory = {
      ledger: [],
      added: [],
      addLedger(id, quantity) { this.ledger.push([id, quantity]); },
      addItem(definition, quantity) {
        this.added.push([definition.id, quantity]);
        return definition.id === 'equipment.bracer' ? quantity - 1 : quantity;
      }
    };
    const definitions = {
      'equipment.armor': { id: 'equipment.armor' },
      'equipment.bracer': { id: 'equipment.bracer' },
      'resource.grain': { id: 'resource.grain' }
    };
    const scene = makeScene({
      banditLairSystem: system,
      armyOrderSystem: armySystem,
      playerArmyId: 'army.player',
      playerEntity: { getComponent: name => (name === 'inventory' ? inventory : null) },
      gameLoader: { definitionRepository: { get: (kind, id) => definitions[id] || null } },
      prisonerSystem: { rescuePool: vi.fn(() => ({ ok: true, remaining: 0 })), mergePrisonPools: vi.fn() }
    });
    const flow = new SceneBanditLairFlow(scene);

    const result = flow.onLairCleared({ lairId: 'bandit.lair.a', armyId: 'army.player', day: 12 });

    expect(result.ok).toBe(true);
    expect(inventory.ledger).toEqual([
      ['currency.copper', 450],
      ['resource.food', 80],
      ['resource.grain', 3]
    ]);
    expect(inventory.added).toEqual([['equipment.armor', 1], ['equipment.bracer', 2]]);
    expect(armySystem.disbanded).toEqual(expect.arrayContaining(['bandit.lair.a', 'raid.x']));
    expect(armySystem.disbanded).not.toContain('army.other');
    expect(scene.worldRouteLayer.invalidated).toContain('banditLairCleared');
    expect(scene.published).toHaveLength(1);
    expect(scene.published[0].type).toBe('banditLair.reward');
    expect(scene.published[0].payload).toMatchObject({
      lairId: 'bandit.lair.a',
      armyId: 'army.player',
      deliveredToPlayer: true,
      unresolvedItems: [{ itemId: 'item.unknown', quantity: 2, code: 'definitionMissing' }],
      overflowItems: [{ itemId: 'equipment.bracer', quantity: 1 }]
    });
    expect(scene.published[0].payload.reward.grantedFood).toBe(80);

    const replay = flow.onLairCleared({ lairId: 'bandit.lair.a', armyId: 'army.player', day: 12 });
    expect(replay).toMatchObject({ ok: true, idempotent: true, reward: null });
    expect(inventory.ledger).toHaveLength(3);
    expect(scene.published).toHaveLength(1);
  });

  it('AI 军团剿灭：粮折入粮账；未知老巢跳过、缺 lairId 返回错误', () => {
    const system = makeLairSystem({ dayRef: { day: 10 } });
    const armySystem = makeArmySystem();
    const registerArmy = vi.fn();
    const scene = makeScene({
      banditLairSystem: system,
      armyOrderSystem: armySystem,
      playerArmyId: 'army.player',
      foodLedgerSystem: {
        getArmy: vi.fn(id => ({ id, supply: { food: 10 } })),
        registerArmy
      }
    });
    const flow = new SceneBanditLairFlow(scene);

    expect(flow.onLairCleared({ lairId: 'bandit.unknown', armyId: 'army.ai', day: 12 }))
      .toMatchObject({ ok: true, skipped: true, code: 'notBanditLair' });
    expect(flow.onLairCleared({})).toMatchObject({ ok: false, code: 'lairUnavailable' });

    flow.onLairCleared({ lairId: 'bandit.lair.a', armyId: 'army.ai', day: 12 });
    expect(registerArmy).toHaveBeenCalledTimes(1);
    expect(registerArmy.mock.calls[0][0]).toMatchObject({ id: 'army.ai', supply: { food: 90 } });
    expect(scene.published[0].payload.deliveredToPlayer).toBe(false);
  });
});

describe('SceneBanditLairFlow · 野外盗匪小队', () => {
  it('无实体工厂时返回明确 code；有工厂时按人数分档生成并激活 AI', () => {
    const noFactoryScene = makeScene();
    expect(new SceneBanditLairFlow(noFactoryScene).spawnSquad({}))
      .toEqual({ ok: true, spawned: 0, code: 'fieldSpawnUnavailable' });

    const created = [];
    const added = [];
    const activated = [];
    const scene = makeScene({
      entityFactory: { createEnemy: definition => { created.push(definition); return { id: definition.id }; } },
      entityStore: { addEnemy: entity => added.push(entity.id) },
      aiSystem: { activateAI: (entity, aiType) => activated.push([entity.id, aiType]) },
      gameLoader: {
        getRegistry: kind => (kind === 'enemies'
          ? { get: id => (id === 'enemy.s01_bandit' ? { id, templateId: id, aiType: 'aggressive' } : null) }
          : null)
      }
    });
    const flow = new SceneBanditLairFlow(scene);

    const result = flow.spawnSquad({ anchor: { x: 100, y: 200 }, count: 21, prefix: 'field.army' });
    expect(result).toEqual({ ok: true, spawned: 3 });
    expect(created).toHaveLength(3);
    expect(added).toHaveLength(3);
    expect(activated).toEqual([[created[0].id, 'aggressive'], [created[1].id, 'aggressive'], [created[2].id, 'aggressive']]);
    for (const definition of created) {
      expect(definition.id).toMatch(/^prisoner\.field\.army\.\d+\.\d+$/);
      expect(definition).toMatchObject({ contentId: 'enemy.s01_bandit', faction: 'bandit' });
    }
  });
});
