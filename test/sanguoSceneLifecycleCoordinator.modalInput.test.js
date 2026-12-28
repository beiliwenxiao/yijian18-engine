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
import { SanguoSceneLifecycleCoordinator } from '../example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js';

function makeCoordinator({ handbook = null, legion = null } = {}) {
  const scene = {
    context: {
      ui: {
        heroHandbook: handbook,
        legionPanel: legion
      }
    },
    s03s14BattleCoordinator: { isInputLayerVisible: () => false },
    s09ClassSelectionCoordinator: {
      handleConfirmationInput: vi.fn(() => ({ handled: 's09' }))
    }
  };
  return { coordinator: new SanguoSceneLifecycleCoordinator(scene), scene };
}

describe('SanguoSceneLifecycleCoordinator.handleModalInput 军团/图鉴转发', () => {
  it('图鉴优先于军团面板接收输入；图鉴消费后不再转发军团', () => {
    const calls = [];
    const handbook = {
      visible: true,
      handleInput: vi.fn(context => { calls.push(['handbook', context]); return true; })
    };
    const legion = {
      visible: true,
      handleInput: vi.fn(context => { calls.push(['legion', context]); return true; })
    };
    const { coordinator } = makeCoordinator({ handbook, legion });
    const inputManager = { id: 'input' };
    const gamepad = { id: 'pad' };

    expect(coordinator.handleModalInput({ inputManager, gamepad })).toEqual({ handled: true, allowMovement: true });
    expect(handbook.handleInput).toHaveBeenCalledWith({ inputManager, gamepad });
    expect(legion.handleInput).not.toHaveBeenCalled();
    expect(calls.map(entry => entry[0])).toEqual(['handbook']);
  });

  it('图鉴未消费（点击落在图鉴外）时继续转发军团面板', () => {
    const handbook = { visible: true, handleInput: vi.fn(() => false) };
    const legion = { visible: true, handleInput: vi.fn(() => true) };
    const { coordinator } = makeCoordinator({ handbook, legion });
    const context = { inputManager: {}, gamepad: {} };

    expect(coordinator.handleModalInput(context)).toEqual({ handled: true, allowMovement: true });
    expect(handbook.handleInput).toHaveBeenCalledTimes(1);
    expect(legion.handleInput).toHaveBeenCalledWith(context);
  });

  it('仅军团面板可见时转发军团（与背包同口径不透传确认入口）；两者都不可见时落到既有确认入口', () => {
    const legion = { visible: true, handleInput: vi.fn(() => false) };
    const { coordinator, scene } = makeCoordinator({ handbook: null, legion });
    const context = { inputManager: {}, gamepad: {} };

    expect(coordinator.handleModalInput(context)).toEqual({ handled: false, allowMovement: true });
    expect(legion.handleInput).toHaveBeenCalledTimes(1);
    expect(scene.s09ClassSelectionCoordinator.handleConfirmationInput).not.toHaveBeenCalled();

    legion.visible = false;
    expect(coordinator.handleModalInput(context)).toEqual({ handled: 's09' });
    expect(legion.handleInput).toHaveBeenCalledTimes(1);
    expect(scene.s09ClassSelectionCoordinator.handleConfirmationInput).toHaveBeenCalledWith(context);
  });
});
