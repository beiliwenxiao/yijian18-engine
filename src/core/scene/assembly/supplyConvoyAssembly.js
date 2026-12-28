/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { FramePhase } from '../GameSceneRuntime.js';
import { SupplySystem } from '../../../systems/SupplySystem.js';
import { ConvoySystem } from '../../../systems/ConvoySystem.js';

/**
 * configureSupplyAndConvoy - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：粮草补给与押运系统装配（对应原函数顶层语句 S18–S23，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureSupplyAndConvoy(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.supplyConfig = config.supply || null;
  ctx.convoyConfig = config.convoy || null;
  ctx.supplySystem = null;
  ctx.convoySystem = null;
  if (ctx.supplyConfig) {
      ctx.supplySystem = new SupplySystem({
        readCities: ctx.supplyConfig.readCities,
        commitCities: ctx.supplyConfig.commitCities,
        inventoryTransactions: scene.inventoryTransactions,
        itemResolver: ctx.supplyConfig.itemResolver,
        getDay: ctx.supplyConfig.getDay,
        config: ctx.supplyConfig.config || {},
        createEventId: ctx.supplyConfig.createEventId,
        onEvent: ctx.supplyConfig.onEvent,
        maxOperations: ctx.supplyConfig.maxOperations,
        maxOrders: ctx.supplyConfig.maxOrders
      });
    }
  if (ctx.convoyConfig) {
      ctx.convoySystem = new ConvoySystem({
        inventoryTransactions: scene.inventoryTransactions,
        itemResolver: ctx.convoyConfig.itemResolver,
        resolveTemplate: ctx.convoyConfig.resolveTemplate,
        resolveOrder: typeof ctx.convoyConfig.resolveOrder === 'function'
          ? ctx.convoyConfig.resolveOrder
          : (orderId => ctx.supplySystem ? ctx.supplySystem.getOrder(orderId) : null),
        notifyOrder: typeof ctx.convoyConfig.notifyOrder === 'function'
          ? ctx.convoyConfig.notifyOrder
          : (ctx.supplySystem
            ? (orderId, status, details) => ctx.supplySystem.transitionOrder(orderId, status, details)
            : null),
        resolveStash: ctx.convoyConfig.resolveStash,
        resolveCargo: typeof ctx.convoyConfig.resolveCargo === 'function'
          ? ctx.convoyConfig.resolveCargo
          : id => ctx.assembler._resolveInventory(id),
        // 载具物理生成薄适配（M3 3A）：落点校验走场景可通行判定，生成走 EntityFactory
        resolveSpawnPosition: typeof ctx.convoyConfig.resolveSpawnPosition === 'function'
          ? ctx.convoyConfig.resolveSpawnPosition
          : (candidate, radius) => ctx.assembler._convoyFlow.resolveVehicleSpawnPosition(candidate, radius),
        spawnVehicleEntity: typeof ctx.convoyConfig.spawnVehicleEntity === 'function'
          ? ctx.convoyConfig.spawnVehicleEntity
          : request => ctx.assembler._convoyFlow.spawnVehicle(request),
        // 押运卸货入军营（粮道二期 A）：foodLedgerSystem 在后方装配段才创建，惰性闭包规避时序；
        // 物品 ID（resource.food 等）→ 资源键的归一在场景侧完成，ConvoySystem 不认识资源键。
        depositCamp: (campId, quantities, operationId) => {
          const ledger = ctx.foodLedgerSystem;
          if (!ledger) return { ok: false, code: 'logisticsUnavailable' };
          const entries = {};
          for (const entry of Array.isArray(quantities) ? quantities : []) {
            const matched = /^resource\.([a-z_]+)$/i.exec(String(entry?.itemId || ''));
            if (!matched) continue;
            const key = matched[1].toLowerCase();
            entries[key] = (entries[key] || 0) + Math.max(0, Math.floor(Number(entry?.quantity) || 0));
          }
          if (Object.keys(entries).length === 0) return { ok: false, code: 'noDepositableResources' };
          return ledger.addCampStock({ campId, entries, operationId });
        },
        onLootDrop: ctx.convoyConfig.onLootDrop,
        onEvent: ctx.convoyConfig.onEvent,
        createEventId: ctx.convoyConfig.createEventId,
        rng: ctx.convoyConfig.rng,
        getDay: ctx.convoyConfig.getDay || ctx.supplyConfig?.getDay,
        ambushConfig: ctx.convoyConfig.ambushConfig || {},
        maxOperations: ctx.convoyConfig.maxOperations,
        maxConvoys: ctx.convoyConfig.maxConvoys
      });
      // 押运到达检测（粮道三期 D）：登记表与逐帧检测由 SceneConvoyFlow 持有
      scene.sceneRuntime?.onFramePhase?.(FramePhase.AFTER_SCENE, deltaTime => ctx.assembler._convoyFlow.updateMarch(deltaTime), 'convoyMarch');
    }
}
