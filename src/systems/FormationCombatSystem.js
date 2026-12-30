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
 * 规则（P42，2026-12-31 拍板）：
 * - 军阵间战斗按有效人数壳（部/曲/屯/队/什/伍）聚合出伤，伤害进入守方共享 HP 池平摊；
 *   P43 范围与爆发限制：出伤成员须自身在射程内（+20px 容差）才出力；单次出手按近战 5 人 / 弓兵 6 箭有效出力上限封顶；
 *   承伤只波及落点范围内的守方成员（近战 72px / 箭矢落点 96px），范围外成员不掉血不减员（弓箭手同规则）；
 * - 共享 HP 池阈值渐进减员（无随机「吃满伤害」）：池 HP 跌破单兵血量档位即按
 *   「前排/外圈先倒」批量移除成员（走原死亡流程以保留掉落/任务事实）；
 * - 将领/Boss 个人血条常显；只有将领（含 Boss/玩家主将）才可能刺杀、点杀将领：
 *   ① 将领 → 将领（含玩家↔Boss）：不分摊到队伍，单体直算直扣目标将领个人血（走原死亡流程）；
 *   ② 普通军队/士兵 → 将领：只要目标将领还有存活的队伍士兵，伤害全部由队伍士兵分摊承受，将领本人不扣血；
 *      当将领已无存活队伍士兵（亲卫/队伍已打光）时，军队才能直接伤害将领本人；
 * - 编组时 Boss/将领优先成池（NpcSquadSystem），同阵营成员优先补入其成员池；
 *   Boss/将领本人不进普通士兵共享 HP 池均血与阈值减员；
 * - Boss/将领 → 军阵：单次伤害按池平摊；
 * - Boss/将领永远不触发满伤处决（该设定已废弃）。
 */
import {
  resolveFormationPool,
  getFormationPoolMembers,
  resolveMemberUnitClass,
  accumulateFormationBreak,
  isFormationBroken,
  FORMATION_BREAK_BASE_GAIN
} from './FormationPool.js';
import { BATTLE_REPORT_MILESTONES } from './BattleReportSystem.js';

/** 冲阵反伤：目标池每名成员折算的反冲伤害（经攻方池平摊）。 */
const FORMATION_CHARGE_COUNTER_PER_MEMBER = 3;

/**
 * P43 区块攻防范围与单次伤害上限（2026-12-31 用户拍板）：
 * - 攻防虽以区块组织，但只对「攻击范围内」的目标造成伤害，不能把远处的敌人瞬灭；
 * - 抑制单次区块爆发过大伤害：射程内再多成员也不按全人数 × 满伤倾泻，而按有效出力上限折算。
 */
/** 攻方射程外沿容差（px）：替代原 +80 的大容差，避免射程外几排成员跟着开火。 */
export const FORMATION_RANGE_TOLERANCE = 20;
/** 近战区块单次出手最多折算的有效出力人数（冷兵器接触面限制，非 25/50 人同时满伤）。 */
export const MELEE_MAX_STRIKE_ATTACKERS = 5;
/** 弓兵/远程区块单次齐射最多折算的有效箭矢份数（限制一轮齐射总伤害）。 */
export const RANGED_MAX_STRIKE_ATTACKERS = 6;
/** 近战交锋影响半径（px，以被攻击目标位置为中心）：半径外守方成员不掉血、不减员。 */
export const MELEE_IMPACT_RADIUS = 72;
/** 远程箭矢落点影响半径（px，以目标落点为中心）：落点圈外守方成员不吃本轮齐射。 */
export const RANGED_IMPACT_RADIUS = 96;
/** interceptDamage 普通单体伤害打入军阵池时的默认波及半径（px）；技能显式传 areaRadius 时按 areaRadius。 */
export const SINGLE_HIT_IMPACT_RADIUS = 40;

function isRangedAttack(attacker) {
  return resolveMemberUnitClass(attacker) === 'ranged';
}

function filterMembersInRadius(members, center, radius) {
  const list = Array.isArray(members) ? members : [];
  if (!center || !Number.isFinite(Number(center.x)) || !Number.isFinite(Number(center.y))) return list.slice();
  const r = Math.max(0, Number(radius) || 0);
  const r2 = r * r;
  const cx = Number(center.x);
  const cy = Number(center.y);
  const out = [];
  for (let index = 0; index < list.length; index += 1) {
    const m = list[index];
    const pos = m?.getComponent?.('transform')?.position;
    if (!pos) continue;
    const dx = Number(pos.x) - cx;
    const dy = Number(pos.y) - cy;
    if (dx * dx + dy * dy <= r2) out.push(m);
  }
  return out;
}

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
    const ranged = isRangedAttack(attacker);
    // 出伤成员必须自身在真实射程内才出力：射程外（含 +20px 小容差之外）的成员不计入攻击，杜绝隔空开火。
    const targetPos = target.getComponent?.('transform')?.position || null;
    let engagedMembers = allAlive;
    if (targetPos) {
      const baseRange = Number(combat.attackRange) || 40;
      engagedMembers = [];
      for (let index = 0; index < allAlive.length; index += 1) {
        const member = allAlive[index];
        const memberPos = member.getComponent?.('transform')?.position;
        if (!memberPos) continue;
        const memberCombat = member.getComponent?.('combat');
        const reach = (Number(memberCombat?.attackRange) || baseRange) + FORMATION_RANGE_TOLERANCE;
        const dx = Number(memberPos.x) - Number(targetPos.x);
        const dy = Number(memberPos.y) - Number(targetPos.y);
        if (dx * dx + dy * dy <= reach * reach) engagedMembers.push(member);
      }
    }
    const attackerCount = engagedMembers.length;
    // 单次区块伤害上限：射程内成员再多也只按有效出力上限折算伤害（近战接触面 / 弓兵有效箭数上限）
    const maxStrikeAttackers = ranged ? RANGED_MAX_STRIKE_ATTACKERS : MELEE_MAX_STRIKE_ATTACKERS;
    const effectiveAttackerCount = Math.min(attackerCount, maxStrikeAttackers);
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

    // 1) 军阵 → Boss/将领：按有效出力上限折算后由 Boss/将领方士兵分摊（P42 护主规则不变）
    if (isCommanderLike(target)) {
      this._attackCommanderSide(engagedMembers, attacker, effectiveAttackerCount, target, attackType);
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
    // 2) 军阵 → 军阵：仍按区块组织与共享 HP 结算，但只有「本次攻击影响范围内」的守方成员承伤
    if (target.npcSquadId) {
      const targetPoolInfo = resolveFormationPool(target);
      const targetMembers = getAliveMembers(getFormationPoolMembers(targetPoolInfo));
      if (targetMembers.length > 0) {
        const impactRadius = ranged ? RANGED_IMPACT_RADIUS : MELEE_IMPACT_RADIUS;
        const impactPoint = targetPos || targetMembers[0]?.getComponent?.('transform')?.position || null;
        let hitMembers = filterMembersInRadius(targetMembers, impactPoint, impactRadius);
        if (hitMembers.length === 0 && target.isDead !== true && target.isDying !== true) hitMembers = [target];
        const perAttackerDamage = Math.max(0, Number(cs.calculateDamage?.(attacker, target)) || 0);
        // 单次伤害硬顶：除有效人数上限外，单次区块攻击总伤害不超过范围内承伤者的总 HP（不会溢出鞭尸扩大减员）
        const totalDamage = Math.min(
          perAttackerDamage * effectiveAttackerCount,
          hitMembers.reduce((sum, m) => sum + Math.max(0, Number(m.getComponent?.('stats')?.hp) || 0), 0)
        );
        if (totalDamage > 0 && hitMembers.length > 0) {
          this.applyFormationPoolDamage(hitMembers, totalDamage, {
            sourceEntity: attacker,
            damageType: attackType,
            displayTarget: target,
            impactPoint
          });
        }
        // 陷阵：破阵值累积（按实际接敌人数 attackerCount 计冲阵权重）+ 攻方池反冲（反冲也只在攻方出力者范围内）
        if (this.isFormationBreaker(attacker)) {
          this._applyChargeImpact({
            attackerRep: attacker,
            attackerPoolMembers: engagedMembers,
            attackerCount,
            targetInfo: targetPoolInfo,
            targetMembers: hitMembers,
            targetRep: target,
            attackType
          });
        }
        return true;
      }
    }
    // 3) 军阵 → 非军阵单体（中立生物等）：同样按有效出力上限折算伤害
    const perDamage = Math.max(0, Number(cs.calculateDamage?.(attacker, target)) || 0);
    if (perDamage > 0) {
      cs.applyDamage?.(target, Math.max(1, Math.round(perDamage * effectiveAttackerCount)), null, attackType, {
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
    const totalDamage = Math.max(0, Number(damage) || 0);
    if (totalDamage <= 0) return null;
    // P42：Boss/将领承伤门控——军队/普通士兵无法直接点杀有队伍的将领，伤害分摊到其队伍士兵；
    // 只有攻击者是将领/玩家（或系统/剧情无攻击者伤害）且非同一人才直算将领个人血。
    if (isCommanderLike(target)) {
      const source = context?.sourceEntity || null;
      if (!source || source === target || isCommanderLike(source)) return null;
      const troops = this.resolveCommanderTroopMembers(target);
      if (troops.length === 0) return null;
      const applied = this.applyFormationPoolDamage(troops, totalDamage, {
        sourceEntity: source,
        damageType,
        displayTarget: target,
        suppressDamageNumber: context.suppressDamageNumber === true
      });
      return {
        target,
        sourceEntity: source,
        sourceEntityId: source?.id || null,
        attackKind: context.attackKind || 'unknown',
        requestedDamage: totalDamage,
        appliedDamage: applied,
        damageType,
        hpBefore: null,
        hpAfter: null,
        isDead: false,
        intercepted: true,
        formationSplit: true,
        commanderGuarded: true
      };
    }
    if (!target.npcSquadId) return null;
    // 真实精确单体命中（玩家/玩家操控将领的箭矢 attackKind:'ranged'、刀光 attackKind:'melee'，或显式 singleTarget）：
    // 弹道/近战碰撞已经精确命中了这一人，直接返回 null 走原生单体结算——只扣该目标血，不摊给周围 40px 同伴均血。
    if (context?.singleTarget === true || context?.attackKind === 'ranged' || context?.attackKind === 'melee') return null;
    const poolInfo = resolveFormationPool(target);
    if (!poolInfo) return null;
    const allMembers = getAliveMembers(getFormationPoolMembers(poolInfo));
    if (allMembers.length === 0) return null;
    // P43：非精确单体标记的外部 AOE/溅射伤害打入军阵池时，只波及受击点周围半径内的成员，不再均摊给全池远处队友
    const impactCenter = context.impactPoint || target.getComponent?.('transform')?.position || null;
    const impactRadius = Number(context.areaRadius) > 0 ? Number(context.areaRadius) : SINGLE_HIT_IMPACT_RADIUS;
    let hitMembers = filterMembersInRadius(allMembers, impactCenter, impactRadius);
    if (hitMembers.length === 0) hitMembers = [target];
    const applied = this.applyFormationPoolDamage(hitMembers, totalDamage, {
      sourceEntity: context.sourceEntity || null,
      damageType,
      displayTarget: target,
      impactPoint: impactCenter,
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
        targetMembers: hitMembers,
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
   * 共享 HP 池伤害平摊 + 阈值渐进减员（仅作用于传入的承伤成员列表，调用方已按攻击影响范围筛选）：
   * - 伤害扣这批成员的总 HP（不在列表内的远处池成员 HP 完全不变）；
   * - 减员时若提供 options.impactPoint 则优先击杀离受击点最近的成员（哪挨打倒哪），同距回退外圈/前排槽位优先级；
   *   阵破时旗手保护失效优先带走旗手，未阵破旗手最后倒；
   * - 幸存成员 stats.hp 仅在列表内同步为池均摊后的同血量，不影响范围外成员。
   * @returns {number} 实际计入池的伤害
   */
  applyFormationPoolDamage(members, totalDamage, options = {}) {
    // Boss/将领不进入普通士兵共享 HP 池均血与阈值减员：军队伤害由队伍士兵分摊；
    // 将领对将领的直接伤害不经本函数（走单体结算直扣目标将领个人血）。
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
      const killNow = Date.now();
      const ip = options.impactPoint;
      const hasImpactPoint = Boolean(ip && Number.isFinite(Number(ip.x)) && Number.isFinite(Number(ip.y)));
      const distanceSq = entity => {
        const pos = entity?.getComponent?.('transform')?.position;
        if (!pos) return 0;
        const dx = Number(pos.x) - Number(ip.x);
        const dy = Number(pos.y) - Number(ip.y);
        return dx * dx + dy * dy;
      };
      const sorted = list.slice().sort((left, right) => {
        // 旗手特殊优先级（±1e9：阵破优先带走、未阵破最后倒）优先于位置距离
        const lp = this._killPriority(left, killNow);
        const rp = this._killPriority(right, killNow);
        if (Math.abs(lp) === 1e9 || Math.abs(rp) === 1e9) return rp - lp;
        if (hasImpactPoint) {
          const d = distanceSq(left) - distanceSq(right);
          if (d !== 0) return d; // 离受击点越近越先倒（升序）
        }
        return rp - lp;
      });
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

  /**
   * 军阵 → Boss/将领（P42）：将领还有存活队伍士兵时，伤害由队伍士兵分摊承受（将领本人不掉血）；
   * 仅当目标已无队伍士兵时，伤害才直接结算到将领本人。
   */
  _attackCommanderSide(poolMembers, attackerRep, attackerCount, target, attackType) {
    const cs = this.combatSystem;
    if (!cs?.applyDamage) return;
    this._ensureRealtimeSession();
    const troops = this.resolveCommanderTroopMembers(target);
    if (troops.length > 0) {
      const count = troops.length;
      let totalApplied = 0;
      let killedCount = 0;
      for (let index = 0; index < count; index += 1) {
        const member = troops[index];
        // 每名士兵按自身防御/护甲计算后均摊总输出：calc(攻方代表, 士兵) × 攻方池人数 ÷ 存活士兵数
        const perMemberDamage = Math.max(0, Number(cs.calculateDamage?.(attackerRep, member)) || 0);
        const damage = Math.max(0, perMemberDamage * attackerCount / count);
        if (damage <= 0) continue;
        const hpBefore = Math.max(0, Number(getStats(member)?.hp) || 0);
        cs.applyDamage(member, damage, null, attackType, {
          sourceEntity: attackerRep,
          formationBypass: true,
          formationSplit: true,
          suppressDamageNumber: true
        });
        const stats = getStats(member);
        const hpAfter = Math.max(0, Number(stats?.hp) || 0);
        totalApplied += Math.min(hpBefore, Math.max(0, hpBefore - hpAfter) || damage);
        if (member.isDead === true || hpAfter <= 0) killedCount += 1;
      }
      if (cs.showDamageNumber && totalApplied > 0) {
        const pos = getTransform(target)?.position;
        if (pos) cs.showDamageNumber(pos, Math.round(totalApplied), attackType || null);
      }
      if (killedCount > 0 && this.hudSink?.notifyFormationDamage) {
        const pos = getTransform(target)?.position || { x: 0, y: 0 };
        this.hudSink.notifyFormationDamage({
          x: pos.x,
          y: pos.y,
          damage: totalApplied,
          killedCount,
          killedPositions: [],
          aliveCount: troops.filter(m => m.isDead !== true).length,
          capacity: count,
          damageType: attackType || null,
          target
        });
      }
      return;
    }
    // 已无队伍士兵分摊：伤害直打将领本人
    const perDamage = Math.max(0, Number(cs.calculateDamage?.(attackerRep, target)) || 0);
    const totalDamage = perDamage * Math.max(1, Number(attackerCount) || 1);
    if (totalDamage <= 0) return;
    cs.applyDamage(target, totalDamage, null, attackType, {
      sourceEntity: attackerRep,
      formationBypass: true,
      formationSplit: true
    });
  }

  /**
   * 解析将领/Boss 的「队伍士兵」池（不含将领/玩家本人）：
   * 取当前有效人数壳（未破的屯/队/什/伍壳）或所在小队里的存活非将领成员；没有存活士兵返回空数组。
   */
  resolveCommanderTroopMembers(target) {
    if (!target) return [];
    const out = [];
    const seen = new Set();
    const add = entity => {
      if (!entity || entity === target || seen.has(entity) || isCommanderLike(entity)) return;
      if (entity.isDead === true || entity.isDying === true) return;
      const stats = getStats(entity);
      if (stats && Number(stats.hp) <= 0) return;
      seen.add(entity);
      out.push(entity);
    };
    const poolInfo = resolveFormationPool(target);
    if (poolInfo) {
      const members = getFormationPoolMembers(poolInfo);
      for (let index = 0; index < members.length; index += 1) add(members[index]);
    }
    if (out.length === 0 && target.npcSquad) {
      const local = Array.isArray(target.npcSquad.alive) && target.npcSquad.alive.length > 0
        ? target.npcSquad.alive
        : (target.npcSquad.members || []);
      for (let index = 0; index < local.length; index += 1) add(local[index]);
    }
    return out;
  }

  /**
   * 解析 Boss/将领方编制规模（本人 + 所在编制存活成员，供破阵权重/规模折算使用）：
   * 仅当壳全部破散、成员被转为无壳单兵（npcSquad=null）时才只剩本人。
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
    } else if (target?.npcSquad && !isFormationBroken(target.npcSquad)) {
      const fallbackMembers = target.npcSquad.alive || target.npcSquad.members || [];
      for (let index = 0; index < fallbackMembers.length; index += 1) add(fallbackMembers[index]);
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
