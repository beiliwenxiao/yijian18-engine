/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-02
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { UIElement } from './UIElement.js';

const GOLD = '#c9a227';
const LABEL_COLOR = '#f0d080';
const VALUE_COLOR = '#d6dbe8';
const STATE_COLOR = '#8fd6a1';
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
const UNIT_ROW_HEIGHT = 18;
const MAX_UNIT_ROWS = 5;
const STANCE_HEIGHT = 26;
const RECRUIT_HEIGHT = 30;
const SECTION_GAP = 8;

/**
 * LegionPanel - 军团面板（模态信息面板，与背包同级；一张名册合并原军团列表 + 军团详情）
 *
 * 分区（自上而下）：
 * - 将领区：将领名签（本期张角一人，结构按将领列表预留）——点击 = onSelectGeneral，
 *   背包左区随之显示该将领的装备/属性（与军团指挥条将领层同一选中链路）。
 * - 兵力：xx/yy（xx = 军团存活，yy = 主将可统兵 = 100 × 统兵上限）+ 名册 占用/上限。
 * - 兵种名册：按兵种归组的存活计数（不同出兵模板的士兵统一按定义名展示）。
 * - 当前状态 + 战略指令（进攻/防守/运输·置灰/移动/扎营）+ 征兵（满员置灰）。
 *
 * 数据经 getArmyInfo / getGenerals 提供者逐帧投影（场景装配注入，框架不感知内容），
 * 指令经 onStanceSelect、征兵经 onArmyRecruit 回调写回场景。
 *
 * 点击契约：注册进 UIClickHandler（visible/x/y/width/height/handleMouseClick），
 * 面板可见时消费自身区域内的点击，防止穿透到世界层。
 */
export class LegionPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 320,
      y: options.y || 172,
      width: options.width || 380,
      height: options.height || 300,
      visible: false,
      zIndex: options.zIndex || 250,
      draggable: true,
      panelId: 'legion',
      titleBarHeight: 30
    });
    this.backgroundColor = options.backgroundColor || 'rgba(10, 16, 30, 0.92)';
    this.borderColor = options.borderColor || '#c49a52';
    /** 军团信息提供器：() => {name, commanderText, units:[{label,count}], alive, capacity,
     *  rosterCapacity, rosterUsed, stateText, stance, stances:[{key,label,active,disabled}],
     *  recruit, recruitFull, recruitCost} | null */
    this.getArmyInfo = typeof options.getArmyInfo === 'function' ? options.getArmyInfo : null;
    /** 将领列表提供器：() => [{entity, name, title, selected}] */
    this.getGenerals = typeof options.getGenerals === 'function' ? options.getGenerals : null;
    /** 将领选中回调：(entity) => void（BackpackPanel.selectCompanion 同链路） */
    this.onSelectGeneral = typeof options.onSelectGeneral === 'function' ? options.onSelectGeneral : null;
    /** 战略指令回调：(commandKey) => void */
    this.onStanceSelect = typeof options.onStanceSelect === 'function' ? options.onStanceSelect : null;
    /** 征兵回调：() => void */
    this.onArmyRecruit = typeof options.onArmyRecruit === 'function' ? options.onArmyRecruit : null;
    this._closeHovered = false;
    /** 每帧记录的命中矩形（面板绝对坐标） */
    this._generalChips = [];
    this._stanceButtons = [];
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

  _hit(rect, x, y) {
    return Boolean(rect) && x >= rect.x && x <= rect.x + rect.width
      && y >= rect.y && y <= rect.y + rect.height;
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
    for (const chip of this._generalChips) {
      if (this._hit(chip, x, y)) {
        this.onSelectGeneral?.(chip.entity);
        return true;
      }
    }
    for (const stanceButton of this._stanceButtons) {
      if (this._hit(stanceButton, x, y)) {
        // 置灰指令（如本期占位的运输）不响应点击
        if (stanceButton.disabled !== true && stanceButton.key !== stanceButton.activeKey) {
          this.onStanceSelect?.(stanceButton.key);
        }
        return true;
      }
    }
    if (this._recruitButton && this._hit(this._recruitButton, x, y)) {
      if (this._recruitButton.disabled !== true) this.onArmyRecruit?.();
      return true;
    }
    // 面板内空白点击也消费（防穿透到世界层）
    return true;
  }

  /** 按内容计算面板高度（点击命中区与绘制一致）。 */
  _measure(info, generals) {
    const unitRows = Math.min(MAX_UNIT_ROWS, Array.isArray(info?.units) ? info.units.length : 0);
    let height = TITLE_HEIGHT + SECTION_GAP
      + ROW_HEIGHT                       // 将领区
      + ROW_HEIGHT + unitRows * UNIT_ROW_HEIGHT   // 兵力 + 兵种名册
      + ROW_HEIGHT;                      // 状态
    if (info) height += SECTION_GAP + STANCE_HEIGHT;
    if (info?.recruit === true) height += SECTION_GAP + RECRUIT_HEIGHT;
    return height + PADDING_X;
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    let info = null;
    let generals = [];
    try {
      info = this.getArmyInfo?.() || null;
      generals = this.getGenerals?.() || [];
    } catch (error) {
      info = null;
    }
    generals = Array.isArray(generals) ? generals : [];
    this.height = this._measure(info, generals);
    this._generalChips = [];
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

    // 将领区：将领名签（选中 = 背包左区显示该将领装备/属性）
    let cursorY = this.y + TITLE_HEIGHT + SECTION_GAP + ROW_HEIGHT / 2;
    const rowLeft = this.x + PADDING_X;
    const rowMaxWidth = this.width - PADDING_X * 2;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('将领：', rowLeft, cursorY);
    let chipX = rowLeft + ctx.measureText('将领：').width + 4;
    if (generals.length === 0) {
      ctx.fillStyle = STANCE_TEXT_DISABLED;
      ctx.fillText('（暂无将领）', chipX, cursorY);
    }
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    for (const general of generals) {
      const text = String(general?.title ? `${general.name}·${general.title}` : general?.name || '将领');
      const chipWidth = Math.min(rowMaxWidth, ctx.measureText(text).width + 16);
      const chip = { x: chipX, y: cursorY - 10, width: chipWidth, height: 20, entity: general?.entity || null };
      if (chipX + chipWidth > rowLeft + rowMaxWidth) break;
      this._generalChips.push(chip);
      const active = general?.selected === true;
      ctx.fillStyle = active ? STANCE_BG_ACTIVE : STANCE_BG;
      ctx.beginPath();
      ctx.roundRect(chip.x, chip.y, chip.width, chip.height, 4);
      ctx.fill();
      if (active) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = active ? STANCE_TEXT_ACTIVE : STANCE_TEXT;
      ctx.fillText(text, chip.x + chip.width / 2, chip.y + chip.height / 2 + 0.5);
      chipX += chipWidth + 6;
    }
    ctx.textAlign = 'left';
    cursorY += ROW_HEIGHT;

    if (!info) {
      ctx.fillStyle = VALUE_COLOR;
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillText('（当前没有军团编制信息）', rowLeft, cursorY);
      ctx.textBaseline = 'alphabetic';
      return;
    }

    const drawRow = (label, value, valueColor = VALUE_COLOR) => {
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText(label, rowLeft, cursorY);
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = valueColor;
      ctx.fillText(String(value), rowLeft + labelWidth + 6, cursorY, rowMaxWidth - labelWidth - 6);
      cursorY += ROW_HEIGHT;
    };

    // 兵力：xx/yy（可统兵）+ 名册占用/上限
    const rosterCapacity = Number(info.rosterCapacity) || 0;
    const rosterText = rosterCapacity > 0
      ? `　名册 ${Number(info.rosterUsed) || 0}/${rosterCapacity}`
      : '';
    drawRow('兵力：', `${info.name || '军团'} ${info.alive ?? 0}/${info.capacity ?? 0}（可统兵）${rosterText}`);
    // 兵种名册
    for (const unit of Array.isArray(info.units) ? info.units.slice(0, MAX_UNIT_ROWS) : []) {
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`　· ${unit.label} ×${unit.count}`, rowLeft + 8, cursorY, rowMaxWidth - 8);
      cursorY += UNIT_ROW_HEIGHT;
    }
    drawRow('状态：', info.stateText || '待命', STATE_COLOR);

    // 战略指令（进攻/防守/运输/移动/扎营 单排）
    cursorY += SECTION_GAP;
    const stanceTop = cursorY;
    const stances = Array.isArray(info.stances) ? info.stances : [];
    const gap = 4;
    const buttonWidth = (this.width - PADDING_X * 2 - gap * (stances.length - 1)) / Math.max(1, stances.length);
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    stances.forEach((stance, index) => {
      const bx = rowLeft + index * (buttonWidth + gap);
      const disabled = stance.disabled === true;
      this._stanceButtons.push({
        key: stance.key,
        activeKey: stance.active === true ? stance.key : null,
        disabled,
        x: bx, y: stanceTop, width: buttonWidth, height: STANCE_HEIGHT
      });
      ctx.fillStyle = stance.active === true ? STANCE_BG_ACTIVE : (disabled ? STANCE_BG_DISABLED : STANCE_BG);
      ctx.beginPath();
      ctx.roundRect(bx, stanceTop, buttonWidth, STANCE_HEIGHT, 4);
      ctx.fill();
      if (stance.active === true) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = stance.active === true ? STANCE_TEXT_ACTIVE : (disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT);
      ctx.fillText(String(stance.label || stance.key), bx + buttonWidth / 2, stanceTop + STANCE_HEIGHT / 2 + 0.5);
    });
    ctx.textAlign = 'left';

    // 征兵（战斗完成后可用；满员置灰——不存在留营、不允许超上限）
    if (info.recruit === true) {
      const rect = {
        x: rowLeft,
        y: stanceTop + STANCE_HEIGHT + SECTION_GAP,
        width: rowMaxWidth,
        height: RECRUIT_HEIGHT,
        disabled: info.recruitFull === true
      };
      this._recruitButton = rect;
      ctx.fillStyle = rect.disabled ? STANCE_BG_DISABLED : STANCE_BG;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
      ctx.fill();
      ctx.strokeStyle = rect.disabled ? 'rgba(93, 106, 133, 0.6)' : GOLD;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = rect.disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT_ACTIVE;
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(
        rect.disabled ? '军团已满员（可统兵已到上限）' : String(info.recruitCost || '征兵一人'),
        rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5
      );
      ctx.textAlign = 'left';
    }
    ctx.textBaseline = 'alphabetic';
  }
}

export default LegionPanel;
