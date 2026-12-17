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
import { projectHeroHandbook, resolveHeroHandbookGroup } from './HeroHandbook.js';

const HERO = {
  id: 'hero.generic',
  name: '测试武将',
  factionId: 'han',
  level: 4,
  rankId: 'rank.test',
  imageId: 'test.character.hero',
  skillIds: ['cleave', 'shieldBash'],
  stats: {
    strength: 71,
    agility: 63,
    constitution: 68,
    leadership: 72,
    intelligence: 55,
    politics: 49
  },
  handbook: { role: '主将', order: 1 }
};

describe('HeroHandbook 遭遇情报与收集状态', () => {
  it('未遭遇保留名称/势力/立绘，但隐藏六维与技能', () => {
    const [entry] = projectHeroHandbook([HERO]);
    expect(entry).toMatchObject({
      heroId: 'hero.generic',
      name: '测试武将',
      factionId: 'han',
      imageId: 'test.character.hero',
      encountered: false,
      statsVisible: false,
      stats: null,
      skillIds: []
    });
    expect(entry.collection).toEqual({
      captured: false,
      recruited: false,
      executed: false,
      ransomed: false,
      released: false,
      rescued: false
    });
  });

  it('已遭遇显示六维/技能，收集标记按持久状态输出', () => {
    const encounters = new Map([
      ['hero.generic', { encountered: true, captured: true, recruited: true }]
    ]);
    const [entry] = projectHeroHandbook([HERO], { encounters });
    expect(entry.encountered).toBe(true);
    expect(entry.statsVisible).toBe(true);
    expect(entry.stats).toEqual(HERO.stats);
    expect(entry.skillIds).toEqual(['cleave', 'shieldBash']);
    expect(entry.collection).toMatchObject({ captured: true, recruited: true });
  });

  it('仅处于 recovering 的逃脱状态不等于曾被俘', () => {
    const heroStates = new Map([
      ['hero.generic', { status: 'recovering', previousOutcome: 'escaped' }]
    ]);
    const [entry] = projectHeroHandbook([HERO], { heroStates });
    expect(entry.encountered).toBe(true);
    expect(entry.status).toBe('recovering');
    expect(entry.collection.captured).toBe(false);
  });

  it('分组优先 handbook.group，否则按 factionId 推断', () => {
    expect(resolveHeroHandbookGroup({ factionId: 'han_government' })).toBe('han');
    expect(resolveHeroHandbookGroup({ factionId: 'bandit' })).toBe('bandit');
    expect(resolveHeroHandbookGroup({
      factionId: 'han', handbook: { group: 'other' }
    })).toBe('other');
    const entries = projectHeroHandbook([
      HERO,
      { ...HERO, id: 'hero.yellow', factionId: 'yellow_turban' }
    ], { group: 'yellow' });
    expect(entries.map(entry => entry.heroId)).toEqual(['hero.yellow']);
  });
});
