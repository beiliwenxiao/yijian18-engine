import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PLAYER_RANK_LADDER_IDS, resolveNextPlayerRank } from '../example/sanguo_zhangjiao/systems/BuildingNpcFlow.js';
import { NpcSquadSystem } from '../src/systems/NpcSquadSystem.js';
import { resolveFormationPool, getFormationPoolMembers, accumulateFormationBreak } from '../src/systems/FormationPool.js';
import {
  FormationHud,
  SQUAD_BAR_GOLD,
  SQUAD_BAR_OWN_GOLD,
  SQUAD_BAR_ENEMY_RED,
  resolveSquadBarSegmentCount
} from '../src/ui/FormationHud.js';

describe('P40 玩家官职严格晋升序列（伍长→什长→都伯→屯长→军侯→校尉）', () => {
  const rankDb = [
    { id: 'rank.wusheng', title: '白身', value: 0 },
    { id: 'rank.wuzhang', title: '伍长', value: 5 },
    { id: 'rank.shizhang', title: '什长', value: 10 },
    { id: 'rank.dubo', title: '都伯', value: 15 },
    { id: 'rank.dubob', title: '队率', value: 15 },
    { id: 'rank.tunzhang', title: '屯长', value: 20 },
    { id: 'rank.junhou', title: '军侯', value: 25 },
    { id: 'rank.quzhang', title: '曲长', value: 30 },      // 不在晋升白名单内
    { id: 'rank.jiangjun', title: '将军', value: 32 },     // 不在晋升白名单内
    { id: 'rank.xiaowei', title: '校尉', value: 35 },
    { id: 'rank.zhonglangjiang', title: '中郎将', value: 40 },
    { id: 'rank.yamenjiang', title: '牙门将', value: 45 },
    { id: 'rank.pianjiangjun', title: '偏将军', value: 50 },
    { id: 'rank.pijiangjun', title: '裨将军', value: 55 },
    { id: 'rank.zaohao', title: '杂号将军', value: 60 },
    { id: 'rank.sian', title: '四安将军', value: 65 },
    { id: 'rank.sizhen', title: '四镇将军', value: 70 },
    { id: 'rank.sizheng', title: '四征将军', value: 75 },
    { id: 'rank.sifang', title: '四方将军', value: 80 },
    { id: 'rank.weijiangjun', title: '卫将军', value: 85 },
    { id: 'rank.cheqi', title: '车骑将军', value: 90 },
    { id: 'rank.piaoqi', title: '骠骑将军', value: 95 },
    { id: 'rank.dajiangjun', title: '大将军', value: 100 }
  ];
  const byId = new Map(rankDb.map(r => [r.id, r]));
  const ladder = PLAYER_RANK_LADDER_IDS.map(id => byId.get(id)).filter(Boolean);

  it('正式序列严格跳过曲长(30)与将军(32)，大将军封顶无下级', () => {
    expect(PLAYER_RANK_LADDER_IDS).not.toContain('rank.quzhang');
    expect(PLAYER_RANK_LADDER_IDS).not.toContain('rank.jiangjun');

    const chain = [];
    let cur = ladder[0]; // 白身
    while (cur) {
      chain.push(cur.title);
      cur = resolveNextPlayerRank(ladder, cur.id, cur.value);
    }
    expect(chain.slice(0, 8)).toEqual(['白身', '伍长', '什长', '都伯', '屯长', '军侯', '校尉', '中郎将']);
    expect(chain[chain.length - 1]).toBe('大将军');
    expect(chain).not.toContain('曲长');
    expect(chain).not.toContain('将军'); // 特授将军不在常规阶梯链里
  });

  it('剧情特授统一改为约定序列官职（S02 起事授校尉35），保留军侯25→校尉35跳幅', () => {
    expect(resolveNextPlayerRank(ladder, 'rank.jiangjun', 32)?.title).toBe('校尉');
    expect(resolveNextPlayerRank(ladder, 'rank.quzhang', 30)?.title).toBe('校尉');
    // 军侯(25) 的下一级直接是校尉(35)（+500 统兵跳幅为初级→高级将领刻意差异）
    expect(resolveNextPlayerRank(ladder, 'rank.junhou', 25)?.title).toBe('校尉');

    const commands = JSON.parse(readFileSync(new URL('../example/sanguo_zhangjiao/project/commands.json', import.meta.url), 'utf8'));
    const list = Array.isArray(commands) ? commands : (commands.commands || []);
    const revolt = list.find(c => c.id === 'story.s02.revolt.confirmed');
    const rankWrite = revolt?.transaction?.writes?.find(w => w.path === 'playerRank');
    expect(rankWrite?.value).toEqual({ rankId: 'rank.xiaowei', title: '校尉', value: 35 });
    expect(PLAYER_RANK_LADDER_IDS).toContain(rankWrite.value.rankId);
  });
});

describe('50 人队壳与人数壳格条血条（P42：25 仅内部块，可见壳只有部/曲/屯/队/什/伍）', () => {
  function createMockEntity(id) {
    const components = {
      transform: { position: { x: id * 20, y: 0 } },
      stats: { hp: 100, maxHp: 100 },
      squadMember: { unitClass: 'melee' },
      combat: { attackRange: 30 }
    };
    return { id: `e${id}`, type: 'enemy', getComponent: n => components[n] || null };
  }

  function spawn(count) {
    const system = new NpcSquadSystem();
    const entities = Array.from({ length: count }, (_, i) => createMockEntity(i));
    system.sync(entities);
    return { system, entities };
  }

  it('玩家看到的队只有 50 分母：40 人也是队 40/50（内部 25+15/25）；75 人 = 队 50/50 + 队 25/50；100 人为屯壳', () => {
    // 40 人 → 队 40/50，内部块为 25 人与 15 人（内部块容量 25，标记 _internalBlock）
    const s40 = spawn(40);
    const p40 = resolveFormationPool(s40.entities[0]);
    expect(p40.kind).toBe('team');
    expect(p40.capacity).toBe(50);
    expect(p40.aliveCount).toBe(40);
    const blocks40 = s40.system.squads().filter(s => s.aliveCount > 0);
    expect(blocks40.map(s => s.aliveCount).sort((a, b) => a - b)).toEqual([15, 25]);
    expect(blocks40.every(s => s._internalBlock === true && s.capacity === 25)).toBe(true);

    // 75 人 → 第1个 50 人队壳 + 第2个 25 人队壳，对外两个都是分母 50 的「队」
    const s75 = spawn(75);
    const pFirst = resolveFormationPool(s75.entities[0]);
    expect(pFirst.kind).toBe('team');
    expect(pFirst.capacity).toBe(50);
    expect(getFormationPoolMembers(pFirst)).toHaveLength(50);
    const pSecond = resolveFormationPool(s75.entities[60]);
    expect(pSecond.kind).toBe('team');
    expect(pSecond.capacity).toBe(50);
    expect(pSecond.aliveCount).toBe(25);

    // 100 人满屯优先解析为屯(big=100)壳
    const s100 = spawn(100);
    const p100 = resolveFormationPool(s100.entities[0]);
    expect(p100.kind).toBe('big');
    expect(p100.capacity).toBe(100);
  });

  it('50 人 team 壳阵破重切 5 个 10 人什壳且不合回（不产出 25 人队）；人数格条默认金色分段写「队 存活/50」', () => {
    const { entities } = spawn(50);
    const tp = resolveFormationPool(entities[0], 1000);
    expect(tp.kind).toBe('team');
    accumulateFormationBreak(tp.node, 100, 1000, 8000);
    expect(tp.node._dissolved).toBe(true);
    const fb = resolveFormationPool(entities[0], 1001);
    expect(fb.kind).toBe('squad');
    expect(fb.tier).toBe('5x2');
    expect(fb.capacity).toBe(10);
    expect(resolveFormationPool(entities[0], 9001).kind).toBe('squad');

    expect(SQUAD_BAR_GOLD).toBe(true);
    expect(resolveSquadBarSegmentCount(5)).toBe(5);
    expect(resolveSquadBarSegmentCount(10)).toBe(10);
    expect(resolveSquadBarSegmentCount(25)).toBe(5);
    expect(resolveSquadBarSegmentCount(50)).toBe(10);
    expect(resolveSquadBarSegmentCount(100)).toBe(10);

    const hud = new FormationHud(null);
    const camera = { worldToScreen: (x, y) => ({ x, y }) };
    const drawBadge = pool => {
      const texts = [];
      const rects = [];
      const ctx = {
        fillStyle: '',
        save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {},
        fillRect(x, y, w, h) { rects.push({ style: ctx.fillStyle, x, y, w, h }); },
        measureText: t => ({ width: String(t).length * 10 }),
        fillText: t => texts.push(t)
      };
      hud._drawPoolBadge(ctx, pool, camera, 1280, 720);
      return { texts, rects };
    };

    // 自身/友方军队：金色人数格（45/50 → 10 格亮 9 格金色）
    const own = drawBadge({
      kind: 'team', tier: 'team', capacity: 50, aliveCount: 45,
      node: { center: { x: 100, y: 100 } },
      hp: { aliveCount: 45, maxHp: 5000, hp: 4500 },
      color: '#55c86a', isFriendly: true,
      generalName: '', broken: false, breakRatio: 0
    });
    expect(own.texts[0]).toBe('队 45/50');
    expect(own.rects.filter(r => r.style === SQUAD_BAR_OWN_GOLD)).toHaveLength(9);
    expect(SQUAD_BAR_OWN_GOLD).toBe('#eab44c');

    // 敌方军队：朱红色人数格（同样分段格条形状区分个人血条，用红色区分敌我；敌方文字仍红）
    const enemy = drawBadge({
      kind: 'team', tier: 'team', capacity: 50, aliveCount: 45,
      node: { center: { x: 100, y: 100 } },
      hp: { aliveCount: 45, maxHp: 5000, hp: 4500 },
      color: '#e2543f', isFriendly: false,
      generalName: '', broken: false, breakRatio: 0
    });
    expect(enemy.texts[0]).toBe('队 45/50');
    expect(enemy.rects.filter(r => r.style === SQUAD_BAR_ENEMY_RED)).toHaveLength(9);
    expect(SQUAD_BAR_ENEMY_RED).toBe('#e2543f');
  });

  it('用户拍板链条落地：队 45/50 → 队 11/50 → 破后什 10/10 → 什 6/10 → 破后伍 5/5 → 伍 4/5、伍 2/5（伍破阵不拆）→ 2/5 变 1/5 伍破为 1 人', () => {
    const { system, entities } = spawn(50);
    const hud = new FormationHud({ npcSquadSystem: system, playerEntity: null });
    const killFromTail = targetAlive => {
      const alive = entities.filter(e => !e.isDead);
      for (let i = targetAlive; i < alive.length; i += 1) alive[i].isDead = true;
      system.sync(entities);
    };

    killFromTail(45);
    let pool = resolveFormationPool(entities[0]);
    expect([pool.kind, pool.capacity, pool.aliveCount]).toEqual(['team', 50, 45]);
    hud._collectPools(1000);
    expect(hud._pools.length).toBe(1);
    expect(hud._pools[0].aliveCount).toBe(45);

    killFromTail(11);
    pool = resolveFormationPool(entities[0]);
    expect([pool.kind, pool.capacity, pool.aliveCount]).toEqual(['team', 50, 11]);
    hud._collectPools(1200);
    expect(hud._pools.length).toBe(1);

    // 队 11/50 阵破 → 10 人什块（什 10/10）+ 1 名散兵（单人血条）
    accumulateFormationBreak(pool.node, 100, 1000, 8000);
    pool = resolveFormationPool(entities[0]);
    expect([pool.kind, pool.tier, pool.capacity, pool.aliveCount]).toEqual(['squad', '5x2', 10, 10]);
    expect(entities[10].npcSquad).toBeNull();
    expect(resolveFormationPool(entities[10])).toBeNull();
    hud._collectPools(1400);
    expect(hud._pools.length).toBe(1);
    expect(hud._pools[0].tier).toBe('5x2');

    // 什 6/10（未破保持分母 10）→ 破后伍 5/5
    killFromTail(6);
    pool = resolveFormationPool(entities[0]);
    expect([pool.tier, pool.capacity, pool.aliveCount]).toEqual(['5x2', 10, 6]);
    accumulateFormationBreak(pool.node, 100, 2000, 8000);
    pool = resolveFormationPool(entities[0]);
    expect([pool.tier, pool.capacity, pool.aliveCount]).toEqual(['5x1', 5, 5]);

    // 伍壳破阵值满值：只进入阵破状态，伍编制不拆散（不会一下蹦出 5 个单人血条）
    const wuNode = pool.node;
    expect(accumulateFormationBreak(wuNode, 100, 2000, 8000).brokeNow).toBe(true);
    expect(wuNode._dissolved).toBe(false);
    const brokenWuPool = resolveFormationPool(entities[0], 2001);
    expect([brokenWuPool.tier, brokenWuPool.capacity, brokenWuPool.aliveCount]).toEqual(['5x1', 5, 5]);

    // 伍残壳不换壳：伍 4/5 → 伍 2/5 仍然是伍
    entities[4].isDead = true;
    system.sync(entities);
    pool = resolveFormationPool(entities[0]);
    expect([pool.tier, pool.capacity, pool.aliveCount]).toEqual(['5x1', 5, 4]);

    entities[3].isDead = true;
    entities[2].isDead = true;
    system.sync(entities);
    pool = resolveFormationPool(entities[0]);
    expect([pool.tier, pool.capacity, pool.aliveCount]).toEqual(['5x1', 5, 2]);
    expect(pool.node).toBe(wuNode);

    // 只有当 2/5 变为 1/5 时伍才破，变为 1（无壳单兵 → 单人血条与单体伤害结算）
    entities[1].isDead = true;
    expect(resolveFormationPool(entities[0])).toBeNull();
    system.sync(entities);
    expect(entities[0].npcSquad).toBeNull();
    expect(entities[0].npcSquadId).toBeNull();
    expect(resolveFormationPool(entities[0])).toBeNull();
    hud._collectPools(1600);
    expect(hud._pools.length).toBe(0);
  });
});
