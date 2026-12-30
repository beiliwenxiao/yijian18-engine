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
  const bu = { kind: 'bu', shellCapacity: null, _dissolved: false, memberCount: 0, qus: [], center: { x: 0, y: 0 } };
  const qu = { kind: 'qu', shellCapacity: null, _dissolved: false, memberCount: 0, bigs: [], bu, center: { x: 0, y: 0 } };
  bu.qus.push(qu);
  const big = { kind: 'big', shellCapacity: null, _dissolved: false, memberCount: 0, alive: [], squads: [], qu, center: { x: 0, y: 0 } };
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
  // 与 NpcSquadSystem 立壳规则一致：满 100 屯立壳（分母 100），未满只作分组不当壳分母
  if (big.memberCount === 100) big.shellCapacity = 100;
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
  it('层级映射为中文队伍名（伍5×1/什5×2/队50/屯100/曲500/部1000），25 内部块无对外「队」标签', () => {
    expect(FORMATION_TIER_LABELS).toMatchObject({
      '5x1': '伍',
      '5x2': '什',
      team: '队',
      big: '屯',
      qu: '曲',
      bu: '部'
    });
    expect('5x5' in FORMATION_TIER_LABELS).toBe(false);
  });

  it('血条前显示队伍名与存活/容量；阵破追加「· 阵破」', () => {
    const hud = new FormationHud(null);
    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, makePool('5x2', 10, 10), camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('什 10/10');

    const ctxBig = makeCtx();
    hud._drawPoolBadge(ctxBig, makePool('big', 100, 100), camera, 1280, 720);
    expect(ctxBig.texts[0].text).toBe('屯 100/100');

    const ctxBroken = makeCtx();
    hud._drawPoolBadge(ctxBroken, makePool('5x1', 5, 5, { broken: true, breakRatio: 1 }), camera, 1280, 720);
    expect(ctxBroken.texts[0].text).toBe('伍 5/5 · 阵破');
  });

  it('有将领/主将绑定的队伍：队伍名前显示「人名+队伍情况」', () => {
    const hud = new FormationHud(null);
    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, makePool('team', 40, 50, { generalName: '张梁' }), camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('张梁队 40/50');

    const ctxBu = makeCtx();
    hud._drawPoolBadge(ctxBu, makePool('bu', 1000, 1000, { generalName: '张角' }), camera, 1280, 720);
    expect(ctxBu.texts[0].text).toBe('张角部 1000/1000');

    const ctxShi = makeCtx();
    hud._drawPoolBadge(ctxShi, makePool('5x2', 10, 10, { generalName: '张角' }), camera, 1280, 720);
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
    hud._drawPoolBadge(spy, makePool('5x1', 5, 5), camera, 1280, 720);
    hud._drawPoolBadge(spy, makePool('big', 100, 100, { broken: true, breakRatio: 1, generalName: '张梁' }), camera, 1280, 720);
    expect(drawnWidths.length).toBe(2);
    expect(drawnWidths[0]).toBe(68);
    expect(drawnWidths[1]).toBeGreaterThan(68);
  });

  it('人数格条敌我配色（P43）：己方/友方金格（#eab44c），敌方红格（#e2543f），空格暗色', () => {
    const hud = new FormationHud(null);
    const drawLitStyles = pool => {
      const lit = [];
      const ctx = {
        ...makeCtx(),
        fillStyle: '',
        fillRect() { if (this.fillStyle === '#eab44c' || this.fillStyle === '#e2543f') lit.push(this.fillStyle); }
      };
      hud._drawPoolBadge(ctx, pool, camera, 1280, 720);
      return lit;
    };
    // 伍 4/5：己方金格亮 4 格；敌方红格亮 4 格
    const ownLit = drawLitStyles(makePool('5x1', 4, 5, { color: '#55c86a', isFriendly: true }));
    expect(ownLit).toEqual(['#eab44c', '#eab44c', '#eab44c', '#eab44c']);
    const enemyLit = drawLitStyles(makePool('5x1', 4, 5, { color: '#e2543f', isFriendly: false }));
    expect(enemyLit).toEqual(['#e2543f', '#e2543f', '#e2543f', '#e2543f']);
  });
});

describe('FormationHud 主将/将领队伍绑定与头顶血条门控', () => {
  it('主将绑定最近的己方队伍：队伍人数格条冠主将名（分母 50），将领/主将个人血条同时常显', () => {
    expect(FORMATION_TEAM_MIN_3X3).toBe(5);
    const player = makeEntity({ id: 'player', name: '张角', type: 'player', x: 100, y: 100 });
    const enemyCommander = makeEntity({
      id: 'enemy-general', name: '敌将', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const enemySquad = makeSquad({ aliveCount: 10, commander: enemyCommander, center: { x: 120, y: 100 } });
    const friendlySquad = makeSquad({ aliveCount: 25, center: { x: 160, y: 100 } });
    const friendlyTeam = {
      kind: 'team', tier: 'team', capacity: 50, shellCapacity: 50,
      squads: [friendlySquad], memberCount: 25, center: { x: 160, y: 100 },
      _dissolved: false, _formationBreakUntil: 0, _formationBreakValue: 0
    };
    friendlySquad.team = friendlyTeam;
    const system = makeSystem([friendlySquad, enemySquad]);
    const hud = makeHud(system, player);
    hud._collectPools(1000);

    const friendlyPool = hud._pools.find(pool => pool.node === friendlyTeam);
    expect(friendlyPool).toBeTruthy();
    expect(friendlyPool.isMainGeneralTeam).toBe(true);
    expect(friendlyPool.generalName).toBe('张角');
    expect(friendlyPool.tier).toBe('team');
    expect(hud.getGeneralOverheadInfo(player)).toEqual({ hideOwnBar: false, teamLabel: '队' });

    const enemyPool = hud._pools.find(pool => pool.node === enemySquad);
    expect(enemyPool.generalName).toBe('敌将');
    expect(enemyPool.tier).toBe('5x2');
    expect(hud.getGeneralOverheadInfo(enemyCommander)).toEqual({ hideOwnBar: false, teamLabel: '什' });

    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, friendlyPool, camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('张角队 25/50');
  });

  it('少于 5 人按单个算：不画队伍血条，显示主将自身血条（无编制标签）', () => {
    const player = makeEntity({ id: 'player', name: '张角', type: 'player', x: 100, y: 100 });
    const weakSquad = makeSquad({ aliveCount: 4, center: { x: 140, y: 100 } });
    const system = makeSystem([weakSquad]);
    const hud = makeHud(system, player);
    hud._collectPools(2000);

    expect(hud._pools.length).toBe(0);
    expect(hud.getGeneralOverheadInfo(player)).toEqual({ hideOwnBar: false, teamLabel: '' });
  });

  it('主将附近没有己方队伍：显示自身血条（无编制后缀）', () => {
    const player = makeEntity({ id: 'player', name: '张角', type: 'player', x: 0, y: 0 });
    const system = makeSystem([]);
    const hud = makeHud(system, player);
    hud._collectPools(2500);

    expect(hud._pools.length).toBe(0);
    expect(hud.getGeneralOverheadInfo(player)).toEqual({ hideOwnBar: false, teamLabel: '' });
  });

  it('有将领的队壳：显示「将领名+队」且将领自身血条常显；伍壳 4/5 显示伍人数条；无壳散兵只显示自身血条', () => {
    const commander = makeEntity({
      id: 'zhangliang', name: '张梁', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const strongSquad = makeSquad({ aliveCount: 25, commander, center: { x: 600, y: 300 } });
    const teamNode = {
      kind: 'team', tier: 'team', capacity: 50, shellCapacity: 50,
      squads: [strongSquad], memberCount: 25, center: { x: 600, y: 300 },
      _dissolved: false, _formationBreakUntil: 0, _formationBreakValue: 0
    };
    strongSquad.team = teamNode;
    const hud = makeHud(makeSystem([strongSquad]), null);
    hud._collectPools(3000);
    expect(hud._pools.length).toBe(1);
    expect(hud._pools[0].generalName).toBe('张梁');
    expect(hud._pools[0].tier).toBe('team');
    expect(hud.getGeneralOverheadInfo(commander)).toEqual({ hideOwnBar: false, teamLabel: '队' });

    // 伍残壳：伍 4/5 仍保持伍编制人数格条（分母 5），若其中有将领其个人血条也并行常显
    const wuWeakCommander = makeEntity({
      id: 'wuzhang', name: '伍长', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const wuSquad = makeSquad({ aliveCount: 4, commander: wuWeakCommander, center: { x: 620, y: 300 } });
    wuSquad.capacity = 5;
    const wuHud = makeHud(makeSystem([wuSquad]), null);
    wuHud._collectPools(3250);
    expect(wuHud._pools.length).toBe(1);
    expect(wuHud._pools[0].tier).toBe('5x1');
    expect(wuHud._pools[0].capacity).toBe(5);
    expect(wuHud.getGeneralOverheadInfo(wuWeakCommander)).toEqual({ hideOwnBar: false, teamLabel: '伍' });

    // 无壳散兵残块（无 capacity，存活 <5）：不出队伍人数条，将领仅显示自身血条
    const weakCommander = makeEntity({
      id: 'bocai', name: '波才', isBoss: true, faction: 'enemy', factionId: 'han_government'
    });
    const weakSquad = makeSquad({ aliveCount: 4, commander: weakCommander, center: { x: 600, y: 300 } });
    const weakHud = makeHud(makeSystem([weakSquad]), null);
    weakHud._collectPools(3500);
    expect(weakHud._pools.length).toBe(0);
    expect(weakHud.getGeneralOverheadInfo(weakCommander)).toEqual({ hideOwnBar: false, teamLabel: '' });
  });

  it('满编百人屯（100 人）含将领：屯池血条冠将领名，将领自身血条常显', () => {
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
    system.big.memberCount = 100;
    const hud = makeHud(system, null);
    hud._collectPools(4000);

    expect(hud._pools.length).toBe(1);
    expect(hud._pools[0].kind).toBe('big');
    expect(hud._pools[0].generalName).toBe('张梁');
    expect(hud.getGeneralOverheadInfo(commander)).toEqual({ hideOwnBar: false, teamLabel: '屯' });

    const ctx = makeCtx();
    hud._drawPoolBadge(ctx, hud._pools[0], camera, 1280, 720);
    expect(ctx.texts[0].text).toBe('张梁屯 100/100');
  });
});
