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
  BattleReportSystem,
  BATTLE_REPORT_TYPES,
  formatBattleDuration,
  summarizeBattleReport,
  createBattleReportId
} from './BattleReportSystem.js';

function makeStore() {
  const saved = [];
  const store = {
    saved,
    saveReport: vi.fn(async report => {
      saved.push(report);
      return report;
    }),
    getReport: vi.fn(async id => saved.find(report => report.id === id) || null),
    listReports: vi.fn(async () => saved.map(report => ({ ...report })))
  };
  return store;
}

describe('BattleReportSystem · 纯函数', () => {
  it('formatBattleDuration：mm:ss / h:mm:ss', () => {
    expect(formatBattleDuration(0)).toBe('00:00');
    expect(formatBattleDuration(61000)).toBe('01:01');
    expect(formatBattleDuration(3661000)).toBe('1:01:01');
  });

  it('createBattleReportId：稳定拼装 game/player/nonce/seq', () => {
    expect(createBattleReportId({ gameId: 'g', playerId: 'p', sequence: 2, bootNonce: 'n' }))
      .toBe('battle:g:p:n:2');
  });

  it('summarizeBattleReport：去掉 entries 且不修改原对象', () => {
    const report = { id: 'r', outcome: 'draw', entries: [{ order: 0 }] };
    const summary = summarizeBattleReport(report);
    expect(summary.entries).toBeUndefined();
    expect(summary.outcome).toBe('draw');
    expect(report.entries).toHaveLength(1);
    expect(summarizeBattleReport(null)).toBeNull();
  });
});

describe('BattleReportSystem · 战略战报会话', () => {
  it('里程碑去重进 milestones/tags，并累计 meritMetrics（支持档位）', async () => {
    const clock = { now: 1000 };
    const store = makeStore();
    const system = new BattleReportSystem({
      store, gameId: 'g', playerId: 'p', bootNonce: 'n', now: () => clock.now
    });
    const session = system.beginSession({
      type: BATTLE_REPORT_TYPES.strategicSiege,
      gameDay: 4,
      sides: [{ id: 'ally', troopStart: 100 }, { id: 'enemy', troopStart: 80 }]
    });
    expect(session.id).toBe('battle:g:p:n:1');

    system.addMilestone(session.id, { milestone: 'firstLanding', text: '先登' });
    system.addMilestone(session.id, { milestone: 'commanderSlain', metrics: { tier: 'lord' } });
    system.addMilestone(session.id, { milestone: 'bannerCaptured', metrics: { tier: 'famous' } });
    system.addMilestone(session.id, { milestone: 'formationBroken' });
    system.addMilestone(session.id, { milestone: 'largestFormationBroken' });
    // 重复里程碑：milestones/tags 去重，但 merit 计数仍累加
    system.addMilestone(session.id, { milestone: 'formationBroken' });

    clock.now = 66000;
    const report = system.finalizeSession(session.id, { outcome: 'attackerWin' });
    expect(report.id).toBe(session.id);
    expect(report.type).toBe(BATTLE_REPORT_TYPES.strategicSiege);
    expect(report.outcome).toBe('attackerWin');
    expect(report.gameDay).toBe(4);
    expect(report.realDurationMs).toBe(65000);
    expect(report.milestones).toEqual([
      'firstLanding', 'commanderSlain', 'bannerCaptured', 'formationBroken', 'largestFormationBroken'
    ]);
    expect(report.tags).toEqual(expect.arrayContaining(['先登', '斩将', '夺旗', '陷阵', '阵破']));
    expect(report.meritMetrics.firstLanding).toBe(1);
    expect(report.meritMetrics.formationBroken).toBe(2);
    expect(report.meritMetrics.largestFormationBroken).toBe(1);
    expect(report.meritMetrics.commanderSlain).toEqual({ general: 0, famous: 0, lord: 1 });
    expect(report.meritMetrics.bannerCaptured).toEqual({ general: 0, famous: 1, lord: 0 });
    expect(report.entries[0].kind).toBe('start');
    const endEntry = report.entries[report.entries.length - 1];
    expect(endEntry.kind).toBe('end');
    expect(endEntry.tSec).toBe(65);

    await system.flush();
    expect(store.saveReport).toHaveBeenCalledTimes(1);
    expect(store.saved[0].id).toBe(session.id);
    expect(await system.getReport(session.id)).toBeTruthy();
    expect(await system.listReports()).toHaveLength(1);

    // finalize 后会话结束：重复 finalize 返回 null
    expect(system.hasSession(session.id)).toBe(false);
    expect(system.finalizeSession(session.id, {})).toBeNull();
  });

  it('onFinalized 在落库前执行；回调异常隔离不阻断归档', async () => {
    const store = makeStore();
    const system = new BattleReportSystem({ store, bootNonce: 'n', now: () => 5000 });
    const session = system.beginSession({});
    const finalized = [];
    system.setFinalizedListener(report => {
      finalized.push(report.id);
      report.merit = { total: 30 };
    });
    const report = system.finalizeSession(session.id, { outcome: 'victory' });
    expect(finalized).toEqual([session.id]);
    await system.flush();
    expect(store.saved[0].merit).toEqual({ total: 30 });

    const isolated = new BattleReportSystem({ bootNonce: 'n', now: () => 5000 });
    isolated.setFinalizedListener(() => { throw new Error('boom'); });
    const second = isolated.beginSession({ id: 'battle.isolated' });
    let out = null;
    expect(() => { out = isolated.finalizeSession(second.id, { outcome: 'draw' }); }).not.toThrow();
    expect(out?.id).toBe('battle.isolated');
    expect(isolated.getReportRefs()).toContain('battle.isolated');
  });

  it('addCasualties / updateSide 累计伤亡并同步 troopEnd', () => {
    const system = new BattleReportSystem({ now: () => 1000 });
    const session = system.beginSession({
      sides: [{ id: 'ally', troopStart: 100, commanderName: '无名' }]
    });
    expect(system.addCasualties(session.id, 'ally', 30)).toBe(30);
    const side = system.updateSide(session.id, 0, { commanderName: '张角' });
    expect(side.commanderName).toBe('张角');
    expect(side.troopEnd).toBe(70);
    expect(system.addCasualties(session.id, 'missing', 10)).toBe(0);
  });
});

describe('BattleReportSystem · 即时战报', () => {
  it('noteRealtimeKill 分档累计，将领与友军不计数；finalizeRealtime 后换代次', () => {
    const clock = { now: 10000 };
    const system = new BattleReportSystem({ gameId: 'g', bootNonce: 'n', now: () => clock.now });
    const sessionId = system.getRealtimeSessionId('S02');

    expect(system.noteRealtimeKill('S02', { tier: 'elite' })).toBe(sessionId);
    system.noteRealtimeKill('S02', { tier: 'normal' });
    system.noteRealtimeKill('S02', { tier: 'champion' });
    expect(system.noteRealtimeKill('S02', { tier: 'commander' })).toBeNull();
    expect(system.noteRealtimeKill('S02', { tier: 'normal', enemy: false })).toBeNull();

    const report = system.finalizeRealtime('S02', { outcome: 'victory' });
    expect(report.id).toBe(sessionId);
    expect(report.type).toBe(BATTLE_REPORT_TYPES.realtimeBattle);
    expect(report.tags).toEqual(expect.arrayContaining(['realtime', 'S02']));
    expect(report.meritMetrics.kills).toEqual({ normal: 1, elite: 1, champion: 1 });

    const nextId = system.getRealtimeSessionId('S02');
    expect(nextId).not.toBe(sessionId);
    expect(system.finalizeRealtime('S02', { outcome: 'draw' })).toBeNull();

    system.noteRealtimeEvent('S02', {
      milestone: 'commanderSlain',
      metrics: { tier: 'general' },
      sideKey: 'enemy',
      casualties: 5
    });
    const nextSession = system.getSession(nextId);
    expect(nextSession).toBeTruthy();
    expect(nextSession.merit.commanderSlain.general).toBe(1);
    expect(nextSession.sides.find(side => side.id === 'enemy').casualties).toBe(5);
    expect(nextSession.milestones).toContain('commanderSlain');
  });

  it('isPeriodDue 按 periodMs 判定周期摘要', () => {
    const system = new BattleReportSystem({ now: () => 1000, periodMs: 60000 });
    const session = system.beginSession({ startedAt: 1000 });
    expect(system.isPeriodDue(session.id, 2000)).toBe(false);
    expect(system.isPeriodDue(session.id, 61000)).toBe(true);
    expect(system.isPeriodDue('missing', 61000)).toBe(false);
  });
});

describe('BattleReportSystem · 引用与落库容错', () => {
  it('reportRefs 去重保留；存储写入失败不阻断 finalize', async () => {
    const failingStore = {
      saveReport: vi.fn(async () => { throw new Error('disk full'); })
    };
    const system = new BattleReportSystem({ store: failingStore, bootNonce: 'n', now: () => 1000 });
    const session = system.beginSession({});
    const report = system.finalizeSession(session.id, { outcome: 'draw' });
    expect(report?.id).toBe(session.id);
    expect(system.getReportRefs()).toContain(session.id);
    await expect(system.flush()).resolves.toBeUndefined();

    const other = new BattleReportSystem();
    other.restoreReportRefs(['a', 'b', 'a', ' ', 'c']);
    expect(other.getReportRefs()).toEqual(['a', 'b', 'c']);
  });

  it('无 store 时 finalize 仍生成战报并触发 onSaved', () => {
    const onSaved = vi.fn();
    const system = new BattleReportSystem({ bootNonce: 'n', now: () => 1000, onSaved });
    const session = system.beginSession({ id: 'battle.no-store' });
    const report = system.finalizeSession(session.id, { outcome: 'draw', summary: '收尾' });
    expect(report.summary).toBe('收尾');
    expect(onSaved).toHaveBeenCalledWith(report);
  });
});
