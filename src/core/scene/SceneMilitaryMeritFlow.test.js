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
import { SceneMilitaryMeritFlow } from './SceneMilitaryMeritFlow.js';

function makeInventory(slots = []) {
  return {
    slots,
    ledger: [],
    removedLedger: [],
    added: [],
    removedItems: [],
    removeFromSlot: vi.fn(() => true),
    addLedger(id, quantity) { this.ledger.push([id, quantity]); },
    removeLedger(id, quantity) { this.removedLedger.push([id, quantity]); },
    addItem(definition, quantity) { this.added.push([definition.id, quantity]); return quantity; },
    removeItem(id, quantity) { this.removedItems.push([id, quantity]); }
  };
}

function makeFlow({ system, inventory = null, foodLedgerSystem = null, sceneOverrides = {} } = {}) {
  const scene = {
    sceneRuntime: { bootNonce: 'boot' },
    playerEntity: inventory ? { getComponent: name => (name === 'inventory' ? inventory : null) } : null,
    context: null,
    ...sceneOverrides
  };
  const fakeSystem = system !== undefined ? system : {
    getShopView: vi.fn(() => ({ personal: [], army: [], exchange: [] })),
    purchase: vi.fn(() => ({ ok: true })),
    exchangeMerit: vi.fn(args => {
      args.applyGrant({ target: args.target, amount: 100 });
      return { ok: true, gained: 100 };
    }),
    getExchangeOptions: vi.fn(() => [{
      key: 'copper', label: '铜钱 / 军饷', rate: 50, itemId: 'currency.copper'
    }]),
    turnInTrophy: vi.fn(args => {
      args.applyRemove();
      return { ok: true, merit: 10 };
    }),
    sellTrophy: vi.fn(args => {
      args.applySell({ value: 750 });
      return { ok: true, copper: 750 };
    })
  };
  const ledger = foodLedgerSystem || {
    addCampStock: vi.fn(() => ({ ok: true })),
    takeFromCamp: vi.fn(() => ({ ok: true }))
  };
  const registered = new Map();
  const register = vi.fn((type, handler) => registered.set(type, handler));
  const sync = vi.fn();
  const flow = new SceneMilitaryMeritFlow(scene, {
    system: fakeSystem,
    foodLedgerSystem: ledger,
    defaultGetDay: () => 7,
    sync,
    register
  });
  flow.registerCommands();
  return { flow, scene, system: fakeSystem, ledger, registered, register, sync };
}

describe('SceneMilitaryMeritFlow · 命令注册与入口', () => {
  it('注册 5 个 merit.* 命令并挂载 executeMilitaryMeritCommand；未知与抛错返回明确 code', async () => {
    const { scene, registered, system } = makeFlow();
    expect([...registered.keys()].sort()).toEqual([
      'merit.exchange', 'merit.purchase', 'merit.sellTrophy', 'merit.shopView', 'merit.turnInTrophy'
    ]);
    expect(await scene.executeMilitaryMeritCommand('merit.unknown'))
      .toEqual({ ok: false, code: 'meritCommandUnavailable', type: 'merit.unknown' });

    system.getShopView.mockReturnValueOnce({ personal: ['p'], army: [], exchange: [] });
    const view = await scene.executeMilitaryMeritCommand('merit.shopView', { campId: 'camp.1', campLevel: 2 });
    expect(view).toEqual({ ok: true, view: { personal: ['p'], army: [], exchange: [] } });
    expect(system.getShopView).toHaveBeenCalledWith({ campId: 'camp.1', campLevel: 2 });

    system.getShopView.mockImplementationOnce(() => { throw new Error('boom'); });
    expect(await scene.executeMilitaryMeritCommand('merit.shopView'))
      .toEqual({ ok: false, code: 'meritCommandFailed', message: 'boom' });
  });

  it('服务缺失时所有军功命令返回 meritUnavailable', async () => {
    const { scene } = makeFlow({ system: null });
    expect(await scene.executeMilitaryMeritCommand('merit.shopView'))
      .toEqual({ ok: false, code: 'meritUnavailable' });
    expect(await scene.executeMilitaryMeritCommand('merit.purchase', { entryId: 'p.1' }))
      .toEqual({ ok: false, code: 'meritUnavailable' });
  });
});

describe('SceneMilitaryMeritFlow · 购买 / 兑换', () => {
  it('merit.purchase：透传 operationId、按 grants 发放入账并同步；缺背包拒绝', async () => {
    const inventory = makeInventory();
    const { scene, system, sync } = makeFlow({ inventory });
    let captured = null;
    system.purchase.mockImplementation(args => {
      captured = args;
      return { ok: true, cost: 10 };
    });

    const result = await scene.executeMilitaryMeritCommand('merit.purchase', {
      entryId: 'p.ration', quantity: 2, operationId: 'op-1'
    });
    expect(result).toEqual({ ok: true, cost: 10 });
    expect(system.purchase).toHaveBeenCalledWith(expect.objectContaining({
      entryId: 'p.ration', quantity: 2, buyMax: false, campId: null, campLevel: null, operationId: 'op-1'
    }));
    expect(captured.applyGrants).toBeTypeOf('function');
    expect(captured.applyGrants({
      entry: { entryId: 'p.ration', grants: [{ type: 'resource', resource: 'resource.food', quantity: 2 }] },
      quantity: 2,
      source: 'personalShop',
      campId: null,
      operationId: null
    })).toEqual({ ok: true });
    expect(inventory.ledger).toEqual([['resource.food', 4]]);
    expect(sync).toHaveBeenCalledTimes(1);

    // 未传 operationId：按 bootNonce + 自增序号生成
    await scene.executeMilitaryMeritCommand('merit.purchase', { entryId: 'p.ration' });
    expect(captured.operationId).toMatch(/^merit-buy:boot:\d+$/);

    const missingInventory = makeFlow();
    expect(await missingInventory.scene.executeMilitaryMeritCommand('merit.purchase', { entryId: 'p.ration' }))
      .toEqual({ ok: false, code: 'inventoryUnavailable' });
    expect(missingInventory.system.purchase).not.toHaveBeenCalled();
  });

  it('merit.exchange：按兑换项 itemId 入账并同步', async () => {
    const inventory = makeInventory();
    const { scene, system, sync } = makeFlow({ inventory });
    const result = await scene.executeMilitaryMeritCommand('merit.exchange', { target: 'copper', merit: 2 });
    expect(result).toEqual({ ok: true, gained: 100 });
    const args = system.exchangeMerit.mock.calls[0][0];
    expect(args).toMatchObject({ target: 'copper', merit: 2 });
    expect(args.operationId).toBe('merit-exchange:boot:1');
    expect(inventory.ledger).toEqual([['currency.copper', 100]]);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});

describe('SceneMilitaryMeritFlow · 战旗上交与出售', () => {
  it('merit.turnInTrophy：定位战旗槽位、移除并同步；未命中/幂等不重复同步', async () => {
    const inventory = makeInventory([
      { item: { definitionId: 'item.other' } },
      {
        item: {
          instanceId: 'inst.1', definitionId: 'item.main_banner_trophy',
          bannerTier: 'general', customName: '黄巾的主将大旗'
        }
      }
    ]);
    const { scene, system, sync } = makeFlow({ inventory });
    const result = await scene.executeMilitaryMeritCommand('merit.turnInTrophy', { slotIndex: 1 });
    expect(result).toEqual({ ok: true, merit: 10 });
    expect(system.turnInTrophy).toHaveBeenCalledWith(expect.objectContaining({
      itemInstanceId: 'inst.1', tier: 'general', customName: '黄巾的主将大旗',
      operationId: 'merit-turnin:inst.1', day: 7
    }));
    expect(inventory.removeFromSlot).toHaveBeenCalledWith(1, 1);
    expect(sync).toHaveBeenCalledTimes(1);

    // 幂等重放不触发同步
    system.turnInTrophy.mockReturnValueOnce({ ok: true, idempotent: true, merit: 10 });
    await scene.executeMilitaryMeritCommand('merit.turnInTrophy', { slotIndex: 1 });
    expect(sync).toHaveBeenCalledTimes(1);

    // 无战旗
    const empty = makeFlow({ inventory: makeInventory([]) });
    expect(await empty.scene.executeMilitaryMeritCommand('merit.turnInTrophy', {}))
      .toEqual({ ok: false, code: 'trophyNotFound' });
  });

  it('merit.sellTrophy：移除战旗并按估值入铜钱账本', async () => {
    const inventory = makeInventory([{
      item: {
        definitionId: 'item.main_banner_trophy', bannerTier: 'famous', customName: '曹操的主将大旗'
      }
    }]);
    const { scene, system, sync } = makeFlow({ inventory });
    const result = await scene.executeMilitaryMeritCommand('merit.sellTrophy', { slotIndex: 0 });
    expect(result).toEqual({ ok: true, copper: 750 });
    expect(system.sellTrophy).toHaveBeenCalledWith(expect.objectContaining({
      itemInstanceId: 'slot:0', tier: 'famous', customName: '曹操的主将大旗', day: 7
    }));
    expect(inventory.removeFromSlot).toHaveBeenCalledWith(0, 1);
    expect(inventory.ledger).toEqual([['currency.copper', 750]]);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});

describe('SceneMilitaryMeritFlow · applyGrants 发放与回滚', () => {
  it('静态预校验先于任何副作用：缺物品定义时连前面的资源也不入账', () => {
    const inventory = makeInventory();
    const { flow } = makeFlow({ inventory });
    const result = flow.applyGrants({
      entry: {
        grants: [
          { type: 'resource', resource: 'resource.food', quantity: 3 },
          { type: 'item', itemId: 'item.missing' }
        ]
      },
      inventory
    });
    expect(result).toEqual({ ok: false, code: 'grantDefinitionMissing', itemId: 'item.missing' });
    expect(inventory.ledger).toEqual([]);
  });

  it('营地粮 + 背包资源入账后，物品超容失败会回滚两者', () => {
    const inventory = makeInventory();
    inventory.addItem = vi.fn(() => 1);
    const ledger = {
      addCampStock: vi.fn(() => ({ ok: true })),
      takeFromCamp: vi.fn(() => ({ ok: true }))
    };
    const definitions = { 'item.crate': { id: 'item.crate' } };
    const { flow } = makeFlow({
      inventory,
      foodLedgerSystem: ledger,
      sceneOverrides: { gameLoader: { definitionRepository: { get: (kind, id) => definitions[id] || null } } }
    });
    const result = flow.applyGrants({
      operationId: 'op-9',
      quantity: 2,
      inventory,
      foodLedgerSystem: ledger,
      entry: {
        entryId: 'e1',
        grants: [
          { type: 'resource', resource: 'resource.food', quantity: 5, deliverTo: 'camp', campId: 'camp.1' },
          { type: 'resource', resource: 'resource.coin', quantity: 2 },
          { type: 'item', itemId: 'item.crate', quantity: 2 }
        ]
      }
    });
    expect(result).toEqual({ ok: false, code: 'inventoryFull' });
    expect(ledger.addCampStock).toHaveBeenCalledWith({
      campId: 'camp.1', entries: { food: 10 }, operationId: 'op-9:camp:food:add'
    });
    expect(ledger.takeFromCamp).toHaveBeenCalledWith({
      campId: 'camp.1', entries: { food: 10 }, operationId: 'op-9:camp:food:rollback'
    });
    expect(inventory.ledger).toEqual([['resource.coin', 4]]);
    expect(inventory.removedLedger).toEqual([['resource.coin', 4]]);
    expect(inventory.removedItems).toEqual([['item.crate', 1]]);
  });

  it('营地交付缺 campId 返回 campRequired；召唤类必须末位并调用宿主钩子', () => {
    const { flow } = makeFlow();
    expect(flow.applyGrants({
      entry: { grants: [{ type: 'resource', resource: 'resource.food', quantity: 1, deliverTo: 'camp' }] }
    })).toEqual({ ok: false, code: 'campRequired' });

    expect(flow.applyGrants({
      entry: { grants: [{ type: 'soldier' }, { type: 'resource', resource: 'resource.food' }] }
    })).toEqual({ ok: false, code: 'grantOrderInvalid', grantType: 'soldier' });

    expect(flow.applyGrants({ entry: { grants: [{ type: 'unknown' }] } }))
      .toEqual({ ok: false, code: 'grantUnsupported', grantType: 'unknown' });

    expect(flow.applyGrants({ entry: { grants: [{ type: 'soldier' }] } }))
      .toEqual({ ok: false, code: 'soldierGrantUnavailable' });
    expect(flow.applyGrants({ entry: { grants: [{ type: 'horse' }] } }))
      .toEqual({ ok: false, code: 'horseGrantUnavailable' });

    const soldier = vi.fn(() => ({ ok: true }));
    const horse = vi.fn(() => ({ ok: true }));
    const withHooks = makeFlow({
      sceneOverrides: { militaryMeritGrantSoldier: soldier, militaryMeritGrantHorse: horse }
    });
    expect(withHooks.flow.applyGrants({
      quantity: 2,
      entry: { grants: [{ type: 'soldier', quantity: 1 }] }
    })).toEqual({ ok: true });
    expect(soldier).toHaveBeenCalledTimes(2);
    expect(horse).not.toHaveBeenCalled();
    expect(withHooks.flow.applyGrants({
      quantity: 1,
      entry: { grants: [{ type: 'horse', quantity: 1 }] }
    })).toEqual({ ok: true });
    expect(horse).toHaveBeenCalledWith(expect.objectContaining({ index: 0 }));
  });
});
