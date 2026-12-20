/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-20
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect, vi } from 'vitest';
import { GameSceneRuntime } from '../src/core/scene/GameSceneRuntime.js';
import { SceneEntityStore } from '../src/core/scene/SceneEntityStore.js';
import { GameSceneContext } from '../src/core/scene/GameSceneContext.js';
import { SceneGameplaySystemAssembler } from '../src/core/scene/SceneGameplaySystemAssembler.js';
import { InventoryTransactionService } from '../src/systems/InventoryTransactionService.js';
import { EffectResolver } from '../src/systems/effects/EffectResolver.js';
import { ParticleSystem } from '../src/rendering/ParticleSystem.js';
import { FloatingTextManager } from '../src/ui/FloatingText.js';

/**
 * 俘虏系统收尾回归：真实装配器端口与命令（resolvePrisonCity / sendToPrison /
 * heroRansom / AI 招降扣军饷 / 观战离开不写 fled 账 / 玩家武将失陷提示）。
 */

function createHeadlessInput() {
  const point = { x: 0, y: 0 };
  return {
    isKeyDown: () => false,
    wasPressed: () => false,
    wasReleased: () => false,
    isMouseButtonDown: () => false,
    isMouseClickHandled: () => false,
    consumeMouseClick: () => false,
    getMousePosition: () => point,
    isGamepadConnected: () => false,
    isGamepadCursorActive: () => false,
    isTouchDevice: false,
    getGamepadState: () => null
  };
}

function makeBlackboard(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    get: key => store.get(key),
    set: (key, value) => store.set(key, value)
  };
}

function makeRegistries(extraHeroes = []) {
  const heroes = new Map([
    ['hero.player1', {
      id: 'hero.player1', name: '张角', factionId: 'yellow_turban', level: 5,
      stats: { leadership: 60, command: 60, politics: 70 }
    }],
    ['hero.enemy', {
      id: 'hero.enemy', name: '敌将', factionId: 'han', level: 4,
      stats: { leadership: 50, command: 50, politics: 40 }
    }],
    ['hero.ai', {
      id: 'hero.ai', name: '汉将', factionId: 'han', level: 5,
      stats: { leadership: 100, command: 100, politics: 50 }
    }],
    ...extraHeroes
  ]);
  return {
    heroes: { get: id => heroes.get(id) || null },
    ranks: { get: () => null },
    skills: { get: () => null }
  };
}

function makePlayerInventory(copper = 0) {
  const inventory = {
    copper,
    getLedgerCount: id => (id === 'currency.copper' ? inventory.copper : 0),
    removeLedger: (id, amount) => {
      if (id !== 'currency.copper') return false;
      if (inventory.copper < amount) return false;
      inventory.copper -= amount;
      return true;
    }
  };
  return inventory;
}

function createAssemblerFixture({
  cities = [],
  worldLogic = null,
  extraHeroes = []
} = {}) {
  const registries = makeRegistries(extraHeroes);
  const events = [];
  const committed = [];
  const runtime = new GameSceneRuntime();
  const entities = new SceneEntityStore();
  const context = new GameSceneContext({ entities });
  const scene = {
    sceneRuntime: runtime,
    context,
    entityStore: entities,
    entities: entities.all,
    particleSystem: new ParticleSystem(),
    floatingTextManager: new FloatingTextManager(),
    camera: { width: 1280, height: 720, getViewBounds: () => ({ left: 0, top: 0, right: 1280, bottom: 720 }) },
    inputManager: createHeadlessInput(),
    inventoryTransactions: new InventoryTransactionService(),
    simulationClock: { now: () => 1000 },
    gameLoader: {
      blackboard: makeBlackboard({ storyState: { day: 10 } }),
      getRegistry: type => registries[type] || null,
      registries
    },
    currentSceneId: 'test.scene',
    logicalWidth: 1280,
    logicalHeight: 720,
    isMobileLayout: false,
    playerEntity: null,
    playerArmyId: 'army.player',
    airAimConfig: {},
    tips: [],
    _showScreenTip: (text, options = {}) => scene.tips.push({ text, ...options })
  };
  const sharedConfig = {
    effectResolver: new EffectResolver(),
    proficiency: { config: { types: { gathering: { thresholds: [0, 10, 30] } } } },
    construction: {
      definitions: [{ id: 'test.wall', name: '测试墙', costs: [{ itemId: 'wood', quantity: 1 }] }]
    },
    supply: { readCities: () => cities, commitCities: () => true, getDay: () => 10 },
    convoy: {},
    companion: {},
    downedDrop: {},
    armyOrder: { worldLogic, now: () => 1000, getDay: () => 10 },
    logistics: {},
    cityAdmin: {
      readCities: () => cities,
      commitCities: list => { committed.push(list); return true; }
    },
    battleSettlement: { onEvent: (event, payload) => events.push({ event, payload }) },
    battleEntry: {},
    prisoners: { playerFactionId: 'yellow_turban' }
  };
  const assembler = new SceneGameplaySystemAssembler(scene);
  runtime.applyRegistrationPlan(assembler.initialize({}));
  runtime.applyRegistrationPlan(assembler.configureSharedSystems(sharedConfig));
  return { runtime, entities, scene, assembler, events, committed, registries };
}

describe('SceneGameplaySystemAssembler 俘虏端口（真实装配）', () => {
  it('resolvePrisonCity：有路网按最短路径 cost 选城，不可达城市不参与混比', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [
        { id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } },
        { id: 'n.b', kind: 'city', position: { x: 500, y: 0 }, ref: { id: 'city.b' } },
        { id: 'n.c', kind: 'city', position: { x: 10, y: 0 }, ref: { id: 'city.c' } }
      ],
      edges: [{ id: 'e.ab', from: 'n.a', to: 'n.b', mode: 'road', cost: 2 }]
    };
    const cities = [
      { id: 'city.b', factionId: 'yellow_turban', position: { x: 500, y: 0 }, resources: { coin: 1000 } },
      { id: 'city.c', factionId: 'yellow_turban', position: { x: 10, y: 0 }, resources: { coin: 1000 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban',
      position: { x: 0, y: 0 }, roster: { count: 10 }, manpower: 10
    });
    const resolved = scene.prisonerSystem.resolvePrisonCity({ armyId: 'army.player' });
    // city.b 路网 cost=2；city.c 与起点不连通（直线距离 10 更近），不得把 cost 与直线像素混比。
    expect(resolved).toMatchObject({ cityId: 'city.b', factionId: 'yellow_turban', distance: 2 });
  });

  it('resolvePrisonCity：全部城市路网不可达时退回直线距离', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [
        { id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } },
        { id: 'n.c1', kind: 'city', position: { x: 300, y: 0 }, ref: { id: 'city.c1' } },
        { id: 'n.c2', kind: 'city', position: { x: 80, y: 0 }, ref: { id: 'city.c2' } }
      ],
      edges: []
    };
    const cities = [
      { id: 'city.c1', factionId: 'yellow_turban', resources: { coin: 1000 } },
      { id: 'city.c2', factionId: 'yellow_turban', resources: { coin: 1000 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }
    });
    expect(scene.prisonerSystem.resolvePrisonCity({ armyId: 'army.player' }))
      .toMatchObject({ cityId: 'city.c2', distance: 80 });
  });

  it('resolvePrisonCity：无路网且无坐标时按 listCities 顺序取首城并返回 distance=null', () => {
    const cities = [
      { id: 'city.first', factionId: 'yellow_turban', resources: { coin: 100 } },
      { id: 'city.second', factionId: 'yellow_turban', resources: { coin: 100 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic: null });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }
    });
    expect(scene.prisonerSystem.resolvePrisonCity({ armyId: 'army.player' }))
      .toMatchObject({ cityId: 'city.first', factionId: 'yellow_turban', distance: null });
    expect(scene.prisonerSystem.resolvePrisonCity({ armyId: 'army.missing' })).toBeNull();
  });

  it('prisoner.sendToPrison：分批只移送普通俘虏；整批/仅武将时带 heroIds', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [{ id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } }],
      edges: []
    };
    const cities = [
      { id: 'city.a', factionId: 'yellow_turban', position: { x: 0, y: 0 }, resources: { coin: 1000 } }
    ];
    const { runtime, scene } = createAssemblerFixture({ cities, worldLogic });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban',
      position: { x: 0, y: 0 }, roster: { count: 200 }, manpower: 200
    });
    scene.foodLedgerSystem.registerArmy({
      id: 'army.player', factionId: 'yellow_turban',
      roster: { soldier: 200 }, manpower: 200, initialManpower: 200, morale: 80, supply: { food: 1000 }
    });
    const prisoners = scene.prisonerSystem;
    prisoners.admit({ armyId: 'army.player', battleId: 'b1', count: 5, day: 10 });
    prisoners.captureHero({
      heroId: 'hero.enemy', captorArmyId: 'army.player',
      captorFactionId: 'yellow_turban', originFactionId: 'han', day: 10
    });
    const handlers = runtime.authorityPort._handlers;
    const send = payload => handlers.get('prisoner.sendToPrison').execute({ payload });

    const partial = send({ armyId: 'army.player', count: 2, cityId: 'city.a', day: 10 });
    expect(partial.ok).toBe(true);
    expect(partial.escort).toMatchObject({ count: 2, heroIds: [] });
    expect(prisoners.getPrisoners('army.player')).toBe(3);
    expect(prisoners.listHeroPrisoners('army.player')).toEqual(['hero.enemy']);

    const rest = send({ armyId: 'army.player', count: 3, cityId: 'city.a', day: 10 });
    expect(rest.ok).toBe(true);
    expect(rest.escort).toMatchObject({ count: 3, heroIds: ['hero.enemy'] });
    expect(prisoners.getPrisoners('army.player')).toBe(0);
    expect(prisoners.listHeroPrisoners('army.player')).toEqual([]);

    // 只有武将（普通俘虏=0）的池也能整批押送
    prisoners.captureHero({
      heroId: 'hero.player1', captorArmyId: 'army.player',
      captorFactionId: 'yellow_turban', originFactionId: 'han', day: 10
    });
    const heroOnly = send({ armyId: 'army.player', cityId: 'city.a', day: 10 });
    expect(heroOnly.ok).toBe(true);
    expect(heroOnly.escort).toMatchObject({ count: 0, heroIds: ['hero.player1'] });
    expect(prisoners.listHeroPrisoners('army.player')).toEqual([]);
  });

  it('resolveVisitedPrisonCity：城市场景按 sceneId 绑定判定，不受局部/世界坐标差异影响；敌城拒绝管理（Q5）', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [
        {
          id: 'city.s10', kind: 'city', sceneId: 'S10',
          position: { x: 16830, y: 6290 }, ref: { id: 'city.s10_camp' },
          ownerFactionId: 'yellow_turban'
        },
        {
          id: 'city.s03', kind: 'city', sceneId: 'S03',
          position: { x: 15740, y: 8720 }, ref: { id: 'city.s03_yingchuan' },
          ownerFactionId: 'han_government'
        }
      ],
      edges: []
    };
    const cities = [
      { id: 'city.s10_camp', factionId: 'yellow_turban', resources: { coin: 100 } },
      { id: 'city.s03_yingchuan', factionId: 'han_government', resources: { coin: 100 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic });
    // 玩家在 S10 局部坐标 (205,352)，与世界节点 (16830,6290) 相差极远。
    scene.currentSceneId = 'S10';
    scene.playerEntity = {
      getComponent: name => (name === 'transform' ? { position: { x: 205, y: 352 } } : null)
    };
    expect(scene.resolveVisitedPrisonCity()).toMatchObject({
      ok: true, cityId: 'city.s10_camp', source: 'sceneBinding'
    });

    scene.currentSceneId = 'S03';
    expect(scene.resolveVisitedPrisonCity()).toMatchObject({
      ok: false, code: 'prisonCityNotOwned', cityId: 'city.s03_yingchuan'
    });
    // 攻城胜利后城市易主：同一玩家同一场景即可管理。
    scene.cityAdministrationService.setCity({
      ...scene.cityAdministrationService.getCity('city.s03_yingchuan'),
      factionId: 'yellow_turban'
    });
    expect(scene.resolveVisitedPrisonCity()).toMatchObject({
      ok: true, cityId: 'city.s03_yingchuan', source: 'sceneBinding'
    });
  });

  it('攻城换旗端口：onCityCaptured 同步城市行政 factionId，监狱归属与抵达校验一致', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [
        { id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } }
      ],
      edges: []
    };
    const cities = [
      { id: 'city.a', factionId: 'han_government', resources: { coin: 100 } }
    ];
    const { scene, committed } = createAssemblerFixture({ cities, worldLogic });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }
    });
    scene.prisonerSystem._cityPrison('city.a', { create: true }).ownerFactionId = 'han_government';

    const result = scene.armyOrderFlow.onCityCaptured({
      cityId: 'city.a', factionId: 'yellow_turban'
    });
    expect(result).toMatchObject({ ok: true, cityId: 'city.a', factionId: 'yellow_turban' });
    expect(scene.cityAdministrationService.getCity('city.a').factionId).toBe('yellow_turban');
    expect(committed.length).toBeGreaterThan(0);
    // 重复调用幂等：不再提交
    const commits = committed.length;
    expect(scene.armyOrderFlow.onCityCaptured({ cityId: 'city.a', factionId: 'yellow_turban' }))
      .toMatchObject({ ok: true, unchanged: true });
    expect(committed.length).toBe(commits);
  });

  it('resolvePrisonRecruitArmy：只选当前城主势力的非押送军团，旧主军团 id 不被复用', () => {
    const { scene } = createAssemblerFixture({ cities: [] });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }
    });
    scene.armyOrderSystem.registerUnit({
      id: 'army.han.escort', kind: 'army', factionId: 'han_government',
      prisonerEscort: true, position: { x: 10, y: 0 }
    });
    scene.armyOrderSystem.registerUnit({
      id: 'army.han.field', kind: 'army', factionId: 'han_government', position: { x: 20, y: 0 }
    });
    const resolve = scene.prisonerSystem.resolvePrisonRecruitArmy;
    expect(resolve({ cityId: 'city.a', factionId: 'han_government', preferredArmyId: 'army.player' }))
      .toEqual({ armyId: 'army.han.field' });
    expect(resolve({ cityId: 'city.a', factionId: 'yellow_turban', preferredArmyId: 'army.player' }))
      .toEqual({ armyId: 'army.player' });
    expect(resolve({ cityId: 'city.a', factionId: 'wu', preferredArmyId: null })).toBeNull();
  });

  it('refundRansom：AI 退款优先回到实际扣款城市；收款方扣回余额不足明确失败', () => {
    const cities = [
      { id: 'city.han.a', factionId: 'han', resources: { coin: 100 } },
      { id: 'city.han.b', factionId: 'han', resources: { coin: 100 } }
    ];
    const { scene } = createAssemblerFixture({ cities });
    const refund = scene.prisonerSystem.refundRansom;
    expect(refund({
      direction: 'refundPayer', payerFactionId: 'han', amount: 40, cityId: 'city.han.b'
    })).toMatchObject({ ok: true, cityId: 'city.han.b' });
    expect(scene.cityAdministrationService.getCity('city.han.a').resources.coin).toBe(100);
    expect(scene.cityAdministrationService.getCity('city.han.b').resources.coin).toBe(140);

    // 从收款方扣回超过其余额：不得钳成 0 伪装成功。
    expect(refund({
      direction: 'clawbackPayee', payeeFactionId: 'han', amount: 9999, cityId: 'city.han.a'
    })).toMatchObject({ ok: false, code: 'ransomClawbackInsufficientCoin' });
    expect(scene.cityAdministrationService.getCity('city.han.a').resources.coin).toBe(100);
  });

  it('resolveVisitedPrisonCity：无世界节点的城池可用 cityStates.sceneId 绑定（S11/S12 型）', () => {
    const cities = [
      { id: 'city.s11_guangzong', sceneId: 'S11', factionId: 'yellow_turban', resources: { coin: 1 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic: null });
    scene.currentSceneId = 'S11';
    expect(scene.resolveVisitedPrisonCity()).toMatchObject({
      ok: true, cityId: 'city.s11_guangzong', source: 'cityStateSceneBinding'
    });
    // 指定其他城市不能借当前场景蒙混
    expect(scene.resolveVisitedPrisonCity({ cityId: 'city.s12_xiaquyang' }))
      .toMatchObject({ ok: false });
  });

  it('玩家俘虏命令：拒绝敌方军团、押送队与未知 armyId', async () => {
    const { scene } = createAssemblerFixture({ cities: [] });
    scene.armyOrderSystem.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'han_government', position: { x: 0, y: 0 }
    });
    scene.armyOrderSystem.registerUnit({
      id: 'army.escort', kind: 'army', factionId: 'yellow_turban',
      prisonerEscort: true, position: { x: 0, y: 0 }
    });
    const action = (type, payload) => scene.executePrisonerAction(type, payload);
    expect(await action('prisoner.sendToPrison', { armyId: 'army.enemy' }))
      .toMatchObject({ ok: false, code: 'armyNotOwned' });
    expect(await action('prisoner.sendToPrison', { armyId: 'army.escort' }))
      .toMatchObject({ ok: false, code: 'armyIsEscort' });
    expect(await action('prisoner.heroRecruit', { armyId: 'army.ghost' }))
      .toMatchObject({ ok: false, code: 'unknownArmy' });
    // 我方被俘武将赎回是 UI 直连命令，必须与场景命令共用同一处理器。
    expect(await action('prisoner.heroRansom', { heroId: 'hero.none' }))
      .toMatchObject({ ok: false, code: 'heroNotPrisoner' });
  });

  it('syncCityFaction：行政换旗与监狱移交同一入口，重复调用幂等', () => {
    const cities = [
      { id: 'city.a', factionId: 'han_government', resources: { coin: 100 } }
    ];
    const { scene, committed } = createAssemblerFixture({ cities });
    const prison = scene.prisonerSystem._cityPrison('city.a', { create: true });
    prison.ownerFactionId = 'han_government';
    prison.recruitArmyId = 'army.han';
    prison.count = 3;

    const result = scene.syncCityFaction({ cityId: 'city.a', factionId: 'yellow_turban' });
    expect(result).toMatchObject({ ok: true, cityId: 'city.a', unchanged: false });
    expect(scene.cityAdministrationService.getCity('city.a').factionId).toBe('yellow_turban');
    expect(prison.ownerFactionId).toBe('yellow_turban');
    expect(prison.recruitArmyId).toBeNull();
    expect(committed.length).toBeGreaterThan(0);

    const commits = committed.length;
    const again = scene.syncCityFaction({ cityId: 'city.a', factionId: 'yellow_turban' });
    expect(again).toMatchObject({ ok: true, unchanged: true });
    expect(committed.length).toBe(commits);
  });

  it('city.capture：保留占领惩罚与资源转移，同时经统一口移交监狱归属', () => {
    const cities = [
      {
        id: 'city.a', factionId: 'han_government', morale: 60, damageRatio: 0.1,
        resources: { coin: 100, food: 50 }
      },
      { id: 'city.winner', factionId: 'yellow_turban', resources: { coin: 0, food: 0 } }
    ];
    const { runtime, scene } = createAssemblerFixture({ cities });
    const prison = scene.prisonerSystem._cityPrison('city.a', { create: true });
    prison.ownerFactionId = 'han_government';
    prison.recruitArmyId = 'army.han';
    prison.count = 3;
    const handler = runtime.authorityPort._handlers.get('city.capture');
    expect(handler).toBeTruthy();

    const result = handler.execute({
      payload: {
        cityId: 'city.a', factionId: 'yellow_turban', winnerCityId: 'city.winner'
      }
    });

    expect(result).toMatchObject({
      ok: true, cityId: 'city.a', fromFactionId: 'han_government',
      toFactionId: 'yellow_turban'
    });
    expect(result.prisonTransferred.length).toBeGreaterThan(0);
    expect(result.transferred).toMatchObject({ food: 25 });
    const captured = scene.cityAdministrationService.getCity('city.a');
    expect(captured.factionId).toBe('yellow_turban');
    expect(captured.morale).toBeLessThan(60);
    expect(captured.damageRatio).toBeGreaterThan(0.1);
    expect(prison.ownerFactionId).toBe('yellow_turban');
    expect(prison.recruitArmyId).toBeNull();
  });

  it('enlistHero：战略场景无工厂不阻断招降；真正的登场失败返回错误且不标记成功', () => {
    const { scene } = createAssemblerFixture({ cities: [] });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }
    });
    const enlist = payload => scene.prisonerSystem.enlistHero(payload);

    scene.spawnRecruitedHero = () => ({ ok: false, code: 'heroSpawnUnavailable' });
    expect(enlist({ heroId: 'hero.enemy', factionId: 'yellow_turban', armyId: 'army.player' }))
      .toMatchObject({ ok: true, spawnCode: 'heroSpawnUnavailable', warning: 'sceneSpawnSkipped' });

    scene.spawnRecruitedHero = () => ({ ok: false, code: 'heroSpawnFailed' });
    expect(enlist({ heroId: 'hero.enemy', factionId: 'yellow_turban', armyId: 'army.player' }))
      .toMatchObject({ ok: false, code: 'heroEnlistSpawnFailed', spawnCode: 'heroSpawnFailed' });

    scene.spawnRecruitedHero = () => { throw new Error('mockSpawnThrow'); };
    expect(enlist({ heroId: 'hero.enemy', factionId: 'yellow_turban', armyId: 'army.player' }))
      .toMatchObject({ ok: false, code: 'heroEnlistSpawnThrew' });
  });

  it('prisoner.sendToPrison：显式目标为敌城时拒绝；节点 id 自动归一为城市服务 id', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [
        { id: 'node.cityA', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } },
        { id: 'node.cityEnemy', kind: 'city', position: { x: 100, y: 0 }, ref: { id: 'city.enemy' } }
      ],
      edges: [
        { id: 'e1', from: 'node.cityA', to: 'node.cityEnemy', mode: 'road', cost: 1 }
      ]
    };
    const cities = [
      { id: 'city.a', factionId: 'yellow_turban', resources: { coin: 100 } },
      { id: 'city.enemy', factionId: 'han_government', resources: { coin: 100 } }
    ];
    const { runtime, scene } = createAssemblerFixture({ cities, worldLogic });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban',
      position: { x: 0, y: 0 }, roster: { count: 10 }, manpower: 10
    });
    scene.foodLedgerSystem.registerArmy({
      id: 'army.player', factionId: 'yellow_turban',
      roster: { soldier: 10 }, manpower: 10, initialManpower: 10,
      morale: 80, supply: { food: 1000 }
    });
    scene.prisonerSystem.admit({ armyId: 'army.player', battleId: 'b.city', count: 2, day: 10 });
    const send = payload => runtime.authorityPort._handlers.get('prisoner.sendToPrison')
      .execute({ payload: { armyId: 'army.player', day: 10, ...payload } });

    const refused = send({ cityId: 'node.cityEnemy' });
    expect(refused).toMatchObject({ ok: false, code: 'prisonCityNotOwned', cityId: 'city.enemy' });
    expect(scene.prisonerSystem.getPrisoners('army.player')).toBe(2);

    // 传世界节点 id（node.cityA）时归一到城市服务 id（city.a），押送队目的地与城市池同键。
    const escort = send({ cityId: 'node.cityA' });
    expect(escort.ok).toBe(true);
    expect(escort.escort.destinationCityId).toBe('city.a');
  });

  it('prisoner.sendToPrison：目标城市解析不到路网节点时禁止创建押送队（D18）', () => {
    const cities = [
      { id: 'city.orphan', factionId: 'yellow_turban', resources: { coin: 100 } }
    ];
    const { runtime, scene } = createAssemblerFixture({ cities, worldLogic: null });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban',
      position: { x: 0, y: 0 }, roster: { count: 200 }, manpower: 200
    });
    scene.foodLedgerSystem.registerArmy({
      id: 'army.player', factionId: 'yellow_turban',
      roster: { soldier: 200 }, manpower: 200, initialManpower: 200, morale: 80, supply: { food: 1000 }
    });
    scene.prisonerSystem.admit({ armyId: 'army.player', battleId: 'b.route', count: 4, day: 10 });
    const handlers = runtime.authorityPort._handlers;
    const refused = handlers.get('prisoner.sendToPrison')
      .execute({ payload: { armyId: 'army.player', cityId: 'city.orphan', day: 10 } });
    expect(refused).toMatchObject({ ok: false, code: 'routeNodeRequired', cityId: 'city.orphan' });
    expect(scene.prisonerSystem.getPrisoners('army.player')).toBe(4);
    expect(scene.prisonerSystem.listEscorts?.() || []).toHaveLength(0);
  });

  it('prisoner.heroRansom：玩家赎回己方被俘武将扣铜钱；铜钱不足则保留在押', () => {
    const cities = [
      { id: 'city.a', factionId: 'yellow_turban', position: { x: 0, y: 0 }, resources: { coin: 1000 } }
    ];
    const { runtime, scene } = createAssemblerFixture({
      cities,
      extraHeroes: [
        ['hero.poor', {
          id: 'hero.poor', name: '穷将', factionId: 'yellow_turban', level: 1,
          stats: { leadership: 10, command: 10, politics: 10 }
        }]
      ]
    });
    const inventory = makePlayerInventory(10000);
    scene.playerEntity = { getComponent: name => (name === 'inventory' ? inventory : null) };
    const prisoners = scene.prisonerSystem;
    prisoners.captureHero({
      heroId: 'hero.player1', captorArmyId: 'army.enemy',
      captorFactionId: 'han', originFactionId: 'yellow_turban', day: 10
    });
    const quote = prisoners.getHeroRansom('hero.player1');
    const handlers = runtime.authorityPort._handlers;
    const ransom = payload => handlers.get('prisoner.heroRansom').execute({ payload });

    const paid = ransom({ heroId: 'hero.player1' });
    expect(paid.ok).toBe(true);
    expect(paid.status).toBe('ransomed');
    expect(inventory.copper).toBe(10000 - quote.amount);
    expect(prisoners.getHeroState('hero.player1')).toMatchObject({
      status: 'ransomed', factionId: 'yellow_turban'
    });

    inventory.copper = 0;
    prisoners.captureHero({
      heroId: 'hero.poor', captorArmyId: 'army.enemy',
      captorFactionId: 'han', originFactionId: 'yellow_turban', day: 11
    });
    const failed = ransom({ heroId: 'hero.poor' });
    expect(failed).toMatchObject({ ok: false, code: 'insufficientCopper' });
    expect(inventory.copper).toBe(0);
    expect(prisoners.getHeroState('hero.poor').status).toBe('captured');
  });

  it('AI 招降成本：预检/提交同时扣随身粮与势力城市铜钱，任一不足不扣粮不补兵', () => {
    const cities = [
      { id: 'city.han', factionId: 'han', position: { x: 0, y: 0 }, resources: { coin: 10000 } }
    ];
    const { scene, committed } = createAssemblerFixture({ cities });
    const prisoners = scene.prisonerSystem;
    scene.armyOrderSystem.registerUnit({
      id: 'army.ai', kind: 'army', factionId: 'han', commanderHeroId: 'hero.ai',
      position: { x: 0, y: 0 }, roster: { count: 100 }, manpower: 100
    });
    scene.foodLedgerSystem.registerArmy({
      id: 'army.ai', factionId: 'han', commanderHeroId: 'hero.ai',
      roster: { soldier: 100 }, manpower: 100, initialManpower: 100,
      morale: 80, supply: { food: 5000 }
    });

    expect(prisoners.checkRecruitCost({ armyId: 'army.ai', food: 30, coin: 300 })).toEqual({ ok: true });
    const committedBefore = committed.length;
    expect(prisoners.consumeRecruitCost({ armyId: 'army.ai', food: 30, coin: 300 }))
      .toMatchObject({ ok: true, ai: true, cityId: 'city.han' });
    expect(scene.foodLedgerSystem.getArmy('army.ai').supply.food).toBe(4970);
    expect(scene.cityAdministrationService.getCity('city.han').resources.coin).toBe(9700);
    expect(committed.length).toBeGreaterThan(committedBefore);

    // 铜钱不足：预检失败，提交也不扣粮/不改城市
    scene.cityAdministrationService.setCity({
      ...scene.cityAdministrationService.getCity('city.han'),
      resources: { coin: 100 }
    });
    expect(prisoners.checkRecruitCost({ armyId: 'army.ai', food: 30, coin: 300 }))
      .toMatchObject({ ok: false, code: 'aiInsufficientCoin' });
    expect(prisoners.consumeRecruitCost({ armyId: 'army.ai', food: 30, coin: 300 }))
      .toMatchObject({ ok: false, code: 'aiInsufficientCoin' });
    expect(scene.foodLedgerSystem.getArmy('army.ai').supply.food).toBe(4970);
    expect(Number(scene.cityAdministrationService.getCity('city.han').resources.coin) || 0).toBe(100);

    // 走完整招降：预检发现军饷不足时在 reinforceArmy 之前中止
    scene.cityAdministrationService.setCity({
      ...scene.cityAdministrationService.getCity('city.han'),
      resources: { coin: 0 }
    });
    prisoners.admit({ armyId: 'army.ai', battleId: 'b.ai', count: 20, day: 10 });
    const result = prisoners.recruitOvernight({ armyId: 'army.ai', day: 11, force: true });
    expect(result).toMatchObject({ ok: false, code: 'aiInsufficientCoin' });
    expect(scene.foodLedgerSystem.getArmy('army.ai').manpower).toBe(100);
    expect(prisoners.getPrisoners('army.ai')).toBe(20);
  });

  it('battle.entry.leave：观战身份离开不写 fled 账；接管身份正常结算一次', () => {
    const { runtime, scene, events } = createAssemblerFixture({ cities: [] });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban',
      position: { x: 0, y: 0 }, roster: { count: 100 }, manpower: 100, morale: 80,
      supply: { food: 100 }
    });
    const handlers = runtime.authorityPort._handlers;
    const join = payload => handlers.get('battle.entry.join').execute({ payload });
    const leave = payload => handlers.get('battle.entry.leave').execute({ payload });

    expect(join({ battleId: 'b.obs', identity: 'observe' }).ok).toBe(true);
    const observeLeft = leave({ battleId: 'b.obs', reason: 'commanderFled' });
    expect(observeLeft.ok).toBe(true);
    expect(observeLeft.settlement).toMatchObject({
      ok: true, skipped: true, code: 'observerNoSettlement'
    });
    expect(events.some(entry => entry.event === 'army.commanderFled')).toBe(false);
    expect(scene.armyOrderSystem.getUnit('army.player').morale).toBe(80);

    expect(join({
      battleId: 'b.take', identity: 'takeover', armyId: 'army.player', mode: 'remote'
    }).ok).toBe(true);
    const takeoverLeft = leave({ battleId: 'b.take', reason: 'commanderFled' });
    expect(takeoverLeft.ok).toBe(true);
    expect(takeoverLeft.settlement?.ok).toBe(true);
    expect(takeoverLeft.settlement?.skipped).not.toBe(true);
    expect(events.filter(entry => entry.event === 'army.commanderFled')).toHaveLength(1);

    // D21：支援身份会话未记录 armyId → 跳过结算，玩家主军不受影响
    expect(join({
      battleId: 'b.sup.noarmy', identity: 'support', playerOnsite: true, arrived: true
    }).ok).toBe(true);
    const supportUnknown = leave({ battleId: 'b.sup.noarmy', reason: 'commanderFled' });
    expect(supportUnknown.ok).toBe(true);
    expect(supportUnknown.settlement).toMatchObject({
      ok: true, skipped: true, code: 'supportArmyUnknown'
    });
    expect(scene.armyOrderSystem.getUnit('army.player').morale).toBeGreaterThan(0);
    expect(events.filter(entry => entry.event === 'army.commanderFled')).toHaveLength(1);

    // D21：支援身份会话记录了支援军团 → 只结算该军团本身
    scene.armyOrderSystem.registerUnit({
      id: 'army.player.escort', kind: 'army', factionId: 'yellow_turban',
      position: { x: 10, y: 0 }, roster: { count: 10 }, manpower: 10, morale: 90,
      supply: { food: 50 }
    });
    expect(join({
      battleId: 'b.sup.escort', identity: 'support', armyId: 'army.player.escort',
      playerOnsite: true, arrived: true
    }).ok).toBe(true);
    const playerMoraleBefore = scene.armyOrderSystem.getUnit('army.player').morale;
    const supportEscort = leave({ battleId: 'b.sup.escort', reason: 'commanderFled' });
    expect(supportEscort.settlement?.ok).toBe(true);
    expect(supportEscort.settlement?.armyId).toBe('army.player.escort');
    expect(scene.armyOrderSystem.getUnit('army.player.escort').morale).toBeLessThan(90);
    expect(scene.armyOrderSystem.getUnit('army.player').morale).toBe(playerMoraleBefore);
    expect(events.filter(entry => entry.event === 'army.commanderFled')).toHaveLength(2);
  });

  it('玩家武将失陷提示：己方武将 captured 弹「武将失陷」，敌方武将被俘不弹玩家提示', () => {
    const { scene } = createAssemblerFixture({ cities: [] });
    scene.prisonerSystem.onHeroStateChanged({
      heroId: 'hero.player1', status: 'captured', originFactionId: 'yellow_turban'
    });
    expect(scene.tips).toHaveLength(1);
    expect(scene.tips[0].title).toBe('武将失陷');
    expect(scene.tips[0].text).toContain('张角');
    expect(scene.tips[0].text).toContain('赎回');
    expect(scene.tips[0].text).toContain('营救');

    scene.prisonerSystem.onHeroStateChanged({
      heroId: 'hero.enemy', status: 'captured', originFactionId: 'han'
    });
    expect(scene.tips).toHaveLength(1);
  });

  it('D15：AI 监狱月度对玩家武将弹赎金询问；无弹窗视图降级为屏幕提示', () => {
    const { scene } = createAssemblerFixture({ cities: [] });
    const view = { visible: false, open: vi.fn(), close: vi.fn(), setBusy: vi.fn(), snapshot: null };
    scene.irreversibleChoiceView = view;
    const prisoners = scene.prisonerSystem;
    const prison = prisoners._cityPrison('city.ai', { create: true });
    Object.assign(prison, {
      count: 0, heroes: ['hero.player1'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    prisoners._setHeroState({
      heroId: 'hero.player1', status: 'captured',
      originFactionId: 'yellow_turban', factionId: 'han', armyId: null
    });
    const cycle = prisoners.settleAllPrisons({ day: 35, playerFactionId: 'yellow_turban' });
    expect(cycle.heroCycle.offers).toHaveLength(1);
    expect(view.open).toHaveBeenCalledTimes(1);
    const snapshot = view.open.mock.calls[0][0];
    expect(snapshot.heroRansomOffer).toMatchObject({ heroId: 'hero.player1', cityId: 'city.ai' });
    expect(snapshot.choices.map(choice => choice.id)).toEqual(['ransom', 'later']);
    expect(prisoners.getHeroState('hero.player1').status).toBe('captured');

    // 无弹窗视图的场景：降级为屏幕提示
    const fallback = createAssemblerFixture({ cities: [] }).scene;
    const aiPrison = fallback.prisonerSystem._cityPrison('city.ai', { create: true });
    Object.assign(aiPrison, {
      count: 0, heroes: ['hero.player1'], ownerFactionId: 'han', recruitArmyId: 'army.han'
    });
    fallback.prisonerSystem._setHeroState({
      heroId: 'hero.player1', status: 'captured',
      originFactionId: 'yellow_turban', factionId: 'han', armyId: null
    });
    fallback.prisonerSystem.settleAllPrisons({ day: 35, playerFactionId: 'yellow_turban' });
    expect(fallback.tips).toHaveLength(1);
    expect(fallback.tips[0].title).toBe('武将赎金');
    expect(fallback.tips[0].text).toContain('赎回');
  });

  it('prisoner.cityInspect：抵达城市校验与目标军团列表（scene 作用域端口）', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [{ id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } }],
      edges: []
    };
    const cities = [
      {
        id: 'city.a', factionId: 'yellow_turban', position: { x: 0, y: 0 },
        resources: { coin: 1000 }, population: { total: 1000 }
      }
    ];
    const { runtime, scene } = createAssemblerFixture({ cities, worldLogic });
    scene.playerEntity = {
      getComponent: name => (name === 'transform' ? { position: { x: 0, y: 0 } } : null)
    };
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }
    });
    scene.armyOrderSystem.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'han', position: { x: 500, y: 0 }
    });
    scene.prisonerSystem._cityPrison('city.a', { create: true }).count = 3;
    const inspected = runtime.authorityPort._handlers.get('prisoner.cityInspect')
      .execute({ payload: { cityId: 'city.a' } });
    expect(inspected.ok).toBe(true);
    expect(inspected.prison).toMatchObject({ cityId: 'city.a', count: 3 });
    expect(inspected.targetArmies.map(entry => entry.armyId)).toEqual(['army.player']);
  });

  it('prisoner.release：未指定 cityId 时按路网自动选城释放并增加城市人口', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [{ id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } }],
      edges: []
    };
    const cities = [
      {
        id: 'city.a', factionId: 'yellow_turban', position: { x: 0, y: 0 },
        resources: { coin: 1000 }, population: { total: 1000 }
      }
    ];
    const { runtime, scene } = createAssemblerFixture({ cities, worldLogic });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 }
    });
    scene.prisonerSystem.admit({ armyId: 'army.player', battleId: 'b.rel', count: 2, day: 10 });
    const released = runtime.authorityPort._handlers.get('prisoner.release')
      .execute({ payload: { armyId: 'army.player', count: 1, day: 10 } });
    expect(released.ok).toBe(true);
    expect(released.cityId).toBe('city.a');
    expect(scene.prisonerSystem.getPrisoners('army.player')).toBe(1);
    expect(scene.cityAdministrationService.getCity('city.a').population.total).toBe(1001);
  });

  it('resolveReleaseCity：只选城市服务真实存在的 city 节点，关隘/无城市记录节点不作为释放目标', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [
        { id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } },
        { id: 'pass.yique', kind: 'pass', position: { x: 10, y: 0 } },
        { id: 'n.ghost', kind: 'city', position: { x: 20, y: 0 }, ref: { id: 'city.ghost' } }
      ],
      edges: []
    };
    const cities = [
      { id: 'city.a', factionId: 'yellow_turban', resources: { coin: 100 }, population: { total: 10 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic });
    const resolved = scene.prisonerSystem.resolveReleaseCity({ position: { x: 0, y: 0 } });
    expect(resolved).toMatchObject({ ok: true, cityId: 'city.a', nodeId: 'n.a' });
  });

  it('resolveReleaseCity：起点吸附不到路网节点时直接野外兜底，不把全图城市当候选（Q7）', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [{ id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } }],
      edges: []
    };
    const cities = [
      { id: 'city.a', factionId: 'yellow_turban', resources: { coin: 100 }, population: { total: 10 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic });
    expect(scene.prisonerSystem.resolveReleaseCity({ position: { x: 9999, y: 9999 } }))
      .toMatchObject({ ok: false, code: 'releaseFieldFallback' });
  });

  it('resolveReleaseCity：最短路边数超过 5 的城市不可选，无候选时野外释放（Q7）', () => {
    const nodes = [
      { id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } },
      { id: 'n.d', kind: 'city', position: { x: 600, y: 0 }, ref: { id: 'city.d' } },
      ...[1, 2, 3, 4, 5].map(i => ({ id: `n.j${i}`, kind: 'junction', position: { x: i * 100, y: 0 } }))
    ];
    const chain = ['n.a', 'n.j1', 'n.j2', 'n.j3', 'n.j4', 'n.j5', 'n.d'];
    const edges = chain.slice(1).map((to, i) => ({
      id: `e.${i}`, from: chain[i], to, mode: 'road', cost: 1
    }));
    const worldLogic = { schemaVersion: 1, nodes, edges };
    const cities = [
      { id: 'city.d', factionId: 'yellow_turban', resources: { coin: 100 }, population: { total: 10 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic });
    expect(scene.prisonerSystem.resolveReleaseCity({ position: { x: 0, y: 0 } }))
      .toMatchObject({ ok: false, code: 'noReleaseCity' });
  });

  it('resolveReleaseCity：多城候选时按 battleId/resultId/armyId 确定性分散（Q7）', () => {
    const worldLogic = {
      schemaVersion: 1,
      nodes: [
        { id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } },
        { id: 'n.b', kind: 'city', position: { x: 100, y: 0 }, ref: { id: 'city.b' } }
      ],
      edges: [{ id: 'e.ab', from: 'n.a', to: 'n.b', mode: 'road', cost: 1 }]
    };
    const cities = [
      { id: 'city.a', factionId: 'yellow_turban', resources: { coin: 100 } },
      { id: 'city.b', factionId: 'yellow_turban', resources: { coin: 100 } }
    ];
    const { scene } = createAssemblerFixture({ cities, worldLogic });
    const selected = new Set();
    for (let i = 0; i < 24; i += 1) {
      const resolved = scene.prisonerSystem.resolveReleaseCity({
        armyId: 'army.player', position: { x: 0, y: 0 },
        battleId: `battle.${i}`, resultId: `result.${i}`
      });
      expect(resolved.ok).toBe(true);
      selected.add(resolved.cityId);
      // 同来源重放结果一致
      expect(scene.prisonerSystem.resolveReleaseCity({
        armyId: 'army.player', position: { x: 0, y: 0 },
        battleId: `battle.${i}`, resultId: `result.${i}`
      }).cityId).toBe(resolved.cityId);
    }
    expect([...selected].sort()).toEqual(['city.a', 'city.b']);
  });

  it('prisoner.execute：杀俘恐惧降低附近敌方士气（不在作用域外报错）', () => {
    const { runtime, scene } = createAssemblerFixture({ cities: [] });
    scene.armyOrderSystem.registerUnit({
      id: 'army.player', kind: 'army', factionId: 'yellow_turban', position: { x: 0, y: 0 },
      morale: 80
    });
    scene.armyOrderSystem.registerUnit({
      id: 'army.enemy', kind: 'army', factionId: 'han', position: { x: 50, y: 0 },
      morale: 80
    });
    scene.prisonerSystem.admit({ armyId: 'army.player', battleId: 'b.ex', count: 2, day: 10 });
    const executed = runtime.authorityPort._handlers.get('prisoner.execute')
      .execute({ payload: { armyId: 'army.player', count: 1, day: 10 } });
    expect(executed.ok).toBe(true);
    expect(scene.prisonerSystem.getPrisoners('army.player')).toBe(1);
    expect(scene.armyOrderSystem.getUnit('army.enemy').morale).toBe(74);
  });
});
