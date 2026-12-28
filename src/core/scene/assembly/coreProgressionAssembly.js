/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { ClassSystem } from '../../../systems/ClassSystem.js';
import { ConstructionSystem } from '../../../systems/ConstructionSystem.js';
import { ProductionSystem } from '../../../systems/ProductionSystem.js';
import { ProficiencySystem } from '../../../systems/progression/ProficiencySystem.js';

/**
 * configureCoreProgression - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：核心熟练度/职业/建造/生产系统装配（对应原函数顶层语句 S3–S17，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureCoreProgression(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.proficiencyConfig = config.proficiency || {};
  ctx.proficiencySystem = new ProficiencySystem({
      ...(ctx.proficiencyConfig.config || {}),
      onEvent: ctx.proficiencyConfig.onEvent
    });
  ctx.classSystem = new ClassSystem({ effectResolver });
  scene.gatheringSystem?.setEffectResolver?.(effectResolver);
  scene.gatheringSystem?.setSettlementPolicy?.(config.gathering?.settlementPolicy || null);
  scene.inventoryTransactions?.configureEffects?.({
      effectResolver,
      getEntityId: config.inventoryEffects?.getEntityId,
      baseResourceCapacity: config.inventoryEffects?.baseResourceCapacity
    });
  if (scene.itemLifecycleService) scene.itemLifecycleService.effectResolver = effectResolver;
  ctx.constructionConfig = config.construction || {};
  ctx.constructionSystem = new ConstructionSystem({
      inventoryTransactions: scene.inventoryTransactions,
      proficiencySystem: ctx.proficiencySystem,
      maxOperations: ctx.constructionConfig.maxOperations,
      itemResolver: ctx.constructionConfig.itemResolver,
      createCheckpoint: ctx.constructionConfig.createCheckpoint,
      createEventId: ctx.constructionConfig.createEventId,
      validateSite: ctx.constructionConfig.validateSite,
      onEvent: ctx.constructionConfig.onEvent
    });
  ctx.registered = ctx.constructionSystem.registerDefinitions(ctx.constructionConfig.definitions || []);
  ctx.requiredProficiency = ctx.constructionConfig.requiredProficiencyType || null;
  if (!ctx.registered.ok || (ctx.requiredProficiency && !ctx.proficiencySystem.getDefinition?.(ctx.requiredProficiency))) {
      throw new Error(`Shared gameplay construction config invalid: ${ctx.registered.code || `missingProficiency:${ctx.requiredProficiency}`}`);
    }
  ctx.productionConfig = config.production || {};
  ctx.productionSystem = new ProductionSystem({
      inventoryTransactions: scene.inventoryTransactions,
      proficiencySystem: ctx.proficiencySystem,
      itemResolver: ctx.productionConfig.itemResolver,
      resolveStation: typeof ctx.productionConfig.resolveStation === 'function'
        ? ctx.productionConfig.resolveStation
        : stationId => ctx.assembler._resolveConstructionStation(ctx.constructionSystem, stationId),
      createCheckpoint: ctx.productionConfig.createCheckpoint,
      createEventId: ctx.productionConfig.createEventId,
      onEvent: ctx.productionConfig.onEvent,
      rng: ctx.productionConfig.rng,
      maxOperations: ctx.productionConfig.maxOperations
    });
  if (Array.isArray(ctx.productionConfig.recipes) && ctx.productionConfig.recipes.length > 0) {
      const recipesRegistered = ctx.productionSystem.registerRecipes(ctx.productionConfig.recipes);
      if (!recipesRegistered.ok) {
        throw new Error(`Shared gameplay production config invalid: ${recipesRegistered.code}`);
      }
    }
}
