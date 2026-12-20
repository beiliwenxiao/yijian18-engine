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

import { seededRand } from './BattleSettlementService.js';

const clone = value => (value == null ? value : JSON.parse(JSON.stringify(value)));
const num = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const DEFAULT_PRISONER_CONFIG = Object.freeze({
  // 容量 = max(minCapacity, floor(领兵上限 / divisor))
  capacityDivisor: 10,
  minCapacity: 8,
  recruit: Object.freeze({
    // 每晚处理量 = 剩余可领兵量 × random[minRatio, maxRatio]
    minRatio: 1 / 20,
    maxRatio: 1 / 10,
    baseChance: 0.25,
    commandChance: 0.004,
    politicsChance: 0.004,
    maxChance: 0.85,
    baseEscapeChance: 0.08,
    commandEscapeReduction: 0.002,
    minEscapeChance: 0.01,
    // 正常征兵单价的 30%
    foodCostPerRecruit: 3,
    coinCostPerRecruit: 300
  }),
  release: Object.freeze({
    minReputation: 1,
    maxReputation: 5,
    reputationPerPrisoners: 50,
    minMorale: 1,
    maxMorale: 5
  }),
  execute: Object.freeze({
    reputationPenaltyPerBatch: 8,
    moralePenaltyPerBatch: 6
  }),
  // 随军俘虏粮耗 = 士兵 personDayFactor × foodRatio（由调用方换算后传入 dailyFoodPerPrisoner）。
  foodRatio: 0.5,
  speedSlowdownMax: 0.3,
  // 俘虏/总兵比例每 1% 提供的减速，直到上限。
  speedSlowdownPerRatio: 0.6,
  starvation: Object.freeze({
    baseEscapeRate: 0.08,
    maxEscapeRate: 0.35,
    deathShare: 0.35
  }),
  ai: Object.freeze({
    // 战后先招降一次；随后运到最近己方城市监狱，每 30 日招降一次，3 次后出售。
    recruitOnCapture: true,
    prisonRecruitIntervalDays: 30,
    maxPrisonRecruitRounds: 3,
    sellPricePerPrisoner: 20
  }),
  // P3 押送队：从军团抽调护卫，大地图为可见单位，抵达城市入狱；被击败则俘虏四散/救回。
  escort: Object.freeze({
    guardRatio: 0.2,       // 每 5 名俘虏配 1 名护卫
    minGuards: 1,
    maxGuards: 20,
    speed: 70,             // 大地图移动速度（px/s）
    arrivalRadius: 24,
    banditShare: 0.3       // 溃散俘虏中化为盗匪的比例；其余流散
  }),
  // P4 武将战俘：保护名单不可俘/处斩；赎金按统御/官职/等级/政治定价。
  hero: Object.freeze({
    protectedHeroes: Object.freeze([]),
    protectedFactions: Object.freeze([]),
    // D6：普通将领 35%，主将 20%；残血、官职、等级差修正后夹到 [5%,80%]。
    baseCaptureChance: 0.35,
    commanderCaptureChance: 0.20,
    lowHpBonus: 0.25,
    rankBonusPer20: 0.02,
    maxRankBonus: 0.10,
    levelPenaltyPerLevel: 0.01,
    maxLevelPenalty: 0.10,
    minCaptureChance: 0.05,
    maxCaptureChance: 0.80,
    // 倒地后先判战死，再判逃脱，最后才判被俘。逃脱/战死的基础概率可由内容覆盖。
    deathChance: 0.10,
    commanderDeathChance: 0.08,
    escapeChance: 0.35,
    commanderEscapeChance: 0.45,
    minEscapeChance: 0.05,
    maxEscapeChance: 0.90,
    escapeRecoverDays: 3,
    ransomBase: 300,
    ransomPerCommand: 30,
    ransomPerRank: 80,
    ransomPerLevel: 120,
    ransomPerPolitics: 10
  })
});

function normalizeConfig(raw = {}) {
  return {
    ...DEFAULT_PRISONER_CONFIG,
    ...(raw || {}),
    recruit: { ...DEFAULT_PRISONER_CONFIG.recruit, ...(raw?.recruit || {}) },
    release: { ...DEFAULT_PRISONER_CONFIG.release, ...(raw?.release || {}) },
    execute: { ...DEFAULT_PRISONER_CONFIG.execute, ...(raw?.execute || {}) },
    starvation: { ...DEFAULT_PRISONER_CONFIG.starvation, ...(raw?.starvation || {}) },
    ai: { ...DEFAULT_PRISONER_CONFIG.ai, ...(raw?.ai || {}) },
    escort: { ...DEFAULT_PRISONER_CONFIG.escort, ...(raw?.escort || {}) },
    hero: { ...DEFAULT_PRISONER_CONFIG.hero, ...(raw?.hero || {}) }
  };
}

/**
 * 武将被俘概率（D6）。实时战传实际 HP；战略战把溃败/士气折算成 hpRatio，
 * 两个入口共用本公式。captureChance 覆盖基础值，不跳过等级/血量修正。
 */
export function resolveHeroCaptureChance(input = {}, config = DEFAULT_PRISONER_CONFIG.hero) {
  const cfg = config || DEFAULT_PRISONER_CONFIG.hero;
  const isCommander = input.isCommander === true;
  const policy = input.capturePolicy && typeof input.capturePolicy === 'object'
    ? input.capturePolicy
    : {};
  const base = policy.baseChance ?? policy.captureChance
    ?? (isCommander ? cfg.commanderCaptureChance : cfg.baseCaptureChance);
  const hpRatio = clamp(num(input.hpRatio, 1), 0, 1);
  const rankValue = Math.max(0, num(input.rankValue, 0));
  const targetLevel = Math.max(1, Math.floor(num(input.targetLevel ?? input.level, 1)));
  const captorLevel = Math.max(1, Math.floor(num(input.captorLevel, targetLevel)));
  const rankBonus = Math.min(
    Math.max(0, num(cfg.maxRankBonus, 0.10)),
    Math.floor(rankValue / 20) * Math.max(0, num(cfg.rankBonusPer20, 0.02))
  );
  const levelPenalty = Math.min(
    Math.max(0, num(cfg.maxLevelPenalty, 0.10)),
    Math.max(0, targetLevel - captorLevel) * Math.max(0, num(cfg.levelPenaltyPerLevel, 0.01))
  );
  const chance = num(base, isCommander ? cfg.commanderCaptureChance : cfg.baseCaptureChance)
    + (1 - hpRatio) * Math.max(0, num(cfg.lowHpBonus, 0.25))
    + rankBonus
    - levelPenalty;
  const bounded = clamp(
    chance,
    Math.max(0, num(cfg.minCaptureChance, 0.05)),
    Math.min(1, num(cfg.maxCaptureChance, 0.80))
  );
  // 0.2 + 0.25 + 0.02 这类十进制加法会产生 0.47000000000000003；
  // 概率只用于比较与展示，统一到 12 位小数避免上限断言和战报抖动。
  return Math.round(bounded * 1e12) / 1e12;
}

/**
 * 倒地武将的唯一战役结局：剧情保护/必死/必逃优先，随后按
 * 战死 → 逃脱 → 被俘顺序各 roll 一次。rng(salt) 可由调用方提供确定性种子。
 * @returns {{outcome:'protected'|'killed'|'escaped'|'captured', captureChance:number, rolls:Object}}
 */
export function rollHeroBattleOutcome(input = {}, config = DEFAULT_PRISONER_CONFIG.hero) {
  const cfg = config || DEFAULT_PRISONER_CONFIG.hero;
  const policy = input.capturePolicy && typeof input.capturePolicy === 'object'
    ? input.capturePolicy
    : {};
  const isCommander = input.isCommander === true;
  const captureChance = resolveHeroCaptureChance(input, cfg);
  const rolls = { death: null, escape: null, capture: null };
  if (input.protected === true || policy.protected === true) {
    return { outcome: 'protected', captureChance: 0, rolls };
  }
  if (policy.mustDie === true || policy.fate === 'killed' || policy.fate === 'death') {
    return { outcome: 'killed', captureChance, rolls, forced: true };
  }
  if (policy.mustEscape === true || policy.fate === 'escaped' || policy.fate === 'escape') {
    return { outcome: 'escaped', captureChance, rolls, forced: true };
  }
  if (input.allowCapture !== false
    && (policy.mustCapture === true || policy.fate === 'captured')) {
    return { outcome: 'captured', captureChance, rolls, forced: true };
  }
  const rng = typeof input.rng === 'function' ? input.rng : Math.random;
  const deathChance = clamp(num(
    policy.deathChance,
    isCommander ? cfg.commanderDeathChance : cfg.deathChance
  ), 0, 1);
  rolls.death = rng('death');
  if (rolls.death < deathChance) return { outcome: 'killed', captureChance, rolls };

  const escapeChance = clamp(num(
    policy.escapeChance,
    isCommander ? cfg.commanderEscapeChance : cfg.escapeChance
  ), Math.max(0, num(cfg.minEscapeChance, 0.05)), Math.max(0, num(cfg.maxEscapeChance, 0.90)));
  rolls.escape = rng('escape');
  if (rolls.escape < escapeChance) return { outcome: 'escaped', captureChance, rolls };

  if (input.allowCapture === false) {
    return { outcome: 'escaped', captureChance: 0, rolls, captureForbidden: true };
  }
  rolls.capture = rng('capture');
  if (rolls.capture < captureChance) return { outcome: 'captured', captureChance, rolls };
  // 三次判定都未命中：按“脱身退场”处理，不能在同一场战役重复 roll。
  return { outcome: 'escaped', captureChance, rolls, fallbackEscape: true };
}

/**
 * 随军俘虏账本（骑砍式，2026-12-16 定稿）。
 *
 * 每支军团一个普通俘虏数量池；武将战俘将在 P4 以 heroes 列表扩展。
 * 来源凭证 `${battleId}|${resultId}` 幂等：同一场战斗只允许入账一次，
 * 入账成功后再做释放/招降等消费，失败重试不会重复发俘虏。
 *
 * 本系统不直接改城市/背包/军团实体：调用方通过端口提交外部效果，
 * 只有外部效果成功后才提交内部数量与流水，避免“兵扣了、资源没扣”。
 */
export class PrisonerSystem {
  /**
   * @param {Object} [options]
   * @param {Object} [options.config]
   * @param {Function} [options.now]
   * @param {Function} [options.getDay]
   * @param {Function} [options.rng] - 注入随机源，默认 Math.random
   * @param {Function} [options.getCommandCap] - ({armyId}) => 领兵上限
   * @param {Function} [options.getTroops] - ({armyId}) => 当前总兵力
   * @param {Function} [options.getAttributes] - ({armyId}) => { command, politics }
   * @param {Function} [options.canRecruit] - ({armyId}) => {ok:false,code} 自定义招降门禁
   * @param {Function} [options.consumeRecruitCost] - ({armyId,count,food,coin,day}) => {ok:boolean}
   * @param {Function} [options.reinforceArmy] - ({armyId,count,reason}) => {ok:boolean,...}
   * @param {Function} [options.releaseToCity] - ({cityId,count,moraleGain,reputationGain,armyId}) => {ok:boolean}
   * @param {Function} [options.executeEffects] - ({armyId,count,reputationPenalty,moralePenalty}) => {ok:boolean}
   * @param {Function} [options.onEvent]
   */
  constructor(options = {}) {
    this.config = normalizeConfig(options.config);
    this.now = typeof options.now === 'function' ? options.now : (() => Date.now());
    this.getDay = typeof options.getDay === 'function' ? options.getDay : (() => 1);
    this.rng = typeof options.rng === 'function' ? options.rng : Math.random;
    this._rngInjected = typeof options.rng === 'function';
    this.getCommandCap = options.getCommandCap || null;
    this.getTroops = options.getTroops || null;
    this.getAttributes = options.getAttributes || null;
    this.canRecruit = options.canRecruit || null;
    this.consumeRecruitCost = options.consumeRecruitCost || null;
    this.checkRecruitCost = options.checkRecruitCost || null;
    this.reinforceArmy = options.reinforceArmy || null;
    // 扣款失败时回滚已提交的增员（与 reinforceArmy 成对）；缺省则只记账告警。
    this.rollbackReinforce = options.rollbackReinforce || null;
    this.releaseToCity = options.releaseToCity || null;
    this.releaseInField = options.releaseInField || null;
    this.resolveReleaseCity = options.resolveReleaseCity || null;
    this.executeEffects = options.executeEffects || null;
    this.resolvePrisonCity = options.resolvePrisonCity || null;
    this.getCityFaction = options.getCityFaction || null;
    // 城市监狱自动招降前按当前势力解析接收军团；换旗后旧 recruitArmyId 不可信。
    this.resolvePrisonRecruitArmy = options.resolvePrisonRecruitArmy || null;
    this.sellPrisoners = options.sellPrisoners || null;
    this.getArmyContext = options.getArmyContext || null;
    this.deductGuards = options.deductGuards || null;
    this.registerEscortUnit = options.registerEscortUnit || null;
    this.unregisterEscortUnit = options.unregisterEscortUnit || null;
    this.rescuePrisoners = options.rescuePrisoners || null;
    this.spawnBandits = options.spawnBandits || null;
    // P4 武将战俘端口
    this.getHeroInfo = options.getHeroInfo || null;
    this.isHeroProtected = options.isHeroProtected || null;
    this.onHeroStateChanged = options.onHeroStateChanged || null;
    this.payRansom = options.payRansom || null;
    this.receiveRansom = options.receiveRansom || null;
    // 接受赎金流程补偿：退还付款方 / 从收款方扣回（与 payRansom/receiveRansom 同口径）。
    this.refundRansom = options.refundRansom || null;
    this.enlistHero = options.enlistHero || null;
    this.executeHeroEffects = options.executeHeroEffects || null;
    this.releaseHeroPort = options.releaseHero || null;
    this.clearArmyCommander = options.clearArmyCommander || null;
    this.returnEscapedHero = options.returnEscapedHero || null;
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    /** @type {Map<string, {count:number, heroes:Array, updatedDay:number|null}>} */
    this.pools = new Map();
    /** @type {Map<string, Object>} sourceKey → 入账流水 */
    this.sources = new Map();
    /** @type {Map<string, Object>} cityId → 城市监狱池（D11/Q5：城市合并，不再挂原军团） */
    this.cityPrisons = new Map();
    /** @type {Map<string, Object>} escortId → 押送队（P3 押送与营救） */
    this.escorts = new Map();
    this.escortSequence = 0;
    /** @type {Map<string, Object>} heroId → 武将战俘状态（P4 被俘/赎金/招降/处斩/释放） */
    this.heroStates = new Map();
    /** @type {Map<string, Object>} heroId → 招募英雄装备/技能等长期角色数据 */
    this.heroLoadouts = new Map();
    /** @type {Map<string, Object>} heroId → 图鉴遭遇/当前处置（不保存完整履历） */
    this.handbookEncounters = new Map();
    /** @type {Map<string, Object>} battleId|resultId|heroId → 唯一战役结局 */
    this.heroBattleOutcomes = new Map();
    /** @type {Map<string, Object>} heroId → 本月未决的 AI 赎金报价（D15：每月弹窗询问） */
    this.heroRansomOffers = new Map();
    /** @type {Array<Object>} 释放/招降/逃跑/死亡/出售等流水（限长） */
    this.ledger = [];
    this.maxLedgerEntries = Math.max(100, Math.floor(num(options.maxLedgerEntries, 1000)));
  }

  _emit(event, payload) {
    this.onEvent?.(event, payload);
  }

  _sourceKey(battleId, resultId = null) {
    if (battleId == null || String(battleId) === '') return '';
    return `${String(battleId)}|${resultId != null ? String(resultId) : ''}`;
  }

  _pool(armyId, { create = false } = {}) {
    const key = String(armyId || '');
    if (!key) return null;
    let pool = this.pools.get(key) || null;
    if (!pool && create) {
      pool = { count: 0, heroes: [], updatedDay: null };
      this.pools.set(key, pool);
    }
    return pool;
  }

  getPrisoners(armyId) {
    const pool = this._pool(armyId);
    return pool ? Math.max(0, Math.floor(num(pool.count, 0))) : 0;
  }

  getPool(armyId) {
    const pool = this._pool(armyId);
    if (!pool) return null;
    return {
      ...clone(pool),
      count: Math.max(0, Math.floor(num(pool.count, 0))),
      prisonCityId: pool.prisonCityId != null ? String(pool.prisonCityId) : null,
      originFactionId: pool.originFactionId != null ? String(pool.originFactionId) : null,
      prisonRound: Math.max(0, Math.floor(num(pool.prisonRound, 0)))
    };
  }

  _cityPrison(cityId, { create = false } = {}) {
    const key = cityId != null ? String(cityId) : '';
    if (!key) return null;
    let prison = this.cityPrisons.get(key) || null;
    if (!prison && create) {
      prison = {
        cityId: key,
        count: 0,
        heroes: [],
        ownerFactionId: null,
        originFactionId: null,
        prisonRound: 0,
        nextPrisonRecruitDay: null,
        lastSettledDay: null,
        updatedDay: null
      };
      this.cityPrisons.set(key, prison);
    }
    return prison;
  }

  getCityPrison(cityId) {
    const prison = this._cityPrison(cityId);
    return prison ? clone(prison) : null;
  }

  listCityPrisons({ factionId = null } = {}) {
    return [...this.cityPrisons.values()]
      .filter(prison => factionId == null
        || prison.ownerFactionId == null
        || String(prison.ownerFactionId) === String(factionId))
      .map(clone);
  }

  listHeroesAtCity(cityId) {
    return [...(this._cityPrison(cityId)?.heroes || [])];
  }

  /**
   * 合并同一逻辑城市的显式 ID 别名（世界节点 ID / ref.id / cityState.id）。
   * 只合并调用方一次传入的已知别名，不按名称或前缀猜测城市；canonical 缺省取首个 ID。
   */
  consolidateCityPrisons({ cityIds = [], canonicalCityId = null } = {}) {
    const ids = [...new Set((Array.isArray(cityIds) ? cityIds : [])
      .filter(id => id != null && String(id))
      .map(String))];
    if (ids.length === 0) return null;
    const canonical = canonicalCityId != null && ids.includes(String(canonicalCityId))
      ? String(canonicalCityId)
      : ids[0];
    const hasExisting = ids.some(id => this.cityPrisons.has(id));
    if (!hasExisting) return null;
    const target = this._cityPrison(canonical, { create: true });
    for (const id of ids) {
      if (id === canonical) continue;
      const source = this.cityPrisons.get(id);
      if (!source) continue;
      target.count += Math.max(0, Math.floor(num(source.count, 0)));
      target.heroes = [...new Set([...(target.heroes || []), ...(source.heroes || [])])];
      target.ownerFactionId = target.ownerFactionId ?? source.ownerFactionId ?? null;
      target.originFactionId = target.originFactionId ?? source.originFactionId ?? null;
      target.prisonRound = Math.max(target.prisonRound || 0, source.prisonRound || 0);
      target.nextPrisonRecruitDay = [target.nextPrisonRecruitDay, source.nextPrisonRecruitDay]
        .filter(value => value != null).reduce((min, value) => Math.min(min, Number(value)), Infinity);
      if (!Number.isFinite(target.nextPrisonRecruitDay)) target.nextPrisonRecruitDay = null;
      target.lastSettledDay = [target.lastSettledDay, source.lastSettledDay]
        .filter(value => value != null).reduce((max, value) => Math.max(max, Number(value)), -Infinity);
      if (!Number.isFinite(target.lastSettledDay)) target.lastSettledDay = null;
      target.updatedDay = this.getDay();
      for (const heroId of source.heroes || []) {
        const state = this.heroStates.get(heroId);
        if (state?.status === 'captured') {
          this._setHeroState({ ...state, locationCityId: canonical, armyId: null });
        }
      }
      this.cityPrisons.delete(id);
    }
    return clone(target);
  }

  /** 城市监狱批量释放：外部城市/声望效果成功后才扣城市池。 */
  releaseFromCity({ cityId = null, count = 1, armyId = null, ...effects } = {}) {
    const prison = this._cityPrison(cityId);
    if (!prison) return { ok: false, code: 'prisonMissing' };
    const amount = Math.max(1, Math.floor(num(count, 0)));
    if (prison.count < amount) {
      return { ok: false, code: 'insufficientPrisoners', available: prison.count };
    }
    const result = this.release({
      armyId: `city:${prison.cityId}`, count: amount, cityId: prison.cityId,
      skipArmyPool: true, ...effects
    });
    if (result?.ok === false) return result;
    prison.count -= amount;
    prison.updatedDay = this.getDay();
    return { ...result, armyId: armyId || null, remaining: prison.count };
  }

  /** 城市监狱批量处决：外部声望效果成功后才扣城市池。 */
  executeFromCity({ cityId = null, count = 1, ...effects } = {}) {
    const prison = this._cityPrison(cityId);
    if (!prison) return { ok: false, code: 'prisonMissing' };
    const amount = Math.max(1, Math.floor(num(count, 0)));
    if (prison.count < amount) {
      return { ok: false, code: 'insufficientPrisoners', available: prison.count };
    }
    const reputation = Math.max(0, Math.floor(num(effects.reputationPenalty, this.config.execute.reputationPenaltyPerBatch)));
    const morale = Math.max(0, Math.floor(num(effects.moralePenalty, this.config.execute.moralePenaltyPerBatch)));
    if (this.executeEffects) {
      const delivered = this.executeEffects({
        armyId: null, cityId: prison.cityId, count: amount,
        reputationPenalty: reputation, moralePenalty: morale
      });
      if (delivered?.ok === false) return delivered;
    }
    prison.count -= amount;
    prison.updatedDay = this.getDay();
    const entry = {
      type: 'cityPrisonExecuted', cityId: prison.cityId, count: amount,
      reputationPenalty: reputation, moralePenalty: morale,
      day: this.getDay(), at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.executed', entry);
    return { ok: true, ...entry, remaining: prison.count };
  }

  /** 玩家抵达城市后，把城市监狱中的俘虏/武将提回指定军团；禁止远程调用由命令端口校验。 */
  extractFromCity({ cityId = null, armyId = null, count = null, heroIds = null, day = null } = {}) {
    const prison = this._cityPrison(cityId);
    if (!prison) return { ok: false, code: 'prisonMissing' };
    if (!armyId) return { ok: false, code: 'armyIdRequired' };
    const amount = count == null ? prison.count : Math.max(0, Math.floor(num(count, 0)));
    if (amount <= 0 && !Array.isArray(heroIds)) return { ok: false, code: 'invalidCount' };
    if (amount > prison.count) {
      return { ok: false, code: 'insufficientPrisoners', available: prison.count };
    }
    const requestedHeroes = heroIds == null
      ? [...prison.heroes]
      : [...new Set(heroIds.map(String))].filter(id => prison.heroes.includes(id));
    const target = this._pool(armyId, { create: true });
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    prison.count -= amount;
    prison.heroes = prison.heroes.filter(id => !requestedHeroes.includes(id));
    prison.updatedDay = currentDay;
    target.count += amount;
    target.heroes = [...new Set([...(target.heroes || []), ...requestedHeroes])];
    target.prisonCityId = null;
    target.prisonFactionId = null;
    target.updatedDay = currentDay;
    for (const heroId of requestedHeroes) {
      const state = this.heroStates.get(heroId);
      if (state) this._setHeroState({ ...state, armyId: String(armyId), locationCityId: null });
    }
    const entry = {
      type: 'prisonExtracted', cityId: prison.cityId, armyId: String(armyId),
      count: amount, heroIds: requestedHeroes, day: currentDay, at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.extracted', entry);
    return { ok: true, ...entry, remaining: prison.count, prisoners: target.count };
  }

  listPools() {
    return [...this.pools.entries()].map(([armyId, pool]) => ({
      armyId,
      count: this.getPrisoners(armyId),
      heroes: clone(pool.heroes || []),
      updatedDay: pool.updatedDay ?? null
    }));
  }

  getCapacity(armyId) {
    const cap = Math.max(0, Math.floor(num(this.getCommandCap?.({ armyId }), 0)));
    return Math.max(
      Math.max(0, Math.floor(num(this.config.minCapacity, 8))),
      Math.floor(cap / Math.max(1, num(this.config.capacityDivisor, 10)))
    );
  }

  getOverflow(armyId, incoming = 0) {
    return Math.max(0, this.getPrisoners(armyId) + Math.max(0, Math.floor(num(incoming, 0)))
      - this.getCapacity(armyId));
  }

  /**
   * 战斗胜利后入账。source 已存在时幂等返回；同 battleId 不同 resultId 视为不同来源。
   * @param {Object} input
   * @param {string} input.armyId
   * @param {string} input.battleId
   * @param {string} [input.resultId]
   * @param {number} [input.count]
   * @param {number} [input.day]
   * @param {Object} [input.meta]
   * @returns {{ok:boolean, idempotent?:boolean, code?:string, count?:number, accepted?:number, overflow?:number}}
   */
  admit({ armyId = null, battleId = null, resultId = null, count = 0, day = null, meta = null, originFactionId = null, heroIds = [] } = {}) {
    const key = this._sourceKey(battleId, resultId);
    if (!key) return { ok: false, code: 'battleIdRequired' };
    if (!armyId) return { ok: false, code: 'armyIdRequired' };
    const amount = Math.max(0, Math.floor(num(count, 0)));
    const previous = this.sources.get(key);
    if (previous) {
      return {
        ok: true,
        idempotent: true,
        sourceKey: key,
        battleId: String(battleId),
        resultId: resultId != null ? String(resultId) : null,
        count: previous.count,
        accepted: previous.accepted,
        overflow: Math.max(0, previous.overflow || 0)
      };
    }
    const pool = this._pool(armyId, { create: true });
    const capacity = this.getCapacity(armyId);
    const room = Math.max(0, capacity - pool.count);
    // 战后允许临时超容：全部俘虏先进入军团池，overflow 只是“必须在战果处理中
    // 释放/杀到容量内”的待处理数量；resolveOverflow 仍从同一个池子扣减。
    const accepted = Math.min(room, amount);
    pool.count += amount;
    const overflow = Math.max(0, pool.count - capacity);
    if (originFactionId != null && String(originFactionId)) pool.originFactionId = String(originFactionId);
    if (Array.isArray(heroIds) && heroIds.length > 0) {
      pool.heroes = [...new Set([...(pool.heroes || []), ...heroIds.map(String)])];
    }
    pool.updatedDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const entry = {
      sourceKey: key,
      battleId: String(battleId),
      resultId: resultId != null ? String(resultId) : null,
      armyId: String(armyId),
      count: amount,
      accepted,
      overflow,
      day: pool.updatedDay,
      at: this.now(),
      meta: clone(meta)
    };
    this.sources.set(key, entry);
    this._appendLedger({ type: 'admit', ...entry });
    this._emit('prisoner.admitted', entry);
    return { ok: true, sourceKey: key, ...entry, count: amount, prisoners: pool.count, capacity };
  }

  /** 取某来源尚待处理的超额数（战果卡关闭前必须清零由调用方决定是否强制）。 */
  getPendingOverflow(battleId, resultId = null) {
    const source = this.sources.get(this._sourceKey(battleId, resultId));
    return Math.max(0, source?.overflow || 0);
  }

  _consume(armyId, count) {
    const pool = this._pool(armyId);
    const amount = Math.max(0, Math.floor(num(count, 0)));
    if (!pool || amount <= 0) return { ok: false, code: 'invalidCount' };
    if (pool.count < amount) return { ok: false, code: 'insufficientPrisoners', available: pool.count };
    pool.count -= amount;
    pool.updatedDay = this.getDay();
    return { ok: true, count: amount };
  }

  /**
   * 处理超额：释放或杀俘。调用方显式指定 sourceKey 时同时清掉该来源的 overflow。
   */
  resolveOverflow({ armyId = null, battleId = null, resultId = null, action = null, count = 0, ...effects } = {}) {
    const source = this.sources.get(this._sourceKey(battleId, resultId));
    const amount = Math.max(0, Math.floor(num(count, 0)));
    if (!['release', 'execute'].includes(action)) return { ok: false, code: 'invalidOverflowAction' };
    if (source && amount > source.overflow) return { ok: false, code: 'overflowExceeded', overflow: source.overflow };
    const result = action === 'release'
      ? this.release({ armyId, count: amount, battleId, resultId, ...effects })
      : this.execute({ armyId, count: amount, ...effects });
    if (result.ok !== true) return result;
    if (source) source.overflow = Math.max(0, source.overflow - amount);
    return { ...result, sourceOverflow: source?.overflow ?? 0 };
  }

  /** 释放：先提交城市/声望外部效果，成功后才扣俘虏。 */
  release({
    armyId = null, count = 1, cityId = null, moraleGain = null, reputationGain = null,
    reason = 'release', skipArmyPool = false, battleId = null, resultId = null
  } = {}) {
    const amount = Math.max(1, Math.floor(num(count, 0)));
    if (!skipArmyPool && this.getPrisoners(armyId) < amount) {
      return { ok: false, code: 'insufficientPrisoners', available: this.getPrisoners(armyId) };
    }
    const ratio = clamp(amount / Math.max(1, num(this.config.release.reputationPerPrisoners, 50)), 0, 1);
    const reputation = reputationGain != null
      ? Math.max(0, Math.floor(num(reputationGain, 0)))
      : Math.max(
        this.config.release.minReputation,
        Math.min(this.config.release.maxReputation, Math.ceil(ratio * this.config.release.maxReputation))
      );
    const morale = moraleGain != null
      ? Math.max(0, Math.floor(num(moraleGain, 0)))
      : Math.max(
        this.config.release.minMorale,
        Math.min(this.config.release.maxMorale, Math.ceil(ratio * this.config.release.maxMorale))
      );
    let targetCityId = cityId != null && String(cityId) ? String(cityId) : null;
    if (!targetCityId && this.resolveReleaseCity) {
      // Q7：自动选城按 battleId/resultId 哈希；手动释放没有战斗来源时用释放前 pool 数
      // 构成批次种子，使同一军团多次释放分散到不同城市（纯函数、读档重放一致）。
      const releaseSeed = battleId != null
        ? { battleId, resultId }
        : { battleId: `release:${armyId}:${this.getPrisoners(armyId)}`, resultId: `n:${amount}` };
      const resolved = this.resolveReleaseCity({ armyId, count: amount, reason, ...releaseSeed });
      if (resolved?.ok === true && resolved.cityId) targetCityId = String(resolved.cityId);
    }
    if (targetCityId && this.releaseToCity) {
      const delivered = this.releaseToCity({ armyId, cityId: targetCityId, count: amount, moraleGain: morale, reputationGain: reputation });
      if (delivered?.ok === false) return delivered;
    } else if (!targetCityId && this.releaseInField) {
      const delivered = this.releaseInField({ armyId, count: amount, reason });
      if (delivered?.ok === false) return delivered;
    }
    const consumed = skipArmyPool ? { ok: true, count: amount } : this._consume(armyId, amount);
    if (!consumed.ok) return consumed;
    const entry = {
      type: 'release', armyId: String(armyId), count: amount, cityId: targetCityId,
      moraleGain: targetCityId ? morale : 0, reputationGain: targetCityId ? reputation : 0,
      releasedInField: targetCityId == null, reason, day: this.getDay(), at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.released', entry);
    return {
      ok: true, ...entry,
      prisoners: skipArmyPool ? null : this.getPrisoners(armyId)
    };
  }

  /** 杀俘：外部声望/民心/恐惧效果成功后才扣俘虏；不扣己方士气。 */
  execute({ armyId = null, count = 1, reputationPenalty = undefined, moralePenalty = undefined, reason = 'execute' } = {}) {
    const amount = Math.max(1, Math.floor(num(count, 0)));
    if (this.getPrisoners(armyId) < amount) {
      return { ok: false, code: 'insufficientPrisoners', available: this.getPrisoners(armyId) };
    }
    const reputation = Math.max(0, Math.floor(num(reputationPenalty, this.config.execute.reputationPenaltyPerBatch)));
    const morale = Math.max(0, Math.floor(num(moralePenalty, this.config.execute.moralePenaltyPerBatch)));
    if (this.executeEffects) {
      const delivered = this.executeEffects({ armyId, count: amount, reputationPenalty: reputation, moralePenalty: morale });
      if (delivered?.ok === false) return delivered;
    }
    const consumed = this._consume(armyId, amount);
    if (!consumed.ok) return consumed;
    const entry = {
      type: 'execute', armyId: String(armyId), count: amount,
      reputationPenalty: reputation, moralePenalty: morale, reason, day: this.getDay(), at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.executed', entry);
    return { ok: true, ...entry, prisoners: this.getPrisoners(armyId) };
  }

  /**
   * 过夜招降。只由主动扎营/休整/剧情过夜调用；调用方负责同日幂等键。
   * @returns {Object} { ok, processed, recruited, escaped, remaining, stopped, reason, cost }
   */
  recruitOvernight({ armyId = null, day = null, force = false } = {}) {
    const pool = this._pool(armyId);
    return this._recruitFromPool({ pool, armyId, day, force, sourceType: 'army' });
  }

  _recruitFromPool({ pool, armyId, day = null, force = false, sourceType = 'army', cityId = null } = {}) {
    if (!pool || pool.count <= 0) return { ok: true, processed: 0, recruited: 0, escaped: 0, remaining: 0, skipped: true, code: 'noPrisoners' };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    if (!force && pool.lastRecruitDay != null && pool.lastRecruitDay >= currentDay) {
      return { ok: true, processed: 0, recruited: 0, escaped: 0, remaining: pool.count, skipped: true, code: 'alreadyRested' };
    }
    if (this.canRecruit) {
      const gate = this.canRecruit({ armyId: String(armyId), day: currentDay });
      if (gate?.ok === false) return { ...gate, remaining: pool.count };
    }
    const cap = Math.max(0, Math.floor(num(this.getCommandCap?.({ armyId }), 0)));
    const troops = Math.max(0, Math.floor(num(this.getTroops?.({ armyId }), 0)));
    const room = Math.max(0, cap - troops);
    if (room <= 0) {
      return { ok: false, code: 'legionFull', message: '当前已达领兵上限，无法招降。', remaining: pool.count, cap, troops };
    }
    const cfg = this.config.recruit;
    const ratio = clamp(num(this.rng(), 0.5), 0, 1);
    const quota = Math.max(1, Math.floor(room * (cfg.minRatio + (cfg.maxRatio - cfg.minRatio) * ratio)));
    const processed = Math.min(pool.count, quota);
    const attrs = this.getAttributes?.({ armyId: String(armyId) }) || {};
    const command = Math.max(0, num(attrs.command, 0));
    const politics = Math.max(0, num(attrs.politics, 0));
    const chance = clamp(
      cfg.baseChance + command * cfg.commandChance + politics * cfg.politicsChance,
      0, cfg.maxChance
    );
    const escapeChance = clamp(
      cfg.baseEscapeChance - command * cfg.commandEscapeReduction,
      cfg.minEscapeChance, 1
    );
    const foodCost = processed * cfg.foodCostPerRecruit;
    const coinCost = processed * cfg.coinCostPerRecruit;

    let recruited = 0;
    let escaped = 0;
    for (let index = 0; index < processed; index += 1) {
      const roll = num(this.rng(), 0);
      if (roll < chance) recruited += 1;
      else if (roll > 1 - escapeChance) escaped += 1;
    }
    const costContext = { armyId: String(armyId), count: processed, food: foodCost, coin: coinCost, day: currentDay };
    // 只读预检：资源不足时不增员、不扣池。
    if (this.checkRecruitCost) {
      const affordable = this.checkRecruitCost(costContext);
      if (affordable?.ok === false) return { ...affordable, remaining: pool.count, processed: 0 };
    }
    // 外部增员按实际成功数提交；若领军余量在提交时变化，以端口返回 added 为准。
    let added = recruited;
    if (recruited > 0 && this.reinforceArmy) {
      const reinforced = this.reinforceArmy({ armyId: String(armyId), count: recruited, reason: 'prisonerRecruit' });
      if (reinforced?.ok === false) return { ...reinforced, remaining: pool.count, processed: 0 };
      added = Math.max(0, Math.floor(num(reinforced.added, recruited)));
      if (added < recruited) {
        // 端口只接收了部分：未入账的名额保持关押，不凭空删除。
        recruited = added;
      }
    }
    // 增员成功后扣物资；若扣款失败必须回滚已增员，否则会出现「兵已加、俘虏未扣、资源未扣」。
    if (this.consumeRecruitCost) {
      const paid = this.consumeRecruitCost(costContext);
      if (paid?.ok === false) {
        if (added > 0 && this.rollbackReinforce) {
          const rolledBack = this.rollbackReinforce({ armyId: String(armyId), count: added, reason: 'prisonerRecruitRefund' });
          if (rolledBack?.ok === false) {
            this._appendLedger({
              type: 'prisonRecruitRollbackFailed', armyId: String(armyId),
              count: added, code: rolledBack.code || 'rollbackFailed', day: currentDay, at: this.now()
            });
          }
        }
        return { ...paid, remaining: pool.count, processed: 0, reinforcementRolledBack: added > 0 };
      }
    }
    // 未招降也未逃跑的人继续关押；只从池中移除招降成功与逃跑者。
    pool.count = Math.max(0, pool.count - recruited - escaped);
    pool.lastRecruitDay = currentDay;
    pool.updatedDay = currentDay;
    const entry = {
      type: sourceType === 'cityPrison' ? 'cityPrisonRecruit' : 'overnightRecruit',
      armyId: String(armyId), cityId, day: currentDay, processed,
      recruited, escaped, remaining: pool.count, foodCost, coinCost, chance, escapeChance,
      at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.recruited', entry);
    return { ok: true, ...entry, prisoners: pool.count };
  }

  /** 随军俘虏每日粮耗（城市监狱中的池子由 prisonCityId 标记，不占军团军粮）。 */
  getDailyFoodConsumption(armyId, perPrisoner = 0.4) {
    const pool = this._pool(armyId);
    if (!pool || pool.prisonCityId) return 0;
    return Math.ceil(pool.count * Math.max(0, num(perPrisoner, 0)) * 1000) / 1000;
  }

  /** 俘虏拖累行军的速度倍率：1 - min(上限, 俘虏/总兵 × 系数)。 */
  getMarchSpeedMultiplier(armyId) {
    const prisoners = this.getPrisoners(armyId);
    if (prisoners <= 0) return 1;
    const troops = Math.max(1, Math.floor(num(this.getTroops?.({ armyId }), 0)));
    const ratio = prisoners / troops;
    const slowdown = Math.min(
      Math.max(0, num(this.config.speedSlowdownMax, 0.3)),
      ratio * Math.max(0, num(this.config.speedSlowdownPerRatio, 0.6))
    );
    return Math.max(0.1, 1 - slowdown);
  }

  /**
   * 断粮日结：俘虏独立判定逃跑/死亡，不占用士兵逃散公式。
   * @returns {{escaped:number, dead:number, remaining:number}}
   */
  settleStarvation(armyId, { severity = 0, day = null } = {}) {
    const pool = this._pool(armyId);
    if (!pool || pool.count <= 0 || pool.prisonCityId) return { escaped: 0, dead: 0, remaining: pool?.count || 0 };
    const cfg = this.config.starvation;
    const rate = clamp(
      num(cfg.baseEscapeRate, 0.08) + Math.max(0, num(severity, 0)) * 0.03,
      0, num(cfg.maxEscapeRate, 0.35)
    );
    const lost = Math.min(pool.count, Math.max(1, Math.round(pool.count * rate)));
    const dead = Math.floor(lost * clamp(num(cfg.deathShare, 0.35), 0, 1));
    const escaped = lost - dead;
    pool.count -= lost;
    pool.updatedDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const entry = {
      type: 'starvation', armyId: String(armyId), day: pool.updatedDay,
      escaped, dead, remaining: pool.count, at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.starved', entry);
    return { escaped, dead, remaining: pool.count };
  }

  /** AI：战后先尝试一次招降（资源/领兵上限由端口门禁决定）。
   *  P3：若押送端口齐备且还有俘虏，改为派押送队运往最近己方城市监狱；
   *  端口缺失（旧装配/单测）时维持直接入狱的 P2 行为。 */
  settleAiAfterBattle(armyId, { day = null } = {}) {
    const pool = this._pool(armyId);
    if (!pool || (pool.count <= 0 && (pool.heroes || []).length === 0)) return { ok: true, skipped: true };
    if (pool.prisonCityId) return { ok: true, skipped: true, prisonCityId: pool.prisonCityId };
    let recruited = null;
    if (this.config.ai.recruitOnCapture && pool.count > 0) {
      recruited = this.recruitOvernight({ armyId, day, force: true });
    }
    const city = this.resolvePrisonCity?.({ armyId, day }) || null;
    const canEscort = Boolean(city?.cityId && this.getArmyContext && this.deductGuards && this.registerEscortUnit);
    const poolHeroes = [...(pool.heroes || [])];
    if (canEscort && (pool.count > 0 || poolHeroes.length > 0)) {
      const escort = this.createEscort({
        ownerArmyId: armyId,
        originFactionId: pool.originFactionId || null,
        count: pool.count,
        heroIds: poolHeroes,
        destinationCityId: city.cityId,
        day
      });
      if (escort?.ok === true) {
        return { ok: true, recruited, escortId: escort.escortId, remaining: pool.count };
      }
      return { ok: false, code: escort?.code || 'escortCreationFailed', recruited, remaining: pool.count };
    }
    if (city?.cityId) {
      const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
      const prison = this._cityPrison(city.cityId, { create: true });
      const transferred = pool.count;
      prison.count += transferred;
      prison.heroes = [...new Set([...(prison.heroes || []), ...(pool.heroes || [])])];
      prison.ownerFactionId = city.factionId || prison.ownerFactionId || null;
      prison.recruitArmyId = armyId;
      prison.nextPrisonRecruitDay = currentDay
        + Math.max(1, Math.floor(num(this.config.ai.prisonRecruitIntervalDays, 30)));
      pool.count = 0;
      pool.heroes = [];
      pool.prisonCityId = null;
      pool.prisonFactionId = null;
      this._appendLedger({
        type: 'prisonTransfer', armyId: String(armyId), cityId: prison.cityId,
        count: transferred, day: currentDay, at: this.now()
      });
      return { ok: true, recruited, prisonCityId: prison.cityId, remaining: pool.count };
    }
    return { ok: true, recruited, prisonCityId: null, remaining: pool.count };
  }

  // ─── P3 押送队 ──────────────────────────────────────────

  _escortConfig() {
    return this.config.escort || DEFAULT_PRISONER_CONFIG.escort;
  }

  listEscorts() {
    return [...this.escorts.values()].map(clone);
  }

  getEscort(escortId) {
    return clone(this.escorts.get(String(escortId || '')) || null);
  }

  /**
   * 从军团抽调护卫并派出押送队：俘虏从军团池转入押送队，抵达城市后入狱。
   * 顺序：预检俘虏 → 扣护卫 → 注册大地图单位（失败则回滚护卫与池）。
   */
  createEscort({
    ownerArmyId = null,
    ownerFactionId = null,
    originFactionId = null,
    count = 0,
    guards = null,
    position = null,
    destinationCityId = null,
    heroIds = [],
    day = null
  } = {}) {
    const pool = this._pool(ownerArmyId);
    const amount = Math.max(0, Math.floor(num(count, 0)));
    const requestedHeroes = [...new Set((Array.isArray(heroIds) ? heroIds : []).map(id => String(id)))]
      .filter(heroId => (pool?.heroes || []).includes(heroId));
    if (!pool || (amount <= 0 && requestedHeroes.length === 0)) {
      return { ok: false, code: pool ? 'invalidCount' : 'unknownArmy' };
    }
    if (pool.count < amount) return { ok: false, code: 'insufficientPrisoners', available: pool.count };
    const cfg = this._escortConfig();
    const context = this.getArmyContext?.({ armyId: String(ownerArmyId) }) || {};
    const factionId = ownerFactionId || context.factionId || null;
    const desiredGuards = guards != null
      ? Math.max(0, Math.floor(num(guards, 0)))
      : clamp(
        Math.ceil(amount * num(cfg.guardRatio, 0.2)),
        Math.max(0, num(cfg.minGuards, 1)),
        Math.max(1, num(cfg.maxGuards, 20))
      );
    let appliedGuards = 0;
    if (desiredGuards > 0) {
      if (!this.deductGuards) return { ok: false, code: 'escortGuardsUnavailable' };
      const deducted = this.deductGuards({ armyId: String(ownerArmyId), count: desiredGuards });
      if (deducted?.ok === false) return deducted;
      appliedGuards = Math.max(0, Math.floor(num(deducted?.applied, desiredGuards)));
      if (appliedGuards <= 0) return { ok: false, code: 'escortGuardsUnavailable' };
    }
    const escortId = `escort.${ownerArmyId}.${++this.escortSequence}`;
    const escort = {
      escortId,
      ownerArmyId: String(ownerArmyId),
      ownerFactionId: factionId,
      originFactionId: originFactionId || pool.originFactionId || null,
      count: amount,
      guards: appliedGuards,
      heroIds: requestedHeroes,
      position: position || context.position || null,
      destinationCityId: destinationCityId != null ? String(destinationCityId) : null,
      status: 'marching',
      day: day != null ? Math.floor(num(day, this.getDay())) : this.getDay(),
      createdAt: this.now()
    };
    pool.count -= amount;
    if (requestedHeroes.length > 0) {
      pool.heroes = (pool.heroes || []).filter(heroId => !requestedHeroes.includes(heroId));
    }
    pool.updatedDay = escort.day;
    if (this.registerEscortUnit) {
      const registered = this.registerEscortUnit({ ...escort });
      if (registered?.ok === false) {
        pool.count += amount;
        if (requestedHeroes.length > 0) {
          pool.heroes = [...new Set([...(pool.heroes || []), ...requestedHeroes])];
        }
        this.escortSequence -= 1;
        if (appliedGuards > 0) {
          // 护卫退款失败（如领兵上限导致 reinforceArmy 拒绝）必须记账，不能静默丢兵。
          const refunded = this.reinforceArmy
            ? this.reinforceArmy({ armyId: String(ownerArmyId), count: appliedGuards, reason: 'escortGuardsRefund' })
            : { ok: false, code: 'reinforcePortMissing' };
          if (refunded?.ok === false) {
            this._appendLedger({
              type: 'escortGuardRefundFailed',
              escortId, armyId: String(ownerArmyId), count: appliedGuards,
              code: refunded.code || 'guardRefundFailed', day: escort.day, at: this.now()
            });
          }
        }
        return registered;
      }
    }
    this.escorts.set(escortId, escort);
    this._appendLedger({ type: 'escortCreated', ...escort });
    try {
      this._emit('prisoner.escortCreated', escort);
    } catch (error) {
      // 押送账已建立：通知失败不回滚（否则会留下已注册单位与重复退款），只记账。
      this._appendLedger({
        type: 'escortCreateNotifyFailed', escortId,
        message: String(error?.message || error), at: this.now()
      });
    }
    return { ok: true, escortId, escort: clone(escort), prisoners: pool.count };
  }

  /** 推进押送队位置；到达目标城市后入狱。 */
  moveEscort(escortId, { position = null, arrived = false, day = null } = {}) {
    const id = String(escortId || '');
    const escort = this.escorts.get(id);
    if (!escort) return null;
    if (position) escort.position = { x: num(position.x, 0), y: num(position.y, 0) };
    if (arrived) return this.arriveEscort(id, { day });
    return clone(escort);
  }

  arriveEscort(escortId, { day = null } = {}) {
    const id = String(escortId || '');
    const escort = this.escorts.get(id);
    if (!escort) return { ok: false, code: 'escortMissing' };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const pool = this._pool(escort.ownerArmyId, { create: true });
    let prison = null;
    if (escort.destinationCityId) {
      prison = this._cityPrison(escort.destinationCityId, { create: true });
      prison.count += escort.count;
      prison.heroes = [...new Set([...(prison.heroes || []), ...(escort.heroIds || [])])];
      prison.ownerFactionId = this.getCityFaction?.({ cityId: escort.destinationCityId })
        || escort.ownerFactionId
        || prison.ownerFactionId
        || null;
      prison.originFactionId = escort.originFactionId || prison.originFactionId || null;
      prison.recruitArmyId = escort.ownerArmyId || prison.recruitArmyId || null;
      prison.updatedDay = currentDay;
      if (prison.nextPrisonRecruitDay == null) {
        prison.nextPrisonRecruitDay = currentDay
          + Math.max(1, Math.floor(num(this.config.ai.prisonRecruitIntervalDays, 30)));
      }
      for (const heroId of escort.heroIds || []) {
        const state = this.heroStates.get(heroId);
        if (state) {
          this._setHeroState({
            ...state, armyId: null, locationCityId: prison.cityId,
            prisonFactionId: prison.ownerFactionId
          });
        }
      }
      // 若来源池仍有普通俘虏（例如只押送部分），保持随军；本次押送数量已从 createEscort 扣除。
      pool.prisonCityId = null;
      pool.prisonFactionId = null;
    } else {
      pool.count += escort.count;
      if (Array.isArray(escort.heroIds) && escort.heroIds.length > 0) {
        pool.heroes = [...new Set([...(pool.heroes || []), ...escort.heroIds])];
      }
    }
    pool.updatedDay = currentDay;
    this.escorts.delete(id);
    this.unregisterEscortUnit?.({ escortId: id, ...escort });
    const entry = {
      type: 'escortArrived', escortId: id, armyId: escort.ownerArmyId,
      cityId: escort.destinationCityId || null, count: escort.count,
      heroIds: [...(escort.heroIds || [])], day: currentDay, at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.escortArrived', entry);
    return {
      ok: true, ...entry,
      prisoners: prison ? prison.count : pool.count,
      cityPrison: prison ? clone(prison) : null
    };
  }

  /**
   * 押送队被击败：俘虏四散。
   * - 胜方阵营与俘虏原属阵营一致 → 救回并补充胜方军团（rescuePrisoners）；
   * - 否则部分化为盗匪（spawnBandits），其余流散。
   */
  defeatEscort(escortId, { winnerArmyId = null, winnerFactionId = null, day = null } = {}) {
    const id = String(escortId || '');
    const escort = this.escorts.get(id);
    if (!escort) {
      // 已结算过的押送队：返回原流水，禁止重试时重复生成流散/盗匪或重复救回。
      const previous = [...this.ledger].reverse().find(entry =>
        entry?.type === 'escortDefeated' && String(entry.escortId) === id) || null;
      if (previous) return { ok: true, idempotent: true, ...clone(previous) };
      return { ok: false, code: 'escortMissing' };
    }
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const sameFaction = escort.originFactionId != null && winnerFactionId != null
      && String(winnerFactionId) === String(escort.originFactionId);
    let rescued = sameFaction ? escort.count : 0;
    let heroesRescued = sameFaction ? [...(escort.heroIds || [])] : [];
    if ((rescued > 0 || heroesRescued.length > 0) && this.rescuePrisoners) {
      const delivered = this.rescuePrisoners({
        armyId: winnerArmyId,
        count: rescued,
        heroIds: heroesRescued,
        day: currentDay,
        escortId: id
      });
      if (delivered?.ok === false) {
        rescued = 0;
        heroesRescued = [];
      } else {
        rescued = Math.max(0, Math.floor(num(delivered?.rescued ?? delivered?.added, rescued)));
        if (Array.isArray(delivered?.heroIds)) heroesRescued = delivered.heroIds.map(String);
      }
    } else if ((rescued > 0 || heroesRescued.length > 0) && !this.rescuePrisoners) {
      rescued = 0;
      heroesRescued = [];
    }
    const rescuedHeroSet = new Set(heroesRescued);
    const releasedHeroes = (escort.heroIds || []).filter(heroId => !rescuedHeroSet.has(heroId));
    for (const heroId of heroesRescued) {
      const heroState = {
        heroId, status: 'rescued',
        factionId: escort.originFactionId || null,
        armyId: winnerArmyId != null ? String(winnerArmyId) : null,
        originFactionId: escort.originFactionId || null, day: currentDay, at: this.now()
      };
      this._setHeroState(heroState);
      this.onHeroStateChanged?.(heroState);
    }
    for (const heroId of releasedHeroes) {
      const heroState = {
        heroId, status: 'released',
        factionId: escort.originFactionId || null, armyId: null,
        originFactionId: escort.originFactionId || null, day: currentDay, at: this.now()
      };
      this._setHeroState(heroState);
      this.releaseHero?.({ heroId, factionId: heroState.factionId, day: currentDay });
      this.onHeroStateChanged?.(heroState);
    }
    const scatterTotal = Math.max(0, escort.count - rescued);
    const bandits = Math.min(
      scatterTotal,
      Math.floor(scatterTotal * clamp(num(this._escortConfig().banditShare, 0.3), 0, 1))
    );
    if (bandits > 0 && this.spawnBandits) {
      this.spawnBandits({ position: escort.position || null, count: bandits, escortId: id });
    }
    const dispersed = scatterTotal - bandits;
    this.escorts.delete(id);
    this.unregisterEscortUnit?.({ escortId: id, ...escort });
    const entry = {
      type: 'escortDefeated', escortId: id, ownerArmyId: escort.ownerArmyId,
      winnerArmyId: winnerArmyId != null ? String(winnerArmyId) : null,
      winnerFactionId: winnerFactionId != null ? String(winnerFactionId) : null,
      count: escort.count, rescued, bandits, dispersed,
      heroesRescued, heroesReleased: releasedHeroes, day: currentDay, at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.escortDefeated', entry);
    return { ok: true, ...entry };
  }

  // ─── P4 武将战俘 ─────────────────────────────────────────

  _isHeroProtected(heroId, explicitFactionId = null) {
    const id = String(heroId || '');
    const cfg = this.config.hero || DEFAULT_PRISONER_CONFIG.hero;
    if ((cfg.protectedHeroes || []).map(String).includes(id)) return true;
    if (this.isHeroProtected?.({ heroId: id }) === true) return true;
    const info = this.getHeroInfo?.({ heroId: id }) || null;
    if (info?.protected === true) return true;
    const factionId = explicitFactionId != null ? String(explicitFactionId) : (info?.factionId || null);
    if (factionId && (cfg.protectedFactions || []).map(String).includes(factionId)) return true;
    return false;
  }

  _heroOutcomeKey(battleId, resultId, heroId) {
    return `${battleId != null ? String(battleId) : ''}|${resultId != null ? String(resultId) : ''}|${String(heroId || '')}`;
  }

  /** 军事指挥引用清理；只由被俘/死亡/失踪等离开原军团的结局触发。
   *  该端口是附带清理：返回失败或抛错都只记账，绝不阻断武将状态主提交。 */
  _clearCommander(heroId, armyId, reason, day) {
    if (!heroId || !armyId || !this.clearArmyCommander) return null;
    let result = null;
    try {
      result = this.clearArmyCommander({ heroId, armyId, reason, day });
    } catch (error) {
      result = {
        ok: false,
        code: 'commanderClearThrew',
        message: String(error?.message || error)
      };
    }
    if (result?.ok === false) {
      this._appendLedger({
        type: 'heroCommanderClearFailed', heroId, armyId, reason,
        code: result.code || 'commanderClearRejected',
        message: result.message || null, day, at: this.now()
      });
    }
    return result;
  }

  /**
   * 一场战役中一名武将只产生一种最终状态。调用方必须先确定唯一胜负与败方，
   * 不能在多个结算分支重复 roll。captured 仍复用 captureHero 的入池与保护语义。
   */
  resolveHeroBattleOutcome({
    heroId = null, battleId = null, resultId = null,
    captorArmyId = null, captorFactionId = null,
    loserArmyId = null, originFactionId = null,
    isCommander = false, hpRatio = 0, captorLevel = null,
    allowCapture = true, day = null, rng = null,
    capturePolicy = null, protected: protectedFlag = null
  } = {}) {
    const id = heroId != null ? String(heroId) : '';
    const battleKey = battleId != null ? String(battleId) : '';
    if (!id) return { ok: false, code: 'heroIdRequired' };
    if (!battleKey) return { ok: false, code: 'battleIdRequired' };
    const key = this._heroOutcomeKey(battleKey, resultId, id);
    const previous = this.heroBattleOutcomes.get(key);
    if (previous) {
      return { ok: true, idempotent: true, ...clone(previous), outcome: previous.status };
    }
    const info = this.getHeroInfo?.({ heroId: id }) || {};
    const policy = capturePolicy && typeof capturePolicy === 'object'
      ? capturePolicy
      : (info.capturePolicy || {});
    const protectedNow = protectedFlag === true || this._isHeroProtected(id, originFactionId);
    const roll = rollHeroBattleOutcome({
      ...info,
      isCommander: isCommander === true,
      hpRatio,
      captorLevel: captorLevel ?? info.captorLevel,
      capturePolicy: policy,
      protected: protectedNow,
      allowCapture: allowCapture !== false,
      rng: typeof rng === 'function'
        ? salt => clamp(rng(salt), 0, 1)
        : (salt => (this._rngInjected
          ? this.rng(salt)
          : seededRand(`${battleKey}|${resultId != null ? String(resultId) : ''}|${id}`, `hero.${salt}`)))
    }, this.config.hero);
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const baseState = {
      heroId: id,
      factionId: originFactionId != null ? String(originFactionId) : (info.factionId || null),
      originFactionId: originFactionId != null ? String(originFactionId) : (info.factionId || null),
      originArmyId: loserArmyId != null ? String(loserArmyId) : null,
      armyId: loserArmyId != null ? String(loserArmyId) : null,
      battleId: battleKey,
      resultId: resultId != null ? String(resultId) : null,
      day: currentDay,
      at: this.now()
    };
    let status = roll.outcome;
    let capture = null;
    if (status === 'captured') {
      if (!captorArmyId) return { ok: false, code: 'armyIdRequired' };
      capture = this.captureHero({
        heroId: id, captorArmyId, captorFactionId, originFactionId,
        originArmyId: loserArmyId,
        battleId: battleKey, resultId, day: currentDay
      });
      if (!capture?.ok) return capture;
      status = 'captured';
      baseState.armyId = String(captorArmyId);
      baseState.factionId = captorFactionId != null ? String(captorFactionId) : baseState.factionId;
    } else if (status === 'killed') {
      const state = { ...baseState, status: 'killed' };
      this._setHeroState(state);
      this.onHeroStateChanged?.(state);
      this._emit('prisoner.heroKilled', state);
    } else if (status === 'escaped') {
      const recoverDays = Math.max(0, Math.floor(num(this.config.hero.escapeRecoverDays, 3)));
      const state = {
        ...baseState,
        status: 'recovering',
        previousOutcome: 'escaped',
        recoverDay: currentDay + recoverDays
      };
      this._setHeroState(state);
      this.onHeroStateChanged?.(state);
      this._emit('prisoner.heroEscaped', state);
      // 持久结局是“恢复期”，escaped 只是 previousOutcome；记录/返回必须与 heroStates 一致。
      status = 'recovering';
    } else if (status === 'protected') {
      // 剧情保护不改写英雄状态：原剧情撤退/阵亡/登场仍由内容流程负责。
      const record = {
        ...baseState, status: 'protected', protected: true,
        captureChance: 0, rolls: roll.rolls
      };
      this.heroBattleOutcomes.set(key, record);
      return { ok: true, ...clone(record), outcome: 'protected' };
    }
    // captured 已在 captureHero 入池时清理过主将；此处再清会重复发 commanderCleared。
    if (status !== 'captured') {
      this._clearCommander(id, loserArmyId, status === 'recovering' ? 'escaped' : status, currentDay);
    }
    const record = {
      ...baseState,
      status,
      captureChance: roll.captureChance,
      rolls: roll.rolls,
      forced: roll.forced === true,
      recoverDay: status === 'recovering' ? this.heroStates.get(id)?.recoverDay ?? null : null
    };
    this.heroBattleOutcomes.set(key, record);
    this._appendLedger({ type: `heroBattle.${status}`, ...record });
    return {
      ok: true,
      ...clone(record),
      outcome: status,
      capture: capture ? clone(capture) : null
    };
  }

  /** 每日/跨日恢复逃脱武将；返回本次可重新登场的英雄。 */
  recoverEscapedHeroes({ day = null } = {}) {
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const recovered = [];
    for (const [heroId, state] of this.heroStates.entries()) {
      if (state?.status !== 'recovering') continue;
      if (state.recoverDay != null && currentDay < Number(state.recoverDay)) continue;
      const returned = this.returnEscapedHero?.({
        heroId, factionId: state.originFactionId || state.factionId || null,
        originArmyId: state.originArmyId || null, day: currentDay
      });
      if (returned?.ok === false) continue;
      const next = {
        ...state,
        status: 'escaped',
        recoveredDay: currentDay,
        armyId: returned?.armyId || null,
        locationNodeId: returned?.nodeId || null
      };
      this._setHeroState(next);
      recovered.push({ heroId, armyId: next.armyId, nodeId: next.locationNodeId });
      this._emit('prisoner.heroRecovered', next);
      this.onHeroStateChanged?.(next);
    }
    return { ok: true, day: currentDay, recovered };
  }

  /** 查找武将当前所在位置（军团池或押送队）。 */
  _findHeroLocation(heroId) {
    const id = String(heroId || '');
    for (const [armyId, pool] of this.pools.entries()) {
      if ((pool.heroes || []).includes(id)) {
        return {
          armyId, pool, escort: null, escortId: null,
          cityId: pool.prisonCityId || null,
          kind: pool.prisonCityId ? 'cityLegacy' : 'army'
        };
      }
    }
    for (const [cityId, prison] of this.cityPrisons.entries()) {
      if ((prison.heroes || []).includes(id)) {
        return { armyId: null, cityId, pool: prison, prison, escort: null, escortId: null, kind: 'city' };
      }
    }
    for (const escort of this.escorts.values()) {
      if ((escort.heroIds || []).includes(id)) {
        return { armyId: escort.ownerArmyId, pool: null, escort, escortId: escort.escortId };
      }
    }
    return null;
  }

  _removeHeroFromLocation(location, heroId) {
    if (!location) return;
    if (location.escort) {
      location.escort.heroIds = (location.escort.heroIds || []).filter(id => id !== heroId);
    } else if (location.pool) {
      location.pool.heroes = (location.pool.heroes || []).filter(id => id !== heroId);
    }
  }

  listHeroPrisoners(armyId) {
    const pool = this._pool(armyId);
    return pool ? [...(pool.heroes || [])] : [];
  }

  /** 将军团随军俘虏池并入另一军团（盗匪劫掠队 → 老巢等）；来源账仍按原战役幂等。 */
  mergePrisonPools({ fromArmyId = null, toArmyId = null } = {}) {
    const fromId = fromArmyId != null ? String(fromArmyId) : '';
    const toId = toArmyId != null ? String(toArmyId) : '';
    if (!fromId || !toId) return { ok: false, code: 'armyIdRequired' };
    if (fromId === toId) return { ok: true, count: 0, heroes: [] };
    const from = this._pool(fromId);
    if (!from || (from.count <= 0 && (from.heroes || []).length === 0)) {
      return { ok: true, count: 0, heroes: [] };
    }
    const to = this._pool(toId, { create: true });
    const count = from.count;
    const heroes = [...(from.heroes || [])];
    to.count += count;
    to.heroes = [...new Set([...(to.heroes || []), ...heroes])];
    to.originFactionId = to.originFactionId || from.originFactionId || null;
    to.updatedDay = this.getDay();
    from.count = 0;
    from.heroes = [];
    from.updatedDay = this.getDay();
    const currentDay = this.getDay();
    for (const heroId of heroes) {
      const state = this.heroStates.get(heroId);
      if (state?.status === 'captured') {
        this._setHeroState({
          ...state, armyId: toId, locationCityId: null, updatedDay: currentDay
        });
      }
    }
    return { ok: true, count, heroes };
  }

  /**
   * 营救某军团池中的全部俘虏（攻破盗匪/老巢）：普通兵经 rescuePrisoners 补入胜方，
   * 武将写 rescued 状态。外部补员失败时不动池子，禁止“营救成功但兵力/人消失”。
   */
  rescuePool({ armyId = null, winnerArmyId = null, day = null } = {}) {
    const id = armyId != null ? String(armyId) : '';
    const pool = this._pool(id);
    if (!pool) return { ok: true, rescued: 0, heroIds: [] };
    const count = Math.max(0, Math.floor(num(pool.count, 0)));
    const heroIds = [...(pool.heroes || [])];
    if (count === 0 && heroIds.length === 0) return { ok: true, rescued: 0, heroIds: [] };
    if (!this.rescuePrisoners) return { ok: false, code: 'rescuePrisonerPortMissing' };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const delivered = this.rescuePrisoners({
      armyId: winnerArmyId, count, heroIds, day: currentDay, sourceArmyId: id
    });
    if (delivered?.ok === false) return delivered;
    const rescued = Math.max(0, Math.floor(num(delivered?.rescued ?? delivered?.added, count)));
    const rescuedHeroIds = Array.isArray(delivered?.heroIds)
      ? delivered.heroIds.map(String)
      : heroIds;
    // 领兵上限/容量可能只接收部分普通兵；未接收者继续留在原池，不能直接抹掉。
    pool.count = Math.max(0, count - rescued);
    const rescuedSet = new Set(rescuedHeroIds);
    pool.heroes = heroIds.filter(heroId => !rescuedSet.has(heroId));
    for (const heroId of rescuedHeroIds) {
      const known = this.heroStates.get(heroId) || {};
      const state = {
        ...known,
        heroId, status: 'rescued', armyId: winnerArmyId != null ? String(winnerArmyId) : null,
        locationCityId: null, day: currentDay, at: this.now()
      };
      this._setHeroState(state);
      this.onHeroStateChanged?.(state);
    }
    this._appendLedger({
      type: 'prisonersRescued', sourceArmyId: id, winnerArmyId,
      count: rescued, heroIds: rescuedHeroIds, day: currentDay, at: this.now()
    });
    return { ok: true, rescued, heroIds: rescuedHeroIds, remaining: pool.count };
  }

  saveHeroLoadout(heroId, loadout = null) {
    const id = String(heroId || '');
    if (!id || !loadout || typeof loadout !== 'object') return { ok: false, code: 'heroIdOrLoadoutRequired' };
    const previous = this.heroLoadouts.get(id) || {};
    const next = { ...previous, ...clone(loadout), heroId: id, savedAt: this.now() };
    this.heroLoadouts.set(id, next);
    return { ok: true, loadout: clone(next) };
  }

  getHeroLoadout(heroId) {
    return clone(this.heroLoadouts.get(String(heroId || '')) || null);
  }

  markHeroEncountered(heroId, { day = null, source = 'encounter' } = {}) {
    const id = String(heroId || '');
    if (!id) return { ok: false, code: 'heroIdRequired' };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const previous = this.handbookEncounters.get(id) || null;
    if (previous?.encountered === true) return { ok: true, idempotent: true, encounter: clone(previous) };
    const encounter = {
      heroId: id, encountered: true, firstEncounteredDay: currentDay,
      updatedDay: currentDay, source
    };
    this.handbookEncounters.set(id, encounter);
    return { ok: true, encounter: clone(encounter) };
  }

  getHandbookState(heroId) {
    const id = String(heroId || '');
    return clone(this.handbookEncounters.get(id) || null);
  }

  _setHeroState(state) {
    if (!state?.heroId) return null;
    this.heroStates.set(String(state.heroId), state);
    this._syncHandbookFromHeroState(state);
    return state;
  }

  _syncHandbookFromHeroState(state) {
    if (!state?.heroId) return;
    const id = String(state.heroId);
    const previous = this.handbookEncounters.get(id) || {
      heroId: id, encountered: true, firstEncounteredDay: state.day ?? null
    };
    const status = state.status || null;
    const next = {
      ...previous,
      encountered: true,
      updatedDay: state.day ?? this.getDay(),
      lastStatus: status,
      captured: previous.captured === true || status === 'captured',
      recruited: previous.recruited === true || status === 'recruited',
      executed: previous.executed === true || status === 'executed' || status === 'killed',
      ransomed: previous.ransomed === true || status === 'ransomed',
      released: previous.released === true || status === 'released',
      rescued: previous.rescued === true || status === 'rescued'
    };
    this.handbookEncounters.set(id, next);
  }

  getHeroState(heroId) {
    return clone(this.heroStates.get(String(heroId || '')) || null);
  }

  /** 武将定价：基础 + 统御 + 官职 + 等级 + 政治（双方共用同一价格）。 */
  getHeroRansom(heroId) {
    const id = String(heroId || '');
    if (!id) return { ok: false, code: 'heroIdRequired' };
    const info = this.getHeroInfo?.({ heroId: id }) || {};
    const cfg = this.config.hero || DEFAULT_PRISONER_CONFIG.hero;
    const amount = Math.round(
      Math.max(0, num(cfg.ransomBase, 300))
      + Math.max(0, Number(info.command) || 0) * Math.max(0, num(cfg.ransomPerCommand, 30))
      + Math.max(0, Number(info.rankValue) || 0) * Math.max(0, num(cfg.ransomPerRank, 80))
      + Math.max(0, Number(info.level) || 1) * Math.max(0, num(cfg.ransomPerLevel, 120))
      + Math.max(0, Number(info.politics) || 0) * Math.max(0, num(cfg.ransomPerPolitics, 10))
    );
    return { ok: true, heroId: id, amount, info };
  }

  /**
   * 武将被俘（来源幂等）：保护名单拒绝；已在押返回 idempotent。
   * 武将不占普通俘虏容量。
   */
  captureHero({
    heroId = null, captorArmyId = null, captorFactionId = null,
    originFactionId = null, originArmyId = null, loserArmyId = null,
    battleId = null, resultId = null, day = null
  } = {}) {
    const id = heroId != null ? String(heroId) : '';
    if (!id) return { ok: false, code: 'heroIdRequired' };
    if (!captorArmyId) return { ok: false, code: 'armyIdRequired' };
    if (this._isHeroProtected(id, originFactionId)) return { ok: false, code: 'heroProtected', heroId: id };
    const existing = this._findHeroLocation(id);
    if (existing) {
      return { ok: true, idempotent: true, heroId: id, armyId: existing.armyId, escortId: existing.escortId };
    }
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const pool = this._pool(captorArmyId, { create: true });
    pool.heroes = [...new Set([...(pool.heroes || []), id])];
    if (originFactionId != null && String(originFactionId)) pool.originFactionId = String(originFactionId);
    pool.updatedDay = currentDay;
    const state = {
      heroId: id, status: 'captured', armyId: String(captorArmyId),
      factionId: captorFactionId != null ? String(captorFactionId) : null,
      originFactionId: originFactionId != null ? String(originFactionId) : null,
      originArmyId: originArmyId != null || loserArmyId != null
        ? String(originArmyId || loserArmyId)
        : null,
      battleId: battleId != null ? String(battleId) : null,
      resultId: resultId != null ? String(resultId) : null,
      day: currentDay, at: this.now()
    };
    this._setHeroState(state);
    this._clearCommander(id, originArmyId || loserArmyId, 'captured', currentDay);
    this._appendLedger({ type: 'heroCaptured', ...state });
    this._emit('prisoner.heroCaptured', state);
    this.onHeroStateChanged?.(state);
    return { ok: true, heroId: id, armyId: String(captorArmyId), state: clone(state) };
  }

  /**
   * 赎金赎回：先扣付款方资金，成功后移除战俘并归还其原属势力。
   * 付款后若内存提交异常，必须恢复俘虏位置/状态/报价并退款；
   * 提交成功后的事件/UI 通知异常不回滚交易（状态已是事实），只记台账。
   */
  ransomHero({ heroId = null, payerFactionId = null, payerArmyId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    // 玩家裁定（2026-12-21）：押送途中禁止任何赎金交易，抵达城市/随军池后开放。
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    const price = this.getHeroRansom(id);
    if (price?.ok !== true) return price || { ok: false, code: 'ransomQuoteUnavailable', heroId: id };
    const known = this.heroStates.get(id) || null;
    const payerFaction = payerFactionId != null
      ? String(payerFactionId)
      : (known?.originFactionId || null);
    if (!payerFaction) return { ok: false, code: 'payerFactionRequired' };
    const amount = Math.max(0, Math.floor(num(price.amount, 0)));
    let paidCityId = null;
    if (this.payRansom) {
      const paid = this.payRansom({
        heroId: id, payerFactionId: payerFaction, armyId: payerArmyId || location.armyId,
        amount, captorArmyId: location.armyId
      });
      if (paid?.ok === false) return paid;
      paidCityId = paid?.cityId || null;
    }

    const previousState = known ? clone(known) : null;
    const previousOffer = this.heroRansomOffers.get(id)
      ? clone(this.heroRansomOffers.get(id))
      : null;
    let state = null;
    try {
      this._removeHeroFromLocation(location, id);
      const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
      state = {
        heroId: id, status: 'ransomed', factionId: payerFaction, armyId: null,
        originFactionId: known?.originFactionId || payerFaction,
        amount, day: currentDay, at: this.now()
      };
      this._setHeroState(state);
      // D15：任何入口（月度弹窗/俘虏页）赎回成功后立即清本月报价，防残留已赎回武将的弹窗。
      this.heroRansomOffers.delete(id);
      this._appendLedger({ type: 'heroRansomed', ...state });
    } catch (error) {
      // 内存提交失败（正常不应发生）：按原位置把武将放回，恢复原状态与报价，并退还款项。
      this._restoreHeroToLocation(location, id);
      if (previousState) this.heroStates.set(id, previousState);
      else this.heroStates.delete(id);
      if (previousOffer) this.heroRansomOffers.set(id, previousOffer);
      else this.heroRansomOffers.delete(id);
      this._appendLedger({
        type: 'heroRansomCommitFailed', heroId: id, payerFactionId: payerFaction,
        amount, message: String(error?.message || error), at: this.now()
      });
      this._refundFailedRansom({
        id, payer: payerFaction, amount, reason: 'ransomCommitFailed', cityId: paidCityId
      });
      return { ok: false, code: 'ransomCommitFailed', heroId: id, message: String(error?.message || error) };
    }

    try {
      this._emit('prisoner.heroRansomed', state);
      this.onHeroStateChanged?.(state);
    } catch (error) {
      // 交易已提交：通知失败不能让调用方误以为赎回失败而重试/退款。
      this._appendLedger({
        type: 'heroRansomNotifyFailed', heroId: id,
        message: String(error?.message || error), at: this.now()
      });
    }
    return { ok: true, ...state };
  }

  /** 回滚用：把武将按原位置类型放回（_removeHeroFromLocation 的逆操作，去重）。 */
  _restoreHeroToLocation(location, heroId) {
    if (!location) return;
    if (location.escort) {
      const list = Array.isArray(location.escort.heroIds) ? location.escort.heroIds : [];
      location.escort.heroIds = [...new Set([...list, heroId])];
    } else if (location.pool) {
      const list = Array.isArray(location.pool.heroes) ? location.pool.heroes : [];
      location.pool.heroes = [...new Set([...list, heroId])];
    }
  }

  /** 敌方势力对玩家所俘武将发起的赎金报价；报价只读取定价，不产生付款。 */
  offerHeroRansom({ heroId = null, payerFactionId = null, cityId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    // 报价也属于赎金交易入口：押送途中不得生成可成交报价，抵达城市/随军池后再议。
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    const known = this.heroStates.get(id) || null;
    const quote = this.getHeroRansom(id);
    if (!quote.ok) return quote;
    return {
      ok: true,
      direction: 'enemyPaysCaptor',
      heroId: id,
      amount: quote.amount,
      payerFactionId: payerFactionId || known?.originFactionId || null,
      captorFactionId: known?.factionId || null,
      cityId: cityId || location.cityId || null,
      expiresDay: day != null ? Math.floor(num(day, this.getDay())) + 3 : null
    };
  }

  /**
   * 玩家接受敌方赎人：赎金由敌方势力支付给 captorFaction（玩家），成功后释放武将。
   * 与 ransomHero 的“玩家付款赎回己方将”方向相反，避免同一命令混用。
   */
  acceptHeroRansom({ heroId = null, payerFactionId = null, amount = null, day = null } = {}) {
    const id = String(heroId || '');
    // 必须在任何付款/收款之前确认战俘位置；否则付款成功后才会在收款参数里抛错。
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    const known = this.heroStates.get(id) || null;
    const quote = this.getHeroRansom(id);
    if (!quote.ok) return quote;
    const agreedAmount = amount == null ? quote.amount : Math.max(0, Math.floor(num(amount, 0)));
    const payer = payerFactionId || known?.originFactionId || null;
    if (!payer) return { ok: false, code: 'payerFactionRequired' };
    let paidCityId = null;
    if (this.payRansom) {
      const paid = this.payRansom({
        heroId: id, payerFactionId: payer, amount: agreedAmount,
        direction: 'enemyPaysPlayer', captorFactionId: known?.factionId || null
      });
      if (paid?.ok === false) return paid;
      paidCityId = paid?.cityId || null;
    }
    if (this.receiveRansom) {
      const received = this.receiveRansom({
        heroId: id, payeeFactionId: known?.factionId || null,
        payerFactionId: payer, amount: agreedAmount, cityId: location.cityId || null
      });
      if (received?.ok === false) {
        this._refundFailedRansom({
          id, payer, agreedAmount, reason: received.code || 'ransomReceiveFailed', cityId: paidCityId
        });
        return received;
      }
    }
    const released = this.releaseHero({
      heroId: id,
      day,
      status: 'ransomed',
      amount: agreedAmount
    });
    if (released?.ok !== true) {
      // 释放失败：先扣回已付给玩家的赎金，再退还付款方；扣不回时如实记账，不假装成功。
      this._clawbackReceivedRansom({ id, payeeFactionId: known?.factionId || null, payer, agreedAmount, location });
      this._refundFailedRansom({
        id, payer, agreedAmount, reason: released.code || 'heroReleaseFailed', cityId: paidCityId
      });
      return released;
    }
    const entry = {
      type: 'heroRansomAccepted', heroId: id, payerFactionId: payer,
      payeeFactionId: known?.factionId || null, amount: agreedAmount,
      day: released.day, at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.heroRansomAccepted', entry);
    return { ...released, ...entry, status: 'ransomed', direction: 'enemyPaysPlayer' };
  }

  /** 付款成功但后续失败：退还付款方；退款失败写台账，不静默吞掉。 */
  _refundFailedRansom({ id, payer, amount, reason, cityId = null }) {
    if (!this.refundRansom) {
      this._appendLedger({ type: 'heroRansomRefundMissing', heroId: id, payerFactionId: payer, amount, reason });
      return { ok: false, code: 'refundPortMissing' };
    }
    const refunded = this.refundRansom({
      heroId: id, direction: 'refundPayer', payerFactionId: payer, amount, reason,
      // 原路退回 payRansom 实际扣款的城市；缺省由端口回退到该势力第一座城。
      cityId
    });
    if (refunded?.ok === false) {
      this._appendLedger({
        type: 'heroRansomRefundFailed', heroId: id, payerFactionId: payer,
        amount, reason, code: refunded.code || 'refundFailed'
      });
    }
    return refunded;
  }

  /** 已收款但释放失败：从收款方扣回；扣回失败同样记账，由人工/后续对账处理。 */
  _clawbackReceivedRansom({ id, payeeFactionId, payer, amount, location }) {
    if (!this.refundRansom) {
      this._appendLedger({ type: 'heroRansomClawbackMissing', heroId: id, payeeFactionId, amount });
      return { ok: false, code: 'refundPortMissing' };
    }
    const clawed = this.refundRansom({
      heroId: id, direction: 'clawbackPayee', payeeFactionId, payerFactionId: payer,
      amount, cityId: location?.cityId || null
    });
    if (clawed?.ok === false) {
      this._appendLedger({
        type: 'heroRansomClawbackFailed', heroId: id, payeeFactionId,
        amount, code: clawed.code || 'clawbackFailed'
      });
    }
    return clawed;
  }

  /** 劝降武将：被俘且不在押送途中；成功后归入招降方军团（第一版不做忠诚/复叛）。 */
  recruitHero({ heroId = null, armyId = null, factionId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    if (this._isHeroProtected(id)) return { ok: false, code: 'heroProtected', heroId: id };
    const targetArmyId = armyId || location.armyId || null;
    if (!targetArmyId) return { ok: false, code: 'targetArmyRequired' };
    const targetFaction = factionId
      || this.getArmyContext?.({ armyId: targetArmyId })?.factionId
      || this.heroStates.get(id)?.factionId || null;
    if (!targetFaction) return { ok: false, code: 'factionRequired' };
    if (this.enlistHero) {
      const enlisted = this.enlistHero({ heroId: id, factionId: targetFaction, armyId: targetArmyId });
      if (enlisted?.ok === false) return enlisted;
      if (enlisted?.warning || enlisted?.spawnCode) {
        // 军事登记已成功但场景登场被跳过：记账便于发现“招降后场景看不到人”的内容缺口。
        this._appendLedger({
          type: 'heroRecruitSpawnSkipped', heroId: id, armyId: String(targetArmyId),
          code: enlisted.spawnCode || enlisted.warning, day, at: this.now()
        });
      }
    }
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const known = this.heroStates.get(id) || null;
    const previousArmyId = known?.armyId && String(known.armyId) !== String(targetArmyId)
      ? known.originArmyId || null
      : (known?.originArmyId || null);
    let state = null;
    try {
      this._removeHeroFromLocation(location, id);
      state = {
        heroId: id, status: 'recruited', factionId: String(targetFaction),
        armyId: targetArmyId != null ? String(targetArmyId) : null,
        originFactionId: known?.originFactionId || null,
        originArmyId: known?.originArmyId || previousArmyId || null,
        day: currentDay, at: this.now()
      };
      this._clearCommander(id, known?.originArmyId || previousArmyId, 'recruited', currentDay);
      this._setHeroState(state);
      this._appendLedger({ type: 'heroRecruited', ...state });
    } catch (error) {
      this._restoreHeroToLocation(location, id);
      this._appendLedger({
        type: 'heroRecruitCommitFailed', heroId: id, armyId: String(targetArmyId),
        message: String(error?.message || error), at: this.now()
      });
      // 军事登记已指向该武将，但俘虏仍在押：返回明确错误，禁止重试造成重复登记。
      return {
        ok: false, code: 'heroRecruitCommitFailed', heroId: id,
        armyId: String(targetArmyId), requiresManualReconcile: true,
        message: String(error?.message || error)
      };
    }
    try {
      this._emit('prisoner.heroRecruited', state);
      this.onHeroStateChanged?.(state);
    } catch (error) {
      this._appendLedger({
        type: 'heroRecruitNotifyFailed', heroId: id,
        message: String(error?.message || error), at: this.now()
      });
    }
    return { ok: true, ...state };
  }

  /** 处斩战俘：保护名单拒绝；押送途中不可处置；外部效果成功后才移除武将。 */
  executeHero({ heroId = null, victimFactionId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    if (this._isHeroProtected(id)) return { ok: false, code: 'heroProtected', heroId: id };
    const info = this.getHeroInfo?.({ heroId: id }) || {};
    const known = this.heroStates.get(id) || null;
    const victimFaction = victimFactionId != null
      ? String(victimFactionId)
      : (known?.originFactionId || info.factionId || null);
    if (this.executeHeroEffects) {
      const result = this.executeHeroEffects({
        heroId: id, factionId: victimFaction, armyId: location.armyId,
        cityId: location.cityId || null, day
      });
      if (result?.ok === false) return result;
    }
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    let state = null;
    try {
      this._removeHeroFromLocation(location, id);
      this._clearCommander(id, known?.originArmyId || known?.armyId, 'executed', currentDay);
      state = {
        heroId: id, status: 'executed', factionId: victimFaction, armyId: null,
        originFactionId: victimFaction,
        originArmyId: known?.originArmyId || known?.armyId || null,
        day: currentDay, at: this.now()
      };
      this._setHeroState(state);
      this._appendLedger({ type: 'heroExecuted', ...state });
    } catch (error) {
      this._restoreHeroToLocation(location, id);
      this._appendLedger({
        type: 'heroExecuteCommitFailed', heroId: id,
        message: String(error?.message || error), at: this.now()
      });
      return { ok: false, code: 'heroExecuteCommitFailed', heroId: id, message: String(error?.message || error) };
    }
    try {
      this._emit('prisoner.heroExecuted', state);
      this.onHeroStateChanged?.(state);
    } catch (error) {
      this._appendLedger({
        type: 'heroExecuteNotifyFailed', heroId: id,
        message: String(error?.message || error), at: this.now()
      });
    }
    return { ok: true, ...state };
  }

  /**
   * 释放武将战俘：普通释放为 released，敌方赎金成交为 ransomed。
   * 外部表现端口可选；调用方必须先完成赎金付款/收款才能传 ransomed。
   */
  releaseHero({ heroId = null, day = null, status = 'released', amount = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    const known = this.heroStates.get(id) || null;
    const result = this.releaseHeroPort?.({
      heroId: id,
      factionId: known?.originFactionId || null,
      armyId: location.armyId,
      cityId: location.cityId || null
    });
    if (result?.ok === false) return result;
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const outcomeStatus = status === 'ransomed' ? 'ransomed' : 'released';
    const ledgerType = outcomeStatus === 'ransomed' ? 'heroRansomed' : 'heroReleased';
    const eventName = outcomeStatus === 'ransomed'
      ? 'prisoner.heroRansomed'
      : 'prisoner.heroReleased';
    let state = null;
    try {
      this._removeHeroFromLocation(location, id);
      state = {
        heroId: id, status: outcomeStatus, factionId: known?.originFactionId || null,
        armyId: null, originFactionId: known?.originFactionId || null,
        ...(amount == null ? {} : { amount: Math.max(0, Number(amount) || 0) }),
        day: currentDay, at: this.now()
      };
      this._setHeroState(state);
      this._appendLedger({ type: ledgerType, ...state });
    } catch (error) {
      this._restoreHeroToLocation(location, id);
      this._appendLedger({
        type: 'heroReleaseCommitFailed', heroId: id,
        message: String(error?.message || error), at: this.now()
      });
      return { ok: false, code: 'heroReleaseCommitFailed', heroId: id, message: String(error?.message || error) };
    }
    try {
      this._emit(eventName, state);
      this.onHeroStateChanged?.(state);
    } catch (error) {
      this._appendLedger({
        type: 'heroReleaseNotifyFailed', heroId: id,
        message: String(error?.message || error), at: this.now()
      });
    }
    return { ok: true, ...state };
  }

  /**
   * 城市易主：该城监狱中的俘虏归攻城方。
   * 新归属势力被扣押在本城监狱的武将立即获救（status='rescued'），
   * 避免自己的武将仍被关在自己的城市监狱里；其余俘虏只更新归属标记，不迁移池子。
   */
  transferCityPrisons({ cityId = null, toFactionId = null } = {}) {
    if (cityId == null || toFactionId == null) return { ok: false, code: 'cityOrFactionRequired' };
    const changed = [];
    const city = this._cityPrison(cityId);
    const targetFaction = String(toFactionId);
    const currentDay = this.getDay();
    const freedHeroIds = [];
    const liberateOwnHeroes = holder => {
      if (!holder || !Array.isArray(holder.heroes) || holder.heroes.length === 0) return;
      const freed = [];
      for (const heroId of holder.heroes) {
        const state = this.heroStates.get(heroId);
        if (!state || state.status !== 'captured') continue;
        if (String(state.originFactionId || '') !== targetFaction) continue;
        freed.push(heroId);
        const rescued = {
          ...state,
          heroId,
          status: 'rescued',
          factionId: state.originFactionId || targetFaction,
          armyId: null,
          locationCityId: null,
          day: currentDay,
          at: this.now()
        };
        this._setHeroState(rescued);
        this._appendLedger({
          type: 'heroRescued', ...rescued,
          cityId: String(cityId), reason: 'cityPrisonLiberated'
        });
        this._emit('prisoner.heroRescued', rescued);
        this.onHeroStateChanged?.(rescued);
      }
      if (freed.length > 0) {
        holder.heroes = holder.heroes.filter(heroId => !freed.includes(heroId));
        freedHeroIds.push(...freed);
      }
    };
    let cityChanged = false;
    if (city && String(city.ownerFactionId || '') !== targetFaction) {
      city.ownerFactionId = targetFaction;
      // 旧主的押送/驻扎军团不得继续作为新主的招降接收方；
      // 下次月度结算由 resolvePrisonRecruitArmy 按新势力重新解析。
      city.recruitArmyId = null;
      city.updatedDay = currentDay;
      cityChanged = true;
    }
    const cityHeroesBefore = city ? (city.heroes || []).length : 0;
    if (city) liberateOwnHeroes(city);
    if (city && (cityChanged || (city.heroes || []).length !== cityHeroesBefore)) {
      city.updatedDay = currentDay;
      changed.push({ cityId: String(cityId), count: city.count, heroes: city.heroes.length });
    }
    for (const [armyId, pool] of this.pools.entries()) {
      if (pool.prisonCityId == null || String(pool.prisonCityId) !== String(cityId)) continue;
      const ownerChanged = pool.prisonFactionId == null || String(pool.prisonFactionId) !== targetFaction;
      if (ownerChanged) pool.prisonFactionId = targetFaction;
      const poolHeroesBefore = (pool.heroes || []).length;
      liberateOwnHeroes(pool);
      if (ownerChanged || (pool.heroes || []).length !== poolHeroesBefore) {
        changed.push({ armyId, count: pool.count });
      }
    }
    if (changed.length > 0) {
      this._appendLedger({
        type: 'prisonChangedOwner', cityId: String(cityId), toFactionId: targetFaction,
        pools: changed, liberatedHeroIds: [...new Set(freedHeroIds)], at: this.now()
      });
      this._emit('prisoner.prisonChangedOwner', {
        cityId, toFactionId: targetFaction, pools: changed,
        liberatedHeroIds: [...new Set(freedHeroIds)]
      });
    }
    return { ok: true, changed, liberatedHeroIds: [...new Set(freedHeroIds)] };
  }

  /** 玩家城市监狱：每 30 日只自动招降普通士兵，武将必须由玩家主动处置；永不自动出售。 */
  settlePlayerPrison(cityId, { armyId = null, playerFactionId = null, day = null } = {}) {
    const prison = this._cityPrison(cityId);
    if (!prison || prison.count <= 0) return { ok: true, skipped: true, code: 'noPrisoners' };
    if (playerFactionId != null && prison.ownerFactionId != null
      && String(prison.ownerFactionId) !== String(playerFactionId)) {
      return { ok: true, skipped: true, code: 'notPlayerPrison' };
    }
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    if (prison.nextPrisonRecruitDay != null && currentDay < prison.nextPrisonRecruitDay) {
      return { ok: true, skipped: true, nextDay: prison.nextPrisonRecruitDay };
    }
    if (!armyId) return { ok: false, code: 'recruitArmyRequired', nextDay: prison.nextPrisonRecruitDay };
    const recruit = this._recruitFromPool({
      pool: prison, armyId, day: currentDay, force: true,
      sourceType: 'cityPrison', cityId: prison.cityId
    });
    // 领兵满/资源不足：保持关押，不逃跑、不出售、不推进下一轮。
    if (recruit?.ok === false) return { ...recruit, cityId: prison.cityId, remaining: prison.count };
    prison.prisonRound = Math.max(0, Math.floor(num(prison.prisonRound, 0))) + 1;
    prison.lastSettledDay = currentDay;
    prison.nextPrisonRecruitDay = currentDay
      + Math.max(1, Math.floor(num(this.config.ai.prisonRecruitIntervalDays, 30)));
    prison.updatedDay = currentDay;
    this._appendLedger({
      type: 'playerPrisonSettled', cityId: prison.cityId, armyId: String(armyId),
      day: currentDay, recruited: recruit.recruited || 0,
      escaped: recruit.escaped || 0, remaining: prison.count, at: this.now()
    });
    return {
      ok: true, cityId: prison.cityId, round: prison.prisonRound,
      recruit, sold: 0, heroesUntouched: [...prison.heroes], remaining: prison.count,
      nextDay: prison.nextPrisonRecruitDay
    };
  }

  /**
   * 解析城市监狱当前可用的招降接收军团。
   * 优先用端口按势力实时解析；端口缺省时仅接受与监狱主势力一致的旧 id（无法校验则返回 null）。
   */
  _resolveCityRecruitArmy(prison, cityId) {
    if (!prison) return null;
    const factionId = prison.ownerFactionId != null ? String(prison.ownerFactionId) : null;
    if (typeof this.resolvePrisonRecruitArmy === 'function') {
      const resolved = this.resolvePrisonRecruitArmy({
        cityId, factionId, preferredArmyId: prison.recruitArmyId || null
      });
      const armyId = resolved?.armyId ?? resolved ?? null;
      if (armyId) {
        prison.recruitArmyId = String(armyId);
        return String(armyId);
      }
      return null;
    }
    return prison.recruitArmyId ? String(prison.recruitArmyId) : null;
  }

  /**
   * 解析监狱当前主势力：字段缺失（旧档/手工建池）时经城市服务懒补全。
   * 返回 null 表示仍未知——调用方必须按“不可自动出售”处理，不能默认成 AI。
   */
  _resolvePrisonOwnerFaction(prison, cityId) {
    if (!prison) return null;
    if (prison.ownerFactionId != null && String(prison.ownerFactionId)) {
      return String(prison.ownerFactionId);
    }
    const resolved = this.getCityFaction?.({ cityId }) || null;
    if (resolved != null && String(resolved)) {
      prison.ownerFactionId = String(resolved);
      return String(resolved);
    }
    return null;
  }

  /** 所有城市监狱的日切入口；玩家监狱与 AI 分账，玩家不会自动出售。 */
  settleAllPrisons({ day = null, playerFactionId = null, resolvePlayerArmy = null } = {}) {
    const results = [];
    for (const [cityId, prison] of this.cityPrisons.entries()) {
      const ownerFaction = this._resolvePrisonOwnerFaction(prison, cityId);
      if (ownerFaction == null) {
        // 归属不明：可能是玩家旧档监狱，绝不能走 AI 的“N 轮后出售”。保持关押并告警一次。
        if (!this._unknownOwnerWarned) this._unknownOwnerWarned = new Set();
        if (!this._unknownOwnerWarned.has(cityId)) {
          this._unknownOwnerWarned.add(cityId);
          this._appendLedger({ type: 'prisonOwnerUnknown', cityId, day, at: this.now() });
        }
        results.push({ ok: true, skipped: true, code: 'prisonOwnerUnknown', cityId });
        continue;
      }
      const isPlayer = playerFactionId != null
        && ownerFaction === String(playerFactionId);
      if (isPlayer) {
        const armyId = typeof resolvePlayerArmy === 'function'
          ? resolvePlayerArmy({ cityId, prison })
          : null;
        results.push(this.settlePlayerPrison(cityId, { armyId, playerFactionId, day }));
      } else {
        // AI 仍按来源军团键走旧月度逻辑；城市池以 cityId 作为账主键。
        results.push(this.settlePrisonDay(cityId, { day, isCityPool: true }));
      }
    }
    // D15：AI 城市监狱武将月度循环（玩家监狱武将永远由玩家手动处置）。
    const heroCycle = this.settleCityPrisonHeroes({ day, playerFactionId });
    return { ok: true, results, heroCycle };
  }

  /** 本月待玩家决定的 AI 赎金报价列表（弹窗/俘虏页共用）。 */
  listHeroRansomOffers() {
    return [...this.heroRansomOffers.values()].map(entry => clone(entry));
  }

  /** 玩家已决定（赎回/暂不处理不再保留报价，下月重新生成）。 */
  clearHeroRansomOffer(heroId) {
    return this.heroRansomOffers.delete(String(heroId || ''));
  }

  /**
   * D15：AI 城市监狱武将月度循环（每 30 日一个月份桶，随日切幂等触发）。
   * - AI 不主动处斩、不自动售卖武将；
   * - 被俘武将原属玩家势力：只生成本月赎金报价（heroRansomOffers），由玩家弹窗/俘虏页决定；
   * - 其余武将：静默处理——先按普通招降概率 roll 招降，失败再按定价向原属势力赎卖，
   *   两者都失败继续关押，下月再循环。
   */
  settleCityPrisonHeroes({ day = null, playerFactionId = null } = {}) {
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const intervalDays = Math.max(1, Math.floor(num(this.config.ai.prisonRecruitIntervalDays, 30)));
    const monthKey = Math.floor(Math.max(0, currentDay) / intervalDays);
    const offers = [];
    const results = [];
    for (const prison of this.cityPrisons.values()) {
      const heroes = Array.isArray(prison.heroes) ? [...prison.heroes] : [];
      if (heroes.length === 0) continue;
      const ownerFaction = this._resolvePrisonOwnerFaction(prison, prison.cityId);
      if (playerFactionId != null && ownerFaction != null
        && ownerFaction === String(playerFactionId)) {
        continue; // 玩家自己的监狱：武将由玩家手动招降/释放/处斩/收赎金（D10/D15）
      }
      if (!ownerFaction) continue; // 归属不明：不按 AI 处置，等待城市归属补全
      if (prison.heroCycleMonthKey === monthKey) continue; // 同一月份桶只处理一次
      prison.heroCycleMonthKey = monthKey;
      prison.updatedDay = currentDay;
      // 每城每月只解析一次接收军团，避免逐英雄遍历军团列表。
      const recruitArmyId = this._resolveCityRecruitArmy(prison, prison.cityId);
      for (const heroId of heroes) {
        const id = String(heroId);
        const known = this.heroStates.get(id) || null;
        if (!known || known.status !== 'captured') continue;
        const isPlayerHero = playerFactionId != null
          && String(known.originFactionId) === String(playerFactionId);
        if (isPlayerHero) {
          const offer = this._ensureHeroRansomOffer({
            heroId: id, cityId: prison.cityId, monthKey, day: currentDay
          });
          if (offer) offers.push(offer);
          continue;
        }
        results.push(this._settleAiPrisonHero({
          heroId: id, prison, ownerFaction, day: currentDay, recruitArmyId
        }));
      }
    }
    return { ok: true, offers, results, day: currentDay, monthKey };
  }

  /** 生成/复用本月赎金报价；同一武将同月幂等，事件驱动弹窗（类似随机商人）。 */
  _ensureHeroRansomOffer({ heroId, cityId, monthKey, day }) {
    const id = String(heroId);
    const quote = this.getHeroRansom(id);
    if (quote.ok !== true) return null;
    const existing = this.heroRansomOffers.get(id) || null;
    if (existing && existing.monthKey === monthKey) return null;
    const entry = {
      heroId: id, cityId: String(cityId), amount: quote.amount,
      monthKey, day, at: this.now()
    };
    this.heroRansomOffers.set(id, entry);
    this._appendLedger({ type: 'heroRansomOffered', ...entry });
    this._emit('prisoner.heroRansomOfferPending', clone(entry));
    return clone(entry);
  }

  /** AI 静默处置单个非玩家武将：先招降，失败再按定价向原属势力赎卖；不处斩不出售。 */
  _settleAiPrisonHero({ heroId, prison, ownerFaction, day, recruitArmyId = null }) {
    const id = String(heroId);
    const known = this.heroStates.get(id) || null;
    const cfg = this.config.recruit || DEFAULT_PRISONER_CONFIG.recruit;
    const info = this.getHeroInfo?.({ heroId: id }) || {};
    // 招降概率沿用普通俘虏口径：基础 + 统御/政治加成，封顶 maxChance。
    const chance = clamp(
      num(cfg.baseChance, 0.25)
      + Math.max(0, Number(info.command) || 0) * num(cfg.commandChance, 0.004)
      + Math.max(0, Number(info.politics) || 0) * num(cfg.politicsChance, 0.004),
      0,
      num(cfg.maxChance, 0.85)
    );
    const roll = this.rng('aiHeroRecruit');
    if (roll < chance && recruitArmyId) {
      const recruited = this.recruitHero({
        heroId: id, armyId: recruitArmyId, factionId: ownerFaction, day
      });
      if (recruited?.ok === true) {
        this._appendLedger({
          type: 'aiHeroRecruited', heroId: id, cityId: String(prison.cityId),
          factionId: ownerFaction, armyId: String(recruited.armyId), day, at: this.now()
        });
        return { heroId: id, cityId: String(prison.cityId), outcome: 'recruited', day };
      }
    }
    // 赎卖：按定价向原属势力收款（payRansom 端口决定原势力城市扣钱）；付款失败继续关押。
    const ransom = this.ransomHero({
      heroId: id, payerFactionId: known?.originFactionId || null,
      payerArmyId: known?.originArmyId || null, day
    });
    if (ransom?.ok === true) {
      this._appendLedger({
        type: 'aiHeroRansomed', heroId: id, cityId: String(prison.cityId),
        amount: ransom.amount, day, at: this.now()
      });
      return { heroId: id, cityId: String(prison.cityId), outcome: 'ransomed', amount: ransom.amount, day };
    }
    return {
      heroId: id, cityId: String(prison.cityId), outcome: 'held',
      reason: ransom?.code || 'recruitFailed', day
    };
  }

  /**
   * AI 监狱月度处理：每 30 日招降一轮，连续 maxRounds 轮后剩余全部出售。
   * 城市易主时由调用方更新 prisonFactionId；本方法只按绝对游戏日判定。
   */
  settlePrisonDay(armyId, { day = null, isCityPool = false } = {}) {
    const pool = isCityPool ? this._cityPrison(armyId) : this._pool(armyId);
    if (!pool?.prisonCityId && !isCityPool) return { ok: true, skipped: true };
    if (!pool || pool.count <= 0) return { ok: true, skipped: true };
    if (isCityPool && this._resolvePrisonOwnerFaction(pool, armyId) == null) {
      // 归属未知的城市池禁止 AI 出售（可能是玩家旧档）；由 settleAllPrisons 统一记账告警。
      return { ok: true, skipped: true, code: 'prisonOwnerUnknown', cityId: armyId };
    }
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    if (pool.nextPrisonRecruitDay != null && currentDay < pool.nextPrisonRecruitDay) {
      return { ok: true, skipped: true, nextDay: pool.nextPrisonRecruitDay };
    }
    pool.prisonRound = Math.max(0, Math.floor(num(pool.prisonRound, 0))) + 1;
    let recruit = null;
    if (pool.prisonRound <= this.config.ai.maxPrisonRecruitRounds) {
      const recruitArmyId = isCityPool ? this._resolveCityRecruitArmy(pool, armyId) : null;
      if (isCityPool && !recruitArmyId) {
        // 无同势力接收军团（如换旗后旧军团已不可信）：保持关押并跳过本轮招降，
        // 但仍推进轮次/日期——达到 maxRounds 后按既有 AI 规则出售给城市。
        recruit = { ok: true, skipped: true, code: 'recruitArmyMissing' };
      } else {
        recruit = isCityPool
          ? this._recruitFromPool({
            pool, armyId: recruitArmyId, day: currentDay,
            force: true, sourceType: 'cityPrison', cityId: armyId
          })
          : this.recruitOvernight({ armyId, day: currentDay, force: true });
      }
    }
    let sold = 0;
    if (pool.prisonRound >= this.config.ai.maxPrisonRecruitRounds && pool.count > 0) {
      sold = pool.count;
      const unitPrice = Math.max(0, Math.floor(num(this.config.ai.sellPricePerPrisoner, 20)));
      if (this.sellPrisoners) {
        const result = this.sellPrisoners({
          armyId, cityId: isCityPool ? armyId : pool.prisonCityId,
          count: sold, unitPrice, totalCoin: sold * unitPrice, day: currentDay
        });
        if (result?.ok === false) return { ...result, skipped: false };
      }
      pool.count = 0;
      const cityId = isCityPool ? armyId : pool.prisonCityId;
      this._appendLedger({
        type: 'sold', armyId: String(armyId), cityId,
        count: sold, unitPrice, totalCoin: sold * unitPrice, day: currentDay, at: this.now()
      });
      this._emit('prisoner.sold', { armyId, cityId, count: sold, totalCoin: sold * unitPrice });
    }
    pool.nextPrisonRecruitDay = currentDay + Math.max(1, Math.floor(num(this.config.ai.prisonRecruitIntervalDays, 30)));
    pool.updatedDay = currentDay;
    return { ok: true, round: pool.prisonRound, recruit, sold, remaining: pool.count };
  }

  _appendLedger(entry) {
    this.ledger.push(clone(entry));
    if (this.ledger.length > this.maxLedgerEntries) {
      this.ledger.splice(0, this.ledger.length - this.maxLedgerEntries);
    }
  }

  getSource(battleId, resultId = null) {
    return clone(this.sources.get(this._sourceKey(battleId, resultId)) || null);
  }

  serialize() {
    return {
      schemaVersion: 1,
      pools: [...this.pools.entries()].map(([armyId, pool]) => [armyId, clone(pool)]),
      cityPrisons: [...this.cityPrisons.entries()].map(([cityId, prison]) => [cityId, clone(prison)]),
      sources: [...this.sources.entries()].map(([key, source]) => [key, clone(source)]),
      escorts: [...this.escorts.values()].map(clone),
      escortSequence: this.escortSequence,
      heroStates: [...this.heroStates.entries()].map(([heroId, state]) => [heroId, clone(state)]),
      handbookEncounters: [...this.handbookEncounters.entries()]
        .map(([heroId, state]) => [heroId, clone(state)]),
      heroLoadouts: [...this.heroLoadouts.entries()]
        .map(([heroId, loadout]) => [heroId, clone(loadout)]),
      heroBattleOutcomes: [...this.heroBattleOutcomes.entries()]
        .map(([key, state]) => [key, clone(state)]),
      heroRansomOffers: [...this.heroRansomOffers.entries()]
        .map(([heroId, offer]) => [heroId, clone(offer)]),
      ledger: clone(this.ledger)
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false, code: 'invalidSnapshot' };
    this.pools.clear();
    this.cityPrisons.clear();
    this.sources.clear();
    this.ledger = [];
    const pools = Array.isArray(snapshot.pools)
      ? snapshot.pools
      : Object.entries(snapshot.pools || {});
    for (const [armyId, pool] of pools) {
      if (armyId == null || !pool) continue;
      const normalized = {
        count: Math.max(0, Math.floor(num(pool.count, 0))),
        heroes: Array.isArray(pool.heroes) ? clone(pool.heroes) : [],
        lastRecruitDay: pool.lastRecruitDay ?? null,
        updatedDay: pool.updatedDay ?? null,
        prisonCityId: null,
        prisonFactionId: null,
        prisonRound: 0,
        nextPrisonRecruitDay: null,
        originFactionId: pool.originFactionId ?? null
      };
      // 旧档：城市监狱仍挂原 armyId。恢复时合并进 cityPrisons，原军团池清空，
      // 防止城市池与随军池双份计数或继续吃军粮。
      if (pool.prisonCityId != null) {
        const prison = this._cityPrison(pool.prisonCityId, { create: true });
        prison.count += normalized.count;
        prison.heroes = [...new Set([...prison.heroes, ...normalized.heroes])];
        prison.ownerFactionId = pool.prisonFactionId ?? prison.ownerFactionId ?? null;
        prison.originFactionId = pool.originFactionId ?? prison.originFactionId ?? null;
        prison.prisonRound = Math.max(prison.prisonRound, Math.max(0, Math.floor(num(pool.prisonRound, 0))));
        prison.nextPrisonRecruitDay = pool.nextPrisonRecruitDay ?? prison.nextPrisonRecruitDay;
        prison.updatedDay = pool.updatedDay ?? prison.updatedDay ?? null;
        normalized.count = 0;
        normalized.heroes = [];
      }
      this.pools.set(String(armyId), normalized);
    }
    const cityPrisons = Array.isArray(snapshot.cityPrisons)
      ? snapshot.cityPrisons
      : Object.entries(snapshot.cityPrisons || {});
    for (const [cityId, prison] of cityPrisons) {
      if (cityId == null || !prison) continue;
      const target = this._cityPrison(cityId, { create: true });
      target.count = Math.max(0, Math.floor(num(prison.count, target.count)));
      target.heroes = Array.isArray(prison.heroes) ? clone(prison.heroes) : [...target.heroes];
      target.ownerFactionId = prison.ownerFactionId ?? target.ownerFactionId ?? null;
      target.originFactionId = prison.originFactionId ?? target.originFactionId ?? null;
      target.prisonRound = Math.max(0, Math.floor(num(prison.prisonRound, target.prisonRound)));
      target.nextPrisonRecruitDay = prison.nextPrisonRecruitDay ?? target.nextPrisonRecruitDay ?? null;
      target.lastSettledDay = prison.lastSettledDay ?? null;
      target.recruitArmyId = prison.recruitArmyId ?? null;
      target.heroCycleMonthKey = prison.heroCycleMonthKey ?? null;
      target.updatedDay = prison.updatedDay ?? null;
    }
    this.escorts.clear();
    this.escortSequence = Math.max(0, Math.floor(num(snapshot.escortSequence, 0)));
    for (const escort of Array.isArray(snapshot.escorts) ? snapshot.escorts : []) {
      if (!escort?.escortId) continue;
      this.escorts.set(String(escort.escortId), clone(escort));
    }
    this.heroStates.clear();
    const heroStates = Array.isArray(snapshot.heroStates)
      ? snapshot.heroStates
      : Object.entries(snapshot.heroStates || {});
    for (const [heroId, state] of heroStates) {
      if (heroId == null || !state) continue;
      // 旧档可能只以 Map 键保存 heroId；补回状态字段，后续图鉴同步/事件才不会丢弃。
      this.heroStates.set(String(heroId), { ...clone(state), heroId: String(heroId) });
    }
    this.heroLoadouts.clear();
    const loadouts = Array.isArray(snapshot.heroLoadouts)
      ? snapshot.heroLoadouts
      : Object.entries(snapshot.heroLoadouts || {});
    for (const [heroId, loadout] of loadouts) {
      if (heroId != null && loadout) this.heroLoadouts.set(String(heroId), clone(loadout));
    }
    this.handbookEncounters.clear();
    const encounters = Array.isArray(snapshot.handbookEncounters)
      ? snapshot.handbookEncounters
      : Object.entries(snapshot.handbookEncounters || {});
    for (const [heroId, state] of encounters) {
      if (heroId != null && state) this.handbookEncounters.set(String(heroId), clone(state));
    }
    for (const [heroId, state] of this.heroStates.entries()) {
      if (!this.handbookEncounters.has(heroId)) this._syncHandbookFromHeroState(state);
    }
    this.heroBattleOutcomes.clear();
    const outcomes = Array.isArray(snapshot.heroBattleOutcomes)
      ? snapshot.heroBattleOutcomes
      : Object.entries(snapshot.heroBattleOutcomes || {});
    for (const [key, state] of outcomes) {
      if (key && state) this.heroBattleOutcomes.set(String(key), clone(state));
    }
    this.heroRansomOffers.clear();
    const ransomOffers = Array.isArray(snapshot.heroRansomOffers)
      ? snapshot.heroRansomOffers
      : Object.entries(snapshot.heroRansomOffers || {});
    for (const [heroId, offer] of ransomOffers) {
      if (heroId != null && offer) this.heroRansomOffers.set(String(heroId), clone(offer));
    }
    const sources = Array.isArray(snapshot.sources)
      ? snapshot.sources
      : Object.entries(snapshot.sources || {});
    for (const [key, source] of sources) {
      if (key && source) this.sources.set(String(key), clone(source));
    }
    if (Array.isArray(snapshot.ledger)) this.ledger = clone(snapshot.ledger.slice(-this.maxLedgerEntries));
    return { ok: true, pools: this.pools.size, sources: this.sources.size };
  }
}

export default PrisonerSystem;
