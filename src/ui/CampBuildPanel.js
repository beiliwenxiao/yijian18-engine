/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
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
const BUTTON_WIDTH = 64;
const CHIP_WIDTH = 72;

/**
 * CampBuildPanel - 营建面板（模态，与军团面板同级；军营营帐交互入口）
 *
 * 分区（自上而下）：
 * - 建筑列表：名称/单栋造价（背包持有量着色）/工期/已建栋数/施工进度 + 「选址」按钮
 *   （点击进入世界锚点吸附选址，左键世界确认）。
 * - 栅栏区：材质三选（木栅栏/拒马/土垒）× 形状二选（圆形/方形）+ 半径步进 +
 *   造价预览 + 「成圈」按钮；已有环时「调整布局」按钮（顶点/门位编辑）。
 * - 建造模式提示条 + 「完成」「取消」按钮（选址/成圈/调整模式各有语义）。
 *
 * 数据经 getSnapshot 逐帧投影（CampFoundationFlow.getPanelSnapshot），
 * 操作经 onStartPlacement/onBuildFence/onSetFenceDraft/onEnterAdjust/
 * onConfirmBuild/onCancelBuild 回调写回。点击契约同 LegionPanel（UIClickHandler）。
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
    this._closeHovered = false;
    /** 每帧记录的命中矩形（面板绝对坐标） */
    this._placeButtons = [];
    this._styleChips = [];
    this._shapeChips = [];
    this._radiusButtons = [];
    this._actionButtons = [];
    this._lockedStyleKey = null;
    this._lockedShape = 'circle';
    this._lockedRadius = null;
  }

  open() {
    this.visible = true;
    return true;
  }

  close() {
    this.visible = false;
    return true;
  }

  toggle() {
    this.visible = !this.visible;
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
        if (button.action === 'buildFence') {
          // 成圈带面板本地选中态（材质/形状/半径），未调整过时由 flow 用默认值
          this.onBuildFence?.(this._activeStyleKey(button.styleKey), {
            shape: this._lockedShape,
            radius: this._lockedRadius
          });
        } else if (button.action === 'enterAdjust') this.onEnterAdjust?.();
        else if (button.action === 'confirm') this.onConfirmBuild?.();
        else if (button.action === 'cancel') this.onCancelBuild?.();
        return true;
      }
    }
    // 面板内空白点击也消费（防穿透到世界层）
    return true;
  }

  /** 成圈使用的材质 key：成圈模式下跟随模式，未进入时用面板选中态。 */
  _activeStyleKey(defaultKey) {
    return this._lockedStyleKey || defaultKey;
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    const snapshot = this.getSnapshot?.() || null;
    this._placeButtons = [];
    this._styleChips = [];
    this._shapeChips = [];
    this._radiusButtons = [];
    this._actionButtons = [];
    if (!snapshot?.campReady) {
      this.height = TITLE_HEIGHT + ROW_HEIGHT + PADDING_X;
      this._renderFrame(ctx, '营建');
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(snapshot.notReadyText || '先完成扎营，才能开始营建。', this.x + PADDING_X, this.y + TITLE_HEIGHT + ROW_HEIGHT / 2);
      return;
    }

    const rows = [];
    // 建筑行
    for (const building of snapshot.buildings || []) {
      rows.push({ kind: 'building', building });
    }
    // 栅栏区（材质/形状/半径/动作 + 提示，占两行）
    if (snapshot.fence) rows.push({ kind: 'fenceHeader' }, { kind: 'fenceSpacer' });
    // 模式提示 + 动作按钮
    if (snapshot.buildMode) rows.push({ kind: 'modeHint' });

    this.height = TITLE_HEIGHT + SECTION_GAP + rows.length * ROW_HEIGHT + PADDING_X;
    this._renderFrame(ctx, '营建');

    let cursorY = this.y + TITLE_HEIGHT + SECTION_GAP + ROW_HEIGHT / 2;
    for (const row of rows) {
      if (row.kind === 'building') this._renderBuildingRow(ctx, row.building, cursorY);
      else if (row.kind === 'fenceHeader') this._renderFenceSection(ctx, snapshot, cursorY);
      else if (row.kind === 'modeHint') this._renderModeHint(ctx, snapshot, cursorY);
      cursorY += ROW_HEIGHT;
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
