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

import { UIElement } from './UIElement.js';

const GOLD = '#c9a227';
const LABEL_COLOR = '#f0d080';
const VALUE_COLOR = '#d6dbe8';
const OK_COLOR = '#8fd6a1';
const BAD_COLOR = '#e8797f';
const WARN_COLOR = '#ffb74d';
const CHIP_BG = '#233055';
const CHIP_BG_ACTIVE = '#4a3a1d';
const CHIP_TEXT = '#b9c4dd';
const CHIP_TEXT_ACTIVE = '#f0d27a';
const ROW_HEIGHT = 26;
const SECTION_GAP = 8;
const PADDING_X = 12;
const TITLE_HEIGHT = 28;
const BUTTON_WIDTH = 76;
const SHAPE_CHIP_WIDTH = 74;
const SHAPE_CHIP_GAP = 4;
const SHAPE_CHIPS_PER_ROW = 3;

/**
 * CampSitePanel - 扎营选址面板（模态，扎营双入口统一交互的参数/确认端）
 *
 * 分区（自上而下）：
 * - 营型：由当前等级蓝图 `fenceDefaults.shapes` 动态派生（数量/名称/轮廓图标均来自蓝图，
 *   超过 3 个自动换行；不再写死圆/方/八边）。
 * - 尺寸三档：小(540) / 中(660) / 大(780)；地形受限自动降档时显示降档前后尺寸。
 * - 地形：「贴合地形」开关（默认开；关闭时严格按蓝图营型模板落圈）。
 * - 营址状态行：绿「营址合适」/ 红「原因」；自动降档时显式提示「地形受限已降档」。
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
      height: options.height || 210,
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
    this._terrainChip = null;
    this._terrainFitState = true;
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
        this.onSetDraft?.({ shapeId: chip.key });
        return true;
      }
    }
    for (const chip of this._sizeChips) {
      if (this._hit(chip, x, y)) {
        this.onSetDraft?.({ radius: chip.radius });
        return true;
      }
    }
    if (this._hit(this._terrainChip, x, y)) {
      this.onSetDraft?.({ terrainFit: !this._terrainFitState });
      return true;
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
    this._terrainChip = null;
    this._actionButtons = [];
    const templates = Array.isArray(snapshot.templates) ? snapshot.templates : [];
    this._terrainFitState = snapshot.terrainFit !== false;
    const shapeRows = Math.max(1, Math.ceil(templates.length / SHAPE_CHIPS_PER_ROW));
    const cursorBase = this.y + TITLE_HEIGHT + SECTION_GAP + ROW_HEIGHT / 2;
    // 行数：营型（可多行）+ 尺寸 + 地形开关 + 状态 + 动作 + 提示
    const totalRows = shapeRows + 5;
    this.height = TITLE_HEIGHT + SECTION_GAP + totalRows * ROW_HEIGHT + PADDING_X;
    this._renderFrame(ctx);

    let cursorY = cursorBase;
    this._renderShapeChips(ctx, snapshot, templates, cursorY);
    cursorY += ROW_HEIGHT * shapeRows;
    this._renderSizeChips(ctx, snapshot, cursorY);
    cursorY += ROW_HEIGHT;
    this._renderTerrainChip(ctx, snapshot, cursorY);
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

  _renderShapeChips(ctx, snapshot, templates, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('营型', rowLeft, cursorY);
    if (templates.length === 0) {
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = BAD_COLOR;
      ctx.fillText('蓝图未定义营型', rowLeft + 42, cursorY);
      return;
    }
    let chipIndex = 0;
    for (const template of templates) {
      const row = Math.floor(chipIndex / SHAPE_CHIPS_PER_ROW);
      const col = chipIndex % SHAPE_CHIPS_PER_ROW;
      const rect = {
        x: rowLeft + 42 + col * (SHAPE_CHIP_WIDTH + SHAPE_CHIP_GAP),
        y: cursorY + row * ROW_HEIGHT - 11,
        width: SHAPE_CHIP_WIDTH,
        height: 22
      };
      this._shapeChips.push({ ...rect, key: template.id });
      this._templateChip(ctx, rect, template, snapshot.shapeId === template.id);
      chipIndex += 1;
    }
  }

  /** 营型 chip：底色块 + 蓝图模板轮廓小图标 + 模板显示名（label 来自蓝图 fenceDefaults.shapes）。 */
  _templateChip(ctx, rect, template, active) {
    ctx.fillStyle = active ? CHIP_BG_ACTIVE : CHIP_BG;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
    ctx.fill();
    if (active) {
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const iconColor = active ? CHIP_TEXT_ACTIVE : CHIP_TEXT;
    this._drawTemplateOutlineIcon(ctx, template, rect.x + 13, rect.y + rect.height / 2, 16, iconColor);
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = iconColor;
    ctx.textAlign = 'left';
    const label = String(template.label || template.id || '');
    ctx.fillText(label.length > 4 ? label.slice(0, 4) : label, rect.x + 24, rect.y + rect.height / 2 + 0.5);
  }

  /** 按蓝图模板归一化顶点绘制营型小图标（无顶点时回退旧形状图标）。 */
  _drawTemplateOutlineIcon(ctx, template, cx, cy, size, color) {
    const vertices = Array.isArray(template.vertices) ? template.vertices : [];
    if (vertices.length < 3) {
      this._drawCampShapeIcon(ctx, template.preset || template.id || 'circle', cx, cy, size * 0.62, color);
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const entry of vertices) {
      const x = Number(entry?.[0]);
      const y = Number(entry?.[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
      this._drawCampShapeIcon(ctx, template.preset || template.id || 'circle', cx, cy, size * 0.62, color);
      return;
    }
    const width = Math.max(1e-3, maxX - minX);
    const height = Math.max(1e-3, maxY - minY);
    const scale = Math.min((size - 2) / width, (size * 0.66) / height);
    const offsetX = cx - ((minX + maxX) / 2) * scale;
    const offsetY = cy - ((minY + maxY) / 2) * scale;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    let started = false;
    for (const entry of vertices) {
      const x = Number(entry?.[0]);
      const y = Number(entry?.[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const px = offsetX + x * scale;
      const py = offsetY + y * scale;
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    if (started) {
      ctx.closePath();
      ctx.stroke();
    }
  }

  /** 旧形状小图标（模板缺顶点时的兜底：椭圆/扁矩形/多边形）。 */
  _drawCampShapeIcon(ctx, shape, cx, cy, size, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const ry = size * 0.3;
    if (shape === 'circle') {
      ctx.ellipse(cx, cy, size / 2, ry, 0, 0, Math.PI * 2);
    } else if (shape === 'square') {
      ctx.rect(cx - size / 2, cy - ry, size, ry * 2);
    } else {
      const sides = shape === 'hexagon' ? 6 : 8;
      for (let index = 0; index <= sides; index += 1) {
        const angle = -Math.PI / 2 + (Math.PI * 2 * index) / sides;
        const px = cx + Math.cos(angle) * (size / 2);
        const py = cy + Math.sin(angle) * ry;
        if (index === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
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
    const applied = Number.isFinite(Number(snapshot.appliedRadius)) ? Number(snapshot.appliedRadius) : snapshot.radius;
    ctx.fillStyle = snapshot.downgraded ? WARN_COLOR : VALUE_COLOR;
    const text = snapshot.downgraded
      ? `半径 ${applied}（原选 ${snapshot.radius}）`
      : `半径 ${applied}`;
    ctx.fillText(text, chipX + 6, cursorY);
  }

  _renderTerrainChip(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('地形', rowLeft, cursorY);
    const active = snapshot.terrainFit !== false;
    const rect = { x: rowLeft + 42, y: cursorY - 11, width: 92, height: 22 };
    this._terrainChip = rect;
    this._chip(ctx, rect, active ? '贴合地形：开' : '贴合地形：关', active);
    ctx.font = '11px Microsoft YaHei, Arial';
    ctx.fillStyle = VALUE_COLOR;
    ctx.fillText('按地形裁切轮廓', rect.x + rect.width + 8, cursorY);
  }

  _renderStatus(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '12px Microsoft YaHei, Arial';
    if (snapshot.valid === true) {
      ctx.fillStyle = OK_COLOR;
      if (snapshot.downgraded) {
        const applied = Number.isFinite(Number(snapshot.appliedRadius)) ? Number(snapshot.appliedRadius) : snapshot.radius;
        ctx.fillText(`✓ 营址合适 · 地形受限已降档 ${snapshot.requestedRadius}→${applied}`, rowLeft, cursorY);
      } else {
        const distanceText = Number.isFinite(snapshot.waterDistance)
          ? `（最近水源 ${Math.round(snapshot.waterDistance)}px）` : '';
        ctx.fillText(`✓ 营址合适${distanceText}`, rowLeft, cursorY);
      }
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
