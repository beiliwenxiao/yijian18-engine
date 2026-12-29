/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-30
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { toLedgerResourceKey } from '../core/blueprint/BuildingBlueprints.js';

/**
 * VeinLedgerService - 矿藏权威账本与勘探揭示事实领域服务（勘探经济 M1）
 *
 * 三层模型：
 * 1. 静态目录 resourceDeposits（纯配置，scene 局部坐标 x/y + 缓存 worldX/worldY 查询）；
 * 2. 黑板 storyState.veins（懒初始化真实余量账本，采空即永久墓碑）；
 * 3. 黑板 storyState.prospected（按 factPath 分段的永久揭示事实，驱动 placement spawnWhen）。
 *
 * 幂等持久化：operationId 与矿藏扣减在同一个 storyState 事务里写入
 * storyState.veinOperations（有界保留最近 2000 条）——与 veins 同事务提交、随 blackboard
 * 自动序列化进存档，读档重放不会双扣；不依赖易失的内存 Set，也不与粮账运输幂等键互相挤占。
 *
 * 纯 JS 领域服务：无 DOM / Canvas / 场景全局单例依赖，所有外部状态经构造参数注入。
 */

export const MAX_VEIN_OPERATIONS = 2000;

export const DEFAULT_PROSPECTING_PARAMS = Object.freeze({
  initialRadius: 1000,
  surveyRadius: 900,
  surveySeconds: 10,
  surveyFoodCost: 5,
  interruptRadiusFactor: 1.5,
  leashHintRadius: 2200,
  maxPorterDistance: 3600,
  porterMineSeconds: 8,
  porterUnreachableGiveUpSeconds: 45
});

export const LEGACY_S02_MINE_PLACEMENT_ID = 'S02-camp-mine-point';

const VALID_MODES = new Set(['direct', 'city']);
const VALID_TIERS = new Set(['rich', 'poor', 'common']);
const FORBIDDEN_PATH_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toNonNegativeInt(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.floor(num));
}

function normalizeLookup(source, idField = 'id') {
  if (!source) return null;
  if (source instanceof Map || typeof source.get === 'function') {
    return key => source.get(key) || null;
  }
  if (source instanceof Set) {
    return key => (source.has(key) ? { id: key } : null);
  }
  if (Array.isArray(source)) {
    const map = new Map();
    for (const item of source) {
      const id = typeof item === 'string' ? item : item?.[idField];
      if (id != null) map.set(String(id), typeof item === 'string' ? { id: item } : item);
    }
    return key => map.get(String(key)) || null;
  }
  if (typeof source === 'object') {
    return key => source[key] || null;
  }
  return null;
}

/**
 * 校验 factPath 路径段安全：按 `.` 分段每段非空、无首尾空白、不含分隔歧义字符与原型污染键。
 */
export function validateFactPath(factPath) {
  if (typeof factPath !== 'string' || !factPath.trim()) {
    return { ok: false, code: 'factPathRequired', message: 'factPath 必须为非空字符串' };
  }
  const segments = factPath.split('.');
  for (const segment of segments) {
    if (!segment || segment.trim() !== segment) {
      return { ok: false, code: 'factPathEmptySegment', message: `factPath 含空段或首尾空白：${factPath}` };
    }
    if (FORBIDDEN_PATH_KEYS.has(segment)) {
      return { ok: false, code: 'factPathUnsafeSegment', message: `factPath 含禁止路径键 ${segment}` };
    }
    if (/[/\\[\]\s]/.test(segment)) {
      return { ok: false, code: 'factPathUnsafeSegment', message: `factPath 段含非法分隔字符：${segment}` };
    }
  }
  return { ok: true, segments };
}

export function readFactByPath(root, factPathOrSegments) {
  const segments = Array.isArray(factPathOrSegments)
    ? factPathOrSegments
    : String(factPathOrSegments || '').split('.').filter(Boolean);
  let current = root;
  for (const segment of segments) {
    if (!isPlainObject(current) && !Array.isArray(current)) return undefined;
    if (FORBIDDEN_PATH_KEYS.has(segment)) return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

/** 不可变嵌套写入（只克隆路径上的对象，不动 storyState 其它分支引用，绝不修改入参）。 */
export function writeFactByPathImmutable(root, factPathOrSegments, value) {
  const segments = Array.isArray(factPathOrSegments)
    ? factPathOrSegments
    : String(factPathOrSegments || '').split('.').filter(Boolean);
  const base = isPlainObject(root) ? root : {};
  if (segments.length === 0) return base;
  const next = { ...base };
  let cursorNext = next;
  let cursorPrev = isPlainObject(root) ? root : null;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (FORBIDDEN_PATH_KEYS.has(segment)) return base;
    if (i === segments.length - 1) {
      Object.defineProperty(cursorNext, segment, {
        value, enumerable: true, writable: true, configurable: true
      });
      break;
    }
    const prevChild = cursorPrev && isPlainObject(cursorPrev[segment]) ? cursorPrev[segment] : null;
    const nextChild = prevChild ? { ...prevChild } : {};
    Object.defineProperty(cursorNext, segment, {
      value: nextChild, enumerable: true, writable: true, configurable: true
    });
    cursorNext = nextChild;
    cursorPrev = prevChild;
  }
  return next;
}

/** 目录规范化：兼容 { prospecting, deposits } 或裸 deposits 数组。 */
export function normalizeResourceDepositsCatalog(raw) {
  const source = Array.isArray(raw) ? { deposits: raw } : (isPlainObject(raw) ? raw : {});
  const prospecting = { ...DEFAULT_PROSPECTING_PARAMS, ...(isPlainObject(source.prospecting) ? source.prospecting : {}) };
  const deposits = Array.isArray(source.deposits) ? source.deposits : [];
  return { schemaVersion: Number(source.schemaVersion) || 1, prospecting, deposits };
}

function findPlacementInSources(sceneId, placementId, options = {}) {
  if (typeof options.getPlacementById === 'function') {
    return { supplied: true, placement: options.getPlacementById(placementId) || null };
  }
  if (options.placementsByScene && typeof options.placementsByScene === 'object') {
    const bucket = options.placementsByScene[sceneId];
    if (!Array.isArray(bucket)) return { supplied: false, placement: null };
    return { supplied: true, placement: bucket.find(item => item?.id === placementId) || null };
  }
  if (Array.isArray(options.placements) && options.placements.length > 0) {
    const found = options.placements.find(item => item?.id === placementId && (!item.sceneId || item.sceneId === sceneId));
    return { supplied: true, placement: found || null };
  }
  if (options.placements instanceof Map) {
    return { supplied: true, placement: options.placements.get(placementId) || null };
  }
  return { supplied: false, placement: null };
}

function isExpectedSpawnWhen(spawnWhen, factPath) {
  if (!isPlainObject(spawnWhen)) return false;
  if (spawnWhen.blackboardKey !== 'storyState') return false;
  if (spawnWhen.path !== `prospected.${factPath}`) return false;
  if (spawnWhen.equals !== true) return false;
  for (const extraKey of ['exists', 'gte', 'lte', 'in']) {
    if (Object.prototype.hasOwnProperty.call(spawnWhen, extraKey)) return false;
  }
  return true;
}

/**
 * 静态目录与场景 placement 契约校验（M1 §2.2 五条强约束 + §2.3 字段契约 + M2 §2.1 局部坐标一致）。
 * 返回 { ok, errors, warnings }，不抛异常。
 */
export function validateResourceDeposits(options = {}) {
  const errors = [];
  const warnings = [];
  const catalog = normalizeResourceDepositsCatalog(options.catalog ?? options.deposits ?? { deposits: [] });
  const deposits = catalog.deposits;
  if (!Array.isArray(options.catalog?.deposits) && !Array.isArray(options.deposits) && !Array.isArray(options.catalog)) {
    errors.push({ code: 'depositsArrayRequired', message: 'resourceDeposits.deposits 必须为数组' });
  }

  const lookupNode = normalizeLookup(options.resourceNodes);
  const lookupItem = normalizeLookup(options.items);
  const hinterlandSites = Array.isArray(options.hinterlandSites) ? options.hinterlandSites : null;
  const checkSiteMembership = Boolean((hinterlandSites && hinterlandSites.length > 0) || options.strictSiteIds === true);

  const seenIds = new Set();
  const seenPlacementIds = new Set();
  const seenScenePlacements = new Set();

  const pushError = (code, message, entry) => {
    errors.push({ code, message, ...(entry?.id ? { depositId: entry.id } : {}), ...(entry?.placementId ? { placementId: entry.placementId } : {}) });
  };

  if (!deposits.length && options.allowEmpty !== true) {
    warnings.push({ code: 'emptyDepositsCatalog', message: 'resourceDeposits.deposits 为空，初勘/远勘将无矿可探' });
  }

  for (const entry of deposits) {
    if (!isPlainObject(entry)) {
      errors.push({ code: 'depositEntryInvalid', message: 'deposits 条目必须为对象' });
      continue;
    }
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) pushError('depositIdRequired', '矿点目录项缺少非空 id', entry);
    else if (seenIds.has(id)) pushError('duplicateDepositId', `矿点目录 id 重复：${id}`, entry);
    seenIds.add(id);

    if (typeof entry.sceneId !== 'string' || !entry.sceneId.trim()) {
      pushError('sceneIdRequired', `矿点 ${id} 缺少 sceneId`, entry);
    }
    if (!VALID_MODES.has(entry.mode)) {
      pushError('invalidMode', `矿点 ${id} mode 必须为 direct 或 city`, entry);
    }
    if (!VALID_TIERS.has(entry.tier)) {
      pushError('invalidTier', `矿点 ${id} tier 必须为 rich/poor/common`, entry);
    }
    if (!Number.isFinite(Number(entry.x)) || !Number.isFinite(Number(entry.y))) {
      pushError('invalidPosition', `矿点 ${id} x/y 必须为有限数值`, entry);
    }

    const factCheck = validateFactPath(entry.factPath);
    if (!factCheck.ok) {
      pushError(factCheck.code, `矿点 ${id} ${factCheck.message}`, entry);
    }

    if (typeof entry.itemId !== 'string' || !entry.itemId.trim()) {
      pushError('itemIdRequired', `矿点 ${id} 缺少 itemId`, entry);
    } else {
      if (lookupItem && !lookupItem(entry.itemId)) {
        pushError('unknownItemId', `矿点 ${id} 的 itemId=${entry.itemId} 在 library.items 中不存在`, entry);
      }
      if (typeof entry.resourceKey !== 'string' || entry.resourceKey !== toLedgerResourceKey(entry.itemId)) {
        pushError('resourceKeyMismatch', `矿点 ${id} resourceKey 应为 ${toLedgerResourceKey(entry.itemId)}，实填 ${entry.resourceKey}`, entry);
      }
    }

    if (entry.mode === 'direct') {
      const pid = typeof entry.placementId === 'string' ? entry.placementId.trim() : '';
      if (!pid) {
        pushError('directPlacementIdRequired', `direct 矿点 ${id} 必须有非空 placementId`, entry);
      } else {
        if (seenPlacementIds.has(pid)) pushError('duplicatePlacementId', `placementId 重复：${pid}`, entry);
        seenPlacementIds.add(pid);
        const sceneKey = `${entry.sceneId}::${pid}`;
        if (seenScenePlacements.has(sceneKey)) pushError('duplicateScenePlacement', `sceneId+placementId 重复：${sceneKey}`, entry);
        seenScenePlacements.add(sceneKey);
      }
      if (typeof entry.nodeRef !== 'string' || !entry.nodeRef.trim()) {
        pushError('directNodeRefRequired', `direct 矿点 ${id} 必须有非空 nodeRef`, entry);
      }
      if (entry.siteId !== null && entry.siteId !== undefined) {
        pushError('directSiteIdForbidden', `direct 矿点 ${id} 的 siteId 必须为 null`, entry);
      }
      const nodeDef = lookupNode && entry.nodeRef ? lookupNode(entry.nodeRef) : null;
      if (lookupNode && entry.nodeRef && !nodeDef) {
        pushError('unknownNodeRef', `矿点 ${id} 的 nodeRef=${entry.nodeRef} 在 resourceNodes 中不存在`, entry);
      }
      if (nodeDef && nodeDef.itemId && entry.itemId !== nodeDef.itemId) {
        pushError('itemIdNodeMismatch', `矿点 ${id} itemId(${entry.itemId}) 与 ${entry.nodeRef}.itemId(${nodeDef.itemId}) 不一致`, entry);
      }

      if (pid && typeof entry.factPath === 'string') {
        const { supplied, placement } = findPlacementInSources(entry.sceneId, pid, options);
        if (supplied && !placement) {
          pushError('placementNotFound', `场景 ${entry.sceneId} 中找不到 direct 矿点 placement ${pid}`, entry);
        } else if (placement) {
          if (placement.spawnMode === 'story') {
            pushError('storySpawnModeForbidden', `placement ${pid} 禁止 spawnMode:'story'（会忽略 spawnWhen）`, entry);
          }
          if (placement.count != null) {
            pushError('veinCountForbidden', `placement ${pid} 禁止声明 count（会派生 id-N 破坏墓碑/账本一一对应）`, entry);
          }
          if (placement.kind !== 'resourceNode') {
            pushError('placementKindMismatch', `placement ${pid} kind 必须为 resourceNode`, entry);
          }
          if (placement.ref != null && placement.ref !== entry.nodeRef) {
            pushError('placementRefMismatch', `placement ${pid} ref(${placement.ref}) 与目录 nodeRef(${entry.nodeRef}) 不一致`, entry);
          }
          if (!isExpectedSpawnWhen(placement.spawnWhen, entry.factPath)) {
            pushError('spawnWhenMismatch', `placement ${pid} spawnWhen 必须严格为 storyState.prospected.${entry.factPath} equals true`, entry);
          }
          const px = Number.isFinite(placement._localX) ? placement._localX : placement.x;
          const py = Number.isFinite(placement._localY) ? placement._localY : placement.y;
          if (Number(px) !== Number(entry.x) || Number(py) !== Number(entry.y)) {
            pushError('placementCoordMismatch', `矿点 ${id} 目录局部坐标 (${entry.x},${entry.y}) 与 placement (${px},${py}) 不一致`, entry);
          }
        }
      }
    } else if (entry.mode === 'city') {
      if (entry.placementId !== null && entry.placementId !== undefined) {
        pushError('cityPlacementIdForbidden', `city 产业情报点 ${id} 的 placementId 必须为 null`, entry);
      }
      if (entry.nodeRef !== null && entry.nodeRef !== undefined) {
        pushError('cityNodeRefForbidden', `city 产业情报点 ${id} 的 nodeRef 必须为 null`, entry);
      }
      if (typeof entry.siteId !== 'string' || !entry.siteId.trim()) {
        pushError('citySiteIdRequired', `city 产业情报点 ${id} 的 siteId 必须非空`, entry);
      } else if (checkSiteMembership && !hinterlandSites.some(site => site?.id === entry.siteId)) {
        pushError('unknownHinterlandSite', `city 情报点 ${id} 指向不存在的辖区产业 ${entry.siteId}`, entry);
      }
    }
  }

  // 反向校验：hinterlandSites.depositId 非空时必须指向 mode:'city' 且 siteId 回指本产业的目录项
  if (hinterlandSites) {
    const byId = new Map(deposits.filter(item => item?.id).map(item => [item.id, item]));
    for (const site of hinterlandSites) {
      if (!site || site.depositId == null || site.depositId === '') continue;
      const target = byId.get(site.depositId);
      if (!target || target.mode !== 'city' || target.siteId !== site.id) {
        errors.push({
          code: 'invalidHinterlandDepositRef',
          message: `辖区产业 ${site.id} 的 depositId=${site.depositId} 未指向 siteId 匹配的回指 city 目录项`,
          depositId: String(site.depositId)
        });
      }
    }
  }

  // 营地锚点重叠警告（warnings 不阻断）：支持局部坐标 campAnchors 或 worldLocations 中的营地锚
  const campAnchors = [];
  if (Array.isArray(options.campAnchors)) {
    for (const anchor of options.campAnchors) {
      if (!anchor || !Number.isFinite(Number(anchor.x)) || !Number.isFinite(Number(anchor.y))) continue;
      campAnchors.push(anchor);
    }
  }
  if (Array.isArray(options.worldLocations)) {
    for (const loc of options.worldLocations) {
      if (!loc || (loc.kind !== 'camp' && loc.kind !== 'campAnchor' && loc.type !== 'camp')) continue;
      const lx = Number(loc.localX ?? loc.x);
      const ly = Number(loc.localY ?? loc.y);
      if (Number.isFinite(lx) && Number.isFinite(ly)) campAnchors.push({ sceneId: loc.sceneId, x: lx, y: ly });
    }
  }
  const minCampClearance = Number(options.minCampClearance) > 0 ? Number(options.minCampClearance) : 260;
  for (const entry of deposits) {
    if (entry?.mode !== 'direct') continue;
    for (const anchor of campAnchors) {
      if (anchor.sceneId && entry.sceneId && anchor.sceneId !== entry.sceneId) continue;
      if (Math.hypot(Number(anchor.x) - Number(entry.x), Number(anchor.y) - Number(entry.y)) < minCampClearance) {
        warnings.push({
          code: 'veinNearCampAnchor',
          message: `矿点 ${entry.id} 距营地锚点过近（<${minCampClearance}px），注意避开栅栏圈重叠`,
          depositId: entry.id,
          placementId: entry.placementId || null
        });
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * S02 旧假矿 S02-camp-mine-point 幂等退役清理：
 * - canonical 条目保留（改永不触发 spawnWhen 后 _findPlacement 仍可查）；
 * - 已有 removed:true 墓碑时直接 O(1) 跳过；旧档未墓碑或存在 live 实体时补 tombstonePlacement；
 * - canonical 缺失时不抛错、不向外冒 placementNotFound 异常。
 */
export function retireLegacyS02MineProp(placementsRuntime, {
  placementId = LEGACY_S02_MINE_PLACEMENT_ID,
  reason = 'retiredPlaceholderMine'
} = {}) {
  if (!placementsRuntime) return { ok: false, code: 'placementsRuntimeUnavailable' };
  try {
    const existing = placementsRuntime.pendingPlacementStates?.get?.(placementId);
    if (existing?.removed === true && placementsRuntime.findLivePlacementValue?.(placementId) == null) {
      return { ok: true, alreadyRetired: true, tombstoned: false };
    }
    const canonical = placementsRuntime._findPlacement?.(placementId)
      || placementsRuntime.getPlacements?.()?.find?.(item => item?.id === placementId)
      || (Array.isArray(placementsRuntime.placements) ? placementsRuntime.placements.find(item => item?.id === placementId) : null);
    if (!canonical && typeof placementsRuntime._findPlacement === 'function') {
      return { ok: true, skipped: true, code: 'canonicalAbsent' };
    }
    const result = placementsRuntime.tombstonePlacement?.(placementId, { reason });
    return result || { ok: false, code: 'tombstoneUnavailable' };
  } catch (error) {
    return { ok: false, code: 'retireLegacyMineFailed', error: error?.message || String(error) };
  }
}

export class VeinLedgerService {
  /**
   * @param {Object} options
   * @param {Function} options.getStoryState - () => storyState
   * @param {Function} options.commitStoryState - nextStoryState => void
   * @param {Function} [options.getDepositByPlacementId]
   * @param {Function} [options.getDepositById]
   * @param {Function} [options.getNodeBase] - nodeRef => resourceNodes 定义
   * @param {Object} [options.foodLedger] - 仅借用可选能力（幂等主账存 storyState.veinOperations）
   * @param {Function} [options.getCurrentDay]
   * @param {Function} [options.getSceneOffset] - sceneId => {x,y}（worldIndex.getOffset 适配）
   * @param {Function|Object} [options.placementsRuntime] - 场景放置运行时或其 getter
   * @param {Function} [options.getPlacementsRuntime]
   * @param {Function} [options.getPlacementById] - 查询 placement 定义（读 overrides.remaining）
   * @param {Function} [options.refreshPlacementsByIds] - 自定义 placement 刷新适配器（可选）
   * @param {Function} [options.onVeinDepleted] - (placementId) => void 采空回调
   * @param {Function} [options.onTombstonePlacement] - (placementId, state) => any 墓碑执行器
   * @param {Object|Array} [options.catalog] - resourceDeposits 配置（含 prospecting/deposits）
   * @param {Object|Array} [options.resourceNodes] - 可选，缺省 getNodeBase 时的注册表
   * @param {Array} [options.hinterlandSites] - 辖区产业静态表（用于 getResourceSiteState 缺省推导与标签）
   */
  constructor(options = {}) {
    this._getStoryState = typeof options.getStoryState === 'function' ? options.getStoryState : () => ({});
    this._commitStoryState = typeof options.commitStoryState === 'function' ? options.commitStoryState : null;
    const catalog = normalizeResourceDepositsCatalog(options.catalog ?? options.deposits ?? { deposits: [] });
    this.prospecting = catalog.prospecting;
    this.deposits = catalog.deposits;

    this._byId = new Map();
    this._byPlacementId = new Map();
    this._byScene = new Map();
    for (const deposit of this.deposits) {
      if (!isPlainObject(deposit)) continue;
      if (deposit.id) this._byId.set(String(deposit.id), deposit);
      if (deposit.placementId) {
        this._byPlacementId.set(String(deposit.placementId), deposit);
        const sceneId = String(deposit.sceneId || '');
        if (!this._byScene.has(sceneId)) this._byScene.set(sceneId, []);
        this._byScene.get(sceneId).push(deposit);
      } else {
        const sceneId = String(deposit.sceneId || '');
        if (!this._byScene.has(sceneId)) this._byScene.set(sceneId, []);
        this._byScene.get(sceneId).push(deposit);
      }
    }

    this._externalGetById = typeof options.getDepositById === 'function' ? options.getDepositById : null;
    this._externalGetByPlacement = typeof options.getDepositByPlacementId === 'function' ? options.getDepositByPlacementId : null;
    this.getNodeBase = typeof options.getNodeBase === 'function'
      ? options.getNodeBase
      : (() => {
        const lookup = normalizeLookup(options.resourceNodes);
        return lookup ? nodeRef => lookup(nodeRef) : () => null;
      })();
    this.foodLedger = options.foodLedger || null;
    this._getCurrentDay = typeof options.getCurrentDay === 'function'
      ? options.getCurrentDay
      : () => Number(this._getStoryState()?.day) || 1;

    this._getSceneOffsetFn = typeof options.getSceneOffset === 'function'
      ? options.getSceneOffset
      : (options.worldIndex && typeof options.worldIndex.getOffset === 'function'
        ? sceneId => options.worldIndex.getOffset(sceneId)
        : (typeof options.getWorldIndex === 'function'
          ? sceneId => options.getWorldIndex()?.getOffset?.(sceneId)
          : null));
    this._offsetCache = new Map();
    this._worldPosCache = new Map();

    const placementsRef = options.placementsRuntime || null;
    this._getPlacementsRuntime = typeof options.getPlacementsRuntime === 'function'
      ? options.getPlacementsRuntime
      : (typeof placementsRef === 'function' ? placementsRef : () => placementsRef);
    this._getPlacementById = typeof options.getPlacementById === 'function' ? options.getPlacementById : null;
    this.refreshPlacementsByIds = typeof options.refreshPlacementsByIds === 'function' ? options.refreshPlacementsByIds : null;
    this.onVeinDepleted = typeof options.onVeinDepleted === 'function' ? options.onVeinDepleted : null;
    this.onTombstonePlacement = typeof options.onTombstonePlacement === 'function' ? options.onTombstonePlacement : null;
    this._hinterlandSites = Array.isArray(options.hinterlandSites) ? options.hinterlandSites : [];
  }

  // ─── 目录与坐标只读索引 ──────────────────────────────────

  getDepositById(depositId) {
    if (depositId == null) return null;
    const key = String(depositId);
    if (this._externalGetById) {
      const external = this._externalGetById(key);
      if (external) return external;
    }
    return this._byId.get(key) || null;
  }

  getDepositByPlacementId(placementId) {
    if (placementId == null) return null;
    const key = String(placementId);
    if (this._externalGetByPlacement) {
      const external = this._externalGetByPlacement(key);
      if (external) return external;
    }
    return this._byPlacementId.get(key) || null;
  }

  getDirectDepositByPlacementId(placementId) {
    const deposit = this.getDepositByPlacementId(placementId);
    return deposit && deposit.mode === 'direct' ? deposit : null;
  }

  getSceneBucket(sceneId) {
    return this._byScene.get(String(sceneId || '')) || [];
  }

  /** 场景偏移缓存（局部坐标 ↔ 世界坐标唯一换算入口）；流式 worldIndex 就绪后调 refreshWorldOffsets()。 */
  getSceneOffset(sceneId) {
    const key = String(sceneId || '');
    if (this._offsetCache.has(key)) return this._offsetCache.get(key);
    let offset = null;
    try {
      offset = this._getSceneOffsetFn ? this._getSceneOffsetFn(key) : null;
    } catch (_) {
      offset = null;
    }
    const normalized = Object.freeze({
      x: Number.isFinite(Number(offset?.x)) ? Number(offset.x) : 0,
      y: Number.isFinite(Number(offset?.y)) ? Number(offset.y) : 0
    });
    this._offsetCache.set(key, normalized);
    return normalized;
  }

  /** 世界索引/流式偏移就绪后重建一次缓存（M2 §2.2）。 */
  refreshWorldOffsets() {
    this._offsetCache.clear();
    this._worldPosCache.clear();
  }

  /** 返回目录项的世界坐标 { x, y }（只读冻结对象，带缓存零逐帧重算）。 */
  getWorldPosition(depositOrId) {
    const deposit = typeof depositOrId === 'object' && depositOrId !== null
      ? depositOrId
      : this.getDepositById(depositOrId);
    if (!deposit) return null;
    if (this._worldPosCache.has(deposit)) return this._worldPosCache.get(deposit);
    const offset = this.getSceneOffset(deposit.sceneId);
    const pos = Object.freeze({
      x: Number(deposit.x) + offset.x,
      y: Number(deposit.y) + offset.y
    });
    this._worldPosCache.set(deposit, pos);
    return pos;
  }

  getCurrentDay() {
    try {
      const day = Number(this._getCurrentDay());
      return Number.isFinite(day) ? day : 1;
    } catch (_) {
      return 1;
    }
  }

  _readStory() {
    const story = this._getStoryState();
    return isPlainObject(story) ? story : {};
  }

  _commitStory(nextStory) {
    if (!this._commitStoryState) return false;
    this._commitStoryState(nextStory);
    return true;
  }

  // ─── 静态储量与揭示只读查询（热路径零深拷贝、零写黑板） ─────

  getInitialRemaining(placementId) {
    const deposit = this.getDirectDepositByPlacementId(placementId);
    if (!deposit) return 0;
    let placement = null;
    try {
      placement = this._getPlacementById
        ? this._getPlacementById(placementId)
        : (this._getPlacementsRuntime?.()?._findPlacement?.(placementId) || null);
    } catch (_) {
      placement = null;
    }
    const overrideRemaining = placement?.overrides?.remaining;
    if (overrideRemaining != null && Number.isFinite(Number(overrideRemaining))) {
      return toNonNegativeInt(overrideRemaining);
    }
    const nodeBase = this.getNodeBase(deposit.nodeRef);
    return toNonNegativeInt(nodeBase?.remaining ?? nodeBase?.maxRemaining, 0);
  }

  getVeinEntry(placementId) {
    return this._readStory().veins?.[placementId] || null;
  }

  getRemaining(placementId) {
    const entry = this.getVeinEntry(placementId);
    if (entry && Number.isFinite(Number(entry.remaining))) {
      return toNonNegativeInt(entry.remaining);
    }
    return this.getInitialRemaining(placementId);
  }

  isDepleted(placementId) {
    const entry = this.getVeinEntry(placementId);
    if (entry?.depleted === true) return true;
    return this.getRemaining(placementId) <= 0;
  }

  isProspected(depositId) {
    const deposit = this.getDepositById(depositId);
    if (!deposit || typeof deposit.factPath !== 'string') return false;
    const check = validateFactPath(deposit.factPath);
    if (!check.ok) return false;
    return readFactByPath(this._readStory().prospected, check.segments) === true;
  }

  /**
   * 圆形范围目录项过滤：x/y 为**世界坐标**（与 deposit 的缓存 worldX/worldY 比较）；
   * sceneId 非空时只遍历该场景预分桶数组，sceneId 为空时跨全部场景分桶查询。
   */
  getDepositsInCircle(sceneId, x, y, radius, { onlyUnprospected = false } = {}) {
    const cx = Number(x);
    const cy = Number(y);
    const r = Number(radius);
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r < 0) return [];
    const buckets = sceneId
      ? [this.getSceneBucket(sceneId)]
      : [...this._byScene.values()];
    const result = [];
    for (const bucket of buckets) {
      for (const deposit of bucket) {
        const pos = this.getWorldPosition(deposit);
        if (!pos) continue;
        if (Math.hypot(pos.x - cx, pos.y - cy) > r) continue;
        if (onlyUnprospected && this.isProspected(deposit.id)) continue;
        result.push(deposit);
      }
    }
    return result;
  }

  // ─── 持久幂等键（存于 storyState.veinOperations，随黑板进存档） ─

  _hasOperation(story, operationId) {
    if (!operationId) return false;
    const list = Array.isArray(story?.veinOperations) ? story.veinOperations : [];
    return list.includes(String(operationId));
  }

  _appendOperation(list, operationId) {
    const next = Array.isArray(list) ? [...list, String(operationId)] : [String(operationId)];
    return next.length > MAX_VEIN_OPERATIONS ? next.slice(next.length - MAX_VEIN_OPERATIONS) : next;
  }

  // ─── 揭示写入（M2 初勘/远勘/剧情直揭共用） ─────────────────

  revealDeposits(depositIds, { operationId = null } = {}) {
    const rawIds = Array.isArray(depositIds) ? depositIds : [];
    const uniqueIds = [...new Set(rawIds.map(id => String(id ?? '').trim()).filter(Boolean))];
    const validDeposits = [];
    for (const id of uniqueIds) {
      const deposit = this.getDepositById(id);
      if (deposit && typeof deposit.factPath === 'string' && validateFactPath(deposit.factPath).ok) {
        validDeposits.push(deposit);
      }
    }
    if (validDeposits.length === 0) {
      return { ok: true, revealedIds: [], newlyRevealedIds: [], changed: false, idempotent: false };
    }
    const opKey = operationId != null ? String(operationId).trim() : '';
    if (!opKey) {
      return { ok: false, code: 'operationIdRequired', revealedIds: [], newlyRevealedIds: [], changed: false };
    }

    const story = this._readStory();
    const validIds = validDeposits.map(dep => dep.id);
    if (this._hasOperation(story, opKey)) {
      return { ok: true, idempotent: true, revealedIds: validIds, newlyRevealedIds: [], changed: false };
    }

    let prospected = isPlainObject(story.prospected) ? { ...story.prospected } : {};
    let veins = isPlainObject(story.veins) ? { ...story.veins } : {};
    const newlyRevealedIds = [];
    const day = this.getCurrentDay();

    for (const deposit of validDeposits) {
      const check = validateFactPath(deposit.factPath);
      const already = readFactByPath(prospected, check.segments) === true;
      if (!already) newlyRevealedIds.push(deposit.id);
      prospected = writeFactByPathImmutable(prospected, check.segments, true);

      if (deposit.mode === 'direct' && deposit.placementId) {
        const pid = String(deposit.placementId);
        const existing = veins[pid];
        const initial = existing && Number.isFinite(Number(existing.initialRemaining))
          ? toNonNegativeInt(existing.initialRemaining)
          : this.getInitialRemaining(pid);
        const remaining = existing && Number.isFinite(Number(existing.remaining))
          ? toNonNegativeInt(existing.remaining)
          : initial;
        veins[pid] = {
          depositId: deposit.id,
          remaining,
          initialRemaining: initial,
          depleted: remaining <= 0,
          mode: 'direct',
          siteId: null,
          lastOperationId: existing?.lastOperationId || opKey,
          updatedDay: day
        };
      }
    }

    // touchedDirectPids 记录本次直接矿点（保留扩展位，无外部副作用）

    const nextStory = {
      ...story,
      prospected,
      veins,
      veinOperations: this._appendOperation(story.veinOperations, opKey)
    };
    if (!this._commitStory(nextStory)) {
      return { ok: false, code: 'storyStateCommitUnavailable', revealedIds: [], newlyRevealedIds: [], changed: false };
    }
    return {
      ok: true,
      idempotent: false,
      revealedIds: validIds,
      newlyRevealedIds,
      changed: newlyRevealedIds.length > 0
    };
  }

  /**
   * 统一揭示结算入口（M2 §3）：写事实与初始账本 → 当前场景立即 spawn 条件重评 → alignEntityNode。
   * 不发任何剧情事件，newlyRevealedDeposits 交由调用方决定文案与事件。
   */
  revealAndRefresh(depositIds, { operationId = null, source = null } = {}) {
    void source;
    const rawIds = Array.isArray(depositIds) ? depositIds : [];
    const validIds = [...new Set(rawIds.map(id => String(id ?? '').trim()).filter(Boolean))]
      .filter(id => this.getDepositById(id));
    if (validIds.length === 0) {
      return { ok: true, newlyRevealedIds: [], newlyRevealedDeposits: [] };
    }
    const result = this.revealDeposits(validIds, { operationId });
    if (!result.ok) {
      return {
        ok: false,
        code: result.code || 'revealFailed',
        newlyRevealedIds: [],
        newlyRevealedDeposits: []
      };
    }

    // 收集全部 direct placementId（spawn 自身对 alreadySpawned 幂等、对 tombstone 与 spawnWhen 严格过滤；
    // 幂等重放时也确保漏生成的当前场景矿实体能被补齐）
    const directPlacementIds = [];
    for (const id of validIds) {
      const deposit = this.getDepositById(id);
      if (deposit?.mode === 'direct' && deposit.placementId) directPlacementIds.push(String(deposit.placementId));
    }

    const placements = this._getPlacementsRuntime?.() || null;
    const alignLive = () => {
      for (const pid of directPlacementIds) {
        const live = placements?.findLivePlacementValue?.(pid);
        if (live) this.alignEntityNode(live, pid);
      }
    };

    try {
      if (this.refreshPlacementsByIds) {
        Promise.resolve(this.refreshPlacementsByIds(directPlacementIds)).then(alignLive).catch(error => {
          console.warn('[VeinLedgerService] refreshPlacementsByIds 失败', error);
        });
      } else if (placements && typeof placements.spawn === 'function' && directPlacementIds.length > 0) {
        Promise.resolve(placements.spawn({ placementIds: directPlacementIds })).then(alignLive).catch(error => {
          console.warn('[VeinLedgerService] 揭示后 placement 刷新失败', error);
        });
      }
    } catch (error) {
      console.warn('[VeinLedgerService] 揭示后 placement 刷新异常', error);
    }
    alignLive();

    const newlyRevealedIds = Array.isArray(result.newlyRevealedIds) ? result.newlyRevealedIds : [];
    return {
      ok: true,
      idempotent: result.idempotent === true,
      newlyRevealedIds,
      newlyRevealedDeposits: newlyRevealedIds.map(id => this.getDepositById(id)).filter(Boolean)
    };
  }

  // ─── 储量扣减（M3 手采与民夫外勤唯一入口，仅 direct） ───────

  consumeVein(placementId, requestedAmount, { operationId = null, autoOperationKeyPrefix = null } = {}) {
    const pid = placementId != null ? String(placementId).trim() : '';
    const deposit = pid ? this.getDirectDepositByPlacementId(pid) : null;
    if (!pid || !deposit || deposit.mode !== 'direct') {
      return { ok: false, code: 'veinNotDirectMine', accepted: 0 };
    }

    const story = this._readStory();
    const remainingBefore = this.getRemaining(pid);
    const explicitKey = operationId != null ? String(operationId).trim() : '';
    const prefix = autoOperationKeyPrefix != null ? String(autoOperationKeyPrefix).trim() : '';
    if (!explicitKey && !prefix) {
      return { ok: false, code: 'operationIdRequired', accepted: 0, remaining: remainingBefore, depleted: remainingBefore <= 0 };
    }

    let resolvedOperationId = explicitKey;
    let nextSeq = Number.isFinite(Number(story.veinAutoSeq)) ? Math.floor(Number(story.veinAutoSeq)) : 0;
    if (!explicitKey) {
      nextSeq += 1;
      resolvedOperationId = `${prefix}:${nextSeq}`;
    }

    if (this._hasOperation(story, resolvedOperationId)) {
      return {
        ok: true,
        idempotent: true,
        accepted: 0,
        remaining: remainingBefore,
        depleted: this.isDepleted(pid),
        operationId: resolvedOperationId
      };
    }

    const amount = Math.min(Math.max(0, Math.floor(Number(requestedAmount) || 0)), remainingBefore);
    if (amount <= 0) {
      return {
        ok: false,
        code: 'veinDepleted',
        accepted: 0,
        remaining: remainingBefore,
        depleted: remainingBefore <= 0
      };
    }

    const nextRemaining = remainingBefore - amount;
    const existing = story.veins?.[pid];
    const initialRemaining = existing && Number.isFinite(Number(existing.initialRemaining))
      ? toNonNegativeInt(existing.initialRemaining)
      : this.getInitialRemaining(pid);
    const nextVeins = {
      ...(isPlainObject(story.veins) ? story.veins : {}),
      [pid]: {
        depositId: deposit.id,
        remaining: nextRemaining,
        initialRemaining,
        depleted: nextRemaining <= 0,
        mode: 'direct',
        siteId: null,
        lastOperationId: resolvedOperationId,
        updatedDay: this.getCurrentDay()
      }
    };
    const nextStory = {
      ...story,
      veins: nextVeins,
      veinOperations: this._appendOperation(story.veinOperations, resolvedOperationId)
    };
    if (!explicitKey) nextStory.veinAutoSeq = nextSeq;

    if (!this._commitStory(nextStory)) {
      return { ok: false, code: 'storyStateCommitUnavailable', accepted: 0, remaining: remainingBefore, depleted: remainingBefore <= 0 };
    }

    if (nextRemaining <= 0) {
      // 采空立即永久墓碑下架：onVeinDepleted 注入回调与默认 placements 墓碑双保险（幂等），
      // 回调异常绝不向上抛出破坏已提交的账本事务。
      try { this.onVeinDepleted?.(pid); } catch (error) { console.warn('[VeinLedgerService] onVeinDepleted 回调异常', error); }
      this.tombstoneVeinPlacement(pid);
    }

    return {
      ok: true,
      accepted: amount,
      remaining: nextRemaining,
      depleted: nextRemaining <= 0,
      operationId: resolvedOperationId,
      ...(explicitKey ? {} : { nextSeq })
    };
  }

  /** 补偿性回补（预留 rollback 接口；normal 手采 policy 不在 consumeVein 后串非幂等 commit）。 */
  refundVein(placementId, amount, { operationId = null } = {}) {
    const pid = placementId != null ? String(placementId) : '';
    const deposit = this.getDirectDepositByPlacementId(pid);
    const qty = Math.max(0, Math.floor(Number(amount) || 0));
    if (!pid || !deposit || qty <= 0) return { ok: false, code: 'refundInvalid', accepted: 0 };
    const story = this._readStory();
    const opKey = operationId != null ? String(operationId) : '';
    if (opKey && this._hasOperation(story, opKey)) {
      return { ok: true, idempotent: true, accepted: 0, remaining: this.getRemaining(pid) };
    }
    const current = this.getRemaining(pid);
    const initial = this.getInitialRemaining(pid);
    void initial;
    const nextRemaining = current + qty;
    const nextVeins = {
      ...(isPlainObject(story.veins) ? story.veins : {}),
      [pid]: {
        depositId: deposit.id,
        remaining: nextRemaining,
        initialRemaining: this.getInitialRemaining(pid),
        depleted: nextRemaining <= 0,
        mode: 'direct',
        siteId: null,
        lastOperationId: opKey || story.veins?.[pid]?.lastOperationId || null,
        updatedDay: this.getCurrentDay()
      }
    };
    const nextStory = { ...story, veins: nextVeins };
    if (opKey) nextStory.veinOperations = this._appendOperation(story.veinOperations, opKey);
    if (!this._commitStory(nextStory)) return { ok: false, code: 'storyStateCommitUnavailable', accepted: 0 };
    return { ok: true, accepted: qty, remaining: nextRemaining, depleted: nextRemaining <= 0 };
  }

  tombstoneVeinPlacement(placementId, state = { reason: 'resourceNodeDepleted' }) {
    try {
      if (this.onTombstonePlacement) return this.onTombstonePlacement(placementId, state);
      const placements = this._getPlacementsRuntime?.() || null;
      if (placements && typeof placements.tombstonePlacement === 'function') {
        return placements.tombstonePlacement(placementId, state);
      }
    } catch (error) {
      console.warn('[VeinLedgerService] tombstonePlacement 异常', placementId, error);
    }
    return { ok: false, code: 'tombstoneUnavailable' };
  }

  /**
   * 实体生成/恢复时对齐账本（只减不增、绝不复活）：
   * - 非目录 direct 矿点直接跳过（S01 枯木等完全不受影响）；
   * - 账本余量为 0 → node.remaining=0/depleted=true 并立即墓碑下架；
   * - 实体 remaining > 账本 → 向下对齐实体；
   * - 实体 remaining < 账本（极端时序兜底）→ 以较小者为准回写账本，不把已采量加回去。
   */
  alignEntityNode(entity, placementId = null) {
    const pid = placementId || entity?.placementId || entity?.id || null;
    const deposit = pid ? this.getDirectDepositByPlacementId(pid) : null;
    if (!deposit) return { ok: true, skipped: true };
    const node = entity?.getComponent?.('resourceNode') || (entity?.resourceNode && typeof entity.resourceNode === 'object' ? entity.resourceNode : null);
    if (!node) return { ok: true, skipped: true };

    const ledgerRemaining = this.getRemaining(pid);
    const entityRemaining = toNonNegativeInt(node.remaining, 0);
    if (ledgerRemaining <= 0) {
      node.remaining = 0;
      node.depleted = true;
      this.tombstoneVeinPlacement(pid, { reason: 'resourceNodeDepleted' });
      return { ok: true, action: 'tombstoned', remaining: 0 };
    }
    if (entityRemaining > ledgerRemaining) {
      node.remaining = ledgerRemaining;
      node.depleted = false;
      return { ok: true, action: 'entityClamped', remaining: ledgerRemaining };
    }
    if (entityRemaining < ledgerRemaining) {
      const story = this._readStory();
      const existing = story.veins?.[pid];
      const nextVeins = {
        ...(isPlainObject(story.veins) ? story.veins : {}),
        [pid]: {
          depositId: deposit.id,
          remaining: entityRemaining,
          initialRemaining: existing && Number.isFinite(Number(existing.initialRemaining)) ? toNonNegativeInt(existing.initialRemaining) : this.getInitialRemaining(pid),
          depleted: entityRemaining <= 0,
          mode: 'direct',
          siteId: null,
          lastOperationId: existing?.lastOperationId || 'vein:entityAlign',
          updatedDay: this.getCurrentDay()
        }
      };
      this._commitStory({ ...story, veins: nextVeins });
      if (entityRemaining <= 0) {
        node.depleted = true;
        this.tombstoneVeinPlacement(pid, { reason: 'resourceNodeDepleted' });
        return { ok: true, action: 'ledgerSyncedToEntityDepleted', remaining: 0 };
      }
      node.depleted = false;
      return { ok: true, action: 'ledgerSyncedToEntity', remaining: entityRemaining };
    }
    return { ok: true, action: 'unchanged', remaining: ledgerRemaining };
  }

  /** 世界加载/进场后对齐当前内存中已生成的勘探矿实体（只减不增，离屏实体等 spawn 钩子对齐）。 */
  alignLoadedProspectedEntities() {
    const placements = this._getPlacementsRuntime?.() || null;
    if (!placements?.findLivePlacementValue) return { ok: false, code: 'placementsUnavailable', aligned: 0 };
    let aligned = 0;
    for (const pid of this._byPlacementId.keys()) {
      const live = placements.findLivePlacementValue(pid);
      if (live) {
        this.alignEntityNode(live, pid);
        aligned += 1;
      }
    }
    return { ok: true, aligned };
  }

  // ─── 辖区产业状态默认读取（M1 定义缺省，M4 已写同槽位字段） ──

  getResourceSiteState(siteId, hinterlandSites = null) {
    const key = String(siteId || '');
    const existing = this._readStory().resourceSites?.[key];
    if (isPlainObject(existing)) return { ...existing };
    const sites = Array.isArray(hinterlandSites) && hinterlandSites.length > 0 ? hinterlandSites : this._hinterlandSites;
    const site = sites.find(item => item?.id === key) || null;
    return {
      ownerFactionId: site?.initialOwnerFactionId || null,
      damageRatio: 0,
      hostCityId: site?.hostCityId || null
    };
  }

  // ─── 目录静态校验代理（支持静态与实例调用） ───────────────

  static validateProject(options = {}) {
    return validateResourceDeposits(options);
  }

  validateProject(options = {}) {
    return validateResourceDeposits({
      ...options,
      catalog: options.catalog ?? { prospecting: this.prospecting, deposits: this.deposits }
    });
  }

  // ─── M1 §5 触发器/任务奖励可达领域命令（永不抛裸异常） ─────

  executeCommand(command, params = {}) {
    try {
      const key = String(command || '');
      if (key === 'resource.revealVeins') {
        const operationId = params.operationId != null ? String(params.operationId) : '';
        if (!operationId) return { ok: false, code: 'operationIdRequired', message: '揭示矿脉需要稳定 operationId' };
        const result = this.revealAndRefresh(params.depositIds, { operationId, source: params.source || 'command' });
        return result.ok ? { ok: true, count: result.newlyRevealedIds.length, ...result } : result;
      }
      if (key === 'resource.grantVeinReport') {
        const ids = this.getDepositsInCircle(
          params.sceneId ?? null,
          Number(params.centerX),
          Number(params.centerY),
          Number(params.radius)
        ).filter(dep => dep.mode === 'direct' && !this.isProspected(dep.id)).map(dep => dep.id);
        const operationId = params.operationId != null && String(params.operationId).trim()
          ? String(params.operationId)
          : null;
        if (ids.length === 0) return { ok: true, count: 0, revealedCount: 0, depositIds: [] };
        if (!operationId) return { ok: false, code: 'operationIdRequired', message: '矿脉情报揭示需要稳定 operationId' };
        const result = this.revealAndRefresh(ids, { operationId, source: params.source || 'grantVeinReport' });
        if (!result.ok) return result;
        return { ok: true, count: result.newlyRevealedIds.length, revealedCount: result.newlyRevealedIds.length, depositIds: result.newlyRevealedIds };
      }
      return { ok: false, code: 'unknownResourceCommand', command: key };
    } catch (error) {
      return { ok: false, code: 'resourceCommandFailed', message: error?.message || String(error) };
    }
  }
}

export function createVeinLedgerService(options = {}) {
  return new VeinLedgerService(options);
}

export default VeinLedgerService;
