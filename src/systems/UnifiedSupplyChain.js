/**
 * UnifiedSupplyChain - 统一军粮/军饷/草料折算与总量汇总链（模块 21）
 *
 * 概念等价：军粮 = 粮食（resource.food，1 件物品 = 1 斗）、军饷 = 铜钱（currency.copper ledger 数值）、
 * 草料 = resource.forage（1 件物品 = 1 束）。粮仓（城/营/要塞/关隘）为纯数值无格子，是库存粮唯一真源。
 *
 * 顺序链（依次消耗与统计）：
 *   粮食：① 可达据点粮仓数值 → ② 可达通用仓物品(1件=1斗) → ③ 随军运粮车/运货车物品 → ④ 背包物品
 *   草料：① 可达据点粮仓内草料数值 → ② 通用仓草料物品(1件=1束) → ③ 车货舱草料物品 → ④ 背包草料物品
 *   铜钱：① 可达据点库钱/通用仓铜钱数值 → ③ 车货舱 ledger 铜钱 → ④ 背包 ledger 铜钱
 *
 * 后台自动按链折算，不弹阻塞窗口；整数物品折抵小数需求时多取部分以 drawn - consumed 差值返还给调用方（随身零头袋），绝不产生虚空粮。
 * 汇总展示按物理容器唯一 key 去重求和，带 TTL/失效缓存，不每帧遍历 999 格箱子。
 */

import { computeDailyUpkeep } from './FoodLedgerSystem.js';

const KIND_META = Object.freeze({
  food: Object.freeze({ itemId: 'resource.food', mode: 'item' }),
  forage: Object.freeze({ itemId: 'resource.forage', mode: 'item' }),
  copper: Object.freeze({ itemId: 'currency.copper', mode: 'ledger' })
});

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round3(value) {
  return Math.round(num(value, 0) * 1000) / 1000;
}

export class UnifiedSupplyChain {
  /**
   * @param {Object} options
   * @param {Object} options.foodLedger - FoodLedgerSystem（读宿主粮仓数值、AI 随身袋）
   * @param {Function} options.resolveStages - ({armyId, kind}) => [{ tier:'granary'|'general'|'carts'|'packs', items:[...] }]（已按可达性过滤①②层）
   *   items 条目支持：
   *   - 粮仓层：{ hostId }（读 FoodLedgerSystem 宿主粮仓数值，含粮仓草料数值）
   *   - 物品/账本容器层：{ key, inventory }（InventoryComponent 或 CargoComponent）
   *   - AI 随身粮袋层：{ key, armyBagId }（读 FoodLedgerSystem army.supply.food）
   * @param {Function} [options.resolveScopeContainers] - ({armyIds, hostIds, includePlayerPack}) => [{ key, kind:'granary'|'inventory' }]（实持汇总容器清单）
   * @param {Function} [options.now] - 单调毫秒时钟
   * @param {number} [options.cacheTtlMs=200]
   */
  constructor({ foodLedger, resolveStages, resolveScopeContainers = null, now = null, cacheTtlMs = 200 } = {}) {
    if (!foodLedger) throw new Error('UnifiedSupplyChain requires foodLedger');
    this.foodLedger = foodLedger;
    this.resolveStages = typeof resolveStages === 'function' ? resolveStages : () => [];
    this.resolveScopeContainers = resolveScopeContainers;
    this.now = typeof now === 'function' ? now : () => Date.now();
    this.cacheTtlMs = Math.max(0, num(cacheTtlMs, 200));
    this._summaryCache = new Map();
  }

  invalidate() {
    this._summaryCache.clear();
  }

  _meta(kind) {
    return KIND_META[kind] || KIND_META.food;
  }

  _stagesFor(armyId, kind) {
    const raw = this.resolveStages({ armyId, kind }) || [];
    // 按 tier 优先级重排（防调用方乱序），同 tier 保持原顺序
    const order = { granary: 0, general: 1, carts: 2, packs: 3 };
    return raw
      .map((stage, index) => ({ ...stage, _order: (order[stage?.tier] ?? 9) * 1000 + index }))
      .filter(s => Array.isArray(s.items) && s.items.length > 0)
      .sort((a, b) => a._order - b._order);
  }

  _itemAvailable(entry, meta) {
    if (entry?.hostId != null) {
      const stats = this.foodLedger.getHostGranaryStats(entry.hostId);
      return meta === KIND_META.forage ? num(stats.forage, 0) : num(stats.food, 0);
    }
    if (entry?.armyBagId != null) {
      const army = this.foodLedger.armies?.get?.(String(entry.armyBagId));
      return army ? num(army.supply?.food, 0) : 0;
    }
    const inv = entry?.inventory;
    if (!inv) return 0;
    if (meta.mode === 'ledger') {
      return typeof inv.getLedgerCount === 'function' ? num(inv.getLedgerCount(meta.itemId), 0) : 0;
    }
    return typeof inv.getItemCount === 'function' ? num(inv.getItemCount(meta.itemId), 0) : 0;
  }

  _entryKey(entry, tier) {
    if (entry?.hostId != null) return `granary:${tier}:${entry.hostId}`;
    if (entry?.armyBagId != null) return `armyBag:${entry.armyBagId}`;
    if (entry?.key != null) return `${tier}:${entry.key}`;
    return `${tier}:${Math.random()}`;
  }

  _consumeEntry(entry, meta, left) {
    if (left <= 1e-9) return { drawn: 0, consumed: 0 };
    if (entry?.hostId != null) {
      if (meta === KIND_META.forage) {
        const take = Math.min(Math.floor(left), Math.floor(this.foodLedger.getHostGranaryStats(entry.hostId).forage));
        const got = take > 0 ? this.foodLedger.drawHostGranaryForage(entry.hostId, take) : 0;
        return { drawn: got, consumed: got };
      }
      const got = this.foodLedger.drawHostGranaryFood(entry.hostId, left);
      return { drawn: got, consumed: Math.min(left, got) };
    }
    if (entry?.armyBagId != null) {
      const army = this.foodLedger.armies?.get?.(String(entry.armyBagId));
      if (!army) return { drawn: 0, consumed: 0 };
      const have = Math.max(0, num(army.supply.food, 0));
      const take = Math.min(have, left);
      army.supply.food = round3(have - take);
      return { drawn: round3(take), consumed: round3(take) };
    }
    const inv = entry?.inventory;
    if (!inv) return { drawn: 0, consumed: 0 };
    if (meta.mode === 'ledger') {
      if (typeof inv.getLedgerCount !== 'function' || typeof inv.removeLedger !== 'function') return { drawn: 0, consumed: 0 };
      const take = Math.min(Math.floor(left), Math.floor(num(inv.getLedgerCount(meta.itemId), 0)));
      if (take <= 0) return { drawn: 0, consumed: 0 };
      return inv.removeLedger(meta.itemId, take) === true ? { drawn: take, consumed: take } : { drawn: 0, consumed: 0 };
    }
    // 物品栈（1 件 = 1 斗 / 1 束）：小数需求向上取整拿一件，找零由 drawn - consumed 返回调用方入账随身袋
    if (typeof inv.getItemCount !== 'function' || typeof inv.removeItem !== 'function') return { drawn: 0, consumed: 0 };
    const have = Math.max(0, Math.floor(num(inv.getItemCount(meta.itemId), 0)));
    const wantItems = Math.min(have, Math.ceil(left - 1e-9));
    if (wantItems <= 0) return { drawn: 0, consumed: 0 };
    const removed = num(inv.removeItem(meta.itemId, wantItems), 0);
    const consumed = Math.min(left, removed);
    return { drawn: round3(removed), consumed: round3(consumed) };
  }

  /** 查询当前军团按链可用量（含可达性过滤后的①②层）。 */
  query({ armyId = null, kind = 'food' } = {}) {
    const meta = this._meta(kind);
    const stages = this._stagesFor(armyId, kind);
    const breakdown = { granary: 0, general: 0, carts: 0, packs: 0 };
    const tiers = [];
    for (const stage of stages) {
      let sum = 0;
      for (const entry of stage.items) sum += this._itemAvailable(entry, meta);
      const key = breakdown[stage.tier] !== undefined ? stage.tier : 'packs';
      breakdown[key] = round3(breakdown[key] + sum);
      tiers.push({ tier: stage.tier, available: round3(sum) });
    }
    const available = round3(Object.values(breakdown).reduce((a, b) => a + b, 0));
    return { ok: true, kind, available, breakdown, tiers };
  }

  /**
   * 按链消耗：返回 { ok, consumed, drawn, shortfall, breakdown }。
   * consumed ≤ drawn（整数物品找零差值 = drawn - consumed，调用方记入随身粮袋）。
   */
  consume({ armyId = null, kind = 'food', amount = 0, reason = 'upkeep' } = {}) {
    const requested = Math.max(0, num(amount, 0));
    const meta = this._meta(kind);
    const stages = this._stagesFor(armyId, kind);
    let left = requested;
    let drawn = 0;
    let consumed = 0;
    const breakdown = { granary: 0, general: 0, carts: 0, packs: 0 };
    for (const stage of stages) {
      if (left <= 1e-9) break;
      for (const entry of stage.items) {
        if (left <= 1e-9) break;
        const r = this._consumeEntry(entry, meta, left);
        if (r.drawn > 0) {
          drawn = round3(drawn + r.drawn);
          consumed = round3(consumed + r.consumed);
          left = round3(Math.max(0, requested - consumed));
          const key = breakdown[stage.tier] !== undefined ? stage.tier : 'packs';
          breakdown[key] = round3(breakdown[key] + r.consumed);
        }
      }
    }
    const shortfall = round3(Math.max(0, requested - consumed));
    if (drawn > 0) this.invalidate();
    return {
      ok: shortfall <= 1e-6,
      kind,
      reason,
      requested: round3(requested),
      consumed: round3(consumed),
      drawn: round3(drawn),
      changeBack: round3(Math.max(0, drawn - consumed)),
      shortfall,
      breakdown
    };
  }

  /**
   * 集合物资总量展示：
   * - owned（实持总量）：按物理容器唯一 key 去重后加总，一斗粮绝不重复计两遍；
   * - chainPool（链上可调用量）：选中军队的可达供给链层级按去重池合并模拟一次（不把远方不可达仓算入，也不重复算共享车辆/背包）。
   */
  summarizeScope({ armyIds = [], hostIds = [], includePlayerPack = false, label = '', bypassCache = false } = {}) {
    const sortedArmies = [...new Set((armyIds || []).map(String))].sort();
    const sortedHosts = [...new Set((hostIds || []).map(String))].sort();
    const cacheKey = JSON.stringify([sortedArmies, sortedHosts, includePlayerPack === true, String(label)]);
    const now = this.now();
    const cached = this._summaryCache.get(cacheKey);
    if (!bypassCache && cached && now - cached.at < this.cacheTtlMs) return JSON.parse(JSON.stringify(cached.value));

    const rawContainers = typeof this.resolveScopeContainers === 'function'
      ? (this.resolveScopeContainers({ armyIds: sortedArmies, hostIds: sortedHosts, includePlayerPack }) || [])
      : [];
    const seen = new Set();
    const containers = [];
    for (const entry of rawContainers) {
      if (!entry || entry.key == null) continue;
      const key = String(entry.key);
      if (seen.has(key)) continue;
      seen.add(key);
      containers.push(entry);
    }

    const owned = { food: 0, copper: 0, forage: 0 };
    for (const entry of containers) {
      if (entry.kind === 'granary' || entry.hostId != null) {
        const stats = this.foodLedger.getHostGranaryStats(entry.hostId);
        owned.food += num(stats.food, 0);
        owned.forage += num(stats.forage, 0);
      } else if (entry.inventory) {
        const inv = entry.inventory;
        owned.food += num(inv.getItemCount?.('resource.food'), 0);
        owned.forage += num(inv.getItemCount?.('resource.forage'), 0);
        owned.copper += num(inv.getLedgerCount?.('currency.copper'), 0);
      } else if (entry.copperPool != null) {
        owned.copper += num(entry.copperPool(), 0);
      }
    }
    owned.food = round3(owned.food);
    owned.forage = Math.floor(owned.forage);
    owned.copper = Math.floor(owned.copper);

    // 链上可调用池：把选中军队的可达 stages 合并为去重池（按条目唯一键）
    const chainPool = { food: 0, copper: 0, forage: 0 };
    if (sortedArmies.length > 0) {
      const poolSeen = { food: new Set(), copper: new Set(), forage: new Set() };
      for (const kind of ['food', 'copper', 'forage']) {
        const meta = this._meta(kind);
        for (const armyId of sortedArmies) {
          for (const stage of this._stagesFor(armyId, kind)) {
            for (const entry of stage.items) {
              const k = this._entryKey(entry, stage.tier);
              if (poolSeen[kind].has(k)) continue;
              poolSeen[kind].add(k);
              chainPool[kind] += this._itemAvailable(entry, meta);
            }
          }
        }
      }
      chainPool.food = round3(chainPool.food);
      chainPool.copper = Math.floor(chainPool.copper);
      chainPool.forage = Math.floor(chainPool.forage);
    }

    const upkeepPerDay = sortedArmies.reduce((sum, id) => {
      const army = this.foodLedger.getArmy?.(id);
      return army ? sum + computeDailyUpkeep(army.roster, this.foodLedger.config) : sum;
    }, 0);
    const daysOfFood = upkeepPerDay > 0 ? round3(chainPool.food / upkeepPerDay) : null;

    const result = {
      ok: true,
      label: label || (sortedArmies.length === 1 ? `军队 ${sortedArmies[0]}` : `集合（${sortedArmies.length} 军 / ${sortedHosts.length} 据点）`),
      armyIds: sortedArmies,
      hostIds: sortedHosts,
      owned,                                  // 实持总量（去重后物理容器总和）
      chainAvailable: chainPool,              // 当前补给链可调用的量
      upkeepPerDay: Math.round(upkeepPerDay * 1000) / 1000,
      daysOfFood,                             // 当前链可支撑天数
      containerCount: containers.length
    };
    this._summaryCache.set(cacheKey, { at: now, value: JSON.parse(JSON.stringify(result)) });
    if (this._summaryCache.size > 128) this._summaryCache.delete(this._summaryCache.keys().next().value);
    return result;
  }
}

export default UnifiedSupplyChain;
