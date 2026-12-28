/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect } from 'vitest';
import {
  FormationHud,
  FORMATION_TIER_LABELS,
  FORMATION_TEAM_MIN_3X3
} from './FormationHud.js';

function makeCtx() {
  const texts = [];
  const ctx = {
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    texts,
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillRect() {},
    measureText(text) { return { width: String(text).length * 10 }; },
    fillText(text, x, y) { texts.push({ text, x, y }); }
  };
  return ctx;
}

const camera = { worldToScreen: (x, y) => ({ x, y }) };

function makePool(tier, aliveCount, capacity, overrides = {}) {
  return {
    tier,
    capacity,
    aliveCount,
    node: { center: { x: 300, y: 300 } },
    hp: { aliveCount, ratio: 0.8, maxHp: 100, hp: 80 },
    color: '#55c86a',
    broken: false,
    breakRatio: 0,
    ...overrides
  };
}

let entitySeq = 0;
let squadSeq = 0;

function makeEntity({
  id, name, type = 'enemy', faction = 'ally', factionId = 'yellow_turban',
  isBoss = false, x = 0, y = 0, hp = 100, maxHp = 100
} = {}) {
  const entityName = name || id || `entity-${++entitySeq}`;
  const entity = {
    id: id || entityName,
    name: entityName,
    type,
    faction,
    factionId,
    isBoss,
    isDead: false,
    isDying: false,
    tags: [],
    getComponent(key) {
      if (key === 'name') return { name: entityName };
      if (key === 'transform') return { position: { x, y } };
      if (key === 'stats') return { hp, maxHp };
      return null;
    }
  };
  return entity;
}

function makeSquad({ aliveCount = 0, commander = null, center = { x: 0, y: 0 } } = {}) {
  const alive = [];
  const count = Math.max(aliveCount, commander ? 1 : 0);
  for (let index = 0; index < count; index += 1) {
    if (index === 0 && commander) {
      alive.push(commander);
      continue;
    }
    alive.push(makeEntity({
      id: `soldier-${++entitySeq}`,
      name: '士兵',
      faction: commander ? commander.faction : 'ally',
      factionId: commander ? commander.factionId : 'yellow_turban'
    }));
  }
  return {
    id: `squad-${++squadSeq}`,
    aliveCount: alive.length,
    alive,
    center,
    commander,
    flagBearer: null,
    flagBearerKilled: false,
    _formationBreakUntil: 0,
    _formationBreakValue: 0
  };
}

function makeSystem(squads) {
  const bu = { memberCount: 0, qus: [], center: { x: 0, y: 0 } };
  const qu = { memberCount: 0, bigs: [], bu, center: { x: 0, y: 0 } };
  bu.qus.push(qu);
  const big = { memberCount: 0, alive: [], squads: [], qu, center: { x: 0, y: 0 } };
  qu.bigs.push(big);
  let sumX = 0;
  let sumY = 0;
  for (const squad of squads) {
    big.alive.push(squad);
    big.squads.push(squad);
    squad.big = big;
    big.memberCount += squad.aliveCount;
    qu.memberCount += squad.aliveCount;
    bu.memberCount += squad.aliveCount;
    sumX += squad.center.x;
    sumY += squad.center.y;
  }
  if (squads.length > 0) {
    const average = { x: sumX / squads.length, y: sumY / squads.length };
    big.center = average;
    qu.center = average;
    bu.center = average;
  }
  return {
    squads: () => squads,
    buGroups: () => [bu],
    bu,
    qu,
    big
  };
}

function makeHud(system, player = null) {
  const scene = { npcSquadSystem: system, playerEntity: player };
  return new FormationHud(scene);
}

describe('FormationHud 军阵血条队伍名', () => {
  it('层级映射为中文队伍名（伍/什/队/曲/部；百人队统一为队）', () => {
    expect(FORMATION_TIER_LABELS).toMatchObject({
      '3x3': '伍',
      '3x3+1': '什',
      '4x4': '队',
      '5x5': '队',
      big: '队',
      qu: '曲',
      bu: '部'
    });
  });

  it('血条前显示队伍名与存活/容量；阵破追加「· 阵破」', () => {
    const hud = new FormationHud(null);
    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, makePool('5x5', 20, 25), camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('队 20/25');

    const ctxBig = makeCtx();
    hud._drawPoolBadge(ctxBig, makePool('big', 100, 100), camera, 1280, 720);
    expect(ctxBig.texts[0].text).toBe('队 100/100');

    const ctxBroken = makeCtx();
    hud._drawPoolBadge(ctxBroken, makePool('3x3', 7, 9, { broken: true, breakRatio: 1 }), camera, 1280, 720);
    expect(ctxBroken.texts[0].text).toBe('伍 7/9 · 阵破');
  });

  it('有将领/主将绑定的队伍：队伍名前显示「人名+队伍情况」', () => {
    const hud = new FormationHud(null);
    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, makePool('5x5', 25, 25, { generalName: '张梁' }), camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('张梁队 25/25');

    const ctxBu = makeCtx();
    hud._drawPoolBadge(ctxBu, makePool('bu', 1000, 1000, { generalName: '张角' }), camera, 1280, 720);
    expect(ctxBu.texts[0].text).toBe('张角部 1000/1000');

    const ctxShi = makeCtx();
    hud._drawPoolBadge(ctxShi, makePool('3x3+1', 10, 10, { generalName: '张角' }), camera, 1280, 720);
    expect(ctxShi.texts[0].text).toBe('张角什 10/10');
  });

  it('文本变长时底板按文字宽度自适应展开，且不自适应到小于基准宽', () => {
    const hud = new FormationHud(null);
    const drawnWidths = [];
    const spy = {
      ...makeCtx(),
      quadraticCurveTo() {}
    };
    const originalRoundRect = hud._roundRect.bind(hud);
    hud._roundRect = (c, x, y, w, h, r) => {
      drawnWidths.push(w);
      return originalRoundRect(c, x, y, w, h, r);
    };
    // 短文本「伍 5/9」：保持原基准 68 宽
    hud._drawPoolBadge(spy, makePool('3x3', 5, 9), camera, 1280, 720);
    // 长文本「张梁队 100/100 · 阵破」：宽于 68，底板展开
    hud._drawPoolBadge(spy, makePool('big', 100, 100, { broken: true, breakRatio: 1, generalName: '张梁' }), camera, 1280, 720);
    expect(drawnWidths.length).toBe(2);
    expect(drawnWidths[0]).toBe(68);
    expect(drawnWidths[1]).toBeGreaterThan(68);
  });
});

describe('FormationHud 主将/将领队伍绑定与头顶血条门控', () => {
  it('主将绑定最近的己方队伍（≥3×3）：队伍血条冠主将名，隐藏主将自身血条', () => {
    expect(FORMATION_TEAM_MIN_3X3).toBe(9);
    const player = makeEntity({ id: 'player', name: '张角', type: 'player', x: 100, y: 100 });
    const enemyCommander = makeEntity({
      id: 'enemy-general', name: '敌将', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const enemySquad = makeSquad({ aliveCount: 10, commander: enemyCommander, center: { x: 120, y: 100 } });
    const friendlySquad = makeSquad({ aliveCount: 12, center: { x: 160, y: 100 } });
    const system = makeSystem([friendlySquad, enemySquad]);
    const hud = makeHud(system, player);
    hud._collectPools(1000);

    const friendlyPool = hud._pools.find(pool => pool.node === friendlySquad);
    expect(friendlyPool).toBeTruthy();
    expect(friendlyPool.isMainGeneralTeam).toBe(true);
    expect(friendlyPool.generalName).toBe('张角');
    expect(friendlyPool.tier).toBe('4x4');
    expect(hud.getGeneralOverheadInfo(player)).toEqual({ hideOwnBar: false, teamLabel: '队' });

    // 敌军将领队伍仍冠队伍编制名，但将领自身血条按常显口径不隐藏（10 人 = 3×3+1 什）
    const enemyPool = hud._pools.find(pool => pool.node === enemySquad);
    expect(enemyPool.generalName).toBe('敌将');
    expect(enemyPool.tier).toBe('3x3+1');
    expect(hud.getGeneralOverheadInfo(enemyCommander)).toEqual({ hideOwnBar: false, teamLabel: '什' });

    // 主将绑定队伍血条：张角队 12/16
    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, friendlyPool, camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('张角队 12/16');
  });

  it('主将队伍无法组成 3×3（<9 人）：不画队伍血条，改显主将自身血条并标「人名+伍」', () => {
    const player = makeEntity({ id: 'player', name: '张角', type: 'player', x: 100, y: 100 });
    const weakSquad = makeSquad({ aliveCount: 7, center: { x: 140, y: 100 } });
    const system = makeSystem([weakSquad]);
    const hud = makeHud(system, player);
    hud._collectPools(2000);

    expect(hud._pools.length).toBe(0); // 主将绑定队伍 <9 人：队伍血条让位给自身血条
    expect(hud.getGeneralOverheadInfo(player)).toEqual({ hideOwnBar: false, teamLabel: '伍' });
  });

  it('主将附近没有己方队伍：显示自身血条（无编制后缀）', () => {
    const player = makeEntity({ id: 'player', name: '张角', type: 'player', x: 0, y: 0 });
    const system = makeSystem([]);
    const hud = makeHud(system, player);
    hud._collectPools(2500);

    expect(hud._pools.length).toBe(0);
    expect(hud.getGeneralOverheadInfo(player)).toEqual({ hideOwnBar: false, teamLabel: '' });
  });

  it('有将领的队伍：满 5×5 显示「将领名+队」且将领自身血条常显；不足 3×3 时同样显示自身血条', () => {
    const commander = makeEntity({
      id: 'zhangliang', name: '张梁', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const strongSquad = makeSquad({ aliveCount: 25, commander, center: { x: 600, y: 300 } });
    const hud = makeHud(makeSystem([strongSquad]), null);
    hud._collectPools(3000);
    expect(hud._pools.length).toBe(1);
    expect(hud._pools[0].generalName).toBe('张梁');
    expect(hud._pools[0].tier).toBe('5x5');
    expect(hud.getGeneralOverheadInfo(commander)).toEqual({ hideOwnBar: false, teamLabel: '队' });

    const weakCommander = makeEntity({
      id: 'bocai', name: '波才', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const weakSquad = makeSquad({ aliveCount: 7, commander: weakCommander, center: { x: 600, y: 300 } });
    const weakHud = makeHud(makeSystem([weakSquad]), null);
    weakHud._collectPools(3500);
    expect(weakHud._pools.length).toBe(0);
    expect(weakHud.getGeneralOverheadInfo(weakCommander)).toEqual({ hideOwnBar: false, teamLabel: '伍' });
  });

  it('满编百人大队（现称队）含将领：高层队伍血条冠将领名，将领自身血条常显', () => {
    const commander = makeEntity({
      id: 'zhangliang', name: '张梁', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const squads = [
      makeSquad({ aliveCount: 25, commander, center: { x: 600, y: 300 } }),
      makeSquad({ aliveCount: 25, center: { x: 660, y: 300 } }),
      makeSquad({ aliveCount: 25, center: { x: 720, y: 300 } }),
      makeSquad({ aliveCount: 25, center: { x: 780, y: 300 } })
    ];
    const system = makeSystem(squads);
    system.big.memberCount = 100; // 满编百人大队 → 解析为 big 池
    const hud = makeHud(system, null);
    hud._collectPools(4000);

    expect(hud._pools.length).toBe(1);
    expect(hud._pools[0].kind).toBe('big');
    expect(hud._pools[0].generalName).toBe('张梁');
    expect(hud.getGeneralOverheadInfo(commander)).toEqual({ hideOwnBar: false, teamLabel: '队' });

    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, hud._pools[0], camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('张梁队 100/100');
  });
});
