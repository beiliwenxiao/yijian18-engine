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

import { Logger } from '../core/Logger.js';
import { isRearTargetLocked } from './FormationTargetRules.js';
import { setTimeoutFn } from '../core/Timers.js';
import { fxRng } from './CombatDamageResolver.js';

// 8 向朝向 → 单位向量（与 sprite.direction 字符串一致，格挡判定与盾牌半球遮罩共用）
export const FACING_VECTORS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 }),
  'up-left': Object.freeze({ x: -Math.SQRT1_2, y: -Math.SQRT1_2 }),
  'up-right': Object.freeze({ x: Math.SQRT1_2, y: -Math.SQRT1_2 }),
  'down-left': Object.freeze({ x: -Math.SQRT1_2, y: Math.SQRT1_2 }),
  'down-right': Object.freeze({ x: Math.SQRT1_2, y: Math.SQRT1_2 })
});
export const DEFAULT_FACING = FACING_VECTORS.right;
export const RAGE_START = 40;

/**
 * CombatAttackResolver - 近战普攻执行与近战位移结算（B3-11 从 CombatSystem 抽出的普攻层）。
 *
 * 覆盖：普通攻击出手判定与伤害落地触发、弹药消耗、受击后仰与击飞反应、突进/扑击路径位移与落地扑击、
 * 击飞位移弹道推进、扑击击退消耗与普攻文案。
 * 宿主状态与外部服务仍归 CombatSystem：本类通过注入的 `combat` 引用读写其字段并调回既有方法，
 * 方法间互调经 `combat` 走回 CombatSystem（保留外部 spy 语义），
 * CombatSystem 保留同名方法薄委托以兼容既有调用方与测试。
 */
export class CombatAttackResolver {
  /** @param {CombatSystem} combat 战斗系统宿主 */
  constructor(combat) {
    this.combat = combat;
  }

  /**
   * 执行攻击
   * @param {Entity} attacker - 攻击者
   * @param {Entity} target - 目标
   * @param {number} currentTime - 当前时间（毫秒）
   */
  performAttack(attacker, target, currentTime) {
    const __combat = this.combat;
    const combat = attacker.getComponent('combat');
    const sprite = attacker.getComponent('sprite');
    const attackerTransform = attacker.getComponent('transform');
    const targetTransform = target.getComponent('transform');

    if (!combat) return;

    // 模块 17：未阵破时不可直接攻击敌方后排（远程/后勤/主将大旗）
    if (isRearTargetLocked(attacker, target, __combat.formationCombat?.npcSquadSystem || null)) return;

    // 军阵池化战斗（模块 16）：军阵成员按有效池聚合出伤/平摊，不再逐兵单体结算
    if (__combat.formationCombat?.tryFormationAttack?.(attacker, target, currentTime)) return;

    // 扑击冲刺进行中（预警已结束、本体还在位移）：等落地后再结算（update 每帧推进）
    const pendingDash = __combat.attackDashes.get(attacker.id);
    if (pendingDash && !pendingDash.landed) return;

    // Boss 攻击预警（telegraph）：aiProfile.telegraph.windupMs > 0 的敌人攻击前先展示
    // 攻击范围虚线圈（与玩家技能瞄准同款 2.5D 虚线），前摇结束且目标仍在圈内才结算——
    // 「先看见范围，再挨打」，跑出圈即躲开。普通怪 windupMs 0/未配置 = 现行为不变。
    // 扑击落地（pendingDash.landed）后跳过预警重建，直接走下方结算（伤害+击退）。
    const telegraphWindupMs = Number(attacker.aiProfile?.telegraph?.windupMs) > 0
      ? Number(attacker.aiProfile.telegraph.windupMs) : 0;
    if (telegraphWindupMs > 0 && attacker.type === 'enemy' && targetTransform && !pendingDash?.landed) {
      const telegraphNow = __combat.now();
      const existingTelegraph = __combat.attackTelegraphs.get(attacker.id);
      if (!existingTelegraph) {
        const telegraphConfig = attacker.aiProfile?.telegraph || {};
        __combat.attackTelegraphs.set(attacker.id, {
          startedAt: telegraphNow,
          windupMs: telegraphWindupMs,
          radius: combat.attackRange,
          // 形状：circle（默认，攻击范围圆）| path（朝目标的矩形扑击/冲刺框）
          shape: telegraphConfig.shape === 'path' ? 'path' : 'circle',
          pathLength: Number(telegraphConfig.pathLength) > 0 ? Number(telegraphConfig.pathLength) : 160,
          pathWidth: Number(telegraphConfig.pathWidth) > 0 ? Number(telegraphConfig.pathWidth) : 64,
          // 撞击击飞距离区间（px）：未配置回退 30~50
          knockbackMin: Number(telegraphConfig.knockbackDistance?.min) > 0
            ? Number(telegraphConfig.knockbackDistance.min) : 30,
          knockbackMax: Number(telegraphConfig.knockbackDistance?.max) > 0
            ? Number(telegraphConfig.knockbackDistance.max) : 50,
          attackerRef: attacker,
          targetRef: target,
          name: attacker.name || '攻击'
        });
        return;
      }
      if (telegraphNow - existingTelegraph.startedAt < existingTelegraph.windupMs) return; // 前摇进行中（幂等）
      __combat.attackTelegraphs.delete(attacker.id);
      // 前摇结束：目标跑出攻击范围则本次攻击落空（不推进冷却，AI 重新走预警循环）。
      // path 形（扑击/冲刺）的预警框视觉长度为 max(attackRange, pathLength)，
      // 结算判定必须与视觉一致——玩家看见的框就是危险区，跑出框才算躲开。
      const telegraphReach = existingTelegraph.shape === 'path'
        ? Math.max(combat.attackRange, existingTelegraph.pathLength)
        : combat.attackRange;
      const telegraphDistance = Math.hypot(
        targetTransform.position.x - attackerTransform.position.x,
        targetTransform.position.y - attackerTransform.position.y
      );
      if (telegraphDistance > telegraphReach) return;

      // 扑击冲刺（仅 path 形）：预警结束先向目标方向冲刺位移（update 每帧插值），
      // 落地后 AI 下一次决策再走正常结算（伤害+击退）——冲刺期间玩家跑开则扑空。
      if (existingTelegraph.shape === 'path'
        && __combat._beginAttackDash(attacker, target, attackerTransform, targetTransform, existingTelegraph)) {
        return;
      }
    }

    // 检查敌人攻击是否被格挡（M4 格挡减伤：格挡由完全免疫改为按盾牌品质折算减伤）
    let blockedMultiplier = 1;
    if (attacker.type === 'enemy' && target.type === 'player') {
      // 主动格挡检查（优先级最高）：只挡角色面向正前方的盾牌半球（几何与遮罩同源）
      const now = __combat.now();
      if (__combat._activeBlock.active && (now - __combat._activeBlock.startTime < __combat._activeBlock.duration)
        && __combat._isAttackBlockedByShield(attacker)) {
        // 主动格挡生效：被格挡的攻击按减伤率结算（不再完全免疫）
        blockedMultiplier = 1 - __combat._resolveBlockReduction();
        if (targetTransform && __combat.floatingTextManager) {
          __combat.floatingTextManager.addText(
            targetTransform.position.x,
            targetTransform.position.y - 60,
            '格挡！',
            '#00ffff'
          );
        }
      }
      // 主动格挡超时自动结束
      if (__combat._activeBlock.active && (now - __combat._activeBlock.startTime >= __combat._activeBlock.duration)) {
        __combat._setBlockActive(false);
      }

      // 检查玩家武器是否眩晕（无法格挡）
      if (__combat.weaponRenderer && __combat.weaponRenderer.stunned.active) {
        Logger.log(`${attacker.name || attacker.id} 的攻击命中！玩家武器眩晕中，无法格挡`);
        // 武器眩晕，无法格挡，继续正常攻击流程
      } else if (blockedMultiplier === 1) {
        // 武器未眩晕且未主动格挡，检查是否有格挡标记
        const blockInfo = __combat.blockedAttacks.get(attacker.id);
        if (blockInfo && blockInfo.blocked) {
          // 攻击被格挡标记命中：按减伤率结算（格挡只生效一次）
          Logger.log(`${attacker.name || attacker.id} 的攻击被格挡！`);
          blockedMultiplier = 1 - __combat._resolveBlockReduction();
          if (targetTransform && __combat.floatingTextManager) {
            __combat.floatingTextManager.addText(
              targetTransform.position.x,
              targetTransform.position.y - 60,
              '格挡！',
              '#00ffff'
            );
          }
          __combat.blockedAttacks.delete(attacker.id);
        }
      }
    }
    
    // 执行攻击（更新冷却时间）
    if (combat.attack(currentTime)) {
      // P16：箭矢消耗——声明 ammo 的武器每次出手扣弹；不足则本次攻击不结算（冷却已推进，防卡死）。
      // 未声明 ammo 的旧武器/旧怪恒 skipped，零回归。
      const ammo = __combat._consumeAttackAmmo(attacker);
      if (ammo && ammo.ok !== true) {
        __combat._logThrottled(`${attacker.name || attacker.id} 箭矢不足，本次攻击不结算`);
        return;
      }
      // 播放攻击动画
      if (sprite) {
        sprite.playAnimation('attack');
        
        // 攻击动画结束后恢复待机动画
        setTimeoutFn(() => {
          if (sprite.currentAnimation === 'attack') {
            sprite.playAnimation('idle');
          }
        }, 300); // 假设攻击动画持续300ms
      }
      
      // 如果是敌人攻击，触发敌人武器动画
      if (attacker.type === 'enemy' && __combat.enemyWeaponRenderer && attackerTransform && targetTransform) {
        __combat._logThrottled(`[敌人攻击] 触发武器动画: ${attacker.id}`);
        __combat.enemyWeaponRenderer.startAttack(attacker, targetTransform.position);
      }
      
      // 创建攻击特效
      if (__combat.skillEffects && attackerTransform) {
        __combat.skillEffects.createSkillEffect('basic_attack', attackerTransform.position);
      }
      
      // 计算并应用伤害（传入攻击类型）；M4 格挡减伤乘数（被格挡的攻击按品质折算）
      const damage = Math.max(1, Math.round(__combat.calculateDamage(attacker, target) * blockedMultiplier));
      const attackType = __combat.getAttackText(attacker);
      __combat.applyDamage(target, damage, null, attackType, { sourceEntity: attacker });

      // P17：出手扣耐久（仅声明耐久配置的装备会真正扣减；旧装备零变化）
      __combat.equipmentSystem?.consumeDurability?.(attacker, 'use');

      // 玩家被敌人近战/撕咬命中：轻微后仰反馈（闪避/跳跃/已有击飞时自动跳过）
      if (attacker.type === 'enemy') __combat._applyPlayerHitReaction(attacker, target);

      // 冲撞击退已在冲刺落地瞬间生效（_pounceTargetOnLanding），这里仅清理条目
      __combat._consumePounceKnockback(attacker.id);

      __combat._logThrottled(`${attacker.name || attacker.id} 攻击 ${target.name || target.id}，造成 ${damage} 点伤害`);
    }
  }

  /**
   * P16：出手前扣减弹药。
   * 仅在武器声明 `ammo` 时生效（玩家从背包扣、NPC 从 ammoCount 扣）；
   * 返回 null 表示「未配置弹药」（旧武器/旧怪零变化），返回 ok=false 表示无弹。
   * @param {Entity} attacker
   * @returns {{ok:boolean, skipped?:boolean, code?:string}|null}
   */
  _consumeAttackAmmo(attacker) {
    const combat = this.combat;
    const ammoService = combat.ammoService;
    if (!ammoService?.peek) return null;
    const probe = ammoService.peek(attacker);
    if (probe?.configured !== true) return null;
    if (probe.ok !== true) return probe;
    combat._ammoSequence = (combat._ammoSequence || 0) + 1;
    return ammoService.consume(attacker, `ammo:${attacker.id}:${combat._ammoSequence}`);
  }

  /**
   * 玩家受击反馈（被敌人近战/撕咬命中）：朝受击方向轻微后仰——
   * 极短位移 + 滑行期间抑制自身移动（读作「被打得一晃」），不是击飞。
   * 约束：
   *  ①不打断闪避——闪避位移优先级更高，闪避中跳过；
   *  ②不与既有击飞/冲撞叠加——已有滑行条目时跳过，避免位移翻倍；
   *  ③不累积成「被怪锁住」——两次触发至少间隔 cooldownMs，单次仅 durationMs，
   *    且攻击/闪避的输入状态不被消费，停顿结束后立即可动。
   * @param {Entity} attacker - 攻击者（敌人）
   * @param {Entity} target - 受击者
   * @returns {boolean} 是否触发了后仰
   */
  _applyPlayerHitReaction(attacker, target) {
    const combat = this.combat;
    if (!combat.playerEntity || target !== combat.playerEntity) return false;
    if (target.isDead || target.isDying) return false;
    if (target._jumping === true) return false; // 跳跃位移由 JumpSystem 接管
    if (combat.dodgeSystem?.isDodging?.(target) === true) return false; // 闪避中不打断
    if (combat.knockbackFlights.has(target.id)) return false; // 不叠加强位移（如狼王冲撞）

    const reaction = combat.playerHitReaction;
    const now = combat.now();
    if (now - combat._lastPlayerHitReactionAt < reaction.cooldownMs) return false;

    const targetTransform = target.getComponent('transform');
    const attackerTransform = attacker?.getComponent?.('transform');
    if (!targetTransform || !attackerTransform) return false;

    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dy = targetTransform.position.y - attackerTransform.position.y;
    const dist = Math.hypot(dx, dy);
    // 几乎重叠时受击方向不可信，跳过而不是硬塞一个假方向
    if (dist < 1) return false;

    combat._lastPlayerHitReactionAt = now;
    combat.applyKnockbackFlight(
      target, { x: dx / dist, y: dy / dist }, reaction.distance, reaction.durationMs
    );
    // 标记为「受击后仰」滑行：玩家随后按闪避时立即让位（见 _updateKnockbackFlights）
    const flight = combat.knockbackFlights.get(target.id);
    if (flight) flight.hitReaction = true;
    return true;
  }

  /**
   * 发起扑击冲刺：预警（path 形）结束后敌人向目标方向快速位移。
   * 由 update 每帧插值推进；冲刺期间清零移动速度避免移动系统干扰。
   * @returns {boolean} true = 已进入冲刺（调用方应 return 等落地后结算）
   */
  _beginAttackDash(attacker, target, attackerTransform, targetTransform, telegraph) {
    const combat = this.combat;
    if (combat.attackDashes.has(attacker.id)) return true; // 已在进行（update 负责完成）
    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dy = targetTransform.position.y - attackerTransform.position.y;
    const dist = Math.hypot(dx, dy) || 1;
    const length = Math.min(Number(telegraph.pathLength) || 0, dist);
    if (length < 24) return false; // 距离很近，原地结算即可
    // 播放攻击动画（冲刺即扑击动作）
    const sprite = attacker.getComponent('sprite');
    if (sprite) sprite.playAnimation('attack');
    combat.attackDashes.set(attacker.id, {
      attackerRef: attacker,
      targetRef: target,
      startX: attackerTransform.position.x,
      startY: attackerTransform.position.y,
      endX: attackerTransform.position.x + (dx / dist) * length,
      endY: attackerTransform.position.y + (dy / dist) * length,
      startedAt: combat.now(),
      duration: 160,
      pathWidth: Number(telegraph.pathWidth) || 72,
      knockbackMin: Number(telegraph.knockbackMin) > 0 ? Number(telegraph.knockbackMin) : 30,
      knockbackMax: Number(telegraph.knockbackMax) > 0 ? Number(telegraph.knockbackMax) : 50,
      landed: false,
      landedAt: 0
    });
    return true;
  }

  /** update 每帧推进扑击冲刺：位置插值 + 冲刺中清零移动速度 + 落地/超时回收 */
  _updateAttackDashes() {
    const combat = this.combat;
    if (combat.attackDashes.size === 0) return;
    const now = combat.now();
    for (const [attackerId, dash] of combat.attackDashes) {
      const transform = dash.attackerRef?.getComponent?.('transform');
      if (!transform) { combat.attackDashes.delete(attackerId); continue; }
      const progress = Math.min(1, (now - dash.startedAt) / dash.duration);
      if (progress < 1) {
        // 冲刺中：插值位移（ease-in 加速扑击感）并抑制移动系统
        const ease = progress * progress;
        transform.position.x = dash.startX + (dash.endX - dash.startX) * ease;
        transform.position.y = dash.startY + (dash.endY - dash.startY) * ease;
        const movement = dash.attackerRef.getComponent?.('movement');
        if (movement) { movement.velocity.x = 0; movement.velocity.y = 0; }
        continue;
      }
      if (!dash.landed) {
        // 落地：钉在终点并立即把范围内目标撞开（不等 AI 下一次决策——
        // 否则玩家会先停顿最多 0.3s 才被弹开）。条目保留给 AI 结算咬击伤害。
        transform.position.x = dash.endX;
        transform.position.y = dash.endY;
        dash.landed = true;
        dash.landedAt = now;
        combat._pounceTargetOnLanding(dash);
        continue;
      }
      // 落地后超时未结算（玩家跑出攻击范围，AI 不再发起）：扑空回收
      if (now - dash.landedAt > 800) combat.attackDashes.delete(attackerId);
    }
  }

  /**
   * 冲撞落地瞬间：目标若仍在撞圈内（以扑击框宽为判定半径），立即结算伤害并沿
   * 冲击方向撞开。伤害与击退都在落地瞬间生效——此前设计由落地后的下一次咬击
   * 结算，但击退（100~200px）必然把目标推出攻击范围，咬击永远追不上，
   * 冲撞会变成零伤害。
   */
  _pounceTargetOnLanding(dash) {
    const combat = this.combat;
    const target = dash.targetRef;
    const targetTransform = target?.getComponent?.('transform');
    const attackerTransform = dash.attackerRef?.getComponent?.('transform');
    if (!targetTransform || !attackerTransform) return;
    if (target.isDead || target.isDying || target.isSoulState) return;
    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dy = targetTransform.position.y - attackerTransform.position.y;
    const dist = Math.hypot(dx, dy) || 1;
    const hitRadius = Number(dash.pathWidth) > 0 ? Number(dash.pathWidth) : 72;
    if (dist > hitRadius) return; // 玩家已跑开：扑空不撞
    dash.pounced = true;
    // 冲撞伤害：命中即结算（与咬击同一伤害公式），之后照常进入攻击冷却节奏
    const damage = combat.calculateDamage(dash.attackerRef, target);
    combat.applyDamage(target, damage, null, combat.getAttackText(dash.attackerRef), { sourceEntity: dash.attackerRef });
    // 击飞距离（px，随机）：telegraph.knockbackDistance 配置优先（狼王撞击 100~200），
    // 未配置回退 30~50；带弹飞滑行过程，而非瞬移式击退。
    // 滑行时长随距离略增，远距离击飞保持「被撞飞」观感而非瞬移。
    const kbMin = Number(dash.knockbackMin) > 0 ? Number(dash.knockbackMin) : 30;
    const kbMax = Math.max(kbMin, Number(dash.knockbackMax) > 0 ? Number(dash.knockbackMax) : 50);
    const flightDistance = kbMin + fxRng.next() * (kbMax - kbMin);
    combat.applyKnockbackFlight(
      target,
      { x: dx / dist, y: dy / dist },
      flightDistance,
      Math.max(160, Math.round(flightDistance * 1.1))
    );
  }

  /**
   * 击飞：目标在 duration 内沿方向滑行 distance 像素（ease-out 先快后慢），
   * 期间抑制自身移动——「被撞飞」的观感，区别于 applyKnockback 的瞬移。
   */
  applyKnockbackFlight(target, direction, distance, duration = 160) {
    const combat = this.combat;
    const transform = target?.getComponent?.('transform');
    if (!transform || !Number.isFinite(direction?.x) || !Number.isFinite(direction?.y)) return;
    combat.knockbackFlights.set(target.id, {
      entityRef: target,
      startX: transform.position.x,
      startY: transform.position.y,
      endX: transform.position.x + direction.x * distance,
      endY: transform.position.y + direction.y * distance,
      startedAt: combat.now(),
      duration
    });
    // 起飞瞬间在目标位置生成冲击粒子
    combat.applyKnockback(target, { x: 0, y: 0 });
  }

  /** update 每帧推进击飞滑行：ease-out 插值 + 滑行中抑制自身移动 */
  _updateKnockbackFlights() {
    const combat = this.combat;
    if (combat.knockbackFlights.size === 0) return;
    const now = combat.now();
    for (const [entityId, flight] of combat.knockbackFlights) {
      const transform = flight.entityRef?.getComponent?.('transform');
      if (!transform) { combat.knockbackFlights.delete(entityId); continue; }
      // 受击后仰让位闪避：玩家在这 100 多毫秒内按下闪避时立刻取消后仰滑行，
      // 否则两套位移会互相覆盖（闪避输入看起来被打断）。
      if (flight.hitReaction && combat.dodgeSystem?.isDodging?.(flight.entityRef) === true) {
        combat.knockbackFlights.delete(entityId);
        continue;
      }
      const progress = Math.min(1, (now - flight.startedAt) / flight.duration);
      // ease-out：起手最快，随滑行衰减——被撞飞的观感
      const eased = 1 - (1 - progress) * (1 - progress);
      transform.position.x = flight.startX + (flight.endX - flight.startX) * eased;
      transform.position.y = flight.startY + (flight.endY - flight.startY) * eased;
      const movement = flight.entityRef.getComponent?.('movement');
      if (movement && progress < 1) { movement.velocity.x = 0; movement.velocity.y = 0; }
      if (progress >= 1) combat.knockbackFlights.delete(entityId);
    }
  }

  /** 消费扑击条目（AI 落地结算时调用：清状态；撞击击退已在落地瞬间生效） */
  _consumePounceKnockback(attackerId) {
    const combat = this.combat;
    const dash = combat.attackDashes.get(attackerId);
    if (!dash?.landed) return false;
    combat.attackDashes.delete(attackerId);
    return true;
  }

  /**
   * 获取攻击方式文本
   * @param {Entity} attacker - 攻击者
   * @returns {string} 攻击方式文本
   */
  getAttackText(attacker) {
    const combat = this.combat;
    // 根据敌人的templateId或名字判断攻击方式
    const templateId = attacker.templateId || '';
    const name = attacker.name || '';
    
    // 野狗用咬的
    if (templateId === 'wild_dog' || name.includes('野狗')) {
      return '撕咬';
    }
    
    // 其他敌人用武器攻击
    // 可以根据不同敌人类型返回不同的攻击方式
    if (templateId === 'soldier' || name.includes('士兵')) {
      return '刀砍';
    }
    
    if (templateId === 'bandit' || name.includes('土匪')) {
      return '剑刺';
    }
    
    if (templateId === 'starving' || name.includes('饥民')) {
      return '棍击';
    }
    
    // 默认攻击方式
    return '攻击';
  }
}
