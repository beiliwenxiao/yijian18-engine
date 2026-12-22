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
 * - 按「部 1000 → 曲 500 → 百人大队 100 → 方阵块 5×5/4×4/3×3+1/3×3」解析有效满编池：
 *   满编取最高队形；不满编自动降级到下一级满编节点；最低落到所在方阵块（残块按现存人数）。
 * - 池成员扁平列表（缓存，成员数变化即失效）+ 同兵种分池（近战/远程/骑兵分别结算）。
 * - 共享 HP 池计算与阈值减员推导纯函数（阶段 2 伤害分流直接复用）。
 * - 陷阵/阵破状态（模块 16 阶段 2 扩展）：破阵值累计在池节点上（满值进入阵破，
 *   到期自动恢复）；阵破节点在池解析时强制拆池降级（高层回退方阵块、方阵块散为单兵），
 *   不再跨块共享 HP 平摊。
 */
import {
  NPC_SQUAD_SIZE,
  NPC_BIG_SQUAD_SIZE,
  NPC_QU_SIZE,
  NPC_BU_SIZE
} from './NpcSquadSystem.js';

/** 各层级池容量（人数上限）。 */
export const FORMATION_POOL_TIERS = Object.freeze({
  bu: NPC_BU_SIZE,        // 1000
  qu: NPC_QU_SIZE,        // 500
  big: NPC_BIG_SQUAD_SIZE, // 100
  block5x5: 25,
  block4x4: 16,
  block3x3Leader: 10,     // 3×3 九宫 + 1 领队（什）
  block3x3: 9
});

/** 陷阵破阵：破阵值满值、阵破持续时间、单次冲阵基础破阵值。 */
export const FORMATION_BREAK_MAX = 100;
export const FORMATION_BREAK_DURATION_MS = 8000;
export const FORMATION_BREAK_BASE_GAIN = 30;

/** 方阵块规格（按存活人数自适应；与 NpcSquadSystem 预计算布局口径一致）。 */
export function resolveBlockFormationSpec(count) {
  const aliveCount = Math.max(0, Math.floor(Number(count) || 0));
  if (aliveCount === FORMATION_POOL_TIERS.block3x3Leader) {
    return { tier: '3x3+1', capacity: FORMATION_POOL_TIERS.block3x3Leader, cols: 3, rows: 3 };
  }
  if (aliveCount <= FORMATION_POOL_TIERS.block3x3) {
    return { tier: '3x3', capacity: FORMATION_POOL_TIERS.block3x3, cols: 3, rows: 3 };
  }
  if (aliveCount <= FORMATION_POOL_TIERS.block4x4) {
    return { tier: '4x4', capacity: FORMATION_POOL_TIERS.block4x4, cols: 4, rows: 4 };
  }
  return { tier: '5x5', capacity: FORMATION_POOL_TIERS.block5x5, cols: 5, rows: 5 };
}

function isFullNode(node, capacity) {
  return Boolean(node) && Number(node.memberCount) === capacity;
}

/**
 * 节点是否处于阵破状态（到期自动恢复，惰性清理不逐帧扫）。
 * @param {Object|null} node 池节点（部/曲/百人/方阵块）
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
 * 累积破阵值：满值进入阵破状态（清空破阵值并写到期时间）。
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
  return { broken: true, value: 0, brokeNow: true };
}

/** 破阵进度（0~1；已阵破返回 1）。HUD 读取用。 */
export function getFormationBreakRatio(node, now = Date.now()) {
  if (!node) return 0;
  if (isFormationBroken(node, now)) return 1;
  const value = Math.max(0, Number(node._formationBreakValue) || 0);
  return Math.min(1, value / FORMATION_BREAK_MAX);
}

/**
 * 解析实体所属的有效满编池（贪心满编优先）：
 * 部满编→部池；否则所在曲满编→曲池；否则所在百人队满编→百人池；否则落回所在方阵块池。
 * 阵破降级：所在高层节点（部/曲/百人）处于阵破 → 强制回退到方阵块池（不跨块共享平摊）；
 * 若方阵块本身也阵破 → 返回 null（散为单兵，由单体伤害结算）。
 * @param {Object} entity
 * @param {number} [now=Date.now()]
 * @returns {{node:Object, kind:string, tier:string, capacity:number, aliveCount:number}|null}
 */
export function resolveFormationPool(entity, now = Date.now()) {
  const squad = entity?.npcSquad;
  if (!squad) return null;
  const big = squad.big;
  const qu = big?.qu;
  const bu = qu?.bu;
  const ancestorBroken = isFormationBroken(bu, now)
    || isFormationBroken(qu, now)
    || isFormationBroken(big, now);
  if (!ancestorBroken) {
    if (isFullNode(bu, FORMATION_POOL_TIERS.bu)) {
      return { node: bu, kind: 'bu', tier: 'bu', capacity: FORMATION_POOL_TIERS.bu, aliveCount: FORMATION_POOL_TIERS.bu };
    }
    if (isFullNode(qu, FORMATION_POOL_TIERS.qu)) {
      return { node: qu, kind: 'qu', tier: 'qu', capacity: FORMATION_POOL_TIERS.qu, aliveCount: FORMATION_POOL_TIERS.qu };
    }
    if (isFullNode(big, FORMATION_POOL_TIERS.big)) {
      return { node: big, kind: 'big', tier: 'big', capacity: FORMATION_POOL_TIERS.big, aliveCount: FORMATION_POOL_TIERS.big };
    }
  }
  if (isFormationBroken(squad, now)) return null;
  const aliveCount = Math.max(0, Math.floor(Number(squad.aliveCount) || 0));
  const spec = resolveBlockFormationSpec(aliveCount);
  return {
    node: squad,
    kind: 'squad',
    tier: spec.tier,
    capacity: spec.capacity,
    aliveCount
  };
}

/**
 * 池成员扁平列表（只读）。
 * 高阶层级（部/曲/百人）按成员数缓存，成员数变化自动失效；方阵块直接返回 squad.alive。
 * @param {{node:Object, kind:string, aliveCount:number, capacity:number}|null} pool
 * @returns {Array<Object>}
 */
export function getFormationPoolMembers(pool) {
  if (!pool?.node) return [];
  const { node, kind, aliveCount } = pool;
  if (kind === 'squad') return node.alive || [];
  const cacheKey = `${kind}:${aliveCount}:${Number(node.memberCount) || 0}`;
  if (node._formationPoolMembers && node._formationPoolCacheKey === cacheKey) {
    return node._formationPoolMembers;
  }
  const members = [];
  if (kind === 'big') {
    const aliveSquads = node.alive || [];
    for (let i = 0; i < aliveSquads.length; i += 1) {
      const squadAlive = aliveSquads[i].alive;
      for (let j = 0; j < squadAlive.length; j += 1) members.push(squadAlive[j]);
    }
  } else if (kind === 'qu') {
    const bigs = node.bigs || [];
    for (let i = 0; i < bigs.length; i += 1) {
      const aliveSquads = bigs[i].alive || [];
      for (let j = 0; j < aliveSquads.length; j += 1) {
        const squadAlive = aliveSquads[j].alive;
        for (let k = 0; k < squadAlive.length; k += 1) members.push(squadAlive[k]);
      }
    }
  } else if (kind === 'bu') {
    const qus = node.qus || [];
    for (let i = 0; i < qus.length; i += 1) {
      const bigs = qus[i].bigs || [];
      for (let j = 0; j < bigs.length; j += 1) {
        const aliveSquads = bigs[j].alive || [];
        for (let k = 0; k < aliveSquads.length; k += 1) {
          const squadAlive = aliveSquads[k].alive;
          for (let m = 0; m < squadAlive.length; m += 1) members.push(squadAlive[m]);
        }
      }
    }
  }
  node._formationPoolMembers = members;
  node._formationPoolCacheKey = cacheKey;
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
