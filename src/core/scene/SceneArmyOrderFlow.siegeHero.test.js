/**
 * 围城武将逐日/收尾判定测试（任务包 A 遗留）。
 * 不跑战略 tick，直接验证唯一入口的参数、幂等账与守方主将覆盖。
 */

import { describe, it, expect } from 'vitest';
import { SceneArmyOrderFlow } from './SceneArmyOrderFlow.js';
import { ArmyOrderSystem } from '../../systems/ArmyOrderSystem.js';
import { createSiege } from '../../systems/world/SiegeState.js';

function makeFlow(onHeroCapture) {
  const scene = {
    entityStore: { all: [] },
    gameLoader: { blackboard: { get: () => null, set: () => {} } }
  };
  const system = new ArmyOrderSystem({ now: () => 1000, getDay: () => 10 });
  const flow = new SceneArmyOrderFlow(scene, { system, onHeroCapture, now: () => 1000 });
  system.registerUnit({
    id: 'army.attacker', kind: 'army', factionId: 'yellow_turban',
    position: { x: 0, y: 0 }, manpower: 100, morale: 80,
    commanderHeroId: 'hero.attacker'
  });
  system.registerUnit({
    id: 'city.test', kind: 'city', factionId: 'han',
    position: { x: 100, y: 0 }, manpower: 80, morale: 70,
    commanderHeroId: 'hero.defender'
  });
  const attacker = system.getUnit('army.attacker');
  const siege = createSiege({
    unitId: 'army.attacker', nodeId: 'city.test', kind: 'city', day: 10,
    attackerFactionId: 'yellow_turban', defenderFactionId: 'han'
  });
  return { flow, system, attacker, siege };
}

describe('SceneArmyOrderFlow 围城武将结局', () => {
  it('日常战只允许战死/逃脱；守方在攻方胜局才可被俘', () => {
    const calls = [];
    const { flow, attacker, siege } = makeFlow(payload => {
      calls.push(payload);
      return { ok: true, outcome: 'recovering', status: 'recovering' };
    });
    flow._settleSiegeHeroOutcomes(attacker, siege, { day: 10, phase: 'daily', winner: null });
    expect(calls).toHaveLength(2);
    expect(calls.map(call => call.heroId)).toEqual(['hero.attacker', 'hero.defender']);
    expect(calls.every(call => call.allowCapture === false)).toBe(true);
    expect(calls[1]).toMatchObject({
      loserArmyId: 'city.test', winnerArmyId: 'army.attacker', isCommander: true
    });
    expect(siege.heroOutcomes['hero.defender']).toMatchObject({ outcome: 'recovering', day: 10 });
  });

  it('已判定的武将在后续日期和城破收尾不重复 roll', () => {
    const calls = [];
    const { flow, attacker, siege } = makeFlow(payload => {
      calls.push(payload);
      return { ok: true, outcome: 'captured', status: 'captured' };
    });
    flow._settleSiegeHeroOutcomes(attacker, siege, { day: 10, phase: 'daily', winner: null });
    flow._settleSiegeHeroOutcomes(attacker, siege, { day: 11, phase: 'daily', winner: null });
    flow._settleSiegeHeroOutcomes(attacker, siege, { day: 12, phase: 'final', winner: 'attacker' });
    expect(calls).toHaveLength(2);
    expect(calls[0].resultId).toContain('.day.10');
    expect(calls[1].resultId).toContain('.day.10');
  });

  it('城破收尾允许守方被俘；超时撤围不允许任何一方被俘', () => {
    const calls = [];
    const { flow, attacker, siege } = makeFlow(payload => {
      calls.push(payload);
      return { ok: true, outcome: 'escaped', status: 'recovering' };
    });
    flow._settleSiegeHeroOutcomes(attacker, siege, { day: 40, phase: 'final', winner: 'attacker' });
    expect(calls.find(call => call.heroId === 'hero.defender').allowCapture).toBe(true);

    const second = makeFlow(payload => {
      calls.push(payload);
      return { ok: true, outcome: 'escaped', status: 'recovering' };
    });
    second.flow._settleSiegeHeroOutcomes(second.attacker, second.siege, {
      day: 40, phase: 'final', winner: null
    });
    const timeoutCalls = calls.slice(2);
    expect(timeoutCalls).toHaveLength(2);
    expect(timeoutCalls.every(call => call.allowCapture === false)).toBe(true);
    expect(timeoutCalls[0].resultId).toContain('.final.timeout');
  });

  it('保护标签不写入终结账，后续日期仍可按剧情状态再次检查', () => {
    let calls = 0;
    const { flow, attacker, siege } = makeFlow(() => {
      calls += 1;
      return { ok: true, outcome: 'protected' };
    });
    flow._settleSiegeHeroOutcomes(attacker, siege, { day: 10, winner: null });
    flow._settleSiegeHeroOutcomes(attacker, siege, { day: 11, winner: null });
    expect(calls).toBe(4);
    expect(siege.heroOutcomes).toEqual({});
  });
});
