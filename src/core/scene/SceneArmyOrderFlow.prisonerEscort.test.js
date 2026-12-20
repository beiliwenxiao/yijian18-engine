/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-20
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect, vi } from 'vitest';
import { ArmyOrderSystem } from '../../systems/ArmyOrderSystem.js';
import { WorldRouteLayer } from '../world/WorldRouteLayer.js';
import { SceneArmyOrderFlow } from './SceneArmyOrderFlow.js';

function buildLayer() {
  return new WorldRouteLayer({
    logic: {
      schemaVersion: 1,
      nodes: [
        { id: 'n.a', kind: 'city', position: { x: 0, y: 0 }, ref: { id: 'city.a' } },
        { id: 'n.b', kind: 'city', position: { x: 100, y: 0 }, ref: { id: 'city.b' } },
        { id: 'n.c', kind: 'city', position: { x: 200, y: 100 }, ref: { id: 'city.c' } }
      ],
      edges: [
        { id: 'e.ab', from: 'n.a', to: 'n.b', mode: 'road', cost: 1 },
        { id: 'e.bc', from: 'n.b', to: 'n.c', mode: 'road', cost: 1 }
      ]
    },
    moverFactionId: 'yellow_turban'
  });
}

function makeHarness({ layer = buildLayer(), escort = {}, day = 5 } = {}) {
  let currentDay = day;
  const system = new ArmyOrderSystem({ now: () => 1000, getDay: () => currentDay });
  const calls = { moved: [], arrived: [] };
  const state = {
    escortId: 'escort.1',
    status: 'marching',
    position: { x: 0, y: 0 },
    day,
    destinationCityId: 'city.c',
    ...escort
  };
  system.registerUnit({ id: state.escortId, kind: 'army', position: { ...state.position } });
  const scene = {
    entityStore: { all: [] },
    sceneRuntime: { onFramePhase: () => {} },
    gameLoader: { blackboard: null, getRegistry: () => null },
    armyCommandFlow: null,
    convoySystem: null,
    worldRouteLayer: layer,
    prisonerSystem: {
      config: { escort: { speed: 100, arrivalRadius: 10, banditShare: 0.3 } },
      listEscorts: () => [state],
      moveEscort: (escortId, payload = {}) => {
        calls.moved.push({ escortId, ...payload });
        if (payload.arrived) {
          calls.arrived.push({ escortId, ...payload });
          state.status = 'arrived';
        } else if (payload.position) {
          state.position = { ...payload.position };
        }
        return { escortId, ...payload };
      }
    }
  };
  const flow = new SceneArmyOrderFlow(scene, { system });
  return {
    flow,
    system,
    scene,
    state,
    calls,
    setDay: value => { currentDay = value; }
  };
}

describe('SceneArmyOrderFlow · 押送队沿路网推进', () => {
  it('有路网时逐路点推进：从 A 出发先朝下一节点 B 移动，而非直线指向 C', () => {
    const { flow, calls, state } = makeHarness();
    flow._advancePrisonerEscorts(500); // step = 100 * 0.5 = 50px
    expect(calls.arrived).toHaveLength(0);
    expect(state.position.x).toBeCloseTo(50, 5);
    expect(state.position.y).toBeCloseTo(0, 5);
    expect(calls.moved.at(-1).position).toEqual(state.position);
  });

  it('到达路点后继续沿最短路朝路程终点推进', () => {
    const { flow, state } = makeHarness({ escort: { position: { x: 95, y: 0 } } });
    const before = Math.hypot(200 - 95, 100 - 0);
    flow._advancePrisonerEscorts(100); // step = 10px
    const after = Math.hypot(200 - state.position.x, 100 - state.position.y);
    expect(after).toBeCloseTo(before - 10, 4);
    expect(state.position.x).toBeGreaterThan(95);
    expect(state.position.y).toBeGreaterThan(0);
  });

  it('进入终点 arrivalRadius 后抵达并同步军团单位坐标；已抵达不再移动', () => {
    const { flow, calls, state, system } = makeHarness({ escort: { position: { x: 195, y: 95 } } });
    flow._advancePrisonerEscorts(100);
    expect(calls.arrived).toHaveLength(1);
    expect(calls.arrived[0]).toMatchObject({
      escortId: 'escort.1', arrived: true, day: 5,
      position: { x: 200, y: 100 }
    });
    expect(system.getUnit('escort.1').position).toEqual({ x: 200, y: 100 });
    expect(state.status).toBe('arrived');
    flow._advancePrisonerEscorts(100);
    expect(calls.arrived).toHaveLength(1);
  });

  it('无路网坐标时原地待命：不跨日到达、不移动（D18）', () => {
    const { flow, calls, state, setDay } = makeHarness({ layer: null, day: 5 });
    flow._advancePrisonerEscorts(500);
    flow._advancePrisonerEscorts(500);
    expect(calls.arrived).toHaveLength(0);
    expect(calls.moved).toHaveLength(0);
    expect(state.position).toEqual({ x: 0, y: 0 });
    setDay(6);
    flow._advancePrisonerEscorts(500);
    expect(calls.arrived).toHaveLength(0);
    expect(state.position).toEqual({ x: 0, y: 0 });
  });

  it('路网缺少 shortestPath 时原地待命，不退回直线推进（D18）', () => {
    const layer = {
      getNode: id => (id === 'n.c' ? { id: 'n.c', position: { x: 200, y: 100 } } : null),
      resolveTarget: ({ cityId }) => (cityId === 'city.c' ? 'n.c' : null),
      findNearestNode: () => ({ nodeId: 'n.a' })
    };
    const { flow, state, calls } = makeHarness({ layer });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    flow._advancePrisonerEscorts(500);
    expect(calls.arrived).toHaveLength(0);
    expect(state.position).toEqual({ x: 0, y: 0 });
    // 同一押送队同日停摆只记一次日志
    flow._advancePrisonerEscorts(500);
    flow._advancePrisonerEscorts(500);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it('目的地节点 id 别名（getNode(cityId)/city.xxx）均可解析', () => {
    const baseLayer = buildLayer();
    const layerByCityId = {
      ...baseLayer,
      getNode: id => (id === 'city.a'
        ? { id: 'city.a', position: { x: 0, y: 0 } }
        : baseLayer.getNode(id)),
      resolveTarget: payload => baseLayer.resolveTarget(payload),
      findNearestNode: (...args) => baseLayer.findNearestNode(...args),
      shortestPath: (...args) => baseLayer.shortestPath(...args)
    };
    const { flow, calls } = makeHarness({
      layer: layerByCityId,
      escort: { position: { x: 0, y: 0 }, destinationCityId: 'city.a' }
    });
    flow._advancePrisonerEscorts(100);
    expect(calls.arrived).toHaveLength(1);
  });
});
