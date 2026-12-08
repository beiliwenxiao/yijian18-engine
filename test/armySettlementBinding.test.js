/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 ************************************************************/

/**
 * 第 6 批：军团 ↔ 据点绑定与「绑定据点优先供粮」。
 */
import { describe, it, beforeEach } from 'vitest';
import assert from 'node:assert/strict';
import { FoodLedgerSystem, SETTLEMENT_KINDS } from '../src/systems/FoodLedgerSystem.js';

describe('FoodLedgerSystem 据点绑定', () => {
  let ledger;
  beforeEach(() => {
    ledger = new FoodLedgerSystem();
    ledger.registerArmy({ id: 'army.1', supply: { food: 0, cap: 500 } });
  });

  it('四类据点合法，非法类型拒绝', () => {
    assert.deepEqual([...SETTLEMENT_KINDS], ['city', 'pass', 'fortress', 'camp']);
    const ok = ledger.bindArmySettlement('army.1', { id: 'city.1', kind: 'city', name: '广宗' });
    assert.equal(ok.ok, true);
    assert.equal(ledger.getArmySettlement('army.1').id, 'city.1');
    const bad = ledger.bindArmySettlement('army.1', { id: 'x', kind: 'village' });
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'invalidSettlement');
  });

  it('绑定随军队序列化；解除绑定后为 null', () => {
    ledger.bindArmySettlement('army.1', { id: 'camp.1', kind: 'camp' });
    const snapshot = ledger.serialize();
    const restored = new FoodLedgerSystem();
    restored.restore(snapshot);
    assert.equal(restored.getArmySettlement('army.1').id, 'camp.1');
    restored.bindArmySettlement('army.1', null);
    assert.equal(restored.getArmySettlement('army.1'), null);
  });

  it('补给优先扣绑定据点的仓，而不是其它同名军营', () => {
    ledger.registerCamp({ campId: 'camp.bound', ownerArmyId: 'army.1', stock: { food: 30 } });
    ledger.registerCamp({ campId: 'camp.other', ownerArmyId: 'army.1', stock: { food: 500 } });
    ledger.bindArmySettlement('army.1', { id: 'camp.bound', kind: 'camp' });
    const result = ledger.deliverFromCamp({ armyId: 'army.1', amount: 20 });
    assert.equal(result.ok, true);
    assert.equal(result.campId, 'camp.bound');
    assert.equal(ledger.getCamp('camp.bound').stock.food, 10);
    assert.equal(ledger.getCamp('camp.other').stock.food, 500);
  });

  it('城池绑定按 settlementId 找军仓；无绑定时回退军团名下军营', () => {
    ledger.registerCamp({
      campId: 'depot.city', settlementId: 'city.1', stock: { food: 40 }
    });
    ledger.bindArmySettlement('army.1', { id: 'city.1', kind: 'city' });
    const cityDelivery = ledger.deliverFromCamp({ armyId: 'army.1', amount: 10 });
    assert.equal(cityDelivery.campId, 'depot.city');

    ledger.bindArmySettlement('army.1', null);
    ledger.registerCamp({ campId: 'camp.own', ownerArmyId: 'army.1', stock: { food: 50 } });
    const fallback = ledger.deliverFromCamp({ armyId: 'army.1', amount: 10 });
    assert.equal(fallback.campId, 'camp.own');
  });
});
