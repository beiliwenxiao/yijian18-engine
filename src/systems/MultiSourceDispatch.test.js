import { describe, it, expect } from 'vitest';
import {
  planMultiSourceTransfer,
  CAMP_TRANSPORT_LABELS,
  RESOURCE_LABELS,
  resourceLabel,
  formatResourceEntries
} from './MultiSourceDispatch.js';
import { toLedgerResourceKey } from '../core/blueprint/BuildingBlueprints.js';

describe('MultiSourceDispatch 多源真库存规划（D4-A）', () => {
  it('按给定源顺序确定性取用，跳过目标营地自身与围城池源，不超源库存', () => {
    const plan = planMultiSourceTransfer({
      targetCampId: 'camp.a',
      deficits: { wood: 30, iron: 10 },
      sources: [
        { sourceKind: 'camp', sourceId: 'camp.a', stock: { wood: 999, iron: 999 } },
        { sourceKind: 'camp', sourceId: 'camp.b', stock: { wood: 12, iron: 0 } },
        { sourceKind: 'city', sourceId: 'city.sieged', status: 'UNDER_SIEGE', stock: { wood: 100, iron: 100 } },
        { sourceKind: 'city', sourceId: 'city.c', stock: { wood: 30, iron: 6 } },
        { sourceKind: 'city', sourceId: 'city.d', stock: { wood: 30, iron: 20 } }
      ]
    });

    expect(plan.sourcePlan).toEqual([
      { sourceKind: 'camp', sourceId: 'camp.b', entries: { wood: 12 } },
      { sourceKind: 'city', sourceId: 'city.c', entries: { wood: 18, iron: 6 } },
      { sourceKind: 'city', sourceId: 'city.d', entries: { iron: 4 } }
    ]);
    expect(plan.filledEntries).toEqual({ wood: 30, iron: 10 });
    expect(plan.totalMovedQty).toBe(40);
    expect(plan.fullyCovered).toBe(true);
    expect(plan.remainingDeficits).toEqual({});
    expect(plan.remainingMissingTotal).toBe(0);
  });

  it('全势力库存不足时不虚空补差额：如实给出已凑量、剩余缺口与 fullyCovered=false', () => {
    const plan = planMultiSourceTransfer({
      targetCampId: 'camp.target',
      deficits: { wood: 50, iron: 20 },
      sources: [
        { sourceKind: 'camp', sourceId: 'camp.x', stock: { wood: 15, iron: 5 } },
        { sourceKind: 'city', sourceId: 'city.x', resources: { wood: 5, iron: 2 } }
      ]
    });
    expect(plan.filledEntries).toEqual({ wood: 20, iron: 7 });
    expect(plan.totalMovedQty).toBe(27);
    expect(plan.fullyCovered).toBe(false);
    expect(plan.remainingDeficits).toEqual({ wood: 30, iron: 13 });
    expect(plan.remainingMissingTotal).toBe(43);
  });

  it('capacityRoom 限制单批入仓总量，杜绝超过目标营仓容量规划', () => {
    const plan = planMultiSourceTransfer({
      targetCampId: 'camp.a',
      deficits: { wood: 100 },
      capacityRoom: 25,
      sources: [
        { sourceKind: 'camp', sourceId: 'camp.b', stock: { wood: 60 } },
        { sourceKind: 'camp', sourceId: 'camp.c', stock: { wood: 60 } }
      ]
    });
    expect(plan.totalMovedQty).toBe(25);
    expect(plan.filledEntries).toEqual({ wood: 25 });
    expect(plan.fullyCovered).toBe(false);
    expect(plan.remainingMissingTotal).toBe(75);
  });

  it('键归一化（resource.iron → iron）与统一文案常量', () => {
    expect(toLedgerResourceKey('resource.iron')).toBe('iron');
    expect(toLedgerResourceKey('currency.copper')).toBe('copper');
    expect(toLedgerResourceKey('food')).toBe('food');
    const plan = planMultiSourceTransfer({
      deficits: { 'resource.iron': 5 },
      sources: [{ sourceKind: 'camp', sourceId: 'camp.s', stock: { iron: 5 } }]
    });
    expect(plan.filledEntries).toEqual({ iron: 5 });

    expect(CAMP_TRANSPORT_LABELS.dispatch).toBe('一键调度');
    expect(CAMP_TRANSPORT_LABELS.emergencyFood).toBe('紧急调粮');
    expect(CAMP_TRANSPORT_LABELS.emergencyFoodTitle).toBe('紧急军粮调拨');
    expect(resourceLabel('iron')).toBe('铁料');
    expect(resourceLabel('resource.wood')).toBe('木材');
    expect(RESOURCE_LABELS.food).toBe('粮草');
    expect(formatResourceEntries({ wood: 3, iron: 2, copper: 0 })).toBe('木材×3、铁料×2');
  });
});
