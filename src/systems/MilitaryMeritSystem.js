/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * MilitaryMeritSystem - 军功体系（模块 18）
 *
 * 设计依据：.trae/specs/military-supply-strategy/18-military-merit.md。
 *
 * 规则要点（用户已拍板）：
 * - 单一军功账本：不区分个人/军团，与军粮/军饷同级，由玩家统一支配；
 * - 军功来源：击杀敌人 + 先登/破阵/斩将/夺旗，每场战斗结束统一结算一次（幂等）；
 * - 个人物品不限购、不限量、不刷新；军队/营地军备按营地等级解锁 + 批次限量；
 * - 军功可单向兑换铜钱/军饷，反向不可兑换；
 * - 不兑换复活/免死/重伤立即归队；
 * - 「XXX的主将大旗」可上交「献旗赏功」，独立于夺旗事件分记账。
 */

export const MERIT_SETTLEMENT_SCHEMA_VERSION = 1;

export const MERIT_SOURCE_KEYS = Object.freeze({
  kill: 'kill',
  firstLanding: 'firstLanding',
  formationBroken: 'formationBroken',
  commanderSlain: 'commanderSlain',
  bannerCaptured: 'bannerCaptured'
});

export const MERIT_SOURCE_LABELS = Object.freeze({
  kill: '击杀敌人',
  firstLanding: '先登',
  formationBroken: '破阵',
  commanderSlain: '斩将',
  bannerCaptured: '夺旗'
});

export const MERIT_TROPHY_TIERS = Object.freeze(['general', 'famous', 'lord']);

export const DEFAULT_MERIT_CONFIG = Object.freeze({
  // 战斗结算基准
  kill: Object.freeze({ normal: 1, elite: 2, champion: 5, commanderExcluded: true }),
  firstLanding: Object.freeze({ min: 10, max: 30, default: 20 }),
  formationBroken: Object.freeze({ perFormation: 5, maxFormationBonus: 10 }),
  commanderSlain: Object.freeze({ general: 15, famous: 35, lord: 80 }),
  bannerCaptured: Object.freeze({ general: 10, famous: 25, lord: 60 }),
  battleScale: Object.freeze({ min: 0.8, max: 1.5, default: 1.0 }),
  defeatMeritScale: 0.5,
  // 献旗赏功（战旗实物上交，独立于夺旗事件分）
  trophyTurnIn: Object.freeze({ general: 10, famous: 25, lord: 60 }),
  // 战旗实物出售（卖给商店/其他人）：换铜钱；价格不得高于「上交军功 → 铜钱」折算价（防套利）
  trophySell: Object.freeze({ general: 300, famous: 750, lord: 1800 }),
  // 兑换（默认仅有军功 → 铜钱/军饷 单向）
  // 本作 currency.copper 的 ledgerLabel 即「军饷」：铜钱/军饷同账本，合并展示为一个兑换项
  exchange: Object.freeze({
    copperPerMerit: 50,
    armyPayPerMerit: 50,
    bidirectional: false,
    copperItemId: 'currency.copper',
    armyPayItemId: 'currency.copper',
    // P29 / A1（20 文档 §5.1）：每日软上限 + 超额递减 + 硬日顶，防止军功刷分无限换铜钱（军饷）
    dailyBaseQuota: 100,
    dailySoftCap: 300,
    overflowRate: 20
  }),
  // 个人物品：无限货架
  personalShop: Object.freeze({ unlimited: true, limitPerItem: -1, restock: false, items: [] }),
  // 军队/营地军备：按营地等级解锁 + 批次限量（batchResetDays>0 时按天数周期重置批次）
  armyShop: Object.freeze({ limitedByCampLevel: true, batchLimited: true, batchResetDays: 30, items: [] }),
  maxLedgerEntries: 500,
  maxOperationRecords: 2000
});

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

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

function int(value, fallback = 0) {
  return Math.max(0, Math.floor(num(value, fallback)));
}

function normalizeCount(value) {
  if (value === true) return 1;
  if (value === false || value == null) return 0;
  if (typeof value === 'object') {
    if (Array.isArray(value)) return value.length;
    return Math.max(0, Math.floor(num(value.count, 0)));
  }
  return Math.max(0, Math.floor(num(value, 0)));
}

function normalizeTierKey(tier, fallback = 'general') {
  const key = String(tier || '').trim();
  return MERIT_TROPHY_TIERS.includes(key) ? key : fallback;
}

function mergeMeritConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const personalShop = source.personalShop && typeof source.personalShop === 'object' ? source.personalShop : {};
  const armyShop = source.armyShop && typeof source.armyShop === 'object' ? source.armyShop : {};
  return {
    ...DEFAULT_MERIT_CONFIG,
    ...source,
    kill: { ...DEFAULT_MERIT_CONFIG.kill, ...(source.kill || {}) },
    firstLanding: { ...DEFAULT_MERIT_CONFIG.firstLanding, ...(source.firstLanding || {}) },
    formationBroken: { ...DEFAULT_MERIT_CONFIG.formationBroken, ...(source.formationBroken || {}) },
    commanderSlain: { ...DEFAULT_MERIT_CONFIG.commanderSlain, ...(source.commanderSlain || {}) },
    bannerCaptured: { ...DEFAULT_MERIT_CONFIG.bannerCaptured, ...(source.bannerCaptured || {}) },
    battleScale: { ...DEFAULT_MERIT_CONFIG.battleScale, ...(source.battleScale || {}) },
    trophyTurnIn: { ...DEFAULT_MERIT_CONFIG.trophyTurnIn, ...(source.trophyTurnIn || {}) },
    trophySell: { ...DEFAULT_MERIT_CONFIG.trophySell, ...(source.trophySell || {}) },
    exchange: { ...DEFAULT_MERIT_CONFIG.exchange, ...(source.exchange || {}) },
    personalShop: {
      ...DEFAULT_MERIT_CONFIG.personalShop,
      ...personalShop,
      items: Array.isArray(personalShop.items) ? personalShop.items : []
    },
    armyShop: {
      ...DEFAULT_MERIT_CONFIG.armyShop,
      ...armyShop,
      items: Array.isArray(armyShop.items) ? armyShop.items : []
    }
  };
}

/**
 * 击杀实体分级（CombatSystem 击杀计数与军功结算共用口径）：
 * 将领/Boss 不计入普通击杀（只计斩将），精兵/精锐计 2，冠军/悍将计 5，其余普通兵计 1。
 */
export function classifyMeritKill(entity) {
  if (!entity) return { tier: 'normal', isCommander: false, commanderTier: null };
  const tags = Array.isArray(entity.tags) ? entity.tags : [];
  const rarity = String(entity.rarity || '').trim().toLowerCase();
  const isCommander = entity.isBoss === true || entity.isGeneral === true || entity.isCommander === true
    || tags.includes('boss')
    || rarity === 'rare' || rarity === 'epic' || rarity === 'legendary';
  if (isCommander) {
    const commanderTier = entity.isLord === true || tags.includes('lord') || tags.includes('king')
      || rarity === 'legendary'
      ? 'lord'
      : (entity.isFamous === true || tags.includes('famous') || rarity === 'epic' ? 'famous' : 'general');
    return { tier: 'commander', isCommander: true, commanderTier };
  }
  const rank = String(entity.rank || entity.unitTier || '').trim().toLowerCase();
  if (entity.isChampion === true || tags.includes('champion') || rank === 'champion') {
    return { tier: 'champion', isCommander: false, commanderTier: null };
  }
  const definitionId = String(entity.templateId || entity.contentId || entity.definitionId || '');
  if (entity.isElite === true || tags.includes('elite') || rarity === 'uncommon' || definitionId.includes('elite')) {
    return { tier: 'elite', isCommander: false, commanderTier: null };
  }
  return { tier: 'normal', isCommander: false, commanderTier: null };
}

/** 战旗实物档位：优先实例元数据，其次旗面名启发，最后按普通主将旗。 */
export function resolveTrophyTier({ tier = null, customName = null, item = null } = {}) {
  const explicit = String(tier || item?.bannerTier || '').trim().toLowerCase();
  if (MERIT_TROPHY_TIERS.includes(explicit)) return explicit;
  const name = String(customName || item?.customName || item?.name || '');
  if (/君主|主公|天子|皇帝|大王/.test(name)) return 'lord';
  if (/名将|大将|上将/.test(name)) return 'famous';
  return 'general';
}

/** 战报/结算界面可读的一行军功明细。 */
export function formatMeritSettlementText(settlement) {
  if (!settlement || typeof settlement !== 'object') return '';
  const parts = (Array.isArray(settlement.breakdown) ? settlement.breakdown : [])
    .filter(entry => entry && (Number(entry.subtotal) || 0) > 0)
    .map(entry => `${entry.label || entry.key} +${Math.floor(Number(entry.subtotal) || 0)}`);
  const total = Math.max(0, Math.floor(Number(settlement.total) || 0));
  const modifiers = [];
  if (Math.abs(Number(settlement.scale) - 1) > 1e-6) modifiers.push(`规模×${settlement.scale}`);
  if (Number(settlement.defeatScale) > 0 && Number(settlement.defeatScale) < 1) {
    modifiers.push(`败退×${settlement.defeatScale}`);
  }
  const modifierText = modifiers.length > 0 ? `（${modifiers.join('，')}）` : '';
  return `军功结算：${parts.length > 0 ? parts.join('、') : '无战功'}${modifierText}，合计军功 +${total}`;
}

/**
 * 单笔结算的 tiered 分项（斩将/夺旗）：支持 {general, famous, lord} 计数、单数+显式档位或档位数组。
 */
function resolveTieredScore(raw, explicitTier, weights, defaultTier = 'general') {
  const counts = { general: 0, famous: 0, lord: 0 };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    let hasTierKey = false;
    for (const tier of MERIT_TROPHY_TIERS) {
      const value = normalizeCount(raw[tier]);
      if (value > 0) { counts[tier] += value; hasTierKey = true; }
    }
    if (!hasTierKey) {
      const count = normalizeCount(raw.count ?? raw.value);
      if (count > 0) {
        const tier = normalizeTierKey(raw.tier || explicitTier, defaultTier);
        counts[tier] += count;
      }
    }
  } else if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry == null) continue;
      if (typeof entry === 'string') {
        counts[normalizeTierKey(entry, defaultTier)] += 1;
      } else if (typeof entry === 'object') {
        const count = Math.max(1, inferCount(entry.count));
        counts[normalizeTierKey(entry.tier || entry.commanderTier || entry.bannerTier || explicitTier, defaultTier)] += count;
      } else {
        counts[defaultTier] += 1;
      }
    }
  } else {
    const count = normalizeCount(raw);
    if (count > 0) counts[normalizeTierKey(explicitTier, defaultTier)] += count;
  }
  let totalCount = 0;
  let gross = 0;
  for (const tier of MERIT_TROPHY_TIERS) {
    totalCount += counts[tier];
    gross += counts[tier] * Math.max(0, num(weights?.[tier], 0));
  }
  if (totalCount <= 0 || gross <= 0) return null;
  return {
    count: totalCount,
    gross,
    unitMerit: Math.round((gross / totalCount) * 100) / 100
  };
}

function inferCount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 1;
}

export class MilitaryMeritSystem {
  /**
   * @param {Object} [options]
   * @param {Object|null} [options.config] - game.project.json.militaryMerit
   * @param {Function|null} [options.now]
   * @param {Function|null} [options.getDay]
   * @param {Function|null} [options.getCampLevel] - (campId) => number
   * @param {Function|null} [options.onEvent]
   */
  constructor({ config = null, now = null, getDay = null, getCampLevel = null, onEvent = null } = {}) {
    this.config = mergeMeritConfig(config);
    this._now = typeof now === 'function' ? now : (() => Date.now());
    this.getDay = typeof getDay === 'function' ? getDay : (() => 1);
    this.getCampLevel = typeof getCampLevel === 'function' ? getCampLevel : null;
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;

    /** 单一军功账本余额（非负整数） */
    this.amount = 0;
    this.lastSettledBattleId = null;
    /** @type {string[]} 已结算战斗键（幂等去重） */
    this.settledBattleIds = [];
    /** @type {Map<string, Object>} battleId → MeritSettlement */
    this.settlements = new Map();
    /** @type {Map<string, Object>} operationId → 结果（支付/兑换/献旗幂等重放） */
    this.appliedOperations = new Map();
    /** @type {Array<Object>} 军功流水（近期） */
    this.ledgerEntries = [];
    /** @type {Map<string, number>} `${campId}:${entryId}` → 已购数量 */
    this.batchPurchases = new Map();
    /** @type {Map<string, number>} entryId → 已购数量（仅个人限购关闭时使用） */
    this.personalPurchases = new Map();
    /** @type {Array<Object>} 已上交战旗记录 */
    this.turnedInTrophies = [];
    /** @type {Array<Object>} 已出售战旗记录（换铜钱，与上交独立） */
    this.soldTrophies = [];
    /** 军队军备批次周期起始日（按 batchResetDays 自动重置批次限量） */
    this.batchCycleStartDay = null;
    /** 军功兑换按游戏日累计消耗（P29/A1 日软上限与硬日顶；随快照入档） */
    this.meritExchangeDay = { day: null, spentMerit: 0 };
    this.updatedAt = null;
  }

  _nowMs() {
    const value = Number(this._now());
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : Date.now();
  }

  _day() {
    const value = Number(this.getDay());
    return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
  }

  getAmount() {
    return this.amount;
  }

  getLedger() {
    return {
      amount: this.amount,
      lastSettledBattleId: this.lastSettledBattleId,
      settledBattleIds: [...this.settledBattleIds],
      updatedAt: this.updatedAt
    };
  }

  getSettlement(battleId) {
    const key = battleId != null ? String(battleId) : '';
    const found = key ? this.settlements.get(key) : null;
    return found ? clone(found) : null;
  }

  getLedgerEntries() {
    return clone(this.ledgerEntries);
  }

  getTurnedInTrophies() {
    return clone(this.turnedInTrophies);
  }

  getSoldTrophies() {
    return clone(this.soldTrophies);
  }

  /** 军队军备批次周期：按游戏日跨周期自动清空批次购买计数（个人不限购不受影响）。 */
  _syncBatchCycle(day = null) {
    const interval = Math.max(0, Math.floor(num(this.config.armyShop?.batchResetDays, 0)));
    if (interval <= 0) return false;
    const currentDay = day != null && Number.isFinite(Number(day))
      ? Math.max(1, Math.floor(Number(day)))
      : this._day();
    if (this.batchCycleStartDay == null) {
      this.batchCycleStartDay = currentDay;
      return false;
    }
    if (currentDay < this.batchCycleStartDay + interval) return false;
    this.batchPurchases.clear();
    this.batchCycleStartDay = currentDay;
    this._emit('merit.batchReset', { day: currentDay, interval, cycleStartDay: currentDay });
    return true;
  }

  // ─── 战斗结算 ──────────────────────────────────────────

  /**
   * 每场战斗结束结算一次军功（幂等 operationId = merit:settle:<battleId>）。
   * @param {Object} input
   * @param {string} input.battleId - 战斗唯一键（battleReportId / 战略 battleId）
   * @param {string|null} [input.reportId]
   * @param {string|null} [input.battleType]
   * @param {string|null} [input.outcome]
   * @param {Object|null} [input.metrics] - { kills:{normal,elite,champion}, firstLanding, formationBroken, largestFormationBroken, commanderSlain, bannerCaptured, scale, defeat }
   * @param {number|null} [input.scale]
   * @param {boolean|null} [input.defeat]
   * @param {number|null} [input.gameDay]
   */
  settleBattleMerit({
    battleId = null,
    reportId = null,
    battleType = null,
    outcome = null,
    metrics = null,
    scale = null,
    defeat = null,
    gameDay = null
  } = {}) {
    if (battleId == null || String(battleId).trim() === '') {
      return { ok: false, code: 'battleIdRequired' };
    }
    const key = String(battleId);
    const existing = this.settlements.get(key);
    if (existing) {
      return { ok: true, idempotent: true, settlement: clone(existing), balance: this.amount };
    }
    const source = metrics && typeof metrics === 'object' ? metrics : {};
    const cfg = this.config;
    const rawScale = scale != null ? scale : (source.scale != null ? source.scale : cfg.battleScale.default);
    const resolvedScale = clamp(num(rawScale, cfg.battleScale.default), num(cfg.battleScale.min, 0.8), num(cfg.battleScale.max, 1.5));
    const outcomeKey = String(outcome || '').toLowerCase();
    const isDefeat = typeof defeat === 'boolean'
      ? defeat
      : source.defeat === true || outcomeKey === 'defeat' || outcomeKey === 'retreat' || outcomeKey === 'aborted';
    const defeatScale = isDefeat ? clamp(num(cfg.defeatMeritScale, 0.5), 0, 1) : 1;
    const factor = resolvedScale * defeatScale;
    const breakdown = [];

    // ① 击杀（将领不计入击杀分，只计斩将）
    const killSource = source.kills && typeof source.kills === 'object' ? source.kills : { normal: normalizeCount(source.kills) };
    const killNormal = normalizeCount(killSource.normal ?? killSource.soldier ?? killSource.common);
    const killElite = normalizeCount(killSource.elite ?? killSource.uncommon);
    const killChampion = normalizeCount(killSource.champion ?? killSource.boss);
    const killCount = killNormal + killElite + killChampion;
    if (killCount > 0) {
      const killGross = killNormal * Math.max(0, num(cfg.kill.normal, 1))
        + killElite * Math.max(0, num(cfg.kill.elite, 2))
        + killChampion * Math.max(0, num(cfg.kill.champion, 5));
      const unitMerit = Math.round((killGross / killCount) * 100) / 100;
      breakdown.push({
        key: MERIT_SOURCE_KEYS.kill,
        label: MERIT_SOURCE_LABELS.kill,
        count: killCount,
        unitMerit,
        subtotal: Math.max(0, Math.floor(killGross * factor))
      });
    }

    // ② 先登
    const firstLandingCount = normalizeCount(source.firstLanding ?? source.firstLandingCount);
    if (firstLandingCount > 0) {
      const fallbackValue = num(cfg.firstLanding.default, Math.round((num(cfg.firstLanding.min, 10) + num(cfg.firstLanding.max, 30)) / 2));
      const unitMerit = Math.max(0, num(source.firstLandingUnitMerit, fallbackValue));
      breakdown.push({
        key: MERIT_SOURCE_KEYS.firstLanding,
        label: MERIT_SOURCE_LABELS.firstLanding,
        count: firstLandingCount,
        unitMerit,
        subtotal: Math.max(0, Math.floor(firstLandingCount * unitMerit * factor))
      });
    }

    // ③ 破阵（含最大队伍阵破额外加分）
    const brokenCount = normalizeCount(source.formationBroken ?? source.formationBrokenCount);
    const largestBroken = normalizeCount(source.largestFormationBroken ?? source.largestFormationBrokenCount);
    if (brokenCount > 0 || largestBroken > 0) {
      const perFormation = Math.max(0, num(cfg.formationBroken.perFormation, 5));
      const bonus = Math.max(0, num(cfg.formationBroken.maxFormationBonus, 10));
      const gross = brokenCount * perFormation + largestBroken * bonus;
      const count = brokenCount > 0 ? brokenCount : largestBroken;
      breakdown.push({
        key: MERIT_SOURCE_KEYS.formationBroken,
        label: MERIT_SOURCE_LABELS.formationBroken,
        count,
        unitMerit: count > 0 ? Math.round((gross / count) * 100) / 100 : bonus,
        subtotal: Math.max(0, Math.floor(gross * factor))
      });
    }

    // ④ 斩将
    const commanderScore = resolveTieredScore(
      source.commanderSlain ?? source.commanderSlainCount,
      source.commanderSlainTier || source.commanderTier,
      cfg.commanderSlain,
      'general'
    );
    if (commanderScore) {
      breakdown.push({
        key: MERIT_SOURCE_KEYS.commanderSlain,
        label: MERIT_SOURCE_LABELS.commanderSlain,
        count: commanderScore.count,
        unitMerit: commanderScore.unitMerit,
        subtotal: Math.max(0, Math.floor(commanderScore.gross * factor))
      });
    }

    // ⑤ 夺旗
    const bannerScore = resolveTieredScore(
      source.bannerCaptured ?? source.bannerCapturedCount,
      source.bannerCapturedTier || source.bannerTier,
      cfg.bannerCaptured,
      'general'
    );
    if (bannerScore) {
      breakdown.push({
        key: MERIT_SOURCE_KEYS.bannerCaptured,
        label: MERIT_SOURCE_LABELS.bannerCaptured,
        count: bannerScore.count,
        unitMerit: bannerScore.unitMerit,
        subtotal: Math.max(0, Math.floor(bannerScore.gross * factor))
      });
    }

    const total = breakdown.reduce((sum, entry) => sum + Math.max(0, Math.floor(Number(entry.subtotal) || 0)), 0);
    const settledAt = this._nowMs();
    const day = Number.isFinite(Number(gameDay)) ? Math.floor(Number(gameDay)) : this._day();
    const settlement = {
      schemaVersion: MERIT_SETTLEMENT_SCHEMA_VERSION,
      battleId: key,
      reportId: reportId != null ? String(reportId) : null,
      battleType: battleType != null ? String(battleType) : null,
      outcome: outcome != null ? String(outcome) : null,
      scale: resolvedScale,
      defeatScale,
      breakdown,
      total,
      operationId: `merit:settle:${key}`,
      gameDay: day,
      settledAt
    };

    this.amount += total;
    this.lastSettledBattleId = key;
    if (!this.settledBattleIds.includes(key)) this.settledBattleIds.push(key);
    this.settlements.set(key, settlement);
    this.updatedAt = settledAt;
    this._recordEntry({
      type: 'settle',
      delta: total,
      balance: this.amount,
      operationId: settlement.operationId,
      battleId: key,
      reportId: settlement.reportId,
      day,
      at: settledAt,
      breakdown: breakdown.map(entry => ({ key: entry.key, count: entry.count, subtotal: entry.subtotal }))
    });
    const payload = {
      battleId: key,
      reportId: settlement.reportId,
      battleType: settlement.battleType,
      outcome: settlement.outcome,
      total,
      balance: this.amount,
      settlement: clone(settlement)
    };
    this._emit('merit.settled', payload);
    return { ok: true, idempotent: false, settlement: clone(settlement), balance: this.amount };
  }

  /**
   * 从战报对象直接结算（最终由 settleBattleMerit 幂等入账）。
   * 战略战无逐实体击杀：若 report.meritMetrics 未记录击杀数，则用敌方伤亡折算普通击杀。
   */
  settleBattleFromReport(report, options = {}) {
    if (!report || report.id == null || String(report.id).trim() === '') {
      return { ok: false, code: 'reportRequired' };
    }
    const metrics = report.meritMetrics && typeof report.meritMetrics === 'object'
      ? clone(report.meritMetrics)
      : {};
    const sides = Array.isArray(report.sides) ? report.sides : [];
    const playerIndex = this._resolvePlayerSideIndex(sides, options);
    const killCount = normalizeCount(metrics.kills?.normal)
      + normalizeCount(metrics.kills?.elite)
      + normalizeCount(metrics.kills?.champion);
    if (killCount === 0 && sides.length > 0 && String(report.type || '').startsWith('strategic')) {
      let enemyCasualties = 0;
      for (let index = 0; index < sides.length; index += 1) {
        if (index === playerIndex) continue;
        enemyCasualties += Math.max(0, Math.floor(num(sides[index]?.casualties, 0)));
      }
      if (enemyCasualties > 0) {
        metrics.kills = { normal: enemyCasualties, elite: 0, champion: 0 };
      }
    }
    const outcome = report.outcome != null ? String(report.outcome) : 'draw';
    const outcomeKey = outcome.toLowerCase();
    let defeat = false;
    if (outcomeKey === 'defeat' || outcomeKey === 'retreat' || outcomeKey === 'aborted') {
      defeat = true;
    } else if (outcomeKey === 'attackerwin') {
      // 战略战报默认 sides[0] 为攻方（玩家军），玩家为守方时反转
      defeat = playerIndex > 0;
    } else if (outcomeKey === 'defenderwin') {
      defeat = playerIndex === 0;
    }
    if (options.defeat === true) defeat = true;
    if (typeof options.defeat === 'boolean') defeat = options.defeat;
    if (typeof metrics.defeat === 'boolean') defeat = metrics.defeat;
    const scale = options.scale != null ? options.scale : (metrics.scale != null ? metrics.scale : null);
    return this.settleBattleMerit({
      battleId: report.id,
      reportId: report.id,
      battleType: report.type || null,
      outcome,
      metrics,
      scale,
      defeat,
      gameDay: report.gameDay ?? null
    });
  }

  _resolvePlayerSideIndex(sides, options = {}) {
    if (!Array.isArray(sides) || sides.length === 0) return 0;
    const playerSideId = options.playerSideId != null ? String(options.playerSideId) : null;
    if (playerSideId) {
      const byId = sides.findIndex(side => side && String(side.id) === playerSideId);
      if (byId >= 0) return byId;
    }
    const playerArmyId = options.playerArmyId != null ? String(options.playerArmyId) : null;
    if (playerArmyId) {
      const byArmy = sides.findIndex(side => side
        && (String(side.armyId || '') === playerArmyId || String(side.id || '') === playerArmyId));
      if (byArmy >= 0) return byArmy;
    }
    const factionIds = Array.isArray(options.playerFactionIds) ? options.playerFactionIds.map(String) : [];
    if (factionIds.length > 0) {
      const byFaction = sides.findIndex(side => side && side.factionId != null
        && factionIds.includes(String(side.factionId)));
      if (byFaction >= 0) return byFaction;
    }
    const ally = sides.findIndex(side => side && String(side.id) === 'ally');
    if (ally >= 0) return ally;
    return 0;
  }

  // ─── 战旗实物上交 ──────────────────────────────────────

  /**
   * 献旗赏功：上交「XXX的主将大旗」实物，按旗主档位结算军功（独立于夺旗事件分）。
   * @param {Object} input
   * @param {string|null} [input.itemInstanceId]
   * @param {string|null} [input.tier] - general | famous | lord
   * @param {string|null} [input.customName]
   * @param {string|null} [input.operationId]
   * @param {Function|null} [input.applyRemove] - () => boolean|{ok:boolean}（移除实物，失败不记军功）
   */
  turnInTrophy({
    itemInstanceId = null,
    tier = null,
    customName = null,
    operationId = null,
    day = null,
    applyRemove = null
  } = {}) {
    const tierKey = resolveTrophyTier({ tier, customName });
    const opKey = operationId != null
      ? String(operationId)
      : `merit:trophy:${itemInstanceId || customName || tierKey}`;
    if (this.appliedOperations.has(opKey)) {
      return { ...clone(this.appliedOperations.get(opKey)), ok: true, idempotent: true };
    }
    const value = Math.max(0, Math.floor(num(this.config.trophyTurnIn?.[tierKey], 0)));
    if (value <= 0) return { ok: false, code: 'trophyValueZero', tier: tierKey };
    if (typeof applyRemove === 'function') {
      let removed;
      try {
        removed = applyRemove();
      } catch (error) {
        return { ok: false, code: 'trophyRemoveFailed', message: String(error?.message || error) };
      }
      if (removed === false || removed == null || removed?.ok === false) {
        return { ok: false, code: removed?.code || 'trophyRemoveFailed' };
      }
    }
    const now = this._nowMs();
    const resolvedDay = Number.isFinite(Number(day)) ? Math.floor(Number(day)) : this._day();
    this.amount += value;
    this.updatedAt = now;
    const record = {
      itemInstanceId: itemInstanceId != null ? String(itemInstanceId) : null,
      customName: customName != null ? String(customName) : null,
      tier: tierKey,
      merit: value,
      day: resolvedDay,
      at: now,
      operationId: opKey
    };
    this.turnedInTrophies.push(record);
    if (this.turnedInTrophies.length > 200) this.turnedInTrophies.splice(0, this.turnedInTrophies.length - 200);
    this._recordEntry({
      type: 'trophyTurnIn',
      delta: value,
      balance: this.amount,
      operationId: opKey,
      tier: tierKey,
      customName: record.customName,
      day: resolvedDay,
      at: now
    });
    const result = {
      ok: true,
      idempotent: false,
      tier: tierKey,
      merit: value,
      balance: this.amount,
      itemInstanceId: record.itemInstanceId,
      customName: record.customName,
      operationId: opKey
    };
    this._rememberOperation(opKey, result);
    const payload = { ...result, day: resolvedDay };
    this._emit('merit.trophyTurnedIn', payload);
    return result;
  }

  // ─── 战旗实物出售（换铜钱，与献旗上交独立） ─────────────

  /**
   * 出售「XXX的主将大旗」实物换铜钱（商店/卖给其他人共用接口）。
   * 价格按旗主档位（config.trophySell），不高于上交军功折算铜钱（防套利）。
   * @param {Object} input
   * @param {string|null} [input.itemInstanceId]
   * @param {string|null} [input.tier]
   * @param {string|null} [input.customName]
   * @param {string|null} [input.operationId]
   * @param {Function|null} [input.applySell] - ({value, tier}) => boolean|{ok:boolean}（完成实物移除+发铜钱）
   */
  sellTrophy({
    itemInstanceId = null,
    tier = null,
    customName = null,
    operationId = null,
    day = null,
    applySell = null
  } = {}) {
    const tierKey = resolveTrophyTier({ tier, customName });
    const opKey = operationId != null
      ? String(operationId)
      : `merit:sell-trophy:${itemInstanceId || customName || tierKey}`;
    if (this.appliedOperations.has(opKey)) {
      return { ...clone(this.appliedOperations.get(opKey)), ok: true, idempotent: true };
    }
    const value = Math.max(0, Math.floor(num(this.config.trophySell?.[tierKey], 0)));
    if (value <= 0) return { ok: false, code: 'trophySellValueZero', tier: tierKey };
    if (typeof applySell === 'function') {
      let sold;
      try {
        sold = applySell({ value, tier: tierKey, customName });
      } catch (error) {
        return { ok: false, code: 'trophySellFailed', message: String(error?.message || error) };
      }
      if (sold === false || sold == null || sold?.ok === false) {
        return { ok: false, code: sold?.code || 'trophySellFailed' };
      }
    }
    const now = this._nowMs();
    const resolvedDay = Number.isFinite(Number(day)) ? Math.floor(Number(day)) : this._day();
    this.updatedAt = now;
    const record = {
      itemInstanceId: itemInstanceId != null ? String(itemInstanceId) : null,
      customName: customName != null ? String(customName) : null,
      tier: tierKey,
      copper: value,
      day: resolvedDay,
      at: now,
      operationId: opKey
    };
    this.soldTrophies.push(record);
    if (this.soldTrophies.length > 200) this.soldTrophies.splice(0, this.soldTrophies.length - 200);
    this._recordEntry({
      type: 'trophySold',
      delta: 0,
      balance: this.amount,
      copper: value,
      tier: tierKey,
      customName: record.customName,
      operationId: opKey,
      day: resolvedDay,
      at: now
    });
    const result = {
      ok: true,
      idempotent: false,
      tier: tierKey,
      copper: value,
      balance: this.amount,
      itemInstanceId: record.itemInstanceId,
      customName: record.customName,
      operationId: opKey
    };
    this._rememberOperation(opKey, result);
    this._emit('merit.trophySold', { ...result, day: resolvedDay });
    return result;
  }

  // ─── 兑换铜钱 / 军饷（单向） ───────────────────────────

  /** 当日兑换计数只读视图（预览/查询不翻日写状态，跨日自然归零）。 */
  _exchangeDayState() {
    const day = this._day();
    if (this.meritExchangeDay && this.meritExchangeDay.day === day) {
      return { day, spentMerit: Math.max(0, Math.floor(num(this.meritExchangeDay.spentMerit, 0))) };
    }
    return { day, spentMerit: 0 };
  }

  /**
   * 军功兑换预演（P29/A1：基础段 + 超额段拆档、超硬日顶整笔拒绝；纯计算不改状态）。
   * 供 UI 预览与 exchangeMerit 共用同一公式，避免显示与实收不一致。
   */
  previewMeritExchange(target = 'copper', merit = 0) {
    const targetKey = String(target || '');
    if (targetKey !== 'copper' && targetKey !== 'armyPay') {
      return { ok: false, code: 'exchangeNotAllowed', target: targetKey };
    }
    const spend = Math.max(0, Math.floor(num(merit, 0)));
    if (spend <= 0) return { ok: false, code: 'invalidAmount' };

    const cfg = this.config.exchange || {};
    const baseRate = targetKey === 'copper'
      ? Math.max(0, num(cfg.copperPerMerit, 50))
      : Math.max(0, num(cfg.armyPayPerMerit, 50));
    if (baseRate <= 0) return { ok: false, code: 'exchangeRateMissing', target: targetKey };

    const baseQuota = Math.max(0, Math.floor(num(cfg.dailyBaseQuota, 100)));
    const softCap = Math.max(baseQuota, Math.floor(num(cfg.dailySoftCap, 300)));
    const overflowRate = Math.max(0, num(cfg.overflowRate, 20));
    const dayState = this._exchangeDayState();
    const used = dayState.spentMerit;

    const baseRoom = Math.max(0, baseQuota - used);
    const overRoom = Math.max(0, softCap - Math.max(used, baseQuota));
    const remainingBefore = Math.max(0, softCap - used);

    const baseSpend = Math.min(spend, baseRoom);
    const overSpend = Math.min(spend - baseSpend, overRoom);
    const acceptedSpend = baseSpend + overSpend;
    if (acceptedSpend < spend) {
      return {
        ok: false,
        code: 'exchangeDailyCapReached',
        target: targetKey,
        requestedMerit: spend,
        remainingMerit: remainingBefore,
        spentToday: used,
        dailyBaseQuota: baseQuota,
        dailySoftCap: softCap,
        day: dayState.day,
        message: `今日军功兑换已达上限或超出剩余额度（今日已兑 ${used}/${softCap}，本次最多可兑 ${remainingBefore} 军功）。`
      };
    }

    const gainedBase = Math.floor(baseSpend * baseRate);
    const gainedOver = Math.floor(overSpend * overflowRate);
    const gained = gainedBase + gainedOver;
    if (gained <= 0) return { ok: false, code: 'exchangeTooSmall', target: targetKey };
    const breakdown = [
      ...(baseSpend > 0 ? [{ tier: 'base', merit: baseSpend, rate: baseRate, gained: gainedBase }] : []),
      ...(overSpend > 0 ? [{ tier: 'overflow', merit: overSpend, rate: overflowRate, gained: gainedOver }] : [])
    ];
    const appliedRate = Number((gained / spend).toFixed(3));
    const currentRate = used < baseQuota ? baseRate : (used < softCap ? overflowRate : 0);
    return {
      ok: true,
      target: targetKey,
      merit: spend,
      rate: breakdown.length === 1 ? breakdown[0].rate : appliedRate,
      appliedRate,
      gained,
      breakdown,
      currentRate,
      daily: {
        day: dayState.day,
        spentToday: used,
        afterSpent: used + spend,
        dailyBaseQuota: baseQuota,
        dailySoftCap: softCap,
        overflowRate,
        remainingBefore,
        remainingAfter: Math.max(0, remainingBefore - spend)
      }
    };
  }

  /**
   * 军功 → 铜钱 / 军饷（单向；禁止铜钱/军饷 → 军功；P29/A1 日额度与递减汇率）。
   * @param {Object} input
   * @param {'copper'|'armyPay'} input.target
   * @param {number} input.merit
   * @param {string|null} [input.operationId]
   * @param {Function|null} [input.applyGrant] - ({target, amount, merit}) => boolean|{ok:boolean}
   */
  exchangeMerit({
    target = 'copper',
    merit = 0,
    operationId = null,
    applyGrant = null
  } = {}) {
    const targetKey = String(target || '');
    if (targetKey !== 'copper' && targetKey !== 'armyPay') {
      return { ok: false, code: 'exchangeNotAllowed', target: targetKey };
    }
    const spend = Math.max(0, Math.floor(num(merit, 0)));
    if (spend <= 0) return { ok: false, code: 'invalidAmount' };
    const opKey = operationId != null ? String(operationId) : null;
    // 同 operationId 幂等重放优先于余额/日额度检查：确保首次成交后换日或日顶已满也能取回原回执。
    if (opKey && this.appliedOperations.has(opKey)) {
      return { ...clone(this.appliedOperations.get(opKey)), ok: true, idempotent: true };
    }
    if (this.amount < spend) {
      return { ok: false, code: 'insufficientMerit', balance: this.amount, required: spend };
    }
    const preview = this.previewMeritExchange(targetKey, spend);
    if (!preview.ok) return preview;

    if (typeof applyGrant === 'function') {
      let granted;
      try {
        granted = applyGrant({ target: targetKey, amount: preview.gained, merit: spend });
      } catch (error) {
        return { ok: false, code: 'exchangeGrantFailed', message: String(error?.message || error) };
      }
      if (granted === false || granted == null || granted?.ok === false) {
        // 发钱失败不扣军功也不占当日兑换额度
        return { ok: false, code: granted?.code || 'exchangeGrantFailed' };
      }
    }
    const now = this._nowMs();
    const day = preview.daily.day;
    this.meritExchangeDay = { day, spentMerit: preview.daily.afterSpent };
    this.amount -= spend;
    this.updatedAt = now;
    this._recordEntry({
      type: 'exchange',
      delta: -spend,
      balance: this.amount,
      target: targetKey,
      gained: preview.gained,
      rate: preview.rate,
      breakdown: clone(preview.breakdown),
      operationId: opKey,
      day,
      at: now
    });
    const result = {
      ok: true,
      idempotent: false,
      target: targetKey,
      merit: spend,
      rate: preview.rate,
      appliedRate: preview.appliedRate,
      gained: preview.gained,
      breakdown: clone(preview.breakdown),
      daily: clone(preview.daily),
      balance: this.amount,
      operationId: opKey
    };
    if (opKey) this._rememberOperation(opKey, result);
    this._emit('merit.exchanged', { ...result, day });
    return result;
  }

  // ─── 军功商店（个人无限货架 / 军队营地批次限量） ────────

  /** 解析商店条目（personal / army）。 */
  _resolveShopEntry(entryId, source = null) {
    const id = entryId != null ? String(entryId) : '';
    if (!id) return null;
    const search = (list, kind) => {
      for (const entry of Array.isArray(list) ? list : []) {
        if (!entry || typeof entry !== 'object') continue;
        const key = entry.entryId != null ? String(entry.entryId) : (entry.id != null ? String(entry.id) : '');
        if (key === id) return { entry, source: kind };
      }
      return null;
    };
    if (source === 'personal') return search(this.config.personalShop.items, 'personal');
    if (source === 'army') return search(this.config.armyShop.items, 'army');
    return search(this.config.personalShop.items, 'personal')
      || search(this.config.armyShop.items, 'army');
  }

  _resolveCampLevel(campId, explicitLevel) {
    if (explicitLevel != null && Number.isFinite(Number(explicitLevel))) {
      return Math.max(1, Math.floor(Number(explicitLevel)));
    }
    if (campId != null && typeof this.getCampLevel === 'function') {
      const level = Number(this.getCampLevel(String(campId)));
      if (Number.isFinite(level) && level > 0) return Math.floor(level);
    }
    return 1;
  }

  _purchaseLimit(entry, source, campId) {
    if (source === 'personal') {
      if (this.config.personalShop.unlimited === true) return { limit: -1, used: 0, key: null };
      const limit = Math.floor(num(this.config.personalShop.limitPerItem, -1));
      if (limit < 0) return { limit: -1, used: 0, key: null };
      const entryId = String(entry.entryId ?? entry.id);
      return { limit, used: this.personalPurchases.get(entryId) || 0, key: `p:${entryId}` };
    }
    if (this.config.armyShop.batchLimited === false) return { limit: -1, used: 0, key: null };
    const batchLimit = Math.floor(num(entry.batchLimit, 0));
    if (batchLimit <= 0) return { limit: -1, used: 0, key: null };
    const entryId = String(entry.entryId ?? entry.id);
    const key = `${campId != null ? String(campId) : (entry.campId != null ? String(entry.campId) : 'default')}:${entryId}`;
    return { limit: batchLimit, used: this.batchPurchases.get(key) || 0, key };
  }

  /**
   * 购买军功商品。
   * - 个人物品：不限购/不限量；buyMax=true 时按余额买满（可连续重复购买）；
   * - 军队/营地军备：按营地等级解锁 + 批次限量。
   * @param {Object} input
   * @param {string} input.entryId
   * @param {'personal'|'army'|null} [input.source]
   * @param {number} [input.quantity]
   * @param {boolean} [input.buyMax]
   * @param {string|null} [input.campId]
   * @param {number|null} [input.campLevel]
   * @param {string|null} [input.operationId]
   * @param {Function|null} [input.applyGrants] - ({entry, quantity, source, campId, operationId}) => boolean|{ok:boolean}
   */
  purchase({
    entryId = null,
    source = null,
    quantity = 1,
    buyMax = false,
    campId = null,
    campLevel = null,
    operationId = null,
    applyGrants = null
  } = {}) {
    const resolved = this._resolveShopEntry(entryId, source);
    if (!resolved) return { ok: false, code: 'unknownEntry', entryId };
    const { entry, source: entrySource } = resolved;
    const entryKey = String(entry.entryId ?? entry.id);
    const unitCost = Math.max(0, Math.floor(num(entry.price, 0)));
    if (unitCost <= 0) return { ok: false, code: 'invalidPrice', entryId: entryKey };
    const opKey = operationId != null ? String(operationId) : null;
    if (opKey && this.appliedOperations.has(opKey)) {
      return { ...clone(this.appliedOperations.get(opKey)), ok: true, idempotent: true };
    }
    this._syncBatchCycle();
    const level = this._resolveCampLevel(campId, campLevel);
    const requireLevel = Math.max(0, Math.floor(num(entry.unlockCampLevel, 0)));
    if (entrySource === 'army' && this.config.armyShop.limitedByCampLevel !== false
      && requireLevel > level) {
      return {
        ok: false,
        code: 'campLevelLocked',
        entryId: entryKey,
        requiredLevel: requireLevel,
        campLevel: level
      };
    }
    const { limit, used, key: limitKey } = this._purchaseLimit(entry, entrySource, campId);
    const remaining = limit < 0 ? Infinity : Math.max(0, limit - used);
    const affordable = Math.floor(this.amount / unitCost);
    const maxBuyable = Math.min(affordable, remaining === Infinity ? affordable : remaining);
    const wantMax = buyMax === true || quantity === 'max' || quantity === -1;
    let qty = wantMax ? maxBuyable : Math.max(1, Math.floor(num(quantity, 1)));
    if (!wantMax && remaining !== Infinity && qty > remaining) {
      return { ok: false, code: 'batchLimitExceeded', entryId: entryKey, remaining };
    }
    if (qty <= 0 || (Number.isFinite(remaining) && remaining <= 0 && wantMax)) {
      if (affordable < 1) {
        return { ok: false, code: 'insufficientMerit', balance: this.amount, required: unitCost, entryId: entryKey };
      }
      return { ok: false, code: 'batchLimitExceeded', entryId: entryKey, remaining: Number.isFinite(remaining) ? remaining : 0 };
    }
    const totalCost = unitCost * qty;
    if (this.amount < totalCost) {
      return { ok: false, code: 'insufficientMerit', balance: this.amount, required: totalCost, entryId: entryKey };
    }
    if (typeof applyGrants === 'function') {
      let granted;
      try {
        granted = applyGrants({ entry: clone(entry), quantity: qty, source: entrySource, campId, operationId: opKey });
      } catch (error) {
        return { ok: false, code: 'grantFailed', entryId: entryKey, message: String(error?.message || error) };
      }
      if (granted === false || granted == null || granted?.ok === false) {
        return { ok: false, code: granted?.code || 'grantFailed', entryId: entryKey, ...(granted || {}) };
      }
    }
    const now = this._nowMs();
    const day = this._day();
    this.amount -= totalCost;
    this.updatedAt = now;
    if (limitKey) {
      if (entrySource === 'personal') this.personalPurchases.set(entryKey, used + qty);
      else this.batchPurchases.set(limitKey, used + qty);
    }
    this._recordEntry({
      type: 'purchase',
      delta: -totalCost,
      balance: this.amount,
      entryId: entryKey,
      source: entrySource,
      quantity: qty,
      unitPrice: unitCost,
      campId: campId != null ? String(campId) : null,
      operationId: opKey,
      day,
      at: now
    });
    const result = {
      ok: true,
      idempotent: false,
      entryId: entryKey,
      source: entrySource,
      quantity: qty,
      unitPrice: unitCost,
      cost: totalCost,
      balance: this.amount,
      campId: campId != null ? String(campId) : null,
      entry: clone(entry),
      grants: clone(entry.grants || []),
      operationId: opKey
    };
    if (opKey) this._rememberOperation(opKey, result);
    this._emit('merit.purchased', { ...result, day });
    return result;
  }

  /** 商店视图（军团面板军功页数据源）：个人无限货架 + 军队营地限量 + 兑换选项。 */
  getShopView({ campId = null, campLevel = null } = {}) {
    this._syncBatchCycle();
    const level = this._resolveCampLevel(campId, campLevel);
    const viewEntry = (entry, source) => {
      const entryId = String(entry.entryId ?? entry.id ?? '');
      const price = Math.max(0, Math.floor(num(entry.price, 0)));
      const requireLevel = Math.max(0, Math.floor(num(entry.unlockCampLevel, 0)));
      const locked = source === 'army' && this.config.armyShop.limitedByCampLevel !== false
        && requireLevel > level;
      const { limit, used } = this._purchaseLimit(entry, source, campId);
      const remaining = limit < 0 ? -1 : Math.max(0, limit - used);
      return {
        entryId,
        source,
        name: String(entry.name || entryId),
        description: entry.description ? String(entry.description) : '',
        price,
        grants: clone(entry.grants || []),
        unlockCampLevel: requireLevel,
        campLevel: level,
        locked,
        batchLimit: limit,
        purchased: used,
        remaining,
        affordable: price > 0 ? Math.floor(this.amount / price) : 0,
        canBuyMax: !locked && limit < 0 && price > 0 && this.amount >= price
      };
    };
    return {
      amount: this.amount,
      campId: campId != null ? String(campId) : null,
      campLevel: level,
      personal: (this.config.personalShop.items || []).map(entry => viewEntry(entry, 'personal')),
      army: (this.config.armyShop.items || []).map(entry => viewEntry(entry, 'army')),
      exchange: this.getExchangeOptions(),
      exchangeDaily: this.getExchangeDailyInfo()
    };
  }

  getExchangeOptions() {
    const cfg = this.config.exchange || {};
    const baseQuota = Math.max(0, Math.floor(num(cfg.dailyBaseQuota, 100)));
    const softCap = Math.max(baseQuota, Math.floor(num(cfg.dailySoftCap, 300)));
    const overflowRate = Math.max(0, num(cfg.overflowRate, 20));
    const used = this._exchangeDayState().spentMerit;
    const raw = [
      {
        key: 'copper',
        label: '铜钱',
        rate: Math.max(0, num(cfg.copperPerMerit, 50)),
        itemId: cfg.copperItemId || 'currency.copper'
      },
      {
        key: 'armyPay',
        label: '军饷',
        rate: Math.max(0, num(cfg.armyPayPerMerit, 50)),
        itemId: cfg.armyPayItemId || 'currency.copper'
      }
    ].filter(option => option.rate > 0);
    // 同一账本物品（如 Demo 的 currency.copper 同时是铜钱/军饷）合并为一个兑换项，避免同账本双价
    const merged = new Map();
    for (const option of raw) {
      const ledgerKey = option.itemId || option.key;
      const existing = merged.get(ledgerKey);
      if (!existing) {
        merged.set(ledgerKey, { ...option });
        continue;
      }
      if (!existing.label.includes(option.label)) existing.label = `${existing.label} / ${option.label}`;
      existing.rate = Math.max(existing.rate, option.rate);
    }
    return [...merged.values()].map(option => {
      const baseRate = option.rate;
      const currentRate = used < baseQuota ? baseRate : (used < softCap ? overflowRate : 0);
      const preview10 = this.previewMeritExchange(option.key, Math.min(10, Math.max(1, softCap - used)));
      return {
        ...option,
        baseRate,
        currentRate,
        overflowRate,
        remainingMerit: Math.max(0, softCap - used),
        preview10: preview10.ok ? { merit: preview10.merit, gained: preview10.gained, rate: preview10.rate } : null
      };
    });
  }

  /** 兑换日额度汇总（供军团面板标题/提示行直接读取）。 */
  getExchangeDailyInfo() {
    const cfg = this.config.exchange || {};
    const baseQuota = Math.max(0, Math.floor(num(cfg.dailyBaseQuota, 100)));
    const softCap = Math.max(baseQuota, Math.floor(num(cfg.dailySoftCap, 300)));
    const state = this._exchangeDayState();
    return {
      day: state.day,
      spentMerit: state.spentMerit,
      dailyBaseQuota: baseQuota,
      dailySoftCap: softCap,
      baseRate: Math.max(0, num(cfg.copperPerMerit, 50)),
      overflowRate: Math.max(0, num(cfg.overflowRate, 20)),
      remainingMerit: Math.max(0, softCap - state.spentMerit)
    };
  }

  /** 章节/营地周期切换时重置军队军备批次限量（个人不限购不受影响）。 */
  resetArmyBatch({ campId = null } = {}) {
    if (campId == null) {
      this.batchPurchases.clear();
      this.batchCycleStartDay = this._day();
      return { ok: true, reset: 'all' };
    }
    const prefix = `${String(campId)}:`;
    for (const key of [...this.batchPurchases.keys()]) {
      if (key.startsWith(prefix)) this.batchPurchases.delete(key);
    }
    return { ok: true, reset: String(campId) };
  }

  // ─── 内部：流水 / 事件 / 序列化 ─────────────────────────

  _recordEntry(entry) {
    this.ledgerEntries.push(entry);
    const max = Math.max(50, Math.floor(num(this.config.maxLedgerEntries, 500)));
    if (this.ledgerEntries.length > max) {
      this.ledgerEntries.splice(0, this.ledgerEntries.length - max);
    }
  }

  _rememberOperation(operationId, result) {
    if (!operationId) return;
    this.appliedOperations.set(String(operationId), clone(result));
    const max = Math.max(100, Math.floor(num(this.config.maxOperationRecords, 2000)));
    while (this.appliedOperations.size > max) {
      const first = this.appliedOperations.keys().next().value;
      if (first === undefined) break;
      this.appliedOperations.delete(first);
    }
  }

  _emit(event, payload) {
    if (!this.onEvent) return;
    try {
      this.onEvent(event, payload);
    } catch (_error) {
      // 消费方异常不影响军功账本
    }
  }

  serialize() {
    return {
      schemaVersion: MERIT_SETTLEMENT_SCHEMA_VERSION,
      ledger: this.getLedger(),
      amount: this.amount,
      lastSettledBattleId: this.lastSettledBattleId,
      settledBattleIds: [...this.settledBattleIds],
      settlements: [...this.settlements.values()].map(item => clone(item)),
      operations: [...this.appliedOperations.entries()].map(([key, result]) => ({ key, result: clone(result) })),
      ledgerEntries: clone(this.ledgerEntries),
      batchPurchases: [...this.batchPurchases.entries()].map(([key, count]) => ({ key, count })),
      personalPurchases: [...this.personalPurchases.entries()].map(([key, count]) => ({ key, count })),
      turnedInTrophies: clone(this.turnedInTrophies),
      soldTrophies: clone(this.soldTrophies),
      batchCycleStartDay: this.batchCycleStartDay,
      meritExchangeDay: clone(this.meritExchangeDay),
      updatedAt: this.updatedAt
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false, code: 'invalidSnapshot' };
    this.amount = Math.max(0, Math.floor(num(snapshot.amount ?? snapshot.ledger?.amount, 0)));
    this.lastSettledBattleId = snapshot.lastSettledBattleId ?? snapshot.ledger?.lastSettledBattleId ?? null;
    const settledIds = Array.isArray(snapshot.settledBattleIds)
      ? snapshot.settledBattleIds
      : (Array.isArray(snapshot.ledger?.settledBattleIds) ? snapshot.ledger.settledBattleIds : []);
    this.settledBattleIds = [];
    for (const id of settledIds) {
      if (id == null) continue;
      const key = String(id);
      if (key && !this.settledBattleIds.includes(key)) this.settledBattleIds.push(key);
    }
    this.settlements = new Map();
    const settlementList = Array.isArray(snapshot.settlements)
      ? snapshot.settlements
      : (snapshot.settlements && typeof snapshot.settlements === 'object'
        ? Object.values(snapshot.settlements)
        : []);
    for (const settlement of settlementList) {
      if (!settlement || settlement.battleId == null) continue;
      const key = String(settlement.battleId);
      this.settlements.set(key, clone(settlement));
      if (!this.settledBattleIds.includes(key)) this.settledBattleIds.push(key);
    }
    this.appliedOperations = new Map();
    for (const entry of Array.isArray(snapshot.operations) ? snapshot.operations : []) {
      if (!entry || entry.key == null) continue;
      this.appliedOperations.set(String(entry.key), clone(entry.result || {}));
    }
    this.ledgerEntries = Array.isArray(snapshot.ledgerEntries) ? clone(snapshot.ledgerEntries) : [];
    this.batchPurchases = new Map();
    for (const entry of Array.isArray(snapshot.batchPurchases) ? snapshot.batchPurchases : []) {
      if (!entry || entry.key == null) continue;
      this.batchPurchases.set(String(entry.key), Math.max(0, Math.floor(num(entry.count, 0))));
    }
    this.personalPurchases = new Map();
    for (const entry of Array.isArray(snapshot.personalPurchases) ? snapshot.personalPurchases : []) {
      if (!entry || entry.key == null) continue;
      this.personalPurchases.set(String(entry.key), Math.max(0, Math.floor(num(entry.count, 0))));
    }
    this.turnedInTrophies = Array.isArray(snapshot.turnedInTrophies) ? clone(snapshot.turnedInTrophies) : [];
    this.soldTrophies = Array.isArray(snapshot.soldTrophies) ? clone(snapshot.soldTrophies) : [];
    this.batchCycleStartDay = snapshot.batchCycleStartDay != null
      ? Math.max(1, Math.floor(num(snapshot.batchCycleStartDay, 1)))
      : null;
    this.meritExchangeDay = {
      day: snapshot.meritExchangeDay?.day != null ? Math.max(1, Math.floor(num(snapshot.meritExchangeDay.day, 1))) : null,
      spentMerit: Math.max(0, Math.floor(num(snapshot.meritExchangeDay?.spentMerit, 0)))
    };
    this.updatedAt = snapshot.updatedAt != null ? Math.floor(num(snapshot.updatedAt, 0)) : null;
    return { ok: true, amount: this.amount };
  }
}

export default MilitaryMeritSystem;
