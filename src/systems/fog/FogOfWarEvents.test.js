/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * FogOfWarEvents.test.js
 * M4 触发事件测试：
 * - fogOfWar.areaFirstExplored：首次踏入命名圆触发一次、带正确 regionId/areaId/x/y、继续深入不重发、
 *   读档/旧档不补发、未配置普通格不发、resetExplored 后可再次触发；
 * - fogOfWar.enemySpotted：仅非己方战略军团 hidden/snapshot→live 边沿发射、持续 live 不发、
 *   30s 冷却内来回进出不重发、冷却过后再次进出重新发射、读档静默对齐不误发、军团移除清冷却。
 * 按项目纪律：编写落盘，不自动执行。
 */

import { describe, it, expect, vi } from 'vitest';
import {
  FogOfWarSystem,
  FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED,
  FOG_OF_WAR_EVENT_ENEMY_SPOTTED
} from './FogOfWarSystem.js';

const BOUNDS = { left: 0, top: 0, right: 2560, bottom: 2560 };

function makeArmy(id, factionId, x, y) {
  return {
    id,
    kind: 'army',
    factionId,
    position: { x, y },
    roster: { unitIds: ['a', 'b', 'c'], dead: [] },
    order: { type: 'move' }
  };
}

function createAreaRig() {
  const state = { vx: 64, vy: 64, vr: 48 };
  const projectConfig = {
    enabled: true,
    mode: 'tactical',
    cellSize: 64,
    updateHz: 10,
    local: { playerRadius: 48 },
    exploreAreas: [
      // cellSize=64 且 origin=(0,0) 时格中心在 32+64k：(928,928) r=96 精确对应 cols/rows 13..15 的 3×3 格块（中心 864/928/992）
      { id: 'valley', label: '黑风谷', x: 928, y: 928, radius: 96, regionId: 'r1' },
      { id: 'otherRegionArea', label: '他区谷', x: 640, y: 1600, radius: 80, regionId: 'r2' }
    ]
  };
  const makeFresh = () => {
    const spy = vi.fn();
    const fog = new FogOfWarSystem({
      projectConfig,
      onEvent: (name, payload) => spy(name, payload)
    });
    fog.registerViewerProvider(() => [{ x: state.vx, y: state.vy, radius: state.vr }]);
    return { fog, spy };
  };

  const first = makeFresh();
  first.fog.activateRegion('r1', BOUNDS);
  first.fog.recomputeNow({ snap: true, emitEvents: false });
  first.fog.activeGrid.captureBaseline();

  return {
    ...first,
    state,
    projectConfig,
    makeFresh,
    moveViewer(x, y, r = 48) {
      state.vx = x;
      state.vy = y;
      state.vr = r;
      first.fog.requestImmediateRefresh();
    }
  };
}

describe('fogOfWar.areaFirstExplored 首次探索命名区域事件', () => {
  it('踏入命名圆第一格只发一次且带正确 payload；普通格与异 region 圆不发；继续深入不重发', () => {
    const rig = createAreaRig();
    const { fog, spy, moveViewer } = rig;
    expect(spy).not.toHaveBeenCalled();

    // 探索普通格（不在任何未完成命名圆内）不发射
    moveViewer(256, 256, 64);
    expect(spy).not.toHaveBeenCalled();

    // 踏入 valley 圆内第一格：viewer (840,928) r=32 仅盖中格中心 (864,928)（col 12 中心 800 距 40>32 未盖到）
    moveViewer(840, 928, 32);
    const events = spy.mock.calls.filter(call => call[0] === FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED);
    expect(events).toHaveLength(1);
    expect(events[0][1]).toEqual({ regionId: 'r1', areaId: 'valley', x: 928, y: 928 });
    expect(fog.completedAreaIds.has('valley')).toBe(true);

    // 继续深入同区域不再发射
    moveViewer(928, 928, 64);
    moveViewer(992, 928, 32);
    expect(spy.mock.calls.filter(call => call[0] === FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED)).toHaveLength(1);
  });

  it('activateRegion 初始点亮与旧档默认全探索通过 baseline 防误发；读档恢复 completedAreaIds 后不补发', () => {
    const { projectConfig, state } = createAreaRig();

    // 1) 出生点初始视野直接覆盖命名圆：activateRegion 末 captureBaseline，不弹首次探索
    const spawnSpy = vi.fn();
    const spawnFog = new FogOfWarSystem({ projectConfig, onEvent: spawnSpy });
    state.vx = 928;
    state.vy = 928;
    state.vr = 120;
    spawnFog.registerViewerProvider(() => [{ x: state.vx, y: state.vy, radius: state.vr }]);
    spawnFog.activateRegion('r1', BOUNDS);
    expect(spawnSpy).not.toHaveBeenCalled();

    // 2) 旧档 restoreState(null) 全图 explored=1 且基线全 1：后续移动绝不补发历史区域事件
    const legacySpy = vi.fn();
    const legacyFog = new FogOfWarSystem({ projectConfig, onEvent: legacySpy });
    legacyFog.registerViewerProvider(() => [{ x: state.vx, y: state.vy, radius: state.vr }]);
    legacyFog.restoreState(null);
    legacyFog.activateRegion('r1', BOUNDS);
    state.vx = 840;
    state.vy = 928;
    state.vr = 32;
    legacyFog.requestImmediateRefresh();
    expect(legacySpy).not.toHaveBeenCalled();

    // 3) 新档部分探索 → serializeState → 新实例 restoreState → completedAreaIds 恢复且不补发
    const live = createAreaRig();
    live.moveViewer(840, 928, 32); // 触发 valley 一次
    expect(live.spy.mock.calls.filter(c => c[0] === FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED)).toHaveLength(1);
    const saved = JSON.parse(JSON.stringify(live.fog.serializeState()));

    const restoredSpy = vi.fn();
    const restoredFog = new FogOfWarSystem({ projectConfig, onEvent: restoredSpy });
    state.vx = 64;
    state.vy = 64;
    state.vr = 32;
    restoredFog.registerViewerProvider(() => [{ x: state.vx, y: state.vy, radius: state.vr }]);
    restoredFog.activateRegion('r1', BOUNDS);
    restoredFog.restoreState(saved);
    expect(restoredFog.completedAreaIds.has('valley')).toBe(true);

    state.vx = 928;
    state.vy = 928;
    state.vr = 64;
    restoredFog.requestImmediateRefresh();
    expect(restoredSpy.mock.calls.filter(c => c[0] === FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED)).toHaveLength(0);
  });

  it('先落 completedAreaIds 再回调 onEvent（回调内立即 serializeState 已含该区域 ID）', () => {
    let seenCompletedInCallback = false;
    let fogRef = null;
    const fog = new FogOfWarSystem({
      projectConfig: {
        enabled: true,
        mode: 'tactical',
        cellSize: 64,
        exploreAreas: [{ id: 'v1', x: 960, y: 960, radius: 100 }]
      },
      onEvent: () => {
        seenCompletedInCallback = fogRef.serializeState().completedAreaIds.includes('v1');
      }
    });
    fogRef = fog;
    fog.activateRegion('r1', BOUNDS);
    fog.executeCommand({ operation: 'revealArea', x: 960, y: 960, radius: 60, mode: 'explored' });
    expect(seenCompletedInCallback).toBe(true);
  });

  it('resetExplored 清空当前 region 完成记录后可重新触发 areaFirstExplored', () => {
    const rig = createAreaRig();
    rig.moveViewer(840, 928, 32);
    expect(rig.spy.mock.calls.filter(c => c[0] === FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED)).toHaveLength(1);

    // 移回远处安全点后再 reset，避免 reset 当帧脚下圆被立即重盖 explored
    rig.moveViewer(64, 64, 32);
    rig.spy.mockClear();
    rig.fog.executeCommand({ operation: 'resetExplored' });
    expect(rig.spy).not.toHaveBeenCalled();

    rig.moveViewer(840, 928, 32);
    expect(rig.spy.mock.calls.filter(c => c[0] === FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED)).toHaveLength(1);
  });
});

describe('fogOfWar.enemySpotted 战略军团进入情报视野事件', () => {
  function createSpotRig(overrides = {}) {
    const state = {
      playerX: 0,
      playerY: 0,
      armies: []
    };
    const events = [];
    const fog = new FogOfWarSystem({
      projectConfig: {
        enabled: true,
        mode: 'visual',
        cellSize: 64,
        updateHz: 10,
        local: { playerRadius: 60 },
        strategic: {
          enabled: true,
          playerIntelRadius: 200,
          armyIntelRadius: 150,
          structureIntelRadius: 150,
          bannerIntelRadius: 150,
          updateHz: 5,
          intelFreshSeconds: 60,
          intelStaleSeconds: 240,
          spotCooldownSeconds: overrides.spotCooldownSeconds ?? 30
        }
      },
      getPlayerEntity: () => ({ type: 'player', factionId: 'pf', x: state.playerX, y: state.playerY }),
      onEvent: (name, payload) => {
        events.push({ name, payload });
      }
    });
    fog.activateRegion('main', BOUNDS);
    fog.setStrategicIntelContext(() => ({
      playerFactionId: 'pf',
      armies: state.armies,
      structures: [],
      banners: []
    }));
    const spotted = () => events.filter(e => e.name === FOG_OF_WAR_EVENT_ENEMY_SPOTTED);
    return { fog, state, events, spotted };
  }

  it('只在 hidden/snapshot→live 边沿发射；持续 live 不发；30s 冷却内进出不重发；冷却过后再进出可再发', () => {
    const { fog, state, spotted } = createSpotRig();
    const enemy = makeArmy('bandit-1', 'bandit', 1500, 1500);
    const own = makeArmy('own-1', 'pf', 1800, 1800); // 己方放远处，避免其情报圈干扰敌方 hidden/live 切换
    state.armies = [enemy, own];

    // 1) 初始 hidden（距玩家 1500px 远），首次 tick 不发
    fog.update(0.21);
    expect(spotted()).toHaveLength(0);

    // 2) 进入玩家 playerIntelRadius(200) 内 → hidden→live 边沿触发一次（payload 含 unitId/x/y/factionId）
    enemy.position.x = 80;
    enemy.position.y = 60;
    fog.update(0.25); // elapsed = 0.46
    expect(spotted()).toHaveLength(1);
    expect(spotted()[0].payload).toEqual({ unitId: 'bandit-1', x: 80, y: 60, factionId: 'bandit' });
    // 己方军团即使走进主角身边也不会发 enemySpotted（注意：己方在 (10,10) 的 armyIntelRadius 150 不罩住测试点外的敌军位移目标）
    own.position.x = 10;
    own.position.y = 10;
    fog.update(0.21);
    expect(spotted()).toHaveLength(1);
    // 把己方重新放回远处，避免后续脱离 (600,60) 时落入己方 150 半径情报圈
    own.position.x = 1800;
    own.position.y = 1800;

    // 3) 持续处于 live 推进多帧不发
    fog.update(0.5);
    fog.update(0.5);
    expect(spotted()).toHaveLength(1);

    // 4) 掉回 snapshot 并在冷却 30s 内重新进入 live：被冷却拦截不发射
    enemy.position.x = 600; // 脱离玩家 200 视野 → 退为 snapshot
    fog.update(0.25);
    expect(fog.getStrategicMarkerView(enemy, 'pf').mode).toBe('snapshot');
    fog.update(2); // elapsed ≈ 3.71
    enemy.position.x = 100;
    enemy.position.y = 50;
    fog.update(0.25);
    expect(fog.getStrategicMarkerView(enemy, 'pf').mode).toBe('live');
    expect(spotted()).toHaveLength(1); // 冷却内重进不刷屏

    // 5) 持续 live 跨越冷却时间点也不补发（无新边沿）
    fog.update(28); // elapsed ≈ 32.2 > 30.46 冷却线
    expect(spotted()).toHaveLength(1);

    // 6) 冷却过后先脱离到 snapshot/hidden，再次进入 live → 重新发射
    enemy.position.x = 600;
    fog.update(0.25);
    expect(fog.getStrategicMarkerView(enemy, 'pf').mode).toBe('snapshot');
    enemy.position.x = 120;
    enemy.position.y = 0;
    fog.update(0.25);
    expect(spotted()).toHaveLength(2);
    expect(spotted()[1].payload).toEqual({ unitId: 'bandit-1', x: 120, y: 0, factionId: 'bandit' });
  });

  it('读档恢复静默对齐基线不补发 enemySpotted；军团移除后清理冷却记录', () => {
    const { fog, state, spotted } = createSpotRig();
    const enemy = makeArmy('bandit-9', 'bandit', 60, 40);
    state.armies = [enemy];
    fog.update(0.25);
    expect(spotted()).toHaveLength(1);
    const saved = fog.serializeState();

    // 同实例读档：基线对齐 emitEdge:false，且不发射
    fog.restoreState(saved);
    fog.update(0.25);
    expect(spotted()).toHaveLength(1);

    // 移除军团后下一次战略 tick 清理 _spotCooldowns
    state.armies = [];
    fog.update(0.25);
    expect(fog._spotCooldowns.has('bandit-9')).toBe(false);
  });

  it('模块 C 未激活（strategic.enabled=false 或 mode=off）时不发射 enemySpotted', () => {
    const { fog, state, spotted } = createSpotRig();
    const enemy = makeArmy('bandit-x', 'bandit', 50, 50);
    state.armies = [enemy];
    fog.setModeOverride('off');
    fog.update(0.25);
    expect(spotted()).toHaveLength(0);

    fog.setModeOverride(null);
    fog.config.strategic.enabled = false;
    fog.update(0.25);
    expect(spotted()).toHaveLength(0);
  });
});
