import { describe, it, expect } from 'vitest';
import { CART_CARGO_SLOTS, CART_CARGO_CAPACITY, CART_FOOD_STACK_LIMIT, resolveConvoyCargoLoss } from '../src/systems/ConvoyCargoLoss.js';
import { CargoComponent } from '../src/ecs/components/CargoComponent.js';
import { InventoryComponent } from '../src/ecs/components/InventoryComponent.js';
import { InventoryTransactionService } from '../src/systems/InventoryTransactionService.js';

describe('第 7 批后置：玩家运输车货舱与货损', () => {
  it('运输车固定 30 栏，可装满 30 组 99 件物资（capacity 是总件数，不是栏位）', () => {
    const cargo = new CargoComponent({ capacity: CART_CARGO_SLOTS * 99, maxSlots: CART_CARGO_SLOTS });
    expect(CART_CARGO_SLOTS).toBe(30);
    expect(cargo.maxSlots).toBe(30);
    expect(cargo.capacity).toBe(2970);
    for (let i = 0; i < CART_CARGO_SLOTS; i += 1) {
      cargo.addItem({ id: `item.${i}`, maxStack: 99 }, 99);
    }
    expect(cargo.getUsedSlotCount()).toBe(30);
    expect(cargo.getItemCountTotal()).toBe(2970);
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

  it('全链统一 20 斗一格：运输车 30 格容量 600、粮食单堆 20，背包同为 20 斗/格', () => {
    const food = { id: 'resource.food', maxStack: 20 };
    const cargo = new CargoComponent({
      capacity: CART_CARGO_CAPACITY,
      maxSlots: CART_CARGO_SLOTS,
      stackLimits: { 'resource.food': CART_FOOD_STACK_LIMIT }
    });
    expect(CART_CARGO_CAPACITY).toBe(600);
    expect(CART_FOOD_STACK_LIMIT).toBe(20);
    expect(cargo.addItem(food, 600)).toBe(600);
    expect(cargo.getItemCountTotal()).toBe(600);
    expect(cargo.getUsedSlotCount()).toBe(30);
    expect(cargo.addItem(food, 1)).toBe(0);

    // 背包物品定义同为 20 斗/格（货舱 stackLimits 同为 20，两边口径一致）
    const pack = new InventoryComponent({ maxSlots: 24 });
    pack.addItem(food, 45);
    expect(pack.slots[0].quantity).toBe(20);
    expect(pack.slots[1].quantity).toBe(20);
    expect(pack.slots[2].quantity).toBe(5);
  });

  it('事务预检/提交/快照恢复与货舱 20 堆叠一致；旧快照缺 stackLimits 沿用实例配置', () => {
    const food = { id: 'resource.food', maxStack: 20 };
    const pack = new InventoryComponent({ maxSlots: 24 });
    pack.addItem(food, 240);
    const cargo = new CargoComponent({
      capacity: CART_CARGO_CAPACITY,
      maxSlots: CART_CARGO_SLOTS,
      stackLimits: { 'resource.food': CART_FOOD_STACK_LIMIT }
    });
    const tx = new InventoryTransactionService();

    // 一次转移 120 件按每格 20 堆成 6 格
    const preview = tx.previewTransfer(pack, cargo, food, 120);
    expect(preview.accepted).toBe(120);
    const committed = tx.commit({
      type: 'transfer', source: pack, target: cargo, item: food, quantity: 120,
      allowPartial: false, operationId: 'cart-tx-1'
    });
    expect(committed.ok).toBe(true);
    expect(cargo.getItemCountTotal()).toBe(120);
    expect(cargo.getUsedSlotCount()).toBe(6);
    expect(pack.getItemCount('resource.food')).toBe(120);

    const snapshot = cargo.serialize();
    const restored = new CargoComponent({
      capacity: CART_CARGO_CAPACITY, maxSlots: CART_CARGO_SLOTS,
      stackLimits: { 'resource.food': CART_FOOD_STACK_LIMIT },
      definitionResolver: () => food
    });
    expect(restored.deserialize(snapshot).ok).toBe(true);
    expect(restored.getItemCountTotal()).toBe(120);
    expect(restored.getUsedSlotCount()).toBe(6);

    const legacySnap = cargo.serialize();
    delete legacySnap.stackLimits;
    const restoredLegacy = new CargoComponent({
      capacity: CART_CARGO_CAPACITY, maxSlots: CART_CARGO_SLOTS,
      stackLimits: { 'resource.food': CART_FOOD_STACK_LIMIT },
      definitionResolver: () => food
    });
    expect(restoredLegacy.deserialize(legacySnap).ok).toBe(true);
    expect(restoredLegacy.getItemCountTotal()).toBe(120);
    expect(restoredLegacy.getUsedSlotCount()).toBe(6);
  });
});
