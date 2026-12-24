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
 ************************************************************
 * 三国张角传 - S03-S14 战役历史策略与场景装配
 ************************************************************/

import { SceneBattleRuntime } from '../../../src/core/scene/SceneBattleRuntime.js';
import { BattleSessionFacade } from '../../../src/core/scene/BattleSessionFacade.js';
import { BattleMode, BattleState } from '../../../src/systems/BattleSystem.js';
import { RescueSystem } from '../../../src/systems/RescueSystem.js';
import { EndingSystem } from '../../../src/systems/EndingSystem.js';
import { Logger } from '../../../src/core/Logger.js';
import { RescueObjectiveView } from '../../../src/ui/RescueObjectiveView.js';
import { IrreversibleChoiceView } from '../../../src/ui/IrreversibleChoiceView.js';
import { EndingPresentationView } from '../../../src/ui/EndingPresentationView.js';
import { S04RouteCoordinator } from './S04RouteCoordinator.js';
import { S03_BATTLE_ID, S04_BOCAI_RESCUE_ID } from './S03S08SceneFlow.js';
import { S05_BATTLE_ID, S05_ZHANG_MANCHENG_RESCUE_ID } from './S05SceneFlow.js';
import { S07_BATTLE_ID } from './S07S08SceneFlow.js';
import {
  S11S12Coordinator, S11_BATTLE_ID, S12_BATTLE_ID, S11_RESCUE_ID, S12_RESCUE_ID
} from './S11S12Coordinator.js';
import { S13S14Coordinator } from './S13S14Coordinator.js';

const S04_BATTLE_ID = 'battle.s04.changshe';
const S13_BATTLE_ID = 'battle.s13.jingshan';
const BATTLE_SCENE_IDS = Object.freeze(['S03', 'S04', 'S05', 'S07', 'S11', 'S12', 'S13']);
// 个人决斗组：观战模式下随战果按历史结局离场，介入模式由玩家亲手解决（组灭触发 waveCleared）
const PERSONAL_DUEL_GROUPS = Object.freeze({ S03: 'S03-han-vanguard', S13: 'S13-sun-xia' });
const BATTLE_IDS = Object.freeze([
  S03_BATTLE_ID, S04_BATTLE_ID, S05_BATTLE_ID, S07_BATTLE_ID,
  S11_BATTLE_ID, S12_BATTLE_ID, S13_BATTLE_ID
]);
const RESCUE_IDS = Object.freeze([
  S04_BOCAI_RESCUE_ID, S05_ZHANG_MANCHENG_RESCUE_ID, S11_RESCUE_ID, S12_RESCUE_ID
]);
const RESCUE_TITLE_BY_ID = Object.freeze({
  [S04_BOCAI_RESCUE_ID]: '波才限时救援',
  [S05_ZHANG_MANCHENG_RESCUE_ID]: '张曼成限时救援',
  [S11_RESCUE_ID]: '张梁广宗突围',
  [S12_RESCUE_ID]: '张宝下曲阳撤离'
});
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

export class S03S14BattleCoordinator {
  constructor(scene) {
    this.scene = scene;
    this.runtime = null;
    this.definitions = new Map();
    this.rescueDefinitions = new Map();
    this._detachFrameUpdate = null;
    this._settleCommandInFlight = false;
    this._settleRetryTicks = 0;
    this._settleAttempt = 0;
    this.initialized = false;
  }

  async initialize(gameLoader) {
    if (this.initialized) this.dispose();
    const battles = gameLoader?.project?.battles || [];
    const rescues = gameLoader?.project?.rescues || [];
    for (const battleId of BATTLE_IDS) {
      const source = battles.find(entry => entry?.battleId === battleId);
      if (!source) throw new Error(`缺少战役配置 ${battleId}`);
      this.definitions.set(battleId, clone(source));
    }
    for (const rescueId of RESCUE_IDS) {
      const source = rescues.find(entry => entry?.id === rescueId);
      if (!source) throw new Error(`缺少救援配置 ${rescueId}`);
      this.rescueDefinitions.set(rescueId, clone(source));
    }
    if (!this.scene._worldLoadPromise) {
      throw new Error('战役初始化需要 canonical 世界加载 Promise');
    }
    await this.scene._worldLoadPromise;
    const session = this.scene._worldLoadSession;
    if (!session || typeof session.loadSceneData !== 'function') {
      throw new Error('战役初始化需要有效的 canonical 世界加载会话');
    }
    const sceneDataList = await Promise.all(BATTLE_SCENE_IDS.map(async sceneId => {
      const sceneData = session.getSceneData(sceneId) || await session.loadSceneData(sceneId);
      if (!sceneData || !Array.isArray(sceneData.layers)) {
        throw new Error(`缺少 canonical 场景配置 ${sceneId}`);
      }
      return sceneData;
    }));
    this.scene.configureSceneBattleFlows(sceneDataList, battles);
    for (const definition of this.definitions.values()) {
      definition.playerEntityId = this.scene.playerEntity?.id || definition.playerEntityId;
    }
    this.definitions.set(S11_BATTLE_ID, this.scene.s10ConstructionCoordinator.projectBattleDefinition(
      this.definitions.get(S11_BATTLE_ID), 'S11'
    ));
    this.definitions.set(S12_BATTLE_ID, this.scene.s10ConstructionCoordinator.projectBattleDefinition(
      this.definitions.get(S12_BATTLE_ID), 'S12'
    ));

    const runtime = new SceneBattleRuntime({
      battleClient: gameLoader.battleClient,
      validator: gameLoader.contentValidator,
      combatSystem: this.scene.combatSystem,
      aiSystem: this.scene.aiSystem,
      viewWidth: this.scene.logicalWidth,
      // 世界流式会同时保留相邻 chunk（如 S12）的实体：会战只能消费当前场景实体，
      // 否则相邻场景的同阵营 battleParticipant 会被卷入本场会战并被激活 AI 互相攻击。
      getEntities: () => (this.scene.entityStore?.all || []).filter(entity => (
        !entity?.sceneId || entity.sceneId === this.scene.currentSceneId
      )),
      getPlayer: () => this.scene.playerEntity,
      getCurrentSceneId: () => this.scene.currentSceneId,
      getFlowByScene: sceneId => this.scene.getBattleFlowByScene(sceneId),
      getFlowByBattle: battleId => this.scene.getBattleFlowById(battleId),
      getEntryPoint: (sceneId, ref) => this.scene._worldLoadSession?.findSpawn?.(sceneId, ref),
      getAppliedResultIds: () => gameLoader.blackboard?.get?.('appliedBattleResultIds') || [],
      getProgressionSystem: () => gameLoader.progressionSystem,
      getBattleRewards: () => gameLoader.project?.progression?.battleRewards,
      showTip: (message, options) => this.scene._showScreenTip(message, options),
      notify: (message, type) => {
        if (type === 'success') this.scene.notificationSystem?.addSuccess?.(message);
        else this.scene.notificationSystem?.addNotification?.(message, type);
      },
      requestCheckpoint: checkpoint => this.scene.requestAutoSave({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId,
        sceneId: checkpoint.sceneId || this.scene.currentSceneId
      }),
      cityWarState: {
        read: () => this.scene.cityWarStateBridge.read(),
        commit: draft => this.scene.cityWarStateBridge.commit(draft),
        restore: before => this.scene.cityWarStateBridge.restore(before)
      },
      // 战果卡军需入口：两本账/散兵/辎重/接管身份（服务未装配时全部静默降级）
      warLogistics: {
        recoverSupply: params => this.scene.battleSettlementService?.recoverSupply?.(params) || null,
        regroup: params => this.scene.foodLedgerSystem?.regroup?.(params) || null,
        joinBattle: params => this.scene.battleEntryService?.joinBattle?.(params) || null,
        resolveArmy: armyId => this.scene.foodLedgerSystem?.getArmy?.(armyId) || this._resolvePlayerArmy(),
        resolvePrisonerOverflow: params => this.scene.prisonerSystem?.resolveOverflow?.(params)
          || { ok: false, code: 'prisonerSystemUnavailable' },
        describeBattle: context => this._describeBattleResult(context)
      },
      movePlayerTo: entry => {
        const transform = this.scene.playerEntity?.getComponent?.('transform');
        if (!transform) return false;
        transform.position.x = entry.x;
        transform.position.y = entry.y;
        this.scene.camera?.setPosition?.(entry.x, entry.y);
        return true;
      },
      hooks: this._createRuntimeHooks(gameLoader)
    });
    // P0：内容层只与门面交互；后续 P2/P3 的视图/输入/快照改造收口在门面内部
    this.runtime = new BattleSessionFacade({ runtime });
    try {
      this.runtime.registerDefinitions([...this.definitions.values()]);
      this._detachFrameUpdate = this.scene.sceneRuntime?.onFramePhase?.(
        'afterScene',
        deltaTime => this.update(deltaTime)
      ) || null;
      this._installDemoServices(gameLoader);
      this._projectCompatibilityFields();
      this.initialized = true;
      this.scene.context.services.battleRuntime = this.runtime;
      this.scene.resourceScope?.track(() => this.dispose());
      return true;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  /** 无 battleId→armyId 映射时回落到玩家（黄巾、非 AI）军团。 */
  _resolvePlayerArmy() {
    const ledger = this.scene.foodLedgerSystem;
    const armies = ledger?.armies instanceof Map ? [...ledger.armies.values()] : [];
    return armies.find(army => String(army?.factionId || '') === 'yellow_turban' && army?.control !== 'ai')
      || armies.find(army => army?.control !== 'ai')
      || null;
  }

  /** 战果卡军需投影：两本账 / 散兵池 / 可追回辎重 / 当前接管身份。 */
  _describeBattleResult({ battleId = null, armyId = null, resultId = null } = {}) {
    const settlement = this.scene.battleSettlementService;
    const resolved = armyId ? (this.scene.foodLedgerSystem?.getArmy?.(armyId) || null) : this._resolvePlayerArmy();
    const resolvedArmyId = resolved?.id ?? null;
    const ledger = battleId ? settlement?.getLedger?.(battleId) : null;
    const events = ledger?.events || {};
    const summarize = event => {
      if (!event || event.applied !== true) return null;
      const lostSupply = event.lostSupply && typeof event.lostSupply === 'object' ? event.lostSupply : {};
      const supply = Object.values(lostSupply).reduce((total, amount) => total + (Number(amount) || 0), 0);
      return {
        兵力: Math.max(0, Number(event.lostTroops) || 0),
        粮草: Math.max(0, supply),
        散兵: Math.max(0, Number(event.scattered) || 0)
      };
    };
    const scattered = this.scene.foodLedgerSystem?.listScattered?.({ armyId: resolvedArmyId }) || [];
    const supplyCaches = settlement?.listSupplyCaches?.({ armyId: resolvedArmyId }) || [];
    const prisoners = this.scene.prisonerSystem || null;
    const prisonerCount = prisoners?.getPrisoners?.(resolvedArmyId) || 0;
    const source = battleId ? prisoners?.getSource?.(battleId, resultId) : null;
    const definition = battleId ? this.getDefinition(battleId) || {} : {};
    const loser = [definition.createParams?.attackerArmy, definition.createParams?.defenderArmy]
      .filter(Boolean)
      .find(army => String(army?.factionId) !== String(definition.playerInterventionFactionId || 'yellow_turban'));
    return {
      prisoners: prisoners && resolvedArmyId ? {
        armyId: resolvedArmyId,
        count: prisonerCount,
        capacity: prisoners.getCapacity(resolvedArmyId),
        pendingOverflow: source?.overflow ?? 0,
        releaseCityId: definition.createParams?.affectedCityId || null,
        victimFactionId: loser?.factionId || null
      } : null,
      ledgers: {
        defeat: summarize(events.defeat),
        fled: summarize(events.fled),
        victory: events.victory?.applied === true ? {
          俘获: Math.max(0, Number(events.victory.captives) || 0),
          敌方战损: Math.max(0, Number(events.victory.enemyLosses) || 0)
        } : null
      },
      scattered: { count: scattered.reduce((total, entry) => total + (Number(entry?.count) || 0), 0) },
      supplyCaches,
      identity: battleId ? (this.scene.battleEntryService?.getIdentity?.(battleId) || null) : null,
      identityOptions: ['takeover', 'observe']
    };
  }

  _createRuntimeHooks(gameLoader) {
    return {
      projectDefinition: (definition, flow) => (
        ['S11', 'S12'].includes(flow?.sceneId)
          ? this.scene.s10ConstructionCoordinator.projectBattleDefinition(definition, flow.sceneId)
          : definition
      ),
      beforeOpen: ({ sceneId }) => {
        if (sceneId === 'S13') {
          const route = this.scene.s13s14Coordinator?.resolvePostS12Target?.();
          if (!route?.ok || !route.s13Eligible) {
            this.scene._showScreenTip(
              '只有走南阳路线、在 S05 选择介入且访问过 S05/S06 才能进入精山战场。',
              { title: '精山未开放' }
            );
            return { ok: false };
          }
        }
        if (sceneId === 'S05') this._markS05Visited(gameLoader);
        return { ok: true };
      },
      resolveIdentity: context => this._resolveBattleIdentity(context),
      beforeSelect: ({ mode, sceneId }) => {
        if (sceneId === 'S05') this._markS05Visited(gameLoader);
        this._retirePersonalDuelGroup(gameLoader, sceneId, mode);
        if (['S11', 'S12'].includes(sceneId)) {
          this.scene.s11s12Coordinator?.recordBattleMode?.(sceneId, mode);
        }
        if (sceneId !== 'S13') return { ok: true };
        const prepared = this.scene.s11s14SceneCoordinator.prepareS13Settlement(mode);
        // B6：介入才把精山变成真实兵力池（观战按历史收束，不上兵）
        if (prepared?.ok !== false && mode === BattleMode.INTERVENE) {
          this.scene.s13BattlePoolFlow?.start?.();
        }
        return prepared;
      },
      resolveBeforeBattlefield: context => this._resolveS12LowMorale(gameLoader, context),
      beforeBattlefieldStart: ({ sceneId, definition }) => {
        this.scene.s10ConstructionCoordinator.applyBattleEffects(definition, sceneId);
        return true;
      },
      resolveCommanders: ({ definition }) => this._resolveBattleCommanders(definition),
      onSelectFailure: ({ sceneId }) => {
        if (sceneId === 'S13' && this.runtime?.getSessionState?.().state !== BattleState.RESOLVED) {
          this.scene.s11s14SceneCoordinator.rollbackS13Settlement();
        }
      },
      settleResult: context => this._settleSpecialResult(context),
      // 俘虏账先于城市/剧情提交，避免 appliedBattleResultIds 短路失败重试。
      beforeDomainSettlement: context => this._settleVictoryOrThrow(context),
      // P1：战果发现后不直接结算，由 battle.settle 命令经权威端口提交
      settlementRequired: context => { this._requestSettlementCommand(context); },
      afterDomainSettlement: context => this._settleUnavailableRescue(context),
      afterSettlement: async ({ result }) => {
        // 战果冻结时收束个人决斗目标：介入亲手击杀的组已真实 waveCleared（once 幂等），
        // 观战/回避战斗的组按历史结局在此补发，任务目标不会悬空。
        const duelGroup = result.battleId === S03_BATTLE_ID ? PERSONAL_DUEL_GROUPS.S03
          : result.battleId === S13_BATTLE_ID ? PERSONAL_DUEL_GROUPS.S13 : null;
        if (duelGroup) {
          // 观战与介入走不同事实：观战是"敌将脱身"，介入才是"斩将"，任务侧各挂一个可选目标。
          const observed = this.runtime?.getSessionState?.().mode === BattleMode.OBSERVE;
          const group = observed && result.battleId === S13_BATTLE_ID ? `${duelGroup}-escaped` : duelGroup;
          gameLoader.triggerSystem?.fire?.('waveCleared', { group });
        }
        // S13 结算后不自动切场景：剧情与任务要求从东北撤离旗（trg_s13_exit_s14）确认战果并进入 S14，
        // 自动 checkS13Exit 会绕过撤离对白、奖励与 headToFinale 目标。
      }
    };
  }

  _installDemoServices(gameLoader) {
    const scene = this.scene;
    const rescueObjectiveView = new RescueObjectiveView({
      width: Math.min(500, scene.logicalWidth - 32), title: '波才限时救援'
    });
    const rescueSystem = new RescueSystem({
      now: () => scene.simulationClock?.nowSeconds?.() ?? performance.now() / 1000,
      onEvent: (event, data) => {
        if (event === 'rescueStarted' || event === 'rescueStageAdvanced') {
          rescueObjectiveView.setSnapshot(data);
        }
      }
    });
    const irreversibleChoiceView = new IrreversibleChoiceView({
      width: Math.min(600, scene.logicalWidth - 32),
      onCommand: command => { void scene._handleIrreversibleChoiceCommand(command); }
    });
    const s04RouteCoordinator = new S04RouteCoordinator({
      readState: () => ({
        storyState: clone(gameLoader.blackboard?.get?.('storyState') || {}),
        warState: clone(gameLoader.blackboard?.get?.('warState') || {}),
        appliedBattleResultIds: clone(gameLoader.blackboard?.get?.('appliedBattleResultIds') || [])
      }),
      writeStoryState: storyState => {
        if (!gameLoader.blackboard) return false;
        gameLoader.blackboard.set('storyState', clone(storyState));
        return true;
      },
      hasTarget: sceneId => !!scene._worldLoadSession?.getChunk?.(sceneId)
        && !!scene._worldLoadSession?.findSpawn?.(sceneId, 'player'),
      createCheckpoint: checkpoint => scene.requestAutoSave({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId, sceneId: checkpoint.sceneId
      }),
      onCommitted: ({ route, operationId }) => gameLoader.triggerSystem?.fire?.('routeSelected', {
        routeId: route.id, entrySceneId: route.entrySceneId, operationId
      })
    });
    const endingConfig = clone(gameLoader.project?.extensions?.endings || null);
    const endingPresentationView = new EndingPresentationView({
      width: scene.logicalWidth, height: scene.logicalHeight,
      resolveImage: imageId => scene.assetManager?.getAsset?.(imageId) || null,
      onMusicChange: musicId => {
        if (musicId && scene.audioManager?.hasMusic?.(musicId)) scene.audioManager.playMusic?.(musicId);
        else scene.audioManager?.stopMusic?.(true);
      },
      onCommand: command => { void scene.s11s14SceneCoordinator._handleEndingPresentationCommand(command); }
    });
    const endingSystem = new EndingSystem({
      readState: () => scene.s11s14SceneCoordinator._readEndingRuntimeState(),
      commitState: state => scene.s11s14SceneCoordinator._writeEndingRuntimeState(state),
      restoreState: state => scene.s11s14SceneCoordinator._writeEndingRuntimeState(state),
      projectInput: state => scene.s11s14SceneCoordinator._projectEndingInput(state),
      emit: (event, payload) => {
        if (event === 'endingResolved') gameLoader.triggerSystem?.fire?.('endingResolved', clone(payload));
        return true;
      },
      checkpoint: checkpoint => scene.requestAutoSave({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId, sceneId: 'S14'
      })
    });
    const s11s12Coordinator = new S11S12Coordinator({
      rescueSystem,
      getLedger: () => scene.foodLedgerSystem || null,
      getBattleSession: () => this.runtime.getSessionState(),
      canUseRescue: () => this.runtime.canUseRescue(),
      readStoryState: () => clone(gameLoader.blackboard?.get?.('storyState') || {}),
      writeStoryState: storyState => {
        if (!gameLoader.blackboard) return false;
        gameLoader.blackboard.set('storyState', clone(storyState));
        return true;
      },
      createCheckpoint: checkpoint => scene.requestAutoSave({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId, sceneId: checkpoint.sceneId
      }),
      freezeBattleResult: candidate => this.runtime.freezeResult(candidate),
      createLowMoraleResult: context => scene.s11s14SceneCoordinator.createS12LowMoraleResult(context),
      rescueDefinitions: {
        S11: this.rescueDefinitions.get(S11_RESCUE_ID),
        S12: this.rescueDefinitions.get(S12_RESCUE_ID)
      },
      onEvent: (event, data) => scene.s11s14SceneCoordinator.handleS11S12Event(event, data)
    });
    const s13s14Coordinator = new S13S14Coordinator({
      readState: () => scene.s11s14SceneCoordinator._readS13S14State(),
      writeStoryState: storyState => {
        if (!gameLoader.blackboard) return false;
        gameLoader.blackboard.set('storyState', clone(storyState));
        return true;
      },
      applyS13Settlement: context => scene.s11s14SceneCoordinator.applyS13Settlement(context),
      applyResourceDivergence: context => scene.s11s14SceneCoordinator._applyS14ResourceDivergence(context),
      createCheckpoint: checkpoint => scene.requestAutoSave({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId, sceneId: checkpoint.sceneId
      }),
      hasTarget: sceneId => scene._findRegionIndexForScene?.(sceneId) >= 0,
      endingSystem
    });
    Object.assign(this, {
      rescueSystem, rescueObjectiveView, irreversibleChoiceView, s04RouteCoordinator,
      endingConfig, endingPresentationView, endingSystem, s11s12Coordinator, s13s14Coordinator
    });
    const offDamage = scene.combatSystem?.addDamageListener?.(
      event => scene.s05SceneCoordinator._handleS05CombatDamage(event)
    ) || (() => {});
    scene.resourceScope?.track(offDamage);
  }

  _projectCompatibilityFields() {
    const scene = this.scene;
    Object.assign(scene, {
      rescueSystem: this.rescueSystem,
      rescueObjectiveView: this.rescueObjectiveView,
      irreversibleChoiceView: this.irreversibleChoiceView,
      endingPresentationView: this.endingPresentationView,
      endingSystem: this.endingSystem,
      s04RouteCoordinator: this.s04RouteCoordinator,
      s11s12Coordinator: this.s11s12Coordinator,
      s13s14Coordinator: this.s13s14Coordinator,
      _endingConfig: this.endingConfig
    });
  }

  _markS05Visited(gameLoader) {
    const before = gameLoader.blackboard?.get?.('storyState');
    if (!before || (before.visitedScenes || []).includes('S05')) return true;
    gameLoader.blackboard.set('storyState', {
      ...before, visitedScenes: [...new Set([...(before.visitedScenes || []), 'S05'])]
    });
    return true;
  }

  /**
   * 观战模式：个人决斗组（S03 前锋 / S13 孙夏）不与玩家交手，
   * 墓碑式离场（tombstone 入存档链，切场景不复活），战果由 afterSettlement 按历史结局收束。
   */
  _retirePersonalDuelGroup(gameLoader, sceneId, mode) {
    if (mode !== BattleMode.OBSERVE) return false;
    const group = PERSONAL_DUEL_GROUPS[sceneId];
    if (!group) return false;
    const result = this.scene.context.services.placements?.despawn?.({ group });
    Logger.log('[S03S14BattleCoordinator] 观战离场个人决斗组:', group, result?.ok === true);
    return result?.ok === true;
  }

  /**
   * P7 身份判定（identityPolicy=auto 的战役专用）：
   * 玩家不在场/已阵亡 → observe；在场且仍握有军队 → takeover；在场但只剩亲卫 → support。
   * 三种身份都映射到 intervene/observe 两种战果口径，由 recordBattleMode 派生写回。
   */
  _resolveBattleIdentity({ sceneId } = {}) {
    const scene = this.scene;
    const player = scene?.playerEntity || scene?.player || scene?.getPlayer?.() || null;
    if (!player || player.dead === true) return 'observe';
    if (!BATTLE_SCENE_IDS.includes(sceneId)) return 'observe';
    const armyId = scene.playerArmyId || 'army.player.escort';
    const unit = scene.armyOrderSystem?.getUnit?.(armyId) || null;
    const troops = Number(unit?.troops ?? unit?.rosterTotal ?? 0);
    return troops > 0 ? 'takeover' : 'support';
  }

  _resolveS12LowMorale(gameLoader, { sceneId, definition }) {
    if (sceneId !== 'S12') return null;
    // 军团士气（ArmyOrderSystem 的军队单位），不再借用城池民心
    const armyUnit = this.scene.armyOrderSystem?.getUnit?.(this.scene.playerArmyId || 'army.player.escort') || null;
    const morale = Math.max(0, Math.floor(Number(
      armyUnit?.morale ?? definition.realtimeMorale?.yellow_turban
    ) || 0));
    const resolved = this.s11s12Coordinator?.resolveS12PreBattleMorale({ friendlyMorale: morale });
    if (resolved?.battleMayStart !== false) return null;
    if (!resolved.ok || !resolved.result) return { ok: false, code: resolved.code || 'lowMoraleResolutionRejected' };
    return {
      result: resolved.result,
      title: '未能开战',
      message: '守军士气已经归零，下曲阳战役直接冻结为官军胜利。'
    };
  }

  async _settleSpecialResult({ result, flow }) {
    if (result.battleId !== S13_BATTLE_ID) return null;
    const choice = this.scene.s11s14SceneCoordinator.buildS13Choice(this.runtime.getSessionState().mode, result);
    const settled = await this.s13s14Coordinator?.commitS13Choice?.(choice, {
      checkpointId: flow.checkpointId
    });
    if (!settled?.ok) return settled;
    this.scene._s13PendingSettlement = null;
    return settled;
  }

  /**
   * 城市/剧情战果提交前的战胜俘获账：按败方军团战损 × 政治转化率收编后备。
   * 失败必须中止提交；服务自身未落 events.victory，重试可安全补发。
   */
  _settleVictoryOrThrow(context) {
    const victory = this._settleVictoryCaptives(context);
    if (victory?.ok === false) {
      throw new Error(victory.message || victory.code || 'captiveSettlementRejected');
    }
    return victory;
  }

  /**
   * 仅玩家阵营亲自参战战胜时收编：观战不结算（用户定稿：观战=非参战者，
   * 玩家阵营获胜也无俘虏、不写战胜账，连败/洗刷等胜利收尾同样不做）。
   * 胜方 = definition.playerInterventionFactionId（缺省 yellow_turban），
   * 败方 = 另一参战阵营；casualties 以 armyId 为键（BattlefieldRuntimeSystem._createResult）。
   * 低士气直接冻结的战果 casualties 为 0，自然不产俘虏，但仍写胜利账/清连败。
   */
  _settleVictoryCaptives({ result, flow } = {}) {
    const settlement = this.scene.battleSettlementService;
    if (!settlement?.settleVictory || !result?.battleId) return null;
    const session = this.runtime?.getSessionState?.() || {};
    const identity = this.scene.battleEntryService?.getIdentity?.(result.battleId) || null;
    const participated = session.mode !== BattleMode.OBSERVE && identity !== 'observe';
    if (!participated) return null;
    const definition = this.getDefinition(result.battleId) || {};
    const playerFactionId = definition.playerInterventionFactionId
      || flow?.playerFactionId
      || 'yellow_turban';
    const create = definition.createParams || {};
    const attacker = create.attackerArmy || null;
    const defender = create.defenderArmy || null;
    const playerIsAttacker = String(attacker?.factionId) === String(playerFactionId);
    const playerWon = String(result.winnerFactionId) === String(playerFactionId);
    const winnerIsAttacker = playerWon
      ? playerIsAttacker
      : String(result.winnerFactionId) === String(attacker?.factionId);
    const ledgerArmy = this._resolvePlayerArmy();
    const captorArmyId = this.scene.playerArmyId
      || this.scene.companionSquadSystem?.getArmyId?.()
      || ledgerArmy?.id
      || null;
    const playerArmy = (captorArmyId
      ? this.scene.armyOrderSystem?.getUnit?.(captorArmyId)
      : null) || ledgerArmy;
    const winner = playerWon
      ? (playerIsAttacker ? attacker : defender)
      : (winnerIsAttacker ? attacker : defender);
    const loser = playerWon
      ? (playerIsAttacker ? defender : attacker)
      : (playerIsAttacker ? attacker : defender);
    if (!loser?.id) return { ok: false, code: 'defeatedArmyMissing', battleId: result.battleId };
    const casualties = result.casualties && typeof result.casualties === 'object'
      ? result.casualties
      : {};
    const loserLosses = Math.max(0, Math.floor(Number(casualties[loser.id]) || 0));
    // D5：守方胜不发俘虏。玩家守方获胜仍清连败/洗刷，但 enemyLosses=0；
    // 玩家无论攻方还是守方，战败都走 defeat 账，不能调用 settleVictory 伪装成胜利。
    if (!playerWon) {
      if (!settlement.settleBattle) return { ok: false, code: 'battleSettlementUnavailable' };
      const defeat = settlement.settleBattle({
        battleId: result.battleId,
        resultId: result.resultId || null,
        event: 'defeat',
        army: playerArmy || undefined,
        armyId: captorArmyId,
        initialManpower: playerArmy?.initialManpower ?? null,
        day: this.scene.simulationClock?.day ?? undefined
      });
      if (defeat?.ok === false) return defeat;
      const heroOutcome = this._resolveRealtimeHeroOutcome({
        result, winner, loser, winnerFactionId: result.winnerFactionId,
        captorArmyId, allowCapture: winnerIsAttacker
      });
      if (heroOutcome?.ok === false) return heroOutcome;
      this.scene.commitArmyStateToFoodLedger?.(captorArmyId);
      this.scene.syncFoodLedgerArmies?.();
      return defeat;
    }
    const outcome = settlement.settleVictory({
      battleId: result.battleId,
      resultId: result.resultId || null,
      army: playerArmy || undefined,
      armyId: captorArmyId,
      // 只有攻方胜才能把败方战损转为俘虏；守方胜的胜利账保留，但不产俘虏。
      enemyLosses: winnerIsAttacker ? loserLosses : 0,
      defeatedFactionId: loser.factionId || null
    });
    if (outcome?.ok === false) return outcome;
    const heroOutcome = this._resolveRealtimeHeroOutcome({
      result, winner, loser, winnerFactionId: result.winnerFactionId,
      captorArmyId, allowCapture: winnerIsAttacker
    });
    if (heroOutcome?.ok === false) return heroOutcome;
    this.scene.commitArmyStateToFoodLedger?.(captorArmyId);
    this.scene.syncFoodLedgerArmies?.();
    return outcome;
  }

  _resolveBattleCommanders(definition) {
    const armies = [definition?.createParams?.attackerArmy, definition?.createParams?.defenderArmy]
      .filter(Boolean);
    const playerFactionId = definition?.playerInterventionFactionId || 'yellow_turban';
    const result = {};
    for (const army of armies) {
      const playerArmyId = this.scene.playerArmyId
        || this.scene.companionSquadSystem?.getArmyId?.()
        || null;
      const runtimePlayerArmy = String(army.factionId) === String(playerFactionId) && playerArmyId
        ? this.scene.armyOrderSystem?.getUnit?.(playerArmyId)
        : null;
      const strategic = this.scene.armyOrderSystem?.getUnit?.(army.id)
        || runtimePlayerArmy
        || null;
      const state = this.scene.resolveArmyCommanderState?.({
        unit: strategic || army,
        side: 'battlefield',
        playerControlled: String(army.factionId) === String(playerFactionId)
      }) || null;
      const heroId = state?.heroId || army.commanderHeroId || null;
      const hero = heroId
        ? this.scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId) || null
        : null;
      result[army.factionId] = {
        factionId: army.factionId,
        armyId: army.id,
        heroId,
        name: hero?.name || army.commander?.name || null,
        aura: state?.hasCommander === false ? null : (hero?.aura || null),
        onField: true,
        commanderPenalty: state?.hasCommander === false
          ? { attack: state.attack, defense: state.defense, moralePenalty: state.moralePenalty }
          : null
      };
    }
    return result;
  }

  _resolveRealtimeHeroOutcome({
    result, winner, loser, winnerFactionId, captorArmyId, allowCapture
  } = {}) {
    const prisoners = this.scene.prisonerSystem;
    if (!prisoners?.resolveHeroBattleOutcome || !loser?.commanderHeroId) return null;
    const heroId = loser.commanderHeroId;
    const entities = this.scene.entityStore?.all || [];
    const heroEntity = entities.find(entity => (
      entity?.heroId === heroId || entity?.leaderHeroId === heroId
    )) || null;
    const stats = heroEntity?.getComponent?.('stats') || null;
    const hpRatio = stats && Number(stats.maxHp) > 0
      ? Math.max(0, Math.min(1, Number(stats.hp ?? 0) / Number(stats.maxHp)))
      : 0;
    const captorStats = this.scene.playerEntity?.getComponent?.('stats') || null;
    return prisoners.resolveHeroBattleOutcome({
      heroId,
      captorArmyId: winner?.id || captorArmyId,
      captorFactionId: winnerFactionId || winner?.factionId || null,
      loserArmyId: loser.id || null,
      originFactionId: loser.factionId || null,
      battleId: result.battleId,
      resultId: result.resultId || null,
      isCommander: true,
      hpRatio,
      captorLevel: Number(captorStats?.level ?? winner?.commanderLevel ?? 1),
      allowCapture: allowCapture !== false
    });
  }

  async _settleUnavailableRescue({ result }) {
    if (![S11_BATTLE_ID, S12_BATTLE_ID].includes(result.battleId)) return true;
    const mode = this.runtime.getSessionState().mode;
    if (mode !== BattleMode.OBSERVE && result.failureReason !== 'friendlyMoraleZero') {
      return true;
    }
    const sceneId = result.battleId === S11_BATTLE_ID ? 'S11' : 'S12';
    const unavailable = await this.s11s12Coordinator?.settleUnavailableRescue?.(sceneId, {
      mode,
      force: result.failureReason === 'friendlyMoraleZero',
      reason: result.failureReason === 'friendlyMoraleZero' ? 'friendlyMoraleZero' : 'modeObserved',
      completedAt: this.rescueSystem?.now?.()
    });
    if (unavailable?.ok === false) throw new Error(unavailable.message || unavailable.code);
    // 救援未展开（观战/战前崩溃）：补发"战局已定"事件，让任务侧的观战分支目标可达
    this.scene.gameLoader?.triggerSystem?.fire?.('rescueWatchResolved', {
      sceneId, reason: result.failureReason === 'friendlyMoraleZero' ? 'friendlyMoraleZero' : 'modeObserved'
    });
    return true;
  }

  /**
   * P1：battle.settle 命令的领域入口（由 SanguoDomainCommandFacade 路由）。
   * 幂等键由运行时固定为 settle:${resultId}，重复命令返回 idempotent。
   */
  async settle(payload = {}) {
    if (!this.runtime) throw new Error('battleRuntimeUnavailable');
    const resultId = payload?.resultId || null;
    return this.runtime.settleFrozenResult({ resultId });
  }

  _requestSettlementCommand({ result } = {}) {
    if (this._settleCommandInFlight) return;
    const resultId = result?.resultId;
    if (!resultId) return;
    const gateway = this.scene.sceneRuntime?.commandGateway;
    if (!gateway?.execute) {
      this.scene._showScreenTip(
        '结算命令通道不可用，战果将在下次进入时补提交。', { title: '结算失败' }
      );
      return;
    }
    this._settleCommandInFlight = true;
    this._settleRetryTicks = 0;
    this._settleAttempt += 1;
    Promise.resolve(gateway.execute({
      intentType: 'battle.command',
      actorRef: this.scene.playerEntity?.id || 'battle',
      // 命令级 operationId 每次尝试递增：失败可重试，成功后的重复结算由域内 settle:${resultId} 幂等兜底
      operationId: `battle-settle:${resultId}:${this._settleAttempt}`,
      payload: {
        operation: 'battle.settle',
        resultId,
        battleId: result.battleId || null,
        sceneId: this.scene.currentSceneId
      }
    })).then(outcome => {
      if (outcome?.ok === false) {
        throw new Error(outcome?.error?.message || outcome?.code || 'battleSettleRejected');
      }
      return outcome;
    }).catch(error => {
      this.scene._showScreenTip(
        `战果检查点未提交：${error?.message || error}。稍后自动重试。`,
        { title: '结算失败' }
      );
    }).finally(() => {
      this._settleCommandInFlight = false;
    });
  }

  open(sceneId) { return this.runtime?.openByScene(sceneId) || false; }
  selectMode(mode, sceneId) { return this.runtime?.selectMode(mode, sceneId) || false; }
  update(deltaTime) {
    const updated = this.runtime?.update(deltaTime);
    // 读档后或命令失败时，待结算战果仍可补发；30 帧退避避免每帧刷提示
    const pending = this.runtime?.getPendingSettlement?.();
    if (pending && !this._settleCommandInFlight) {
      this._settleRetryTicks += 1;
      if (this._settleRetryTicks >= 30) {
        this._settleRetryTicks = 0;
        this._requestSettlementCommand(pending);
      }
    }
    return updated;
  }
  getDefinition(battleId) { return this.runtime?.getDefinition(battleId) || null; }
  getRescueDefinition(definitionId) { return clone(this.rescueDefinitions.get(definitionId) || null); }
  hasRescueDefinition(definitionId) { return this.rescueDefinitions.has(definitionId); }
  getSessionState() { return this.runtime?.getSessionState() || {}; }
  isBattlefieldActive() { return this.runtime?.isBattlefieldActive() === true; }
  canUseRescue() { return this.runtime?.canUseRescue() === true; }
  freezeBattleResult(candidate) {
    return this.runtime?.freezeResult(candidate) || { ok: false, code: 'battleRuntimeUnavailable' };
  }
  captureCityWarState() { return this.runtime?.captureCityWarState() || null; }
  restoreCityWarState(snapshot) {
    return this.runtime?.restoreCityWarState(snapshot) || { ok: false, code: 'battleRuntimeUnavailable' };
  }
  applyBattleResult(params) {
    return this.runtime?.applyBattleResult(params)
      || Promise.resolve({ ok: false, code: 'battleRuntimeUnavailable' });
  }
  isInputLayerVisible(layer) { return this.runtime?.isInputLayerVisible(layer) === true; }
  handleInputLayer(layer, context) { return this.runtime?.handleInputLayer(layer, context) || false; }
  renderLayer(layer, ctx, width, height) { return this.runtime?.renderLayer(layer, ctx, width, height); }
  closeUi() { this.runtime?.closeUi(); }
  leaveBattleScene(options) { this.runtime?.leaveBattleScene(options); }
  capture() { return this.runtime?.capture() || {}; }
  validateSnapshot(data) { return this.runtime?.validateSnapshot(data) || { ok: false, code: 'battleRuntimeUnavailable' }; }
  restore(data) {
    const restored = this.runtime?.restore(data)
      || { ok: false, code: 'battleRuntimeUnavailable' };
    // 读档后的未结算冻结战果：下一帧由 update 补发 battle.settle
    if (restored?.ok !== false) this._settleRetryTicks = 30;
    return restored;
  }

  setRescueObjectiveTitle(definitionId) {
    const title = RESCUE_TITLE_BY_ID[definitionId];
    if (!title || !this.rescueObjectiveView) return false;
    this.rescueObjectiveView.title = title;
    return true;
  }

  dispose() {
    if (!this.runtime && !this.initialized) return;
    this._detachFrameUpdate?.();
    this._detachFrameUpdate = null;
    this.runtime?.dispose();
    this.rescueObjectiveView?.clear?.();
    this.irreversibleChoiceView?.close?.();
    this.endingPresentationView?.close?.();
    this.scene.s11s14SceneCoordinator?._removeS12GateEntity?.();
    if (this.scene.context.services.battleRuntime === this.runtime) {
      delete this.scene.context.services.battleRuntime;
    }
    this.runtime = null;
    this.definitions.clear();
    this.rescueDefinitions.clear();
    this.initialized = false;
  }
}

export default S03S14BattleCoordinator;
