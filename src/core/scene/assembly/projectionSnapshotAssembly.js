/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { createProductionSnapshotProvider } from './productionSnapshotProvider.js';

/**
 * buildAssemblyResult - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：装配结果投影与快照提供者注册及返回对象构造（对应原函数顶层语句 S102–S110，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function buildAssemblyResult(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.fields = {
      classes: 'classSystem', proficiency: 'proficiencySystem', construction: 'constructionSystem',
      production: 'productionSystem',
      supply: 'supplySystem', convoy: 'convoySystem', companionSquad: 'companionSquadSystem',
      armyOrder: 'armyOrderSystem',
      downedDrop: 'downedDropService', lootPickup: 'lootPickupBehavior',
      logistics: 'foodLedgerSystem', militaryMerit: 'militaryMeritSystem', cityAdmin: 'cityAdministrationService',
      battleSettlement: 'battleSettlementService', reputation: 'reputationSystem',
      battleEntry: 'battleEntryService',
      vehicle: 'vehicleSystem', vehicleLogistics: 'vehicleLogisticsSystem',
      mannedStructure: 'mannedStructureAdapter'
    };
  ctx.projections = [];
  for (const [contextKey, sceneKey] of Object.entries(ctx.fields)) {
      const instance = scene[sceneKey];
      if (!instance) continue;
      ctx.projections.push({ target: scene.context?.systems, key: contextKey, instance });
      ctx.projections.push({ target: scene, key: sceneKey, instance });
    }
  ctx.projections.push(...(ctx.abilityPlan?.projections || []));
  ctx.projections.push({ target: scene.context?.services, key: 'sharedGameplay', instance: ctx.facade });
  if (ctx.armyOrderSystem && typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      scene.sceneRuntime.registerSnapshotProvider('gameplay.armyStrategic', {
        required: false,
        snapshot: () => ({
          schemaVersion: 1,
          armyStates: ctx.armyOrderSystem.serialize(),
          banditLairs: ctx.banditLairSystem?.serialize?.() || null
        }),
        validate: data => (data === undefined || data === null || typeof data === 'object'
          ? { ok: true }
          : { ok: false, code: 'invalidArmyStrategic' }),
        restore: data => {
          const board = scene.gameLoader?.blackboard;
          let armyResult = { ok: true, skipped: true };
          if (!board?.get?.('armyStates')) {
            const snapshot = data?.armyStates;
            if (snapshot) armyResult = ctx.armyOrderSystem.restore(snapshot);
          }
          if (data?.banditLairs && ctx.banditLairSystem?.restore) {
            const banditResult = ctx.banditLairSystem.restore(data.banditLairs);
            const settled = ctx.banditLairSystem.settleDay({ day: ctx.banditLairSystem.getDay() });
            for (const rebuilt of settled.rebuilt || []) {
              ctx.armyOrderSystem.disbandUnit?.(rebuilt.lairId);
            }
            ctx.assembler._banditLairFlow.spawnGarrisons(ctx.banditLairSystem, ctx.armyOrderSystem, scene.worldRouteLayer);
            ctx.assembler._banditLairFlow.markDay(ctx.banditLairSystem.getDay());
            scene.worldRouteLayer?.invalidate?.('banditLairRestored');
            if (banditResult?.ok === false) return banditResult;
          }
          return armyResult;
        }
      });
    }
  if (scene.battleReportSystem && typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      scene.sceneRuntime.registerSnapshotProvider('gameplay.battleReports', {
        required: false,
        snapshot: () => ({
          schemaVersion: 1,
          refs: scene.battleReportSystem.getReportRefs()
        }),
        validate: data => (data === undefined || data === null || typeof data === 'object'
          ? { ok: true }
          : { ok: false, code: 'invalidBattleReports' }),
        restore: data => {
          scene.battleReportSystem.restoreReportRefs(Array.isArray(data?.refs) ? data.refs : []);
          return { ok: true };
        }
      });
    }
  if (typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      const productionProvider = createProductionSnapshotProvider(ctx.productionSystem, {
        resolveInventory: id => ctx.assembler._resolveInventory(id)
      });
      if (productionProvider) {
        scene.sceneRuntime.registerSnapshotProvider('gameplay.production', productionProvider);
      }
    }
  return Object.freeze({
      id: 'gameplay-shared',
      systems: ctx.sharedSystems,
      registrations: Object.freeze(ctx.registrations),
      projections: Object.freeze(ctx.projections.filter(item => item.target)),
      disposers: Object.freeze([{
        label: 'injected-links',
        dispose: () => {
          if (scene.movementSystem?.moveIntentRouter === ctx.moveIntentRouter) {
            scene.movementSystem.setMoveIntentRouter(null);
          }
          scene.gatheringSystem?.setEffectResolver?.(null);
          scene.gatheringSystem?.setSettlementPolicy?.(null);
          scene.inventoryTransactions?.configureEffects?.({ effectResolver: null, getEntityId: null });
        }
      }])
    });
}
