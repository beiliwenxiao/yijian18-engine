/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-30
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { toLedgerResourceKey } from '../core/blueprint/BuildingBlueprints.js';

/**
 * 多源运输规划与营地运输统一文案常量（勘探与真实资源经济 M4 · D4-A）。
 *
 * 纯函数模块：不读写黑板、不触碰粮账与城库，只按调用方给定的有序源列表做确定性扣减规划。
 * 按钮文字、提示小字与错误文案统一引用本模块常量，保证 CampBuildPanel / LegionPanel /
 * S02ArmyRescueFlow / CampUpgradeTransportFlow 文案与真实行为严格一致。
 */

export const CAMP_TRANSPORT_LABELS = Object.freeze({
  dispatch: '一键调度',
  dispatchHint: '从本方各营地与己方城池按库存调货，需支付运费',
  manual: '单趟',
  autoRoute: '自动运输',
  emergencyFood: '紧急调粮',
  emergencyFoodFull: '紧急调粮（补军队口粮）',
  emergencyFoodTitle: '紧急军粮调拨',
  emergencyFoodHint: '仅在军队断粮或士气低于阈值时可用，直接补入缺粮军团随身口粮',
  purchase: '城池采购',
  purchaseFromCity: '从城池采购',
  viewProspectedSites: '查看已探明矿点'
});

export const RESOURCE_LABELS = Object.freeze({
  food: '粮草',
  wood: '木材',
  iron: '铁料',
  herb: '草药',
  copper: '铜钱',
  coin: '铜钱'
});

/** 账本短键 → 中文资源名（兼容传入 resource.wood 等物品全名）。 */
export function resourceLabel(resourceKey) {
  const key = toLedgerResourceKey(resourceKey);
  return RESOURCE_LABELS[key] || String(key || '');
}

/** 把 { iron: 5, wood: 10 } 格式化为「铁料×5、木材×10」（只列正数量）。 */
export function formatResourceEntries(entries) {
  if (!entries || typeof entries !== 'object') return '';
  const parts = [];
  for (const [key, amount] of Object.entries(entries)) {
    const qty = Math.max(0, Math.floor(Number(amount) || 0));
    if (qty > 0) parts.push(`${resourceLabel(key)}×${qty}`);
  }
  return parts.join('、');
}

/**
 * 多源真库存凑货规划（D4-A §6.2.2 纯函数）。
 *
 * @param {Object} input
 * @param {string|null} [input.targetCampId] - 目标营地 id（营源命中自身时跳过）
 * @param {Object} [input.deficits] - 缺口表 { wood: 300, iron: 150 }（键为账本短键）
 * @param {Array<{sourceKind?:string, sourceId:string, stock?:Object, resources?:Object, status?:string}>} [input.sources]
 *        已按确定性顺序排好的候选源（先本方其他营地，后己方非围城城池）；stock 或 resources 均可承载库存
 * @param {number} [input.capacityRoom] - 目标营仓可容纳新增货物的上限（缺省不限）
 * @returns {{sourcePlan:Array<{sourceKind:string, sourceId:string, entries:Object}>, filledEntries:Object, remainingDeficits:Object, remainingMissingTotal:number, totalMovedQty:number, fullyCovered:boolean}}
 */
export function planMultiSourceTransfer({
  targetCampId = null,
  deficits = {},
  sources = [],
  capacityRoom = Infinity
} = {}) {
  const remaining = {};
  for (const [rawKey, rawNeed] of Object.entries(deficits && typeof deficits === 'object' ? deficits : {})) {
    const key = toLedgerResourceKey(rawKey);
    const need = Math.max(0, Math.floor(Number(rawNeed) || 0));
    if (!key || need <= 0) continue;
    remaining[key] = (remaining[key] || 0) + need;
  }

  let room = Number.isFinite(capacityRoom)
    ? Math.max(0, Math.floor(Number(capacityRoom)))
    : Infinity;
  const targetId = targetCampId != null ? String(targetCampId) : null;
  const sourcePlan = [];

  for (const source of Array.isArray(sources) ? sources : []) {
    if (!source || room <= 0) continue;
    const sourceKind = source.sourceKind === 'city' ? 'city' : 'camp';
    const sourceId = source.sourceId != null
      ? String(source.sourceId)
      : (source.campId != null ? String(source.campId) : (source.cityId != null ? String(source.cityId) : ''));
    if (!sourceId) continue;
    if (sourceKind === 'camp' && targetId != null && sourceId === targetId) continue;
    if (sourceKind === 'city' && (source.status === 'UNDER_SIEGE' || source.sieged === true)) continue;

    const stock = source.stock && typeof source.stock === 'object'
      ? source.stock
      : (source.resources && typeof source.resources === 'object' ? source.resources : {});
    const entries = {};
    for (const key of Object.keys(remaining)) {
      if (room <= 0) break;
      const want = remaining[key];
      if (want <= 0) continue;
      const have = Math.max(0, Math.floor(Number(stock[key]) || 0));
      const take = Math.min(want, have, room);
      if (take <= 0) continue;
      entries[key] = take;
      remaining[key] = want - take;
      room -= take;
    }
    if (Object.keys(entries).length > 0) {
      sourcePlan.push({ sourceKind, sourceId, entries });
    }
  }

  const filledEntries = {};
  let totalMovedQty = 0;
  for (const item of sourcePlan) {
    for (const [key, qty] of Object.entries(item.entries)) {
      filledEntries[key] = (filledEntries[key] || 0) + qty;
      totalMovedQty += qty;
    }
  }
  const remainingDeficits = {};
  let remainingMissingTotal = 0;
  for (const [key, qty] of Object.entries(remaining)) {
    if (qty > 0) {
      remainingDeficits[key] = qty;
      remainingMissingTotal += qty;
    }
  }

  return {
    sourcePlan,
    filledEntries,
    remainingDeficits,
    remainingMissingTotal,
    totalMovedQty,
    fullyCovered: remainingMissingTotal === 0
  };
}
