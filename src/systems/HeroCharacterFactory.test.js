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
import { Entity } from '../ecs/Entity.js';
import { StatsComponent } from '../ecs/components/StatsComponent.js';
import { EquipmentComponent } from '../ecs/components/EquipmentComponent.js';
import { EquipmentSystem } from './EquipmentSystem.js';
import {
  applyHeroCharacterComponents,
  restoreHeroEquipment
} from './HeroCharacterFactory.js';

const SWORD = {
  id: 'iron_sword',
  name: '铁剑',
  type: 'equipment',
  subType: 'weapon',
  stats: { attack: 5 }
};

const BLADE = {
  id: 'han_ring_blade',
  name: '环首刀',
  type: 'equipment',
  subType: 'weapon',
  stats: { attack: 14, speed: 2 }
};

const ARMOR = {
  id: 'leather_armor',
  name: '皮甲',
  type: 'equipment',
  subType: 'armor',
  stats: { defense: 3 }
};

function makeHero(overrides = {}) {
  return {
    id: 'hero.test',
    name: '测试将',
    skillIds: ['cleave'],
    initialEquipment: { mainhand: 'iron_sword', armor: 'leather_armor' },
    ...overrides
  };
}

function makeEntity({ hero = makeHero() } = {}) {
  const entity = new Entity('hero.test', 'enemy');
  entity.addComponent(new StatsComponent({
    maxHp: 120, attack: 5, defense: 3, speed: 90,
    attributes: { strength: 50, agility: 50, constitution: 50 }
  }));
  applyHeroCharacterComponents(entity, hero, {
    resolveItemDefinition: id => ({
      iron_sword: SWORD,
      han_ring_blade: BLADE,
      leather_armor: ARMOR
    })[id] || null
  });
  return entity;
}

describe('HeroCharacterFactory 英雄初始装备', () => {
  it('初始装备只加成一次：波才口径 5 攻 3 防 + 剑/甲 = 10 攻 6 防', () => {
    const entity = makeEntity();
    const stats = entity.getComponent('stats');
    expect(stats.attack).toBe(10);
    expect(stats.defense).toBe(6);
    expect(entity.getComponent('equipment').getEquipment('mainhand').id).toBe('iron_sword');
    expect(entity._heroInitialEquipmentApplied).toBe(true);
  });

  it('重复应用英雄组件不重复发放/加成初始装备', () => {
    const entity = makeEntity();
    const hero = makeHero();
    applyHeroCharacterComponents(entity, hero, {
      resolveItemDefinition: id => ({ iron_sword: SWORD, leather_armor: ARMOR })[id] || null
    });
    expect(entity.getComponent('stats').attack).toBe(10);
    expect(entity.getComponent('stats').defense).toBe(6);
  });
});

describe('restoreHeroEquipment 读档差量恢复', () => {
  it('用存档整表替换并扣除旧初始加成，不与初始装备叠加', () => {
    const entity = makeEntity();
    const stats = entity.getComponent('stats');
    const equipmentSystem = new EquipmentSystem();
    const result = restoreHeroEquipment(entity, {
      mainhand: { ...BLADE }
    }, { equipmentSystem });
    expect(result.ok).toBe(true);
    const equipment = entity.getComponent('equipment');
    expect(equipment.getEquipment('mainhand').id).toBe('han_ring_blade');
    // 旧皮甲已不在存档整表中，必须清空，不能继续保留。
    expect(equipment.getEquipment('armor')).toBeNull();
    expect(stats.attack).toBe(19);
    expect(stats.defense).toBe(3);
    expect(stats.speed).toBe(92);
  });

  it('空装备表也会移除全部初始装备并还原面板', () => {
    const entity = makeEntity();
    const stats = entity.getComponent('stats');
    const result = restoreHeroEquipment(entity, {}, {
      equipmentSystem: new EquipmentSystem()
    });
    expect(result.ok).toBe(true);
    expect(entity.getComponent('equipment').getEquipment('mainhand')).toBeNull();
    expect(stats.attack).toBe(5);
    expect(stats.defense).toBe(3);
  });

  it('缺少装备系统时拒绝只换装备不结算属性', () => {
    const entity = makeEntity();
    const before = entity.getComponent('stats').attack;
    const result = restoreHeroEquipment(entity, { mainhand: { ...BLADE } });
    expect(result).toMatchObject({ ok: false, code: 'equipmentSystemUpdateRequired' });
    expect(entity.getComponent('stats').attack).toBe(before);
    expect(entity.getComponent('equipment').getEquipment('mainhand').id).toBe('iron_sword');
  });

  it('definitionId 快照通过解析器还原完整物品', () => {
    const entity = makeEntity({ hero: makeHero({ initialEquipment: {} }) });
    const result = restoreHeroEquipment(entity, {
      mainhand: { definitionId: 'han_ring_blade' }
    }, {
      equipmentSystem: new EquipmentSystem(),
      resolveItemDefinition: id => (id === 'han_ring_blade' ? BLADE : null)
    });
    expect(result.ok).toBe(true);
    expect(entity.getComponent('equipment').getEquipment('mainhand')).toMatchObject({
      id: 'han_ring_blade', stats: { attack: 14 }
    });
    expect(entity.getComponent('stats').attack).toBe(19);
  });
});
