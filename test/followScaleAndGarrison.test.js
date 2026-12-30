import { describe, it, expect } from 'vitest';
import {
  FOLLOW_SCALE_DEFS,
  normalizeFollowScale,
  resolveTargetFollowCount,
  apportionRoster
} from '../src/systems/FollowScaleSystem.js';
import { FoodLedgerSystem } from '../src/systems/FoodLedgerSystem.js';
import { NpcSquadSystem } from '../src/systems/NpcSquadSystem.js';

describe('FollowScale 随行规模档位（新军制 5/10/50/100/500/1000）', () => {
  it('菜单 7 档顺序、名称与人数：全军（默认）/ 1伍 / 1什 / 1队 / 1屯 / 1曲 / 1部', () => {
    expect(FOLLOW_SCALE_DEFS.map(d => d.label)).toEqual(['全军', '1伍', '1什', '1队', '1屯', '1曲', '1部']);
    expect(FOLLOW_SCALE_DEFS.map(d => d.size)).toEqual([null, 5, 10, 50, 100, 500, 1000]);
    expect(normalizeFollowScale('bad-key')).toBe('all');
    expect(normalizeFollowScale('tun')).toBe('tun');

    // 伍/什/队 <100 小股自由；屯/曲/部 ≥100 大军档
    expect(resolveTargetFollowCount('dui', 300)).toBe(50);
    expect(resolveTargetFollowCount('tun', 300)).toBe(100);
    // 本地兵员不足档位时不凭空补兵
    expect(resolveTargetFollowCount('bu', 80)).toBe(80);
    expect(resolveTargetFollowCount('all', 260)).toBe(260);
  });

  it('apportionRoster 按原编制比例抽取且整数和严格等于目标、不超库存', () => {
    const taken = apportionRoster({ melee: 60, archer: 40 }, 25);
    const sum = Object.values(taken).reduce((a, b) => a + b, 0);
    expect(sum).toBe(25);
    expect(taken.melee + taken.archer).toBe(25);
    expect(apportionRoster({}, 5)).toEqual({ melee: 5 });
  });
});

describe('留守兵严格断粮规则（不搞留守免饿）', () => {
  it('粮仓有粮时正常从粮仓扣粮、不减兵；切出切回不增兵不回士气', () => {
    const ledger = new FoodLedgerSystem({ getDay: () => 1 });
    ledger.registerGranary({ granaryId: 'g.h2', campId: 'h2', level: 1, food: 100 });
    ledger.addToPlayerGarrison('h2', 'camp', 100, { melee: 100 }, 80);

    const d1 = ledger.settleDay({ day: 1 });
    const g1 = d1.campGarrisons.find(x => x.hostId === 'h2');
    expect(g1.paid).toBe(10); // 100 人日耗 10 斗
    expect(g1.shortfall).toBe(0);
    expect(g1.lost).toBe(0);
    expect(g1.count).toBe(100);
    expect(ledger.getHostGranaryStats('h2').food).toBe(90); // 粮仓镜像同步为 90

    // 调出再调入：人数严格守恒，不回血不加人
    const take = ledger.takeFromPlayerGarrison('h2', 40);
    expect(take.removed).toBe(40);
    ledger.addToPlayerGarrison('h2', 'camp', take.removed, take.roster, 80);
    expect(ledger.getPlayerGarrison('h2').count).toBe(100);
  });

  it('粮仓空了严格按军团同一断粮规则：前 3 日只掉士气不减员，第 4 日按同一公式逃散并入散兵池', () => {
    const ledger = new FoodLedgerSystem({ getDay: () => 1 });
    ledger.registerGranary({ granaryId: 'g.h1', campId: 'h1', level: 1, food: 0 });
    ledger.addToPlayerGarrison('h1', 'camp', 200, { melee: 200 }, 80);

    const d1 = ledger.settleDay({ day: 1 });
    expect(d1.campGarrisons[0].lost).toBe(0);
    expect(d1.campGarrisons[0].morale).toBe(72); // 80 - 8

    const d2 = ledger.settleDay({ day: 2 });
    expect(d2.campGarrisons[0].lost).toBe(0);
    const d3 = ledger.settleDay({ day: 3 });
    expect(d3.campGarrisons[0].lost).toBe(0);
    expect(d3.campGarrisons[0].morale).toBe(56);

    // 第 4 天：shortDays=4 > startDay(3)，morale -15 → 41；rate = 0.02 + 0.015×(4-3) = 0.035 → floor(200×0.035)=7 人逃散
    const d4 = ledger.settleDay({ day: 4 });
    expect(d4.campGarrisons[0].lost).toBe(7);
    expect(d4.campGarrisons[0].count).toBe(193);
    expect(d4.campGarrisons[0].morale).toBe(41);
    expect(ledger.scatteredPool.some(s => s.armyId === 'garrison:h1' && s.count === 7)).toBe(true);

    // 序列化恢复后保留留守人数、士气与短粮天数，绝不重置
    const snap = ledger.serialize();
    const restored = new FoodLedgerSystem({ getDay: () => 1 });
    restored.restore(snap);
    const rg = restored.getPlayerGarrison('h1');
    expect(rg.count).toBe(193);
    expect(rg.morale).toBe(41);
    expect(rg.shortDays).toBe(4);
  });
});

describe('新军制战斗方阵队形（伍5×1 / 什5×2 / 内部5×5块 / 少于5人单个）', () => {
  function makeSoldier(id) {
    return {
      id: `s${id}`,
      type: 'enemy',
      factionId: 'yellow_turban',
      getComponent: key => {
        if (key === 'transform') return { position: { x: id * 10, y: 0 } };
        if (key === 'squadMember') return { unitClass: 'melee' };
        if (key === 'combat') return { attackRange: 30 };
        return null;
      }
    };
  }

  it('伍 5×1 一排五列、什 5×2 五列两排、内部块 5×5 五列五排；40 人队内部 25+15，少于 5 人单个', () => {
    const wuSys = new NpcSquadSystem();
    wuSys.sync(Array.from({ length: 5 }, (_, i) => makeSoldier(i)));
    const wuSquad = wuSys.squads().find(s => s.aliveCount === 5);
    expect(wuSquad.capacity).toBe(5);
    // 伍长领队 + 4 名士兵共 5 人全部一排（y 坐标相同）
    const wuOffsets = wuSquad.alive.map(e => e.npcSlotOffset);
    expect(wuOffsets.every(o => o.y === wuOffsets[0].y)).toBe(true);
    const xs = wuOffsets.map(o => o.x).sort((a, b) => a - b);
    expect(xs).toEqual([-128, -64, 0, 64, 128]); // 5 人并排

    const shiSys = new NpcSquadSystem();
    shiSys.sync(Array.from({ length: 10 }, (_, i) => makeSoldier(i)));
    const shiSquad = shiSys.squads().find(s => s.aliveCount === 10);
    expect(shiSquad.capacity).toBe(10);
    const shiRows = new Set(shiSquad.alive.map(e => e.npcSlotOffset.y));
    expect(shiRows.size).toBe(2); // 5×2 两排

    // 40 人小队对外是一个队壳（分母 50），内部两个 5×5 块装 25 + 15 人；4 人队伍按单个算
    const sys = new NpcSquadSystem();
    const soldiers = Array.from({ length: 40 }, (_, i) => makeSoldier(i));
    sys.sync(soldiers);
    const internal = sys.squads().filter(s => s.aliveCount > 0);
    expect(internal.map(s => s.aliveCount).sort((a, b) => a - b)).toEqual([15, 25]);
    expect(internal.every(s => s._internalBlock === true && s.capacity === 25)).toBe(true);
    const block25 = internal.find(s => s.aliveCount === 25);
    expect(new Set(block25.alive.map(e => e.npcSlotOffset.y)).size).toBe(5);
    expect(new Set(block25.alive.map(e => e.npcSlotOffset.x)).size).toBe(5);

    const fours = Array.from({ length: 4 }, (_, i) => makeSoldier(200 + i));
    const fourSys = new NpcSquadSystem();
    fourSys.sync(fours);
    expect(fours.filter(e => !e.npcSquad)).toHaveLength(4);
  });
});
