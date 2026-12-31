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
import { getPlacementSignature } from '../../../src/core/scene/ScenePlacementRuntime.js';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

/**
 * Demo-owned S01–S14 scene state composition. The coordinator deliberately owns
 * no gameplay rules: it invokes the scene's existing, explicitly injected systems.
 */
export class SanguoSceneStateFlow extends SceneFlowCoordinator {
  constructor(scene) {
    super(scene, {
      captureSceneSaveState,
      restoreSceneSaveState,
      handleApplicationEvent,
      handleWorldItemPicked,
      handleEquipmentChanged
    }, {
      name: 'SanguoSceneStateFlow'
    });
    // 战役邀请 awaiting 状态（批次 A 2026-12-12）：非空=irreversibleChoiceView 归邀请链处置
    this._siegeInvitation = null;
  }

  /**
   * 玩家势力归属（2026-12-10 用户裁定）：加入黄巾=所属势力为黄巾军（factionId
   * yellow_turban + battleIntervenor 参战标签）；不加入=自建势力 player_faction
   * （与黄巾军友好——FactionRules.FRIENDLY_FACTION_PAIRS）；反叛后固定 player_faction
   * 且保留参战标签（黄巾 battleParticipant 视其为敌对）。faction 字段不动（'player'
   * 被操控绑定/敌我 legacy 链广泛依赖）。幂等；帧循环低速收敛（1s 一次）。
   */
  applyAllegianceFaction() {
    const story = this.gameLoader?.blackboard?.get?.('storyState') || {};
    const player = this.playerEntity || this.context?.player?.entity || null;
    if (!player) return null;
    let factionId = null;
    let intervenor = false;
    if (story.s02AllegianceJoined === true && story.s02FactionBetrayed !== true) {
      factionId = 'yellow_turban';
      intervenor = true;
    } else if (story.s02AllegianceIndependent === true || story.s02FactionBetrayed === true) {
      factionId = 'player_faction';
      intervenor = true;
    }
    if (!factionId) return null;
    const changed = player.factionId !== factionId;
    if (changed) {
      player.factionId = factionId;
      this._showScreenTip?.(factionId === 'yellow_turban'
        ? '你已归属黄巾军：随军参战是义务，拒绝将被视为叛离。'
        : '你以自建势力之名行事（与黄巾军友好）。', { title: '势力' });
    }
    // 参战标签幂等维护：加入/自建势力都参与战场敌我（battleParticipant 敌军按 factionId 判）。
    const tags = Array.isArray(player.tags) ? player.tags : [];
    const hasIntervenor = tags.includes('battleIntervenor');
    if (intervenor && !hasIntervenor) player.tags = [...tags, 'battleIntervenor'];
    else if (!intervenor && hasIntervenor) player.tags = tags.filter(tag => tag !== 'battleIntervenor');
    // 反叛标签（批次 A 2026-12-12）：FactionRules 友好对豁免依据——叛离黄巾后与黄巾
    // 参战单位互为敌对；标签只在 betrayed 事实成立时存在（独立自建势力不受影响）。
    const betrayed = story.s02FactionBetrayed === true;
    const hasBetrayTag = tags.includes('factionBetrayed');
    if (betrayed && !hasBetrayTag) player.tags = [...(Array.isArray(player.tags) ? player.tags : []), 'factionBetrayed'];
    else if (!betrayed && hasBetrayTag) player.tags = player.tags.filter(tag => tag !== 'factionBetrayed');
    return { ok: true, factionId, changed };
  }

  /**
   * 战役邀请（批次 A 2026-12-12 用户裁定）：行军方即黄巾阵营（SanguoGameLoaderCoordinator
   * armyOrder.factionId），玩家军团开围城=黄巾军发起新战役。加入线且未叛离时弹邀请窗
   * ——随军参战走既有围城介入链（复用 army.siegeInterveneRequested 全套映射）；拒绝
   * 进入反叛确认窗，确认后提交 story.s02.faction.betrayed（黄巾转敌对、逐出将领层、
   * 张角军团不再并入）。弹窗占用或非加入线时跳过邀请（围城按既定计划自动进行，
   * 不视为拒绝）；确认命令经 SanguoSceneCommandFlow.handleIrreversibleChoice 顶部
   * awaiting 分支回流（共享 irreversibleChoiceView 的按场景路由不适用大地图）。
   */
  _handleSiegeInvitationEvent(payload = {}) {
    const story = this.gameLoader?.blackboard?.get?.('storyState') || {};
    if (story.s02AllegianceJoined !== true || story.s02FactionBetrayed === true) {
      return { ok: false, code: 'notYellowTurbanMember' };
    }
    if (this._siegeInvitation) return { ok: false, code: 'invitationBusy' };
    const view = this.irreversibleChoiceView || this.scene?.irreversibleChoiceView;
    if (!view || view.visible) return { ok: false, code: 'choiceViewUnavailable' };
    this._openSiegeInvitation(payload.unitId, payload.kind);
    return { ok: true };
  }

  _kindText(kind) {
    return kind === 'pass' ? '关隘' : '城池';
  }

  _openSiegeInvitation(unitId, kind) {
    const view = this.irreversibleChoiceView || this.scene?.irreversibleChoiceView;
    if (!view) return;
    this._siegeInvitation = { phase: 'invite', unitId: unitId || null, kind: kind || null };
    view.open({
      title: '黄巾军战役',
      description: `黄巾军发起新的战役：你的军团已在${this._kindText(kind)}下开围。随军参战是麾下将领的义务，亲自督战方可亲临战场。`,
      allowCancel: false,
      selectedId: 'join',
      choices: [
        { id: 'join', label: '随军参战', consequences: ['亲自介入本场围城', '战场胜负回写围城进度'] },
        { id: 'refuse', label: '拒绝参战', consequences: ['将被视为叛离黄巾军', '黄巾军与你敌对', '张角军团不再并入'] }
      ]
    });
  }

  _openBetrayalConfirm(unitId, kind) {
    const view = this.irreversibleChoiceView || this.scene?.irreversibleChoiceView;
    if (!view) return;
    this._siegeInvitation = { phase: 'confirm', unitId: unitId || null, kind: kind || null };
    view.open({
      title: '叛离黄巾军',
      description: '拒绝随黄巾军参战将被视为叛离：黄巾军将与你敌对，张角麾下将领离队，此决定不可逆。确定吗？',
      allowCancel: true,
      selectedId: 'reconsider',
      choices: [
        { id: 'reconsider', label: '收回拒绝', consequences: ['返回战役邀请，重新选择'] },
        { id: 'confirmBetray', label: '确认叛离', consequences: ['黄巾军视你为敌', '立即生效并随档'] }
      ]
    });
  }

  /** 供 SanguoSceneCommandFlow.handleIrreversibleChoice 顶部路由；非空=弹窗归本链处置。 */
  isSiegeInvitationAwaiting() {
    return this._siegeInvitation != null;
  }

  handleSiegeInvitationCommand(command = {}) {
    const invitation = this._siegeInvitation;
    if (!invitation) return false;
    const view = this.irreversibleChoiceView || this.scene?.irreversibleChoiceView;
    if (command.type === 'cancel') {
      // 邀请窗 allowCancel=false 不发 cancel；确认窗 cancel=收回拒绝，回邀请窗
      this._openSiegeInvitation(invitation.unitId, invitation.kind);
      return true;
    }
    if (command.type !== 'selectChoice') return false;
    if (invitation.phase === 'invite') {
      if (command.choiceId === 'join') {
        this._siegeInvitation = null;
        view?.close?.();
        // 复用既有介入链（S09 跳转/战场映射/提示全套）
        const outcome = this.handleApplicationEvent({
          type: 'army.siegeInterveneRequested',
          payload: { unitId: invitation.unitId }
        });
        if (outcome?.ok !== true) {
          this._showScreenTip?.('未能介入本场围城，军团将按既定围城计划自动作战。', { title: '战役' });
          return false;
        }
        return true;
      }
      if (command.choiceId === 'refuse') {
        this._openBetrayalConfirm(invitation.unitId, invitation.kind);
        return true;
      }
      return false;
    }
    if (invitation.phase === 'confirm') {
      if (command.choiceId === 'reconsider') {
        this._siegeInvitation = null;
        view?.close?.();
        this._openSiegeInvitation(invitation.unitId, invitation.kind);
        return true;
      }
      if (command.choiceId === 'confirmBetray') {
        this._siegeInvitation = null;
        view?.close?.();
        return this._commitFactionBetrayal();
      }
    }
    return false;
  }

  /** 提交叛离事实；factionId/标签与敌对翻转由 applyAllegianceFaction 低速收敛落定。 */
  _commitFactionBetrayal() {
    const gateway = (this.scene?.sceneRuntime || this.sceneRuntime)?.commandGateway;
    const actorRef = this.scene?.playerEntity?.id || this.playerEntity?.id;
    if (!gateway || !actorRef) {
      this._showScreenTip?.('命令网关不可用，叛离未能生效。', { title: '叛离失败' });
      return false;
    }
    const outcome = gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:story.s02.faction.betrayed:siegerefuse:${Date.now()}`,
      payload: { definitionId: 'story.s02.faction.betrayed' }
    });
    if (outcome?.ok === false) {
      this._showScreenTip?.('叛离事实提交失败，请重试。', { title: '叛离失败' });
      return false;
    }
    this._showScreenTip?.('你已叛离黄巾军：黄巾军将你视为敌人，张角麾下将领离队。', { title: '叛离黄巾' });
    return true;
  }
}

function captureSceneSaveState({ snapshotMeta = null } = {}) {
  const pendingPlacementState = this.context.services.placements?.getPendingStateSnapshot?.()
    || { resourceNodes: [], placementStates: [] };
  const resourceNodeStates = new Map(pendingPlacementState.resourceNodes);
  for (const entity of this.entities || []) {
    const node = entity?.getComponent?.('resourceNode');
    if (node) resourceNodeStates.set(entity.id, node.serialize());
  }
  const deathDrops = this._deathDrops.capture();
  const placements = this.context.services.placements;
  const placementById = new Map((placements?.getPlacements?.() || [])
    .filter(placement => typeof placement?.id === 'string')
    .map(placement => [placement.id, placement]));
  const withPlacementSignature = (placementId, state) => {
    const placement = placementById.get(placementId);
    return placement ? { ...state, placementSignature: getPlacementSignature(placement) } : state;
  };
  const placementStates = new Map([...pendingPlacementState.placementStates]
    .map(([placementId, state]) => [placementId, withPlacementSignature(placementId, state)]));
  for (const item of this.pickupItems || []) {
    const placementId = item?.placementId;
    if (!placementId) continue;
    placementStates.set(placementId, withPlacementSignature(placementId, {
      kind: 'item', removed: item.picked === true,
      quantity: Math.max(0, Math.floor(Number(item.quantity) || 0))
    }));
  }
  const seenEnemies = new Set();
  // 首狼经 _ensureSpawnedPlacement 单独生成、不经组管理；不入遍历会让击杀后的
  // 尸体状态缺失，读档时 placement 按 spawnWhen 重新生成活狼（已杀的狼复活）。
  const enemyCandidates = [
    ...Object.values(this._groupEnemies || {}).flat(),
    ...(this.context?.services?.s01s02?.captureFirstWolfEntities?.() || [])
  ];
  for (const enemy of enemyCandidates) {
    if (!enemy?.id || seenEnemies.has(enemy.id)) continue;
    seenEnemies.add(enemy.id);
    const stats = enemy.getComponent?.('stats');
    const transform = enemy.getComponent?.('transform');
    const corpseState = this.context.services.corpses?.capture?.(enemy);
    placementStates.set(enemy.id, withPlacementSignature(enemy.id, corpseState || {
      kind: 'enemy', removed: this._isEntityDead(enemy),
      hp: Math.max(0, Number(stats?.hp) || 0),
      position: transform ? { x: transform.position.x, y: transform.position.y } : null,
      ai: this.aiSystem?.getRuntimeState?.(enemy) || null
    }));
  }
  const hasWorldStreaming = !!this.worldStreamingManager;
  // 开放世界已裁定不设围栏：玩家允许进入无场景空格，存档不再拒收。
  // 空格 current 由 WorldStreamingManager.validateSerialized 归一化到最近可加载格，
  // 避免读档校验失败把玩家踢回标题。
  const s11s14State = this.s11s14SceneCoordinator._captureS11S14SceneState();
  if (hasWorldStreaming) s11s14State.vehicleStates = [];
  return {
    worldStreamingState: this.worldStreamingManager?.serialize?.() || null,
    regionStates: [...(this._regionDynamicStates || new Map()).entries()].map(([regionId, state]) => ({
      regionId, state: cloneData(state)
    })),
    campfireLit: this._campfireService.snapshot().lit,
    campfireState: this._campfireService.snapshot(),
    containerInventories: this.context.services.containerInventories?.serialize?.() || null,
    firedPickups: [...(this._firedPickups || [])],
    clearedGroups: [...(this._clearedGroups || [])],
    ...(hasWorldStreaming ? {} : {
      resourceNodes: [...resourceNodeStates.entries()].map(([id, state]) => ({ id, state })),
      placementStates: [...placementStates.entries()].map(([id, state]) => ({ id, state })),
      deathDrops,
      s10StructureStates: this.s10ConstructionCoordinator._captureS10StructureStates()
    }),
    ...this._gameplaySnapshots.capture(),
    ...this.s03s14BattleCoordinator.capture(),
    rescueState: this.rescueSystem?.serialize?.() || null,
    playerConvoys: this.s02ArmyRescueCoordinator?.playerConvoy?.serialize?.() || [],
    farmIrrigation: (this.farmIrrigationFlow || this.s02ArmyRescueCoordinator?.farmIrrigationFlow)?.serialize?.() || null,
    ...s11s14State,
    gatheringPolicyOperations: this.s09RefugeeCoordinator.captureUnauthorizedHarvestOperations(),
    timeState: this.timeSystem?.serialize?.() || null,
    weatherState: this.weatherSystem?.serialize?.() || null
  };
}

function restoreSceneSaveState(data = {}) {
  const validation = validateSceneSaveState.call(this, data);
  if (!validation.ok) return validation;

  let rollbackState;
  try {
    rollbackState = captureSceneSaveState.call(this);
  } catch (error) {
    return {
      ok: false,
      errors: [{
        code: 'sceneStateRollbackCaptureFailed', path: '',
        message: error?.message || '场景状态回滚快照采集失败'
      }]
    };
  }

  const result = applySceneSaveState.call(this, data);
  if (result.ok) return result;

  const rollback = applySceneSaveState.call(this, rollbackState);
  if (rollback.ok) return result;
  return {
    ok: false,
    errors: [
      ...(result.errors || []),
      ...(rollback.errors || []).map(error => ({
        ...error,
        code: error.code || 'sceneStateRollbackFailed',
        path: error.path ? `rollback.${error.path}` : 'rollback'
      }))
    ]
  };
}

async function handleApplicationEvent(event = {}) {
  if (event.type === 'world.teleport') {
    const outcome = event.payload?.value || {};
    const sceneId = outcome.sceneId || outcome.request?.sceneId || null;
    const forwarded = await this._forwardCommittedSceneEnter?.(sceneId);
    if (forwarded !== true) {
      return {
        ok: false,
        code: 'committedSceneEnterForwardFailed',
        message: `已提交导航的 sceneEnter 接续失败: ${sceneId || 'unknown'}`
      };
    }
    // 场景切换存档统一挂在 ChunkNavigator.onSceneEnter（DataDrivenPrologueScene），此处不重复触发
  }
  if (event.type === 'army.siegeStarted') {
    return this._handleSiegeInvitationEvent(event.payload || {});
  }
  if (event.type === 'army.siegeInterveneRequested') {
    const payload = event.payload || {};
    const flow = this.armyOrderFlow || this.scene?.armyOrderFlow || null;
    const unitId = payload.unitId || payload.armyId || null;
    if (!flow?.interveneSiege || !unitId) {
      return { ok: false, code: 'siegeUnavailable', unitId };
    }
    const intervened = flow.interveneSiege({ unitId });
    if (intervened?.ok !== true) return { ok: false, ...intervened };
    // 记录本次介入：S09 守军状态机在玩家实际抵达 S09 时标记 arrived，
    // 抵达前不算撤离（修复介入竞态）；胜利/撤离/阵亡回写 finishSiegeIntervention。
    if (intervened.nodeId === 'city.s09') {
      const s09 = this.s09RefugeeCoordinator || this.scene?.s09RefugeeCoordinator || null;
      if (s09) s09.bindSiegeIntervention?.({ unitId, nodeId: intervened.nodeId });
      const scene = this.scene || this;
      if (scene.currentSceneId !== 'S09' && typeof scene._enterStreamedScene === 'function') {
        void Promise.resolve(scene._enterStreamedScene('S09')).then(entered => {
          if (entered === false) {
            scene._showScreenTip?.('未能进入广宗战场，请从大地图再次前往。', { title: '围城介入' });
          }
        }).catch(error => {
          console.warn('[siegeIntervene] 进入 S09 失败（不改变介入状态）', error?.message || error);
        });
      }
      this._showScreenTip?.(
        '已亲临广宗督战：歼灭守军即城破，撤离或阵亡则恢复自动围城。',
        { title: '围城介入' }
      );
      return { ok: true, ...intervened };
    }
    // 其余城池介入战场（2026-12-10）：围城节点 → 既有战场场景映射（场景自带战役会话
    // 与模式选择）。介入即暂停该围城日切（intervened），玩家在对应战场亲自参战；
    // 战场胜负 → 围城回写的桥接由战斗协调器消费（留白，见方案 §13.15）。
    const INTERVENTION_BATTLEFIELDS = {
      'city.s03': { sceneId: 'S03', name: '颍川' },
      'city.s04': { sceneId: 'S04', name: '长社' },
      'city.s05': { sceneId: 'S05', name: '宛城' },
      'city.s07': { sceneId: 'S07', name: '西华' }
    };
    const battlefield = INTERVENTION_BATTLEFIELDS[intervened.nodeId] || null;
    if (battlefield) {
      const scene = this.scene || this;
      if (scene.currentSceneId !== battlefield.sceneId
        && typeof scene._enterStreamedScene === 'function') {
        void Promise.resolve(scene._enterStreamedScene(battlefield.sceneId)).then(entered => {
          if (entered === false) {
            scene._showScreenTip?.(`未能进入${battlefield.name}战场，请从大地图再次前往。`, { title: '围城介入' });
          }
        }).catch(error => {
          console.warn('[siegeIntervene] 进入战场失败（不改变介入状态）', battlefield.sceneId, error?.message || error);
        });
      }
      this._showScreenTip?.(
        `已亲临${battlefield.name}督战：围城暂停自动结算，亲自扭转战局。`,
        { title: '围城介入' }
      );
      return { ok: true, ...intervened };
    }
    this._showScreenTip?.(
      '已标记亲自介入；该据点暂无专属场景战场，围城继续等待战斗结果回写。',
      { title: '围城介入' }
    );
    return { ok: true, ...intervened };
  }
  if (event.type === 'item.repaired') {
    const payload = event.payload || {};
    this.notificationSystem?.addNotification?.(
      `已锻造修复 ${payload.name || payload.itemId || '工具'}（${payload.durability}/${payload.maxDurability}）`,
      'success'
    );
    return { ok: true, itemId: payload.itemId || null, repaired: true };
  }
  if (!this.gameLoader) {
    return { ok: true, ignored: true, code: 'gameLoaderUnavailable' };
  }
  // 防环（TriggerSystem._publishWhenEvent 双保险之一）：when 事件桥发布的事件
  // 已在事件源处由 triggerSystem.fire 本地匹配过手写触发器，此处跳过回流，
  // 只留给 bridge 的 questSystem.consumeTaskEvent 消费任务目标。
  if (event.payload?.dispatchedViaTriggerFire === true) {
    return { ok: true, eventType: event.type, triggerLoopSuppressed: true };
  }
  if (event.type !== 'item.picked') {
    const dispatch = await this.gameLoader.triggerSystem.fireCoordinated(event.type, {
      ...(event.payload || {}),
      sourceEventType: event.type,
      sourceEventDefinitionId: event.eventDefinitionId || event.type,
      sourceEventSource: event.source || { kind: 'postCommitNotification', operationId: event.operationId || null },
      sourceEventActorRef: event.actorRef || event.payload?.actorRef || null,
      sourceEventSceneId: event.sceneId || event.payload?.sceneId || null,
      sourceEventPayload: event.payload || {},
      eventId: event.eventId || null,
      operationId: event.operationId || event.eventId || null,
      committed: true
    });
    if (dispatch.ok !== true) {
      return {
        ok: false,
        code: 'applicationEventTriggerFailed',
        message: `${event.type || 'unknown'} Trigger 执行失败`,
        dispatch
      };
    }
    return { ok: true, eventType: event.type, dispatch };
  }
  const payload = event.payload || {};
  const itemId = payload.itemId || payload.item?.id || payload.definitionId;
  if (!itemId) return { ok: true, ignored: true, code: 'itemIdMissing' };
  if (!this._firedPickups) this._firedPickups = new Set();
  const uid = [event.operationId || event.eventId, payload.definitionId || itemId,
    payload.instanceId || payload.groundId || 'stack'].join(':');

  if (payload.placementId && payload.complete === true) {
    this.context.services.placements?.addPendingPlacementState?.(
      payload.placementId,
      { kind: 'item', removed: true, quantity: 0 }
    );
  }
  if (this._firedPickups.has(uid)) {
    return { ok: true, idempotent: true, code: 'itemPickupAlreadyConsumed' };
  }

  const dispatch = await this.gameLoader.triggerSystem.fireCoordinated('itemPickup', {
    ...payload,
    itemId,
    item: payload.item || itemId,
    id: itemId,
    sourceEventType: event.type,
    sourceEventDefinitionId: event.eventDefinitionId || event.type,
    sourceEventSource: event.source || { kind: 'postCommitNotification', operationId: event.operationId || null },
    sourceEventActorRef: event.actorRef || event.payload?.actorRef || null,
    sourceEventSceneId: event.sceneId || event.payload?.sceneId || null,
    sourceEventPayload: event.payload || {},
    operationId: event.operationId || null,
    eventId: event.eventId,
    groundId: payload.groundId || null,
    placementId: payload.placementId || null,
    complete: payload.complete === true,
    quantity: Math.max(0, Number(payload.quantity) || 0),
    committed: true
  });
  if (dispatch.ok !== true) {
    return {
      ok: false,
      code: 'itemPickupTriggerFailed',
      message: `itemPickup Trigger 执行失败: ${itemId}`,
      dispatch
    };
  }

  this._firedPickups.add(uid);
  Logger.log('[DDScene] itemPickup committed:', itemId);
  return { ok: true, itemId, dispatch };
}

/** 仅供尚未迁移调用方使用；正式路径由 PostCommitNotificationBus 的 item.picked 事件进入。 */
function handleWorldItemPicked(item) {
  if (!item || (item.pickupCommitted !== true && item.picked !== true)) return false;
  return handleApplicationEvent.call(this, {
    eventId: item.pickupEventId || item.operationId || item.entityId || item.id,
    operationId: item.operationId || item.pickupEventId || item.id,
    type: 'item.picked',
    payload: {
      groundId: item.groundId || null,
      placementId: item.placementId || null,
      entityId: item.entityId || null,
      complete: item.picked === true,
      definitionId: item.definitionId || item.id,
      itemId: item.itemId || item.id,
      instanceId: item.instanceId || null,
      quantity: item.quantity || 1,
      item
    }
  });
}

/** 已提交的装备变更只投影为内容 trigger，不持有装备事实。 */
function handleEquipmentChanged(info = null) {
  if (!this.gameLoader) return false;
  const equipment = this.playerEntity?.getComponent?.('equipment');
  const slots = equipment?.slots || {};
  const rawSlot = info?.slot || (slots.mainhand ? 'mainhand' : 'weapon');
  const slot = rawSlot === 'mainhand' ? 'weapon' : rawSlot;
  const isUnequip = info?.action === 'unequip';
  const changed = isUnequip
    ? (info?.oldItem || null)
    : (info?.item || slots[rawSlot] || slots.mainhand || slots.weapon || null);
  this.gameLoader.triggerSystem.fire(isUnequip ? 'unequipItem' : 'equipItem', {
    slot,
    rawSlot,
    item: changed ? (changed.id || changed.name || '') : ''
  });
  return true;
}

function validateSceneSaveState(data) {
  if (data?.timeState != null) {
    if (typeof this.timeSystem?.validateSerialized !== 'function') {
      return failure('timeState', '昼夜运行时尚未就绪', 'timeRuntimeUnavailable');
    }
    const timeCheck = this.timeSystem.validateSerialized(data.timeState);
    if (!timeCheck.ok) {
      const error = timeCheck.errors?.[0] || {};
      return failure(
        error.path ? `timeState.${error.path}` : 'timeState',
        error.message || '昼夜状态校验失败',
        error.code || 'invalidTimeState'
      );
    }
  }
  const battleValidation = this.s03s14BattleCoordinator.validateSnapshot(data);
  if (!battleValidation.ok) {
    const detail = battleValidation.code === 'unknownBattleId'
      ? `：${battleValidation.battleId || '缺少 battleId'}（定义=${battleValidation.hasDefinition === true ? '已注册' : '未注册'}，流程=${battleValidation.hasFlow === true ? '已注册' : '未注册'}）`
      : '';
    return failure('battleState', `战役运行状态校验失败: ${battleValidation.code}${detail}`, battleValidation.code, battleValidation.path);
  }
  if (data.rescueState) {
    if (!this.rescueSystem) return failure('rescueState', '救援运行时尚未就绪', 'rescueRuntimeUnavailable');
    const check = this.rescueSystem.validateSerialized(data.rescueState);
    if (!check.ok) return failure('rescueState', `救援状态校验失败: ${check.code}`, check.code);
    const rescueId = data.rescueState.definition?.id || null;
    if (rescueId && !this.s03s14BattleCoordinator.hasRescueDefinition(rescueId)) {
      return failure('rescueState.definition.id', `未知救援配置: ${rescueId}`, 'unknownRescueId');
    }
  }
  const containerCheck = this.context.services.containerInventories?.validateSerialized?.(data.containerInventories);
  if (containerCheck && !containerCheck.ok) return { ok: false, errors: containerCheck.errors.map(error => ({
    ...error, path: error.path ? `containerInventories.${error.path}` : 'containerInventories'
  })) };
  if (data.worldStreamingState) {
    if (!this.worldStreamingManager) return failure('worldStreamingState', '世界流式运行时尚未就绪', 'worldStreamingUnavailable');
    const check = this.worldStreamingManager.validateSerialized(data.worldStreamingState);
    if (!check.ok) return { ok: false, errors: check.errors.map(error => ({
      ...error, path: error.path ? `worldStreamingState.${error.path}` : 'worldStreamingState'
    })) };
  }
  const deathDropValidation = this._deathDrops.validate(data.deathDrops);
  if (!deathDropValidation.ok) return deathDropValidation;
  const s11s14Check = this.s11s14SceneCoordinator._validateS11S14SceneState(data);
  if (!s11s14Check.ok) return s11s14Check;
  const gameplayValidation = this._gameplaySnapshots.validate(data);
  if (!gameplayValidation.ok) return gameplayValidation;
  const s10StructureCheck = this.s10ConstructionCoordinator._validateS10StructureStates(data.s10StructureStates);
  if (!s10StructureCheck.ok) {
    return failure(
      Number.isInteger(s10StructureCheck.index) ? `s10StructureStates[${s10StructureCheck.index}]` : 's10StructureStates',
      'S10 工事动态状态校验失败', s10StructureCheck.code
    );
  }
  return { ok: true, errors: [] };
}

function applySceneSaveState(data) {
  try {
    if (data.worldStreamingState) {
      const worldRestore = this.worldStreamingManager.deserialize(data.worldStreamingState);
      if (!worldRestore.ok) return {
        ok: false,
        errors: worldRestore.errors.map(error => ({
          ...error,
          path: error.path ? `worldStreamingState.${error.path}` : 'worldStreamingState'
        }))
      };
    }
    this._regionDynamicStates = new Map((data.regionStates || [])
      .filter(entry => typeof entry?.regionId === 'string' && entry.state && typeof entry.state === 'object')
      .map(entry => [entry.regionId, cloneData(entry.state)]));
    const containerRestore = this.context.services.containerInventories?.restore?.(data.containerInventories);
    if (containerRestore && !containerRestore.ok) return { ok: false, errors: containerRestore.errors };
    this._firedPickups = new Set(data.firedPickups || []);
    this._clearedGroups = new Set(data.clearedGroups || []);
    this.s09RefugeeCoordinator.restoreUnauthorizedHarvestOperations(data.gatheringPolicyOperations);
    const storyStateNow = this.gameLoader?.blackboard?.get?.('storyState') || {};
    const restoredStoryDay = Math.max(1, Math.floor(Number(
      storyStateNow.day != null ? storyStateNow.day : storyStateNow.currentDay
    ) || 1));
    if (data.timeState != null && this.timeSystem?.deserialize?.(data.timeState) !== true) {
      return failure('timeState', '昼夜状态恢复失败', 'timeStateRestoreFailed');
    }
    if (data.weatherState && this.weatherSystem?.deserialize?.(data.weatherState) !== true) {
      return failure('weatherState', '天气状态恢复失败', 'weatherStateRestoreFailed');
    }
    this.timeSystem?.setCurrentDay?.(restoredStoryDay);
    if (!data.worldStreamingState) {
      this.context.services.placements?.setPendingStates?.({
        resourceNodes: data.resourceNodes || [],
        placementStates: data.placementStates || []
      });
    }

    const placementRuntime = this.context.services.placements;
    const rebuild = placementRuntime?.rebuild?.(this.currentSceneId)
      || failure('placementStates', '场景放置运行时尚未就绪', 'placementRuntimeUnavailable');
    if (!rebuild.ok) return rebuild;
    placementRuntime.applyPendingToExisting([
      ...(this.entities || []),
      ...(this.pickupItems || []),
      ...(this.equipmentItems || [])
    ]);
    this.cityWarStateBridge.syncResourceNodes(
      this.gameLoader?.blackboard?.get?.('warResourceNodeStates') || []
    );

    const gameplayFoundations = this._gameplaySnapshots.restoreFoundations(data);
    if (!gameplayFoundations.ok) return gameplayFoundations;
    if (!data.worldStreamingState) {
      const s10StructureRestore = this.s10ConstructionCoordinator._restoreS10StructureStates(
        data.s10StructureStates || []
      );
      if (!s10StructureRestore.ok) {
        return failure(
          's10StructureStates',
          `S10 工事动态状态恢复失败: ${s10StructureRestore.siteId || s10StructureRestore.riderId || 'unknown'}`,
          s10StructureRestore.code
        );
      }
    }
    if (data.battleState || data.battlefieldRuntimeState || data.cityWarState) {
      const restored = this.s03s14BattleCoordinator.restore(data);
      if (!restored.ok) {
        return failure(restored.path || 'battleState', `战役运行状态恢复失败: ${restored.code}`, restored.code);
      }
    }
    if (data.rescueState) {
      const restored = this.rescueSystem.deserialize(data.rescueState);
      if (!restored.ok) return failure('rescueState', '救援状态恢复失败', restored.code);
      if (restored.state?.definitionId) this.s03s14BattleCoordinator.setRescueObjectiveTitle(restored.state.definitionId);
      this.rescueObjectiveView?.setSnapshot?.(restored.state);
    }
    const s11s14Restore = this.s11s14SceneCoordinator._restoreS11S14SceneState(data);
    if (!s11s14Restore.ok) return s11s14Restore;
    if (data.worldStreamingState) {
      const domainRestore = this.sanguoWorldRuntimeCoordinator.restoreStreamedDomainState(this.currentSceneId);
      if (domainRestore?.ok === false) {
        return failure(
          'worldStreamingState',
          `当前地图块领域状态恢复失败: ${domainRestore.definitionId || domainRestore.siteId || 'unknown'}`,
          domainRestore.code || 'streamedDomainRestoreFailed'
        );
      }
    } else {
      const dropRestore = this._deathDrops.restore(data.deathDrops || []);
      if (!dropRestore.ok) return dropRestore;
    }

    const convoyRestore = this.s02ArmyRescueCoordinator?.playerConvoy?.restore?.(data.playerConvoys || []);
    if (convoyRestore && convoyRestore.ok === false) {
      return failure('playerConvoys', `运输车恢复失败: ${convoyRestore.code}`, convoyRestore.code);
    }

    const irrigationFlow = this.farmIrrigationFlow || this.s02ArmyRescueCoordinator?.farmIrrigationFlow;
    if (irrigationFlow?.restore) irrigationFlow.restore(data.farmIrrigation || null);

    const restoredClass = this.playerEntity?.getComponent?.('stats')?.class;
    const restoredStory = this.gameLoader?.blackboard?.get?.('storyState') || {};
    const supportedClasses = ['warrior', 'archer', 'strategist'];
    if (restoredStory.classSelectionCommitted === true
      && (!supportedClasses.includes(restoredClass) || restoredStory.selectedClass !== restoredClass)) {
      return failure('selectedClass', '职业存档事实与玩家属性不一致', 'classStateMismatch');
    }
    if (supportedClasses.includes(restoredClass)) {
      const classSystem = this._ensureClassSystem();
      if (!classSystem?.restoreClass?.(this.playerEntity.id, restoredClass)) {
        return failure('selectedClass', `职业运行状态恢复失败: ${restoredClass}`, 'classRestoreFailed');
      }
      this._classSelected = true;
      this.selectedClass = restoredClass;
      this.playerEntity.class = restoredClass;
    } else {
      const classSystem = this._ensureClassSystem();
      classSystem?.clearClass?.(this.playerEntity?.id);
      if (this.playerEntity) delete this.playerEntity.class;
      const stats = this.playerEntity?.getComponent?.('stats');
      if (stats) delete stats.class;
      this._classSelected = false;
      this.selectedClass = null;
    }
    this._syncPlayerClassAppearance(this.selectedClass);
    // 读档恢复后重建成长投影基线（stats 已含存档成长效果，防差量双算）
    this.sanguoProgressionStatsFlow?.projectProgressionStats?.('restore');
    // 已分配的属性点重新写回玩家 stats（账本在 storyState.playerAttributePoints，只在进场时应用一次）
    this.sanguoExperienceFlow?.restoreAllocatedAttributes?.();
    this._syncUnlockedClassSkills();
    const gameplayActors = this._gameplaySnapshots.restoreActors(data);
    if (!gameplayActors.ok) return gameplayActors;
    this._classConfirm = null;
    this._classSelectionBusy = false;
    this._campfireService.restore(
      data.campfireState || { lit: data.campfireLit === true },
      { particleSystem: this.particleSystem }
    );
    this._s01s02Coordinator?.projectRestoredAtmosphere?.({
      hasTimeState: Boolean(data.timeState),
      hasWeatherState: Boolean(data.weatherState)
    });
    this._s09AudioDirector?.syncScene?.(this.currentSceneId);
    void this.sanguoSceneNavigationCoordinator.projectEntryRuntime(this.currentSceneId);
    return { ok: true, errors: [] };
  } catch (error) {
    return failure('', error?.message || String(error), 'sceneStateRestoreFailed');
  }
}

function failure(path, message, code) {
  return { ok: false, errors: [{ code, path, message }] };
}

export default SanguoSceneStateFlow;
