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
 * BattleReportPanel - 历史战报面板（模块 17）
 *
 * 只读独立战报存储：列表（类型标签/时长/结果/关键节点）→ 详情（回合/时间轴条目）。
 * 主存档不存战报正文；本面板按需从 BattleReportSystem/BattleReportStore 读取。
 */
import { UIElement } from './UIElement.js';
import { PanelPositionStore } from '../core/PanelPositionStore.js';
import {
  BATTLE_REPORT_MILESTONES,
  formatBattleDuration
} from '../systems/BattleReportSystem.js';

const WIDTH = 720;
const HEIGHT = 500;
const HEADER_HEIGHT = 46;
const FOOTER_HEIGHT = 38;
const ROW_HEIGHT = 76;
const PAGE_SIZE = 4;
const DETAIL_PAGE_SIZE = 9;
const PADDING = 16;
const GOLD = '#c49a52';
const TITLE_COLOR = '#f0d080';
const TEXT_COLOR = '#d6dbe8';
const MUTED_COLOR = '#8f9bb3';

const TYPE_LABELS = Object.freeze({
  'strategic.siege': '围城',
  'strategic.assault': '强攻',
  'strategic.field': '野战',
  'strategic.raid': '劫掠',
  'realtime.battle': '即时战斗'
});

const OUTCOME_LABELS = Object.freeze({
  attackerWin: '攻方胜',
  defenderWin: '守方胜',
  draw: '平局',
  retreat: '撤退',
  aborted: '中断'
});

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

export class BattleReportPanel extends UIElement {
  constructor({ getReports = null, getReport = null, getBounds = null } = {}) {
    super({
      x: 300,
      y: 110,
      width: WIDTH,
      height: HEIGHT,
      visible: false,
      zIndex: 262,
      draggable: true,
      panelId: 'battleReport',
      titleBarHeight: HEADER_HEIGHT
    });
    this.getReports = typeof getReports === 'function' ? getReports : null;
    this.getReport = typeof getReport === 'function' ? getReport : null;
    this.getBounds = typeof getBounds === 'function' ? getBounds : null;
    this.reports = [];
    this.detail = null;
    this.page = 0;
    this.detailPage = 0;
    this._loading = false;
    this._closeRect = null;
    this._prevRect = null;
    this._nextRect = null;
    this._backRect = null;
    this._rowRects = [];
  }

  open() {
    this.visible = true;
    this.page = 0;
    this.detailPage = 0;
    this.detail = null;
    this._applyOpenPosition();
    void this.refresh();
    return true;
  }

  close() {
    this.visible = false;
    return true;
  }

  toggle() {
    return this.visible ? this.close() : this.open();
  }

  async refresh() {
    if (!this.getReports) return;
    try {
      this._loading = true;
      const result = this.getReports();
      const reports = result && typeof result.then === 'function' ? await result : result;
      this.reports = Array.isArray(reports) ? reports : [];
    } catch {
      this.reports = [];
    } finally {
      this._loading = false;
    }
  }

  async _openDetail(reportId) {
    if (!reportId) return;
    if (!this.getReport) {
      this.detail = this.reports.find(item => item.id === reportId) || null;
      return;
    }
    try {
      const result = this.getReport(reportId);
      const report = result && typeof result.then === 'function' ? await result : result;
      this.detail = report || null;
      this.detailPage = 0;
    } catch {
      this.detail = null;
    }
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

  getTitleBarRect() {
    return { x: this.x, y: this.y, width: this.width - 48, height: HEADER_HEIGHT };
  }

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

  _inRect(x, y, rect) {
    return Boolean(rect) && x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left' || !this.containsPoint(x, y)) return false;
    const localX = x - this.x;
    const localY = y - this.y;
    if (this._inRect(localX, localY, this._closeRect)) {
      this.close();
      return true;
    }
    if (this.detail) {
      if (this._inRect(localX, localY, this._backRect)) {
        this.detail = null;
        this.detailPage = 0;
        return true;
      }
      const entries = this.detail.entries || [];
      const maxPage = Math.max(0, Math.ceil(entries.length / DETAIL_PAGE_SIZE) - 1);
      if (this._prevRect && this._inRect(localX, localY, this._prevRect) && this.detailPage > 0) {
        this.detailPage -= 1;
        return true;
      }
      if (this._nextRect && this._inRect(localX, localY, this._nextRect) && this.detailPage < maxPage) {
        this.detailPage += 1;
        return true;
      }
      return true;
    }
    const maxPage = Math.max(0, Math.ceil(this.reports.length / PAGE_SIZE) - 1);
    if (this._prevRect && this._inRect(localX, localY, this._prevRect) && this.page > 0) {
      this.page -= 1;
      return true;
    }
    if (this._nextRect && this._inRect(localX, localY, this._nextRect) && this.page < maxPage) {
      this.page += 1;
      return true;
    }
    for (const row of this._rowRects) {
      if (this._inRect(localX, localY, row.rect)) {
        void this._openDetail(row.reportId);
        return true;
      }
    }
    return true;
  }

  render(ctx) {
    if (!this.visible || !ctx) return false;
    this._draw(ctx);
    return true;
  }

  _drawFrame(ctx, title) {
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
    ctx.fillText(title, PADDING, HEADER_HEIGHT / 2);
    this._closeRect = { x: w - 42, y: 8, width: 32, height: 30 };
    ctx.strokeStyle = GOLD;
    ctx.strokeRect(this._closeRect.x, this._closeRect.y, this._closeRect.width, this._closeRect.height);
    ctx.fillStyle = TEXT_COLOR;
    ctx.textAlign = 'center';
    ctx.font = '18px Arial';
    ctx.fillText('×', w - 26, 24);
  }

  _drawFooter(ctx, page, maxPage, extraLabel = null) {
    const w = this.width;
    const h = this.height;
    const footerY = h - FOOTER_HEIGHT;
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.45)';
    ctx.beginPath();
    ctx.moveTo(PADDING, footerY);
    ctx.lineTo(w - PADDING, footerY);
    ctx.stroke();
    this._prevRect = { x: PADDING, y: footerY + 6, width: 70, height: 24 };
    this._nextRect = { x: w - PADDING - 70, y: footerY + 6, width: 70, height: 24 };
    this._drawButton(ctx, this._prevRect, '上一页', page > 0);
    this._drawButton(ctx, this._nextRect, '下一页', page + 1 < Math.max(1, maxPage));
    ctx.fillStyle = MUTED_COLOR;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`${page + 1} / ${Math.max(1, maxPage)}`, w / 2, footerY + 18);
    if (extraLabel) {
      ctx.textAlign = 'right';
      ctx.fillStyle = MUTED_COLOR;
      ctx.fillText(extraLabel, w - PADDING - 88, footerY + 18);
    }
  }

  _drawButton(ctx, rect, label, enabled) {
    ctx.fillStyle = enabled ? 'rgba(74, 58, 29, 0.9)' : 'rgba(40, 44, 54, 0.55)';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeStyle = enabled ? GOLD : '#4d566b';
    ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
    ctx.fillStyle = enabled ? TEXT_COLOR : '#626b7e';
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 1);
  }

  _draw(ctx) {
    this._rowRects = [];
    this._drawFrame(ctx, this.detail
      ? `战报详情（${TYPE_LABELS[this.detail.type] || this.detail.type || '战斗'}）`
      : `历史战报（${this.reports.length}）`);
    ctx.textAlign = 'left';
    if (this.detail) this._drawDetail(ctx);
    else this._drawList(ctx);
    ctx.restore();
  }

  _drawList(ctx) {
    const listTop = HEADER_HEIGHT + 8;
    if (this._loading && this.reports.length === 0) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '15px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.fillText('正在读取战报……', this.width / 2, listTop + 120);
      return;
    }
    if (this.reports.length === 0) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '15px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.fillText('还没有历史战报', this.width / 2, listTop + 120);
      return;
    }
    const maxPage = Math.max(1, Math.ceil(this.reports.length / PAGE_SIZE));
    const page = clamp(this.page, 0, maxPage - 1);
    this.page = page;
    const rows = this.reports.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    rows.forEach((report, index) => {
      const y = listTop + index * ROW_HEIGHT;
      const x = PADDING;
      const width = this.width - PADDING * 2;
      ctx.fillStyle = 'rgba(30, 42, 66, 0.42)';
      ctx.fillRect(x, y, width, ROW_HEIGHT - 8);
      ctx.strokeStyle = 'rgba(196, 154, 82, 0.28)';
      ctx.strokeRect(x + 0.5, y + 0.5, width - 1, ROW_HEIGHT - 9);
      const typeLabel = TYPE_LABELS[report.type] || report.type || '战斗';
      const outcome = OUTCOME_LABELS[report.outcome] || report.outcome || '结束';
      const duration = formatBattleDuration(report.realDurationMs);
      const place = report.location?.name || report.location?.nodeId || report.location?.sceneId || '战场';
      ctx.fillStyle = TITLE_COLOR;
      ctx.font = 'bold 14px Microsoft YaHei, Arial';
      ctx.fillText(fitText(ctx, `【${typeLabel}】${report.summary || place}`, width - 290), x + 10, y + 17);
      ctx.fillStyle = TEXT_COLOR;
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.textAlign = 'right';
      const meritTotal = report.merit ? Math.max(0, Math.floor(Number(report.merit.total) || 0)) : null;
      const headerRight = meritTotal != null ? `${outcome} · ${duration} · 军功 +${meritTotal}` : `${outcome} · ${duration}`;
      ctx.fillText(headerRight, x + width - 10, y + 17);
      ctx.textAlign = 'left';
      ctx.fillStyle = MUTED_COLOR;
      const tags = Array.isArray(report.tags) && report.tags.length > 0
        ? report.tags.slice(0, 5).map(tag => `#${tag}`).join(' ')
        : '';
      ctx.fillText(fitText(ctx, `${place} ${tags}`, width - 24), x + 10, y + 40);
      const milestones = Array.isArray(report.milestones) ? report.milestones : [];
      if (milestones.length > 0) {
        ctx.fillStyle = '#ffb347';
        const labels = milestones.slice(0, 5)
          .map(key => BATTLE_REPORT_MILESTONES[key] || key).join(' · ');
        ctx.fillText(fitText(ctx, labels, width - 24), x + 10, y + 59);
      }
      this._rowRects.push({ rect: { x, y, width, height: ROW_HEIGHT - 8 }, reportId: report.id });
    });
  }

  _drawDetail(ctx) {
    const report = this.detail;
    const top = HEADER_HEIGHT + 8;
    const info = `${report.summary || ''}  ${OUTCOME_LABELS[report.outcome] || report.outcome || ''} · 历时 ${formatBattleDuration(report.realDurationMs)}`;
    ctx.fillStyle = TITLE_COLOR;
    ctx.font = 'bold 13px Microsoft YaHei, Arial';
    ctx.fillText(fitText(ctx, info, this.width - PADDING * 2 - 80), PADDING, top + 12);
    this._backRect = { x: this.width - PADDING - 66, y: top, width: 66, height: 24 };
    this._drawButton(ctx, this._backRect, '返回列表', true);

    const entries = Array.isArray(report.entries) ? report.entries : [];
    const maxPage = Math.max(1, Math.ceil(entries.length / DETAIL_PAGE_SIZE));
    const page = clamp(this.detailPage, 0, maxPage - 1);
    this.detailPage = page;
    const slice = entries.slice(page * DETAIL_PAGE_SIZE, (page + 1) * DETAIL_PAGE_SIZE);
    slice.forEach((entry, index) => {
      const y = top + 38 + index * 36;
      ctx.textAlign = 'left';
      const roundLabel = entry.round != null ? `第${entry.round}回合` : formatBattleDuration((Number(entry.tSec) || 0) * 1000);
      const isMeritEntry = entry.kind === 'merit';
      const isHighlight = entry.kind === 'milestone' || isMeritEntry;
      ctx.fillStyle = isMeritEntry ? '#ffd66b' : (entry.kind === 'milestone' ? '#ffb347' : MUTED_COLOR);
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillText(isMeritEntry ? '军功' : roundLabel, PADDING, y + 8);
      ctx.fillStyle = isMeritEntry ? '#ffe7a3' : (entry.kind === 'milestone' ? '#ffe0a3' : TEXT_COLOR);
      ctx.font = isHighlight ? 'bold 13px Microsoft YaHei, Arial' : '13px Microsoft YaHei, Arial';
      const milestoneLabel = entry.milestone ? `${BATTLE_REPORT_MILESTONES[entry.milestone] || entry.milestone}：` : '';
      ctx.fillText(fitText(ctx, `${milestoneLabel}${entry.text || ''}`, this.width - PADDING * 2 - 78), PADDING + 68, y + 8);
      ctx.strokeStyle = 'rgba(196, 154, 82, 0.18)';
      ctx.beginPath();
      ctx.moveTo(PADDING, y + 25);
      ctx.lineTo(this.width - PADDING, y + 25);
      ctx.stroke();
    });
    this._drawFooter(ctx, page, maxPage, `共 ${entries.length} 条`);
  }
}

export default BattleReportPanel;
