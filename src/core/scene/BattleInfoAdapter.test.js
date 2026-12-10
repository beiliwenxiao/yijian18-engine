/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-07
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

import { describe, it, expect } from 'vitest';
import {
  buildBattleSnapshot,
  entityBattlePower,
  entityDisplayName,
  generalState
} from './BattleInfoAdapter.js';

/** 最小实体桩：stats/name/squadMember/faction 按需注入。 */
function makeEntity(id, {
  faction = 'enemy',
  factionId = null,
  legion = false,
  attack = 10,
  defense = 5,
  maxHp = 100,
  name = '',
  boss = false,
  dead = false,
  dying = false,
  downed = false
} = {}) {
  const entity = {
    id,
    type: 'enemy',
    faction,
    factionId,
    isDead: dead,
    isDying: dying,
    isDowned: downed,
    isBoss: boss,
    getComponent(component) {
      if (component === 'stats') {
        return { attack, defense, maxHp, hp: maxHp };
      }
      if (component === 'name') {
        return name ? { name } : null;
      }
      if (component === 'squadMember') {
        return legion ? { armyId: 'army.legion' } : null;
      }
      return null;
    }
  };
  return entity;
}

const PLAYER = makeEntity('player.1', { faction: 'player', legion: false, name: '张角' });

describe('BattleInfoAdapter.entityBattlePower', () => {
  it('战力公式 = 攻×2 + 防 + 生命÷10', () => {
    // 10×2 + 5 + 100/10 = 35
    expect(entityBattlePower(makeEntity('u', { attack: 10, defense: 5, maxHp: 100 }))).toBe(35);
  });

  it('无 stats 组件 = 0', () => {
    const bare = { id: 'x', getComponent: () => null };
    expect(entityBattlePower(bare)).toBe(0);
  });
});

describe('BattleInfoAdapter.generalState / entityDisplayName', () => {
  it('阵亡 > 倒地 > 存活 三态判定', () => {
    expect(generalState({ isDead: true })).toBe('dead');
    expect(generalState({ isDying: true, isDowned: true })).toBe('dead');
    expect(generalState({ isDowned: true })).toBe('downed');
    expect(generalState({})).toBe('alive');
    expect(generalState(null)).toBe('dead');
  });

  it('显示名：name 组件 → 实体名 → id 尾段', () => {
    expect(entityDisplayName(makeEntity('enemy.a', { name: '县尉' }))).toBe('县尉');
    expect(entityDisplayName({ id: 'enemy.captain.s02', getComponent: () => null })).toBe('s02');
    expect(entityDisplayName({ id: 'x', getComponent: () => null })).toBe('x');
  });
});

describe('BattleInfoAdapter.buildBattleSnapshot', () => {
  const snapshotInput = entities => ({
    entities,
    playerEntity: PLAYER,
    legionId: 'army.legion',
    generalEntities: [],
    inCombat: true,
    armyAlive: true
  });

  it('未接战 / 军团无存活 → null（弹窗隐藏）', () => {
    const input = snapshotInput([makeEntity('e1')]);
    expect(buildBattleSnapshot({ ...input, inCombat: false })).toBeNull();
    expect(buildBattleSnapshot({ ...input, armyAlive: false })).toBeNull();
  });

  it('军团成员计入我方兵力与战力；敌对实体计入敌方；中立方不进态势', () => {
    const snapshot = buildBattleSnapshot(snapshotInput([
      makeEntity('s1', { faction: 'enemy', legion: true, attack: 10, defense: 5, maxHp: 100 }),
      makeEntity('s2', { faction: 'enemy', legion: true, attack: 8, defense: 4, maxHp: 80 }),
      makeEntity('e1', { faction: 'enemy', factionId: 'han', attack: 6, defense: 3, maxHp: 60 }),
      makeEntity('n1', { faction: 'neutral' })
    ]));
    expect(snapshot.friendly.troops).toBe(2);
    // (10×2+5+10) + (8×2+4+8) = 35 + 28 = 63
    expect(snapshot.friendly.power).toBe(63);
    expect(snapshot.enemy.troops).toBe(1);
    // 6×2 + 3 + 6 = 21
    expect(snapshot.enemy.power).toBe(21);
    expect(snapshot.friendly.generals).toEqual([]);
    expect(snapshot.enemy.generals).toEqual([]);
  });

  it('阵亡/濒死实体不进兵力与战力', () => {
    const snapshot = buildBattleSnapshot(snapshotInput([
      makeEntity('s1', { legion: true }),
      makeEntity('s2', { legion: true, dead: true }),
      makeEntity('e1', { dying: true })
    ]));
    expect(snapshot.friendly.troops).toBe(1);
    expect(snapshot.enemy.troops).toBe(0);
    expect(snapshot.enemy.power).toBe(0);
  });

  it('敌方将领：敌对 + isBoss 进将领列表；我方将领名单由 generalEntities 注入（在册武将已计入兵力，战力去重补录）', () => {
    // 在册武将 = 军团成员（squadMember），实体扫描口径下已在 entityStore.all 中——
    // 测试按生产现实把它们放进 entities（generalEntities 仅作名单注入）。
    const snapshot = buildBattleSnapshot({
      ...snapshotInput([
        makeEntity('e1', { factionId: 'han', name: '县尉', boss: true, attack: 12, defense: 6, maxHp: 120 }),
        makeEntity('e2', { factionId: 'han' }),
        makeEntity('g1', { legion: true, name: '周仓', attack: 20, defense: 10, maxHp: 200 }),
        makeEntity('g2', { legion: true, name: '廖化', downed: true, attack: 15, defense: 8, maxHp: 150 }),
        makeEntity('g3', { legion: true, name: '某兵', dead: true })
      ]),
      generalEntities: [
        makeEntity('g1', { legion: true, name: '周仓', attack: 20, defense: 10, maxHp: 200 }),
        makeEntity('g2', { legion: true, name: '廖化', downed: true, attack: 15, defense: 8, maxHp: 150 }),
        makeEntity('g3', { legion: true, name: '某兵', dead: true })
      ]
    });
    expect(snapshot.enemy.generals).toEqual([{ name: '县尉', state: 'alive' }]);
    // 我方兵力含在册武将（口径与 countAliveLegion 一致）：周仓 + 倒地廖化 = 2（阵亡不算）
    expect(snapshot.friendly.troops).toBe(2);
    // 战力：周仓 20×2+10+200/10=70 + 廖化 15×2+8+150/10=53（倒地仍计入；阵亡 g3 不计）
    expect(snapshot.friendly.power).toBe(70 + 53);
    expect(snapshot.friendly.generals).toEqual([
      { name: '周仓', state: 'alive' },
      { name: '廖化', state: 'downed' },
      { name: '某兵', state: 'dead' }
    ]);
    // 敌方兵力含敌将（口径：人数）
    expect(snapshot.enemy.troops).toBe(2);
  });

  it('无 squadMember 的将领（玩家/主将）：兵力不计、战力补录', () => {
    const playerGeneral = makeEntity('player.1', { faction: 'player', name: '张角', attack: 10, defense: 5, maxHp: 100 });
    const zhangjiao = makeEntity('npc.zhangjiao', { faction: 'player', name: '张角', attack: 30, defense: 15, maxHp: 300 });
    const snapshot = buildBattleSnapshot({
      ...snapshotInput([makeEntity('e1', { factionId: 'han' })]),
      generalEntities: [playerGeneral, zhangjiao]
    });
    // 双将领都无 squadMember → 不占兵力（扫描无 self 实体）
    expect(snapshot.friendly.troops).toBe(0);
    // 战力补录：玩家 35 + 张角 105
    expect(snapshot.friendly.power).toBe(35 + 105);
    expect(snapshot.friendly.generals).toEqual([
      { name: '张角', state: 'alive' },
      { name: '张角', state: 'alive' }
    ]);
  });
});
