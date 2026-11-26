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

/** 亲卫网格默认列数（member-cell.columns 未配置时每行三个头像图标） */
const GRID_COLS = 3;
/** 每行亲卫数可选范围（面板编辑器下拉 1~10） */
const GRID_COLS_MIN = 1;
const GRID_COLS_MAX = 10;
/** 网格左右留白 / 列间距（设计像素） */
const GRID_PADDING = 7;
const GRID_GAP = 6;
/** 列数增多放不下时的格宽/格高下限（极端配置仍可看出列数） */
const GRID_CELL_MIN_WIDTH = 12;
const GRID_CELL_MIN_HEIGHT = 40;
/** 统计行高度（军衔/亲卫x/y/士气信息带，设计像素） */
const STATS_HEIGHT = 16;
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
 * - 亲卫网格：每行 N 个头像格（member-cell.columns 1~10，头像图 + 名字 + 血条），按容量画满（空槽淡格），倒地闪烁/阵亡置灰，
 *   点击成员 = onSelect（背包左区展示亲卫装备）；超出可视行滚动（滚轮/滚动条）。
 *   主将不进列表（2026-11-21 移除主将格：主将状态由玩家 HUD/背包承载；点空白 = 取消选中）。
 *
 * 数据来源：
 * - 名册实体 getCompanionEntities（unitIds → 实体仓库），玩家 getPlayer（用于过滤主将，不展示）；
 * - 军团状态 system（CompanionSquadSystem：五档/士气/军衔/容量/成员状态），可选；
 * - 亲卫总数/上限 getCompanionStats（system 缺席场景的兜底口径）；
 * - 选中状态唯一事实源 getSelected/onSelect（BackpackPanel.selectedCompanionEntity）。
 *
 * 可见性由 SceneCompanionSquadFlow 统一驱动（有亲卫时显示 / 亲卫队按钮手动开关；与背包解绑）。
 * 观感由面板编辑器「亲卫列表」面板管理（PanelLayout.companionListPanel，
 * applyPanelDefinition 消费 commandBar/stats/member-cell/scrollbar/closeButton 部件；
 * 无定义时走内置默认）。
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
    /** 军团摘要行（setArmySummary 注入）：() => {name,count,capacity,stateText}|null + 点击回调 */
    this._armySummaryProvider = null;
    this._onArmySummaryClick = null;
    this._armyRowHovered = false;
    /** 军团摘要缓存（render 每帧算一次；点击/hover 判定读缓存，避免 provider 重复调用） */
    this._lastArmySummary = null;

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
   * - commandBar   = 命令条（五档指令按钮行，x/y/width/height + 底色）
   * - text         = 状态行（「军衔/亲卫 x/y/士气」文本前缀/颜色/字号/位置，y 为面板内绝对坐标）
   * - member-cell  = 亲卫格（x/y/宽高/配色 + columns 每行亲卫数 1~10，网格按此平铺到容量）
   * - scrollbar    = 滚动条（x/宽/轨道色/滑块色）
   * - closeButton  = 关闭按钮（参考背包面板同款）
   * 部件缺失或无定义时对应项走内置默认。
   * @param {Object|null} def - { width, height, backgroundColor, borderColor, borderWidth, parts[] }
   */
  applyPanelDefinition(def) {
    this._panelDefinition = def && typeof def === 'object' ? def : null;
    if (this._panelDefinition) {
      this.backgroundColor = this._panelDefinition.backgroundColor ?? this.backgroundColor;
      this.borderColor = this._panelDefinition.borderColor ?? this.borderColor;
      this.borderWidth = this._panelDefinition.borderWidth ?? this.borderWidth;
      // 外框宽度跟随面板编辑器定义（多列布局需要更宽面板时所见即所得）
      if (Number(this._panelDefinition.width) > 0) this.width = Number(this._panelDefinition.width);
    }
  }

  /**
   * 设计坐标 → 实际内容框的等比映射（与背包同规则：取最小比例 + 居中留白）。
   * 外框来自 UI 编辑器百分比；窗口/画布比例与外框比例不一致时只等比缩放，不横向/纵向压缩。
   * @returns {{scale:number, offsetX:number, offsetY:number, width:number, height:number}}
   */
  _panelFrame() {
    const def = this._panelDefinition;
    const designWidth = Number(def?.width);
    const designHeight = Number(def?.height);
    if (!(designWidth > 0) || !(designHeight > 0)) {
      return { scale: 1, offsetX: 0, offsetY: 0, width: this.width, height: this.height };
    }
    const scale = Math.min(this.width / designWidth, this.height / designHeight) || 1;
    const width = Math.round(designWidth * scale);
    const height = Math.round(designHeight * scale);
    return {
      scale,
      offsetX: Math.round((this.width - width) / 2),
      offsetY: Math.round((this.height - height) / 2),
      width,
      height
    };
  }

  /** 命中判定按内容框（等比缩放后的实际面板），外框多出的居中留白不算面板。 */
  containsPoint(x, y) {
    const frame = this._panelFrame();
    const fx = this.x + frame.offsetX;
    const fy = this.y + frame.offsetY;
    return x >= fx && x <= fx + frame.width && y >= fy && y <= fy + frame.height;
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
    const frame = this._panelFrame();
    if (part) {
      return {
        x: this.x + frame.offsetX + (Number(part.x) || 4) * frame.scale,
        y: this.y + frame.offsetY + (Number(part.y) || 4) * frame.scale,
        width: Math.max(40, (Number(part.width) || 182) * frame.scale),
        height: Math.max(14, (Number(part.height) || COMMAND_HEIGHT) * frame.scale),
        part
      };
    }
    const closeRect = this._closeButtonRect();
    return {
      x: this.x + frame.offsetX + 4,
      y: this.y + frame.offsetY + 4,
      width: Math.max(40, frame.width - 8 - closeRect.width - 6),
      height: Math.max(14, COMMAND_HEIGHT * frame.scale),
      part: null
    };
  }

  /** 状态行样式（x/y 为面板内绝对坐标映射）；无定义返回 null = 内置默认。 */
  _statsStyle() {
    const part = this._findPart('text');
    if (!part) return null;
    const frame = this._panelFrame();
    return {
      text: String(part.text ?? '亲卫'),
      color: part.color || GOLD,
      fontSize: Math.max(8, Math.round((Number(part.fontSize) || 12) * frame.scale)),
      fontWeight: part.fontWeight || 'bold',
      x: frame.offsetX + (Number(part.x) || 8) * frame.scale,
      y: frame.offsetY + (Number(part.y) || 5) * frame.scale
    };
  }

  /** 主将格已移除（2026-11-21：亲卫列表只列亲卫，主将状态由玩家 HUD/背包承载）。 */

  /** 状态行矩形（stats 部件 y/height 优先；缺省紧随命令条）。 */
  _statusRowRect() {
    const part = this._findPart('text');
    const frame = this._panelFrame();
    const commandBar = this._commandBarRect();
    if (part) {
      return {
        y: this.y + frame.offsetY + (Number(part.y) || 5) * frame.scale,
        height: Math.max(STATS_HEIGHT, (Number(part.height) || STATS_HEIGHT) * frame.scale)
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
    const frame = this._panelFrame();
    return {
      x: Number.isFinite(Number(part.x)) ? frame.offsetX + (Number(part.x) || 0) * frame.scale : null,
      width: Math.max(3, Math.round((Number(part.width) || 5) * frame.scale)),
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
    const frame = this._panelFrame();
    if (part) {
      return {
        x: frame.offsetX + (Number(part.x) || 0) * frame.scale,
        y: frame.offsetY + (Number(part.y) || 0) * frame.scale,
        width: Math.max(14, (Number(part.width) || 22) * frame.scale),
        height: Math.max(14, (Number(part.height) || 22) * frame.scale),
        part
      };
    }
    return {
      x: frame.offsetX + frame.width - 28,
      y: frame.offsetY + 5,
      width: 22,
      height: 22,
      part: null
    };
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
    ctx.font = `bold ${Math.max(10, Math.round((Number(part.fontSize) || 12) * this._panelFrame().scale))}px Arial`;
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

  /**
   * 注入军团摘要行（场景装配期调用一次）：provider 返回
   * {name, count, capacity, stateText} | null——null/未注入时整行不渲染。
   * 点击行 = onArmySummaryClick（打开军团详情面板）。
   */
  setArmySummary(provider, onArmySummaryClick) {
    this._armySummaryProvider = typeof provider === 'function' ? provider : null;
    this._onArmySummaryClick = typeof onArmySummaryClick === 'function' ? onArmySummaryClick : null;
    if (!this._armySummaryProvider) this._armyRowHovered = false;
  }

  /** 军团摘要快照（provider 缺席/返回 null = 无军团行）。 */
  _armySummary() {
    try {
      return this._armySummaryProvider?.() || null;
    } catch (error) {
      return null;
    }
  }

  /** 军团摘要行矩形（状态行之下、亲卫网格之上；读 render 缓存，无摘要行时返回 null）。 */
  _armyRowRect() {
    if (!this._armySummaryProvider || !this._lastArmySummary) return null;
    const statusRect = this._statusRowRect();
    return { y: statusRect.y + statusRect.height + 2, height: STATS_HEIGHT };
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
    this._lastArmySummary = this._armySummary();

    // 外框画在等比内容框上（与背包一致）：外框比例与面板设计不一致时居中留白，内容不压缩
    const frame = this._panelFrame();
    const frameX = this.x + frame.offsetX;
    const frameY = this.y + frame.offsetY;
    const frameBottom = frameY + frame.height;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(frameX, frameY, frame.width, frame.height, 6);
    ctx.fillStyle = this.backgroundColor;
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.stroke();
    ctx.restore();

    const snapshot = this._snapshot();
    const cellStyle = this._cellStyle();
    const statsStyle = this._statsStyle();
    const scrollbarStyle = this._scrollbarStyle();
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
    const statsX = this.x + (statsStyle?.x ?? (frame.offsetX + 8));
    const statsFontSize = statsStyle?.fontSize || Math.max(8, Math.round(12 * frame.scale));
    ctx.font = `bold ${statsFontSize}px Arial`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f0d27a';
    const rankLabel = String(snapshot?.rankLabel || '');
    ctx.fillText(rankLabel, statsX, statusCenterY);
    const rankWidth = rankLabel ? ctx.measureText(rankLabel).width + 8 : 0;
    ctx.fillStyle = statsStyle?.color || GOLD;
    ctx.fillText(statusText, statsX + rankWidth, statusCenterY);
    if (snapshot) {
      ctx.textAlign = 'right';
      ctx.fillStyle = snapshot.moraleLocked ? '#e0a53c' : '#9aa7c2';
      ctx.fillText(`士气 ${Math.round(snapshot.morale)}`, frameX + frame.width - 8, statusCenterY);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 军团摘要行（状态行之下、网格之上）：编制部队一览 + 点击打开军团详情面板
    const armyRowRect = this._armyRowRect();
    const armySummary = armyRowRect ? this._lastArmySummary : null;
    if (armyRowRect && armySummary) {
      const rowX = frameX + 3;
      const rowY = armyRowRect.y;
      const rowWidth = frame.width - 6;
      ctx.fillStyle = this._armyRowHovered ? 'rgba(74, 58, 29, 0.75)' : 'rgba(26, 47, 85, 0.55)';
      ctx.beginPath();
      ctx.roundRect(rowX, rowY, rowWidth, armyRowRect.height, 3);
      ctx.fill();
      ctx.strokeStyle = this._armyRowHovered ? 'rgba(255, 231, 133, 0.8)' : 'rgba(196, 154, 82, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `bold ${Math.max(8, Math.round(11 * frame.scale))}px Arial`;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f0d27a';
      ctx.fillText('⚑', rowX + 4, rowY + armyRowRect.height / 2 + 0.5);
      const flagWidth = ctx.measureText('⚑').width + 3;
      ctx.fillStyle = '#e8eef7';
      const countText = ` ${armySummary.name || '军团'} ${armySummary.count ?? 0}/${armySummary.capacity ?? 0}`;
      ctx.fillText(countText, rowX + 4 + flagWidth, rowY + armyRowRect.height / 2 + 0.5,
        rowWidth - flagWidth - 10 - (armySummary.stateText ? 40 : 0));
      if (armySummary.stateText) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#8fd6a1';
        ctx.fillText(String(armySummary.stateText).slice(0, 4), rowX + rowWidth - 4, rowY + armyRowRect.height / 2 + 0.5);
        ctx.textAlign = 'left';
      }
      ctx.textBaseline = 'alphabetic';
    }

    // 亲卫头像网格（每行 columns 个，按容量画满：空槽淡格；滚动窗口）——主将不进列表
    const grid = this._gridMetrics();
    const columns = grid.columns;
    const members = snapshot?.members || [];
    ctx.save();
    ctx.beginPath();
    ctx.rect(frameX + 2, gridTop, frame.width - 4, frameBottom - gridTop - 2);
    ctx.clip();
    for (let row = 0; row < visibleRows; row += 1) {
      for (let col = 0; col < columns; col += 1) {
        const index = (startRow + row) * columns + col;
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
        : frameX + frame.width - trackWidth - 2;
      const trackY = gridTop;
      const trackH = Math.max(0, frameBottom - gridTop - 2);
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
    // 字号随等比内容框缩放（缩小时不挤成一团）
    ctx.font = `${Math.max(8, Math.round(11 * this._panelFrame().scale))}px Arial`;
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
    const armyRowRect = this._armyRowRect();
    this._armyRowHovered = Boolean(armyRowRect && x >= this.x + 3
      && x <= this.x + this._panelFrame().width - 3
      && y >= armyRowRect.y && y <= armyRowRect.y + armyRowRect.height);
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
    // 军团摘要行：点击打开军团详情面板（场景接线回调）
    const armyRowRect = this._armyRowRect();
    if (armyRowRect && x >= this.x + 3 && x <= this.x + this._panelFrame().width - 3
      && y >= armyRowRect.y && y <= armyRowRect.y + armyRowRect.height) {
      this._onArmySummaryClick?.();
      return true;
    }
    const cell = this._cells.find(entry =>
      x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height);
    // 点空白/空槽 = 取消选中（主将格已移除，这里是唯一的取消选中入口）
    this._onSelect?.(cell ? cell.entity : null);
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

  /** 亲卫网格顶部 y（member-cell 部件 y 为绝对坐标；缺省=状态行（或军团摘要行）下 4px）。 */
  _gridTop() {
    const part = this._findPart('member-cell');
    if (part) {
      const frame = this._panelFrame();
      return this.y + frame.offsetY + (Number(part.y) || 92) * frame.scale;
    }
    const armyRowRect = this._armyRowRect();
    if (armyRowRect) return armyRowRect.y + armyRowRect.height + 4;
    const statusRect = this._statusRowRect();
    return statusRect.y + statusRect.height + 4;
  }

  /** 每行亲卫数（member-cell.columns，面板编辑器下拉 1~10；缺省 3）。 */
  _gridColumns() {
    const raw = Number(this._findPart('member-cell')?.columns);
    if (!Number.isFinite(raw) || raw <= 0) return GRID_COLS;
    return Math.max(GRID_COLS_MIN, Math.min(GRID_COLS_MAX, Math.round(raw)));
  }

  /**
   * 亲卫网格度量：列数/格宽/格高/行高/起始 x。
   * 列数由 member-cell.columns 配置；格宽以部件宽度为上限——
   * 列数在当前面板宽度里放不下时按可用宽度收窄（格高同比例），保证配置的列数可见。
   * 无 member-cell 部件时按面板宽度推导（右缘留出滚动条窄轨）。
   */
  _gridMetrics() {
    const columns = this._gridColumns();
    const gapTotal = GRID_GAP * (columns - 1);
    const part = this._findPart('member-cell');
    const frame = this._panelFrame();
    const startX = part
      ? this.x + frame.offsetX + (Number(part.x) || GRID_PADDING) * frame.scale
      : this.x + GRID_PADDING;
    // 可用宽度：从首列起点到内容框右缘（留 4px 边距）
    const availableWidth = Math.max(GRID_CELL_MIN_WIDTH,
      this.x + frame.offsetX + frame.width - 4 - startX);
    const fitWidth = Math.floor((availableWidth - gapTotal) / columns);
    if (part) {
      const configuredWidth = Math.max(24, Math.round((Number(part.width) || 56) * frame.scale));
      const configuredHeight = Math.max(GRID_CELL_MIN_HEIGHT, Math.round((Number(part.height) || 81) * frame.scale));
      const cellWidth = Math.max(GRID_CELL_MIN_WIDTH, Math.min(configuredWidth, Math.max(GRID_CELL_MIN_WIDTH, fitWidth)));
      const cellHeight = cellWidth < configuredWidth
        ? Math.max(GRID_CELL_MIN_HEIGHT, Math.round(configuredHeight * cellWidth / configuredWidth))
        : configuredHeight;
      return { columns, cellWidth, cellHeight, rowHeight: cellHeight + GRID_GAP, startX };
    }
    const cellWidth = Math.max(GRID_CELL_MIN_WIDTH, fitWidth);
    const cellHeight = cellWidth + NAME_ROW_HEIGHT + HP_BAR_HEIGHT + 8;
    return { columns, cellWidth, cellHeight, rowHeight: cellHeight + GRID_GAP, startX };
  }

  /** 状态行之下的网格可视行数（按内容框底部计算）。 */
  _visibleRows() {
    const frame = this._panelFrame();
    const bottom = this.y + frame.offsetY + frame.height;
    const available = bottom - this._gridTop() - 2;
    return Math.max(1, Math.floor(available / this._gridMetrics().rowHeight));
  }

  /** 总行数 = ceil(容量 / 每行亲卫数)（容量槽全展示，成员不满画淡格）。 */
  _totalRows() {
    return Math.max(1, Math.ceil(this._capacity() / this._gridColumns()));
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
   * 亲卫格（网格单格）：上头像方块、下名字、底部血条；军团状态合并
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

    // 名字（居中单行截断；字号随格宽缩放）
    ctx.fillStyle = dead ? '#777777' : '#e8eef7';
    ctx.font = `${Math.max(8, Math.round(cell.width * 11 / 64))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(label.slice(0, 4), cell.x + cell.width / 2, cell.y + avatarSize + 4);

    // 底部血条（军团快照 hpRatio 优先：快照给比例值时以 hp/1 表达）
    const memberStats = Number.isFinite(Number(memberState?.hpRatio))
      ? { hp: Number(memberState.hpRatio), maxHp: 1 }
      : stats;
    const hpHeight = Math.max(2, Math.round(HP_BAR_HEIGHT * this._panelFrame().scale));
    this._drawHpBar(ctx, memberStats, cell.x + 2, cell.y + cell.height - hpHeight - 2,
      cell.width - 4, hpHeight, dead);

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
