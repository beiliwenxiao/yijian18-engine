/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-26
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect, vi } from 'vitest';
import {
  MilitaryMeritSystem,
  MERIT_SOURCE_KEYS,
  classifyMeritKill,
  resolveTrophyTier,
  formatMeritSettlementText
} from './MilitaryMeritSystem.js';

function makeSystem(extraConfig = {}, options = {}) {
  const clock = options.clock || { now: 1000 };
  const system = new MilitaryMeritSystem({
    config: {
      personalShop: {
        items: [
          {
            entryId: 'p.ration', name: '干粮', price: 10,
            grants: [{ type: 'item', itemId: 'item.ration', quantity: 1 }]
          }
        ]
      },
      armyShop: {
        items: [
          {
            entryId: 'a.bow', name: '木弓', price: 20, unlockCampLevel: 2, batchLimit: 2,
            grants: [{ type: 'item', itemId: 'item.bow', quantity: 1 }]
          }
        ]
      },
      ...extraConfig
    },
    now: () => clock.now,
    getDay: options.getDay || (() => 1),
    getCampLevel: options.getCampLevel || null,
    onEvent: options.onEvent || null
  });
  return { system, clock };
}

describe('MilitaryMeritSystem · 战斗结算', () => {
  it('击杀 + 先登/破阵/斩将/夺旗 按基准与档位汇总入账', () => {
    const { system } = makeSystem();
    const result = system.settleBattleMerit({
      battleId: 'battle.1',
      reportId: 'report.1',
      battleType: 'strategic.field',
      outcome: 'victory',
      gameDay: 3,
      metrics: {
        kills: { normal: 2, elite: 1, champion: 1 },
        firstLanding: 1,
        formationBroken: 1,
        largestFormationBroken: 1,
        commanderSlain: { general: 1, lord: 1 },
        bannerCaptured: { famous: 1 }
      }
    });
    expect(result.ok).toBe(true);
    // 击杀 2*1+1*2+1*5=9；先登 20；破阵 1*5+1*10=15；斩将 15+80=95；夺旗 25
    expect(result.settlement.total).toBe(164);
    expect(result.balance).toBe(164);
    expect(system.getAmount()).toBe(164);
    const byKey = Object.fromEntries(result.settlement.breakdown.map(entry => [entry.key, entry]));
    expect(byKey[MERIT_SOURCE_KEYS.kill].subtotal).toBe(9);
    expect(byKey[MERIT_SOURCE_KEYS.firstLanding].subtotal).toBe(20);
    expect(byKey[MERIT_SOURCE_KEYS.formationBroken].subtotal).toBe(15);
    expect(byKey[MERIT_SOURCE_KEYS.commanderSlain].subtotal).toBe(95);
    expect(byKey[MERIT_SOURCE_KEYS.bannerCaptured].subtotal).toBe(25);
    expect(system.getLedgerEntries()).toHaveLength(1);
    expect(system.getLedgerEntries()[0].operationId).toBe('merit:settle:battle.1');
    expect(result.settlement.operationId).toBe('merit:settle:battle.1');
  });

  it('同一 battleId 重复结算幂等，不重复入账', () => {
    const { system } = makeSystem();
    const first = system.settleBattleMerit({
      battleId: 'battle.same',
      metrics: { kills: { normal: 6 } }
    });
    const second = system.settleBattleMerit({
      battleId: 'battle.same',
      metrics: { kills: { normal: 6 } }
    });
    expect(first.idempotent).toBe(false);
    expect(second.ok).toBe(true);
    expect(second.idempotent).toBe(true);
    expect(second.settlement.total).toBe(6);
    expect(system.getAmount()).toBe(6);
    expect(system.getLedgerEntries()).toHaveLength(1);
  });

  it('败退折扣 defeatMeritScale 与规模乘区钳制生效', () => {
    const defeat = makeSystem();
    const defeatResult = defeat.system.settleBattleMerit({
      battleId: 'battle.defeat',
      outcome: 'defeat',
      metrics: { kills: { normal: 4 } }
    });
    expect(defeatResult.settlement.defeatScale).toBe(0.5);
    expect(defeatResult.settlement.total).toBe(2);

    const scaled = makeSystem();
    const scaledResult = scaled.system.settleBattleMerit({
      battleId: 'battle.big',
      scale: 10,
      metrics: { kills: { normal: 2 } }
    });
    expect(scaledResult.settlement.scale).toBe(1.5);
    expect(scaledResult.settlement.total).toBe(3);
  });

  it('缺 battleId 拒绝结算；settleBattleFromReport 缺战报拒绝', () => {
    const { system } = makeSystem();
    expect(system.settleBattleMerit({}).code).toBe('battleIdRequired');
    expect(system.settleBattleFromReport(null).code).toBe('reportRequired');
  });

  it('settleBattleFromReport：战略战用敌方伤亡折算击杀，并按胜负判败退', () => {
    const { system } = makeSystem();
    const report = {
      id: 'report.strategic',
      type: 'strategic.field',
      outcome: 'attackerWin',
      gameDay: 5,
      sides: [
        { id: 'ally', troopStart: 100, casualties: 10 },
        { id: 'enemy', troopStart: 80, casualties: 20 }
      ],
      meritMetrics: { commanderSlain: { lord: 1 } }
    };
    const result = system.settleBattleFromReport(report);
    expect(result.ok).toBe(true);
    // 敌方伤亡 20 → 普通击杀 20；斩将 80；胜方无败退折扣
    expect(result.settlement.total).toBe(100);
    const byKey = Object.fromEntries(result.settlement.breakdown.map(entry => [entry.key, entry]));
    expect(byKey[MERIT_SOURCE_KEYS.kill].count).toBe(20);
    expect(byKey[MERIT_SOURCE_KEYS.commanderSlain].subtotal).toBe(80);
  });
});

describe('MilitaryMeritSystem · 兑换与商店', () => {
  it('军功单向兑换铜钱：扣减、回执、幂等与失败不扣款', () => {
    const { system } = makeSystem();
    system.settleBattleMerit({ battleId: 'b.ex', metrics: { kills: { normal: 10 } } });
    const applyGrant = vi.fn(() => ({ ok: true }));

    const result = system.exchangeMerit({
      target: 'copper', merit: 2, operationId: 'ex-1', applyGrant
    });
    expect(result.ok).toBe(true);
    expect(result.rate).toBe(50);
    expect(result.gained).toBe(100);
    expect(result.balance).toBe(8);
    expect(applyGrant).toHaveBeenCalledWith({ target: 'copper', amount: 100, merit: 2 });

    const replay = system.exchangeMerit({
      target: 'copper', merit: 2, operationId: 'ex-1', applyGrant
    });
    expect(replay.idempotent).toBe(true);
    expect(replay.gained).toBe(100);
    expect(system.getAmount()).toBe(8);
    expect(applyGrant).toHaveBeenCalledTimes(1);

    const rejected = system.exchangeMerit({
      target: 'copper', merit: 1, applyGrant: () => ({ ok: false, code: 'walletLocked' })
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.code).toBe('walletLocked');
    expect(system.getAmount()).toBe(8);

    expect(system.exchangeMerit({ target: 'copper', merit: 99 }).code).toBe('insufficientMerit');
    expect(system.exchangeMerit({ target: 'reverse', merit: 1 }).code).toBe('exchangeNotAllowed');
  });

  it('同账本（currency.copper）下铜钱/军饷合并为一个兑换项', () => {
    const { system } = makeSystem();
    const options = system.getExchangeOptions();
    expect(options).toHaveLength(1);
    expect(options[0].key).toBe('copper');
    expect(options[0].label).toBe('铜钱 / 军饷');
    expect(options[0].rate).toBe(50);
    expect(options[0].itemId).toBe('currency.copper');
  });

  it('P29/A1 日额度：软上限内 50:1、超额 20:1 跨档拆算、硬日顶整笔拒兑、跨日重置', () => {
    let day = 10;
    const { system } = makeSystem({}, { getDay: () => day });
    system.amount = 1000;

    const first = system.exchangeMerit({ target: 'copper', merit: 80, operationId: 'cap-1' });
    expect(first.ok).toBe(true);
    expect(first.gained).toBe(4000);
    expect(first.rate).toBe(50);
    expect(first.daily.afterSpent).toBe(80);

    const cross = system.exchangeMerit({ target: 'copper', merit: 40, operationId: 'cap-2' });
    expect(cross.ok).toBe(true);
    expect(cross.gained).toBe(1400); // 20×50 + 20×20
    expect(cross.rate).toBe(35);     // 跨档平均汇率 1400/40
    expect(cross.breakdown).toEqual([
      { tier: 'base', merit: 20, rate: 50, gained: 1000 },
      { tier: 'overflow', merit: 20, rate: 20, gained: 400 }
    ]);
    expect(system.getExchangeDailyInfo().spentMerit).toBe(120);
    expect(system.getExchangeOptions()[0].currentRate).toBe(20);

    // 超出硬日顶剩余额度（剩 180）→ 整笔拒绝，不扣军功也不占额度
    const overCap = system.exchangeMerit({ target: 'copper', merit: 200, operationId: 'cap-over' });
    expect(overCap.ok).toBe(false);
    expect(overCap.code).toBe('exchangeDailyCapReached');
    expect(overCap.remainingMerit).toBe(180);
    expect(system.getAmount()).toBe(880);
    expect(system.getExchangeDailyInfo().spentMerit).toBe(120);

    // 恰好兑满 300 硬顶
    const fill = system.exchangeMerit({ target: 'copper', merit: 180, operationId: 'cap-fill' });
    expect(fill.ok).toBe(true);
    expect(fill.gained).toBe(3600); // 180 × 20
    expect(system.getExchangeDailyInfo().remainingMerit).toBe(0);
    expect(system.getExchangeOptions()[0].currentRate).toBe(0);
    expect(system.getExchangeOptions()[0].preview10).toBeNull();

    // 日顶满后同 operationId 重放仍返回首次成功结果且不双扣
    const replay = system.exchangeMerit({ target: 'copper', merit: 180, operationId: 'cap-fill' });
    expect(replay.idempotent).toBe(true);
    expect(replay.gained).toBe(3600);
    expect(system.getAmount()).toBe(700); // 1000 - 80 - 40 - 180 = 700

    // 跨日自动重置；发钱失败不占当日额度
    day = 11;
    expect(system.getExchangeDailyInfo().spentMerit).toBe(0);
    const failedGrant = system.exchangeMerit({
      target: 'copper', merit: 50, operationId: 'cap-wallet', applyGrant: () => ({ ok: false, code: 'walletLocked' })
    });
    expect(failedGrant.ok).toBe(false);
    expect(failedGrant.code).toBe('walletLocked');
    expect(system.getExchangeDailyInfo().spentMerit).toBe(0);

    const day11 = system.exchangeMerit({ target: 'copper', merit: 30, operationId: 'cap-11' });
    expect(day11.ok).toBe(true);
    const snap = system.serialize();
    const restored = new MilitaryMeritSystem({ config: system.config, getDay: () => 11 });
    restored.restore(snap);
    expect(restored.getExchangeDailyInfo().spentMerit).toBe(30);
    // 恢复后再兑 80：基础额度剩 70（70×50），超额 10（10×20）→ 3700
    const restoredPreview = restored.previewMeritExchange('copper', 80);
    expect(restoredPreview.gained).toBe(3700);
  });

  it('个人物品不限购：扣款入账、applyGrants 收到 operationId、operationId 幂等', () => {
    const { system } = makeSystem();
    system.settleBattleMerit({ battleId: 'b.shop', metrics: { kills: { normal: 25 } } });
    const grants = [];
    const applyGrants = vi.fn(payload => {
      grants.push(payload);
      return { ok: true };
    });

    const result = system.purchase({
      entryId: 'p.ration', quantity: 2, operationId: 'buy-1', applyGrants
    });
    expect(result.ok).toBe(true);
    expect(result.cost).toBe(20);
    expect(result.balance).toBe(5);
    expect(result.quantity).toBe(2);
    expect(grants).toHaveLength(1);
    expect(grants[0].operationId).toBe('buy-1');
    expect(grants[0].quantity).toBe(2);

    const replay = system.purchase({
      entryId: 'p.ration', quantity: 2, operationId: 'buy-1', applyGrants
    });
    expect(replay.idempotent).toBe(true);
    expect(applyGrants).toHaveBeenCalledTimes(1);
    expect(system.getAmount()).toBe(5);

    expect(system.purchase({
      entryId: 'p.ration', quantity: 1, applyGrants
    }).code).toBe('insufficientMerit');
  });

  it('军队军备：营地等级解锁 + 批次限量 + 商店视图余量', () => {
    const { system } = makeSystem();
    system.settleBattleMerit({ battleId: 'b.army', metrics: { kills: { normal: 100 } } });
    const applyGrants = vi.fn(() => ({ ok: true }));

    expect(system.purchase({
      entryId: 'a.bow', campId: 'camp.s02', campLevel: 1, applyGrants
    }).code).toBe('campLevelLocked');

    expect(system.purchase({
      entryId: 'a.bow', campId: 'camp.s02', campLevel: 2, applyGrants
    }).ok).toBe(true);
    expect(system.purchase({
      entryId: 'a.bow', campId: 'camp.s02', campLevel: 2, applyGrants
    }).ok).toBe(true);
    expect(system.purchase({
      entryId: 'a.bow', campId: 'camp.s02', campLevel: 2, applyGrants
    }).code).toBe('batchLimitExceeded');

    const view = system.getShopView({ campId: 'camp.s02', campLevel: 2 });
    const armyEntry = view.army.find(entry => entry.entryId === 'a.bow');
    expect(armyEntry.locked).toBe(false);
    expect(armyEntry.purchased).toBe(2);
    expect(armyEntry.remaining).toBe(0);
    expect(view.personal[0].entryId).toBe('p.ration');
    expect(view.personal[0].batchLimit).toBe(-1);
  });
});

describe('MilitaryMeritSystem · 战旗实物 / 存档', () => {
  it('献旗赏功：按档位入账、applyRemove 失败不记军功、operationId 幂等', () => {
    const { system } = makeSystem();
    const remove = vi.fn(() => true);
    const result = system.turnInTrophy({
      itemInstanceId: 'trophy.1', tier: 'general', operationId: 'turn-1', applyRemove: remove
    });
    expect(result.ok).toBe(true);
    expect(result.merit).toBe(10);
    expect(system.getAmount()).toBe(10);
    expect(system.getTurnedInTrophies()[0].tier).toBe('general');
    expect(remove).toHaveBeenCalledTimes(1);

    const replay = system.turnInTrophy({
      itemInstanceId: 'trophy.1', tier: 'general', operationId: 'turn-1', applyRemove: remove
    });
    expect(replay.idempotent).toBe(true);
    expect(system.getAmount()).toBe(10);
    expect(remove).toHaveBeenCalledTimes(1);

    const failed = system.turnInTrophy({
      itemInstanceId: 'trophy.2', tier: 'lord', applyRemove: () => false
    });
    expect(failed.ok).toBe(false);
    expect(system.getAmount()).toBe(10);
  });

  it('出售战旗：换铜钱、独立于献旗记账、幂等', () => {
    const { system } = makeSystem();
    const received = [];
    const applySell = vi.fn(({ value }) => {
      received.push(value);
      return { ok: true };
    });
    const result = system.sellTrophy({
      itemInstanceId: 'trophy.3', tier: 'famous', operationId: 'sell-1', applySell
    });
    expect(result.ok).toBe(true);
    expect(result.copper).toBe(750);
    expect(received).toEqual([750]);
    expect(system.getSoldTrophies()).toHaveLength(1);
    expect(system.getTurnedInTrophies()).toHaveLength(0);

    const replay = system.sellTrophy({
      itemInstanceId: 'trophy.3', tier: 'famous', operationId: 'sell-1', applySell
    });
    expect(replay.idempotent).toBe(true);
    expect(applySell).toHaveBeenCalledTimes(1);
  });

  it('serialize / restore 往返：余额、结算幂等、流水与批次限量保持', () => {
    const { system } = makeSystem();
    system.settleBattleMerit({ battleId: 'b.save', metrics: { kills: { normal: 30 } } });
    system.purchase({ entryId: 'p.ration', quantity: 1, operationId: 'buy-save', applyGrants: () => ({ ok: true }) });
    const snapshot = system.serialize();

    const restored = makeSystem().system;
    expect(restored.restore(snapshot)).toEqual({ ok: true, amount: 20 });
    expect(restored.getAmount()).toBe(20);
    expect(restored.getSettlement('b.save').total).toBe(30);
    expect(restored.purchase({
      entryId: 'p.ration', quantity: 1, operationId: 'buy-save', applyGrants: () => ({ ok: true })
    }).idempotent).toBe(true);
    const replay = restored.settleBattleMerit({
      battleId: 'b.save', metrics: { kills: { normal: 30 } }
    });
    expect(replay.idempotent).toBe(true);
    expect(restored.getAmount()).toBe(20);
    expect(restored.restore(null).code).toBe('invalidSnapshot');
  });
});

describe('MilitaryMeritSystem · 纯函数', () => {
  it('classifyMeritKill：将领/冠军/精兵/普通四级', () => {
    expect(classifyMeritKill({ isCommander: true, tags: ['lord'] })).toEqual({
      tier: 'commander', isCommander: true, commanderTier: 'lord'
    });
    expect(classifyMeritKill({ isChampion: true }).tier).toBe('champion');
    expect(classifyMeritKill({ isElite: true }).tier).toBe('elite');
    expect(classifyMeritKill({}).tier).toBe('normal');
  });

  it('resolveTrophyTier：显式档位优先，其次旗面名启发，缺省 general', () => {
    expect(resolveTrophyTier({ tier: 'famous', customName: '主公的主将大旗' })).toBe('famous');
    expect(resolveTrophyTier({ customName: '曹操的主将大旗' })).toBe('general');
    expect(resolveTrophyTier({ customName: '天子的主将大旗' })).toBe('lord');
  });

  it('formatMeritSettlementText：明细、规模与败退修饰', () => {
    const text = formatMeritSettlementText({
      breakdown: [
        { label: '击杀', subtotal: 160 },
        { label: '先登', subtotal: 0 }
      ],
      total: 160, scale: 1, defeatScale: 0.5
    });
    expect(text).toBe('军功结算：击杀 +160（败退×0.5），合计军功 +160');
    expect(formatMeritSettlementText(null)).toBe('');
  });
});
