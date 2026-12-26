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
import { SceneConvoyFlow } from './SceneConvoyFlow.js';

function makeConvoySystem(overrides = {}) {
  const convoys = new Map();
  return {
    convoys,
    assemble: vi.fn(() => ({ ok: true, convoyId: 'convoy-op-1' })),
    load: vi.fn(payload => ({ ok: true, payload })),
    loadCargoDirect: vi.fn(() => ({ ok: true })),
    dispatch: vi.fn(() => ({ ok: true })),
    setOrder: vi.fn(payload => ({ ok: true, payload })),
    resolveAmbush: vi.fn(() => ({ ok: true })),
    recover: vi.fn(() => ({ ok: true })),
    unload: vi.fn(() => ({ ok: true })),
    getConvoy: vi.fn(id => convoys.get(id) || null),
    ...overrides
  };
}

function makeScene(overrides = {}) {
  return {
    currentSceneId: 'S02',
    entityStore: { get: vi.fn(() => null) },
    floatingTextManager: { addText: vi.fn() },
    syncFoodLedgerArmies: vi.fn(),
    syncWarLogisticsState: vi.fn(),
    ...overrides
  };
}

describe('SceneConvoyFlow · convoy.* 命令', () => {
  it('注册 7 个 convoy.* 命令，assemble 做字段映射、unload 解析背包', () => {
    const handlers = new Map();
    const scene = makeScene();
    const flow = new SceneConvoyFlow(scene, {
      resolveInventory: id => (id === 'hero:inventory' ? { id } : null),
      register: (type, handler) => handlers.set(type, handler)
    });
    const convoySystem = makeConvoySystem();
    flow.registerCommands(convoySystem);

    expect([...handlers.keys()].sort()).toEqual([
      'convoy.assemble', 'convoy.dispatch', 'convoy.load',
      'convoy.order', 'convoy.recover', 'convoy.resolveAmbush', 'convoy.unload'
    ]);

    handlers.get('convoy.assemble')({
      templateId: 'convoy.light_cart', convoyId: 'c1', vehicleEntityId: 'veh.1',
      position: { x: 1, y: 2 }, operationId: 'op-1'
    });
    expect(convoySystem.assemble).toHaveBeenCalledWith(expect.objectContaining({
      templateId: 'convoy.light_cart', convoyId: 'c1', vehicleEntityId: 'veh.1',
      cargoId: 'veh.1:cargo', position: { x: 1, y: 2 }, operationId: 'op-1'
    }));

    handlers.get('convoy.unload')({ convoyId: 'c1', characterId: 'hero' });
    expect(convoySystem.unload).toHaveBeenCalledWith(expect.objectContaining({
      convoyId: 'c1', inventory: { id: 'hero:inventory' }
    }));
    handlers.get('convoy.unload')({ convoyId: 'c1', target: 'stash', characterId: 'hero' });
    expect(convoySystem.unload).toHaveBeenLastCalledWith(expect.objectContaining({ inventory: null }));

    handlers.get('convoy.load')({ convoyId: 'c1' });
    handlers.get('convoy.dispatch')({ convoyId: 'c1' });
    handlers.get('convoy.order')({ convoyId: 'c1' });
    handlers.get('convoy.resolveAmbush')({ convoyId: 'c1' });
    handlers.get('convoy.recover')({ convoyId: 'c1' });
    expect(convoySystem.load).toHaveBeenCalledTimes(1);
    expect(convoySystem.dispatch).toHaveBeenCalledTimes(1);
    expect(convoySystem.setOrder).toHaveBeenCalledTimes(1);
    expect(convoySystem.resolveAmbush).toHaveBeenCalledTimes(1);
    expect(convoySystem.recover).toHaveBeenCalledTimes(1);
  });
});

describe('SceneConvoyFlow · army.escortConvoy 闭环', () => {
  function makeEscortFixture() {
    const handlers = new Map();
    const sync = vi.fn();
    const guard = (service, code) => (service ? null : { ok: false, code });
    const vehicle = { getComponent: vi.fn(name => (name === 'movement' ? { setPath: setPathSpy } : null)) };
    const setPathSpy = vi.fn();
    const scene = makeScene({
      gameLoader: {
        getRegistry: kind => (kind === 'convoys'
          ? { get: id => (id === 'convoy.light_cart' ? { id, cargoCapacity: 80 } : null) }
          : null)
      },
      entityStore: { get: vi.fn(id => (id === 'veh.1' ? vehicle : null)) }
    });
    const convoySystem = makeConvoySystem({
      assemble: vi.fn(() => ({ ok: true, convoyId: 'convoy-op-1' }))
    });
    convoySystem.convoys.set('convoy-op-1', { status: 'MARCHING', vehicleEntityId: 'veh.1' });
    convoySystem.getConvoy = vi.fn(() => ({ vehicleEntityId: 'veh.1' }));
    const camps = new Map([
      ['camp.src', {
        campId: 'camp.src', sceneId: 'S02', position: { x: 10, y: 20 }, stock: { food: 120 }
      }],
      ['camp.dst', {
        campId: 'camp.dst', sceneId: 'S02', position: { x: 300, y: 200 }, stock: { food: 0 }
      }]
    ]);
    const foodLedgerSystem = {
      camps,
      takeFromCamp: vi.fn(() => ({ ok: true, delivered: { food: 50 } })),
      addCampStock: vi.fn(() => ({ ok: true }))
    };
    const flow = new SceneConvoyFlow(scene);
    flow.registerEscortCommand({ register: (type, handler) => handlers.set(type, handler), convoySystem, foodLedgerSystem, guard, sync });
    return { flow, scene, handlers, convoySystem, foodLedgerSystem, vehicle, setPathSpy, sync };
  }

  it('仓扣粮→装配→装货→出发→登记到达；updateMarch 到 48px 内自动卸货入仓', () => {
    const fx = makeEscortFixture();
    const result = fx.handlers.get('army.escortConvoy')({
      sourceCampId: 'camp.src', targetCampId: 'camp.dst', operationId: 'op-1'
    });
    expect(result).toMatchObject({
      ok: true, convoyId: 'convoy-op-1', delivered: 50, mode: 'sameScene', status: 'MARCHING'
    });
    expect(fx.foodLedgerSystem.takeFromCamp).toHaveBeenCalledWith({
      campId: 'camp.src', entries: { food: 80 }, operationId: 'op-1:take'
    });
    expect(fx.convoySystem.assemble).toHaveBeenCalledWith({
      templateId: 'convoy.light_cart', convoyId: 'convoy-op-1',
      position: { x: 10, y: 20 }, operationId: 'op-1:assemble'
    });
    expect(fx.convoySystem.loadCargoDirect).toHaveBeenCalledWith({
      convoyId: 'convoy-op-1', itemId: 'resource.food', quantity: 50, operationId: 'op-1:load'
    });
    expect(fx.convoySystem.dispatch).toHaveBeenCalledWith({ convoyId: 'convoy-op-1', operationId: 'op-1:dispatch' });
    expect(fx.setPathSpy).toHaveBeenCalledWith([{ x: 300, y: 200 }]);
    expect(fx.sync).toHaveBeenCalledTimes(1);

    // 载具尚远：不卸货
    fx.vehicle.getComponent = name => (name === 'transform' ? { position: { x: 100, y: 100 } } : null);
    fx.scene.convoySystem = fx.convoySystem;
    fx.flow.updateMarch();
    expect(fx.convoySystem.unload).not.toHaveBeenCalled();

    // 进入 48px：自动入仓并提示，登记清除后不重复触发
    fx.vehicle.getComponent = name => (name === 'transform' ? { position: { x: 310, y: 205 } } : null);
    fx.flow.updateMarch();
    expect(fx.convoySystem.unload).toHaveBeenCalledWith({
      convoyId: 'convoy-op-1', target: 'camp', campId: 'camp.dst', operationId: 'arrive:convoy-op-1'
    });
    expect(fx.scene.syncFoodLedgerArmies).toHaveBeenCalledTimes(1);
    expect(fx.scene.syncWarLogisticsState).toHaveBeenCalledTimes(1);
    expect(fx.scene.floatingTextManager.addText).toHaveBeenCalledWith(310, 177, '押运抵达', '#59d96b');
    fx.flow.updateMarch();
    expect(fx.convoySystem.unload).toHaveBeenCalledTimes(1);
  });

  it('失败路径：缺护卫系统/未知军营/同仓/跨场景/空仓/装配失败回滚', () => {
    const fx = makeEscortFixture();
    const handler = fx.handlers.get('army.escortConvoy');

    // 装配失败 → 回滚已扣军粮
    fx.convoySystem.assemble.mockReturnValueOnce({ ok: false, code: 'assembleFailed' });
    expect(handler({ sourceCampId: 'camp.src', targetCampId: 'camp.dst', operationId: 'op-2' }))
      .toEqual({ ok: false, code: 'assembleFailed' });
    expect(fx.foodLedgerSystem.addCampStock).toHaveBeenCalledWith({
      campId: 'camp.src', entries: { food: 50 }, operationId: 'op-2:rollback'
    });

    expect(handler({ sourceCampId: 'missing', targetCampId: 'camp.dst' }))
      .toMatchObject({ ok: false, code: 'unknownCamp', campId: 'missing' });
    expect(handler({ sourceCampId: 'camp.src', targetCampId: 'camp.src' }))
      .toMatchObject({ ok: false, code: 'sameCamp' });

    const camps = fx.foodLedgerSystem.camps;
    camps.set('camp.other', {
      campId: 'camp.other', sceneId: 'S03', position: { x: 1, y: 1 }, stock: { food: 10 }
    });
    expect(handler({ sourceCampId: 'camp.src', targetCampId: 'camp.other' }))
      .toMatchObject({ ok: false, code: 'targetSceneMismatch' });
    camps.set('camp.empty', {
      campId: 'camp.empty', sceneId: 'S02', position: { x: 2, y: 2 }, stock: { food: 0 }
    });
    expect(handler({ sourceCampId: 'camp.empty', targetCampId: 'camp.dst' }))
      .toMatchObject({ ok: false, code: 'campEmpty' });
  });
});

describe('SceneConvoyFlow · 载具生成与落点校验', () => {
  it('resolveVehicleSpawnPosition：按移动系统可通行判定放行/拒绝，无移动系统原样放行', () => {
    const scene = makeScene({ movementSystem: { canMoveTo: vi.fn(() => false) } });
    const flow = new SceneConvoyFlow(scene);
    expect(flow.resolveVehicleSpawnPosition({ x: 5, y: 6 })).toBeNull();
    scene.movementSystem.canMoveTo.mockReturnValue(true);
    expect(flow.resolveVehicleSpawnPosition({ x: 5, y: 6 })).toEqual({ x: 5, y: 6 });
    delete scene.movementSystem;
    expect(flow.resolveVehicleSpawnPosition({ x: 5, y: 6 })).toEqual({ x: 5, y: 6 });
    expect(flow.resolveVehicleSpawnPosition(null)).toBeNull();
  });

  it('spawnVehicle：按 vehicles 定义经 EntityFactory 生成并挂入实体仓库/载具系统', () => {
    const added = [];
    const registered = [];
    const scene = makeScene({
      gameLoader: {
        getRegistry: kind => (kind === 'vehicles'
          ? { get: id => (id === 'vehicle.cart' ? { id, name: '轻车' } : null) }
          : null)
      },
      entityFactory: {
        createVehicle: vi.fn(data => ({ id: data.id, data }))
      },
      entityStore: { add: entity => added.push(entity) },
      context: { systems: { vehicle: { registerVehicle: entity => registered.push(entity) } } }
    });
    const flow = new SceneConvoyFlow(scene);

    expect(flow.spawnVehicle({ definitionId: 'vehicle.unknown', position: { x: 0, y: 0 }, convoyId: 'c1' }))
      .toEqual({ ok: false, code: 'unknownVehicle' });
    const spawned = flow.spawnVehicle({ definitionId: 'vehicle.cart', position: { x: 10, y: 20 }, convoyId: 'c1' });
    expect(spawned).toEqual({
      ok: true, vehicleEntityId: 'c1:vehicle', cargoId: 'c1:vehicle:cargo', position: { x: 10, y: 20 }
    });
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ id: 'c1:vehicle', vehicleDefinitionId: 'vehicle.cart', sceneId: 'S02' });
    expect(registered).toHaveLength(1);

    delete scene.entityFactory.createVehicle;
    expect(flow.spawnVehicle({ definitionId: 'vehicle.cart', position: { x: 0, y: 0 }, convoyId: 'c2' }))
      .toEqual({ ok: false, code: 'vehicleSpawnUnavailable' });
  });
});
