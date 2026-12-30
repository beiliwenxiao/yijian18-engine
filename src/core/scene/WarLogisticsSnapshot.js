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
 * WarLogisticsSnapshot - 军需体系存档落点（checkpoint.warState.logistics）。
 *
 * 设计依据：.trae/documents/军需接线与UI批次-实施计划.md 批次 2 与 D3。
 * 存档位置：黑板 `warState.logistics`，随 `checkpoint.warState` 一起落盘；
 * 不改 `CHECKPOINT_SCHEMA`（`warState` 仍是 OBJECT），旧档缺该子键按空态恢复。
 */

export const WAR_LOGISTICS_SCHEMA_VERSION = 1;

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** 采集四本账的当前状态；任一服务缺失记 null。 */
export function createWarLogisticsSnapshot({
  foodLedger = null,
  militaryMerit = null,
  cityAdmin = null,
  battleSettlement = null,
  reputation = null,
  prisoners = null
} = {}) {
  return {
    schemaVersion: WAR_LOGISTICS_SCHEMA_VERSION,
    foodLedger: foodLedger?.serialize?.() ?? null,
    militaryMerit: militaryMerit?.serialize?.() ?? null,
    cityAdmin: cityAdmin?.serialize?.() ?? null,
    battleSettlement: battleSettlement?.serialize?.() ?? null,
    reputation: reputation?.serialize?.() ?? null,
    prisoners: prisoners?.serialize?.() ?? null
  };
}

/**
 * 回灌四本账。缺段/脏段一律跳过，绝不抛错（旧档兼容优先）。
 * @returns {{ok:boolean, applied:string[], skipped:string[]}}
 */
export function applyWarLogisticsSnapshot(snapshot, services = {}) {
  const data = snapshot && typeof snapshot === 'object' ? snapshot : null;
  if (!data) return { ok: true, applied: [], skipped: ['all'], skippedAll: true };
  const pairs = [
    ['foodLedger', services.foodLedger],
    ['cityAdmin', services.cityAdmin],
    ['battleSettlement', services.battleSettlement],
    ['reputation', services.reputation],
    ['prisoners', services.prisoners]
  ];
  // 模块 18：军功为可选账本段（旧档缺段/未装配服务时不改变既有跳过清单口径）
  if (services.militaryMerit || data.militaryMerit != null) {
    pairs.push(['militaryMerit', services.militaryMerit]);
  }
  const applied = [];
  const skipped = [];
  for (const [key, service] of pairs) {
    const segment = data[key];
    if (segment == null || typeof service?.restore !== 'function') {
      skipped.push(key);
      continue;
    }
    try {
      const result = service.restore(clone(segment));
      if (result?.ok === false) skipped.push(key);
      else applied.push(key);
    } catch (_error) {
      skipped.push(key);
    }
  }
  // 模块 21：foodLedger 先于 cityAdmin 恢复时，后者的 resources.food 可能仍是旧快照值；
  // 对已有粮仓的宿主统一以恢复后的粮仓数值重刷只读镜像（无粮仓的裸测试服务不动）。
  if (services.foodLedger && typeof services.foodLedger.getHostGranaryStats === 'function') {
    const admin = services.cityAdmin;
    if (admin && typeof admin.listCities === 'function' && typeof admin.setCityFoodMirror === 'function') {
      for (const city of admin.listCities()) {
        if (!city?.id) continue;
        const hasGranary = (services.foodLedger.listGranaries?.({ hostId: String(city.id) }) || []).length > 0;
        if (hasGranary) admin.setCityFoodMirror(String(city.id), services.foodLedger.getHostGranaryStats(String(city.id)).food);
      }
    }
    for (const camp of services.foodLedger.listCamps?.() || []) {
      if (!camp?.campId) continue;
      const hasGranary = (services.foodLedger.listGranaries?.({ hostId: String(camp.campId) }) || []).length > 0;
      if (hasGranary && services.foodLedger.camps?.get) {
        const c = services.foodLedger.camps.get(String(camp.campId));
        if (c) services.foodLedger._syncHostFoodMirror?.(String(camp.campId));
      }
    }
  }
  return { ok: true, applied, skipped };
}

/** 从黑板读 `warState.logistics`（缺省 null）。 */
export function readWarLogistics(blackboard) {
  const warState = blackboard?.get?.('warState') || null;
  return clone(warState?.logistics) || null;
}

/** 把快照写入黑板 `warState.logistics`，保留 battles/casualties 等既有键。 */
export function writeWarLogistics(blackboard, snapshot) {
  if (!blackboard?.get || typeof blackboard.set !== 'function') return false;
  if (snapshot == null) return false;
  const warState = blackboard.get('warState') || {};
  blackboard.set('warState', { ...warState, logistics: clone(snapshot) });
  return true;
}
