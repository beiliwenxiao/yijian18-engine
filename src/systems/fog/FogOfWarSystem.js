/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * FogOfWarSystem.js
 * 战争迷雾（B+C）协调器骨架（M0 范围：数据契约、配置合并、region 网格生命周期、
 * 局部视野源节流重算、命名探索区域首次揭开判定、RLE 存档序列化与旧档兼容恢复）。
 * 后续里程碑扩展：M1 场景视野源与渲染/小地图挂载；M2 伏兵显形与索敌守卫；M3 战略情报快照；M4 触发命令与事件发射接入。
 * 纯逻辑、零 DOM/Canvas 依赖。
 */

import { FogOfWarGrid } from './FogOfWarGrid.js';
import { FOG_RLE_ENCODING, encodeExploredRLE, decodeExploredRLE } from './fogOfWarCodec.js';
import { isFriendlyFactionPair } from '../../core/FactionRules.js';

export const FOG_OF_WAR_SAVE_VERSION = 1;
export const FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED = 'fogOfWar.areaFirstExplored';
export const FOG_OF_WAR_EVENT_ENEMY_SPOTTED = 'fogOfWar.enemySpotted';
const DEFAULT_REVEAL_DURATION_SECONDS = 10;
/** 解除埋伏后的「已被惊动」持续窗口（逻辑秒，暂停不消耗）。 */
export const FOG_AMBUSH_ALERT_SECONDS = 6;

/**
 * 伏兵身份判定（兼容 commandState 组件、entity.command、entity.commandState 三种形态）。
 * @param {Object} entity
 * @returns {boolean}
 */
export function isAmbushEntity(entity) {
  if (!entity) return false;
  return entity.getComponent?.('commandState')?.stance === 'ambush'
    || entity.command?.stance === 'ambush'
    || entity.commandState?.stance === 'ambush';
}

export const FOG_OF_WAR_CONFIG_DEFAULTS = Object.freeze({
  enabled: false,
  mode: 'off', // 'off' | 'visual' | 'tactical'
  cellSize: 64,
  updateHz: 10,
  fadeStep: 0.35,
  unexploredColor: Object.freeze([10, 14, 22]),
  local: Object.freeze({
    playerRadius: 760,
    bannerRadius: 960,
    structureRadius: 700,
    meleeSenseRadius: 140,
    visionEllipseYRatio: 0.7071, // 斜45度地面投影纵向半轴比（ry = rx × 该值，≈sin45°；1=正圆，0.6 对齐营火地面光罩）
    unexploredAlpha: 0.94,
    exploredAlpha: 0.48,
    ambushRevealFactorOpen: 0.55,
    ambushRevealFactorForest: 0.3,
    glowInExplored: false,
    teleportMarkerPierce: true
  }),
  strategic: Object.freeze({
    enabled: true,
    playerIntelRadius: 1200,
    bannerIntelRadius: 1500,
    armyIntelRadius: 900,
    structureIntelRadius: 1500,
    updateHz: 5,
    intelFreshSeconds: 60,
    intelStaleSeconds: 240,
    spotCooldownSeconds: 30,
    unexploredMapAlpha: 0.75,
    showStaleCountPrefix: '~',
    showEnemyHiddenCount: false
  }),
  exploreAreas: Object.freeze([])
});

const VALID_MODES = new Set(['off', 'visual', 'tactical']);
const finite = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function normalizeExploreAreas(value, fallbackRegionId = null) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (!isObject(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const x = Number(item.x);
    const y = Number(item.y);
    const radius = Number(item.radius);
    if (!id || seen.has(id) || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius <= 0) continue;
    seen.add(id);
    out.push({
      id,
      label: typeof item.label === 'string' ? item.label : id,
      x,
      y,
      radius,
      regionId: typeof item.regionId === 'string' && item.regionId.trim()
        ? item.regionId.trim()
        : (fallbackRegionId || null)
    });
  }
  return out;
}

/** 合并项目默认与场景覆盖配置（local/strategic 按键浅合并，exploreAreas 场景显式提供时替换）。 */
export function mergeFogOfWarConfig(projectConfig = {}, sceneConfig = {}) {
  const proj = isObject(projectConfig) ? projectConfig : {};
  const scene = isObject(sceneConfig) ? sceneConfig : {};
  const local = {
    ...FOG_OF_WAR_CONFIG_DEFAULTS.local,
    ...(isObject(proj.local) ? proj.local : {}),
    ...(isObject(scene.local) ? scene.local : {})
  };
  const strategic = {
    ...FOG_OF_WAR_CONFIG_DEFAULTS.strategic,
    ...(isObject(proj.strategic) ? proj.strategic : {}),
    ...(isObject(scene.strategic) ? scene.strategic : {})
  };
  const modeCandidate = scene.mode ?? proj.mode ?? FOG_OF_WAR_CONFIG_DEFAULTS.mode;
  const mode = VALID_MODES.has(modeCandidate) ? modeCandidate : FOG_OF_WAR_CONFIG_DEFAULTS.mode;
  const enabledCandidate = scene.enabled ?? proj.enabled ?? FOG_OF_WAR_CONFIG_DEFAULTS.enabled;
  const cellSizeCandidate = scene.cellSize ?? proj.cellSize ?? FOG_OF_WAR_CONFIG_DEFAULTS.cellSize;
  const updateHzCandidate = scene.updateHz ?? proj.updateHz ?? FOG_OF_WAR_CONFIG_DEFAULTS.updateHz;
  const fadeStepCandidate = scene.fadeStep ?? proj.fadeStep ?? FOG_OF_WAR_CONFIG_DEFAULTS.fadeStep;
  const colorCandidate = scene.unexploredColor ?? proj.unexploredColor ?? FOG_OF_WAR_CONFIG_DEFAULTS.unexploredColor;
  const exploreAreasRaw = Array.isArray(scene.exploreAreas) ? scene.exploreAreas : proj.exploreAreas;

  return {
    enabled: enabledCandidate === true,
    mode,
    cellSize: Math.max(16, Math.min(256, finite(cellSizeCandidate, 64))),
    updateHz: Math.max(1, Math.min(30, finite(updateHzCandidate, 10))),
    fadeStep: Math.max(0.05, Math.min(1, finite(fadeStepCandidate, 0.35))),
    unexploredColor: Array.isArray(colorCandidate) && colorCandidate.length === 3
      ? colorCandidate.map(item => Math.max(0, Math.min(255, Math.round(finite(item, 0)))))
      : [...FOG_OF_WAR_CONFIG_DEFAULTS.unexploredColor],
    local: {
      ...local,
      playerRadius: Math.max(0, finite(local.playerRadius, 760)),
      bannerRadius: Math.max(0, finite(local.bannerRadius, 960)),
      structureRadius: Math.max(0, finite(local.structureRadius, 700)),
      meleeSenseRadius: Math.max(0, finite(local.meleeSenseRadius, 140)),
      unexploredAlpha: Math.max(0, Math.min(1, finite(local.unexploredAlpha, 0.94))),
      exploredAlpha: Math.max(0, Math.min(1, finite(local.exploredAlpha, 0.48))),
      ambushRevealFactorOpen: Math.max(0, Math.min(1, finite(local.ambushRevealFactorOpen, 0.55))),
      ambushRevealFactorForest: Math.max(0, Math.min(1, finite(local.ambushRevealFactorForest, 0.3))),
      glowInExplored: local.glowInExplored === true,
      teleportMarkerPierce: local.teleportMarkerPierce !== false
    },
    strategic: { ...strategic },
    exploreAreas: normalizeExploreAreas(exploreAreasRaw, scene.regionId || proj.regionId || null)
  };
}

export class FogOfWarSystem {
  /**
   * @param {{projectConfig?:Object, onEvent?:Function, getEntityPosition?:Function}} [options]
   */
  constructor(options = {}) {
    this._projectConfig = isObject(options.projectConfig) ? { ...options.projectConfig } : {};
    this.config = mergeFogOfWarConfig(this._projectConfig, {});
    this._baseConfigEnabled = Boolean(this.config.enabled); // 配置文件基准开关（setMode 临时开雾不污染它）
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    this.getEntityPosition = typeof options.getEntityPosition === 'function' ? options.getEntityPosition : null;
    this.getPlayerEntity = typeof options.getPlayerEntity === 'function' ? options.getPlayerEntity : null;
    this.isForestAt = typeof options.isForestAt === 'function' ? options.isForestAt : null;
    this.resolveAmbushUnits = typeof options.resolveAmbushUnits === 'function' ? options.resolveAmbushUnits : null;
    this.viewBounds = null;       // 当前相机世界视野（供「已被惊动」窗口屏内强显判定）
    this._alertedEntities = new Map(); // 已被惊动实体 -> 到期逻辑秒（elapsedSeconds）
    this._queryRevision = 1;      // 查询口径版本号（debug override / globalReveal / 伏兵惊动变化时递增）

    this.activeRegionId = null;
    this.activeGrid = null;

    this._regionCache = new Map();      // regionId -> 编码后的 region 记录（非激活 region 释放 TypedArray 后的缓存）
    this._savedRegions = new Map();     // 读档恢复带来、尚未进入过的新 region 原始记录
    this._activeRegionMeta = null;      // 当前激活网格的 meta，用于读档恢复时核对尺寸

    this.completedAreaIds = new Set();
    this._tempViewers = new Map();      // viewerId -> 临时视野源记录
    this._viewerProviders = new Set();  // 外部视野源收集器：() => Array<{x,y,radius}>
    // M3 战略情报快照（unitId -> { unitId, x, y, factionId, aliveCount, orderKind, updatedAtSeconds }）
    this._intelSnapshots = new Map();
    this._intelViewCache = new Map();   // unitId -> 复用的对外视图对象（按 unitId 覆写，防每帧分配）
    this._liveIntelArmyIds = new Set(); // 上一轮判定为 live 的非己方 unitId（供 enemySpotted 边沿检测）
    this._enemySpottedPending = [];     // 对外 drainEnemySpottedEdges() 待取边沿（保持 M3 接口语义）
    this._enemySpottedEventQueue = [];  // 内部 M4 onEvent 事件队列（独立消费，不争抢 drainEnemySpottedEdges）
    this._spotCooldowns = new Map();    // unitId -> 上次发射 enemySpotted 的 elapsedSeconds（仅运行时）
    this._tempViewerWaiters = new Map(); // viewerId -> Set<resolve>（waitForCompletion:true 的挂起 Promise）
    this._commandViewerSeq = 0;         // revealArea reveal 内部临时源自增序号
    this._strategicContextProvider = null; // () => ({ playerFactionId, armies, structures, banners })
    this._strategicAccumulator = 0;
    this._strategicTickDone = false;

    this.elapsedSeconds = 0;
    this._localAccumulator = 0;
    this._lastViewerHash = -1;
    this._alphaSettled = true;
    this._forceRecompute = true;

    this._legacyDefaultAllExplored = false; // 旧档缺 fogOfWar 段时为 true：新遇 region 默认全探索
    this.debugOverride = 'normal';          // 'normal' | 'allExplored' | 'off'（仅运行时，永不入档）
    this.globalReveal = false;              // 全局临时全亮（仅运行时）
    this._modeOverride = null;              // 运行时模式覆盖（仅运行时，configure/切场景重置）

    this._disposed = false;
  }

  /** 当前生效 mode（含运行时覆盖）。 */
  get mode() {
    return this._modeOverride || this.config.mode;
  }

  /** 局部迷雾/局部视野查询是否激活。 */
  isLocalActive() {
    return Boolean(this.config.enabled) && this.mode !== 'off' && this.debugOverride !== 'off';
  }

  /** 场景装配或切换场景时合并配置；保留已探索持久数据，重置仅当前场景有效的运行时状态。 */
  configure({ projectConfig, sceneConfig } = {}) {
    if (projectConfig !== undefined) this._projectConfig = isObject(projectConfig) ? { ...projectConfig } : {};
    // 始终以项目默认为底合并当前场景覆盖，避免上一场景覆盖残留串入下一场景
    this.config = mergeFogOfWarConfig(this._projectConfig, sceneConfig || {});
    this._baseConfigEnabled = Boolean(this.config.enabled);
    this._modeOverride = null;
    this.globalReveal = false;
    // 临时视野源跨场景不残留（被清理的源同时结算挂起 Promise，防旧触发器永久等待）
    for (const [viewerId, viewer] of this._tempViewers) {
      if (viewer.target === 'local' || viewer.target === 'both') {
        this._tempViewers.delete(viewerId);
        this._settleTempViewerWaiters(viewerId);
      }
    }
    this._alertedEntities.clear();
    this._strategicTickDone = false;
    this._strategicAccumulator = 0;
    this._forceRecompute = true;
    this._lastViewerHash = -1;
    this._queryRevision += 1;
    return this.config;
  }

  /** 立即重算局部视野（伏兵暴露、剧情揭开等当帧生效入口）。 */
  requestImmediateRefresh() {
    if (this._disposed) return;
    this._forceRecompute = true;
    this._lastViewerHash = -1;
    this._queryRevision += 1;
    if (this.activeGrid) this.recomputeNow({ snap: false, emitEvents: true });
  }

  /** 设置调试覆盖档位（'normal' | 'allExplored' | 'off'，仅运行时，不入档）。 */
  setDebugOverride(value) {
    const next = value === 'allExplored' || value === 'off' ? value : 'normal';
    if (this.debugOverride === next) return;
    this.debugOverride = next;
    this._queryRevision += 1;
    this._forceRecompute = true;
    this._lastViewerHash = -1;
    if (this.activeGrid) this.recomputeNow({ snap: true, emitEvents: false });
  }

  /** 设置运行时模式覆盖（'off' | 'visual' | 'tactical' | null 恢复场景配置）。 */
  setModeOverride(mode) {
    const next = mode === null || mode === undefined
      ? null
      : (VALID_MODES.has(mode) ? mode : this._modeOverride);
    if (this._modeOverride === next) return;
    this._modeOverride = next;
    this._queryRevision += 1;
    this._forceRecompute = true;
    this._lastViewerHash = -1;
    if (this.activeGrid) this.recomputeNow({ snap: true, emitEvents: false });
  }

  /** 小地图离屏缓存签名使用的可见性版本号（含 override 变化，纯网格静止时也保持稳定）。 */
  getVisionRevision() {
    return (this._queryRevision * 1048576) + (this.activeGrid ? this.activeGrid.visionRevision : 0);
  }

  /**
   * 注册外部视野源收集器（M1 用于注入主角/大旗/建筑视野源；测试可直接注入）。
   * @param {Function} provider () => Array<{x:number, y:number, radius:number}>
   * @returns {Function} 注销函数
   */
  registerViewerProvider(provider) {
    if (typeof provider !== 'function') return () => {};
    this._viewerProviders.add(provider);
    this._forceRecompute = true;
    return () => {
      if (this._viewerProviders.delete(provider)) this._forceRecompute = true;
    };
  }

  /** 添加临时视野源（基础容器，M4 通过命令暴露给策划）。 */
  addTempViewer({ viewerId, x, y, radius, durationSeconds = 0, followEntityId = null, target = 'both', bypassAmbush = false } = {}) {
    const id = typeof viewerId === 'string' && viewerId.trim() ? viewerId.trim() : '';
    const r = Number(radius);
    if (!id || !Number.isFinite(r) || r <= 0) return { ok: false, code: 'invalidTempViewer' };
    const duration = Number(durationSeconds);
    this._tempViewers.set(id, {
      viewerId: id,
      x: Number.isFinite(Number(x)) ? Number(x) : 0,
      y: Number.isFinite(Number(y)) ? Number(y) : 0,
      radius: r,
      remainingSeconds: Number.isFinite(duration) && duration > 0 ? duration : Infinity,
      followEntityId: followEntityId ? String(followEntityId) : null,
      target: target === 'local' || target === 'strategic' ? target : 'both',
      bypassAmbush: bypassAmbush === true
    });
    this._forceRecompute = true;
    return { ok: true };
  }

  removeTempViewer(viewerId) {
    const key = String(viewerId || '');
    const removed = this._tempViewers.delete(key);
    if (removed) {
      this._forceRecompute = true;
      // 手动结束持续期也视为视野源生命周期结束：当帧重算并结算等待 Promise
      this._settleTempViewerWaiters(key);
      this.requestImmediateRefresh();
    }
    return removed;
  }

  /** 激活 region：切走旧 region 前先编码缓存其 explored 以释放网格内存，随后恢复或新建目标网格。 */
  activateRegion(regionId, worldBounds, { fresh = false } = {}) {
    if (this._disposed) return null;
    const key = String(regionId || 'default');
    if (this.activeRegionId === key && this.activeGrid) {
      // 同 region 重复进入不重建网格，仅确保立即重算
      this._forceRecompute = true;
      this.recomputeNow({ snap: false, emitEvents: false });
      return this.activeGrid;
    }
    if (this.activeRegionId) this.deactivateRegion();

    this.activeRegionId = key;
    const grid = FogOfWarGrid.createForBounds({ regionId: key, bounds: worldBounds || {}, cellSize: this.config.cellSize });
    this.activeGrid = grid;
    this._activeRegionMeta = grid.toMeta();
    this._forceRecompute = true;
    this._lastViewerHash = -1;
    this._localAccumulator = 0;

    // 1. 优先从读档暂存表恢复（仅第一次进入该 region 时），其次从本会话切区编码缓存恢复
    const savedEntry = !fresh ? (this._savedRegions.get(key) || null) : null;
    if (savedEntry || !fresh) this._savedRegions.delete(key);
    const cachedEntry = !fresh && !savedEntry ? (this._regionCache.get(key) || null) : null;
    if (cachedEntry) this._regionCache.delete(key);

    let restored = false;
    if (savedEntry) {
      restored = this._applyRegionEntryToGrid(grid, savedEntry);
    }
    if (!restored && cachedEntry) {
      restored = this._applyRegionEntryToGrid(grid, cachedEntry);
    }
    if (!restored) {
      // 存档/缓存中已有该 region 记录但尺寸不符或 RLE 损坏：安全降级为全探索，绝不黑雾清空玩家既有探索；
      // 只有「fresh 新档」或「从未进入过的新 region」才初始全 0 未探索。
      if (!fresh && (savedEntry || cachedEntry)) {
        grid.revealAllExplored();
      } else if (fresh || !this._legacyDefaultAllExplored) {
        grid.clearExplored();
      } else {
        grid.revealAllExplored();
      }
    }

    // 首次点亮视野（不发探索事件、立即到位透明度），然后把稳态设为基线
    this.recomputeNow({ snap: true, emitEvents: false });
    grid.captureBaseline();
    return grid;
  }

  /** 停用当前 region：编码 explored 入缓存并释放 TypedArray。 */
  deactivateRegion() {
    if (!this.activeGrid || !this.activeRegionId) return;
    const grid = this.activeGrid;
    const key = this.activeRegionId;
    this._regionCache.set(key, this._encodeGridEntry(grid));
    if (this.activeRegionId === key) {
      this.activeGrid = null;
      this.activeRegionId = null;
      this._activeRegionMeta = null;
    }
    // 临时视野源不入档、不跨 region 残留，结束对应持续期等待
    this._settleAllTempViewerWaiters();
    this._tempViewers.clear();
  }

  _encodeGridEntry(grid) {
    return {
      ...grid.toMeta(),
      encoding: FOG_RLE_ENCODING,
      data: encodeExploredRLE(grid.explored)
    };
  }

  _applyRegionEntryToGrid(grid, entry) {
    if (!isObject(entry)) return false;
    if (!grid.matchesMeta(entry)) return false;
    if (entry.encoding !== FOG_RLE_ENCODING || typeof entry.data !== 'string') return false;
    const decoded = decodeExploredRLE(entry.data, grid.size);
    if (!decoded) return false;
    grid.loadExplored(decoded);
    return true;
  }

  /**
   * 逻辑帧更新（暂停时 dt <= 0 直接返回，时钟不前进）。
   */
  update(dtSeconds) {
    if (this._disposed) return;
    const dt = Number(dtSeconds);
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.elapsedSeconds += dt;

    // 「已被惊动」短时标记到期清理（使用逻辑秒，暂停 dt<=0 不推进）
    if (this._alertedEntities.size > 0) {
      let pruned = false;
      for (const [entity, expiresAt] of this._alertedEntities) {
        if (expiresAt <= this.elapsedSeconds) {
          this._alertedEntities.delete(entity);
          pruned = true;
        }
      }
      if (pruned) this._queryRevision += 1;
    }

    // 临时视野源到期自动移除（当帧重算并结算 waitForCompletion Promise）
    if (this._tempViewers.size > 0) {
      const expiredIds = [];
      for (const [viewerId, viewer] of this._tempViewers) {
        if (Number.isFinite(viewer.remainingSeconds)) {
          viewer.remainingSeconds -= dt;
          if (viewer.remainingSeconds <= 0) {
            this._tempViewers.delete(viewerId);
            expiredIds.push(viewerId);
          }
        }
      }
      if (expiredIds.length > 0) {
        this._forceRecompute = true;
        this.requestImmediateRefresh();
        for (const viewerId of expiredIds) this._settleTempViewerWaiters(viewerId);
      }
    }

    if (!this.activeGrid || !this.config.enabled) {
      // 未激活时丢弃待发射事件边沿，避免开启瞬间把旧边沿一次性补发
      if (this._enemySpottedEventQueue.length) this._enemySpottedEventQueue.length = 0;
      return;
    }

    // 战略情报快照 5Hz 节流维护（只在模块 C 生效时运行；首次 tick 必执行）
    if (this.isStrategicActive()) {
      this._strategicAccumulator += dt;
      const strategicInterval = 1 / Math.max(1, Math.min(30, finite(this.config.strategic?.updateHz, 5)));
      if (!this._strategicTickDone || this._strategicAccumulator >= strategicInterval) {
        this._strategicAccumulator = 0;
        this._runStrategicIntelTick();
      }
    }

    // enemySpotted 事件统一在逻辑帧出口消费边沿（未激活模块 C 时直接丢弃不发射）
    this._flushEnemySpottedEvents();

    this._localAccumulator += dt;
    const interval = 1 / this.config.updateHz;
    if (!this._forceRecompute && this._localAccumulator < interval) return;
    this._localAccumulator = 0;

    // 到达节流周期即进入 _runLocalTick：内部按视野源位置哈希决定是否重算 visible，
    // 仅当位置变化、强制刷新或透明度插值未收敛时才做网格计算（修复收敛后移动不重算的问题）。
    this._runLocalTick();
  }

  /** 当前局部三态目标透明度（debug 全亮 / 全局全亮 / off 时目标全 0，不写 explored 数组）。 */
  _localTargetAlphas() {
    const bright = !this.isLocalActive() || this.debugOverride === 'allExplored' || this.globalReveal;
    return {
      unexploredAlpha: bright ? 0 : this.config.local.unexploredAlpha,
      exploredAlpha: bright ? 0 : this.config.local.exploredAlpha
    };
  }

  /** 局部视野纵向半轴比例（斜45度地面投影压缩比，默认 ≈sin45°=0.7071，设 1 为正圆）。 */
  _visionEllipseYRatio() {
    const raw = Number(this.config.local?.visionEllipseYRatio);
    return Number.isFinite(raw) && raw > 0 ? raw : FOG_OF_WAR_CONFIG_DEFAULTS.local.visionEllipseYRatio;
  }

  _resolveViewerRy(explicitRy, radius) {
    const raw = Number(explicitRy);
    return Number.isFinite(raw) && raw > 0 ? raw : radius * this._visionEllipseYRatio();
  }

  _collectLocalViewers() {
    const viewers = [];
    for (const provider of this._viewerProviders) {
      try {
        const list = provider();
        if (Array.isArray(list)) {
          for (const item of list) {
            if (item && Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y)) && Number(item.radius) > 0) {
              const radius = Number(item.radius);
              // 地面视野统一带斜45度椭圆纵向半轴 ry（玩家/大旗/建筑/普通临时视野源一致）
              viewers.push({ x: Number(item.x), y: Number(item.y), radius, ry: this._resolveViewerRy(item.ry, radius) });
            }
          }
        }
      } catch (error) {
        console.warn('[FogOfWar] 视野源收集器执行异常已跳过:', error?.message || error);
      }
    }
    for (const viewer of this._tempViewers.values()) {
      if (viewer.target === 'strategic') continue;
      let x = viewer.x;
      let y = viewer.y;
      if (viewer.followEntityId && this.getEntityPosition) {
        const pos = this.getEntityPosition(viewer.followEntityId);
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
          x = pos.x;
          y = pos.y;
        }
      }
      viewers.push({ x, y, radius: viewer.radius, ry: this._resolveViewerRy(viewer.ry, viewer.radius) });
    }
    return viewers;
  }

  /** FNV-1a 数值散列：视野源坐标量化到 cellSize*0.25，静止微动不触发重算且零字符串分配。 */
  _computeViewerHash(viewers) {
    const quant = this.config.cellSize * 0.25;
    let hash = 2166136261 >>> 0;
    const mix = value => {
      hash ^= (value | 0);
      hash = Math.imul(hash, 16777619) >>> 0;
    };
    mix(viewers.length);
    for (let index = 0; index < viewers.length; index += 1) {
      const item = viewers[index];
      mix(Math.round(item.x / quant));
      mix(Math.round(item.y / quant));
      mix(Math.round(item.radius / quant));
      mix(Math.round((Number.isFinite(item.ry) ? item.ry : item.radius) / quant));
    }
    return hash;
  }

  _runLocalTick() {
    const grid = this.activeGrid;
    if (!grid) return;
    const viewers = this._collectLocalViewers();
    const hash = this._computeViewerHash(viewers);
    const prevHash = this._lastViewerHash;
    const force = this._forceRecompute;
    this._forceRecompute = false;
    this._lastViewerHash = hash;

    if (force || hash !== prevHash || !this._lastTickDone) {
      const prevExploredRevision = grid.exploredRevision;
      grid.recomputeVisible(this.isLocalActive() ? viewers : []);
      this._lastTickDone = true;
      if (grid.exploredRevision !== prevExploredRevision) {
        this._checkExploreAreas();
      }
    }
    this._alphaSettled = !grid.updateDisplayAlpha({
      ...this._localTargetAlphas(),
      fadeStep: this.config.fadeStep,
      snap: false
    });
  }

  /** 立即执行一次局部网格重算（读档/切区域/关键动作调用）。 */
  recomputeNow({ snap = true, emitEvents = true } = {}) {
    const grid = this.activeGrid;
    if (!grid) return;
    this._forceRecompute = false;
    const viewers = this._collectLocalViewers();
    this._lastViewerHash = this._computeViewerHash(viewers);
    grid.recomputeVisible(this.isLocalActive() ? viewers : []);
    this._lastTickDone = true;
    this._alphaSettled = !grid.updateDisplayAlpha({
      ...this._localTargetAlphas(),
      fadeStep: 1,
      snap
    });
    if (emitEvents) this._checkExploreAreas();
  }

  _checkExploreAreas() {
    if (!this.activeGrid || !this.activeRegionId) return;
    const areas = this.config.exploreAreas;
    if (!Array.isArray(areas) || areas.length === 0) return;
    for (const area of areas) {
      if (this.completedAreaIds.has(area.id)) continue;
      if (area.regionId && area.regionId !== this.activeRegionId) continue;
      if (this.activeGrid.hasNewlyExploredInCircle(area.x, area.y, area.radius)) {
        // 先落防重集合再发事件，保证任何重入/立即存档都不会二次触发
        this.completedAreaIds.add(area.id);
        if (this.onEvent) {
          try {
            this.onEvent(FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED, {
              regionId: this.activeRegionId,
              areaId: area.id,
              x: area.x,
              y: area.y
            });
          } catch (error) {
            console.warn('[FogOfWar] 探索事件回调异常:', error?.message || error);
          }
        }
      }
    }
  }

  // ---------------- 只读查询 API（纯下标直查） ----------------

  isExplored(wx, wy) {
    if (!this.config.enabled || this.mode === 'off' || this.debugOverride === 'off') return true;
    if (this.debugOverride === 'allExplored' || this.globalReveal) return true;
    if (!this.activeGrid) return true;
    return this.activeGrid.isExploredAt(wx, wy);
  }

  isVisible(wx, wy) {
    if (!this.config.enabled || this.mode === 'off' || this.debugOverride === 'off') return true;
    if (this.debugOverride === 'allExplored' || this.globalReveal) return true;
    if (!this.activeGrid) return true;
    return this.activeGrid.isVisibleAt(wx, wy);
  }

  getCellState(wx, wy) {
    if (!this.isExplored(wx, wy)) return 0;
    return this.isVisible(wx, wy) ? 2 : 1;
  }

  /**
   * 敌方实体是否可渲染（实体本体/血条/名字/预警/小地图红点统一入口）。
   * 完整判定树：off / 非敌方 / 无位置 → true；tactical 且为 ambush 伏兵 → 按视野源半径×暴露系数判定；
   * 非伏兵 → 在 tactical 6s「已被惊动」窗口且处于 viewBounds 内时强显，否则按 isVisible 判定。
   */
  isEnemyEntityRenderable(entity) {
    if (!this.config.enabled || this.mode === 'off' || this.debugOverride === 'off') return true;
    if (!entity) return true;
    if (this.debugOverride === 'allExplored' || this.globalReveal) return true;

    const transformPos = entity.getComponent?.('transform')?.position;
    const x = Number(transformPos?.x ?? entity.x);
    const y = Number(transformPos?.y ?? entity.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return true;

    const player = this.getPlayerEntity ? this.getPlayerEntity() : null;
    if (!this._isEnemySideEntity(entity, player)) return true;

    if (isAmbushEntity(entity)) {
      // 剧情限时全亮（revealArea mode:'reveal' 等 bypassAmbush 源）直接暴露伏兵（仅 local/both 源）
      if (this._isInBypassAmbushViewer(x, y)) return true;
      // visual / off 模式下伏兵与普通敌人一样按 visible 显形（D5：不改视觉档的战术规则）
      if (this.mode !== 'tactical') return this.isVisible(x, y);
      // tactical 模式 D9：取所有激活局部视野源，距离 ≤ 视野源半径 × 暴露系数才显形
      const local = this.config.local || {};
      let inForest = false;
      if (typeof this.isForestAt === 'function') {
        try { inForest = this.isForestAt(x, y) === true; } catch (_error) { inForest = false; }
      }
      const factor = inForest
        ? (Number.isFinite(Number(local.ambushRevealFactorForest)) ? Number(local.ambushRevealFactorForest) : 0.3)
        : (Number.isFinite(Number(local.ambushRevealFactorOpen)) ? Number(local.ambushRevealFactorOpen) : 0.55);
      const viewers = this._collectLocalViewers();
      for (let i = 0; i < viewers.length; i += 1) {
        const viewer = viewers[i];
        const revealRx = Number(viewer.radius) * factor;
        const revealRy = Number(Number.isFinite(viewer.ry) ? viewer.ry : viewer.radius) * factor;
        if (!(revealRx > 0) || !(revealRy > 0)) continue;
        const dx = x - viewer.x;
        const dy = y - viewer.y;
        // 斜45度地面椭圆：伏兵暴露区与局部视野椭圆同形等比缩放（dx²/rx² + dy²/ry² ≤ 1）
        if ((dx * dx) / (revealRx * revealRx) + (dy * dy) / (revealRy * revealRy) <= 1 + 1e-9) return true;
      }
      return false;
    }

    // 非伏兵（含刚解除埋伏）：仅 tactical 档优先吃 6 秒「已被惊动」窗口，屏内强制可见防贴边反复隐身
    if (this.mode === 'tactical' && this.isEntityAlerted(entity) && this._isInViewBounds(x, y)) return true;
    return this.isVisible(x, y);
  }

  /**
   * 敌方被动索敌视野守卫（D8，仅 tactical 模式生效；off / visual 恒返回 true 零 AI 改动）：
   * 敌方单位搜寻玩家/己方新目标时，要求「攻击者所在格被 isVisible 照亮」或「双方距离 ≤ meleeSenseRadius（默认 140px）」。
   * 己方主动索敌、敌方互打、全亮 debug 均不拦截；不中断已有目标与飞行中弹道。
   */
  isEnemyUnitPerceivable(attacker, target) {
    if (!this.config.enabled || this.mode !== 'tactical' || this.debugOverride === 'off') return true;
    if (!attacker || !target) return true;
    if (this.debugOverride === 'allExplored' || this.globalReveal) return true;

    const player = this.getPlayerEntity ? this.getPlayerEntity() : null;
    if (!this._isEnemySideEntity(attacker, player)) return true; // 非敌方发起索敌不拦（玩家/己方豁免）
    if (this._isEnemySideEntity(target, player)) return true;    // 目标是敌方（敌方互打）不拦

    const aPos = attacker.getComponent?.('transform')?.position || attacker;
    const tPos = target.getComponent?.('transform')?.position || target;
    const ax = Number(aPos?.x);
    const ay = Number(aPos?.y);
    const tx = Number(tPos?.x);
    const ty = Number(tPos?.y);
    if (![ax, ay, tx, ty].every(Number.isFinite)) return true;

    if (this.isVisible(ax, ay)) return true;
    const senseRadius = Number.isFinite(Number(this.config.local?.meleeSenseRadius))
      ? Math.max(0, Number(this.config.local.meleeSenseRadius))
      : 140;
    const dx = ax - tx;
    const dy = ay - ty;
    return dx * dx + dy * dy <= senseRadius * senseRadius;
  }

  /** 世界坐标是否落在未到期、target 含 local 的 bypassAmbush 临时视野源半径内。 */
  _isInBypassAmbushViewer(wx, wy) {
    for (const viewer of this._tempViewers.values()) {
      if (!viewer.bypassAmbush || viewer.target === 'strategic') continue;
      if (Number.isFinite(viewer.remainingSeconds) && viewer.remainingSeconds <= 0) continue;
      let vx = viewer.x;
      let vy = viewer.y;
      if (viewer.followEntityId && this.getEntityPosition) {
        const pos = this.getEntityPosition(viewer.followEntityId);
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
          vx = pos.x;
          vy = pos.y;
        }
      }
      const dx = wx - vx;
      const dy = wy - vy;
      const rx = Number(viewer.radius);
      const ry = this._resolveViewerRy(viewer.ry, rx);
      if (rx > 0 && ry > 0 && (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1 + 1e-9) return true;
    }
    return false;
  }

  /** 注入树林隐蔽查询钩子 (wx, wy) => boolean（与场景树木数据同源）。 */
  setForestAtQuery(fn) {
    this.isForestAt = typeof fn === 'function' ? fn : null;
    this._queryRevision += 1;
  }

  isAmbushEntity(entity) {
    return isAmbushEntity(entity);
  }

  /** 标记某单位进入「已被惊动」窗口（默认 6 逻辑秒）。 */
  markEntityAlerted(entity, durationSeconds = FOG_AMBUSH_ALERT_SECONDS) {
    if (!entity) return;
    const seconds = Number.isFinite(Number(durationSeconds)) ? Math.max(0, Number(durationSeconds)) : FOG_AMBUSH_ALERT_SECONDS;
    this._alertedEntities.set(entity, this.elapsedSeconds + seconds);
    this._queryRevision += 1;
  }

  isEntityAlerted(entity) {
    if (!entity) return false;
    const expiresAt = this._alertedEntities.get(entity);
    return expiresAt !== undefined && expiresAt > this.elapsedSeconds;
  }

  /**
   * releaseAmbush 触发回调入口（由装配处链式包裹 onAmbushReleased 调用）：
   * 记录受击/接敌解除单位的「已被惊动」标记并当帧强制重算（不等 10Hz tick）。
   */
  notifyAmbushReleased(payload) {
    if (!payload || typeof payload !== 'object') {
      this.requestImmediateRefresh();
      return;
    }
    const shouldAlert = this.mode === 'tactical'
      && (!payload.reason || payload.reason === 'damaged' || payload.reason === 'engaged');
    if (payload.entity && shouldAlert) this.markEntityAlerted(payload.entity);
    if (typeof this.resolveAmbushUnits === 'function') {
      try {
        const units = this.resolveAmbushUnits(payload);
        if (Array.isArray(units)) {
          for (const unit of units) {
            if (shouldAlert && unit && !isAmbushEntity(unit)) this.markEntityAlerted(unit);
          }
        }
      } catch (error) {
        console.warn('[FogOfWar] 解除埋伏单位列表解析异常:', error?.message || error);
      }
    }
    this.requestImmediateRefresh();
  }

  /** 确定性敌对阵营身份判定（支持尸体；优先于 legacy isHostileFaction 的宽松兜底 true，防中立 NPC 误判）。 */
  _isEnemySideEntity(entity, player) {
    if (!entity) return false;
    if (entity === player || entity.type === 'player' || entity.isPlayer === true) return false;
    const tags = Array.isArray(entity.tags) ? entity.tags : [];
    const playerTags = Array.isArray(player?.tags) ? player.tags : [];
    const betrayal = tags.includes('factionBetrayed') || playerTags.includes('factionBetrayed');

    if (!betrayal && (entity.faction === 'ally' || entity.faction === 'friendly' || entity.faction === 'player')) {
      return false;
    }
    if (player?.factionId && entity.factionId && !betrayal) {
      if (entity.factionId === player.factionId) return false;
      if (isFriendlyFactionPair(player.factionId, entity.factionId)) return false;
    }

    const explicitEnemy = entity.type === 'enemy' || entity.faction === 'enemy' || entity.faction === 'hostile';
    if (explicitEnemy) return true;

    // canonical 战役参战单位：双方均带参战标记且 factionId 不同视为敌方
    const participant = tags.includes('battleParticipant') || tags.includes('battleIntervenor');
    if (participant && player) {
      const pTags = Array.isArray(player.tags) ? player.tags : [];
      const playerParticipant = pTags.includes('battleParticipant') || pTags.includes('battleIntervenor');
      return Boolean(playerParticipant && player.factionId && entity.factionId && entity.factionId !== player.factionId);
    }

    // 普通 NPC、中立生物、岩石树等默认可显豁免
    return false;
  }

  _isInViewBounds(x, y) {
    const bounds = this.viewBounds;
    if (!bounds) return true;
    const left = Number(bounds.left);
    const top = Number(bounds.top);
    const right = Number(bounds.right);
    const bottom = Number(bounds.bottom);
    if (![left, top, right, bottom].every(Number.isFinite)) return true;
    return x >= left && x <= right && y >= top && y <= bottom;
  }

  /** 供局部雾布渲染与小地图共用：返回离屏像素缓冲与网格元信息（未激活返回 null）。 */
  getLocalFogSnapshot() {
    if (!this.isLocalActive() || !this.activeGrid) return null;
    const grid = this.activeGrid;
    return {
      displayAlpha: grid.displayAlpha,
      cols: grid.cols,
      rows: grid.rows,
      originX: grid.originX,
      originY: grid.originY,
      cellSize: grid.cellSize,
      displayRevision: grid.displayRevision,
      unexploredColor: this.config.unexploredColor,
      unexploredAlpha: this.config.local.unexploredAlpha,
      exploredAlpha: this.config.local.exploredAlpha
    };
  }

  // ---------------- 模块 C：战略情报快照与大地图墨雾 ----------------

  /** 注入战略情报上下文回调：() => ({ playerFactionId, armies, structures, banners })（纯数据，不含 DOM）。 */
  setStrategicIntelContext(fn) {
    this._strategicContextProvider = typeof fn === 'function' ? fn : null;
    this._strategicTickDone = false;
    this._strategicAccumulator = 0;
  }

  /** 模块 C 战略情报是否生效（与 D5 / `03` §3.3 一致：off / debugOverride off / 未启用时一律关闭）。 */
  isStrategicActive() {
    if (!this.config.enabled || this.mode === 'off' || this.debugOverride === 'off') return false;
    if (this.config.strategic?.enabled === false) return false;
    return Boolean(this.activeGrid);
  }

  /** 供 WorldMapRenderer（含其鹰眼小地图）画墨雾的共享 explored 快照；模块 C 未激活或全亮调试时返回 null。 */
  getExploredFogSnapshot() {
    if (!this.isStrategicActive() || !this.activeGrid) return null;
    if (this.debugOverride === 'allExplored' || this.globalReveal) return null;
    const grid = this.activeGrid;
    return {
      explored: grid.explored,
      cols: grid.cols,
      rows: grid.rows,
      originX: grid.originX,
      originY: grid.originY,
      cellSize: grid.cellSize,
      exploredRevision: grid.exploredRevision,
      unexploredMapAlpha: Math.max(0, Math.min(1, finite(this.config.strategic?.unexploredMapAlpha, 0.75))),
      unexploredColor: this.config.unexploredColor
    };
  }

  getPlayerFactionId() {
    return this.getPlayerEntity?.()?.factionId ?? null;
  }

  _getStrategicPlayerFactionId(context) {
    return context?.playerFactionId ?? this.getPlayerFactionId() ?? null;
  }

  _readStrategicContext() {
    if (typeof this._strategicContextProvider !== 'function') return null;
    try {
      return this._strategicContextProvider() || null;
    } catch (error) {
      console.warn('[FogOfWar] 战略情报上下文读取异常:', error?.message || error);
      return null;
    }
  }

  _resolveEntityXY(item) {
    const pos = item?.getComponent?.('transform')?.position || item?.position || item;
    const x = Number(pos?.x);
    const y = Number(pos?.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  _resolveArmyAliveCount(army) {
    if (Number.isFinite(Number(army?.aliveCount))) return Math.max(0, Math.floor(Number(army.aliveCount)));
    const roster = army?.roster;
    if (roster && Array.isArray(roster.unitIds)) return roster.unitIds.length;
    if (roster && Number.isFinite(Number(roster.count))) return Math.max(0, Math.floor(Number(roster.count)));
    if (Number.isFinite(Number(army?.manpower))) return Math.max(0, Math.floor(Number(army.manpower)));
    return 0;
  }

  /** 收集战略情报视野源（只用于刷新情报快照与战略 explored，绝不写局部 visible 网格）。 */
  _collectStrategicViewers(context, playerFactionId) {
    const s = this.config.strategic || {};
    const viewers = [];
    const pushViewer = (x, y, radius) => {
      const r = Number(radius);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(r) && r > 0) viewers.push({ x, y, radius: r });
    };

    const player = this.getPlayerEntity ? this.getPlayerEntity() : null;
    if (player && player.active !== false) {
      const pos = this._resolveEntityXY(player);
      if (pos) pushViewer(pos.x, pos.y, s.playerIntelRadius ?? 1200);
    }

    if (Array.isArray(context?.banners)) {
      for (const banner of context.banners) {
        const pos = this._resolveEntityXY(banner);
        if (pos) pushViewer(pos.x, pos.y, s.bannerIntelRadius ?? 1500);
      }
    }

    const pf = playerFactionId != null ? String(playerFactionId) : null;
    if (Array.isArray(context?.structures) && pf != null) {
      for (const structure of context.structures) {
        if (!structure) continue;
        const kind = String(structure.kind || '');
        if (kind !== 'city' && kind !== 'pass' && kind !== 'camp') continue;
        const owner = structure.ownerFactionId ?? structure.factionId;
        if (owner == null || String(owner) !== pf) continue;
        const pos = this._resolveEntityXY(structure);
        if (pos) pushViewer(pos.x, pos.y, s.structureIntelRadius ?? 1500);
      }
    }

    if (Array.isArray(context?.armies) && pf != null) {
      for (const army of context.armies) {
        if (!army || String(army.factionId || '') !== pf) continue;
        if (this._resolveArmyAliveCount(army) <= 0) continue;
        const pos = this._resolveEntityXY(army);
        if (pos) pushViewer(pos.x, pos.y, s.armyIntelRadius ?? 900);
      }
    }

    // 临时情报视野源（target 为 'strategic' 或 'both' 且未到期）
    for (const viewer of this._tempViewers.values()) {
      if (viewer.target !== 'strategic' && viewer.target !== 'both') continue;
      if (Number.isFinite(viewer.remainingSeconds) && viewer.remainingSeconds <= 0) continue;
      let vx = viewer.x;
      let vy = viewer.y;
      if (viewer.followEntityId && this.getEntityPosition) {
        const pos = this.getEntityPosition(viewer.followEntityId);
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
          vx = pos.x;
          vy = pos.y;
        }
      }
      pushViewer(vx, vy, viewer.radius);
    }
    return viewers;
  }

  _isPointInStrategicViewers(wx, wy, viewers) {
    for (let i = 0; i < viewers.length; i += 1) {
      const v = viewers[i];
      const dx = wx - v.x;
      const dy = wy - v.y;
      if (dx * dx + dy * dy <= v.radius * v.radius) return true;
    }
    return false;
  }

  /** 某世界坐标当前是否处于实时战略情报视野内（供敌方城池守军详情脱敏判断）。 */
  isPointUnderStrategicVision(wx, wy) {
    if (!this.isStrategicActive()) return true;
    const x = Number(wx);
    const y = Number(wy);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
    const context = this._readStrategicContext();
    const viewers = this._collectStrategicViewers(context, this._getStrategicPlayerFactionId(context));
    return this._isPointInStrategicViewers(x, y, viewers);
  }

  _isOwnArmyForIntel(army, playerFactionId) {
    if (army?.isOwn === true) return true;
    if (playerFactionId == null) return true; // 与 WorldMapPanel._ownArmies 玩家势力未知兜底一致
    return String(army?.factionId || '') === String(playerFactionId);
  }

  _writeIntelView(unitId, fields) {
    let view = this._intelViewCache.get(unitId);
    if (!view) {
      view = {};
      this._intelViewCache.set(unitId, view);
    }
    view.mode = fields.mode;
    view.x = fields.x;
    view.y = fields.y;
    view.aliveCount = fields.aliveCount;
    view.orderKind = fields.orderKind ?? null;
    view.isStale = fields.isStale === true;
    view.canAttack = fields.canAttack === true;
    view.showDetails = fields.showDetails === true;
    view.ageSeconds = Number.isFinite(fields.ageSeconds) ? fields.ageSeconds : 0;
    view.factionId = fields.factionId || '';
    return view;
  }

  _evaluateStrategicMarkerView(army, playerFactionId, viewers, { emitEdge = true } = {}) {
    const unitId = String(army?.id || army?.armyId || '');
    const pos = this._resolveEntityXY(army) || { x: 0, y: 0 };
    const aliveCount = this._resolveArmyAliveCount(army);
    const order = army?.order || null;
    const orderKind = order?.type || order?.order || order?.kind || null;
    const factionId = army?.factionId != null ? String(army.factionId) : '';

    if (this._isOwnArmyForIntel(army, playerFactionId)) {
      return this._writeIntelView(unitId || '__anonymous__', {
        mode: 'live', x: pos.x, y: pos.y, aliveCount, orderKind, isStale: false,
        canAttack: true, showDetails: true, ageSeconds: 0, factionId
      });
    }
    if (!unitId) {
      return this._writeIntelView('__anonymous__', {
        mode: 'hidden', x: pos.x, y: pos.y, aliveCount: 0, orderKind: null,
        isStale: false, canAttack: false, showDetails: false, ageSeconds: 0, factionId
      });
    }

    const s = this.config.strategic || {};
    const wasLive = this._liveIntelArmyIds.has(unitId);
    const noteLiveState = isLive => {
      if (isLive) {
        this._liveIntelArmyIds.add(unitId);
        if (!wasLive && emitEdge) {
          // 上限保护：消费者缺席时也不会无限堆积
          if (this._enemySpottedPending.length >= 64) this._enemySpottedPending.shift();
          this._enemySpottedPending.push({ unitId, x: pos.x, y: pos.y, factionId });
          if (this._enemySpottedEventQueue.length >= 128) this._enemySpottedEventQueue.shift();
          this._enemySpottedEventQueue.push({ unitId, x: pos.x, y: pos.y, factionId });
        }
      } else {
        this._liveIntelArmyIds.delete(unitId);
      }
    };

    // 未开启模块 C：恒 live（完全恢复原大地图行为）
    if (!this.isStrategicActive()) {
      return this._writeIntelView(unitId, {
        mode: 'live', x: pos.x, y: pos.y, aliveCount, orderKind, isStale: false,
        canAttack: true, showDetails: true, ageSeconds: 0, factionId
      });
    }

    if (this._isPointInStrategicViewers(pos.x, pos.y, viewers)) {
      // UI 查询（getStrategicMarkerView）可能先于 5Hz tick 记录快照：同步确保该点已写入 explored，
      // 防止刚侦察到的快照在下一帧脱离视野时因 !isExplored 立即自判 hidden 丢失残影。
      if (this.activeGrid && !this.activeGrid.isExploredAt(pos.x, pos.y)) {
        this.activeGrid.revealAreaExplored(pos.x, pos.y, this.activeGrid.cellSize);
      }
      const updatedAt = this.elapsedSeconds;
      this._intelSnapshots.set(unitId, {
        unitId, x: pos.x, y: pos.y, factionId, aliveCount, orderKind, updatedAtSeconds: updatedAt
      });
      noteLiveState(true);
      return this._writeIntelView(unitId, {
        mode: 'live', x: pos.x, y: pos.y, aliveCount, orderKind, isStale: false,
        canAttack: true, showDetails: true, ageSeconds: 0, factionId
      });
    }

    noteLiveState(false);
    const snap = this._intelSnapshots.get(unitId) || null;
    const age = snap ? Math.max(0, this.elapsedSeconds - snap.updatedAtSeconds) : Infinity;
    const staleAfter = finite(s?.intelStaleSeconds, 240);
    const freshAfter = finite(s?.intelFreshSeconds, 60);
    if (!snap || !this.isExplored(snap.x, snap.y) || age > staleAfter) {
      return this._writeIntelView(unitId, {
        mode: 'hidden', x: snap ? snap.x : pos.x, y: snap ? snap.y : pos.y,
        aliveCount: snap ? snap.aliveCount : 0, orderKind: snap ? snap.orderKind : null,
        isStale: true, canAttack: false, showDetails: false,
        ageSeconds: Number.isFinite(age) ? age : 0, factionId
      });
    }

    return this._writeIntelView(unitId, {
      mode: 'snapshot', x: snap.x, y: snap.y, aliveCount: snap.aliveCount, orderKind: snap.orderKind,
      isStale: age > freshAfter, canAttack: false, showDetails: false,
      ageSeconds: age, factionId
    });
  }

  /**
   * 查询某军团的战略情报视图（供 WorldMapPanel._refreshArmies 预计算后挂到 marker._fogView）。
   * 返回按 unitId 缓存复用的只读视图对象；调用方只读不写、不在返回后修改。
   */
  getStrategicMarkerView(army, playerFactionId = null) {
    const context = this._readStrategicContext();
    const pf = playerFactionId != null ? playerFactionId : this._getStrategicPlayerFactionId(context);
    const viewers = this.isStrategicActive()
      ? this._collectStrategicViewers(context, pf)
      : [];
    return this._evaluateStrategicMarkerView(army, pf, viewers, { emitEdge: true });
  }

  /** 5Hz 战略 tick：盖 explored（只写 explored 不动 visible）+ 遍历军团刷新情报快照与 live 边沿集合。 */
  _runStrategicIntelTick({ emitEdge = true, writeExplored = true } = {}) {
    if (!this.isStrategicActive() || !this.activeGrid) return;
    this._strategicTickDone = true;
    const context = this._readStrategicContext();
    const pf = this._getStrategicPlayerFactionId(context);
    const viewers = this._collectStrategicViewers(context, pf);

    // 战略情报源在大地图上散开墨雾（只永久写 explored 探索掩码，绝不触碰局部 visible）；
    // 读档静默对齐（writeExplored:false）不改刚恢复的 explored 掩码，保证读档前后探索范围逐格一致。
    if (writeExplored) {
      let exploredChanged = false;
      for (const viewer of viewers) {
        if (this.activeGrid.revealAreaExplored(viewer.x, viewer.y, viewer.radius)) exploredChanged = true;
      }
      if (exploredChanged) {
        this._queryRevision += 1;
        this._checkExploreAreas();
      }
    }

    const armies = Array.isArray(context?.armies) ? context.armies : [];
    const presentNonOwnIds = new Set();
    for (const army of armies) {
      if (this._isOwnArmyForIntel(army, pf)) continue;
      const unitId = army?.id || army?.armyId;
      if (unitId != null && String(unitId)) presentNonOwnIds.add(String(unitId));
      this._evaluateStrategicMarkerView(army, pf, viewers, { emitEdge });
    }
    // 军团被歼灭/移除时同步清理其 enemySpotted 冷却记录（仅上下文提供军团表时清理）
    if (Array.isArray(context?.armies) && this._spotCooldowns.size > 0) {
      for (const unitId of this._spotCooldowns.keys()) {
        if (!presentNonOwnIds.has(unitId)) this._spotCooldowns.delete(unitId);
      }
    }
  }

  /** M4 事件接入钩子：取出并清空自上次以来累计的 hidden/snapshot→live 边沿列表（M3 不直接发射事件）。 */
  drainEnemySpottedEdges() {
    if (this._enemySpottedPending.length === 0) return [];
    return this._enemySpottedPending.splice(0);
  }

  /** 消费内部 hidden/snapshot→live 边沿队列并按 per-unitId 冷却发射 fogOfWar.enemySpotted。 */
  _flushEnemySpottedEvents() {
    if (this._enemySpottedEventQueue.length === 0) return;
    const edges = this._enemySpottedEventQueue.splice(0);
    if (!this.isStrategicActive()) return;
    const cooldown = Math.max(0, finite(this.config.strategic?.spotCooldownSeconds, 30));
    for (const edge of edges) {
      if (!edge || edge.unitId == null || !String(edge.unitId)) continue;
      const unitId = String(edge.unitId);
      const lastFired = this._spotCooldowns.get(unitId);
      if (lastFired !== undefined && (this.elapsedSeconds - lastFired) < cooldown) continue;
      this._spotCooldowns.set(unitId, this.elapsedSeconds);
      this._emitFogEvent(FOG_OF_WAR_EVENT_ENEMY_SPOTTED, {
        unitId,
        x: edge.x,
        y: edge.y,
        factionId: edge.factionId
      });
    }
  }

  _emitFogEvent(eventName, payload) {
    if (!this.onEvent) return;
    try {
      this.onEvent(eventName, payload);
    } catch (error) {
      console.warn('[FogOfWar] 迷雾事件回调异常:', error?.message || error);
    }
  }

  // ---------------- M4 触发器命令与临时源 Promise 生命周期 ----------------

  _waitForTempViewerRemoval(viewerId) {
    return new Promise(resolve => {
      if (this._disposed) {
        resolve(true);
        return;
      }
      let set = this._tempViewerWaiters.get(viewerId);
      if (!set) {
        set = new Set();
        this._tempViewerWaiters.set(viewerId, set);
      }
      set.add(resolve);
    });
  }

  _settleTempViewerWaiters(viewerId) {
    const set = this._tempViewerWaiters.get(viewerId);
    if (!set) return;
    this._tempViewerWaiters.delete(viewerId);
    for (const resolve of set) {
      try { resolve(true); } catch (_error) { /* Promise resolve 不抛错 */ }
    }
  }

  _settleAllTempViewerWaiters() {
    for (const viewerId of [...this._tempViewerWaiters.keys()]) {
      this._settleTempViewerWaiters(viewerId);
    }
  }

  _resolveRevealAreaTarget(p) {
    const areas = Array.isArray(this.config.exploreAreas) ? this.config.exploreAreas : [];
    const areaId = typeof p.areaId === 'string' && p.areaId.trim() ? p.areaId.trim() : null;
    const matched = areaId ? (areas.find(area => area.id === areaId) || null) : null;

    const hasXY = typeof p.x === 'number' && Number.isFinite(p.x)
      && typeof p.y === 'number' && Number.isFinite(p.y);
    let x;
    let y;
    if (hasXY) {
      x = p.x;
      y = p.y;
    } else {
      if (!matched) return null;
      x = matched.x;
      y = matched.y;
    }

    let radius;
    if (p.radius !== undefined && p.radius !== null) {
      radius = typeof p.radius === 'number' ? p.radius : NaN;
    } else if (matched) {
      radius = matched.radius;
    }
    if (!Number.isFinite(radius) || radius <= 0) return null;
    return { x, y, radius };
  }

  /**
   * 标准触发动作 fogOfWar.command 入口（契约见 04 §1）。
   * 返回 true/false 表示同步立即成败；仅当带持续效果且 params.waitForCompletion === true 时返回 Promise<boolean>。
   * 所有参数非法路径一律同步返回 false（即使 waitForCompletion:true 也绝不产生悬挂 Promise）。
   */
  executeCommand(params, _ctx = null) {
    if (this._disposed || !isObject(params)) return false;
    const p = params;
    const operation = typeof p.operation === 'string' ? p.operation.trim() : '';

    switch (operation) {
      case 'revealArea': {
        const targetCircle = this._resolveRevealAreaTarget(p);
        if (!targetCircle || !this.activeGrid) return false;
        const revealMode = p.mode === 'reveal';
        if (p.mode !== undefined && p.mode !== 'explored' && p.mode !== 'reveal') return false;

        // 1) explored 永久写入探索掩码
        this.activeGrid.revealAreaExplored(targetCircle.x, targetCircle.y, targetCircle.radius);

        if (!revealMode) {
          // 瞬时动作：立即重算 visible/alpha 并检查区域事件；waitForCompletion 无意义恒返回 true
          this.requestImmediateRefresh();
          return true;
        }

        // 2) reveal：注册 bypassAmbush 临时全亮视野源（伏兵一并显形）
        const durRaw = Number(p.durationSeconds);
        const durationSeconds = Number.isFinite(durRaw) && durRaw > 0 ? durRaw : DEFAULT_REVEAL_DURATION_SECONDS;
        this._commandViewerSeq += 1;
        const viewerId = `reveal_${Date.now().toString(36)}_${this._commandViewerSeq}`;
        const viewerTarget = p.target === 'local' || p.target === 'strategic' ? p.target : 'both';
        const added = this.addTempViewer({
          viewerId,
          x: targetCircle.x,
          y: targetCircle.y,
          radius: targetCircle.radius,
          durationSeconds,
          target: viewerTarget,
          bypassAmbush: true
        });
        if (!added.ok) return false;
        this.requestImmediateRefresh();
        return p.waitForCompletion === true
          ? this._waitForTempViewerRemoval(viewerId)
          : true;
      }

      case 'addTempViewer': {
        const viewerId = typeof p.viewerId === 'string' ? p.viewerId.trim() : '';
        const radius = typeof p.radius === 'number' ? p.radius : NaN;
        if (!viewerId || !Number.isFinite(radius) || radius <= 0) return false;
        const durRaw = typeof p.durationSeconds === 'number' ? p.durationSeconds : NaN;
        const hasPositiveDuration = Number.isFinite(durRaw) && durRaw > 0;

        // followEntityId 已给而未给有效坐标时，初始坐标先取跟随实体当前位置，避免首帧在 (0,0) 闪现
        let followPos = null;
        if (p.followEntityId && this.getEntityPosition) {
          try { followPos = this.getEntityPosition(String(p.followEntityId)); } catch (_error) { followPos = null; }
        }
        const hasPX = typeof p.x === 'number' && Number.isFinite(p.x);
        const hasPY = typeof p.y === 'number' && Number.isFinite(p.y);
        const x = hasPX ? p.x : (Number.isFinite(followPos?.x) ? followPos.x : 0);
        const y = hasPY ? p.y : (Number.isFinite(followPos?.y) ? followPos.y : 0);
        const viewerTarget = p.target === 'local' || p.target === 'strategic' ? p.target : 'both';
        const result = this.addTempViewer({
          viewerId,
          x,
          y,
          radius,
          durationSeconds: hasPositiveDuration ? durRaw : 0,
          followEntityId: p.followEntityId ? String(p.followEntityId) : null,
          target: viewerTarget,
          bypassAmbush: p.bypassAmbush === true
        });
        if (!result.ok) return false;
        this.requestImmediateRefresh();
        if (p.waitForCompletion === true && hasPositiveDuration) {
          return this._waitForTempViewerRemoval(viewerId);
        }
        return true;
      }

      case 'removeTempViewer': {
        const viewerId = typeof p.viewerId === 'string' ? p.viewerId.trim() : '';
        if (!viewerId) return false;
        const removed = this.removeTempViewer(viewerId);
        if (!removed) {
          // 不存在幂等成功，但需结算可能残留的同 ID 挂起 Promise
          this._settleTempViewerWaiters(viewerId);
          this.requestImmediateRefresh();
        }
        return true;
      }

      case 'setGlobalReveal': {
        const enabled = p.enabled !== false;
        const writeExplored = p.writeExplored === true;
        this.globalReveal = enabled;
        if (enabled && writeExplored && this.activeGrid) {
          this.activeGrid.revealAllExplored();
        }
        // 默认 writeExplored:false 只切运行时全亮 override，绝不污染持久 explored，也不补发区域事件
        this.recomputeNow({ snap: true, emitEvents: enabled && writeExplored });
        this._queryRevision += 1;
        return true;
      }

      case 'setMode': {
        if (!VALID_MODES.has(p.fogMode)) return false;
        // 支持在默认 enabled:false 的场景通过剧情命令临时开雾（切场景 configure 或读档恢复配置默认开关）
        this.config.enabled = p.fogMode !== 'off' ? true : (this._baseConfigEnabled !== false);
        // setModeOverride 内部已立即 recomputeNow({ snap: true })；若模式值未变则补一次立即重算
        this.setModeOverride(p.fogMode);
        if (this.activeGrid) this.recomputeNow({ snap: true, emitEvents: false });
        return true;
      }

      case 'resetExplored': {
        if (this.activeGrid) {
          // clearExplored 内部同时将 explored 与 baselineExplored 清零，确保基线之后可重新触发首次探索
          this.activeGrid.clearExplored();
          this.activeGrid.captureBaseline();
        }
        for (const area of this.config.exploreAreas || []) {
          if (area.regionId == null || area.regionId === this.activeRegionId) {
            this.completedAreaIds.delete(area.id);
          }
        }
        if (p.clearIntel !== false) {
          this._intelSnapshots.clear();
          this._liveIntelArmyIds.clear();
          this._intelViewCache.clear();
        }
        this._enemySpottedPending.length = 0;
        this._enemySpottedEventQueue.length = 0;
        // 本次重算不立即补发区域事件（防清完当场把脚下圆又触发）；后续移动探索自然触发
        this.recomputeNow({ snap: true, emitEvents: false });
        return true;
      }

      default:
        return false;
    }
  }

  // ---------------- 存档序列化与恢复 ----------------

  serializeState() {
    // 切走过但非激活的 region 用缓存编码；读档带来但尚未进入的 region 原样透传不丢失
    const regions = {};
    for (const [regionId, entry] of this._savedRegions) regions[regionId] = { ...entry };
    for (const [regionId, entry] of this._regionCache) regions[regionId] = { ...entry };
    if (this.activeGrid && this.activeRegionId) {
      regions[this.activeRegionId] = this._encodeGridEntry(this.activeGrid);
    }
    const intelSnapshots = {};
    for (const [unitId, snap] of this._intelSnapshots) {
      if (!snap) continue;
      intelSnapshots[unitId] = {
        x: snap.x,
        y: snap.y,
        factionId: snap.factionId,
        aliveCount: snap.aliveCount,
        orderKind: snap.orderKind ?? null,
        // 存年龄（逻辑秒差值），不存绝对时钟戳，避免跨会话时钟基准不一致
        ageSeconds: Math.max(0, this.elapsedSeconds - snap.updatedAtSeconds)
      };
    }
    return {
      version: FOG_OF_WAR_SAVE_VERSION,
      activeRegionId: this.activeRegionId,
      completedAreaIds: [...this.completedAreaIds],
      regions,
      intelSnapshots
    };
  }

  /**
   * 宽容结构校验：迷雾属于辅助表现数据，任何异常格式都在 restoreState 内降级为全探索，
   * 绝不让迷雾段返回 ok:false 阻断整个游戏存档恢复！
   */
  validateSavedState(_saved) {
    return { ok: true, errors: [] };
  }

  /**
   * 恢复存档。
   * - 传 null / undefined：明确表示「这是一次读档恢复，但旧档没有 fogOfWar 段」→ 默认全图已探索（不补发探索事件）。
   * - 传合法 version:1 对象：按 regionId 恢复各区域探索掩码与 completedAreaIds，不补发事件。
   * - 传非法格式：安全降级全探索，返回 { ok: true }。
   */
  restoreState(saved) {
    this._clearRuntimeCachesOnly();
    this.completedAreaIds.clear();
    this._intelSnapshots.clear();
    this._intelViewCache.clear();
    this._liveIntelArmyIds.clear();
    this._enemySpottedPending.length = 0;
    this._enemySpottedEventQueue.length = 0;
    this._strategicTickDone = false;
    this._strategicAccumulator = 0;
    this._queryRevision += 1;

    if (saved == null) {
      this._legacyDefaultAllExplored = true;
    } else if (!isObject(saved) || saved.version !== FOG_OF_WAR_SAVE_VERSION) {
      console.warn('[FogOfWar] 存档迷雾段格式或版本不受支持，安全降级为全图已探索');
      this._legacyDefaultAllExplored = true;
    } else {
      this._legacyDefaultAllExplored = false;
      if (Array.isArray(saved.completedAreaIds)) {
        for (const id of saved.completedAreaIds) {
          if (typeof id === 'string' && id) this.completedAreaIds.add(id);
        }
      }
      if (isObject(saved.regions)) {
        for (const key of Object.keys(saved.regions)) {
          if (key === '__proto__') continue;
          if (isObject(saved.regions[key])) this._savedRegions.set(key, saved.regions[key]);
        }
      }
      if (isObject(saved.intelSnapshots)) {
        for (const key of Object.keys(saved.intelSnapshots)) {
          if (key === '__proto__' || !key) continue;
          const entry = saved.intelSnapshots[key];
          if (!isObject(entry)) continue;
          const x = Number(entry.x);
          const y = Number(entry.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          const age = Math.max(0, finite(entry.ageSeconds, 0));
          this._intelSnapshots.set(key, {
            unitId: key,
            x,
            y,
            factionId: entry.factionId != null ? String(entry.factionId) : '',
            aliveCount: Math.max(0, finite(entry.aliveCount, 0)),
            orderKind: entry.orderKind != null ? String(entry.orderKind) : null,
            updatedAtSeconds: this.elapsedSeconds - age
          });
        }
      }
    }

    // 若当前已有激活网格（如先激活后恢复），立即用恢复数据重建当前网格；否则由下次 activateRegion 恢复
    if (this.activeRegionId && this.activeGrid) {
      const currentId = this.activeRegionId;
      const currentMeta = this.activeGrid.toMeta();
      const entry = this._savedRegions.get(currentId) || null;
      this._savedRegions.delete(currentId);
      const rebuilt = new FogOfWarGrid({ regionId: currentId, ...currentMeta });
      let ok = entry ? this._applyRegionEntryToGrid(rebuilt, entry) : false;
      if (!ok && (entry || this._legacyDefaultAllExplored)) {
        rebuilt.revealAllExplored();
      }
      this.activeGrid = rebuilt;
      this._activeRegionMeta = rebuilt.toMeta();
      this._forceRecompute = true;
      this.recomputeNow({ snap: true, emitEvents: false });
      this.activeGrid.captureBaseline();
    }
    // 读档后用恢复的快照做一次静默战略基线对齐（周边敌军按视野转 live，不补发 enemySpotted、不改 explored 掩码）
    if (this.isStrategicActive()) this._runStrategicIntelTick({ emitEdge: false, writeExplored: false });
    return { ok: true, errors: [] };
  }

  _clearRuntimeCachesOnly() {
    this._regionCache.clear();
    this._savedRegions.clear();
    this._alertedEntities.clear();
    // 临时视野源不入档：读档视为已播完，结算所有挂起 Promise 避免残留悬挂计时器
    this._settleAllTempViewerWaiters();
    this._tempViewers.clear();
    this._spotCooldowns.clear();
    this._modeOverride = null;
    this.config.enabled = this._baseConfigEnabled !== false;
    this.globalReveal = false;
  }

  /** 兼容 SnapshotManager.register / authoritySnapshotService.registerService 的 provider 形态。 */
  asSnapshotProvider() {
    return {
      snapshot: () => this.serializeState(),
      validate: saved => this.validateSavedState(saved),
      restore: saved => this.restoreState(saved),
      required: false
    };
  }

  dispose() {
    this._disposed = true;
    this._settleAllTempViewerWaiters();
    this.activeGrid = null;
    this.activeRegionId = null;
    this._regionCache.clear();
    this._savedRegions.clear();
    this._tempViewers.clear();
    this._spotCooldowns.clear();
    this._viewerProviders.clear();
    this.onEvent = null;
    this.getEntityPosition = null;
    this.getPlayerEntity = null;
    this.isForestAt = null;
    this.resolveAmbushUnits = null;
    this.viewBounds = null;
    this._alertedEntities.clear();
    this._intelSnapshots.clear();
    this._intelViewCache.clear();
    this._liveIntelArmyIds.clear();
    this._enemySpottedPending.length = 0;
    this._enemySpottedEventQueue.length = 0;
    this._strategicContextProvider = null;
  }
}
