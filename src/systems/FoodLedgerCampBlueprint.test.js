import { describe, it, expect } from 'vitest';
import { FoodLedgerSystem } from './FoodLedgerSystem.js';

function makeLedger(config = null) {
  let day = 1;
  const events = [];
  const service = new FoodLedgerSystem({
    config,
    armies: [],
    now: () => 0,
    getDay: () => day,
    onEvent: (event, payload) => events.push({ event, payload })
  });
  return { service, events, setDay: value => { day = value; } };
}

describe('FoodLedgerSystem 建筑蓝图营地扩展', () => {
  it('registerCamp 支持蓝图 baseCapacity 与容量字段持久保留', () => {
    const { service } = makeLedger();
    const registered = service.registerCamp({
      campId: 'camp.test', level: 2, stock: null,
      ownerFactionId: 'player', baseCapacity: 750, extraCapacity: 500, garrisonCapacity: 300
    });
    expect(registered.ok).not.toBe(false);
    const camp = service.getCamp('camp.test');
    expect(camp.capacity).toBe(1250);
    expect(camp.baseCapacity).toBe(750);
    expect(camp.extraCapacity).toBe(500);
    expect(camp.garrisonCapacity).toBe(300);
    expect(service.listCamps({ ownerFactionId: 'player' }).map(entry => entry.campId)).toContain('camp.test');
    expect(service.listCamps({ ownerFactionId: 'han_government' })).toEqual([]);
  });

  it('settleCampUpkeep 逐日幂等，只扣驻军粮草，缺粮只扣到 0 并记事件', () => {
    const { service, events } = makeLedger();
    service.registerCamp({
      campId: 'camp.player', level: 2, stock: { food: 3 },
      ownerFactionId: 'player', garrisonCapacity: 200
    });
    service.registerCamp({
      campId: 'granary.city', level: 1, stock: { food: 999 },
      ownerFactionId: 'han_government', garrisonCapacity: 100
    });
    const first = service.settleCampUpkeep({ day: 2 });
    expect(first.ok).toBe(true);
    // 斗口径：level2 max(2*1, floor(200/100)*1=2) = 2；首日扣 2 剩 1，次日需 2 只有 1 → 扣到 0 并记不足
    expect(service.getCamp('camp.player').stock.food).toBe(1);
    expect(service.getCamp('granary.city').stock.food).toBe(999);
    expect(first.camps.find(entry => entry.campId === 'camp.player')).toMatchObject({ due: 2, paid: 2, short: 0 });
    // 同日重复调用不二次扣减
    const second = service.settleCampUpkeep({ day: 2 });
    expect(second.camps).toEqual([]);
    expect(service.getCamp('camp.player').stock.food).toBe(1);
    // 次日不足：扣到 0 并记 camp.upkeepShort
    const third = service.settleCampUpkeep({ day: 3 });
    expect(service.getCamp('camp.player').stock.food).toBe(0);
    expect(third.camps.find(entry => entry.campId === 'camp.player')).toMatchObject({ due: 2, paid: 1, short: 1 });
    expect(events.some(entry => entry.event === 'camp.upkeepShort' && entry.payload.campId === 'camp.player')).toBe(true);
  });

  it('settleDay 内会执行营地维护（缺省配置）', () => {
    const { service } = makeLedger();
    service.registerCamp({
      campId: 'camp.day', level: 1, stock: { food: 100 },
      ownerFactionId: 'player', garrisonCapacity: 50
    });
    const result = service.settleDay({ day: 1 });
    expect(result.ok).toBe(true);
    expect(result.campUpkeep?.ok).toBe(true);
    expect(service.getCamp('camp.day').stock.food).toBe(99);
  });
});
