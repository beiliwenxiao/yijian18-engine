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
 * 一级 8 向（按角度顺时针）：
 *   上 跟随将领 / 右 全军进攻 / 下 移动（选点）/ 左 全军撤退
 *   右上 骑兵冲锋 / 右下 原地防守 / 左下 阵型（二级）/ 左上 建造（二级）
 * 二级：阵型（七阵型环）、建造（鹿角/挖坑/筑城——箭塔归营地政令，不在战场建）。
 * 营门页（gate，独立根页）：上 开门 / 下 关门（选中营门右键呼出）。
 * 主将大旗页（banner，独立根页）：上 招兵（右键点击主将大旗呼出）。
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
/** 指针中心死区半径（逻辑像素）：回到死区只清高亮；子页在中心释放才退回上一级。 */
export const ARMY_WHEEL_DEADZONE = 22;
const POINTER_DEADZONE = ARMY_WHEEL_DEADZONE;
/** 进入二级环后需偏离进入方向超过该角度才可高亮，避免刚切入就误选一个项。 */
const SUBMENU_GUARD_DEG = 22;
/** 营门页指针超出环外该距离即视为取消指向（点环外空白关闭，不误触方向项）。 */
const GATE_PAGE_SLOP = 28;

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

/** 主将大旗轮盘项（右键主将大旗呼出）：招兵 / 旗帜跟随主将移动 / 旗帜停在原地（仅控大旗自身）。 */
export const ARMY_WHEEL_BANNER_ITEMS = Object.freeze([
  Object.freeze({ key: 'recruit', label: '招兵', kind: 'bannerRecruit' }),
  Object.freeze({ key: 'follow', label: '旗帜跟随主将移动', kind: 'bannerMoveMode', mode: 'follow' }),
  Object.freeze({ key: 'stop', label: '旗帜停在原地', kind: 'bannerMoveMode', mode: 'stop' })
]);

const PAGE_TITLES = Object.freeze({ main: '战场指挥', formation: '阵型', construction: '建造', gate: '营门', banner: '主将大旗' });

function angleDiff(a, b) {
  let diff = (a - b) % 360;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return diff;
}

export class ArmyCommandWheel {
  /**
   * @param {Object} [options]
   * @param {number} [options.radius=98] - 环外半径（逻辑像素）
   * @param {number} [options.innerRadius=34] - 环内半径
   */
  constructor({ radius = 98, innerRadius = 34 } = {}) {
    this.radius = Math.max(60, Number(radius) || 98);
    this.innerRadius = Math.max(20, Number(innerRadius) || 34);
    this._center = null;
    this._page = 'main';
    this._highlighted = null;
    this._disabled = new Set();
    this._guardAngle = null;
    this._armed = true;
    /** 当前生效阵型 key（阵型页以绿色实线框标出） */
    this._currentFormation = null;
    /** 当前选中营门开/关态（gate 页以绿色实线框标出：open / close） */
    this._currentGateOpen = null;
    /** 当前主将大旗移动模式（banner 页以绿色实线框标出：follow / stop） */
    this._currentBannerMode = null;
    /** @type {Array<Object>} 当前页的项（按渲染顺序） */
    this._pageItems = [];
  }

  /**
   * 打开轮盘（默认重置到一级页；可指定打开页：formation/construction/gate）。
   * @param {{x:number, y:number, width?:number, height?:number, page?:string}} options - 屏幕坐标 + 可选逻辑画布尺寸（做边缘钳制）+ 初始页
   */
  open({ x = 0, y = 0, width = 0, height = 0, page = 'main' } = {}) {
    const pad = this.radius + 10;
    let cx = Number(x) || 0;
    let cy = Number(y) || 0;
    if (width >= pad * 2) cx = Math.min(Math.max(cx, pad), width - pad);
    if (height >= pad * 2) cy = Math.min(Math.max(cy, pad), height - pad);
    this._center = { x: cx, y: cy };
    this._page = page === 'formation' || page === 'construction' || page === 'gate' || page === 'banner' ? page : 'main';
    this._currentBannerMode = null;
    this._highlighted = null;
    this._guardAngle = null;
    this._armed = true;
    this._pageItems = this._itemsForPage(this._page);
    return this;
  }

  close() {
    this._center = null;
    this._page = 'main';
    this._highlighted = null;
    this._guardAngle = null;
    this._armed = true;
    this._pageItems = [];
    return this;
  }

  get visible() { return this._center != null; }

  get page() { return this._page; }

  get highlighted() { return this._highlighted; }

  /** 轮盘圆心（屏幕坐标；未打开时 null；手柄摇杆选方向时作为角度原点）。 */
  get center() { return this._center ? { x: this._center.x, y: this._center.y } : null; }

  /** 本页可选项（供调用方查看/测试）。 */
  get items() { return this._pageItems; }

  /** 设置当前生效阵型（打开轮盘时由调用方注入；阵型页高亮其中一项）。 */
  setCurrentFormation(key) {
    const value = String(key || '').trim();
    this._currentFormation = value || null;
    return this;
  }

  /** 设置选中营门当前开/关态（打开营门轮盘时由调用方注入；gate 页高亮当前态）。 */
  setGateOpen(open) {
    this._currentGateOpen = open === true ? true : (open === false ? false : null);
    return this;
  }

  /** 置灰项 key 集合（如无骑兵时的 charge）。 */
  setDisabled(keys = []) {
    this._disabled = new Set((Array.isArray(keys) ? keys : []).map(key => String(key)));
    return this;
  }

  isDisabled(key) {
    return this._disabled.has(String(key));
  }

  /** 设置主将大旗当前移动模式（banner 页高亮当前生效项）。 */
  setBannerMoveMode(mode) {
    this._currentBannerMode = mode === 'stop' ? 'stop' : (mode === 'follow' ? 'follow' : null);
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
      // 七阵型：排除 uiHidden（三路纵队为任务专用阵型）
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
    return ARMY_WHEEL_MAIN_ITEMS.map(item => ({ ...item }));
  }

  /**
   * 注入阵型/建造数据源（由场景装配调用；缺省为空）。
   * @param {{formations?:Array<Object>, constructions?:Array<{key:string,label:string}>}} sources
   */
  setSources({ formations = null, constructions = null } = {}) {
    if (Array.isArray(formations)) this._formationSource = formations;
    if (Array.isArray(constructions)) this._constructionSource = constructions;
    return this;
  }

  /** 当前页项按方向高亮（主环 8 项、二级环 n 项）。 */
  _pickItem(items, angle, tolerance) {
    let best = null;
    let bestDiff = 180;
    for (const item of items) {
      const diff = Math.abs(angleDiff(angle, item.angle));
      if (diff < bestDiff) { bestDiff = diff; best = item; }
    }
    return best && bestDiff <= tolerance ? best : null;
  }

  /**
   * 更新指针位置（屏幕坐标）并重算高亮。一级指向二级项时切换页。
   * @returns {Object|null} 当前高亮项
   */
  updatePointer(px, py) {
    if (!this.visible) return null;
    const cx = this._center.x;
    const cy = this._center.y;
    const dx = (Number(px) || 0) - cx;
    const dy = (Number(py) || 0) - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < POINTER_DEADZONE) {
      // 回到中心只取消高亮，不立即切换页面：子轮盘需在中心「释放」才退回上一级（见 release）
      this._highlighted = null;
      return null;
    }
    const angle = Math.atan2(dy, dx) / DEG;
    if (this._page === 'main') {
      const item = this._pickItem(this._pageItems, angle, 22.5);
      if (item?.kind === 'submenu') {
        // 切入二级页：先暂不高亮，指针再移动一段角度后才可选（避免刚切入就误选）
        this._page = item.page;
        this._pageItems = this._itemsForPage(item.page);
        this._guardAngle = angle;
        this._armed = false;
        this._highlighted = null;
        return null;
      }
      this._highlighted = item;
      return item;
    }
    // 独立根页（营门/主将大旗）：指针移出环外视为取消指向（点击环外空白只关闭菜单，不误选方向项）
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
    this._highlighted = item;
    return item;
  }

  /**
   * 释放（松开输入）：指针在中心死区且处于二级子页（阵型/建造）→ 退回上级一级菜单（不关闭、不高亮）；
   * 一级页/营门页中心 → cancel（由调用方关闭或保持待机）；其余按当前高亮项 select / cancel。
   * @param {number} px
   * @param {number} py
   * @returns {{action:'back'|'select'|'cancel', item: Object|null}}
   */
  release(px, py) {
    if (!this.visible) return { action: 'cancel', item: null };
    const dist = Math.hypot((Number(px) || 0) - this._center.x, (Number(py) || 0) - this._center.y);
    if (dist < POINTER_DEADZONE) {
      if (this._page === 'formation' || this._page === 'construction') {
        this._page = 'main';
        this._pageItems = this._itemsForPage('main');
        this._guardAngle = null;
        this._armed = true;
        this._highlighted = null;
        return { action: 'back', item: null };
      }
      this._highlighted = null;
      return { action: 'cancel', item: null };
    }
    return this._highlighted
      ? { action: 'select', item: this._highlighted }
      : { action: 'cancel', item: null };
  }

  /** 取当前页项用于绘制/执行。 */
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
        : (this._page === 'banner' ? this._currentBannerMode : null));
    const activeLabel = this._page === 'formation' && activeKey
      ? (items.find(item => item.key === activeKey)?.label || '')
      : '';
    const title = activeLabel ? `阵型·${activeLabel}` : (PAGE_TITLES[this._page] || '');
    const highlight = this._highlighted;

    ctx.save();
    // 底板（避免轮盘下场景干扰读数）
    ctx.beginPath();
    ctx.arc(cx, cy, r1 + 8, 0, TAU);
    ctx.fillStyle = PLATE_FILL;
    ctx.fill();

    // 扇区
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

    // 标签（沿环中线；长文案如「旗帜跟随主将移动」两行显示避免超出扇区）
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
      if (label.length > 6) {
        ctx.font = 'bold 10px system-ui, "Microsoft YaHei", sans-serif';
        const halfLen = Math.ceil(label.length / 2);
        ctx.fillText(label.slice(0, halfLen), tx, ty - 6.5);
        ctx.fillText(label.slice(halfLen), tx, ty + 6.5);
      } else {
        ctx.font = 'bold 11px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillText(label, tx, ty + 0.5);
      }
    }

    // 中心：高亮项名（无高亮时显示页标题）
    ctx.beginPath();
    ctx.arc(cx, cy, r0 - 2, 0, TAU);
    ctx.fillStyle = 'rgba(13, 18, 32, 0.94)';
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = highlight ? GOLD_LIGHT : TEXT;
    ctx.font = `bold ${highlight ? 11 : 10}px system-ui, "Microsoft YaHei", sans-serif`;
    ctx.fillText(highlight ? highlight.label : title, cx, cy + 0.5);

    ctx.restore();
  }
}

export default ArmyCommandWheel;
