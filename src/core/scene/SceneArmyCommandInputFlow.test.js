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

import { describe, it, expect, vi } from 'vitest';
import { SceneArmyCommandInputFlow, ARMY_COMMAND_LONG_PRESS_MS } from './SceneArmyCommandInputFlow.js';
import { PadButton } from '../input/Xbox360Profile.js';

/** 假 InputManager：只实现轮盘输入流读取的鼠标/键盘/手柄接口。 */
function createInput() {
  const state = {
    x: 640,
    y: 360,
    clicked: false,
    clickedButton: -1,
    handled: false,
    pressHandled: false,
    buttons: new Set(),
    released: false,
    releasedButton: -1
  };
  const input = {
    mouse: { isTouch: false },
    isMouseClicked: () => state.clicked,
    getMouseButton: () => (state.clicked ? state.clickedButton : (state.buttons.has(2) ? 2 : -1)),
    getMousePosition: () => ({ x: state.x, y: state.y }),
    isMouseClickHandled: () => state.handled,
    isMouseButtonDown: button => state.buttons.has(button),
    isMousePressHandled: () => state.pressHandled,
    isMouseReleased: () => state.released,
    getMouseReleasedButton: () => state.releasedButton,
    markMouseClickHandled: () => {
      state.handled = true;
      state.clicked = false;
      if (state.buttons.size > 0) state.pressHandled = true;
    },
    isKeyPressed: () => false,
    isKeyDown: () => false,
    gamepad: { isConnected: () => false, isButtonPressed: () => false, leftStick: null, rightStick: null }
  };
  return { input, state };
}

function createScene(input) {
  return {
    inputManager: input,
    logicalWidth: 1280,
    logicalHeight: 720,
    context: { services: { input: { isWorldInputBlocked: () => false } } },
    sceneRuntime: { onFramePhase: () => {} },
    _showScreenTip: vi.fn(),
    companionSquadSystem: {
      setStance: vi.fn(() => ({ ok: true })),
      setFormation: vi.fn(() => ({ ok: true }))
    }
  };
}

/** 模拟右键长按到开轮盘：setPointer 可指定开轮盘后按住期间的指针位置。 */
function openWheelByLongPress(flow, state, setPointer) {
  state.clicked = true;
  state.clickedButton = 2;
  state.buttons.add(2);
  flow.update(); // 按下帧：记录长按候选
  state.clicked = false;
  flow.update(); // 按住第 2 帧
  flow._press.startedAt -= ARMY_COMMAND_LONG_PRESS_MS + 10;
  flow.update(); // 达阈值：开轮盘
  if (typeof setPointer === 'function') {
    setPointer(state);
    flow.update(); // 按住中：更新指针高亮/切页
  }
}

describe('SceneArmyCommandInputFlow 右键长按轮盘', () => {
  it('长按开轮盘后中心松开（取消）：必须消费松开沿，避免 MovementSystem 当作短按右键移动玩家', () => {
    const { input, state } = createInput();
    const scene = createScene(input);
    const flow = new SceneArmyCommandInputFlow(scene);

    openWheelByLongPress(flow, state);
    expect(flow.wheel.visible).toBe(true);
    expect(flow._wheelSource).toBe('mouse');

    // 指针仍在圆心死区内 → 无高亮；松开右键
    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();

    expect(flow.wheel.visible).toBe(false);
    expect(flow.wheel.highlighted).toBe(null);
    expect(state.handled).toBe(true); // 松开沿被吃掉，玩家不会被带着走一步
  });

  it('按住右键回中心不退；中心松开退回上级；停驻态再进中心直接退回上级', () => {
    const { input, state } = createInput();
    const scene = createScene(input);
    const flow = new SceneArmyCommandInputFlow(scene);
    const d = Math.cos(Math.PI / 4) * 90;

    // 长按开轮盘后指向左下（阵型二级入口）
    openWheelByLongPress(flow, state, s => { s.x = 640 - d; s.y = 360 + d; });
    expect(flow.wheel.page).toBe('formation');

    // 按住右键不放移回中心：仍留在阵型子页
    state.x = 640;
    state.y = 360;
    flow.update();
    expect(flow.wheel.page).toBe('formation');
    expect(flow._wheelLatched).toBe(false);

    // 在中心松开右键：退回上级 main 并保持打开进入停驻态
    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();
    expect(flow.wheel.page).toBe('main');
    expect(flow.wheel.visible).toBe(true);
    expect(flow._wheelLatched).toBe(true);

    // 停驻态下再次进入二级页，鼠标移出再移回中心（不按右键）→ 直接退回 main
    flow.wheel.enterPage('formation', { pushCurrent: true });
    state.released = false;
    state.x = 740;
    flow.update();
    expect(flow.wheel.page).toBe('formation');
    state.x = 640;
    flow.update();
    expect(flow.wheel.page).toBe('main');

    // 停驻态下在子页重新按住右键：按住期间回中心不退
    flow.wheel.enterPage('formation', { pushCurrent: true });
    state.x = 740;
    flow.update();
    state.buttons.add(2);
    flow.update(); // 重新抓取，退出停驻
    state.x = 640;
    flow.update();
    expect(flow.wheel.page).toBe('formation');
  });

  it('长按轮盘指向「全军进攻」松开：执行五档并消费松开沿', () => {
    const { input, state } = createInput();
    const scene = createScene(input);
    const flow = new SceneArmyCommandInputFlow(scene);

    openWheelByLongPress(flow, state, s => { s.x = 640 + 80; s.y = 360; }); // 正右 = 全军进攻
    expect(flow.wheel.visible).toBe(true);
    expect(flow.wheel.highlighted?.stance).toBe('assault');

    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();

    expect(scene.companionSquadSystem.setStance).toHaveBeenCalledWith('assault');
    expect(state.handled).toBe(true);
    expect(flow.wheel.visible).toBe(false);
  });

  it('短按（未达长按阈值）不开轮盘、不消费松开（保留玩家点地移动）', () => {
    const { input, state } = createInput();
    const scene = createScene(input);
    const flow = new SceneArmyCommandInputFlow(scene);

    state.clicked = true;
    state.clickedButton = 2;
    state.buttons.add(2);
    flow.update();
    expect(flow._press).not.toBe(null);

    state.clicked = false;
    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();

    expect(flow.wheel.visible).toBe(false);
    expect(flow._press).toBe(null);
    expect(state.handled).toBe(false);
  });

  it('松开帧恰被模态打断（按钮已抬起）：取消轮盘同样要消费本帧松开沿', () => {
    const { input, state } = createInput();
    const scene = createScene(input);
    const flow = new SceneArmyCommandInputFlow(scene);

    openWheelByLongPress(flow, state);
    expect(flow.wheel.visible).toBe(true);

    // 松开与模态接管发生在同一帧：按钮已抬起，不能再靠 pressHandled，必须本帧标记 handled
    scene.context.services.input.isWorldInputBlocked = () => true;
    state.handled = false;
    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();

    expect(flow.wheel.visible).toBe(false);
    expect(state.handled).toBe(true); // MovementSystem 依据 isMouseClickHandled 跳过短按右键
  });

  it('轮盘打开后被模态打断取消：右键仍按住时标记本次按压已消费，随后松开不落入短按移动', () => {
    const { input, state } = createInput();
    const scene = createScene(input);
    const flow = new SceneArmyCommandInputFlow(scene);

    openWheelByLongPress(flow, state);
    expect(flow.wheel.visible).toBe(true);

    // 模态接管世界输入（轮盘被 _cancel 收起），此时右键尚未松开
    scene.context.services.input.isWorldInputBlocked = () => true;
    flow.update();
    expect(flow.wheel.visible).toBe(false);
    expect(state.pressHandled).toBe(true);

    // 模态结束（模拟 InputManager.update() 帧末重置 handled），右键松开：
    // 本次按压已在打断时消费 → MovementSystem 不会再当短按右键
    scene.context.services.input.isWorldInputBlocked = () => false;
    state.handled = false;
    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();
    expect(state.handled).toBe(false); // 本帧轮盘已关，无额外标记
    expect(state.pressHandled).toBe(true); // 跨帧保持：MovementSystem 依据 isMousePressHandled 跳过
  });
});

describe('SceneArmyCommandInputFlow 主将大旗不再单独提供右键功能', () => {
  it('右键点在主将大旗位置：按普通右键处理（短按不消费不开大旗轮盘；长按开一级指挥轮盘）', () => {
    const { input, state } = createInput();
    const scene = createScene(input);
    // 即使场景仍挂着 mainBannerSystem，右键流程也不得再调用其选中/模式切换
    const bannerSystem = {
      pickBannerAt: vi.fn(() => ({ armyId: 'army-player' })),
      selectBanner: vi.fn(),
      setBannerMode: vi.fn()
    };
    scene.mainBannerSystem = bannerSystem;
    const flow = new SceneArmyCommandInputFlow(scene);
    state.x = 100;
    state.y = 100;

    state.clicked = true;
    state.clickedButton = 2;
    state.buttons.add(2);
    flow.update();
    expect(bannerSystem.pickBannerAt).not.toHaveBeenCalled();
    expect(bannerSystem.selectBanner).not.toHaveBeenCalled();
    expect(flow.wheel.visible).toBe(false);
    expect(flow._press).not.toBe(null);
    expect(state.handled).toBe(false);

    // 短按松开：不开轮盘、不消费（由 MovementSystem 照常当作普通右键松开）
    state.clicked = false;
    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();
    expect(flow.wheel.visible).toBe(false);
    expect(flow._press).toBe(null);
    expect(state.handled).toBe(false);
    expect(bannerSystem.setBannerMode).not.toHaveBeenCalled();

    // 长按：打开一级指挥轮盘（page=main，不再是 banner 页）
    state.released = false;
    state.handled = false;
    openWheelByLongPress(flow, state);
    expect(flow.wheel.visible).toBe(true);
    expect(flow.wheel.page).toBe('main');
  });
});

describe('SceneArmyCommandInputFlow 选中营门右键开关菜单', () => {
  function makeGateScene() {
    const { input, state } = createInput();
    const scene = createScene(input);
    const gate = { id: 'camp-fence-gate-e0', campGate: true };
    const campFoundation = {
      _fenceEntities: [{ entity: gate, segId: gate.id }],
      isCampGateOpen: vi.fn(() => false),
      setCampGateOpen: vi.fn((entity, open) => ({ ok: true, open }))
    };
    scene.entitySelection = { selectedEntity: gate };
    scene.campFoundation = campFoundation;
    return { state, scene, gate, campFoundation };
  }

  it('选中营门点右键：出现开门/关门选项；快速松开保持待机，移向上方选「开门」执行', () => {
    const { state, scene, gate, campFoundation } = makeGateScene();
    const flow = new SceneArmyCommandInputFlow(scene);
    state.x = 300;
    state.y = 300;

    // 右键按下：打开营门轮盘并消费点击（不落玩家移动）
    state.clicked = true;
    state.clickedButton = 2;
    state.buttons.add(2);
    flow.update();
    expect(flow.wheel.visible).toBe(true);
    expect(flow.wheel.page).toBe('gate');
    expect(flow.wheel.items.map(item => item.label)).toEqual(['开门', '关门']);
    expect(state.handled).toBe(true);

    // 原地松开：停驻待选，不误触当前态
    state.handled = false;
    state.clicked = false;
    state.buttons.delete(2);
    state.released = true;
    state.releasedButton = 2;
    flow.update();
    expect(flow.wheel.visible).toBe(true);
    expect(flow._wheelLatched).toBe(true);
    expect(flow.wheel.highlighted).toBe(null);
    expect(campFoundation.setCampGateOpen).not.toHaveBeenCalled();

    // 指针移向上方「开门」→ 高亮；左键确认 → 执行开门并关闭轮盘
    state.handled = false;
    state.released = false;
    state.x = 300;
    state.y = 220;
    flow.update();
    expect(flow.wheel.highlighted?.mode).toBe('open');
    state.clicked = true;
    state.clickedButton = 0;
    state.buttons.add(0);
    flow.update();
    expect(campFoundation.setCampGateOpen).toHaveBeenCalledWith(gate, true);
    expect(flow.wheel.visible).toBe(false);
  });

  it('未选中营门时右键不打开营门轮盘', () => {
    const { state, scene, campFoundation } = makeGateScene();
    scene.entitySelection = { selectedEntity: null };
    const flow = new SceneArmyCommandInputFlow(scene);
    state.x = 300;
    state.y = 300;
    state.clicked = true;
    state.clickedButton = 2;
    state.buttons.add(2);
    flow.update();
    expect(flow.wheel.visible).toBe(false);
    expect(campFoundation.setCampGateOpen).not.toHaveBeenCalled();
  });
});

function createPad() {
  const pressed = new Set();
  return {
    isConnected: () => true,
    isButtonPressed: button => pressed.has(button),
    leftStick: { x: 0, y: 0, magnitude: 0 },
    rightStick: { x: 0, y: 0, magnitude: 0 },
    _pressed: pressed
  };
}

describe('SceneArmyCommandInputFlow 军队模式（M15-2）', () => {
  function makeArmyScene() {
    const { input, state } = createInput();
    const scene = createScene(input);
    scene.camera = { screenToWorld: (x, y) => ({ x, y }) };
    const unit = { id: 'u1', getComponent: type => (type === 'transform' ? { position: { x: 100, y: 100 } } : null) };
    const executeIntentForUnits = vi.fn(() => ({ ok: true, intent: 'hold', count: 1 }));
    const orderMove = vi.fn(() => ({ ok: true }));
    const getPlayerArmyUnits = vi.fn(() => [unit]);
    scene.armyCommandFlow = { system: { getPlayerArmyUnits, executeIntentForUnits, orderMove } };
    return { input, state, scene, unit, executeIntentForUnits, orderMove, getPlayerArmyUnits };
  }

  it('L3 短按进入：左摇杆移军旗光标、A 语义化下令、B 退出', () => {
    const { input, scene, unit, executeIntentForUnits } = makeArmyScene();
    const flow = new SceneArmyCommandInputFlow(scene);
    expect(flow.enterArmyMode()).toBe(true);
    expect(flow.armyMode).toBe(true);
    const pad = createPad();
    const beforeX = flow._armyCursor.x;
    pad.leftStick = { x: 1, y: 0, magnitude: 1 };
    flow.handleArmyModeModalInput({ inputManager: input, gamepad: pad });
    expect(flow._armyCursor.x).toBeGreaterThan(beforeX);
    pad.leftStick = { x: 0, y: 0, magnitude: 0 };
    pad._pressed.add(PadButton.A);
    flow.handleArmyModeModalInput({ inputManager: input, gamepad: pad });
    expect(executeIntentForUnits).toHaveBeenCalledTimes(1);
    expect(executeIntentForUnits.mock.calls[0][1]).toEqual([unit]);
    pad._pressed.add(PadButton.B);
    expect(flow.handleArmyModeModalInput({ inputManager: input, gamepad: pad })).toBe(true);
    expect(flow.armyMode).toBe(false);
  });

  it('右摇杆推势向质心前方 240px 喂 orderMove，松手 hold 停在原地', () => {
    const { input, scene, orderMove } = makeArmyScene();
    const flow = new SceneArmyCommandInputFlow(scene);
    expect(flow.enterArmyMode()).toBe(true);
    const pad = createPad();
    pad.rightStick = { x: 1, y: 0, magnitude: 1 };
    flow.handleArmyModeModalInput({ inputManager: input, gamepad: pad });
    expect(orderMove).toHaveBeenCalledTimes(1);
    expect(orderMove.mock.calls[0][0]).toEqual({ x: 100 + 240, y: 100 });
    pad.rightStick = { x: 0, y: 0, magnitude: 0 };
    flow.handleArmyModeModalInput({ inputManager: input, gamepad: pad });
    expect(scene.companionSquadSystem.setStance).toHaveBeenCalledWith('hold');
  });
});
