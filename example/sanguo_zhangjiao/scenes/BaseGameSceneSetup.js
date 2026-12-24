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
 * BaseGameScene - 游戏场景基类
 * 
 * 包含所有场景通用的基础功能：
 * - ECS 实体系统
 * - 输入管理
 * - 相机系统
 * - 移动系统
 * - 战斗系统
 * - UI 面板（背包、装备、人物信息）
 * - 粒子系统和特效
 * 
 * 第一幕和第二幕都继承此类
 */

import { Logger } from '../../../src/core/Logger.js';
import { Scene } from '../../../src/core/Scene.js';
import { normalizePresentationProfile } from '../../../src/core/PresentationProfile.js';
import presentationProfileData from '../config/presentation.json' with { type: 'json' };
import { EntityFactory } from '../../../src/ecs/EntityFactory.js';
import { foldLegacyAttributeValues, deriveBackpackSlots }
  from '../../../src/systems/resolvers/AttributeMath.js';
import { InputManager } from '../../../src/core/InputManager.js';
import UIClickHandler from '../../../src/core/UIClickHandler.js';
import { TutorialSystem } from '../../../src/systems/TutorialSystem.js';
import { DialogueSystem } from '../../../src/systems/DialogueSystem.js';
import { QuestTransactionService, QUEST_COMMANDS } from '../../../src/systems/QuestTransactionService.js';
import { IsometricRenderer } from '../../../src/rendering/IsometricRenderer.js';
import { BackpackPanel } from '../../../src/ui/BackpackPanel.js';
import { BottomControlBar } from '../../../src/ui/BottomControlBar.js';
import { PlayerStatusHUD } from '../../../src/ui/PlayerStatusHUD.js';
import { IconButton } from '../../../src/ui/IconButton.js';
import { createUIStrategy } from '../../../src/ui/strategies/index.js';
import { DialogueBox } from '../../../src/ui/DialogueBox.js';
import { Minimap } from '../../../src/ui/Minimap.js';
import { FloatingTextManager } from '../../../src/ui/FloatingText.js';
import { NotificationSystem } from '../../../src/ui/NotificationSystem.js';
import { ItemGainedPopup } from '../../../src/ui/ItemGainedPopup.js';
import { TravelMenuPanel } from '../../../src/ui/TravelMenuPanel.js';
import { GamepadPanel } from '../../../src/ui/GamepadPanel.js';
import { PadButton } from '../../../src/core/input/Xbox360Profile.js';
import { GamepadCombatController } from '../../../src/core/input/GamepadCombatController.js';
import { InputHints } from '../../../src/core/input/InputHints.js';
import { SkillWheelOverlay } from '../../../src/ui/SkillWheelOverlay.js';
import { SceneTerrainBinding } from '../../../src/core/scene/SceneTerrainBinding.js';
import { SceneTerrainCollision } from '../../../src/core/scene/SceneTerrainCollision.js';
import { SceneEquipmentFlow } from '../../../src/core/scene/SceneEquipmentFlow.js';
import { SceneTransitionFlow } from '../../../src/core/scene/SceneTransitionFlow.js';
import { SceneCombatActions } from '../../../src/core/scene/SceneCombatActions.js';
import { SceneDialogueFlow } from '../../../src/core/scene/SceneDialogueFlow.js';
import { SceneWorldInteraction } from '../../../src/core/scene/SceneWorldInteraction.js';
import { SceneSkillActions } from '../../../src/core/scene/SceneSkillActions.js';
import { SceneWorldPresentation } from '../../../src/core/scene/SceneWorldPresentation.js';
import { SceneApplicationEventBridge } from '../../../src/core/scene/SceneApplicationEventBridge.js';
import { SceneWorldItemEventPresenter } from '../../../src/core/scene/SceneWorldItemEventPresenter.js';
import { ScenePanelLayout } from '../../../src/core/scene/ScenePanelLayout.js';
import { SceneRenderPipeline } from '../../../src/core/scene/SceneRenderPipeline.js';
import { SceneFramePipeline } from '../../../src/core/scene/SceneFramePipeline.js';
import { PausableClock } from '../../../src/core/scene/PausableClock.js';
import { GameSceneRuntime } from '../../../src/core/scene/GameSceneRuntime.js';
import { SceneItemGainedFlow } from '../../../src/core/scene/SceneItemGainedFlow.js';
import { SceneAimPresentation } from '../../../src/core/scene/SceneAimPresentation.js';
import { SceneGameplaySystemAssembler } from '../../../src/core/scene/SceneGameplaySystemAssembler.js';
import { SceneGameplaySnapshotRuntime } from '../../../src/core/scene/SceneGameplaySnapshotRuntime.js';
import { SceneDeathDropRuntime } from '../../../src/core/scene/SceneDeathDropRuntime.js';
import { SceneDiagnostics } from '../../../src/core/scene/SceneDiagnostics.js';
import { applySceneRuntimeConfig, toggleSceneDebugPanel } from '../../../src/core/scene/RuntimeDebugWiring.js';
import { SceneBattleFlowRegistry } from '../../../src/core/scene/SceneBattleFlowRegistry.js';
import { GameSceneContext } from '../../../src/core/scene/GameSceneContext.js';
import { SceneEntityStore } from '../../../src/core/scene/SceneEntityStore.js';
import { ScenePlayerLifecycle } from '../../../src/core/scene/ScenePlayerLifecycle.js';
import { SceneInputBindings } from '../../../src/core/scene/SceneInputBindings.js';
import { SceneHintPresenter } from '../../../src/core/scene/SceneHintPresenter.js';
import { SceneLifecycleCoordinator } from '../../../src/core/scene/SceneLifecycleCoordinator.js';
import { SceneInventoryFlow } from '../../../src/core/scene/SceneInventoryFlow.js';
import { SceneHudUpdater } from '../../../src/core/scene/SceneHudUpdater.js';
import { SceneTriggerBindingSystem } from '../../../src/core/scene/SceneTriggerBindingSystem.js';
import { createEntitySpatialTarget } from '../../../src/core/scene/SceneSpatialGeometry.js';
import { SceneInputFlow } from '../../../src/core/input/SceneInputFlow.js';
import { ParticleSystem } from '../../../src/rendering/ParticleSystem.js';
import { EffectZoneRenderer } from '../../../src/rendering/EffectZoneRenderer.js';
import { TaskMarkerBeacon } from '../../../src/rendering/TaskMarkerBeacon.js';
import { EntityLifecycleSystem } from '../../../src/systems/EntityLifecycleSystem.js';
import { ItemRuntimeFactory } from '../../../src/systems/items/ItemRuntimeFactory.js';
import { UISystem } from '../../../src/ui/UISystem.js';
import { PortraitsConfig } from '../data/PortraitsConfig.js';
import { SelectedCharacterStore } from '../data/SelectedCharacterStore.js';
import { DemoPlayerFactory } from '../entities/DemoPlayerFactory.js';
import { getNpcRenderStyle } from '../../../src/rendering/NpcRenderStyles.js';
import { EntityRenderer2D } from '../../../src/rendering/EntityRenderer2D.js';

const ZONE_STAT_NAMES = Object.freeze({ hp: '生命', mp: '怒气', attack: '攻击', defense: '护甲', speed: '速度' });

export const CAMPAIGN_ID = 'sanguo-zhangjiao-s01-s14';
export const SAVE_SCHEMA_VERSION = 5;
const CANONICAL_SCENE_ID = /^S(?:0[1-9]|1[0-4])(?:-C\d{2})?$/;
const LEGACY_SCENE_ID = /^(?:s\d+-\d+|scene_Prologue)$/;

function findLegacySavePath(value, path = '') {
  if (value === 'mage' || (typeof value === 'string' && LEGACY_SCENE_ID.test(value))) return path;
  if (!value || typeof value !== 'object') return null;
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (key === 'act' || key === 'currentAct' || /^act\d/i.test(key)) return childPath;
    const legacyPath = findLegacySavePath(child, childPath);
    if (legacyPath) return legacyPath;
  }
  return null;
}
const ZONE_STAT_SHORT = Object.freeze({ hp: 'HP', mp: 'MP', attack: 'ATK', defense: 'DEF', speed: 'SPD' });

export class BaseGameSceneSetup extends Scene {
  constructor(sceneData = {}) {
    super(sceneData.name || 'DataDrivenPrologueScene');
    this.isPaused = false;
    this.simulationClock = new PausableClock();
    // 独立于系统菜单暂停；技能轮盘仍需在暂停期间持续轮询 X 松开沿。
    this.isSkillWheelWorldPaused = false;
    this.sceneManager = null;
    
    // ECS 核心：SceneEntityStore 是所有场景集合的唯一所有者，平铺字段仅作稳定投影。
    this.itemRuntimeFactory = new ItemRuntimeFactory({
      getDefinitionRepository: () => this.gameLoader?.definitionRepository || null
    });
    this.entityFactory = new EntityFactory({ itemRuntimeFactory: this.itemRuntimeFactory });
    // 骨骼资产判定：工厂按 Manifest mode==='skeleton' 决定是否挂 SkeletonComponent（懒访问）
    this.entityFactory.setManifestReader(id => this.assetManager?.getManifestEntry?.(id) || null);
    this.entityFactory.setAnimationDeps({ getAssetManager: () => this.assetManager || null });
    this._playerFactory = new DemoPlayerFactory();
    this.entityStore = new SceneEntityStore();
    this.entities = this.entityStore.all;
    this.enemyEntities = this.entityStore.enemies;
    this.pickupItems = this.entityStore.pickups;
    this.equipmentItems = this.entityStore.equipmentItems;
    this.context = new GameSceneContext({ entities: this.entityStore });
    this._gameplaySnapshots = new SceneGameplaySnapshotRuntime({
      context: this.context,
      getPlayer: () => this.context.player.entity,
      getEntities: () => this.context.entities.all
    });
    this._deathDrops = new SceneDeathDropRuntime({
      itemRuntimeFactory: this.itemRuntimeFactory,
      entityStore: this.entityStore,
      getPresentation: entry => this.getDeathDropPresentation?.(entry) || {}
    });
    Object.assign(this.context.services, {
      gameplaySnapshots: this._gameplaySnapshots,
      deathDrops: this._deathDrops
    });
    this.resourceScope = null;
    this.playerLifecycle = null;
    this._lifecycleCoordinator = null;
    this._inputBindings = null;
    this._inputFlow = null;
    this._sceneTriggerBindings = null;
    this._inventoryFlow = null;
    this._hudUpdater = null;
    this._hintPresenter = null;
    
    // canonical 场景只保存 presentationProfile ID；只有内联对象才可覆盖正式配置。
    // 把字符串 ID 直接传给规范化器会退回默认值并丢失当前表现配置。
    const inlinePresentationProfile = sceneData.presentationProfile;
    this.presentationProfile = normalizePresentationProfile(
      inlinePresentationProfile && typeof inlinePresentationProfile === 'object' && !Array.isArray(inlinePresentationProfile)
        ? inlinePresentationProfile
        : presentationProfileData
    );
    this.logicalWidth = this.presentationProfile.logicalResolution.width;
    this.logicalHeight = this.presentationProfile.logicalResolution.height;
    
    // 调试模式只投影 RuntimeConfig 的规范化结果，不再作为独立事实源。
    this.debugMode = false;

    // 场景级光照配置（阴影用）：{directionX, directionY, elevation, strength, pointLights}。
    // null = 用 SceneRenderPipeline 内置默认（光从左上、中高仰角）；营火点燃时自动并入点光源。
    this.lighting = null;

    // Terrain 实例由唯一世界流式会话使用 canonical chunk 数据创建。
    this.terrain = null;
    this.editorSceneId = sceneData.editorSceneId || 'S01';
    this._terrainBinding = new SceneTerrainBinding({
      scene: this,
      EffectZoneRenderer,
      SceneTerrainCollision
    });
    this.context.world.terrainBinding = this._terrainBinding;

    // 调试面板、性能采样和 Canvas 观测由框架诊断服务统一管理。
    this._diagnostics = new SceneDiagnostics(this);
    this._battleFlowRegistry = new SceneBattleFlowRegistry();
    Object.assign(this.context.services, {
      diagnostics: this._diagnostics,
      battleFlows: this._battleFlowRegistry
    });
    
    // 核心系统
    this.inputManager = null;
    this.camera = null;
    this.combatSystem = null;
    this.movementSystem = null;
    this.equipmentSystem = null;
    this.aiSystem = null;
    this.isometricRenderer = null;  // 统一渲染器
    this.entityRenderer2D = null;
    this.combatEffects = null;
    this.skillEffects = null;
    this.weaponRenderer = null;
    this.enemyWeaponRenderer = null;
    this.flightSystem = null;
    this.jumpSystem = null;
    this.collisionSystem = null;
    this.pickupSystem = null;
    this.meditationSystem = null;
    this.zoneEffectSystem = null;
    
    // 扇形攻击系统（由 MeleeAttackSystem 管理）
    this.meleeAttackSystem = null;
    
    // 实体生命周期系统
    this.entityLifecycleSystem = new EntityLifecycleSystem();
    
    this.uiClickHandler = new UIClickHandler();
    // 「关闭游戏界面」（系统菜单勾选，2026-12-07）：场景创建即从持久化偏好恢复
    // （换场景/读档后勾选状态不丢；画布渲染与 UI 点击门控同读这一开关）
    if (typeof localStorage !== 'undefined') {
      this.setUiChromeHidden(localStorage.getItem('yijian.uiChromeHidden') === '1');
    }
    
    // UI 系统（面板生命周期管理）
    this.uiSystem = new UISystem();
    
    // 序章系统
    this.tutorialSystem = new TutorialSystem();
    this.dialogueSystem = new DialogueSystem();
    // 选项编排失败（dialogueChoice Trigger 动作失败）不再静默：屏幕提示失败码便于定位
    this.dialogueSystem.onChoiceDispatchFailed = failure => {
      this._showScreenTip?.(`剧情选项执行失败：${failure?.code || 'unknown'}`, { title: '选项执行失败' });
    };
    this.questSystem = new QuestTransactionService({
      // 任务归属固定为稳定主角引用（context.player.entity）：附身剧情切换
      // scene.playerEntity 后，任务事件/HUD 仍归属主角 actor，避免 task.s02.*
      // 的事件消费错挂到附身实体（张角）身上。
      getDefaultActorId: () => this._questActorId(),
      // 存量档归属归一：早前版本触发器命令 actorRef 兜底 ctx.player.id（附身期=张角），
      // 觉醒对话结束（附身期）auto-accept 的 task.s02.rescue 被挂到张角 id——投影/事件
      // 消费（主角口径）全部失配，任务框消失且目标不推进。读档时统一改回主角引用，
      // 错失的事件由 reconcileTaskFacts 补喂合成事件兜底。
      taskActorNormalize: () => this._questActorId(),
      // 旧档节点迁移：S02 开场裁决选择移除（2026-11-30）——旧 choice 选项节点
      // （zhangjiaoChoice.save / zhangjiaoChoice.ignore）收敛为单目标 zhangjiaoVerdict；
      // 旧档任一选项已 succeeded 即继承为新目标 succeeded，读档后剧情链无缝续走。
      taskNodeMigrations: {
        'task.s02.verdict': {
          mergedNodes: {
            zhangjiaoVerdict: ['zhangjiaoChoice.save', 'zhangjiaoChoice.ignore']
          }
        }
      }
    });
    
    // UI 面板
    this.backpackPanel = null;
    // 兼容旧场景/系统对三个面板字段的访问；它们都指向唯一组合背包。
    this.inventoryPanel = null;
    this.playerInfoPanel = null;
    this.equipmentPanel = null;
    this.bottomControlBar = null;
    this.playerStatusHUD = null;
    this.dialogueBox = null;
    
    // UI 装配策略（按平台分桌面/移动两套），收敛平台差异
    this.uiStrategy = createUIStrategy();
    // 兼容字段：是否移动端布局（部分旧逻辑仍引用）
    this.isMobileLayout = this.uiStrategy.platform === 'mobile';
    
    // 飘动文字管理器
    this.floatingTextManager = new FloatingTextManager();
    
    // 粒子系统
    this.particleSystem = new ParticleSystem(500);
    
    // 特效区域只由世界加载结果中的已投影 effectZones 装配。
    this.effectZoneRenderer = null;

    // 任务点引导闪光（世界粒子信标；标记点由 SceneHudUpdater 每帧喂送）
    this.taskMarkerBeacon = new TaskMarkerBeacon(this.particleSystem);
    
    // 等距渲染器
    this.isometricRenderer = null;
    
    // 等距地图数据
    this.mapData = null;
    this.mapWidth = 30;  // 地图宽度（格子数）
    this.mapHeight = 30; // 地图高度（格子数）
    
    // 玩家实体
    this.playerEntity = null;

    // 教程状态
    this.tutorialPhase = 'init';
    
    // 对话控制标志
    this.lastSpacePressed = false;
    
    // 技能瞄准预览（手机拖拽技能时显示落点虚线框）
    this.skillAimPreview = null; // { skill, targetX, targetY, startX, startY, inRange, color } 或 null
    // 平滑过渡用的显示位置（lerp）
    this._aimDisplayX = 0;
    this._aimDisplayY = 0;
    // 瞄准参数缓存（每帧刷新用）
    this._aimDirX = 0;
    this._aimDirY = 0;
    this._aimDistRatio = 0;

    // PC 瞄准模式由框架的 SceneAimController 管理（懒创建于 _ensureAimController）
    this._aimController = null;
    
    // 世界与 HUD 渲染顺序交由核心渲染管线协调
    this._renderPipeline = null;

    // 每帧更新顺序交由核心帧管线协调
    this._framePipeline = null;
    // 生命周期、阶段钩子与 disposer 由通用运行时管理；旧系统链仍由帧管线保持原顺序。
    this.sceneRuntime = null;
    this._itemGainedFlow = null;
    this._aimPresentation = null;

    // 场景 UI 布局协调器按需创建，集中处理配置加载、缩放与 Canvas/DOM 层级联动
    this._panelLayout = null;

    // 场景战斗动作服务按需创建，只承接攻击、轻功、投掷、格挡和药水动作。
    this._combatActions = null;
    // 输入与交互职责由独立服务拥有；Base 仅保留兼容转发入口。
    this._dialogueFlow = null;
    this._worldInteraction = null;
    this._skillActions = null;
    this._worldPresentation = null;

    // 通用玩法系统由框架装配器集中创建、接线和释放。
    // 灵魂状态 body class 属表现层关注点，由本 setup（presentation）承接。
    this._gameplaySystemAssembler = new SceneGameplaySystemAssembler(this, {
      onSoulStateVisual: active => {
        if (typeof document !== 'undefined') {
          document.body.classList.toggle('soul-state', active === true);
        }
      }
    });

    // 场景过渡：状态机与绘制由框架的 SceneTransitionFlow 承担
    this._transition = new SceneTransitionFlow({
      fadeDuration: 2.0,
      textDuration: 3.0,
      onSwitch: () => this.switchToNextScene()
    });

    // 宿主页面注入系统菜单；检查点持久化只借用 SaveGameService。
    this._systemMenuCallback = null;
    this._saveGameService = null;
  }

  configureSceneBattleFlows(sceneDataList, battleDefinitions = null) {
    return this._battleFlowRegistry.registerMany(sceneDataList, battleDefinitions);
  }

  getBattleFlowByScene(sceneId = this.currentSceneId) {
    return this._battleFlowRegistry.getBySceneId(sceneId);
  }

  getBattleFlowById(battleId) {
    return this._battleFlowRegistry.getByBattleId(battleId);
  }

  getBattleFlows() {
    return this._battleFlowRegistry.list();
  }

  setSceneManager(sceneManager) {
    this.sceneManager = sceneManager;
  }

  setSystemMenuCallback(callback) {
    this._systemMenuCallback = typeof callback === 'function' ? callback : null;
  }

  openSystemMenu() {
    if (this._systemMenuCallback) return this._systemMenuCallback(this);
    return globalThis.__openSystemMenu?.(this);
  }

  /**
   * 「关闭游戏界面」开关（系统菜单勾选 / 场景启动恢复，2026-12-07）：
   * 隐藏默认显示的所有画布 UI（渲染管线按层名门控 + 触屏 DOM 按钮按 body 类隐藏），
   * 游戏功能（移动/战斗/快捷键/剧情）不受影响；Esc 重新打开系统菜单取消勾选。
   * @param {boolean} hidden - true=隐藏界面（截图模式）
   */
  setUiChromeHidden(hidden) {
    this.uiChromeHidden = hidden === true;
    if (this.uiClickHandler) this.uiClickHandler.uiChromeHidden = this.uiChromeHidden;
  }

  /**
   * 亲卫队入口统一门控（亲卫队按钮 / R 热键 / 手柄 LS / 安卓 hb-army 共用）：
   * 面板始终可打开——无随行士兵时展示空态名册，不再按据点/存活军队拦截。
   */
  canOpenArmyCommand() {
    return true;
  }

  /** 亲卫队按钮：开关亲卫队团队框（五档命令 + 军衔/人数 + 成员方格列表）。 */
  toggleArmyCommandHud() {
    const flow = this.companionSquadFlow;
    if (!flow?.hud) return false;
    return flow.toggleHud() === true;
  }

  /** 大地图（M 键 / 小地图右上角「M」按钮）：可见时关闭，否则在非对话/非硬锁时打开。 */
  toggleWorldMap() {
    const panel = this.worldMapPanel;
    if (!panel) return false;
    if (panel.visible) return panel.close();
    if (this.dialogueSystem?.isDialogueActive?.() || this.isPlayerActionLocked?.()) return false;
    return panel.open();
  }

  // ─── 路牌驿站（2026-12-07 巫师3式传送）─────────────────────────
  // 传送点插旗帜（马车车站观感）；走进路牌范围=发现（写 storyState.travel.discovered
  // 入档）；E 在路牌上：有其他已发现路牌 → 打开传送菜单选目的地直达，否则回落原剧情链
  // （首次随军直达不受影响）——没真实到达过的地方不能传送。

  /** 路牌驿站菜单（懒创建单例；模态输入由生命周期协调器 handleModalInput 转发）。 */
  _ensureTravelMenuPanel() {
    if (this.travelMenuPanel) return this.travelMenuPanel;
    this.travelMenuPanel = new TravelMenuPanel({
      getCanvasSize: () => ({ width: this.logicalWidth, height: this.logicalHeight })
    });
    this.uiClickHandler?.registerElement?.(this.travelMenuPanel);
    this.resourceScope?.track(() => {
      this.uiClickHandler?.unregisterElement?.(this.travelMenuPanel);
      this.travelMenuPanel = null;
    });
    return this.travelMenuPanel;
  }

  /** 进入路牌范围即发现：storyState.travel.discovered 入档（幂等；重复发现不再提示）。 */
  _handleTravelDiscover({ checkpoint, name, sceneId, toSceneId, anchor } = {}) {
    const blackboard = this.gameLoader?.blackboard;
    const checkpointId = String(checkpoint || '');
    if (!blackboard || !checkpointId) return;
    const story = blackboard.get('storyState') || {};
    const travel = story.travel || {};
    if (travel.discovered?.[checkpointId]) return;
    blackboard.set('storyState', {
      ...story,
      travel: {
        ...travel,
        discovered: {
          ...(travel.discovered || {}),
          [checkpointId]: {
            name: String(name || '未知地标'),
            sceneId: sceneId || null,
            toSceneId: toSceneId || null,
            anchor: anchor ? { x: anchor.x, y: anchor.y } : null,
            discoveredAt: Number(story.day) || null
          }
        }
      }
    });
    this._showScreenTip?.(
      `已发现路牌驿站「${name || '未知地标'}」。此后在路牌处可传送前往其他已发现的地标。`,
      { title: '路牌驿站' }
    );
  }

  /**
   * E 在路牌上：存在其他已发现路牌 → 打开传送菜单（返回 true 消费本次交互）；
   * 没有可去的目的地 → 返回 false 回落原剧情链（S02 首次「随军南下广宗」直达不受影响）。
   */
  _handleTravelMenuOpen({ checkpoint } = {}) {
    const story = this.gameLoader?.blackboard?.get?.('storyState') || {};
    const discovered = story.travel?.discovered || {};
    const destinations = Object.entries(discovered)
      .filter(([id]) => id !== String(checkpoint || ''))
      .map(([id, entry]) => ({
        checkpoint: id,
        name: String(entry?.name || '未知地标'),
        sceneId: String(entry?.sceneId || ''),
        anchor: entry?.anchor || null
      }));
    if (destinations.length === 0) return false;
    const opened = this._ensureTravelMenuPanel().open({
      currentCheckpoint: checkpoint,
      destinations,
      onTravel: destination => this._travelToCheckpoint(destination)
    });
    if (opened) this._hintPresenter?.hideHint?.();
    return opened;
  }

  /** 传送前往目的路牌：落点=目的路牌旗帜旁（x/y 为场景局部坐标——spawnRef 命中时
   *  ChunkNavigator 会忽略 x/y，故此处只传坐标不传出生点）；world.teleport 权威链 + fadeBlack。 */
  async _travelToCheckpoint(destination = {}) {
    this.travelMenuPanel?.close();
    const anchor = destination.anchor || {};
    const anchorX = Number(anchor.x);
    const anchorY = Number(anchor.y);
    const result = await this.teleportToChunk({
      scene: destination.sceneId,
      x: Number.isFinite(anchorX) ? anchorX : null,
      y: Number.isFinite(anchorY) ? anchorY + 34 : null,
      transition: 'fadeBlack'
    });
    if (result === false || result?.cancelled || result?.ok === false) {
      this._showScreenTip?.(`前往${destination.name || '目的地'}失败。`, { title: '传送失败' });
      return;
    }
    this._showScreenTip?.(`已抵达${destination.name || '目的地'}的路牌驿站。`, { title: '路牌驿站' });
  }

  setSaveGameService(service) {
    this._saveGameService = service || null;
  }

  /** DebugPanel「删除所有存档」：清空全部手动位与自动位（IndexedDB 权威存储），文件镜像保留为备份。 */
  async deleteAllSaves() {
    const service = this._saveGameService;
    if (!service?.clearAsync || !service?.clearAutoAsync) {
      return { ok: false, code: 'saveGameServiceUnavailable' };
    }
    let manualCleared = 0;
    let manualFailed = 0;
    for (let index = 1; index <= service.slotCount; index += 1) {
      try {
        if (await service.clearAsync(index)) manualCleared += 1;
        else manualFailed += 1;
      } catch (error) {
        console.warn(`[BaseGameScene] 删除手动存档 slot-${index} 失败`, error);
        manualFailed += 1;
      }
    }
    let autoCleared = false;
    try {
      autoCleared = await service.clearAutoAsync();
    } catch (error) {
      console.warn('[BaseGameScene] 删除自动存档失败', error);
    }
    Logger.log('[BaseGameScene] 已清空存档', { manualCleared, manualFailed, autoCleared });
    return { ok: manualFailed === 0 && autoCleared, manualCleared, manualFailed, autoCleared };
  }

  /** 隐藏加载屏后由 initGame 调用：sceneEnter 触发器（任务启动/初始生成/intro 编排）在可见画面上运行。 */
  fireSceneEnterTriggers() {
    return this.sanguoGameLoaderCoordinator?.fireSceneEnterTriggers?.()
      || Promise.resolve({ ok: false, code: 'coordinatorUnavailable' });
  }

  /** 任务事件/事实对账统一用稳定主角引用作为 actorId：附身切换 scene.playerEntity 后任务归属不变。 */
  _questActorId() {
    return this.context?.player?.entity?.id || this.playerEntity?.id || null;
  }

  /**
   * 任务图事实对账：读档后对「StoryState 已成立但任务节点未计数」的 objective 补喂合成事件。
   * 解决旧档中间态死锁：节点修复/顺序变化后，已提交过的幂等事务不会再发事件，
   * 后继 locked 节点永远到不了 active。合成 eventId 固定（reconcile:<definitionId>），
   * 重复喂入被任务实例 eventId 去重，天然幂等；已完成实例不消费。
   */
  async reconcileTaskFacts() {
    const questSystem = this.questSystem;
    const project = this.gameLoader?.project;
    const actorId = this._questActorId();
    // 任务中心制：taskGraph 定义可能来自 quests[] 编译产物（gameLoader.questTaskDefinitions）
    const taskGraphs = [
      ...(Array.isArray(project?.taskGraphs) ? project.taskGraphs : []),
      ...(this.gameLoader?.questTaskDefinitions || [])
    ];
    if (!questSystem?.consumeTaskEvent || taskGraphs.length === 0) return;
    // 从任务图收集被监听的状态事务，再到 commands 定义推导其事实字段（第一条 story 写入路径）
    const factPaths = new Map();
    if (project?.commands) {
      for (const graph of taskGraphs) {
        for (const node of graph.nodes || []) {
          const matcher = node?.eventMatcher;
          const definitionId = matcher?.type === 'state.transaction' ? matcher.payload?.definitionId : null;
          if (!definitionId || factPaths.has(definitionId)) continue;
          const command = project.commands?.find(entry => entry.id === definitionId);
          const writePath = command?.transaction?.writes?.find(write => write.target === 'story')?.path || null;
          if (writePath) factPaths.set(definitionId, writePath);
        }
      }
    }
    const story = this.gameLoader?.blackboard?.get?.('storyState') || {};
    const readFact = path => String(path || '').split('.').filter(Boolean)
      .reduce((value, key) => (value == null ? value : value[key]), story);
    for (const [definitionId, factPath] of factPaths) {
      if (readFact(factPath) !== true) continue;
      try {
        await questSystem.consumeTaskEvent({
          eventId: `reconcile:${definitionId}`,
          type: 'state.transaction',
          payload: { definitionId }
        }, { actorId });
      } catch (error) {
        console.warn('[BaseGameScene] 任务事实对账失败', { definitionId, error });
      }
    }
    // triggerSucceeded 型目标对账：跨场景/先于目标激活完成的触发器（如出征传送触发器在切场景
    // 动作完成后才发 triggerSucceeded）事件可能落在旧任务图/已锁节点上，这里按触发器执行账本
    // 的最新成功记录补喂合成事件（eventId 固定幂等）。
    const triggerIdSet = new Set();
    for (const graph of taskGraphs) {
      for (const node of graph.nodes || []) {
        const matcher = node?.eventMatcher;
        if (matcher?.type === 'triggerSucceeded' && matcher.payload?.triggerId) {
          triggerIdSet.add(matcher.payload.triggerId);
        }
      }
    }
    const triggerSystem = this.gameLoader?.triggerSystem;
    for (const triggerId of triggerIdSet) {
      const execution = triggerSystem?.getExecution?.(triggerId) || null;
      if (execution?.status !== 'succeeded') continue;
      try {
        await questSystem.consumeTaskEvent({
          eventId: `reconcile:triggerSucceeded:${triggerId}`,
          type: 'triggerSucceeded',
          payload: { triggerId, status: 'succeeded', actionIndex: execution.actionIndex ?? 0, code: null }
        }, { actorId });
      } catch (error) {
        console.warn('[BaseGameScene] 触发器目标对账失败', { triggerId, error });
      }
    }
    // 条件目标（state.condition）没有 eventMatcher，不会被上面的 factPaths 收集；
    // 读档恢复实例后必须显式喂一个探针事件，让任务图在节点激活/条件已成立时补完成。
    try {
      await questSystem.consumeTaskEvent({
        eventId: 'reconcile:condition',
        type: 'state.transaction',
        payload: { definitionId: 'reconcile.condition' }
      }, { actorId });
    } catch (error) {
      console.warn('[BaseGameScene] 条件目标对账失败', error);
    }
  }

  async requestAutoSave(context = {}) {
    try {
      const result = await this._saveGameService?.requestAutoSave?.(context);
      return result || {
        ok: false,
        saved: false,
        code: 'saveGameServiceUnavailable',
        errors: [{ code: 'saveGameServiceUnavailable', path: 'game', message: '存档服务不可用' }]
      };
    } catch (error) {
      // checkpoint 是否阻断流程由调用方的 checkpointMode 决定，场景层不能吞掉失败。
      console.warn('[BaseGameScene] 自动存档失败:', error);
      return {
        ok: false,
        saved: false,
        code: error?.code || 'autoSaveFailed',
        errors: [{
          code: error?.code || 'autoSaveFailed',
          path: 'game',
          message: error?.message || String(error)
        }]
      };
    }
  }

  requestCheckpointLoad(checkpointId) {
    return this._saveGameService?.loadCheckpoint?.(checkpointId)
      || Promise.resolve({ ok: false, code: 'saveGameServiceUnavailable' });
  }

  /** 采集可序列化的通用游戏状态，供 SnapshotManager 原子存档。 */
  captureSaveState({ includeAuthority = true, snapshotMeta = null } = {}) {
    // possession（剧情附身，如 S02 操控张角）期间 scene.playerEntity 会临时切换为被附身实体；
    // 存档玩家段必须始终采集主角本体（context.player.entity 为 ScenePlayerLifecycle 持有的稳定引用）。
    const player = this.context?.player?.entity || this.playerEntity;
    const transform = player?.getComponent?.('transform');
    const stats = player?.getComponent?.('stats');
    const inventory = player?.getComponent?.('inventory');
    const equipment = player?.getComponent?.('equipment');
    const name = player?.getComponent?.('name');
    const statsFields = [
      'baseMaxHp', 'baseMaxStamina', 'baseStaminaRegen', 'baseAttack', 'baseDefense', 'baseSpeed',
      'maxHp', 'hp', 'maxStamina', 'stamina', 'staminaRegen', 'attack', 'defense', 'speed', 'level', 'exp',
      // M2 怒气（2026-12-12）：mp/maxMp 为战斗内资源（开战 40/脱战清空/不入档），
      // 不再入档；旧档恢复时在 applySaveState 中删除该两键，读档后战斗外恒 0。
      'mainElement', 'elementAttack', 'elementDefense', 'unitType', 'gold', 'attributeEffects',
      // M4.5 武力合并（2026-12-13）：入档 might（武力）+ mightRatio（力:敏比例，持久配置）；
      // strength/agility 为派生值不入档，旧档恢复时经 applySaveState 合成 might
      'might', 'mightRatio',
      'class', 'skillPoints'
    ];
    const statsData = {};
    for (const key of statsFields) {
      if (stats && stats[key] !== undefined) statsData[key] = stats[key];
    }

    const checkpointMetadata = {
      kind: 'saveGame',
      ...(this._authorityCheckpointProjection || {})
    };

    // 产品存档绝不捕获运行中的 Trigger 技术账本；由 checkpoint 队列等待封账后重试。
    // 跨 Region 回滚草稿（includeAuthority=false）由发起切区的 Trigger 在自身动作内同步捕获，
    // 发起 Trigger 必然处于 running；草稿仅在回滚时经 restoreTriggers:false 消费，
    // 运行态账本不会回流 live TriggerSystem，因此该路径放行。
    if (includeAuthority) {
      const liveRunningTriggers = this.gameLoader?.triggerSystem?.ledger?.all?.()
        ?.filter(record => record?.status === 'running') || [];
      if (liveRunningTriggers.length > 0) {
        const error = new Error('产品存档拒绝捕获仍在执行的 Trigger');
        error.code = 'scenarioExecutionBusy';
        error.triggerIds = liveRunningTriggers.map(record => record.triggerId);
        throw error;
      }
    }
    const contentState = includeAuthority
      ? null
      : this.gameLoader?.serialize?.(player?.id || null, checkpointMetadata) || null;
    const authorityState = includeAuthority
      ? this.sceneRuntime?.authoritySnapshotService?.capture?.(checkpointMetadata) || null
      : undefined;
    const rawSnapshot = {
      campaignId: CAMPAIGN_ID,
      schemaVersion: SAVE_SCHEMA_VERSION,
      currentSceneId: this.currentSceneId || this.editorSceneId || 'S01',
      player: {
        id: player?.id || null,
        name: name ? { name: name.name, visible: name.visible, color: name.color } : null,
        transform: transform ? {
          x: transform.position.x,
          y: transform.position.y,
          elevation: transform.position.elevation || 0,
          rotation: transform.rotation || 0,
          scale: { ...transform.scale },
          floorId: transform.floorId || 'ground'
        } : null,
        stats: statsData,
        inventory: (() => {
          inventory?.setDefinitionResolver?.(id => this.gameLoader?.definitionRepository?.get('items', id)
            || this.gameLoader?.definitionRepository?.get('equipment', id));
          return inventory?.exportRuntimeStates?.() || inventory?.exportItems?.() || [];
        })(),
        // 战略物资账本（粮草/饷银等不占槽位的数值资源；普通对象，旧档无此段自然跳过）
        ledger: inventory?.exportLedger?.() || null,
        equipment: (() => {
          equipment?.setDefinitionResolver?.(id => this.gameLoader?.definitionRepository?.get('items', id)
            || this.gameLoader?.definitionRepository?.get('equipment', id));
          return equipment?.exportRuntimeState?.() || equipment?.exportEquipment?.() || {};
        })()
      },
      // 将领装备（2026-12-07 M2-1 → 2026-12-12 用户裁定「全队共用一个背包，角色只有装备栏」）：
      // 队伍背包只在玩家段导出一次；将领段只导出装备，读档由将领实体创建方回填。
      generals: (this.getLegionGenerals?.() || [])
        .filter(entity => entity && entity !== player)
        .map(entity => {
          const eq = entity.getComponent?.('equipment');
          eq?.setDefinitionResolver?.(id => this.gameLoader?.definitionRepository?.get('items', id)
            || this.gameLoader?.definitionRepository?.get('equipment', id));
          return {
            entityId: entity.id,
            name: entity.name || null,
            equipment: eq?.exportRuntimeState?.() || {}
          };
        }),
      tutorial: this.tutorialSystem?.saveProgress?.() || null,
      dialogue: this.dialogueSystem?.saveState?.() || null,
      authority: authorityState,
      ...(includeAuthority ? {} : { content: contentState }),
      scene: this.captureSceneSaveState({ snapshotMeta })
    };
    // authority 已由 AuthoritySnapshotService 逐项克隆/净化，不能再随整份快照做一次
    // JSON 往返（事件与操作历史可达十几 MB）。其余段保留原有 undefined 剔除与净化。
    const serializableRest = { ...rawSnapshot };
    delete serializableRest.authority;
    const snapshot = {
      ...JSON.parse(JSON.stringify(serializableRest)),
      ...(includeAuthority ? { authority: authorityState } : {})
    };
    const validation = this.validateSaveState(snapshot, {
      requireAuthority: includeAuthority,
      saveCapture: true
    });
    if (!validation.ok) {
      const error = new Error('拒绝生成包含旧剧情或非法 canonical 状态的新存档');
      error.name = 'InvalidSaveStateError';
      error.errors = validation.errors;
      throw error;
    }
    return snapshot;
  }

  validateSaveState(data, { requireAuthority = true, saveCapture = false } = {}) {
    const errors = [];
    const incompatible = (path) => errors.push({
      code: 'incompatibleSave',
      path,
      message: '版本不兼容，请开始新游戏'
    });

    if (!data || typeof data !== 'object') {
      errors.push({ code: 'missingField', path: '', message: '游戏状态为空' });
      return { ok: false, errors };
    }
    if (data.campaignId !== CAMPAIGN_ID) incompatible('campaignId');
    if (data.schemaVersion !== SAVE_SCHEMA_VERSION) incompatible('schemaVersion');
    if (!CANONICAL_SCENE_ID.test(data.currentSceneId || '')) incompatible('currentSceneId');
    // 保存采集时数据刚由运行时导出；旧剧情扫描不必递归全部 operation/event 历史。
    // 读档（saveCapture=false）仍对完整存档执行旧格式检查。
    const legacyPath = saveCapture
      ? [data.player, data.generals, data.tutorial, data.dialogue, data.scene,
        data.authority?.serviceStates?.campaignContent,
        data.authority?.serviceStates?.quests]
        .map(section => section == null ? null : findLegacySavePath(section))
        .find(Boolean)
      : findLegacySavePath(data);
    if (legacyPath) incompatible(legacyPath);

    if (data.scene?.timeState != null) {
      const timeSystem = this.timeSystem;
      if (typeof timeSystem?.validateSerialized !== 'function') {
        errors.push({
          code: 'timeRuntimeUnavailable',
          path: 'scene.timeState',
          message: '昼夜运行时尚未就绪'
        });
      } else {
        const timeCheck = timeSystem.validateSerialized(data.scene.timeState);
        errors.push(...(timeCheck.errors || []).map(error => ({
          ...error,
          path: error.path ? `scene.timeState.${error.path}` : 'scene.timeState'
        })));
      }
    }

    if (requireAuthority && (!data.authority || typeof data.authority !== 'object' || Array.isArray(data.authority))) {
      incompatible('authority');
    } else if (requireAuthority && typeof this.sceneRuntime?.authoritySnapshotService?.validate === 'function') {
      const authorityCheck = this.sceneRuntime.authoritySnapshotService.validate(data.authority, {
        verifyEventPayloads: !saveCapture
      });
      errors.push(...(authorityCheck.errors || []).map(error => ({
        ...error,
        path: `authority.${error.path || ''}`.replace(/\.$/, '')
      })));
    }

    if (requireAuthority && data.content !== undefined) {
      errors.push({
        code: 'duplicateAuthorityState',
        path: 'content',
        message: '产品存档不得在 AuthoritySnapshot 外重复保存 Blackboard/Trigger 状态'
      });
    } else if (!requireAuthority && (!data.content || typeof data.content !== 'object' || Array.isArray(data.content))) {
      errors.push({ code: 'missingField', path: 'content', message: '跨 Region 回滚草稿缺少游戏内容状态' });
    } else if (!requireAuthority && typeof this.gameLoader?.validateSerialized === 'function') {
      const contentCheck = this.gameLoader.validateSerialized(data.content, data.player?.id || null);
      const incompatibleTriggerCodes = new Set([
        'invalidSnapshotSchema',
        'definitionDigestMismatch',
        'definitionRevisionMismatch',
        'invalidFingerprint'
      ]);
      for (const error of contentCheck.errors || []) {
        const path = `content.${error.path || ''}`.replace(/\.$/, '');
        const triggerIncompatible = error.path?.startsWith('triggers.')
          && incompatibleTriggerCodes.has(error.code);
        errors.push(triggerIncompatible ? {
          ...error,
          code: 'incompatibleSave',
          originalCode: error.code,
          path,
          message: '版本不兼容，请开始新游戏'
        } : { ...error, path });
      }
    }

    if (!data.player || typeof data.player !== 'object') {
      errors.push({ code: 'missingField', path: 'player', message: '缺少玩家状态' });
    } else if (data.player.transform && (!Number.isFinite(data.player.transform.x) || !Number.isFinite(data.player.transform.y))) {
      errors.push({ code: 'invalidField', path: 'player.transform', message: '玩家坐标无效' });
    }
    if (data.player && this.gameLoader?.definitionRepository) {
      const inventoryStates = Array.isArray(data.player.inventory) ? data.player.inventory : [];
      const equipmentStates = Object.values(data.player.equipment || {}).filter(Boolean);
      const itemCheck = this.itemRuntimeFactory.validateRuntimeStates(
        [...inventoryStates, ...equipmentStates], 'player.items'
      );
      errors.push(...itemCheck.errors);
    }
    if (Array.isArray(data.scene?.deathDrops)) {
      const dropCheck = this._deathDrops.validate(data.scene.deathDrops);
      errors.push(...(dropCheck.errors || []).map(error => ({ ...error, path: `scene.${error.path}` })));
    }
    return { ok: errors.length === 0, errors };
  }

  /** 读档替换表现前清空瞬态队列；不得触发旧提示的完成回调。 */
  _clearTransientPresentationForRestore() {
    this.context.services.applicationEvents?.resetForRestore?.();
    this._hintPresenter?.clearForRestore?.();
    this._itemGainedFlow?.cancel?.();
    this.itemGainedPopup?.hide?.();
    this.interactionChoiceView?.close?.();
  }

  /** 恢复通用状态；调用前应等待世界与 GameLoader 初始化完成。 */
  restoreSaveState(data, { restoreAuthority = true } = {}) {
    const check = this.validateSaveState(data, { requireAuthority: restoreAuthority });
    if (!check.ok) return check;
    const player = this.playerEntity;
    if (!player) return { ok: false, errors: [{ code: 'missingPlayer', path: 'player', message: '玩家尚未创建' }] };

    let rollbackSnapshot;
    try {
      rollbackSnapshot = this.captureSaveState({ includeAuthority: restoreAuthority, snapshotMeta: { label: 'rollback' } });
    } catch (error) {
      return {
        ok: false,
        errors: error?.errors || [{
          code: 'rollbackCaptureFailed',
          path: '',
          message: error?.message || '恢复前状态采集失败'
        }]
      };
    }

    const apply = snapshot => {
      try {
        this._clearTransientPresentationForRestore();
        const result = this._applyValidatedSaveState(snapshot, { restoreAuthority });
        return result?.ok === false ? result : { ok: true, errors: [] };
      } catch (error) {
        return {
          ok: false,
          errors: error?.errors || [{
            code: 'saveRestoreFailed',
            path: '',
            message: error?.message || String(error)
          }]
        };
      }
    };

    const result = apply(data);
    if (result.ok) return result;

    const rollback = apply(rollbackSnapshot);
    if (!rollback.ok) {
      return {
        ok: false,
        errors: [
          ...(result.errors || []),
          ...(rollback.errors || []).map(error => ({
            ...error,
            code: error.code || 'saveRestoreRollbackFailed',
            path: error.path ? `rollback.${error.path}` : 'rollback'
          }))
        ]
      };
    }
    return result;
  }

  _applyValidatedSaveState(data, { restoreAuthority = true } = {}) {
    const player = this.playerEntity;
    const transform = player.getComponent('transform');
    const stats = player.getComponent('stats');
    const inventory = player.getComponent('inventory');
    const equipment = player.getComponent('equipment');
    const name = player.getComponent('name');
    const savedPlayer = data.player;
    if (name && savedPlayer.name) {
      name.name = savedPlayer.name.name || name.name;
      name.visible = savedPlayer.name.visible !== false;
      name.color = savedPlayer.name.color || name.color;
    }
    if (transform && savedPlayer.transform) {
      transform.setPosition(savedPlayer.transform.x, savedPlayer.transform.y, savedPlayer.transform.elevation || 0);
      transform.rotation = savedPlayer.transform.rotation || 0;
      if (savedPlayer.transform.scale) transform.setScale(savedPlayer.transform.scale.x, savedPlayer.transform.scale.y);
      transform.floorId = savedPlayer.transform.floorId || 'ground';
      this.camera?.setPosition?.(savedPlayer.transform.x, savedPlayer.transform.y);
    }
    if (equipment && savedPlayer.equipment) {
      for (const slot of Object.keys(equipment.slots)) equipment.slots[slot] = null;
      equipment.setDefinitionResolver?.(id => this.gameLoader?.definitionRepository?.get('items', id)
        || this.gameLoader?.definitionRepository?.get('equipment', id));
      equipment.loadEquipment(savedPlayer.equipment);
    }
    if (stats && savedPlayer.stats) {
      // 旧档折算迁移（D1，2026-12-12 六项合并）：旧八键属性按折算表求和并入新六键
      // （力量+武力→力量、耐力→体质、智力+精神→谋略……），随后删除真旧键（幂等：
      // 新档六键直通，重复读档不重复折算）。
      const savedStats = JSON.parse(JSON.stringify(savedPlayer.stats));
      // M4.5 武力合并（2026-12-13）：六键态 str/ag 合成 might（(力+敏)/2，总量守恒，
      // 旧八键态的 str/ag 同样适用——旧 might 键被合成值覆盖）；五键态（新档）might 直通。
      const savedStrength = Number(savedStats.strength);
      const savedAgility = Number(savedStats.agility);
      if (Number.isFinite(savedStrength) && Number.isFinite(savedAgility)) {
        savedStats.might = Math.round((savedStrength + savedAgility) / 2);
      }
      delete savedStats.strength;
      delete savedStats.agility;
      // 旧八键残键折算：endurance→体质（缺失才并入）、spirit→谋略（求和并入）
      const legacyFolded = foldLegacyAttributeValues({
        endurance: savedStats.endurance,
        spirit: savedStats.spirit
      });
      if (!Number.isFinite(Number(savedStats.constitution)) && legacyFolded.constitution > 0) {
        savedStats.constitution = legacyFolded.constitution;
      }
      if (legacyFolded.intelligence > 0) {
        savedStats.intelligence = Math.max(0, Math.floor(Number(savedStats.intelligence) || 0))
          + legacyFolded.intelligence;
      }
      delete savedStats.endurance;
      delete savedStats.spirit;
      // M2 怒气：mp/maxMp 为战斗内资源不入档——旧档残留值删除，读档后战斗外恒 0
      delete savedStats.mp;
      delete savedStats.maxMp;
      const hasSavedClass = Object.prototype.hasOwnProperty.call(savedStats, 'class')
        && savedStats.class != null;
      if (!hasSavedClass) {
        delete stats.class;
        delete player.class;
      }
      Object.assign(stats, savedStats);
      if (hasSavedClass) player.class = savedStats.class;
      // 存档 stats 已包含加点账本的增量（账本增量在存档前已应用进 live 值）——
      // 标记已应用，防 restoreAllocatedAttributes 重放造成属性点双算。
      player._attributePointsApplied = true;
      // 派生实体（主角）：按折算后的六项重算基线（攻/血/甲/体力）并同步背包格子总量
      if (stats.deriveFromAttributes === true) {
        stats.recomputeDerivedBaselines?.();
        player.getComponent?.('inventory')
          ?.setCapacitySlots?.(deriveBackpackSlots(stats.constitution));
      }
    }
    if (inventory && Array.isArray(savedPlayer.inventory)) {
      inventory.setDefinitionResolver?.(id => this.gameLoader?.definitionRepository?.get('items', id)
        || this.gameLoader?.definitionRepository?.get('equipment', id));
      inventory.loadItems(savedPlayer.inventory);
      // 战略物资账本（粮草/饷银等不占槽位的数值资源）；旧档无 ledger 段自然跳过
      if (savedPlayer.ledger && typeof inventory.loadLedger === 'function') {
        inventory.loadLedger(savedPlayer.ledger);
      }
    }
    // 旧档曾允许斧头/剥皮刀占用主手：背包恢复后统一迁入生活槽或退回背包，
    // 并按装备加成差量撤销其主手战斗属性。必须在 inventory.loadItems 之后。
    if (equipment && this.equipmentSystem?.normalizeEquippedLifeTools) {
      // 内部会按装备前后加成差量重算，并处理主手武器伤害属性基线。
      this.equipmentSystem.normalizeEquippedLifeTools(player, { inventory });
    }
    // 将领个人背包恢复（M2-1）：读档时将领实体可能尚未重建（_ensureZhangjiaoEntity
    // 惰性创建）——暂存到场景字段，由将领实体创建方按 entityId 回填（旧档无 generals 段 = null）
    this._savedGeneralsState = Array.isArray(data.generals) ? data.generals : null;

    this.tutorialSystem?.loadProgress?.(data.tutorial);
    const authorityResult = restoreAuthority
      ? this.sceneRuntime?.authoritySnapshotService?.restore?.(data.authority)
      : { ok: true };
    if (!authorityResult || authorityResult.ok === false) {
      return {
        ok: false,
        errors: (authorityResult?.errors || [{ code: 'authorityRestoreUnavailable', path: '', message: 'AuthoritySnapshot 恢复不可用' }]).map(error => ({
          ...error,
          path: `authority.${error.path || ''}`.replace(/\.$/, '')
        }))
      };
    }
    const contentResult = restoreAuthority
      ? { ok: true }
      : this.gameLoader?.deserialize?.(
        data.content,
        player.id,
        { restoreTriggers: false }
      );
    if (contentResult && contentResult.ok === false) {
      return {
        ok: false,
        errors: (contentResult.errors || []).map(error => ({
          ...error,
          path: `content.${error.path || ''}`.replace(/\.$/, '')
        }))
      };
    }
    this.dialogueSystem?.reset?.();
    this.dialogueSystem?.loadState?.(data.dialogue, { player, scene: this });
    this.currentSceneId = data.currentSceneId;
    const sceneResult = this.restoreSceneSaveState(data.scene || {});
    if (sceneResult && sceneResult.ok === false) {
      return {
        ok: false,
        errors: (sceneResult.errors || []).map(error => ({
          ...error,
          path: `scene.${error.path || ''}`.replace(/\.$/, '')
        }))
      };
    }
    const tutorialRestored = this.tutorialSystem?.restorePresentation?.(data.tutorial, {
      scope: { sceneId: this.currentSceneId },
      source: 'saveRestore'
    }) === true;
    if (!tutorialRestored) this._s01s02Coordinator?.projectRestoredProgress?.();
    this._tutorialFlow?.resetMovementOrigin?.(
      player.getComponent?.('transform')?.position || null
    );
    this.bindUIPanelsToPlayer(player, { syncCameraPosition: false, log: false });
    queueMicrotask(() => {
      void this.context.services.applicationEvents?.resumeBacklog?.();
    });
    return { ok: true, errors: [] };
  }

  /** 子场景覆盖以补充剧情/世界状态。 */
  captureSceneSaveState() { return {}; }

  /** 子场景覆盖以恢复剧情/世界状态。 */
  restoreSceneSaveState(_data) {}

  discardPausedInput() {
    this.inputManager?.clear?.();
    this._inputFlow?.releaseFrame?.();
  }

  pause() {
    if (this.isPaused) return false;
    this.simulationClock?.pause?.();
    this.isPaused = true;
    this.discardPausedInput();

    const audioManager = this.audioManager || this.assetManager?.getAudioManager?.() || null;
    this._pausedAudioManager = audioManager;
    this._pausedAudioWasMuted = audioManager?.muted === true;
    this._pausedMusicWasPlaying = !!audioManager?.currentMusic && !audioManager.currentMusic.paused;
    if (audioManager && !this._pausedAudioWasMuted) audioManager.setMuted?.(true);
    return true;
  }

  resume() {
    if (!this.isPaused) return false;

    const audioManager = this._pausedAudioManager || this.audioManager || this.assetManager?.getAudioManager?.() || null;
    if (audioManager && !this._pausedAudioWasMuted) {
      audioManager.setMuted?.(false);
      if (!this._pausedMusicWasPlaying) audioManager.pauseMusic?.();
    }
    this._pausedAudioManager = null;
    this._pausedAudioWasMuted = false;
    this._pausedMusicWasPlaying = false;
    this.simulationClock?.resume?.();
    this.isPaused = false;
    this.discardPausedInput();
    return true;
  }

  /**
   * 场景进入 - 初始化所有基础系统
   */
  enter(data = null) {
    super.enter(data);
    this._sceneResourcesDisposed = false;

    // Runtime 是 container、ResourceScope、输入 disposer 与自建 SnapshotManager 的唯一 owner。
    this._initializeSceneRuntime();
    this.resourceScope = this.sceneRuntime.resourceScope;
    this._lifecycleCoordinator = new SceneLifecycleCoordinator({
      context: this.context,
      onError: (phase, name, error) => console.warn(`BaseGameScene lifecycle ${phase} [${name}]`, error)
    });
    this.context.lifecycle.coordinator = this._lifecycleCoordinator;
    this._lifecycleCoordinator.track(
      'scene-resources',
      this,
      () => this._disposeSceneResources(),
      100
    );
    this._hintPresenter = new SceneHintPresenter({
      resourceScope: this.resourceScope,
      InputHints,
      window: typeof window !== 'undefined' ? window : undefined,
      document: typeof document !== 'undefined' ? document : undefined
    });
    const hintPresenter = this._hintPresenter;
    this.resourceScope.track(() => hintPresenter.dispose());
    this.context.presentation.hints = hintPresenter;
    this.context.lifecycle.scope = this.resourceScope;
    this.context.lifecycle.state = 'entering';

    // 获取 canvas
    const canvas = document.getElementById('gameCanvas');
    if (!canvas) {
      console.error('BaseGameScene: Canvas not found');
      return;
    }

    const ctx = canvas.getContext('2d');
    this.context.setCanvasRuntime(canvas, ctx);

    // 逻辑视口与物理 backing 分离：宿主有 display scaler 时由它拥有逻辑尺寸（window 模式跟随窗口），
    // 场景不得把高清 backing 或窗口视口重置回参考分辨率。
    const logical = this.presentationProfile.logicalResolution;
    const displayManaged = Number(canvas.logicalWidth) > 0 && Number(canvas.logicalHeight) > 0;
    if (!displayManaged) {
      if (canvas.width !== logical.width) canvas.width = logical.width;
      if (canvas.height !== logical.height) canvas.height = logical.height;
      canvas.logicalWidth = logical.width;
      canvas.logicalHeight = logical.height;
    }
    this.logicalWidth = Number(canvas.logicalWidth) || logical.width;
    this.logicalHeight = Number(canvas.logicalHeight) || logical.height;
    this.context.runtime.width = this.logicalWidth;
    this.context.runtime.height = this.logicalHeight;

    const worldProfile = this.presentationProfile.world;
    // 初始化统一渲染器（包含 Camera）
    this.isometricRenderer = new IsometricRenderer(ctx, {
      tileWidth: worldProfile.tileWidth,
      tileHeight: worldProfile.tileHeight,
      width: this.logicalWidth,
      height: this.logicalHeight,
      assetManager: this.assetManager || null,
      debug: false,
      showGrid: false,  // 关闭网格线
      gridSize: this.mapWidth
    });
    this.context.presentation.renderer = this.isometricRenderer;

    // 从渲染器获取相机，并应用项目统一跟随规格。
    this.camera = this.isometricRenderer.getCamera();
    this.camera.followSpeed = Number(this.presentationProfile.camera.followSpeed);
    this.camera.deadzone = { ...this.presentationProfile.camera.deadzone };
    this.context.camera.instance = this.camera;
    this.context.camera.renderer = this.isometricRenderer;

    // 生成等距地图
    this.generateIsometricMap();

    // Terrain 由 DataDrivenPrologueScene 的世界流式会话创建并在投影提交时写入 Context。
    this.context.world.terrainBinding = this._terrainBinding;
    this.context.world.terrain = this.terrain;

    // 初始化输入管理器
    this.inputManager = new InputManager(canvas);
    this.context.input.manager = this.inputManager;
    this.context.input.gamepad = this.inputManager.gamepad || null;
    // 操作提示按当前输入方案（键鼠 / 触屏 / 手柄）取文案，手柄接上会自动切换
    InputHints.setInputManager(this.inputManager);
    // 输入管理器转交 Runtime owned registration；Context/Scene 仅保留 borrowed projection。
    this.sceneRuntime.setInput({
      inputManager: this.inputManager,
      camera: this.camera,
      ownInputManager: true
    });
    this.context.runtime.sceneRuntime = this.sceneRuntime;

    // Assembler 只产出登记计划，由 Runtime 接管 owner、更新与释放。
    const gameplayPlan = this._gameplaySystemAssembler.initialize({
      zoneCallbacks: this._createZoneEffectCallbacks()
    });
    this.sceneRuntime.applyRegistrationPlan(gameplayPlan);

    // 初始化 UI 面板
    this.initializeUIPanels();
    const panelLayout = this._ensurePanelLayout();
    Object.assign(this.context.ui, {
      layout: panelLayout,
      backpack: this.backpackPanel,
      companionList: this.companionListPanel,
      bottomControlBar: this.bottomControlBar,
      playerStatusHUD: this.playerStatusHUD,
      dialogueBox: this.dialogueBox
    });

    // 创建或继承玩家实体；系统/UI/相机和 EntityLifecycleSystem 接线统一由协调器负责。
    this.playerLifecycle = new ScenePlayerLifecycle({
      scene: this,
      context: this.context,
      playerFactory: this._playerFactory,
      panelLayout,
      lifecycleSystem: this.entityLifecycleSystem,
      minimumInventorySlots: 24
    });
    this.context.lifecycle.player = this.playerLifecycle;
    this.playerEntity = this.playerLifecycle.createOrInherit(data || {}, {
      onInherited: (player) => Logger.log('BaseGameScene: 继承玩家实体', player),
      onCreated: () => Logger.log('BaseGameScene: 创建新玩家实体')
    });
    this.seedItemLifecycleProjection();

    const worldItemEvents = new SceneWorldItemEventPresenter({
      particleSystem: this.particleSystem,
      // 掉落提示显示物品名而非内部 ID：definitionId → 内容库物品 name
      resolveItemName: definitionId => {
        if (!definitionId) return null;
        const items = this.gameLoader?.project?.library?.items || [];
        const found = items.find(item => item?.id === definitionId);
        return found?.name || null;
      },
      resolveTarget: payload => {
        const ids = new Set([payload.placementId, payload.entityId, payload.groundId].filter(Boolean));
        return [...this.pickupItems, ...this.equipmentItems, ...this.entities]
          .find(value => ids.has(value?.placementId) || ids.has(value?.entityId) || ids.has(value?.id)) || null;
      },
      notify: ({ message }) => {
        if (this.notificationSystem?.addSuccess) this.notificationSystem.addSuccess(message);
        else this._showScreenTip?.(message, { title: '发现物品', owner: 'world-item-event' });
      }
    });
    this.context.presentation.worldItemEvents = worldItemEvents;
    this.context.services.worldItemEvents = worldItemEvents;
    this.sceneRuntime.registerSystem('presentation.worldItemEvents', worldItemEvents, {
      order: 705,
      updateHook: 'update',
      disposeHook: 'dispose'
    });
    const applicationEventBridge = new SceneApplicationEventBridge({
      notificationBus: this.sceneRuntime.notificationBus,
      diagnostics: this._diagnostics,
      eventJournal: this.sceneRuntime.eventJournal,
      consumerId: 'sanguo-scene-content',
      presenter: worldItemEvents,
      onContentEvent: async event => {
        const contentResult = await this.onApplicationEvent?.(event);
        // 任务事件消费不受内容触发器失败影响：内容侧触发器被拒/抛错时若跳过 consumeTaskEvent，
        // 已落账事实永远喂不到任务图（目标永久卡 active，且幂等事务不会重发）。
        const taskResult = await this.questSystem.consumeTaskEvent(event, {
          actorId: this._questActorId()
        });
        if (contentResult?.ok === false) return contentResult;
        if (taskResult?.ok === false) return taskResult;
        return { ok: true, content: contentResult || null, task: taskResult || null };
      },
      onAuxiliaryEvent: event => {
        if (event.type === 'item.gained') {
          const payload = event.payload || {};
          const definitionId = payload.definitionId || payload.itemId || payload.item?.id;
          const definition = definitionId
            ? this.gameLoader?.getRegistry?.('items')?.get?.(definitionId) || {}
            : {};
          const quantity = Math.max(0, Math.floor(Number(payload.quantity) || 0));
          if (definitionId && quantity > 0) {
            this.onItemGained({
              ...definition,
              ...(payload.item || {}),
              id: payload.itemId || payload.item?.id || definition.id || definitionId,
              definitionId,
              quantity,
              operationId: event.operationId || null,
              gainedCommitted: true
            }, this.playerEntity);
          }
        }
        const signal = event.payload?.tutorialSignal
          || (event.type === 'item.picked' ? 'itemPicked' : null);
        if (signal) this._tutorialFlow?.notify?.(signal, {
          ...event.payload,
          eventId: event.eventId,
          operationId: event.operationId,
          ok: true,
          committed: true
        });
        // 事件成功触发时，在目标物周围显示星星闪光引导视线；仅事件有位置/实体信息时生效。
        this.flashEventTarget?.(event);
      }
    });
    applicationEventBridge.bind();
    this.sceneRuntime.onUpdate(deltaTime => applicationEventBridge.update(deltaTime));
    this.context.services.applicationEvents = applicationEventBridge;
    this.resourceScope.track(() => applicationEventBridge.dispose());

    this._sceneTriggerBindings?.dispose();
    this._sceneTriggerBindings = new SceneTriggerBindingSystem({
      getPlayer: () => this.playerEntity,
      getConditionRoot: key => this.gameLoader?.blackboard?.get?.(key),
      // 对话激活时交互绑定不得消费输入：否则对话选项弹窗的指针点击
      // 会在 UI 点击路由之前被吞掉（选项点击无反应的根因）
      canInteract: () => this.dialogueSystem?.isDialogueActive?.() !== true,
      // 战斗中传送点不显示、不触发（战斗结束后恢复）
      isCombatActive: () => this.combatSystem?.isInCombat?.() === true,
      isTutorialCompleted: tutorialId => this._tutorialFlow?.isCompleted?.(tutorialId)
        ?? this.tutorialSystem?.isTutorialCompleted?.(tutorialId)
        ?? false,
      resolveDynamicTarget: (targetId, binding) => {
        const entity = this.entityStore?.getById?.(targetId);
        if (!entity) return null;
        const sceneId = entity.vehicleSceneId || entity.sceneId || this.currentSceneId || '';
        if (binding?.sceneId && sceneId && binding.sceneId !== sceneId) return null;
        return createEntitySpatialTarget(entity, { sceneId });
      },
      eventJournal: this.sceneRuntime?.eventJournal || null,
      getLogicalTime: () => this.sceneRuntime?.authorityClocks?.logical?.now?.() || 0,
      logger: (reason, binding, detail) => console.warn(`BaseGameScene: 场景触发器绑定 ${reason}`, binding?.id, detail),
      onPromptChange: prompt => {
        if (prompt) this._hintPresenter?.showHint(prompt, '交互');
        else this._hintPresenter?.hideHint();
      },
      onInteractChoices: candidates => {
        const view = this.interactionChoiceView;
        if (!view || !Array.isArray(candidates) || candidates.length < 2) return false;
        return view.open({
          title: '选择交互',
          description: '此处有多个可用操作，请选择',
          defaultActionId: candidates[0].bindingId,
          allowCancel: true,
          actions: candidates.map(candidate => ({
            id: candidate.bindingId,
            // prompt 含 {interact} 等占位符，按当前输入方案格式化（与顶部交互提示同源）
            label: InputHints.format(candidate.choiceLabel || candidate.prompt || candidate.triggerId),
            onClick: () => {
              view.close();
              return this._sceneTriggerBindings?.executeInteractBinding(candidate.bindingId);
            }
          }))
        });
      },
      // 路牌驿站（2026-12-07 巫师3式传送）：进入路牌范围=发现（写 storyState 入档）；
      // E 在路牌上且有其他已发现路牌 → 打开传送菜单，否则回落原剧情链（首次随军直达）。
      onTravelDiscover: payload => this._handleTravelDiscover(payload),
      onTravelMenuOpen: payload => this._handleTravelMenuOpen(payload)
    });

    Logger.log(`BaseGameScene: 进入场景 ${this.name}`);

    this.playerLifecycle.configureCleanup();

    // 将交互服务登记到显式 Context；帧/渲染管线可直接调度，Base 方法仅兼容旧调用方。
    Object.assign(this.context.services, {
      dialogue: this._ensureDialogueFlow(),
      triggerBindings: this._sceneTriggerBindings,
      worldInteraction: this._ensureWorldInteraction(),
      skills: this._ensureSkillActions(),
      worldPresentation: this._ensureWorldPresentation(),
      combatActions: this._ensureCombatActions()
    });

    // 玩家生命周期保护完成后再注册输入，并正式加载手柄配置。
    this._inputBindings = new SceneInputBindings({
      inputManager: this.inputManager,
      resourceScope: this.resourceScope,
      toggleBackpack: () => this.backpackPanel?.toggle(),
      // ESC 优先级：实体选中/信息弹窗 → 大地图 → 系统菜单
      toggleSettings: () => {
        if (this.taskJournalPanel?.visible) {
          this.taskJournalPanel.close();
          return;
        }
        if (this.battleReportPanel?.visible) {
          this.battleReportPanel.close();
          return;
        }
        if (this._entitySelection?.handleCancelKey?.() === true) return;
        if (this.worldMapPanel?.visible) {
          this.worldMapPanel.close();
          return;
        }
        this.openSystemMenu();
      },
      toggleWorldMap: () => this.toggleWorldMap(),
      toggleArmyCommand: () => this.toggleArmyCommandHud?.(),
      canToggleArmyCommand: () => this.canOpenArmyCommand(),
      // 军团列表面板（军团按钮/G 热键；未装配军团列表的场景 no-op）
      toggleArmyList: () => this.toggleArmyList?.(),
      // 任务总览（任务按钮/J 热键；ScenePanelLayout 统一装配）
      toggleTaskJournal: () => this.toggleTaskJournal?.(),
      // 历史战报（K 热键；只读独立战报存储）
      toggleBattleReport: () => this.toggleBattleReport?.(),
      performDodge: () => this.dodgeByPointer?.(),
      // 布局 JSON 热键字段驱动的按钮动作（UI 编辑器「PC UI」属性栏可改键）
      performAttack: () => this.attackByFacing?.(),
      performJump: () => this.enqueueLocomotionInput?.('jump'),
      // 坐/躺姿态（PC Z/X，按钮与触屏共用 scene 方法）
      toggleSitPosture: () => this.toggleSitPosture?.(),
      toggleLiePosture: () => this.toggleLiePosture?.(),
      activateBlock: () => this.activateBlock?.(),
      // 轻功/投掷：与旧帧管线一致——模态 UI（对话/弹窗）接管期间不进入瞄准
      enterFlightAim: () => (this._inputFlow?.isWorldInputBlocked?.() === true
        ? false : this.enterPCAimMode?.('flight')),
      enterThrowAim: () => (this._inputFlow?.isWorldInputBlocked?.() === true
        ? false : this.enterPCAimMode?.('throw')),
      setLayoutJumpKey: (key) => { this._layoutJumpKey = key || ''; },
      togglePerformance: () => this._diagnostics.togglePerformance(),
      onGamepadConnected: (info) => {
        if (this.notificationSystem) {
          this.notificationSystem.addNotification(
            `${info.isXbox ? 'Xbox 手柄' : '手柄'}已连接（调试面板可查看按键）`, 'success');
        }
        this.inputManager.vibrate(180, 0.5, 0.3);
      },
      onGamepadDisconnected: () => {
        if (this.notificationSystem) this.notificationSystem.addNotification('手柄已断开', 'info');
      },
      logger: () => Logger.log('BaseGameScene: 已加载手柄绑定配置 config/gamepad.json')
    });
    this.context.input.bindings = this._inputBindings;
    this._inputBindings.register();
    // 布局异步加载可能先于本处完成：补应用一次布局热键（正常情况下 applyUILayout 已应用）
    if (this.uiLayoutLoader?.loaded) this._inputBindings.applyLayoutHotkeys(this.uiLayoutLoader);

    // 顶层 flow 只接收显式依赖；帧管线不再理解弹窗、HUD 和背包内部细节。
    this._ensureInventoryFlow();
    this._ensureHudUpdater();
    this._ensureInputFlow().registerDefaults();
    Object.assign(this.context.services, {
      input: this._inputFlow,
      inventory: this._inventoryFlow,
      hud: this._hudUpdater
    });
    this.context.lifecycle.state = 'active';
  }

  /** Demo 内容层的区域提示；系统创建与生命周期由框架装配器负责。 */
  _createZoneEffectCallbacks() {
    return {
      onEnterZone: (entity, zone) => {
        if (entity !== this.playerEntity) return;
        const effect = zone.effect || {};
        const statName = ZONE_STAT_NAMES[effect.stat] || effect.stat;
        const isGain = (effect.value || 0) > 0;
        const tipText = isGain
          ? `进入增益区域：${zone.name || 'Buff区域'}（${statName} +${effect.value}）`
          : `进入减益区域：${zone.name || 'Buff区域'}（${statName} ${effect.value}）`;
        this._showScreenTip(tipText);
        this.resourceScope?.setTimeout(() => this._hideScreenTip(), 2500);
      },
      onLeaveZone: (entity, zone) => {
        if (entity !== this.playerEntity) return;
        this._showScreenTip(`离开区域：${zone.name || 'Buff区域'}`);
        this.resourceScope?.setTimeout(() => this._hideScreenTip(), 1500);
      },
      onEffectApply: (entity, zone, stat, value) => {
        const transform = entity.getComponent?.('transform');
        if (!transform || !this.floatingTextManager) return;
        const position = transform.position;
        const color = value > 0 ? '#00ff88' : '#ff4444';
        const prefix = value > 0 ? '+' : '';
        const statShort = ZONE_STAT_SHORT[stat] || stat;
        this.floatingTextManager.addText(
          position.x, position.y - 40, `${prefix}${value} ${statShort}`, color);
      }
    };
  }

}

export default BaseGameSceneSetup;
