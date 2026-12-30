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

import { Logger } from '../../../src/core/Logger.js';
import { SceneFlowCoordinator } from '../../../src/core/scene/SceneFlowCoordinator.js';
import { SceneGameLoaderBridge } from '../../../src/core/scene/SceneGameLoaderBridge.js';
import { registerSceneTriggerActions } from '../../../src/core/scene/SceneTriggerActionProvider.js';
import { SCENARIO_COMMANDS } from '../../../src/systems/ScenarioCommandService.js';
import { SANGUO_ZHANGJIAO_CONTENT_POLICY } from '../config/SanguoZhangjiaoContentPolicy.js';
import { S05_ZHANG_MANCHENG_RESCUE_ID } from './S05SceneFlow.js';
import { resolvePlayerArmyId, previewWarMaterials, spendWarMaterials } from './WarSupplyLedger.js';
import { resolveCommandHeroId } from '../../../src/systems/CompanionSquadSystem.js';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

/**
 * 《三国张角传》的 GameProject 装配协调器。
 * Bridge、共享玩法配置和通用空间 action 的生命周期由此统一管理；历史条件仅通过
 * 已注入的 Demo coordinator 回调参与，框架不依赖任何 S01–S14 内容。
 */
export class SanguoGameLoaderCoordinator extends SceneFlowCoordinator {
  constructor(scene) {
    super(scene, {
      initializeGameLoader,
      configureSharedClassEffects,
      registerGameLoaderActions,
      fireSceneEnterTriggers
    }, { name: 'SanguoGameLoaderCoordinator' });
  }
}

/**
 * 隐藏加载屏后由 initGame 调用（fire-and-forget）：sceneEnter 触发器
 * （任务启动/初始生成/intro 编排）在玩家可见画面上运行。
 * 编排触发器含「等待对话/教程完成」步骤，必须等玩家看到画面并交互后才继续。
 */
async function fireSceneEnterTriggers() {
  const gameLoader = this.gameLoader;
  if (!gameLoader?.triggerSystem) return { ok: false, code: 'gameLoaderUnavailable' };
  const sceneId = this.currentSceneId;
  if (!sceneId) return { ok: false, code: 'sceneIdUnavailable' };
  const sceneEnterResult = await gameLoader.triggerSystem.fireAndWait('sceneEnter', { sceneId });
  if (!sceneEnterResult.ok) {
    console.error('[DDScene][GameLoader] sceneEnter 触发器执行失败:', sceneId, sceneEnterResult.records);
    return { ok: false, code: 'sceneEnterTriggerFailed', records: sceneEnterResult.records };
  }
  Logger.log('%c[DDScene][GameLoader] sceneEnter 触发器已执行:', 'color:#4CAF50', sceneId);
  // 任务事实对账：sceneEnter 触发器可能启动任务实例；对「StoryState 已成立但节点未计数」
  // 的事实补喂合成事件（eventId 固定幂等），消除「事实先于节点成立 → 事件被丢弃 →
  // 节点永久等待」的乱序死锁。失败不阻断进入（下次进场重试）。
  try {
    await this.reconcileTaskFacts?.();
  } catch (error) {
    console.warn('[DDScene][GameLoader] 任务事实对账失败:', sceneId, error);
  }
  return { ok: true, ...sceneEnterResult };
}

function initializeGameLoader() {
  try {
    const bridge = new SceneGameLoaderBridge({
      scope: this.resourceScope,
      loaderConfig: { contentPolicy: SANGUO_ZHANGJIAO_CONTENT_POLICY },
      dialogueSystem: this.dialogueSystem,
      deps: {
        dialogueSystem: this.dialogueSystem,
        tutorialSystem: this.tutorialSystem,
        questSystem: this.questSystem,
        commandGateway: this.sceneRuntime?.commandGateway || null,
        eventJournal: this.sceneRuntime?.eventJournal || null,
        combatSystem: this.combatSystem,
        sceneManager: this.sceneManager || null,
        audioManager: this.audioManager || null,
        floatingText: this.floatingTextManager,
        scene: this.$scene,
        sceneDiagnostics: this._diagnostics,
        // when 事件→任务图桥：trigger 事件经 scene.applicationEvent 权威提交回
        // PostCommitNotificationBus，由 SceneApplicationEventBridge 双分发
        // （手写触发器回流 + questSystem.consumeTaskEvent）。防环约定见
        // TriggerSystem._publishWhenEvent / SanguoSceneStateFlow.handleApplicationEvent。
        triggerApplicationEventPublisher: event => {
          const gateway = this.sceneRuntime?.commandGateway;
          if (!gateway) return Promise.resolve({ ok: false, code: 'commandGatewayUnavailable' });
          const payload = event.payload || {};
          // application event 走独立 operationId：单动作触发器的动作命令已占用 trigger 的
          // request.operationId，复用同一 id 会被操作账本判为 payload 冲突而整条丢弃
          // （triggerSucceeded/triggerFailed 丢失 → triggerSucceeded 型任务目标永不推进）。
          const operationId = event.operationId
            ? `${event.operationId}:ae:${event.type || 'event'}`
            : null;
          return gateway.execute({
            intentType: 'scene.applicationEvent',
            actorRef: payload.actorRef || this.playerEntity?.id || 'system',
            operationId,
            payload: {
              eventType: event.type,
              payload,
              sceneId: payload.sceneId || null
            }
          });
        },
        triggerWhenApplicationEventTypes: [
          'interact', 'dialogueChoice', 'dialogueEnd', 'classSelected',
          'enterRegion', 'waveCleared', 'armyCampLaid', 'armyMarchArrived',
          // 4C 遭遇四选结算：支线任务/触发器据此挂「遭遇已处置」事实
          'unit.encounterResolved',
          // 围城制（2026-12-03）：攻城阶段开始/每日战报/收尾/介入请求均对触发器开放
          'army.siegeStarted', 'army.siegeReport', 'army.siegeEnded',
          'army.siegeIntervened', 'army.siegeInterveneRequested',
          // 武将状态（被俘/招降/赎回/释放/营救/处斩/战死/逃脱）与盗匪老巢事件
          'prisoner.heroStateChanged', 'prisoner.heroCaptured', 'prisoner.heroRecruited',
          'prisoner.heroRansomed', 'prisoner.heroReleased', 'prisoner.heroExecuted',
          'banditLair.cleared', 'banditLair.rebuilt', 'banditLair.reward',
          // 战争迷雾领域事件：本地 fire 匹配手写触发器，白名单桥供任务目标/FlowGroup 消费（防双触发由框架标记保证）
          'fogOfWar.areaFirstExplored', 'fogOfWar.enemySpotted'
        ]
      },
      onShowTip: text => this._showScreenTip(text || ''),
      onItemGained: (item, player) => this.onItemGained(item, player || this.playerEntity),
      getPlayer: () => this.playerEntity || null,
      // sceneEnter 触发器由 fireSceneEnterTriggers() 在隐藏加载屏后触发（防加载死锁，见该函数注释）
      fireSceneEnterOnInitialize: false
    });
    this._gameLoaderBridge = bridge;
    this.resourceScope?.track(() => bridge.dispose());

    const ready = bridge.initialize({
      projectUrl: 'game.project.json',
      sceneFlag: 'ddScene',
      registerActions: triggerSystem => this.registerGameLoaderActions(triggerSystem),
      onReady: async (gameLoader, triggerSystem) => {
        this.gameLoader = gameLoader;
        this.sceneRuntime.commandGateway.definitionRepository = gameLoader.definitionRepository;
        this.sceneRuntime.authoritySnapshotService.getDefinitionRevision = () => (
          gameLoader.definitionRepository?.definitionRevision ?? 0
        );
        const taskDefinitions = [
          ...(gameLoader.project?.taskGraphs || []),
          ...(gameLoader.questTaskDefinitions || [])
        ];
        const preparedTaskGraphs = this.sceneRuntime?.taskGraphSystem?.prepareDefinitions?.(taskDefinitions);
        if (preparedTaskGraphs?.ok === false) {
          throw gameLoader.createValidationError(preparedTaskGraphs.errors || []);
        }
        preparedTaskGraphs?.commit?.();
        this.context.services.taskGraph = this.sceneRuntime?.taskGraphSystem || null;
        this._campaignContentAuthorityOff?.();
        const campaignContentAuthorityOff = this.sceneRuntime.authoritySnapshotService.registerService('campaignContent', {
          snapshot: metadata => {
            const running = gameLoader.triggerSystem?.ledger?.all?.()
              ?.filter(record => record?.status === 'running') || [];
            if (running.length > 0) {
              const error = new Error('AuthoritySnapshot 拒绝捕获运行中的 ScenarioExecutionLedger');
              error.code = 'scenarioExecutionBusy';
              error.triggerIds = running.map(record => record.triggerId);
              throw error;
            }
            // SDD 阶段 3b：serialize 同步 sddStore.narrative 后，capture 返回文档节点
            // （与 serialize 同源同值——'narrative' 即 campaignContent 的权威镜像）。
            const serialized = gameLoader.serialize(this.playerEntity?.id || null, metadata);
            // serialize 已同步 patch 'narrative' 文档节点；节点缺失仅在文档被异常重置时
            // 出现，退回 serialize 返回值兜底（同形状），不再重复调用 serialize。
            return gameLoader.sddStore.getNode('narrative') ?? serialized;
          },
          validate: snapshot => gameLoader.validateSerialized(snapshot, this.playerEntity?.id || null),
          restore: snapshot => gameLoader.deserialize(snapshot, this.playerEntity?.id || null, { restoreTriggers: true }),
          required: true
        });
        this._campaignContentAuthorityOff = campaignContentAuthorityOff;
        this.resourceScope?.track(() => {
          if (this._campaignContentAuthorityOff !== campaignContentAuthorityOff) return;
          campaignContentAuthorityOff();
          this._campaignContentAuthorityOff = null;
        });
        this.applyRuntimeConfig(gameLoader.runtimeConfigSnapshot);
        const offTriggerLog = triggerSystem.on((event, trigger) => {
          if (event === 'triggerStart') Logger.log('[DDScene][Trigger] 执行:', trigger.id, trigger.do);
        });
        this.resourceScope?.track(offTriggerLog);
        if (!this.assetManager?.registerManifest) {
          throw new Error('场景 AssetManager 不支持稳定资源 Manifest');
        }
        // 换肤兜底：URL/localStorage 未指定皮肤时，应用项目级默认（game.project.json system.assetSkin）
        const projectSkin = gameLoader.project?.system?.assetSkin;
        if (projectSkin && !this.assetManager.skinRoot) {
          this.assetManager.setSkinRoot(projectSkin);
        }
        const manifestResult = this.assetManager.registerManifest(gameLoader.project.assetManifest);
        this._resolveAssetManifestReady?.(manifestResult);
        this._resolveAssetManifestReady = null;
        this._rejectAssetManifestReady = null;
        Logger.log('[DDScene][Assets] Manifest 索引完成，等待九宫格按需加载', manifestResult);
        this.entityRenderer2D?.clearCaches?.();
        // 玩家实体创建早于 Manifest/内容库就绪（enter 同步创建），此处统一应用内容库
        // 主角定义（骨骼资产/阴影/碰撞椭圆），再按角色配置补挂骨骼兜底
        this._playerFactory?.applyLibraryDefinition?.(this.$scene, this.playerEntity, gameLoader);
        const playerSprite = this.playerEntity?.getComponent?.('sprite');
        if (playerSprite && playerSprite.isSkeleton !== true) {
          this.entityFactory.attachSkeletonForEntity(this.playerEntity, playerSprite.spriteSheet);
        }
        const currentClass = this.playerEntity?.getComponent?.('stats')?.class || this.playerEntity?.class;
        this.s09ClassSelectionCoordinator.syncPlayerClassAppearance(currentClass);
        this.configureSharedClassEffects(gameLoader);
        await this.s03s14BattleCoordinator.initialize(gameLoader);
        this.sanguoProgressionPresentationCoordinator.installProgressionUI(gameLoader);
        this.sanguoProgressionStatsFlow.installProgressionStatsProjection(gameLoader);
      }
    });
    this.gameLoader = bridge.loader;
    this._gameLoaderReady = ready.then(this.resourceScope.guard(async gameLoader => {
      if (this._gameLoaderBridge !== bridge || bridge.loader !== gameLoader) return gameLoader;
      await this._worldLoadPromise;
      if (!this.currentSceneId) throw new Error('ProjectWorldIndex 未提供有效启动入口');
      const placementRuntime = this.context.services.placements;
      const placementValidation = placementRuntime?.validateProjection?.()
        || { ok: false, errors: [{ code: 'placementRuntimeUnavailable', path: 'placements', message: '场景放置运行时尚未就绪' }] };
      if (!placementValidation.ok) throw gameLoader.createValidationError(placementValidation.errors);
      this.gameLoader = gameLoader;
      const placementResult = await placementRuntime.spawnLoadedChunks();
      if (placementResult?.ok === false) throw gameLoader.createValidationError(placementResult.errors || []);
      const story = gameLoader.blackboard?.get?.('storyState') || {};
      const storyDay = story.day != null ? story.day : story.currentDay;
      if (story.day == null && storyDay != null) {
        gameLoader.blackboard?.set?.('storyState', { ...story, day: Math.max(1, Math.floor(Number(storyDay) || 1)) });
      }
      this.timeSystem?.setCurrentDay?.(storyDay);
      this._sceneTriggerBindings?.setTriggerSystem(gameLoader.triggerSystem);
      this._sceneTriggerBindings?.setEventJournal(
        this.sceneRuntime?.eventJournal || null,
        () => this.sceneRuntime?.authorityClocks?.logical?.now?.() || 0
      );
      // sceneEnter 触发器不再在装配 ready 阶段等待（修复加载死锁）：intro 等编排触发器
      // 含「等待对话/教程完成」步骤，会等玩家交互——而加载页此时还盖着画面，玩家无法
      // 交互 → 双向死锁。改由 initGame 在隐藏加载屏后调用 fireSceneEnterTriggers()。
      Logger.log('%c[DDScene][GameLoader] 装配完成（sceneEnter 延后触发），触发器数量:', 'color:#4CAF50', gameLoader.triggerSystem.triggers.length);
      return gameLoader;
    })).catch(this.resourceScope.guard(error => {
      this._rejectAssetManifestReady?.(error);
      this._resolveAssetManifestReady = null;
      this._rejectAssetManifestReady = null;
      console.error('[DDScene][GameLoader] 加载失败:', error);
      throw error;
    }));
  } catch (error) {
    this._rejectAssetManifestReady?.(error);
    this._resolveAssetManifestReady = null;
    this._rejectAssetManifestReady = null;
    console.warn('[DDScene][GameLoader] 初始化失败:', error);
    this._gameLoaderReady = Promise.reject(error);
    this._gameLoaderReady.catch(() => {});
  }
}

function configureSharedClassEffects(gameLoader) {
  const effectResolver = gameLoader?.progressionSystem?.effectResolver;
  if (!effectResolver) return false;
  const proficiencyConfig = gameLoader?.project?.progression?.proficiency || {};
  const constructionConfig = gameLoader?.project?.construction || {};
  const constructionSites = new Map((constructionConfig.sites || []).map(site => [site.id, site]));
  const itemRegistry = gameLoader?.getRegistry?.('items');
  const trigger = (name, event, data) => {
    const triggerSystem = this.gameLoader?.triggerSystem;
    const eventType = `${name}.${event}`;
    const payload = cloneData(data) || {};
    const journal = triggerSystem?.eventJournal || triggerSystem?._ensureEventJournal?.();
    if (payload.eventId && journal?.get) {
      const existing = journal.get(payload.eventId);
      if (existing && !payload.sourceEventPayload) {
        payload.sourceEventType = existing.type;
        payload.sourceEventSource = cloneData(existing.source);
        payload.sourceEventActorRef = existing.actorRef || null;
        payload.sourceEventSceneId = existing.sceneId || null;
        payload.sourceEventPayload = cloneData(existing.payload);
      }
    }
    return triggerSystem?.fire?.(eventType, payload) || 0;
  };
  const createJournalEventId = kind => ({ eventType, payload }) => {
    const triggerSystem = this.gameLoader?.triggerSystem;
    const eventJournal = triggerSystem?.eventJournal || triggerSystem?._ensureEventJournal?.();
    if (!eventJournal?.create) return null;
    return eventJournal.create({
      type: eventType,
      source: { kind, operationId: payload?.operationId || null },
      actorRef: this.playerEntity?.id || null,
      sceneId: this.currentSceneId || null,
      payload: cloneData(payload)
    }).eventId;
  };
  const createConstructionEventId = createJournalEventId('construction');
  const createSupplyEventId = createJournalEventId('supply');
  const createConvoyEventId = createJournalEventId('convoy');
  const publishGameplayEvent = (reason, event, data) => {
    const published = this.publishApplicationEvent?.(event, data, { reason });
    published?.catch?.(error => console.warn(`[Sanguo][${reason}] 发布 ${event} 失败:`, error));
  };
  const projectSupply = gameLoader?.project?.supply || null;
  const readRuntimeCities = () => cloneData(
    (gameLoader?.blackboard?.get?.('locationStates') || []).filter(
      entry => entry?.kind === 'city' || String(entry?.id || '').startsWith('city.')
    )
  );
  const commitRuntimeCities = draft => {
    const current = cloneData(gameLoader?.blackboard?.get?.('locationStates') || []);
    const patchById = new Map((draft || []).map(entry => [String(entry?.id), cloneData(entry)]));
    const merged = current.map(entry => patchById.get(String(entry?.id)) || entry);
    for (const entry of draft || []) {
      if (!current.some(item => String(item?.id) === String(entry?.id))) merged.push(cloneData(entry));
    }
    gameLoader?.blackboard?.set?.('locationStates', merged);
    return true;
  };
  const supplySystemConfig = projectSupply ? {
    config: projectSupply,
    readCities: readRuntimeCities,
    commitCities: commitRuntimeCities,
    itemResolver: itemId => cloneData(itemRegistry?.get?.(itemId) || null),
    getDay: () => this.timeSystem?.getCurrentDay?.() || 1,
    createEventId: createSupplyEventId,
    onEvent: (event, data) => publishGameplayEvent('supply', event, data)
  } : null;
  const convoySystemConfig = projectSupply ? {
    itemResolver: itemId => cloneData(itemRegistry?.get?.(itemId) || null),
    resolveTemplate: templateId => cloneData(gameLoader?.getRegistry?.('convoys')?.get?.(templateId) || null),
    resolveStash: stashId => this.context?.services?.containerInventories?.resolve?.(stashId) || null,
    getDay: () => this.timeSystem?.getCurrentDay?.() || 1,
    ambushConfig: {
      ...(projectSupply.ambush || {}),
      firstConvoySafe: projectSupply.firstConvoySafe === true
    },
    createEventId: createConvoyEventId,
    onEvent: (event, data) => publishGameplayEvent('convoy', event, data)
  } : null;
  // 随行小队（M3 3A）：capacity = floor((统率 + 官职值) / 2)，统率取 heroes，官职值取 storyState.playerRank / ranks
  const companionRule = gameLoader?.project?.companionRule || null;
  const companionSystemConfig = companionRule ? {
    rule: companionRule,
    getCommand: () => {
      // 2026-12-12 D3 改键：heroes[].stats 统御资质直接用 leadership（旧 command 键退役），
      // 统兵上限公式本体不变（(统御+官职)×50 封顶 10000）。
      const heroCommand = Number(
        gameLoader?.getRegistry?.('heroes')?.get?.(
          resolveCommandHeroId(companionRule, gameLoader?.blackboard?.get?.('storyState'))
        )?.stats?.leadership
      ) || 0;
      // 统兵上限读取玩家加点后的统御（2026-12-08 用户裁定）：英雄资质 + 统御已分配点数
      const allocatedLeadership = Number(
        this.$scene.sanguoExperienceFlow?.getAllocatedAttribute?.('leadership')
      ) || 0;
      return heroCommand + allocatedLeadership;
    },
    getRankValue: () => {
      const story = gameLoader?.blackboard?.get?.('storyState') || {};
      const rank = story.playerRank;
      if (rank && Number.isFinite(Number(rank.value))) return Number(rank.value);
      const rankId = rank?.rankId || companionRule.initialRankId;
      return Number(gameLoader?.getRegistry?.('ranks')?.get?.(rankId)?.value) || 0;
    },
    getRankLabel: () => {
      const story = gameLoader?.blackboard?.get?.('storyState') || {};
      const rank = story.playerRank;
      if (rank?.title) return String(rank.title);
      const rankId = rank?.rankId || companionRule.initialRankId;
      const entry = rankId ? gameLoader?.getRegistry?.('ranks')?.get?.(rankId) : null;
      return String(entry?.title || entry?.label || '');
    },
    onEvent: (event, data) => {
      // 伤亡只记录结果（名册状态/后备/士气/补位随 storyState.companionSquad 入档），过程由战报记录；
      // 不桥接进 scene.applicationEvent 事件账本（无触发器/任务订阅，避免写 ApplicationEvent/CommittedEvent 过程流水）。
      if (event === 'companion.memberDowned' || event === 'companion.replenishBlocked' || event === 'companion.memberKilled') return;
      publishGameplayEvent('companion', event, data);
    }
  } : null;
  // 武装单位战略指令（M3 3B + 模块 15）：军令（一级 4 项 / 出征二级 6 项）/500ms 战略刻/部署锁/将令；身份按 BattleMode 推断（M6 v4.4：将令仅 takeover）
  const armyOrdersConfig = gameLoader?.project?.armyOrders || null;
  const armyOrderSystemConfig = armyOrdersConfig ? {
    armyOrders: armyOrdersConfig,
    // M4 4A：世界逻辑路径层（唯一通行判定 + 派生投影）；行军方=黄巾阵营
    worldLogic: gameLoader?.project?.worldLogic || null,
    factionId: 'yellow_turban',
    worldMarchSpeed: 260,
    getDay: () => Number(gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
    battleAgent: {
      // this 为场景投影代理：this.scene 恒 undefined，战斗运行时经场景挂载的
      // s03s14BattleCoordinator（BattleSessionFacade → SceneBattleRuntime → BattleSystem）读取。
      // 只认 ACTIVE 战斗：RESOLVED/AWAITING 的 mode 残留不能授予 takeover 身份。
      getActiveBattleId: () => {
        const system = this.s03s14BattleCoordinator?.runtime?.runtime?.battleSystem || null;
        return system?.state === 'active' ? (system.definition?.battleId || null) : null;
      },
      getBattleState: battleId => {
        const system = this.s03s14BattleCoordinator?.runtime?.runtime?.battleSystem || null;
        if (system?.state !== 'active') return null;
        const state = system.getState?.() || null;
        return state && (!battleId || state.battleId === battleId) ? state : null;
      }
    },
    formationExists: formationId => Boolean(
      gameLoader?.getRegistry?.('formations')?.get?.(formationId)
    ),
    onEvent: (event, data) => {
      // 攻本方据点转行军驻防（2026-12-10 二次裁定）：友好 siege 在 ArmyOrderSystem.issueOrder
      // 内转为 move 指令，这里给玩家一条明确反馈。
      if (event === 'army.siegeConverted') {
        this._showScreenTip('己方据点无需攻城，已转为行军驻防。', { title: '军团' });
      }
      publishGameplayEvent('armyOrder', event, data);
    }
  } : null;
  // 倒地掉落（M3 3D）：1~3 件/零损耗/已穿戴排除/2 游戏日归属；NPC 拾取走敌对判定
  const downedDropConfig = gameLoader?.project?.downedDrop || null;
  const downedDropSystemConfig = downedDropConfig ? {
    config: downedDropConfig,
    getDay: () => Number(gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
    itemResolver: itemId => cloneData(itemRegistry?.get?.(itemId) || null)
  } : null;
  // 军需体系（M6/M7/M9）：粮草账本 / 城镇内政 / 战果结算 / 声望 / 入场身份。
  // 存档落点统一走黑板 warState.logistics（随 checkpoint.warState 落盘）。
  const projectLogistics = gameLoader?.project?.logistics || null;
  const readWarState = () => cloneData(gameLoader?.blackboard?.get?.('warState') || { battles: {}, casualties: {} });
  const writeWarState = next => {
    const value = cloneData(next) || { battles: {}, casualties: {} };
    gameLoader?.blackboard?.set?.('warState', value);
    return true;
  };
  const logisticsSystemConfig = projectLogistics ? {
    config: projectLogistics,
    getDay: () => Number(gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
    // AI 军团 = 非黄巾阵营；M9 遗留的 aiSupplyEfficiency 在此适配器里乘算。
    isAiArmy: army => String(army?.factionId || '') !== 'yellow_turban',
    onEvent: (event, data) => publishGameplayEvent('logistics', event, data)
  } : null;
  const cityAdminSystemConfig = projectLogistics ? {
    config: gameLoader?.project?.cityAdmin || {},
    readCities: readRuntimeCities,
    commitCities: commitRuntimeCities,
    // M4 辖区产业状态存取：统一落黑板 storyState.resourceSites（与勘探/手采矿点状态契约同槽位）
    readResourceSiteStates: () => cloneData(gameLoader?.blackboard?.get?.('storyState')?.resourceSites || {}) || {},
    commitResourceSiteStates: map => {
      const story = gameLoader?.blackboard?.get?.('storyState') || {};
      gameLoader?.blackboard?.set?.('storyState', { ...story, resourceSites: cloneData(map) || {} });
      return true;
    },
    constructionDefinitions: constructionConfig.definitions || [],
    getDay: () => Number(gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
    onEvent: (event, data) => publishGameplayEvent('cityAdmin', event, data)
  } : null;
  const battleSettlementSystemConfig = projectLogistics ? {
    config: gameLoader?.project?.battleIntervene || {},
    prisoners: {
      playerFactionId: 'yellow_turban',
      hero: {
        // 是否可俘/可斩统一读 hero.capturePolicy.protected（图鉴与战俘系统同源），
        // 不再在 Demo 装配层硬编码英雄/势力名单。
      }
    },
    getDay: () => Number(gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
    // M3 战胜俘获：政治只取当前操控主角六项属性（与征兵折扣、ARPG 脱战转化同源）。
    getPolitics: () => Number(this.playerEntity?.getComponent?.('stats')?.politics) || 0,
    addCaptives: ({ captives = 0, armyId = null, battleId = null, resultId = null, enemyLosses = 0, rate = 0, day = null, originFactionId = null } = {}) => {
      const prisoners = this.prisonerSystem || null;
      const squad = this.companionSquadSystem || null;
      if (!prisoners?.admit) return { ok: false, code: 'prisonerSystemUnavailable' };
      const count = Math.max(0, Math.floor(Number(captives) || 0));
      if (count === 0) return { ok: true, prisoners: 0 };
      const targetArmyId = armyId || this.playerArmyId || squad?.getArmyId?.();
      if (!targetArmyId) return { ok: false, code: 'armyIdRequired' };
      const result = prisoners.admit({
        armyId: targetArmyId, battleId, resultId, count, day,
        originFactionId: originFactionId != null ? String(originFactionId) : null,
        meta: { enemyLosses, rate, source: 'battleVictory', originFactionId }
      });
      if (result?.ok === true) this.syncWarLogisticsState?.();
      return result;
    },
    addSupplyCache: entry => {
      const warState = readWarState();
      warState.supplyCaches = [...(warState.supplyCaches || []), cloneData(entry)];
      return writeWarState(warState);
    },
    onEvent: (event, data) => publishGameplayEvent('battleSettlement', event, data)
  } : null;
  const battleEntrySystemConfig = projectLogistics ? {
    config: gameLoader?.project?.battleIntervene || {},
    onEvent: (event, data) => publishGameplayEvent('battleEntry', event, data)
  } : null;
  // 模块 18 军功体系：单一账本，配置集中在 project.militaryMerit。
  const projectMilitaryMerit = gameLoader?.project?.militaryMerit || null;
  const militaryMeritSystemConfig = projectMilitaryMerit ? {
    config: projectMilitaryMerit,
    getDay: () => Number(gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
    onEvent: (event, data) => publishGameplayEvent('militaryMerit', event, data)
  } : null;
  const reputationSystemConfig = projectLogistics ? {
    config: gameLoader?.project?.reputation || {},
    onEvent: (event, data) => publishGameplayEvent('reputation', event, data),
    // B4 兼容读：旧档 `blackboard.faction.reputation.*` 仍可读；新写入只走 reputation.adjust
    legacyReader: ({ factionId = null, cityId = null } = {}) => {
      const blackboard = gameLoader?.blackboard;
      if (!blackboard) return null;
      const byFaction = blackboard.get?.('faction')?.reputation || {};
      if (factionId != null && byFaction[factionId] != null) return Number(byFaction[factionId]);
      if (cityId != null && byFaction[cityId] != null) return Number(byFaction[cityId]);
      return null;
    }
  } : null;
  const sharedPlan = this._gameplaySystemAssembler.configureSharedSystems({
    effectResolver,
    skillRegistry: gameLoader.skillRegistry,
    proficiency: {
      config: proficiencyConfig,
      onEvent: (event, data) => {
        if (event !== 'levelUp') return;
        const definition = this.proficiencySystem?.getDefinition?.(data.type);
        this.notificationSystem?.addNotification?.(
          `${definition?.name || data.type}熟练度提升至 ${data.level} 级`,
          'success'
        );
      }
    },
    inventoryEffects: {
      getEntityId: () => this.playerEntity?.id || null,
      baseResourceCapacity: 120
    },
    gathering: {
      settlementPolicy: context => this.prepareGatheringSettlement(context)
    },
    construction: {
      definitions: constructionConfig.definitions || [],
      maxOperations: constructionConfig.maxOperations,
      requiredProficiencyType: 'construction',
      itemResolver: itemId => cloneData(itemRegistry?.get?.(itemId) || null),
      createCheckpoint: checkpoint => this.s10ConstructionCoordinator._checkpointConstructionRepair(checkpoint),
      createEventId: createConstructionEventId,
      onEvent: (event, data) => trigger('construction', event, {
        ...data,
        siteId: data?.structure?.siteId || data?.siteId || null
      }),
      validateSite: ({ siteId, definition }) => {
        // 营地营建实例 site（site.camp.<key>:<n>，M2 一建筑一实例/营房可多栋）：
        // 按去实例后缀的基础 id 校验定义与场景，落进下方 S02 分支的同一事实门。
        const site = constructionSites.get(String(siteId).replace(/:\d+$/, ''))
          || constructionSites.get(siteId);
        if (!site || site.sceneId !== this.currentSceneId || site.definitionId !== definition.id) {
          return { ok: false, code: 'invalidSite' };
        }
        const story = gameLoader.blackboard?.get?.('storyState') || {};
        if (site.sceneId === 'S01') {
          return story.s01Survival?.meatCooked === true
            ? { ok: true }
            : { ok: false, code: 'constructionSiteLocked' };
        }
        if (site.sceneId === 'S06') {
          const rescueSucceeded = story.zhangManchengSurvived === true
            && story.rescueResults?.[S05_ZHANG_MANCHENG_RESCUE_ID]?.survived === true;
          return rescueSucceeded && story.s06Decision?.committed !== true
            ? { ok: true }
            : { ok: false, code: 'constructionSiteLocked' };
        }
        if (site.sceneId === 'S02') {
          // 军营营帐升级（camp-building-plan.md M1）：扎营完成即开放施工点
          return story.s02CampLaid === true
            ? { ok: true }
            : { ok: false, code: 'constructionSiteLocked' };
        }
        if (story.constructionSiteUnlocked !== true || story.s10CampRelocation?.completed !== true) {
          return { ok: false, code: 'constructionSiteLocked' };
        }
        return { ok: true };
      }
    },
    production: {
      recipes: gameLoader?.getRegistry?.('recipes')?.all?.() || [],
      itemResolver: itemId => cloneData(itemRegistry?.get?.(itemId) || null),
      createCheckpoint: checkpoint => this.s10ConstructionCoordinator._checkpointConstructionRepair(checkpoint),
      createEventId: createConstructionEventId,
      onEvent: (event, data) => trigger('production', event, data)
    },
    supply: supplySystemConfig,
    convoy: convoySystemConfig,
    companion: companionSystemConfig,
    armyOrder: armyOrderSystemConfig,
    logistics: logisticsSystemConfig,
    militaryMerit: militaryMeritSystemConfig,
    cityAdmin: cityAdminSystemConfig,
    battleSettlement: battleSettlementSystemConfig,
    battleEntry: battleEntrySystemConfig,
    reputation: reputationSystemConfig,
    warState: { read: readWarState, write: writeWarState },
    downedDrop: downedDropSystemConfig,
    vehicles: {
      resolveEntity: id => this.entityStore?.all?.find?.(entity => entity?.id === id) || null,
      getInventoryOwnerId: inventory => this.sanguoWorldRuntimeCoordinator.resolveVehicleInventoryOwnerId(inventory),
      createCheckpoint: checkpoint => this._executeScenarioCommand(
        SCENARIO_COMMANDS.CHECKPOINT_REQUEST,
        {
          reason: 'checkpoint',
          checkpointId: checkpoint.checkpointId,
          sceneId: this.currentSceneId
        },
        checkpoint.operationId || null
      ),
      onVehicleEvent: (event, data) => trigger('vehicle', event, data),
      onLogisticsEvent: (event, data) => trigger('vehicleLogistics', event, data),
      onMannedStructureEvent: (event, data) => trigger('mannedStructure', event, data)
    }
  });
  if (!sharedPlan) return false;
  this.sceneRuntime.applyRegistrationPlan(sharedPlan);
  this.s10ConstructionCoordinator._ensureS10StructureEntities();
  this.sanguoWorldRuntimeCoordinator.ensureSceneVehicleEntities(this.currentSceneId);
  this.s09ClassSelectionCoordinator.syncUnlockedClassSkills();
  return true;
}

function registerGameLoaderActions(triggerSystem) {
  const registered = registerSceneTriggerActions(triggerSystem, {
    // 权威生成：触发动作 spawnPlacements 对 story 模式组越过账本门直接生成，成功后运行时自动记账
    spawnPlacements: selector => this.context.services.placements?.spawn({ ...selector, authoritative: true }),
    despawnPlacements: selector => this.context.services.placements?.despawn(selector),
    getWeatherSystem: () => this.weatherSystem,
    getTimeSystem: () => this.timeSystem,
    logger: console
  });
  triggerSystem.registerAction('s01Survival', async (params = {}, _context = {}, event = {}) => {
    const handled = await this._s01s02Coordinator.handleAction(params, event.params || {});
    if (handled && typeof handled === 'object' && typeof handled.ok === 'boolean') return handled;
    if (handled === true) return { ok: true };
    return {
      ok: false,
      code: 's01SurvivalRejected',
      error: {
        message: 'S01 survival action returned false',
        details: [{ operation: params.operation || params.type || null }]
      }
    };
  });
  registered.push('s01Survival');
  // B4：玩家声望唯一写入口（旧键 blackboard.faction.reputation.* 只读兼容，不再直写）
  // this 为场景投影代理：声望系统由装配器挂在场景上（scene.reputationSystem），代理下
  // this.scene 恒为 undefined，须直接读 this.reputationSystem。
  triggerSystem.registerAction('reputation.adjust', (params = {}) => {
    const system = this.context?.services?.reputation || this.reputationSystem || null;
    if (!system?.adjust) {
      return { ok: false, code: 'reputationUnavailable', error: { message: 'ReputationSystem is not configured' } };
    }
    const factionId = params.factionId != null ? String(params.factionId) : null;
    const cityId = params.cityId != null ? String(params.cityId) : null;
    const delta = Number(params.delta);
    if (!Number.isFinite(delta) || delta === 0) {
      return { ok: false, code: 'invalidDelta', error: { message: 'reputation.adjust requires a non-zero delta' } };
    }
    const result = system.adjust({ factionId, cityId, delta, reason: params.reason || null });
    return { ok: true, factionId, cityId, delta, scope: result.scope, value: result.value, changed: result.changed };
  });
  registered.push('reputation.adjust');
  // BNP：建筑 NPC 确认结算。走触发动作而非 scenario.command，避免在外层
  // sanguo:campaign 状态锁内嵌套 state.transaction 造成同 stateId 自等死锁。
  triggerSystem.registerAction('buildingNpc.execute', async (params = {}) => {
    // 本方法是 coordinator 方法，this 为场景投影代理：直接读 this.buildingNpcFlow，
    // 不能写 this.scene?.buildingNpcFlow（代理下 this.scene 为 undefined）。
    const flow = this.buildingNpcFlow || null;
    if (typeof flow?.execute !== 'function') {
      return { ok: false, code: 'buildingNpcUnavailable', error: { message: 'BuildingNpcFlow is not configured' } };
    }
    const result = await flow.execute({ npcId: params.npcId ?? null });
    if (result?.ok === false) {
      return {
        ok: false,
        code: result?.code || 'buildingNpcExecuteRejected',
        error: { message: `buildingNpc.execute failed: ${result?.code || 'unknown'}` }
      };
    }
    return { ok: true, accepted: result?.accepted === true, message: result?.message || '' };
  });
  registered.push('buildingNpc.execute');
  // B（S06/S08/S10 叙事补偿）：把三场的兵力与粮草损耗记进既有账本，不新造第二本账。
  // 粮草走 WarSupplyLedger（营地仓优先、军团随身粮兜底），兵力走 FoodLedgerSystem 的
  // army.player.escort.manpower；story.warLosses[lossId] 作幂等标记，避免召回/病逝重复触发时二次扣减。
  triggerSystem.registerAction('warSupply.applyLoss', (params = {}) => {
    const lossId = String(params.lossId || '').trim();
    if (!lossId) {
      return { ok: false, code: 'lossIdRequired', error: { message: 'warSupply.applyLoss requires lossId' } };
    }
    // this 为场景投影代理：读 this.foodLedgerSystem，不能写 this.scene?.foodLedgerSystem。
    const ledger = this.foodLedgerSystem || null;
    if (!ledger) return { ok: true, lossId, skipped: true, code: 'ledgerUnavailable' };
    const blackboard = this.gameLoader?.blackboard;
    const story = cloneData(blackboard?.get?.('storyState') || {});
    if (story.warLosses?.[lossId]?.applied === true) return { ok: true, lossId, idempotent: true };

    const planned = {};
    for (const resource of ['food', 'wood', 'iron', 'herb']) {
      const value = Math.max(0, Math.floor(Number(params[resource]) || 0));
      if (value > 0) planned[resource] = value;
    }
    let resources = null;
    if (Object.keys(planned).length > 0) {
      const preview = previewWarMaterials(ledger, planned);
      let costs = null;
      if (preview?.ok === true) {
        costs = { ...planned };
      } else if (preview) {
        // 存量不足时按可用量核销：叙事损耗不得阻断召回/病逝等主线步骤。
        costs = { ...(preview.fromCamp || {}) };
        for (const [key, value] of Object.entries(preview.fromArmy || {})) {
          costs[key] = (Number(costs[key]) || 0) + (Number(value) || 0);
        }
      }
      if (costs && Object.keys(costs).length > 0) {
        resources = spendWarMaterials(ledger, { costs, operationId: `warLoss:${lossId}` });
      }
    }
    const plannedManpower = Math.max(0, Math.floor(Number(params.manpower) || 0));
    let manpower = null;
    if (plannedManpower > 0) {
      // 玩家军团（粮草账本键 = 军团 id，旧存档回退旧键）
      const playerArmyId = resolvePlayerArmyId(ledger);
      const army = playerArmyId ? ledger.getArmy?.(playerArmyId) || null : null;
      const before = Math.max(0, Math.floor(Number(army?.manpower) || 0));
      if (before > 0) {
        const lost = Math.min(before, plannedManpower);
        ledger.registerArmy({ id: playerArmyId, manpower: before - lost });
        manpower = { before, lost, after: before - lost };
      }
    }
    if (!resources && !manpower) {
      // 无营地/军团账可扣时不落幂等标记，后续再次交互仍会尝试入账。
      return { ok: true, lossId, skipped: true, code: 'noPlayerSupply' };
    }
    blackboard?.set?.('storyState', {
      ...story,
      warLosses: {
        ...(story.warLosses || {}),
        [lossId]: {
          applied: true,
          planned,
          plannedManpower,
          resources: resources?.ok === true ? { fromCamp: resources.fromCamp || {}, fromArmy: resources.fromArmy || {} } : null,
          manpower,
          day: Number(story.day) || 1
        }
      }
    });
    return { ok: true, lossId, resources, manpower };
  });
  registered.push('warSupply.applyLoss');
  // 4C 支线样板（S09 伊阙道）：把场景里的 soldier 实体接成可下令军团。
  // 走项目级动作而非 scenario.command，理由同 buildingNpc.execute：commands.json 只承载
  // state.transaction，army.form 是场景命令网关里的域操作。
  triggerSystem.registerAction('army.form', (params = {}) => {
    const system = this.armyOrderSystem || null;
    if (typeof system?.registerUnit !== 'function') {
      return { ok: false, code: 'armyOrderUnavailable', error: { message: 'ArmyOrderSystem is not configured' } };
    }
    const unitId = String(params.unitId || params.id || '').trim();
    if (!unitId) {
      return { ok: false, code: 'unitIdRequired', error: { message: 'army.form requires unitId' } };
    }
    const result = system.registerUnit({ ...params, id: unitId });
    if (result?.ok === false) {
      return {
        ok: false,
        code: result.code || 'armyFormRejected',
        error: { message: `army.form failed: ${result.code || 'unknown'}` }
      };
    }
    this.armyOrderFlow?.requestPersist?.();
    return { ok: true, unitId };
  });
  registered.push('army.form');
  // 4C 支线样板：unit.encounterResolved 结算落 story.s09.encounter.outcome（一次性事实）。
  // 事件载荷由 TriggerSystem 以 event.params 传入（unitId/encounter/choice/battle）。
  triggerSystem.registerAction('s09Encounter.recordOutcome', (params = {}, ctx = null, event = null) => {
    const payload = event?.params || {};
    const unitId = String(payload.unitId || '').trim();
    if (!unitId) return { ok: true, skipped: true, code: 'noEncounterPayload' };
    const blackboard = this.gameLoader?.blackboard;
    if (!blackboard?.get || !blackboard?.set) {
      return { ok: true, skipped: true, code: 'blackboardUnavailable' };
    }
    const story = cloneData(blackboard.get('storyState') || {});
    if (story.s09?.encounter?.outcome?.committed === true) return { ok: true, idempotent: true };
    const encounter = payload.encounter && typeof payload.encounter === 'object' ? payload.encounter : {};
    const battle = payload.battle && typeof payload.battle === 'object' ? payload.battle : null;
    const outcome = {
      committed: true,
      sceneId: 'S09',
      unitId,
      encounterId: encounter.id || null,
      kind: encounter.kind || null,
      nodeId: encounter.nodeId || null,
      enemyUnitId: encounter.defenderUnitId || null,
      choice: payload.choice || null,
      reason: payload.reason || 'player',
      battleResult: battle?.result || (battle ? 'battle' : null),
      casualties: battle?.casualties || null,
      strategicTicksSpent: Number(payload.strategicTicksSpent) || 0,
      day: Number(story.day) || 1,
      operationId: 'story:S09:encounterOutcome'
    };
    blackboard.set('storyState', {
      ...story,
      s09: {
        ...(story.s09 || {}),
        encounter: { ...(story.s09?.encounter || {}), outcome }
      }
    });
    return { ok: true, outcome };
  });
  registered.push('s09Encounter.recordOutcome');
  return registered;
}

export default SanguoGameLoaderCoordinator;