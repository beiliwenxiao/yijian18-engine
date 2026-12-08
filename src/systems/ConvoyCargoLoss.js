/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 ************************************************************/

/**
 * 运输车货物损失（2026-12-08 用户裁定）：
 * - 被击毁（耐久打空）：每个货堆损失随机 30%~60%；
 * - 被烧毁（处于燃烧状态时被毁）：每个货堆损失随机 90% 以上（本实现取 90%~100%）；
 * - 损失量向下取整；每个货堆至少保留 1 个。
 *
 * 纯函数：不关心载具实体与随机源，便于单测与联网复现（注入 rng）。
 */

export const CART_CARGO_SLOTS = 20;
export const CART_DESTROY_LOSS_MIN = 0.3;
export const CART_DESTROY_LOSS_MAX = 0.6;
export const CART_BURN_LOSS_MIN = 0.9;
export const CART_BURN_LOSS_MAX = 1.0;

const clamp01 = value => Math.max(0, Math.min(1, Number(value) || 0));

/**
 * @param {Array<{itemId?:string, definitionId?:string, quantity:number}>} entries - 货堆
 * @param {{burned?:boolean, rng?:()=>number, minRatio?:number, maxRatio?:number}} [options]
 * @returns {{entries:Array<{itemId:string, quantity:number, lost:number}>, totalLost:number, ratio:number}}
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
  const normalized = [];
  let totalBefore = 0;
  let totalLost = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const itemId = String(entry?.itemId || entry?.definitionId || entry?.item?.definitionId || entry?.item?.id || '');
    const quantity = Math.max(0, Math.floor(Number(entry?.quantity) || 0));
    if (!itemId || quantity <= 0) continue;
    // 向下取整，但至少保留 1 个：loss ≤ quantity - 1
    const requestedLoss = Math.floor(quantity * ratio);
    const lost = Math.min(quantity - 1, Math.max(0, requestedLoss));
    const remaining = quantity - lost;
    totalBefore += quantity;
    totalLost += lost;
    normalized.push({ itemId, quantity: remaining, lost });
  }
  return {
    entries: normalized,
    totalLost,
    totalBefore,
    ratio
  };
}

export default resolveConvoyCargoLoss;
