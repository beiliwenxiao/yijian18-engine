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
    this.getCommandCap = options.getCommandCap || null;
    this.getTroops = options.getTroops || null;
    this.getAttributes = options.getAttributes || null;
    this.canRecruit = options.canRecruit || null;
    this.consumeRecruitCost = options.consumeRecruitCost || null;
    this.checkRecruitCost = options.checkRecruitCost || null;
    this.reinforceArmy = options.reinforceArmy || null;
    this.releaseToCity = options.releaseToCity || null;
    this.releaseInField = options.releaseInField || null;
    this.executeEffects = options.executeEffects || null;
    this.resolvePrisonCity = options.resolvePrisonCity || null;
    this.getCityFaction = options.getCityFaction || null;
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
    this.enlistHero = options.enlistHero || null;
    this.executeHeroEffects = options.executeHeroEffects || null;
    this.releaseHeroPort = options.releaseHero || null;
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    /** @type {Map<string, {count:number, heroes:Array, updatedDay:number|null}>} */
    this.pools = new Map();
    /** @type {Map<string, Object>} sourceKey → 入账流水 */
    this.sources = new Map();
    /** @type {Map<string, Object>} escortId → 押送队（P3 押送与营救） */
    this.escorts = new Map();
    this.escortSequence = 0;
    /** @type {Map<string, Object>} heroId → 武将战俘状态（P4 被俘/赎金/招降/处斩/释放） */
    this.heroStates = new Map();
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
      count: Math.max(0, Math.floor(num(pool.count, 0))),
      prisonCityId: pool.prisonCityId != null ? String(pool.prisonCityId) : null,
      originFactionId: pool.originFactionId != null ? String(pool.originFactionId) : null,
      prisonRound: Math.max(0, Math.floor(num(pool.prisonRound, 0)))
    };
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
      ? this.release({ armyId, count: amount, ...effects })
      : this.execute({ armyId, count: amount, ...effects });
    if (result.ok !== true) return result;
    if (source) source.overflow = Math.max(0, source.overflow - amount);
    return { ...result, sourceOverflow: source?.overflow ?? 0 };
  }

  /** 释放：先提交城市/声望外部效果，成功后才扣俘虏。 */
  release({ armyId = null, count = 1, cityId = null, moraleGain = null, reputationGain = null, reason = 'release' } = {}) {
    const amount = Math.max(1, Math.floor(num(count, 0)));
    if (this.getPrisoners(armyId) < amount) {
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
    if (cityId && this.releaseToCity) {
      const delivered = this.releaseToCity({ armyId, cityId: String(cityId), count: amount, moraleGain: morale, reputationGain: reputation });
      if (delivered?.ok === false) return delivered;
    } else if (!cityId && this.releaseInField) {
      const delivered = this.releaseInField({ armyId, count: amount, reason });
      if (delivered?.ok === false) return delivered;
    }
    const consumed = this._consume(armyId, amount);
    if (!consumed.ok) return consumed;
    const entry = {
      type: 'release', armyId: String(armyId), count: amount, cityId: cityId != null ? String(cityId) : null,
      moraleGain: cityId ? morale : 0, reputationGain: cityId ? reputation : 0,
      releasedInField: cityId == null, reason, day: this.getDay(), at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.released', entry);
    return { ok: true, ...entry, prisoners: this.getPrisoners(armyId) };
  }

  /** 杀俘：外部声望/民心/恐惧效果成功后才扣俘虏；不扣己方士气。 */
  execute({ armyId = null, count = 1, reputationPenalty = null, moralePenalty = null, reason = 'execute' } = {}) {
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
    // 增员成功后扣物资；预检与扣除在同一同步调用栈，余额不会被穿插修改。
    if (this.consumeRecruitCost) {
      const paid = this.consumeRecruitCost(costContext);
      if (paid?.ok === false) return { ...paid, remaining: pool.count, processed: 0 };
    }
    // 未招降也未逃跑的人继续关押；只从池中移除招降成功与逃跑者。
    pool.count = Math.max(0, pool.count - recruited - escaped);
    pool.lastRecruitDay = currentDay;
    pool.updatedDay = currentDay;
    const entry = {
      type: 'overnightRecruit', armyId: String(armyId), day: currentDay, processed,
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
      pool.prisonCityId = String(city.cityId);
      pool.prisonFactionId = city.factionId || null;
      pool.prisonRound = 0;
      pool.nextPrisonRecruitDay = (day != null ? Math.floor(num(day, this.getDay())) : this.getDay())
        + Math.max(1, Math.floor(num(this.config.ai.prisonRecruitIntervalDays, 30)));
      this._appendLedger({
        type: 'prisonTransfer', armyId: String(armyId), cityId: pool.prisonCityId,
        count: pool.count, day: this.getDay(), at: this.now()
      });
    }
    return { ok: true, recruited, prisonCityId: pool.prisonCityId || null, remaining: pool.count };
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
        if (appliedGuards > 0 && this.reinforceArmy) {
          this.reinforceArmy({ armyId: String(ownerArmyId), count: appliedGuards, reason: 'escortGuardsRefund' });
        }
        return registered;
      }
    }
    this.escorts.set(escortId, escort);
    this._appendLedger({ type: 'escortCreated', ...escort });
    this._emit('prisoner.escortCreated', escort);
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
    pool.count += escort.count;
    if (Array.isArray(escort.heroIds) && escort.heroIds.length > 0) {
      pool.heroes = [...new Set([...(pool.heroes || []), ...escort.heroIds])];
    }
    if (escort.destinationCityId) {
      pool.prisonCityId = escort.destinationCityId;
      // 抵达时按城市当前归属记监狱阵营：运送途中城市若已易主，监狱随城归属新主。
      const cityFaction = this.getCityFaction?.({ cityId: escort.destinationCityId }) || escort.ownerFactionId || null;
      pool.prisonFactionId = cityFaction;
      pool.prisonRound = 0;
      pool.nextPrisonRecruitDay = currentDay + Math.max(1, Math.floor(num(this.config.ai.prisonRecruitIntervalDays, 30)));
    }
    pool.updatedDay = currentDay;
    this.escorts.delete(id);
    this.unregisterEscortUnit?.({ escortId: id, ...escort });
    const entry = {
      type: 'escortArrived', escortId: id, armyId: escort.ownerArmyId,
      cityId: escort.destinationCityId || null, count: escort.count, day: currentDay, at: this.now()
    };
    this._appendLedger(entry);
    this._emit('prisoner.escortArrived', entry);
    return { ok: true, ...entry, prisoners: pool.count };
  }

  /**
   * 押送队被击败：俘虏四散。
   * - 胜方阵营与俘虏原属阵营一致 → 救回并补充胜方军团（rescuePrisoners）；
   * - 否则部分化为盗匪（spawnBandits），其余流散。
   */
  defeatEscort(escortId, { winnerArmyId = null, winnerFactionId = null, day = null } = {}) {
    const id = String(escortId || '');
    const escort = this.escorts.get(id);
    if (!escort) return { ok: false, code: 'escortMissing' };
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
      this.heroStates.set(heroId, heroState);
      this.onHeroStateChanged?.(heroState);
    }
    for (const heroId of releasedHeroes) {
      const heroState = {
        heroId, status: 'released',
        factionId: escort.originFactionId || null, armyId: null,
        originFactionId: escort.originFactionId || null, day: currentDay, at: this.now()
      };
      this.heroStates.set(heroId, heroState);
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

  /** 查找武将当前所在位置（军团池或押送队）。 */
  _findHeroLocation(heroId) {
    const id = String(heroId || '');
    for (const [armyId, pool] of this.pools.entries()) {
      if ((pool.heroes || []).includes(id)) return { armyId, pool, escort: null, escortId: null };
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
    originFactionId = null, battleId = null, resultId = null, day = null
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
      battleId: battleId != null ? String(battleId) : null,
      resultId: resultId != null ? String(resultId) : null,
      day: currentDay, at: this.now()
    };
    this.heroStates.set(id, state);
    this._appendLedger({ type: 'heroCaptured', ...state });
    this._emit('prisoner.heroCaptured', state);
    this.onHeroStateChanged?.(state);
    return { ok: true, heroId: id, armyId: String(captorArmyId), state: clone(state) };
  }

  /** 赎金赎回：先扣付款方资金，成功后移除战俘并归还其原属势力。 */
  ransomHero({ heroId = null, payerFactionId = null, payerArmyId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    const price = this.getHeroRansom(id);
    const known = this.heroStates.get(id) || null;
    const payerFaction = payerFactionId != null
      ? String(payerFactionId)
      : (known?.originFactionId || null);
    if (!payerFaction) return { ok: false, code: 'payerFactionRequired' };
    if (this.payRansom) {
      const paid = this.payRansom({
        heroId: id, payerFactionId: payerFaction, armyId: payerArmyId || location.armyId,
        amount: price.amount, captorArmyId: location.armyId
      });
      if (paid?.ok === false) return paid;
    }
    this._removeHeroFromLocation(location, id);
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const state = {
      heroId: id, status: 'ransomed', factionId: payerFaction, armyId: null,
      originFactionId: known?.originFactionId || payerFaction,
      amount: price.amount, day: currentDay, at: this.now()
    };
    this.heroStates.set(id, state);
    this._appendLedger({ type: 'heroRansomed', ...state });
    this._emit('prisoner.heroRansomed', state);
    this.onHeroStateChanged?.(state);
    return { ok: true, ...state };
  }

  /** 劝降武将：被俘且不在押送途中；成功后归入招降方军团（第一版不做忠诚/复叛）。 */
  recruitHero({ heroId = null, armyId = null, factionId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    if (this._isHeroProtected(id)) return { ok: false, code: 'heroProtected', heroId: id };
    const targetArmyId = armyId || location.armyId;
    const targetFaction = factionId
      || this.getArmyContext?.({ armyId: targetArmyId })?.factionId
      || this.heroStates.get(id)?.factionId || null;
    if (!targetFaction) return { ok: false, code: 'factionRequired' };
    if (this.enlistHero) {
      const enlisted = this.enlistHero({ heroId: id, factionId: targetFaction, armyId: targetArmyId });
      if (enlisted?.ok === false) return enlisted;
    }
    this._removeHeroFromLocation(location, id);
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const known = this.heroStates.get(id) || null;
    const state = {
      heroId: id, status: 'recruited', factionId: String(targetFaction),
      armyId: targetArmyId != null ? String(targetArmyId) : null,
      originFactionId: known?.originFactionId || null, day: currentDay, at: this.now()
    };
    this.heroStates.set(id, state);
    this._appendLedger({ type: 'heroRecruited', ...state });
    this._emit('prisoner.heroRecruited', state);
    this.onHeroStateChanged?.(state);
    return { ok: true, ...state };
  }

  /** 处斩战俘：保护名单拒绝；外部效果成功后才移除武将。 */
  executeHero({ heroId = null, victimFactionId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    if (this._isHeroProtected(id)) return { ok: false, code: 'heroProtected', heroId: id };
    const info = this.getHeroInfo?.({ heroId: id }) || {};
    const known = this.heroStates.get(id) || null;
    const victimFaction = victimFactionId != null
      ? String(victimFactionId)
      : (known?.originFactionId || info.factionId || null);
    if (this.executeHeroEffects) {
      const result = this.executeHeroEffects({
        heroId: id, factionId: victimFaction, armyId: location.armyId, day
      });
      if (result?.ok === false) return result;
    }
    this._removeHeroFromLocation(location, id);
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const state = {
      heroId: id, status: 'executed', factionId: victimFaction, armyId: null,
      originFactionId: victimFaction, day: currentDay, at: this.now()
    };
    this.heroStates.set(id, state);
    this._appendLedger({ type: 'heroExecuted', ...state });
    this._emit('prisoner.heroExecuted', state);
    this.onHeroStateChanged?.(state);
    return { ok: true, ...state };
  }

  /** 释放武将战俘：成功后改为 released 状态；外部表现端口可选。 */
  releaseHero({ heroId = null, day = null } = {}) {
    const id = String(heroId || '');
    const location = this._findHeroLocation(id);
    if (!location) return { ok: false, code: 'heroNotPrisoner', heroId: id };
    if (location.escort) return { ok: false, code: 'heroInTransit', heroId: id };
    const known = this.heroStates.get(id) || null;
    const result = this.releaseHeroPort?.({
      heroId: id,
      factionId: known?.originFactionId || null,
      armyId: location.armyId
    });
    if (result?.ok === false) return result;
    this._removeHeroFromLocation(location, id);
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const state = {
      heroId: id, status: 'released', factionId: known?.originFactionId || null,
      armyId: null, originFactionId: known?.originFactionId || null,
      day: currentDay, at: this.now()
    };
    this.heroStates.set(id, state);
    this._appendLedger({ type: 'heroReleased', ...state });
    this._emit('prisoner.heroReleased', state);
    this.onHeroStateChanged?.(state);
    return { ok: true, ...state };
  }

  /** 城市易主：该城监狱中的俘虏归攻城方（只更新归属标记，不迁移池子）。 */
  transferCityPrisons({ cityId = null, toFactionId = null } = {}) {
    if (cityId == null || toFactionId == null) return { ok: false, code: 'cityOrFactionRequired' };
    const changed = [];
    for (const [armyId, pool] of this.pools.entries()) {
      if (pool.prisonCityId == null || String(pool.prisonCityId) !== String(cityId)) continue;
      if (pool.prisonFactionId != null && String(pool.prisonFactionId) === String(toFactionId)) continue;
      pool.prisonFactionId = String(toFactionId);
      changed.push({ armyId, count: pool.count });
    }
    if (changed.length > 0) {
      this._appendLedger({
        type: 'prisonChangedOwner', cityId: String(cityId), toFactionId: String(toFactionId),
        pools: changed, at: this.now()
      });
      this._emit('prisoner.prisonChangedOwner', { cityId, toFactionId, pools: changed });
    }
    return { ok: true, changed };
  }

  /**
   * AI 监狱月度处理：每 30 日招降一轮，连续 maxRounds 轮后剩余全部出售。
   * 城市易主时由调用方更新 prisonFactionId；本方法只按绝对游戏日判定。
   */
  settlePrisonDay(armyId, { day = null } = {}) {
    const pool = this._pool(armyId);
    if (!pool?.prisonCityId || pool.count <= 0) return { ok: true, skipped: true };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    if (pool.nextPrisonRecruitDay != null && currentDay < pool.nextPrisonRecruitDay) {
      return { ok: true, skipped: true, nextDay: pool.nextPrisonRecruitDay };
    }
    pool.prisonRound = Math.max(0, Math.floor(num(pool.prisonRound, 0))) + 1;
    let recruit = null;
    if (pool.prisonRound <= this.config.ai.maxPrisonRecruitRounds) {
      recruit = this.recruitOvernight({ armyId, day: currentDay, force: true });
    }
    let sold = 0;
    if (pool.prisonRound >= this.config.ai.maxPrisonRecruitRounds && pool.count > 0) {
      sold = pool.count;
      const unitPrice = Math.max(0, Math.floor(num(this.config.ai.sellPricePerPrisoner, 20)));
      if (this.sellPrisoners) {
        const result = this.sellPrisoners({
          armyId, cityId: pool.prisonCityId, count: sold, unitPrice,
          totalCoin: sold * unitPrice, day: currentDay
        });
        if (result?.ok === false) return { ...result, skipped: false };
      }
      pool.count = 0;
      this._appendLedger({
        type: 'sold', armyId: String(armyId), cityId: pool.prisonCityId,
        count: sold, unitPrice, totalCoin: sold * unitPrice, day: currentDay, at: this.now()
      });
      this._emit('prisoner.sold', { armyId, cityId: pool.prisonCityId, count: sold, totalCoin: sold * unitPrice });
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
      sources: [...this.sources.entries()].map(([key, source]) => [key, clone(source)]),
      escorts: [...this.escorts.values()].map(clone),
      escortSequence: this.escortSequence,
      heroStates: [...this.heroStates.entries()].map(([heroId, state]) => [heroId, clone(state)]),
      ledger: clone(this.ledger)
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false, code: 'invalidSnapshot' };
    this.pools.clear();
    this.sources.clear();
    this.ledger = [];
    const pools = Array.isArray(snapshot.pools)
      ? snapshot.pools
      : Object.entries(snapshot.pools || {});
    for (const [armyId, pool] of pools) {
      if (armyId == null || !pool) continue;
      this.pools.set(String(armyId), {
        count: Math.max(0, Math.floor(num(pool.count, 0))),
        heroes: Array.isArray(pool.heroes) ? clone(pool.heroes) : [],
        lastRecruitDay: pool.lastRecruitDay ?? null,
        updatedDay: pool.updatedDay ?? null,
        prisonCityId: pool.prisonCityId != null ? String(pool.prisonCityId) : null,
        prisonFactionId: pool.prisonFactionId ?? null,
        prisonRound: Math.max(0, Math.floor(num(pool.prisonRound, 0))),
        nextPrisonRecruitDay: pool.nextPrisonRecruitDay ?? null,
        originFactionId: pool.originFactionId ?? null
      });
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
      this.heroStates.set(String(heroId), clone(state));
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
