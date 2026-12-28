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

/**
 * ArmyCommandWheel - 战场指挥轮盘（模块 15：右键长按/手柄长按呼出）
 *
 * 纯状态 + 绘制组件：不读场景、不发指令，只记录当前页/高亮项并画出来；
 * 指针更新与命令执行由 SceneArmyCommandInputFlow 负责。
 *
 * 一级 8 向：上 跟随将领 / 右 全军进攻 / 下 移动 / 左 全军撤退 /
 *   右上 骑兵冲锋 / 右下 原地防守 / 左下 阵型（二级）/ 左上 建造（二级）。
 * 营门页（gate）：开门 / 关门。
 * 主将大旗根页（banner，十字 4 向）：上 招兵 / 右 战略军令（二级）/ 下 战场建造（二级）/ 左 旗帜控制（二级）。
 * 二级页通过 _pageStack 记录父页，指针/摇杆/触屏进入中心死区即直接退回来源父页（无需松开按键，支持多级逐层退回）。
 */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const GOLD = '#c9a227';
const GOLD_LIGHT = '#f0d27a';
const TEXT = '#b9c4dd';
const TEXT_DISABLED = '#667085';
const SECTOR_FILL = 'rgba(26, 47, 85, 0.92)';
const SECTOR_HOVER_FILL = 'rgba(74, 58, 29, 0.96)';
const SECTOR_DISABLED_FILL = 'rgba(30, 34, 46, 0.88)';
const SECTOR_BORDER = 'rgba(58, 74, 126, 0.95)';
const ACTIVE_BORDER = '#5fd38d';
const ACTIVE_TEXT = '#8ff0b3';
const PLATE_FILL = 'rgba(10, 14, 26, 0.72)';
/** 指针中心死区半径（逻辑像素）：一级页回到死区只清高亮；子页进入死区立即退回上一级。 */
export const ARMY_WHEEL_DEADZONE = 22;
const POINTER_DEADZONE = ARMY_WHEEL_DEADZONE;
/** 进入二级环后需偏离进入方向超过该角度才可高亮，避免刚切入就误选一个项。 */
const SUBMENU_GUARD_DEG = 22;
/** 独立根页指针超出环外该距离即视为取消指向（点环外空白关闭，不误触方向项）。 */
const GATE_PAGE_SLOP = 28;

/** 允许页内 submenu 项触发切页的页面（根页/军令一级页）。 */
const SUBMENU_CAPABLE_PAGES = new Set(['main', 'banner', 'armyOrders']);

/** 一级 8 向指令（angle 为 canvas 角度：0=右，90=下，-90=上）。 */
export const ARMY_WHEEL_MAIN_ITEMS = Object.freeze([
  Object.freeze({ key: 'escort', label: '跟随将领', angle: -90, kind: 'stance', stance: 'escort' }),
  Object.freeze({ key: 'assault', label: '全军进攻', angle: 0, kind: 'stance', stance: 'assault' }),
  Object.freeze({ key: 'move', label: '移动', angle: 90, kind: 'move' }),
  Object.freeze({ key: 'retreat', label: '全军撤退', angle: 180, kind: 'stance', stance: 'retreat' }),
  Object.freeze({ key: 'charge', label: '骑兵冲锋', angle: -45, kind: 'stance', stance: 'charge' }),
  Object.freeze({ key: 'hold', label: '原地防守', angle: 45, kind: 'stance', stance: 'hold' }),
  Object.freeze({ key: 'formation', label: '阵型', angle: 135, kind: 'submenu', page: 'formation' }),
  Object.freeze({ key: 'construction', label: '建造', angle: -135, kind: 'submenu', page: 'construction' })
]);

/** 营门 2 向操作（选中营门右键呼出）：上 开门 / 下 关门。 */
export const ARMY_WHEEL_GATE_ITEMS = Object.freeze([
  Object.freeze({ key: 'open', label: '开门', angle: -90, kind: 'gate', mode: 'open' }),
  Object.freeze({ key: 'close', label: '关门', angle: 90, kind: 'gate', mode: 'close' })
]);

/** 主将大旗根页（十字 4 向）：上 招兵 / 右 战略军令 / 下 战场建造 / 左 旗帜控制。 */
export const ARMY_WHEEL_BANNER_ITEMS = Object.freeze([
  Object.freeze({ key: 'recruit', label: '招兵', kind: 'bannerRecruit' }),
  Object.freeze({ key: 'armyOrders', label: '战略军令', kind: 'submenu', page: 'armyOrders' }),
  Object.freeze({ key: 'construction', label: '战场建造', kind: 'submenu', page: 'construction' }),
  Object.freeze({ key: 'bannerMode', label: '旗帜控制', kind: 'submenu', page: 'bannerMode' })
]);

/** 旗帜控制二级页：两个移动模式项（角度由 flow 覆盖或默认上下）。 */
export const ARMY_WHEEL_BANNER_MODE_ITEMS = Object.freeze([
  Object.freeze({ key: 'follow', label: '旗帜跟随主将移动', angle: -90, kind: 'bannerMoveMode', mode: 'follow' }),
  Object.freeze({ key: 'stop', label: '旗帜停在原地', angle: 90, kind: 'bannerMoveMode', mode: 'stop' })
]);

const PAGE_TITLES = Object.freeze({
  main: '战场指挥', formation: '阵型', construction: '建造', gate: '营门',
  banner: '主将大旗', bannerMode: '旗帜控制', armyOrders: '战略军令', armyOrderSub: '出征',
  muster: '招兵'
});

function angleDiff(a, b) {
  let diff = (a - b) % 360;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return diff;
}

export class ArmyCommandWheel {
  constructor({ radius = 98, innerRadius = 34 } = {}) {
    this.radius = Math.max(60, Number(radius) || 98);
    this.innerRadius = Math.max(20, Number(innerRadius) || 34);
    this._center = null;
    this._page = 'main';
    this._pageStack = [];
    this._highlighted = null;
    this._disabled = new Set();
    this._guardAngle = null;
    this._armed = true;
    this._centerReturnLatched = false;
    this.lastCenterBack = false;
    this._currentFormation = null;
    this._currentGateOpen = null;
    this._currentBannerMode = null;
    this._formationSource = [];
    this._constructionSource = [];
    this._strategicOrders = [];
    this._activeOrderParentKey = null;
    this._activeOrderParentLabel = '';
    this._dynamicPages = {};
    this._pageItems = [];
  }

  open({ x = 0, y = 0, width = 0, height = 0, page = 'main' } = {}) {
    const pad = this.radius + 10;
    let cx = Number(x) || 0;
    let cy = Number(y) || 0;
    if (width >= pad * 2) cx = Math.min(Math.max(cx, pad), width - pad);
    if (height >= pad * 2) cy = Math.min(Math.max(cy, pad), height - pad);
    this._center = { x: cx, y: cy };
    this._pageStack = [];
    this._activeOrderParentKey = null;
    this._activeOrderParentLabel = '';
    this._page = this._isKnownPage(page) ? page : 'main';
    this._currentBannerMode = null;
    this._highlighted = null;
    this._guardAngle = null;
    this._armed = true;
    this._centerReturnLatched = false;
    this.lastCenterBack = false;
    this._pageItems = this._itemsForPage(this._page);
    this._syncDisabledFromItems();
    return this;
  }

  close() {
    this._center = null;
    this._page = 'main';
    this._pageStack = [];
    this._activeOrderParentKey = null;
    this._activeOrderParentLabel = '';
    this._highlighted = null;
    this._guardAngle = null;
    this._armed = true;
    this._centerReturnLatched = false;
    this.lastCenterBack = false;
    this._pageItems = [];
    this._disabled = new Set();
    return this;
  }

  get visible() { return this._center != null; }
  get page() { return this._page; }
  get highlighted() { return this._highlighted; }
  get center() { return this._center ? { x: this._center.x, y: this._center.y } : null; }
  get items() { return this._pageItems; }

  setCurrentFormation(key) {
    const value = String(key || '').trim();
    this._currentFormation = value || null;
    return this;
  }

  setGateOpen(open) {
    this._currentGateOpen = open === true ? true : (open === false ? false : null);
    return this;
  }

  setBannerMoveMode(mode) {
    this._currentBannerMode = mode === 'stop' ? 'stop' : (mode === 'follow' ? 'follow' : null);
    return this;
  }

  setDisabled(keys = []) {
    this._disabled = new Set((Array.isArray(keys) ? keys : []).map(key => String(key)));
    return this;
  }

  isDisabled(key) {
    return this._disabled.has(String(key));
  }

  /** 注入外部数据源（阵型/建造/战略军令）。 */
  setSources({ formations = null, constructions = null, strategicOrders = null } = {}) {
    if (Array.isArray(formations)) this._formationSource = formations;
    if (Array.isArray(constructions)) this._constructionSource = constructions;
    if (Array.isArray(strategicOrders)) this._strategicOrders = strategicOrders;
    if (this.visible) this.refreshPage();
    return this;
  }

  /** 为指定页注入外部构造的页项（如募兵档位页，带 keepOpen/disabled/subLabel）。 */
  setDynamicPage(page, items = []) {
    this._dynamicPages[page] = Array.isArray(items) ? items.map(item => ({ ...item })) : [];
    if (this.visible && this._page === page) this.refreshPage();
    return this;
  }

  /** 重算当前页项并保留高亮 key（用于循环切兵种/动态余量刷新）。 */
  refreshPage() {
    if (!this.visible) return this;
    const hiKey = this._highlighted?.key || null;
    this._pageItems = this._itemsForPage(this._page);
    this._syncDisabledFromItems();
    this._highlighted = hiKey ? (this._pageItems.find(item => item.key === hiKey) || null) : null;
    return this;
  }

  _isKnownPage(page) {
    return page === 'formation' || page === 'construction' || page === 'gate'
      || page === 'banner' || page === 'bannerMode' || page === 'armyOrders'
      || page === 'armyOrderSub' || page === 'muster' || page === 'main';
  }

  _syncDisabledFromItems() {
    const keys = this._pageItems.filter(item => item.disabled === true).map(item => String(item.key));
    // 保留外部显式 setDisabled 的键（如 charge 无骑兵）
    for (const key of this._disabled) {
      if (!keys.includes(key)) keys.push(key);
    }
    this._disabled = new Set(keys);
  }

  /** 进入指定页（pushCurrent 记录父页供回到中心退回）。 */
  enterPage(page, { pushCurrent = false, orderParentKey = null } = {}) {
    if (!this._isKnownPage(page)) return this;
    if (pushCurrent && this._page !== page) this._pageStack.push(this._page);
    if (orderParentKey != null) {
      this._activeOrderParentKey = orderParentKey;
      const group = this._strategicOrders.find(item => item?.key === orderParentKey);
      this._activeOrderParentLabel = String(group?.label || PAGE_TITLES.armyOrderSub);
    }
    this._page = page;
    this._guardAngle = null;
    this._armed = true;
    this._highlighted = null;
    this._pageItems = this._itemsForPage(page);
    this._syncDisabledFromItems();
    return this;
  }

  /** 按角度均匀分布生成扇形项（从正上方起顺时针）。 */
  _ringItems(defs) {
    const count = Math.max(1, defs.length);
    return defs.map((def, index) => ({
      ...def,
      angle: -90 + (360 * index) / count
    }));
  }

  _itemsForPage(page) {
    if (page === 'formation') {
      return this._ringItems((this._formationSource || [])
        .filter(item => item && item.key && item.uiHidden !== true)
        .map(item => ({ key: item.key, label: item.label || item.key, kind: 'formation' })));
    }
    if (page === 'construction') {
      return this._ringItems(this._constructionSource || []);
    }
    if (page === 'gate') {
      return this._ringItems(ARMY_WHEEL_GATE_ITEMS.map(item => ({ ...item })));
    }
    if (page === 'banner') {
      return this._ringItems(ARMY_WHEEL_BANNER_ITEMS.map(item => ({ ...item })));
    }
    if (page === 'bannerMode') {
      return ARMY_WHEEL_BANNER_MODE_ITEMS.map(item => ({ ...item }));
    }
    if (page === 'armyOrders') {
      return this._ringItems(this._strategicOrders
        .filter(item => item && item.key)
        .map(item => {
          const children = Array.isArray(item.children) && item.children.length > 0 ? item.children : null;
          if (children) {
            return {
              key: `orderGroup:${item.key}`, label: item.label || item.key,
              kind: 'submenu', page: 'armyOrderSub', orderParentKey: item.key,
              disabled: item.disabled === true
            };
          }
          return {
            key: `order:${item.key}`, label: item.label || item.key,
            kind: 'strategicOrder', orderKey: item.key, disabled: item.disabled === true
          };
        }));
    }
    if (page === 'armyOrderSub') {
      const group = this._strategicOrders.find(item => item?.key === this._activeOrderParentKey);
      const children = Array.isArray(group?.children) ? group.children : [];
      return this._ringItems(children.map(child => ({
        key: `order:${child.key}`, label: child.label || child.key,
        kind: 'strategicOrder', orderKey: child.key, disabled: child.disabled === true || group?.disabled === true
      })));
    }
    if (page === 'muster') {
      return (this._dynamicPages.muster || []).map(item => ({ ...item }));
    }
    return ARMY_WHEEL_MAIN_ITEMS.map(item => ({ ...item }));
  }

  _pickItem(items, angle, tolerance) {
    let best = null;
    let bestDiff = 180;
    for (const item of items) {
      const diff = Math.abs(angleDiff(angle, item.angle));
      if (diff < bestDiff) { bestDiff = diff; best = item; }
    }
    return best && bestDiff <= tolerance ? best : null;
  }

  updatePointer(px, py) {
    this.lastCenterBack = false;
    if (!this.visible) return null;
    const cx = this._center.x;
    const cy = this._center.y;
    const dx = (Number(px) || 0) - cx;
    const dy = (Number(py) || 0) - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < POINTER_DEADZONE) {
      this._highlighted = null;
      // 子页进入中心死区立即退回上级；需先离开死区才允许再次触发，避免多级栈被一次清空
      if (this._pageStack.length > 0 && !this._centerReturnLatched) {
        const prevPage = this._pageStack.pop();
        this.enterPage(prevPage);
        this._centerReturnLatched = true;
        this.lastCenterBack = true;
      }
      return null;
    }
    this._centerReturnLatched = false;
    const angle = Math.atan2(dy, dx) / DEG;
    if (this._page === 'main') {
      const item = this._pickItem(this._pageItems, angle, 22.5);
      if (item?.kind === 'submenu') {
        this.enterPage(item.page, { pushCurrent: true });
        this._guardAngle = angle;
        this._armed = false;
        return null;
      }
      this._highlighted = item;
      return item;
    }
    if ((this._page === 'gate' || this._page === 'banner') && dist > this.radius + GATE_PAGE_SLOP) {
      this._highlighted = null;
      return null;
    }
    if (this._armed !== true) {
      if (Math.abs(angleDiff(angle, this._guardAngle)) > SUBMENU_GUARD_DEG) this._armed = true;
      else { this._highlighted = null; return null; }
    }
    const count = Math.max(1, this._pageItems.length);
    const tolerance = 180 / count;
    const item = this._pickItem(this._pageItems, angle, tolerance);
    if (item?.kind === 'submenu' && SUBMENU_CAPABLE_PAGES.has(this._page)) {
      this.enterPage(item.page, { pushCurrent: true, orderParentKey: item.orderParentKey });
      this._guardAngle = angle;
      this._armed = false;
      return null;
    }
    this._highlighted = item;
    return item;
  }

  release(px, py) {
    if (!this.visible) return { action: 'cancel', item: null };
    const dist = Math.hypot((Number(px) || 0) - this._center.x, (Number(py) || 0) - this._center.y);
    if (dist < POINTER_DEADZONE) {
      if (this._pageStack.length > 0) {
        const prevPage = this._pageStack.pop();
        this.enterPage(prevPage);
        this._centerReturnLatched = true;
        return { action: 'back', item: null };
      }
      this._highlighted = null;
      return { action: 'cancel', item: null };
    }
    return this._highlighted
      ? { action: 'select', item: this._highlighted }
      : { action: 'cancel', item: null };
  }

  getCurrentItem() { return this._highlighted || null; }

  render(ctx) {
    if (!this.visible || !ctx) return;
    const cx = this._center.x;
    const cy = this._center.y;
    const r0 = this.innerRadius;
    const r1 = this.radius;
    const items = this._pageItems;
    const count = Math.max(1, items.length);
    const half = Math.PI / count;
    const activeKey = this._page === 'formation'
      ? this._currentFormation
      : (this._page === 'gate'
        ? (this._currentGateOpen === true ? 'open' : (this._currentGateOpen === false ? 'close' : null))
        : (this._page === 'bannerMode' ? this._currentBannerMode : null));
    const activeLabel = this._page === 'formation' && activeKey
      ? (items.find(item => item.key === activeKey)?.label || '')
      : '';
    const pageTitle = this._page === 'armyOrderSub' && this._activeOrderParentLabel
      ? this._activeOrderParentLabel
      : (PAGE_TITLES[this._page] || '');
    const title = activeLabel ? `阵型·${activeLabel}` : pageTitle;
    const highlight = this._highlighted;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r1 + 8, 0, TAU);
    ctx.fillStyle = PLATE_FILL;
    ctx.fill();

    for (const item of items) {
      const center = item.angle * DEG;
      const start = center - half;
      const end = center + half;
      const hovered = highlight && highlight.key === item.key;
      const active = activeKey != null && item.key === activeKey;
      const disabled = this.isDisabled(item.key);
      ctx.beginPath();
      ctx.arc(cx, cy, r1, start, end);
      ctx.arc(cx, cy, r0, end, start, true);
      ctx.closePath();
      ctx.fillStyle = disabled ? SECTOR_DISABLED_FILL : (hovered ? SECTOR_HOVER_FILL : SECTOR_FILL);
      ctx.fill();
      ctx.lineWidth = active ? 2.5 : (hovered ? 2 : 1);
      ctx.strokeStyle = active ? ACTIVE_BORDER : (hovered ? GOLD_LIGHT : SECTOR_BORDER);
      ctx.stroke();
    }

    const midRadius = (r0 + r1) / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const item of items) {
      const center = item.angle * DEG;
      const tx = cx + Math.cos(center) * midRadius;
      const ty = cy + Math.sin(center) * midRadius;
      const hovered = highlight && highlight.key === item.key;
      const active = activeKey != null && item.key === activeKey;
      const disabled = this.isDisabled(item.key);
      ctx.fillStyle = active ? ACTIVE_TEXT : (disabled ? TEXT_DISABLED : (hovered ? GOLD_LIGHT : TEXT));
      const label = String(item.label || '');
      if (label.length > 5) {
        ctx.font = 'bold 10px system-ui, "Microsoft YaHei", sans-serif';
        const cross = label.indexOf('×');
        const cut = cross > 0 ? cross : Math.ceil(label.length / 2);
        ctx.fillText(label.slice(0, cut), tx, ty - 6.5);
        ctx.fillText(label.slice(cut), tx, ty + 6.5);
      } else {
        ctx.font = 'bold 11px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillText(label, tx, ty + 0.5);
      }
    }

    ctx.beginPath();
    ctx.arc(cx, cy, r0 - 2, 0, TAU);
    ctx.fillStyle = 'rgba(13, 18, 32, 0.94)';
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 1;
    ctx.stroke();
    if (highlight) {
      ctx.fillStyle = GOLD_LIGHT;
      ctx.font = 'bold 10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillText(String(highlight.label || ''), cx, highlight.hint ? cy - 7 : cy + 0.5, r0 * 2 - 6);
      if (highlight.hint) {
        ctx.fillStyle = highlight.hintWarn ? '#e88b7a' : TEXT;
        ctx.font = '9px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillText(String(highlight.hint), cx, cy + 8, r0 * 2 - 4);
      }
    } else {
      ctx.fillStyle = TEXT;
      ctx.font = 'bold 10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillText(title, cx, cy + 0.5, r0 * 2 - 6);
    }

    ctx.restore();
  }
}

export default ArmyCommandWheel;
