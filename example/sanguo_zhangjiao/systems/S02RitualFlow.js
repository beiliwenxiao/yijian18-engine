/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-12
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * S02RitualFlow - 荒村符水/铜钱剑交互流程（v3 任务链 ⑤⑥）
 *
 * 交互契约（trg_s02_ritual_serve → scenario.command s02.ritual.step）：
 * - 首碗（锅边六步教学）与首串铜钱剑是任务：完成后任务链播放连续对话；
 * - 之后的施粥/发剑转为采集式：单次按 E → 1 秒执行（通用采集进度条
 *   scene.gatheringProgressPresenter，owner 's02ritual'）→ 完成，不再播对话；
 * - 配对募兵（bank 模型）：信众目标 = min(采集碗数, 采集串数, 80)——
 *   首碗/首串是教学不计入；每次动作后按 min 边差额补募（发一次粥+发一次剑
 *   增加一名黄巾信众），上限 80 人，+初始随军 20 = 100；
 * - 资源消耗：每碗扣 resource.food×1（commands 事务侧），每串扣
 *   currency.copper×7（一把铜钱剑=七枚铜钱）；补给在任务链 ritualIntroDone
 *   步骤 story.s02.supply.granted 一次性发放（粮草 1000 + 饷钱 1000）；
 * - 新募信众入编张角信众队（army.s02.column）：补 SquadMemberComponent +
 *   ArmyCommandSystem.registerUnit（幂等；读档后由周期扫描补齐），
 *   军团徽章数字随募兵实时变动；
 * - 首碗 + 首串都完成后开启县尉巡查 300 秒倒计时（屏幕常驻提示，剩余秒数
 *   每 5 秒落 fact 供读档恢复）；倒计时归零或信众满 100 时提交
 *   story.s02.accusation.ready，县尉入场问罪（入场/对话由触发器与任务数据接管）；
 * - 施粥/发剑在两张桌子后移动发放（用户 2026-11-27 裁定）：粥桌（满粥盆+空碗）
 *   与铜钱桌（铜钱剑堆+半开宝箱）分列粥锅南侧；交互锚点跟随两张桌子的放置点
 *   实际坐标（视觉工作流可挪桌，绑定与领域判定同圆心同半径），缺省回退常量位；
 * - 锅边有掌勺信众、铜钱桌旁有绑剑信众（场景放置数据，本流程不感知）。
 *
 * 状态只保存在本实例（一锅一次：递完碗 stage 归零），事实写入全部走
 * canonical state.transaction，读档后从 storyState 恢复计数与倒计时。
 */
import { SquadMemberComponent } from '../../../src/ecs/components/SquadMemberComponent.js';

const STAGE_TIPS = [
  '接符纸：从信众手里接过一叠黄纸符箓。',
  '撕一角：撕下符纸一角——整张烧不起，一角就够。',
  '点着：把符角凑到灶火边，看它卷起来烧着。',
  '投锅：把烧着的符角投进锅里，搅匀。',
  '盛粥：舀起一碗，碗沿热气腾腾。',
  '递碗：双手递给排在最前面的乡亲。'
];

/** 两张发放桌（粥桌/铜钱桌）锚点：跟随放置点实际坐标，缺省回退常量位（桌后移动发放区）。 */
const PORRIDGE_TABLE_PLACEMENT = 'S02-porridge-table';
const PORRIDGE_TABLE_FALLBACK = { x: 619, y: 553 };
const PORRIDGE_TABLE_RADIUS = 76;
const COIN_TABLE_PLACEMENT = 'S02-coin-table';
const COIN_TABLE_FALLBACK = { x: 779, y: 553 };
const COIN_TABLE_RADIUS = 76;
const FIRST_BOWL_STAGES = 6;
const ACTION_CHANNEL_SECONDS = 1;
const RECRUIT_CAP = 80;
const INSPECTION_SECONDS = 300;
const INSPECTION_TIP_OWNER = 's02Inspection';
/** 采集进度条 owner（复用通用 GatheringProgressPresenter，与采集系统 owner 隔离）。 */
const PROGRESS_OWNER = 's02ritual';
const RECRUIT_GROUP = 'S02-believer-recruits';
const RECRUIT_PLACEMENT_ID = 'S02-believer-recruit';
/** 新募信众入编的军队（张角信众队，与初始随军 20 人同编制；徽章投影同源引用）。 */
export const S02_COLUMN_ARMY_ID = 'army.s02.column';
const RECRUIT_ARMY_ID = S02_COLUMN_ARMY_ID;

export class S02RitualFlow {
  constructor(scene) {
    if (!scene) throw new TypeError('S02RitualFlow requires scene');
    this.scene = scene;
    this.stage = 0;
    this.bowls = 0;
    this.coins = 0;
    this.sequence = 0;
    this.accusationFired = false;
    this._busy = false;
    /** 采集式进行中的一步（{kind:'serve'|'coin', remaining}）；null=空闲。 */
    this._pending = null;
    /** 新募信众镜像（读档后从事实恢复）。 */
    this._believers = 0;
    // 巡查倒计时：读档时已开计时且问罪未触发 → 从事实恢复剩余秒数继续
    const story = this._story();
    this._believers = Math.max(0, Number(story.s02Believers) || 0);
    const resumable = story.s02InspectionStarted === true
      && story.s02AccusationReady !== true && story.s02Accused !== true;
    this._inspection = {
      active: resumable,
      remaining: resumable ? Math.max(0, Number(story.s02InspectionRemaining) || INSPECTION_SECONDS) : 0,
      _persistAcc: 0
    };
    this._tipSecond = -1;
    // 入编补扫节流（读档后信众实体晚于本流程就绪：每秒扫一次未入编的新募实体）
    this._enlistSweepAcc = 0;
  }

  _story() {
    return this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
  }

  _offset() {
    return this.scene._worldLoadResult?.worldIndex?.getOffset?.(this.scene.currentSceneId) || { x: 0, y: 0 };
  }

  _playerNear(target, radius) {
    const position = this.scene.playerEntity?.getComponent?.('transform')?.position;
    if (!position) return false;
    const offset = this._offset();
    const dx = (Number(position.x) || 0) - (target.x + (offset.x || 0));
    const dy = (Number(position.y) || 0) - (target.y + (offset.y || 0));
    return dx * dx + dy * dy <= radius * radius;
  }

  /** 发放桌锚点跟随放置点实际坐标（与交互绑定同源），缺省回退常量位。
   *  放置运行时（chunk 投影）里的坐标是世界系，减去场景偏移归一到局部系再比较。 */
  _tableAnchor(placementId, fallback) {
    const placement = (this.scene.context?.services?.placements?.placements || [])
      .find(entry => entry?.id === placementId);
    const x = Number(placement?.x);
    const y = Number(placement?.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const offset = this._offset();
      return { x: x - (offset.x || 0), y: y - (offset.y || 0) };
    }
    return fallback;
  }

  _submit(definitionId, payload = {}) {
    const gateway = this.scene.sceneRuntime?.commandGateway;
    const actorRef = this.scene.playerEntity?.id;
    if (!gateway || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    return gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:${definitionId}:s02ritual:${++this.sequence}`,
      payload: { definitionId, ...payload }
    });
  }

  _tip(text, title = '符水') {
    this.scene._showScreenTip?.(text, { title });
  }

  /** 交互入口：首碗六步教学，其余采集式（1 秒）；首串即时，其余采集式。
   *  发放区 = 粥桌/铜钱桌后的移动发放带（桌锚点半径 76，玩家在桌后走动连按即可）。 */
  step() {
    const story = this._story();
    if (story.s02Accused === true) return { ok: false, code: 'ritualClosed' };
    // 执行中连按静默吞掉（不报触发失败）
    if (this._busy || this._pending) return { ok: true, code: 'channel' };
    if (this._playerNear(this._tableAnchor(PORRIDGE_TABLE_PLACEMENT, PORRIDGE_TABLE_FALLBACK), PORRIDGE_TABLE_RADIUS)) {
      return this._advanceBowl();
    }
    if (this._playerNear(this._tableAnchor(COIN_TABLE_PLACEMENT, COIN_TABLE_FALLBACK), COIN_TABLE_RADIUS)) {
      if (this.servedCount() < 1) {
        this._tip('先在粥桌盛一碗递出去，再来铜钱桌发剑。', '铜钱剑');
        return { ok: false, code: 'coinsRequireServedBowl' };
      }
      return this._giveCoin();
    }
    return { ok: false, code: 'notNearRitualSite' };
  }

  servedCount() {
    return Math.max(Number(this._story().s02PorridgeServed) || 0, this.bowls);
  }

  coinCount() {
    return Math.max(Number(this._story().s02CoinsGiven) || 0, this.coins);
  }

  believersCount() {
    return Math.max(Number(this._story().s02Believers) || 0, this._believers || 0);
  }

  /** 每帧 tick（S02ArmyRescueFlow.update）：采集步推进（含进度条）+ 巡查倒计时 + 入编补扫。 */
  update(deltaTime) {
    const dt = Number(deltaTime) || 0;
    const pending = this._pending;
    if (pending) {
      pending.remaining -= dt;
      this._progress(1 - Math.max(0, pending.remaining) / ACTION_CHANNEL_SECONDS);
      if (pending.remaining <= 0) {
        this._pending = null;
        this._progressDone();
        this._completePending(pending.kind);
      }
    }
    this._updateInspection(dt);
    this._enlistSweepAcc += dt;
    if (this._enlistSweepAcc >= 1) {
      this._enlistSweepAcc = 0;
      this._sweepUnenlistedRecruits();
    }
  }

  // ─── 通用采集进度条（scene.gatheringProgressPresenter，owner 's02ritual'）─────

  _presenter() {
    return this.scene.gatheringProgressPresenter || null;
  }

  _startProgress() {
    this._presenter()?.handleEvent?.('started', { progress: 0 }, this.scene.playerEntity, PROGRESS_OWNER);
  }

  _progress(value) {
    this._presenter()?.handleEvent?.('progress', {
      progress: Math.max(0, Math.min(1, Number(value) || 0))
    }, this.scene.playerEntity, PROGRESS_OWNER);
  }

  _progressDone() {
    this._presenter()?.handleEvent?.('completed', {}, this.scene.playerEntity, PROGRESS_OWNER);
  }

  _updateInspection(dt) {
    const inspection = this._inspection;
    if (!inspection.active) return;
    inspection.remaining -= dt;
    const second = Math.max(0, Math.ceil(inspection.remaining));
    if (second !== this._tipSecond) {
      this._tipSecond = second;
      const total = 20 + Math.min(RECRUIT_CAP, this.believersCount());
      this.scene._showScreenTip?.(
        `县尉巡查将至：剩 ${second} 秒 · 信众 ${total}/100（施粥/发剑可召集）`,
        { title: '县尉巡查', owner: INSPECTION_TIP_OWNER, persist: true }
      );
    }
    inspection._persistAcc += dt;
    if (inspection._persistAcc >= 5) {
      inspection._persistAcc = 0;
      Promise.resolve(this._submit('story.s02.inspection.remaining', { remaining: second })).catch(() => {});
    }
    if (inspection.remaining <= 0) this._fireAccusation('time');
  }

  _advanceBowl() {
    if (this.servedCount() === 0) {
      // 首碗：六步教学（接符纸→撕一角→点着→投锅→盛粥→递碗），不新募信众
      if (this.stage < FIRST_BOWL_STAGES - 1) {
        this.stage += 1;
        this._tip(`（${this.stage}/${FIRST_BOWL_STAGES}）${STAGE_TIPS[this.stage - 1]}`);
        return { ok: true, stage: this.stage };
      }
      this.stage = 0;
      this.bowls = 1;
      this._busy = true;
      const request = this._submit('story.s02.porridge.served', { villagerId: 'S02-relief-child' });
      Promise.resolve(request)
        .then(() => this._afterRitualAction({ recruit: false }))
        .finally(() => { this._busy = false; });
      this._tip('第一碗符水递给了排在最前的孩子：他先低头把碗沿那角焦纸捞出来，搁在碗边，才捧起来喝。');
      return { ok: true, served: 1, villagerId: 'S02-relief-child' };
    }
    // 采集式施粥：1 秒执行（通用进度条），完成后按配对规则补募信众
    this._pending = { kind: 'serve', remaining: ACTION_CHANNEL_SECONDS };
    this._startProgress();
    this._tip('盛粥中…');
    return { ok: true, code: 'channel', kind: 'serve' };
  }

  _giveCoin() {
    if (this.coinCount() === 0) {
      // 首串：任务教学（后续对话链在任务侧），不新募信众
      this.coins = 1;
      this._busy = true;
      const request = this._submit('story.s02.coins.given', { index: 1 });
      Promise.resolve(request)
        .then(() => this._afterRitualAction({ recruit: false }))
        .finally(() => { this._busy = false; });
      this._tip('第一串铜钱剑递出。七枚铜钱缠作剑形，送的是平安。', '铜钱剑');
      return { ok: true, coins: 1 };
    }
    // 采集式发剑：1 秒执行（通用进度条），完成后按配对规则补募信众
    this._pending = { kind: 'coin', remaining: ACTION_CHANNEL_SECONDS };
    this._startProgress();
    this._tip('缠铜钱剑中…', '铜钱剑');
    return { ok: true, code: 'channel', kind: 'coin' };
  }

  /** 采集步落地：提交计数事实（事务侧扣粮草/饷钱）→ 配对补募 → 巡查/问罪推进。 */
  _completePending(kind) {
    this._busy = true;
    if (kind === 'serve') {
      const served = this.servedCount() + 1;
      if (served > 81) { this._busy = false; return; }
      this.bowls = served;
      const villagerId = `S02-relief-villager-${((served - 2) % 5) + 1}`;
      const request = this._submit('story.s02.porridge.served', { villagerId });
      Promise.resolve(request)
        .then(() => {
          this._tip(`第 ${this.bowls} 碗符水递出。`);
          return this._afterRitualAction({ recruit: true });
        })
        .finally(() => { this._busy = false; });
      return;
    }
    const given = this.coinCount() + 1;
    if (given > 81) { this._busy = false; return; }
    this.coins = given;
    const request = this._submit('story.s02.coins.given', { index: this.coins });
    Promise.resolve(request)
      .then(() => {
        this._tip(`第 ${this.coins} 串铜钱剑送出。`, '铜钱剑');
        return this._afterRitualAction({ recruit: true });
      })
      .finally(() => { this._busy = false; });
  }

  /**
   * 施粥/发剑后公共推进：巡查开启判定 +（采集步）配对补募 + 问罪判定。
   *
   * 配对募兵（bank 模型）：信众目标 = min(采集碗数, 采集串数, 80)——
   * 首碗/首串为教学不计入（served/coins 各减 1）；每次动作后只补 min 边差额
   * （发一次粥 + 发一次剑增加一名信众），差额通常为 1（单边推进）或 0。
   */
  _afterRitualAction({ recruit }) {
    this._maybeStartInspection();
    if (recruit === true) this._syncBelievers();
    this._checkAccusation();
  }

  /** 配对补募：目标与当前信众取差额，批量提交 believers 事务并 spawn 新兵入编。 */
  _syncBelievers() {
    const collectedBowls = Math.max(0, this.servedCount() - 1);
    const collectedCoins = Math.max(0, this.coinCount() - 1);
    const target = Math.min(collectedBowls, collectedCoins, RECRUIT_CAP);
    const current = this.believersCount();
    if (target <= current) return;
    const delta = target - current;
    this._believers = target;
    Promise.resolve(this._submit('story.s02.believers', { count: delta }))
      .then(() => {
        const spawn = this.scene.context?.services?.placements?.spawn?.({ group: RECRUIT_GROUP });
        return Promise.resolve(spawn);
      })
      .then(result => {
        if (result?.ok !== true) return;
        const entities = Array.isArray(result?.entities) ? result.entities : [];
        for (const entity of entities) this._enlistBeliever(entity);
      })
      .catch(() => {});
  }

  // ─── 新募信众入编张角信众队（军团徽章数字随募兵变动）─────────────────────

  /** 入编：补 SquadMemberComponent（army.s02.column）+ ArmyCommandSystem.registerUnit（幂等）。
   *  入编即驻守（hold + post=出生点）：信众站桩不跟随玩家，桌后发放区不被挤占；
   *  遇敌自动接战（hold 警戒圈），剧情战斗开战时由战斗流程接管姿态。 */
  _enlistBeliever(entity) {
    if (!entity || entity.isDead === true || entity.isDying === true) return;
    if (entity.getComponent && !entity.getComponent('squadMember')) {
      entity.addComponent?.(new SquadMemberComponent({
        armyId: RECRUIT_ARMY_ID,
        squadId: 'zhong',
        formationIndex: Math.max(0, this.believersCount())
      }));
    }
    const member = entity.getComponent?.('squadMember');
    const system = this.scene.armyCommandFlow?.system;
    system?.registerUnit?.(entity, member
      ? { armyId: member.armyId, squadId: member.squadId, formationIndex: member.formationIndex }
      : { armyId: RECRUIT_ARMY_ID });
    const command = entity.getComponent?.('commandState');
    if (command) {
      const transform = entity.getComponent?.('transform');
      command.stance = 'hold';
      if (transform?.position) command.post = { x: transform.position.x, y: transform.position.y };
      command.goal = null;
    }
  }

  /** 周期补扫（每秒）：读档后信众实体晚于本流程就绪，按放置点 id 前缀找未入编实体补齐。 */
  _sweepUnenlistedRecruits() {
    const store = this.scene.entityStore;
    if (!store?.all) return;
    for (const entity of store.all) {
      const placementId = entity?.placementId;
      if (typeof placementId !== 'string' || !placementId.startsWith(RECRUIT_PLACEMENT_ID)) continue;
      if (entity.getComponent?.('squadMember')) continue;
      this._enlistBeliever(entity);
    }
  }

  /** 首碗 + 首串都完成后开启 300 秒巡查倒计时（幂等）。 */
  _maybeStartInspection() {
    if (this._inspection.active || this.accusationFired) return;
    if (this.servedCount() < 1 || this.coinCount() < 1) return;
    this._inspection = { active: true, remaining: INSPECTION_SECONDS, _persistAcc: 0 };
    this._tipSecond = -1;
    Promise.resolve(this._submit('story.s02.inspection.started')).catch(() => {});
    Promise.resolve(this._submit('story.s02.inspection.remaining', { remaining: INSPECTION_SECONDS })).catch(() => {});
  }

  _checkAccusation() {
    if (this.accusationFired) return;
    if (this.believersCount() < RECRUIT_CAP) return;
    this._fireAccusation('full');
  }

  /** 问罪触发（信众满 100 或倒计时归零）：关倒计时、提交事实；县尉入场交给触发器数据。 */
  _fireAccusation(reason) {
    if (this.accusationFired) return;
    this.accusationFired = true;
    this._inspection.active = false;
    this.scene._hideScreenTip?.(INSPECTION_TIP_OWNER);
    Promise.resolve(this._submit('story.s02.accusation.ready')).catch(() => {});
    return { ok: true, reason };
  }
}

export default S02RitualFlow;
