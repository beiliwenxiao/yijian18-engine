/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-18
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

import { UIElement } from './UIElement.js';
import { COMPANION_STANCES } from '../systems/CompanionSquadSystem.js';

/** 亲卫网格列数（每行三个亲卫头像图标） */
const GRID_COLS = 3;
/** 网格左右留白 / 列间距（设计像素） */
const GRID_PADDING = 7;
const GRID_GAP = 6;
/** 统计行高度（军衔/亲卫x/y/士气信息带，设计像素） */
const STATS_HEIGHT = 16;
/** 主将格高度（玩家独占首行，不属于亲卫） */
const PLAYER_CELL_HEIGHT = 64;
/** 名字行高（网格格内） */
const NAME_ROW_HEIGHT = 13;
/** 血条高度（网格格内） */
const HP_BAR_HEIGHT = 4;
/** 命令条高度（五档按钮单排，设计像素） */
const COMMAND_HEIGHT = 26;
/** 倒地闪烁呼吸频率 */
const DOWNED_PULSE_SPEED = 0.12;

const STANCE_BG = '#233055';
const STANCE_BG_ACTIVE = '#4a3a1d';
const STANCE_BG_LOCKED = '#2a2a2a';
const STANCE_TEXT = '#b9c4dd';
const STANCE_TEXT_ACTIVE = '#f0d27a';
const STANCE_TEXT_LOCKED = '#777777';
const GOLD = '#c9a227';

/**
 * 亲卫队面板（合并原「亲卫队操作 HUD」与「亲卫列表」两个面板）：
 * - 命令条：五档指令按钮（跟随/进攻/防守/冲锋/撤退，点击 = system.setStance，PC 1-5 快捷键由
 *   SceneCompanionSquadFlow 接线）；注入 CompanionSquadSystem 时渲染。
 * - 状态行：军衔 + 亲卫 count/capacity + 士气（system 缺席时仅亲卫 count）。
 * - 主将格：玩家独占顶部整行（金色边框区别亲卫），头像 + 名字 + 血条。
 * - 亲卫网格：三列头像格（头像图 + 名字 + 血条），按容量画满（空槽淡格），倒地闪烁/阵亡置灰，
 *   点击成员 = onSelect（背包左区展示亲卫装备）；超出可视行滚动（滚轮/滚动条）。
 *
 * 数据来源：
 * - 名册实体 getCompanionEntities（unitIds → 实体仓库），玩家 getPlayer；
 * - 军团状态 system（CompanionSquadSystem：五档/士气/军衔/容量/成员状态），可选；
 * - 亲卫总数/上限 getCompanionStats（system 缺席场景的兜底口径）；
 * - 选中状态唯一事实源 getSelected/onSelect（BackpackPanel.selectedCompanionEntity）。
 *
 * 可见性由 SceneCompanionSquadFlow 统一驱动（有亲卫或背包打开时显示，手动收起优先）。
 * 观感由面板编辑器「亲卫列表」面板管理（PanelLayout.companionListPanel，
 * applyPanelDefinition 消费 commandBar/stats/playerCell/member-cell/scrollbar/closeButton
 * 六类部件；无定义时走内置默认）。
 */
export class CompanionListPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 20,
      y: options.y || 20,
      width: options.width || 132,
      height: options.height || 520,
      visible: options.visible || false,
      // 弹窗层：与背包（250）同档，略低保证背包浮层（物品菜单）在上
      zIndex: options.zIndex || 249
    });

    this.backgroundColor = options.backgroundColor || 'rgba(0, 0, 0, 0.88)';
    this.borderColor = options.borderColor || '#c49a52';
    this.borderWidth = options.borderWidth || 2;

    /** 名册：unitIds → 实体仓库 */
    this._companionProvider = typeof options.getCompanionEntities === 'function'
      ? options.getCompanionEntities
      : null;
    this._getPlayer = typeof options.getPlayer === 'function' ? options.getPlayer : null;
    /** 军团状态（CompanionSquadSystem：五档/士气/军衔/容量/成员状态）；缺席 = 隐藏命令条 */
    this.system = options.system || null;
    /** 亲卫总数/上限（CompanionSquadSystem 缺席场景的兜底口径） */
    this._getCompanionStats = typeof options.getCompanionStats === 'function'
      ? options.getCompanionStats
      : null;
    /** 选中状态唯一事实源（BackpackPanel.selectedCompanionEntity） */
    this._getSelected = typeof options.getSelected === 'function' ? options.getSelected : null;
    /** 选中回写（scene → backpackPanel.selectCompanion） */
    this._onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;
    /** 资产管理器读取回调（成员头像 avatarImageId → Manifest 懒解析图片） */
    this._getAssetManager = typeof options.getAssetManager === 'function'
      ? options.getAssetManager
      : null;
    /** 关闭按钮回调（场景流借此记录手动收起，自动显示不抢回） */
    this._onClose = typeof options.onClose === 'function' ? options.onClose : null;

    this._player = null;
    this._companions = [];
    this._companionStats = null;
    this._cells = [];
    this._commandButtons = [];
    this._hovered = null;
    /** 关闭按钮 hover（参考背包面板同款） */
    this._closeHovered = false;
    /** 滚动单位 = 网格行（一行三格） */
    this._scroll = 0;
    /** 倒地闪烁呼吸相位 */
    this._pulse = 0;
    /** 面板编辑器定义（PanelLayout.companionListPanel）；null = 内置默认观感 */
    this._panelDefinition = null;
  }

  /**
   * 应用面板编辑器定义（PanelLayout.companionListPanel）。
   * 面板级字段（backgroundColor/borderColor/borderWidth）直接套用外框观感；
   * 外框宽度随定义生效（面板编辑器所见 = 游戏内所得；位置仍由布局流跟随背包驱动），
   * 高度由布局流对齐背包面板（_syncCompanionListHeight），部件按设计坐标等比映射。
   * 部件按 type/id 消费（部件设计坐标 → 实际面板等比映射，配置即游戏内所见）：
   * - commandBar   = 命令条（五档指令按钮行，y/height）
   * - text         = 状态行（「军衔/亲卫 x/y/士气」文本前缀/颜色/字号/位置，y 为面板内绝对坐标）
   * - player-cell  = 主将格（y/height + 配色，金色边框区别亲卫）
   * - member-cell  = 亲卫格（y/宽高/配色，三列网格按此平铺到容量）
   * - scrollbar    = 滚动条（宽/轨道色/滑块色）
   * 部件缺失或无定义时对应项走内置默认。
   * @param {Object|null} def - { width, height, backgroundColor, borderColor, borderWidth, parts[] }
   */
  applyPanelDefinition(def) {
    this._panelDefinition = def && typeof def === 'object' ? def : null;
    if (this._panelDefinition) {
      this.backgroundColor = this._panelDefinition.backgroundColor ?? this.backgroundColor;
      this.borderColor = this._panelDefinition.borderColor ?? this.borderColor;
      this.borderWidth = this._panelDefinition.borderWidth ?? this.borderWidth;
      // 外框宽度跟随面板编辑器定义（三列/多列布局需要更宽面板时所见即所得）
      if (Number(this._panelDefinition.width) > 0) this.width = Number(this._panelDefinition.width);
    }
  }

  /** 设计坐标 → 实际面板的等比映射系数（无设计尺寸时为 1）。 */
  _designScale() {
    const def = this._panelDefinition;
    if (!(Number(def?.width) > 0) || !(Number(def?.height) > 0)) return { scaleX: 1, scaleY: 1 };
    return {
      scaleX: this.width / Number(def.width),
      scaleY: this.height / Number(def.height)
    };
  }

  _findPart(type) {
    const parts = this._panelDefinition?.parts;
    return Array.isArray(parts) ? parts.find(item => item.type === type) || null : null;
  }

  _findPartById(id) {
    const parts = this._panelDefinition?.parts;
    return Array.isArray(parts) ? parts.find(item => item.id === id) || null : null;
  }

  /**
   * 命令条矩形（commandBar 部件 x/y/width/height 优先；无部件时右缘让出关闭按钮）。
   * 坐标为面板绝对系（x/width 已含面板原点）。
   */
  _commandBarRect() {
    const part = this._findPartById('commandBar');
    const { scaleX, scaleY } = this._designScale();
    if (part) {
      return {
        x: this.x + (Number(part.x) || 4) * scaleX,
        y: this.y + (Number(part.y) || 4) * scaleY,
        width: Math.max(40, (Number(part.width) || 182) * scaleX),
        height: Math.max(14, (Number(part.height) || COMMAND_HEIGHT) * scaleY),
        part
      };
    }
    const closeRect = this._closeButtonRect();
    return {
      x: this.x + 4,
      y: this.y + 4,
      width: Math.max(40, this.width - 4 - closeRect.x - closeRect.width - 6),
      height: COMMAND_HEIGHT,
      part: null
    };
  }

  /** 状态行样式（y 为面板内绝对坐标映射）；无定义返回 null = 内置默认。 */
  _statsStyle() {
    const part = this._findPart('text');
    if (!part) return null;
    const { scaleX, scaleY } = this._designScale();
    return {
      text: String(part.text ?? '亲卫'),
      color: part.color || GOLD,
      fontSize: Math.max(8, Math.round((Number(part.fontSize) || 12) * scaleY)),
      fontWeight: part.fontWeight || 'bold',
      x: (Number(part.x) || 8) * scaleX,
      y: (Number(part.y) || 5) * scaleY
    };
  }

  /** 主将格样式（x/y/width/height + 配色）；无定义返回 null = 内置默认。 */
  _playerCellStyle() {
    const part = this._findPart('player-cell');
    if (!part) return null;
    const { scaleX, scaleY } = this._designScale();
    return {
      x: (Number(part.x) || 4) * scaleX,
      y: (Number(part.y) || 4) * scaleY,
      width: Math.max(40, (Number(part.width) || this.width - 8) * scaleX),
      height: Math.max(40, (Number(part.height) || PLAYER_CELL_HEIGHT) * scaleY),
      bgColor: part.bgColor || 'rgba(38, 48, 78, 0.75)',
      borderColor: part.borderColor || '#c49a52',
      selectedBgColor: part.selectedBgColor || 'rgba(74, 58, 29, 0.9)',
      selectedBorderColor: part.selectedBorderColor || '#ffe785'
    };
  }

  /** 主将格矩形（整行；x/y/width/height 可由 player-cell 部件定义，缺省横铺面板）。 */
  _playerCellRect() {
    const style = this._playerCellStyle();
    const statusRect = this._statusRowRect();
    const fallbackY = statusRect.y + statusRect.height + 2 - this.y;
    return {
      x: this.x + (style?.x ?? 4),
      y: this.y + (style?.y ?? fallbackY),
      width: style?.width ?? (this.width - 8),
      height: style?.height || PLAYER_CELL_HEIGHT
    };
  }

  /** 状态行矩形（stats 部件 y/height 优先；缺省紧随命令条）。 */
  _statusRowRect() {
    const part = this._findPart('text');
    const { scaleY } = this._designScale();
    const commandBar = this._commandBarRect();
    if (part) {
      return {
        y: this.y + (Number(part.y) || 5) * scaleY,
        height: Math.max(STATS_HEIGHT, (Number(part.height) || STATS_HEIGHT) * scaleY)
      };
    }
    return { y: commandBar.y + commandBar.height + 2, height: STATS_HEIGHT };
  }

  /** 亲卫格配色；无定义返回 null = 内置默认。 */
  _cellStyle() {
    const part = this._findPart('member-cell');
    if (!part) return null;
    return {
      bgColor: part.bgColor || 'rgba(26, 47, 85, 0.6)',
      borderColor: part.borderColor || 'rgba(196, 154, 82, 0.45)',
      selectedBgColor: part.selectedBgColor || 'rgba(74, 58, 29, 0.9)',
      selectedBorderColor: part.selectedBorderColor || '#ffe785',
      emptyBgColor: part.emptyBgColor || 'rgba(26, 47, 85, 0.45)'
    };
  }

  /** 滚动条样式（x/宽/轨道色/滑块色；x 缺省 = 右缘缺省位）；无定义返回 null = 内置默认。 */
  _scrollbarStyle() {
    const part = this._findPart('scrollbar');
    if (!part) return null;
    const { scaleX, scaleY } = this._designScale();
    return {
      x: Number.isFinite(Number(part.x)) ? (Number(part.x) || 0) * scaleX : null,
      width: Math.max(3, Math.round((Number(part.width) || 5) * scaleY)),
      trackColor: part.trackColor || 'rgba(26, 47, 85, 0.6)',
      thumbColor: part.thumbColor || 'rgba(201, 162, 39, 0.55)'
    };
  }

  /**
   * 关闭按钮矩形（相对面板；closeButton 部件优先，缺省右上角缺省位）。
   * 参考 BackpackPanel 同款（PanelLayout closeButton 部件 / 右上角缺省）。
   */
  _closeButtonRect() {
    const part = this._findPartById('closeButton');
    const { scaleX, scaleY } = this._designScale();
    if (part) {
      return {
        x: (Number(part.x) || 0) * scaleX,
        y: (Number(part.y) || 0) * scaleY,
        width: Math.max(14, (Number(part.width) || 22) * scaleX),
        height: Math.max(14, (Number(part.height) || 22) * scaleY),
        part
      };
    }
    return { x: this.width - 28, y: 5, width: 22, height: 22, part: null };
  }

  /** 关闭按钮命中检测（面板绝对坐标）。 */
  _isCloseButtonHit(x, y) {
    const rect = this._closeButtonRect();
    const px = this.x + rect.x;
    const py = this.y + rect.y;
    return x >= px && x <= px + rect.width && y >= py && y <= py + rect.height;
  }

  /** 关闭按钮绘制（参考背包面板：红底 ✕，hover 高亮；文本/配色随 closeButton 部件）。 */
  _drawCloseButton(ctx) {
    const rect = this._closeButtonRect();
    const part = rect.part || {};
    const px = this.x + rect.x;
    const py = this.y + rect.y;
    ctx.save();
    ctx.fillStyle = this._closeHovered === true
      ? 'rgba(200, 62, 52, 0.95)'
      : String(part.bgColor || 'rgba(120, 40, 40, 0.85)');
    ctx.beginPath();
    ctx.roundRect(px, py, rect.width, rect.height, 4);
    ctx.fill();
    ctx.strokeStyle = String(part.borderColor || 'rgba(196, 154, 82, 0.8)');
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = String(part.color || '#ffe9e9');
    ctx.font = `bold ${Math.max(10, Math.round((Number(part.fontSize) || 12) * this._designScale().scaleY))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(part.text || '✕'), px + rect.width / 2, py + rect.height / 2 + 1);
    ctx.restore();
  }

  /** 跟随背包面板定位：贴在背包左侧，留 6px 间距；左缘不足时夹到 4px。 */
  followPanel(panel) {
    if (!panel) return;
    this.height = panel.height;
    this.y = panel.y;
    this.x = Math.max(4, Math.round(panel.x - this.width - 6));
  }

  update() {
    if (!this.visible) return;
    this._refreshEntries();
    // 选中的亲卫已离队/被清理 → 回写 null（回主将展示）
    const selected = this._readSelected();
    if (selected && !this._companions.some(entity => entity === selected)) {
      this._onSelect?.(null);
    }
    this._clampScroll();
  }

  /** 容量（system 口径优先，缺席回退 getCompanionStats/名册长度）。 */
  _capacity() {
    if (this.system?.getCapacity) return Math.max(0, this.system.getCapacity());
    const stats = this._companionStats;
    if (stats?.capacity != null) return Math.max(0, Number(stats.capacity) || 0);
    return this._companions.length;
  }

  /** 军团快照（system 缺席返回 null）。 */
  _snapshot() {
    return this.system?.getSnapshot?.() || null;
  }

  render(ctx) {
    if (!this.visible) return;
    this._pulse += DOWNED_PULSE_SPEED;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(this.x, this.y, this.width, this.height, 6);
    ctx.fillStyle = this.backgroundColor;
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.stroke();
    ctx.restore();

    const snapshot = this._snapshot();
    const cellStyle = this._cellStyle();
    const playerStyle = this._playerCellStyle();
    const statsStyle = this._statsStyle();
    const scrollbarStyle = this._scrollbarStyle();
    const playerRect = this._playerCellRect();
    const gridTop = this._gridTop();
    const maxScroll = this._maxScroll();
    const visibleRows = this._visibleRows();
    const startRow = Math.min(this._scroll, maxScroll);
    const capacity = this._capacity();
    this._cells = [];

    // 命令条：五档指令（注入 CompanionSquadSystem 时渲染；点击 = setStance）
    if (this.system) {
      this._drawCommandBar(ctx, snapshot);
    }

    // 状态行：军衔 + 亲卫 count/capacity（左）· 士气（右）；system 缺席时仅亲卫 count
    const prefix = statsStyle?.text ?? '亲卫';
    const count = snapshot?.memberCount ?? this._companionStats?.count ?? this._companions.length;
    const capacityValue = snapshot?.capacity ?? this._companionStats?.capacity ?? capacity;
    const statusText = capacityValue != null
      ? `${prefix} ${count}/${capacityValue}`
      : `${prefix} ${count}`;
    const statusRect = this._statusRowRect();
    const statusCenterY = statusRect.y + statusRect.height / 2 + 0.5;
    ctx.font = `bold ${statsStyle?.fontSize || 12}px Arial`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f0d27a';
    const rankLabel = String(snapshot?.rankLabel || '');
    ctx.fillText(rankLabel, this.x + (statsStyle?.x ?? 8), statusCenterY);
    const rankWidth = rankLabel ? ctx.measureText(rankLabel).width + 8 : 0;
    ctx.fillStyle = statsStyle?.color || GOLD;
    ctx.fillText(statusText, this.x + (statsStyle?.x ?? 8) + rankWidth, statusCenterY);
    if (snapshot) {
      ctx.textAlign = 'right';
      ctx.fillStyle = snapshot.moraleLocked ? '#e0a53c' : '#9aa7c2';
      ctx.fillText(`士气 ${Math.round(snapshot.morale)}`, this.x + this.width - 8, statusCenterY);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 主将格（玩家独占，不属于亲卫）
    if (this._player) {
      this._drawPlayerCell(ctx, playerRect, playerStyle);
      this._cells.push({
        entity: this._player,
        isPlayer: true,
        x: playerRect.x,
        y: playerRect.y,
        width: playerRect.width,
        height: playerRect.height
      });
    }

    // 亲卫两列头像网格（按容量画满：空槽淡格；滚动窗口）
    const grid = this._gridMetrics();
    const members = snapshot?.members || [];
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.x + 2, gridTop, this.width - 4, this.height - (gridTop - this.y) - 2);
    ctx.clip();
    for (let row = 0; row < visibleRows; row += 1) {
      for (let col = 0; col < GRID_COLS; col += 1) {
        const index = (startRow + row) * GRID_COLS + col;
        if (index >= capacity) break;
        const entity = this._companions[index] || null;
        const memberState = members[index] || null;
        const cell = {
          entity,
          isPlayer: false,
          x: grid.startX + col * (grid.cellWidth + GRID_GAP),
          y: gridTop + row * grid.rowHeight + 2,
          width: grid.cellWidth,
          height: grid.cellHeight
        };
        if (entity) this._cells.push(cell);
        this._drawGridCell(ctx, cell, cellStyle, memberState);
      }
    }

    // 滚动条（右缘窄轨，位置/宽度/配色可由面板编辑器定义）
    if (maxScroll > 0) {
      const trackWidth = scrollbarStyle?.width || 5;
      const trackX = scrollbarStyle?.x != null
        ? this.x + scrollbarStyle.x
        : this.x + this.width - trackWidth - 2;
      const trackY = gridTop;
      const trackH = Math.max(0, this.height - (gridTop - this.y) - 2);
      ctx.fillStyle = scrollbarStyle?.trackColor || 'rgba(26, 47, 85, 0.6)';
      ctx.fillRect(trackX, trackY, trackWidth, trackH);
      const thumbHeight = Math.max(14, trackH * (visibleRows / (visibleRows + maxScroll)));
      const thumbY = trackY + (trackH - thumbHeight) * (startRow / maxScroll);
      ctx.fillStyle = scrollbarStyle?.thumbColor || 'rgba(201, 162, 39, 0.55)';
      ctx.fillRect(trackX, thumbY, trackWidth, thumbHeight);
    }
    ctx.restore();

    // 关闭按钮（参考背包面板：右上角红底 ✕，clip 外绘制）
    this._drawCloseButton(ctx);
  }

  /** 命令条：五档指令按钮（在 commandBar 部件矩形内均分；记录命中矩形供点击测试）。 */
  _drawCommandBar(ctx, snapshot) {
    const bar = this._commandBarRect();
    const buttons = COMPANION_STANCES;
    const gap = 3;
    const buttonWidth = (bar.width - gap * (buttons.length - 1)) / buttons.length;
    this._commandButtons = [];
    ctx.font = '11px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    buttons.forEach((stance, index) => {
      const active = snapshot?.stance === stance.key;
      const locked = this.system.isStanceLocked?.(stance.key) === true;
      const x = bar.x + index * (buttonWidth + gap);
      const y = bar.y;
      const width = Math.floor(buttonWidth);
      const height = bar.height;
      this._commandButtons.push({ key: stance.key, x, y, width, height });
      ctx.fillStyle = locked
        ? STANCE_BG_LOCKED
        : (active ? STANCE_BG_ACTIVE : String(bar.part?.bgColor || STANCE_BG));
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, 4);
      ctx.fill();
      if (active) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = locked ? STANCE_TEXT_LOCKED : (active ? STANCE_TEXT_ACTIVE : STANCE_TEXT);
      ctx.fillText(stance.label, x + width / 2, y + height / 2 + 0.5);
    });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  handleMouseMove(x, y) {
    if (!this.visible) return;
    this._closeHovered = this._isCloseButtonHit(x, y);
    this._hovered = this.containsPoint(x, y)
      ? this._cells.find(entry =>
          x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height
        )?.entity || null
      : null;
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    // 关闭按钮优先（参考背包面板：点 ✕ 收起面板，回调记录手动收起）
    if (this._isCloseButtonHit(x, y)) {
      this.visible = false;
      this._onClose?.();
      return true;
    }
    // 命令条优先：五档指令点击 = setStance
    for (const command of this._commandButtons) {
      if (x >= command.x && x <= command.x + command.width
        && y >= command.y && y <= command.y + command.height) {
        this.system?.setStance?.(command.key);
        return true;
      }
    }
    const cell = this._cells.find(entry =>
      x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height);
    if (cell) this._onSelect?.(cell.entity);
    return true;
  }

  /** 滚轮滚动亲卫网格（调用方保证指针在面板内）。返回是否消费。 */
  handleWheel(deltaY) {
    if (this.visible === false) return false;
    return this._scrollBy(Number(deltaY) > 0 ? 1 : -1);
  }

  /**
   * 模态输入（背包打开期间由场景协调器转发）：滚轮滚动成员列表 + 点击选中/指令。
   * 返回是否消费了本帧输入；未消费时背包面板继续处理。
   */
  handleInput({ inputManager = null } = {}) {
    if (!this.visible || !inputManager) return false;
    let consumed = false;
    if (this._maxScroll() > 0) {
      const pointer = inputManager.getMousePosition?.();
      if (pointer && this.containsPoint(pointer.x, pointer.y)) {
        const wheel = inputManager.consumeWheelDelta?.();
        if (wheel?.y) {
          this._scrollBy(wheel.y > 0 ? 1 : -1);
          consumed = true;
        }
      }
    }
    if (inputManager.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      const point = inputManager.getMousePosition?.() || { x: 0, y: 0 };
      if (this.handleMouseClick(point.x, point.y)) {
        inputManager.markMouseClickHandled?.();
        consumed = true;
      }
    }
    return consumed;
  }

  _readSelected() {
    const selected = this._getSelected?.() || null;
    const player = this._getPlayer?.() || null;
    return selected && selected !== player ? selected : null;
  }

  /** 刷新成员数据（主将独立 + 亲卫名册 + 总数/上限）。 */
  _refreshEntries() {
    let entities = [];
    try {
      entities = this._companionProvider?.() || [];
    } catch (error) {
      entities = [];
    }
    const player = this._getPlayer?.() || null;
    this._player = player;
    this._companions = entities.filter(entity => entity && entity !== player);
    try {
      this._companionStats = this._getCompanionStats?.() || null;
    } catch (error) {
      this._companionStats = null;
    }
  }

  // ---- 布局度量 ----

  /** 亲卫网格顶部 y（member-cell 部件 y 为绝对坐标；缺省=主将格底+2）。 */
  _gridTop() {
    const part = this._findPart('member-cell');
    if (part) {
      const { scaleY } = this._designScale();
      return this.y + (Number(part.y) || 92) * scaleY;
    }
    const playerRect = this._playerCellRect();
    return playerRect.y + playerRect.height + 2;
  }

  /**
   * 亲卫网格度量：格宽/格高/行高/起始 x。
   * 定义了 member-cell 部件时按部件尺寸映射（配置即游戏内所见）；
   * 否则按面板宽度三列推导（右缘留出滚动条窄轨）。
   */
  _gridMetrics() {
    const part = this._findPart('member-cell');
    if (part) {
      const { scaleX, scaleY } = this._designScale();
      const cellWidth = Math.max(24, Math.round((Number(part.width) || 56) * scaleX));
      const cellHeight = Math.max(40, Math.round((Number(part.height) || 81) * scaleY));
      return {
        cellWidth,
        cellHeight,
        rowHeight: cellHeight + GRID_GAP,
        startX: this.x + (Number(part.x) || GRID_PADDING) * scaleX
      };
    }
    const cellWidth = Math.floor((this.width - GRID_PADDING * 2 - GRID_GAP * (GRID_COLS - 1)) / GRID_COLS);
    const cellHeight = cellWidth + NAME_ROW_HEIGHT + HP_BAR_HEIGHT + 8;
    return {
      cellWidth,
      cellHeight,
      rowHeight: cellHeight + GRID_GAP,
      startX: this.x + GRID_PADDING
    };
  }

  /** 主将格 + 状态行之下的网格可视行数。 */
  _visibleRows() {
    const available = this.height - (this._gridTop() - this.y) - 2;
    return Math.max(1, Math.floor(available / this._gridMetrics().rowHeight));
  }

  /** 总行数 = ceil(容量 / 列数)（容量槽全展示，成员不满画淡格）。 */
  _totalRows() {
    return Math.max(1, Math.ceil(this._capacity() / GRID_COLS));
  }

  _maxScroll() {
    return Math.max(0, this._totalRows() - this._visibleRows());
  }

  _clampScroll() {
    this._scroll = Math.max(0, Math.min(this._maxScroll(), Math.floor(Number(this._scroll) || 0)));
  }

  /** 滚动亲卫网格（正=向下，单位=行）；返回是否发生滚动。 */
  _scrollBy(delta) {
    const before = this._scroll;
    this._scroll = Math.max(0, Math.min(this._maxScroll(), before + Math.sign(Number(delta) || 0)));
    return this._scroll !== before;
  }

  /** 实体头像解析：avatarImageId → AssetManager 懒加载（未就绪返回 null，下帧自然显示）。 */
  _resolveAvatarImage(entity) {
    const imageId = String(entity?.avatarImageId || '').trim();
    if (!imageId) return null;
    const assetManager = this._getAssetManager?.() || null;
    if (!assetManager?.getImage) return null;
    const img = assetManager.getImage(imageId);
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** 头像绘制（cover 裁剪居中；无图回退名字首字，阵亡置灰）。 */
  _drawAvatar(ctx, entity, label, x, y, size, dead) {
    ctx.fillStyle = dead ? '#3a3a3a' : '#233055';
    ctx.fillRect(x, y, size, size);
    const avatarImage = this._resolveAvatarImage(entity);
    if (avatarImage) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, size, size);
      ctx.clip();
      if (dead) ctx.globalAlpha *= 0.4;
      const scale = Math.max(size / avatarImage.naturalWidth, size / avatarImage.naturalHeight);
      const drawWidth = avatarImage.naturalWidth * scale;
      const drawHeight = avatarImage.naturalHeight * scale;
      ctx.drawImage(
        avatarImage,
        x + (size - drawWidth) / 2,
        y + (size - drawHeight) / 2,
        drawWidth, drawHeight
      );
      ctx.restore();
    } else {
      ctx.fillStyle = dead ? '#888888' : '#ffd166';
      ctx.font = `bold ${Math.max(10, Math.round(size * 0.5))}px Arial`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label.charAt(0), x + size / 2, y + size / 2);
    }
  }

  /** 血条绘制（格内底部）。 */
  _drawHpBar(ctx, stats, x, y, width, height, dead) {
    const hpRatio = stats && Number(stats.maxHp) > 0
      ? Math.max(0, Math.min(1, Number(stats.hp) / Number(stats.maxHp)))
      : 1;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = dead
      ? '#666666'
      : hpRatio > 0.5 ? '#4caf50' : hpRatio > 0.25 ? '#ffb300' : '#e53935';
    ctx.fillRect(x, y, Math.max(0, width * hpRatio), height);
  }

  /**
   * 主将格（玩家独占顶部整行）：金色边框区别亲卫，横排头像 + 名字 + 血条。
   * 配色可由面板编辑器 player-cell 部件定义（与亲卫格 member-cell 分开管理）。
   */
  _drawPlayerCell(ctx, rect, playerStyle = null) {
    const stats = this._player?.getComponent?.('stats') || null;
    const selected = this._readSelected() == null;
    const hovered = this._hovered === this._player;

    ctx.fillStyle = selected
      ? (playerStyle?.selectedBgColor || 'rgba(74, 58, 29, 0.9)')
      : hovered ? 'rgba(35, 48, 85, 0.9)' : (playerStyle?.bgColor || 'rgba(38, 48, 78, 0.75)');
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 5);
    ctx.fill();
    ctx.strokeStyle = selected
      ? (playerStyle?.selectedBorderColor || '#ffe785')
      : (playerStyle?.borderColor || '#c49a52');
    ctx.lineWidth = selected ? 2 : 1.5;
    ctx.stroke();

    // 头像 + 名字（主将）+ 血条
    const dead = this._player?.isDead === true || this._player?.isDowned === true;
    const avatarSize = rect.height - 12;
    this._drawAvatar(ctx, this._player, '主将', rect.x + 6, rect.y + 6, avatarSize, dead);
    ctx.fillStyle = dead ? '#777777' : '#ffe9b8';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('主将', rect.x + avatarSize + 14, rect.y + 9);
    this._drawHpBar(ctx, stats, rect.x + avatarSize + 14, rect.y + rect.height - 16,
      Math.max(8, rect.width - avatarSize - 26), HP_BAR_HEIGHT, dead);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  /**
   * 亲卫格（三列头像图标）：上头像方块、下名字、底部血条；军团状态合并
   * （倒地闪烁/阵亡置灰来自 CompanionSquadSystem 快照），空容量槽画淡格。
   */
  _drawGridCell(ctx, cell, cellStyle = null, memberState = null) {
    const stats = cell.entity?.getComponent?.('stats') || null;
    const nameComponent = cell.entity?.getComponent?.('name');
    const rawName = nameComponent?.name || nameComponent?.displayName || cell.entity?.name || '';
    const label = String(rawName).trim() || '亲卫';
    const selected = cell.entity ? this._readSelected() === cell.entity : false;
    const hovered = this._hovered === cell.entity;
    // 军团状态优先（倒地/阵亡），实体字段兜底
    const state = memberState?.state
      || (cell.entity?.isDead === true ? 'dead'
        : cell.entity?.isDowned === true ? 'downed' : 'active');
    const dead = state === 'dead';
    const downed = state === 'downed';

    if (!cell.entity) {
      // 空容量槽：淡格（军团补位语义）
      ctx.fillStyle = cellStyle?.emptyBgColor || 'rgba(26, 47, 85, 0.45)';
      ctx.beginPath();
      ctx.roundRect(cell.x, cell.y, cell.width, cell.height, 4);
      ctx.fill();
      ctx.strokeStyle = cellStyle?.borderColor || 'rgba(196, 154, 82, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      return;
    }

    ctx.fillStyle = selected
      ? (cellStyle?.selectedBgColor || 'rgba(74, 58, 29, 0.9)')
      : hovered ? 'rgba(35, 48, 85, 0.9)' : (cellStyle?.bgColor || 'rgba(26, 47, 85, 0.6)');
    ctx.beginPath();
    ctx.roundRect(cell.x, cell.y, cell.width, cell.height, 4);
    ctx.fill();
    ctx.strokeStyle = selected
      ? (cellStyle?.selectedBorderColor || '#ffe785')
      : (cellStyle?.borderColor || 'rgba(196, 154, 82, 0.45)');
    ctx.lineWidth = selected ? 2 : 1;
    ctx.stroke();

    // 头像方块（内容库 avatar 图，首字兜底）
    const avatarSize = cell.width - 4;
    this._drawAvatar(ctx, cell.entity, label, cell.x + 2, cell.y + 2, avatarSize, dead);

    // 名字（居中单行截断）
    ctx.fillStyle = dead ? '#777777' : '#e8eef7';
    ctx.font = '11px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(label.slice(0, 4), cell.x + cell.width / 2, cell.y + avatarSize + 4);

    // 底部血条（军团快照 hpRatio 优先：快照给比例值时以 hp/1 表达）
    const memberStats = Number.isFinite(Number(memberState?.hpRatio))
      ? { hp: Number(memberState.hpRatio), maxHp: 1 }
      : stats;
    this._drawHpBar(ctx, memberStats, cell.x + 2, cell.y + cell.height - HP_BAR_HEIGHT - 2,
      cell.width - 4, HP_BAR_HEIGHT, dead);

    // 倒地闪烁（红罩呼吸，与原操作 HUD 同款）
    if (downed) {
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.35 * Math.abs(Math.sin(this._pulse * 2));
      ctx.fillStyle = '#ff6b5a';
      ctx.beginPath();
      ctx.roundRect(cell.x, cell.y, cell.width, cell.height, 4);
      ctx.fill();
      ctx.restore();
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

export default CompanionListPanel;
