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

/**
 * WorldMapHitTest.test.js
 * 大地图命中纯函数层：矩形/按钮/底栏/多选条/抽屉/小地图/浮层/遭遇/标记最近命中。
 */

import { describe, it, expect } from 'vitest';
import {
  pointInRect,
  hitButtonRects,
  hitBar,
  hitSelectionBar,
  hitDrawer,
  hitMinimap,
  hitOverlay,
  hitEncounter,
  findMarker
} from './WorldMapHitTest.js';

const rect = (x, y, w, h) => ({ x, y, w, h });

describe('WorldMapHitTest · 基础矩形与按钮', () => {
  it('pointInRect 含边界', () => {
    const r = rect(10, 20, 30, 40);
    expect(pointInRect(10, 20, r)).toBe(true);
    expect(pointInRect(40, 60, r)).toBe(true);
    expect(pointInRect(41, 60, r)).toBe(false);
    expect(pointInRect(0, 0, null)).toBe(false);
  });

  it('hitButtonRects 返回命中的按钮名', () => {
    const rects = { close: rect(100, 0, 20, 20), zoomIn: rect(70, 0, 20, 20) };
    expect(hitButtonRects(rects, 105, 5)).toBe('close');
    expect(hitButtonRects(rects, 75, 5)).toBe('zoomIn');
    expect(hitButtonRects(rects, 5, 5)).toBeNull();
  });

  it('hitBar：按钮 / 禁用吞点 / 底栏空白 / 外部', () => {
    const buttons = [
      { key: 'army', ...rect(0, 0, 20, 20) },
      { key: 'tech', ...rect(30, 0, 20, 20), disabled: true }
    ];
    const bar = rect(0, 0, 200, 30);
    expect(hitBar(buttons, bar, 5, 5)).toEqual({ type: 'button', key: 'army' });
    expect(hitBar(buttons, bar, 35, 5)).toEqual({ type: 'bar' });
    expect(hitBar(buttons, bar, 150, 5)).toEqual({ type: 'bar' });
    expect(hitBar(buttons, bar, 5, 100)).toBeNull();
  });
});

describe('WorldMapHitTest · 覆盖层（多选条 / 抽屉 / 小地图 / 浮层 / 遭遇）', () => {
  it('hitSelectionBar：可点项优先，其次体区，外部 null', () => {
    const bar = rect(0, 100, 300, 42);
    const items = [{ type: 'item', x: 200, y: 105, w: 40, h: 26, action: 'clear' }];
    expect(hitSelectionBar(items, bar, 205, 110)).toEqual(items[0]);
    expect(hitSelectionBar(items, bar, 10, 110)).toEqual({ type: 'body', action: null });
    expect(hitSelectionBar(items, bar, 10, 200)).toBeNull();
  });

  it('hitDrawer：外部 null / 宿主整块转发 / 抽屉项 / 体区', () => {
    const drawer = rect(300, 0, 200, 400);
    const items = [{ type: 'row', x: 310, y: 50, w: 100, h: 20 }];
    expect(hitDrawer(drawer, items, 10, 10)).toBeNull();
    expect(hitDrawer(drawer, items, 320, 55)).toEqual(items[0]);
    expect(hitDrawer(drawer, items, 450, 300)).toEqual({ type: 'body', action: null });
    expect(hitDrawer(drawer, items, 320, 55, { hosted: true }))
      .toEqual({ type: 'hostedArmy', action: null, x: 320, y: 55 });
  });

  it('hitMinimap：折叠态整个小钮即 toggle；展开态区分 toggle/body', () => {
    const mini = rect(800, 600, 196, 120);
    const toggle = rect(970, 606, 20, 20);
    expect(hitMinimap(mini, toggle, true, 810, 610)).toBe('toggle');
    expect(hitMinimap(mini, toggle, true, 500, 500)).toBeNull();
    expect(hitMinimap(mini, toggle, false, 975, 610)).toBe('toggle');
    expect(hitMinimap(mini, toggle, false, 850, 650)).toBe('body');
    expect(hitMinimap(mini, toggle, false, 100, 100)).toBeNull();
  });

  it('hitOverlay：外部 null / 按钮返回 type+unitId / 体区 body', () => {
    const overlay = rect(12, 12, 320, 256);
    const buttons = [{ type: 'order', unitId: 'army.a', x: 20, y: 200, w: 80, h: 24 }];
    expect(hitOverlay(overlay, buttons, 500, 500)).toBeNull();
    expect(hitOverlay(overlay, buttons, 30, 210)).toEqual({ type: 'order', unitId: 'army.a' });
    expect(hitOverlay(overlay, buttons, 200, 100)).toEqual({ type: 'body' });
  });

  it('hitEncounter 命中按钮矩形', () => {
    const rects = [{ x: 0, y: 0, w: 100, h: 40, choice: 'fight', enabled: true }];
    expect(hitEncounter(rects, 50, 20)).toBe(rects[0]);
    expect(hitEncounter(rects, 500, 500)).toBeNull();
  });
});

describe('WorldMapHitTest · findMarker', () => {
  it('取半径内最近的标记，超半径忽略', () => {
    const candidates = [
      { id: 'far', x: 0, y: 0 },
      { id: 'near', x: 0, y: 0 },
      { id: 'outside', x: 0, y: 0 }
    ];
    const screenById = {
      far: { x: 100, y: 100 },
      near: { x: 105, y: 100 },
      outside: { x: 130, y: 100 }
    };
    const found = findMarker(candidates, marker => screenById[marker.id], 102, 100, 16);
    expect(found?.id).toBe('near');
    expect(findMarker(candidates, marker => screenById[marker.id], 300, 300, 16)).toBeNull();
    expect(findMarker([], () => null, 0, 0, 16)).toBeNull();
  });
});
