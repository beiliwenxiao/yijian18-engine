/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

import { UIElement } from './UIElement.js';
import { PlayerInfoPanel } from './PlayerInfoPanel.js';
import { InventoryPanel } from './InventoryPanel.js';
import { PadButton } from '../core/input/Xbox360Profile.js';
import { UiNavStickReader } from '../core/input/UiNavStickReader.js';

const RARITY_COLORS = ['#ffffff', '#1eff00', '#0070dd', '#a335ee', '#ff8000'];

/**
 * 单一背包面板：组合角色属性、已装备物品和背包物品。
 * 外层位置与尺寸由 UIEditor 的 backpackPanel 配置控制；内部部件由
 * PanelEditor 的 backpackPanel.parts 通过 section 分区控制。
 *
 * 亲卫成员列为独立面板（CompanionListPanel），与本面板互不嵌套；
 * 数据交互仅限「选中亲卫」：左侧角色区跟随展示，装备意图注入 targetId。
 */
export class BackpackPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 20,
      y: options.y || 20,
      width: options.width || 900,
      height: options.height || 520,
      visible: options.visible || false,
      // 弹窗层：高于底部技能栏/功能按钮/HUD/小地图（200 档），
      // 低于"获得物品"弹窗(260) 和手柄面板(900)
      zIndex: options.zIndex || 250,
      draggable: true,
      panelId: 'backpack',
      titleBarHeight: 30
    });

    this.backgroundColor = options.backgroundColor || 'rgba(0, 0, 0, 0.88)';
    this.borderColor = options.borderColor || '#c49a52';
    this.borderWidth = options.borderWidth || 2;
    // 亲卫选中状态：由独立面板 CompanionListPanel 经场景接线回写（selectCompanion）。
    // 亲卫不设独立背包，与主角共用，选中只切换左侧装备/立绘展示。
    this._playerEntity = null;
    /** 当前选中的亲卫实体；null = 主角本人 */
    this.selectedCompanionEntity = null;
    this._characterBounds = { x: 0, y: 0, width: 300, height: this.height };
    this._inventoryBounds = { x: 310, y: 0, width: this.width - 310, height: this.height };
    this._onEquipmentClick = typeof options.onEquipmentClick === 'function'
      ? options.onEquipmentClick
      : null;
    this._isMobileLayout = options.isMobileLayout === true || options.inventoryOptions?.showTooltip === false;

    // PanelEditor 的部件坐标以设计基准尺寸为参照；外框由 UIEditor 百分比缩放。
    this._panelLayout = null;
    this._contentScale = 1;
    this._contentOffsetX = 0;
    this._contentOffsetY = 0;
    this._contentWidth = this.width;
    this._contentHeight = this.height;
    this._lastFrameWidth = this.width;
    this._lastFrameHeight = this.height;

    // 详情菜单只保存稳定身份，所有业务写入仍经既有原子命令。
    this._itemActionMenu = this._createItemActionMenu();
    // 场景意图出口（背包/装备原子命令）；装备类意图由 _forwardIntent 注入选中亲卫。
    this._onIntentSource = typeof options.onIntent === 'function' ? options.onIntent : null;
    // 转移目标提供器（M2-6 将领独立背包）：主角背包物品可转移给的将领实体列表（场景注入）
    this._getTransferTargets = typeof options.getTransferTargets === 'function' ? options.getTransferTargets : null;
    // 可见性变化出口：仅通知背包自身开关（亲卫列表面板与背包已解绑，不再联动）。
    this._onVisibilityChanged = typeof options.onVisibilityChanged === 'function'
      ? options.onVisibilityChanged
      : null;
    this._gamepadFocus = { area: 'inventory', slotIndex: 0, slotType: 'accessory' };
    this._navReader = new UiNavStickReader();

    this.playerInfoContent = new PlayerInfoPanel({
      x: this.x,
      y: this.y,
      width: this._characterBounds.width,
      height: this.height,
      visible: true,
      showAttributeSection: true,
      showEquipmentSection: true,
      onAttributeAllocate: options.onAttributeAllocate,
      onEquipmentClick: (slotType, button) => this._handleEquipmentSlotClick(slotType, button),
      getProjection: options.getProjection,
      // 角色立绘渲染器（场景注入，数据驱动布局中的 portrait 部件使用）
      renderPortrait: options.renderPortrait
    });
    this.inventoryContent = new InventoryPanel({
      x: this.x + this._inventoryBounds.x,
      y: this.y,
      width: this._inventoryBounds.width,
      height: this.height,
      visible: true,
      ...options.inventoryOptions,
      onItemUse: options.onItemUse,
      onItemDrop: options.onItemDrop,
      onFilterChange: options.onFilterChange,
      onEquipmentChange: options.onEquipmentChange,
      canUseItem: options.canUseItem,
      onIntent: (intentType, payload, intentOptions) => this._forwardIntent(intentType, payload, intentOptions),
      onEquipmentUnequip: slotType => this._submitUnequip(slotType),
      onItemActionMenu: descriptor => this.openItemActionMenu(descriptor),
      getProjection: options.getProjection
    });
    // 将领随身包 strip（M3-4 同屏上下，2026-12-07 用户裁定 D6）：选中将领时显示于
    // 背包区上方（单行 8 格、无过滤器），下方主背包区常驻主角背包——主背包=队伍总
    // 背包（D5 中转站）。intents 从随身包扣减（D4：显示谁就从谁扣）。
    this.personalContent = new InventoryPanel({
      x: this.x + this._inventoryBounds.x,
      y: this.y,
      width: this._inventoryBounds.width,
      height: 120,
      visible: false,
      slotsPerRow: 8,
      maxVisibleRows: 1,
      showFilters: false,
      slotStartY: 46,
      ...options.personalInventoryOptions,
      onIntent: (intentType, payload, intentOptions) => this._forwardIntent(intentType, payload, intentOptions, this.personalContent),
      onItemActionMenu: descriptor => this.openItemActionMenu({ ...descriptor, source: 'personal' }),
      getProjection: options.getProjection
    });
    // 「全部收进主背包」按钮矩形（render 时更新，D6 随身包标题旁）
    this._personalPackButton = null;

    this._setContentFrameTransparent();
    this._syncContentLayout();
  }

  get scrollbarDragging() {
    return this.inventoryContent.scrollbarDragging;
  }

  /** 随身包 strip 是否可见：选中了非主角且有随身背包的将领（M3-4 同屏上下）。 */
  get personalStripVisible() {
    const companion = this.selectedCompanionEntity;
    return !!(companion && companion !== this._playerEntity && companion.getComponent?.('inventory'));
  }

  setEntity(entity) {
    this._playerEntity = entity || null;
    if (this.selectedCompanionEntity && this.selectedCompanionEntity === entity) {
      this.selectedCompanionEntity = null;
    }
    // 背包区跟随选中（M2-2 将领独立背包）：默认主角背包，选中将领时 _applyDisplayEntity
    // 切到将领背包（无 inventory 组件回主角兜底）；左侧信息区同样跟随选中。
    this.inventoryContent.setEntity(entity);
    this._applyDisplayEntity();
  }

  setPlayer(player) {
    this.setEntity(player);
  }

  updatePlayer(player) {
    this.setEntity(player);
  }

  updateInventory(player) {
    this.inventoryContent.setEntity(player);
  }

  /** 选中亲卫（由独立 CompanionListPanel 调用；null / 主角 = 回主角展示）。 */
  selectCompanion(entity) {
    const next = entity && entity !== this._playerEntity ? entity : null;
    if (next === this.selectedCompanionEntity) return false;
    this.selectedCompanionEntity = next;
    this._applyDisplayEntity();
    return true;
  }

  /**
   * 左侧信息区 + 背包区跟随选中（M3-4 同屏上下，2026-12-07 D5/D6）：
   * - 未选中将领：主背包区 = 主角背包（与 M2 前一致）；
   * - 选中将领：上方随身包 strip = 将领随身包（8 格），下方主背包区常驻主角背包
   *   （主角背包 = 队伍总背包中转站；M2 的「主区切将领背包」由 strip 取代）；
   * - 左侧信息区始终跟随选中。
   */
  _applyDisplayEntity() {
    const display = this.selectedCompanionEntity || this._playerEntity;
    if (!display) {
      this.playerInfoContent.setPlayer(null);
      return;
    }
    if (display === this._playerEntity) this.playerInfoContent.setPlayer(display);
    else this.playerInfoContent.setCompanionEntity(display);
    // 随身包 strip：选中非主角且有 inventory 的将领时显示
    if (this.personalStripVisible) {
      if (this.personalContent._entitySource !== display) {
        this.personalContent.setEntity(display);
        this._resetInventoryViewState(this.personalContent);
        const ownerLabel = this._inventoryOwnerLabel(display, '随身包');
        this.personalContent.title = ownerLabel;
        this.personalContent._inventoryOwnerLabel = ownerLabel;
      }
      if (this.inventoryContent._entitySource !== this._playerEntity) {
        this.inventoryContent.setEntity(this._playerEntity);
        this._resetInventoryViewState(this.inventoryContent);
        this.inventoryContent.title = '背包';
        this.inventoryContent._inventoryOwnerLabel = '背包';
      }
    } else if (this.inventoryContent._entitySource !== this._playerEntity) {
      // 回主角兜底（将领无 inventory / 取消选中）
      this.inventoryContent.setEntity(this._playerEntity);
      this._resetInventoryViewState(this.inventoryContent);
      this.inventoryContent.title = '背包';
      this.inventoryContent._inventoryOwnerLabel = '背包';
    }
  }

  /** 背包区归属切换时的视图复位：滚动/悬停/选中/移动端详情。 */
  _resetInventoryViewState(panel) {
    panel.scrollRow = 0;
    panel.hoveredSlot = -1;
    panel.selectedSlot = -1;
    panel.itemDetailSlot = -1;
    panel.itemDetailButtons = [];
  }

  /** 背包区动态标题「XX 的背包/随身包」（NameComponent 优先，实体 name 兜底）。 */
  _inventoryOwnerLabel(entity, suffix) {
    const nameComponent = entity?.getComponent?.('name');
    const ownerName = nameComponent?.name || nameComponent?.displayName || entity?.name || '';
    return `${ownerName || '将领'}的${suffix}`;
  }

  setInputManager(inputManager) {
    this.inventoryContent.setInputManager(inputManager);
  }

  useItem(slotIndex) {
    return this.inventoryContent.useItem(slotIndex);
  }

  endScrollbarDrag() {
    this.inventoryContent.endScrollbarDrag();
  }

  show() {
    const wasVisible = this.visible;
    super.show();
    if (!wasVisible) this.resetGamepadFocus();
    this._notifyVisibilityChanged();
  }

  toggle() {
    if (this.visible) this.hide();
    else this.show();
  }

  hide() {
    super.hide();
    this.closeItemActionMenu();
    this._resetLeftStickNavigation();
    this.inventoryContent.endScrollbarDrag();
    this.inventoryContent.itemDetailSlot = -1;
    this.inventoryContent.itemDetailButtons = [];
    this.personalContent.endScrollbarDrag();
    this.personalContent.itemDetailSlot = -1;
    this.personalContent.itemDetailButtons = [];
    this._notifyVisibilityChanged();
  }

  _notifyVisibilityChanged() {
    if (this._onVisibilityChanged) this._onVisibilityChanged(this.visible);
  }

  layout() {
    this._applyScaledLayout();
  }

  applyPanelLayout(panelDef) {
    if (!panelDef) return;
    this._panelLayout = panelDef;
    this.backgroundColor = panelDef.backgroundColor ?? this.backgroundColor;
    this.borderColor = panelDef.borderColor ?? this.borderColor;
    this.borderWidth = panelDef.borderWidth ?? this.borderWidth;
    this._applyScaledLayout();
  }

  update(deltaTime) {
    if (!this.visible) return;
    this._ensureScaledLayout();
    this.inventoryContent.update(deltaTime);
    this.personalContent.update(deltaTime);
    this.playerInfoContent.update(deltaTime);
  }

  render(ctx) {
    if (!this.visible) return;
    this._ensureScaledLayout();

    const fx = this.x + this._contentOffsetX;
    const fy = this.y + this._contentOffsetY;
    const fw = this._contentWidth;
    const fh = this._contentHeight;

    ctx.save();
    // 圆角：底色沿同一路径填充，避免方角从圆角边框外露出
    ctx.beginPath();
    ctx.roundRect(fx, fy, fw, fh, 6);
    ctx.fillStyle = this.backgroundColor;
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.stroke();
    ctx.restore();

    this.playerInfoContent.render(ctx);
    this.inventoryContent.render(ctx);
    this.personalContent.render(ctx);
    this._drawPersonalPackButton(ctx);
    this._drawCloseButton(ctx);
    this._renderItemActionMenu(ctx);
  }

  /** 「全部收进主背包」按钮（M3-4 D6：随身包 strip 标题行右侧；随身包为空时禁用态）。 */
  _drawPersonalPackButton(ctx) {
    const rect = this._personalPackButton;
    if (!rect || !this.personalContent.visible) return;
    const inventory = this.personalContent._entitySource?.getComponent?.('inventory');
    const disabled = !inventory || inventory.getUsedSlotCount?.() === 0;
    ctx.save();
    ctx.fillStyle = disabled ? 'rgba(60, 70, 82, 0.85)' : 'rgba(74, 126, 187, 0.9)';
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
    ctx.fill();
    ctx.strokeStyle = disabled ? 'rgba(140, 150, 165, 0.6)' : 'rgba(213, 229, 255, 0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = disabled ? '#9aa7b8' : '#ffffff';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('全部收进主背包', rect.x + rect.width / 2, rect.y + rect.height / 2 + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  handleMouseMove(x, y) {
    if (!this.visible || this._itemActionMenu.visible) return;
    this.playerInfoContent.handleMouseMove(x, y);
    this.inventoryContent.handleMouseMove(x, y);
    if (this.personalContent.visible) this.personalContent.handleMouseMove(x, y);
    this._closeButtonHovered = this._isCloseButtonHit(x, y);
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible) return false;
    const fx = this.x + this._contentOffsetX;
    const fy = this.y + this._contentOffsetY;
    if (x < fx || x > fx + this._contentWidth || y < fy || y > fy + this._contentHeight) return false;

    if (this._itemActionMenu.visible) {
      if (this._handleItemActionMenuClick(x, y)) return true;
      this.closeItemActionMenu();
      return true;
    }
    // 关闭按钮（PanelLayout closeButton 部件 / 右上角缺省位）：优先于角色/背包分区
    if (this._isCloseButtonHit(x, y)) {
      this.hide();
      return true;
    }
    // 「全部收进主背包」按钮（M3-4 D6）：先于背包区命中
    const packButton = this._personalPackButton;
    if (packButton && this.personalContent.visible
      && x >= packButton.x && x <= packButton.x + packButton.width
      && y >= packButton.y && y <= packButton.y + packButton.height) {
      this._sendPersonalPackToMain();
      return true;
    }
    // 随身包 strip（M3-4 同屏上下）：位于背包区顶部，优先命中
    if (this.personalContent.visible && this.personalContent.containsPoint(x, y)) {
      return this.personalContent.handleMouseClick(x, y, button);
    }
    // PanelLayout 的 inventory 标题/分隔线可能横跨角色区，使两个 section 包围盒重叠。
    // 角色区内的装备槽必须优先命中；真实背包格位于 character bounds 之外。
    if (this._isInBounds(x, y, this._characterBounds)) {
      return this.playerInfoContent.handleMouseClick(x, y, button);
    }
    if (this._isInBounds(x, y, this._inventoryBounds)) {
      return this.inventoryContent.handleMouseClick(x, y, button);
    }
    return true;
  }

  /** 背包可见期间是正式模态层：自行处理指针/手柄并阻断世界输入。 */
  handleInput({ inputManager = null, gamepad = null } = {}) {
    if (!this.visible) return false;

    if (inputManager?.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      const point = inputManager.getMousePosition?.() || { x: 0, y: 0 };
      const button = inputManager.getMouseButton?.() === 2 ? 'right' : 'left';
      const handled = this.handleMouseClick(point.x, point.y, button);
      if (handled || inputManager.mouse?.isTouch === true) inputManager.markMouseClickHandled?.();
      else if (button === 'left' && !this.containsPoint(point.x, point.y)) {
        this.hide();
        inputManager.markMouseClickHandled?.();
      }
    }

    if (gamepad?.isButtonPressed?.(PadButton.B) || gamepad?.isButtonPressed?.(PadButton.RS)) {
      if (this._itemActionMenu.visible) this.closeItemActionMenu();
      else this.hide();
      return true;
    }

    const direction = this._readLeftStickDirection(gamepad);
    const confirmed = gamepad?.isButtonPressed?.(PadButton.A) === true
      || gamepad?.isButtonPressed?.(PadButton.X) === true;
    if (this._itemActionMenu.visible) {
      if (direction) this._moveMenuSelection(direction);
      if (confirmed) this._activateSelectedMenuAction();
    } else {
      if (direction) this._moveGamepadFocus(direction);
      if (confirmed) this._openFocusedItemActionMenu();
    }
    return true;
  }

  /** 桌面左键保持旧的快捷卸下；右键和移动端点击进入统一菜单。 */
  _handleEquipmentSlotClick(slotType, button) {
    const item = this.playerInfoContent.getEquipmentItem(slotType);
    if (!item) return true;
    if (button === 'right' || this._isMobileLayout) {
      return this.openItemActionMenu({
        kind: 'equipment',
        slotType,
        itemId: item.id,
        instanceId: item.instanceId ?? null
      });
    }
    return this._submitUnequip(slotType);
  }

  _submitUnequip(slotType) {
    const targetId = this.selectedCompanionEntity && this.selectedCompanionEntity !== this._playerEntity
      ? this.selectedCompanionEntity.id
      : null;
    return this._onEquipmentClick?.(slotType, 'left', { targetId }) || { ok: false, code: 'unequipUnavailable' };
  }

  /**
   * 意图出口（M2-3，2026-12-07 D4 口径：物品进出始终作用于「发起意图的背包区」）：
   * equip/use/drop/repair 注入发起面板实体的 inventoryId（ItemLifecycleService 按
   * payload.inventoryId 解析扣减源），主角背包不注入 = 既有行为零回归；装备类意图保留
   * targetId 注入（穿到左侧展示的将领身上）。M3-4：随身包 strip 意图经 sourcePanel 注入。
   */
  _forwardIntent(intentType, payload, options, sourcePanel = null) {
    if (typeof this._onIntentSource !== 'function') return undefined;
    let enriched = { ...(payload || {}) };
    const inventoryEntity = (sourcePanel || this.inventoryContent)?._entitySource;
    if (['item.equip', 'item.use', 'item.drop', 'item.repair'].includes(intentType)
      && inventoryEntity && inventoryEntity !== this._playerEntity) {
      enriched.inventoryId = `${inventoryEntity.id}:inventory`;
    }
    if (intentType === 'item.equip' && this.selectedCompanionEntity
      && this.selectedCompanionEntity !== this._playerEntity) {
      enriched.targetId = this.selectedCompanionEntity.id;
    }
    return this._onIntentSource(intentType, enriched, options);
  }

  openItemActionMenu(descriptor = {}) {
    const normalized = {
      kind: descriptor.kind,
      itemId: descriptor.itemId,
      instanceId: descriptor.instanceId ?? null,
      slotIndex: descriptor.slotIndex,
      slotType: descriptor.slotType,
      // 发起面板（M3-4）：'personal' = 随身包 strip；缺省 = 主背包区。解析物品与转移方向都依赖它
      source: descriptor.source === 'personal' ? 'personal' : 'inventory'
    };
    const resolved = this._resolveMenuItem(normalized);
    if (!resolved) return false;
    const actions = this._getMenuActions(resolved);
    if (actions.length === 0) return false;
    this._itemActionMenu = {
      visible: true,
      descriptor: normalized,
      actions,
      selectedActionId: actions[0].id,
      pending: false,
      bounds: null,
      buttons: []
    };
    this._gamepadFocus.area = 'menu';
    this._resetLeftStickNavigation();
    return true;
  }

  closeItemActionMenu() {
    const descriptor = this._itemActionMenu.descriptor;
    this._itemActionMenu = this._createItemActionMenu();
    if (descriptor?.kind === 'equipment') {
      this._gamepadFocus.area = 'equipment';
      this._setEquipmentFocus(descriptor.slotType);
    } else {
      this._gamepadFocus.area = 'inventory';
      this._setInventoryFocus(descriptor?.slotIndex ?? this._gamepadFocus.slotIndex);
    }
    this._resetLeftStickNavigation();
  }

  resetGamepadFocus() {
    this._gamepadFocus.area = 'inventory';
    this._gamepadFocus.slotType = 'accessory';
    this._setInventoryFocus(0);
    this.playerInfoContent.setFocusedEquipSlot(null);
    this._resetLeftStickNavigation();
  }

  _createItemActionMenu() {
    return {
      visible: false,
      descriptor: null,
      actions: [],
      selectedActionId: null,
      pending: false,
      bounds: null,
      buttons: []
    };
  }

  /** 意图发起面板（M3-4）：descriptor.source 区分随身包 strip 与主背包区。 */
  _panelForDescriptor(descriptor) {
    return descriptor?.source === 'personal' ? this.personalContent : this.inventoryContent;
  }

  _resolveMenuItem(descriptor = this._itemActionMenu.descriptor) {
    if (!descriptor?.itemId) return null;
    if (descriptor.kind === 'inventory') {
      const inventory = this._panelForDescriptor(descriptor).entity?.getComponent?.('inventory');
      const stack = inventory?.getSlot?.(descriptor.slotIndex);
      const item = stack?.item || null;
      return this._matchesItemIdentity(item, descriptor) ? { item, descriptor } : null;
    }
    if (descriptor.kind === 'equipment') {
      const item = this.playerInfoContent.getEquipmentItem(descriptor.slotType);
      return this._matchesItemIdentity(item, descriptor) ? { item, descriptor } : null;
    }
    return null;
  }

  _matchesItemIdentity(item, descriptor) {
    return !!item && item.id === descriptor.itemId && (item.instanceId ?? null) === descriptor.instanceId;
  }

  _getMenuActions({ item, descriptor }) {
    if (descriptor.kind === 'equipment') return [{ id: 'unequip', label: '卸下', color: '#8d5a3b' }];
    const actions = [];
    if (item.type === 'equipment' || item.type === 'tool') {
      actions.push({ id: 'equip', label: '装备', color: '#3f7e48' });
    } else if (item.type === 'consumable' && item.usable) {
      actions.push({ id: 'use', label: '使用', color: '#3f7e48' });
    }
    // 转移（M2-6/M3-4，2026-12-07）：背包物品双向流转——随身包 → 主角；主角背包 →
    // 已入编将领（有 inventory 组件，场景注入目标列表）
    const sourcePanel = this._panelForDescriptor(descriptor);
    const currentInventoryEntity = sourcePanel?._entitySource;
    if (descriptor.kind === 'inventory' && currentInventoryEntity) {
      if (currentInventoryEntity !== this._playerEntity) {
        actions.push({ id: 'transfer:_player', label: '转移给主角', color: '#4a7ebb' });
      } else {
        for (const target of this._getTransferTargets?.() || []) {
          if (!target || target === this._playerEntity || !target.getComponent?.('inventory')) continue;
          const nameComponent = target.getComponent?.('name');
          const targetName = nameComponent?.name || nameComponent?.displayName || target.name || '将领';
          actions.push({ id: `transfer:${target.id}`, label: `转移给${targetName}`, color: '#4a7ebb' });
        }
      }
    }
    actions.push({ id: 'drop', label: '丢弃', color: '#8d3d3d' });
    return actions;
  }

  _renderItemActionMenu(ctx) {
    const menu = this._itemActionMenu;
    if (!menu.visible) return;
    const resolved = this._resolveMenuItem();
    if (!resolved) {
      this.closeItemActionMenu();
      return;
    }
    const { item, descriptor } = resolved;
    const actions = this._getMenuActions(resolved);
    menu.actions = actions;
    if (!actions.some(action => action.id === menu.selectedActionId)) {
      menu.selectedActionId = actions[0]?.id || null;
    }

    const statEntries = Object.entries(item.stats || {}).filter(([, value]) => Number(value) !== 0).slice(0, 4);
    const width = Math.min(280, Math.max(220, this._contentWidth - 32));
    const height = 132 + statEntries.length * 15;
    const x = this.x + this._contentOffsetX + Math.round((this._contentWidth - width) / 2);
    const y = this.y + this._contentOffsetY + Math.max(16, Math.round((this._contentHeight - height) / 2));
    menu.bounds = { x, y, width, height };
    menu.buttons = [];

    ctx.save();
    ctx.fillStyle = 'rgba(5, 10, 18, 0.97)';
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = RARITY_COLORS[item.rarity] || '#aaccff';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, width, height);
    ctx.fillStyle = RARITY_COLORS[item.rarity] || '#ffffff';
    ctx.font = 'bold 15px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(item.name || item.id, x + 14, y + 23);
    ctx.fillStyle = '#a9bad2';
    ctx.font = '11px Arial';
    ctx.fillText(descriptor.kind === 'equipment' ? '已装备物品' : '背包物品', x + 14, y + 40);

    let lineY = y + 59;
    for (const [key, value] of statEntries) {
      ctx.fillStyle = '#77df8e';
      ctx.fillText(`${this._statLabel(key)}: +${value}`, x + 14, lineY);
      lineY += 15;
    }
    if (statEntries.length === 0 && item.description) {
      ctx.fillStyle = '#d4d4d4';
      ctx.fillText(item.description.slice(0, 34), x + 14, lineY);
    }

    const gap = 10;
    const buttonY = y + height - 38;
    const buttonWidth = Math.floor((width - 28 - gap * (actions.length - 1)) / actions.length);
    actions.forEach((action, index) => {
      const button = {
        ...action,
        x: x + 14 + index * (buttonWidth + gap),
        y: buttonY,
        width: buttonWidth,
        height: 25
      };
      menu.buttons.push(button);
      const selected = action.id === menu.selectedActionId;
      ctx.fillStyle = menu.pending ? 'rgba(86, 96, 110, 0.75)' : action.color;
      ctx.fillRect(button.x, button.y, button.width, button.height);
      ctx.strokeStyle = selected ? '#ffe785' : '#d5e5ff';
      ctx.lineWidth = selected ? 2 : 1;
      ctx.strokeRect(button.x, button.y, button.width, button.height);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(menu.pending && selected ? '处理中…' : action.label, button.x + button.width / 2, button.y + 17);
    });
    ctx.restore();
  }

  _statLabel(key) {
    return ({ attack: '攻击', defense: '防御', maxHp: '生命', maxMp: '法力', speed: '速度' })[key] || key;
  }

  _handleItemActionMenuClick(x, y) {
    const menu = this._itemActionMenu;
    const bounds = menu.bounds;
    if (!bounds || x < bounds.x || x > bounds.x + bounds.width || y < bounds.y || y > bounds.y + bounds.height) {
      return false;
    }
    const button = menu.buttons.find(entry => x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height);
    if (button) this._activateMenuAction(button.id);
    return true;
  }

  _activateSelectedMenuAction() {
    return this._activateMenuAction(this._itemActionMenu.selectedActionId);
  }

  _activateMenuAction(actionId) {
    const menu = this._itemActionMenu;
    if (!menu.visible || menu.pending || !actionId) return false;
    const resolved = this._resolveMenuItem();
    if (!resolved) {
      this.closeItemActionMenu();
      return false;
    }
    const { item, descriptor } = resolved;
    const sourcePanel = this._panelForDescriptor(descriptor);
    let result = null;
    if (actionId === 'equip') {
      result = sourcePanel.onIntent?.('item.equip', { itemId: item.id, instanceId: item.instanceId ?? null });
    } else if (actionId === 'unequip') {
      result = this._submitUnequip(descriptor.slotType);
    } else if (actionId === 'drop') {
      result = sourcePanel.onIntent?.('item.drop', {
        itemId: item.id,
        instanceId: item.instanceId ?? null,
        quantity: 1
      });
    } else if (actionId === 'use') {
      result = sourcePanel.useItem(descriptor.slotIndex);
    } else if (actionId.startsWith('transfer:')) {
      // 转移（M2-6/M3-4）：复用 item.transfer 权威链——sourceId=发起面板实体、
      // targetId=动作目标（_player 或将领 entityId）；容量不足走既有 cargoCapacityFull 反馈
      const sourceEntity = sourcePanel?._entitySource;
      if (sourceEntity && this._playerEntity) {
        const suffix = actionId.slice('transfer:'.length);
        const targetId = suffix === '_player'
          ? `${this._playerEntity.id}:inventory`
          : `${suffix}:inventory`;
        result = sourcePanel.onIntent?.('item.transfer', {
          sourceId: `${sourceEntity.id}:inventory`,
          targetId,
          itemId: item.id,
          instanceId: item.instanceId ?? null,
          quantity: 1
        });
      }
    }
    if (!result || typeof result.then !== 'function') return false;

    menu.pending = true;
    Promise.resolve(result)
      .then(commandResult => {
        if (this._itemActionMenu === menu && commandResult?.ok === true) this.closeItemActionMenu();
      })
      .catch(error => console.warn('BackpackPanel: 物品菜单命令失败', error))
      .finally(() => {
        if (this._itemActionMenu === menu) menu.pending = false;
      });
    return true;
  }

  /**
   * 全部收进主背包（M3-4 D6，2026-12-07）：随身包逐格 item.transfer → 主角背包
   * （fire-and-forget，与转移菜单同路径；容量不足由场景统一反馈，放不下的留原地）。
   */
  _sendPersonalPackToMain() {
    const sourceEntity = this.personalContent?._entitySource;
    if (!sourceEntity || !this._playerEntity
      || typeof this._onIntentSource !== 'function') return false;
    const inventory = sourceEntity.getComponent?.('inventory');
    const stacks = inventory?.getAllItems?.() || [];
    let submitted = 0;
    for (const { slot } of stacks) {
      if (!slot?.item) continue;
      this._onIntentSource('item.transfer', {
        sourceId: `${sourceEntity.id}:inventory`,
        targetId: `${this._playerEntity.id}:inventory`,
        itemId: slot.item.id,
        instanceId: slot.item.instanceId ?? null,
        quantity: slot.quantity
      }, {});
      submitted += 1;
    }
    return submitted > 0;
  }

  /**
   * 关闭按钮矩形（相对内容框；PanelLayout closeButton 部件优先，
   * 未配置时回退内容框右上角缺省位）。部件文本/配色随部件配置。
   */
  _closeButtonRect() {
    const part = (this._panelLayout?.parts || []).find(candidate => candidate.id === 'closeButton') || null;
    if (part) {
      return {
        x: this._contentOffsetX + (Number(part.x) || 0) * this._contentScale,
        y: this._contentOffsetY + (Number(part.y) || 0) * this._contentScale,
        width: Math.max(12, (Number(part.width) || 30) * this._contentScale),
        height: Math.max(12, (Number(part.height) || 26) * this._contentScale),
        part
      };
    }
    return {
      x: this._contentOffsetX + this._contentWidth - 38,
      y: this._contentOffsetY + 8,
      width: 30,
      height: 26,
      part: null
    };
  }

  /** 关闭按钮命中检测（内容框坐标 → 面板绝对坐标）。 */
  _isCloseButtonHit(x, y) {
    const rect = this._closeButtonRect();
    const px = this.x + rect.x;
    const py = this.y + rect.y;
    return x >= px && x <= px + rect.width && y >= py && y <= py + rect.height;
  }

  /** 关闭按钮绘制：hover 高亮；文本/配色可由 closeButton 部件配置（缺省红底 ✕）。 */
  _drawCloseButton(ctx) {
    const rect = this._closeButtonRect();
    const part = rect.part || {};
    const hovered = this._closeButtonHovered === true;
    const px = this.x + rect.x;
    const py = this.y + rect.y;
    ctx.save();
    ctx.fillStyle = hovered ? 'rgba(200, 62, 52, 0.95)' : String(part.bgColor || 'rgba(120, 40, 40, 0.85)');
    ctx.beginPath();
    ctx.roundRect(px, py, rect.width, rect.height, 4);
    ctx.fill();
    ctx.strokeStyle = String(part.borderColor || 'rgba(196, 154, 82, 0.8)');
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = String(part.color || '#ffe9e9');
    ctx.font = `bold ${Math.max(10, Math.round((Number(part.fontSize) || 13) * this._contentScale))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(part.text || '✕'), px + rect.width / 2, py + rect.height / 2 + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  /**
   * 手柄方向只认左摇杆（UiNavStickReader，死区内不放行、方向变化沿触发），十字键不参与。
   * 双轴同时越死区时只取偏转更大的那一轴，保证一帧只走一格。
   */
  _readLeftStickDirection(gamepad) {
    const { x, y } = this._navReader.read(gamepad, { dominant: true });
    if (x < 0) return 'left';
    if (x > 0) return 'right';
    if (y < 0) return 'up';
    if (y > 0) return 'down';
    return null;
  }

  _resetLeftStickNavigation() {
    this._navReader.reset();
  }

  _moveMenuSelection(direction) {
    const menu = this._itemActionMenu;
    if (menu.pending || menu.actions.length === 0) return false;
    const delta = direction === 'left' || direction === 'up' ? -1 : 1;
    const current = menu.actions.findIndex(action => action.id === menu.selectedActionId);
    const index = (Math.max(0, current) + delta + menu.actions.length) % menu.actions.length;
    menu.selectedActionId = menu.actions[index].id;
    return true;
  }

  _moveGamepadFocus(direction) {
    if (this._gamepadFocus.area === 'equipment') return this._moveEquipmentFocus(direction);
    return this._moveInventoryFocus(direction);
  }

  _moveInventoryFocus(direction) {
    const inventory = this.inventoryContent.entity?.getComponent?.('inventory');
    const maxSlots = Number(inventory?.maxSlots) || 0;
    if (maxSlots <= 0) return false;
    const columns = this.inventoryContent.slotsPerRow;
    const slotIndex = Math.max(0, Math.min(maxSlots - 1, this._gamepadFocus.slotIndex));
    const row = Math.floor(slotIndex / columns);
    const col = slotIndex % columns;
    if (direction === 'left' && col === 0) {
      this._gamepadFocus.area = 'equipment';
      const positions = Object.values(this.playerInfoContent.equipSlotPositions || {});
      const maxRow = positions.length ? Math.max(...positions.map(p => p.row)) : 3;
      return this._setEquipmentFocus(this.playerInfoContent.getEquipmentSlotAt(Math.min(maxRow, row), 2));
    }
    let next = slotIndex;
    if (direction === 'left' && col > 0) next--;
    else if (direction === 'right' && col < columns - 1 && slotIndex + 1 < maxSlots) next++;
    else if (direction === 'up' && slotIndex >= columns) next -= columns;
    else if (direction === 'down' && slotIndex + columns < maxSlots) next += columns;
    return this._setInventoryFocus(next);
  }

  _moveEquipmentFocus(direction) {
    const current = this.playerInfoContent.getEquipmentSlotPosition(this._gamepadFocus.slotType) || { row: 0, col: 0 };
    if (direction === 'right' && current.col === 2) {
      this._gamepadFocus.area = 'inventory';
      const inventory = this.inventoryContent.entity?.getComponent?.('inventory');
      const maxSlots = Number(inventory?.maxSlots) || 0;
      return maxSlots > 0 && this._setInventoryFocus(Math.min(maxSlots - 1, current.row * this.inventoryContent.slotsPerRow));
    }
    const positions = Object.values(this.playerInfoContent.equipSlotPositions || {});
    const maxRow = positions.length ? Math.max(...positions.map(p => p.row)) : 3;
    let row = current.row;
    let col = current.col;
    if (direction === 'left') col = Math.max(0, col - 1);
    if (direction === 'right') col = Math.min(2, col + 1);
    if (direction === 'up') row = Math.max(0, row - 1);
    if (direction === 'down') row = Math.min(maxRow, row + 1);
    return this._setEquipmentFocus(this.playerInfoContent.getEquipmentSlotAt(row, col));
  }

  _setInventoryFocus(slotIndex) {
    const inventory = this.inventoryContent.entity?.getComponent?.('inventory');
    const maxSlots = Number(inventory?.maxSlots) || 0;
    if (maxSlots <= 0) return false;
    const next = Math.max(0, Math.min(maxSlots - 1, Number(slotIndex) || 0));
    this._gamepadFocus.slotIndex = next;
    this.inventoryContent.focusedSlot = next;
    this.playerInfoContent.setFocusedEquipSlot(null);
    const row = Math.floor(next / this.inventoryContent.slotsPerRow);
    if (row < this.inventoryContent.scrollRow) this.inventoryContent.scrollRow = row;
    if (row >= this.inventoryContent.scrollRow + this.inventoryContent.maxVisibleRows) {
      this.inventoryContent.scrollRow = row - this.inventoryContent.maxVisibleRows + 1;
    }
    this.inventoryContent.clampScroll();
    return true;
  }

  _setEquipmentFocus(slotType) {
    if (!slotType) return false;
    this._gamepadFocus.slotType = slotType;
    this.playerInfoContent.setFocusedEquipSlot(slotType);
    this.inventoryContent.focusedSlot = -1;
    return true;
  }

  _openFocusedItemActionMenu() {
    if (this._gamepadFocus.area === 'equipment') {
      const slotType = this._gamepadFocus.slotType;
      const item = this.playerInfoContent.getEquipmentItem(slotType);
      if (!item) return true;
      return this.openItemActionMenu({ kind: 'equipment', slotType, itemId: item.id, instanceId: item.instanceId ?? null });
    }
    const inventory = this.inventoryContent.entity?.getComponent?.('inventory');
    const slotIndex = this._gamepadFocus.slotIndex;
    const item = inventory?.getSlot?.(slotIndex)?.item || null;
    if (!item) return true;
    return this.openItemActionMenu({ kind: 'inventory', slotIndex, itemId: item.id, instanceId: item.instanceId ?? null });
  }

  _createContentLayout(parts) {
    return {
      width: this._contentWidth,
      height: this._contentHeight,
      backgroundColor: 'rgba(0, 0, 0, 0)',
      borderColor: 'rgba(0, 0, 0, 0)',
      borderWidth: 0,
      parts
    };
  }

  _ensureScaledLayout() {
    if (this._lastFrameWidth !== this.width || this._lastFrameHeight !== this.height) {
      this._applyScaledLayout();
      return;
    }
    this._syncContentLayout();
  }

  _applyScaledLayout() {
    this._lastFrameWidth = this.width;
    this._lastFrameHeight = this.height;
    const panelDef = this._panelLayout;
    if (!panelDef) {
      this._contentScale = 1;
      this._contentOffsetX = 0;
      this._contentOffsetY = 0;
      this._contentWidth = this.width;
      this._contentHeight = this.height;
      this._mainInventoryRows = this.inventoryContent.maxVisibleRows;
      this._syncContentLayout();
      return;
    }

    const designWidth = panelDef.width || this.width;
    const designHeight = panelDef.height || this.height;
    // 内容等比映射只缩不放（2026-12-07 用户裁定）：外框大于面板设计尺寸时保持原始大小
    const scale = Math.min(1, this.width / designWidth, this.height / designHeight) || 1;
    const frameWidth = Math.round(designWidth * scale);
    const frameHeight = Math.round(designHeight * scale);
    this._contentScale = scale;
    this._contentWidth = frameWidth;
    this._contentHeight = frameHeight;
    this._contentOffsetX = Math.round((this.width - frameWidth) / 2);
    this._contentOffsetY = Math.round((this.height - frameHeight) / 2);

    const scaledParts = (panelDef.parts || []).map(part => this._scalePart(part, scale));
    const characterParts = scaledParts.filter(part => part.section === 'character');
    const inventoryParts = scaledParts.filter(part => part.section === 'inventory');
    this._characterBounds = this._getPartsBounds(characterParts, this._characterBounds);
    this._inventoryBounds = this._getPartsBounds(inventoryParts, this._inventoryBounds);
    this.playerInfoContent.applyPanelLayout(this._createContentLayout(characterParts));
    this.inventoryContent.applyPanelLayout(this._createContentLayout(inventoryParts));
    // 设计态可见行数：随身包 strip 显示时会压缩主背包行数，strip 隐藏后据此恢复
    this._mainInventoryRows = this.inventoryContent.maxVisibleRows;
    this._setContentFrameTransparent();
    this._syncContentLayout();
  }

  _scalePart(part, scale) {
    const scaled = { ...part };
    const scaleValue = value => (typeof value === 'number' ? value * scale : value);
    scaled.x = scaleValue(part.x ?? 0);
    scaled.y = scaleValue(part.y ?? 0);
    scaled.width = scaleValue(part.width ?? 0);
    scaled.height = scaleValue(part.height ?? 0);
    if (typeof part.slotSize === 'number') scaled.slotSize = part.slotSize * scale;
    if (typeof part.slotPadding === 'number') scaled.slotPadding = part.slotPadding * scale;
    if (typeof part.fontSize === 'number') scaled.fontSize = Math.max(8, Math.round(part.fontSize * scale));
    if (part.type === 'attr-row') scaled.valueOffsetX = (part.valueOffsetX ?? 60) * scale;
    return scaled;
  }

  _setContentFrameTransparent() {
    this.playerInfoContent.backgroundColor = 'rgba(0, 0, 0, 0)';
    this.playerInfoContent.borderColor = 'rgba(0, 0, 0, 0)';
    this.playerInfoContent.borderWidth = 0;
    this.inventoryContent.backgroundColor = 'rgba(0, 0, 0, 0)';
    this.inventoryContent.borderColor = 'rgba(0, 0, 0, 0)';
    this.inventoryContent.borderWidth = 0;
    this.personalContent.backgroundColor = 'rgba(0, 0, 0, 0)';
    this.personalContent.borderColor = 'rgba(0, 0, 0, 0)';
    this.personalContent.borderWidth = 0;
  }

  _syncContentLayout() {
    const frameX = this.x + this._contentOffsetX;
    const frameY = this.y + this._contentOffsetY;
    const hasSectionLayout = section => this._panelLayout?.parts?.some(part => part.section === section) === true;
    const sync = (panel, bounds, useSharedFrame) => {
      panel.x = frameX + (useSharedFrame ? 0 : bounds.x);
      panel.y = frameY + (useSharedFrame ? 0 : bounds.y);
      panel.width = useSharedFrame ? this._contentWidth : bounds.width;
      panel.height = useSharedFrame ? this._contentHeight : bounds.height;
      panel.visible = true;
    };

    // PanelLayout 部件使用组合面板设计坐标；回退布局则让子面板与外层命中分区共用同一坐标。
    sync(this.playerInfoContent, this._characterBounds, hasSectionLayout('character'));
    sync(this.inventoryContent, this._inventoryBounds, hasSectionLayout('inventory'));
    this._syncPersonalStrip(frameX, frameY);
  }

  /**
   * 随身包 strip 几何（M3-4 同屏上下）：strip 占背包区顶部一条，主背包区下移并压缩；
   * 可见行数按剩余高度自适应（滚动条消费溢出），strip 隐藏时主背包区恢复整块。
   */
  _syncPersonalStrip(frameX, frameY) {
    const visible = this.personalStripVisible;
    this.personalContent.visible = visible;
    if (!visible) {
      this._personalPackButton = null;
      // strip 隐藏：主背包区位置/尺寸由 _syncContentLayout 按分区还原，这里只还原被压缩的行数
      this.inventoryContent.maxVisibleRows = this._mainInventoryRows;
      return;
    }
    const bounds = this._inventoryBounds;
    const stripX = frameX + bounds.x;
    const stripY = frameY + bounds.y;
    const stripWidth = bounds.width;
    // strip 高度 = 标题行(46) + 单行格子 + 底部留白（按随身包自身槽位尺寸）
    const stripSlotSize = Number(this.personalContent.slotSize) || 50;
    const stripSlotPadding = Number(this.personalContent.slotPadding) || 5;
    const stripHeight = Math.min(
      Math.round(46 + stripSlotSize + stripSlotPadding + 14),
      Math.max(110, Math.round(bounds.height * 0.3))
    );
    this.personalContent.x = stripX;
    this.personalContent.y = stripY;
    this.personalContent.width = stripWidth;
    this.personalContent.height = stripHeight;
    // 主背包区：strip 下方直到背包分区下缘（统一用画面绝对坐标；分区下缘 = 内容框原点 + 分区偏移）
    const mainTop = stripY + stripHeight + 6;
    const mainBottom = frameY + bounds.y + bounds.height;
    const mainSlotSize = Number(this.inventoryContent.slotSize) || 50;
    const mainSlotPadding = Number(this.inventoryContent.slotPadding) || 5;
    const mainHeight = Math.max(mainSlotSize + mainSlotPadding, mainBottom - mainTop);
    this.inventoryContent.y = mainTop;
    this.inventoryContent.height = mainHeight;
    // 可见行数按主背包自己的槽位尺寸自适应，且不超过设计态行数（滚动条消费溢出）
    const gridStep = Math.max(1, mainSlotSize + mainSlotPadding);
    const startGY = Number(this.inventoryContent.slotStartY) || 80;
    this.inventoryContent.maxVisibleRows = Math.min(
      this._mainInventoryRows,
      Math.max(1, Math.floor((mainHeight - startGY - 14) / gridStep))
    );
    // 「全部收进主背包」按钮：strip 标题行右侧（槽位计数左移让位）
    const buttonWidth = 96;
    const buttonHeight = 22;
    this._personalPackButton = {
      x: stripX + stripWidth - buttonWidth - 12,
      y: stripY + 10,
      width: buttonWidth,
      height: buttonHeight
    };
  }

  _getPartsBounds(parts, fallback) {
    if (!parts || parts.length === 0) return { ...fallback };
    const left = Math.min(...parts.map(part => part.x || 0));
    const top = Math.min(...parts.map(part => part.y || 0));
    const right = Math.max(...parts.map(part => (part.x || 0) + (part.width || 0)));
    const bottom = Math.max(...parts.map(part => (part.y || 0) + (part.height || 0)));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  _isInBounds(x, y, bounds) {
    const left = this.x + this._contentOffsetX + bounds.x;
    const top = this.y + this._contentOffsetY + bounds.y;
    return x >= left && x <= left + bounds.width && y >= top && y <= top + bounds.height;
  }
}

export default BackpackPanel;
