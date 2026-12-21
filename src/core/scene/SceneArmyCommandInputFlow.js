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

/**
 * SceneArmyCommandInputFlow - 战场指挥输入流（模块 15 · M15-1）
 *
 * 右键 release-based + 长按轮盘：
 * - 右键按下：不执行任何命令（MovementSystem.handleClickMovement 已改为等松开）；
 * - 按住 ≥ ARMY_COMMAND_LONG_PRESS_MS：打开战场指挥轮盘（ArmyCommandWheel），
 *   鼠标方向选命令，松开执行；命令后自动回武将（瞬态原则，不写持久选择态）；
 * - 松开 < 长按阈值：短按交给 MovementSystem 的原右键逻辑（玩家点地移动/有选中时语义化意图）；
 * - 轮盘选「移动 / 建造」：进入一次性选点态，左键确认目标点、右键取消。
 *
 * 挂载阶段：FramePhase.PRIORITY_INPUT（在 SceneInputFlow 输入路由之后、SYSTEMS 之前）——
 * 这里看到的 isMouseClickHandled 已反映 UI 是否吞掉点击；标记 handled 也在 MovementSystem 之前生效。
 */

import { FramePhase } from './GameSceneRuntime.js';
import { ArmyCommandWheel } from '../../ui/ArmyCommandWheel.js';
import { ARMY_FORMATIONS } from '../../systems/UnitCombatModifiers.js';
import { ARMY_CONSTRUCTION_DEFS } from '../../systems/ArmyCommandSystem.js';
import { ARMY_WHEEL_ACTION, PadButton } from '../input/Xbox360Profile.js';

/** 右键按住达到该时长（毫秒）即进入轮盘；低于为短按（语义化/玩家移动）。 */
export const ARMY_COMMAND_LONG_PRESS_MS = 250;
/** 手柄选点光标移速（逻辑像素/秒，左摇杆推满时）。 */
const PAD_CURSOR_SPEED = 420;

/** 战场可建造项：箭塔归营地政令（模块 15），战场只留鹿角/挖坑/筑城。 */
const WHEEL_CONSTRUCTION_KEYS = Object.freeze(['caltrops', 'pit', 'fortify']);

function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export class SceneArmyCommandInputFlow {
  /**
   * @param {Object} scene - 场景（需 inputManager / camera / logicalWidth / logicalHeight）
   * @param {{wheel?: ArmyCommandWheel}} [options]
   */
  constructor(scene, { wheel = null } = {}) {
    this.scene = scene;
    this.wheel = wheel || new ArmyCommandWheel();
    this._attached = false;
    /** 当前按住中的右键（{ startedAt, x, y }）；未达长按阈值即松开时清空 */
    this._press = null;
    /** 手柄 LB 按住记录（{ startedAt }）；未达长按阈值松开即清空 */
    this._padPress = null;
    /** PC 键盘热键（V）按住记录（{ startedAt }） */
    this._keyPress = null;
    /** 键盘轮盘打开瞬间的鼠标锚点（移动 >16px 才开始选方向，避免误选） */
    this._keyboardPointerLock = null;
    /** 轮盘由哪个输入源打开：'mouse' | 'gamepad' | 'keyboard' | 'touch' | null */
    this._wheelSource = null;
    /** 选点态：{ kind:'move'|'construction', commandKey?:string } */
    this._pendingPlacement = null;
    /** 选点来源：'mouse' | 'gamepad' | 'keyboard' | 'touch' */
    this._placementSource = null;
    /** 手柄选点光标（逻辑屏幕坐标）与上次推进时间 */
    this._padCursor = null;
    this._padCursorAt = 0;
    const constructions = ARMY_CONSTRUCTION_DEFS
      .filter(def => WHEEL_CONSTRUCTION_KEYS.includes(def.key))
      .map(def => ({ key: def.key, label: def.label, kind: 'construction' }));
    this.wheel.setSources({ formations: ARMY_FORMATIONS, constructions });
  }

  /** 注册帧阶段钩子（幂等）。 */
  attach() {
    if (this._attached) return this;
    this._attached = true;
    this.scene.sceneRuntime?.onFramePhase?.(
      FramePhase.PRIORITY_INPUT,
      () => this.update(),
      'armyCommandInput'
    );
    // 同帧末确认本次右键按下没被 UI 吞掉：handleUIClick 在 PRIORITY_INPUT 之后才跑，
    // 被 UI 消费（handled=true）时废弃长按记录，不让轮盘在面板上误弹
    this.scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      () => this._confirmPress(),
      'armyCommandInputConfirm'
    );
    return this;
  }

  /** 帧末确认：按下帧被 UI 处理的点击不作为长按候选。 */
  _confirmPress() {
    if (!this._press) return;
    const input = this.scene.inputManager;
    if (!input || input.isMouseClickHandled?.() === true) this._press = null;
  }

  /** 输入流是否处于占用态（轮盘显示或选点中）。 */
  get active() {
    return this.wheel.visible === true || this._pendingPlacement != null;
  }

  /** 每帧推进（PRIORITY_INPUT 阶段）。 */
  update() {
    const scene = this.scene;
    const input = scene.inputManager;
    if (!input) return;
    // 选点态排在最前：手柄选点自身经 handlePlacementModalInput 占用输入（isWorldInputBlocked=true），
    // 不能当作「外部模态」把自己取消掉。
    if (this._pendingPlacement) {
      if (this._placementSource === 'gamepad') { this._updateGamepadPlacement(); return; }
      if (scene.context?.services?.input?.isWorldInputBlocked?.() === true) { this._cancel(); return; }
      this._updatePlacement(input);
      return;
    }
    // 模态/弹窗接管期间不开轮盘，并收起已打开的轮盘/选点态
    if (scene.context?.services?.input?.isWorldInputBlocked?.() === true) {
      this._cancel();
      return;
    }
    if (this.wheel.visible) {
      // 非鼠标来源的轮盘打开期间：吞掉鼠标按键（避免右键松开在地面走一步 / 左键点到世界）
      if (this._wheelSource !== 'mouse') {
        if (input.isMouseClicked?.() === true) input.markMouseClickHandled?.();
        if (input.isMouseReleased?.() === true && input.getMouseReleasedButton?.() === 2) input.markMouseClickHandled?.();
      }
      if (this._wheelSource === 'gamepad') this._updateGamepadWheel(input);
      else if (this._wheelSource === 'keyboard') this._updateKeyboardWheel(input);
      else if (this._wheelSource === 'touch') { /* 触屏由 touchMove/touchEnd 驱动 */ }
      else this._updateWheel(input);
      return;
    }
    this._trackPress(input);
    this._trackGamepadPress(input);
    this._trackKeyboard(input);
  }

  _armySystem() {
    return this.scene.armyCommandFlow?.system || null;
  }

  _cancel() {
    this._press = null;
    this._padPress = null;
    this._keyPress = null;
    this._keyboardPointerLock = null;
    this._pendingPlacement = null;
    this._placementSource = null;
    this._padCursor = null;
    if (this.wheel.visible) this.wheel.close();
    this._wheelSource = null;
  }

  _cancelPlacement() {
    this._pendingPlacement = null;
    this._placementSource = null;
    this._padCursor = null;
  }

  _closeWheel() {
    this.wheel.close();
    this._wheelSource = null;
    this._keyboardPointerLock = null;
  }

  /** 跟踪右键按住：按下记录、按住到阈值开轮盘、松开清记录（短按交给 MovementSystem）。 */
  _trackPress(input) {
    const mouse = input.mouse || {};
    if (mouse.isTouch === true) return; // 触屏不走右键长按（后续接虚拟按钮）
    const clickedRight = input.isMouseClicked?.() === true && input.getMouseButton?.() === 2;
    if (clickedRight && input.isMouseClickHandled?.() !== true) {
      const pos = input.getMousePosition?.() || { x: mouse.x || 0, y: mouse.y || 0 };
      this._press = { startedAt: nowMs(), x: Number(pos.x) || 0, y: Number(pos.y) || 0 };
      return;
    }
    if (!this._press) return;
    // 本次按压已被 UI/其它流程消费（pressHandled 跨帧）→ 不再作为长按候选
    if (input.isMousePressHandled?.() === true) { this._press = null; return; }
    if (input.isMouseButtonDown?.(2) !== true) {
      this._press = null; // 短按松开：不消费，等 MovementSystem 的松开分支处理
      return;
    }
    if (nowMs() - this._press.startedAt >= ARMY_COMMAND_LONG_PRESS_MS) {
      this._openWheel(input);
    }
  }

  _openWheel(input) {
    const press = this._press;
    this._press = null;
    const pointer = input.getMousePosition?.() || press || { x: 0, y: 0 };
    this._openWheelAt({ x: press?.x ?? pointer.x, y: press?.y ?? pointer.y }, 'mouse', pointer);
  }

  /** 打开轮盘（统一入口）：按来源决定圆心放置与置灰项。 */
  _openWheelAt(center, source, pointer = null) {
    this._wheelSource = source;
    this.wheel.open({
      x: center.x,
      y: center.y,
      width: this.scene.logicalWidth || 0,
      height: this.scene.logicalHeight || 0
    });
    const army = this._armySystem();
    const disabled = [];
    // 无骑兵时「骑兵冲锋」置灰
    if (army?.hasPlayerArmyCavalry && army.hasPlayerArmyCavalry() !== true) disabled.push('charge');
    this.wheel.setDisabled(disabled);
    if (pointer) this.wheel.updatePointer(pointer.x, pointer.y);
  }

  /** 轮盘按住/松开的帧推进（鼠标来源）。 */
  _updateWheel(input) {
    const pointer = input.getMousePosition?.() || { x: 0, y: 0 };
    if (input.isMouseButtonDown?.(2) === true) {
      this.wheel.updatePointer(pointer.x, pointer.y);
      return;
    }
    // 松开（或按键丢失）：按当前高亮结算，中心无高亮=取消
    this.wheel.updatePointer(pointer.x, pointer.y);
    const item = this.wheel.highlighted;
    this._closeWheel();
    if (!item) return;
    input.markMouseClickHandled?.(); // 吃掉本次松开，避免 MovementSystem 当作短按右键
    this._executeItem(item, 'mouse');
  }

  /** 跟踪手柄 LB 按住：长按开战场指挥轮盘（短按无动作）。 */
  _trackGamepadPress(input) {
    if (input.gamepad?.isConnected?.() !== true) { this._padPress = null; return; }
    if (input.isKeyPressed?.(ARMY_WHEEL_ACTION) === true) {
      this._padPress = { startedAt: nowMs() };
      return;
    }
    if (!this._padPress) return;
    if (input.isKeyDown?.(ARMY_WHEEL_ACTION) !== true) { this._padPress = null; return; }
    if (nowMs() - this._padPress.startedAt >= ARMY_COMMAND_LONG_PRESS_MS) {
      this._padPress = null;
      const center = {
        x: (Number(this.scene.logicalWidth) || 1280) / 2,
        y: (Number(this.scene.logicalHeight) || 720) / 2
      };
      this._openWheelAt(center, 'gamepad');
    }
  }

  /** 手柄轮盘：摇杆选方向、松开 LB 结算（不暂停世界）。 */
  _updateGamepadWheel(input) {
    const pad = input.gamepad;
    const center = this.wheel.center;
    if (!center || pad?.isConnected?.() !== true) { this._closeWheel(); return; }
    const pointer = this._stickPointer(pad, center);
    this.wheel.updatePointer(pointer.x, pointer.y);
    if (input.isKeyDown?.(ARMY_WHEEL_ACTION) === true) return;
    const item = this.wheel.highlighted;
    this._closeWheel();
    if (!item) return;
    this._executeItem(item, 'gamepad');
  }

  /** 跟踪 PC 键盘热键 V 按住：长按开轮盘（鼠标指向选方向，松开 V 执行）。 */
  _trackKeyboard(input) {
    const down = input.isKeyDown?.('v') === true || input.isKeyDown?.('V') === true;
    if (input.isKeyPressed?.('v') === true || input.isKeyPressed?.('V') === true) {
      this._keyPress = { startedAt: nowMs() };
      return;
    }
    if (!this._keyPress) return;
    if (!down) { this._keyPress = null; return; }
    if (nowMs() - this._keyPress.startedAt >= ARMY_COMMAND_LONG_PRESS_MS) {
      this._keyPress = null;
      // 记录开轮盘瞬间的鼠标位置：需先移动鼠标 >16px 才开始选方向（避免开轮盘即误选）
      const pointer = input.getMousePosition?.() || { x: 0, y: 0 };
      this._keyboardPointerLock = { x: Number(pointer.x) || 0, y: Number(pointer.y) || 0 };
      const center = {
        x: (Number(this.scene.logicalWidth) || 1280) / 2,
        y: (Number(this.scene.logicalHeight) || 720) / 2
      };
      this._openWheelAt(center, 'keyboard');
    }
  }

  /** 键盘轮盘（V 长按）：轮盘在屏幕中心，鼠标位置指向方向；松开 V 结算。 */
  _updateKeyboardWheel(input) {
    const pointer = input.getMousePosition?.() || { x: 0, y: 0 };
    const lock = this._keyboardPointerLock;
    if (lock) {
      if (Math.hypot(pointer.x - lock.x, pointer.y - lock.y) >= 16) {
        this._keyboardPointerLock = null;
        this.wheel.updatePointer(pointer.x, pointer.y);
      }
    } else {
      this.wheel.updatePointer(pointer.x, pointer.y);
    }
    const down = input.isKeyDown?.('v') === true || input.isKeyDown?.('V') === true;
    if (down) return;
    const item = this.wheel.highlighted;
    this._closeWheel();
    if (!item) return;
    this._executeItem(item, 'keyboard');
  }

  /** 触屏选点态是否激活（用于「再点指挥按钮取消」的入口判断）。 */
  get isTouchPlacementActive() {
    return this._pendingPlacement != null && this._placementSource === 'touch';
  }

  /** 取消触屏选点态（触屏没有右键，点指挥按钮=取消）。 @returns {boolean} 是否确实取消了 */
  cancelTouchPlacement() {
    if (!this.isTouchPlacementActive) return false;
    this._cancelPlacement();
    this.scene._showScreenTip?.('已取消。', { title: '战场指挥' });
    return true;
  }

  /**
   * 触屏长按指挥按钮：在按下的按钮位置开轮盘（TouchControlsCore 调用，传入逻辑坐标）。
   * 若当前处于触屏选点态（再长按一次指挥按钮）→ 取消选点，不开轮盘。
   * @param {{x:number,y:number}} point
   * @returns {boolean} 是否真的打开了轮盘
   */
  touchStart(point) {
    if (this.isTouchPlacementActive) { this.cancelTouchPlacement(); return false; }
    if (!point) return false;
    const center = { x: Number(point.x) || 0, y: Number(point.y) || 0 };
    this._openWheelAt(center, 'touch');
    this.wheel.updatePointer(center.x, center.y);
    return true;
  }

  /** 触屏拖动：手指相对轮心方向选向。 */
  touchMove(point) {
    if (!this.wheel.visible || this._wheelSource !== 'touch' || !point) return;
    this.wheel.updatePointer(Number(point.x) || 0, Number(point.y) || 0);
  }

  /** 触屏松手：按当前高亮结算（中心=取消）。 */
  touchEnd() {
    if (!this.wheel.visible || this._wheelSource !== 'touch') return;
    const item = this.wheel.highlighted;
    this._closeWheel();
    if (!item) return;
    this._executeItem(item, 'touch');
  }

  /** 摇杆方向 → 轮盘指针点（圆心 + 半径）：左右摇杆取推得更远的一根（LB 左手食指按，双拇指空闲）。 */
  _stickPointer(pad, center) {
    const left = pad.leftStick || { x: 0, y: 0, magnitude: 0 };
    const right = pad.rightStick || { x: 0, y: 0, magnitude: 0 };
    const stick = (Number(left.magnitude) || 0) >= (Number(right.magnitude) || 0) ? left : right;
    const magnitude = Number(stick.magnitude) || 0;
    if (magnitude < 0.35) return { x: center.x, y: center.y };
    const dx = Number(stick.x) || 0;
    const dy = Number(stick.y) || 0;
    const length = Math.hypot(dx, dy) || 1;
    const radius = 120;
    return { x: center.x + (dx / length) * radius, y: center.y + (dy / length) * radius };
  }

  _executeItem(item, source = 'mouse') {
    if (!item) return null;
    if (item.kind === 'stance') return this._applyStance(item.stance);
    if (item.kind === 'formation') return this._applyFormation(item.key);
    if (item.kind === 'move') return this._beginPlacement({ kind: 'move' }, source);
    if (item.kind === 'construction') return this._beginPlacement({ kind: 'construction', commandKey: item.key }, source);
    return null;
  }

  /** 战场指挥五档：走名册档位（指挥条同步高亮），由 SceneCompanionSquadFlow 转发到姿态机。 */
  _applyStance(stanceKey) {
    const scene = this.scene;
    const army = this._armySystem();
    if (stanceKey === 'charge' && army && army.hasPlayerArmyCavalry?.() !== true) {
      scene._showScreenTip?.('麾下没有骑兵，无法骑兵冲锋。', { title: '战场指挥' });
      return { ok: false, code: 'noCavalry' };
    }
    const squad = scene.companionSquadSystem || null;
    if (squad?.setStance) {
      const result = squad.setStance(stanceKey);
      if (result?.ok !== true && result?.code === 'moraleLocked') {
        scene._showScreenTip?.('士气低落，全军只能原地防守。', { title: '战场指挥' });
      }
      return result;
    }
    const legionId = scene.playerArmyId || army?.getPlayerArmyId?.() || '';
    return army?.applyStanceToArmy?.(legionId, stanceKey) || { ok: false, code: 'armyCommandUnavailable' };
  }

  /** 阵型：走名册档位（指挥条阵型按钮同步高亮），由 SceneCompanionSquadFlow 转发 setFormation。 */
  _applyFormation(key) {
    const scene = this.scene;
    const squad = scene.companionSquadSystem;
    if (squad?.setFormation) return squad.setFormation(key);
    return this._armySystem()?.setFormation?.(key) || { ok: false, code: 'armyCommandUnavailable' };
  }

  _beginPlacement(placement, source = 'mouse') {
    this._pendingPlacement = placement;
    this._placementSource = source;
    if (source === 'gamepad') {
      // 手柄选点：光标从屏幕中心（≈玩家）起步，左摇杆移动、A 确认、B 取消
      this._padCursor = {
        x: (Number(this.scene.logicalWidth) || 1280) / 2,
        y: (Number(this.scene.logicalHeight) || 720) / 2
      };
      this._padCursorAt = nowMs();
      this.scene._showScreenTip?.('左摇杆移动光标 · A 确认 · B 取消', { title: '战场指挥' });
      return { ok: true, placement };
    }
    const hint = source === 'touch'
      ? (placement.kind === 'move' ? '点击地面选择目标（点「指挥」取消）' : '点击地面选择建造位置（点「指挥」取消）')
      : (placement.kind === 'move' ? '左键选择移动目标（右键取消）' : '左键选择建造位置（右键取消）');
    this.scene._showScreenTip?.(hint, { title: '战场指挥' });
    return { ok: true, placement };
  }

  /** 选点态（鼠标/触屏/键盘）：左键确认 / 右键取消（右键不派发 Esc，避免同时触发系统菜单）。 */
  _updatePlacement(input) {
    const scene = this.scene;
    const rightClick = input.isMouseClicked?.() === true && input.getMouseButton?.() === 2;
    if (rightClick) {
      this._cancelPlacement();
      input.markMouseClickHandled?.();
      scene._showScreenTip?.('已取消。', { title: '战场指挥' });
      return;
    }
    const leftClick = input.isMouseClicked?.() === true && input.getMouseButton?.() === 0;
    if (!leftClick || input.isMouseClickHandled?.() === true) return;
    const pointer = input.getMousePosition?.() || { x: 0, y: 0 };
    const worldPos = this._screenToWorld(pointer.x, pointer.y);
    if (!worldPos) return;
    const placement = this._pendingPlacement;
    this._cancelPlacement();
    input.markMouseClickHandled?.();
    this._commitPlacement(placement, worldPos);
  }

  /** 手柄选点帧推进：左摇杆推光标（A 确认 / B 取消在 handlePlacementModalInput 处理）。 */
  _updateGamepadPlacement() {
    const pad = this.scene.inputManager?.gamepad;
    if (!pad?.isConnected?.() || !this._padCursor) { this._cancelPlacement(); return; }
    const now = nowMs();
    const dt = Math.min(0.1, Math.max(0, (now - (this._padCursorAt || now)) / 1000));
    this._padCursorAt = now;
    const stick = pad.leftStick || { x: 0, y: 0, magnitude: 0 };
    const magnitude = Number(stick.magnitude) || 0;
    if (magnitude > 0.15 && dt > 0) {
      const x = Number(stick.x) || 0;
      const y = Number(stick.y) || 0;
      const length = Math.hypot(x, y) || 1;
      const speed = PAD_CURSOR_SPEED * Math.min(1, magnitude);
      this._padCursor.x += (x / length) * speed * dt;
      this._padCursor.y += (y / length) * speed * dt;
    }
    const width = Number(this.scene.logicalWidth) || 1280;
    const height = Number(this.scene.logicalHeight) || 720;
    this._padCursor.x = Math.min(Math.max(this._padCursor.x, 8), width - 8);
    this._padCursor.y = Math.min(Math.max(this._padCursor.y, 8), height - 8);
  }

  /**
   * 手柄选点态的模态输入（由场景 handleModalInput 链在输入路由之前调用）：
   * 返回 true 会令 SceneInputFlow 置 _modalConsumed → 本帧世界输入被吞（A 的虚拟键 e 不会触发交互/拾取）。
   * A 确认 / B 取消；其余帧持续占用。
   */
  handlePlacementModalInput({ inputManager, gamepad } = {}) {
    if (!this._pendingPlacement || this._placementSource !== 'gamepad') return false;
    const pad = gamepad || inputManager?.gamepad || this.scene.inputManager?.gamepad;
    if (!pad?.isConnected?.()) { this._cancelPlacement(); return true; }
    if (pad.isButtonPressed?.(PadButton.A) === true) {
      const placement = this._pendingPlacement;
      const cursor = this._padCursor ? { ...this._padCursor } : null;
      this._cancelPlacement();
      const worldPos = cursor ? this._screenToWorld(cursor.x, cursor.y) : null;
      if (worldPos) this._commitPlacement(placement, worldPos);
      return true;
    }
    if (pad.isButtonPressed?.(PadButton.B) === true) {
      this._cancelPlacement();
      this.scene._showScreenTip?.('已取消。', { title: '战场指挥' });
      return true;
    }
    return true;
  }

  _screenToWorld(sx, sy) {
    const scene = this.scene;
    const camera = scene.camera;
    if (camera?.screenToWorld) return camera.screenToWorld(sx, sy);
    const pos = scene.inputManager?.getMouseWorldPosition?.(camera);
    return pos ? { x: pos.x, y: pos.y } : null;
  }

  _commitPlacement(placement, worldPos) {
    const army = this._armySystem();
    if (!army) return { ok: false, code: 'armyCommandUnavailable' };
    if (placement.kind === 'move') {
      const result = army.orderMove?.(worldPos) || { ok: false, code: 'orderUnavailable' };
      if (result.ok !== true && result.code === 'noSelection') {
        this.scene._showScreenTip?.('麾下没有可指挥的士兵。', { title: '战场指挥' });
      }
      return result;
    }
    if (placement.kind === 'construction') {
      const units = army.getPlayerArmyUnits?.() || [];
      const result = army.startConstruction?.(placement.commandKey, worldPos, units)
        || { ok: false, code: 'constructionUnavailable' };
      if (result.ok !== true) {
        this.scene._showScreenTip?.('没有可施工的士兵。', { title: '战场指挥' });
      }
      return result;
    }
    return { ok: false, code: 'unknownPlacement' };
  }

  /** 屏幕层渲染：轮盘或选点光标。 */
  renderWheel(ctx) {
    if (!ctx) return;
    if (this.wheel.visible) {
      this.wheel.render(ctx);
      return;
    }
    if (!this._pendingPlacement) return;
    // 选点态：光标处目标圈 + 准星（手柄用 _padCursor；触屏点地无悬停光标不画）
    if (this._placementSource === 'touch') return;
    const pointer = this._placementSource === 'gamepad' && this._padCursor
      ? this._padCursor
      : (this.scene.inputManager?.getMousePosition?.() || { x: 0, y: 0 });
    const color = this._pendingPlacement.kind === 'construction' ? '#e2b93b' : '#5fd38d';
    ctx.save();
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, 16, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pointer.x - 22, pointer.y);
    ctx.lineTo(pointer.x + 22, pointer.y);
    ctx.moveTo(pointer.x, pointer.y - 22);
    ctx.lineTo(pointer.x, pointer.y + 22);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}

export default SceneArmyCommandInputFlow;
