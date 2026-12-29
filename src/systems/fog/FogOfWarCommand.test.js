/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * FogOfWarCommand.test.js
 * M4 fogOfWar.command 六种 operation 与临时视野源 Promise 生命周期测试。
 * 按项目纪律：测试文件编写落盘，不自动执行（仅用户明确要求「测试」时才运行）。
 */

import { describe, it, expect, vi } from 'vitest';
import { FogOfWarSystem } from './FogOfWarSystem.js';

const BOUNDS = { left: 0, top: 0, right: 2560, bottom: 2560 };

function makeEntity(id, type, x, y, extra = {}) {
  const position = { x, y };
  const components = {
    transform: { position },
    ...(extra.commandState ? { commandState: extra.commandState } : {})
  };
  return {
    id,
    type,
    x,
    y,
    faction: type === 'enemy' ? 'enemy' : 'player',
    factionId: type === 'enemy' ? 'bandit' : 'player_faction',
    getComponent: name => components[name] || null,
    setPosition(nx, ny) {
      position.x = nx;
      position.y = ny;
      this.x = nx;
      this.y = ny;
    },
    ...extra
  };
}

function createRig(options = {}) {
  const state = {
    vx: 64,
    vy: 64,
    vr: 64
  };
  const entityPositions = options.entityPositions || {};
  const onEvent = vi.fn();
  const fog = new FogOfWarSystem({
    projectConfig: {
      enabled: true,
      mode: options.mode || 'tactical',
      cellSize: 64,
      updateHz: 10,
      local: {
        playerRadius: 200,
        ambushRevealFactorOpen: 0.5,
        ambushRevealFactorForest: 0.3
      },
      strategic: {
        enabled: true,
        playerIntelRadius: 300,
        spotCooldownSeconds: 30
      },
      exploreAreas: options.exploreAreas || []
    },
    getEntityPosition: id => entityPositions[id] || null,
    isForestAt: () => false,
    onEvent
  });
  // 在 activateRegion 之前注册局部视野源（初始点亮左上角 (64,64) 远处），随后 captureBaseline 落基线
  fog.registerViewerProvider(() => [{ x: state.vx, y: state.vy, radius: state.vr }]);
  fog.activateRegion('R1', BOUNDS);
  fog.recomputeNow({ snap: true, emitEvents: false });
  fog.activeGrid.captureBaseline();

  return {
    fog,
    onEvent,
    state,
    entityPositions,
    moveViewer(x, y, r = state.vr) {
      state.vx = x;
      state.vy = y;
      state.vr = r;
      fog.requestImmediateRefresh();
    }
  };
}

describe('FogOfWarSystem M4 executeCommand：revealArea 两种模式与伏兵显形', () => {
  it('explored 只永久点亮 explored 不露伏兵；reveal 限时连伏兵一起显形且到期收回 visible 保留 explored', () => {
    const { fog } = createRig();
    const ambush = makeEntity('amb-1', 'enemy', 960, 960, { commandState: { stance: 'ambush' } });
    const farAmbush = makeEntity('amb-far', 'enemy', 1190, 960, { commandState: { stance: 'ambush' } });
    const nearEdgeAmbush = makeEntity('amb-edge', 'enemy', 1150, 960, { commandState: { stance: 'ambush' } });

    // 前置：该点未探索且伏兵不可见
    expect(fog.isExplored(960, 960)).toBe(false);
    expect(fog.isEnemyEntityRenderable(ambush)).toBe(false);

    // 1) explored 模式：只写 explored，无局部视野源处 visible 仍为 false，伏兵不暴露
    const exploredRet = fog.executeCommand({
      operation: 'revealArea', x: 960, y: 960, radius: 200, mode: 'explored', waitForCompletion: true
    });
    expect(exploredRet).toBe(true); // explored 为瞬时动作，即便 waitForCompletion:true 也直接返回 true
    expect(fog.isExplored(960, 960)).toBe(true);
    expect(fog.isVisible(960, 960)).toBe(false);
    expect(fog.isEnemyEntityRenderable(ambush)).toBe(false);

    // 2) reveal 模式（默认 waitForCompletion:false）：立即返回 true，注册 bypassAmbush 临时源
    const revealRet = fog.executeCommand({
      operation: 'revealArea', x: 960, y: 960, radius: 200, mode: 'reveal', durationSeconds: 5
    });
    expect(revealRet).toBe(true);
    expect(fog.isVisible(960, 960)).toBe(true);
    expect(fog.isEnemyEntityRenderable(ambush)).toBe(true);
    // 距圆心 150px：超过普通暴露系数半径 (200*0.5=100)，但 bypassAmbush 覆盖整个 200px 半径仍显形
    expect(fog.isEnemyEntityRenderable(nearEdgeAmbush)).toBe(true);
    // 距圆心 230px：超出临时源半径，仍潜伏
    expect(fog.isEnemyEntityRenderable(farAmbush)).toBe(false);

    // 3) 持续期内未到期；到期后临时源当帧移除并收回 visible，explored 保留
    fog.update(2.5);
    expect(fog.isVisible(960, 960)).toBe(true);
    fog.update(2.6);
    expect(fog.isVisible(960, 960)).toBe(false);
    expect(fog.isExplored(960, 960)).toBe(true);
    expect(fog.isEnemyEntityRenderable(ambush)).toBe(false);
  });

  it('reveal 默认时长 10s（durationSeconds<=0 回退 10），支持 areaId 中心回退', () => {
    const { fog } = createRig({
      exploreAreas: [{ id: 'camp', label: '山贼营盘', x: 960, y: 960, radius: 150 }]
    });
    // areaId 提供圆心（x/y 未传），params.radius 显式给 80 覆盖配置半径
    expect(fog.executeCommand({ operation: 'revealArea', areaId: 'camp', radius: 80, mode: 'reveal', durationSeconds: 0 })).toBe(true);
    expect(fog.isVisible(960, 960)).toBe(true);
    fog.update(9.5);
    expect(fog.isVisible(960, 960)).toBe(true);
    fog.update(1.0);
    expect(fog.isVisible(960, 960)).toBe(false);

    // 未给 params.radius 时回退 areaId 配置的 radius(150)
    expect(fog.executeCommand({ operation: 'revealArea', areaId: 'camp', mode: 'explored' })).toBe(true);
    expect(fog.isExplored(960 + 120, 960)).toBe(true);
  });

  it('reveal 的 waitForCompletion:true 返回 Promise，到期临时源移除后才 resolve(true)', async () => {
    const { fog } = createRig();
    const pending = fog.executeCommand({
      operation: 'revealArea', x: 960, y: 960, radius: 100, mode: 'reveal', durationSeconds: 2, waitForCompletion: true
    });
    expect(pending && typeof pending.then === 'function').toBe(true);

    let resolvedValue = null;
    let settled = false;
    pending.then(value => {
      settled = true;
      resolvedValue = value;
    });

    await Promise.resolve();
    expect(settled).toBe(false);

    fog.update(1.5);
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(fog.isVisible(960, 960)).toBe(true);

    fog.update(0.6);
    // 结算发生在临时源移除与当帧重算之后：微任务执行时 visible 已收回
    expect(fog.isVisible(960, 960)).toBe(false);
    await pending;
    expect(settled).toBe(true);
    expect(resolvedValue).toBe(true);
  });
});

describe('FogOfWarSystem M4 addTempViewer / removeTempViewer 与 Promise 管理', () => {
  it('跟随实体坐标更新、手动 removeTempViewer 幂等且立即收回并结算 Promise', async () => {
    const positions = { scout1: { x: 300, y: 300 } };
    const { fog } = createRig({ entityPositions: positions });

    const waiting = fog.executeCommand({
      operation: 'addTempViewer',
      viewerId: 'scout-eye',
      followEntityId: 'scout1',
      radius: 80,
      durationSeconds: 10,
      target: 'local',
      waitForCompletion: true
    });
    expect(waiting && typeof waiting.then === 'function').toBe(true);
    expect(fog.isVisible(300, 300)).toBe(true);

    // 跟随实体移动后视野源跟随（跟随不到实体时保持最后坐标）
    positions.scout1 = { x: 700, y: 700 };
    fog.update(0.2);
    expect(fog.isVisible(700, 700)).toBe(true);
    expect(fog.isVisible(300, 300)).toBe(false);
    expect(fog.isExplored(300, 300)).toBe(true);

    // 手动移除立即生效并让 waitForCompletion Promise 结算 resolve(true)
    expect(fog.executeCommand({ operation: 'removeTempViewer', viewerId: 'scout-eye' })).toBe(true);
    expect(fog.isVisible(700, 700)).toBe(false);
    await expect(waiting).resolves.toBe(true);

    // 幂等：重复移除或移除不存在的 viewerId 均返回 true；空 viewerId 返回 false
    expect(fog.executeCommand({ operation: 'removeTempViewer', viewerId: 'scout-eye' })).toBe(true);
    expect(fog.executeCommand({ operation: 'removeTempViewer', viewerId: 'not-exist' })).toBe(true);
    expect(fog.executeCommand({ operation: 'removeTempViewer' })).toBe(false);
    expect(fog.executeCommand({ operation: 'removeTempViewer', viewerId: '' })).toBe(false);
  });

  it('addTempViewer 的 durationSeconds 省略或 <=0 时持续存在直到手动移除，waitForCompletion 立即返回 true', () => {
    const { fog } = createRig();
    expect(fog.executeCommand({ operation: 'addTempViewer', viewerId: 'forever', x: 800, y: 800, radius: 100, durationSeconds: 0, waitForCompletion: true })).toBe(true);
    expect(fog.isVisible(800, 800)).toBe(true);
    fog.update(120);
    expect(fog.isVisible(800, 800)).toBe(true);

    // durationSeconds > 0 但 waitForCompletion:false（默认）立即返回 true
    expect(fog.executeCommand({ operation: 'addTempViewer', viewerId: 'timed', x: 1200, y: 1200, radius: 100, durationSeconds: 1 })).toBe(true);
    fog.update(1.2);
    expect(fog.isVisible(1200, 1200)).toBe(false);
  });

  it('切区 deactivateRegion 与场景销毁 dispose 均清理挂起 Promise 并 resolve(true)', async () => {
    const { fog } = createRig();
    const pRegion = fog.executeCommand({ operation: 'addTempViewer', viewerId: 'v-region', x: 500, y: 500, radius: 60, durationSeconds: 60, waitForCompletion: true });
    fog.deactivateRegion();
    await expect(pRegion).resolves.toBe(true);

    const { fog: fog2 } = createRig();
    const pDispose = fog2.executeCommand({ operation: 'addTempViewer', viewerId: 'v-dispose', x: 500, y: 500, radius: 60, durationSeconds: 60, waitForCompletion: true });
    let settled = false;
    pDispose.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false); // 60s 未到期前不提前结算
    fog2.dispose();
    await expect(pDispose).resolves.toBe(true);
    expect(settled).toBe(true);
  });
});

describe('FogOfWarSystem M4 setGlobalReveal / setMode / resetExplored', () => {
  it('setGlobalReveal 默认不污染 explored 持久位，writeExplored:true 才写入；关闭后立即恢复', () => {
    const { fog } = createRig();
    const ambush = makeEntity('amb-g', 'enemy', 1500, 1500, { commandState: { stance: 'ambush' } });
    expect(fog.isExplored(1500, 1500)).toBe(false);

    expect(fog.executeCommand({ operation: 'setGlobalReveal', enabled: true })).toBe(true);
    expect(fog.isExplored(1500, 1500)).toBe(true);
    expect(fog.isVisible(1500, 1500)).toBe(true);
    expect(fog.isEnemyEntityRenderable(ambush)).toBe(true);
    // 持久数组未被写入
    expect(fog.activeGrid.isExploredAt(1500, 1500)).toBe(false);

    expect(fog.executeCommand({ operation: 'setGlobalReveal', enabled: false })).toBe(true);
    expect(fog.isExplored(1500, 1500)).toBe(false);
    expect(fog.isEnemyEntityRenderable(ambush)).toBe(false);

    // writeExplored:true 永久写入全图 explored
    expect(fog.executeCommand({ operation: 'setGlobalReveal', enabled: true, writeExplored: true })).toBe(true);
    expect(fog.activeGrid.isExploredAt(1500, 1500)).toBe(true);
    expect(fog.executeCommand({ operation: 'setGlobalReveal', enabled: false })).toBe(true);
    expect(fog.isExplored(1500, 1500)).toBe(true);
  });

  it('setMode 使用 fogMode 参数即时切换；场景重进 configure 与读档恢复场景默认 mode', () => {
    const { fog } = createRig({ mode: 'tactical' });
    expect(fog.mode).toBe('tactical');

    expect(fog.executeCommand({ operation: 'setMode', fogMode: 'visual' })).toBe(true);
    expect(fog.mode).toBe('visual');

    expect(fog.executeCommand({ operation: 'setMode', fogMode: 'off' })).toBe(true);
    expect(fog.mode).toBe('off');
    expect(fog.isLocalActive()).toBe(false);
    expect(fog.getLocalFogSnapshot()).toBe(null);

    // 参数名隔离：用 mode 键而非 fogMode 不能设置 setMode
    expect(fog.executeCommand({ operation: 'setMode', mode: 'visual' })).toBe(false);
    expect(fog.executeCommand({ operation: 'setMode', fogMode: 'rainbow' })).toBe(false);
    expect(fog.mode).toBe('off');

    // 场景重进（configure）重置运行时覆盖恢复场景默认 mode
    fog.configure({ projectConfig: { enabled: true, mode: 'tactical' }, sceneConfig: { mode: 'tactical' } });
    expect(fog.mode).toBe('tactical');

    // 读档恢复也重置运行时 mode override
    fog.executeCommand({ operation: 'setMode', fogMode: 'off' });
    expect(fog.mode).toBe('off');
    fog.restoreState(fog.serializeState());
    expect(fog.mode).toBe('tactical');
  });

  it('setMode 可在默认 enabled:false 的场景临时开雾，并随切场景/读档恢复配置默认关闭', () => {
    const { fog } = createRig({ mode: 'off' });
    // 强制模拟项目默认 enabled:false 的出厂状态
    fog.configure({ projectConfig: { enabled: false, mode: 'off' }, sceneConfig: {} });
    expect(fog.isLocalActive()).toBe(false);

    // 项目 enabled:false 时 setMode('visual') 也能真正开启迷雾
    expect(fog.executeCommand({ operation: 'setMode', fogMode: 'visual' })).toBe(true);
    expect(fog.config.enabled).toBe(true);
    expect(fog.mode).toBe('visual');
    expect(fog.isLocalActive()).toBe(true);
    expect(fog.getLocalFogSnapshot()).not.toBe(null);

    // setMode('off') 后回落到配置文件默认开关 false
    expect(fog.executeCommand({ operation: 'setMode', fogMode: 'off' })).toBe(true);
    expect(fog.config.enabled).toBe(false);
    expect(fog.isLocalActive()).toBe(false);

    // 再次开雾后切场景 configure 恢复配置默认关闭
    fog.executeCommand({ operation: 'setMode', fogMode: 'tactical' });
    expect(fog.isLocalActive()).toBe(true);
    fog.configure({ projectConfig: { enabled: false, mode: 'off' }, sceneConfig: {} });
    expect(fog.config.enabled).toBe(false);
    expect(fog.isLocalActive()).toBe(false);

    // 再次开雾后读档也恢复配置默认关闭
    fog.executeCommand({ operation: 'setMode', fogMode: 'tactical' });
    expect(fog.isLocalActive()).toBe(true);
    fog.restoreState(fog.serializeState());
    expect(fog.config.enabled).toBe(false);
    expect(fog.isLocalActive()).toBe(false);
  });

  it('resetExplored 清空 explored 并移除当前 region 的 completedAreaIds、按 clearIntel 清情报快照，之后可重新触发探索', () => {
    const { fog, onEvent, moveViewer } = createRig({
      exploreAreas: [
        { id: 'localA', label: '本区A', x: 960, y: 960, radius: 100, regionId: 'R1' },
        { id: 'wildB', label: '未标区B', x: 1280, y: 1280, radius: 100 },
        { id: 'otherC', label: '他区C', x: 1600, y: 1600, radius: 100, regionId: 'R2' }
      ]
    });
    fog.completedAreaIds.add('localA');
    fog.completedAreaIds.add('wildB');
    fog.completedAreaIds.add('otherC');
    fog._intelSnapshots.set('army1', { unitId: 'army1', x: 100, y: 100, factionId: 'e', aliveCount: 10, orderKind: null, updatedAtSeconds: 0 });
    moveViewer(64, 64, 64);

    expect(fog.executeCommand({ operation: 'resetExplored' })).toBe(true);
    expect(fog.completedAreaIds.has('localA')).toBe(false);
    expect(fog.completedAreaIds.has('wildB')).toBe(false);
    expect(fog.completedAreaIds.has('otherC')).toBe(true); // 非当前 region 保留
    expect(fog._intelSnapshots.size).toBe(0);
    // 当前 viewer 远在 (64,64)，本区A圆内 explored 保持为 0
    expect(fog.isExplored(960, 960)).toBe(false);

    // clearIntel:false 保留情报快照
    fog._intelSnapshots.set('army2', { unitId: 'army2', x: 100, y: 100, factionId: 'e', aliveCount: 10, orderKind: null, updatedAtSeconds: 0 });
    expect(fog.executeCommand({ operation: 'resetExplored', clearIntel: false })).toBe(true);
    expect(fog._intelSnapshots.size).toBe(1);
    onEvent.mockClear();

    // reset 之后重新踏入本区A可再次触发首次探索事件
    moveViewer(960, 960, 80);
    const areaEvents = onEvent.mock.calls.filter(call => call[0] === 'fogOfWar.areaFirstExplored');
    expect(areaEvents.length).toBe(1);
    expect(areaEvents[0][1]).toEqual({ regionId: 'R1', areaId: 'localA', x: 960, y: 960 });
  });
});

describe('FogOfWarSystem M4 参数非法返回 false（不产生悬挂 Promise）', () => {
  it('revealArea / addTempViewer 缺 radius 或 radius<=0 等非法参数一律返回 false', () => {
    const { fog } = createRig();

    expect(fog.executeCommand({ operation: 'revealArea', x: 500, y: 500 })).toBe(false);
    expect(fog.executeCommand({ operation: 'revealArea', x: 500, y: 500, radius: 0 })).toBe(false);
    expect(fog.executeCommand({ operation: 'revealArea', x: 500, y: 500, radius: -10 })).toBe(false);
    expect(fog.executeCommand({ operation: 'revealArea', x: 500, y: 500, radius: NaN })).toBe(false);
    expect(fog.executeCommand({ operation: 'revealArea', radius: 50 })).toBe(false); // 无 x/y 也无有效 areaId
    expect(fog.executeCommand({ operation: 'revealArea', areaId: 'unknown', radius: 50 })).toBe(false);
    // 非法参数即使 waitForCompletion:true 也直接同步返回 false，不给 Promise
    expect(fog.executeCommand({ operation: 'revealArea', x: 500, y: 500, radius: 0, mode: 'reveal', waitForCompletion: true })).toBe(false);

    expect(fog.executeCommand({ operation: 'addTempViewer', radius: 100 })).toBe(false);
    expect(fog.executeCommand({ operation: 'addTempViewer', viewerId: '   ', radius: 100 })).toBe(false);
    expect(fog.executeCommand({ operation: 'addTempViewer', viewerId: 'ok', radius: 0 })).toBe(false);
    expect(fog.executeCommand({ operation: 'addTempViewer', viewerId: 'ok', radius: -5, waitForCompletion: true })).toBe(false);

    expect(fog.executeCommand({ operation: 'setMode' })).toBe(false);
    expect(fog.executeCommand({ operation: 'setMode', fogMode: 'invalid' })).toBe(false);
    expect(fog.executeCommand({ operation: 'unknownOp' })).toBe(false);
    expect(fog.executeCommand({})).toBe(false);
    expect(fog.executeCommand(null)).toBe(false);
  });
});
