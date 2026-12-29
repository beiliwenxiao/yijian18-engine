/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { CityAdministrationService } from '../../../systems/CityAdministrationService.js';
import { BattleSettlementService } from '../../../systems/BattleSettlementService.js';
import { ReputationSystem } from '../../../systems/ReputationSystem.js';

/**
 * B1/P30 数据源：城池存粮可支撑天数 = 粮仓 food（斗）÷ 全城人口日耗粮（人口 × dailyFoodPerCapita，默认 0.1 斗/人·日）。
 * 2026-12-30 起与 M4 人口日耗模型同口径（1 粮 = 1 斗 = 10 人日口粮）。无人口/日耗为 0/已毁城返回 null（不乘紧缺系数）。
 */
function resolveCityFoodDays(ctx, scene, cityId) {
  const key = String(cityId || '');
  if (!key) return null;
  const cityAdmin = ctx.cityAdministrationService;
  let raw = cityAdmin?.getCity?.(key) || null;
  if (!raw) {
    const list = scene.gameLoader?.blackboard?.get?.('locationStates');
    raw = Array.isArray(list) ? list.find(entry => entry && String(entry.id) === key) : null;
  }
  if (!raw || raw.destroyed === true) return null;
  const pop = typeof raw.population === 'number' ? raw.population : Number(raw.population?.total);
  if (!Number.isFinite(pop) || pop <= 0) return null;
  const perCapita = Number(cityAdmin?.config?.population?.dailyFoodPerCapita) || 0.1;
  const dailyUpkeep = Math.ceil(pop * perCapita);
  if (dailyUpkeep <= 0) return null;
  const food = Math.max(0, Number(raw.resources?.food) || 0);
  return food / dailyUpkeep;
}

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
      // 城池归属初始表（variables.locationStates 不带 factionId，需从 worldLocations 补齐；已存 factionId 不覆盖）
      const initialFactionById = { ...(ctx.cityAdminConfig.initialFactionById || cityOptions.initialFactionById || {}) };
      const worldLocations = scene.gameLoader?.project?.worldLocations || [];
      for (const loc of worldLocations) {
        if (!loc || (loc.kind !== 'city' && !String(loc.id || '').startsWith('city.'))) continue;
        const faction = loc.factionId || loc.ownerFactionId || null;
        if (!faction) continue;
        if (loc.id != null && initialFactionById[String(loc.id)] == null) initialFactionById[String(loc.id)] = String(faction);
        if (loc.ref?.id != null && initialFactionById[String(loc.ref.id)] == null) initialFactionById[String(loc.ref.id)] = String(faction);
      }
      ctx.cityAdministrationService = new CityAdministrationService({
        config: cityOptions,
        cities: typeof cityOptions.readCities === 'function' ? cityOptions.readCities() : ctx.warAdapters.readCities(),
        constructionDefinitions: cityOptions.constructionDefinitions || ctx.constructionConfig.definitions || [],
        camps: cityOptions.camps || [],
        playerResources: cityOptions.playerResources || null,
        now: ctx.cityAdminConfig.now || ctx.clockNow,
        getDay: ctx.cityAdminConfig.getDay || ctx.defaultGetDay,
        hinterlandSites: cityOptions.hinterlandSites || ctx.cityAdminConfig.hinterlandSites || [],
        commitCities: ctx.cityAdminConfig.commitCities || cityOptions.commitCities || (cities => ctx.warAdapters.commitCities(cities)),
        readResourceSiteStates: ctx.cityAdminConfig.readResourceSiteStates || cityOptions.readResourceSiteStates || null,
        commitResourceSiteStates: ctx.cityAdminConfig.commitResourceSiteStates || cityOptions.commitResourceSiteStates || null,
        initialFactionById,
        // 全局产出比（通缩阀门②）：与军团粮同源——logistics 块 supplyYieldScale
        supplyYieldScale: ctx.logisticsConfig?.supplyYieldScale ?? ctx.logisticsConfig?.config?.supplyYieldScale ?? 1,
        onEvent: (event, data) => {
          // 城池粮食产出计入世界净粮流 produced（20 文档 §3.5）；懒读粮账与装配先后无关
          if (event === 'city.productionSettled' && Number(data?.production?.food) > 0) {
            (scene.foodLedgerSystem || ctx.foodLedgerSystem)?.recordProduction?.(data.production.food, data.day);
          }
          ctx.cityAdminConfig.onEvent?.(event, data);
        }
      });
      // 场景装配/读档对账：先应用一次剧情损毁联动（如 S05 矿坑塌方，一次性 tag 幂等不覆盖玩家已抢修状态）
      ctx.cityAdministrationService.applyStoryDamageLinks?.(scene.gameLoader?.blackboard?.get?.('storyState') || {});
    }
  ctx.reputationConfig = config.reputation || null;
  ctx.reputationSystem = ctx.reputationConfig
      ? new ReputationSystem({
        config: ctx.reputationConfig.config || ctx.reputationConfig,
        onEvent: ctx.reputationConfig.onEvent,
        state: ctx.reputationConfig.state || null,
        // B1/P30 紧缺城粮食价格系数数据源（懒读 cityAdmin/locationStates 与装配先后无关）
        resolveFoodSupplyDays: ({ cityId } = {}) => resolveCityFoodDays(ctx, scene, cityId)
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
