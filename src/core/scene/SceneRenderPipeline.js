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

import { Logger } from '../Logger.js';
import { GroundMarkerRenderer } from '../../rendering/GroundMarkerRenderer.js';
import { LightGlowRenderer } from '../../rendering/LightGlowRenderer.js';
import { OcclusionFadeController } from '../../rendering/OcclusionFade.js';
import { ShadowRenderer } from '../../rendering/ShadowRenderer.js';
import { HudCanvasCache } from '../../ui/HudCanvasCache.js';
import { FogOfWarRenderer } from '../../rendering/FogOfWarRenderer.js';

/** 物品发光源单帧上限（光晕 + 阴影点光源共用，防滥用拖垮阴影批量 pass）。 */
const MAX_GLOW_SOURCES = 32;

const WORLD_PHASE_NAMES = Object.freeze([
  'renderBackground', 'renderGroundMarkers', 'renderPickups',
  'renderWorldObjects', 'renderWorldEffects', 'renderFogOfWar'
]);

/** 天气 id → 中文显示名（时间/气候小窗用）。 */
const TIME_WEATHER_LABELS = Object.freeze({
  clear: '晴朗', breeze: '微风', wind: '大风', lightRain: '小雨',
  heavyRain: '大雨', lightFog: '薄雾', heavyFog: '浓雾', storm: '风暴'
});

/** 战斗状态徽章：脱战倒数仅剩该秒数内（真正要脱离战斗）才显示倒计时秒数。 */
const COMBAT_EXIT_SECONDS_SHOWN = 2;

/**
 * 受控攀爬的排序抬升量（叠加在被攀爬物本体包围盒底边之上）。
 * 必须大于依附在被攀爬物上的节点可能使用的最大 sortYOffset（当前苹果丛 80），
 * 否则攀爬玩家会排在树冠果丛之后、被苹果贴图盖住。
 */
const CLIMB_SORT_BOOST = 96;

/**
 * 「关闭游戏界面」（系统菜单勾选，2026-12-07）隐藏的屏幕层集合：
 * 默认显示的功能按键/功能框（HUD、按钮组、小地图、徽章、任务追踪、指令环等）。
 * 保留层：大气/光晕/技能与战斗特效/飘字/战斗反馈/转场；对话在模态层顶层同样保留——
 * 世界表现与剧情演出不受影响，游戏功能正常。
 */
const UI_CHROME_HIDDEN_SCREEN_LAYERS = new Set([
  'renderTutorial',
  'renderTaskGraph',
  'renderGatheringProgress',
  'renderBottomControlBar',
  'renderPlayerResourceBars',
  'renderAttackButton',
  'renderBlockButton',
  'renderArmyButton',
  'renderLegionButton',
  'renderQuestButton',
  'renderJumpButton',
  'renderFlightButton',
  'renderThrowButton',
  'renderBagButton',
  'renderSettingsButton',
  'renderDodgeButton',
  'renderSitButton',
  'renderLieButton',
  'renderPlayerHud',
  'renderBossStatusHud',
  'renderMinimap',
  'renderCityStateSummary',
  'renderWarSupply',
  'renderTimeWeatherBadge',
  'renderStatusBadges',
  'renderCombatState',
  'renderMinimapExpanded',
  'renderArmyCommandFlow',
  'renderCampBuildOverlay',
  'renderCombatUi',
  'renderFormationHud',
  'renderMainBannerHud',
  'renderPerformanceMonitor'
]);

/**
 * SceneRenderPipeline - Canvas 2D 场景渲染编排（框架级）
 *
 * 场景持有内容与 UI 实例，本类固定世界、屏幕 UI 与最高层弹窗的绘制顺序。
 * atmosphere 统一由 context.services.campfire.renderAtmosphere 提供。
 */
export class SceneRenderPipeline {
  /** @param {{scene:Object, context?:Object, worldLayers?:Function[], screenLayers?:Function[], modalLayers?:Function[]}|Object} config */
  constructor(config) {
    this.scene = config?.scene || config;
    this.context = config?.context || this.scene?.context || null;
    this.worldLayers = config?.worldLayers || [
      (scene, ctx) => scene.renderBackground(ctx),
      (_scene, ctx) => this._renderGroundMarkers(ctx),
      (scene, ctx) => this._renderPickups(scene, ctx),
      (scene, ctx) => scene.renderWorldObjects(ctx),
      (_scene, ctx) => this._renderWorldEffects(ctx),
      (_scene, ctx) => this._renderFogOfWar(ctx)
    ];
    this.screenLayers = config?.screenLayers || [
      (scene, ctx) => {
        const atmosphere = this.context?.services?.campfire;
        if (typeof atmosphere?.renderAtmosphere !== 'function') {
          throw new Error('SceneRenderPipeline requires context.services.campfire.renderAtmosphere');
        }
        const runtime = this._atmosphereRuntime;
        runtime.timeSystem = scene.timeSystem;
        runtime.weatherSystem = scene.weatherSystem;
        runtime.playerEntity = this.context?.player?.entity || null;
        runtime.camera = this.context?.camera?.instance || null;
        runtime.viewBounds = this._viewBounds || null;
        runtime.loadedCoverage = this.context?.world?.loadedCoverage || null;
        runtime.width = scene.logicalWidth;
        runtime.height = scene.logicalHeight;
        return atmosphere.renderAtmosphere(ctx, runtime);
      },
      // 物品光晕必须画在时间蒙版之后：夜里光要"打穿"黑幕才看得见地面被照亮
      (_scene, ctx) => this._renderGlowHalos(ctx),
      (_scene, ctx) => this._renderSkillEffects(ctx),
      (_scene) => this._renderCombatEffects(),
      (_scene, ctx) => this._renderFloatingTexts(ctx),
      (scene, ctx) => scene.tutorialSystem?.render(ctx),
      (_scene, ctx) => this._renderCombatHud(ctx),
      // 军阵状态徽章 + 减员动画（模块 16 阶段 3）：按有效编制层级展示数量/共享 HP 池
      (scene, ctx) => scene.formationHud?.render?.(ctx),
      // 主将大旗指挥范围圈（模块 17）：只显示发号司令范围，不限制主将移动
      (scene, ctx) => scene.mainBannerSystem?.render?.(ctx),
      (_scene, ctx) => {
        const rect = this.context?.ui?.layout?.getScreenHudRect?.('taskTracker') || null;
        if (rect) this.context?.ui?.taskGraph?.render?.(ctx, rect);
      },
      (_scene, ctx) => this.context?.presentation?.gatheringProgress
        ?.render?.(ctx, { width: _scene.logicalWidth, height: _scene.logicalHeight }),
      (_scene, ctx) => this.context?.ui?.bottomControlBar?.render?.(ctx),
      // 玩家怒气/体力条：紧贴底部按钮条左侧/右侧上方（2026-12-18 用户裁定）
      (scene, ctx) => scene.playerResourceBars?.render?.(ctx),
      (scene, ctx) => scene.attackButton?.render(ctx),
      (scene, ctx) => scene.blockButton?.render(ctx),
      (scene, ctx) => scene.armyButton?.render(ctx),
      (scene, ctx) => scene.legionButton?.render(ctx),
      (scene, ctx) => scene.questButton?.render(ctx),
      (scene, ctx) => scene.jumpButton?.render(ctx),
      (scene, ctx) => scene.flightButton?.render(ctx),
      (scene, ctx) => scene.throwButton?.render(ctx),
      (scene, ctx) => scene.bagButton?.render(ctx),
      (scene, ctx) => scene.settingsButton?.render(ctx),
      // 闪避按钮（此前遗漏：visible/onboarding 状态正常但从不进入渲染列表）
      (scene, ctx) => scene.dodgeButton?.render(ctx),
      // 坐下 / 躺下姿态按钮
      (scene, ctx) => scene.sitButton?.render(ctx),
      (scene, ctx) => scene.lieButton?.render(ctx),
      (_scene, ctx) => this.context?.ui?.playerStatusHUD?.render?.(ctx),
      // Boss 血条与技能条：与物品信息框同槽位（屏幕顶部居中，宽度接近半屏）
      (scene, ctx) => scene.bossStatusHud?.render?.(ctx),
      // 常态小地图：在时间/天气、战斗状态徽章之下
      (scene, ctx) => { if (scene.minimap && !scene.minimap.expanded) scene.minimap.render(ctx); },
      (_scene, ctx) => this.context?.ui?.cityStateSummary?.render?.(ctx),
      (_scene, ctx) => this.context?.ui?.warSupply?.render?.(ctx),
      (_scene, ctx) => this.context?.ui?.layout?.isOnboardingComponentVisible?.('timeWeatherBadge') !== false
        && this.renderTimeWeatherBadge(ctx),
      // 资源读数 + 军团徽章（小地图左侧/下方；providers 未注入则整块不渲染）
      (_scene, ctx) => this.context?.ui?.statusBadges?.render?.(ctx, {
        supplyRect: this.context?.ui?.layout?.getScreenHudRect?.('supplyReadout') || null,
        armyRect: this.context?.ui?.layout?.getScreenHudRect?.('armyBadge') || null
      }),
      (scene, ctx) => scene.renderCombatStateUI(ctx),
      // 扩展中地图：压在时间/天气、战斗状态徽章之上（徽章不遮挡放大的地图）
      (scene, ctx) => { if (scene.minimap?.expanded) scene.minimap.render(ctx); },
      (scene, ctx) => scene.armyCommandFlow?.render(ctx),
      // 战场指挥轮盘/选点光标（模块 15 · M15-1）：无轮盘且无选点态时零绘制
      (scene, ctx) => scene.armyCommandInput?.renderWheel?.(ctx),
      // 营地营建叠加层：建造模式 ghost（选址锚点/栅栏环预览/调整高亮），无建造模式时零绘制
      (scene, ctx) => scene.campFoundation?.renderWorldOverlay?.(ctx),
      (scene, ctx) => { if (scene.isTransitioning) scene.renderTransition(ctx); },
      (scene, ctx) => { if (scene.performanceMonitor?.enabled) scene.performanceMonitor.render(ctx); }
    ];
    this.screenLayerNames = config?.screenLayerNames || Object.freeze([
      'renderAtmosphere',
      'renderGlowHalos',
      'renderSkillEffects',
      'renderCombatEffects',
      'renderFloatingText',
      'renderTutorial',
      'renderCombatUi',
      'renderFormationHud',
      'renderMainBannerHud',
      'renderTaskGraph',
      'renderGatheringProgress',
      'renderBottomControlBar',
      'renderPlayerResourceBars',
      'renderAttackButton',
      'renderBlockButton',
      'renderArmyButton',
      // 与 screenLayers 逐层对齐（legionButton 曾漏登记，此后所有层名右移一格，
      // 帧剖面叶子热点归因整体错位）
      'renderLegionButton',
      'renderQuestButton',
      'renderJumpButton',
      'renderFlightButton',
      'renderThrowButton',
      'renderBagButton',
      'renderSettingsButton',
      'renderDodgeButton',
      'renderSitButton',
      'renderLieButton',
      'renderPlayerHud',
      'renderBossStatusHud',
      'renderMinimap',
      'renderCityStateSummary',
      'renderWarSupply',
      'renderTimeWeatherBadge',
      'renderStatusBadges',
      'renderCombatState',
      'renderMinimapExpanded',
      'renderArmyCommandFlow',
      'renderArmyCommandWheel',
      'renderCampBuildOverlay',
      'renderTransition',
      'renderPerformanceMonitor'
    ]);
    this.modalLayers = config?.modalLayers || [
      Object.assign((_scene, ctx) => this.context?.ui?.backpack?.render?.(ctx), { modalName: 'backpack' }),
      // 军团指挥条面板（与背包开关解绑：可见性只由军团名册/指挥条按钮驱动）
      Object.assign((_scene, ctx) => this.context?.ui?.companionList?.render?.(ctx), { modalName: 'companionList' }),
      // 军团面板（「军团」按钮 / 徽章点击入口：将领区 / 兵种名册 / 战略指令 / 征兵）
      Object.assign((_scene, ctx) => this.context?.ui?.legionPanel?.render?.(ctx), { modalName: 'legionPanel' }),
      // 任务总览（只读 TaskGraph；与左上角任务追踪同源）
      Object.assign((_scene, ctx) => this.context?.ui?.taskJournal?.render?.(ctx), { modalName: 'taskJournal' }),
      // 历史战报（独立战报存储只读列表/详情；模块 17）
      Object.assign((_scene, ctx) => this.context?.ui?.battleReport?.render?.(ctx), { modalName: 'battleReport' }),
      // 营建面板（军营营帐交互入口：单体建筑选址 + 栅栏环成圈/调整）
      Object.assign((_scene, ctx) => this.context?.ui?.campBuild?.render?.(ctx), { modalName: 'campBuild' }),
      // 扎营选址面板（外形/尺寸 chips + 营址状态 + 确认扎营/取消；漏登记则面板永不渲染）
      Object.assign((_scene, ctx) => this.context?.ui?.campSite?.render?.(ctx), { modalName: 'campSite' }),
      // 统一成长面板属于模态 UI，只从显式 SceneContext 读取。
      Object.assign((_scene, ctx) => this.context?.ui?.progression?.render?.(ctx), { modalName: 'progression' }),
      Object.assign((scene, ctx) => scene.notificationSystem?.render(ctx), { modalName: 'notifications' }),
      // 实体信息弹窗（拾取弹窗可见时垂直堆叠于其上方，此处绘制顺序仅兜底）
      Object.assign((scene, ctx) => scene.entityInspectPanel?.render(ctx), { modalName: 'entityInspectPanel' }),
      // 战场信息弹窗（军团战斗中的战场态势总览：敌我战力/兵力/将领存活，屏幕中上部）
      Object.assign((scene, ctx) => scene.battleInfoPanel?.render(ctx), { modalName: 'battleInfoPanel' }),
      Object.assign((scene, ctx) => scene.itemGainedPopup?.render(ctx), { modalName: 'itemGainedPopup' }),
      Object.assign((scene, ctx) => scene.interactionChoiceView?.render(ctx), { modalName: 'interactionChoice' }),
      // 手柄右摇杆光标十字准星（点选观察者的屏幕空间指示）
      Object.assign((scene, ctx) => scene.entitySelection?.renderScreen?.(ctx), { modalName: 'entitySelectCursor' }),
      Object.assign((scene, ctx) => scene.gamepadPanel?.render(ctx), { modalName: 'gamepadPanel' }),
      Object.assign((scene, ctx) => scene.skillWheelOverlay?.render(ctx), { modalName: 'skillWheel' }),
      // 对白（含选项框）：置于所有模态层最上方，压过物品信息面板、物品弹窗、选中目标信息卡、
      // 主将大旗/单位头顶标签等一切 HUD/模态信息；全屏过场/大地图仍在 renderPostPipeline 压在其上。
      Object.assign((_scene, ctx) => this.context?.ui?.dialogueBox?.render?.(ctx), { modalName: 'dialogueBox' })
    ];
    /** 每帧复用的世界 Y-sort 队列与实体包装项，容量只增不减。 */
    this._worldQueue = [];
    this._entityQueueItems = [];
    this._entitySortBuffer = [];
    this._terrainBuffer = [];
    this._atmosphereRuntime = {
      timeSystem: null, weatherSystem: null, playerEntity: null,
      camera: null, viewBounds: null, loadedCoverage: null, width: 0, height: 0
    };
    this._campfireRenderRuntime = { particleSystem: null, width: 0, height: 0 };
    /** 大物件遮挡玩家渐隐：每帧复用的候选缓冲 + 控制器 */
    this._occluderBuffer = [];
    this._occluderPool = [];
    this._occlusionPlayer = null;
    this._occlusionFade = new OcclusionFadeController();
    /** 参数化贴地阴影：实体批量 pass + 光照运行时（scene.lighting + 营火点光源） */
    this._shadowRenderer = new ShadowRenderer();
    /** 局部战争迷雾离屏雾布（按需建 canvas，off 时零像素开销）；小地图通过 scene.fogOfWarRenderer 复用同一张雾布 */
    this._fogOfWarRenderer = new FogOfWarRenderer();
    this._viewBounds = null;
    /** 常驻 HUD 静态内容缓存：内容不变时每帧只 blit，不重复 fillText/stroke */
    this._timeWeatherCache = new HudCanvasCache();
    this._combatStateCache = new HudCanvasCache();
    this._shadowLightingRuntime = {
      directionX: -0.6, directionY: -0.8, elevation: 0.72, strength: 0.9,
      pointLights: []
    };
    /** 物品发光源（实体 glowProfile + 拾取物 glow）：每帧复用缓冲，
     * 同时供阴影点光源注入与光晕绘制 pass 消费。 */
    this._glowSources = [];
    /** 发光源/点光源条目池（容量只增不减）：_glowSources 与 pointLights 每帧
     * 截断重建但引用存于池中，热路径零对象分配。 */
    this._glowSourcePool = [];
    this._pointLightPool = [];
    this._glowSourceCount = 0;
    /** 短时世界动作 / 施工表现队列项：预分配 + 构造期闭包（render 读实例字段，
     * 帧内只更新字段值，不再每帧创建闭包对象）。 */
    this._activeWorldAction = null;
    this._worldActionCtx = null;
    this._worldActionQueueItem = {
      type: 'worldAction', y: 0, sortPriority: 1,
      render: () => {
        const action = this._activeWorldAction;
        if (action) action.render(this._worldActionCtx);
      }
    };
    this._activeConstructionFx = null;
    this._constructionFxCtx = null;
    this._constructionFxQueueItem = {
      type: 'constructionFx', y: 0, sortPriority: 2,
      render: () => {
        const fx = this._activeConstructionFx;
        if (fx) fx.render(this._constructionFxCtx);
      }
    };
  }

  render(ctx) {
    const scene = this.scene;
    const context = this.context || scene.context || null;
    const worldReadyGate = context?.services?.worldReadyGate || scene._worldReadyGate || null;
    const worldGateState = worldReadyGate?.status?.state;
    // 世界资源尚未收敛时不得进入相机投影，避免默认坐标与程序化地形闪现。
    if (worldGateState && worldGateState !== 'ready' && worldGateState !== 'timedOut') {
      if (typeof scene.renderLoadingBackground === 'function') scene.renderLoadingBackground(ctx);
      else {
        ctx.fillStyle = '#1f1a14';
        ctx.fillRect(0, 0, scene.logicalWidth || ctx.canvas?.width || 0, scene.logicalHeight || ctx.canvas?.height || 0);
      }
      return;
    }

    const camera = context?.camera?.instance || null;
    const frameProfile = scene.debugMode === true && scene._framePerformanceProfile?.current
      ? scene._framePerformanceProfile.current
      : null;
    const trackDrawCalls = scene.performanceMonitor?.shouldTrackDrawCalls?.() === true;
    if (trackDrawCalls) {
      scene._drawCallCount = 0;
      if (scene._drawCallProxied && scene._drawCallProxyContext !== ctx) {
        scene._teardownDrawCallCounter?.();
      }
      if (!scene._drawCallProxied) scene._setupDrawCallCounter(ctx);
    } else if (scene._drawCallProxied) {
      scene._teardownDrawCallCounter?.();
      scene._drawCallCount = 0;
    }

    ctx.fillStyle = '#1a1a2e';
    ctx.fillRect(0, 0, scene.logicalWidth, scene.logicalHeight);
    ctx.save();
    const viewBounds = camera.getViewBounds();
    this._viewBounds = viewBounds;
    const zoom = Number(camera.zoom) > 0 ? Number(camera.zoom) : 1;
    if (zoom !== 1) ctx.scale(zoom, zoom);
    ctx.translate(-viewBounds.left, -viewBounds.top);

    for (let index = 0; index < this.worldLayers.length; index++) {
      const startedAt = frameProfile ? performance.now() : 0;
      this.worldLayers[index](scene, ctx);
      if (frameProfile) {
        const name = WORLD_PHASE_NAMES[index] || `renderWorldLayer${index}`;
        frameProfile[name] = performance.now() - startedAt;
      }
    }
    ctx.restore();

    if (this.screenLayers.length > 0) {
      const atmosphereStartedAt = frameProfile ? performance.now() : 0;
      this.screenLayers[0](scene, ctx);
      if (frameProfile) {
        const name = this.screenLayerNames[0] || 'renderScreenLayer0';
        frameProfile[name] = performance.now() - atmosphereStartedAt;
      }
    }
    const screenUiStartedAt = frameProfile ? performance.now() : 0;
    // 「关闭游戏界面」门控（系统菜单勾选）：默认显示的 HUD/按钮/面板层全部跳过
    const chromeHidden = scene.uiChromeHidden === true;
    for (let index = 1; index < this.screenLayers.length; index++) {
      const name = this.screenLayerNames[index] || `renderScreenLayer${index}`;
      if (chromeHidden && UI_CHROME_HIDDEN_SCREEN_LAYERS.has(name)) continue;
      const layerStartedAt = frameProfile ? performance.now() : 0;
      this.screenLayers[index](scene, ctx);
      if (frameProfile) {
        frameProfile[name] = performance.now() - layerStartedAt;
      }
    }
    if (frameProfile) frameProfile.renderScreenUi = performance.now() - screenUiStartedAt;

    // 模态层固定高于常规 HUD，防止背包与获得物品弹窗被覆盖。
    // 「关闭游戏界面」时模态面板一并隐藏（用户主动打开的面板也归入「界面」），
    // 仅保留剧情交互选项（interactionChoice）——隐藏它会卡住剧情流程。
    const modalStartedAt = frameProfile ? performance.now() : 0;
    this.modalLayers.forEach((layer, index) => {
      const modalName = layer.modalName || '';
      if (chromeHidden && modalName !== 'interactionChoice' && modalName !== 'dialogueBox') return;
      const layerStartedAt = frameProfile ? performance.now() : 0;
      layer(scene, ctx);
      if (frameProfile) {
        // 逐层计时：renderModalUi 聚合值异常时可直接定位具体模态层
        frameProfile[`renderModalLayer[${layer.modalName || index}]`] = performance.now() - layerStartedAt;
      }
    });
    if (frameProfile) frameProfile.renderModalUi = performance.now() - modalStartedAt;

    const postStartedAt = frameProfile ? performance.now() : 0;
    scene.renderPostPipeline?.(ctx);
    if (frameProfile) frameProfile.renderPostPipeline = performance.now() - postStartedAt;
  }

  renderWorldObjects(ctx) {
    const scene = this.scene;
    const context = this.context || scene.context || null;
    const entities = context?.entities?.all || [];
    const terrains = this._terrainBuffer;
    terrains.length = 0;
    const worldTerrains = context?.world?.terrains;
    if (Array.isArray(worldTerrains)) {
      for (let index = 0; index < worldTerrains.length; index++) {
        if (worldTerrains[index]) terrains.push(worldTerrains[index]);
      }
    }
    if (terrains.length === 0 && context?.world?.terrain) terrains.push(context.world.terrain);
    const camera = context?.camera?.instance || null;
    const particleSystem = context?.presentation?.particleSystem || null;
    const frameProfile = scene.debugMode === true && scene._framePerformanceProfile?.current
      ? scene._framePerformanceProfile.current
      : null;
    const queueBuildStartedAt = frameProfile ? performance.now() : 0;
    const queue = this._worldQueue;
    queue.length = 0;

    for (const terrain of terrains) terrain.renderBelowDecorations?.(ctx);
    // 贴地阴影 pass：树影（按树逐个绘制，不做视口级离屏缓存）→ 实体影子（批量一次 drawImage/个）。
    // 全部画在 Y-sort 队列之前，保证影子贴地且被树冠/角色正确遮挡。
    this._assembleShadowLighting(scene, context);
    const treeShadowStartedAt = frameProfile ? performance.now() : 0;
    // L2 战术缩放档（zoom<0.85）：跳过无离屏缓存的逐棵树影，实体影子保留用于单位定位
    if (camera?.tacticalLod !== true) {
      for (const terrain of terrains) terrain.renderTreeShadows?.(ctx, this._shadowLightingRuntime, this._viewBounds);
    }
    if (frameProfile) frameProfile.shadowTree = performance.now() - treeShadowStartedAt;
    const entityShadowStartedAt = frameProfile ? performance.now() : 0;
    this._shadowRenderer.renderEntityShadows(ctx, entities, {
      viewBounds: this._viewBounds,
      lighting: this._shadowLightingRuntime
    });
    if (frameProfile) frameProfile.shadowEntities = performance.now() - entityShadowStartedAt;
    // 物品光晕不在这里画：必须落在时间蒙版之后（见 screenLayers 的 _renderGlowHalos），
    // 否则夜里会被夜色黑幕压暗，看起来"不发光"。这里只负责收集光源供阴影使用。
    const campfire = context?.services?.campfire || null;
    const campfireRuntime = this._campfireRenderRuntime;
    campfireRuntime.particleSystem = particleSystem;
    campfireRuntime.playerEntity = context?.player?.entity || null;
    campfireRuntime.width = scene.logicalWidth;
    campfireRuntime.height = scene.logicalHeight;
    campfire?.appendRenderItems?.(queue, ctx, campfireRuntime);
    // 短时世界动作呈现（烤肉/制皮等）：以锚点实体（工作台）脚底 y 参与 Y-sort——
    // 玩家在工作台前（y 更大）时角色盖住动作，在工作台后时动作盖住角色。
    // 排序基线再加 0.5px：工作台本体是与锚点同 y 的实体（sortPriority 2），
    // 同 y 时它会后画把肉挡住；抬 0.5px 让动作排在工作台之后、玩家（站位在其前方，
    // y 至少大 1px）之前——「肉叠在烤架上一层，但仍被站在架前的角色遮住」。
    const WORLD_ACTION_SORT_BIAS = 0.5;
    const worldAction = context?.presentation?.worldAction || null;
    const worldActionSortY = worldAction?.getSortY?.();
    // 短时世界动作（架桥/施工等）：预分配队列项 + 构造期闭包，帧内仅更新字段
    if (Number.isFinite(worldActionSortY)) {
      this._activeWorldAction = worldAction;
      this._worldActionCtx = ctx;
      const worldActionItem = this._worldActionQueueItem;
      worldActionItem.y = worldActionSortY + WORLD_ACTION_SORT_BIAS;
      queue.push(worldActionItem);
    }
    // 风态下发：摆动特效（M3 SwayFX）从天气系统读归一化风强/风向，地形装饰按此摆动
    const weatherSystem = context?.systems?.weather || scene.weatherSystem || null;
    const windState = weatherSystem?.getWindState?.() || null;
    const lodOptions = this._terrainLodOptions || (this._terrainLodOptions = { swayLow: false });
    lodOptions.swayLow = camera?.swayLowLod === true;
    for (const terrain of terrains) terrain.collectDecorations?.(queue, ctx, this._viewBounds, windState, lodOptions);
    particleSystem?.collectDepthSorted?.(queue, ctx, camera, this._viewBounds);

    let entityItemCount = 0;
    for (let i = 0, len = entities.length; i < len; i++) {
      const entity = entities[i];
      // 隐形实体（场景锚点等标记物）：声明 noRender 即不进渲染队列（设计文档 §5-①）
      if (entity?.noRender === true) continue;
      if (!this._isEntityVisible(entity)) continue;
      const position = entity.getComponent('transform')?.position;
      if (!position) continue;
      let item = this._entityQueueItems[entityItemCount];
      if (!item) {
        item = { type: 'entity', y: 0, sortPriority: 2, entity: null };
        this._entityQueueItems[entityItemCount] = item;
      }
      entityItemCount++;
      const corpseSortOffset = entity.isCorpse === true
        ? Number(entity.corpseDefinition?.presentation?.sortYOffset) || 0
        : 0;
      // 通用排序抬升（如依附树冠的资源节点）：把基线抬到所依附装饰物的脚底之上。
      const entitySortOffset = Number(entity.sortYOffset) || 0;
      let itemY = (terrains.length > 0 ? position.y : position.y - (position.z || 0) * 0.01)
        + corpseSortOffset + entitySortOffset;
      // 受控攀爬：玩家应绘制在被攀爬物（树/藤蔓）及其依附节点（如树冠上的果丛）
      // 之上——排序基线抬升到物体本体包围盒底边 + CLIMB_SORT_BOOST
      // （surfaceBounds 覆盖完整物件，比攀爬区/进入区更可靠），确保玩家在物体前方。
      if (entity === context?.player?.entity) {
        const climbPresentation = context?.systems?.locomotion?.getClimbPresentation?.(entity) || null;
        const surfaceBottom = Number(climbPresentation?.surfaceBounds?.maxY);
        if (Number.isFinite(surfaceBottom)) {
          itemY = Math.max(itemY, surfaceBottom + 1 + CLIMB_SORT_BOOST);
        }
      }
      item.y = itemY;
      item.sortPriority = 2;
      item.entity = entity;
      queue.push(item);
    }

    // 施工表现（建筑工人抡锤）：场景状态驱动的伪实体，以脚底 sortY 参与 Y-sort，
    // 玩家走近/走远时与工人正确前后遮挡；闭包绘制与营火/地形装饰队列项同款。
    const constructionFx = scene.shelterConstructionFx;
    if (constructionFx?.x != null && constructionFx?.render) {
      // 预分配队列项 + 构造期闭包（同 worldAction）
      this._activeConstructionFx = constructionFx;
      this._constructionFxCtx = ctx;
      const constructionFxItem = this._constructionFxQueueItem;
      constructionFxItem.y = Number(constructionFx.sortY) || Number(constructionFx.y) || 0;
      queue.push(constructionFxItem);
    }

    if (frameProfile) {
      let depthParticleCount = 0;
      for (let index = 0; index < queue.length; index++) {
        if (queue[index]?.type === 'particle') depthParticleCount++;
      }
      frameProfile.worldQueueBuild = performance.now() - queueBuildStartedAt;
      frameProfile.worldQueueLength = queue.length;
      frameProfile.visibleEntityCount = entityItemCount;
      frameProfile.worldDepthParticleCount = depthParticleCount;
    }
    const queueSortStartedAt = frameProfile ? performance.now() : 0;
    queue.sort((a, b) => (a.y - b.y) || ((a.sortPriority || 0) - (b.sortPriority || 0)));
    if (frameProfile) frameProfile.worldQueueSort = performance.now() - queueSortStartedAt;

    // 大物件遮挡玩家渐隐：排序后（拿到每项最终 sortY）扫描并更新 alpha
    const playerEntity = context?.player?.entity || null;
    this._updateOcclusionFade(playerEntity, queue);
    const queueDrawStartedAt = frameProfile ? performance.now() : 0;
    // 长帧诊断：按队列项类型分解绘制耗时（仅 debugMode 开销），定位 worldQueueDraw 光栅化元凶；
    // entity 额外记录最贵的前 3 个（名称+耗时），单个实体 ~1ms 级时直接点名。
    const typeTimes = frameProfile ? {} : null;
    const entityCosts = frameProfile ? [] : null;
    for (let i = 0, len = queue.length; i < len; i++) {
      const item = queue[i];
      const itemKey = item.type === 'entity' ? item.entity : item;
      const occlusionAlpha = this._occlusionFade.alphaFor(itemKey);
      const itemStartedAt = typeTimes ? performance.now() : 0;
      if (occlusionAlpha < 1) {
        ctx.save();
        ctx.globalAlpha *= Math.max(0.05, occlusionAlpha);
        if (item.type === 'entity') scene.renderEntity(ctx, item.entity);
        else item.render?.();
        ctx.restore();
      } else if (item.type === 'entity') scene.renderEntity(ctx, item.entity);
      else item.render?.();
      if (typeTimes) {
        const cost = performance.now() - itemStartedAt;
        typeTimes[item.type] = (typeTimes[item.type] || 0) + cost;
        if (item.type === 'entity' && item.entity) {
          entityCosts.push({ name: item.entity.name || item.entity.id || '?', cost });
        }
      }
    }
    if (frameProfile) {
      frameProfile.worldQueueDraw = performance.now() - queueDrawStartedAt;
      if (entityCosts.length > 0) {
        entityCosts.sort((left, right) => right.cost - left.cost);
        typeTimes.entityTop3 = entityCosts.slice(0, 3)
          .map(entry => `${entry.name}:${entry.cost.toFixed(1)}ms`)
          .join('，');
      }
      frameProfile.worldQueueDrawByType = typeTimes;
    }

    if (terrains.length === 0) return;
    for (const terrain of terrains) terrain.renderCliffs?.(ctx);
    scene._renderBuffZones?.(ctx);
    scene.renderSpeechBubbles?.(ctx);
  }

  /**
   * 组装本帧阴影光照（复用缓冲，零分配）：
   * 全局方向光取 scene.lighting（缺省内置值），点光源合并已点燃的营火。
   * @private
   */
  _assembleShadowLighting(scene, context) {
    const runtime = this._shadowLightingRuntime;
    // 公开本帧阴影光照引用，供选中框等表现对齐阴影几何（SceneEntitySelection）
    if (scene) scene._shadowLightingRuntime = runtime;
    const config = scene?.lighting || null;
    runtime.directionX = Number.isFinite(config?.directionX) ? config.directionX : runtime.directionX;
    runtime.directionY = Number.isFinite(config?.directionY) ? config.directionY : runtime.directionY;
    runtime.elevation = Number.isFinite(config?.elevation) ? config.elevation : 0.72;
    runtime.strength = Number.isFinite(config?.strength) ? config.strength : 0.9;
    const lights = runtime.pointLights;
    lights.length = 0;
    const lightPool = this._pointLightPool;
    // 场景配置点光源（池化条目：写入字段，不新建对象）
    if (Array.isArray(config?.pointLights)) {
      for (const light of config.pointLights) {
        if (light && Number.isFinite(light.x) && Number.isFinite(light.y) && light.radius > 0) {
          let entry = lightPool[lights.length];
          if (!entry) { entry = {}; lightPool[lights.length] = entry; }
          entry.x = light.x; entry.y = light.y;
          entry.radius = light.radius; entry.strength = light.strength ?? 0.8;
          lights.push(entry);
        }
      }
    }
    // 营火点燃时自动成为点光源（火光半径内实体影子背向营火）
    const campfire = context?.services?.campfire || null;
    const fire = campfire?.campfire;
    if (fire?.lit === true && Number.isFinite(fire.x) && Number.isFinite(fire.y)) {
      const radius = Number(campfire.presentation?.lightRadius);
      let entry = lightPool[lights.length];
      if (!entry) { entry = {}; lightPool[lights.length] = entry; }
      entry.x = fire.x; entry.y = fire.y;
      entry.radius = radius > 32 ? radius : 220;
      entry.strength = 0.85;
      lights.push(entry);
    }
    // 物品发光（glow 块）：worldProp 静物与地面拾取物声明 glow 时自动成为点光源
    for (const source of this._collectGlowSources(context)) {
      let entry = lightPool[lights.length];
      if (!entry) { entry = {}; lightPool[lights.length] = entry; }
      entry.x = source.x; entry.y = source.y;
      entry.radius = source.radius; entry.strength = source.intensity;
      lights.push(entry);
    }
  }

  /**
   * 收集本帧物品发光源（实体 glowProfile + 未拾取的地面物品 glow），复用缓冲零分配。
   * 供 _assembleShadowLighting（注入阴影点光源）与 _renderGlowHalos（画光晕）共用；
   * 光源顺序稳定（实体在前、拾取物在后），超上限截断。@private
   */
  _collectGlowSources(context) {
    const sources = this._glowSources;
    sources.length = 0;
    this._glowSourceCount = 0;
    const bounds = this._viewBounds || null;
    // worldProp 静物等实体（PlacementSpawner 注入的 glowProfile）
    const entities = context?.entities?.all;
    if (Array.isArray(entities)) {
      for (let i = 0; i < entities.length; i++) {
        const entity = entities[i];
        if (!entity || entity.active === false || !entity.glowProfile) continue;
        const position = entity.getComponent?.('transform')?.position;
        if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;
        this._pushGlowSource(position.x, position.y, entity.glowProfile, bounds);
      }
    }
    // 地面拾取物（物品/装备定义展开天然携带 glow；拾取后不再发光）
    // 显式两段循环，替代每帧 [pickups, equipmentItems] 数组分配
    const store = this.scene?.entityStore || null;
    const pickups = store?.pickups;
    if (Array.isArray(pickups)) {
      for (let i = 0; i < pickups.length; i++) {
        const item = pickups[i];
        if (!item || item.picked || !item.glow) continue;
        if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
        this._pushGlowSource(item.x, item.y, item.glow, bounds);
      }
    }
    const equipmentItems = store?.equipmentItems;
    if (Array.isArray(equipmentItems)) {
      for (let i = 0; i < equipmentItems.length; i++) {
        const item = equipmentItems[i];
        if (!item || item.picked || !item.glow) continue;
        if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
        this._pushGlowSource(item.x, item.y, item.glow, bounds);
      }
    }
    return sources;
  }

  /**
   * 发光源收集的单条写入：池化条目（容量只增不减）+ normalizeCached（glow 定义
   * 跨帧稳定，归一化结果按对象引用缓存，免每帧对象与颜色串分配）。@private
   */
  _pushGlowSource(x, y, glow, bounds) {
    const limit = this.context?.camera?.instance?.tacticalLod === true ? 8 : MAX_GLOW_SOURCES;
    if (!this._isGlowFogAllowed(x, y)) return;
    if (this._glowSourceCount >= limit) return;
    const normalized = LightGlowRenderer.normalizeCached(glow);
    if (!normalized) return;
    // 视口剔除：光晕/点光影响范围完全在视野外时跳过
    if (bounds &&
      (x < bounds.left - normalized.radius || x > bounds.right + normalized.radius ||
       y < bounds.top - normalized.radius || y > bounds.bottom + normalized.radius)) {
      return;
    }
    const index = this._glowSourceCount++;
    const pool = this._glowSourcePool;
    let entry = pool[index];
    if (!entry) {
      entry = { x: 0, y: 0, color: '', radius: 0, intensity: 0, flicker: '', yOffset: 0 };
      pool[index] = entry;
    }
    entry.x = x; entry.y = y;
    entry.color = normalized.color;
    entry.radius = normalized.radius;
    entry.intensity = normalized.intensity;
    entry.flicker = normalized.flicker;
    entry.yOffset = normalized.yOffset;
    this._glowSources.push(entry);
  }

  /**
   * 物品光晕 pass：在**时间蒙版（atmosphere）之后**的屏幕层绘制。
   * 这一点很关键——蒙版是叠加在世界之上的夜色/黄昏黑幕，若光晕画在世界层
   * （蒙版之前），夜里会被黑幕压暗 65%，看起来"点了灯却不亮"；放到蒙版之后
   * 用 'lighter' 叠加，光才真正照亮暗处地面（与营火 halo 的处理一致）。
   * 屏幕层坐标已复位，这里自行按视口平移回世界坐标。@private
   */
  _renderGlowHalos(ctx) {
    const sources = this._glowSources;
    if (sources.length === 0) return;
    const time = performance.now();
    const bounds = this._viewBounds;
    ctx.save();
    if (bounds) ctx.translate(-bounds.left, -bounds.top);
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      // 池化条目直传（含 time 字段），免每源一次包装对象分配
      source.time = time;
      LightGlowRenderer.draw(ctx, source);
    }
    ctx.restore();
  }

  /**
   * 大物件遮挡渐隐：从 Y-sort 队列提取候选（场景装饰图 / 场景图片 / 大体积实体）
   * 并更新 OcclusionFadeController。必须在排序后调用（sortY 才是最终绘制顺序）。
   * @private
   */
  _updateOcclusionFade(playerEntity, queue) {
    const occluders = this._occluderBuffer;
    // 对象池零分配：occluder/player 对象跨帧复用（本帧 _occlusionFade.update 内消费即弃）
    const pool = this._occluderPool;
    let occluderCount = 0;
    let player = null;
    for (let i = 0, len = queue.length; i < len; i++) {
      const item = queue[i];
      if (item.type === 'entity') {
        const entity = item.entity;
        if (!entity) continue;
        if (entity === playerEntity) {
          // 玩家信息：脚底锚点 + 精灵高度（含缩放）作为采样身高
          const position = entity.getComponent?.('transform')?.position;
          const sprite = entity.getComponent?.('sprite');
          if (position) {
            player = this._occlusionPlayer || (this._occlusionPlayer = {});
            player.x = position.x;
            player.yFeet = position.y;
            player.height = (sprite?.height || 48) * (sprite?.scale || 1);
            player.sortY = item.y;
          }
          continue;
        }
        const sprite = entity.getComponent?.('sprite');
        if (!sprite || sprite.visible === false) continue;
        const scale = sprite.scale || 1;
        const width = (sprite.width || 0) * scale;
        const height = (sprite.height || 0) * scale;
        if (width * height < this._occlusionFade.minArea || height < this._occlusionFade.minHeight) continue;
        const position = entity.getComponent?.('transform')?.position;
        if (!position) continue;
        let occluder = pool[occluderCount];
        if (!occluder) {
          occluder = { key: null, left: 0, right: 0, top: 0, bottom: 0, sortY: 0 };
          pool[occluderCount] = occluder;
        }
        occluderCount++;
        occluder.key = entity;
        occluder.left = position.x - width / 2;
        occluder.right = position.x + width / 2;
        occluder.top = item.y - height;
        occluder.bottom = item.y;
        occluder.sortY = item.y;
      } else {
        // 场景装饰/图片队列项（含 left/right/top/bottom 世界包围盒；ground cache 无 bounds 跳过）
        if (item.left === undefined) continue;
        const width = item.right - item.left;
        const height = item.bottom - item.top;
        if (width * height < this._occlusionFade.minArea || height < this._occlusionFade.minHeight) continue;
        let occluder = pool[occluderCount];
        if (!occluder) {
          occluder = { key: null, left: 0, right: 0, top: 0, bottom: 0, sortY: 0 };
          pool[occluderCount] = occluder;
        }
        occluderCount++;
        occluder.key = item;
        occluder.left = item.left;
        occluder.right = item.right;
        occluder.top = item.top;
        occluder.bottom = item.bottom;
        occluder.sortY = item.y;
      }
    }
    occluders.length = occluderCount;
    for (let i = 0; i < occluderCount; i++) occluders[i] = pool[i];
    this._occlusionFade.update(player, occluders);
  }

  /** 入队前的无分配视野检测；边距覆盖名称、血条和高精灵。仅影响渲染队列，不影响逻辑/碰撞/AI。@private */
  _isEntityVisible(entity) {
    const fog = this._getActiveFogSystem();
    if (fog) {
      if (typeof fog.isEnemyEntityRenderable === 'function' && !fog.isEnemyEntityRenderable(entity)) {
        return false;
      }
      // ECS 地面掉落物本体只在当前可见格显示，避免已探索暗区残留捡不到的幽灵装备贴图与名字
      if (entity?.type === 'loot') {
        const lootPos = entity.getComponent?.('transform')?.position || entity;
        if (!fog.isVisible(lootPos?.x, lootPos?.y)) return false;
      }
    }
    const bounds = this._viewBounds;
    if (!bounds) return true;
    const position = entity?.getComponent?.('transform')?.position;
    if (!position) return true;
    const sprite = entity.getComponent?.('sprite');
    const width = (sprite?.width || 32) * (sprite?.scale || 1);
    const height = (sprite?.height || 32) * (sprite?.scale || 1);
    const elevation = position.elevation || 0;
    const padding = 64;
    return position.x + width / 2 + padding >= bounds.left &&
      position.x - width / 2 - padding <= bounds.right &&
      position.y - elevation + padding >= bounds.top &&
      position.y - elevation - height - padding <= bounds.bottom;
  }

  /** 常驻时间/气候小窗；位置和尺寸优先消费 UIEditor 的稳定布局矩形。 */
  renderTimeWeatherBadge(ctx) {
    const scene = this.scene;
    const minimap = scene?.minimap;
    const layoutRect = this.context?.ui?.layout?.getScreenHudRect?.('timeWeatherBadge') || null;
    if (!layoutRect && !minimap) return;
    const timeSystem = scene.timeSystem || this.context?.systems?.time || null;
    const weatherSystem = scene.weatherSystem || this.context?.systems?.weather || null;
    if (!timeSystem && !weatherSystem) return;

    const fallbackX = Number.isFinite(minimap?.x) ? minimap.x - 160 : Math.max(4, scene.logicalWidth - 320);
    const fallbackY = Number.isFinite(minimap?.y) ? minimap.y : 10;
    const x = Number.isFinite(layoutRect?.x) ? layoutRect.x : fallbackX;
    const y = Number.isFinite(layoutRect?.y) ? layoutRect.y : fallbackY;
    const width = Number.isFinite(layoutRect?.width) && layoutRect.width > 0 ? layoutRect.width : 150;
    const height = Number.isFinite(layoutRect?.height) && layoutRect.height > 0 ? layoutRect.height : 54;
    const textOffsetX = Number.isFinite(layoutRect?.textOffsetX) ? layoutRect.textOffsetX : 0;
    const textOffsetY = Number.isFinite(layoutRect?.textOffsetY) ? layoutRect.textOffsetY : 0;
    const configuredFontSize = Number.isFinite(layoutRect?.fontSize) && layoutRect.fontSize > 0
      ? Math.max(6, Math.min(96, layoutRect.fontSize))
      : null;

    const periodNames = timeSystem?.PERIOD_NAMES || timeSystem?.constructor?.PERIOD_NAMES || null;
    const period = timeSystem?.getCurrentPeriod?.() || '';
    const periodLabel = periodNames?.[period] || period || '—';
    const day = timeSystem?.getCurrentDay?.();
    const weatherLabel = TIME_WEATHER_LABELS[weatherSystem?.getVisualWeather?.()] || weatherSystem?.getVisualWeather?.() || null;
    const scale = Math.max(0.55, Math.min(1.6, width / 150, height / 54));
    const padding = Math.max(3, Math.min(10, width * 0.067));
    const maxTextWidth = Math.max(1, width - padding * 2 - Math.abs(textOffsetX));
    const primaryFontSize = configuredFontSize || Math.max(7, Math.round(12 * scale));
    const secondaryFontSize = configuredFontSize || Math.max(7, Math.round(11 * scale));
    const textX = padding + textOffsetX;

    // 静态内容缓存：天数/时段/天气/尺寸/字号都不变时每帧只 blit 一次
    const drawContent = (c, ox, oy) => {
      c.save();
      c.beginPath();
      c.roundRect(ox, oy, width, height, 5);
      c.clip();
      c.fillStyle = 'rgba(10, 14, 30, 0.72)';
      c.fillRect(ox, oy, width, height);
      c.strokeStyle = 'rgba(196, 154, 82, 0.6)';
      c.lineWidth = 1;
      c.stroke();
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillStyle = '#ffe4a3';
      c.font = `bold ${primaryFontSize}px Arial`;
      c.fillText(`第 ${Number.isFinite(day) ? day : 1} 天`, ox + textX, oy + height * 0.28 + textOffsetY, maxTextWidth);
      c.fillStyle = '#bfe0ff';
      c.font = `${secondaryFontSize}px Arial`;
      c.fillText(`时间：${periodLabel}`, ox + textX, oy + height * 0.61 + textOffsetY, maxTextWidth);
      if (weatherLabel) {
        c.fillStyle = '#cfe8cf';
        c.fillText(`气候：${weatherLabel}`, ox + textX, oy + height * 0.86 + textOffsetY, maxTextWidth);
      }
      c.restore();
    };
    const cacheKey = `tw|${Number.isFinite(day) ? day : 1}|${periodLabel}|${weatherLabel || ''}` +
      `|${Math.round(width)}x${Math.round(height)}|${primaryFontSize}/${secondaryFontSize}|${textOffsetX},${textOffsetY}`;
    const cached = this._timeWeatherCache.get(cacheKey, width, height, c => drawContent(c, 0, 0));
    if (cached) {
      ctx.drawImage(cached, x, y, width, height);
      return;
    }
    drawContent(ctx, x, y);
  }

  renderCombatStateUI(ctx) {
    const scene = this.scene;
    const combatSystem = this.context?.systems?.combat || null;
    const player = this.context?.player?.entity || null;
    const soulState = player?.isSoulState === true;
    const inCombat = combatSystem?.isInCombat() === true;
    // 受控攀爬中 → 状态条显示「攀爬中」
    const climbing = scene?.locomotionSystem?.getClimbPresentation?.(player) != null;
    // 战斗中有存活己方军队 → 「亲卫队战斗中」，否则「个人战斗中」
    const armyAlive = scene?.armyCommandFlow?.system?.hasAliveUnits() === true;
    // 战场信息弹窗显示时机与徽章同口径（2026-12-07：军团战斗中才显示战场态势总览）
    scene?.battleInfoPanel?.setVisible?.(inCombat && armyAlive);
    // 状态位常显：平时显示「正常」，战斗/灵魂状态切换对应样式
    const style = soulState
      ? { background: 'rgba(36, 47, 96, 0.82)', border: '#8fc7ff', primary: '灵魂状态', secondary: null, secondaryColor: null }
      : inCombat
        ? { background: 'rgba(139, 0, 0, 0.7)', border: '#ff0000', primary: armyAlive ? '军团战斗中' : '个人战斗中', secondary: 'combat', secondaryColor: null }
        : climbing
          ? { background: 'rgba(74, 58, 20, 0.82)', border: '#f0d080', primary: '攀爬中', secondary: null, secondaryColor: null }
          : { background: 'rgba(10, 16, 30, 0.82)', border: '#c49a52', primary: '状态正常', secondary: null, secondaryColor: null };

    const minimap = scene?.minimap;
    const layoutRect = this.context?.ui?.layout?.getScreenHudRect?.('combatStateBadge') || null;
    const fallbackX = minimap
      ? Math.max(4, Number(minimap.x) - 90)
      : scene.logicalWidth - 90 - (scene.uiStrategy?.platform === 'mobile' ? 100 : 0);
    const fallbackY = minimap ? (Number(minimap.y) || 10) + 62 : 10;
    const x = Number.isFinite(layoutRect?.x) ? layoutRect.x : fallbackX;
    const y = Number.isFinite(layoutRect?.y) ? layoutRect.y : fallbackY;
    const width = Number.isFinite(layoutRect?.width) && layoutRect.width > 0 ? layoutRect.width : 80;
    const height = Number.isFinite(layoutRect?.height) && layoutRect.height > 0 ? layoutRect.height : 30;
    const textOffsetX = Number.isFinite(layoutRect?.textOffsetX) ? layoutRect.textOffsetX : 0;
    const textOffsetY = Number.isFinite(layoutRect?.textOffsetY) ? layoutRect.textOffsetY : 0;
    const configuredFontSize = Number.isFinite(layoutRect?.fontSize) && layoutRect.fontSize > 0
      ? Math.max(6, Math.min(96, layoutRect.fontSize))
      : null;
    const scale = Math.max(0.55, Math.min(1.6, width / 80, height / 30));
    const primaryFontSize = configuredFontSize || Math.max(7, Math.round(12 * scale));
    const secondaryFontSize = configuredFontSize || Math.max(7, Math.round(10 * scale));
    const maxTextWidth = Math.max(1, width - 4 - Math.abs(textOffsetX) * 2);

    // 脱战倒计时秒数是唯一逐帧变化的输入，先算进缓存键：倒计时期间每秒重建一次缓存
    let exitSecondsText = null;
    if (style.secondary === 'combat' && combatSystem) {
      // 战斗中（敌人仍在附近，timer 恒为满值）只显示「战斗中」，不显示秒数；
      // 仅当脱战倒数进入最后 2 秒（真正要脱离战斗）才显示倒计时秒数，
      // 同时避免敌人在检测范围边界徘徊时秒数反复闪现。
      const exitTimer = combatSystem.getCombatExitTimer();
      const exitDelay = combatSystem.getCombatExitDelay?.() ?? exitTimer;
      const aboutToExit = exitTimer > 0 && exitTimer < exitDelay
        && exitTimer <= COMBAT_EXIT_SECONDS_SHOWN;
      if (aboutToExit) exitSecondsText = `${Math.ceil(exitTimer)}秒`;
    }

    // 静态内容缓存：状态/文字/尺寸不变时每帧只 blit 一次
    const drawContent = (c, ox, oy) => {
      c.save();
      c.beginPath();
      c.roundRect(ox, oy, width, height, 5);
      c.clip();
      c.fillStyle = style.background;
      c.fillRect(ox, oy, width, height);
      c.strokeStyle = style.border;
      c.lineWidth = 1;
      c.stroke();
      c.fillStyle = '#ffffff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = `bold ${primaryFontSize}px Arial`;
      if (exitSecondsText != null) {
        c.fillText(style.primary, ox + width / 2 + textOffsetX, oy + height * 0.35 + textOffsetY, maxTextWidth);
        c.fillStyle = '#ffff00';
        c.font = `${secondaryFontSize}px Arial`;
        c.fillText(exitSecondsText, ox + width / 2 + textOffsetX, oy + height * 0.76 + textOffsetY, maxTextWidth);
      } else {
        // 灵魂状态单行居中；平时「正常」单行居中
        c.fillText(style.primary, ox + width / 2 + textOffsetX, oy + height / 2 + textOffsetY, maxTextWidth);
      }
      c.restore();
    };
    const cacheKey = `cs|${style.background}|${style.border}|${style.primary}|${exitSecondsText || ''}` +
      `|${Math.round(width)}x${Math.round(height)}|${primaryFontSize}/${secondaryFontSize}|${textOffsetX},${textOffsetY}`;
    const cached = this._combatStateCache.get(cacheKey, width, height, c => drawContent(c, 0, 0));
    if (cached) {
      ctx.drawImage(cached, x, y, width, height);
      return;
    }
    drawContent(ctx, x, y);
  }

  /**
   * 地面发光标记层：传送点（旅行/出口语义触发绑定）蓝色光圈 + 任务目标点金色光圈。
   * 在背景之后、可拾取物与实体之前绘制，保证贴地且遮挡关系正确。
   * 受控攀爬中额外显示出口绿色光圈：到达即自动完成/脱离（S01 藤蔓）或按跳脱离。
   */
  _renderGroundMarkers(ctx) {
    const time = performance.now() / 1000;
    const bindings = this.scene?._sceneTriggerBindings;
    const anchors = typeof bindings?.getGroundMarkerAnchors === 'function'
      ? bindings.getGroundMarkerAnchors()
      : [];
    for (const anchor of anchors) {
      GroundMarkerRenderer.renderGlowEllipse(ctx, {
        x: anchor.x, y: anchor.y, radius: anchor.radius, color: '126, 199, 255', time
      });
    }
    // 攀爬出口圆环：仅攀爬中显示（真实离开区的攀爬面）；到达出口时高亮提示可脱离
    const climbPresentation = this.scene?.locomotionSystem?.getClimbPresentation?.(this.scene?.playerEntity);
    if (climbPresentation?.hasExitZone === true && climbPresentation.exitPosition) {
      const atExit = climbPresentation.isAtExit === true;
      GroundMarkerRenderer.renderGlowEllipse(ctx, {
        x: Number(climbPresentation.exitPosition.x),
        y: Number(climbPresentation.exitPosition.y),
        radius: Math.max(16, Number(climbPresentation.exitRadius) || 18) * (atExit ? 1.25 : 1),
        color: atExit ? '160, 255, 180' : '90, 220, 150',
        time: atExit ? time * 3 : time
      });
    }
    // 战斗中最近敌人锁定光圈（传送点同款椭圆，暖红色区分蓝色传送点/绿色出口）
    const combatSystem = this.scene?.combatSystem;
    const player = this.scene?.playerEntity;
    if (combatSystem?.isInCombat?.() === true && player) {
      const playerPos = player.getComponent?.('transform')?.position;
      if (playerPos) {
        let nearest = null;
        let nearestDistance = Infinity;
        const enemyFog = this._getActiveFogSystem();
        for (const enemy of this.scene?.enemyEntities || []) {
          if (!enemy || enemy.isDead || enemy.isDying) continue;
          // 不可见敌人的锁定红圈不泄露雾中位置
          if (enemyFog && !enemyFog.isEnemyEntityRenderable(enemy)) continue;
          const position = enemy.getComponent?.('transform')?.position;
          if (!position) continue;
          const distance = Math.hypot(position.x - playerPos.x, position.y - playerPos.y);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = { position, enemy };
          }
        }
        if (nearest) {
          const spriteWidth = nearest.enemy.getComponent?.('sprite')?.width || 40;
          GroundMarkerRenderer.renderGlowEllipse(ctx, {
            x: nearest.position.x,
            y: nearest.position.y,
            radius: Math.max(22, spriteWidth * 0.62),
            color: '255, 120, 90',
            time
          });
        }
      }
    }
    // 实体选中框（点选物体：绿色椭圆脚下框 + 手柄光标悬停白色预选框）
    this.scene?.entitySelection?.renderGround?.(ctx);
  }

  _renderWorldEffects(ctx) {
    const scene = this.scene;
    const context = this.context || scene.context || null;
    const services = context?.services || {};
    const systems = context?.systems || {};
    const presentation = context?.presentation || {};
    const camera = context?.camera?.instance || null;
    const player = context?.player?.entity || null;
    const combatSystem = systems.combat;
    const meleeAttackSystem = systems.meleeAttack;
    const weaponRenderer = presentation.weaponRenderer;
    const particleSystem = presentation.particleSystem;

    if (weaponRenderer?.thrownWeapon.active) weaponRenderer.renderThrownWeapon(ctx, camera);
    if (combatSystem?.isInCombat() && player) {
      meleeAttackSystem?.renderCombatAlertCircle?.(ctx, camera);
    }
    if (meleeAttackSystem?.sliceTrail?.length > 1) meleeAttackSystem.renderSliceTrail(ctx);
    meleeAttackSystem?.renderSectorSlashEffects?.(ctx);
    const worldPresentation = services.worldPresentation;
    if (worldPresentation) {
      worldPresentation.renderFlightShadow(ctx);
    }
    particleSystem.render(ctx, camera);
    // 短时世界动作呈现（烤肉等）已入 worldDepth Y-sort 队列（与工作台按 y 前后遮挡），
    // 不再在特效层绘制——特效层在深度队列之后，会让烤肉永远盖在角色身上。
    if (scene.eventTargetFlash) {
      scene.eventTargetFlash.prune();
      scene.eventTargetFlash.render(ctx);
    }
    if (scene._debugParticleFrames > 0) {
      Logger.log('【渲染】粒子系统活跃粒子数:', particleSystem.getActiveCount());
      scene._debugParticleFrames--;
    }
    combatSystem?.renderSkillRangeIndicators(ctx);
    // Boss 攻击预警（telegraph）：世界坐标虚线框，与玩家技能指示器同通道（相机变换已应用）
    this._renderAttackTelegraphs(combatSystem, ctx);
    // 攻击范围定向扇形（战斗中显示的游戏 HUD，贴合 2.5D 椭圆，与近战命中判定同参）——
    // 开场/脱战后不画，进入战斗（附近有敌人或交战命中）即显示；
    // 例外：移动端拖动攻击键主动瞄准（sectorDirectionLocked）时保留瞄准反馈；
    // debugShowAttackRange 为 true 时脱战也常显（开发调参用，不再是显示的前提条件）。
    const inCombat = combatSystem?.isInCombat?.() === true;
    if (inCombat || meleeAttackSystem?.sectorDirectionLocked === true || scene.debugShowAttackRange === true) {
      meleeAttackSystem?.renderSectorRange?.(ctx, { inCombat });
    }
    if (services.worldInteraction) {
      services.worldInteraction.renderClickRings(ctx);
      services.worldInteraction.renderPickupFocusHint?.(ctx);
    } else {
      scene._renderClickRings(ctx);
    }
    if (services.skills) services.skills.renderAimPreview(ctx);
    else scene.renderSkillAimPreview(ctx);
  }

  // ─── 局部战争迷雾（M1）渲染与显式信息门控 ─────────────────────────────

  /** 当前生效的局部迷雾系统；未开启或 debugOverride==='off' 时返回 null（所有门控零副作用短路）。 */
  _getActiveFogSystem() {
    const context = this.context || this.scene?.context || null;
    const fog = context?.systems?.fogOfWar || this.scene?.fogOfWarSystem || null;
    if (!fog || fog.config?.enabled === false) return null;
    if (typeof fog.isLocalActive === 'function') return fog.isLocalActive() ? fog : null;
    return fog.mode !== 'off' ? fog : null;
  }

  /** 世界层最后一道：画三态雾布并补画穿透的任务金圈与已激活传送点光圈。 */
  _renderFogOfWar(ctx) {
    const fog = this._getActiveFogSystem();
    if (!fog) return;
    const camera = (this.context || this.scene?.context)?.camera?.instance || null;
    const viewBounds = this._viewBounds || camera?.getViewBounds?.() || null;
    if (!viewBounds) return;
    fog.viewBounds = viewBounds; // 同步给「已被惊动」窗口做屏内判定
    const renderer = this.scene?.fogOfWarRenderer
      || (this.scene ? (this.scene.fogOfWarRenderer = this._fogOfWarRenderer) : this._fogOfWarRenderer);
    renderer.drawWorldFog(ctx, viewBounds, fog);
    this._renderFogPiercingMarkers(ctx, fog);
  }

  /**
   * 穿透迷雾的地面指引光圈（世界坐标系，紧随雾布之后）：
   * - 任务追踪金色光圈：取小地图同一份追踪投影 taskMarkers（当前场景），常显穿透；
   * - 已激活传送点蓝色光圈：teleportMarkerPierce 开启且非战斗抑制时穿透；战斗激活时一律不画。
   */
  _renderFogPiercingMarkers(ctx, fog) {
    const scene = this.scene;
    const time = performance.now() / 1000;
    const currentSceneId = scene?.currentSceneId || null;
    const taskMarkers = Array.isArray(scene?.minimap?.taskMarkers) ? scene.minimap.taskMarkers : [];
    const drawn = new Set();
    for (let index = 0; index < taskMarkers.length; index += 1) {
      const marker = taskMarkers[index];
      if (marker?.sceneId && currentSceneId && String(marker.sceneId) !== String(currentSceneId)) continue;
      const x = Number(marker?.x ?? marker?.position?.x);
      const y = Number(marker?.y ?? marker?.position?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const key = `${Math.round(x)},${Math.round(y)}`;
      if (drawn.has(key)) continue;
      drawn.add(key);
      GroundMarkerRenderer.renderGlowEllipse(ctx, {
        x, y, radius: 32, color: '255, 213, 79', time
      });
    }

    if (fog.config?.local?.teleportMarkerPierce === false) return;
    const combatSystem = scene?.combatSystem || (scene?.context?.systems?.combat) || null;
    const bindings = scene?._sceneTriggerBindings;
    const combatActive = combatSystem?.isInCombat?.() === true || bindings?.isCombatActive?.() === true;
    if (combatActive) return;
    const anchors = typeof bindings?.getGroundMarkerAnchors === 'function'
      ? bindings.getGroundMarkerAnchors()
      : [];
    for (let index = 0; index < anchors.length; index += 1) {
      const anchor = anchors[index];
      if (!anchor || anchor.kind !== 'travel') continue;
      GroundMarkerRenderer.renderGlowEllipse(ctx, {
        x: anchor.x, y: anchor.y, radius: anchor.radius || 28, color: '126, 199, 255', time
      });
    }
  }

  _withFilteredArray(owner, key, predicate, drawFn) {
    if (!owner || !Array.isArray(owner[key])) {
      drawFn();
      return;
    }
    const original = owner[key];
    owner[key] = original.filter(predicate);
    try {
      drawFn();
    } finally {
      owner[key] = original;
    }
  }

  _withFilteredMap(owner, key, predicate, drawFn) {
    if (!owner || !(owner[key] instanceof Map)) {
      drawFn();
      return;
    }
    const original = owner[key];
    const filtered = new Map();
    for (const entry of original) {
      if (predicate(entry)) filtered.set(entry[0], entry[1]);
    }
    owner[key] = filtered;
    try {
      drawFn();
    } finally {
      owner[key] = original;
    }
  }

  _isDamageAnchorFogVisible(item) {
    const fog = this._getActiveFogSystem();
    if (!fog || !item) return true;
    if (item.entity && (item.entity.type === 'player' || item.entity === (this.context?.player?.entity))) return true;
    const pos = item.position || item;
    const x = Number(pos?.x);
    const y = Number(pos?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
    return fog.isVisible(x, y);
  }

  _isGlowFogAllowed(x, y) {
    const fog = this._getActiveFogSystem();
    if (!fog || !Number.isFinite(x) || !Number.isFinite(y)) return true;
    if (fog.isVisible(x, y)) return true;
    return fog.config?.local?.glowInExplored === true && fog.isExplored(x, y);
  }

  _isTelegraphFogAllowed(telegraph) {
    const fog = this._getActiveFogSystem();
    if (!fog || !telegraph) return true;
    const source = telegraph.attackerRef || telegraph.sourceEntity || telegraph.entity || null;
    if (source) {
      const playerEntity = (this.context || this.scene?.context)?.player?.entity || null;
      if (source === playerEntity || source.type === 'player' || source.faction === 'ally' || source.faction === 'friendly') {
        return true;
      }
      if (typeof fog.isEnemyEntityRenderable === 'function' && !fog.isEnemyEntityRenderable(source)) return false;
      const pos = source.getComponent?.('transform')?.position || source;
      return Number.isFinite(pos?.x) && Number.isFinite(pos?.y) ? fog.isVisible(pos.x, pos.y) : true;
    }
    const x = Number(telegraph.x ?? telegraph.position?.x);
    const y = Number(telegraph.y ?? telegraph.position?.y);
    return Number.isFinite(x) && Number.isFinite(y) ? fog.isVisible(x, y) : true;
  }

  _renderAttackTelegraphs(combatSystem, ctx) {
    if (!combatSystem) return;
    if (!this._getActiveFogSystem() || !(combatSystem.attackTelegraphs instanceof Map)) {
      combatSystem.renderAttackTelegraphs(ctx);
      return;
    }
    this._withFilteredMap(
      combatSystem,
      'attackTelegraphs',
      entry => this._isTelegraphFogAllowed(entry?.[1]),
      () => combatSystem.renderAttackTelegraphs(ctx)
    );
  }

  _renderPickups(scene, ctx) {
    if (!this._getActiveFogSystem()) {
      scene.renderPickupItems(ctx);
      return;
    }
    const fog = this._getActiveFogSystem();
    const predicate = item => !item || fog.isVisible(Number(item.x), Number(item.y));
    this._withFilteredArray(scene, 'pickupItems', predicate, () => {
      this._withFilteredArray(scene, 'equipmentItems', predicate, () => scene.renderPickupItems(ctx));
    });
  }

  _renderSkillEffects(ctx) {
    const context = this.context || this.scene?.context;
    const effects = context?.presentation?.skillEffects;
    if (!effects) return;
    const camera = context?.camera?.instance || null;
    if (!this._getActiveFogSystem()) {
      effects.render?.(ctx, camera);
      return;
    }
    this._withFilteredArray(effects, 'projectiles', projectile => {
      const pos = projectile?.position || projectile;
      return pos ? this._isDamageAnchorFogVisible(pos) : true;
    }, () => effects.render?.(ctx, camera));
  }

  _renderCombatEffects() {
    const context = this.context || this.scene?.context;
    const effects = context?.presentation?.combatEffects;
    if (!effects) return;
    if (!this._getActiveFogSystem()) {
      effects.render?.();
      return;
    }
    this._withFilteredArray(effects, 'damageNumbers', item => this._isDamageAnchorFogVisible(item), () => {
      effects.render?.();
    });
  }

  _renderFloatingTexts(ctx) {
    const context = this.context || this.scene?.context;
    const manager = context?.presentation?.floatingTextManager;
    if (!manager) return;
    const camera = context?.camera?.instance || null;
    if (!this._getActiveFogSystem()) {
      manager.render?.(ctx, camera);
      return;
    }
    this._withFilteredArray(manager, 'texts', item => this._isDamageAnchorFogVisible(item), () => {
      manager.render?.(ctx, camera);
    });
  }

  _renderCombatHud(ctx) {
    const context = this.context || this.scene?.context;
    const combat = context?.systems?.combat || this.scene?.combatSystem || null;
    if (!combat) return;
    if (!this._getActiveFogSystem() || !Array.isArray(combat.damageNumbers)) {
      combat.render?.(ctx);
      return;
    }
    this._withFilteredArray(combat, 'damageNumbers', item => this._isDamageAnchorFogVisible(item), () => {
      combat.render?.(ctx);
    });
  }
}

export default SceneRenderPipeline;
