/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-18
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * PlayerResourceBars.js
 * 玩家怒气（橘红）/体力（橙黄）HUD 条（2026-12-18 用户裁定）：
 *   - 不再显示在任何角色头顶；
 *   - UI 编辑器可通过布局条目 `rage-bar` / `stamina-bar` 编辑位置、宽高与内容
 *     （text 显示文字 / barColor 条颜色 / showText 是否显示数值），经注入的 getLayout 逐帧读取；
 *   - 无布局条目时回退动态锚点：怒气在底部按钮条左侧上方、体力在右侧上方（getAnchorBounds）；
 *   - 显示时机（2026-12-18 用户裁定）：仅在怒气/体力数值增加或消耗（值变化）时显示，
 *     变化后保留 REVEAL_DURATION_MS 再隐藏；平时隐藏；切换玩家实体重置跟踪不闪现；
 *   - 每组「标签 + 条 + 数值」走 HudCanvasCache（数值/进度/尺寸/样式变化才重绘，平时一次 blit）。
 */

import { UIElement } from './UIElement.js';
import { HudCanvasCache } from './HudCanvasCache.js';

/** 怒气（橘红）与体力（橙黄）条默认配色。 */
const RAGE_COLOR = '#ff5a1f';
const STAMINA_COLOR = '#ffc02d';
const DEFAULT_RAGE_TEXT = '怒气';
const DEFAULT_STAMINA_TEXT = '体力';
/** 回退布局（无 UI 布局条目）几何参数。 */
const FALLBACK_GROUP_HEIGHT = 20;
const FALLBACK_LABEL_COL = 32;
const FALLBACK_LABEL_GAP = 4;
const MAX_BAR_WIDTH = 150;
const MIN_BAR_WIDTH = 60;
const GROUP_CENTER_GAP = 12;
const BAR_GAP_ABOVE = 8;
const LABEL_GAP = 4;
/** 数值变化（增加/消耗）后资源条保留显示的时长（毫秒）。 */
const REVEAL_DURATION_MS = 3000;
const OUTLINE_COLOR = 'rgba(0, 0, 0, 0.85)';
const LABEL_COLOR = '#ffffff';
const VALUE_COLOR = '#ffffff';
const BAR_BG_COLOR = 'rgba(15, 12, 10, 0.88)';
const BAR_BORDER_COLOR = 'rgba(0, 0, 0, 0.85)';

export class PlayerResourceBars extends UIElement {
  /**
   * @param {Object} options
   * @param {Function} [options.getPlayer] - 返回当前玩家实体（每帧惰性读取）
   * @param {Function} [options.getAnchorBounds] - 回退锚点：底部按钮条包围盒 { left, right, top } 或 null
   * @param {Function} [options.getLayout] - UI 布局条目读取：(id) => { x, y, width, height, text, barColor, showText } | null
   */
  constructor(options = {}) {
    super({
      x: 0,
      y: 0,
      width: 0,
      height: FALLBACK_GROUP_HEIGHT,
      visible: options.visible !== false,
      zIndex: 206
    });
    this._getPlayer = typeof options.getPlayer === 'function' ? options.getPlayer : null;
    this._getAnchorBounds = typeof options.getAnchorBounds === 'function' ? options.getAnchorBounds : null;
    this._getLayout = typeof options.getLayout === 'function' ? options.getLayout : null;
    this._now = typeof options.now === 'function'
      ? options.now
      : () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now());
    /** 变化显示跟踪（每帧复用对象，零分配）：lastValue=上次采样值，shownUntil=隐藏截止时刻 */
    this._trackedPlayer = null;
    this._rageReveal = { lastValue: null, shownUntil: 0 };
    this._staminaReveal = { lastValue: null, shownUntil: 0 };
    this._rageCache = new HudCanvasCache();
    this._staminaCache = new HudCanvasCache();
    // 绘制参数复用对象 + 固定闭包（热路径零分配）：每帧只回填字段，不重建对象
    this._rageSpec = {
      label: DEFAULT_RAGE_TEXT, color: RAGE_COLOR, ratio: 0, value: 0, max: 1,
      showText: true, width: 0, height: 0
    };
    this._staminaSpec = {
      label: DEFAULT_STAMINA_TEXT, color: STAMINA_COLOR, ratio: 0, value: 0, max: 1,
      showText: true, width: 0, height: 0
    };
    this._drawRageInto = c => this._drawInto(c, 0, 0, this._rageSpec);
    this._drawStaminaInto = c => this._drawInto(c, 0, 0, this._staminaSpec);
    // 回退锚点矩形复用对象（无布局条目时由 _updateFallbackRects 回填）
    this._fallbackRageRect = { x: 0, y: 0, width: 0, height: 0 };
    this._fallbackStaminaRect = { x: 0, y: 0, width: 0, height: 0 };
  }

  /**
   * 渲染玩家怒气条与体力条：优先按 UI 布局条目 rage-bar / stamina-bar，
   * 无条目时回退到底部按钮条左右上方动态锚点。
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    if (!this.visible) return;
    const player = this._getPlayer?.() || null;
    const stats = player?.getComponent?.('stats') || null;
    if (!stats) return;
    if (player !== this._trackedPlayer) {
      // 切换玩家实体：重置跟踪基线，首次采样不触发显示
      this._trackedPlayer = player;
      this._rageReveal.lastValue = null;
      this._rageReveal.shownUntil = 0;
      this._staminaReveal.lastValue = null;
      this._staminaReveal.shownUntil = 0;
    }
    const now = this._now();
    this._updateFallbackRects(this._getAnchorBounds?.() || null);
    this._renderBar(ctx, 'rage-bar', this._rageCache, this._rageSpec, this._drawRageInto,
      stats.mp, stats.maxMp, DEFAULT_RAGE_TEXT, RAGE_COLOR, this._fallbackRageRect, this._rageReveal, now);
    this._renderBar(ctx, 'stamina-bar', this._staminaCache, this._staminaSpec, this._drawStaminaInto,
      stats.stamina, stats.maxStamina, DEFAULT_STAMINA_TEXT, STAMINA_COLOR, this._fallbackStaminaRect, this._staminaReveal, now);
  }

  /** 回填回退锚点矩形（无底部按钮条包围盒时宽度置 0 = 该条不绘制）。 */
  _updateFallbackRects(bounds) {
    const rage = this._fallbackRageRect;
    const stamina = this._fallbackStaminaRect;
    if (!bounds) {
      rage.width = 0;
      stamina.width = 0;
      return;
    }
    const available = Math.max(0, bounds.right - bounds.left);
    const barWidth = Math.round(Math.max(
      MIN_BAR_WIDTH,
      Math.min(MAX_BAR_WIDTH, (available - GROUP_CENTER_GAP) / 2 - FALLBACK_LABEL_COL - FALLBACK_LABEL_GAP)
    ));
    const groupWidth = FALLBACK_LABEL_COL + FALLBACK_LABEL_GAP + barWidth;
    const y = Math.round(bounds.top) - BAR_GAP_ABOVE - FALLBACK_GROUP_HEIGHT;
    rage.x = Math.round(bounds.left);
    rage.y = y;
    rage.width = groupWidth;
    rage.height = FALLBACK_GROUP_HEIGHT;
    stamina.x = Math.round(bounds.right) - groupWidth;
    stamina.y = y;
    stamina.width = groupWidth;
    stamina.height = FALLBACK_GROUP_HEIGHT;
  }

  /**
   * 单条渲染：布局矩形/内容优先，缺失回退默认文字配色与锚点矩形；
   * 缓存键包含文字/配色/显示数值/进度/尺寸，命中直接贴图。
   * @private
   */
  _renderBar(ctx, id, cache, spec, drawInto, rawValue, rawMax, defaultText, defaultColor, fallbackRect, reveal, now) {
    const max = Math.max(0, Number(rawMax) || 0);
    if (!(max > 0)) return;
    const value = Math.max(0, Math.min(max, Number(rawValue) || 0));

    // 仅增加/消耗（数值变化）时显示：变化刷新保留窗口，窗口外隐藏；首次采样不算变化
    if (reveal.lastValue !== null && Math.abs(value - reveal.lastValue) > 1e-6) {
      reveal.shownUntil = now + REVEAL_DURATION_MS;
    }
    reveal.lastValue = value;
    if (now >= reveal.shownUntil) return;

    const layout = this._getLayout?.(id) || null;
    const hasLayout = layout && layout.width > 0 && layout.height > 0;
    const rect = hasLayout ? layout : fallbackRect;
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;

    const ratio = value / max;
    const width = Math.max(24, Math.round(rect.width));
    const height = Math.max(10, Math.round(rect.height));
    // 布局条目显式提供 text（含空串）时以编辑器为准；字段缺失回退默认文字
    const label = hasLayout && typeof layout.text === 'string' ? layout.text : defaultText;
    const color = hasLayout && typeof layout.barColor === 'string' && layout.barColor
      ? layout.barColor
      : defaultColor;
    const showText = !hasLayout || layout.showText !== false;

    spec.label = label;
    spec.color = color;
    spec.ratio = ratio;
    spec.value = value;
    spec.max = max;
    spec.showText = showText;
    spec.width = width;
    spec.height = height;

    const key = `${label}|${color}|${showText ? 1 : 0}|${Math.round(ratio * 200)}|${Math.round(value)}|${Math.round(max)}|${width}x${height}`;
    const cached = cache.get(key, width, height, drawInto);
    const x = Math.round(rect.x);
    const y = Math.round(rect.y);
    if (cached) {
      ctx.drawImage(cached, x, y, width, height);
      return;
    }
    this._drawInto(ctx, x, y, spec);
  }

  /**
   * 绘制单组内容（离屏缓存与直接绘制共用）：标签 + 条 + 居中数值。
   * 内部排布随条目宽高自适应（标签列宽/字号/条高按高度推导）。
   * @private
   */
  _drawInto(c, ox, oy, spec) {
    const { label, color, ratio, value, max, showText, width, height } = spec;
    const midY = oy + height / 2 + 0.5;
    const labelFontSize = Math.max(10, Math.round(height * 0.7));
    const valueFontSize = Math.max(8, Math.round(height * 0.55));
    const labelCol = Math.min(
      Math.max(18, Math.round(height * 1.6)),
      Math.max(18, Math.round(width * 0.4))
    );
    // 标签（白字黑描边，压世界背景仍清晰）
    if (label) {
      c.font = `bold ${labelFontSize}px Arial`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.lineWidth = 3;
      c.strokeStyle = OUTLINE_COLOR;
      c.strokeText(label, ox, midY, labelCol);
      c.fillStyle = LABEL_COLOR;
      c.fillText(label, ox, midY, labelCol);
    }

    // 条底 + 填充 + 描边
    const barX = ox + labelCol + LABEL_GAP;
    const barWidth = Math.max(4, width - labelCol - LABEL_GAP);
    const barHeight = Math.max(4, Math.min(height, Math.round(height * 0.7)));
    const barY = oy + Math.round((height - barHeight) / 2);
    c.fillStyle = BAR_BG_COLOR;
    c.fillRect(barX, barY, barWidth, barHeight);
    const fillWidth = Math.round(barWidth * ratio);
    if (fillWidth > 0) {
      c.fillStyle = color;
      c.fillRect(barX, barY, fillWidth, barHeight);
    }
    c.strokeStyle = BAR_BORDER_COLOR;
    c.lineWidth = 1;
    c.strokeRect(barX + 0.5, barY + 0.5, barWidth - 1, barHeight - 1);

    // 数值（居中白字黑描边；showText=false 隐藏）
    if (showText) {
      const valueText = `${Math.round(value)}/${Math.round(max)}`;
      c.font = `bold ${valueFontSize}px Arial`;
      c.textAlign = 'center';
      c.lineWidth = 3;
      c.strokeStyle = OUTLINE_COLOR;
      c.strokeText(valueText, barX + barWidth / 2, barY + barHeight / 2 + 0.5);
      c.fillStyle = VALUE_COLOR;
      c.fillText(valueText, barX + barWidth / 2, barY + barHeight / 2 + 0.5);
    }
  }
}

export default PlayerResourceBars;
