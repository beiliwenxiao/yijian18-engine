/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @file      MeleeAttackSystem 武器冷却解析测试
 ************************************************************/

import { describe, it, expect, vi } from 'vitest';
import { MeleeAttackSystem } from './MeleeAttackSystem.js';

/** 构造带装备槽的玩家桩：equipment 组件按槽位返回装备对象 */
function makePlayer(equipment = {}) {
  return {
    getComponent(name) {
      if (name !== 'equipment') return null;
      return {
        getEquipment: slot => equipment[slot] || null
      };
    }
  };
}

describe('MeleeAttackSystem 武器冷却解析（attackSpeed / attackSpeedReduce 词条）', () => {
  it('无装备时使用全局默认冷却（3秒）', () => {
    const system = new MeleeAttackSystem();
    system.playerEntity = makePlayer();
    expect(system._resolveWeaponCooldown()).toBe(3.0);
  });

  it('主手 attackSpeed 覆盖全局冷却', () => {
    const system = new MeleeAttackSystem();
    system.playerEntity = makePlayer({ mainhand: { attackSpeed: 0.8 } });
    expect(system._resolveWeaponCooldown()).toBe(0.8);
  });

  it('狼牙词条：默认冷却3秒 ≥ 门槛1秒 → 缩短1.5秒（3→1.5）', () => {
    const system = new MeleeAttackSystem();
    system.playerEntity = makePlayer({
      mainhand: {
        attackSpeedReduce: { thresholdSec: 1, reduceSec: 1.5, minSec: 0.5 }
      }
    });
    expect(system._resolveWeaponCooldown()).toBeCloseTo(1.5, 10);
  });

  it('冷却低于门槛时不触发缩短（attackSpeed 0.8 + 门槛1 → 保持0.8）', () => {
    const system = new MeleeAttackSystem();
    system.playerEntity = makePlayer({
      mainhand: {
        attackSpeed: 0.8,
        attackSpeedReduce: { thresholdSec: 1, reduceSec: 1.5, minSec: 0.5 }
      }
    });
    expect(system._resolveWeaponCooldown()).toBe(0.8);
  });

  it('minSec 兜底：冷却1.2秒-1.5秒会被抬到下限0.5秒', () => {
    const system = new MeleeAttackSystem();
    system.playerEntity = makePlayer({
      mainhand: {
        attackSpeed: 1.2,
        attackSpeedReduce: { thresholdSec: 1, reduceSec: 1.5, minSec: 0.5 }
      }
    });
    expect(system._resolveWeaponCooldown()).toBe(0.5);
  });

  it('词条在副手时同样生效', () => {
    const system = new MeleeAttackSystem();
    system.playerEntity = makePlayer({
      offhand: {
        attackSpeedReduce: { thresholdSec: 1, reduceSec: 1.5, minSec: 0.5 }
      }
    });
    expect(system._resolveWeaponCooldown()).toBeCloseTo(1.5, 10);
  });

  it('弓普攻箭矢有真实飞行弹道且严格不越过射程（射程内命中、射程外不误伤）', () => {
    const system = new MeleeAttackSystem();
    const mainhand = { subType: 'bow', attackDistance: 100, pierce: 0 };
    system.playerEntity = {
      getComponent: name => {
        if (name === 'equipment') return { getEquipment: slot => (slot === 'mainhand' ? mainhand : null) };
        if (name === 'stats') return { attack: 20 };
        return null;
      }
    };
    expect(system.checkIsRangedWeapon()).toBe(true);
    const hitTargets = [];
    system.combatSystem = {
      _rng: () => 0.5,
      applyDamage: (entity, dmg, kb, kind, ctx) => {
        hitTargets.push(entity);
        entity.getComponent('stats').hp -= dmg;
      },
      createSliceEffect() {}
    };
    const makeEnemy = (x) => {
      const stats = { hp: 100, maxHp: 100 };
      return {
        type: 'enemy',
        isDead: false,
        isDying: false,
        getComponent: key => (key === 'transform' ? { position: { x, y: 32 } } : (key === 'stats' ? stats : null))
      };
    };
    // 碰撞点判定 ey = pos.y - 32，因此 pos.y = 32 时碰撞点在 y = 0 射线上
    const inRangeEnemy = makeEnemy(90);       // 距起点 90 < 射程 100：应被射中
    const outOfRangeEnemy = makeEnemy(118);   // 距起点 118 > 射程 100（旧 +0.05s 尾巴能飞到 130 误伤）：不应被射中
    system.entities = [inRangeEnemy, outOfRangeEnemy];
    system.sectorIsRanged = true;

    system.spawnSectorSlashEffect({ x: 0, y: 0 }, 0, 0, 0, 100);
    const arrow = system.sectorSlashEffects.find(e => e.type === 'arrow');
    expect(arrow).toBeTruthy();
    expect(arrow.targetDist).toBe(100);

    for (let frame = 0; frame < 30; frame += 1) system.updateSectorSlashEffects(1 / 60);

    expect(hitTargets).toContain(inRangeEnemy);
    expect(hitTargets).not.toContain(outOfRangeEnemy);
    expect(system.sectorSlashEffects).toHaveLength(0); // 射程尽头已正常销毁
  });

  it('多重箭（multishot）不受射程截停与单体结算修改影响：生成 1+multishot 支独立箭，同目标可被多支箭分别命中', () => {
    const system = new MeleeAttackSystem();
    const mainhand = { subType: 'bow', attackDistance: 200, pierce: 0, multishot: 2 };
    system.playerEntity = {
      getComponent: name => {
        if (name === 'equipment') return { getEquipment: slot => (slot === 'mainhand' ? mainhand : null) };
        if (name === 'stats') return { attack: 20 };
        return null;
      }
    };
    const hits = [];
    system.combatSystem = {
      _rng: () => 0.5,
      applyDamage: (entity, dmg) => { hits.push({ entity, dmg }); },
      createSliceEffect() {}
    };
    // 目标放在中距近处（x=30, 碰撞点 y=0），3 支箭（0, ±0.15 rad）在近距离都覆盖得到
    const stats = { hp: 200, maxHp: 200 };
    const target = {
      type: 'enemy', isDead: false, isDying: false,
      getComponent: key => (key === 'transform' ? { position: { x: 30, y: 32 } } : (key === 'stats' ? stats : null))
    };
    system.entities = [target];
    system.sectorIsRanged = true;
    system.spawnSectorSlashEffect({ x: 0, y: 0 }, 0, 0, 0, 200);

    const arrows = system.sectorSlashEffects.filter(e => e.type === 'arrow');
    expect(arrows).toHaveLength(3); // 1 + multishot(2) = 3 支独立箭
    const dirs = arrows.map(a => a.dir).sort((a, b) => a - b);
    expect(dirs[0]).toBeCloseTo(-0.15, 10);
    expect(dirs[1]).toBeCloseTo(0, 10);
    expect(dirs[2]).toBeCloseTo(0.15, 10);
    // 每支箭各自独立的 hitEntities 与 pierceCount
    expect(new Set(arrows.map(a => a.hitEntities)).size).toBe(3);

    for (let frame = 0; frame < 10; frame += 1) system.updateSectorSlashEffects(1 / 60);
    // 同一目标被多支箭分别命中（不被其他箭的 hitEntities 拦截）
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.every(h => h.entity === target)).toBe(true);
  });

  it('穿透（pierce）不受射程截停影响：pierce=2 一箭连续贯穿 3 个敌人停在第 4 个前；pierce=0 只命中 1 个', () => {
    const runPierce = pierceValue => {
      const system = new MeleeAttackSystem();
      const mainhand = { subType: 'bow', attackDistance: 200, pierce: pierceValue, multishot: 0 };
      system.playerEntity = {
        getComponent: name => {
          if (name === 'equipment') return { getEquipment: slot => (slot === 'mainhand' ? mainhand : null) };
          if (name === 'stats') return { attack: 20 };
          return null;
        }
      };
      system.combatSystem = {
        _rng: () => 0.5, // 浮动系数 0.8+0.5*0.4=1.0 → 每次命中恰为 20 伤害
        applyDamage: (entity, dmg) => { entity.getComponent('stats').hp -= dmg; },
        createSliceEffect() {}
      };
      const makeFoe = x => {
        const stats = { hp: 100, maxHp: 100 };
        return {
          type: 'enemy', isDead: false, isDying: false,
          getComponent: key => (key === 'transform' ? { position: { x, y: 32 } } : (key === 'stats' ? stats : null))
        };
      };
      // 沿射线路径依次排列 4 个敌人（间距 30px > 命中直径 40 内错位步进，按飞行先后逐个碰撞）
      const foes = [makeFoe(50), makeFoe(80), makeFoe(110), makeFoe(140)];
      system.entities = foes;
      system.sectorIsRanged = true;
      system.spawnSectorSlashEffect({ x: 0, y: 0 }, 0, 0, 0, 200);
      for (let frame = 0; frame < 30; frame += 1) system.updateSectorSlashEffects(1 / 60);
      return foes.map(f => f.getComponent('stats').hp);
    };

    // pierce=0：只射中第 1 个敌人（20 伤害），后 3 个满血
    expect(runPierce(0)).toEqual([80, 100, 100, 100]);
    // pierce=2：穿透 2 次额外目标 = 共射中前 3 个敌人各 20 伤害，第 4 个敌人不受影响
    expect(runPierce(2)).toEqual([80, 80, 80, 100]);
  });
});
