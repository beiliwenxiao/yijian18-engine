/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author   刘枭 (beiliwenxiao)
 * @email    beiliwenxiao@qq.com
 * @date     2026-12-02
 * @blog     https://blog.csdn.net/beiliwenxiao
 * @repo     https://github.com/beiliwenxiao/yijian18-engine
 *           https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { UIElement } from './UIElement.js';
import { PanelPositionStore } from '../core/PanelPositionStore.js';
import { CAMP_TRANSPORT_LABELS, resourceLabel } from '../systems/MultiSourceDispatch.js';
import { getArmyCommandLabel } from '../systems/ArmyCommandCatalog.js';
import {
  INITIAL_PROSPECT_BUTTON_TEXT,
  INITIAL_PROSPECT_DONE_TEXT,
  CANCEL_SURVEY_BUTTON_TEXT
} from '../systems/ProspectSurveyService.js';
import { PadButton } from '../core/input/Xbox360Profile.js';
import { UiNavStickReader } from '../core/input/UiNavStickReader.js';

const GOLD = '#c9a227';
const LABEL_COLOR = '#f0d080';
const VALUE_COLOR = '#d6dbe8';
const MUTED_COLOR = '#8994aa';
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
/** 出征二级子项按钮行高（军团军令一级 4 项下的二级六项）。 */
const ORDER_CHILD_HEIGHT = 22;
const SECTION_GAP = 8;
/** 军团单行（旗帜图标 + 军团名 + 存活/上限 + 状态 + 详情开关，2026-12-12 用户裁定合并成一行） */
const MERGED_ROW_HEIGHT = 26;
/** 将领卡网格（与 CompanionListPanel 将军面板同款视觉：上头像、下名字/头衔，选中金框） */
const GENERAL_COLUMNS = 4;
const GENERAL_GAP = 6;
const AVATAR_SIZE = 48;
const CARD_NAME_HEIGHT = 15;
const CARD_TITLE_HEIGHT = 13;
const CARD_HEIGHT = AVATAR_SIZE + CARD_NAME_HEIGHT + CARD_TITLE_HEIGHT + 4;
/** 单行尾部的详情开关段高度（与单行同高） */
const DETAIL_TOGGLE_MIN_WIDTH = 96;
/** 顶部页签：军团 / 俘虏 / 武将图鉴 */
const PANEL_TABS = Object.freeze([
  { key: 'legion', label: '军团' },
  { key: 'prisoners', label: '俘虏' },
  { key: 'camps', label: '营地' },
  { key: 'merit', label: '军功' },
  { key: 'handbook', label: '图鉴' }
]);
const CAMP_ROW_HEIGHT = 46;
const MERIT_ROW_HEIGHT = 30;
const TAB_BAR_HEIGHT = 30;
const PRISONER_ACTION_HEIGHT = 28;
const PRISONER_ROW_HEIGHT = 42;
/** 俘虏页批量处置数量：普通俘虏一次释放/处决/押送的数量档位 */
const PRISONER_BATCH_HEIGHT = 22;
const PRISONER_BATCH_MODES = Object.freeze([
  { key: 'one', label: '1 人' },
  { key: 'ten', label: '10 人' },
  { key: 'all', label: '全部' }
]);

/**
 * LegionPanel - 军团面板（模态信息面板，与背包同级；右侧军团信息与军团列表已删除，
 * 全部功能由本面板承载——2026-12-12 用户裁定）
 *
 * 分区（自上而下）：
 * - 资源行：军粮/军饷（getSupplies 未就绪整行隐藏）。
 * - 军团单行：`(旗帜)张角信众队 53/6000 ▪原地防守  展开详情▼`——
 *   旗帜小图标 + 军团名 + 存活/上限 + 状态 + 行尾内联详情开关，一段一行。
 * - 军团详情（展开后）：**将领信息在详情展开里**——将领头像卡网格在最前（视觉与
 *   CompanionListPanel 将军面板同款），随后同屏/后备、兵种名册（折叠）、军团军令一级 4 项
 *   （出征含二级六项 / 驻守 / 运输 / 扎营）。征兵与造车/购马/造箭塔已迁入营地面板政令页。
 *
 * 开启位置——open 时锚定 getAnchorRect 提供的军团徽章矩形（右侧小地图下方，
 * 布局仍保留该矩形作为锚位）：面板右缘对齐锚点右缘、顶对齐锚点顶。
 *
 * 数据经 getArmyInfo / getGenerals / getSupplies / getArmyBadge 提供者逐帧投影
 * （场景装配注入，框架不感知内容），军令经 onStanceSelect 回调写回场景。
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
     *  onScreen, screenCap, reserve, stateText, stance,
     *  stances:[{key,label,active,disabled,children?}]} | null */
    this.getArmyInfo = typeof options.getArmyInfo === 'function' ? options.getArmyInfo : null;
    /** 将领列表提供器：() => [{entity, name, title, selected}] */
    this.getGenerals = typeof options.getGenerals === 'function' ? options.getGenerals : null;
    /** 资源读数提供器：() => {food, copper}|null（军粮/军饷行；未就绪整行隐藏） */
    this.getSupplies = typeof options.getSupplies === 'function' ? options.getSupplies : null;
    /** 军团徽章提供器：() => {label, unit, count}|null（单行的军团名与兵种计数；count<=0 回退 info） */
    this.getArmyBadge = typeof options.getArmyBadge === 'function' ? options.getArmyBadge : null;
    /** 将领选中回调：(entity) => void（BackpackPanel.selectCompanion 同链路） */
    this.onSelectGeneral = typeof options.onSelectGeneral === 'function' ? options.onSelectGeneral : null;
    /** 军团军令回调：(commandKey) => void（一级 4 项与出征二级六项共用） */
    this.onStanceSelect = typeof options.onStanceSelect === 'function' ? options.onStanceSelect : null;
    /** 俘虏页数据：() => {armyId,count,capacity,prisonCityId,heroes:[{heroId,name,status,ransom,protected}]} */
    this.getPrisonerInfo = typeof options.getPrisonerInfo === 'function' ? options.getPrisonerInfo : null;
    /** 俘虏页动作：(action, payload) => void；动作走既有 prisoner.* 命令。 */
    this.onPrisonerAction = typeof options.onPrisonerAction === 'function' ? options.onPrisonerAction : null;
    /** 营地页数据：() => {camps:[{campId,name,level,maxLevel,nextName,costs,missingTotal,hint,canUpgrade,canDispatch,emergencyEligible,canEmergencyTransfer,performing,current}]} */
    this.getCampInfo = typeof options.getCampInfo === 'function' ? options.getCampInfo : null;
    /** 营地页动作：(action, payload) => void；action = upgrade | dispatch | manual | autoRoute | emergency。 */
    this.onCampAction = typeof options.onCampAction === 'function' ? options.onCampAction : null;
    this._campButtons = [];
    /** 军功页数据：() => {amount, campId, campLevel, personal:[...], army:[...], exchange:[...], trophies:[...]} */
    this.getMeritInfo = typeof options.getMeritInfo === 'function' ? options.getMeritInfo : null;
    /** 军功页动作：(action, payload) => void；action = buyPersonal | buyPersonalMax | buyArmy | exchange | turnInTrophy。 */
    this.onMeritAction = typeof options.onMeritAction === 'function' ? options.onMeritAction : null;
    this._meritButtons = [];
    this._meritPersonalPage = 0;
    this._meritArmyPage = 0;
    /** 图鉴页：() => HeroHandbookPanel；由场景装配，避免本面板复制图鉴逻辑。 */
    this.onOpenHandbook = typeof options.onOpenHandbook === 'function' ? options.onOpenHandbook : null;
    this._tab = 'legion';
    this._tabRects = [];
    this._prisonerButtons = [];
    this._prisonerTargetArmyIndex = 0;
    this._prisonerBatchIndex = 0;
    /** 头像资产解析：() => AssetManager|null（avatarImageId → getImage 懒解析；未注入走首字回退） */
    this.getAssetManager = typeof options.getAssetManager === 'function' ? options.getAssetManager : null;
    /** 开启锚点：() => {x,y,width,height}|null（军团徽章矩形；open 时右缘/顶对齐定位） */
    this.getAnchorRect = typeof options.getAnchorRect === 'function' ? options.getAnchorRect : null;
    /** 布局矩形提供器：() => {x,y,width,height}|null（UI 编辑器 legionPanel 条目——优先于锚点定位） */
    this.getLayoutRect = typeof options.getLayoutRect === 'function' ? options.getLayoutRect : null;
    /** 画布边界：() => {width,height}|null（锚点定位后钳制在屏内） */
    this.getBounds = typeof options.getBounds === 'function' ? options.getBounds : null;
    this._closeHovered = false;
    /** 军团详情展开状态（默认收起；将领信息在详情展开里） */
    this._expanded = false;
    this._detailToggleHovered = false;
    /** 每帧记录的命中矩形（面板绝对坐标） */
    this._generalChips = [];
    this._stanceButtons = [];
    /** 当前展开二级项的军令 key（如 'expedition' 出征）；null = 未展开 */
    this._openOrderKey = null;
    this._orderChildButtons = [];
    /** 兵种名册折叠开关（模块 15 军团面板瘦身：默认收起） */
    this._unitsExpanded = false;
    this._unitsToggle = null;
    this._detailToggle = null;
    /** 手柄焦点导航：左摇杆方向边沿移动焦点，A 激活，B/RS 关闭；鼠标点击走原 handleMouseClick。 */
    this._navReader = new UiNavStickReader();
    this._focusables = [];
    this._gamepadFocusIndex = -1;
    /** 宿主嵌入渲染（大地图军团抽屉）滚动状态 */
    this._hostScrollTop = 0;
    this._hostMaxScroll = 0;
  }

  /** 宿主嵌入渲染（大地图军团抽屉）：按宿主矩形渲染同一套内容，外框高度固定、内容可滚动。 */
  renderHosted(ctx, view) {
    if (!ctx || !view) return;
    this.render(ctx, view);
  }

  /** 宿主嵌入滚动（滚轮/拖动）：delta>0 向下滚动内容。 */
  scrollHosted(delta) {
    const next = this._hostScrollTop + (Number(delta) || 0);
    this._hostScrollTop = Math.max(0, Math.min(this._hostMaxScroll, next));
    return this._hostScrollTop;
  }

  resetHostedScroll() {
    this._hostScrollTop = 0;
  }

  open() {
    this.visible = true;
    this._resetGamepadFocus();
    this._applyOpenPosition();
    return true;
  }

  close() {
    this.visible = false;
    this._resetGamepadFocus();
    return true;
  }

  toggle() {
    this.visible = !this.visible;
    if (this.visible) this._applyOpenPosition();
    return this.visible;
  }

  /** 打开面板并切到指定页签（如 'camps'：军团军令「运输」进入营地运输调度）。 */
  openTab(tabKey = null) {
    if (tabKey && !PANEL_TABS.some(tab => tab.key === tabKey)) return false;
    if (this.visible !== true) this.open();
    if (tabKey) this._tab = tabKey;
    this._resetGamepadFocus();
    return true;
  }

  /**
   * 开启定位（用户裁定：默认显示在原右侧军团信息处并替换之）——
   * 优先级：拖动缓存（PanelPositionStore，panelId='legion'）→ UI 编辑器 legionPanel
   * 布局矩形（位置+宽度；高度始终按内容自适应）→ 军团徽章锚点（右缘/顶对齐）→ 保持现位。
   * 所有分支统一做视口钳制（2026-12-12 修复：缓存/布局是更宽视口下的绝对坐标，
   * 窗口缩小后面板开在屏幕外看起来像「打不开」——打开时完整钳回屏内）。
   */
  _applyOpenPosition() {
    const bounds = this.getBounds?.() || null;
    const clamp = () => {
      if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return;
      // 打开时面板完整可见：面板比视口还宽/高时贴左/上边 4px
      const maxX = Math.max(4, bounds.width - this.width - 4);
      const maxY = Math.max(4, bounds.height - this.height - 4);
      this.x = Math.min(Math.max(this.x, 4), maxX);
      this.y = Math.min(Math.max(this.y, 4), maxY);
    };
    const cached = PanelPositionStore.get(this.panelId);
    if (cached) {
      this.x = cached.x;
      this.y = cached.y;
      clamp();
      return;
    }
    const rect = this.getLayoutRect?.() || null;
    if (rect && [rect.x, rect.y].every(Number.isFinite)) {
      this.x = rect.x;
      this.y = rect.y;
      if (Number(rect.width) > 0) this.width = Math.floor(Number(rect.width));
      clamp();
      return;
    }
    const anchor = this.getAnchorRect?.() || null;
    if (anchor && [anchor.x, anchor.y, anchor.width, anchor.height].every(Number.isFinite)) {
      let x = anchor.x + anchor.width - this.width;
      let y = anchor.y;
      if (Number.isFinite(bounds?.width)) {
        x = Math.max(4, Math.min(x, bounds.width - this.width - 4));
      }
      if (Number.isFinite(bounds?.height)) {
        y = Math.max(4, Math.min(y, Math.max(4, bounds.height - this.height - 4)));
      }
      this.x = x;
      this.y = y;
    }
    clamp();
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
    this._detailToggleHovered = this._hit(this._detailToggle, x, y);
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    if (this._isCloseButtonHit(x, y)) {
      this.close();
      return true;
    }
    for (const tab of this._tabRects) {
      if (this._hit(tab, x, y)) {
        if (tab.key === 'handbook') {
          this.onOpenHandbook?.();
          return true;
        }
        this._tab = tab.key;
        return true;
      }
    }
    for (const button of this._campButtons) {
      if (button.disabled !== true && this._hit(button, x, y)) {
        this.onCampAction?.(button.action, button.payload || {});
        return true;
      }
    }
    for (const button of this._meritButtons) {
      if (button.disabled !== true && this._hit(button, x, y)) {
        if (button.action === 'meritPage') {
          this._shiftMeritPage(button.payload?.kind, button.payload?.delta);
        } else {
          this.onMeritAction?.(button.action, button.payload || {});
        }
        return true;
      }
    }
    for (const button of this._prisonerButtons) {
      if (button.disabled !== true && this._hit(button, x, y)) {
        if (button.action === 'cycleTargetArmy') {
          const total = Math.max(1, Number(button.payload?.armyCount) || 1);
          this._prisonerTargetArmyIndex = (this._prisonerTargetArmyIndex + 1) % total;
          return true;
        }
        if (button.action === 'cycleBatch') {
          this._prisonerBatchIndex = (this._prisonerBatchIndex + 1) % PRISONER_BATCH_MODES.length;
          return true;
        }
        this.onPrisonerAction?.(button.action, button.payload || {});
        return true;
      }
    }
    // 单行尾部的详情开关段（仅军团页）
    if (this._tab === 'legion' && this._hit(this._detailToggle, x, y)) {
      this._expanded = !this._expanded;
      return true;
    }
    for (const chip of this._generalChips) {
      if (this._hit(chip, x, y)) {
        this.onSelectGeneral?.(chip.entity);
        return true;
      }
    }
    if (this._expanded) {
      if (this._hit(this._unitsToggle, x, y)) {
        this._unitsExpanded = !this._unitsExpanded;
        return true;
      }
      for (const stanceButton of this._stanceButtons) {
        if (this._hit(stanceButton, x, y)) {
          this._activateOrderButton(stanceButton);
          return true;
        }
      }
      for (const child of this._orderChildButtons) {
        if (this._hit(child, x, y)) {
          this._openOrderKey = null;
          this.onStanceSelect?.(child.key);
          return true;
        }
      }
    }
    // 面板内空白点击也消费（防穿透到世界层）
    return true;
  }

  /**
   * 模态输入（handleModalInput 转发）：鼠标左键/触屏沿用 handleMouseClick，
   * 手柄左摇杆移动焦点、A 激活当前焦点、B/RS 关闭面板。
   */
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
    if (!item || item.disabled === true) return false;
    switch (item.kind) {
      case 'close':
        this.close();
        return true;
      case 'tab':
        if (item.key === 'handbook') {
          this.onOpenHandbook?.();
          return true;
        }
        this._tab = item.key;
        return true;
      case 'detail':
        this._expanded = !this._expanded;
        return true;
      case 'general':
        this.onSelectGeneral?.(item.entity);
        return true;
      case 'stance':
        this._activateOrderButton(item);
        return true;
      case 'orderChild':
        this._openOrderKey = null;
        this.onStanceSelect?.(item.key);
        return true;
      case 'units':
        this._unitsExpanded = !this._unitsExpanded;
        return true;
      case 'camp':
        this.onCampAction?.(item.action, item.payload || {});
        return true;
      case 'merit':
        if (item.action === 'meritPage') {
          this._shiftMeritPage(item.payload?.kind, item.payload?.delta);
          return true;
        }
        this.onMeritAction?.(item.action, item.payload || {});
        return true;
      case 'prisoner': {
        if (item.action === 'cycleTargetArmy') {
          const total = Math.max(1, Number(item.payload?.armyCount) || 1);
          this._prisonerTargetArmyIndex = (this._prisonerTargetArmyIndex + 1) % total;
          return true;
        }
        if (item.action === 'cycleBatch') {
          this._prisonerBatchIndex = (this._prisonerBatchIndex + 1) % PRISONER_BATCH_MODES.length;
          return true;
        }
        this.onPrisonerAction?.(item.action, item.payload || {});
        return true;
      }
      default:
        return false;
    }
  }

  /**
   * 点击/确认一个军令按钮：带二级子项的（出征）切换子项行，其余触发 onStanceSelect。
   * 置灰项（disabled）不响应。
   */
  _activateOrderButton(button) {
    if (!button || button.disabled === true) return false;
    if (Array.isArray(button.children) && button.children.length > 0) {
      this._openOrderKey = this._openOrderKey === button.key ? null : button.key;
      return true;
    }
    if (button.key !== button.activeKey) {
      this._openOrderKey = null;
      this.onStanceSelect?.(button.key);
    }
    return true;
  }

  /** 渲染末收集本帧可聚焦控件（顺序：页签 → 当前页控件 → 关闭）。 */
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
        disabled: rect.disabled === true,
        ...(extra || {})
      });
    };
    for (const tab of this._tabRects) push('tab', tab, { key: tab.key });
    if (this._tab === 'legion') {
      if (this._detailToggle) push('detail', this._detailToggle);
      if (this._expanded === true) {
        for (const chip of this._generalChips) push('general', chip, { entity: chip.entity });
        if (this._unitsToggle) push('units', this._unitsToggle);
        for (const stance of this._stanceButtons) {
          push('stance', stance, {
            key: stance.key,
            activeKey: stance.activeKey,
            children: stance.children
          });
        }
        for (const child of this._orderChildButtons) {
          push('orderChild', child, { key: child.key });
        }
      }
    } else if (this._tab === 'prisoners') {
      for (const button of this._prisonerButtons) {
        push('prisoner', button, { action: button.action, payload: button.payload });
      }
    } else if (this._tab === 'camps') {
      for (const button of this._campButtons) {
        push('camp', button, { action: button.action, payload: button.payload });
      }
    } else if (this._tab === 'merit') {
      for (const button of this._meritButtons) {
        push('merit', button, { action: button.action, payload: button.payload });
      }
    }
    push('close', this._closeButtonRect());
    this._focusables = list;
    if (list.length === 0) this._gamepadFocusIndex = -1;
    else if (this._gamepadFocusIndex >= list.length) this._gamepadFocusIndex = list.length - 1;
  }

  _drawGamepadFocus(ctx) {
    if (this._gamepadFocusIndex < 0 || this._gamepadFocusIndex >= this._focusables.length) return;
    const rect = this._focusables[this._gamepadFocusIndex];
    if (!rect || rect.disabled === true) return;
    ctx.save();
    ctx.strokeStyle = '#ffd34d';
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x + 1, rect.y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2));
    ctx.restore();
  }

  /** 头像解析（CompanionListPanel 同款：avatarImageId → AssetManager 懒解析，未就绪回退首字）。 */
  _resolveAvatarImage(entity) {
    const imageId = String(entity?.avatarImageId || '').trim();
    if (!imageId) return null;
    const assetManager = this.getAssetManager?.() || null;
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

  /** 小旗帜图标（旗杆 + 三角旗，原右侧徽章条同款造型缩小版）。 */
  _drawFlag(ctx, x, centerY, size) {
    const poleTop = centerY - size * 0.6;
    ctx.strokeStyle = LABEL_COLOR;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, poleTop);
    ctx.lineTo(x, poleTop + size * 1.15);
    ctx.stroke();
    ctx.fillStyle = LABEL_COLOR;
    ctx.beginPath();
    ctx.moveTo(x, poleTop);
    ctx.lineTo(x + size * 0.62, poleTop + size * 0.28);
    ctx.lineTo(x, poleTop + size * 0.55);
    ctx.closePath();
    ctx.fill();
  }

  /** 将领卡网格指标（详情区宽度缩进一级）。 */
  _gridMetrics(detailWidth) {
    const gridWidth = detailWidth - PADDING_X;
    const cellWidth = Math.floor((gridWidth - GENERAL_GAP * (GENERAL_COLUMNS - 1)) / GENERAL_COLUMNS);
    return { cellWidth, rowHeight: CARD_HEIGHT + GENERAL_GAP };
  }

  /** 当前展开的二级军令是否有子项（决定是否预留二级行高度）。 */
  _hasOpenOrderChildren(info) {
    if (!this._openOrderKey) return false;
    return (Array.isArray(info?.stances) ? info.stances : []).some(stance => (
      stance?.key === this._openOrderKey && Array.isArray(stance.children) && stance.children.length > 0
    ));
  }

  /** 按内容计算面板高度（点击命中区与绘制一致）。 */
  _measure({ supplies, info, generals, prisoners, camps, merit = null }) {
    // 窄面板（大地图抽屉 276 宽）下俘虏/营地行改为「文字一行 + 按钮一行」避免重叠
    const narrow = this.width < 320;
    if (this._tab === 'merit') {
      const personal = Math.min(5, Array.isArray(merit?.personal) ? merit.personal.length : 0);
      const army = Math.min(4, Array.isArray(merit?.army) ? merit.army.length : 0);
      const trophies = Math.min(3, Array.isArray(merit?.trophies) ? merit.trophies.length : 0);
      const exchangeRows = Math.max(1, Array.isArray(merit?.exchange) ? merit.exchange.length : 0);
      const dailyRows = merit?.exchangeDaily ? 1 : 0;
      // 精确对齐渲染游标：余额 + 4 个小节标题共 5 个 ROW_HEIGHT，内容行各按 MERIT_ROW_HEIGHT 计
      return TITLE_HEIGHT + TAB_BAR_HEIGHT + SECTION_GAP + 5 * ROW_HEIGHT
        + (Math.max(1, personal) + Math.max(1, army) + exchangeRows + Math.max(1, trophies) + dailyRows) * MERIT_ROW_HEIGHT
        + PADDING_X * 2;
    }
    if (this._tab === 'camps') {
      const list = Array.isArray(camps?.camps) ? camps.camps : [];
      const rows = Math.max(1, Math.min(8, list.length));
      const rowHeight = narrow ? CAMP_ROW_HEIGHT + 26 : CAMP_ROW_HEIGHT;
      const purchaseCount = list.length > 0 && Array.isArray(camps?.purchaseCities)
        ? Math.min(2, camps.purchaseCities.length)
        : 0;
      // 勘探经济 M2：仅当宿主注入 survey 快照时追加高度（旧测试/无勘探快照时公式逐像素不变）
      const surveyExtra = list.length > 0 && camps?.survey
        ? 60 + Math.min(3, Array.isArray(camps.survey.active) ? camps.survey.active.length : 0) * 24
        : 0;
      // 勘探经济 M3：外勤采掘区（未注入 veinWork 快照时高度不变）
      const veinExtra = list.length > 0 && camps?.veinWork
        ? this._measureVeinWorkHeight(camps.veinWork)
        : 0;
      return TITLE_HEIGHT + TAB_BAR_HEIGHT + SECTION_GAP + rows * rowHeight
        + (purchaseCount > 0 ? purchaseCount * 28 + 8 : 0) + surveyExtra + veinExtra + PADDING_X * 2;
    }
    if (this._tab === 'prisoners') {
      const heroRows = Math.min(6, prisoners?.heroes?.length || 0);
      const ownRows = Math.min(4, prisoners?.ownCapturedHeroes?.length || 0);
      const heroRowHeight = narrow ? PRISONER_ROW_HEIGHT + 26 : PRISONER_ROW_HEIGHT;
      return TITLE_HEIGHT + TAB_BAR_HEIGHT + ROW_HEIGHT * 2 + PRISONER_BATCH_HEIGHT
        + heroRows * heroRowHeight
        + (prisoners?.heroes?.length ? PRISONER_ACTION_HEIGHT + SECTION_GAP : 0)
        + PRISONER_ACTION_HEIGHT
        + (ownRows > 0 ? 24 + ownRows * PRISONER_ROW_HEIGHT : 0)
        + PADDING_X * 2;
    }
    let height = TITLE_HEIGHT + TAB_BAR_HEIGHT + SECTION_GAP;
    // 模块 21：注入 forage 时追加「草料/链上可用粮」一行；未注入 forage 的旧测试高度逐像素不变
    if (supplies) height += ROW_HEIGHT * (supplies.forage != null ? 2 : 1);
    height += MERGED_ROW_HEIGHT;
    if (info && this._expanded === true) {
      const rows = Math.ceil(generals.length / GENERAL_COLUMNS);
      if (generals.length > 0) height += rows * (CARD_HEIGHT + GENERAL_GAP) + 2;
      const unitRows = Math.min(MAX_UNIT_ROWS, Array.isArray(info?.units) ? info.units.length : 0);
      height += SECTION_GAP
        + ROW_HEIGHT                    // 同屏/后备
        + ROW_HEIGHT                    // 兵种名册折叠行
        + (this._unitsExpanded === true ? unitRows * UNIT_ROW_HEIGHT : 0)
        + SECTION_GAP + STANCE_HEIGHT;  // 军团军令（一级 4 项）
      if (this._hasOpenOrderChildren(info)) height += ORDER_CHILD_HEIGHT + 4;
    }
    return height + PADDING_X;
  }

  /** 当前批量档位对普通俘虏池的实际数量（0 表示无普通俘虏）。 */
  _prisonerBatchCount(count) {
    const total = Math.max(0, Math.floor(Number(count) || 0));
    if (total <= 0) return 0;
    const mode = PRISONER_BATCH_MODES[Math.min(this._prisonerBatchIndex, PRISONER_BATCH_MODES.length - 1)]?.key;
    if (mode === 'ten') return Math.min(10, total);
    if (mode === 'all') return total;
    return 1;
  }

  /** 俘虏页：普通俘虏数量/位置 + 批量数量档位 + 武将战俘处置。 */
  _renderPrisonerPage(ctx, { prisoners, rowLeft, rowMaxWidth, cursorY }) {
    const armyId = prisoners?.armyId || '';
    const targetArmies = Array.isArray(prisoners?.targetArmies) && prisoners.targetArmies.length > 0
      ? prisoners.targetArmies
      : [{ armyId }];
    const targetIndex = Math.min(this._prisonerTargetArmyIndex, targetArmies.length - 1);
    const targetArmyId = targetArmies[targetIndex]?.armyId || armyId;
    const count = Math.max(0, Number(prisoners?.count) || 0);
    const capacity = Math.max(0, Number(prisoners?.capacity) || 0);
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText(prisoners?.atCity ? '城市监狱' : '随军俘虏', rowLeft, cursorY + ROW_HEIGHT / 2);
    ctx.fillStyle = VALUE_COLOR;
    ctx.fillText(capacity > 0 && !prisoners?.atCity ? `${count} / 容量 ${capacity}` : `${count} 人`, rowLeft + 76,
      cursorY + ROW_HEIGHT / 2);
    ctx.fillStyle = STATE_COLOR;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillText(prisoners?.atCity
      ? `已抵达：${prisoners.cityId}`
      : (prisoners?.prisonCityId ? `监狱：${prisoners.prisonCityId}` : '随军团行动（每日消耗军粮）'),
      rowLeft + rowMaxWidth * 0.56, cursorY + ROW_HEIGHT / 2);
    cursorY += ROW_HEIGHT;

    ctx.fillStyle = MUTED_COLOR;
    const nextDay = prisoners?.nextPrisonRecruitDay;
    ctx.fillText(prisoners?.atCity
      ? `普通士兵每 30 日自动招降${nextDay ? `；下次第 ${nextDay} 日` : ''}；武将需手动处置。`
      : (prisoners?.visitedCity ? '这座城市尚无在押俘虏；以下为当前随军俘虏。' : '需亲自抵达监狱城市才能提回；随军俘虏每日消耗军粮。'),
    rowLeft, cursorY + ROW_HEIGHT / 2);
    cursorY += ROW_HEIGHT + 2;

    const heroIds = Array.isArray(prisoners?.heroes)
      ? prisoners.heroes.map(hero => hero.heroId).filter(Boolean)
      : [];
    const heroCount = heroIds.length;
    const batchMode = PRISONER_BATCH_MODES[Math.min(this._prisonerBatchIndex, PRISONER_BATCH_MODES.length - 1)];
    const batchAmount = this._prisonerBatchCount(count);
    const batchButton = {
      x: rowLeft + rowMaxWidth - 92,
      y: cursorY + 1,
      width: 92,
      height: PRISONER_BATCH_HEIGHT - 4,
      action: 'cycleBatch',
      payload: {},
      disabled: count <= 0
    };
    this._prisonerButtons.push(batchButton);
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = MUTED_COLOR;
    ctx.fillText(
      count > 0 ? `批量处置数量：本次 ${batchAmount} / 共 ${count}` : '批量处置数量：无可处置普通俘虏',
      rowLeft, cursorY + PRISONER_BATCH_HEIGHT / 2, Math.max(60, rowMaxWidth - 100)
    );
    ctx.fillStyle = batchButton.disabled ? STANCE_BG_DISABLED : STANCE_BG;
    ctx.fillRect(batchButton.x, batchButton.y, batchButton.width, batchButton.height);
    ctx.strokeStyle = 'rgba(120,140,180,.35)';
    ctx.strokeRect(batchButton.x + 0.5, batchButton.y + 0.5, batchButton.width - 1, batchButton.height - 1);
    ctx.fillStyle = batchButton.disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT;
    ctx.textAlign = 'center';
    ctx.fillText(`${batchMode.label} ▸`, batchButton.x + batchButton.width / 2,
      batchButton.y + batchButton.height / 2);
    ctx.textAlign = 'left';
    cursorY += PRISONER_BATCH_HEIGHT + 2;

    const narrow = this.width < 320;
    const heroRowHeight = narrow ? PRISONER_ROW_HEIGHT + 26 : PRISONER_ROW_HEIGHT;
    const heroes = Array.isArray(prisoners?.heroes) ? prisoners.heroes.slice(0, 6) : [];
    for (const hero of heroes) {
      const rect = { x: rowLeft, y: cursorY, width: rowMaxWidth, height: heroRowHeight - 5 };
      ctx.fillStyle = 'rgba(35,48,85,.62)';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(hero.name || hero.heroId, rect.x + 8, rect.y + 14, rect.width - 16);
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = hero.protected ? STATE_COLOR : MUTED_COLOR;
      const status = hero.inTransit ? '押送途中' : (hero.protected ? '剧情保护' : `赎金 ${hero.ransom ?? '-'}`);
      ctx.fillText(status, rect.x + 8, rect.y + 31);
      if (!hero.protected && !hero.inTransit) {
        const actions = [
          { action: 'heroRecruit', label: '招降', width: 46 },
          ...(prisoners?.atCity
            ? [{ action: 'heroRansomAccept', label: `赎${hero.ransom ?? ''}`, width: 68 }]
            : []),
          { action: 'heroRelease', label: '释放', width: 46 },
          { action: 'heroExecute', label: '处斩', width: 46 }
        ];
        let buttonX = rect.x + rect.width - 8;
        const buttonY = narrow ? rect.y + 36 : rect.y + 6;
        for (let index = actions.length - 1; index >= 0; index -= 1) {
          const action = actions[index];
          buttonX -= action.width;
          const button = { x: buttonX, y: buttonY, width: action.width - 5, height: 25,
            action: action.action,
            payload: {
              heroId: hero.heroId,
              armyId: targetArmyId,
              cityId: prisoners?.cityId || null
            } };
          this._prisonerButtons.push(button);
          ctx.fillStyle = STANCE_BG_ACTIVE;
          ctx.fillRect(button.x, button.y, button.width, button.height);
          ctx.strokeStyle = 'rgba(201,162,39,.45)';
          ctx.strokeRect(button.x + 0.5, button.y + 0.5, button.width - 1, button.height - 1);
          ctx.fillStyle = STANCE_TEXT_ACTIVE;
          ctx.font = '11px Microsoft YaHei, Arial';
          ctx.textAlign = 'center';
          ctx.fillText(action.label, button.x + button.width / 2, button.y + button.height / 2);
          ctx.textAlign = 'left';
          buttonX -= 6;
        }
      }
      cursorY += heroRowHeight;
    }

    const atCity = prisoners?.atCity === true;
    const actions = atCity
      ? [
          {
            key: 'extract',
            label: `提回全部→${targetIndex + 1}/${targetArmies.length}`,
            disabled: count <= 0 && heroCount <= 0,
            action: 'extract'
          },
          ...(targetArmies.length > 1
            ? [{ key: 'cycleTarget', label: '换军团', disabled: false, action: 'cycleTargetArmy' }]
            : []),
          { key: 'cityRelease', label: '释放', disabled: count <= 0, action: 'cityRelease' },
          { key: 'cityExecute', label: '处决', disabled: count <= 0, action: 'cityExecute' }
        ]
      : [
          { key: 'send', label: '押送城市监狱', disabled: (count <= 0 && heroCount <= 0) || Boolean(prisoners?.prisonCityId) },
          { key: 'release', label: '释放俘虏', disabled: count <= 0 || Boolean(prisoners?.prisonCityId) },
          { key: 'execute', label: '处决俘虏', disabled: count <= 0 || Boolean(prisoners?.prisonCityId) }
        ];
    const buttonGap = 6;
    const buttonWidth = Math.floor((rowMaxWidth - buttonGap * (actions.length - 1)) / actions.length);
    actions.forEach((action, index) => {
      const isExtract = action.key === 'extract';
      const rect = {
        x: rowLeft + index * (buttonWidth + buttonGap), y: cursorY + 4,
        width: buttonWidth, height: PRISONER_ACTION_HEIGHT,
        action: action.action || action.key,
        payload: {
          armyId: targetArmyId,
          cityId: prisoners?.cityId || null,
          armyCount: targetArmies.length,
          count: isExtract ? count : batchAmount,
          heroIds: isExtract ? heroIds : undefined
        },
        disabled: action.disabled
      };
      this._prisonerButtons.push(rect);
      ctx.fillStyle = action.disabled ? STANCE_BG_DISABLED : STANCE_BG_ACTIVE;
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = 'rgba(201,162,39,.4)';
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      ctx.fillStyle = action.disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT_ACTIVE;
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(action.label, rect.x + rect.width / 2, rect.y + rect.height / 2);
      ctx.textAlign = 'left';
    });
    cursorY += PRISONER_ACTION_HEIGHT + 8;

    const ownCaptured = Array.isArray(prisoners?.ownCapturedHeroes)
      ? prisoners.ownCapturedHeroes.slice(0, 4)
      : [];
    if (ownCaptured.length === 0) return;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('我方被俘武将（可付款赎回）', rowLeft, cursorY);
    cursorY += 16;
    for (const hero of ownCaptured) {
      const rect = { x: rowLeft, y: cursorY, width: rowMaxWidth, height: PRISONER_ROW_HEIGHT - 5 };
      ctx.fillStyle = 'rgba(60,35,35,.55)';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(hero.name || hero.heroId, rect.x + 8, rect.y + 14);
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = MUTED_COLOR;
      ctx.fillText(hero.inTransit ? '押送途中' : `赎金 ${hero.ransom ?? '-'}`, rect.x + 8, rect.y + 31);
      const inTransit = hero.inTransit === true;
      const button = {
        x: rect.x + rect.width - 76,
        y: rect.y + 6,
        width: 68,
        height: 25,
        action: 'ownHeroRansom',
        disabled: inTransit,
        payload: { heroId: hero.heroId }
      };
      this._prisonerButtons.push(button);
      ctx.fillStyle = inTransit ? STANCE_BG_DISABLED : STANCE_BG_ACTIVE;
      ctx.fillRect(button.x, button.y, button.width, button.height);
      ctx.strokeStyle = 'rgba(201,162,39,.45)';
      ctx.strokeRect(button.x + 0.5, button.y + 0.5, button.width - 1, button.height - 1);
      ctx.fillStyle = inTransit ? STANCE_TEXT_DISABLED : STANCE_TEXT_ACTIVE;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(inTransit ? '押送中' : `赎回${hero.ransom ?? ''}`,
        button.x + button.width / 2, button.y + button.height / 2);
      ctx.textAlign = 'left';
      cursorY += PRISONER_ROW_HEIGHT;
    }
  }

  /** 营地页：跨场景营地等级/缺口/升级与调度入口（数据来自 campFoundation 升级快照）。 */
  _renderCampsPage(ctx, campsData, { rowLeft, rowMaxWidth, cursorY }) {
    this._campButtons = [];
    const list = Array.isArray(campsData?.camps) ? campsData.camps : [];
    ctx.textBaseline = 'middle';
    if (list.length === 0) {
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = MUTED_COLOR;
      ctx.fillText('暂无营地：扎营后可在任意场景通过本页管理营地等级。', rowLeft, cursorY + CAMP_ROW_HEIGHT / 2);
      return;
    }
    cursorY += SECTION_GAP;
    const narrow = this.width < 320;
    const rowHeight = narrow ? CAMP_ROW_HEIGHT + 26 : CAMP_ROW_HEIGHT;
    for (const camp of list.slice(0, 8)) {
      const rowRect = { x: rowLeft, y: cursorY, width: rowMaxWidth, height: rowHeight - 4 };
      if (camp.current === true) {
        ctx.fillStyle = 'rgba(74, 58, 29, 0.35)';
        ctx.beginPath();
        ctx.roundRect(rowRect.x, rowRect.y, rowRect.width, rowRect.height, 4);
        ctx.fill();
      }
      const title = `${camp.name || camp.campId}${camp.current ? '（当前）' : ''}`;
      ctx.font = 'bold 12px Microsoft YaHei, Arial';
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText(title, rowLeft + 4, cursorY + (narrow ? 10 : 11),
        narrow ? rowMaxWidth - 8 : rowMaxWidth * 0.58);
      const levelText = camp.nextLevel
        ? `Lv.${camp.level}/${camp.maxLevel} → L${camp.nextLevel} ${camp.nextName || ''}`
        : `Lv.${camp.level}/${camp.maxLevel}（已满级）`;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = camp.performing ? STANCE_TEXT_ACTIVE : VALUE_COLOR;
      ctx.fillText(camp.performing ? `${levelText} · 升级演出中…` : levelText,
        rowLeft + 4, cursorY + (narrow ? 24 : 27), narrow ? rowMaxWidth - 8 : rowMaxWidth - 150);

      // 第二行：缺口/提示
      let detailText = '';
      let detailColor = MUTED_COLOR;
      if (Array.isArray(camp.costs) && camp.costs.length > 0 && camp.missingTotal > 0) {
        detailText = camp.costs
          .filter(entry => entry.missing > 0)
          .map(entry => `${resourceLabel(entry.key || entry.itemId)} ${entry.have}/${entry.quantity}`)
          .join('  ');
        detailColor = '#e08a5a';
      } else if (camp.hint) {
        detailText = camp.hint;
        detailColor = camp.requirementsMet === false ? '#e08a5a' : MUTED_COLOR;
      }
      if (camp.emergencyEligible === true) {
        const foodTip = `紧急调粮+${camp.emergencyFoodQuantity || 0}（运费${camp.emergencyFoodFee || 0}）`;
        detailText = detailText ? `${detailText} · ${foodTip}` : foodTip;
        if (camp.missingTotal === 0) detailColor = '#e0b45a';
      }
      if (detailText) {
        ctx.font = '10px Microsoft YaHei, Arial';
        ctx.fillStyle = detailColor;
        ctx.fillText(detailText, rowLeft + 4, cursorY + 37, narrow ? rowMaxWidth - 8 : rowMaxWidth - 150);
      }

      // 右侧按钮（窄面板下移到文字行下方，避免与标题/提示重叠）
      const buttons = [];
      if (camp.nextLevel) {
        if (Number(camp.missingTotal) === 0) {
          buttons.push({ label: '升级', action: 'upgrade', disabled: camp.canUpgrade !== true });
        } else {
          buttons.push({ label: CAMP_TRANSPORT_LABELS.dispatch, action: 'dispatch', disabled: camp.canDispatch !== true });
          if (camp.manualTransportAvailable === true || camp.autoRouteAvailable === true) {
            buttons.push({ label: CAMP_TRANSPORT_LABELS.manual, action: 'manual', disabled: camp.canManualTransport === false });
          }
          if (camp.autoRouteAvailable === true) {
            buttons.push({ label: CAMP_TRANSPORT_LABELS.autoRoute, action: 'autoRoute', disabled: camp.canAutoRoute !== true });
          }
        }
      }
      if (camp.emergencyEligible === true) {
        buttons.push({ label: CAMP_TRANSPORT_LABELS.emergencyFood, action: 'emergency', disabled: camp.canEmergencyTransfer !== true });
      }
      let buttonX = rowLeft + rowMaxWidth - 4;
      for (let index = buttons.length - 1; index >= 0; index -= 1) {
        const item = buttons[index];
        const width = item.label.length >= 4 ? 56 : 40;
        const rect = {
          x: buttonX - width,
          y: cursorY + (narrow ? 44 : 12),
          width,
          height: 22,
          disabled: item.disabled === true
        };
        buttonX = rect.x - 4;
        const button = { ...rect, action: item.action, payload: { campId: camp.campId } };
        this._campButtons.push(button);
        ctx.fillStyle = item.disabled ? STANCE_BG_DISABLED : (item.action === 'emergency' ? 'rgba(120, 58, 29, 0.85)' : STANCE_BG);
        ctx.beginPath();
        ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
        ctx.fill();
        ctx.strokeStyle = item.disabled ? 'rgba(102, 112, 134, 0.35)' : 'rgba(201,162,39,.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = '10px Microsoft YaHei, Arial';
        ctx.textAlign = 'center';
        ctx.fillStyle = item.disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT_ACTIVE;
        ctx.fillText(item.label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
        ctx.textAlign = 'left';
      }
      cursorY += rowHeight;
    }
    this._renderCampPurchaseSection(ctx, campsData, list, { rowLeft, rowMaxWidth, cursorY });
    const purchaseCount = Math.min(2, Array.isArray(campsData?.purchaseCities) ? campsData.purchaseCities.length : 0);
    const afterPurchaseY = cursorY + (purchaseCount > 0 ? purchaseCount * 28 + 8 : 0);
    if (campsData?.survey) {
      this._renderCampSurveySection(ctx, campsData.survey, list, { rowLeft, rowMaxWidth, cursorY: afterPurchaseY });
    }
    const surveyRows = Array.isArray(campsData?.survey?.active) ? Math.min(3, campsData.survey.active.length) : 0;
    const afterSurveyY = afterPurchaseY + (campsData?.survey ? 60 + surveyRows * 24 : 0);
    if (campsData?.veinWork) {
      const targetCamp = list.find(item => item.current === true) || list[0];
      this._renderCampVeinWorkSection(ctx, campsData.veinWork, {
        rowLeft, rowMaxWidth, cursorY: afterSurveyY, campId: targetCamp?.campId || null
      });
    }
  }

  _measureVeinWorkHeight(vw) {
    const visibleRows = Math.min(3, Array.isArray(vw?.rows) ? vw.rows.length : 0);
    return 26 + (!vw?.unlocked ? 18 : 0) + (vw?.inTransitNote ? 16 : 0) + visibleRows * 34 + 6;
  }

  /**
   * 勘探经济 M3：营地页「外勤采掘」子区块（玩家决定挖哪个矿、派几人，随时增减或召回）。
   * 所有按钮走 onCampAction('veinPorter*') → 命令 camp.veinPorter.adjust，不直接 new Flow。
   */
  _renderCampVeinWorkSection(ctx, vw, { rowLeft, rowMaxWidth, cursorY, campId = null }) {
    const resolvedCampId = campId || vw.campId || null;
    const drawBtn = (rect, label) => {
      ctx.fillStyle = rect.disabled ? STANCE_BG_DISABLED : STANCE_BG;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
      ctx.fill();
      ctx.strokeStyle = rect.disabled ? 'rgba(102, 112, 134, 0.35)' : 'rgba(201,162,39,.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = '10px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = rect.disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT_ACTIVE;
      ctx.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
      ctx.textAlign = 'left';
    };

    let y = cursorY;
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('外勤采掘', rowLeft + 4, y + 13);

    const recallRect = { x: rowLeft + rowMaxWidth - 90, y: y + 3, width: 86, height: 20, disabled: !(Number(vw.assignedTotal) > 0) };
    const recallBtn = { ...recallRect, action: 'veinPorterRecallAll', payload: { campId: resolvedCampId, clearAll: true } };
    this._campButtons.push(recallBtn);
    drawBtn(recallRect, '召回全部外勤');
    y += 26;

    if (!vw.unlocked) {
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = '#e6b85c';
      ctx.fillText('民夫外勤采矿需营地升至 L2 军营解锁', rowLeft + 4, y + 9, rowMaxWidth - 8);
      y += 18;
    }

    if (vw.inTransitNote) {
      ctx.font = '10px Microsoft YaHei, Arial';
      ctx.fillStyle = MUTED_COLOR;
      ctx.fillText(vw.inTransitNote, rowLeft + 4, y + 8, rowMaxWidth - 8);
      y += 16;
    }

    const rows = (Array.isArray(vw.rows) ? vw.rows : []).slice(0, 3);
    for (const row of rows) {
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`${row.name}（余${row.remaining}）`, rowLeft + 4, y + 10, Math.max(60, rowMaxWidth - 128));

      ctx.font = '10px Microsoft YaHei, Arial';
      ctx.fillStyle = row.status === 'guarded' || row.status === 'depleted'
        ? '#e8797f'
        : (row.status === 'full' || row.status === 'tooFar' ? '#e6b85c' : MUTED_COLOR);
      const stText = `${row.statusText || ''}${row.assignedCount > 0 ? ` · 已派${row.assignedCount}人` : ''}`;
      ctx.fillText(stText, rowLeft + 4, y + 25, Math.max(60, rowMaxWidth - 128));

      const addRect = { x: rowLeft + rowMaxWidth - 114, y: y + 6, width: 52, height: 22, disabled: row.canAdd !== true };
      const subRect = { x: rowLeft + rowMaxWidth - 58, y: y + 6, width: 54, height: 22, disabled: row.canRemove !== true };
      this._campButtons.push({ ...addRect, action: 'veinPorterAdd', payload: { campId: resolvedCampId, placementId: row.placementId, delta: 1 } });
      this._campButtons.push({ ...subRect, action: 'veinPorterRemove', payload: { campId: resolvedCampId, placementId: row.placementId, delta: -1 } });
      drawBtn(addRect, '增派1人');
      drawBtn(subRect, '减少1人');
      y += 34;
    }
  }

  /**
   * 勘探经济 M2：营地页「区域远勘」子区块（初勘补勘按钮 / 派遣方式切换 / 发起远勘选点 / 取消勘探）。
   * 按钮全部推入 _campButtons，自动复用鼠标点击与手柄 _focusables 焦点体系，不动一级页签与军团页索引。
   */
  _renderCampSurveySection(ctx, survey, list, { rowLeft, rowMaxWidth, cursorY }) {
    const targetCamp = list.find(item => item.current === true) || list[0];
    const campId = targetCamp?.campId || null;
    const drawChip = (rect, label, accent = false) => {
      ctx.fillStyle = rect.disabled ? STANCE_BG_DISABLED : (accent ? 'rgba(58, 76, 38, 0.85)' : STANCE_BG);
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
      ctx.fill();
      ctx.strokeStyle = rect.disabled ? 'rgba(102, 112, 134, 0.35)' : 'rgba(201,162,39,.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = '10px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = rect.disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT_ACTIVE;
      ctx.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
      ctx.textAlign = 'left';
    };

    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('区域远勘', rowLeft + 4, cursorY + 13);

    // M4↔M2 衔接：缺料一键调度动作「查看已探明矿点」同源按钮，直达大地图矿标记层（宽度不足时不画避免重叠）
    const mapLabel = CAMP_TRANSPORT_LABELS.viewProspectedSites;
    const mapBtnW = Math.max(82, mapLabel.length * 11 + 12);
    if (rowMaxWidth > mapBtnW + 140) {
      const mapRect = { x: rowLeft + 54, y: cursorY + 2, width: mapBtnW, height: 22, disabled: false };
      this._campButtons.push({ ...mapRect, action: 'viewProspectedSites', payload: {} });
      drawChip(mapRect, mapLabel);
    }

    if (survey.initialDone) {
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = '#8fd6a1';
      ctx.textAlign = 'right';
      ctx.fillText(INITIAL_PROSPECT_DONE_TEXT, rowLeft + rowMaxWidth - 4, cursorY + 13);
      ctx.textAlign = 'left';
    } else {
      const rect = { x: rowLeft + rowMaxWidth - 80, y: cursorY + 2, width: 76, height: 22, disabled: false };
      const button = { ...rect, action: 'initialProspect', payload: { campId } };
      this._campButtons.push(button);
      drawChip(rect, survey.initialButtonLabel || INITIAL_PROSPECT_BUTTON_TEXT);
    }

    // 第二行：派遣方式（当前队伍 / 主角亲往）+「勘探」发起按钮（文字统一来自军令目录）
    const modeY = cursorY + 26;
    const modeRect = { x: rowLeft + 4, y: modeY + 1, width: 112, height: 22, disabled: false };
    this._campButtons.push({ ...modeRect, action: 'toggleSurveyDispatchMode', payload: { campId } });
    drawChip(modeRect, survey.personalMode ? '派遣：主角亲往' : '派遣：当前队伍');

    const startRect = { x: modeRect.x + modeRect.width + 6, y: modeY + 1, width: 56, height: 22, disabled: false };
    this._campButtons.push({
      ...startRect, action: 'startSurvey', payload: { campId, personal: survey.personalMode === true }
    });
    drawChip(startRect, survey.surveyLabel || getArmyCommandLabel('survey'), true);

    ctx.font = '10px Microsoft YaHei, Arial';
    ctx.fillStyle = MUTED_COLOR;
    ctx.fillText(
      `耗 ${survey.foodCost ?? 5} 粮草 · 地面点选目标圈（中途撤回不退粮草）`,
      startRect.x + startRect.width + 8, modeY + 12,
      Math.max(40, rowLeft + rowMaxWidth - (startRect.x + startRect.width + 12))
    );

    // 进行中勘探单（最多显示 3 单）
    const active = Array.isArray(survey.active) ? survey.active.slice(0, 3) : [];
    for (let i = 0; i < active.length; i += 1) {
      const item = active[i];
      const y = cursorY + 54 + i * 24;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      const who = item.personal ? '主角亲往' : '队伍';
      const detail = item.phase === 'surveying' ? `${item.phaseText} ${item.progressPct ?? 0}%` : (item.phaseText || '行军中');
      ctx.fillText(`${who}·${item.sceneId || ''}：${detail}`, rowLeft + 4, y + 12, Math.max(50, rowMaxWidth - 78));
      const cancelRect = { x: rowLeft + rowMaxWidth - 66, y: y + 2, width: 62, height: 20, disabled: false };
      this._campButtons.push({ ...cancelRect, action: 'cancelSurvey', payload: { surveyId: item.surveyId } });
      drawChip(cancelRect, survey.cancelLabel || CANCEL_SURVEY_BUTTON_TEXT);
    }
  }

  _renderCampPurchaseSection(ctx, campsData, list, { rowLeft, rowMaxWidth, cursorY }) {
    const purchaseCities = list.length > 0 && Array.isArray(campsData?.purchaseCities) ? campsData.purchaseCities : [];
    const purchaseRows = purchaseCities.slice(0, 2);
    if (purchaseRows.length === 0) return;
    cursorY += 4;
    const targetCamp = list.find(item => item.current === true) || list[0];
    for (const city of purchaseRows) {
      const stock = city.stock || {};
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText(
        `${CAMP_TRANSPORT_LABELS.purchase}·${city.name || city.cityId}（存 粮${stock.food ?? 0} 木${stock.wood ?? 0} 铁${stock.iron ?? 0}）`,
        rowLeft + 4, cursorY + 13, Math.max(60, rowMaxWidth - 170)
      );
      const items = [
        { resourceKey: 'iron', label: '买铁10' },
        { resourceKey: 'wood', label: '买木10' },
        { resourceKey: 'food', label: '买粮10' }
      ];
      let buyX = rowLeft + rowMaxWidth - 4;
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index];
        const rect = {
          x: buyX - 46, y: cursorY + 1, width: 46, height: 24, disabled: false,
          action: 'purchase',
          payload: { campId: targetCamp.campId, cityId: city.cityId, resourceKey: item.resourceKey, quantity: 10 }
        };
        buyX = rect.x - 4;
        this._campButtons.push(rect);
        ctx.fillStyle = STANCE_BG;
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
        ctx.strokeStyle = 'rgba(201,162,39,.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
        ctx.font = '10px Microsoft YaHei, Arial';
        ctx.textAlign = 'center';
        ctx.fillStyle = STANCE_TEXT_ACTIVE;
        ctx.fillText(item.label, rect.x + rect.width / 2, rect.y + rect.height / 2);
        ctx.textAlign = 'left';
      }
      cursorY += 28;
    }
  }

  _shiftMeritPage(kind, delta) {
    const step = Math.max(1, Math.floor(Number(delta) || 0));
    if (kind === 'army') this._meritArmyPage = Math.max(0, this._meritArmyPage + step);
    else this._meritPersonalPage = Math.max(0, this._meritPersonalPage + step);
  }

  /** 军功页：余额 + ①个人物品（无限货架）②军队与营地军备（批次限量）③兑换铜钱/军饷 + 战旗上交。 */
  _renderMeritPage(ctx, merit, { rowLeft, rowMaxWidth, cursorY }) {
    const amount = Math.max(0, Math.floor(Number(merit?.amount) || 0));
    const campLevel = Math.max(1, Math.floor(Number(merit?.campLevel) || 1));
    cursorY += SECTION_GAP;
    ctx.textBaseline = 'middle';

    const drawButton = (x, y, width, height, label, enabled, action, payload) => {
      const rect = { x, y, width, height, action, payload: payload || {}, disabled: enabled !== true };
      this._meritButtons.push(rect);
      ctx.fillStyle = enabled ? STANCE_BG_ACTIVE : STANCE_BG_DISABLED;
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = enabled ? 'rgba(201,162,39,.5)' : 'rgba(102,112,134,.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillStyle = enabled ? STANCE_TEXT_ACTIVE : STANCE_TEXT_DISABLED;
      ctx.textAlign = 'center';
      ctx.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
      ctx.textAlign = 'left';
    };

    // 余额
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('军功余额', rowLeft, cursorY + ROW_HEIGHT / 2);
    ctx.fillStyle = '#ffd66b';
    ctx.font = 'bold 14px Microsoft YaHei, Arial';
    ctx.fillText(`${amount}`, rowLeft + 62, cursorY + ROW_HEIGHT / 2);
    cursorY += ROW_HEIGHT;

    // ① 个人物品（无限货架）
    const personalAll = Array.isArray(merit?.personal) ? merit.personal : [];
    const personalPages = Math.max(1, Math.ceil(personalAll.length / 5));
    const personalPage = Math.min(this._meritPersonalPage, personalPages - 1);
    this._meritPersonalPage = personalPage;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText(`个人物品（不限购 · 军功够可连续买满） ${personalPage + 1}/${personalPages}`, rowLeft, cursorY + ROW_HEIGHT / 2);
    if (personalPages > 1) {
      drawButton(rowLeft + rowMaxWidth - 92, cursorY + 4, 44, 20, '上一页', personalPage > 0, 'meritPage', { kind: 'personal', delta: -1 });
      drawButton(rowLeft + rowMaxWidth - 44, cursorY + 4, 44, 20, '下一页', personalPage + 1 < personalPages, 'meritPage', { kind: 'personal', delta: 1 });
    }
    cursorY += ROW_HEIGHT;
    const personal = personalAll.slice(personalPage * 5, personalPage * 5 + 5);
    if (personal.length === 0) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillText('暂无上架的个人物品。', rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2);
      cursorY += MERIT_ROW_HEIGHT;
    }
    for (const entry of personal) {
      const price = Math.max(0, Math.floor(Number(entry.price) || 0));
      const canBuy = price > 0 && amount >= price;
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = canBuy ? VALUE_COLOR : MUTED_COLOR;
      ctx.fillText(`${entry.name || entry.entryId}`, rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2, rowMaxWidth - 170);
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText(`军功 ${price}`, rowLeft + rowMaxWidth - 164, cursorY + MERIT_ROW_HEIGHT / 2);
      drawButton(rowLeft + rowMaxWidth - 86, cursorY + 4, 40, 22, '购买', canBuy, 'buyPersonal', {
        entryId: entry.entryId, source: 'personal', buyMax: false
      });
      drawButton(rowLeft + rowMaxWidth - 42, cursorY + 4, 42, 22, '买满', canBuy, 'buyPersonalMax', {
        entryId: entry.entryId, source: 'personal', buyMax: true
      });
      cursorY += MERIT_ROW_HEIGHT;
    }

    // ② 军队与营地军备（营地等级解锁 + 批次限量）
    const armyAll = Array.isArray(merit?.army) ? merit.army : [];
    const armyPages = Math.max(1, Math.ceil(armyAll.length / 4));
    const armyPage = Math.min(this._meritArmyPage, armyPages - 1);
    this._meritArmyPage = armyPage;
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillText(`军队与营地军备（营地 Lv.${campLevel} · 批次限量） ${armyPage + 1}/${armyPages}`, rowLeft, cursorY + ROW_HEIGHT / 2);
    if (armyPages > 1) {
      drawButton(rowLeft + rowMaxWidth - 92, cursorY + 4, 44, 20, '上一页', armyPage > 0, 'meritPage', { kind: 'army', delta: -1 });
      drawButton(rowLeft + rowMaxWidth - 44, cursorY + 4, 44, 20, '下一页', armyPage + 1 < armyPages, 'meritPage', { kind: 'army', delta: 1 });
    }
    cursorY += ROW_HEIGHT;
    const army = armyAll.slice(armyPage * 4, armyPage * 4 + 4);
    if (army.length === 0) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillText('暂无军队/营地军备上架。', rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2);
      cursorY += MERIT_ROW_HEIGHT;
    }
    for (const entry of army) {
      const price = Math.max(0, Math.floor(Number(entry.price) || 0));
      const locked = entry.locked === true;
      const remaining = Number(entry.remaining);
      const soldOut = Number.isFinite(remaining) && remaining === 0;
      const canBuy = !locked && !soldOut && price > 0 && amount >= price;
      const status = locked
        ? `需营地 Lv.${entry.unlockCampLevel}`
        : (soldOut ? '本批次已售罄' : (Number.isFinite(remaining) ? `余 ${remaining}` : '不限量'));
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = canBuy ? VALUE_COLOR : MUTED_COLOR;
      ctx.fillText(`${entry.name || entry.entryId}`, rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2, rowMaxWidth - 196);
      ctx.fillStyle = canBuy ? LABEL_COLOR : MUTED_COLOR;
      ctx.fillText(`军功 ${price} · ${status}`, rowLeft + rowMaxWidth - 190, cursorY + MERIT_ROW_HEIGHT / 2, 104);
      drawButton(rowLeft + rowMaxWidth - 82, cursorY + 4, 82, 22, locked ? '未解锁' : (soldOut ? '已售罄' : '购买'), canBuy, 'buyArmy', {
        entryId: entry.entryId, source: 'army', buyMax: false, campId: merit.campId ?? null
      });
      cursorY += MERIT_ROW_HEIGHT;
    }

    // ③ 兑换铜钱 / 军饷（单向，P29/A1 日额度与递减汇率展示）
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillText('兑换铜钱 / 军饷（单向，不可逆）', rowLeft, cursorY + ROW_HEIGHT / 2);
    cursorY += ROW_HEIGHT;
    const exchange = Array.isArray(merit?.exchange) ? merit.exchange : [];
    const exchangeDaily = merit?.exchangeDaily || null;
    if (exchangeDaily) {
      const softCap = Math.max(0, Number(exchangeDaily.dailySoftCap) || 0);
      const baseQuota = Math.max(0, Number(exchangeDaily.dailyBaseQuota) || 0);
      const baseRate = Math.max(0, Number(exchangeDaily.baseRate) || 50);
      const overflowRate = Math.max(0, Number(exchangeDaily.overflowRate) || 0);
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillText(
        `今日已兑 ${exchangeDaily.spentMerit || 0}/${softCap} · ${baseQuota} 内 ${baseRate}:1，超额 ${overflowRate}:1`,
        rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2, rowMaxWidth - 8
      );
      cursorY += MERIT_ROW_HEIGHT;
    }
    if (exchange.length === 0) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillText('暂未开放兑换。', rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2);
      cursorY += MERIT_ROW_HEIGHT;
    }
    for (const option of exchange) {
      const rate = Math.max(0, Number(option.currentRate ?? option.rate) || 0);
      const quote10 = option.preview10 && Number(option.preview10.merit) > 0 ? option.preview10 : null;
      const canExchange = rate > 0 && quote10 !== null && amount >= quote10.merit;
      const detailText = quote10 ? ` · 兑${quote10.merit}得${quote10.gained}` : '';
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = canExchange ? VALUE_COLOR : MUTED_COLOR;
      ctx.fillText(`${option.label || option.key}：1 军功 = ${rate}${detailText}`, rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2, rowMaxWidth - 104);
      const buttonLabel = rate <= 0 ? '今日已满' : `兑 ${quote10 ? quote10.merit : 10} 军功`;
      drawButton(rowLeft + rowMaxWidth - 96, cursorY + 4, 96, 22, buttonLabel, canExchange, 'exchange', {
        target: option.key, merit: quote10 ? quote10.merit : 10
      });
      cursorY += MERIT_ROW_HEIGHT;
    }

    // ④ 战旗实物处置（上交得军功 / 出售得铜钱，两条路径独立记账）
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillText('战旗处置（上交得军功 · 出售得铜钱）', rowLeft, cursorY + ROW_HEIGHT / 2);
    cursorY += ROW_HEIGHT;
    const trophies = Array.isArray(merit?.trophies) ? merit.trophies.slice(0, 3) : [];
    if (trophies.length === 0) {
      ctx.fillStyle = MUTED_COLOR;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillText('背包中没有可处置的主将大旗（战旗）。', rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2);
      return;
    }
    for (const trophy of trophies) {
      const meritValue = Math.max(0, Math.floor(Number(trophy.merit) || 0));
      const sellValue = Math.max(0, Math.floor(Number(trophy.sellPrice) || 0));
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(String(trophy.name || '主将大旗'), rowLeft + 4, cursorY + MERIT_ROW_HEIGHT / 2, rowMaxWidth - 196);
      ctx.fillStyle = LABEL_COLOR;
      ctx.font = '11px Microsoft YaHei, Arial';
      ctx.fillText(`军功+${meritValue} / 铜钱+${sellValue}`, rowLeft + rowMaxWidth - 190, cursorY + MERIT_ROW_HEIGHT / 2, 100);
      drawButton(rowLeft + rowMaxWidth - 88, cursorY + 4, 42, 22, '出售', sellValue > 0, 'sellTrophy', {
        slotIndex: trophy.slotIndex
      });
      drawButton(rowLeft + rowMaxWidth - 44, cursorY + 4, 44, 22, '上交', meritValue > 0, 'turnInTrophy', {
        slotIndex: trophy.slotIndex
      });
      cursorY += MERIT_ROW_HEIGHT;
    }
  }

  render(ctx, hostView = null) {
    if (!ctx) return;
    const hosted = hostView != null && typeof hostView === 'object';
    if (!hosted && !this.visible) return;
    // 宿主模式：先用宿主矩形覆盖几何（宽度影响窄屏 _measure），高度固定为宿主高度，内容溢出可滚动
    if (hosted) {
      this.x = Number(hostView.x) || this.x;
      this.y = Number(hostView.y) || this.y;
      this.width = Math.max(200, Number(hostView.width) || this.width);
      this.height = Math.max(120, Number(hostView.height) || this.height);
    }
    let info = null;
    let generals = [];
    let supplies = null;
    let badge = null;
    let prisoners = null;
    let camps = null;
    let merit = null;
    try {
      info = this.getArmyInfo?.() || null;
      generals = this.getGenerals?.() || [];
      supplies = this.getSupplies?.() || null;
      badge = this.getArmyBadge?.() || null;
      prisoners = this.getPrisonerInfo?.() || null;
      camps = this.getCampInfo?.() || null;
      merit = this._tab === 'merit' ? (this.getMeritInfo?.() || null) : null;
    } catch (error) {
      info = null;
    }
    generals = Array.isArray(generals) ? generals : [];
    const measuredHeight = this._measure({ supplies, info, generals, prisoners, camps, merit });
    if (hosted) {
      const contentHeight = Math.max(0, measuredHeight - TITLE_HEIGHT);
      const viewHeight = Math.max(1, this.height - TITLE_HEIGHT);
      this._hostMaxScroll = Math.max(0, contentHeight - viewHeight + 4);
      this._hostScrollTop = Math.max(0, Math.min(this._hostScrollTop, this._hostMaxScroll));
    } else {
      this.height = measuredHeight;
      this._hostMaxScroll = 0;
      this._hostScrollTop = 0;
    }
    this._generalChips = [];
    this._stanceButtons = [];
    this._orderChildButtons = [];
    this._unitsToggle = null;
    this._detailToggle = null;
    this._tabRects = [];
    this._prisonerButtons = [];
    this._campButtons = [];
    this._meritButtons = [];
    this._focusables = [];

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
    const pageTitle = this._tab === 'prisoners' ? '俘虏'
      : this._tab === 'camps' ? '营地'
        : this._tab === 'merit' ? '军功'
          : '军团';
    ctx.fillText(pageTitle, this.x + PADDING_X, this.y + TITLE_HEIGHT / 2);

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

    const rowLeft = this.x + PADDING_X;
    const rowMaxWidth = this.width - PADDING_X * 2;
    let cursorY = this.y + TITLE_HEIGHT;
    ctx.textBaseline = 'middle';

    // 宿主模式：标题栏固定，页签与内容区按滚动偏移绘制并裁剪到外框内
    const hostedBaseY = this.y;
    const hostedClipTop = hostedBaseY + TITLE_HEIGHT;
    ctx.save();
    if (hosted) {
      ctx.beginPath();
      ctx.rect(this.x, hostedClipTop, this.width, Math.max(1, this.height - TITLE_HEIGHT));
      ctx.clip();
      this.y = hostedBaseY - this._hostScrollTop;
      cursorY = this.y + TITLE_HEIGHT;
    }
    try {
    // 页签栏：军团 / 俘虏 / 营地 / 图鉴
    const tabY = cursorY + 2;
    const tabGap = 5;
    const tabWidth = Math.min(62, Math.floor(
      (rowMaxWidth - tabGap * (PANEL_TABS.length - 1)) / PANEL_TABS.length
    ));
    ctx.font = '12px Microsoft YaHei, Arial';
    for (let index = 0; index < PANEL_TABS.length; index += 1) {
      const tab = PANEL_TABS[index];
      const rect = { x: rowLeft + index * (tabWidth + tabGap), y: tabY, width: tabWidth, height: 24 };
      this._tabRects.push({ ...rect, key: tab.key });
      const active = this._tab === tab.key || (tab.key === 'handbook' && this._handbookOpen === true);
      ctx.fillStyle = active ? STANCE_BG_ACTIVE : STANCE_BG;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
      ctx.fill();
      ctx.strokeStyle = active ? GOLD : 'rgba(120,140,180,.25)';
      ctx.stroke();
      ctx.fillStyle = active ? STANCE_TEXT_ACTIVE : STANCE_TEXT;
      ctx.textAlign = 'center';
      ctx.fillText(tab.label, rect.x + rect.width / 2, rect.y + rect.height / 2);
      ctx.textAlign = 'left';
    }
    cursorY += TAB_BAR_HEIGHT;

    if (this._tab === 'prisoners') {
      this._renderPrisonerPage(ctx, { prisoners, rowLeft, rowMaxWidth, cursorY });
      this._collectGamepadFocusables();
      this._drawGamepadFocus(ctx);
      ctx.textBaseline = 'alphabetic';
      return;
    }
    if (this._tab === 'camps') {
      this._renderCampsPage(ctx, camps, { rowLeft, rowMaxWidth, cursorY });
      this._collectGamepadFocusables();
      this._drawGamepadFocus(ctx);
      ctx.textBaseline = 'alphabetic';
      return;
    }
    if (this._tab === 'merit') {
      this._renderMeritPage(ctx, merit || {}, { rowLeft, rowMaxWidth, cursorY });
      this._collectGamepadFocusables();
      this._drawGamepadFocus(ctx);
      ctx.textBaseline = 'alphabetic';
      return;
    }
    cursorY += SECTION_GAP;

    // 资源行：军粮/军饷/军功（单一账本同轴读数）
    if (supplies) {
      const food = Math.max(0, Math.floor(Number(supplies.food) || 0));
      const copper = Math.max(0, Math.floor(Number(supplies.copper) || 0));
      const meritAmount = Math.max(0, Math.floor(Number(supplies.merit) || 0));
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText('军粮', rowLeft, cursorY + ROW_HEIGHT / 2);
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`${food}`, rowLeft + 30, cursorY + ROW_HEIGHT / 2);
      const second = rowLeft + rowMaxWidth * 0.34;
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText('军饷', second, cursorY + ROW_HEIGHT / 2);
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`${copper}`, second + 30, cursorY + ROW_HEIGHT / 2);
      const third = rowLeft + rowMaxWidth * 0.67;
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText('军功', third, cursorY + ROW_HEIGHT / 2);
      ctx.fillStyle = VALUE_COLOR;
      ctx.fillText(`${meritAmount}`, third + 30, cursorY + ROW_HEIGHT / 2);
      cursorY += ROW_HEIGHT;
      if (supplies.forage != null) {
        const forage = Math.max(0, Math.floor(Number(supplies.forage) || 0));
        const chainFood = supplies.chainFood != null ? Math.max(0, Math.floor(Number(supplies.chainFood) || 0)) : food;
        ctx.fillStyle = LABEL_COLOR;
        ctx.fillText('草料', rowLeft, cursorY + ROW_HEIGHT / 2);
        ctx.fillStyle = VALUE_COLOR;
        ctx.fillText(`${forage}`, rowLeft + 30, cursorY + ROW_HEIGHT / 2);
        ctx.fillStyle = LABEL_COLOR;
        ctx.fillText('链粮', second, cursorY + ROW_HEIGHT / 2);
        ctx.fillStyle = VALUE_COLOR;
        const daysText = Number.isFinite(supplies.daysOfFood) ? `（约${supplies.daysOfFood}日）` : '';
        ctx.fillText(`${chainFood}${daysText}`, second + 30, cursorY + ROW_HEIGHT / 2);
        cursorY += ROW_HEIGHT;
      }
    }

    // 军团单行：(旗帜)军团名 存活/上限 ▪状态  [展开详情▼]
    const mergedRect = { x: rowLeft, y: cursorY, width: rowMaxWidth, height: MERGED_ROW_HEIGHT };
    const toggleText = this._expanded ? '收起详情▲' : '展开详情▼';
    ctx.font = '12px Microsoft YaHei, Arial';
    const toggleWidth = Math.min(DETAIL_TOGGLE_MIN_WIDTH + 8, ctx.measureText(toggleText).width + 12);
    const toggleRect = {
      x: mergedRect.x + mergedRect.width - toggleWidth,
      y: mergedRect.y,
      width: toggleWidth,
      height: MERGED_ROW_HEIGHT
    };
    this._detailToggle = toggleRect;
    if (this._detailToggleHovered) {
      ctx.fillStyle = STANCE_BG_ACTIVE;
      ctx.beginPath();
      ctx.roundRect(toggleRect.x, toggleRect.y, toggleRect.width, toggleRect.height, 4);
      ctx.fill();
    }
    // 左簇：旗帜 + 军团名 + 存活/上限 + 状态（宽度让位给开关段；11px 保证四段一行放下）
    const leftMaxWidth = mergedRect.width - toggleWidth - 6;
    this._drawFlag(ctx, rowLeft + 2, cursorY + MERGED_ROW_HEIGHT / 2, 10);
    let textX = rowLeft + 18;
    const drawSegment = (text, color, bold = false) => {
      if (!text) return;
      ctx.font = `${bold ? 'bold ' : ''}11px Microsoft YaHei, Arial`;
      ctx.fillStyle = color;
      ctx.fillText(text, textX, cursorY + MERGED_ROW_HEIGHT / 2 + 0.5, leftMaxWidth - (textX - rowLeft));
      textX += Math.min(ctx.measureText(text).width, leftMaxWidth - (textX - rowLeft)) + 6;
    };
    const armyName = String(badge?.label || info?.name || '军团');
    const capacity = Math.max(0, Math.floor(Number(info?.capacity) || 0));
    const alive = Math.max(0, Math.floor(Number(badge?.count ?? info?.alive) || 0));
    drawSegment(armyName, LABEL_COLOR, true);
    drawSegment(capacity > 0 ? `${alive}/${capacity}` : `${alive}`, VALUE_COLOR);
    drawSegment(`▪${info?.stateText || '待命'}`, STATE_COLOR);
    // 开关段（右缘内联）
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = STANCE_TEXT_ACTIVE;
    ctx.textAlign = 'right';
    ctx.fillText(toggleText, toggleRect.x + toggleRect.width - 8,
      toggleRect.y + MERGED_ROW_HEIGHT / 2 + 0.5);
    ctx.textAlign = 'left';
    cursorY += MERGED_ROW_HEIGHT;

    if (!info || this._expanded !== true) {
      this._collectGamepadFocusables();
      this._drawGamepadFocus(ctx);
      ctx.textBaseline = 'alphabetic';
      return;
    }

    // 军团详情（展开后）：将领信息在最前，随后同屏/后备、兵种名册、战略指令、征兵
    if (generals.length > 0) {
      const gridLeft = rowLeft + PADDING_X;
      const grid = this._gridMetrics(rowMaxWidth - PADDING_X);
      const gridTop = cursorY + 2;
      for (let index = 0; index < generals.length; index += 1) {
        const general = generals[index] || {};
        const col = index % GENERAL_COLUMNS;
        const row = Math.floor(index / GENERAL_COLUMNS);
        const card = {
          x: gridLeft + col * (grid.cellWidth + GENERAL_GAP),
          y: gridTop + row * grid.rowHeight,
          width: grid.cellWidth,
          height: CARD_HEIGHT
        };
        this._generalChips.push({ ...card, entity: general?.entity || null });
        const label = String(general?.name || '将领');
        const title = String(general?.title || '');
        const dead = general?.entity?.isDead === true || general?.entity?.isDying === true;
        const active = general?.selected === true;
        ctx.fillStyle = active ? 'rgba(74, 58, 29, 0.9)' : 'rgba(35, 48, 85, 0.72)';
        ctx.beginPath();
        ctx.roundRect(card.x, card.y, card.width, card.height, 5);
        ctx.fill();
        if (active) {
          ctx.strokeStyle = GOLD;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        const avatarSize = Math.min(AVATAR_SIZE, card.width - 8);
        this._drawAvatar(ctx, general?.entity || null, label,
          card.x + (card.width - avatarSize) / 2, card.y + 3, avatarSize, dead);
        ctx.textAlign = 'center';
        ctx.font = '12px Microsoft YaHei, Arial';
        ctx.fillStyle = dead ? STANCE_TEXT_DISABLED : (active ? STANCE_TEXT_ACTIVE : VALUE_COLOR);
        ctx.fillText(label, card.x + card.width / 2, card.y + avatarSize + 3 + CARD_NAME_HEIGHT / 2,
          card.width - 4);
        if (title) {
          ctx.font = '10px Microsoft YaHei, Arial';
          ctx.fillStyle = active ? STANCE_TEXT_ACTIVE : STANCE_TEXT_DISABLED;
          ctx.fillText(title, card.x + card.width / 2, card.y + avatarSize + 3 + CARD_NAME_HEIGHT
            + CARD_TITLE_HEIGHT / 2, card.width - 4);
        }
        ctx.textAlign = 'left';
      }
      cursorY = gridTop + Math.ceil(generals.length / GENERAL_COLUMNS)
        * (CARD_HEIGHT + GENERAL_GAP) - GENERAL_GAP + 2;
    }

    cursorY += SECTION_GAP;
    const drawRow = (label, value, valueColor = VALUE_COLOR) => {
      ctx.font = '13px Microsoft YaHei, Arial';
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText(label, rowLeft, cursorY + ROW_HEIGHT / 2);
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = valueColor;
      ctx.fillText(String(value), rowLeft + labelWidth + 6, cursorY + ROW_HEIGHT / 2,
        rowMaxWidth - labelWidth - 6);
      cursorY += ROW_HEIGHT;
    };

    drawRow('同屏：', `${info.onScreen ?? 0}/${info.screenCap || '—'}　后备 ${info.reserve ?? 0}`);
    // 兵种名册折叠行（模块 15 军团面板瘦身：默认收起，一行摘要，点开/游戏手柄确认展开逐兵种）
    const units = Array.isArray(info.units) ? info.units : [];
    const unitsToggle = { x: rowLeft, y: cursorY, width: rowMaxWidth, height: ROW_HEIGHT };
    this._unitsToggle = unitsToggle;
    ctx.font = '12px Microsoft YaHei, Arial';
    ctx.fillStyle = LABEL_COLOR;
    const unitsArrow = this._unitsExpanded ? '▾' : '▸';
    const summary = units.length > 0
      ? units.slice(0, MAX_UNIT_ROWS).map(unit => `${unit.label}×${unit.count}`).join(' ')
      : '无';
    ctx.fillText(`兵种名册 ${unitsArrow} ${summary}`, rowLeft + 8, cursorY + ROW_HEIGHT / 2, rowMaxWidth - 16);
    cursorY += ROW_HEIGHT;
    if (this._unitsExpanded) {
      for (const unit of units.slice(0, MAX_UNIT_ROWS)) {
        ctx.font = '12px Microsoft YaHei, Arial';
        ctx.fillStyle = VALUE_COLOR;
        ctx.fillText(`　· ${unit.label} ×${unit.count}`, rowLeft + 8, cursorY + UNIT_ROW_HEIGHT / 2,
          rowMaxWidth - 8);
        cursorY += UNIT_ROW_HEIGHT;
      }
    }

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
      const children = Array.isArray(stance.children) ? stance.children : null;
      const open = children != null && this._openOrderKey === stance.key;
      this._stanceButtons.push({
        key: stance.key,
        activeKey: stance.active === true ? stance.key : null,
        disabled,
        children,
        x: bx, y: stanceTop, width: buttonWidth, height: STANCE_HEIGHT
      });
      ctx.fillStyle = open || stance.active === true ? STANCE_BG_ACTIVE : (disabled ? STANCE_BG_DISABLED : STANCE_BG);
      ctx.beginPath();
      ctx.roundRect(bx, stanceTop, buttonWidth, STANCE_HEIGHT, 4);
      ctx.fill();
      if (open || stance.active === true) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = open || stance.active === true ? STANCE_TEXT_ACTIVE : (disabled ? STANCE_TEXT_DISABLED : STANCE_TEXT);
      const labelText = children ? `${stance.label}${open ? '▴' : '▾'}` : String(stance.label || stance.key);
      ctx.fillText(labelText, bx + buttonWidth / 2, stanceTop + STANCE_HEIGHT / 2 + 0.5, buttonWidth - 4);
    });
    ctx.textAlign = 'left';

    // 出征二级子项行（一级 4 项下展开）：行/攻击/伏兵/攻城/围城/劫掠
    const openStance = stances.find(stance => this._openOrderKey === stance.key
      && Array.isArray(stance.children) && stance.children.length > 0);
    if (openStance) {
      const childTop = stanceTop + STANCE_HEIGHT + 4;
      const children = openStance.children;
      const childGap = 4;
      const childWidth = (this.width - PADDING_X * 2 - childGap * (children.length - 1))
        / Math.max(1, children.length);
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.textAlign = 'center';
      children.forEach((child, index) => {
        const cx = rowLeft + index * (childWidth + childGap);
        const rect = { key: child.key, x: cx, y: childTop, width: childWidth, height: ORDER_CHILD_HEIGHT };
        this._orderChildButtons.push(rect);
        ctx.fillStyle = STANCE_BG;
        ctx.beginPath();
        ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
        ctx.fill();
        ctx.strokeStyle = 'rgba(120, 140, 180, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = STANCE_TEXT;
        ctx.fillText(String(child.label || child.key), rect.x + rect.width / 2,
          rect.y + rect.height / 2 + 0.5, rect.width - 4);
      });
      ctx.textAlign = 'left';
    }
    this._collectGamepadFocusables();
    this._drawGamepadFocus(ctx);
    ctx.textBaseline = 'alphabetic';
    } finally {
      ctx.restore();
      if (hosted) {
        this.y = hostedBaseY;
        this._drawHostedScrollbar(ctx);
      }
    }
  }

  /** 宿主嵌入模式滚动条（内容超出固定外框高度时显示在右缘）。 */
  _drawHostedScrollbar(ctx) {
    if (!(this._hostMaxScroll > 0)) return;
    const trackX = this.x + this.width - 7;
    const trackY = this.y + TITLE_HEIGHT + 4;
    const viewHeight = Math.max(1, this.height - TITLE_HEIGHT);
    const trackH = Math.max(12, viewHeight - 8);
    const contentHeight = viewHeight + this._hostMaxScroll;
    const thumbH = Math.max(18, Math.round(trackH * Math.min(1, viewHeight / Math.max(viewHeight, contentHeight))));
    const thumbY = trackY + Math.round((trackH - thumbH)
      * Math.min(1, this._hostScrollTop / this._hostMaxScroll));
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.beginPath();
    ctx.roundRect(trackX, trackY, 4, trackH, 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(240, 217, 168, 0.55)';
    ctx.beginPath();
    ctx.roundRect(trackX, thumbY, 4, thumbH, 2);
    ctx.fill();
    ctx.restore();
  }
}

export default LegionPanel;
