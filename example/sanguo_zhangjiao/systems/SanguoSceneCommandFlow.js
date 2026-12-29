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

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

/**
 * 勘探经济 M3 §2.3：勘探目录 direct 野外矿手采原子 policy（纯函数，零框架改动）。
 * - 预检在 prepare 阶段同步完成（未揭示 / 账本枯竭直接返回 ok:false，背包不会入库）；
 * - commit 先更新 endingInputs 再最后一步调 consumeVein（幂等键与背包入库 settleOperationId 同源：
 *   `${context.operationId}:settle`）；consumeVein 返回不一致即抛错交 GatheringSystem 全量回滚；
 * - rollback 只补偿前半段 endingInputs，绝不回退已提交成功的 veins。
 */
export function prepareDirectVeinGatheringPolicy(context = {}, { veinLedger = null, blackboard = null, placements = null } = {}) {
  const placementId = context?.nodeEntity?.placementId || context?.session?.nodeEntity?.placementId || null;
  if (!placementId || !veinLedger) return null;
  const deposit = veinLedger.getDepositByPlacementId?.(placementId) || null;
  if (!deposit || deposit.mode !== 'direct') return null;

  if (!veinLedger.isProspected(deposit.id)) return { ok: false, code: 'veinNotProspected' };
  if (!(veinLedger.getRemaining(placementId) > 0)) return { ok: false, code: 'veinDepleted' };

  const resourceType = context.node?.resourceType;
  const operationId = context.operationId || null;
  // 与 GatheringSystem L238 settleOperationId 完全同源
  const settleOperationId = operationId ? `${operationId}:settle` : null;
  const prevStory = blackboard?.get?.('storyState') || {};
  const prevEndingInputs = prevStory.endingInputs !== undefined ? cloneData(prevStory.endingInputs) : undefined;
  let wroteEnding = false;

  return {
    ok: true,
    commit: ({ accepted } = {}) => {
      if (blackboard && operationId && ['wood', 'iron', 'food', 'herb'].includes(resourceType)) {
        const cur = cloneData(blackboard.get('storyState') || {});
        const endingInputs = cloneData(cur.endingInputs || {});
        const cumulative = cloneData(endingInputs.cumulativeGathering || { wood: 0, iron: 0, food: 0, herb: 0 });
        cumulative[resourceType] = Math.max(0, Math.floor(Number(cumulative[resourceType]) || 0))
          + Math.max(0, Math.floor(Number(accepted) || 0));
        endingInputs.cumulativeGathering = cumulative;
        endingInputs.gatheringOperations = [...new Set([...(endingInputs.gatheringOperations || []), operationId])].slice(-512);
        blackboard.set('storyState', { ...cur, endingInputs });
        wroteEnding = true;
      }

      const res = veinLedger.consumeVein(placementId, accepted, { operationId: settleOperationId || operationId });
      if (!res || res.ok !== true || res.idempotent === true || Number(res.accepted) !== Number(accepted)) {
        throw new Error(res?.code || 'veinConsumeMismatch');
      }

      // 实体 remaining 刚才已被 GatheringSystem 减过 accepted，这里只同步赋值绝不二次扣减
      if (context.node) {
        context.node.remaining = res.remaining;
        context.node.depleted = res.depleted;
      }
      if (res.depleted && placements?.tombstonePlacement) {
        try { placements.tombstonePlacement(placementId, { reason: 'resourceNodeDepleted' }); } catch (_) { /* consumeVein 已兜底墓碑 */ }
      }
      wroteEnding = false;
      return { ok: true };
    },
    rollback: () => {
      if (!wroteEnding || !blackboard) return;
      const cur = blackboard.get('storyState') || {};
      if (prevEndingInputs === undefined) {
        const { endingInputs: _drop, ...rest } = cur;
        blackboard.set('storyState', rest);
      } else {
        blackboard.set('storyState', { ...cur, endingInputs: cloneData(prevEndingInputs) });
      }
      wroteEnding = false;
    }
  };
}

const commandMethods = {
  prepareSceneGatheringSettlement(context = {}) {
    // 勘探经济 M3：direct 勘探矿不进入 S05 剧情铁矿/S09 粮仓未授权采集政策，统一走 VeinLedger 账本 policy
    const placementId = context?.nodeEntity?.placementId || context?.session?.nodeEntity?.placementId || null;
    const veinLedger = this.context?.services?.veinLedger || this.gameLoader?.veinLedgerService || null;
    if (placementId && veinLedger?.getDepositByPlacementId?.(placementId)?.mode === 'direct') return null;
    const { node } = context;
    if (this.currentSceneId === 'S05' && node?.resourceType === 'iron') {
      return this.s05SceneCoordinator._prepareS05MineGatheringSettlement(context);
    }
    if (this.currentSceneId === 'S09' && node?.resourceType === 'food') {
      return this.s09RefugeeCoordinator.prepareUnauthorizedHarvestSettlement(context);
    }
    return null;
  },

  /** 将已通过场景政策的采集原子投影为结局隐藏输入，失败可完整回滚 StoryState。 */
  prepareGatheringSettlement(context = {}) {
    const scenePolicy = this.prepareSceneGatheringSettlement(context);
    if (scenePolicy?.ok === false || scenePolicy?.idempotent === true) return scenePolicy;
    const { operationId, node } = context;

    // 勘探经济 M3：命中 direct 勘探矿点则使用单一原子矿藏 policy（不与其它会失败的 commit 串联）
    const placementId = context.nodeEntity?.placementId || context.session?.nodeEntity?.placementId || null;
    const veinLedger = this.context?.services?.veinLedger || this.gameLoader?.veinLedgerService || null;
    const directDeposit = placementId ? veinLedger?.getDepositByPlacementId?.(placementId) : null;
    if (directDeposit?.mode === 'direct') {
      if (!operationId) return { ok: false, code: 'operationIdRequired' };
      const blackboard = this.gameLoader?.blackboard;
      const applied = blackboard?.get?.('storyState')?.endingInputs?.gatheringOperations || [];
      if (applied.includes(operationId)) return { ok: true, idempotent: true };
      return prepareDirectVeinGatheringPolicy(context, {
        veinLedger,
        blackboard,
        placements: this.context?.services?.placements || null
      });
    }
    if (this.currentSceneId === 'S01'
      && ['resource.wild_berry', 'resource.wolf_hide'].includes(node?.itemId)) return scenePolicy;
    const resourceType = node?.resourceType;
    if (!operationId || !['wood', 'iron', 'food', 'herb'].includes(resourceType)) return scenePolicy;
    const blackboard = this.gameLoader?.blackboard;
    if (!blackboard) return { ok: false, code: 'storyStateUnavailable' };
    const storyBefore = cloneData(blackboard.get('storyState') || {});
    const applied = storyBefore.endingInputs?.gatheringOperations || [];
    if (applied.includes(operationId)) return { ok: true, idempotent: true };
    return {
      ok: true,
      commit: details => {
        const sceneResult = scenePolicy?.commit?.(details);
        if (sceneResult === false || sceneResult?.ok === false) {
          throw new Error(sceneResult?.code || 'sceneGatheringPolicyRejected');
        }
        const current = cloneData(blackboard.get('storyState') || storyBefore);
        const endingInputs = cloneData(current.endingInputs || {});
        const cumulative = cloneData(endingInputs.cumulativeGathering || { wood: 0, iron: 0, food: 0, herb: 0 });
        cumulative[resourceType] = Math.max(0, Math.floor(Number(cumulative[resourceType]) || 0))
          + Math.max(0, Math.floor(Number(details?.accepted) || 0));
        endingInputs.cumulativeGathering = cumulative;
        endingInputs.gatheringOperations = [...new Set([...(endingInputs.gatheringOperations || []), operationId])].slice(-512);
        blackboard.set('storyState', { ...current, endingInputs });
        return { ok: true };
      },
      rollback: () => {
        try { scenePolicy?.rollback?.(); } finally { blackboard.set('storyState', storyBefore); }
      }
    };
  },

  shouldForwardGatheringEvent(event, data = {}) {
    if (event !== 'completed' || data.idempotent !== true) return true;
    this._showScreenTip('该次采集已经结算，不会重复获得资源或扣除声望。');
    return false;
  },

  grantGatheringProficiency(data = {}) {
    if (Number(data.accepted) <= 0 || !data.operationId) return false;
    const definition = this.proficiencySystem?.getDefinition?.('gathering');
    const amount = Math.max(1, Math.floor(Number(data.accepted) * (definition?.experiencePerUnit || 1)));
    const result = this.proficiencySystem?.gainExperience?.({
      characterId: this.playerEntity?.id,
      type: 'gathering',
      amount,
      operationId: `gathering:${data.operationId}`
    });
    if (result?.ok === false) console.warn('[SanguoSceneCommandCoordinator] 采集熟练度提交失败:', result.code);
    return result?.ok !== false;
  },

  async handleGatheringEvent(event, data = {}) {
    // 剥皮被打断（受击/移动）但已部分结算：若尸体资源恰好剥完，与 completed 同样进入
    // 骷髅化与衰减；否则提示玩家尸体仍可继续剥取——避免玩家以为剥皮失败而弃置尸体。
    const isInterruptedPartiallyCommitted = event === 'interrupted'
      && data.ok === true && data.committed === true && Number(data.accepted) > 0;
    if (event === 'completed' && (data.ok !== true || data.committed !== true)) return false;
    if (event === 'completed' || isInterruptedPartiallyCommitted) {
      const depletedCorpse = Number(data.nodeRemaining) <= 0
        ? this.entityStore?.getById?.(data.nodeId)
        : null;
      if (this.currentSceneId === 'S01'
        && data.itemId === 'resource.wolf_hide'
        && depletedCorpse?.isCorpse === true) {
        const placements = this.context?.services?.placements;
        const placement = !depletedCorpse.placementId && data.nodeId
          ? placements?.inspectPlacement?.(data.nodeId)?.placement || null
          : null;
        if (placement?.id) depletedCorpse.placementId = placement.id;
        // 剥皮完成：尸体化为骷髅（渲染层按此标记切换骨架表现）并启动 30 秒消失衰减
        depletedCorpse.corpseHarvested = true;
        const corpses = this.context?.services?.corpses || this.corpseRuntime;
        const decay = corpses?.startDecay?.(depletedCorpse, {
          durationSeconds: 30,
          operationId: data.operationId || data.gatheringOperationId || null
        });
        if (decay?.ok !== true) {
          console.warn('[SanguoSceneCommandCoordinator] 狼尸体衰减未启动，已提交剥皮不受影响', {
            result: decay || null,
            nodeId: data.nodeId || null,
            nodeRemaining: data.nodeRemaining,
            placementId: depletedCorpse.placementId || null,
            hasCorpseRuntime: !!corpses
          });
        }
      } else if (isInterruptedPartiallyCommitted && Number(data.nodeRemaining) > 0
        && this.entityStore?.getById?.(data.nodeId)?.isCorpse === true) {
        this._showScreenTip?.('剥皮被打断，尸体仍有可剥取的部分，可以继续。');
      }
      const sourceOperationId = data.operationId || data.gatheringOperationId;
      if (!sourceOperationId) {
        console.warn('[SanguoSceneCommandCoordinator] 已提交采集缺少稳定 operationId，未发布 gathering.completed');
      } else {
        try {
          const published = await this.publishApplicationEvent('gathering.completed', cloneData(data), {
            operationId: `application:gathering.completed:${sourceOperationId}`,
            sceneId: this.currentSceneId
          });
          if (published?.ok !== true) {
            console.warn('[SanguoSceneCommandCoordinator] gathering.completed 发布失败，采集事实保持已提交', published);
          }
        } catch (error) {
          console.warn('[SanguoSceneCommandCoordinator] gathering.completed 发布异常，采集事实保持已提交', error);
        }
      }
    }
    if ((event === 'completed' || event === 'interrupted')
      && data.toolBroken === true
      && this._s05MinePendingSettlements.has(data.operationId)) {
      await this.s05SceneCoordinator._finalizeS05MineCollapse(data);
    }
    if (event === 'completed' && this.s09RefugeeCoordinator.hasUnauthorizedHarvest(data.operationId)) {
      this._showScreenTip('未获许可取走粮食：声望 -5，粮仓哨兵已被惊动。');
    }
    if (event === 'completed') this.grantGatheringProficiency(data);
    if (event === 'riskTriggered') {
      this.gameLoader?.triggerSystem?.fire?.('gatheringRisk', {
        riskId: data.id,
        riskType: data.type,
        nodeId: data.nodeId
      });
      return true;
    }
    // S01 剧情事务、placement 和 reveal event 全部成立后，教程辅助分支才消费完成信号。
    if (event === 'completed') this._tutorialFlow.notify('gatheringCompleted', data);
    return true;
  },

  /** reveal 补偿成功后恢复被延后的纯辅助分支，不重复提交采集业务事实。 */
  resumeGatheringAfterReveal(data = {}) {
    if (this.currentSceneId !== 'S01') return false;
    this.grantGatheringProficiency(data);
    this._tutorialFlow.notify('gatheringCompleted', data);
    return true;
  },

  /** 手柄/触屏方向攻击先交给 S14 武器席；消费后禁止乘员个人武器重复攻击。 */
  handleBasicAttackIntent(intent = {}) {
    return this.s11s14SceneCoordinator.handleBasicAttackIntent(intent) === true;
  },

  canPerformBasicAttack() {
    // 战斗非硬锁（引擎设计）：非战斗（猎捕中立生物、挥空）与战斗中均可普攻；
    // 是否进战由 CombatSystem.applyDamage 命中结算决定。S14 武器席优先消费指针攻击。
    if (this.s11s14SceneCoordinator.handlePointerBasicAttack()) return false;
    return true;
  },

  handleIrreversibleChoice(command = {}) {
    // 战役邀请（批次 A 2026-12-12）：awaiting 状态优先于按场景路由（弹窗可能出现在大地图）
    if (this.sanguoSceneStateFlow?.isSiegeInvitationAwaiting?.() === true) {
      return this.sanguoSceneStateFlow.handleSiegeInvitationCommand(command);
    }
    const soulRespawn = this.playerSoulRespawn;
    if (soulRespawn?.awaitingConfirmation === true) {
      const isCancel = command.type === 'cancel'
        || (command.type === 'selectChoice' && command.choiceId === 'cancel');
      if (isCancel) {
        const cancelled = soulRespawn.cancelConfirmation() === true;
        if (cancelled) {
          this.irreversibleChoiceView?.close?.();
          this._showScreenTip('已取消复活，10 秒后可再次确认。', { title: '复活已取消', owner: 'playerSoul', persist: true });
        }
        return cancelled;
      }
      if (command.type !== 'selectChoice' || command.choiceId !== 'revive') return true;
      const view = this.irreversibleChoiceView;
      view?.setBusy?.(true);
      return soulRespawn.confirm().then(result => {
        if (result?.ok) view?.close?.();
        else {
          view?.setBusy?.(false);
          this._showScreenTip('复活结算失败，资源和死亡状态未改变，请再次确认。', { title: '复活失败' });
        }
        return result?.ok === true;
      });
    }

    const deathCountdown = this.playerDeathCountdown;
    if (deathCountdown?.awaitingConfirmation === true) {
      if (command.type !== 'selectChoice' || command.choiceId !== 'revive') return true;
      const view = this.irreversibleChoiceView;
      view?.setBusy?.(true);
      return deathCountdown.confirm().then(result => {
        if (result?.ok) view?.close?.();
        else {
          view?.setBusy?.(false);
          this._showScreenTip('复活结算失败，资源和死亡状态未改变，请再次确认。', { title: '复活失败' });
        }
        return result?.ok === true;
      });
    }
    // D15 武将赎金月度弹窗（类似随机商人）：快照带 heroRansomOffer 标记；
    // 支付赎金走 prisoner.heroRansom 事务命令，暂不处理只清本月报价（下月再询问）。
    const ransomOffer = this.irreversibleChoiceView?.snapshot?.heroRansomOffer || null;
    if (ransomOffer) {
      const isCancel = command.type === 'cancel'
        || (command.type === 'selectChoice' && command.choiceId === 'later');
      if (isCancel) {
        this.prisonerSystem?.clearHeroRansomOffer?.(ransomOffer.heroId);
        this.irreversibleChoiceView?.close?.();
        return true;
      }
      if (command.type !== 'selectChoice' || command.choiceId !== 'ransom') return true;
      const view = this.irreversibleChoiceView;
      view?.setBusy?.(true);
      return Promise.resolve(this.executePrisonerAction?.('prisoner.heroRansom', {
        heroId: ransomOffer.heroId
      })).then(result => {
        if (result?.ok === true) {
          this.prisonerSystem?.clearHeroRansomOffer?.(ransomOffer.heroId);
          view?.close?.();
        } else {
          view?.setBusy?.(false);
          const messages = {
            heroInTransit: '武将正在押送途中，抵达城市监狱后才能支付赎金。',
            insufficientCopper: '铜钱不足，无法支付赎金。可攻回关押城市营救，或筹钱后再来。',
            ransomFundsUnavailable: '对方势力资金不足，暂时无法完成赎金交易。',
            heroNotPrisoner: '该武将已不在押，无需继续支付赎金。',
            payerFactionRequired: '无法确认赎金支付方势力，暂时不能赎回。'
          };
          this._showScreenTip?.(messages[result?.code]
            || '赎回未完成：铜钱不足或武将状态已变化，可稍后在俘虏页重试。',
          { title: '武将赎金' });
        }
        return result?.ok === true;
      });
    }
    if (this.currentSceneId === 'S06') return this.s06SceneCoordinator._handleS06DefenseChoiceCommand(command);
    if (this.currentSceneId === 'S08') return this.s07s08Coordinator._handleS08RetreatChoiceCommand(command);
    if (this.currentSceneId === 'S14') return this.s11s14SceneCoordinator._handleS14FinalDoctrineCommand(command);
    return this.s03s08Coordinator._handleS04RouteChoiceCommand(command);
  }
};

/** Routes historical scene commands without giving the Scene ownership of their rules. */
export class SanguoSceneCommandCoordinator extends SceneFlowCoordinator {
  constructor(scene) {
    super(scene, commandMethods, { name: 'SanguoSceneCommandCoordinator' });
  }
}
