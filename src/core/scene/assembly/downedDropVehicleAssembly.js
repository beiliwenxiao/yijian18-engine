/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { DownedDropService } from '../../../systems/DownedDropService.js';
import { LootPickupBehavior } from '../../../systems/ai/LootPickupBehavior.js';
import { isHostileTarget } from '../../FactionRules.js';
import { VehicleSystem } from '../../../systems/VehicleSystem.js';
import { VehicleLogisticsSystem } from '../../../systems/VehicleLogisticsSystem.js';
import { MannedStructureAdapter } from '../../../systems/MannedStructureAdapter.js';

/**
 * configureDownedDropAndVehicles - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：倒地掉落/载具系统装配与场景系统字段投影（对应原函数顶层语句 S73–S93，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureDownedDropAndVehicles(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.downedDropConfig = config.downedDrop || null;
  ctx.downedDropService = null;
  ctx.lootPickupBehavior = null;
  if (ctx.downedDropConfig) {
      const pickupConfig = ctx.downedDropConfig.config || ctx.downedDropConfig;
      ctx.downedDropService = new DownedDropService({
        config: pickupConfig,
        rng: ctx.downedDropConfig.rng,
        getDay: ctx.downedDropConfig.getDay || (() => Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1),
        resolveItem: ctx.downedDropConfig.itemResolver || ctx.downedDropConfig.resolveItem,
        createGroundDrop: request => ctx.assembler._createDownedGroundDrop(request),
        removeGroundDrop: entity => scene.entityStore?.remove?.(entity),
        publishEvent: (event, payload, options) => scene.publishApplicationEvent?.(event, payload, options)
      });
      ctx.lootPickupBehavior = new LootPickupBehavior({
        radius: Number(pickupConfig.npcPickupRadius) || undefined,
        maxCarried: Number(pickupConfig.npcMaxCarried) || undefined,
        isHostile: npc => isHostileTarget(scene.playerEntity, npc),
        publishEvent: (event, payload, operationId) => scene.publishApplicationEvent?.(event, payload, operationId ? { operationId } : undefined)
      });
      scene.downedDropService = ctx.downedDropService;
      scene.lootPickupBehavior = ctx.lootPickupBehavior;
      ctx.assembler._downedDropService = ctx.downedDropService;
      ctx.assembler._lootPickupBehavior = ctx.lootPickupBehavior;
      scene.combatSystem.setDownedDropCallback(({ player, deathEvent }) => {
        const cause = player?.plotCause === 'story'
          || deathEvent?.cause === 'story'
          || scene.isPlayerDowned?.() === true
          ? 'story'
          : 'combat';
        return ctx.downedDropService.dropAll({ player, cause });
      });
      ctx.assembler._registerDownedDropCommands(ctx.downedDropService);
    }
  ctx.vehicleConfig = config.vehicles || {};
  ctx.vehicleSystem = new VehicleSystem({
      resolveEntity: ctx.vehicleConfig.resolveEntity,
      findSafeDismountPosition: ctx.vehicleConfig.findSafeDismountPosition
        || (request => ctx.assembler._findSafeDismountPosition(request)),
      onEvent: ctx.vehicleConfig.onVehicleEvent
    });
  ctx.moveIntentRouter = (rider, intent) => (
      ctx.vehicleSystem.routeIntent(rider, intent) || { target: 'self', role: null, intent }
    );
  scene.movementSystem?.setMoveIntentRouter?.(ctx.moveIntentRouter);
  ctx.vehicleLogisticsSystem = new VehicleLogisticsSystem({
      inventoryTransactions: scene.inventoryTransactions,
      getInventoryOwnerId: ctx.vehicleConfig.getInventoryOwnerId,
      createCheckpoint: ctx.vehicleConfig.createCheckpoint,
      onEvent: ctx.vehicleConfig.onLogisticsEvent,
      maxOperations: ctx.vehicleConfig.maxOperations
    });
  ctx.mannedStructureAdapter = new MannedStructureAdapter({
      vehicleSystem: ctx.vehicleSystem,
      onEvent: ctx.vehicleConfig.onMannedStructureEvent
    });
  scene.classSystem = ctx.classSystem;
  scene.proficiencySystem = ctx.proficiencySystem;
  scene.constructionSystem = ctx.constructionSystem;
  scene.productionSystem = ctx.productionSystem;
  scene.vehicleSystem = ctx.vehicleSystem;
  scene.vehicleLogisticsSystem = ctx.vehicleLogisticsSystem;
  scene.mannedStructureAdapter = ctx.mannedStructureAdapter;
  if (ctx.supplySystem) scene.supplySystem = ctx.supplySystem;
  if (ctx.convoySystem) scene.convoySystem = ctx.convoySystem;
  if (ctx.companionSystem) scene.companionSquadSystem = ctx.companionSystem;
  if (ctx.armyOrderSystem) scene.armyOrderSystem = ctx.armyOrderSystem;
}
