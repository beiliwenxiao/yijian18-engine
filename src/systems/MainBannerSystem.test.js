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
import { MainBannerSystem, MAIN_BANNER_TROPHY_ITEM_ID } from './MainBannerSystem.js';
import { ArmyCommandSystem } from './ArmyCommandSystem.js';
import { MovementComponent } from '../ecs/components/MovementComponent.js';
import {
  ISO45_CAMP_ELLIPSE,
  buildNormalizedFencePresetVertices
} from '../core/blueprint/BlueprintFenceGeometry.js';

function makeEntity(id, x, y, {
  type = 'enemy',
  width = 48,
  height = 64,
  armyId = null,
  factionId = 'yellow_turban',
  faction = 'ally',
  isCommander = false,
  direction = null,
  velocity = null
} = {}) {
  const position = { x, y };
  const transform = {
    position,
    setPosition(nx, ny) { position.x = nx; position.y = ny; }
  };
  const sprite = { width, height, scale: 1 };
  if (direction) sprite.direction = direction;
  const movement = velocity ? { velocity: { x: velocity.x || 0, y: velocity.y || 0 } } : null;
  const member = armyId ? { armyId, unitClass: 'melee' } : null;
  const components = new Map([
    ['transform', transform],
    ['sprite', sprite],
    ['squadMember', member],
    ['movement', movement]
  ]);
  return {
    id,
    type,
    name: id,
    isDead: false,
    isDying: false,
    isBoss: isCommander,
    tags: [],
    factionId,
    faction,
    getComponent: name => components.get(name) || null,
    addComponent: component => {
      if (!component?.type) return;
      components.set(component.type, component);
    }
  };
}

function makeScene() {
  const store = {
    all: [],
    add(entity) { this.all.push(entity); },
    addEquipmentItem() {},
    remove(entity) {
      const index = this.all.indexOf(entity);
      if (index >= 0) this.all.splice(index, 1);
    }
  };
  const player = makeEntity('player', 100, 100, { type: 'player', factionId: 'yellow_turban', faction: 'ally' });
  player.name = '女骑士';
  const soldier = makeEntity('soldier', 140, 100, { armyId: 'army-player' });
  const enemy = makeEntity('enemy', 600, 100, { factionId: 'han_government', faction: 'hostile' });
  store.add(player);
  store.add(soldier);
  store.add(enemy);
  const dropped = [];
  const armySystem = new ArmyCommandSystem({});
  armySystem.setPlayerArmyId('army-player');
  armySystem.setCompanionStanceProvider(() => 'escort');
  const scene = {
    entityStore: store,
    entityFactory: {
      createNPC(data) {
        return makeEntity(data.id, data.position.x, data.position.y, {
          type: 'npc',
          width: data.sprite?.width || 32,
          height: data.sprite?.height || 32,
          factionId: data.faction,
          faction: data.faction
        });
      }
    },
    itemRuntimeFactory: {
      createGroundDropProjection(payload) {
        const ground = { id: payload.entityId, payload };
        dropped.push(ground);
        return ground;
      }
    },
    armyCommandFlow: { system: armySystem },
    playerEntity: player,
    playerArmyId: 'army-player',
    companionSquadSystem: { getArmyId: () => 'army-player' },
    battleReportSystem: { updateRealtime() {}, noteRealtimeEvent() {} }
  };
  return { scene, player, soldier, enemy, store, armySystem, dropped };
}

describe('MainBannerSystem 主将大旗（也是小兵）', () => {
  it('每军建立大旗并登记进军团姿态机：初始落位在主将背后，速度与普通小兵同速，不占军队人数', () => {
    const { scene, player, armySystem } = makeScene();
    player.getComponent('sprite').direction = 'left'; // 主将朝左 → 初始落位在右侧（即使敌人在右）
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const banner = system.getBanner('army-player');
    expect(banner).not.toBeNull();
    expect(banner.entity.isMainBanner).toBe(true);
    const pos = banner.entity.getComponent('transform').position;
    expect(pos.x).toBeGreaterThan(player.getComponent('transform').position.x + 30);
    expect(pos.y).toBeCloseTo(100, 3);
    // 移动组件：与小兵同速（90），无 combat 组件（无攻击力）
    const movement = banner.entity.getComponent('movement');
    expect(movement).toBeInstanceOf(MovementComponent);
    expect(movement.speed).toBe(90);
    expect(banner.entity.getComponent('combat')).toBeNull();
    // 姿态机登记：isMainBanner 单位，初始姿态跟军团名册（escort），落队尾阵位
    const unit = armySystem.units.get(banner.entity.id);
    expect(unit?.isMainBanner).toBe(true);
    expect(unit?.formationIndex).toBe(9999);
    expect(banner.entity.getComponent('commandState')?.stance).toBe('escort');
    // 不占军队人数
    expect(armySystem.getUnitCount()).toBe(0);
    expect(armySystem.getAliveUnitCount()).toBe(0);
    expect(armySystem.hasAliveUnits()).toBe(false);
  });

  it('非玩家军团跟随组内将领（Boss），而非军队质心', () => {
    const { scene, store } = makeScene();
    const commander = makeEntity('han-commander', 600, 100, {
      armyId: 'army-han',
      factionId: 'han_government',
      faction: 'hostile',
      isCommander: true
    });
    const hanSoldier = makeEntity('han-soldier', 640, 100, {
      armyId: 'army-han',
      factionId: 'han_government',
      faction: 'hostile'
    });
    store.add(commander);
    store.add(hanSoldier);
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const banner = system.getBanner('army-han');
    expect(banner).not.toBeNull();
    const pos = banner.entity.getComponent('transform').position;
    // 最近敌军在左侧（玩家/士兵）→ 初始落位在将领右侧后方
    expect(pos.x).toBeGreaterThan(commander.getComponent('transform').position.x);
  });

  it('大旗阵亡必定掉落「XXX的主将大旗」并从军团注销；军队仍有兵会重立大旗', () => {
    const { scene, armySystem, dropped } = makeScene();
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const banner = system.getBanner('army-player');
    const entityId = banner.entity.id;
    expect(armySystem.units.has(entityId)).toBe(true);

    banner.entity.isDead = true;
    system.update(0.1);
    expect(dropped).toHaveLength(1);
    expect(dropped[0].payload.runtimeState.definitionId).toBe(MAIN_BANNER_TROPHY_ITEM_ID);
    expect(dropped[0].payload.runtimeState.mutable.customName).toBe('女骑士的主将大旗');
    // 旧实体已注销；军队仍有兵 → 新建大旗并登记
    const rebuilt = system.getBanner('army-player');
    expect(rebuilt).not.toBe(banner);
    expect(rebuilt.entity.isDead).not.toBe(true);
    expect(armySystem.units.get(entityId)?.entity).toBe(rebuilt.entity);
    expect(armySystem.getUnitCount()).toBe(0);
  });

  it('主将阵亡 → 大旗倒旗并退出姿态机；主将复活 → 重新立起并登记', () => {
    const { scene, player, armySystem } = makeScene();
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const banner = system.getBanner('army-player');
    const entityId = banner.entity.id;

    player.isDead = true;
    system.update(0.1);
    expect(banner.fallen).toBe(true);
    expect(banner.entity.bannerFallen).toBe(true);
    expect(banner.entity.getComponent('transform').rotation).toBeCloseTo(Math.PI / 2);
    expect(armySystem.units.has(entityId)).toBe(false);

    player.isDead = false;
    system.update(0.1);
    expect(banner.fallen).toBe(false);
    expect(banner.entity.bannerFallen).toBe(false);
    expect(banner.entity.getComponent('transform').rotation).toBe(0);
    expect(armySystem.units.has(entityId)).toBe(true);
    expect(armySystem.units.get(entityId)?.isMainBanner).toBe(true);
  });

  it('大旗阴影只按扛旗小兵体型（40×52），不按 132×160 旗面精灵', () => {
    const { scene } = makeScene();
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const entity = system.getBanner('army-player').entity;
    expect(entity.shadowProfile).toMatchObject({ bodyWidth: 40, bodyHeight: 52 });
  });

  it('影响范围半径为营地半径同大（2026-12-31 缩小）；形状为与圆营预设同源的斜 45° 椭圆（非正圆）', () => {
    const { scene, soldier } = makeScene();
    scene.campFoundation = { getCampRadius: () => 900 };
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const info = system.getCommandRangeInfo();
    expect(info.radius).toBe(900);
    expect(info.ellipse).toBe(ISO45_CAMP_ELLIPSE);
    expect(info.ellipse.a).toBeGreaterThan(info.ellipse.b);
    expect(info.ellipse.a).toBeLessThan(1); // 已含斜 45° 投影与 0.7 收缩
    // 玩法判定（指挥笼罩）返回同一椭圆与半径
    const aura = system.getCommandAuraForEntity(soldier);
    expect(aura).toMatchObject({ radius: 900, ellipse: ISO45_CAMP_ELLIPSE });
    // 椭圆与圆营预设顶点同源：每个归一化顶点都落在椭圆上
    const { a, b, cos, sin } = ISO45_CAMP_ELLIPSE;
    for (const [x, y] of buildNormalizedFencePresetVertices('circle')) {
      const u = x * cos + y * sin;
      const v = -x * sin + y * cos;
      expect((u / a) ** 2 + (v / b) ** 2).toBeCloseTo(1, 2);
    }
    // 无营地系统：回退 config.commandRadius（默认 780，可由构造参数覆盖）
    const bare = new MainBannerSystem(makeScene().scene, { commandRadius: 600 });
    bare.update(0.1);
    expect(bare.getCommandRangeInfo().radius).toBe(600);
    const fallback = new MainBannerSystem(makeScene().scene);
    fallback.update(0.1);
    expect(fallback.getCommandRangeInfo().radius).toBe(780);
    // 营地系统只有 campRadius 字段（无 getCampRadius 方法）时同样按营地半径读取
    const fieldScene = makeScene();
    fieldScene.scene.campFoundation = { campRadius: 700 };
    const fieldSystem = new MainBannerSystem(fieldScene.scene);
    fieldSystem.update(0.1);
    expect(fieldSystem.getCommandRangeInfo().radius).toBe(700);
  });

  it('绘制影响范围：按椭圆半轴、camera.zoom 与朝向画屏幕层椭圆（随地图缩放改变大小）', () => {
    const { scene } = makeScene();
    scene.campFoundation = { getCampRadius: () => 800 };
    scene.camera = { zoom: 1.5, worldToScreen: (x, y) => ({ x: x + 640, y: y + 360 }) };
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const pos = system.getBanner('army-player').entity.getComponent('transform').position;
    const ellipses = [];
    let arcs = 0;
    const ctx = {
      globalAlpha: 1,
      strokeStyle: '',
      lineWidth: 1,
      save() {},
      restore() {},
      beginPath() {},
      stroke() {},
      setLineDash() {},
      arc() { arcs++; },
      ellipse(...args) { ellipses.push(args); }
    };
    expect(system.render(ctx)).toBe(true);
    expect(arcs).toBe(0);
    expect(ellipses).toHaveLength(2); // 柔光垫底 + 亮金虚线主圈
    const screen = scene.camera.worldToScreen(pos.x, pos.y);
    for (const call of ellipses) {
      expect(call[0]).toBeCloseTo(screen.x, 5);
      expect(call[1]).toBeCloseTo(screen.y, 5);
      expect(call[2]).toBeCloseTo(ISO45_CAMP_ELLIPSE.a * 800 * 1.5, 5);
      expect(call[3]).toBeCloseTo(ISO45_CAMP_ELLIPSE.b * 800 * 1.5, 5);
      expect(call[4]).toBeCloseTo(ISO45_CAMP_ELLIPSE.rotation, 5);
    }
  });
});
