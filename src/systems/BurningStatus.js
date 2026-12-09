/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-10
 *
 * 燃烧 debuff（2026-12-10 用户裁定）：持续掉血的状态，适用于运输车、
 * 箭塔、栅栏等木头制品。点燃方负责筛选可燃物（本模块只管状态与扣血）；
 * 每帧由场景生命周期 tickBurnings 推进：
 * - 有 stats 的实体（运输车等）：直接扣 stats.hp，归零时回调 onEntityDestroyed；
 * - 有 building 的实体（栅栏/箭塔建筑）：走 BuildingComponent.takeDamage，
 *   摧毁语义沿用既有 destroyed 标记，不额外回调。
 ************************************************************/

const clone = value => (value == null ? value : JSON.parse(JSON.stringify(value)));

/** 默认燃烧参数：每秒 6 点、持续 6 秒。 */
export const BURN_DEFAULT_DPS = 6;
export const BURN_DEFAULT_DURATION_MS = 6000;

/** 点燃实体（幂等刷新：已燃烧时取剩余时间与新旧 dps 的较大值）。 */
export function ignite(entity, { durationMs = BURN_DEFAULT_DURATION_MS, dps = BURN_DEFAULT_DPS, source = 'fire' } = {}) {
  if (!entity || entity.isDead === true) return { ok: false, code: 'entityUnavailable' };
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const duration = Math.max(0, Number(durationMs) || 0);
  const rate = Math.max(0, Number(dps) || 0);
  const existing = entity._burning;
  const until = existing ? Math.max(existing.until, now + duration) : now + duration;
  entity._burning = {
    until,
    dps: existing ? Math.max(existing.dps, rate) : rate,
    source: String(source || 'fire'),
    startedAt: existing?.startedAt || now
  };
  return { ok: true, burning: clone(entity._burning) };
}

/** 实体是否处于燃烧状态。 */
export function isBurning(entity) {
  if (!entity?._burning) return false;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return now < entity._burning.until;
}

/** 扑灭（剧情/降雨等显式调用）。 */
export function extinguish(entity) {
  if (!entity?._burning) return { ok: false, code: 'notBurning' };
  delete entity._burning;
  return { ok: true };
}

/**
 * 每帧推进燃烧：按 dt 扣血；到时自然熄灭。
 * @param {Array<Object>} entities - 实体集（entityStore.all）
 * @param {number} deltaTime - 秒
 * @param {{onEntityDestroyed?:Function}} [options] - 实体因燃烧归零时回调
 *   （stats 路径：调用方负责后续死亡/货损结算；building 路径不回调，
 *   BuildingComponent.destroyed 标记后由既有系统接管）。
 */
export function tickBurnings(entities, deltaTime, { onEntityDestroyed = null } = {}) {
  const dt = Math.min(0.5, Math.max(0, Number(deltaTime) || 0));
  if (dt <= 0) return { ticked: 0 };
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let ticked = 0;
  for (const entity of Array.isArray(entities) ? entities : []) {
    const burning = entity?._burning;
    if (!burning) continue;
    if (entity.isDead === true) { delete entity._burning; continue; }
    if (now >= burning.until) { delete entity._burning; continue; }
    const damage = Math.max(0, burning.dps) * dt;
    if (damage <= 0) continue;
    ticked += 1;
    const building = entity.getComponent?.('building');
    if (building && !entity.getComponent?.('stats')) {
      if (building.destroyed !== true) building.takeDamage?.(damage);
      continue;
    }
    const stats = entity.getComponent?.('stats');
    if (!stats) continue;
    stats.hp = Math.max(0, Number(stats.hp) - damage);
    if (stats.hp <= 0 && typeof onEntityDestroyed === 'function') {
      try { onEntityDestroyed(entity); }
      catch (error) { console.warn('[BurningStatus] onEntityDestroyed failed', error?.message || error); }
    }
  }
  return { ticked };
}

export default { ignite, isBurning, extinguish, tickBurnings };
