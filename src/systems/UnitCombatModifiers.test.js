/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-06
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

import { describe, it, expect } from 'vitest';
import {
  resolveCounterMultiplier,
  resolveFormationCombat,
  DEFAULT_UNIT_COUNTER_TABLE,
  DEFAULT_FORMATION_COMBAT,
  ARMY_FORMATIONS,
  ARMY_FORMATION_KEYS
} from './UnitCombatModifiers.js';

describe('UnitCombatModifiers.resolveCounterMultiplier', () => {
  it('骑兵压制非骑兵（default 1.25）', () => {
    expect(resolveCounterMultiplier('cavalry', 'melee')).toBeCloseTo(1.25);
    expect(resolveCounterMultiplier('cavalry', 'ranged')).toBeCloseTo(1.25);
  });

  it('唯一例外：骑兵对枪兵 0.8（枪兵反骑）', () => {
    expect(resolveCounterMultiplier('cavalry', 'spear')).toBeCloseTo(0.8);
    expect(resolveCounterMultiplier('spear', 'cavalry')).toBeCloseTo(1.3);
  });

  it('同类不互克（骑兵对骑兵 1.0）', () => {
    expect(resolveCounterMultiplier('cavalry', 'cavalry')).toBeCloseTo(1.0);
  });

  it('表外组合一律 1.0', () => {
    expect(resolveCounterMultiplier('melee', 'ranged')).toBeCloseTo(1.0);
    expect(resolveCounterMultiplier('spear', 'melee')).toBeCloseTo(1.0);
    expect(resolveCounterMultiplier('ranged', 'cavalry')).toBeCloseTo(1.0);
  });

  it('空声明（未推断出的兵种）不触发克制', () => {
    expect(resolveCounterMultiplier('', 'cavalry')).toBeCloseTo(1.0);
    expect(resolveCounterMultiplier('cavalry', '')).toBeCloseTo(1.0);
    expect(resolveCounterMultiplier('', '')).toBeCloseTo(1.0);
  });

  it('自定义表可覆盖内置倍率', () => {
    const table = { cavalry: { default: 1.5 } };
    expect(resolveCounterMultiplier('cavalry', 'ranged', table)).toBeCloseTo(1.5);
    expect(resolveCounterMultiplier('cavalry', 'ranged', {})).toBeCloseTo(1.0);
  });
});

describe('UnitCombatModifiers.resolveFormationCombat', () => {
  it('方阵为基准 1.0/1.0', () => {
    expect(resolveFormationCombat('square')).toEqual({ attack: 1, defense: 1 });
  });

  it('锋矢偏攻、鹤翼攻增防降、雁行轻攻', () => {
    expect(resolveFormationCombat('wedge').attack).toBeGreaterThan(1);
    expect(resolveFormationCombat('wedge').defense).toBeLessThan(1);
    expect(resolveFormationCombat('crane').attack).toBeGreaterThan(1);
    expect(resolveFormationCombat('crane').defense).toBeLessThan(1);
    expect(resolveFormationCombat('echelon').attack).toBeGreaterThan(1);
    expect(resolveFormationCombat('echelon').defense).toBeCloseTo(1);
  });

  it('未知阵型回退方阵基准', () => {
    expect(resolveFormationCombat('unknown')).toEqual({ attack: 1, defense: 1 });
    expect(resolveFormationCombat('')).toEqual({ attack: 1, defense: 1 });
  });
});

describe('UnitCombatModifiers 阵型档位表', () => {
  it('八阵型 key 唯一且与加成表对齐（方阵/横阵/锋矢/鹤翼/鱼鳞/圆阵/雁行/三路纵队）', () => {
    expect(ARMY_FORMATIONS.map(item => item.key))
      .toEqual(['square', 'line', 'wedge', 'crane', 'fishscale', 'circle', 'echelon', 'three_lanes']);
    expect(ARMY_FORMATIONS.find(item => item.key === 'line')?.label).toBe('横阵');
    for (const formation of ARMY_FORMATIONS) {
      expect(DEFAULT_FORMATION_COMBAT[formation.key]).toBeDefined();
      expect(ARMY_FORMATION_KEYS.has(formation.key)).toBe(true);
    }
    expect(ARMY_FORMATIONS.every(item => (
      typeof item.label === 'string' && item.label.length > 0
      && typeof item.tip === 'string' && item.tip.length > 0
    ))).toBe(true);
  });

  it('内置克制表全部为正数倍率', () => {
    for (const row of Object.values(DEFAULT_UNIT_COUNTER_TABLE)) {
      for (const value of Object.values(row)) {
        expect(Number(value)).toBeGreaterThan(0);
      }
    }
  });
});
