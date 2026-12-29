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
 * WorldMapCommandController.test.js
 * 大地图指令环/多选条的命令定义派生（军令目录）与点击动作解析（Controller 纯函数）。
 */

import { describe, it, expect } from 'vitest';
import {
  buildWorldMapRingTabs,
  buildWorldMapExpeditionTabs,
  resolveRingHitAction,
  buildSelectionBarButtons,
  buildBatchOrderPayload
} from './WorldMapCommandController.js';

const itemHit = (key, extra = {}) => ({ kind: 'item', key, ...extra });

describe('指令环页签（由军令目录派生）', () => {
  it('一级页签：军令只列出出征与驻守（expedition/defend）；部署含前/中/后', () => {
    const tabs = buildWorldMapRingTabs();
    expect(tabs.map(tab => tab.key)).toEqual(['orders', 'deploy']);
    // 勘探经济 M2：orders 一级页签在战略项之后单独追加 utility「勘探」（spec 02 §5.3.1）
    expect(tabs[0].items.map(item => item.key)).toEqual(['expedition', 'defend', 'survey']);
    expect(tabs[0].items.every(item => item.disabled === false)).toBe(true);
    expect(tabs[1].items.map(item => item.key)).toEqual(['front', 'mid', 'rear']);
  });

  it('出征二级页签：行军列首位 + 五项齐全（不含伏兵）+ 一级页签在尾部', () => {
    const tabs = buildWorldMapExpeditionTabs();
    expect(tabs.map(tab => tab.key)).toEqual(['expedition', 'orders', 'deploy']);
    expect(tabs[0].items.map(item => item.key))
      .toEqual(['move', 'attack', 'assault', 'siege', 'raid']);
    expect(tabs[0].items[0]).toMatchObject({ key: 'move', label: '行军', disabled: false });
  });
});

describe('指令环点击动作解析', () => {
  it('页签 / 关闭 / 置灰 / 空命中', () => {
    expect(resolveRingHitAction(null)).toBeNull();
    expect(resolveRingHitAction({ kind: 'unknown' })).toBeNull();
    expect(resolveRingHitAction({ kind: 'tab', key: 'deploy' })).toEqual({ type: 'tab', key: 'deploy' });
    expect(resolveRingHitAction({ kind: 'close' }, { activeTab: 'expedition' }))
      .toEqual({ type: 'close', defaultExpedition: true });
    expect(resolveRingHitAction({ kind: 'close' }, { activeTab: 'orders' }))
      .toEqual({ type: 'close', defaultExpedition: false });
    expect(resolveRingHitAction(itemHit('defend', { disabled: true }))).toBeNull();
  });

  it('一级「出征」切入二级页签', () => {
    expect(resolveRingHitAction(itemHit('expedition'), { activeTab: 'orders' }))
      .toEqual({ type: 'expeditionTab' });
  });

  it('出征二级：行军走十字选点；攻击/攻城/围城/劫掠待选标记目标；伏兵直接下达', () => {
    for (const key of ['attack', 'assault', 'siege', 'raid']) {
      expect(resolveRingHitAction(itemHit(key), { activeTab: 'expedition', hasSelected: true }))
        .toEqual({ type: 'markerTarget', key });
    }
    expect(resolveRingHitAction(itemHit('move'), { activeTab: 'expedition', hasSelected: true }))
      .toEqual({ type: 'crosshairOrder', key: 'move' });
    expect(resolveRingHitAction(itemHit('ambush'), { activeTab: 'expedition', hasSelected: true }))
      .toEqual({ type: 'command', tab: 'orders', key: 'ambush' });
  });

  it('未选中标记时选点类军令回退普通 command（与旧分支等价）', () => {
    expect(resolveRingHitAction(itemHit('move'), { activeTab: 'expedition', hasSelected: false }))
      .toEqual({ type: 'command', tab: 'orders', key: 'move' });
    expect(resolveRingHitAction(itemHit('attack'), { activeTab: 'expedition', hasSelected: false }))
      .toEqual({ type: 'command', tab: 'orders', key: 'attack' });
  });

  it('一级军令与部署页签', () => {
    expect(resolveRingHitAction(itemHit('defend'), { activeTab: 'orders' }))
      .toEqual({ type: 'command', tab: 'orders', key: 'defend' });
    expect(resolveRingHitAction(itemHit('camp'), { activeTab: 'orders' }))
      .toEqual({ type: 'command', tab: 'orders', key: 'camp' });
    expect(resolveRingHitAction(itemHit('front'), { activeTab: 'deploy' }))
      .toEqual({ type: 'command', tab: 'deploy', key: 'front' });
  });
});

describe('多选条按钮与批量载荷', () => {
  it('动作按钮标签取自军令目录，禁用态随 actionable 变化', () => {
    const active = buildSelectionBarButtons(false, true);
    expect(active.map(item => item.action === 'order' ? `${item.action}:${item.key}` : item.action))
      .toEqual(['toggleExpand', 'clear', 'deployToggle', 'order:retreat', 'order:defend', 'order:move']);
    expect(active[0].label).toBe('详情 ▴');
    expect(active.find(item => item.key === 'retreat').label).toBe('撤退');
    expect(active.find(item => item.key === 'defend').label).toBe('驻守');
    expect(active.find(item => item.key === 'move').label).toBe('行军');
    expect(active.every(item => item.disabled !== true)).toBe(true);

    const locked = buildSelectionBarButtons(true, false);
    expect(locked[0].label).toBe('收起 ▾');
    expect(locked.find(item => item.action === 'deployToggle').disabled).toBe(true);
    expect(locked.filter(item => item.action === 'order').every(item => item.disabled === true)).toBe(true);
  });

  it('批量载荷：普令 / 目标点 / 部署页签', () => {
    const army = { id: 'army.player' };
    expect(buildBatchOrderPayload(army, 'defend')).toEqual({
      marker: army, tab: 'orders', key: 'defend'
    });
    const target = { x: 10, y: 20, nodeId: 'city.s09' };
    const marker = { id: 'city.s09' };
    const strike = buildBatchOrderPayload(army, 'attack', { target, targetMarker: marker });
    expect(strike).toEqual({
      marker: army, tab: 'orders', key: 'attack',
      target: { x: 10, y: 20, nodeId: 'city.s09' },
      targetMarker: marker
    });
    expect(strike.target).not.toBe(target);
    expect(buildBatchOrderPayload(army, 'front', { deploySlot: 'front' })).toEqual({
      marker: army, tab: 'deploy', key: 'front'
    });
  });
});
