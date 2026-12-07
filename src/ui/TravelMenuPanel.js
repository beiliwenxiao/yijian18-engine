/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-07
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * TravelMenuPanel.js
 * 路牌驿站传送菜单（2026-12-07 巫师3式传送）：
 *   - E 在路牌上且存在其他已发现路牌时打开（SceneTriggerBindingSystem.onTravelMenuOpen
 *     回调由场景接线）；列出 storyState.travel.discovered 中的其他路牌——
 *     没真实到达过的地方不出现（发现状态由走进路牌范围点亮）；
 *   - 选择目的地 → onTravel 回调（场景执行 world.teleport，落点=目的路牌旁）；
 *   - 模态浮层：点击条目确认、Esc 关闭、滚轮滚动；面板居中，样式对齐军团/存档面板。
 */

import { UIElement } from './UIElement.js';

const PANEL_WIDTH = 360;
const PANEL_MAX_HEIGHT = 420;
const PAD = 14;
const ROW_HEIGHT = 44;
const TITLE_FONT = 'bold 15px Arial';
const HINT_FONT = '11px Arial';
const BODY_FONT = '13px Arial';
const SUB_FONT = '11px Arial';
const TITLE_COLOR = '#f0d27a';
const HINT_COLOR = '#8a94a3';
const NAME_COLOR = '#e8ecf1';
const SUB_COLOR = '#9aa7c2';
const BG_COLOR = 'rgba(12, 15, 19, 0.94)';
const BORDER_COLOR = 'rgba(196, 154, 82, 0.85)';
const ROW_BG = 'rgba(26, 34, 50, 0.75)';
const ROW_BG_HOVER = 'rgba(48, 62, 96, 0.9)';

export class TravelMenuPanel extends UIElement {
  /**
   * @param {Object} options
   * @param {Function} [options.getCanvasSize] - 逻辑尺寸提供器 () => {width, height}（居中用，惰性拉取）
   */
  constructor({ getCanvasSize = null } = {}) {
    super({
      x: 0,
      y: 0,
      width: PANEL_WIDTH,
      height: 10,
      visible: false,
      zIndex: 255
    });
    this._destinations = [];
    this._onTravel = null;
    /** 列表行命中矩形（render 时回写，供点击测试） */
    this._rowRects = [];
    this._hoverIndex = -1;
    this._scroll = 0;
    this._getCanvasSize = typeof getCanvasSize === 'function' ? getCanvasSize : null;
    this._layoutHeight = 10;
  }

  _canvasSize() {
    const size = this._getCanvasSize?.() || null;
    return {
      width: Number(size?.width) || Number(this._canvasWidth) || 1280,
      height: Number(size?.height) || Number(this._canvasHeight) || 720
    };
  }

  _centerPanel() {
    const { width, height } = this._canvasSize();
    this._canvasWidth = width;
    this._canvasHeight = height;
    this.x = Math.round((width - this.width) / 2);
    this.y = Math.round((height - PANEL_MAX_HEIGHT) / 2 - 40);
  }

  /**
   * 打开传送菜单。
   * @param {Object} params
   * @param {string} params.currentCheckpoint - 当前所在路牌 id（不在目的地列表中）
   * @param {Array<{checkpoint:string, name:string, sceneId:string}>} params.destinations - 已发现的其他路牌
   * @param {Function} params.onTravel - 选择回调 (destination) => void
   */
  open({ currentCheckpoint = '', destinations = [], onTravel = null } = {}) {
    this._destinations = (Array.isArray(destinations) ? destinations : [])
      .map(entry => ({
        checkpoint: String(entry?.checkpoint || ''),
        name: String(entry?.name || '未知地标'),
        sceneId: String(entry?.sceneId || '')
      }))
      .filter(entry => entry.checkpoint && entry.checkpoint !== String(currentCheckpoint || ''));
    this._onTravel = typeof onTravel === 'function' ? onTravel : null;
    this._hoverIndex = -1;
    this._scroll = 0;
    this._centerPanel();
    this.visible = this._destinations.length > 0;
    return this.visible;
  }

  close() {
    this.visible = false;
    this._destinations = [];
    this._onTravel = null;
    this._rowRects = [];
    this._hoverIndex = -1;
  }

  containsPoint(x, y) {
    return this.visible && x >= this.x && x <= this.x + this.width
      && y >= this.y && y <= this.y + Math.max(this._layoutHeight, 10);
  }

  /** 模态输入（handleModalInput 转发）：点击条目/滚轮/Esc 关闭。 */
  handleInput({ inputManager = null } = {}) {
    if (!this.visible || !inputManager) return false;
    const mouse = inputManager.getMousePosition?.() || { x: 0, y: 0 };
    this._hoverIndex = this._rowAt(mouse.x, mouse.y);

    const wheel = inputManager.consumeWheelDelta?.();
    if (wheel?.y) {
      this._scroll = Math.max(0, Math.min(
        Math.max(0, this._destinations.length - this._visibleRows()),
        this._scroll + (wheel.y > 0 ? 1 : -1)
      ));
    }

    const escapePressed = inputManager.isKeyDown?.('escape') === true
      || inputManager.isKeyReleased?.('escape') === true;
    if (escapePressed) {
      this.close();
      return true;
    }
    if (inputManager.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      const index = this._rowAt(mouse.x, mouse.y);
      if (index >= 0) {
        inputManager.markMouseClickHandled?.();
        const destination = this._destinations[this._scroll + index];
        if (destination) {
          const callback = this._onTravel;
          this.close();
          callback?.(destination);
        }
        return true;
      }
      if (!this.containsPoint(mouse.x, mouse.y)) {
        this.close();
        return true;
      }
      inputManager.markMouseClickHandled?.();
      return true;
    }
    return true;
  }

  /** 视口内行索引（-1 = 无命中）。 */
  _rowAt(x, y) {
    for (let index = 0; index < this._rowRects.length; index += 1) {
      const row = this._rowRects[index];
      if (x >= row.x && x <= row.x + row.width && y >= row.y && y <= row.y + row.height) {
        return index;
      }
    }
    return -1;
  }

  /** 列表可视行数（面板高度扣标题/提示后按行高计）。 */
  _visibleRows() {
    const listHeight = PANEL_MAX_HEIGHT - PAD * 2 - 26 - 20;
    return Math.max(1, Math.floor(listHeight / ROW_HEIGHT));
  }

  render(ctx) {
    if (!this.visible) return;
    const count = this._destinations.length;
    const start = Math.min(this._scroll, Math.max(0, count - this._visibleRows()));
    const visibleRows = Math.min(this._visibleRows(), count - start);
    const height = PAD * 2 + 26 + 20 + visibleRows * ROW_HEIGHT + 4;
    this._layoutHeight = height;
    this.height = height;

    ctx.save();
    ctx.fillStyle = BG_COLOR;
    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(this.x, this.y, this.width, height, 8);
    ctx.fill();
    ctx.stroke();

    let cursorY = this.y + PAD;
    ctx.font = TITLE_FONT;
    ctx.fillStyle = TITLE_COLOR;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('路牌驿站', this.x + PAD, cursorY);
    ctx.font = HINT_FONT;
    ctx.fillStyle = HINT_COLOR;
    ctx.textAlign = 'right';
    ctx.fillText('只能前往已发现的地标', this.x + this.width - PAD, cursorY + 2);
    cursorY += 26;

    // 列表（滚动窗口）
    this._rowRects = [];
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.x, cursorY, this.width, height - PAD * 2 - 26 - 20);
    ctx.clip();
    for (let row = 0; row < visibleRows; row += 1) {
      const destination = this._destinations[start + row];
      if (!destination) break;
      const rowX = this.x + PAD;
      const rowY = cursorY + row * ROW_HEIGHT;
      const rowWidth = this.width - PAD * 2;
      this._rowRects.push({ x: rowX, y: rowY, width: rowWidth, height: ROW_HEIGHT - 6 });
      ctx.fillStyle = row === this._hoverIndex ? ROW_BG_HOVER : ROW_BG;
      ctx.beginPath();
      ctx.roundRect(rowX, rowY, rowWidth, ROW_HEIGHT - 6, 5);
      ctx.fill();
      ctx.font = BODY_FONT;
      ctx.fillStyle = NAME_COLOR;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(destination.name, rowX + 10, rowY + (ROW_HEIGHT - 6) / 2 - 4, rowWidth - 70);
      ctx.font = SUB_FONT;
      ctx.fillStyle = SUB_COLOR;
      ctx.fillText(`场景 ${destination.sceneId}`, rowX + 10, rowY + (ROW_HEIGHT - 6) / 2 + 9);
      ctx.font = HINT_FONT;
      ctx.fillStyle = '#c9a227';
      ctx.textAlign = 'right';
      ctx.fillText('传送', rowX + rowWidth - 10, rowY + (ROW_HEIGHT - 6) / 2);
    }
    ctx.restore();
    ctx.restore();
  }
}

export default TravelMenuPanel;
