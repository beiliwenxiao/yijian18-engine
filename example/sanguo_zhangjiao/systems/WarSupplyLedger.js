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

/**
 * B4 战争物资账：S12 救援 / S13 物资换战果的投入统一走 FoodLedgerSystem。
 *
 * 单一事实源：营地仓 camp.stock + 军团随身粮 army.supply.food。
 * 不再从玩家背包直接扣战争投入，也不写 battle resources / 城池字段。
 */

export const PLAYER_CAMP_IDS = Object.freeze(['camp.s02.field', 'camp.s10.creek']);
/** 一张名册前的玩家军旧键（仅老存档回退识别；现行键 = 军团 id companionRule.armyId）。 */
export const LEGACY_PLAYER_ARMY_ID = 'army.player.escort';

/**
 * 解析玩家军团在粮草账本里的键：现行 = 军团 id（S02ArmyRescueFlow._ensurePlayerArmy 以
 * control='player' 注册）；旧存档迁移后旧条目编制清零，故优先取有兵的受控军团，再退旧键。
 */
export function resolvePlayerArmyId(ledger = null) {
  const armies = ledger?.armies instanceof Map ? [...ledger.armies.values()] : [];
  const controlled = armies.filter(army => army?.control === 'player' && army?.id != null);
  const staffed = controlled.filter(army => Number(army.manpower) > 0);
  const picked = (staffed.length > 0 ? staffed[staffed.length - 1] : null)
    || controlled.find(army => String(army.id) !== LEGACY_PLAYER_ARMY_ID)
    || null;
  if (picked) return String(picked.id);
  return ledger?.getArmy?.(LEGACY_PLAYER_ARMY_ID) ? LEGACY_PLAYER_ARMY_ID : null;
}

/** 解析当前可用的玩家粮账来源：营地仓优先，军团粮兜底（只对 food 生效）。 */
export function resolvePlayerWarSupply(ledger = null) {
  const campId = PLAYER_CAMP_IDS.find(campId => Boolean(ledger?.getCamp?.(campId))) || null;
  const armyId = resolvePlayerArmyId(ledger);
  return { campId, armyId };
}

/** 预演投入（不写状态）。costs 支持 `resource.food` 或 `food` 两种键。 */
export function previewWarMaterials(ledger = null, costs = {}) {
  if (!ledger?.previewConsume) return { ok: false, code: 'ledgerUnavailable' };
  const { campId, armyId } = resolvePlayerWarSupply(ledger);
  if (!campId && !armyId) return { ok: false, code: 'noPlayerSupply' };
  return ledger.previewConsume({ campId, armyId, entries: costs });
}

/** 核销投入（幂等 operationId）。失败时返回 insufficientWarMaterials + missing 明细。 */
export function spendWarMaterials(ledger = null, { costs = {}, operationId = null } = {}) {
  if (!ledger?.consume) return { ok: false, code: 'ledgerUnavailable' };
  const { campId, armyId } = resolvePlayerWarSupply(ledger);
  if (!campId && !armyId) return { ok: false, code: 'noPlayerSupply' };
  const result = ledger.consume({ campId, armyId, entries: costs, operationId });
  return result.ok ? result : { ...result, code: 'insufficientWarMaterials' };
}

/** 账本快照 / 回滚（S12/S13 事务失败时恢复）。 */
export function snapshotWarLedger(ledger = null) {
  if (!ledger?.serialize) return null;
  try {
    return ledger.serialize();
  } catch (error) {
    return null;
  }
}

export function restoreWarLedger(ledger = null, snapshot = null) {
  if (!snapshot || !ledger?.restore) return false;
  try {
    ledger.restore(snapshot);
    return true;
  } catch (error) {
    return false;
  }
}
