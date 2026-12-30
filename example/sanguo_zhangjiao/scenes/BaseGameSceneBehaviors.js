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
import { WorldMapPanel } from '../../../src/ui/WorldMapPanel.js';
import { FloatingTextManager } from '../../../src/ui/FloatingText.js';
import { NotificationSystem } from '../../../src/ui/NotificationSystem.js';
import { ItemGainedPopup } from '../../../src/ui/ItemGainedPopup.js';
import { GamepadPanel } from '../../../src/ui/GamepadPanel.js';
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
import { SceneApplicationEventService } from '../../../src/core/scene/SceneApplicationEventService.js';
import { ScenePanelLayout } from '../../../src/core/scene/ScenePanelLayout.js';
import { SceneRenderPipeline } from '../../../src/core/scene/SceneRenderPipeline.js';
import { SceneFramePipeline } from '../../../src/core/scene/SceneFramePipeline.js';
import { GameSceneRuntime } from '../../../src/core/scene/GameSceneRuntime.js';
import { ExpressionEngine } from '../../../src/systems/ExpressionEngine.js';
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
import { SceneInputFlow } from '../../../src/core/input/SceneInputFlow.js';
import { SceneEntitySelection } from '../../../src/core/scene/SceneEntitySelection.js';
import { EntityInspectAdapter } from '../../../src/core/scene/EntityInspectAdapter.js';
import { Scene1Terrain } from './Scene1Terrain.js';
import { ParticleSystem } from '../../../src/rendering/ParticleSystem.js';
import { EffectZoneRenderer } from '../../../src/rendering/EffectZoneRenderer.js';
import { EntityLifecycleSystem } from '../../../src/systems/EntityLifecycleSystem.js';
import { ItemRuntimeFactory } from '../../../src/systems/items/ItemRuntimeFactory.js';
import { UISystem } from '../../../src/ui/UISystem.js';
import { PortraitsConfig } from '../data/PortraitsConfig.js';
import { SelectedCharacterStore } from '../data/SelectedCharacterStore.js';
import { DemoPlayerFactory } from '../entities/DemoPlayerFactory.js';
import { getNpcRenderStyle } from '../../../src/rendering/NpcRenderStyles.js';
import { EntityRenderer2D } from '../../../src/rendering/EntityRenderer2D.js';
import { TaskGraphProjectionView } from '../../../src/ui/TaskGraphProjectionView.js';
import { BaseGameSceneSetup } from './BaseGameSceneSetup.js';

const ZONE_STAT_NAMES = Object.freeze({ hp: '生命', mp: '怒气', attack: '攻击', defense: '护甲', speed: '速度' });
const ZONE_STAT_SHORT = Object.freeze({ hp: 'HP', mp: 'MP', attack: 'ATK', defense: 'DEF', speed: 'SPD' });

export class BaseGameSceneBehaviors extends BaseGameSceneSetup {  /**
   * 处理装备槽点击（卸下装备）——属性面板/装备面板共用
   * @param {string} slotType - 装备槽类型
   * @param {string} button - 鼠标按钮
   */
  _handleEquipmentSlotClick(slotType, button, options = {}) {
    return this._ensureInventoryFlow().unequip(slotType, button, {
      mobile: this.isMobileLayout,
      targetId: options.targetId || null,
      inventoryId: options.inventoryId || null
    });
  }

  /**
   * 初始化 UI 面板（兼容入口，委托给场景 HUD 组合器）
   */
  initializeUIPanels() {
    const panelLayout = this._ensurePanelLayout();
    // 物品图标优先使用内容定义的稳定 imageId；退出场景时解除注入。
    this.resourceScope?.track(panelLayout.installItemIconResolver());
    return panelLayout.composeHud();
  }

  /** 加载并应用 UI 编辑器布局（Canvas 面板部分）。 */
  async _applyUILayout() {
    return this._ensurePanelLayout().applyUILayout();
  }

  /**
   * 物品使用回调
   */
  onItemUsed(item, healAmount, manaAmount) {
    return this._ensureInventoryFlow().itemUsed(item, healAmount, manaAmount);
  }

  submitItemIntent(intentType, payload = {}, options = {}) {
    // 操控切换的短暂间隙 playerEntity 可能为空：稳定主角本体仍可作为命令 actor；
    // 具体背包由 payload.inventoryId 决定，装备归属由 payload.targetId 决定。
    const actorId = options.actorId || this.playerEntity?.id || this.context?.player?.entity?.id;
    if (!actorId || !this.sceneRuntime?.commandGateway) {
      return Promise.resolve({ ok: false, code: 'itemCommandUnavailable' });
    }
    this._itemIntentSequence = Math.max(0, Number(this._itemIntentSequence) || 0) + 1;
    // operationId 会进入跨读档保留的权威账本。不能使用场景内自增序号：
    // 重进场景/读档后序号从 1 重来，同 payload 会重放旧结果，不同 payload 会
    // operationConflict，表现为装备/卸下“已发起但不生效”。每次操作全局唯一。
    const unique = globalThis.crypto?.randomUUID?.()
      || `${Date.now().toString(36)}-${this._itemIntentSequence.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const operationId = options.operationId
      || `item:${actorId}:${intentType}:${unique}`;
    return this.sceneRuntime.commandGateway.execute({
      intentType,
      actorRef: actorId,
      operationId,
      payload
    }, options);
  }

  /** 仅在调用方已确认业务事实成立后，经权威网关发布 application event。 */
  publishApplicationEvent(eventType, payload = {}, options = {}) {
    const actorRef = options.actorId || this.playerEntity?.id;
    if (!actorRef || !this.sceneRuntime?.commandGateway) {
      return Promise.resolve({ ok: false, code: 'applicationEventGatewayUnavailable' });
    }
    this._applicationEventSequence = (Number(this._applicationEventSequence) || 0) + 1;
    return this.sceneRuntime.commandGateway.execute({
      intentType: 'scene.applicationEvent',
      actorRef,
      operationId: options.operationId
        || `application-event:${eventType}:${this._applicationEventSequence}`,
      payload: {
        eventType,
        sceneId: options.sceneId || this.currentSceneId || this.editorSceneId || null,
        reason: options.reason || payload.reason || 'runtime',
        payload
      }
    });
  }

  getItemLifecycleProjection(actorId = this.playerEntity?.id) {
    if (!actorId) return null;
    return this.sceneRuntime?.projectionStore?.get?.('itemLifecycle', `item-lifecycle:${actorId}`) || null;
  }

  seedItemLifecycleProjection(actor = this.playerEntity) {
    if (!actor || !this.itemLifecycleService || !this.sceneRuntime?.projectionStore) return null;
    const stateId = `item-lifecycle:${actor.id}`;
    return this.sceneRuntime.projectionStore.seed({
      projectionType: 'itemLifecycle',
      projectionId: stateId,
      definitionRevision: this.gameLoader?.definitionRepository?.definitionRevision || 0,
      stateRevision: this.sceneRuntime.stateRevisions.current(stateId),
      projectionRevision: 0,
      lastEventSequence: this.sceneRuntime.projectionStore.lastEventSequence,
      value: this.itemLifecycleService.seedProjection(actor)
    });
  }

  /**
   * 装备变化回调
   * @param {Array} messages - 消息数组
   */
  /**
   * 获得物品（拾取/奖励）→ 委托给通用 FIFO 弹窗流程。
   * 物品的入背包仍由 PickupSystem / TriggerActions 在调用前完成。
   */
  onItemGained(item, player) {
    return this._ensureInventoryFlow().itemGained(item, player);
  }

  /** @private 兼容旧场景/手柄弹窗回调：显示队列下一件。 */
  _showNextGained() {
    return this._ensureItemGainedFlow().showNext();
  }

  /** @private 装备预览比较继续复用框架通用实现。 */
  _computeEquipComparison(item, player) {
    return this._ensureItemGainedFlow().computeEquipComparison(item, player);
  }

  /** @private 兼容旧调用：执行当前物品弹窗的主操作。 */
  _onGainedPopupPrimary(item, player) {
    return this._ensureItemGainedFlow().handlePrimary(item, player);
  }

  /** @private 懒创建装备流程实例（注入 EquipmentSystem 以触发属性重算） */
  _ensureEquipmentFlow() {
    if (!this._equipmentFlow) {
      this._equipmentFlow = new SceneEquipmentFlow({ equipmentSystem: this.equipmentSystem });
    }
    return this._equipmentFlow;
  }

  /** @private 装备变化后刷新统一背包显示 */
  _refreshEquipmentPanels(player) {
    this.backpackPanel?.setEntity(player);
  }

  /**
   * 装备变化统一出口。所有装备/卸下路径都必须经过这里，子类可覆盖以派发事件源。
   * @param {string[]} messages - 展示用文案
   * @param {Object} [info] - 结构化信息 { slot, item, oldItem, action }，
   *   由知道细节的调用方传入；InventoryPanel 等旧路径不传，子类需自行兜底推断。
   */
  onEquipmentChanged(messages, info = null) {
    if (!messages || messages.length === 0) return;
    
    if (this.playerEntity) {
      const transform = this.playerEntity.getComponent('transform');
      if (transform) {
        // 显示每条消息
        let yOffset = -30;
        for (const message of messages) {
          this.floatingTextManager.addText(
            transform.position.x, 
            transform.position.y + yOffset, 
            message,
            message.includes('+') ? '#00ff00' : (message.includes('-') ? '#ff6666' : '#ffff00')
          );
          yOffset -= 25;
        }
      }
    }
    
    Logger.log('BaseGameScene: 装备变化', messages);
  }

  /**
   * 技能点击回调
   * @param {Object} skill - 技能对象
   */
  onSkillClicked(skill) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureSkillActions().onSkillClicked(skill);
  }

  /** @private 懒创建场景渲染编排器。 */
  _ensureRenderPipeline() {
    if (!this._renderPipeline) {
      this._renderPipeline = new SceneRenderPipeline({ scene: this, context: this.context });
    }
    return this._renderPipeline;
  }

  /** @private 懒创建场景帧更新管线。 */
  _ensureFramePipeline() {
    if (!this._framePipeline) {
      this._framePipeline = new SceneFramePipeline({ scene: this, context: this.context });
    }
    return this._framePipeline;
  }

  /** 初始化唯一 Runtime；场景重入会先幂等释放旧 owner。 */
  _initializeSceneRuntime() {
    this.sceneRuntime?.dispose();
    this.sceneRuntime = new GameSceneRuntime({
      onError: (phase, name, error) => console.warn(`BaseGameScene runtime ${phase} [${name}]`, error),
      // 任务条件目标（state.condition）求值：表达式引擎读 storyState/任务/阵营。
      evaluateTaskCondition: expression => this._evaluateTaskCondition(expression)
    });
    this.context.services.eventJournal = this.sceneRuntime.eventJournal;
    this.context.services.taskGraph = this.sceneRuntime.taskGraphSystem;
    this.taskGraphProjectionView = new TaskGraphProjectionView({
      getTaskGraph: () => this.context.services.taskGraph,
      // 与任务归属同口径（_questActorId = context.player.entity 稳定主角引用）：
      // 附身剧情切换 playerEntity（张角）后，任务追踪 HUD 仍按主角 actor 投影，
      // 否则 instance.actorId 过滤失配 → 投影为空 → 左上任务框消失（S02 附身期）。
      getActorId: () => this._questActorId?.() ?? this.playerEntity?.id ?? null
    });
    this.taskGraphProjectionView.setCounterLineProvider(() => this._ritualCounterLine());
    this.context.ui.taskGraph = this.taskGraphProjectionView;
    this.applicationEventService = new SceneApplicationEventService();
    this.sceneRuntime.registerCommandHandler('scene.applicationEvent', this.applicationEventService);
    this.questSystem.setCommandGateway(this.sceneRuntime.commandGateway);
    this.questSystem.setTaskGraphSystem(this.sceneRuntime.taskGraphSystem);
    for (const commandType of Object.values(QUEST_COMMANDS)) {
      this.sceneRuntime.registerCommandHandler(commandType, this.questSystem);
    }
    this.sceneRuntime.authoritySnapshotService.registerService('quests', {
      snapshot: () => this.questSystem.snapshot(),
      validate: snapshot => this.questSystem.validate(snapshot),
      restore: snapshot => this.questSystem.restore(snapshot),
      required: true
    });
    this.sceneRuntime.provide({ scene: this });
    this.sceneRuntime.enter();
    return this.sceneRuntime;
  }

  /**
   * 任务条件目标求值（state.condition）。
   * 表达式引擎上下文复用同一对象，避免每次求值新建闭包/对象（热路径零分配）。
   */
  _evaluateTaskCondition(expression) {
    if (!expression) return false;
    const blackboard = this.gameLoader?.blackboard;
    if (!blackboard) return false;
    if (!this._taskConditionEngine) this._taskConditionEngine = new ExpressionEngine();
    if (!this._taskConditionContext) this._taskConditionContext = {};
    const ctx = this._taskConditionContext;
    ctx.blackboard = blackboard;
    ctx.player = this.playerEntity || null;
    ctx.questSystem = this.questSystem || null;
    ctx.sceneManager = this.sceneManager || null;
    ctx.world = this.context?.world || null;
    this._taskConditionEngine.setContext(ctx);
    return Boolean(this._taskConditionEngine.eval(expression));
  }

  /** 迁移兼容入口；正式 SceneFramePipeline 直接调用 Runtime。 */
  _runRuntimePhase(phase, deltaTime) {
    return this.sceneRuntime?.runFramePhase(phase, deltaTime, {
      scene: this,
      frameToken: this.sceneRuntime.currentFrameToken
    }) || false;
  }

  /**
   * 任务栏计数行（S02 施粥/发剑玩法）：`施粥 N · 发剑 M · 已招募黄巾信众 K`。
   * 数值读 storyState 事实（任务图零改动）；仪式交托前/问罪后不显示（null=不渲染该行）。
   */
  _ritualCounterLine() {
    if (this.currentSceneId !== 'S02') return null;
    const story = this.gameLoader?.blackboard?.get?.('storyState') || {};
    if (story.s02RitualLearned !== true) return null;
    const devout = Number(this.s02ArmyRescueCoordinator?.getDevoutVillagerCount?.()) || 0;
    const served = Math.max(0, Number(story.s02PorridgeServed) || 0);
    return story.s02RecruitDone === true
      ? `虔诚的村民 ${devout}`
      : `虔诚的村民 ${devout} · 施粥 ${served} 碗`;
  }

  /** @private 顶层输入编排：帧首采集、优先消费，正常帧末统一清帧。 */
  _ensureInputFlow() {
    if (!this._inputFlow) {
      this._inputFlow = new SceneInputFlow({
        inputManager: this.inputManager,
        runtime: this.sceneRuntime,
        router: this.sceneRuntime?.inputRouter,
        gamepadCombat: this.gamepadCombat,
        onModalInput: context => this.handleModalInput(context),
        onPopupConfirm: context => this._handleGainedPopupInput(context),
        onGamepadCombat: () => this._updateGamepadCombat(),
        onGamepadCombatCancel: ({ reason }) => (
          this._ensureCombatActions().cancelGamepadCombatInput(reason)
        ),
        onLocomotionInput: event => this.jumpByInput({ event }),
        // 空中轻推（v2.2 T5）：跳跃中右键/触点朝点击方向推（渐进转向，保持惯性）。
        airSteer: {
          canHandle: event => this.airAimController?.canSteer?.(event) === true,
          handleInput: event => this.airAimController?.steerTowardsPointer?.(event.world) === true
        },
        dialogue: this._ensureDialogueFlow(),
        aiming: this._ensureSkillActions(),
        triggerBindings: this._sceneTriggerBindings,
        getNpcInteraction: () => this.context?.services?.npcInteraction || null,
        worldInteraction: this._ensureWorldInteraction(),
        // 营地防御工事交互（M3：营门开关/箭塔乘降/栅栏修理；S02 协调器装配后可用）
        getCampInteraction: () => this.s02ArmyRescueCoordinator?.campFoundation || null,
        // 实体点选观察者（点中物体=选中+信息弹窗，不消费点击；手柄 A 悬停选中会消费）
        getEntitySelection: () => this._ensureEntitySelection()
      });
    }
    return this._inputFlow;
  }

  /** 子场景可覆盖的模态输入出口；返回 true 时本帧所有世界输入均被消费。 */
  handleModalInput(_context) {
    return false;
  }

  /** 子场景在 super.update 前读取输入时调用；同帧重复调用由 flow 守卫跳过。 */
  _beginInputFrame(deltaTime) {
    return this._ensureInputFlow().beforeFrame(deltaTime);
  }

  /** @private 背包、装备和获得物品统一流程。 */
  _ensureInventoryFlow() {
    if (!this._inventoryFlow) {
      this._inventoryFlow = new SceneInventoryFlow({
        equipmentFlow: this._ensureEquipmentFlow(),
        itemGainedFlow: this._ensureItemGainedFlow(),
        getPlayer: () => this.playerEntity,
        getBackpack: () => this.backpackPanel,
        getFloatingText: () => this.floatingTextManager,
        getNotification: () => this.notificationSystem,
        executeIntent: (intentType, payload, options) => this.submitItemIntent(intentType, payload, options),
        onEquipmentChanged: (messages, info) => this.onEquipmentChanged(messages, info),
        onItemUsedEvent: ({ id, item }) => this.gameLoader?.triggerSystem?.fire('itemUsed', { id, item })
      });
    }
    return this._inventoryFlow;
  }

  /** @private HUD 更新器只读取显式 UI/System/World 投影。 */
  _ensureHudUpdater() {
    if (!this._hudUpdater) {
      this._hudUpdater = new SceneHudUpdater({
        getUI: () => ({
          backpack: this.backpackPanel,
          companionList: this.companionListPanel,
          itemGainedPopup: this.itemGainedPopup,
          bottomControlBar: this.bottomControlBar,
          playerStatusHUD: this.playerStatusHUD,
          gamepadPanel: this.gamepadPanel,
          dialogueBox: this.dialogueBox,
          minimap: this.minimap,
          flightButton: this.flightButton,
          throwButton: this.throwButton,
          blockButton: this.blockButton,
          dodgeButton: this.dodgeButton,
          updatePanelHover: () => this.updatePanelHover()
        }),
        getSystems: () => ({
          flight: this.flightSystem,
          weaponRenderer: this.weaponRenderer,
          combat: this.combatSystem,
          dodge: this.dodgeSystem,
          // 小地图敌点阵营分色：军团 id（己方绿点判定）来自名册系统
          companionSquad: this.companionSquadSystem,
          dialogue: this.dialogueSystem
        }),
        getWorld: () => ({
          terrainBinding: this._terrainBinding,
          region: this._worldRegion,
          currentSceneId: this.currentSceneId ?? null,
          camera: this.camera,
          cameraSeek: this.cameraSeek || null
        }),
        getContext: () => this.context,
        getPlayer: () => this.playerEntity,
        // 任务点信标与任务追踪同口径：按稳定主角 actor 投影（附身切换 playerEntity 不丢标记）
        getTaskActorId: () => this._questActorId?.() ?? this.playerEntity?.id ?? null,
        getEntities: () => this.entities,
        // 实体点选状态机（手柄悬停刷新 + 选中存活校验每帧驱动；首帧即创建，
        // 否则手柄光标悬停在首次点击前不会激活）
        getEntitySelection: () => this._ensureEntitySelection(),
        performanceOptimizer: this.performanceOptimizer
      });
    }
    return this._hudUpdater;
  }

  /** @private 懒创建物品获得队列服务。 */
  _ensureItemGainedFlow() {
    if (!this._itemGainedFlow) {
      this._itemGainedFlow = new SceneItemGainedFlow(this, {
        getEquipmentFlow: () => this._ensureEquipmentFlow(),
        executeIntent: (intentType, payload, options) => this.submitItemIntent(intentType, payload, options),
        onEquipmentChanged: (messages, info) => this.onEquipmentChanged(messages, info),
        onQueueDrained: () => this.gameLoader?.triggerSystem?.fire('gainedPopupClosed', {})
      });
    }
    return this._itemGainedFlow;
  }

  /** @private 懒创建统一瞄准预览状态。 */
  _ensureAimPresentation() {
    if (!this._aimPresentation) this._aimPresentation = new SceneAimPresentation(this);
    return this._aimPresentation;
  }

  /** @private 懒创建场景 HUD 组合与布局协调器。 */
  _ensurePanelLayout() {
    if (!this._panelLayout) {
      this._panelLayout = new ScenePanelLayout(this, {
        BackpackPanel,
        BottomControlBar,
        PlayerStatusHUD,
        IconButton,
        DialogueBox,
        NotificationSystem,
        ItemGainedPopup,
        GamepadPanel,
        GamepadCombatController,
        SkillWheelOverlay,
        Minimap,
        WorldMapPanel,
        SelectedCharacterStore,
        PortraitsConfig
      });
    }
    return this._panelLayout;
  }

  /** @private 懒创建场景战斗动作服务。 */
  _ensureCombatActions() {
    if (!this._combatActions) this._combatActions = new SceneCombatActions(this);
    return this._combatActions;
  }

  /** @private 懒创建对话输入服务。 */
  _ensureDialogueFlow() {
    if (!this._dialogueFlow) this._dialogueFlow = new SceneDialogueFlow(this);
    return this._dialogueFlow;
  }

  /** @private 懒创建世界与 UI 点击交互服务。 */
  _ensureWorldInteraction() {
    if (!this._worldInteraction) this._worldInteraction = new SceneWorldInteraction(this);
    return this._worldInteraction;
  }

  /** @private 懒创建实体信息聚合适配器（点选弹窗数据源，纯读取）。 */
  _ensureInspectAdapter() {
    if (!this._inspectAdapter) {
      this._inspectAdapter = new EntityInspectAdapter({
        resolveDefinition: id => this.itemRuntimeFactory?.resolveDefinition?.(id) || null,
        getEnemies: () => this.entityStore?.enemies || null,
        getPlayerArmyId: () => this.playerArmyId || this.companionSquadSystem?.getArmyId?.()
          || this.armyCommandFlow?.system?.getPlayerArmyId?.() || ''
      });
    }
    return this._inspectAdapter;
  }

  /**
   * @private 懒创建实体点选状态机（认识世界工具，设计见 .trae/specs/entity-selection-inspect/spec.md）。
   * 选中回调接 EntityInspectPanel（ScenePanelLayout 创建的面板）；面板可能尚未创建，可选链兜底。
   */
  _ensureEntitySelection() {
    if (!this._entitySelection) {
      const scene = this;
      this._entitySelection = new SceneEntitySelection({
        scene: this,
        inputManager: this.inputManager,
        camera: this.camera,
        // gamepadCombat 由面板布局装配（晚于本工厂首次可调用时机），动态读取防捕获空引用
        gamepadCombat: { get isAiming() { return scene.gamepadCombat?.isAiming === true; } },
        inspectAdapter: this._ensureInspectAdapter(),
        onSelect: entity => this.entityInspectPanel?.show?.(entity),
        onDeselect: () => this.entityInspectPanel?.hide?.()
      });
      // 公开别名：渲染管线（renderGround/renderScreen）与信息面板 inspect 闭包按
      // scene.entitySelection 读取（SceneRenderPipeline._renderGroundMarkers / modalLayers）
      this.entitySelection = this._entitySelection;
    }
    return this._entitySelection;
  }

  /** @private 懒创建技能释放与瞄准服务。 */
  _ensureSkillActions() {
    if (!this._skillActions) this._skillActions = new SceneSkillActions(this);
    return this._skillActions;
  }

  /** @private 懒创建通用世界表现服务。 */
  _ensureWorldPresentation() {
    if (!this._worldPresentation) {
      this._worldPresentation = new SceneWorldPresentation(this, {
        getRenderOffset: item => this.context?.presentation?.worldItemEvents?.getRenderOffset?.(item)
          || { x: 0, y: 0 }
      });
    }
    return this._worldPresentation;
  }

  /** 检查技能是否可用（蓝量/冷却），不足则飘字提示 */
  checkSkillUsable(skill) {
    return this._ensureSkillActions().checkSkillUsable(skill);
  }

  /** 按技能索引释放技能（用于触屏/虚拟按钮，无鼠标指向时按角色朝向放） */
  useSkillByIndex(index) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureSkillActions().useSkillByIndex(index);
  }

  /** 按指定方向和距离比例释放技能（触屏摇杆瞄准后释放） */
  useSkillByDirection(index, dirX, dirY, distRatio, targetWorldPos) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureSkillActions().useSkillByDirection(
      index, dirX, dirY, distRatio, targetWorldPos);
  }

  /**
   * 设置技能瞄准预览（拖动期间每帧调用,更新落点位置）
   * @param {number} index - 技能索引
   * @param {number} dirX - 方向 X
   * @param {number} dirY - 方向 Y
   * @param {number} distRatio - 拖拽距离占瞄准圈的比例(0~1+),1=最大射程
   * @param {Object} [anchorPos] - 锚点位置(世界坐标),用于固定预览圈到世界中（玩家移动时预览圈不动）
   */
  setSkillAimPreview(index, dirX, dirY, distRatio, anchorPos) {
    return this._ensureSkillActions().setAimPreview(index, dirX, dirY, distRatio, anchorPos);
  }

  /**
   * 清除技能瞄准预览
   */
  clearSkillAimPreview() {
    return this._ensureSkillActions().clearAimPreview();
  }

  /**
   * 进入 PC 瞄准模式（技能3/4/5、轻功、投掷按下时调用，不直接触发）
   * @param {'skill'|'flight'|'throw'} kind
   * @param {number} [index] - 技能索引（kind==='skill' 时用）
   */
  enterPCAimMode(kind, index = -1) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureSkillActions().enterPCAimMode(kind, index);
  }

  /** 取消 PC 瞄准模式 */
  cancelPCAimMode() {
    return this._ensureSkillActions().cancelPCAimMode();
  }

  /** 兼容入口：瞄准控制器由 SceneSkillActions 拥有。 @private */
  _ensureAimController() {
    return this._ensureSkillActions().ensureController();
  }

  /** 每帧更新 PC 瞄准模式。 */
  updatePCAimMode() {
    return this._ensureSkillActions().updatePCAimMode();
  }

  /**
   * 判断鼠标屏幕坐标是否落在底部功能按钮/技能栏区域
   * @param {number} sx
   * @param {number} sy
   * @returns {boolean}
   */
  _isMouseOverBottomUI(sx, sy) {
    return this._ensureSkillActions().isMouseOverBottomUI(sx, sy);
  }

  /**
   * 渲染技能瞄准预览虚线框（在世界坐标系中,由 render 调用）
   * @param {CanvasRenderingContext2D} ctx
   */
  renderSkillAimPreview(ctx) {
    return this._ensureSkillActions().renderAimPreview(ctx);
  }

  /**
   * 获取玩家当前朝向单位向量（用于触屏按钮无指向时的目标方向）
   * @returns {{x:number, y:number}}
   */
  getPlayerFacingVector() {
    const sprite = this.playerEntity?.getComponent('sprite');
    const dirMap = {
      'up': { x: 0, y: -1 },
      'down': { x: 0, y: 1 },
      'left': { x: -1, y: 0 },
      'right': { x: 1, y: 0 },
      'up-left': { x: -0.707, y: -0.707 },
      'up-right': { x: 0.707, y: -0.707 },
      'down-left': { x: -0.707, y: 0.707 },
      'down-right': { x: 0.707, y: 0.707 },
    };
    return dirMap[sprite?.direction] || { x: 1, y: 0 };
  }

  /**
   * 基础攻击资格：不与战斗态挂钩（硬锁由 isPlayerActionLocked 统一拒绝，
   * 见 SceneCombatActions._canAttack 的场景决策优先语义）。
   * 非战斗（如猎捕中立野兔、挥空）与战斗中均可挥击；是否进入战斗由
   * CombatSystem.applyDamage 的命中结算决定，而非攻击动作本身。
   */
  canPerformBasicAttack() {
    return true;
  }

  /** 触屏：按角色朝向发起一次扇形攻击。 */
  attackByFacing() {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().attackByFacing() === true;
  }

  /** 触屏：按指定方向发起扇形攻击。 */
  attackByDirection(dirX, dirY, distRatio) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().attackByDirection(dirX, dirY, distRatio) === true;
  }

  /** 虚拟按钮通过 InputActionRouter 入队，和键盘/手柄共享消费优先级。 */
  enqueueLocomotionInput(key = 'jump') {
    this.sceneRuntime?.inputRouter?.enqueueKey?.(key);
    return true;
  }

  /** 子场景可按世界对象语义解析攀爬目标。 */
  resolveClimbTarget(_request = {}) {
    return null;
  }

  /**
   * 起跳键按下沿由帧管线立即起跳（含虚拟键；v2 起触屏点选落点=空中改落点，无需点选模式标记）。
   * @param {{event?:Object}} options
   * @returns {boolean}
   */
  jumpByInput({ event } = {}) {
    if (this.isPlayerActionLocked()) return false;
    return true;
  }

  /** 触屏跳跃按钮：设置按住状态，驱动按下即跳状态机轮询（大跳/二段跳/空中改落点）。 */
  setJumpHeld(held) {
    this._jumpHeld = !!held;
  }

  /** 按指定方向起跳；chargeDistance > 0 时使用该距离，jumpOptions 透传 startJump（如 duration）。 */
  jumpByDirection(dirX, dirY, chargeDistance = 0, jumpOptions = null) {
    if (this.isPlayerActionLocked()) return false;
    const started = this._ensureCombatActions().jumpByDirection(dirX, dirY, chargeDistance, jumpOptions) === true;
    if (started) {
      const tutorialFlow = this.context?.services?.tutorialFlow;
      if (tutorialFlow) tutorialFlow.notify('jumpPerformed');
      else this.onPlayerTutorialAction?.('jump');
    }
    return started;
  }

  /** 触屏：按角色朝向施展轻功。 */
  flightByFacing() {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().flightByFacing();
  }

  /** 触屏：按指定方向施展轻功。 */
  flightByDirection(dirX, dirY, distRatio) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().flightByDirection(dirX, dirY, distRatio);
  }

  /** 触屏：按角色朝向投掷武器。 */
  throwByFacing() {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().throwByFacing();
  }

  /** 触屏：按指定方向投掷武器。 */
  throwByDirection(dirX, dirY, distRatio) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().throwByDirection(dirX, dirY, distRatio);
  }

  /** 触屏：激活主动格挡（挡住攻击1秒，冷却8秒）。 */
  activateBlock() {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().activateBlock();
  }

  /** PC：闪向鼠标方向（3 个身位，冷却与格挡一致）。 */
  dodgeByPointer() {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().dodgeByPointer();
  }

  /** 触屏/手柄：按移动输入方向闪避，无输入时按角色面向。 */
  dodgeByInput() {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().dodgeByInput();
  }

  /** 按指定方向闪避；方向过小时回退角色面向。 */
  dodgeByDirection(dirX, dirY) {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().dodgeByDirection(dirX, dirY);
  }

  /** 按角色面向闪避。 */
  dodgeByFacing() {
    if (this.isPlayerActionLocked()) return false;
    return this._ensureCombatActions().dodgeByFacing();
  }

  /** 从快捷栏使用药水。 */
  usePotionFromHotbar(potionType, modifiers = {}) {
    return this._ensureCombatActions().usePotionFromHotbar(potionType, modifiers);
  }

  /**
   * 相机更新后的通用后处理：存在 ProjectWorldIndex 时限制在活动 Region 边界，
   * 其他游戏/编辑器场景因缺少 worldIndex 自动 no-op。
   */
  postCameraUpdate() {
    const clamped = this.clampCameraToWorldBounds?.() || false;
    this._applyLoadedCoverageCameraClamp();
    this._syncInputCameraPositionAfterCamera();
    return clamped;
  }

  /** 自由指挥镜头下把视野矩形夹在已加载九宫格 envelope 内，保证不露出未加载区域 */
  _applyLoadedCoverageCameraClamp() {
    const camera = this.context?.camera?.instance || this.camera;
    if (!camera || camera.commandCameraControl !== true) return false;
    const envelope = this.context?.world?.loadedCoverage?.envelope;
    if (!envelope) return false;
    const left = Number(envelope.left);
    const top = Number(envelope.top);
    const width = Number(envelope.right) - left;
    const height = Number(envelope.bottom) - top;
    if (!Number.isFinite(left) || !Number.isFinite(top) || !(width > 0) || !(height > 0)) return false;

    const zoom = Number(camera.zoom) > 0 ? Number(camera.zoom) : 1;
    const halfW = (Number(camera.width) || 0) / (2 * zoom);
    const halfH = (Number(camera.height) || 0) / (2 * zoom);
    const minX = left + Math.min(halfW, width / 2);
    const maxX = left + Math.max(width - halfW, width / 2);
    const minY = top + Math.min(halfH, height / 2);
    const maxY = top + Math.max(height - halfH, height / 2);
    camera.position.x = Math.max(minX, Math.min(maxX, Number(camera.position?.x) || minX));
    camera.position.y = Math.max(minY, Math.min(maxY, Number(camera.position?.y) || minY));
    return true;
  }

  /** camera.update 与边界夹紧后，把最终 viewBounds 同步给 InputManager（含缩放比例） */
  _syncInputCameraPositionAfterCamera() {
    const camera = this.context?.camera?.instance || this.camera;
    const inputManager = this.inputManager;
    if (!camera || !inputManager?.setCameraPosition || typeof camera.getViewBounds !== 'function') return;
    const viewBounds = camera.getViewBounds();
    inputManager.setCameraPosition(viewBounds.left, viewBounds.top, camera.zoom || 1);
  }

  /** 鼠标是否悬停在非模态亲卫队 HUD 上（含滚轮成员网格，需把滚轮让给它消费） */
  _isPointerOverCompanionHud(inputManager) {
    const hud = this.companionSquadFlow?.hud || this.companionListPanel;
    if (!hud || hud.visible !== true || typeof hud.containsPoint !== 'function') return false;
    const pointer = inputManager.getMousePosition?.();
    if (!pointer) return false;
    return hud.containsPoint(pointer.x, pointer.y) === true;
  }

  /** 动态缩放下限：桌面 0.5 / 手机布局 0.6，并兼容非标准 chunk 尺寸（半视野不超过相邻 chunk 余量） */
  _getCameraMinZoom() {
    const baseMin = this.isMobileLayout === true ? 0.6 : 0.5;
    const region = this._worldRegion || this.context?.world?.region
      || this._worldIndex?.getRegion?.(0) || null;
    const chunkW = Number(region?.chunkWidth) || Number(this.logicalWidth) || 1280;
    const chunkH = Number(region?.chunkHeight) || Number(this.logicalHeight) || 720;
    const width = Number(this.logicalWidth) || 1280;
    const height = Number(this.logicalHeight) || 720;
    return Math.max(baseMin, width / (2 * chunkW), height / (2 * chunkH));
  }

  /**
   * 相机缩放输入（滚轮 + 双指捏合）：
   * 锁跟随时以玩家为中心缩放；自由指挥镜头（commandCameraControl）下以鼠标/捏合中点为锚点。
   * 仅在世界输入未被模态 UI/弹窗阻塞时消费滚轮（遵守 consumeWheelDelta 同帧单消费者约定）。
   */
  updateCameraZoomInput(deltaTime, worldInputBlocked = false) {
    // 战略大地图开关沿同步（覆盖 M / ESC / 右上× 等所有关闭路径）：主场景打开期间不碰滚轮
    const mapVisible = this.worldMapPanel?.visible === true;
    if (this._worldMapWasVisible === true && mapVisible === false) {
      this.inputManager?.consumeWheelDelta?.();
      this._cameraZoomFloorArmed = false;
      const cam = this.context?.camera?.instance || this.camera;
      const panel = this.worldMapPanel;
      const returnToAction = panel?.returnToActionRequested === true;
      if (panel) panel.returnToActionRequested = false;
      if (returnToAction && cam) {
        // 大地图放大返回：与「大地图以最大视觉起步」镜像对称，落到 ARPG 最缩小视野 minZoom（桌面 0.5x/手机 0.6x），
        // 主场景在大地图期间本就停在该值，回来第一帧无回弹跳变；继续滚轮放大再逐步拉近到 1.0x~2.0x。
        if (cam.commandCameraControl === true) {
          this.exitCommandCamera({ smooth: true });
        } else {
          this.cameraSeek = null;
          this.minimap?.clearSeek?.();
        }
        const minZoom = this._getCameraMinZoom();
        if (typeof cam.setZoomTarget === 'function') cam.setZoomTarget(minZoom, null);
        else if (typeof cam.setZoomImmediate === 'function') cam.setZoomImmediate(minZoom);
        this._showScreenTip?.('已回到 ARPG 战斗视角（滚轮放大可继续拉近）', { title: '镜头模式' });
      } else if (cam?.commandCameraControl === true) {
        this.exitCommandCamera({ smooth: true });
      }
    }
    this._worldMapWasVisible = mapVisible;
    if (mapVisible) {
      this._commandMiddlePan = null;
      this._commandTouchPan = null;
      this._cameraPinchLastDist = 0;
      this._cameraZoomFloorArmed = false;
      return;
    }

    const camera = this.context?.camera?.instance || this.camera;
    const inputManager = this.inputManager;
    if (!camera || !inputManager || typeof camera.setZoomTarget !== 'function') return;

    // 自由镜头兜底退出：对话/转场/动作锁定/角色死亡时立即回玩家，避免镜头留在远端
    if (camera.commandCameraControl === true && (
      this.dialogueSystem?.isDialogueActive?.() === true
      || this.isTransitioning === true
      || this.playerEntity?.isDead === true
      || this.isPlayerActionLocked?.() === true
    )) {
      this.exitCommandCamera({ smooth: false });
    }

    const minZoom = this._getCameraMinZoom();
    if (minZoom !== this._cameraMinZoomApplied || this._cameraMaxZoomApplied !== 2) {
      camera.setZoomLimits(minZoom, 2);
      this._cameraMinZoomApplied = minZoom;
      this._cameraMaxZoomApplied = 2;
    }

    // 双指捏合缩放（抬起一指后的防误触由 InputManager 自身 touch.moved 处理）
    const touchPointsMap = inputManager.touch?.points;
    if (touchPointsMap && touchPointsMap.size >= 2) {
      // 多指手势后剩余单指不触发镜头平移，直到全部手指抬起，防止捏合收尾镜头跳变
      this._commandTouchSuppressPan = true;
      this._commandTouchPan = null;
      if (!worldInputBlocked && typeof inputManager.getTouchPoints === 'function') {
        const pts = inputManager.getTouchPoints();
        if (pts.length >= 2) {
          const dx = pts[1].x - pts[0].x;
          const dy = pts[1].y - pts[0].y;
          const dist = Math.hypot(dx, dy);
          if (dist > 4) {
            if (this._cameraPinchLastDist > 4) {
              const ratio = dist / this._cameraPinchLastDist;
              const anchor = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
              camera.setZoomTarget((camera.targetZoom || camera.zoom || 1) * ratio, anchor);
            }
            this._cameraPinchLastDist = dist;
          }
        }
      } else {
        this._cameraPinchLastDist = 0;
      }
      return;
    }
    this._cameraPinchLastDist = 0;
    if (!touchPointsMap || touchPointsMap.size === 0) this._commandTouchSuppressPan = false;

    // 自由镜头平移（中键拖拽 / 自由镜头下单指拖动），不改变 WASD 角色移动语义
    this._updateCommandCameraPan(inputManager, camera, worldInputBlocked);

    if (worldInputBlocked) return;
    // 手柄缩放：按住方向键 ←（DPAD_LEFT）+ 右摇杆（上推缩小、下推放大）
    if (this._updatePadStickZoomInput(camera, deltaTime, worldInputBlocked)) return;

    // 亲卫队 HUD（F 键非模态面板）悬停时滚轮留给本帧稍后的 _handleHudScroll 滚成员列表，主场景不抢消费；
    // 不清零：若 HUD 未消费，帧末 InputManager.update() 会自动清空 wheelDelta，不会跨帧残留。
    if (this._isPointerOverCompanionHud(inputManager)) return;
    const delta = inputManager.consumeWheelDelta?.();
    if (delta && delta.y) {
      // 二段轻确认：缩到下限后第一次下滚只提示，250ms 后再下滚一次立即进大地图；2.4s 无续动超时取消
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (this._cameraZoomFloorArmed === true && now - (this._cameraZoomFloorArmedAt || 0) > 2400) {
        this._cameraZoomFloorArmed = false;
      }
      if (delta.y > 0 && (camera.targetZoom || camera.zoom || 1) <= (camera.minZoom || 0.5) + 0.001) {
        if (this._cameraZoomFloorArmed === true) {
          if (now - (this._cameraZoomFloorArmedAt || 0) >= 250) {
            this._cameraZoomFloorArmed = false;
            if (this.toggleWorldMap?.() === true) return;
          }
        } else {
          this._cameraZoomFloorArmed = true;
          this._cameraZoomFloorArmedAt = now;
          this._showScreenTip?.('已到最小视野，再向下滚一次进入战略大地图', { title: '视野拉远' });
        }
      } else {
        this._cameraZoomFloorArmed = false;
      }
      const factor = Math.exp(-delta.y * 0.0014);
      const next = (camera.targetZoom || camera.zoom || 1) * factor;
      const anchor = typeof inputManager.getMousePosition === 'function'
        ? inputManager.getMousePosition()
        : null;
      camera.setZoomTarget(next, anchor);
    }
  }

  /**
   * 主场景手柄缩放：按住方向键 ←（PadButton.DPAD_LEFT = 14，当前无虚拟键绑定）+ 右摇杆。
   * 上推（y<0）缩小、下推（y>0）放大；加修饰键避免抢占右摇杆的战斗瞄准用途。
   * 缩到 minZoom 后继续上推：右摇杆回中式二段确认进入战略大地图（一直推不回中不切）。
   */
  _updatePadStickZoomInput(camera, deltaTime, worldInputBlocked) {
    const gamepad = this.inputManager?.gamepad || this.gamepad || null;
    if (!gamepad || gamepad.isConnected?.() !== true) {
      this._cameraZoomPadFloorArmed = false;
      return false;
    }
    const modDown = gamepad.isButtonDown?.(14) === true;
    if (!modDown || worldInputBlocked) {
      this._cameraZoomPadFloorArmed = false;
      this._cameraZoomPadStickReleased = true;
      return false;
    }

    const stick = gamepad.rightStick || gamepad.getAimVector?.() || null;
    const x = Number(stick?.x) || 0;
    const y = Number(stick?.y) || 0;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this._cameraZoomPadFloorArmed === true && now - (this._cameraZoomPadFloorArmedAt || 0) > 2400) {
      this._cameraZoomPadFloorArmed = false;
    }

    if (Math.hypot(x, y) < 0.25) {
      this._cameraZoomPadStickReleased = true;
      return true;
    }
    if (Math.abs(y) < 0.4 || Math.abs(y) <= Math.abs(x)) return true;

    const rawDt = Number(deltaTime);
    const dtSec = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(0.05, rawDt > 1 ? rawDt / 1000 : rawDt) : 0.016;
    const factor = Math.exp(y * 2.4 * dtSec);

    // 上推缩小到下限后：回中式二段确认进大地图
    if (factor < 1 && (camera.targetZoom || camera.zoom || 1) <= (camera.minZoom || 0.5) + 0.001) {
      if (this._cameraZoomPadFloorArmed === true && this._cameraZoomPadStickReleased === true) {
        this._cameraZoomPadFloorArmed = false;
        this._cameraZoomPadStickReleased = false;
        if (this.toggleWorldMap?.() === true) return true;
      } else if (this._cameraZoomPadFloorArmed !== true) {
        this._cameraZoomPadFloorArmed = true;
        this._cameraZoomPadFloorArmedAt = now;
        this._cameraZoomPadStickReleased = false;
        this._showScreenTip?.('已到最小视野，右摇杆回中后再上推一次进入战略大地图', { title: '视野拉远' });
      }
      return true;
    }

    if (factor >= 1) this._cameraZoomPadFloorArmed = false;
    const next = (camera.targetZoom || camera.zoom || 1) * factor;
    camera.setZoomTarget(next, null);
    return true;
  }

  canToggleCommandCamera() {
    if (!this.camera && !this.context?.camera?.instance) return false;
    if (this.dialogueSystem?.isDialogueActive?.() || this.isPlayerActionLocked?.()) return false;
    return this.isTransitioning !== true;
  }

  toggleCommandCamera() {
    const camera = this.context?.camera?.instance || this.camera;
    if (!camera) return false;
    if (camera.commandCameraControl === true) {
      this.exitCommandCamera({ smooth: true });
      this._showScreenTip?.('已返回角色跟随镜头', { title: '镜头模式' });
      return false;
    }
    if (!this.canToggleCommandCamera()) return false;
    const entered = this.enterCommandCamera();
    if (entered) {
      const keyPhrase = InputHints?.actions?.camera_mode ? InputHints.phrase('camera_mode') : '按 V 键';
      const hint = this.isMobileLayout === true
        ? `自由指挥镜头：单指拖动平移、双指缩放，${keyPhrase}返回跟随`
        : `自由指挥镜头：按住鼠标中键拖拽平移、滚轮缩放，${keyPhrase}返回跟随`;
      this._showScreenTip?.(hint, { title: '镜头模式' });
    }
    return entered;
  }

  enterCommandCamera() {
    const camera = this.context?.camera?.instance || this.camera;
    if (!camera) return false;
    camera.commandCameraControl = true;
    camera.smoothFollow = false;
    this._commandMiddlePan = null;
    this._commandTouchPan = null;
    return true;
  }

  exitCommandCamera({ smooth = true } = {}) {
    const camera = this.context?.camera?.instance || this.camera;
    if (!camera) return false;
    camera.commandCameraControl = false;
    this._commandMiddlePan = null;
    this._commandTouchPan = null;
    this.cameraSeek = null;
    this.minimap?.clearSeek?.();
    const flying = this.flightSystem?.isPlayerFlying?.() === true;
    if (!flying) camera.externalControl = false;
    const playerPos = this.playerEntity?.getComponent?.('transform')?.position;
    if (!smooth || !playerPos || !camera.target) {
      camera.smoothFollow = false;
      if (playerPos && !flying) camera.setPosition(playerPos.x, playerPos.y);
    } else if (!flying) {
      camera.beginSmoothFollow?.(0.15);
    }
    return true;
  }

  /** 自由指挥镜头平移：仅中键拖拽（PC）或单指拖动（自由镜头触屏），不抢左/右键与 WASD */
  _updateCommandCameraPan(inputManager, camera, worldInputBlocked) {
    const active = camera.commandCameraControl === true && !worldInputBlocked;
    const zoom = Number(camera.zoom) > 0 ? Number(camera.zoom) : 1;

    const middleDown = active && inputManager.isMouseButtonDown?.(1) === true;
    if (middleDown) {
      const mx = Number(inputManager.mouse?.x) || 0;
      const my = Number(inputManager.mouse?.y) || 0;
      const drag = this._commandMiddlePan;
      if (drag) {
        const dx = mx - drag.lastX;
        const dy = my - drag.lastY;
        if (dx !== 0 || dy !== 0) {
          const moveX = -dx / zoom;
          const moveY = -dy / zoom;
          camera.position.x += moveX;
          camera.position.y += moveY;
          if (camera._zoomAnchor) {
            camera._zoomAnchor.worldX += moveX;
            camera._zoomAnchor.worldY += moveY;
          }
          drag.lastX = mx;
          drag.lastY = my;
        }
      } else {
        this._commandMiddlePan = { lastX: mx, lastY: my };
      }
      if (inputManager.mouse) inputManager.mouse.handled = true;
    } else {
      this._commandMiddlePan = null;
    }

    const touchActive = active
      && inputManager.mouse?.isTouch === true
      && inputManager.mouse?.isDown === true
      && inputManager.touch?.points?.size === 1
      && this._commandTouchSuppressPan !== true;
    if (touchActive) {
      const mx = Number(inputManager.mouse.x) || 0;
      const my = Number(inputManager.mouse.y) || 0;
      let pan = this._commandTouchPan;
      if (!pan) {
        pan = this._commandTouchPan = { startX: mx, startY: my, lastX: mx, lastY: my, active: false };
      }
      if (!pan.active) {
        const totalDx = mx - pan.startX;
        const totalDy = my - pan.startY;
        if (totalDx * totalDx + totalDy * totalDy > 36) pan.active = true;
      }
      if (pan.active) {
        const dx = mx - pan.lastX;
        const dy = my - pan.lastY;
        if (dx !== 0 || dy !== 0) {
          const moveX = -dx / zoom;
          const moveY = -dy / zoom;
          camera.position.x += moveX;
          camera.position.y += moveY;
          if (camera._zoomAnchor) {
            camera._zoomAnchor.worldX += moveX;
            camera._zoomAnchor.worldY += moveY;
          }
          pan.lastX = mx;
          pan.lastY = my;
        }
        inputManager.mouse.dragged = true;
        if (inputManager.touch) inputManager.touch.moved = true;
      }
    } else {
      this._commandTouchPan = null;
    }
  }

  /** PC 功能按钮（轻功/投掷/格挡/背包）作为一组水平居中。 */
  layoutPCFunctionButtons(width, height) {
    return this._ensurePanelLayout().layoutPCFunctionButtons(width, height);
  }

  /** 窗口大小变化：采用宿主给出的运行时逻辑视口，缺省时回退参考分辨率。 */
  onResize(width, height) {
    const fallback = this.presentationProfile.logicalResolution;
    const nextWidth = Number(width) > 0 ? Math.floor(width) : fallback.width;
    const nextHeight = Number(height) > 0 ? Math.floor(height) : fallback.height;
    return this._ensurePanelLayout().onResize(nextWidth, nextHeight);
  }

  /**
   * 创建玩家实体 - 子类可覆盖
   */
  createPlayerEntity(data = {}) {
    if (!this.playerLifecycle) {
      throw new Error('BaseGameScene: player lifecycle is not initialized');
    }
    this.playerEntity = this.playerLifecycle.createOrInherit(data);
    return this.playerEntity;
  }

  /**
   * 绑定UI面板到玩家实体（兼容入口，委托给场景 HUD 组合器）
   */
  bindUIPanelsToPlayer(player = this.playerEntity, options = {}) {
    return this._ensurePanelLayout().bindPlayer(player, options);
  }

  /**
   * 底部小型弹窗的设备无关模态输入入口。
   * 空间交互选择优先于物品获得弹窗，两者都由 SceneInputFlow 阻断世界输入。
   * @returns {boolean} 弹窗是否接管本帧输入
   * @private
   */
  _handleGainedPopupInput(context = {}) {
    const inputManager = context.inputManager || this.inputManager;
    const gamepad = context.gamepad || this.inputManager?.gamepad;
    if (this.interactionChoiceView?.visible) {
      return this.interactionChoiceView.handleInput({
        inputManager,
        gamepad,
        viewWidth: this.logicalWidth,
        viewHeight: this.logicalHeight
      }) === true;
    }
    return this.itemGainedPopup?.handleInput?.({ inputManager, gamepad }) === true;
  }

  /** 手柄战斗控制器每帧驱动：产出意图并执行对应操作。 */
  _updateGamepadCombat() {
    return this._ensureCombatActions().updateGamepadCombat();
  }

}

export default BaseGameSceneBehaviors;
