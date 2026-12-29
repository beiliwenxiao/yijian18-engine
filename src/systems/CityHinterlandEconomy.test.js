import { describe, it, expect } from 'vitest';
import {
  CityAdministrationService,
  CITY_STATUS,
  computeCityProduction,
  resolveDailyUpkeepFamine
} from './CityAdministrationService.js';
import { FoodLedgerSystem, SUPPLY_STATES } from './FoodLedgerSystem.js';

const FARMS_AND_MINES = [
  {
    id: 'site-c1-farm', hostCityId: 'city.c1', name: '一号农田', kind: 'farm',
    resourceKey: 'food', baseYieldPerDay: 200, initialOwnerFactionId: 'yellow_turban'
  },
  {
    id: 'site-c1-mine', hostCityId: 'city.c1', name: '一号矿场', kind: 'mine',
    resourceKey: 'iron', baseYieldPerDay: 10, initialOwnerFactionId: 'yellow_turban'
  }
];

function makeCity(overrides = {}) {
  return {
    id: 'city.c1',
    name: '测试城',
    factionId: 'yellow_turban',
    buildingLevel: 1,
    morale: 60,
    status: CITY_STATUS.NORMAL,
    resources: { food: 0, iron: 0, wood: 0, coin: 0 },
    ...overrides
  };
}

function makeHinterlandService({ cities = [makeCity()], config = {}, hinterlandSites = FARMS_AND_MINES, initialResourceSites = {}, initialFactionById = null, constructionDefinitions = [] } = {}) {
  const events = [];
  let day = 1;
  let siteMap = JSON.parse(JSON.stringify(initialResourceSites));
  let committedCities = null;
  let siteCommitCount = 0;
  const cityAdmin = new CityAdministrationService({
    config: {
      morale: { famine: { useDailyUpkeepModel: true, graceDays: 2 } },
      population: { dailyFoodPerCapita: 0.1 },
      production: { siteRecoveryPerDay: 0.05 },
      ...config
    },
    cities,
    constructionDefinitions,
    hinterlandSites,
    initialFactionById,
    getDay: () => day,
    readResourceSiteStates: () => JSON.parse(JSON.stringify(siteMap)),
    commitResourceSiteStates: map => { siteMap = JSON.parse(JSON.stringify(map)); siteCommitCount += 1; return true; },
    commitCities: list => { committedCities = list; return true; },
    onEvent: (event, payload) => events.push({ event, payload })
  });
  return {
    cityAdmin,
    events,
    getSiteMap: () => siteMap,
    getCommittedCities: () => committedCities,
    getSiteCommitCount: () => siteCommitCount,
    setDay: value => { day = value; }
  };
}

describe('M4 辖区产业产出与人口粮耗饥荒', () => {
  it('computeCityProduction：只计控制权归属一致产业、受损打 7 折、乘民心与等级，明细不混入 production map', () => {
    const city = makeCity({ buildingLevel: 2, morale: 100 }); // levelMult 1.2, moraleMult 1.5 → 1.8
    const states = {
      'site-c1-farm': { ownerFactionId: 'yellow_turban', damageRatio: 0 },
      'site-c1-mine': { ownerFactionId: 'han_government', damageRatio: 0 } // 城与矿不同主 → 0
    };
    const production = computeCityProduction(city, {
      hinterlandSites: FARMS_AND_MINES,
      resourceSiteStates: states,
      constructionDefinitions: [{ id: 'granary', production: { food: 999, coin: 5 } }]
    });
    // 农田 200×1.8 = 360；敌控矿 0（民心与等级乘算 coin: 人口税另算）
    expect(production.food).toBe(360);
    expect(production.iron || 0).toBe(0);
    // 建筑实物 food 999 被辖区模式忽略；coin 只含人口铜钱税，不被塞入 breakdown
    expect(typeof production.coin).toBe('number');
    expect(Object.values(production).every(value => typeof value === 'number')).toBe(true);
    expect(production.siteBreakdown).toBeUndefined();

    // 矿归属本城但受损 30%：10 × 0.7 × 1.8 = 12.6 → 13
    const states2 = {
      'site-c1-farm': { ownerFactionId: 'yellow_turban', damageRatio: 0 },
      'site-c1-mine': { ownerFactionId: 'yellow_turban', damageRatio: 0.3 }
    };
    const production2 = computeCityProduction(city, { hinterlandSites: FARMS_AND_MINES, resourceSiteStates: states2 });
    expect(production2.iron).toBe(13);
  });

  it('settleDay 新模型：先收后支扣人口日耗粮，生产明细放 changes[i].siteBreakdown，同日幂等跳过', () => {
    const { cityAdmin, getCommittedCities } = makeHinterlandService({
      cities: [makeCity({ resources: { food: 0 } })]
    });
    const result = cityAdmin.settleDay({ day: 2 });
    expect(result.ok).toBe(true);
    const change = result.cities[0];
    expect(change.production.food).toBe(220); // 200 斗 × 1.1
    expect(change.dailyFoodUpkeep).toBe(100); // 1000 人 × 0.1 斗
    expect(change.foodShortfall).toBe(0);
    expect(change.foodDeficitDays).toBe(0);
    expect(change.siteBreakdown).toHaveLength(2);
    expect(cityAdmin.getCity('city.c1').resources.food).toBe(120);
    expect(cityAdmin.getCity('city.c1').production.siteBreakdown).toBeUndefined();

    expect(cityAdmin.commitCities()).toBe(true);
    expect(getCommittedCities()[0].resources.food).toBe(120);

    const second = cityAdmin.settleDay({ day: 2 });
    expect(second.cities[0].skipped).toBe(true);
    expect(cityAdmin.getCity('city.c1').resources.food).toBe(120);
  });

  it('人口粮耗饥荒：1000 人日耗 100 斗，缺口第 1 天宽限不扣分，第 2 天达 graceDays=2 扣民心并发 city.famine，补粮后逐日恢复', () => {
    const { cityAdmin, events } = makeHinterlandService({
      cities: [makeCity({ id: 'city.hungry', morale: 50, resources: { food: 50 }, population: { total: 1000 } })],
      hinterlandSites: []
    });
    const before = cityAdmin.getCity('city.hungry').morale;

    cityAdmin.settleDay({ day: 2 });
    const afterDay2 = cityAdmin.getCity('city.hungry');
    expect(afterDay2.foodDeficitDays).toBe(1);
    expect(afterDay2.morale).toBe(before); // 宽限第 1 天不扣民心
    expect(Number(afterDay2.resources.food) || 0).toBe(0);
    expect(events.some(e => e.event === 'city.famine')).toBe(false);

    cityAdmin.settleDay({ day: 3 });
    const afterDay3 = cityAdmin.getCity('city.hungry');
    expect(afterDay3.foodDeficitDays).toBe(2);
    expect(afterDay3.morale).toBe(before - 4);
    const famineEvents = events.filter(e => e.event === 'city.famine');
    expect(famineEvents).toHaveLength(1);
    expect(famineEvents[0].payload).toMatchObject({ penalty: 4, foodShortfall: 100, reason: 'dailyUpkeepShort' });

    // 补粮 300 斗后连续两日口粮充足（日耗 100），foodDeficitDays 逐日 -1 回 0 且不扣民心
    cityAdmin.setCity({ ...afterDay3, resources: { ...afterDay3.resources, food: 300 } });
    const moraleBeforeRecover = cityAdmin.getCity('city.hungry').morale;
    cityAdmin.settleDay({ day: 4 });
    expect(cityAdmin.getCity('city.hungry').foodDeficitDays).toBe(1);
    expect(cityAdmin.getCity('city.hungry').morale).toBe(moraleBeforeRecover);
    cityAdmin.settleDay({ day: 5 });
    expect(cityAdmin.getCity('city.hungry').foodDeficitDays).toBe(0);

    // resolveDailyUpkeepFamine 纯函数直测
    expect(resolveDailyUpkeepFamine({ dailyUpkeep: 10, foodShortfall: 2, foodDeficitDays: 0 }).penalty).toBe(0);
    expect(resolveDailyUpkeepFamine({ dailyUpkeep: 10, foodShortfall: 2, foodDeficitDays: 1 }).penalty).toBeGreaterThanOrEqual(1);
  });

  it('旧默认分支完全不变：useDailyUpkeepModel=false 时不产出新字段、沿用旧 famine 逻辑', () => {
    const { cityAdmin } = makeHinterlandService({
      config: { morale: { famine: { useDailyUpkeepModel: false } } }
    });
    const result = cityAdmin.settleDay({ day: 2 });
    expect(result.cities[0].dailyFoodUpkeep).toBeUndefined();
    expect(result.cities[0].foodDeficitDays).toBeUndefined();
  });

  it('产业自然修复只修归属本城且无剧情损毁标记的产业', () => {
    const { cityAdmin } = makeHinterlandService({
      initialResourceSites: {
        'site-c1-farm': { ownerFactionId: 'yellow_turban', damageRatio: 0.2, storyDamageTag: null },
        'site-c1-mine': { ownerFactionId: 'yellow_turban', damageRatio: 0.8, storyDamageTag: 'mineCollapse' }
      }
    });
    cityAdmin.settleDay({ day: 2 });
    expect(cityAdmin.getSiteState('site-c1-farm').damageRatio).toBeCloseTo(0.15, 5);
    expect(cityAdmin.getSiteState('site-c1-mine').damageRatio).toBe(0.8);
  });

  it('剧情损毁联动（S05 塌方）：首次事实成立应用一次并写入 storyState.resourceSites，抢修清除后事实仍为真也不复发', () => {
    const sites = [{
      id: 'site-S05-wancheng-mine', hostCityId: 'city.s05_wancheng', kind: 'mine', resourceKey: 'iron',
      baseYieldPerDay: 8, initialOwnerFactionId: 'han_government',
      storyDamageLinks: [{ factPath: 's05Mine.collapseCommitted', equals: true, setDamageRatio: 0.8, storyDamageTag: 'mineCollapse' }]
    }];
    let storyState = { resourceSites: {} };
    const cityAdmin = new CityAdministrationService({
      config: { morale: { famine: { useDailyUpkeepModel: true } }, production: { siteRecoveryPerDay: 0.05 } },
      cities: [{ id: 'city.s05_wancheng', factionId: 'han_government', buildingLevel: 2, morale: 52, resources: { food: 60 } }],
      hinterlandSites: sites,
      readResourceSiteStates: () => storyState.resourceSites || {},
      commitResourceSiteStates: map => { storyState = { ...storyState, resourceSites: map }; return true; }
    });

    expect(cityAdmin.applyStoryDamageLinks({}).changedSiteIds).toEqual([]);
    const factStory = { s05Mine: { collapseCommitted: true } };
    const first = cityAdmin.applyStoryDamageLinks(factStory);
    expect(first.changedSiteIds).toEqual(['site-S05-wancheng-mine']);
    expect(cityAdmin.getSiteState('site-S05-wancheng-mine').damageRatio).toBe(0.8);
    expect(cityAdmin.getSiteState('site-S05-wancheng-mine').storyDamageTag).toBe('mineCollapse');
    expect(storyState.resourceSites['site-S05-wancheng-mine'].appliedStoryTags).toContain('mineCollapse');
    // 重复调用幂等不叠加
    expect(cityAdmin.applyStoryDamageLinks(factStory).changedSiteIds).toEqual([]);

    // 抢修清除剧情标记并归零损毁
    const repaired = cityAdmin.repairSite({ siteId: 'site-S05-wancheng-mine', targetDamageRatio: 0, clearStoryTag: true });
    expect(repaired.ok).toBe(true);
    expect(repaired.damageRatio).toBe(0);
    expect(repaired.storyDamageTag).toBeNull();

    // 次日塌方事实仍为 true，也不得二次覆盖已抢修状态
    expect(cityAdmin.applyStoryDamageLinks(factStory).changedSiteIds).toEqual([]);
    expect(cityAdmin.getSiteState('site-S05-wancheng-mine').damageRatio).toBe(0);

    // applySiteDamage operationId 幂等
    const d1 = cityAdmin.applySiteDamage({ siteId: 'site-S05-wancheng-mine', damageRatioAdd: 0.3, operationId: 'dmg-1' });
    const d2 = cityAdmin.applySiteDamage({ siteId: 'site-S05-wancheng-mine', damageRatioAdd: 0.3, operationId: 'dmg-1' });
    expect(d1.damageRatio).toBeCloseTo(0.3, 5);
    expect(d2.idempotent).toBe(true);
    expect(cityAdmin.getSiteState('site-S05-wancheng-mine').damageRatio).toBeCloseTo(0.3, 5);
  });

  it('随城易主与 initialFactionById 补齐：locationStates 缺 factionId 时由 worldLocations 映射补齐，换旗同步 followHostCity 产业', () => {
    const sites = [
      { id: 's-follow', hostCityId: 'city.c1', kind: 'mine', resourceKey: 'iron', baseYieldPerDay: 6, initialOwnerFactionId: 'han_government' },
      { id: 's-fixed', hostCityId: 'city.c1', kind: 'mine', resourceKey: 'iron', baseYieldPerDay: 6, initialOwnerFactionId: 'han_government', followHostCity: false }
    ];
    const rawCity = { id: 'city.c1', buildingLevel: 1, morale: 50, resources: { food: 20 } }; // 故意不带 factionId
    const { cityAdmin } = makeHinterlandService({
      cities: [rawCity],
      hinterlandSites: sites,
      initialFactionById: { 'city.c1': 'han_government' }
    });
    expect(cityAdmin.getCity('city.c1').factionId).toBe('han_government');

    const sync = cityAdmin.syncHinterlandOwnersForCity({ cityId: 'city.c1', factionId: 'yellow_turban' });
    expect(sync.changedSiteIds).toEqual(['s-follow']);
    expect(cityAdmin.getSiteState('s-follow').ownerFactionId).toBe('yellow_turban');
    expect(cityAdmin.getSiteState('s-fixed').ownerFactionId).toBe('han_government');

    // 归属同步后控制系数随之变化：失控后原主城不再吃到该产业产出
    cityAdmin.setCity({ ...cityAdmin.getCity('city.c1'), factionId: 'yellow_turban' });
    const prod = computeCityProduction(cityAdmin.getCity('city.c1'), {
      hinterlandSites: sites,
      resourceSiteStates: {
        's-follow': cityAdmin.getSiteState('s-follow'),
        's-fixed': cityAdmin.getSiteState('s-fixed')
      }
    });
    // morale 50 → moraleMult 1.0；follow 归黄巾产 6，s-fixed 仍归汉（与城主不一致）计 0
    expect(prod.iron).toBe(6);
  });

  it('purchaseResources 城侧校验与幂等、金库入账与 rollbackPurchase 原子回滚', () => {
    const { cityAdmin } = makeHinterlandService({
      cities: [
        makeCity({ id: 'city.own', factionId: 'yellow_turban', resources: { iron: 5, coin: 10 } }),
        makeCity({ id: 'city.enemy', factionId: 'han_government', resources: { iron: 100, coin: 0 } }),
        makeCity({ id: 'city.siege', factionId: 'yellow_turban', status: CITY_STATUS.UNDER_SIEGE, resources: { iron: 100, coin: 0 } })
      ],
      config: { market: { playerFactionId: 'yellow_turban', prices: { iron: 10, wood: 4, food: 3 }, allowedResources: ['iron', 'wood', 'food'], purchaseBatchMax: 50 } }
    });

    // 库存 5 买 10 → 拒绝且钱、库不变
    const fail = cityAdmin.purchaseResources({ cityId: 'city.own', resourceKey: 'iron', quantity: 10, operationId: 'p-fail' });
    expect(fail.ok).toBe(false);
    expect(fail.code).toBe('insufficientResource');
    expect(cityAdmin.getCity('city.own').resources.iron).toBe(5);
    expect(cityAdmin.getCity('city.own').resources.coin).toBe(10);

    // 敌城/围城拒绝
    expect(cityAdmin.purchaseResources({ cityId: 'city.enemy', resourceKey: 'iron', quantity: 1 }).code).toBe('cityNotOwnedForPurchase');
    expect(cityAdmin.purchaseResources({ cityId: 'city.siege', resourceKey: 'iron', quantity: 1 }).code).toBe('siegeNoTransportOut');

    // 买 3 单价 10 → 扣铁 3、金库 +30；重放不双扣
    const ok = cityAdmin.purchaseResources({ cityId: 'city.own', resourceKey: 'iron', quantity: 3, operationId: 'p-ok' });
    expect(ok).toMatchObject({ ok: true, totalPrice: 30, unitPrice: 10 });
    expect(cityAdmin.getCity('city.own').resources.iron).toBe(2);
    expect(cityAdmin.getCity('city.own').resources.coin).toBe(40);

    const replay = cityAdmin.purchaseResources({ cityId: 'city.own', resourceKey: 'iron', quantity: 3, operationId: 'p-ok' });
    expect(replay.idempotent).toBe(true);
    expect(cityAdmin.getCity('city.own').resources.iron).toBe(2);
    expect(cityAdmin.getCity('city.own').resources.coin).toBe(40);

    // 回滚恢复城库与金库、清幂等标记
    cityAdmin.rollbackPurchase({ cityId: 'city.own', resourceKey: 'iron', quantity: 3, totalPrice: 30, operationId: 'p-ok' });
    expect(cityAdmin.getCity('city.own').resources.iron).toBe(5);
    expect(cityAdmin.getCity('city.own').resources.coin).toBe(10);
  });
});

describe('FoodLedgerSystem.grantEmergencyRations 紧急军粮直补', () => {
  it('按日耗缺口补入随身粮账使断粮军团脱离 empty 状态，operationId 幂等不双补', () => {
    const ledger = new FoodLedgerSystem({
      getDay: () => 3,
      armies: [{
        id: 'army.starved',
        roster: { melee: 100 }, // upkeep 10 斗
        supply: { food: 0, cap: 300, state: SUPPLY_STATES.EMPTY, starved: true, emptyDays: 2 }
      }]
    });
    const preview = ledger.previewEmergencyRations('army.starved');
    expect(preview.foodQuantity).toBe(10);
    expect(preview.upkeep).toBe(10);

    const granted = ledger.grantEmergencyRations({ armyId: 'army.starved', amount: preview.foodQuantity, operationId: 'relief-1', day: 3 });
    expect(granted.ok).toBe(true);
    expect(granted.gained).toBe(10);
    expect(granted.state).toBe(SUPPLY_STATES.NORMAL);
    expect(granted.starved).toBe(false);
    expect(ledger.getArmy('army.starved').supply.food).toBe(10);

    const replay = ledger.grantEmergencyRations({ armyId: 'army.starved', amount: 10, operationId: 'relief-1', day: 3 });
    expect(replay.idempotent).toBe(true);
    expect(ledger.getArmy('army.starved').supply.food).toBe(10);
  });

  it('补入量不足以覆盖全天日耗时落 tight 但清空 starved 与 emptyDays，不影响外部营地仓库存', () => {
    const ledger = new FoodLedgerSystem({
      armies: [{ id: 'army.tight', roster: { melee: 100 }, supply: { food: 5, cap: 500, state: SUPPLY_STATES.COLLAPSE, starved: true, emptyDays: 4 } }]
    });
    ledger.registerCamp({ campId: 'camp.safe', stock: { food: 500 } });
    const granted = ledger.grantEmergencyRations({ armyId: 'army.tight', amount: 2 });
    expect(granted.ok).toBe(true);
    expect(granted.state).toBe(SUPPLY_STATES.TIGHT);
    expect(granted.starved).toBe(false);
    expect(ledger.getArmy('army.tight').supply.emptyDays).toBe(0);
    expect(ledger.getCamp('camp.safe').stock.food).toBe(500);
  });
});
