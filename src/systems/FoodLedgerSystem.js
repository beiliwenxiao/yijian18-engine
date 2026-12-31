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

import { apportionRoster, normalizeFollowScale as normalizeFollowScaleKey } from './FollowScaleSystem.js';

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
  /** 通用仓数字池规格（木/铁/散粮共用容积，与专用粮仓分离；大储粮由 granaries 粮仓建筑承担） */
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
  /** 仓储损耗（20 文档 §4.3 仓容比例口径）：≤midThresholdRatio(半仓) 只吃 baseRate(0.05%/日)，超半仓段追加 extraRate(合计0.2%/日)，保留3位小数 */
  campSpoil: Object.freeze({ baseRate: 0.0005, midThresholdRatio: 0.5, extraRate: 0.0015 }),
  /** 专用粮仓建筑（只存粮、按斗数不按格子；容量仅由本座粮仓等级决定、不设封顶；支持原位升级与新增） */
  granary: Object.freeze({
    levelCapacities: Object.freeze({ 1: 6000, 2: 12000, 3: 30000 }), // 10车 / 20车 / 50车（1车 = 600斗）
    fallbackStep: 12000, // 超出表外等级后每级递增斗数（无封顶）
    forageCapRatio: 0.5, // 粮仓独立草料额度比例（不挤占粮食容量；L1 可存 6000 粮 + 3000 草）
    officialSlotsPerCity: 4, // 城池固定官仓槽位数（可在槽位内增建、对已有官仓原位升级）
    officialInitialCount: 3, // 城池开局自带官仓座数
    officialGranaryLevel: 2, // 城池开局官仓等级（L2=12000/座，3座总粮容36000，够放初始储备且不过半仓）
    upgradeCosts: Object.freeze({
      2: Object.freeze([{ itemId: 'resource.wood', quantity: 120 }, { itemId: 'resource.iron', quantity: 20 }]),
      3: Object.freeze([{ itemId: 'resource.wood', quantity: 300 }, { itemId: 'resource.iron', quantity: 40 }])
    })
  }),
  /** 农时季收（模块 21）：三个月一季（月30日、季90日），一年仅春秋两收；平时累长势，收获窗口集中入粮仓 */
  agriculture: Object.freeze({
    seasonal: true,
    seedInitialCityReserve: false, // 默认不强制灌储备（避免测试夹具失真）；生产 game.project.json 开启为 true 使现有城池充足
    daysPerMonth: 30,
    monthsPerSeason: 3,
    startCalendarDay: 91, // storyState.day=1 对应历法第 91 日（孟夏初一，春收刚毕）
    springHarvest: Object.freeze({ fromDay: 75, toDay: 90 }),   // 季春第15~30日
    autumnHarvest: Object.freeze({ fromDay: 225, toDay: 240 }), // 仲秋第15~30日
    defaultHarvestYield: 9000,      // 农田单季基准产粮（斗；配置 site.harvestYield / field.harvestYield 可覆盖）
    growthPerDay: 0.03,             // 非烧伤期每日长势恢复（约 33 日从 0 长满）
    initialReserveDays: 90,         // 城池初始粮仓储备天数（按人口日耗折算）
    razeGrowthLoss: 0.4             // 烧田直接损毁本季长势
  }),
  /** 行军疲劳（模块 21）：<100 人小股部队豁免；行军不直接扣天数，疲劳掉士气后靠扎营休息推日恢复 */
  marchFatigue: Object.freeze({
    minTroops: 100,
    distancePerStage: 1200, // 每连续行军 1200 世界距离为一段疲劳
    moraleDrainPerStage: 2,
    campRestExtraMorale: 5
  }),
  /** 野外资源跨日再生（模块 21）：跨日（过夜）才判定，按日期差与配额恢复，不按过夜次数刷 */
  resourceRegrow: Object.freeze({
    enabled: true,
    gameRegrowDays: 4,
    herdCaps: Object.freeze({ large: 64, medium: 36, small: 18 }),
    herdBatchSize: Object.freeze({ large: 4, medium: 3, small: 2 }),
    gameMigrateDays: 12,
    plantRegrowDays: 12,
    mineralMonthlyRegenRatio: 0.35,
    mineralMonthlyRegenMin: 10,
    sleepAllowedPeriods: Object.freeze(['dusk', 'night', 'lateNight'])
  }),
  horseForage: Object.freeze({ perHorsePerDay: 2 }),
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
    granary: {
      ...DEFAULT_LOGISTICS_CONFIG.granary,
      ...(source.granary || {}),
      levelCapacities: {
        ...DEFAULT_LOGISTICS_CONFIG.granary.levelCapacities,
        ...(source.granary?.levelCapacities || {})
      },
      upgradeCosts: {
        ...DEFAULT_LOGISTICS_CONFIG.granary.upgradeCosts,
        ...(source.granary?.upgradeCosts || {})
      }
    },
    agriculture: {
      ...DEFAULT_LOGISTICS_CONFIG.agriculture,
      ...(source.agriculture || {}),
      springHarvest: { ...DEFAULT_LOGISTICS_CONFIG.agriculture.springHarvest, ...(source.agriculture?.springHarvest || {}) },
      autumnHarvest: { ...DEFAULT_LOGISTICS_CONFIG.agriculture.autumnHarvest, ...(source.agriculture?.autumnHarvest || {}) }
    },
    marchFatigue: { ...DEFAULT_LOGISTICS_CONFIG.marchFatigue, ...(source.marchFatigue || {}) },
    resourceRegrow: {
      ...DEFAULT_LOGISTICS_CONFIG.resourceRegrow,
      ...(source.resourceRegrow || {}),
      herdCaps: { ...DEFAULT_LOGISTICS_CONFIG.resourceRegrow.herdCaps, ...(source.resourceRegrow?.herdCaps || {}) },
      herdBatchSize: { ...DEFAULT_LOGISTICS_CONFIG.resourceRegrow.herdBatchSize, ...(source.resourceRegrow?.herdBatchSize || {}) }
    },
    horseForage: { ...DEFAULT_LOGISTICS_CONFIG.horseForage, ...(source.horseForage || {}) },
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

/** 历法日换算：day=1 对应 startCalendarDay（默认 91 = 孟夏初一，春收刚结束）。 */
export function toCalendarDay(day, config = DEFAULT_LOGISTICS_CONFIG) {
  const agri = config.agriculture || DEFAULT_LOGISTICS_CONFIG.agriculture;
  return Math.max(1, Math.floor(num(day, 1))) - 1 + Math.max(1, Math.floor(num(agri.startCalendarDay, 91)));
}

/** 历法日所在季节月份描述（供 UI 展示「夏 · 四月十二」式按日文案）。 */
export function describeCalendarDay(calendarDay, config = DEFAULT_LOGISTICS_CONFIG) {
  const agri = config.agriculture || DEFAULT_LOGISTICS_CONFIG.agriculture;
  const dpm = Math.max(1, Math.floor(num(agri.daysPerMonth, 30)));
  const mps = Math.max(1, Math.floor(num(agri.monthsPerSeason, 3)));
  const spm = dpm * mps;
  const cd = Math.max(1, Math.floor(num(calendarDay, 1)));
  const year = Math.floor((cd - 1) / (spm * 4)) + 1;
  const inYear = ((cd - 1) % (spm * 4)) + 1;
  const seasonIdx = Math.floor((inYear - 1) / spm); // 0春 1夏 2秋 3冬
  const month = Math.floor((inYear - 1) / dpm) + 1; // 年内第几月 1~12
  const dayOfMonth = ((inYear - 1) % dpm) + 1;
  const seasonNames = ['春', '夏', '秋', '冬'];
  return { year, season: seasonNames[seasonIdx], seasonIndex: seasonIdx, month, day: dayOfMonth, label: `${seasonNames[seasonIdx]} · ${month}月${dayOfMonth}日` };
}

/** 若日历日处于收获窗口，返回 { key, kind, fromDay, toDay }；否则返回 null。 */
export function resolveHarvestWindow(calendarDay, config = DEFAULT_LOGISTICS_CONFIG) {
  const agri = config.agriculture || DEFAULT_LOGISTICS_CONFIG.agriculture;
  const dpm = Math.max(1, Math.floor(num(agri.daysPerMonth, 30)));
  const mps = Math.max(1, Math.floor(num(agri.monthsPerSeason, 3)));
  const yearLength = dpm * mps * 4;
  const cd = Math.max(1, Math.floor(num(calendarDay, 1)));
  const yearIndex = Math.floor((cd - 1) / yearLength);
  const cycleDay = ((cd - 1) % yearLength) + 1;
  const sp = agri.springHarvest || { fromDay: 75, toDay: 90 };
  const au = agri.autumnHarvest || { fromDay: 225, toDay: 240 };
  if (cycleDay >= num(sp.fromDay, 75) && cycleDay <= num(sp.toDay, 90)) {
    return { key: `${yearIndex}:spring`, kind: 'spring', fromDay: num(sp.fromDay, 75), toDay: num(sp.toDay, 90) };
  }
  if (cycleDay >= num(au.fromDay, 225) && cycleDay <= num(au.toDay, 240)) {
    return { key: `${yearIndex}:autumn`, kind: 'autumn', fromDay: num(au.fromDay, 225), toDay: num(au.toDay, 240) };
  }
  return null;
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
  constructor({ config = null, armies = [], now = null, getDay = null, rng = null, autoResupply = null, resolveFieldOwner = null, resolveYieldScale = null, resolveForageSource = null, consumeGranaryCosts = null, getPrisonerFood = null, supplyChain = null, resolveArmyHorses = null, syncCityFoodMirror = null, onEvent = null } = {}) {
    this.config = mergeConfig(config);
    this.now = typeof now === 'function' ? now : (() => Date.now());
    this.getDay = typeof getDay === 'function' ? getDay : (() => 1);
    this.rng = typeof rng === 'function' ? rng : (() => Math.random());
    this.autoResupply = typeof autoResupply === 'function' ? autoResupply : null;
    this.resolveFieldOwner = typeof resolveFieldOwner === 'function' ? resolveFieldOwner : null;
    this.resolveYieldScale = typeof resolveYieldScale === 'function' ? resolveYieldScale : null;
    this.resolveForageSource = typeof resolveForageSource === 'function' ? resolveForageSource : null;
    /** 粮仓升级材料原子扣除回调 ({campId, costs, operationId, day}) => boolean；未注入拒绝升级（防白嫖） */
    this.consumeGranaryCosts = typeof consumeGranaryCosts === 'function' ? consumeGranaryCosts : null;
    /** 随军俘虏额外日耗：({armyId, troops}) => number；城市监狱中的俘虏返回 0。 */
    this.getPrisonerFood = typeof getPrisonerFood === 'function' ? getPrisonerFood : null;
    /** 统一物资折算链（模块 21）：{ consume({armyId, kind, amount, reason}) => {consumed}, query({armyId, kind}) => {available} }；注入后军团日耗与草料按链真实扣减，不凭空产粮 */
    this.supplyChain = supplyChain || null;
    /** 马匹数解析：({armyId, army}) => number（挽马 + 骑兵战马）；未注入时按 roster.cavalry 计 */
    this.resolveArmyHorses = typeof resolveArmyHorses === 'function' ? resolveArmyHorses : null;
    /** 城池粮仓只读镜像回写：({cityId, food}) => void（写 city.resources.food = 粮仓总数值，不另存粮） */
    this.syncCityFoodMirror = typeof syncCityFoodMirror === 'function' ? syncCityFoodMirror : null;
    /** 宿主官仓槽位元数据：hostId → { slots } */
    this.hostGranaryMeta = new Map();
    /** 随行规模档位（默认全军）：持久化于 storyState 与本账本 */
    this.playerFollowScale = 'all';
    /** 营地/城池留守兵（纯数值，无格子）：hostId → { hostId, hostKind, count, roster, morale, shortDays, settledDay }；严格按断粮规则日结 */
    this.playerGarrisons = new Map();
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;
    /** @type {Map<string, Object>} armyId → ArmyState（只读写 supply/morale/manpower） */
    this.armies = new Map();
    /** @type {Map<string, Object>} campId → { campId, level, stock:{food,...} }（通用数字资源池；其中的 food 视为营地散粮） */
    this.camps = new Map();
    /** @type {Map<string, Object>} granaryId → 专用粮仓 { id, campId, level, capacity, food, siteId, spoiledDay }（只存粮、按斗数、容量随等级不封顶） */
    this.granaries = new Map();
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
        starved: supply.starved === true || existing.supply?.starved === true,
        forageShortStreak: Math.max(0, Math.floor(num(supply.forageShortStreak, num(existing.supply?.forageShortStreak, 0))))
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

  /** 可支撑天数（UI 粮条用；接入折算链时按链上可用粮计）。 */
  queryDays(armyId) {
    const army = this.armies.get(String(armyId || ''));
    if (!army) return { ok: false, code: 'unknownArmy', armyId };
    const upkeep = computeDailyUpkeep(army.roster, this.config);
    let food = num(army.supply.food, 0);
    if (this.supplyChain) {
      const q = this.supplyChain.query({ armyId: army.id, kind: 'food' });
      if (q && Number.isFinite(Number(q.available))) food = num(q.available, 0);
    }
    const days = upkeep > 0 ? food / upkeep : Infinity;
    return { ok: true, armyId: String(armyId), upkeep, food, days, state: army.supply.state };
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
      let fromBag = 0;
      let chainEaten = 0;
      let chainAvailableAfter = null;
      let forageResult = null;
      let spoil = 0;
      if (this.supplyChain) {
        // 模块 21：军团日耗按统一折算链（仓→通用仓→车→背包）真实扣减，不凭空产粮；随身粮袋仅存零头
        const bagBefore = Math.max(0, num(supply.food, 0));
        fromBag = Math.min(bagBefore, upkeep);
        const wantChain = Math.max(0, Math.round((upkeep - fromBag) * 1000) / 1000);
        const chainRes = wantChain > 0
          ? this.supplyChain.consume({ armyId: army.id, kind: 'food', amount: wantChain, reason: 'upkeep' })
          : { consumed: 0, drawn: 0 };
        chainEaten = Math.min(wantChain, Math.max(0, num(chainRes?.consumed, 0)));
        delivered = chainEaten;
        const changeBack = Math.max(0, num(chainRes?.drawn, 0) - chainEaten);
        supply.food = Math.round((bagBefore - fromBag + changeBack) * 1000) / 1000;
        try {
          const q = this.supplyChain.query({ armyId: army.id, kind: 'food' });
          chainAvailableAfter = q ? num(q.available, 0) + num(supply.food, 0) : num(supply.food, 0);
        } catch (_) {
          chainAvailableAfter = num(supply.food, 0);
        }

        // 马匹草料日耗（每匹马每日 perHorsePerDay 束，走草料链折算）
        const horseCfg = this.config.horseForage || {};
        const perHorse = Math.max(0, num(horseCfg.perHorsePerDay, 2));
        const cavalryFallback = normalizeRoster(army.roster)
          .filter(e => resolveUnitCategory(e.unitType, this.config) === 'cavalry')
          .reduce((s, e) => s + e.count, 0);
        const horses = Math.max(0, Math.floor(num(this.resolveArmyHorses ? this.resolveArmyHorses({ armyId: army.id, army }) : cavalryFallback, 0)));
        const forageDemand = horses * perHorse;
        if (forageDemand > 0) {
          const fRes = this.supplyChain.consume({ armyId: army.id, kind: 'forage', amount: forageDemand, reason: 'horseForage' });
          const fConsumed = Math.min(forageDemand, Math.max(0, num(fRes?.consumed, 0)));
          const fShort = Math.max(0, forageDemand - fConsumed);
          const prevShortStreak = Math.max(0, Math.floor(num(supply.forageShortStreak, 0)));
          supply.forageShortStreak = fShort > 0 ? prevShortStreak + 1 : 0;
          forageResult = { horses, demand: forageDemand, consumed: fConsumed, shortage: fShort, shortStreak: supply.forageShortStreak };
          if (fShort > 0) {
            events.push({ event: 'army.forageShort', armyId: army.id, horses, shortage: fShort, shortStreak: supply.forageShortStreak, day: currentDay });
            if (supply.forageShortStreak >= Math.max(1, Math.floor(num(horseCfg.shortDays, 2)))) {
              supply.forageShortStreak = 0;
              events.push({ event: 'army.horseLost', armyId: army.id, count: 1, day: currentDay });
            }
          }
        }
      } else {
        if (supply.autoResupply && this.autoResupply) {
          try {
            delivered = Math.max(0, Math.round(num(this.autoResupply(army.id, upkeep), 0)));
          } catch (error) {
            delivered = 0;
          }
          supply.food = Math.min(supply.cap, supply.food + delivered);
          if (delivered > 0) this.supplyBalance.transferred += delivered;
        }
        // 仓储自然损耗（斗口径保留 3 位小数，防小库存每次向下取整归零导致永不损耗）
        spoil = Math.round(num(supply.food, 0) * Math.max(0, num(this.config.storageSpoilPerDay, 0)) * 1000) / 1000;
        if (spoil > 0) supply.food = Math.max(0, supply.food - spoil);
        this.supplyBalance.spoiled += spoil;
      }

      // 日耗 + 状态
      const food = this.supplyChain ? (fromBag + chainEaten) : num(supply.food, 0);
      let state = SUPPLY_STATES.NORMAL;
      let moraleDelta = 0;
      let combatPowerMultiplier = 1;
      let desertionRate = 0;
      let lost = 0;
      if (food >= upkeep && upkeep > 0) {
        if (!this.supplyChain) supply.food = food - upkeep;
        supply.emptyDays = 0;
        state = SUPPLY_STATES.NORMAL;
      } else if (food > 0 && food < upkeep) {
        if (!this.supplyChain) supply.food = 0;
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
      const eaten = this.supplyChain ? Math.round(food * 1000) / 1000 : Math.max(0, food - num(supply.food, 0));
      if (eaten > 0) this.supplyBalance.consumed += eaten;
      if (state === SUPPLY_STATES.NORMAL) {
        const base = num(this.config.moraleBase, 80);
        const recover = Math.max(0, num(this.config.moraleRecoverPerDay, 5));
        if (army.morale < base) moraleDelta += Math.min(recover, base - army.morale);
      }
      army.morale = clamp(army.morale + moraleDelta, 0, 100);
      supply.state = state;
      supply.starved = state === SUPPLY_STATES.EMPTY || state === SUPPLY_STATES.COLLAPSE;
      const foodForDays = this.supplyChain ? num(chainAvailableAfter, 0) : num(supply.food, 0);
      supply.days = upkeep > 0 ? Math.round((foodForDays / upkeep) * 10) / 10 : null;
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
        forage: forageResult,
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
    const campGarrisons = this._settlePlayerGarrisons(currentDay);
    return { ok: true, day: currentDay, armies: results, events, campUpkeep, campGarrisons };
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
    const foodPerLevel = Math.max(0, num(cfg.foodPerLevel, 1));
    const foodPerGarrison100 = Math.max(0, num(cfg.foodPerGarrison100, 1));
    const results = [];
    for (const camp of this.camps.values()) {
      if (camp.upkeepSettledDay != null && Math.floor(num(camp.upkeepSettledDay, 0)) >= currentDay) continue;
      if (camp.ownerFactionId !== 'player' && camp.ownerArmyId == null) continue;
      camp.upkeepSettledDay = currentDay;
      const level = Math.max(1, Math.floor(num(camp.level, 1)));
      const garrison = Math.max(0, Math.floor(num(camp.garrisonCapacity, 0)));
      const due = Math.max(level * foodPerLevel, Math.floor(garrison / 100) * foodPerGarrison100);
      if (due <= 0) continue;
      const before = this._hostGranaryFoodTotal(camp.campId);
      const paid = this._drawHostGranaryFood(camp.campId, due);
      const short = Math.max(0, due - paid);
      if (paid > 0) this.supplyBalance.consumed += paid;
      results.push({ campId: camp.campId, day: currentDay, due, paid, short, stockAfter: this._hostGranaryFoodTotal(camp.campId) });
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
    const bagBefore = Math.max(0, Math.floor(num(army.supply.food, 0)));
    const wantExtra = days > 0 && foodScale > 1 ? Math.max(0, Math.round(upkeep * (foodScale - 1) * days)) : 0;
    let extraFood = 0;
    if (wantExtra > 0 && this.supplyChain) {
      const fromBag = Math.min(bagBefore, wantExtra);
      army.supply.food = Math.max(0, num(army.supply.food, 0) - fromBag);
      const res = this.supplyChain.consume({ armyId: army.id, kind: 'food', amount: wantExtra - fromBag, reason: 'marchCost' });
      const chainUsed = Math.min(wantExtra - fromBag, Math.max(0, num(res?.consumed, 0)));
      const changeBack = Math.max(0, num(res?.drawn, 0) - chainUsed);
      army.supply.food = Math.round((num(army.supply.food, 0) + changeBack) * 1000) / 1000;
      extraFood = Math.round((fromBag + chainUsed) * 1000) / 1000;
      if (extraFood > 0) this.supplyBalance.consumed += extraFood;
    } else {
      extraFood = Math.min(wantExtra, bagBefore);
      if (extraFood > 0) {
        army.supply.food = Math.max(0, num(army.supply.food, 0) - extraFood);
        this.supplyBalance.consumed += extraFood;
      }
    }
    if (extraFood > 0) this._ensureBalanceDay(day);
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

  registerField({ fieldId = null, name = null, ownerFactionId = null, dailyYield = 0, harvestYield = null, targetCampId = null, burntUntilDay = null } = {}) {
    const id = fieldId != null ? String(fieldId) : null;
    if (!id) return { ok: false, code: 'fieldIdRequired' };
    const existing = this.fields.get(id) || {};
    const agri = this.config.agriculture || DEFAULT_LOGISTICS_CONFIG.agriculture;
    const merged = {
      fieldId: id,
      name: name != null ? String(name) : (existing.name || id),
      ownerFactionId: ownerFactionId != null ? String(ownerFactionId) : (existing.ownerFactionId || null),
      dailyYield: Math.max(0, Math.floor(num(dailyYield, existing.dailyYield ?? 0))),
      harvestYield: Math.max(0, Math.floor(num(harvestYield, existing.harvestYield ?? agri.defaultHarvestYield ?? 9000))),
      growth: clamp(num(existing.growth, 1), 0, 1),
      lastHarvestKey: existing.lastHarvestKey ?? null,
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
   * 毁田（模块 21 季收口径）：直接损毁本季长势（razeGrowthLoss）并在短时烧伤期内停止长势恢复，
   * 可在收获窗口前毁掉敌军一季秋收。幂等 operationId。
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
    const agri = this.config.agriculture || {};
    if (agri.seasonal !== false) {
      const loss = Math.max(0, num(agri.razeGrowthLoss, 0.4));
      field.growth = Math.max(0, Math.round((num(field.growth, 1) - loss) * 10000) / 10000);
    }
    if (operationKey) this.appliedOperations.add(operationKey);
    const payload = { fieldId: field.fieldId, day: currentDay, burntUntilDay: field.burntUntilDay, durationDays: duration, growth: field.growth };
    this._emit('army.fieldRazed', payload);
    return { ok: true, ...payload };
  }

  /**
   * 农时季收日结（模块 21）：平时只累积长势，进入春/秋收获窗口且本窗口未收过时一次性入目标粮仓。
   * 非季收模式（agriculture.seasonal=false）回退旧每日产量口径，便于独立测试。
   */
  settleFields({ day = null } = {}) {
    const currentDay = Math.max(1, Math.floor(num(day, this.getDay())));
    this._ensureBalanceDay(currentDay);
    const agri = this.config.agriculture || {};
    const seasonal = agri.seasonal !== false;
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

      if (seasonal) {
        const windowInfo = resolveHarvestWindow(toCalendarDay(currentDay, this.config), this.config);
        // 平时累积长势（烧伤期不长），每个收获窗口最多收一次
        // 灌溉加成（可选回调注入：水渠灌溉范围内长势恢复与季收产量提升；未注入时加成 0 零回归）
        const irrigation = typeof this.resolveFieldIrrigation === 'function'
          ? (this.resolveFieldIrrigation(field) || null)
          : null;
        if (!burnt) {
          const growRate = num(agri.growthPerDay, 0.03) * (1 + Math.max(0, num(irrigation?.growthBonus, 0)));
          field.growth = Math.min(1, Math.round((num(field.growth, 1) + growRate) * 10000) / 10000);
        }
        if (!windowInfo || field.lastHarvestKey === windowInfo.key || activeOwner == null || burnt) {
          results.push({
            fieldId: field.fieldId, day: currentDay, ownerFactionId: activeOwner,
            targetCampId: field.targetCampId, yielded: 0, growth: field.growth,
            inHarvestWindow: !!windowInfo, burnt,
            irrigated: Boolean(irrigation),
            code: activeOwner == null ? 'noOwner' : (burnt ? 'burnt' : (!windowInfo ? 'growing' : 'alreadyHarvested'))
          });
          continue;
        }
        const irrYieldScale = 1 + Math.max(0, num(irrigation?.yieldBonus, 0));
        const yieldBase = Math.max(0, Math.floor(num(field.harvestYield, agri.defaultHarvestYield ?? 9000) * num(field.growth, 1) * this._yieldScale(currentDay) * irrYieldScale));
        const put = this.storeHostGranaryFood(String(field.targetCampId), yieldBase);
        let overflowLeft = Math.max(0, Math.floor(num(put.overflow, 0)));
        let overflowStored = 0;
        // 粮仓满仓溢出可选兜底（如转存随行运粮车货舱），回调返回成功转存斗数
        if (overflowLeft > 0 && typeof this.onHarvestOverflow === 'function') {
          overflowStored = Math.max(0, Math.min(overflowLeft, Math.floor(num(this.onHarvestOverflow(field, overflowLeft), 0) || 0)));
          overflowLeft = Math.max(0, overflowLeft - overflowStored);
        }
        const yielded = put.stored + overflowStored;
        if (yielded > 0) {
          field.lastHarvestKey = windowInfo.key;
          field.growth = 0; // 收完重长下一季
          this.supplyBalance.produced += yielded;
        }
        if (overflowLeft > 0) {
          this.supplyBalance.destroyed += overflowLeft;
          this._emit('granary.harvestOverflow', { hostId: String(field.targetCampId), overflow: overflowLeft, day: currentDay });
        }
        const payload = {
          fieldId: field.fieldId, day: currentDay, ownerFactionId: activeOwner, harvest: windowInfo.kind,
          targetCampId: field.targetCampId, yielded, overflow: overflowLeft, growth: field.growth,
          irrigated: Boolean(irrigation),
          capacityFull: overflowLeft > 0
        };
        if (yielded > 0) this._emit('army.fieldHarvest', payload);
        results.push(payload);
        continue;
      }

      const camp = field.targetCampId != null ? this.camps.get(String(field.targetCampId)) : null;
      if (activeOwner == null || burnt || !camp) {
        results.push({
          fieldId: field.fieldId, day: currentDay, ownerFactionId: activeOwner, burnt,
          targetCampId: field.targetCampId, yielded: 0,
          code: activeOwner == null ? 'noOwner' : (burnt ? 'burnt' : 'noCamp')
        });
        continue;
      }
      const yieldBase = Math.max(0, Math.floor(num(field.dailyYield, 0) * this._yieldScale(currentDay)));
      const put = this.storeHostGranaryFood(camp.campId, yieldBase);
      const yielded = put.stored;
      if (yielded > 0) this.supplyBalance.produced += yielded;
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
    const granaryResults = [];
    const cfg = this.config.campSpoil || {};
    const baseRate = Math.max(0, num(cfg.baseRate, 0.0005));
    const midThresholdRatio = clamp(num(cfg.midThresholdRatio, 0.5), 0, 1);
    const extraRate = Math.max(0, num(cfg.extraRate, 0.0015));
    const calcSpoil = (stock, capacity) => {
      const lowCap = Math.max(0, capacity) * midThresholdRatio;
      const excessMid = Math.max(0, stock - lowCap);
      return Math.round((stock * baseRate + excessMid * extraRate) * 1000) / 1000;
    };

    // 专用粮仓逐座按本座等级容量过半仓计损（镜像池不单独计损，损耗后统一刷镜像）
    const touchedHosts = new Set();
    for (const g of this.granaries.values()) {
      if (g.spoiledDay != null && Math.floor(num(g.spoiledDay, 0)) >= currentDay) continue;
      g.spoiledDay = currentDay;
      const stock = Math.max(0, num(g.food, 0));
      if (stock <= 0) continue;
      const spoiled = calcSpoil(stock, g.capacity);
      if (spoiled > 0) {
        g.food = Math.max(0, Math.round((stock - spoiled) * 1000) / 1000);
        this.supplyBalance.spoiled += spoiled;
        if (g.campId != null) touchedHosts.add(String(g.campId));
      }
      granaryResults.push({ granaryId: g.id, campId: g.campId, day: currentDay, stockBefore: stock, spoiled, stockAfter: g.food });
    }
    for (const hostId of touchedHosts) {
      this._syncHostFoodMirror(hostId);
      results.push({ campId: hostId, day: currentDay, stockAfter: this._hostGranaryFoodTotal(hostId) });
    }
    return { ok: true, day: currentDay, camps: results, granaries: granaryResults };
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
    const isNewCamp = !existing.campId;
    const mergedStock = { ...(existing.stock || {}) };
    for (const [resource, amount] of Object.entries(stock && typeof stock === 'object' ? stock : {})) {
      if (resource === 'food' && !isNewCamp) continue; // 粮仓为唯一存粮真源，镜像不接受外部重复覆盖
      mergedStock[resource] = Math.max(0, Math.floor(num(amount, 0)));
    }
    const initialFoodForGranary = isNewCamp ? Math.max(0, Math.floor(num(mergedStock.food, 0))) : 0;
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
    // 营地首次登记：预置一座基础营地粮仓（纯数值、非地图建筑），初始 stock.food 迁入粮仓，镜像回填
    if (this._hostGranaries(id).length === 0) {
      this.registerGranary({
        granaryId: `granary:camp:${id}:base`, campId: id, hostKind: 'camp',
        level: 1, food: initialFoodForGranary, siteId: null, builtin: true
      });
      if (mergedStock.forage) {
        this.storeHostGranaryForage(id, mergedStock.forage);
        mergedStock.forage = 0;
      }
    }
    this._syncHostFoodMirror(id);
    this.camps.get(id).stock = { ...mergedStock, food: this._hostGranaryFoodTotal(id) };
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
  // ─── 专用粮仓（只存粮、按斗数容量；等级定容量不封顶；新建在空位、升级在原粮仓） ───

  _granaryCapacityForLevel(level) {
    const g = Math.max(1, Math.floor(num(level, 1)));
    const cfg = this.config.granary || {};
    const table = cfg.levelCapacities || {};
    if (table[g] != null && Number.isFinite(Number(table[g]))) return Math.max(0, Math.floor(Number(table[g])));
    const keys = Object.keys(table).map(Number).filter(n => Number.isFinite(n)).sort((a, b) => a - b);
    const top = keys.length > 0 ? keys[keys.length - 1] : 3;
    const topCap = table[top] != null ? Math.floor(Number(table[top])) : 30000;
    const step = Math.max(0, num(cfg.fallbackStep, 12000));
    return Math.max(0, topCap + Math.max(0, g - top) * step);
  }

  /** 粮仓独立草料容量上限（占本座粮仓容量 forageCapRatio 比例，不挤占粮食容量）。 */
  _granaryForageCapacity(g) {
    const ratio = clamp(num(this.config.granary?.forageCapRatio, 0.5), 0, 1);
    return Math.max(0, Math.floor(num(g.capacity, 0) * ratio));
  }

  /** 幂等登记一座粮仓；campId 字段存所属宿主 id（城池官仓时 campId=cityId、hostKind='city'）。 */
  registerGranary({ granaryId = null, campId = null, hostKind = 'camp', level = 1, food = 0, forage = 0, siteId = null, official = false, builtin = false } = {}) {
    const id = granaryId != null ? String(granaryId) : (siteId != null ? String(siteId) : null);
    if (!id) return { ok: false, code: 'granaryIdRequired' };
    const existing = this.granaries.get(id);
    if (existing) {
      if (campId != null) existing.campId = String(campId);
      if (hostKind != null) existing.hostKind = String(hostKind);
      if (siteId != null) existing.siteId = String(siteId);
      if (official === true) existing.official = true;
      if (builtin === true) existing.builtin = true;
      return { ok: true, granary: this.getGranary(id) };
    }
    const lv = Math.max(1, Math.floor(num(level, 1)));
    const isInternal = official === true || builtin === true;
    const record = {
      id,
      campId: campId != null ? String(campId) : null, // 宿主 id（campId / cityId / 要塞关隘 id）
      hostKind: hostKind != null ? String(hostKind) : 'camp',
      official: official === true,
      builtin: builtin === true,
      level: lv,
      capacity: this._granaryCapacityForLevel(lv),
      food: Math.max(0, num(food, 0)),
      forage: Math.max(0, Math.floor(num(forage, 0))),
      siteId: isInternal ? null : (siteId != null ? String(siteId) : String(id)),
      spoiledDay: null,
      createdDay: this.getDay()
    };
    record.food = Math.min(record.capacity, Math.round(record.food * 1000) / 1000);
    record.forage = Math.min(this._granaryForageCapacity(record), record.forage);
    this.granaries.set(id, record);
    if (record.campId != null) this._syncHostFoodMirror(record.campId);
    return { ok: true, granary: this.getGranary(id) };
  }

  getGranary(granaryId) {
    const g = this.granaries.get(String(granaryId || ''));
    return g ? clone(g) : null;
  }

  listGranaries({ campId = null, hostId = null, hostKind = null } = {}) {
    const filterId = hostId != null ? hostId : campId;
    const out = [];
    for (const g of this.granaries.values()) {
      if (filterId != null && String(g.campId) !== String(filterId)) continue;
      if (hostKind != null && String(g.hostKind || 'camp') !== String(hostKind)) continue;
      out.push(clone(g));
    }
    return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  /** 按营地实际存活粮仓建筑 siteId 对账：新完工粮仓登记 L1 空粮仓；已毁/移除粮仓销账（余粮焚毁入 destroyed 账）。 */
  syncCampGranaries({ campId = null, siteIds = [] } = {}) {
    if (campId == null) return { ok: false, code: 'campIdRequired' };
    const cid = String(campId);
    const alive = new Set((Array.isArray(siteIds) ? siteIds : []).map(s => String(s)));
    const registered = [];
    const removed = [];
    for (const id of alive) {
      if (!this.granaries.has(id)) {
        const r = this.registerGranary({ granaryId: id, campId: cid, level: 1, food: 0, siteId: id });
        if (r.ok) registered.push(id);
      } else {
        const g = this.granaries.get(id);
        g.campId = cid;
        if (g.siteId == null) g.siteId = id;
      }
    }
    for (const [id, g] of [...this.granaries.entries()]) {
      if (String(g.campId) !== cid || g.siteId == null || g.official === true || g.builtin === true) continue;
      if (alive.has(String(g.siteId))) continue;
      const lostFood = Math.max(0, num(g.food, 0));
      if (lostFood > 0) {
        this._ensureBalanceDay(this.getDay());
        this.supplyBalance.destroyed += lostFood;
      }
      this.granaries.delete(id);
      removed.push({ granaryId: id, lostFood });
    }
    this._syncHostFoodMirror(cid);
    return { ok: true, campId: cid, registered, removed };
  }

  /** 粮仓存粮（只收粮食、按数量；超容整笔拒存） */
  depositGranary({ granaryId = null, food = 0, operationId = null } = {}) {
    const g = this.granaries.get(String(granaryId || ''));
    if (!g) return { ok: false, code: 'unknownGranary', granaryId };
    const qty = Math.floor(num(food, 0));
    if (qty <= 0) return { ok: false, code: 'invalidAmount' };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) return { ok: true, idempotent: true, operationId: operationKey };
    if (g.food + qty > g.capacity) return { ok: false, code: 'granaryCapacityExceeded', capacity: g.capacity, availableRoom: Math.max(0, g.capacity - g.food) };
    g.food += qty;
    if (operationKey) this.appliedOperations.add(operationKey);
    if (g.campId != null) this._syncHostFoodMirror(g.campId);
    return { ok: true, granaryId: g.id, food: g.food, capacity: g.capacity };
  }

  /** 粮仓取粮（按数量；超出本座粮仓库存整笔拒绝） */
  withdrawGranary({ granaryId = null, food = 0, operationId = null } = {}) {
    const g = this.granaries.get(String(granaryId || ''));
    if (!g) return { ok: false, code: 'unknownGranary', granaryId };
    const qty = Math.floor(num(food, 0));
    if (qty <= 0) return { ok: false, code: 'invalidAmount' };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) return { ok: true, idempotent: true, operationId: operationKey };
    if (g.food < qty) return { ok: false, code: 'insufficientGranaryFood', required: qty, available: g.food };
    g.food -= qty;
    if (operationKey) this.appliedOperations.add(operationKey);
    if (g.campId != null) this._syncHostFoodMirror(g.campId);
    return { ok: true, granaryId: g.id, food: g.food, capacity: g.capacity };
  }

  previewGranaryUpgrade(granaryId) {
    const g = this.granaries.get(String(granaryId || ''));
    if (!g) return { ok: false, code: 'unknownGranary', granaryId };
    const nextLevel = g.level + 1;
    const costs = (this.config.granary?.upgradeCosts || {})[nextLevel];
    if (!Array.isArray(costs)) return { ok: false, code: 'granaryMaxLevelReached', level: g.level };
    return {
      ok: true,
      granaryId: g.id,
      currentLevel: g.level,
      nextLevel,
      currentCapacity: g.capacity,
      capacity: this._granaryCapacityForLevel(nextLevel),
      food: g.food,
      costs: clone(costs)
    };
  }

  /** 在原粮仓上升等级：先经 consumeGranaryCosts 原子扣料成功后才升等级扩容量，原存粮保留、无容量封顶 */
  upgradeGranary({ granaryId = null, operationId = null, day = null } = {}) {
    const g = this.granaries.get(String(granaryId || ''));
    if (!g) return { ok: false, code: 'unknownGranary', granaryId };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey, granary: this.getGranary(g.id) };
    }
    const preview = this.previewGranaryUpgrade(g.id);
    if (!preview.ok) return preview;
    if (typeof this.consumeGranaryCosts !== 'function') return { ok: false, code: 'granaryCostsUnavailable' };
    const paid = this.consumeGranaryCosts({
      campId: g.campId,
      hostId: g.campId,
      hostKind: g.hostKind || 'camp',
      costs: clone(preview.costs),
      operationId: operationKey,
      day: day != null ? day : this.getDay()
    }) === true;
    if (!paid) return { ok: false, code: 'granaryUpgradeMaterialsInsufficient', costs: preview.costs };

    g.level = preview.nextLevel;
    g.capacity = preview.capacity;
    if (operationKey) this.appliedOperations.add(operationKey);
    const result = { ok: true, granary: this.getGranary(g.id), costs: clone(preview.costs), operationId: operationKey };
    this._emit('granary.upgraded', { granaryId: g.id, level: g.level, capacity: g.capacity, food: g.food });
    return result;
  }

  // ─── 营地可用粮路由：粮仓优先、通用散粮补充（无粮仓时与旧行为 100% 一致） ───

  // ─── 留守兵（跟随规模调编留在据点的人）严格断粮结算 ───

  getPlayerGarrison(hostId) {
    const g = this.playerGarrisons.get(String(hostId || ''));
    return g ? clone(g) : null;
  }

  ensurePlayerGarrison(hostId, hostKind = 'camp') {
    const id = String(hostId || '');
    if (!id) return null;
    if (!this.playerGarrisons.has(id)) {
      this.playerGarrisons.set(id, {
        hostId: id,
        hostKind: String(hostKind || 'camp'),
        count: 0,
        roster: {},
        morale: num(this.config.moraleBase, 80),
        shortDays: 0,
        settledDay: null
      });
    }
    return this.playerGarrisons.get(id);
  }

  _sumRosterValues(roster) {
    return Object.values(roster || {}).reduce((s, v) => s + Math.max(0, Math.floor(num(v, 0))), 0);
  }

  addToPlayerGarrison(hostId, hostKind = 'camp', count = 0, rosterDelta = null, morale = null) {
    const g = this.ensurePlayerGarrison(hostId, hostKind);
    if (!g) return { ok: false, code: 'hostIdRequired' };
    const addN = Math.max(0, Math.floor(num(count, 0)));
    if (addN <= 0) return { ok: true, count: g.count };
    let delta = rosterDelta && typeof rosterDelta === 'object' ? rosterDelta : null;
    if (!delta || this._sumRosterValues(delta) !== addN) delta = apportionRoster(delta || g.roster, addN);
    if (this._sumRosterValues(delta) !== addN) delta = { melee: addN };
    const prevCount = Math.max(0, num(g.count, 0));
    const m = clamp(num(morale, num(this.config.moraleBase, 80)), 0, 100);
    // 士气取加权平均（留守期间士气只由口粮决定，绝不因调编回血）
    g.morale = prevCount + addN > 0 ? Math.round(((g.morale * prevCount + m * addN) / (prevCount + addN)) * 10) / 10 : m;
    for (const [k, v] of Object.entries(delta)) {
      g.roster[k] = num(g.roster[k], 0) + v;
    }
    g.count = prevCount + addN;
    return { ok: true, count: g.count };
  }

  takeFromPlayerGarrison(hostId, count = 0) {
    const g = this.playerGarrisons.get(String(hostId || ''));
    if (!g || g.count <= 0) return { removed: 0, roster: {} };
    const want = Math.min(Math.max(0, Math.floor(num(count, 0))), Math.floor(num(g.count, 0)));
    if (want <= 0) return { removed: 0, roster: {} };
    const takenRoster = apportionRoster(g.roster, want);
    const removed = this._sumRosterValues(takenRoster) || want;
    for (const [k, v] of Object.entries(takenRoster)) {
      g.roster[k] = Math.max(0, num(g.roster[k], 0) - v);
      if (g.roster[k] <= 0) delete g.roster[k];
    }
    g.count = Math.max(0, g.count - removed);
    if (g.count <= 0) { g.roster = {}; g.count = 0; g.shortDays = 0; }
    return { removed, roster: takenRoster };
  }

  /** 留守兵日结：严格按与军团一致的断粮/士气/逃散参数从本营粮仓吃粮；粮仓空则断粮扣士气并按日逃散（入散兵池 P15）。 */
  _settlePlayerGarrisons(day) {
    const out = [];
    const cfg = this.config;
    for (const g of this.playerGarrisons.values()) {
      if (g.settledDay != null && g.settledDay >= day) continue;
      g.settledDay = day;
      if (g.count <= 0) continue;
      const computed = computeDailyUpkeep(g.roster, cfg);
      const due = Math.max(0, Math.round((computed > 0 ? computed : g.count * 0.1) * 1000) / 1000);
      const paid = this.drawHostGranaryFood(g.hostId, due);
      if (paid > 0) {
        this._ensureBalanceDay(day);
        this.supplyBalance.consumed += paid;
      }
      const shortfall = Math.max(0, Math.round((due - paid) * 1000) / 1000);
      let lost = 0;
      if (shortfall > 1e-6) {
        g.shortDays = Math.max(0, Math.floor(num(g.shortDays, 0))) + 1;
        const startDay = Math.max(0, num(cfg.desertion?.startDay, 3));
        if (g.shortDays > startDay) {
          g.morale = Math.max(0, g.morale - num(cfg.moraleDrain?.collapse, 15));
          const base = Math.max(0, num(cfg.desertion?.baseRate, 0.02));
          const step = Math.max(0, num(cfg.desertion?.rateStep, 0.015));
          const maxRate = clamp(num(cfg.desertion?.maxRate, 0.08), 0, 1);
          const rate = clamp(base + step * (g.shortDays - startDay), Math.min(base, maxRate), maxRate);
          const floorRatio = clamp(num(cfg.desertion?.floorRatio, 0.3), 0, 1);
          const floor = Math.floor(g.count * floorRatio);
          const available = Math.max(0, g.count - floor);
          lost = Math.min(available, Math.floor(g.count * rate));
        } else {
          g.morale = Math.max(0, g.morale - num(cfg.moraleDrain?.empty, 8));
        }
        if (lost > 0) {
          const cut = this.takeFromPlayerGarrison(g.hostId, lost);
          lost = cut.removed;
          this.scatteredPool.push({
            armyId: `garrison:${g.hostId}`,
            count: lost,
            day,
            expiresDay: day + Math.max(1, num(cfg.regroupWindowDays, 30))
          });
        }
        this._emit('camp.garrisonStarving', { hostId: g.hostId, day, shortDays: g.shortDays, morale: g.morale, lost });
      } else {
        g.shortDays = 0;
        const base = num(cfg.moraleBase, 80);
        if (g.morale < base) g.morale = Math.min(base, g.morale + num(cfg.moraleRecoverPerDay, 5));
      }
      out.push({ hostId: g.hostId, day, due, paid, shortfall, lost, count: g.count, morale: g.morale, shortDays: g.shortDays });
    }
    return out;
  }

  _campGranaries(campId) {
    return this._hostGranaries(campId);
  }

  _hostGranaries(hostId) {
    return [...this.granaries.values()]
      .filter(g => String(g.campId) === String(hostId))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  _hostGranaryFoodTotal(hostId) {
    let total = 0;
    for (const g of this._hostGranaries(hostId)) total += num(g.food, 0);
    return Math.round(total * 1000) / 1000;
  }

  /** 宿主粮仓对外纯数值视图（无格子）：粮食总量/总粮容、草料总量/独立半量草容。 */
  getHostGranaryStats(hostId) {
    const list = this._hostGranaries(hostId);
    let food = 0, foodCapacity = 0, forage = 0, forageCapacity = 0;
    for (const g of list) {
      food += num(g.food, 0);
      foodCapacity += Math.max(0, num(g.capacity, 0));
      forage += Math.floor(num(g.forage, 0));
      forageCapacity += this._granaryForageCapacity(g);
    }
    const meta = this.hostGranaryMeta.get(String(hostId));
    return {
      hostId: String(hostId),
      food: Math.round(food * 1000) / 1000,
      foodCapacity,
      forage,
      forageCapacity, // 独立草料额度，不占 foodCapacity
      count: list.length,
      slots: meta?.slots ?? list.length,
      granaries: list.map(g => ({ ...clone(g), forageCapacity: this._granaryForageCapacity(g) }))
    };
  }

  /** 粮仓只读镜像同步：写回 camp.stock.food / 城池 resources.food（只写粮仓总和，绝不另存一笔粮）。 */
  _syncHostFoodMirror(hostId) {
    const id = String(hostId || '');
    if (!id) return 0;
    const total = this._hostGranaryFoodTotal(id);
    const camp = this.camps.get(id);
    if (camp) {
      camp.stock = camp.stock || {};
      camp.stock.food = total;
    }
    if (this.syncCityFoodMirror) {
      try { this.syncCityFoodMirror(id, total); } catch (_) { /* 镜像同步失败不阻断账本 */ }
    }
    return total;
  }

  storeHostGranaryFood(hostId, amount) {
    let left = Math.max(0, num(amount, 0));
    for (const g of this._hostGranaries(hostId)) {
      if (left <= 1e-9) break;
      const room = Math.max(0, num(g.capacity, 0) - num(g.food, 0));
      const put = Math.min(left, room);
      if (put > 0) {
        g.food = Math.round((num(g.food, 0) + put) * 1000) / 1000;
        left -= put;
      }
    }
    this._syncHostFoodMirror(hostId);
    const overflow = Math.max(0, Math.round(left * 1000) / 1000);
    return { stored: Math.max(0, Math.round((num(amount, 0) - overflow) * 1000) / 1000), overflow };
  }

  drawHostGranaryFood(hostId, amount) {
    return this._drawHostGranaryFood(hostId, amount);
  }

  /** 按目标总量设定宿主粮仓存粮（供适配器 loadItems 等整体写回路径使用，不超粮仓总容量，写后同步只读镜像）。 */
  setHostGranaryFood(hostId, targetTotal = 0) {
    for (const g of this._hostGranaries(hostId)) g.food = 0;
    const put = this.storeHostGranaryFood(hostId, Math.max(0, num(targetTotal, 0)));
    this._syncHostFoodMirror(hostId);
    return put;
  }

  _drawHostGranaryFood(hostId, amount) {
    let left = Math.max(0, num(amount, 0));
    let taken = 0;
    for (const g of this._hostGranaries(hostId)) {
      if (left <= 1e-9) break;
      const draw = Math.min(left, Math.max(0, num(g.food, 0)));
      if (draw > 0) {
        g.food = Math.max(0, Math.round((num(g.food, 0) - draw) * 1000) / 1000);
        left -= draw;
        taken += draw;
      }
    }
    this._syncHostFoodMirror(hostId);
    return Math.round(taken * 1000) / 1000;
  }

  storeHostGranaryForage(hostId, amount) {
    let left = Math.max(0, Math.floor(num(amount, 0)));
    for (const g of this._hostGranaries(hostId)) {
      if (left <= 0) break;
      const room = Math.max(0, this._granaryForageCapacity(g) - Math.floor(num(g.forage, 0)));
      const put = Math.min(left, room);
      if (put > 0) { g.forage = Math.floor(num(g.forage, 0)) + put; left -= put; }
    }
    return { stored: Math.max(0, Math.floor(num(amount, 0)) - left), overflow: left };
  }

  drawHostGranaryForage(hostId, amount) {
    let left = Math.max(0, Math.floor(num(amount, 0)));
    let taken = 0;
    for (const g of this._hostGranaries(hostId)) {
      if (left <= 0) break;
      const draw = Math.min(left, Math.floor(num(g.forage, 0)));
      if (draw > 0) { g.forage = Math.floor(num(g.forage, 0)) - draw; left -= draw; taken += draw; }
    }
    return taken;
  }

  /** 城池官仓初始化（幂等：仅首次创建预置官仓并倒入 initialReserveDays 足额储备；已存在不动存粮与等级）。 */
  ensureCityOfficialGranaries({ cityId = null, initialFood = null, existingFood = 0 } = {}) {
    const id = cityId != null ? String(cityId) : null;
    if (!id) return { ok: false, code: 'cityIdRequired' };
    const cfg = this.config.granary || {};
    const slots = Math.max(1, Math.floor(num(cfg.officialSlotsPerCity, 4)));
    this.hostGranaryMeta.set(id, { slots, hostKind: 'city' });
    const currentOfficials = this._hostGranaries(id).filter(g => g.official === true);
    if (currentOfficials.length > 0) {
      this._syncHostFoodMirror(id);
      return { ok: true, created: 0, ...this.getHostGranaryStats(id) };
    }
    const initialCount = Math.min(slots, Math.max(1, Math.floor(num(cfg.officialInitialCount, 3))));
    const level = Math.max(1, Math.floor(num(cfg.officialGranaryLevel, 2)));
    for (let i = 1; i <= initialCount; i += 1) {
      this.registerGranary({
        granaryId: `granary:official:${id}:${i}`, campId: id, hostKind: 'city',
        level, food: 0, siteId: null, official: true
      });
    }
    const target = initialFood != null
      ? Math.max(0, Math.floor(num(initialFood, 0)))
      : Math.max(0, Math.floor(num(existingFood, 0)));
    if (target > 0) this.storeHostGranaryFood(id, target);
    this._syncHostFoodMirror(id);
    return { ok: true, created: initialCount, ...this.getHostGranaryStats(id) };
  }

  /** 城池官仓空槽位新建（与营地粮仓同级容量/造价规则：槽位数未满 + 原子扣料成功才建）。 */
  buildOfficialGranary({ cityId = null, operationId = null, day = null } = {}) {
    const id = cityId != null ? String(cityId) : null;
    if (!id) return { ok: false, code: 'cityIdRequired' };
    const operationKey = operationId != null ? String(operationId) : null;
    if (operationKey && this.appliedOperations.has(operationKey)) {
      return { ok: true, idempotent: true, operationId: operationKey };
    }
    const meta = this.hostGranaryMeta.get(id) || { slots: this.config.granary?.officialSlotsPerCity || 4 };
    const officials = this._hostGranaries(id).filter(g => g.official === true || g.officialBuilt === true);
    if (officials.length >= meta.slots) return { ok: false, code: 'officialSlotsFull', slots: meta.slots };
    if (typeof this.consumeGranaryCosts !== 'function') return { ok: false, code: 'granaryCostsUnavailable' };
    const level = 1;
    const costs = this.config.granary?.buildCosts || [{ itemId: 'resource.wood', quantity: 40 }, { itemId: 'resource.iron', quantity: 10 }];
    const paid = this.consumeGranaryCosts({ campId: id, hostId: id, hostKind: 'city', costs: clone(costs), operationId: operationKey, day: day ?? this.getDay() }) === true;
    if (!paid) return { ok: false, code: 'granaryUpgradeMaterialsInsufficient', costs: clone(costs) };
    const newId = `granary:official:${id}:${Date.now().toString(36)}:${officials.length + 1}`;
    this.registerGranary({ granaryId: newId, campId: id, hostKind: 'city', level, food: 0, siteId: null, official: true });
    this.granaries.get(newId).officialBuilt = true;
    if (operationKey) this.appliedOperations.add(operationKey);
    this._syncHostFoodMirror(id);
    return { ok: true, granary: this.getGranary(newId), stats: this.getHostGranaryStats(id) };
  }

  _campFoodAvailable(camp) {
    // 粮仓为唯一库存粮真源：只算粮仓数值（camp.stock.food 是只读镜像，不能叠加）
    return this._hostGranaryFoodTotal(camp.campId);
  }

  _campFoodStorageRoom(camp) {
    return this._granaryRoomForCamp(camp);
  }

  _drawCampFood(camp, amount) {
    return this._drawHostGranaryFood(camp.campId, amount);
  }

  _storeCampFood(camp, amount) {
    const put = this.storeHostGranaryFood(camp.campId, amount);
    return put.stored;
  }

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
    if (items.food != null && items.food > this._campFoodStorageRoom(camp)) {
      return { ok: false, code: 'campCapacityExceeded', capacity: camp.capacity };
    }
    if (items.forage != null) {
      const forageRoom = this._hostGranaries(camp.campId).reduce((s, g) => s + Math.max(0, this._granaryForageCapacity(g) - num(g.forage, 0)), 0);
      if (items.forage > forageRoom) return { ok: false, code: 'campCapacityExceeded', capacity: forageRoom };
    }
    let total = this._stockUsedForCapacity(camp.stock);
    for (const [resource, value] of Object.entries(items)) {
      if (resource === 'food' || resource === 'forage' || this._isUncappedStockResource(resource)) continue;
      if (total + value > camp.capacity) return { ok: false, code: 'campCapacityExceeded', capacity: camp.capacity };
      total += value;
    }
    if (items.food) army.supply.food = num(army.supply.food, 0) - items.food;
    for (const [resource, value] of Object.entries(items)) {
      if (resource === 'food') this._storeCampFood(camp, value);
      else if (resource === 'forage') this.storeHostGranaryForage(camp.campId, value);
      else camp.stock[resource] = num(camp.stock[resource], 0) + value;
    }
    if (operationKey) this.appliedOperations.add(operationKey);
    return { ok: true, armyId: army.id, campId: camp.campId, entries: items };
  }

  _granaryRoomForCamp(camp) {
    let room = 0;
    for (const g of this._campGranaries(camp.campId)) room += Math.max(0, Math.floor(num(g.capacity, 0) - num(g.food, 0)));
    return room;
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
      const available = resource === 'food'
        ? this._campFoodAvailable(camp)
        : (resource === 'forage' ? this.storeHostGranaryForageRoomQuery(camp.campId) : num(camp.stock[resource], 0));
      if (available < value) {
        return { ok: false, code: 'insufficientCampStock', resource, required: value, available };
      }
    }
    for (const [resource, value] of Object.entries(items)) {
      if (resource === 'food') this._drawCampFood(camp, value);
      else if (resource === 'forage') this.drawHostGranaryForage(camp.campId, value);
      else camp.stock[resource] = num(camp.stock[resource], 0) - value;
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
        if (!camp || this._campFoodAvailable(candidate) > this._campFoodAvailable(camp)) camp = candidate;
      }
    }
    // 未绑定或绑定据点无仓：回退该军团名下军营（既有行为）
    if (!camp) {
      for (const candidate of this.camps.values()) {
        if (candidate?.ownerArmyId == null || String(candidate.ownerArmyId) !== String(army.id)) continue;
        // 多座军营时优先存量多的（含粮仓）
        if (!camp || this._campFoodAvailable(candidate) > this._campFoodAvailable(camp)) camp = candidate;
      }
    }
    if (!camp) return { ok: true, armyId: army.id, campId: null, delivered: 0, noCamp: true };
    const available = this._campFoodAvailable(camp);
    const delivered = Math.min(want, available);
    if (delivered <= 0) return { ok: true, armyId: army.id, campId: camp.campId, delivered: 0 };
    this._drawCampFood(camp, delivered);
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
    if (items.food != null && items.food > this._campFoodStorageRoom(camp)) {
      return { ok: false, code: 'campCapacityExceeded', capacity: camp.capacity };
    }
    if (items.forage != null) {
      const forageRoom = this._hostGranaries(camp.campId).reduce((s, g) => s + Math.max(0, this._granaryForageCapacity(g) - num(g.forage, 0)), 0);
      if (items.forage > forageRoom) return { ok: false, code: 'campCapacityExceeded', capacity: forageRoom };
    }
    let total = this._stockUsedForCapacity(camp.stock);
    for (const [resource, value] of Object.entries(items)) {
      if (resource === 'food' || resource === 'forage' || this._isUncappedStockResource(resource)) continue;
      if (total + value > camp.capacity) return { ok: false, code: 'campCapacityExceeded', capacity: camp.capacity };
      total += value;
    }
    for (const [resource, value] of Object.entries(items)) {
      if (resource === 'food') this._storeCampFood(camp, value);
      else if (resource === 'forage') this.storeHostGranaryForage(camp.campId, value);
      else camp.stock[resource] = num(camp.stock[resource], 0) + value;
    }
    if (operationKey) this.appliedOperations.add(operationKey);
    return { ok: true, campId: camp.campId, entries: items };
  }

  storeHostGranaryForageRoomQuery(hostId) {
    return this._hostGranaries(hostId).reduce((s, g) => s + Math.floor(num(g.forage, 0)), 0);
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
      const available = resource === 'food'
        ? this._campFoodAvailable(camp)
        : (resource === 'forage' ? this.storeHostGranaryForageRoomQuery(camp.campId) : num(camp.stock[resource], 0));
      if (available < value) {
        return { ok: false, code: 'insufficientCampStock', resource, required: value, available };
      }
    }
    for (const [resource, value] of Object.entries(items)) {
      if (resource === 'food') this._drawCampFood(camp, value);
      else if (resource === 'forage') this.drawHostGranaryForage(camp.campId, value);
      else camp.stock[resource] = num(camp.stock[resource], 0) - value;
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
      const campAvailable = camp
        ? (resource === 'food' ? this._campFoodAvailable(camp) : (resource === 'forage' ? this.storeHostGranaryForageRoomQuery(camp.campId) : Math.max(0, num(camp.stock?.[resource], 0))))
        : 0;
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
        if (resource === 'food') this._drawHostGranaryFood(camp.campId, value);
        else if (resource === 'forage') this.drawHostGranaryForage(camp.campId, value);
        else camp.stock[resource] = Math.max(0, num(camp.stock[resource], 0) - value);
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
      granaries: [...this.granaries.values()].map(g => clone(g)),
      fields: [...this.fields.values()].map(field => clone(field)),
      hostGranaryMeta: [...this.hostGranaryMeta.entries()].map(([k, v]) => [k, { ...v }]),
      playerGarrisons: [...this.playerGarrisons.values()].map(g => clone(g)),
      playerFollowScale: normalizeFollowScaleKey(this.playerFollowScale),
      supplyBalance: { ...this.supplyBalance },
      scatteredPool: clone(this.scatteredPool),
      appliedOperations: [...this.appliedOperations].slice(-500)
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false, code: 'invalidSnapshot' };
    this.armies.clear();
    this.camps.clear();
    this.granaries.clear();
    this.fields.clear();
    this.hostGranaryMeta.clear();
    this.playerGarrisons.clear();
    this.playerFollowScale = 'all';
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
    if (snapshot.playerFollowScale != null) this.playerFollowScale = normalizeFollowScaleKey(snapshot.playerFollowScale);
    for (const pg of Array.isArray(snapshot.playerGarrisons) ? snapshot.playerGarrisons : []) {
      if (!pg || pg.hostId == null) continue;
      const count = Math.max(0, Math.floor(num(pg.count, 0)));
      this.playerGarrisons.set(String(pg.hostId), {
        hostId: String(pg.hostId),
        hostKind: String(pg.hostKind || 'camp'),
        count,
        roster: count > 0 && pg.roster && typeof pg.roster === 'object' ? { ...pg.roster } : {},
        morale: clamp(num(pg.morale, this.config.moraleBase), 0, 100),
        shortDays: Math.max(0, Math.floor(num(pg.shortDays, 0))),
        settledDay: pg.settledDay != null ? Math.floor(num(pg.settledDay, 0)) : null
      });
    }
    for (const g of Array.isArray(snapshot.granaries) ? snapshot.granaries : []) {
      if (!g || g.id == null) continue;
      const r = this.registerGranary({
        granaryId: String(g.id), campId: g.campId, hostKind: g.hostKind || 'camp',
        level: g.level, food: g.food, forage: g.forage || 0, siteId: g.siteId,
        official: g.official === true, builtin: g.builtin === true
      });
      const saved = r.ok ? this.granaries.get(String(g.id)) : null;
      if (saved) {
        saved.spoiledDay = g.spoiledDay != null ? Math.floor(num(g.spoiledDay, 0)) : null;
        saved.officialBuilt = g.officialBuilt === true;
      }
    }
    if (Array.isArray(snapshot.hostGranaryMeta)) {
      for (const entry of snapshot.hostGranaryMeta) {
        if (Array.isArray(entry) && entry[0] != null) this.hostGranaryMeta.set(String(entry[0]), { ...(entry[1] || {}) });
      }
    }
    // 旧档迁移：营地尚无粮仓但存有 stock.food 时迁入基础粮仓，随后所有营地统一刷只读镜像
    for (const camp of this.camps.values()) {
      const cid = String(camp.campId);
      if (this._hostGranaries(cid).length === 0) {
        const legacyFood = Math.max(0, Math.floor(num(camp.stock?.food, 0)));
        this.registerGranary({ granaryId: `granary:camp:${cid}:base`, campId: cid, hostKind: 'camp', level: 1, food: legacyFood, builtin: true });
      }
      this._syncHostFoodMirror(cid);
    }
    for (const field of Array.isArray(snapshot.fields) ? snapshot.fields : []) {
      if (field?.fieldId != null) {
        this.fields.set(String(field.fieldId), {
          fieldId: String(field.fieldId),
          name: field.name != null ? String(field.name) : String(field.fieldId),
          ownerFactionId: field.ownerFactionId != null ? String(field.ownerFactionId) : null,
          dailyYield: Math.max(0, Math.floor(num(field.dailyYield, 0))),
          harvestYield: Math.max(0, Math.floor(num(field.harvestYield, field.dailyYield || 0))),
          growth: clamp(num(field.growth, 1), 0, 1),
          lastHarvestKey: field.lastHarvestKey ?? null,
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
      // food/forage 走专用粮仓纯数值池（camp.stock.food 只是镜像），不占通用仓木铁池容积
      if (key === 'food' || key === 'forage' || this._isUncappedStockResource(key)) continue;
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
