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

import { SceneFlowCoordinator } from '../../../src/core/scene/SceneFlowCoordinator.js';
import { CanonicalSceneRepository } from '../../../src/core/scene/CanonicalSceneRepository.js';
import { FetchDiskSceneAdapter } from '../../../src/core/scene/CanonicalSceneAdapters.js';
import { WorldMapLoadSession } from '../../../src/core/scene/WorldMapLoadSession.js';
import { SceneObjectProjector } from '../../../src/core/scene/SceneObjectProjector.js';
import { SceneCampfireService } from '../../../src/core/scene/SceneCampfireService.js';
import { getPlacementSignature } from '../../../src/core/scene/ScenePlacementRuntime.js';
import { WeatherSystem } from '../../../src/systems/WeatherSystem.js';
import { TimeSystem } from '../../../src/systems/TimeSystem.js';
import { BlueprintRuntimeService } from '../../../src/core/blueprint/BlueprintRuntimeService.js';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

/**
 * 《三国张角传》的流式动态状态与跨 Region 编排。
 * core 只拥有 WorldStreamingManager/RegionCoordinator 的通用事务；此类持有 S01–S14
 * 的 DeathDrop、S10 工事、载具和运行时投影适配，不创建第二份 streaming 状态。
 */
export class SanguoWorldRuntimeCoordinator extends SceneFlowCoordinator {
  constructor(scene) {
    super(scene, {
      findRegionIndexForScene,
      prepareRestoreRegion,
      validateWorldLoadResult,
      createWorldLoadSession,
      createStreamingStateProvider,
      captureStreamedChunkState,
      releaseStreamedChunkRuntime,
      restoreStreamedDomainState,
      prepareWorldStreamingManager,
      initializeWorldStreaming,
      syncWorldStreamingProjection,
      enterStreamedScene,
      validateRegionTarget,
      extractRegionDynamicState,
      clearRegionRuntime,
      commitRegionTarget,
      restoreRegionDraft,
      getSceneVehicleDefinitions,
      ensureSceneVehicleEntities,
      disposeSceneVehicles,
      disposeAllSceneVehicles,
      resolveVehicleInventoryOwnerId,
      captureSceneVehicleStates,
      validateSceneVehicleStates,
      restoreSceneVehicleStates,
      configureWorldRuntimeFromLoad,
      getDeathDropPresentation,
      forwardCommittedSceneEnter
    }, { name: 'SanguoWorldRuntimeCoordinator' });
    /** 场景营地模板缓存（sceneId → 模板场景 JSON）与预取 promise。 */
    this._campTemplates = new Map();
    this._campTemplatePromises = new Map();
    /**
     * §2.2 运行时建筑蓝图实例化服务：活动蓝图实例随投影合并进入场景，
     * 升级走差分替换（保留未变 live 实体），锚点被占自动挪位。
     */
    this.blueprintRuntimeService = new BlueprintRuntimeService({
      getScene: () => this.scene || null,
      getBlueprints: () => this.scene?.gameLoader?.project?.buildingBlueprints || null,
      getPlacementRuntime: () => this.context?.services?.placements || this.scene?.context?.services?.placements || null,
      getBlackboard: () => this.scene?.gameLoader?.blackboard || null,
      getCurrentSceneId: () => this.scene?.currentSceneId || this.scene?.getCurrentSceneId?.() || null
    });
  }

  // ─── 场景营地模板（2026-12-11 M3：模板场景实例化，D5a-A/D5b-A） ──────────

  /** 场景 → 营地模板文件：模板 placements 按宿主块偏移投影、随选址营心组级平移实例化。 */
  static SCENE_CAMP_TEMPLATES = {
    S02: 'assets/scenes/TPL-S02-camp.json'
  };

  /**
   * 模板场景 JSON 预取（幂等 promise；失败回 null——模板缺失只表现为无营寨内容，
   * 不阻断场景加载）。模板文件不注册 _scene_order（运行时不可进入），仅作为数据源。
   */
  loadCampTemplate(sceneId) {
    const file = SanguoWorldRuntimeCoordinator.SCENE_CAMP_TEMPLATES[sceneId];
    if (!file) return null;
    if (!this._campTemplatePromises.has(sceneId)) {
      const promise = fetch(file)
        .then(response => (response.ok ? response.json() : null))
        .then(data => {
          if (data) this._campTemplates.set(sceneId, data);
          return data;
        })
        .catch(error => {
          console.warn('[WorldRuntime] 营地模板加载失败', sceneId, error?.message || error);
          return null;
        });
      this._campTemplatePromises.set(sceneId, promise);
    }
    return this._campTemplatePromises.get(sceneId);
  }

  /**
   * 投影合并（DataDrivenPrologueScene.onProjection 同步调用）：宿主场景的营地模板
   * placements（宿主块偏移一次投影）拼接到 chunk 投影后——对象 type==='ref' 且
   * sceneId 标宿主，spawnWhen 事实门/组级偏移（选址营心）/流式 rebuild 全部照常生效。
   * 模板未就绪时返回原列表；promise resolve 后经 refreshCampTemplateProjection 重投影。
   */
  /** 把当前投影涉及的场景的活动蓝图实例 placements 并入投影（§2.2 运行时按蓝图实例化）。 */
  _mergeBlueprintInstancePlacements(placements, chunks = []) {
    const service = this.blueprintRuntimeService;
    if (!service) return placements;
    const sceneIds = [...new Set((chunks || []).map(chunk => chunk?.sceneId).filter(Boolean))];
    let merged = placements;
    for (const sceneId of sceneIds) {
      merged = service.mergeInstancePlacementsForScene(sceneId, merged);
    }
    return merged;
  }

  mergeSceneTemplatePlacements(chunks) {
    const base = chunks.flatMap(chunk => chunk.placements || []);
    const hostChunk = chunks.find(chunk => SanguoWorldRuntimeCoordinator.SCENE_CAMP_TEMPLATES[chunk?.sceneId]);
    if (!hostChunk) return this._mergeBlueprintInstancePlacements(base, chunks);
    const template = this._campTemplates.get(hostChunk.sceneId) || null;
    if (!template) {
      const promise = this.loadCampTemplate(hostChunk.sceneId);
      if (promise) promise.then(data => { if (data) this.refreshCampTemplateProjection(); });
      return this._mergeBlueprintInstancePlacements(base, chunks);
    }
    const projector = new SceneObjectProjector();
    // 模板 placements 已按宿主场景局部坐标系（营心 = meta.campAnchor 624,404）导出，
    // 投影只加宿主块偏移；选址平移由 _applyCampSiteOffset 的组级偏移以
    // (site.world − (campAnchor + 块偏移)) 统一叠加（净落点 = 相对营心坐标 + site.world），
    // 与建筑蓝图实例（蓝图坐标 − 蓝图锚点 + site.world）同口径。重复加 campAnchor 会把
    // 模板剩余剧情物整体推离营心 (+624,+404)，与蓝图建筑/交互区错位。
    const projectionOffset = {
      x: hostChunk.origin?.x || 0,
      y: hostChunk.origin?.y || 0
    };
    const merged = [];
    // 建筑蓝图声明了稳定 placementId 的对象由蓝图实例提供（单一来源）；模板中同名对象跳过。
    const declaredPlacementIds = this.blueprintRuntimeService?.getDeclaredPlacementIds?.() || new Set();
    for (const layer of template.layers || []) {
      if (!layer || layer.visible === false) continue;
      for (const object of layer.objects || []) {
        if (!object || (object.type !== 'ref' && object.type !== 'spawn')) continue;
        if (object.id && declaredPlacementIds.has(String(object.id))) continue;
        merged.push(projector.project({ ...object, sceneId: hostChunk.sceneId }, projectionOffset));
      }
    }
    return this._mergeBlueprintInstancePlacements([...base, ...merged], chunks);
  }

  /** 模板就绪后的重投影兜底（复用最近一次投影 chunks；已 spawn 实体不受影响）。 */
  refreshCampTemplateProjection() {
    const chunks = this.scene?.lastProjectionChunks;
    if (!Array.isArray(chunks) || chunks.length === 0) return;
    this.context?.services?.placements?.setProjection?.(this.mergeSceneTemplatePlacements(chunks));
  }
}

/** 由已验证的 ProjectWorldIndex 解析场景所属 Region；无有效映射返回 -1。 */
function findRegionIndexForScene(sceneId) {
  return this._worldLoadResult?.worldIndex?.findScene?.(sceneId)?.regionIndex ?? -1;
}

/** 跨 Region 存档恢复的预准备；真正同步 restore 仍由 BaseGameScene 原子阶段执行。 */
async function prepareRestoreRegion(saveState = {}) {
  const sceneId = saveState?.currentSceneId;
  const regionIndex = this.findRegionIndexForScene(sceneId);
  if (regionIndex < 0) {
    return { ok: false, errors: [{ code: 'missingTargetScene', path: 'currentSceneId', message: `存档场景 ${sceneId} 不在世界地图中` }] };
  }
  const worldIndex = this._worldLoadResult?.worldIndex;
  if (worldIndex?.regions?.length === 1 || regionIndex === this._currentRegionIndex) {
    return { ok: true, errors: [] };
  }
  return this._regionCoordinator.switchTo({
    projectUrl: 'game.project.json', regionIndex, sceneId, spawnRef: 'player'
  });
}

/** 项目世界加载的启动闸门；仅校验 canonical 入口及预加载场景，不参与 Scene 转场时机。 */
function validateWorldLoadResult(result) {
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  const worldIndex = result?.worldIndex;
  const entry = worldIndex?.getEntry?.();
  const chunk = entry ? result?.chunks?.find(item => item.sceneId === entry.sceneId) : null;
  const valid = errors.length === 0
    && result?.region
    && entry?.loadable === true
    && worldIndex?.isLoadable?.(entry.sceneId) === true
    && chunk?.row === entry.row
    && chunk?.col === entry.col
    && chunk?.offset?.x === entry.offset?.x
    && chunk?.offset?.y === entry.offset?.y
    && chunk?.worldWidth === entry.worldWidth
    && chunk?.worldHeight === entry.worldHeight
    && Array.isArray(chunk?.sceneData?.layers);
  if (!valid) {
    const detail = errors[0]?.message || '显式入口必须是唯一、非 reserved 且具有有效场景 layers';
    throw new Error(`世界内容校验失败: ${detail}`);
  }
  return result;
}

/** 张角 Demo 只读取磁盘 canonical 场景；读取或解析失败直接拒绝。 */
function createWorldLoadSession(scope = this.resourceScope) {
  const repository = new CanonicalSceneRepository({
    diskAdapter: new FetchDiskSceneAdapter({
      projectUrl: 'game.project.json',
      sceneBaseUrl: 'assets/scenes/'
    }),
    mode: 'runtime'
  });
  return new WorldMapLoadSession({ scope, repository });
}

/** 载具定义与运行态以当前 SceneVehicleRuntime 为唯一 store；此处只负责 Demo 世界编排。 */
function getSceneVehicleDefinitions(sceneId = this.currentSceneId) {
  return this._sceneVehicleRuntime.getDefinitions(sceneId);
}

function ensureSceneVehicleEntities(sceneId = this.currentSceneId) {
  return this._sceneVehicleRuntime.ensure(sceneId);
}

function disposeSceneVehicles(sceneId, definitionId = null) {
  return this._sceneVehicleRuntime.disposeScene(sceneId, definitionId);
}

function disposeAllSceneVehicles() {
  return this._sceneVehicleRuntime.disposeAll();
}

function resolveVehicleInventoryOwnerId(inventory) {
  return this._sceneVehicleRuntime.resolveInventoryOwnerId(inventory);
}

function captureSceneVehicleStates(sceneId = this.currentSceneId) {
  return this._sceneVehicleRuntime.capture(sceneId);
}

function validateSceneVehicleStates(sceneId, states, logisticsState = null) {
  return this._sceneVehicleRuntime.validate(sceneId, states, logisticsState);
}

function restoreSceneVehicleStates(sceneId, states = [], logisticsState = null) {
  return this._sceneVehicleRuntime.restore(sceneId, states, logisticsState);
}

function findSceneCampfireDefinition(sceneData = {}, registries = {}) {
  const itemRegistry = registries?.items;
  const getItem = id => typeof itemRegistry?.get === 'function' ? itemRegistry.get(id) : itemRegistry?.[id];
  for (const layer of sceneData.layers || []) {
    for (const placement of layer.objects || []) {
      if (placement?.type !== 'ref' || placement.kind !== 'item' || !placement.ref) continue;
      const definition = getItem(placement.ref);
      if (definition?.worldProp === true && definition.semanticRole === 'campfire') return definition;
    }
  }
  return null;
}

/** 世界投影完成后的历史配置消费者；项目内容提交仅原子重配当前火堆，不替换 GameLoader 注册表。 */
async function configureWorldRuntimeFromLoad(options = {}) {
  const projectCommit = options?.projectCommit || null;
  if (projectCommit) {
    const expectedSceneId = options.expectedSceneId || this.currentSceneId;
    const shouldApply = typeof options.shouldApply === 'function' ? options.shouldApply : () => true;
    const isCurrent = () => expectedSceneId === this.currentSceneId && shouldApply();
    if (!isCurrent()) return { ok: false, code: 'superseded' };

    const sceneData = this._worldLoadSession?.getSceneData?.(expectedSceneId);
    if (!Array.isArray(sceneData?.layers)) {
      return {
        ok: false,
        code: 'activeSceneUnavailable',
        message: `当前场景 ${expectedSceneId || 'unknown'} 的 canonical 数据尚未就绪`
      };
    }
    const itemDefinitions = projectCommit?.library?.items;
    if (!Array.isArray(itemDefinitions)) {
      return { ok: false, code: 'invalidProjectLibrary', message: '项目内容库缺少 library.items' };
    }
    // 记录最新内容库快照：冷加载路径（场景进入）优先于启动注册表，
    // 编辑器保存后即使当时不在火堆场景，之后再进 S01 也能取到新值。
    this._latestProjectLibrary = structuredClone(projectCommit.library);
    const campfireRefs = new Set();
    for (const layer of sceneData.layers) {
      for (const placement of layer?.objects || []) {
        if (placement?.type === 'ref' && placement.kind === 'item' && placement.ref) {
          campfireRefs.add(placement.ref);
        }
      }
    }
    const campfireDefinition = itemDefinitions.find(definition => (
      campfireRefs.has(definition?.id)
      && definition?.worldProp === true
      && definition?.semanticRole === 'campfire'
    )) || null;
    if (!campfireDefinition) {
      if (!isCurrent()) return { ok: false, code: 'superseded' };
      this._campfireService.dispose();
      return { ok: true, applied: false, cleared: true };
    }
    const campfireConfig = campfireDefinition.campfirePresentation;
    if (!campfireConfig || typeof campfireConfig !== 'object') {
      return {
        ok: false,
        code: 'invalidCampfirePresentation',
        message: `火堆 ${campfireDefinition.id} 缺少 campfirePresentation`
      };
    }

    // 先在独立服务中校验配置并绑定所有图片；任何失败都不会触碰当前火堆的燃料、点燃状态或碰撞。
    const validationService = new SceneCampfireService({ configView: campfireConfig });
    try {
      const imageIds = validationService.getPresentationImageIds();
      const layerImages = Object.fromEntries(await Promise.all(Object.entries(imageIds).map(async ([layer, imageId]) => [
        layer,
        await this.assetManager.loadAsset(imageId, { required: true })
      ])));
      validationService.setPresentationImages(layerImages);
      if (!isCurrent()) return { ok: false, code: 'superseded' };

      this._campfireService.configure(campfireConfig);
      this._campfireService.setPresentationImages(layerImages);
      return {
        ok: true,
        applied: true,
        sceneId: expectedSceneId,
        collisionEllipse: this._campfireService.getCollisionEllipse()
      };
    } finally {
      validationService.dispose();
    }
  }

  // 必须等待 GameLoader 完全就绪后才能访问配置消费者
  if (this._gameLoaderReady) {
    await this._gameLoaderReady;
  }
  const weatherView = this.gameLoader?.getConfigConsumer?.('runtime.weather');
  const weatherConfig = weatherView?.get('system.weather');
  if (!weatherConfig) throw new Error('runtime weather consumer missing');
  const nextWeatherSystem = new WeatherSystem(weatherConfig);
  const fogImageIds = nextWeatherSystem.getFogImageIds();
  const sunbeamImageIds = nextWeatherSystem.getSunbeamImageIds();
  const [fogImages, sunbeamImages] = await Promise.all([
    Promise.all(fogImageIds.map(imageId =>
      this.assetManager.loadAsset(imageId, { mode: '2d', required: true })
    )),
    Promise.all(sunbeamImageIds.map(imageId =>
      this.assetManager.loadAsset(imageId, { mode: '2d', required: true })
    ))
  ]);
  nextWeatherSystem.setFogImages(fogImages);
  nextWeatherSystem.setSunbeamImages(sunbeamImages);
  const nextTimeSystem = new TimeSystem(this.gameLoader?.runtimeConfigSnapshot?.system?.time || {});
  const sceneData = this._worldLoadSession?.getSceneData?.(this.currentSceneId);
  const registryDefinition = findSceneCampfireDefinition(sceneData, this.gameLoader?.registries);
  // GameLoader 注册表是启动时快照；编辑器保存过内容库时优先取最新提交快照里的同 id 定义
  let campfireDefinition = registryDefinition;
  if (registryDefinition?.id && Array.isArray(this._latestProjectLibrary?.items)) {
    const fresh = this._latestProjectLibrary.items.find(item => item?.id === registryDefinition.id) || null;
    if (fresh?.worldProp === true && fresh?.semanticRole === 'campfire' && fresh?.campfirePresentation) {
      campfireDefinition = fresh;
    }
  }
  const campfireConfig = campfireDefinition?.campfirePresentation || null;
  if (campfireConfig) {
    const validationService = new SceneCampfireService({ configView: campfireConfig });
    validationService.dispose();
  }
  this.weatherSystem = nextWeatherSystem;
  this.timeSystem = nextTimeSystem;
  this._sceneConsumptionSnapshot = null;
  if (campfireConfig) {
    this._campfireService.configure(campfireConfig);
    const imageIds = this._campfireService.getPresentationImageIds();
    const layerImages = Object.fromEntries(await Promise.all(Object.entries(imageIds).map(async ([layer, imageId]) => [
      layer,
      await this.assetManager.loadAsset(imageId, { required: true })
    ])));
    this._campfireService.setPresentationImages(layerImages);
  } else {
    this._campfireService.dispose();
  }
}

async function forwardCommittedSceneEnter(sceneId) {
  const triggerSystem = this.gameLoader?.triggerSystem;
  if (!sceneId || typeof triggerSystem?.fireAndWait !== 'function') return false;
  const result = await triggerSystem.fireAndWait('sceneEnter', { sceneId });
  if (!result.ok) {
    console.warn(`[SanguoWorldRuntimeCoordinator] sceneEnter 触发器执行失败: ${sceneId}`, result.records);
  }
  // 跨块旅行进场同样做任务事实对账（同 fireSceneEnterTriggers：幂等补喂，失败不阻断）。
  try {
    await this.reconcileTaskFacts?.();
  } catch (error) {
    console.warn('[SanguoWorldRuntimeCoordinator] 任务事实对账失败:', sceneId, error);
  }
  return result.ok;
}

function getDeathDropPresentation() {
  return {
    imageId: 'world.loot.deathDrop',
    assetId: 'world.loot.deathDrop',
    width: 48,
    height: 40,
    name: '遗失物资'
  };
}

function createStreamingStateProvider() {
  return {
    capture: context => this.captureStreamedChunkState(context.chunk),
    validate: (data, context = {}) => {
      const errors = [];
      if (!data || data.schemaVersion !== 2) {
        errors.push({ code: 'invalidDemoChunkState', path: 'schemaVersion', message: 'Demo chunk 动态状态版本无效' });
        return { ok: false, errors };
      }
      if (data.sceneNamespace !== context.sceneNamespace) {
        errors.push({ code: 'demoChunkNamespaceMismatch', path: 'sceneNamespace', message: 'Demo chunk 业务命名空间不一致' });
      }
      for (const field of ['resourceNodes', 'placementStates', 'deathDrops', 's10StructureStates', 'vehicleStates']) {
        if (!Array.isArray(data[field])) {
          errors.push({ code: 'invalidDemoChunkField', path: field, message: `${field} 必须是数组` });
        }
      }
      for (const [index, entry] of (data.resourceNodes || []).entries()) {
        if (!entry?.id || !entry.state || typeof entry.state !== 'object') {
          errors.push({ code: 'invalidResourceNodeState', path: `resourceNodes[${index}]`, message: '资源节点状态无效' });
        }
      }
      for (const [index, entry] of (data.placementStates || []).entries()) {
        if (!entry?.id || !entry.state || typeof entry.state !== 'object') {
          errors.push({ code: 'invalidPlacementState', path: `placementStates[${index}]`, message: '放置点状态无效' });
          continue;
        }
        if (typeof entry.state.placementSignature !== 'string' || entry.state.placementSignature.length === 0) {
          errors.push({
            code: 'missingPlacementSignature',
            path: `placementStates[${index}].state.placementSignature`,
            message: '放置点状态缺少当前 canonical 签名'
          });
        }
      }
      const deathDropCheck = this._deathDrops.validate(data.deathDrops || []);
      if (!deathDropCheck.ok) errors.push(...deathDropCheck.errors);
      if (context.sceneNamespace !== 'S10' && (data.s10StructureStates || []).length > 0) {
        errors.push({ code: 's10StructureNamespaceMismatch', path: 's10StructureStates', message: 'S10 工事状态不能属于其他场景' });
      } else {
        const s10Check = this.s10ConstructionCoordinator._validateS10StructureStates(data.s10StructureStates || []);
        if (!s10Check.ok) errors.push({
          code: s10Check.code,
          path: Number.isInteger(s10Check.index) ? `s10StructureStates[${s10Check.index}]` : 's10StructureStates',
          message: 'S10 工事状态无效'
        });
      }
      const vehicleCheck = this._validateSceneVehicleStates(context.sceneNamespace, data.vehicleStates || []);
      if (!vehicleCheck.ok) errors.push({
        code: vehicleCheck.code,
        path: 'vehicleStates',
        message: `${context.sceneNamespace} 载具状态无效`
      });
      return { ok: errors.length === 0, errors };
    },
    prepareRestore: data => {
      const pending = this.context.services.placements?.getPendingStateSnapshot?.()
        || { resourceNodes: [], placementStates: [] };
      return {
        ok: true,
        draft: cloneData(data),
        rollback: { ...pending, domainStates: [...this._pendingChunkDomainStates.entries()] }
      };
    },
    commitRestore: (draft, context = {}) => {
      const placements = this.context.services.placements;
      for (const entry of draft.resourceNodes || []) placements?.addPendingResourceNodeState?.(entry.id, entry.state);
      for (const entry of draft.placementStates || []) placements?.addPendingPlacementState?.(entry.id, entry.state);
      const domainKey = context.key || `${draft.sceneNamespace}:domain`;
      this._pendingChunkDomainStates.set(domainKey, {
        sceneNamespace: draft.sceneNamespace,
        deathDrops: draft.deathDrops || [],
        s10StructureStates: draft.s10StructureStates || [],
        vehicleStates: draft.vehicleStates || []
      });
      return { ok: true };
    },
    rollbackRestore: rollback => {
      if (!rollback) return { ok: true };
      this.context.services.placements?.restorePendingStateSnapshot?.(rollback);
      this._pendingChunkDomainStates = new Map(rollback.domainStates || []);
      return { ok: true };
    }
  };
}

/** count 模板派生实体（`base-N`）在 chunk 物理放置点中回退匹配模板定义。 */
function resolveChunkPlacement(placementById, id) {
  if (placementById.has(id)) return placementById.get(id);
  const match = /^(.*)-(\d+)$/.exec(String(id || ''));
  return match ? (placementById.get(match[1]) || null) : null;
}

function captureStreamedChunkState(chunk) {
  const placementById = new Map((chunk?.placements || [])
    .filter(placement => placement?.id)
    .map(placement => [placement.id, placement]));
  const resourceNodes = [];
  const placementStates = [];
  const values = new Set([
    ...(this.entities || []),
    ...(this.pickupItems || []),
    ...(this.equipmentItems || [])
  ]);
  for (const value of values) {
    if (value === this.playerEntity) continue;
    const id = value?.placementId || value?.id;
    const placement = resolveChunkPlacement(placementById, id);
    if (!placement) continue;
    const node = value?.getComponent?.('resourceNode');
    if (node?.serialize) resourceNodes.push({ id, state: node.serialize() });
    const transform = value?.getComponent?.('transform');
    const stats = value?.getComponent?.('stats');
    const position = transform?.position || (Number.isFinite(value?.x) ? { x: value.x, y: value.y } : null);
    const corpseState = this.context.services.corpses?.capture?.(value);
    placementStates.push({
      id,
      state: {
        ...(corpseState || {
          kind: placement.kind || 'entity',
          removed: value.picked === true || this._isEntityDead(value),
          ...(Number.isFinite(value?.quantity) ? { quantity: Math.max(0, Math.floor(value.quantity)) } : {}),
          ...(Number.isFinite(stats?.hp) ? { hp: Math.max(0, Number(stats.hp)) } : {}),
          ...(position ? { position: { x: Number(position.x) || 0, y: Number(position.y) || 0 } } : {}),
          ...(placement.kind === 'enemy' ? { ai: this.aiSystem?.getRuntimeState?.(value) || null } : {})
        }),
        placementSignature: getPlacementSignature(placement)
      }
    });
  }
  const pendingPlacementState = this.context.services.placements?.getPendingStateSnapshot?.()
    || { resourceNodes: [], placementStates: [] };
  // pending 条目（如 tombstone）常以 count 模板派生 id（base-N）记录；
  // 必须与 live 遍历同样走 resolveChunkPlacement 派生回退，否则已消失的
  // 敌人 tombstone 在存档采集时被丢弃，下次读档按 spawnWhen 复活。
  for (const [id, state] of pendingPlacementState.resourceNodes) {
    if (resolveChunkPlacement(placementById, id) && !resourceNodes.some(entry => entry.id === id)) resourceNodes.push({ id, state });
  }
  for (const [id, state] of pendingPlacementState.placementStates) {
    if (resolveChunkPlacement(placementById, id) && !placementStates.some(entry => entry.id === id)) placementStates.push({ id, state });
  }
  const pendingDomain = this._pendingChunkDomainStates?.get(chunk.key)
    || this._pendingChunkDomainStates?.get(chunk.sceneNamespace)
    || null;
  const left = chunk.origin.x;
  const top = chunk.origin.y;
  const right = left + (Number(chunk.worldWidth) || this.worldStreamingManager.chunkWidth);
  const bottom = top + (Number(chunk.worldHeight) || this.worldStreamingManager.chunkHeight);
  const deathDropById = new Map((pendingDomain?.deathDrops || [])
    .filter(entry => entry?.id)
    .map(entry => [entry.id, cloneData(entry)]));
  for (const entry of this._deathDrops.capture(entity => {
    const position = entity.getComponent?.('transform')?.position;
    return !!position && position.x >= left && position.x <= right
      && position.y >= top && position.y <= bottom;
  })) {
    deathDropById.set(entry.id, entry);
  }
  const capturedS10Structures = chunk.sceneNamespace === 'S10'
    ? this.s10ConstructionCoordinator._captureS10StructureStates()
    : [];
  const capturedVehicles = this._captureSceneVehicleStates(chunk.sceneNamespace);
  return {
    schemaVersion: 2,
    sceneNamespace: chunk.sceneNamespace,
    resourceNodes,
    placementStates,
    deathDrops: [...deathDropById.values()],
    s10StructureStates: capturedS10Structures.length > 0
      ? capturedS10Structures
      : cloneData(pendingDomain?.s10StructureStates || []),
    vehicleStates: capturedVehicles.length > 0
      ? capturedVehicles
      : cloneData(pendingDomain?.vehicleStates || [])
  };
}

function releaseStreamedChunkRuntime(chunk) {
  const placementIds = new Set((chunk?.placements || []).map(placement => placement?.id).filter(Boolean));
  const left = chunk?.origin?.x || 0;
  const top = chunk?.origin?.y || 0;
  const right = left + (Number(chunk.worldWidth) || this.worldStreamingManager.chunkWidth);
  const bottom = top + (Number(chunk.worldHeight) || this.worldStreamingManager.chunkHeight);
  const values = new Set([
    ...(this.entities || []),
    ...(this.pickupItems || []),
    ...(this.equipmentItems || [])
  ]);
  const removed = [...values].filter(value => {
    if (!value || value === this.playerEntity) return false;
    const id = value.placementId || value.id;
    // count 模板派生实例按模板 id 归属 chunk；物理放置点仍按原 id 直接匹配。
    if (placementIds.has(id) || placementIds.has(String(id || '').replace(/-(\d+)$/, ''))) return true;
    const position = value.getComponent?.('deathDrop') && value.getComponent?.('transform')?.position;
    return !!position && position.x >= left && position.x <= right && position.y >= top && position.y <= bottom;
  });
  for (const value of removed) this.aiSystem?.unregisterAI?.(value);
  this.entityStore?.removeMany?.(removed);
  for (const value of removed) {
    try { value?.destroy?.(); } catch (error) { /* best-effort chunk release */ }
  }
  this.context.services.placements?.forgetPlacements?.(placementIds);
  this._placementCoordinator.removeValues(removed);
  const namespaceStillLoaded = [...(this.worldStreamingManager?.getLoadedChunks?.().values?.() || [])]
    .some(loadedChunk => loadedChunk !== chunk && loadedChunk?.sceneNamespace === chunk?.sceneNamespace);
  // S10 工事实体与 S11/S12 战场上的拒马障碍都挂在共享实体仓，场景命名空间卸载时一并清理
  if (!namespaceStillLoaded && ['S10', 'S11', 'S12'].includes(chunk?.sceneNamespace)) {
    this.s10ConstructionCoordinator._disposeS10Structures();
  }
  if (!namespaceStillLoaded) this._disposeSceneVehicles(chunk?.sceneNamespace);
}

function restoreStreamedDomainState(sceneId) {
  const pendingEntries = [...this._pendingChunkDomainStates.entries()]
    .filter(([key, value]) => value?.sceneNamespace === sceneId || key === sceneId);
  if (pendingEntries.length === 0) return { ok: true };
  const mergeBy = (field, idField) => {
    const merged = new Map();
    for (const [, value] of pendingEntries) {
      for (const entry of value?.[field] || []) {
        const id = entry?.[idField];
        if (id) merged.set(id, entry);
      }
    }
    return [...merged.values()];
  };
  const state = {
    deathDrops: mergeBy('deathDrops', 'id'),
    s10StructureStates: mergeBy('s10StructureStates', 'siteId'),
    vehicleStates: mergeBy('vehicleStates', 'definitionId')
  };
  if (sceneId === 'S10' && state.s10StructureStates.length) {
    const result = this.s10ConstructionCoordinator._restoreS10StructureStates(state.s10StructureStates);
    if (result?.ok === false) return result;
  }
  if (state.vehicleStates.length) {
    const result = this._restoreSceneVehicleStates(sceneId, state.vehicleStates);
    if (result?.ok === false) return result;
  }
  const chunks = [...(this.worldStreamingManager?.getLoadedChunks?.().values?.() || [])]
    .filter(chunk => chunk?.sceneNamespace === sceneId);
  const currentDrops = new Set((this.equipmentItems || [])
    .filter(entity => entity?.getComponent?.('deathDrop'))
    .filter(entity => {
      const position = entity.getComponent?.('transform')?.position;
      return position && chunks.some(chunk => {
        const left = Number(chunk.origin?.x) || 0;
        const top = Number(chunk.origin?.y) || 0;
        const width = Number(chunk.worldWidth) || this.worldStreamingManager.chunkWidth;
        const height = Number(chunk.worldHeight) || this.worldStreamingManager.chunkHeight;
        return position.x >= left && position.x <= left + width
          && position.y >= top && position.y <= top + height;
      });
    }));
  const dropRestore = this._deathDrops.restore(state.deathDrops, {
    selectCurrent: entity => currentDrops.has(entity)
  });
  if (!dropRestore.ok) {
    const error = dropRestore.errors?.[0] || {};
    return { ok: false, code: error.code || 'deathDropRestoreFailed', path: error.path };
  }
  for (const [key] of pendingEntries) this._pendingChunkDomainStates.delete(key);
  return { ok: true };
}

async function prepareWorldStreamingManager(result, targetSceneId = this.currentSceneId, session = this._worldLoadSession) {
  return this._worldStreamingRuntime.prepare({
    worldResult: result,
    targetSceneId,
    session,
    stateProviders: [{ id: 'demoDynamic', provider: this.createStreamingStateProvider() }]
  });
}

async function initializeWorldStreaming(result, targetSceneId = this.currentSceneId, options = {}) {
  const manager = await this._worldStreamingRuntime.initialize({
    worldResult: result,
    targetSceneId,
    session: options.session || this._worldLoadSession,
    preparedManager: options.preparedManager || null,
    stateProviders: options.preparedManager
      ? []
      : [{ id: 'demoDynamic', provider: this.createStreamingStateProvider() }]
  });
  this.worldStreamingManager = manager;
  this._detachWorldStreaming = this._worldStreamingRuntime.detach;
  return manager;
}

function syncWorldStreamingProjection() {
  return !!this._worldStreamingRuntime.syncProjection(this.currentSceneId);
}

async function enterStreamedScene(sceneId) {
  if (!sceneId || sceneId === this.currentSceneId) return true;
  // 跨块/切换场景前解除骑乘（不落回旧载具旁），避免乘员被钉在旧 chunk 的载具席位上。
  if (this.playerEntity?.hasComponent?.('rider')) {
    this.vehicleSystem?.releaseRider?.(this.playerEntity, { relocate: false });
  }
  const navigationSnapshot = this._navigationProjection?.capture?.();
  this._navigationProjection?.apply({ sceneId, projectStory: false });
  const placementResult = await this.context.services.placements?.spawnLoadedChunks();
  if (placementResult?.ok === false) {
    this._navigationProjection?.restore?.(navigationSnapshot);
    this._showScreenTip(placementResult.errors?.[0]?.message || '地图块放置点生成失败', { title: '地图加载失败' });
    return false;
  }
  const runtimeProjection = await this.sanguoSceneNavigationCoordinator.projectEntryRuntime(sceneId);
  if (runtimeProjection?.ok === false) {
    this._navigationProjection?.restore?.(navigationSnapshot);
    this._showScreenTip('地图块运行时投影失败', { title: '地图加载失败' });
    return false;
  }
  const restored = this.restoreStreamedDomainState(sceneId);
  if (restored?.ok === false) {
    this._navigationProjection?.restore?.(navigationSnapshot);
    this._showScreenTip(`地图块动态状态恢复失败：${restored.code || 'unknown'}`, { title: '恢复失败' });
    return false;
  }
  this._navigationProjection?.apply({ sceneId });
  await this._forwardCommittedSceneEnter(sceneId);
  return true;
}

async function validateRegionTarget({ request, result, shadowSession }) {
  const errors = [...(result?.errors || []).map((entry, index) => ({
    code: 'regionLoadFailed', path: `region.errors[${index}]`, message: entry.message || String(entry.error || entry)
  }))];
  const region = result?.region;
  if (!region) errors.push({ code: 'missingRegion', path: 'region', message: `未找到大区索引 ${request.regionIndex}` });
  if (region?.previewOnly === true) errors.push({ code: 'previewRegion', path: 'region.previewOnly', message: '预览大区不能进入主流程' });
  const chunk = result?.chunks?.find(entry => entry.sceneId === request.sceneId);
  const sceneMeta = result?.project?.scenes?.find(entry => entry?.id === request.sceneId) || null;
  if (!chunk) errors.push({ code: 'missingTargetScene', path: 'region.chunks', message: `目标大区不包含 ${request.sceneId}` });
  if (sceneMeta?.previewOnly === true || sceneMeta?.productionState === 'greybox') {
    errors.push({ code: 'previewScene', path: `scenes.${request.sceneId}`, message: `${request.sceneId} 尚未达到可玩状态` });
  }
  if (!shadowSession?.findSpawn?.(request.sceneId, request.spawnRef || 'player')) {
    errors.push({ code: 'missingSpawn', path: `scenes.${request.sceneId}.spawn`, message: `${request.sceneId} 缺少出生点 ${request.spawnRef || 'player'}` });
  }
  if (errors.length > 0) return { ok: false, errors };

  try {
    const preparedStreamingManager = await this.prepareWorldStreamingManager(result, request.sceneId, shadowSession);
    return { ok: true, errors: [], preparedStreamingManager };
  } catch (error) {
    return {
      ok: false,
      errors: [{
        code: 'regionStreamingPrepareFailed',
        path: `scenes.${request.sceneId}`,
        message: error?.message || String(error)
      }]
    };
  }
}

function extractRegionDynamicState(sceneState = {}) {
  const keys = [
    'worldStreamingState',
    'campfireLit', 'campfireState', 'firedPickups', 'clearedGroups',
    'gatheringState', 'puppetState', 'gatheringPolicyOperations'
  ];
  const state = {};
  for (const key of keys) {
    if (sceneState[key] !== undefined) state[key] = cloneData(sceneState[key]);
  }
  return state;
}

function clearRegionRuntime(result = this._worldLoadResult) {
  this.gatheringPuppetSystem?.cancelActive?.('regionUnload', { silent: true });
  this.s10ConstructionCoordinator._disposeS10Structures();
  this._disposeAllSceneVehicles();
  const placementIds = new Set((result?.placements || [])
    .filter(placement => placement?.type === 'ref' && placement.id)
    .map(placement => placement.id));
  const values = new Set([
    ...(this.entities || []).filter(entity => entity !== this.playerEntity),
    ...(this.pickupItems || []),
    ...(this.equipmentItems || [])
  ]);
  for (const value of values) this.aiSystem?.unregisterAI?.(value);
  this.entityStore?.removeMany?.(values);
  for (const value of values) {
    try { value?.destroy?.(); } catch (error) { /* best-effort region unload */ }
  }
  this.context.services.placements?.forgetPlacements?.(placementIds);
  this._placementCoordinator.removeValues(values);
  this._groupEnemies = {};
  this._npcEntities = [];
}

async function commitRegionTarget({ request, result, shadowSession, draft, validation }) {
  const preparedStreamingManager = validation?.preparedStreamingManager;
  if (!preparedStreamingManager) {
    return { ok: false, errors: [{
      code: 'missingPreparedStreamingManager',
      path: 'region.streaming',
      message: '目标大区缺少已校验的流式加载草稿'
    }] };
  }
  // 大区切换前解除骑乘（不落回旧载具旁），避免玩家被旧大区载具席位钉住。
  if (this.playerEntity?.hasComponent?.('rider')) {
    this.vehicleSystem?.releaseRider?.(this.playerEntity, { relocate: false });
  }
  const oldRegionId = this._worldLoadResult?.region?.id;
  const oldSceneState = draft?.saveState?.scene;
  if (oldRegionId && oldSceneState) {
    this._regionDynamicStates.set(oldRegionId, this.extractRegionDynamicState(oldSceneState));
  }
  this.clearRegionRuntime(this._worldLoadResult);
  this.context.services.placements?.setPendingStates?.();
  this._campfireService.restore({ lit: false }, { particleSystem: this.particleSystem });
  this._worldLoadSession = shadowSession;
  this._worldLoadResult = result;
  this._worldIndex = result.worldIndex;
  this._currentRegionIndex = request.regionIndex;
  // shadow session 仅预载目标场景；必须先投影目标身份，避免世界运行时按旧场景读取空数据。
  this._navigationProjection.apply({ sceneId: request.sceneId, projectStory: false });
  await this.initializeWorldStreaming(result, request.sceneId, {
    preparedManager: preparedStreamingManager,
    session: shadowSession
  });
  this._worldLoadPromise = Promise.resolve(result);
  this._loadWorldTerrains();
  const projection = await this.context.services.placements?.loadProjection({
    sceneId: request.sceneId,
    consumePlayerSpawn: false
  });
  if (projection?.ok === false) return projection;
  const worldRuntimeReady = this._worldRuntimeReadyPromise;
  if (worldRuntimeReady) await worldRuntimeReady;
  else await this._worldLoadPromise;

  const targetChunkLoaded = [...(this.worldStreamingManager?.getLoadedChunks?.().values?.() || [])]
    .some(chunk => chunk?.sceneId === request.sceneId);
  if (this._worldRegion !== result.region || !targetChunkLoaded) {
    return { ok: false, errors: [{ code: 'regionProjectionFailed', path: 'region', message: '目标大区九宫格投影未完成' }] };
  }
  if (!this.getBattleFlowByScene(request.sceneId)) {
    this.s03s14BattleCoordinator.leaveBattleScene({ preserveSnapshot: true });
  }
  const spawn = shadowSession.findSpawn(request.sceneId, request.spawnRef || 'player');
  const transform = this.playerEntity?.getComponent?.('transform');
  if (!spawn || !transform) {
    return { ok: false, errors: [{ code: 'missingSpawn', path: `scenes.${request.sceneId}.spawn`, message: '目标出生点不可用' }] };
  }
  transform.position.x = spawn.x;
  transform.position.y = spawn.y;
  this.camera?.setPosition?.(spawn.x, spawn.y);
  // 跨大区传送是位置事实变更：必须同步碰撞解算的「上次已解算位置」记忆（对齐 ChunkNavigator.onSceneEnter）。
  // 否则防穿越判定会把从旧大区坐标到新出生点的超长位移当作穿墙（_crossedPolygon），把玩家拉回
  // 旧大区的局部坐标（如室内 S01-C01 坐标），流式中心随之落到空白格卸载全部 chunk，背景回退旧版等距。
  this._terrainBinding?.rememberEntityResolvedPosition?.(this.playerEntity);

  const placementResult = await this.context.services.placements?.spawnLoadedChunks();
  if (placementResult?.ok === false) return placementResult;
  const runtimeProjection = await this.sanguoSceneNavigationCoordinator.projectEntryRuntime(request.sceneId);
  if (runtimeProjection?.ok === false) return runtimeProjection;

  const targetRegionId = result.region?.id;
  const targetState = targetRegionId ? this._regionDynamicStates.get(targetRegionId) : null;
  if (targetState) {
    this._regionDynamicStates.delete(targetRegionId);
    const restored = this.restoreSceneSaveState({
      ...targetState,
      regionStates: [...this._regionDynamicStates.entries()].map(([regionId, state]) => ({ regionId, state })),
      defeatState: this.playerDefeatService?.serialize?.() || null,
      gatheringState: targetState.gatheringState || this.gatheringSystem?.serialize?.() || null
    });
    if (restored?.ok === false) return restored;
  }
  this._navigationProjection.apply({ sceneId: request.sceneId, unlock: true });
  // 用最终场景 id 重投影：initialize 阶段的投影先于导航投影（当前场景 id 仍是旧值），
  // 不重同步会让 world.terrain 停留在旧 chunk（当前场景地形/攀爬面/小地图指向错误）。
  this.syncWorldStreamingProjection?.();
  // 切区已成功：pending 全部来自旧 Region 的 chunk 卸载，同名命名空间不会再命中，
  // 保留只会随切换次数无界累积（OOM 隐患）。commit 失败走 restoreRegionDraft 回滚路径，
  // rollback.domainStates 仍能完整恢复，不受此处清空影响。
  this._pendingChunkDomainStates.clear();
  return { ok: true, errors: [] };
}

async function restoreRegionDraft({ draft, oldSession }) {
  const restoreSceneId = draft?.restoreSceneId;
  if (!draft?.worldResult || !restoreSceneId) {
    return { ok: false, errors: [{ code: 'missingRegionDraft', path: 'region', message: '缺少旧大区回滚草稿或恢复入口' }] };
  }
  this.clearRegionRuntime(this._worldLoadResult);
  this._worldLoadSession = oldSession || this._worldLoadSession;
  this._worldLoadResult = draft.worldResult;
  this._currentRegionIndex = draft.regionIndex;
  // 回滚 session 同样只持有旧目标场景，先恢复草稿入口再装配旧世界运行时。
  this._navigationProjection.apply({ sceneId: restoreSceneId, projectStory: false });
  await this.initializeWorldStreaming(draft.worldResult, restoreSceneId);
  this._worldLoadPromise = Promise.resolve(draft.worldResult);
  this._loadWorldTerrains();
  const projection = await this.context.services.placements?.loadProjection({
    sceneId: restoreSceneId,
    consumePlayerSpawn: false
  });
  if (projection?.ok === false) return projection;
  const worldRuntimeReady = this._worldRuntimeReadyPromise;
  if (worldRuntimeReady) await worldRuntimeReady;
  else await this._worldLoadPromise;
  return this.restoreSaveState(draft.saveState, { restoreAuthority: false });
}

export default SanguoWorldRuntimeCoordinator;
