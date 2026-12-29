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
 * FoodLedgerSystem - 粮草与后勤经济（模块 9 · M9）
 *
 * 设计依据：.trae/specs/military-supply-strategy/09-food-logistics-economy.md §3 / §5，
 * 及 20-supply-deflation-remediation.md §3~§4（断粮锁、真实来源抢掠、净粮流账、日耗分级损耗）。
 *
 * 覆盖：
 *   - 9A 日耗与断粮：`personDayFactor`（0.8 / 0.8 / 2.4）、四档状态机
 *     normal / tight / empty / collapse、士气衰减、逃散、`starved` 禁出兵、
 *     散兵池 `scatteredPool` + `army.regroup`（P15，30 日窗口）。
 *   - 9B 运输与军营（最小集）：`deposit` / `withdraw`（幂等 operationId），军营容量梯度。
 *   - 9C 抢夺与烧毁：`army.raze`（`razeRatio` + 火种要求 + 20% 可抢回）、
 *     `army.forage`（P14 + 20 文档 §3.2：断粮每日限 1 次从非本阵营真实仓/城转移日耗 ×0.6，扣民心/声望，25% 引追兵）。
 *
 * 设计选择：
 * 1. **单一事实源**：军营库存 = `army.supply.food`（扩展现有 ArmyState.supply），不新增第二套库存。
 * 2. **幂等**：`supply.settledDay` 防重复日结；`operationId` 防重复存取/烧掠。
 * 3. **纯领域**：士气/民心/声望的**写入**由调用方按返回值落地（本服务只算并返回），
 *    避免与模块 6/7 双写；事件仍从本服务发出供触发器消费。
 * 4. **读档兼容**：`maxCatchUpDays` 限制一次补算天数；缺字段一律按默认值。
 */

export const SUPPLY_STATES = Object.freeze({
  NORMAL: 'normal',
  TIGHT: 'tight',
  EMPTY: 'empty',
  COLLAPSE: 'collapse'
});

export const DEFAULT_LOGISTICS_CONFIG = Object.freeze({
  /** 计量口径（2026-12-30 定稿）：1 粮 = 1 斗（1 斗 = 10 人日步兵口粮），步兵/弓兵 0.1 斗/人·日、骑兵 0.2 斗/人·日 */
  personDayFactor: Object.freeze({ melee: 0.1, archer: 0.1, cavalry: 0.2 }),
  /** 军团随身粮袋默认容量上限（独立于军营总容量；100 斗 ≈ 100 步兵 10 日口粮） */
  armySupplyCap: 100,
  armyBaseUpkeep: 0,
  storageSpoilPerDay: 0.003,
  moraleDrain: Object.freeze({ tight: 3, empty: 8, collapse: 15 }),
  /** 溃散阈值：armyStates 士气跌破即强制撤退（粮道一期，SceneArmyOrderFlow 消费） */
  mutinyMorale: 15,
  desertion: Object.freeze({ startDay: 3, baseRate: 0.02, rateStep: 0.015, maxRate: 0.08, floorRatio: 0.30 }),
  moraleRecoverPerDay: 5,
  moraleBase: 80,
  regroupWindowDays: 30,
  maxCatchUpDays: 7,
  campStorage: Object.freeze({ base: 500, perLevel: 250, max: 2000 }),
  // 人口兵源类特殊资源不占粮仓容积（虔诚村民兵源池，存放在营地仓 stock 随账本持久化）
  uncappedStockResources: ['devout_villager'],
  raze: Object.freeze({ base: 0.6, night: 0.9, defended: 0.3, defenderWins: 0, recoverRatio: 0.2, requiresFireSource: true }),
  forage: Object.freeze({ yieldRatio: 0.6, moraleCost: 6, renownCost: 3, alertChance: 0.25, radius: 2400 }),
  /** D4-A 紧急军粮调拨：当当前粮已高于日耗需求（如低士气触发但口粮充足）时兜底补入量 */
  emergencyRelief: Object.freeze({ fallbackFood: 10 }),
  field: Object.freeze({ razeDays: 10 }),
  /** 全局产出比（通缩阀门②）：乘在世界产粮源（屯田/城池产粮）上，单参数调通缩速率（抢掠已改真实来源转移不乘） */
  supplyYieldScale: 1,
  /** 军营梯度损耗（20 文档 §4.3）：按可支撑日耗天数分级——≤thresholdDays 只吃平率，中段/高段超额部分追加损耗率 */
  campSpoil: Object.freeze({ baseRate: 0.003, thresholdDays: 10, highDays: 25, extraRate: 0.004, topExtraRate: 0.012, minDailyNeed: 5 }),
  /** 营地日常维护（只扣驻军粮草，不扣工钱/设施维护费；斗口径）：按等级与驻军容量（每 100 人）计 */
  campUpkeep: Object.freeze({ foodPerLevel: 1, foodPerGarrison100: 1 }),
  unitTypeCategory: Object.freeze({})
});

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** 据点四类（2026-12-08）：城池 / 关隘 / 要塞 / 营地。 */
export const SETTLEMENT_KINDS = Object.freeze(['city', 'pass', 'fortress', 'camp']);

function num(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
}

function mergeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    ...DEFAULT_LOGISTICS_CONFIG,
    ...source,
    personDayFactor: { ...DEFAULT_LOGISTICS_CONFIG.personDayFactor, ...(source.personDayFactor || {}) },
    moraleDrain: { ...DEFAULT_LOGISTICS_CONFIG.moraleDrain, ...(source.moraleDrain || {}) },
    desertion: { ...DEFAULT_LOGISTICS_CONFIG.desertion, ...(source.desertion || {}) },
    campStorage: { ...DEFAULT_LOGISTICS_CONFIG.campStorage, ...(source.campStorage || {}) },
    raze: { ...DEFAULT_LOGISTICS_CONFIG.raze, ...(source.raze || {}) },
    forage: { ...DEFAULT_LOGISTICS_CONFIG.forage, ...(source.forage || {}) },
    emergencyRelief: { ...DEFAULT_LOGISTICS_CONFIG.emergencyRelief, ...(source.emergencyRelief || {}) },
    field: { ...DEFAULT_LOGISTICS_CONFIG.field, ...(source.field || {}) },
    campSpoil: { ...DEFAULT_LOGISTICS_CONFIG.campSpoil, ...(source.campSpoil || {}) },
    campUpkeep: { ...DEFAULT_LOGISTICS_CONFIG.campUpkeep, ...(source.campUpkeep || {}) },
    unitTypeCategory: { ...(source.unitTypeCategory || {}) }
  };
}

/** 兵种 → 日耗类别（配置优先，其次按命名启发：骑 / 弓，其余近战）。 */
export function resolveUnitCategory(unitType, config = DEFAULT_LOGISTICS_CONFIG) {
  const key = unitType == null ? '' : String(unitType);
  const explicit = config?.unitTypeCategory?.[key];
  if (explicit === 'melee' || explicit === 'archer' || explicit === 'cavalry') return explicit;
  if (/cavalry|horse|骑/i.test(key)) return 'cavalry';
  if (/archer|bow|弓/i.test(key)) return 'archer';
  return 'melee';
}

/** 把 roster（对象 map 或数组）统一成 [{unitType, count}]。 */
export function normalizeRoster(roster) {
  if (!roster) return [];
  if (Array.isArray(roster)) {
    return roster
      .filter(entry => entry && entry.unitType != null)
      .map(entry => ({ unitType: String(entry.unitType), count: Math.max(0, Math.floor(num(entry.count, 0))) }));
  }
  if (typeof roster === 'object') {
    // 场景实体名册 { unitIds:[...], dead:[...] }：单位是实体 id，不是兵种 id，
    // 只能按单位类型 soldier 计人数，不能把 id 字符串当数量（否则总兵力变 0）。
    if (Array.isArray(roster.unitIds)) {
      return roster.unitIds.length > 0
        ? [{ unitType: 'soldier', count: roster.unitIds.length }]
        : [];
    }
    return Object.entries(roster)
      .filter(([, count]) => typeof count === 'number' || typeof count === 'string')
      .map(([unitType, count]) => ({
        unitType: String(unitType),
        count: Math.max(0, Math.floor(num(count, 0)))
      }));
  }
  return [];
}

/**
 * 军团日耗 = Σ(人数 × personDayFactor[类别]) + armyBaseUpkeep。
 */
export function computeDailyUpkeep(roster, config = DEFAULT_LOGISTICS_CONFIG) {
  let total = Math.max(0, num(config?.armyBaseUpkeep, 0));
  for (const entry of normalizeRoster(roster)) {
    const category = resolveUnitCategory(entry.unitType, config);
    total += entry.count * num(config?.personDayFactor?.[category], 0.8);
  }
  return Math.round(total * 1000) / 1000;
}

function sumRoster(roster) {
  return normalizeRoster(roster).reduce((sum, entry) => sum + entry.count, 0);
}

/**
 * 粮草账本（每军团一条）。
 */
export class FoodLedgerSystem {
  /**
   * @param {Object} [options]
   * @param {Object} [options.config] - game.project.json.logistics
   * @param {Array} [options.armies] - ArmyState[]
   * @param {Function} [options.now]
   * @param {Function} [options.getDay]
   * @param {Function} [options.rng] - () => [0,1)
   * @param {Function} [options.autoResupply] - (armyId, need) => delivered|Promise
   * @param {Function} [options.resolveFieldOwner] - (fieldId) => factionId|null（粮田归属实时判定，缺省用定义值）
   * @param {Function} [options.resolveYieldScale] - (day) => number|null（产出比实时修正：世界事件/计策影响产出的接入口；缺省用 config.supplyYieldScale）
   * @param {Function} [options.resolveForageSource] - ({armyId,factionId,want,moraleCost,day,operationId}) => {ok,gained,sourceKind,sourceId,cityId}（真实来源扣粮+民心原子落盘；未注入拒绝抢掠）
   * @param {Function} [options.onEvent]
   */
  constructor({ config = null, armies = [], now = null, getDay = null, rng = null, autoResupply = null, resolveFieldOwner = null, resolveYieldScale = null, resolveForageSource = null, getPrisonerFood = null, onEvent = null } = {}) {
    this.config = mergeConfig(config);
    this.now = typeof now === 'function' ? now : (() => Date.now());
    this.getDay = typeof getDay === 'function' ? getDay : (() => 1);
    this.rng = typeof rng === 'function' ? rng : (() => Math.random());
    this.autoResupply = typeof autoResupply === 'function' ? autoResupply : null;
    this.resolveFieldOwner = typeof resolveFieldOwner === 'function' ? resolveFieldOwner : null;
    this.resolveYieldScale = typeof resolveYieldScale === 'function' ? resolveYieldScale : null;
    this.resolveForageSource = typeof resolveForageSource === 'function' ? resolveForageSource : null;
    /** 随军俘虏额外日耗：({armyId, troops}) => number；城市监狱中的俘虏返回 0。 */
    this.getPrisonerFood = typeof getPrisonerFood === 'function' ? getPrisonerFood : null;
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;
    /** @type {Map<string, Object>} armyId → ArmyState（只读写 supply/morale/manpower） */
    this.armies = new Map();
    /** @type {Map<string, Object>} campId → { campId, level, stock:{food,...} } */
    this.camps = new Map();
    /** @type {Map<string, Object>} fieldId → { fieldId, name, ownerFactionId, dailyYield, targetCampId, burntUntilDay } */
    this.fields = new Map();
    /** 世界净粮流监控（通缩阀门①）：净变化 = produced - consumed - spoiled - destroyed；transferred 仅观察划转不进净额 */
    this.supplyBalance = { day: null, produced: 0, consumed: 0, spoiled: 0, destroyed: 0, transferred: 0 };
    /** @type {Array<Object>} 散兵池 */
    this.scatteredPool = [];
    /** @type {Set<string>} 幂等 operationId */
    this.appliedOperations = new Set();
    for (const army of Array.isArray(armies) ? armies : []) this.registerArmy(army);
  }

  // ─── 军团注册 / 查询 ────────────────────────────────────

  registerArmy(army) {
    if (!army || army.id == null) return { ok: false, code: 'armyIdRequired' };
    const id = String(army.id);
    const existing = this.armies.get(id) || {};
    const supply = army.supply && typeof army.supply === 'object' ? army.supply : {};
    let roster = army.roster || existing.roster || {};
    const manpower = Math.max(0, Math.floor(num(army.manpower, existing.manpower ?? sumRoster(roster))));
    // 显式总兵力变更（招降/战略补员）且调用方未给 roster 时，同步无类型兵员规模，
    // 保证日耗 computeDailyUpkeep 与 manpower 使用同一人数口径。
    if (army.roster == null && army.manpower != null) {
      const rosterTotal = sumRoster(roster);
      if (rosterTotal !== manpower) roster = { soldier: manpower };
    }
    const initialManpower = Math.max(
      manpower,
      Math.floor(num(army.initialManpower, existing.initialManpower ?? manpower))
    );
    const merged = {
      ...existing,
      ...clone(army),
      id,
      roster,
      manpower,
      initialManpower,
      morale: clamp(num(army.morale, existing.morale ?? this.config.moraleBase), 0, 100),
      supply: {
        food: Math.max(0, num(supply.food, existing.supply?.food ?? 0)),
        cap: Math.max(0, num(supply.cap, existing.supply?.cap ?? num(this.config.armySupplyCap, 100))),
        state: supply.state || existing.supply?.state || SUPPLY_STATES.NORMAL,
        emptyDays: Math.max(0, Math.floor(num(supply.emptyDays, existing.supply?.emptyDays ?? 0))),
        settledDay: supply.settledDay ?? existing.supply?.settledDay ?? null,
        foragedDay: supply.foragedDay != null ? Math.floor(num(supply.foragedDay, 0)) : (existing.supply?.foragedDay ?? null),
        autoResupply: supply.autoResupply !== false && (supply.autoResupply === true || existing.supply?.autoResupply === true),
        noDesertion: supply.noDesertion === true || existing.supply?.noDesertion === true,
        starved: supply.starved === true || existing.supply?.starved === true
      }
    };
    this.armies.set(id, merged);
    return { ok: true, army: clone(merged) };
  }

  getArmy(armyId) {
    return clone(this.armies.get(String(armyId || '')) || null);
  }

  /**
   * 绑定军团 ↔ 据点（2026-12-08 据点体系：一个军团对应一座据点）。
   * settlement = { id, kind: 'city'|'pass'|'fortress'|'camp', name? }。
   * 绑定随 army 一起序列化；传 null 解除绑定（解除后补给回退背包/运输车）。
   */
  bindArmySettlement(armyId, settlement = null) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    if (settlement == null) {
      army.boundSettlement = null;
      return { ok: true, armyId: army.id, settlement: null };
    }
    const id = settlement?.id != null ? String(settlement.id) : '';
    const kind = String(settlement?.kind || '');
    if (!id || !SETTLEMENT_KINDS.includes(kind)) {
      return { ok: false, code: 'invalidSettlement', settlement };
    }
    // 据点自有 id（2026-12-10 统一口径）：城池/关隘/要塞用大地图节点 id（nodeId），
    // 营地用 campId；nodeId 供大地图军令（移动/攻城）引用，不与场景 id 混用。
    const nodeId = settlement?.nodeId != null
      ? String(settlement.nodeId)
      : (army.boundSettlement?.nodeId || null);
    army.boundSettlement = {
      id,
      kind,
      nodeId,
      name: settlement.name != null ? String(settlement.name) : (army.boundSettlement?.name || null)
    };
    return { ok: true, armyId: army.id, settlement: clone(army.boundSettlement) };
  }

  /** 军团绑定的据点记录（未绑定 = null）。 */
  getArmySettlement(armyId) {
    const army = this.armies.get(String(armyId || ''));
    return army?.boundSettlement ? clone(army.boundSettlement) : null;
  }

  /** 可支撑天数（UI 粮条用）。 */
  queryDays(armyId) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const upkeep = computeDailyUpkeep(army.roster, this.config);
    const days = upkeep > 0 ? num(army.supply.food, 0) / upkeep : Infinity;
    return { ok: true, armyId: String(armyId), upkeep, food: num(army.supply.food, 0), days, state: army.supply.state };
  }

  /** 断粮锁：empty/collapse 时拒绝 attack/move。 */
  canIssueStrategicOrder(armyId) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const starved = army.supply.state === SUPPLY_STATES.EMPTY || army.supply.state === SUPPLY_STATES.COLLAPSE;
    return { ok: !starved, starved, code: starved ? 'armyStarved' : null, state: army.supply.state };
  }

  /**
   * 世界产出比（通缩阀门②）：resolveYieldScale 回调优先（世界事件/计策按 day 修正产出），
   * 缺省回落 config.supplyYieldScale；结果 clamp 到 [0, 5] 防御异常值。
   */
  _yieldScale(day) {
    let scale = null;
    if (this.resolveYieldScale) {
      try {
        scale = this.resolveYieldScale(day);
      } catch (error) {
        scale = null;
      }
    }
    if (!Number.isFinite(Number(scale))) scale = this.config.supplyYieldScale;
    return clamp(num(scale, 1), 0, 5);
  }

  /**
   * 净粮流按日翻账（20 文档 §3.5）：所有累加点先调本方法，白天发生的抢掠/烧粮/行军与跨日先调的
   * 营地维护都计入正确游戏日，不串昨日账。净变化 = produced - consumed - spoiled - destroyed。
   */
  _ensureBalanceDay(day = null) {
    const currentDay = Math.max(1, Math.floor(num(day, this.getDay())));
    if (this.supplyBalance.day !== currentDay) {
      this.supplyBalance = { day: currentDay, produced: 0, consumed: 0, spoiled: 0, destroyed: 0, transferred: 0 };
    }
    return currentDay;
  }

  /** 外部真实产粮入账（如城池日结 food 产出）：只记新产出，不接受转移量。 */
  recordProduction(amount, day = null) {
    const value = Math.max(0, num(amount, 0));
    if (value <= 0) return { ok: true, produced: 0 };
    this._ensureBalanceDay(day);
    this.supplyBalance.produced += value;
    return { ok: true, produced: value };
  }

  /** 外部不可逆销毁入账（如运输车损毁实损粮食）：确认销毁后调用，回滚未销毁不得调用。 */
  recordDestruction(amount, day = null) {
    const value = Math.max(0, num(amount, 0));
    if (value <= 0) return { ok: true, destroyed: 0 };
    this._ensureBalanceDay(day);
    this.supplyBalance.destroyed += value;
    return { ok: true, destroyed: value };
  }

  // ─── 9A：日结 ──────────────────────────────────────────

  /**
   * 军团日结（幂等）。顺序：自动输送 → 日耗 → 状态 → 士气 → 逃散 → 散兵池。
   * @param {Object} [input]
   * @param {string|null} [input.armyId] - 省略则结算全部军团
   * @param {number|null} [input.day]
   * @returns {{ok:boolean, day:number, armies:Object[], events:Object[]}}
   */
  settleDay({ armyId = null, day = null } = {}) {
    const currentDay = Math.max(1, Math.floor(day != null ? num(day, this.getDay()) : this.getDay()));
    // 净粮流监控（通缩阀门①）：按日翻账；consumed 记实际吃掉的粮（非理论需求），自动输送记 transferred
    this._ensureBalanceDay(currentDay);
    // 营地日维护（只扣驻军粮草）：逐仓幂等，先于军团日结执行；缺粮时只扣到 0 并记事件，不额外惩罚。
    const campUpkeep = this.settleCampUpkeep({ day: currentDay });
    const targets = armyId != null
      ? [this.armies.get(String(armyId))].filter(Boolean)
      : [...this.armies.values()];
    const results = [];
    const events = [];
    for (const army of targets) {
      const supply = army.supply;
      if (supply.settledDay != null && Math.floor(num(supply.settledDay, 0)) >= currentDay) {
        results.push({ armyId: army.id, skipped: true, code: 'alreadySettled', day: currentDay });
        continue;
      }
      const before = { food: supply.food, morale: army.morale, manpower: army.manpower, state: supply.state };
      const prisonerUpkeep = Math.max(0, num(this.getPrisonerFood?.({
        armyId: army.id,
        troops: army.manpower
      }), 0));
      const upkeep = computeDailyUpkeep(army.roster, this.config) + prisonerUpkeep;
      // 自动输送（有通路才生效；失败视为未输送）；属来源划转，不记世界新产出
      let delivered = 0;
      if (supply.autoResupply && this.autoResupply) {
        try {
          delivered = Math.max(0, Math.round(num(this.autoResupply(army.id, upkeep), 0)));
        } catch (error) {
          delivered = 0;
        }
        supply.food = Math.min(supply.cap, supply.food + delivered);
        if (delivered > 0) this.supplyBalance.transferred += delivered;
      }
      // 仓储自然损耗
      const spoil = Math.floor(num(supply.food, 0) * Math.max(0, num(this.config.storageSpoilPerDay, 0)));
      if (spoil > 0) supply.food = Math.max(0, supply.food - spoil);
      this.supplyBalance.spoiled += spoil;

      // 日耗 + 状态
      const food = num(supply.food, 0);
      let state = SUPPLY_STATES.NORMAL;
      let moraleDelta = 0;
      let combatPowerMultiplier = 1;
      let desertionRate = 0;
      let lost = 0;
      if (food >= upkeep && upkeep > 0) {
        supply.food = food - upkeep;
        supply.emptyDays = 0;
        state = SUPPLY_STATES.NORMAL;
      } else if (food > 0 && food < upkeep) {
        supply.food = 0;
        supply.emptyDays = 0;
        state = SUPPLY_STATES.TIGHT;
        moraleDelta -= num(this.config.moraleDrain.tight, 3);
        events.push({ event: 'army.supplyLow', armyId: army.id, days: 0, day: currentDay });
      } else {
        supply.food = 0;
        supply.emptyDays = Math.max(0, Math.floor(num(supply.emptyDays, 0))) + 1;
        const startDay = Math.max(0, num(this.config.desertion.startDay, 3));
        if (supply.emptyDays > startDay) {
          state = SUPPLY_STATES.COLLAPSE;
          moraleDelta -= num(this.config.moraleDrain.collapse, 15);
          combatPowerMultiplier = 0.7;
          // 饥溃档逃散率从 baseRate 起逐日 +rateStep，封顶 maxRate（护栏②：前 startDay 日不减员）
          const base = Math.max(0, num(this.config.desertion.baseRate, 0.02));
          const step = Math.max(0, num(this.config.desertion.rateStep, 0.015));
          const maxRate = clamp(num(this.config.desertion.maxRate, 0.08), 0, 1);
          desertionRate = clamp(base + step * (supply.emptyDays - startDay), Math.min(base, maxRate), maxRate);
          events.push({ event: 'army.supplyEmpty', armyId: army.id, emptyDays: supply.emptyDays, day: currentDay });
        } else {
          state = SUPPLY_STATES.EMPTY;
          moraleDelta -= num(this.config.moraleDrain.empty, 8);
          // 护栏②：断粮前 startDay 日只掉士气，不减员（逃散率 0）
          desertionRate = 0;
          events.push({ event: 'army.supplyEmpty', armyId: army.id, emptyDays: supply.emptyDays, day: currentDay });
        }
        if (desertionRate > 0 && supply.noDesertion !== true) {
          const floorRatio = clamp(num(this.config.desertion.floorRatio, 0.3), 0, 1);
          const floor = Math.floor(Math.max(0, num(army.initialManpower, army.manpower)) * floorRatio);
          const available = Math.max(0, army.manpower - floor);
          lost = Math.min(available, Math.floor(army.manpower * desertionRate));
          if (lost > 0) {
            army.manpower -= lost;
            this.scatteredPool.push({
              armyId: army.id,
              count: lost,
              day: currentDay,
              expiresDay: currentDay + Math.max(1, num(this.config.regroupWindowDays, 30))
            });
          }
        }
      }
      const eaten = Math.max(0, food - num(supply.food, 0));
      if (eaten > 0) this.supplyBalance.consumed += eaten;
      if (state === SUPPLY_STATES.NORMAL) {
        const base = num(this.config.moraleBase, 80);
        const recover = Math.max(0, num(this.config.moraleRecoverPerDay, 5));
        if (army.morale < base) moraleDelta += Math.min(recover, base - army.morale);
      }
      army.morale = clamp(army.morale + moraleDelta, 0, 100);
      supply.state = state;
      supply.starved = state === SUPPLY_STATES.EMPTY || state === SUPPLY_STATES.COLLAPSE;
      supply.days = upkeep > 0 ? Math.round((num(supply.food, 0) / upkeep) * 10) / 10 : null;
      supply.settledDay = currentDay;

      if (lost > 0) {
        events.push({ event: 'army.desertion', armyId: army.id, lost, remain: army.manpower, morale: army.morale, day: currentDay });
      }
      results.push({
        armyId: army.id,
        day: currentDay,
        upkeep,
        delivered,
        spoil,
        before,
        food: supply.food,
        state,
        morale: army.morale,
        moraleDelta,
        lost,
        combatPowerMultiplier
      });
    }
    for (const entry of events) this._emit(entry.event, entry);
    return { ok: true, day: currentDay, armies: results, events, campUpkeep };
  }

  /**
   * 营地日维护（只扣驻军粮草，不扣铜钱/工位工钱/设施维护费）。
   * 每座玩家营地逐日幂等（camp.upkeepSettledDay）；缺粮时扣到 0 并发出 camp.upkeepShort。
   * @param {{day?:number}} [input]
   */
  settleCampUpkeep({ day = null } = {}) {
    const currentDay = Math.max(1, Math.floor(day != null ? num(day, this.getDay()) : this.getDay()));
    this._ensureBalanceDay(currentDay);
    const cfg = this.config.campUpkeep || {};
    const foodPerLevel = Math.max(0, num(cfg.foodPerLevel, 10));
    const foodPerGarrison100 = Math.max(0, num(cfg.foodPerGarrison100, 5));
    const results = [];
    for (const camp of this.camps.values()) {
      if (camp.upkeepSettledDay != null && Math.floor(num(camp.upkeepSettledDay, 0)) >= currentDay) continue;
      if (camp.ownerFactionId !== 'player' && camp.ownerArmyId == null) continue;
      camp.upkeepSettledDay = currentDay;
      const level = Math.max(1, Math.floor(num(camp.level, 1)));
      const garrison = Math.max(0, Math.floor(num(camp.garrisonCapacity, 0)));
      const due = Math.max(level * foodPerLevel, Math.floor(garrison / 100) * foodPerGarrison100);
      if (due <= 0) continue;
      const before = Math.max(0, Math.floor(num(camp.stock?.food, 0)));
      const paid = Math.min(before, due);
      const short = due - paid;
      if (paid > 0) {
        camp.stock.food = before - paid;
        this.supplyBalance.consumed += paid;
      }
      results.push({ campId: camp.campId, day: currentDay, due, paid, short, stockAfter: before - paid });
      if (short > 0) this._emit('camp.upkeepShort', { campId: camp.campId, day: currentDay, due, paid, short });
    }
    return { ok: true, day: currentDay, camps: results };
  }

  /** 一次补算多天（读档兜底，最多 maxCatchUpDays 天）。 */
  catchUp({ armyId = null, fromDay = null, toDay = null } = {}) {
    const from = Math.max(1, Math.floor(num(fromDay, this.getDay())));
    const to = Math.max(from, Math.floor(num(toDay, this.getDay())));
    const cap = Math.max(0, num(this.config.maxCatchUpDays, 7));
    const days = Math.min(cap, to - from);
    const settled = [];
    for (let offset = 0; offset < days; offset += 1) {
      settled.push(this.settleDay({ armyId, day: from + offset }));
    }
    return { ok: true, days, settled };
  }

  // ─── P15：散兵池与招回 ──────────────────────────────────

  listScattered({ armyId = null, day = null } = {}) {
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : Math.floor(num(this.getDay(), 1));
    return this.scatteredPool
      .filter(entry => entry && entry.count > 0)
      .filter(entry => armyId == null || String(entry.armyId) === String(armyId))
      .filter(entry => num(entry.expiresDay, Infinity) >= currentDay)
      .map(entry => clone(entry));
  }

  /**
   * 从散兵池取走指定人数（按到期日先后），供建筑 NPC 收编使用。
   * 只动 scatteredPool 一本账；取走数量不足时按实际返回。
   * @param {{armyId?:string, count?:number, day?:number}} [input]
   * @returns {{ok:boolean, taken:number, entries:Object[]}}
   */
  takeScattered({ armyId = null, count = 0, day = null } = {}) {
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : Math.floor(num(this.getDay(), 1));
    let need = Math.max(0, Math.floor(num(count, 0)));
    const takenEntries = [];
    if (need <= 0) return { ok: true, taken: 0, entries: takenEntries };
    const ordered = [...this.scatteredPool].sort((a, b) => num(a.expiresDay, Infinity) - num(b.expiresDay, Infinity));
    for (const entry of ordered) {
      if (need <= 0) break;
      if (!entry || entry.count <= 0) continue;
      if (armyId != null && String(entry.armyId) !== String(armyId)) continue;
      if (num(entry.expiresDay, Infinity) < currentDay) continue;
      const take = Math.min(need, Math.floor(num(entry.count, 0)));
      if (take <= 0) continue;
      entry.count -= take;
      need -= take;
      takenEntries.push({ armyId: entry.armyId, count: take, day: entry.day ?? null, expiresDay: entry.expiresDay ?? null });
    }
    this.scatteredPool = this.scatteredPool.filter(entry => entry && entry.count > 0);
    const taken = takenEntries.reduce((sum, entry) => sum + entry.count, 0);
    return { ok: taken > 0, taken, entries: takenEntries };
  }

  /** 回滚 takeScattered：把已取走的散兵原样放回池中。 */
  returnScattered(entries = []) {
    const list = Array.isArray(entries) ? entries : [];
    if (list.length === 0) return { ok: true, returned: 0 };
    let returned = 0;
    for (const entry of list) {
      const count = Math.max(0, Math.floor(num(entry?.count, 0)));
      if (count <= 0) continue;
      returned += count;
      this.scatteredPool.push({ ...entry, count });
    }
    return { ok: true, returned };
  }

  /** army.regroup：招回 30 日窗口内散兵（全部）。 */  regroup({ armyId = null, day = null } = {}) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : Math.floor(num(this.getDay(), 1));
    let returned = 0;
    const remain = [];
    for (const entry of this.scatteredPool) {
      if (String(entry.armyId) !== String(army.id)) {
        remain.push(entry);
        continue;
      }
      if (entry.count <= 0 || num(entry.expiresDay, Infinity) < currentDay) continue;
      returned += entry.count;
    }
    if (returned > 0) {
      army.manpower += returned;
      this.scatteredPool = remain;
      const payload = { armyId: army.id, returned, remain: army.manpower };
      this._emit('army.regrouped', payload);
      return { ok: true, ...payload };
    }
    this.scatteredPool = remain;
    return { ok: true, returned: 0, remain: army.manpower };
  }

  // ─── 9C：烧毁 / 抢掠 ───────────────────────────────────

  /**
   * army.raze：烧毁敌军营/粮车存量。
   * @param {Object} input
   * @param {Object} input.target - { kind, id, stock:{food,...} }（target.stock 会被就地扣减）
   * @param {boolean} [input.night]
   * @param {boolean} [input.defended] - 守军在场且守方战败
   * @param {boolean} [input.defenderWins]
   * @param {boolean} [input.hasFireSource]
   * @param {string} [input.operationId]
   */
  raze({ target = null, night = false, defended = false, defenderWins = false, hasFireSource = false, operationId = null } = {}) {
    if (!target || typeof target !== 'object' || !target.stock || typeof target.stock !== 'object') {
      return { ok: false, code: 'targetRequired' };
    }
    if (this.config.raze.requiresFireSource === true && hasFireSource !== true) {
      return { ok: false, code: 'fireSourceRequired' };
    }
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey, razed: {}, recovered: {} };
    }
    let ratio = num(this.config.raze.base, 0.6);
    if (defenderWins === true) ratio = num(this.config.raze.defenderWins, 0);
    else if (defended === true) ratio = num(this.config.raze.defended, 0.3);
    else if (night === true) ratio = num(this.config.raze.night, 0.9);
    ratio = clamp(ratio, 0, 1);
    const recoverRatio = clamp(num(this.config.raze.recoverRatio, 0.2), 0, 1);
    const razed = {};
    const recovered = {};
    for (const [resource, amount] of Object.entries(target.stock)) {
      const value = Math.max(0, Math.floor(num(amount, 0)));
      if (value <= 0) continue;
      const destroyed = Math.floor(value * ratio);
      if (destroyed <= 0) continue;
      target.stock[resource] = value - destroyed;
      razed[resource] = destroyed;
      const back = Math.floor(destroyed * recoverRatio);
      if (back > 0) recovered[resource] = back;
    }
    this._ensureBalanceDay(this.getDay());
    const razedFood = Math.max(0, num(razed.food, 0));
    if (razedFood > 0) this.supplyBalance.destroyed += razedFood;
    if (operationKey) this.appliedOperations.add(operationKey);
    const payload = { targetKind: target.kind || null, targetId: target.id != null ? String(target.id) : null, razed, recovered, night, defended };
    this._emit('army.supplyRazed', payload);
    return { ok: true, ...payload };
  }

  /**
   * army.forage（P14 + 20 文档 §3.2）：断粮档就地抢掠——从附近非本阵营真实仓/城库存转移粮食。
   * 护栏：operationId 幂等优先、每军团每日限 1 次（foragedDay）、按日耗缺口封顶；抢到后立即重算断粮状态
   * 当日止血。来源库存扣减与民心代价由 resolveForageSource 原子完成；无来源适配器时拒绝（杜绝无源造粮）。
   */
  forage({ armyId = null, operationId = null, day = null } = {}) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const operationKey = operationId != null ? String(operationId) : null;
    // 同 operationId 幂等重放优先于状态/日限判断（首次抢后状态已脱离断粮档，重放仍须返回 idempotent）。
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey, gained: 0 };
    }
    if (army.supply.state !== SUPPLY_STATES.EMPTY && army.supply.state !== SUPPLY_STATES.COLLAPSE) {
      return { ok: false, code: 'notStarved', state: army.supply.state };
    }
    const currentDay = Math.max(1, Math.floor(num(day, this.getDay())));
    if (army.supply.foragedDay != null && Math.floor(num(army.supply.foragedDay, 0)) >= currentDay) {
      return { ok: false, code: 'forageDailyLimit', day: currentDay };
    }
    if (typeof this.resolveForageSource !== 'function') {
      return { ok: false, code: 'forageSourceUnavailable' };
    }
    const supply = army.supply;
    const upkeep = computeDailyUpkeep(army.roster, this.config);
    const rawWant = Math.round(upkeep * clamp(num(this.config.forage.yieldRatio, 0.6), 0, 1) * this._yieldScale(currentDay));
    const needRoom = Math.max(0, Math.ceil(upkeep) - Math.floor(num(supply.food, 0)));
    const capRoom = Math.max(0, Math.floor(num(supply.cap, 0)) - Math.floor(num(supply.food, 0)));
    const want = Math.max(0, Math.min(rawWant, needRoom, capRoom));
    if (want <= 0) return { ok: false, code: 'noForageNeed', day: currentDay };

    const moraleCost = Math.max(0, num(this.config.forage.moraleCost, 6));
    const sourceResult = this.resolveForageSource({
      armyId: army.id,
      factionId: army.factionId ?? null,
      want,
      moraleCost,
      day: currentDay,
      operationId: operationKey
    });
    const gained = Math.min(want, Math.max(0, Math.floor(num(sourceResult?.gained, 0))));
    if (!sourceResult || sourceResult.ok === false || gained <= 0) {
      return { ok: false, code: sourceResult?.code || 'forageNoSource', gained: 0, day: currentDay };
    }

    supply.food = Math.min(num(supply.cap, 0), num(supply.food, 0) + gained);
    supply.foragedDay = currentDay;
    // 补给到位当日止血：脱离 empty/collapse 并清 emptyDays/starved（士气恢复仍随日结，不重复加减）。
    if (upkeep > 0 && supply.food >= upkeep) {
      supply.state = SUPPLY_STATES.NORMAL;
      supply.emptyDays = 0;
    } else if (supply.food > 0) {
      supply.state = SUPPLY_STATES.TIGHT;
      supply.emptyDays = 0;
    }
    supply.starved = supply.state === SUPPLY_STATES.EMPTY || supply.state === SUPPLY_STATES.COLLAPSE;
    supply.days = upkeep > 0 ? Math.round((num(supply.food, 0) / upkeep) * 10) / 10 : null;

    this._ensureBalanceDay(currentDay);
    this.supplyBalance.transferred += gained;
    if (operationKey) this.appliedOperations.add(operationKey);
    const alerted = clamp(num(this.rng(), 0, 1), 0, 1) < num(this.config.forage.alertChance, 0.25);
    const payload = {
      armyId: army.id,
      gained,
      sourceKind: sourceResult.sourceKind || null,
      sourceId: sourceResult.sourceId || null,
      cityId: sourceResult.cityId || null,
      moraleCost,
      renownCost: Math.max(0, num(this.config.forage.renownCost, 3)),
      alerted,
      state: supply.state,
      day: currentDay
    };
    this._emit('army.foraged', payload);
    return { ok: true, ...payload };
  }

  /**
   * 紧急军粮调拨补粮量预演（只读，不改状态）：补至脱离断粮安全线所需的 food 量
   * （max(ceil(日耗) - 当前粮, 0)，已为 0 且因低士气触发时用 fallbackFood 兜底），受粮袋容量上限约束。
   * @param {string} armyId
   * @param {{amount?:number|null}} [options] - 显式指定补粮量时优先按指定量（仍受容量上限约束）
   */
  previewEmergencyRations(armyId = null, { amount = null } = {}) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const supply = army.supply || {};
    const upkeep = computeDailyUpkeep(army.roster, this.config);
    const currentFood = Math.floor(num(supply.food, 0));
    const cap = Math.max(0, Math.floor(num(supply.cap, 0)));
    const capRoom = Math.max(0, cap - currentFood);
    const need = Math.max(0, Math.ceil(upkeep) - currentFood);
    const fallback = Math.max(1, Math.floor(num(this.config.emergencyRelief?.fallbackFood, 10)));
    const want = amount != null && Number.isFinite(Number(amount))
      ? Math.max(0, Math.floor(Number(amount)))
      : (need > 0 ? need : fallback);
    const foodQuantity = Math.min(want, capRoom);
    return {
      ok: true,
      armyId: army.id,
      foodQuantity,
      need,
      upkeep,
      currentFood,
      cap,
      capRoom,
      state: supply.state || SUPPLY_STATES.NORMAL
    };
  }

  /**
   * 紧急军粮直补（D4-A 唯一保留的应急直补，幂等 operationId）：
   * 直接补入目标军团随身粮账 army.supply.food，按日耗补足量使其脱离 empty/collapse 断粮状态；
   * 不做断粮资格门（资格门由 CampUpgradeTransportFlow 判定），也不触碰任何营地仓或城池库。
   */
  grantEmergencyRations({ armyId = null, amount = null, operationId = null, day = null } = {}) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey, gained: 0, armyId: army.id };
    }
    const preview = this.previewEmergencyRations(army.id, { amount });
    if (!preview.ok) return preview;
    const gained = preview.foodQuantity;
    if (gained <= 0) {
      return { ok: false, code: 'emergencyCapFull', codeMessage: '该军团随身粮袋已满，无需紧急补粮', armyId: army.id };
    }
    const currentDay = Math.max(1, Math.floor(num(day, this.getDay())));
    const supply = army.supply;
    const upkeep = preview.upkeep;
    supply.food = Math.min(num(supply.cap, 0), num(supply.food, 0) + gained);
    if (upkeep > 0 && supply.food >= upkeep) {
      supply.state = SUPPLY_STATES.NORMAL;
      supply.emptyDays = 0;
    } else if (supply.food > 0) {
      supply.state = SUPPLY_STATES.TIGHT;
      supply.emptyDays = 0;
    }
    supply.starved = supply.state === SUPPLY_STATES.EMPTY || supply.state === SUPPLY_STATES.COLLAPSE;
    supply.days = upkeep > 0 ? Math.round((num(supply.food, 0) / upkeep) * 10) / 10 : null;

    this._ensureBalanceDay(currentDay);
    this.supplyBalance.transferred += gained;
    if (operationKey) this.appliedOperations.add(operationKey);
    const payload = {
      armyId: army.id,
      gained,
      food: supply.food,
      upkeep,
      state: supply.state,
      starved: supply.starved,
      day: currentDay,
      operationId: operationKey
    };
    this._emit('army.rationsGranted', payload);
    return { ok: true, ...payload };
  }

  /**
   * 行军边结算（map-scene-mapping-design.md §5-④）：军团走完大地图一条边时按
   * 「路面类型 × 路程」加收行军粮耗并结算士兵伤亡（确定性期望值，非随机抽样——
   * 行军结算要求跨重启可复现）。幂等 operationId（march:${armyId}:${edgeId}:${序}）。
   *
   * 粮耗口径：基线日耗（computeDailyUpkeep）由日结承担；行军加收 = 基线
   * × (foodScale - 1) × 折算天数（distance / marchDayPixels，缺省 2560px ≈ 2 格/日）。
   * foodScale ≤ 1（stone/无路面）不加收。
   * 伤亡口径：manpower × casualtyRisk × 折算天数，四舍五入（保底不为负）。
   *
   * @param {Object} input
   * @param {string} input.armyId
   * @param {string|null} [input.edgeId] - 仅用于幂等键与事件 payload
   * @param {number} input.foodScale - 路面粮耗系数（resolveEdgeMarch 输出）
   * @param {number} [input.casualtyRisk] - 路面伤亡风险 [0,1]
   * @param {number} input.distance - 该边直线距离（px）
   * @param {string|null} [input.operationId]
   * @param {number|null} [input.day]
   * @returns {{ok:boolean, ...}}
   */
  marchCost({
    armyId = null, edgeId = null, foodScale = 1, casualtyRisk = 0,
    distance = 0, operationId = null, day = null
  } = {}) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey, foodCost: 0, casualties: 0 };
    }
    const marchConfig = this.config.march || {};
    const dayPixels = Math.max(1, num(marchConfig.dayPixels, 2560));
    const days = Math.max(0, num(distance, 0) / dayPixels);
    const upkeep = computeDailyUpkeep(army.roster, this.config);
    // 加收粮耗：仅超出基线（foodScale>1）的部分随路程折算；库容钳制
    const extraFood = days > 0 && foodScale > 1
      ? Math.min(Math.round(upkeep * (foodScale - 1) * days), Math.max(0, Math.floor(num(army.supply.food, 0))))
      : 0;
    if (extraFood > 0) {
      this._ensureBalanceDay(day);
      army.supply.food = Math.max(0, num(army.supply.food, 0) - extraFood);
      this.supplyBalance.consumed += extraFood;
    }
    // 伤亡：manpower × risk × 天数的期望值（确定性）；钳到现存 manpower
    const casualties = days > 0 && casualtyRisk > 0
      ? Math.min(
        army.manpower,
        Math.floor(army.manpower * clamp(casualtyRisk, 0, 1) * days + 0.5)
      )
      : 0;
    if (casualties > 0) army.manpower = Math.max(0, army.manpower - casualties);
    if (operationKey) this.appliedOperations.add(operationKey);
    const payload = {
      armyId: army.id,
      edgeId: edgeId != null ? String(edgeId) : null,
      days: Math.round(days * 1000) / 1000,
      foodCost: extraFood,
      casualties,
      manpower: army.manpower,
      food: num(army.supply.food, 0)
    };
    if (extraFood > 0 || casualties > 0) {
      this._emit('army.marchCost', payload);
    }
    return { ok: true, idempotent: false, ...payload };
  }

  // ─── 粮田（粮道二期 A3）：产出源，非容器 ─────────────────

  registerField({ fieldId = null, name = null, ownerFactionId = null, dailyYield = 0, targetCampId = null, burntUntilDay = null } = {}) {
    const id = fieldId != null ? String(fieldId) : null;
    if (!id) return { ok: false, code: 'fieldIdRequired' };
    const existing = this.fields.get(id) || {};
    const merged = {
      fieldId: id,
      name: name != null ? String(name) : (existing.name || id),
      ownerFactionId: ownerFactionId != null ? String(ownerFactionId) : (existing.ownerFactionId || null),
      dailyYield: Math.max(0, Math.floor(num(dailyYield, existing.dailyYield ?? 0))),
      targetCampId: targetCampId != null ? String(targetCampId) : (existing.targetCampId || null),
      burntUntilDay: burntUntilDay != null
        ? Math.max(0, Math.floor(num(burntUntilDay, 0)))
        : (existing.burntUntilDay != null ? existing.burntUntilDay : null),
      settledDay: existing.settledDay ?? null
    };
    this.fields.set(id, merged);
    return { ok: true, field: clone(merged) };
  }

  getField(fieldId) {
    return clone(this.fields.get(String(fieldId || '')) || null);
  }

  listFields() {
    return [...this.fields.values()].map(field => clone(field));
  }

  /**
   * 毁田（粮道二期 A3）：烧田封锁产出 razeDays 天（割青苗，不要求火源）。
   * 幂等 operationId；burntUntilDay = day + durationDays。
   */
  razeField({ fieldId = null, day = null, durationDays = null, operationId = null } = {}) {
    const field = this.fields.get(String(fieldId || ''));
    if (!field) return { ok: false, code: 'unknownField', fieldId };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey };
    }
    const currentDay = Math.max(1, Math.floor(num(day, this.getDay())));
    const duration = Math.max(1, Math.floor(num(durationDays, num(this.config.field?.razeDays, 10))));
    field.burntUntilDay = currentDay + duration;
    if (operationKey) this.appliedOperations.add(operationKey);
    const payload = { fieldId: field.fieldId, day: currentDay, burntUntilDay: field.burntUntilDay, durationDays: duration };
    this._emit('army.fieldRazed', payload);
    return { ok: true, ...payload };
  }

  /**
   * 粮田日结（粮道二期 A3，逐田幂等 settledDay）：归属阵营（resolveFieldOwner 实时判定，
   * 缺省用定义 ownerFactionId）且未在 burntUntilDay 封锁期内 → dailyYield 进 targetCampId 仓
   * （camps 容量封顶，溢出截断不溢账）。占领即屯田——无驻扎加成语义。
   */
  settleFields({ day = null } = {}) {
    const currentDay = Math.max(1, Math.floor(num(day, this.getDay())));
    this._ensureBalanceDay(currentDay);
    const results = [];
    for (const field of this.fields.values()) {
      if (field.settledDay != null && Math.floor(num(field.settledDay, 0)) >= currentDay) {
        results.push({ fieldId: field.fieldId, skipped: true, code: 'alreadySettled' });
        continue;
      }
      field.settledDay = currentDay;
      const owner = this.resolveFieldOwner
        ? this.resolveFieldOwner(field.fieldId)
        : field.ownerFactionId;
      const activeOwner = owner != null ? String(owner) : field.ownerFactionId;
      const burnt = field.burntUntilDay != null && currentDay <= Math.floor(num(field.burntUntilDay, 0));
      const camp = field.targetCampId != null ? this.camps.get(String(field.targetCampId)) : null;
      if (activeOwner == null || burnt || !camp) {
        results.push({
          fieldId: field.fieldId, day: currentDay, ownerFactionId: activeOwner, burnt,
          targetCampId: field.targetCampId, yielded: 0,
          code: activeOwner == null ? 'noOwner' : (burnt ? 'burnt' : 'noCamp')
        });
        continue;
      }
      // 产出进仓：先乘全局产出比（通缩阀门②），再按 campStorage 容量封顶（溢出截断不溢账）
      const yieldBase = Math.max(0, Math.floor(num(field.dailyYield, 0) * this._yieldScale(currentDay)));
      const total = this._stockUsedForCapacity(camp.stock);
      const capacity = Math.max(0, num(camp.capacity, 0));
      const yielded = Math.min(yieldBase, Math.max(0, capacity - total));
      if (yielded > 0) {
        camp.stock.food = num(camp.stock.food, 0) + yielded;
        this.supplyBalance.produced += yielded;
      }
      const payload = {
        fieldId: field.fieldId, day: currentDay, ownerFactionId: activeOwner,
        targetCampId: camp.campId, yielded, capacityFull: yielded < yieldBase
      };
      if (yielded > 0) this._emit('army.fieldHarvest', payload);
      results.push(payload);
    }
    return { ok: true, day: currentDay, fields: results };
  }

  /**
   * 军营/粮仓梯度损耗日结（通缩阀门④，逐仓幂等 spoiledDay，20 文档 §4.3）：
   * 按可支撑日耗天数分级——≤thresholdDays(10 天) 只吃 baseRate 平率（不罚正常备粮）；
   * thresholdDays~highDays(10~25 天) 超额部分追加 extraRate；超 highDays(25 天) 部分追加 topExtraRate。
   * 日结链在 settleDay 之后调用（当天新收粮不被当天烂掉）。
   */
  settleCampSpoil({ day = null } = {}) {
    const currentDay = Math.max(1, Math.floor(num(day, this.getDay())));
    this._ensureBalanceDay(currentDay);
    const results = [];
    const upkeepCfg = this.config.campUpkeep || {};
    const foodPerLevel = Math.max(0, num(upkeepCfg.foodPerLevel, 10));
    const foodPerGarrison100 = Math.max(0, num(upkeepCfg.foodPerGarrison100, 5));
    for (const camp of this.camps.values()) {
      const stock = Math.max(0, num(camp.stock?.food, 0));
      if (stock <= 0) continue;
      if (camp.spoiledDay != null && Math.floor(num(camp.spoiledDay, 0)) >= currentDay) continue;
      camp.spoiledDay = currentDay;
      const cfg = this.config.campSpoil || {};
      const baseRate = Math.max(0, num(cfg.baseRate, 0.003));
      const thresholdDays = Math.max(0, num(cfg.thresholdDays, 10));
      const highDays = Math.max(thresholdDays, num(cfg.highDays, 25));
      const extraRate = Math.max(0, num(cfg.extraRate, 0.004));
      const topExtraRate = Math.max(0, num(cfg.topExtraRate, 0.012));
      const ownerArmy = camp.ownerArmyId != null ? this.armies.get(String(camp.ownerArmyId)) : null;
      const armyUpkeep = ownerArmy ? computeDailyUpkeep(ownerArmy.roster, this.config) : 0;
      const level = Math.max(1, Math.floor(num(camp.level, 1)));
      const garrison = Math.max(0, Math.floor(num(camp.garrisonCapacity, 0)));
      const campNeed = Math.max(level * foodPerLevel, Math.floor(garrison / 100) * foodPerGarrison100);
      const dailyNeed = Math.max(armyUpkeep, campNeed, Math.max(1, num(cfg.minDailyNeed, 50)));
      const lowCap = dailyNeed * thresholdDays;
      const highCap = dailyNeed * highDays;
      const excessMid = Math.max(0, Math.min(stock, highCap) - lowCap);
      const excessHigh = Math.max(0, stock - highCap);
      const spoiled = Math.floor(stock * baseRate + excessMid * extraRate + excessHigh * topExtraRate);
      if (spoiled > 0) {
        camp.stock.food = Math.max(0, stock - spoiled);
        this.supplyBalance.spoiled += spoiled;
      }
      results.push({ campId: camp.campId, day: currentDay, stockBefore: stock, dailyNeed, spoiled, stockAfter: camp.stock.food });
    }
    return { ok: true, day: currentDay, camps: results };
  }

  // ─── 9B：军营容器（最小集） ─────────────────────────────

  registerCamp({ campId = null, level = 1, stock = null, ownerArmyId = null, ownerFactionId = null, position = null, sceneId = null, entryPosition = null, extraCapacity = null, garrisonCapacity = null, settlementId = null, baseCapacity = null } = {}) {
    const id = campId != null ? String(campId) : null;
    if (!id) return { ok: false, code: 'campIdRequired' };
    const existing = this.camps.get(id) || {};
    // M5 营建扩容（camp-building-plan.md）：粮仓每栋 extraCapacity（粮仓容量提升）、
    // 营房数×garrisonPerBarracks 注入驻军容量（数据事实源，征召/日结消费方后续接线；
    // 统兵上限唯一口径仍在 CompanionSquadSystem，不在此改动）。
    const resolvedExtraCapacity = Math.max(0, Math.floor(num(extraCapacity, num(existing.extraCapacity, 0))));
    const resolvedGarrisonCapacity = Math.max(0, Math.floor(num(garrisonCapacity, num(existing.garrisonCapacity, 0))));
    // 建筑蓝图：等级蓝图可直接声明基础粮草上限（baseCapacity）；缺省沿用旧线性公式。
    const resolvedBaseCapacity = baseCapacity != null && Number.isFinite(Number(baseCapacity))
      ? Math.max(0, Math.floor(Number(baseCapacity)))
      : (existing.baseCapacity != null ? existing.baseCapacity : null);
    const computedBase = resolvedBaseCapacity != null
      ? resolvedBaseCapacity
      : num(this.config.campStorage.base, 500) + (Math.max(1, Math.floor(num(level, 1))) - 1) * num(this.config.campStorage.perLevel, 250);
    const capacity = Math.min(
      num(this.config.campStorage.max, 2000),
      computedBase + resolvedExtraCapacity
    );
    const mergedStock = { ...(existing.stock || {}) };
    for (const [resource, amount] of Object.entries(stock && typeof stock === 'object' ? stock : {})) {
      mergedStock[resource] = Math.max(0, Math.floor(num(amount, 0)));
    }
    // 场景坐标与进入点（押运闭环）：position=仓在场景内的落点，sceneId=所属场景（跨场景押运判定），
    // entryPosition=押运队进入本场景的出现点（场景边缘/城门；缺省直接在仓内出现）
    const positionX = num(position?.x, NaN);
    const positionY = num(position?.y, NaN);
    const entryX = num(entryPosition?.x, NaN);
    const entryY = num(entryPosition?.y, NaN);
    this.camps.set(id, {
      campId: id,
      level: Math.max(1, Math.floor(num(level, 1))),
      capacity,
      baseCapacity: resolvedBaseCapacity,
      extraCapacity: resolvedExtraCapacity,
      garrisonCapacity: resolvedGarrisonCapacity,
      stock: mergedStock,
      ownerArmyId: ownerArmyId != null ? String(ownerArmyId) : (existing.ownerArmyId || null),
      ownerFactionId: ownerFactionId != null ? String(ownerFactionId) : (existing.ownerFactionId || null),
      position: Number.isFinite(positionX) && Number.isFinite(positionY)
        ? { x: positionX, y: positionY }
        : (existing.position || null),
      sceneId: sceneId != null ? String(sceneId) : (existing.sceneId || null),
      // 城池/关隘/要塞的军仓所属据点 id（营地留空，按 campId 绑定）
      settlementId: settlementId != null ? String(settlementId) : (existing.settlementId || null),
      entryPosition: Number.isFinite(entryX) && Number.isFinite(entryY)
        ? { x: entryX, y: entryY }
        : (existing.entryPosition || null),
      spoiledDay: existing.spoiledDay ?? null,
      upkeepSettledDay: existing.upkeepSettledDay ?? null
    });
    return { ok: true, camp: clone(this.camps.get(id)) };
  }

  // M6 清偿：营地库存直接入账统一走 addCampStock（粮道二期 A 已有同语义实现：
  // 来源划扣由调用方负责、幂等 operationId、容量约束）——M5 曾在此重复实现
  // grantCampStock，已删除；调用方（营地脚夫运输）改用 addCampStock。

  /** 列出全部营地条目（可按阵营过滤）；供跨场景营地管理/军团面板使用。 */
  listCamps({ ownerFactionId = null } = {}) {
    const list = [...this.camps.values()];
    return ownerFactionId ? list.filter(camp => camp.ownerFactionId === ownerFactionId) : list;
  }

  getCamp(campId) {
    return clone(this.camps.get(String(campId || '')) || null);
  }

  /** 背包/货舱 → 军营（幂等 operationId）。 */
  deposit({ armyId = null, campId = null, entries = null, operationId = null } = {}) {
    const army = this.armies.get(String(armyId || ''));
    const camp = this.camps.get(String(campId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    if (!camp) return { ok: false, code: 'unknownCamp', campId };
    const items = this._normalizeEntries(entries);
    if (!items) return { ok: false, code: 'entriesRequired' };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey };
    }
    for (const [resource, value] of Object.entries(items)) {
      if (resource === 'food' && num(army.supply.food, 0) < value) {
        return { ok: false, code: 'insufficientSupply', resource, required: value, available: num(army.supply.food, 0) };
      }
    }
    let total = this._stockUsedForCapacity(camp.stock);
    for (const [resource, value] of Object.entries(items)) {
      if (this._isUncappedStockResource(resource)) continue;
      if (total + value > camp.capacity) return { ok: false, code: 'campCapacityExceeded', capacity: camp.capacity };
      total += value;
    }
    if (items.food) army.supply.food = num(army.supply.food, 0) - items.food;
    for (const [resource, value] of Object.entries(items)) {
      camp.stock[resource] = num(camp.stock[resource], 0) + value;
    }
    if (operationKey) this.appliedOperations.add(operationKey);
    return { ok: true, armyId: army.id, campId: camp.campId, entries: items };
  }

  /** 军营 → 背包/货舱（幂等 operationId；军营食物优先补 surveyed 需求）。 */
  withdraw({ armyId = null, campId = null, entries = null, operationId = null } = {}) {
    const army = this.armies.get(String(armyId || ''));
    const camp = this.camps.get(String(campId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    if (!camp) return { ok: false, code: 'unknownCamp', campId };
    const items = this._normalizeEntries(entries);
    if (!items) return { ok: false, code: 'entriesRequired' };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey };
    }
    for (const [resource, value] of Object.entries(items)) {
      if (num(camp.stock[resource], 0) < value) {
        return { ok: false, code: 'insufficientCampStock', resource, required: value, available: num(camp.stock[resource], 0) };
      }
    }
    for (const [resource, value] of Object.entries(items)) {
      camp.stock[resource] = num(camp.stock[resource], 0) - value;
    }
    if (items.food) army.supply.food = Math.min(army.supply.cap, num(army.supply.food, 0) + items.food);
    if (operationKey) this.appliedOperations.add(operationKey);
    return { ok: true, armyId: army.id, campId: camp.campId, entries: items };
  }

  /**
   * 军营 → 军团随身粮（粮道二期 A）：按 ownerArmyId 找该军团名下军营，直接划扣 food。
   * 日结内调用，幂等由 settleDay 的 settledDay 保证，不走 operationId。
   * 军团无名下军营时 `noCamp: true`（调用方回退旧行为），存量不足按实际划扣量返回。
   */
  /**
   * 军营/据点仓 → 军团随身粮划扣。
   * @param {boolean} [input.credit=true] - false = 纯划扣（扣仓不记随身粮，交付量由调用方
   *   统一入账）——补给扣缴顺序（据点→运输车→背包）走装配层 autoResupply 时必须传 false，
   *   否则日结会二次加随身粮（仓扣一次、随身粮加两次）。
   */
  deliverFromCamp({ armyId = null, amount = 0, credit = true } = {}) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const want = Math.max(0, Math.floor(num(amount, 0)));
    if (want <= 0) return { ok: true, armyId: army.id, campId: null, delivered: 0 };
    const bound = army.boundSettlement || null;
    let camp = null;
    // 补给顺序第一级：绑定的据点。营地直接按 id 命中；城池/关隘/要塞的军仓以
    // settlementId 记录在 camp 上（registerCamp 的 settlementId 可选），或该据点同名营地。
    if (bound) {
      for (const candidate of this.camps.values()) {
        const matchesBound = bound.kind === 'camp'
          ? candidate.campId === bound.id
          : (candidate.settlementId != null && String(candidate.settlementId) === bound.id);
        if (!matchesBound) continue;
        if (!camp || num(candidate.stock?.food, 0) > num(camp.stock?.food, 0)) camp = candidate;
      }
    }
    // 未绑定或绑定据点无仓：回退该军团名下军营（既有行为）
    if (!camp) {
      for (const candidate of this.camps.values()) {
        if (candidate?.ownerArmyId == null || String(candidate.ownerArmyId) !== String(army.id)) continue;
        // 多座军营时优先存量多的
        if (!camp || num(candidate.stock?.food, 0) > num(camp.stock?.food, 0)) camp = candidate;
      }
    }
    if (!camp) return { ok: true, armyId: army.id, campId: null, delivered: 0, noCamp: true };
    const available = Math.max(0, Math.floor(num(camp.stock?.food, 0)));
    const delivered = Math.min(want, available);
    if (delivered <= 0) return { ok: true, armyId: army.id, campId: camp.campId, delivered: 0 };
    camp.stock.food = num(camp.stock.food, 0) - delivered;
    if (credit !== false) {
      army.supply.food = Math.min(army.supply.cap, num(army.supply.food, 0) + delivered);
    }
    return { ok: true, armyId: army.id, campId: camp.campId, delivered };
  }

  /** 外部来源 → 军营（粮道二期 A，幂等 operationId）：不扣军团随身粮，来源划扣由调用方负责。 */
  addCampStock({ campId = null, entries = null, operationId = null } = {}) {
    const camp = this.camps.get(String(campId || ''));
    if (!camp) return { ok: false, code: 'unknownCamp', campId };
    const items = this._normalizeEntries(entries);
    if (!items) return { ok: false, code: 'entriesRequired' };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey, entries: items };
    }
    let total = this._stockUsedForCapacity(camp.stock);
    for (const [resource, value] of Object.entries(items)) {
      if (this._isUncappedStockResource(resource)) continue;
      if (total + value > camp.capacity) return { ok: false, code: 'campCapacityExceeded', capacity: camp.capacity };
      total += value;
    }
    for (const [resource, value] of Object.entries(items)) {
      camp.stock[resource] = num(camp.stock[resource], 0) + value;
    }
    if (operationKey) this.appliedOperations.add(operationKey);
    return { ok: true, campId: camp.campId, entries: items };
  }

  /** 仓 → 外部（押运闭环，幂等 operationId）：直接划扣库存，不经过军团随身粮。 */
  takeFromCamp({ campId = null, entries = null, operationId = null } = {}) {
    const camp = this.camps.get(String(campId || ''));
    if (!camp) return { ok: false, code: 'unknownCamp', campId };
    const items = this._normalizeEntries(entries);
    if (!items) return { ok: false, code: 'entriesRequired' };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey, delivered: { ...items } };
    }
    for (const [resource, value] of Object.entries(items)) {
      if (num(camp.stock[resource], 0) < value) {
        return { ok: false, code: 'insufficientCampStock', resource, required: value, available: num(camp.stock[resource], 0) };
      }
    }
    for (const [resource, value] of Object.entries(items)) {
      camp.stock[resource] = num(camp.stock[resource], 0) - value;
    }
    if (operationKey) this.appliedOperations.add(operationKey);
    return { ok: true, campId: camp.campId, delivered: items };
  }

  /**
   * 战争物资核销预演：营地仓优先，食物缺口再走军团随身粮（不写任何状态）。
   * 非食物资源只认营地仓——军团随身粮只记 food，避免凭空增减。
   */
  previewConsume({ campId = null, armyId = null, entries = null } = {}) {
    const items = this._normalizeResourceEntries(entries);
    if (!items) return { ok: false, code: 'entriesRequired' };
    const camp = campId != null ? this.camps.get(String(campId)) : null;
    const army = armyId != null ? this.armies.get(String(armyId)) : null;
    const fromCamp = {};
    const fromArmy = {};
    const missing = {};
    for (const [resource, value] of Object.entries(items)) {
      let remaining = value;
      const campAvailable = camp ? Math.max(0, num(camp.stock?.[resource], 0)) : 0;
      const campTake = Math.min(campAvailable, remaining);
      if (campTake > 0) { fromCamp[resource] = campTake; remaining -= campTake; }
      if (remaining > 0 && resource === 'food' && army) {
        const armyTake = Math.min(Math.max(0, num(army.supply?.food, 0)), remaining);
        if (armyTake > 0) { fromArmy[resource] = armyTake; remaining -= armyTake; }
      }
      if (remaining > 0) missing[resource] = remaining;
    }
    if (Object.keys(missing).length > 0) {
      return { ok: false, code: 'insufficientStock', campId: camp?.campId || null, armyId: army?.id || null, entries: items, missing, fromCamp, fromArmy };
    }
    return { ok: true, campId: camp?.campId || null, armyId: army?.id || null, entries: items, fromCamp, fromArmy };
  }

  /** 战争物资核销（幂等 operationId）：同一份物资只从营地仓/军团粮这一本账扣。 */
  consume({ campId = null, armyId = null, entries = null, operationId = null } = {}) {
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey };
    }
    const plan = this.previewConsume({ campId, armyId, entries });
    if (!plan.ok) return plan;
    const camp = plan.campId != null ? this.camps.get(String(plan.campId)) : null;
    const army = plan.armyId != null ? this.armies.get(String(plan.armyId)) : null;
    if (camp) {
      for (const [resource, value] of Object.entries(plan.fromCamp)) {
        camp.stock[resource] = Math.max(0, num(camp.stock[resource], 0) - value);
      }
    }
    if (army) {
      for (const [resource, value] of Object.entries(plan.fromArmy)) {
        if (resource === 'food') army.supply.food = Math.max(0, num(army.supply.food, 0) - value);
      }
    }
    if (operationKey) this.appliedOperations.add(operationKey);
    this._emit('logistics.consumed', {
      campId: plan.campId, armyId: plan.armyId, entries: plan.entries,
      fromCamp: plan.fromCamp, fromArmy: plan.fromArmy
    });
    return { ok: true, campId: plan.campId, armyId: plan.armyId, entries: plan.entries, fromCamp: plan.fromCamp, fromArmy: plan.fromArmy };
  }

  // ─── 序列化 ────────────────────────────────────────────

  serialize() {
    return {
      schemaVersion: 1,
      armies: [...this.armies.values()].map(army => clone(army)),
      camps: [...this.camps.values()].map(camp => clone(camp)),
      fields: [...this.fields.values()].map(field => clone(field)),
      supplyBalance: { ...this.supplyBalance },
      scatteredPool: clone(this.scatteredPool),
      appliedOperations: [...this.appliedOperations].slice(-500)
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false, code: 'invalidSnapshot' };
    this.armies.clear();
    this.camps.clear();
    this.fields.clear();
    this.scatteredPool = [];
    this.appliedOperations.clear();
    const balance = snapshot.supplyBalance && typeof snapshot.supplyBalance === 'object' ? snapshot.supplyBalance : null;
    this.supplyBalance = {
      day: balance?.day != null ? Math.floor(num(balance.day, 0)) : null,
      produced: Math.max(0, num(balance?.produced, 0)),
      consumed: Math.max(0, num(balance?.consumed, 0)),
      spoiled: Math.max(0, num(balance?.spoiled, 0)),
      destroyed: Math.max(0, num(balance?.destroyed, 0)),
      transferred: Math.max(0, num(balance?.transferred, 0))
    };
    for (const army of Array.isArray(snapshot.armies) ? snapshot.armies : []) {
      if (army?.id != null) this.registerArmy(army);
    }
    for (const camp of Array.isArray(snapshot.camps) ? snapshot.camps : []) {
      if (camp?.campId != null) {
        const positionX = num(camp.position?.x, NaN);
        const positionY = num(camp.position?.y, NaN);
        const entryX = num(camp.entryPosition?.x, NaN);
        const entryY = num(camp.entryPosition?.y, NaN);
        this.camps.set(String(camp.campId), {
          campId: String(camp.campId),
          level: Math.max(1, Math.floor(num(camp.level, 1))),
          capacity: Math.max(0, num(camp.capacity, this.config.campStorage.base)),
          baseCapacity: camp.baseCapacity != null ? Math.max(0, Math.floor(num(camp.baseCapacity, 0))) : null,
          extraCapacity: Math.max(0, Math.floor(num(camp.extraCapacity, 0))),
          garrisonCapacity: Math.max(0, Math.floor(num(camp.garrisonCapacity, 0))),
          stock: { ...(camp.stock || {}) },
          ownerArmyId: camp.ownerArmyId != null ? String(camp.ownerArmyId) : null,
          ownerFactionId: camp.ownerFactionId != null ? String(camp.ownerFactionId) : null,
          position: Number.isFinite(positionX) && Number.isFinite(positionY)
            ? { x: positionX, y: positionY }
            : null,
          sceneId: camp.sceneId != null ? String(camp.sceneId) : null,
          settlementId: camp.settlementId != null ? String(camp.settlementId) : null,
          entryPosition: Number.isFinite(entryX) && Number.isFinite(entryY)
            ? { x: entryX, y: entryY }
            : null,
          spoiledDay: camp.spoiledDay != null ? Math.floor(num(camp.spoiledDay, 0)) : null,
          upkeepSettledDay: camp.upkeepSettledDay != null ? Math.floor(num(camp.upkeepSettledDay, 0)) : null
        });
      }
    }
    for (const field of Array.isArray(snapshot.fields) ? snapshot.fields : []) {
      if (field?.fieldId != null) {
        this.fields.set(String(field.fieldId), {
          fieldId: String(field.fieldId),
          name: field.name != null ? String(field.name) : String(field.fieldId),
          ownerFactionId: field.ownerFactionId != null ? String(field.ownerFactionId) : null,
          dailyYield: Math.max(0, Math.floor(num(field.dailyYield, 0))),
          targetCampId: field.targetCampId != null ? String(field.targetCampId) : null,
          burntUntilDay: field.burntUntilDay != null ? Math.max(0, Math.floor(num(field.burntUntilDay, 0))) : null,
          settledDay: field.settledDay != null ? Math.floor(num(field.settledDay, 0)) : null
        });
      }
    }
    this.scatteredPool = Array.isArray(snapshot.scatteredPool) ? clone(snapshot.scatteredPool) : [];
    for (const key of Array.isArray(snapshot.appliedOperations) ? snapshot.appliedOperations : []) {
      this.appliedOperations.add(String(key));
    }
    return { ok: true, armies: this.armies.size, camps: this.camps.size };
  }

  _normalizeEntries(entries) {
    if (!entries || typeof entries !== 'object') return null;
    const next = {};
    for (const [resource, value] of Object.entries(entries)) {
      const parsed = Math.floor(num(value, 0));
      if (parsed <= 0) continue;
      next[resource] = parsed;
    }
    return Object.keys(next).length > 0 ? next : null;
  }

  _isUncappedStockResource(resource) {
    return (this.config.uncappedStockResources || []).includes(resource);
  }

  _stockUsedForCapacity(stock) {
    let total = 0;
    for (const [key, value] of Object.entries(stock || {})) {
      if (this._isUncappedStockResource(key)) continue;
      total += num(value, 0);
    }
    return total;
  }

  /** 把 `resource.food` 等物品 ID 归一成营地仓/军团粮的资源键。 */
  _normalizeResourceEntries(entries) {
    if (!entries || typeof entries !== 'object') return null;
    const next = {};
    for (const [key, value] of Object.entries(entries)) {
      const matched = /^resource\.([a-z_]+)$/i.exec(String(key));
      const resource = matched ? matched[1].toLowerCase() : String(key);
      const parsed = Math.floor(num(value, 0));
      if (parsed <= 0) continue;
      next[resource] = (next[resource] || 0) + parsed;
    }
    return Object.keys(next).length > 0 ? next : null;
  }

  _emit(event, payload) {
    if (!this.onEvent) return;
    try {
      this.onEvent(event, payload);
    } catch (error) {
      // 事件消费方异常不影响粮草结算
    }
  }
}

export default FoodLedgerSystem;
