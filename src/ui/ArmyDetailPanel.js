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
const STANCE_BG = '#233055';
const STANCE_BG_ACTIVE = '#4a3a1d';
const STANCE_BG_DISABLED = 'rgba(35, 48, 85, 0.45)';
const STANCE_TEXT = '#b9c4dd';
const STANCE_TEXT_ACTIVE = '#f0d27a';
const STANCE_TEXT_DISABLED = '#5d6a85';
/** 面板布局常量（设计像素） */
const PADDING_X = 12;
const TITLE_HEIGHT = 28;
const ROW_HEIGHT = 20;
const RECRUIT_BUTTON_HEIGHT = 30;

/**
 * ArmyDetailPanel - 军团详情面板（模态信息面板，与背包同级）
 *
 * 只读投影 + 姿态切换：主将 / 兵力构成（兵种×数量 + 存活）/ 当前状态（驻守/行军中/
 * 建造中/执行军令…）/ 姿态五档切换按钮。数据经 getArmyInfo 提供器逐帧投影
 * （场景装配注入，框架不感知内容），姿态切换经 onStanceSelect 回调写回场景。
 *
 * 入口克制（ARPG 纪律）：只由军团徽章点击 / 亲卫队面板军团摘要行主动打开，
 * 随时可关，战斗中绝不自动弹出。
 *
 * 点击契约：注册进 UIClickHandler（visible/x/y/width/height/handleMouseClick），
 * 面板可见时消费自身区域内的点击，防止穿透到世界层。
 */
export class ArmyDetailPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 320,
      y: options.y || 172,
      width: options.width || 360,
      height: options.height || 292,
      visible: false,
      zIndex: options.zIndex || 250,
      draggable: true,
      panelId: 'armyDetail',
      titleBarHeight: 30
    });
    this.backgroundColor = options.backgroundColor || 'rgba(10, 16, 30, 0.92)';
    this.borderColor = options.borderColor || '#c49a52';
    /** 军团信息提供器：() => {name, commanderText, units:[{label,count}], alive,
     *  stateText, stance, stances:[{key,label,active,disabled}], recruit?:boolean,
     *  recruitCost?:string} | null */
    this.getArmyInfo = typeof options.getArmyInfo === 'function' ? options.getArmyInfo : null;
    /** 姿态切换回调：(stanceKey) => void */
    this.onStanceSelect = typeof options.onStanceSelect === 'function' ? options.onStanceSelect : null;
    /** 征兵回调（战斗完成后可用）：() => void */
    this.onArmyRecruit = typeof options.onArmyRecruit === 'function' ? options.onArmyRecruit : null;
    this._closeHovered = false;
    /** 每帧记录的姿态按钮命中矩形（面板绝对坐标） */
    this._stanceButtons = [];
    /** 每帧记录的征兵按钮命中矩形（面板绝对坐标；info.recruit 才渲染） */
    this._recruitButton = null;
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
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    if (this._isCloseButtonHit(x, y)) {
      this.close();
      return true;
    }
    for (const stanceButton of this._stanceButtons) {
      if (x >= stanceButton.x && x <= stanceButton.x + stanceButton.width
        && y >= stanceButton.y && y <= stanceButton.y + stanceButton.height) {
        // 置灰指令（如本期占位的运输）不响应点击
        if (stanceButton.disabled !== true && stanceButton.key !== stanceButton.activeKey) {
          this.onStanceSelect?.(stanceButton.key);
        }
        return true;
      }
    }
    if (this._recruitButton
      && x >= this._recruitButton.x && x <= this._recruitButton.x + this._recruitButton.width
      && y >= this._recruitButton.y && y <= this._recruitButton.y + this._recruitButton.height) {
      this.onArmyRecruit?.();
      return true;
    }
    // 面板内空白点击也消费（防穿透到世界层）
    return true;
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    const info = this.getArmyInfo?.() || null;
    this._stanceButtons = [];
    this._recruitButton = null;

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

    // 关闭按钮（红底 ✕，hover 高亮）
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

    if (!info) {
      ctx.fillStyle = VALUE_COLOR;
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillText('（当前没有军团编制信息）', this.x + PADDING_X, this.y + TITLE_HEIGHT + ROW_HEIGHT);
      ctx.textBaseline = 'alphabetic';
      return;
    }

    // 信息行：主将 / 兵力构成 / 存活 / 当前状态
    const rowLeft = this.x + PADDING_X;
    const rowMaxWidth = this.width - PADDING_X * 2;
    let cursorY = this.y + TITLE_HEIGHT + ROW_HEIGHT / 2 + 4;
    const drawRow = (label, value, valueColor = VALUE_COLOR) => {
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText(label, rowLeft, cursorY);
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = valueColor;
      ctx.fillText(String(value), rowLeft + labelWidth + 6, cursorY, rowMaxWidth - labelWidth - 6);
      cursorY += ROW_HEIGHT;
    };

    drawRow('主将：', info.commanderText || '——');
    drawRow('兵力：', `${info.name || '部队'} ×${info.alive ?? 0}/${info.capacity ?? 0}`);
    for (const unit of Array.isArray(info.units) ? info.units.slice(0, 4) : []) {
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`　· ${unit.label} ×${unit.count}`, rowLeft + 8, cursorY, rowMaxWidth - 8);
      cursorY += ROW_HEIGHT - 2;
    }
    drawRow('存活：', `${info.alive ?? 0} 人`);
    drawRow('状态：', info.stateText || '待命', '#8fd6a1');

    // 姿态切换（五档按钮单排）
    const stanceTop = cursorY + 6;
    const stances = Array.isArray(info.stances) ? info.stances : [];
    const gap = 4;
    const buttonWidth = (this.width - PADDING_X * 2 - gap * (stances.length - 1)) / Math.max(1, stances.length);
    const buttonHeight = 26;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    stances.forEach((stance, index) => {
      const bx = this.x + PADDING_X + index * (buttonWidth + gap);
      const by = stanceTop;
      const disabled = stance.disabled === true;
      this._stanceButtons.push({
        key: stance.key,
        activeKey: stance.active === true ? stance.key : null,
        disabled,
        x: bx, y: by, width: buttonWidth, height: buttonHeight
      });
      ctx.fillStyle = stance.active === true ? STANCE_BG_ACTIVE : (disabled ? STANCE_BG_DISABLED : STANCE_BG);
      ctx.beginPath();
      ctx.roundRect(bx, by, buttonWidth, buttonHeight, 4);
      ctx.fill();
      if (stance.active === true) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = stance.active === true ? STANCE_TEXT_ACTIVE : (disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT);
      ctx.fillText(String(stance.label || stance.key), bx + buttonWidth / 2, by + buttonHeight / 2 + 0.5);
    });
    ctx.textAlign = 'left';

    // 征兵按钮（info.recruit 时渲染：战斗完成后可用；消耗经提供器文案说明）
    if (info.recruit === true) {
      const recruitTop = stanceTop + buttonHeight + 6;
      const rect = {
        x: this.x + PADDING_X,
        y: recruitTop,
        width: this.width - PADDING_X * 2,
        height: RECRUIT_BUTTON_HEIGHT
      };
      this._recruitButton = rect;
      ctx.fillStyle = STANCE_BG;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = STANCE_TEXT_ACTIVE;
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(String(info.recruitCost || '征兵一人'), rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
      ctx.textAlign = 'left';
    }
    ctx.textBaseline = 'alphabetic';
  }
}

export default ArmyDetailPanel;
