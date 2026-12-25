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
import { SceneEntitySelection } from './SceneEntitySelection.js';
import {
  InputEvent,
  InputEventType,
  InputDevice,
  InputHandler,
  PointerButton
} from '../input/InputEvent.js';
import { InputActionRouter } from '../input/InputActionRouter.js';

function makeItem(id, x, y, extra = {}) {
  return {
    id,
    type: 'loot',
    name: `物品${id}`,
    x,
    y,
    picked: false,
    quantity: 2,
    description: `描述${id}`,
    sprite: { width: 32, height: 32 },
    ...extra
  };
}

function makeNpc(id, x, y) {
  return {
    id,
    type: 'npc',
    name: `NPC${id}`,
    isDead: false,
    isDying: false,
    getComponent: name => {
      if (name === 'transform') return { position: { x, y } };
      if (name === 'sprite') return { width: 40, height: 52, scale: 1 };
      return null;
    }
  };
}

function makeScene({ combat = false } = {}) {
  const item = makeItem('drop-1', 120, 200);
  const item2 = makeItem('drop-2', 300, 200);
  const npc = makeNpc('npc-1', 600, 500);
  const pickups = [item, item2];
  const equipmentItems = [];
  const all = [npc];
  const store = {
    all,
    pickups,
    equipmentItems,
    getById: id => all.find(entity => entity.id === id) || null
  };
  const triggerFire = vi.fn();
  const scene = {
    playerEntity: {
      id: 'player',
      type: 'player',
      getComponent: name => (name === 'transform' ? { position: { x: 0, y: 0 } } : null)
    },
    entityStore: store,
    pickupItems: pickups,
    equipmentItems,
    combatSystem: { isInCombat: () => combat },
    dialogueSystem: { isDialogueActive: () => false },
    camera: {
      screenToWorld: (sx, sy) => ({ x: sx, y: sy }),
      worldToScreen: (wx, wy) => ({ x: wx + 640, y: wy + 360 })
    },
    logicalWidth: 1280,
    logicalHeight: 720,
    gameLoader: { triggerSystem: { fire: triggerFire } }
  };
  return { scene, item, item2, npc, pickups, store, triggerFire };
}

function makeSelection(scene, extras = {}) {
  const inputManager = {
    mouse: { isTouch: false },
    getMousePosition: () => ({ x: 0, y: 0 }),
    isGamepadCursorActive: () => false
  };
  const inspectAdapter = {
    inspect: entity => {
      const isItem = entity?.type === 'loot' || entity?.type === 'item' || entity?.itemData != null;
      return {
        name: entity?.name || null,
        typeLabel: isItem ? '物品' : 'NPC',
        attrs: isItem ? [{ label: '数量', value: String(entity?.quantity ?? 1) }] : [],
        description: entity?.description || null
      };
    }
  };
  return new SceneEntitySelection({
    scene,
    inputManager,
    camera: scene.camera,
    inspectAdapter,
    ...extras
  });
}

const rightDown = (x, y) => ({
  type: InputEventType.POINTER_DOWN,
  button: PointerButton.RIGHT,
  device: InputDevice.MOUSE,
  world: { x, y }
});
const leftDown = (x, y) => ({
  type: InputEventType.POINTER_DOWN,
  button: PointerButton.LEFT,
  device: InputDevice.MOUSE,
  world: { x, y }
});

function makeFakeCtx() {
  const texts = [];
  return {
    texts,
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: 'left',
    textBaseline: 'top',
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    fill() {},
    stroke() {},
    rect() {},
    roundRect() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    measureText: text => ({ width: String(text).length * 8 }),
    fillText: text => texts.push(String(text))
  };
}

describe('SceneEntitySelection 右键选中物品（2026-12-26 用户裁定）', () => {
  it('首次右键点物品：选中并消费，不弹属性面板（不调用 onSelect），只显示物品名称', () => {
    const { scene, item, triggerFire } = makeScene();
    const onSelect = vi.fn();
    const onDeselect = vi.fn();
    const selection = makeSelection(scene, { onSelect, onDeselect });

    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection.selectedEntity).toBe(item);
    expect(selection._itemDetailVisible).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onDeselect).not.toHaveBeenCalled();
    expect(triggerFire).toHaveBeenCalledWith('entity.selected', expect.objectContaining({
      entity: item,
      item: true
    }));
    // 名称条渲染：只显示物品名称，不出现属性/描述
    const ctx = makeFakeCtx();
    selection.renderScreen(ctx);
    expect(ctx.texts).toContain(item.name);
    expect(ctx.texts).not.toContain('数量');
    expect(ctx.texts).not.toContain(item.description);
  });

  it('在已选中物品上再次右键：在物品上方展开具体信息（再点一次收起），全程不弹属性面板', () => {
    const { scene, item, triggerFire } = makeScene();
    const onSelect = vi.fn();
    const selection = makeSelection(scene, { onSelect });

    selection.handleInput(rightDown(125, 200));
    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection.selectedEntity).toBe(item);
    expect(selection._itemDetailVisible).toBe(true);
    expect(triggerFire).toHaveBeenCalledWith('entity.itemInspect', { entity: item, expanded: true });
    expect(onSelect).not.toHaveBeenCalled();

    const ctx = makeFakeCtx();
    selection.renderScreen(ctx);
    expect(ctx.texts).toContain(item.name);
    expect(ctx.texts).toContain('物品');
    expect(ctx.texts).toContain('数量');
    expect(ctx.texts).toContain('2');
    expect(ctx.texts.join('')).toContain(item.description);

    // 再次右键切换回仅名称
    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection._itemDetailVisible).toBe(false);
    const ctxNameOnly = makeFakeCtx();
    selection.renderScreen(ctxNameOnly);
    expect(ctxNameOnly.texts).toContain(item.name);
    expect(ctxNameOnly.texts).not.toContain('数量');
  });

  it('右键非物品：不消费、不选中（照常走移动/指挥流程）', () => {
    const { scene, npc } = makeScene();
    const selection = makeSelection(scene);
    expect(selection.handleInput(rightDown(600, 480))).toBe(false);
    expect(selection.selectedEntity).toBeNull();
    // 左键观察者语义保留：非物品选中并调用 onSelect（弹属性面板）
    const onSelect = vi.fn();
    selection.onSelect = onSelect;
    expect(selection.handleInput(leftDown(600, 480))).toBe(false);
    expect(selection.selectedEntity).toBe(npc);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('左键点物品同样不立刻弹属性面板（只显示名称，不消费点击照常拾取）', () => {
    const { scene, item } = makeScene();
    const onSelect = vi.fn();
    const selection = makeSelection(scene, { onSelect });
    expect(selection.handleInput(leftDown(125, 200))).toBe(false);
    expect(selection.selectedEntity).toBe(item);
    expect(onSelect).not.toHaveBeenCalled();
    expect(selection._itemDetailVisible).toBe(false);
  });

  it('战斗状态下不能选中物品：右键不消费不选中，直接 select 也被拒绝；已选中物品进战斗即取消', () => {
    const { scene, item } = makeScene({ combat: true });
    const selection = makeSelection(scene);
    expect(selection.handleInput(rightDown(125, 200))).toBe(false);
    expect(selection.selectedEntity).toBeNull();
    selection.select(item);
    expect(selection.selectedEntity).toBeNull();

    // 非战斗选中后进入战斗 → update 自动取消选中
    scene.combatSystem.isInCombat = () => false;
    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection.selectedEntity).toBe(item);
    scene.combatSystem.isInCombat = () => true;
    selection.update();
    expect(selection.selectedEntity).toBeNull();
    expect(selection._itemDetailVisible).toBe(false);
  });

  it('物品被拾取/移出列表后 update 自动取消选中', () => {
    const { scene, item, pickups } = makeScene();
    const onDeselect = vi.fn();
    const selection = makeSelection(scene, { onDeselect });
    selection.handleInput(rightDown(125, 200));
    expect(selection.selectedEntity).toBe(item);

    item.picked = true;
    selection.update();
    expect(selection.selectedEntity).toBeNull();
    expect(onDeselect).toHaveBeenCalledWith(item);

    // 重新选中另一件，再从拾取列表移除 → 同样取消
    const second = pickups[1];
    selection.handleInput(rightDown(305, 200));
    expect(selection.selectedEntity).toBe(second);
    pickups.splice(pickups.indexOf(second), 1);
    selection.update();
    expect(selection.selectedEntity).toBeNull();
  });

  it('轮盘/选点/军队模式/瞄准进行中不抢右键（不选中物品）', () => {
    const { scene } = makeScene();
    scene.armyCommandInput = { active: true, armyMode: false };
    const selection = makeSelection(scene);
    expect(selection.handleInput(rightDown(125, 200))).toBe(false);
    expect(selection.selectedEntity).toBeNull();
    scene.armyCommandInput = { active: false, armyMode: true };
    expect(selection.handleInput(rightDown(125, 200))).toBe(false);
    scene.armyCommandInput = null;
    scene._aimController = { isAiming: true };
    expect(selection.handleInput(rightDown(125, 200))).toBe(false);
    scene._aimController = null;
    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
  });

  it('右键物品经 PICKUP 通道路由消费：同步 InputManager.markMouseClickHandled（不弹军队控制轮盘）', () => {
    const { scene, item } = makeScene();
    const selection = makeSelection(scene);
    const inputManager = {
      markMouseClickHandled: vi.fn(),
      isMouseClickHandled: vi.fn(() => false)
    };
    const router = new InputActionRouter({ inputManager });
    router.register(InputHandler.PICKUP, {
      id: 'scene-entity-select',
      constraint: {
        buttons: [PointerButton.LEFT, PointerButton.RIGHT],
        forbidCtrl: true,
        forbidShift: true
      },
      handle: event => selection.handleInput(event) === true
    });
    router.enqueue(new InputEvent({
      type: InputEventType.POINTER_DOWN,
      device: InputDevice.MOUSE,
      button: PointerButton.RIGHT,
      world: { x: 125, y: 200 }
    }));
    const dispatched = router.dispatch();
    expect(dispatched[0].consumedBy).toBe(InputHandler.PICKUP);
    expect(selection.selectedEntity).toBe(item);
    expect(inputManager.markMouseClickHandled).toHaveBeenCalledTimes(1);
  });
});
