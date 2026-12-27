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
 * FormationCombatSystem - 军阵池化战斗（模块 16 阶段 2）
 *
 * 规则（2026-12-22 拍板）：
 * - 军阵间战斗按有效满编池（部/曲/百人/方阵块）聚合出伤，伤害进入守方共享 HP 池平摊；
 * - 共享 HP 池阈值渐进减员（无随机「吃满伤害」）：池 HP 跌破单兵血量档位即按
 *   「前排/外圈先倒」批量移除成员（走原死亡流程以保留掉落/任务事实）；
 * - 军阵 → Boss/将领：伤害打到「Boss/将领方成员池」（本人 + 所属编制成员）平摊，
 *   每个成员经自身防御/护甲计算（calculateDamage）后扣血，避免 Boss 被秒；
 * - 编组时 Boss/将领优先成池（NpcSquadSystem），同阵营成员优先补入其成员池；
 *   Boss/将领本人不进共享 HP 池（不参与池均血与阈值减员）；
 * - Boss/将领 → 军阵：单次伤害按池平摊；
 * - Boss/将领之间（及玩家↔Boss/将领）互打不平摊、直算；
 * - Boss/将领永远不触发满伤处决（该设定已废弃）。
 */
import {
  resolveFormationPool,
  getFormationPoolMembers,
  accumulateFormationBreak,
  isFormationBroken,
  FORMATION_BREAK_BASE_GAIN
} from './FormationPool.js';
import { BATTLE_REPORT_MILESTONES } from './BattleReportSystem.js';

/** 冲阵反伤：目标池每名成员折算的反冲伤害（经攻方池平摊）。 */
const FORMATION_CHARGE_COUNTER_PER_MEMBER = 3;

/** Boss / 将领 / 玩家判定（与 SceneHudUpdater.isGeneralEntity 口径一致 + 玩家本体）。 */
export function isCommanderLike(entity) {
  if (!entity) return false;
  if (entity.type === 'player') return true;
  if (entity.isBoss === true || entity.isGeneral === true) return true;
  if (Array.isArray(entity.tags) && entity.tags.includes('boss')) return true;
  return false;
}

/** 将领/亲卫冲阵特性（陷阵触发源①）：实体字段 / tags / traits 任一命中。 */
function hasFormationChargeTrait(entity) {
  if (!entity) return false;
  if (entity.formationCharge === true || entity.isFormationCharge === true) return true;
  if (Array.isArray(entity.tags)
    && (entity.tags.includes('breakthrough') || entity.tags.includes('formationCharge'))) return true;
  if (Array.isArray(entity.traits)
    && (entity.traits.includes('breakthrough') || entity.traits.includes('formationCharge'))) return true;
  return false;
}

/** 骑兵判定（与 ArmyCommandSystem.isCavalryUnit 同口径）。 */
function isCavalryEntity(entity) {
  const declared = entity?.getComponent?.('squadMember')?.unitClass || entity?.unitClass || '';
  return String(declared).trim().toLowerCase() === 'cavalry';
}

/** 是否处于冲锋档位（陷阵触发源②：骑兵 charge）。 */
function isChargingStance(entity) {
  return entity?.getComponent?.('commandState')?.stance === 'charge';
}

function getStats(entity) {
  return entity?.getComponent?.('stats') || null;
}

function getTransform(entity) {
  return entity?.getComponent?.('transform') || null;
}

function getAliveMembers(members) {
  const alive = [];
  const list = Array.isArray(members) ? members : [];
  for (let index = 0; index < list.length; index += 1) {
    const member = list[index];
    if (!member || member.isDead === true || member.isDying === true) continue;
    const stats = getStats(member);
    if (!stats || Number(stats.hp) <= 0) continue;
    alive.push(member);
  }
  return alive;
}

export class FormationCombatSystem {
  constructor({ combatSystem = null, npcSquadSystem = null, hud = null, battleReportSystem = null } = {}) {
    this.combatSystem = combatSystem;
    this.npcSquadSystem = npcSquadSystem || null;
    /** 前端表现接收器（FormationHud）：军阵受击/减员 → 状态条与阵亡动画 */
    this.hudSink = hud || null;
    /** 统一战报系统（模块 17）：阵破/旗手阵亡等关键事件写入即时战报 */
    this.battleReportSystem = battleReportSystem || null;
  }

  setHudSink(hud) {
    this.hudSink = hud || null;
  }

  /**
   * 军阵成员攻击入口（CombatSystem.performAttack 顶部调用）。
   * @returns {boolean} true 表示已由军阵池结算（调用方不再走逐兵单体攻击）
   */
  tryFormationAttack(attacker, target, currentTime) {
    const cs = this.combatSystem;
    if (!cs || !attacker || !target) return false;
    if (isCommanderLike(attacker)) return false;
    if (!attacker.npcSquad) return false;
    const combat = attacker.getComponent?.('combat');
    if (!combat) return false;
    const poolInfo = resolveFormationPool(attacker);
    if (!poolInfo) return false;
    const allAlive = getAliveMembers(getFormationPoolMembers(poolInfo));
    // 只统计「实际处于目标攻击距离内」的池成员出伤：此前用全池总人数（含 200~400px 外
    // 追击他敌/掉队/后排未接战成员）乘以单人伤害一次性打进守方共享 HP 池，前排一人出手
    // 就会带着全池火力把敌方打掉一片。按各自攻击范围 + 80px 阵位容差筛出真正接战者。
    const targetPos = target.getComponent?.('transform')?.position || null;
    let engagedMembers = allAlive;
    if (targetPos) {
      const baseRange = Number(combat.attackRange) || 40;
      engagedMembers = [];
      for (let index = 0; index < allAlive.length; index += 1) {
        const member = allAlive[index];
        const memberPos = member.getComponent?.('transform')?.position;
        if (!memberPos) continue;
        const reach = (Number(member.getComponent?.('combat')?.attackRange) || baseRange) + 80;
        const dx = memberPos.x - targetPos.x;
        const dy = memberPos.y - targetPos.y;
        if (dx * dx + dy * dy <= reach * reach) engagedMembers.push(member);
      }
    }
    const attackerCount = engagedMembers.length;
    // 没有池成员真正够得着目标时不消耗池冷却、不结算池伤害（返回 true 拦截单体穿透）
    if (attackerCount <= 0) return true;
    const poolNode = poolInfo.node;
    const now = Number.isFinite(Number(currentTime)) ? Number(currentTime) : (Number(cs.now?.()) || 0);
    if (poolNode._formationNextAttackAt != null && now < poolNode._formationNextAttackAt) return true;
    const attackReady = typeof combat.attack === 'function' ? combat.attack(now) : true;
    if (attackReady === false) return true;
    const cooldownMs = Math.max(80,
      Number(combat.attackCooldown ?? combat.cooldown ?? combat.cooldownMs ?? 1000) || 1000);
    poolNode._formationNextAttackAt = now + cooldownMs;
    const sprite = attacker.getComponent?.('sprite');
    if (sprite?.playAnimation) sprite.playAnimation('attack');
    const attackType = cs.getAttackText?.(attacker) || '攻击';

    // 1) 军阵 → Boss/将领：按 Boss/将领方成员池平摊，每人各自过防御/护甲
    if (isCommanderLike(target)) {
      this._attackCommanderSide(engagedMembers, attacker, attackerCount, target, attackType);
      // 陷阵：冲阵命中 Boss/将领时同时冲击其亲卫阵（阵破后亲卫池散开 → 斩将窗口）
      if (target.npcSquadId && this.isFormationBreaker(attacker)) {
        const targetPoolInfo = resolveFormationPool(target);
        if (targetPoolInfo) {
          const sideCount = Math.max(1, this.resolveCommanderSideMembers(target).length);
          this.applyFormationBreak(targetPoolInfo.node, attackerCount, sideCount, {
            displayTarget: target,
            capacity: targetPoolInfo.capacity
          });
        }
      }
      return true;
    }
    // 2) 军阵 → 军阵：攻方按池聚合出伤，守方进入共享 HP 池平摊 + 阈值减员
    if (target.npcSquadId) {
      const targetPoolInfo = resolveFormationPool(target);
      const targetMembers = getAliveMembers(getFormationPoolMembers(targetPoolInfo));
      if (targetMembers.length > 0) {
        const perAttackerDamage = Math.max(0, Number(cs.calculateDamage?.(attacker, target)) || 0);
        const totalDamage = perAttackerDamage * attackerCount;
        if (totalDamage > 0) {
          this.applyFormationPoolDamage(targetMembers, totalDamage, {
            sourceEntity: attacker,
            damageType: attackType,
            displayTarget: target
          });
        }
        // 陷阵：破阵值累积（满值阵破拆池）+ 攻方池承受反冲伤害
        if (this.isFormationBreaker(attacker)) {
          this._applyChargeImpact({
            attackerRep: attacker,
            attackerPoolMembers: engagedMembers,
            attackerCount,
            targetInfo: targetPoolInfo,
            targetMembers,
            targetRep: target,
            attackType
          });
        }
        return true;
      }
    }
    // 3) 军阵 → 非军阵单体（中立生物等）：整池输出一次结算
    const perDamage = Math.max(0, Number(cs.calculateDamage?.(attacker, target)) || 0);
    if (perDamage > 0) {
      cs.applyDamage?.(target, Math.max(1, Math.round(perDamage * attackerCount)), null, attackType, {
        sourceEntity: attacker,
        formationAggregated: true
      });
    }
    return true;
  }

  /**
   * 是否具备陷阵能力（两套触发源）：
   * ① 将领/亲卫冲阵特性：本人或其所在队伍将领有 `formationCharge / breakthrough` 特性；
   * ② 骑兵冲锋：`unitClass==='cavalry'` 且处于 `charge` 档位。
   */
  isFormationBreaker(attacker) {
    if (!attacker) return false;
    if (hasFormationChargeTrait(attacker)) return true;
    const commander = attacker.npcSquad?.commander || null;
    if (commander && hasFormationChargeTrait(commander)) return true;
    return isChargingStance(attacker) && isCavalryEntity(attacker);
  }

  /** 对目标池累积破阵值；满值触发阵破并回调 HUD 动画。 */
  applyFormationBreak(node, attackerCount, targetCount, options = {}) {
    if (!node) return { broken: false, brokeNow: false, value: 0 };
    const breakNow = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    if (isFormationBroken(node, breakNow)) return { broken: true, brokeNow: false, value: 0 };
    const attackers = Math.max(1, Number(attackerCount) || 1);
    const defenders = Math.max(1, Number(targetCount) || 1);
    const gain = FORMATION_BREAK_BASE_GAIN * (attackers / defenders);
    const result = accumulateFormationBreak(node, gain, breakNow);
    if (result.brokeNow) {
      const pos = getTransform(options.displayTarget)?.position;
      if (pos && this.hudSink?.notifyFormationBreak) {
        this.hudSink.notifyFormationBreak({
          x: pos.x,
          y: pos.y,
          attackerCount: attackers,
          targetCount: defenders,
          capacity: options.capacity || defenders
        });
      }
      this._noteRealtimeMilestone('formationBroken', '陷阵：敌军阵型被击破，后排目标暴露。', {
        attackerCount: attackers,
        targetCount: defenders,
        capacity: options.capacity || defenders
      });
      // 标记该阵营侧阵破：后排远程/后勤/主将大旗解锁（持续到阵破恢复时刻）
      const brokenSide = options.displayTarget?.npcSquad?.groupKey
        ? String(options.displayTarget.npcSquad.groupKey).split('|')[0]
        : (options.displayTarget?.factionId || options.displayTarget?.faction || null);
      this.npcSquadSystem?.markSideBroken?.(brokenSide, Date.now() + 8000);
    }
    return result;
  }

  _noteRealtimeMilestone(milestone, text, metrics = null, scene = null) {
    const reports = this.battleReportSystem || null;
    if (!reports?.noteRealtimeEvent) return;
    const activeScene = scene || this.combatSystem?.battleScene || this.combatSystem?.scene || this.hudSink?.scene || null;
    if (activeScene) activeScene._formationCombatAt = Date.now();
    const sceneId = String(activeScene?.currentSceneId || activeScene?.sceneId || 'scene');
    reports.noteRealtimeEvent(sceneId, {
      milestone,
      text: text || BATTLE_REPORT_MILESTONES[milestone] || milestone,
      metrics,
      gameDay: Number(activeScene?.gameDay ?? activeScene?.blackboard?.get?.('storyState')?.day) || null
    });
  }

  _ensureRealtimeSession() {
    const reports = this.battleReportSystem || null;
    if (!reports?.ensureRealtimeSession) return null;
    const scene = this.combatSystem?.battleScene || this.combatSystem?.scene || this.hudSink?.scene || null;
    if (scene) scene._formationCombatAt = Date.now();
    const sceneId = String(scene?.currentSceneId || scene?.sceneId || 'scene');
    return reports.ensureRealtimeSession({
      sceneId,
      gameDay: Number(scene?.gameDay ?? scene?.blackboard?.get?.('storyState')?.day) || null,
      location: { sceneId, name: String(scene?.currentSceneId || scene?.sceneId || '战场') }
    });
  }

  _resolveSquadMorale(squad, entity = null) {
    const scene = this.combatSystem?.scene || this.hudSink?.scene || null;
    const member = entity?.getComponent?.('squadMember') || null;
    const armyId = member?.armyId || squad?.armyId || null;
    if (armyId) {
      const companion = scene?.companionSquadSystem || null;
      const playerArmyId = scene?.playerArmyId || companion?.getArmyId?.() || null;
      if (companion && (!playerArmyId || String(armyId) === String(playerArmyId))) {
        const morale = Number(companion.getMorale?.() ?? companion.morale);
        if (Number.isFinite(morale)) return morale;
      }
      const unit = scene?.armyOrderSystem?.getUnit?.(armyId) || null;
      const unitMorale = Number(unit?.morale);
      if (Number.isFinite(unitMorale)) return unitMorale;
    }
    const own = Number(entity?.morale ?? entity?.getComponent?.('commandState')?.morale);
    if (Number.isFinite(own)) return own;
    return 60;
  }

  /**
   * 旗手阵亡处理（模块 17）：
   * - 旗手不可点杀；阵破时保护失效，池化减员优先带走旗手 → 这里触发锁指令；
   * - 拒绝新指令，按士气裁决：≥50 原地防守（hold），<50 逃离战场（flee，跑出边缘消失并减员）。
   */
  _handleFlagBearerDeath(entity, squad, options = {}) {
    if (!squad || squad.flagBearerKilled === true) return;
    if (squad.flagBearer && squad.flagBearer !== entity) return;
    if (!entity?.isFlagBearer && squad.flagBearer !== entity) return;
    squad.flagBearerKilled = true;
    squad.commandLocked = true;
    squad.flagBearer = null;
    entity.isFlagBearer = false;
    const pos = getTransform(entity)?.position || getTransform(squad.alive?.[0])?.position || null;
    squad.lockPosition = pos ? { x: pos.x, y: pos.y } : null;
    const morale = this._resolveSquadMorale(squad, entity);
    const mode = morale >= 50 ? 'hold' : 'flee';
    squad.routMode = mode;
    squad.lastCommand = { mode, morale, at: Date.now() };
    // 立即落到队伍存活成员（AISystem/MainBannerSystem 后续持续维持锁指令行为）
    const alive = Array.isArray(squad.alive) ? squad.alive : [];
    for (const member of alive) {
      if (!member || member === entity || member.isDead === true || member.isDying === true) continue;
      const command = member.getComponent?.('commandState');
      if (command) {
        command.goal = null;
        if (mode === 'hold') {
          command.stance = 'hold';
          const p = getTransform(member)?.position;
          if (p) command.post = { x: p.x, y: p.y };
        } else {
          command.stance = 'flee';
        }
      }
      if (mode === 'hold') {
        member.getComponent?.('movement')?.stop?.();
      }
    }
    const text = mode === 'hold'
      ? `旗手阵亡（士气 ${Math.round(morale)} ≥ 50）：本队拒绝新令，原地防守。`
      : `旗手阵亡（士气 ${Math.round(morale)} < 50）：本队拒绝新令，溃逃离场。`;
    if (this.hudSink?.notifyFormationBreak) {
      if (pos) {
        this.hudSink.notifyFormationBreak({
          x: pos.x, y: pos.y, attackerCount: 0, targetCount: 0,
          capacity: 0, flagBearerKilled: true, mode
        });
      }
    }
    this._noteRealtimeMilestone('flagBearerKilled', text, { morale, mode, squadId: squad.id });
    if (mode === 'flee') this._noteRealtimeMilestone('routed', text, { morale, mode, squadId: squad.id });
  }

  /** 减员优先级：阵破时旗手优先带走；未阵破时旗手 C 位保护（最后才倒）。 */
  _killPriority(entity, now = Date.now()) {
    const squad = entity?.npcSquad || null;
    if (entity && squad && entity === squad.flagBearer) {
      const sideKey = squad.groupKey ? String(squad.groupKey).split('|')[0] : (entity.factionId || entity.faction || null);
      const ancestorBroken = isFormationBroken(squad, now)
        || isFormationBroken(squad.big, now)
        || isFormationBroken(squad.big?.qu, now)
        || isFormationBroken(squad.big?.qu?.bu, now)
        || this.npcSquadSystem?.isSideBroken?.(sideKey, now) === true;
      if (ancestorBroken) return 1e9;
      return -1e9;
    }
    return this._attritionPriority(entity);
  }

  /** 陷阵命中：累积破阵值 + 冲阵方承受反冲伤害（经攻方池平摊，将领本人不进池）。 */
  _applyChargeImpact({ attackerRep, attackerPoolMembers, attackerCount, targetInfo, targetMembers, targetRep, attackType }) {
    const node = targetInfo?.node;
    if (!node) return;
    const targetCount = Math.max(1, Array.isArray(targetMembers) ? targetMembers.length : 1);
    this.applyFormationBreak(node, attackerCount, targetCount, {
      displayTarget: targetRep,
      capacity: targetInfo.capacity
    });
    // 反冲伤害：仅攻方为普通军阵成员时结算（将领本人不吃反冲）
    if (Array.isArray(attackerPoolMembers) && attackerPoolMembers.length > 0 && !isCommanderLike(attackerRep)) {
      const counterTotal = FORMATION_CHARGE_COUNTER_PER_MEMBER * targetCount;
      this.applyFormationPoolDamage(attackerPoolMembers, counterTotal, {
        sourceEntity: targetMembers?.[0] || targetRep || null,
        damageType: attackType,
        displayTarget: attackerRep,
        suppressDamageNumber: true
      });
    }
  }

  /** 单体撞击（将领/骑兵自身攻击军阵）时按冲阵方规模折算破阵权重。 */
  _breakerWeight(attacker) {
    if (!attacker) return 1;
    if (!isCommanderLike(attacker)) return 1;
    const sideMembers = getAliveMembers(this.resolveCommanderSideMembers(attacker));
    return Math.max(1, sideMembers.length);
  }

  /**
   * 军阵/单体伤害命中军阵成员时的统一拦截（CombatSystem.applyDamage 内调用）。
   * 返回 null 表示按普通单体伤害继续；返回结果对象表示已按军阵池结算。
   */
  interceptDamage(target, damage, damageType = null, context = {}) {
    if (!target || context?.formationBypass === true) return null;
    if (!target.npcSquadId) return null;
    if (isCommanderLike(target)) return null;
    const totalDamage = Math.max(0, Number(damage) || 0);
    if (totalDamage <= 0) return null;
    const poolInfo = resolveFormationPool(target);
    if (!poolInfo) return null;
    const members = getAliveMembers(getFormationPoolMembers(poolInfo));
    if (members.length === 0) return null;
    const applied = this.applyFormationPoolDamage(members, totalDamage, {
      sourceEntity: context.sourceEntity || null,
      damageType,
      displayTarget: target,
      suppressDamageNumber: context.suppressDamageNumber === true
    });
    // 陷阵：将领/骑兵自身撞击军阵时同样累积破阵值
    const source = context.sourceEntity || null;
    if (source && source !== target && this.isFormationBreaker(source)) {
      this._applyChargeImpact({
        attackerRep: source,
        attackerPoolMembers: null,
        attackerCount: this._breakerWeight(source),
        targetInfo: poolInfo,
        targetMembers: members,
        targetRep: target,
        attackType: damageType
      });
    }
    return {
      target,
      sourceEntity: context.sourceEntity || null,
      sourceEntityId: context.sourceEntity?.id || null,
      attackKind: context.attackKind || 'unknown',
      requestedDamage: totalDamage,
      appliedDamage: applied,
      damageType,
      hpBefore: null,
      hpAfter: null,
      isDead: false,
      intercepted: true,
      formationSplit: true
    };
  }

  /**
   * 共享 HP 池伤害平摊 + 阈值渐进减员：
   * - 伤害直接扣池总 HP（等价于平摊给每个成员并过完护甲后的汇总）；
   * - 池 HP 跌破「单兵满血」档位即按前排/外圈优先击杀成员（走原死亡流程保留掉落/任务事实）；
   * - 幸存成员 stats.hp 同步为池均摊后的同血量，保证 UI/读档/跨池切换一致。
   * @returns {number} 实际计入池的伤害
   */
  applyFormationPoolDamage(members, totalDamage, options = {}) {
    // Boss/将领不进入共享 HP 池（不参与池均血与阈值减员）：池内普通成员承伤，
    // 将领本人只经由「军阵 → Boss/将领」的成员池平摊路径扣血（各自护甲）。
    const source = Array.isArray(members) ? members : [];
    const list = [];
    for (let index = 0; index < source.length; index += 1) {
      if (!isCommanderLike(source[index])) list.push(source[index]);
    }
    const count = list.length;
    if (count <= 0 || totalDamage <= 0) return 0;
    this._ensureRealtimeSession();
    const cs = this.combatSystem;
    let totalHp = 0;
    let totalMaxHp = 0;
    for (let index = 0; index < count; index += 1) {
      const stats = getStats(list[index]);
      if (!stats) continue;
      const memberMaxHp = Math.max(0, Number(stats.maxHp) || 0);
      const memberHp = Math.max(0, Math.min(memberMaxHp, Number(stats.hp) || 0));
      totalHp += memberHp;
      totalMaxHp += memberMaxHp;
    }
    if (totalHp <= 0) return 0;
    const unitMaxHp = totalMaxHp > 0 ? totalMaxHp / count : Math.max(1, Number(getStats(list[0])?.maxHp) || 1);
    const damage = Math.min(totalHp, Math.max(0, totalDamage));
    const remainingHp = Math.max(0, totalHp - damage);
    const desiredAlive = remainingHp <= 0
      ? 0
      : Math.max(1, Math.min(count, Math.ceil(remainingHp / Math.max(1e-6, unitMaxHp))));
    const perMemberHp = desiredAlive > 0
      ? Math.min(unitMaxHp, remainingHp / desiredAlive)
      : 0;
    const killCount = count - desiredAlive;
    let killedSet = null;
    if (killCount > 0) {
      // 前排/外圈先倒：按槽位偏移优先级排序（离中心越远越先，前排 +y 略优先）；
      // 阵破时旗手 C 位保护失效，减员优先带走旗手；未阵破时旗手最后倒。
      const killNow = Date.now();
      const sorted = list.slice().sort((left, right) => (
        this._killPriority(right, killNow) - this._killPriority(left, killNow)
      ));
      killedSet = new Set(sorted.slice(0, killCount));
    }
    for (let index = 0; index < count; index += 1) {
      const member = list[index];
      if (killedSet && killedSet.has(member)) continue;
      const stats = getStats(member);
      if (!stats) continue;
      stats.hp = Math.max(0, Math.min(Number(stats.maxHp) || unitMaxHp, perMemberHp));
    }
    if (killedSet && killedSet.size > 0 && cs?.applyDamage) {
      for (const member of killedSet) {
        const stats = getStats(member);
        if (!stats) continue;
        const wasFlagBearer = member?.isFlagBearer === true
          && member?.npcSquad
          && (member === member.npcSquad.flagBearer || member.isFlagBearer === true);
        const lethal = Math.max(1, Number(stats.hp) || 1);
        stats.hp = lethal;
        cs.applyDamage(member, lethal, null, options.damageType || null, {
          sourceEntity: options.sourceEntity || null,
          formationBypass: true,
          suppressDamageNumber: true,
          formationAttrition: true
        });
        if (wasFlagBearer) this._handleFlagBearerDeath(member, member.npcSquad, options);
      }
    }
    if (options.suppressDamageNumber !== true && cs?.showDamageNumber) {
      const pos = getTransform(options.displayTarget || list[0])?.position;
      if (pos) cs.showDamageNumber(pos, Math.round(damage), options.damageType || null);
    }
    // 减员动画事件（FormationHud）：阵亡成员位置 + 聚合阵亡数
    if (killCount > 0 && this.hudSink?.notifyFormationDamage) {
      const killedPositions = [];
      if (killedSet) {
        for (const member of killedSet) {
          const memberPos = getTransform(member)?.position;
          if (memberPos) killedPositions.push({ x: memberPos.x, y: memberPos.y });
        }
      }
      const anchorPos = getTransform(options.displayTarget || list[0])?.position
        || killedPositions[0] || { x: 0, y: 0 };
      this.hudSink.notifyFormationDamage({
        x: anchorPos.x,
        y: anchorPos.y,
        damage,
        killedCount: killCount,
        killedPositions,
        aliveCount: desiredAlive,
        capacity: count,
        damageType: options.damageType || null,
        target: options.displayTarget || null
      });
    }
    return damage;
  }

  /** 军阵 → Boss/将领：伤害平摊到 Boss/将领方成员池，每人各自过护甲/防御。 */
  _attackCommanderSide(poolMembers, attackerRep, attackerCount, target, attackType) {
    const cs = this.combatSystem;
    if (!cs?.applyDamage) return;
    this._ensureRealtimeSession();
    const sideMembers = this.resolveCommanderSideMembers(target);
    const sideCount = sideMembers.length;
    if (sideCount <= 0) return;
    for (let index = 0; index < sideCount; index += 1) {
      const member = sideMembers[index];
      // 每名成员按自身防御/护甲计算后再取自己那份：calc(攻方代表, 成员) × 攻方池人数 ÷ 守方方成员数
      const perMemberDamage = Math.max(0, Number(cs.calculateDamage?.(attackerRep, member)) || 0);
      const damage = perMemberDamage * attackerCount / sideCount;
      if (damage <= 0) continue;
      cs.applyDamage(member, damage, null, attackType, {
        sourceEntity: attackerRep,
        formationBypass: true,
        formationSplit: true,
        suppressDamageNumber: member !== target
      });
    }
  }

  /**
   * 解析 Boss/将领方成员池：
   * 本人 + 其所在编制（亲卫/麾下士兵，按有效满编池）存活成员；无编制时仅本人。
   * 方阵块阵破（陷阵破阵）时亲卫池散开 → 仅剩本人（斩将窗口）。
   */
  resolveCommanderSideMembers(target) {
    const side = [];
    const seen = new Set();
    const add = entity => {
      if (!entity || seen.has(entity)) return;
      if (entity.isDead === true || entity.isDying === true) return;
      const stats = getStats(entity);
      if (!stats || Number(stats.hp) <= 0) return;
      seen.add(entity);
      side.push(entity);
    };
    add(target);
    const poolInfo = resolveFormationPool(target);
    if (poolInfo) {
      const members = getFormationPoolMembers(poolInfo);
      for (let index = 0; index < members.length; index += 1) add(members[index]);
    }
    return side;
  }

  /** 减员优先级：外圈（|x|+|y|）优先，其次前排（+y）优先。 */
  _attritionPriority(entity) {
    const offset = entity?.npcSlotOffset;
    if (!offset) return 0;
    const ox = Number(offset.x) || 0;
    const oy = Number(offset.y) || 0;
    return Math.abs(ox) + Math.abs(oy) + oy * 0.25;
  }
}

export default FormationCombatSystem;
