import { describe, it, expect } from 'vitest';
import { FoodLedgerSystem } from '../src/systems/FoodLedgerSystem.js';
import { UnifiedSupplyChain } from '../src/systems/UnifiedSupplyChain.js';
import { NarrativeClockService } from '../src/systems/NarrativeClockService.js';
import { WorldResourceRegrowth } from '../src/systems/WorldResourceRegrowth.js';

/** 模拟 InventoryComponent 最小接口（物品栈 + ledger 数字池） */
function makeContainer({ items = {}, ledger = {} } = {}) {
  const itemMap = { ...items };
  const ledgerMap = { ...ledger };
  return {
    itemMap,
    ledgerMap,
    getItemCount(id) { return itemMap[id] || 0; },
    removeItem(id, qty) {
      const have = itemMap[id] || 0;
      const take = Math.min(have, Math.max(0, Math.floor(qty)));
      if (take <= 0) return 0;
      itemMap[id] = have - take;
      return take;
    },
    getLedgerCount(id) { return ledgerMap[id] || 0; },
    removeLedger(id, qty) {
      const n = Math.max(0, Math.floor(qty));
      if ((ledgerMap[id] || 0) < n) return false;
      ledgerMap[id] -= n;
      if (ledgerMap[id] <= 0) delete ledgerMap[id];
      return true;
    }
  };
}

describe('UnifiedSupplyChain 四级折算链（模块 21）', () => {
  it('按 ①粮仓→②通用仓→③运粮车→④背包 顺序扣减；仓为 0 自动向下折算物品，1 件 = 1 斗', () => {
    const ledger = new FoodLedgerSystem({ getDay: () => 1 });
    ledger.registerGranary({ granaryId: 'g.h1', campId: 'h1', level: 1, food: 12 });
    const general = makeContainer({ items: { 'resource.food': 8 } });
    const cart = makeContainer({ items: { 'resource.food': 30 } });
    const pack = makeContainer({ items: { 'resource.food': 50 } });
    const chain = new UnifiedSupplyChain({
      foodLedger: ledger,
      resolveStages: () => [
        { tier: 'packs', items: [{ key: 'pack', inventory: pack }] }, // 乱序传入也按 tier 优先级排
        { tier: 'carts', items: [{ key: 'cart', inventory: cart }] },
        { tier: 'general', items: [{ key: 'gen', inventory: general }] },
        { tier: 'granary', items: [{ hostId: 'h1' }] }
      ]
    });

    const r = chain.consume({ armyId: 'a1', kind: 'food', amount: 45 });
    expect(r.ok).toBe(true);
    expect(r.consumed).toBe(45);
    expect(r.drawn).toBe(45); // 整数需求无找零差
    // 粮仓扣 12、通用仓扣 8、车扣 25、背包未动
    expect(ledger.getHostGranaryStats('h1').food).toBe(0);
    expect(general.getItemCount('resource.food')).toBe(0);
    expect(cart.getItemCount('resource.food')).toBe(5);
    expect(pack.getItemCount('resource.food')).toBe(50);
    expect(r.breakdown).toEqual({ granary: 12, general: 8, carts: 25, packs: 0 });
  });

  it('整数物品折抵小数口粮不丢零头：车扣 1 件（drawn=1）实耗 0.5（consumed=0.5），找零 0.5 入随身袋', () => {
    const ledger = new FoodLedgerSystem({ getDay: () => 1 });
    const cart = makeContainer({ items: { 'resource.food': 5 } });
    const chain = new UnifiedSupplyChain({
      foodLedger: ledger,
      resolveStages: () => [{ tier: 'carts', items: [{ key: 'cart', inventory: cart }] }]
    });
    const r = chain.consume({ armyId: 'a1', kind: 'food', amount: 0.5 });
    expect(r.drawn).toBe(1);
    expect(r.consumed).toBe(0.5);
    expect(r.changeBack).toBe(0.5);
    expect(cart.getItemCount('resource.food')).toBe(4);
  });

  it('日结接链：仓为空后吃车/背包，不凭空产粮；补给可达性断粮道时跳过①②层直接吃车', () => {
    let laneCut = false;
    let day = 1;
    const general = makeContainer({ items: { 'resource.food': 0 } });
    const cart = makeContainer({ items: { 'resource.food': 40 } });
    const ledger = new FoodLedgerSystem({
      getDay: () => day,
      armies: [{ id: 'a1', roster: { melee: 100 } }] // 100 人日耗 10 斗
    });
    const chain = new UnifiedSupplyChain({
      foodLedger: ledger,
      resolveStages: () => {
        const stages = [];
        if (!laneCut) {
          stages.push({ tier: 'granary', items: [{ hostId: 'h.camp' }] });
          stages.push({ tier: 'general', items: [{ key: 'gen', inventory: general }] });
        }
        stages.push({ tier: 'carts', items: [{ key: 'cart', inventory: cart }] });
        return stages;
      }
    });
    ledger.supplyChain = chain;
    ledger.registerGranary({ granaryId: 'g.camp', campId: 'h.camp', level: 1, food: 20 });

    const d1 = ledger.settleDay({ day: 1 });
    expect(d1.armies[0].state).toBe('normal');
    expect(ledger.getHostGranaryStats('h.camp').food).toBe(10); // 先吃粮仓 10
    expect(cart.getItemCount('resource.food')).toBe(40);

    // 粮道被 cut：跳过粮仓（粮仓剩的 10 斗不动），改从随军运粮车吃 10
    laneCut = true;
    day = 2;
    const d2 = ledger.settleDay({ day: 2 });
    expect(d2.armies[0].state).toBe('normal');
    expect(ledger.getHostGranaryStats('h.camp').food).toBe(10);
    expect(cart.getItemCount('resource.food')).toBe(30);
  });

  it('草料链从粮仓草料数值→车草料物品折算（粮仓独立半量草额度）', () => {
    const ledger = new FoodLedgerSystem({ getDay: () => 1 });
    ledger.registerGranary({ granaryId: 'g.f', campId: 'h.f', level: 1, food: 6000 });
    ledger.storeHostGranaryForage('h.f', 5);
    const cart = makeContainer({ items: { 'resource.forage': 20 } });
    const chain = new UnifiedSupplyChain({
      foodLedger: ledger,
      resolveStages: () => [
        { tier: 'granary', items: [{ hostId: 'h.f' }] },
        { tier: 'carts', items: [{ key: 'cart', inventory: cart }] }
      ]
    });
    const r = chain.consume({ kind: 'forage', amount: 9 });
    expect(r.consumed).toBe(9);
    expect(ledger.getHostGranaryStats('h.f').forage).toBe(0);
    expect(cart.getItemCount('resource.forage')).toBe(16); // 扣 4 件
    expect(ledger.getHostGranaryStats('h.f').food).toBe(6000); // 粮仓粮不动
  });

  it('铜钱链（军饷=铜钱）走 ledger 数字池：通用仓→车→背包依次扣', () => {
    const ledger = new FoodLedgerSystem({ getDay: () => 1 });
    const general = makeContainer({ ledger: { 'currency.copper': 30 } });
    const cart = makeContainer({ ledger: { 'currency.copper': 100 } });
    const pack = makeContainer({ ledger: { 'currency.copper': 50 } });
    const chain = new UnifiedSupplyChain({
      foodLedger: ledger,
      resolveStages: () => [
        { tier: 'general', items: [{ key: 'gen', inventory: general }] },
        { tier: 'carts', items: [{ key: 'cart', inventory: cart }] },
        { tier: 'packs', items: [{ key: 'pack', inventory: pack }] }
      ]
    });
    const r = chain.consume({ kind: 'copper', amount: 60 });
    expect(r.consumed).toBe(60);
    expect(general.getLedgerCount('currency.copper')).toBe(0);
    expect(cart.getLedgerCount('currency.copper')).toBe(70);
    expect(pack.getLedgerCount('currency.copper')).toBe(50);
  });

  it('summarizeScope 按容器 key 去重求和不重复计数，TTL 缓存命中与 invalidate 刷新生效', () => {
    let clock = 0;
    const ledger = new FoodLedgerSystem({ getDay: () => 1 });
    ledger.registerGranary({ granaryId: 'g.s', campId: 'h.s', level: 1, food: 100 });
    const sharedCart = makeContainer({ items: { 'resource.food': 40 }, ledger: { 'currency.copper': 10 } });
    const pack = makeContainer({ items: { 'resource.food': 20 }, ledger: { 'currency.copper': 5 } });
    let calls = 0;
    const chain = new UnifiedSupplyChain({
      foodLedger: ledger,
      now: () => clock,
      cacheTtlMs: 200,
      resolveStages: () => [{ tier: 'granary', items: [{ hostId: 'h.s' }] }, { tier: 'carts', items: [{ key: 'c1', inventory: sharedCart }] }],
      resolveScopeContainers: () => {
        calls += 1;
        return [
          { key: 'granary:h.s', kind: 'granary', hostId: 'h.s' },
          { key: 'cart:1', inventory: sharedCart },
          { key: 'cart:1', inventory: sharedCart }, // 重复容器 key 必须去重
          { key: 'pack', inventory: pack }
        ];
      }
    });
    const s1 = chain.summarizeScope({ armyIds: ['a1', 'a2'] });
    expect(s1.owned.food).toBe(160); // 100 + 40 + 20（车只算一次，不按两支军队算两次）
    expect(s1.owned.copper).toBe(15);
    expect(calls).toBe(1);

    sharedCart.removeItem('resource.food', 10);
    clock = 50;
    const sCached = chain.summarizeScope({ armyIds: ['a1', 'a2'] });
    expect(sCached.owned.food).toBe(160); // TTL 内直接读缓存
    expect(calls).toBe(1);

    chain.invalidate();
    const sFresh = chain.summarizeScope({ armyIds: ['a1', 'a2'] });
    expect(sFresh.owned.food).toBe(150);
    expect(calls).toBe(2);
  });
});

describe('NarrativeClockService 按日叙事推进（模块 21）', () => {
  it('入睡时段门：白天不可连睡，黄昏/夜晚可入睡；advanceDays 逐日循环且 operationId 幂等', async () => {
    const dayRef = { value: 1 };
    const settledDays = [];
    const clock = new NarrativeClockService({
      getDay: () => dayRef.value,
      applyDayAndSettle: async d => { settledDays.push(d); dayRef.value = d; }
    });
    expect(clock.canSleep('morning').code).toBe('tooEarlyToSleep');
    expect(clock.canSleep('noon').code).toBe('tooEarlyToSleep');
    expect(clock.canSleep('dusk').ok).toBe(true);
    expect(clock.canSleep('night').ok).toBe(true);

    const r = await clock.advanceDays({ days: 10, operationId: 'jump-10' });
    expect(r.ok).toBe(true);
    expect(settledDays).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // 逐日补结，绝不跳漏中间 9 天
    expect(dayRef.value).toBe(11);

    const replay = await clock.advanceDays({ days: 10, operationId: 'jump-10' });
    expect(replay.idempotent).toBe(true);
    expect(settledDays).toHaveLength(10);
  });

  it('剧情钥匙 advanceToHarvest：未到秋收自动逐日跨到秋收窗口，已在窗口内不重复跨日', async () => {
    const dayRef = { value: 1 };
    const clock = new NarrativeClockService({
      getDay: () => dayRef.value,
      applyDayAndSettle: async d => { dayRef.value = d; }
    });
    const r = await clock.advanceToHarvest({ kind: 'autumn' });
    expect(r.ok).toBe(true);
    expect(r.calendar.calendarDay).toBe(225);
    expect(r.calendar.harvestWindow?.kind).toBe('autumn');
    expect(dayRef.value).toBe(135); // 135 + (91-1) = 225

    const again = await clock.advanceToHarvest({ kind: 'autumn' });
    expect(again.alreadyInWindow).toBe(true);
    expect(dayRef.value).toBe(135);
  });
});

describe('WorldResourceRegrowth 跨日再生与防刷（模块 21）', () => {
  it('植物需满 12 日恢复：连睡多次只过 1 天不刷新，第 12 日差时恢复', async () => {
    const plant = { placementId: 'p.berry', kind: 'plant', itemId: 'resource.wild_berry', maxRemaining: 10, remaining: 0, depleted: true };
    let restoreCount = 0;
    const regrowth = new WorldResourceRegrowth({
      listResourceEntries: () => [plant],
      restoreResourceEntry: async () => { restoreCount += 1; plant.depleted = false; plant.remaining = 10; }
    });

    await regrowth.settleDay(2); // 第 1 天采空，第 2 天凌晨首次见到采空
    await regrowth.settleDay(2); // 同一天重复跨日钩子也绝不重刷
    await regrowth.settleDay(2);
    expect(restoreCount).toBe(0);
    await regrowth.settleDay(12);
    expect(restoreCount).toBe(0);
    await regrowth.settleDay(13); // 1 + 12 = 13，恰好间隔 12 个整天
    expect(restoreCount).toBe(1);
  });

  it('矿物按自然月配额恢复：同一个月内推再多次夜也不增加储量，跨月只恢复一份且不超上限', async () => {
    const mine = { placementId: 'm.iron', kind: 'mineral', maxRemaining: 100, remaining: 20, depleted: false };
    let mineralAmountSum = 0;
    const regrowth = new WorldResourceRegrowth({
      daysPerMonth: 30,
      mineralMonthlyRegenMin: 10,
      mineralMonthlyRegenRatio: 0.35,
      listResourceEntries: () => [mine],
      restoreResourceEntry: async item => { mine.remaining += item.amount; }
    });
    await regrowth.settleDay(2); // 登记当月 lastMonthIndex=0
    for (let d = 3; d <= 30; d += 1) await regrowth.settleDay(d);
    expect(mine.remaining).toBe(20); // 月内始终没多一颗矿

    const r31 = await regrowth.settleDay(31); // 跨入新月
    expect(r31.mineralsRestored).toBe(1);
    expect(r31.mineralAmount).toBe(35);
    expect(mine.remaining).toBe(55);
    mineralAmountSum += r31.mineralAmount;
    await regrowth.settleDay(31);
    await regrowth.settleDay(40);
    expect(mineralAmountSum).toBe(35); // 同月重复过夜不再给第二份
    expect(mine.remaining).toBe(55);
  });

  it('猎群大/中/小上限 64/36/18：按批次补且不超上限，打光后迁徙期内不刷，未加载猎群不误判', async () => {
    const regrowth = new WorldResourceRegrowth({});
    expect(regrowth.config.herdCaps).toEqual({ large: 64, medium: 36, small: 18 });

    let aliveBig = 60;
    let spawnedTotal = 0;
    const herdLarge = { herdKey: 'herd.big', tier: 'large', loaded: true, placementIds: Array.from({ length: 80 }, (_, i) => `b${i}`) };
    const regrowth2 = new WorldResourceRegrowth({
      listHerds: () => [herdLarge],
      countLiveHerdUnits: () => aliveBig,
      getMissingHerdPlacementIds: herd => herd.placementIds.slice(0, Math.max(0, herd.placementIds.length - aliveBig)),
      respawnHerdPlacements: async ids => { aliveBig += ids.length; spawnedTotal += ids.length; return ids.length; }
    });
    await regrowth2.settleDay(1); // 初次登记，lastBreedDay=1
    await regrowth2.settleDay(4);
    expect(spawnedTotal).toBe(0);
    await regrowth2.settleDay(5); // 满 4 日补一批（4 只）→ 60+4=64 达到大种群上限 64
    expect(aliveBig).toBe(64);
    expect(spawnedTotal).toBe(4);
    await regrowth2.settleDay(9);
    expect(aliveBig).toBe(64); // 已封顶，不超 64

    // 小猎群上限 18：存栏 17，补批量 2 也只补 1 只封顶 18
    let aliveSmall = 17;
    const regrowthSmall = new WorldResourceRegrowth({
      listHerds: () => [{ herdKey: 'herd.small', tier: 'small', loaded: true, placementIds: Array.from({ length: 30 }, (_, i) => `s${i}`) }],
      countLiveHerdUnits: () => aliveSmall,
      getMissingHerdPlacementIds: herd => herd.placementIds.slice(0, 10),
      respawnHerdPlacements: async ids => { aliveSmall += ids.length; return ids.length; }
    });
    await regrowthSmall.settleDay(10);
    await regrowthSmall.settleDay(14);
    expect(aliveSmall).toBe(18);

    // 打光迁徙冷却 + 未加载跳过
    let aliveHerd = 4;
    let respawnCalls = 0;
    const regrowthMigrate = new WorldResourceRegrowth({
      gameMigrateDays: 12,
      listHerds: () => [{ herdKey: 'herd.m', tier: 'medium', loaded: true, placementIds: Array.from({ length: 40 }, (_, i) => `m${i}`) }],
      countLiveHerdUnits: () => aliveHerd,
      getMissingHerdPlacementIds: () => ['m0', 'm1', 'm2', 'm3'],
      respawnHerdPlacements: async ids => { respawnCalls += 1; aliveHerd += ids.length; return ids.length; }
    });
    await regrowthMigrate.settleDay(20);
    aliveHerd = 0; // 被打光
    await regrowthMigrate.settleDay(25); // 触发灭绝 → migrateUntilDay = 37
    await regrowthMigrate.settleDay(36); // 迁徙期内不补
    expect(respawnCalls).toBe(0);
    await regrowthMigrate.settleDay(38);
    expect(respawnCalls).toBe(1);

    // 未加载猎群即使活体数为 0 也不判灭绝
    const beforeHerds = regrowthMigrate.herds.get('herd.m').migrateUntilDay;
    regrowthMigrate.listHerds = () => [{ herdKey: 'herd.m', tier: 'medium', loaded: false, placementIds: ['m0'] }];
    await regrowthMigrate.settleDay(50);
    expect(regrowthMigrate.herds.get('herd.m').migrateUntilDay).toBe(beforeHerds);
  });
});

describe('FoodLedgerSystem 春秋两收季收（模块 21）', () => {
  it('平时只涨长势不入粮；收获窗口一次性按长势入粮仓，同窗口不重复收；烧田扣长势', () => {
    const dayRef = { value: 1 };
    const ledger = new FoodLedgerSystem({ getDay: () => dayRef.value });
    ledger.registerGranary({ granaryId: 'fg1', campId: 'host.f', level: 1, food: 0 });
    ledger.registerField({ fieldId: 'f.spring', name: '测试田', ownerFactionId: 'player', harvestYield: 6000, targetCampId: 'host.f' });

    // day=1 对应历法 91（孟夏），不在收获窗口：只涨长势，粮仓不入粮
    const r1 = ledger.settleFields({ day: 1 });
    expect(r1.fields[0].yielded).toBe(0);
    expect(r1.fields[0].inHarvestWindow).toBe(false);
    expect(ledger.getGranary('fg1').food).toBe(0);

    // 烧田扣本季长势 0.4
    const field = ledger.fields.get('f.spring');
    field.growth = 1;
    const rz = ledger.razeField({ fieldId: 'f.spring', day: 2 });
    expect(rz.growth).toBeCloseTo(0.6, 5);

    // 跳到秋收窗口起点（历法 225 → day = 135），把烧伤期设为已过、设长势为 0.5 便于精确核对
    field.burntUntilDay = 10;
    field.growth = 0.5;
    const rh = ledger.settleFields({ day: 135 });
    // 当日先长 0.03 → 0.53，收获 = floor(6000 × 0.53) = 3180，入目标粮仓
    expect(rh.fields[0].harvest).toBe('autumn');
    expect(rh.fields[0].yielded).toBe(3180);
    expect(ledger.getGranary('fg1').food).toBe(3180);
    expect(field.growth).toBe(0);
    expect(ledger.supplyBalance.produced).toBe(3180);

    // 同一秋收窗口次日不重复收割
    const rh2 = ledger.settleFields({ day: 136 });
    expect(rh2.fields[0].yielded).toBe(0);
    expect(ledger.getGranary('fg1').food).toBe(3180);
  });
});
