/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { S02_HERO_RECRUITS, S02_HERO_PLACEMENT_PREFIX, S02_BEGGAR_PLACEMENT_ID, S02_YELLOW_CHILD_PLACEMENT_ID, S02_BEGGAR_GENERAL_TITLE } from './S02RitualFlow.js';
import { SquadMemberComponent } from '../../../src/systems/ArmyCommandSystem.js';
import { resolveActionClip } from '../../../src/animation/AnimationActionResolver.js';

const STRAW_BED_PLACEMENT = 'S02-straw-bed';
const ZHANGJIAO_STORY = Object.freeze({
  shared: Object.freeze([
    '大贤良师张角。荒村一难，是你把他从官军手里救了出来。',
    '他教你起事、招兵、扎营，把统兵的本事一并交到了你手上。此后从颍川打到宛城、西华，一直到广宗城下。'
  ]),
  deceased: Object.freeze([
    '他在广宗城外的大营里病逝，没能亲眼看到自己许给众人的黄天。',
    '广宗救援、下曲阳救援和最后的决战，此后都要由你替他走完：救不救得出他的两位弟弟张梁、张宝，能带走多少人马和辎重，都由你决定。',
    '这面旗最终是山里的火种、一闪而过的流星，还是史书里无名的尘埃，也由你决定。'
  ])
});

/**
 * S02GeneralRosterFlow - 将领名册与附体操控子模块（B3-13 从 S02ArmyRescueFlow 抽出）。
 *
 * 覆盖：在册/曾拥有将领名册读取、招募将领实体补生成、操控主将附体/解除附体/将领切换。
 * 附体状态（_possession 等）仍归 S02ArmyRescueCoordinator 宿主：本类通过 `host` 引用读写原字段，
 * 原类保留同名薄委托以兼容测试（s02ArmyPossession.test.js）与外部调用。
 */
export class S02GeneralRosterFlow {
  /** @param {S02ArmyRescueCoordinator} host 原协调器宿主 */
  constructor(host) {
    this.host = host;
  }

  /**
   * 将领层（2026-12-03 用户裁定：玩家列为将领一员）：
   * - 张角：抉择前=唯一将领（S02 开场附身主线，玩家不可选）；加入线=保留（可继续附身）；
   *   不加入线=玩家自立门户，张角不再是玩家方将领（不能直接操作）。
   * - 玩家：本人始终作为将领入列（不受黄巾抉择分支限制）。
   * 选中态取背包唯一事实源；选中玩家 = 背包左区显示主角装备/属性。
   */
  _generals() {
    const host = this.host;
    const story = host._story();
    const protagonist = host.scene.heroControl?.getProtagonist?.()
      || host._possession?.protagonist || host.scene.context?.player?.entity || null;
    const zhangjiao = host._possession?.zhangjiao || host._zhangjiaoEntity || null;
    const selected = host.scene.backpackPanel?.selectedCompanionEntity ?? null;
    const generals = [];
    if (zhangjiao && zhangjiao.isDead !== true && story.zhangJiaoDied !== true
      && story.s02AllegianceIndependent !== true
      && story.s02FactionBetrayed !== true
      && (!host.scene.entityStore || host.scene.entityStore.getById?.(zhangjiao.id))) {
      generals.push({ entity: zhangjiao, name: '张角', title: '大贤良师', selected: selected === zhangjiao });
    }
    // 乞讨孩童（2026-12-06 用户裁定：第一个转化、入将领层——首碗即入教改名黄巾小信众，
    // 留作将来长大后成为某个名将；已入编（squadMember）且存活才列为将领）
    if (host.scene.currentSceneId === 'S02') {
      const child = (host.scene.entityStore?.all || []).find(item =>
        (item?.placementId === S02_BEGGAR_PLACEMENT_ID
          || item?.placementId === S02_YELLOW_CHILD_PLACEMENT_ID)
        && item.getComponent?.('squadMember')
        && item.isDead !== true && item.isDying !== true);
      if (child) {
        generals.push({
          entity: child,
          name: child.name || '黄巾小信众',
          title: S02_BEGGAR_GENERAL_TITLE,
          selected: selected === child
        });
      }
    }
    // 知名武将来投（施粥感化阈值转化，2026-12-05 用户裁定）：军团内按放置点前缀扫描
    if (host.scene.currentSceneId === 'S02') {
      for (const hero of S02_HERO_RECRUITS) {
        const entity = (host.scene.entityStore?.all || []).find(item =>
          item?.placementId === `${S02_HERO_PLACEMENT_PREFIX}${hero.id}`
          && item.getComponent?.('squadMember')
          && item.isDead !== true && item.isDying !== true);
        if (!entity) continue;
        generals.push({
          entity,
          name: entity.name || hero.name,
          title: hero.title,
          selected: selected === entity
        });
      }
      // P4 招降武将：凡以 S02-hero-recruit-<heroId> 生成并入列的降将实体（非固定来投名单）
      for (const entity of host.scene.entityStore?.all || []) {
        const placementId = entity?.placementId;
        if (typeof placementId !== 'string' || !placementId.startsWith(S02_HERO_PLACEMENT_PREFIX)) continue;
        if (!entity.getComponent?.('squadMember') || entity.isDead === true || entity.isDying === true) continue;
        if (generals.some(entry => entry.entity === entity)) continue;
        generals.push({
          entity,
          name: entity.name || '降将',
          title: entity.recruitedHeroId ? '降将' : '',
          selected: selected === entity
        });
      }
    }
    if (protagonist && protagonist.isDead !== true
      && !generals.some(entry => entry.entity === protagonist)) {
      generals.push({
        entity: protagonist,
        name: protagonist.name || '主角',
        title: '',
        selected: selected === protagonist
      });
    }
    return generals;
  }

  /**
   * 「曾经拥有」：用过但已离开或已故的将领（2026-12-08 用户裁定）。他们是记录而不是实体——
   * 张角病逝或离开后实体已不在场，列表、置灰头像与故事说明只靠剧情事实驱动：
   * - 张角病逝（zhangJiaoDied）：已故；
   * - 不加入黄巾、玩家自立门户（s02AllegianceIndependent）：已离开；若其后病逝，按已故计。
   * 其他将领目前没有「离开 / 阵亡」的剧情事实可读，暂不进此列表。
   */
  _formerGenerals() {
    const host = this.host;
    const story = host._story();
    const deceased = story.zhangJiaoDied === true;
    if (!deceased && story.s02AllegianceIndependent !== true) return [];
    return [{
      key: 'zhangjiao',
      name: '张角',
      title: '大贤良师',
      reason: deceased ? 'deceased' : 'left',
      story: [...ZHANGJIAO_STORY.shared, ...(deceased ? ZHANGJIAO_STORY.deceased : [])].join('\n'),
      avatarImageId: 's09.character.zhangjiao'
    }];
  }

  /**
   * P4 招降武将读档/回场补生：招降记录在 prisonerSystem.heroStates，场景实体不随放置点恢复，
   * 所以每帧按记录补生（已存在同 placementId 实体则跳过，含已阵亡实体）。
   */
  _ensureRecruitedHeroEntities() {
    const host = this.host;
    if (host.scene.currentSceneId !== 'S02') return;
    const heroStates = host.scene.prisonerSystem?.heroStates;
    if (!heroStates || typeof host.scene.spawnRecruitedHero !== 'function') return;
    const store = host.scene.entityStore;
    for (const [heroId, state] of heroStates.entries()) {
      if (state?.status !== 'recruited') continue;
      if (String(state.factionId || '') !== 'yellow_turban') continue;
      const placementId = `${S02_HERO_PLACEMENT_PREFIX}${heroId}`;
      const exists = (store?.all || []).some(entity => entity?.placementId === placementId);
      if (exists) continue;
      host.scene.spawnRecruitedHero({ heroId, placementId });
    }
  }

  /**
   * 将领切换操控（2026-12-10 用户裁定）：指挥面板点击将领格=切换操控任意将领
   * （张角/招募将领/玩家本体）。被切换者自动「小兵化」：挂军团 SquadMember（幂等）
   * + 姿态 hold + AI 激活（听军团命令自动作战）；新操控者走 bindPlayer 总绑定并
   * 脱离 AI 指挥。门禁与附身一致：张角受自立门户/病逝限制。
   */
  switchGeneral(entity) {
    const host = this.host;
    const scene = host.scene;
    if (!entity?.id) return { ok: false, code: 'generalMissing' };
    // 附身与切换是同一状态机（2026-12-10 用户裁定）：附身态下切换=再次附身——
    // 先解除附身剧情态（主角起身、躺卧/半坐清场），再走统一切换流程。
    if (host._possession) host.releaseCommander();
    const current = scene.playerEntity || scene.context?.player?.entity || null;
    if (entity === current) return { ok: true, idempotent: true };
    if (entity.isDead === true || entity.isDying === true) return { ok: false, code: 'generalDead' };
    if (entity.isDowned === true) return { ok: false, code: 'generalDowned' };
    const story = host._story();
    const isZhangjiao = entity.id === 'zhangjiao-possessed';
    if (isZhangjiao && story.s02AllegianceIndependent === true) {
      scene._showScreenTip?.('你已自立门户，无法再操控张角。', { title: '将领' });
      return { ok: false, code: 'allegianceIndependent' };
    }
    if (isZhangjiao && story.zhangJiaoDied === true) {
      scene._showScreenTip?.('张角已经病逝，无法再操控。', { title: '将领' });
      return { ok: false, code: 'zhangJiaoDeceased' };
    }
    // 通用切控链由引擎 HeroControlService 提供（所有场景复用）；
    // S02 只保留上面的张角剧情门禁与附身状态清理。
    const result = scene.heroControl?.switchTo
      ? scene.heroControl.switchTo(entity)
      : { ok: false, code: 'heroControlUnavailable' };
    if (result.ok === true) host._controlledGeneralId = entity.id;
    return result;
  }

  /**
   * 稻草铺上躺/坐锚点（世界系）：优先取 live 稻草铺实体位置（含组偏移/实际投影），
   * 其次投影坐标 + 组级偏移，最后按 authored (415,458) + 场景块偏移兜底。
   * 稻草铺立绘高 40（脚底锚点 y，铺面约在 y-40..y），锚点上移 12px 让躺/坐落在铺面而非下沿。
   */
  _resolveStrawBedPosition() {
    const scene = this.host.scene;
    const runtime = scene.context?.services?.placements || null;
    const live = runtime?.findLivePlacementValue?.(STRAW_BED_PLACEMENT) || null;
    const livePos = live?.getComponent?.('transform')?.position || live;
    if (livePos && Number.isFinite(Number(livePos.x)) && Number.isFinite(Number(livePos.y))) {
      return { x: Number(livePos.x), y: Number(livePos.y) - 12 };
    }
    const entry = (runtime?.placements || []).find(item => item?.id === STRAW_BED_PLACEMENT);
    const groupOffset = entry ? runtime?.getGroupOffset?.(entry.group) : null;
    const campOffset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
    if (entry && Number.isFinite(Number(entry.x)) && Number.isFinite(Number(entry.y))) {
      return {
        x: Number(entry.x) + (Number(groupOffset?.x) || 0),
        y: Number(entry.y) + (Number(groupOffset?.y) || 0) - 12
      };
    }
    return { x: 415 + (campOffset.x || 0), y: 446 + (campOffset.y || 0) };
  }

  /** 强制从躺/坐姿态站起：清硬状态与默认剪辑覆盖，切当前朝向 idle 方向剪辑（裸名 idle 不存在时方向变体兜底）。 */
  _standEntityUp(entity) {
    if (!entity) return;
    entity.plotDowned = false;
    entity.storyImmortal = false;
    entity._posture = '';
    entity._postureStandFrom = '';
    entity._postureStandDurationMs = 0;
    entity._postureWakeOnMove = false;
    const movement = entity.getComponent?.('movement');
    if (movement?.velocity) {
      movement.velocity.x = 0;
      movement.velocity.y = 0;
    }
    movement?.stop?.();
    const sprite = entity.getComponent?.('sprite');
    if (sprite) {
      sprite.isWalking = false;
      sprite.isStopping = false;
    }
    const skeleton = entity.getComponent?.('skeleton');
    if (skeleton) skeleton.defaultClipOverride = null;
    const asset = skeleton?.skeletonAsset || null;
    const idleClip = (asset && resolveActionClip(asset, 'idle', sprite?.direction || 'down')?.clip)
      || asset?.defaultClip || 'idle';
    sprite?.playAnimation?.(idleClip, true);
    skeleton?.playClip?.(idleClip, true);
  }

  /**
   * 附身张角（army.possess）：玩家操控实体从主角切到大贤良师。
   * bindPlayer 总绑定原语一次切换 playerEntity/相机/战斗/移动/背包/底栏/状态 HUD，
   * 近战系统单独补绑；主角置 plotDowned 观战（碰撞跳过 + AI 索敌免疫，不播倒地动画）。
   */
  possessCommander() {
    const host = this.host;
    const scene = host.scene;
    if (host._possession) return { ok: true, idempotent: true };
    // 不加入线（玩家自立门户）：黄巾抉择后不再提供张角附身（2026-12-03 用户裁定，
    // 难度上升）；开场抉择前的附身主线不受影响（抉择前该事实未置位）。
    if (host._story().s02AllegianceIndependent === true) {
      scene._showScreenTip?.('你已自立门户，无法再附身操控张角。', { title: '附身' });
      return { ok: false, code: 'allegianceIndependent' };
    }
    // 张角病逝（S10 检查点写入 story.zhangJiaoDied）：附身入口关闭，加入线的附身权到 S10 为止。
    if (host._story().zhangJiaoDied === true) {
      scene._showScreenTip?.('张角已经病逝，无法再附身操控。', { title: '附身' });
      return { ok: false, code: 'zhangJiaoDeceased' };
    }
    const protagonist = scene.context?.player?.entity || scene.playerEntity;
    if (!protagonist) return { ok: false, code: 'playerUnavailable' };
    const layout = scene.context?.ui?.layout;
    if (!layout?.bindPlayer) return { ok: false, code: 'panelLayoutUnavailable' };
    const zhangjiao = host._ensureZhangjiaoEntity(protagonist);
    if (!zhangjiao) return { ok: false, code: 'zhangjiaoCreateFailed' };
    // 主角退观战：plotDowned 提供碰撞跳过与 AI 索敌免疫（isTargetDead 过滤 plotDowned）
    protagonist.plotDowned = true;
    const movement = protagonist.getComponent?.('movement');
    if (movement?.velocity) {
      movement.velocity.x = 0;
      movement.velocity.y = 0;
    }
    // 主角卧营养伤（M3.6 摆位增强 → 2026-11-29 用户裁定：挪到稻草铺上躺卧）：
    // 躺卧点跟随稻草铺放置点实际坐标（放置投影是世界系直接用），缺省回退常量位
    // （粥锅西侧 70px，局部系需加场景偏移）。任务对话开始后半坐（见 update 的 _halfSit 轮询）。
    const restPoint = this._resolveStrawBedPosition();
    const protagonistTransform = protagonist.getComponent?.('transform');
    if (protagonistTransform?.position) {
      protagonistTransform.position.x = restPoint.x;
      protagonistTransform.position.y = restPoint.y;
    }
    const protagonistSprite = protagonist.getComponent?.('sprite');
    const protagonistSkeleton = protagonist.getComponent?.('skeleton');
    if (protagonistSkeleton) protagonistSkeleton.defaultClipOverride = null;
    protagonist._posture = '';
    protagonist._postureStandFrom = '';
    if (protagonistSprite) {
      // 附身前玩家可能正处于行走状态，残留标记会让映射器自动起身清掉躺卧姿态
      protagonistSprite.isWalking = false;
      protagonistSprite.isStopping = false;
    }
    protagonistSprite?.playAnimation?.('stretcher', true);
    protagonistSkeleton?.playClip?.('stretcher', true);
    // 躺卧中：昏迷开场保持躺姿，清醒对话开始后半坐起来（update 轮询）
    host._protagonistLying = true;
    host._protagonistHalfSat = false;
    layout.bindPlayer(zhangjiao, { syncCameraPosition: true, log: false });
    scene.meleeAttackSystem?.setPlayerEntity?.(zhangjiao);
    host.teamBag.syncHolders();
    host._possession = { protagonist, zhangjiao };
    scene._possessionActive = true;
    const transform = zhangjiao.getComponent?.('transform');
    scene.floatingTextManager?.add?.({
      x: transform?.position?.x || 0,
      y: (transform?.position?.y || 0) - 70,
      text: '大贤良师 张角',
      fontSize: 16,
      duration: 2000,
      velocity: { x: 0, y: -22 },
      fadeStart: 1200
    });
    scene._showScreenTip?.('你已化身为大贤良师张角，指挥全军迎敌！（WASD 移动 · 军团指挥照常可用）', { title: '附身' });
    return { ok: true };
  }

  /** 解除附身（army.possess.release）：绑定还原主角，张角实体留驻营地。 */
  releaseCommander() {
    const host = this.host;
    const scene = host.scene;
    const possession = host._possession || null;
    const protagonist = possession?.protagonist || scene.context?.player?.entity || scene.playerEntity;
    const zhangjiao = possession?.zhangjiao || null;
    const layout = scene.context?.ui?.layout;
    scene.playerDowned = false;
    // 卧营养伤结束：先清看护标志（否则看护会在当帧把主角拉回躺/坐），再绑定与强制起身
    host._protagonistLying = false;
    host._protagonistHalfSat = false;
    host._possession = null;
    scene._possessionActive = false;
    if (protagonist) {
      this._standEntityUp(protagonist);
      layout?.bindPlayer?.(protagonist, { syncCameraPosition: true, log: false });
      scene.meleeAttackSystem?.setPlayerEntity?.(protagonist);
      this._standEntityUp(protagonist);
    }
    // 张角留驻营地（M4 行军段复用；兵败重开时 _ensureZhangjiaoEntity 幂等重建）
    if (zhangjiao) {
      const movement = zhangjiao.getComponent?.('movement');
      if (movement?.velocity) {
        movement.velocity.x = 0;
        movement.velocity.y = 0;
      }
      this._standEntityUp(zhangjiao);
      // 解除附身=收容归营（2026-12-12 用户反馈「张角跑哪里去了」）：此前释放后张角
      // 无 squad/无命令/无 AI——永远站在附身结束时玩家留下的任何位置（战场边角），
      // 军团收拢也收不到他。与 _enlistBeliever 同语义：入编军团 + hold 驻守稻草铺旁
      // （附身躺卧位的营地锚点），无论释放时身在何处都会走回营地站桩、警戒自动接战。
      const armyId = host._playerArmyId();
      if (armyId && zhangjiao.isDead !== true && zhangjiao.isDying !== true) {
        const member = zhangjiao.getComponent?.('squadMember');
        if (member) member.armyId = armyId;
        else zhangjiao.addComponent?.(new SquadMemberComponent({ armyId, formationIndex: 89 }));
        scene.armyCommandFlow?.system?.registerUnit?.(zhangjiao, {
          armyId, formationIndex: 89, unitClass: zhangjiao.unitClass || ''
        });
        scene.aiSystem?.deactivateAI?.(zhangjiao, 'defensive');
      }
      // 原地驻守（2026-12-31 用户裁定）：释放后张角呆在原地，不再走回左下稻草铺锚点
      const zPos = zhangjiao.getComponent?.('transform')?.position || null;
      const post = zPos ? { x: zPos.x, y: zPos.y } : null;
      const command = zhangjiao.getComponent?.('commandState');
      if (command) {
        command.stance = 'hold';
        command.post = post;
        command.goal = null;
      }
      const zMovement = zhangjiao.getComponent?.('movement');
      if (zMovement) {
        if (zMovement.velocity) zMovement.velocity = { x: 0, y: 0 };
        zMovement.stop?.();
      }
    }
    return { ok: true, idempotent: !possession };
  }
}
