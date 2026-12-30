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
 * FormationPool - 军阵队形池（模块 16 阶段 1：军制树与池化数据）
 *
 * 职责（纯查询/纯函数，不修改实体，不跑战斗结算）：
 * - 人数壳池解析（P42）：玩家可见壳只有 部1000 → 曲500 → 屯100 → 队50 → 什10(5x2) → 伍5(5x1)；
 *   25 人 5×5 块仅作内部寻路/站位块（_internalBlock），不充当可见池（如 40 人队对外为「队 40/50」）。
 * - 分母恒为壳编制容量、平时掉人不换壳；阵破才下钻拆壳（伍除外），本场不再自动合回；
 *   伍壳破阵值满值不拆编制，只有减员到 1 人（2/5→1/5）时伍破散为 1 名无壳单兵（返回 null，单体伤害与单人血条）。
 * - 池成员扁平列表（每次按存活成员实时展开，避免缓存脏读）+ 同兵种分池（近战/远程/骑兵分别结算）。
 * - 共享 HP 池计算与阈值减员推导纯函数（阶段 2 伤害分流直接复用）。
 * - 陷阵/阵破状态：破阵值累计在当前有效壳节点上（满值立即 dissolvePoolNode 下钻拆层并清空破阵计时）；
 *   阵营侧 8 秒阵破解锁由 FormationCombatSystem.markSideBroken 独立维持。
 */
import {
  NPC_SQUAD_SIZE,
  NPC_BIG_SQUAD_SIZE,
  NPC_QU_SIZE,
  NPC_BU_SIZE
} from './NpcSquadSystem.js';

/** 各层级池容量（人数上限）：部1000 → 曲500 → 屯100（内部 key 沿用 big）→ 方阵块 5×5(25) / 5×2(10) / 5×1(5)。 */
export const FORMATION_POOL_TIERS = Object.freeze({
  bu: NPC_BU_SIZE,        // 部 1000
  qu: NPC_QU_SIZE,        // 曲 500
  big: NPC_BIG_SQUAD_SIZE, // 屯 100（2 队共 100 人）
  team: 50,               // 队 50（2 组 5×5 方队）
  block5x5: 25,           // 5×5 方阵块（战斗最小寻路单位）
  block5x2: 10,           // 5×2 什（2 伍共 10 人）
  block5x1: 5             // 5×1 伍（5 人并排）
});

/** 陷阵破阵：破阵值满值、阵破持续时间、单次冲阵基础破阵值。 */
export const FORMATION_BREAK_MAX = 100;
export const FORMATION_BREAK_DURATION_MS = 8000;
export const FORMATION_BREAK_BASE_GAIN = 30;

/**
 * 方阵块规格（2026-12-31 新军制）：仅标准三档 25(5×5) / 10(5×2 什) / 5(5×1 伍) 成块；
 * 少于 5 人或非标准块数返回 null（按单个散兵算，不组方阵池）。
 */
export function resolveBlockFormationSpec(count) {
  const aliveCount = Math.max(0, Math.floor(Number(count) || 0));
  if (aliveCount === FORMATION_POOL_TIERS.block5x5) {
    return { tier: '5x5', capacity: FORMATION_POOL_TIERS.block5x5, cols: 5, rows: 5 };
  }
  if (aliveCount === FORMATION_POOL_TIERS.block5x2) {
    return { tier: '5x2', capacity: FORMATION_POOL_TIERS.block5x2, cols: 5, rows: 2 };
  }
  if (aliveCount === FORMATION_POOL_TIERS.block5x1) {
    return { tier: '5x1', capacity: FORMATION_POOL_TIERS.block5x1, cols: 5, rows: 1 };
  }
  return null;
}

/**
 * 节点是否处于阵破状态（仅用于尚无 _sys 拆层接口的裸节点按到期时间惰性恢复；正式池节点阵破即由 dissolvePoolNode 清零计时并标 _dissolved）。
 * @param {Object|null} node 池节点（部/曲/屯/队/方阵块）
 * @param {number} [now=Date.now()]
 * @returns {boolean}
 */
export function isFormationBroken(node, now = Date.now()) {
  if (!node) return false;
  const until = Number(node._formationBreakUntil) || 0;
  if (until <= 0) return false;
  if (until > now) return true;
  node._formationBreakUntil = 0;
  node._formationBreakValue = 0;
  return false;
}

/**
 * 累积破阵值：满值立即下钻拆层（有 _sys.dissolvePoolNode 时解散本层壳并清零计时；无 _sys 裸节点写 durationMs 到期时间兜底）。
 * @param {Object|null} node 池节点
 * @param {number} amount 本次破阵值
 * @param {number} [now=Date.now()]
 * @param {number} [durationMs=FORMATION_BREAK_DURATION_MS]
 * @returns {{broken:boolean, value:number, brokeNow:boolean}}
 */
export function accumulateFormationBreak(
  node,
  amount,
  now = Date.now(),
  durationMs = FORMATION_BREAK_DURATION_MS
) {
  if (!node) return { broken: false, value: 0, brokeNow: false };
  if (isFormationBroken(node, now)) return { broken: true, value: FORMATION_BREAK_MAX, brokeNow: false };
  const gain = Math.max(0, Number(amount) || 0);
  const value = Math.max(0, Number(node._formationBreakValue) || 0) + gain;
  if (value < FORMATION_BREAK_MAX) {
    node._formationBreakValue = value;
    return { broken: false, value, brokeNow: false };
  }
  node._formationBreakValue = 0;
  node._formationBreakUntil = now + Math.max(0, Number(durationMs) || FORMATION_BREAK_DURATION_MS);
  // 伍壳是最小可见编制，破阵值满值只进入 8 秒阵破状态、不拆散编制；其余真实壳破阵即下钻拆层（本场不自动合回）
  if (!isWuSquadShell(node) && typeof node._sys?.dissolvePoolNode === 'function') node._sys.dissolvePoolNode(node);
  return { broken: true, value: 0, brokeNow: true };
}

/** 是否伍（5 人小队）节点：伍壳不被破阵值拆散，只在减员至 1 人时崩解为单兵。 */
function isWuSquadShell(node) {
  return Boolean(node) && Array.isArray(node.members) && !Array.isArray(node.squads) && (Number(node.capacity) || 5) <= 5;
}

function canDissolveOnBreak(node) {
  return typeof node?._sys?.dissolvePoolNode === 'function' && !isWuSquadShell(node);
}

/** 破阵进度（0~1；已阵破返回 1）。HUD 读取用。 */
export function getFormationBreakRatio(node, now = Date.now()) {
  if (!node) return 0;
  if (isFormationBroken(node, now)) return 1;
  const value = Math.max(0, Number(node._formationBreakValue) || 0);
  return Math.min(1, value / FORMATION_BREAK_MAX);
}

/** 方阵块按容量规格映射显示层级（分母恒取块容量，残员如伍 4/5 依然显示伍）：≤5→伍(5x1)、≤10→什(5x2)、其余→队(5x5)。 */
export function resolveShellTierForCapacity(cap) {
  const c = Math.max(1, Number(cap) || 5);
  if (c <= 5) return { tier: '5x1', capacity: c };
  if (c <= 10) return { tier: '5x2', capacity: c };
  return { tier: '5x5', capacity: c };
}

function isMemberAlive(entity) {
  return Boolean(entity) && entity.isDead !== true && entity.isDying !== true;
}

/** 方阵块存活成员（优先取已刷新的 alive 快照，再按 isDead/isDying 过滤，跨 sync 当帧也准确）。 */
function squadAliveMembers(squad) {
  if (!squad) return [];
  if (Array.isArray(squad.alive) && (squad.alive.length > 0 || !Array.isArray(squad.members))) {
    return squad.alive.filter(isMemberAlive);
  }
  return (squad.members || []).filter(isMemberAlive);
}

/**
 * 遍历归属该壳子树的方阵块：排除由阵破拆出的独立块（_independent 不再并入上层壳）。
 * 与 resolveEffectivePoolForSquad 的 chain 优先级一致：高层壳未解散时认领整棵非独立子树。
 */
function forEachShellSquad(node, kind, visit) {
  if (!node || node._dissolved === true) return;
  if (kind === 'team') {
    const list = node.squads || [];
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      if (s.team === node || (!s.team && !s._independent)) visit(s);
    }
    return;
  }
  if (kind === 'big') {
    const list = node.squads || [];
    for (let i = 0; i < list.length; i += 1) {
      if (!list[i]._independent) visit(list[i]);
    }
    return;
  }
  if (kind === 'qu') {
    const bigs = node.bigs || [];
    for (let i = 0; i < bigs.length; i += 1) {
      const sqs = bigs[i].squads || [];
      for (let j = 0; j < sqs.length; j += 1) if (!sqs[j]._independent) visit(sqs[j]);
    }
    return;
  }
  if (kind === 'bu') {
    const qus = node.qus || [];
    for (let i = 0; i < qus.length; i += 1) {
      const bigs = qus[i].bigs || [];
      for (let j = 0; j < bigs.length; j += 1) {
        const sqs = bigs[j].squads || [];
        for (let k = 0; k < sqs.length; k += 1) if (!sqs[k]._independent) visit(sqs[k]);
      }
    }
  }
}

function countShellAlive(node, kind) {
  if (kind === 'squad') return squadAliveMembers(node).length;
  let total = 0;
  forEachShellSquad(node, kind, s => {
    const list = squadAliveMembers(s);
    total += list.length;
  });
  return total;
}

/**
 * 壳子人数池解析（P42 拍板）：分母恒为玩家可见壳编制容量（1000/500/100/50/10/5），分子为当前存活人数；
 * 25 内部块不作对外壳；平时掉人不降层（伍保持到伍 2/5）；只有「阵破」才把非伍壳拆到下一级标准编制；
 * 任何可见壳存活只剩 1 人时视为壳破（返回 null，按无壳单兵走单体伤害与单人血条）。
 * @param {Object} squad 方阵块/小队块节点
 * @param {number} [now=Date.now()]
 * @returns {{node:Object, kind:string, tier:string, capacity:number, aliveCount:number}|null}
 */
export function resolveEffectivePoolForSquad(squad, now = Date.now()) {
  if (!squad || squad._dissolved === true) return null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const chain = [];
    if (!squad._independent) {
      const big = squad.big || null;
      const qu = big?.qu || null;
      const bu = qu?.bu || null;
      if (bu && bu.shellCapacity != null) chain.push({ node: bu, kind: 'bu', tier: 'bu', capacity: Number(bu.shellCapacity) });
      if (qu && qu.shellCapacity != null) chain.push({ node: qu, kind: 'qu', tier: 'qu', capacity: Number(qu.shellCapacity) });
      if (big && big.shellCapacity != null) chain.push({ node: big, kind: 'big', tier: 'big', capacity: Number(big.shellCapacity) });
      const team = squad.team || null;
      if (team && team._dissolved !== true) chain.push({ node: team, kind: 'team', tier: 'team', capacity: Number(team.shellCapacity) || 50 });
    }
    // 内部 5×5 块（_internalBlock，capacity 25）只作内部寻路/站位块，不直接充当玩家可见人数壳
    if (!squad._internalBlock) {
      const explicitCap = Number(squad.capacity);
      const aliveFallback = Math.max(0, Number(squad.aliveCount ?? squadAliveMembers(squad).length) || 0);
      const cap = explicitCap > 0 ? explicitCap : (aliveFallback >= 5 ? aliveFallback : 0);
      if (cap > 0) {
        const st = resolveShellTierForCapacity(cap);
        chain.push({ node: squad, kind: 'squad', tier: st.tier, capacity: st.capacity });
      }
    }

    let dissolvedRetry = false;
    for (const entry of chain) {
      const node = entry.node;
      if (!node || node._dissolved === true) continue;
      if (isFormationBroken(node, now)) {
        if (canDissolveOnBreak(node)) {
          node._sys.dissolvePoolNode(node);
          dissolvedRetry = true;
          break;
        }
        // 伍壳阵破不拆编制（继续认领，HUD 叠加「· 阵破」标识）；无拆层接口的裸 mock 节点维持跳过
        if (!isWuSquadShell(node)) continue;
      }
      const alive = countShellAlive(node, entry.kind);
      if (alive <= 0) continue;
      // 孤员不成壳（如伍 1/5）：即使尚未跑到下一次 sync 也立即按无壳单兵结算
      if ((entry.kind === 'team' || entry.kind === 'squad') && alive === 1) continue;
      return {
        node,
        kind: entry.kind,
        tier: entry.tier,
        capacity: entry.capacity,
        aliveCount: alive
      };
    }
    if (!dissolvedRetry) return null;
  }
  return null;
}

/**
 * 解析实体所属当前壳子人数池（保持壳子直到阵破下钻；无壳散兵返回 null）。
 */
export function resolveFormationPool(entity, now = Date.now()) {
  return resolveEffectivePoolForSquad(entity?.npcSquad || null, now);
}

/**
 * 池成员扁平列表（只读新数组，不缓存以避免拆层/阵亡当帧脏读；调用方勿原地修改成员）。
 * 与 resolveEffectivePoolForSquad 认领口径一致：高阶层级跳过 _independent 独立块。
 */
export function getFormationPoolMembers(pool) {
  if (!pool?.node) return [];
  const { node, kind } = pool;
  if (kind === 'squad') return squadAliveMembers(node);
  const members = [];
  forEachShellSquad(node, kind, s => {
    const list = squadAliveMembers(s);
    for (let i = 0; i < list.length; i += 1) members.push(list[i]);
  });
  return members;
}

/** 解析成员兵种（同兵种才同池平摊）：squadMember.unitClass → entity.unitClass → 攻击距离推断。 */
export function resolveMemberUnitClass(entity) {
  if (!entity) return 'melee';
  const member = entity.getComponent?.('squadMember');
  const explicit = String(member?.unitClass || entity.unitClass || '').trim().toLowerCase();
  if (explicit) return explicit;
  const attackRange = Number(entity.getComponent?.('combat')?.attackRange) || 0;
  return attackRange >= 100 ? 'ranged' : 'melee';
}

/**
 * 池成员按兵种分池（返回分组数组；同池内只做同兵种平摊）。
 * @param {Array<Object>} members
 * @returns {Array<{unitClass:string, members:Array<Object>}>}
 */
export function partitionFormationPoolByUnitClass(members) {
  const groups = new Map();
  const list = Array.isArray(members) ? members : [];
  for (let index = 0; index < list.length; index += 1) {
    const member = list[index];
    const unitClass = resolveMemberUnitClass(member);
    let bucket = groups.get(unitClass);
    if (!bucket) {
      bucket = [];
      groups.set(unitClass, bucket);
    }
    bucket.push(member);
  }
  const result = [];
  for (const [unitClass, bucket] of groups) result.push({ unitClass, members: bucket });
  return result;
}

/**
 * 汇总池当前 HP（遍历池成员 stats；只读）。
 * @returns {{hp:number, maxHp:number, ratio:number, aliveCount:number, unitMaxHp:number}}
 */
export function computeFormationPoolHp(members) {
  const list = Array.isArray(members) ? members : [];
  let hp = 0;
  let maxHp = 0;
  let aliveCount = 0;
  for (let index = 0; index < list.length; index += 1) {
    const stats = list[index]?.getComponent?.('stats');
    if (!stats) continue;
    const memberMaxHp = Math.max(0, Number(stats.maxHp) || 0);
    const memberHp = Math.max(0, Math.min(memberMaxHp, Number(stats.hp) || 0));
    hp += memberHp;
    maxHp += memberMaxHp;
    if (memberHp > 0) aliveCount += 1;
  }
  const unitMaxHp = aliveCount > 0 ? maxHp / aliveCount : 0;
  return {
    hp,
    maxHp,
    ratio: maxHp > 0 ? hp / maxHp : 0,
    aliveCount,
    unitMaxHp
  };
}

/**
 * 共享 HP 池 → 存活人数（阈值渐进减员纯函数）：
 * 池剩余血量每少一个单兵血量档位即减 1 人；满池为全满编人数。
 * @param {{hp:number, maxHp:number, capacity?:number, unitMaxHp?:number}} state
 * @returns {number}
 */
export function derivePoolAliveCount(state) {
  const hp = Math.max(0, Number(state?.hp) || 0);
  const maxHp = Math.max(0, Number(state?.maxHp) || 0);
  const capacity = Math.max(0, Math.floor(Number(state?.capacity) || 0));
  const unitMaxHp = Number(state?.unitMaxHp) > 0
    ? Number(state.unitMaxHp)
    : (capacity > 0 ? maxHp / capacity : 0);
  if (hp <= 0 || unitMaxHp <= 0) return 0;
  const alive = Math.ceil(hp / unitMaxHp);
  return capacity > 0 ? Math.min(capacity, alive) : alive;
}

export default {
  FORMATION_POOL_TIERS,
  FORMATION_BREAK_MAX,
  FORMATION_BREAK_DURATION_MS,
  FORMATION_BREAK_BASE_GAIN,
  resolveBlockFormationSpec,
  resolveShellTierForCapacity,
  resolveEffectivePoolForSquad,
  resolveFormationPool,
  isFormationBroken,
  accumulateFormationBreak,
  getFormationBreakRatio,
  getFormationPoolMembers,
  resolveMemberUnitClass,
  partitionFormationPoolByUnitClass,
  computeFormationPoolHp,
  derivePoolAliveCount
};
