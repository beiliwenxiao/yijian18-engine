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

function makeEntity(id, x, y, {
  type = 'enemy',
  name = id,
  faction = 'ally',
  stats = null,
  width = 40,
  height = 52,
  extra = {}
} = {}) {
  const components = new Map([
    ['transform', { position: { x, y } }],
    ['sprite', { width, height, scale: 1 }],
    ['name', { name }]
  ]);
  if (stats) components.set('stats', stats);
  return {
    id,
    type,
    name,
    faction,
    isDead: false,
    isDying: false,
    tags: [],
    getComponent: key => components.get(key) || null,
    ...extra
  };
}

function makeScene() {
  const item = makeItem('drop-1', 120, 200);
  const item2 = makeItem('drop-2', 300, 200);
  const npc = makeEntity('npc-1', 600, 500, { type: 'npc', name: '黄巾百姓', faction: 'ally' });
  const soldier = makeEntity('soldier-1', 800, 500, {
    type: 'enemy',
    name: '友军小兵',
    faction: 'ally',
    stats: { level: 2, hp: 60, maxHp: 120, attack: 12, defense: 4 }
  });
  const enemy = makeEntity('enemy-1', 1000, 500, {
    type: 'enemy',
    name: '县兵',
    faction: 'enemy',
    stats: { level: 3, hp: 30, maxHp: 100, attack: 15, defense: 5 }
  });
  const boss = makeEntity('boss-1', 1100, 500, {
    type: 'enemy',
    name: '黄巾渠帅',
    faction: 'enemy',
    stats: { level: 10, hp: 250, maxHp: 500, attack: 30, defense: 10 },
    extra: { isBoss: true }
  });
  const fence = makeEntity('fence-1', 400, 500, {
    type: 'building',
    name: '木栅栏',
    faction: 'friendly',
    stats: { hp: 80, maxHp: 100 },
    width: 100,
    height: 50,
    extra: { tags: ['campFence', 'friendly'], campDefense: true }
  });
  const gate = makeEntity('gate-1', 500, 500, {
    type: 'building',
    name: '营门',
    faction: 'friendly',
    stats: { hp: 120, maxHp: 120 },
    width: 80,
    height: 60,
    extra: { tags: ['campFence', 'friendly'], campGate: true, campDefense: true }
  });
  const pickups = [item, item2];
  const equipmentItems = [];
  const all = [npc, soldier, enemy, boss, fence, gate];
  const store = {
    all,
    pickups,
    equipmentItems,
    getById: id => all.find(entity => entity.id === id) || null
  };
  const triggerFire = vi.fn();
  const combatRef = { value: false };
  const scene = {
    playerEntity: {
      id: 'player',
      type: 'player',
      faction: 'ally',
      getComponent: name => (name === 'transform' ? { position: { x: 0, y: 0 } } : null)
    },
    entityStore: store,
    pickupItems: pickups,
    equipmentItems,
    combatSystem: { isInCombat: () => combatRef.value },
    dialogueSystem: { isDialogueActive: () => false },
    camera: {
      screenToWorld: (sx, sy) => ({ x: sx, y: sy }),
      worldToScreen: (wx, wy) => ({ x: wx + 640, y: wy + 360 })
    },
    logicalWidth: 1280,
    logicalHeight: 720,
    gameLoader: { triggerSystem: { fire: triggerFire } }
  };
  return {
    scene, item, item2, npc, soldier, enemy, boss, fence, gate,
    pickups, all, store, triggerFire, combatRef
  };
}

function makeSelection(scene, extras = {}) {
  const inputManager = {
    mouse: { isTouch: false },
    getMousePosition: () => ({ x: 0, y: 0 }),
    isGamepadCursorActive: () => false
  };
  const inspectAdapter = {
    inspect: entity => {
      if (!entity) return null;
      const name = entity.getComponent?.('name')?.name || entity.name || entity.itemData?.name || null;
      if (!name) return null;
      const isItem = entity.type === 'loot' || entity.type === 'item' || entity.itemData != null;
      let typeLabel = '物体';
      if (isItem) typeLabel = '物品';
      else if (entity.type === 'npc') typeLabel = 'NPC';
      else if (entity.type === 'enemy') typeLabel = entity.isBoss === true ? 'Boss' : '敌人';
      else if (entity.type === 'building') typeLabel = '建筑';
      const attrs = [];
      if (isItem) attrs.push({ label: '数量', value: String(entity.quantity ?? 1) });
      const stats = entity.getComponent?.('stats');
      if (stats) {
        if (stats.level != null) attrs.push({ label: '等级', value: String(stats.level) });
        if (stats.maxHp > 0) attrs.push({ label: '生命', value: `${stats.hp}/${stats.maxHp}` });
        if (stats.attack != null) attrs.push({ label: '攻击', value: String(stats.attack) });
        if (stats.defense != null) attrs.push({ label: '防御', value: String(stats.defense) });
      }
      return { name, typeLabel, attrs, description: entity.description || null };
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
  const fills = [];
  return {
    texts,
    fills,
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
    fill() { fills.push(this.fillStyle); },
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

describe('SceneEntitySelection 物品/目标右键选中与两段式信息（2026-12-26 用户裁定）', () => {
  it('首次右键点物品：选中并消费，不弹属性面板（不调用 onSelect），只显示物品名称', () => {
    const { scene, item, triggerFire } = makeScene();
    const onSelect = vi.fn();
    const onDeselect = vi.fn();
    const selection = makeSelection(scene, { onSelect, onDeselect });

    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection.selectedEntity).toBe(item);
    expect(selection._detailVisible).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onDeselect).not.toHaveBeenCalled();
    expect(triggerFire).toHaveBeenCalledWith('entity.selected', expect.objectContaining({
      entity: item,
      item: true
    }));
    const ctx = makeFakeCtx();
    selection.renderScreen(ctx);
    expect(ctx.texts).toContain(item.name);
    expect(ctx.texts).not.toContain('数量');
    expect(ctx.texts).not.toContain(item.description);
  });

  it('已选中物品再次右键：在物品上方展开具体信息（再点一次收起）', () => {
    const { scene, item, triggerFire } = makeScene();
    const selection = makeSelection(scene);

    selection.handleInput(rightDown(125, 200));
    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection.selectedEntity).toBe(item);
    expect(selection._detailVisible).toBe(true);
    expect(triggerFire).toHaveBeenCalledWith('entity.inspectToggle', { entity: item, expanded: true });

    const ctx = makeFakeCtx();
    selection.renderScreen(ctx);
    expect(ctx.texts).toContain(item.name);
    expect(ctx.texts).toContain('物品');
    expect(ctx.texts).toContain('数量');
    expect(ctx.texts).toContain('2');
    expect(ctx.texts.join('')).toContain(item.description);

    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection._detailVisible).toBe(false);
    const ctxNameOnly = makeFakeCtx();
    selection.renderScreen(ctxNameOnly);
    expect(ctxNameOnly.texts).toContain(item.name);
    expect(ctxNameOnly.texts).not.toContain('数量');
  });

  it('左键点物品只显示名称不弹属性面板，且不消费点击（拾取照常）', () => {
    const { scene, item } = makeScene();
    const onSelect = vi.fn();
    const selection = makeSelection(scene, { onSelect });
    expect(selection.handleInput(leftDown(125, 200))).toBe(false);
    expect(selection.selectedEntity).toBe(item);
    expect(onSelect).not.toHaveBeenCalled();
    expect(selection._detailVisible).toBe(false);
  });

  it('左键选中 NPC（非战斗单位）：只显示名称条不显示血条；再次右键消费并弹出详细信息', () => {
    const { scene, npc, triggerFire } = makeScene();
    const onSelect = vi.fn();
    const selection = makeSelection(scene, { onSelect });
    const healthSpy = vi.spyOn(selection, '_renderNameHealthChip');

    expect(selection.handleInput(leftDown(600, 480))).toBe(false);
    expect(selection.selectedEntity).toBe(npc);
    expect(onSelect).not.toHaveBeenCalled(); // 不立刻弹 EntityInspectPanel
    expect(selection._detailVisible).toBe(false);

    const ctx = makeFakeCtx();
    selection.renderScreen(ctx);
    expect(healthSpy).not.toHaveBeenCalled(); // 非战斗单位不画血条
    expect(ctx.texts).toContain('黄巾百姓');

    // 已选中 NPC 再次右键：消费（取消右键移动圆圈/移动），展开详细属性
    expect(selection.handleInput(rightDown(600, 480))).toBe(true);
    expect(selection._detailVisible).toBe(true);
    expect(triggerFire).toHaveBeenCalledWith('entity.inspectToggle', { entity: npc, expanded: true });
    const ctxDetail = makeFakeCtx();
    selection.renderScreen(ctxDetail);
    expect(ctxDetail.texts).toContain('NPC');
    expect(ctxDetail.texts).toContain('黄巾百姓');
    // 再点一次收起
    expect(selection.handleInput(rightDown(600, 480))).toBe(true);
    expect(selection._detailVisible).toBe(false);
  });

  it('选中战斗单位（友军小兵/敌方/Boss）：名称下方显示血条（友绿敌红），再次右键显示详细属性', () => {
    const { scene, soldier, enemy, boss, triggerFire } = makeScene();
    const selection = makeSelection(scene);
    const healthSpy = vi.spyOn(selection, '_renderNameHealthChip');

    // 友军小兵：选中后显示名称 + 绿色血条
    expect(selection.handleInput(leftDown(800, 480))).toBe(false);
    expect(selection.selectedEntity).toBe(soldier);
    expect(triggerFire).toHaveBeenCalledWith('entity.selected', expect.objectContaining({
      entity: soldier,
      combatUnit: true
    }));
    const ctxAlly = makeFakeCtx();
    selection.renderScreen(ctxAlly);
    expect(healthSpy).toHaveBeenCalledWith(
      ctxAlly, expect.any(Number), expect.any(Number), '友军小兵', { hp: 60, maxHp: 120 }, soldier
    );
    expect(ctxAlly.texts).toContain('友军小兵');
    expect(ctxAlly.fills).toContain('#4cc76b');
    expect(ctxAlly.fills).not.toContain('#e05252');

    // 敌方县兵：红色血条
    expect(selection.handleInput(leftDown(1000, 480))).toBe(false);
    expect(selection.selectedEntity).toBe(enemy);
    const ctxEnemy = makeFakeCtx();
    selection.renderScreen(ctxEnemy);
    expect(ctxEnemy.fills).toContain('#e05252');

    // Boss：血条 + 再次右键显示等级/生命/攻击/防御详情
    expect(selection.handleInput(leftDown(1100, 480))).toBe(false);
    expect(selection.selectedEntity).toBe(boss);
    const ctxBoss = makeFakeCtx();
    selection.renderScreen(ctxBoss);
    expect(ctxBoss.fills).toContain('#e05252');
    expect(ctxBoss.texts).toContain('黄巾渠帅');
    expect(selection.handleInput(rightDown(1100, 480))).toBe(true);
    expect(selection._detailVisible).toBe(true);
    const ctxBossDetail = makeFakeCtx();
    selection.renderScreen(ctxBossDetail);
    expect(ctxBossDetail.texts).toContain('Boss');
    expect(ctxBossDetail.texts).toContain('生命');
    expect(ctxBossDetail.texts).toContain('250/500');
    expect(ctxBossDetail.texts).toContain('攻击');
    expect(ctxBossDetail.texts).toContain('30');
    expect(ctxBossDetail.texts).toContain('防御');
    expect(ctxBossDetail.texts).toContain('10');
  });

  it('选中栅栏后再次右键：消费本次右键（取消移动圆圈与移动）并展开信息；选中营门保留右键菜单不消费', () => {
    const { scene, fence, gate, triggerFire } = makeScene();
    const selection = makeSelection(scene);

    expect(selection.handleInput(leftDown(400, 480))).toBe(false);
    expect(selection.selectedEntity).toBe(fence);
    expect(selection.handleInput(rightDown(400, 480))).toBe(true);
    expect(selection._detailVisible).toBe(true);
    expect(triggerFire).toHaveBeenCalledWith('entity.inspectToggle', { entity: fence, expanded: true });
    const ctx = makeFakeCtx();
    selection.renderScreen(ctx);
    expect(ctx.texts).toContain('木栅栏');
    expect(ctx.texts).toContain('80/100');

    // 被选中的营门：右键返回 false 不消费，交给营门开关轮盘
    selection.select(gate, { source: 'mouse' });
    expect(selection.selectedEntity).toBe(gate);
    expect(selection.handleInput(rightDown(500, 480))).toBe(false);
  });

  it('右键未选中的非物品：不消费不选中（照常走右键移动/指挥）', () => {
    const { scene } = makeScene();
    const selection = makeSelection(scene);
    expect(selection.handleInput(rightDown(600, 480))).toBe(false);
    expect(selection.selectedEntity).toBeNull();
  });

  it('战斗状态下不能选中物品：右键不消费不选中，直接 select 也被拒绝；已选中物品进战斗即取消', () => {
    const { scene, item, combatRef } = makeScene();
    combatRef.value = true;
    const selection = makeSelection(scene);
    expect(selection.handleInput(rightDown(125, 200))).toBe(false);
    expect(selection.selectedEntity).toBeNull();
    selection.select(item);
    expect(selection.selectedEntity).toBeNull();

    combatRef.value = false;
    expect(selection.handleInput(rightDown(125, 200))).toBe(true);
    expect(selection.selectedEntity).toBe(item);
    combatRef.value = true;
    selection.update();
    expect(selection.selectedEntity).toBeNull();
    expect(selection._detailVisible).toBe(false);
  });

  it('物品被拾取/移出列表、实体被移除后 update 自动取消选中', () => {
    const { scene, item, pickups, npc, all } = makeScene();
    const onDeselect = vi.fn();
    const selection = makeSelection(scene, { onDeselect });
    selection.handleInput(rightDown(125, 200));
    item.picked = true;
    selection.update();
    expect(selection.selectedEntity).toBeNull();
    expect(onDeselect).toHaveBeenCalledWith(item);

    const second = pickups[1];
    selection.handleInput(rightDown(305, 200));
    expect(selection.selectedEntity).toBe(second);
    pickups.splice(pickups.indexOf(second), 1);
    selection.update();
    expect(selection.selectedEntity).toBeNull();

    selection.select(npc);
    expect(selection.selectedEntity).toBe(npc);
    all.splice(all.indexOf(npc), 1);
    selection.update();
    expect(selection.selectedEntity).toBeNull();
  });

  it('轮盘/选点/军队模式/瞄准进行中不抢右键（不选中物品、不切换详情）', () => {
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

  it('右键消费经 PICKUP 通道路由同步 markMouseClickHandled（取消移动圆圈动画/移动）', () => {
    const { scene, item, fence } = makeScene();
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
    const dispatchRightClick = (x, y) => {
      router.enqueue(new InputEvent({
        type: InputEventType.POINTER_DOWN,
        device: InputDevice.MOUSE,
        button: PointerButton.RIGHT,
        world: { x, y }
      }));
      return router.dispatch();
    };

    // 右键未选中的栅栏：不消费（照常移动）
    expect(dispatchRightClick(400, 480)[0].consumedBy).toBeNull();
    expect(inputManager.markMouseClickHandled).not.toHaveBeenCalled();

    // 右键物品：选中并消费 → markMouseClickHandled
    expect(dispatchRightClick(125, 200)[0].consumedBy).toBe(InputHandler.PICKUP);
    expect(selection.selectedEntity).toBe(item);
    expect(inputManager.markMouseClickHandled).toHaveBeenCalledTimes(1);

    // 左键选中栅栏后再右键它：消费 → markMouseClickHandled（不落移动/圆圈）
    selection.handleInput(leftDown(400, 480));
    expect(selection.selectedEntity).toBe(fence);
    expect(dispatchRightClick(400, 480)[0].consumedBy).toBe(InputHandler.PICKUP);
    expect(selection._detailVisible).toBe(true);
    expect(inputManager.markMouseClickHandled).toHaveBeenCalledTimes(2);
  });
});
