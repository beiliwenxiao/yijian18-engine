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
 * @file      CombatResolver 虚弱攻击上限（maxDamage）测试
 ************************************************************/

import { describe, it, expect } from 'vitest';
import { CombatResolver } from './CombatResolver.js';

/** 确定性 rng：依次返回序列值，耗尽后重复最后一个 */
function makeRng(sequence) {
  let index = 0;
  return { next: () => sequence[Math.min(index++, sequence.length - 1)] };
}

const baseTarget = { defense: 15, hp: 100 };

describe('CombatResolver.resolveAttack 虚弱攻击上限（attacker.maxDamage）', () => {
  it('无 maxDamage：乘算制低攻保底 1，护甲承伤乘区生效（攻 3 / 目标甲 15 → 2）', () => {
    const result = CombatResolver.resolveAttack({
      attacker: { attack: 3, moraleMultiplier: 1 },
      target: baseTarget
    }, { rng: makeRng([0.99, 0.0]) });
    // M4 乘算制：base 3 → 护甲 15 减伤约 14.5% → 2.56 → ×1.098 floor 2
    expect(result.damage).toBe(2);
  });

  it('maxDamage=1 且攻击低于防御：伤害落在 0~1（0.9 浮动 floor 出 0）', () => {
    // rng=0 → 浮动 1*0.9=0.9 floor=0；maxDamage 分支不再取 minDamage
    const low = CombatResolver.resolveAttack({
      attacker: { attack: 3, moraleMultiplier: 1, maxDamage: 1 },
      target: baseTarget
    }, { rng: makeRng([0.0]) });
    expect(low.damage).toBe(0);

    // rng=0.5 → 浮动 1*1.0 floor=1
    const high = CombatResolver.resolveAttack({
      attacker: { attack: 3, moraleMultiplier: 1, maxDamage: 1 },
      target: baseTarget
    }, { rng: makeRng([0.5]) });
    expect(high.damage).toBe(1);
  });

  it('maxDamage=1 clamp 高攻击：无论如何单次最多 1 点', () => {
    const result = CombatResolver.resolveAttack({
      attacker: { attack: 50, moraleMultiplier: 1, maxDamage: 1 },
      target: { defense: 0, hp: 100 }
    }, { rng: makeRng([0.99]) });
    expect(result.damage).toBe(1);
  });

  it('maxDamage 范围扫描：攻击 3 vs 防御 15，100 次采样伤害恒在 {0,1}', () => {
    for (let i = 0; i < 100; i++) {
      const result = CombatResolver.resolveAttack({
        attacker: { attack: 3, moraleMultiplier: 1, maxDamage: 1 },
        target: baseTarget
      }, { rng: makeRng([i / 100]) });
      expect([0, 1]).toContain(result.damage);
    }
  });

  it('maxDamage 只作用于攻击方：玩家攻击狼不受狼的 maxDamage 影响', () => {
    const result = CombatResolver.resolveAttack({
      attacker: { attack: 30, moraleMultiplier: 1 },
      target: { defense: 1, hp: 24 }
    }, { rng: makeRng([0.5, 0.0]) });
    // M4 乘算制：base 30 → 护甲 1 减伤约 1.4% → 29.57 floor 29
    expect(result.damage).toBe(29);
  });
});

describe('CombatResolver 护甲承伤乘区（2026-12-15）', () => {
  const attacker = { attack: 100, intelligence: 0, moraleMultiplier: 1 };
  // 每次结算使用独立 RNG：0.5 → 波动恒 1.0，避免共享序列让对比双方吃到不同随机因子。
  const fixedCtx = () => ({ rng: makeRng([0.5]) });

  it('护甲只减普攻、不减技能：甲 100 时普攻约为无甲的 60%', () => {
    const naked = CombatResolver.resolveAttack(
      { attacker, target: { defense: 0, hp: 10000 } }, fixedCtx()
    ).damage;
    const armored = CombatResolver.resolveAttack(
      { attacker, target: { defense: 100, hp: 10000 } }, fixedCtx()
    ).damage;
    expect(naked).toBe(100);
    expect(armored).toBe(60); // 40% 封顶减伤
  });

  it('技能伤害不吃护甲（仍吃看破）', () => {
    const skill = { damage: 1 };
    const noArmor = CombatResolver.resolveSkillAttack(
      { caster: attacker, target: { defense: 0, hp: 10000, intelligence: 0 }, skill }, fixedCtx()
    ).damage;
    const armored = CombatResolver.resolveSkillAttack(
      { caster: attacker, target: { defense: 100, hp: 10000, intelligence: 0 }, skill }, fixedCtx()
    ).damage;
    expect(armored).toBe(noArmor);
  });
});
