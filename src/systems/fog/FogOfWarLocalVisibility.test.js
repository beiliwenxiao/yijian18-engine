/**
 * FogOfWarLocalVisibility.test.js
 * M1 模块 B 实体/预警/光晕显式门控、穿透光圈、雾层挂载与场景装配存档接线测试。
 * 注意：所有 pipeline/minimap 实例均通过原型 + 轻量假对象构造，不触 DOM、不启动游戏场景。
 */

import { describe, it, expect, vi } from 'vitest';
import { FogOfWarSystem } from './FogOfWarSystem.js';
import { SceneRenderPipeline } from '../../core/scene/SceneRenderPipeline.js';
import { ensureSceneFogOfWarAssembly, updateSceneFogOfWar } from '../../core/scene/SceneFogOfWarAssembly.js';
import { SnapshotManager } from '../../core/snapshot/SnapshotManager.js';

const BOUNDS = { left: 0, top: 0, right: 1280, bottom: 1280 };

function makePositioned(x, y) {
  const position = { x, y };
  return {
    x,
    y,
    getComponent: name => (name === 'transform' ? { position } : null)
  };
}

function makeEntity(type, x, y, extra = {}) {
  return { ...makePositioned(x, y), type, ...extra };
}

function createActiveFog() {
  const player = makeEntity('player', 320, 320, { faction: 'player', factionId: 'player_faction' });
  let viewerX = 320;
  const fog = new FogOfWarSystem({
    projectConfig: {
      enabled: true,
      mode: 'visual',
      cellSize: 64,
      updateHz: 10,
      local: { playerRadius: 128 }
    },
    getPlayerEntity: () => player
  });
  fog.activateRegion('R1', BOUNDS);
  fog.registerViewerProvider(() => [{ x: viewerX, y: 320, radius: 128 }]);
  fog.recomputeNow({ snap: true, emitEvents: false });
  return { fog, player, setViewerX: v => { viewerX = v; } };
}

function createPipelineStub(fog, sceneExtra = {}) {
  const pipeline = Object.create(SceneRenderPipeline.prototype);
  const context = { systems: { fogOfWar: fog }, camera: { instance: null }, player: { entity: sceneExtra.playerEntity || null } };
  pipeline.context = context;
  pipeline.scene = {
    context,
    fogOfWarSystem: fog,
    combatSystem: null,
    _sceneTriggerBindings: null,
    minimap: { taskMarkers: [] },
    ...sceneExtra
  };
  pipeline._viewBounds = { left: 0, top: 0, right: 1280, bottom: 1280 };
  pipeline._fogOfWarRenderer = { drawWorldFog: vi.fn() };
  return pipeline;
}

function createStrokeRecordingCtx() {
  const strokeStyles = [];
  const ellipses = [];
  let currentStroke = '';
  const stateStack = [];
  return {
    strokeStyles,
    ellipses,
    get strokeStyle() { return currentStroke; },
    set strokeStyle(v) { currentStroke = v; strokeStyles.push(String(v)); },
    fillStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: false,
    save() { stateStack.push(currentStroke); },
    restore() { currentStroke = stateStack.pop() || ''; },
    beginPath() {},
    ellipse(x, y, rx, ry) { ellipses.push({ x, y, rx, ry }); },
    arc() {},
    stroke() {},
    fill() {},
    translate() {},
    scale() {},
    createRadialGradient() { return { addColorStop() {} }; },
    drawImage() {},
    fillRect() {}
  };
}

describe('FogOfWarSystem M1 查询接口', () => {
  it('isEnemyEntityRenderable 基础版：敌方按格判定，主角/己方/NPC/无位置豁免，off 全放行', () => {
    const { fog, player } = createActiveFog();
    const visibleEnemy = makeEntity('enemy', 320, 320);
    const hiddenEnemy = makeEntity('enemy', 1050, 1050);

    expect(fog.isEnemyEntityRenderable(visibleEnemy)).toBe(true);
    expect(fog.isEnemyEntityRenderable(hiddenEnemy)).toBe(false);
    // 敌方尸体同样按格判定，避免暗区尸堆位置穿帮或活着的敌人反而看不见
    expect(fog.isEnemyEntityRenderable(makeEntity('enemy', 1050, 1050, { isDead: true }))).toBe(false);
    expect(fog.isEnemyEntityRenderable(makeEntity('enemy', 320, 320, { isDead: true }))).toBe(true);

    // 豁免：玩家本人（即使站在视野源外）、己方单位、普通非敌对 NPC、无坐标对象
    player.x = 1050;
    player.getComponent = () => ({ position: { x: 1050, y: 1050 } });
    expect(fog.isEnemyEntityRenderable(player)).toBe(true);
    expect(fog.isEnemyEntityRenderable(makeEntity('ally', 1050, 1050, { faction: 'ally' }))).toBe(true);
    expect(fog.isEnemyEntityRenderable(makeEntity('npc', 1050, 1050, { faction: 'neutral' }))).toBe(true);
    expect(fog.isEnemyEntityRenderable({ type: 'enemy' })).toBe(true);

    // 模式覆盖关闭后全部放行且快照为 null
    fog.setModeOverride('off');
    expect(fog.getLocalFogSnapshot()).toBe(null);
    expect(fog.isEnemyEntityRenderable(hiddenEnemy)).toBe(true);
    fog.setModeOverride('visual');
    expect(fog.getLocalFogSnapshot()).not.toBe(null);

    // debugOverride = 'allExplored' 时全亮，敌方也全部显形
    fog.setDebugOverride('allExplored');
    expect(fog.isEnemyEntityRenderable(hiddenEnemy)).toBe(true);
  });

  it('getLocalFogSnapshot 返回离屏像素缓冲与网格元信息；default off 不激活', () => {
    const { fog } = createActiveFog();
    const snap = fog.getLocalFogSnapshot();
    expect(snap).toBeTruthy();
    expect(snap.cols).toBe(20);
    expect(snap.rows).toBe(20);
    expect(snap.cellSize).toBe(64);
    expect(snap.displayAlpha).toBe(fog.activeGrid.displayAlpha);
    expect(snap.displayRevision).toBe(fog.activeGrid.displayRevision);
    expect(Array.isArray(snap.unexploredColor)).toBe(true);

    const offFog = new FogOfWarSystem({ projectConfig: { enabled: false, mode: 'off' } });
    expect(offFog.getLocalFogSnapshot()).toBe(null);
  });

  it('M1 修复点：displayAlpha 插值收敛后移动视野源，10Hz tick 仍会重算 visible', () => {
    const { fog, setViewerX } = createActiveFog();
    // 推进多个周期让插值完全收敛
    for (let i = 0; i < 20; i += 1) fog.update(0.1);
    expect(fog.isVisible(320, 320)).toBe(true);
    expect(fog.isVisible(700, 320)).toBe(false);

    setViewerX(700);
    fog.update(0.11); // 超过 1/updateHz = 0.1s 节流间隔
    expect(fog.isVisible(700, 320)).toBe(true);
    expect(fog.isVisible(180, 320)).toBe(false); // 旧中心外圈已经不再可见
  });
});

describe('SceneRenderPipeline 迷雾门控与穿透光圈', () => {
  it('_renderFogOfWar 在迷雾激活时绘制雾布并补画穿透光圈，off 时完全短路', () => {
    const { fog } = createActiveFog();
    const drawWorldFog = vi.fn();
    const pipeline = createPipelineStub(fog, {
      currentSceneId: 'S1',
      fogOfWarRenderer: { drawWorldFog },
      minimap: { taskMarkers: [{ x: 1100, y: 1100, sceneId: 'S1' }] }
    });
    pipeline._renderFogOfWar(createStrokeRecordingCtx());
    expect(drawWorldFog).toHaveBeenCalledTimes(1);
    expect(drawWorldFog.mock.calls[0][1]).toBe(pipeline._viewBounds);
    expect(drawWorldFog.mock.calls[0][2]).toBe(fog);

    fog.setModeOverride('off');
    drawWorldFog.mockClear();
    const offCtx = createStrokeRecordingCtx();
    pipeline._renderFogOfWar(offCtx);
    expect(drawWorldFog).not.toHaveBeenCalled();
    expect(offCtx.strokeStyles.length).toBe(0);
  });

  it('_isEntityVisible 在迷雾开启时剔除不可见敌方与不可见掉落物，关闭时恢复原行为', () => {
    const { fog, player } = createActiveFog();
    const pipeline = createPipelineStub(fog, { playerEntity: player });
    const hiddenEnemy = makeEntity('enemy', 1050, 1050);
    const visibleEnemy = makeEntity('enemy', 320, 320);
    const hiddenLoot = { ...makeEntity('loot', 1050, 1050) };
    const visibleLoot = { ...makeEntity('loot', 320, 320) };

    expect(pipeline._isEntityVisible(visibleEnemy)).toBe(true);
    expect(pipeline._isEntityVisible(hiddenEnemy)).toBe(false);
    expect(pipeline._isEntityVisible(player)).toBe(true);
    expect(pipeline._isEntityVisible(hiddenLoot)).toBe(false);
    expect(pipeline._isEntityVisible(visibleLoot)).toBe(true);

    fog.setModeOverride('off');
    expect(pipeline._isEntityVisible(hiddenEnemy)).toBe(true);
    expect(pipeline._isEntityVisible(hiddenLoot)).toBe(true);
  });

  it('telegraph 过滤：不可见敌方预警不画，玩家预警保留，调用后原 Map 完整还原', () => {
    const { fog, player } = createActiveFog();
    const hiddenEnemy = makeEntity('enemy', 1050, 1050);
    const combatSystem = {
      attackTelegraphs: new Map([
        ['boss-a', { attackerRef: hiddenEnemy }],
        ['player-a', { attackerRef: player }]
      ]),
      renderAttackTelegraphs: vi.fn(function renderTelegraphs() {
        combatSystem._renderedKeys = [...combatSystem.attackTelegraphs.keys()];
      })
    };
    const pipeline = createPipelineStub(fog);
    pipeline._renderAttackTelegraphs(combatSystem, {});
    expect(combatSystem._renderedKeys).toEqual(['player-a']);
    expect(combatSystem.attackTelegraphs.size).toBe(2);
  });

  it('掉落物光晕、飘字锚点门控：暗区不发光，玩家自身飘字豁免', () => {
    const { fog, player } = createActiveFog();
    const pipeline = createPipelineStub(fog, { playerEntity: player });
    expect(pipeline._isGlowFogAllowed(1050, 1050)).toBe(false);
    expect(pipeline._isGlowFogAllowed(320, 320)).toBe(true);

    // 允许已探索暗区光晕配置开启后（已探索但当前不可见）允许显示
    fog.activeGrid.revealAreaExplored(1050, 1050, 30); // 只探索不点亮 visible
    expect(fog.isExplored(1050, 1050)).toBe(true);
    expect(fog.isVisible(1050, 1050)).toBe(false);
    fog.config.local.glowInExplored = true;
    expect(pipeline._isGlowFogAllowed(1050, 1050)).toBe(true);
    fog.config.local.glowInExplored = false;
    expect(pipeline._isGlowFogAllowed(1050, 1050)).toBe(false);

    expect(pipeline._isDamageAnchorFogVisible({ x: 1050, y: 1050 })).toBe(false);
    expect(pipeline._isDamageAnchorFogVisible({ x: 1050, y: 1050, entity: player })).toBe(true);
  });

  it('_renderFogPiercingMarkers 画任务金圈穿透；传送点在非战斗且开关开启时穿透，战斗时抑制', () => {
    const { fog } = createActiveFog();
    const combatSystem = { isInCombat: () => false };
    const pipeline = createPipelineStub(fog, {
      currentSceneId: 'S1',
      combatSystem,
      minimap: { taskMarkers: [{ x: 1100, y: 1100, sceneId: 'S1' }, { x: 500, y: 500, sceneId: 'OTHER' }] },
      _sceneTriggerBindings: {
        isCombatActive: () => false,
        getGroundMarkerAnchors: () => [{ x: 1150, y: 1150, radius: 28, kind: 'travel' }]
      }
    });

    // 非迷雾闭包外 ctx 需含 GroundMarkerRenderer 用到的 Canvas 方法
    const ctx1 = createStrokeRecordingCtx();
    pipeline._renderFogPiercingMarkers(ctx1, fog);
    expect(ctx1.strokeStyles.some(s => s.includes('255, 213, 79'))).toBe(true);
    expect(ctx1.strokeStyles.some(s => s.includes('126, 199, 255'))).toBe(true);
    // 仅画当前场景任务点 + 1 个传送点 → ellipse 总数 2（OTHER 场景任务点不画）
    expect(ctx1.ellipses.length).toBe(2);

    // 战斗抑制：任务金圈仍在，传送蓝圈不画
    combatSystem.isInCombat = () => true;
    const ctx2 = createStrokeRecordingCtx();
    pipeline._renderFogPiercingMarkers(ctx2, fog);
    expect(ctx2.strokeStyles.some(s => s.includes('255, 213, 79'))).toBe(true);
    expect(ctx2.strokeStyles.some(s => s.includes('126, 199, 255'))).toBe(false);

    // 开关关闭：战斗外也不穿透传送点
    combatSystem.isInCombat = () => false;
    fog.config.local.teleportMarkerPierce = false;
    const ctx3 = createStrokeRecordingCtx();
    pipeline._renderFogPiercingMarkers(ctx3, fog);
    expect(ctx3.strokeStyles.some(s => s.includes('126, 199, 255'))).toBe(false);
  });
});

describe('SceneFogOfWarAssembly 场景接线与产品存档', () => {
  function buildScene(manager) {
    const player = makeEntity('player', 320, 320, { faction: 'player' });
    const disposers = [];
    const scene = {
      currentSceneId: 'S01',
      gameLoader: {
        runtimeConfigSnapshot: {
          system: { fogOfWar: { enabled: true, mode: 'visual', cellSize: 64, updateHz: 10 } }
        },
        triggerSystem: { fire: vi.fn() }
      },
      context: { player: { entity: player }, systems: {} },
      minimap: {},
      mainBannerSystem: { getPlayerBanner: () => null },
      _worldRegion: { id: 'mainland', bounds: BOUNDS },
      _saveGameService: manager ? { manager } : null,
      sceneRuntime: {
        registerSnapshotProvider: vi.fn(),
        addDisposer: vi.fn(fn => { disposers.push(fn); return fn; })
      },
      _disposers: disposers
    };
    return { scene, player };
  }

  it('斜45度椭圆视野：默认 0.7071 比例下主角横向半径不变、纵向压缩，玩家与大旗均走椭圆', () => {
    const player = makeEntity('player', 352, 352, { faction: 'player' });
    const banner = makeEntity('banner', 992, 352, { faction: 'player' });
    const scene = {
      currentSceneId: 'S01',
      gameLoader: {
        runtimeConfigSnapshot: {
          system: {
            fogOfWar: {
              enabled: true,
              mode: 'visual',
              cellSize: 64,
              updateHz: 10,
              strategic: { enabled: false },
              local: { playerRadius: 224, bannerRadius: 320 }
            }
          }
        },
        triggerSystem: { fire: vi.fn() }
      },
      context: { player: { entity: player }, systems: {} },
      minimap: {},
      mainBannerSystem: { getPlayerBanner: () => banner },
      _worldRegion: { id: 'mainland', bounds: BOUNDS },
      sceneRuntime: { registerSnapshotProvider: vi.fn(), addDisposer: vi.fn() }
    };
    const fog = ensureSceneFogOfWarAssembly(scene);

    // 默认比例 0.7071：玩家 rx=224, ry≈158.4；主将大旗 rx=320, ry≈226.3
    // 1) 同等距离 192px：横向在椭圆内可见，纵向在旧正圆内但在椭圆外不可见且未探索
    expect(fog.isVisible(352 + 192, 352)).toBe(true);   // (544,352) dx=192<224
    expect(fog.isVisible(352, 352 + 192)).toBe(false);  // (352,544) dy=192>158.4
    expect(fog.isExplored(352, 352 + 192)).toBe(false);
    expect(fog.isVisible(352, 352 + 128)).toBe(true);   // (352,480) dy=128<158.4

    // 2) 主将大旗：rx=320, ry≈226.3（192 格中心 dy=192 在椭圆内，dy=256 在椭圆外）
    expect(fog.isVisible(992 + 256, 352)).toBe(true);   // (1248,352) dx=256<320（且远离主角 224 视野）
    expect(fog.isVisible(992, 352 + 256)).toBe(false);  // (992,608) dy=256>226.3（608 为格中心 9*64+32=608）
    expect(fog.isExplored(992, 352 + 256)).toBe(false);
    expect(fog.isVisible(992, 352 + 128)).toBe(true);   // (992,480) dy=128<226.3
  });

  it('visionEllipseYRatio=1 恢复正圆；tactical 伏兵暴露区与 reveal 全亮区同样按椭圆判定', () => {
    // 1) ratio=1 时上一场景纵向点恢复正圆可见
    const fogCircle = new FogOfWarSystem({
      projectConfig: {
        enabled: true, mode: 'visual', cellSize: 64, strategic: { enabled: false },
        local: { playerRadius: 224, visionEllipseYRatio: 1 }
      }
    });
    fogCircle.activateRegion('R', BOUNDS);
    fogCircle.registerViewerProvider(() => [{ x: 352, y: 352, radius: 224 }]);
    fogCircle.recomputeNow({ snap: true, emitEvents: false });
    expect(fogCircle.isVisible(352 + 192, 352)).toBe(true);
    expect(fogCircle.isVisible(352, 352 + 192)).toBe(true);
    expect(fogCircle.isExplored(352, 352 + 192)).toBe(true);

    // 2) tactical 伏兵：rx=400, ry=200（ratio=0.5），空地系数 0.5 → 暴露椭圆 rx=200, ry=100
    const fogTac = new FogOfWarSystem({
      projectConfig: {
        enabled: true, mode: 'tactical', cellSize: 64, strategic: { enabled: false },
        local: { playerRadius: 400, ambushRevealFactorOpen: 0.5, visionEllipseYRatio: 0.5 }
      },
      isForestAt: () => false
    });
    fogTac.activateRegion('R', { left: 0, top: 0, right: 2560, bottom: 2560 });
    fogTac.registerViewerProvider(() => [{ x: 672, y: 672, radius: 400 }]);
    fogTac.recomputeNow({ snap: true, emitEvents: false });

    const makeAmbush = (x, y) => ({ ...makeEntity('enemy', x, y, { faction: 'enemy' }), commandState: { stance: 'ambush' } });
    const ambushX = makeAmbush(672 + 128, 672);
    const ambushY = makeAmbush(672, 672 + 128); // dy=128<ry200 在亮区内但 >暴露ry100
    const ambushYIn = makeAmbush(672, 672 + 64); // dy=64<100
    expect(fogTac.isVisible(672, 672 + 128)).toBe(true); // 亮区椭圆内
    expect(fogTac.isEnemyEntityRenderable(ambushX)).toBe(true);  // dx=128 < 暴露rx200
    expect(fogTac.isEnemyEntityRenderable(ambushY)).toBe(false); // dy=128 > 暴露ry100
    expect(fogTac.isEnemyEntityRenderable(ambushYIn)).toBe(true);

    // 3) revealArea reveal 全亮与 bypassAmbush 也走椭圆：中心 (1600,1600) rx=200, ry=100
    expect(fogTac.executeCommand({ operation: 'revealArea', x: 1600, y: 1600, radius: 200, mode: 'reveal', durationSeconds: 5 })).toBe(true);
    const farAmbushX = makeAmbush(1600 + 160, 1600);
    const farAmbushY = makeAmbush(1600, 1600 + 128);
    expect(fogTac.isVisible(1600 + 160, 1600)).toBe(true);
    expect(fogTac.isEnemyEntityRenderable(farAmbushX)).toBe(true);
    expect(fogTac.isVisible(1600, 1600 + 128)).toBe(false);
    expect(fogTac.isEnemyEntityRenderable(farAmbushY)).toBe(false);
  });

  it('未配置 fogOfWar 的项目零实例零网格零副作用', () => {
    const scene = {
      currentSceneId: 'S01',
      context: { systems: {} }
    };
    expect(ensureSceneFogOfWarAssembly(scene)).toBe(null);
    expect(scene.fogOfWarSystem).toBeUndefined();
  });

  it('装配幂等、注入共享渲染器与小地图 provider，updateSceneFogOfWar 推进网格', () => {
    const manager = new SnapshotManager();
    const { scene } = buildScene(manager);
    const fog1 = ensureSceneFogOfWarAssembly(scene);
    const fog2 = ensureSceneFogOfWarAssembly(scene);
    expect(fog1).toBe(fog2);
    expect(scene.context.systems.fogOfWar).toBe(fog1);
    expect(scene.fogOfWarRenderer).toBeTruthy();
    expect(typeof scene.minimap.fogOfWarProvider).toBe('function');
    expect(scene.minimap.fogOfWarRenderer).toBe(scene.fogOfWarRenderer);
    expect(scene.sceneRuntime.registerSnapshotProvider).toHaveBeenCalledTimes(1);

    expect(fog1.isVisible(320, 320)).toBe(true);
    updateSceneFogOfWar(scene, 0.2); // 重复调用仍保持已探索
    expect(fog1.isExplored(320, 320)).toBe(true);
  });

  it('产品 SaveGameService.manager 路径：新档 snapshot.data.fogOfWar 精确往返且不重复恢复', () => {
    const manager = new SnapshotManager();
    // 注册顺序模拟产品环境：'game' 先注册，'fogOfWar' 由装配后注册
    const gameRestore = vi.fn(() => ({ ok: true }));
    manager.register('game', {
      required: true,
      snapshot: () => ({ marker: 'game-data' }),
      restore: gameRestore
    });

    const { scene } = buildScene(manager);
    const fog = ensureSceneFogOfWarAssembly(scene);
    // 当前 (320,320) 已探索，远处 (1100,1100) 未探索
    expect(fog.isExplored(1100, 1100)).toBe(false);

    const captured = manager.capture({ label: 'manual' });
    expect(captured.ok).toBe(true);
    const snap = captured.snapshot;
    expect(snap.data.fogOfWar).toBeTruthy();
    expect(snap.data.game.marker).toBe('game-data');
    // 确认不是 SDD 包装后的丢失形态：独立成段可 JSON 序列化
    const jsonSnap = JSON.parse(JSON.stringify(snap));

    // 改动当前迷雾状态（揭开全图模拟探索推进），再读档恢复
    fog.activeGrid.revealAllExplored();
    fog.recomputeNow({ snap: true, emitEvents: false });
    expect(fog.isExplored(1100, 1100)).toBe(true);

    const result = manager.restore(jsonSnap);
    expect(result.ok).toBe(true);
    expect(gameRestore).toHaveBeenCalledTimes(1);
    expect(fog.isExplored(1100, 1100)).toBe(false); // 精确回到存档时刻的未探索状态
    expect(fog.isExplored(320, 320)).toBe(true);
  });

  it('旧档缺 fogOfWar 段：仅在确认无该键且读档成功时补一次 restoreState(null) 默认全探索', () => {
    const manager = new SnapshotManager();
    manager.register('game', {
      required: true,
      snapshot: () => ({ marker: 'game-data' }),
      restore: () => ({ ok: true })
    });
    const { scene } = buildScene(manager);
    const fog = ensureSceneFogOfWarAssembly(scene);
    expect(fog.isExplored(1100, 1100)).toBe(false);

    const spyRestoreState = vi.spyOn(fog, 'restoreState');
    // 构造旧档：只有 game 段，没有 fogOfWar 段
    const legacySnapshot = {
      version: snapVersionOf(manager),
      createdAt: Date.now(),
      meta: {},
      data: { game: { marker: 'old-game' } }
    };
    const result = manager.restore(legacySnapshot);
    expect(result.ok).toBe(true);
    // 精确只调用一次 restoreState(null)，默认全探索
    expect(spyRestoreState).toHaveBeenCalledTimes(1);
    expect(spyRestoreState).toHaveBeenCalledWith(null);
    expect(fog.isExplored(1100, 1100)).toBe(true);
  });

  it('读档失败返回 ok:false 时：不额外执行旧档补默认全探索', () => {
    const manager = new SnapshotManager();
    manager.register('game', {
      required: true,
      snapshot: () => ({ marker: 'game-data' }),
      restore: () => ({ ok: false, errors: [{ message: '模拟存档数据损坏' }] })
    });
    const { scene } = buildScene(manager);
    const fog = ensureSceneFogOfWarAssembly(scene);
    const spyRestoreState = vi.spyOn(fog, 'restoreState');
    const result = manager.restore({
      version: 1,
      createdAt: Date.now(),
      meta: {},
      data: { game: { bad: true } }
    });
    expect(result.ok).toBe(false);
    expect(spyRestoreState).not.toHaveBeenCalled();
  });
});

function snapVersionOf(manager) {
  const captured = manager.capture({ label: 'version-probe' });
  return captured.snapshot.version;
}
