/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * CombatSystem.js
 * 战斗系统 - 处理目标选择、攻击、技能释放等战斗逻辑
 */

import { Logger } from '../core/Logger.js';
import { ElementSystem } from './ElementSystem.js';
import { UnitSystem } from './UnitSystem.js';
import { isRearTargetLocked } from './FormationTargetRules.js';
import { CombatResolver } from './resolvers/CombatResolver.js';
import { RNG } from '../core/RNG.js';
import { setTimeoutFn } from '../core/Timers.js';
import { isHostileTarget, isHostileFaction } from '../core/FactionRules.js';
import { resolveSkillArea, isPointInSkillArea } from './SkillArea.js';
import { resolveAoeRadiusScale, resolveBlockReduction } from './resolvers/AttributeMath.js';
import { ignite } from './BurningStatus.js';
import { resolveCounterMultiplier, resolveFormationCombat, DEFAULT_UNIT_COUNTER_TABLE } from './UnitCombatModifiers.js';
import { resolveUnitClass } from './ArmyCommandSystem.js';
import { classifyMeritKill } from './MilitaryMeritSystem.js';

// 表现层随机：爆炸/碎片/飘血粒子（非玩法结算，非权威；结算随机走 combatRng）
const fxRng = new RNG();

// 8 向朝向 → 单位向量（与 sprite.direction 字符串一致，格挡判定与盾牌半球遮罩共用）
const FACING_VECTORS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 }),
  'up-left': Object.freeze({ x: -Math.SQRT1_2, y: -Math.SQRT1_2 }),
  'up-right': Object.freeze({ x: Math.SQRT1_2, y: -Math.SQRT1_2 }),
  'down-left': Object.freeze({ x: -Math.SQRT1_2, y: Math.SQRT1_2 }),
  'down-right': Object.freeze({ x: Math.SQRT1_2, y: Math.SQRT1_2 })
});
const DEFAULT_FACING = FACING_VECTORS.right;

// ==================== 怒气（M2，2026-12-12 用户裁定） ====================
// mp/maxMp 字段语义为怒气（D2=A）：上限恒 100（StatsComponent.RAGE_MAX 锁定）、
// 开战置 40、命中 +3 / 击杀 +8 / 受击 +5、脱战清空、战斗外恒 0、不入档。
const RAGE_START = 40;
const RAGE_ON_HIT = 3;
const RAGE_ON_KILL = 8;
const RAGE_ON_HURT = 5;

/**
 * 战斗系统
 * 处理目标选择、攻击范围检测、伤害计算等
 */
export class CombatSystem {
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
  constructor(config = {}) {
    this.inputManager = config.inputManager;
    this.camera = config.camera;
    this.dataService = config.dataService;
    this.skillEffects = config.skillEffects;
    this.statusEffectSystem = config.statusEffectSystem;
    this.weaponRenderer = config.weaponRenderer;
    this.enemyWeaponRenderer = config.enemyWeaponRenderer;
    this.floatingTextManager = config.floatingTextManager;
    this.now = typeof config.now === 'function' ? config.now : () => performance.now();
    this.effectAmountFilter = typeof config.effectAmountFilter === 'function'
      ? config.effectAmountFilter
      : null;
    // 兵种克制/阵型加成（UnitCombatModifiers）：画像提供器由装配层注入（编组单位 →
    // 兵种声明 + 当前阵型）；克制表可由 config.unitCounterTable 覆盖，缺省 P4b 内置表。
    this._unitCombatProfileProvider = null;
    this._armyCommanderModifierProvider = null;
    this.unitCounterTable = config.unitCounterTable || DEFAULT_UNIT_COUNTER_TABLE;

    // M3 军团回写（2026-12-12）：兵势提供器（军团气势 P，供 AOE 半径派生）与
    // 战果收编出口（击破敌军 × 政治转化率 → 后备兵力），由 SceneGameplaySystemAssembler 注入
    this.getTroopPressure = typeof config.getTroopPressure === 'function'
      ? config.getTroopPressure
      : null;
    this.convertCaptives = typeof config.convertCaptives === 'function'
      ? config.convertCaptives
      : null;
    /** 本段战斗击破敌军计数（脱战结算俘虏后清零） */
    this._battleEnemyKills = 0;
    /**
     * 会战进行中：击杀数据由冻结战果 casualties 统一结算，脱战不得再按击杀数
     * 收编一次（同一批敌人的双收编防护）。由 SceneBattleRuntime 成对切换。
     */
    this.captiveConversionSuspended = false;
    
    // 初始化元素系统
    this.elementSystem = new ElementSystem();
    
    // 初始化兵种系统
    this.unitSystem = new UnitSystem();

    // 战斗随机源（§13 约定6）：未注入时默认内部非权威 RNG（与旧 Math.random 行为统计等价）；
    // 联网/回放时注入种子 RNG（RNG 实例）实现确定性结算。
    this.combatRng = config.combatRng || new RNG();
    
    // 玩家实体引用
    this.playerEntity = null;

    // 闪避系统引用（受击反馈判断「闪避中不打断」，由场景装配注入）
    this.dodgeSystem = config.dodgeSystem || null;

    // 玩家受击反馈（被近战/撕咬命中）：轻微后仰——短促位移 + 滑行期间抑制自身移动。
    // 约束：闪避中跳过；已有击飞滑行时跳过（不叠加位移）；两次触发有最小间隔，
    // 避免连续被咬时停顿累积成「被怪锁住动不了」。
    this.playerHitReaction = {
      distance: config.playerHitReaction?.distance ?? 16,
      durationMs: config.playerHitReaction?.durationMs ?? 140,
      cooldownMs: config.playerHitReaction?.cooldownMs ?? 300
    };
    this._lastPlayerHitReactionAt = -Infinity;
    
    // 当前选中的目标
    this.selectedTarget = null;
    
    // 目标高亮配置
    this.highlightConfig = {
      color: '#ffff00',
      lineWidth: 2,
      radius: 30
    };
    
    // 伤害数字列表
    this.damageNumbers = [];
    
    // 技能快捷键映射（1-2药水，3-7技能）
    this.skillKeyMap = {
      'skill3': 0,
      'skill4': 1,
      'skill5': 2,
      'skill6': 3,
      'skill7': 4
    };
    
    // 药水快捷键映射
    this.potionKeyMap = {
      'skill1': 'health',
      'skill2': 'mana'
    };
    
    // 格挡状态：记录哪些敌人的攻击被格挡了
    // Map<enemyId, { blocked: boolean, time: number }>
    this.blockedAttacks = new Map();
    
    // 主动格挡状态（盾牌半球：锚定在角色面向的正前方，不再是以角色为圆心的半圆）
    this._activeBlock = {
      active: false,       // 是否正在格挡
      startTime: 0,        // 格挡开始时间（ms）
      duration: 1000,      // 格挡持续时间（ms）
      cooldownMs: 8000,    // 冷却时间（ms）
      lastUseTime: 0,      // 上次使用时间（ms）
      // 判定几何：与盾牌半球遮罩同源（getBlockGeometry 唯一出口）——
      // 半球圆心在角色前方 offset 处（后缘贴住角色身前，不覆盖背后），
      // radius + reachMargin 覆盖普通近战攻击距离（怪物 attackRange≈90）；
      // reachMargin 补偿攻击者的武器伸入。
      offset: 44,
      radius: 58,
      reachMargin: 8
    };
    // 格挡几何复用缓冲（渲染/判定每帧读取，避免逐帧分配）
    this._blockGeometry = {
      active: false, x: 0, y: 0, dirX: 1, dirY: 0,
      offset: 44, radius: 58, reachMargin: 8, cx: 0, cy: 0
    };
    
    // 武器碰撞冷却：防止同一次攻击重复触发碰撞
    // Map<enemyId, number> - 记录上次碰撞时间
    this.weaponCollisionCooldowns = new Map();
    
    // 技能范围指示器列表
    this.skillRangeIndicators = [];
    // Boss 攻击预警（telegraph）：attackerId → {startedAt, windupMs, radius, attackerRef, targetRef, name}
    this.attackTelegraphs = new Map();
    // 扑击冲刺：attackerId → {startX/Y, endX/Y, startedAt, duration, landed, attackerRef, targetRef}
    this.attackDashes = new Map();
    // 击飞滑行：entityId → {startX/Y, endX/Y, startedAt, duration, entityRef}
    this.knockbackFlights = new Map();
    
    // 技能颜色映射
    this.skillColorMap = {
      'flame_palm': '#ff6600',
      'ice_finger': '#00ccff',
      'inferno_palm': '#ff3300',
      'heal': '#00ff00',
      'meditation': '#88ccff',
      'fireball': '#ff6600',
      'ice_lance': '#00ccff',
      'flame_burst': '#ff3300'
    };
    
    // 战斗状态管理
    this.combatState = {
      inCombat: false,
      lastCombatTime: 0,
      combatExitTimer: 0,
      combatExitDelay: 5,  // 脱离战斗延迟（秒）
      combatRange: 240     // 战斗检测范围（像素）——进入战斗态的敌意接近半径（240 < 常规怪索敌 260，贴脸才拉战）
    };
    
    // 战斗状态回调
    this.onEnterCombatCallback = null;
    this.onExitCombatCallback = null;
    this.onDamageCallback = null;
    this._damageListeners = new Set();
    // 技能施放监听（音效/表现层订阅）：executeSkill 校验通过后触发
    this._skillCastListeners = new Set();
    this.onPlayerDeathCallback = null;
    this.onControlledGeneralDownedCallback = null;
    this.onDownedDropCallback = null;
    this.isPlayerInputLocked = typeof config.isPlayerInputLocked === 'function'
      ? config.isPlayerInputLocked
      : () => false;
    // 击杀回调（敌人死亡时触发，供数据驱动 kill 事件源 / 任务计数用）
    this.onKillCallback = null;
    // 尸体保留回调由场景运行时注入，CombatSystem 不解释具体怪物或采集定义。
    this.onCorpseCreateCallback = null;

    // 战斗日志降频：同一 key 每 intervalMs 至多打印一条，避免多狼齐攻时同步 console 卡顿主线程。
    this._logThrottleMap = new Map();
    this._logThrottleInterval = 1000;

    Logger.log('CombatSystem: Initialized');
  }

  // ── 战斗结算随机（§13 约定6）──
  // combatRng 已在构造时兜底为内部非权威 RNG；注入种子 RNG 时结算可复现。
  // 仅玩法结果（伤害/掉落）经此访问；纯视觉粒子随机走模块级 fxRng。

  /** [0,1) 浮点随机 */
  _rng() {
    return this.combatRng.next();
  }

  /** [min,max] 闭区间整数随机 */
  _rngInt(min, max) {
    return this.combatRng.int(min, max);
  }

  /** 以 p 概率返回 true（p∈[0,1]） */
  _rngChance(p) {
    return this._rng() < p;
  }

  /** 降频日志：同 key 在 interval 内只 console.log 一次，其余丢弃。 */
  _logThrottled(message, key = 'global') {
    const now = Date.now();
    const last = this._logThrottleMap.get(key) || 0;
    if (now - last < this._logThrottleInterval) return;
    this._logThrottleMap.set(key, now);
    Logger.log(message);
  }

  /** 注入领域效果量过滤器；返回旧过滤器，便于场景退出时恢复。 */
  setEffectAmountFilter(filter = null) {
    const previous = this.effectAmountFilter;
    this.effectAmountFilter = typeof filter === 'function' ? filter : null;
    return previous;
  }

  _filterEffectAmount(effectType, sourceEntity, targetEntity, amount) {
    const normalized = Math.max(0, Number(amount) || 0);
    if (!this.effectAmountFilter) return normalized;
    const targetFactionId = targetEntity?.factionId
      || targetEntity?.faction
      || targetEntity?.getComponent?.('stats')?.factionId
      || null;
    const filtered = this.effectAmountFilter({
      effectType,
      sourceEntityId: sourceEntity?.id || null,
      targetEntityId: targetEntity?.id || null,
      targetFactionId,
      sourceEntity,
      targetEntity
    }, normalized);
    return Math.max(0, Number(filtered) || 0);
  }

  /**
   * 设置玩家实体
   * @param {Entity} entity - 玩家实体
   */
  setPlayerEntity(entity) {
    this.playerEntity = entity;
    // 武器持握标志跟随战斗态：换实体（切场景/重建）时按当前战斗态同步一次，
    // 防止新实体标志漂移（默认 undefined=收刀，若已在战斗中则立即拔出）
    if (entity) entity._weaponDrawn = this.combatState.inCombat;
  }

  /**
   * 更新系统
   * @param {number} deltaTime - 帧间隔时间（秒）
   * @param {Array<Entity>} entities - 实体列表
   */
  update(deltaTime, entities) {
    const currentTime = this.now();

    // 推进扑击冲刺（预警结束后的本体位移，落地后由 AI 决策结算伤害+击退）
    this._updateAttackDashes();
    // 推进击飞滑行（被狼王撞开后 30~50px 的弹飞过程）
    this._updateKnockbackFlights();

    // 清理过期的格挡标记（超过0.5秒）
    this.cleanupBlockedAttacks(currentTime);
    
    // 更新大规模战斗（如果激活）
    if (this.largeBattle && this.largeBattle.active) {
      this.updateLargeScaleBattle(deltaTime, currentTime);
    }
    
    // 处理目标选择输入
    this.handleTargetSelection(entities);
    
    // 自动选中最近的敌人（如果没有目标）
    this.autoSelectNearestEnemy(entities);
    
    // 处理技能输入
    this.handleSkillInput(currentTime, entities);
    
    // 处理自动攻击
    this.handleAutoAttack(currentTime, entities);
    
    // 武器碰撞已禁用（使用滑动攻击）
    // this.checkWeaponCollisions(entities);
    
    // 检查死亡
    this.checkDeath(entities);
    
    // 更新伤害数字
    this.updateDamageNumbers(deltaTime);
    
    // 更新技能范围指示器
    this.updateSkillRangeIndicators(deltaTime);
    
    // 更新战斗组件
    for (const entity of entities) {
      const combat = entity.getComponent('combat');
      if (combat) {
        combat.update(deltaTime);
      }
    }
  }
  
  /**
   * 清理过期的格挡标记
   * @param {number} currentTime - 当前时间（毫秒）
   */
  cleanupBlockedAttacks(currentTime) {
    const expireTime = 500; // 0.5秒后过期
    
    for (const [enemyId, blockInfo] of this.blockedAttacks.entries()) {
      if (currentTime - blockInfo.time > expireTime) {
        this.blockedAttacks.delete(enemyId);
      }
    }
    
    // 清理过期的碰撞冷却记录
    const collisionExpireTime = 1000; // 1秒后过期
    for (const [enemyId, collisionTime] of this.weaponCollisionCooldowns.entries()) {
      if (currentTime - collisionTime > collisionExpireTime) {
        this.weaponCollisionCooldowns.delete(enemyId);
      }
    }
    
    // 主动格挡超时自动结束
    if (this._activeBlock.active && (currentTime - this._activeBlock.startTime >= this._activeBlock.duration)) {
      this._setBlockActive(false);
    }
  }

  /**
   * 激活主动格挡（持续 1 秒，只挡角色面向的正前方——判定几何见 getBlockGeometry）
   * @returns {boolean} 是否成功激活
   */
  activateBlock() {
    const now = this.now();
    // 冷却检查
    if (now - this._activeBlock.lastUseTime < this._activeBlock.cooldownMs) {
      return false;
    }
    // 已在格挡中
    if (this._activeBlock.active) {
      return false;
    }
    this._activeBlock.active = true;
    this._activeBlock.startTime = now;
    this._activeBlock.lastUseTime = now;
    // 实体级格挡标志：骨骼状态映射器据此播放格挡姿势（_blocking 与格挡状态同生命周期）
    if (this.playerEntity) this.playerEntity._blocking = true;
    return true;
  }

  /**
   * 统一改写格挡开关，并同步玩家实体的 _blocking 标志（姿势层读取）。
   * @param {boolean} active
   */
  _setBlockActive(active) {
    this._activeBlock.active = active;
    if (this.playerEntity) this.playerEntity._blocking = active;
  }

  /**
   * 获取主动格挡冷却剩余时间（毫秒）
   * @returns {number}
   */
  getBlockCooldownRemaining() {
    const elapsed = this.now() - this._activeBlock.lastUseTime;
    return Math.max(0, this._activeBlock.cooldownMs - elapsed);
  }

  /**
   * 获取主动格挡冷却总时间（毫秒）
   * @returns {number}
   */
  getBlockCooldownTotal() {
    return this._activeBlock.cooldownMs;
  }

  /**
   * 是否正在主动格挡中
   * @returns {boolean}
   */
  isBlocking() {
    if (!this._activeBlock.active) return false;
    if (this.now() - this._activeBlock.startTime >= this._activeBlock.duration) {
      this._setBlockActive(false);
      return false;
    }
    return true;
  }

  /**
   * 解析当前格挡几何（格挡判定的唯一数据源；表现层不再绘制遮罩）。
   * 锚点 = 玩家物理中心（transform + collision 偏移，与近战扇形同源），
   * 方向 = 角色 8 向朝向；格挡中心 = 锚点 + 朝向 × offset，半径 = _activeBlock.radius。
   * 返回复用对象，调用方读完即用、不要长期持有。
   * @returns {{active:boolean,x:number,y:number,dirX:number,dirY:number,offset:number,radius:number,reachMargin:number,cx:number,cy:number}}
   */
  getBlockGeometry() {
    const geometry = this._blockGeometry;
    geometry.active = this.isBlocking();
    const player = this.playerEntity;
    const transform = player?.getComponent?.('transform');
    if (!transform) {
      geometry.active = false;
      return geometry;
    }
    const collision = player.getComponent('collision');
    geometry.x = transform.position.x + (Number(collision?.offsetX) || 0);
    geometry.y = transform.position.y + (Number(collision?.offsetY) || 0);
    const facing = FACING_VECTORS[player.getComponent('sprite')?.direction] || DEFAULT_FACING;
    geometry.dirX = facing.x;
    geometry.dirY = facing.y;
    geometry.offset = this._activeBlock.offset;
    geometry.radius = this._activeBlock.radius;
    geometry.reachMargin = this._activeBlock.reachMargin;
    // 格挡中心：沿面向前移（这就是「格挡在用户前方的位置」）
    geometry.cx = geometry.x + geometry.dirX * geometry.offset;
    geometry.cy = geometry.y + geometry.dirY * geometry.offset;
    return geometry;
  }

  /**
   * 攻击是否落在格挡的判定区域内（与 getBlockGeometry 同参）。
   * 距离取双方物理中心（无碰撞体即脚点），与近战命中判定同一投影平面；
   * 额外要求攻击者在角色面向一侧（半球半径略大于前移量，避免背后攻击被误挡）。
   * @param {Entity} attacker
   * @returns {boolean}
   */
  _isAttackBlockedByShield(attacker) {
    const geometry = this.getBlockGeometry();
    if (!geometry.active) return false;
    const attackerTransform = attacker?.getComponent?.('transform');
    if (!attackerTransform) return false;
    const attackerCollision = attacker.getComponent('collision');
    const ax = attackerTransform.position.x + (Number(attackerCollision?.offsetX) || 0);
    const ay = attackerTransform.position.y + (Number(attackerCollision?.offsetY) || 0);
    // 攻击者体宽补偿：大型怪的物理中心在半球外，武器/身体仍可能伸进盾面
    const attackerRadius = Math.max(
      Number(attackerCollision?.radiusX) || 0,
      Number(attackerCollision?.radiusY) || 0
    );
    const reach = geometry.radius + geometry.reachMargin + attackerRadius;
    if (Math.hypot(ax - geometry.cx, ay - geometry.cy) > reach) return false;
    // 面向半平面：背后攻击不挡（正/斜前都算正面）
    const forward = (ax - geometry.x) * geometry.dirX + (ay - geometry.y) * geometry.dirY;
    return forward >= -6;
  }

  /**
   * 处理目标选择
   * @param {Array<Entity>} entities - 实体列表
   */
  handleTargetSelection(entities) {
    if (!this.inputManager || !this.playerEntity) return;
    
    // 检测鼠标点击（左键）
    if (this.inputManager.isMouseClicked() && this.inputManager.getMouseButton() === 0) {
      const clickPos = this.inputManager.getMouseWorldPosition();
      
      // 查找点击位置的敌人
      const clickedEnemy = this.findEnemyAtPosition(clickPos, entities);
      
      if (clickedEnemy) {
        // 选中敌人
        this.selectTarget(clickedEnemy);
        Logger.log(`CombatSystem: Selected target: ${clickedEnemy.name || clickedEnemy.id}`);
      } else {
        // 点击空白处，取消选中
        // 注意：这里不取消选中，因为点击空白处可能是移动指令
        // 只有在点击到其他敌人或按ESC时才取消选中
      }
    }
    
    // 按ESC取消选中
    if (this.inputManager.isKeyPressed('escape')) {
      this.clearTarget();
    }
    
    // 检查当前目标是否仍然有效
    if (this.selectedTarget) {
      const stats = this.selectedTarget.getComponent('stats');
      if (!stats || stats.hp <= 0) {
        // 目标已死亡，清除选中
        this.clearTarget();
      }
    }
  }

  /**
   * 查找指定位置的敌人
   * 命中判定：脚点 30px 容差，或点击落在精灵盒内（脚点向上一个身高、水平 ±半宽，
   * 外扩 30px 容差）——大体型敌人（狼王等）点身体也能命中。用于左键攻击门控、
   * 目标选择与武器投掷的统一"点中敌人"语义。
   * @param {Object} position - 位置 {x, y}
   * @param {Array<Entity>} entities - 实体列表
   * @returns {Entity|null}
   */
  findEnemyAtPosition(position, entities) {
    // 点击检测半径
    const clickRadius = 30;

    // 查找所有敌人
    const enemies = entities.filter(e => e.type === 'enemy'
      && e.faction !== 'friendly' && e.faction !== 'ally');

    // 查找最近的敌人
    let closestEnemy = null;
    let closestDistance = Infinity;

    for (const enemy of enemies) {
      const transform = enemy.getComponent('transform');
      if (!transform) {
        console.warn(`Enemy ${enemy.id} has no transform component`);
        continue;
      }

      // 计算距离（transform.position 为脚点）
      const dx = transform.position.x - position.x;
      const dy = transform.position.y - position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);

      let hit = distance <= clickRadius;
      if (!hit) {
        const sprite = enemy.getComponent?.('sprite');
        const halfWidth = (Number(sprite?.width) || 0) / 2;
        const height = Number(sprite?.height) || 0;
        if (halfWidth > 0 && height > 0) {
          hit = Math.abs(dx) <= halfWidth + clickRadius
            && dy >= -clickRadius
            && dy <= height + clickRadius;
        }
      }

      // 如果命中且更近
      if (hit && distance < closestDistance) {
        closestDistance = distance;
        closestEnemy = enemy;
      }
    }

    return closestEnemy;
  }

  /**
   * 选中目标
   * @param {Entity} target - 目标实体
   */
  selectTarget(target) {
    // 清除之前的目标
    if (this.selectedTarget) {
      const oldCombat = this.playerEntity.getComponent('combat');
      if (oldCombat) {
        oldCombat.clearTarget();
      }
    }
    
    // 设置新目标
    this.selectedTarget = target;
    
    // 更新玩家的战斗组件
    const combat = this.playerEntity.getComponent('combat');
    if (combat) {
      combat.setTarget(target);
    }
  }

  /**
   * 清除目标
   */
  clearTarget() {
    if (this.selectedTarget) {
      Logger.log('CombatSystem: Target cleared');
    }
    
    this.selectedTarget = null;
    
    // 清除玩家的战斗组件目标
    if (this.playerEntity) {
      const combat = this.playerEntity.getComponent('combat');
      if (combat) {
        combat.clearTarget();
      }
    }
  }

  /**
   * 获取当前选中的目标
   * @returns {Entity|null}
   */
  getSelectedTarget() {
    return this.selectedTarget;
  }
  
  /**
   * 自动选中最近的敌人
   * @param {Array<Entity>} entities - 实体列表
   */
  autoSelectNearestEnemy(entities) {
    if (!this.playerEntity) return;
    
    // 如果已经有目标
    if (this.selectedTarget) {
      const stats = this.selectedTarget.getComponent('stats');
      // 只有当目标死亡时才清除选中
      if (!stats || stats.hp <= 0 || this.selectedTarget.isDead) {
        this.clearTarget();
      } else {
        // 目标还活着，保持选中状态
        return;
      }
    }
    
    // 没有目标时，自动选中最近的敌人
    const playerTransform = this.playerEntity.getComponent('transform');
    if (!playerTransform) return;
    
    // 查找最近的敌人
    const enemies = entities.filter(e => e.type === 'enemy' && !e.isDead
      && e.faction !== 'friendly' && e.faction !== 'ally');
    if (enemies.length === 0) return;
    
    let nearestEnemy = null;
    let nearestDistance = 200; // 自动选中范围：200像素
    
    for (const enemy of enemies) {
      const enemyTransform = enemy.getComponent('transform');
      const enemyStats = enemy.getComponent('stats');
      
      if (!enemyTransform || !enemyStats || enemyStats.hp <= 0) continue;
      
      const dx = enemyTransform.position.x - playerTransform.position.x;
      const dy = enemyTransform.position.y - playerTransform.position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestEnemy = enemy;
      }
    }
    
    // 如果找到了最近的敌人，自动选中
    if (nearestEnemy) {
      this.selectTarget(nearestEnemy);
    }
  }

  /**
   * 渲染战斗系统UI
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  render(ctx) {
    // 渲染大规模战斗态势UI
    if (this.largeBattle && this.largeBattle.active) {
      this.renderBattleSituation(ctx);
    }
    
    // 渲染目标高亮 - 已禁用
    // if (this.selectedTarget) {
    //   this.renderTargetHighlight(ctx, this.selectedTarget);
    // }
    
    // 渲染目标框架UI - 已禁用（不再需要选中敌人）
    // if (this.selectedTarget) {
    //   this.renderTargetFrame(ctx, this.selectedTarget);
    // }
    
    // 渲染伤害数字
    this.renderDamageNumbers(ctx);

    // Boss 攻击预警（telegraph）不在本 HUD 通道渲染：
    // 预警框是世界坐标图形，必须在已应用相机变换的世界通道绘制
    //（SceneRenderPipeline._renderWorldEffects），否则会画到屏幕外不可见。
  }

  /**
   * Boss 攻击预警渲染：windup 进行中的敌人脚下画攻击范围 2.5D 虚线框，
   * 框内泛红色（随前摇进度加深，逼近时红得刺眼）——直观传达「快打了，快出圈」。
   * 框体尺寸全程固定不收缩：玩家看到多大危险区，结算就是多大危险区。
   * @param {CanvasRenderingContext2D} ctx
   */
  renderAttackTelegraphs(ctx) {
    if (this.attackTelegraphs.size === 0) return;
    const now = this.now();
    for (const [attackerId, telegraph] of this.attackTelegraphs) {
      const elapsed = now - telegraph.startedAt;
      // 兜底清理：脱战/AI 停止驱动后残留的过期条目（正常结算由 performAttack 消费，
      // AI 驱动间隔远小于 2 倍前摇，超时未消费即视为孤儿）
      if (elapsed >= telegraph.windupMs * 2) {
        this.attackTelegraphs.delete(attackerId);
        continue;
      }
      if (elapsed >= telegraph.windupMs) continue;
      const attackerTransform = telegraph.attackerRef?.getComponent?.('transform');
      const targetTransform = telegraph.targetRef?.getComponent?.('transform');
      if (!attackerTransform) continue;
      const remaining = 1 - elapsed / telegraph.windupMs;
      // 泛红填充：前摇越深红越浓（0.18 → 0.52，含 globalAlpha 合成后约 0.11~0.31），
      // 逼近结算时红得刺眼，边界与玩家技能指示器区分明显
      const indicator = {
        color: '#ff5555',
        skillName: `${telegraph.name || '攻击'}预警`,
        dashOffset: -now * 0.06,
        life: 1,
        fillColor: `rgba(255, 48, 48, ${(0.18 + 0.34 * (1 - remaining)).toFixed(3)})`
      };
      if (telegraph.shape === 'path' && targetTransform) {
        // 路径形（扑击/冲刺）：从攻击者朝目标方向展开矩形虚线框（全程固定长度）
        const dx = targetTransform.position.x - attackerTransform.position.x;
        const dy = targetTransform.position.y - attackerTransform.position.y;
        const distance = Math.hypot(dx, dy) || 1;
        const length = Math.max(telegraph.radius, telegraph.pathLength);
        this.renderPathIndicator(ctx, {
          type: 'path',
          startX: attackerTransform.position.x,
          startY: attackerTransform.position.y,
          endX: attackerTransform.position.x + (dx / distance) * length,
          endY: attackerTransform.position.y + (dy / distance) * length,
          pathWidth: telegraph.pathWidth,
          ...indicator
        }, Math.min(1, remaining + 0.3));
        continue;
      }
      if ((telegraph.shape === 'rect' || telegraph.shape === 'polygon') && telegraph.shapeData) {
        // 矩形/多边形（技能形状编辑）：以攻击者位置为落点中心的轴对齐形状
        this.renderShapeIndicator(ctx, {
          type: telegraph.shape,
          x: attackerTransform.position.x,
          y: attackerTransform.position.y,
          shapeData: telegraph.shapeData,
          radius: telegraph.radius,
          ...indicator
        }, Math.min(1, remaining + 0.3));
        continue;
      }
      // 圆形（默认）：攻击范围 2.5D 虚线椭圆（全程固定半径）
      this.renderCircleIndicator(ctx, {
        type: 'circle',
        x: attackerTransform.position.x,
        y: attackerTransform.position.y,
        radius: telegraph.radius,
        ...indicator
      }, Math.min(1, remaining + 0.3));
    }
  }

  /**
   * 渲染伤害数字
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderDamageNumbers(ctx) {
    if (this.damageNumbers.length === 0) return;

    const currentTime = this.now();
    // 调试日志（每秒只输出一次）
    if (this._lastDamageNumberLog == null || currentTime - this._lastDamageNumberLog > 1000) {
      Logger.log(`[renderDamageNumbers] 正在渲染 ${this.damageNumbers.length} 个伤害数字`);
      this._lastDamageNumberLog = currentTime;
    }

    ctx.save();

    for (const dn of this.damageNumbers) {
      // 转换为屏幕坐标
      const screenPos = this.worldToScreen({ x: dn.x, y: dn.y });
      const isWeaponCollision = typeof dn.damageType === 'string'
        && dn.damageType.startsWith('武器碰撞');

      // 调试：武器碰撞可能持续多帧，坐标日志最多每秒输出一次。
      if (isWeaponCollision
        && (this._lastWeaponCollisionRenderLog == null
          || currentTime - this._lastWeaponCollisionRenderLog > 1000)) {
        Logger.log(`[renderDamageNumbers] 武器碰撞伤害 世界坐标:(${dn.x.toFixed(0)}, ${dn.y.toFixed(0)}) -> 屏幕坐标:(${screenPos.x.toFixed(0)}, ${screenPos.y.toFixed(0)})`);
        this._lastWeaponCollisionRenderLog = currentTime;
      }

      // 计算透明度（根据生命周期）
      const alpha = dn.life / dn.maxLife;

      // 计算缩放（开始时放大，然后缩小）
      const scale = alpha > 0.8 ? 1.0 + (1.0 - alpha) * 2 : 1.0;

      // 绘制数字
      ctx.globalAlpha = alpha;
      // 根据伤害类型选择颜色
      if (dn.isHeal) {
        ctx.fillStyle = '#00ff00'; // 治疗为绿色
      } else if (dn.damage === 0) {
        ctx.fillStyle = '#aaaaaa'; // 0伤害（格挡/Miss）为灰色
      } else if (isWeaponCollision) {
        ctx.fillStyle = '#ff6666'; // 武器碰撞为红色
      } else {
        ctx.fillStyle = '#ffff00'; // 普通伤害为黄色
      }
      ctx.strokeStyle = '#000000';
      ctx.font = `bold ${Math.floor(24 * scale)}px Arial`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;

      // 构建显示文本：如果有伤害类型，显示"类型 -数值"，否则只显示"-数值"
      let text;
      if (dn.isHeal) {
        text = `+${dn.damage}`;
      } else if (dn.damage === 0) {
        // 0伤害显示为格挡或Miss
        if (dn.damageType && dn.damageType.includes('格挡')) {
          text = '格挡';
        } else if (dn.damageType && dn.damageType.includes('碰撞')) {
          text = '碰撞';
        } else {
          text = 'Miss';
        }
      } else if (dn.damageType) {
        text = `${dn.damageType} -${dn.damage}`;
      } else {
        text = `-${dn.damage}`;
      }

      // 描边
      ctx.strokeText(text, screenPos.x, screenPos.y);
      // 填充
      ctx.fillText(text, screenPos.x, screenPos.y);
    }

    ctx.restore();
  }

  /**
   * 渲染目标高亮
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {Entity} target - 目标实体
   */
  renderTargetHighlight(ctx, target) {
    const transform = target.getComponent('transform');
    if (!transform) return;
    
    // 转换为屏幕坐标
    const screenPos = this.worldToScreen(transform.position);
    
    // 绘制高亮圆圈
    ctx.save();
    ctx.strokeStyle = this.highlightConfig.color;
    ctx.lineWidth = this.highlightConfig.lineWidth;
    ctx.beginPath();
    ctx.arc(
      screenPos.x,
      screenPos.y,
      this.highlightConfig.radius,
      0,
      Math.PI * 2
    );
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 渲染目标框架UI
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {Entity} target - 目标实体
   */
  renderTargetFrame(ctx, target) {
    const stats = target.getComponent('stats');
    if (!stats) return;
    
    // 目标框架位置（屏幕右上角）
    const frameX = ctx.canvas.width - 250;
    const frameY = 20;
    const frameWidth = 230;
    const frameHeight = 80;
    
    // 绘制背景
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(frameX, frameY, frameWidth, frameHeight);
    
    // 绘制边框
    ctx.strokeStyle = '#ffff00';
    ctx.lineWidth = 2;
    ctx.strokeRect(frameX, frameY, frameWidth, frameHeight);
    
    // 绘制目标名称
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(target.name || 'Unknown', frameX + 10, frameY + 25);
    
    // 绘制等级
    ctx.fillStyle = '#aaaaaa';
    ctx.font = '14px Arial';
    ctx.fillText(`Lv.${target.level || 1}`, frameX + 10, frameY + 45);
    
    // 绘制生命值条
    const hpBarX = frameX + 10;
    const hpBarY = frameY + 55;
    const hpBarWidth = frameWidth - 20;
    const hpBarHeight = 15;
    
    // 生命值条背景
    ctx.fillStyle = '#333333';
    ctx.fillRect(hpBarX, hpBarY, hpBarWidth, hpBarHeight);
    
    // 生命值条
    const hpPercent = stats.hp / stats.maxHp;
    ctx.fillStyle = this.getHealthBarColor(hpPercent);
    ctx.fillRect(hpBarX, hpBarY, hpBarWidth * hpPercent, hpBarHeight);
    
    // 生命值文本
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(
      `${Math.ceil(stats.hp)} / ${stats.maxHp}`,
      hpBarX + hpBarWidth / 2,
      hpBarY + hpBarHeight - 3
    );
    
    ctx.restore();
  }

  /**
   * 获取生命值条颜色
   * @param {number} percent - 生命值百分比
   * @returns {string}
   */
  getHealthBarColor(percent) {
    if (percent > 0.5) {
      return '#00ff00'; // 绿色
    } else if (percent > 0.25) {
      return '#ffff00'; // 黄色
    } else {
      return '#ff0000'; // 红色
    }
  }

  /**
   * 处理自动攻击 - 已移除自动攻击逻辑
   * @param {number} currentTime - 当前时间（毫秒）
   * @param {Array<Entity>} entities - 实体列表
   */
  handleAutoAttack(currentTime, entities) {
    // 自动攻击已移除，玩家需要按1键手动攻击
  }

  /**
   * 检查是否在攻击范围内
   * @param {Entity} attacker - 攻击者
   * @param {Entity} target - 目标
   * @param {number} range - 攻击范围
   * @returns {boolean}
   */
  isInRange(attacker, target, range) {
    const attackerTransform = attacker.getComponent('transform');
    const targetTransform = target.getComponent('transform');
    
    if (!attackerTransform || !targetTransform) return false;
    
    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dy = targetTransform.position.y - attackerTransform.position.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    
    return distance <= range;
  }

  /**
   * 执行攻击
   * @param {Entity} attacker - 攻击者
   * @param {Entity} target - 目标
   * @param {number} currentTime - 当前时间（毫秒）
   */
  performAttack(attacker, target, currentTime) {
    const combat = attacker.getComponent('combat');
    const sprite = attacker.getComponent('sprite');
    const attackerTransform = attacker.getComponent('transform');
    const targetTransform = target.getComponent('transform');

    if (!combat) return;

    // 模块 17：未阵破时不可直接攻击敌方后排（远程/后勤/主将大旗）
    if (isRearTargetLocked(attacker, target, this.formationCombat?.npcSquadSystem || null)) return;

    // 军阵池化战斗（模块 16）：军阵成员按有效池聚合出伤/平摊，不再逐兵单体结算
    if (this.formationCombat?.tryFormationAttack?.(attacker, target, currentTime)) return;

    // 扑击冲刺进行中（预警已结束、本体还在位移）：等落地后再结算（update 每帧推进）
    const pendingDash = this.attackDashes.get(attacker.id);
    if (pendingDash && !pendingDash.landed) return;

    // Boss 攻击预警（telegraph）：aiProfile.telegraph.windupMs > 0 的敌人攻击前先展示
    // 攻击范围虚线圈（与玩家技能瞄准同款 2.5D 虚线），前摇结束且目标仍在圈内才结算——
    // 「先看见范围，再挨打」，跑出圈即躲开。普通怪 windupMs 0/未配置 = 现行为不变。
    // 扑击落地（pendingDash.landed）后跳过预警重建，直接走下方结算（伤害+击退）。
    const telegraphWindupMs = Number(attacker.aiProfile?.telegraph?.windupMs) > 0
      ? Number(attacker.aiProfile.telegraph.windupMs) : 0;
    if (telegraphWindupMs > 0 && attacker.type === 'enemy' && targetTransform && !pendingDash?.landed) {
      const telegraphNow = this.now();
      const existingTelegraph = this.attackTelegraphs.get(attacker.id);
      if (!existingTelegraph) {
        const telegraphConfig = attacker.aiProfile?.telegraph || {};
        this.attackTelegraphs.set(attacker.id, {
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
      this.attackTelegraphs.delete(attacker.id);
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
        && this._beginAttackDash(attacker, target, attackerTransform, targetTransform, existingTelegraph)) {
        return;
      }
    }

    // 检查敌人攻击是否被格挡（M4 格挡减伤：格挡由完全免疫改为按盾牌品质折算减伤）
    let blockedMultiplier = 1;
    if (attacker.type === 'enemy' && target.type === 'player') {
      // 主动格挡检查（优先级最高）：只挡角色面向正前方的盾牌半球（几何与遮罩同源）
      const now = this.now();
      if (this._activeBlock.active && (now - this._activeBlock.startTime < this._activeBlock.duration)
        && this._isAttackBlockedByShield(attacker)) {
        // 主动格挡生效：被格挡的攻击按减伤率结算（不再完全免疫）
        blockedMultiplier = 1 - this._resolveBlockReduction();
        if (targetTransform && this.floatingTextManager) {
          this.floatingTextManager.addText(
            targetTransform.position.x,
            targetTransform.position.y - 60,
            '格挡！',
            '#00ffff'
          );
        }
      }
      // 主动格挡超时自动结束
      if (this._activeBlock.active && (now - this._activeBlock.startTime >= this._activeBlock.duration)) {
        this._setBlockActive(false);
      }

      // 检查玩家武器是否眩晕（无法格挡）
      if (this.weaponRenderer && this.weaponRenderer.stunned.active) {
        Logger.log(`${attacker.name || attacker.id} 的攻击命中！玩家武器眩晕中，无法格挡`);
        // 武器眩晕，无法格挡，继续正常攻击流程
      } else if (blockedMultiplier === 1) {
        // 武器未眩晕且未主动格挡，检查是否有格挡标记
        const blockInfo = this.blockedAttacks.get(attacker.id);
        if (blockInfo && blockInfo.blocked) {
          // 攻击被格挡标记命中：按减伤率结算（格挡只生效一次）
          Logger.log(`${attacker.name || attacker.id} 的攻击被格挡！`);
          blockedMultiplier = 1 - this._resolveBlockReduction();
          if (targetTransform && this.floatingTextManager) {
            this.floatingTextManager.addText(
              targetTransform.position.x,
              targetTransform.position.y - 60,
              '格挡！',
              '#00ffff'
            );
          }
          this.blockedAttacks.delete(attacker.id);
        }
      }
    }
    
    // 执行攻击（更新冷却时间）
    if (combat.attack(currentTime)) {
      // P16：箭矢消耗——声明 ammo 的武器每次出手扣弹；不足则本次攻击不结算（冷却已推进，防卡死）。
      // 未声明 ammo 的旧武器/旧怪恒 skipped，零回归。
      const ammo = this._consumeAttackAmmo(attacker);
      if (ammo && ammo.ok !== true) {
        this._logThrottled(`${attacker.name || attacker.id} 箭矢不足，本次攻击不结算`);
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
      if (attacker.type === 'enemy' && this.enemyWeaponRenderer && attackerTransform && targetTransform) {
        this._logThrottled(`[敌人攻击] 触发武器动画: ${attacker.id}`);
        this.enemyWeaponRenderer.startAttack(attacker, targetTransform.position);
      }
      
      // 创建攻击特效
      if (this.skillEffects && attackerTransform) {
        this.skillEffects.createSkillEffect('basic_attack', attackerTransform.position);
      }
      
      // 计算并应用伤害（传入攻击类型）；M4 格挡减伤乘数（被格挡的攻击按品质折算）
      const damage = Math.max(1, Math.round(this.calculateDamage(attacker, target) * blockedMultiplier));
      const attackType = this.getAttackText(attacker);
      this.applyDamage(target, damage, null, attackType, { sourceEntity: attacker });

      // P17：出手扣耐久（仅声明耐久配置的装备会真正扣减；旧装备零变化）
      this.equipmentSystem?.consumeDurability?.(attacker, 'use');

      // 玩家被敌人近战/撕咬命中：轻微后仰反馈（闪避/跳跃/已有击飞时自动跳过）
      if (attacker.type === 'enemy') this._applyPlayerHitReaction(attacker, target);

      // 冲撞击退已在冲刺落地瞬间生效（_pounceTargetOnLanding），这里仅清理条目
      this._consumePounceKnockback(attacker.id);

      this._logThrottled(`${attacker.name || attacker.id} 攻击 ${target.name || target.id}，造成 ${damage} 点伤害`);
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
    const ammoService = this.ammoService;
    if (!ammoService?.peek) return null;
    const probe = ammoService.peek(attacker);
    if (probe?.configured !== true) return null;
    if (probe.ok !== true) return probe;
    this._ammoSequence = (this._ammoSequence || 0) + 1;
    return ammoService.consume(attacker, `ammo:${attacker.id}:${this._ammoSequence}`);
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
    if (!this.playerEntity || target !== this.playerEntity) return false;
    if (target.isDead || target.isDying) return false;
    if (target._jumping === true) return false; // 跳跃位移由 JumpSystem 接管
    if (this.dodgeSystem?.isDodging?.(target) === true) return false; // 闪避中不打断
    if (this.knockbackFlights.has(target.id)) return false; // 不叠加强位移（如狼王冲撞）

    const reaction = this.playerHitReaction;
    const now = this.now();
    if (now - this._lastPlayerHitReactionAt < reaction.cooldownMs) return false;

    const targetTransform = target.getComponent('transform');
    const attackerTransform = attacker?.getComponent?.('transform');
    if (!targetTransform || !attackerTransform) return false;

    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dy = targetTransform.position.y - attackerTransform.position.y;
    const dist = Math.hypot(dx, dy);
    // 几乎重叠时受击方向不可信，跳过而不是硬塞一个假方向
    if (dist < 1) return false;

    this._lastPlayerHitReactionAt = now;
    this.applyKnockbackFlight(
      target, { x: dx / dist, y: dy / dist }, reaction.distance, reaction.durationMs
    );
    // 标记为「受击后仰」滑行：玩家随后按闪避时立即让位（见 _updateKnockbackFlights）
    const flight = this.knockbackFlights.get(target.id);
    if (flight) flight.hitReaction = true;
    return true;
  }

  /**
   * 发起扑击冲刺：预警（path 形）结束后敌人向目标方向快速位移。
   * 由 update 每帧插值推进；冲刺期间清零移动速度避免移动系统干扰。
   * @returns {boolean} true = 已进入冲刺（调用方应 return 等落地后结算）
   */
  _beginAttackDash(attacker, target, attackerTransform, targetTransform, telegraph) {
    if (this.attackDashes.has(attacker.id)) return true; // 已在进行（update 负责完成）
    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dy = targetTransform.position.y - attackerTransform.position.y;
    const dist = Math.hypot(dx, dy) || 1;
    const length = Math.min(Number(telegraph.pathLength) || 0, dist);
    if (length < 24) return false; // 距离很近，原地结算即可
    // 播放攻击动画（冲刺即扑击动作）
    const sprite = attacker.getComponent('sprite');
    if (sprite) sprite.playAnimation('attack');
    this.attackDashes.set(attacker.id, {
      attackerRef: attacker,
      targetRef: target,
      startX: attackerTransform.position.x,
      startY: attackerTransform.position.y,
      endX: attackerTransform.position.x + (dx / dist) * length,
      endY: attackerTransform.position.y + (dy / dist) * length,
      startedAt: this.now(),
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
    if (this.attackDashes.size === 0) return;
    const now = this.now();
    for (const [attackerId, dash] of this.attackDashes) {
      const transform = dash.attackerRef?.getComponent?.('transform');
      if (!transform) { this.attackDashes.delete(attackerId); continue; }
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
        this._pounceTargetOnLanding(dash);
        continue;
      }
      // 落地后超时未结算（玩家跑出攻击范围，AI 不再发起）：扑空回收
      if (now - dash.landedAt > 800) this.attackDashes.delete(attackerId);
    }
  }

  /**
   * 冲撞落地瞬间：目标若仍在撞圈内（以扑击框宽为判定半径），立即结算伤害并沿
   * 冲击方向撞开。伤害与击退都在落地瞬间生效——此前设计由落地后的下一次咬击
   * 结算，但击退（100~200px）必然把目标推出攻击范围，咬击永远追不上，
   * 冲撞会变成零伤害。
   */
  _pounceTargetOnLanding(dash) {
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
    const damage = this.calculateDamage(dash.attackerRef, target);
    this.applyDamage(target, damage, null, this.getAttackText(dash.attackerRef), { sourceEntity: dash.attackerRef });
    // 击飞距离（px，随机）：telegraph.knockbackDistance 配置优先（狼王撞击 100~200），
    // 未配置回退 30~50；带弹飞滑行过程，而非瞬移式击退。
    // 滑行时长随距离略增，远距离击飞保持「被撞飞」观感而非瞬移。
    const kbMin = Number(dash.knockbackMin) > 0 ? Number(dash.knockbackMin) : 30;
    const kbMax = Math.max(kbMin, Number(dash.knockbackMax) > 0 ? Number(dash.knockbackMax) : 50);
    const flightDistance = kbMin + fxRng.next() * (kbMax - kbMin);
    this.applyKnockbackFlight(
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
    const transform = target?.getComponent?.('transform');
    if (!transform || !Number.isFinite(direction?.x) || !Number.isFinite(direction?.y)) return;
    this.knockbackFlights.set(target.id, {
      entityRef: target,
      startX: transform.position.x,
      startY: transform.position.y,
      endX: transform.position.x + direction.x * distance,
      endY: transform.position.y + direction.y * distance,
      startedAt: this.now(),
      duration
    });
    // 起飞瞬间在目标位置生成冲击粒子
    this.applyKnockback(target, { x: 0, y: 0 });
  }

  /** update 每帧推进击飞滑行：ease-out 插值 + 滑行中抑制自身移动 */
  _updateKnockbackFlights() {
    if (this.knockbackFlights.size === 0) return;
    const now = this.now();
    for (const [entityId, flight] of this.knockbackFlights) {
      const transform = flight.entityRef?.getComponent?.('transform');
      if (!transform) { this.knockbackFlights.delete(entityId); continue; }
      // 受击后仰让位闪避：玩家在这 100 多毫秒内按下闪避时立刻取消后仰滑行，
      // 否则两套位移会互相覆盖（闪避输入看起来被打断）。
      if (flight.hitReaction && this.dodgeSystem?.isDodging?.(flight.entityRef) === true) {
        this.knockbackFlights.delete(entityId);
        continue;
      }
      const progress = Math.min(1, (now - flight.startedAt) / flight.duration);
      // ease-out：起手最快，随滑行衰减——被撞飞的观感
      const eased = 1 - (1 - progress) * (1 - progress);
      transform.position.x = flight.startX + (flight.endX - flight.startX) * eased;
      transform.position.y = flight.startY + (flight.endY - flight.startY) * eased;
      const movement = flight.entityRef.getComponent?.('movement');
      if (movement && progress < 1) { movement.velocity.x = 0; movement.velocity.y = 0; }
      if (progress >= 1) this.knockbackFlights.delete(entityId);
    }
  }

  /** 消费扑击条目（AI 落地结算时调用：清状态；撞击击退已在落地瞬间生效） */
  _consumePounceKnockback(attackerId) {
    const dash = this.attackDashes.get(attackerId);
    if (!dash?.landed) return false;
    this.attackDashes.delete(attackerId);
    return true;
  }
  
  /**
   * 获取攻击方式文本
   * @param {Entity} attacker - 攻击者
   * @returns {string} 攻击方式文本
   */
  getAttackText(attacker) {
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

  /**
   * 计算伤害
   * @param {Entity} attacker - 攻击者
   * @param {Entity} target - 目标
   * @param {number} skillElementType - 技能元素类型（可选，默认为攻击者主元素）
   * @returns {number} 伤害值
   */
  calculateDamage(attacker, target, skillElementType = null) {
    const attackerStats = attacker.getComponent('stats');
    const targetStats = target.getComponent('stats');

    // 建筑目标（营地防御工事：栅栏/营门/箭塔，无 stats 组件）：按攻击者攻击力×0.5 定伤
    // （工事耐久口径），下限 1；不进属性/状态效果链（camp-building-plan.md M3）。
    if (!targetStats && attackerStats && target.getComponent?.('building')) {
      return Math.max(1, Math.round(Number(attackerStats.attack) || 0) * 0.5);
    }

    if (!attackerStats || !targetStats) return 0;
    
    // 获取修改后的属性（考虑状态效果）
    let attack = attackerStats.attack;
    let defense = targetStats.defense;
    
    if (this.statusEffectSystem) {
      const modifiedAttackerStats = this.statusEffectSystem.getModifiedStats(attacker);
      const modifiedTargetStats = this.statusEffectSystem.getModifiedStats(target);
      attack = modifiedAttackerStats.attack;
      defense = modifiedTargetStats.defense;
    }
    
    // 委托 CombatResolver 做权威结算（§13 约定5：伤害逻辑集中于 Resolver）
    // 兵种/元素相克通过闭包注入真实 stats（保持与旧逻辑等价）；
    // 单机 rng=null → Resolver 内部用 Math.random（与旧行为统计等价）；联网时注入种子 RNG。
    const result = CombatResolver.resolveAttack({
      attacker: {
        attack,
        element: skillElementType !== null ? skillElementType : attackerStats.getMainElement(),
        moraleMultiplier: attackerStats.moraleMultiplier || 1,
        // M4 主伤害公式：20·L(谋略) 项与兵势乘区消费点
        intelligence: attackerStats.intelligence || 0,
        // 虚弱攻击上限（剧情弱狼等）：enemy.maxDamage 由 EntityFactory 注入实体
        maxDamage: attacker.maxDamage != null ? Number(attacker.maxDamage) : null
      },
      target: {
        defense,
        hp: targetStats.hp,
        moraleMultiplier: targetStats.moraleMultiplier || 1,
        intelligence: targetStats.intelligence || 0
      },
      skill: skillElementType !== null ? { element: skillElementType } : null
    }, {
      rng: this.combatRng || null,
      // M4 军团气势乘区（操控实体进攻时注入，AI 攻击按 0）
      troopPressure: attacker === this.playerEntity
        ? Math.max(0, Number(this.getTroopPressure?.()) || 0)
        : 0,
      unitCalc: this.unitSystem
        ? (a, t, dmg) => this.unitSystem.calculateUnitDamage(attackerStats, targetStats, dmg)
        : null,
      elementCalc: this.elementSystem
        ? (a, t, el, dmg) => this.elementSystem.calculateElementDamage(attackerStats, targetStats, el, dmg)
        : null
    });
    let damage = result.damage;
    // 兵种克制 × 阵型加成（UnitCombatModifiers）：乘算落地（表外组合/无画像 = 1.0）。
    // 修正后下限 1，与 Resolver 的伤害下限口径一致。
    const classMultiplier = this._resolveClassMultiplier(attacker, target);
    if (classMultiplier !== 1 && damage > 0) {
      damage = Math.max(1, Math.round(damage * classMultiplier));
    }
    const commanderMultiplier = this._resolveCommanderDamageMultiplier(attacker, target);
    if (commanderMultiplier !== 1 && damage > 0) {
      damage = Math.max(1, Math.round(damage * commanderMultiplier));
    }
    return damage;
  }

  /** 注入军阵池化战斗系统（模块 16；模块 15/测试未注入时按原逐兵战斗路径运行）。 */
  setFormationCombatSystem(formationCombat) {
    this.formationCombat = formationCombat || null;
  }

  /** 注入兵种/阵型画像提供器 (entity) => { unitClass, formation } | null（装配层接线）。 */
  setUnitCombatProfileProvider(provider) {
    this._unitCombatProfileProvider = typeof provider === 'function' ? provider : null;
  }

  /** 注入军团主将修正提供器：(entity) => { attack, defense }，仅作用于有军团归属的单位。 */
  setArmyCommanderModifierProvider(provider) {
    this._armyCommanderModifierProvider = typeof provider === 'function' ? provider : null;
  }

  _resolveCommanderDamageMultiplier(attacker, target) {
    if (!this._armyCommanderModifierProvider) return 1;
    const attackerModifiers = this._armyCommanderModifierProvider(attacker) || null;
    const targetModifiers = this._armyCommanderModifierProvider(target) || null;
    return Math.max(0, Number(attackerModifiers?.attack) || 1)
      * Math.max(0, Number(targetModifiers?.defense) || 1);
  }

  /**
   * 攻守双方的克制 × 阵型乘算：
   * - 兵种克制：攻方兵种 → 守方兵种查表（P4b：骑兵压制 + 枪兵反骑；表外 1.0）；
   * - 阵型加成：攻方阵型 attack 系数 × 守方阵型 defense 系数（方阵基准 1.0）。
   * 兵种解析：画像提供器（编组单位声明）→ squadMember/entity 显式声明 → 攻击距离推断。
   */
  _resolveClassMultiplier(attacker, target) {
    if (!this._unitCombatProfileProvider) return 1;
    const attackerProfile = this._unitCombatProfileProvider(attacker) || null;
    const targetProfile = this._unitCombatProfileProvider(target) || null;
    const attackerClass = attackerProfile?.unitClass
      || attacker?.getComponent?.('squadMember')?.unitClass
      || attacker?.unitClass
      || resolveUnitClass(attacker);
    const targetClass = targetProfile?.unitClass
      || target?.getComponent?.('squadMember')?.unitClass
      || target?.unitClass
      || resolveUnitClass(target);
    const counter = resolveCounterMultiplier(attackerClass, targetClass, this.unitCounterTable);
    const attackerFormation = resolveFormationCombat(attackerProfile?.formation);
    const targetFormation = resolveFormationCombat(targetProfile?.formation);
    return counter * attackerFormation.attack * targetFormation.defense;
  }

  /**
   * 建筑伤害结算（camp-building-plan.md M3）：BuildingComponent.takeDamage 纯状态改动，
   * 摧毁演出/碰撞摘除/栅栏缺口记账由宿主（CampFoundationFlow）逐帧扫描 destroyed 推进；
   * 这里只负责数值落地与浮动文字表现，返回与 applyDamage 兼容的最小事件形状。
   */
  _applyBuildingDamage(target, damage, damageType, context = {}) {
    const building = target.getComponent('building');
    if (!building || building.destroyed) {
      return { target, appliedDamage: 0, isDead: true, hpBefore: 0, hpAfter: 0, buildingOnly: true };
    }
    const sourceEntity = context.sourceEntity
      || (target !== this.playerEntity ? this.playerEntity : null);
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
    if (appliedDamage > 0 && transform?.position && this.floatingTextManager?.addText) {
      try {
        this.floatingTextManager.addText(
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
  applyDamage(target, damage, knockbackDir = null, damageType = null, context = {}) {
    const stats = target.getComponent('stats');
    const transform = target.getComponent('transform');

    // 建筑目标（营地防御工事：栅栏/营门/箭塔，无 stats 组件）：
    // 伤害走 BuildingComponent.takeDamage，不进 P17 耐久/击退/伤亡事件链（M3）。
    if (!stats && target.getComponent?.('building')) {
      return this._applyBuildingDamage(target, damage, damageType, context);
    }

    if (!stats) return null;
    // 主将大旗：主将未阵亡（未倒旗）前绝对不可被攻击（含无来源伤害/AOE）
    if (target.isMainBanner === true && target.bannerFallen !== true) return null;

    const sourceEntity = context.sourceEntity
      || (target !== this.playerEntity ? this.playerEntity : null);
    // 模块 17：未阵破时后端目标锁定（技能/伤害同样拦截；formationBypass 的池内结算除外）
    if (sourceEntity && sourceEntity !== target && context?.formationBypass !== true
      && isRearTargetLocked(sourceEntity, target, this.formationCombat?.npcSquadSystem || null)) {
      return null;
    }
    const requestedDamage = this._filterEffectAmount('damage', sourceEntity, target, damage);
    // 军阵池化承伤（模块 16）：普通军阵成员命中转共享 HP 池平摊 + 阈值减员；
    // Boss/将领/玩家为单体直算不被拦截（军阵打 Boss 方成员平摊在出伤侧处理）。
    if (this.formationCombat && context?.formationBypass !== true) {
      const intercepted = this.formationCombat.interceptDamage(target, requestedDamage, damageType, {
        ...context,
        sourceEntity
      });
      if (intercepted) return intercepted;
    }
    const hpBefore = Number(stats.hp) || 0;
    const wasDead = hpBefore <= 0;
    stats.takeDamage(requestedDamage);
    const hpAfter = Number(stats.hp) || 0;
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
      if (appliedDamage > 0) this.equipmentSystem?.consumeDurability?.(target, 'hit');
      if (appliedDamage > 0) {
        // 战斗态即时刷新：命中瞬间进战/续战，不依赖 240px 距离判定——
        // 玩家攻击中立单位（如野兔）的一瞬间进入战斗；追击拉远时命中也续战。
        if (sourceEntity === this.playerEntity && target.type === 'enemy') {
          this.combatState.lastCombatTime = this.now() / 1000;
          if (!this.combatState.inCombat) this.enterCombat();
          else this.combatState.combatExitTimer = this.combatState.combatExitDelay;
        }
        // 玩家被命中：正在交战，刷新脱战倒数（与距离无关）
        if (target === this.playerEntity) {
          this.combatState.lastCombatTime = this.now() / 1000;
          if (!this.combatState.inCombat) this.enterCombat();
          else this.combatState.combatExitTimer = this.combatState.combatExitDelay;
        }
        // M2 怒气（2026-12-12）：进战瞬间交战双方至少置 40（开战怒气）；
        // 命中 +3 / 受击 +5 / 击杀 +8（打人挨打都涨，逆境回怒），上限恒 100。
        if (this.combatState.inCombat) {
          this._seedRage(sourceEntity);
          this._seedRage(target);
        }
        if (sourceEntity && sourceEntity !== target) this._grantRage(sourceEntity, RAGE_ON_HIT);
        this._grantRage(target, RAGE_ON_HURT);
        if (isDead && sourceEntity && sourceEntity !== target) {
          this._grantRage(sourceEntity, RAGE_ON_KILL);
        }
        // M3 战果计数：击破敌军（排除友军/中立——与战斗态判定同口径），
        // 脱战结算时按政治转化率收编为后备兵力
        if (isDead && target.type === 'enemy'
          && target.faction !== 'ally' && target.faction !== 'friendly' && target.faction !== 'neutral') {
          // 会战参战成员（tags 含 battleParticipant，与 BattlefieldRuntimeSystem 筛选同源）
          // 由冻结战果 casualties 结算；场外遭遇的敌军仍走脱战击杀账。
          const formationParticipant = Array.isArray(target.tags)
            && target.tags.includes('battleParticipant');
          if (!this.captiveConversionSuspended || !formationParticipant) {
            this._battleEnemyKills += 1;
          }
        }
        // 受击记忆：供 DefensiveAI 等实现「挨打后逃离」反应（毫秒时钟，与 AI 一致）
        target._lastHurtAt = this.now();
        const sourceTransform = sourceEntity?.getComponent?.('transform');
        if (sourceTransform?.position) {
          target._lastHurtFrom = { x: sourceTransform.position.x, y: sourceTransform.position.y };
        }
        // 受击动作（hurt）：骨骼实体写 _hurtAt，状态映射器按 hurt 剪辑时长优先播放
        // （移动中也不会被 walk 覆盖）；坐/躺被打断自动起身。序列帧实体直接播 hurt/hit。
        if (!isDead) {
          target._hurtAt = this.now();
          target._posture = '';
          target._postureStandFrom = '';
          this._playHurtAnimation(target);
        }
        if (this.onDamageCallback) {
          try { this.onDamageCallback(damageEvent); }
          catch (error) { console.warn('CombatSystem: 受伤回调执行失败', error); }
        }
        for (const listener of [...this._damageListeners]) {
          try { listener(damageEvent); }
          catch (error) { console.warn('CombatSystem: 受伤监听器执行失败', error); }
        }
      }
      if (transform && context.suppressDamageNumber !== true) {
        this.showDamageNumber(transform.position, appliedDamage, damageType);
      }
      const sprite = target.getComponent('sprite');
      if (sprite && appliedDamage > 0) this.playHitEffect(target);
      if (!wasDead && isDead && context.deferDeathEffects !== true) {
        if (target.playerConvoy === true) {
          // 玩家运输车由 PlayerConvoyFlow 的伤害监听器结算货损与散落；
          // 掉落失败时监听器会把耐久恢复为 1，这里不得再把它标记成尸体。
          if (Number(stats.hp) <= 0) {
            target.isDying = true;
            target.isDead = true;
          }
        } else if (target.type === 'player') this.handleDeath(target, damageEvent);
        else {
          this.spawnLoot(target);
          this._retainCorpse(target);
          this.triggerDeathEffect(target);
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
   * 应用击退效果
   * @param {Entity} target - 目标
   * @param {Object} direction - 击退方向 {x, y}（已归一化）
   */
  applyKnockback(target, direction) {
    const transform = target.getComponent('transform');
    if (!transform) return;
    
    // 击退距离（像素）
    const knockbackDistance = 20;
    
    // 应用击退
    transform.position.x += direction.x * knockbackDistance;
    transform.position.y += direction.y * knockbackDistance;
    
    // 创建击退粒子效果
    if (this.skillEffects && this.skillEffects.particleSystem) {
      const particleSystem = this.skillEffects.particleSystem;
      
      // 在目标位置创建冲击波粒子
      for (let i = 0; i < 5; i++) {
        const angle = fxRng.next() * Math.PI * 2;
        const speed = 50 + fxRng.next() * 50;
        
        particleSystem.emit({
          position: { x: transform.position.x, y: transform.position.y },
          velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
          life: 0.3,
          size: 3 + fxRng.next() * 3,
          color: '#ffaa00',
          alpha: 0.8
        });
      }
    }
  }
  
  /**
   * 触发死亡特效
   * @param {Entity} target - 目标
   */
  triggerDeathEffect(target) {
    const transform = target.getComponent('transform');
    if (!transform) return;

    // 模块 18：先记军功击杀/斩将（此时尚未置 isDying，敌对判定有效）
    this._noteMeritKill(target);
    this._noteCommanderSlain(target);
    
    // 立即标记为正在死亡，停止AI行为
    target.isDying = true;

    // 通知击杀（数据驱动 kill 事件源 / 任务计数）
    this._notifyKill(target);

    // 随机选择死亡特效类型
    const effectType = fxRng.next() < 0.5 ? 'explode' : 'slice';
    
    if (effectType === 'explode') {
      // 爆炸特效
      this.createExplosionEffect(transform.position);
    } else {
      // 切割特效
      this.createSliceEffect(transform.position);
    }
    
    // 延迟很短时间后标记为已死亡（让特效播放）
    setTimeoutFn(() => {
      target.isDead = true;
    }, 100);
  }
  
  /**
   * 创建爆炸特效
   * @param {Object} position - 位置 {x, y}
   */
  createExplosionEffect(position) {
    if (!this.skillEffects || !this.skillEffects.particleSystem) return;
    
    const particleSystem = this.skillEffects.particleSystem;
    
    // 爆炸粒子
    for (let i = 0; i < 30; i++) {
      const angle = (i / 30) * Math.PI * 2;
      const speed = 100 + fxRng.next() * 100;
      
      particleSystem.emit({
        position: { x: position.x, y: position.y },
        velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        life: 0.5 + fxRng.next() * 0.3,
        size: 4 + fxRng.next() * 4,
        color: fxRng.next() < 0.5 ? '#ff4444' : '#ffaa00',
        alpha: 1.0,
        gravity: 200
      });
    }
    
    // 中心闪光
    for (let i = 0; i < 10; i++) {
      particleSystem.emit({
        position: { x: position.x, y: position.y },
        velocity: { x: (fxRng.next() - 0.5) * 50, y: (fxRng.next() - 0.5) * 50 },
        life: 0.3,
        size: 8 + fxRng.next() * 8,
        color: '#ffffff',
        alpha: 1.0
      });
    }
  }
  
  /**
   * 创建切割特效
   * @param {Object} position - 位置 {x, y}
   */
  createSliceEffect(position) {
    if (!this.skillEffects || !this.skillEffects.particleSystem) return;
    
    const particleSystem = this.skillEffects.particleSystem;
    
    // 随机切割角度
    const sliceAngle = fxRng.next() * Math.PI * 2;
    
    // 创建2-3块碎片
    const numPieces = 2 + Math.floor(fxRng.next() * 2); // 2或3块
    
    for (let i = 0; i < numPieces; i++) {
      // 碎片飞出方向（垂直于切割线）
      const pieceAngle = sliceAngle + (i - numPieces / 2) * 0.5;
      const speed = 80 + fxRng.next() * 60;
      
      // 创建多个粒子组成一块碎片
      for (let j = 0; j < 8; j++) {
        const offsetAngle = pieceAngle + (fxRng.next() - 0.5) * 0.3;
        const offsetSpeed = speed + (fxRng.next() - 0.5) * 40;
        
        particleSystem.emit({
          position: { 
            x: position.x + (fxRng.next() - 0.5) * 10,
            y: position.y + (fxRng.next() - 0.5) * 10
          },
          velocity: { 
            x: Math.cos(offsetAngle) * offsetSpeed,
            y: Math.sin(offsetAngle) * offsetSpeed
          },
          life: 0.6 + fxRng.next() * 0.3,
          size: 5 + fxRng.next() * 5,
          color: '#ff4444',
          alpha: 1.0,
          gravity: 250,
          rotation: fxRng.next() * Math.PI * 2,
          rotationSpeed: (fxRng.next() - 0.5) * 10
        });
      }
    }
    
    // 血液飞溅效果
    for (let i = 0; i < 15; i++) {
      const angle = fxRng.next() * Math.PI * 2;
      const speed = 60 + fxRng.next() * 80;
      
      particleSystem.emit({
        position: { x: position.x, y: position.y },
        velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        life: 0.4 + fxRng.next() * 0.2,
        size: 2 + fxRng.next() * 3,
        color: '#aa0000',
        alpha: 0.8,
        gravity: 300
      });
    }
  }

  /**
   * 显示伤害数字
   * @param {Object} position - 位置 {x, y}
   * @param {number} damage - 伤害值
   * @param {string} damageType - 伤害类型（可选）
   */
  showDamageNumber(position, damage, damageType = null) {
    const currentTime = this.now();
    const shouldLog = this._lastDamageNumberCreateLog == null
      || currentTime - this._lastDamageNumberCreateLog > 1000;
    // 调试日志保留，但高频群战时最多每秒输出一组。
    if (shouldLog) {
      Logger.log(`[showDamageNumber] 位置: (${position?.x?.toFixed(0)}, ${position?.y?.toFixed(0)}), 伤害: ${damage}, 类型: ${damageType}`);
      this._lastDamageNumberCreateLog = currentTime;
    }

    // 武器碰撞的伤害数字显示在更高的位置，避免重叠
    const isWeaponCollision = typeof damageType === 'string'
      && damageType.startsWith('武器碰撞');
    const yOffset = isWeaponCollision ? -50 : -20;

    const damageNumber = {
      x: position.x,
      y: position.y + yOffset, // 从实体上方开始
      damage: damage,
      damageType: damageType, // 添加伤害类型
      life: 2.0, // 生命周期（秒）
      maxLife: 3.0,
      velocity: { x: (fxRng.next() - 0.5) * 20, y: -50 } // 向上飘动
    };

    this.damageNumbers.push(damageNumber);
    if (shouldLog) Logger.log(`[showDamageNumber] damageNumbers数组长度: ${this.damageNumbers.length}`);
  }

  /**
   * 更新伤害数字
   * @param {number} deltaTime - 帧间隔时间（秒）
   */
  updateDamageNumbers(deltaTime) {
    // 更新所有伤害数字
    for (let i = this.damageNumbers.length - 1; i >= 0; i--) {
      const dn = this.damageNumbers[i];
      
      // 更新位置
      dn.x += dn.velocity.x * deltaTime;
      dn.y += dn.velocity.y * deltaTime;
      
      // 减速
      dn.velocity.y += 100 * deltaTime; // 重力效果
      
      // 减少生命周期
      dn.life -= deltaTime;
      
      // 移除过期的伤害数字
      if (dn.life <= 0) {
        this.damageNumbers.splice(i, 1);
      }
    }
  }

  /**
   * 播放受击效果
   * @param {Entity} target - 目标
   */
  playHitEffect(target) {
    const sprite = target.getComponent('sprite');
    if (!sprite) return;
    
    // 简单的闪烁效果
    sprite.flash = true;
    sprite.flashTime = 0.2; // 闪烁持续时间
    
    setTimeoutFn(() => {
      if (sprite) {
        sprite.flash = false;
      }
    }, 200);
  }

  /**
   * 播放受击动作（hurt）。
   * 骨骼实体：由 PlayerSkeletonStateMapper / LPC 映射器读 entity._hurtAt 优先播 hurt 剪辑，
   *   本方法不直接 playClip（避免与状态映射器的连续状态打架）。
   * 序列帧实体：标准动作表有 hurt（旧表回退 hit）时直接播放，短暂后回归行走/待机。
   * @param {Entity} target - 受击实体
   */
  _playHurtAnimation(target) {
    const sprite = target.getComponent?.('sprite');
    if (!sprite || sprite.isSkeleton === true) return;
    const animations = sprite.animations;
    if (!animations || typeof animations.has !== 'function') return;
    const name = animations.has('hurt') ? 'hurt' : animations.has('hit') ? 'hit' : '';
    if (!name) return;
    sprite.playAnimation(name, true);
    setTimeoutFn(() => {
      if (sprite.currentAnimation === name) {
        sprite.playAnimation(sprite.isWalking === true ? 'walk' : 'idle');
      }
    }, 220);
  }

  /**
   * 加载角色技能
   * @param {Entity} entity - 实体
   * @param {Array<string>} skillIds - 技能ID列表
   */
  loadSkills(entity, skillIds) {
    if (!this.dataService) {
      console.warn('CombatSystem: No data service provided, cannot load skills');
      return;
    }
    
    const combat = entity.getComponent('combat');
    if (!combat) return;
    
    // 清空现有技能
    combat.skills = [];
    combat.skillCooldowns.clear();
    
    // 加载技能数据
    for (const skillId of skillIds) {
      const skillData = this.dataService.getSkillData(skillId);
      if (skillData) {
        combat.addSkill(skillData);
      }
    }
    
    Logger.log(`CombatSystem: Loaded ${combat.skills.length} skills for ${entity.name || entity.id}`);
  }

  /**
   * 处理技能输入
   * @param {number} currentTime - 当前时间（毫秒）
   * @param {Array<Entity>} entities - 实体列表
   */
  handleSkillInput(currentTime, entities) {
    if (!this.inputManager || !this.playerEntity || this.isPlayerInputLocked()) return;
    
    const combat = this.playerEntity.getComponent('combat');
    if (!combat) return;
    
    // 检查药水快捷键
    for (const [key, potionType] of Object.entries(this.potionKeyMap)) {
      if (this.inputManager.isKeyPressed(key)) {
        if (this.onPotionUse) {
          // Shift+数字 = 切换该槽位的恢复类消耗品（食品选择），不直接使用
          const withShift = this.inputManager.isKeyDown('shift') === true;
          this.onPotionUse(potionType, { shift: withShift });
        }
      }
    }
    
    // 检查技能快捷键
    for (const [key, index] of Object.entries(this.skillKeyMap)) {
      if (this.inputManager.isKeyPressed(key)) {
        // 获取对应的技能
        if (index < combat.skills.length) {
          const skill = combat.skills[index];
          
          // 技能1（普通攻击）：使用武器攻击
          if (skill.id === 'basic_attack' || skill.isAutoAttack) {
            // 需要选中目标
            if (this.selectedTarget) {
              this.tryUseWeaponAttack(this.playerEntity, skill, currentTime, entities);
            } else {
              Logger.log('普通攻击需要选择目标');
            }
          } 
          // 特殊处理：治疗技能（对自己释放）
          else if (skill.id === 'heal') {
            const casterTransform = this.playerEntity.getComponent('transform');
            if (casterTransform) {
              this.tryUseSkillAtPosition(this.playerEntity, skill, casterTransform.position, currentTime, entities);
            }
          }
          // 特殊处理：打坐技能（通过场景回调处理）
          else if (skill.id === 'meditation') {
            // 打坐技能需要通过场景的onSkillClicked回调处理
            // 因为它涉及到场景的meditationState状态管理
            if (this.onMeditationSkill) {
              this.onMeditationSkill(skill);
            } else {
              Logger.log('打坐技能需要场景支持');
            }
          }
          else {
            // 其他技能：如果场景有瞄准模式支持（PC），则委托场景处理
            // 否则直接使用鼠标位置释放
            if (this.onSkillAimRequest) {
              this.onSkillAimRequest(index);
            } else {
              const mouseWorldPos = this.inputManager.getMouseWorldPosition(this.camera);
              this.tryUseSkillAtPosition(this.playerEntity, skill, mouseWorldPos, currentTime, entities);
            }
          }
        } else {
          // 未学会该技能（新档平民无技能）：飘字反馈而非静默跳过
          const casterTransform = this.playerEntity.getComponent?.('transform');
          if (casterTransform && this.floatingTextManager) {
            this.floatingTextManager.addText(casterTransform.position.x, casterTransform.position.y - 60, '尚未学会技能', '#8fb7ff');
          }
        }
      }
    }
  }

  /**
   * 尝试使用武器攻击
   * @param {Entity} caster - 施法者
   * @param {Object} skill - 技能数据
   * @param {number} currentTime - 当前时间（毫秒）
   * @param {Array<Entity>} entities - 实体列表
   * @returns {boolean} 是否成功使用
   */
  tryUseWeaponAttack(caster, skill, currentTime, entities) {
    const combat = caster.getComponent('combat');
    const stats = caster.getComponent('stats');
    const casterTransform = caster.getComponent('transform');
    
    if (!combat || !stats || !casterTransform) return false;
    
    // 检查冷却
    if (!combat.canUseSkill(skill.id, currentTime)) {
      Logger.log(`技能 ${skill.name} 冷却中`);
      return false;
    }
    
    // 获取攻击范围（从武器渲染器）
    const attackRange = this.weaponRenderer ? this.weaponRenderer.getAttackRange(caster) : 150;
    
    // 获取攻击范围内的所有敌人
    const enemiesInRange = this.weaponRenderer ? 
      this.weaponRenderer.getEnemiesInRange(casterTransform.position, entities, attackRange) : [];
    
    if (enemiesInRange.length === 0) {
      Logger.log('攻击范围内没有敌人');
      return false;
    }
    
    // 获取鼠标移动速度
    let speedKmh = 0;
    let isLowSpeed = false;
    if (this.weaponRenderer) {
      speedKmh = this.weaponRenderer.mouseMovement.speedKmh;
      // 标记低速攻击（< 10 km/h）
      isLowSpeed = speedKmh < 10;
    }
    
    // 使用技能
    const usedSkill = combat.useSkill(skill.id, currentTime);
    if (!usedSkill) return false;
    
    // 触发武器攻击动画
    if (this.weaponRenderer) {
      this.weaponRenderer.startAttack();
    }
    
    // 对范围内的所有敌人造成伤害
    for (const enemy of enemiesInRange) {
      let finalDamage;
      
      if (isLowSpeed) {
        // 低速攻击（< 10 km/h）：伤害为0-5随机值
        finalDamage = this._rngInt(0, 5); // 0-5
        Logger.log(`低速攻击 (${speedKmh.toFixed(1)} km/h)，伤害: ${finalDamage}`);
      } else {
        // 正常速度攻击（≥10 km/h）：计算正常伤害
        // 获取滑动伤害倍率
        const damageMultiplier = this.weaponRenderer ? this.weaponRenderer.getSwipeDamageMultiplier() : 1.0;
        
        // 计算基础伤害
        let baseDamage = this.calculateSkillDamage(caster, enemy, skill);
        
        // 应用滑动倍率
        finalDamage = Math.floor(baseDamage * damageMultiplier);
      }
      
      // 应用伤害和击退效果
      const enemyTransform = enemy.getComponent('transform');
      if (enemyTransform) {
        // 计算击退方向
        const dx = enemyTransform.position.x - casterTransform.position.x;
        const dy = enemyTransform.position.y - casterTransform.position.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance > 0) {
          const knockbackDir = {
            x: dx / distance,
            y: dy / distance
          };
          
          // 应用伤害和击退
          this.applyDamage(enemy, finalDamage, knockbackDir);
        } else {
          this.applyDamage(enemy, finalDamage);
        }
      } else {
        this.applyDamage(enemy, finalDamage);
      }
      
      // 创建攻击特效
      if (this.skillEffects && enemyTransform) {
        this.skillEffects.createSkillEffect('basic_attack', casterTransform.position, enemyTransform.position);
      }
    }
    
    // 显示攻击信息
    if (isLowSpeed) {
      Logger.log(`${caster.name || caster.id} 低速攻击，命中 ${enemiesInRange.length} 个敌人，速度: ${speedKmh.toFixed(1)} km/h`);
    } else {
      const damageMultiplier = this.weaponRenderer ? this.weaponRenderer.getSwipeDamageMultiplier() : 1.0;
      Logger.log(`${caster.name || caster.id} 使用武器攻击，命中 ${enemiesInRange.length} 个敌人，伤害倍率: ${damageMultiplier.toFixed(2)}x`);
    }
    
    return true;
  }

  /**
   * 尝试使用技能（针对单个目标）
   * @param {Entity} caster - 施法者
   * @param {Object} skill - 技能数据
   * @param {number} currentTime - 当前时间（毫秒）
   * @param {Array<Entity>} entities - 实体列表
   * @returns {boolean} 是否成功使用
   */
  tryUseSkill(caster, skill, currentTime, entities) {
    const combat = caster.getComponent('combat');
    const stats = caster.getComponent('stats');
    
    if (!combat || !stats) return false;
    
    // 检查冷却
    if (!combat.canUseSkill(skill.id, currentTime)) {
      Logger.log(`技能 ${skill.name} 冷却中`);
      return false;
    }
    
    // 检查魔法值
    if (stats.mp < skill.manaCost) {
      Logger.log(`魔法值不足，需要 ${skill.manaCost}，当前 ${stats.mp}`);
      return false;
    }
    
    // 检查目标（如果需要目标）
    let target = combat.target;
    if (skill.range > 0 && !target) {
      Logger.log(`技能 ${skill.name} 需要目标`);
      return false;
    }
    
    // 检查范围（如果有目标）
    if (target && skill.range > 0) {
      if (!this.isInRange(caster, target, skill.range)) {
        Logger.log(`目标超出技能范围`);
        return false;
      }
    }
    
    // 使用技能
    const usedSkill = combat.useSkill(skill.id, currentTime);
    if (!usedSkill) return false;
    
    // 消耗魔法值
    stats.consumeMana(skill.manaCost);
    
    // 应用技能效果
    this.applySkillEffects(caster, target, skill, currentTime, entities || []);

    Logger.log(`${caster.name || caster.id} 使用技能 ${skill.name}`);
    return true;
  }

  /**
   * 尝试在指定位置使用技能（AOE技能）
   * @param {Entity} caster - 施法者
   * @param {Object} skill - 技能数据
   * @param {Object} targetPos - 目标位置 {x, y}
   * @param {number} currentTime - 当前时间（毫秒）
   * @param {Array<Entity>} entities - 实体列表
   * @returns {boolean} 是否成功使用
   */
  tryUseSkillAtPosition(caster, skill, targetPos, currentTime, entities) {
    const combat = caster.getComponent('combat');
    const stats = caster.getComponent('stats');
    const casterTransform = caster.getComponent('transform');
    
    if (!combat || !stats || !casterTransform) return false;
    
    // 检查冷却
    if (!combat.canUseSkill(skill.id, currentTime)) {
      Logger.log(`技能 ${skill.name} 冷却中`);
      return false;
    }
    
    // 检查魔法值
    if (stats.mp < skill.manaCost) {
      Logger.log(`魔法值不足，需要 ${skill.manaCost}，当前 ${stats.mp}`);
      return false;
    }
    
    // 检查距离（施法者到目标位置的距离）- range为0表示自身技能，跳过距离检查
    if (skill.range > 0) {
      const dx = targetPos.x - casterTransform.position.x;
      const dy = targetPos.y - casterTransform.position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      
      if (distance > skill.range) {
        Logger.log(`目标位置超出技能范围`);
        return false;
      }
    }
    
    // 使用技能
    const usedSkill = combat.useSkill(skill.id, currentTime);
    if (!usedSkill) return false;
    
    // 消耗魔法值
    stats.consumeMana(skill.manaCost);
    
    // 显示技能名称（在玩家头顶）
    if (this.floatingTextManager && caster.type === 'player') {
      this.floatingTextManager.addText(
        casterTransform.position.x,
        casterTransform.position.y - 50,
        skill.name,
        '#ffff00'
      );
    }
    
    // 应用AOE技能效果
    this.applyAOESkillEffects(caster, targetPos, skill, currentTime, entities);
    
    // 创建技能影响范围指示器（在技能落点处显示）
    if (caster.type === 'player') {
      this.addSkillRangeIndicator(casterTransform.position, targetPos, skill);
    }
    
    Logger.log(`${caster.name || caster.id} 在位置 (${Math.floor(targetPos.x)}, ${Math.floor(targetPos.y)}) 使用技能 ${skill.name}`);
    return true;
  }

  /**
   * AbilitySystem 执行器入口（S2 拆分）。
   *
   * 准入判定、消耗扣除、冷却与施法状态由 AbilitySystem 负责；
   * 本方法只负责表现与伤害结算，因此不再重复检查冷却与魔法值。
   *
   * @param {Object} context - AbilitySystem 传入的执行上下文
   * @param {Entity} context.caster - 施法者
   * @param {SkillDefinition} context.definition - 技能定义
   * @param {Object} context.params - 已被 skill.modify 效果解析后的运行期参数
   * @param {Entity|null} context.target - 目标实体
   * @param {Object|null} context.targetPosition - 目标位置
   * @param {Array<Entity>} context.entities - 实体列表
   * @param {number} context.currentTime - 当前时间（毫秒）
   * @returns {boolean} 是否执行成功
   */
  executeSkill(context) {
    const { caster, definition, params, target, targetPosition, entities, currentTime } = context || {};
    if (!caster || !definition) return false;

    // view 为形态解析后的运行期视图；无形态时退回基础定义
    const view = (context && context.view) || definition;

    const casterTransform = caster.getComponent('transform');
    if (!casterTransform) return false;

    // 把定义与运行期参数还原为执行层使用的技能对象，复用现有表现与结算逻辑
    const skill = {
      id: view.id || definition.id,
      name: view.name || definition.name,
      type: view.category || definition.category,
      ...params
    };
    if (view.vfx) Object.assign(skill, view.vfx);

    // 技能施放监听（音效/AI/表现层）：校验通过、效果结算前触发
    for (const listener of [...this._skillCastListeners]) {
      try { listener({ caster, skill, view }); }
      catch (error) { console.warn('CombatSystem: 技能施放监听器执行失败', error); }
    }

    // 显示技能名称（在玩家头顶）
    if (this.floatingTextManager && caster.type === 'player') {
      this.floatingTextManager.addText(
        casterTransform.position.x,
        casterTransform.position.y - 50,
        skill.name,
        '#ffff00'
      );
    }

    const pos = targetPosition || (target && target.getComponent('transform')
      ? target.getComponent('transform').position
      : null);

    const targeting = view.targeting || definition.targeting;
    if (pos && (targeting === 'area' || targeting === 'position' || targeting === 'direction')) {
      this.applyAOESkillEffects(caster, pos, skill, currentTime, entities || []);
      if (caster.type === 'player') {
        this.addSkillRangeIndicator(casterTransform.position, pos, skill);
      }
      return true;
    }

    this.applySkillEffects(caster, target || null, skill, currentTime, entities || []);
    return true;
  }

  /**
   * 应用技能效果（单目标）
   * @param {Entity} caster - 施法者
   * @param {Entity} target - 目标
   * @param {Object} skill - 技能数据
   * @param {number} currentTime - 当前时间（毫秒）
   */
  applySkillEffects(caster, target, skill, currentTime, entities = []) {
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
      if (this.skillEffects) {
        this.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetTransform.position);
      }
      
      // 应用伤害（传入技能名称作为伤害类型）
      const damage = this.calculateSkillDamage(caster, target, skill);
      this.applyDamage(target, damage, null, skill.name, {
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
      if (this.skillEffects && casterTransform) {
        this.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetTransform.position);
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
    if (this.skillEffects && casterTransform) {
      const targetPos = targetTransform ? targetTransform.position : null;
      
      // 对于抛射物技能，延迟应用伤害直到命中
      if (skill.type === 'physical' || skill.type === 'magic' || skill.type === 'attack') {
        if (skill.range > 100 && target) {
          // 远程技能，使用抛射物
          this.skillEffects.createSkillEffect(
            skill.id,
            casterTransform.position,
            targetPos,
            () => {
              // 命中回调（传入技能名称）
              const damage = this.calculateSkillDamage(caster, target, skill);
              this.applyDamage(target, damage, null, skill.name, {
                sourceEntity: caster,
                attackKind: 'skill-ranged'
              });
            }
          );
          return; // 伤害将在命中时应用
        } else {
          // 近战技能，立即创建特效
          this.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetPos);
        }
      } else {
        // 非伤害技能
        this.skillEffects.createSkillEffect(skill.id, casterTransform.position, targetPos);
      }
    }
    
    // 根据技能类型应用效果（canonical skills 的攻击类别为 'attack'，与旧 'physical'/'magic' 等价处理）
    if (skill.type === 'physical' || skill.type === 'magic' || skill.type === 'attack') {
      // 伤害技能（近战或没有特效系统）（传入技能名称）
      if (target && skill.range <= 100) {
        const damage = this.calculateSkillDamage(caster, target, skill);
        this.applyDamage(target, damage, null, skill.name, {
          sourceEntity: caster,
          attackKind: 'skill-melee'
        });
      }
    } else if (skill.type === 'heal') {
      // 治疗技能
      const healTarget = target || caster; // 如果没有目标，治疗自己
      this.applyHeal(healTarget, skill, caster);
    } else if (skill.type === 'buff') {
      // Buff技能
      this.applyBuff(caster, skill);
    }
    
    // 应用额外效果
    if (skill.effects && skill.effects.length > 0) {
      for (const effect of skill.effects) {
        this.applyEffect(caster, target, effect);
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
        this.applyHeal(recipient, { healAmount: Number(skill.healAmount) || 0 }, caster);
      }
      if (this.skillEffects && casterTransform) {
        this.skillEffects.createSkillEffect('strategist_talisman_water', casterTransform.position);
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
    if (this.skillEffects && casterTransform) {
      // 拷贝施法者位置，避免飞行期间玩家移动导致方向变化
      const castPos = { x: casterTransform.position.x, y: casterTransform.position.y };
      // 如果有抛射物速度，创建飞行特效
      if (skill.projectileSpeed && skill.projectileSpeed > 0) {
        this.skillEffects.createSkillEffect(
          skill.id,
          castPos,
          targetPos,
          () => {
            // 命中回调：对范围内所有敌人造成伤害
            this.applyAOEDamage(caster, targetPos, skill, entities, this._resolveSkillAoeOptions(caster, skill));
          }
        );
      } else {
        // 立即生效的AOE技能
        this.skillEffects.createSkillEffect(skill.id, castPos, targetPos);
        this.applyAOEDamage(caster, targetPos, skill, entities, this._resolveSkillAoeOptions(caster, skill));
      }
    } else {
      // 没有特效系统，直接应用伤害
      this.applyAOEDamage(caster, targetPos, skill, entities, this._resolveSkillAoeOptions(caster, skill));
    }
  }

  /**
   * 技能 AOE 附加选项（2026-12-15 T4 天崩地裂）：params.knockbackMin/Max 声明时，
   * 以施法者位置为源点对范围内敌人附加击退飞行（复用狼王冲撞同一机制）。
   * @param {Entity} caster
   * @param {Object} skill - 已解析参数的技能定义
   * @returns {{knockback?:{fromX:number,fromY:number,min:number,max:number}}}
   */
  _resolveSkillAoeOptions(caster, skill) {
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
    const casterTransform = caster.getComponent('transform');
    if (!casterTransform) return;
    
    // 创建特效
    if (this.skillEffects) {
      this.skillEffects.createSkillEffect(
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
          const pathDamage = this._rngInt(skill.damageMin, skill.damageMax);
          this.applyDamage(enemy, pathDamage, null, `${skill.name}[路径]`);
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
    const casterTransform = caster.getComponent('transform');
    if (!casterTransform) return;
    
    // 拷贝施法者位置，避免飞行期间玩家移动导致方向变化
    const castPos = { x: casterTransform.position.x, y: casterTransform.position.y };
    
    // 创建特效
    if (this.skillEffects) {
      this.skillEffects.createSkillEffect(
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
            const splashDamage = this._rngInt(skill.splashDamageMin, skill.splashDamageMax);
            
            this.applyDamage(enemy, splashDamage, null, `${skill.name}[溅射]`);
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
    // AOE 形状归一化：circle（缺省）/rect/polygon，半径兜底与历史行为一致。
    // M3 谋略/统御/兵势半径派生（resolveAoeRadiusScale）：零属性 = 基准 1.0×，仅作用 circle。
    const area = resolveSkillArea(skill, undefined, { radiusScale: this._resolveAoeRadiusScale(caster) });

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
      this.applyDamage(enemy, damage, null, skill.name);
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
          this.applyKnockbackFlight(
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
    const casterStats = caster.getComponent('stats');
    const targetStats = target.getComponent('stats');
    
    if (!casterStats || !targetStats) return 0;
    
    // 获取修改后的属性（考虑状态效果）
    let attack = casterStats.attack;
    let defense = targetStats.defense;
    
    if (this.statusEffectSystem) {
      const modifiedCasterStats = this.statusEffectSystem.getModifiedStats(caster);
      const modifiedTargetStats = this.statusEffectSystem.getModifiedStats(target);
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
      rng: this.combatRng || null,
      // M4 军团气势乘区（操控实体施法时注入，AI 施法者按 0）与 AOE 目标衰减序号
      troopPressure: caster === this.playerEntity
        ? Math.max(0, Number(this.getTroopPressure?.()) || 0)
        : 0,
      targetIndex: options.targetIndex,
      unitCalc: this.unitSystem
        ? (a, t, dmg) => this.unitSystem.calculateUnitDamage(casterStats, targetStats, dmg)
        : null,
      elementCalc: this.elementSystem
        ? (a, t, el, dmg) => this.elementSystem.calculateElementDamage(casterStats, targetStats, el, dmg)
        : null
    });
    const commanderMultiplier = this._resolveCommanderDamageMultiplier(caster, target);
    return result.damage > 0 && commanderMultiplier !== 1
      ? Math.max(1, Math.round(result.damage * commanderMultiplier))
      : result.damage;
  }

  /**
   * 应用治疗
   * @param {Entity} target - 目标
   * @param {Object} skill - 技能数据
   * @param {Entity} sourceEntity - 治疗来源（可选）
   */
  applyHeal(target, skill, sourceEntity = null) {
    const stats = target.getComponent('stats');
    const transform = target.getComponent('transform');
    
    if (!stats) return 0;
    
    // 获取治疗量（支持两种格式）
    let healAmount = 0;
    if (skill.healAmount !== undefined) {
      // 使用 healAmount 属性
      healAmount = skill.healAmount;
    } else if (skill.effects && Array.isArray(skill.effects)) {
      // 使用 effects 数组
      const healEffect = skill.effects.find(e => e.type === 'heal');
      healAmount = healEffect?.value || 0;
    }
    const inferredSource = sourceEntity || (target !== this.playerEntity ? this.playerEntity : target);
    healAmount = this._filterEffectAmount('heal', inferredSource, target, healAmount);
    // 恢复生命值
    const actualHeal = stats.heal(healAmount);
    
    // 显示治疗数字（绿色）
    if (transform && actualHeal > 0) {
      this.showHealNumber(transform.position, actualHeal);
    }
    return actualHeal;
  }

  /**
   * 显示治疗数字
   * @param {Object} position - 位置 {x, y}
   * @param {number} amount - 治疗量
   */
  showHealNumber(position, amount) {
    const healNumber = {
      x: position.x,
      y: position.y - 20,
      damage: amount,
      life: 1.0,
      maxLife: 1.0,
      velocity: { x: (fxRng.next() - 0.5) * 20, y: -50 },
      isHeal: true // 标记为治疗数字
    };
    
    this.damageNumbers.push(healNumber);
  }

  /**
   * 应用Buff
   * @param {Entity} target - 目标
   * @param {Object} skill - 技能数据
   */
  applyBuff(target, skill) {
    // 简化实现，实际应该有完整的Buff系统
    Logger.log(`应用Buff: ${skill.name}`);
  }

  /**
   * 应用效果
   * @param {Entity} caster - 施法者
   * @param {Entity} target - 目标
   * @param {Object} effect - 效果数据
   */
  applyEffect(caster, target, effect) {
    // 简化实现，实际应该有完整的效果系统
    Logger.log(`应用效果: ${effect.type}`);
  }

  /**
   * 获取技能冷却进度
   * @param {Entity} entity - 实体
   * @param {number} skillIndex - 技能索引
   * @param {number} currentTime - 当前时间（可选，默认使用 performance.now()）
   * @returns {number} 冷却进度 0-1
   */
  getSkillCooldownProgress(entity, skillIndex, currentTime = null) {
    const combat = entity.getComponent('combat');
    if (!combat || skillIndex >= combat.skills.length) return 1;
    
    const skill = combat.skills[skillIndex];
    const lastUseTime = combat.skillCooldowns.get(skill.id) || 0;
    
    // 如果从未使用过，冷却完成
    if (lastUseTime === 0) return 1;
    
    const time = currentTime !== null ? currentTime : this.now();
    const remaining = combat.getSkillCooldownRemaining(skill.id, time);
    const progress = 1 - (remaining / skill.cooldown);
    
    return Math.max(0, Math.min(1, progress));
  }

  /**
   * 检查死亡
   * @param {Array<Entity>} entities - 实体列表
   */
  checkDeath(entities) {
    for (const entity of entities) {
      const stats = entity.getComponent('stats');
      if (!stats) continue;
      
      // 检查是否死亡
      if (stats.isDead() && !entity.isDying && !entity.isDead) {
        this.handleDeath(entity);
      }
    }
  }

  /**
   * 处理死亡
   * @param {Entity} entity - 实体
   */
  handleDeath(entity, deathEvent = null) {
    Logger.log(`${entity.name || entity.id} 死亡`);

    // 清理该实体相关联的攻击预警（作为攻击者或作为目标），防长期运行泄漏
    this.attackTelegraphs.delete(entity.id);
    for (const [attackerId, telegraph] of this.attackTelegraphs) {
      if (telegraph.targetRef === entity) this.attackTelegraphs.delete(attackerId);
    }
    // 同步清理扑击冲刺（冲刺者死亡或目标死亡都不再结算）
    this.attackDashes.delete(entity.id);
    for (const [attackerId, dash] of this.attackDashes) {
      if (dash.targetRef === entity) this.attackDashes.delete(attackerId);
    }

    // 模块 18：军功击杀计数（必须在 isDying 置位前判定敌对关系；只记敌方战斗单位，不去重逐击杀）
    this._noteMeritKill(entity);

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
    if (entity.type !== 'player' && entity === this.playerEntity
      && typeof this.onControlledGeneralDownedCallback === 'function') {
      try {
        const handled = this.onControlledGeneralDownedCallback({ entity, deathEvent });
        if (handled === true || handled?.ok === true) return handled;
      } catch (error) {
        console.warn('CombatSystem: 受控将领重伤回调执行失败', error);
      }
    }

    // 如果是玩家死亡
    if (entity.type === 'player') {
      this.handlePlayerDeath(entity, deathEvent);
    } else {
      // 先在实际死亡位置转换尸体，再发布击杀事实；剧情消费者此时可立即访问尸体。
      const retainedCorpse = this._retainCorpse(entity);

      // 通知击杀（数据驱动 kill 事件源 / 任务计数）
      this._notifyKill(entity);
      // 模块 17/18：Boss/将领阵亡 → 即时战报「斩将」里程碑（带档位供军功结算）
      this._noteCommanderSlain(entity);

      // 敌人死亡，生成掉落物
      this.spawnLoot(entity);
      
      // 未接入尸体运行时的旧场景仍按原行为延迟移除。
      if (!retainedCorpse) {
        setTimeoutFn(() => {
          this.removeDeadEntity(entity);
        }, 1000); // 等待死亡动画播放完成
      }
    }
  }

  /**
   * 生成掉落物
   * @param {Entity} entity - 死亡的实体
   */
  spawnLoot(entity) {
    const transform = entity.getComponent('transform');
    if (!transform) {
      Logger.log('CombatSystem: 实体没有 transform 组件，无法掉落');
      return;
    }
    
    Logger.log(`CombatSystem: 准备生成掉落物，位置: (${transform.position.x}, ${transform.position.y})`);
    
    // 触发掉落事件，让场景处理掉落物生成
    if (this.onLootDrop) {
      const lootItems = this.generateLoot(entity);
      Logger.log(`CombatSystem: 生成了 ${lootItems.length} 个掉落物`, lootItems);
      this.onLootDrop(transform.position, lootItems);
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
  generateLoot(entity) {
    if (Array.isArray(entity?.lootTable)) {
      const loot = [];
      for (const entry of entity.lootTable) {
        const chance = Math.min(1, Math.max(0, Number(entry?.chance) || 0));
        const itemId = entry?.itemId || entry?.id;
        if (!itemId || !this._rngChance(chance)) continue;
        const parsedMin = Number(entry?.minQuantity);
        const min = Math.max(0, Math.floor(Number.isFinite(parsedMin) ? parsedMin : 1));
        const parsedMax = Number(entry?.maxQuantity);
        const max = Math.max(min, Math.floor(Number.isFinite(parsedMax) ? parsedMax : min));
        const quantity = this._rngInt(min, max);
        if (quantity <= 0) continue;
        loot.push({
          itemId,
          name: entry?.name || itemId,
          quantity
        });
      }
      return loot;
    }

    // 旧场景兜底：30% 不掉落；70% 掉落红瓶/蓝瓶
    const loot = [];
    if (this._rngChance(0.3)) {
      return loot;
    }

    // 70%概率掉落，其中50%红瓶，50%蓝瓶
    if (this._rngChance(0.5)) {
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
    if (this._rngChance(0.1)) {
      loot.push({
        type: this._rngChance(0.5) ? 'health_potion' : 'mana_potion',
        name: this._rngChance(0.5) ? '生命药水' : '魔法药水',
        value: this._rngChance(0.5) ? 50 : 30
      });
    }

    return loot;
  }

  /**
   * 设置掉落回调
   * @param {Function} callback - 掉落回调函数
   */
  setLootDropCallback(callback) {
    this.onLootDrop = callback;
  }

  /**
   * 注入敌人尸体保留器。返回 true 表示已在世界中保留尸体。
   * @param {(entity:Entity)=>boolean} callback
   */
  setOnCorpseCreateCallback(callback) {
    this.onCorpseCreateCallback = typeof callback === 'function' ? callback : null;
  }

  _retainCorpse(entity) {
    if (!entity || entity.type === 'player' || entity._corpseRetained === true) {
      return entity?._corpseRetained === true;
    }
    if (!this.onCorpseCreateCallback) return false;
    try {
      const retained = this.onCorpseCreateCallback(entity) === true;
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
  handlePlayerDeath(player, deathEvent = null) {
    Logger.log('玩家死亡，进入统一失败结算');
    this.clearTarget();
    player.isDead = true;
    // 倒地旁路结算（掉落等）：独立于死亡结算，异常不阻断后续流程。
    if (this.onDownedDropCallback) {
      try {
        this.onDownedDropCallback({ player, deathEvent });
      } catch (error) {
        console.warn('CombatSystem: 玩家倒地钩子执行失败', error);
      }
    }
    if (this.onPlayerDeathCallback) {
      try {
        const handled = this.onPlayerDeathCallback({ player, deathEvent });
        if (handled === true || handled?.ok === true) return handled;
      } catch (error) {
        console.warn('CombatSystem: 玩家死亡回调执行失败，使用默认复活', error);
      }
    }
    const deathId = `player-death-fallback-${Date.now()}`;
    setTimeoutFn(() => this.revivePlayer(player, { hp: 1, mp: 1 }), 10000);
    return { ok: true, fallback: true, deathId };
  }

  /**
   * 复活玩家
   * @param {Entity} player - 玩家实体
   */
  revivePlayer(player, { hp = null, mp = null, hpRatio = null, mpRatio = null } = {}) {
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
  removeDeadEntity(entity) {
    entity.isDead = true;
    Logger.log(`移除死亡实体: ${entity.name || entity.id}`);
    
    // 如果死亡的是当前目标，清除选中
    if (this.selectedTarget === entity) {
      this.clearTarget();
    }
    
    // 实际的实体移除应该由场景管理器处理
    // 这里只是标记为已死亡
  }

  /**
   * 获取死亡实体列表
   * @param {Array<Entity>} entities - 实体列表
   * @returns {Array<Entity>} 死亡的实体列表
   */
  getDeadEntities(entities) {
    return entities.filter(e => e.isDead === true);
  }

  /**
   * 获取存活实体列表
   * @param {Array<Entity>} entities - 实体列表
   * @returns {Array<Entity>} 存活的实体列表
   */
  getAliveEntities(entities) {
    return entities.filter(e => !e.isDead);
  }

  /**
   * 获取攻击冷却进度
   * @param {Entity} entity - 实体
   * @param {number} currentTime - 当前时间（可选，默认使用 performance.now()）
   * @returns {number} 冷却进度 0-1
   */
  getAttackCooldownProgress(entity, currentTime = null) {
    const combat = entity.getComponent('combat');
    if (!combat) return 1;
    
    // 如果从未攻击过，冷却完成
    if (combat.lastAttackTime === 0) return 1;
    
    const time = currentTime !== null ? currentTime : this.now();
    const remaining = combat.getAttackCooldownRemaining(time);
    const progress = 1 - (remaining / combat.attackCooldown);
    
    return Math.max(0, Math.min(1, progress));
  }

  /**
   * 世界坐标转屏幕坐标
   * @param {Object} worldPos - 世界坐标 {x, y}
   * @returns {Object} 屏幕坐标 {x, y}
   */
  worldToScreen(worldPos) {
    if (!this.camera) {
      return { x: worldPos.x, y: worldPos.y };
    }
    
    const viewBounds = this.camera.getViewBounds();
    return {
      x: worldPos.x - viewBounds.left,
      y: worldPos.y - viewBounds.top
    };
  }

  // ==================== 大规模战斗系统 ====================

  /**
   * 初始化大规模战斗
   * @param {Object} config - 战斗配置
   * @param {Array<Entity>} config.allies - 友军单位列表
   * @param {Array<Entity>} config.enemies - 敌军单位列表
   * @param {Object} config.battleArea - 战场区域 {x, y, width, height}
   */
  initLargeScaleBattle(config) {
    this.largeBattle = {
      active: true,
      allies: config.allies || [],
      enemies: config.enemies || [],
      battleArea: config.battleArea || { x: 0, y: 0, width: 2000, height: 2000 },
      allyMorale: 100,
      enemyMorale: 100,
      battleState: 'ongoing', // 'ongoing', 'ally_victory', 'enemy_victory'
      startTime: this.now()
    };

    // 为所有单位设置阵营标记
    for (const ally of this.largeBattle.allies) {
      ally.faction = 'ally';
      ally.isAI = true; // 标记为AI控制
    }

    for (const enemy of this.largeBattle.enemies) {
      enemy.faction = 'enemy';
      enemy.isAI = true;
    }

    Logger.log(`CombatSystem: 初始化大规模战斗 - 友军: ${this.largeBattle.allies.length}, 敌军: ${this.largeBattle.enemies.length}`);
  }

  /**
   * 更新大规模战斗
   * @param {number} deltaTime - 帧间隔时间（秒）
   * @param {number} currentTime - 当前时间（毫秒）
   */
  updateLargeScaleBattle(deltaTime, currentTime) {
    if (!this.largeBattle || !this.largeBattle.active) return;

    // 更新友军AI
    this.updateArmyAI(this.largeBattle.allies, this.largeBattle.enemies, currentTime);

    // 更新敌军AI
    this.updateArmyAI(this.largeBattle.enemies, this.largeBattle.allies, currentTime);

    // 更新战场态势
    this.updateBattleSituation();

    // 更新士气系统
    this.updateMorale(deltaTime);

    // 检查战斗结束条件
    this.checkBattleEndCondition();
  }

  /**
   * 更新军队AI
   * @param {Array<Entity>} army - 军队单位列表
   * @param {Array<Entity>} enemies - 敌军单位列表
   * @param {number} currentTime - 当前时间（毫秒）
   */
  updateArmyAI(army, enemies, currentTime) {
    for (const unit of army) {
      // 跳过死亡单位
      if (unit.isDead || unit.isDying) continue;

      // 跳过玩家控制的单位
      if (unit.type === 'player') continue;

      const combat = unit.getComponent('combat');
      if (!combat) continue;

      // 如果没有目标或目标已死亡/已不可选中（伏兵、倒地等），寻找新目标
      if (!combat.hasTarget() || this.isTargetDead(combat.target)
        || combat.target?.getComponent?.('commandState')?.stance === 'ambush'
        || !isHostileTarget(unit, combat.target)) {
        if (combat.hasTarget()) combat.clearTarget?.();
        const newTarget = this.findNearestEnemy(unit, enemies);
        if (newTarget) {
          combat.setTarget(newTarget);
        }
      }

      // 如果有目标，尝试攻击
      if (combat.hasTarget()) {
        const target = combat.target;

        // 检查是否在攻击范围内
        if (this.isInRange(unit, target, combat.attackRange)) {
          // 在范围内，尝试攻击
          if (combat.canAttack(currentTime)) {
            this.performAttack(unit, target, currentTime);
          }
        } else {
          // 不在范围内，移动到目标
          this.moveTowardsTarget(unit, target);
        }
      }
    }
  }

  /**
   * 检查目标是否死亡
   * @param {Entity} target - 目标实体
   * @returns {boolean}
   */
  isTargetDead(target) {
    if (!target) return true;
    const stats = target.getComponent('stats');
    return !stats || stats.hp <= 0 || target.isDead;
  }

  /**
   * 查找最近的敌人
   * @param {Entity} unit - 单位
   * @param {Array<Entity>} enemies - 敌军列表
   * @returns {Entity|null}
   */
  findNearestEnemy(unit, enemies) {
    const unitTransform = unit.getComponent('transform');
    if (!unitTransform) return null;

    let nearestEnemy = null;
    let nearestDistance = Infinity;

    for (const enemy of enemies) {
      // 跳过死亡敌人
      if (enemy.isDead || enemy.isDying) continue;
      // 伏兵不进入新目标池（伤害合法性仍由 isHostileTarget 处理）
      if (enemy.getComponent?.('commandState')?.stance === 'ambush') continue;

      const enemyStats = enemy.getComponent('stats');
      if (!enemyStats || enemyStats.hp <= 0) continue;

      const enemyTransform = enemy.getComponent('transform');
      if (!enemyTransform) continue;

      const dx = enemyTransform.position.x - unitTransform.position.x;
      const dy = enemyTransform.position.y - unitTransform.position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);

      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestEnemy = enemy;
      }
    }

    return nearestEnemy;
  }

  /**
   * 移动到目标
   * @param {Entity} unit - 单位
   * @param {Entity} target - 目标
   */
  moveTowardsTarget(unit, target) {
    const unitTransform = unit.getComponent('transform');
    const targetTransform = target.getComponent('transform');
    const movement = unit.getComponent('movement');

    if (!unitTransform || !targetTransform || !movement) return;

    // 计算方向
    const dx = targetTransform.position.x - unitTransform.position.x;
    const dy = targetTransform.position.y - unitTransform.position.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance > 0) {
      // 归一化方向
      const dirX = dx / distance;
      const dirY = dy / distance;

      // 设置移动速度
      movement.velocity.x = dirX * movement.speed;
      movement.velocity.y = dirY * movement.speed;
    }
  }

  /**
   * 更新战场态势
   */
  updateBattleSituation() {
    if (!this.largeBattle) return;

    // 统计存活单位数量
    const aliveAllies = this.largeBattle.allies.filter(u => !u.isDead && !u.isDying).length;
    const aliveEnemies = this.largeBattle.enemies.filter(u => !u.isDead && !u.isDying).length;

    // 计算战场态势（-1到1，负数表示敌军优势，正数表示友军优势）
    const totalUnits = aliveAllies + aliveEnemies;
    if (totalUnits > 0) {
      this.largeBattle.situation = (aliveAllies - aliveEnemies) / totalUnits;
    } else {
      this.largeBattle.situation = 0;
    }

    // 存储单位数量
    this.largeBattle.aliveAllies = aliveAllies;
    this.largeBattle.aliveEnemies = aliveEnemies;
  }

  /**
   * 更新士气系统
   * @param {number} deltaTime - 帧间隔时间（秒）
   */
  updateMorale(deltaTime) {
    if (!this.largeBattle) return;

    // 根据战场态势调整士气
    const situation = this.largeBattle.situation || 0;

    // 友军士气变化
    if (situation > 0.3) {
      // 友军优势，士气上升
      this.largeBattle.allyMorale = Math.min(100, this.largeBattle.allyMorale + 5 * deltaTime);
    } else if (situation < -0.3) {
      // 友军劣势，士气下降
      this.largeBattle.allyMorale = Math.max(0, this.largeBattle.allyMorale - 10 * deltaTime);
    }

    // 敌军士气变化
    if (situation < -0.3) {
      // 敌军优势，士气上升
      this.largeBattle.enemyMorale = Math.min(100, this.largeBattle.enemyMorale + 5 * deltaTime);
    } else if (situation > 0.3) {
      // 敌军劣势，士气下降
      this.largeBattle.enemyMorale = Math.max(0, this.largeBattle.enemyMorale - 10 * deltaTime);
    }

    // 应用士气效果到单位
    this.applyMoraleEffects(this.largeBattle.allies, this.largeBattle.allyMorale);
    this.applyMoraleEffects(this.largeBattle.enemies, this.largeBattle.enemyMorale);
  }

  /**
   * 应用士气效果
   * @param {Array<Entity>} army - 军队单位列表
   * @param {number} morale - 士气值（0-100）
   */
  applyMoraleEffects(army, morale) {
    // 士气影响攻击力和防御力
    const moraleMultiplier = 0.5 + (morale / 100) * 0.5; // 0.5x 到 1.0x

    for (const unit of army) {
      if (unit.isDead || unit.isDying) continue;

      const stats = unit.getComponent('stats');
      if (!stats) continue;

      // 存储士气加成（用于伤害计算）
      stats.moraleMultiplier = moraleMultiplier;
    }
  }

  /**
   * 检查战斗结束条件
   */
  checkBattleEndCondition() {
    if (!this.largeBattle || this.largeBattle.battleState !== 'ongoing') return;

    const aliveAllies = this.largeBattle.aliveAllies || 0;
    const aliveEnemies = this.largeBattle.aliveEnemies || 0;

    // 检查友军全灭
    if (aliveAllies === 0) {
      this.largeBattle.battleState = 'enemy_victory';
      Logger.log('CombatSystem: 战斗结束 - 敌军胜利');
      this.onBattleEnd('enemy_victory');
      return;
    }

    // 检查敌军全灭
    if (aliveEnemies === 0) {
      this.largeBattle.battleState = 'ally_victory';
      Logger.log('CombatSystem: 战斗结束 - 友军胜利');
      this.onBattleEnd('ally_victory');
      return;
    }

    // 检查士气崩溃
    if (this.largeBattle.allyMorale <= 0) {
      this.largeBattle.battleState = 'enemy_victory';
      Logger.log('CombatSystem: 战斗结束 - 友军士气崩溃');
      this.onBattleEnd('enemy_victory');
      return;
    }

    if (this.largeBattle.enemyMorale <= 0) {
      this.largeBattle.battleState = 'ally_victory';
      Logger.log('CombatSystem: 战斗结束 - 敌军士气崩溃');
      this.onBattleEnd('ally_victory');
      return;
    }
  }

  /**
   * 战斗结束回调
   * @param {string} result - 战斗结果 'ally_victory' 或 'enemy_victory'
   */
  onBattleEnd(result) {
    if (!this.largeBattle) return;

    this.largeBattle.active = false;
    this.largeBattle.endTime = this.now();
    this.largeBattle.duration = (this.largeBattle.endTime - this.largeBattle.startTime) / 1000;

    // 触发战斗结束事件（可以被外部监听）
    if (this.onBattleEndCallback) {
      this.onBattleEndCallback(result, this.largeBattle);
    }
  }

  /**
   * 设置战斗结束回调
   * @param {Function} callback - 回调函数
   */
  setOnBattleEndCallback(callback) {
    this.onBattleEndCallback = callback;
  }

  /**
   * 获取战场态势
   * @returns {Object} 战场态势信息
   */
  getBattleSituation() {
    if (!this.largeBattle) return null;

    return {
      active: this.largeBattle.active,
      aliveAllies: this.largeBattle.aliveAllies || 0,
      aliveEnemies: this.largeBattle.aliveEnemies || 0,
      allyMorale: this.largeBattle.allyMorale,
      enemyMorale: this.largeBattle.enemyMorale,
      situation: this.largeBattle.situation || 0,
      battleState: this.largeBattle.battleState
    };
  }

  /**
   * 渲染战场态势UI
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderBattleSituation(ctx) {
    if (!this.largeBattle || !this.largeBattle.active) return;

    const situation = this.getBattleSituation();
    if (!situation) return;

    // 战场态势面板位置（屏幕左上角）
    const panelX = 20;
    const panelY = 20;
    const panelWidth = 250;
    const panelHeight = 120;

    ctx.save();

    // 绘制背景
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(panelX, panelY, panelWidth, panelHeight);

    // 绘制边框
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);

    // 绘制标题
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'left';
    ctx.fillText('战场态势', panelX + 10, panelY + 25);

    // 绘制单位数量
    ctx.font = '14px Arial';
    ctx.fillStyle = '#00ff00';
    ctx.fillText(`友军: ${situation.aliveAllies}`, panelX + 10, panelY + 50);

    ctx.fillStyle = '#ff0000';
    ctx.fillText(`敌军: ${situation.aliveEnemies}`, panelX + 130, panelY + 50);

    // 绘制士气条
    const moraleBarY = panelY + 65;
    const moraleBarHeight = 15;

    // 友军士气
    ctx.fillStyle = '#333333';
    ctx.fillRect(panelX + 10, moraleBarY, 100, moraleBarHeight);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(panelX + 10, moraleBarY, situation.allyMorale, moraleBarHeight);
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('友军士气', panelX + 60, moraleBarY + 12);

    // 敌军士气
    ctx.fillStyle = '#333333';
    ctx.fillRect(panelX + 130, moraleBarY, 100, moraleBarHeight);
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(panelX + 130, moraleBarY, situation.enemyMorale, moraleBarHeight);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('敌军士气', panelX + 180, moraleBarY + 12);

    // 绘制战场态势指示器
    const indicatorY = panelY + 95;
    const indicatorWidth = 200;
    const indicatorX = panelX + 25;

    // 背景
    ctx.fillStyle = '#333333';
    ctx.fillRect(indicatorX, indicatorY, indicatorWidth, 10);

    // 态势指示器（-1到1映射到0到200）
    const indicatorPos = indicatorX + (situation.situation + 1) * 100;
    ctx.fillStyle = situation.situation > 0 ? '#00ff00' : '#ff0000';
    ctx.beginPath();
    ctx.arc(indicatorPos, indicatorY + 5, 8, 0, Math.PI * 2);
    ctx.fill();

    // 中线
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(indicatorX + 100, indicatorY);
    ctx.lineTo(indicatorX + 100, indicatorY + 10);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * 结束大规模战斗
   */
  endLargeScaleBattle() {
    if (this.largeBattle) {
      this.largeBattle.active = false;
      Logger.log('CombatSystem: 大规模战斗已结束');
    }
  }

  /**
   * 检测武器碰撞并应用反作用力
   * @param {Array<Entity>} entities - 实体列表
   */
  checkWeaponCollisions(entities) {
    if (!this.weaponRenderer || !this.enemyWeaponRenderer || !this.playerEntity) return;
    
    const playerTransform = this.playerEntity.getComponent('transform');
    if (!playerTransform) return;
    
    const currentTime = this.now();
    
    // 检查玩家武器是否被禁用
    if (this.weaponRenderer.disabled && this.weaponRenderer.disabled.active) {
      if (currentTime < this.weaponRenderer.disabled.endTime) {
        return;
      } else {
        this.weaponRenderer.disabled.active = false;
      }
    }
    
    // 获取玩家武器速度
    const playerSpeed = this.weaponRenderer.mouseMovement.speedKmh || 0;
    
    // 确定武器方向
    const weaponDirection = this.weaponRenderer.currentMouseAngle;
    
    // 计算玩家武器的位置和范围
    const playerWeaponPos = this.getWeaponTipPosition(
      playerTransform.position,
      weaponDirection,
      60
    );
    const playerWeaponRadius = 35;
    
    // 检查与所有敌人的碰撞
    for (const enemy of entities) {
      if (enemy.type !== 'enemy' || enemy.isDead || enemy.isDying) continue;
      
      const enemyTransform = enemy.getComponent('transform');
      if (!enemyTransform) continue;
      
      // 检查敌人武器是否被禁用
      const enemyDisabled = this.enemyWeaponDisabled?.get(enemy.id);
      if (enemyDisabled && enemyDisabled.active && currentTime < enemyDisabled.endTime) {
        continue;
      } else if (enemyDisabled && enemyDisabled.active) {
        enemyDisabled.active = false;
      }
      
      // 检测敌人是否在攻击
      const enemyWeaponAnimation = this.enemyWeaponRenderer.attackAnimations.get(enemy.id);
      const enemyIsAttacking = enemyWeaponAnimation && enemyWeaponAnimation.active;
      
      // 只有敌人在攻击时才检测武器碰撞
      if (!enemyIsAttacking) {
        continue;
      }
      
      // 检查碰撞冷却
      const lastCollisionTime = this.weaponCollisionCooldowns.get(enemy.id) || 0;
      if (currentTime - lastCollisionTime < 500) {
        continue;
      }
      
      // 计算敌人武器位置
      const enemyWeaponAngle = enemyWeaponAnimation.angle;
      const enemyWeaponPos = this.getWeaponTipPosition(
        enemyTransform.position,
        enemyWeaponAngle,
        50
      );
      const enemyWeaponRadius = 30;
      
      // 检测武器之间的碰撞
      const weaponDx = playerWeaponPos.x - enemyWeaponPos.x;
      const weaponDy = playerWeaponPos.y - enemyWeaponPos.y;
      const weaponDistance = Math.sqrt(weaponDx * weaponDx + weaponDy * weaponDy);
      
      if (weaponDistance < playerWeaponRadius + enemyWeaponRadius) {
        // 武器碰撞发生！
        this.weaponCollisionCooldowns.set(enemy.id, currentTime);
        
        // 获取敌人武器速度
        let enemySpeed = 30;
        const templateId = enemy.templateId || '';
        if (templateId === 'wild_dog') {
          enemySpeed = 40;
        } else if (templateId === 'soldier' || templateId === 'bandit') {
          enemySpeed = 35;
        } else if (templateId === 'starving') {
          enemySpeed = 25;
        }
        
        // 计算伤害倍率：速度<3为随机0-5，速度3-100为50%-200%递进
        const calcDamageMultiplier = (speed) => {
          if (speed < 3) {
            return null; // 返回null表示使用随机0-5伤害
          }
          // 速度3-100，倍率50%-200%
          // 线性插值：3km/h -> 0.5, 100km/h -> 2.0
          const ratio = Math.min((speed - 3) / (100 - 3), 1);
          return 0.5 + ratio * 1.5;
        };
        
        const playerMultiplier = calcDamageMultiplier(playerSpeed);
        const enemyMultiplier = calcDamageMultiplier(enemySpeed);
        
        const knockbackDir = {
          x: weaponDx / weaponDistance,
          y: weaponDy / weaponDistance
        };
        
        // 比较速度，决定胜负
        if (playerSpeed > enemySpeed) {
          // 玩家胜出
          const stats = this.playerEntity.getComponent('stats');
          const baseDamage = stats?.attack || 15;
          let finalDamage;
          let damageText;
          
          if (playerMultiplier === null) {
            finalDamage = this._rngInt(0, 5);
            damageText = `${finalDamage}`;
          } else {
            finalDamage = Math.floor(baseDamage * playerMultiplier);
            damageText = `${Math.floor(playerMultiplier * 100)}%`;
          }
          
          this.applyDamage(enemy, finalDamage, knockbackDir, `武器碰撞${damageText}`);
          
          // 禁用敌人武器3秒
          if (!this.enemyWeaponDisabled) {
            this.enemyWeaponDisabled = new Map();
          }
          this.enemyWeaponDisabled.set(enemy.id, {
            active: true,
            endTime: currentTime + 3000
          });
          
          if (enemyWeaponAnimation) {
            enemyWeaponAnimation.active = false;
          }
          
          if (this.floatingTextManager) {
            this.floatingTextManager.addText(
              playerTransform.position.x,
              playerTransform.position.y - 80,
              `${playerSpeed.toFixed(1)}km/h 胜出！`,
              '#00ff00'
            );
            this.floatingTextManager.addText(
              enemyTransform.position.x,
              enemyTransform.position.y - 80,
              `武器失效3秒`,
              '#ff4444'
            );
          }
          
        } else if (playerSpeed < enemySpeed) {
          // 敌人胜出
          const enemyStats = enemy.getComponent('stats');
          const baseDamage = enemyStats?.attack || 10;
          let finalDamage;
          let damageText;
          
          if (enemyMultiplier === null) {
            finalDamage = this._rngInt(0, 5);
            damageText = `${finalDamage}`;
          } else {
            finalDamage = Math.floor(baseDamage * enemyMultiplier);
            damageText = `${Math.floor(enemyMultiplier * 100)}%`;
          }
          
          this.applyDamage(this.playerEntity, finalDamage, { x: -knockbackDir.x, y: -knockbackDir.y }, `武器碰撞${damageText}`);
          
          // 禁用玩家武器3秒
          this.weaponRenderer.disabled = {
            active: true,
            endTime: currentTime + 3000
          };
          
          if (this.floatingTextManager) {
            this.floatingTextManager.addText(
              enemyTransform.position.x,
              enemyTransform.position.y - 80,
              `${enemySpeed}km/h 胜出！`,
              '#00ff00'
            );
            this.floatingTextManager.addText(
              playerTransform.position.x,
              playerTransform.position.y - 80,
              `武器失效3秒`,
              '#ff4444'
            );
          }
          
        } else {
          // 速度相等：双方弹开，无伤害，但显示碰撞提示
          if (this.floatingTextManager) {
            this.floatingTextManager.addText(
              (playerTransform.position.x + enemyTransform.position.x) / 2,
              (playerTransform.position.y + enemyTransform.position.y) / 2 - 50,
              '势均力敌！',
              '#ffff00'
            );
          }
          
          // 显示碰撞提示（即使没有伤害）
          this.showDamageNumber(playerTransform.position, 0, '武器碰撞[格挡]');
          this.showDamageNumber(enemyTransform.position, 0, '武器碰撞[格挡]');
        }
        
        // 弹开双方
        this.applyKnockbackToEntity(enemy, knockbackDir, 25);
        this.applyKnockbackToEntity(this.playerEntity, { x: -knockbackDir.x, y: -knockbackDir.y }, 15);
        
        // 创建碰撞火花特效
        this.createWeaponClashEffect(
          (playerWeaponPos.x + enemyWeaponPos.x) / 2,
          (playerWeaponPos.y + enemyWeaponPos.y) / 2
        );
      }
    }
  }

  /**
   * 创建武器碰撞火花特效
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   */
  createWeaponClashEffect(x, y) {
    if (!this.skillEffects || !this.skillEffects.particleSystem) return;
    
    this.skillEffects.particleSystem.emitBurst(
      {
        position: { x, y },
        velocity: { x: 0, y: 0 },
        life: 300,
        size: 5,
        color: '#ffff00',
        gravity: 0
      },
      20,
      {
        velocityRange: { min: 100, max: 180 },
        angleRange: { min: 0, max: Math.PI * 2 },
        sizeRange: { min: 3, max: 7 }
      }
    );
  }

  /**
   * 创建武器击中特效
   * @param {Object} position - 位置 {x, y}
   */
  createWeaponHitEffect(position) {
    if (!this.skillEffects || !this.skillEffects.particleSystem) return;
    
    this.skillEffects.particleSystem.emitBurst(
      {
        position: { ...position },
        velocity: { x: 0, y: 0 },
        life: 400,
        size: 4,
        color: '#ff8800',
        gravity: 50
      },
      12,
      {
        velocityRange: { min: 60, max: 120 },
        angleRange: { min: 0, max: Math.PI * 2 },
        sizeRange: { min: 3, max: 6 }
      }
    );
  }

  /**
   * 获取武器尖端位置
   * @param {Object} entityPos - 实体位置 {x, y}
   * @param {number} weaponAngle - 武器角度（弧度）
   * @param {number} weaponLength - 武器长度
   * @returns {Object} 武器尖端位置 {x, y}
   */
  getWeaponTipPosition(entityPos, weaponAngle, weaponLength) {
    return {
      x: entityPos.x + Math.cos(weaponAngle) * weaponLength,
      y: entityPos.y + Math.sin(weaponAngle) * weaponLength
    };
  }

  /**
   * 应用击退效果到实体
   * @param {Entity} entity - 实体
   * @param {Object} direction - 击退方向 {x, y}（已归一化）
   * @param {number} strength - 击退强度
   */
  applyKnockbackToEntity(entity, direction, strength) {
    const transform = entity.getComponent('transform');
    if (!transform) return;
    
    // 应用击退
    transform.position.x += direction.x * strength;
    transform.position.y += direction.y * strength;
  }

  /**
   * 添加技能影响范围指示器
   * @param {Object} casterPos - 施法者位置 {x, y}
   * @param {Object} targetPos - 技能落点位置 {x, y}
   * @param {Object} skill - 技能数据
   */
  addSkillRangeIndicator(casterPos, targetPos, skill) {
    const color = this.skillColorMap[skill.effectType] || '#ffff00';
    
    // 治疗和打坐不显示范围
    if (skill.id === 'heal' || skill.id === 'meditation') return;
    
    // 寒冰指：线性路径 + 终点圆
    if (skill.id === 'ice_finger') {
      this.skillRangeIndicators.push({
        type: 'path',
        startX: casterPos.x,
        startY: casterPos.y,
        endX: targetPos.x,
        endY: targetPos.y,
        pathWidth: 30,
        endRadius: 50,
        color: color,
        life: 2.0,
        maxLife: 2.0,
        dashOffset: 0,
        skillName: skill.name
      });
      return;
    }
    
    // 火焰掌：主AOE + 溅射范围
    if (skill.id === 'flame_palm') {
      this.skillRangeIndicators.push({
        type: 'circle',
        x: targetPos.x,
        y: targetPos.y,
        radius: skill.aoeRadius || 150,
        color: color,
        life: 2.0,
        maxLife: 2.0,
        dashOffset: 0,
        skillName: skill.name
      });
      // 溅射范围（内圈）
      this.skillRangeIndicators.push({
        type: 'circle',
        x: targetPos.x,
        y: targetPos.y,
        radius: 80,
        color: '#ffaa00',
        life: 2.0,
        maxLife: 2.0,
        dashOffset: 0,
        skillName: '溅射'
      });
      return;
    }
    
    // 其他AOE技能：圆形范围
    const aoeRadius = skill.aoeRadius || 150;
    this.skillRangeIndicators.push({
      type: 'circle',
      x: targetPos.x,
      y: targetPos.y,
      radius: aoeRadius,
      color: color,
      life: 2.0,
      maxLife: 2.0,
      dashOffset: 0,
      skillName: skill.name
    });
  }

  /**
   * 更新技能范围指示器
   * @param {number} deltaTime - 帧间隔时间（秒）
   */
  updateSkillRangeIndicators(deltaTime) {
    for (let i = this.skillRangeIndicators.length - 1; i >= 0; i--) {
      const indicator = this.skillRangeIndicators[i];
      indicator.life -= deltaTime;
      // 虚线旋转动画
      indicator.dashOffset += deltaTime * 20;
      if (indicator.life <= 0) {
        this.skillRangeIndicators.splice(i, 1);
      }
    }
  }

  /**
   * 渲染技能影响范围指示器（在世界坐标系中调用）
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文（已应用相机变换）
   */
  renderSkillRangeIndicators(ctx) {
    if (this.skillRangeIndicators.length === 0) return;

    ctx.save();
    for (const indicator of this.skillRangeIndicators) {
      // 根据剩余生命计算透明度（最后0.5秒淡出）
      let alpha = 1.0;
      if (indicator.life < 0.5) {
        alpha = indicator.life / 0.5;
      }

      if (indicator.type === 'path') {
        // 线性路径指示器（寒冰指）
        this.renderPathIndicator(ctx, indicator, alpha);
      } else {
        // 圆形AOE指示器
        this.renderCircleIndicator(ctx, indicator, alpha);
      }
    }
    ctx.restore();
  }

  /**
   * 渲染矩形/多边形范围指示器（技能形状编辑产物；2.5D Y 压扁与圆形指示器同风格）
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} indicator - { type:'rect'|'polygon', x, y, shapeData, radius, color, skillName, fillColor, dashOffset }
   * @param {number} alpha
   */
  renderShapeIndicator(ctx, indicator, alpha) {
    const shapeData = indicator.shapeData || {};
    ctx.save();
    ctx.globalAlpha = alpha * 0.6;
    ctx.strokeStyle = indicator.color;
    ctx.lineWidth = 5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -indicator.dashOffset;

    // 2.5D：Y 方向压扁 0.5 模拟俯视透视（以中心为基准）
    const flattenY = value => indicator.y + value * 0.5;
    ctx.beginPath();
    if (indicator.type === 'rect') {
      const hw = Math.max(8, Number(shapeData.width) || 0) / 2;
      const hh = Math.max(8, Number(shapeData.height) || 0) / 2;
      ctx.moveTo(indicator.x - hw, flattenY(-hh));
      ctx.lineTo(indicator.x + hw, flattenY(-hh));
      ctx.lineTo(indicator.x + hw, flattenY(hh));
      ctx.lineTo(indicator.x - hw, flattenY(hh));
    } else {
      const points = Array.isArray(shapeData.points) ? shapeData.points : [];
      if (points.length < 3) { ctx.restore(); return; }
      points.forEach(([px, py], index) => {
        if (index === 0) ctx.moveTo(indicator.x + px, flattenY(py));
        else ctx.lineTo(indicator.x + px, flattenY(py));
      });
    }
    ctx.closePath();
    if (indicator.fillColor) {
      ctx.fillStyle = indicator.fillColor;
      ctx.fill();
    }
    ctx.stroke();

    // 技能名称（顶点外接半径上方）
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = indicator.color;
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(indicator.skillName, indicator.x, indicator.y - (indicator.radius || 40) * 0.5 - 8);
    ctx.restore();
  }

  /**
   * 渲染圆形范围指示器
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} indicator
   * @param {number} alpha
   */
  renderCircleIndicator(ctx, indicator, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.6;
    ctx.strokeStyle = indicator.color;
    ctx.lineWidth = 5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -indicator.dashOffset;

    // 2.5D椭圆（纵向压扁0.5，模拟俯视透视）
    ctx.beginPath();
    ctx.ellipse(indicator.x, indicator.y, indicator.radius, indicator.radius * 0.5, 0, 0, Math.PI * 2);
    // 内部泛色填充（可选）：攻击预警用，玩家技能指示器不传 fillColor 不受影响
    if (indicator.fillColor) {
      ctx.fillStyle = indicator.fillColor;
      ctx.fill();
    }
    ctx.stroke();

    // 技能名称
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = indicator.color;
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(indicator.skillName, indicator.x, indicator.y - indicator.radius * 0.5 - 8);
    ctx.restore();
  }

  /**
   * 渲染路径范围指示器（寒冰指）
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} indicator
   * @param {number} alpha
   */
  renderPathIndicator(ctx, indicator, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.5;
    ctx.strokeStyle = indicator.color;
    ctx.lineWidth = 5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -indicator.dashOffset;

    // 计算路径方向
    const dx = indicator.endX - indicator.startX;
    const dy = indicator.endY - indicator.startY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1) { ctx.restore(); return; }

    // 2.5D法线：Y方向压扁0.5模拟俯视透视
    const nx = -dy / dist;
    const ny = dx / dist;
    const hw = indicator.pathWidth; // 半宽
    // 应用2.5D压扁到法线的Y分量
    const nx25d = nx;
    const ny25d = ny * 0.5;

    // 绘制路径矩形（2.5D虚线边框）
    ctx.beginPath();
    ctx.moveTo(indicator.startX + nx25d * hw, indicator.startY + ny25d * hw);
    ctx.lineTo(indicator.endX + nx25d * hw, indicator.endY + ny25d * hw);
    ctx.lineTo(indicator.endX - nx25d * hw, indicator.endY - ny25d * hw);
    ctx.lineTo(indicator.startX - nx25d * hw, indicator.startY - ny25d * hw);
    ctx.closePath();
    // 内部泛色填充（可选）：攻击预警用，玩家技能指示器不传 fillColor 不受影响
    if (indicator.fillColor) {
      ctx.fillStyle = indicator.fillColor;
      ctx.fill();
    }
    ctx.stroke();

    // 终点AOE椭圆（2.5D）
    ctx.beginPath();
    ctx.ellipse(indicator.endX, indicator.endY, indicator.endRadius, indicator.endRadius * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 技能名称
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = indicator.color;
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(indicator.skillName, indicator.endX, indicator.endY - indicator.endRadius * 0.5 - 8);
    ctx.restore();
  }

  // ==================== 战斗状态管理 ====================

  /**
   * 更新战斗状态
   * @param {number} deltaTime - 帧间隔时间（秒）
   * @param {Array} entities - 实体列表
   */
  updateCombatState(deltaTime, entities) {
    if (this.playerEntity?.isSoulState === true) {
      if (this.combatState.inCombat) this.exitCombat();
      return;
    }
    const currentTime = this.now() / 1000;
    const hasNearby = this.checkNearbyEnemies(entities);
    
    if (hasNearby) {
      if (!this.combatState.inCombat) {
        this.enterCombat();
      }
      this.combatState.lastCombatTime = currentTime;
      this.combatState.combatExitTimer = this.combatState.combatExitDelay;
    } else if (this.combatState.inCombat) {
      const elapsed = currentTime - this.combatState.lastCombatTime;
      this.combatState.combatExitTimer = Math.max(0, this.combatState.combatExitDelay - elapsed);
      
      if (this.combatState.combatExitTimer <= 0) {
        this.exitCombat();
        // 脱战清空全场怒气（战斗外恒 0，防跨战囤积）：player 已在 exitCombat 清零
        for (const entity of entities) {
          if (entity === this.playerEntity) continue;
          this._grantRage(entity, 0, { reset: true });
        }
      }
    }
  }

  /**
   * 检查附近是否有敌人
   * @param {Array} entities - 实体列表
   * @returns {boolean}
   */
  checkNearbyEnemies(entities) {
    if (!this.playerEntity) return false;
    
    const pt = this.playerEntity.getComponent('transform');
    if (!pt) return false;
    
    const range = this.combatState.combatRange;
    
    for (const entity of entities) {
      if (entity.type !== 'enemy' || entity.isDead || entity.isDying) continue;
      // 友军单位（placement 士兵 faction=ally / 工程物 friendly）不是玩家威胁，
      // 不计入战斗态判定——避免军团士兵驻场导致战斗态常驻、采集被禁（M4）。
      // 中立单位（faction=neutral，如野兔）不主动敌对，同样不拖玩家进战斗；
      // 玩家主动攻击命中时由 applyDamage 即时进入战斗态。
      if (entity.faction === 'ally' || entity.faction === 'friendly' || entity.faction === 'neutral') continue;

      const et = entity.getComponent('transform');
      const es = entity.getComponent('stats');
      if (!et || !es || es.hp <= 0) continue;
      
      const dx = et.position.x - pt.position.x;
      const dy = et.position.y - pt.position.y;
      if (dx * dx + dy * dy <= range * range) {
        return true;
      }
    }
    return false;
  }

  /**
   * 进入战斗状态
   */
  enterCombat() {
    this.combatState.inCombat = true;
    this.combatState.lastCombatTime = this.now() / 1000;
    this.combatState.combatExitTimer = this.combatState.combatExitDelay;
    // 拔出武器：骨骼手持位显示主手装备（PlayerSkeletonStateMapper 消费）
    if (this.playerEntity) this.playerEntity._weaponDrawn = true;
    // 开战怒气置 40（不低于现有值，防重复进战清积攒）
    this._seedRage(this.playerEntity);

    if (this.onEnterCombatCallback) {
      this.onEnterCombatCallback();
    }

    Logger.log('CombatSystem: 进入战斗状态');
  }

  /**
   * 脱离战斗状态
   */
  exitCombat() {
    this.combatState.inCombat = false;
    this.combatState.combatExitTimer = 0;
    // 收刀回背：骨骼手持位隐藏主手装备、背挂位显示（PlayerSkeletonStateMapper 消费）
    if (this.playerEntity) this.playerEntity._weaponDrawn = false;
    // 脱战清空怒气（战斗外恒 0，防跨战囤积）
    this._grantRage(this.playerEntity, 0, { reset: true });
    // M3 战果收编：本段战斗击破敌军 × 政治转化率 → 后备兵力（1 俘虏 = 1 兵力）。
    // 会战中只清计数：冻结战果的 casualties 是唯一结算输入，防止同一批敌人收编两次。
    if (this._battleEnemyKills > 0) {
      if (!this.captiveConversionSuspended && this.convertCaptives) {
        try {
          this.convertCaptives(this._battleEnemyKills);
        } catch (error) {
          console.warn('CombatSystem: 俘获转化收编失败', error);
        }
      }
      this._battleEnemyKills = 0;
    }

    if (this.onExitCombatCallback) {
      this.onExitCombatCallback();
    }

    Logger.log('CombatSystem: 脱离战斗状态');
  }

  /** 怒气增量（M2）：clamp [0,100]；reset=true 时直接清零。实体无 stats 时忽略。 */
  _grantRage(entity, amount, { reset = false } = {}) {
    const stats = entity?.getComponent?.('stats');
    if (!stats) return;
    if (reset) {
      stats.mp = 0;
      return;
    }
    stats.mp = Math.min(100, Math.max(0, (Number(stats.mp) || 0) + amount));
  }

  /** 开战怒气：置为不低于 40（只抬不清，保留已积攒怒气）。 */
  _seedRage(entity) {
    const stats = entity?.getComponent?.('stats');
    if (!stats) return;
    stats.mp = Math.max(Number(stats.mp) || 0, RAGE_START);
  }

  /**
   * AOE 半径缩放系数（M3）：施法者谋略/统御派生；操控实体（玩家/附身）叠加军团气势 P，
   * AI 施法者兵势按 0（军团气势是玩家军团概念）。
   * @param {Entity} caster
   * @returns {number} 半径乘数（缺省 1 = 基准）
   */
  _resolveAoeRadiusScale(caster) {
    const stats = caster?.getComponent?.('stats');
    if (!stats) return 1;
    const troopPressure = caster === this.playerEntity
      ? Math.max(0, Number(this.getTroopPressure?.()) || 0)
      : 0;
    return resolveAoeRadiusScale({
      intelligence: stats.intelligence,
      leadership: stats.leadership,
      troopPressure
    });
  }

  /**
   * 格挡减伤率（M4 §3.1.2）：40% + 15%·盾牌品质系数——品质取副手盾 rarity/5（0~1），
   * 不挂属性（装备驱动）。无盾时按品质 0（40% 保底）。
   * @returns {number} 减伤率 0.40~0.55
   */
  _resolveBlockReduction() {
    const equipment = this.playerEntity?.getComponent?.('equipment');
    const shield = equipment?.getEquipment?.('offhand') || equipment?.getEquipment?.('shield') || null;
    const quality = Math.min(1, Math.max(0, (Number(shield?.rarity) || 0) / 5));
    return resolveBlockReduction(quality);
  }

  /**
   * 是否在战斗中
   * @returns {boolean}
   */
  isInCombat() {
    return this.combatState.inCombat;
  }

  /**
   * 获取脱离战斗倒计时
   * @returns {number}
   */
  getCombatExitTimer() {
    return this.combatState.combatExitTimer;
  }

  /**
   * 获取脱离战斗延迟满值（秒）：timer 等于该值表示敌人仍在附近（战斗持续），小于该值表示脱战倒数中
   * @returns {number}
   */
  getCombatExitDelay() {
    return this.combatState.combatExitDelay;
  }

  /** 设置玩家主动输入锁；不会冻结 AI、环境或战斗结算。 */
  setPlayerInputLock(callback) {
    this.isPlayerInputLocked = typeof callback === 'function' ? callback : () => false;
  }

  /** 设置单一兼容受伤回调。新代码优先使用 addDamageListener。 */
  setOnDamageCallback(callback) {
    this.onDamageCallback = typeof callback === 'function' ? callback : null;
  }

  /** 订阅实际伤害事件；返回可取消函数，避免场景监听器泄漏。 */
  addDamageListener(callback) {
    if (typeof callback !== 'function') return () => {};
    this._damageListeners.add(callback);
    return () => this._damageListeners.delete(callback);
  }

  /** 订阅技能施放事件（executeSkill 校验通过即触发，含敌方施放）；返回可取消函数。 */
  addSkillCastListener(callback) {
    if (typeof callback !== 'function') return () => {};
    this._skillCastListeners.add(callback);
    return () => this._skillCastListeners.delete(callback);
  }

  /** 设置玩家死亡的唯一领域结算回调。 */
  setOnPlayerDeathCallback(callback) {
    this.onPlayerDeathCallback = typeof callback === 'function' ? callback : null;
  }

  /** 设置「玩家操纵的其他武将血量归零」回调（宿主按重伤退出战斗处理，返回 true 拦截普通死亡）。 */
  setOnControlledGeneralDownedCallback(callback) {
    this.onControlledGeneralDownedCallback = typeof callback === 'function' ? callback : null;
  }

  /**
   * 设置玩家倒地钩子（M3 3D）：单次触发点，供倒地掉落等旁路结算。
   * 与 `onPlayerDeathCallback` 相互独立——掉落失败不阻断死亡结算。
   */
  setDownedDropCallback(callback) {
    this.onDownedDropCallback = typeof callback === 'function' ? callback : null;
  }

  /**
   * 设置进入战斗回调
   * @param {Function} callback
   */
  setOnEnterCombat(callback) {
    this.onEnterCombatCallback = callback;
  }

  /**
   * 设置脱离战斗回调
   * @param {Function} callback
   */
  setOnExitCombat(callback) {
    this.onExitCombatCallback = callback;
  }

  /**
   * 设置击杀回调（敌人死亡时触发一次）
   * @param {Function} callback - (entity) => void
   */
  setOnKillCallback(callback) {
    this.onKillCallback = callback;
  }

  /**
   * 模块 18：军功击杀计数（只在 handleDeath 调用一次；敌方战斗单位才计，友军/中立/召唤/主将大旗不计）。
   * 不逐击发军功，只累计到即时战报会话，战斗结束统一结算。
   * @param {Entity} entity
   * @private
   */
  _noteMeritKill(entity) {
    if (!entity || entity.type === 'player' || entity.isMainBanner === true) return;
    if (entity._meritKillNoted === true) return;
    const player = this.playerEntity || this.battleScene?.playerEntity || null;
    if (!player || player === entity) return;
    if (!isHostileFaction(player, entity)) return;
    if (entity.meritExcluded === true) return;
    const tags = Array.isArray(entity.tags) ? entity.tags : [];
    if (entity.isSummon === true || entity.isSummoned === true
      || tags.includes('summon') || tags.includes('summoned') || tags.includes('illusion')) return;
    const hasCombat = Boolean(entity.getComponent?.('combat') || entity.getComponent?.('stats'));
    if (!hasCombat) return;
    const reports = this.battleReportSystem || null;
    if (typeof reports?.noteRealtimeKill !== 'function') return;
    const scene = this.battleScene || null;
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
  _noteCommanderSlain(entity) {
    if (!entity || entity.type === 'player') return;
    if (entity._commanderSlainNoted === true) return;
    const killInfo = classifyMeritKill(entity);
    if (!killInfo.isCommander) return;
    entity._commanderSlainNoted = true;
    const reports = this.battleReportSystem || null;
    const scene = this.battleScene || null;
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
  _notifyKill(entity) {
    if (!entity || entity.type === 'player') return;
    if (entity._killNotified) return;
    entity._killNotified = true;
    if (this.onKillCallback) {
      try {
        this.onKillCallback(entity);
      } catch (e) {
        console.warn('CombatSystem: onKillCallback 执行出错', e);
      }
    }
  }
}

