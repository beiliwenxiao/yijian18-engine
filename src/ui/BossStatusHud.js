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
 * BossStatusHud.js
 * Boss 血条与技能条 HUD（2026-12-18 用户裁定）：
 *   - 位置：与物品信息框（EntityInspectPanel）同槽位——屏幕顶部 E 键提示条下方，
 *     水平居中；属性信息弹窗可见时自动下移让位（垂直堆叠零遮挡）；
 *   - 宽度：逻辑画布宽度的 50%（接近半屏），血条/技能条撑满面板内宽，突出 Boss 存在感；
 *   - 内容：BOSS 徽章 + 名称 + 等级 / 大幅血条（居中血量数字）/ 技能冷却与前摇条
 *     （普攻橙、技能蓝、施法前摇红，右端显示剩余秒数或「就绪」）；
 *   - 显示对象与时机由注入的 getTarget 决定（选中 Boss > 交战/接敌/靠近最近的存活 Boss）；
 *   - 非模态、非交互 UIElement，不阻断世界输入。
 */

import { UIElement } from './UIElement.js';

/** 面板宽 = 逻辑画布宽度的 50%（接近半屏）。 */
const PANEL_WIDTH_RATIO = 0.5;
const MIN_PANEL_WIDTH = 320;
const PAD = 12;
const HEADER_HEIGHT = 24;
const HP_BAR_HEIGHT = 16;
const HP_TOP_GAP = 4;
const SECTION_GAP = 8;
const SKILL_ROW_HEIGHT = 20;
const SKILL_BAR_HEIGHT = 10;
const SKILL_LABEL_WIDTH = 104;
const SKILL_VALUE_WIDTH = 56;
const BADGE_HEIGHT = 16;

const NAME_FONT = 'bold 18px Arial';
const BADGE_FONT = 'bold 11px Arial';
const LEVEL_FONT = 'bold 13px Arial';
const HP_FONT = 'bold 12px Arial';
const SKILL_FONT = '12px Arial';
const SKILL_VALUE_FONT = 'bold 11px Arial';

const BG_COLOR = 'rgba(12, 15, 19, 0.72)';
const BORDER_COLOR = 'rgba(214, 74, 58, 0.9)';
const NAME_COLOR = '#ffd76a';
const BADGE_BG_COLOR = '#c9382c';
const BADGE_TEXT_COLOR = '#ffffff';
const BADGE_TEXT = 'BOSS';
const LEVEL_COLOR = '#e8ecf1';
const HP_BG_COLOR = '#2b1010';
const HP_FILL_COLOR = '#e0362c';
const HP_BORDER_COLOR = 'rgba(255, 255, 255, 0.4)';
const TEXT_COLOR = '#ffffff';
const OUTLINE_COLOR = 'rgba(0, 0, 0, 0.85)';
const SKILL_LABEL_COLOR = '#e8ecf1';
const BAR_BG_COLOR = 'rgba(0, 0, 0, 0.55)';
const BAR_BORDER_COLOR = 'rgba(0, 0, 0, 0.8)';
const CASTING_COLOR = '#ff4a3d';
const BASIC_COLOR = '#ffaa00';
const SKILL_COLOR = '#5599ff';
const READY_TEXT_COLOR = '#6fd79b';

export class BossStatusHud extends UIElement {
  /**
   * @param {Object} options
   * @param {number} [options.canvasWidth] - 逻辑宽（面板水平居中）
   * @param {number} [options.topAnchor] - 默认槽位顶边 y（与物品信息框同高）
   * @param {Function} [options.getTarget] - 返回当前展示的 Boss 实体（无则 null）
   * @param {Function} [options.getCanvasWidth] - 逻辑宽提供器（resize 自动跟随）
   * @param {Function} [options.getTopY] - 顶边提供器（属性信息弹窗可见时下移让位）
   */
  constructor({ canvasWidth = 0, topAnchor = 0, getTarget = null, getCanvasWidth = null, getTopY = null } = {}) {
    super({
      x: 0,
      y: topAnchor,
      width: 0,
      height: 10,
      visible: false,
      zIndex: 235
    });
    this._getTarget = typeof getTarget === 'function' ? getTarget : null;
    this._getCanvasWidth = typeof getCanvasWidth === 'function' ? getCanvasWidth : null;
    this._getTopY = typeof getTopY === 'function' ? getTopY : null;
    this._canvasWidth = Number(canvasWidth) || 0;
    this._topAnchor = Number.isFinite(Number(topAnchor)) ? Number(topAnchor) : 0;
    /** 「BOSS」徽章宽度（首次渲染测一次后复用，避免逐帧 measureText） */
    this._badgeWidth = 0;
  }

  _nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  /**
   * 技能/普攻条数据：优先 EnemySkillDirector 发布的 attackActionCountdowns（接敌期间恒发布）；
   * 无编排回退普攻冷却（与旧头顶倒计时条同口径）。
   * @private
   */
  _resolveSkillEntries(entity) {
    const published = Array.isArray(entity.attackActionCountdowns) && entity.attackActionCountdowns.length > 0
      ? entity.attackActionCountdowns
      : null;
    if (published) return { entries: published, drawReady: true };
    const combat = entity.getComponent?.('combat');
    if (!combat || !(combat.attackCooldown > 0) || !(combat.lastAttackTime > 0)) return null;
    const remaining = Math.max(0, (combat.lastAttackTime + combat.attackCooldown - this._nowMs()) / 1000);
    return {
      entries: [{ type: 'basic', skillId: null, name: '', remaining, total: combat.attackCooldown / 1000, casting: false }],
      drawReady: false
    };
  }

  render(ctx) {
    const target = this._getTarget?.() || null;
    if (!target || target.isDead === true || target.isDying === true) {
      this.visible = false;
      return;
    }
    const stats = target.getComponent?.('stats');
    if (!stats || !(Number(stats.maxHp) > 0)) {
      this.visible = false;
      return;
    }

    const canvasWidth = Number(this._getCanvasWidth?.()) || this._canvasWidth || 0;
    const width = Math.max(MIN_PANEL_WIDTH, Math.round(canvasWidth * PANEL_WIDTH_RATIO));
    const x = Math.round((canvasWidth - width) / 2);
    const providedTop = Number(this._getTopY?.());
    const y = Number.isFinite(providedTop) ? Math.round(providedTop) : this._topAnchor;

    // 技能条行：接敌/有编排时恒展示（含就绪行），否则仅冷却中展示
    const rows = [];
    const skillLayout = this._resolveSkillEntries(target);
    if (skillLayout) {
      for (const entry of skillLayout.entries) {
        if (!entry) continue;
        const ready = !entry.casting && !(entry.remaining > 0);
        if (!skillLayout.drawReady && ready) continue;
        rows.push(entry);
      }
    }

    const height = PAD * 2 + HEADER_HEIGHT + HP_TOP_GAP + HP_BAR_HEIGHT
      + (rows.length > 0 ? SECTION_GAP + rows.length * SKILL_ROW_HEIGHT : 0);
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.visible = true;

    const innerX = x + PAD;
    const innerWidth = width - PAD * 2;

    ctx.save();
    // 面板底 + 描边
    ctx.fillStyle = BG_COLOR;
    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 8);
    ctx.fill();
    ctx.stroke();

    // 头部：BOSS 徽章 + 名称 + 等级
    const cursorY = y + PAD;
    const headerMidY = cursorY + HEADER_HEIGHT / 2;
    ctx.font = BADGE_FONT;
    if (this._badgeWidth <= 0) {
      this._badgeWidth = Math.ceil(ctx.measureText(BADGE_TEXT).width) + 12;
    }
    const badgeWidth = this._badgeWidth;
    ctx.fillStyle = BADGE_BG_COLOR;
    ctx.beginPath();
    ctx.roundRect(innerX, headerMidY - BADGE_HEIGHT / 2, badgeWidth, BADGE_HEIGHT, 3);
    ctx.fill();
    ctx.fillStyle = BADGE_TEXT_COLOR;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(BADGE_TEXT, innerX + badgeWidth / 2, headerMidY + 0.5);

    const nameComponent = target.getComponent?.('name');
    const nameText = String(nameComponent?.name || target.name || 'Boss').trim() || 'Boss';
    const nameX = innerX + badgeWidth + 8;
    ctx.font = NAME_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.strokeText(nameText, nameX, headerMidY + 1);
    ctx.fillStyle = NAME_COLOR;
    ctx.fillText(nameText, nameX, headerMidY + 1);

    const level = Math.floor(Number(stats.level) || 0);
    if (level > 0) {
      ctx.font = LEVEL_FONT;
      ctx.textAlign = 'right';
      ctx.fillStyle = LEVEL_COLOR;
      ctx.fillText(`Lv.${level}`, innerX + innerWidth, headerMidY + 0.5);
    }

    // 血条（撑满面板内宽）
    const hpBarY = cursorY + HEADER_HEIGHT + HP_TOP_GAP;
    const hpMax = Number(stats.maxHp) || 0;
    const hpValue = Math.max(0, Math.min(hpMax, Number(stats.hp) || 0));
    const hpRatio = hpMax > 0 ? hpValue / hpMax : 0;
    ctx.fillStyle = HP_BG_COLOR;
    ctx.fillRect(innerX, hpBarY, innerWidth, HP_BAR_HEIGHT);
    if (hpRatio > 0) {
      ctx.fillStyle = HP_FILL_COLOR;
      ctx.fillRect(innerX, hpBarY, Math.round(innerWidth * hpRatio), HP_BAR_HEIGHT);
    }
    ctx.strokeStyle = HP_BORDER_COLOR;
    ctx.lineWidth = 1;
    ctx.strokeRect(innerX + 0.5, hpBarY + 0.5, innerWidth - 1, HP_BAR_HEIGHT - 1);
    const hpText = `${Math.ceil(hpValue)}/${Math.round(hpMax)}`;
    ctx.font = HP_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.strokeText(hpText, innerX + innerWidth / 2, hpBarY + HP_BAR_HEIGHT / 2 + 0.5);
    ctx.fillStyle = TEXT_COLOR;
    ctx.fillText(hpText, innerX + innerWidth / 2, hpBarY + HP_BAR_HEIGHT / 2 + 0.5);

    // 技能/普攻条（名称 + 进度条 + 剩余秒数/就绪）
    let rowY = hpBarY + HP_BAR_HEIGHT + SECTION_GAP;
    for (let index = 0; index < rows.length; index++) {
      const entry = rows[index];
      const total = entry.total > 0 ? entry.total : 1;
      const ready = !entry.casting && !(entry.remaining > 0);
      const progress = ready ? 1 : Math.max(0, Math.min(1, 1 - entry.remaining / total));
      const rowMidY = rowY + SKILL_ROW_HEIGHT / 2;

      ctx.font = SKILL_FONT;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = entry.casting ? CASTING_COLOR : SKILL_LABEL_COLOR;
      const label = entry.type === 'skill' ? (entry.name || '技能') : '普攻';
      ctx.fillText(label, innerX, rowMidY, SKILL_LABEL_WIDTH - 6);

      const barX = innerX + SKILL_LABEL_WIDTH;
      const valueX = innerX + innerWidth - SKILL_VALUE_WIDTH;
      const barWidth = Math.max(40, valueX - barX - 6);
      const barY = Math.round(rowMidY - SKILL_BAR_HEIGHT / 2);
      ctx.fillStyle = BAR_BG_COLOR;
      ctx.fillRect(barX, barY, barWidth, SKILL_BAR_HEIGHT);
      ctx.fillStyle = entry.casting ? CASTING_COLOR : (entry.type === 'basic' ? BASIC_COLOR : SKILL_COLOR);
      ctx.fillRect(barX, barY, Math.round(barWidth * progress), SKILL_BAR_HEIGHT);
      ctx.strokeStyle = BAR_BORDER_COLOR;
      ctx.lineWidth = 1;
      ctx.strokeRect(barX + 0.5, barY + 0.5, barWidth - 1, SKILL_BAR_HEIGHT - 1);

      ctx.font = SKILL_VALUE_FONT;
      ctx.textAlign = 'right';
      ctx.fillStyle = ready ? READY_TEXT_COLOR : TEXT_COLOR;
      const valueText = ready ? '就绪' : `${Math.max(0, entry.remaining).toFixed(1)}s`;
      ctx.fillText(valueText, innerX + innerWidth, rowMidY + 0.5);
      rowY += SKILL_ROW_HEIGHT;
    }
    ctx.restore();
  }
}

export default BossStatusHud;
