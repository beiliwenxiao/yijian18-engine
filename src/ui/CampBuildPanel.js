/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 ************************************************************/

import { UIElement } from './UIElement.js';
import { PadButton } from '../core/input/Xbox360Profile.js';
import { CAMP_TRANSPORT_LABELS, resourceLabel } from '../systems/MultiSourceDispatch.js';
import { UiNavStickReader } from '../core/input/UiNavStickReader.js';

const GOLD = '#c9a227';
const LABEL_COLOR = '#f0d080';
const VALUE_COLOR = '#d6dbe8';
const OK_COLOR = '#8fd6a1';
const BAD_COLOR = '#e8797f';
const CHIP_BG = '#233055';
const CHIP_BG_ACTIVE = '#4a3a1d';
const CHIP_TEXT = '#b9c4dd';
const CHIP_TEXT_ACTIVE = '#f0d27a';
const ROW_HEIGHT = 26;
const SECTION_GAP = 8;
const PADDING_X = 12;
const TITLE_HEIGHT = 28;
const BUTTON_WIDTH = 64;
const rowLeftSafe = panel => panel.x + PADDING_X;
const CHIP_WIDTH = 72;
/** 顶部页签：营建 / 政令（模块 15：政令与营地面板同一个面板） */
const PANEL_TABS = Object.freeze([
  { key: 'build', label: '营建' },
  { key: 'decree', label: '政令' }
]);
const TAB_BAR_HEIGHT = 26;
const TAB_WIDTH = 56;
/** 政令行高：两行文字（名称/说明+消耗）+ 右侧按钮 */
const DECREE_ROW_HEIGHT = 38;
const DECREE_BUTTON_WIDTH = 68;

/**
 * CampBuildPanel - 营地面板（模态，与军团面板同级；军营营帐交互入口；模块 15 政令与营建同一面板）
 *
 * 顶部页签：营建 / 政令。
 * - 营建页：建筑列表（名称/造价/工期/已建栋数/进度 + 选址按钮）+ 栅栏区（材质/形状/半径/
 *   成圈/调整）+ 建造模式提示条。数据源 getSnapshot（CampFoundationFlow.getPanelSnapshot）。
 * - 政令页：资源行 + 政令清单（造车/购马/购马具/造箭塔/征兵/训练骑兵）+
 *   已拥有计数。数据源 getDecreeSnapshot，执行回调 onDecreeAction。
 *
 * 操作经 onStartPlacement/onBuildFence/onSetFenceDraft/onEnterAdjust/
 * onConfirmBuild/onCancelBuild/onDecreeAction 回调写回。点击契约同 LegionPanel（UIClickHandler）；
 * 手柄焦点导航由 handleInput 承担（左摇杆移动、A 激活、B/RS 关闭）。
 */
export class CampBuildPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 300,
      y: options.y || 150,
      width: options.width || 420,
      height: options.height || 320,
      visible: false,
      zIndex: options.zIndex || 250,
      draggable: true,
      panelId: 'campBuild',
      titleBarHeight: 30
    });
    this.backgroundColor = options.backgroundColor || 'rgba(10, 16, 30, 0.92)';
    this.borderColor = options.borderColor || '#c49a52';
    this.getSnapshot = typeof options.getSnapshot === 'function' ? options.getSnapshot : null;
    this.onStartPlacement = typeof options.onStartPlacement === 'function' ? options.onStartPlacement : null;
    this.onBuildFence = typeof options.onBuildFence === 'function' ? options.onBuildFence : null;
    this.onSetFenceDraft = typeof options.onSetFenceDraft === 'function' ? options.onSetFenceDraft : null;
    this.onEnterAdjust = typeof options.onEnterAdjust === 'function' ? options.onEnterAdjust : null;
    this.onConfirmBuild = typeof options.onConfirmBuild === 'function' ? options.onConfirmBuild : null;
    this.onCancelBuild = typeof options.onCancelBuild === 'function' ? options.onCancelBuild : null;
    /** 政令页数据源：() => { campReady, inCamp, hint?, resources?, rows:[{key,name,detail,buttonLabel,disabled,reason?}], footer? } | null */
    this.getDecreeSnapshot = typeof options.getDecreeSnapshot === 'function' ? options.getDecreeSnapshot : null;
    /** 政令执行回调：(key) => void（造车/购马/购马具/造箭塔/征兵/训练骑兵） */
    this.onDecreeAction = typeof options.onDecreeAction === 'function' ? options.onDecreeAction : null;
    /** 建筑蓝图营地升级回调：升级 / 一键调度运输 / 紧急远程调拨 */
    this.onUpgradeCamp = typeof options.onUpgradeCamp === 'function' ? options.onUpgradeCamp : null;
    this.onDispatchCampTransport = typeof options.onDispatchCampTransport === 'function' ? options.onDispatchCampTransport : null;
    this.onEmergencyCampTransfer = typeof options.onEmergencyCampTransfer === 'function' ? options.onEmergencyCampTransfer : null;
    this.onAutoCampTransport = typeof options.onAutoCampTransport === 'function' ? options.onAutoCampTransport : null;
    this._closeHovered = false;
    /** 当前页签：'build' 营建（默认）/ 'decree' 政令 */
    this._tab = 'build';
    this._tabRects = [];
    /** 每帧记录的命中矩形（面板绝对坐标） */
    this._placeButtons = [];
    this._styleChips = [];
    this._shapeChips = [];
    this._radiusButtons = [];
    this._actionButtons = [];
    this._decreeButtons = [];
    this._campUpgradeButtons = [];
    this._lockedStyleKey = null;
    this._lockedShape = 'circle';
    this._lockedRadius = null;
    /** 手柄焦点导航（左摇杆移动焦点，A 激活，B/RS 关闭） */
    this._navReader = new UiNavStickReader();
    this._focusables = [];
    this._gamepadFocusIndex = -1;
  }

  open() {
    this.visible = true;
    this._resetGamepadFocus();
    return true;
  }

  close() {
    this.visible = false;
    this._resetGamepadFocus();
    return true;
  }

  toggle() {
    this.visible = !this.visible;
    if (this.visible) this._resetGamepadFocus();
    return this.visible;
  }

  containsPoint(x, y) {
    return x >= this.x && x <= this.x + this.width && y >= this.y && y <= this.y + this.height;
  }

  _closeButtonRect() {
    return { x: this.x + this.width - 28, y: this.y + 6, width: 22, height: 22 };
  }

  _isCloseButtonHit(x, y) {
    const rect = this._closeButtonRect();
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  _hit(rect, x, y) {
    return Boolean(rect) && x >= rect.x && x <= rect.x + rect.width
      && y >= rect.y && y <= rect.y + rect.height;
  }

  handleMouseMove(x, y) {
    if (!this.visible) return;
    this._closeHovered = this._isCloseButtonHit(x, y);
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    if (this._isCloseButtonHit(x, y)) {
      this.close();
      return true;
    }
    for (const tab of this._tabRects) {
      if (this._hit(tab, x, y)) {
        this._tab = tab.key;
        this._resetGamepadFocus();
        return true;
      }
    }
    if (this._tab === 'decree') {
      for (const button of this._decreeButtons) {
        if (this._hit(button, x, y)) {
          if (button.disabled !== true) this.onDecreeAction?.(button.key);
          return true;
        }
      }
      return true;
    }
    for (const button of this._campUpgradeButtons) {
      if (this._hit(button, x, y)) {
        if (button.disabled !== true) this._activateCampUpgradeButton(button);
        return true;
      }
    }
    for (const entry of this._placeButtons) {
      if (this._hit(entry, x, y)) {
        if (entry.disabled !== true) this.onStartPlacement?.(entry.key);
        return true;
      }
    }
    for (const chip of this._styleChips) {
      if (this._hit(chip, x, y)) {
        this._lockedStyleKey = chip.key;
        return true;
      }
    }
    for (const chip of this._shapeChips) {
      if (this._hit(chip, x, y)) {
        this._lockedShape = chip.key;
        this.onSetFenceDraft?.({ shape: chip.key });
        return true;
      }
    }
    for (const button of this._radiusButtons) {
      if (this._hit(button, x, y)) {
        this._lockedRadius = Math.max(80, (this._lockedRadius ?? button.radius) + button.delta);
        this.onSetFenceDraft?.({ radius: this._lockedRadius });
        return true;
      }
    }
    for (const button of this._actionButtons) {
      if (this._hit(button, x, y)) {
        this._activateActionButton(button);
        return true;
      }
    }
    // 面板内空白点击也消费（防穿透到世界层）
    return true;
  }

  _activateCampUpgradeButton(button) {
    if (button.action === 'upgrade') this.onUpgradeCamp?.();
    else if (button.action === 'dispatch') this.onDispatchCampTransport?.();
    else if (button.action === 'emergency') this.onEmergencyCampTransfer?.();
    else if (button.action === 'auto') this.onAutoCampTransport?.();
  }

  _activateActionButton(button) {
    if (button.action === 'buildFence') {
      // 成圈带面板本地选中态（材质/形状/半径），未调整过时由 flow 用默认值
      this.onBuildFence?.(this._activeStyleKey(button.styleKey), {
        shape: this._lockedShape,
        radius: this._lockedRadius
      });
    } else if (button.action === 'enterAdjust') this.onEnterAdjust?.();
    else if (button.action === 'confirm') this.onConfirmBuild?.();
    else if (button.action === 'cancel') this.onCancelBuild?.();
  }

  /**
   * 模态输入（handleModalInput 转发）：可见即按模态吞掉世界输入（移动/攻击/交互）；
   * 面板内左键沿用 handleMouseClick；标题栏左键返回 false 让拖拽走 uiClickHandler；
   * 面板外左键不消费 mouse（营地选址在 CampFoundationFlow.handleWorldInput 直接读原始点击）；
   * 手柄摇杆导航 + A 激活 + B/RS 关闭。
   */
  handleInput({ inputManager = null, gamepad = null } = {}) {
    if (!this.visible) return false;
    if (inputManager?.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      const point = inputManager.getMousePosition?.() || { x: 0, y: 0 };
      const button = inputManager.getMouseButton?.() === 2 ? 'right' : 'left';
      if (button === 'left' && this.containsPoint(point.x, point.y)) {
        const titleBar = this.getTitleBarRect();
        const inTitleBar = point.x >= titleBar.x && point.x <= titleBar.x + titleBar.width
          && point.y >= titleBar.y && point.y <= titleBar.y + titleBar.height;
        if (inTitleBar) return false;
        this.handleMouseClick(point.x, point.y, button);
        inputManager.markMouseClickHandled?.();
      }
    }
    if (gamepad?.isConnected?.()) {
      if (gamepad.isButtonPressed?.(PadButton.B) || gamepad.isButtonPressed?.(PadButton.RS)) {
        this.close();
      } else {
        const direction = this._readLeftStickDirection(gamepad);
        if (direction) this._moveGamepadFocus(direction);
        if (gamepad.isButtonPressed?.(PadButton.A) === true) this._activateGamepadFocus();
      }
    }
    return true;
  }

  _resetGamepadFocus() {
    this._navReader?.reset?.();
    this._gamepadFocusIndex = -1;
  }

  _readLeftStickDirection(gamepad) {
    if (!this._navReader) return null;
    const { x, y } = this._navReader.read(gamepad, { dominant: true });
    if (x < 0) return 'left';
    if (x > 0) return 'right';
    if (y < 0) return 'up';
    if (y > 0) return 'down';
    return null;
  }

  _moveGamepadFocus(direction) {
    if (!this._focusables?.length) return false;
    const delta = direction === 'left' || direction === 'up' ? -1 : 1;
    if (this._gamepadFocusIndex < 0) {
      this._gamepadFocusIndex = delta > 0 ? 0 : this._focusables.length - 1;
      return true;
    }
    this._gamepadFocusIndex = (this._gamepadFocusIndex + delta + this._focusables.length)
      % this._focusables.length;
    return true;
  }

  _activateGamepadFocus() {
    const item = this._focusables?.[this._gamepadFocusIndex];
    if (!item || item.disabled === true) return false;
    switch (item.kind) {
      case 'close':
        this.close();
        return true;
      case 'tab':
        this._tab = item.key;
        return true;
      case 'place':
        this.onStartPlacement?.(item.key);
        return true;
      case 'styleChip':
        this._lockedStyleKey = item.key;
        return true;
      case 'shapeChip':
        this._lockedShape = item.key;
        this.onSetFenceDraft?.({ shape: item.key });
        return true;
      case 'radius': {
        const next = Math.max(80, (this._lockedRadius ?? item.radius) + item.delta);
        this._lockedRadius = next;
        this.onSetFenceDraft?.({ radius: next });
        return true;
      }
      case 'action':
        this._activateActionButton(item);
        return true;
      case 'decree':
        this.onDecreeAction?.(item.key);
        return true;
      case 'campUpgrade':
        this._activateCampUpgradeButton(item);
        return true;
      default:
        return false;
    }
  }

  _collectGamepadFocusables() {
    const list = [];
    const push = (kind, rect, extra) => {
      if (!rect) return;
      list.push({
        kind,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        disabled: rect.disabled === true,
        ...(extra || {})
      });
    };
    for (const tab of this._tabRects) push('tab', tab, { key: tab.key });
    if (this._tab === 'decree') {
      for (const button of this._decreeButtons) push('decree', button, { key: button.key });
    } else {
      for (const entry of this._placeButtons) push('place', entry, { key: entry.key });
      for (const chip of this._styleChips) push('styleChip', chip, { key: chip.key });
      for (const chip of this._shapeChips) push('shapeChip', chip, { key: chip.key });
      for (const button of this._radiusButtons) push('radius', button, { delta: button.delta, radius: button.radius });
      for (const button of this._actionButtons) push('action', button, button);
      for (const button of this._campUpgradeButtons) push('campUpgrade', button, button);
    }
    push('close', this._closeButtonRect());
    this._focusables = list;
    if (list.length === 0) this._gamepadFocusIndex = -1;
    else if (this._gamepadFocusIndex >= list.length) this._gamepadFocusIndex = list.length - 1;
  }

  _drawGamepadFocus(ctx) {
    if (this._gamepadFocusIndex < 0 || this._gamepadFocusIndex >= this._focusables.length) return;
    const rect = this._focusables[this._gamepadFocusIndex];
    if (!rect || rect.disabled === true) return;
    ctx.save();
    ctx.strokeStyle = '#ffd34d';
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x + 1, rect.y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2));
    ctx.restore();
  }

  /** 成圈使用的材质 key：成圈模式下跟随模式，未进入时用面板选中态。 */
  _activeStyleKey(defaultKey) {
    return this._lockedStyleKey || defaultKey;
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    this._placeButtons = [];
    this._styleChips = [];
    this._shapeChips = [];
    this._radiusButtons = [];
    this._actionButtons = [];
    this._decreeButtons = [];
    this._campUpgradeButtons = [];
    this._tabRects = [];
    this._focusables = [];
    if (this._tab === 'decree') {
      this._renderDecreePage(ctx);
      this._collectGamepadFocusables();
      this._drawGamepadFocus(ctx);
      return;
    }
    const snapshot = this.getSnapshot?.() || null;
    if (!snapshot?.campReady) {
      this.height = TITLE_HEIGHT + TAB_BAR_HEIGHT + ROW_HEIGHT + PADDING_X;
      this._renderFrame(ctx, '营建');
      this._renderTabs(ctx);
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(snapshot?.notReadyText || '先完成扎营，才能开始营建。', this.x + PADDING_X,
        this.y + TITLE_HEIGHT + TAB_BAR_HEIGHT + ROW_HEIGHT / 2);
      this._collectGamepadFocusables();
      this._drawGamepadFocus(ctx);
      return;
    }

    const rows = [];
    // 营地等级 / 蓝图升级行（建筑蓝图）
    if (snapshot.campUpgrade) {
      rows.push({ kind: 'campLevel', campUpgrade: snapshot.campUpgrade });
      if (snapshot.campUpgrade.missingTotal > 0 || snapshot.campUpgrade.emergencyEligible) {
        rows.push({ kind: 'campUpgradeHint', campUpgrade: snapshot.campUpgrade });
      }
    }
    // 勘探经济 M3：仓库粮草/木材/铁料实时余量（读同一 camp.stock）与外勤一行只读摘要
    if (snapshot.stockSummary) rows.push({ kind: 'campStockRow', stockSummary: snapshot.stockSummary });
    if (snapshot.porterSummary) rows.push({ kind: 'campPorterRow', porterSummary: snapshot.porterSummary });
    // 建筑行
    for (const building of snapshot.buildings || []) {
      rows.push({ kind: 'building', building });
    }
    // 栅栏区（材质/形状/半径/动作 + 提示，占两行）
    if (snapshot.fence) rows.push({ kind: 'fenceHeader' }, { kind: 'fenceSpacer' });
    // 模式提示 + 动作按钮
    if (snapshot.buildMode) rows.push({ kind: 'modeHint' });

    this.height = TITLE_HEIGHT + TAB_BAR_HEIGHT + SECTION_GAP + rows.length * ROW_HEIGHT + PADDING_X;
    this._renderFrame(ctx, '营建');
    this._renderTabs(ctx);

    let cursorY = this.y + TITLE_HEIGHT + TAB_BAR_HEIGHT + SECTION_GAP + ROW_HEIGHT / 2;
    for (const row of rows) {
      if (row.kind === 'building') this._renderBuildingRow(ctx, row.building, cursorY);
      else if (row.kind === 'fenceHeader') this._renderFenceSection(ctx, snapshot, cursorY);
      else if (row.kind === 'modeHint') this._renderModeHint(ctx, snapshot, cursorY);
      else if (row.kind === 'campLevel') this._renderCampLevelRow(ctx, row.campUpgrade, cursorY);
      else if (row.kind === 'campUpgradeHint') this._renderCampUpgradeHint(ctx, row.campUpgrade, cursorY);
      else if (row.kind === 'campStockRow') {
        ctx.font = '12px Microsoft YaHei, Arial';
        ctx.fillStyle = LABEL_COLOR;
        ctx.textAlign = 'left';
        ctx.fillText(`营仓库存：粮草 ${row.stockSummary.food ?? 0} 斗 · 木材 ${row.stockSummary.wood ?? 0} · 铁料 ${row.stockSummary.iron ?? 0}`, rowLeftSafe(this), cursorY, this.width - PADDING_X * 2);
      } else if (row.kind === 'campPorterRow') {
        ctx.font = '12px Microsoft YaHei, Arial';
        ctx.fillStyle = VALUE_COLOR;
        ctx.textAlign = 'left';
        const text = typeof row.porterSummary === 'string' ? row.porterSummary : (row.porterSummary?.summaryText || '');
        ctx.fillText(text, rowLeftSafe(this), cursorY, this.width - PADDING_X * 2);
      }
      cursorY += ROW_HEIGHT;
    }
    this._collectGamepadFocusables();
    this._drawGamepadFocus(ctx);
  }

  /** 顶部页签栏：营建 / 政令。 */
  _renderTabs(ctx) {
    const rowLeft = this.x + PADDING_X;
    const tabY = this.y + TITLE_HEIGHT + 1;
    ctx.font = '12px Microsoft YaHei, Arial';
    for (let index = 0; index < PANEL_TABS.length; index += 1) {
      const tab = PANEL_TABS[index];
      const rect = { x: rowLeft + index * (TAB_WIDTH + 5), y: tabY, width: TAB_WIDTH, height: TAB_BAR_HEIGHT - 4 };
      this._tabRects.push({ ...rect, key: tab.key });
      const active = this._tab === tab.key;
      ctx.fillStyle = active ? CHIP_BG_ACTIVE : CHIP_BG;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
      ctx.fill();
      ctx.strokeStyle = active ? GOLD : 'rgba(120,140,180,.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = active ? CHIP_TEXT_ACTIVE : CHIP_TEXT;
      ctx.textAlign = 'center';
      ctx.fillText(tab.label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
      ctx.textAlign = 'left';
    }
  }

  /** 政令页（模块 15）：资源行 + 政令清单（造车/购马/造箭塔/征兵/训练骑兵）。 */
  _renderDecreePage(ctx) {
    const snapshot = this.getDecreeSnapshot?.() || null;
    const rows = Array.isArray(snapshot?.rows) ? snapshot.rows : [];
    const hasResources = snapshot?.resources != null;
    const hasFooter = Boolean(snapshot?.footer);
    const hint = snapshot?.hint ? 1 : 0;
    this.height = TITLE_HEIGHT + TAB_BAR_HEIGHT + PADDING_X
      + (snapshot ? 0 : ROW_HEIGHT)
      + (hasResources ? ROW_HEIGHT : 0)
      + (hint ? ROW_HEIGHT : 0)
      + rows.length * DECREE_ROW_HEIGHT
      + (hasFooter ? ROW_HEIGHT : 0);
    this._renderFrame(ctx, this._tab === 'decree' ? '政令' : '营建');
    this._renderTabs(ctx);
    const rowLeft = this.x + PADDING_X;
    const rowMaxWidth = this.width - PADDING_X * 2;
    let cursorY = this.y + TITLE_HEIGHT + TAB_BAR_HEIGHT + 4;

    if (hasResources) {
      const r = snapshot.resources || {};
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(
        `军粮 ${Math.max(0, Math.floor(Number(r.food) || 0))} · 军饷 ${Math.max(0, Math.floor(Number(r.copper) || 0))} · 木材 ${Math.max(0, Math.floor(Number(r.wood) || 0))} · 铁料 ${Math.max(0, Math.floor(Number(r.iron) || 0))}`,
        rowLeft, cursorY + ROW_HEIGHT / 2, rowMaxWidth
      );
      cursorY += ROW_HEIGHT;
    }
    if (hint) {
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = BAD_COLOR;
      ctx.fillText(String(snapshot.hint), rowLeft, cursorY + ROW_HEIGHT / 2, rowMaxWidth);
      cursorY += ROW_HEIGHT;
    }
    if (!snapshot) {
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText('政令尚未开放。', rowLeft, cursorY + ROW_HEIGHT / 2);
      return;
    }
    for (const row of rows) {
      const disabled = row.disabled === true;
      const buttonRect = {
        x: rowLeft + rowMaxWidth - DECREE_BUTTON_WIDTH,
        y: cursorY + (DECREE_ROW_HEIGHT - 24) / 2,
        width: DECREE_BUTTON_WIDTH,
        height: 24,
        disabled,
        key: row.key
      };
      this._decreeButtons.push(buttonRect);
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = disabled ? CHIP_TEXT : LABEL_COLOR;
      ctx.fillText(String(row.name || row.key), rowLeft + 2, cursorY + 11,
        rowMaxWidth - DECREE_BUTTON_WIDTH - 8);
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = disabled ? '#7d879d' : VALUE_COLOR;
      const detail = row.detail || '';
      const reason = disabled && row.reason ? `  [${row.reason}]` : '';
      ctx.fillText(`${detail}${reason}`, rowLeft + 2, cursorY + 27,
        rowMaxWidth - DECREE_BUTTON_WIDTH - 8);
      this._chip(ctx, buttonRect, String(row.buttonLabel || '执行'), false, disabled);
      cursorY += DECREE_ROW_HEIGHT;
    }
    if (hasFooter) {
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = '#8994aa';
      ctx.fillText(String(snapshot.footer), rowLeft, cursorY + ROW_HEIGHT / 2, rowMaxWidth);
    }
  }

  _renderFrame(ctx, title) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(this.x, this.y, this.width, this.height, 6);
    ctx.fillStyle = this.backgroundColor;
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 15px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText(title, this.x + PADDING_X, this.y + TITLE_HEIGHT / 2);

    const closeRect = this._closeButtonRect();
    ctx.fillStyle = this._closeHovered ? 'rgba(200, 62, 52, 0.95)' : 'rgba(120, 40, 40, 0.85)';
    ctx.beginPath();
    ctx.roundRect(closeRect.x, closeRect.y, closeRect.width, closeRect.height, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#ffe9e9';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('✕', closeRect.x + closeRect.width / 2, closeRect.y + closeRect.height / 2 + 1);
    ctx.textAlign = 'left';
  }

  _chip(ctx, rect, text, active, disabled) {
    ctx.fillStyle = disabled ? 'rgba(35, 48, 85, 0.45)' : (active ? CHIP_BG_ACTIVE : CHIP_BG);
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
    ctx.fill();
    if (active) {
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.fillStyle = disabled ? '#5d6a85' : (active ? CHIP_TEXT_ACTIVE : CHIP_TEXT);
    ctx.fillText(text, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
    ctx.textAlign = 'left';
  }

  /** 营地等级 / 建筑蓝图升级行：等级、缺口预览、升级与调度按钮。 */
  _renderCampLevelRow(ctx, cu, cursorY) {
    const rowLeft = this.x + PADDING_X;
    const rowMax = this.x + this.width - PADDING_X;
    const label = cu.nextLevel
      ? `营地 Lv.${cu.level}/${cu.maxLevel} → L${cu.nextLevel} ${cu.nextName || ''}`
      : `营地 Lv.${cu.level}/${cu.maxLevel}（已满级）`;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText(cu.performing ? `${label} · 演武升级中…` : label, rowLeft, cursorY, 190);

    // 缺口/造价预览
    if (cu.nextLevel) {
      ctx.font = '12px Microsoft YaHei, Arial';
      let costX = rowLeft + 196;
      for (const entry of cu.costs || []) {
        const text = `${resourceLabel(entry.key || entry.itemId)} ${entry.have}/${entry.quantity}`;
        ctx.fillStyle = entry.missing > 0 ? BAD_COLOR : OK_COLOR;
        ctx.fillText(text, costX, cursorY);
        costX += ctx.measureText(text).width + 8;
      }
    }

    if (!cu.nextLevel) return;
    const buttons = [];
    if (cu.missingTotal === 0) {
      buttons.push({ label: '升级', action: 'upgrade', disabled: cu.canUpgrade !== true });
    } else {
      buttons.push({ label: CAMP_TRANSPORT_LABELS.dispatch, action: 'dispatch', disabled: cu.canDispatch !== true });
      if (cu.autoRouteAvailable === true) {
        buttons.push({ label: CAMP_TRANSPORT_LABELS.autoRoute, action: 'auto', disabled: cu.canAutoRoute !== true });
      }
    }
    if (cu.emergencyEligible) {
      buttons.push({ label: CAMP_TRANSPORT_LABELS.emergencyFood, action: 'emergency', disabled: cu.canEmergencyTransfer !== true });
    }
    let buttonX = rowMax;
    for (let index = buttons.length - 1; index >= 0; index -= 1) {
      const item = buttons[index];
      const width = item.label.length >= 4 ? 64 : 48;
      const rect = { x: buttonX - width, y: cursorY - 11, width, height: 22, disabled: item.disabled, action: item.action };
      this._campUpgradeButtons.push(rect);
      this._chip(ctx, rect, item.label, item.action === 'emergency', item.disabled === true);
      buttonX = rect.x - 6;
    }
  }

  /** 升级行下方小字说明：一键调度多源调货说明与紧急调粮具体补粮量/运费（D4-A 文案与行为一致）。 */
  _renderCampUpgradeHint(ctx, cu, cursorY) {
    const rowLeft = this.x + PADDING_X;
    const rowMaxWidth = this.width - PADDING_X * 2;
    const parts = [];
    if (cu.missingTotal > 0) parts.push(`${CAMP_TRANSPORT_LABELS.dispatch}：${CAMP_TRANSPORT_LABELS.dispatchHint}`);
    if (cu.emergencyEligible) {
      parts.push(`${CAMP_TRANSPORT_LABELS.emergencyFoodTitle}：补入军粮 ${cu.emergencyFoodQuantity}（运费 ${cu.emergencyFoodFee} 铜钱）`);
    }
    ctx.font = '11px Microsoft YaHei, Arial';
    ctx.fillStyle = VALUE_COLOR;
    ctx.fillText(parts.join('；'), rowLeft, cursorY, rowMaxWidth);
  }

  _renderBuildingRow(ctx, building, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    const instanceSuffix = building.instances > 0 ? `（已有 ${building.instances} 栋）` : '';
    const pendingText = building.pendingProgress != null
      ? `　施工中 ${Math.floor(building.pendingProgress * 100)}%`
      : '';
    ctx.fillText(`${building.name}${instanceSuffix}${pendingText}`, rowLeft, cursorY);

    // 造价预览（持有量着色）
    ctx.font = '12px Microsoft YaHei, Arial';
    let costX = rowLeft + 118;
    for (const entry of building.costs || []) {
      const text = `${entry.itemId.replace(/^resource\./, '')} ${entry.owned}/${entry.quantity}`;
      ctx.fillStyle = entry.owned >= entry.quantity ? OK_COLOR : BAD_COLOR;
      ctx.fillText(text, costX, cursorY);
      costX += ctx.measureText(text).width + 10;
    }
    if (building.duration > 0) {
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`${building.duration}s`, costX, cursorY);
    }

    // 选址按钮（固定工位的场景可自带按钮文案，如 S10 的「开工 / 已建成」）
    const buttonRect = {
      x: this.x + this.width - PADDING_X - BUTTON_WIDTH,
      y: cursorY - 11,
      width: BUTTON_WIDTH,
      height: 22
    };
    this._placeButtons.push({ ...buttonRect, key: building.key, disabled: building.disabled === true });
    this._chip(ctx, buttonRect,
      building.actionLabel || (building.pendingProgress != null ? '施工中' : '选址'),
      false, building.disabled === true);
  }

  _renderFenceSection(ctx, snapshot, cursorY) {
    const fence = snapshot.fence;
    const rowLeft = this.x + PADDING_X;
    const rowMax = this.x + this.width - PADDING_X;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('栅栏', rowLeft, cursorY);

    // 材质三选 chips
    let chipX = rowLeft + 46;
    for (const style of fence.styles || []) {
      const rect = { x: chipX, y: cursorY - 11, width: 64, height: 22 };
      const active = this._lockedStyleKey === style.key
        || (!this._lockedStyleKey && style.key === 'wood');
      this._styleChips.push({ ...rect, key: style.key });
      this._chip(ctx, rect, style.name, active, style.missing === true);
      chipX += 68;
    }
    // 造价预览（当前选中材质）+ 门位/顶点读数
    const activeStyle = (fence.styles || [])
      .find(style => style.key === (this._lockedStyleKey || 'wood'));
    if (activeStyle) {
      ctx.font = '12px Microsoft YaHei, Arial';
      for (const entry of activeStyle.costs || []) {
        const text = `${entry.itemId.replace(/^resource\./, '')} ${entry.owned}/${entry.quantity}`;
        ctx.fillStyle = entry.owned >= entry.quantity ? OK_COLOR : BAD_COLOR;
        ctx.fillText(text, chipX + 4, cursorY);
        chipX += ctx.measureText(text).width + 10;
      }
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`营门 ${fence.gateCount}/${fence.gateLimit} · ${fence.vertexCount} 顶点`,
        chipX + 8, cursorY);
    }

    // 第二行：形状 + 半径 + 动作（挤在同一 row 高度下沿排布）
    const secondY = cursorY + ROW_HEIGHT;
    this._renderFenceControls(ctx, fence, secondY, rowLeft, rowMax);
  }

  _renderFenceControls(ctx, fence, cursorY, rowLeft, rowMax) {
    // 形状二选
    let chipX = rowLeft;
    for (const shape of [{ key: 'circle', label: '圆形' }, { key: 'square', label: '方形' }]) {
      const rect = { x: chipX, y: cursorY - 11, width: 56, height: 22 };
      this._shapeChips.push({ ...rect, key: shape.key });
      this._chip(ctx, rect, shape.label, fence.shape === shape.key, false);
      chipX += 60;
    }
    // 半径步进
    const minusRect = { x: chipX + 4, y: cursorY - 11, width: 24, height: 22 };
    const plusRect = { x: chipX + 58, y: cursorY - 11, width: 24, height: 22 };
    this._radiusButtons.push({ ...minusRect, delta: -20, radius: fence.radius });
    this._radiusButtons.push({ ...plusRect, delta: 20, radius: fence.radius });
    this._chip(ctx, minusRect, '−', false, false);
    this._chip(ctx, plusRect, '＋', false, false);
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = VALUE_COLOR;
    ctx.fillText(`半径 ${fence.radius}`, plusRect.x + plusRect.width + 8, cursorY);

    // 动作按钮：成圈 / 调整布局（已有环）或 完成/取消（建造模式中）
    let actionX = rowMax - BUTTON_WIDTH;
    if (fence.adjusting || fence.placing) {
      const confirmRect = { x: actionX - BUTTON_WIDTH - 6, y: cursorY - 11, width: BUTTON_WIDTH, height: 22 };
      const cancelRect = { x: actionX, y: cursorY - 11, width: BUTTON_WIDTH, height: 22 };
      this._actionButtons.push({ ...confirmRect, action: 'confirm' });
      this._actionButtons.push({ ...cancelRect, action: 'cancel' });
      this._chip(ctx, confirmRect, fence.adjusting ? '完成调整' : '确认', true, false);
      this._chip(ctx, cancelRect, '取消', false, false);
    } else {
      const buildRect = { x: actionX, y: cursorY - 11, width: BUTTON_WIDTH, height: 22 };
      this._actionButtons.push({ ...buildRect, action: 'buildFence', styleKey: this._lockedStyleKey || 'wood' });
      this._chip(ctx, buildRect, fence.built ? '重成圈' : '成圈', true, false);
      if (fence.built) {
        const adjustRect = { x: buildRect.x - BUTTON_WIDTH - 6, y: cursorY - 11, width: BUTTON_WIDTH, height: 22 };
        this._actionButtons.push({ ...adjustRect, action: 'enterAdjust' });
        this._chip(ctx, adjustRect, '调整布局', false, false);
      }
    }
  }

  _renderModeHint(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = CHIP_TEXT_ACTIVE;
    const hint = String(snapshot.buildMode?.hint || '').slice(0, 46);
    ctx.fillText(hint, rowLeft, cursorY);
  }
}

export default CampBuildPanel;
