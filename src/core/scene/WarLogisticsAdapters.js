/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://github.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * WarLogisticsAdapters - 军需体系（M6/M7/M9）的纯适配器工厂。
 *
 * 设计依据：.trae/documents/军需接线与UI批次-实施计划.md 批次 1。
 * 目标：把 ArmyOrderSystem / 黑板 / FoodLedgerSystem 之间的形状转换收敛成纯函数，
 * 场景装配器只做接线，适配逻辑可单测。
 */

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function toNumber(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
}

/** ArmyOrderSystem 单位 → FoodLedgerSystem 军团账本形状。 */
export function toLogisticsArmy(unit) {
  if (!unit || unit.id == null) return null;
  return {
    id: String(unit.id),
    roster: clone(unit.roster) || {},
    morale: toNumber(unit.morale, undefined),
    manpower: toNumber(unit.manpower, undefined),
    initialManpower: toNumber(unit.initialManpower, undefined),
    factionId: unit.factionId ?? unit.faction ?? null,
    control: unit.control ?? (unit.ai === true ? 'ai' : null),
    ai: unit.ai === true,
    supply: clone(unit.supply) || {},
    streak: clone(unit.streak) || undefined,
    fledRecord: clone(unit.fledRecord) || undefined
  };
}

/**
 * 军团账本适配器：从 ArmyOrderSystem 读初始编制，结算后把 supply/morale/manpower 回写。
 *
 * @param {Object} options
 * @param {Function} [options.listUnits] - () => 单位数组
 * @param {Function} [options.getUnit] - (id) => 单位
 * @param {Function} [options.writeUnit] - (id, patch) => void
 */
export function createArmyLogisticsAdapter({ listUnits = null, getUnit = null, writeUnit = null } = {}) {
  const readUnits = () => (typeof listUnits === 'function' ? listUnits() || [] : []);
  const findUnit = id => {
    if (typeof getUnit === 'function') return getUnit(id) || null;
    const key = String(id);
    return readUnits().find(unit => unit && String(unit.id) === key) || null;
  };

  return {
    /** 只取行军/军团单位（kind === 'army'）。 */
    listArmies() {
      return readUnits()
        .filter(unit => unit && unit.kind === 'army')
        .map(toLogisticsArmy)
        .filter(Boolean);
    },
    readArmy(armyId) {
      const unit = findUnit(armyId);
      return unit ? toLogisticsArmy(unit) : null;
    },
    /** 把账本状态回写到行军单位（只同步展示/结算字段，不复制库存）。 */
    writeArmy(armyId, army) {
      const unit = findUnit(armyId);
      if (!unit || !army) return false;
      const patch = {
        supply: clone(army.supply) || {},
        morale: clamp(toNumber(army.morale, unit.morale ?? 0), 0, 100),
        manpower: Math.max(
          0,
          Math.floor(toNumber(army.manpower, unit.manpower ?? 0))
        )
      };
      const initial = toNumber(army.initialManpower, unit.initialManpower);
      if (initial !== undefined) patch.initialManpower = Math.max(patch.manpower, Math.floor(initial));
      if (army.streak !== undefined) patch.streak = clone(army.streak);
      if (army.fledRecord !== undefined) patch.fledRecord = clone(army.fledRecord);
      if (typeof writeUnit === 'function') writeUnit(armyId, patch);
      else Object.assign(unit, patch);
      return true;
    }
  };
}

/**
 * 自动输送适配器（M9 遗留的 AI aiSupplyEfficiency 落点；粮道二期 A 扩展；20 文档 §4.1 取消虚空粮）。
 *
 * 规则：玩家军团 1:1 送达；AI 军团按 `aiSupplyEfficiency` 乘算后向下取整。
 * 判定顺序：显式 `isAiArmy(army)` → `army.control === 'ai'` → `army.ai === true`。
 * 计算链：need → AI 效率 → 自有仓/车包划扣（自建仓免粮道）→ 无仓时按粮道系数缩放后从真实源仓划扣。
 *   - `supplyFromCamp(armyId, want)` → 实际划扣送达量；返回 null 表示无自建仓/车包可缴。
 *   - `supplyFromReachableSource(armyId, laneScaledWant)` → 从粮道可达的真实粮仓/城库实扣后返回送达量；
 *     **未注入时无仓军团返回 0，不再凭空 return quota**。
 *
 * @param {Object} options
 * @param {Function} [options.resolveArmy] - (armyId) => army
 * @param {Function} [options.isAiArmy] - (army) => boolean
 * @param {number} [options.aiSupplyEfficiency] - 0..1
 * @param {Function} [options.resolveLane] - (armyId) => 'open'|'threatened'|'cut'|null
 * @param {Object} [options.laneRatio] - { open, threatened, cut }
 * @param {Function} [options.supplyFromCamp] - (armyId, want) => delivered|null
 * @param {Function} [options.supplyFromReachableSource] - (armyId, want) => delivered
 */
export function createAutoResupplyAdapter({
  resolveArmy = null,
  isAiArmy = null,
  aiSupplyEfficiency = 1,
  resolveLane = null,
  laneRatio = null,
  supplyFromCamp = null,
  supplyFromReachableSource = null
} = {}) {
  const efficiency = clamp(toNumber(aiSupplyEfficiency, 1), 0, 1);
  const ratios = { open: 1, threatened: 0.5, cut: 0, ...(laneRatio && typeof laneRatio === 'object' ? laneRatio : {}) };
  return (armyId, need) => {
    const required = Math.max(0, toNumber(need, 0));
    if (required <= 0) return 0;
    const army = typeof resolveArmy === 'function' ? resolveArmy(armyId) : null;
    if (!army) return 0;
    const ai = typeof isAiArmy === 'function'
      ? isAiArmy(army) === true
      : army.control === 'ai' || army.ai === true;
    const quota = Math.floor(ai ? required * efficiency : required);
    // 自建仓/车队优先（自建仓免粮道拍板保留）：名下有军营或车包可缴时按实有库存划扣，不受世界粮道影响。
    if (typeof supplyFromCamp === 'function') {
      const delivered = supplyFromCamp(armyId, quota);
      if (delivered != null) return Math.max(0, Math.floor(toNumber(delivered, 0)));
    }
    // 无仓军团：先按粮道三态系数缩放（cut=0 时直接断供，不扣任何源仓），再从真实源仓实扣。
    const lane = typeof resolveLane === 'function' ? resolveLane(armyId) : null;
    const laneScaled = lane != null ? Math.floor(quota * clamp(toNumber(ratios[lane], 1), 0, 1)) : quota;
    if (laneScaled <= 0) return 0;
    if (typeof supplyFromReachableSource === 'function') {
      const fromSource = supplyFromReachableSource(armyId, laneScaled);
      return Math.max(0, Math.floor(toNumber(fromSource, 0)));
    }
    return 0;
  };
}

const FRIENDLY_SUPPLY_NODE_KINDS = new Set(['city', 'camp', 'granary', 'pass', 'fortress']);
const STARVED_ALWAYS_ALLOWED_ORDERS = new Set(['retreat', 'defend', 'ambush', 'camp']);

/**
 * 断粮战略指令闸门（20 文档 §3.1）：
 * - 未断粮 / 账本未跟踪该军团 → 放行；
 * - 断粮时放行撤退与原地驻守类（retreat/defend/ambush/camp）；
 * - `move` / `transport` 仅当目标为己方补给点（己方城/营/粮仓/关隘/要塞、名下仓或绑定据点）放行；
 * - 其余（attack/siege/assault/raid 及非回援行军）拒绝，code = 'armyStarved'。
 */
export function evaluateStarvedOrderGate({ ledger = null, unit = null, type = '', target = null, isRetreat = false, routeLayer = null } = {}) {
  if (!ledger || typeof ledger.canIssueStrategicOrder !== 'function' || !unit?.id) return { ok: true };
  const check = ledger.canIssueStrategicOrder(unit.id);
  if (!check || check.starved !== true) return { ok: true };

  const orderType = String(type || '');
  if (isRetreat || STARVED_ALWAYS_ALLOWED_ORDERS.has(orderType)) return { ok: true };

  if (orderType === 'move' || orderType === 'transport') {
    const ledgerArmy = typeof ledger.getArmy === 'function' ? ledger.getArmy(unit.id) : null;
    let nodeId = null;
    const rawTargetId = typeof target === 'string' || typeof target === 'number'
      ? target
      : (target && typeof target === 'object' ? (target.nodeId ?? target.id ?? target.targetId ?? null) : null);
    if (rawTargetId != null) {
      const key = String(rawTargetId);
      if (routeLayer?.getNode?.(key) || ledger.camps?.has?.(key)) nodeId = key;
    }
    if (!nodeId && typeof routeLayer?.resolveTarget === 'function') {
      try { nodeId = routeLayer.resolveTarget(target, { maxSnapDistance: 320 }) || null; } catch { nodeId = null; }
    }

    if (nodeId) {
      const node = routeLayer?.getNode?.(nodeId) || null;
      const ledgerCamp = ledger.camps?.get?.(String(nodeId)) || null;
      const kind = node?.kind || (ledgerCamp ? 'camp' : null);
      if (FRIENDLY_SUPPLY_NODE_KINDS.has(String(kind || '')) || ledgerCamp) {
        const unitFaction = unit.factionId ?? unit.faction ?? ledgerArmy?.factionId ?? null;
        const owner = routeLayer?.getOwner?.(nodeId) ?? node?.ownerFactionId ?? ledgerCamp?.ownerFactionId ?? null;
        const ownedByOwner = owner != null && unitFaction != null && String(owner) === String(unitFaction);
        const ownedByCamp = Boolean(ledgerCamp) && (
          (ledgerCamp.ownerArmyId != null && String(ledgerCamp.ownerArmyId) === String(unit.id))
          || (ledgerCamp.ownerFactionId != null && unitFaction != null && String(ledgerCamp.ownerFactionId) === String(unitFaction))
        );
        const boundId = ledgerArmy?.boundSettlement?.id ?? unit.boundSettlement?.id ?? null;
        const isBound = boundId != null && String(boundId) === String(nodeId);
        if (ownedByOwner || ownedByCamp || isBound) return { ok: true };
      }
    }
  }

  return {
    ok: false,
    code: 'armyStarved',
    starved: true,
    state: check.state || null,
    order: orderType,
    unitId: unit.id,
    message: '断粮中：无法出兵远征；请撤回己方城池/粮仓、撤退，或就地抢粮补给。'
  };
}

/**
 * 就地抢掠来源适配器（20 文档 §3.2）：只做候选筛选与距离排序，来源库存扣减与民心代价由注入的
 * 原子执行器（`takeCampFood` / `takeCityFood`）完成并返回实扣量。返回非本阵营最近有粮目标。
 */
export function createForageSourceAdapter({
  resolveArmyPosition = null,
  listCamps = null,
  listCities = null,
  resolveOwner = null,
  resolveNodePosition = null,
  takeCampFood = null,
  takeCityFood = null,
  radius = 2400
} = {}) {
  const maxRadius = Math.max(0, toNumber(radius, 2400));
  return ({ armyId = null, factionId = null, want = 0, moraleCost = 0 } = {}) => {
    const amountWanted = Math.max(0, Math.floor(toNumber(want, 0)));
    if (!armyId || amountWanted <= 0) return { ok: false, code: 'invalidForageRequest', gained: 0 };
    const origin = typeof resolveArmyPosition === 'function' ? resolveArmyPosition(armyId) : null;
    const ox = Number(origin?.x);
    const oy = Number(origin?.y);
    if (!Number.isFinite(ox) || !Number.isFinite(oy)) return { ok: false, code: 'foragePositionUnknown', gained: 0 };

    const cities = typeof listCities === 'function' ? (listCities() || []) : [];
    const cityById = new Map(cities.filter(c => c && c.id != null).map(c => [String(c.id), c]));
    const candidates = [];
    const pushCandidate = (kind, id, position, available, extra) => {
      const px = Number(position?.x);
      const py = Number(position?.y);
      if (!id || available <= 0 || !Number.isFinite(px) || !Number.isFinite(py)) return;
      const distance = Math.hypot(px - ox, py - oy);
      if (distance > maxRadius) return;
      candidates.push({ kind, id: String(id), position, available, distance, ...extra });
    };

    const camps = typeof listCamps === 'function' ? (listCamps() || []) : [];
    for (const camp of camps) {
      if (!camp?.campId) continue;
      if (camp.ownerArmyId != null && String(camp.ownerArmyId) === String(armyId)) continue;
      if (factionId != null && camp.ownerFactionId != null && String(camp.ownerFactionId) === String(factionId)) continue;
      const available = Math.max(0, Math.floor(toNumber(camp.stock?.food, 0)));
      const pos = camp.position || (typeof resolveNodePosition === 'function' ? resolveNodePosition(camp.campId) : null);
      pushCandidate('camp', camp.campId, pos, available, { settlementId: camp.settlementId || null });
    }

    for (const city of cities) {
      if (!city?.id || city.destroyed === true) continue;
      const owner = (typeof resolveOwner === 'function' ? resolveOwner(city.id) : null) ?? city.factionId ?? city.ownerFactionId ?? null;
      if (factionId != null && owner != null && String(owner) === String(factionId)) continue;
      const available = Math.max(0, Math.floor(toNumber(city.resources?.food, 0)));
      const pos = (typeof resolveNodePosition === 'function' ? resolveNodePosition(city.id) : null) || city.position || null;
      pushCandidate('city', city.id, pos, available, { cityId: String(city.id) });
    }

    candidates.sort((a, b) => (a.distance - b.distance) || (b.available - a.available) || a.id.localeCompare(b.id));
    for (const candidate of candidates) {
      const taken = Math.min(amountWanted, candidate.available);
      if (taken <= 0) continue;
      if (candidate.kind === 'camp') {
        if (typeof takeCampFood !== 'function') continue;
        const settlementId = candidate.settlementId != null ? String(candidate.settlementId) : null;
        const moraleCityId = settlementId && cityById.has(settlementId) ? settlementId : null;
        const got = Math.max(0, Math.floor(toNumber(takeCampFood(candidate.id, taken, { moraleCityId, moraleCost }), 0)));
        if (got > 0) {
          return { ok: true, gained: Math.min(taken, got), sourceKind: 'camp', sourceId: candidate.id, cityId: moraleCityId };
        }
        continue;
      }
      if (typeof takeCityFood !== 'function') continue;
      const got = Math.max(0, Math.floor(toNumber(takeCityFood(candidate.id, taken, moraleCost), 0)));
      if (got > 0) {
        return { ok: true, gained: Math.min(taken, got), sourceKind: 'city', sourceId: candidate.id, cityId: candidate.cityId };
      }
    }
    return { ok: false, code: 'noForageSource', gained: 0 };
  };
}

/**
 * 城池/战果适配器合集：把「配置里可选的读写函数」与「装配器默认实现」合并。
 * 任何一项缺省都返回安全空实现，避免调用方判空。
 */
export function createCityWarAdapters({
  readCities = null,
  commitCities = null,
  readArmy = null,
  writeArmy = null,
  readWarState = null,
  writeWarState = null
} = {}) {
  return {
    readCities: () => clone(typeof readCities === 'function' ? readCities() : []) || [],
    commitCities: cities => (typeof commitCities === 'function' ? commitCities(clone(cities)) : false),
    readArmy: armyId => (typeof readArmy === 'function' ? readArmy(armyId) : null),
    writeArmy: (armyId, army) => (typeof writeArmy === 'function' ? writeArmy(armyId, clone(army)) : false),
    readLedger: battleId => {
      if (typeof readWarState !== 'function') return null;
      const warState = readWarState() || {};
      const ledgers = warState.battleLedgers || {};
      return clone(ledgers[battleId]) || null;
    },
    writeLedger: (battleId, ledger) => {
      if (typeof readWarState !== 'function' || typeof writeWarState !== 'function') return false;
      const warState = clone(readWarState()) || {};
      warState.battleLedgers = { ...(warState.battleLedgers || {}), [battleId]: clone(ledger) };
      writeWarState(warState);
      return true;
    }
  };
}
