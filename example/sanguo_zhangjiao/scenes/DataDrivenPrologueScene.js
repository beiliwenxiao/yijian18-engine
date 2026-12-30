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
 * DataDrivenPrologueScene - 数据驱动 S01–S14 世界场景
 *
 * 继承 BaseGameScene（通用可玩管线），通过 SceneTerrainBinding、
 * SceneCampfireService 与 GameProject 的 canonical 场景数据装配地形、碰撞、火堆与表现。
 * 流程由 GameProject（game.project.json）的 triggers、领域 command 与区块传送驱动。
 *
 * 当前作为 Demo 唯一运行时大地图场景；编辑器与运行时共享磁盘 canonical S01–S14。
 * 各场景流程由 GameProject triggers 与区块传送驱动。
 */

import { Logger } from '../../../src/core/Logger.js';
import { PlayTimeTracker } from '../../../src/systems/PlayTimeTracker.js';
import { BaseGameScene } from './BaseGameScene.js';
import { Scene1Terrain } from './Scene1Terrain.js';
import { mergeShardedProject } from '../../../src/core/projectShards.js';
import { AtlasRegistry } from '../../../src/core/scene/AtlasRegistry.js';
import sharedAtlasConfig from '../config/atlases.json' with { type: 'json' };
import { SceneStreamingRuntime } from '../../../src/core/scene/SceneStreamingRuntime.js';
import {
  isWorldMapBackgroundFile,
  resolveWorldMapBackgroundTilePath
} from '../../../src/core/world/WorldMapBackground.js';
import {
  collectManifestUsageAssetIds,
  collectSceneAssetIds
} from '../../../src/core/scene/SceneAssetCollector.js';
import { RegionCoordinator } from '../../../src/core/scene/RegionCoordinator.js';
import { WorldReadyGate } from '../../../src/core/scene/WorldReadyGate.js';
import { ChunkNavigator } from '../../../src/core/scene/ChunkNavigator.js';
import { SceneNavigationProjection } from '../../../src/core/scene/SceneNavigationProjection.js';
import { SceneWorldQuery } from '../../../src/core/scene/SceneWorldQuery.js';
import { ScenePlacementRuntime, getPlacementSignature } from '../../../src/core/scene/ScenePlacementRuntime.js';
import { SceneAnchorRuntime } from '../../../src/core/scene/SceneAnchorRuntime.js';
import { SceneVehicleRuntime } from '../../../src/core/scene/SceneVehicleRuntime.js';
import { SceneCityWarStateBridge } from '../../../src/core/scene/SceneCityWarStateBridge.js';
import { ScenarioCommandService, SCENARIO_COMMANDS } from '../../../src/systems/ScenarioCommandService.js';
import { DomainCommandService } from '../../../src/systems/DomainCommandService.js';
import { CanonicalStateTransactionService } from '../../../src/systems/CanonicalStateTransactionService.js';
import { VeinLedgerService } from '../../../src/systems/VeinLedgerService.js';
import { ResourceSurveyFlow } from '../systems/ResourceSurveyFlow.js';
import { SanguoDomainCommandFacade } from '../systems/SanguoDomainCommandFacade.js';
import { CargoTransferView } from '../../../src/ui/CargoTransferView.js';
import { RecipeSelectionView } from '../../../src/ui/RecipeSelectionView.js';
import { PanoramaOverlay } from '../../../src/ui/PanoramaOverlay.js';
import { SanguoProgressionPresentationCoordinator } from '../systems/SanguoProgressionPresentationCoordinator.js';
import { SanguoProgressionStatsFlow } from '../systems/SanguoProgressionStatsFlow.js';
import { SanguoExperienceFlow } from '../systems/SanguoExperienceFlow.js';
import { SanguoSceneLifecycleCoordinator } from '../systems/SanguoSceneLifecycleCoordinator.js';
import { SanguoPlacementCoordinator } from '../systems/SanguoPlacementCoordinator.js';
import { S01S02Coordinator } from '../systems/S01S02SceneFlow.js';
import { S02ArmyRescueCoordinator } from '../systems/S02ArmyRescueFlow.js';
import { S13BattlePoolFlow } from '../systems/S13BattlePoolFlow.js';
import { BuildingNpcFlow } from '../systems/BuildingNpcFlow.js';
import { SceneTutorialFlow } from '../../../src/core/scene/SceneTutorialFlow.js';
import { OnboardingUiProjection } from '../../../src/core/scene/OnboardingUiProjection.js';
import { SceneCampfireService } from '../../../src/core/scene/SceneCampfireService.js';
import { SceneNpcInteractionFlow } from '../../../src/core/scene/SceneNpcInteractionFlow.js';
import {
  S03S08Coordinator, S03_BATTLE_ID
} from '../systems/S03S08SceneFlow.js';
import {
  S05SceneCoordinator, S05_ZHANG_MANCHENG_RESCUE_ID
} from '../systems/S05SceneFlow.js';
import { S06SceneCoordinator } from '../systems/S06SceneFlow.js';
import {
  S07S08Coordinator, S07_BATTLE_ID
} from '../systems/S07S08SceneFlow.js';
import { S09RefugeeCoordinator } from '../systems/S09RefugeeFlow.js';
import { S09ClassSelectionCoordinator } from '../systems/S09ClassSelectionFlow.js';
import { S10ConstructionCoordinator } from '../systems/S10ConstructionFlow.js';
import { S10StoryCoordinator } from '../systems/S10StoryFlow.js';
import { S11S14SceneCoordinator } from '../systems/S11S14SceneFlow.js';
import { SanguoSceneNavigationCoordinator } from '../systems/SanguoSceneNavigationFlow.js';
import { SanguoSceneCommandCoordinator } from '../systems/SanguoSceneCommandFlow.js';
import { S03S14BattleCoordinator } from '../systems/S03S14BattleCoordinator.js';
import { SanguoSceneStateFlow } from '../systems/SanguoSceneStateFlow.js';
import { SanguoWorldRuntimeCoordinator } from '../systems/SanguoWorldRuntimeCoordinator.js';
import { SanguoGameLoaderCoordinator } from '../systems/SanguoGameLoaderCoordinator.js';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

function awaitWithAbort(promise, signal, message) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new Error(message));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(new Error(message));
    };
    const cleanup = () => signal.removeEventListener?.('abort', onAbort);
    signal.addEventListener?.('abort', onAbort, { once: true });
    promise.then(
      value => { cleanup(); resolve(value); },
      error => { cleanup(); reject(error); }
    );
  });
}

export class DataDrivenPrologueScene extends BaseGameScene {
  // 显式空钩子：terrain 只能由 SceneStreamingRuntime 使用 canonical chunk 数据创建。
  _initEditorTerrain() { /* 由世界流式管线代替 */ }

  /**
   * 全景/过场播放层（屏幕空间覆盖层，不参与场景实体管线）。
   * 触发器 `panorama.command` 经本方法取用；覆盖层持有于场景对象，
   * 因此章节内的场景切换不会打断正在播放的全景。
   */
  getPanoramaOverlay() {
    if (!this.panoramaOverlay) {
      this.panoramaOverlay = new PanoramaOverlay({ assetManager: this.assetManager });
    } else {
      this.panoramaOverlay.assetManager = this.assetManager;
    }
    return this.panoramaOverlay;
  }

  constructor() {
    super({
      name: 'DataDrivenPrologueScene',
      title: '三国张角传',
      description: 'S01 干旱平原'
    });
    // 启动场景只在 ProjectWorldIndex 构建成功后由显式 entrySceneId 决定。
    this.currentSceneId = null;
    // 调试探针：浏览器控制台/自动化通过 window.__ddScene 读取运行时状态（仅调试用）。
    if (typeof window !== 'undefined') window.__ddScene = this;
    // 场景命令序号：未初始化时 ++undefined = NaN，会让同一会话所有生成 id 退化为
    // 同一个 "…:NaN" —— 首个命令认领后，后续命令全部 operationConflict。
    this._scenarioCommandSequence = 0;
    this._worldQuery = new SceneWorldQuery({
      getSession: () => this._worldLoadSession,
      getCurrentSceneId: () => this.currentSceneId,
      getProjectedObjects: () => this._worldLoadResult?.sceneObjects || [],
      // 当前 chunk 地形层 climbable shape（世界坐标）；terrain 由流式加载投影回调写入。
      getClimbableShapes: () => this.context?.world?.terrain?.getClimbableSurfaces?.() || []
    });
    this.context.services.worldQuery = this._worldQuery;

    this._tutorialFlow = new SceneTutorialFlow({
      tutorialSystem: this.tutorialSystem,
      getScope: () => ({ sceneId: this.currentSceneId }),
      presenter: {
        show: data => {
          this._showScreenTip(data?.step?.text || '', {
            title: data?.beginText || data?.tutorialTitle || '教学', persist: true, owner: 'tutorial'
          });
          // 教程步骤指定高亮目标时，若 target 可解析为世界实体，在其周围冒星星闪光引导视线。
          if (data?.step?.highlightTarget && data?.step?.target) {
            const entity = (this.entities || []).find(e => e?.id === data.step.target);
            const pos = entity?.getComponent?.('transform')?.position;
            if (pos) {
              this.eventTargetFlash.spawn({ worldX: pos.x, worldY: pos.y });
            }
          }
        },
        hide: () => this._hideScreenTip('tutorial'),
        complete: (tutorialId, tutorial) => {
          // 教程完成状态持久化：教程系统只存内存，剧情事实已推进的存档不会重放
          // 教程启动事件，不持久化会让依赖 tutorialCompleted 的渐进 UI 永不 reveal。
          if (tutorialId) this._persistTutorialCompletion(tutorialId);
          if (tutorial?.endText) this._showScreenTip(tutorial.endText, { title: '✓ 完成', owner: 'tutorial' });
        }
      },
      scheduler: callback => this.resourceScope?.setTimeout(callback, 0)
    });
    this.context.services.tutorialFlow = this._tutorialFlow;
    this._onboardingUi = new OnboardingUiProjection({
      getSceneId: () => this.currentSceneId,
      getStoryState: () => this.gameLoader?.blackboard?.get?.('storyState') || {},
      // 教学高亮跨会话持久化：熄灭记入故事状态（storyState.onboardingDismissed），随存档保存
      onDismissComponent: componentId => this._persistOnboardingDismissal(componentId),
      tutorialFlow: this._tutorialFlow,
      onProjection: projection => this._applyOnboardingUiProjection(projection)
    });
    this.context.services.onboardingUi = this._onboardingUi;
    this._onboardingUiReadyPromise = this._onboardingUi.load().catch(error => {
      console.error('[DDScene] 渐进 UI 配置加载失败', error);
      return null;
    });
    this._s01s02Coordinator = new S01S02Coordinator(this);
    Object.assign(this.context.services, {
      s01s02: this._s01s02Coordinator,
      defeatPolicy: this._s01s02Coordinator
    });
    this.s02ArmyRescueCoordinator = new S02ArmyRescueCoordinator(this);
    this.context.services.s02ArmyRescue = this.s02ArmyRescueCoordinator;
    // B6：S13 精山兵力池（scale.pool / scale.screen 驱动补员）
    this.s13BattlePoolFlow = new S13BattlePoolFlow(this);
    this.context.services.s13BattlePool = this.s13BattlePoolFlow;
    // B6 后续：建筑前 NPC 交互骨架（招募补员 / 收编卫兵 / 官勋成长）
    // 场景交互与大地图点选共用同一份对话与 role.execute，不另造面板。
    this.buildingNpcFlow = new BuildingNpcFlow(this);
    this.context.services.buildingNpc = this.buildingNpcFlow;

    // 火堆服务只保存运行态；表现参数由当前 canonical scene gameplay consumer 发布后配置。
    this._campfireService = new SceneCampfireService({
      now: () => this.simulationClock?.now?.() ?? performance.now(),
      onIgnited: () => this.gameLoader?.triggerSystem?.fire?.('campfireLit', { sceneId: this.currentSceneId }),
      onExtinguished: () => this.gameLoader?.triggerSystem?.fire?.('campfireExtinguished', { sceneId: this.currentSceneId }),
      logger: console
    });
    this.context.services.campfire = this._campfireService;

    this._placementCoordinator = new SanguoPlacementCoordinator({
      getNpcEntities: () => (this._npcEntities = this._npcEntities || []),
      getGroupEnemies: () => (this._groupEnemies = this._groupEnemies || {})
    });
    this._npcInteractionFlow = new SceneNpcInteractionFlow({
      getNpcs: () => this._npcEntities || [],
      getPlayer: () => this.playerEntity,
      getDialogueSystem: () => this.dialogueSystem,
      getShopSystem: () => this.shopSystem,
      onBeforeInteract: (npcEntity, npcComponent) => {
        const roleId = npcComponent?.bnpRoleId
          || (npcComponent?.npcId === 'prison'
            || npcComponent?.dialogueId === 'dialogue.bnp.prison'
            || npcComponent?.npcId === 'npc.bnp_prison_officer'
            ? 'prison'
            : null);
        if (!roleId || !this.buildingNpcFlow?.roles?.has?.(roleId)) return false;
        void this.buildingNpcFlow.interact({ npcId: roleId, source: 'scene' });
        return true;
      },
      onInteract: (target, npcEntity) => {
        // 内容库对话头像：NPC 交互启动对话后注入实体，对话框回退读 dialogueAvatar
        if (npcEntity) this.dialogueBox?.setActiveEntityPortrait?.(npcEntity);
        this.gameLoader?.triggerSystem?.fire?.('interact', { target });
      },
      showIdleText: ({ npc, text }) => this._presentNpcIdleText(npc, text)
    });
    this.context.services.npcInteraction = this._npcInteractionFlow;

    this.terrain = null;
    this.worldStreamingManager = null;
    // 每次 Region 激活只允许显式建立一次小地图静态缩略图。
    this._minimapBackgroundActivation = null;
    this._detachWorldStreaming = null;
    this._assetManifestReady = new Promise((resolve, reject) => {
      this._resolveAssetManifestReady = resolve;
      this._rejectAssetManifestReady = reject;
    });
    // Promise 仍由 chunk prepare 正式 await；此分支只避免初始化提前失败产生未处理拒绝。
    this._assetManifestReady.catch(() => {});
    const sharedAtlases = Array.isArray(sharedAtlasConfig.atlases) ? sharedAtlasConfig.atlases : [];
    const sharedAtlasRegistry = new AtlasRegistry(sharedAtlases);
    this._worldStreamingRuntime = new SceneStreamingRuntime({
      createTerrain: ({ chunk, chunkWidth, chunkHeight, sceneData }) => new Scene1Terrain({
        centerX: chunkWidth / 2,
        centerY: chunkHeight / 2,
        width: chunkWidth,
        height: chunkHeight,
        editorSceneId: chunk.sceneId,
        worldOffset: chunk.origin,
        sceneData,
        worldMapBase: this._resolveWorldMapBase(chunk),
        sharedAtlases,
        resolveImageAsset: imageId => this.assetManager?.resolveManifestAsset?.(imageId, '2d') || null,
        getLoadedImage: imageId => {
          const key = this.assetManager?.resolveManifestAsset?.(imageId, '2d')?.key || imageId;
          return this.assetManager?.getAsset?.(key, '2d') || null;
        }
      }),
      prepareChunkAssets: async ({ sceneId, sceneNamespace, sceneData, signal, refreshImages = false, refreshToken = null }) => {
        await awaitWithAbort(
          this._assetManifestReady,
          signal,
          `Chunk ${sceneId} 等待 Manifest 时加载已取消`
        );
        if (signal?.aborted) throw new Error(`Chunk ${sceneId} 资源加载已取消`);
        const assetIds = collectSceneAssetIds({
          sceneData,
          registries: this.gameLoader?.registries || {}
        });
        // legacy decoKey 没有 atlasId；按共享切片表补出稳定图集 ID，仍由 AssetManager 懒加载。
        for (const layer of sceneData?.layers || []) {
          if (layer?.visible === false) continue;
          for (const object of layer?.objects || []) {
            const sliceKey = object?.decoKey || object?.sliceKey;
            const atlas = object?.atlasId
              ? sharedAtlasRegistry.getAtlas(object.atlasId)
              : sharedAtlasRegistry.findAtlasBySliceKey(sliceKey);
            if (atlas) assetIds.add(atlas.assetId || atlas.id);
          }
        }
        for (const id of collectManifestUsageAssetIds(
          this.assetManager?.manifestEntries,
          [sceneId, sceneNamespace]
        )) assetIds.add(id);
        // 共享图集本体是每个 chunk 地形（Scene1Terrain）的直接依赖，必须随 prepare 就绪，
        // 否则 createTerrain 拿不到图集图，逐帧告警且地形装饰退化。
        for (const atlas of sharedAtlases) {
          if (atlas?.assetId || atlas?.id) assetIds.add(atlas.assetId || atlas.id);
        }
        // 编辑器热同步：同路径图片文件可能被整体重写（地图底图重新导出）。
        // AssetManager 按稳定 ID 缓存已解码 <img>，且浏览器对同 URL 图片会复用旧位图
        // （即使响应头 no-cache），因此必须丢弃缓存并按提交 revision 换 URL 重新加载。
        if (refreshImages) {
          const token = refreshToken
            ? String(refreshToken)
            : `t${Date.now()}`;
          const reloads = [];
          for (const id of assetIds) {
            const descriptor = this.assetManager?.resolveManifestAsset?.(id, '2d');
            const key = descriptor?.key || id;
            this.assetManager?.remove?.(key);
            if (key !== id) this.assetManager?.remove?.(id);
            const type = descriptor?.type;
            if (!descriptor?.url || (type !== 'image' && type !== 'texture' && type !== 'atlas')) continue;
            const bustUrl = `${descriptor.url}${descriptor.url.includes('?') ? '&' : '?'}rev=${encodeURIComponent(token)}`;
            reloads.push(this.assetManager.loadImage(key, bustUrl));
          }
          await Promise.all(reloads);
        }
        await this.assetManager?.loadAssets?.(assetIds, { mode: '2d', signal, required: true });
      },
      // 跨 chunk 导航准备期间暂停逐帧流式更新：否则下一帧用玩家旧位置调用 update，
      // 会把导航目标的 pending 加载取消（表现为 targetPrepareFailed）。
      getPosition: () => (this._streamingNavigationActive === true
        ? null
        : (this.playerEntity?.getComponent?.('transform')?.position || null)),
      getCurrentSceneId: () => this.currentSceneId,
      getRuntime: () => this.sceneRuntime,
      onChunkUnload: ({ chunk }) => {
        this._sceneAnchors?.clearScene(chunk?.sceneId);
        this.sanguoWorldRuntimeCoordinator.releaseStreamedChunkRuntime(chunk);
      },
      onProjection: ({ manager, chunks, terrains, terrain, loadedCoverage }) => {
        this.worldStreamingManager = manager;
        this._terrains = terrains;
        this.terrain = terrain;
        this.context.world.terrain = terrain;
        this.context.world.terrains = terrains;
        this.context.world.loadedCoverage = loadedCoverage || null;
        if (this.minimap) {
          if (this._worldIndex &&
              (this.minimap._worldIndex !== this._worldIndex || this.minimap._regionRef !== manager.regionId)) {
            this.minimap.setWorldIndex(this._worldIndex, manager.regionId);
            // 小地图整图底图：九宫格未加载区域/空格子也显示大地图对应区块的模糊底色
            this.minimap.setWorldMapBackground(this._resolveMinimapWorldBackground(manager.regionId));
          }
          const playerPosition = this.playerEntity?.getComponent?.('transform')?.position;
          if (playerPosition) this.minimap.setPlayerPosition(playerPosition);
          if (typeof this.camera?.getViewBounds === 'function') {
            this.minimap.setViewBounds(this.camera.getViewBounds());
          }
          this._terrainBinding.updateMinimap(this.minimap);
          // projection commit 是唯一静态缩略图入口：同一 manager/Region 后续刷新只同步引用。
          const activation = this._minimapBackgroundActivation;
          if (activation?.manager !== manager || activation.regionId !== manager.regionId) {
            this._minimapBackgroundActivation = { manager, regionId: manager.regionId };
            this.minimap.prepareBackgroundCache();
          }
        }
        // 营地选址偏移先于 spawn 注册（读档进场景时 spawnLoadedChunks 早于 update 首帧）
        this.s02ArmyRescueCoordinator?.prepareCampSiteProjection?.();
        // 营地模板合并（2026-12-11 M3）：TPL 场景 placements 按宿主块偏移拼接进投影
        this.lastProjectionChunks = chunks;
        this.context.services.placements?.setProjection(
          this.sanguoWorldRuntimeCoordinator?.mergeSceneTemplatePlacements?.(chunks)
          || chunks.flatMap(chunk => chunk.placements || [])
        );
        // 锚点实体幂等同步：随投影提交 diff（新增/移位/消失），chunk 卸载时 clearScene
        this._sceneAnchors?.syncAnchors(chunks.flatMap(chunk => chunk.anchors || []));
        // terrains 就绪后 sceneData 才可查：补一次数据驱动 BGM 同步（覆盖初始加载早于
        // 地形就绪、以及编辑器 HMR 场景替换后 audio 配置变化两种时机）。
        this._sceneBgmDirector?.syncScene?.(this.currentSceneId);
        const sceneObjects = chunks.flatMap(chunk => chunk.sceneObjects || []);
        const triggerBindings = chunks.flatMap(chunk => chunk.triggerBindings || []);
        const effectZones = chunks.flatMap(chunk => chunk.effectZones || []);
        this._sceneTriggerBindings?.setBindings(triggerBindings, sceneObjects);
        const effectZoneRenderer = this._terrainBinding.setEffectZones(effectZones);
        if (effectZoneRenderer?.zones.length > 0) {
          Logger.log(`[DDScene] 加载了 ${effectZoneRenderer.zones.length} 个特效区域`);
        }
      },
      onTransition: async ({ manager }) => {
        const placementResult = await this.context.services.placements?.spawnLoadedChunks();
        if (placementResult?.ok === false) {
          this._showScreenTip(placementResult.errors?.[0]?.message || '地图块放置点生成失败', { title: '地图加载失败' });
          return;
        }
        const position = this.playerEntity?.getComponent?.('transform')?.position;
        const center = position ? manager.worldToChunk(position.x, position.y) : null;
        const chunkId = center ? manager.getSceneId(center.col, center.row) : null;
        const sceneId = chunkId ? manager.getSceneNamespace(chunkId) : null;
        if (sceneId && sceneId !== this.currentSceneId) {
          await this.sanguoWorldRuntimeCoordinator.enterStreamedScene(sceneId);
        } else if (sceneId) {
          const restored = this.sanguoWorldRuntimeCoordinator.restoreStreamedDomainState(sceneId);
          if (restored?.ok === false) {
            this._showScreenTip(`地图块动态状态恢复失败：${restored.code || 'unknown'}`, { title: '恢复失败' });
          }
        }
      },
      onError: failure => {
        const message = failure?.errors?.[0]?.message || '相邻地图块加载失败';
        this._showScreenTip(message, { title: '地图加载失败' });
      }
    });
    this._pendingChunkDomainStates = new Map();
    this.sanguoWorldRuntimeCoordinator = new SanguoWorldRuntimeCoordinator(this);
    this.context.services.sanguoWorldRuntime = this.sanguoWorldRuntimeCoordinator;
    this.gameLoader = null;
    this.progressionViewModel = null;
    this.progressionPanel = null;
    this.proficiencySystem = null;
    this.cityStateSummaryPanel = null;
    this._progressionBootstrap = { isNewGame: false, playerStartMode: 'restore' };
    this._playerStartMode = 'restore';
    this._initialPlayerSpawnPending = false;
    this._placementReassessmentQueued = false;
    this.classSystem = null;
    this._classSelected = false;
    this.selectedClass = null;
    this._classConfirm = null;
    this._classSelectionBusy = false;
    this._s09AudioDirector = null;
    this._sceneBgmDirector = null;
    this._combatSfx = null;
    this.rescueSystem = null;
    this.constructionSystem = null;
    this.vehicleSystem = null;
    this.vehicleLogisticsSystem = null;
    this.mannedStructureAdapter = null;
    this._s10StructureEntities = new Map();
    this._sceneVehicleEntities = new Map();
    this._sceneVehicleRuntime = new SceneVehicleRuntime({
      entityFactory: this.entityFactory,
      entityStore: this.entityStore,
      entities: this._sceneVehicleEntities,
      getCurrentSceneId: () => this.currentSceneId,
      getChunk: sceneId => this._worldLoadSession?.getChunk?.(sceneId) || null,
      findMarker: (sceneId, objectId) => this._worldLoadSession?.findSceneObject?.(sceneId, objectId) || null,
      getVehicleSystem: () => this.context?.systems?.vehicle || this.vehicleSystem,
      getLogisticsSystem: () => this.context?.systems?.vehicleLogistics || this.vehicleLogisticsSystem,
      getPlayer: () => this.context?.player?.entity || this.playerEntity,
      team: 'yellow_turban',
      createTags: (sceneId, definition) => [
        `${sceneId.toLowerCase()}Vehicle`, definition.vehicleType, 'yellow_turban'
      ],
      onAfterDisposeScene: sceneId => {
        if (sceneId !== 'S14') return;
        this.vehicleWeaponSystem?.dispose?.();
        this.vehicleWeaponSystem = null;
        this._s14CatapultFireBusy = false;
      }
    });
    this.context.services.vehicles = this._sceneVehicleRuntime;
    // Demo 历史编排兼容别名；与通用 map 是同一引用，不形成第二份状态。
    this._s14VehicleEntities = this._sceneVehicleEntities;
    this._s10StructureInteractionBusy = false;
    this.rescueObjectiveView = null;
    this.irreversibleChoiceView = null;
    this.cargoTransferView = new CargoTransferView({
      width: 900,
      height: 560,
      resolveItemImage: imageId => (
        imageId && this.assetManager?.hasImage?.(imageId)
          ? this.assetManager.getAsset(imageId, '2d')
          : null
      ),
      onCommand: command => {
        // 玩家储物箱上下文优先（2026-12-10）：面板打开期间命令路由到储物箱事务
        if (this._s01s02Coordinator?.playerStashContext === true) {
          void this._s01s02Coordinator.handleStashCommand(command);
        } else if (this._campSupplyContext) {
          void this.s02ArmyRescueCoordinator?.handleCampSupplyCommand(command);
        } else if (this._s01s02Coordinator?._isInShelterInterior?.()) {
          void this._s01s02Coordinator.handleShelterChestCommand(command);
        } else {
          void this.s11s14SceneCoordinator?._handleCargoTransferCommand(command);
        }
      }
    });
    this.recipeSelectionView = new RecipeSelectionView({
      width: 700,
      onCommand: command => { void this._s01s02Coordinator?.handleRecipeCommand(command); }
    });
    this._cargoTransferBusy = false;
    this._cargoTransferPendingOperation = null;
    this._cargoTransferSequence = 0;
    this.panoramaOverlay = null;
    this.endingPresentationView = null;
    this.endingSystem = null;
    this.s04RouteCoordinator = null;
    this.s11s12Coordinator = null;
    this.s13s14Coordinator = null;
    this._s12GateEntity = null;
    this._s13PendingSettlement = null;
    this._endingConfig = null;
    this._s04RescueBusy = false;
    this._s05RescueBusy = false;
    this._s04RouteBusy = false;
    this._s07PointBusy = false;
    this._s07ExitBusy = false;
    this._s08DecisionBusy = false;
    this._s08RecallBusy = false;
    this._s10StoryBusy = false;
    this._constructionCheckpointBusy = false;
    this._s05MinePendingSettlements = new Map();
    this._s05MineBusy = false;
    this._s06DecisionBusy = false;
    this._s06RecallBusy = false;
    this._processingDelayedStoryEvents = false;

    // 历史场景编排使用显式 coordinator；Scene 只保留装配和入口调用。
    this.s03s08Coordinator = new S03S08Coordinator(this);
    this.s05SceneCoordinator = new S05SceneCoordinator(this);
    this.s06SceneCoordinator = new S06SceneCoordinator(this);
    this.s07s08Coordinator = new S07S08Coordinator(this);
    this.s09RefugeeCoordinator = new S09RefugeeCoordinator(this);
    this.s09ClassSelectionCoordinator = new S09ClassSelectionCoordinator(this);
    this.context.services.s09ClassSelection = this.s09ClassSelectionCoordinator;
    this.s10StoryCoordinator = new S10StoryCoordinator(this);
    this.s10ConstructionCoordinator = new S10ConstructionCoordinator(this);
    this.s11s14SceneCoordinator = new S11S14SceneCoordinator(this);
    this.sanguoSceneNavigationCoordinator = new SanguoSceneNavigationCoordinator(this);
    this.sanguoSceneCommandCoordinator = new SanguoSceneCommandCoordinator(this);
    this.s03s14BattleCoordinator = new S03S14BattleCoordinator(this);
    this.sanguoSceneStateFlow = new SanguoSceneStateFlow(this);
    this.sanguoSceneLifecycleCoordinator = new SanguoSceneLifecycleCoordinator(this);
    this.sanguoProgressionPresentationCoordinator = new SanguoProgressionPresentationCoordinator(this);
    this.sanguoProgressionStatsFlow = new SanguoProgressionStatsFlow(this);
    this.sanguoExperienceFlow = new SanguoExperienceFlow(this);
    this.sanguoGameLoaderCoordinator = new SanguoGameLoaderCoordinator(this);
    Object.assign(this.context.services, {
      sanguoSceneState: this.sanguoSceneStateFlow,
      sanguoSceneLifecycle: this.sanguoSceneLifecycleCoordinator,
      sanguoProgressionPresentation: this.sanguoProgressionPresentationCoordinator,
      sanguoProgressionStats: this.sanguoProgressionStatsFlow,
      sanguoExperience: this.sanguoExperienceFlow,
      sanguoGameLoader: this.sanguoGameLoaderCoordinator
    });
    this.cityWarStateBridge = new SceneCityWarStateBridge({
      getBlackboard: () => this.gameLoader?.blackboard || null,
      getConfiguredResourceNodes: () => this.gameLoader?.project?.library?.resourceNodes || [],
      getEntities: () => this.entityStore.all,
      updatePendingResourceNodes: updater => (
        this.context.services.placements?.updatePendingResourceNodeStates?.(updater) || 0
      ),
      getActiveBattle: () => {
        const session = this.context.services.battleRuntime?.getSessionState?.() || {};
        return { battleId: session.battleId || null, mode: session.mode || null };
      },
      getBattleFlowById: battleId => this.getBattleFlowById(battleId),
      getBattleFlows: () => this.getBattleFlows()
    });
    this.context.services.cityWarState = this.cityWarStateBridge;

    // 天气/时间只在 canonical runtime config 发布成功后创建，禁止调试面板修改临时假实例。
    this.weatherSystem = null;
    this.timeSystem = null;
  }

  /** 由宿主在 enter() 前标记本次启动意图；读档与继承玩家不得消费场景出生点。 */
  setProgressionBootstrap({ isNewGame = false, playerStartMode = null } = {}) {
    const newGame = isNewGame === true;
    const allowedModes = new Set(['newGame', 'restore', 'inherit', 'preserve']);
    const resolvedMode = allowedModes.has(playerStartMode)
      ? playerStartMode
      : (newGame ? 'newGame' : 'restore');
    this._progressionBootstrap = { isNewGame: newGame, playerStartMode: resolvedMode };
  }

  /** 世界入口校验由 Demo 世界协调器拥有；WorldReadyGate 时机仍由 Scene 管理。 */
  _validateWorldLoadResult(result) {
    return this.sanguoWorldRuntimeCoordinator.validateWorldLoadResult(result);
  }

  /**
   * 小地图整图底图：region.backgroundImage 为整图文件时返回 { src }（AssetManager 解析后的 URL）；
   * 切图目录模式小地图不支持（返回 null，维持旧行为）。
   * @param {string|number} regionRef
   */
  _resolveMinimapWorldBackground(regionRef) {
    const region = this._worldIndex?.getRegion?.(regionRef);
    const background = typeof region?.backgroundImage === 'string' ? region.backgroundImage.trim() : '';
    if (!background || !isWorldMapBackgroundFile(background)) return null;
    return {
      src: this.assetManager?.resolveAssetPath
        ? this.assetManager.resolveAssetPath(background)
        : background
    };
  }

  /**
   * 大地图派生底色：region.backgroundImage 上本 chunk 格的裁剪图（拉伸铺满 chunk）。
   * 整图文件 → 按格裁剪；按格切图目录 → 直接取该格 tile 整张拉伸。
   * src 经 AssetManager.resolveAssetPath 解析（assetBasePath/skinRoot），与 M 键大地图同一 URL 规则。
   * 未配置 backgroundImage / 世界索引未就绪 → null（无底色层，与旧行为一致）。
   * @param {{sceneId:string, col:number, row:number}} chunk
   */
  _resolveWorldMapBase(chunk) {
    const worldIndex = this._worldIndex;
    const anchor = worldIndex?.findScene?.(chunk?.sceneId) || null;
    const region = anchor ? worldIndex.getRegion(anchor.regionId) : null;
    const background = typeof region?.backgroundImage === 'string' ? region.backgroundImage.trim() : '';
    if (!background) {
      console.warn('[WorldMapBase] 未生成底图信息', {
        sceneId: chunk?.sceneId,
        hasWorldIndex: !!worldIndex,
        hasAnchor: !!anchor,
        backgroundImage: region?.backgroundImage || null
      });
      return null;
    }
    const resolve = src => (
      this.assetManager?.resolveAssetPath ? this.assetManager.resolveAssetPath(src) : src
    );
    // 整图模式：底图由场景层统一画一次（renderWorldMapBaseLayer），
    // 不再传给各 terrain——多 terrain 各自整铺会互相覆盖对方的地面缓存。
    if (isWorldMapBackgroundFile(background)) {
      return null;
    }
    return {
      src: resolve(resolveWorldMapBackgroundTilePath(background, anchor.row, anchor.col)),
      tile: true,
      row: anchor.row,
      col: anchor.col,
      rows: region.rows,
      cols: region.cols
    };
  }

  /**
   * 大地图整图底图（region 级，场景层统一绘制）：世界加载完成后按 entry region 初始化。
   * 显隐跟随玩家所在场景的开关（sceneData.worldMapBase.visible，缺省显示）。
   */
  _initRegionWorldMapBase() {
    const region = this._worldIndex?.getRegion?.(this._currentRegionIndex ?? 0)
      || this._worldIndex?.getRegion?.(this._worldRegion?.id || 0)
      || null;
    const background = typeof region?.backgroundImage === 'string' ? region.backgroundImage.trim() : '';
    if (!background || !isWorldMapBackgroundFile(background)) {
      this._worldMapBaseState = null;
      return;
    }
    const src = this.assetManager?.resolveAssetPath
      ? this.assetManager.resolveAssetPath(background)
      : background;
    const state = {
      src,
      bounds: region.bounds || null,
      _img: null,
      _loaded: false,
      _loading: false
    };
    this._worldMapBaseState = state;
    const img = new Image();
    img.onload = () => {
      state._img = img;
      state._loaded = true;
    };
    img.onerror = () => {
      state._loading = false;
      state._loadFailed = true;
      console.warn('[WorldMapBase] 场景层底图加载失败', { src });
    };
    state._loading = true;
    img.src = src;
  }

  /**
   * 场景层大地图底色（SceneWorldPresentation 每帧调用一次，多 terrain 只画一遍）。
   * 整张底图拉伸铺满 region 世界矩形——视野外/相邻未加载区块也露出对应底色。
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换
   */
  renderWorldMapBaseLayer(ctx, viewBounds = null) {
    const base = this._worldMapBaseState;
    if (!base?._loaded || !base._img || !base.bounds) return;
    // 显隐跟随玩家所在场景的图层开关（sceneData.worldMapBase.visible，缺省显示）
    const terrains = this.context?.world?.terrains || [];
    const current = terrains.find(t => t?._editorSceneId === this.currentSceneId);
    if (current?._sceneDataRaw?.worldMapBase?.visible === false) return;
    try {
      const imageWidth = base._img.naturalWidth || base._img.width;
      const imageHeight = base._img.naturalHeight || base._img.height;
      const worldBounds = base.bounds;
      if (viewBounds) {
        // 只采样视野内的底图区域（整图拉伸铺满 region 每帧都是全屏大图缩放）
        const left = Math.max(viewBounds.left, worldBounds.left);
        const top = Math.max(viewBounds.top, worldBounds.top);
        const right = Math.min(viewBounds.right, worldBounds.left + worldBounds.width);
        const bottom = Math.min(viewBounds.bottom, worldBounds.top + worldBounds.height);
        if (right <= left || bottom <= top) return;
        const u0 = (left - worldBounds.left) / worldBounds.width;
        const v0 = (top - worldBounds.top) / worldBounds.height;
        const u1 = (right - worldBounds.left) / worldBounds.width;
        const v1 = (bottom - worldBounds.top) / worldBounds.height;
        ctx.drawImage(
          base._img,
          u0 * imageWidth, v0 * imageHeight,
          (u1 - u0) * imageWidth, (v1 - v0) * imageHeight,
          left, top, right - left, bottom - top
        );
        return;
      }
      ctx.drawImage(
        base._img,
        0, 0, imageWidth, imageHeight,
        worldBounds.left, worldBounds.top, worldBounds.width, worldBounds.height
      );
    } catch (_error) { /* 底图未就绪等异常静默 */ }
  }

  /** canonical 磁盘会话由 Demo 世界协调器创建；保留 Scene 兼容入口。 */
  _createWorldLoadSession(scope = this.resourceScope) {
    return this.sanguoWorldRuntimeCoordinator.createWorldLoadSession(scope);
  }

  /** 流式动态状态由 Demo 世界协调器拥有；保留稳定兼容入口。 */
  _createStreamingStateProvider() {
    return this.sanguoWorldRuntimeCoordinator.createStreamingStateProvider();
  }

  _captureStreamedChunkState(chunk) {
    return this.sanguoWorldRuntimeCoordinator.captureStreamedChunkState(chunk);
  }

  _releaseStreamedChunkRuntime(chunk) {
    return this.sanguoWorldRuntimeCoordinator.releaseStreamedChunkRuntime(chunk);
  }

  _restoreStreamedDomainState(sceneId) {
    return this.sanguoWorldRuntimeCoordinator.restoreStreamedDomainState(sceneId);
  }

  _debugCanonicalHotSync(stage, detail = {}) {
    if (!this.debugMode) return;
    Logger.log(`[DDScene][CanonicalHotSync] ${stage}`, detail);
  }

  _refreshCanonicalHotSyncMinimap(sceneId, phase) {
    if (typeof this.minimap?.prepareBackgroundCache !== 'function') return;
    try {
      this.minimap.prepareBackgroundCache();
      this._debugCanonicalHotSync('minimap-cache', { sceneId, phase });
    } catch (error) {
      console.warn('[DDScene][CanonicalHotSync] 小地图静态缓存重建失败', { sceneId, phase, error });
    }
  }

  /** 监听带 provenance/revision 的 Vite custom HMR canonical 场景和项目内容提交。 */
  _watchEditorSceneCommits() {
    const SCENE_HMR_EVENT = 'yijian18:canonical-scene-commit';
    const PROJECT_HMR_EVENT = 'yijian18:canonical-project-commit';
    const GAME_ID = 'sanguo_zhangjiao';
    const PROJECT_PATH = 'example/sanguo_zhangjiao/game.project.json';
    const CANONICAL_SCENE_ID = /^S(?:0[1-9]|1[0-4])(?:-C\d{2})?$/;
    const generations = new Map();
    const controllers = new Map();
    const seenRevisions = new Map();
    const seenProjectRevisions = new Set();
    let disposed = false;
    this._editorSceneCommitGenerations = generations;
    this._editorSceneCommitControllers = controllers;
    this._editorProjectCommitGeneration = 0;
    this._editorProjectCommitController = null;

    const normalizeProjectPayload = payload => {
      const projectPath = typeof payload?.projectPath === 'string'
        ? payload.projectPath.replace(/\\/g, '/')
        : null;
      const revision = typeof payload?.revision === 'string' && payload.revision.length > 0
        ? payload.revision
        : null;
      if (disposed || payload?.gameId !== GAME_ID || projectPath !== PROJECT_PATH || !revision) return null;
      return { revision, ts: Number.isFinite(payload?.ts) ? payload.ts : null };
    };
    const acceptScene = payload => {
      const project = normalizeProjectPayload(payload);
      if (!project || !CANONICAL_SCENE_ID.test(payload?.sceneId || '')) return false;

      let revisions = seenRevisions.get(payload.sceneId);
      if (!revisions) {
        revisions = new Set();
        seenRevisions.set(payload.sceneId, revisions);
      }
      if (revisions.has(project.revision)) {
        this._debugCanonicalHotSync('notification-duplicate', {
          source: 'hmr', sceneId: payload.sceneId, revision: project.revision
        });
        return false;
      }
      revisions.add(project.revision);
      while (revisions.size > 8) revisions.delete(revisions.values().next().value);

      this._debugCanonicalHotSync('notification', {
        source: 'hmr', sceneId: payload.sceneId, revision: project.revision, ts: project.ts
      });
      void this._handleEditorSceneCommit({
        sceneId: payload.sceneId,
        revision: project.revision,
        ts: project.ts,
        source: 'hmr'
      });
      return true;
    };
    const acceptProject = payload => {
      const project = normalizeProjectPayload(payload);
      if (!project) return false;
      if (seenProjectRevisions.has(project.revision)) {
        this._debugCanonicalHotSync('project-notification-duplicate', {
          source: 'hmr', revision: project.revision
        });
        return false;
      }
      seenProjectRevisions.add(project.revision);
      while (seenProjectRevisions.size > 8) seenProjectRevisions.delete(seenProjectRevisions.values().next().value);
      this._debugCanonicalHotSync('project-notification', {
        source: 'hmr', revision: project.revision, ts: project.ts
      });
      /* 火堆项目 HMR 排障日志：
      Logger.info('[DDScene][CampfireProjectHotSync] notification-received', {
        revision: project.revision,
        projectPath: PROJECT_PATH,
        currentSceneId: this.currentSceneId
      });
      */
      void this._handleEditorProjectCommit({ revision: project.revision, ts: project.ts, source: 'hmr' });
      return true;
    };
    const sceneHmrHandler = payload => { acceptScene(payload); };
    const projectHmrHandler = payload => { acceptProject(payload); };
    const hot = import.meta.hot || null;
    hot?.on?.(SCENE_HMR_EVENT, sceneHmrHandler);
    hot?.on?.(PROJECT_HMR_EVENT, projectHmrHandler);

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      hot?.off?.(SCENE_HMR_EVENT, sceneHmrHandler);
      hot?.off?.(PROJECT_HMR_EVENT, projectHmrHandler);
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      generations.clear();
      seenRevisions.clear();
      seenProjectRevisions.clear();
      this._editorProjectCommitGeneration += 1;
      this._editorProjectCommitController?.abort?.();
      this._editorProjectCommitController = null;
      if (this._editorSceneCommitControllers === controllers) this._editorSceneCommitControllers = null;
      if (this._editorSceneCommitGenerations === generations) this._editorSceneCommitGenerations = null;
      if (this._editorSceneSyncUnwatch === dispose) this._editorSceneSyncUnwatch = null;
    };
    return dispose;
  }

  /** 项目内容库提交只重配当前火堆；不替换启动时 GameLoader registry、不重建场景或领域状态。 */
  async _handleEditorProjectCommit({ revision = null, ts = null, source = 'unknown' } = {}) {
    const session = this._worldLoadSession;
    const expectedSceneId = this.currentSceneId;
    if (!session || !expectedSceneId) {
      this._debugCanonicalHotSync('project-runtime-unavailable', { source, revision, ts });
      return;
    }
    const generation = (this._editorProjectCommitGeneration || 0) + 1;
    this._editorProjectCommitGeneration = generation;
    this._editorProjectCommitController?.abort?.();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    this._editorProjectCommitController = controller;
    const isCurrent = () => (
      this._editorProjectCommitGeneration === generation
      && this._editorProjectCommitController === controller
      && this._worldLoadSession === session
      && this.currentSceneId === expectedSceneId
      && (!controller || !controller.signal.aborted)
    );

    try {
      const response = await fetch('game.project.json', {
        cache: 'no-store',
        signal: controller?.signal
      });
      if (!response.ok) throw new Error(`读取项目内容失败: HTTP ${response.status}`);
      // shards 分片：library 等大字段存分片文件，读取后浅合并再供火堆配置消费
      let project = await response.json();
      project = await mergeShardedProject(project, async rel => {
        const shardResponse = await fetch(rel, { cache: 'no-store', signal: controller?.signal });
        if (!shardResponse.ok) throw new Error(`读取分片失败: ${rel} HTTP ${shardResponse.status}`);
        return shardResponse.json();
      });
      /* 火堆项目 HMR 排障日志：
      Logger.info('[DDScene][CampfireProjectHotSync] project-readback', {
        revision,
        campfirePresentation: project?.library?.items
          ?.find(item => item?.id === 'story.s01.campfire')?.campfirePresentation?.presentation || null
      });
      */
      if (!isCurrent()) {
        this._debugCanonicalHotSync('project-superseded-after-fetch', { source, revision, generation });
        return;
      }
      const result = await this.sanguoWorldRuntimeCoordinator.configureWorldRuntimeFromLoad({
        projectCommit: project,
        expectedSceneId,
        shouldApply: isCurrent
      });
      if (result?.code === 'superseded' || !isCurrent()) {
        this._debugCanonicalHotSync('project-superseded', { source, revision, generation });
        return;
      }
      if (result?.ok === false) throw new Error(result.message || result.code || '火堆配置同步失败');
      /* 火堆项目 HMR 排障日志：
      Logger.info('[DDScene][CampfireProjectHotSync] configure-result', {
        revision,
        sceneId: expectedSceneId,
        result
      });
      */
      this._debugCanonicalHotSync('project-commit', {
        source,
        revision,
        generation,
        sceneId: expectedSceneId,
        applied: result?.applied === true,
        cleared: result?.cleared === true,
        collisionEllipse: result?.collisionEllipse || null
      });
      if (result?.applied === true) {
        const ellipse = result.collisionEllipse;
        const width = Math.round((ellipse?.radiusX || 0) * 2 * 100) / 100;
        const height = Math.round((ellipse?.radiusY || 0) * 2 * 100) / 100;
        this._showScreenTip?.(`碰撞椭圆已更新为 ${width} × ${height}`, { title: '火堆配置已同步' });
      }
    } catch (error) {
      if (error?.name === 'AbortError' || !isCurrent()) {
        this._debugCanonicalHotSync(error?.name === 'AbortError' ? 'project-aborted' : 'project-superseded', {
          source,
          revision,
          generation,
          reason: error?.message || null
        });
        return;
      }
      const message = error?.message || '编辑器火堆配置同步失败';
      console.warn('[DDScene] 应用编辑器火堆配置失败', error);
      this._showScreenTip?.(message, { title: '火堆配置同步失败' });
    } finally {
      if (this._editorProjectCommitController === controller) this._editorProjectCommitController = null;
    }
  }

  /**
   * 应用编辑器的场景提交：从磁盘读取 canonical 局部数据，先 detached 准备 terrain，
   * 再在同一同步段提交 session/chunk/terrain/placement；任一步失败按逆序回滚。
   */
  async _handleEditorSceneCommit({ sceneId, revision = null, ts = null, source = 'unknown' } = {}) {
    if (!sceneId) return;
    // 场景已释放后编辑器迟到的提交直接忽略：下方 `|| new Map()` 会在这里重建
    // 已随 dispose 清掉的世代/控制器 Map，此后每次提交各累积一条且无人清理（泄漏）。
    if (this.disposed === true || this._sceneResourcesDisposed === true) return;
    const generations = this._editorSceneCommitGenerations || new Map();
    const controllers = this._editorSceneCommitControllers || new Map();
    this._editorSceneCommitGenerations = generations;
    this._editorSceneCommitControllers = controllers;
    const generation = (generations.get(sceneId) || 0) + 1;
    generations.set(sceneId, generation);
    controllers.get(sceneId)?.abort();
    this._debugCanonicalHotSync('accepted', { source, sceneId, revision, ts, generation });

    const session = this._worldLoadSession;
    const streamingRuntime = this._worldStreamingRuntime;
    const manager = streamingRuntime?.manager || null;
    const loadedChunk = streamingRuntime?.getLoadedChunk?.(sceneId) || null;
    if (!session || !streamingRuntime) {
      this._debugCanonicalHotSync('runtime-unavailable', { source, sceneId, revision, generation });
      return;
    }
    this._debugCanonicalHotSync('loaded-check', {
      source,
      sceneId,
      revision,
      generation,
      loaded: !!loadedChunk,
      chunkKey: loadedChunk?.key || null,
      regionId: loadedChunk?.regionId || null,
      row: loadedChunk?.row ?? null,
      col: loadedChunk?.col ?? null,
      origin: loadedChunk?.origin ? { ...loadedChunk.origin } : null
    });
    if (!loadedChunk) {
      session.forgetScene?.(sceneId);
      this._debugCanonicalHotSync('unloaded-cache-forgotten', { sceneId, revision, generation });
      return;
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) controllers.set(sceneId, controller);
    const isCurrent = () => (
      generations.get(sceneId) === generation &&
      this._editorSceneCommitGenerations === generations &&
      (!controller || (!controller.signal.aborted && controllers.get(sceneId) === controller)) &&
      this._worldLoadSession === session &&
      streamingRuntime.manager === manager &&
      streamingRuntime.getLoadedChunk?.(sceneId) === loadedChunk
    );

    let previousSceneData = null;
    let sessionCommitted = false;
    let runtimeDraft = null;
    let runtimeOutcome = null;
    let placementRebuildOutcome = null;
    let runtimeCommitAttempted = false;
    let transactionFinalized = false;
    try {
      const response = await fetch(`assets/scenes/${encodeURIComponent(sceneId)}.json`, {
        cache: 'no-store',
        signal: controller?.signal
      });
      if (!response.ok) throw new Error(`读取场景 ${sceneId} 失败: HTTP ${response.status}`);
      const sceneData = await response.json();
      if (sceneData?.id !== sceneId || !Array.isArray(sceneData?.layers)) {
        throw new Error(`场景 ${sceneId} 的磁盘 canonical 数据无效`);
      }
      if (!isCurrent()) {
        this._debugCanonicalHotSync('superseded-after-fetch', { sceneId, revision, generation });
        return;
      }

      const diskLocalCoordinates = new Map();
      const rememberLocal = object => {
        if (!object?.id || (object.type !== 'ref' && object.type !== 'spawn')) return;
        diskLocalCoordinates.set(object.id, {
          x: Number.isFinite(object.x) ? object.x : null,
          y: Number.isFinite(object.y) ? object.y : null
        });
      };
      for (const layer of sceneData.layers) {
        for (const object of layer?.objects || []) rememberLocal(object);
      }

      const placements = this.context.services.placements;
      if (!placements) throw new Error('场景放置运行时尚未就绪');
      const previous = placements.getPlacements?.() || [];
      const previousById = new Map(
        previous.filter(entry => entry?.sceneId === sceneId).map(entry => [entry.id, entry])
      );
      previousSceneData = cloneData(session.getSceneData?.(sceneId));
      if (!previousSceneData) throw new Error(`场景 ${sceneId} 缺少可回滚的会话数据`);

      this._debugCanonicalHotSync('terrain-prepare-start', {
        sceneId,
        revision,
        generation,
        chunkKey: loadedChunk.key,
        regionId: loadedChunk.regionId,
        diskPlacementCount: diskLocalCoordinates.size
      });
      runtimeDraft = await streamingRuntime.prepareLoadedSceneData(sceneId, sceneData, {
        signal: controller?.signal || null,
        revision
      });
      if (!isCurrent()) {
        runtimeDraft?.discard?.();
        this._debugCanonicalHotSync('terrain-prepare-superseded', { sceneId, revision, generation });
        return;
      }
      if (!runtimeDraft?.loaded) throw new Error(`场景 ${sceneId} 已不在当前加载范围`);
      if (!runtimeDraft.ok) {
        throw new Error(runtimeDraft.errors?.[0]?.message || `场景 ${sceneId} terrain 草稿准备失败`);
      }
      this._debugCanonicalHotSync('terrain-prepare-complete', {
        sceneId,
        revision,
        generation,
        chunkKey: loadedChunk.key,
        staticCacheRevision: runtimeDraft.terrain?.staticCacheRevision ?? null
      });

      const sessionOutcome = session.replaceSceneData?.(sceneId, sceneData);
      if (!sessionOutcome?.ok) {
        throw new Error(sessionOutcome?.errors?.[0]?.message || `场景 ${sceneId} 会话缓存替换失败`);
      }
      sessionCommitted = true;
      runtimeCommitAttempted = true;
      runtimeOutcome = runtimeDraft.commit?.();
      if (!runtimeOutcome?.loaded) throw new Error(`场景 ${sceneId} 已不在当前加载范围`);
      if (!runtimeOutcome.ok) {
        throw new Error(runtimeOutcome.errors?.[0]?.message || `场景 ${sceneId} 流式 terrain/投影替换失败`);
      }
      this._debugCanonicalHotSync('terrain-commit', {
        sceneId,
        revision,
        generation,
        chunkKey: loadedChunk.key,
        regionId: loadedChunk.regionId,
        terrainReplaced: runtimeOutcome.previousTerrain !== runtimeOutcome.terrain
      });

      const fresh = (placements.getPlacements?.() || [])
        .filter(entry => entry?.sceneId === sceneId);
      const freshById = new Map(fresh.map(entry => [entry.id, entry]));
      const freshIds = new Set(fresh.map(entry => entry?.id).filter(Boolean));
      const localPosition = entry => entry ? {
        x: Number.isFinite(entry._localX) ? entry._localX : null,
        y: Number.isFinite(entry._localY) ? entry._localY : null
      } : null;
      const origin = {
        x: Number.isFinite(loadedChunk.origin?.x) ? loadedChunk.origin.x : null,
        y: Number.isFinite(loadedChunk.origin?.y) ? loadedChunk.origin.y : null
      };
      const coordinateEpsilon = 0.001;
      const projectionChecks = fresh
        .filter(entry => entry?.id && diskLocalCoordinates.has(entry.id))
        .map(entry => {
          const disk = diskLocalCoordinates.get(entry.id);
          const local = localPosition(entry);
          const world = {
            x: Number.isFinite(entry.x) ? entry.x : null,
            y: Number.isFinite(entry.y) ? entry.y : null
          };
          const expectedWorld = Number.isFinite(disk?.x) && Number.isFinite(disk?.y)
            && origin.x !== null && origin.y !== null
            ? { x: disk.x + origin.x, y: disk.y + origin.y }
            : null;
          const localMatches = Number.isFinite(disk?.x) && Number.isFinite(disk?.y)
            && local?.x !== null && local?.y !== null
            && Math.abs(disk.x - local.x) <= coordinateEpsilon
            && Math.abs(disk.y - local.y) <= coordinateEpsilon;
          const worldMatches = expectedWorld && world.x !== null && world.y !== null
            && Math.abs(expectedWorld.x - world.x) <= coordinateEpsilon
            && Math.abs(expectedWorld.y - world.y) <= coordinateEpsilon;
          return {
            id: entry.id,
            disk,
            local,
            world,
            expectedWorld,
            localMatches,
            worldMatches
          };
        });
      const projectionMismatches = projectionChecks.filter(check => (
        !check.localMatches || !check.worldMatches
      ));
      if (projectionMismatches.length > 0) {
        this._debugCanonicalHotSync('placement-projection-invalid', {
          sceneId,
          revision,
          generation,
          origin,
          mismatches: projectionMismatches
        });
        throw new Error(`场景 ${sceneId} 的 canonical 坐标未按单次 worldOffset 投影: ${projectionMismatches.map(check => check.id).join(', ')}`);
      }
      this._debugCanonicalHotSync('placement-projection-verified', {
        sceneId,
        revision,
        generation,
        origin,
        checked: projectionChecks.length
      });

      const changedIds = fresh
        .filter(entry => {
          const old = previousById.get(entry.id);
          return !old || getPlacementSignature(old) !== getPlacementSignature(entry);
        })
        .map(entry => entry.id)
        .filter(Boolean);
      const changedPlacementIds = changedIds.filter(id => freshById.get(id)?.type === 'ref');
      const retiredIds = [...previousById.entries()]
        .filter(([id, entry]) => entry?.type === 'ref' && !freshIds.has(id))
        .map(([id]) => id);
      const coordinateChanges = [...new Set([...changedIds, ...retiredIds])].map(id => ({
        id,
        disk: diskLocalCoordinates.get(id) || null,
        previous: localPosition(previousById.get(id)),
        next: localPosition(freshById.get(id))
      }));
      this._debugCanonicalHotSync('placement-diff', {
        sceneId,
        revision,
        generation,
        changedIds,
        changedPlacementIds,
        retiredIds,
        coordinates: coordinateChanges
      });

      if (changedPlacementIds.length > 0 || retiredIds.length > 0) {
        this._debugCanonicalHotSync('placement-rebuild-start', {
          sceneId, revision, generation, changedIds, changedPlacementIds, retiredIds
        });
        placementRebuildOutcome = placements.rebuild(sceneId, {
          placementIds: changedPlacementIds,
          retiredPlacementIds: retiredIds,
          deferFinalize: true
        });
        const rebuildResult = placementRebuildOutcome;
        if (rebuildResult?.ok === false) {
          this._debugCanonicalHotSync('placement-rebuild-failed', {
            sceneId,
            revision,
            generation,
            changedIds,
            changedPlacementIds,
            retiredIds,
            outcomes: rebuildResult.outcomes || [],
            errors: rebuildResult.errors || []
          });
          throw new Error(rebuildResult.errors?.[0]?.message || `场景 ${sceneId} 放置对象重建失败`);
        }

        const changedOutcomes = new Map();
        for (const outcome of rebuildResult.outcomes || []) {
          if (!changedOutcomes.has(outcome.placementId)) changedOutcomes.set(outcome.placementId, []);
          changedOutcomes.get(outcome.placementId).push(outcome);
        }
        const liveCoordinateFailures = [];
        for (const id of changedPlacementIds) {
          const outcomes = changedOutcomes.get(id) || [];
          const accepted = outcomes.find(outcome => outcome.status === 'spawned')
            || outcomes.find(outcome => outcome.status === 'conditionFalse');
          if (!accepted) {
            liveCoordinateFailures.push({ id, reason: 'missingAcceptedOutcome', outcomes });
            continue;
          }
          if (accepted.status === 'conditionFalse'
            || accepted.tombstoned === true
            || accepted.restoredDynamicState === true) continue;
          const inspection = placements.inspectPlacement?.(id);
          if (!inspection?.live || inspection.matchesProjection !== true) {
            liveCoordinateFailures.push({
              id,
              reason: inspection?.live ? 'coordinateMismatch' : 'liveObjectMissing',
              actual: inspection?.actual || null,
              expected: inspection?.expected || null,
              outcomes
            });
          }
        }
        if (liveCoordinateFailures.length > 0) {
          this._debugCanonicalHotSync('placement-live-invalid', {
            sceneId,
            revision,
            generation,
            failures: liveCoordinateFailures
          });
          throw new Error(`场景 ${sceneId} 放置对象未落在最新 canonical 坐标: ${liveCoordinateFailures.map(entry => entry.id).join(', ')}`);
        }
        this._debugCanonicalHotSync('placement-rebuild-complete', {
          sceneId,
          revision,
          generation,
          changedIds,
          changedPlacementIds,
          retiredIds,
          counts: rebuildResult.counts || null,
          outcomes: rebuildResult.outcomes || [],
          skipped: rebuildResult.skipped || []
        });
      }

      const placementFinalizeResult = placementRebuildOutcome?.finalize?.() || { ok: true, errors: [] };
      if (placementFinalizeResult.ok === false) {
        throw new Error(placementFinalizeResult.errors?.[0]?.message || `场景 ${sceneId} 放置对象提交失败`);
      }
      // placement 提交后已没有可失败的业务步骤；旧 terrain 释放只做提交后清理，不能再反向破坏新投影。
      transactionFinalized = true;
      let terrainFinalizeResult = { ok: true, errors: [] };
      try {
        terrainFinalizeResult = runtimeOutcome.finalize?.() || terrainFinalizeResult;
        if (terrainFinalizeResult.ok === false) {
          console.warn('[DDScene][CanonicalHotSync] 旧 terrain 释放失败', {
            sceneId,
            errors: terrainFinalizeResult.errors || []
          });
        }
      } catch (finalizeError) {
        terrainFinalizeResult = {
          ok: false,
          errors: [{ message: finalizeError?.message || String(finalizeError) }]
        };
        console.warn('[DDScene][CanonicalHotSync] 旧 terrain 释放异常', {
          sceneId,
          error: finalizeError
        });
      }
      this._debugCanonicalHotSync('finalized', {
        sceneId,
        revision,
        generation,
        terrainFinalizeOk: terrainFinalizeResult.ok !== false,
        terrainSuperseded: terrainFinalizeResult.superseded === true,
        placementFinalizeOk: placementFinalizeResult.ok !== false
      });
      this._refreshCanonicalHotSyncMinimap(sceneId, 'commit');
      this._showScreenTip?.('编辑器场景改动已同步', { title: '场景同步' });
    } catch (error) {
      if (error?.name === 'AbortError' || !isCurrent()) {
        runtimeDraft?.discard?.();
        this._debugCanonicalHotSync(error?.name === 'AbortError' ? 'aborted' : 'superseded', {
          sceneId,
          revision,
          generation,
          reason: error?.message || null
        });
        return;
      }
      if (transactionFinalized) {
        console.warn('[DDScene] 编辑器场景已同步，但成功提示失败', error);
        return;
      }

      const rollbackErrors = [];
      let runtimeRestored = false;
      if (placementRebuildOutcome?.ok && typeof placementRebuildOutcome.rollback === 'function') {
        const restored = placementRebuildOutcome.rollback();
        if (restored?.ok === false && !restored.superseded) {
          rollbackErrors.push(restored.errors?.[0]?.message || '放置对象重建回滚失败');
        }
        this._debugCanonicalHotSync('placement-rollback', {
          sceneId,
          revision,
          generation,
          ok: restored?.ok === true,
          superseded: restored?.superseded === true
        });
      }
      if (runtimeOutcome?.ok && typeof runtimeOutcome.rollback === 'function') {
        const restored = runtimeOutcome.rollback();
        runtimeRestored = restored?.ok === true;
        if (restored?.ok === false && !restored.superseded) {
          rollbackErrors.push(restored.errors?.[0]?.message || '流式 terrain/投影回滚失败');
        }
        this._debugCanonicalHotSync('terrain-rollback', {
          sceneId,
          revision,
          generation,
          ok: restored?.ok === true,
          superseded: restored?.superseded === true
        });
      }
      if (sessionCommitted && previousSceneData) {
        const restored = session.replaceSceneData?.(sceneId, previousSceneData);
        if (restored?.ok === false) rollbackErrors.push(restored.errors?.[0]?.message || '会话缓存回滚失败');
      }
      if (runtimeRestored || (runtimeCommitAttempted && !runtimeOutcome?.superseded)) {
        this._refreshCanonicalHotSyncMinimap(sceneId, 'rollback');
      }

      const rollbackSuffix = rollbackErrors.length > 0 ? `；${rollbackErrors.join('；')}` : '';
      const message = `${error?.message || '编辑器场景改动同步失败'}${rollbackSuffix}`;
      console.warn('[DDScene] 应用编辑器场景改动失败', error, rollbackErrors);
      this._showScreenTip?.(message, { title: '场景同步失败' });
    } finally {
      runtimeDraft?.discard?.();
      if (controller && controllers.get(sceneId) === controller) controllers.delete(sceneId);
    }
  }

  async _prepareWorldStreamingManager(result, targetSceneId = this.currentSceneId, session = this._worldLoadSession) {
    return this.sanguoWorldRuntimeCoordinator.prepareWorldStreamingManager(result, targetSceneId, session);
  }

  async _initializeWorldStreaming(result, targetSceneId = this.currentSceneId, options = {}) {
    return this.sanguoWorldRuntimeCoordinator.initializeWorldStreaming(result, targetSceneId, options);
  }

  _syncWorldStreamingProjection() {
    return this.sanguoWorldRuntimeCoordinator.syncWorldStreamingProjection();
  }

  async _enterStreamedScene(sceneId) {
    return this.sanguoWorldRuntimeCoordinator.enterStreamedScene(sceneId);
  }

  /** 由 OnboardingUiProjection 投影到 Canvas 与 Android DOM；不修改任务或教程事实。 */
  _applyOnboardingUiProjection(projection) {
    this._lastOnboardingUiProjection = projection || null;
    return this._panelLayout?.applyOnboardingUiProjection?.(projection) === true;
  }

  /** 教学高亮一次性熄灭：高亮组件首次被触发（点击/快捷键）时由 UI 层回调，本会话内不再点亮。 */
  notifyOnboardingControlActivated(componentId) {
    return this._onboardingUi?.dismissComponent?.(componentId) === true;
  }

  /**
   * 教学高亮跨会话持久化：把熄灭的组件 ID 记入故事状态 onboardingDismissed。
   * storyState 是冻结的 canonical 快照，写入走克隆-合并-写回（引用替换），
   * 与 SanguoSceneCommandFlow 的 endingInputs 结算一致；随 Blackboard 序列化
   * 进入存档，新开档从 project.variables 重建自动重置。
   * @param {string} componentId - 稳定组件 ID（如 pc-potion1）
   */
  _persistOnboardingDismissal(componentId) {
    const blackboard = this.gameLoader?.blackboard;
    if (!blackboard || typeof blackboard.get !== 'function'
      || typeof blackboard.set !== 'function') return false;
    const storyState = blackboard.get('storyState');
    if (!storyState || typeof storyState !== 'object') return false;
    const dismissed = storyState.onboardingDismissed && typeof storyState.onboardingDismissed === 'object'
      ? storyState.onboardingDismissed
      : {};
    if (dismissed[componentId] === true) return false;
    blackboard.set('storyState', {
      ...storyState,
      onboardingDismissed: { ...dismissed, [componentId]: true }
    });
    return true;
  }

  /**
   * 事实提交 → 放置点重评估（防抖合并）。
   * CanonicalStateTransactionService.afterCommitted 在每次事实提交后触发；spawn() 为全量幂等评估
   * （已生成 → alreadySpawned no-op、story 组查账本、condition 组查 spawnWhen），只补生成不做自动 despawn。
   * 防抖到下一 tick，避免在事务提交的同步窗口内重入。
   */
  /**
   * 勘探经济 M1：矿藏权威账本单例（随场景常驻，跨流式区域共享；黑板读写始终落 storyState）。
   * project.resourceDeposits 在异步加载完成后引用变化时自动重建目录索引并刷新世界偏移缓存。
   */
  _getVeinLedgerService() {
    const gameLoader = this.gameLoader;
    if (!gameLoader?.blackboard) return null;
    const catalogRef = gameLoader.project?.resourceDeposits || null;
    if (this._veinLedgerService && this._veinLedgerOwner === gameLoader && this._veinLedgerCatalogRef === catalogRef) {
      return this._veinLedgerService;
    }
    const service = new VeinLedgerService({
      catalog: catalogRef || { deposits: [] },
      getStoryState: () => gameLoader.blackboard?.get?.('storyState') || {},
      commitStoryState: next => { gameLoader.blackboard?.set?.('storyState', next); },
      getNodeBase: nodeRef => gameLoader.registries?.resourceNodes?.get?.(nodeRef) || null,
      foodLedger: this.foodLedgerSystem || this.context?.services?.foodLedger || null,
      getCurrentDay: () => Number(gameLoader.blackboard?.get?.('storyState')?.day)
        || Number(this.timeSystem?.getCurrentDay?.()) || 1,
      getSceneOffset: sceneId => this._worldLoadResult?.worldIndex?.getOffset?.(sceneId)
        || this._worldIndex?.getOffset?.(sceneId) || { x: 0, y: 0 },
      getPlacementsRuntime: () => this.context?.services?.placements || null,
      getPlacementById: placementId => {
        const placements = this.context?.services?.placements;
        return placements?._findPlacement?.(placementId)
          || placements?.getPlacements?.()?.find?.(item => item?.id === placementId) || null;
      },
      onTombstonePlacement: (placementId, state) => this.context?.services?.placements?.tombstonePlacement?.(placementId, state),
      hinterlandSites: gameLoader.project?.cityAdmin?.hinterlandSites || []
    });
    this._veinLedgerService = service;
    this._veinLedgerOwner = gameLoader;
    this._veinLedgerCatalogRef = catalogRef;
    this.veinLedgerService = service;
    gameLoader.veinLedgerService = service;
    if (this.context?.services) this.context.services.veinLedger = service;
    // 启动目录静态契约自检（M1 §2.2）：只校验与告警，不抛错阻断开局，结果缓存便于对账/调试
    this.validateVeinCatalog();
    return service;
  }

  /** 对当前 resourceDeposits 与已加载场景 placement 运行 §2.2 静态契约校验（幂等只读，不阻断游戏）。 */
  validateVeinCatalog() {
    const service = this._veinLedgerService;
    if (!service || !Array.isArray(service.deposits) || service.deposits.length === 0) {
      return { ok: true, errors: [], warnings: [] };
    }
    try {
      const placements = this.context?.services?.placements?.getPlacements?.() || [];
      const result = service.validateProject({
        resourceNodes: this.gameLoader?.registries?.resourceNodes || null,
        items: this.gameLoader?.registries?.items || null,
        hinterlandSites: this.gameLoader?.project?.cityAdmin?.hinterlandSites || [],
        placements
      });
      service.lastValidationResult = result;
      this.veinCatalogValidation = result;
      if (!result.ok) {
        console.warn('[勘探经济 M1] resourceDeposits 目录静态契约校验未通过（不阻断运行）：',
          result.errors.map(item => `${item.code}: ${item.message}`));
      }
      return result;
    } catch (error) {
      console.warn('[勘探经济 M1] resourceDeposits 静态校验异常（不阻断运行）', error);
      return { ok: false, errors: [{ code: 'validationException', message: error?.message || String(error) }], warnings: [] };
    }
  }

  /** 勘探经济 M2：领域勘探接线流单例（内含纯逻辑 ProspectSurveyService 与远勘状态机）。 */
  _getResourceSurveyFlow() {
    const ledger = this._getVeinLedgerService();
    if (this.resourceSurveyFlow && this._resourceSurveyLedger === ledger) return this.resourceSurveyFlow;
    const flow = new ResourceSurveyFlow(this, { veinLedger: ledger });
    this.resourceSurveyFlow = flow;
    this._resourceSurveyLedger = ledger;
    if (this.context?.services) this.context.services.resourceSurvey = flow;
    return flow;
  }

  _schedulePlacementReassessment() {
    if (this._placementReassessmentQueued) return;
    this._placementReassessmentQueued = true;
    this.resourceScope?.setTimeout(() => {
      this._placementReassessmentQueued = false;
      const placements = this.context.services.placements;
      if (!placements || typeof placements.spawn !== 'function') return;
      Promise.resolve(placements.spawn())
        .catch(error => console.warn('[DDScene] 事实提交后放置点重评估失败', error));
    }, 0);
  }

  /**
   * 教程完成状态跨会话持久化：完成时记入故事状态 tutorialsCompleted。
   * storyState 冻结不可扩展，写入走克隆-合并-写回（引用替换）；
   * 随 Blackboard 序列化进入存档，场景进入时由 SanguoSceneLifecycleCoordinator
   * 恢复到 TutorialSystem。
   * @param {string} tutorialId - 教程 ID（如 s01.attack）
   */
  _persistTutorialCompletion(tutorialId) {
    const blackboard = this.gameLoader?.blackboard;
    if (!blackboard || typeof blackboard.get !== 'function'
      || typeof blackboard.set !== 'function') return false;
    const storyState = blackboard.get('storyState');
    if (!storyState || typeof storyState !== 'object') return false;
    const completed = storyState.tutorialsCompleted && typeof storyState.tutorialsCompleted === 'object'
      ? storyState.tutorialsCompleted
      : {};
    if (completed[tutorialId] === true) return false;
    blackboard.set('storyState', {
      ...storyState,
      tutorialsCompleted: { ...completed, [tutorialId]: true }
    });
    return true;
  }

  enter(data = null) {
    // 父类仍负责 canvas/相机/输入与通用系统；Demo 初始化由协调器接手。
    super.enter(data);
    this.sanguoSceneLifecycleCoordinator.initializeEnteredRuntime();

    this.resourceScope?.track(() => this.sanguoSceneLifecycleCoordinator.disposeEnteredRuntime());

    // 世界 offset 在 ProjectWorldIndex 构建成功后派生；这里不预写 Demo 尺寸或入口。

    // 地形实例在 _loadWorldTerrains 中动态创建
    this.terrain = null;
    this._terrains = [];
    this._worldRegion = null;
    this._minimapBackgroundActivation = null;

    // 每次 enter 都创建独立 session；地形与放置点只共享这一份世界加载 Promise。
    const scope = this.resourceScope;
    this._worldLoadSession = this._createWorldLoadSession(scope);
    // 编辑器热同步只接受带 provenance/revision 的 canonical Vite HMR 提交。
    const editorSceneSyncUnwatch = this._watchEditorSceneCommits();
    this._editorSceneSyncUnwatch = editorSceneSyncUnwatch;
    scope?.track?.(editorSceneSyncUnwatch);
    this._worldReadyGate = new WorldReadyGate({
      required: ['terrains', 'placements'],
      timeout: 3000,
      scope,
      onReady: () => this._syncWorldReadyProjection(),
      onTimeout: () => this._syncWorldReadyProjection()
    });
    this.context.services.worldReadyGate = this._worldReadyGate;
    // wait() 在 timeout/dispose 时会 reject；显式消费，避免未处理 rejection。
    this._worldReadyGate.wait().catch(() => {});
    this._sceneReady = false;
    this._terrainsLoaded = false;
    this._spawnApplied = false;
    this._pendingChunkDomainStates = new Map();
    this._regionDynamicStates = new Map();
    this._currentRegionIndex = -1;
    this._worldLoadResult = null;
    this._navigationProjection = new SceneNavigationProjection({
      getCurrentSceneId: () => this.currentSceneId,
      setCurrentSceneId: sceneId => { this.currentSceneId = sceneId; },
      getStoryState: () => this.gameLoader?.blackboard?.get?.('storyState') || null,
      setStoryState: storyState => this.gameLoader?.blackboard?.set?.('storyState', storyState),
      onSceneChanged: sceneId => {
        // 数据驱动 BGM 先同步（场景 audio.bgm 声明的默认音乐），S09 专属编排可随后覆盖。
        this._sceneBgmDirector?.syncScene?.(sceneId);
        this._s09AudioDirector?.syncScene?.(sceneId);
      }
    });
    this.context.services.navigationProjection = this._navigationProjection;
    this._regionCoordinator = new RegionCoordinator({
      createSession: () => this._createWorldLoadSession(this.resourceScope),
      getCurrentSession: () => this._worldLoadSession,
      captureDraft: () => {
        const worldResult = this._worldLoadResult;
        const currentSceneId = this.currentSceneId;
        const currentInOldRegion = worldResult?.chunks?.some(chunk => (
          chunk?.sceneId === currentSceneId && chunk?.sceneData
        ));
        const loadedSceneId = [...(this.worldStreamingManager?.getLoadedChunks?.().values?.() || [])]
          .find(chunk => chunk?.sceneData)?.sceneId || null;
        const restoreSceneId = currentInOldRegion
          ? currentSceneId
          : (loadedSceneId || worldResult?.chunks?.find(chunk => chunk?.sceneData)?.sceneId || null);
        return {
          saveState: this.captureSaveState({ includeAuthority: false, snapshotMeta: { label: 'rollback' } }),
          worldResult,
          regionIndex: this._currentRegionIndex,
          restoreSceneId
        };
      },
      validateTarget: context => this.sanguoWorldRuntimeCoordinator.validateRegionTarget(context),
      commitTarget: context => this.sanguoWorldRuntimeCoordinator.commitRegionTarget(context),
      restoreDraft: context => this.sanguoWorldRuntimeCoordinator.restoreRegionDraft(context)
    });

    const placements = new ScenePlacementRuntime({
      scope,
      entityFactory: this.entityFactory,
      entityStore: this.entityStore,
      aiSystem: this.aiSystem,
      corpseRuntime: this.context.services.corpses || this.corpseRuntime,
      assetManager: this.assetManager,
      getWorldPromise: () => this._worldLoadPromise,
      getLoadedChunks: () => this.worldStreamingManager?.getLoadedChunks?.() || new Map(),
      getRegistries: () => this.gameLoader?.registries || {},
      skillRegistry: this.gameLoader?.skillRegistry || null,
      validatePlacementReferences: values => this.gameLoader?.validatePlacementReferences?.(values)
        || { ok: true, errors: [] },
      setValidationErrors: errors => {
        if (this.gameLoader) this.gameLoader.lastValidationErrors = errors;
      },
      getConditionRoot: key => this.gameLoader?.blackboard?.get?.(key),
      // 生成账本（spawnLedger）：story 模式放置点被触发器实际生成后按组记账，随存档走
      commitSpawnLedger: groupIds => {
        const blackboard = this.gameLoader?.blackboard;
        if (!blackboard || !Array.isArray(groupIds) || groupIds.length === 0) return;
        const ledger = { ...(blackboard.get('spawnLedger') || {}) };
        for (const groupId of groupIds) ledger[groupId] = true;
        blackboard.set('spawnLedger', ledger);
      },
      getCurrentSceneId: () => this.currentSceneId,
      getPlayer: () => this.playerEntity,
      getCamera: () => this.camera,
      consumeInitialPlayerSpawn: () => { this._initialPlayerSpawnPending = false; },
      getPlayerStartMode: () => this._playerStartMode,
      onWorldPropSpawn: detail => {
        if (detail.definition?.semanticRole !== 'campfire') return;
        this._campfireService.setPosition(detail.definition.position);
      },
      syncProjection: () => this._syncWorldStreamingProjection(),
      clearProjectionBindings: () => this._sceneTriggerBindings?.setBindings?.([]),
      getReadyGate: () => this._worldReadyGate,
      onProjectionReady: () => this._syncWorldReadyProjection(),
      onNpcImageError: scope?.guard(({ url }) => {
        console.warn('[DDScene] NPC 图集加载失败（将用占位）:', url);
      }),
      onHeroSpawned: ({ heroId }) => {
        this.prisonerSystem?.markHeroEncountered?.(heroId, { source: 'spawn' });
      },
      onSpawn: detail => this._placementCoordinator.handleSpawn(detail),
      // 勘探经济 M1：资源节点实体生成/恢复后对齐 storyState.veins 权威账本（非目录矿点内部直接跳过）
      onResourceNodeAttached: (entity, placementId) => this._getVeinLedgerService()?.alignEntityNode?.(entity, placementId),
      onRemove: values => this._placementCoordinator.removeValues(values),
      // 批量刷出避障：派生实例按场景阻挡碰撞体探测，避开城墙/围栏等（无地形时退化为纯环形散布）
      getCollisionShapes: () => this._terrainBinding?.getCollisionShapes?.() || [],
      setDynamicCollider: options => this._terrainBinding.setDynamicCollider(options),
      logger: console
    });
    this.context.services.placements = placements;
    scope?.track(() => placements.dispose());
    // 场景锚点运行时（map-scene-mapping-design.md §5-①）：把 type:'anchor' 投影对象
    // 同步为实体仓库里的隐形标记实体（noRender），供 worldLogic ref / 对账查询。
    const sceneAnchors = new SceneAnchorRuntime({
      entityFactory: this.entityFactory,
      entityStore: this.entityStore
    });
    this._sceneAnchors = sceneAnchors;
    this.context.services.sceneAnchors = sceneAnchors;
    scope?.track(() => sceneAnchors.dispose());
    /** 跨 chunk 导航准备中：逐帧流式更新暂停（见 getPosition）。 */
    this._streamingNavigationActive = false;
    this._chunkNavigator = new ChunkNavigator({
      getWorldIndex: () => this._worldLoadResult?.worldIndex || this._worldLoadSession?._lastResult?.worldIndex || null,
      getChunk: sceneId => this._worldLoadSession?.getChunk(sceneId),
      findSpawn: (sceneId, spawnRef) => this._worldLoadSession?.findSpawn(sceneId, spawnRef),
      getPlayer: () => this.playerEntity,
      getCamera: () => this.camera,
      prepareTarget: async ({ x, y }) => {
        if (!this.worldStreamingManager) {
          return { ok: false, errors: [{ code: 'streamingUnavailable', path: 'world', message: '世界流式加载尚未就绪' }] };
        }
        this._streamingNavigationActive = true;
        try {
          const result = await this.worldStreamingManager.update(x, y);
          if (result?.ok === false) return result;
          this._syncWorldStreamingProjection();
          const placementResult = await this.context.services.placements?.spawnLoadedChunks();
          if (placementResult?.ok === false) return placementResult;
          return { ok: true };
        } finally {
          this._streamingNavigationActive = false;
        }
      },
      captureState: () => ({
        ...this._navigationProjection.capture(),
        worldStreamingState: cloneData(this.worldStreamingManager?.serialize?.())
      }),
      restoreState: snapshot => {
        if (!snapshot) return;
        if (snapshot.worldStreamingState && this.worldStreamingManager?.deserialize) {
          const restored = this.worldStreamingManager.deserialize(snapshot.worldStreamingState);
          if (restored?.ok === false) {
            throw new Error(restored.errors?.[0]?.message || '世界流式状态回滚失败');
          }
          this._syncWorldStreamingProjection();
        }
        this._navigationProjection.restore(snapshot);
      },
      onSceneEnter: async ({ sceneId, x, y }) => {
        // 传送/切场景前解除骑乘（不落回旧载具旁）：否则 VehicleSystem.update 会把玩家钉回
        // 上一场景的载具/有人建筑席位，世界流式投影会据此把场景切回旧场景。
        if (this.playerEntity?.hasComponent?.('rider')) {
          this.vehicleSystem?.releaseRider?.(this.playerEntity, { relocate: false });
        }
        this._navigationProjection.apply({ sceneId, projectStory: false });
        const placementResult = await this.context.services.placements?.spawnLoadedChunks();
        if (placementResult?.ok === false) {
          throw new Error(placementResult.errors?.[0]?.message || '地图块放置点生成失败');
        }
        const runtimeProjection = await this.sanguoSceneNavigationCoordinator.projectEntryRuntime(sceneId);
        if (runtimeProjection?.ok === false) {
          throw new Error(runtimeProjection.code || '地图块运行时投影失败');
        }
        const domainRestore = await this._restoreStreamedDomainState(sceneId);
        if (domainRestore?.ok === false) {
          throw new Error(domainRestore.errors?.[0]?.message || domainRestore.code || '区块领域状态恢复失败');
        }
        this._navigationProjection.apply({ sceneId });
        // teleport 是位置事实变更：同步碰撞解算记忆，防止防穿越判定把单帧
        // 大位移当穿墙，把玩家拉回旧 chunk 位置（SceneTerrainCollision 防穿越）。
        this._terrainBinding?.rememberEntityResolvedPosition?.(this.playerEntity);
        // 用户裁定存档节奏：每 5 分钟定时 + 每切换一次场景；开/关菜单与完成任务不触发存档。
        // fire-and-forget（经 requestAutoSave → 串行队列），失败仅告警不阻断导航。
        void this.requestAutoSave?.({ reason: 'scene-switch', sceneId });
        Logger.log(`[DDScene] teleportToChunk → ${sceneId} (${x}, ${y})`);
      },
      onFallback: ({ reason, sceneId }) => {
        if (reason === 'missingSceneId') {
          console.warn('[DDScene] teleportToChunk: 缺少 scene 参数');
          return null;
        }
        // Act 推进必须走已配置的 chunk；不能将未知 ID 误当作旧独立场景切换。
        console.warn('[DDScene] teleportToChunk: 在 grid 中未找到', sceneId);
        return null;
      },
      transition: (type, commit) => type === 'fadeBlack' ? this._fadeTransition(commit) : commit()
    });
    this._scenarioCommandService = new ScenarioCommandService({
      dialogueSystem: this.dialogueSystem,
      tutorialSystem: this.tutorialSystem,
      getChunkNavigator: () => this._chunkNavigator,
      getRegionCoordinator: () => this._regionCoordinator,
      getWorldIndex: () => this._worldLoadResult?.worldIndex || null,
      getCurrentRegionIndex: () => this._currentRegionIndex,
      getSaveGameService: () => this._saveGameService,
      getSnapshotManager: () => this.sceneRuntime?.snapshotManager || null
    });
    this.context.services.scenarioCommands = this._scenarioCommandService;
    for (const commandType of Object.values(SCENARIO_COMMANDS)) {
      this.sceneRuntime.registerCommandHandler(commandType, this._scenarioCommandService);
    }
    this._canonicalStateTransactions = new CanonicalStateTransactionService({
      definitionRepository: {
        get: (kind, id) => this.gameLoader?.definitionRepository?.get?.(kind, id) || null
      },
      getBlackboard: () => this.gameLoader?.blackboard || null,
      getInventory: () => this.playerEntity?.getComponent?.('inventory') || null,
      inventoryTransactions: this.inventoryTransactions,
      getItem: itemId => this.gameLoader?.getRegistry?.('items')?.get?.(itemId) || null,
      tutorialComplete: id => this._tutorialFlow?.isCompleted?.(id) === true,
      executeScenarioCommand: (intentType, payload, command) => this._executeScenarioCommand(
        intentType,
        payload,
        `${command.operationId}:${intentType}`
      ),
      // 事实提交 → 放置点重评估：消除「改了 spawnWhen 还要重载场景才生效」的隐性重载依赖
      afterCommitted: () => this._schedulePlacementReassessment(),
      stateId: () => 'sanguo:campaign'
    });
    this.sceneRuntime.registerCommandHandler('state.transaction', this._canonicalStateTransactions);
    this.context.services.canonicalStateTransactions = this._canonicalStateTransactions;
    this._sanguoDomainFacade = new SanguoDomainCommandFacade(this);
    this._domainCommandService = new DomainCommandService({
      statePrefix: 'sanguo:command',
      stateId: () => 'sanguo:campaign',
      ports: Object.fromEntries([
        'scenario.command', 'battle.command', 'rescue.command', 'construction.command',
        'vehicle.command', 'ending.command'
      ].map(commandType => [commandType, this._sanguoDomainFacade]))
    });
    this.context.services.domainCommands = this._domainCommandService;
    for (const commandType of ['scenario.command', 'battle.command', 'rescue.command', 'construction.command', 'vehicle.command', 'ending.command']) {
      this.sceneRuntime.registerCommandHandler(commandType, this._domainCommandService);
    }
    this._worldLoadPromise = this._worldLoadSession
      .load({ projectUrl: 'game.project.json', sceneIds: 'entry' })
      .then(async result => {
        const validated = this._validateWorldLoadResult(result);
        this._worldLoadResult = validated;
        this._worldIndex = validated.worldIndex;
        // 世界索引就绪后重建一次矿点 worldX/worldY 偏移缓存（M2 §2.2）
        this._getVeinLedgerService()?.refreshWorldOffsets?.();
        this._initRegionWorldMapBase();
        const entry = validated.worldIndex.getEntry();
        this.currentSceneId = entry.sceneId;
        this._currentRegionIndex = entry.regionIndex;
        this._prologueOffset = entry.offset;
        await this._initializeWorldStreaming(validated);
        return validated;
      });
    this._loadWorldTerrains();

    // 火焰帧图在 Manifest 注册完成后按稳定资源 ID 注入框架火堆服务。
    // 火堆初始熄灭：由数据驱动的 interact 触发器点燃（靠近按 E），或 timer 自燃兜底

    // 由框架 placement runtime 等待世界加载、投影出生点并解析 ready gate。
    void this.context.services.placements?.loadProjection({
      consumePlayerSpawn: this._initialPlayerSpawnPending === true
    });

    // 数据驱动：装配 GameProject 触发器/黑板/对话，fire(sceneEnter)
    this._initGameLoader();

    Logger.log('DataDrivenPrologueScene: 进入（数据驱动序章）');
  }

  update(deltaTime) {
    if (!this.isActive) return;
    if (this.isPaused) {
      this.discardPausedInput?.();
      return;
    }

    // 真实游玩时长累计：仅场景活跃且未游戏暂停时按单调墙钟累加（菜单暂停/切后台/读档加载不计；不受 timeSystem.paused 影响）
    if (!this._playTimeTracker) {
      const storyNow = this.gameLoader?.blackboard?.get?.('storyState') || {};
      this._playTimeTracker = new PlayTimeTracker({
        initialSeconds: Number(this.playTimeSeconds ?? storyNow.playTimeSeconds) || 0
      });
    }
    const hiddenNow = typeof document !== 'undefined' && document.hidden === true;
    this.playTimeSeconds = this._playTimeTracker.tick({ hidden: hiddenNow });
    // 同步进 storyState（每秒一次，供黑板快照/检查点冗余持久化）
    if (this.playTimeSeconds !== this._lastSyncedPlaySecond) {
      this._lastSyncedPlaySecond = this.playTimeSeconds;
      const bb = this.gameLoader?.blackboard;
      const story = bb?.get?.('storyState');
      if (bb && story && story.playTimeSeconds !== this.playTimeSeconds) {
        bb.set('storyState', { ...story, playTimeSeconds: this.playTimeSeconds });
      }
    }

    // 顶层输入流程必须在本场景读取 E/N/反引号之前启动；同帧 super.update 会被守卫跳过。
    this._beginInputFrame(deltaTime);

    // 必须在任何提前返回或 inputManager.update() 之前读取，否则本帧按下状态会被清空。
    const debugPanelKeyPressed = !!this.inputManager?.isKeyPressed?.('`');
    if (debugPanelKeyPressed) {
      Logger.log('[DDScene][DebugPanel] update 捕获反引号，准备切换面板', {
        scene: this.name,
        isActive: this.isActive,
        isPaused: this.isPaused,
        isTransitioning: this.isTransitioning,
        transitionPhase: this.transitionPhase,
        panelExists: !!this.debugPanel,
        visibleBefore: this.debugPanel?.visible ?? false
      });
      this._toggleDebugPanel();
    }

    // 技能轮盘已在帧首处理 X 输入；冻结剧情与环境更新，但保留调试面板和后续帧的手柄轮询。
    if (this.isSkillWheelWorldPaused) {
      this._inputFlow?.flush?.();
      return;
    }

    // 传送淡黑效果更新
    this._updateTeleportFade(deltaTime);

    if (this.isTransitioning &&
        (this.transitionPhase === 'show_text' || this.transitionPhase === 'switch_scene')) {
      // 转场提前返回只结束本次输入编排，绝不调用 inputManager.update() 清帧。
      this._inputFlow?.releaseFrame?.();
      return;
    }

    // 玩家实体就绪后同步到触发器上下文（保证 giveReward/heal 等动作能拿到 ctx.player）
    if (this.gameLoader && this.playerEntity && !this._playerCtxSynced) {
      this.gameLoader.updateContext({ player: this.playerEntity });
      this._playerCtxSynced = true;
    }

    const frameProfile = this.debugMode === true && this._framePerformanceProfile?.current
      ? this._framePerformanceProfile.current
      : null;

    // Demo 环境、时间、职业 UI 与领域入口通知由协调器处理；输入和转场控制仍留在 Scene 顶层。
    let phaseStartedAt = frameProfile ? performance.now() : 0;
    this.sanguoSceneLifecycleCoordinator.updateBeforeBase(deltaTime);
    if (frameProfile) frameProfile.updateDemoBeforeBase = performance.now() - phaseStartedAt;

    // 通用可玩管线（移动/战斗/相机含 postCameraUpdate/渲染系统/粒子等）
    // 注：基类 super.update 内部已驱动 this.gameLoader.update（timer 触发器），此处无需重复调
    phaseStartedAt = frameProfile ? performance.now() : 0;
    super.update(deltaTime);
    if (frameProfile) frameProfile.updateBaseFrame = performance.now() - phaseStartedAt;

    // 基类完成通用帧后，再由 Demo coordinator 驱动营建、载具、救援、结局和领域观察。
    phaseStartedAt = frameProfile ? performance.now() : 0;
    this.sanguoSceneLifecycleCoordinator.updateAfterBase(deltaTime);
    if (this.gameLoader?.project?.resourceDeposits) {
      this._getResourceSurveyFlow()?.update?.(deltaTime);
    }
    if (frameProfile) frameProfile.updateDemoAfterBase = performance.now() - phaseStartedAt;
  }

  /** 波次事件由放置点 coordinator 扫描分组，Scene 仅注入 trigger 与死亡谓词。 */
  _checkWaveEvents() {
    return this.sanguoSceneLifecycleCoordinator.observeWaveEvents();
  }

  /** S14 武器席优先消费手柄/触屏方向攻击，避免再触发乘员个人武器。 */
  handleBasicAttackIntent(intent = {}) {
    return this.sanguoSceneCommandCoordinator.handleBasicAttackIntent(intent);
  }

  /** S14 gunner 指针意图和 S01 教学许可均由 Demo coordinator 投影。 */
  canPerformBasicAttack() {
    return this.sanguoSceneCommandCoordinator.canPerformBasicAttack();
  }

  /** 采集的场景政策与结局隐藏输入均由 Demo 命令协调器组合。 */
  prepareGatheringSettlement(context = {}) {
    return this.sanguoSceneCommandCoordinator.prepareGatheringSettlement(context);
  }

  /** 当前 canonical 区块的采集政策由 Demo 命令协调器路由；保留兼容入口。 */
  _prepareSceneGatheringSettlement(context = {}) {
    return this.sanguoSceneCommandCoordinator.prepareSceneGatheringSettlement(context);
  }

  _grantGatheringProficiency(data = {}) {
    return this.sanguoSceneCommandCoordinator.grantGatheringProficiency(data);
  }

  /** 框架采集回调入口；S01–S14 领域反馈由命令 coordinator 路由。 */
  onGatheringEvent(event, data = {}) {
    if (!this.sanguoSceneCommandCoordinator.shouldForwardGatheringEvent(event, data)) return;
    super.onGatheringEvent(event, data);
    void this.sanguoSceneCommandCoordinator.handleGatheringEvent(event, data).catch(error => {
      console.error('[DataDrivenPrologueScene] 采集提交后流程异常:', error);
      this.notificationSystem?.addError?.('采集已结算，但后续剧情处理失败；系统会保留已提交资源并允许后续补偿。');
    });
  }

  /**
   * ① 渐进提示事件源：
   *   - playerMoved：玩家离开出生点一定距离 → fire('playerMoved')（一次）
   *   - panelOpen：背包/属性面板打开 → fire('panelOpen', {panel:'inventory'|'stats'})
   * @private
   */
  _checkTutorialEventSources() {
    return this.sanguoSceneLifecycleCoordinator.observeTutorialEventSources();
  }

  /** 已提交导航后的内容通知由 Demo 世界协调器拥有。 */
  async _forwardCommittedSceneEnter(sceneId) {
    return this.sanguoWorldRuntimeCoordinator.forwardCommittedSceneEnter(sceneId);
  }

  async _executeScenarioCommand(intentType, payload = {}, operationId = null) {
    const gateway = this.sceneRuntime?.commandGateway;
    const actorRef = this.playerEntity;
    if (!gateway || !actorRef?.id) {
      return { ok: false, code: 'scenarioCommandUnavailable', error: { message: '场景命令端口不可用' } };
    }
    const normalizedPayload = intentType === SCENARIO_COMMANDS.WORLD_TELEPORT
      ? { ...payload, sceneId: payload.sceneId || payload.scene }
      : { ...payload };
    // 启动随机数：操作账本随存档持久化（TTL 24h），页面重载后递增序号会重置，
    // 生成的 operationId 会与上一会话账本条目同 id 不同 payload → operationConflict。
    if (!this._scenarioCommandBootNonce) {
      this._scenarioCommandBootNonce = `b${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    }
    const generatedOperationId = operationId
      || `scene:${intentType}:${actorRef.id}:${this._scenarioCommandBootNonce}:${++this._scenarioCommandSequence}`;
    return gateway.execute({
      intentType,
      actorRef,
      operationId: generatedOperationId,
      payload: normalizedPayload
    });
  }

  /**
   * 大地图内传送兼容入口：仍由 ChunkNavigator/RegionCoordinator 完成，
   * 但所有调用统一经 world.teleport CommandGateway。
   * @param {Object} p - { scene, spawnRef, x, y, transition, region }
   * @returns {Promise<Object>}
   */
  async teleportToChunk(p = {}) {
    const result = await this._executeScenarioCommand(
      SCENARIO_COMMANDS.WORLD_TELEPORT,
      p,
      p.operationId || null
    );
    if (!result?.ok) {
      const details = Array.isArray(result?.error?.details) ? result.error.details : [];
      return {
        ok: false,
        cancelled: true,
        code: result?.code || 'worldTeleportRejected',
        errors: details.length > 0
          ? details
          : (result?.error ? [{ code: result.code || 'worldTeleportRejected', message: result.error.message }] : [])
      };
    }
    return result.value || { ok: true };
  }

  /** 跨 Region 存档预准备由世界协调器拥有；保留 BaseGameScene 调用的兼容入口。 */
  _findRegionIndexForScene(sceneId) {
    return this.sanguoWorldRuntimeCoordinator.findRegionIndexForScene(sceneId);
  }

  async prepareRestoreRegion(saveState = {}) {
    return this.sanguoWorldRuntimeCoordinator.prepareRestoreRegion(saveState);
  }

  async travelToRegion({ sceneId, spawnRef = 'player', operationId = null } = {}) {
    const result = await this.teleportToChunk({ scene: sceneId, spawnRef, operationId });
    if (!result?.ok) {
      const message = result?.errors?.[0]?.message || `无法进入 ${sceneId || '目标区域'}`;
      this._showScreenTip(message, { title: '大区切换失败' });
      return result || { ok: false, errors: [{ code: 'regionCoordinatorUnavailable', path: 'region', message }] };
    }
    return result;
  }

  /** 跨 Region 的 Demo 状态校验、提交与回滚由世界协调器拥有；保留兼容入口。 */
  async _validateRegionTarget(context) {
    return this.sanguoWorldRuntimeCoordinator.validateRegionTarget(context);
  }

  _extractRegionDynamicState(sceneState = {}) {
    return this.sanguoWorldRuntimeCoordinator.extractRegionDynamicState(sceneState);
  }

  _clearRegionRuntime(result = this._worldLoadResult) {
    return this.sanguoWorldRuntimeCoordinator.clearRegionRuntime(result);
  }

  async _commitRegionTarget(context) {
    return this.sanguoWorldRuntimeCoordinator.commitRegionTarget(context);
  }

  async _restoreRegionDraft(context) {
    return this.sanguoWorldRuntimeCoordinator.restoreRegionDraft(context);
  }

  getDeathDropPresentation() {
    return this.sanguoWorldRuntimeCoordinator.getDeathDropPresentation();
  }

  resolvePlayerRespawnPosition() {
    // 最近据点回归（2026-12-10 用户裁定③）：本体受伤/阵亡，战斗结束后无论胜负都
    // 正常复活，回归最近一次所在的城池/要塞/关隘/营地（简称城池或据点）。
    const campId = this.gameLoader?.blackboard?.get?.('storyState')?.lastSettlementCampId || null;
    if (campId) {
      const camp = this.foodLedgerSystem?.camps?.get?.(campId) || null;
      const position = camp?.position;
      if (Number.isFinite(Number(position?.x)) && Number.isFinite(Number(position?.y))) {
        return { x: Number(position.x), y: Number(position.y), label: camp?.name || '最近的据点' };
      }
    }
    return this._s01s02Coordinator.resolveRespawnPosition()
      || super.resolvePlayerRespawnPosition();
  }

  /** Demo 专属运行状态由显式 coordinator 组合；玩家/任务/黑板仍由 BaseGameScene 统一保存。 */
  captureSceneSaveState(options = {}) {
    return this.sanguoSceneStateFlow.captureSceneSaveState(options);
  }

  restoreSceneSaveState(data = {}) {
    return this.sanguoSceneStateFlow.restoreSceneSaveState(data);
  }

  /** 唯一提交后 application event 入口；历史剧情派生由 Demo coordinator 处理。 */
  onApplicationEvent(event) {
    return this.sanguoSceneStateFlow.handleApplicationEvent(event);
  }

  /** 迁移兼容入口；正式拾取事实来自 PostCommitNotificationBus 的 item.picked。 */
  onWorldItemPicked(item) {
    return this.sanguoSceneStateFlow.handleWorldItemPicked(item);
  }

  /** 已提交的物品使用先保留框架表现，再交给 S01 历史流程协调器。 */
  onItemUsed(item, healAmount, manaAmount) {
    const result = super.onItemUsed(item, healAmount, manaAmount);
    void this._s01s02Coordinator.handleItemUsed(item);
    return result;
  }

  /** CombatSystem 的统一击杀出口；首狼尸体与剥皮任务由 Demo coordinator 编排。 */
  onEnemyKilled(entity) {
    // 经验结算（击杀者归属不限：军团/傀儡击杀同样滋养主角成长）
    this.sanguoExperienceFlow?.handleEnemyKilled?.(entity);
    void this._s01s02Coordinator.handleEnemyKilled(entity);
  }

  /**
   * NPC 忙碌台词的纯表现 adapter；节流和可交互判定由 SceneNpcInteractionFlow 统一拥有。
   * @private
   */
  _presentNpcIdleText(npc, text) {
    return this.sanguoSceneLifecycleCoordinator.presentNpcIdleText(npc, text);
  }

  /** 框架装备回调入口；已提交的内容 trigger 映射由 Demo 状态协调器拥有。 */
  onEquipmentChanged(messages, info = null) {
    super.onEquipmentChanged(messages, info);
    return this.sanguoSceneStateFlow.handleEquipmentChanged(info);
  }

  /** GameProject 装配由 Demo coordinator 拥有；保留场景兼容入口。 */
  _initGameLoader() {
    return this.sanguoGameLoaderCoordinator.initializeGameLoader();
  }

  /** Demo 共享玩法注入由 GameLoader coordinator 拥有；保留兼容入口。 */
  _configureSharedClassEffects(gameLoader) {
    return this.sanguoGameLoaderCoordinator.configureSharedClassEffects(gameLoader);
  }

  /** 由显式 Demo coordinator 装配战役定义、通用运行时与历史策略。 */
  async _installBattleFlow(gameLoader) {
    return this.s03s14BattleCoordinator.initialize(gameLoader);
  }

  /** 从当前磁盘场景投影中解析最近的可攀爬面；目标坐标只应用一次 chunk offset。 */
  /**
   * 在没有更高优先级空间 trigger 提示时显示攀爬操作；文案保留 InputHints token，
   * 由 SceneHintPresenter 按当前输入设备格式化。
   * @private
   */
  _updateClimbPrompt() {
    return this.sanguoSceneLifecycleCoordinator.updateClimbPrompt();
  }

  resolveClimbTarget({ entity } = {}) {
    const target = this._worldQuery.resolveClimbTarget({ entity });
    return this.s01s02Coordinator
      ? this.s01s02Coordinator.filterClimbTarget(target)
      : target;
  }

  /** SceneVehicleRuntime 的 Demo 世界编排归属 SanguoWorldRuntimeCoordinator；保留兼容入口。 */
  _getSceneVehicleDefinitions(sceneId = this.currentSceneId) {
    return this.sanguoWorldRuntimeCoordinator.getSceneVehicleDefinitions(sceneId);
  }

  _ensureSceneVehicleEntities(sceneId = this.currentSceneId) {
    return this.sanguoWorldRuntimeCoordinator.ensureSceneVehicleEntities(sceneId);
  }

  _disposeSceneVehicles(sceneId, definitionId = null) {
    return this.sanguoWorldRuntimeCoordinator.disposeSceneVehicles(sceneId, definitionId);
  }

  _disposeAllSceneVehicles() {
    return this.sanguoWorldRuntimeCoordinator.disposeAllSceneVehicles();
  }

  _resolveVehicleInventoryOwnerId(inventory) {
    return this.sanguoWorldRuntimeCoordinator.resolveVehicleInventoryOwnerId(inventory);
  }

  _captureSceneVehicleStates(sceneId = this.currentSceneId) {
    return this.sanguoWorldRuntimeCoordinator.captureSceneVehicleStates(sceneId);
  }

  _validateSceneVehicleStates(sceneId, states, logisticsState = null) {
    return this.sanguoWorldRuntimeCoordinator.validateSceneVehicleStates(sceneId, states, logisticsState);
  }

  _restoreSceneVehicleStates(sceneId, states = [], logisticsState = null) {
    return this.sanguoWorldRuntimeCoordinator.restoreSceneVehicleStates(sceneId, states, logisticsState);
  }

  // S14 编排兼容入口；状态所有权已经统一到 scene vehicle store。
  _getS14VehicleDefinitions() { return this._getSceneVehicleDefinitions('S14'); }
  _ensureS14VehicleEntities() { return this._ensureSceneVehicleEntities('S14'); }
  _disposeS14Vehicles() { return this._disposeSceneVehicles('S14'); }
  _captureS14VehicleStates() { return this._captureSceneVehicleStates('S14'); }
  _validateS14VehicleStates(states, logisticsState = null) {
    return this._validateSceneVehicleStates('S14', states, logisticsState);
  }
  _restoreS14VehicleStates(states = [], logisticsState = null) {
    return this._restoreSceneVehicleStates('S14', states, logisticsState);
  }

  async _handleIrreversibleChoiceCommand(command = {}) {
    return this.sanguoSceneCommandCoordinator.handleIrreversibleChoice(command);
  }


  _ensureClassSystem() {
    return this.s09ClassSelectionCoordinator.ensureClassSystem();
  }

  /** 职业技能投影由 S09 coordinator 拥有；保留其他 Demo 调用方的兼容入口。 */
  _syncUnlockedClassSkills() {
    // 技能重投影的同时做一次成长属性差量投影（职业提交/读档恢复后重建基线）
    this.sanguoProgressionStatsFlow?.projectProgressionStats?.('classSkillsSync');
    return this.s09ClassSelectionCoordinator.syncUnlockedClassSkills();
  }

  /** AbilitySystem 的 Demo 出口；职业专属行为由 S09 coordinator 处理。 */
  executeAbility(context = {}) {
    return this.s09ClassSelectionCoordinator.executeAbility(context);
  }

  _findResourceNodeNear(position, radius = 72) {
    return this.s09ClassSelectionCoordinator.findResourceNodeNear(position, radius);
  }

  _findGuardNear(position, radius = 180) {
    return this.s09ClassSelectionCoordinator.findGuardNear(position, radius);
  }

  onGatheringPuppetEvent(event, data = {}) {
    return this.s09ClassSelectionCoordinator.handleGatheringPuppetEvent(event, data);
  }

  onAbilityEvent(_event, _data = {}) {}

  /** 安装统一成长面板；UI 只经 ViewModel 调用成长领域命令。 */
  _installProgressionUI(gameLoader) {
    return this.sanguoProgressionPresentationCoordinator.installProgressionUI(gameLoader);
  }

  /** S09 城市摘要属于饥民/CityState 表现投影；保留 Scene 兼容入口。 */
  _installCityStateSummaryUI(gameLoader) {
    return this.s09RefugeeCoordinator.installCitySummaryUI(gameLoader);
  }

  _updateCityStateSummary() {
    return this.s09RefugeeCoordinator.updateCitySummary();
  }

  /** 新档只在成长账本首次建立前发放四类独立起始点；读档永不发放。 */
  _grantStarterProgressionPoints(progressionSystem, characterId) {
    return this.sanguoProgressionPresentationCoordinator.grantStarterProgressionPoints(
      progressionSystem,
      characterId
    );
  }

  /** 通用空间 action 注册由 GameLoader coordinator 拥有；保留兼容入口。 */
  _registerGameLoaderActions(triggerSystem) {
    return this.sanguoGameLoaderCoordinator.registerGameLoaderActions(triggerSystem);
  }

  /** 职业事实到玩家基础动画外观挂点的唯一投影入口。 */
  _syncPlayerClassAppearance(classId = null) {
    return this.s09ClassSelectionCoordinator.syncPlayerClassAppearance(classId);
  }

  /** S09 职业确认表现由专属 coordinator 拥有；保留触发器兼容入口。 */
  _showClassConfirmation(payload = {}) {
    return this.s09ClassSelectionCoordinator.showConfirmation(payload);
  }

  _classModalLayout() {
    return this.s09ClassSelectionCoordinator.getConfirmationLayout();
  }

  _updateClassConfirmationHover() {
    return this.s09ClassSelectionCoordinator.updateConfirmationHover();
  }

  /** 框架 MODAL_UI 钩子；Demo UI 的优先级分发由生命周期协调器拥有并吞掉世界输入。 */
  handleModalInput(context = {}) {
    return this.sanguoSceneLifecycleCoordinator.handleModalInput(context);
  }

  _updateClassConfirmation() {
    return this.s09ClassSelectionCoordinator.updateConfirmation();
  }

  async _confirmClassSelection(classId) {
    return this.s09ClassSelectionCoordinator.confirmSelection(classId);
  }

  _presentClassSelectionCommitted(classType) {
    return this.s09ClassSelectionCoordinator.presentSelectionCommitted(classType);
  }

  _renderClassConfirmation(ctx) {
    return this.s09ClassSelectionCoordinator.renderConfirmation(ctx);
  }

  /** 父类世界加载稳定钩子；三国配置消费者由 Demo 世界协调器拥有。 */
  configureWorldRuntimeFromLoad(_result) {
    return this.sanguoWorldRuntimeCoordinator.configureWorldRuntimeFromLoad();
  }

  /** 框架渲染稳定钩子；三国 UI 层的排序由 Demo 生命周期协调器拥有。 */
  renderPostPipeline(ctx) {
    return this.sanguoSceneLifecycleCoordinator.renderPostPipeline(ctx);
  }

}

export default DataDrivenPrologueScene;
