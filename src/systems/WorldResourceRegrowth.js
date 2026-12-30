/**
 * WorldResourceRegrowth - 野外资源跨日再生（模块 21）
 *
 * 铁律：
 * - 只在跨日结算（过夜/剧情跨日）调用 settleDay(day)；场景内自由探索或现实秒流逝不触发任何刷新。
 * - 只认日期差与配额，不认过夜次数：同日重复调用幂等，一个月内矿物不因多次过夜而多恢复一丝。
 * - 猎物分大(64)/中(36)/小(18)三档存栏上限，按批次缓慢繁衍补充；打光触发迁徙冷却。
 */

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export class WorldResourceRegrowth {
  constructor({
    config = null,
    daysPerMonth = 30,
    listResourceEntries = null,
    restoreResourceEntry = null,
    listHerds = null,
    countLiveHerdUnits = null,
    getMissingHerdPlacementIds = null,
    respawnHerdPlacements = null,
    syncLedgerStock = null,
    onEvent = null
  } = {}) {
    const cfg = config || {};
    this.config = {
      enabled: cfg.enabled !== false,
      gameRegrowDays: Math.max(1, Math.floor(num(cfg.gameRegrowDays, 4))),
      herdCaps: { large: 64, medium: 36, small: 18, ...(cfg.herdCaps || {}) },
      herdBatchSize: { large: 4, medium: 3, small: 2, ...(cfg.herdBatchSize || {}) },
      gameMigrateDays: Math.max(0, Math.floor(num(cfg.gameMigrateDays, 12))),
      plantRegrowDays: Math.max(1, Math.floor(num(cfg.plantRegrowDays, 12))),
      mineralMonthlyRegenRatio: Math.max(0, num(cfg.mineralMonthlyRegenRatio, 0.35)),
      mineralMonthlyRegenMin: Math.max(1, Math.floor(num(cfg.mineralMonthlyRegenMin, 10))),
      ...cfg
    };
    this.daysPerMonth = Math.max(1, Math.floor(num(daysPerMonth, 30)));
    this.listResourceEntries = listResourceEntries;
    this.restoreResourceEntry = restoreResourceEntry;
    this.listHerds = listHerds;
    this.countLiveHerdUnits = countLiveHerdUnits;
    this.getMissingHerdPlacementIds = getMissingHerdPlacementIds;
    this.respawnHerdPlacements = respawnHerdPlacements;
    this.syncLedgerStock = syncLedgerStock;
    this.onEvent = onEvent;

    /** placementId → { depletedDay, regrowReadyDay, kind, itemId } */
    this.plants = new Map();
    /** herdKey → { herdKey, tier, cap, lastBreedDay, wipedOutDay, migrateUntilDay, alive } */
    this.herds = new Map();
    /** placementId → { lastMonthIndex } */
    this.minerals = new Map();
  }

  _monthIndex(day) {
    return Math.floor((Math.max(1, Math.floor(day)) - 1) / this.daysPerMonth);
  }

  async settleDay(day = 1) {
    const currentDay = Math.max(1, Math.floor(num(day, 1)));
    if (!this.config.enabled) return { ok: true, skipped: true, day: currentDay };
    const summary = { ok: true, day: currentDay, plantsRestored: 0, mineralsRestored: 0, mineralAmount: 0, beastsRespawned: 0 };

    // ── 1. 植物与矿物（跨日日期差 / 自然月配额判定） ──
    const entries = typeof this.listResourceEntries === 'function' ? (this.listResourceEntries() || []) : [];
    const monthIdx = this._monthIndex(currentDay);
    const toRestoreMinerals = [];

    for (const entry of entries) {
      if (!entry || !entry.placementId) continue;
      const pid = String(entry.placementId);
      if (entry.kind === 'plant') {
        const known = this.plants.get(pid);
        if (!entry.depleted && num(entry.remaining, 0) > 0) {
          if (known) this.plants.delete(pid);
          continue;
        }
        // 采空状态：首次发现（跨日时刻）记为昨天采空，保证 depletedDay + 12 日恰好间隔 12 个整天
        const record = known || { depletedDay: Math.max(0, currentDay - 1), kind: 'plant', itemId: entry.itemId || null };
        record.regrowReadyDay = record.depletedDay + this.config.plantRegrowDays;
        this.plants.set(pid, record);
        if (currentDay >= record.regrowReadyDay) {
          if (this.restoreResourceEntry) {
            await this.restoreResourceEntry({ ...entry, kind: 'plant', restoreMode: 'full', day: currentDay });
          }
          this.plants.delete(pid);
          summary.plantsRestored += 1;
        }
      } else if (entry.kind === 'mineral') {
        const known = this.minerals.get(pid);
        if (!known) {
          this.minerals.set(pid, { lastMonthIndex: monthIdx });
          continue;
        }
        // 矿物只在自然月跨月时恢复；同月内重复过夜绝不增加储量
        if (monthIdx <= num(known.lastMonthIndex, monthIdx)) continue;
        known.lastMonthIndex = monthIdx;
        const maxRemaining = Math.max(0, Math.floor(num(entry.maxRemaining, 0)));
        const remaining = entry.depleted ? 0 : Math.max(0, Math.floor(num(entry.remaining, 0)));
        if (maxRemaining <= 0 || remaining >= maxRemaining) continue;
        const quota = Math.max(
          this.config.mineralMonthlyRegenMin,
          Math.round(maxRemaining * this.config.mineralMonthlyRegenRatio)
        );
        const amount = Math.min(quota, maxRemaining - remaining);
        if (amount > 0) toRestoreMinerals.push({ ...entry, kind: 'mineral', restoreMode: 'amount', amount, day: currentDay });
      }
    }

    for (const item of toRestoreMinerals) {
      if (this.restoreResourceEntry) await this.restoreResourceEntry(item);
      if (this.syncLedgerStock) this.syncLedgerStock(item.placementId, item.amount);
      summary.mineralsRestored += 1;
      summary.mineralAmount += item.amount;
    }

    // ── 2. 猎群（大64/中36/小18，按批次繁衍，打光迁徙冷却） ──
    const herdDefs = typeof this.listHerds === 'function' ? (this.listHerds() || []) : [];
    const respawnBatch = [];
    for (const herd of herdDefs) {
      if (!herd || !herd.herdKey || !Array.isArray(herd.placementIds) || herd.placementIds.length === 0) continue;
      // 未加载场景/流式未挂载猎群不据 0 实体误判灭绝，跳过本轮更新
      if (herd.loaded === false) continue;
      const tier = ['large', 'medium', 'small'].includes(herd.tier) ? herd.tier : 'small';
      const cap = Math.max(1, Math.floor(num(this.config.herdCaps[tier], tier === 'large' ? 64 : tier === 'medium' ? 36 : 18)));
      const alive = typeof this.countLiveHerdUnits === 'function' ? num(this.countLiveHerdUnits(herd), 0) : 0;
      const prev = this.herds.get(herd.herdKey);
      const state = prev || {
        herdKey: herd.herdKey, tier, cap, lastBreedDay: currentDay,
        wipedOutDay: null, migrateUntilDay: null, alive
      };
      state.cap = cap;
      state.tier = tier;

      if (alive <= 0 && state.wipedOutDay == null) {
        state.wipedOutDay = currentDay;
        state.migrateUntilDay = currentDay + this.config.gameMigrateDays;
      } else if (alive > 0) {
        state.wipedOutDay = null;
      }

      const inMigrate = state.migrateUntilDay != null && currentDay < state.migrateUntilDay;
      if (!inMigrate && alive < cap && (currentDay - num(state.lastBreedDay, currentDay)) >= this.config.gameRegrowDays) {
        const batch = Math.max(1, Math.floor(num(this.config.herdBatchSize[tier], 2)));
        const addCount = Math.min(cap - alive, batch);
        const candidateIds = typeof this.getMissingHerdPlacementIds === 'function'
          ? (this.getMissingHerdPlacementIds(herd) || [])
          : herd.placementIds;
        const chosen = candidateIds.slice(0, addCount);
        if (chosen.length > 0) {
          respawnBatch.push({ herdKey: herd.herdKey, ids: chosen });
          // 乐观预记刷新日（实际刷出数在下方汇总）；同日多次调用有幂等 lastBreedDay 保证不重复刷
          state.lastBreedDay = currentDay;
        }
      }
      state.alive = alive;
      this.herds.set(herd.herdKey, state);
    }

    if (respawnBatch.length > 0) {
      const allIds = [];
      for (const batch of respawnBatch) allIds.push(...batch.ids);
      const spawned = this.respawnHerdPlacements
        ? await this.respawnHerdPlacements(allIds)
        : 0;
      summary.beastsRespawned = num(spawned, 0);
    }

    if (this.onEvent && (summary.plantsRestored > 0 || summary.mineralsRestored > 0 || summary.beastsRespawned > 0)) {
      try { this.onEvent('world.resourcesRegrown', summary); } catch (_) { /* ignore */ }
    }
    return summary;
  }

  serialize() {
    return {
      plants: [...this.plants.entries()].map(([k, v]) => [k, { ...v }]),
      herds: [...this.herds.entries()].map(([k, v]) => [k, { ...v }]),
      minerals: [...this.minerals.entries()].map(([k, v]) => [k, { ...v }])
    };
  }

  restore(snapshot = {}) {
    this.plants = new Map(Array.isArray(snapshot.plants) ? snapshot.plants.map(([k, v]) => [String(k), { ...v }]) : []);
    this.herds = new Map(Array.isArray(snapshot.herds) ? snapshot.herds.map(([k, v]) => [String(k), { ...v }]) : []);
    this.minerals = new Map(Array.isArray(snapshot.minerals) ? snapshot.minerals.map(([k, v]) => [String(k), { ...v }]) : []);
    return { ok: true };
  }
}

export default WorldResourceRegrowth;
