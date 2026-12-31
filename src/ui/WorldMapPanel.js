/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-08
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { UIElement } from './UIElement.js';
import { WorldCommandRing } from './WorldCommandRing.js';
import { getArmyCommandDefinition, getArmyCommandLabel, describeArmyOrderFailure } from '../systems/ArmyCommandCatalog.js';
import { buildWorldMapRingTabs, buildWorldMapExpeditionTabs, resolveRingHitAction, buildBatchOrderPayload } from './WorldMapCommandController.js';
import { hitButtonRects, hitBar, hitSelectionBar, hitDrawer, hitMinimap, hitOverlay, hitEncounter, findMarker } from './WorldMapHitTest.js';
import { PadButton } from '../core/input/Xbox360Profile.js';
import { computeWorldMapDisplayMetrics, WORLD_MAP_DISPLAY_CELL_HEIGHT, WORLD_MAP_DISPLAY_CELL_WIDTH } from '../core/world/WorldMapDisplayMetrics.js';
import { WorldMapBackgroundImageCache } from '../core/world/WorldMapBackground.js';
import { WorldMapRenderer, DEPLOY_SLOT_LABELS, HEADER_H, PAD } from './WorldMapRenderer.js';

const BOTTOM_BAR_H = 66;
const BAR_BUTTON_SIZE = 50;
const BAR_BUTTON_GAP = 10;
const BAR_ITEMS = Object.freeze([
  { key: 'army', label: '军团', icon: 'army' },
  { key: 'site', label: '据点', icon: 'city' },
  { key: 'tech', label: '科技', icon: 'tech', disabled: true },
  { key: 'commerce', label: '商业', icon: 'coin', disabled: true },
  { key: 'affairs', label: '政务', icon: 'scroll', disabled: true },
  { key: 'military', label: '军务', icon: 'attack' },
  { key: 'personnel', label: '人事', icon: 'person' },
  { key: 'system', label: '系统', icon: 'settings' }
]);
const DRAWER_W = 276;
const DRAWER_MINIMAP_GAP = 12;
const SELECTION_BAR_MAX_W = 932;
const SELECTION_BAR_MINI_H = 42;
const SELECTION_BAR_EXPANDED_H = 66;
const SELECTION_BAR_BOTTOM_GAP = 8;
const MULTI_SELECT_LIMIT = 8;
const MIN_ZOOM_FLOOR = 0.05;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
const DRAG_THRESHOLD = 4;
const MARKER_HIT_RADIUS = 16;
const INERTIA_START_SPEED = 150;
const INERTIA_MAX_SPEED = 6000;
const INERTIA_DAMPING = 5;
const INERTIA_MIN_SPEED = 20;
const INERTIA_SAMPLE_MS = 120;

const CROSSHAIR_PAD_SPEED = 420;
const CROSSHAIR_STICK_DEADZONE = 0.25;
const CROSSHAIR_TOAST_MS = 2400;
const CITY_SCENE_PATTERN = /^city\.s(\d{2})_/;

const OVERLAY_WIDTH = 320;
const OVERLAY_HEIGHT = 256;
const ARMY_SUMMARY_TTL_MS = 250;

const MINIMAP_WIDTH = 196;
const MINIMAP_HEIGHT = 120;
const MINIMAP_MARGIN = 12;
const MINIMAP_BOTTOM_GAP = 8;
const MINIMAP_BUTTON_SIZE = 20;
const MINIMAP_COLLAPSED_SIZE = 32;


/**
 * 大地图面板（M 键）。
 *
 * 展示当前 Region 的世界地形网格、场景锚点、城池与玩家位置，支持按住左键拖动查看。
 * 数据全部通过 setDataProviders 惰性拉取，便于运行时替换世界/玩家而不重建面板；
 * 底图（region.backgroundImage 的按格切图，缺失时回退地形色）绘制到离屏 canvas 缓存，
 * 逐帧只绘制动态标记。
 *
 * 移动命令选点（2026-12-06）：指令环点「移动」进入十字标识选点——标识可移到任意位置，
 * 鼠标右键 / 手柄 A / 触屏点按确认，确认时才走权威命令链（通行判定在领域层）。
 */
export class WorldMapPanel extends UIElement {
  /**
   * @param {Object} options - UIElement 配置（x/y/width/height/visible）
   */
  constructor(options = {}) {
    super({ ...options, visible: options.visible === true });
    this.zIndex = options.zIndex ?? 900;

    this._providers = {
      getWorldIndex: null,
      getRegionId: null,
      getPlayer: null,
      getPlayerFactionId: null,
      getSceneId: null,
      getCityStates: null,
      getProject: null,
      getArmyStates: null,
      // 军团摘要（名称/主将/构成/粮道/存粮/姿态）：宿主按 ArmyProject 组装，面板保持哑渲染
      getArmySummary: null,
      getWorldLogic: null,
      getRoutePreview: null,
      getOrderDefinitions: null,
      getPendingEncounter: null,
      // 据点抽屉：补给点存量（粮草/容量）与将领名册（可选，缺失时给空态）
      getSupplyStock: null,
      getCityHinterlandSummary: null,
      getLegionGenerals: null,
      // 军团抽屉：ARPG 层真实军团面板实例（LegionPanel，嵌入渲染/转发交互）
      getLegionPanel: null,
      // 底图工程路径 → 实际 URL（缺省按原样使用；游戏侧注入 AssetManager 解析）
      resolveAssetUrl: null,
      // 建筑前 NPC：只读 storyState.buildingNpcUnlocked（未解锁由面板置灰）
      getNpcMarkers: null,
      // 勘探经济 M2：已探明矿点/产业情报标记 provider（世界坐标 x/y，未探明点绝不返回）
      getResourceMapMarkers: null,
      // 右上角资源栏（军粮/军饷/军功/预备兵）：{ food, copper, merit, reserve, reserveBreakdown, ... }
      getMapResources: null
    };

    // 地图像素尺寸与滚动量（地图坐标系，px）
    this._mapWidth = 0;
    this._mapHeight = 0;
    this._pxPerWorld = 1;
    this._scrollX = 0;
    this._scrollY = 0;
    this._viewport = { left: PAD, top: HEADER_H, width: 1, height: 1 };

    // 缩放：1 = 与编辑器一致的 128×72/格；上限 4，下限由视口「整图适配」决定。
    this._zoom = 1;
    // 格间网格线默认关闭（打开大地图不带格子），顶栏「格」按钮可按需切换。
    this._showGrid = false;
    this._baseCellWidth = WORLD_MAP_DISPLAY_CELL_WIDTH;
    this._baseCellHeight = WORLD_MAP_DISPLAY_CELL_HEIGHT;
    this._baseMapWidth = 0;
    this._baseMapHeight = 0;
    this._basePxPerWorld = 1;

    // 底图（region.backgroundImage 指向的按格切图）缓存，与编辑器同源同命名。
    this._backgroundCache = null;

    // 静态地形缓存
    this._staticCanvas = null;
    this._staticSignature = '';
    this._staticBuildToken = 0;
    this._cities = [];
    this._logicNodes = [];
    this._armies = [];
    this._npcs = [];
    this._preview = null;
    this._previewDirty = true;

    // 选中标记与指令环（4A）
    this._ring = new WorldCommandRing();
    this._selected = null;
    /** 待选目标的指令（attack 需要第二次点选目标；不落任何通行判定） */
    this._pendingOrder = null;
    /** 面板外入口指定的目标点选令（G 军团面板「出征→攻击/攻城/围城/劫掠」）：{unitId, order, label}|null */
    this._awaitTargetOrder = null;
    /** 拖旗行军（按下军团旗拖动）：{marker, startX, startY, target:{x,y}|null}|null */
    this._marchDrag = null;
    /** 左摇杆切军团边沿记忆（0 居中 / ±1 已推） */
    this._padArmyStickDir = 0;
    /** 移动命令十字选点（2026-12-06）：{ marker, world:{x,y}, orderKey, scheme, lastMoveAt }；非空 = 选点中 */
    this._crosshair = null;
    /** 勘探经济 M2：当前点击选中的已探明矿点 tooltip 数据（瞬态，不进存档） */
    this._resourceInfoMarker = null;
    /** 右上角资源栏：当前悬停项 key / 点击固定项 key（瞬态 UI 状态，不进存档） */
    this._mapResourceHoverKey = null;
    this._mapResourcePinnedKey = null;
    /** 右上角资源栏渲染时记录的各资源块命中矩形（[{ key, x, y, w, h }]） */
    this._mapResourceRects = [];
    /** 地图内提示浮条（指令被拒等）：{ text, until } */
    this._mapToast = null;
    /** 军团详情浮层（点军团旗打开；内部绘制，非场景模态） */
    this._overlay = null;
    /** 每帧记录的浮层按钮命中矩形（绝对坐标） */
    this._overlayRects = [];
    /** 军团摘要缓存（getArmySummary 逐帧惰性拉取，250ms TTL 防每帧重算） */
    this._summaryCache = null;
    this._summaryCacheAt = 0;
    this.onSelect = null;
    this.onCommand = null;
    /** 建筑 NPC 点选回调（已解锁才打开对话；未解锁只给提示） */
    this.onNpcSelect = null;
    /** 四选确认回调（4C）：({unitId, encounterId, choice}) => void */
    this.onEncounterDecide = null;
    /** @type {Array<{x:number,y:number,w:number,h:number,choice:string,enabled:boolean}>} */
    this._encounterRects = [];

    // 拖拽/点选状态：按下先记候选，松开未移动才算点击（拖动不会误触标记）。
    this._drag = { active: false, moved: false, startX: 0, startY: 0, scrollX: 0, scrollY: 0 };
    this._press = null;
    this._wasMouseDown = false;

    // 双指缩放：双指中心为锚点，1→2 / 2→1 切换时重建基准，不跳变。
    this._pinching = false;
    this._pinchLast = null;
    this._prevTouchCount = 0;
    this._pinchedSinceTouchStart = false;
    // 放大到上限后继续放大返回 ARPG：由宿主在关闭沿消费 returnToActionRequested
    this.returnToActionRequested = false;
    this._returnZoomArmed = false;
    this._returnZoomArmedAt = 0;
    this._padZoomLastNow = 0;
    this._padStickReleased = true;
    // 摇杆圆形目标框指针（鼠标操作时关闭并显示系统鼠标）
    this._padPointerActive = false;
    this._padPointer = { x: 0, y: 0 };
    this._activeMousePoint = { x: 0, y: 0 };
    this._padPointerLastNow = 0;
    this._lastRawMousePos = null;
    this._savedCanvasCursor = '';
    this._boundCanvas = null;

    // 惯性滑动：按松手前 ~120ms 的滚动速度继续，阻尼衰减，撞边界即停。
    this._inertia = { active: false, vx: 0, vy: 0, lastTime: 0 };
    this._dragSamples = [];

    // 鹰眼小地图：折叠态（右下收起为 32×32 小钮）
    this._minimapCollapsed = false;

    // 底部功能栏 / 右侧抽屉（P1）：一次只开一个抽屉；_drawerRects 每帧记录抽屉内可点区域
    this._activeDrawer = null;
    this._drawerRects = [];
    this._drawerScrollTop = 0;
    this._drawerMaxScroll = 0;
    /** 据点抽屉当前选中详情节点 id（null = 默认取首个己方据点） */
    this._siteSelectedId = null;
    /** 人事/系统抽屉快捷入口回调：(kind) => boolean（true=已打开对应面板，面板随后关闭大地图） */
    this.onOpenPanel = null;
    /** 多选撤退回调：(marker) => result（宿主转 gateway unit.order.cancel） */
    this.onCancelOrder = null;

    // 多选（P1）：仅军团标记可入多选，纯 UI 瞬态（不持久化、不进存档）
    this._selection = new Set();
    /** 多选条形态：false=C 迷你条 42px（默认）；true=A 单位卡带 66px */
    this._selectionExpanded = false;
    /** 待选目标的批量军令：{ key, label }|null（下一次点地图标记即下达） */
    this._pendingBatchOrder = null;
    /** 部署子弹层开合（前/中/后） */
    this._deployMenuOpen = false;
    /** 多选条每帧可点区域（含部署子菜单） */
    this._selectionRects = [];
    /** Shift 修饰键状态（Shift+点军团旗 = 加入/移出多选） */
    this._shiftHeld = false;
  
    // 模块 C 战略情报迷雾：惰性 provider（返回 FogOfWarSystem 或 null），由场景装配注入
    this.fogOfWarProvider = typeof options.fogOfWarProvider === 'function' ? options.fogOfWarProvider : null;

    // 绘制表现层（B3-12 残余：canvas 渲染实现已抽到 WorldMapRenderer；字段仍挂在本实例上）
    this.renderer = new WorldMapRenderer(this);
  }

  /** 选中/下令回调（宿主转 commands）；null 时只显示。 */
  setHandlers({
    onSelect = null,
    onCommand = null,
    onEncounterDecide = null,
    onNpcSelect = null,
    onOpenPanel = null,
    onCancelOrder = null
  } = {}) {
    this.onSelect = typeof onSelect === 'function' ? onSelect : null;
    this.onCommand = typeof onCommand === 'function' ? onCommand : null;
    this.onEncounterDecide = typeof onEncounterDecide === 'function' ? onEncounterDecide : null;
    this.onNpcSelect = typeof onNpcSelect === 'function' ? onNpcSelect : null;
    this.onOpenPanel = typeof onOpenPanel === 'function' ? onOpenPanel : null;
    this.onCancelOrder = typeof onCancelOrder === 'function' ? onCancelOrder : null;
    return this;
  }

  /** 注入惰性数据源（全部可选，缺失时降级为空地图/无标记）。 */
  setDataProviders(providers = {}) {
    for (const key of Object.keys(this._providers)) {
      const next = providers[key];
      this._providers[key] = typeof next === 'function' ? next : null;
    }
    this._staticSignature = '';
    return this;
  }

  open() {
    if (!this.visible) this.visible = true;
    this._ring.close();
    this._selected = null;
    this._pendingOrder = null;
    this._awaitTargetOrder = null;
    this._marchDrag = null;
    this._padArmyStickDir = 0;
    this._overlay = null;
    this._zoom = 1;
    this._minimapCollapsed = false;
    this._activeDrawer = null;
    this._drawerRects = [];
    this._drawerScrollTop = 0;
    this._drawerMaxScroll = 0;
    this._siteSelectedId = null;
    this._selection.clear();
    this._selectionExpanded = false;
    this._pendingBatchOrder = null;
    this._deployMenuOpen = false;
    this._selectionRects = [];
    // 每次打开默认不带格子；静态缓存签名不含网格开关，重置签名确保重建
    this._showGrid = false;
    this._staticSignature = '';
    this._refreshCities();
    this._refreshLogicNodes();
    this._refreshArmies();
    this._refreshNpcs();
    this._previewDirty = true;
    this._rebuildStaticCache();
    this.refreshLayout();
    this._centerOnPlayer();
    this._drag = { active: false, moved: false, startX: 0, startY: 0, scrollX: 0, scrollY: 0 };
    this._press = null;
    this._wasMouseDown = false;
    this._pinching = false;
    this._pinchLast = null;
    this._prevTouchCount = 0;
    this._pinchedSinceTouchStart = false;
    this._inertia = { active: false, vx: 0, vy: 0, lastTime: 0 };
    this._dragSamples = [];
    this.returnToActionRequested = false;
    this._returnZoomArmed = false;
    this._returnZoomArmedAt = 0;
    this._padZoomLastNow = 0;
    this._padStickReleased = true;
    this._padPointerActive = false;
    this._padPointerLastNow = 0;
    this._lastRawMousePos = null;
    return true;
  }

  /**
   * 打开大地图并落到指定世界坐标（相机中心衔接入口）：
   * 默认以最大放大视觉（limits.max，比例尺最接近 ARPG 缩放）起步，避免切换瞬间视野骤缩跳动；
   * 之后继续缩小才逐步拉远到全局视野。显式传数值时尊重传入倍率。
   */
  openAtWorld(worldX, worldY, zoomValue = 'max') {
    this.open();
    const targetZoom = (zoomValue === 'max' || zoomValue === null || zoomValue === undefined)
      ? this._zoomLimits().max
      : Number(zoomValue);
    if (Number.isFinite(targetZoom)) {
      this._setZoom(targetZoom, {
        x: this._viewport.left + this._viewport.width / 2,
        y: this._viewport.top + this._viewport.height / 2
      });
    }
    if (Number.isFinite(worldX) && Number.isFinite(worldY)) {
      this._centerOnWorldPoint(worldX, worldY);
    }
    return true;
  }

  /**
   * 按标记 id 打开并选中（中地图/场景入口共用，2026-12-05 用户裁定「同一套数据的不同操作入口」）。
   * 面板未打开时先 open（刷新标记集）；命中军团/城池节点即居中视口并打开指令环（与点击标记一致）。
   * @param {string} kind - 'army' | 'node' | 'city'
   * @param {string} id - 标记 id（军团 id / 逻辑节点 id / 城池 id）
   * @returns {boolean} 是否命中选中
   */
  selectMarkerById(kind, id) {
    const wanted = String(id || '');
    if (!wanted) return false;
    if (!this.visible) this.open();
    else {
      // 已打开也要刷新（军团位置/城池状态随时间变化）
      this._refreshCities();
      this._refreshLogicNodes();
      this._refreshArmies();
      this._refreshNpcs();
      this._previewDirty = true;
      this._rebuildStaticCache();
    }
    const pool = kind === 'army' ? this._armies
      : kind === 'city' ? this._cities
        : this._logicNodes;
    const marker = (Array.isArray(pool) ? pool : [])
      .find(entry => String(entry?.id) === wanted)
      || this._armies.find(entry => String(entry?.id) === wanted)
      || this._logicNodes.find(entry => String(entry?.id) === wanted)
      || null;
    if (!marker) return false;
    // 非己方非 live 军团（残影/隐藏）不允许被外部跳转账中定位，防泄露其实时坐标
    if (!this._isMarkerFogClickable(marker)) return false;
    // 居中视口：标记的地图坐标置于视口中央（与 _centerOnPlayer 同式）
    if (this._mapWidth > 0) {
      const map = this.worldToMap(marker.x, marker.y);
      this._scrollX = map.x - this._viewport.width / 2;
      this._scrollY = map.y - this._viewport.height / 2;
      this._clampScroll();
    }
    this._selectMarker(marker);
    return true;
  }

  close() {
    this.visible = false;
    this._padPointerActive = false;
    if (this._boundCanvas?.style) this._boundCanvas.style.cursor = this._savedCanvasCursor;
    this._boundCanvas = null;
    this._drag.active = false;
    this._drag.moved = false;
    this._press = null;
    this._pinching = false;
    this._pinchLast = null;
    this._prevTouchCount = 0;
    this._pinchedSinceTouchStart = false;
    this._inertia.active = false;
    this._dragSamples = [];
    this._ring.close();
    this._selected = null;
    this._pendingOrder = null;
    this._awaitTargetOrder = null;
    this._marchDrag = null;
    this._padArmyStickDir = 0;
    this._crosshair = null;
    this._mapToast = null;
    this._resourceInfoMarker = null;
    this._mapResourceHoverKey = null;
    this._mapResourcePinnedKey = null;
    this._activeDrawer = null;
    this._drawerRects = [];
    this._selection.clear();
    this._selectionExpanded = false;
    this._pendingBatchOrder = null;
    this._deployMenuOpen = false;
    this._selectionRects = [];
    return false;
  }

  toggle() {
    return this.visible ? this.close() : this.open();
  }

  /** 依据面板尺寸重算视口并夹紧滚动量。 */
  refreshLayout() {
    this._stopInertia();
    // 视口必须落在可见面板内（而非整屏），否则拖动后地图会画出面板边界。
    const panel = this._panelRect();
    const left = panel.x + PAD;
    const top = panel.y + HEADER_H;
    const width = Math.max(1, panel.w - PAD * 2);
    // 底部 66px 功能栏独立成区，地图视口止于功能栏上方 2px。
    const height = Math.max(1, panel.h - HEADER_H - BOTTOM_BAR_H - 2);
    this._viewport = { left, top, width, height };
    this._applyRegionMetrics();
    // 窗口变化后重新落到新的缩放合法区间（极窄屏可能抬高下限，宽屏可能放宽下限）。
    const limits = this._zoomLimits();
    const clamped = Math.min(limits.max, Math.max(limits.min, this._zoom));
    if (clamped !== this._zoom) {
      this._zoom = clamped;
      this._applyRegionMetrics();
    }
    this._clampScroll();
    return this._viewport;
  }

  /** 世界坐标 → 地图像素坐标。 */
  worldToMap(x, y) {
    const bounds = this._regionBounds();
    return {
      x: (Number(x) - bounds.left) * this._pxPerWorld,
      y: (Number(y) - bounds.top) * this._pxPerWorld
    };
  }

  /** 地图像素坐标 → 屏幕坐标。 */
  mapToScreen(x, y) {
    return {
      x: this._viewport.left + x - this._scrollX,
      y: this._viewport.top + y - this._scrollY
    };
  }

  /** 当前时间（毫秒）；单测可覆写以驱动惯性。 */
  _now() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
  }

  /** 可见时返回 true（模态），并处理拖拽、缩放与双指/惯性手势。 */
  handleInput({ inputManager, gamepad } = {}) {
    if (!this.visible) return false;
    const now = this._now();
    const touchPoints = inputManager?.getTouchPoints?.() || [];
    const touchCount = Array.isArray(touchPoints) ? touchPoints.length : 0;
    const rawMouse = inputManager?.getMousePosition?.() || { x: 0, y: 0 };
    const mouse = this._updatePointerPresentation(inputManager, gamepad, rawMouse, now);
    this._mapResourceHoverKey = this._mapResourceAt(mouse.x, mouse.y);
    // 手柄摇杆模式下 A 键兼任左键（驱动原有点击/拖图/拖令结算），鼠标模式下保持原鼠标左键
    const down = inputManager?.isMouseButtonDown?.(0) === true
      || (this._padPointerActive && gamepad?.isButtonDown?.(PadButton.A) === true);
    const mouseState = inputManager?.mouse;
    this._shiftHeld = inputManager?.isKeyDown?.('shift') === true;

    // 手柄切军团（模块 15 · M15-4）：LB/RB、十字键左右、或左摇杆左右推（边沿触发）轮流选中军团旗并打开指令环
    if (gamepad?.isConnected?.() && !this._crosshair && this._encounterRects.length === 0
      && !this._marchDrag) {
      const prev = gamepad.isButtonPressed?.(PadButton.LB) === true
        || gamepad.isButtonPressed?.(PadButton.DPAD_LEFT) === true;
      const next = gamepad.isButtonPressed?.(PadButton.RB) === true
        || gamepad.isButtonPressed?.(PadButton.DPAD_RIGHT) === true;
      if (prev || next) {
        if (this._cycleArmyMarker(next ? 1 : -1)) return true;
      }
      // 左摇杆专职移动圆形目标框指针（不再用于切军团；切军团保留 LB/RB 与方向键左右）
    }

    // 移动命令十字选点（2026-12-06）：鼠标跟随/右键确认、触屏点选确认、摇杆推 + A 确认。
    // 其余输入（拖拽平移/滚轮缩放）落到下方通用流程，但按住候选不再进标记/指令环。
    // 四选确认框存在时选点让位（模态优先，由下方遭遇分支吞掉本帧输入）。
    if (this._crosshair && this._encounterRects.length === 0) {
      const consumed = this._handleCrosshairInput({ inputManager, gamepad, mouse, mouseState, down, now });
      if (consumed) return true;
    }

    // 新输入优先：本帧有按下/双指/点击沿时先停住惯性，不再积分。
    // 否则滑行中轻点标记会先被惯性推走一帧，命中落到标记外而点不中。
    if (down || touchCount >= 2
      || (mouseState?.clicked === true && mouseState?.clickedButton === 0)) {
      this._stopInertia();
    } else {
      this._updateInertia(now);
    }

    // 快速点击（按下与松开落在同一帧）不会进入按住轮询，用 clicked 沿补一次点击。
    // 双指手势结束后的 clicked 残留必须忽略，否则松手会误触标记。
    if (mouseState?.clicked === true && mouseState?.clickedButton === 0 && !down
      && !this._wasMouseDown && mouseState.dragged !== true && !this._pinchedSinceTouchStart) {
      this._wasMouseDown = false;
      if (this._crosshair && this._encounterRects.length === 0) {
        // 十字选点（2026-12-06）：触屏点按 = 直接确认该位置（按钮优先：✕ 关闭/缩放可用）；
        // 鼠标左键吞掉不响应——鼠标确认走右键。
        const button = this._buttonAt(mouse.x, mouse.y);
        if (button) {
          this._applyButton(button);
          return true;
        }
        const crosshairResourceKey = this._mapResourceAt(mouse.x, mouse.y);
        if (crosshairResourceKey) {
          this._toggleMapResourcePinned(crosshairResourceKey);
          return true;
        }
        const barHit = this._barHitAt(mouse.x, mouse.y);
        if (barHit) {
          if (barHit.type === 'button') this._toggleDrawer(barHit.key);
          return true;
        }
        const drawerHit = this._drawerHitAt(mouse.x, mouse.y);
        if (drawerHit) {
          this._handleDrawerHit(drawerHit);
          return true;
        }
        const selectionHit = this._selectionBarHitAt(mouse.x, mouse.y);
        if (selectionHit) {
          this._handleSelectionHit(selectionHit);
          return true;
        }
        const minimapHit = this._minimapHitAt(mouse.x, mouse.y);
        if (minimapHit) {
          if (minimapHit === 'toggle') this._minimapCollapsed = !this._minimapCollapsed;
          else if (minimapHit === 'body') this._panFromMinimap(mouse.x, mouse.y);
          return true;
        }
        if (mouseState.isTouch === true) {
          const world = this._screenToWorld(mouse.x, mouse.y);
          if (world) {
            this._crosshair.world = this._clampWorld(world);
            this._crosshair.scheme = 'touch';
            this._confirmMoveCrosshair();
          }
        }
        return true;
      }
      return this.handleMouseClick(mouse.x, mouse.y);
    }

    // 四选确认框（4C）：模态优先，弹窗存在时吞掉其余输入。
    if (this._encounterRects.length > 0) {
      this._stopInertia();
      if (down && !this._wasMouseDown) {
        const hit = this._encounterAt(mouse.x, mouse.y);
        if (hit?.enabled) this._handleEncounterHit(hit.choice);
        this._wasMouseDown = true;
        return true;
      }
      if (!down) this._wasMouseDown = false;
      return true;
    }

    // 双指缩放：双指中心为锚点，与滚轮/按钮共用 _setZoom 的同一套倍率与锚点逻辑。
    if (touchCount >= 2) {
      this._handlePinch(touchPoints, now);
      this._pinchedSinceTouchStart = true;
      this._press = null;
      this._drag.active = false;
      this._drag.moved = false;
      this._dragSamples = [];
      this._prevTouchCount = touchCount;
      this._wasMouseDown = down;
      return true;
    }

    // 2→1 / 2→0：重建基准，手势切换不跳变；多指过的手势不再判定点选。
    if (this._prevTouchCount >= 2) {
      this._endPinch(touchCount, touchPoints, now);
      this._prevTouchCount = touchCount;
      if (touchCount === 0) {
        this._wasMouseDown = false;
        return true;
      }
    }
    this._prevTouchCount = touchCount;

    const wheel = inputManager?.consumeWheelDelta?.();
    if (wheel && Number(wheel.y) !== 0) {
      // 抽屉内滚轮优先滚动抽屉列表，不缩放地图
      if (this._activeDrawer) {
        const drawer = this._drawerRect();
        if (mouse.x >= drawer.x && mouse.x <= drawer.x + drawer.w
          && mouse.y >= drawer.y && mouse.y <= drawer.y + drawer.h) {
          if (this._activeDrawer === 'army') {
            this._hostedLegionPanel()?.scrollHosted?.(Number(wheel.y) * 0.6);
          } else {
            this._drawerScrollTop = Math.max(0, Math.min(this._drawerMaxScroll,
              this._drawerScrollTop + Number(wheel.y) * 0.6));
          }
          this._wasMouseDown = down;
          return true;
        }
      }
      // 滚轮缩放：只在视口内生效，锚点跟随鼠标；缩放后格子/标记/边界一起重算。
      if (this._inViewport(mouse.x, mouse.y) && !this._minimapHitAt(mouse.x, mouse.y)) {
        this._stopInertia();
        this._dragSamples = [];
        const factor = Math.exp(-Number(wheel.y) * 0.0015);
        this._applyZoomStep(factor, { x: mouse.x, y: mouse.y });
        this._wasMouseDown = down;
        return true;
      }
    }

    // 手柄右摇杆缩放：上推缩小、下推放大（大地图右摇杆空闲，不与左摇杆十字准星冲突）
    if (this._handlePadStickZoom(gamepad, now)) {
      this._wasMouseDown = down;
      return true;
    }

    if (down && !this._wasMouseDown) {
      // 重新按下：停住惯性，并从当前位置重新取拖拽基准。
      this._stopInertia();
      this._dragSamples = [{ t: now, x: this._scrollX, y: this._scrollY }];
      // 按下先记候选：浮层/按钮/指令环/标记都在松开且未拖动时才真正触发。
      // 十字选点中不进候选（触摸点按=确认位置、拖动=平移地图），只保留拖图。
      const candidate = this._crosshair ? null : this._overlayHitAt(mouse.x, mouse.y);
      if (candidate) {
        this._press = this._beginPress('overlay', candidate, mouse);
      } else if (!this._crosshair) {
        const mapResourceKey = this._mapResourceAt(mouse.x, mouse.y);
        const button = mapResourceKey ? null : this._buttonAt(mouse.x, mouse.y);
        if (mapResourceKey) {
          this._press = this._beginPress('mapResource', mapResourceKey, mouse);
        } else if (button) {
          this._press = this._beginPress('button', button, mouse);
        } else {
          const barHit = this._barHitAt(mouse.x, mouse.y);
          const drawerHit = barHit ? null : this._drawerHitAt(mouse.x, mouse.y);
          const selectionHit = (barHit || drawerHit) ? null : this._selectionBarHitAt(mouse.x, mouse.y);
          if (barHit) {
            this._press = this._beginPress('bar', barHit.type === 'button' ? barHit.key : null, mouse);
          } else if (drawerHit) {
            this._press = this._beginPress('drawer', drawerHit, mouse);
          } else if (selectionHit) {
            this._press = this._beginPress('selbar', selectionHit, mouse);
            if (selectionHit.action !== 'deployToggle' && selectionHit.action !== 'deploy') this._deployMenuOpen = false;
          } else if (this._deployMenuOpen) {
            // 部署子弹层打开时点外部：收起并消费本次点击
            this._deployMenuOpen = false;
            this._press = this._beginPress('bar', null, mouse);
          } else {
            const minimapHit = this._minimapHitAt(mouse.x, mouse.y);
            if (minimapHit === 'toggle') {
              this._press = this._beginPress('minimap', 'toggle', mouse);
            } else if (minimapHit === 'body') {
              this._press = this._beginPress('minimap', 'body', mouse);
              // 按下即跳转到对应位置，继续按住拖动则连续平移视野
              this._panFromMinimap(mouse.x, mouse.y);
            } else {
              const ringHit = this._ring.hitTest(mouse.x, mouse.y);
              if (ringHit) {
                this._press = this._beginPress('ring', ringHit, mouse);
              } else {
                const marker = this._markerAt(mouse.x, mouse.y);
                if (marker) {
                  this._press = this._beginPress('marker', marker, mouse);
                } else {
                  this._press = null;
                  this._drag = {
                    active: true,
                    moved: false,
                    startX: mouse.x,
                    startY: mouse.y,
                    scrollX: this._scrollX,
                    scrollY: this._scrollY
                  };
                }
              }
            }
          }
        }
      } else {
        this._press = null;
        this._drag = {
          active: true,
          moved: false,
          startX: mouse.x,
          startY: mouse.y,
          scrollX: this._scrollX,
          scrollY: this._scrollY
        };
      }
    }

    if (down && (this._press || this._drag.active)) {
      const source = this._press || this._drag;
      const dx = mouse.x - source.startX;
      const dy = mouse.y - source.startY;
      if (!source.moved && (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD)) {
        source.moved = true;
        if (this._press) {
          if (this._press.kind === 'marker' && this._press.payload?.kind === 'army') {
            // 按下军团旗拖动 = 拖令行军（模块 15）：不转为拖图，松手确认 move
            this._marchDrag = {
              marker: this._press.payload,
              startX: this._press.startX,
              startY: this._press.startY,
              target: null
            };
          } else if (this._press.kind !== 'minimap' && this._press.kind !== 'bar'
            && this._press.kind !== 'drawer' && this._press.kind !== 'selbar'
            && this._press.kind !== 'mapResource') {
            // 从标记/按钮上开始拖动 → 转为拖图，松开时不再触发点选。
            // 小地图/底栏/抽屉上的拖动不转拖图（小地图自己平移、抽屉滚动列表、底栏无动作）。
            this._drag = {
              active: true,
              moved: true,
              startX: this._press.startX,
              startY: this._press.startY,
              scrollX: this._press.scrollX,
              scrollY: this._press.scrollY
            };
            // 速度样本从越过阈值的这一帧重新计时，避免长按后再甩动被稀释。
            this._dragSamples = [{ t: now, x: this._scrollX, y: this._scrollY }];
          }
        }
      }
      if (this._press?.kind === 'minimap' && this._press.payload === 'body') {
        this._panFromMinimap(mouse.x, mouse.y);
      } else if (this._press?.kind === 'drawer' && source.moved) {
        // 抽屉内按住拖动：只滚动内容，不平移地图、不触发按钮
        if (this._press.payload?.type === 'hostedArmy') {
          const lastY = Number.isFinite(source.lastDrawerY) ? source.lastDrawerY : source.startY;
          this._hostedLegionPanel()?.scrollHosted?.(lastY - mouse.y);
          source.lastDrawerY = mouse.y;
        } else {
          this._drawerScrollTop = Math.max(0, Math.min(this._drawerMaxScroll,
            this._drawerScrollTop + (source.startY - mouse.y)));
        }
      } else if (this._marchDrag) {
        const world = this._screenToWorld(mouse.x, mouse.y);
        this._marchDrag.target = world ? this._clampWorld(world) : null;
      } else if (source.moved && this._press?.kind !== 'bar' && this._press?.kind !== 'selbar'
        && this._press?.kind !== 'mapResource') {
        this._scrollX = source.scrollX - dx;
        this._scrollY = source.scrollY - dy;
        this._clampScroll();
        this._recordDragSample(now);
      }
    } else if (!down) {
      if (this._marchDrag) {
        const drag = this._marchDrag;
        this._marchDrag = null;
        if (drag.target) {
          this._ring.close();
          this._selected = null;
          this._previewDirty = true;
          const result = this.onCommand?.({
            marker: drag.marker,
            tab: 'orders',
            key: 'move',
            target: { x: drag.target.x, y: drag.target.y }
          });
          this._toastOrderResult(result);
        }
      } else if (this._press && !this._press.moved) {
        this._activatePress(this._press);
      } else if (this._drag.moved && !this._pinchedSinceTouchStart) {
        // 松手前 ~120ms 的位移决定惯性初速；与点选互斥（拖动后不再点选）。
        this._recordDragSample(now);
        this._startInertia(now);
      }
      this._press = null;
      this._drag.active = false;
      this._drag.moved = false;
      this._pinchedSinceTouchStart = false;
    }

    this._wasMouseDown = down;
    return true;
  }

  _handlePinch(points, now) {
    if (!Array.isArray(points) || points.length < 2) return;
    const a = points[0];
    const b = points[1];
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    this._stopInertia();
    this._dragSamples = [];
    if (!this._pinching || !this._pinchLast) {
      // 首帧只记录基准：从单指拖图切到双指时不跳变。
      this._pinching = true;
      this._pinchLast = { center, distance, time: now };
      return;
    }
    const last = this._pinchLast;
    const dx = center.x - last.center.x;
    const dy = center.y - last.center.y;
    // 先按双指中心位移平移，再以新中心为锚点缩放，手指下的地图内容保持贴手。
    if (dx !== 0 || dy !== 0) {
      this._scrollX -= dx;
      this._scrollY -= dy;
      this._clampScroll();
    }
    if (last.distance > 1 && distance > 1 && distance !== last.distance) {
      this._applyZoomStep(distance / last.distance, center);
    }
    this._pinchLast = { center, distance, time: now };
  }

  /** 双指手势结束：2→1 时以剩余手指为新拖动基准；2→0 时清空手势状态。 */
  _endPinch(touchCount, touchPoints, now) {
    this._pinching = false;
    this._pinchLast = null;
    this._press = null;
    this._stopInertia();
    this._dragSamples = [];
    if (touchCount === 1) {
      const point = touchPoints[0];
      this._drag = {
        active: true,
        moved: true,
        startX: point.x,
        startY: point.y,
        scrollX: this._scrollX,
        scrollY: this._scrollY
      };
      this._dragSamples = [{ t: now, x: this._scrollX, y: this._scrollY }];
      return;
    }
    this._drag.active = false;
    this._drag.moved = false;
    this._pinchedSinceTouchStart = false;
  }

  _stopInertia() {
    this._inertia.active = false;
    this._inertia.vx = 0;
    this._inertia.vy = 0;
  }

  /** 记录拖动过程中的滚动位置与时间，用于估算松手速度。 */
  _recordDragSample(now) {
    const samples = this._dragSamples;
    samples.push({ t: now, x: this._scrollX, y: this._scrollY });
    const cutoff = now - INERTIA_SAMPLE_MS;
    while (samples.length > 1 && samples[0].t < cutoff) samples.shift();
    if (samples.length > 8) samples.splice(0, samples.length - 8);
  }

  /** 松手速度超过阈值才启动惯性；低于阈值视为普通松手。 */
  _startInertia(now) {
    const samples = this._dragSamples;
    if (samples.length < 2) return;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const dt = (last.t - first.t) / 1000;
    if (!(dt > 0)) return;
    let vx = (last.x - first.x) / dt;
    let vy = (last.y - first.y) / dt;
    const speed = Math.hypot(vx, vy);
    if (!Number.isFinite(speed) || speed < INERTIA_START_SPEED) return;
    if (speed > INERTIA_MAX_SPEED) {
      const scale = INERTIA_MAX_SPEED / speed;
      vx *= scale;
      vy *= scale;
    }
    this._inertia = { active: true, vx, vy, lastTime: now };
  }

  /** 按指数阻尼积分惯性；撞到边界即停住，不滑出界再弹回。 */
  _updateInertia(now) {
    const inertia = this._inertia;
    if (!inertia.active) return;
    const dt = Math.min(0.05, (now - inertia.lastTime) / 1000);
    inertia.lastTime = now;
    if (!(dt > 0)) return;
    const damping = Math.exp(-INERTIA_DAMPING * dt);
    inertia.vx *= damping;
    inertia.vy *= damping;
    if (Math.hypot(inertia.vx, inertia.vy) < INERTIA_MIN_SPEED) {
      this._stopInertia();
      return;
    }
    const nextX = this._scrollX + inertia.vx * dt;
    const nextY = this._scrollY + inertia.vy * dt;
    this._scrollX = nextX;
    this._scrollY = nextY;
    this._clampScroll();
    if (Math.abs(this._scrollX - nextX) > 0.5) inertia.vx = 0;
    if (Math.abs(this._scrollY - nextY) > 0.5) inertia.vy = 0;
    if (inertia.vx === 0 && inertia.vy === 0) this._stopInertia();
  }

  _beginPress(kind, payload, mouse) {
    return {
      kind,
      payload,
      startX: mouse.x,
      startY: mouse.y,
      scrollX: this._scrollX,
      scrollY: this._scrollY,
      moved: false
    };
  }

  _activatePress(press) {
    if (press.kind === 'mapResource') {
      this._toggleMapResourcePinned(press.payload);
      return;
    }
    if (press.kind === 'button') {
      this._applyButton(press.payload);
      return;
    }
    if (press.kind === 'overlay') {
      this._handleOverlayHit(press.payload);
      return;
    }
    if (press.kind === 'ring') {
      this._handleRingHit(press.payload);
      return;
    }
    if (press.kind === 'minimap') {
      if (press.payload === 'toggle') this._minimapCollapsed = !this._minimapCollapsed;
      return;
    }
    if (press.kind === 'bar') {
      if (press.payload) this._toggleDrawer(press.payload);
      return;
    }
    if (press.kind === 'drawer') {
      this._handleDrawerHit(press.payload);
      return;
    }
    if (press.kind === 'selbar') {
      this._handleSelectionHit(press.payload);
      return;
    }
    if (press.kind === 'marker') this._handleMarkerClick(press.payload);
  }

  _applyButton(button) {
    if (button === 'close') {
      this.close();
    } else if (button === 'recenter') {
      this._centerOnPlayer();
    } else if (button === 'zoomIn') {
      this._applyZoomStep(ZOOM_STEP, null);
    } else if (button === 'zoomOut') {
      this._setZoom(this._zoom / ZOOM_STEP);
    } else if (button === 'grid') {
      this._showGrid = !this._showGrid;
      // 格线已烘焙进静态缓存：切换后必须失效重建才能即时生效。
      this._staticSignature = '';
      this._rebuildStaticCache();
    } else if (button === 'all') {
      this._fitAllMap();
    }
  }

  /** UIClickHandler 兜底：可见即消费点击，并处理按钮/浮层/指令环/标记。 */
  handleMouseClick(x, y) {
    if (!this.visible) return false;
    // 十字选点中吞掉所有左键点击（确认走右键/A/触屏点按专用通道）
    if (this._crosshair) return true;
    // 点按其它位置先收起上一次矿点信息浮条与固定的资源说明（命中新项时下方重新设置）
    this._resourceInfoMarker = null;
    this._mapResourcePinnedKey = null;
    if (this._encounterRects.length > 0) {
      const hit = this._encounterAt(x, y);
      if (hit?.enabled) this._handleEncounterHit(hit.choice);
      return true;
    }
    const mapResourceKey = this._mapResourceAt(x, y);
    if (mapResourceKey) {
      this._toggleMapResourcePinned(mapResourceKey);
      return true;
    }
    const overlayHit = this._overlayHitAt(x, y);
    if (overlayHit) {
      this._handleOverlayHit(overlayHit);
      return true;
    }
    const button = this._buttonAt(x, y);
    if (button) this._applyButton(button);
    else {
      const barHit = this._barHitAt(x, y);
      const drawerHit = barHit ? null : this._drawerHitAt(x, y);
      if (barHit) {
        if (barHit.type === 'button') this._toggleDrawer(barHit.key);
      } else if (drawerHit) {
        this._handleDrawerHit(drawerHit);
      } else {
        const selectionHit = this._selectionBarHitAt(x, y);
        if (selectionHit) {
          this._handleSelectionHit(selectionHit);
          return true;
        }
        if (this._deployMenuOpen) {
          // 点部署子菜单外部：收起子菜单并消费本次点击
          this._deployMenuOpen = false;
          return true;
        }
        const minimapHit = this._minimapHitAt(x, y);
        if (minimapHit === 'toggle') this._minimapCollapsed = !this._minimapCollapsed;
        else if (minimapHit === 'body') this._panFromMinimap(x, y);
        else {
          const ringHit = this._ring.hitTest(x, y);
          if (ringHit) this._handleRingHit(ringHit);
          else {
            const marker = this._markerAt(x, y);
            if (marker) this._handleMarkerClick(marker);
            else {
              // 低优先级命中：已探明矿图标（排在城池/军团/道路之后，不抢既有标记点击）
              const resourceHit = this._resourceMarkerAt(x, y);
              if (resourceHit) {
                this._resourceInfoMarker = resourceHit;
                this._ring.close();
                this._selected = null;
                this._pendingOrder = null;
                return true;
              }
              const wasExpedition = this._ring.activeTab === 'expedition';
              this._awaitTargetOrder = null;
              this._pendingBatchOrder = null;
              this._deployMenuOpen = false;
              // 点地图空白：清空多选（纯 UI 瞬态）
              this._clearSelection();
              if (wasExpedition && this._defaultExpeditionOrder()) {
                this._ring.close();
              } else {
                this._ring.close();
                this._selected = null;
                this._pendingOrder = null;
                this._overlay = null;
              }
              // 点地图空白：收起抽屉（再点按钮/× 亦可关闭）
              this._activeDrawer = null;
              this._drawerRects = [];
            }
          }
        }
      }
    }
    return true;
  }

  render(ctx) { this.renderer.render(ctx); }

  // ─── 内部：数据 ─────────────────────────────────────────

  _region() {
    const index = this._providers.getWorldIndex?.();
    if (!index || typeof index.getRegion !== 'function') return null;
    const regionId = this._providers.getRegionId?.();
    return index.getRegion(regionId ?? 0) || index.getRegion(0) || null;
  }

  _regionBounds() {
    const region = this._region();
    return region?.bounds || { left: 0, top: 0, width: 0, height: 0 };
  }

  _applyRegionMetrics() {
    const region = this._region();
    if (!region) {
      this._mapWidth = 0;
      this._mapHeight = 0;
      this._pxPerWorld = 1;
      this._baseMapWidth = 0;
      this._baseMapHeight = 0;
      return;
    }
    // 与编辑器共用的唯一尺寸来源：region 格数 + chunk 尺寸（WorldMapDisplayMetrics）。
    // _base* 是 1 倍图；_cell/_map/_pxPerWorld 是叠加当前缩放后的实际值。
    const display = computeWorldMapDisplayMetrics(region);
    this._basePxPerWorld = display.scale;
    this._baseCellWidth = display.cellWidth;
    this._baseCellHeight = display.cellHeight;
    this._baseMapWidth = display.mapWidth;
    this._baseMapHeight = display.mapHeight;
    this._pxPerWorld = display.scale * this._zoom;
    this._cellWidth = display.cellWidth * this._zoom;
    this._cellHeight = display.cellHeight * this._zoom;
    this._mapWidth = display.mapWidth * this._zoom;
    this._mapHeight = display.mapHeight * this._zoom;
  }

  /** 缩放合法区间：下限保证地图始终盖满视口（不露空白），上限 4 倍。 */
  _zoomLimits() {
    const cover = Math.max(
      this._viewport.width / Math.max(1, this._baseMapWidth),
      this._viewport.height / Math.max(1, this._baseMapHeight)
    );
    const min = Math.max(MIN_ZOOM_FLOOR, Math.min(1, cover));
    return { min, max: Math.max(1, MAX_ZOOM) };
  }

  /**
   * 以锚点（默认视口中心）缩放：锚点下的地图内容保持不动。
   * 每次缩放后重算地图尺寸与标记换算，并夹紧滚动量。
   */
  _setZoom(nextZoom, anchor = null) {
    if (this._baseMapWidth <= 0 || this._baseMapHeight <= 0) return false;
    const limits = this._zoomLimits();
    const target = Math.min(limits.max, Math.max(limits.min, Number(nextZoom)));
    if (!Number.isFinite(target) || Math.abs(target - this._zoom) < 0.0001) return false;
    const view = this._viewport;
    const ax = Number.isFinite(anchor?.x) ? anchor.x : view.left + view.width / 2;
    const ay = Number.isFinite(anchor?.y) ? anchor.y : view.top + view.height / 2;
    // 换算到 1 倍地图坐标，缩放后再反推滚动量，保证鼠标下的点不漂移。
    const baseX = (ax - view.left + this._scrollX) / this._zoom;
    const baseY = (ay - view.top + this._scrollY) / this._zoom;
    this._zoom = target;
    this._applyRegionMetrics();
    this._scrollX = baseX * this._zoom - (ax - view.left);
    this._scrollY = baseY * this._zoom - (ay - view.top);
    this._clampScroll();
    return true;
  }

  /**
   * 统一放大入口（滚轮/放大按钮/双指捏合）：未到上限正常缩放；
   * 已达放大上限仍继续放大时进入二段确认（第一次提示，再放大一次即返回 ARPG）。
   */
  _applyZoomStep(factor, anchor = null) {
    const limits = this._zoomLimits();
    if (factor > 1 && this._zoom >= limits.max - 1e-4) {
      return this._confirmReturnZoomAtMax();
    }
    if (factor <= 1) this._returnZoomArmed = false;
    return this._setZoom(this._zoom * factor, anchor);
  }

  _confirmReturnZoomAtMax() {
    const now = this._now();
    if (this._returnZoomArmed === true) {
      const elapsed = now - (this._returnZoomArmedAt || 0);
      if (elapsed > CROSSHAIR_TOAST_MS) {
        this._returnZoomArmed = false;
      } else if (elapsed >= 250) {
        this._returnZoomArmed = false;
        this.returnToActionRequested = true;
        this.close();
        return true;
      } else {
        // 小于 250ms 的连续事件（触控板连发/同一次捏合连续帧）只保持提示不触发
        return true;
      }
    }
    this._returnZoomArmed = true;
    this._returnZoomArmedAt = now;
    this._showMapToast('已到最大缩放，再放大一次返回 ARPG 战斗视角');
    return true;
  }

  /**
   * 指针呈现模式切换（鼠标操作 ↔ 摇杆操作）：
   * - 鼠标操作：显示系统鼠标，_activeMousePoint 返回真实鼠标位置；
   * - 摇杆操作：隐藏系统鼠标改画圆形目标框，左摇杆移动目标框坐标并作为有效鼠标坐标；
   * - 返回复用的 _activeMousePoint 供本帧 handleInput 作为 mouse 使用（热路径零对象分配）。
   */
  _updatePointerPresentation(inputManager, gamepad, rawMouse, now) {
    const canvas = inputManager?.canvas || null;
    if (canvas?.style && !this._boundCanvas) {
      this._boundCanvas = canvas;
      this._savedCanvasCursor = canvas.style.cursor || '';
    }

    const padConnected = gamepad?.isConnected?.() === true;
    const ls = gamepad?.leftStick || { x: 0, y: 0 };
    const rs = gamepad?.rightStick || { x: 0, y: 0 };
    const lsMag = Number(ls.magnitude ?? Math.hypot(Number(ls.x) || 0, Number(ls.y) || 0)) || 0;
    const rsMag = Number(rs.magnitude ?? Math.hypot(Number(rs.x) || 0, Number(rs.y) || 0)) || 0;
    const padActiveInput = padConnected
      && (lsMag >= 0.2 || rsMag >= 0.3 || (gamepad.buttonsPressed?.size || 0) > 0);

    const prevRaw = this._lastRawMousePos;
    const rawMoved = prevRaw
      ? Math.hypot(rawMouse.x - prevRaw.x, rawMouse.y - prevRaw.y) > 2.5
      : false;
    // 排除右摇杆缩放改写 InputManager.mouse 的假位移；真实鼠标点击直接接管回鼠标模式
    const mouseTakeover = inputManager?.mouse?.clicked === true
      || (rawMoved && lsMag < 0.2 && rsMag < 0.2);

    const dtSec = this._padPointerLastNow
      ? Math.min(0.05, Math.max(0, (now - this._padPointerLastNow) / 1000))
      : 0.016;
    this._padPointerLastNow = now;

    if (padActiveInput && !mouseTakeover) {
      if (!this._padPointerActive) {
        this._padPointerActive = true;
        const panel = this._panelRect();
        const inside = rawMouse.x >= panel.x && rawMouse.x <= panel.x + panel.w
          && rawMouse.y >= panel.y && rawMouse.y <= panel.y + panel.h;
        this._padPointer.x = inside ? rawMouse.x : panel.x + panel.w / 2;
        this._padPointer.y = inside ? rawMouse.y : panel.y + panel.h / 2;
      }
      if (lsMag >= 0.15) {
        const panel = this._panelRect();
        const inset = 10;
        const minX = panel.x + inset;
        const maxX = panel.x + panel.w - inset;
        const minY = panel.y + inset;
        const maxY = panel.y + panel.h - inset;
        const speed = 740;
        this._padPointer.x = Math.min(maxX, Math.max(minX,
          this._padPointer.x + (Number(ls.x) || 0) * speed * dtSec));
        this._padPointer.y = Math.min(maxY, Math.max(minY,
          this._padPointer.y + (Number(ls.y) || 0) * speed * dtSec));
      }
    } else if (mouseTakeover) {
      this._padPointerActive = false;
    }

    this._activeMousePoint.x = this._padPointerActive ? this._padPointer.x : rawMouse.x;
    this._activeMousePoint.y = this._padPointerActive ? this._padPointer.y : rawMouse.y;

    if (this._boundCanvas?.style) {
      const desired = this._padPointerActive ? 'none' : this._savedCanvasCursor;
      if (this._boundCanvas.style.cursor !== desired) this._boundCanvas.style.cursor = desired;
    }
    this._lastRawMousePos = { x: rawMouse.x, y: rawMouse.y };
    return this._activeMousePoint;
  }

  /**
   * 手柄右摇杆缩放：上推（y<0）缩小、下推（y>0）放大。
   * 到放大上限后继续下推：第 1 次只弹提示，松开回中后再下推一次立即返回 ARPG；
   * 一直推着不放不切换（回中式二段确认，防模拟摇杆连续输入误跳）。
   */
  _handlePadStickZoom(gamepad, now) {
    if (!gamepad?.isConnected?.() || this._pinching) return false;
    const prevAt = this._padZoomLastNow || now;
    this._padZoomLastNow = now;
    const stick = gamepad.rightStick || gamepad.getAimVector?.() || null;
    if (!stick) return false;
    const x = Number(stick.x) || 0;
    const y = Number(stick.y) || 0;
    const magnitude = Math.hypot(x, y);
    if (magnitude < 0.25) {
      this._padStickReleased = true;
      return false;
    }
    // 以垂直推动为主才触发缩放（斜推偏左右不误触）
    if (Math.abs(y) < 0.4 || Math.abs(y) <= Math.abs(x)) return false;

    const dtSec = Math.min(0.05, Math.max(0.001, (now - prevAt) / 1000));
    const factor = Math.exp(y * 2.4 * dtSec);
    const limits = this._zoomLimits();
    const anchor = {
      x: this._viewport.left + this._viewport.width / 2,
      y: this._viewport.top + this._viewport.height / 2
    };

    if (factor > 1 && this._zoom >= limits.max - 1e-4) {
      if (this._returnZoomArmed === true && this._padStickReleased === true) {
        this._returnZoomArmed = false;
        this._padStickReleased = false;
        this.returnToActionRequested = true;
        this.close();
        return true;
      }
      if (this._returnZoomArmed !== true || now - (this._returnZoomArmedAt || 0) > CROSSHAIR_TOAST_MS) {
        this._returnZoomArmed = true;
        this._returnZoomArmedAt = now;
        this._padStickReleased = false;
        this._showMapToast('已到最大缩放，松开摇杆再下推一次返回 ARPG');
      }
      return true;
    }

    this._applyZoomStep(factor, anchor);
    return true;
  }

  _clampScroll() {
    const viewW = this._viewport.width;
    const viewH = this._viewport.height;
    const clampAxis = (value, content, view) => {
      if (content <= view) return (content - view) / 2;
      return Math.min(Math.max(0, value), content - view);
    };
    this._scrollX = clampAxis(this._scrollX, this._mapWidth, viewW);
    this._scrollY = clampAxis(this._scrollY, this._mapHeight, viewH);
  }

  _centerOnPlayer() {
    const player = this._playerWorldPosition();
    if (!player || this._mapWidth <= 0) return;
    this._centerOnWorldPoint(player.x, player.y);
  }

  _centerOnWorldPoint(worldX, worldY) {
    if (this._mapWidth <= 0) return;
    const map = this.worldToMap(worldX, worldY);
    this._scrollX = map.x - this._viewport.width / 2;
    this._scrollY = map.y - this._viewport.height / 2;
    this._clampScroll();
  }

  _playerWorldPosition() {
    const raw = this._providers.getPlayer?.();
    if (!raw) return null;
    const x = Number(raw.x);
    const y = Number(raw.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  _currentSceneId() {
    const raw = String(this._providers.getSceneId?.() || '');
    return raw.replace(/-C\d{2}$/, '');
  }

  _cityStates() {
    const states = this._providers.getCityStates?.();
    if (Array.isArray(states)) {
      return states.filter(state => state?.kind === 'city' || String(state?.id || '').startsWith('city.'));
    }
    return (this._providers.getProject?.()?.worldLocations || []).filter(entry => entry?.kind === 'city');
  }

  /** 城池 id 前缀 city.sNN_* → 场景 SNN 锚点中心（世界坐标）。 */
  _refreshCities() {
    this._cities = [];
    const index = this._providers.getWorldIndex?.();
    if (!index || typeof index.findScene !== 'function') return;
    for (const state of this._cityStates()) {
      const match = CITY_SCENE_PATTERN.exec(String(state?.id || ''));
      if (!match) continue;
      const sceneId = `S${match[1]}`;
      const anchor = index.findScene(sceneId);
      if (!anchor || !anchor.offset) continue;
      this._cities.push({
        id: state.id,
        name: state.name || sceneId,
        factionId: state.factionId || '',
        sceneId,
        x: anchor.offset.x + (anchor.worldWidth || 0) / 2,
        y: anchor.offset.y + (anchor.worldHeight || 0) / 2
      });
    }
  }

  /** 逻辑节点标记（worldLogic 优先；与城池状态按 ref.id 绑定）。 */
  _refreshLogicNodes() {
    this._logicNodes = [];
    const logic = this._providers.getWorldLogic?.();
    const nodes = Array.isArray(logic?.nodes) ? logic.nodes : [];
    if (nodes.length === 0) return;
    const locationStates = new Map(this._cityStates().map(state => [String(state?.id), state]));
    for (const node of nodes) {
      if (!node?.id || !node.position) continue;
      const x = Number(node.position.x);
      const y = Number(node.position.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const state = node.ref?.id != null ? locationStates.get(String(node.ref.id)) : null;
      this._logicNodes.push({
        id: String(node.id),
        kind: node.kind || 'junction',
        name: node.name || state?.name || String(node.id),
        factionId: state?.factionId || node.ownerFactionId || '',
        refId: node.ref?.id != null ? String(node.ref.id) : null,
        x,
        y
      });
    }
  }

  /** 军团标记（armyStates：position 由逻辑层/执行器权威维护）。 */
  _refreshArmies() {
    const raw = this._providers.getArmyStates?.();
    const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? Object.values(raw) : []);
    const fog = this._getFogSystem();
    const playerFactionId = this._providers.getPlayerFactionId?.() ?? null;
    this._armies = [];
    for (const state of list) {
      const x = Number(state?.position?.x ?? state?.x);
      const y = Number(state?.position?.y ?? state?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const roster = state.roster && typeof state.roster === 'object' ? state.roster : {};
      const morale = Number(state.morale);
      const marker = {
        id: String(state.id || state.armyId || ''),
        kind: 'army',
        name: state.name || String(state.id || ''),
        factionId: state.factionId || '',
        // 保留真实 x/y 供逻辑查找；情报快照坐标只存于只读 _fogView，绝不覆盖 x/y（防污染己方逻辑）
        x,
        y,
        route: state.route || null,
        order: state.order || null,
        commanderHeroId: state.commanderHeroId != null ? String(state.commanderHeroId) : null,
        morale: Number.isFinite(morale) ? morale : null,
        aliveCount: Array.isArray(roster.unitIds)
          ? roster.unitIds.length
          : Math.max(0, Math.floor(Number(roster.count ?? state.aliveCount) || 0)),
        deadCount: Array.isArray(roster.dead) ? roster.dead.length : 0,
        hiddenCount: Math.max(0, Math.floor(Number(state.scouting?.hiddenCount) || 0)),
        siege: state.siege && typeof state.siege === 'object' ? state.siege : null,
        _fogView: null
      };
      if (fog && typeof fog.getStrategicMarkerView === 'function') {
        marker._fogView = fog.getStrategicMarkerView(marker, playerFactionId);
      }
      this._armies.push(marker);
    }
    // 多选失效清理：已歼灭/合流的军团自动移出选择集（每次刷新后）
    if (this._selection && this._selection.size > 0) {
      const alive = new Set(this._armies.map(army => String(army.id)));
      for (const id of Array.from(this._selection)) {
        if (!alive.has(String(id))) this._selection.delete(id);
      }
      if (this._selection.size === 0) {
        this._selectionExpanded = false;
        this._pendingBatchOrder = null;
        this._deployMenuOpen = false;
      }
    }

    // 模块 C 开启时：非己方选中项一旦失去 live 情报自动解锁/清理并单次提示（防刷屏）
    if (fog) {
      const byId = new Map(this._armies.map(army => [String(army.id), army]));
      let lostLock = false;
      if (this._selection && this._selection.size > 0) {
        for (const id of Array.from(this._selection)) {
          const marker = byId.get(String(id));
          if (marker && !this._isOwnArmyMarker(marker) && marker._fogView?.mode !== 'live') {
            this._selection.delete(String(id));
            lostLock = true;
          }
        }
        if (lostLock) {
          this._selectionExpanded = false;
          this._pendingBatchOrder = null;
          this._deployMenuOpen = false;
        }
      }
      if (this._selected?.kind === 'army') {
        const refreshed = byId.get(String(this._selected.id)) || null;
        if (!refreshed) {
          this._selected = null;
          if (this._ring?.visible) this._ring.close();
        } else if (!this._isOwnArmyMarker(refreshed) && refreshed._fogView?.mode !== 'live') {
          this._selected = null;
          if (this._ring?.visible) this._ring.close();
          this._overlay = null;
          lostLock = true;
        } else {
          this._selected = refreshed;
        }
      }
      if (this._overlay) {
        const overlayArmy = byId.get(String(this._overlay.armyId)) || null;
        if (!overlayArmy) this._overlay = null;
        else if (!this._isOwnArmyMarker(overlayArmy) && overlayArmy._fogView?.mode === 'hidden') {
          this._overlay = null;
          lostLock = true;
        }
      }
      if (lostLock) this._showMapToast('目标脱离侦察，已丢失锁定');
    }
  }

  /** 建筑前 NPC 标记（解锁事实由数据源给出；面板只负责置灰与命中）。 */
  _refreshNpcs() {
    const raw = this._providers.getNpcMarkers?.();
    const list = Array.isArray(raw) ? raw : [];
    this._npcs = [];
    for (const marker of list) {
      const x = Number(marker?.x);
      const y = Number(marker?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      this._npcs.push({
        id: String(marker.id || `npc:${marker.npcId || ''}`),
        npcId: String(marker.npcId || ''),
        kind: 'npc',
        name: marker.name || String(marker.npcId || ''),
        title: marker.title || '',
        sceneId: marker.sceneId || '',
        unlocked: marker.unlocked === true,
        x,
        y
      });
    }
  }

  _markerScreen(marker) {    const map = this.worldToMap(marker.x, marker.y);
    return this.mapToScreen(map.x, map.y);
  }

  /** 命中标记：军团 > 建筑 NPC > 逻辑节点 > 旧城池推导（16px 命中半径，圆点 10px）。 */
  _markerAt(x, y) {
    // 鹰眼小地图/右侧抽屉/多选条覆盖区优先归它们处理，避免穿透点中底下标记
    if (this._minimapHitAt(x, y) || this._drawerHitAt(x, y) || this._selectionBarHitAt(x, y)) return null;
    const legacies = this._logicNodes.length === 0
      ? this._cities.map(city => ({ ...city, kind: 'city' }))
      : [];
    const candidates = [...this._armies, ...this._npcs, ...this._logicNodes, ...legacies];
    return findMarker(candidates, marker => this._markerScreen(marker), x, y, MARKER_HIT_RADIUS, {
      canHit: marker => this._isMarkerFogClickable(marker)
    });
  }

  /** 已探明矿图标低优先级命中（屏幕半径 ≥12px，不随地图缩放缩没）。 */
  _resourceMarkerAt(x, y) {
    if (this._minimapHitAt(x, y) || this._drawerHitAt(x, y) || this._selectionBarHitAt(x, y)) return null;
    const markers = this._providers.getResourceMapMarkers?.();
    if (!Array.isArray(markers) || markers.length === 0) return null;
    const radius = 14;
    let best = null;
    let bestDist = radius;
    for (const marker of markers) {
      if (!marker || !Number.isFinite(marker.x) || !Number.isFinite(marker.y)) continue;
      const screen = this._markerScreen(marker);
      if (!this._inViewport(screen.x, screen.y, 20)) continue;
      const dist = Math.hypot(screen.x - x, screen.y - y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = marker;
      }
    }
    return best;
  }

  /**
   * 标记点击：处于「待选目标」时把本次点击作为目标消费（move/attack），
   * 否则正常打开指令环。目标坐标只取自标记，不做任何通行/可达判定。
   */
  _handleMarkerClick(marker) {
    if (!marker || !this._isMarkerFogClickable(marker)) return;
    // 建筑 NPC：不打开指令环，直接交给宿主打开同一套对话（未解锁由宿主给提示）。
    if (marker?.kind === 'npc') {
      this._ring.close();
      this._selected = null;
      this._overlay = null;
      this.onNpcSelect?.(marker);
      return;
    }
    // 面板外入口（G 军团面板「出征→攻击/攻城/围城/劫掠」）待选目标：点中标记即下达
    const awaitTarget = this._awaitTargetOrder;
    if (awaitTarget) {
      if (!this._canTargetMarkerForOrder(awaitTarget.order, marker)) {
        this._showMapToast(awaitTarget.order === 'attack'
          ? '目标脱离侦察或未探索，无法锁定攻击'
          : '目标已不可作为该指令锁定点');
        return;
      }
      this._awaitTargetOrder = null;
      this._ring.close();
      this._selected = null;
      const issuing = this._armies.find(army => String(army.id) === String(awaitTarget.unitId))
        || { id: awaitTarget.unitId, kind: 'army', x: marker.x, y: marker.y };
      this.onCommand?.({
        marker: issuing,
        tab: 'orders',
        key: awaitTarget.order,
        target: { x: marker.x, y: marker.y, nodeId: marker.id || null },
        targetMarker: marker
      });
      return;
    }
    // 多选批量军令待选目标：点中标记即向所选军团逐条下达（共享目标允许）
    const pendingBatch = this._pendingBatchOrder;
    if (pendingBatch) {
      if (!this._canTargetMarkerForOrder(pendingBatch.key, marker)) {
        this._showMapToast(pendingBatch.key === 'attack'
          ? '目标脱离侦察或未探索，无法锁定攻击'
          : '目标已不可作为该指令锁定点');
        return;
      }
      this._pendingBatchOrder = null;
      this._issueBatchCommand(pendingBatch.key, {
        target: { x: marker.x, y: marker.y, nodeId: marker.id || null },
        targetMarker: marker,
        label: pendingBatch.label
      });
      return;
    }
    const pending = this._pendingOrder;
    if (pending) {
      if (!this._canTargetMarkerForOrder(pending.key, marker)) {
        this._showMapToast(pending.key === 'attack'
          ? '目标脱离侦察或未探索，无法锁定攻击'
          : '目标已不可作为该指令锁定点');
        return;
      }
      this._pendingOrder = null;
      this.onCommand?.({
        marker: pending.marker,
        tab: 'orders',
        key: pending.key,
        target: { x: marker.x, y: marker.y, nodeId: marker.id || null },
        targetMarker: marker
      });
      return;
    }
    // 军团旗：与城池同款指令环（2026-12-05 用户裁定「点击兵团要能进行军团操作，与城池类似」）；
    // 围城军团保留详情浮层（围城期指令锁定，战报与亲自介入按钮仍在浮层）。
    if (marker?.kind === 'army') {
      this._activateArmyMarker(marker);
      return;
    }
    this._selectMarker(marker);
  }

  /** 军团旗激活动作：多选切换 / 围城详情浮层 / 普通指令环（指针点击与外部跳转共用）。 */
  _activateArmyMarker(marker, { allowMultiSelect = true } = {}) {
    if (!marker) return false;
    // 已有多选或按住 Shift 时点击军团旗 = 追加/取消（外部程序化跳转不进入多选）
    if (allowMultiSelect && (this._selection.size > 0 || this._shiftHeld)) {
      this._toggleArmySelection(marker.id);
      return true;
    }
    if (marker.siege) {
      this._openArmyOverlay(marker);
      return true;
    }
    this._selectMarker(marker);
    return true;
  }

  _selectMarker(marker) {
    this._overlay = null;
    this._crosshair = null;
    this._selected = marker;
    const screen = this._markerScreen(marker);
    this._ring.open({ x: screen.x, y: screen.y, markerId: marker.id, tabs: this._ringTabs() });
    this.onSelect?.(marker);
  }

  /**
   * 指令环页签（由军令目录派生）：
   * 指令页 = 出征（二级五项）/ 驻守；部署页 = 前/中/后。
   * 运输、伏兵、扎营不在大地图环列出（目录 `mapRing:false`）：运输在营地调度页，伏兵归场景战术，扎营走场景正式选址。
   */
  _ringTabs() {
    return this._filterAttackMenuItems(buildWorldMapRingTabs(), this._selected);
  }

  /** 出征二级环页签（默认项=行军，列首位；由军令目录派生）。 */
  _expeditionTabs() {
    return this._filterAttackMenuItems(buildWorldMapExpeditionTabs(), this._selected);
  }

  /**
   * 模块 C 菜单项生成过滤：当当前选中对象本身不可作为 `attack` 目标（如残影/未探索）时，
   * 指令环页签内不生成 `attack` 项；对己方与已探索固定城池不裁剪。
   */
  _filterAttackMenuItems(tabs, targetMarker) {
    const fog = this._getFogSystem();
    if (!fog || !Array.isArray(tabs) || !targetMarker || this._isAttackOrderTargetAllowed(targetMarker)) {
      return tabs;
    }
    return tabs.map(tab => {
      if (!tab || !Array.isArray(tab.items) || !tab.items.some(item => item?.key === 'attack')) return tab;
      return { ...tab, items: tab.items.filter(item => item?.key !== 'attack') };
    });
  }

  /** 外部下令人口（行军/攻击/军团调度）共用前置：保证地图已打开且清掉上一次未完成的点选态。 */
  _prepareExternalOrder() {
    if (!this.visible) this.open();
    this._ring.close();
    this._selected = null;
    this._pendingOrder = null;
    this._awaitTargetOrder = null;
    this._crosshair = null;
    this._marchDrag = null;
    this._overlay = null;
  }

  /** 地图视口居中到指定军团标记（地图渲染宽度就绪时换算滚动）。 */
  _focusMarkerOnMap(marker) {
    if (!marker) return;
    if (this._mapWidth > 0) {
      const map = this.worldToMap(marker.x, marker.y);
      this._scrollX = map.x - this._viewport.width / 2;
      this._scrollY = map.y - this._viewport.height / 2;
      this._clampScroll();
    }
  }

  /** 外部程序化打开指定军团指令环（围城中自动进入围城覆盖层；供大旗「军团调度 → 地图军令」）。 */
  openArmyRing(unitId) {
    this._prepareExternalOrder();
    this._refreshArmies();
    const marker = (this._armies || []).find(army => String(army.id) === String(unitId || '')) || null;
    if (!marker || !this._isMarkerFogClickable(marker)) {
      if (this.visible) this._centerOnPlayer();
      return { ok: false, code: 'armyMarkerNotFound' };
    }
    this._focusMarkerOnMap(marker);
    this._activateArmyMarker(marker, { allowMultiSelect: false });
    return { ok: true, mode: marker.siege ? 'siegeOverlay' : 'ring' };
  }

  /** 外部直接进入指定军团的移动十字选点（供军团面板「出征 → 行军」，不在场景里等右键）。 */
  beginMoveOrder({ unitId = null, label = '行军' } = {}) {
    if (!unitId) return { ok: false, code: 'unitIdRequired' };
    this._prepareExternalOrder();
    this._refreshArmies();
    const marker = (this._armies || []).find(army => String(army.id) === String(unitId)) || null;
    if (!marker) return { ok: false, code: 'armyMarkerNotFound', label };
    this._focusMarkerOnMap(marker);
    this._selected = marker;
    this._beginMoveCrosshair(marker);
    this._ring.close();
    return { ok: true, targetRequired: true };
  }

  /** 从军团面板/外部进入目标点选令（下一次点标记即下达）：{unitId, order, label}。 */
  beginTargetOrder({ unitId = null, order = null, label = '' } = {}) {
    if (!unitId || !order) return false;
    this._prepareExternalOrder();
    this._awaitTargetOrder = { unitId: String(unitId), order: String(order), label: String(label || order) };
    this._refreshLogicNodes();
    this._refreshCities();
    this._refreshArmies();
    if (this.visible) this._centerOnPlayer();
    return true;
  }

  /** 手柄 LB/RB 切军团：轮换选中军团旗并打开其指令环。 */
  _cycleArmyMarker(direction = 1) {
    if (!Array.isArray(this._armies) || this._armies.length === 0) return false;
    const fog = this._getFogSystem();
    const pool = fog ? this._armies.filter(army => this._isMarkerFogClickable(army)) : this._armies;
    if (pool.length === 0) return false;
    const currentIndex = this._selected?.kind === 'army'
      ? pool.findIndex(army => String(army.id) === String(this._selected.id))
      : -1;
    let nextIndex;
    if (currentIndex < 0) nextIndex = direction > 0 ? 0 : pool.length - 1;
    else nextIndex = (currentIndex + direction + pool.length) % pool.length;
    const marker = pool[nextIndex];
    if (!marker) return false;
    this._focusMarkerOnMap(marker);
    this._selectMarker(marker);
    return true;
  }

  /** 出征二级页「不选子项直接关闭」= 默认行军（十字选点）。 */
  _defaultExpeditionOrder() {
    if (this._selected?.kind === 'army') {
      this._beginMoveCrosshair(this._selected);
      return true;
    }
    return false;
  }

  _handleRingHit(hit) {
    const action = resolveRingHitAction(hit, {
      activeTab: this._ring.activeTab,
      hasSelected: Boolean(this._selected)
    });
    if (!action) return;
    if (action.type === 'tab') {
      this._ring.setActiveTab(action.key);
      return;
    }
    if (action.type === 'close') {
      const defaulted = action.defaultExpedition && this._defaultExpeditionOrder();
      this._ring.close();
      this._selected = null;
      return defaulted;
    }
    // 一级「出征」：切入二级军令环（行军/攻击/攻城/围城/劫掠）
    if (action.type === 'expeditionTab') {
      this._ring.setTabs(this._expeditionTabs(), 'expedition');
      return;
    }
    // 行军/勘探：进入十字选点（确认才走权威命令链）
    if (action.type === 'crosshairOrder') {
      this._beginMoveCrosshair(this._selected, action.key || 'move');
      this._ring.close();
      return;
    }
    // 攻击/攻城/围城/劫掠：需要目标地点——收起指令环进入一次点选（下一次点标记即目标）
    if (action.type === 'markerTarget') {
      if (action.key === 'attack' && this._selected && !this._isAttackOrderTargetAllowed(this._selected)) {
        this._showMapToast('目标当前不可作为攻击目标（非实时侦察或残影）');
        return;
      }
      this._pendingOrder = { marker: this._selected, key: action.key };
      this._ring.close();
      return;
    }
    // 未选中军团时点击「勘探」：给明确引导，不落空 marker 命令
    if (action.tab === 'orders' && action.key === 'survey' && !this._selected) {
      this._ring.close();
      this._showMapToast('请先点选己方军团旗后下令勘探（或在军团面板「营地」页选择主角亲往）。');
      return false;
    }
    // 一级军令 / 出征无需地图目标的子项 / 部署
    const payload = { marker: this._selected, tab: action.tab, key: action.key, ...(action.key === 'survey' ? { intent: 'army.survey' } : {}) };
    // 指令下达后自动收起（选择是瞬态的，不存在滞留指挥模式）。
    this._ring.close();
    this._selected = null;
    this._previewDirty = true;
    if (action.tab !== 'orders') {
      this.onCommand?.(payload);
      return;
    }
    const result = this.onCommand?.(payload);
    this._toastOrderResult(result);
  }

  /** 指令下达失败时在地图内浮条提示（成功静默）。 */
  _toastOrderResult(result) {
    Promise.resolve(result).then(res => {
      const failure = this._extractOrderFailure(res);
      if (failure) this._showMapToast(this._moveOrderErrorText(failure));
    }).catch(() => this._showMapToast('指令无法执行'));
  }

  // ─── 移动命令十字选点（2026-12-06）────────────────────────
  //
  // 指令环点「移动」后进入选点模式：十字标识可移到地图任意位置——
  // - 鼠标：标识跟随光标，右键点击确认；
  // - 手柄：左摇杆推移标识，A 确认，B 取消；
  // - 触屏（安卓）：直接点位置确认（拖动仍是平移地图）。
  // 确认时才走权威命令链（unit.order）：节点吸附/不可达由领域层判定，拒绝在此提示。

  /** 进入十字选点：标识落在军团旗当前位置。 */
  _beginMoveCrosshair(marker, orderKey = 'move') {
    const x = Number(marker?.x);
    const y = Number(marker?.y);
    this._crosshair = {
      marker,
      orderKey: String(orderKey || 'move'),
      world: {
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0
      },
      scheme: 'mouse',
      lastMoveAt: this._now()
    };
  }

  /** 取消选点（B 键 / 指令环重开 / 面板关闭时）。 */
  _cancelMoveCrosshair() {
    this._crosshair = null;
  }

  /** 屏幕坐标 → 世界坐标（未就绪返回 null）。 */
  _screenToWorld(x, y) {
    if (!(this._pxPerWorld > 0)) return null;
    const bounds = this._regionBounds();
    return {
      x: (x - this._viewport.left + this._scrollX) / this._pxPerWorld + bounds.left,
      y: (y - this._viewport.top + this._scrollY) / this._pxPerWorld + bounds.top
    };
  }

  /** 世界坐标夹到 region 包围盒内。 */
  _clampWorld(point) {
    const bounds = this._regionBounds();
    const width = Number(bounds.width) || 0;
    const height = Number(bounds.height) || 0;
    return {
      x: Math.min(Math.max(Number(point?.x) || 0, bounds.left), bounds.left + width),
      y: Math.min(Math.max(Number(point?.y) || 0, bounds.top), bounds.top + height)
    };
  }

  /**
   * 选点模式输入处理。返回 true 表示本帧已被选点逻辑消费（调用方直接结束）；
   * 返回 false = 继续走通用流程（触摸拖动平移地图等）。
   */
  _handleCrosshairInput({ inputManager, gamepad, mouse, mouseState, down, now }) {
    const crosshair = this._crosshair;
    if (!crosshair) return false;
    const dt = Math.min(0.05, Math.max(0, (now - crosshair.lastMoveAt) / 1000));
    crosshair.lastMoveAt = now;
    let consumed = false;

    // 手柄：左摇杆推移标识（屏幕像素速度 → 世界坐标）；A 确认 / B 取消
    if (gamepad?.isConnected?.()) {
      const stick = gamepad.getMoveVector?.() || { x: 0, y: 0, magnitude: 0 };
      if (stick.magnitude > CROSSHAIR_STICK_DEADZONE) {
        crosshair.scheme = 'pad';
        const map = this.worldToMap(crosshair.world.x, crosshair.world.y);
        const screen = this.mapToScreen(map.x, map.y);
        const world = this._screenToWorld(
          screen.x + stick.x * CROSSHAIR_PAD_SPEED * dt,
          screen.y + stick.y * CROSSHAIR_PAD_SPEED * dt
        );
        if (world) crosshair.world = this._clampWorld(world);
        consumed = true;
      }
      if (gamepad.isButtonPressed?.(PadButton.A) === true) {
        this._confirmMoveCrosshair();
        return true;
      }
      if (gamepad.isButtonPressed?.(PadButton.B) === true) {
        this._cancelMoveCrosshair();
        return true;
      }
    }

    // 鼠标：标识跟随光标（触摸态不跟随——触屏走点选确认）
    if (mouseState?.isTouch !== true && this._inViewport(mouse.x, mouse.y)) {
      const world = this._screenToWorld(mouse.x, mouse.y);
      if (world) {
        crosshair.scheme = 'mouse';
        crosshair.world = this._clampWorld(world);
      }
    }

    // 鼠标右键点击沿 = 确认（与快速点击同款判定：松开帧的 clicked 沿）
    if (mouseState?.clicked === true && mouseState?.clickedButton === 2
      && !down && !this._wasMouseDown) {
      this._confirmMoveCrosshair();
      return true;
    }

    // 摇杆推帧已消费本帧输入（不进入拖拽/惯性）
    return consumed;
  }

  /** 确认移动/勘探选点：目标世界坐标走权威命令链；拒绝在地图内浮条提示。 */
  _confirmMoveCrosshair() {
    const crosshair = this._crosshair;
    if (!crosshair) return;
    this._crosshair = null;
    const marker = crosshair.marker;
    this._selected = null;
    const orderKey = crosshair.orderKey || 'move';
    const isSurvey = orderKey === 'survey';
    const result = this.onCommand?.({
      marker,
      tab: 'orders',
      key: orderKey,
      ...(isSurvey ? { intent: 'army.survey' } : {}),
      target: isSurvey
        ? { domain: 'mapPoint', x: crosshair.world.x, y: crosshair.world.y }
        : { x: crosshair.world.x, y: crosshair.world.y }
    });
    Promise.resolve(result).then(res => {
      const failure = this._extractOrderFailure(res);
      if (failure) this._showMapToast(this._moveOrderErrorText(failure));
    }).catch(() => {
      this._showMapToast('指令无法执行');
    });
  }

  /** 从命令结果提取失败信息（兼容顶层 / value 包裹两种形态）。 */
  _extractOrderFailure(res) {
    if (res?.ok === false) return res;
    if (res?.value?.ok === false) return res.value;
    return null;
  }

  /** 拒绝码 → 中文提示（提示表单一来源在 ArmyCommandCatalog，与 ArmyOrderSystem.issueOrder 的 code 对应）。 */
  _moveOrderErrorText(failure) {
    return failure?.hint || failure?.codeMessage || failure?.message || describeArmyOrderFailure(failure?.code);
  }

  /** 地图内提示浮条（底部居中，自动消退）。 */
  _showMapToast(text) {
    this._mapToast = { text: String(text || ''), until: this._now() + CROSSHAIR_TOAST_MS };
  }

  /** 十字标识与提示浮条绘制（盖在地图与图例之上）。 */
  _renderMoveCrosshair(ctx) { this.renderer._renderMoveCrosshair(ctx); }

  /** 视口底部居中的提示条（toast 复用；warn 色 = 红调）。 */
  _drawMapHint(ctx, text, bgColor = 'rgba(20, 16, 12, 0.82)') {
    if (!text) return;
    const view = this._viewport;
    const bottom = view.top + view.height;
    ctx.save();
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    const width = ctx.measureText(text).width + 20;
    const x = view.left + Math.max(0, (view.width - width) / 2);
    const y = bottom - 30;
    ctx.fillStyle = bgColor;
    this._roundRect(ctx, x, y, width, 22, 5);
    ctx.fill();
    ctx.fillStyle = '#ffe9c2';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + width / 2, y + 11.5);
    ctx.restore();
  }

  // ─── 军团详情浮层（大地图内绘制，非场景模态）────────────────

  /** 军团摘要（getArmySummary 提供器，250ms TTL 防每帧重算；单次失败降级 null）。 */
  _armySummaryFor(armyId) {
    const provider = this._providers.getArmySummary;
    if (typeof provider !== 'function' || !armyId) return null;
    const now = this._now();
    if (!this._summaryCache || now - this._summaryCacheAt > ARMY_SUMMARY_TTL_MS) {
      this._summaryCache = new Map();
      this._summaryCacheAt = now;
    }
    const key = String(armyId);
    if (!this._summaryCache.has(key)) {
      let summary = null;
      try {
        summary = provider(key) || null;
      } catch {
        summary = null;
      }
      this._summaryCache.set(key, summary);
    }
    return this._summaryCache.get(key);
  }

  _openArmyOverlay(marker) {
    this._overlay = { armyId: String(marker?.id || '') };
    this._ring.close();
    this._selected = null;
    this._pendingOrder = null;
  }

  /** 浮层固定落在视口左上角（小视口夹边）。 */
  _overlayRect() {
    const view = this._viewport;
    return {
      x: view.left + 12,
      y: view.top + 12,
      w: Math.min(OVERLAY_WIDTH, Math.max(180, view.width - 24)),
      h: Math.min(OVERLAY_HEIGHT, Math.max(140, view.height - 24))
    };
  }

  /** 浮层命中：返回按钮类型或 'body'（体区点击消费不穿透）；不在浮层内返回 null。 */
  _overlayHitAt(x, y) {
    if (!this._overlay) return null;
    return hitOverlay(this._overlayRect(), this._overlayRects, x, y);
  }

  _handleOverlayHit(hit) {
    if (hit?.type === 'siegeIntervene') {
      this._providers.onSiegeIntervene?.({ unitId: hit.unitId || this._overlay?.armyId });
      this._overlay = null;
      return;
    }
    if (hit?.type === 'order') {
      const marker = this._armies.find(entry => entry.id === this._overlay?.armyId) || null;
      this._overlay = null;
      if (marker) this._selectMarker(marker);
      return;
    }
    if (hit?.type === 'close') this._overlay = null;
    // body：吞掉点击，不穿透到地图标记
  }

  /** 军团指令描述：类型名 + 目的地节点名 + 行军剩余段。 */
  _armyOrderText(army) {
    const order = army?.order;
    if (!order) return '待命';
    const definitions = this._providers.getOrderDefinitions?.();
    const definition = Array.isArray(definitions)
      ? definitions.find(entry => entry && String(entry.key) === String(order.type))
      : null;
    const catalogDefinition = getArmyCommandDefinition(order.type);
    const label = definition?.label
      ? String(definition.label)
      : getArmyCommandLabel(order.type, String(order.type || '指令'));
    let text = label;
    const destination = this._orderDestinationName(order);
    if (destination) text += ` → ${destination}`;
    const executor = String(definition?.executor ?? catalogDefinition?.executor ?? '');
    const isMarch = String(order.type) === 'move' || String(order.type) === 'attack' || executor === 'march';
    if (order.pendingEncounter) text += ' · 遭遇待决';
    else if (army.siege) text += ' · 围城中';
    else if (order.state === 'executing' && isMarch) {
      const route = army.route;
      const remaining = route && Array.isArray(route.nodeIds) && Number.isFinite(Number(route.index))
        ? Math.max(0, route.nodeIds.length - Math.floor(Number(route.index)))
        : null;
      text += remaining != null && remaining > 0 ? ` · 余 ${remaining} 段` : ' · 行军中';
    }
    return text;
  }

  _orderDestinationName(order) {
    const target = order?.target;
    if (!target || typeof target !== 'object') return '';
    if (target.nodeId != null) {
      const node = this._logicNodes.find(entry => entry.id === String(target.nodeId));
      return node?.name || String(target.nodeId);
    }
    if (Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.y))) return '坐标目标';
    return '';
  }

  /** 军团详情浮层：主将/兵力构成/指令/粮道/姿态士气 + 下达指令入口。 */
  _renderArmyOverlay(ctx) { this.renderer._renderArmyOverlay(ctx); }

  // ─── 内部：渲染 ─────────────────────────────────────────

  _panelRect() {
    // 全屏模态：面板铺满整个覆盖层（M 键大地图窗口保持全屏）。
    return { x: this.x, y: this.y, w: this.width, h: this.height };
  }

  _buttonRects() {
    const panel = this._panelRect();
    const top = panel.y + 14;
    const size = 26;
    return {
      close: { x: panel.x + panel.w - PAD - size, y: top, w: size, h: size, label: '×' },
      recenter: { x: panel.x + panel.w - PAD - size * 2 - 8, y: top, w: size, h: size, label: '回' },
      zoomIn: { x: panel.x + panel.w - PAD - size * 3 - 16, y: top, w: size, h: size, label: '＋' },
      zoomOut: { x: panel.x + panel.w - PAD - size * 4 - 24, y: top, w: size, h: size, label: '－' },
      grid: { x: panel.x + panel.w - PAD - size * 5 - 32, y: top, w: size, h: size, label: '格' },
      all: { x: panel.x + panel.w - PAD - size * 6 - 40, y: top, w: size, h: size, label: '全' }
    };
  }

  _buttonAt(x, y) {
    return hitButtonRects(this._buttonRects(), x, y);
  }

  /** 右上角资源栏命中判定：命中返回资源 key（food/copper/merit/reserve），否则 null。 */
  _mapResourceAt(x, y) {
    const rects = this._mapResourceRects;
    if (!Array.isArray(rects) || rects.length === 0) return null;
    for (let i = 0; i < rects.length; i += 1) {
      const r = rects[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.key;
    }
    return null;
  }

  /** 点击资源项切换说明浮窗固定态（再次点击同一项取消固定）。 */
  _toggleMapResourcePinned(key) {
    if (!key) {
      this._mapResourcePinnedKey = null;
      return;
    }
    this._mapResourcePinnedKey = this._mapResourcePinnedKey === key ? null : key;
  }

  _renderButtons(ctx, panel) { this.renderer._renderButtons(ctx, panel); }

  _renderMap(ctx) { this.renderer._renderMap(ctx); }

  /** 每帧向逻辑层取派生投影（逻辑层按 revision 缓存，面板不做任何通行判定）。 */
  _refreshPreview() {
    this._previewDirty = false;
    const preview = this._providers.getRoutePreview?.(this._region());
    this._preview = preview && typeof preview === 'object' ? preview : null;
  }

  /**
   * 通行关系表达：只画编辑器配置的路径边线（worldLogic 边的只读投影），
   * 格子底色着色已移除——大地图保持整体图观感，通行状态由配置线条表达。
   * 路面类型着色（map-scene-mapping-design.md §2.3）：可通行（passable）时按
   * roadType 用现实地图式示意色；异常状态（敌情/封路/地形）优先警示色。
   */
  _renderPassability(ctx) { this.renderer._renderPassability(ctx); }

  /** 行军路线虚线 + 终点圈。 */
  _renderArmyRoutes(ctx) { this.renderer._renderArmyRoutes(ctx); }

  /**
   * 粮道线（粮道二期 B）：军团 → 补给点路径按三态着色——
   * open 实线绿 / threatened 虚线黄 / cut 红虚线（路径被断）或军团红环（无路径）。
   * 数据全部来自 getArmySummary 摘要（supplyLane.status + supplyPathNodes），面板哑渲染。
   */
  _renderSupplyLanes(ctx) { this.renderer._renderSupplyLanes(ctx); }

  /** 军团旗子（位置来自 armyStates，已由逻辑层权威维护）+ 兵力数字 + 状态角标。 */
  _renderArmyFlags(ctx) { this.renderer._renderArmyFlags(ctx); }

  /** 四类逻辑标记：城 / 关 / 桥 / 渡（另有岔路、营寨、粮仓、粮田）。 */
  _renderLogicMarkers(ctx) { this.renderer._renderLogicMarkers(ctx); }

  /** 建筑 NPC 标记：已解锁实心可点，未解锁置灰（点击由宿主给「先到实地」提示）。 */
  _renderNpcMarkers(ctx) { this.renderer._renderNpcMarkers(ctx); }

  /** 拖旗行军预览（模块 15 · M15-4）：从军团旗到目标的虚线 + 落点环。 */
  _renderMarchDrag(ctx) { this.renderer._renderMarchDrag(ctx); }

  _renderCommandRing(ctx) { this.renderer._renderCommandRing(ctx); }

  // ─── 四选确认框（4C）──────────────────────────────────────

  /**
   * 遭遇确认框（撞见时弹，不是判定后直接结算）。
   * 纯展示 + 命中表：后果说明与置灰只读 `encounter.available`，不做任何结算。
   */
  _renderEncounter(ctx, panel) { this.renderer._renderEncounter(ctx, panel); }

  _encounterAt(x, y) {
    return hitEncounter(this._encounterRects, x, y);
  }

  _handleEncounterHit(choice) {
    const encounter = this._providers.getPendingEncounter?.() || null;
    if (!encounter || !this.onEncounterDecide) return;
    this.onEncounterDecide({
      unitId: encounter.unitId,
      encounterId: encounter.id,
      choice
    });
  }

  // ─── 鹰眼小地图 / 缩放定位（P1） ─────────────────────────

  /** 鹰眼小地图矩形（展开 196×120；折叠后 32×32 小钮）；抽屉打开时左移避让。 */
  _minimapRect() {
    const view = this._viewport;
    const drawer = this._activeDrawer ? this._drawerRect() : null;
    const right = drawer
      ? drawer.x - DRAWER_MINIMAP_GAP
      : view.left + view.width - MINIMAP_MARGIN;
    const w = this._minimapCollapsed ? MINIMAP_COLLAPSED_SIZE : MINIMAP_WIDTH;
    const h = this._minimapCollapsed ? MINIMAP_COLLAPSED_SIZE : MINIMAP_HEIGHT;
    const x = Math.max(view.left + 8, right - w);
    return {
      x,
      y: view.top + view.height - MINIMAP_BOTTOM_GAP - h,
      w,
      h
    };
  }

  /** 小地图右上角折叠/展开钮矩形（折叠时整个小钮即热区）。 */
  _minimapToggleRect() {
    const rect = this._minimapRect();
    if (this._minimapCollapsed) return rect;
    return {
      x: rect.x + rect.w - 6 - MINIMAP_BUTTON_SIZE,
      y: rect.y + 6,
      w: MINIMAP_BUTTON_SIZE,
      h: MINIMAP_BUTTON_SIZE
    };
  }

  /** 小地图命中：'toggle' 折叠钮 | 'body' 小地图本体 | null。 */
  _minimapHitAt(x, y) {
    if (!this.visible) return null;
    return hitMinimap(this._minimapRect(), this._minimapToggleRect(), this._minimapCollapsed === true, x, y);
  }

  /** 小地图坐标 → 把大地图视野中心移到对应全图位置（按住拖动时连续调用实现平移）。 */
  _panFromMinimap(x, y) {
    if (this._minimapCollapsed || !(this._mapWidth > 0) || !(this._mapHeight > 0)) return;
    const rect = this._minimapRect();
    const nx = Math.max(0, Math.min(1, (x - rect.x) / Math.max(1, rect.w)));
    const ny = Math.max(0, Math.min(1, (y - rect.y) / Math.max(1, rect.h)));
    this._stopInertia();
    this._dragSamples = [];
    this._scrollX = nx * this._mapWidth - this._viewport.width / 2;
    this._scrollY = ny * this._mapHeight - this._viewport.height / 2;
    this._clampScroll();
  }

  /** 当前可视面积占全图比例（0~1，用于「视野 25%」）。 */
  _visibleAreaRatio() {
    if (!(this._mapWidth > 0) || !(this._mapHeight > 0)) return 1;
    const rw = Math.min(1, this._viewport.width / this._mapWidth);
    const rh = Math.min(1, this._viewport.height / this._mapHeight);
    return Math.max(0.01, Math.min(1, rw * rh));
  }

  /** 「全」按钮：缩放到整图适配并居中（一步看全图）。 */
  _fitAllMap() {
    this._stopInertia();
    this._dragSamples = [];
    const limits = this._zoomLimits();
    if (Math.abs(this._zoom - limits.min) > 0.0001) this._setZoom(limits.min);
    this._scrollX = (this._mapWidth - this._viewport.width) / 2;
    this._scrollY = (this._mapHeight - this._viewport.height) / 2;
    this._clampScroll();
  }

  /** 顶栏缩放胶囊：`缩放 100% · 视野 45%`（放在「全」按钮左侧）。 */
  _renderZoomBadge(ctx, panel) { this.renderer._renderZoomBadge(ctx, panel); }

  /** 位置标签（视口左上）：最近地标名 + 视野占比。 */
  _renderLocationBadge(ctx) { this.renderer._renderLocationBadge(ctx); }

  /** 右下鹰眼小地图：全图缩略 + 据点/军团/玩家点位 + 金色视野框 + 折叠钮。 */
  _renderMinimap(ctx) { this.renderer._renderMinimap(ctx); }

  // ─── 底部功能栏 / 右侧抽屉（P1 战役层入口） ─────────────

  _bottomBarRect() {
    const panel = this._panelRect();
    return { x: panel.x, y: panel.y + panel.h - BOTTOM_BAR_H, w: panel.w, h: BOTTOM_BAR_H };
  }

  _barButtonRects() {
    const bar = this._bottomBarRect();
    const panel = this._panelRect();
    const ratio = Math.min(1, panel.h / 720);
    const size = Math.max(48, Math.round(BAR_BUTTON_SIZE * ratio));
    const gap = Math.max(8, Math.round(BAR_BUTTON_GAP * ratio));
    const y = bar.y + Math.max(0, Math.round((bar.h - size) / 2));
    return BAR_ITEMS.map((item, index) => ({
      ...item,
      x: bar.x + PAD + index * (size + gap),
      y,
      w: size,
      h: size
    }));
  }

  /** 底栏命中：按钮（禁用返回 bar 吞掉点击，不响应）/ 底栏空白 / null。 */
  _barHitAt(x, y) {
    if (!this.visible) return null;
    return hitBar(this._barButtonRects(), this._bottomBarRect(), x, y);
  }

  /** 右侧抽屉矩形（覆盖式浮层，不压缩地图视口）。 */
  _drawerRect() {
    const view = this._viewport;
    const w = Math.min(DRAWER_W, Math.max(220, view.width - PAD * 2));
    return {
      x: view.left + view.width - w,
      y: view.top + 8,
      w,
      h: Math.max(180, view.height - 16)
    };
  }

  /** 宿主军团面板（ARPG 层 LegionPanel 实例）；缺失时返回 null 走占位空态。 */
  _hostedLegionPanel() {
    try {
      const panel = this._providers.getLegionPanel?.() || null;
      return panel && typeof panel.renderHosted === 'function'
        && typeof panel.handleMouseClick === 'function' ? panel : null;
    } catch {
      return null;
    }
  }

  _drawerHitAt(x, y) {
    if (!this.visible || !this._activeDrawer) return null;
    // 军团抽屉：全部交互转发给嵌入的 ARPG 军团面板（命中表由它渲染时维护）
    const hosted = this._activeDrawer === 'army' && Boolean(this._hostedLegionPanel());
    return hitDrawer(this._drawerRect(), this._drawerRects, x, y, { hosted });
  }

  _toggleDrawer(key) {
    const item = BAR_ITEMS.find(entry => entry.key === key);
    if (!item || item.disabled) return false;
    if (this._activeDrawer === key) {
      this._activeDrawer = null;
      this._drawerRects = [];
      return false;
    }
    this._activeDrawer = key;
    this._drawerRects = [];
    this._drawerScrollTop = 0;
    this._drawerMaxScroll = 0;
    this._siteSelectedId = null;
    if (key === 'army') this._hostedLegionPanel()?.resetHostedScroll?.();
    this._ring.close();
    this._overlay = null;
    this._pendingOrder = null;
    return true;
  }

  /** 抽屉内可点区域动作分发（按钮/行/关闭/快捷面板/嵌入军团面板）。 */
  _handleDrawerHit(hit) {
    if (hit?.type === 'hostedArmy') {
      const panel = this._hostedLegionPanel();
      if (!panel) return;
      // 嵌入面板自绘标题栏关闭钮：命中时关闭大地图抽屉（不改 ARPG 面板可见态）
      const closeRect = typeof panel._closeButtonRect === 'function' ? panel._closeButtonRect() : null;
      if (closeRect
        && hit.x >= closeRect.x && hit.x <= closeRect.x + closeRect.width
        && hit.y >= closeRect.y && hit.y <= closeRect.y + closeRect.height) {
        this._activeDrawer = null;
        this._drawerRects = [];
        return;
      }
      const prevVisible = panel.visible === true;
      const handbookBefore = panel._handbookOpen === true;
      panel.visible = true;
      try {
        panel.handleMouseClick(hit.x, hit.y, 'left');
      } finally {
        if (panel._handbookOpen === true && handbookBefore !== true) {
          // 点「图鉴」：ARPG 层图鉴需要可见空间 → 关闭大地图并保持军团面板可见
          this.close();
          panel._applyOpenPosition?.();
          panel.visible = true;
        } else {
          panel.visible = prevVisible;
        }
      }
      return;
    }
    const action = hit?.action;
    if (!action) return;
    if (action === 'close') {
      this._activeDrawer = null;
      this._drawerRects = [];
      return;
    }
    if (action === 'closeMap') {
      this.close();
      return;
    }
    if (action === 'openPanel') {
      const kind = hit.kind || '';
      let opened = null;
      try {
        opened = this.onOpenPanel?.(kind);
      } catch {
        opened = false;
      }
      if (opened === true) this.close();
      else this._showMapToast('该功能暂未开放');
      return;
    }
    if (action === 'siteRow') {
      this._siteSelectedId = String(hit.id || '');
      return;
    }
    if (action === 'locateArmy') {
      const army = this._armies.find(entry => String(entry.id) === String(hit.id));
      if (army) this._focusMarker(army, { select: false });
      return;
    }
    if (action === 'locateNode') {
      const node = this._logicNodes.find(entry => String(entry.id) === String(hit.id))
        || this._cities.find(entry => String(entry.id) === String(hit.id));
      if (node) this._focusMarker(node, { select: false });
      return;
    }
    if (action === 'openEncounter') {
      const encounter = this._providers.getPendingEncounter?.() || null;
      if (encounter) {
        const target = this._armies.find(entry => String(entry.id) === String(encounter.unitId))
          || this._logicNodes.find(entry => String(entry.id) === String(encounter.nodeId))
          || null;
        if (target) this._focusMarker(target, { select: false });
      }
      this._activeDrawer = null;
      this._drawerRects = [];
    }
  }

  /** 将视口居中到标记；select=true 时打开指令环（军团行）。 */
  _focusMarker(marker, { select = false } = {}) {
    if (!marker || !this._isMarkerFogClickable(marker)) return false;
    if (this._mapWidth > 0 && this._mapHeight > 0) {
      const map = this.worldToMap(marker.x, marker.y);
      this._scrollX = map.x - this._viewport.width / 2;
      this._scrollY = map.y - this._viewport.height / 2;
      this._clampScroll();
    }
    if (select) this._selectMarker(marker);
    else this._selected = marker;
    return true;
  }

  /** 当前生效的战略情报迷雾系统（未开启模块 C 时返回 null，所有读取处走原行为兜底）。 */
  _getFogSystem() {
    let fog = null;
    try {
      fog = typeof this.fogOfWarProvider === 'function'
        ? this.fogOfWarProvider()
        : this._providers?.getFogOfWarSystem?.();
    } catch (_error) {
      return null;
    }
    if (!fog) return null;
    if (typeof fog.isStrategicActive === 'function') return fog.isStrategicActive() ? fog : null;
    if (!fog.config?.enabled || fog.config?.strategic?.enabled === false || fog.mode === 'off') return null;
    return fog;
  }

  /** 是否与 `_ownArmies()` 同口径的己方军团判定。 */
  _isOwnArmyMarker(marker) {
    if (!marker || marker.kind !== 'army') return false;
    const playerFaction = this._providers.getPlayerFactionId?.() || null;
    if (playerFaction == null) return true;
    return String(marker.factionId || '') === String(playerFaction);
  }

  /** 是否允许在地图上被点中/循环选中（残影 snapshot 与隐藏 hidden 不可点，未探索静态站点不可点）。 */
  _isMarkerFogClickable(marker) {
    if (!marker) return false;
    const fog = this._getFogSystem();
    if (!fog) return true;
    if (marker.kind === 'army') {
      if (this._isOwnArmyMarker(marker)) return true;
      const view = marker._fogView || null;
      return !view || view.mode === 'live';
    }
    if (marker.kind === 'npc') return true;
    return fog.isExplored(Number(marker.x), Number(marker.y));
  }

  /**
   * 对指定目标能否提供 `attack` 菜单项/指令（UI 生成侧判断）：
   * - 己方与模块 C 关闭：恒 true（原行为）；
   * - 非己方机动军团：仅 `_fogView.canAttack === true`（即 live）允许，残影/隐藏 false；
   * - 固定城池/关隘/站点：只要 `isExplored` 即允许（不受军团情报快照限制，D14）。
   */
  _isAttackOrderTargetAllowed(targetMarker) {
    if (!targetMarker) return false;
    const fog = this._getFogSystem();
    if (!fog) return true;
    if (targetMarker.kind === 'army') {
      if (this._isOwnArmyMarker(targetMarker)) return true;
      const view = targetMarker._fogView || null;
      if (!view) return true;
      return view.mode === 'live' && view.canAttack === true;
    }
    return fog.isExplored(Number(targetMarker.x), Number(targetMarker.y));
  }

  /** 点击地图标记消费 `_awaitTargetOrder` / `_pendingBatchOrder` / `_pendingOrder` 前的防御性校验。 */
  _canTargetMarkerForOrder(orderKey, targetMarker) {
    if (!targetMarker) return false;
    const fog = this._getFogSystem();
    if (!fog) return true;
    if (targetMarker.kind === 'army') {
      if (this._isOwnArmyMarker(targetMarker)) return true;
      const key = String(orderKey || '');
      if (key === 'attack') return this._isAttackOrderTargetAllowed(targetMarker);
      // 其余点标记攻击类军令（assault/siege/raid）同样不允许打向残影军团
      const view = targetMarker._fogView || null;
      return !view || view.mode === 'live';
    }
    return fog.isExplored(Number(targetMarker.x), Number(targetMarker.y));
  }

  /** 己方军团（玩家势力未知时退回全部；与军团抽屉口径一致）。 */
  _ownArmies() {
    const playerFaction = this._providers.getPlayerFactionId?.() || null;
    if (playerFaction == null) return this._armies.slice();
    return this._armies.filter(army => String(army.factionId || '') === String(playerFaction));
  }

  /** 己方据点（worldLogic 优先，缺失时退回城池推导）。 */
  _ownSites() {
    const playerFaction = this._providers.getPlayerFactionId?.() || null;
    const nodes = this._logicNodes.length > 0
      ? this._logicNodes
      : this._cities.map(city => ({ ...city, kind: 'city' }));
    if (playerFaction == null) return nodes.slice();
    return nodes.filter(node => String(node.factionId || '') === String(playerFaction));
  }

  _barBadge(key) {
    if (key === 'army') return this._selection?.size || 0;
    if (key === 'military') {
      let count = 0;
      if (this._providers.getPendingEncounter?.()) count += 1;
      for (const army of this._ownArmies()) if (army.siege) count += 1;
      return count;
    }
    return 0;
  }

  _renderBottomBar(ctx, panel) { this.renderer._renderBottomBar(ctx, panel); }

  /** 底栏右侧：地形图例 + 操作提示（空间不足时自动让位不画）。 */
  _renderLegend(ctx, panel, barButtons = null) { this.renderer._renderLegend(ctx, panel, barButtons); }

  _drawerMeta(kind) {
    switch (kind) {
      case 'army': return { title: '军团', hint: '再点「军团」或 × 关闭' };
      case 'site': return { title: '我的据点', hint: '点据点切换详情 · 可地图定位' };
      case 'military': return { title: '军务', hint: '点「定位」跳转地图 · 再点「军务」或 × 关闭' };
      case 'personnel': return { title: '人事', hint: '再点「人事」或 × 关闭' };
      case 'system': return { title: '系统', hint: '再点「系统」或 × 关闭' };
      default: return { title: '', hint: '' };
    }
  }

  _drawerStatusText(kind) {
    if (kind === 'army') {
      const selectedCount = this._selection?.size || 0;
      return selectedCount > 0 ? `已选 ${selectedCount} 支` : `共 ${this._ownArmies().length} 支`;
    }
    if (kind === 'site') return `共 ${this._ownSites().length} 处`;
    if (kind === 'military') {
      const pending = this._providers.getPendingEncounter?.() ? 1 : 0;
      const sieges = this._ownArmies().filter(army => army.siege).length;
      return `待决 ${pending} · 围城 ${sieges}`;
    }
    return '';
  }

  /** 右侧覆盖式抽屉：标题/关闭钮/可滚内容/滚动条/底提示（内容只读投影）。 */
  _renderDrawer(ctx) { this.renderer._renderDrawer(ctx); }

  /** 抽屉内小按钮（暗底金边，与军团浮层按钮同观感）。 */
  _drawDrawerButton(ctx, x, y, w, h, label, active = false) { this.renderer._drawDrawerButton(ctx, x, y, w, h, label, active); }

  /** 军团抽屉降级态（场景未装配 ARPG 军团面板时）：只提示不可用，不再展示占位假数据。 */
  _drawArmyUnavailableContent(ctx, area) { return this.renderer._drawArmyUnavailableContent(ctx, area); }

  /** 据点抽屉：己方据点列表 + 选中详情（等级/民心/耐久/库存/日产出）+ 定位。 */
  _drawSiteDrawerContent(ctx, area, register) { return this.renderer._drawSiteDrawerContent(ctx, area, register); }

  /** 军务抽屉：战报入口 / 待决遭遇 / 围城 / 粮道告警（点击定位地图）。 */
  _drawMilitaryDrawerContent(ctx, area, register) { return this.renderer._drawMilitaryDrawerContent(ctx, area, register); }

  /** 人事抽屉：将领名册 + 快捷入口（军团/亲卫/图鉴/战报）。 */
  _drawPersonnelDrawerContent(ctx, area, register) { return this.renderer._drawPersonnelDrawerContent(ctx, area, register); }

  /** 系统抽屉：战报/系统菜单/返回 ARPG 场景。 */
  _drawSystemDrawerContent(ctx, area, register) { return this.renderer._drawSystemDrawerContent(ctx, area, register); }

  // ─── 多选条与批量下令（P1） ─────────────────────────────

  _toggleArmySelection(armyId) {
    const id = String(armyId || '');
    if (!id) return false;
    if (this._selection.has(id)) {
      this._selection.delete(id);
      if (this._selection.size === 0) {
        this._selectionExpanded = false;
        this._pendingBatchOrder = null;
        this._deployMenuOpen = false;
      }
      return true;
    }
    if (!this._ownArmies().some(army => String(army.id) === id)) {
      this._showMapToast('只能选择己方军团');
      return false;
    }
    if (this._selection.size >= MULTI_SELECT_LIMIT) {
      this._showMapToast(`最多同时选择 ${MULTI_SELECT_LIMIT} 支军团`);
      return false;
    }
    this._selection.add(id);
    this._selected = null;
    this._ring.close();
    this._overlay = null;
    this._pendingOrder = null;
    this._deployMenuOpen = false;
    return true;
  }

  _clearSelection() {
    if (this._selection.size > 0) this._selection.clear();
    this._selectionExpanded = false;
    this._pendingBatchOrder = null;
    this._deployMenuOpen = false;
    this._selectionRects = [];
  }

  /** 按选择顺序返回军团标记（失效 id 自动忽略）。 */
  _selectedArmyMarkers() {
    if (!this._selection || this._selection.size === 0) return [];
    const byId = new Map(this._armies.map(army => [String(army.id), army]));
    const list = [];
    for (const id of this._selection) {
      const army = byId.get(String(id));
      if (army) list.push(army);
    }
    return list;
  }

  /** 多选条矩形（默认 C 42px / 展开 A 66px；不侵入右侧小地图区域）。 */
  _selectionBarRect() {
    const view = this._viewport;
    const expanded = this._selectionExpanded && this._selection && this._selection.size > 0;
    const h = expanded ? SELECTION_BAR_EXPANDED_H : SELECTION_BAR_MINI_H;
    const minimap = this._minimapRect();
    const maxByMinimap = Math.max(260, minimap.x - 12 - view.left);
    const w = Math.min(SELECTION_BAR_MAX_W, maxByMinimap);
    return {
      x: view.left,
      y: view.top + view.height - SELECTION_BAR_BOTTOM_GAP - h,
      w,
      h
    };
  }

  _selectionBarHitAt(x, y) {
    if (!this.visible || !this._selection || this._selection.size === 0) return null;
    return hitSelectionBar(this._selectionRects, this._selectionBarRect(), x, y);
  }

  _handleSelectionHit(hit) {
    const action = hit?.action;
    if (!action) return;
    if (action === 'toggleExpand') {
      this._selectionExpanded = !this._selectionExpanded;
      this._deployMenuOpen = false;
      return;
    }
    if (action === 'clear') {
      this._clearSelection();
      return;
    }
    if (action === 'deployToggle') {
      if (!this._selectedArmyMarkers().some(army => !army.siege)) return;
      this._deployMenuOpen = !this._deployMenuOpen;
      return;
    }
    if (action === 'deploy') {
      this._deployMenuOpen = false;
      const slot = String(hit.slot || '');
      if (!DEPLOY_SLOT_LABELS[slot]) return;
      this._issueBatchCommand('deploy', { deploySlot: slot, label: `部署·${DEPLOY_SLOT_LABELS[slot]}` });
      return;
    }
    if (action === 'order') {
      this._deployMenuOpen = false;
      const key = String(hit.key || '');
      if (key === 'move') {
        if (!this._selectedArmyMarkers().some(army => !army.siege)) {
          this._showMapToast('所选军团均在围城中，指令锁定');
          return;
        }
        this._pendingBatchOrder = { key: 'move', label: getArmyCommandLabel('move') };
        this._ring.close();
        this._overlay = null;
        this._pendingOrder = null;
        this._showMapToast('请选择行军目标（点地图标记）');
        return;
      }
      if (key === 'defend') {
        this._issueBatchCommand('defend', { label: getArmyCommandLabel('defend') });
        return;
      }
      if (key === 'retreat') {
        this._issueBatchCommand('retreat', { label: getArmyCommandLabel('retreat') });
        return;
      }
      return;
    }
    if (action === 'selCard') {
      const army = this._armies.find(entry => String(entry.id) === String(hit.id));
      if (army) this._focusMarker(army, { select: true });
    }
  }

  /** 批量军令：逐条调 onCommand/onCancelOrder（仍走权威网关），结果汇总 toast。 */
  _issueBatchCommand(key, { target = null, targetMarker = null, label = '', deploySlot = null } = {}) {
    const selected = this._selectedArmyMarkers();
    this._pendingBatchOrder = null;
    this._deployMenuOpen = false;
    if (selected.length === 0) {
      this._showMapToast('未选择军团');
      return;
    }
    const skipped = selected.filter(army => army.siege);
    const actionable = selected.filter(army => !army.siege);
    const verb = label || (key === 'deploy' && deploySlot
      ? `部署·${DEPLOY_SLOT_LABELS[deploySlot] || deploySlot}`
      : getArmyCommandLabel(key, key));
    if (actionable.length === 0) {
      this._showMapToast(`${verb}：所选军团均在围城中，指令锁定`);
      return;
    }
    const results = actionable.map(army => {
      try {
        if (key === 'retreat') {
          return this.onCancelOrder ? this.onCancelOrder(army) : null;
        }
        return this.onCommand
          ? this.onCommand(buildBatchOrderPayload(army, key, { target, targetMarker, deploySlot }))
          : null;
      } catch {
        return { ok: false };
      }
    });
    Promise.all(results.map(result => Promise.resolve(result).catch(() => ({ ok: false })))).then(list => {
      let okCount = 0;
      let failCount = 0;
      let firstFailure = null;
      for (const res of list) {
        if (res == null) continue;
        const failure = this._extractOrderFailure(res);
        if (failure) {
          failCount += 1;
          if (!firstFailure) firstFailure = failure;
        } else {
          okCount += 1;
        }
      }
      if (okCount === 0 && failCount === 0) {
        this._showMapToast(`${verb}指令暂未接入`);
        return;
      }
      const parts = [];
      if (okCount > 0) parts.push(`已下达 ${okCount} 支`);
      if (skipped.length > 0) parts.push(`围城跳过 ${skipped.length} 支`);
      if (failCount > 0) {
        parts.push(`失败 ${failCount} 支${firstFailure ? `（${this._moveOrderErrorText(firstFailure)}）` : ''}`);
      }
      this._showMapToast(`${verb}：${parts.join(' · ')}`);
    }).catch(() => this._showMapToast(`${verb}指令无法执行`));
  }

  _drawSelectionButton(ctx, def, active = false) { this.renderer._drawSelectionButton(ctx, def, active); }

  /** 多选紧凑条：C 迷你条（默认 42px）/ A 单位卡带（展开 66px）+ 批量动作按钮。 */
  _renderSelectionBar(ctx) { this.renderer._renderSelectionBar(ctx); }

  _inViewport(x, y, margin = 0) {
    return x >= this._viewport.left - margin
      && x <= this._viewport.left + this._viewport.width + margin
      && y >= this._viewport.top - margin
      && y <= this._viewport.top + this._viewport.height + margin;
  }

  /** 格间网格线：只画视口内的线，1px、半透明，不拦截任何输入。 */
  _renderGridLines(ctx, region) { this.renderer._renderGridLines(ctx, region); }

  /** 底图缓存（惰性创建；URL 解析走宿主注入的 resolveAssetUrl）。 */
  _backgroundImages() {
    if (!this._backgroundCache) {
      this._backgroundCache = new WorldMapBackgroundImageCache({
        resolveUrl: src => this._providers.resolveAssetUrl?.(src) || src
      });
    }
    return this._backgroundCache;
  }

  _rebuildStaticCache() { this.renderer._rebuildStaticCache(); }

  _roundRect(ctx, x, y, w, h, radius) { this.renderer._roundRect(ctx, x, y, w, h, radius); }
}

export default WorldMapPanel;
