/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { CityAdministrationService } from '../../../systems/CityAdministrationService.js';
import { BattleSettlementService } from '../../../systems/BattleSettlementService.js';
import { ReputationSystem } from '../../../systems/ReputationSystem.js';

/**
 * configureCityAndSettlement - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：城池治理/声望/战后结算服务装配（对应原函数顶层语句 S47–S54，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureCityAndSettlement(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.cityAdminConfig = config.cityAdmin || null;
  ctx.cityAdministrationService = null;
  if (ctx.cityAdminConfig) {
      const cityOptions = ctx.cityAdminConfig.config || ctx.cityAdminConfig;
      ctx.cityAdministrationService = new CityAdministrationService({
        config: cityOptions,
        cities: typeof cityOptions.readCities === 'function' ? cityOptions.readCities() : ctx.warAdapters.readCities(),
        constructionDefinitions: cityOptions.constructionDefinitions || ctx.constructionConfig.definitions || [],
        camps: cityOptions.camps || [],
        playerResources: cityOptions.playerResources || null,
        now: ctx.cityAdminConfig.now || ctx.clockNow,
        getDay: ctx.cityAdminConfig.getDay || ctx.defaultGetDay,
        // 全局产出比（通缩阀门②）：与军团粮同源——logistics 块 supplyYieldScale
        supplyYieldScale: ctx.logisticsConfig?.supplyYieldScale ?? ctx.logisticsConfig?.config?.supplyYieldScale ?? 1,
        onEvent: ctx.cityAdminConfig.onEvent
      });
    }
  ctx.reputationConfig = config.reputation || null;
  ctx.reputationSystem = ctx.reputationConfig
      ? new ReputationSystem({
        config: ctx.reputationConfig.config || ctx.reputationConfig,
        onEvent: ctx.reputationConfig.onEvent,
        state: ctx.reputationConfig.state || null
      })
      : null;
  ctx.battleSettlementConfig = config.battleSettlement || null;
  ctx.battleSettlementService = null;
  if (ctx.battleSettlementConfig) {
      ctx.battleSettlementService = new BattleSettlementService({
        config: ctx.battleSettlementConfig.config || ctx.battleSettlementConfig,
        now: ctx.battleSettlementConfig.now || ctx.clockNow,
        getDay: ctx.battleSettlementConfig.getDay || ctx.defaultGetDay,
        rng: ctx.battleSettlementConfig.rng,
        readArmy: ctx.battleSettlementConfig.readArmy
          || (armyId => ctx.foodLedgerSystem?.getArmy?.(armyId) || ctx.armyLogisticsAdapter.readArmy(armyId)),
        writeArmy: ctx.battleSettlementConfig.writeArmy || ((armyId, army) => {
          if (ctx.foodLedgerSystem) ctx.foodLedgerSystem.registerArmy(army);
          return ctx.armyLogisticsAdapter.writeArmy(armyId, army);
        }),
        readLedger: ctx.battleSettlementConfig.readLedger || ctx.warAdapters.readLedger,
        writeLedger: ctx.battleSettlementConfig.writeLedger || ctx.warAdapters.writeLedger,
        addScattered: ctx.battleSettlementConfig.addScattered || (entry => {
          if (!ctx.foodLedgerSystem) return false;
          const day = Number(entry?.day) || ctx.defaultGetDay();
          ctx.foodLedgerSystem.scatteredPool.push({
            armyId: String(entry?.armyId || ''),
            count: Math.max(0, Math.floor(Number(entry?.count) || 0)),
            day,
            expiresDay: day + Math.max(1, Number(ctx.foodLedgerSystem.config.regroupWindowDays) || 30)
          });
          return true;
        }),
        addSupplyCache: ctx.battleSettlementConfig.addSupplyCache || null,
        adjustReputation: ctx.battleSettlementConfig.adjustReputation
          || (payload => ctx.reputationSystem?.adjust?.(payload) || null),
        onEvent: ctx.battleSettlementConfig.onEvent
      });
    }
}
