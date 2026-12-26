/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-20
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect, vi } from 'vitest';
import { LegionPanel } from './LegionPanel.js';
import { PadButton } from '../core/input/Xbox360Profile.js';

function createFakeCtx() {
  return new Proxy({
    canvas: { width: 1280, height: 720 },
    measureText: text => ({ width: String(text).length * 7 }),
    save() {},
    restore() {}
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    }
  });
}

function makeGamepad() {
  const state = { x: 0, y: 0, pressed: new Set() };
  return {
    state,
    get leftStick() { return { x: state.x, y: state.y }; },
    isButtonPressed: button => state.pressed.has(button)
  };
}

function pushStick(panel, gamepad, x = 0, y = 0) {
  gamepad.state.x = x;
  gamepad.state.y = y;
  return panel.handleInput({ gamepad });
}

function pressButton(panel, gamepad, button) {
  gamepad.state.pressed.add(button);
  panel.handleInput({ gamepad });
  gamepad.state.pressed.delete(button);
}

function makeInputManager({ x = 0, y = 0, button = 0 } = {}) {
  const state = { handled: false };
  return {
    state,
    isMouseClicked: () => true,
    isMouseClickHandled: () => state.handled,
    markMouseClickHandled: () => { state.handled = true; },
    getMousePosition: () => ({ x, y }),
    getMouseButton: () => button,
    mouse: { isTouch: false }
  };
}

function makePanel(overrides = {}) {
  const onPrisonerAction = vi.fn();
  const panel = new LegionPanel({
    x: 100,
    y: 100,
    width: 380,
    height: 300,
    getArmyInfo: () => ({
      name: '张角信众队',
      capacity: 100,
      alive: 50,
      stateText: '待命',
      onScreen: 50,
      screenCap: 50,
      reserve: 0,
      units: [{ label: '黄巾信众', count: 50 }],
      stances: [
        {
          key: 'expedition',
          label: '出征',
          children: [{ key: 'move', label: '行军' }, { key: 'siege', label: '围城' }]
        },
        { key: 'defend', label: '驻守', active: true },
        { key: 'camp', label: '扎营' }
      ]
    }),
    getGenerals: () => [{ entity: { id: 'e1', name: '张角' }, name: '张角', title: '大贤良师', selected: true }],
    getSupplies: () => ({ food: 100, copper: 200 }),
    getArmyBadge: () => ({ label: '张角信众队', unit: '信众', count: 50 }),
    getPrisonerInfo: () => overrides.prisoners || {
      armyId: 'army.player',
      atCity: false,
      visitedCity: false,
      count: 25,
      capacity: 100,
      targetArmies: [{ armyId: 'army.player' }],
      heroes: [],
      ownCapturedHeroes: []
    },
    onPrisonerAction,
    getBounds: () => ({ width: 1280, height: 720 }),
    ...overrides.options
  });
  return { panel, onPrisonerAction };
}

describe('LegionPanel 俘虏页批量与赎回入口', () => {
  it('批量档位在 1 / 10 / 全部之间循环，并决定释放/处决/押送数量', () => {
    const { panel, onPrisonerAction } = makePanel();
    const ctx = createFakeCtx();
    panel.open();
    panel._tab = 'prisoners';
    panel.render(ctx);

    const batchButton = panel._prisonerButtons.find(entry => entry.action === 'cycleBatch');
    expect(batchButton).toBeTruthy();
    const releaseAt = () => panel._prisonerButtons.find(entry => entry.action === 'release');

    expect(releaseAt().payload.count).toBe(1);
    panel.handleMouseClick(batchButton.x + 2, batchButton.y + 2);
    panel.render(ctx);
    expect(releaseAt().payload.count).toBe(10);
    const cycleAgain = panel._prisonerButtons.find(entry => entry.action === 'cycleBatch');
    panel.handleMouseClick(cycleAgain.x + 2, cycleAgain.y + 2);
    panel.render(ctx);
    expect(releaseAt().payload.count).toBe(25);

    const release = releaseAt();
    panel.handleMouseClick(release.x + 2, release.y + 2);
    expect(onPrisonerAction).toHaveBeenCalledWith('release', expect.objectContaining({
      armyId: 'army.player', count: 25
    }));
  });

  it('城市监狱：提回全部同时带普通与全部武将；释放/处决按批量档位', () => {
    const { panel } = makePanel({
      prisoners: {
        armyId: 'army.player',
        cityId: 'city.1',
        atCity: true,
        visitedCity: true,
        count: 12,
        capacity: 100,
        targetArmies: [{ armyId: 'army.player' }, { armyId: 'army.other' }],
        heroes: [{ heroId: 'hero.a', name: 'A', ransom: 1000 }],
        ownCapturedHeroes: []
      }
    });
    const ctx = createFakeCtx();
    panel.open();
    panel._tab = 'prisoners';
    panel._prisonerBatchIndex = 1;
    panel.render(ctx);
    const extract = panel._prisonerButtons.find(entry => entry.action === 'extract');
    expect(extract.disabled).not.toBe(true);
    expect(extract.payload.count).toBe(12);
    expect(extract.payload.heroIds).toEqual(['hero.a']);
    expect(panel._prisonerButtons.find(entry => entry.action === 'cityRelease').payload.count).toBe(10);
    expect(panel._prisonerButtons.find(entry => entry.action === 'cityExecute').payload.count).toBe(10);
  });

  it('只有武将的城市监狱/随军池仍可提回与押送；无普通俘虏时释放/处决置灰', () => {
    const ctx = createFakeCtx();
    const cityCase = makePanel({
      prisoners: {
        armyId: 'army.player',
        cityId: 'city.1',
        atCity: true,
        visitedCity: true,
        count: 0,
        capacity: 100,
        targetArmies: [{ armyId: 'army.player' }],
        heroes: [{ heroId: 'hero.a', name: 'A', ransom: 1000 }],
        ownCapturedHeroes: []
      }
    });
    cityCase.panel.open();
    cityCase.panel._tab = 'prisoners';
    cityCase.panel.render(ctx);
    expect(cityCase.panel._prisonerButtons.find(entry => entry.action === 'extract').disabled).not.toBe(true);
    expect(cityCase.panel._prisonerButtons.find(entry => entry.action === 'cityRelease').disabled).toBe(true);

    const fieldCase = makePanel({
      prisoners: {
        armyId: 'army.player',
        atCity: false,
        visitedCity: false,
        count: 0,
        capacity: 100,
        targetArmies: [{ armyId: 'army.player' }],
        heroes: [{ heroId: 'hero.a', name: 'A', ransom: 1000 }],
        ownCapturedHeroes: []
      }
    });
    fieldCase.panel.open();
    fieldCase.panel._tab = 'prisoners';
    fieldCase.panel.render(ctx);
    expect(fieldCase.panel._prisonerButtons.find(entry => entry.action === 'send').disabled).not.toBe(true);
    expect(fieldCase.panel._prisonerButtons.find(entry => entry.action === 'execute').disabled).toBe(true);
  });

  it('我方被俘武将区展示赎回按钮并转发 ownHeroRansom 动作', () => {
    const { panel, onPrisonerAction } = makePanel({
      prisoners: {
        armyId: 'army.player',
        atCity: false,
        visitedCity: false,
        count: 0,
        capacity: 100,
        targetArmies: [{ armyId: 'army.player' }],
        heroes: [],
        ownCapturedHeroes: [{ heroId: 'hero.player1', name: '张角', ransom: 2680, inTransit: false }]
      }
    });
    const ctx = createFakeCtx();
    panel.open();
    panel._tab = 'prisoners';
    panel.render(ctx);
    const ransom = panel._prisonerButtons.find(entry => entry.action === 'ownHeroRansom');
    expect(ransom).toBeTruthy();
    expect(ransom.payload).toEqual({ heroId: 'hero.player1' });
    panel.handleMouseClick(ransom.x + 2, ransom.y + 2);
    expect(onPrisonerAction).toHaveBeenCalledWith('ownHeroRansom', { heroId: 'hero.player1' });
  });
  it('我方被俘武将押送途中：赎回按钮置灰，鼠标与手柄均不触发', () => {
    const { panel, onPrisonerAction } = makePanel({
      prisoners: {
        armyId: 'army.player', atCity: false, count: 0, capacity: 100,
        targetArmies: [{ armyId: 'army.player' }], heroes: [],
        ownCapturedHeroes: [
          { heroId: 'hero.moving', name: '途中将', ransom: 1000, inTransit: true },
          { heroId: 'hero.idle', name: '在押将', ransom: 800, inTransit: false }
        ]
      }
    });
    const ctx = createFakeCtx();
    panel.open();
    panel._tab = 'prisoners';
    panel.render(ctx);
    const moving = panel._prisonerButtons.find(entry =>
      entry.action === 'ownHeroRansom' && entry.payload.heroId === 'hero.moving');
    const idle = panel._prisonerButtons.find(entry =>
      entry.action === 'ownHeroRansom' && entry.payload.heroId === 'hero.idle');
    expect(moving.disabled).toBe(true);
    expect(idle.disabled).not.toBe(true);

    panel.handleMouseClick(moving.x + 2, moving.y + 2);
    expect(onPrisonerAction).not.toHaveBeenCalled();

    // 手柄聚焦到禁用项并激活也不得触发
    panel._gamepadFocusIndex = panel._focusables.findIndex(entry =>
      entry.kind === 'prisoner' && entry.payload?.heroId === 'hero.moving');
    panel._activateGamepadFocus();
    expect(onPrisonerAction).not.toHaveBeenCalled();

    panel.handleMouseClick(idle.x + 2, idle.y + 2);
    expect(onPrisonerAction).toHaveBeenCalledWith('ownHeroRansom', { heroId: 'hero.idle' });
  });
});

describe('LegionPanel 模态与手柄焦点导航', () => {
  it('鼠标左键面板内消费并标记；标题栏/面板外返回 false 不吞拖拽', () => {
    const { panel } = makePanel();
    panel.open();
    const ctx = createFakeCtx();
    panel.render(ctx);

    const outside = makeInputManager({ x: 10, y: 10 });
    expect(panel.handleInput({ inputManager: outside })).toBe(false);
    expect(outside.state.handled).toBe(false);

    const titleBar = panel.getTitleBarRect();
    const drag = makeInputManager({ x: titleBar.x + 5, y: titleBar.y + 5 });
    expect(panel.handleInput({ inputManager: drag })).toBe(false);
    expect(drag.state.handled).toBe(false);

    const inside = makeInputManager({ x: panel.x + 30, y: panel.y + panel.height - 12 });
    expect(panel.handleInput({ inputManager: inside })).toBe(true);
    expect(inside.state.handled).toBe(true);
  });

  it('手柄左摇杆移动焦点、A 切换页签/循环批量、B 关闭', () => {
    const { panel } = makePanel();
    panel.open();
    const ctx = createFakeCtx();
    const gamepad = makeGamepad();
    panel.render(ctx);
    pushStick(panel, gamepad, 0, 0); // 采集基线，不触发切换

    pushStick(panel, gamepad, 1, 0); // 焦点到第 1 项（军团页签）
    expect(panel._gamepadFocusIndex).toBe(0);
    pushStick(panel, gamepad, 0, 0);
    pushStick(panel, gamepad, 1, 0); // 第 2 项（俘虏页签）
    expect(panel._gamepadFocusIndex).toBe(1);
    pressButton(panel, gamepad, PadButton.A);
    expect(panel._tab).toBe('prisoners');

    panel.render(ctx);
    // 焦点项：0..4 页签（军团/俘虏/营地/军功/图鉴），5 批量档位；
    // 当前焦点在索引 1（俘虏页签），右推 4 次到批量档位后 A 循环
    pushStick(panel, gamepad, 0, 0);
    pushStick(panel, gamepad, 1, 0);
    pushStick(panel, gamepad, 0, 0);
    pushStick(panel, gamepad, 1, 0);
    pushStick(panel, gamepad, 0, 0);
    pushStick(panel, gamepad, 1, 0);
    pushStick(panel, gamepad, 0, 0);
    pushStick(panel, gamepad, 1, 0);
    expect(panel._gamepadFocusIndex).toBe(5);
    const beforeBatch = panel._prisonerBatchIndex;
    pressButton(panel, gamepad, PadButton.A);
    expect(panel._prisonerBatchIndex).toBe((beforeBatch + 1) % 3);

    pressButton(panel, gamepad, PadButton.B);
    expect(panel.visible).toBe(false);
  });

  it('展开详情后焦点列表覆盖详情开关、将领、兵种名册折叠、军团军令与关闭（征兵已迁营地政令）', () => {
    const { panel } = makePanel();
    panel.open();
    panel._expanded = true;
    panel.render(createFakeCtx());
    const kinds = panel._focusables.map(item => item.kind);
    expect(kinds.filter(kind => kind === 'tab')).toHaveLength(5);
    expect(kinds).toContain('detail');
    expect(kinds).toContain('general');
    expect(kinds).toContain('units');
    expect(kinds.filter(kind => kind === 'stance')).toHaveLength(3);
    expect(kinds).not.toContain('recruit');
    expect(kinds[kinds.length - 1]).toBe('close');
  });

  it('出征一级按钮点击展开二级六项，点子项回调 onStanceSelect', () => {
    const onStanceSelect = vi.fn();
    const { panel } = makePanel({ options: { onStanceSelect } });
    panel.open();
    panel._expanded = true;
    const ctx = createFakeCtx();
    panel.render(ctx);
    const expedition = panel._stanceButtons.find(entry => entry.key === 'expedition');
    expect(expedition.children).toHaveLength(2);
    panel.handleMouseClick(expedition.x + 2, expedition.y + 2);
    panel.render(ctx);
    expect(panel._openOrderKey).toBe('expedition');
    expect(panel._orderChildButtons.map(entry => entry.key)).toEqual(['move', 'siege']);
    const siege = panel._orderChildButtons.find(entry => entry.key === 'siege');
    panel.handleMouseClick(siege.x + 2, siege.y + 2);
    expect(onStanceSelect).toHaveBeenCalledWith('siege');
    expect(panel._openOrderKey).toBe(null);
  });
});
