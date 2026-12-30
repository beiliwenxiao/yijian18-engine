/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { SceneCampLogisticsFlow } from '../SceneCampLogisticsFlow.js';
import { FoodLedgerSystem } from '../../../systems/FoodLedgerSystem.js';
import { evaluateSupplyLane } from '../../../systems/ArmyProject.js';
import { createArmyLogisticsAdapter, createAutoResupplyAdapter, createCityWarAdapters, createForageSourceAdapter } from '../WarLogisticsAdapters.js';

/** 城市服务清单单次提交（commitCities → 黑板 locationStates）；无 commitCities 的最小宿主回退直写 locationStates。 */
function commitCityList(ctx, fallbackEntries = null) {
  const { config, scene } = ctx;
  const cityAdmin = ctx.cityAdministrationService;
  if (cityAdmin && typeof config?.cityAdmin?.commitCities === 'function') {
    return config.cityAdmin.commitCities(cityAdmin.listCities());
  }
  if (Array.isArray(fallbackEntries) && fallbackEntries.length > 0) {
    const blackboard = scene.gameLoader?.blackboard;
    const current = blackboard?.get?.('locationStates');
    if (Array.isArray(current)) {
      const patch = new Map(fallbackEntries.map(entry => [String(entry?.id), entry]));
      const next = current.map(entry => patch.get(String(entry?.id)) || entry);
      for (const entry of fallbackEntries) {
        if (!current.some(item => String(item?.id) === String(entry?.id))) next.push(entry);
      }
      blackboard?.set?.('locationStates', next);
      return true;
    }
  }
  return false;
}

/**
 * 城池粮草增减（foodDelta<0 为扣减）与可选民心代价合并为一次提交。
 * cityAdmin 命中时走 setCity/applyMoraleChange + 单次 commitCities；未收录时直写 locationStates（同 army.raze 写回通道）。
 */
function adjustCityFoodAndMorale(ctx, cityId, foodDelta, { moraleCost = 0, reason = 'forage' } = {}) {
  const key = String(cityId || '');
  if (!key) return { taken: 0, moraleApplied: 0 };
  const cityAdmin = ctx.cityAdministrationService;
  const city = cityAdmin?.getCity?.(key) || null;
  if (city) {
    // 模块 21：城粮扣加统一走粮仓数值并同步镜像（adjustCityFoodAndMorale 用于 forage 等城粮转移）
    const ledger = ctx.foodLedgerSystem;
    let taken = 0;
    let nextFood = 0;
    if (ledger) {
      if (foodDelta < 0) taken = ledger.drawHostGranaryFood(String(city.id), Math.floor(-foodDelta));
      else if (foodDelta > 0) ledger.storeHostGranaryFood(String(city.id), Math.floor(foodDelta));
      nextFood = ledger.getHostGranaryStats(String(city.id)).food;
      cityAdmin.setCityFoodMirror?.(String(city.id), nextFood);
    } else {
      const beforeFood = Math.max(0, Math.floor(Number(city.resources?.food) || 0));
      taken = foodDelta < 0 ? Math.min(beforeFood, Math.floor(-foodDelta)) : 0;
      nextFood = foodDelta < 0 ? beforeFood - taken : beforeFood + Math.max(0, Math.floor(foodDelta));
    }
    let moraleApplied = 0;
    if (moraleCost > 0 && typeof cityAdmin.applyMoraleChange === 'function') {
      const mr = cityAdmin.applyMoraleChange({ cityId: key, delta: -moraleCost, reason });
      if (mr?.ok !== false) moraleApplied = moraleCost;
    }
    const updated = cityAdmin.getCity(key) || city;
    cityAdmin.setCity({ ...updated, resources: { ...(updated.resources || {}), food: Math.max(0, nextFood) } });
    commitCityList(ctx, [cityAdmin.getCity(key)]);
    return { taken, moraleApplied };
  }

  const blackboard = ctx.scene.gameLoader?.blackboard;
  const locationStates = blackboard?.get?.('locationStates');
  const entry = Array.isArray(locationStates)
    ? locationStates.find(item => item && String(item.id) === key)
    : null;
  if (!entry) return { taken: 0, moraleApplied: 0 };
  const beforeFood = Math.max(0, Math.floor(Number(entry.resources?.food) || 0));
  const taken = foodDelta < 0 ? Math.min(beforeFood, Math.floor(-foodDelta)) : 0;
  const nextFood = foodDelta < 0 ? beforeFood - taken : beforeFood + Math.max(0, Math.floor(foodDelta));
  entry.resources = { ...(entry.resources || {}), food: Math.max(0, nextFood) };
  let moraleApplied = 0;
  if (moraleCost > 0 && entry.morale != null) {
    entry.morale = Math.max(0, Math.min(100, (Number(entry.morale) || 0) - moraleCost));
    moraleApplied = moraleCost;
  }
  blackboard?.set?.('locationStates', locationStates);
  return { taken, moraleApplied };
}

/** 无仓军团的兜底补给：从 evaluateSupplyLane 定位的同源补给点（camp/granary 仓或城池库）实扣 food。 */
function supplyFromReachableSourceNode(ctx, armyId, laneScaledWant) {
  const want = Math.max(0, Math.floor(Number(laneScaledWant) || 0));
  if (want <= 0 || !ctx.foodLedgerSystem) return 0;
  const unit = ctx.armyOrderSystem?.getUnit?.(armyId);
  const army = ctx.foodLedgerSystem.getArmy?.(armyId);
  const factionId = unit?.factionId ?? army?.factionId ?? null;
  const position = unit?.position || army?.position || null;
  if (factionId == null || !position) return 0;
  const laneInfo = evaluateSupplyLane({
    position,
    factionId,
    routeLayer: ctx.scene.worldRouteLayer || null,
    armyStates: ctx.armyOrderSystem?.listUnits?.() || []
  });
  const nodeId = laneInfo?.supplyNodeId != null ? String(laneInfo.supplyNodeId) : null;
  if (!nodeId) return 0;
  const camp = ctx.foodLedgerSystem.camps?.get?.(nodeId) || null;
  if (camp) {
    const available = Math.max(0, Math.floor(Number(camp.stock?.food) || 0));
    const take = Math.min(want, available);
    if (take <= 0) return 0;
    const res = ctx.foodLedgerSystem.takeFromCamp({ campId: nodeId, entries: { food: take } });
    return res?.ok ? Math.max(0, Math.floor(Number(res.delivered?.food) || 0)) : 0;
  }
  return adjustCityFoodAndMorale(ctx, nodeId, -want, { moraleCost: 0 }).taken;
}

/** 粮仓升级材料扣除器：先扣营地通用仓数字池 camp.stock（与 D4-A 材料同源），余缺扣玩家背包；先验总量再扣，不足不动库存。 */
function consumeGranaryUpgradeMaterials(ctx, { campId = null, hostId = null, hostKind = 'camp', costs = [] } = {}) {
  const ledger = ctx.foodLedgerSystem;
  const hid = hostId != null ? String(hostId) : (campId != null ? String(campId) : null);
  const camp = hid != null ? ledger?.camps?.get?.(hid) : null;
  const cityAdmin = ctx.cityAdministrationService;
  const city = hostKind === 'city' && hid != null ? cityAdmin?.cities?.get?.(String(hid)) : null;
  if (!camp && !city) return false;
  if (!Array.isArray(costs) || costs.length === 0) return false;
  const playerInv = ctx.scene.playerEntity?.getComponent?.('inventory') || null;
  const cityPoolGet = key => (city ? Math.max(0, Math.floor(Number(city.resources?.[key]) || 0)) : 0);
  const getBagCount = itemId => {
    if (typeof playerInv?.getItemCount === 'function') return Math.max(0, Math.floor(Number(playerInv.getItemCount(itemId)) || 0));
    return 0;
  };
  const stockKey = itemId => String(itemId || '').replace(/^resource\./, '');
  const merged = new Map();
  for (const entry of costs) {
    const itemId = String(entry?.itemId || '');
    const need = Math.max(0, Math.floor(Number(entry?.quantity) || 0));
    if (!itemId || need <= 0) continue;
    merged.set(itemId, (merged.get(itemId) || 0) + need);
  }
  // 先验后扣（同步代码无并发，校验通过必足额扣除）
  for (const [itemId, need] of merged) {
    const key = stockKey(itemId);
    const poolHave = camp ? Math.max(0, Math.floor(Number(camp.stock?.[key]) || 0)) : cityPoolGet(key);
    const have = poolHave + getBagCount(itemId);
    if (have < need) return false;
  }
  for (const [itemId, need] of merged) {
    let left = need;
    const key = stockKey(itemId);
    const inCamp = camp ? Math.max(0, Math.floor(Number(camp.stock?.[key]) || 0)) : cityPoolGet(key);
    const fromCamp = Math.min(inCamp, left);
    if (fromCamp > 0) {
      if (camp) camp.stock[key] = inCamp - fromCamp;
      else if (city) city.resources[key] = inCamp - fromCamp;
      left -= fromCamp;
    }
    if (left > 0 && playerInv && typeof playerInv.removeItem === 'function') {
      playerInv.removeItem(itemId, left);
    }
  }
  return true;
}

/** 就地抢掠来源适配器实例（每 FoodLedgerSystem 装配一份，闭包实时读 ctx 上的运行服务）。 */
function createWorldForageSource(ctx, config) {
  const logisticsCfg = config || {};
  const radius = Number(logisticsCfg.forage?.radius ?? logisticsCfg.config?.forage?.radius ?? 2400);
  return createForageSourceAdapter({
    radius,
    resolveArmyPosition: armyId => {
      const pos = ctx.armyOrderSystem?.getUnit?.(armyId)?.position
        || ctx.foodLedgerSystem?.armies?.get?.(String(armyId))?.position
        || null;
      return pos;
    },
    listCamps: () => [...(ctx.foodLedgerSystem?.camps?.values?.() || [])],
    listCities: () => ctx.cityAdministrationService?.listCities?.() || ctx.warAdapters.readCities(),
    resolveOwner: nodeId => ctx.scene.worldRouteLayer?.getOwner?.(String(nodeId)) ?? null,
    resolveNodePosition: nodeId => ctx.scene.worldRouteLayer?.getNode?.(String(nodeId))?.position || null,
    takeCampFood: (campId, amount, { moraleCityId = null, moraleCost = 0 } = {}) => {
      if (!ctx.foodLedgerSystem) return 0;
      const res = ctx.foodLedgerSystem.takeFromCamp({ campId, entries: { food: amount } });
      const taken = res?.ok ? Math.max(0, Math.floor(Number(res.delivered?.food) || 0)) : 0;
      if (taken > 0 && moraleCityId && moraleCost > 0) {
        adjustCityFoodAndMorale(ctx, moraleCityId, 0, { moraleCost, reason: 'forage' });
      }
      return taken;
    },
    takeCityFood: (cityId, amount, moraleCost = 0) => adjustCityFoodAndMorale(ctx, cityId, -amount, { moraleCost, reason: 'forage' }).taken
  });
}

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
          // 无名下军营返回 null → 适配器走 supplyFromReachableSource（真实源仓划扣，不再虚空发粮）。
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
            : null,
          // 无仓军团真实源仓划扣（20 文档 §4.1）：want 已由适配器乘过粮道三态系数，这里只按 supplyNodeId 实扣源库存
          supplyFromReachableSource: (armyId, laneScaledWant) => supplyFromReachableSourceNode(ctx, armyId, laneScaledWant)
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
        resolveForageSource: createWorldForageSource(ctx, ctx.logisticsConfig),
        consumeGranaryCosts: req => consumeGranaryUpgradeMaterials(ctx, req),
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
