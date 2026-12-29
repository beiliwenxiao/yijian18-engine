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
const SHAPE_CHIP_WIDTH = 80;
const SHAPE_CHIP_GAP = 6;
const SHAPE_CHIPS_PER_ROW = 3;

/**
 * CampSitePanel - 扎营选址多步骤向导弹窗（2026-12-27 交互改版）
 *
 * 两步单窗依次弹出（位置贴近下方扎营按钮，每步完成当前选择即自动切换/关闭）：
 * - 第 1 步（params）：「营地样式」与「小 / 中 / 大」尺寸在同一弹窗内同时可选（含贴合地形开关）。
 *   选择时地面实时显示虚影环；玩家在地面左键点击合法位置 → 本步自动消失，进入第 2 步。
 * - 第 2 步（gate）：十字罗盘式「营门位置」选择（北/南/西/东四个方位按钮，鼠标悬停实时高亮地面门位虚影）。
 *   点选营门方位后本弹窗立即关闭，并直接走 onConfirm 完成扎营建设；「上一步」可退回第 1 步重选位置。
 *
 * 点击契约同 CampBuildPanel（UIClickHandler）。兼容保留 open/close/getSnapshot/onSetDraft/onConfirm/onCancel。
 */
export class CampSitePanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 320,
      y: options.y || 430,
      width: options.width || 372,
      height: options.height || 240,
      visible: false,
      zIndex: options.zIndex || 250,
      draggable: true,
      panelId: 'campSite',
      titleBarHeight: 30
    });
    this._defaultX = options.x || 320;
    this._defaultY = options.y || 430;
    this._defaultWidth = options.width || 680;
    this.getViewportSize = typeof options.getViewportSize === 'function' ? options.getViewportSize : null;
    this.backgroundColor = options.backgroundColor || 'rgba(10, 16, 30, 0.92)';
    this.borderColor = options.borderColor || '#c49a52';
    this.getSnapshot = typeof options.getSnapshot === 'function' ? options.getSnapshot : null;
    // 勘探经济 M2：初勘预览查询注入（可选；未注入时面板尺寸与旧版完全一致）
    this.getSiteSurveyPreview = typeof options.getSiteSurveyPreview === 'function' ? options.getSiteSurveyPreview : null;
    this._siteSurveyCache = null;
    this._now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.onSetDraft = typeof options.onSetDraft === 'function' ? options.onSetDraft : null;
    this.onConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : null;
    this.onCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
    this.onPickGate = typeof options.onPickGate === 'function' ? options.onPickGate : null;
    this._closeHovered = false;
    this._shapeChips = [];
    this._sizeChips = [];
    this._terrainChip = null;
    this._terrainFitState = true;
    this._actionButtons = [];
    this._gateChips = [];
    this._backChip = null;
    this._hoverGateDir = null;
    this._currentStep = 'params';
  }

  open() {
    this.visible = true;
    this._currentStep = 'params';
    this._anchoredStep = '';
    this._hoverGateDir = null;
    this._siteSurveyCache = null;
    this.width = this._defaultWidth;
    this._anchorBottom(this.width === 324 ? 108 : 112);
    return true;
  }

  /** 贴屏幕最底部居中（覆盖底部技能按钮区域），切步骤高度变化时保持贴底。 */
  _anchorBottom(height) {
    const view = this.getViewportSize?.() || { width: 1280, height: 720 };
    const viewW = Number(view.width) || 1280;
    const viewH = Number(view.height) || 720;
    this.x = Math.round((viewW - this.width) / 2);
    this.y = Math.round(viewH - height - 4);
  }

  close() {
    this.visible = false;
    this._hoverGateDir = null;
    this._siteSurveyCache = null;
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
    if (this._currentStep === 'gate') {
      const hit = this._gateChips.find(chip => this._hit(chip, x, y));
      const dir = hit ? hit.direction : null;
      if (dir !== this._hoverGateDir) {
        this._hoverGateDir = dir;
        if (dir) this.onSetDraft?.({ gateDirection: dir });
      }
    }
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    if (this._isCloseButtonHit(x, y)) {
      this.onCancel?.();
      return true;
    }

    // 第 2 步：选择营门位置 → 立即关闭本弹窗并直接建设扎营
    if (this._currentStep === 'gate') {
      for (const chip of this._gateChips) {
        if (this._hit(chip, x, y)) {
          this.visible = false; // 选择后弹窗自动消失（onConfirm 若受阻退回会重新 open）
          this.onSetDraft?.({ gateDirection: chip.direction });
          if (this.onPickGate) this.onPickGate(chip.direction);
          else this.onConfirm?.();
          return true;
        }
      }
      if (this._hit(this._backChip, x, y)) {
        this.onSetDraft?.({ backToParams: true });
        return true;
      }
      for (const buttonRect of this._actionButtons) {
        if (this._hit(buttonRect, x, y)) {
          if (buttonRect.action === 'cancel') this.onCancel?.();
          return true;
        }
      }
      return true; // 消费面板内空白，防穿透到地面
    }

    // 第 1 步：样式与小中大同时可选（点击不关闭弹窗，留在地面点位置）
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
    for (const buttonRect of this._actionButtons) {
      if (this._hit(buttonRect, x, y)) {
        if (buttonRect.action === 'cancel') this.onCancel?.();
        return true;
      }
    }
    return true;
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    const snapshot = this.getSnapshot?.() || null;
    if (!snapshot) {
      this.visible = false;
      this._siteSurveyCache = null;
      return;
    }
    this._shapeChips = [];
    this._sizeChips = [];
    this._terrainChip = null;
    this._actionButtons = [];
    this._gateChips = [];
    this._backChip = null;
    this._terrainFitState = snapshot.terrainFit !== false;
    const step = snapshot.step === 'gate' ? 'gate' : 'params';
    this._currentStep = step;

    if (step === 'gate') {
      this._siteSurveyCache = null;
      this._renderGateStep(ctx, snapshot);
      return;
    }

    // 勘探经济 M2：初勘节流缓存（位移 >32px 或间隔 ≥150ms 重算，render 只读缓存字符串）
    const surveyPreview = this._updateSiteSurveyCache(snapshot);

    // 宽扁双栏布局：左栏样式 + 大小，右栏地形/状态/取消；整体贴在屏幕最底部覆盖技能按钮区
    const templates = Array.isArray(snapshot.templates) ? snapshot.templates : [];
    const shapeRows = Math.max(1, Math.ceil(templates.length / 3));
    const panelHeight = (shapeRows > 1 ? 118 : 104) + (surveyPreview ? 44 : 0);
    this.width = this._defaultWidth || 700;
    this.height = panelHeight;
    if (this._anchoredStep !== step || this._anchoredHeight !== panelHeight) {
      this._anchorBottom(panelHeight);
      this._anchoredStep = step;
      this._anchoredHeight = panelHeight;
    }
    this._renderFrame(ctx, '扎营选址 · ① 样式与大小（左键点地面落营）');

    const leftX = this.x + PADDING_X;
    const baseY = this.y + 44;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.textAlign = 'left';
    ctx.fillText('样式', leftX, baseY);
    for (let i = 0; i < templates.length; i += 1) {
      const template = templates[i];
      const row = Math.floor(i / 3);
      const col = i % 3;
      const rect = { x: leftX + 34 + col * 86, y: baseY + row * 25 - 11, width: 80, height: 22 };
      this._shapeChips.push({ ...rect, key: template.id });
      this._templateChip(ctx, rect, template, snapshot.shapeId === template.id);
    }

    const sizeY = baseY + shapeRows * 25;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('大小', leftX, sizeY);
    let sizeX = leftX + 34;
    for (const size of [{ radius: 540, label: '小' }, { radius: 660, label: '中' }, { radius: 780, label: '大' }]) {
      const rect = { x: sizeX, y: sizeY - 11, width: 40, height: 22 };
      this._sizeChips.push({ ...rect, radius: size.radius });
      this._chip(ctx, rect, size.label, Number(snapshot.radius) === size.radius);
      sizeX += 48;
    }
    ctx.font = '11px Microsoft YaHei, Arial';
    ctx.fillStyle = VALUE_COLOR;
    ctx.fillText(`半径${snapshot.radius}`, sizeX + 2, sizeY);

    // 右栏：地形开关 / 状态 / 提示与取消
    const rightX = this.x + 344;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('地形', rightX, baseY);
    this._terrainChip = { x: rightX + 34, y: baseY - 11, width: 88, height: 22 };
    this._chip(ctx, this._terrainChip, snapshot.terrainFit !== false ? '贴合地形：开' : '贴合地形：关', snapshot.terrainFit !== false);
    ctx.font = '11px Microsoft YaHei, Arial';
    ctx.fillStyle = snapshot.valid === true ? OK_COLOR : BAD_COLOR;
    ctx.fillText(String(snapshot.valid === true ? '✓ 当前位置可落营' : `✗ ${String(snapshot.reason || '此处不宜扎营').slice(0, 16)}`), rightX + 130, baseY);
    ctx.fillStyle = CHIP_TEXT_ACTIVE;
    ctx.fillText('虚影合适后到地图左键点一下即可', rightX, sizeY);
    const cancelRect = { x: this.x + this.width - PADDING_X - 70, y: sizeY - 11, width: 70, height: 22 };
    this._actionButtons.push({ ...cancelRect, action: 'cancel' });
    this._chip(ctx, cancelRect, '取消', false);

    if (surveyPreview) this._renderSiteSurveyBlock(ctx, surveyPreview);
  }

  _updateSiteSurveyCache(snapshot) {
    if (typeof this.getSiteSurveyPreview !== 'function') {
      this._siteSurveyCache = null;
      return null;
    }
    const point = snapshot.surveyPoint || null;
    if (!point) {
      this._siteSurveyCache = null;
      return null;
    }
    const wx = Number(point.worldX);
    const wy = Number(point.worldY);
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
      this._siteSurveyCache = null;
      return null;
    }
    const now = this._now();
    const last = this._siteSurveyCache;
    if (last && Math.hypot(wx - last.wx, wy - last.wy) <= 32 && now - last.at < 150) {
      return last.preview;
    }
    let preview = null;
    try {
      preview = this.getSiteSurveyPreview({
        sceneId: point.sceneId || snapshot.sceneId || null,
        localX: point.localX,
        localY: point.localY
      });
    } catch (error) {
      preview = null;
    }
    this._siteSurveyCache = { wx, wy, at: now, preview };
    return preview;
  }

  _renderSiteSurveyBlock(ctx, preview) {
    const lines = String(preview.summaryText || '').split('\n');
    const left = this.x + PADDING_X;
    const maxW = this.width - PADDING_X * 2;
    // 颜色规范：无铁矿琥珀 #e6b85c；有富矿 #8fd6a1；普通正文浅灰 #d6dbe8
    const lineColor = !preview.hasIronNearby ? '#e6b85c' : (Number(preview.richIronCount) > 0 ? '#8fd6a1' : VALUE_COLOR);
    ctx.save();
    ctx.font = '11px Microsoft YaHei, Arial';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = lineColor;
    ctx.fillText(lines[0] || '近圈未见铁矿脉', left, this.y + this.height - 30, maxW);
    ctx.fillStyle = '#b8c2d8';
    ctx.fillText(lines[1] || '落营后仅揭示地质已有的资源点，不凭空生成矿脉', left, this.y + this.height - 13, maxW);
    ctx.restore();
  }

  _renderGateStep(ctx, snapshot) {
    this.width = this._defaultWidth || 700;
    this.height = 104;
    if (this._anchoredStep !== 'gate' || this._anchoredHeight !== this.height) {
      this._anchorBottom(this.height);
      this._anchoredStep = 'gate';
      this._anchoredHeight = this.height;
    }
    this._renderFrame(ctx, '扎营选址 · ② 选择营门位置');

    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = OK_COLOR;
    ctx.textAlign = 'left';
    ctx.fillText('✓ 位置与大小已确定，点选营门方位后直接扎营建设', this.x + PADDING_X, this.y + 44);

    // 扁平行布局：四个方位按钮 + 上一步/取消同行排列
    const rowY = this.y + 74;
    const currentDir = snapshot.gateDirection || 'south';
    const dirs = [
      { direction: 'north', label: '↑ 北门' },
      { direction: 'south', label: '↓ 南门' },
      { direction: 'west', label: '← 西门' },
      { direction: 'east', label: '→ 东门' }
    ];
    for (let i = 0; i < dirs.length; i += 1) {
      const rect = { x: this.x + 16 + i * 112, y: rowY - 12, width: 104, height: 24 };
      this._gateChips.push({ ...rect, direction: dirs[i].direction });
      this._chip(ctx, rect, dirs[i].label, currentDir === dirs[i].direction);
    }
    this._backChip = { x: this.x + this.width - 212, y: rowY - 12, width: 88, height: 24 };
    this._chip(ctx, this._backChip, '← 上一步', false);
    this._actionButtons = [
      { x: this.x + this.width - 110, y: rowY - 12, width: 96, height: 24, action: 'cancel' }
    ];
    this._chip(ctx, this._actionButtons[0], '取消选址', false);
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
    ctx.fillText('样式', rowLeft, cursorY);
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
    ctx.fillText('大小', rowLeft, cursorY);
    let chipX = rowLeft + 42;
    for (const size of [
      { radius: 540, label: '小' },
      { radius: 660, label: '中' },
      { radius: 780, label: '大' }
    ]) {
      const rect = { x: chipX, y: cursorY - 11, width: 48, height: 22 };
      this._sizeChips.push({ ...rect, radius: size.radius });
      this._chip(ctx, rect, size.label, Number(snapshot.radius) === size.radius);
      chipX += 56;
    }
    ctx.font = '12px Microsoft YaHei, Arial';
    const applied = Number.isFinite(Number(snapshot.appliedRadius)) ? Number(snapshot.appliedRadius) : snapshot.radius;
    ctx.fillStyle = snapshot.downgraded ? WARN_COLOR : VALUE_COLOR;
    const text = snapshot.downgraded
      ? `半径 ${applied}（原 ${snapshot.radius}）`
      : `半径 ${applied}（小540 中660 大780）`;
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
    ctx.fillText('按地形裁切轮廓（默认开）', rect.x + rect.width + 8, cursorY);
  }

  _renderStatus(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '12px Microsoft YaHei, Arial';
    if (snapshot.valid === true) {
      ctx.fillStyle = OK_COLOR;
      if (snapshot.downgraded) {
        const applied = Number.isFinite(Number(snapshot.appliedRadius)) ? Number(snapshot.appliedRadius) : snapshot.radius;
        ctx.fillText(`✓ 当前位置可落营 · 已降档 ${snapshot.requestedRadius}→${applied}（移鼠标看虚影）`, rowLeft, cursorY);
      } else {
        const distanceText = Number.isFinite(snapshot.waterDistance)
          ? `（离水源 ${Math.round(snapshot.waterDistance)}px）` : '';
        ctx.fillText(`✓ 当前位置可落营${distanceText}`, rowLeft, cursorY);
      }
    } else {
      ctx.fillStyle = BAD_COLOR;
      ctx.fillText(`✗ ${String(snapshot.reason || '此处不宜扎营').slice(0, 34)}`, rowLeft, cursorY);
    }
  }

  _renderHint(ctx, snapshot, cursorY) {
    const rowLeft = this.x + PADDING_X;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = CHIP_TEXT_ACTIVE;
    ctx.fillText(String(snapshot.hint || '左键点击地面确定位置，右键取消').slice(0, 42), rowLeft, cursorY);
  }

  _renderCancelOnly(ctx, cursorY) {
    const cancelRect = { x: this.x + this.width - PADDING_X - BUTTON_WIDTH, y: cursorY - 11, width: BUTTON_WIDTH, height: 22 };
    this._actionButtons.push({ ...cancelRect, action: 'cancel' });
    this._chip(ctx, cancelRect, '取消', false);
    ctx.font = '11px Microsoft YaHei, Arial';
    ctx.fillStyle = VALUE_COLOR;
    ctx.textAlign = 'left';
    ctx.fillText('虚影合适后，直接到地图左键点一下即可', this.x + PADDING_X, cursorY);
  }
}

export default CampSitePanel;
