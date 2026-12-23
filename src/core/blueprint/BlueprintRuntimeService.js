/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * BlueprintRuntimeService
 *
 * §2.2 运行时按建筑蓝图实例化：
 * - 读取蓝图 scene 布局（坐标原点 = meta.campAnchor），按实例中心投影为 placement 定义；
 * - 实例状态（blueprintId / level / sceneId / center / 自动挪位偏移）持久化到 storyState.blueprintInstances；
 * - 场景投影合并（mergeInstancePlacementsForScene）时自动并入当前场景的活动实例，读档/流式重建可恢复；
 * - 升级走等级差分：同 objectKey 且定义未变的 placement 保留 live 实体；新增/变化项重新落位；
 *   旧等级移除项销毁并从投影移除；锚点被占时自动螺旋搜索最近空闲位置（偏移持久化，重建一致）。
 *
 * 该服务只负责“蓝图内容 → 运行时 placement”，不直接处理粮账/剧情/升级按钮。
 */

import { SceneObjectProjector } from '../scene/SceneObjectProjector.js';
import { createBlueprintRegistry } from './BuildingBlueprints.js';

const PLACEMENT_META_KEYS = new Set([
  'id', 'sceneId', 'group', 'blueprintInstanceId', 'blueprintId', 'blueprintType', 'blueprintLevel', 'blueprintObjectKey',
  '_localX', '_localY', '_worldOffset', '_worldOffsetApplied'
]);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function isFinitePos(value) {
  return value && Number.isFinite(Number(value.x)) && Number.isFinite(Number(value.y));
}

function placementSignature(placement = {}) {
  const normalized = {};
  for (const [key, value] of Object.entries(placement || {})) {
    if (PLACEMENT_META_KEYS.has(key)) continue;
    if (key.startsWith('_')) continue;
    normalized[key] = value;
  }
  return JSON.stringify(normalized);
}

export class BlueprintRuntimeService {
  constructor({
    scene = null,
    getScene = null,
    getBlueprints = null,
    getPlacementRuntime = null,
    getBlackboard = null,
    getCurrentSceneId = null,
    minSpacing = 42
  } = {}) {
    this._scene = scene;
    this._getScene = typeof getScene === 'function' ? getScene : () => scene;
    this._getBlueprints = typeof getBlueprints === 'function' ? getBlueprints : null;
    this._getPlacementRuntime = typeof getPlacementRuntime === 'function' ? getPlacementRuntime : null;
    this._getBlackboard = typeof getBlackboard === 'function' ? getBlackboard : null;
    this._getCurrentSceneId = typeof getCurrentSceneId === 'function' ? getCurrentSceneId : null;
    this.minSpacing = Math.max(8, Number(minSpacing) || 42);
    this._blueprintSourceCache = null;
    this._registryCache = null;
    this._memoryInstances = null;
    this._projector = new SceneObjectProjector();
  }

  _sceneRef() {
    return this._getScene?.() || this._scene || null;
  }

  _registry() {
    let source = this._getBlueprints?.() || null;
    if (!source) {
      const scene = this._sceneRef();
      const project = scene?.gameLoader?.project || null;
      source = project?.buildingBlueprints || project?.blueprints || null;
    }
    if (!source) return null;
    if (this._blueprintSourceCache === source && this._registryCache) return this._registryCache;
    this._blueprintSourceCache = source;
    this._registryCache = createBlueprintRegistry(source);
    return this._registryCache;
  }

  _placementRuntime() {
    const direct = this._getPlacementRuntime?.() || null;
    if (direct) return direct;
    const scene = this._sceneRef();
    return scene?.context?.services?.placements || scene?.placements || null;
  }

  _blackboard() {
    const direct = this._getBlackboard?.() || null;
    if (direct) return direct;
    const scene = this._sceneRef();
    return scene?.gameLoader?.blackboard || null;
  }

  _currentSceneId() {
    const direct = this._getCurrentSceneId?.() || null;
    if (direct) return direct;
    const scene = this._sceneRef();
    return scene?.currentSceneId || scene?.getCurrentSceneId?.() || null;
  }

  // ─── 实例状态持久化（storyState.blueprintInstances） ─────────────────────────

  _loadInstances() {
    const blackboard = this._blackboard();
    if (blackboard?.get) {
      const story = blackboard.get('storyState') || {};
      return Array.isArray(story.blueprintInstances) ? clone(story.blueprintInstances) : [];
    }
    if (!Array.isArray(this._memoryInstances)) this._memoryInstances = [];
    return clone(this._memoryInstances);
  }

  _saveInstances(instances = []) {
    const list = Array.isArray(instances) ? instances : [];
    const blackboard = this._blackboard();
    if (blackboard?.get && blackboard?.set) {
      const story = blackboard.get('storyState') || {};
      blackboard.set('storyState', { ...story, blueprintInstances: clone(list) });
      return true;
    }
    this._memoryInstances = clone(list);
    return true;
  }

  /**
   * 全部蓝图 scene 中显式声明的稳定 placementId 集合（如 S02-*）。
   * 场景模板投影据此跳过同名对象，避免蓝图布局与旧模板双源重复生成。
   */
  getDeclaredPlacementIds() {
    const ids = new Set();
    const registry = this._registry();
    if (!registry) return ids;
    for (const blueprint of registry.list()) {
      for (const layer of blueprint?.scene?.layers || []) {
        if (!layer || layer.hidden === true || layer.visible === false) continue;
        for (const object of layer.objects || []) {
          if (!object || (object.type !== 'ref' && object.type !== 'spawn')) continue;
          if (typeof object.placementId === 'string' && object.placementId.trim()) {
            ids.add(object.placementId.trim());
          }
        }
      }
    }
    return ids;
  }

  getInstances({ sceneId = null } = {}) {
    const list = this._loadInstances();
    return sceneId ? list.filter(instance => !instance.sceneId || instance.sceneId === sceneId) : list;
  }

  getInstance(instanceId) {
    if (!instanceId) return null;
    return this._loadInstances().find(instance => instance.instanceId === instanceId) || null;
  }

  // ─── 蓝图内容 → placement 定义 ───────────────────────────────────────────────

  _resolveBlueprint({ blueprintId = null, blueprintType = 'camp', level = null } = {}) {
    const registry = this._registry();
    if (!registry) return null;
    if (blueprintId) return registry.get(blueprintId);
    const targetLevel = Math.max(1, Math.floor(Number(level) || 1));
    return registry.getByTypeLevel(blueprintType, targetLevel);
  }

  _blueprintObjects(blueprint) {
    const objects = [];
    const usedKeys = new Map();
    let index = 0;
    for (const layer of blueprint?.scene?.layers || []) {
      if (!layer || layer.hidden === true || layer.visible === false) continue;
      for (const object of layer.objects || []) {
        index += 1;
        if (!object || (object.type !== 'ref' && object.type !== 'spawn')) continue;
        const rawKey = object.key ?? object.id ?? `obj${index}`;
        let key = String(rawKey);
        if (usedKeys.has(key)) {
          const count = usedKeys.get(key) + 1;
          usedKeys.set(key, count);
          key = `${key}#${count}`;
        } else {
          usedKeys.set(key, 0);
        }
        objects.push({ object, objectKey: key, index });
      }
    }
    return objects;
  }

  _blueprintAnchor(blueprint) {
    const anchor = blueprint?.scene?.meta?.campAnchor
      || blueprint?.scene?.meta?.anchor
      || blueprint?.meta?.campAnchor
      || blueprint?.meta?.anchor
      || null;
    return isFinitePos(anchor) ? { x: Number(anchor.x), y: Number(anchor.y) } : { x: 0, y: 0 };
  }

  /**
   * 计算实例的 placement 定义（不修改实例；relocate=true 时按已有偏移/占位重排新增项）。
   * 坐标语义：世界位置 = 蓝图对象坐标 + (实例中心 − 蓝图锚点) + 实例位置偏移。
   */
  _computePlacements(instance, blueprint, { resolveRelocation = false, occupied = null, touchedKeys = null } = {}) {
    const sceneId = instance.sceneId || this._currentSceneId();
    const anchor = this._blueprintAnchor(blueprint);
    const center = isFinitePos(instance.center) ? instance.center : { x: 0, y: 0 };
    const offset = { x: Number(center.x) - anchor.x, y: Number(center.y) - anchor.y };
    const deltas = instance.positionDeltas && typeof instance.positionDeltas === 'object' ? instance.positionDeltas : {};
    // 对比叠加（§2.2）：任务/固定工位已建成的对象记入实例 skipObjectKeys，不再由蓝图生成
    // （升级差分同样按 skip 过滤，不会把跳过对象当成「被移除项」或重复补建）。
    const skipKeys = Array.isArray(instance.skipObjectKeys) && instance.skipObjectKeys.length > 0
      ? new Set(instance.skipObjectKeys)
      : null;
    const occupiedList = Array.isArray(occupied) ? occupied : [];
    const placements = [];
    for (const { object, objectKey } of this._blueprintObjects(blueprint)) {
      const key = String(objectKey);
      if (skipKeys?.has(key)) continue;
      const projection = this._projector.project({ ...object }, offset);
      delete projection.spawnWhen;
      delete projection.spawnMode;
      // 稳定 placementId（如 camp-smithy）供剧情/触发器/工位引用；placement id 按场景作用域
      // 隔离，同一蓝图在不同场景实例化可复用同一稳定 ID，不会跨场景撞 ID。
      const placementId = typeof object.placementId === 'string' && object.placementId.trim()
        ? object.placementId.trim()
        : `bp:${instance.instanceId}:${key}`;
      projection.id = placementId;
      projection.sceneId = sceneId;
      projection.group = `bp:${instance.instanceId}:${object.group || 'default'}`;
      projection.blueprintInstanceId = instance.instanceId;
      projection.blueprintId = blueprint.id;
      projection.blueprintType = blueprint.blueprintType;
      projection.blueprintLevel = blueprint.level;
      projection.blueprintObjectKey = key;
      const savedDelta = deltas[key];
      if (savedDelta && Number.isFinite(Number(savedDelta.dx)) && Number.isFinite(Number(savedDelta.dy))) {
        projection.x = (Number(projection.x) || 0) + Number(savedDelta.dx);
        projection.y = (Number(projection.y) || 0) + Number(savedDelta.dy);
        if (typeof projection.sortY === 'number') projection.sortY += Number(savedDelta.dy);
      }
      if (resolveRelocation === true && (!touchedKeys || touchedKeys.has(key))) {
        const desired = { x: Number(projection.x) || 0, y: Number(projection.y) || 0 };
        const runtime = this._placementRuntime();
        const target = occupiedList.length > 0 || runtime?._isSpawnPointBlocked
          ? this._resolveFreePosition(desired, occupiedList, runtime)
          : desired;
        const dx = target.x - desired.x;
        const dy = target.y - desired.y;
        if (dx !== 0 || dy !== 0) {
          if (!instance.positionDeltas || typeof instance.positionDeltas !== 'object') instance.positionDeltas = {};
          instance.positionDeltas[key] = { dx, dy };
          projection.x = target.x;
          projection.y = target.y;
          if (typeof projection.sortY === 'number') projection.sortY += dy;
        }
        occupiedList.push({ x: Number(projection.x) || 0, y: Number(projection.y) || 0 });
      }
      placements.push(projection);
    }
    return placements;
  }

  /** 最近空闲落点：距离占位/碰撞体至少 minSpacing，螺旋网格搜索（最多 12 圈）。 */
  _resolveFreePosition(desired, occupied = [], runtime = null) {
    const spacing = this.minSpacing;
    const isBlocked = (x, y) => {
      for (const other of occupied) {
        if (!other) continue;
        const ox = Number(other.x) || 0;
        const oy = Number(other.y) || 0;
        if (Math.hypot(x - ox, y - oy) < spacing) return true;
      }
      if (runtime && typeof runtime._isSpawnPointBlocked === 'function') {
        try {
          if (runtime._isSpawnPointBlocked(x, y)) return true;
        } catch (error) { /* 探测失败按未阻挡处理 */ }
      }
      return false;
    };
    if (!isBlocked(desired.x, desired.y)) return desired;
    for (let ring = 1; ring <= 12; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const x = desired.x + dx * spacing;
          const y = desired.y + dy * spacing;
          if (!isBlocked(x, y)) return { x, y };
        }
      }
    }
    return desired;
  }

  _occupiedPositionsForScene(sceneId, excludeInstanceId = null, excludeIds = null) {
    const runtime = this._placementRuntime();
    const list = runtime?.getPlacements?.() || [];
    const excluded = excludeIds instanceof Set ? excludeIds : new Set();
    const result = [];
    for (const placement of list) {
      if (!placement || (sceneId && placement.sceneId && placement.sceneId !== sceneId)) continue;
      if (excludeInstanceId && placement.blueprintInstanceId === excludeInstanceId) continue;
      if (excluded.has(String(placement.id))) continue;
      result.push({ x: Number(placement.x) || 0, y: Number(placement.y) || 0 });
    }
    return result;
  }

  async _applyPlacementsToRuntime({ sceneId, addedPlacements = [], removedIds = [], replaceIds = [], spawn = true }) {
    const currentSceneId = this._currentSceneId();
    if (sceneId && currentSceneId && sceneId !== currentSceneId) {
      return { ok: true, deferred: true, changedIds: [], removedIds: [], spawnResult: null };
    }
    const runtime = this._placementRuntime();
    if (!runtime) return { ok: true, deferred: true, changedIds: [], removedIds: [], spawnResult: null };
    if (removedIds.length > 0 || replaceIds.length > 0) {
      runtime.removeProjectionPlacements?.(removedIds);
    }
    const upsert = runtime.upsertProjectionPlacements?.(addedPlacements, { replaceIds });
    const changedIds = upsert?.changedIds || [];
    let spawnResult = null;
    if (spawn !== false && changedIds.length > 0 && typeof runtime.spawn === 'function') {
      try {
        spawnResult = await runtime.spawn({ placementIds: changedIds });
      } catch (error) {
        spawnResult = { ok: false, code: 'blueprintSpawnFailed', error };
      }
    }
    return {
      ok: spawnResult?.ok !== false,
      deferred: false,
      changedIds,
      removedIds,
      spawnResult
    };
  }

  // ─── 公开 API ───────────────────────────────────────────────────────────────

  /**
   * 实例化蓝图到指定场景中心（默认当前场景/当前营地中心）。
   * @param {{blueprintId?:string, blueprintType?:string, level?:number, instanceId?:string, sceneId?:string, center:{x:number,y:number}, spawn?:boolean, replace?:boolean, skipObjectKeys?:string[]}} [options]
   *        skipObjectKeys：对比叠加——任务/固定工位已建成的蓝图对象键，实例化时跳过生成并持久化。
   */
  async instantiate({
    blueprintId = null,
    blueprintType = 'camp',
    level = null,
    instanceId = null,
    sceneId = null,
    center = null,
    spawn = true,
    replace = false,
    skipObjectKeys = null
  } = {}) {
    const blueprint = this._resolveBlueprint({ blueprintId, blueprintType, level });
    if (!blueprint) return { ok: false, code: 'blueprintNotFound' };
    const targetSceneId = sceneId || this._currentSceneId();
    if (!targetSceneId) return { ok: false, code: 'sceneIdRequired' };
    if (!isFinitePos(center)) return { ok: false, code: 'centerRequired' };
    const instances = this._loadInstances();
    const resolvedInstanceId = String(instanceId || `${blueprint.blueprintType}:${targetSceneId}:${blueprint.id}`);
    if (instances.some(instance => instance.instanceId === resolvedInstanceId)) {
      if (replace !== true) {
        const upgraded = await this.upgradeInstance({ instanceId: resolvedInstanceId, blueprintId: blueprint.id, spawn, center, sceneId: targetSceneId });
        if (upgraded.ok === true) return upgraded;
        return { ok: false, code: 'instanceExists', instanceId: resolvedInstanceId };
      }
      instances.splice(instances.findIndex(instance => instance.instanceId === resolvedInstanceId), 1);
      const existingRuntimeIds = (this._placementRuntime()?.getPlacements?.() || [])
        .filter(placement => placement?.blueprintInstanceId === resolvedInstanceId)
        .map(placement => placement.id);
      if (existingRuntimeIds.length > 0) this._placementRuntime()?.removeProjectionPlacements?.(existingRuntimeIds);
    }
    const normalizedSkipKeys = Array.isArray(skipObjectKeys)
      ? [...new Set(skipObjectKeys.filter(key => typeof key === 'string' && key.trim()).map(key => key.trim()))]
      : [];
    const instance = {
      instanceId: resolvedInstanceId,
      blueprintId: blueprint.id,
      blueprintType: blueprint.blueprintType,
      level: blueprint.level,
      sceneId: targetSceneId,
      center: { x: Number(center.x), y: Number(center.y) },
      positionDeltas: {},
      ...(normalizedSkipKeys.length > 0 ? { skipObjectKeys: normalizedSkipKeys } : {})
    };
    const occupied = this._occupiedPositionsForScene(targetSceneId, resolvedInstanceId);
    const placements = this._computePlacements(instance, blueprint, { resolveRelocation: true, occupied });
    instances.push(instance);
    this._saveInstances(instances);
    const applied = await this._applyPlacementsToRuntime({
      sceneId: targetSceneId,
      addedPlacements: placements,
      spawn
    });
    return {
      ok: applied.ok === true,
      instanceId: instance.instanceId,
      instance: clone(instance),
      blueprintId: blueprint.id,
      level: blueprint.level,
      placements,
      placementIds: placements.map(placement => placement.id),
      deferred: applied.deferred === true,
      spawnResult: applied.spawnResult || null
    };
  }

  /**
   * 升级实例到同类型下一等级（或指定 blueprintId / toLevel）。
   * 差分：保留未变项 live 实体；替换变化项；移除消失项；新增项落位。
   */
  async upgradeInstance({
    instanceId = null,
    toLevel = null,
    blueprintId = null,
    spawn = true,
    center = null,
    sceneId = null,
    skipObjectKeys = null
  } = {}) {
    if (!instanceId) return { ok: false, code: 'instanceIdRequired' };
    const instances = this._loadInstances();
    const index = instances.findIndex(instance => instance.instanceId === instanceId);
    if (index < 0) return { ok: false, code: 'instanceNotFound', instanceId };
    const instance = instances[index];
    const registry = this._registry();
    let targetBlueprint = null;
    if (blueprintId) {
      targetBlueprint = registry?.get(blueprintId) || null;
    } else if (toLevel != null) {
      targetBlueprint = registry?.getByTypeLevel(instance.blueprintType, Math.max(1, Math.floor(Number(toLevel) || 1))) || null;
    } else {
      targetBlueprint = registry?.getNext(instance.blueprintType, instance.level) || null;
    }
    if (!targetBlueprint) return { ok: false, code: 'blueprintNotFound', instanceId, level: toLevel };
    const oldBlueprint = registry?.get(instance.blueprintId) || registry?.getByTypeLevel(instance.blueprintType, instance.level) || null;
    if (!oldBlueprint) return { ok: false, code: 'currentBlueprintNotFound', instanceId };
    if (center && isFinitePos(center)) instance.center = { x: Number(center.x), y: Number(center.y) };
    if (sceneId) instance.sceneId = sceneId;
    // 对比叠加：调用方补报的「任务/工位已建成」对象键并入实例 skip（幂等），差分前生效。
    if (Array.isArray(skipObjectKeys) && skipObjectKeys.length > 0) {
      const merged = new Set(Array.isArray(instance.skipObjectKeys) ? instance.skipObjectKeys : []);
      for (const key of skipObjectKeys) {
        if (typeof key === 'string' && key.trim()) merged.add(key.trim());
      }
      instance.skipObjectKeys = [...merged];
    }
    const targetSceneId = instance.sceneId || this._currentSceneId();
    const oldPlacements = this._computePlacements(instance, oldBlueprint);
    const oldById = new Map(oldPlacements.map(placement => [String(placement.id), placement]));
    const occupied = this._occupiedPositionsForScene(targetSceneId, instanceId);
    // 先计算新蓝图定义（已有 objectKey 沿用旧偏移，新增/变化项允许重排）
    const newPlacements = this._computePlacements(instance, targetBlueprint);
    const removedIds = [];
    const changedIds = [];
    const newChangedKeys = new Set();
    const newById = new Map(newPlacements.map(placement => [String(placement.id), placement]));
    for (const placement of oldPlacements) {
      if (!newById.has(String(placement.id))) removedIds.push(String(placement.id));
    }
    // 已有位置（未移除）加入占位，避免新增项叠在保留建筑上
    for (const placement of newPlacements) {
      const id = String(placement.id);
      const old = oldById.get(id);
      if (old && placementSignature(old) === placementSignature(placement)) {
        occupied.push({ x: Number(placement.x) || 0, y: Number(placement.y) || 0 });
      } else {
        changedIds.push(id);
        newChangedKeys.add(String(placement.blueprintObjectKey));
      }
    }
    // 对新增/变化项重排（写入 positionDeltas）
    if (newChangedKeys.size > 0) {
      const rerun = this._computePlacements(instance, targetBlueprint, {
        resolveRelocation: true,
        occupied,
        touchedKeys: newChangedKeys
      });
      for (const placement of rerun) {
        if (newChangedKeys.has(String(placement.blueprintObjectKey))) {
          const id = String(placement.id);
          const idx = newPlacements.findIndex(item => String(item.id) === id);
          if (idx >= 0) newPlacements[idx] = placement;
        }
      }
    }
    instance.blueprintId = targetBlueprint.id;
    instance.blueprintType = targetBlueprint.blueprintType;
    instance.level = targetBlueprint.level;
    if (instance.positionDeltas && typeof instance.positionDeltas === 'object') {
      const validKeys = new Set(newPlacements.map(placement => String(placement.blueprintObjectKey)));
      for (const key of Object.keys(instance.positionDeltas)) {
        if (!validKeys.has(key)) delete instance.positionDeltas[key];
      }
    }
    instances[index] = instance;
    this._saveInstances(instances);
    const replacedIds = changedIds.filter(id => oldById.has(id));
    const addedIds = changedIds.filter(id => !oldById.has(id));
    const keptIds = newPlacements
      .filter(placement => {
        const id = String(placement.id);
        return oldById.has(id) && !changedIds.includes(id);
      })
      .map(placement => String(placement.id));
    const changedIdSet = new Set(changedIds);
    const changedPlacements = newPlacements.filter(placement => changedIdSet.has(String(placement.id)));
    const applied = await this._applyPlacementsToRuntime({
      sceneId: targetSceneId,
      addedPlacements: changedPlacements,
      removedIds,
      replaceIds: replacedIds,
      spawn
    });
    // 对齐 returned changedIds 仅包含真正要生成的新增/替换项（upsert 内部也会按签名判断）
    return {
      ok: applied.ok === true,
      instanceId,
      instance: clone(instance),
      previousLevel: oldBlueprint.level,
      level: targetBlueprint.level,
      blueprintId: targetBlueprint.id,
      addedIds,
      replacedIds,
      removedIds,
      keptIds,
      placements: newPlacements,
      deferred: applied.deferred === true,
      changedIds: applied.changedIds || [],
      spawnResult: applied.spawnResult || null
    };
  }

  /** 移除蓝图实例：销毁 live 实体并从投影移除（不保留 tombstone，实例记录删除）。 */
  async removeInstance({ instanceId = null } = {}) {
    if (!instanceId) return { ok: false, code: 'instanceIdRequired' };
    const instances = this._loadInstances();
    const index = instances.findIndex(instance => instance.instanceId === instanceId);
    if (index < 0) return { ok: false, code: 'instanceNotFound', instanceId };
    const instance = instances[index];
    const blueprint = this._resolveBlueprint({ blueprintId: instance.blueprintId, blueprintType: instance.blueprintType, level: instance.level });
    const placementIds = blueprint ? this._computePlacements(instance, blueprint).map(placement => placement.id) : [];
    instances.splice(index, 1);
    this._saveInstances(instances);
    let removedIds = [];
    if (instance.sceneId === this._currentSceneId()) {
      const result = this._placementRuntime()?.removeProjectionPlacements?.(placementIds);
      removedIds = result?.removedIds || placementIds;
    }
    return { ok: true, instanceId, removedIds };
  }

  /**
   * 场景投影合并：把指定场景的活动实例 placements 并入投影列表（同 id 替换）。
   * 供 SanguoWorldRuntimeCoordinator 在投影提交/刷新时调用；纯读，不修改实例状态。
   */
  mergeInstancePlacementsForScene(sceneId, basePlacements = []) {
    if (!sceneId) return Array.isArray(basePlacements) ? basePlacements : [];
    const instances = this._loadInstances().filter(instance => instance && instance.sceneId === sceneId);
    if (instances.length === 0) return basePlacements;
    const merged = Array.isArray(basePlacements) ? basePlacements.slice() : [];
    const indexById = new Map();
    merged.forEach((placement, index) => {
      if (placement?.id) indexById.set(String(placement.id), index);
    });
    for (const instance of instances) {
      const blueprint = this._resolveBlueprint({ blueprintId: instance.blueprintId, blueprintType: instance.blueprintType, level: instance.level });
      if (!blueprint) continue;
      const placements = this._computePlacements(instance, blueprint);
      for (const placement of placements) {
        const id = String(placement.id);
        const existingIndex = indexById.get(id);
        if (existingIndex == null) {
          merged.push(placement);
          indexById.set(id, merged.length - 1);
        } else {
          merged[existingIndex] = placement;
        }
      }
    }
    return merged;
  }
}

export { placementSignature };
