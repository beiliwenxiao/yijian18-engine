/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 ************************************************************/

/**
 * 第 7 批：运输车击毁 / 烧毁的货物损失规则。
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import {
  resolveConvoyCargoLoss,
  CART_CARGO_SLOTS,
  CART_DESTROY_LOSS_MIN,
  CART_DESTROY_LOSS_MAX,
  CART_BURN_LOSS_MIN
} from '../src/systems/ConvoyCargoLoss.js';

describe('resolveConvoyCargoLoss', () => {
  it('运输车 30 栏（20 斗/格共 600 斗），击毁 30%~60%，烧毁 90% 以上', () => {
    assert.equal(CART_CARGO_SLOTS, 30);
    assert.equal(CART_DESTROY_LOSS_MIN, 0.3);
    assert.equal(CART_DESTROY_LOSS_MAX, 0.6);
    assert.equal(CART_BURN_LOSS_MIN, 0.9);
  });

  it('击毁：按整车总量算损再按堆分摊（小堆不强行保底）', () => {
    const result = resolveConvoyCargoLoss(
      [{ itemId: 'resource.food', quantity: 10 }, { itemId: 'resource.forage', quantity: 1 }],
      { rng: () => 0 }
    );
    assert.equal(result.ratio, 0.3);
    const food = result.entries.find(entry => entry.itemId === 'resource.food');
    const forage = result.entries.find(entry => entry.itemId === 'resource.forage');
    assert.equal(food.lost, 3);
    assert.equal(food.quantity, 7);
    assert.equal(forage.lost, 0);
    assert.equal(forage.quantity, 1);
  });

  it('烧毁：90%~100% 损失，整车至少保留 1 个', () => {
    const result = resolveConvoyCargoLoss(
      [{ itemId: 'resource.food', quantity: 10 }],
      { burned: true, rng: () => 1 }
    );
    assert.equal(result.ratio, 1);
    assert.equal(result.entries[0].lost, 9);
    assert.equal(result.entries[0].quantity, 1);

    // ratio=1 时仍整车保底 1 件（不全车清零）
    const single = resolveConvoyCargoLoss(
      [{ itemId: 'resource.food', quantity: 50 }],
      { burned: true, rng: () => 1 }
    );
    assert.equal(single.totalLost, 49);
    assert.equal(single.entries[0].quantity, 1);
  });

  it('防拆堆免烧：20 格各放 1 个粮，烧毁仍损失 90%（18 件）而非 0', () => {
    const stacks = Array.from({ length: 20 }, () => ({ itemId: 'resource.food', quantity: 1 }));
    const result = resolveConvoyCargoLoss(stacks, { burned: true, rng: () => 0 });
    assert.equal(result.totalBefore, 20);
    assert.equal(result.totalLost, 18);
    assert.equal(result.entries.reduce((sum, row) => sum + row.quantity, 0), 2);
    assert.equal(result.entries.length, 20);
  });

  it('空货堆与无效条目被忽略；总损失汇总正确', () => {
    const result = resolveConvoyCargoLoss(
      [{ itemId: 'a', quantity: 0 }, { quantity: 5 }, { itemId: 'b', quantity: 4 }],
      { rng: () => 0.5 }
    );
    assert.equal(result.entries.length, 1);
    assert.equal(result.totalBefore, 4);
    assert.ok(result.totalLost >= 1 && result.totalLost <= 2);
  });
});
