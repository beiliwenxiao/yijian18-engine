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

/** 亲卫网格列数（暂时每行两个亲卫头像图标） */
const GRID_COLS = 2;
/** 网格左右留白 / 列间距（设计像素） */
const GRID_PADDING = 7;
const GRID_GAP = 6;
/** 统计行高度（亲卫 x/y 信息带，设计像素） */
const STATS_HEIGHT = 22;
/** 主将格高度（玩家独占首行，不属于亲卫） */
const PLAYER_CELL_HEIGHT = 64;
/** 名字行高（网格格内） */
const NAME_ROW_HEIGHT = 13;
/** 血条高度（网格格内） */
const HP_BAR_HEIGHT = 4;

/**
 * 独立亲卫列表面板：主将（玩家）固定顶部独占一格 + 统计行（亲卫 x/y）+
 * 亲卫名册两列头像网格（头像图 + 名字 + 血条），可滚动。
 *
 * 玩家不属于亲卫——顶部主将区与亲卫网格视觉分离（金色边框主将格 / 普通亲卫格）。
 *
 * 与 BackpackPanel 各自独立（不共享布局/命中框），仅通过回调交互数据：
 * - 选中状态唯一事实源在 BackpackPanel（getSelected 读取，onSelect 回写）；
 * - 名册数据由 getCompanionEntities 提供，玩家实体由 getPlayer 提供，
 *   亲卫总数/上限由 getCompanionStats 提供（CompanionSquadSystem.getMemberCount/getCapacity）。
 *
 * 可见性由场景接线跟随背包面板（背包开则开、背包关则关），不自行管理开关。
 * 观感由面板编辑器「亲卫列表」面板管理（PanelLayout.companionListPanel，
 * applyPanelDefinition 消费四类部件：player-cell 主将格 / text 统计行 /
 * member-cell 亲卫格 / scrollbar 滚动条；无定义时走内置默认）。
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
    /** 亲卫总数/上限（CompanionSquadSystem：getMemberCount/getCapacity） */
    this._getCompanionStats = typeof options.getCompanionStats === 'function'
      ? options.getCompanionStats
      : null;
    /** 选中状态唯一事实源（BackpackPanel.selectedCompanionEntity） */
    this._getSelected = typeof options.getSelected === 'function' ? options.getSelected : null;
    /** 选中回写（scene → backpackPanel.selectCompanion） */
    this._onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;
    /** 资产管理器读取回调（成员头像 avatarImageId → Manifest 懒解析图片） */
    this._getAssetManager = typeof options.getAssetManager === 'function' ? options.getAssetManager : null;

    this._player = null;
    this._companions = [];
    this._companionStats = null;
    this._cells = [];
    this._hovered = null;
    /** 滚动单位 = 网格行（一行两格） */
    this._scroll = 0;
    /** 面板编辑器定义（PanelLayout.companionListPanel）；null = 内置默认观感 */
    this._panelDefinition = null;
  }

  /**
   * 应用面板编辑器定义（PanelLayout.companionListPanel）。
   * 面板级字段（backgroundColor/borderColor/borderWidth）直接套用外框观感；
   * 部件按 type 消费（部件设计坐标 → 实际面板等比映射，配置即游戏内所见）：
   * - player-cell  = 主将格（高度 + 配色，金色边框区别亲卫）
   * - text         = 统计行（「亲卫 x/y」前缀/颜色/字号/位置，y 为面板内绝对坐标）
   * - member-cell  = 亲卫格（单元格宽高/起始 x/配色，两列网格按此平铺）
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

  /** 统计行部件样式（y 为面板内绝对坐标映射）；无定义返回 null = 内置默认。 */
  _statsStyle() {
    const part = this._findPart('text');
    if (!part) return null;
    const { scaleX, scaleY } = this._designScale();
    return {
      text: String(part.text ?? '亲卫'),
      color: part.color || '#c9a227',
      fontSize: Math.max(8, Math.round((Number(part.fontSize) || 12) * scaleY)),
      fontWeight: part.fontWeight || 'bold',
      x: (Number(part.x) || 8) * scaleX,
      y: (Number(part.y) || 5) * scaleY
    };
  }

  /** 统计行带高度（内置默认布局的统计行占位，定义了统计行部件时不再使用）。 */
  _statsBandHeight() {
    const part = this._findPart('text');
    if (!part) return STATS_HEIGHT;
    const { scaleY } = this._designScale();
    const bottom = ((Number(part.y) || 5) + (Number(part.height) || 16)) * scaleY;
    return Math.max(STATS_HEIGHT, Math.round(bottom) + 1);
  }

  /** 主将格样式（高度 + 配色）；无定义返回 null = 内置默认。 */
  _playerCellStyle() {
    const part = this._findPart('player-cell');
    if (!part) return null;
    const { scaleY } = this._designScale();
    return {
      height: Math.max(40, Math.round((Number(part.height) || PLAYER_CELL_HEIGHT) * scaleY)),
      bgColor: part.bgColor || 'rgba(38, 48, 78, 0.75)',
      borderColor: part.borderColor || '#c49a52',
      selectedBgColor: part.selectedBgColor || 'rgba(74, 58, 29, 0.9)',
      selectedBorderColor: part.selectedBorderColor || '#ffe785'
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
      selectedBorderColor: part.selectedBorderColor || '#ffe785'
    };
  }

  /** 滚动条样式（宽/轨道色/滑块色）；无定义返回 null = 内置默认。 */
  _scrollbarStyle() {
    const part = this._findPart('scrollbar');
    if (!part) return null;
    const { scaleY } = this._designScale();
    return {
      width: Math.max(3, Math.round((Number(part.width) || 5) * scaleY)),
      trackColor: part.trackColor || 'rgba(26, 47, 85, 0.6)',
      thumbColor: part.thumbColor || 'rgba(201, 162, 39, 0.55)'
    };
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

  render(ctx) {
    if (!this.visible) return;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(this.x, this.y, this.width, this.height, 6);
    ctx.fillStyle = this.backgroundColor;
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.stroke();
    ctx.restore();

    const cellStyle = this._cellStyle();
    const playerStyle = this._playerCellStyle();
    const statsStyle = this._statsStyle();
    const scrollbarStyle = this._scrollbarStyle();
    const playerRect = this._playerCellRect();
    const gridTop = this._gridTop();
    const maxScroll = this._maxScroll();
    const visibleRows = this._visibleRows();
    const startRow = Math.min(this._scroll, maxScroll);
    this._cells = [];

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

    // 统计行：亲卫 x/y（部件定义时 y 为面板内绝对坐标；内置默认紧贴主将格下）
    const stats = this._companionStats;
    const prefix = statsStyle?.text ?? '亲卫';
    const statsText = stats?.capacity != null
      ? `${prefix} ${stats.count ?? this._companions.length}/${stats.capacity}`
      : `${prefix} ${stats?.count ?? this._companions.length}`;
    const statsTextY = statsStyle
      ? this.y + statsStyle.y
      : playerRect.y + playerRect.height + 5;
    ctx.fillStyle = statsStyle?.color || '#c9a227';
    const statsWeight = (statsStyle?.fontWeight || 'bold') === 'normal' ? '' : 'bold ';
    ctx.font = `${statsWeight}${statsStyle?.fontSize || 12}px Arial`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(statsText, this.x + (statsStyle?.x ?? 8), statsTextY);
    ctx.textBaseline = 'alphabetic';

    // 亲卫两列头像网格（可滚动）
    const grid = this._gridMetrics();
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.x + 2, gridTop, this.width - 4, this.height - (gridTop - this.y) - 2);
    ctx.clip();
    for (let row = 0; row < visibleRows; row += 1) {
      for (let col = 0; col < GRID_COLS; col += 1) {
        const index = (startRow + row) * GRID_COLS + col;
        const entity = this._companions[index];
        if (!entity) continue;
        const cell = {
          entity,
          isPlayer: false,
          x: grid.startX + col * (grid.cellWidth + GRID_GAP),
          y: gridTop + row * grid.rowHeight + 2,
          width: grid.cellWidth,
          height: grid.cellHeight
        };
        this._cells.push(cell);
        this._drawGridCell(ctx, cell, cellStyle);
      }
    }

    // 滚动条（右缘窄轨，宽度/配色可由面板编辑器定义）
    if (maxScroll > 0) {
      const trackWidth = scrollbarStyle?.width || 5;
      const trackX = this.x + this.width - trackWidth - 2;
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
  }

  handleMouseMove(x, y) {
    if (!this.visible) return;
    this._hovered = this.containsPoint(x, y)
      ? this._cells.find(entry =>
          x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height
        )?.entity || null
      : null;
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible) return false;
    if (!this.containsPoint(x, y)) return false;
    const cell = this._cells.find(entry =>
      x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height);
    if (cell) this._onSelect?.(cell.entity);
    return true;
  }

  /**
   * 模态输入（背包打开期间由场景协调器转发）：滚轮滚动亲卫网格 + 点击选中。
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

  /** 主将格矩形（面板顶部整行；高度可由面板编辑器 player-cell 部件定义）。 */
  _playerCellRect() {
    const style = this._playerCellStyle();
    return {
      x: this.x + 4,
      y: this.y + 4,
      width: this.width - 8,
      height: style?.height || PLAYER_CELL_HEIGHT
    };
  }

  /** 亲卫网格顶部 y（部件定义 member-cell.y 为绝对坐标；内置默认=主将格底+统计带）。 */
  _gridTop() {
    const part = this._findPart('member-cell');
    if (part) {
      const { scaleY } = this._designScale();
      return this.y + (Number(part.y) || 92) * scaleY;
    }
    const playerRect = this._playerCellRect();
    return playerRect.y + playerRect.height + this._statsBandHeight();
  }

  /**
   * 亲卫网格度量：格宽/格高/行高/起始 x。
   * 定义了 member-cell 部件时按部件尺寸映射（配置即游戏内所见）；
   * 否则按面板宽度两列推导（右缘留出滚动条窄轨）。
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

  /** 主将格 + 统计行之下的网格可视行数。 */
  _visibleRows() {
    const available = this.height - (this._gridTop() - this.y) - 2;
    return Math.max(1, Math.floor(available / this._gridMetrics().rowHeight));
  }

  _maxScroll() {
    const totalRows = Math.ceil(this._companions.length / GRID_COLS);
    return Math.max(0, totalRows - this._visibleRows());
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
   * 亲卫格（两列头像图标）：上头像方块、下名字、底部血条；选中/悬停/阵亡态与主将格同语义。
   */
  _drawGridCell(ctx, cell, cellStyle = null) {
    const stats = cell.entity?.getComponent?.('stats') || null;
    const nameComponent = cell.entity?.getComponent?.('name');
    const rawName = nameComponent?.name || nameComponent?.displayName || cell.entity?.name || '';
    const label = String(rawName).trim() || '亲卫';
    const selected = this._readSelected() === cell.entity;
    const hovered = this._hovered === cell.entity;
    const dead = cell.entity?.isDead === true || cell.entity?.isDowned === true;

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

    // 底部血条
    this._drawHpBar(ctx, stats, cell.x + 2, cell.y + cell.height - HP_BAR_HEIGHT - 2,
      cell.width - 4, HP_BAR_HEIGHT, dead);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

export default CompanionListPanel;
