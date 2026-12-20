/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-10-30
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 ************************************************************/

/**
 * S02 附身张角技能装配（_syncZhangjiaoSkills）单测。
 * 2026-11-29 用户裁定收敛：快捷栏只有 3 个技能槽（按键 3/4/5）——张角固定装配
 * 三只标志技能（寒冰指/火焰掌/烈焰掌），6/7 回血/打坐槽保持为空（不再显示错误技能）；
 * 技能集归张角实体，切回主角自然不再显示。验证：三技能装配、职衔、缓存复用、容错。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { S02ArmyRescueCoordinator } from '../example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js';

const ZHANGJIAO_SKILLS = ['ice_finger', 'flame_palm', 'inferno_palm'];

function makeSkillDefinition(id) {
  const view = { id, name: id, description: '', category: 'attack', targeting: 'position', params: { range: 300 }, costs: { mp: 10 }, vfx: { effect: id } };
  return { id, resolveVariant: () => ({ ...view }) };
}

function makeSkillRegistry() {
  return {
    get: id => (ZHANGJIAO_SKILLS.includes(id) ? makeSkillDefinition(id) : null),
    has: id => ZHANGJIAO_SKILLS.includes(id)
  };
}

const skillView = id => ({ id, name: id, type: 'active', targeting: 'position', range: 300, manaCost: 10 });

function makeEntity({ withCombat = true, withEquipment = true, skills = [], loadout = null, available = [] } = {}) {
  return {
    id: `entity-${Math.random().toString(36).slice(2, 8)}`,
    availableSkillIds: available,
    _components: {
      transform: { position: { x: 0, y: 0 } },
      movement: { velocity: { x: 0, y: 0 } },
      stats: { hp: 100, maxHp: 100, speed: 100 },
      ...(withEquipment ? {
        equipment: {
          equips: [],
          equip(slot, item) { this.equips.push({ slot, item }); return null; },
          getEquipment(slot) { return this.equips.filter(e => e.slot === slot).pop()?.item || null; }
        }
      } : {}),
      ...(withCombat ? {
        combat: {
          skills: skills.map(skillView),
          skillCooldowns: new Map([['flame_palm', 123]]),
          skillLoadout: loadout,
          addSkill(skill) { this.skills.push(skill); }
        }
      } : {})
    },
    getComponent(key) { return this._components[key] || null; }
  };
}

function makeScene(protagonist) {
  return {
    playerEntity: protagonist,
    currentSceneId: 'S02',
    context: { player: { entity: protagonist }, entities: { add: () => {} }, ui: { layout: { bindPlayer: () => {} } } },
    _playerFactory: { configurePlayer: () => {} },
    entityFactory: { createPlayer: () => makeEntity({ withCombat: true }) },
    gameLoader: {
      blackboard: { get: () => null },
      triggerSystem: { fire: () => {} },
      skillRegistry: makeSkillRegistry(),
      getRegistry(name) {
        if (name === 'items') {
          return {
            get: id => (id === 'weapon.peachwood_staff'
              ? { id, subType: 'weapon', stats: { attack: 2 } }
              : null)
          };
        }
        return { get: () => null };
      }
    },
    floatingTextManager: { add: () => {} },
    _showScreenTip: () => {}
  };
}

describe('S02 附身张角技能装配（三技能固定槽，2026-11-29）', () => {
  it('新建路径：三只标志技能固定装配（寒冰指/火焰掌/烈焰掌），冷却表独立', () => {
    const protagonist = makeEntity({
      skills: ['flame_palm'],
      loadout: ['flame_palm', null, null],
      available: ['flame_palm']
    });
    const scene = makeScene(protagonist);
    const coordinator = new S02ArmyRescueCoordinator(scene);
    const zhangjiao = coordinator._ensureZhangjiaoEntity(protagonist);
    const combat = zhangjiao.getComponent('combat');
    assert.deepEqual(combat.skills.map(s => s.id), ZHANGJIAO_SKILLS);
    assert.deepEqual(combat.skillLoadout, [...ZHANGJIAO_SKILLS]);
    assert.deepEqual(zhangjiao.availableSkillIds, [...ZHANGJIAO_SKILLS]);
    // 冷却表独立：仅保留自身已有冷却且限已装配技能（重附身不清空）
    assert.equal(combat.skillCooldowns.size, 1);
    assert.equal(combat.skillCooldowns.get('flame_palm'), 123);
    // 主角解锁进度不影响张角技能集（固定三技能）
    assert.equal(combat.skills.length, 3);
  });

  it('缓存复用路径：再次附身同一实体并重放装配（幂等）', () => {
    const protagonist = makeEntity({ skills: ['flame_palm'], loadout: ['flame_palm', null, null] });
    const scene = makeScene(protagonist);
    const coordinator = new S02ArmyRescueCoordinator(scene);
    const zhangjiao = coordinator._ensureZhangjiaoEntity(protagonist);
    assert.deepEqual(zhangjiao.getComponent('combat').skills.map(s => s.id), ZHANGJIAO_SKILLS);
    const reused = coordinator._ensureZhangjiaoEntity(protagonist);
    assert.equal(reused, zhangjiao, '同一缓存实体');
    assert.deepEqual(reused.getComponent('combat').skills.map(s => s.id), ZHANGJIAO_SKILLS);
    assert.deepEqual(reused.getComponent('combat').skillLoadout, [...ZHANGJIAO_SKILLS]);
  });

  it('张角职业头衔：classTitle=大贤良师（PlayerInfoPanel classTitle 优先于类型映射）', () => {
    const protagonist = makeEntity({ skills: ['flame_palm'] });
    const scene = makeScene(protagonist);
    const coordinator = new S02ArmyRescueCoordinator(scene);
    const zhangjiao = coordinator._ensureZhangjiaoEntity(protagonist);
    assert.equal(zhangjiao.classTitle, '大贤良师');
    assert.equal(zhangjiao.name, '张角');
  });

  it('张角无 combat 组件：返回 false 不崩溃', () => {
    const protagonist = makeEntity({ skills: ['flame_palm'] });
    const scene = makeScene(protagonist);
    const coordinator = new S02ArmyRescueCoordinator(scene);
    assert.equal(coordinator._syncZhangjiaoSkills(protagonist, makeEntity({ withCombat: false })), false);
  });

  it('桃木杖注入：创建路径 equip mainhand（subType weapon，attack +2）', () => {
    const protagonist = makeEntity({ skills: ['flame_palm'] });
    const scene = makeScene(protagonist);
    const coordinator = new S02ArmyRescueCoordinator(scene);
    const zhangjiao = coordinator._ensureZhangjiaoEntity(protagonist);
    const mainhand = zhangjiao.getComponent('equipment').getEquipment('mainhand');
    assert.equal(mainhand?.id, 'weapon.peachwood_staff');
    assert.equal(mainhand?.subType, 'weapon');
    assert.deepEqual(mainhand?.stats, { attack: 2 });
  });
});
