/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-15
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { UIElement } from './UIElement.js';
import { PanelPositionStore } from '../core/PanelPositionStore.js';
import { HudCanvasCache } from './HudCanvasCache.js';

const WIDTH = 600;
const HEIGHT = 430;
const HEADER_HEIGHT = 46;
const FOOTER_HEIGHT = 38;
const PAGE_SIZE = 4;
const TASK_ROW_HEIGHT = 82;
const PADDING = 16;
const GOLD = '#c49a52';
const TITLE_COLOR = '#f0d080';
const TEXT_COLOR = '#d6dbe8';
const MUTED_COLOR = '#8f9bb3';

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function fitText(ctx, text, maxWidth) {
  const value = String(text || '');
  if (!value || ctx.measureText(value).width <= maxWidth) return value;
  let result = value;
  while (result.length > 1 && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
}

/**
 * TaskJournalPanel - 当前任务总览（只读）。
 *
 * 任务事实仍归 TaskGraphSystem；本面板只消费 getProjection(includeUntracked)
 * 的不可变快照。分页是纯 UI 状态，不改变追踪、任务节点或剧情进度。
 */
export class TaskJournalPanel extends UIElement {
  constructor({ getTasks = null, getBounds = null } = {}) {
    super({
      x: 340,
      y: 85,
      width: WIDTH,
      height: HEIGHT,
      visible: false,
      zIndex: 260,
      draggable: true,
      panelId: 'taskJournal',
      titleBarHeight: HEADER_HEIGHT
    });
    this.getTasks = typeof getTasks === 'function' ? getTasks : null;
    this.getBounds = typeof getBounds === 'function' ? getBounds : null;
    this.page = 0;
    this.tasks = [];
    this._revision = '';
    this._cache = new HudCanvasCache();
    this._closeRect = null;
    this._prevRect = null;
    this._nextRect = null;
    this._refreshAt = 0;
    this._cacheSignature = '';
  }

  open() {
    this.visible = true;
    this.page = 0;
    this._refresh(true);
    this._applyOpenPosition();
    return true;
  }

  close() {
    this.visible = false;
    return true;
  }

  toggle() {
    return this.visible ? this.close() : this.open();
  }

  _applyOpenPosition() {
    const bounds = this.getBounds?.() || null;
    if (bounds?.width > 0 && bounds?.height > 0) {
      this.x = Math.round((bounds.width - this.width) / 2);
      this.y = Math.round((bounds.height - this.height) / 2);
    }
    const cached = PanelPositionStore.get(this.panelId);
    if (cached && Number.isFinite(cached.x) && Number.isFinite(cached.y)) {
      this.x = cached.x;
      this.y = cached.y;
    }
    if (bounds?.width > 0 && bounds?.height > 0) {
      this.x = clamp(this.x, 4, Math.max(4, bounds.width - this.width - 4));
      this.y = clamp(this.y, 4, Math.max(4, bounds.height - this.height - 4));
    }
  }

  _refresh(force = false) {
    const now = globalThis.performance?.now?.() ?? Date.now();
    if (!force && now < this._refreshAt) return;
    this._refreshAt = now + 300;
    const tasks = this.getTasks?.() || [];
    const revision = tasks.map(task => [
      task.instanceId, task.title, task.description, task.currentCount, task.requiredCount,
      (task.nodes || []).map(node => `${node.nodeId}:${node.status}:${node.currentCount}/${node.requiredCount}`).join(',')
    ].join('|')).join('||');
    if (revision === this._revision) return;
    this._revision = revision;
    this.tasks = tasks;
    const maxPage = Math.max(0, Math.ceil(tasks.length / PAGE_SIZE) - 1);
    this.page = clamp(this.page, 0, maxPage);
  }

  getTitleBarRect() {
    return { x: this.x, y: this.y, width: this.width - 48, height: HEADER_HEIGHT };
  }

  /** 与背包一致：标题栏按下留给通用拖拽通道，其余点击在模态层直接处理。 */
  handleInput({ inputManager = null } = {}) {
    if (!this.visible) return false;
    if (inputManager?.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      const point = inputManager.getMousePosition?.() || { x: 0, y: 0 };
      const button = inputManager.getMouseButton?.() === 2 ? 'right' : 'left';
      if (button === 'left' && this._isTitleBarPress(point)) return false;
      this.handleMouseClick(point.x, point.y, button);
      inputManager.markMouseClickHandled?.();
    }
    return true;
  }

  _isTitleBarPress(point) {
    const rect = this.getTitleBarRect();
    return point.x >= rect.x && point.x <= rect.x + rect.width
      && point.y >= rect.y && point.y <= rect.y + rect.height;
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left' || !this.containsPoint(x, y)) return false;
    const localX = x - this.x;
    const localY = y - this.y;
    if (this._closeRect && this._inRect(localX, localY, this._closeRect)) {
      this.close();
      return true;
    }
    if (this._prevRect && this._inRect(localX, localY, this._prevRect) && this.page > 0) {
      this.page--;
      return true;
    }
    const maxPage = Math.max(0, Math.ceil(this.tasks.length / PAGE_SIZE) - 1);
    if (this._nextRect && this._inRect(localX, localY, this._nextRect) && this.page < maxPage) {
      this.page++;
      return true;
    }
    // 面板内点击一律消费，避免穿透到世界移动/交互。
    return true;
  }

  _inRect(x, y, rect) {
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  render(ctx) {
    if (!this.visible || !ctx) return false;
    this._refresh();
    const maxPage = Math.max(0, Math.ceil(this.tasks.length / PAGE_SIZE) - 1);
    const key = `task-journal|${this.width}x${this.height}|${this.page}/${maxPage}|${this._revision}`;
    this._cacheSignature = key;
    const cached = this._cache.get(key, this.width, this.height, (cacheCtx) => {
      this._draw(cacheCtx);
    });
    if (cached) ctx.drawImage(cached, this.x, this.y, this.width, this.height);
    else this._draw(ctx);
    return true;
  }

  _draw(ctx) {
    const w = this.width;
    const h = this.height;
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(8, 13, 24, 0.95)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    ctx.fillStyle = 'rgba(196, 154, 82, 0.16)';
    ctx.fillRect(2, 2, w - 4, HEADER_HEIGHT - 2);
    ctx.fillStyle = TITLE_COLOR;
    ctx.font = 'bold 18px Microsoft YaHei, Arial';
    ctx.textAlign = 'left';
    ctx.fillText(`任务日志（${this.tasks.length}）`, PADDING, HEADER_HEIGHT / 2);

    this._closeRect = { x: w - 42, y: 8, width: 32, height: 30 };
    ctx.strokeStyle = GOLD;
    ctx.strokeRect(this._closeRect.x, this._closeRect.y, this._closeRect.width, this._closeRect.height);
    ctx.fillStyle = TEXT_COLOR;
    ctx.textAlign = 'center';
    ctx.font = '18px Arial';
    ctx.fillText('×', w - 26, 24);

    const listTop = HEADER_HEIGHT + 8;
    const tasks = this.tasks.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE);
    if (tasks.length === 0) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '15px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.fillText('当前没有进行中的任务', w / 2, listTop + 120);
    } else {
      tasks.forEach((task, index) => this._drawTask(ctx, task, listTop + index * TASK_ROW_HEIGHT));
    }

    const footerY = h - FOOTER_HEIGHT;
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.45)';
    ctx.beginPath();
    ctx.moveTo(PADDING, footerY);
    ctx.lineTo(w - PADDING, footerY);
    ctx.stroke();
    const maxPage = Math.max(1, Math.ceil(this.tasks.length / PAGE_SIZE));
    this._prevRect = { x: PADDING, y: footerY + 6, width: 70, height: 24 };
    this._nextRect = { x: w - PADDING - 70, y: footerY + 6, width: 70, height: 24 };
    this._drawPageButton(ctx, this._prevRect, '上一页', this.page > 0);
    this._drawPageButton(ctx, this._nextRect, '下一页', this.page + 1 < maxPage);
    ctx.fillStyle = MUTED_COLOR;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`${this.page + 1} / ${maxPage}`, w / 2, footerY + 18);
    ctx.restore();
  }

  _drawTask(ctx, task, y) {
    const x = PADDING;
    const width = this.width - PADDING * 2;
    ctx.fillStyle = 'rgba(30, 42, 66, 0.42)';
    ctx.fillRect(x, y, width, TASK_ROW_HEIGHT - 8);
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.28)';
    ctx.strokeRect(x + 0.5, y + 0.5, width - 1, TASK_ROW_HEIGHT - 9);

    ctx.textAlign = 'left';
    ctx.fillStyle = TITLE_COLOR;
    ctx.font = 'bold 14px Microsoft YaHei, Arial';
    const progress = task.requiredCount > 0 ? `  ${task.currentCount}/${task.requiredCount}` : '';
    ctx.fillText(fitText(ctx, `${task.title || task.definitionId}${progress}`, width - 16), x + 10, y + 16);

    const nodes = (task.nodes || []).slice(0, 2);
    if (nodes.length === 0 && task.description) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillText(fitText(ctx, task.description, width - 20), x + 10, y + 38);
    } else {
      nodes.forEach((node, index) => {
        const count = node.isObjective && node.requiredCount > 1
          ? `（${node.currentCount}/${node.requiredCount}）` : '';
        ctx.fillStyle = node.status === 'succeeded' ? '#8fd6a1' : TEXT_COLOR;
        ctx.font = '12px Microsoft YaHei, Arial';
        ctx.fillText(fitText(ctx, `• ${node.label || node.nodeId}${count}`, width - 20),
          x + 10, y + 38 + index * 17);
      });
    }
  }

  _drawPageButton(ctx, rect, label, enabled) {
    ctx.fillStyle = enabled ? 'rgba(74, 58, 29, 0.9)' : 'rgba(40, 44, 54, 0.55)';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeStyle = enabled ? GOLD : '#4d566b';
    ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
    ctx.fillStyle = enabled ? TEXT_COLOR : '#626b7e';
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 1);
  }
}

export default TaskJournalPanel;
