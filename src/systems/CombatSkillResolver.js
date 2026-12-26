/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-26
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { Logger } from '../core/Logger.js';
import { RNG } from '../core/RNG.js';
import { setTimeoutFn } from '../core/Timers.js';
import { isHostileTarget } from '../core/FactionRules.js';
import { resolveSkillArea, isPointInSkillArea } from './SkillArea.js';
import { CombatResolver } from './resolvers/CombatResolver.js';

// 非权威随机：AOE 击飞距离（视觉/表现性波动，结算随机走 CombatSystem.combatRng）
const fxRng = new RNG();

/**
 * CombatSkillResolver - 技能效果求解（B3-11 从 CombatSystem 抽出的技能落地逻辑）。
 *
 * 覆盖：单目标技能效果与冲锋/冲刺撕咬特例、AOE 技能（治疗/寒冰指路径/火焰掌溅射/通用 AOE）、
 * 技能伤害计算（走 CombatResolver 权威结算）与 AOE 形状命中/击飞。
 * 施法者/目标状态仍归 CombatSystem：本类通过注入的 `combat` 引用读写其字段与服务
 * （skillEffects / statusEffectSystem / unitSystem / elementSystem / combatRng / playerEntity /
 * applyDamage / applyHeal / applyBuff / applyEffect / applyKnockbackFlight 等），
 * CombatSystem 保留同名方法转发以兼容既有调用方。
 */
export class CombatSkillResolver {
  /** @param {CombatSystem} combat */
  constructor(combat) {
    this.combat = combat;
  }

  /**
   * 应用技能效果（单目标）
   * @param {Entity} caster - 施法者
   * @param {Entity} target - 目标
   * @param {Object} skill - 技能数据
   * @param {number} currentTime - 当前时间（毫秒）
   */
  applySkillEffects(caster, target, skill, currentTime, entities = []) {
    const combat = this.combat;
    const sprite = caster.getComponent('sprite');
    const casterTransform = caster.getComponent('transform');
    const targetTransform = target ? target.getComponent('transform') : null;

    // 播放技能动画
    if (sprite && skill.animation) {
      sprite.playAnimation(skill.animation);

      // 技能动画结束后恢复待机动画
      setTimeoutFn(() => {
        if (sprite.currentAnimation === skill.animation) {
          sprite.playAnimation('idle');
        }
      }, skill.castTime * 1000 || 500);
    }

    // 特殊技能处理：冲锋
    if (skill.id === 'warrior_charge' && target && targetTransform) {
      // 冲锋技能：快速移动到目标附近
      const casterMovement = caster.getComponent('movement');
      if (casterMovement) {
        // 计算目标附近的位置（保持攻击范围）
        const dx = targetTransform.position.x - casterTransform.position.x;
        const dy = targetTransform.position.y - casterTransform.position.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        if (distance > 0) {
          // 移动到目标前方（保持40像素距离）
          const targetDistance = 40;
          const ratio = (distance - targetDistance) / distance;
          const chargeX = casterTransform.position.x + dx * ratio;
          const chargeY = casterTransform.position.y + dy * ratio;

          // 立即移动到目标位置
          casterTransform.setPosition(chargeX, chargeY);
        }
      }

      // 创建冲锋特效
      if (combat.skillEffects) {
        combat.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetTransform.position);
      }

      // 应用伤害（传入技能名称作为伤害类型）
      const damage = this.calculateSkillDamage(caster, target, skill);
      combat.applyDamage(target, damage, null, skill.name, {
        sourceEntity: caster,
        attackKind: 'skill-melee'
      });
      return;
    }

    // 特殊技能处理：狼王冲刺撕咬 —— 蓄力预警结束后扑至目标附近，对落点范围结算
    if (skill.id === 'wolf_dash_bite' && target && targetTransform) {
      const casterMovement = caster.getComponent('movement');
      if (casterMovement) {
        const dx = targetTransform.position.x - casterTransform.position.x;
        const dy = targetTransform.position.y - casterTransform.position.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance > 0) {
          // 冲到目标身前保持 40px 距离（与 warrior_charge 同位移模式）
          const keepDistance = 40;
          const ratio = Math.max(0, (distance - keepDistance) / distance);
          casterTransform.setPosition(
            casterTransform.position.x + dx * ratio,
            casterTransform.position.y + dy * ratio
          );
        }
      }

      // 冲撞落点特效（从扑击起点到落点）
      if (combat.skillEffects && casterTransform) {
        combat.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetTransform.position);
      }

      // 落点范围结算（敌我判定按施法者相对计算，radius 即预警圈）；
      // 冲撞附带击飞：与普攻扑击同源（aiProfile.telegraph.knockbackDistance，
      // 狼王 100~200px），方向从冲撞者（扑击落定后位置）指向被撞者
      const telegraphKb = caster.aiProfile?.telegraph?.knockbackDistance || {};
      this.applyAOEDamage(caster, targetTransform.position, skill, entities || [], {
        knockback: {
          min: Number(telegraphKb.min) > 0 ? Number(telegraphKb.min) : 30,
          max: Number(telegraphKb.max) > 0 ? Number(telegraphKb.max) : 50,
          fromX: casterTransform.position.x,
          fromY: casterTransform.position.y
        }
      });
      return;
    }

    // 创建技能特效
    if (combat.skillEffects && casterTransform) {
      const targetPos = targetTransform ? targetTransform.position : null;

      // 对于抛射物技能，延迟应用伤害直到命中
      if (skill.type === 'physical' || skill.type === 'magic' || skill.type === 'attack') {
        if (skill.range > 100 && target) {
          // 远程技能，使用抛射物
          combat.skillEffects.createSkillEffect(
            skill.id,
            casterTransform.position,
            targetPos,
            () => {
              // 命中回调（传入技能名称）
              const damage = this.calculateSkillDamage(caster, target, skill);
              combat.applyDamage(target, damage, null, skill.name, {
                sourceEntity: caster,
                attackKind: 'skill-ranged'
              });
            }
          );
          return; // 伤害将在命中时应用
        } else {
          // 近战技能，立即创建特效
          combat.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetPos);
        }
      } else {
        // 非伤害技能
        combat.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetPos);
      }
    }

    // 根据技能类型应用效果（canonical skills 的攻击类别为 'attack'，与旧 'physical'/'magic' 等价处理）
    if (skill.type === 'physical' || skill.type === 'magic' || skill.type === 'attack') {
      // 伤害技能（近战或没有特效系统）（传入技能名称）
      if (target && skill.range <= 100) {
        const damage = this.calculateSkillDamage(caster, target, skill);
        combat.applyDamage(target, damage, null, skill.name, {
          sourceEntity: caster,
          attackKind: 'skill-melee'
        });
      }
    } else if (skill.type === 'heal') {
      // 治疗技能
      const healTarget = target || caster; // 如果没有目标，治疗自己
      combat.applyHeal(healTarget, skill, caster);
    } else if (skill.type === 'buff') {
      // Buff技能
      combat.applyBuff(caster, skill);
    }

    // 应用额外效果
    if (skill.effects && skill.effects.length > 0) {
      for (const effect of skill.effects) {
        combat.applyEffect(caster, target, effect);
      }
    }
  }

  /**
   * 应用AOE技能效果
   * @param {Entity} caster - 施法者
   * @param {Object} targetPos - 目标位置 {x, y}
   * @param {Object} skill - 技能数据
   * @param {number} currentTime - 当前时间（毫秒）
   * @param {Array<Entity>} entities - 实体列表
   */
  applyAOESkillEffects(caster, targetPos, skill, currentTime, entities) {
    const combat = this.combat;
    const sprite = caster.getComponent('sprite');
    const casterTransform = caster.getComponent('transform');

    // 播放技能动画
    if (sprite && skill.animation) {
      sprite.playAnimation(skill.animation);

      setTimeoutFn(() => {
        if (sprite.currentAnimation === skill.animation) {
          sprite.playAnimation('idle');
        }
      }, skill.castTime * 1000 || 500);
    }

    // 治疗类技能统一治疗施法者及半径内非敌对实体，不依赖具体技能 ID。
    if (skill.type === 'heal' || skill.id === 'heal') {
      const radius = Math.max(0, Number(skill.aoeRadius ?? skill.radius) || 0);
      const recipients = [caster];
      for (const entity of entities || []) {
        // 敌我判定统一走 isHostileTarget：施法者的敌对目标不治疗，
        // 友军/同阵营（含敌方治疗者治疗同阵营狼群）按施法者相对计算。
        if (!entity || entity === caster || isHostileTarget(caster, entity)) continue;
        const transform = entity.getComponent?.('transform');
        if (!transform || !casterTransform) continue;
        const distance = Math.hypot(
          transform.position.x - casterTransform.position.x,
          transform.position.y - casterTransform.position.y
        );
        if (distance <= radius) recipients.push(entity);
      }
      for (const recipient of recipients) {
        if (!recipient.getComponent?.('stats')) continue;
        combat.applyHeal(recipient, { healAmount: Number(skill.healAmount) || 0 }, caster);
      }
      if (combat.skillEffects && casterTransform) {
        combat.skillEffects.createSkillEffect('strategist_talisman_water', casterTransform.position);
      }
      return;
    }

    // 特殊处理：寒冰指（路径伤害）
    if (skill.id === 'ice_finger') {
      this.applyLinearPathDamage(caster, targetPos, skill, entities);
      return;
    }

    // 特殊处理：火焰掌/烈焰掌（主伤害 + 溅射；烈焰掌为 5 连发强化版）
    if (skill.id === 'flame_palm' || skill.id === 'inferno_palm') {
      this.applyFlamePalmDamage(caster, targetPos, skill, entities);
      return;
    }

    // 创建技能特效（抛射物飞向目标位置）
    if (combat.skillEffects && casterTransform) {
      // 拷贝施法者位置，避免飞行期间玩家移动导致方向变化
      const castPos = { x: casterTransform.position.x, y: casterTransform.position.y };
      // 如果有抛射物速度，创建飞行特效
      if (skill.projectileSpeed && skill.projectileSpeed > 0) {
        combat.skillEffects.createSkillEffect(
          skill.id,
          castPos,
          targetPos,
          () => {
            // 命中回调：对范围内所有敌人造成伤害
            this.applyAOEDamage(caster, targetPos, skill, entities, this.resolveSkillAoeOptions(caster, skill));
          }
        );
      } else {
        // 立即生效的AOE技能
        combat.skillEffects.createSkillEffect(skill.id, castPos, targetPos);
        this.applyAOEDamage(caster, targetPos, skill, entities, this.resolveSkillAoeOptions(caster, skill));
      }
    } else {
      // 没有特效系统，直接应用伤害
      this.applyAOEDamage(caster, targetPos, skill, entities, this.resolveSkillAoeOptions(caster, skill));
    }
  }

  /**
   * 技能 AOE 附加选项（2026-12-15 T4 天崩地裂）：params.knockbackMin/Max 声明时，
   * 以施法者位置为源点对范围内敌人附加击退飞行（复用狼王冲撞同一机制）。
   * @param {Entity} caster
   * @param {Object} skill - 已解析参数的技能定义
   * @returns {{knockback?:{fromX:number,fromY:number,min:number,max:number}}}
   */
  resolveSkillAoeOptions(caster, skill) {
    const min = Number(skill.knockbackMin);
    const max = Number(skill.knockbackMax);
    if (!(max > 0)) return {};
    const casterTransform = caster?.getComponent?.('transform');
    if (!casterTransform) return {};
    return {
      knockback: {
        fromX: casterTransform.position.x,
        fromY: casterTransform.position.y,
        min: min > 0 ? min : 30,
        max
      }
    };
  }

  /**
   * 应用直线路径伤害（路径 + 终点）- 用于寒冰指等技能
   * @param {Entity} caster - 施法者
   * @param {Object} targetPos - 目标位置
   * @param {Object} skill - 技能数据
   * @param {Array<Entity>} entities - 实体列表
   */
  applyLinearPathDamage(caster, targetPos, skill, entities) {
    const combat = this.combat;
    const casterTransform = caster.getComponent('transform');
    if (!casterTransform) return;

    // 创建特效
    if (combat.skillEffects) {
      combat.skillEffects.createSkillEffect(
        skill.id,
        casterTransform.position,
        targetPos,
        () => {
          // 终点伤害
          this.applyAOEDamage(caster, targetPos, {
            ...skill,
            damageMin: skill.finalDamageMin,
            damageMax: skill.finalDamageMax,
            aoeRadius: 50
          }, entities);
        }
      );
    }

    // 路径伤害检测
    const dx = targetPos.x - casterTransform.position.x;
    const dy = targetPos.y - casterTransform.position.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // 防止除以零
    if (distance < 1) return;

    const dirX = dx / distance;
    const dirY = dy / distance;

    // 检测路径上的敌人（敌我判定按施法者相对计算：玩家施法打敌方，敌方施法打玩家与友军）
    const pathWidth = 30; // 路径宽度
    const enemies = entities.filter(e => isHostileTarget(caster, e));

    for (const enemy of enemies) {
      const enemyTransform = enemy.getComponent('transform');
      if (!enemyTransform) continue;

      // 计算敌人到路径的距离
      const ex = enemyTransform.position.x - casterTransform.position.x;
      const ey = enemyTransform.position.y - casterTransform.position.y;

      // 投影到路径方向
      const projection = ex * dirX + ey * dirY;

      // 如果投影在路径范围内
      if (projection >= 0 && projection <= distance) {
        // 计算垂直距离
        const perpX = ex - projection * dirX;
        const perpY = ey - projection * dirY;
        const perpDist = Math.sqrt(perpX * perpX + perpY * perpY);

        // 如果在路径宽度内，造成路径伤害（传入技能名称+路径标记）
        if (perpDist <= pathWidth) {
          const pathDamage = combat._rngInt(skill.damageMin, skill.damageMax);
          combat.applyDamage(enemy, pathDamage, null, `${skill.name}[路径]`);
        }
      }
    }
  }

  /**
   * 应用火焰掌伤害（主伤害 + 溅射）
   * @param {Entity} caster - 施法者
   * @param {Object} targetPos - 目标位置
   * @param {Object} skill - 技能数据
   * @param {Array<Entity>} entities - 实体列表
   */
  applyFlamePalmDamage(caster, targetPos, skill, entities) {
    const combat = this.combat;
    const casterTransform = caster.getComponent('transform');
    if (!casterTransform) return;

    // 拷贝施法者位置，避免飞行期间玩家移动导致方向变化
    const castPos = { x: casterTransform.position.x, y: casterTransform.position.y };

    // 创建特效
    if (combat.skillEffects) {
      combat.skillEffects.createSkillEffect(
        skill.id,
        castPos,
        targetPos,
        () => {
          // 主火焰伤害
          this.applyAOEDamage(caster, targetPos, skill, entities);

          // 溅射小火焰伤害（敌我判定按施法者相对计算；溅射半径可由技能定义覆盖）
          const splashRadius = Number(skill.splashRadius) > 0 ? Number(skill.splashRadius) : 80;
          const enemies = entities.filter(e => {
            if (!isHostileTarget(caster, e)) return false;

            const transform = e.getComponent('transform');
            if (!transform) return false;

            const dx = transform.position.x - targetPos.x;
            const dy = transform.position.y - targetPos.y;
            const distance = Math.sqrt(dx * dx + dy * dy);

            return distance <= splashRadius;
          });

          // 对每个敌人造成溅射伤害（传入技能名称+溅射标记）
          for (const enemy of enemies) {
            const splashDamage = combat._rngInt(skill.splashDamageMin, skill.splashDamageMax);

            combat.applyDamage(enemy, splashDamage, null, `${skill.name}[溅射]`);
          }
        }
      );
    }
  }

  /**
   * 应用AOE伤害
   * @param {Entity} caster - 施法者
   * @param {Object} centerPos - 中心位置 {x, y}
   * @param {Object} skill - 技能数据
   * @param {Array<Entity>} entities - 实体列表
   * @param {Object} [options] - { knockback: { min, max, fromX, fromY } } 冲撞类 AOE 附带击飞
   */
  applyAOEDamage(caster, centerPos, skill, entities, options = {}) {
    const combat = this.combat;
    // AOE 形状归一化：circle（缺省）/rect/polygon，半径兜底与历史行为一致。
    // M3 谋略/统御/兵势半径派生（resolveAoeRadiusScale）：零属性 = 基准 1.0×，仅作用 circle。
    const area = resolveSkillArea(skill, undefined, { radiusScale: combat._resolveAoeRadiusScale(caster) });

    // 查找范围内的所有敌人（敌我判定按施法者相对计算：玩家 AOE 打敌方阵营，
    // 敌方施法者打玩家与友军；友方守卫 faction friendly 对任何人非敌对）
    const enemies = entities.filter(e => {
      if (!isHostileTarget(caster, e)) return false;

      const transform = e.getComponent('transform');
      if (!transform) return false;

      // 按技能形状判定命中（相对落点中心的偏移）
      return isPointInSkillArea(
        area,
        transform.position.x - centerPos.x,
        transform.position.y - centerPos.y
      );
    });

    Logger.log(`AOE技能 ${skill.name} 命中 ${enemies.length} 个敌人`);

    // 对每个敌人造成伤害（传入技能名称）；M4 目标衰减：第 n 个目标 ×(1 − 0.06·(n−1)) 下限 0.55
    const kb = options.knockback || null;
    let targetIndex = 0;
    for (const enemy of enemies) {
      targetIndex += 1;
      const damage = this.calculateSkillDamage(caster, enemy, skill, { targetIndex });
      combat.applyDamage(enemy, damage, null, skill.name);
      // 冲撞类 AOE 附带击飞（狼王冲刺撕咬等）：沿冲撞者→目标方向弹飞滑行
      //（与普攻扑击落地 _pounceTargetOnLanding 同一击飞机制）
      if (kb && !enemy.isDead && !enemy.isDying) {
        const enemyTransform = enemy.getComponent('transform');
        const away = enemyTransform
          ? Math.hypot(enemyTransform.position.x - kb.fromX, enemyTransform.position.y - kb.fromY)
          : 0;
        if (enemyTransform && away > 1) {
          const kbMin = Number(kb.min) > 0 ? Number(kb.min) : 30;
          const kbMax = Math.max(kbMin, Number(kb.max) > 0 ? Number(kb.max) : 50);
          const flightDistance = kbMin + fxRng.next() * (kbMax - kbMin);
          combat.applyKnockbackFlight(
            enemy,
            { x: (enemyTransform.position.x - kb.fromX) / away, y: (enemyTransform.position.y - kb.fromY) / away },
            flightDistance,
            Math.max(160, Math.round(flightDistance * 1.1))
          );
        }
      }
    }
  }

  /**
   * 计算技能伤害
   * @param {Entity} caster - 施法者
   * @param {Entity} target - 目标
   * @param {Object} skill - 技能数据
   * @returns {number} 伤害值
   */
  calculateSkillDamage(caster, target, skill, options = {}) {
    const combat = this.combat;
    const casterStats = caster.getComponent('stats');
    const targetStats = target.getComponent('stats');

    if (!casterStats || !targetStats) return 0;

    // 获取修改后的属性（考虑状态效果）
    let attack = casterStats.attack;
    let defense = targetStats.defense;

    if (combat.statusEffectSystem) {
      const modifiedCasterStats = combat.statusEffectSystem.getModifiedStats(caster);
      const modifiedTargetStats = combat.statusEffectSystem.getModifiedStats(target);
      attack = modifiedCasterStats.attack;
      defense = modifiedTargetStats.defense;
    }

    // 委托 CombatResolver.resolveSkillAttack 做权威结算（§13 约定5）
    // damageMin/damageMax 定值随机、attack×倍率、physical 减防、min 1 等逻辑均在 Resolver 内镜像。
    const result = CombatResolver.resolveSkillAttack({
      caster: {
        attack,
        element: casterStats.getMainElement(),
        moraleMultiplier: casterStats.moraleMultiplier || 1,
        // M4 主伤害公式：20·L(谋略) 项
        intelligence: casterStats.intelligence || 0
      },
      target: {
        defense,
        hp: targetStats.hp,
        moraleMultiplier: targetStats.moraleMultiplier || 1,
        // M4 看破（D8）：目标侧技能减伤 = 30%·L(目标谋略)
        intelligence: targetStats.intelligence || 0
      },
      skill
    }, {
      rng: combat.combatRng || null,
      // M4 军团气势乘区（操控实体施法时注入，AI 施法者按 0）与 AOE 目标衰减序号
      troopPressure: caster === combat.playerEntity
        ? Math.max(0, Number(combat.getTroopPressure?.()) || 0)
        : 0,
      targetIndex: options.targetIndex,
      unitCalc: combat.unitSystem
        ? (a, t, dmg) => combat.unitSystem.calculateUnitDamage(casterStats, targetStats, dmg)
        : null,
      elementCalc: combat.elementSystem
        ? (a, t, el, dmg) => combat.elementSystem.calculateElementDamage(casterStats, targetStats, el, dmg)
        : null
    });
    const commanderMultiplier = combat._resolveCommanderDamageMultiplier(caster, target);
    return result.damage > 0 && commanderMultiplier !== 1
      ? Math.max(1, Math.round(result.damage * commanderMultiplier))
      : result.damage;
  }
}

export default CombatSkillResolver;
