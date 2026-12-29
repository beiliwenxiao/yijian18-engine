/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 ************************************************************/

/**
 * 运输车货物损失（2026-12-08 比例裁定；2026-12-29 按 20 文档 §3.3 改为整车总量口径）：
 * - 被击毁（耐久打空）：整车损失随机 30%~60%；
 * - 被烧毁（处于燃烧状态时被毁）：整车损失随机 90% 以上（本实现取 90%~100%）；
 * - 按整车总件数算应损总量再按堆占比最大余数法分摊，整车至少保留 1 件（不再逐堆保底，堵死拆堆免烧）。
 *
 * 纯函数：不关心载具实体与随机源，便于单测与联网复现（注入 rng）。
 */

export const CART_CARGO_SLOTS = 20;
export const CART_CARGO_CAPACITY = 5000;
export const CART_FOOD_STACK_LIMIT = 250;
export const CART_FOOD_ITEM_ID = 'resource.food';
export const CART_DESTROY_LOSS_MIN = 0.3;
export const CART_DESTROY_LOSS_MAX = 0.6;
export const CART_BURN_LOSS_MIN = 0.9;
export const CART_BURN_LOSS_MAX = 1.0;

const clamp01 = value => Math.max(0, Math.min(1, Number(value) || 0));

/**
 * @param {Array<{itemId?:string, definitionId?:string, quantity:number}>} entries - 货堆
 * @param {{burned?:boolean, rng?:()=>number, minRatio?:number, maxRatio?:number}} [options]
 * @returns {{entries:Array<{itemId:string, quantity:number, lost:number}>, totalLost:number, totalBefore:number, ratio:number}}
 */
export function resolveConvoyCargoLoss(entries = [], {
  burned = false,
  rng = Math.random,
  minRatio = null,
  maxRatio = null
} = {}) {
  const fallbackMin = burned ? CART_BURN_LOSS_MIN : CART_DESTROY_LOSS_MIN;
  const fallbackMax = burned ? CART_BURN_LOSS_MAX : CART_DESTROY_LOSS_MAX;
  const lo = clamp01(minRatio ?? fallbackMin);
  const hi = clamp01(maxRatio ?? fallbackMax);
  const ratio = Math.min(lo, hi) + (Math.max(lo, hi) - Math.min(lo, hi)) * clamp01(rng());
  const valid = [];
  let totalBefore = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const itemId = String(entry?.itemId || entry?.definitionId || entry?.item?.definitionId || entry?.item?.id || '');
    const quantity = Math.max(0, Math.floor(Number(entry?.quantity) || 0));
    if (!itemId || quantity <= 0) continue;
    valid.push({ itemId, before: quantity });
    totalBefore += quantity;
  }

  if (totalBefore <= 0) {
    return { entries: [], totalLost: 0, totalBefore: 0, ratio };
  }

  // 整车应损总量（整车保底 1 件）→ 按各堆数量占比分配，最大余数法补齐取整差额
  const targetLoss = Math.min(Math.max(0, totalBefore - 1), Math.floor(totalBefore * ratio));
  const shares = valid.map((row, index) => {
    const exact = targetLoss * (row.before / totalBefore);
    const loss = Math.min(row.before, Math.floor(exact));
    return { index, loss, fraction: exact - loss };
  });
  const assigned = shares.reduce((sum, item) => sum + item.loss, 0);
  let remainder = Math.max(0, targetLoss - assigned);
  const order = [...shares].sort((a, b) => (b.fraction - a.fraction) || (a.index - b.index));
  for (const slot of order) {
    if (remainder <= 0) break;
    if (slot.loss >= valid[slot.index].before) continue;
    slot.loss += 1;
    remainder -= 1;
  }

  const losses = new Array(valid.length).fill(0);
  for (const slot of shares) losses[slot.index] = slot.loss;
  const normalized = valid.map((row, index) => {
    const lost = losses[index];
    return { itemId: row.itemId, quantity: row.before - lost, lost };
  });
  const totalLostActual = normalized.reduce((sum, row) => sum + row.lost, 0);
  return {
    entries: normalized,
    totalLost: totalLostActual,
    totalBefore,
    ratio
  };
}

export default resolveConvoyCargoLoss;
