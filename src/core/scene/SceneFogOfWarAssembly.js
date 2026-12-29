/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * SceneFogOfWarAssembly.js
 * 局部战争迷雾（M1）场景接线（独立于 SceneGameplaySystemAssembler 大文件，避免与并行改动交叉）：
 * - 从 GameLoader.runtimeConfigSnapshot.system.fogOfWar 与场景 JSON 顶层 fogOfWar 读取并合并配置；
 * - 未配置或 enabled=false 时不创建网格，所有查询短路，现有项目零行为变化；
 * - 注入局部视野源（主角 + 玩家主将大旗 + 系统临时视野源），驱动节流 update(dt)；
 * - 挂接共享 FogOfWarRenderer、Minimap.fogOfWarProvider；
 * - 存档：sceneRuntime SnapshotProvider（checkpoint 用）+ 产品 SaveGameService.manager 的
 *   snapshot.data.fogOfWar 独立段（旧档缺段时仅在确认无 fogOfWar 键时补一次 restoreState(null) 默认全探索）。
 */

import { FogOfWarSystem } from '../../systems/fog/FogOfWarSystem.js';
import { FogOfWarRenderer } from '../../rendering/FogOfWarRenderer.js';

/** 记录已包装过 restore 的 SaveGameService.manager，避免场景重建后重复套娃包装。 */
const wrappedSaveManagers = new WeakMap();

function readProjectFogConfig(scene) {
  return scene?.gameLoader?.runtimeConfigSnapshot?.system?.fogOfWar
    || scene?.gameLoader?.project?.system?.fogOfWar
    || scene?.projectConfig?.system?.fogOfWar
    || null;
}

function readSceneFogConfig(scene) {
  const sceneData = typeof scene?._worldLoadSession?.getSceneData === 'function'
    ? scene._worldLoadSession.getSceneData(scene.currentSceneId)
    : null;
  return sceneData?.fogOfWar
    || scene?.sceneConfig?.fogOfWar
    || scene?.fogOfWarConfig
    || null;
}

function resolveRegionMeta(scene) {
  const region = scene?._worldRegion
    || scene?.context?.world?.region
    || scene?.context?.world?.worldRegion
    || null;
  const bounds = region?.bounds;
  if (bounds && Number.isFinite(bounds.left) && Number.isFinite(bounds.top)
    && Number.isFinite(bounds.right) && Number.isFinite(bounds.bottom)
    && bounds.right > bounds.left && bounds.bottom > bounds.top) {
    return {
      regionId: String(region?.id || scene?.currentSceneId || 'default'),
      worldBounds: {
        left: bounds.left,
        top: bounds.top,
        right: bounds.right,
        bottom: bounds.bottom
      }
    };
  }

  // 无 region.bounds 时（如室内小场景或 region 尚未就绪）：优先用已加载地形包围盒
  const terrains = Array.isArray(scene?._terrains) && scene._terrains.length > 0
    ? scene._terrains
    : (Array.isArray(scene?.context?.world?.terrains) ? scene.context.world.terrains : []);
  if (terrains.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const terrain of terrains) {
      if (!terrain) continue;
      const ox = Number(terrain.worldOffset?.x) || 0;
      const oy = Number(terrain.worldOffset?.y) || 0;
      const w = Number(terrain.basinWidth ?? terrain.worldWidth) || 0;
      const h = Number(terrain.basinHeight ?? terrain.worldHeight) || 0;
      if (!(w > 0 && h > 0)) continue;
      minX = Math.min(minX, ox);
      minY = Math.min(minY, oy);
      maxX = Math.max(maxX, ox + w);
      maxY = Math.max(maxY, oy + h);
    }
    if (Number.isFinite(minX) && maxX > minX && maxY > minY) {
      return {
        regionId: String(region?.id || scene?.currentSceneId || 'default'),
        worldBounds: { left: minX, top: minY, right: maxX, bottom: maxY }
      };
    }
  }

  // 最后兜底：以玩家当前位置为中心的 25600×14400 包围盒（20×20 chunk 标准尺寸）
  const playerPos = (scene?.context?.player?.entity || scene?.playerEntity)?.getComponent?.('transform')?.position;
  const cx = Number.isFinite(playerPos?.x) ? playerPos.x : 0;
  const cy = Number.isFinite(playerPos?.y) ? playerPos.y : 0;
  return {
    regionId: String(region?.id || scene?.currentSceneId || 'default'),
    worldBounds: { left: cx - 12800, top: cy - 7200, right: cx + 12800, bottom: cy + 7200 },
    fallbackBounds: true
  };
}

/** 场景树木 key 启发式（优先认 swayTree 显式声明，其次常见树木命名；排除树桩/原木/木车等非树冠物）。 */
function isTreeDeco(deco) {
  if (!deco) return false;
  if (deco.sway?.preset === 'swayTree' || deco.semanticRole === 'tree') return true;
  const key = typeof deco.key === 'string' ? deco.key : '';
  if (!key) return false;
  if (/stump|log|cart|bridge|wooden/i.test(key)) return false;
  return /tree|pine|bamboo|willow|cypress/i.test(key);
}

/**
 * 构建与场景装饰物同源的 isForestAt(wx, wy) 查询（带 2s 缓存树表，不每帧扫全场景）。
 * 允许场景通过 `scene.isForestAt(wx, wy)` 显式覆盖（剧情林区/测试注入）。
 * 位置无任何树木信息时返回 false，由 FogOfWarSystem 回退空地暴露系数。
 */
export function createSceneForestAtQuery(scene) {
  let cachedPoints = [];
  let lastBuildAt = -Infinity;
  let lastTerrainsRef = null;

  const rebuildPoints = () => {
    const points = [];
    const terrains = Array.isArray(scene?._terrains) && scene._terrains.length > 0
      ? scene._terrains
      : (Array.isArray(scene?.context?.world?.terrains) ? scene.context.world.terrains : []);
    for (const terrain of terrains) {
      if (!Array.isArray(terrain?.decorations)) continue;
      for (const deco of terrain.decorations) {
        if (!isTreeDeco(deco)) continue;
        const x = Number(deco.x);
        const y = Number(deco.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        // 覆盖半径取树冠投影尺度（缺省 w=120 → 54px，最低 48px），与树木躯干周边可藏身区对齐
        const radius = Number(deco.coverRadius) > 0
          ? Number(deco.coverRadius)
          : Math.max(48, (Number(deco.w) || 120) * 0.45);
        points.push({ x, y: y - 18, radius, radiusSq: radius * radius });
      }
    }
    // 场景可选显式覆盖点表（手工配置林区锚点）
    if (Array.isArray(scene?.treeCoverPoints)) {
      for (const item of scene.treeCoverPoints) {
        const x = Number(item?.x);
        const y = Number(item?.y);
        const r = Number(item?.radius) > 0 ? Number(item.radius) : 96;
        if (Number.isFinite(x) && Number.isFinite(y)) {
          points.push({ x, y, radius: r, radiusSq: r * r });
        }
      }
    }
    cachedPoints = points;
  };

  return (wx, wy) => {
    if (typeof scene?.isForestAt === 'function') {
      try { return scene.isForestAt(wx, wy) === true; } catch (_error) { return false; }
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const terrainsRef = scene?._terrains || scene?.context?.world?.terrains || null;
    if (now - lastBuildAt >= 2000 || terrainsRef !== lastTerrainsRef) {
      lastBuildAt = now;
      lastTerrainsRef = terrainsRef;
      rebuildPoints();
    }
    for (let i = 0; i < cachedPoints.length; i += 1) {
      const tree = cachedPoints[i];
      const dx = wx - tree.x;
      const dy = wy - tree.y;
      if (dx * dx + dy * dy <= tree.radiusSq) return true;
    }
    return false;
  };
}

function collectAmbushReleaseUnits(scene, payload) {
  const result = new Set();
  const armyId = payload?.armyId != null ? String(payload.armyId) : null;
  if (!armyId) return [];
  const matches = entity => entity && (
    String(entity.armyId ?? entity.squadMember?.armyId ?? entity.getComponent?.('squadMember')?.armyId ?? '') === armyId
  );

  const commandUnits = scene?.armyCommandFlow?.system?.units || scene?.armyCommandSystem?.units || null;
  if (commandUnits instanceof Map) {
    for (const unit of commandUnits.values()) {
      if (String(unit?.armyId ?? '') === armyId && unit.entity) result.add(unit.entity);
    }
  }
  for (const entity of scene?.enemyEntities || []) {
    if (matches(entity)) result.add(entity);
  }
  return [...result];
}

/** 幂等接入 tactical 战术钩子（回调本身在 mode!=='tactical' 时恒放行，故 visual/off 下零行为差异）。 */
function ensureTacticalHooks(scene, fog) {
  // 1) 相机世界视野同步（供「已被惊动」屏内判定）
  const camera = scene.context?.camera?.instance || scene.camera || null;
  if (camera && typeof camera.getViewBounds === 'function') {
    const bounds = camera.getViewBounds();
    if (bounds) fog.viewBounds = bounds;
  }

  // 2) AISystem 被动索敌守卫（含未来新建控制器）
  const aiSystem = scene.aiSystem || scene.context?.systems?.ai || null;
  if (aiSystem !== fog._hookedAiSystem) {
    if (fog._hookedAiSystem && typeof fog._hookedAiSystem.setPerceiveTargetProvider === 'function') {
      try { fog._hookedAiSystem.setPerceiveTargetProvider(null); } catch (_error) { /* best-effort */ }
    }
    fog._hookedAiSystem = null;
    if (aiSystem && typeof aiSystem.setPerceiveTargetProvider === 'function') {
      aiSystem.setPerceiveTargetProvider((attacker, target) => fog.isEnemyUnitPerceivable(attacker, target));
      fog._hookedAiSystem = aiSystem;
    }
  }

  // 3) CombatSystem 大会战 updateArmyAI 新目标守卫
  const combatSystem = scene.combatSystem || scene.context?.systems?.combat || null;
  if (combatSystem !== fog._hookedCombatSystem) {
    if (fog._hookedCombatSystem
      && fog._hookedCombatSystem.canPerceiveTarget === fog._combatPerceiveProvider) {
      fog._hookedCombatSystem.canPerceiveTarget = fog._prevCombatPerceiveProvider || null;
    }
    fog._hookedCombatSystem = null;
    if (combatSystem) {
      fog._prevCombatPerceiveProvider = combatSystem.canPerceiveTarget || null;
      const provider = (attacker, target) => fog.isEnemyUnitPerceivable(attacker, target);
      combatSystem.canPerceiveTarget = provider;
      fog._combatPerceiveProvider = provider;
      fog._hookedCombatSystem = combatSystem;
    }
  }

  // 4) ArmyCommandSystem.releaseAmbush → onAmbushReleased 链式包裹（保留原回调与 this 绑定）
  const armyCommandSystem = scene.armyCommandFlow?.system || scene.armyCommandSystem || null;
  if (armyCommandSystem !== fog._hookedArmyCommandSystem) {
    if (fog._hookedArmyCommandSystem
      && fog._hookedArmyCommandSystem.onAmbushReleased === fog._wrappedAmbushReleasedHook) {
      fog._hookedArmyCommandSystem.onAmbushReleased = fog._prevAmbushReleasedHook || null;
    }
    fog._hookedArmyCommandSystem = null;
    if (armyCommandSystem) {
      const prev = armyCommandSystem.onAmbushReleased;
      const wrapped = payload => {
        try {
          prev?.call(armyCommandSystem, payload);
        } finally {
          fog.notifyAmbushReleased(payload);
        }
      };
      armyCommandSystem.onAmbushReleased = wrapped;
      fog._prevAmbushReleasedHook = prev;
      fog._wrappedAmbushReleasedHook = wrapped;
      fog._hookedArmyCommandSystem = armyCommandSystem;
    }
  }
}

function clearTacticalHooks(fog) {
  if (fog._hookedAiSystem && typeof fog._hookedAiSystem.setPerceiveTargetProvider === 'function') {
    try { fog._hookedAiSystem.setPerceiveTargetProvider(null); } catch (_error) { /* best-effort */ }
  }
  if (fog._hookedCombatSystem && fog._hookedCombatSystem.canPerceiveTarget === fog._combatPerceiveProvider) {
    fog._hookedCombatSystem.canPerceiveTarget = fog._prevCombatPerceiveProvider || null;
  }
  if (fog._hookedArmyCommandSystem
    && fog._hookedArmyCommandSystem.onAmbushReleased === fog._wrappedAmbushReleasedHook) {
    fog._hookedArmyCommandSystem.onAmbushReleased = fog._prevAmbushReleasedHook || null;
  }
  fog._hookedAiSystem = null;
  fog._hookedCombatSystem = null;
  fog._hookedArmyCommandSystem = null;
}

/** 注入战略情报上下文（玩家/大旗/己方城隘营/己方军团，全部与 WorldMapPanel 数据源同口径）。 */
function ensureStrategicContextWiring(scene, fog) {
  if (!fog._strategicContextBound && typeof fog.setStrategicIntelContext === 'function') {
    fog._strategicContextBound = true;
    fog.setStrategicIntelContext(() => {
      const panel = scene.worldMapPanel || null;
      const providers = panel?._providers || null;
      const playerFactionId = (typeof providers?.getPlayerFactionId === 'function'
        ? providers.getPlayerFactionId()
        : (scene.playerEntity?.faction || scene.playerEntity?.factionId || null)) ?? null;
      const armies = typeof providers?.getArmyStates === 'function'
        ? (providers.getArmyStates() || [])
        : (scene.armyOrderSystem?.listUnits?.() || []);

      // 建筑节点归属口径对齐 WorldMapPanel._refreshLogicNodes（locationStates.factionId 优先）
      const structures = [];
      try {
        const logic = typeof providers?.getWorldLogic === 'function'
          ? providers.getWorldLogic()
          : (scene.worldRouteLayer?.logic || null);
        const nodes = Array.isArray(logic?.nodes) ? logic.nodes : [];
        if (nodes.length > 0) {
          const rawStates = scene.gameLoader?.blackboard?.get?.('locationStates') || [];
          const states = Array.isArray(rawStates) ? rawStates : [];
          for (const node of nodes) {
            if (!node?.position) continue;
            const refId = node.ref?.id != null ? String(node.ref.id) : null;
            const state = refId
              ? states.find(entry => entry && String(entry.id) === refId)
              : (states.find(entry => entry && String(entry?.nodeId || '') === String(node.id)) || null);
            structures.push({
              kind: node.kind || 'junction',
              position: node.position,
              ownerFactionId: state?.factionId || node.ownerFactionId || node.factionId || '',
              factionId: state?.factionId || node.ownerFactionId || node.factionId || ''
            });
          }
        } else if (Array.isArray(panel?._cities)) {
          for (const city of panel._cities) {
            if (city) structures.push({ kind: 'city', position: { x: city.x, y: city.y }, factionId: city.factionId });
          }
        }
      } catch (_error) { /* 建筑源未就绪时返回空列表，不影响主角/大旗/军团视野源 */ }

      const playerBanner = scene.mainBannerSystem?.getPlayerBanner?.() || null;
      const banners = playerBanner ? [playerBanner] : [];
      return { playerFactionId, armies, structures, banners };
    });
  }

  // 面板可能晚于迷雾装配创建：每次幂等补挂 provider（内部已惰性取值）
  const panel = scene.worldMapPanel || null;
  if (panel && typeof panel.fogOfWarProvider !== 'function') {
    panel.fogOfWarProvider = () => scene.fogOfWarSystem || null;
  }
}

function ensureRegionActive(scene, fog) {
  if (!fog.config?.enabled) return;
  const { regionId, worldBounds, fallbackBounds } = resolveRegionMeta(scene);
  const sameRegion = fog.activeRegionId === regionId && fog.activeGrid;
  if (sameRegion) {
    // 之前用过兜底包围盒，现在真实 region.bounds 就绪：切区缓存 explored 后按真实尺寸重建
    const cachedMeta = fog._assemblyRegionBounds;
    const boundsChanged = !cachedMeta
      || cachedMeta.left !== worldBounds.left || cachedMeta.top !== worldBounds.top
      || cachedMeta.right !== worldBounds.right || cachedMeta.bottom !== worldBounds.bottom;
    if (!fallbackBounds && (fog._assemblyUsedFallbackBounds || boundsChanged)) {
      fog.deactivateRegion();
      fog.activateRegion(regionId, worldBounds);
      fog._assemblyRegionBounds = { ...worldBounds };
      fog._assemblyUsedFallbackBounds = fallbackBounds === true;
    }
    return;
  }
  fog.activateRegion(regionId, worldBounds);
  fog._assemblyRegionBounds = { ...worldBounds };
  fog._assemblyUsedFallbackBounds = fallbackBounds === true;
}

function ensureSaveWiring(scene, fog) {
  // 1) 场景级 checkpoint 快照参与者（sceneRuntime.snapshotManager）
  if (!fog._sceneRuntimeSnapshotRegistered && typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
    fog._sceneRuntimeSnapshotRegistered = true;
    scene.sceneRuntime.registerSnapshotProvider('fogOfWar', fog.asSnapshotProvider());
  }

  // 2) 产品存档（SaveGameService.manager）：独立 snapshot.data.fogOfWar 段
  const service = scene._saveGameService || null;
  const manager = service?.manager || null;
  if (!manager || typeof manager.register !== 'function' || fog._saveManagerRef === manager) return;
  fog._saveManagerRef = manager;

  const offProvider = manager.register('fogOfWar', {
    required: false,
    snapshot: () => fog.serializeState(),
    validate: saved => fog.validateSavedState(saved),
    restore: saved => {
      fog.restoreState(saved ?? null);
      return { ok: true };
    }
  });

  if (!wrappedSaveManagers.has(manager) && typeof manager.restore === 'function') {
    const originalRestore = manager.restore;
    const wrappedRestore = function wrappedRestoreWithFog(snapshot) {
      const data = snapshot?.data;
      const hasFogSection = Boolean(data && Object.prototype.hasOwnProperty.call(data, 'fogOfWar'));
      const result = originalRestore.call(this, snapshot);
      // 仅当整份快照确实没有 fogOfWar 段且本次读档成功时才按旧档补默认全探索；
      // 新档有段时由上方 provider.restore 恢复，绝不重复覆盖；失败时框架已回滚也不覆盖。
      if (result?.ok && !hasFogSection) {
        const targetFog = (scene.fogOfWarSystem instanceof FogOfWarSystem ? scene.fogOfWarSystem : null) || fog;
        targetFog.restoreState(null);
      }
      return result;
    };
    manager.restore = wrappedRestore;
    wrappedSaveManagers.set(manager, { originalRestore, wrappedRestore });
  }

  const unregisterDisposer = typeof scene.sceneRuntime?.addDisposer === 'function'
    ? scene.sceneRuntime.addDisposer(() => {
      offProvider?.();
      if (fog._saveManagerRef === manager) fog._saveManagerRef = null;
      const record = wrappedSaveManagers.get(manager);
      if (record && manager.restore === record.wrappedRestore) {
        manager.restore = record.originalRestore;
        wrappedSaveManagers.delete(manager);
      }
    }, 'fogOfWarProductSave')
    : null;
  if (!unregisterDisposer) {
    fog._offProductSaveProvider = offProvider;
  }
}

export function ensureSceneFogOfWarAssembly(scene) {
  if (!scene || typeof scene !== 'object' || scene._disposed === true) return null;
  const existing = scene.fogOfWarSystem;
  const projectFog = readProjectFogConfig(scene);
  const sceneFog = readSceneFogConfig(scene);
  // 未配置任何迷雾且尚未创建实例：零对象、零网格、零存档注册，完全保持原行为
  if (!existing && projectFog == null && sceneFog == null) return null;

  if (existing && typeof existing.isLocalActive === 'function') {
    if (existing._assemblyProjectRef !== projectFog || existing._assemblySceneRef !== sceneFog) {
      existing._assemblyProjectRef = projectFog;
      existing._assemblySceneRef = sceneFog;
      existing.configure({ projectConfig: projectFog || {}, sceneConfig: sceneFog || {} });
    }
    ensureRegionActive(scene, existing);
    ensureTacticalHooks(scene, existing);
    ensureStrategicContextWiring(scene, existing);
    return existing;
  }

  const fog = new FogOfWarSystem({
    projectConfig: projectFog || {},
    getPlayerEntity: () => scene.context?.player?.entity || scene.playerEntity || null,
    getEntityPosition: entityId => {
      const entity = scene.entityStore?.getById?.(entityId)
        || (Array.isArray(scene.entities) ? scene.entities.find(item => item?.id === entityId) : null);
      const pos = entity?.getComponent?.('transform')?.position;
      return pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? { x: pos.x, y: pos.y } : null;
    },
    onEvent: (eventName, payload) => {
      try {
        scene.gameLoader?.triggerSystem?.fire?.(eventName, payload);
      } catch (error) {
        console.warn('[FogOfWar] 触发器事件转发异常:', error?.message || error);
      }
    }
  });
  fog._assemblyProjectRef = projectFog;
  fog._assemblySceneRef = sceneFog;
  fog.configure({ projectConfig: projectFog || {}, sceneConfig: sceneFog || {} });

  // 局部视野源：主角 + 玩家站立主将大旗（临时视野源由系统内部 _tempViewers 自动并入）
  const removeViewerProvider = fog.registerViewerProvider(() => {
    const local = fog.config.local;
    const viewers = [];
    const player = scene.context?.player?.entity || scene.playerEntity || null;
    const playerPos = player?.getComponent?.('transform')?.position;
    if (player && player.active !== false && playerPos && Number.isFinite(playerPos.x) && Number.isFinite(playerPos.y)) {
      viewers.push({ x: playerPos.x, y: playerPos.y, radius: local.playerRadius });
    }
    const banner = scene.mainBannerSystem?.getPlayerBanner?.() || null;
    const bannerPos = banner?.getComponent?.('transform')?.position;
    if (bannerPos && Number.isFinite(bannerPos.x) && Number.isFinite(bannerPos.y)) {
      viewers.push({ x: bannerPos.x, y: bannerPos.y, radius: local.bannerRadius });
    }
    return viewers;
  });

  // M2 战术层数据源：树林隐蔽系数查询（与场景树木装饰物同源）+ 整军解除埋伏实体解析
  fog.setForestAtQuery(createSceneForestAtQuery(scene));
  fog.resolveAmbushUnits = payload => collectAmbushReleaseUnits(scene, payload);

  scene.fogOfWarSystem = fog;
  if (scene.context?.systems) scene.context.systems.fogOfWar = fog;
  if (!scene.fogOfWarRenderer) scene.fogOfWarRenderer = new FogOfWarRenderer();

  const minimap = scene.minimap || scene.context?.ui?.minimap || null;
  if (minimap) {
    if (typeof minimap.fogOfWarProvider !== 'function') {
      minimap.fogOfWarProvider = () => scene.fogOfWarSystem || null;
    }
    if (!minimap.fogOfWarRenderer) minimap.fogOfWarRenderer = scene.fogOfWarRenderer;
  }
  ensureStrategicContextWiring(scene, fog);

  ensureRegionActive(scene, fog);
  ensureSaveWiring(scene, fog);
  ensureTacticalHooks(scene, fog);
  ensureStrategicContextWiring(scene, fog);

  const cleanup = () => {
    clearTacticalHooks(fog);
    removeViewerProvider();
    if (scene.fogOfWarSystem === fog) scene.fogOfWarSystem = null;
    if (scene.context?.systems?.fogOfWar === fog) scene.context.systems.fogOfWar = null;
    fog._offProductSaveProvider?.();
    fog._offProductSaveProvider = null;
    fog.dispose();
  };
  if (typeof scene.sceneRuntime?.addDisposer === 'function') {
    scene.sceneRuntime.addDisposer(cleanup, 'fogOfWarSystem');
  } else if (scene.resourceScope?.track) {
    scene.resourceScope.track(cleanup);
  }
  return fog;
}

/** 场景逻辑帧驱动：确保装配与 region 就绪后推进节流重算（暂停时不推进迷雾时钟）。 */
export function updateSceneFogOfWar(scene, dtSeconds) {
  const fog = ensureSceneFogOfWarAssembly(scene);
  if (!fog) return;
  const paused = scene.isPaused === true || scene.paused === true || scene.gamePaused === true;
  const dt = paused ? 0 : (Number(dtSeconds) || 0);
  fog.update(dt);
}
