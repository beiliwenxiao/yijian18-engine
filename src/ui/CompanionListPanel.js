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
import { ARMY_FORMATIONS, resolveFormationCombat } from '../systems/UnitCombatModifiers.js';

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
/** 阵型条高度（四阵型按钮单排，设计像素；注入军团系统时渲染） */
const FORMATION_HEIGHT = 22;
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
 * 军团指挥条面板（CompanionListPanel：指挥条 + 状态行 + 将领层）
 * - 命令条：五档指令按钮（跟随/进攻/防守/冲锋/撤退，全员一档——点击 = system.setStance，
 *   由 SceneCompanionSquadFlow 整军应用；PC 1-5 快捷键由其接线）；注入 CompanionSquadSystem 时渲染。
 * - 阵型条：八阵型站位按钮（方阵/横阵/锋矢/鹤翼/鱼鳞/圆阵/雁行/三路纵队，2026-12-08——点击 = system.setFormation，
 *   由 SceneCompanionSquadFlow 转发 ArmyCommandSystem：切阵即整队变形走向新阵位 + 战斗加成）；
 *   矩形派生自 commandBar 部件（同宽紧随其下），无独立部件定义。
 * - 状态行：军衔 + 兵力 总兵力/可统兵（在册 + 后备 / (统率+官职)×50）+ 士气。
 * - 将领层：将领头像格列表（本期张角一人，结构按将领列表预留）；点击将领 = onSelect
 *   （背包左区随之显示该将领的装备/属性）；点空白 = 取消选中。
 *
 * 数据来源：
 * - 将领实体 getCompanionEntities（scene.getLegionGenerals），玩家 getPlayer（当前操控实体也是将领）；
 * - 军团状态 system（CompanionSquadSystem：五档/士气/军衔/容量），可选；
 * - 军团存活/统兵上限 getCompanionStats（{count, capacity, alive}）；
 * - 选中状态唯一事实源 getSelected/onSelect（BackpackPanel.selectedCompanionEntity）。
 *
 * 可见性由 SceneCompanionSquadFlow 统一驱动（有军团时显示 / 指挥条按钮手动开关；与背包解绑）。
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
      zIndex: options.zIndex || 249,
      draggable: true,
      panelId: 'companionList',
      titleBarHeight: 30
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
    // 选中回写（scene → backpackPanel.selectCompanion）
    // 将领格点击=切换操控该将领（2026-12-10 用户裁定）：回调返回 true 表示已切换
    // （面板保持打开，装备展示随操控切换）；返回 false 回落选中查看装备语义。
    this._onControlGeneral = options.onControlGeneral || null;
    this._onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;
    /** 资产管理器读取回调（成员头像 avatarImageId → Manifest 懒解析图片） */
    this._getAssetManager = typeof options.getAssetManager === 'function'
      ? options.getAssetManager
      : null;
    /** 关闭按钮回调（场景流借此记录手动收起，自动显示不抢回） */
    this._onClose = typeof options.onClose === 'function' ? options.onClose : null;
    /**
     * 「曾经拥有」标签（右上角）：用过但已离开或已故的将领。他们是数据记录而不是实体
     * （记录：{key, name, title, reason:'deceased'|'left', story, avatarImageId}）。
     * 缺省不注入 = 标签不显示，行为与此前一致。
     */
    this._getFormerGenerals = typeof options.getFormerGenerals === 'function'
      ? options.getFormerGenerals
      : null;
    /** 「曾经拥有」选中状态读取：(record|null)（事实源在 BackpackPanel.selectedFormerGeneral） */
    this._getSelectedFormer = typeof options.getSelectedFormerGeneral === 'function'
      ? options.getSelectedFormerGeneral
      : null;
    /** 「曾经拥有」选中回写：(record|null) => void */
    this._onSelectFormer = typeof options.onSelectFormerGeneral === 'function'
      ? options.onSelectFormerGeneral
      : null;
    /** 当前标签：'current' 现任（缺省）| 'former' 曾经拥有 */
    this._tab = 'current';
    /** 曾经拥有列表的网格替身（无组件，只有名字与头像） */
    this._formerEntries = [];
    /** 每帧记录的标签命中矩形（面板绝对坐标） */
    this._formerTabRect = null;

    this._player = null;
    this._companions = [];
    this._companionStats = null;
    this._cells = [];
    this._commandButtons = [];
    this._formationButtons = [];
    /** 阵型按钮 hover（提示框数据源；handleMouseMove 记录，render 尾部绘制） */
    this._formationHovered = null;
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
    // 等比映射只缩不放（2026-12-07 用户裁定）：外框大于面板设计尺寸时保持原始大小
    const scale = Math.min(1, this.width / designWidth, this.height / designHeight) || 1;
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
      text: String(part.text ?? '兵力'),
      color: part.color || GOLD,
      fontSize: Math.max(8, Math.round((Number(part.fontSize) || 12) * frame.scale)),
      fontWeight: part.fontWeight || 'bold',
      x: frame.offsetX + (Number(part.x) || 8) * frame.scale,
      y: frame.offsetY + (Number(part.y) || 5) * frame.scale
    };
  }

  /** 主将格已移除（2026-11-21：亲卫列表只列亲卫，主将状态由玩家 HUD/背包承载）。 */

  /** 状态行矩形（stats 部件 y/height 优先；缺省紧随阵型条/命令条）。 */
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
    // 缺省布局：命令条下先让出阵型条（注入军团系统时渲染），再接状态行
    const barsBelow = commandBar.height + 2 + (this.system ? FORMATION_HEIGHT + 2 : 0);
    return { y: commandBar.y + barsBelow, height: STATS_HEIGHT };
  }

  /** 阵型条矩形（与命令条同宽，紧随其下；坐标为面板绝对系）。 */
  _formationBarRect() {
    const bar = this._commandBarRect();
    return {
      x: bar.x,
      y: bar.y + bar.height + 2,
      width: bar.width,
      height: Math.max(14, FORMATION_HEIGHT * this._panelFrame().scale),
      part: bar.part
    };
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

  /**
   * 标题拖动区覆写（2026-12-01 面板拖动）：本面板没有标题文字，缺省的「顶部 30px」
   * 落在内容框上方的居中留白里——玩家自然会去抓的「军衔/兵力」状态行反而不在拖动区。
   * 可抓区域 = 内容框顶部到状态行下沿（整宽，关闭按钮除外）；命令条五档按钮在状态行之下。
   */
  getTitleBarRect() {
    const frame = this._panelFrame();
    const status = this._statusRowRect();
    const close = this._closeButtonRect();
    const top = this.y + frame.offsetY;
    return {
      x: this.x + frame.offsetX,
      y: top,
      width: Math.max(0, this.x + close.x - (this.x + frame.offsetX)),
      height: Math.max(16, status.y + status.height - top)
    };
  }

  /** 拖动启动前的控件命中（UIClickHandler.handleTitleBarPress）：关闭按钮、曾经拥有标签与命令条/阵型条按钮不进入拖拽。 */
  isInteractiveAt(x, y) {
    if (this._isCloseButtonHit(x, y)) return true;
    if (this._isFormerTabHit(x, y)) return true;
    return this._commandButtons.some(command => (
      x >= command.x && x <= command.x + command.width
      && y >= command.y && y <= command.y + command.height
    )) || this._formationButtons.some(formation => (
      x >= formation.x && x <= formation.x + formation.width
      && y >= formation.y && y <= formation.y + formation.height
    ));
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

  update() {
    if (!this.visible) return;
    this._refreshEntries();
    // 选中的亲卫已离队/被清理 → 回写 null（回主将展示）
    const selected = this._readSelected();
    if (selected && !this._companions.some(entity => entity === selected)) {
      this._onSelect?.(null);
    }
    // 「曾经拥有」的选中只在曾经拥有标签下成立：切回现任即取消
    if (this._tab !== 'former' && this._getSelectedFormer?.()) this._onSelectFormer?.(null);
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
      // 阵型条：四阵型站位档（2026-12-06；点击 = setFormation）
      this._drawFormationBar(ctx);
    }

    // 状态行：军衔 + 兵力 总兵力/可统兵（左）· 士气（右）。名册系统在场时取兵力池口径
    //（在册 + 后备 / (统率+官职)×50，1 名士兵 = 1 兵力）；缺席时回退成员存活统计。
    const prefix = statsStyle?.text ?? '兵力';
    const squad = this.system;
    let statusText;
    if (squad?.getTroops && squad?.getCommandCap) {
      statusText = `${prefix} ${squad.getTroops()}/${squad.getCommandCap()}`;
    } else {
      const rosterCount = snapshot?.memberCount ?? this._companionStats?.count ?? 0;
      const strengthUsed = Number.isFinite(Number(this._companionStats?.alive))
        ? Math.max(0, Math.floor(Number(this._companionStats.alive)))
        : rosterCount;
      statusText = `${prefix} ${strengthUsed}`;
    }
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

    // 「曾经拥有」标签（右上角，关闭按钮左侧）：切换 现任 / 曾经拥有 两个列表
    this._drawFormerTab(ctx);

    // 将领层（每行 columns 个头像格：只画将领，不画空槽；滚动窗口）。
    // 曾经拥有标签下列的是已离开 / 已故的将领：无实体的记录替身，头像置灰。
    const grid = this._gridMetrics();
    const columns = grid.columns;
    const listed = this._listedEntries();
    const slotCount = listed.length;
    ctx.save();
    ctx.beginPath();
    ctx.rect(frameX + 2, gridTop, frame.width - 4, frameBottom - gridTop - 2);
    ctx.clip();
    for (let row = 0; row < visibleRows; row += 1) {
      for (let col = 0; col < columns; col += 1) {
        const index = (startRow + row) * columns + col;
        if (index >= slotCount) break;
        const entry = listed[index] || null;
        const former = entry?.former || null;
        const cell = {
          entity: entry,
          isPlayer: false,
          former,
          selected: former ? this._getSelectedFormer?.()?.key === former.key : false,
          x: grid.startX + col * (grid.cellWidth + GRID_GAP),
          y: gridTop + row * grid.rowHeight + 2,
          width: grid.cellWidth,
          height: grid.cellHeight
        };
        if (entry) this._cells.push(cell);
        this._drawGridCell(ctx, cell, cellStyle, null);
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

    // 曾经拥有为空时的占位提示
    if (this._tab === 'former' && listed.length === 0) {
      ctx.fillStyle = STANCE_TEXT_LOCKED;
      ctx.font = `${Math.max(9, Math.round(11 * frame.scale))}px Arial`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('（暂无）', frameX + 8, gridTop + 10);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }

    // 关闭按钮（参考背包面板：右上角红底 ✕，clip 外绘制）
    this._drawCloseButton(ctx);
    // 阵型按钮 hover 提示（最上层浮框）
    this._drawFormationTooltip(ctx);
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

  /** 阵型条：八阵型站位按钮（方阵/横阵/锋矢/鹤翼/鱼鳞/圆阵/雁行/三路纵队；紧随命令条下方，点击 = setFormation——
   *  切换即整队变形，士兵走向新阵位）。 */
  _drawFormationBar(ctx) {
    const bar = this._formationBarRect();
    const gap = 3;
    const buttonWidth = (bar.width - gap * (ARMY_FORMATIONS.length - 1)) / ARMY_FORMATIONS.length;
    this._formationButtons = [];
    const current = this.system.getFormation?.() || 'square';
    // 七按钮较密：字号随按钮宽度自适应（窄面板不溢出，宽面板维持 11px）
    const fontSize = Math.max(8, Math.round(Math.min(11, buttonWidth * 0.42) * this._panelFrame().scale));
    ctx.font = `${fontSize}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ARMY_FORMATIONS.forEach((formation, index) => {
      const active = current === formation.key;
      const hovered = this._formationHovered?.key === formation.key;
      const x = bar.x + index * (buttonWidth + gap);
      const y = bar.y;
      const width = Math.floor(buttonWidth);
      const height = bar.height;
      this._formationButtons.push({ key: formation.key, x, y, width, height });
      ctx.fillStyle = active
        ? STANCE_BG_ACTIVE
        : hovered ? 'rgba(35, 48, 85, 0.9)' : String(bar.part?.bgColor || STANCE_BG);
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, 4);
      ctx.fill();
      if (active) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = active ? STANCE_TEXT_ACTIVE : STANCE_TEXT;
      ctx.fillText(formation.label, x + width / 2, y + height / 2 + 0.5);
    });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  /** 阵型按钮 hover 提示框：名称 + 攻防倍率（加成表实时取）+ 定位说明。 */
  _drawFormationTooltip(ctx) {
    // 按键匹配当前帧按钮矩形（面板拖动中提示框随按钮走，不滞后）
    const hover = this._formationButtons.find(btn => btn.key === this._formationHovered?.key) || null;
    if (!hover) return;
    const formation = ARMY_FORMATIONS.find(item => item.key === hover.key);
    if (!formation) return;
    const combat = resolveFormationCombat(formation.key);
    const modifiers = [];
    if (Number(combat.attack) !== 1) modifiers.push(`攻击 ×${combat.attack}`);
    if (Number(combat.defense) !== 1) modifiers.push(`防御 ×${combat.defense}`);
    const lines = [
      `${formation.label}　${modifiers.length > 0 ? modifiers.join('　') : '无额外加成'}`,
      String(formation.tip || '')
    ].filter(line => line.length > 0);

    ctx.save();
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    const lineHeight = 15;
    const width = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 14;
    const height = lines.length * lineHeight + 8;
    // 位置：按钮上方优先，越面板顶则改下方；水平随按钮居中并夹进面板
    const frame = this._panelFrame();
    let x = hover.x + hover.width / 2 - width / 2;
    x = Math.min(Math.max(x, this.x + 4), this.x + this.width - width - 4);
    let y = hover.y - height - 6;
    if (y < this.y + frame.offsetY + 2) y = hover.y + hover.height + 6;
    ctx.fillStyle = 'rgba(12, 14, 24, 0.94)';
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 4);
    ctx.fill();
    ctx.stroke();
    lines.forEach((line, index) => {
      ctx.fillStyle = index === 0 ? '#f0d27a' : '#b9c4dd';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(line, x + width / 2, y + 5 + lineHeight * index + lineHeight / 2);
    });
    ctx.restore();
  }

  handleMouseMove(x, y) {
    if (!this.visible) return;
    this._closeHovered = this._isCloseButtonHit(x, y);
    this._formationHovered = this._formationButtons.find(formation => (
      x >= formation.x && x <= formation.x + formation.width
      && y >= formation.y && y <= formation.y + formation.height
    )) || null;
    this._hovered = this.containsPoint(x, y)
      ? this._cells.find(entry =>
          x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height
        )?.entity || null
      : null;
  }

  /** 取消亲卫选中（选框回写 null，背包左区回主将展示）；已未选中时幂等不写。 */
  clearSelection() {
    if (this._readSelected()) this._onSelect?.(null);
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    // 关闭按钮优先（参考背包面板：点 ✕ 收起面板，回调记录手动收起）；收起同时取消选中
    if (this._isCloseButtonHit(x, y)) {
      this.visible = false;
      this.clearSelection();
      this._onSelectFormer?.(null);
      this._onClose?.();
      return true;
    }
    // 「曾经拥有」标签：切换 现任 / 曾经拥有 两个列表；切换时清掉另一侧的选中
    if (this._isFormerTabHit(x, y)) {
      this._tab = this._tab === 'former' ? 'current' : 'former';
      if (this._tab === 'former') this.clearSelection();
      else this._onSelectFormer?.(null);
      this._scroll = 0;
      return true;
    }
    // 命令条优先：五档指令点击 = setStance；其后阵型条 = setFormation
    for (const command of this._commandButtons) {
      if (x >= command.x && x <= command.x + command.width
        && y >= command.y && y <= command.y + command.height) {
        this.system?.setStance?.(command.key);
        return true;
      }
    }
    for (const formation of this._formationButtons) {
      if (x >= formation.x && x <= formation.x + formation.width
        && y >= formation.y && y <= formation.y + formation.height) {
        this.system?.setFormation?.(formation.key);
        return true;
      }
    }
    // 军团摘要行已移除（军团信息收敛到「军团」按钮的军团列表 + 详情面板）
    const cell = this._cells.find(entry =>
      x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height);
    // 点空白/空槽 = 取消选中（主将格已移除，这里是唯一的取消选中入口）
    if (this._tab === 'former') {
      this._onSelectFormer?.(cell ? cell.former : null);
    } else {
      const target = cell ? cell.entity : null;
      // 点击将领格=切换操控该将领（2026-12-10 用户裁定）；切换失败（门禁/空槽）回落查看装备
      if (target && this._onControlGeneral?.(target) === true) return true;
      this._onSelect?.(target);
    }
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

  /** 刷新将领层数据（将领列表 + 军团兵力统计）。 */
  _refreshEntries() {
    let entities = [];
    try {
      entities = this._companionProvider?.() || [];
    } catch (error) {
      entities = [];
    }
    // 将领层：当前操控实体（附身张角时即张角）也是将领之一——选中它 = 背包回主将展示
    this._player = this._getPlayer?.() || null;
    this._companions = entities.filter(entity => entity);
    try {
      this._companionStats = this._getCompanionStats?.() || null;
    } catch (error) {
      this._companionStats = null;
    }
    // 曾经拥有：数据记录 → 网格替身（无组件；isDead 让头像与名字置灰）
    let records = [];
    try {
      records = this._getFormerGenerals?.() || [];
    } catch (error) {
      records = [];
    }
    this._formerEntries = (Array.isArray(records) ? records : [])
      .filter(record => record?.key)
      .map(record => ({
        key: String(record.key),
        name: String(record.name || '将领'),
        avatarImageId: record.avatarImageId || null,
        isDead: true,
        former: record,
        getComponent: () => null
      }));
  }

  /** 网格当前列出的条目：现任 = 将领实体；曾经拥有 = 记录替身（带 former 记录）。 */
  _listedEntries() {
    return this._tab === 'former' ? this._formerEntries : this._companions;
  }

  /** 「曾经拥有」标签按钮矩形（右上角，紧邻关闭按钮左侧）。 */
  _formerTabButtonRect() {
    const frame = this._panelFrame();
    const close = this._closeButtonRect();
    const width = Math.max(52, Math.round(64 * frame.scale));
    const height = Math.max(16, Math.round(22 * frame.scale));
    return {
      x: this.x + close.x - width - 6,
      y: this.y + close.y + Math.max(0, Math.round((close.height - height) / 2)),
      width,
      height
    };
  }

  /** 标签命中：只在注入了「曾经拥有」数据源时生效（按上一帧记录的矩形判定）。 */
  _isFormerTabHit(x, y) {
    const rect = this._formerTabRect;
    if (!this._getFormerGenerals || !rect) return false;
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  /** 标签绘制（现任 = 常态；曾经拥有 = 选中态；画在状态行之后，位于最上层）。 */
  _drawFormerTab(ctx) {
    this._formerTabRect = null;
    if (!this._getFormerGenerals) return;
    const rect = this._formerTabButtonRect();
    this._formerTabRect = rect;
    const active = this._tab === 'former';
    ctx.save();
    ctx.fillStyle = active ? STANCE_BG_ACTIVE : STANCE_BG;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
    ctx.fill();
    if (active) {
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = active ? STANCE_TEXT_ACTIVE : STANCE_TEXT;
    ctx.font = `${Math.max(9, Math.round(11 * this._panelFrame().scale))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('曾经拥有', rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
    ctx.restore();
  }

  // ---- 布局度量 ----

  /** 亲卫网格顶部 y（member-cell 部件 y 为绝对坐标；缺省=状态行下 4px）。
   *  注入军团系统时网格不低于阵型条下缘（阵型条由命令条下方让位）。 */
  _gridTop() {
    const part = this._findPart('member-cell');
    const frame = this._panelFrame();
    let top;
    if (part) {
      top = this.y + frame.offsetY + (Number(part.y) || 92) * frame.scale;
    } else {
      const statusRect = this._statusRowRect();
      top = statusRect.y + statusRect.height + 4;
    }
    if (this.system) {
      const formationBar = this._formationBarRect();
      top = Math.max(top, formationBar.y + formationBar.height + 4);
    }
    return top;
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

  /** 总行数 = ceil(列出条目数 / 每行格数)（将领层只画将领，不画空槽）。 */
  _totalRows() {
    return Math.max(1, Math.ceil(this._listedEntries().length / this._gridColumns()));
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
    const label = String(rawName).trim() || '将领';
    // 曾经拥有里的条目没有实体：选中态由记录 key 判定（cell.selected）
    const selected = cell.selected === true
      || (cell.entity ? this._readSelected() === cell.entity : false);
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
