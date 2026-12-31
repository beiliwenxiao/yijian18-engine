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
 * - 轮盘选「移动 / 建造」：进入一次性选点态，左键确认目标点、右键取消；
 * - 右键点在主将大旗上打开「主将大旗」轮盘（招兵）；已选中营门时右键打开「营门」轮盘（开门 / 关门）。
 *
 * 挂载阶段：FramePhase.PRIORITY_INPUT（在 SceneInputFlow 输入路由之后、SYSTEMS 之前）——
 * 这里看到的 isMouseClickHandled 已反映 UI 是否吞掉点击；标记 handled 也在 MovementSystem 之前生效。
 */

import { FramePhase } from './GameSceneRuntime.js';
import { ArmyCommandWheel, ARMY_WHEEL_DEADZONE } from '../../ui/ArmyCommandWheel.js';
import { ARMY_FORMATIONS } from '../../systems/UnitCombatModifiers.js';
import { ARMY_CONSTRUCTION_DEFS } from '../../systems/ArmyCommandSystem.js';
import { ARMY_INTENT_META } from '../../systems/ArmyProject.js';
import { BANNER_ARMY_COMMAND_ITEMS, describeArmyOrderFailure } from '../../systems/ArmyCommandCatalog.js';
import { resolveCommandRoute } from '../../systems/CommandIntentRouter.js';
import { ARMY_WHEEL_ACTION, ARMY_COMMAND_ACTION, PadButton } from '../input/Xbox360Profile.js';

/** 右键按住达到该时长（毫秒）即进入轮盘；低于为短按（语义化/玩家移动）。 */
export const ARMY_COMMAND_LONG_PRESS_MS = 250;
/** 手柄选点光标移速（逻辑像素/秒，左摇杆推满时）。 */
const PAD_CURSOR_SPEED = 420;
/** 军队模式（M15-2）：右摇杆推军势方向时，目标点距军队质心的距离（世界像素）与节流间隔。 */
const ARMY_MODE_PUSH_DISTANCE = 240;
const ARMY_MODE_PUSH_INTERVAL_MS = 140;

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
    /** 战术命令事件序号（供 army.tacticalCommandIssued 幂等 operationId） */
    this._tacticalEventSeq = 0;
    /** 触发键松开后的停驻态（轮盘保持打开：此态下指针回中心退回上级，或点击选向） */
    this._wheelLatched = false;
    this._latchedCenterArmed = true;
    /**
     * 营门轮盘指针锁（{x,y}|null）：右键点在营门上时轮盘圆心可能被屏幕边缘钳制，
     * 指针未离开按下点 16px 前不按方向高亮（避免「点一下就误选唯一方向项」）。
     */
    this._pagePointerLock = null;
    /** 触屏当前指针（供 touchEnd 判定中心释放） */
    this._touchPointer = null;
    /** 营门轮盘（page='gate'）操作的营门实体（右键时选中的营门） */
    this._gateWheelEntity = null;
    /** 选点态：{ kind:'move'|'construction', commandKey?:string } */
    this._pendingPlacement = null;
    /** 选点来源：'mouse' | 'gamepad' | 'keyboard' | 'touch' */
    this._placementSource = null;
    /** 手柄选点光标（逻辑屏幕坐标）与上次推进时间 */
    this._padCursor = null;
    this._padCursorAt = 0;
    /** 军队模式（M15-2）：L3 短按进入，左摇杆移军旗光标、A 确认、右摇杆推军势、B/L3 退出 */
    this._armyMode = false;
    this._armyCursor = null;
    this._armyCursorAt = 0;
    /** L3 按住记录（短按=军队模式，长按=指挥条） */
    this._armyButtonPress = null;
    /** 右摇杆推杆：{ active, lastAt } */
    this._rightStickMove = null;
    /** 当前右摇杆方向（{x,y}|null），渲染方向提示用 */
    this._armyDirection = null;
    /** 本帧军队模式模态已处理（区分自身模态与外部面板抢占） */
    this._armyModalThisFrame = false;
    const constructions = ARMY_CONSTRUCTION_DEFS
      .filter(def => WHEEL_CONSTRUCTION_KEYS.includes(def.key))
      .map(def => ({ key: def.key, label: def.label, kind: 'construction' }));
    this.wheel.setSources({ formations: ARMY_FORMATIONS, constructions });
    /** 募兵档位页当前选中的兵种模板 id（默认黄巾信众） */
    this._musterEnemyId = 'enemy.s02_believer';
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

  /** 是否处于军队模式（M15-2）。 */
  get armyMode() {
    return this._armyMode === true;
  }

  /** 每帧推进（PRIORITY_INPUT 阶段）。 */
  update() {
    const scene = this.scene;
    const input = scene.inputManager;
    if (!input) return;
    // 军队模式：输入主要在 handleArmyModeModalInput 中处理；外部模态抢占时退出；
    // 未接入 handleModalInput 链的场景在 PRIORITY_INPUT 兜底处理（不吞世界输入但功能可用）。
    if (this._armyMode) {
      const ownModal = this._armyModalThisFrame === true;
      this._armyModalThisFrame = false;
      if (scene.context?.services?.input?.isWorldInputBlocked?.() === true && !ownModal) {
        this.exitArmyMode({ silent: true });
        return;
      }
      if (!ownModal) {
        this.handleArmyModeModalInput({
          inputManager: input,
          gamepad: input.gamepad,
          viaModal: false
        });
      }
      return;
    }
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
      this._syncBannerSubpage();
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
    this._trackArmyButton(input);
  }

  _armySystem() {
    return this.scene.armyCommandFlow?.system || null;
  }

  _cancel() {
    // 鼠标轮盘被外部打断（模态等）时，本次右键一律消费掉：
    // - 仍按住：pressHandled 跨帧保持，随后的松开沿不会落进 MovementSystem 的短按右键；
    // - 恰在松开帧被打断（按钮已抬起）：本帧 handled 让松开沿同样被吃掉。
    // 否则玩家会被右击带走一步。
    if (this._wheelSource === 'mouse') {
      this.scene?.inputManager?.markMouseClickHandled?.();
    }
    this._press = null;
    this._padPress = null;
    this._keyPress = null;
    this._keyboardPointerLock = null;
    this._pendingPlacement = null;
    this._placementSource = null;
    this._padCursor = null;
    if (this.wheel.visible) this.wheel.close();
    this._wheelSource = null;
    this._wheelLatched = false;
    this._latchedCenterArmed = true;
    this._pagePointerLock = null;
    this._touchPointer = null;
    this._gateWheelEntity = null;
  }

  _cancelPlacement() {
    this._pendingPlacement = null;
    this._placementSource = null;
    this._padCursor = null;
  }

  _closeWheel() {
    this.wheel.close();
    this._wheelSource = null;
    this._wheelLatched = false;
    this._latchedCenterArmed = true;
    this._pagePointerLock = null;
    this._touchPointer = null;
    this._keyboardPointerLock = null;
    this._gateWheelEntity = null;
  }

  /** 松开过一次后的停驻态：指针/摇杆进入中心死区即退回上级一层（离开中心后才允许下次触发）。 */
  _updateLatchedCenterBack(pointer) {
    if (!pointer || !this.wheel.visible) return;
    const center = this.wheel.center;
    if (!center) return;
    if (Math.hypot(pointer.x - center.x, pointer.y - center.y) < ARMY_WHEEL_DEADZONE) {
      if (this._latchedCenterArmed) {
        this.wheel.backToParent();
        this._latchedCenterArmed = false;
      }
    } else {
      this._latchedCenterArmed = true;
    }
  }

  /** 营门轮盘指针锁：未离开按下点 16px 前强制清高亮（轮心可能被屏幕边缘钳制）。 */
  _applyPagePointerLock(pointer) {
    const lock = this._pagePointerLock;
    if (!lock) {
      this.wheel.updatePointer(pointer.x, pointer.y);
      return false;
    }
    if (Math.hypot(pointer.x - lock.x, pointer.y - lock.y) >= 16) {
      this._pagePointerLock = null;
      this.wheel.updatePointer(pointer.x, pointer.y);
      return false;
    }
    const center = this.wheel.center;
    if (center) this.wheel.updatePointer(center.x, center.y);
    return true;
  }

  /** 跟踪右键按住：按下记录、按住到阈值开轮盘、松开清记录（短按交给 MovementSystem）。 */
  _trackPress(input) {
    const mouse = input.mouse || {};
    if (mouse.isTouch === true) return; // 触屏不走右键长按（后续接虚拟按钮）
    const clickedRight = input.isMouseClicked?.() === true && input.getMouseButton?.() === 2;
    if (clickedRight && input.isMouseClickHandled?.() !== true) {
      const pos = input.getMousePosition?.() || { x: mouse.x || 0, y: mouse.y || 0 };
      const px = Number(pos.x) || 0;
      const py = Number(pos.y) || 0;
      // 点在主将大旗上：打开主将大旗轮盘（招兵），不落入玩家/军团移动或长按轮盘计时
      if (this._hitPlayerMainBanner(px, py)) {
        input.markMouseClickHandled?.();
        this._openWheelAt({ x: px, y: py }, 'mouse', null, { page: 'banner' });
        this._pagePointerLock = { x: px, y: py };
        return;
      }
      // 已选中营门：右键打开「营门」轮盘（开门 / 关门），不落玩家/军团移动指令
      const selectedGate = this._selectedCampGate();
      if (selectedGate) {
        input.markMouseClickHandled?.();
        this._openWheelAt({ x: px, y: py }, 'mouse', null, { page: 'gate', gateEntity: selectedGate });
        // 点选营门后鼠标可能未移开按下点：指针锁 + 松开停驻（需移动 >16px 才高亮）
        this._pagePointerLock = { x: px, y: py };
        return;
      }
      // 其余位置（含主将大旗）按普通右键处理：记录长按候选（短按由 MovementSystem 处理）
      this._press = { startedAt: nowMs(), x: px, y: py };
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

  /**
   * 打开轮盘（统一入口）：按来源决定圆心放置、初始页与置灰项。
   * @param {{x:number,y:number}} center
   * @param {string} source 'mouse'|'gamepad'|'keyboard'|'touch'
   * @param {{x:number,y:number}|null} [pointer]
   * @param {{page?:string}} [options]
   */
  _openWheelAt(center, source, pointer = null, options = {}) {
    const page = options.page === 'gate' ? 'gate' : (options.page === 'banner' ? 'banner' : 'main');
    this._wheelSource = source;
    this._wheelLatched = false;
    this._latchedCenterArmed = true;
    this._pagePointerLock = null;
    this._touchPointer = null;
    this._gateWheelEntity = null;
    this.wheel.open({
      x: center.x,
      y: center.y,
      width: this.scene.logicalWidth || 0,
      height: this.scene.logicalHeight || 0,
      page
    });
    this.wheel.setCurrentFollowScale(this.scene.followScale?.getScale?.() || 'all');
    if (page === 'gate' || page === 'banner') {
      if (page === 'gate') {
        const entity = options.gateEntity || this._selectedCampGate();
        this._gateWheelEntity = entity || null;
        this.wheel.setGateOpen(this.scene.campFoundation?.isCampGateOpen?.(entity) === true);
      }
      this.wheel.setDisabled([]);
      if (page === 'banner') {
        this.wheel.setBannerMoveMode(this.scene.mainBannerSystem?.getPlayerBannerMoveMode?.() || 'follow');
        this._buildBannerRootDynamicItems();
        this._buildArmyOrdersDynamicItems();
        this._buildBannerGatePickItems();
        this.wheel.setDisabled([]);
      }
      if (pointer) this.wheel.updatePointer(pointer.x, pointer.y);
      return;
    }
    const army = this._armySystem();
    const currentFormation = this.scene.companionSquadSystem?.getFormation?.()
      || army?.getFormation?.() || null;
    this.wheel.setCurrentFormation(currentFormation);
    const disabled = [];
    // 无骑兵时「骑兵冲锋」置灰
    if (army?.hasPlayerArmyCavalry && army.hasPlayerArmyCavalry() !== true) disabled.push('charge');
    this.wheel.setDisabled(disabled);
    if (pointer) this.wheel.updatePointer(pointer.x, pointer.y);
  }

  /** 轮盘按住/松开的帧推进（鼠标来源）。 */
  _updateWheel(input) {
    const pointer = input.getMousePosition?.() || { x: 0, y: 0 };
    /** 营门页/主将大旗页：右键点选后需停驻待选（不随手势松开直接关闭） */
    const latchPage = this.wheel.page === 'gate' || this.wheel.page === 'banner';
    if (this._wheelLatched) {
      // 右键松开后的停驻态：跟随指针高亮；鼠标进入中心退回上级；
      // 再按右键重新抓取（按住期间回中心不退）；左键点击高亮项直接执行；Esc 关闭。
      if (latchPage) this._applyPagePointerLock(pointer);
      else this.wheel.updatePointer(pointer.x, pointer.y);
      if (input.isKeyPressed?.('escape') === true) {
        input.markMouseClickHandled?.();
        this._closeWheel();
        return;
      }
      if (input.isMouseButtonDown?.(2) === true) {
        this._wheelLatched = false;
        this._latchedCenterArmed = true;
        input.markMouseClickHandled?.();
        return;
      }
      this._updateLatchedCenterBack(pointer);
      if (input.isMouseClicked?.() === true && input.getMouseButton?.() === 0) {
        const item = this.wheel.highlighted;
        input.markMouseClickHandled?.();
        this._executeWheelItem(item, 'mouse');
      }
      return;
    }
    if (input.isMouseButtonDown?.(2) === true) {
      if (latchPage) this._applyPagePointerLock(pointer);
      else this.wheel.updatePointer(pointer.x, pointer.y);
      return;
    }
    // 营门页：指针自按下起未离开按下点（右键快速点选）→ 保持轮盘待机，不做方向选择
    const lock = this._pagePointerLock;
    if (latchPage && lock && Math.hypot(pointer.x - lock.x, pointer.y - lock.y) < 16) {
      input.markMouseClickHandled?.();
      const center = this.wheel.center;
      if (center) this.wheel.updatePointer(center.x, center.y);
      this._wheelLatched = true;
      return;
    }
    // 右键松开：子页在中心松开 → 退回上级并保持打开待机；其余按高亮结算/取消关闭
    this.wheel.updatePointer(pointer.x, pointer.y);
    const result = this.wheel.release(pointer.x, pointer.y);
    // 本次右键已作为「长按轮盘」手势消费：无论选中项还是中心取消，松开沿都要吃掉，
    // 否则 MovementSystem 会把松开帧当作短按右键 → 玩家/军团移动。
    input.markMouseClickHandled?.();
    if (result.action === 'back') {
      this._wheelLatched = true;
      this._latchedCenterArmed = false; // 已在中心松开，需先移出中心再移入才触发待机回退
      return;
    }
    // 营门轮盘在中心松开（右键快速点选）：保持打开待机，等玩家点选操作项
    if (latchPage && result.action === 'cancel' && this.wheel.center) {
      const dist = Math.hypot(pointer.x - this.wheel.center.x, pointer.y - this.wheel.center.y);
      if (dist < ARMY_WHEEL_DEADZONE) {
        this._pagePointerLock = { x: pointer.x, y: pointer.y };
        this._wheelLatched = true;
        return;
      }
    }
    if (!result.item) { this._closeWheel(); return; }
    this._executeWheelItem(result.item, 'mouse');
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
    if (this._wheelLatched) {
      // 松开 LB 后的待机态：摇杆回中心退回上级；A 执行高亮项、B 关闭、再按 LB 重新抓取
      if (pad.isButtonPressed?.(PadButton.B) === true) { this._closeWheel(); return; }
      if (input.isKeyDown?.(ARMY_WHEEL_ACTION) === true) {
        this._wheelLatched = false;
        this._latchedCenterArmed = true;
        return;
      }
      this._updateLatchedCenterBack(pointer);
      if (pad.isButtonPressed?.(PadButton.A) === true) {
        const item = this.wheel.highlighted;
        this._executeWheelItem(item, 'gamepad');
      }
      return;
    }
    if (input.isKeyDown?.(ARMY_WHEEL_ACTION) === true) return;
    const result = this.wheel.release(pointer.x, pointer.y);
    if (result.action === 'back') {
      this._wheelLatched = true;
      this._latchedCenterArmed = false;
      return;
    }
    if (!result.item) { this._closeWheel(); return; }
    this._executeWheelItem(result.item, 'gamepad');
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
    if (this._wheelLatched) {
      // 松开 V 后的待机态：鼠标回中心退回上级；Esc 关闭、Enter/空格/左键执行高亮项、再按 V 重新抓取
      if (input.isKeyPressed?.('escape') === true) { this._closeWheel(); return; }
      if (down) {
        this._wheelLatched = false;
        this._latchedCenterArmed = true;
        return;
      }
      this._updateLatchedCenterBack(pointer);
      const confirm = input.isKeyPressed?.('enter') === true
        || input.isKeyPressed?.('space') === true
        || (input.isMouseClicked?.() === true && input.getMouseButton?.() === 0);
      if (confirm) {
        const item = this.wheel.highlighted;
        input.markMouseClickHandled?.();
        this._executeWheelItem(item, 'keyboard');
      }
      return;
    }
    if (down) return;
    const result = this.wheel.release(pointer.x, pointer.y);
    if (result.action === 'back') {
      this._wheelLatched = true;
      this._latchedCenterArmed = false;
      return;
    }
    if (!result.item) { this._closeWheel(); return; }
    this._executeWheelItem(result.item, 'keyboard');
  }

  // ─── 军队模式（模块 15 · M15-2）：L3 短按进入 / 长按指挥条 ──────────────

  /** 跟踪手柄 L3：短按=切换军队模式，长按（≥阈值）=开关亲卫队指挥条（原 LS 行为保留）。 */
  _trackArmyButton(input) {
    if (input.gamepad?.isConnected?.() !== true) { this._armyButtonPress = null; return; }
    if (input.isKeyPressed?.(ARMY_COMMAND_ACTION) === true) {
      this._armyButtonPress = { startedAt: nowMs(), longFired: false };
      return;
    }
    if (!this._armyButtonPress) return;
    const down = input.isKeyDown?.(ARMY_COMMAND_ACTION) === true;
    const elapsed = nowMs() - this._armyButtonPress.startedAt;
    if (down) {
      if (this._armyButtonPress.longFired !== true && elapsed >= ARMY_COMMAND_LONG_PRESS_MS) {
        this._armyButtonPress.longFired = true;
        // L3 长按：开关亲卫队指挥条（与 PC F 同回调；不进入军队模式）
        if (this.scene.canOpenArmyCommand?.() !== false) {
          this.scene.toggleArmyCommandHud?.();
        }
      }
      return;
    }
    const wasLong = this._armyButtonPress.longFired === true;
    this._armyButtonPress = null;
    if (!wasLong) this.toggleArmyMode();
  }

  /** 切换军队模式（进入/退出）。 @returns {boolean} 切换后的军队模式状态 */
  toggleArmyMode() {
    if (this._armyMode) return this.exitArmyMode();
    return this.enterArmyMode();
  }

  /**
   * 进入军队模式（手柄）：左摇杆移动军旗光标、A 确认、右摇杆推军势、B/L3 退出。
   * @returns {boolean} 是否成功进入
   */
  enterArmyMode() {
    if (this._armyMode) return true;
    const scene = this.scene;
    const army = this._armySystem();
    const units = army?.getPlayerArmyUnits?.() || [];
    if (units.length === 0) {
      scene._showScreenTip?.('麾下没有可指挥的士兵。', { title: '军队模式' });
      return false;
    }
    if (scene.context?.services?.input?.isWorldInputBlocked?.() === true) return false;
    this._armyMode = true;
    this._armyCursor = {
      x: (Number(scene.logicalWidth) || 1280) / 2,
      y: (Number(scene.logicalHeight) || 720) / 2
    };
    this._armyCursorAt = nowMs();
    this._rightStickMove = { active: false, lastAt: 0 };
    this._armyDirection = null;
    this._armyButtonPress = null;
    this._armyModalThisFrame = false;
    scene._showScreenTip?.('军队模式：左摇杆军旗光标 · A 下令 · 右摇杆推军势 · B/L3 退出', { title: '军队模式' });
    return true;
  }

  /** 退出军队模式（B / L3 短按 / 外部模态抢占）；推杆中退出视为松手并 hold。 */
  exitArmyMode({ silent = false } = {}) {
    if (!this._armyMode) return false;
    const wasPushing = this._rightStickMove?.active === true;
    this._armyMode = false;
    this._armyCursor = null;
    this._armyDirection = null;
    this._rightStickMove = null;
    this._armyButtonPress = null;
    this._armyModalThisFrame = false;
    if (wasPushing) this._holdPlayerArmy();
    if (silent !== true) this.scene._showScreenTip?.('已退出军队模式。', { title: '军队模式' });
    return false;
  }

  /**
   * 军队模式帧输入（由场景 handleModalInput 链在输入路由之前调用）：
   * 返回 true 置 _modalConsumed → 武将移动/攻击/交互被吞，摇杆专供军旗光标与军势推杆。
   */
  handleArmyModeModalInput({ inputManager = null, gamepad = null, viaModal = true } = {}) {
    if (!this._armyMode) return false;
    if (viaModal !== false) this._armyModalThisFrame = true;
    const input = inputManager || this.scene.inputManager;
    const pad = gamepad || input?.gamepad || this.scene.inputManager?.gamepad;
    if (!pad?.isConnected?.()) {
      this.exitArmyMode({ silent: true });
      return true;
    }
    // L3 短按退出 / 长按指挥条（虚拟键 armyCommand 由 GamepadManager 注入）
    if (input?.isKeyPressed || input?.isKeyDown) this._trackArmyButton(input);
    if (this._armyMode !== true) return true;
    if (pad.isButtonPressed?.(PadButton.B) === true) {
      this.exitArmyMode();
      return true;
    }
    this._updateArmyCursor(pad);
    this._updateArmyRightStick(pad);
    if (pad.isButtonPressed?.(PadButton.A) === true) this._confirmArmyCursor();
    return true;
  }

  /** 左摇杆推军旗光标（推杆量决定移速）。 */
  _updateArmyCursor(pad) {
    const now = nowMs();
    const dt = Math.min(0.1, Math.max(0, (now - (this._armyCursorAt || now)) / 1000));
    this._armyCursorAt = now;
    const stick = pad.leftStick || { x: 0, y: 0, magnitude: 0 };
    const magnitude = Number(stick.magnitude) || 0;
    if (magnitude > 0.15 && dt > 0 && this._armyCursor) {
      const x = Number(stick.x) || 0;
      const y = Number(stick.y) || 0;
      const length = Math.hypot(x, y) || 1;
      const speed = PAD_CURSOR_SPEED * Math.min(1, magnitude);
      this._armyCursor.x += (x / length) * speed * dt;
      this._armyCursor.y += (y / length) * speed * dt;
    }
    if (!this._armyCursor) return;
    const width = Number(this.scene.logicalWidth) || 1280;
    const height = Number(this.scene.logicalHeight) || 720;
    this._armyCursor.x = Math.min(Math.max(this._armyCursor.x, 8), width - 8);
    this._armyCursor.y = Math.min(Math.max(this._armyCursor.y, 8), height - 8);
  }

  /** 右摇杆推军势：推杆期间节流向军队质心前方 240px 喂 orderMove；松手 hold 停在原地。 */
  _updateArmyRightStick(pad) {
    if (!this._rightStickMove) this._rightStickMove = { active: false, lastAt: 0 };
    const right = pad.rightStick || { x: 0, y: 0, magnitude: 0 };
    const magnitude = Number(right.magnitude) || 0;
    const now = nowMs();
    if (magnitude > 0.3) {
      const x = Number(right.x) || 0;
      const y = Number(right.y) || 0;
      if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return;
      this._armyDirection = { x, y };
      this._rightStickMove.active = true;
      if (now - (this._rightStickMove.lastAt || 0) >= ARMY_MODE_PUSH_INTERVAL_MS) {
        this._rightStickMove.lastAt = now;
        const target = this._armyDirectionTarget();
        if (target) {
          const result = this._armySystem()?.orderMove?.(target) || null;
          if (result?.ok !== true && result?.code === 'noSelection') {
            this.scene._showScreenTip?.('麾下没有可指挥的士兵。', { title: '军队模式' });
          }
        }
      }
      return;
    }
    if (this._rightStickMove.active === true) {
      // 松手：部队停在该点（hold），不自动回如下 escort；恢复跟随用轮盘「跟随将领」
      this._rightStickMove.active = false;
      this._armyDirection = null;
      this._holdPlayerArmy();
    }
  }

  /** 右摇杆方向 → 军队质心前方 ARMY_MODE_PUSH_DISTANCE 的临时目标点。 */
  _armyDirectionTarget() {
    if (!this._armyDirection) return null;
    const units = this._armySystem()?.getPlayerArmyUnits?.() || [];
    let sx = 0;
    let sy = 0;
    let samples = 0;
    for (const entity of units) {
      const position = entity?.getComponent?.('transform')?.position;
      if (!position || !Number.isFinite(Number(position.x)) || !Number.isFinite(Number(position.y))) continue;
      sx += Number(position.x);
      sy += Number(position.y);
      samples += 1;
    }
    if (samples === 0) return null;
    const length = Math.hypot(this._armyDirection.x, this._armyDirection.y) || 1;
    return {
      x: sx / samples + (this._armyDirection.x / length) * ARMY_MODE_PUSH_DISTANCE,
      y: sy / samples + (this._armyDirection.y / length) * ARMY_MODE_PUSH_DISTANCE
    };
  }

  /** 军旗光标 A 确认：按语义化意图对玩家军团下令（突击/移动驻守/跟随/抢救，与悬停预览同源）。 */
  _confirmArmyCursor() {
    const cursor = this._armyCursor;
    if (!cursor) return;
    const worldPos = this._screenToWorld(cursor.x, cursor.y);
    if (!worldPos) return;
    const army = this._armySystem();
    if (!army) return;
    const units = army.getPlayerArmyUnits?.() || [];
    const result = army.executeIntentForUnits?.(worldPos, units) || { ok: false, code: 'noSelection' };
    if (result.ok === true) {
      const meta = ARMY_INTENT_META[result.intent] || ARMY_INTENT_META.hold;
      this.scene._showScreenTip?.(`军旗下令：${meta.label}`, { title: '军队模式' });
    } else if (result.code === 'noSelection') {
      this.scene._showScreenTip?.('麾下没有可指挥的士兵。', { title: '军队模式' });
    }
  }

  /** 玩家军团切 hold（推杆松手/退出军队模式停步用）。 */
  _holdPlayerArmy() {
    const scene = this.scene;
    const squad = scene.companionSquadSystem;
    if (squad?.setStance) {
      squad.setStance('hold');
      return;
    }
    const army = this._armySystem();
    const legionId = scene.playerArmyId || army?.getPlayerArmyId?.() || '';
    army?.applyStanceToArmy?.(legionId, 'hold');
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
    this._touchPointer = { x: center.x, y: center.y };
    this.wheel.updatePointer(center.x, center.y);
    return true;
  }

  /** 触屏拖动：手指相对轮心方向选向。 */
  touchMove(point) {
    if (!this.wheel.visible || this._wheelSource !== 'touch' || !point) return;
    this._touchPointer = { x: Number(point.x) || 0, y: Number(point.y) || 0 };
    this.wheel.updatePointer(this._touchPointer.x, this._touchPointer.y);
  }

  /** 触屏松手：子页中心松手=退回一级菜单（保持打开）；其余按高亮结算（中心=取消关闭）。 */
  touchEnd() {
    if (!this.wheel.visible || this._wheelSource !== 'touch') return;
    const pointer = this._touchPointer || this.wheel.center || { x: 0, y: 0 };
    this.wheel.updatePointer(pointer.x, pointer.y);
    const result = this.wheel.release(pointer.x, pointer.y);
    if (result.action === 'back') {
      this._wheelLatched = true;
      this._touchPointer = null;
      return;
    }
    this._executeWheelItem(result.item, 'touch');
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
    if (item.disabled === true || this.wheel.isDisabled(item.key)) return { ok: false, code: 'disabled' };
    if (item.kind === 'followScale') {
      const api = this.scene.followScale;
      const res = api?.apply?.(item.scale) || { ok: false, message: '当前无法调编，已按原编制跟随主将。' };
      const stanceRes = this._applyStance('escort');
      this.scene._showScreenTip?.(res.message || '已按当前编制跟随主将。', { title: '跟随主将' });
      return {
        ...(stanceRes && typeof stanceRes === 'object' ? stanceRes : { ok: true }),
        followScale: res
      };
    }
    if (item.kind === 'stance') return this._applyStance(item.stance);
    if (item.kind === 'formation') return this._applyFormation(item.key);
    if (item.kind === 'move') return this._beginPlacement({ kind: 'move' }, source);
    if (item.kind === 'ambush') return this._applyTacticalAmbush();
    if (item.kind === 'construction') return this._beginPlacement({ kind: 'construction', commandKey: item.key }, source);
    if (item.kind === 'gate') return this._applyGateCommand(item.mode);
    if (item.kind === 'bannerRecruit') return this._applyBannerRecruit();
    if (item.kind === 'battlefieldCleanup') return this._applyBattlefieldCleanup();
    if (item.kind === 'bannerGate') return this._applyBannerGate(item.mode, null);
    if (item.kind === 'bannerGateEntity') return this._applyBannerGate(item.mode, item.gateEntity);
    if (item.kind === 'bannerMoveMode') return this._applyBannerMoveMode(item.mode);
    if (item.kind === 'cycleMusterType') return this._cycleMusterType();
    if (item.kind === 'musterTier') return this._applyMusterTier(item);
    if (item.kind === 'mapArmyRing') return this._executeCommandIntent({ intent: 'army.mapRing', unitId: this._playerArmyId() });
    if (item.kind === 'campSite') return this._executeCommandIntent({ intent: 'army.campSite' });
    if (item.kind === 'campTransport') return this._executeCommandIntent({ intent: 'army.transportTab' });
    if (item.kind === 'cancelArmyOrder') return this._executeCommandIntent({ intent: 'army.cancelOrder', unitId: this._playerArmyId() });
    return null;
  }

  /** 统一轮盘项执行包装：keepOpen 项（循环切兵种等）不关轮盘并就地刷新；置灰项提示且不关闭。 */
  _executeWheelItem(item, source = 'mouse') {
    if (!item) {
      // 根页/普通二级页中心松开取消且无子级可退时关闭轮盘（修中心取消残留轮盘）；旗/门停驻页保持待机
      if (this.wheel.page !== 'banner' && this.wheel.page !== 'gate') this._closeWheel();
      return null;
    }
    if (item.disabled === true || this.wheel.isDisabled(item.key)) {
      this.scene._showScreenTip?.(item.hint || '该项当前不可用。', { title: '指挥' });
      return { ok: false, code: 'disabled' };
    }
    if (item.kind === 'bannerRecruit') {
      const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
      if (story.s02RecruitDone === true) {
        // 首招完成后点「招兵」：原地打开募兵档位二级页（中心松开退回大旗根页）
        this.wheel.enterPage('muster', { pushCurrent: true });
        this._syncBannerSubpage();
        this._wheelLatched = true;
        return { ok: true, page: 'muster' };
      }
    }
    if (item.kind === 'bannerGate' && !item.gateEntity && this._collectCampGates().length > 1) {
      // 多寨门：进入二级寨门选择菜单（单寨门则直接执行开关）
      this._gatePickMode = item.mode;
      this.wheel.enterPage('bannerGatePick', { pushCurrent: true });
      this._syncBannerSubpage();
      this._wheelLatched = true;
      return { ok: true, page: 'bannerGatePick' };
    }
    if (item.keepOpen === true || item.kind === 'cycleMusterType') {
      const result = this._executeItem(item, source);
      this._syncBannerSubpage();
      return result;
    }
    this._closeWheel();
    return this._executeItem(item, source);
  }

  _playerArmyId() {
    const scene = this.scene;
    return String(
      scene.playerArmyId
      || this._armySystem()?.getPlayerArmyId?.()
      || scene.s02ArmyRescueCoordinator?._playerArmyId?.()
      || ''
    );
  }

  /** 军团调度二级 3 项（扎营已提升到一级菜单）+ 当前门控/置灰（O(1) 状态读取，不走军团面板全量投影）。 */
  _buildArmyOrdersDynamicItems() {
    const scene = this.scene;
    const armyId = this._playerArmyId();
    const state = armyId ? (scene.armyOrderSystem?.getUnit?.(armyId) || null) : null;
    const activeOrder = state?.order || null;
    const inSiege = Boolean(state?.siege);

    const meta = {
      mapArmyRing: {
        disabled: !armyId,
        hint: armyId ? '打开大地图并选中当前军团下达战略军令。' : '当前没有可指挥的军团。'
      },
      campTransport: {
        disabled: false,
        hint: '打开军团面板「营地」页进行运输调度。'
      },
      cancelArmyOrder: {
        disabled: !activeOrder || inSiege,
        hint: !activeOrder
          ? '当前没有正在执行的战略军令。'
          : (inSiege ? '围城中请通过「地图军令」进入围城界面处理。' : '取消当前战略军令并使部队原地驻守。')
      }
    };
    const defs = BANNER_ARMY_COMMAND_ITEMS.filter(def => def.key !== 'campSite');
    const items = defs.map((def, index) => ({
      key: def.key,
      label: def.label,
      kind: def.kind,
      angle: -90 + (360 * index) / Math.max(1, defs.length),
      disabled: meta[def.key]?.disabled === true,
      hint: meta[def.key]?.hint || ''
    }));
    this.wheel.setDynamicPage('armyOrders', items);
  }

  /** 大旗一级菜单动态项：跟随开关按当前模式显示「停止跟随/跟随主将」，寨门合并为「寨门开关」，「扎营」提到一级。 */
  _buildBannerRootDynamicItems() {
    const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const campLocked = story.s02RevoltConfirmed !== true;
    const mode = this.scene.mainBannerSystem?.getPlayerBannerMoveMode?.() || 'follow';
    const following = mode === 'follow';
    const items = [
      { key: 'recruit', label: '招兵', kind: 'bannerRecruit' },
      { key: 'cleanup', label: '打扫战场', kind: 'battlefieldCleanup' },
      { key: 'armyOrders', label: '军团调度', kind: 'submenu', page: 'armyOrders' },
      { key: 'construction', label: '战场建造', kind: 'submenu', page: 'construction' },
      following
        ? { key: 'bannerMoveMode', label: '停止跟随', kind: 'bannerMoveMode', mode: 'stop', hint: '大旗停止跟随主将，原地驻守' }
        : { key: 'bannerMoveMode', label: '跟随主将', kind: 'bannerMoveMode', mode: 'follow', hint: '大旗跟随主将，站在主将背后' },
      { key: 'gateSwitch', label: '寨门开关', kind: 'submenu', page: 'bannerGatePick', hint: '按各寨门当前开关状态选择打开或关闭' },
      {
        key: 'campSite',
        label: '扎营',
        kind: 'campSite',
        disabled: campLocked,
        hint: campLocked ? '尚未起事，还无处安营扎寨。' : '选择营址扎营（已有营地会给出提示）。'
      },
      {
        key: 'farmReclaim',
        label: '开垦屯田',
        kind: 'construction',
        hint: '派士兵在选定空地开荒种地，春秋收获季产粮入营地粮仓（满仓则装上运粮车）'
      },
      {
        key: 'canalDig',
        label: '开挖水渠',
        kind: 'construction',
        hint: '派士兵开挖灌溉水渠，提升周边农田长势恢复与季收产量（各+50%）'
      }
    ];
    this.wheel.setDynamicPage('banner', items);
  }

  /** 旗系轮盘打开期间的页内实时数据同步（军团调度置灰、寨门开关文案、大旗一级动态项与募兵档位余量）。 */
  _syncBannerSubpage() {
    const page = this.wheel.page;
    this.wheel.setBannerMoveMode(this.scene.mainBannerSystem?.getPlayerBannerMoveMode?.() || 'follow');
    if (page === 'armyOrders') {
      this._buildArmyOrdersDynamicItems();
    } else if (page === 'bannerGatePick') {
      this._buildBannerGatePickItems();
    } else if (page === 'muster') {
      this._buildMusterDynamicItems();
      this.wheel.refreshPage();
    } else if (page === 'banner') {
      this._buildBannerRootDynamicItems();
      this._buildArmyOrdersDynamicItems();
    }
  }

  _musterPool() {
    return this.scene.s02ArmyRescueCoordinator?.getMusterPool?.() || [];
  }

  _selectedMusterEntry() {
    const pool = this._musterPool();
    return pool.find(entry => entry.enemyId === this._musterEnemyId) || pool[0]
      || { enemyId: 'enemy.s02_believer', label: '黄巾信众', price: 1 };
  }

  _cycleMusterType() {
    const pool = this._musterPool();
    if (pool.length === 0) {
      this.scene._showScreenTip?.('当前场景暂无可募兵种。', { title: '招兵' });
      return { ok: false };
    }
    const idx = pool.findIndex(entry => entry.enemyId === this._musterEnemyId);
    this._musterEnemyId = pool[(idx + 1) % pool.length].enemyId;
    return { ok: true, enemyId: this._musterEnemyId };
  }

  _buildMusterDynamicItems() {
    const host = this.scene.s02ArmyRescueCoordinator;
    const selected = this._selectedMusterEntry();
    this._musterEnemyId = selected.enemyId;
    const planOf = tier => host?.getMusterPlan?.(selected.enemyId, tier)
      || { label: selected.label, want: 0, cost: 0, disabled: true, reason: '当前场景不支持募兵', poolCount: 0 };
    const p10 = planOf(10);
    const p50 = planOf(50);
    const pMax = planOf('max');
    const tierItem = (key, plan, label) => ({
      key, label, kind: 'musterTier', tier: plan.tier, enemyId: selected.enemyId,
      disabled: plan.disabled,
      hint: plan.disabled ? plan.reason : `招${plan.want}人·耗${plan.cost}虔诚村民`,
      hintWarn: plan.disabled === true
    });
    const items = [
      Object.assign({ angle: -90 }, tierItem('muster10', p10, `${p10.label}×10`)),
      Object.assign({ angle: 0 }, tierItem('muster50', p50, `${p50.label}×50`)),
      Object.assign({ angle: 90 }, tierItem('musterMax', pMax, '补满余量')),
      {
        angle: 180, key: 'musterType', label: '换兵种', kind: 'cycleMusterType', keepOpen: true,
        hint: `${selected.label}（虔诚村民余${p10.poolCount}）`, hintWarn: false
      }
    ];
    this.wheel.setDynamicPage('muster', items);
  }

  _applyMusterTier(item) {
    return this.scene.s02ArmyRescueCoordinator?.startBannerMusterChannel?.({
      kind: 'muster', enemyId: item.enemyId, tier: item.tier
    }) || { ok: false };
  }

  /** 军团事务与战略/战术意图统一经纯路由器校验与分发（v1 显式域路由）。 */
  _executeCommandIntent(input) {
    const scene = this.scene;
    const route = resolveCommandRoute(input);
    if (!route.ok) {
      if (route.message) scene._showScreenTip?.(route.message, { title: '军团调度' });
      return route;
    }
    switch (route.executor) {
      case 'openMapRing': {
        this._prepareSceneCommandExit();
        const armyId = route.payload.unitId || this._playerArmyId();
        const panel = scene.worldMapPanel;
        if (!panel?.openArmyRing) {
          scene._showScreenTip?.('当前无法打开大地图。', { title: '军团调度' });
          return { ok: false, code: 'worldMapUnavailable' };
        }
        const result = panel.openArmyRing(armyId);
        const res = result && typeof result === 'object' ? result : { ok: result !== false };
        if (res.ok !== true) scene._showScreenTip?.('未找到该军团在地图上的旗帜。', { title: '军团调度' });
        return res;
      }
      case 'campSite': {
        this._prepareSceneCommandExit();
        const host = scene.s02ArmyRescueCoordinator;
        if (!host?.enterCampSiteSelection) {
          scene._showScreenTip?.('当前场景不支持扎营选址。', { title: '扎营' });
          return { ok: false, code: 'campUnavailable' };
        }
        return host.enterCampSiteSelection({ source: 'banner' });
      }
      case 'surveyOrder': {
        // 勘探经济 M2：显式 surveyOrder 执行器，绝不落入 strategicOrder 九键
        const flow = scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.() || null;
        if (!flow?.startSurveyFromRoute) {
          scene._showScreenTip?.('当前场景勘探服务尚未就绪。', { title: '勘探' });
          return { ok: false, code: 'surveyUnavailable' };
        }
        return flow.startSurveyFromRoute(route);
      }
      case 'campTransportTab': {
        this._prepareSceneCommandExit();
        const panel = scene.context?.ui?.legionPanel;
        const opened = panel?.openTab?.(route.payload.tab || 'camps') === true;
        if (!opened) scene._showScreenTip?.('运输调度面板不可用。', { title: '运输' });
        return opened ? { ok: true } : { ok: false, code: 'transportUnavailable' };
      }
      case 'strategicCancel': {
        const armyId = route.payload.unitId || this._playerArmyId();
        if (!armyId) return { ok: false, code: 'noArmy' };
        scene._worldOrderSequence = (Number(scene._worldOrderSequence) || 0) + 1;
        const gateway = scene.sceneRuntime?.commandGateway;
        let result = null;
        if (gateway?.execute) {
          result = gateway.execute({
            intentType: 'unit.order.cancel',
            actorRef: scene.playerEntity?.id || 'banner-wheel',
            operationId: `banner-cancel:${scene.currentSceneId || 'scene'}:${scene._worldOrderSequence}:${Date.now()}`,
            payload: { unitId: armyId }
          });
        } else {
          result = scene.armyOrderSystem?.cancelOrder?.({ unitId: armyId }) || { ok: false, code: 'unavailable' };
        }
        if (result?.ok === true) {
          scene.armyOrderFlow?.stopOrderProjection?.(armyId, { haltOnCancel: true });
          scene._showScreenTip?.('已取消当前军令。', { title: '军团调度' });
          return result;
        }
        scene._showScreenTip?.(describeArmyOrderFailure(result?.code), { title: '军团调度' });
        return result || { ok: false, code: 'unavailable' };
      }
      default:
        return { ok: false, code: 'unsupportedExecutor', executor: route.executor };
    }
  }

  /** 跳转地图/营地页前取消场景内未完成的移动或建造放置态（幂等）。 */
  _prepareSceneCommandExit() {
    this._cancelPlacement();
  }

  _takeoverBeforeTactical(reason) {
    const armyId = this._playerArmyId();
    this.scene.armyOrderFlow?.takeoverByPlayerCommand?.(armyId || null, reason);
    return armyId;
  }

  _publishTacticalCommand(payload) {
    const scene = this.scene;
    if (typeof scene.publishApplicationEvent !== 'function') return;
    this._tacticalEventSeq += 1;
    const operationId = `tactical-cmd:${scene.currentSceneId || 'scene'}:${Date.now()}:${this._tacticalEventSeq}`;
    try {
      Promise.resolve(scene.publishApplicationEvent('army.tacticalCommandIssued', {
        armyId: this._playerArmyId(),
        ...payload
      }, { operationId })).catch(() => {});
    } catch { /* 事件发布异常不影响指令执行 */ }
  }

  /** 场景战场轮盘「伏兵」：先接管旧战略令，再按树藏兵。 */
  _applyTacticalAmbush() {
    const route = resolveCommandRoute({ intent: 'tactical.ambush' });
    if (!route.ok) return route;
    this._takeoverBeforeTactical('ambush');
    const host = this.scene.s02ArmyRescueCoordinator;
    if (!host?._issueAmbush) {
      this.scene._showScreenTip?.('当前场景不支持伏兵指令。', { title: '伏兵' });
      return { ok: false, code: 'ambushUnavailable' };
    }
    const result = host._issueAmbush(this._playerArmyId());
    if (result?.ok === true) this._publishTacticalCommand({ kind: 'ambush' });
    return result;
  }

  /** 主将大旗圆盘移动/停驻：只控制大旗本身，不改士兵军团档位。 */
  _applyBannerMoveMode(mode) {
    const result = this.scene.mainBannerSystem?.setPlayerBannerMoveMode?.(mode)
      || { ok: false, code: 'bannerUnavailable' };
    if (result.ok !== true) this.scene._showScreenTip?.('主将大旗当前不在场。', { title: '主将大旗' });
    return result;
  }

  /** 指针是否命中玩家军团站立的主将大旗（旗面到脚底区域）。 */
  _hitPlayerMainBanner(screenX, screenY) {
    const entity = this.scene.mainBannerSystem?.getPlayerBanner?.() || null;
    if (!entity || entity.isDead === true || entity.isDying === true || entity.bannerFallen === true) return false;
    const world = this._screenToWorld(screenX, screenY);
    const pos = entity.getComponent?.('transform')?.position;
    if (!world || !pos) return false;
    const sprite = entity.getComponent?.('sprite');
    const width = Number(sprite?.width) || 132;
    const height = Number(sprite?.height) || 160;
    return Math.abs(world.x - pos.x) <= width * 0.4
      && world.y >= pos.y - height && world.y <= pos.y + 12;
  }

  /** 主将大旗右键圆盘「招兵」：触发对应路线的招募触发器，事实/成军/任务链全部由触发器提交。 */
  _applyBannerRecruit() {
    const scene = this.scene;
    const story = scene.gameLoader?.blackboard?.get?.('storyState') || {};
    if (story.s02RecruitDone === true) {
      scene._showScreenTip?.('已经招募到足够的人手。', { title: '招兵' });
      return { ok: true, idempotent: true };
    }
    if (story.s02HeroLiaohuaJoined !== true || story.s02HeroPeiyuanshaoJoined !== true) {
      scene._showScreenTip?.('先继续施粥：第 4 碗、第 8 碗会有将领来投，廖化、裴元绍到齐后再举旗招兵。', { title: '招兵' });
      return { ok: false, code: 'heroesPending' };
    }
    const result = scene.s02ArmyRescueCoordinator?.startBannerMusterChannel?.({ kind: 'initial' })
      || { ok: false };
    if (result.ok !== true) scene._showScreenTip?.('当前无法招兵，请稍后再试。', { title: '招兵' });
    return result;
  }

  /** 当前被点选中的营门实体（仍在场景栅栏实体表中才有效）。 */
  _selectedCampGate() {
    const entity = this.scene.entitySelection?.selectedEntity || null;
    if (!entity || entity.campGate !== true) return null;
    if (entity.isDead === true || entity.isDying === true) return null;
    const entries = this.scene.campFoundation?._fenceEntities;
    if (Array.isArray(entries) && !entries.some(entry => entry.entity === entity)) return null;
    return entity;
  }

  /** 营门右键菜单：开门/关门（作用于右键时选中的营门实体）。 */
  /** 当前营地全部存活寨门（带方位名与当前开关状态，供寨门开关二级菜单按门列出）。 */
  _collectCampGates() {
    const scene = this.scene;
    const entries = scene.campFoundation?._fenceEntities || [];
    const dirLabels = {
      north: '北寨门', south: '南寨门', east: '东寨门', west: '西寨门',
      北: '北寨门', 南: '南寨门', 东: '东寨门', 西: '西寨门'
    };
    const positionOf = entry => {
      if (entry?.segmentCenter && Number.isFinite(entry.segmentCenter.x) && Number.isFinite(entry.segmentCenter.y)) {
        return entry.segmentCenter;
      }
      const pos = entry?.entity?.getComponent?.('transform')?.position;
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) return pos;
      if (Number.isFinite(entry?.entity?.x) && Number.isFinite(entry?.entity?.y)) return { x: entry.entity.x, y: entry.entity.y };
      return null;
    };
    // 营地中心：全部栅栏段位置质心（用于推断南/北/东/西寨门方位名）
    let centerX = 0, centerY = 0, centerCount = 0;
    for (const entry of entries) {
      const p = positionOf(entry);
      if (p) { centerX += p.x; centerY += p.y; centerCount += 1; }
    }
    if (centerCount > 0) { centerX /= centerCount; centerY /= centerCount; }

    const gates = [];
    for (const entry of entries) {
      const entity = entry?.entity;
      if (!entity || entity.campGate !== true || entity.isDead === true || entity.isDying === true) continue;
      const open = scene.campFoundation?.isCampGateOpen?.(entity) === true;
      const rawDir = String(entry.direction || entry.gateDirection || '').toLowerCase();
      let name = dirLabels[rawDir] || null;
      if (!name && entry.label) name = String(entry.label).replace(/[（(].*$/, '') || null;
      if (!name && centerCount > 0) {
        const p = positionOf(entry);
        if (p) {
          const dx = p.x - centerX;
          const dy = p.y - centerY;
          name = Math.abs(dx) >= Math.abs(dy)
            ? (dx < 0 ? '西寨门' : '东寨门')
            : (dy < 0 ? '北寨门' : '南寨门');
        }
      }
      const fallbackName = gates.length === 0 ? '寨门' : `寨门${gates.length + 1}`;
      gates.push({ entity, name: name || fallbackName, open });
    }
    return gates;
  }

  /** 寨门开关二级菜单：单门显示「关闭寨门/打开寨门」；多门逐门显示「关闭南寨门/打开北寨门」等按当前状态动态变化的动作文案。 */
  _buildBannerGatePickItems() {
    const gates = this._collectCampGates();
    if (gates.length === 0) {
      this.wheel.setDynamicPage('bannerGatePick', [{
        key: 'gatePick-empty',
        label: '暂无寨门',
        kind: 'bannerGateEntity',
        mode: 'open',
        gateEntity: null,
        disabled: true,
        angle: -90,
        hint: '当前还没有已建成的寨门。'
      }]);
      return;
    }
    const multi = gates.length > 1;
    const items = gates.map((gate, index) => {
      const label = gate.open
        ? (multi ? `关闭${gate.name}` : '关闭寨门')
        : (multi ? `打开${gate.name}` : '打开寨门');
      return {
        key: `gatePick-${gate.entity.id}`,
        label,
        kind: 'bannerGateEntity',
        mode: gate.open ? 'close' : 'open',
        gateEntity: gate.entity,
        angle: -90 + (360 * index) / gates.length,
        hint: gate.open ? `${label}（当前已开启，点击关闭）` : `${label}（当前已关闭，点击打开）`
      };
    });
    this.wheel.setDynamicPage('bannerGatePick', items);
  }

  _applyBannerGate(mode, gateEntity = null) {
    const gates = this._collectCampGates();
    const scene = this.scene;
    if (!gateEntity && gates.length === 0) {
      scene._showScreenTip?.('当前还没有已建成的寨门。', { title: '寨门' });
      return { ok: false, code: 'gateNotFound' };
    }
    const target = gateEntity || (gates.length === 1 ? gates[0].entity : null);
    if (!target) return { ok: false, code: 'gateSelectionRequired' };
    // 以点击瞬间寨门实际开关态为准执行开关翻转，与菜单动作文案始终一致
    const hasOpenQuery = typeof scene.campFoundation?.isCampGateOpen === 'function';
    const wantOpen = hasOpenQuery ? scene.campFoundation.isCampGateOpen(target) !== true : mode !== 'close';
    const prevEntity = this._gateWheelEntity;
    this._gateWheelEntity = target;
    const result = this._applyGateCommand(wantOpen ? 'open' : 'close');
    this._gateWheelEntity = prevEntity;
    if (result?.ok === true && result?.idempotent !== true) {
      scene._showScreenTip?.(wantOpen ? '寨门已打开。' : '寨门已关闭。', { title: '寨门' });
    }
    return result;
  }

  _applyBattlefieldCleanup() {
    const result = this.scene.armyCommandFlow?.startBattlefieldCleanup?.()
      || { ok: false, code: 'cleanupUnavailable' };
    return result;
  }

  _applyGateCommand(mode) {
    const scene = this.scene;
    const entity = this._gateWheelEntity || this._selectedCampGate();
    const open = mode === 'open';
    const result = scene.campFoundation?.setCampGateOpen?.(entity, open) || { ok: false, code: 'gateUnavailable' };
    if (result?.ok !== true) {
      const messages = {
        gateNotFound: '营门已不在场。',
        fenceNotBuilt: '营栅尚未立起。',
        gateUnavailable: '营门暂时无法操作。'
      };
      scene._showScreenTip?.(messages[result?.code] || '营门暂时无法操作。', { title: '营门' });
    }
    return result;
  }

  /** 战场指挥五档：走名册档位（指挥条同步高亮），由 SceneCompanionSquadFlow 转发到姿态机。 */
  _applyStance(stanceKey) {
    const scene = this.scene;
    const route = resolveCommandRoute({ intent: 'tactical.stance', stance: stanceKey });
    if (!route.ok) return route;
    const army = this._armySystem();
    if (stanceKey === 'charge' && army && army.hasPlayerArmyCavalry?.() !== true) {
      scene._showScreenTip?.('麾下没有骑兵，无法骑兵冲锋。', { title: '战场指挥' });
      return { ok: false, code: 'noCavalry' };
    }
    this._takeoverBeforeTactical('wheelStance');
    const squad = scene.companionSquadSystem || null;
    if (squad?.setStance) {
      const result = squad.setStance(stanceKey);
      if (result?.ok !== true && result?.code === 'moraleLocked') {
        scene._showScreenTip?.('士气低落，全军只能原地防守。', { title: '战场指挥' });
      }
      if (result?.ok === true) this._publishTacticalCommand({ kind: 'stance', stance: route.payload.stance });
      return result;
    }
    const legionId = this._playerArmyId();
    const result = army?.applyStanceToArmy?.(legionId, route.payload.stance) || { ok: false, code: 'armyCommandUnavailable' };
    if (result?.ok === true) this._publishTacticalCommand({ kind: 'stance', stance: route.payload.stance });
    return result;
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
      const route = resolveCommandRoute({
        intent: 'tactical.move',
        target: { domain: 'scenePoint', x: worldPos?.x, y: worldPos?.y }
      });
      if (!route.ok) {
        if (route.message) this.scene._showScreenTip?.(route.message, { title: '战场指挥' });
        return route;
      }
      this._takeoverBeforeTactical('wheelMove');
      const result = army.orderMove?.(route.payload) || { ok: false, code: 'orderUnavailable' };
      if (result.ok !== true && result.code === 'noSelection') {
        this.scene._showScreenTip?.('麾下没有可指挥的士兵。', { title: '战场指挥' });
      }
      if (result.ok === true) this._publishTacticalCommand({ kind: 'move' });
      return result;
    }
    if (placement.kind === 'construction') {
      if (placement.commandKey === 'farmReclaim' || placement.commandKey === 'canalDig') {
        const siteCheck = this.scene.farmIrrigationFlow?.validateSite?.(placement.commandKey, worldPos) || { ok: true };
        if (siteCheck.ok !== true) {
          this.scene._showScreenTip?.(siteCheck.message || '此处不适合施工。', { title: '农事水利' });
          return { ok: false, code: siteCheck.code || 'invalidSite' };
        }
      }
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

  /** 屏幕层渲染：轮盘 / 选点光标 / 军队模式军旗光标 / 悬停意图预览。 */
  renderWheel(ctx) {
    if (!ctx) return;
    if (this.wheel.visible) {
      this.wheel.render(ctx);
      return;
    }
    if (this._pendingPlacement) {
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
      return;
    }
    if (this._armyMode) {
      this._renderArmyMode(ctx);
      return;
    }
    this._renderIntentPreview(ctx);
  }

  /** 悬停意图预览（M15-1）：选中编组时在光标旁显示右键短按将执行的意图（图标 + 文字）。 */
  _renderIntentPreview(ctx) {
    const scene = this.scene;
    const input = scene.inputManager;
    if (!input || input.mouse?.isTouch === true) return;
    if (scene.context?.services?.input?.isWorldInputBlocked?.() === true) return;
    const army = this._armySystem();
    if (!army?.resolveIntentAt || army.hasSquadSelection?.() !== true) return;
    const pointer = input.getMousePosition?.();
    if (!pointer) return;
    const worldPos = this._screenToWorld(pointer.x, pointer.y);
    if (!worldPos) return;
    const preview = army.resolveIntentAt(worldPos);
    const meta = ARMY_INTENT_META[preview.intent] || ARMY_INTENT_META.hold;
    this._drawIntentChip(ctx, pointer.x + 18, pointer.y - 28, meta);
  }

  /** 意图标签（图标+文案+主题色）：悬停预览 / 军旗光标共用。 */
  _drawIntentChip(ctx, x, y, meta) {
    const width = Number(this.scene.logicalWidth) || 1280;
    const height = Number(this.scene.logicalHeight) || 720;
    ctx.save();
    ctx.font = 'bold 12px "Microsoft YaHei", system-ui, sans-serif';
    const text = `${meta.glyph} ${meta.label}`;
    const textWidth = typeof ctx.measureText === 'function' ? ctx.measureText(text).width : text.length * 12;
    const w = Math.max(46, textWidth + 16);
    const h = 22;
    const px = Math.min(Math.max(x, 4), Math.max(4, width - w - 4));
    const py = Math.min(Math.max(y, 4), Math.max(4, height - h - 4));
    ctx.fillStyle = 'rgba(13, 18, 26, 0.82)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(px, py, w, h, 5);
    else ctx.rect(px, py, w, h);
    ctx.fill();
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = meta.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, px + 8, py + h / 2 + 0.5);
    ctx.restore();
  }

  /** 军队模式渲染（M15-2）：军旗光标 + 意图标签 + 右摇杆推势箭头 + 操作提示。 */
  _renderArmyMode(ctx) {
    const scene = this.scene;
    const cursor = this._armyCursor;
    if (!cursor) return;
    const army = this._armySystem();
    ctx.save();
    // 右摇杆推势：军队质心 → 目标点虚线箭头
    if (this._armyDirection != null) {
      const target = this._armyDirectionTarget();
      const camera = scene.camera;
      const units = army?.getPlayerArmyUnits?.() || [];
      if (target && camera?.worldToScreen && units.length > 0) {
        let sx = 0;
        let sy = 0;
        let samples = 0;
        for (const entity of units) {
          const position = entity?.getComponent?.('transform')?.position;
          if (!position || !Number.isFinite(Number(position.x)) || !Number.isFinite(Number(position.y))) continue;
          sx += Number(position.x);
          sy += Number(position.y);
          samples += 1;
        }
        if (samples > 0) {
          const from = camera.worldToScreen(sx / samples, sy / samples);
          const to = camera.worldToScreen(target.x, target.y);
          if (from && to) {
            ctx.strokeStyle = '#ffe08a';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(from.x, from.y);
            ctx.lineTo(to.x, to.y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(to.x, to.y, 6, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
    }
    // 军旗光标
    const flagColor = '#ffd34d';
    ctx.strokeStyle = flagColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cursor.x, cursor.y, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cursor.x, cursor.y + 12);
    ctx.lineTo(cursor.x, cursor.y - 16);
    ctx.stroke();
    ctx.fillStyle = flagColor;
    ctx.beginPath();
    ctx.moveTo(cursor.x, cursor.y - 16);
    ctx.lineTo(cursor.x + 12, cursor.y - 11);
    ctx.lineTo(cursor.x, cursor.y - 6);
    ctx.closePath();
    ctx.fill();
    const worldPos = this._screenToWorld(cursor.x, cursor.y);
    const preview = worldPos && army?.resolveIntentAt ? army.resolveIntentAt(worldPos) : null;
    const meta = preview ? (ARMY_INTENT_META[preview.intent] || ARMY_INTENT_META.hold) : ARMY_INTENT_META.hold;
    this._drawIntentChip(ctx, cursor.x + 16, cursor.y + 16, meta);
    // 底部操作提示
    const width = Number(scene.logicalWidth) || 1280;
    const height = Number(scene.logicalHeight) || 720;
    const hint = '军队模式 · 左摇杆移军旗 · A 下令 · 右摇杆推军势 · B/L3 退出';
    ctx.font = '12px "Microsoft YaHei", system-ui, sans-serif';
    const hintWidth = typeof ctx.measureText === 'function' ? ctx.measureText(hint).width : hint.length * 12;
    const hx = Math.max(8, (width - hintWidth - 20) / 2);
    const hy = height - 54;
    ctx.fillStyle = 'rgba(13, 18, 26, 0.78)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(hx, hy, hintWidth + 20, 24, 6);
    else ctx.rect(hx, hy, hintWidth + 20, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 211, 77, 0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#f2e6c8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(hint, hx + 10, hy + 12.5);
    ctx.restore();
  }
}

export default SceneArmyCommandInputFlow;
