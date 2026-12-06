/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-06
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * EntityInspectPanel.js
 * 实体信息弹窗（点选物体后的认识世界工具）：
 *   - 位置 UI 编辑器可编辑（PC UI / Android UI 页签「属性弹窗」entity-inspect 条目，
 *     矩形底边=堆叠锚点）；无条目时回退运行时默认：水平居中、底边贴底部控制栏上方；
 *     拾取弹窗（ItemGainedPopup）/交互选择窗可见时底边自动让位到其顶边上方
 *     （垂直堆叠，同屏不遮挡）；换选时内容逐帧刷新（生命值等动态属性保持最新）；
 *   - 条目化渲染：名称 / 类型徽章 / 属性行 / 描述——没有对应信息则不渲染该条目；
 *   - 非模态 UIElement：不阻断世界输入，关闭走点空地 / ESC / RS / 换选 / 选中消失。
 *
 * 用法（ScenePanelLayout 创建 + BaseGameSceneBehaviors 接线）：
 *   scene.entityInspectPanel.show(entity);   // 实体信息经注入的 inspect 逐帧聚合
 *   scene.entityInspectPanel.hide();
 */

import { UIElement } from './UIElement.js';

/** 与拾取弹窗（ItemGainedPopup popupW=320）同槽位同宽（运行时默认槽位宽） */
const PANEL_WIDTH = 320;
/** 编辑器槽位宽度下限（内容可读性） */
const MIN_PANEL_WIDTH = 220;
const PAD = 12;
const ROW_H = 18;
const NAME_FONT = 'bold 15px Arial';
const BADGE_FONT = 'bold 11px Arial';
const BODY_FONT = '12px Arial';
const DESC_LINE_H = 16;
const MAX_DESC_LINES = 6;
/** 选中框绿色同系边框 */
const BORDER_COLOR = 'rgba(60, 196, 106, 0.75)';
const BG_COLOR = 'rgba(12, 15, 19, 0.92)';
const LABEL_COLOR = '#8a94a3';
const VALUE_COLOR = '#e8ecf1';
const DESC_COLOR = '#b9c2cc';

export class EntityInspectPanel extends UIElement {
  constructor({ canvasWidth = 0, anchorBottom = 0, inspect = null, getAnchorBottomOverride = null, setLayoutRectProvider = null } = {}) {
    super({
      x: Math.round((canvasWidth - PANEL_WIDTH) / 2),
      y: 0,
      width: PANEL_WIDTH,
      height: 10,
      visible: false,
      zIndex: 240
    });
    /** @type {Object|null} 当前展示的实体（属性逐帧经 inspect 刷新） */
    this.entity = null;
    this._inspect = typeof inspect === 'function' ? inspect : null;
    // 底部锚点：render 时底边对齐 anchorBottom 上方、向上生长；getAnchorBottomOverride
    // 返回动态让位锚点（拾取弹窗/交互选择窗可见时 = 其顶边 y，信息弹窗叠于其上不遮挡）
    this.anchorBottom = anchorBottom;
    this._getAnchorBottomOverride = typeof getAnchorBottomOverride === 'function'
      ? getAnchorBottomOverride
      : null;
    // UI 编辑器槽位提供器（PC UI / Android UI 页签 entity-inspect 条目）：
    // 返回像素矩形 {x,y,width,height}（UILayoutLoader.getRect 产物）或 null（无条目 → 运行时默认）
    this._rectProvider = typeof setLayoutRectProvider === 'function' ? setLayoutRectProvider : null;
    this.anchorGap = 8;
    /** 面板高度随内容自适应；render 时回写，供 containsPoint 命中使用 */
    this._layoutHeight = 10;
  }

  /** 注入/替换编辑器槽位提供器（传 null 回退运行时默认槽位）。 */
  setLayoutRectProvider(provider) {
    this._rectProvider = typeof provider === 'function' ? provider : null;
  }

  /** 显示实体信息（换选直接覆盖；实体无效时保持隐藏）。 */
  show(entity) {
    if (!entity || entity.type === 'player') {
      this.hide();
      return;
    }
    this.entity = entity;
    this.visible = true;
  }

  hide() {
    this.entity = null;
    this.visible = false;
  }

  render(ctx) {
    if (!this.visible || !this.entity) return;
    const info = this._inspect?.(this.entity) || null;
    if (!info?.name) {
      this.visible = false;
      return;
    }

    const descLines = this._wrapText(ctx, info.description, MAX_DESC_LINES);
    const attrRows = Array.isArray(info.attrs) ? info.attrs : [];
    const height = PAD * 2 + ROW_H      // 名称行
      + ROW_H + 4                        // 类型徽章行
      + (attrRows.length > 0 ? attrRows.length * ROW_H + 4 : 0)
      + (descLines.length > 0 ? descLines.length * DESC_LINE_H + 4 : 0);
    this._layoutHeight = height;
    this.height = height;
    // 槽位底边：UI 编辑器 entity-inspect 条目优先（矩形底边 = 堆叠锚点，位置宽高策划可编辑）；
    // 无条目时用运行时默认槽位（正中偏下、底边贴底部控制栏上方）
    let slotBottom = this.anchorBottom;
    const editorRect = this._rectProvider?.() || null;
    if (editorRect) {
      this.x = Math.round(Number(editorRect.x) || 0);
      this.width = Math.max(MIN_PANEL_WIDTH, Math.round(Number(editorRect.width)) || PANEL_WIDTH);
      slotBottom = Math.round(Number(editorRect.y) + Number(editorRect.height));
    }
    // 堆叠让位：拾取弹窗/交互选择窗可见时底边抬到其顶边上方（取槽位底边与弹窗顶边较小者）
    const occupiedTop = this._getAnchorBottomOverride?.();
    const bottom = Number.isFinite(occupiedTop) ? Math.min(slotBottom, occupiedTop) : slotBottom;
    this.y = Math.round(bottom - this.anchorGap - height);

    const x = this.x;
    const y = this.y;
    const innerWidth = this.width - PAD * 2;

    ctx.save();
    // 背景与边框
    ctx.fillStyle = BG_COLOR;
    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, this.width, height, 8);
    ctx.fill();
    ctx.stroke();

    let cursorY = y + PAD;

    // 名称行
    ctx.font = NAME_FONT;
    ctx.fillStyle = VALUE_COLOR;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(info.name, x + PAD, cursorY, innerWidth);
    cursorY += ROW_H + 2;

    // 类型徽章
    if (info.typeLabel) {
      ctx.font = BADGE_FONT;
      const badgeWidth = ctx.measureText(info.typeLabel).width + 14;
      ctx.fillStyle = 'rgba(60, 196, 106, 0.18)';
      ctx.beginPath();
      ctx.roundRect(x + PAD, cursorY, badgeWidth, 16, 4);
      ctx.fill();
      ctx.strokeStyle = BORDER_COLOR;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#6fd79b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(info.typeLabel, x + PAD + badgeWidth / 2, cursorY + 8);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
    }
    cursorY += ROW_H + 2;

    // 属性行（缺条目不显示）
    if (attrRows.length > 0) {
      cursorY += 2;
      ctx.font = BODY_FONT;
      for (const attr of attrRows) {
        if (!attr?.label || attr?.value == null) continue;
        ctx.fillStyle = LABEL_COLOR;
        ctx.textAlign = 'left';
        ctx.fillText(attr.label, x + PAD, cursorY, innerWidth * 0.4);
        ctx.fillStyle = VALUE_COLOR;
        ctx.textAlign = 'right';
        ctx.fillText(String(attr.value), x + PAD + innerWidth, cursorY);
        cursorY += ROW_H;
      }
      ctx.textAlign = 'left';
      cursorY += 2;
    }

    // 描述（缺条目不显示）
    if (descLines.length > 0) {
      cursorY += 2;
      ctx.font = BODY_FONT;
      ctx.fillStyle = DESC_COLOR;
      for (const line of descLines) {
        ctx.fillText(line, x + PAD, cursorY, innerWidth);
        cursorY += DESC_LINE_H;
      }
    }
    ctx.restore();
  }

  /** 描述文本按面板宽度折行（无描述返回空数组）。 */
  _wrapText(ctx, raw, maxLines) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return [];
    const innerWidth = this.width - PAD * 2;
    ctx.save();
    ctx.font = BODY_FONT;
    const lines = [];
    let current = '';
    for (const char of text) {
      const candidate = current + char;
      if (ctx.measureText(candidate).width > innerWidth) {
        lines.push(current);
        current = char;
        if (lines.length >= maxLines) {
          lines[maxLines - 1] += '…';
          current = '';
          break;
        }
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
    ctx.restore();
    return lines;
  }
}

export default EntityInspectPanel;
