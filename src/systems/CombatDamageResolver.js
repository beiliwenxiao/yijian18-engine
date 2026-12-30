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
import { RNG } from '../core/RNG.js';
import { isRearTargetLocked } from './FormationTargetRules.js';
import { setTimeoutFn } from '../core/Timers.js';
import { isHostileFaction } from '../core/FactionRules.js';
import { ignite } from './BurningStatus.js';
import { classifyMeritKill } from './MilitaryMeritSystem.js';

// 怒气增减（M2）：命中 +3 / 击杀 +8 / 受击 +5（上限恒 100）
const RAGE_ON_HIT = 3;
const RAGE_ON_KILL = 8;
const RAGE_ON_HURT = 5;
// 表现层随机（与 CombatSystem 共享同一 RNG 实例；非玩法结算，结算随机走 combatRng）
export const fxRng = new RNG();

/**
 * CombatDamageResolver - 伤害落地与死亡/掉落结算（B3-11 从 CombatSystem 抽出的结算层）。
 *
 * 覆盖：普通伤害落地与建筑伤害、伤害表现收尾（finalize/rollback 延迟结算闭包）、格挡外扣血事件派发、
 * 死亡判定与处理、战利品生成与掉落、尸体保留、玩家阵亡/复活、击杀军功与击杀通知归属。
 * 施法者/目标状态与外部回调仍归 CombatSystem：本类通过注入的 `combat` 引用读写其字段与既有方法，
 * 方法间互调同样经 `combat` 走回 CombatSystem（保留外部 spy 与子类覆写语义），
 * CombatSystem 保留同名方法薄委托以兼容既有调用方与测试。
 */
export class CombatDamageResolver {
  /** @param {CombatSystem} combat 战斗系统宿主（读写其状态、回调与服务） */
  /**
     * @param {Object} config - 配置
     * @param {InputManager} config.inputManager - 输入管理器
     * @param {Camera} config.camera - 相机
     * @param {MockDataService} config.dataService - 数据服务（可选）
     * @param {SkillEffects} config.skillEffects - 技能特效系统（可选）
     * @param {StatusEffectSystem} config.statusEffectSystem - 状态效果系统（可选）
     * @param {WeaponRenderer} config.weaponRenderer - 武器渲染器（可选）
     * @param {EnemyWeaponRenderer} config.enemyWeaponRenderer - 敌人武器渲染器（可选）
     * @param {FloatingTextManager} config.floatingTextManager - 飘字管理器（可选）
     */
  /**
     * @param {Object} config - 配置
     * @param {InputManager} config.inputManager - 输入管理器
     * @param {Camera} config.camera - 相机
     * @param {MockDataService} config.dataService - 数据服务（可选）
     * @param {SkillEffects} config.skillEffects - 技能特效系统（可选）
     * @param {StatusEffectSystem} config.statusEffectSystem - 状态效果系统（可选）
     * @param {WeaponRenderer} config.weaponRenderer - 武器渲染器（可选）
     * @param {EnemyWeaponRenderer} config.enemyWeaponRenderer - 敌人武器渲染器（可选）
     * @param {FloatingTextManager} config.floatingTextManager - 飘字管理器（可选）
     */
  constructor(combat) {
    this.combat = combat;
  }

  /**
     * 建筑伤害结算（camp-building-plan.md M3）：BuildingComponent.takeDamage 纯状态改动，
     * 摧毁演出/碰撞摘除/栅栏缺口记账由宿主（CampFoundationFlow）逐帧扫描 destroyed 推进；
     * 这里只负责数值落地与浮动文字表现，返回与 applyDamage 兼容的最小事件形状。
     */
  /**
     * 建筑伤害结算（camp-building-plan.md M3）：BuildingComponent.takeDamage 纯状态改动，
     * 摧毁演出/碰撞摘除/栅栏缺口记账由宿主（CampFoundationFlow）逐帧扫描 destroyed 推进；
     * 这里只负责数值落地与浮动文字表现，返回与 applyDamage 兼容的最小事件形状。
     */
  _applyBuildingDamage(target, damage, damageType, context = {}) {
    const combat = this.combat;
    const building = target.getComponent('building');
    if (!building || building.destroyed) {
      return { target, appliedDamage: 0, isDead: true, hpBefore: 0, hpAfter: 0, buildingOnly: true };
    }
    const sourceEntity = context.sourceEntity
      || (target !== combat.playerEntity ? combat.playerEntity : null);
    const requestedDamage = Math.max(0, Math.floor(Number(damage) || 0));
    // 火伤点燃（2026-12-10 裁定 10）：燃烧=持续掉血 debuff——木制建筑（栅栏/箭塔等）
    // 被火类伤害命中即挂 BurningStatus，由场景每帧 tickBurnings 推进。
    if (/fire|burn|flame|火/.test(String(damageType || ''))) {
      ignite(target, {});
    }
    const hpBefore = Number(building.hp) || 0;
    const result = building.takeDamage(requestedDamage);
    const hpAfter = Number(result.hp) || 0;
    const appliedDamage = Math.max(0, hpBefore - hpAfter);
    const transform = target.getComponent?.('transform');
    if (appliedDamage > 0 && transform?.position && combat.floatingTextManager?.addText) {
      try {
        combat.floatingTextManager.addText(
          transform.position.x,
          transform.position.y - 24,
          `-${appliedDamage}`,
          '#c9a227'
        );
      } catch (error) { /* 表现失败不回滚数值 */ }
    }
    return {
      target,
      sourceEntity,
      sourceEntityId: sourceEntity?.id || null,
      attackKind: context.attackKind || 'building',
      requestedDamage,
      appliedDamage,
      damageType,
      hpBefore,
      hpAfter,
      isDead: building.destroyed === true,
      buildingOnly: true
    };
  }

  /**
     * 应用伤害
     * @param {Entity} target - 目标
     * @param {number} damage - 伤害值
     * @param {Object} knockbackDir - 击退方向（可选）{x, y}
     * @param {string} damageType - 伤害类型（可选），如"刺击"、"扫击"、"火焰掌"等
     * @param {Object} context - 可选来源上下文 { sourceEntity }
     */
  /**
     * 应用伤害
     * @param {Entity} target - 目标
     * @param {number} damage - 伤害值
     * @param {Object} knockbackDir - 击退方向（可选）{x, y}
     * @param {string} damageType - 伤害类型（可选），如"刺击"、"扫击"、"火焰掌"等
     * @param {Object} context - 可选来源上下文 { sourceEntity }
     */
  applyDamage(target, damage, knockbackDir = null, damageType = null, context = {}) {
    const combat = this.combat;
    const stats = target.getComponent('stats');
    const transform = target.getComponent('transform');

    // 建筑目标（营地防御工事：栅栏/营门/箭塔，无 stats 组件）：
    // 伤害走 BuildingComponent.takeDamage，不进 P17 耐久/击退/伤亡事件链（M3）。
    if (!stats && target.getComponent?.('building')) {
      return combat._applyBuildingDamage(target, damage, damageType, context);
    }

    if (!stats) return null;
    // 主将大旗：主将未阵亡（未倒旗）前绝对不可被攻击（含无来源伤害/AOE）
    if (target.isMainBanner === true && target.bannerFallen !== true) return null;

    const sourceEntity = context.sourceEntity
      || (target !== combat.playerEntity ? combat.playerEntity : null);
    // 模块 17：未阵破时后端目标锁定（技能/伤害同样拦截；formationBypass 的池内结算除外）
    if (sourceEntity && sourceEntity !== target && context?.formationBypass !== true
      && isRearTargetLocked(sourceEntity, target, combat.formationCombat?.npcSquadSystem || null)) {
      return null;
    }
    const requestedDamage = combat._filterEffectAmount('damage', sourceEntity, target, damage);
    // 军阵池化承伤（模块 16 / P42）：普通军阵成员命中转共享 HP 池平摊 + 阈值减员；
    // 将领/Boss 在 interceptDamage 内做「士兵分摊护主」门控（只有将领/玩家攻击者或无攻击者伤害才直算将领个人血）。
    if (combat.formationCombat && context?.formationBypass !== true) {
      const intercepted = combat.formationCombat.interceptDamage(target, requestedDamage, damageType, {
        ...context,
        sourceEntity
      });
      if (intercepted) return intercepted;
    }
    const hpBefore = Number(stats.hp) || 0;
    const wasDead = hpBefore <= 0;
    stats.takeDamage(requestedDamage);
    let hpAfter = Number(stats.hp) || 0;
    // 剧情「击败而非击杀」目标（如县尉击败后逃跑）：血量见底钳回 1 点并记击败请求，不进死亡/尸体链
    if (target.defeatInsteadOfDeath === true && hpAfter <= 0) {
      stats.hp = 1;
      hpAfter = 1;
      target._defeatRequested = true;
    }
    // 主角本体在非操控将领参战期间防剧情死亡（如 S02 主角协助张角作战）
    if (target.storyImmortal === true && hpAfter <= 0) {
      stats.hp = Math.max(1, Math.floor((Number(stats.maxHp) || 100) * 0.15));
      hpAfter = stats.hp;
    }
    const appliedDamage = Math.max(0, hpBefore - hpAfter);
    const isDead = hpAfter <= 0;
    const damageEvent = {
      target,
      sourceEntity,
      sourceEntityId: sourceEntity?.id || null,
      attackKind: context.attackKind || 'unknown',
      requestedDamage,
      appliedDamage,
      damageType,
      hpBefore,
      hpAfter,
      isDead
    };
    let finalized = false;

    const finalize = () => {
      if (finalized) return false;
      finalized = true;
      // P17：受击扣耐久（先于伤亡/事件结算，属性折损当帧生效）
      if (appliedDamage > 0) combat.equipmentSystem?.consumeDurability?.(target, 'hit');
      if (appliedDamage > 0) {
        // 战斗态即时刷新：命中瞬间进战/续战，不依赖 240px 距离判定——
        // 玩家攻击中立单位（如野兔）的一瞬间进入战斗；追击拉远时命中也续战。
        if (sourceEntity === combat.playerEntity && target.type === 'enemy') {
          combat.combatState.lastCombatTime = combat.now() / 1000;
          if (!combat.combatState.inCombat) combat.enterCombat();
          else combat.combatState.combatExitTimer = combat.combatState.combatExitDelay;
        }
        // 玩家被命中：正在交战，刷新脱战倒数（与距离无关）
        if (target === combat.playerEntity) {
          combat.combatState.lastCombatTime = combat.now() / 1000;
          if (!combat.combatState.inCombat) combat.enterCombat();
          else combat.combatState.combatExitTimer = combat.combatState.combatExitDelay;
        }
        // M2 怒气（2026-12-12）：进战瞬间交战双方至少置 40（开战怒气）；
        // 命中 +3 / 受击 +5 / 击杀 +8（打人挨打都涨，逆境回怒），上限恒 100。
        if (combat.combatState.inCombat) {
          combat._seedRage(sourceEntity);
          combat._seedRage(target);
        }
        if (sourceEntity && sourceEntity !== target) combat._grantRage(sourceEntity, RAGE_ON_HIT);
        combat._grantRage(target, RAGE_ON_HURT);
        if (isDead && sourceEntity && sourceEntity !== target) {
          combat._grantRage(sourceEntity, RAGE_ON_KILL);
        }
        // M3 战果计数：击破敌军（排除友军/中立——与战斗态判定同口径），
        // 脱战结算时按政治转化率收编为后备兵力
        if (isDead && target.type === 'enemy'
          && target.faction !== 'ally' && target.faction !== 'friendly' && target.faction !== 'neutral') {
          // 会战参战成员（tags 含 battleParticipant，与 BattlefieldRuntimeSystem 筛选同源）
          // 由冻结战果 casualties 结算；场外遭遇的敌军仍走脱战击杀账。
          const formationParticipant = Array.isArray(target.tags)
            && target.tags.includes('battleParticipant');
          if (!combat.captiveConversionSuspended || !formationParticipant) {
            combat._battleEnemyKills += 1;
          }
        }
        // 受击记忆：供 DefensiveAI 等实现「挨打后逃离」反应（毫秒时钟，与 AI 一致）
        target._lastHurtAt = combat.now();
        const sourceTransform = sourceEntity?.getComponent?.('transform');
        if (sourceTransform?.position) {
          target._lastHurtFrom = { x: sourceTransform.position.x, y: sourceTransform.position.y };
        }
        // 受击动作（hurt）：骨骼实体写 _hurtAt，状态映射器按 hurt 剪辑时长优先播放
        // （移动中也不会被 walk 覆盖）；坐/躺被打断自动起身。序列帧实体直接播 hurt/hit。
        if (!isDead) {
          target._hurtAt = combat.now();
          target._posture = '';
          target._postureStandFrom = '';
          combat._playHurtAnimation(target);
        }
        if (combat.onDamageCallback) {
          try { combat.onDamageCallback(damageEvent); }
          catch (error) { console.warn('CombatSystem: 受伤回调执行失败', error); }
        }
        for (const listener of [...combat._damageListeners]) {
          try { listener(damageEvent); }
          catch (error) { console.warn('CombatSystem: 受伤监听器执行失败', error); }
        }
      }
      if (transform && context.suppressDamageNumber !== true) {
        combat.showDamageNumber(transform.position, appliedDamage, damageType);
      }
      const sprite = target.getComponent('sprite');
      if (sprite && appliedDamage > 0) combat.playHitEffect(target);
      if (!wasDead && isDead && context.deferDeathEffects !== true) {
        if (target.playerConvoy === true) {
          // 玩家运输车由 PlayerConvoyFlow 的伤害监听器结算货损与散落；
          // 掉落失败时监听器会把耐久恢复为 1，这里不得再把它标记成尸体。
          if (Number(stats.hp) <= 0) {
            target.isDying = true;
            target.isDead = true;
          }
        } else if (target.type === 'player') combat.handleDeath(target, damageEvent);
        else {
          combat.spawnLoot(target);
          combat._retainCorpse(target);
          combat.triggerDeathEffect(target);
        }
      }
      return true;
    };

    const rollback = () => {
      if (finalized || Number(stats.hp) !== hpAfter) return false;
      stats.hp = hpBefore;
      return true;
    };

    if (context.deferPresentationEffects !== true) finalize();
    return {
      ...damageEvent,
      ...(context.deferPresentationEffects === true ? { finalize, rollback } : {})
    };
  }

  /**
     * 触发死亡特效
     * @param {Entity} target - 目标
     */
  /**
     * 触发死亡特效
     * @param {Entity} target - 目标
     */
  triggerDeathEffect(target) {
    const combat = this.combat;
    const transform = target.getComponent('transform');
    if (!transform) return;

    // 模块 18：先记军功击杀/斩将（此时尚未置 isDying，敌对判定有效）
    combat._noteMeritKill(target);
    combat._noteCommanderSlain(target);
    
    // 立即标记为正在死亡，停止AI行为
    target.isDying = true;

    // 通知击杀（数据驱动 kill 事件源 / 任务计数）
    combat._notifyKill(target);

    // 随机选择死亡特效类型
    const effectType = fxRng.next() < 0.5 ? 'explode' : 'slice';
    
    if (effectType === 'explode') {
      // 爆炸特效
      combat.createExplosionEffect(transform.position);
    } else {
      // 切割特效
      combat.createSliceEffect(transform.position);
    }
    
    // 延迟很短时间后标记为已死亡（让特效播放）
    setTimeoutFn(() => {
      target.isDead = true;
    }, 100);
  }

  /**
     * 检查死亡
     * @param {Array<Entity>} entities - 实体列表
     */
  /**
     * 检查死亡
     * @param {Array<Entity>} entities - 实体列表
     */
  checkDeath(entities) {
    const combat = this.combat;
    for (const entity of entities) {
      const stats = entity.getComponent('stats');
      if (!stats) continue;
      
      // 检查是否死亡
      if (stats.isDead() && !entity.isDying && !entity.isDead) {
        combat.handleDeath(entity);
      }
    }
  }

  /**
     * 处理死亡
     * @param {Entity} entity - 实体
     */
  /**
     * 处理死亡
     * @param {Entity} entity - 实体
     */
  handleDeath(entity, deathEvent = null) {
    const __combatHost = this.combat;
    if (entity?.defeatInsteadOfDeath === true || entity?.storyImmortal === true) {
      const targetStats = entity.getComponent?.('stats');
      if (targetStats) targetStats.hp = Math.max(1, Number(targetStats.hp) || 1);
      entity.isDying = false;
      entity.isDead = false;
      if (entity.defeatInsteadOfDeath === true) entity._defeatRequested = true;
      return;
    }
    Logger.log(`${entity.name || entity.id} 死亡`);

    // 清理该实体相关联的攻击预警（作为攻击者或作为目标），防长期运行泄漏
    __combatHost.attackTelegraphs.delete(entity.id);
    for (const [attackerId, telegraph] of __combatHost.attackTelegraphs) {
      if (telegraph.targetRef === entity) __combatHost.attackTelegraphs.delete(attackerId);
    }
    // 同步清理扑击冲刺（冲刺者死亡或目标死亡都不再结算）
    __combatHost.attackDashes.delete(entity.id);
    for (const [attackerId, dash] of __combatHost.attackDashes) {
      if (dash.targetRef === entity) __combatHost.attackDashes.delete(attackerId);
    }

    // 模块 18：军功击杀计数（必须在 isDying 置位前判定敌对关系；只记敌方战斗单位，不去重逐击杀）
    __combatHost._noteMeritKill(entity);

    // 标记为正在死亡
    entity.isDying = true;
    
    // 播放死亡动画
    const sprite = entity.getComponent('sprite');
    if (sprite) {
      sprite.playAnimation('death');
    }
    
    // 清除战斗目标
    const combat = entity.getComponent('combat');
    if (combat) {
      combat.clearTarget();
    }
    
    // 玩家当前操控的非玩家型武将（招降/友军将领）血量归零：交宿主按「重伤退出战斗」处理，
    // 不走普通 NPC 死亡（尸体/击杀计数/掉落）。
    if (entity.type !== 'player' && entity === __combatHost.playerEntity
      && typeof __combatHost.onControlledGeneralDownedCallback === 'function') {
      try {
        const handled = __combatHost.onControlledGeneralDownedCallback({ entity, deathEvent });
        if (handled === true || handled?.ok === true) return handled;
      } catch (error) {
        console.warn('CombatSystem: 受控将领重伤回调执行失败', error);
      }
    }

    // 如果是玩家死亡
    if (entity.type === 'player') {
      __combatHost.handlePlayerDeath(entity, deathEvent);
    } else {
      // 先在实际死亡位置转换尸体，再发布击杀事实；剧情消费者此时可立即访问尸体。
      const retainedCorpse = __combatHost._retainCorpse(entity);

      // 通知击杀（数据驱动 kill 事件源 / 任务计数）
      __combatHost._notifyKill(entity);
      // 模块 17/18：Boss/将领阵亡 → 即时战报「斩将」里程碑（带档位供军功结算）
      __combatHost._noteCommanderSlain(entity);

      // 敌人死亡，生成掉落物
      __combatHost.spawnLoot(entity);
      
      // 未接入尸体运行时的旧场景仍按原行为延迟移除。
      if (!retainedCorpse) {
        setTimeoutFn(() => {
          __combatHost.removeDeadEntity(entity);
        }, 1000); // 等待死亡动画播放完成
      }
    }
  }

  /**
     * 生成掉落物
     * @param {Entity} entity - 死亡的实体
     */
  /**
     * 生成掉落物
     * @param {Entity} entity - 死亡的实体
     */
  spawnLoot(entity) {
    const combat = this.combat;
    const transform = entity.getComponent('transform');
    if (!transform) {
      Logger.log('CombatSystem: 实体没有 transform 组件，无法掉落');
      return;
    }
    
    Logger.log(`CombatSystem: 准备生成掉落物，位置: (${transform.position.x}, ${transform.position.y})`);
    
    // 触发掉落事件，让场景处理掉落物生成
    if (combat.onLootDrop) {
      const lootItems = combat.generateLoot(entity);
      Logger.log(`CombatSystem: 生成了 ${lootItems.length} 个掉落物`, lootItems);
      combat.onLootDrop(transform.position, lootItems);
    } else {
      Logger.log('CombatSystem: 掉落回调未设置！');
    }
  }

  /**
     * 生成掉落物品列表
     * 优先按实体定义的 lootTable（数据驱动，{ chance, itemId, minQuantity, maxQuantity }）
     * 逐项掷骰；实体未声明 lootTable 时才回退到旧的内置药水掉落。
     * @param {Entity} entity - 死亡的实体
     * @returns {Array} 掉落物品列表
     */
  /**
     * 生成掉落物品列表
     * 优先按实体定义的 lootTable（数据驱动，{ chance, itemId, minQuantity, maxQuantity }）
     * 逐项掷骰；实体未声明 lootTable 时才回退到旧的内置药水掉落。
     * @param {Entity} entity - 死亡的实体
     * @returns {Array} 掉落物品列表
     */
  generateLoot(entity) {
    const combat = this.combat;
    if (Array.isArray(entity?.lootTable)) {
      const loot = [];
      for (const entry of entity.lootTable) {
        const chance = Math.min(1, Math.max(0, Number(entry?.chance) || 0));
        const itemId = entry?.itemId || entry?.id;
        if (!itemId || !combat._rngChance(chance)) continue;
        const parsedMin = Number(entry?.minQuantity);
        const min = Math.max(0, Math.floor(Number.isFinite(parsedMin) ? parsedMin : 1));
        const parsedMax = Number(entry?.maxQuantity);
        const max = Math.max(min, Math.floor(Number.isFinite(parsedMax) ? parsedMax : min));
        const quantity = combat._rngInt(min, max);
        if (quantity <= 0) continue;
        const lootItem = {
          itemId,
          name: entry?.name || itemId,
          quantity
        };
        if (entry?.dropVisual) lootItem.dropVisual = entry.dropVisual;
        loot.push(lootItem);
      }
      return loot;
    }

    // 旧场景兜底：30% 不掉落；70% 掉落红瓶/蓝瓶
    const loot = [];
    if (combat._rngChance(0.3)) {
      return loot;
    }

    // 70%概率掉落，其中50%红瓶，50%蓝瓶
    if (combat._rngChance(0.5)) {
      loot.push({
        type: 'health_potion',
        name: '生命药水',
        value: 50
      });
    } else {
      loot.push({
        type: 'mana_potion',
        name: '魔法药水',
        value: 30
      });
    }

    // 10%概率额外掉落第二瓶
    if (combat._rngChance(0.1)) {
      loot.push({
        type: combat._rngChance(0.5) ? 'health_potion' : 'mana_potion',
        name: combat._rngChance(0.5) ? '生命药水' : '魔法药水',
        value: combat._rngChance(0.5) ? 50 : 30
      });
    }

    return loot;
  }

  /**
     * 设置掉落回调
     * @param {Function} callback - 掉落回调函数
     */
  /**
     * 设置掉落回调
     * @param {Function} callback - 掉落回调函数
     */
  setLootDropCallback(callback) {
    const combat = this.combat;
    combat.onLootDrop = callback;
  }

  /**
     * 注入敌人尸体保留器。返回 true 表示已在世界中保留尸体。
     * @param {(entity:Entity)=>boolean} callback
     */
  /**
     * 注入敌人尸体保留器。返回 true 表示已在世界中保留尸体。
     * @param {(entity:Entity)=>boolean} callback
     */
  setOnCorpseCreateCallback(callback) {
    const combat = this.combat;
    combat.onCorpseCreateCallback = typeof callback === 'function' ? callback : null;
  }

  _retainCorpse(entity) {
    const combat = this.combat;
    if (!entity || entity.type === 'player' || entity._corpseRetained === true) {
      return entity?._corpseRetained === true;
    }
    if (!combat.onCorpseCreateCallback) return false;
    try {
      const retained = combat.onCorpseCreateCallback(entity) === true;
      if (retained) entity._corpseRetained = true;
      return retained;
    } catch (error) {
      console.warn('CombatSystem: 尸体保留失败，回退旧清理流程', error);
      return false;
    }
  }

  /**
     * 处理玩家死亡
     * @param {Entity} player - 玩家实体
     */
  /**
     * 处理玩家死亡
     * @param {Entity} player - 玩家实体
     */
  handlePlayerDeath(player, deathEvent = null) {
    const combat = this.combat;
    Logger.log('玩家死亡，进入统一失败结算');
    combat.clearTarget();
    player.isDead = true;
    // 倒地旁路结算（掉落等）：独立于死亡结算，异常不阻断后续流程。
    if (combat.onDownedDropCallback) {
      try {
        combat.onDownedDropCallback({ player, deathEvent });
      } catch (error) {
        console.warn('CombatSystem: 玩家倒地钩子执行失败', error);
      }
    }
    if (combat.onPlayerDeathCallback) {
      try {
        const handled = combat.onPlayerDeathCallback({ player, deathEvent });
        if (handled === true || handled?.ok === true) return handled;
      } catch (error) {
        console.warn('CombatSystem: 玩家死亡回调执行失败，使用默认复活', error);
      }
    }
    const deathId = `player-death-fallback-${Date.now()}`;
    setTimeoutFn(() => combat.revivePlayer(player, { hp: 1, mp: 1 }), 10000);
    return { ok: true, fallback: true, deathId };
  }

  /**
     * 复活玩家
     * @param {Entity} player - 玩家实体
     */
  /**
     * 复活玩家
     * @param {Entity} player - 玩家实体
     */
  revivePlayer(player, { hp = null, mp = null, hpRatio = null, mpRatio = null } = {}) {
    const combat = this.combat;
    const stats = player.getComponent('stats');
    if (!stats) return;

    Logger.log('玩家复活');

    // 显式绝对值优先，比例用于权威死亡/复活结算，避免 UI 或表现层直接修改属性。
    stats.fullRestore();
    if (Number.isFinite(hp)) {
      stats.hp = Math.max(0, Math.min(stats.maxHp, Math.floor(hp)));
    } else if (Number.isFinite(hpRatio)) {
      const ratio = Math.max(0, Math.min(1, hpRatio));
      stats.hp = Math.max(1, Math.min(stats.maxHp, Math.ceil(stats.maxHp * ratio)));
    }
    if (Number.isFinite(mp)) {
      stats.mp = Math.max(0, Math.min(stats.maxMp, Math.floor(mp)));
    } else if (Number.isFinite(mpRatio)) {
      const ratio = Math.max(0, Math.min(1, mpRatio));
      stats.mp = Math.max(0, Math.min(stats.maxMp, Math.ceil(stats.maxMp * ratio)));
    }

    // 清除死亡标记
    player.isDying = false;
    player.isDead = false;

    // 恢复待机动画
    const sprite = player.getComponent('sprite');
    if (sprite) {
      sprite.playAnimation('idle');
    }
  }

  /**
     * 移除死亡实体
     * @param {Entity} entity - 实体
     */
  /**
     * 移除死亡实体
     * @param {Entity} entity - 实体
     */
  removeDeadEntity(entity) {
    const combat = this.combat;
    entity.isDead = true;
    Logger.log(`移除死亡实体: ${entity.name || entity.id}`);
    
    // 如果死亡的是当前目标，清除选中
    if (combat.selectedTarget === entity) {
      combat.clearTarget();
    }
    
    // 实际的实体移除应该由场景管理器处理
    // 这里只是标记为已死亡
  }

  /**
     * 获取死亡实体列表
     * @param {Array<Entity>} entities - 实体列表
     * @returns {Array<Entity>} 死亡的实体列表
     */
  /**
     * 获取死亡实体列表
     * @param {Array<Entity>} entities - 实体列表
     * @returns {Array<Entity>} 死亡的实体列表
     */
  getDeadEntities(entities) {
    const combat = this.combat;
    return entities.filter(e => e.isDead === true);
  }

  /**
     * 获取存活实体列表
     * @param {Array<Entity>} entities - 实体列表
     * @returns {Array<Entity>} 存活的实体列表
     */
  /**
     * 获取存活实体列表
     * @param {Array<Entity>} entities - 实体列表
     * @returns {Array<Entity>} 存活的实体列表
     */
  getAliveEntities(entities) {
    const combat = this.combat;
    return entities.filter(e => !e.isDead);
  }

  /**
     * 模块 18：军功击杀计数（只在 handleDeath 调用一次；敌方战斗单位才计，友军/中立/召唤/主将大旗不计）。
     * 不逐击发军功，只累计到即时战报会话，战斗结束统一结算。
     * @param {Entity} entity
     * @private
     */
  /**
     * 模块 18：军功击杀计数（只在 handleDeath 调用一次；敌方战斗单位才计，友军/中立/召唤/主将大旗不计）。
     * 不逐击发军功，只累计到即时战报会话，战斗结束统一结算。
     * @param {Entity} entity
     * @private
     */
  _noteMeritKill(entity) {
    const combat = this.combat;
    if (!entity || entity.type === 'player' || entity.isMainBanner === true) return;
    if (entity._meritKillNoted === true) return;
    const player = combat.playerEntity || combat.battleScene?.playerEntity || null;
    if (!player || player === entity) return;
    if (!isHostileFaction(player, entity)) return;
    if (entity.meritExcluded === true) return;
    const tags = Array.isArray(entity.tags) ? entity.tags : [];
    if (entity.isSummon === true || entity.isSummoned === true
      || tags.includes('summon') || tags.includes('summoned') || tags.includes('illusion')) return;
    const hasCombat = Boolean(entity.getComponent?.('combat') || entity.getComponent?.('stats'));
    if (!hasCombat) return;
    const reports = combat.battleReportSystem || null;
    if (typeof reports?.noteRealtimeKill !== 'function') return;
    const scene = combat.battleScene || null;
    const sceneId = String(scene?.currentSceneId || scene?.sceneId || 'scene');
    const info = classifyMeritKill(entity);
    if (info.isCommander) return; // 斩将由 commanderSlain 里程碑单独计分
    entity._meritKillNoted = true;
    reports.noteRealtimeKill(sceneId, { entityId: entity.id, tier: info.tier });
  }

  /**
     * 模块 17/18：Boss/将领阵亡 → 即时战报「斩将」里程碑（带档位供军功结算，按实体防重）。
     * @param {Entity} entity
     * @private
     */
  /**
     * 模块 17/18：Boss/将领阵亡 → 即时战报「斩将」里程碑（带档位供军功结算，按实体防重）。
     * @param {Entity} entity
     * @private
     */
  _noteCommanderSlain(entity) {
    const combat = this.combat;
    if (!entity || entity.type === 'player') return;
    if (entity._commanderSlainNoted === true) return;
    const killInfo = classifyMeritKill(entity);
    if (!killInfo.isCommander) return;
    entity._commanderSlainNoted = true;
    const reports = combat.battleReportSystem || null;
    const scene = combat.battleScene || null;
    if (!reports?.noteRealtimeEvent) return;
    const sceneId = String(scene?.currentSceneId || scene?.sceneId || 'scene');
    reports.noteRealtimeEvent(sceneId, {
      milestone: 'commanderSlain',
      text: `斩将：${entity.name || entity.id} 阵亡。`,
      metrics: {
        entityId: entity.id,
        name: entity.name || null,
        tier: killInfo.commanderTier || 'general'
      }
    });
  }

  /**
     * 通知一次击杀（内部统一入口，用实体标记防重，仅非玩家）
     * 供数据驱动 kill 事件源 / 任务击杀计数消费。
     * @param {Entity} entity - 死亡实体
     * @private
     */
  /**
     * 通知一次击杀（内部统一入口，用实体标记防重，仅非玩家）
     * 供数据驱动 kill 事件源 / 任务击杀计数消费。
     * @param {Entity} entity - 死亡实体
     * @private
     */
  _notifyKill(entity) {
    const combat = this.combat;
    if (!entity || entity.type === 'player') return;
    if (entity._killNotified) return;
    entity._killNotified = true;
    if (combat.onKillCallback) {
      try {
        combat.onKillCallback(entity);
      } catch (e) {
        console.warn('CombatSystem: onKillCallback 执行出错', e);
      }
    }
  }
}
