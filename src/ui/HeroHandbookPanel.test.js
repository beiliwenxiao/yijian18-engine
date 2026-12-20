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
import { HeroHandbookPanel } from './HeroHandbookPanel.js';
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

function tapDirection(panel, gamepad, direction) {
  pushStick(panel, gamepad, 0, 0);
  if (direction === 'right') return pushStick(panel, gamepad, 1, 0);
  if (direction === 'left') return pushStick(panel, gamepad, -1, 0);
  if (direction === 'up') return pushStick(panel, gamepad, 0, -1);
  return pushStick(panel, gamepad, 0, 1);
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

function makeEntries(count = 8) {
  return Array.from({ length: count }, (_, index) => ({
    heroId: `hero.${index + 1}`,
    name: `武将${index + 1}`,
    role: '将领',
    group: 'yellow',
    level: index + 1,
    rankId: null,
    encountered: true,
    statsVisible: true,
    stats: { strength: 10, agility: 10, constitution: 10, leadership: 10, intelligence: 10, politics: 10 },
    skillIds: [],
    collection: {},
    protected: false
  }));
}

function makePanel(entries = makeEntries()) {
  const onClose = vi.fn();
  const panel = new HeroHandbookPanel({
    x: 60,
    y: 60,
    getEntries: () => entries,
    onClose
  });
  return { panel, onClose, entries };
}

describe('HeroHandbookPanel 渲染与焦点收集', () => {
  it('渲染后收集关闭/页签/行/翻页焦点，未用手柄不高亮', () => {
    const { panel } = makePanel();
    panel.open();
    panel.render(createFakeCtx());
    const kinds = panel._focusables.map(item => item.kind);
    expect(kinds.filter(kind => kind === 'tab')).toHaveLength(5);
    expect(kinds.filter(kind => kind === 'row')).toHaveLength(6);
    expect(kinds).toContain('close');
    expect(kinds).toContain('prev');
    expect(kinds).toContain('next');
    expect(panel._gamepadFocusIndex).toBe(-1);
  });

  it('无选中条目（空分组）时同样收集焦点并正常返回', () => {
    const { panel } = makePanel([]);
    panel.open();
    expect(() => panel.render(createFakeCtx())).not.toThrow();
    expect(panel._focusables.map(item => item.kind)).toEqual(['close', 'tab', 'tab', 'tab', 'tab', 'tab', 'prev', 'next']);
  });
});

describe('HeroHandbookPanel 模态与手柄焦点导航', () => {
  it('鼠标左键：面板内点击选中/翻页/关闭；标题栏与面板外返回 false', () => {
    const { panel, onClose, entries } = makePanel();
    panel.open();
    const ctx = createFakeCtx();
    panel.render(ctx);

    const outside = makeInputManager({ x: 5, y: 5 });
    expect(panel.handleInput({ inputManager: outside })).toBe(false);
    expect(outside.state.handled).toBe(false);

    const titleBar = panel.getTitleBarRect();
    const drag = makeInputManager({ x: titleBar.x + 4, y: titleBar.y + 4 });
    expect(panel.handleInput({ inputManager: drag })).toBe(false);
    expect(drag.state.handled).toBe(false);

    const row = panel._rows[1];
    const rowClick = makeInputManager({ x: row.x + 4, y: row.y + 4 });
    expect(panel.handleInput({ inputManager: rowClick })).toBe(true);
    expect(panel.selectedId).toBe(entries[1].heroId);
    expect(rowClick.state.handled).toBe(true);

    const nextClick = makeInputManager({
      x: panel._nextPage.x + 4, y: panel._nextPage.y + 4
    });
    expect(panel.handleInput({ inputManager: nextClick })).toBe(true);
    expect(panel.page).toBe(1);

    const close = panel._closeRect;
    const closeClick = makeInputManager({ x: close.x + 4, y: close.y + 4 });
    expect(panel.handleInput({ inputManager: closeClick })).toBe(true);
    expect(panel.visible).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('手柄：左摇杆移动焦点、A 切分组/选武将/翻页、B 关闭', () => {
    const { panel, onClose, entries } = makePanel();
    panel.open();
    const ctx = createFakeCtx();
    panel.render(ctx);
    const gamepad = makeGamepad();
    pushStick(panel, gamepad, 0, 0); // 采集基线

    // 焦点顺序：close(0) → all(1) → yellow(2)
    pushStick(panel, gamepad, 1, 0);
    expect(panel._gamepadFocusIndex).toBe(0);
    tapDirection(panel, gamepad, 'right');
    tapDirection(panel, gamepad, 'right');
    expect(panel._gamepadFocusIndex).toBe(2);
    pressButton(panel, gamepad, PadButton.A);
    expect(panel.group).toBe('yellow');

    // 6 个页签 + 关闭共 6 项在前，行从索引 6 开始
    panel.render(ctx);
    tapDirection(panel, gamepad, 'right'); // 3
    tapDirection(panel, gamepad, 'right'); // 4
    tapDirection(panel, gamepad, 'right'); // 5
    tapDirection(panel, gamepad, 'right'); // 6 第一行
    expect(panel._gamepadFocusIndex).toBe(6);
    pressButton(panel, gamepad, PadButton.A);
    expect(panel.selectedId).toBe(entries[0].heroId);

    // 总焦点 = 1 close + 5 tabs + 6 rows + prev + next = 14；next 在索引 13
    for (let index = 0; index < 7; index += 1) tapDirection(panel, gamepad, 'right');
    expect(panel._gamepadFocusIndex).toBe(13);
    pressButton(panel, gamepad, PadButton.A);
    expect(panel.page).toBe(1);
    panel.render(ctx);
    // 第二页只剩 2 行，焦点被钳制到 1 close+5 tabs+2 rows+prev+next=10 项的范围内
    expect(panel._gamepadFocusIndex).toBeLessThanOrEqual(panel._focusables.length - 1);
    // 回到上一页：在第二页焦点索引需位于 prev 项（8）；此处直接向左找到 prev
    panel._gamepadFocusIndex = panel._focusables.findIndex(item => item.kind === 'prev');
    pressButton(panel, gamepad, PadButton.A);
    expect(panel.page).toBe(0);

    pressButton(panel, gamepad, PadButton.B);
    expect(panel.visible).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
