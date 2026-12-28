/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

export function createProductionSnapshotProvider(productionSystem, { resolveInventory = null } = {}) {
  if (!productionSystem?.serialize || !productionSystem?.deserialize) return null;
  return {
    required: false,
    snapshot: () => productionSystem.serialize(),
    validate: data => {
      if (data == null || typeof data !== 'object') return { ok: true };
      const check = productionSystem.validateSerialized(data, { resolveInventory });
      // 段不可用按「降级跳过」处理：宁可丢掉一条工单，也不让整档读不进来。
      return check?.ok === true ? check : { ok: true, degraded: true };
    },
    restore: data => {
      if (data == null) return { ok: true, skipped: true };
      const result = productionSystem.deserialize(data, { resolveInventory });
      if (result?.ok === true) return result;
      console.warn('[SceneGameplaySystemAssembler] 生产快照恢复失败，已跳过该段', result?.errors);
      return { ok: true, skipped: true, errors: result?.errors || [] };
    }
  };
}
