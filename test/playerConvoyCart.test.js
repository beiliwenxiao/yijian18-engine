import { describe, it, expect } from 'vitest';
import { CART_CARGO_SLOTS, resolveConvoyCargoLoss } from '../src/systems/ConvoyCargoLoss.js';
import { CargoComponent } from '../src/ecs/components/CargoComponent.js';

describe('第 7 批后置：玩家运输车货舱与货损', () => {
  it('运输车固定 20 栏，可装满 20 组 99 件物资（capacity 是总件数，不是栏位）', () => {
    const cargo = new CargoComponent({ capacity: 20 * 99, maxSlots: CART_CARGO_SLOTS });
    expect(cargo.maxSlots).toBe(20);
    expect(cargo.capacity).toBe(1980);
    for (let i = 0; i < 20; i += 1) {
      cargo.addItem({ id: `item.${i}`, maxStack: 99 }, 99);
    }
    expect(cargo.getUsedSlotCount()).toBe(20);
    expect(cargo.getItemCountTotal()).toBe(1980);
    expect(cargo.addItem({ id: 'overflow', maxStack: 99 }, 1)).toBe(0);
  });

  it('普通击毁与烧毁均至少保留 1 个，烧毁损失下限更高', () => {
    const entries = [{ itemId: 'resource.food', quantity: 10 }];
    // rng=0.5 → 普通击毁比例 0.3 + 0.3×0.5 = 0.45 → 损失 floor(10×0.45)=4、剩 6
    const destroyed = resolveConvoyCargoLoss(entries, { burned: false, rng: () => 0.5 });
    const burned = resolveConvoyCargoLoss(entries, { burned: true, rng: () => 0 });
    expect(destroyed.entries[0]).toMatchObject({ quantity: 6, lost: 4 });
    expect(burned.entries[0]).toMatchObject({ quantity: 1, lost: 9 });
    expect(resolveConvoyCargoLoss([{ itemId: 'x', quantity: 1 }], {
      burned: true, rng: () => 1
    }).entries[0]).toMatchObject({ quantity: 1, lost: 0 });
  });
});
