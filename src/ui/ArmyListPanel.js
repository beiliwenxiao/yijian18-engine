/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { UIElement } from './UIElement.js';

const GOLD = '#c9a227';
const LABEL_COLOR = '#f0d080';
const VALUE_COLOR = '#d6dbe8';
const ROW_BG = 'rgba(26, 47, 85, 0.55)';
const ROW_BG_HOVER = 'rgba(74, 58, 29, 0.75)';
const ROW_BORDER = 'rgba(196, 154, 82, 0.35)';
const ROW_BORDER_HOVER = 'rgba(255, 231, 133, 0.8)';
/** 面板布局常量（设计像素） */
const PADDING_X = 12;
const TITLE_HEIGHT = 28;
const ROW_HEIGHT = 26;

/**
 * ArmyListPanel - 军团列表面板（模态信息面板，与背包/军团详情同级）
 *
 * 「军团」按钮入口：列出当前全部军团（旗标 + 名称 + 存活兵力 + 当前状态），
 * 点击行 = onArmySelect（场景接线打开该军团详情面板）。数据经 getArmies
 * 提供器逐帧投影（场景装配注入，框架不感知内容；null = 渲染空态）。
 *
 * 军团信息收敛入口（2026-11-27）：亲卫队面板不再携带军团摘要行，
 * 军团一览/详情统走「军团」按钮与 HUD 军团徽章两条入口。
 *
 * 点击契约：注册进 UIClickHandler（visible/x/y/width/height/handleMouseClick），
 * 面板可见时消费自身区域内的点击，防止穿透到世界层。
 */
export class ArmyListPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 320,
      y: options.y || 172,
      width: options.width || 300,
      height: options.height || 220,
      visible: false,
      zIndex: options.zIndex || 250,
      draggable: true,
      panelId: 'armyList',
      titleBarHeight: TITLE_HEIGHT
    });
    this.backgroundColor = options.backgroundColor || 'rgba(10, 16, 30, 0.92)';
    this.borderColor = options.borderColor || '#c49a52';
    /** 军团列表提供器：() => [{id, name, alive, capacity, stateText}] | null */
    this.getArmies = typeof options.getArmies === 'function' ? options.getArmies : null;
    /** 军团行点击回调：(armyId) => void */
    this.onArmySelect = typeof options.onArmySelect === 'function' ? options.onArmySelect : null;
    this._closeHovered = false;
    this._rowHoveredIndex = -1;
    /** 每帧记录的军团行命中矩形（面板绝对坐标） */
    this._rows = [];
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

  /** 关闭按钮矩形（右上角）。 */
  _closeButtonRect() {
    return { x: this.x + this.width - 28, y: this.y + 6, width: 22, height: 22 };
  }

  _isCloseButtonHit(x, y) {
    const rect = this._closeButtonRect();
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  handleMouseMove(x, y) {
    if (!this.visible) return;
    this._closeHovered = this._isCloseButtonHit(x, y);
    this._rowHoveredIndex = this._rows.findIndex(row =>
      x >= row.x && x <= row.x + row.width && y >= row.y && y <= row.y + row.height);
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    if (this._isCloseButtonHit(x, y)) {
      this.close();
      return true;
    }
    const row = this._rows.find(row =>
      x >= row.x && x <= row.x + row.width && y >= row.y && y <= row.y + row.height);
    if (row) {
      this.onArmySelect?.(row.armyId);
      return true;
    }
    // 面板内空白点击也消费（防穿透到世界层）
    return true;
  }

  /** 小旗帜图标（旗杆 + 三角旗，军团行左侧）。 */
  _drawFlag(ctx, x, y, color = GOLD) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y + 7);
    ctx.lineTo(x, y - 7);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - 7);
    ctx.lineTo(x + 8, y - 4.5);
    ctx.lineTo(x, y - 2);
    ctx.closePath();
    ctx.fill();
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    const armies = this.getArmies?.() || null;
    this._rows = [];

    // 外框 + 标题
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
    ctx.fillText('军团', this.x + PADDING_X, this.y + TITLE_HEIGHT / 2);

    // 关闭按钮（红底 ✕）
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

    const list = Array.isArray(armies) ? armies.filter(entry => entry?.id) : [];
    if (list.length === 0) {
      ctx.fillStyle = VALUE_COLOR;
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillText('（当前没有军团编制）', this.x + PADDING_X, this.y + TITLE_HEIGHT + ROW_HEIGHT);
      ctx.textBaseline = 'alphabetic';
      return;
    }

    const rowX = this.x + PADDING_X;
    const rowWidth = this.width - PADDING_X * 2;
    let rowY = this.y + TITLE_HEIGHT + 6;
    list.forEach((army, index) => {
      const hovered = index === this._rowHoveredIndex;
      ctx.fillStyle = hovered ? ROW_BG_HOVER : ROW_BG;
      ctx.beginPath();
      ctx.roundRect(rowX, rowY, rowWidth, ROW_HEIGHT - 4, 4);
      ctx.fill();
      ctx.strokeStyle = hovered ? ROW_BORDER_HOVER : ROW_BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
      this._drawFlag(ctx, rowX + 10, rowY + (ROW_HEIGHT - 4) / 2, hovered ? '#ffe785' : GOLD);
      ctx.font = 'bold 12px Microsoft YaHei, Arial';
      ctx.fillStyle = '#f0d27a';
      const nameX = rowX + 26;
      const name = String(army.name || army.id);
      ctx.fillText(name, nameX, rowY + (ROW_HEIGHT - 4) / 2 + 0.5);
      const nameWidth = ctx.measureText(name).width;
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      const capacity = Number(army.capacity);
      ctx.fillText(`存活 ${army.alive ?? 0}${Number.isFinite(capacity) && capacity > 0 ? `/${capacity}` : ''}`,
        nameX + nameWidth + 10, rowY + (ROW_HEIGHT - 4) / 2 + 0.5,
        Math.max(40, rowWidth - 26 - nameWidth - 50));
      if (army.stateText) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#8fd6a1';
        ctx.fillText(String(army.stateText).slice(0, 6), rowX + rowWidth - 6, rowY + (ROW_HEIGHT - 4) / 2 + 0.5);
        ctx.textAlign = 'left';
      }
      this._rows.push({ armyId: String(army.id), x: rowX, y: rowY, width: rowWidth, height: ROW_HEIGHT - 4 });
      rowY += ROW_HEIGHT;
    });
    ctx.textBaseline = 'alphabetic';
  }
}

export default ArmyListPanel;
