/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { SceneCampLogisticsFlow } from '../SceneCampLogisticsFlow.js';
import { FoodLedgerSystem } from '../../../systems/FoodLedgerSystem.js';
import { evaluateSupplyLane } from '../../../systems/ArmyProject.js';
import { createArmyLogisticsAdapter, createAutoResupplyAdapter, createCityWarAdapters } from '../WarLogisticsAdapters.js';

/**
 * configureWarLogistics - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：战时后勤适配器与粮草账本系统装配（对应原函数顶层语句 S39–S46，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureWarLogistics(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.defaultGetDay = () => Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1;
  ctx.clockNow = () => scene.simulationClock?.now?.() ?? performance.now();
  ctx.warAdapters = createCityWarAdapters({
      readCities: config.cityAdmin?.readCities,
      commitCities: config.cityAdmin?.commitCities,
      readArmy: config.battleSettlement?.readArmy,
      writeArmy: config.battleSettlement?.writeArmy,
      readWarState: config.warState?.read,
      writeWarState: config.warState?.write
    });
  ctx.armyLogisticsAdapter = createArmyLogisticsAdapter({
      listUnits: () => (ctx.armyOrderSystem ? ctx.armyOrderSystem.listUnits() : []),
      getUnit: armyId => ctx.armyOrderSystem?.getUnit?.(armyId) || null,
      writeUnit: (armyId, patch) => {
        const unit = ctx.armyOrderSystem?.getUnit?.(armyId);
        if (unit) Object.assign(unit, patch);
      }
    });
  ctx.assembler._armyLogisticsAdapter = ctx.armyLogisticsAdapter;
  ctx.logisticsConfig = config.logistics || null;
  ctx.foodLedgerSystem = null;
  if (ctx.logisticsConfig) {
      let autoResupply = typeof ctx.logisticsConfig.autoResupply === 'function'
        ? ctx.logisticsConfig.autoResupply
        : null;
      if (!autoResupply && ctx.logisticsConfig.autoResupply !== false) {
        // 宿主可能把 project.logistics 整块包进 config 传入（SanguoGameLoaderCoordinator），
        // 因此开关类字段做顶层 + config 双读，避免只在 config 里时被当成缺省。
        const aiEfficiency = ctx.logisticsConfig.aiSupplyEfficiency ?? ctx.logisticsConfig.config?.aiSupplyEfficiency;
        const autoResupplyFromCamp = (ctx.logisticsConfig.autoResupplyFromCamp
          ?? ctx.logisticsConfig.config?.autoResupplyFromCamp) === true;
        autoResupply = createAutoResupplyAdapter({
          resolveArmy: armyId => ctx.foodLedgerSystem?.getArmy?.(armyId) || null,
          isAiArmy: ctx.logisticsConfig.isAiArmy,
          aiSupplyEfficiency: aiEfficiency,
          // 粮道三态系数（粮道二期 A）：数据不足（无路由层/军团未注册）时 evaluateSupplyLane
          // 返回 null → 不乘系数，行为与旧版一致；释放后 scene.worldRouteLayer 为 null 同样降级。
          resolveLane: armyId => {
            const unit = ctx.armyOrderSystem?.getUnit?.(armyId);
            if (!unit) return null;
            return evaluateSupplyLane({
              position: unit.position,
              factionId: unit.factionId,
              routeLayer: scene.worldRouteLayer || null,
              armyStates: ctx.armyOrderSystem?.listUnits?.() || []
            })?.status ?? null;
          },
          // 军营划扣（可选开关 autoResupplyFromCamp）：军营 → 随身粮；
          // 无名下军营返回 null → 适配器回退旧行为，防 AI 军团集体饿死。
          // 补给扣缴顺序（2026-12-10）：据点纯划扣（credit:false，日结统一入账一次）后的
          // 缺口，仅玩家军团继续按 运输车货舱 → 玩家背包 缴入（scene.supplyFromConvoyAndPack）。
          supplyFromCamp: autoResupplyFromCamp
            ? (armyId, want) => {
                const wantAmount = Math.max(0, Math.floor(Number(want) || 0));
                if (wantAmount <= 0) return 0;
                const result = ctx.foodLedgerSystem?.deliverFromCamp?.({ armyId, amount: wantAmount, credit: false });
                const fromCamp = result?.ok === true && result.noCamp !== true
                  ? Math.max(0, Math.floor(Number(result.delivered) || 0))
                  : null;
                const shortfall = fromCamp == null ? wantAmount : wantAmount - fromCamp;
                const fromScene = shortfall > 0 && typeof scene.supplyFromConvoyAndPack === 'function'
                  ? scene.supplyFromConvoyAndPack(armyId, shortfall)
                  : null;
                if (fromCamp == null) {
                  return fromScene == null ? null : Math.max(0, Math.floor(Number(fromScene) || 0));
                }
                return fromCamp + (fromScene == null ? 0 : Math.max(0, Math.floor(Number(fromScene) || 0)));
              }
            : null
        });
      }
      ctx.foodLedgerSystem = new FoodLedgerSystem({
        config: ctx.logisticsConfig.config || ctx.logisticsConfig,
        armies: ctx.armyLogisticsAdapter.listArmies(),
        now: ctx.logisticsConfig.now || ctx.clockNow,
        getDay: ctx.logisticsConfig.getDay || ctx.defaultGetDay,
        rng: ctx.logisticsConfig.rng,
        autoResupply,
        // 粮田归属实时判定（粮道二期 A3）：routeLayer.getOwner 对 field 节点走定义归属兜底；
        // 未接线或节点缺失时 settleFields 回退粮田定义值。
        getPrisonerFood: ({ armyId }) => {
          const prisoners = scene.prisonerSystem;
          if (!prisoners) return 0;
          // 普通士兵近战日耗 0.8，俘虏按 50% = 0.4/人/日；兵种差异不乘到俘虏。
          return prisoners.getDailyFoodConsumption(armyId, 0.4);
        },
        resolveFieldOwner: fieldId => scene.worldRouteLayer?.getOwner?.(String(fieldId)) ?? null,
        onEvent: ctx.logisticsConfig.onEvent
      });
      // 结算/存取后把 supply/morale/manpower 回写到行军单位（单一事实源仍是账本）。
      scene.syncFoodLedgerArmies = () => {
        for (const army of ctx.foodLedgerSystem.armies.values()) {
          ctx.armyLogisticsAdapter.writeArmy(army.id, army);
        }
      };
      // 战斗直接修改 armyStates 后，先把运行时兵力/士气/streak 提交回粮草账，
      // 再执行“账本 → armyStates”的投影，避免旧副本覆盖战斗结果。
      scene.commitArmyStateToFoodLedger = armyId => {
        const unit = armyId ? ctx.armyOrderSystem?.getUnit?.(armyId) : null;
        if (!unit || !ctx.foodLedgerSystem?.armies?.has?.(String(armyId))) return false;
        ctx.foodLedgerSystem.registerArmy({
          ...ctx.foodLedgerSystem.armies.get(String(armyId)),
          manpower: unit.manpower,
          initialManpower: unit.initialManpower,
          morale: unit.morale,
          supply: unit.supply,
          streak: unit.streak,
          fledRecord: unit.fledRecord,
          commanderHeroId: unit.commanderHeroId
        });
        return true;
      };
      // 军营粮草容器：配置声明的军营先入库，再同步进容器注册表（易失，不参与旧档校验）。
      // 军营种子既可写在装配段（logistics.camps），也可写在项目军需配置里（logistics.config.camps）。
      const campSeeds = Array.isArray(ctx.logisticsConfig.camps)
        ? ctx.logisticsConfig.camps
        : (Array.isArray(ctx.logisticsConfig.config?.camps) ? ctx.logisticsConfig.config.camps : []);
      for (const camp of campSeeds) {
        if (camp?.campId != null && !ctx.foodLedgerSystem.camps.has(String(camp.campId))) {
          ctx.foodLedgerSystem.registerCamp(camp);
        }
      }
      // 粮田种子（粮道二期 A3）：产出源非容器；同 camps 双落点（logistics.fields / logistics.config.fields）
      const fieldSeeds = Array.isArray(ctx.logisticsConfig.fields)
        ? ctx.logisticsConfig.fields
        : (Array.isArray(ctx.logisticsConfig.config?.fields) ? ctx.logisticsConfig.config.fields : []);
      for (const field of fieldSeeds) {
        if (field?.fieldId != null && !ctx.foodLedgerSystem.fields.has(String(field.fieldId))) {
          ctx.foodLedgerSystem.registerField(field);
        }
      }
      ctx.assembler._campLogisticsFlow = new SceneCampLogisticsFlow(scene, { foodLedgerSystem: ctx.foodLedgerSystem });
      scene.syncCampContainers = () => ctx.assembler._campLogisticsFlow.syncContainers();
      scene.resolveCampContainer = campId => ctx.assembler._campLogisticsFlow.resolveContainer(campId);
      scene.syncCampContainers();
    }
}
