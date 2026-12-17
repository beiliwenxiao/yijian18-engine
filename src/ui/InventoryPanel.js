/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * InventoryPanel.js
 * 背包UI组件 - 显示和管理物品
 */

import { Logger } from '../core/Logger.js';
import { UIElement } from './UIElement.js';
import { ItemRarity } from '../data/ItemData.js';
import { ItemIconRenderer } from './ItemIconRenderer.js';

/**
 * 背包面板
 */
export class InventoryPanel extends UIElement {
  /**
   * @param {Object} options - 配置选项
   */
  constructor(options = {}) {
    super({
      x: options.x || 400,
      y: options.y || 50,
      width: options.width || 370,  // 调整宽度: 20 + 6*(50+5) - 5 + 20 = 370
      height: options.height || 380,  // 调整高度: 80 + 4*(50+5) - 5 + 20 = 315，留余量 + 金币行
      visible: options.visible || false,
      zIndex: options.zIndex || 100
    });

    this.title = '背包';
    this.backgroundColor = options.backgroundColor || 'rgba(0, 0, 0, 0.85)';
    this.borderColor = options.borderColor || '#666';
    this.borderWidth = options.borderWidth || 2;
    this.entity = null;
    this._entitySource = null;
    // 战略物资账本展示名提供器：itemId → 展示名（粮草/饷银等；物品定义 ledgerLabel 字段）。
    // 未注入或账本无条目时不渲染数值行（其他项目零回归）。
    this.getLedgerLabel = typeof options.getLedgerLabel === 'function' ? options.getLedgerLabel : null;
    this.getProjection = typeof options.getProjection === 'function' ? options.getProjection : () => null;
    this.onIntent = typeof options.onIntent === 'function' ? options.onIntent : null;
    // 卸下仍经 SceneInventoryFlow 提交，保留背包容量失败反馈与面板重绑。
    this.onEquipmentUnequip = typeof options.onEquipmentUnequip === 'function'
      ? options.onEquipmentUnequip
      : null;
    // 由组合 BackpackPanel 渲染唯一详情/操作菜单；本面板只上报稳定物品身份。
    this.onItemActionMenu = typeof options.onItemActionMenu === 'function'
      ? options.onItemActionMenu
      : null;
    // 拖拽互传（M4-3，2026-12-07 D8）：有物品的格子被左键/触屏按下时上报给组合面板
    // （返回 true = 已登记为拖拽候选，点击动作延后到松开且未拖动时触发）
    this.onItemPress = typeof options.onItemPress === 'function' ? options.onItemPress : null;
    this.currentFilter = 'all';
    this.slotSize = options.slotSize || 50;
    this.slotPadding = options.slotPadding || 5;
    this.slotsPerRow = options.slotsPerRow || 6;  // 每行格子数
    this.maxVisibleRows = options.maxVisibleRows || 4;  // 可见行数

    // 计算槽位布局
    this.slotStartX = options.slotStartX ?? 20;
    this.slotStartY = options.slotStartY ?? 80;

    // 过滤器开关（M3-4 随身包 strip：单行随身包不需要分类过滤，showFilters=false 时整组不建）
    const showFilters = options.showFilters !== false;
    this.showFilters = showFilters;
    
    // 滚动状态（按行偏移）
    this.scrollRow = 0;            // 当前滚动到的起始行
    this.scrollbarWidth = 8;       // 滚动条宽度
    this.scrollbarDragging = false;
    this.scrollbarDragStartY = 0;
    this.scrollbarDragStartRow = 0;
    
    // 过滤器按钮（尺寸/间距可配置，移动端可缩短并缩进面板内）
    const fbWidth = options.filterButtonWidth || 60;
    const fbGap = options.filterButtonGap !== undefined ? options.filterButtonGap : 10;
    const fbStartX = options.filterButtonStartX !== undefined ? options.filterButtonStartX : 20;
    const fbHeight = options.filterButtonHeight || 25;
    const fbY = options.filterButtonY || 45;
    const fbDefs = [
      { name: 'all', label: '全部' },
      { name: 'equipment', label: '装备' },
      { name: 'consumable', label: '消耗品' },
      { name: 'material', label: '材料' },
      { name: 'quest', label: '任务' }
    ];
    this.filterButtons = showFilters ? fbDefs.map((d, i) => ({
      name: d.name,
      label: d.label,
      x: fbStartX + i * (fbWidth + fbGap),
      y: fbY,
      width: fbWidth,
      height: fbHeight
    })) : [];
    
    // 交互状态
    this.hoveredSlot = -1;
    this.selectedSlot = -1;
    // 手柄焦点独立于鼠标选中：空格子也可被聚焦，确认时不产生物品命令。
    this.focusedSlot = -1;
    this.draggedItem = null;
    this.dragOffset = { x: 0, y: 0 };
    this.mouseX = 0;
    this.mouseY = 0;
    
    // 悬停提示延迟（秒）
    this.tooltipDelay = options.tooltipDelay !== undefined ? options.tooltipDelay : 0.5;
    this.hoverTime = 0;         // 当前悬停在同一槽位的累计时间
    this.lastHoveredSlot = -1;  // 上一帧的悬停槽位
    
    // 长按提示（移动端：按住1秒显示道具tooltip，释放关闭，期间不使用道具）
    this.longPressSlot = -1;       // 当前长按的槽位（-1=无）
    this.longPressStart = 0;       // 长按开始时间（performance.now ms）
    this.longPressActive = false;  // 是否已触发长按 tooltip
    this.longPressDuration = 1000; // 长按阈值（毫秒）
    this.longPressShowTooltip = false; // 是否正在展示长按 tooltip
    
    // 右键菜单
    this.contextMenu = {
      visible: false,
      x: 0,
      y: 0,
      slotIndex: -1,
      options: []
    };
    
    // 事件回调
    this.onItemUse = options.onItemUse || null;
    this.onItemDrop = options.onItemDrop || null;
    this.onFilterChange = options.onFilterChange || null;
    this.onEquipmentChange = options.onEquipmentChange || null; // 装备变化回调
    this.canUseItem = options.canUseItem || null; // 检查物品是否可以使用的回调
    
    // 是否显示悬停提示框（移动端可关闭）
    this.showTooltip = options.showTooltip !== false;
    
    // 统一物品详情/操作菜单。descriptor 只保存稳定身份，避免异步命令返回后误操作新物品。
    this.itemDetail = null; // { kind, itemId, instanceId, slotIndex?, slotType? }
    this.itemDetailSlot = -1; // 兼容旧调用方，仅背包来源时写入实际槽位。
    this.itemDetailButtons = [];
    this.itemDetailActions = [];
    this.itemDetailSelectedActionId = null;
    this.itemDetailPending = false;
  }

  /**
   * 设置显示的实体
   * @param {Entity} entity - 实体对象
   */
  setEntity(entity) {
    this._entitySource = entity || null;
    if (!entity) {
      this.entity = null;
      return;
    }
    this.entity = new Proxy(entity, {
      get: (target, property, receiver) => {
        if (property !== 'getComponent') return Reflect.get(target, property, receiver);
        return type => {
          const projectionSnapshot = this.getProjection();
          const projection = projectionSnapshot?.value || projectionSnapshot;
          if (!projection) return target.getComponent?.(type);
          if (type === 'stats') {
            return target.getComponent?.('stats') || projection.stats || null;
          }
          if (type === 'equipment') {
            const slots = projection.equipment || {};
            return { slots, getEquipment: slot => slots[slot] || null };
          }
          // 物品获得事务直接提交到 InventoryComponent；旧的只读投影尚未刷新时
          // 不得覆盖真实库存，否则会出现“已获得但背包空白”的错误状态。
          if (type === 'inventory') return target.getComponent?.('inventory') || null;
          return target.getComponent?.(type);
        };
      }
    });
  }

  /**
   * 应用面板编辑器的布局数据
   * 从 PanelLayout.json 读取面板配置，覆盖默认参数
   * @param {Object} panelDef - 面板定义
   */
  applyPanelLayout(panelDef) {
    if (!panelDef) return;
    this._panelLayout = panelDef;
    // 组合背包中几何信息由外层 BackpackPanel 同步；这里仅保留内部部件的样式和参数。
    this.width = panelDef.width ?? this.width;
    this.height = panelDef.height ?? this.height;
    this.backgroundColor = panelDef.backgroundColor ?? this.backgroundColor;
    this.borderColor = panelDef.borderColor ?? this.borderColor;
    this.borderWidth = panelDef.borderWidth ?? this.borderWidth;

    const grid = panelDef.parts.find(p => p.id === 'slotGrid' || p.type === 'slot-grid');
    if (grid) {
      this.slotsPerRow = grid.cols ?? this.slotsPerRow;
      this.maxVisibleRows = grid.rows ?? this.maxVisibleRows;
      this.slotSize = grid.slotSize ?? this.slotSize;
      this.slotPadding = grid.slotPadding ?? this.slotPadding;
      this.slotStartX = grid.x ?? this.slotStartX;
      this.slotStartY = grid.y ?? this.slotStartY;
    }

    const filters = panelDef.parts.filter(p => p.type === 'button' && p.id && p.id.startsWith('filter'));
    if (filters.length > 0) {
      const fbDefs = [
        { name: 'all', label: '全部' },
        { name: 'equipment', label: '装备' },
        { name: 'consumable', label: '消耗品' },
        { name: 'material', label: '材料' },
        { name: 'quest', label: '任务' }
      ];
      this.filterButtons = filters.map((f, i) => ({
        name: fbDefs[i] ? fbDefs[i].name : f.id,
        label: f.text || (fbDefs[i] ? fbDefs[i].label : ''),
        x: f.x,
        y: f.y,
        width: f.width,
        height: f.height,
        color: f.color,
        bgColor: f.bgColor,
        borderColor: f.borderColor,
        activeBgColor: f.activeBgColor,
        activeBorderColor: f.activeBorderColor,
        fontSize: f.fontSize
      }));
    }

    const scrollbar = panelDef.parts.find(p => p.type === 'scrollbar');
    if (scrollbar) this.scrollbarWidth = scrollbar.width ?? this.scrollbarWidth;
  }

  /**
   * 设置 InputManager 引用（用于长按检测中判断手指释放）
   * @param {InputManager} inputManager
   */
  setInputManager(inputManager) {
    this._inputManager = inputManager;
  }

  /** 取消触屏长按计时（拖拽起拖时调用：长按查看说明与拖拽互斥）。 */
  cancelLongPress() {
    this.longPressSlot = -1;
    this.longPressActive = false;
    this.longPressShowTooltip = false;
  }

  /** 可作为拖拽落下区域的格子网格范围（标题、过滤器行不算背包区域）。 */
  getDropAreaRect() {
    const top = this.y + this.slotStartY - this.slotPadding;
    return { x: this.x, y: top, width: this.width, height: Math.max(0, this.y + this.height - top) };
  }

  /**
   * 槽位在画面上的矩形（仅当前滚动可见的格子；筛选视图按显示位置换算）。
   * @param {number} slotIndex - 背包真实槽位索引
   * @returns {{x:number, y:number, width:number, height:number}|null}
   */
  getSlotRect(slotIndex) {
    if (!this.entity || !(slotIndex >= 0)) return null;
    const inventoryComponent = this.entity.getComponent('inventory');
    if (!inventoryComponent || slotIndex >= inventoryComponent.maxSlots) return null;
    let displayIndex = slotIndex;
    if (inventoryComponent.currentFilter !== 'all') {
      displayIndex = this.getFilteredItems(inventoryComponent).findIndex(entry => entry.index === slotIndex);
      if (displayIndex < 0) return null;
    }
    const visibleRow = Math.floor(displayIndex / this.slotsPerRow) - this.scrollRow;
    if (visibleRow < 0 || visibleRow >= this.maxVisibleRows) return null;
    const step = this.slotSize + this.slotPadding;
    return {
      x: this.x + this.slotStartX + (displayIndex % this.slotsPerRow) * step,
      y: this.y + this.slotStartY + visibleRow * step,
      width: this.slotSize,
      height: this.slotSize
    };
  }

  /**
   * 获取当前过滤条件下的总行数（用于滚动）
   * @returns {number}
   */
  getTotalRows() {
    if (!this.entity) return 0;
    const inv = this.entity.getComponent('inventory');
    if (!inv) return 0;
    let count;
    if (inv.currentFilter === 'all') {
      count = inv.maxSlots;
    } else {
      count = this.getFilteredItems(inv).length;
    }
    // 至少铺满可见区域，避免筛选结果稀少时网格塌缩
    return Math.max(Math.ceil(count / this.slotsPerRow), this.maxVisibleRows);
  }

  /**
   * 最大可滚动起始行
   * @returns {number}
   */
  getMaxScrollRow() {
    return Math.max(0, this.getTotalRows() - this.maxVisibleRows);
  }

  /**
   * 限制滚动行在有效范围内
   */
  clampScroll() {
    const max = this.getMaxScrollRow();
    if (this.scrollRow < 0) this.scrollRow = 0;
    if (this.scrollRow > max) this.scrollRow = max;
  }

  /**
   * 滚动若干行（正数向下）
   * @param {number} deltaRows
   */
  scrollBy(deltaRows) {
    this.scrollRow += deltaRows;
    this.clampScroll();
  }

  /**
   * 更新背包面板
   * @param {number} deltaTime - 帧间隔时间
   */
  update(deltaTime) {
    if (!this.visible || !this.entity) return;
    
    // 悬停计时：检测是否一直停在同一个槽位上
    if (this.hoveredSlot >= 0 && this.hoveredSlot === this.lastHoveredSlot) {
      this.hoverTime += deltaTime;
    } else {
      this.hoverTime = 0;
    }
    this.lastHoveredSlot = this.hoveredSlot;
    
    // 长按逻辑：按住道具 1 秒 → 显示 tooltip；释放 → 关闭 tooltip，不使用道具
    if (this.longPressSlot >= 0) {
      const elapsed = performance.now() - this.longPressStart;
      if (!this.longPressActive && elapsed >= this.longPressDuration) {
        // 达到长按阈值 → 进入 tooltip 展示模式
        this.longPressActive = true;
        this.longPressShowTooltip = true;
        this.hoveredSlot = this.longPressSlot; // 让 tooltip 瞄准该槽位
      }
    }
    
    // 检测手指/鼠标释放（isDown 变 false）→ 结束长按
    if (this.longPressSlot >= 0 && this._inputManager) {
      const stillDown = this._inputManager.mouse && this._inputManager.mouse.isDown;
      if (!stillDown) {
        if (this.longPressActive) {
          // 长按释放：关闭 tooltip，不使用道具
          this.longPressShowTooltip = false;
        } else {
          // 移动端短按只打开统一详情/操作菜单，不直接装备、使用或丢弃。
          this.requestItemActionMenu(this.longPressSlot);
        }
        this.longPressSlot = -1;
        this.longPressActive = false;
      }
    }
  }

  /**
   * 渲染背包面板
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  render(ctx) {
    if (!this.visible) return;

    ctx.save();

    // 绘制面板背景
    this.renderBackground(ctx);

    // 绘制标题
    this.renderTitle(ctx);

    // 绘制「已用/格数」计数（独立于标题：自定义标题部件存在时 renderTitle 会整体让位）
    this.renderSlotCount(ctx);

    // 绘制面板编辑器自定义文本部件（如「属性/装备/背包」分区标题）
    this.renderCustomTextParts(ctx);

    // 绘制过滤器按钮
    this.renderFilterButtons(ctx);
    
    // 绘制物品槽位
    this.renderItemSlots(ctx);
    
    // 绘制金币
    this.renderGold(ctx);
    
    // 绘制右键菜单
    this.renderContextMenu(ctx);
    
    // 绘制物品提示框
    this.renderItemTooltip(ctx);
    
    // 绘制物品详情面板（移动端点击后弹出）
    this.renderItemDetailPanel(ctx);
    
    // 绘制拖拽物品
    this.renderDraggedItem(ctx);

    ctx.restore();
  }

  /**
   * 渲染金币显示
   * @param {CanvasRenderingContext2D} ctx
   */
  renderGold(ctx) {
    if (!this.entity) return;
    const stats = this.entity.getComponent('stats');
    const gold = stats ? (stats.gold || 0) : 0;
    const part = this._getLayoutPart('bagGoldRow', 'goldRow');
    const x = this.x + (part?.x ?? 16);
    const y = this.y + (part?.y ?? this.height - 22);
    const width = part?.width || 120;
    // 背景条高度跟随部件高度，保证面板缩放后比例一致
    const height = part?.height || 20;

    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(x - height * 0.3, y - height * 0.7, width, height);
    ctx.fillStyle = part?.color || '#FFD700';
    ctx.font = `bold ${part?.fontSize || 13}px Arial`;
    ctx.textAlign = part?.align || 'left';
    const textX = part?.align === 'right' ? x + width : x;
    ctx.fillText(`💰 ${gold} 铜钱`, textX, y);
    ctx.textAlign = 'left';
  }

  /**
   * 渲染背景
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderBackground(ctx) {
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(this.x, this.y, this.width, this.height);
    if (this.borderWidth > 0) {
      ctx.strokeStyle = this.borderColor;
      ctx.lineWidth = this.borderWidth;
      ctx.strokeRect(this.x, this.y, this.width, this.height);
    }
  }

  /**
   * 渲染标题
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderTitle(ctx) {
    // 面板编辑器里新增了自定义标题部件（text_ 时间戳 id）时让位：配置说了算，
    // 内置「背包」标题不再重复画（自定义部件由 renderCustomTextParts 渲染）。
    if (this._hasCustomTextParts()) return;
    const titlePart = this._getLayoutPart('bagTitle', 'title');
    const titleX = this.x + (titlePart?.x ?? 20);
    const titleY = this.y + (titlePart?.y ?? 12) + (titlePart?.fontSize || 16);
    const titleWidth = titlePart?.width || 100;
    ctx.fillStyle = titlePart?.color || '#ffffff';
    ctx.font = `${titlePart?.fontWeight || 'bold'} ${titlePart?.fontSize || 16}px Arial`;
    ctx.textAlign = 'left';
    ctx.fillText(titlePart?.text || this.title, titleX, titleY);
    // 战略物资数值行（粮草/饷银等账本资源，不占格子）：接在标题右侧的空档
    this.renderLedgerStrip(ctx, titleX + ctx.measureText(titlePart?.text || this.title).width + 14, titleY);
    ctx.textAlign = 'left';
  }

  /**
   * 「已用/格数」计数（2026-12-12 用户裁定：显示在背包区右下 bagSlotCount 部件位置）。
   * 独立渲染方法——面板编辑器加了自定义标题部件时 renderTitle 整体让位，计数仍需显示；
   * 格数取 capacitySlots（队伍背包随在册将领增减），超额时数字标红。
   */
  renderSlotCount(ctx) {
    if (!this.entity) return;
    const inventoryComponent = this.entity.getComponent('inventory');
    if (!inventoryComponent) return;
    const countPart = this._getLayoutPart('bagSlotCount', 'slotCount');
    const countX = this.x + (countPart?.x ?? this.width - 100);
    const countY = this.y + (countPart?.y ?? 14) + (countPart?.fontSize || 12);
    const countWidth = countPart?.width || 80;
    const overCapacity = inventoryComponent.isOverCapacity?.() === true;
    ctx.fillStyle = overCapacity ? '#ff6b6b' : (countPart?.color || '#cccccc');
    ctx.font = `${countPart?.fontSize || 12}px Arial`;
    ctx.textAlign = countPart?.align || 'right';
    const textX = countPart?.align === 'left' ? countX : countX + countWidth;
    const capacity = inventoryComponent.capacitySlots ?? inventoryComponent.maxSlots;
    ctx.fillText(`${inventoryComponent.getUsedSlotCount()}/${capacity}`, textX, countY);
    ctx.textAlign = 'left';
  }

  /**
   * 战略物资账本数值行：只展示「提供器解析到展示名」的条目（声明即展示），
   * 按账本稳定序渲染；无条目/未注入提供器时整行不画（零布局占位）。
   */
  renderLedgerStrip(ctx, startX, baselineY) {
    if (!this.getLedgerLabel || !this.entity) return;
    const inventoryComponent = this.entity.getComponent?.('inventory');
    const entries = inventoryComponent?.getLedgerEntries?.() || [];
    if (entries.length === 0) return;
    ctx.font = '13px Arial';
    ctx.textAlign = 'left';
    let cursorX = startX;
    const maxWidth = this.x + this.width - 110; // 右侧留出槽位计数字段
    for (const entry of entries) {
      const label = this.getLedgerLabel(entry.itemId);
      if (!label) continue;
      const text = `${label}：${entry.quantity}`;
      const width = ctx.measureText(text).width;
      if (cursorX + width > maxWidth) break;
      ctx.fillStyle = '#c49a52';
      ctx.fillText(text, cursorX, baselineY);
      cursorX += width + 16;
    }
  }

  _getLayoutPart(...ids) {
    const parts = this._panelLayout?.parts || [];
    return parts.find(part => ids.includes(part.id)) || null;
  }

  /** 面板编辑器新增的自定义文本部件（text_ 时间戳 id；已知功能部件由各区块自绘，不在此列）。 */
  _isCustomTextPart(part) {
    return part?.type === 'text' && /^text_\d+$/.test(String(part.id || ''));
  }

  _hasCustomTextParts() {
    return (this._panelLayout?.parts || []).some(part => this._isCustomTextPart(part));
  }

  /**
   * 渲染面板编辑器自定义文本部件（坐标 = 缩放后的面板内相对坐标，与编辑器所见一致）。
   * 支持 {playerName}/{class}/{level}/{inventoryOwner} 模板变量——inventoryOwner =
   * 背包归属标识（M2-2 将领独立背包：选中将领时「XX 的背包」，由 BackpackPanel 写入）。
   */
  renderCustomTextParts(ctx) {
    const parts = this._panelLayout?.parts || [];
    if (parts.length === 0) return;
    const stats = this.player?.getComponent?.('stats') || null;
    const nameComponent = this.player?.getComponent?.('name');
    const playerName = nameComponent?.name || nameComponent?.displayName || this.player?.name || '玩家';
    const inventoryOwner = this._inventoryOwnerLabel || this.title || '背包';
    for (const part of parts) {
      if (!this._isCustomTextPart(part)) continue;
      let text = String(part.text ?? '');
      text = text.replace(/\{playerName\}/g, playerName);
      text = text.replace(/\{inventoryOwner\}/g, inventoryOwner);
      if (stats) {
        text = text.replace(/\{class\}/g, this.classNames?.[this.player?.class] || this.player?.class || '');
        text = text.replace(/\{level\}/g, stats.level || 1);
      }
      const px = this.x + (part.x ?? 0);
      const py = this.y + (part.y ?? 0);
      ctx.fillStyle = part.color || '#ffffff';
      ctx.font = `${part.fontWeight || 'normal'} ${part.fontSize || 14}px Arial`;
      ctx.textAlign = part.align || 'left';
      ctx.textBaseline = 'top';
      const tx = part.align === 'center' ? px + (part.width ?? 0) / 2
        : part.align === 'right' ? px + (part.width ?? 0) : px;
      ctx.fillText(text, tx, py);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  _getSlotStyle() {
    const grid = this._getLayoutPart('slotGrid');
    return {
      background: grid?.slotBgColor || 'rgba(100, 100, 100, 0.3)',
      border: grid?.slotBorderColor || '#666'
    };
  }

  /** 格子底框；overCapacity = 该格超出背包格数（队伍背包格数减少后保留下来的物品），红框提示。 */
  _renderSlotFrame(ctx, x, y, hovered, selected, overCapacity = false) {
    const style = this._getSlotStyle();
    ctx.fillStyle = hovered ? 'rgba(255, 255, 255, 0.2)' : style.background;
    ctx.fillRect(x, y, this.slotSize, this.slotSize);
    // 选中/手柄焦点只用 70% 透明黑色轻压一格，不再用亮黄框抢占战斗注意力。
    ctx.strokeStyle = selected ? 'rgba(0, 0, 0, 0.3)'
      : (overCapacity ? '#ff5a5a' : (hovered ? 'rgba(0, 0, 0, 0.3)' : style.border));
    ctx.lineWidth = overCapacity && !selected ? 2 : 1;
    ctx.strokeRect(x, y, this.slotSize, this.slotSize);
  }

  /**
   * 渲染过滤器按钮
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderFilterButtons(ctx) {
    if (!this.entity) return;
    
    const inventoryComponent = this.entity.getComponent('inventory');
    if (!inventoryComponent) return;

    for (const button of this.filterButtons) {
      const buttonX = this.x + button.x;
      const buttonY = this.y + button.y;
      const isActive = inventoryComponent.currentFilter === button.name;
      
      // 按钮背景：激活态用 activeBgColor，常态用 bgColor。
      // 两者必须分开配置，否则某个按钮的常态色被设成高亮色时会看起来"永远选中"。
      ctx.fillStyle = isActive
        ? (button.activeBgColor || 'rgba(100, 150, 255, 0.8)')
        : (button.bgColor || 'rgba(100, 100, 100, 0.5)');
      ctx.fillRect(buttonX, buttonY, button.width, button.height);
      
      // 按钮边框
      ctx.strokeStyle = isActive
        ? (button.activeBorderColor || '#6496ff')
        : (button.borderColor || '#888');
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX, buttonY, button.width, button.height);
      
      // 按钮文字
      ctx.fillStyle = button.color || '#ffffff';
      ctx.font = `${button.fontSize || 11}px Arial`;
      ctx.textAlign = 'center';
      ctx.fillText(button.label, buttonX + button.width / 2, buttonY + button.height / 2 + 4);
    }
  }

  /**
   * 渲染物品槽位
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderItemSlots(ctx) {
    if (!this.entity) return;
    
    const inventoryComponent = this.entity.getComponent('inventory');
    if (!inventoryComponent) return;

    const currentFilter = inventoryComponent.currentFilter;
    
    if (currentFilter === 'all') {
      // 显示全部：渲染所有槽位（包括空槽位）
      const totalSlots = inventoryComponent.maxSlots;
      
      for (let i = 0; i < totalSlots; i++) {
        const row = Math.floor(i / this.slotsPerRow);
        const col = i % this.slotsPerRow;
        
        // 仅渲染滚动可见区间内的行
        const visibleRow = row - this.scrollRow;
        if (visibleRow < 0) continue;
        if (visibleRow >= this.maxVisibleRows) break;
        
        const slotX = this.x + this.slotStartX + col * (this.slotSize + this.slotPadding);
        const slotY = this.y + this.slotStartY + visibleRow * (this.slotSize + this.slotPadding);
        
        const slot = inventoryComponent.getSlot(i);
        
        if (slot) {
          // 渲染有物品的槽位
          this.renderSlot(ctx, i, slotX, slotY, inventoryComponent);
        } else {
          // 渲染空槽位
          this.renderEmptySlot(ctx, slotX, slotY, i);
        }
      }
    } else {
      // 分类显示：符合条件的物品紧密排列，其余位置保留空格子，
      // 保证切换筛选时网格始终存在（匹配项为 0 时也不会整片消失）。
      const filteredItems = this.getFilteredItems(inventoryComponent);
      const totalCells = this.getTotalRows() * this.slotsPerRow;

      for (let i = 0; i < totalCells; i++) {
        const row = Math.floor(i / this.slotsPerRow);
        const col = i % this.slotsPerRow;

        const visibleRow = row - this.scrollRow;
        if (visibleRow < 0) continue;
        if (visibleRow >= this.maxVisibleRows) break;

        const slotX = this.x + this.slotStartX + col * (this.slotSize + this.slotPadding);
        const slotY = this.y + this.slotStartY + visibleRow * (this.slotSize + this.slotPadding);

        const filteredItem = filteredItems[i];
        if (filteredItem) {
          this.renderFilteredSlot(ctx, filteredItem, slotX, slotY, filteredItem.index);
        } else {
          // 占位空格子：传 -1 避免与真实槽位的悬停/选中状态冲突
          this.renderEmptySlot(ctx, slotX, slotY, -1);
        }
      }
    }
    
    // 绘制滚动条
    this.renderScrollbar(ctx);
  }

  /**
   * 渲染右侧滚动条
   * @param {CanvasRenderingContext2D} ctx
   */
  renderScrollbar(ctx) {
    // 滚动条常驻：切换分类导致内容不足一屏时也保留，避免控件忽隐忽现。
    // 不可滚动时滑块铺满轨道并降低对比度表示禁用。
    const scrollable = this.getMaxScrollRow() > 0;

    const scrollbar = this._getLayoutPart('scrollbar');
    const track = this.getScrollbarTrackRect();
    ctx.fillStyle = scrollbar?.trackColor || 'rgba(255,255,255,0.12)';
    ctx.fillRect(track.x, track.y, track.width, track.height);

    const thumb = this.getScrollbarThumbRect();
    if (this.scrollbarDragging) {
      ctx.fillStyle = 'rgba(180,200,255,0.95)';
    } else if (scrollable) {
      ctx.fillStyle = scrollbar?.thumbColor || 'rgba(180,180,180,0.8)';
    } else {
      ctx.fillStyle = scrollbar?.thumbDisabledColor || 'rgba(180,180,180,0.3)';
    }
    ctx.fillRect(thumb.x, thumb.y, thumb.width, thumb.height);
  }

  /**
   * 滚动条轨道矩形
   */
  getScrollbarTrackRect() {
    const scrollbar = this._getLayoutPart('scrollbar');
    if (scrollbar) {
      return {
        x: this.x + scrollbar.x,
        y: this.y + scrollbar.y,
        width: scrollbar.width || this.scrollbarWidth,
        height: scrollbar.height || 0
      };
    }
    const x = this.x + this.slotStartX + this.slotsPerRow * (this.slotSize + this.slotPadding) + 4;
    const y = this.y + this.slotStartY;
    const height = this.maxVisibleRows * (this.slotSize + this.slotPadding) - this.slotPadding;
    return { x, y, width: this.scrollbarWidth, height };
  }

  /**
   * 滚动条滑块矩形
   */
  getScrollbarThumbRect() {
    const track = this.getScrollbarTrackRect();
    const totalRows = this.getTotalRows();
    const visible = this.maxVisibleRows;
    const ratio = Math.min(1, visible / totalRows);
    const thumbHeight = Math.max(24, track.height * ratio);
    const maxScroll = this.getMaxScrollRow();
    const t = maxScroll > 0 ? this.scrollRow / maxScroll : 0;
    const thumbY = track.y + (track.height - thumbHeight) * t;
    return { x: track.x, y: thumbY, width: track.width, height: thumbHeight };
  }

  /**
   * 获取筛选后的物品
   * @param {InventoryComponent} inventoryComponent - 背包组件
   * @returns {Array} 筛选后的物品列表
   */
  getFilteredItems(inventoryComponent) {
    const allItems = inventoryComponent.getAllItems();
    const currentFilter = inventoryComponent.currentFilter;
    
    if (currentFilter === 'all') {
      return allItems;
    }
    
    const filter = inventoryComponent.filters[currentFilter];
    if (!filter) {
      return allItems;
    }
    
    return allItems.filter(({ slot }) => filter(slot.item));
  }

  /**
   * 渲染筛选后的槽位
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {Object} filteredItem - 筛选后的物品
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @param {number} displayIndex - 显示索引
   */
  renderFilteredSlot(ctx, filteredItem, x, y, displayIndex) {
    const { slot, index: originalIndex } = filteredItem;
    const isHovered = this.hoveredSlot === originalIndex;
    const isSelected = this.selectedSlot === originalIndex || this.focusedSlot === originalIndex;
    this._renderSlotFrame(ctx, x, y, isHovered, isSelected);
    
    // 渲染物品
    if (slot) {
      this.renderItem(ctx, slot, x, y);
    }
  }

  /**
   * 渲染空槽位
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @param {number} slotIndex - 槽位索引
   */
  renderEmptySlot(ctx, x, y, slotIndex) {
    // slotIndex < 0 表示筛选视图里的占位格子，不参与悬停/选中判定。
    // 否则它会与 hoveredSlot/selectedSlot 的初始值 -1 相等而被误判为选中（黄框）。
    const isRealSlot = slotIndex >= 0;
    const isHovered = isRealSlot && this.hoveredSlot === slotIndex;
    const isSelected = isRealSlot && (this.selectedSlot === slotIndex || this.focusedSlot === slotIndex);
    this._renderSlotFrame(ctx, x, y, isHovered, isSelected);
  }

  /**
   * 渲染单个槽位
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {number} slotIndex - 槽位索引
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @param {InventoryComponent} inventoryComponent - 背包组件
   */
  renderSlot(ctx, slotIndex, x, y, inventoryComponent) {
    const slot = inventoryComponent.getSlot(slotIndex);
    const isHovered = this.hoveredSlot === slotIndex;
    const isSelected = this.selectedSlot === slotIndex || this.focusedSlot === slotIndex;
    // 物品所在格超出背包格数：红框提示（格数减少后保留的物品，整理后回到正常格）
    const capacity = inventoryComponent.capacitySlots;
    const overCapacity = Number.isFinite(capacity) && slotIndex >= capacity;
    this._renderSlotFrame(ctx, x, y, isHovered, isSelected, overCapacity);
    
    // 渲染物品
    if (slot) {
      this.renderItem(ctx, slot, x, y);
    }
  }

  /**
   * 渲染物品
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {ItemStack} itemStack - 物品堆叠
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   */
  renderItem(ctx, itemStack, x, y) {
    const item = itemStack.item;
    
    // 物品背景（根据稀有度）
    const rarityColors = ['#ffffff', '#1eff00', '#0070dd', '#a335ee', '#ff8000'];
    ctx.fillStyle = rarityColors[item.rarity] || '#ffffff';
    ctx.globalAlpha = 0.3;
    ctx.fillRect(x + 2, y + 2, this.slotSize - 4, this.slotSize - 4);
    ctx.globalAlpha = 1.0;
    
    // 物品图标
    const iconDrawn = this.drawItemIcon(ctx, item, x, y, this.slotSize);
    
    if (!iconDrawn) {
      // 没有专用图标，使用文字
      ctx.fillStyle = '#ffffff';
      ctx.font = '12px Arial';
      ctx.textAlign = 'center';
      const iconText = item.name.substring(0, 2);
      ctx.fillText(iconText, x + this.slotSize / 2, y + this.slotSize / 2 + 4);
    }
    
    // 数量显示
    if (itemStack.quantity > 1) {
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px Arial';
      ctx.textAlign = 'right';
      ctx.fillText(itemStack.quantity.toString(), x + this.slotSize - 2, y + this.slotSize - 2);
    }
  }

  /**
   * 绘制物品图标
   * @returns {boolean} 是否成功绘制了图标
   */
  drawItemIcon(ctx, item, x, y, size) {
    const cx = x + size / 2;
    const cy = y + size / 2;
    return ItemIconRenderer.drawIcon(ctx, item, cx, cy, size);
  }

  /**
   * 手柄焦点 tooltip 是否允许显示：
   * ①手柄真实连接（纯鼠标环境打开背包时 focusedSlot 固定在 0 号格，
   *   不做此校验会导致「悬停任何非格子区域都弹出 0 号格物品的提示框」）；
   * ②鼠标当前位置不在背包内容上（鼠标悬停/移动中视为鼠标操作，焦点提示让位）。
   * @returns {boolean}
   */
  _isGamepadFocusTooltipAllowed() {
    if (this._inputManager?.isGamepadConnected?.() !== true) return false;
    return !this.containsPoint(this.mouseX ?? -1, this.mouseY ?? -1);
  }

  /**
   * 手柄焦点槽位的格子锚点（渲染坐标）；滚动出可视区时返回 null（不显示 tooltip）。
   * @param {number} slotIndex
   * @returns {{x: number, y: number}|null}
   */
  _getFocusedSlotAnchor(slotIndex) {
    if (!Number.isInteger(slotIndex) || slotIndex < 0) return null;
    const row = Math.floor(slotIndex / this.slotsPerRow);
    const visibleRow = row - (this.scrollRow || 0);
    if (visibleRow < 0 || visibleRow >= this.maxVisibleRows) return null;
    const col = slotIndex % this.slotsPerRow;
    return {
      x: this.x + this.slotStartX + col * (this.slotSize + this.slotPadding),
      y: this.y + this.slotStartY + visibleRow * (this.slotSize + this.slotPadding)
    };
  }

  /**
   * 渲染物品提示框
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderItemTooltip(ctx) {
    if (!this.showTooltip && !this.longPressShowTooltip) return;
    if (!this.entity) return;

    const inventoryComponent = this.entity.getComponent('inventory');
    if (!inventoryComponent) return;

    // 提示目标三优先级：长按（触屏）> 鼠标悬停 > 手柄焦点。
    // 手柄焦点即时显示（无悬停延迟），锚定在焦点格子旁——与鼠标悬停信息完全一致。
    let slotIndex = this.hoveredSlot;
    let gamepadFocusMode = false;
    if (this.longPressShowTooltip && this.longPressSlot >= 0) {
      slotIndex = this.longPressSlot;
    } else if (slotIndex === -1 && this.focusedSlot >= 0 && this._isGamepadFocusTooltipAllowed()) {
      const pos = this._getFocusedSlotAnchor(this.focusedSlot);
      if (!pos) return;
      slotIndex = this.focusedSlot;
      gamepadFocusMode = true;
    }
    if (slotIndex === -1 || slotIndex == null) return;
    // 悬停延迟：桌面鼠标悬停需 tooltipDelay 秒；长按与手柄焦点直接显示
    if (!this.longPressShowTooltip && !gamepadFocusMode && this.hoverTime < this.tooltipDelay) return;

    const slot = inventoryComponent.getSlot(slotIndex);
    if (!slot) return;

    const item = slot.item;
    const tooltipWidth = 280;
    const isTool = typeof item.toolType === 'string' && item.toolType.length > 0;
    // 声明了耐久（maxDurability > 0）的工具才有耐久/损坏行；未声明耐久的工具只有功能与采集速度两行
    const toolLineCount = isTool
      ? (Number(item.maxDurability) > 0 ? (Number(item.durability) <= 0 ? 4 : 3) : 2)
      : 0;
    const tooltipHeight = 200 + toolLineCount * 14;

    // 获取canvas尺寸
    const canvas = document.getElementById('gameCanvas');
    const canvasWidth = canvas ? canvas.width : 800;
    const canvasHeight = canvas ? canvas.height : 600;

    // 固定到屏幕中上部信息区（与战场信息弹窗同槽位），避免跟随鼠标遮挡战斗。
    // 使用 Canvas 逻辑尺寸；DOM 背板存在 DPR 时不能直接读 canvas.width。
    const viewWidth = Number(ctx.canvas?.logicalWidth) || canvasWidth;
    const viewHeight = Number(ctx.canvas?.logicalHeight) || canvasHeight;
    let tooltipX = Math.round((viewWidth - tooltipWidth) / 2);
    let tooltipY = 92;
    if (tooltipY + tooltipHeight > viewHeight - 12) {
      tooltipY = Math.max(12, viewHeight - tooltipHeight - 12);
    }
    
    // 提示框背景
    ctx.fillStyle = 'rgba(0, 0, 0, 0.95)';
    ctx.fillRect(tooltipX, tooltipY, tooltipWidth, tooltipHeight);
    
    // 提示框边框
    const rarityColors = ['#ffffff', '#1eff00', '#0070dd', '#a335ee', '#ff8000'];
    ctx.strokeStyle = rarityColors[item.rarity] || '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(tooltipX, tooltipY, tooltipWidth, tooltipHeight);

    let yOffset = 20;
    
    // 物品名称
    ctx.fillStyle = rarityColors[item.rarity] || '#ffffff';
    ctx.font = 'bold 14px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(item.name, tooltipX + 10, tooltipY + yOffset);
    yOffset += 20;
    
    // 物品类型和稀有度
    ctx.fillStyle = '#cccccc';
    ctx.font = '11px Arial';
    const rarityNames = ['普通', '不凡', '稀有', '史诗', '传说'];
    const typeNames = {
      'consumable': '消耗品',
      'material': '材料',
      'equipment': '装备',
      'quest': '任务物品'
    };
    const typeName = typeNames[item.type] || item.type;
    const rarityName = rarityNames[item.rarity] || '未知';
    ctx.fillText(`${typeName} | ${rarityName}`, tooltipX + 10, tooltipY + yOffset);
    yOffset += 15;
    
    // 数量
    if (slot.quantity > 1) {
      ctx.fillStyle = '#ffff00';
      ctx.fillText(`数量: ${slot.quantity}`, tooltipX + 10, tooltipY + yOffset);
      yOffset += 15;
    }
    
    // 物品描述
    if (item.description) {
      ctx.fillStyle = '#aaaaaa';
      ctx.font = '10px Arial';
      yOffset += 5;
      this.wrapText(ctx, item.description, tooltipX + 10, tooltipY + yOffset, tooltipWidth - 20, 12);
      yOffset += 30;
    }
    
    // 物品效果（消耗品）
    if (item.effect && item.usable) {
      ctx.fillStyle = '#00ff00';
      ctx.font = '11px Arial';
      ctx.fillText('使用效果:', tooltipX + 10, tooltipY + yOffset);
      yOffset += 15;
      
      ctx.fillStyle = '#ffffff';
      ctx.font = '10px Arial';
      let effectText = '';
      
      switch (item.effect.type) {
        case 'heal':
          effectText = `恢复 ${item.effect.value} 点生命值`;
          break;
        case 'restore_mana':
          effectText = `恢复 ${item.effect.value} 点魔法值`;
          break;
        case 'buff':
          effectText = `提升 ${item.effect.stat} ${Math.round(item.effect.value * 100)}%，持续 ${item.effect.duration} 秒`;
          break;
        default:
          effectText = '特殊效果';
      }
      
      ctx.fillText(effectText, tooltipX + 15, tooltipY + yOffset);
      yOffset += 15;
    }
    
    // 装备属性（如果是装备）
    if (item.type === 'equipment' && item.stats) {
      ctx.fillStyle = '#ffff00';
      ctx.font = '11px Arial';
      ctx.fillText('装备属性:', tooltipX + 10, tooltipY + yOffset);
      yOffset += 15;
      
      ctx.fillStyle = '#ffffff';
      ctx.font = '10px Arial';
      
      if (item.stats.attack) {
        ctx.fillText(`攻击力: +${item.stats.attack}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.defense) {
        ctx.fillText(`防御力: +${item.stats.defense}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.maxHp) {
        ctx.fillText(`生命值: +${item.stats.maxHp}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.maxMp) {
        ctx.fillText(`魔法值: +${item.stats.maxMp}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.speed) {
        ctx.fillText(`速度: +${item.stats.speed}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
    }
    
    // 工具属性：功能、耐久和速度属于定义/实例状态，只读展示。
    // 声明了耐久（maxDurability > 0）的工具才展示耐久与损坏提示；未声明耐久的工具没有耐久属性。
    if (isTool) {
      const maxDurability = Number(item.maxDurability) || 0;
      const durability = Math.max(0, Number(item.durability) || 0);
      ctx.fillStyle = '#7fd6ff';
      ctx.font = '10px Arial';
      ctx.fillText(`功能: ${item.functionDescription || `用于${item.toolType}`}`, tooltipX + 10, tooltipY + yOffset);
      yOffset += 14;
      if (maxDurability > 0) {
        ctx.fillStyle = durability <= 0 ? '#ff7777' : '#ffffff';
        ctx.fillText(`耐久: ${durability}/${maxDurability}`, tooltipX + 10, tooltipY + yOffset);
        yOffset += 14;
      }
      ctx.fillStyle = '#a9e59b';
      ctx.fillText(`采集速度: ×${Number(item.gatherSpeed) > 0 ? item.gatherSpeed : 1}`, tooltipX + 10, tooltipY + yOffset);
      yOffset += 14;
      if (maxDurability > 0 && durability <= 0) {
        ctx.fillStyle = '#ff7777';
        ctx.fillText('工具已损坏，可锻造修复', tooltipX + 10, tooltipY + yOffset);
        yOffset += 14;
      }
    }

    // 特殊属性（穿刺、多重箭等）
    if (item.pierce) {
      ctx.fillStyle = '#ff8800';
      ctx.font = '10px Arial';
      ctx.fillText(`穿刺: ${item.pierce}`, tooltipX + 15, tooltipY + yOffset);
      yOffset += 12;
    }
    if (item.multishot) {
      ctx.fillStyle = '#ff8800';
      ctx.font = '10px Arial';
      ctx.fillText(`多重箭: ${item.multishot}`, tooltipX + 15, tooltipY + yOffset);
      yOffset += 12;
    }
    
    // 攻击间隔（武器特有属性）：显示词条生效后的实际值（如狼牙 3-1.5=1.5秒）
    const speedReduce = item.attackSpeedReduce;
    const baseInterval = item.attackSpeed != null ? item.attackSpeed : 3;
    const reduceApplies = item.attackSpeed == null
      && speedReduce && Number(speedReduce.reduceSec) > 0
      && baseInterval >= (Number(speedReduce.thresholdSec) > 0 ? Number(speedReduce.thresholdSec) : 1);
    if (item.attackSpeed != null || item.subType === 'mainhand' || item.subType === 'offhand' || item.subType === 'weapon') {
      ctx.fillStyle = '#ffaa00';
      ctx.font = '10px Arial';
      if (reduceApplies) {
        const resolvedInterval = Math.max(Number(speedReduce.minSec) || 0, baseInterval - Number(speedReduce.reduceSec));
        ctx.fillText(`攻击间隔: ${resolvedInterval}秒 (${baseInterval}-${speedReduce.reduceSec})`, tooltipX + 15, tooltipY + yOffset);
      } else {
        ctx.fillText(`攻击间隔: ${baseInterval}秒`, tooltipX + 15, tooltipY + yOffset);
      }
      yOffset += 12;
    }

    // 条件加速词条（如狼牙：攻击间隔慢于1秒时缩短1.5秒）
    if (item.attackSpeedReduce && item.attackSpeedReduce.reduceSec > 0) {
      const threshold = item.attackSpeedReduce.thresholdSec ?? 1;
      ctx.fillStyle = '#66ffcc';
      ctx.font = '10px Arial';
      ctx.fillText(`攻速强化: 攻击间隔慢于${threshold}秒时，缩短${item.attackSpeedReduce.reduceSec}秒`, tooltipX + 15, tooltipY + yOffset);
      yOffset += 12;
    }
    
    // 物品价值
    if (item.value) {
      ctx.fillStyle = '#ffaa00';
      ctx.font = '10px Arial';
      ctx.fillText(`价值: ${item.value} 金币`, tooltipX + 10, tooltipY + tooltipHeight - 15);
    }
  }

  /**
   * 文字换行
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {string} text - 文本
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @param {number} maxWidth - 最大宽度
   * @param {number} lineHeight - 行高
   */
  wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    const words = text.split('');
    let line = '';
    let currentY = y;

    for (let i = 0; i < words.length; i++) {
      const testLine = line + words[i];
      const metrics = ctx.measureText(testLine);
      const testWidth = metrics.width;

      if (testWidth > maxWidth && i > 0) {
        ctx.fillText(line, x, currentY);
        line = words[i];
        currentY += lineHeight;
      } else {
        line = testLine;
      }
    }
    ctx.fillText(line, x, currentY);
  }

  /**
   * 渲染右键菜单
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderContextMenu(ctx) {
    if (!this.contextMenu.visible) return;
    
    const menuWidth = 100;
    const menuHeight = this.contextMenu.options.length * 25;
    
    // 菜单背景
    ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
    ctx.fillRect(this.contextMenu.x, this.contextMenu.y, menuWidth, menuHeight);
    
    // 菜单边框
    ctx.strokeStyle = '#666';
    ctx.lineWidth = 1;
    ctx.strokeRect(this.contextMenu.x, this.contextMenu.y, menuWidth, menuHeight);
    
    // 菜单选项
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'left';
    
    for (let i = 0; i < this.contextMenu.options.length; i++) {
      const option = this.contextMenu.options[i];
      const optionY = this.contextMenu.y + (i + 1) * 20;
      ctx.fillText(option.label, this.contextMenu.x + 10, optionY);
    }
  }

  /**
   * 渲染拖拽中的物品
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderDraggedItem(ctx) {
    if (!this.draggedItem) return;
    
    // 这里可以渲染正在拖拽的物品
    // 暂时省略实现
  }

  /**
   * 处理鼠标移动事件
   * @param {number} x - 鼠标X坐标
   * @param {number} y - 鼠标Y坐标
   */
  handleMouseMove(x, y) {
    if (!this.visible) return;

    // 保存鼠标位置
    this.mouseX = x;
    this.mouseY = y;

    // 滚动条拖动中：根据 Y 位移换算滚动行
    if (this.scrollbarDragging) {
      const track = this.getScrollbarTrackRect();
      const thumb = this.getScrollbarThumbRect();
      const usable = track.height - thumb.height;
      const maxScroll = this.getMaxScrollRow();
      if (usable > 0 && maxScroll > 0) {
        const dy = y - this.scrollbarDragStartY;
        const deltaRow = Math.round((dy / usable) * maxScroll);
        this.scrollRow = this.scrollbarDragStartRow + deltaRow;
        this.clampScroll();
      }
      return;
    }

    this.hoveredSlot = -1;

    // 检查是否悬停在物品槽上
    if (this.entity) {
      const inventoryComponent = this.entity.getComponent('inventory');
      if (inventoryComponent) {
        const slotIndex = this.getSlotAtPosition(x, y);
        if (slotIndex >= 0 && slotIndex < inventoryComponent.maxSlots) {
          this.hoveredSlot = slotIndex;
        }
      }
    }
  }

  /**
   * 结束滚动条拖动（鼠标/触摸抬起时调用）
   */
  endScrollbarDrag() {
    this.scrollbarDragging = false;
  }

  /**
   * 处理鼠标点击事件
   * @param {number} x - 鼠标X坐标
   * @param {number} y - 鼠标Y坐标
   * @param {string} button - 鼠标按钮 ('left' | 'right')
   * @returns {boolean} 是否处理了点击事件
   */
  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || !this.containsPoint(x, y)) return false;

    // 检查右键菜单点击
    if (this.contextMenu.visible) {
      if (this.handleContextMenuClick(x, y)) {
        return true;
      }
      // 点击菜单外部，隐藏菜单
      this.contextMenu.visible = false;
    }

    // 滚动条交互（仅当需要滚动时）
    if (button === 'left' && this.getTotalRows() > this.maxVisibleRows) {
      const track = this.getScrollbarTrackRect();
      const onTrackX = x >= track.x - 4 && x <= track.x + track.width + 4;
      if (onTrackX && y >= track.y && y <= track.y + track.height) {
        const thumb = this.getScrollbarThumbRect();
        if (y >= thumb.y && y <= thumb.y + thumb.height) {
          // 按住滑块开始拖动
          this.scrollbarDragging = true;
          this.scrollbarDragStartY = y;
          this.scrollbarDragStartRow = this.scrollRow;
        } else {
          // 点击轨道：按页翻动
          this.scrollBy(y < thumb.y ? -this.maxVisibleRows : this.maxVisibleRows);
        }
        return true;
      }
    }

    // 检查过滤器按钮点击
    for (const filterButton of this.filterButtons) {
      const buttonX = this.x + filterButton.x;
      const buttonY = this.y + filterButton.y;
      
      if (x >= buttonX && x <= buttonX + filterButton.width &&
          y >= buttonY && y <= buttonY + filterButton.height) {
        this.setFilter(filterButton.name);
        return true;
      }
    }

    // 检查物品详情按钮点击（移动端）
    if (this.itemDetailSlot >= 0 && this.itemDetailButtons.length > 0) {
      for (const btn of this.itemDetailButtons) {
        if (x >= btn.x && x <= btn.x + btn.width && y >= btn.y && y <= btn.y + btn.height) {
          if (btn.action === 'equip') {
            this.handleSlotLeftClick(this.itemDetailSlot, true);
          } else if (btn.action === 'use') {
            this.useItem(this.itemDetailSlot);
          } else if (btn.action === 'repair') {
            this.repairItem(this.itemDetailSlot);
          } else if (btn.action === 'drop') {
            this.dropItem(this.itemDetailSlot);
          }
          this.itemDetailSlot = -1;
          this.itemDetailButtons = [];
          return true;
        }
      }
      // 点击了详情面板外区域，关闭详情
      this.itemDetailSlot = -1;
      this.itemDetailButtons = [];
      return true;
    }

    // 检查物品槽点击
    const slotIndex = this.getSlotAtPosition(x, y);
    if (slotIndex >= 0) {
      if (button === 'left') {
        // 拖拽互传（M4-3，2026-12-07 D8/D11）：有物品的格子先交给组合面板登记拖拽候选；
        // 桌面端的即时动作（装备/使用）改由组合面板在「松开且未拖动」时触发。
        // 签名 (slotIndex, x, y)——与 BackpackPanel 的 onItemPress 回调一致（2026-12-12 修复：
        // 此前传对象 {slotIndex,x,y}，回调按位置取参把整个对象当 slotIndex，登记永远失败，
        // 拖拽从不启动，点击全靠「未登记回退」即时执行）
        const stackItem = this.entity?.getComponent?.('inventory')?.getSlot?.(slotIndex)?.item;
        const dragRegistered = !!this.onItemPress && !!stackItem
          && this.onItemPress(slotIndex, x, y) === true;
        if (!dragRegistered) console.log(`[Drag] 格子按下未登记 slot=${slotIndex} item=${stackItem?.id || '空'} onItemPress=${typeof this.onItemPress}`);
        if (!this.showTooltip) {
          // 移动端：不立即使用/装备，进入长按检测模式
          // 短按释放 → update() 中执行 handleSlotLeftClick
          // 长按 1 秒 → 显示 tooltip，释放关闭
          this.longPressSlot = slotIndex;
          this.longPressStart = performance.now();
          this.longPressActive = false;
          this.longPressShowTooltip = false;
        } else if (!dragRegistered) {
          // 桌面端：直接使用/装备（未接入拖拽时的旧行为）
          this.handleSlotLeftClick(slotIndex);
        }
      } else if (button === 'right') {
        this.handleSlotRightClick(slotIndex, x, y);
      }
      return true;
    }

    return true;
  }

  /**
   * 处理右键菜单点击
   * @param {number} x - 鼠标X坐标
   * @param {number} y - 鼠标Y坐标
   * @returns {boolean} 是否处理了点击
   */
  handleContextMenuClick(x, y) {
    if (!this.contextMenu.visible) return false;
    
    const menuWidth = 100;
    const menuHeight = this.contextMenu.options.length * 25;
    
    // 检查是否点击在菜单内
    if (x < this.contextMenu.x || x > this.contextMenu.x + menuWidth ||
        y < this.contextMenu.y || y > this.contextMenu.y + menuHeight) {
      return false;
    }
    
    // 计算点击的选项索引
    const relativeY = y - this.contextMenu.y;
    const optionIndex = Math.floor(relativeY / 25);
    
    if (optionIndex >= 0 && optionIndex < this.contextMenu.options.length) {
      const option = this.contextMenu.options[optionIndex];
      const slotIndex = this.contextMenu.slotIndex;
      
      Logger.log(`点击菜单选项: ${option.label}, 槽位: ${slotIndex}`);
      
      // 执行对应操作
      switch (option.action) {
        case 'use':
          this.useItem(slotIndex);
          break;
        case 'repair':
          this.repairItem(slotIndex);
          break;
        case 'drop':
          this.dropItem(slotIndex);
          break;
      }
      
      // 隐藏菜单
      this.contextMenu.visible = false;
      return true;
    }
    
    return false;
  }

  /**
   * 丢弃物品
   * @param {number} slotIndex - 槽位索引
   */
  dropItem(slotIndex) {
    const inventory = this.entity?.getComponent?.('inventory');
    const stack = inventory?.getSlot?.(slotIndex);
    if (!stack?.item || !this.onIntent) return;
    const item = stack.item;
    Logger.log(`丢弃物品: ${item.name}`);
    return this.onIntent('item.drop', {
      itemId: item.id,
      instanceId: item.instanceId || null,
      quantity: 1
    });
  }

  repairItem(slotIndex) {
    const inventory = this.entity?.getComponent?.('inventory');
    const item = inventory?.getSlot?.(slotIndex)?.item;
    if (!item?.instanceId || !this.onIntent) return;
    const maxDurability = Number(item.maxDurability) || 0;
    if (maxDurability <= 0 || Number(item.durability) >= maxDurability) return;
    return this.onIntent('item.repair', {
      itemId: item.id,
      instanceId: item.instanceId
    });
  }

  /**
   * 获取指定位置的槽位索引
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @returns {number} 槽位索引，-1表示无效
   */
  getSlotAtPosition(x, y) {
    const relativeX = x - this.x - this.slotStartX;
    const relativeY = y - this.y - this.slotStartY;
    
    if (relativeX < 0 || relativeY < 0) return -1;
    
    const col = Math.floor(relativeX / (this.slotSize + this.slotPadding));
    const visibleRow = Math.floor(relativeY / (this.slotSize + this.slotPadding));
    
    if (col >= this.slotsPerRow || visibleRow >= this.maxVisibleRows) return -1;
    
    const slotX = col * (this.slotSize + this.slotPadding);
    const slotY = visibleRow * (this.slotSize + this.slotPadding);
    
    // 检查是否在槽位内部
    if (relativeX >= slotX && relativeX <= slotX + this.slotSize &&
        relativeY >= slotY && relativeY <= slotY + this.slotSize) {
      
      // 加上滚动偏移得到真实行号
      const actualRow = visibleRow + this.scrollRow;
      const displayIndex = actualRow * this.slotsPerRow + col;
      
      if (this.entity) {
        const inventoryComponent = this.entity.getComponent('inventory');
        if (inventoryComponent) {
          const currentFilter = inventoryComponent.currentFilter;
          
          if (currentFilter === 'all') {
            // 显示全部时，直接返回槽位索引
            return displayIndex < inventoryComponent.maxSlots ? displayIndex : -1;
          } else {
            // 分类模式时，返回筛选后物品的原始索引
            const filteredItems = this.getFilteredItems(inventoryComponent);
            if (displayIndex < filteredItems.length) {
              return filteredItems[displayIndex].index;
            }
          }
        }
      }
    }
    
    return -1;
  }

  /**
   * 兼容旧调用：详情展示统一交给组合 BackpackPanel 的操作菜单。
   * @param {number} slotIndex
   * @returns {boolean}
   */
  openItemDetail(slotIndex) {
    return this.requestItemActionMenu(slotIndex);
  }

  /**
   * 渲染物品详情面板（移动端）
   * @param {CanvasRenderingContext2D} ctx
   */
  renderItemDetailPanel(ctx) {
    if (this.itemDetailSlot < 0 || !this.entity) return;
    const inv = this.entity.getComponent('inventory');
    if (!inv) return;
    const slot = inv.getSlot(this.itemDetailSlot);
    if (!slot || !slot.item) { this.itemDetailSlot = -1; return; }
    const item = slot.item;

    // 面板位置：屏幕中上部信息区（与桌面 tooltip 同一槽位）。
    const isTool = typeof item.toolType === 'string' && item.toolType.length > 0;
    const pw = 280;
    // 声明了耐久（maxDurability > 0）的工具才展示耐久行与修复入口；未声明耐久的工具（如破旧斧头/旧剥皮刀）永久可用
    const hasDurability = isTool && Number(item.maxDurability) > 0;
    const isRepairable = hasDurability && item.instanceId
      && Number(item.durability) < Number(item.maxDurability);
    const statKeys = ['attack', 'defense', 'maxHp', 'maxMp', 'speed'];
    const statLineCount = item.stats
      ? statKeys.filter(key => Number(item.stats[key]) !== 0).length
      : 0;
    const effectLineCount = item.effect ? 1 : 0;
    const toolLineCount = isTool ? 2 + (hasDurability ? 1 : 0) : 0;
    // 名称 18 + 各信息行 14 + 底部按钮区 44 + 上下留白 20。
    const ph = 18 + (statLineCount + effectLineCount + toolLineCount) * 14 + 44 + 20;
    const viewWidth = Number(ctx.canvas?.logicalWidth) || this.x + this.width;
    const viewHeight = Number(ctx.canvas?.logicalHeight) || this.y + this.height;
    const px = Math.round((viewWidth - pw) / 2);
    const py = Math.max(12, Math.min(92, viewHeight - ph - 12));

    ctx.save();
    // 背景
    ctx.fillStyle = 'rgba(0, 0, 0, 0.92)';
    ctx.fillRect(px, py, pw, ph);
    const rarityColors = ['#ffffff', '#1eff00', '#0070dd', '#a335ee', '#ff8000'];
    ctx.strokeStyle = rarityColors[item.rarity] || '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);

    let yOff = 18;
    // 名称
    ctx.fillStyle = rarityColors[item.rarity] || '#ffffff';
    ctx.font = 'bold 13px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(item.name, px + 10, py + yOff);
    yOff += 18;

    // 属性
    ctx.fillStyle = '#cccccc';
    ctx.font = '11px Arial';
    if (item.stats) {
      const statLabels = { attack: '攻击', defense: '防御', maxHp: '生命', maxMp: '魔法', speed: '速度' };
      for (const k of Object.keys(statLabels)) {
        if (item.stats[k]) {
          ctx.fillText(`${statLabels[k]}: +${item.stats[k]}`, px + 10, py + yOff);
          yOff += 14;
        }
      }
    }
    if (item.effect) {
      const effectText = item.effect.type === 'heal' ? `回复 ${item.effect.value} 生命`
        : item.effect.type === 'restore_mana' ? `回复 ${item.effect.value} 魔法`
        : '特殊效果';
      ctx.fillStyle = '#00ff00';
      ctx.fillText(effectText, px + 10, py + yOff);
      yOff += 14;
    }

    if (isTool) {
      ctx.fillStyle = '#7fd6ff';
      ctx.fillText(`功能: ${item.functionDescription || `用于${item.toolType}`}`, px + 10, py + yOff);
      yOff += 14;
      if (hasDurability) {
        ctx.fillStyle = Number(item.durability) <= 0 ? '#ff7777' : '#ffffff';
        ctx.fillText(`耐久: ${Math.max(0, Number(item.durability) || 0)}/${Number(item.maxDurability) || 0}`, px + 10, py + yOff);
        yOff += 14;
      }
      ctx.fillStyle = '#a9e59b';
      ctx.fillText(`采集速度: ×${Number(item.gatherSpeed) > 0 ? item.gatherSpeed : 1}`, px + 10, py + yOff);
      yOff += 14;
    }

    // 按钮：装备/使用 + 丢弃
    const btnY = py + ph - 32;
    const btnH = 24;
    this.itemDetailButtons = [];

    if (isRepairable) {
      const b1 = { label: '锻造修复', action: 'repair', x: px + 12, y: btnY, width: 92, height: btnH };
      const b2 = { label: '丢弃', action: 'drop', x: px + 120, y: btnY, width: 70, height: btnH };
      this.itemDetailButtons.push(b1, b2);
    } else if (item.type === 'equipment' || item.type === 'tool') {
      const b1 = { label: '装备', action: 'equip', x: px + 30, y: btnY, width: 84, height: btnH };
      const b2 = { label: '丢弃', action: 'drop', x: px + 132, y: btnY, width: 84, height: btnH };
      this.itemDetailButtons.push(b1, b2);
    } else if (item.type === 'consumable' && item.usable) {
      const b1 = { label: '使用', action: 'use', x: px + 30, y: btnY, width: 84, height: btnH };
      const b2 = { label: '丢弃', action: 'drop', x: px + 132, y: btnY, width: 84, height: btnH };
      this.itemDetailButtons.push(b1, b2);
    } else {
      const b1 = { label: '丢弃', action: 'drop', x: px + 98, y: btnY, width: 84, height: btnH };
      this.itemDetailButtons.push(b1);
    }

    // 绘制按钮
    for (const btn of this.itemDetailButtons) {
      ctx.fillStyle = 'rgba(80, 130, 200, 0.8)';
      ctx.fillRect(btn.x, btn.y, btn.width, btn.height);
      ctx.strokeStyle = '#aaccff';
      ctx.lineWidth = 1;
      ctx.strokeRect(btn.x, btn.y, btn.width, btn.height);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(btn.label, btn.x + btn.width / 2, btn.y + btn.height / 2 + 4);
    }

    ctx.restore();
  }

  /**
   * 处理槽位左键点击
   * @param {number} slotIndex - 槽位索引
   */
  handleSlotLeftClick(slotIndex) {
    this.selectedSlot = slotIndex;
    Logger.log(`选中槽位: ${slotIndex}`);
    const inventory = this.entity?.getComponent?.('inventory');
    const stack = inventory?.getSlot?.(slotIndex);
    if (!stack?.item || !this.onIntent) return;
    const item = stack.item;
    if (item.type === 'equipment') {
      Logger.log(`尝试装备物品: ${item.name}, subType: ${item.subType}`);
      return this.onIntent('item.equip', {
        itemId: item.id,
        instanceId: item.instanceId || null
      });
    }
    if (item.type === 'consumable' && item.usable) return this.useItem(slotIndex);
  }

  /**
   * 使用物品
   * @param {number} slotIndex - 槽位索引
   */
  useItem(slotIndex) {
    const inventory = this.entity?.getComponent?.('inventory');
    const stack = inventory?.getSlot?.(slotIndex);
    if (!stack?.item?.usable || !this.onIntent) return;
    const item = stack.item;
    if (this.canUseItem && !this.canUseItem(item)) {
      Logger.log(`物品 ${item.name} 暂时无法使用`);
      return;
    }
    Logger.log(`使用物品: ${item.name}`);
    return this.onIntent('item.use', {
      itemId: item.id,
      instanceId: item.instanceId || null,
      quantity: 1
    });
  }

  /**
   * 桌面右键打开与移动端/手柄共用的详情操作菜单。
   * @param {number} slotIndex - 背包真实槽位索引
   * @returns {boolean}
   */
  handleSlotRightClick(slotIndex) {
    return this.requestItemActionMenu(slotIndex);
  }

  /**
   * 只向外层菜单发送稳定身份，避免异步命令完成后对变更后的槽位误操作。
   * @param {number} slotIndex - 背包真实槽位索引
   * @returns {boolean}
   */
  requestItemActionMenu(slotIndex) {
    const inventory = this.entity?.getComponent?.('inventory');
    const item = inventory?.getSlot?.(slotIndex)?.item || null;
    if (!item || !this.onItemActionMenu) return false;
    this.selectedSlot = slotIndex;
    return this.onItemActionMenu({
      kind: 'inventory',
      slotIndex,
      itemId: item.id,
      instanceId: item.instanceId ?? null
    }) === true;
  }

  /**
   * 设置过滤器
   * @param {string} filterName - 过滤器名称
   */
  setFilter(filterName) {
    if (!this.entity) return;
    
    const inventoryComponent = this.entity.getComponent('inventory');
    if (inventoryComponent) {
      inventoryComponent.setFilter(filterName);
      // 切换分类后回到首行，避免沿用上一分类的滚动位置而显示空白区域
      this.scrollRow = 0;
      this.hoveredSlot = -1;
      this.selectedSlot = -1;

      if (this.onFilterChange) {
        this.onFilterChange(filterName);
      }
    }
  }

  /**
   * 切换面板显示状态
   */
  toggle() {
    this.visible = !this.visible;
  }

  /**
   * 显示面板
   */
  show() {
    this.visible = true;
  }

  /**
   * 隐藏面板
   */
  hide() {
    this.visible = false;
    this.contextMenu.visible = false;
  }

  /**
   * 计算属性变化
   * @param {Object} oldStats - 旧属性
   * @param {Object} newStats - 新属性组件
   * @returns {Object} 属性变化对象
   */
  calculateStatChanges(oldStats, newStats) {
    if (!oldStats || !newStats) return {};
    
    const changes = {};
    const statNames = {
      attack: '攻击',
      defense: '防御',
      maxHp: '生命',
      maxMp: '魔法',
      speed: '速度'
    };
    
    for (const stat in statNames) {
      const diff = newStats[stat] - oldStats[stat];
      if (diff !== 0) {
        changes[stat] = {
          name: statNames[stat],
          value: diff
        };
      }
    }
    
    return changes;
  }

  /**
   * 显示装备通知
   * @param {string} equipName - 装备的物品名称
   * @param {string} unequipName - 卸下的物品名称
   * @param {Object} statChanges - 属性变化
   * @param {boolean} isEquip - 是否是装备操作
   * @param {Object} [info] - 结构化变更信息 { slot, item, oldItem, action }，
   *   随 onEquipmentChange 一并回传，供上层派发事件（如"装备武器后刷怪"的触发器）
   */
  showEquipmentNotification(equipName, unequipName, statChanges, isEquip, info = null) {
    // 构建通知消息
    let messages = [];
    
    if (isEquip) {
      messages.push(`装备了 ${equipName}`);
      if (unequipName) {
        messages.push(`卸下了 ${unequipName}`);
      }
    } else {
      messages.push(`卸下了 ${unequipName || equipName}`);
    }
    
    // 添加属性变化
    const changeTexts = [];
    for (const stat in statChanges) {
      const change = statChanges[stat];
      if (change.value > 0) {
        changeTexts.push(`${change.name} +${change.value}`);
      } else {
        changeTexts.push(`${change.name} ${change.value}`);
      }
    }
    
    if (changeTexts.length > 0) {
      messages.push(changeTexts.join(' '));
    }
    
    // 输出到控制台
    Logger.log('装备变化:', messages.join(' | '));
    
    // 触发通知回调
    if (this.onEquipmentChange) {
      this.onEquipmentChange(messages, info);
    }
  }
}