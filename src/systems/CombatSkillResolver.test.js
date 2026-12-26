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
import { CombatSkillResolver } from './CombatSkillResolver.js';

function makeEntity(options = {}) {
  const {
    id = 'e', type = 'enemy', faction = 'enemy', x = 0, y = 0,
    stats = null, sprite = null, movement = null
  } = options;
  const components = new Map();
  const transform = {
    position: { x, y },
    setPosition(nx, ny) { this.position.x = nx; this.position.y = ny; }
  };
  components.set('transform', transform);
  if (stats) components.set('stats', stats);
  if (sprite) components.set('sprite', sprite);
  if (movement) components.set('movement', movement);
  return {
    id, type, faction, isDead: false, isDying: false,
    getComponent: name => components.get(name) || null
  };
}

function makeStats(overrides = {}) {
  return {
    attack: 100,
    defense: 0,
    hp: 100,
    maxHp: 100,
    intelligence: 0,
    moraleMultiplier: 1,
    mainElement: 0,
    getMainElement() { return 0; },
    ...overrides
  };
}

function makeResolver(overrides = {}) {
  const skillEffects = { createSkillEffect: vi.fn() };
  const combat = {
    skillEffects,
    statusEffectSystem: null,
    unitSystem: null,
    elementSystem: null,
    combatRng: null,
    playerEntity: null,
    getTroopPressure: vi.fn(() => 0),
    applyDamage: vi.fn(),
    applyHeal: vi.fn(),
    applyBuff: vi.fn(),
    applyEffect: vi.fn(),
    applyKnockbackFlight: vi.fn(),
    _rngInt: vi.fn(min => Number(min) || 0),
    _resolveAoeRadiusScale: vi.fn(() => 1),
    _resolveCommanderDamageMultiplier: vi.fn(() => 1),
    ...overrides
  };
  return { resolver: new CombatSkillResolver(combat), combat };
}

describe('CombatSkillResolver · 单目标技能', () => {
  it('近战技能：创建特效并按技能名造成技能伤害', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', x: 0, y: 0, stats: makeStats() });
    const target = makeEntity({ id: 'enemy', x: 100, y: 0, stats: makeStats() });
    const skill = { id: 'slash', name: '斩击', type: 'attack', range: 50, damageMin: 20, damageMax: 20 };

    resolver.applySkillEffects(caster, target, skill, 1000, []);
    expect(combat.skillEffects.createSkillEffect).toHaveBeenCalledWith(
      'slash', expect.objectContaining({ x: 0, y: 0 }), expect.objectContaining({ x: 100, y: 0 })
    );
    expect(combat.applyDamage).toHaveBeenCalledWith(target, 20, null, '斩击', {
      sourceEntity: caster, attackKind: 'skill-melee'
    });
  });

  it('远程技能：伤害延迟到抛射物命中回调', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', stats: makeStats() });
    const target = makeEntity({ id: 'enemy', x: 200, y: 0, stats: makeStats() });
    const skill = { id: 'arrow', name: '箭矢', type: 'physical', range: 180, damageMin: 20, damageMax: 20 };

    resolver.applySkillEffects(caster, target, skill, 1000, []);
    expect(combat.applyDamage).not.toHaveBeenCalled();
    const hitCallback = combat.skillEffects.createSkillEffect.mock.calls[0][3];
    expect(hitCallback).toBeTypeOf('function');
    hitCallback();
    expect(combat.applyDamage).toHaveBeenCalledWith(target, 20, null, '箭矢', {
      sourceEntity: caster, attackKind: 'skill-ranged'
    });
  });

  it('治疗/Buff/额外效果分派与动画播放', () => {
    const { resolver, combat } = makeResolver();
    const sprite = { currentAnimation: '', playAnimation: vi.fn() };
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', sprite });
    const target = makeEntity({ id: 'friend', type: 'ally', faction: 'ally', stats: makeStats() });

    resolver.applySkillEffects(caster, target, { id: 'heal', name: '疗伤', type: 'heal', animation: 'cast' }, 1000, []);
    expect(sprite.playAnimation).toHaveBeenCalledWith('cast');
    expect(combat.applyHeal).toHaveBeenCalledWith(target, expect.objectContaining({ id: 'heal' }), caster);

    resolver.applySkillEffects(caster, target, { id: 'buff', name: '鼓舞', type: 'buff' }, 1000, []);
    expect(combat.applyBuff).toHaveBeenCalledWith(caster, expect.objectContaining({ id: 'buff' }));

    const effects = [{ type: 'burn' }, { type: 'slow' }];
    resolver.applySkillEffects(caster, target, {
      id: 'fire', name: '火术', type: 'magic', range: 50, animation: 'ignite', effects
    }, 1000, []);
    expect(combat.applyEffect).toHaveBeenCalledTimes(2);
    expect(combat.applyEffect).toHaveBeenCalledWith(caster, target, effects[0]);
  });

  it('warrior_charge 位移到目标前 40px 并按技能名结算', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({
      id: 'hero', type: 'player', faction: 'ally', x: 0, y: 0,
      stats: makeStats(), movement: { velocity: { x: 0, y: 0 } }
    });
    const target = makeEntity({ id: 'enemy', x: 100, y: 0, stats: makeStats() });
    const skill = { id: 'warrior_charge', name: '冲锋', type: 'attack', damageMin: 20, damageMax: 20 };

    resolver.applySkillEffects(caster, target, skill, 1000, []);
    expect(caster.getComponent('transform').position.x).toBe(60);
    expect(combat.applyDamage).toHaveBeenCalledWith(target, 20, null, '冲锋', {
      sourceEntity: caster, attackKind: 'skill-melee'
    });
  });

  it('wolf_dash_bite：突进后按落点 AOE 结算并继承击飞区间', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({
      id: 'wolf', x: 0, y: 0, movement: { velocity: { x: 0, y: 0 } }
    });
    caster.aiProfile = { telegraph: { knockbackDistance: { min: 100, max: 200 } } };
    const target = makeEntity({ id: 'hero', type: 'player', faction: 'ally', x: 100, y: 0, stats: makeStats() });
    const aoeSpy = vi.spyOn(resolver, 'applyAOEDamage').mockImplementation(() => {});
    const skill = { id: 'wolf_dash_bite', name: '冲刺撕咬' };

    resolver.applySkillEffects(caster, target, skill, 1000, [caster, target]);
    expect(caster.getComponent('transform').position.x).toBe(60);
    expect(aoeSpy).toHaveBeenCalledWith(caster, { x: 100, y: 0 }, skill, [caster, target], {
      knockback: { min: 100, max: 200, fromX: 60, fromY: 0 }
    });
  });
});

describe('CombatSkillResolver · AOE 技能分派', () => {
  it('治疗类 AOE：只治疗施法者与半径内非敌对实体', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', stats: makeStats() });
    const friendInRange = makeEntity({ id: 'f1', type: 'ally', faction: 'ally', x: 50, y: 0, stats: makeStats() });
    const friendFar = makeEntity({ id: 'f2', type: 'ally', faction: 'ally', x: 300, y: 0, stats: makeStats() });
    const enemyInRange = makeEntity({ id: 'e1', x: 60, y: 0, stats: makeStats() });
    const skill = { id: 'heal', name: '群体治疗', type: 'heal', aoeRadius: 100, healAmount: 15 };

    resolver.applyAOESkillEffects(caster, { x: 0, y: 0 }, skill, 1000, [friendInRange, friendFar, enemyInRange]);
    expect(combat.applyHeal).toHaveBeenCalledTimes(2);
    expect(combat.applyHeal.mock.calls.map(call => call[0].id)).toEqual(['hero', 'f1']);
    expect(combat.applyHeal).toHaveBeenCalledWith(caster, { healAmount: 15 }, caster);
    expect(combat.skillEffects.createSkillEffect).toHaveBeenCalledWith(
      'strategist_talisman_water', expect.objectContaining({ x: 0, y: 0 })
    );
  });

  it('寒冰指 / 火焰掌走专门路径；通用 AOE 立即或抛射命中', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally' });
    const linearSpy = vi.spyOn(resolver, 'applyLinearPathDamage').mockImplementation(() => {});
    const flameSpy = vi.spyOn(resolver, 'applyFlamePalmDamage').mockImplementation(() => {});
    const aoeSpy = vi.spyOn(resolver, 'applyAOEDamage').mockImplementation(() => {});
    const entities = [caster];

    resolver.applyAOESkillEffects(caster, { x: 10, y: 10 }, { id: 'ice_finger', name: '寒冰指' }, 1000, entities);
    expect(linearSpy).toHaveBeenCalledWith(caster, { x: 10, y: 10 }, expect.objectContaining({ id: 'ice_finger' }), entities);

    resolver.applyAOESkillEffects(caster, { x: 10, y: 10 }, { id: 'flame_palm', name: '火焰掌' }, 1000, entities);
    expect(flameSpy).toHaveBeenCalledTimes(1);
    resolver.applyAOESkillEffects(caster, { x: 10, y: 10 }, { id: 'inferno_palm', name: '烈焰掌' }, 1000, entities);
    expect(flameSpy).toHaveBeenCalledTimes(2);

    // 立即生效 AOE：带 knockbackMin/Max 时把击飞选项传给 applyAOEDamage
    resolver.applyAOESkillEffects(caster, { x: 10, y: 10 }, {
      id: 'thunder', name: '落雷', type: 'magic', knockbackMin: 10, knockbackMax: 50
    }, 1000, entities);
    expect(aoeSpy).toHaveBeenCalledWith(caster, { x: 10, y: 10 }, expect.objectContaining({ id: 'thunder' }), entities, {
      knockback: { fromX: 0, fromY: 0, min: 10, max: 50 }
    });

    // 抛射物 AOE：命中回调内才结算
    aoeSpy.mockClear();
    resolver.applyAOESkillEffects(caster, { x: 10, y: 10 }, {
      id: 'meteor', name: '陨石', type: 'magic', projectileSpeed: 300
    }, 1000, entities);
    expect(aoeSpy).not.toHaveBeenCalled();
    const hit = combat.skillEffects.createSkillEffect.mock.calls.at(-1)[3];
    hit();
    expect(aoeSpy).toHaveBeenCalledTimes(1);
  });
});

describe('CombatSkillResolver · 路径/火焰掌/AOE 命中与伤害', () => {
  it('applyLinearPathDamage：路径宽度内命中、路径外与身后不命中，终点回调 AOE', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', x: 0, y: 0 });
    const onPath = makeEntity({ id: 'e1', x: 50, y: 10, stats: makeStats() });
    const offPath = makeEntity({ id: 'e2', x: 50, y: 100, stats: makeStats() });
    const behind = makeEntity({ id: 'e3', x: -10, y: 0, stats: makeStats() });
    const aoeSpy = vi.spyOn(resolver, 'applyAOEDamage').mockImplementation(() => {});
    const skill = {
      id: 'ice_finger', name: '寒冰指', damageMin: 15, damageMax: 15,
      finalDamageMin: 40, finalDamageMax: 40
    };

    resolver.applyLinearPathDamage(caster, { x: 100, y: 0 }, skill, [onPath, offPath, behind]);
    expect(combat.applyDamage).toHaveBeenCalledTimes(1);
    expect(combat.applyDamage).toHaveBeenCalledWith(onPath, 15, null, '寒冰指[路径]');
    const endHit = combat.skillEffects.createSkillEffect.mock.calls[0][3];
    endHit();
    expect(aoeSpy).toHaveBeenCalledWith(caster, { x: 100, y: 0 }, expect.objectContaining({
      damageMin: 40, damageMax: 40, aoeRadius: 50
    }), [onPath, offPath, behind]);
  });

  it('applyFlamePalmDamage：命中回调内主 AOE + 落点溅射', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', x: 0, y: 0 });
    const near = makeEntity({ id: 'e1', x: 50, y: 0, stats: makeStats() });
    const near2 = makeEntity({ id: 'e2', x: 60, y: 0, stats: makeStats() });
    const far = makeEntity({ id: 'e3', x: 300, y: 0, stats: makeStats() });
    const aoeSpy = vi.spyOn(resolver, 'applyAOEDamage').mockImplementation(() => {});
    const skill = {
      id: 'flame_palm', name: '火焰掌', splashDamageMin: 5, splashDamageMax: 5, splashRadius: 80
    };

    resolver.applyFlamePalmDamage(caster, { x: 50, y: 0 }, skill, [near, near2, far]);
    const fireCallback = combat.skillEffects.createSkillEffect.mock.calls[0][3];
    fireCallback();
    expect(aoeSpy).toHaveBeenCalledWith(caster, { x: 50, y: 0 }, skill, [near, near2, far]);
    expect(combat.applyDamage).toHaveBeenCalledTimes(2);
    expect(combat.applyDamage).not.toHaveBeenCalledWith(far, expect.anything(), null, expect.anything());
    expect(combat.applyDamage.mock.calls[0][3]).toBe('火焰掌[溅射]');
  });

  it('applyAOEDamage：按敌我与圆形范围命中、目标序号衰减与击飞', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', x: 0, y: 0, stats: makeStats() });
    const e1 = makeEntity({ id: 'e1', x: 10, y: 0, stats: makeStats() });
    const e2 = makeEntity({ id: 'e2', x: 0, y: 20, stats: makeStats() });
    const far = makeEntity({ id: 'e3', x: 300, y: 0, stats: makeStats() });
    const friend = makeEntity({ id: 'f1', type: 'ally', faction: 'ally', x: 5, y: 0, stats: makeStats() });
    const calcSpy = vi.spyOn(resolver, 'calculateSkillDamage');
    const skill = { id: 'thunder', name: '落雷', aoeRadius: 100, damageMin: 20, damageMax: 20 };

    resolver.applyAOEDamage(caster, { x: 0, y: 0 }, skill, [e1, e2, far, friend], {
      knockback: { min: 30, max: 50, fromX: 0, fromY: 0 }
    });
    expect(combat.applyDamage).toHaveBeenCalledTimes(2);
    expect(combat.applyDamage).toHaveBeenCalledWith(e1, 20, null, '落雷');
    expect(combat.applyDamage).toHaveBeenCalledWith(e2, 20, null, '落雷');
    expect(calcSpy.mock.calls.map(call => call[3])).toEqual([{ targetIndex: 1 }, { targetIndex: 2 }]);
    expect(combat.applyKnockbackFlight).toHaveBeenCalledTimes(2);
    const [, direction, distance, duration] = combat.applyKnockbackFlight.mock.calls[0];
    expect(direction.x).toBeCloseTo(1, 5);
    expect(direction.y).toBeCloseTo(0, 5);
    expect(distance).toBeGreaterThanOrEqual(30);
    expect(distance).toBeLessThanOrEqual(50);
    expect(duration).toBeGreaterThanOrEqual(160);
  });

  it('calculateSkillDamage：状态效果替换攻防、定值伤害、气势与主将乘区', () => {
    const { resolver, combat } = makeResolver();
    const caster = makeEntity({ id: 'hero', type: 'player', faction: 'ally', stats: makeStats() });
    const target = makeEntity({ id: 'enemy', stats: makeStats() });

    const fixedSkill = { damageMin: 20, damageMax: 20 };
    expect(resolver.calculateSkillDamage(caster, target, fixedSkill)).toBe(20);
    combat._resolveCommanderDamageMultiplier.mockReturnValueOnce(1.5);
    expect(resolver.calculateSkillDamage(caster, target, fixedSkill)).toBe(30);

    expect(resolver.calculateSkillDamage(
      makeEntity({ id: 'bare' }), target, fixedSkill
    )).toBe(0);

    // 倍率技能：注入半值 RNG（方差为 0）→ 100×1 = 100；气势 1 提升伤害
    combat.combatRng = { next: () => 0.5 };
    expect(resolver.calculateSkillDamage(caster, target, { damage: 1 })).toBe(100);
    combat.playerEntity = caster;
    combat.getTroopPressure.mockReturnValue(1);
    expect(resolver.calculateSkillDamage(caster, target, { damage: 1 })).toBeGreaterThan(100);
  });

  it('resolveSkillAoeOptions：按 params.knockbackMin/Max 生成击飞选项', () => {
    const { resolver } = makeResolver();
    const caster = makeEntity({ id: 'hero', x: 3, y: 4 });
    expect(resolver.resolveSkillAoeOptions(caster, {})).toEqual({});
    expect(resolver.resolveSkillAoeOptions(caster, { knockbackMax: 0 })).toEqual({});
    expect(resolver.resolveSkillAoeOptions({ getComponent: () => null }, {
      knockbackMin: 10, knockbackMax: 60
    })).toEqual({});
    expect(resolver.resolveSkillAoeOptions(caster, { knockbackMin: 10, knockbackMax: 60 })).toEqual({
      knockback: { fromX: 3, fromY: 4, min: 10, max: 60 }
    });
    expect(resolver.resolveSkillAoeOptions(caster, { knockbackMax: 60 })).toEqual({
      knockback: { fromX: 3, fromY: 4, min: 30, max: 60 }
    });
  });
});
