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
import { CombatPresentation } from './CombatPresentation.js';

function makeCtx() {
  return {
    canvas: { width: 1000 },
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    lineWidth: 1,
    globalAlpha: 1,
    lineDashOffset: 0,
    texts: [],
    ellipses: [],
    rects: [],
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText(text, x, y) { this.texts.push({ text, x, y }); },
    strokeText: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    ellipse(x, y, rx, ry) { this.ellipses.push({ x, y, rx, ry }); },
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    setLineDash: vi.fn()
  };
}

function makeCombat(overrides = {}) {
  const emit = vi.fn();
  const emitBurst = vi.fn();
  return {
    now: () => 1000,
    camera: null,
    damageNumbers: [],
    skillRangeIndicators: [],
    attackTelegraphs: new Map(),
    highlightConfig: { color: '#ffff00', lineWidth: 2, radius: 30 },
    skillColorMap: { flame_palm: '#ff6600', ice_finger: '#00ccff' },
    largeBattle: { active: false },
    skillEffects: { particleSystem: { emit, emitBurst } },
    getBattleSituation: vi.fn(() => ({
      aliveAllies: 3, aliveEnemies: 2, allyMorale: 80, enemyMorale: 40, situation: 0.5
    })),
    ...overrides
  };
}

function makeEntity(x, y) {
  return {
    getComponent: name => (name === 'transform' ? { position: { x, y } } : null)
  };
}

describe('CombatPresentation · 飘字', () => {
  it('showDamageNumber / showHealNumber 生成条目并按坐标偏移；updateDamageNumbers 推进与过期移除', () => {
    const combat = makeCombat();
    const presentation = new CombatPresentation(combat);

    presentation.showDamageNumber({ x: 10, y: 20 }, 12);
    presentation.showDamageNumber({ x: 10, y: 20 }, 0, '武器碰撞');
    presentation.showHealNumber({ x: 5, y: 6 }, 30);

    expect(combat.damageNumbers).toHaveLength(3);
    expect(combat.damageNumbers[0]).toMatchObject({ x: 10, y: 0, damage: 12, life: 2.0, maxLife: 3.0 });
    expect(combat.damageNumbers[0].velocity.y).toBe(-50);
    expect(combat.damageNumbers[1].y).toBe(-30); // 武器碰撞上移 50
    expect(combat.damageNumbers[2]).toMatchObject({ x: 5, y: -14, damage: 30, isHeal: true, life: 1.0 });

    const beforeY = combat.damageNumbers[0].y;
    presentation.updateDamageNumbers(0.5);
    expect(combat.damageNumbers[0].y).not.toBe(beforeY);
    expect(combat.damageNumbers[0].life).toBeCloseTo(1.5, 5);

    // 推进足够久后全部移除
    presentation.updateDamageNumbers(5);
    expect(combat.damageNumbers).toHaveLength(0);
  });

  it('renderDamageNumbers 按类型绘制文本与颜色（伤害/格挡/碰撞/治疗）', () => {
    const camera = { getViewBounds: () => ({ left: 10, top: 20 }) };
    const combat = makeCombat({ camera });
    const presentation = new CombatPresentation(combat);
    const ctx = makeCtx();

    presentation.showDamageNumber({ x: 100, y: 200 }, 12);
    presentation.showDamageNumber({ x: 100, y: 200 }, 0, '格挡');
    presentation.showDamageNumber({ x: 100, y: 200 }, 0, '武器碰撞');
    presentation.showDamageNumber({ x: 100, y: 200 }, 0, '普通');
    presentation.showHealNumber({ x: 100, y: 200 }, 7);

    presentation.renderDamageNumbers(ctx);
    expect(ctx.texts.map(entry => entry.text)).toEqual([
      '-12', '格挡', '碰撞', 'Miss', '+7'
    ]);
    // 第一条世界坐标 (100,180) → 屏幕 (90,160)
    expect(ctx.texts[0]).toMatchObject({ x: 90, y: 160 });
    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.restore).toHaveBeenCalledTimes(1);

    const emptyCtx = makeCtx();
    presentation.updateDamageNumbers(10);
    presentation.renderDamageNumbers(emptyCtx);
    expect(emptyCtx.save).not.toHaveBeenCalled();
  });
});

describe('CombatPresentation · Boss 攻击预警与范围指示器', () => {
  it('renderAttackTelegraphs 绘制圆形/矩形/路径预警并清理超时孤儿', () => {
    let now = 5000;
    const combat = makeCombat({ now: () => now });
    const presentation = new CombatPresentation(combat);
    const target = makeEntity(200, 100);

    combat.attackTelegraphs.set('a1', {
      startedAt: 4900, windupMs: 500, radius: 80, shape: 'circle',
      attackerRef: makeEntity(100, 100), targetRef: target, name: '重击'
    });
    combat.attackTelegraphs.set('a2', {
      startedAt: 4900, windupMs: 500, radius: 40, pathLength: 120, pathWidth: 20,
      shape: 'path', attackerRef: makeEntity(100, 100), targetRef: target
    });
    combat.attackTelegraphs.set('a3', {
      startedAt: 4900, windupMs: 500, radius: 60, shape: 'rect',
      shapeData: { width: 100, height: 60 }, attackerRef: makeEntity(100, 100), targetRef: target
    });
    combat.attackTelegraphs.set('expired', {
      startedAt: 1000, windupMs: 500, radius: 80, shape: 'circle', attackerRef: makeEntity(0, 0)
    });

    const ctx = makeCtx();
    presentation.renderAttackTelegraphs(ctx);
    const circles = ctx.ellipses.filter(ellipse => Number.isFinite(ellipse.rx));
    expect(circles).toHaveLength(1);
    expect(circles[0]).toMatchObject({ x: 100, y: 100, rx: 80, ry: 40 });
    expect(ctx.setLineDash).toHaveBeenCalledWith([8, 6]);
    expect(combat.attackTelegraphs.has('expired')).toBe(false);
    expect(combat.attackTelegraphs.has('a1')).toBe(true);

    now = 5600; // 超过前摇：不再绘制但未到 2 倍前摇，仍保留
    const quietCtx = makeCtx();
    presentation.renderAttackTelegraphs(quietCtx);
    expect(quietCtx.ellipses).toHaveLength(0);
  });

  it('addSkillRangeIndicator 按技能形态生成；update/render 推进并绘制', () => {
    const combat = makeCombat();
    const presentation = new CombatPresentation(combat);

    presentation.addSkillRangeIndicator({ x: 0, y: 0 }, { x: 100, y: 50 }, { id: 'heal' });
    expect(combat.skillRangeIndicators).toHaveLength(0);

    presentation.addSkillRangeIndicator({ x: 0, y: 0 }, { x: 100, y: 50 }, {
      id: 'ice_finger', effectType: 'ice_finger', name: '寒冰指'
    });
    expect(combat.skillRangeIndicators[0]).toMatchObject({
      type: 'path', endX: 100, endY: 50, pathWidth: 30, endRadius: 50, color: '#00ccff'
    });

    presentation.addSkillRangeIndicator({ x: 0, y: 0 }, { x: 60, y: 70 }, {
      id: 'flame_palm', effectType: 'flame_palm', name: '火焰掌'
    });
    expect(combat.skillRangeIndicators).toHaveLength(3);
    expect(combat.skillRangeIndicators[1]).toMatchObject({ type: 'circle', radius: 150, color: '#ff6600' });
    expect(combat.skillRangeIndicators[2]).toMatchObject({ type: 'circle', radius: 80, skillName: '溅射' });

    presentation.addSkillRangeIndicator({ x: 0, y: 0 }, { x: 10, y: 10 }, { id: 'aoe', name: '落雷' });
    expect(combat.skillRangeIndicators[3]).toMatchObject({ type: 'circle', radius: 150, color: '#ffff00' });

    const ctx = makeCtx();
    presentation.renderSkillRangeIndicators(ctx);
    expect(ctx.ellipses).toHaveLength(4); // 三个圆 + 寒冰指终点圆
    expect(ctx.setLineDash).toHaveBeenCalled();

    presentation.updateSkillRangeIndicators(2.1);
    expect(combat.skillRangeIndicators).toHaveLength(0);
  });
});

describe('CombatPresentation · 粒子 / 受击 / 坐标与战场态势', () => {
  it('爆炸/切割/武器特效走 particleSystem，缺特效系统时静默返回', () => {
    const combat = makeCombat();
    const presentation = new CombatPresentation(combat);

    presentation.createExplosionEffect({ x: 1, y: 2 });
    expect(combat.skillEffects.particleSystem.emit).toHaveBeenCalledTimes(40);

    presentation.createSliceEffect({ x: 3, y: 4 });
    const sliceCalls = combat.skillEffects.particleSystem.emit.mock.calls.length - 40;
    expect(sliceCalls).toBeGreaterThanOrEqual(31);
    expect(sliceCalls).toBeLessThanOrEqual(39);

    presentation.createWeaponClashEffect(5, 6);
    presentation.createWeaponHitEffect({ x: 7, y: 8 });
    expect(combat.skillEffects.particleSystem.emitBurst).toHaveBeenCalledTimes(2);
    expect(combat.skillEffects.particleSystem.emitBurst.mock.calls[0][1]).toBe(20);
    expect(combat.skillEffects.particleSystem.emitBurst.mock.calls[1][1]).toBe(12);

    const bare = new CombatPresentation(makeCombat({ skillEffects: null }));
    expect(() => bare.createExplosionEffect({ x: 0, y: 0 })).not.toThrow();
    expect(() => bare.createSliceEffect({ x: 0, y: 0 })).not.toThrow();
    expect(() => bare.createWeaponClashEffect(0, 0)).not.toThrow();
    expect(() => bare.createWeaponHitEffect({ x: 0, y: 0 })).not.toThrow();
  });

  it('playHitEffect 闪烁；playHurtAnimation 按 hurt/hit 动作播放并跳过骨骼实体', () => {
    const presentation = new CombatPresentation(makeCombat());
    const sprite = { flash: false, flashTime: 0, isSkeleton: false };
    const target = { getComponent: name => (name === 'sprite' ? sprite : null) };

    presentation.playHitEffect(target);
    expect(sprite.flash).toBe(true);
    expect(sprite.flashTime).toBe(0.2);

    const animations = {
      has: name => name === 'hit',
      playAnimation: vi.fn()
    };
    const frameSprite = { isSkeleton: false, animations, currentAnimation: '', isWalking: false, playAnimation: vi.fn() };
    presentation.playHurtAnimation({ getComponent: () => frameSprite });
    expect(frameSprite.playAnimation).toHaveBeenCalledWith('hit', true);

    const skeletonSprite = { isSkeleton: true, animations, playAnimation: vi.fn() };
    presentation.playHurtAnimation({ getComponent: () => skeletonSprite });
    expect(skeletonSprite.playAnimation).not.toHaveBeenCalled();
  });

  it('worldToScreen / getHealthBarColor / renderBattleSituation 与 render 总入口', () => {
    const camera = { getViewBounds: () => ({ left: 40, top: 30 }) };
    const presentation = new CombatPresentation(makeCombat({ camera }));
    expect(presentation.worldToScreen({ x: 100, y: 80 })).toEqual({ x: 60, y: 50 });
    expect(presentation.getHealthBarColor(0.8)).toBe('#00ff00');
    expect(presentation.getHealthBarColor(0.4)).toBe('#ffff00');
    expect(presentation.getHealthBarColor(0.1)).toBe('#ff0000');

    const noCamera = new CombatPresentation(makeCombat());
    expect(noCamera.worldToScreen({ x: 3, y: 4 })).toEqual({ x: 3, y: 4 });

    const combat = makeCombat({ largeBattle: { active: true } });
    const active = new CombatPresentation(combat);
    const ctx = makeCtx();
    active.render(ctx);
    expect(combat.getBattleSituation).toHaveBeenCalledTimes(1);
    expect(ctx.texts.map(entry => entry.text)).toEqual(expect.arrayContaining([
      '战场态势', '友军: 3', '敌军: 2', '友军士气', '敌军士气'
    ]));
  });
});
