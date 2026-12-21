import { describe, it, expect } from 'vitest';
import {
  ARMY_STRATEGIC_COMMANDS,
  resolveAmbushCapacity,
  resolveCartHaul,
  AMBUSH_TEN_PER_TREE,
  CART_MIN_MEN,
  CART_MAX_HORSES
} from '../src/systems/ArmyProject.js';
import { ArmyOrderSystem } from '../src/systems/ArmyOrderSystem.js';

function createOrderSystem(resolveSiegeTarget = null) {
  const system = new ArmyOrderSystem({
    now: () => 1000,
    getDay: () => 1,
    resolveSiegeTarget
  });
  system.registerUnit({ id: 'army.player', kind: 'army', position: { x: 0, y: 0 } });
  return system;
}

describe('伏兵容量（2026-12-10 裁定：按场景树木计数）', () => {
  it('1 棵树可埋伏 10 人；容量 = 树数 × 10', () => {
    expect(AMBUSH_TEN_PER_TREE).toBe(10);
    expect(resolveAmbushCapacity(1)).toBe(10);
    expect(resolveAmbushCapacity(100)).toBe(1000);
    expect(resolveAmbushCapacity(0)).toBe(0);
    expect(resolveAmbushCapacity(null)).toBe(0);
    expect(resolveAmbushCapacity(2.9)).toBe(20);
  });

  it('军团军令一级 4 项；出征二级含伏兵/攻城/围城/劫掠；造车迁营地政令、无独立追击', () => {
    const keys = ARMY_STRATEGIC_COMMANDS.map(command => command.key);
    expect(keys).toEqual(['expedition', 'defend', 'transport', 'camp']);
    const expedition = ARMY_STRATEGIC_COMMANDS.find(command => command.key === 'expedition');
    const childKeys = (expedition.children || []).map(command => command.key);
    expect(childKeys).toEqual(['move', 'attack', 'ambush', 'assault', 'siege', 'raid']);
    expect(childKeys).toContain('ambush');
    expect(childKeys).toContain('siege');
    expect(keys).not.toContain('craftConvoy');
    expect(childKeys).not.toContain('pursue');
  });
});

describe('运输车牵引（马优先，人力最少 5 人）', () => {
  it('马 1 匹 100%、2 匹 200%，封顶 2 匹', () => {
    expect(resolveCartHaul({ horses: 1 })).toMatchObject({ canHaul: true, multiplier: 1 });
    expect(resolveCartHaul({ horses: 2 })).toMatchObject({ canHaul: true, multiplier: 2 });
    expect(CART_MAX_HORSES).toBe(2);
    expect(resolveCartHaul({ horses: 5 }).multiplier).toBe(2);
  });

  it('人力：最少 5 人才拉得动；5 人 50%、10 人 100%', () => {
    expect(resolveCartHaul({ men: 4 })).toMatchObject({ canHaul: false, reason: 'notEnoughMen' });
    expect(resolveCartHaul({ men: 5 })).toMatchObject({ canHaul: true, multiplier: 0.5 });
    expect(resolveCartHaul({ men: 7 })).toMatchObject({ canHaul: true, multiplier: 0.7 });
    expect(resolveCartHaul({ men: 10 })).toMatchObject({ canHaul: true, multiplier: 1 });
    expect(resolveCartHaul({ men: 20 }).multiplier).toBe(1);
    expect(CART_MIN_MEN).toBe(5);
  });

  it('无马无人不能拉', () => {
    expect(resolveCartHaul({})).toMatchObject({ canHaul: false, reason: 'notEnoughMen' });
  });
});

describe('攻城目标校验与本方据点转换（2026-12-10 二次裁定）', () => {
  it('攻城必须有目标；非城池/关隘/要塞被拒绝且不写订单', () => {
    const system = createOrderSystem(() => ({ ok: false, code: 'siegeTargetNotSettlement' }));
    expect(system.issueOrder({ unitId: 'army.player', order: 'siege' }).code).toBe('targetRequired');
    const rejected = system.issueOrder({
      unitId: 'army.player', order: 'siege', target: { nodeId: 'field.1' }
    });
    expect(rejected).toMatchObject({ ok: false, code: 'siegeTargetNotSettlement' });
    expect(system.getUnit('army.player').order).toBeNull();
  });

  it('合法敌方 settlement 目标生成 siege 行军订单', () => {
    const system = createOrderSystem(target => (
      target?.nodeId === 'city.s09'
        ? { ok: true, nodeId: 'city.s09', kind: 'city', friendly: false }
        : { ok: false, code: 'siegeTargetInvalid' }
    ));
    const result = system.issueOrder({
      unitId: 'army.player', order: 'siege', target: { nodeId: 'city.s09' }
    });
    expect(result.ok).toBe(true);
    expect(result.order.type).toBe('siege');
  });

  it('向本方据点攻城：自动改写为移动（行军驻防），不视为反叛（2026-12-10 二次裁定）', () => {
    const system = createOrderSystem(target => (
      target?.nodeId === 'city.s10'
        ? { ok: true, nodeId: 'city.s10', kind: 'city', friendly: true }
        : { ok: false, code: 'siegeTargetInvalid' }
    ));
    const events = [];
    system.onEvent = (event, payload) => events.push({ event, payload });

    const result = system.issueOrder({
      unitId: 'army.player', order: 'siege', target: { nodeId: 'city.s10' }
    });
    expect(result.ok).toBe(true);
    expect(result.order.type).toBe('move');
    expect(result.convertedFrom).toBe('siege');
    expect(events.some(entry => entry.event === 'army.siegeConverted')).toBe(true);
    expect(events.some(entry => entry.event === 'army.rebellionConfirmed')).toBe(false);
  });
});
