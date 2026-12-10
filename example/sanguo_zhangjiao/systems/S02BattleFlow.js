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
 * S02BattleFlow - S02 两场战斗的刷兵逻辑（⑨ 起事 / 围剿）
 *
 * 两场机制刻意不复用：
 * - ⑨ 起事：县尉 100 兵由 placement（count:100）整组一次性入场，无补员池、无 BOSS；
 *   全灭由触发器 waveCleared 结算，本类只负责激活/收尾。
 * - 围剿：总兵力池 1000、同屏上限 100、占位补员（死 1 补 1）；累计击破 500 时
 *   傅燮登场（自带 8 护兵、不计入池）；斩将即停补员、余部溃散。
 *
 * 补员使用 EntityFactory 直接重建（与 SceneGameplaySystemAssembler 友军补位同源），
 * 不写入 canonical placement 账本——补员单位是战斗运行态，不入档。
 */

import { normalizeBattleScale } from '../../../src/systems/BattleScale.js';
import { isPoolExhausted, planRefill, recordPoolDeaths } from '../../../src/systems/BattlePoolReserve.js';

/**
 * 围剿规模：走全局 scale 语义（pool/screen），S02 自实现仍按 1000 池 / 同屏 100。
 * 与 S13 `battle.scale` 共用同一套归一规则，只是 S02 不走 battle 定义。
 */
const RAID_SCALE = normalizeBattleScale({ pool: 1000, screen: 100 });

const RAID = {
  total: RAID_SCALE.pool,
  screenCap: RAID_SCALE.screen,
  bossThreshold: 500,
  bossId: 'S02-raid-boss',
  guardPrefix: 'S02-raid-boss-guard',
  soldierId: 'enemy.s02_lu_mainforce',
  faction: 'han_government',
  entries: [{ x: 60, y: 300 }, { x: 60, y: 480 }]
};

export class S02BattleFlow {
  constructor(scene) {
    if (!scene) throw new TypeError('S02BattleFlow requires scene');
    this.scene = scene;
    this.raid = null;
    this.sequence = 0;
    this._accumulator = 0;
    this._lastAlive = 0;
    this._defeatFired = false;
    this._victoryFired = false;
    /** 本会话内 ⑨ 起事是否已开打（startRevolt 置位）：开打前问罪对话期间县兵/县尉保持休眠。 */
    this._revoltStarted = false;
  }

  _story() {
    return this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
  }

  _offset() {
    return this.scene._worldLoadResult?.worldIndex?.getOffset?.(this.scene.currentSceneId) || { x: 0, y: 0 };
  }

  _submit(definitionId, payload = {}) {
    const gateway = this.scene.sceneRuntime?.commandGateway;
    const actorRef = this.scene.playerEntity?.id;
    if (!gateway || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    return gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:${definitionId}:s02battle:${++this.sequence}`,
      payload: { definitionId, ...payload }
    });
  }

  _tip(text, title = '战况') {
    this.scene._showScreenTip?.(text, { title });
  }

  _activateGroup(group) {
    for (const entity of this.scene.entityStore?.enemies || []) {
      if (String(entity?.placementId || '').startsWith(group)) {
        this.scene.aiSystem?.activateAI?.(entity, entity.aiType || 'aggressive');
      }
    }
  }

  _isAlive(entity) {
    if (!entity || entity.isDead === true) return false;
    const stats = entity.getComponent?.('stats');
    if (stats?.isAlive) return stats.isAlive() !== false;
    return (Number(stats?.hp) || 1) > 0;
  }

  /**
   * ⑨ 起事开战：激活县尉的 100 县兵与县尉本人（整组一次性入场，无补员）。
   * 张角信众（S02-army-column）是姿态机驱动的军团单位，**不激活敌对 AI**：AI 徘徊/索敌
   * 与 hold 拉回双驱动会让信众在驻点附近不停游走，且战后 AI 不会自行注销（信众防守=
   * 原地驻守，2026-12-01 用户裁定）；接战由开战沿预设（小队当前档位）接管。
   */
  startRevolt() {
    this._revoltStarted = true;
    if (this._story().s02RevoltConfirmed === true) return { ok: true, idempotent: true };
    this._activateGroup('S02-revolt-county');
    this._activateGroup('S02-revolt-leader');
    this._tip('县尉的一百官兵压了上来。你操控张角，带二十名黄巾死战——这一战没有退路。', '⑨ 起事');
    return { ok: true };
  }

  /**
   * 问罪现场停火（每帧，幂等）：县兵/县尉只应由 startRevolt（⑨ 起事开战）激活。
   * 问罪三段对话（问罪 → 拿人 → 起事宣言）播放期间，这两组单位若带着活跃 AI
   * （读档/回档后沿用场上实体等路径），战斗会盖过对话——起事尚未开打且对话进行中时，
   * 把县兵/县尉按回休眠（姿态机不会把休眠单位当目标，信众随之停手）。
   */
  _keepAccusationDormant() {
    if (this._revoltStarted === true) return;
    if (this.scene.dialogueSystem?.isDialogueActive?.() !== true) return;
    for (const entity of this.scene.entityStore?.enemies || []) {
      const id = String(entity?.placementId || '');
      if (!id.startsWith('S02-revolt-county') && !id.startsWith('S02-revolt-leader')) continue;
      if (entity.aiActive === false || entity.isDead === true || entity.isDying === true) continue;
      this.scene.aiSystem?.deactivateAI?.(entity, entity.aiType || 'aggressive');
    }
  }

  /** ⑨ 收尾：县尉兵败逃走（不打死），留作围剿与官军线的引线。 */
  finishRevolt() {
    const runtime = this.scene.context?.services?.placements;
    runtime?.despawn?.({ group: 'S02-revolt-leader' });
    runtime?.despawn?.({ group: 'S02-revolt-county' });
    // 广宗易主已迁移到 S09 攻城战胜利时点（S09RefugeeCoordinator._updateGuangzongAssault）——
    // 荒村起事只是起义爆发，广宗要打下来才归黄巾（方案 A，2026-11-30）
    return { ok: true };
  }

  /** 加入线：荒村黄巾八十归属张角（非玩家军，syncUnits 不登记）——围剿前定向补登记（幂等，覆盖读档恢复）。 */
  _registerYellowArmy() {
    if (this._story().s02AllegianceJoined !== true) return;
    this.scene.s02ArmyRescueCoordinator?._registerStoryArmy?.('army.s02.yellow80');
  }

  /**
   * 围剿开战：初始化兵力池，激活场上先头 100，按分支增援我方。
   * @param {{branch?: 'joined'|'independent', assist?: boolean}} params
   */
  startRaid({ branch = 'joined', assist = true } = {}) {
    if (this.raid?.active) return { ok: true, idempotent: true };
    this._registerYellowArmy();
    this.raid = {
      active: true,
      branch,
      assist: branch === 'joined' ? true : assist !== false,
      total: RAID.total,
      screen: RAID.screenCap,
      reserve: RAID.total - RAID.screenCap,
      defeated: 0,
      bossSpawned: false,
      bossDead: false
    };
    // 先头 100 由 placement（spawnWhen=s02RaidFight）生成，可能晚于本调用一帧落地；
    // 以实际存活数为基线，避免把「尚未出现」误判成 100 人阵亡。
    this._lastAlive = this._countAlive('S02-raid-legion');
    this._defeatFired = false;
    this._victoryFired = false;
    this._zhangjiaoFallen = false;
    this._activateGroup('S02-raid-legion');
    const runtime = this.scene.context?.services?.placements;
    if (branch === 'joined') {
      runtime?.spawn?.({ group: 'S02-army-yellow80', authoritative: true });
      runtime?.spawn?.({ group: 'S02-army-guard', authoritative: true });
      this._tip('傅燮亲率一千人压境：开场征召的黄巾大军与亲卫与你并肩迎战。场上最多一百，死一个补一个——击破五百，主将才会现身。', '围剿');
    } else if (this.raid.assist) {
      runtime?.spawn?.({ group: 'S02-army-guard', authoritative: true });
      this._tip('傅燮的大军压境。没有开场征召的黄巾大军助战——你以自己之身率守村部队从侧翼入场，张角率黄巾正面迎敌。', '围剿');
    } else {
      this._tip('傅燮的大军压境。没有开场征召的黄巾大军与亲卫——你独自守村，张角率黄巾迎战。', '围剿');
    }
    return { ok: true, raid: { ...this.raid } };
  }

  /** 读档恢复：不重置兵力池，只重新激活场上单位。 */
  resumeRaid() {
    this._registerYellowArmy();
    this._absorbZhangjiaoArmy();
    if (!this.raid) {
      const story = this._story();
      if (story.s02RaidFight !== true) return { ok: true, notApplicable: true };
      this.raid = {
        active: true,
        branch: story.s02AllegianceJoined === true ? 'joined' : 'independent',
        assist: story.s02RaidAssist !== false,
        total: RAID.total,
        screen: RAID.screenCap,
        reserve: 0,
        defeated: Number(story.s02RaidDefeated) || 0,
        bossSpawned: story.s02RaidBossSpawned === true,
        bossDead: false
      };
    }
    this._activateGroup('S02-raid-legion');
    return { ok: true };
  }

  /** 每帧（SceneLifecycle 的 S02 分支）推进补员与斩将判定。 */
  update(deltaTime) {
    this._keepAccusationDormant();
    // 自愈（2026-12-10）：开战事实已落但战斗会话未初始化 → 按 story 分支补启动。
    // 旧档曾因开战链的 army.possess 步骤失败中断后续步骤（附身失败=任务卡死），或
    // 加入线改为不自动附身后旧档卡在「s02RaidFight=true 但无会话」——这里幂等拉起。
    const storyState = this._story();
    if (storyState.s02RaidFight === true && this.raid?.active !== true
      && storyState.s02RaidResolved !== true
      && this._victoryFired !== true && this._defeatFired !== true) {
      this.startRaid({
        branch: storyState.s02AllegianceJoined === true ? 'joined' : 'independent',
        assist: storyState.s02RaidAssist !== false
      });
    }
    const raid = this.raid;
    if (!raid?.active) return;
    this._accumulator += Number(deltaTime) || 0;
    if (this._accumulator < 0.2) return;
    this._accumulator = 0;

    if (this._victoryFired) return;
    this._checkZhangjiaoFallen();
    if (this._victoryFired) return;
    const boss = this.scene.entityStore?.getById?.(RAID.bossId) || null;
    // 傅燮死亡后实体可能已从敌人表移除（getById 返回 null），因此「已登场且取不到/已死」即斩将
    if (raid.bossSpawned && (!boss || !this._isAlive(boss))) {
      this._victory('傅燮阵亡');
      return;
    }

    const alive = this._countAlive('S02-raid-legion');
    if (alive === 0 && raid.defeated === 0 && raid.reserve === RAID.total - RAID.screenCap) {
      // 场上先头尚未落地：等 placement 生成，不补员也不计阵亡
      return;
    }
    if (alive > this._lastAlive) this._lastAlive = alive;
    if (alive < this._lastAlive) {
      const deaths = this._lastAlive - alive;
      recordPoolDeaths(raid, deaths);
      this._lastAlive = alive;
      this._maybeSpawnBoss(raid);
    }

    if (raid.reserve > 0 && alive < RAID.screenCap) {
      // B6：补员算术与 S13 精山共用 BattlePoolReserve，避免两套上限/余量算法。
      const spawnCount = planRefill(raid, alive);
      for (let index = 0; index < spawnCount; index += 1) this._spawnSoldier(raid.defeated + index);
      this._lastAlive = alive + spawnCount;
    }

    if (isPoolExhausted(raid)) {
      this._victory('一千官军尽没');
    }
  }

  /** 失败收尾（由任务 raidDefeat 分支调用）：停补员、清场、写失败事实。 */
  defeat(reason = '阵线崩溃') {
    this._defeat(reason);
    return { ok: true };
  }

  _countAlive(prefix) {
    let alive = 0;
    for (const entity of this.scene.entityStore?.enemies || []) {
      if (!String(entity?.placementId || '').startsWith(prefix)) continue;
      if (this._isAlive(entity)) alive += 1;
    }
    return alive;
  }

  _maybeSpawnBoss(raid) {
    if (raid.bossSpawned || raid.defeated < RAID.bossThreshold) return;
    raid.bossSpawned = true;
    this._spawnBoss();
    this._submit('story.s02.raid.boss.spawned');
    this._tip('官军阵中竖起了大纛——傅燮亲率八名护兵压阵而来。斩将，则余部自溃！', '傅燮登场');
  }

  _spawnDefinition(ref) {
    const definition = this.scene.gameLoader?.getRegistry?.('enemies')?.get?.(ref);
    if (!definition || typeof this.scene.entityFactory?.createEnemy !== 'function') return null;
    return definition;
  }

  _spawnSoldier(index) {
    const definition = this._spawnDefinition(RAID.soldierId);
    if (!definition) return null;
    const offset = this._offset();
    const entry = RAID.entries[index % RAID.entries.length];
    const jitter = (index % 7) * 14;
    const entity = this.scene.entityFactory.createEnemy({
      ...JSON.parse(JSON.stringify(definition)),
      id: `S02-raid-legion-r${++this.sequence}`,
      contentId: definition.id,
      templateId: definition.templateId || definition.id,
      position: { x: entry.x + (offset.x || 0) + jitter, y: entry.y + (offset.y || 0) + jitter },
      faction: RAID.faction
    });
    if (!entity) return null;
    entity.placementId = 'S02-raid-legion';
    entity.faction = RAID.faction;
    if (typeof this.scene.entityStore?.addEnemy === 'function') this.scene.entityStore.addEnemy(entity);
    else this.scene.entityStore?.add?.(entity);
    this.scene.aiSystem?.activateAI?.(entity, entity.aiType || 'aggressive');
    return entity;
  }

  _spawnBoss() {
    const definition = this._spawnDefinition('enemy.s02_lu_commander');
    if (!definition) return null;
    const offset = this._offset();
    const position = { x: 110 + (offset.x || 0), y: 280 + (offset.y || 0) };
    const boss = this.scene.entityFactory.createEnemy({
      ...JSON.parse(JSON.stringify(definition)),
      id: RAID.bossId,
      contentId: definition.id,
      templateId: definition.templateId || definition.id,
      position,
      faction: RAID.faction
    });
    if (boss) {
      boss.placementId = RAID.bossId;
      boss.faction = RAID.faction;
      if (typeof this.scene.entityStore?.addEnemy === 'function') this.scene.entityStore.addEnemy(boss);
      else this.scene.entityStore?.add?.(boss);
      this.scene.aiSystem?.activateAI?.(boss, boss.aiType || 'aggressive');
    }
    for (let index = 0; index < 8; index += 1) {
      const guardDefinition = this._spawnDefinition(RAID.soldierId);
      if (!guardDefinition) break;
      const angle = (Math.PI * 2 * index) / 8;
      const guard = this.scene.entityFactory.createEnemy({
        ...JSON.parse(JSON.stringify(guardDefinition)),
        id: `${RAID.guardPrefix}-${index + 1}`,
        contentId: guardDefinition.id,
        templateId: guardDefinition.templateId || guardDefinition.id,
        position: {
          x: position.x + Math.cos(angle) * 46,
          y: position.y + Math.sin(angle) * 46
        },
        faction: RAID.faction
      });
      if (!guard) continue;
      guard.placementId = `${RAID.guardPrefix}-${index + 1}`;
      guard.faction = RAID.faction;
      if (typeof this.scene.entityStore?.addEnemy === 'function') this.scene.entityStore.addEnemy(guard);
      else this.scene.entityStore?.add?.(guard);
      this.scene.aiSystem?.activateAI?.(guard, guard.aiType || 'aggressive');
    }
    return boss;
  }

  /**
   * 围剿中张角倒下（①）：加入线走「出师未捷身先死」结局；不加入线重伤退场、不判负。
   * 主角阵亡走任务 raidDefeat 分支（②），不在此处触发结局。
   */
  async _checkZhangjiaoFallen() {
    if (this._zhangjiaoFallen === true) return;
    const zhangjiao = this.scene.s02ArmyRescueCoordinator?._zhangjiaoEntity;
    if (!zhangjiao || (zhangjiao.isDead !== true && zhangjiao.isDying !== true)) return;
    this._zhangjiaoFallen = true;
    this._submit('story.s02.zhangjiao.fallen');
    const joined = this._story().s02AllegianceJoined === true;
    if (joined) {
      this._victoryFired = true;
      if (this.raid) this.raid.active = false;
      this._clearRaidField();
      const endingCandidates = [this.scene.s11S14SceneFlow, this.scene.s11s14SceneCoordinator];
      let committed = false;
      for (const endingCoordinator of endingCandidates) {
        if (typeof endingCoordinator?.executeEndingCommand !== 'function') continue;
        try {
          committed = await endingCoordinator.executeEndingCommand({
            endingId: 'sanguo-zhangjiao-endings-v1',
            endingKey: 'expedition-failed',
            operation: 'commit',
            checkpointId: 'checkpoint.S02.ending.expeditionFailed'
          }) === true;
        } catch {
          committed = false;
        }
        if (committed) break;
      }
      if (!committed) {
        this.scene.endingFlowCoordinator?.commitEndingById?.('expedition-failed', {
          checkpointId: 'checkpoint.S02.ending.expeditionFailed'
        });
      }
      this._tip('张角力战而亡——「出师未捷身先死」。', '围剿');
      return;
    }
    // 不加入线：重伤退场，官军仍在压上，主线不判负。
    // 先解除附身把操控权还原主角（2026-12-01 修复：此前玩家仍绑着躺担架的张角，
    // plotDowned 不锁移动输入 = 「躺着移动」）；随后张角保持躺担架观战。
    this.scene.s02ArmyRescueCoordinator?.releaseCommander?.();
    zhangjiao.plotDowned = true;
    zhangjiao.getComponent?.('sprite')?.playAnimation?.('stretcher');
    const movement = zhangjiao.getComponent?.('movement');
    if (movement) movement.velocity = { x: 0, y: 0 };
    this._tip('张角力战重伤，被亲兵抬下战场。官军仍在压上——守住营地。', '围剿');
  }

  /** 斩将后清场：场上余部（含补员动态生成、不入 placement 账本的单位）一并溃散离场。 */
  _clearRaidField() {
    const store = this.scene.entityStore;
    const stragglers = (store?.enemies || []).filter(entity => {
      const id = String(entity?.placementId || '');
      return id.startsWith('S02-raid-legion') || id === RAID.bossId || id.startsWith(RAID.guardPrefix);
    });
    if (typeof store?.removeMany === 'function') store.removeMany(stragglers);
    else for (const entity of stragglers) store?.remove?.(entity);
    this.scene.context?.services?.placements?.despawn?.({ group: 'S02-raid-legion' });
  }

  /**
   * 张角军团解散并入玩家军团（2026-12-03 用户裁定，两分支均生效）：围剿收尾后
   * 剩余黄巾众（army.s02.yellow80）armyId 改写为玩家军团 id 并注册指挥。
   * 幂等；读档恢复（resumeRaid）按 s02RaidResolved 事实重放。
   */
  _absorbZhangjiaoArmy() {
    if (this._story().s02RaidResolved !== true) return;
    // 叛离黄巾（2026-12-10 裁定）：不再并入张角军团
    if (this._story().s02FactionBetrayed === true) return;
    this.scene.s02ArmyRescueCoordinator?.absorbStoryArmy?.('army.s02.yellow80');
  }

  _victory(reason) {
    if (this._victoryFired) return;
    this._victoryFired = true;
    if (this.raid) this.raid.active = false;
    this._clearRaidField();
    this._tip(`${reason}——官军大纛倒下，余部丢盔弃甲，四散溃逃。`, '围剿结束');
    // 统一「围剿结束」事实：胜/败都会提交，任务链 raidVictory 目标与 raidCleanup 环节据此收敛。
    // 必须先落本侧事实（repeled/defeat）再放行 resolved——raidCleanup 依据 s02RaidFailed
    // 分流胜/败版战后交代，两笔事务并发提交会让分支读到未落账的旧值。
    Promise.resolve(this._submit('story.s02.raid.repeled'))
      .catch(() => {})
      .then(() => this._submit('story.s02.raid.resolved'))
      .then(() => this._absorbZhangjiaoArmy());
  }

  _defeat(reason) {
    if (this._defeatFired) return;
    this._defeatFired = true;
    if (this.raid) this.raid.active = false;
    this._clearRaidField();
    this._tip(`${reason}。营地被破，张角带残部转移——主线未断，来日再战。`, '围剿失败');
    // 失败也放行任务链：resolved 让 raidVictory 目标完成、raidCleanup 收尾，之后走败版战后交代。
    Promise.resolve(this._submit('story.s02.raid.defeat'))
      .catch(() => {})
      .then(() => this._submit('story.s02.raid.resolved'))
      .then(() => this._absorbZhangjiaoArmy());
  }
}

export default S02BattleFlow;
