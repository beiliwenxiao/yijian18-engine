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

import { UIElement } from './UIElement.js';
import { HERO_HANDBOOK_GROUPS } from '../systems/HeroHandbook.js';
import { PadButton } from '../core/input/Xbox360Profile.js';
import { UiNavStickReader } from '../core/input/UiNavStickReader.js';

const WIDTH = 620;
const HEIGHT = 430;
const PADDING = 14;
const TAB_HEIGHT = 30;
const ROW_HEIGHT = 48;
const LIST_WIDTH = 236;
const PAGE_SIZE = 6;
const GOLD = '#c9a227';
const LABEL = '#f0d080';
const VALUE = '#d6dbe8';
const MUTED = '#8994aa';

const STAT_LABELS = Object.freeze({
  strength: '武力',
  agility: '敏捷',
  constitution: '体质',
  leadership: '统御',
  intelligence: '谋略',
  politics: '政治'
});

/** 武将图鉴：势力筛选 + 列表分页 + 六维/技能/官职详情。 */
export class HeroHandbookPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 260,
      y: options.y || 140,
      width: WIDTH,
      height: HEIGHT,
      visible: false,
      zIndex: options.zIndex || 260,
      draggable: true,
      panelId: 'heroHandbook',
      titleBarHeight: 30
    });
    this.getEntries = typeof options.getEntries === 'function' ? options.getEntries : null;
    this.getRankLabel = typeof options.getRankLabel === 'function' ? options.getRankLabel : null;
    this.getSkillName = typeof options.getSkillName === 'function' ? options.getSkillName : null;
    this.getAssetManager = typeof options.getAssetManager === 'function' ? options.getAssetManager : null;
    this.onClose = typeof options.onClose === 'function' ? options.onClose : null;
    this.group = 'all';
    this.page = 0;
    this.selectedId = null;
    this._tabs = [];
    this._rows = [];
    this._prevPage = null;
    this._nextPage = null;
    this._closeRect = null;
    /** 手柄焦点导航：左摇杆方向边沿移动焦点，A 激活，B/RS 关闭。 */
    this._navReader = new UiNavStickReader();
    this._focusables = [];
    this._gamepadFocusIndex = -1;
  }

  open() {
    this.visible = true;
    this._resetGamepadFocus();
    return true;
  }

  close() {
    this.visible = false;
    this._resetGamepadFocus();
    this.onClose?.();
    return true;
  }

  containsPoint(x, y) {
    return x >= this.x && x <= this.x + this.width && y >= this.y && y <= this.y + this.height;
  }

  _hit(rect, x, y) {
    return Boolean(rect) && x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  handleMouseMove() {}

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left' || !this.containsPoint(x, y)) return false;
    if (this._hit(this._closeRect, x, y)) {
      this.close();
      return true;
    }
    for (const tab of this._tabs) {
      if (this._hit(tab, x, y)) {
        this.group = tab.key;
        this.page = 0;
        this.selectedId = null;
        return true;
      }
    }
    for (const row of this._rows) {
      if (this._hit(row, x, y)) {
        this.selectedId = row.heroId;
        return true;
      }
    }
    if (this._hit(this._prevPage, x, y) && this.page > 0) {
      this.page -= 1;
      return true;
    }
    if (this._hit(this._nextPage, x, y) && this._hasNext) {
      this.page += 1;
      return true;
    }
    return true;
  }

  /** 模态输入（handleModalInput 转发）：鼠标左键/触屏沿用 handleMouseClick，手柄导航同军团面板。 */
  handleInput({ inputManager = null, gamepad = null } = {}) {
    if (!this.visible) return false;
    if (inputManager?.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      const point = inputManager.getMousePosition?.() || { x: 0, y: 0 };
      const button = inputManager.getMouseButton?.() === 2 ? 'right' : 'left';
      if (button !== 'left') return false;
      const titleBar = this.getTitleBarRect();
      const inTitleBar = point.x >= titleBar.x && point.x <= titleBar.x + titleBar.width
        && point.y >= titleBar.y && point.y <= titleBar.y + titleBar.height;
      if (inTitleBar || !this.containsPoint(point.x, point.y)) return false;
      const handled = this.handleMouseClick(point.x, point.y, button);
      if (handled || inputManager.mouse?.isTouch === true) inputManager.markMouseClickHandled?.();
    }
    if (gamepad?.isButtonPressed?.(PadButton.B) || gamepad?.isButtonPressed?.(PadButton.RS)) {
      this.close();
      return true;
    }
    const direction = this._readLeftStickDirection(gamepad);
    if (direction) this._moveGamepadFocus(direction);
    if (gamepad?.isButtonPressed?.(PadButton.A) === true) this._activateGamepadFocus();
    return true;
  }

  _resetGamepadFocus() {
    this._navReader.reset();
    this._focusables = [];
    this._gamepadFocusIndex = -1;
  }

  _readLeftStickDirection(gamepad) {
    const { x, y } = this._navReader.read(gamepad, { dominant: true });
    if (x < 0) return 'left';
    if (x > 0) return 'right';
    if (y < 0) return 'up';
    if (y > 0) return 'down';
    return null;
  }

  _moveGamepadFocus(direction) {
    if (!this._focusables?.length) return false;
    const delta = direction === 'left' || direction === 'up' ? -1 : 1;
    if (this._gamepadFocusIndex < 0) {
      this._gamepadFocusIndex = delta > 0 ? 0 : this._focusables.length - 1;
      return true;
    }
    this._gamepadFocusIndex = (this._gamepadFocusIndex + delta + this._focusables.length)
      % this._focusables.length;
    return true;
  }

  _activateGamepadFocus() {
    const item = this._focusables?.[this._gamepadFocusIndex];
    if (!item) return false;
    switch (item.kind) {
      case 'close':
        this.close();
        return true;
      case 'tab':
        this.group = item.key;
        this.page = 0;
        this.selectedId = null;
        return true;
      case 'row':
        this.selectedId = item.heroId;
        return true;
      case 'prev':
        if (this.page > 0) this.page -= 1;
        return true;
      case 'next':
        if (this._hasNext) this.page += 1;
        return true;
      default:
        return false;
    }
  }

  _collectGamepadFocusables() {
    const list = [];
    const push = (kind, rect, extra) => {
      if (!rect) return;
      list.push({
        kind,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        ...(extra || {})
      });
    };
    push('close', this._closeRect);
    for (const tab of this._tabs) push('tab', tab, { key: tab.key });
    for (const row of this._rows) push('row', row, { heroId: row.heroId });
    push('prev', this._prevPage);
    push('next', this._nextPage);
    this._focusables = list;
    if (list.length === 0) this._gamepadFocusIndex = -1;
    else if (this._gamepadFocusIndex >= list.length) this._gamepadFocusIndex = list.length - 1;
  }

  _drawGamepadFocus(ctx) {
    if (this._gamepadFocusIndex < 0 || this._gamepadFocusIndex >= this._focusables.length) return;
    const rect = this._focusables[this._gamepadFocusIndex];
    if (!rect) return;
    ctx.save();
    ctx.strokeStyle = '#ffd34d';
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x + 1, rect.y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2));
    ctx.restore();
  }

  _resolveImage(imageId) {
    if (!imageId) return null;
    const image = this.getAssetManager?.()?.getImage?.(imageId);
    return image?.complete && image.naturalWidth > 0 ? image : null;
  }

  _drawPortrait(ctx, entry, x, y, width, height) {
    ctx.fillStyle = '#202b46';
    ctx.fillRect(x, y, width, height);
    const image = this._resolveImage(entry?.portraitImage || entry?.imageId);
    if (image) {
      const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      const drawWidth = image.naturalWidth * scale;
      const drawHeight = image.naturalHeight * scale;
      ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
    } else {
      ctx.fillStyle = GOLD;
      ctx.font = `bold ${Math.round(width * 0.42)}px Microsoft YaHei, Arial`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(entry?.name || '将').charAt(0), x + width / 2, y + height / 2);
    }
    ctx.strokeStyle = 'rgba(201,162,39,.55)';
    ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  }

  render(ctx) {
    if (!this.visible || !ctx) return;
    const all = this.getEntries?.() || [];
    const entries = all.filter(entry => this.group === 'all' || entry.group === this.group);
    const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
    this.page = Math.min(this.page, pageCount - 1);
    this._hasNext = this.page < pageCount - 1;
    const pageEntries = entries.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE);
    const selected = pageEntries.find(entry => entry.heroId === this.selectedId)
      || all.find(entry => entry.heroId === this.selectedId)
      || pageEntries[0]
      || null;

    this._tabs = [];
    this._rows = [];
    this._prevPage = null;
    this._nextPage = null;
    this._focusables = [];

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(this.x, this.y, this.width, this.height, 6);
    ctx.fillStyle = 'rgba(10,16,30,.96)';
    ctx.fill();
    ctx.strokeStyle = '#c49a52';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 16px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL;
    ctx.fillText('武将图鉴', this.x + PADDING, this.y + 20);
    this._closeRect = { x: this.x + this.width - 30, y: this.y + 7, width: 22, height: 22 };
    ctx.fillStyle = 'rgba(120,40,40,.85)';
    ctx.fillRect(this._closeRect.x, this._closeRect.y, 22, 22);
    ctx.fillStyle = '#ffe9e9';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('✕', this._closeRect.x + 11, this._closeRect.y + 12);

    const tabsY = this.y + 38;
    const tabWidth = 64;
    ctx.font = '12px Microsoft YaHei, Arial';
    HERO_HANDBOOK_GROUPS.forEach((group, index) => {
      const rect = { x: this.x + PADDING + index * (tabWidth + 6), y: tabsY, width: tabWidth, height: 25 };
      this._tabs.push({ ...rect, key: group.key });
      const active = this.group === group.key;
      ctx.fillStyle = active ? '#4a3a1d' : '#1b2740';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = active ? GOLD : 'rgba(120,140,180,.25)';
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      ctx.fillStyle = active ? '#f0d27a' : MUTED;
      ctx.textAlign = 'center';
      ctx.fillText(group.label, rect.x + rect.width / 2, rect.y + rect.height / 2);
    });

    const contentY = tabsY + 36;
    const listX = this.x + PADDING;
    const detailX = listX + LIST_WIDTH + 16;
    const detailWidth = this.width - PADDING * 2 - LIST_WIDTH - 16;

    pageEntries.forEach((entry, index) => {
      const rect = { x: listX, y: contentY + index * (ROW_HEIGHT + 5), width: LIST_WIDTH, height: ROW_HEIGHT };
      this._rows.push({ ...rect, heroId: entry.heroId });
      const active = selected?.heroId === entry.heroId;
      ctx.fillStyle = active ? 'rgba(74,58,29,.9)' : 'rgba(35,48,85,.62)';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      if (active) {
        ctx.strokeStyle = GOLD;
        ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      }
      this._drawPortrait(ctx, entry, rect.x + 5, rect.y + 5, 38, 38);
      ctx.textAlign = 'left';
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE;
      ctx.fillText(entry.name, rect.x + 51, rect.y + 17);
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = MUTED;
      ctx.fillText(`${entry.role} · Lv.${entry.level}`, rect.x + 51, rect.y + 34);
    });

    const pageY = this.y + this.height - 30;
    this._prevPage = { x: listX, y: pageY - 12, width: 54, height: 24 };
    this._nextPage = { x: listX + 60, y: pageY - 12, width: 54, height: 24 };
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.fillStyle = this.page > 0 ? LABEL : '#4d566b';
    ctx.fillText('上一页', listX + 27, pageY);
    ctx.fillStyle = this._hasNext ? LABEL : '#4d566b';
    ctx.fillText('下一页', listX + 87, pageY);
    ctx.fillStyle = MUTED;
    ctx.fillText(`${this.page + 1}/${pageCount}`, listX + 145, pageY);

    // 详情区
    ctx.textAlign = 'left';
    if (!selected) {
      ctx.fillStyle = MUTED;
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillText('该分组尚无武将记录。', detailX, contentY + 30);
      this._collectGamepadFocusables();
      this._drawGamepadFocus(ctx);
      ctx.textBaseline = 'alphabetic';
      return;
    }
    this._drawPortrait(ctx, selected, detailX, contentY, 112, 148);
    ctx.font = 'bold 18px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL;
    ctx.fillText(selected.name, detailX + 126, contentY + 18);
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = MUTED;
    const rank = this.getRankLabel?.(selected.rankId) || selected.rankId || '无官职';
    ctx.fillText(`${selected.role} · ${rank} · Lv.${selected.level}`, detailX + 126, contentY + 45);
    const collectionLabels = [];
    if (selected.collection?.recruited) collectionLabels.push('已招降');
    if (selected.collection?.captured) collectionLabels.push('曾俘获');
    if (selected.collection?.ransomed) collectionLabels.push('已赎回');
    if (selected.collection?.released) collectionLabels.push('已释放');
    if (selected.collection?.rescued) collectionLabels.push('已营救');
    if (selected.collection?.executed) collectionLabels.push('已处斩/阵亡');
    ctx.fillStyle = selected.protected ? '#8fd6a1' : '#d6dbe8';
    const statusText = !selected.encountered
      ? '未遭遇：详细六维隐藏'
      : (collectionLabels.length > 0
        ? collectionLabels.join(' · ')
        : (selected.protected ? '剧情保护武将：不可被俘/处斩' : '可被俘获、赎买或招降'));
    ctx.fillText(statusText, detailX + 126, contentY + 70);

    const statX = detailX + 126;
    const statY = contentY + 100;
    Object.entries(STAT_LABELS).forEach(([key, label], index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const x = statX + col * 104;
      const y = statY + row * 22;
      ctx.fillStyle = MUTED;
      ctx.fillText(label, x, y);
      ctx.fillStyle = VALUE;
      ctx.fillText(selected.statsVisible ? String(selected.stats?.[key] ?? 0) : '？', x + 42, y);
    });

    const skillY = contentY + 176;
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL;
    ctx.fillText('技能', detailX, skillY);
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = VALUE;
    const skills = (selected.skillIds || []).map(id => this.getSkillName?.(id) || id);
    ctx.fillText(!selected.encountered
      ? '遭遇后解锁技能情报'
      : (skills.length ? skills.join(' · ') : '无固定技能'), detailX, skillY + 26);

    ctx.fillStyle = MUTED;
    ctx.font = '11px Microsoft YaHei, Arial';
    ctx.fillText('武将属性取自 heroes 定义；装备与战斗面板在角色数据中维护。',
      detailX, this.y + this.height - 34);
    this._collectGamepadFocusables();
    this._drawGamepadFocus(ctx);
    ctx.textBaseline = 'alphabetic';
  }
}

export default HeroHandbookPanel;
