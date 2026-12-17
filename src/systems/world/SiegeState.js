/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @date      2026-12-03
 ************************************************************/

/**
 * SiegeState - 大地图围城/对峙阶段（纯函数模块，2026-12-03 用户裁定）
 *
 * 大地图战斗不进实时场景：攻城/关隘遭遇先进入围城阶段（按游戏日推进），
 * 每天一回合「兵力 × 战力」对撞并产出文字战报；玩家可亲自介入切真实战斗，
 * 无介入则到期（或一方兵力耗尽）按损耗结算。
 *
 * 状态形状（挂 armyStates[unit].siege，ArmyOrderSystem.serialize 自动入档）：
 * { nodeId, kind:'city'|'pass', startDay, durationDays, attackerFactionId, defenderFactionId,
 *   attackerLosses, defenderLosses, report:[{day, attackerLoss, defenderLoss, defenderTotal, text}] }
 *
 * 与 EncounterResolver 的分工：本模块只持有状态与回合算术，不读 worldLogic、
 * 不写 armyStates——战力因子由 EncounterResolver 逐日注入（attackerForce/defenderForce）。
 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** 围城时长缺省（worldLogic.siege 可覆盖）：攻城 30 日 / 关隘 14 日。 */
export const DEFAULT_SIEGE_DAYS = Object.freeze({ city: 30, pass: 14 });

/**
 * 开围城（幂等：已有未结束围城原样返回）。
 * @param {Object} input
 * @param {string} input.unitId - 攻方军团 id
 * @param {string} input.nodeId - 目标节点（城池/关隘）
 * @param {'city'|'pass'} input.kind
 * @param {number} input.day - 开战游戏日
 * @param {string|null} [input.attackerFactionId]
 * @param {string|null} [input.defenderFactionId]
 * @param {Object} [input.config] - { cityDays, passDays }
 */
export function createSiege({
  unitId = '',
  nodeId = '',
  kind = 'city',
  day = 1,
  attackerFactionId = null,
  defenderFactionId = null,
  config = null
} = {}) {
  if (!unitId || !nodeId) return null;
  const days = kind === 'pass'
    ? Math.max(1, Math.floor(Number(config?.passDays) || DEFAULT_SIEGE_DAYS.pass))
    : Math.max(1, Math.floor(Number(config?.cityDays) || DEFAULT_SIEGE_DAYS.city));
  return {
    nodeId: String(nodeId),
    kind,
    startDay: Math.max(1, Math.floor(Number(day) || 1)),
    durationDays: days,
    attackerFactionId: attackerFactionId != null ? String(attackerFactionId) : null,
    defenderFactionId: defenderFactionId != null ? String(defenderFactionId) : null,
    attackerLosses: 0,
    defenderLosses: 0,
    // 每日武将判定幂等账：key=heroId，value={day,outcome,battleId,resultId}；
    // 已被俘/战死/逃脱的将领取代后不再重复 roll，城破收尾沿用同一结果。
    heroOutcomes: {},
    report: []
  };
}

/** 围城是否已结束（攻方主动撤退/介入解决时由调用方移除状态）。 */
export function siegeElapsed(siege, day) {
  if (!siege) return false;
  return Math.max(0, Math.floor(Number(day) || 0)) - siege.startDay >= siege.durationDays;
}

/**
 * 一回合对撞（每天日切调用一次）：按双方当日战力比例互损。
 * 战力由调用方注入（EncounterResolver._battle 的 attackerForce/defenderForce 因子链），
 * 本模块只做算术与战报——保证公式单源。
 *
 * @param {Object} siege - createSiege 产物（就地累积 losses/report）
 * @param {Object} input
 * @param {number} input.day - 当前游戏日
 * @param {number} input.attackerForce - 攻方当日战力（兵力 × 各因子）
 * @param {number} input.defenderForce - 守方当日战力
 * @param {number} input.attackerTotal - 攻方当前兵力
 * @param {number} input.defenderTotal - 守方当前兵力（含城防守军）
 * @param {Function|null} [input.rng] - () => [0,1)（0.85~1.15 抖动）
 * @returns {{attackerLoss:number, defenderLoss:number, defenderTotal:number, text:string, decided:boolean, winner:'attacker'|'defender'|null}}
 */
export function siegeRound(siege, {
  day = 1,
  attackerForce = 0,
  defenderForce = 0,
  attackerTotal = 0,
  defenderTotal = 0,
  rng = Math.random
} = {}) {
  if (!siege) return { attackerLoss: 0, defenderLoss: 0, defenderTotal: 0, text: '', decided: false, winner: null };
  const roll = 0.85 + 0.3 * clamp(Number(rng?.()) || 0, 0, 1);
  const ratio = defenderForce > 0
    ? (attackerForce / defenderForce) * roll
    : Number.POSITIVE_INFINITY;
  // 优势方每日损 3%~6%，劣势方按战力比放大（上限 25%/日）；
  // 守军按「攻方对守方战力比」损兵，攻方按反向比。
  const attackPressure = clamp(ratio, 0.25, 4);
  const defenderLoss = defenderTotal > 0
    ? Math.max(1, Math.min(defenderTotal, Math.round(defenderTotal * clamp(0.05 * attackPressure, 0.01, 0.25))))
    : 0;
  const inverse = Number.isFinite(ratio) ? clamp(1 / Math.max(ratio, 0.04), 0.25, 4) : 0.25;
  const attackerLoss = attackerTotal > 0
    ? Math.max(1, Math.min(attackerTotal, Math.round(attackerTotal * clamp(0.05 * inverse, 0.01, 0.25))))
    : 0;
  siege.attackerLosses += attackerLoss;
  siege.defenderLosses += defenderLoss;
  const remaining = Math.max(0, defenderTotal - defenderLoss);
  const dayNumber = Math.max(0, Math.floor(Number(day) || 0)) - siege.startDay + 1;
  const text = `第 ${dayNumber} 日：攻方损 ${attackerLoss}，守方损 ${defenderLoss}，守军余 ${remaining}。`;
  siege.report.push({ day: Math.floor(Number(day) || 0), attackerLoss, defenderLoss, defenderTotal: remaining, text });
  if (siege.report.length > 60) siege.report.splice(0, siege.report.length - 60);

  const decided = remaining <= 0;
  return {
    attackerLoss,
    defenderLoss,
    defenderTotal: remaining,
    text,
    decided,
    winner: decided ? 'attacker' : null
  };
}

/** 围城摘要（大地图浮层/战报展示）。 */
export function describeSiege(siege, day = 1) {
  if (!siege) return null;
  const elapsed = clamp(Math.floor(Number(day) || 0) - siege.startDay, 0, siege.durationDays);
  const last = siege.report[siege.report.length - 1] || null;
  return {
    nodeId: siege.nodeId,
    kind: siege.kind,
    daysElapsed: elapsed,
    durationDays: siege.durationDays,
    daysRemaining: Math.max(0, siege.durationDays - elapsed),
    attackerLosses: siege.attackerLosses,
    defenderLosses: siege.defenderLosses,
    lastReport: last?.text || '围城开始'
  };
}
