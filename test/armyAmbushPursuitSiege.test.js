import { describe, it, expect } from 'vitest';
import {
  ARMY_STRATEGIC_COMMANDS,
  canAmbushInTerrain,
  evaluatePursuitDistance,
  PURSUE_MAX_DISTANCE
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

describe('第 5 批后置：伏兵地形与指令', () => {
  it('只有密林/山地允许伏兵，未知地形拒绝', () => {
    expect(canAmbushInTerrain('forest')).toBe(true);
    expect(canAmbushInTerrain('mountain')).toBe(true);
    expect(canAmbushInTerrain('plain')).toBe(false);
    expect(canAmbushInTerrain('yellowRiver')).toBe(false);
    expect(canAmbushInTerrain(null)).toBe(false);
    expect(canAmbushInTerrain(undefined)).toBe(false);
  });

  it('战略清单含伏兵/追击/攻城', () => {
    const keys = ARMY_STRATEGIC_COMMANDS.map(command => command.key);
    expect(keys).toContain('ambush');
    expect(keys).toContain('pursue');
    expect(keys).toContain('siege');
  });
});

describe('第 5 批后置：追击距离', () => {
  it('恰好 1280 未超限，超过才失败；起点缺失不判失败', () => {
    expect(evaluatePursuitDistance({ x: 0, y: 0 }, { x: 1280, y: 0 })).toMatchObject({
      distance: 1280,
      exceeded: false
    });
    expect(evaluatePursuitDistance({ x: 0, y: 0 }, { x: 1281, y: 0 }).exceeded).toBe(true);
    expect(PURSUE_MAX_DISTANCE).toBe(1280);
    expect(evaluatePursuitDistance(null, { x: 9999, y: 9999 }).exceeded).toBe(false);
  });
});

describe('第 5 批后置：攻城目标校验', () => {
  it('攻城必须有目标；非城池/关隘/要塞被拒绝且不写订单', () => {
    const system = createOrderSystem(() => ({ ok: false, code: 'siegeTargetNotSettlement' }));
    expect(system.issueOrder({ unitId: 'army.player', order: 'siege' }).code).toBe('targetRequired');
    const rejected = system.issueOrder({
      unitId: 'army.player', order: 'siege', target: { nodeId: 'field.1' }
    });
    expect(rejected).toMatchObject({ ok: false, code: 'siegeTargetNotSettlement' });
    expect(system.getUnit('army.player').order).toBeNull();
  });

  it('合法 settlement 目标生成 siege 行军订单', () => {
    const system = createOrderSystem(target => (
      target?.nodeId === 'city.s09'
        ? { ok: true, nodeId: 'city.s09', kind: 'city' }
        : { ok: false, code: 'siegeTargetInvalid' }
    ));
    const result = system.issueOrder({
      unitId: 'army.player', order: 'siege', target: { nodeId: 'city.s09' }
    });
    expect(result.ok).toBe(true);
    expect(result.order.type).toBe('siege');
  });
});
