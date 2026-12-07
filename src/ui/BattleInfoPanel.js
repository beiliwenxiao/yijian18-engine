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
 * BattleInfoPanel.js
 * 战场信息弹窗（军团战斗时的战场态势总览，2026-12-07 用户裁定）：
 *   - 显示时机：军团战斗中（combatSystem.isInCombat 且军团有存活单位——与「军团战斗中」
 *     徽章同一判定，由 SceneRenderPipeline.renderCombatStateUI 每帧 setVisible 驱动）；
 *   - 内容：敌我双方战力 / 兵力 + 双方将领存活情况（数据经 getSnapshot 惰性拉取，
 *     BattleInfoAdapter.buildBattleSnapshot 聚合，250ms TTL 缓存防逐帧全量扫描）；
 *   - 位置：游戏画面中上部（默认贴顶居中，向下生长）；UI 编辑器 PC/Android 页签
 *     「battle-info」条目可编辑矩形（无条目回退运行时默认）；
 *   - 样式对齐属性信息弹窗（EntityInspectPanel）：深底圆角面板 + 条目化渲染；
 *   - 非模态 UIElement：不阻断世界输入，脱战自动隐藏。
 */

import { UIElement } from './UIElement.js';

/** 运行时默认槽位宽（与属性信息弹窗同宽观感） */
const PANEL_WIDTH = 320;
const MIN_PANEL_WIDTH = 240;
const PAD = 10;
const ROW_H = 18;
const TITLE_FONT = 'bold 13px Arial';
const BODY_FONT = '12px Arial';
const GENERAL_FONT = '11px Arial';
const TITLE_COLOR = '#f0d27a';
const SIDE_SELF_COLOR = '#6fd79b';
const SIDE_ENEMY_COLOR = '#e8797f';
const VALUE_COLOR = '#e8ecf1';
const LABEL_COLOR = '#8a94a3';
const STATE_COLORS = { alive: '#6fd79b', downed: '#e0a53c', dead: '#777777' };
const STATE_SUFFIX = { alive: '', downed: '（倒地）', dead: '（阵亡）' };
const BORDER_COLOR = 'rgba(196, 154, 82, 0.8)';
const BG_COLOR = 'rgba(12, 15, 19, 0.92)';
/** 快照缓存 TTL（毫秒）：entityStore 全量扫描的重扫间隔——2026-12-07 用户裁定
 *  战场数据不实时刷新（3~5 秒一档），取 3.5s 把扫描成本压到 ≈0.3 次/秒。 */
const SNAPSHOT_TTL_MS = 3500;
/** 将领行标签列宽（首行名字段让位「我方将领/敌方将领」标签） */
const GENERAL_LABEL_X = 52;

export class BattleInfoPanel extends UIElement {
  /**
   * @param {Object} options
   * @param {number} [options.canvasWidth] - 逻辑宽（默认槽位水平居中）
   * @param {number} [options.topAnchor] - 默认槽位顶边 y（缺省 8，贴顶）
   * @param {Function} [options.getSnapshot] - 快照惰性拉取（BattleInfoAdapter.buildBattleSnapshot 装配产物）
   * @param {Function} [options.setLayoutRectProvider] - UI 编辑器 battle-info 矩形提供器（无条目回退默认）
   * @param {Function} [options.getCanvasWidth] - 逻辑宽提供器（resize 自动跟随）
   */
  constructor({ canvasWidth = 0, topAnchor = 8, getSnapshot = null, setLayoutRectProvider = null, getCanvasWidth = null } = {}) {
    super({
      x: Math.round((canvasWidth - PANEL_WIDTH) / 2),
      y: topAnchor,
      width: PANEL_WIDTH,
      height: 10,
      visible: false,
      zIndex: 245
    });
    this._getSnapshot = typeof getSnapshot === 'function' ? getSnapshot : null;
    this._rectProvider = typeof setLayoutRectProvider === 'function' ? setLayoutRectProvider : null;
    this._getCanvasWidth = typeof getCanvasWidth === 'function' ? getCanvasWidth : null;
    this._canvasWidth = Number(canvasWidth) || 0;
    this._topAnchor = Number.isFinite(Number(topAnchor)) ? Number(topAnchor) : 8;
    /** 快照缓存（250ms TTL：重扫 entityStore 一次，其余帧复用） */
    this._snapshotCache = null;
    this._snapshotAt = 0;
    /** 面板高度随内容自适应；render 回写供命中使用 */
    this._layoutHeight = 10;
  }

  /** 显示/隐藏（SceneRenderPipeline 战斗徽章判定每帧驱动）。 */
  setVisible(show) {
    const next = show === true;
    if (this.visible === next) return;
    this.visible = next;
    if (!next) this._snapshotCache = null;
  }

  hide() {
    this.setVisible(false);
  }

  /** 快照惰性拉取（250ms TTL 缓存）；provider 缺失/聚合返回 null（脱战）时面板自隐藏。 */
  _pullSnapshot(now) {
    if (this._snapshotCache && now - this._snapshotAt < SNAPSHOT_TTL_MS) return this._snapshotCache;
    const snapshot = this._getSnapshot?.() || null;
    this._snapshotCache = snapshot;
    this._snapshotAt = now;
    return snapshot;
  }

  _now() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
  }

  render(ctx) {
    if (!this.visible) return;
    const snapshot = this._pullSnapshot(this._now());
    if (!snapshot) {
      this.visible = false;
      return;
    }

    // 槽位：UI 编辑器 battle-info 条目优先；无条目回退运行时默认（顶部居中，贴顶向下生长）
    const canvasWidth = Number(this._getCanvasWidth?.()) || this._canvasWidth || 0;
    const editorRect = this._rectProvider?.() || null;
    this.width = editorRect
      ? Math.max(MIN_PANEL_WIDTH, Math.round(Number(editorRect.width)) || PANEL_WIDTH)
      : PANEL_WIDTH;
    this.x = editorRect
      ? Math.round(Number(editorRect.x) || 0)
      : Math.round((canvasWidth - this.width) / 2);
    const topY = editorRect
      ? Math.round(Number(editorRect.y) || this._topAnchor)
      : this._topAnchor;

    // 行结构：标题 / 我方态势 / 敌方态势 / 分隔 / 我方将领（流式折行）/ 敌方将领
    ctx.save();
    ctx.font = BODY_FONT;
    const innerWidth = this.width - PAD * 2;
    const friendlyGeneralLines = this._layoutGeneralRuns(ctx, snapshot.friendly.generals, innerWidth);
    const enemyGeneralLines = this._layoutGeneralRuns(ctx, snapshot.enemy.generals, innerWidth);
    const height = PAD * 2
      + ROW_H              // 标题
      + ROW_H              // 我方
      + ROW_H              // 敌方
      + 6                  // 分隔
      + (friendlyGeneralLines.length > 0 ? friendlyGeneralLines.length * ROW_H : 0)
      + (enemyGeneralLines.length > 0 ? enemyGeneralLines.length * ROW_H : 0);
    this._layoutHeight = height;
    this.height = height;
    this.y = Math.round(topY);

    const x = this.x;
    const y = this.y;
    ctx.fillStyle = BG_COLOR;
    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, this.width, height, 8);
    ctx.fill();
    ctx.stroke();

    let cursorY = y + PAD;
    // 标题
    ctx.font = TITLE_FONT;
    ctx.fillStyle = TITLE_COLOR;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('军团战斗 · 战场态势', x + PAD, cursorY, innerWidth);
    cursorY += ROW_H;

    // 态势行（我方绿标 / 敌方红标；战力/兵力数值白）
    cursorY = this._drawSideRow(ctx, '我方', snapshot.friendly, x + PAD, cursorY, innerWidth, SIDE_SELF_COLOR);
    cursorY = this._drawSideRow(ctx, '敌方', snapshot.enemy, x + PAD, cursorY, innerWidth, SIDE_ENEMY_COLOR);

    // 分隔线
    cursorY += 2;
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + PAD, cursorY + 1);
    ctx.lineTo(x + PAD + innerWidth, cursorY + 1);
    ctx.stroke();
    cursorY += 6;

    // 将领行（流式折行；名字按存活/倒地/阵亡着色）
    cursorY = this._drawGeneralRows(ctx, '我方将领', friendlyGeneralLines, x + PAD, cursorY);
    cursorY = this._drawGeneralRows(ctx, '敌方将领', enemyGeneralLines, x + PAD, cursorY);
    ctx.restore();
  }

  /** 态势行：阵营标签（左）+ 战力/兵力（右）。返回下一行 y。 */
  _drawSideRow(ctx, label, side, x, y, innerWidth, labelColor) {
    ctx.font = BODY_FONT;
    ctx.textBaseline = 'top';
    ctx.fillStyle = labelColor;
    ctx.textAlign = 'left';
    ctx.fillText(label, x, y);
    ctx.fillStyle = VALUE_COLOR;
    ctx.textAlign = 'right';
    ctx.fillText(`战力 ${side.power}　兵力 ${side.troops}`, x + innerWidth, y);
    return y + ROW_H;
  }

  /**
   * 将领流式布局：名字段（带状态后缀着色）逐个排入行，超宽折行。
   * 首行预算让位左侧标签（GENERAL_LABEL_X），折行后的行从行首起排。
   * 返回行数组 [{runs:[{text,color}]}]；无将领时返回一行「无将领」。
   */
  _layoutGeneralRuns(ctx, generals, innerWidth) {
    if (!Array.isArray(generals) || generals.length === 0) {
      return [{ runs: [{ text: '无将领', color: LABEL_COLOR }] }];
    }
    const lines = [];
    let runs = [];
    let used = GENERAL_LABEL_X;
    for (const general of generals) {
      const text = `${general.name}${STATE_SUFFIX[general.state] || ''}`;
      const color = STATE_COLORS[general.state] || VALUE_COLOR;
      const width = ctx.measureText(text).width + 10;
      if (runs.length > 0 && used + width > innerWidth) {
        lines.push({ runs });
        runs = [];
        used = 0;
      }
      runs.push({ text, color });
      used += width;
    }
    if (runs.length > 0) lines.push({ runs });
    return lines;
  }

  /** 将领行组：首行左侧灰标签（宽 GENERAL_LABEL_X），折行行从行首起排。返回下一行 y。 */
  _drawGeneralRows(ctx, label, lines, x, y) {
    if (!Array.isArray(lines) || lines.length === 0) return y;
    ctx.font = GENERAL_FONT;
    ctx.textBaseline = 'top';
    let cursorY = y;
    lines.forEach((line, index) => {
      if (index === 0) {
        ctx.fillStyle = LABEL_COLOR;
        ctx.textAlign = 'left';
        ctx.fillText(label, x, cursorY);
      }
      let runX = index === 0 ? x + GENERAL_LABEL_X : x;
      for (const run of line.runs) {
        ctx.fillStyle = run.color;
        ctx.textAlign = 'left';
        ctx.fillText(run.text, runX, cursorY);
        runX += ctx.measureText(run.text).width + 10;
      }
      cursorY += ROW_H;
    });
    return cursorY;
  }
}

export default BattleInfoPanel;
