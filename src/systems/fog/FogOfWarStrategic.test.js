/**
 * FogOfWarStrategic.test.js
 * M3 模块 C 战略情报状态机与存档测试（编写落盘，不自动执行）：
 * - live → snapshot（坐标冻结、兵力快照、约数前缀）→ hidden（超时或未探索）；
 * - 快照寿命/保鲜按逻辑时钟 elapsedSeconds 计算，暂停 update 不推进；
 * - 从未侦察与旧档（explored 全 1 但无快照）初始均 hidden，进入战略情报视野首 tick 立即 live；
 * - 战略情报源只盖 explored 不改局部 visible 网格；
 * - 存档存 ageSeconds，跨实例恢复后续算正确；enemySpotted 仅预留边沿收集接口（不直接发事件）。
 */

import { describe, it, expect, vi } from 'vitest';
import { FogOfWarSystem } from './FogOfWarSystem.js';

const BOUNDS = { left: -2048, top: -2048, right: 8192, bottom: 8192 };

function makeArmyState(id, factionId, x, y, count = 100) {
  return {
    id,
    kind: 'army',
    factionId,
    position: { x, y },
    roster: { unitIds: Array.from({ length: count }, (_, i) => `${id}-${i}`), dead: [] },
    order: { type: 'move', state: 'executing' }
  };
}

function createStrategicRig(overrides = {}) {
  const state = {
    playerX: 0,
    playerY: 0,
    armies: [],
    structures: [],
    banners: [],
    extraViewers: []
  };
  const player = {
    id: 'player',
    type: 'player',
    factionId: 'pf',
    faction: 'pf',
    getComponent: name => (name === 'transform' ? { position: { x: state.playerX, y: state.playerY } } : null)
  };
  const onEvent = vi.fn();
  const fog = new FogOfWarSystem({
    projectConfig: {
      enabled: true,
      mode: overrides.mode || 'visual',
      cellSize: 64,
      updateHz: 10,
      local: { playerRadius: 60 }, // 局部 visible 故意设小，验证战略情报半径大于局部时 explored 仍会盖
      strategic: {
        enabled: true,
        playerIntelRadius: 200,
        bannerIntelRadius: 220,
        armyIntelRadius: 180,
        structureIntelRadius: 250,
        updateHz: 5,
        intelFreshSeconds: 60,
        intelStaleSeconds: 240,
        unexploredMapAlpha: 0.75,
        showStaleCountPrefix: '~',
        showEnemyHiddenCount: false
      }
    },
    getPlayerEntity: () => player,
    onEvent
  });
  fog.activateRegion('main', BOUNDS);
  fog.setStrategicIntelContext(() => ({
    playerFactionId: 'pf',
    armies: state.armies,
    structures: state.structures,
    banners: state.banners
  }));
  // 测试附加独立情报圈辅助（不改玩家圈）
  if (overrides.extraProvider) fog.registerViewerProvider(overrides.extraProvider);

  const viewOf = army => ({ ...fog.getStrategicMarkerView(army, 'pf') });
  return { fog, state, player, onEvent, viewOf };
}

describe('FogOfWarSystem M3 战略情报状态机', () => {
  it('live 跟随实时位置兵力；脱离战略视野后变 snapshot 冻结最后坐标与约数兵力，超时转 hidden', () => {
    const { fog, state, viewOf } = createStrategicRig();
    const own = makeArmyState('own-1', 'pf', 3000, 3000, 120); // 己方前出侦察军团（半径 180）
    const enemy = makeArmyState('enemy-1', 'bandit', 3100, 3000, 150); // 距己方军团 100 ≤ 180 实时被侦察
    state.armies = [own, enemy];

    fog.update(0.21); // 触发首次战略 tick（stamp explored + 快照）
    const v1 = viewOf(enemy);
    expect(v1.mode).toBe('live');
    expect(v1.x).toBe(3100);
    expect(v1.aliveCount).toBe(150);
    expect(v1.canAttack).toBe(true);
    expect(v1.showDetails).toBe(true);

    // live 下位置与兵力实时变化（注意：测试每次重取因返回对象为按 unitId 复用缓存）
    enemy.position.x = 3120;
    enemy.position.y = 3010;
    expect(viewOf(enemy).x).toBe(3120);
    expect(viewOf(enemy).aliveCount).toBe(150);

    // 脱离己方军团战略情报圈（把己方侦察军团拉远，玩家主角在 (0,0) 离 3100 很远）
    own.position.x = 500;
    own.position.y = 500;
    // 脱离后敌方仍在移动（真实坐标到 3400,3000）
    enemy.position.x = 3400;
    enemy.position.y = 3000;
    fog.update(0.21);

    const snap = viewOf(enemy);
    expect(snap.mode).toBe('snapshot');
    expect(snap.x).toBe(3120); // 冻结最后一次 live 坐标，不跟随 army.position 到 3400
    expect(snap.y).toBe(3010);
    expect(snap.aliveCount).toBe(150);
    expect(snap.canAttack).toBe(false);
    expect(snap.showDetails).toBe(false);
    expect(snap.orderKind).toBe('move');
    expect(snap.isStale).toBe(false);

    // 超过 intelFreshSeconds(60)：仍 snapshot 但 isStale = true
    fog.update(61);
    const staleSnap = viewOf(enemy);
    expect(staleSnap.mode).toBe('snapshot');
    expect(staleSnap.isStale).toBe(true);

    // 超过 intelStaleSeconds(240)：变 hidden
    fog.update(180); // 累计约 241.8s
    expect(viewOf(enemy).mode).toBe('hidden');
  });

  it('战略情报源只盖 explored（大地图墨雾），不改变局部 visible 网格', () => {
    const { fog, state } = createStrategicRig();
    // 主角在 (0,0)，局部 visible 半径 60；战略情报半径 playerIntelRadius=200
    // 点 (160, 0) 在战略 200 圈内、局部 visible 60 圈外（且格中心远离 60）
    state.armies = [];
    const beforeExplored = fog.activeGrid.exploredRevision;
    fog.update(0.21);
    expect(fog.activeGrid.exploredRevision).toBeGreaterThanOrEqual(beforeExplored);
    expect(fog.isExplored(160, 0)).toBe(true);  // 战略侦察揭开了大地图探索掩码
    expect(fog.isVisible(160, 0)).toBe(false);  // 但不点亮局部 visible（不在 60px 局部圈内）

    const snap = fog.getExploredFogSnapshot();
    expect(snap).toBeTruthy();
    expect(snap.unexploredMapAlpha).toBe(0.75);
    expect(snap.explored).toBe(fog.activeGrid.explored);
  });

  it('从未被侦察的敌军初始 hidden；旧档（explored 全 1、无 intelSnapshots）仍初始 hidden，靠近后立即 live', () => {
    const { fog, state, viewOf } = createStrategicRig();
    const enemy = makeArmyState('far-enemy', 'bandit', 6000, 6000, 80);
    state.armies = [enemy];
    fog.update(0.21);
    expect(viewOf(enemy).mode).toBe('hidden');

    // 旧档：无 fogOfWar 段恢复 → 全 explored=1，但快照表清空
    fog.restoreState(null);
    expect(fog.isExplored(6000, 6000)).toBe(true);
    expect(viewOf(enemy).mode).toBe('hidden');

    // 主角移动到敌军附近进入战略情报半径（200）内 → 下一查询/首 tick 立即 live
    fog.getPlayerEntity = () => ({
      type: 'player',
      factionId: 'pf',
      getComponent: name => (name === 'transform' ? { position: { x: 5950, y: 6000 } } : null)
    });
    fog.update(0.21);
    expect(viewOf(enemy).mode).toBe('live');
  });

  it('快照点处于未探索区时强制 hidden（即使未超过寿命）', () => {
    const { fog, viewOf } = createStrategicRig();
    const enemy = makeArmyState('sneak', 'bandit', 7000, 7000, 50);
    // 直接塞一条未探索区域的快照（如跨图重置/剧情注入），当前主角在 (0,0) 完全不覆盖
    fog._intelSnapshots.set('sneak', {
      unitId: 'sneak', x: 7000, y: 7000, factionId: 'bandit', aliveCount: 50,
      orderKind: 'move', updatedAtSeconds: fog.elapsedSeconds
    });
    expect(fog.isExplored(7000, 7000)).toBe(false);
    expect(viewOf(enemy).mode).toBe('hidden');
  });

  it('己方军团恒 live；模块 C 未开启（strategic.enabled=false 或 mode=off）时全部 live 且墨雾快照为 null', () => {
    const { fog, state, viewOf } = createStrategicRig();
    const own = makeArmyState('own-far', 'pf', 7000, 7000, 50); // 远超自己的情报半径？己方给自己提供圈，因此仍 live
    const enemy = makeArmyState('enemy-far', 'bandit', 6500, 6500, 50);
    state.armies = [own, enemy];
    expect(viewOf(own).mode).toBe('live');
    expect(viewOf(own).canAttack).toBe(true);

    // 关闭 strategic.enabled
    fog.configure({
      projectConfig: {
        enabled: true,
        mode: 'visual',
        strategic: { enabled: false }
      },
      sceneConfig: {}
    });
    fog.activateRegion('main', BOUNDS);
    expect(fog.isStrategicActive()).toBe(false);
    expect(viewOf(enemy).mode).toBe('live');
    expect(fog.getExploredFogSnapshot()).toBe(null);

    // mode = 'off' 同样关闭战略过滤
    const offRig = createStrategicRig({ mode: 'off' });
    offRig.state.armies = [enemy];
    expect(offRig.viewOf(enemy).mode).toBe('live');
    expect(offRig.fog.getExploredFogSnapshot()).toBe(null);
  });

  it('暂停（dt=0 / 不调用 update）时逻辑时钟不推进，快照年龄不增长', () => {
    const { fog, state, viewOf } = createStrategicRig();
    const own = makeArmyState('own', 'pf', 100, 100, 50);
    const enemy = makeArmyState('en', 'bandit', 150, 100, 50);
    state.armies = [own, enemy];
    // 把玩家主角挪远，只靠己方军团提供战略情报圈
    fog.getPlayerEntity = () => ({
      type: 'player',
      getComponent: name => (name === 'transform' ? { position: { x: -1500, y: -1500 } } : null)
    });
    fog.update(0.21);
    own.position.x = -1000; // 己方侦察军团也撤走（玩家 -1500 离 150 很远）
    fog.update(0.21);
    expect(viewOf(enemy).mode).toBe('snapshot');
    const ageBefore = viewOf(enemy).ageSeconds;
    const clockBefore = fog.elapsedSeconds;

    fog.update(0);    // 暂停
    fog.update(-5);   // 负 dt 忽略
    expect(fog.elapsedSeconds).toBe(clockBefore);
    expect(viewOf(enemy).ageSeconds).toBeCloseTo(ageBefore, 5);

    // 不调用 update（模拟面板打开但场景暂停数分钟）→ 快照不变老、不自动 hidden
    expect(viewOf(enemy).mode).toBe('snapshot');
  });

  it('情报快照存档保存 ageSeconds，跨实例恢复后倒计时续算且不受时钟基准差影响', () => {
    const rig1 = createStrategicRig();
    const enemy = makeArmyState('e-save', 'bandit', 1000, 1000, 120);
    rig1.state.armies = [enemy]; // 玩家主角在 (0,0)，enemy 在 (1000,1000) 不在玩家 200 圈内 → 先把主角挪过去侦察
    rig1.fog.getPlayerEntity = () => ({
      type: 'player',
      factionId: 'pf',
      getComponent: name => (name === 'transform' ? { position: { x: 1000, y: 1000 } } : null)
    });
    rig1.fog.update(0.21); // 点亮快照（此时 age=0）
    expect(rig1.viewOf(enemy).mode).toBe('live');

    // 主角离开（把玩家实体挪到远处），经过 40 逻辑秒 → snapshot age≈40（<60 不 stale）
    rig1.fog.getPlayerEntity = () => ({
      type: 'player',
      factionId: 'pf',
      getComponent: name => (name === 'transform' ? { position: { x: -1500, y: -1500 } } : null)
    });
    rig1.fog.update(40);
    const beforeSave = rig1.viewOf(enemy);
    expect(beforeSave.mode).toBe('snapshot');
    expect(beforeSave.ageSeconds).toBeGreaterThanOrEqual(39.9);
    expect(beforeSave.isStale).toBe(false);

    const saved = JSON.parse(JSON.stringify(rig1.fog.serializeState()));
    expect(saved.intelSnapshots['e-save']).toBeTruthy();
    expect(Number.isFinite(saved.intelSnapshots['e-save'].ageSeconds)).toBe(true);
    expect(saved.intelSnapshots['e-save'].updatedAtSeconds).toBeUndefined(); // 不持久化绝对时钟戳

    // 全新实例 elapsedSeconds 从 0 起步（模拟重开进程后时钟基准不同）
    const rig2 = createStrategicRig();
    rig2.fog.getPlayerEntity = rig1.fog.getPlayerEntity;
    rig2.fog.setStrategicIntelContext(() => ({ playerFactionId: 'pf', armies: [enemy], structures: [], banners: [] }));
    rig2.fog.activateRegion('main', BOUNDS);
    rig2.fog.restoreState(saved);

    const restored = { ...rig2.fog.getStrategicMarkerView(enemy, 'pf') };
    expect(restored.mode).toBe('snapshot');
    expect(restored.x).toBe(1000);
    expect(restored.y).toBe(1000);
    expect(restored.ageSeconds).toBeGreaterThanOrEqual(beforeSave.ageSeconds - 0.01);
    expect(restored.ageSeconds).toBeLessThan(beforeSave.ageSeconds + 1);
    expect(restored.isStale).toBe(false);
    expect(rig2.fog.drainEnemySpottedEdges()).toEqual([]); // 读档不补发 enemySpotted 边沿

    // 再推进 25 秒 → 总年龄约 65 > intelFreshSeconds(60)，变为旧情报但仍 snapshot
    rig2.fog.update(25);
    const aged = { ...rig2.fog.getStrategicMarkerView(enemy, 'pf') };
    expect(aged.mode).toBe('snapshot');
    expect(aged.isStale).toBe(true);
    expect(aged.ageSeconds).toBeGreaterThan(60);
  });

  it('enemySpotted 边沿收集接口：hidden→live 记录一次，消费后清空，重复查询不重复记录', () => {
    const { fog, state, viewOf } = createStrategicRig();
    // 放在主角 (0,0) 的 playerIntelRadius(200) 内：初始查询即被侦察照亮 → 触发 hidden→live 边沿
    const enemy = makeArmyState('edge-e', 'bandit', 80, 60, 30);
    state.armies = [enemy];
    fog.update(0.21);
    viewOf(enemy); // 首次触发一次 hidden→live 边沿
    const firstEdges = fog.drainEnemySpottedEdges();
    expect(firstEdges.length).toBe(1);
    expect(firstEdges[0].unitId).toBe('edge-e');
    expect(fog.drainEnemySpottedEdges()).toEqual([]); // 已消费清空

    // 仍处于视野内重复查询不重复产生边沿
    viewOf(enemy);
    expect(fog.drainEnemySpottedEdges()).toEqual([]);
  });
});
