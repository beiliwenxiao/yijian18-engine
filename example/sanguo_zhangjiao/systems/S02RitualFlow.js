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
 * - 首碗改为单次交互（2026-11-29 用户裁定：发放步骤直接以旁白交代，不再六步教学）；
 *   首串铜钱剑是任务：完成后任务链播放连续对话；
 * - 之后的施粥/发剑转为采集式：单次按 E → 1 秒执行（通用采集进度条
 *   scene.gatheringProgressPresenter，owner 's02ritual'）→ 完成，不再播对话；
 * - 单份发放 + 村民感化（2026-12-01 二次裁定）：点一次发 1 份（1 碗符水 +
 *   1 串铜钱剑），获得黄巾信众 1 人，减少 1 名村民——被感化村民实体写
 *   墓碑退场（读档不复活），新信众在发放区南侧补位生成并入编；
 *   首碗/首串是教学，不感化村民；村民池=场景 relief villagers（30 名），
 *   池空后发放收队；
 * - 配对募兵（bank 模型，自愈）：信众目标 = min(发放碗数, 发剑数, 80) −
 *   教学 2 份——单份发放碗/串同 +1，差额恒 1；上限 80 为硬顶（村民池
 *   才是实际门控）；
 * - 资源消耗：每碗扣 resource.food×1（commands 事务侧），每串扣
 *   currency.copper×7（一把铜钱剑=七枚铜钱），一次发放扣粮草 1 +
 *   饷银 7；补给在任务链 ritualIntroDone 步骤 story.s02.supply.granted
 *   一次性发放（粮草 1000 + 铜钱 100000）；
 * - 新募信众入编张角信众队（army.s02.column）：补 SquadMemberComponent +
 *   ArmyCommandSystem.registerUnit（幂等；读档后由周期扫描补齐），
 *   军团徽章数字随募兵实时变动；
 * - 首碗 + 首串都完成后开启县尉巡查 100 秒倒计时（2026-12-01 二次裁定，
 *   屏幕常驻提示，剩余秒数每 5 秒落 fact 供读档恢复）；倒计时归零或村民池
 *   募完（2026-12-06 裁定：把村民全部招募完成 → 倒计时失效，县尉立即到达）
 *   时提交 story.s02.accusation.ready，县尉入场问罪（入场/对话由触发器与
 *   任务数据接管）；问罪事实「至少一次送达」——提交失败按秒重试直至落账
 *   （2026-12-06 修复：原 fire-and-forget 失败即全链卡死，倒计时消失而县尉不来）；
 * - 首碗递给乞讨孩童、喝完即自动入教（2026-12-06 裁定：第一个转化，改名
 *   黄巾小信众并入将领层——留作将来长大后成为名将；无独立 E 键交互，
 *   军团满员缺位时随后续发放自动补招）；
 * - 发放在长桌后进行（交互锚点跟随放置点实际坐标，视觉工作流可挪桌，
 *   绑定与领域判定同圆心同半径），缺省回退常量位；
 * - 锅边有掌勺信众、长桌右端有绑剑信众（场景放置数据，本流程不感知）。
 *
 * 状态只保存在本实例（一锅一次：递完碗 stage 归零），事实写入全部走
 * canonical state.transaction，读档后从 storyState 恢复计数与倒计时。
 */
import { SquadMemberComponent } from '../../../src/ecs/components/SquadMemberComponent.js';
import { playUnitGesture } from '../../../src/rendering/UnitGesture.js';
import { EquipmentComponent } from '../../../src/ecs/components/EquipmentComponent.js';
import { restoreHeroEquipment } from '../../../src/systems/HeroCharacterFactory.js';
import { celebrateRecruitedFollowers } from './SanguoUnitCelebration.js';

/** 首碗旁白（2026-11-29 裁定：发放步骤不再逐步教学，单次交互以旁白交代全程）。 */
const FIRST_BOWL_NARRATION = '张角从信众手里接过黄纸符箓，撕下一角凑到灶火点着，投进锅里搅匀——舀起一碗热气腾腾的符水，双手递给排在最前的孩子。孩子先低头把碗沿那角焦纸捞出来，搁在碗边，才捧起来喝。';
/** 三将齐聚后再施粥一次：全村村民感召为虔诚的村民旁白与欢呼词。 */
const VILLAGER_PIOUS_FACT_ID = 'story.s02.villagers.pious';
const VILLAGER_PIOUS_NARRATION = '随着符水和铜钱剑的发放，村民们都成为了虔诚的村民。';
const VILLAGER_CHEER_LINES = Object.freeze([
  '感谢主公！', '感谢天师！', '得救了！', '得救了', '苍天有眼啊！', '多谢天师救命！', '跟定天师了！', '终于有活路了！'
]);
const VILLAGER_CHEER_SECONDS = 2.8;

/** 发放长桌（粥+剑同桌）锚点：跟随放置点实际坐标，缺省回退常量位（桌后移动发放区）。 */
const RELIEF_TABLE_PLACEMENT = 'S02-porridge-table';
const RELIEF_TABLE_FALLBACK = { x: 655, y: 530 };
// 发放区半径：与交互绑定 radius（S02-binding-ritual-site）一致——覆盖锅/棚/桌视觉区
// （2026-12-05 用户裁定「按 E 没反应」：玩家站锅旁视觉施粥区但超出旧 76 半径，
//  绑定横幅不显示、step 判 notNearRitualSite，表现为按 E 无反应）。
const RELIEF_TABLE_RADIUS = 120;
const ACTION_CHANNEL_SECONDS = 1;
/** 可感化村民放置点前缀（村民池=场景 relief villagers，被感化者写墓碑退场）。 */
const VILLAGER_PLACEMENT_PREFIX = 'S02-relief-villager-';
/** 新资源键：虔诚的村民（人口兵源池，存于营地仓 stock，不占粮仓容积）。 */
const DEVOUT_RESOURCE_KEY = 'devout_villager';
/** 招兵 6 秒进度条 owner（与小庇护所共用同一 GatheringProgressPresenter 屏幕绿条）。 */
const MUSTER_PROGRESS_OWNER = 's02-banner-muster';
const MUSTER_CHANNEL_SECONDS = 6;
const RECRUIT_CAP = 80;
/** 县尉巡查倒计时（2026-12-01 二次裁定：30 → 100 秒）。 */
const INSPECTION_SECONDS = 100;
const INSPECTION_TIP_OWNER = 's02Inspection';
/** 采集进度条 owner（复用通用 GatheringProgressPresenter，与采集系统 owner 隔离）。 */
const PROGRESS_OWNER = 's02ritual';
const RECRUIT_GROUP = 'S02-believer-recruits';
const RECRUIT_PLACEMENT_ID = 'S02-believer-recruit';

/**
 * 知名武将来投（2026-12-05 用户裁定：早期黄巾信众中的知名武将，招募几个；转化时直接
 * 转化为武将并提供对白）。施粥感化计数达到阈值时各来投一名：转化即生成武将实体
 * （enemy 定义，stats 强于信众）入编军团 + 入将领层 + 播单节点对白。
 * 事实入档（读档由 placement spawnWhen 投影恢复实体，对白只在转化时刻播一次）。
 * **2026-12-06 裁定：周仓移出 S02（放到后续章节），阈值前移为 10/20**。
 */
export const S02_HERO_RECRUITS = [
  {
    id: 'liaohua',
    name: '廖化',
    title: '黄巾健将',
    threshold: 4,
    factId: 'story.s02.hero.liaohua.joined',
    factKey: 's02HeroLiaohuaJoined',
    group: 'S02-hero-recruit-liaohua',
    dialogueId: 'dialogue.s02.hero.liaohua'
  },
  {
    id: 'peiyuanshao',
    name: '裴元绍',
    title: '黄巾头目',
    threshold: 8,
    factId: 'story.s02.hero.peiyuanshao.joined',
    factKey: 's02HeroPeiyuanshaoJoined',
    group: 'S02-hero-recruit-peiyuanshao',
    dialogueId: 'dialogue.s02.hero.peiyuanshao'
  }
];

/** 武将实体 placementId 前缀（将领层扫描 / 读档补扫共用）。 */
export const S02_HERO_PLACEMENT_PREFIX = 'S02-hero-recruit-';

/** 乞讨孩童（2026-12-05 用户裁定：也要可以转化为黄巾众——交互一次入编；
 *  2026-12-06 用户裁定：首碗即入教（第一个转化），入将领层——留作将来长大后成为名将；
 *  2026-12-12 用户裁定：乞讨孩童与黄巾小信众是两个不同 NPC——入教即换人，黄巾小信众
 *  在孩童原位生成（独立放置点 + 独立事实门控），不再原地改名）。 */
export const S02_BEGGAR_PLACEMENT_ID = 'S02-relief-child';
const BEGGAR_PLACEMENT_ID = S02_BEGGAR_PLACEMENT_ID;
const BEGGAR_FACT_ID = 'story.s02.beggar.joined';
/** 黄巾小信众（入教后的新 NPC）：同位替换乞讨孩童；旧档（改名链）由事实缺失自然跳过。 */
export const S02_YELLOW_CHILD_PLACEMENT_ID = 'S02-relief-yellow-child';
const YELLOW_CHILD_PLACEMENT_ID = S02_YELLOW_CHILD_PLACEMENT_ID;
const YELLOW_CHILD_FACT_ID = 'story.s02.yellow.child.spawned';
/** 孩童将领头衔（将领层投影用，2026-12-06 用户裁定；将来名将映射后续里程碑定）。 */
export const S02_BEGGAR_GENERAL_TITLE = '黄巾小将';

export class S02RitualFlow {
  constructor(scene) {
    if (!scene) throw new TypeError('S02RitualFlow requires scene');
    this.scene = scene;
    this.bowls = 0;
    this.coins = 0;
    this.sequence = 0;
    this._busy = false;
    /** 全村村民转虔诚的村民进行中（防重复触发）与欢呼收尾补喊计时列表（欢呼后原地站立不消失，待大旗招聘再退场）。 */
    this._piousConverting = false;
    this._piousCheerTimers = [];
    /** 旧档迁移进行中标志（每秒补扫驱动，防重入）。 */
    this._migratingChild = false;
    /** 采集式进行中的一步（{kind:'relief', remaining}）；null=空闲。 */
    this._pending = null;
    /** 新募信众镜像（读档后从事实恢复）。 */
    this._believers = 0;
    // 巡查倒计时：读档时已开计时且问罪未触发 → 从事实恢复剩余秒数继续
    const story = this._story();
    this._believers = Math.max(0, Number(story.s02Believers) || 0);
    // 问罪状态从事实恢复（2026-12-06 修复：提交改「至少一次送达」，读档后不重放）
    this.accusationFired = story.s02AccusationReady === true;
    /** 问罪事实已落账（storyState.s02AccusationReady === true 的本地镜像）。 */
    this._accusationCommitted = story.s02AccusationReady === true;
    /** 问罪事实重试节流计时器（秒）。 */
    this._accusationRetryAcc = 0;
    this._accusationAttempts = 0;
    // 巡查倒计时恢复：已开计时且问罪未触发 → 从事实恢复剩余秒数继续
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
    // 知名武将来投标记（读档从事实恢复；fact 提交成功才置位，防对话/实体重复）
    this._heroJoined = {};
    for (const hero of S02_HERO_RECRUITS) {
      this._heroJoined[hero.factKey] = story[hero.factKey] === true;
    }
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

  /** 交互入口：首碗单次交互（旁白交代全程），首串即时，其余单份采集式（1 秒）。
   *  发放区 = 发放长桌后的移动发放带（桌锚点半径 76，玩家在桌后走动连按即可）。 */
  step() {
    const story = this._story();
    if (story.s02Accused === true) return { ok: false, code: 'ritualClosed' };
    // 执行中连按静默吞掉（不报触发失败）
    if (this._busy || this._pending) return { ok: true, code: 'channel' };
    if (this._playerNear(this._tableAnchor(RELIEF_TABLE_PLACEMENT, RELIEF_TABLE_FALLBACK), RELIEF_TABLE_RADIUS)) {
      if (this.servedCount() < 1) return this._advanceBowl();
      if (this.coinCount() < 1) return this._giveCoin();
      return this._startReliefServe();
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
    this._updatePiousCheerTimers(dt);
    this._updateMusterChannel(dt);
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
    this._updateAccusationRetry(dt);
    this._enlistSweepAcc += dt;
    if (this._enlistSweepAcc >= 1) {
      this._enlistSweepAcc = 0;
      this._sweepUnenlistedRecruits();
    }
  }

  // ─── 张角施粥发放动作（玩家旁观） + 通用进度条（owner 's02ritual'）─────

  /** 施粥发放执行者：张角本人（不由玩家或旁边的主角代递）；张角不可用时回退当前操控者。 */
  _serveActor() {
    const scene = this.scene;
    const zhangjiao = scene.s02ArmyRescueCoordinator?._zhangjiaoEntity
      || scene.entityStore?.getById?.('zhangjiao-possessed') || null;
    if (zhangjiao && zhangjiao.isDead !== true && zhangjiao.isDying !== true) return zhangjiao;
    return scene.playerEntity || null;
  }

  /** 找首碗目标孩童实体（放置 id / 派生实例 / 实体 id 兼容）。 */
  _findBeggarChild() {
    return (this.scene.entityStore?.all || []).find(entity => {
      const pid = String(entity?.placementId || '');
      return entity?.id === S02_BEGGAR_PLACEMENT_ID || pid === S02_BEGGAR_PLACEMENT_ID
        || pid.startsWith(`${S02_BEGGAR_PLACEMENT_ID}-`);
    }) || null;
  }

  /**
   * 张角原地施粥递送动作：在当前位置停步、面向领取者、播 gather 递物动作（不瞬移位置，
   * 避免按 E 时张角被瞬移到村民旁又被军团驻点拉回而「跳一下位置」）；
   * 进度条挂张角；若玩家是旁边的主角（非张角），玩家原地停步 idle 旁观。
   */
  _performZhangjiaoServe(targetEntity = null) {
    const scene = this.scene;
    const actor = this._serveActor();
    if (!actor) return;
    this._activeServeActor = actor;
    const target = targetEntity || this._findBeggarChild();
    const targetPos = target?.getComponent?.('transform')?.position || null;
    const anchorLocal = this._tableAnchor(RELIEF_TABLE_PLACEMENT, RELIEF_TABLE_FALLBACK);
    const offset = this._offset();
    const tx = Number(targetPos?.x ?? (anchorLocal.x + (offset.x || 0))) || 0;
    const ty = Number(targetPos?.y ?? (anchorLocal.y + (offset.y || 0))) || 0;

    const transform = actor.getComponent?.('transform');
    const curX = transform?.position?.x ?? tx - 44;
    const curY = transform?.position?.y ?? ty - 8;
    const movement = actor.getComponent?.('movement');
    if (movement?.velocity) { movement.velocity.x = 0; movement.velocity.y = 0; }
    const sprite = actor.getComponent?.('sprite');
    if (sprite) {
      sprite.isWalking = false;
      sprite.isStopping = false;
      sprite.setDirectionFromVelocity?.(tx - curX, ty - curY);
      const skeleton = actor.getComponent?.('skeleton');
      const skelAsset = skeleton?.skeletonAsset || null;
      if (skelAsset?.clips?.has?.('gather')) {
        sprite.playAnimation?.('gather', true);
        skeleton.playClip('gather', true);
      } else if (sprite.animations?.has?.('gather')) {
        sprite.playAnimation('gather', true);
      }
    }

    const player = scene.playerEntity;
    if (player && player !== actor && player.isDead !== true) {
      const pMove = player.getComponent?.('movement');
      if (pMove?.velocity) { pMove.velocity.x = 0; pMove.velocity.y = 0; }
      const pSprite = player.getComponent?.('sprite');
      if (pSprite) {
        pSprite.isWalking = false;
        pSprite.isStopping = false;
        pSprite.playAnimation?.('idle', true);
      }
    }
  }

  _presenter() {
    return this.scene.gatheringProgressPresenter || null;
  }

  _progressActor() {
    return this._activeServeActor || this._serveActor() || this.scene.playerEntity;
  }

  _startProgress() {
    this._presenter()?.handleEvent?.('started', { progress: 0 }, this._progressActor(), PROGRESS_OWNER);
  }

  _progress(value) {
    this._presenter()?.handleEvent?.('progress', {
      progress: Math.max(0, Math.min(1, Number(value) || 0))
    }, this._progressActor(), PROGRESS_OWNER);
  }

  _progressDone() {
    this._presenter()?.handleEvent?.('completed', {}, this._progressActor(), PROGRESS_OWNER);
    this._activeServeActor = null;
  }

  _updateInspection(dt) {
    if (this._story()?.s02RecruitDone !== true) {
      this._inspection.active = false;
      return;
    }
    const inspection = this._inspection;
    if (!inspection.active) return;
    inspection.remaining -= dt;
    const second = Math.max(0, Math.ceil(inspection.remaining));
    if (second !== this._tipSecond) {
      this._tipSecond = second;
      const total = 20 + Math.min(RECRUIT_CAP, this.believersCount());
      this.scene._showScreenTip?.(
        `县尉巡查将至：剩 ${second} 秒 · 信众 ${total} 人（发放可感化村民）`,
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
      // 首碗：由张角本人递给孩童（玩家只在旁边看），单次交互旁白交代全程
      this.bowls = 1;
      this._busy = true;
      this._performZhangjiaoServe(this._findBeggarChild());
      const request = this._submit('story.s02.porridge.served', { villagerId: 'S02-relief-child' });
      Promise.resolve(request)
        .then(() => {
          // 乞讨孩童第一个转化（2026-12-06 用户裁定：首碗递给的就是他，喝完即入教——
          // 先于全部村民与武将来投）；军团满员时不转化，随后续发放自动补招
          return Promise.resolve(this._joinBeggarChild()).catch(() => {});
        })
        .then(() => this._afterRitualAction({ recruit: false }))
        .finally(() => { this._busy = false; this._activeServeActor = null; });
      this._tip(FIRST_BOWL_NARRATION, '旁白');
      return { ok: true, served: 1, villagerId: 'S02-relief-child' };
    }
    return this._startReliefServe();
  }

  _giveCoin() {
    if (this.coinCount() === 0) {
      // 首串：由张角递给孩童（玩家旁观）
      this.coins = 1;
      this._busy = true;
      this._performZhangjiaoServe(this._findBeggarChild());
      const request = this._submit('story.s02.coins.given', { index: 1 });
      Promise.resolve(request)
        .then(() => {
          this._grantDevoutByChance('firstCoin');
          return this._afterRitualAction({ recruit: false });
        })
        .finally(() => { this._busy = false; this._activeServeActor = null; });
      this._tip('第一串铜钱剑递出。七枚铜钱缠作剑形，送的是平安。', '铜钱剑');
      return { ok: true, coins: 1 };
    }
    return this._startReliefServe();
  }

  /** 单份发放采集步（2026-12-01 二次裁定：点一次发 1 份=1 碗符水+1 串铜钱剑，
   *  感化 1 名村民）：1 秒执行（通用进度条挂张角）；村民池空则发放收队。 */
  _startReliefServe() {
    // 新口径：施粥发钱周济不再直接产教众士兵，而是按概率产出「虔诚的村民」兵源资源入池。
    // 村民不再每次被消耗退场，可反复周济感召兵源；到主将大旗处统一招兵成军。
    const target = this._pickConvertibleVillager();
    if (target) this._performZhangjiaoServe(target);
    this._pending = { kind: 'relief', remaining: ACTION_CHANNEL_SECONDS };
    this._startProgress();
    this._tip('发放救济中…', '发放');
    return { ok: true, code: 'channel', kind: 'relief' };
  }

  /** 取下一位可感化村民：活体 relief villager 中离玩家最近者（队伍前排先领）。 */
  _pickConvertibleVillager() {
    // 全村虔诚转换完成后，村民已计入虔诚的村民池，不再作为个体感化对象重复消耗
    if (this._story().s02VillagerPiousConverted === true) return null;
    const store = this.scene.entityStore;
    if (!store?.all) return null;
    const position = this.scene.playerEntity?.getComponent?.('transform')?.position;
    let best = null;
    let bestDist = Infinity;
    for (const entity of store.all) {
      const placementId = entity?.placementId;
      if (typeof placementId !== 'string' || !placementId.startsWith(VILLAGER_PLACEMENT_PREFIX)) continue;
      if (entity.isDead === true || entity.isDying === true || entity._piousConverting === true) continue;
      const transform = entity.getComponent?.('transform');
      const x = Number(transform?.position?.x);
      const y = Number(transform?.position?.y);
      const dist = position && Number.isFinite(x) && Number.isFinite(y)
        ? (x - position.x) * (x - position.x) + (y - position.y) * (y - position.y)
        : Infinity;
      if (dist < bestDist) { bestDist = dist; best = entity; }
    }
    return best;
  }

  /** 村民感化退场：写墓碑（读档不复活）；失败仅告警（信众照常补位，观感多余一人）。 */
  _convertVillager(entity) {
    const placementId = entity?.placementId;
    if (!placementId) return;
    try {
      const result = this.scene.context?.services?.placements
        ?.tombstonePlacement?.(placementId, { reason: 's02VillagerConverted' });
      if (result?.ok !== true) console.warn(`[S02RitualFlow] 村民墓碑失败：${placementId}`, result);
    } catch (error) {
      console.warn(`[S02RitualFlow] 村民墓碑异常：${placementId}`, error);
    }
  }

  /** 采集步落地：提交计数事实（事务侧扣粮草/饷钱）→ 感化村民退场 →
   *  配对补募 → 巡查/问罪推进。 */
  _completePending(kind) {
    this._busy = true;
    if (kind !== 'relief') { this._busy = false; return; }
    const villager = this._pickConvertibleVillager();
    if (villager) this._performZhangjiaoServe(villager);
    this.bowls = this.servedCount() + 1;
    this.coins = this.coinCount() + 1;
    const request = Promise.resolve(this._submit('story.s02.porridge.served', { villagerId: villager?.placementId || 's02-relief-serve' }))
      .then(() => Promise.resolve(this._submit('story.s02.coins.given', { index: this.coins })));
    Promise.resolve(request)
      .then(() => {
        // 第 3 位将领（裴元绍）到齐后再发放一次：触发全村虔诚转换旁白 + 虔诚村民入账 + 村民欢呼转换，
        // 本次不再弹普通周济提示盖掉旁白，随后再接主将大旗任务
        if (this._tryTriggerVillagersPiousConversion()) return;
        this._tip('一碗符水、一串铜钱剑递出，周济村民。', '发放');
        this._grantDevoutByChance('serve');
        return this._afterRitualAction({ recruit: true });
      })
      .finally(() => { this._busy = false; this._activeServeActor = null; });
  }

  /**
   * 发放后公共推进：巡查开启判定 +（采集步）配对补募 + 问罪判定。
   *
   * 配对募兵（bank 模型）：信众目标 = min(发放碗数, 发剑数, 80)——
   * 首碗/首串为教学不计入（served/coins 各减 1）；单份发放碗/串同 +1，
   * 每次动作后按 min 边差额补募（差额 = 1，被感化村民已先行墓碑退场）。
   */
  _afterRitualAction({ recruit }) {
    // 周济不再产教众（不调 _syncBelievers）；只在第 4 / 第 8 碗节点招来廖化 / 裴元绍
    if (recruit === true) {
      this._checkHeroRecruits();
      Promise.resolve(this._joinBeggarChild()).catch(() => {});
    }
    // 兜底：若首招事实已提交而县尉问罪事实因故未落账，补交县尉入场（不重复触发）
    const story = this._story();
    if (story.s02RecruitDone === true && story.s02AccusationReady !== true) {
      this._fireAccusation('postRecruitRetry');
    }
  }

  // ─── 知名武将来投（施粥感化阈值触发；转化=武将实体入编+对白+入将领层）──────

  /** 施粥碗数达到阈值 → 该武将来投：第 1 碗小孩入教，第 4 碗廖化、第 8 碗裴元绍（共两名，间隔 3 碗）。 */
  _checkHeroRecruits() {
    for (const hero of S02_HERO_RECRUITS) {
      if (this._heroJoined[hero.factKey] === true) continue;
      if (this.servedCount() < hero.threshold) continue;
      this._heroJoined[hero.factKey] = true;
      Promise.resolve(this._submit(hero.factId))
        .then(() => this.scene.context?.services?.placements?.spawn?.({ group: hero.group }))
        .then(result => {
          if (result?.ok !== true) return;
          for (const entity of (Array.isArray(result?.entities) ? result.entities : [])) {
            this._enlistBeliever(entity);
          }
          this._celebrateRecruits(result?.entities);
          this._tip(`${hero.name}（${hero.title}）率众来投，入列黄巾信众。`, '武将来投');
          if (this._allHeroesJoined() && this._story().s02VillagerPiousConverted !== true) {
            // 第 3 位将领到齐不立即立旗：等再施粥一次完成全村虔诚转换后，再接主将大旗任务与教程
            this.scene._showScreenTip?.(
              '小孩、廖化、裴元绍三位将领已到齐！再发放一次符水，把村民们感召为虔诚的村民。',
              { title: '施粥感召' }
            );
          }
          this.scene.dialogueSystem?.startDialogue?.(hero.dialogueId, { sceneId: 'S02' });
        })
        .catch(() => {});
    }
  }

  _allHeroesJoined() {
    const story = this._story();
    return S02_HERO_RECRUITS.every(hero =>
      this._heroJoined[hero.factKey] === true || story[hero.factKey] === true);
  }

  /** 三将齐聚后再发放一次时触发全村虔诚转换；返回 true 表示本次已由转换分支接管（不再弹普通周济提示）。 */
  _tryTriggerVillagersPiousConversion() {
    if (this._piousDone || this._piousConverting) return true;
    if (this._story().s02VillagerPiousConverted === true) return false;
    if (!this._allHeroesJoined()) return false;
    this._piousConverting = true;
    const villagers = (this.scene.entityStore?.all || []).filter(entity => (
      typeof entity?.placementId === 'string'
      && entity.placementId.startsWith(VILLAGER_PLACEMENT_PREFIX)
      && entity.isDead !== true && entity.isDying !== true
      && entity._piousConverting !== true
    ));
    for (const villager of villagers) villager._piousConverting = true;
    const finish = () => this._applyVillagersPiousConversion(villagers);
    Promise.resolve(this._submit(VILLAGER_PIOUS_FACT_ID)).then(finish, finish);
    return true;
  }

  _applyVillagersPiousConversion(villagers) {
    if (this._piousDone) return;
    this._piousDone = true;
    this._piousConverting = false;
    if (villagers.length > 0) this._addDevoutStock(villagers.length);
    for (let index = 0; index < villagers.length; index += 1) {
      const villager = villagers[index];
      if (!villager || villager.isDead === true) continue;
      playUnitGesture(villager, 'fist', Math.round(VILLAGER_CHEER_SECONDS * 1000));
      this._shoutVillager(villager, index);
      this._piousCheerTimers.push({ entity: villager, remaining: VILLAGER_CHEER_SECONDS, secondShout: false });
    }
    // 先立主将大旗（触发主将大旗任务目标与大旗教程），再播旁白让旁白优先展示、教程提示随后接力
    this.scene.mainBannerSystem?.ensureArmyBanner?.(this._legionId());
    this.scene._showScreenTip?.(VILLAGER_PIOUS_NARRATION, { title: '旁白', priority: 5 });
  }

  _shoutVillager(entity, seedOffset = 0) {
    const manager = this.scene.floatingTextManager || this.scene.context?.presentation?.floatingTextManager;
    const position = entity?.getComponent?.('transform')?.position;
    if (!manager?.add || !position) return;
    const height = Number(entity.getComponent?.('sprite')?.height) || 40;
    const line = VILLAGER_CHEER_LINES[Math.floor(Math.random() * VILLAGER_CHEER_LINES.length)];
    manager.add({
      x: position.x + ((seedOffset % 3) - 1) * 8,
      y: position.y - height - 12 - (seedOffset % 2) * 10,
      text: line,
      color: '#ffe680',
      fontSize: 14,
      duration: 2.4,
      velocity: { x: 0, y: -20 },
      fadeStart: 1.6
    });
  }

  /** 欢呼收尾：欢呼结束后村民原地保留站立（不墓碑不消失），等主将大旗招聘时再统一退场。 */
  _updatePiousCheerTimers(dt) {
    const list = this._piousCheerTimers;
    if (!list.length) return;
    const elapsed = Math.max(0, Number(dt) || 0);
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const entry = list[index];
      entry.remaining -= elapsed;
      const entity = entry.entity;
      if (!entry.secondShout && entry.remaining <= 1.5) {
        entry.secondShout = true;
        if (entity && entity.isDead !== true) {
          playUnitGesture(entity, 'fist', 1500);
          this._shoutVillager(entity, index + 1);
        }
      }
      if (entry.remaining > 0) continue;
      list.splice(index, 1);
      if (!entity) continue;
      entity._piousConverting = false;
      entity._piousConverted = true;
      // 确保欢呼结束落回站立待机、停步驻原地
      const movement = entity.getComponent?.('movement');
      if (movement?.velocity) { movement.velocity.x = 0; movement.velocity.y = 0; }
      movement?.clearPath?.();
      const sprite = entity.getComponent?.('sprite');
      if (sprite) {
        sprite.isWalking = false;
        sprite.isStopping = false;
        sprite.playAnimation?.('idle', true);
      }
    }
  }

  /** 大旗招兵后自动关闭大旗教程与其屏幕提示（含教程完成回调弹出的 endText 与排队提示）。 */
  closeBannerHints() {
    const scene = this.scene;
    const ts = scene.tutorialSystem || scene.context?.systems?.tutorial || null;
    if (ts?.pendingTutorials && Array.isArray(ts.pendingTutorials)) {
      for (let index = ts.pendingTutorials.length - 1; index >= 0; index -= 1) {
        const item = ts.pendingTutorials[index];
        if ((item?.tutorialId || item?.id) === 's02.mainBanner.guide') ts.pendingTutorials.splice(index, 1);
      }
    }
    if (ts?.completeTutorial) ts.completeTutorial('s02.mainBanner.guide');
    if (ts?.getCurrentTutorial?.()?.id === 's02.mainBanner.guide' && ts?.hideTutorial) ts.hideTutorial();
    scene._hintPresenter?.clearScreenHints?.(req => req?.owner === 'tutorial' || req?.owner == null);
    scene._hideScreenTip?.('tutorial');
    scene._hideScreenTip?.();
    return { ok: true };
  }

  // ─── 乞讨孩童招入教中（2026-12-06 裁定：施粥发剑的特殊情况——首碗递给的就是他，
  //  喝完即入教；无独立 E 键交互。满员缺位时随后续发放自动补招）─────────────────

  /**
   * 孩童入教=换人（2026-12-12 用户裁定）：乞讨孩童与黄巾小信众是两个不同 NPC——
   * 首碗递出即入教：孩童永久离场（tombstone 防流式复活），黄巾小信众在孩童原位
   * 生成并入编（hold 驻守）。新 NPC 由独立事实 s02YellowChildSpawned 门控：
   * 旧档（fact 缺失）不生成新放置点，原改名实体保留，双链共存互不干扰。
   * 军团满员不转化（fact 不提交，后续发放自动重试）；首碗链上任务对话
   * （serveLine/coinGift）同帧接续，故 auto 路径不播独立对白——首碗旁白即入教叙事。
   */
  _joinBeggarChild() {
    if (this._story()?.s02BeggarJoined === true) return { ok: true, idempotent: true };
    const child = (this.scene.entityStore?.all || []).find(entity =>
      entity?.placementId === BEGGAR_PLACEMENT_ID
      && entity.isDead !== true && entity.isDying !== true);
    if (!child) return { ok: false, code: 'childMissing' };
    if (!this._legionHasRoom()) return { ok: false, code: 'notReady' };
    const placements = this.scene.context?.services?.placements || null;
    return Promise.resolve(this._submit(BEGGAR_FACT_ID))
      .then(() => this._submit(YELLOW_CHILD_FACT_ID))
      .then(() => Promise.resolve(placements?.despawn?.({ id: BEGGAR_PLACEMENT_ID })))
      .then(() => Promise.resolve(
        placements?.spawn({ placementId: YELLOW_CHILD_PLACEMENT_ID })))
      .then(result => {
        const spawned = (Array.isArray(result?.entities) ? result.entities : []).find(Boolean) || null;
        if (!spawned) return { ok: false, code: 'yellowChildSpawnFailed' };
        this._enlistBeliever(spawned);
        this._celebrateRecruits(spawned);
        this._tip('孩子喝完符水，把碗捧还给你——张角取下一块黄巾，亲手系在他的额头上。荒村第一个信众入列。', '旁白');
        return { ok: true };
      })
      .catch(() => ({ ok: false, code: 'submitFailed' }));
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
        this._celebrateRecruits(entities);
      })
      .catch(() => {});
  }

  /** 新入列信众的演出：挥拳 + 头顶喊「苍天已死、黄天当立」（仅仍在场的实体）。 */
  _celebrateRecruits(entities) {
    const list = (Array.isArray(entities) ? entities : [entities]).filter(Boolean);
    const store = this.scene.entityStore;
    const present = typeof store?.getById === 'function'
      ? list.filter(entity => store.getById(entity.id) === entity)
      : list;
    if (present.length > 0) celebrateRecruitedFollowers(this.scene, present);
  }

  // ─── 虔诚的村民（兵源账本池）与主将大旗招兵/募兵 ─────────────────────────

  _recruitConfig() {
    return this.scene.gameLoader?.project?.bannerRecruit || {};
  }

  _devoutLedger() {
    return this.scene.foodLedgerSystem || null;
  }

  _devoutCampId() {
    return this.scene.campFoundation?.campId || 'camp.s02.field';
  }

  _ensureDevoutLedgerCamp() {
    const ledger = this._devoutLedger();
    if (!ledger) return null;
    const campId = this._devoutCampId();
    if (!ledger.getCamp?.(campId)) {
      ledger.registerCamp?.({
        campId,
        ownerArmyId: this._legionId(),
        ownerFactionId: 'player'
      });
    }
    return ledger;
  }

  /** 当前营地仓「虔诚的村民」存量（纯读）。 */
  devoutVillagerCount() {
    const campId = this._devoutCampId();
    const camp = this._devoutLedger()?.getCamp?.(campId) || null;
    return Math.max(0, Math.floor(Number(camp?.stock?.[DEVOUT_RESOURCE_KEY]) || 0));
  }

  _addDevoutStock(amount) {
    const value = Math.max(0, Math.floor(Number(amount) || 0));
    if (value <= 0) return { ok: true, added: 0 };
    const ledger = this._ensureDevoutLedgerCamp();
    if (!ledger) return { ok: false, code: 'logisticsUnavailable' };
    return ledger.addCampStock?.({
      campId: this._devoutCampId(),
      entries: { [DEVOUT_RESOURCE_KEY]: value },
      operationId: null
    }) || { ok: false, code: 'logisticsUnavailable' };
  }

  /** 营地政令「施粥发钱周济」公开入口：按概率产出虔诚的村民入营地兵源池。 */
  grantDevoutCharity() {
    return this._grantDevoutByChance('campDecree');
  }

  /** 施粥发钱周济产出虔诚村民：按概率生成（概率读 bannerRecruit.devoutChance，缺省 0.5）。 */
  _grantDevoutByChance(reason = 'serve') {
    const cfg = this._recruitConfig();
    const chance = Math.max(0, Math.min(1, Number(cfg.devoutChance ?? 0.5)));
    if (Math.random() >= chance) {
      this._tip('施粥发钱周济村民，善心播撒乡间（虔诚的村民随周济感召有概率凝聚）。', '周济');
      return { ok: true, gained: 0 };
    }
    const added = this._addDevoutStock(1);
    if (added?.ok === true) {
      this._tip('一碗符水暖人心——一位村民成为虔诚的信徒，虔诚的村民 +1！', '虔诚的村民');
    } else {
      this._tip('施粥发钱周济村民。', '周济');
    }
    return { gained: added?.ok === true ? 1 : 0, reason };
  }

  /** 募兵可征余量（受可统兵总上限与同屏上限双重约束）。 */
  _musterRoom() {
    const squad = this.scene.companionSquadSystem || null;
    const legionId = this._legionId();
    let onScreen = 0;
    for (const entity of this.scene.entityStore?.all || []) {
      if (!entity || entity.isDead === true || entity.isDying === true || entity.isMainBanner === true) continue;
      if (entity.getComponent?.('squadMember')?.armyId === legionId) onScreen += 1;
    }
    const troops = Number(squad?.getTroops?.()) || onScreen;
    const screenCap = Number(squad?.getCapacity?.()) || 0;
    const commandCap = Number(squad?.getCommandCap?.()) || 0;
    if (screenCap > 0 && commandCap > 0) {
      return Math.max(0, Math.min(screenCap - onScreen, commandCap - troops));
    }
    if (commandCap > 0) return Math.max(0, commandCap - troops);
    return Number.MAX_SAFE_INTEGER;
  }

  _isPoolEntryUnlocked(entry) {
    if (!entry) return false;
    const cond = entry.unlockWhen;
    if (!cond || typeof cond !== 'object') return true;
    const story = this._story();
    const key = cond.key || cond.path;
    if (!key) return true;
    if (cond.equals !== undefined) return story[key] === cond.equals;
    if (cond.gte !== undefined) return Number(story[key]) >= Number(cond.gte);
    return story[key] === true;
  }

  /** 可募兵种池（配置表 bannerRecruit.pool，含 price 与 unlockWhen；保底黄巾信众）。 */
  musterPool() {
    const cfg = this._recruitConfig();
    const raw = Array.isArray(cfg.pool) ? cfg.pool : [];
    const list = raw.filter(entry => entry?.enemyId && this._isPoolEntryUnlocked(entry))
      .map(entry => ({
        enemyId: String(entry.enemyId),
        label: String(entry.label || entry.enemyId),
        price: Math.max(1, Math.floor(Number(entry.price) || 1))
      }));
    return list.length > 0
      ? list
      : [{ enemyId: 'enemy.s02_believer', label: '黄巾信众', price: 1 }];
  }

  _resolvePoolEntry(enemyId) {
    const pool = this.musterPool();
    return pool.find(item => item.enemyId === enemyId) || pool[0];
  }

  /** 档位试算（纯读，供轮盘扇区实时文案/置灰与正式招募共用同一口径）。 */
  getMusterPlan(enemyId = null, tier = 10) {
    const entry = this._resolvePoolEntry(enemyId);
    const poolCount = this.devoutVillagerCount();
    const room = this._musterRoom();
    const desired = tier === 'max' ? room : Math.max(0, Math.floor(Number(tier) || 0));
    const maxByPool = Math.floor(poolCount / entry.price);
    const want = Math.max(0, Math.min(desired, room, maxByPool));
    const cost = want * entry.price;
    let reason = '';
    if (want <= 0) {
      if (poolCount <= 0) reason = '虔诚的村民不足（施粥发钱周济可感召）';
      else if (room <= 0) reason = '可统兵余量已满';
      else reason = '暂不可募';
    }
    return {
      enemyId: entry.enemyId, label: entry.label, price: entry.price,
      tier, want, cost, poolCount, room, disabled: want <= 0, reason
    };
  }

  _spawnMusterSoldiers(enemyId, count) {
    const scene = this.scene;
    const store = scene.entityStore;
    const definition = scene.gameLoader?.getRegistry?.('enemies')?.get?.(enemyId) || null;
    if (!definition || typeof scene.entityFactory?.createEnemy !== 'function') return [];
    const bannerPos = scene.mainBannerSystem?.getPlayerBanner?.()?.getComponent?.('transform')?.position || null;
    const playerPos = scene.playerEntity?.getComponent?.('transform')?.position || null;
    const origin = bannerPos || playerPos || { x: 0, y: 0 };
    const seqBase = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    const created = [];
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / Math.max(1, count);
      const ring = 48 + Math.floor(i / 12) * 28;
      const position = { x: origin.x + Math.cos(angle) * ring, y: origin.y + Math.sin(angle) * ring * 0.7 };
      const entity = scene.entityFactory.createEnemy({
        ...JSON.parse(JSON.stringify(definition)),
        id: `s02-muster-${seqBase}-${i + 1}`,
        contentId: definition.id,
        templateId: definition.templateId || definition.id,
        position,
        faction: 'ally'
      });
      if (!entity) continue;
      entity.faction = 'ally';
      entity.placementId = `S02-believer-recruit-${seqBase}-${i + 1}`;
      if (typeof store?.addEnemy === 'function') store.addEnemy(entity);
      else store?.add?.(entity);
      this._enlistBeliever(entity);
      created.push(entity);
    }
    return created;
  }

  /** 正式募兵（首招后循环补员）：消耗营地仓「虔诚的村民」池生成选定兵种并挥拳欢呼。 */
  /** 开始一次 6 秒招兵加载（不预扣材料；进度走完才扣虔诚村民/触发首招事实）。 */
  startMusterChannel({ kind = 'muster', enemyId = null, tier = 10 } = {}) {
    if (this._musterChannel) {
      this._tip('正在招兵中，请稍候。', '招兵');
      return { ok: false, code: 'musterBusy' };
    }
    if (this._pending || this._busy) {
      this._tip('施粥进行中，稍候再招兵。', '招兵');
      return { ok: false, code: 'ritualBusy' };
    }
    const story = this._story();
    if (kind === 'initial') {
      if (story.s02RecruitDone === true) return { ok: true, idempotent: true };
      if (story.s02HeroLiaohuaJoined !== true || story.s02HeroPeiyuanshaoJoined !== true) {
        this._tip('廖化、裴元绍到齐后才能举旗招兵。', '招兵');
        return { ok: false, code: 'heroesPending' };
      }
    } else {
      const plan = this.getMusterPlan(enemyId, tier);
      if (plan.want <= 0) {
        this._tip(plan.reason || '当前无法募兵。', '招兵');
        return { ok: false, code: 'musterUnavailable' };
      }
    }
    const total = Math.max(1, Number(this._recruitConfig().durationSeconds) || MUSTER_CHANNEL_SECONDS);
    const actor = this.scene.playerEntity || null;
    this._musterChannel = {
      kind, enemyId, tier, remaining: total, total, actor,
      sceneId: this.scene.currentSceneId || 'S02'
    };
    this._presenter()?.handleEvent?.('started', { progress: 0 }, actor, MUSTER_PROGRESS_OWNER);
    this._tip(`${kind === 'initial' ? '举旗聚义' : '募兵'}进行中，预计 ${Math.round(total)} 秒完成。`, '招兵');
    return { ok: true, started: true, duration: total };
  }

  _updateMusterChannel(dt) {
    const ch = this._musterChannel;
    if (!ch) return;
    const actor = this.scene.playerEntity;
    const interrupted = (actor && (actor.isDead === true || actor.isDying === true || actor.isDowned === true))
      || this.scene.dialogueSystem?.isDialogueActive?.() === true
      || (this.scene.currentSceneId || 'S02') !== ch.sceneId;
    if (interrupted) {
      this._musterChannel = null;
      this._presenter()?.handleEvent?.('interrupted', { progress: 0 }, ch.actor, MUSTER_PROGRESS_OWNER);
      if ((this.scene.currentSceneId || 'S02') === ch.sceneId) {
        this._tip('招兵被打断，未消耗虔诚的村民。', '招兵');
      }
      return;
    }
    ch.remaining -= Math.max(0, dt);
    const progress = Math.max(0, Math.min(1, 1 - Math.max(0, ch.remaining) / ch.total));
    this._presenter()?.handleEvent?.('progress', { progress }, ch.actor, MUSTER_PROGRESS_OWNER);
    if (ch.remaining > 0) return;
    this._musterChannel = null;
    this._presenter()?.handleEvent?.('completed', { progress: 1 }, ch.actor, MUSTER_PROGRESS_OWNER);
    if (ch.kind === 'initial') {
      if (this._story().s02RecruitDone === true) return;
      const triggers = this.scene.triggerSystem || this.scene.gameLoader?.triggerSystem || null;
      const accepted = triggers?.fireById?.('trg_s02_banner_recruit', 's02.recruit.atBanner', { source: 'musterChannel' }) === true;
      if (!accepted) this._tip('招兵结算未能执行，请再点一次「招兵」。', '招兵');
    } else {
      this.musterWithDevout({ enemyId: ch.enemyId, tier: ch.tier });
    }
  }

  cancelMusterChannel() {
    if (!this._musterChannel) return false;
    this._musterChannel = null;
    this._presenter()?.handleEvent?.('interrupted', { progress: 0 }, this.scene.playerEntity, MUSTER_PROGRESS_OWNER);
    return true;
  }

  musterWithDevout({ enemyId = null, tier = 10 } = {}) {
    const plan = this.getMusterPlan(enemyId, tier);
    if (plan.want <= 0) {
      this._tip(plan.reason || '当前无法募兵。', '募兵');
      return { ok: false, code: 'musterUnavailable', reason: plan.reason };
    }
    const ledger = this._ensureDevoutLedgerCamp();
    if (!ledger) return { ok: false, code: 'logisticsUnavailable' };
    const consumed = ledger.consume({
      campId: this._devoutCampId(),
      armyId: this._legionId(),
      entries: { [DEVOUT_RESOURCE_KEY]: plan.cost },
      operationId: null
    });
    if (consumed?.ok !== true) {
      this._tip('虔诚的村民不足，本次募兵取消。', '募兵');
      return { ok: false, code: consumed?.code || 'consumeFailed' };
    }
    const created = this._spawnMusterSoldiers(plan.enemyId, plan.want);
    if (created.length < plan.want) {
      // 部分/全部未入列（如同屏瞬时占满转后备撤下）→ 未落地的兵源退还营地池
      const refund = (plan.want - created.length) * plan.price;
      this._addDevoutStock(refund);
    }
    if (created.length === 0) {
      this._tip('新兵列队异常，本次未募成，虔诚的村民已退回。', '募兵');
      return { ok: false, code: 'spawnFailed' };
    }
    celebrateRecruitedFollowers(this.scene, created, { mark: false });
    this._tip(`募得 ${created.length} 名${plan.label}，消耗虔诚的村民 ${plan.cost}（余 ${this.devoutVillagerCount()}）。`, '募兵');
    return { ok: true, recruited: created.length, cost: plan.cost, enemyId: plan.enemyId };
  }

  /**
   * 首招（主将大旗招聘）：此前欢呼后原地保留的村民此刻统一退场消失并清理实体；
   * 虔诚的村民兵源池在全村虔诚转换时已入账，此处不再对同批村民重复加池；
   * 若仍有未计入虔诚池的普通村民则折算入账。随后按「补满余量」募兵成军。
   */
  recruitAllFollowers() {
    const store = this.scene.entityStore;
    const placements = this.scene.context?.services?.placements || null;
    const alreadyConvertedToPool = this._story().s02VillagerPiousConverted === true;
    const villagers = (store?.all || []).filter(entity => (
      typeof entity?.placementId === 'string'
      && entity.placementId.startsWith(VILLAGER_PLACEMENT_PREFIX)
      && entity.isDead !== true && entity.isDying !== true
    ));
    let converted = 0;
    for (const villager of villagers) {
      const result = placements?.tombstonePlacement?.(villager.placementId, { reason: 's02BannerRecruitReward' });
      if (result?.ok !== true) store?.remove?.(villager);
      if (alreadyConvertedToPool || villager._piousConverted === true) continue;
      if (result?.ok === true) converted += 1;
    }
    this._piousCheerTimers.length = 0;
    if (converted > 0) {
      this._addDevoutStock(converted);
      this.scene._showScreenTip?.(
        `感召大成——全村 ${converted} 位村民都化作虔诚的村民（虔诚的村民 +${converted}）！立即为全军补满余量！`,
        { title: '招兵奖励' }
      );
    }
    const result = this.musterWithDevout({ enemyId: 'enemy.s02_believer', tier: 'max' });
    return { ok: true, convertedToDevout: converted, muster: result };
  }

  // ─── 新募信众入编军团（armyId = companionRule.armyId；军团徽章数字随募兵变动）──────

  /** 军团 id（companionRule.armyId；一张名册：新募信众与随行士兵同一编制）。 */
  _legionId() {
    return this.scene.playerArmyId || this.scene.companionSquadSystem?.getArmyId?.() || '';
  }

  /** 军团是否还有统兵余量（纯读；装配流缺席视为有余量）。 */
  _legionHasRoom() {
    const admission = this.scene.armyCommandFlow?.getLegionAdmission?.();
    return !admission || admission.ok === true;
  }

  /** 入编：补 SquadMemberComponent（军团 id）+ ArmyCommandSystem.registerUnit（幂等）。
   *  入编即驻守（hold + post=出生点）：信众站桩不跟随玩家，桌后发放区不被挤占；
   *  遇敌自动接战（hold 警戒圈），剧情战斗开战时由战斗流程接管姿态。
   *  入列受军团总兵力把关：可统兵已满时信众不入列（实体移除并提示一次）；同屏已满时
   *  该兵编入军团后备（实体撤下，阵亡后自动补位上场）。 */
  _enlistBeliever(entity) {
    if (!entity || entity.isDead === true || entity.isDying === true) return;
    if (entity.placementId === YELLOW_CHILD_PLACEMENT_ID) {
      entity.isGeneral = true;
      entity.alwaysShowOwnOverhead = true;
    }
    // 入编即由军团姿态机接管（hold+post 驻守）：禁用敌对 AI——信众是 enemy kind
    // 生成（defensive AI 活跃），AI 徘徊/索敌移动与 hold 拉回双驱动会让信众在
    // 驻点附近不停游走（2026-12-01 用户裁定：防守=原地驻守），与 soldier 生成
    // 路径「不注册敌对 AI」语义对齐。
    this.scene.aiSystem?.deactivateAI?.(entity, 'defensive');
    const legionId = this._legionId();
    if (entity.getComponent && !entity.getComponent('squadMember')) {
      const admitted = this.scene.armyCommandFlow?.admitSoldier?.({
        armyId: legionId,
        placementId: entity.placementId
      }) ?? { ok: true };
      // 可统兵已满不入列；同屏已满时该兵已编入后备（含读档重入时的已入账出兵位）——实体都撤下
      if (admitted.ok !== true || admitted.reserved === true) {
        this.scene.entityStore?.remove?.(entity);
        return;
      }
      entity.addComponent?.(new SquadMemberComponent({
        armyId: admitted.armyId || legionId,
        formationIndex: Math.max(0, this.believersCount())
      }));
    }
    // 将领补齐（M3-1，2026-12-07）：孩童/来投武将入将领层即补「装备栏 + 8 格随身背包」；
    // 普通信众士兵不补。幂等：已有组件只扩容不重建；含读档个人背包回填（M3-2）。
    this._ensureGeneralLoadout(entity);
    const member = entity.getComponent?.('squadMember');
    const system = this.scene.armyCommandFlow?.system;
    system?.registerUnit?.(entity, member
      ? { armyId: member.armyId, formationIndex: member.formationIndex, unitClass: member.unitClass }
      : { armyId: legionId });
    const command = entity.getComponent?.('commandState');
    if (command) {
      const transform = entity.getComponent?.('transform');
      command.stance = 'hold';
      if (transform?.position) command.post = { x: transform.position.x, y: transform.position.y };
      command.goal = null;
    }
  }

  /** 该放置点实体是否将领层（孩童/黄巾小信众/来投武将）。普通信众士兵返回 false。 */
  _isGeneralPlacement(placementId) {
    return placementId === BEGGAR_PLACEMENT_ID
      || placementId === YELLOW_CHILD_PLACEMENT_ID
      || (typeof placementId === 'string' && placementId.startsWith(S02_HERO_PLACEMENT_PREFIX));
  }

  /**
   * 将领补齐装备栏（M3-1/M3-2 → 2026-12-12 用户裁定「全队共用一个背包，角色只有装备栏」）：
   * - 幂等入口：装备组件缺失时补上；将领不再有随身背包。
   * - 读档回填：存档 generals 段的装备按 entityId 回填；旧档将领随身包里的物品与账本
   *   并入队伍背包（物品保留，可能因此进入超额状态）。旧档无段跳过。
   * - 张角/主角不走本入口（张角在 _ensureZhangjiaoEntity 回填）。
   */
  _ensureGeneralLoadout(entity) {
    if (!entity?.getComponent || !this._isGeneralPlacement(entity.placementId)) return;
    const scene = this.scene;
    if (!entity.getComponent('equipment')) {
      entity.addComponent(new EquipmentComponent({ equipment: {} }));
    }
    // 将领不再有随身背包（2026-12-12 用户裁定）：旧流程创建的随身背包并入队伍背包后移除
    this.scene.teamBagFlow?.absorbLegacyInventory?.(entity);
    if (entity._generalLoadoutRestored === true) return;
    const savedGenerals = Array.isArray(scene._savedGeneralsState) ? scene._savedGeneralsState : null;
    const savedSelf = savedGenerals?.find(entry => entry?.entityId === entity.id) || null;
    const heroId = entity.heroId || entity.recruitedHeroId || null;
    const heroLoadout = heroId && typeof scene.prisonerSystem?.getHeroLoadout === 'function'
      ? scene.prisonerSystem.getHeroLoadout(heroId)
      : null;
    const resolveDef = id => scene.gameLoader?.definitionRepository?.get('items', id)
      || scene.gameLoader?.definitionRepository?.get('equipment', id);
    // 旧档将领随身包里的物品与账本并入队伍背包（物品保留，可能因此进入超额状态）
    const legacyItems = Array.isArray(savedSelf?.inventory) ? savedSelf.inventory : [];
    if (legacyItems.length > 0 || savedSelf?.ledger) {
      this.scene.teamBagFlow?.mergeLegacyState?.({
        items: legacyItems,
        ledger: savedSelf.ledger,
        resolveDefinition: resolveDef
      });
    }
    // 非 S02 场景招降武将的长期快照优先；旧档 generals 段仅作 S02 来源。
    const savedEquipment = heroLoadout?.equipment || savedSelf?.equipment || null;
    if (savedEquipment && typeof savedEquipment === 'object'
      && Object.keys(savedEquipment).length > 0) {
      const restored = restoreHeroEquipment(entity, savedEquipment, {
        equipmentSystem: scene.equipmentSystem || null,
        resolveItemDefinition: resolveDef
      });
      if (restored?.ok !== true) {
        console.warn(`[S02RitualFlow] 将领装备恢复失败 ${entity.id}: ${restored?.code || 'unknown'}`);
      }
    }
    const combat = entity.getComponent?.('combat') || null;
    if (Array.isArray(heroLoadout?.skillLoadout) && combat) {
      combat.skillLoadout = [...heroLoadout.skillLoadout];
    }
    entity._generalLoadoutRestored = true;
  }

  /** 周期补扫（每秒）：读档后信众/武将/已转化孩童/黄巾小信众实体晚于本流程就绪，
   *  按放置点 id 前缀（孩童按事实门控）找未入编实体补齐 squadMember。 */
  _sweepUnenlistedRecruits() {
    const store = this.scene.entityStore;
    if (!store?.all) return;
    const story = this._story();
    // 旧档迁移（2026-12-12 用户裁定；幂等）：改名链旧档升级为独立黄巾小信众 NPC
    if (story?.s02BeggarJoined === true && story?.s02YellowChildSpawned !== true) {
      Promise.resolve(this._migrateLegacyYellowChild()).catch(() => {});
    }
    const beggarEnlisted = story?.s02BeggarJoined === true;
    const yellowSpawned = story?.s02YellowChildSpawned === true;
    for (const entity of store.all) {
      const placementId = entity?.placementId;
      const isRecruit = typeof placementId === 'string'
        && (placementId.startsWith(RECRUIT_PLACEMENT_ID)
          || placementId.startsWith(S02_HERO_PLACEMENT_PREFIX)
          || (beggarEnlisted && placementId === BEGGAR_PLACEMENT_ID)
          || (yellowSpawned && placementId === YELLOW_CHILD_PLACEMENT_ID));
      if (!isRecruit) continue;
      if (entity.getComponent?.('squadMember')) continue;
      this._enlistBeliever(entity);
    }
  }

  /**
   * 旧档迁移（2026-12-12 用户裁定；幂等）：改名链旧档（s02BeggarJoined=true 且
   * s02YellowChildSpawned 缺失）把原「乞讨孩童改名实体」升级为独立黄巾小信众 NPC。
   * 顺序：提交生成事实 → 新 NPC 在旧实体当前位置生成 → 装备/随身背包/账本/HP 过户
   * → 入编（军团归属沿用旧条目）→ 若旧实体正被操控则切控到新实体 → 旧实体注销军团 +
   * tombstone 离场。幂等：生成事实 + 墓碑双门控，每秒补扫驱动全程一次。
   * 旧实体不在场（未进 S02 / 已被清理）：补事实 + 远程墓碑孩童放置点——防止下次进
   * S02 时孩童与新 NPC 双生成；新 NPC 由事实门控自然重生。
   */
  _migrateLegacyYellowChild() {
    const story = this._story();
    if (story?.s02BeggarJoined !== true || story?.s02YellowChildSpawned === true) {
      return Promise.resolve({ ok: true, idempotent: true });
    }
    if (this._migratingChild === true) return Promise.resolve({ ok: true, busy: true });
    const placements = this.scene.context?.services?.placements || null;
    const legacy = (this.scene.entityStore?.all || []).find(entity =>
      entity?.placementId === BEGGAR_PLACEMENT_ID) || null;
    if (!legacy || !placements) {
      // 实体不在场：只补事实 + 远程墓碑，等下次进 S02 由放置点重生链接管
      return Promise.resolve(this._submit(YELLOW_CHILD_FACT_ID))
        .then(() => Promise.resolve(placements?.despawn?.({ id: BEGGAR_PLACEMENT_ID })))
        .then(() => ({ ok: true, legacyAbsent: true }))
        .catch(() => ({ ok: false, code: 'migrateSubmitFailed' }));
    }
    this._migratingChild = true;
    const alive = legacy.isDead !== true && legacy.isDying !== true;
    const inventory = legacy.getComponent?.('inventory');
    const equipment = legacy.getComponent?.('equipment');
    const stats = legacy.getComponent?.('stats');
    const legacyMember = legacy.getComponent?.('squadMember');
    const position = legacy.getComponent?.('transform')?.position || null;
    const resolveDef = id => this.scene.gameLoader?.definitionRepository?.get('items', id)
      || this.scene.gameLoader?.definitionRepository?.get('equipment', id);
    // 真实旧档的将领背包/装备在存档 generals 段（按旧 entityId 存）——新实体按新 id
    // 查不到，迁移必须显式过户（M3-2 同语义：存档事实优先）
    const savedGenerals = Array.isArray(this.scene._savedGeneralsState) ? this.scene._savedGeneralsState : null;
    const savedSelf = savedGenerals?.find(entry => entry?.entityId === BEGGAR_PLACEMENT_ID) || null;
    const scene = this.scene;
    return Promise.resolve(this._submit(YELLOW_CHILD_FACT_ID))
      .then(() => Promise.resolve(placements.spawn({ placementId: YELLOW_CHILD_PLACEMENT_ID })))
      .then(result => {
        const spawned = (Array.isArray(result?.entities) ? result.entities : []).find(Boolean) || null;
        if (!spawned) return { ok: false, code: 'yellowChildSpawnFailed' };
        if (position) {
          const next = spawned.getComponent?.('transform')?.position;
          if (next) { next.x = position.x; next.y = position.y; }
        }
        // 先入编（补装备栏+随身背包组件），再过户——组件在 enlist 时才创建
        this._enlistBeliever(spawned);
        const nextInventory = spawned.getComponent?.('inventory');
        const nextEquipment = spawned.getComponent?.('equipment');
        if (alive) {
          // 本会话已入编旧实体的实时数据优先（比存档快照更新）
          if (nextInventory && inventory) {
            const liveItems = inventory.exportItems?.() || [];
            if (liveItems.length > 0) {
              nextInventory.setDefinitionResolver?.(resolveDef);
              nextInventory.loadItems(liveItems);
            }
            if (typeof inventory.exportLedger === 'function' && typeof nextInventory.loadLedger === 'function') {
              const liveLedger = inventory.exportLedger();
              if (liveLedger && Object.keys(liveLedger).length > 0) nextInventory.loadLedger(liveLedger);
            }
          }
          if (nextEquipment && equipment) {
            const liveEquipment = equipment.exportEquipment?.() || {};
            if (Object.keys(liveEquipment).length > 0) {
              nextEquipment.setDefinitionResolver?.(resolveDef);
              nextEquipment.loadEquipment(liveEquipment);
            }
          }
          const nextStats = spawned.getComponent?.('stats');
          if (nextStats && stats) {
            nextStats.hp = Math.max(1, Math.min(nextStats.maxHp || 1, Number(stats.hp) || nextStats.maxHp || 1));
          }
        }
        // 存档 generals 段过户（实时数据缺位时的权威来源；live 已覆盖的物品不覆盖）
        if (savedSelf) {
          if (nextInventory) {
            nextInventory.setDefinitionResolver?.(resolveDef);
            if (Array.isArray(savedSelf.inventory) && savedSelf.inventory.length > 0
              && (nextInventory.exportItems?.() || []).length === 0) {
              nextInventory.loadItems(savedSelf.inventory);
            }
            if (savedSelf.ledger && typeof nextInventory.loadLedger === 'function'
              && Object.keys(nextInventory.exportLedger?.() || {}).length === 0) {
              nextInventory.loadLedger(savedSelf.ledger);
            }
          }
          if (nextEquipment && savedSelf.equipment && typeof nextEquipment.loadEquipment === 'function'
            && Object.keys(savedSelf.equipment).length > 0
            && Object.keys(nextEquipment.exportEquipment?.() || {}).length === 0) {
            nextEquipment.setDefinitionResolver?.(resolveDef);
            nextEquipment.loadEquipment(savedSelf.equipment);
          }
        }
        if (nextEquipment && scene.equipmentSystem?.normalizeEquippedLifeTools) {
          scene.equipmentSystem.normalizeEquippedLifeTools(spawned, { inventory: nextInventory });
        }
        const legacyMemberAlive = alive ? legacyMember : null;
        if (legacyMemberAlive) {
          const member = spawned.getComponent?.('squadMember');
          if (member && legacyMemberAlive.armyId) member.armyId = legacyMemberAlive.armyId;
        }
        // 旧实体正被操控：先切控到新实体（总绑定原语），再注销+离场旧实体
        if (alive && scene.playerEntity === legacy) {
          scene.s02ArmyRescueCoordinator?.switchGeneral?.(spawned);
        }
        scene.armyCommandFlow?.system?.unregisterUnit?.(legacy);
        return Promise.resolve(placements.despawn?.({ id: BEGGAR_PLACEMENT_ID }))
          .then(() => ({ ok: true }));
      })
      .catch(() => ({ ok: false, code: 'migrateFailed' }))
      .finally(() => { this._migratingChild = false; });
  }

  /** 首碗 + 首串都完成后开启 100 秒巡查倒计时（幂等；2026-12-01 二次裁定 30 → 100）。 */
  _maybeStartInspection() {
    if (this._inspection.active || this.accusationFired) return;
    if (this.servedCount() < 1 || this.coinCount() < 1) return;
    this._inspection = { active: true, remaining: INSPECTION_SECONDS, _persistAcc: 0 };
    this._tipSecond = -1;
    Promise.resolve(this._submit('story.s02.inspection.started')).catch(() => {});
    Promise.resolve(this._submit('story.s02.inspection.remaining', { remaining: INSPECTION_SECONDS })).catch(() => {});
  }

  /**
   * 问罪判定：信众满硬顶（RECRUIT_CAP）**或村民池募完**（2026-12-06 用户裁定：
   * 把村民全部招募完成 → 倒计时失效、县尉立即到达）。村民池募完 = 可感化村民
   * 放置点存在但场上已无活体——被感化（墓碑退场）或战斗减员都算「再无可募」。
   */
  _checkAccusation() {
    if (this.accusationFired) return;
    if (this.believersCount() < RECRUIT_CAP && !this._villagerPoolExhausted()) return;
    this._fireAccusation('full');
  }

  /** 村民池募完判定：场景存在可感化村民放置点（total>0，排除未生成场景误判）
   *  且场上无活体村民，且至少募到过 1 名信众（排除村民被战斗清场的极端开局）。 */
  _villagerPoolExhausted() {
    if (this.believersCount() < 1) return false;
    const store = this.scene.entityStore;
    const allPlacements = this.scene.context?.services?.placements?.placements || [];
    let total = 0;
    for (const placement of allPlacements) {
      const id = placement?.id;
      if (typeof id !== 'string' || !id.startsWith(VILLAGER_PLACEMENT_PREFIX)) continue;
      total += 1;
      if (!store?.all) continue;
      const entity = store.all.find(item => item?.placementId === id);
      if (entity && entity.isDead !== true && entity.isDying !== true) return false;
    }
    return total > 0;
  }

  /** 问罪触发（信众满 / 村民池募完 / 倒计时归零）：关倒计时、提交事实；县尉入场交给触发器数据。
   *  2026-12-06 修复：此前提交是 fire-and-forget——被拒/异常被 catch 吞掉且置位在前，
   *  一次失败 = 倒计时消失但事实永不落账，县尉/军队/任务全链卡死。改为「至少一次送达」：
   *  提交结果校验 + 失败按秒重试（update 驱动），直至 storyState.s02AccusationReady 落账。 */
  _fireAccusation(reason) {
    if (this.accusationFired) return;
    this.accusationFired = true;
    this._inspection.active = false;
    this.scene._hideScreenTip?.(INSPECTION_TIP_OWNER);
    this._submitAccusation();
    return { ok: true, reason };
  }

  /** 问罪事实提交（幂等尝试）：成功落账置位；被拒/异常仅告警，重试交给 update。 */
  _submitAccusation() {
    if (this._accusationCommitted) return;
    this._accusationAttempts += 1;
    Promise.resolve(this._submit('story.s02.accusation.ready'))
      .then(result => {
        if (result?.ok === true) {
          this._accusationCommitted = true;
          return;
        }
        console.warn(`[S02RitualFlow] 问罪事实提交被拒（第 ${this._accusationAttempts} 次）：`, result?.code || result);
      })
      .catch(error => {
        console.warn(`[S02RitualFlow] 问罪事实提交异常（第 ${this._accusationAttempts} 次）：`, error);
      });
  }

  /** 问罪事实重试（每帧；1 秒节流）：以 storyState 事实为唯一落账依据——
   *  提交结果丢失（网关直连被内容层拦截等）时下一秒自动补交，读档后同样自愈。 */
  _updateAccusationRetry(deltaTime) {
    if (this._accusationCommitted || this.accusationFired !== true) return;
    if (this._story()?.s02AccusationReady === true) {
      this._accusationCommitted = true;
      return;
    }
    this._accusationRetryAcc += Number(deltaTime) || 0;
    if (this._accusationRetryAcc < 1) return;
    this._accusationRetryAcc = 0;
    this._submitAccusation();
  }
}

export default S02RitualFlow;
