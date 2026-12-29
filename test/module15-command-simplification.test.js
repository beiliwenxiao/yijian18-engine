/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-22
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * 模块 15 · M15-3 ~ M15-7 核心链单测：
 * - 军团面板军令一级 3 项（出征/运输/扎营）/ 出征二级 5 项（ArmyProject）
 * - 强攻遭遇（assault）：可用 fight、不改变普通围城判定
 * - 劫掠（village/raid）：目标校验 + 产出/声望/冷却
 * - 训练骑兵粮耗口径（cavalry 2.4 倍）
 * - 营地面板政令页（CampBuildPanel 页签 + 回调）
 */
import { describe, it, expect, vi } from 'vitest';
import {
  ARMY_STRATEGIC_COMMANDS,
  ARMY_EXPEDITION_COMMANDS
} from '../src/systems/ArmyProject.js';
import { ArmyOrderSystem } from '../src/systems/ArmyOrderSystem.js';
import { EncounterResolver } from '../src/systems/world/EncounterResolver.js';
import { computeDailyUpkeep } from '../src/systems/FoodLedgerSystem.js';
import { CampBuildPanel } from '../src/ui/CampBuildPanel.js';

const makeNode = (id, overrides = {}) => ({
  id,
  kind: 'junction',
  position: { x: 0, y: 0 },
  ownerFactionId: null,
  ...overrides
});

function makeLayer(nodes = []) {
  const nodeMap = new Map(nodes.map(node => [String(node.id), node]));
  return {
    nodes: nodeMap,
    getNode: id => nodeMap.get(String(id)) || null,
    getOwner: id => nodeMap.get(String(id))?.ownerFactionId ?? null,
    getSnapshot: () => ({ revision: 1, edges: {} }),
    shortestPath: () => ({ ok: false, code: 'unreachable' }),
    resolveTarget: target => target?.nodeId ?? target?.id ?? null
  };
}

function makeResolver(raid = null) {
  return new EncounterResolver({
    combat: { engageRadius: 120, decisionTimeoutMs: 8000 },
    siege: { cityDays: 30, passDays: 14 },
    raid,
    rng: () => 0.5,
    now: () => 1000
  });
}

function makeState(overrides = {}) {
  return {
    id: 'army.player',
    kind: 'army',
    factionId: 'yellow_turban',
    position: { x: 0, y: 0 },
    roster: { count: 30 },
    morale: 70,
    route: { nodeIds: ['a', 'b'], edgeIds: ['e1'], index: 1, progress: 0.9 },
    order: { type: 'move', state: 'executing', target: { nodeId: 'b' } },
    ...overrides
  };
}

describe('模块 15 · 军团军令结构（M15-3）', () => {
  it('一级 3 项：出征/运输/扎营；出征二级 5 项含攻城与围城分叉（伏兵归场景战术）', () => {
    expect(ARMY_STRATEGIC_COMMANDS.map(command => command.key))
      .toEqual(['expedition', 'transport', 'camp']);
    expect(ARMY_EXPEDITION_COMMANDS.map(command => command.key))
      .toEqual(['move', 'attack', 'assault', 'siege', 'raid']);
  });
});

describe('模块 15 · 强攻遭遇（M15-5）', () => {
  it('攻城军令遭遇敌城：assault=true 且 fight 可用（普通行军不可）', () => {
    const resolver = makeResolver();
    const layer = makeLayer([
      makeNode('a'),
      makeNode('b', { kind: 'city', ownerFactionId: 'han_government', position: { x: 0, y: 0 } })
    ]);
    const assaultState = makeState({ order: { type: 'assault', state: 'executing' } });
    const assault = resolver.detect({ state: assaultState, order: assaultState.order, layer, units: [assaultState], day: 2 });
    expect(assault).toMatchObject({ kind: 'city', nodeId: 'b', assault: true });
    expect(assault.available.fight).toBe(true);

    const moveState = makeState({ order: { type: 'move', state: 'executing' } });
    const march = resolver.detect({ state: moveState, order: moveState.order, layer, units: [moveState], day: 2 });
    expect(march.assault).toBe(false);
    expect(march.available.fight).toBe(false);
  });

  it('攻城遭遇可走 resolve(fight) 单回合结算', () => {
    const resolver = makeResolver();
    const layer = makeLayer([
      makeNode('b', { kind: 'city', ownerFactionId: 'han_government', position: { x: 0, y: 0 }, level: 1 })
    ]);
    const state = makeState({
      order: { type: 'assault', state: 'executing' },
      roster: { unitIds: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'], count: 6 }
    });
    const encounter = {
      id: 'enc.assault', unitId: state.id, kind: 'city', nodeId: 'b', edgeId: null,
      assault: true, defenderUnitId: null, defenderFactionId: 'han_government',
      attackerFactionId: state.factionId, day: 2,
      available: { ambush: false, detour: false, fight: true, retreat: true }
    };
    const outcome = resolver.resolve({ encounter, choice: 'fight', layer, state, units: [state], day: 2 });
    expect(outcome.ok).toBe(true);
    expect(outcome.battle).toBeTruthy();
  });
});

describe('模块 15 · 村镇劫掠（M15-5）', () => {
  it('村镇节点仅劫掠军令触发遭遇；普通行军路过不触发', () => {
    const resolver = makeResolver();
    const layer = makeLayer([
      makeNode('a'),
      makeNode('b', {
        kind: 'village', ownerFactionId: 'han_government', position: { x: 0, y: 0 },
        loot: { food: 90, copper: 80, wood: 24, iron: 6 }
      })
    ]);
    const raidState = makeState({ order: { type: 'raid', state: 'executing' } });
    const raidEncounter = resolver.detect({ state: raidState, order: raidState.order, layer, units: [raidState], day: 2 });
    expect(raidEncounter).toMatchObject({ kind: 'village', nodeId: 'b' });

    const marchState = makeState({ order: { type: 'move', state: 'executing' } });
    expect(resolver.detect({ state: marchState, order: marchState.order, layer, units: [marchState], day: 2 })).toBeNull();
  });

  it('resolveRaid：按 lootRatio 折算计产出并携带声望/冷却', () => {
    const resolver = makeResolver({ lootRatio: 0.5, reputationDelta: -5, cooldownDays: 3 });
    const layer = makeLayer([
      makeNode('v', {
        kind: 'village', ownerFactionId: 'han_government',
        loot: { food: 90, copper: 80, wood: 24, iron: 6 }
      })
    ]);
    const outcome = resolver.resolveRaid({
      state: makeState(), encounter: { nodeId: 'v', day: 4 }, layer, day: 4
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.gains).toEqual(expect.arrayContaining([
      { itemId: 'resource.food', quantity: 45 },
      { itemId: 'currency.copper', quantity: 40 },
      { itemId: 'resource.wood', quantity: 12 },
      { itemId: 'resource.iron', quantity: 3 }
    ]));
    expect(outcome.reputationDelta).toBe(-5);
    expect(outcome.cooldownDays).toBe(3);
    expect(outcome.defenderFactionId).toBe('han_government');
  });

  it('劫掠指令目标校验：只认敌/中立村镇，己方村镇拒绝', () => {
    const system = new ArmyOrderSystem({
      now: () => 1000,
      getDay: () => 1,
      resolveRaidTarget: target => {
        if (target?.nodeId === 'v.village') return { ok: true, nodeId: 'v.village', kind: 'village' };
        if (target?.nodeId === 'v.own') return { ok: false, code: 'raidTargetFriendly' };
        return { ok: false, code: 'raidTargetNotVillage' };
      }
    });
    system.registerUnit({ id: 'army.player', kind: 'army', position: { x: 0, y: 0 } });
    expect(system.issueOrder({ unitId: 'army.player', order: 'raid', target: { nodeId: 'c.city' } }).code)
      .toBe('raidTargetNotVillage');
    expect(system.issueOrder({ unitId: 'army.player', order: 'raid', target: { nodeId: 'v.own' } }).code)
      .toBe('raidTargetFriendly');
    const ok = system.issueOrder({ unitId: 'army.player', order: 'raid', target: { nodeId: 'v.village' } });
    expect(ok.ok).toBe(true);
    expect(ok.order.type).toBe('raid');
  });

  it('攻城/围城对本方据点自动转为行军（convertedFrom 保留原指令）', () => {
    const events = [];
    const system = new ArmyOrderSystem({
      now: () => 1000,
      getDay: () => 1,
      resolveSiegeTarget: () => ({ ok: true, nodeId: 'c.own', kind: 'city', friendly: true }),
      onEvent: (event, payload) => events.push({ event, payload })
    });
    system.registerUnit({ id: 'army.player', kind: 'army', position: { x: 0, y: 0 } });
    const result = system.issueOrder({ unitId: 'army.player', order: 'assault', target: { nodeId: 'c.own' } });
    expect(result.ok).toBe(true);
    expect(result.order.type).toBe('move');
    expect(result.convertedFrom).toBe('assault');
    expect(events.find(entry => entry.event === 'army.siegeConverted')?.payload?.convertedFrom).toBe('assault');
  });
});

describe('模块 15 · 训练骑兵粮耗口径（M15-6）', () => {
  it('骑兵 0.2 斗（2 倍步兵）、步兵 0.1 斗日耗（1 粮 = 1 斗 = 10 人日）', () => {
    const upkeep = computeDailyUpkeep({ soldier: 8, cavalry: 2 });
    expect(upkeep).toBeCloseTo(8 * 0.1 + 2 * 0.2, 5);
  });
});

describe('模块 15 · 营地面板政令页（M15-3）', () => {
  function createFakeCtx() {
    return new Proxy({
      canvas: { width: 1280, height: 720 },
      measureText: text => ({ width: String(text).length * 7 }),
      save() {},
      restore() {}
    }, {
      get(target, prop) {
        if (prop in target) return target[prop];
        return () => {};
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      }
    });
  }

  it('页签切到政令并点击行按钮触发 onDecreeAction', () => {
    const onDecreeAction = vi.fn();
    const panel = new CampBuildPanel({
      x: 100,
      y: 100,
      width: 420,
      getSnapshot: () => ({ campReady: false, notReadyText: '先扎营' }),
      getDecreeSnapshot: () => ({
        campReady: true,
        inCamp: true,
        resources: { food: 100, copper: 900, wood: 70, iron: 20 },
        rows: [
          { key: 'craftConvoy', name: '造车', detail: '木材 60', buttonLabel: '制造', disabled: false },
          { key: 'siegeWorkshop', name: '工坊器械', detail: '开发中', buttonLabel: '未开放', disabled: true }
        ],
        footer: '已拥有：运输车 0'
      }),
      onDecreeAction
    });
    const ctx = createFakeCtx();
    panel.open();
    panel.render(ctx);
    const decreeTab = panel._tabRects.find(tab => tab.key === 'decree');
    expect(decreeTab).toBeTruthy();
    panel.handleMouseClick(decreeTab.x + 2, decreeTab.y + 2);
    panel.render(ctx);
    expect(panel._tab).toBe('decree');
    expect(panel._decreeButtons.map(entry => entry.key)).toEqual(['craftConvoy', 'siegeWorkshop']);
    const buildButton = panel._decreeButtons.find(entry => entry.key === 'craftConvoy');
    panel.handleMouseClick(buildButton.x + 2, buildButton.y + 2);
    expect(onDecreeAction).toHaveBeenCalledWith('craftConvoy');
    const locked = panel._decreeButtons.find(entry => entry.key === 'siegeWorkshop');
    panel.handleMouseClick(locked.x + 2, locked.y + 2);
    expect(onDecreeAction).toHaveBeenCalledTimes(1);
  });
});
