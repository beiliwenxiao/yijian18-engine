/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-11
 * @blog      https://blog.csdn.net/beiliwenxiao
 ************************************************************/

import { UIElement } from './UIElement.js';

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
const BUTTON_WIDTH = 76;

/**
 * CampSitePanel - 扎营选址面板（模态，扎营双入口统一交互的参数/确认端）
 *
 * 分区（自上而下）：
 * - 外形四选：圆形 / 方形 / 六边形 / 八边形（CampFenceRing.buildRingVertices 同源）。
 * - 尺寸三档：小(180) / 中(220) / 大(260)。
 * - 营址状态行：绿「营址合适」/ 红「原因」（离水源太远 / 压住障碍）。
 * - 动作行：「确认扎营」「取消」。
 * - 操作提示行：左键钉住 / 右键取消 / 水源约束说明。
 *
 * 数据经 getSnapshot 逐帧投影（CampFoundationFlow.getCampSiteSnapshot），
 * 操作经 onSetDraft/onConfirm/onCancel 回调写回。点击契约同 CampBuildPanel（UIClickHandler）。
 */
export class CampSitePanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 320,
      y: options.y || 430,
      width: options.width || 340,
      height: options.height || 190,
      visible: false,
      zIndex: options.zIndex || 250,
      draggable: true,
      panelId: 'campSite',
      titleBarHeight: 30
    });
    this.backgroundColor = options.backgroundColor || 'rgba(10, 16, 30, 0.92)';
    this.borderColor = options.borderColor || '#c49a52';
    this.getSnapshot = typeof options.getSnapshot === 'function' ? options.getSnapshot : null;
    this.onSetDraft = typeof options.onSetDraft === 'function' ? options.onSetDraft : null;
    this.onConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : null;
    this.onCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
    this._closeHovered = false;
    this._shapeChips = [];
    this._sizeChips = [];
    this._actionButtons = [];
  }

  open() {
    this.visible = true;
    return true;
  }

  close() {
    this.visible = false;
    return true;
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
      this.onCancel?.();
      return true;
    }
    for (const chip of this._shapeChips) {
      if (this._hit(chip, x, y)) {
        this.onSetDraft?.({ shape: chip.key });
        return true;
      }
    }
    for (const chip of this._sizeChips) {
      if (this._hit(chip, x, y)) {
        this.onSetDraft?.({ radius: chip.radius });
        return true;
      }
    }
    for (const button of this._actionButtons) {
      if (this._hit(button, x, y)) {
        if (button.action === 'confirm') this.onConfirm?.();
        else if (button.action === 'cancel') this.onCancel?.();
        return true;
      }
    }
    // 面板内空白点击也消费（防穿透到世界层）
    return true;
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    const snapshot = this.getSnapshot?.() || null;
    if (!snapshot) {
      this.visible = false;
      return;
    }
    this._shapeChips = [];
    this._sizeChips = [];
    this._actionButtons = [];
    const rows = ['shapes', 'sizes', 'status', 'actions', 'hint'];
    this.height = TITLE_HEIGHT + SECTION_GAP + rows.length * ROW_HEIGHT + PADDING_X;
    this._renderFrame(ctx);

    let cursorY = this.y + TITLE_HEIGHT + SECTION_GAP + ROW_HEIGHT / 2;
    this._renderShapeChips(ctx, snapshot, cursorY);
    cursorY += ROW_HEIGHT;
    this._renderSizeChips(ctx, snapshot, cursorY);
    cursorY += ROW_HEIGHT;
    this._renderStatus(ctx, snapshot, cursorY);
    cursorY += ROW_HEIGHT;
    this._renderActions(ctx, cursorY);
    cursorY += ROW_HEIGHT;
    this._renderHint(ctx, snapshot, cursorY);
  }

  _renderFrame(ctx) {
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
    ctx.fillText('扎营选址', this.x + PADDING_X, this.y + TITLE_HEIGHT / 2);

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

  _chip(ctx, rect, text, active) {
    ctx.fillStyle = active ? CHIP_BG_ACTIVE : CHIP_BG;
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
    ctx.fillStyle = active ? CHIP_TEXT_ACTIVE : CHIP_TEXT;
    ctx.fillText(text, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
    ctx.textAlign = 'left';
  }

  _renderShapeChips(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('外形', rowLeft, cursorY);
    let chipX = rowLeft + 42;
    const shapeDefinitions = [
      { key: 'circle', label: '圆形' },
      { key: 'square', label: '方形' },
      { key: 'hexagon', label: '六边形' },
      { key: 'octagon', label: '八边形' }
    ];
    const allowed = Array.isArray(snapshot.allowedShapes) && snapshot.allowedShapes.length > 0
      ? shapeDefinitions.filter(shape => snapshot.allowedShapes.includes(shape.key))
      : shapeDefinitions;
    for (const shape of allowed) {
      const rect = { x: chipX, y: cursorY - 11, width: 56, height: 22 };
      this._shapeChips.push({ ...rect, key: shape.key });
      this._chip(ctx, rect, shape.label, snapshot.shape === shape.key);
      chipX += 60;
    }
  }

  _renderSizeChips(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('尺寸', rowLeft, cursorY);
    let chipX = rowLeft + 42;
    for (const size of [
      { radius: 540, label: '小' },
      { radius: 660, label: '中' },
      { radius: 780, label: '大' }
    ]) {
      const rect = { x: chipX, y: cursorY - 11, width: 44, height: 22 };
      this._sizeChips.push({ ...rect, radius: size.radius });
      this._chip(ctx, rect, size.label, Number(snapshot.radius) === size.radius);
      chipX += 48;
    }
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = VALUE_COLOR;
    ctx.fillText(`半径 ${snapshot.radius}`, chipX + 6, cursorY);
  }

  _renderStatus(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '12px Microsoft YaHei, Arial';
    if (snapshot.valid === true) {
      ctx.fillStyle = OK_COLOR;
      const distanceText = Number.isFinite(snapshot.waterDistance)
        ? `（最近水源 ${Math.round(snapshot.waterDistance)}px）` : '';
      ctx.fillText(`✓ 营址合适${distanceText}`, rowLeft, cursorY);
    } else {
      ctx.fillStyle = BAD_COLOR;
      ctx.fillText(`✗ ${String(snapshot.reason || '此处不宜扎营').slice(0, 30)}`, rowLeft, cursorY);
    }
  }

  _renderActions(ctx, cursorY) {
    const confirmRect = {
      x: this.x + this.width - PADDING_X - BUTTON_WIDTH * 2 - 8,
      y: cursorY - 11,
      width: BUTTON_WIDTH,
      height: 22
    };
    const cancelRect = { x: confirmRect.x + BUTTON_WIDTH + 8, y: cursorY - 11, width: BUTTON_WIDTH, height: 22 };
    this._actionButtons.push({ ...confirmRect, action: 'confirm' });
    this._actionButtons.push({ ...cancelRect, action: 'cancel' });
    this._chip(ctx, confirmRect, '确认扎营', true);
    this._chip(ctx, cancelRect, '取消', false);
  }

  _renderHint(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = CHIP_TEXT_ACTIVE;
    ctx.fillText(String(snapshot.hint || '').slice(0, 38), rowLeft, cursorY);
  }
}

export default CampSitePanel;
