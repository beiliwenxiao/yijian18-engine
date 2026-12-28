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
 * ArmyCommandCatalog.test.js
 * 军令目录单一配置：九项顺序/字段、面板与大地图投影派生、查询函数、提示与失败文案。
 */

import { describe, it, expect } from 'vitest';
import {
  ARMY_COMMAND_CATALOG,
  ARMY_TACTICAL_COMMANDS,
  ARMY_ORDER_TYPES,
  ARMY_EXPEDITION_COMMANDS,
  ARMY_STRATEGIC_COMMANDS,
  ARMY_STRATEGIC_GROUPS,
  ARMY_ORDER_FAILURE_HINTS,
  getArmyCommandDefinition,
  getArmyCommandLabel,
  isArmyCommandOpen,
  armyCommandRequiresTarget,
  resolveArmyCommandHint,
  listMapRingStrategicCommands,
  listMapRingExpeditionCommands,
  getArmyOrderStance,
  BANNER_ARMY_COMMAND_ITEMS,
  BATTLE_AMBUSH_ITEM,
  buildArmyOrderDefinitions,
  describeArmyOrderFailure
} from './ArmyCommandCatalog.js';
import { DEFAULT_ARMY_ORDER_CONFIG } from './ArmyOrderSystem.js';

describe('军令目录 · 九项单一配置', () => {
  it('目录顺序与 ARMY_ORDER_TYPES 一致，每项字段齐全', () => {
    expect(ARMY_COMMAND_CATALOG.map(entry => entry.key)).toEqual([
      'move', 'attack', 'ambush', 'assault', 'siege', 'raid', 'defend', 'transport', 'camp'
    ]);
    expect([...ARMY_ORDER_TYPES]).toEqual(ARMY_COMMAND_CATALOG.map(entry => entry.key));
    for (const entry of ARMY_COMMAND_CATALOG) {
      expect(typeof entry.label).toBe('string');
      expect(entry.label.length).toBeGreaterThan(0);
      expect(typeof entry.executor).toBe('string');
      expect(typeof entry.requiresTarget).toBe('boolean');
      expect(typeof entry.persistent).toBe('boolean');
      expect(['crosshair', 'marker', null]).toContain(entry.targeting);
      expect(typeof entry.open).toBe('boolean');
      expect(typeof entry.mapRing).toBe('boolean');
      expect(typeof entry.hint).toBe('string');
    }
  });

  it('执行器 / 目标要求 / 持续标记与领域缺省表一致', () => {
    const byKey = Object.fromEntries(ARMY_COMMAND_CATALOG.map(entry => [entry.key, entry]));
    expect(byKey.attack).toMatchObject({ executor: 'march', requiresTarget: true });
    expect(byKey.ambush).toMatchObject({ executor: 'defend', requiresTarget: false, persistent: true });
    expect(byKey.assault).toMatchObject({ executor: 'march', requiresTarget: true });
    expect(byKey.siege).toMatchObject({ executor: 'march', requiresTarget: true });
    expect(byKey.raid).toMatchObject({ executor: 'march', requiresTarget: true });
    expect(byKey.defend).toMatchObject({
      executor: 'defend', requiresTarget: false, persistent: true, stance: null, orderStance: 'hold'
    });
    expect(byKey.transport).toMatchObject({ executor: 'transport', requiresTarget: true });
    expect(byKey.camp).toMatchObject({ executor: 'camp', requiresTarget: false });
  });

  it('DEFAULT_ARMY_ORDER_CONFIG.orders 由目录派生（键与字段完全一致）', () => {
    const derived = buildArmyOrderDefinitions();
    expect(derived).toEqual(DEFAULT_ARMY_ORDER_CONFIG.orders);
    expect(derived.map(entry => entry.key)).toEqual([...ARMY_ORDER_TYPES]);
  });

  it('战术撤军（撤退）单独收录，不进入九项军令', () => {
    expect(ARMY_TACTICAL_COMMANDS.map(entry => entry.key)).toEqual(['retreat']);
    expect(ARMY_ORDER_TYPES).not.toContain('retreat');
    expect(getArmyCommandLabel('retreat')).toBe('撤退');
  });
});

describe('军令目录 · 面板与大地图投影', () => {
  it('军团面板一级 3 项（出征/运输/扎营）/ 出征二级 5 项与目录 legionPanel 同源', () => {
    expect(ARMY_STRATEGIC_GROUPS.map(group => group.key))
      .toEqual(['expedition', 'defend', 'transport', 'camp']);
    expect(ARMY_STRATEGIC_COMMANDS.map(command => command.key))
      .toEqual(['expedition', 'transport', 'camp']);
    expect(ARMY_EXPEDITION_COMMANDS.map(command => command.key))
      .toEqual(['move', 'attack', 'assault', 'siege', 'raid']);
    const expedition = ARMY_STRATEGIC_COMMANDS.find(command => command.key === 'expedition');
    expect(expedition.children).toBe(ARMY_EXPEDITION_COMMANDS);
    expect(ARMY_STRATEGIC_COMMANDS.find(command => command.key === 'defend')).toBeUndefined();
    const transport = ARMY_STRATEGIC_COMMANDS.find(command => command.key === 'transport');
    expect('disabled' in transport).toBe(false);
  });

  it('大地图环按目录 mapRing 过滤：运输/伏兵/扎营不列出，驻守与出征保留', () => {
    const items = listMapRingStrategicCommands();
    expect(items.map(item => item.key)).toEqual(['expedition', 'defend']);
    expect(items.find(item => item.key === 'transport')).toBeUndefined();
    expect(items.find(item => item.key === 'camp')).toBeUndefined();
    expect(items.every(item => item.disabled === false)).toBe(true);
    expect(listMapRingExpeditionCommands().map(item => item.key))
      .toEqual(['move', 'attack', 'assault', 'siege', 'raid']);
    expect(listMapRingExpeditionCommands().every(item => item.disabled === false)).toBe(true);
  });

  it('领域九键顺序不受 UI 收敛影响，姿态投影与轮盘项常量就位', () => {
    expect([...ARMY_ORDER_TYPES]).toEqual([
      'move', 'attack', 'ambush', 'assault', 'siege', 'raid', 'defend', 'transport', 'camp'
    ]);
    expect(getArmyOrderStance('attack')).toBe('assault');
    expect(getArmyOrderStance('defend')).toBe('hold');
    expect(getArmyOrderStance('move')).toBeNull();
    expect(BANNER_ARMY_COMMAND_ITEMS.map(item => item.key))
      .toEqual(['mapArmyRing', 'campSite', 'campTransport', 'cancelArmyOrder']);
    expect(BATTLE_AMBUSH_ITEM).toMatchObject({ key: 'action:ambush', label: '伏兵', kind: 'ambush' });
  });
});

describe('军令目录 · 查询 / 提示 / 失败文案', () => {
  it('按 key 查询定义与中文名（含回退）', () => {
    expect(getArmyCommandDefinition('siege')).toMatchObject({
      label: '围城', targeting: 'marker', requiresTarget: true
    });
    expect(getArmyCommandDefinition('nope')).toBeNull();
    expect(getArmyCommandLabel('raid')).toBe('劫掠');
    expect(getArmyCommandLabel('nope', '自定义')).toBe('自定义');
    expect(getArmyCommandLabel('nope')).toBe('nope');
  });

  it('开放标记与目标要求查询', () => {
    expect(isArmyCommandOpen('transport')).toBe(true);
    expect(isArmyCommandOpen('unknown-key')).toBe(true);
    expect(armyCommandRequiresTarget('attack')).toBe(true);
    expect(armyCommandRequiresTarget('defend')).toBe(false);
    expect(armyCommandRequiresTarget('unknown-key')).toBe(false);
  });

  it('操作提示展开 {label} 占位', () => {
    expect(resolveArmyCommandHint('move')).toBe('在大地图上移动准星并确认，指定军团行军目的地。');
    expect(resolveArmyCommandHint('attack')).toBe('在大地图上选择目标，下达「攻击」。');
    expect(resolveArmyCommandHint('assault')).toBe('在大地图上选择目标，下达「攻城」。');
    expect(resolveArmyCommandHint('transport')).toContain('营地运输调度');
    expect(resolveArmyCommandHint('unknown')).toBe('');
  });

  it('拒绝码中文提示与未知码兜底', () => {
    expect(ARMY_ORDER_FAILURE_HINTS.noPath).toBe('该位置无法通行（无可行军路线）');
    expect(describeArmyOrderFailure('siegeInProgress')).toBe('该军团正在围城，指令暂时锁定');
    expect(describeArmyOrderFailure('targetRequired')).toBe('指令无效');
    expect(describeArmyOrderFailure('someUnknownCode')).toBe('指令无法执行');
    expect(describeArmyOrderFailure(undefined)).toBe('指令无法执行');
  });
});
