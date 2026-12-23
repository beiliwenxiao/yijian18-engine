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
import { MainBannerSystem, MAIN_BANNER_MODES } from './MainBannerSystem.js';

function makeEntity(id, x, y, {
  type = 'enemy',
  width = 48,
  height = 64,
  armyId = null,
  factionId = 'yellow_turban',
  faction = 'ally',
  isCommander = false
} = {}) {
  const position = { x, y };
  const transform = {
    position,
    setPosition(nx, ny) { position.x = nx; position.y = ny; }
  };
  const sprite = { width, height, scale: 1 };
  const member = armyId ? { armyId, unitClass: 'melee' } : null;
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
    getComponent: name => {
      if (name === 'transform') return transform;
      if (name === 'sprite') return sprite;
      if (name === 'squadMember') return member;
      return null;
    }
  };
}

function makeScene() {
  const store = {
    all: [],
    add(entity) { this.all.push(entity); },
    remove(entity) {
      const index = this.all.indexOf(entity);
      if (index >= 0) this.all.splice(index, 1);
    }
  };
  const player = makeEntity('player', 100, 100, { type: 'player', factionId: 'yellow_turban', faction: 'ally' });
  const soldier = makeEntity('soldier', 140, 100, { armyId: 'army-player' });
  const enemy = makeEntity('enemy', 600, 100, { factionId: 'han_government', faction: 'hostile' });
  store.add(player);
  store.add(soldier);
  store.add(enemy);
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
    playerEntity: player,
    playerArmyId: 'army-player',
    companionSquadSystem: { getArmyId: () => 'army-player' },
    battleReportSystem: { updateRealtime() {}, noteRealtimeEvent() {} }
  };
  return { scene, player, soldier, enemy, store };
}

describe('MainBannerSystem 主将大旗', () => {
  it('每军建立大旗：默认跟随主将（玩家实体），锚点落在主将背离敌人一侧', () => {
    const { scene, player } = makeScene();
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const banner = system.getBanner('army-player');
    expect(banner).not.toBeNull();
    expect(banner.mode).toBe(MAIN_BANNER_MODES.FOLLOW);
    expect(system.getBannerMode('army-player')).toBe('follow');
    const pos = banner.entity.getComponent('transform').position;
    // 敌人位于右方（x=600）→ 大旗在玩家后方（左侧）
    expect(pos.x).toBeLessThan(player.getComponent('transform').position.x);
    expect(Math.abs(pos.y - 100)).toBeLessThan(0.001);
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
    // 最近敌军在左侧（玩家/士兵）→ 大旗落在将领右侧后方
    expect(pos.x).toBeGreaterThan(commander.getComponent('transform').position.x);
  });

  it('切到「停在原地」不再移动；切回「跟随主将」重新追赶主将', () => {
    const { scene, player, soldier } = makeScene();
    const system = new MainBannerSystem(scene, {
      bannerSpeed: 100,
      followCatchUpSpeed: 200,
      followCatchUpDistance: 100
    });
    system.update(0.1);
    const banner = system.getBanner('army-player');
    const pos = banner.entity.getComponent('transform').position;
    const startX = pos.x;

    // 主将与士兵整体右移：跟随锚点随之右移
    player.getComponent('transform').setPosition(500, 100);
    soldier.getComponent('transform').setPosition(540, 100);

    expect(system.setBannerMode('army-player', 'hold')).toMatchObject({ ok: true, mode: 'hold' });
    expect(system.getBannerMode('army-player')).toBe('hold');
    for (let i = 0; i < 6; i += 1) system.update(0.25);
    expect(pos.x).toBeCloseTo(startX, 5);
    expect(pos.y).toBeCloseTo(100, 5);

    expect(system.setBannerMode('army-player', 'follow')).toMatchObject({ ok: true, mode: 'follow' });
    for (let i = 0; i < 6; i += 1) system.update(0.25);
    expect(pos.x).toBeGreaterThan(startX + 100);
  });

  it('模式校验：非法模式返回 invalidMode；不存在的大旗返回 bannerNotFound', () => {
    const { scene } = makeScene();
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    expect(system.setBannerMode('army-player', 'bogus')).toMatchObject({ ok: false, code: 'invalidMode' });
    expect(system.setBannerMode('army-missing', 'hold')).toMatchObject({ ok: false, code: 'bannerNotFound' });
    expect(system.getBannerMode('army-missing')).toBe('follow');
  });

  it('包围盒命中/选中/取消；大旗阵亡后自动清除选中', () => {
    const { scene } = makeScene();
    const system = new MainBannerSystem(scene);
    system.update(0.1);
    const banner = system.getBanner('army-player');
    const pos = banner.entity.getComponent('transform').position;
    // 新主将大旗精灵（双马拉车 + 大旗）：旗面区域（底边上方 100px）可命中
    expect(system.pickBannerAt(pos.x, pos.y - 100)?.armyId).toBe('army-player');
    expect(system.pickBannerAt(pos.x + 500, pos.y)).toBeNull();
    expect(system.pickBannerAt(pos.x, pos.y + 40)).toBeNull();

    expect(system.selectBanner('army-player')?.armyId).toBe('army-player');
    expect(system.getSelectedArmyId()).toBe('army-player');
    expect(system.clearBannerSelection()).toBe(true);
    expect(system.getSelectedArmyId()).toBe(null);
    expect(system.clearBannerSelection()).toBe(false);

    // 重新选中后大旗阵亡 → 下次同步清除选中（军队仍有兵会重立大旗）
    system.selectBanner('army-player');
    banner.entity.isDead = true;
    system.update(0.1);
    expect(system.getSelectedArmyId()).toBe(null);
    expect(system.getBanner('army-player')).not.toBe(banner);
  });
});
