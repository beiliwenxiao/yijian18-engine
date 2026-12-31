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
 * ArmyCommandSystem - 军团指挥系统
 *
 * M1：编组选择 + 点地移动 + 命令达成倒计时。
 * M2：攻击命令姿态机——6 姿态（全速进攻/原地防守/缓慢推进/稳步撤退/抢救伤员/快速逃命）
 *     的移动与接敌行为；士兵攻击经 CombatSystem.performAttack 走正规击杀链
 *     （伤害数字/尸体/战利品/enemy.killed 事件全自动）。
 * M4：抢救伤员搬运编排（setRescueTarget + rescue 姿态 → 拖运回营地/遇敌中断）。
 * 设计文档：.trae/rules-archive/army-command-design.md
 *
 * - 编制与选择两层分离：Army→Squad（前/后/左/中/右军）→Unit 为编制；
 *   武将(自己)/全军/五军 为选择过滤器；武将不编入 Squad、不响应军团命令（ARPG 自主权）。
 * - 命令达成倒计时：所有命令非瞬时生效——下令后进入执行窗口（倒计时），
 *   全部单位到位或倒计时归零后命令达成。
 * - 移动下令不改姿态，仅设临时阵型目标点；姿态决定途中行为与接敌规则。
 * - 特殊命令已收口：玩家 HUD 不再提供建造下令入口；鹿角/挖坑/筑城/扎营由
 *   场景触发器/任务经 startConstruction() 编程驱动（未来接入 scenario.command）。
 */
import { SquadMemberComponent } from '../ecs/components/SquadMemberComponent.js';
import { CommandStateComponent, ARMY_STANCES } from '../ecs/components/CommandStateComponent.js';
import { ARMY_FORMATIONS, ARMY_FORMATION_KEYS } from './UnitCombatModifiers.js';
import {
  SquadNavigationCache,
  CollisionShapeProbe,
  partitionSquadBlocks,
  resolveEdgeBlockIndices,
  resolveSteerDirection,
  SQUAD_BLOCK_SIZE
} from './SquadNavigationCache.js';

export { ARMY_FORMATIONS };

/** 选择槽位（2026-11-25 摊平裁定：分队层作废，选择只有「武将 ⇄ 全军」一层）。 */
export const ARMY_SELECTION_SLOTS = Object.freeze([
  { key: 'commander', label: '武将' },
  { key: 'all', label: '全军' }
]);

// 站位间距 ≈ 2 个身位（用户 2026-12-22 裁定：比旧 44×28 更疏，NPC 之间留出站位范围）
const FORMATION_SPACING_X = 64;
const FORMATION_SPACING_Y = 44;   // 2.5D y 压缩
const ARRIVE_RADIUS = 26;
/** 变阵时为当前武将预留的个人安全圈：阵位不得落入圈内，避免士兵顶着玩家集结。 */
const COMMANDER_FORMATION_CLEARANCE = 56;
/** 局部避障前探距离：覆盖实体半径(12)并留余量，贴栅栏前提前侧滑绕行 */
const STEER_LOOK_AHEAD = 18;

/** 阵型槽位生成器（局部系：d=朝向前向深度、w=侧向偏移；返回 count 个 {d,w}）。 */
const FORMATION_SHAPES = {
  square(count) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
    const rows = Math.ceil(count / cols);
    return Array.from({ length: count }, (_, index) => ({
      w: ((index % cols) - (Math.min(count, cols) - 1) / 2) * FORMATION_SPACING_X,
      d: (Math.floor(index / cols) - (rows - 1) / 2) * FORMATION_SPACING_Y
    }));
  },
  wedge(count) {
    // 前窄后宽：首排 1 人（尖端在前），逐排 +1；排宽不足时末排居中截断
    const rows = [];
    let remaining = count;
    for (let row = 0; remaining > 0; row += 1) {
      const width = Math.min(row + 1, remaining);
      rows.push({ width, row });
      remaining -= width;
    }
    const total = rows.length;
    return rows.flatMap(({ width, row }) => Array.from({ length: width }, (_, col) => ({
      w: (col - (width - 1) / 2) * FORMATION_SPACING_X,
      d: ((total - 1) / 2 - row) * FORMATION_SPACING_Y
    })));
  },
  crane(count) {
    // 鹤翼：如仙鹤展开双翅——中军略靠后，左右两翼逐格向前外伸，翅尖最前
    const slots = [{ w: 0, d: -FORMATION_SPACING_Y * 0.5 }];
    for (let k = 1; k < count; k += 1) {
      const wing = Math.ceil(k / 2);
      const side = k % 2 === 1 ? 1 : -1;
      slots.push({
        w: side * wing * FORMATION_SPACING_X * 0.95,
        d: (wing - 0.5) * FORMATION_SPACING_Y * 1.15
      });
    }
    return slots;
  },
  echelon(count) {
    // 雁行：S 形一字长蛇——沿斜线展开，每 6 格折一次方向形成 S（人少时仍是一斜列/一字）
    const slots = [];
    let w = 0;
    let d = 0;
    const segment = 6;
    for (let index = 0; index < count; index += 1) {
      if (index > 0 && index % segment === 0) {
        // 折回：沿反方向斜走，形成 S 的第二个弯
        const bend = Math.floor(index / segment) % 2 === 0 ? 1 : -1;
        w -= bend * segment * FORMATION_SPACING_X * 0.5;
        d -= bend * segment * FORMATION_SPACING_Y * 0.35;
      }
      const dir = Math.floor(index / segment) % 2 === 0 ? 1 : -1;
      slots.push({ w, d });
      w += dir * FORMATION_SPACING_X * 0.9;
      d += dir * FORMATION_SPACING_Y * 0.55;
    }
    // 居中（按包围盒中心），保证阵型目标点仍是全军中心
    const minW = Math.min(...slots.map(slot => slot.w));
    const maxW = Math.max(...slots.map(slot => slot.w));
    const minD = Math.min(...slots.map(slot => slot.d));
    const maxD = Math.max(...slots.map(slot => slot.d));
    const centerW = (minW + maxW) / 2;
    const centerD = (minD + maxD) / 2;
    return slots.map(slot => ({ w: slot.w - centerW, d: slot.d - centerD }));
  },
  line(count) {
    // 横阵（原名列阵）：尽量宽的横列（上限 24 列，超出折行；每行居中）
    const cols = Math.max(1, Math.min(count, 24));
    const rows = Math.ceil(count / cols);
    return Array.from({ length: count }, (_, index) => {
      const row = Math.floor(index / cols);
      const col = index % cols;
      const rowWidth = Math.min(cols, count - row * cols);
      return {
        w: (col - (rowWidth - 1) / 2) * FORMATION_SPACING_X,
        d: (row - (rows - 1) / 2) * FORMATION_SPACING_Y
      };
    });
  },
  fishscale(count) {
    // 鱼鳞：士兵分散一些，排成椭圆——按椭圆环带均匀布点（环间错半格，层层叠进）
    const cols = Math.max(3, Math.ceil(Math.sqrt(count)));
    const rings = Math.max(1, Math.ceil(count / (cols * 2)));
    const slots = [];
    slots.push({ w: 0, d: 0 });
    let ring = 1;
    while (slots.length < count && ring <= rings + 4) {
      // 椭圆半径：横向更宽、纵向略扁（2.5D）
      const radiusW = ring * FORMATION_SPACING_X * 1.15;
      const radiusD = ring * FORMATION_SPACING_Y * 1.6;
      const circumference = Math.PI * (radiusW + radiusD);
      const slotsOnRing = Math.max(6, Math.round(circumference / FORMATION_SPACING_X));
      for (let i = 0; i < slotsOnRing && slots.length < count; i += 1) {
        const angle = (i / slotsOnRing) * Math.PI * 2 + (ring % 2 === 1 ? 0 : Math.PI / slotsOnRing);
        slots.push({ w: Math.cos(angle) * radiusW, d: Math.sin(angle) * radiusD });
      }
      ring += 1;
    }
    return slots.slice(0, count);
  },
  three_lanes(count) {
    // 三路纵队：左 / 中 / 右三路分列，每路按纵深成行（路内前后对齐，路间留出间隔）
    const lanes = 3;
    const perLane = Array.from({ length: lanes }, () => 0);
    // 依次把人补到最短的一路，保证三路人数均衡
    for (let index = 0; index < count; index += 1) {
      let target = 0;
      for (let lane = 1; lane < lanes; lane += 1) {
        if (perLane[lane] < perLane[target]) target = lane;
      }
      perLane[target] += 1;
    }
    const maxRows = Math.max(1, ...perLane);
    const slots = [];
    let remaining = count;
    for (let lane = 0; lane < lanes && remaining > 0; lane += 1) {
      const rows = perLane[lane];
      for (let row = 0; row < rows; row += 1) {
        slots.push({
          w: (lane - 1) * FORMATION_SPACING_X * 2.2,
          d: (row - (maxRows - 1) / 2) * FORMATION_SPACING_Y
        });
        remaining -= 1;
      }
    }
    return slots;
  },
  circle(count) {
    // 圆阵：首格居中（近战排序自动落中军），环形逐圈外扩
    const slots = [{ w: 0, d: 0 }];
    let ring = 1;
    while (slots.length < count && ring <= 12) {
      const radius = ring * 38;
      const slotsOnRing = Math.max(6, Math.round((2 * Math.PI * radius) / 44));
      for (let i = 0; i < slotsOnRing && slots.length < count; i += 1) {
        const angle = (i / slotsOnRing) * Math.PI * 2 - Math.PI / 2;
        slots.push({ w: Math.cos(angle) * radius, d: Math.sin(angle) * radius });
      }
      ring += 1;
    }
    return slots.slice(0, count);
  }
};

/** 局部偏移 → 世界坐标（前向对齐 facing，侧向取其垂直向量；未就绪时退化为原网格布局）。 */
function rotateFormationOffset(offset, facing) {
  const fx = Number.isFinite(facing?.x) ? facing.x : 0;
  const fy = Number.isFinite(facing?.y) ? facing.y : 1;
  const length = Math.hypot(fx, fy) || 1;
  const nx = fx / length;
  const ny = fy / length;
  // 前向 = (nx, ny)，侧向 = 前向右转 90°（默认朝向 down 时与旧网格逐点一致）
  return { x: nx * offset.d + ny * offset.w, y: ny * offset.d - nx * offset.w };
}

/** 行军看门狗：段内无任何单位抵达进展的容忍窗口（人群互挤/障碍卡位时强制推进，保剧情链）。 */
const MARCH_STALL_MS = 5000;
const PICK_RADIUS = 30;
const SOLDIER_BASE_SPEED = 90;    // 士兵 stats.speed 缺省回退基准（搬运/姿态机速度用）
/** 伏兵接敌距离：敌军进入此范围即解除埋伏并转入进攻。 */
export const AMBUSH_ENGAGE_RADIUS = 96;

// ─── 战前预设（M5-3，设计文档 §11.1.6）─────────────────────
/** 预设可选姿态：跟随武将 + 玩家可见 4 姿态（§11.1.5 姿态收敛；flee=紧急按钮、rescue=剧情专用，不入预设）。 */
export const SQUAD_PRESET_OPTIONS = Object.freeze([
  { key: 'escort', label: '跟随' },
  { key: 'assault', label: '全速进攻' },
  { key: 'hold', label: '原地防守' },
  { key: 'advance', label: '缓慢推进' },
  { key: 'retreat', label: '稳步撤退' }
]);
const PRESET_STANCE_KEYS = new Set(SQUAD_PRESET_OPTIONS.map(option => option.key));

// ─── 搬运玩法（M4，设计文档 §2.3；担架载具化改造）─────────────────────────
const CARRY_FORM_RADIUS = 34;     // 搬运者需贴近伤员的担架位半径
const CARRY_MIN_CARRIERS = 2;     // 至少 2 名救援士兵到位才能抬运
const CARRY_GOAL_RADIUS = 30;     // 伤员抵达救援目标点判定半径
// 担架载具（玩家驾驶）：伤员周围触发框——任意编队士兵走近即自动上担架，无需下令；
// 挂载后两名担架兵为「载具」、伤员为乘客，由玩家亲自驾驶组合体移动回营地。
const CARRY_RECRUIT_RADIUS = 96;  // 触发框半径（相对倒地伤员）
const CARRY_FORM_OFFSET = 18;     // 担架位：两名担架兵相对伤员航向的横向半间距

/**
 * 姿态行为参数表（语义见设计文档 §2.2）：
 * - speedMultiplier  移动速度系数
 * - aggroRadius      接敌警戒半径（Infinity=全图索敌；0=不索敌）
 * - leashRadius      脱离追击半径（相对驻守点；Infinity=不脱锁）
 * - engageWhileMove  是否移动中反击（边撤边战）
 */
const STANCE_PROFILES = Object.freeze({
  assault: { speedMultiplier: 1.25, aggroRadius: Infinity, leashRadius: Infinity, engageWhileMove: false },
  hold:    { speedMultiplier: 1.0,  aggroRadius: 220,       leashRadius: 320,       engageWhileMove: false },
  advance: { speedMultiplier: 0.6,  aggroRadius: 260,       leashRadius: Infinity,  engageWhileMove: false },
  charge:  { speedMultiplier: 1.6,  aggroRadius: Infinity,  leashRadius: Infinity,  engageWhileMove: false },
  retreat: { speedMultiplier: 0.8,  aggroRadius: 160,       leashRadius: Infinity,  engageWhileMove: true },
  rescue:  { speedMultiplier: 0.9,  aggroRadius: 160,       leashRadius: Infinity,  engageWhileMove: false },
  garrison: { speedMultiplier: 1.0, aggroRadius: 260,       leashRadius: 480,       engageWhileMove: false },
  escort:  { speedMultiplier: 1.05, aggroRadius: 240,       leashRadius: 320,       engageWhileMove: false },
  // 伏兵：原地不动、不主动索敌；近身接敌后由 _updateUnitStance 解除并反打
  ambush:  { speedMultiplier: 1.0,  aggroRadius: 0,         leashRadius: 0,         engageWhileMove: false },
  flee:    { speedMultiplier: 1.5,  aggroRadius: 0,         leashRadius: 0,         engageWhileMove: false }
});

/**
 * Tab/手柄 循环选择序列（摊平后与选择槽一致：武将⇄全军；军队无命令时快速切回武将）。
 * 保留常量名兼容既有引用，序列收敛为两层。
 */
export const SQUAD_SELECTION_CYCLE = Object.freeze(['commander', 'all']);

/**
 * 随行小队 10×10 网格偏移（模块 3 §4.1：随行上限 100 = 10×10 网格）。
 * 纯函数供 HUD 与阵型复用：索引按行优先展开，x 以列中心对齐，y 逐行下移（2.5D 压缩）。
 * @param {number} index - 0 起的成员序号
 * @param {number} [cols=10] - 列数（缺省 10）
 * @returns {{x:number, y:number}} 相对网格中心的局部偏移
 */
export function getCompanionGridOffset(index, cols = 10) {
  const safeCols = Math.max(1, Math.floor(Number(cols) || 10));
  const safeIndex = Math.max(0, Math.floor(Number(index) || 0));
  const row = Math.floor(safeIndex / safeCols);
  const col = safeIndex % safeCols;
  return {
    x: (col - (safeCols - 1) / 2) * FORMATION_SPACING_X,
    y: row * FORMATION_SPACING_Y
  };
}

/** 意图指令的"集结"判定半径：右键点武将附近 = 回归跟随。 */
const INTENT_REGROUP_RADIUS = 80;
/** 跟随武将的最小距离（用户裁定 2-3 个身位，不贴身；身位≈士兵碰撞体 24-30px）。 */
const ESCORT_FOLLOW_MIN_DIST = 64;
/** 主将大旗跟随距离：原 64px 跟随基准的 3 倍（192 世界像素），且始终落在主将背后。 */
const BANNER_REAR_FOLLOW_DIST = ESCORT_FOLLOW_MIN_DIST * 3;

/** 静止时 sprite.direction → 背后方向单位向量（主将左转 left→+x 在右，主将右转 right→-x 在左）。 */
const REAR_FACING_UNIT = Object.freeze({
  up: Object.freeze({ x: 0, y: 1 }),
  down: Object.freeze({ x: 0, y: -1 }),
  left: Object.freeze({ x: 1, y: 0 }),
  right: Object.freeze({ x: -1, y: 0 }),
  'up-left': Object.freeze({ x: Math.SQRT1_2, y: Math.SQRT1_2 }),
  'up-right': Object.freeze({ x: -Math.SQRT1_2, y: Math.SQRT1_2 }),
  'down-left': Object.freeze({ x: Math.SQRT1_2, y: -Math.SQRT1_2 }),
  'down-right': Object.freeze({ x: -Math.SQRT1_2, y: -Math.SQRT1_2 })
});

/** 主将背后偏移：移动中按实时速度反向（转向即时生效），静止时保持最后朝向 sprite.direction。 */
function resolveCommanderRearOffset(commander, distance) {
  const velocity = commander?.getComponent?.('movement')?.velocity;
  const vx = Number(velocity?.x) || 0;
  const vy = Number(velocity?.y) || 0;
  if (Math.hypot(vx, vy) > 0.5) {
    const len = Math.hypot(vx, vy);
    return { x: (-vx / len) * distance, y: (-vy / len) * distance };
  }
  const sprite = commander?.getComponent?.('sprite') || null;
  const vec = REAR_FACING_UNIT[String(sprite?.direction || '').toLowerCase()];
  if (vec) return { x: vec.x * distance, y: vec.y * distance };
  return { x: sprite?.flipX === true ? distance : -distance, y: 0 };
}

/**
 * 特殊命令建造定义（收口后无玩家 HUD 入口）：
 * 由场景触发器/任务经 startConstruction() 编程驱动（放置点由任务数据给出）。
 */
export const ARMY_CONSTRUCTION_DEFS = Object.freeze([
  { key: 'caltrops', label: '鹿角', buildTime: 2, footprint: 26 },
  { key: 'pit', label: '挖坑', buildTime: 2.5, footprint: 30 },
  { key: 'fortify', label: '筑城', buildTime: 5, footprint: 44 },
  // 箭塔（2026-12-04）：守城战核心工事——建成后自动对射程内最近敌军施射。
  // 作战参数挂在命令定义上（塔与工程物同源），完成回调 registerTower 注册运行态。
  {
    key: 'tower', label: '箭塔', buildTime: 8, footprint: 34,
    attackRange: 260, attackDamage: 6, attackInterval: 1.6
  },
  { key: 'camp', label: '扎营', buildTime: 4, footprint: 40 },
  // 主将大旗农垦水利（nonBlocking：完工入 FoodLedger 季收田/灌溉渠，不占寻路阻挡位、不走通用建筑块外观）
  { key: 'farmReclaim', label: '开垦屯田', buildTime: 6, footprint: 120, nonBlocking: true },
  { key: 'canalDig', label: '开挖水渠', buildTime: 6, footprint: 120, nonBlocking: true }
]);

const ATTACK_RANGE_PADDING = 8;
/** 兵种推断阈值：攻击距离 ≥ 此值判为远程（弓手 90+），以下判为近战（刀枪 24~64）。
 *  enemy 定义可用 unitClass（'melee' | 'ranged'）显式声明，优先于推断。 */
export const RANGED_ATTACK_RANGE = 80;
const UNIT_CLASS_MELEE = 'melee';
const UNIT_CLASS_RANGED = 'ranged';
const UNIT_CLASS_CAVALRY = 'cavalry';
/** 主将面向（MovementComponent.facing）→ 阵型朝向。 */
const FORMATION_FACING = Object.freeze({
  down: Object.freeze({ x: 0, y: 1 }),
  up: Object.freeze({ x: 0, y: -1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 })
});

/** 兵种解析：显式声明优先，其次按攻击距离推断；非法值回退推断。
 *  cavalry 也是合法声明值（兵种克制表/骑兵冲锋识别按它判定，不能落入推断被抹成 melee）。 */
export function resolveUnitClass(entity, declared = '') {
  if (declared === UNIT_CLASS_MELEE || declared === UNIT_CLASS_RANGED || declared === UNIT_CLASS_CAVALRY) return declared;
  const range = Number(entity?.getComponent?.('combat')?.attackRange ?? entity?.attackRange);
  return Number.isFinite(range) && range >= RANGED_ATTACK_RANGE ? UNIT_CLASS_RANGED : UNIT_CLASS_MELEE;
}

export class ArmyCommandSystem {
  /**
   * @param {Object} [config]
   * @param {Object|null} [config.camera] - 相机（worldToScreen 由 HUD 使用）
   */
  constructor({ camera = null, now = null } = {}) {
    // 挂钟注入：军令姿态机/建造计时统一走 this.now()，可注入以支持测试/暂停。
    // 必须与 CombatSystem/EnemySkillDirector/EntityRenderer2D 同基准（performance.now()）——
    // 姿态机把 now 透传 performAttack 写 combat.lastAttackTime；此前默认 Date.now() 与
    // 渲染层的 performance.now() 口径混用，军团士兵一经攻击冷却剩余 ≈ Date.now() 量级
    // （头顶倒计时条显示「1768350311.1s」并常驻，每帧几十次 fillText = 渲染热点）。
    this.now = now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.camera = camera;
    this.combatSystem = null;
    /** @type {Array<Object>} 敌对实体候选（每帧由场景同步） */
    this.enemies = [];
    /** @type {Map<string, {entity: Object, armyId: string, formationIndex: number}>} */
    this.units = new Map();
    this.selectionSlot = 'commander';
    /** 阵型档位（ARMY_FORMATIONS 之一；指挥条切换，控制整队站位形状与战斗加成） */
    this.formation = 'square';
    /** @type {Set<string>|null} 框选/点选的自定义单位集（entityId） */
    this.customSelection = null;
    /** @type {null|{goal:{x,y}, duration:number, countdown:number, unitIds:string[], done:boolean}} */
    this.activeOrder = null;
    /** 手柄命令面板的待确认姿态（RB 循环、A 确认） */
    this.pendingStance = null;
    /** 已完成的工程物（{id,commandKey,pos,footprint}）——isBlockedAt 阻挡源 */
    this.constructions = [];
    /** @type {null|{commandKey,def,pos:{x,y},phase:'moving'|'building',countdown,total,builders:string[],done:boolean}} */
    this.constructionJob = null;
    this._constructionSequence = 0;
    this.onConstructionComplete = null; // (commandKey,pos,def) => void，由场景注入生成工程物实体
    /** 已建成的箭塔运行态（registerTower 注册）：{pos,range,damage,interval,cooldown,sequence}。
     *  塔是逻辑工程物（无实体，_drawConstructions 自绘造型），射击由 updateTowers 每帧推进。 */
    this.towers = [];
    /** 箭塔射击特效回调：({from:{x,y}, to:{x,y}}) => void——场景注入投射箭矢表现 */
    this.onTowerShoot = null;
    this._towerSequence = 0;
    /** @type {null|{entity:Object, goal:{x,y}|null, regionId:string|null, carrying:boolean, bearers:string[], heading:{x,y}}} 搬运目标（倒地伤员，M4；担架载具化后 bearers=担架兵实体 id） */
    this.rescueTarget = null;
    /** 搬运完成/中断回调：(payload) => void，由场景注入（触发 enterRegion / 提示） */
    this.onRescueComplete = null;
    this.onRescueInterrupt = null;
    /** 担架挂载/解散回调（担架载具）：挂载=伤员登上担架接管移动；解散=伤员重新倒地等待再挂载 */
    this.onCarryStart = null;
    this.onCarryEnd = null;
    this._carryStarted = false;
    /** 武将实体提供器（escort 跟随锚点；场景装配注入，M5） */
    this._commanderProvider = null;
    /** @type {Record<string, string>} 战前预设：per 军默认战术姿态（armyId → 姿态；M5-3，开战自动应用） */
    this.armyPresets = {};
    /** 战斗态中预设是否已应用（战斗结束回 escort 时清位） */
    this.presetsActive = false;
    /** @type {null|{armyId:string, waypoints:Array<{x,y}>, index:number, done:boolean, source:string}} 行军任务（scenario 为剧情行军，strategicOrder 为战略令表现层行军） */
    this.marchMission = null;
    /** 玩家右键短按接管旧战略令钩子（由场景装配注入） */
    this._playerOrderTakeoverHook = null;
    /** 行军抵达终点回调：({armyId}) => void，由场景注入（fire armyMarchArrived 剧情事件） */
    this.onMarchComplete = null;
    /** 玩家军团 id（companionRule.armyId，由 SceneArmyCommandFlow.attach 注入）：
     *  该军单位即军团名册——开战/行军抵达按名册档位恢复，旧编组选择入口不接管 */
    this._playerArmyId = '';
    /** 军团名册档位提供器：行军完成后军团单位按此恢复档位（归队继续跟随/进攻） */
    this._companionStanceProvider = null;
    /** 伏兵受击解除监听（随 setCombatSystem 替换解绑）。 */
    this._damageUnsubscribe = null;
    /** 队伍寻路缓存：方阵区块 + 射线边缘绕行 + 格子缓存（不采用 A*，不逐 NPC 重算） */
    this.squadNavigation = new SquadNavigationCache({
      cellSize: 64,
      probeStep: 24,
      maxSteps: 120,
      maxEntries: 2048
    });
    /** 场景地形碰撞形状提供器（SceneArmyCommandFlow.attach 注入；未注入时仅工程物阻挡） */
    this._collisionShapeProvider = null;
    this._collisionProbe = null;
    /** 营地栅栏门洞引导提供器：({from,to})=>({x,y}|null)；被栅栏环隔断时返回下一步绕行路点 */
    this._fenceNavigationProvider = null;
    /** 当前军团移动路线：中心线 + 每人阵型偏移 + 边缘区块探针偏移（orderMove / 行军段设置） */
    this._armyRoute = null;
    this._armyRouteNext = null;
    /** 共享 NPC 队伍编制（场景级：与 AISystem 共用，提供 10 人队/大队槽位与敌人队伍归属） */
    this._npcSquads = null;
    /** 主将大旗指挥范围提供器 (entity) => {x,y,radius,armyId}|null（SceneArmyCommandFlow 注入） */
    this._commandBannerProvider = null;
    /** 每帧缓存：同行小队聚焦的敌人队伍 / 跟随阵位（避免逐单位重复扫描；Map 复用，每帧 clear） */
    this._squadTargetCache = new Map();
    this._escortPointCache = null;
  }

  /** 注入共享 NPC 队伍编制（SceneGameplaySystemAssembler 装配）。 */
  setNpcSquadSystem(npcSquads) {
    this._npcSquads = npcSquads || null;
  }

  /** 注入主将大旗指挥范围提供器（站立大旗才返回范围；无大旗返回 null）。 */
  setCommandBannerProvider(provider) {
    this._commandBannerProvider = typeof provider === 'function' ? provider : null;
  }

  /** 该单位所属军团当前站立大旗的指挥范围；无大旗/已倒旗返回 null。 */
  _resolveCommandBanner(entity) {
    if (!this._commandBannerProvider || !entity) return null;
    try {
      return this._commandBannerProvider(entity) || null;
    } catch (error) {
      return null;
    }
  }

  /**
   * 单位是否处于所属军团大旗指挥笼罩内（无大旗/未注入提供器视为在范围内）。
   * aura 带 ellipse（归一化 {a,b,cos,sin}）时按斜 45° 2.5D 椭圆判定（与营地同形、同半径）；
   * 缺 ellipse 时回退正圆距离（兼容未提供椭圆的旧提供器/单测）。
   */
  isInCommandRange(entity, banner = null) {
    const aura = banner || this._resolveCommandBanner(entity);
    if (!aura) return true;
    const pos = entity?.getComponent?.('transform')?.position;
    if (!pos) return true;
    const radius = Number(aura.radius) || 0;
    if (!(radius > 0)) return true;
    const dx = pos.x - aura.x;
    const dy = pos.y - aura.y;
    const ellipse = aura.ellipse;
    if (ellipse && Number(ellipse.a) > 0 && Number(ellipse.b) > 0) {
      const cos = Number.isFinite(ellipse.cos) ? ellipse.cos : Math.cos(Number(ellipse.rotation) || 0);
      const sin = Number.isFinite(ellipse.sin) ? ellipse.sin : Math.sin(Number(ellipse.rotation) || 0);
      // 投影到椭圆长/短轴局部系再判归一化距离（椭圆旋转仅几度，但一律按完整旋转处理）
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const halfA = ellipse.a * radius;
      const halfB = ellipse.b * radius;
      return (u * u) / (halfA * halfA) + (v * v) / (halfB * halfB) <= 1;
    }
    return Math.hypot(dx, dy) <= radius;
  }

  /** 注入场景地形碰撞形状提供器（地形/栅栏/建筑碰撞多边形）。 */
  setCollisionShapesProvider(provider) {
    this._collisionShapeProvider = typeof provider === 'function' ? provider : null;
    this._collisionProbe = this._collisionShapeProvider
      ? new CollisionShapeProbe(this._collisionShapeProvider)
      : null;
    this.squadNavigation?.reset();
  }

  /** 注入营地栅栏门洞引导提供器：被栅栏环隔开时先绕开放营门，再回目标。 */
  setFenceNavigationProvider(provider) {
    this._fenceNavigationProvider = typeof provider === 'function' ? provider : null;
  }

  /**
   * 栅栏环隔断时的门洞引导目标：目标被栅栏/关门隔开时按开放营门绕行。
   * provider 返回完整路点列表（{points, signature}）；实体内缓存当前路点下标，
   * 到达 18px 内推进下一点；路线为空（已到目标同侧/直线可通）即清缓存回直线目标。
   */
  _resolveFenceGuidedTarget(entity, from, target) {
    const provider = this._fenceNavigationProvider;
    if (!provider) return target;
    let state = entity?._fenceRoute || null;
    let info = null;
    try {
      info = provider({ from, to: target, entity, state });
    } catch (error) {
      info = null;
    }
    if (!info) {
      if (entity) entity._fenceRoute = null;
      return target;
    }
    if (info.reuse === true && state) {
      // 栅栏/营门状态未变：复用已缓存路点，仅推进下标（避免每帧重算绕行路线）
    } else {
      const points = Array.isArray(info.points) ? info.points : null;
      if (!points || points.length === 0) {
        if (entity) entity._fenceRoute = null;
        return target;
      }
      state = { signature: String(info.signature ?? ''), points, index: 0 };
      if (entity) entity._fenceRoute = state;
    }
    while (state.index < state.points.length) {
      const point = state.points[state.index];
      if (!point || Math.hypot(from.x - point.x, from.y - point.y) > 18) break;
      state.index += 1;
    }
    if (state.index >= state.points.length) {
      // 本段路线已走完：清缓存，下一帧按当前所在侧重新判定（通常已回目标同侧 → 直达）
      if (entity) entity._fenceRoute = null;
      return target;
    }
    const point = state.points[state.index];
    if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) {
      if (entity) entity._fenceRoute = null;
      return target;
    }
    return { x: Number(point.x), y: Number(point.y) };
  }

  /** 寻路阻挡签名：地形碰撞集合身份 + 工程物数量（任一变化，寻路缓存失效）。
   *  同一帧内缓存：避免 updateStances/plan 等多处调用重复扫描场景碰撞形状列表。 */
  _navigationSignature() {
    if (this._cachedNavSignature != null) return this._cachedNavSignature;
    const shapesSignature = this._collisionProbe ? this._collisionProbe.signature() : '0';
    this._cachedNavSignature = `${shapesSignature}|${this.constructions.length}`;
    return this._cachedNavSignature;
  }

  /** 寻路阻挡查询：地形碰撞多边形（先签名同步）+ 已建成工程物占位。 */
  _isNavigationBlocked(x, y) {
    if (this._collisionProbe?.isBlocked(x, y) === true) return true;
    return this.isBlockedAt(x, y, 12);
  }

  setCombatSystem(combatSystem) {
    if (this.combatSystem === combatSystem) return;
    try { this._damageUnsubscribe?.(); } catch { /* best-effort */ }
    this._damageUnsubscribe = null;
    this.combatSystem = combatSystem || null;
    // 伏兵受击即解除（即使攻击者不是当前索敌目标）；监听随系统替换解绑，防重复。
    this._damageUnsubscribe = this.combatSystem?.addDamageListener?.(
      event => this._handleCombatDamage(event)
    ) || null;
  }

  _handleCombatDamage(event) {
    const target = event?.target;
    const command = target?.getComponent?.('commandState');
    if (!command || command.stance !== 'ambush') return;
    this.releaseAmbush({ entity: target, reason: 'damaged' });
  }

  /**
   * 解除埋伏：单实体或整军。解除点是唯一允许写 stance 的状态切换点；
   * 同时清掉埋伏驻点/目标，转入 assault 接敌。
   */
  releaseAmbush({ armyId = null, entity = null, reason = 'engaged' } = {}) {
    let released = 0;
    const releaseOne = candidate => {
      const command = candidate?.getComponent?.('commandState');
      if (!command || command.stance !== 'ambush') return;
      command.stance = 'assault';
      command.goal = null;
      command.post = null;
      released += 1;
    };
    if (entity) releaseOne(entity);
    else {
      for (const unit of this.units.values()) {
        if (armyId && unit.armyId !== armyId) continue;
        releaseOne(unit.entity);
      }
    }
    if (released > 0) this.onAmbushReleased?.({ armyId, entity, reason, count: released });
    return { ok: true, released };
  }


  /** 注入玩家军团 id（场景装配设置）；空串 = 未配置军团名册。 */
  setPlayerArmyId(armyId) {
    this._playerArmyId = typeof armyId === 'string' ? armyId.trim() : '';
  }

  getPlayerArmyId() { return this._playerArmyId; }

  /** 切换阵型档位（非法 key 忽略）；**切换即整队变形**——留守档单位走向新阵位。 */
  setFormation(key) {
    const formationKey = String(key || '').trim();
    if (ARMY_FORMATION_KEYS.has(formationKey) && formationKey !== this.formation) {
      this.formation = formationKey;
      this._reformFormation();
    }
    return this.formation;
  }

  /**
   * 切阵即变形（2026-12-06 用户裁定「选择阵型时，士兵要真的移动起来，组成阵型」；
   * 2026-12-17 补充「所有变阵以武将为中心」）：玩家军团留守档（hold）单位以当前
   * 武将位置为一次性阵心走向新阵型点（无武将回退军质心；goal+驻点同步更新——到达
   * 即驻新位，脱战回归也对齐新阵），并为武将保留安全圈；武将之后移动不会拖动这些
   * 驻点。接敌/行军/搬运/施工中的单位不打扰（其下一次移动下令自然使用新阵型）。
   * 跟随档（escort）由 _escortFollowPoint 每帧重算跟随点，切阵后自动展开新阵型。
   */
  _reformFormation() {
    const armyId = this._playerArmyId;
    const commander = this._getCommander();
    const commanderPosition = commander?.getComponent?.('transform')?.position || null;
    const units = [...this.units.values()]
      .filter(unit => {
        if (armyId && unit.armyId !== armyId) return false;
        const entity = unit.entity;
        if (!entity || entity.isDead === true || entity.isDying === true) return false;
        // 玩家正在操控的武将保持自主移动，不参与变阵。
        if (entity === commander) return false;
        const command = entity.getComponent?.('commandState');
        if (!command || command.stance !== 'hold' || command.carryState === 'carrying') return false;
        const job = this.constructionJob;
        return !(job && !job.done && job.builders.includes(entity.id));
      })
      .map(unit => unit.entity);
    if (!units.length) return;
    // 变阵是就地重排，不走整队共享路线（清掉旧移动路线）
    this._armyRoute = null;
    this._armyRouteNext = null;
    let sumX = 0;
    let sumY = 0;
    let samples = 0;
    for (const entity of units) {
      const position = entity.getComponent?.('transform')?.position;
      if (!position) continue;
      sumX += position.x;
      sumY += position.y;
      samples += 1;
    }
    if (!samples) return;
    // 阵心优先 = 当前武将位置（用户裁定：所有变阵以武将为中心）；武将无效时才回退军质心。
    // 注意：这里只决定本次变阵的展开中心，不把 hold 驻点每帧黏到武将身上——未选「跟随」时
    // 武将之后移动，士兵仍驻守本次生成的阵位。
    const goal = commanderPosition
      ? { x: commanderPosition.x, y: commanderPosition.y }
      : { x: sumX / samples, y: sumY / samples };
    const points = this._formationPoints(goal, units);
    const facing = this._formationFacing(goal, units);
    units.forEach((entity, index) => {
      const command = entity.getComponent?.('commandState');
      const point = this._clearCommanderPersonalSpace(
        commanderPosition, points[index] || goal, facing
      );
      command.goal = { x: point.x, y: point.y };
      command.post = { x: point.x, y: point.y };
    });
  }

  /**
   * 把落入当前武将安全圈的阵位沿径向移出圈外；圆心槽位使用武将正后方作为方向。
   * 只调整阵位，不改武将位置；士兵到位后不会继续顶着玩家集结。
   */
  _clearCommanderPersonalSpace(commanderPosition, point, facing = null) {
    if (!commanderPosition || !point) return point;
    let dx = point.x - commanderPosition.x;
    let dy = point.y - commanderPosition.y;
    let distance = Math.hypot(dx, dy);
    if (distance >= COMMANDER_FORMATION_CLEARANCE) return point;
    if (distance <= 0.01) {
      // 朝向前向量的反方向 = 武将身后；facing 缺省朝下时身后为屏幕上方。
      const fx = Number.isFinite(facing?.x) ? facing.x : 0;
      const fy = Number.isFinite(facing?.y) ? facing.y : 1;
      dx = -fx;
      dy = -fy;
      distance = Math.hypot(dx, dy) || 1;
    }
    return {
      x: commanderPosition.x + dx / distance * COMMANDER_FORMATION_CLEARANCE,
      y: commanderPosition.y + dy / distance * COMMANDER_FORMATION_CLEARANCE
    };
  }

  getFormation() { return this.formation; }

  /**
   * 实体战斗画像（CombatSystem 兵种克制/阵型加成消费）：
   * 编组单位返回兵种声明 + 当前阵型；未编组实体返回 null（调用方按组件推断兵种）。
   * 主将大旗指挥笼罩：只有处于站立大旗指挥范围内的单位才享受阵型加成；
   * 脱离指挥范围（或大旗已倒下）阵型加成回退为方阵基准 1.0。
   */
  getCombatProfile(entity) {
    const unit = entity?.id != null ? this.units.get(entity.id) : null;
    if (!unit) return null;
    const banner = this._resolveCommandBanner(entity);
    const inCommand = this.isInCommandRange(entity, banner);
    return {
      unitClass: unit.unitClass || '',
      formation: inCommand ? this.formation : 'square',
      inCommand
    };
  }

  /** 是否军团名册单位（armyId 即军团 id）。 */
  _isPlayerLegion(unit) {
    return Boolean(this._playerArmyId) && unit?.armyId === this._playerArmyId;
  }

  /** 注入军团名册档位提供器（场景装配设置：() => companionSquadSystem.getStance()）。 */
  setCompanionStanceProvider(provider) {
    this._companionStanceProvider = typeof provider === 'function' ? provider : null;
  }

  /**
   * 将领结束玩家操控、切回 AI 时恢复军团当前档位。
   * 玩家操控期间其军令状态被跳过，不能带着切换前的旧 goal/post 归队：
   * hold 以当前位置为新驻点，escort 交给武将锚点，其余进攻/推进/撤退清空旧移动目标。
   */
  resumeUnitCommand(entity, stanceKey = null) {
    if (!entity?.id) return { ok: false, code: 'unitMissing' };
    const unit = this.units.get(entity.id);
    if (!unit) return { ok: false, code: 'unitNotRegistered' };
    const command = entity.getComponent?.('commandState');
    const transform = entity.getComponent?.('transform');
    if (!command || !transform) return { ok: false, code: 'commandMissing' };
    let stance = stanceKey || this._companionStanceProvider?.() || command.stance || 'hold';
    // 骑兵冲锋只作用于骑兵：非骑兵回切 AI 时不被名册 charge 档位波及
    if (!stanceKey && stance === 'charge' && !this.isCavalryUnit(entity)) {
      stance = command.stance || 'hold';
    }
    command.stance = stance;
    command.goal = null;
    command.carryState = null;
    if (stance === 'hold' || stance === 'ambush') {
      command.post = { x: transform.position.x, y: transform.position.y };
    } else if (stance === 'escort' || stance === 'assault' || stance === 'advance'
      || stance === 'charge' || stance === 'retreat') {
      command.post = null;
    }
    return { ok: true, stance };
  }

  /** 注入武将实体提供器（escort 跟随锚点；由场景装配设置）。 */
  setCommanderProvider(provider) { this._commanderProvider = typeof provider === 'function' ? provider : null; }

  _getCommander() {
    try {
      return this._commanderProvider?.() || null;
    } catch (error) {
      return null;
    }
  }

  /** 当前被玩家直接操控的武将不接受军团命令（切将后其 unit 注册仍保留给 AI/名册）。 */
  _isPlayerControlled(entity) {
    return Boolean(entity) && entity === this._getCommander();
  }

  /** 该实体是否骑兵（编组记录 unitClass，或实体/名册声明为 cavalry）。 */
  isCavalryUnit(entity) {
    if (!entity) return false;
    const unit = entity.id != null ? this.units.get(entity.id) : null;
    if (unit) return unit.unitClass === UNIT_CLASS_CAVALRY;
    const declared = entity.getComponent?.('squadMember')?.unitClass || entity.unitClass || '';
    return String(declared).trim().toLowerCase() === UNIT_CLASS_CAVALRY;
  }

  /** 每帧由场景同步敌对实体候选（SceneArmyCommandFlow）。 */
  setEnemies(enemies) { this.enemies = Array.isArray(enemies) ? enemies : []; }

  /** 注册军团单位（placement soldier 生成后调用；幂等）。缺命令状态组件时补默认 assault（军团默认战略进攻）。
   *  unitClass 缺省时按敌人定义声明（member.unitClass）或攻击距离推断。 */
  registerUnit(entity, { armyId = '', formationIndex = 0, unitClass = '' } = {}) {
    if (!entity?.id) return false;
    if (this.units.has(entity.id)) return false;
    this.units.set(entity.id, {
      entity,
      armyId: armyId || 'army.default',
      formationIndex: Math.max(0, Math.floor(Number(formationIndex) || 0)),
      unitClass: resolveUnitClass(entity, unitClass)
    });
    if (entity.getComponent && !entity.getComponent('commandState')) {
      // 缺省 hold 驻守（2026-12-05 用户裁定「信众应该呆在原地」——组件缺省不再用
      // assault：assault 全图索敌会让无指令单位自作主张移动；防守化裁定见
      // §13⑤/§17「军队缺省驻守化」）。名册档位随后由 syncRoster 即入即对齐接管。
      entity.addComponent(new CommandStateComponent({ stance: 'hold' }));
    }
    return true;
  }

  /**
   * 注册主将大旗单位（2026-12-26 用户裁定：大旗也是小兵，只是举着旗）：
   * 与小兵共用姿态机（跟随将领/原地防守/移动目标/正常移速/占一个队尾阵位），
   * 但不占军队人数（getUnitCount/getAliveUnitCount 不计）、无战斗力（不索敌不攻击）、
   * 不参与搬运与建造；注册后按所属军当前档位同步初始姿态（玩家军团=名册五档，其它军=战前预设/缺省 hold）。
   */
  registerMainBannerUnit(entity, { armyId = '', formationIndex = 0 } = {}) {
    if (!entity?.id) return false;
    const added = this.registerUnit(entity, { armyId, formationIndex, unitClass: UNIT_CLASS_MELEE });
    const unit = this.units.get(entity.id);
    if (!unit) return false;
    unit.isMainBanner = true;
    if (!added) return true;
    const command = entity.getComponent?.('commandState');
    if (command) {
      const stance = this._combatStanceFor(unit);
      command.stance = stance;
      command.goal = null;
      command.carryState = null;
      const transform = entity.getComponent?.('transform');
      command.post = (stance === 'hold' || stance === 'ambush') && transform?.position
        ? { x: transform.position.x, y: transform.position.y }
        : null;
    }
    return true;
  }

  /** 军队单位数（不占军队人数：主将大旗不计入）。 */
  getUnitCount() {
    let count = 0;
    for (const unit of this.units.values()) {
      if (unit.entity?.isMainBanner === true) continue;
      count++;
    }
    return count;
  }

  /** 注销军团单位（剧情性离场/换人迁移用；幂等）。despawn 已入编单位前调用，
   *  避免 units 表残留幽灵条目（消费侧的 isDead 过滤拦不住「已销毁但仍被引用」的实体）。 */
  unregisterUnit(entity) {
    if (!entity?.id) return false;
    return this.units.delete(entity.id);
  }

  /** 存活己方单位数（濒死/死亡不计；武将不在 units 内；主将大旗不占军队人数）。 */
  getAliveUnitCount() {
    let count = 0;
    for (const unit of this.units.values()) {
      const entity = unit.entity;
      if (entity?.isMainBanner === true) continue;
      if (entity && entity.isDead !== true && entity.isDying !== true) count++;
    }
    return count;
  }

  /** 是否有存活的己方军队（右上角战斗徽章区分「个人/亲卫队战斗中」用）。 */
  hasAliveUnits() {
    return this.getAliveUnitCount() > 0;
  }

  setSelection(slotKey) {
    if (!ARMY_SELECTION_SLOTS.some(slot => slot.key === slotKey)) return false;
    this.selectionSlot = slotKey;
    this.customSelection = null;
    return true;
  }

  getSelectionSlot() { return this.selectionSlot; }

  getSelectionLabel() {
    if (this.isCustomSelection()) return `已选 ${this.customSelection.size}`;
    return ARMY_SELECTION_SLOTS.find(slot => slot.key === this.selectionSlot)?.label || '武将';
  }

  /** 手柄切换单位键：沿槽位循环（step=1 正向 / -1 反向）。 */
  cycleSelection(step = 1) {
    const index = ARMY_SELECTION_SLOTS.findIndex(slot => slot.key === this.selectionSlot);
    const next = ((index === -1 ? 0 : index) + step + ARMY_SELECTION_SLOTS.length) % ARMY_SELECTION_SLOTS.length;
    this.setSelection(ARMY_SELECTION_SLOTS[next].key);
    return this.selectionSlot;
  }

  isCustomSelection() { return !!this.customSelection?.size; }

  /** 当前选中的单位实体列表（武将槽位返回空数组；军团名册由五档指挥条直接整军下令，不进军团选择，避免双源）。 */
  getSelectedUnits() {
    const visible = unit => !this._isPlayerLegion(unit);
    if (this.customSelection) {
      return [...this.customSelection]
        .map(id => this.units.get(id))
        .filter(unit => unit && visible(unit) && !this._isPlayerControlled(unit.entity))
        .map(unit => unit.entity);
    }
    if (this.selectionSlot === 'commander') return [];
    // 摊平后仅两层选择：'all'（全军）与非武将兜底等价——分队槽已作废
    return [...this.units.values()]
      .filter(unit => visible(unit) && !this._isPlayerControlled(unit.entity))
      .map(unit => unit.entity);
  }

  /** 是否存在可受命的非武将选择。 */
  hasSquadSelection() { return this.getSelectedUnits().length > 0; }

  /**
   * 玩家军团可受命单位（免选中默认目标，模块 15）：军团名册成员（armyId = _playerArmyId）、
   * 存活且非当前操控者。轮盘"移动/建造"等命令在未选中单位时直接作用于全军。
   */
  getPlayerArmyUnits() {
    const key = this._playerArmyId;
    if (!key) return [];
    const list = [];
    for (const unit of this.units.values()) {
      if (unit.armyId !== key) continue;
      const entity = unit.entity;
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      if (this._isPlayerControlled(entity)) continue;
      list.push(entity);
    }
    return list;
  }

  /** 玩家军团是否有骑兵（"骑兵冲锋"轮盘项置灰用）。 */
  hasPlayerArmyCavalry() {
    const key = this._playerArmyId;
    if (!key) return false;
    for (const unit of this.units.values()) {
      if (unit.armyId !== key) continue;
      if (unit.unitClass !== UNIT_CLASS_CAVALRY) continue;
      const entity = unit.entity;
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      return true;
    }
    return false;
  }

  /** 选中单位们的公共姿态（一致才返回该姿态，否则 null）。 */
  getSelectedStance() {
    const units = this.getSelectedUnits();
    if (!units.length) return null;
    const first = units[0].getComponent?.('commandState')?.stance || 'hold';
    return units.every(unit => (unit.getComponent?.('commandState')?.stance || 'hold') === first) ? first : null;
  }

  /** 应用姿态命令到选中单位（hold 记录当前位置为驻守点）。发完自动回武将（M5 瞬态选择）。返回受命单位数。 */
  applyStance(stanceKey) {
    if (!STANCE_PROFILES[stanceKey]) return { ok: false, code: 'unknownStance' };
    const units = this.getSelectedUnits();
    if (!units.length) return { ok: false, code: 'noSelection' };
    for (const entity of units) {
      const command = entity.getComponent?.('commandState');
      if (!command) continue;
      command.stance = stanceKey;
      if (stanceKey === 'hold' || stanceKey === 'ambush') {
        const transform = entity.getComponent?.('transform');
        command.post = transform ? { x: transform.position.x, y: transform.position.y } : null;
        command.goal = null;
      } else if (stanceKey === 'escort') {
        // 跟随武将：清残留目标/驻点，锚点由武将位置每帧驱动
        command.goal = null;
        command.post = null;
      } else if (stanceKey === 'retreat') {
        command.post = null;
        command.goal = this._computeRetreatGoal(this.units.get(entity.id) || { formationIndex: 0 }, entity);
        command._retreatGoalPoint = command.goal;
      }
    }
    this.clearSelection();
    return { ok: true, count: units.length, stance: stanceKey };
  }

  /**
   * 整军姿态（随行小队用，无选择槽语义）：对某 armyId 的全部存活单位应用姿态。
   * 与 applyStance 的区别是不依赖选中单位、不清空选择（随行队 HUD 五档即走此入口）。
   * @param {string} armyId
   * @param {string} stanceKey
   * @returns {{ok:boolean, code?:string, count?:number, stance?:string}}
   */
  applyStanceToArmy(armyId, stanceKey) {
    if (!STANCE_PROFILES[stanceKey]) return { ok: false, code: 'unknownStance' };
    const key = String(armyId || '');
    if (!key) return { ok: false, code: 'unknownArmy' };
    // 骑兵冲锋只作用于骑兵；非骑兵保持当前档位不打断（步骑协同，2026-12-21 用户拍板）
    const cavalryOnly = stanceKey === 'charge';
    let count = 0;
    for (const unit of this.units.values()) {
      if (unit.armyId !== key) continue;
      if (cavalryOnly && unit.unitClass !== UNIT_CLASS_CAVALRY) continue;
      // 主将大旗不进入埋伏（举旗者不隐匿；保持原姿态随军或驻守）
      if (stanceKey === 'ambush' && (unit.isMainBanner === true || unit.entity?.isMainBanner === true)) continue;
      const entity = unit.entity;
      if (!entity || entity.isDead === true) continue;
      // 玩家正在操控的将领不接受军团姿态；其 commandState 可能仍在名册上，也不能被改写。
      if (this._isPlayerControlled(entity)) continue;
      const command = entity.getComponent?.('commandState');
      if (!command) continue;
      command.stance = stanceKey;
      if (stanceKey === 'hold' || stanceKey === 'ambush') {
        const transform = entity.getComponent?.('transform');
        command.post = transform ? { x: transform.position.x, y: transform.position.y } : null;
        command.goal = null;
      } else if (stanceKey === 'escort') {
        command.goal = null;
        command.post = null;
      } else if (stanceKey === 'retreat') {
        // 全军撤退：退回大营（大营中心阵型散开点），清掉旧驻守点，边走边打
        command.post = null;
        command.goal = this._computeRetreatGoal(unit, entity);
      } else {
        command.goal = null;
        command.post = null;
      }
      count++;
    }
    return { ok: true, count, stance: stanceKey };
  }

  /**
   * 冲锋到时自动收敛为进攻：只收敛仍处于 charge 的单位（即骑兵）——
   * 名册 4s 倒计时把档位从 charge 改回 assault 时，不能对全军广播 assault
   * （非骑兵未被冲锋打断，保持原档位）。
   */
  convergeChargeToAssault(armyId) {
    const key = String(armyId || '');
    if (!key) return { ok: false, code: 'unknownArmy' };
    let count = 0;
    for (const unit of this.units.values()) {
      if (unit.armyId !== key) continue;
      const entity = unit.entity;
      if (!entity || entity.isDead === true) continue;
      if (this._isPlayerControlled(entity)) continue;
      const command = entity.getComponent?.('commandState');
      if (!command || command.stance !== 'charge') continue;
      command.stance = 'assault';
      count++;
    }
    return { ok: true, count, stance: 'assault' };
  }

  /** 点选单位：命中半径内最近的军团单位（军团名册不可点选；无则 null）。 */
  pickUnitAt(worldPos, radius = PICK_RADIUS) {
    let best = null;
    let bestDist = Infinity;
    for (const unit of this.units.values()) {
      if (this._isPlayerLegion(unit)) continue;
      const transform = unit.entity.getComponent?.('transform');
      if (!transform) continue;
      const dist = Math.hypot(transform.position.x - worldPos.x, transform.position.y - worldPos.y);
      if (dist <= radius && dist < bestDist) { best = unit.entity; bestDist = dist; }
    }
    return best;
  }

  /** 框选：世界坐标矩形内命中的单位进入自定义选择；空框清空选择。返回命中数。 */
  selectUnitsInRect(rect) {
    const hit = [];
    for (const unit of this.units.values()) {
      const transform = unit.entity.getComponent?.('transform');
      if (!transform) continue;
      const { x, y } = transform.position;
      if (x >= rect.minX && x <= rect.maxX && y >= rect.minY && y <= rect.maxY) hit.push(unit.entity.id);
    }
    if (!hit.length) { this.clearSelection(); return 0; }
    this.customSelection = new Set(hit);
    return hit.length;
  }

  /** 单位点选：命中则进入自定义单选。返回是否命中。 */
  selectUnitAt(worldPos) {
    const entity = this.pickUnitAt(worldPos);
    if (!entity) return false;
    this.customSelection = new Set([entity.id]);
    return true;
  }

  /** 清空选择回到武将（默认态；含清除手柄待确认姿态）。 */
  clearSelection() {
    this.selectionSlot = 'commander';
    this.customSelection = null;
    this.pendingStance = null;
  }

  /**
   * 移动下令：为选中单位设置阵型偏移目标点（姿态机驱动移动）。
   * 不改姿态；命令达成=全部到位（用户裁定取消倒计时延迟）。
   * @returns {{ok: boolean, code?: string, count?: number}}
   */
  orderMove(worldPos) {
    const selected = this.getSelectedUnits();
    // 免选中（模块 15）：无选择时默认对玩家军团全体下令
    const units = selected.length ? selected : this.getPlayerArmyUnits();
    if (!units.length) return { ok: false, code: 'noSelection' };
    const goal = { x: Number(worldPos?.x) || 0, y: Number(worldPos?.y) || 0 };
    const points = this._formationPoints(goal, units);
    units.forEach((entity, index) => {
      const command = entity.getComponent?.('commandState');
      const transform = entity.getComponent?.('transform');
      if (!command || !transform) return;
      const point = points[index] || goal;
      command.goal = { x: point.x, y: point.y };
    });
    this.activeOrder = {
      goal,
      unitIds: units.map(entity => entity.id),
      goals: new Map(units.map((entity, index) => [entity.id, points[index] || goal])),
      done: false
    };
    this._planArmyNavigation(units, points, goal);
    return { ok: true, count: units.length };
  }

  /** 帧更新：搬运编排 + 姿态机 + 命令达成判定 + 建造作业 + 箭塔射击 + 剧情行军。 */
  update(deltaTime = 0, now = this.now(), frameProfile = null) {
    const profile = frameProfile && typeof frameProfile === 'object' ? frameProfile : null;
    // 每帧重置阻挡签名缓存：同一帧内多处查询只扫描一次碰撞形状列表
    this._cachedNavSignature = null;
    // 先同步一次碰撞探针（栅栏新增/拆除当帧即可见），本帧后续逐单位阻挡查询直接复用
    if (this._collisionProbe) this._navigationSignature();
    let phaseAt = profile ? performance.now() : 0;
    this.updateStances(now, deltaTime);
    if (profile) { profile.armyCommandStances = performance.now() - phaseAt; phaseAt = performance.now(); }
    this.updateOrderProgress(deltaTime);
    if (profile) { profile.armyCommandOrderProgress = performance.now() - phaseAt; phaseAt = performance.now(); }
    this.updateConstruction(deltaTime);
    if (profile) { profile.armyCommandConstruction = performance.now() - phaseAt; phaseAt = performance.now(); }
    this.updateTowers(deltaTime);
    if (profile) { profile.armyCommandTowers = performance.now() - phaseAt; phaseAt = performance.now(); }
    this.updateMarch();
    if (profile) profile.armyCommandMarch = performance.now() - phaseAt;
  }

  // ─── 剧情行军（scenario army.march：沿路径点行军入画，到点停并回调） ──

  /**
   * 开始剧情行军：按路径点序列逐段推进（阵型偏移跟随），全程 hold 姿态
   * （到点驻守、接战自保但不脱队追击）。waypoints 为世界坐标（由场景投影）。
   * @param {{armyId?: string, waypoints?: Array<{x:number,y:number}>}} params
   * @returns {{ok: boolean, code?: string, count?: number, segments?: number}}
   */
  startMarch({ armyId = '', waypoints = [], source = 'order' } = {}) {
    const points = (Array.isArray(waypoints) ? waypoints : [])
      .map(point => ({ x: Number(point?.x), y: Number(point?.y) }))
      .filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
    if (!points.length) return { ok: false, code: 'noWaypoints' };
    const units = this._marchUnits(armyId);
    if (!units.length) return { ok: false, code: 'noUnits' };
    const missionSource = source === 'scenario' || source === 'strategicOrder' ? source : 'order';
    this.marchMission = {
      armyId: armyId || '',
      waypoints: points,
      index: 0,
      done: false,
      pending: null,
      stallSince: null,
      source: missionSource
    };
    this._applyMarchWaypoint();
    return { ok: true, count: units.length, segments: points.length };
  }

  /** 行军单位集：归属过滤（armyId 为空 = 全军），排除阵亡/搬运中/建造中单位
   *  （搬运与施工任务优先）。 */
  _marchUnits(armyId = '') {
    const job = this.constructionJob;
    const jobActive = Boolean(job && !job.done);
    const result = [];
    for (const unit of this.units.values()) {
      if (armyId && unit.armyId !== armyId) continue;
      const entity = unit.entity;
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      if (this._isPlayerControlled(entity)) continue;
      if (entity.getComponent?.('commandState')?.carryState === 'carrying') continue;
      if (jobActive && job.builders.includes(entity.id)) continue;
      result.push(entity);
    }
    return result;
  }

  /** 应用当前路点：全军阵型偏移目标（hold 姿态，到点驻守）。 */
  _applyMarchWaypoint() {
    const mission = this.marchMission;
    if (!mission) return;
    const goal = mission.waypoints[mission.index];
    const units = this._marchUnits(mission.armyId);
    const points = this._formationPoints(goal, units);
    units.forEach((entity, index) => {
      const command = entity.getComponent?.('commandState');
      if (!command) return;
      command.stance = 'hold';
      command.carryState = null;
      const point = points[index] || goal;
      command.goal = { x: point.x, y: point.y };
    });
    this.activeOrder = {
      goal: { ...goal },
      unitIds: units.map(entity => entity.id),
      goals: new Map(units.map((entity, index) => [entity.id, points[index] || goal])),
      done: false
    };
    mission.pending = units.length;
    mission.stallSince = this.now();
    this._planArmyNavigation(units, points, goal);
  }

  /** 行军帧推进：全员抵达当前路点 → 下一段；末段抵达（或单位全灭）→ onMarchComplete。
   *  看门狗：直线寻的遇人群互挤/障碍可能让个别单位永远到不了格点——段内若超过
   *  MARCH_STALL_MS 无任何单位抵达进展，强制推进下一段（末段视为抵达并就地驻守完成）。 */
  updateMarch() {
    const mission = this.marchMission;
    if (!mission || mission.done) return;
    const units = this._marchUnits(mission.armyId);
    if (!units.length) {
      this._completeMarch();
      return;
    }
    const pending = units.reduce((count, entity) => (
      count + (entity.getComponent?.('commandState')?.goal ? 1 : 0)
    ), 0);
    if (pending < mission.pending) {
      // 有单位新抵达 = 有进展，重置看门狗
      mission.pending = pending;
      mission.stallSince = this.now();
    }
    if (!pending) {
      if (mission.index < mission.waypoints.length - 1) {
        mission.index += 1;
        this._applyMarchWaypoint();
        return;
      }
      this._completeMarch();
      return;
    }
    if (this.now() - mission.stallSince >= MARCH_STALL_MS) {
      if (mission.index < mission.waypoints.length - 1) {
        mission.index += 1;
        this._applyMarchWaypoint();
        return;
      }
      this._completeMarch();
    }
  }

  /** 行军完成：全军就地驻守（清残留目标），军团名册单位按当前档位恢复（归队继续跟随/进攻），
   *  置 done 并通知场景（重复到达/重入幂等：done 后不再回调）。 */
  _completeMarch() {
    const mission = this.marchMission;
    if (mission && mission.done) return;
    if (mission) mission.done = true;
    const legionStance = this._companionStanceProvider?.() || null;
    for (const entity of this._marchUnits(mission?.armyId || '')) {
      const command = entity.getComponent?.('commandState');
      if (!command) continue;
      if (!command.goal) continue;
      const transform = entity.getComponent?.('transform');
      command.goal = null;
      command.post = transform ? { x: transform.position.x, y: transform.position.y } : command.post;
      // 军团单位归队：行军的 hold 是行军语义，抵达后按军团名册当前档位恢复
      if (this._isPlayerLegion(this.units.get(entity.id))
        && command.stance === 'hold'
        && (legionStance === 'assault' || legionStance === 'escort'
          || legionStance === 'charge' || legionStance === 'retreat')) {
        command.stance = legionStance;
      }
    }
    this.marchMission = null;
    this._armyRoute = null;
    this._armyRouteNext = null;
    try {
      this.onMarchComplete?.({ armyId: mission?.armyId || '' });
    } catch (error) {
      console.warn('[ArmyCommandSystem] onMarchComplete failed', error?.message || error);
    }
  }

  /** 取消行军（剧情中断/军令撤销用）：清任务，单位保持当前姿态目标不变。 */
  cancelMarch() {
    this.marchMission = null;
    this._armyRoute = null;
    this._armyRouteNext = null;
  }

  /** 注入玩家右键短按接管钩子（在 orderIntent 真正执行前调用）。 */
  setPlayerOrderTakeoverHook(fn) {
    this._playerOrderTakeoverHook = typeof fn === 'function' ? fn : null;
  }

  /**
   * 伏兵姿态分配：就近前 capacity 个单位进入埋伏（ambush），超出容量的可见单位保持接敌（assault）。
   * 纯姿态/驻点写入；树木计数、容量换算、屏显提示由调用方负责。
   */
  applyAmbush({ armyId = '', capacity = 0, entities = null } = {}) {
    const source = Array.isArray(entities)
      ? entities
      : this._marchUnits(armyId);
    const list = source.filter(entity => entity && entity.isDead !== true && entity.isDying !== true);
    if (!list.length) return { ok: false, code: 'noUnits' };
    const cap = Math.max(0, Math.floor(Number(capacity) || 0));
    if (cap <= 0) return { ok: false, code: 'ambushCapacityZero' };
    let sx = 0;
    let sy = 0;
    for (const entity of list) {
      const pos = entity.getComponent?.('transform')?.position;
      sx += Number(pos?.x) || 0;
      sy += Number(pos?.y) || 0;
    }
    const anchor = { x: sx / list.length, y: sy / list.length };
    const ordered = [...list].sort((a, b) => {
      const pa = a.getComponent?.('transform')?.position || anchor;
      const pb = b.getComponent?.('transform')?.position || anchor;
      return Math.hypot(pa.x - anchor.x, pa.y - anchor.y)
        - Math.hypot(pb.x - anchor.x, pb.y - anchor.y);
    });
    let hidden = 0;
    for (const entity of ordered) {
      const command = entity.getComponent?.('commandState');
      if (!command) continue;
      const pos = entity.getComponent?.('transform')?.position || anchor;
      if (hidden < cap) {
        command.stance = 'ambush';
        command.post = { x: pos.x, y: pos.y };
        command.goal = null;
        hidden += 1;
      } else {
        command.stance = 'assault';
        command.goal = null;
        command.post = null;
      }
    }
    return { ok: true, hidden, visible: ordered.length - hidden, count: ordered.length };
  }

  // ─── 语义化意图指令（M5：点敌=进攻 / 点地=移动驻守 / 点武将=集结回归跟随） ──

  /** 点选敌人：点击世界坐标半径内最近的敌对实体（无则 null）。 */
  pickEnemyAt(worldPos, radius = 60) {
    let best = null;
    let bestDist = Infinity;
    for (const enemy of this.enemies) {
      if (!enemy || enemy.isDead || enemy.isDying) continue;
      if (enemy.faction === 'ally' || enemy.faction === 'friendly') continue;
      if (enemy.isMainBanner === true && enemy.bannerFallen !== true) continue;
      const transform = enemy.getComponent?.('transform');
      if (!transform) continue;
      const dist = Math.hypot(transform.position.x - worldPos.x, transform.position.y - worldPos.y);
      if (dist <= radius && dist < bestDist) { best = enemy; bestDist = dist; }
    }
    return best;
  }

  /**
   * 解析语义化意图（纯判定，不改状态）：
   * - 点倒地搬运目标（rescueTarget）→ rescue 抢救
   * - 点敌人 → assault 突击
   * - 点武将附近（INTENT_REGROUP_RADIUS）→ regroup 跟随
   * - 点空地 → hold 移动驻守
   * orderIntent 执行与悬停意图预览/手柄军旗光标共用这一份判定（模块 15）。
   * @param {{x:number,y:number}} worldPos
   * @returns {{intent:string, stance:string, targetPoint:?{x:number,y:number}, target:?Object}}
   */
  resolveIntentAt(worldPos) {
    const goal = { x: Number(worldPos?.x) || 0, y: Number(worldPos?.y) || 0 };
    const rescueBodyTransform = this.rescueTarget?.entity?.getComponent?.('transform') || null;
    const rescueHit = rescueBodyTransform
      && Math.hypot(rescueBodyTransform.position.x - goal.x, rescueBodyTransform.position.y - goal.y) <= 60;
    const enemy = rescueHit ? null : this.pickEnemyAt(goal);
    const commander = this._getCommander();
    const commanderPos = commander?.getComponent?.('transform')?.position || null;
    if (rescueHit) {
      return {
        intent: 'rescue',
        stance: 'rescue',
        targetPoint: { x: rescueBodyTransform.position.x, y: rescueBodyTransform.position.y },
        target: rescueBodyTransform.position
      };
    }
    if (enemy) {
      const enemyTransform = enemy.getComponent?.('transform');
      const targetPoint = enemyTransform
        ? { x: enemyTransform.position.x, y: enemyTransform.position.y }
        : { ...goal };
      return { intent: 'assault', stance: 'assault', targetPoint, target: enemy };
    }
    if (commanderPos && Math.hypot(commanderPos.x - goal.x, commanderPos.y - goal.y) <= INTENT_REGROUP_RADIUS) {
      return { intent: 'regroup', stance: 'escort', targetPoint: null, target: commander };
    }
    return { intent: 'hold', stance: 'hold', targetPoint: { ...goal }, target: null };
  }

  /**
   * 对指定单位执行语义化意图（不改选择集，供军队模式/免选中入口使用）。
   * 已处于 rescue 的单位不受影响（搬运任务优先，§11.2）。
   * @param {{x:number,y:number}} worldPos
   * @param {Array<Object>} units
   * @returns {{ok:boolean, code?:string, intent?:string, count?:number}}
   */
  executeIntentForUnits(worldPos, units = []) {
    const actionable = (Array.isArray(units) ? units : [])
      .filter(entity => entity?.getComponent?.('commandState')?.stance !== 'rescue');
    if (!actionable.length) return { ok: false, code: 'noSelection' };
    // 语义化意图不按阵型偏移整队移动：清掉整队共享路线，保持各单位直达目标
    this._armyRoute = null;
    this._armyRouteNext = null;
    const resolution = this.resolveIntentAt(worldPos);
    const { intent, stance, targetPoint } = resolution;
    actionable.forEach(entity => {
      const command = entity.getComponent?.('commandState');
      const transform = entity.getComponent?.('transform');
      if (!command || !transform) return;
      command.stance = stance;
      command.carryState = null;
      if (targetPoint) {
        command.goal = { ...targetPoint };
        if (stance === 'hold') command.post = { ...targetPoint };
      } else {
        command.goal = null;
        command.post = null; // escort：跟随点由武将位置每帧驱动
      }
    });
    if (intent !== 'regroup' && intent !== 'rescue') {
      this.activeOrder = {
        goal: { ...targetPoint },
        unitIds: actionable.map(entity => entity.id),
        done: false
      };
    }
    return { ok: true, intent, count: actionable.length };
  }

  /**
   * 语义化意图指令：右键目标决定行为（M5 §11.1-2 + M4 救援）。
   * 要点同 resolveIntentAt；指令成功后自动清除选择回到武将（§11.1-3）。
   * @returns {{ok:boolean, code?:string, intent?:string, count?:number}}
   */
  orderIntent(worldPos) {
    const result = this.executeIntentForUnits(worldPos, this.getSelectedUnits());
    if (result.ok === true) this.clearSelection();
    return result;
  }

  /** Tab/手柄 循环选择：武将⇄全军（摊平后两层；军队无命令时快速切回武将）。 */
  cycleSquadSelection() {
    const index = SQUAD_SELECTION_CYCLE.indexOf(this.selectionSlot);
    const next = SQUAD_SELECTION_CYCLE[(index + 1) % SQUAD_SELECTION_CYCLE.length];
    this.selectionSlot = next;
    this.customSelection = null;
    this.pendingStance = null;
    return next;
  }

  /**
   * 手柄/移动端命令循环：在玩家可见姿态（跟随+4 战术，§11.1.5 收敛集）间循环待确认姿态。
   * 仅编组选择激活时有效；rescue/flee 为剧情/紧急专用不进入循环。
   * @param {number} [step=1] 循环方向
   * @returns {string|null} 循环后的待确认姿态（未激活时 null）
   */
  cycleCommandStance(step = 1) {
    if (!this.hasSquadSelection()) return null;
    const keys = SQUAD_PRESET_OPTIONS.map(option => option.key);
    const index = keys.indexOf(this.pendingStance);
    // 无待确认姿态时首按落在"跟随"（选中军第一下即可见反馈）
    this.pendingStance = index === -1
      ? keys[0]
      : keys[(index + (step >= 0 ? 1 : keys.length - 1)) % keys.length];
    return this.pendingStance;
  }

  /** 命令达成判定（用户裁定取消倒计时延迟：仅以全部到位为达成）。 */
  updateOrderProgress(_deltaTime = 0) {
    const order = this.activeOrder;
    if (!order || order.done) return;
    if (this._allArrived(order)) {
      order.done = true;
      this._armyRoute = null;
      this._armyRouteNext = null;
    }
  }

  // ─── 战前预设（M5-3）：per 军默认战术姿态，开战自动应用 ──

  /**
   * 设置某军的战前预设姿态（摊平后按 armyId 键控）。
   * @returns {{ok: boolean, code?: string}}
   */
  setArmyPreset(armyId, stanceKey) {
    const key = String(armyId || '');
    if (!key) return { ok: false, code: 'unknownArmy' };
    if (!PRESET_STANCE_KEYS.has(stanceKey)) return { ok: false, code: 'invalidPresetStance' };
    this.armyPresets[key] = stanceKey;
    return { ok: true };
  }

  getArmyPreset(armyId) { return this.armyPresets[String(armyId || '')] || 'hold'; }

  /** 是否已为该军设置过预设（内容库 defaultStance / 手动 setArmyPreset）——
   *  未设置时姿态机走引擎缺省 hold。 */
  hasArmyPreset(armyId) {
    return Object.prototype.hasOwnProperty.call(this.armyPresets, String(armyId || ''));
  }

  getArmyPresets() { return { ...this.armyPresets }; }

  /** 预设应用时跳过忙碌单位：搬运任务优先（§11.2）、建造作业中不扰动。 */
  _isUnitBusyForPreset(unit) {
    const command = unit.entity.getComponent?.('commandState');
    if (!command) return true;
    if (command.stance === 'rescue' || command.carryState) return true;
    // 打扫战场派发中的单位：不被「跟随主将档位下强制 escort 清 goal」等预设守卫覆盖，保证能走到战利品处
    if (command._battlefieldCleanup === true) return true;
    if (this.constructionJob && this.constructionJob.phase !== 'complete'
      && this.constructionJob.builders?.includes(unit.entity.id)) return true;
    return false;
  }

  /**
   * 单位开战姿态：军团名册单位按名册当前档位（默认防守——警戒圈接战不追击），
   * 其余军团单位按 armies.defaultStance 战前预设；**缺省 hold 原地驻守**（2026-12-04
   * 用户裁定「黄巾军应该静止待在原地」）——此前缺省 escort 会让未声明 defaultStance 的
   * 剧情军（如 army.s02.yellow80）开战即全体跟随玩家（附身武将）四处走动。
   */
  _combatStanceFor(unit) {
    if (this._isPlayerLegion(unit)) {
      const stance = this._companionStanceProvider?.() || 'hold';
      // 骑兵冲锋只作用于骑兵：开战预设时，非骑兵不跟随名册的 charge 档位
      if (stance === 'charge' && !this.isCavalryUnit(unit.entity)) {
        return unit.entity?.getComponent?.('commandState')?.stance || 'hold';
      }
      return stance;
    }
    return this.armyPresets[unit.armyId] || 'hold';
  }

  /**
   * 开战瞬间应用战前预设：各军按预设切姿态（玩家手动指令仍是更高优先级覆盖，
   * 应用后玩家随时可下令改变个别单位行为）。
   * @returns {{ok: boolean, applied: number}}
   */
  applySquadPresets() {
    let applied = 0;
    for (const unit of this.units.values()) {
      if (this._isUnitBusyForPreset(unit)) continue;
      if (this._isPlayerControlled(unit.entity)) continue;
      const command = unit.entity.getComponent?.('commandState');
      if (!command) continue;
      // 玩家手动伏兵优先于开战与结束时的自动预设，不得被覆盖。
      if (command.stance === 'ambush') continue;
      const stance = this._combatStanceFor(unit);
      command.stance = stance;
      command.carryState = null;
      if (stance === 'escort') {
        // 跟随：锚点由武将位置每帧驱动
        command.goal = null;
        command.post = null;
      } else if (stance === 'hold') {
        // 原地防守：就地驻守（开战位置即驻守点）
        const transform = unit.entity.getComponent?.('transform');
        command.goal = null;
        command.post = transform ? { x: transform.position.x, y: transform.position.y } : null;
      } else {
        // assault/advance/retreat：无固定目标，进入姿态机模式（assault 全图索敌自动迎敌）
        command.goal = null;
        command.post = null;
      }
      applied++;
    }
    this.presetsActive = true;
    return { ok: true, applied };
  }

  /** 战斗结束：空闲单位按当前档位回归——**防守（hold）成员保留驻守点**（无驻点就地落定，
   *  2026-12-05 用户裁定「信众应该呆在原地」：不再无差别 post=null，防止战后军团成员
   *  被姿态机拉向武将附近）；跟随（escort）成员清驻点（跟随锚点=武将位置）。 */
  resetSquadsToEscort() {
    for (const unit of this.units.values()) {
      if (this._isUnitBusyForPreset(unit)) continue;
      if (this._isPlayerControlled(unit.entity)) continue;
      const command = unit.entity.getComponent?.('commandState');
      if (!command) continue;
      if (command.stance === 'ambush') continue;
      const stance = this._combatStanceFor(unit);
      command.stance = stance;
      command.goal = null;
      if (stance === 'escort') {
        command.post = null;
      } else if (stance === 'hold' && !command.post) {
        const transform = unit.entity.getComponent?.('transform');
        command.post = transform ? { x: transform.position.x, y: transform.position.y } : null;
      } else if (stance !== 'hold') {
        command.post = null;
      }
    }
    this.presetsActive = false;
  }

  getActiveOrder() { return this.activeOrder; }

  /** MovementSystem 右键钩子：编组选择激活时右键=语义化意图指令（M5 §11.1-2）。 */
  tryHandleMoveOrder(camera) {
    const input = this.inputManager;
    if (!this.hasSquadSelection()) return false;
    if (!input?.isMouseClicked?.() || input.getMouseButton?.() !== 2 || input.isMouseClickHandled?.()) return false;
    const screen = input.getMousePosition();
    const worldPos = camera?.screenToWorld
      ? camera.screenToWorld(screen.x, screen.y)
      : (input.getMouseWorldPosition?.() || screen);
    if (this._playerOrderTakeoverHook) this._playerOrderTakeoverHook();
    const result = this.orderIntent(worldPos);
    if (!result.ok) return false;
    input.markMouseClickHandled?.();
    return true;
  }

  /** 注入 InputManager（tryHandleMoveOrder 需要；由场景装配设置）。 */
  setInputManager(inputManager) { this.inputManager = inputManager; }

  // ─── 特殊命令建造（收口：编程入口，供场景触发器/任务驱动） ─────────────────────────────

  /**
   * 任务驱动的建造作业：指定命令与放置点，units 为施工士兵（缺省全军）。
   * 士兵获得环绕建造点的阵型目标 → 到位后施工倒计时 → onConstructionComplete 回调。
   * @param {string} commandKey - ARMY_CONSTRUCTION_DEFS 中的命令 key
   * @param {{x:number,y:number}} worldPos - 放置点（由任务/触发器数据给出）
   * @param {Array<Object>} [units] - 施工单位（缺省全军）
   * @returns {{ok:boolean, code?:string, count?:number, phase?:string}}
   */
  startConstruction(commandKey, worldPos, units = null) {
    const def = ARMY_CONSTRUCTION_DEFS.find(command => command.key === commandKey);
    if (!def) return { ok: false, code: 'unknownCommand' };
    const builders = (units && units.length ? units : this.getSelectedUnits())
      .filter(entity => entity?.getComponent?.('commandState') && !this._isPlayerControlled(entity)
        && entity.isMainBanner !== true);
    if (!builders.length) return { ok: false, code: 'noSelection' };
    // 士兵环绕建造点分布（建筑半径外）
    const ring = (def.footprint / 2) + 24;
    const points = this._formationPoints(worldPos, builders).map(point => {
      const dx = point.x - worldPos.x;
      const dy = point.y - worldPos.y;
      const dist = Math.hypot(dx, dy) || 1;
      return { x: worldPos.x + (dx / dist) * ring, y: worldPos.y + (dy / dist) * ring };
    });
    builders.forEach((entity, index) => {
      const command = entity.getComponent('commandState');
      command.goal = { ...points[index] };
    });
    this.constructionJob = {
      commandKey: def.key,
      def,
      pos: { x: worldPos.x, y: worldPos.y },
      phase: 'moving',
      countdown: def.buildTime,
      total: def.buildTime,
      builders: builders.map(entity => entity.id),
      done: false
    };
    return { ok: true, phase: 'moving', count: builders.length };
  }

  /** 建造作业推进：moving（任一士兵到位）→ building（倒计时）→ 完成（回调生成工程物）。 */
  updateConstruction(deltaTime = 0) {
    const job = this.constructionJob;
    if (!job || job.done) return;
    if (job.phase === 'moving') {
      const arrived = job.builders.some(id => {
        const unit = this.units.get(id);
        const transform = unit?.entity.getComponent?.('transform');
        const goal = unit?.entity.getComponent?.('commandState')?.goal;
        if (!transform || !goal) return false;
        return Math.hypot(transform.position.x - goal.x, transform.position.y - goal.y) <= ARRIVE_RADIUS;
      });
      if (arrived) job.phase = 'building';
      return;
    }
    job.countdown = Math.max(0, job.countdown - deltaTime);
    if (job.countdown <= 0) {
      job.done = true;
      // nonBlocking 工程（开垦屯田/开挖水渠）不占寻路阻挡、不走默认工程物造型
      if (!job.def.nonBlocking) {
        this.constructions.push({
          id: `construction-${++this._constructionSequence}`,
          commandKey: job.commandKey,
          pos: { ...job.pos },
          footprint: job.def.footprint
        });
      }
      // 新工程物=阻挡集合变化，寻路缓存整体失效
      this.squadNavigation.reset();
      this._cachedNavSignature = null;
      const callback = this.onConstructionComplete;
      this.constructionJob = null;
      try {
        callback?.(job.commandKey, job.pos, job.def);
      } catch (error) {
        console.warn('[ArmyCommandSystem] onConstructionComplete failed', error?.message || error);
      }
    }
  }

  /** 工程物阻挡查询：坐标落在任一工程物占地区域内。 */
  isBlockedAt(x, y, margin = 0) {
    for (const construction of this.constructions) {
      if (Math.hypot(construction.pos.x - x, construction.pos.y - y) <= construction.footprint / 2 + margin) {
        return true;
      }
    }
    return false;
  }

  // ─── 箭塔（2026-12-04：守城工事，建成即自动射击） ─────────────────────────────

  /** 注册建成箭塔（onConstructionComplete 分流调用）。pos 为世界坐标（施工/渲染/射击全链同系）。 */
  registerTower(pos, def) {
    const towerDef = def || ARMY_CONSTRUCTION_DEFS.find(command => command.key === 'tower');
    if (!towerDef) return null;
    const tower = {
      pos: { x: Number(pos?.x) || 0, y: Number(pos?.y) || 0 },
      range: Math.max(0, Number(towerDef.attackRange) || 0),
      damage: Math.max(0, Number(towerDef.attackDamage) || 0),
      interval: Math.max(0.1, Number(towerDef.attackInterval) || 1),
      cooldown: 0,
      sequence: ++this._towerSequence
    };
    this.towers.push(tower);
    return tower;
  }

  /** 注销箭塔运行态（营地箭塔被摧毁/拆除时调用；按 registerTower 返回的引用匹配）。 */
  unregisterTower(tower) {
    if (!tower) return false;
    const index = this.towers.indexOf(tower);
    if (index < 0) return false;
    this.towers.splice(index, 1);
    return true;
  }

  /** 箭塔射击推进：每塔冷却递减 → 射程内最近敌军 → 伤害即时结算 + 箭矢投射回调（纯表现）。
   *  敌军口径与姿态机索敌一致（存活/激活/非友方；FactionRules 同源过滤）。 */
  updateTowers(deltaTime = 0) {
    if (!this.towers.length) return;
    const dt = Math.max(0, Number(deltaTime) || 0);
    for (const tower of this.towers) {
      tower.cooldown = Math.max(0, tower.cooldown - dt);
      if (tower.cooldown > 0) continue;
      const target = this._nearestEnemyForTower(tower);
      if (!target) continue;
      const targetTransform = target.getComponent?.('transform');
      if (!targetTransform) continue;
      this.combatSystem?.applyDamage?.(target, tower.damage, null, '箭塔', {});
      tower.cooldown = tower.interval;
      try {
        this.onTowerShoot?.({ from: { ...tower.pos }, to: { ...targetTransform.position } });
      } catch (error) {
        console.warn('[ArmyCommandSystem] onTowerShoot failed', error?.message || error);
      }
    }
  }

  /** 塔索敌：射程内最近的合法敌军（存活/激活/非友方/非剧情倒地）。 */
  _nearestEnemyForTower(tower) {
    let best = null;
    let bestDist = Infinity;
    for (const enemy of this.enemies) {
      if (!enemy || enemy.isDead || enemy.isDying) continue;
      if (enemy.aiActive === false) continue;
      if (enemy.plotDowned === true) continue;
      if (enemy.faction === 'ally' || enemy.faction === 'friendly' || enemy.faction === 'neutral') continue;
      const transform = enemy.getComponent?.('transform');
      if (!transform) continue;
      const dist = Math.hypot(transform.position.x - tower.pos.x, transform.position.y - tower.pos.y);
      if (dist <= tower.range && dist < bestDist) { best = enemy; bestDist = dist; }
    }
    return best;
  }

  // ─── 姿态机（M2）+ 搬运编排（M4） ─────────────────────────────

  /** 注册搬运目标（倒地伤员实体）与救援目标点；幂等覆盖。 */
  setRescueTarget(entity, { goal = null, regionId = null } = {}) {
    if (!entity?.id) return false;
    this.rescueTarget = {
      entity,
      goal: goal && Number.isFinite(goal.x) && Number.isFinite(goal.y) ? { x: goal.x, y: goal.y } : null,
      regionId: regionId || null,
      carrying: false,
      bearers: [],
      heading: { x: 1, y: 0 }
    };
    return true;
  }

  clearRescueTarget() { this.rescueTarget = null; }

  getRescueTarget() { return this.rescueTarget; }

  /** 担架触发框半径（HUD 可视化用）。 */
  getRecruitRadius() { return CARRY_RECRUIT_RADIUS; }

  /** 当前救援姿态单位列表。 */
  getRescuers() {
    return [...this.units.values()]
      .filter(unit => unit.entity?.getComponent?.('commandState')?.stance === 'rescue'
        && unit.entity.isDead !== true && unit.entity.isDying !== true);
  }

  /** 每帧驱动所有单位的姿态行为（搬运编排先行，保证本帧担架位一致）。 */
  updateStances(now = this.now(), deltaTime = 0) {
    if (!this.units.size) return;
    this._updateRescueMission(deltaTime);
    // 每帧重置缓存：跟随阵位（整队一次阵型计算）与队伍级索敌（每方阵队一次；Map 复用防每帧分配）
    this._escortPointCache = null;
    if (this._squadTargetCache) this._squadTargetCache.clear();
    else this._squadTargetCache = new Map();
    // 共享路线每帧只推进一次（格子缓存命中零检测；全场部队按各自阵型偏移平移）
    this._armyRouteNext = this._armyRoute ? this._advanceArmyRoute(this._armyRoute) : null;
    // 每帧只解析一次当前操控者：百人军团逐单位调用 provider/catch 是不必要的热路径开销。
    const controlled = this._getCommander();
    for (const unit of this.units.values()) {
      const e = unit?.entity;
      if (!e || e.isDead === true || e.isDying === true || e.isCorpse === true) {
        this._freezeDeadEntity(e);
        if (e?.id != null) this.units.delete(e.id);
        continue;
      }
      this._updateUnitStance(unit, now, controlled);
    }
  }

  /**
   * 搬运任务编排（担架载具化）：
   * - 招募态：任意存活编队士兵走进伤员周围触发框（CARRY_RECRUIT_RADIUS）即自动上担架，
   *   无需玩家下达「抢救伤员」指令——两名最近士兵成为担架兵（载具），伤员为乘客
   * - 搬运态：玩家恢复移动输入，亲自驾驶「伤员+担架兵」组合体移动回营地；
   *   担架兵以伤员航向为锚左右刚性贴位（本编排跑在 AFTER_SCENE 阶段，晚于玩家移动）
   * - 任一担架兵警戒半径内遇敌 → 解散担架、放下伤员迎战；战后士兵重新走近即再次挂载
   * - 担架兵折损致不足两人 → 同样解散，回到招募态
   * - 伤员抵达目标点 → onRescueComplete（场景触发 enterRegion 等剧情链）
   */
  _updateRescueMission(deltaTime = 0) {
    const rescue = this.rescueTarget;
    if (!rescue) return;
    const controlled = this._getCommander();
    const body = rescue.entity;
    const bodyTransform = body?.getComponent?.('transform');
    if (!body || body.isDead === true || body.isDying === true || !bodyTransform) {
      this.rescueTarget = null;
      return;
    }

    if (!rescue.carrying) {
      // 触发框招募：统计进入伤员周围触发框的存活编队士兵（与姿态无关，走近即上担架）
      // 敌情未解除（伤员周围仍有敌人）时不挂载：士兵先迎战，战斗结束自动恢复招募
      if (this._nearestEnemy(bodyTransform.position, STANCE_PROFILES.rescue.aggroRadius)) return;
      const candidates = [...this.units.values()].filter(unit => {
        const entity = unit.entity;
        if (!entity || entity.isDead === true || entity.isDying === true) return false;
        if (entity === controlled) return false;
        // 主将大旗不参与担架搬运（举旗兵不抬担架）
        if (entity.isMainBanner === true) return false;
        const transform = entity.getComponent?.('transform');
        if (!transform) return false;
        const command = entity.getComponent?.('commandState');
        if (!command) return false;
        return Math.hypot(
          transform.position.x - bodyTransform.position.x,
          transform.position.y - bodyTransform.position.y
        ) <= CARRY_RECRUIT_RADIUS;
      });
      if (candidates.length >= CARRY_MIN_CARRIERS) {
        candidates.sort((a, b) => {
          const ta = a.entity.getComponent('transform');
          const tb = b.entity.getComponent('transform');
          const da = Math.hypot(ta.position.x - bodyTransform.position.x, ta.position.y - bodyTransform.position.y);
          const db = Math.hypot(tb.position.x - bodyTransform.position.x, tb.position.y - bodyTransform.position.y);
          return da - db;
        });
        const bearers = candidates.slice(0, CARRY_MIN_CARRIERS);
        rescue.carrying = true;
        rescue.bearers = bearers.map(unit => unit.entity.id);
        rescue.heading = { x: 1, y: 0 };
        for (const unit of bearers) {
          const command = unit.entity.getComponent?.('commandState');
          if (command) {
            command.stance = 'rescue';
            command.carryState = 'carrying';
            command.goal = null;
            command.post = null;
          }
          this._stop(unit.entity);
        }
        this._carryStarted = true;
        try {
          this.onCarryStart?.({ bearerIds: rescue.bearers.slice() });
        } catch (error) {
          console.warn('[ArmyCommandSystem] onCarryStart failed', error?.message || error);
        }
      }
      return;
    }

    // 搬运态：担架兵存活校验（折损致不足两人 → 解散担架）。
    // 切到某个担架兵时立即将其移出刚性贴位链并清掉搬运状态，玩家移动权优先。
    const bearers = [];
    for (const id of rescue.bearers || []) {
      const entity = this.units.get(id)?.entity || null;
      if (!entity || entity.isDead === true || entity.isDying === true
        || !entity.getComponent?.('transform')) continue;
      if (entity === controlled) {
        const command = entity.getComponent?.('commandState');
        if (command) command.carryState = null;
        continue;
      }
      bearers.push(entity);
    }
    if (bearers.length < CARRY_MIN_CARRIERS) {
      this._dismountRescue(bearers);
      return;
    }
    // 遇敌中断：任一担架兵警戒半径内出现敌人 → 解散担架、放下伤员迎战
    for (const entity of bearers) {
      const position = entity.getComponent('transform')?.position;
      if (position && this._nearestEnemy(position, STANCE_PROFILES.rescue.aggroRadius)) {
        this._breakRescue(bearers.map(bearerEntity => ({ entity: bearerEntity })));
        return;
      }
    }
    // 担架位贴行：以伤员移动方向为航向，两名担架兵左右刚性贴位（组成单一组合体）
    const bodyMovement = body.getComponent?.('movement');
    const bodyVelocity = bodyMovement?.velocity || null;
    const moving = bodyVelocity && Math.hypot(bodyVelocity.x, bodyVelocity.y) > 4;
    if (moving) {
      const mag = Math.hypot(bodyVelocity.x, bodyVelocity.y);
      rescue.heading = { x: bodyVelocity.x / mag, y: bodyVelocity.y / mag };
    }
    const heading = rescue.heading || { x: 1, y: 0 };
    const side = { x: -heading.y, y: heading.x };
    const offsets = [
      { x: side.x * CARRY_FORM_OFFSET, y: side.y * CARRY_FORM_OFFSET },
      { x: -side.x * CARRY_FORM_OFFSET, y: -side.y * CARRY_FORM_OFFSET }
    ];
    bearers.forEach((entity, index) => {
      const transform = entity.getComponent('transform');
      const offset = offsets[index % offsets.length];
      transform.position.x = bodyTransform.position.x + offset.x;
      transform.position.y = bodyTransform.position.y + offset.y;
      const unitMovement = entity.getComponent?.('movement');
      if (unitMovement && unitMovement.velocity) unitMovement.velocity = { x: 0, y: 0 };
      entity.getComponent?.('sprite')?.playAnimation?.(moving ? 'walk' : 'idle');
    });
    // 抵达判定：伤员（组合体）进入救援目标点 → 完成搬运，剧情链由回调接手
    const goal = rescue.goal;
    if (goal) {
      const dist = Math.hypot(goal.x - bodyTransform.position.x, goal.y - bodyTransform.position.y);
      if (dist <= CARRY_GOAL_RADIUS) {
        this._completeRescue();
      }
    }
  }

  /** 遇敌中断：放下伤员（留在原地），全体救援单位切原地防守自动战斗。 */
  _breakRescue(rescuers) {
    for (const unit of rescuers) {
      const command = unit.entity.getComponent?.('commandState');
      if (!command) continue;
      const transform = unit.entity.getComponent?.('transform');
      command.stance = 'hold';
      command.goal = null;
      command.carryState = null;
      command.post = transform ? { x: transform.position.x, y: transform.position.y } : command.post;
    }
    if (this.rescueTarget) this.rescueTarget.carrying = false;
    this._notifyCarryEnd();
    const payload = { regionId: this.rescueTarget?.regionId || null };
    try {
      this.onRescueInterrupt?.(payload);
    } catch (error) {
      console.warn('[ArmyCommandSystem] onRescueInterrupt failed', error?.message || error);
    }
  }

  /** 担架解散（担架兵折损致不足两人）：伤员重新倒地，回到触发框招募态。 */
  _dismountRescue(bearers) {
    for (const entity of bearers) {
      const command = entity.getComponent?.('commandState');
      if (!command) continue;
      command.stance = 'hold';
      command.carryState = null;
      command.goal = null;
    }
    if (this.rescueTarget) this.rescueTarget.carrying = false;
    this._notifyCarryEnd();
  }

  /** 通知场景伤员重新倒地（担架解散）；仅在挂载态下触发一次。 */
  _notifyCarryEnd() {
    if (!this._carryStarted) return;
    this._carryStarted = false;
    try {
      this.onCarryEnd?.({});
    } catch (error) {
      console.warn('[ArmyCommandSystem] onCarryEnd failed', error?.message || error);
    }
  }

  /** 搬运完成：伤员抵达目标点，救援单位就地驻守，清空搬运任务并回调剧情。 */
  _completeRescue() {
    const rescue = this.rescueTarget;
    for (const unit of this.getRescuers()) {
      const command = unit.entity.getComponent?.('commandState');
      if (!command) continue;
      const transform = unit.entity.getComponent?.('transform');
      command.stance = 'hold';
      command.goal = null;
      command.carryState = null;
      command.post = transform ? { x: transform.position.x, y: transform.position.y } : command.post;
    }
    if (rescue) {
      const bodyMovement = rescue.entity?.getComponent?.('movement');
      if (bodyMovement) bodyMovement.velocity = { x: 0, y: 0 };
      this.rescueTarget = null;
    }
    this._carryStarted = false;
    const payload = { regionId: rescue?.regionId || null, goal: rescue?.goal ? { ...rescue.goal } : null };
    try {
      this.onRescueComplete?.(payload);
    } catch (error) {
      console.warn('[ArmyCommandSystem] onRescueComplete failed', error?.message || error);
    }
  }

  _clearCarryStates() {
    for (const unit of this.units.values()) {
      const command = unit.entity?.getComponent?.('commandState');
      if (command?.carryState) command.carryState = null;
    }
  }

  _updateUnitStance(unit, now, controlled = this._getCommander()) {
    const entity = unit?.entity;
    if (!entity || entity.isDead === true || entity.isDying === true || entity.isCorpse === true) {
      this._freezeDeadEntity(entity);
      return;
    }
    // 玩家直接操控期间，军团姿态机不得写其速度/目标/攻击；切回 AI 后恢复受命。
    if (entity === controlled) return;
    const command = entity.getComponent?.('commandState');
    const transform = entity.getComponent?.('transform');
    const movement = entity.getComponent?.('movement');
    if (!command || !transform || !movement) return;
    if (movement.enabled === false) {
      if (movement.velocity) { movement.velocity.x = 0; movement.velocity.y = 0; }
      return;
    }
    // 主将大旗（2026-12-26 用户裁定：也是小兵）：倒旗后原地不动；未倒旗时照常走姿态机
    // （跟随/原地防守/移动目标/逃跑/正常移速），但不参与战斗——不索敌、不追击、不攻击。
    if (entity.bannerFallen === true) {
      this._stop(entity);
      return;
    }
    // 主将大旗独立移动模式（右键大旗圆盘「旗帜跟随主将移动 / 旗帜停在原地」）：
    // 只写大旗自身 commandState/movement，全军 setStance、行军 goal 等覆盖均不影响。
    if (entity.isMainBanner === true && command.bannerMode) {
      movement.clearPath?.();
      if (command.bannerMode === 'stop') {
        if (!command.post) command.post = { x: transform.position.x, y: transform.position.y };
        this._stop(entity);
        return;
      }
      const refCommander = unit.bannerCommanderRef || null;
      const commander = refCommander && refCommander.isDead !== true && refCommander.isDying !== true
        ? refCommander : this._getCommander();
      const anchor = commander?.getComponent?.('transform')?.position || null;
      if (!anchor) { this._stop(entity); return; }
      // 始终站在主将背后（左转→大旗在右，右转→大旗在左），跟随距离为原基准的 3 倍；转身时提速绕到背后
      const rear = resolveCommanderRearOffset(commander, BANNER_REAR_FOLLOW_DIST);
      const followPoint = { x: anchor.x + rear.x, y: anchor.y + rear.y };
      const dist = Math.hypot(followPoint.x - transform.position.x, followPoint.y - transform.position.y);
      if (dist > ARRIVE_RADIUS) this._moveTowards(entity, followPoint, 1.35);
      else this._stop(entity);
      return;
    }
    const nonCombat = entity.isMainBanner === true;
    let stance = command.stance;
    // 跟随主将模式下：大旗指挥范围内的己方士兵统一跟随主将（修正局部命令/旧姿态卡在 hold 的单位）
    if (stance !== 'escort' && stance !== 'ambush' && stance !== 'rescue' && stance !== 'flee'
      && !command.carryState && this._isPlayerLegion(unit)
      && this._companionStanceProvider?.() === 'escort' && !this._isUnitBusyForPreset(unit)) {
      const aura = this._resolveCommandBanner(entity);
      if (aura && this.isInCommandRange(entity, aura)) {
        command.stance = 'escort';
        command.goal = null;
        command.post = null;
        stance = 'escort';
      }
    }
    // 伏兵：原地隐藏，不主动索敌；仅当敌军进入近身范围（或本实体受击，见
    // _handleCombatDamage）才解除并在本帧转入 assault 接敌。
    if (stance === 'ambush') {
      const threat = this._nearestEnemy(transform.position, AMBUSH_ENGAGE_RADIUS);
      if (!threat) {
        if (!command.post) command.post = { x: transform.position.x, y: transform.position.y };
        this._stop(entity);
        return;
      }
      this.releaseAmbush({ entity, reason: 'engaged' });
      // 用新姿态重跑本单位本帧（只递归一层：stance 已不是 ambush）。
      this._updateUnitStance(unit, now, controlled);
      return;
    }
    // 军团名册防守档守卫（2026-12-01 用户裁定重申）：防守=原地驻守、不随主将移动——
    // 外部路径（战斗沿/指令残留等）把防守档成员误写成 escort 时，每帧纠正回 hold
    // 就地驻守（保留既有驻点，无驻点就地取位）；其余档位不受影响。
    if (stance === 'escort' && this._isPlayerLegion(unit)
      && this._companionStanceProvider?.() === 'hold'
      && !this._isUnitBusyForPreset(unit)) {
      command.stance = 'hold';
      command.goal = null;
      if (!command.post) {
        command.post = { x: transform.position.x, y: transform.position.y };
      }
      this._holdBehaviour(entity, command, transform, movement, STANCE_PROFILES.hold, now, false);
      return;
    }
    const profile = STANCE_PROFILES[stance] || STANCE_PROFILES.hold;

    // 建造作业优先：builder 在施工期间忽略姿态（moving 朝建造点，building 站定施工）
    const job = this.constructionJob;
    if (job && !job.done && job.builders.includes(entity.id)) {
      if (job.phase === 'moving' && command.goal) {
        this._moveToCommandGoal(entity, command, 1.0);
      } else {
        this._stop(entity);
      }
      return;
    }

    // 主将大旗指挥笼罩：脱离大旗指挥范围的进攻/推进/冲锋单位不再脱队追击，先收拢回旗下
    if (stance === 'assault' || stance === 'advance' || stance === 'charge') {
      const commandBanner = this._resolveCommandBanner(entity);
      if (commandBanner && !this.isInCommandRange(entity, commandBanner)) {
        this._moveTowards(entity, { x: commandBanner.x, y: commandBanner.y }, profile.speedMultiplier);
        return;
      }
    }

    // 到达移动下令点 → 清除 goal（hold/rescue 记为驻守点）
    if (command.goal) {
      const d = Math.hypot(command.goal.x - transform.position.x, command.goal.y - transform.position.y);
      if (d <= ARRIVE_RADIUS) {
        if (stance === 'hold' || stance === 'rescue') command.post = { ...command.goal };
        command.goal = null;
      }
    }

    // 快速逃命：远离最近敌人，永不接战；无威胁时执行移动目标
    if (stance === 'flee') {
      const threat = this._nearestEnemy(transform.position, Infinity);
      if (threat) {
        this._moveAwayFrom(entity, threat.getComponent('transform').position, profile.speedMultiplier);
        return;
      }
      if (command.goal) { this._moveToCommandGoal(entity, command, profile.speedMultiplier); return; }
      this._stop(entity);
      return;
    }

    // 抢救伤员（M4）：接近倒地单位；搬运中担架位贴行跟随
    if (stance === 'rescue') {
      this._updateRescueBehaviour(entity, command, transform, movement, profile, now);
      return;
    }

    // 全军撤退：目标为大营散开点；到达营区后原地驻守（不回旧前线 post）
    if (stance === 'retreat') {
      const campGoal = command._retreatGoalPoint || this._computeRetreatGoal(unit, entity);
      if (campGoal && Number.isFinite(campGoal.x) && Number.isFinite(campGoal.y)) {
        const remain = Math.hypot(campGoal.x - transform.position.x, campGoal.y - transform.position.y);
        if (remain > ARRIVE_RADIUS) {
          command._retreatGoalPoint = campGoal;
          command.goal = campGoal;
          command.post = null;
        } else {
          command._retreatGoalPoint = null;
          command.goal = null;
          command.post = { x: transform.position.x, y: transform.position.y };
        }
      }
    } else if (command._retreatGoalPoint) {
      command._retreatGoalPoint = null;
    }

    // 跟随武将（M5 默认态）：阵型偏移锚点=武将位置，敌进警戒范围接战，脱离回归
    if (stance === 'escort') {
      this._updateEscortBehaviour(entity, command, transform, movement, profile, now, nonCombat);
      return;
    }

    const target = nonCombat ? null : this._nearestEnemyForUnit(entity, transform.position, profile.aggroRadius);

    // 原地防守：敌超出驻守点脱离半径 → 无视威胁，回到驻守点
    if (stance === 'hold' && target && command.post) {
      const enemyTransform = target.getComponent?.('transform');
      const enemyLeash = enemyTransform
        ? Math.hypot(enemyTransform.position.x - command.post.x, enemyTransform.position.y - command.post.y)
        : Infinity;
      if (enemyLeash > profile.leashRadius) {
        this._holdBehaviour(entity, command, transform, movement, profile, now, false);
        return;
      }
    }

    // 接敌：攻击范围内 → 停下攻击（retreat 边撤边战：攻击不打断移动）
    if (target) {
      const targetTransform = target.getComponent?.('transform');
      const attackRange = (entity.getComponent?.('combat')?.attackRange || 40) + ATTACK_RANGE_PADDING;
      const enemyDist = targetTransform
        ? Math.hypot(targetTransform.position.x - transform.position.x, targetTransform.position.y - transform.position.y)
        : Infinity;
      if (enemyDist <= attackRange) {
        if (!profile.engageWhileMove) this._stop(entity);
        else if (command.goal) this._moveToCommandGoal(entity, command, profile.speedMultiplier);
        this._performAttackIfReady(entity, target, now);
        return;
      }
      // 警戒范围内但未接敌：assault/advance/charge 主动追击
      if (stance === 'assault' || stance === 'advance' || stance === 'charge') {
        // 同队 10 人按各自槽位偏移围向目标（间距约 2 身位），不挤到同一个点
        const chaseGoal = this._chaseGoalFor(entity, targetTransform.position);
        this._moveTowards(entity, chaseGoal, profile.speedMultiplier);
        return;
      }
      // retreat：有移动目标继续撤（engageWhileMove 已处理攻击）；无敌情目标 → 撤
    }

    // 无敌情：执行移动目标或回驻守点
    if (command.goal) {
      this._moveToCommandGoal(entity, command, profile.speedMultiplier);
      return;
    }
    if (stance === 'assault' || stance === 'advance' || stance === 'charge') {
      // 无敌无目标：原地待命
      this._stop(entity);
      return;
    }
    this._holdBehaviour(entity, command, transform, movement, profile, now, false);
  }

  /** 驻守行为：偏离驻守点则回归，否则停止。 */
  _holdBehaviour(entity, command, transform, movement, profile, now, engageWhileMove = false) {
    if (command.goal) {
      this._moveToCommandGoal(entity, command, profile.speedMultiplier);
      return;
    }
    if (!command.post) {
      command.post = { x: transform.position.x, y: transform.position.y };
      return;
    }
    const dist = Math.hypot(command.post.x - transform.position.x, command.post.y - transform.position.y);
    if (dist > ARRIVE_RADIUS) {
      this._moveTowards(entity, command.post, profile.speedMultiplier);
      return;
    }
    this._stop(entity);
  }

  /** 抢救伤员行为（M4）：无任务目标时保位；有目标则接近，搬运中担架位贴行。 */
  _updateRescueBehaviour(entity, command, transform, movement, profile, now) {
    // 担架兵挂载中：位置由搬运编排刚性驱动（担架载具），姿态机不做二次转向
    if (command.carryState === 'carrying') return;
    const rescue = this.rescueTarget;
    const bodyTransform = rescue?.entity?.getComponent?.('transform');
    if (!rescue || !bodyTransform) {
      this._holdBehaviour(entity, command, transform, movement, profile, now, true);
      return;
    }
    const dist = Math.hypot(bodyTransform.position.x - transform.position.x, bodyTransform.position.y - transform.position.y);
    if (dist <= CARRY_FORM_RADIUS) {
      // 已贴近伤员：在触发框内待命（招募编排会挑最近两人上担架）
      this._stop(entity);
      return;
    }
    this._moveTowards(entity, bodyTransform.position, profile.speedMultiplier);
  }

  /**
   * 跟随武将行为（M5 默认态）：武将位置为阵型锚点，敌入警戒范围且未脱离锚点 leash 时接战，
   * 其余时间回到个人跟随点（武将位置 + 阵型偏移）；无武将时退化为驻守。
   */
  _updateEscortBehaviour(entity, command, transform, movement, profile, now, nonCombat = false) {
    const commander = this._getCommander();
    const commanderTransform = commander?.getComponent?.('transform');
    if (!commanderTransform) {
      this._holdBehaviour(entity, command, transform, movement, profile, now, false);
      return;
    }
    const anchor = commanderTransform.position;
    const target = nonCombat ? null : this._nearestEnemyForUnit(entity, transform.position, profile.aggroRadius);
    if (target) {
      const enemyTransform = target.getComponent?.('transform');
      const attackRange = (entity.getComponent?.('combat')?.attackRange || 40) + ATTACK_RANGE_PADDING;
      const enemyDist = enemyTransform
        ? Math.hypot(enemyTransform.position.x - transform.position.x, enemyTransform.position.y - transform.position.y)
        : Infinity;
      const anchorLeash = enemyTransform
        ? Math.hypot(enemyTransform.position.x - anchor.x, enemyTransform.position.y - anchor.y)
        : Infinity;
      // 敌已进入攻击范围且未把战线拉离武将 → 站定接战
      if (enemyDist <= attackRange && anchorLeash <= profile.leashRadius) {
        this._stop(entity);
        this._performAttackIfReady(entity, target, now);
        return;
      }
    }
    const followPoint = this._escortFollowPoint(entity);
    const dist = Math.hypot(followPoint.x - transform.position.x, followPoint.y - transform.position.y);
    if (dist > ARRIVE_RADIUS) {
      this._moveTowards(entity, followPoint, profile.speedMultiplier);
      return;
    }
    this._stop(entity);
  }

  /** 个人跟随点：武将位置周围按 escort 单位注册序展开的阵型偏移，
   *  并保持最小跟随距离（用户裁定：士兵跟随武将时隔 2-3 个身位，不贴身）。
   *  整队阵位每帧只算一次（_escortPointCache），避免 100 人 × 每帧重排 O(N²)。 */
  _escortFollowPoint(entity) {
    const commander = this._getCommander();
    const anchor = commander?.getComponent?.('transform')?.position || { x: 0, y: 0 };
    let cache = this._escortPointCache;
    // 碰撞集合变化（栅栏建成/拆除）也要重算阵位：否则旧阵位仍在栅栏里，小兵顶着障碍不动
    const signature = this._navigationSignature();
    if (!cache || cache.anchor.x !== anchor.x || cache.anchor.y !== anchor.y
      || cache.signature !== signature) {
      const escortList = [...this.units.values()]
        .filter(unit => unit.entity !== commander
          && unit.entity?.getComponent?.('commandState')?.stance === 'escort'
          && unit.entity.isDead !== true && unit.entity.isDying !== true)
        .map(unit => unit.entity);
      const points = this._formationPoints(anchor, escortList);
      const map = new Map();
      for (let index = 0; index < escortList.length; index += 1) {
        map.set(escortList[index].id, points[index] || anchor);
      }
      cache = { anchor: { x: anchor.x, y: anchor.y }, map, signature };
      this._escortPointCache = cache;
    }
    const point = cache.map.get(entity.id) || anchor;
    const dx = point.x - anchor.x;
    const dy = point.y - anchor.y;
    const dist = Math.hypot(dx, dy);
    if (dist < ESCORT_FOLLOW_MIN_DIST) {
      // 阵型点贴着武将时沿自身方向外推到最小跟随距离；正中者默认落在武将身后
      const dirX = dist > 0.01 ? dx / dist : 0;
      const dirY = dist > 0.01 ? dy / dist : 1;
      return this._resolveFormationPoint({
        x: anchor.x + dirX * ESCORT_FOLLOW_MIN_DIST,
        y: anchor.y + dirY * ESCORT_FOLLOW_MIN_DIST
      }, anchor);
    }
    return point;
  }

  /** 友军追击点：目标点 + 本人槽位偏移（同队 10 人围向目标时保持约 2 身位间距；远程外扩）。 */
  _chaseGoalFor(entity, targetPosition) {
    const slot = entity?.npcSlotOffset;
    if (!slot || (slot.x === 0 && slot.y === 0)) return targetPosition;
    const scale = this._isRangedUnit(entity) ? 1.6 : 1;
    return {
      x: targetPosition.x + slot.x * scale,
      y: targetPosition.y + slot.y * scale
    };
  }

  _isRangedUnit(entity) {
    const unit = entity?.id != null ? this.units.get(entity.id) : null;
    if (unit?.unitClass === UNIT_CLASS_RANGED) return true;
    return Number(entity?.getComponent?.('combat')?.attackRange) >= 100;
  }

  /**
   * 队伍级索敌（每帧每队一次）：先按旧口径找最近敌人，若其属于某支 NPC 队伍，则整队 10 人
   * 改为从该敌对队伍里各取最近成员（优先消耗同一队敌人；分散围打不堆在一点）。
   * 无队伍/无敌对队伍时回退逐单位最近索敌。
   */
  _nearestEnemyForUnit(entity, position, maxRadius) {
    if (maxRadius <= 0) return null;
    const squad = entity?.npcSquad || null;
    if (!squad || !this._squadTargetCache) {
      return this._nearestEnemy(position, maxRadius);
    }
    const cacheKey = `${squad.id}|${Math.round(maxRadius)}`;
    let focus = this._squadTargetCache.get(cacheKey);
    if (focus === undefined) {
      const nearest = this._nearestEnemy(squad.center || position, maxRadius);
      focus = nearest?.npcSquad && nearest.npcSquad.aliveCount > 0 ? nearest.npcSquad : null;
      this._squadTargetCache.set(cacheKey, focus);
    }
    if (!focus) return this._nearestEnemy(position, maxRadius);
    // 从聚焦敌对队伍的存活成员里取离自己最近的一个（≤10 人，代价远低于全量扫描）
    let best = null;
    let bestDist = Infinity;
    const alive = focus.alive;
    for (let index = 0; index < alive.length; index += 1) {
      const candidate = alive[index];
      if (!candidate || candidate.isDead || candidate.isDying) continue;
      if (candidate.aiActive === false) continue;
      if (candidate.faction === 'ally' || candidate.faction === 'friendly') continue;
      if (candidate.getComponent?.('commandState')?.stance === 'ambush') continue;
      const transform = candidate.getComponent?.('transform');
      if (!transform) continue;
      const dist = Math.hypot(transform.position.x - position.x, transform.position.y - position.y);
      if (dist <= maxRadius && dist < bestDist) {
        best = candidate;
        bestDist = dist;
      }
    }
    return best || this._nearestEnemy(position, maxRadius);
  }

  /**
   * 行军路线规划（方阵区块 + 只探测边缘区块 + 射线边缘绕行 + 格子缓存）：
   * 以军队质心为路线起点、目标为终点算一条共享中心线；每人只保留自己的阵型偏移。
   * 只把最外圈区块（边缘区块）相对中心的偏移交给阻挡探测，内部区块不做障碍检测。
   * 直线可达时 route.waypoints = [goal]，转向目标与旧行为（目标+阵型偏移）完全一致。
   */
  _planArmyNavigation(units, points, goal) {
    this._armyRoute = null;
    this._armyRouteNext = null;
    if (!Array.isArray(units) || units.length === 0) return;
    const gx = Number(goal?.x);
    const gy = Number(goal?.y);
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
    const centerGoal = { x: gx, y: gy };
    const offsets = new Map();
    let sumX = 0;
    let sumY = 0;
    let samples = 0;
    for (let index = 0; index < units.length; index += 1) {
      const entity = units[index];
      const position = entity?.getComponent?.('transform')?.position;
      if (position) {
        sumX += position.x;
        sumY += position.y;
        samples += 1;
      }
      const point = points?.[index] || centerGoal;
      offsets.set(entity.id, { x: Number(point.x) - gx, y: Number(point.y) - gy });
    }
    if (!samples) return;
    const start = { x: sumX / samples, y: sumY / samples };
    // 方阵队（上限 25 人）为最小区块；只有凸包边界上的边缘区块参与阻挡探测
    const blocks = partitionSquadBlocks(units, SQUAD_BLOCK_SIZE);
    const blockCenters = blocks.map(members => {
      let bx = 0;
      let by = 0;
      for (let index = 0; index < members.length; index += 1) {
        const offset = offsets.get(members[index]?.id);
        if (!offset) continue;
        bx += offset.x;
        by += offset.y;
      }
      const count = Math.max(1, members.length);
      return { x: bx / count, y: by / count };
    });
    const edgeIndices = resolveEdgeBlockIndices(blockCenters);
    const edgeOffsets = [...edgeIndices].map(index => blockCenters[index]);
    const signature = this._navigationSignature();
    const route = this.squadNavigation.resolveRoute({
      start,
      goal: centerGoal,
      isBlocked: (x, y) => this._isNavigationBlocked(x, y),
      signature,
      probeOffsets: edgeOffsets
    });
    const waypoints = Array.isArray(route?.waypoints) ? route.waypoints : [];
    if (waypoints.length === 0) return;
    this._armyRoute = {
      goal: centerGoal,
      waypoints,
      offsets,
      memberIds: units.map(entity => entity?.id),
      edgeOffsets
    };
  }

  /**
   * 每帧推进共享路线：质心格子缓存命中直接取统一「下一航点」（无阻挡检测、无重新寻路）；
   * 未命中（脱离走廊）才以边缘区块偏移补算一次并刷新缓存。
   */
  _advanceArmyRoute(route) {
    if (!route) return null;
    let sumX = 0;
    let sumY = 0;
    let samples = 0;
    for (let index = 0; index < route.memberIds.length; index += 1) {
      const unit = this.units.get(route.memberIds[index]);
      const entity = unit?.entity;
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      const position = entity.getComponent?.('transform')?.position;
      if (!position) continue;
      sumX += position.x;
      sumY += position.y;
      samples += 1;
    }
    if (!samples) return null;
    const center = { x: sumX / samples, y: sumY / samples };
    // 已进入终点附近（≤1 格）：直接收敛到终点，不再查缓存/重算
    if (Math.hypot(route.goal.x - center.x, route.goal.y - center.y)
      <= this.squadNavigation.cellSize) {
      return route.goal;
    }
    const signature = this._navigationSignature();
    const cached = this.squadNavigation.lookupNextPoint(center, route.goal, {
      signature,
      radiusCells: 2
    });
    if (cached) return cached;
    const result = this.squadNavigation.resolveRoute({
      start: center,
      goal: route.goal,
      isBlocked: (x, y) => this._isNavigationBlocked(x, y),
      signature,
      probeOffsets: route.edgeOffsets
    });
    const waypoints = Array.isArray(result?.waypoints) ? result.waypoints : [];
    if (waypoints.length === 0) return null;
    route.waypoints = waypoints;
    return waypoints[0] || null;
  }

  /** 朝命令目标移动：有共享路线时按「路线下一航点 + 本人阵型偏移」平移，否则保持直线逼近。 */
  _moveToCommandGoal(entity, command, speedMultiplier = 1) {
    const route = this._armyRoute;
    if (route && this._armyRouteNext) {
      const offset = route.offsets.get(entity.id);
      if (offset) {
        this._moveTowards(entity, {
          x: this._armyRouteNext.x + offset.x,
          y: this._armyRouteNext.y + offset.y
        }, speedMultiplier);
        return;
      }
    }
    this._moveTowards(entity, command.goal, speedMultiplier);
  }

  /**
   * 阵位落入/越过阻挡（如栅栏）时，沿「锚点→阵位」采样截断到阻挡前的最后可行点：
   * 小兵不会被分配到栅栏另一侧，也不会把阵位定在碰撞多边形内部顶着障碍不动。
   * 全程无阻挡时原样返回（零分配）。
   */
  _resolveFormationPoint(point, anchor) {
    if (!point || !anchor) return point;
    if (!this._collisionProbe) return point;
    const ax = Number(anchor.x);
    const ay = Number(anchor.y);
    const dx = Number(point.x) - ax;
    const dy = Number(point.y) - ay;
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) return point;
    const distance = Math.hypot(dx, dy);
    if (!(distance > 1e-6)) return point;
    if (!this._collisionProbe.isSegmentBlocked(ax, ay, point.x, point.y)) return point;
    // 沿射线按 8px（小于栅栏厚度）步进找阻挡点前最后一个可站立位置
    const steps = Math.max(1, Math.ceil(distance / 8));
    let lastX = ax;
    let lastY = ay;
    for (let index = 1; index <= steps; index += 1) {
      const ratio = index / steps;
      const x = ax + dx * ratio;
      const y = ay + dy * ratio;
      if (this._collisionProbe.isBlocked(x, y)) break;
      lastX = x;
      lastY = y;
    }
    return { x: lastX, y: lastY };
  }

  /** 局部避障方向：直线可走取原方向，被栅栏等碰撞体挡住时按扇面绕行（保持一侧防抖动）。 */
  _steerAroundObstacles(entity, from, target) {
    const dx = target.x - from.x;
    const dy = target.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (!(distance > 1e-6)) return null;
    if (!this._collisionProbe) return { x: dx / distance, y: dy / distance };
    const result = resolveSteerDirection({
      from,
      to: target,
      lookAhead: STEER_LOOK_AHEAD,
      isBlocked: (x, y) => this._isNavigationBlocked(x, y),
      preferredSide: entity?._navAvoidSide
    });
    if (result && entity) entity._navAvoidSide = result.side;
    return result;
  }

  _moveTowards(entity, target, speedMultiplier = 1) {
    const movement = entity.getComponent?.('movement');
    const transform = entity.getComponent?.('transform');
    if (!movement || !transform) return;
    // 营地栅栏引导：目标在栅栏环另一侧且直线被挡时，先沿外围绕行到开放营门（门外/门内站位→穿门洞）
    const guidedTarget = this._resolveFenceGuidedTarget(entity, transform.position, target);
    const dx = guidedTarget.x - transform.position.x;
    const dy = guidedTarget.y - transform.position.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 2) { this._stop(entity); return; }
    const speed = (movement.speed || SOLDIER_BASE_SPEED) * speedMultiplier;
    const direction = this._steerAroundObstacles(entity, transform.position, guidedTarget);
    if (!direction) { this._stop(entity); return; }
    const safeDir = this._avoidCommanderPersonalSpace(entity, transform.position, direction);
    movement.velocity = { x: safeDir.x * speed, y: safeDir.y * speed };
    entity.getComponent?.('sprite')?.playAnimation?.('walk');
  }

  /**
   * 主将 32px 近身圈滑行避让：己方单位在圈边（32+8px 缓冲）若仍朝主将方向走，剥掉径向向内分量
   * 改为切向绕行，避免每帧往里顶、碰撞再弹回的抖动；主将大旗不参与此偏移（走专属 64px 跟随点）。
   */
  _avoidCommanderPersonalSpace(entity, from, direction) {
    if (!direction || entity.isMainBanner === true) return direction;
    if (entity.faction !== 'ally' && entity.faction !== 'friendly' && entity.faction !== 'player') return direction;
    const commander = this._getCommander();
    if (!commander || commander === entity) return direction;
    const ap = commander.getComponent?.('transform')?.position;
    if (!ap) return direction;
    const rx = from.x - ap.x;
    const ry = from.y - ap.y;
    const dist = Math.hypot(rx, ry);
    if (dist >= 40 || dist < 1e-4) return direction;
    const ux = rx / dist;
    const uy = ry / dist;
    const dot = direction.x * ux + direction.y * uy;
    if (dot >= 0) return direction;
    let tx = direction.x - dot * ux;
    let ty = direction.y - dot * uy;
    let len = Math.hypot(tx, ty);
    if (len < 1e-4) {
      const side = entity._navAvoidSide === -1 ? -1 : 1;
      tx = -uy * side;
      ty = ux * side;
      len = 1;
    }
    return { x: tx / len, y: ty / len };
  }

  _moveAwayFrom(entity, threatPos, speedMultiplier = 1) {
    const movement = entity.getComponent?.('movement');
    const transform = entity.getComponent?.('transform');
    if (!movement || !transform) return;
    const dx = transform.position.x - threatPos.x;
    const dy = transform.position.y - threatPos.y;
    const dist = Math.hypot(dx, dy) || 1;
    const speed = (movement.speed || SOLDIER_BASE_SPEED) * speedMultiplier;
    const direction = this._steerAroundObstacles(entity, transform.position, {
      x: transform.position.x + (dx / dist) * STEER_LOOK_AHEAD,
      y: transform.position.y + (dy / dist) * STEER_LOOK_AHEAD
    });
    if (!direction) { this._stop(entity); return; }
    movement.velocity = { x: direction.x * speed, y: direction.y * speed };
    entity.getComponent?.('sprite')?.playAnimation?.('walk');
  }

  _stop(entity) {
    const movement = entity.getComponent?.('movement');
    if (movement) movement.velocity = { x: 0, y: 0 };
    entity.getComponent?.('sprite')?.playAnimation?.('idle');
  }

  /** 死亡/濒死/尸体冻结：原地清零速度与路径，绝不改写尸体死亡剪辑或重建 velocity 驱动位移。 */
  _freezeDeadEntity(entity) {
    if (!entity) return;
    const movement = entity.getComponent?.('movement');
    if (!movement) return;
    if (movement.velocity) {
      movement.velocity.x = 0;
      movement.velocity.y = 0;
    }
    movement.clearPath?.();
  }

  /** 注入全军撤退的大营目标提供器：(armyId, entity) => {x,y}|null（世界坐标）。 */
  setRetreatGoalProvider(provider) {
    this._retreatGoalProvider = typeof provider === 'function' ? provider : null;
  }

  /** 计算单位撤退目标点：大营中心 + 按编制序号的阵型散开偏移（避免百人堆叠同一点）。 */
  _computeRetreatGoal(unit, entity) {
    let center = null;
    if (this._retreatGoalProvider) {
      try { center = this._retreatGoalProvider(unit?.armyId || '', entity) || null; } catch (error) { center = null; }
    }
    if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y)) {
      const fallbackPos = this._getCommander()?.getComponent?.('transform')?.position || null;
      if (!fallbackPos || !Number.isFinite(fallbackPos.x) || !Number.isFinite(fallbackPos.y)) return null;
      center = fallbackPos;
    }
    const index = Math.max(0, Math.floor(Number(unit?.formationIndex) || 0));
    const col = index % 10;
    const row = Math.floor(index / 10) % 8;
    return { x: center.x + (col - 4.5) * 56, y: center.y + row * 44 - 80 };
  }

  _nearestEnemy(position, maxRadius) {
    if (maxRadius <= 0) return null;
    let best = null;
    let bestDist = Infinity;
    for (const enemy of this.enemies) {
      if (!enemy || enemy.isDead || enemy.isDying) continue;
      // 休眠单位（aiActive=false，待剧情激活）与 AI 索敌（FactionRules.isHostileTarget）同口径：
      // 姿态机不得在开战前把到场待命的休眠敌人当目标（如 S02 问罪现场的信众 vs 县兵）
      if (enemy.aiActive === false) continue;
      if (enemy.faction === 'ally' || enemy.faction === 'friendly') continue;
      // 主将未亡的站立大旗不可被攻击，不进入索敌池；倒旗后才可被攻击/夺取
      if (enemy.isMainBanner === true && enemy.bannerFallen !== true) continue;
      // 埋伏中的敌军不进入军团索敌池（受到 AOE 伤害解除后才会被锁定）
      if (enemy.getComponent?.('commandState')?.stance === 'ambush') continue;
      const transform = enemy.getComponent?.('transform');
      if (!transform) continue;
      const dist = Math.hypot(transform.position.x - position.x, transform.position.y - position.y);
      if (dist <= maxRadius && dist < bestDist) { best = enemy; bestDist = dist; }
    }
    return best;
  }

  /** 冷却与攻击动画由 CombatComponent/performAttack 内部管理；击杀链全自动触发。 */
  _performAttackIfReady(entity, target, now) {
    if (!this.combatSystem || !target) return;
    try {
      this.combatSystem.performAttack(entity, target, now);
    } catch (error) {
      console.warn('[ArmyCommandSystem] performAttack failed', error?.message || error);
    }
  }

  _allArrived(order) {
    for (const id of order.unitIds) {
      const unit = this.units.get(id);
      const transform = unit?.entity.getComponent?.('transform');
      if (!transform) continue;
      // 按本人阵型目标点判定到位（间距加宽后阵位不再落在 ARRIVE_RADIUS 内的中心圆里）
      const target = order.goals?.get(id) || order.goal;
      if (Math.hypot(transform.position.x - target.x, transform.position.y - target.y) > ARRIVE_RADIUS) {
        return false;
      }
    }
    return true;
  }

  /** 主将面向（MovementComponent.facing 四向）→ 阵型朝向向量。 */
  _formationFacing(goal, units) {
    if (this.marchMission && this.marchMission.done !== true) {
      // 行军中：行军方向 = 全军质心 → 当前路点
      let sumX = 0;
      let sumY = 0;
      let samples = 0;
      for (const entity of units) {
        const position = entity.getComponent?.('transform')?.position;
        if (!position) continue;
        sumX += position.x;
        sumY += position.y;
        samples += 1;
      }
      const dx = goal.x - (samples ? sumX / samples : goal.x);
      const dy = goal.y - (samples ? sumY / samples : goal.y);
      if (dx * dx + dy * dy > 1) {
        const length = Math.hypot(dx, dy);
        return { x: dx / length, y: dy / length };
      }
    }
    const facing = this._getCommander()?.getComponent?.('movement')?.facing;
    return FORMATION_FACING[facing] || FORMATION_FACING.down;
  }

  /**
   * 阵型偏移点：目标点为中心按当前阵型（this.formation）分布，槽位随阵型朝向旋转，
   * 按兵种自动站位——近战前排、远程后排（2026-12-06 修正倒挂：近战应取投影最大处）。
   * 「前」= 阵型朝向上的投影最大处（朝向见 _formationFacing）；同类按阵型序号相邻。
   * 返回数组与入参 units 一一对应（调用方按 index 取点）。
   */
  _formationPoints(goal, units) {
    const count = units.length;
    const shape = FORMATION_SHAPES[this.formation] || FORMATION_SHAPES.square;
    const facing = this._formationFacing(goal, units);
    // 阵位生成本身可能不在帧更新内（下令/切阵），先同步一次碰撞探针
    this._collisionProbe?.sync?.();
    const slots = shape(count).map(offset => {
      const rotated = rotateFormationOffset(offset, facing);
      return this._resolveFormationPoint({
        x: goal.x + rotated.x,
        y: goal.y + rotated.y
      }, goal);
    });
    // 槽位自后向前排序（投影升序；同深按槽位序）
    const slotOrder = slots
      .map((slot, index) => ({
        index,
        depth: (slot.x - goal.x) * facing.x + (slot.y - goal.y) * facing.y
      }))
      .sort((a, b) => a.depth - b.depth || a.index - b.index)
      .map(entry => entry.index);
    // 单位自后向前排序：远程靠后、近战靠前；同类按阵型序号
    const ranked = units
      .map((entity, index) => {
        const unit = this.units.get(entity.id);
        return { index, ranged: unit?.unitClass === UNIT_CLASS_RANGED ? 1 : 0, slot: unit?.formationIndex ?? index };
      })
      .sort((a, b) => a.ranged - b.ranged || a.slot - b.slot || a.index - b.index);
    const points = new Array(count);
    // 排序倒挂修正（2026-12-06）：近战（rank 0）应取「前」= 投影最大槽位（原实现取最小，
    // 近战实际落在后排，与「近战前排、远程后排」的注释/规格相反）
    ranked.forEach((entry, rank) => { points[entry.index] = slots[slotOrder[count - 1 - rank]]; });
    return points;
  }
}

export { SquadMemberComponent, CommandStateComponent, ARMY_STANCES };
export default ArmyCommandSystem;
