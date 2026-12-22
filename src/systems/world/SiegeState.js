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

/** 围城时长缺省（worldLogic.siege 可覆盖）：攻城 30 日 / 关隘 14 日（仅作历史字段/展示，不再强制到期撤围）。 */
export const DEFAULT_SIEGE_DAYS = Object.freeze({ city: 30, pass: 14 });

/** 强攻/野外遭遇最多回合数；超过仍未分胜负判平局。 */
export const MAX_STRATEGIC_ROUNDS = 30;

/** 城墙/城门基础耐久与城池守军每日给养（内容可经 config 覆盖）。 */
export const SIEGE_STRUCTURE_DEFAULTS = Object.freeze({
  city: Object.freeze({ wallHp: 120, gateHp: 80, supplyFood: 1200, supplyPay: 800 }),
  pass: Object.freeze({ wallHp: 60, gateHp: 40, supplyFood: 600, supplyPay: 400 })
});

/**
 * 开围城（幂等：已有未结束围城原样返回）。
 * @param {Object} input
 * @param {string} input.unitId - 攻方军团 id
 * @param {string} input.nodeId - 目标节点（城池/关隘）
 * @param {'city'|'pass'} input.kind
 * @param {number} input.day - 开战游戏日
 * @param {string|null} [input.attackerFactionId]
 * @param {string|null} [input.defenderFactionId]
 * @param {Object} [input.config] - { cityDays, passDays, wallHp, gateHp, citySupplyFood, citySupplyPay }
 * @param {number} [input.level=1] - 目标城/关等级（放大工事与守军给养）
 */
export function createSiege({
  unitId = '',
  nodeId = '',
  kind = 'city',
  day = 1,
  attackerFactionId = null,
  defenderFactionId = null,
  config = null,
  level = 1
} = {}) {
  if (!unitId || !nodeId) return null;
  const days = kind === 'pass'
    ? Math.max(1, Math.floor(Number(config?.passDays) || DEFAULT_SIEGE_DAYS.pass))
    : Math.max(1, Math.floor(Number(config?.cityDays) || DEFAULT_SIEGE_DAYS.city));
  const defaults = kind === 'pass' ? SIEGE_STRUCTURE_DEFAULTS.pass : SIEGE_STRUCTURE_DEFAULTS.city;
  const levelScale = Math.max(0, Math.floor(Number(level) || 1) - 1);
  const wallMax = Math.max(1, Math.floor(Number(config?.wallHp)
    || (defaults.wallHp + levelScale * (kind === 'pass' ? 15 : 30))));
  const gateMax = Math.max(1, Math.floor(Number(config?.gateHp)
    || (defaults.gateHp + levelScale * (kind === 'pass' ? 10 : 20))));
  const supplyFood = Math.max(0, Math.floor(Number(config?.citySupplyFood)
    || (defaults.supplyFood + levelScale * 300)));
  const supplyPay = Math.max(0, Math.floor(Number(config?.citySupplyPay)
    || (defaults.supplyPay + levelScale * 200)));
  return {
    schemaVersion: 1,
    nodeId: String(nodeId),
    kind,
    startDay: Math.max(1, Math.floor(Number(day) || 1)),
    durationDays: days,
    attackerFactionId: attackerFactionId != null ? String(attackerFactionId) : null,
    defenderFactionId: defenderFactionId != null ? String(defenderFactionId) : null,
    mode: null,
    formation: null,
    attackerLosses: 0,
    defenderLosses: 0,
    // 模块 17：围城状态机（城墙 / 城门 / 先登 / 城内）与结构化事件
    phase: 'approach',
    rounds: 0,
    walls: { hp: wallMax, maxHp: wallMax, breached: false },
    gates: { hp: gateMax, maxHp: gateMax, captured: false },
    landing: { established: false, troops: 0, progress: 0, zone: null },
    // 被围城池每日消耗（粮/饷）与断粮天数
    defenderSupply: {
      food: supplyFood,
      maxFood: supplyFood,
      pay: supplyPay,
      maxPay: supplyPay,
      depletedDays: 0,
      depleted: false
    },
    // 攻方围城后勤结算快照（由日切写入）
    supply: {
      lastDay: null,
      hasRoute: true,
      foodShort: false,
      payShort: false,
      aborted: false
    },
    // 强攻/野外遭遇封装的回合信息（围城不设上限）
    maxTurns: null,
    events: [],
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
  const roundNo = Math.max(0, Math.floor(Number(day) || 0));
  const text = `第 ${dayNumber} 日：攻方损 ${attackerLoss}，守方损 ${defenderLoss}，守军余 ${remaining}。`;
  siege.report.push({ day: roundNo, attackerLoss, defenderLoss, defenderTotal: remaining, text });

  // ─── 模块 17 围城状态机：城墙 → 先登/城门 → 城内 ───
  const events = [];
  const pushEvent = (type, eventText, metrics = null) => {
    const entry = { day: roundNo, round: dayNumber, type, text: eventText, ...(metrics ? { metrics } : {}) };
    siege.events.push(entry);
    events.push(entry);
    if (siege.report.length < 60) {
      siege.report.push({ day: roundNo, attackerLoss: 0, defenderLoss: 0, defenderTotal: remaining, text: eventText, kind: 'milestone', milestone: type });
    }
    return entry;
  };
  if (!siege.walls) siege.walls = { hp: 0, maxHp: 0, breached: true };
  if (!siege.gates) siege.gates = { hp: 0, maxHp: 0, captured: true };
  if (!siege.landing) siege.landing = { established: false, troops: 0, progress: 0, zone: null };
  if (!Array.isArray(siege.events)) siege.events = [];
  siege.rounds = (Number(siege.rounds) || 0) + 1;

  const forceScale = clamp(attackPressure, 0.25, 4);
  // 先登：在城墙建立攻击区域并持续投入兵力（城/关通用，关隘阈值更低）
  const landingGoal = siege.kind === 'pass' ? 60 : 100;
  if (!siege.landing.established && attackerTotal > 0) {
    const gain = Math.min(60, Math.max(4, Math.round((siege.kind === 'pass' ? 18 : 12) * forceScale)));
    siege.landing.progress = Math.min(landingGoal, Number(siege.landing.progress || 0) + gain);
    if (siege.landing.progress >= landingGoal) {
      siege.landing.established = true;
      siege.landing.zone = siege.kind === 'pass' ? '关墙' : '城墙攻击区域';
      siege.landing.troops = Math.max(1, Math.floor(attackerTotal * 0.2));
      pushEvent('firstLanding', `先登得手：攻方在${siege.landing.zone}建立立足点，投入 ${siege.landing.troops} 人上墙。`, {
        troops: siege.landing.troops, progress: siege.landing.progress
      });
    }
  } else if (siege.landing.established) {
    siege.landing.troops = Math.min(attackerTotal, Number(siege.landing.troops || 0) + Math.max(1, Math.floor(attackerTotal * 0.05)));
  }

  // 城墙耐久：未破墙前削减
  if (!siege.walls.breached && siege.walls.maxHp > 0) {
    const wallDamage = Math.max(1, Math.round((siege.kind === 'pass' ? 10 : 8) * forceScale));
    siege.walls.hp = Math.max(0, Number(siege.walls.hp || 0) - wallDamage);
    if (siege.walls.hp <= 0) {
      siege.walls.breached = true;
      pushEvent('wallBreached', '城墙被轰破：攻方可进入城墙缺口，直逼城门。', { wallHp: 0 });
    }
  }

  // 城门耐久：直接进攻 + 先登带动；城墙破后伤害加成
  if (!siege.gates.captured && siege.gates.maxHp > 0) {
    const gateBase = (siege.kind === 'pass' ? 8 : 6) * forceScale
      + (siege.walls.breached ? 4 : 0)
      + (siege.landing.established ? Math.min(12, Number(siege.landing.troops || 0) * 0.05) : 0);
    const gateDamage = Math.max(1, Math.round(gateBase));
    siege.gates.hp = Math.max(0, Number(siege.gates.hp || 0) - gateDamage);
    if (siege.gates.hp <= 0) {
      siege.gates.captured = true;
      pushEvent('gateCaptured', '攻占城门：城门易手，攻方可直接入城攻击。', { gateHp: 0 });
    }
  }

  // 阶段推进（城内优先）
  siege.phase = siege.gates.captured ? 'city'
    : siege.walls.breached ? 'gate'
      : siege.landing.established ? 'firstLanding'
        : (siege.walls.hp < siege.walls.maxHp ? 'wall' : 'approach');

  if (siege.report.length > 60) siege.report.splice(0, siege.report.length - 60);

  const decided = remaining <= 0;
  return {
    attackerLoss,
    defenderLoss,
    defenderTotal: remaining,
    text,
    events,
    phase: siege.phase,
    walls: { ...siege.walls },
    gates: { ...siege.gates },
    landing: { ...siege.landing },
    decided,
    winner: decided ? 'attacker' : null
  };
}

/** 被围城池每日给养消耗（粮/饷）：耗尽后进入断粮状态（由后续回合降低守军战力）。 */
export function consumeBesiegedCitySupply(siege, { defenderTotal = 0, foodPerTroop = 0.5, payPerTroop = 0.5 } = {}) {
  if (!siege) return { ok: false };
  const supply = siege.defenderSupply || (siege.defenderSupply = {
    food: 0, maxFood: 0, pay: 0, maxPay: 0, depletedDays: 0, depleted: false
  });
  const troops = Math.max(1, Math.floor(Number(defenderTotal) || 1));
  const foodCost = Math.max(1, Math.ceil(troops * Math.max(0, Number(foodPerTroop) || 0)));
  const payCost = Math.max(1, Math.ceil(troops * Math.max(0, Number(payPerTroop) || 0)));
  const foodBefore = Math.max(0, Number(supply.food) || 0);
  const payBefore = Math.max(0, Number(supply.pay) || 0);
  const foodShort = foodBefore < foodCost;
  const payShort = payBefore < payCost;
  supply.food = Math.max(0, foodBefore - foodCost);
  supply.pay = Math.max(0, payBefore - payCost);
  if (foodShort || payShort) {
    supply.depletedDays = Math.max(0, Number(supply.depletedDays) || 0) + 1;
    supply.depleted = true;
  } else if (supply.depleted && supply.food > 0 && supply.pay > 0) {
    supply.depleted = false;
  }
  return {
    ok: true,
    foodCost,
    payCost,
    foodRemaining: supply.food,
    payRemaining: supply.pay,
    foodShort,
    payShort,
    depleted: supply.depleted === true,
    depletedDays: supply.depletedDays
  };
}

/** 记录攻方围城后勤检查结果（粮道/军粮/军饷）；返回是否可继续围城。 */
export function recordSiegeSupplyCheck(siege, {
  day = 1,
  hasRoute = true,
  foodShort = false,
  payShort = false
} = {}) {
  if (!siege) return { ok: false, canContinue: false };
  const supply = siege.supply || (siege.supply = {});
  supply.lastDay = Math.floor(Number(day) || 0);
  supply.hasRoute = hasRoute !== false;
  supply.foodShort = foodShort === true;
  supply.payShort = payShort === true;
  const canContinue = supply.hasRoute && !supply.foodShort && !supply.payShort;
  supply.aborted = !canContinue;
  return { ok: true, canContinue, hasRoute: supply.hasRoute, foodShort: supply.foodShort, payShort: supply.payShort };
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
    indefinite: true,
    mode: siege.mode || 'siege',
    phase: siege.phase || 'approach',
    walls: siege.walls ? { ...siege.walls } : null,
    gates: siege.gates ? { ...siege.gates } : null,
    landing: siege.landing ? { ...siege.landing } : null,
    defenderSupply: siege.defenderSupply ? { ...siege.defenderSupply } : null,
    supply: siege.supply ? { ...siege.supply } : null,
    attackerLosses: siege.attackerLosses,
    defenderLosses: siege.defenderLosses,
    lastReport: last?.text || '围城开始'
  };
}
