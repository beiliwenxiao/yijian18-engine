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
import { SceneCampLogisticsFlow } from './SceneCampLogisticsFlow.js';

function makeLedger(overrides = {}) {
  const camps = new Map([
    ['camp.a', { campId: 'camp.a', stock: { food: 10 } }],
    ['camp.b', { campId: 'camp.b', stock: { food: 0 } }]
  ]);
  return {
    camps,
    deposit: vi.fn(),
    getCamp: id => camps.get(String(id)) || null,
    registerCamp: vi.fn(payload => ({ ok: true, campId: payload.campId })),
    ...overrides
  };
}

function makeScene(overrides = {}) {
  return {
    inventoryTransactions: null,
    context: null,
    syncCampContainers: vi.fn(),
    resolveCampContainer: vi.fn(() => null),
    ...overrides
  };
}

describe('SceneCampLogisticsFlow · 军营容器同步', () => {
  it('每个军营一个易失适配器，重复同步复用并再次登记；resolveContainer 按 camp: 前缀查找', () => {
    const ledger = makeLedger();
    const registerVolatile = vi.fn();
    const scene = makeScene({
      context: { services: { containerInventories: { registerVolatile } } }
    });
    const flow = new SceneCampLogisticsFlow(scene, { foodLedgerSystem: ledger });

    const containers = flow.syncContainers();
    expect(containers.size).toBe(2);
    const firstA = flow.resolveContainer('camp.a');
    expect(firstA).toBeTruthy();
    expect(firstA.campId).toBe('camp.a');
    expect(flow.resolveContainer('missing')).toBeNull();
    expect(registerVolatile).toHaveBeenCalledTimes(2);
    expect(registerVolatile.mock.calls.map(call => call[0]).sort()).toEqual(['camp:camp.a', 'camp:camp.b']);

    // 二次同步复用同一适配器并再次尝试登记（容器注册表可能晚于装配创建）
    const again = flow.syncContainers();
    expect(again.get('camp:camp.a')).toBe(firstA);
    expect(registerVolatile).toHaveBeenCalledTimes(4);
    expect(flow.syncContainers().size).toBe(2);

    // 无粮账：返回空容器表，不报错
    const bare = new SceneCampLogisticsFlow(makeScene(), { foodLedgerSystem: null });
    expect(bare.syncContainers().size).toBe(0);
    expect(bare.resolveContainer('camp.a')).toBeNull();
  });
});

describe('SceneCampLogisticsFlow · camp.* 命令', () => {
  function makeFlowWithCommands(ledger) {
    const handlers = new Map();
    const register = vi.fn((type, handler) => handlers.set(type, handler));
    const guard = (service, code) => (service ? null : { ok: false, code });
    const sync = vi.fn();
    const scene = makeScene();
    const flow = new SceneCampLogisticsFlow(scene, { foodLedgerSystem: ledger });
    flow.registerCommands({ register, guard, sync });
    return { flow, scene, handlers, register, sync };
  }

  it('camp.register：注册军营后刷新容器并同步；缺 campId/服务/失败分支不误同步', () => {
    const ledger = makeLedger();
    const { handlers, scene, sync } = makeFlowWithCommands(ledger);
    expect([...handlers.keys()].sort()).toEqual(['camp.register', 'camp.transfer']);

    const ok = handlers.get('camp.register')({ campId: 'camp.c', level: 2 });
    expect(ok).toEqual({ ok: true, campId: 'camp.c' });
    expect(ledger.registerCamp).toHaveBeenCalledWith({ campId: 'camp.c', level: 2, stock: null });
    expect(scene.syncCampContainers).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(1);

    expect(handlers.get('camp.register')({ campId: null })).toEqual({ ok: false, code: 'campIdRequired' });
    expect(sync).toHaveBeenCalledTimes(1);

    ledger.registerCamp.mockReturnValueOnce({ ok: false, code: 'invalidCamp' });
    expect(handlers.get('camp.register')({ campId: 'bad' })).toEqual({ ok: false, code: 'invalidCamp' });
    expect(scene.syncCampContainers).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(1);

    const noLedger = makeFlowWithCommands(null);
    expect(noLedger.handlers.get('camp.register')({ campId: 'camp.c' }))
      .toEqual({ ok: false, code: 'logisticsUnavailable' });
    expect(noLedger.handlers.get('camp.transfer')({ campId: 'camp.c' }))
      .toEqual({ ok: false, code: 'logisticsUnavailable' });
  });

  it('camp.transfer：解析容器适配器并转发搬运参数；未知军营/失败不误同步', () => {
    const ledger = makeLedger();
    const { handlers, scene, sync } = makeFlowWithCommands(ledger);
    const adapter = { transfer: vi.fn(() => ({ ok: true })) };
    scene.resolveCampContainer.mockReturnValue(adapter);

    const result = handlers.get('camp.transfer')({
      campId: 'camp.a', armyId: 'army.1', direction: 'toInventory',
      itemId: 'resource.food', quantity: 5, operationId: 'op-1'
    });
    expect(result).toEqual({ ok: true });
    expect(scene.resolveCampContainer).toHaveBeenCalledWith('camp.a');
    expect(adapter.transfer).toHaveBeenCalledWith({
      armyId: 'army.1', direction: 'toInventory', itemId: 'resource.food', quantity: 5, operationId: 'op-1'
    });
    expect(sync).toHaveBeenCalledTimes(1);

    adapter.transfer.mockReturnValueOnce({ ok: false, code: 'insufficient' });
    expect(handlers.get('camp.transfer')({
      campId: 'camp.a', direction: 'toCargo', itemId: 'resource.food', quantity: 99
    })).toEqual({ ok: false, code: 'insufficient' });
    expect(sync).toHaveBeenCalledTimes(1);

    scene.resolveCampContainer.mockReturnValueOnce(null);
    expect(handlers.get('camp.transfer')({ campId: 'camp.missing' }))
      .toEqual({ ok: false, code: 'unknownCamp', campId: 'camp.missing' });
  });
});
