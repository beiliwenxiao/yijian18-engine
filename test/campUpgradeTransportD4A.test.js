import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { CampUpgradeTransportFlow } from '../example/sanguo_zhangjiao/systems/CampUpgradeTransportFlow.js';
import { FoodLedgerSystem } from '../src/systems/FoodLedgerSystem.js';
import { CityAdministrationService } from '../src/systems/CityAdministrationService.js';
import { createBlueprintRegistry } from '../src/core/blueprint/BuildingBlueprints.js';
import { CAMP_TRANSPORT_LABELS } from '../src/systems/MultiSourceDispatch.js';

const DEFAULT_NEXT = {
  id: 'camp.l2',
  name: '军营',
  level: 2,
  requiredResources: [
    { itemId: 'resource.wood', quantity: 20 },
    { itemId: 'resource.iron', quantity: 10 },
    { itemId: 'resource.food', quantity: 30 }
  ],
  requires: [],
  capacity: { food: 800 }
};

function makeHarness({
  nextBlueprint = DEFAULT_NEXT,
  targetLevel = 1,
  targetStock = {},
  targetBaseCapacity = 2000,
  otherStock = {},
  cities = null,
  armies = null,
  playerGold = 1000,
  ambushChance = 0,
  ambushLossRatio = 0.5,
  rngValue = 0.99,
  initialStory = {}
} = {}) {
  const ledger = new FoodLedgerSystem({ getDay: () => 1, rng: () => rngValue });
  ledger.registerCamp({
    campId: 'camp.target',
    level: targetLevel,
    stock: { ...targetStock },
    ownerFactionId: 'player',
    ownerArmyId: 'army.player',
    baseCapacity: targetBaseCapacity
  });
  if (otherStock) {
    ledger.registerCamp({
      campId: 'camp.other',
      level: 1,
      stock: { ...otherStock },
      ownerFactionId: 'player',
      ownerArmyId: 'army.other',
      baseCapacity: 2000
    });
  }
  ledger.registerCamp({
    campId: 'camp.enemy',
    level: 1,
    stock: { wood: 500, iron: 500, food: 500 },
    ownerFactionId: 'han_government',
    baseCapacity: 2000
  });

  const defaultCities = [
    { id: 'city.own', name: '己方测试城', factionId: 'yellow_turban', status: 'NORMAL', resources: { wood: 20, iron: 12, food: 50, coin: 0 }, population: { total: 1000 } },
    { id: 'city.sieged', name: '围城中己方城', factionId: 'yellow_turban', status: 'UNDER_SIEGE', resources: { wood: 100, iron: 100, food: 100 }, population: { total: 1000 } },
    { id: 'city.enemy', name: '敌城', factionId: 'han_government', status: 'NORMAL', resources: { wood: 100, iron: 100, food: 100 }, population: { total: 1000 } }
  ];
  const committedCitiesList = [];
  const cityAdmin = new CityAdministrationService({
    cities: cities || defaultCities,
    getDay: () => 1,
    commitCities: list => { committedCitiesList.push(list); return true; }
  });

  const defaultArmy = {
    id: 'army.player',
    roster: { melee: 50 }, // 斗口径：50 人 × 0.1 = 日耗 5 斗
    morale: 80,
    supply: { food: 500, cap: 2000, state: 'normal', starved: false }
  };
  for (const army of (armies || [defaultArmy])) ledger.registerArmy(army);

  const boardData = { storyState: { ...initialStory }, locationStates: [] };
  const blackboard = {
    get: key => boardData[key],
    set: (key, value) => { boardData[key] = value; return true; }
  };
  const stats = { gold: playerGold };
  const ledgerWallet = new Map();
  const itemStacks = new Map([['resource.wood', 100], ['resource.iron', 50]]);
  const inventory = {
    getItemCount: id => itemStacks.get(id) || 0,
    removeItem: (id, qty) => {
      const have = itemStacks.get(id) || 0;
      const take = Math.min(have, Math.max(0, Math.floor(qty)));
      itemStacks.set(id, have - take);
      return take;
    },
    addItem: (def, qty) => {
      const id = def?.id || def;
      itemStacks.set(id, (itemStacks.get(id) || 0) + qty);
      return qty;
    },
    getLedgerCount: id => ledgerWallet.get(id) || 0,
    removeLedger: (id, qty) => {
      if ((ledgerWallet.get(id) || 0) < qty) return false;
      ledgerWallet.set(id, ledgerWallet.get(id) - qty);
      return true;
    },
    addLedger: (id, qty) => { ledgerWallet.set(id, (ledgerWallet.get(id) || 0) + qty); }
  };

  const tips = [];
  const scene = {
    foodLedgerSystem: ledger,
    cityAdministrationService: cityAdmin,
    playerEntity: {
      getComponent: name => (name === 'stats' ? stats : (name === 'inventory' ? inventory : null))
    },
    gameLoader: { blackboard, triggerSystem: { fire: () => {} } },
    _showScreenTip: (msg, opts) => { tips.push({ msg, title: opts?.title }); },
    syncFoodLedgerArmies: () => {},
    syncWarLogisticsState: () => {}
  };

  const fakeRegistry = {
    getNext: (type, level) => (type === 'camp' && level < nextBlueprint.level ? nextBlueprint : null),
    getMaxLevel: () => Math.max(nextBlueprint.level, 3)
  };

  const host = {
    scene,
    campId: 'camp.target',
    defaultCampId: 'camp.s02.field',
    _campUpgradeBusy: false,
    _transportSequence: 0,
    _transportNonce: 'test',
    _lastTransportAmbushTipAt: 0,
    _autoTransportRoutes: [],
    _autoTransportRoutesLoaded: false,
    _autoTransportClock: 0,
    _campUpgradePerformingUntil: 0,
    _blueprintContentMode: 'template',
    _levelContent: {},
    _storyUpgradeAttempted: false,
    campUpgradeConfig: {
      transportFeeBase: 20,
      transportFeePerUnit: 2,
      emergencyMoraleThreshold: 50,
      transportAmbushChance: ambushChance,
      transportAmbushLossRatio: ambushLossRatio,
      emergencyReliefResource: 'food'
    },
    _campTransportRng: () => rngValue,
    _resolveCampId: id => id || host.campId,
    _getPlayerArmyId: () => 'army.player',
    isCampReady: () => true,
    _campResourceHave: (camp, key) => Math.max(0, Math.floor(Number(camp?.stock?.[key]) || 0)),
    _getBlueprintRegistry: () => fakeRegistry,
    _syncCampCapacityFor: () => {},
    _beginUpgradePerformance: () => {},
    _applyBlueprintFenceDefaults: () => {},
    _requestCheckpoint: async () => ({ ok: true })
  };

  const flow = new CampUpgradeTransportFlow(host);
  // 镜像 CampFoundationFlow 对宿主的同名薄委托
  host._campUpgradeCostState = (...args) => flow._campUpgradeCostState(...args);
  host.isCampUpgradeEmergencyEligible = (...args) => flow.isCampUpgradeEmergencyEligible(...args);
  host.computeCampTransportFee = (...args) => flow.computeCampTransportFee(...args);
  host._chargeCampTransportFee = (...args) => flow._chargeCampTransportFee(...args);
  host.getCampUpgradeSnapshot = (...args) => flow.getCampUpgradeSnapshot(...args);
  host.requestCampUpgrade = (...args) => flow.requestCampUpgrade(...args);
  host.registerAutoTransportRoute = (...args) => flow.registerAutoTransportRoute(...args);
  host._loadAutoTransportRoutes = (...args) => flow._loadAutoTransportRoutes(...args);
  host._persistAutoTransportRoutes = (...args) => flow._persistAutoTransportRoutes(...args);
  host._transportOperationId = (...args) => flow._transportOperationId(...args);
  host._resolveTransportAmbush = (...args) => flow._resolveTransportAmbush(...args);
  host._notifyTransportAmbush = (...args) => flow._notifyTransportAmbush(...args);
  host.requestCampManualTransport = (...args) => flow.requestCampManualTransport(...args);
  flow._getBlueprintRegistry = () => host._getBlueprintRegistry();

  return { host, flow, scene, ledger, cityAdmin, stats, ledgerWallet, itemStacks, tips, boardData, committedCitiesList, fakeRegistry };
}

describe('D4-A 多源真源调度与紧急军粮调拨（CampUpgradeTransportFlow）', () => {
  it('单趟运输源为城池时真实扣城库并落盘、收运费；围城城池拒绝出粮', () => {
    const h = makeHarness({ ambushChance: 0 });
    const result = h.flow.requestCampManualTransport({
      sourceKind: 'city',
      sourceCityId: 'city.own',
      targetCampId: 'camp.target',
      entries: { iron: 5 }
    });
    expect(result.ok).toBe(true);
    expect(result.sourceKind).toBe('city');
    expect(Number(h.cityAdmin.getCity('city.own').resources.iron)).toBe(7); // 12 - 5
    expect(h.ledger.getCamp('camp.target').stock.iron).toBe(5);
    // 运费 = 20 + 5*2 = 30，从个人铜钱扣除
    expect(h.stats.gold).toBe(970);
    expect(h.committedCitiesList.length).toBeGreaterThan(0);

    const siegeResult = h.flow.requestCityToCampTransport({
      cityId: 'city.sieged',
      targetCampId: 'camp.target',
      items: { iron: 5 },
      silent: true
    });
    expect(siegeResult.ok).toBe(false);
    expect(siegeResult.code).toBe('siegeNoTransportOut');
    expect(Number(h.cityAdmin.getCity('city.sieged').resources.iron)).toBe(100);
    expect(h.ledger.getCamp('camp.target').stock.iron).toBe(5);
  });

  it('自动运输旧档无 sourceKind 默认按 camp 兼容，city 源路线真实扣城库并持久 sourceKind', () => {
    const h = makeHarness({
      otherStock: { wood: 20 },
      initialStory: {
        campTransportRoutes: [
          { sourceCampId: 'camp.other', targetCampId: 'camp.target', entries: { wood: 4 }, enabled: true }
        ]
      }
    });
    h.flow._processAutoTransportRoutes(1000);
    expect(h.ledger.getCamp('camp.other').stock.wood).toBe(16);
    expect(h.ledger.getCamp('camp.target').stock.wood).toBe(4);

    // 登记城池源路线并推进
    const registered = h.flow.registerAutoTransportRoute({
      sourceKind: 'city',
      sourceId: 'city.own',
      targetCampId: 'camp.target',
      entries: { iron: 6 }
    });
    expect(registered.ok).toBe(true);
    h.flow._processAutoTransportRoutes(1000);
    expect(Number(h.cityAdmin.getCity('city.own').resources.iron)).toBe(6); // 12 - 6
    expect(h.ledger.getCamp('camp.target').stock.iron).toBe(6);
    const persisted = h.boardData.storyState.campTransportRoutes;
    expect(persisted.find(r => r.sourceKind === 'city')).toMatchObject({ sourceKind: 'city', sourceId: 'city.own' });
    expect(persisted.find(r => (r.sourceKind || 'camp') === 'camp').sourceKind).toBe('camp');
  });

  it('一键调度库存足够时多源真扣凑齐、只收一次合并运费、满足全部需求后升级，无任何虚空建材', async () => {
    const h = makeHarness({
      nextBlueprint: {
        ...DEFAULT_NEXT,
        requiredResources: [
          { itemId: 'resource.wood', quantity: 30 },
          { itemId: 'resource.iron', quantity: 10 },
          { itemId: 'resource.food', quantity: 20 }
        ]
      },
      targetStock: { wood: 10, iron: 2, food: 5 },
      otherStock: { wood: 12, iron: 3 },
      cities: [
        { id: 'city.own', name: '己方城', factionId: 'yellow_turban', status: 'NORMAL', resources: { wood: 20, iron: 10, food: 40 } },
        { id: 'city.enemy', name: '敌城', factionId: 'han_government', status: 'NORMAL', resources: { iron: 100, wood: 100 } }
      ]
    });
    const result = await h.flow.requestCampUpgradeTransport({ campId: 'camp.target' });
    expect(result.ok).toBe(true);
    expect(result.upgraded).toBe(true);
    expect(result.level).toBe(2);
    expect(h.ledger.getCamp('camp.target').level).toBe(2);

    // 缺口 wood 20 / iron 8 / food 15：先取 camp.other（wood 12 / iron 3），余下全从 city.own 取
    expect(h.ledger.getCamp('camp.other').stock.wood).toBe(0);
    expect(h.ledger.getCamp('camp.other').stock.iron).toBe(0);
    const ownCity = h.cityAdmin.getCity('city.own');
    expect(Number(ownCity.resources.wood)).toBe(12); // 20 - 8
    expect(Number(ownCity.resources.iron)).toBe(5); // 10 - 5
    expect(Number(ownCity.resources.food)).toBe(25); // 40 - 15

    // 敌城与围城城绝不动用
    expect(h.cityAdmin.getCity('city.enemy').resources.iron).toBe(100);
    // 目标仓升级后按升级消耗扣净：wood 10+20-30=0, iron 2+8-10=0, food 5+15-20=0
    const targetStock = h.ledger.getCamp('camp.target').stock;
    expect(Number(targetStock.wood) || 0).toBe(0);
    expect(Number(targetStock.iron) || 0).toBe(0);
    expect(Number(targetStock.food) || 0).toBe(0);

    // 合并运费一次：computeCampTransportFee(totalMovedQty=43) = 20 + 43*2 = 106（升级内部不再收 remoteFilled 运费）
    expect(h.stats.gold).toBe(1000 - (20 + 43 * 2));
    expect(result.transportFee).toBe(106);
    expect(h.committedCitiesList.length).toBeGreaterThan(0);
  });

  it('一键调度任一源并发扣减失败时全量回滚已扣源、不扣运费、不升级', async () => {
    const h = makeHarness({
      targetStock: {},
      otherStock: { wood: 10 },
      cities: [{ id: 'city.own', name: '己方城', factionId: 'yellow_turban', status: 'NORMAL', resources: { wood: 20, iron: 10 } }]
    });
    const originalTake = h.flow._takeTransportSource.bind(h.flow);
    let failSecond = true;
    h.flow._takeTransportSource = args => {
      if (args.sourceKind === 'city' && failSecond) {
        failSecond = false;
        return { ok: false, code: 'simulatedConcurrentRace' };
      }
      return originalTake(args);
    };

    const result = await h.flow.requestCampUpgradeTransport({ campId: 'camp.target', silent: true });
    expect(result.ok).toBe(false);
    // camp.other 已扣的 10 木已退回，城库未扣
    expect(h.ledger.getCamp('camp.other').stock.wood).toBe(10);
    expect(Number(h.cityAdmin.getCity('city.own').resources.wood)).toBe(20);
    expect(h.stats.gold).toBe(1000);
    expect(h.ledger.getCamp('camp.target').level).toBe(1);
    expect(Number(h.ledger.getCamp('camp.target').stock.wood) || 0).toBe(0);
  });

  it('全势力库存不足时不补虚空差额、不触发升级：部分货真实入仓并返回 partialMultiSourceStock 剩余缺口', async () => {
    const h = makeHarness({
      nextBlueprint: {
        ...DEFAULT_NEXT,
        requiredResources: [{ itemId: 'resource.iron', quantity: 20 }]
      },
      targetStock: {},
      otherStock: { iron: 5 },
      cities: [
        { id: 'city.own', name: '己方城', factionId: 'yellow_turban', status: 'NORMAL', resources: { iron: 4 } },
        { id: 'city.sieged', name: '围城己方城', factionId: 'yellow_turban', status: 'UNDER_SIEGE', resources: { iron: 500 } },
        { id: 'city.enemy', name: '敌城', factionId: 'han_government', resources: { iron: 500 } }
      ]
    });
    const result = await h.flow.requestCampUpgradeTransport({ campId: 'camp.target' });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('partialMultiSourceStock');
    expect(result.upgraded).not.toBe(true);
    expect(h.ledger.getCamp('camp.target').level).toBe(1);
    // 只到货了 5 + 4 = 9 铁（未虚空补剩余 11，未动用围城/敌城），剩余缺口 11 入仓库存可见
    expect(h.ledger.getCamp('camp.target').stock.iron).toBe(9);
    expect(result.remainingDeficits.iron).toBe(11);
    expect(h.ledger.getCamp('camp.other').stock.iron).toBe(0);
    expect(Number(h.cityAdmin.getCity('city.own').resources.iron) || 0).toBe(0);
    expect(result.actions).toContain(CAMP_TRANSPORT_LABELS.purchaseFromCity);

    // 全部货源为 0 时 totalMovedQty = 0：不调运也不扣运费
    const h2 = makeHarness({
      nextBlueprint: { ...DEFAULT_NEXT, requiredResources: [{ itemId: 'resource.iron', quantity: 20 }] },
      otherStock: { iron: 0 },
      cities: [{ id: 'city.own', name: '己方城', factionId: 'yellow_turban', status: 'NORMAL', resources: { iron: 0 } }]
    });
    const zero = await h2.flow.requestCampUpgradeTransport({ campId: 'camp.target', silent: true });
    expect(zero.ok).toBe(false);
    expect(zero.totalMovedQty).toBe(0);
    expect(zero.paidFee).toBe(0);
    expect(h2.stats.gold).toBe(1000);
  });

  it('遇袭损耗导致凑齐后到货仍差量时返回 transportLossShortage 不升级，已入库货物保留', async () => {
    const h = makeHarness({
      nextBlueprint: {
        ...DEFAULT_NEXT,
        requiredResources: [{ itemId: 'resource.wood', quantity: 20 }]
      },
      otherStock: { wood: 20 },
      ambushChance: 1,
      ambushLossRatio: 0.5,
      rngValue: 0 // 必中遇袭
    });
    const result = await h.flow.requestCampUpgradeTransport({ campId: 'camp.target' });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('transportLossShortage');
    expect(h.ledger.getCamp('camp.target').level).toBe(1);
    expect(h.ledger.getCamp('camp.target').stock.wood).toBe(result.delivered.wood);
    expect(h.ledger.getCamp('camp.target').stock.wood).toBeLessThan(20);
  });

  it('紧急调拨：建材一律拒绝、非断粮高士气拒绝、断粮时补军团随身粮并扣运费且幂等', async () => {
    const h = makeHarness({ playerGold: 1000 });
    // 非紧急状态下走旧 requestCampUpgrade({ emergencyRemote: true }) 也不再虚空补升级建材（改向紧急调粮资格判定）
    const redirected = await h.flow.requestCampUpgrade({ campId: 'camp.target', emergencyRemote: true, silent: true });
    expect(redirected.code).toBe('emergencyNotEligible');
    expect(h.ledger.getCamp('camp.target').level).toBe(1);

    const rWood = h.flow.requestCampUpgradeEmergencyRemote({ campId: 'camp.target', resource: 'wood' });
    expect(rWood.ok).toBe(false);
    expect(rWood.code).toBe('emergencyFoodOnly');
    const rIronFull = h.flow.requestCampUpgradeEmergencyRemote({ campId: 'camp.target', resource: 'resource.iron' });
    expect(rIronFull.code).toBe('emergencyFoodOnly');
    expect(h.stats.gold).toBe(1000);

    // 满粮高士气军团不可紧急调粮
    const notEligible = h.flow.requestCampUpgradeEmergencyRemote({ campId: 'camp.target' });
    expect(notEligible.ok).toBe(false);
    expect(notEligible.code).toBe('emergencyNotEligible');
    expect(h.stats.gold).toBe(1000);

    // 改为断粮军团（upkeep 5 斗）：快照紧急资格与升级建材缺口解耦（营地库存充足也亮紧急调粮）
    h.ledger.registerArmy({
      id: 'army.player',
      supply: { food: 0, state: 'empty', starved: true, emptyDays: 1 }
    });
    const snapshot = h.flow.getCampUpgradeSnapshot({ campId: 'camp.target' });
    expect(snapshot.missingTotal).toBeGreaterThan(0); // 此处营仓本来就缺建材
    // 即使营仓建材补齐，紧急调粮仍按军队断粮判定
    h.ledger.addCampStock({ campId: 'camp.target', entries: { wood: 50, iron: 50, food: 50 } });
    const fullSnapshot = h.flow.getCampUpgradeSnapshot({ campId: 'camp.target' });
    expect(fullSnapshot.missingTotal).toBe(0);
    expect(fullSnapshot.emergencyEligible).toBe(true);
    expect(fullSnapshot.emergencyFoodQuantity).toBe(5);
    expect(fullSnapshot.emergencyFoodFee).toBe(20 + 5 * 2);

    const ok = h.flow.requestCampUpgradeEmergencyRemote({ campId: 'camp.target', operationId: 'em-relief-1' });
    expect(ok.ok).toBe(true);
    expect(ok.mode).toBe('emergencyFoodRelief');
    expect(ok.upgraded).toBe(false);
    expect(ok.foodDelivered).toBe(5);
    expect(ok.paidFee).toBe(30);
    expect(h.stats.gold).toBe(970);
    const armyAfter = h.ledger.getArmy('army.player');
    expect(armyAfter.supply.food).toBe(5);
    expect(armyAfter.supply.starved).toBe(false);
    expect(armyAfter.supply.state).toBe('normal');

    // 同 operationId 重放不双补、不重复扣费
    const replay = h.flow.requestCampUpgradeEmergencyRemote({ campId: 'camp.target', operationId: 'em-relief-1' });
    expect(replay.ok).toBe(true);
    expect(replay.idempotent).toBe(true);
    expect(h.ledger.getArmy('army.player').supply.food).toBe(5);
    expect(h.stats.gold).toBe(970);

    // 低士气（<50）但非断粮同样可触发紧急调粮
    h.ledger.registerArmy({ id: 'army.player', morale: 35, supply: { food: 200, state: 'normal' } });
    const lowMoraleOk = h.flow.requestCampUpgradeEmergencyRemote({ campId: 'camp.target' });
    expect(lowMoraleOk.ok).toBe(true);
  });

  it('向城池采购运抵营地：扣货款与运费、货款入城金库、同 operationId 幂等；库存不足/非本方/缺钱拒绝；入仓失败全额回滚', () => {
    const h = makeHarness({ ambushChance: 0, playerGold: 1000 });
    const bought = h.flow.requestCityPurchaseForCamp({
      cityId: 'city.own',
      targetCampId: 'camp.target',
      resourceKey: 'iron',
      quantity: 3,
      operationId: 'buy-1'
    });
    expect(bought.ok).toBe(true);
    expect(bought.totalPrice).toBe(30); // 单价 10
    expect(Number(h.cityAdmin.getCity('city.own').resources.iron)).toBe(9); // 12 - 3
    expect(Number(h.cityAdmin.getCity('city.own').resources.coin)).toBe(30); // 货款全额入城金库
    expect(h.ledger.getCamp('camp.target').stock.iron).toBe(3);
    // 货款 30 + 运费(20+3*2=26) = 56
    expect(h.stats.gold).toBe(944);

    const replay = h.flow.requestCityPurchaseForCamp({
      cityId: 'city.own', targetCampId: 'camp.target', resourceKey: 'iron', quantity: 3, operationId: 'buy-1'
    });
    expect(replay.idempotent).toBe(true);
    expect(h.stats.gold).toBe(944);
    expect(Number(h.cityAdmin.getCity('city.own').resources.iron)).toBe(9);

    expect(h.flow.requestCityPurchaseForCamp({ cityId: 'city.own', targetCampId: 'camp.target', resourceKey: 'iron', quantity: 50 }).code).toBe('insufficientResource');
    expect(h.flow.requestCityPurchaseForCamp({ cityId: 'city.enemy', targetCampId: 'camp.target', resourceKey: 'iron', quantity: 1 }).code).toBe('cityNotOwnedForPurchase');

    h.stats.gold = 5;
    expect(h.flow.requestCityPurchaseForCamp({ cityId: 'city.own', targetCampId: 'camp.target', resourceKey: 'iron', quantity: 3 }).code).toBe('insufficientCopper');
    expect(Number(h.cityAdmin.getCity('city.own').resources.iron)).toBe(9);

    // 模拟入仓并发失败：货款全额退还玩家、城库与金库回滚
    h.stats.gold = 1000;
    const originalAdd = h.ledger.addCampStock.bind(h.ledger);
    h.ledger.addCampStock = args => (args.campId === 'camp.target' ? { ok: false, code: 'campCapacityExceeded' } : originalAdd(args));
    const failed = h.flow.requestCityPurchaseForCamp({
      cityId: 'city.own', targetCampId: 'camp.target', resourceKey: 'iron', quantity: 2, operationId: 'buy-fail'
    });
    expect(failed.ok).toBe(false);
    expect(h.stats.gold).toBe(1000);
    expect(Number(h.cityAdmin.getCity('city.own').resources.iron)).toBe(9);
    expect(Number(h.cityAdmin.getCity('city.own').resources.coin)).toBe(30);
  });

  it('抢修辖区产业命令：扣背包木/铁材料后清除产业损毁与剧情标记', () => {
    const h = makeHarness();
    // 给 h.cityAdmin 挂一条受损产业配置（构造注入同槽位）
    const service = new CityAdministrationService({
      cities: [{ id: 'city.own', factionId: 'yellow_turban', resources: { food: 10 } }],
      hinterlandSites: [{ id: 'site.mine', hostCityId: 'city.own', kind: 'mine', resourceKey: 'iron', baseYieldPerDay: 8, initialOwnerFactionId: 'yellow_turban' }]
    });
    h.scene.cityAdministrationService = service;
    service.applySiteDamage({ siteId: 'site.mine', setDamageRatio: 0.8, storyDamageTag: 'mineCollapse' });

    const woodBefore = h.itemStacks.get('resource.wood');
    const res = h.flow.requestHinterlandSiteRepair({ siteId: 'site.mine', silent: true });
    expect(res.ok).toBe(true);
    expect(res.damageRatio).toBe(0);
    expect(service.getSiteState('site.mine').storyDamageTag).toBeNull();
    expect(h.itemStacks.get('resource.wood')).toBeLessThan(woodBefore);
  });

  it('接入真实工程 building-blueprints.json L3（300木/150铁/300粮）验证多源真源凑货闭环', async () => {
    const raw = JSON.parse(fs.readFileSync('example/sanguo_zhangjiao/config/building-blueprints.json', 'utf8'));
    const registry = createBlueprintRegistry(raw);
    const l3 = registry.getByTypeLevel('camp', 3);
    expect(l3).toBeTruthy();

    const h = makeHarness({
      targetLevel: 2,
      targetStock: {},
      targetBaseCapacity: 1000,
      otherStock: { wood: 150, iron: 80, food: 150 },
      cities: [
        { id: 'city.own', name: '己方城', factionId: 'yellow_turban', status: 'NORMAL', resources: { wood: 200, iron: 100, food: 200 } }
      ]
    });
    h.flow._getBlueprintRegistry = () => registry;
    h.host._getBlueprintRegistry = () => registry;

    const result = await h.flow.requestCampUpgradeTransport({ campId: 'camp.target', silent: true });
    expect(result.ok).toBe(true);
    expect(h.ledger.getCamp('camp.target').level).toBe(3);
    expect(h.ledger.getCamp('camp.other').stock.wood).toBe(0);
    expect(h.ledger.getCamp('camp.other').stock.iron).toBe(0);
    const ownCity = h.cityAdmin.getCity('city.own');
    expect(Number(ownCity.resources.wood)).toBe(50); // 200 - 150 余缺
    expect(Number(ownCity.resources.iron)).toBe(30); // 100 - 70 余缺
    expect(Number(ownCity.resources.food)).toBe(50); // 200 - 150 余缺
    // 运费 = 20 + (300+150+300)*2 = 1520 铜钱；库存铁需足够支付运费，另测运费足额扣除部分
    expect(result.paidFee).toBeLessThanOrEqual(20 + 750 * 2);
  });
});
