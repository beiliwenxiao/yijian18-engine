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
import { HudIconPainter } from './HudIconPainter.js';
import { ARMY_STRATEGIC_COMMANDS, ARMY_EXPEDITION_COMMANDS } from '../systems/ArmyProject.js';
import { SUPPLY_LANE_LABELS } from '../systems/ArmyProject.js';
import { PadButton } from '../core/input/Xbox360Profile.js';
import {
  computeWorldMapDisplayMetrics,
  WORLD_MAP_DISPLAY_CELL_HEIGHT,
  WORLD_MAP_DISPLAY_CELL_WIDTH
} from '../core/world/WorldMapDisplayMetrics.js';
import {
  WorldMapBackgroundImageCache,
  isWorldMapBackgroundFile,
  normalizeWorldMapBackgroundPath,
  resolveWorldMapBackgroundTilePath
} from '../core/world/WorldMapBackground.js';

/** 面板内边距与标题栏高度。 */
const PAD = 24;
const HEADER_H = 54;
/** 底部功能栏（P1 战役层入口）：66px 贴底，左侧 8 个 50×50 方钮，右侧地形图例与提示。 */
const BOTTOM_BAR_H = 66;
const BAR_BUTTON_SIZE = 50;
const BAR_BUTTON_GAP = 10;
/** 底部功能栏按钮定义（顺序即绘制顺序；icon = HudIconPainter 矢量图标名，与 ARPG IconButton 同一套；disabled=P1 置灰「建设中」，不可点不响应）。 */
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
/** 右侧抽屉（覆盖式浮层）：宽 276，不与地图争宽度；打开时鹰眼小地图左移避让。 */
const DRAWER_W = 276;
const DRAWER_MINIMAP_GAP = 12;
/** 据点类型中文名（抽屉列表/详情用）。 */
const NODE_KIND_LABELS = Object.freeze({
  city: '城池',
  pass: '关隘',
  bridge: '桥梁',
  ferry: '渡口',
  junction: '岔口',
  camp: '军营',
  granary: '粮仓',
  field: '田地',
  banditLair: '贼寨',
  village: '村落'
});
/** 围城阶段文案（与军团浮层一致）。 */
const SIEGE_PHASE_LABELS = Object.freeze({
  approach: '兵临城下',
  wall: '拆城墙',
  wallBreached: '城墙已破',
  firstLanding: '先登攻墙',
  gate: '攻城门',
  city: '城内巷战'
});
const RESOURCE_SHORT_LABELS = Object.freeze({ food: '粮', coin: '钱', wood: '木', iron: '铁' });
/** 多选紧凑条（P1）：默认 C 迷你条 42px，展开为 A 单位卡带 66px；悬浮地图左下、底栏上方。 */
const SELECTION_BAR_MAX_W = 932;
const SELECTION_BAR_MINI_H = 42;
const SELECTION_BAR_EXPANDED_H = 66;
const SELECTION_BAR_BOTTOM_GAP = 8;
const MULTI_SELECT_LIMIT = 8;
const DEPLOY_SLOT_LABELS = Object.freeze({ front: '前', mid: '中', rear: '后' });
/** 缩放边界：下限随视口取「整图适配」，上限 4 倍（格子 1024×576）。 */
const MIN_ZOOM_FLOOR = 0.05;
const MAX_ZOOM = 4;
/** 面板按钮每次缩放的倍率。 */
const ZOOM_STEP = 1.25;
/** 按下后移动超过该距离视为拖动，不再触发点选。 */
const DRAG_THRESHOLD = 4;
/** 标记圆点半径（10px 方便鼠标点击与手指点按）。 */
const MARKER_RADIUS = 10;
/** 标记命中半径（略大于圆点，手指也能点中）。 */
const MARKER_HIT_RADIUS = 16;
/** 惯性滑动：松手速度阈值、速度上限、阻尼与停止阈值。 */
const INERTIA_START_SPEED = 150;
const INERTIA_MAX_SPEED = 6000;
const INERTIA_DAMPING = 5;
const INERTIA_MIN_SPEED = 20;
const INERTIA_SAMPLE_MS = 120;

/** 移动命令十字选点（2026-12-06）：摇杆推标识的屏幕速度（px/s）与提示浮条驻留时长。 */
const CROSSHAIR_PAD_SPEED = 420;
const CROSSHAIR_STICK_DEADZONE = 0.25;
const CROSSHAIR_TOAST_MS = 2400;
/** 十字标识绘制尺寸（屏幕像素）。 */
const CROSSHAIR_ARM = 16;
const CROSSHAIR_RING = 7;

const TERRAIN_COLORS = Object.freeze({
  mountain: '#6f6b63',
  forest: '#3f6b3a',
  yellowRiver: '#3f6f9a',
  plain: '#8a7a4e'
});
const SCENE_NO_TERRAIN_COLOR = '#57503f';
const EMPTY_CELL_COLOR = '#1c1a17';
const GRID_LINE_COLOR = 'rgba(0, 0, 0, 0.28)';
const PLAYER_COLOR = '#59d96b';
const CITY_FACTION_COLORS = Object.freeze({
  yellow_turban: '#d9a521',
  han_government: '#4a6f9a'
});
const CITY_DEFAULT_COLOR = '#cfcfcf';
const CITY_SCENE_PATTERN = /^city\.s(\d{2})_/;

/** 通行状态色（逻辑层派生结果的表现映射；面板不做任何通行判定）。 */
const ROUTE_EDGE_LINE_COLORS = Object.freeze({
  passable: 'rgba(120, 220, 130, 0.55)',
  hostile: 'rgba(226, 96, 80, 0.8)',
  closed: 'rgba(235, 170, 70, 0.8)',
  terrain: 'rgba(150, 145, 135, 0.6)',
  invalid: 'rgba(200, 90, 200, 0.8)'
});
/** 路面类型示意色（与 WorldRouteLayer.ROAD_TYPE_LINE_COLORS 同源；现实地图式示意）。 */
const ROAD_TYPE_LINE_COLORS = Object.freeze({
  stone: 'rgba(214, 210, 198, 0.85)',
  dirt: 'rgba(196, 154, 82, 0.85)',
  mud: 'rgba(140, 106, 66, 0.85)',
  mountain: 'rgba(122, 138, 150, 0.85)'
});
const NODE_KIND_GLYPHS = Object.freeze({
  city: '城',
  pass: '关',
  bridge: '桥',
  ferry: '渡',
  junction: '岔',
  camp: '营',
  granary: '仓',
  field: '田',
  banditLair: '匪',
  village: '村'
});

/** 军团详情浮层尺寸与摘要缓存 TTL（getArmySummary 逐帧惰性拉取防重算）。 */
const OVERLAY_WIDTH = 320;
const OVERLAY_HEIGHT = 256;
const ARMY_SUMMARY_TTL_MS = 250;

/** 鹰眼小地图（SLG 大地图右下，196×120）：与 ARPG 小地图统一外框/视野框/点位规范。 */
const MINIMAP_WIDTH = 196;
const MINIMAP_HEIGHT = 120;
const MINIMAP_MARGIN = 12;
const MINIMAP_BOTTOM_GAP = 8;
const MINIMAP_BUTTON_SIZE = 20;
const MINIMAP_COLLAPSED_SIZE = 32;

const terrainColor = terrain => TERRAIN_COLORS[terrain] || null;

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
      getLegionGenerals: null,
      // 底图工程路径 → 实际 URL（缺省按原样使用；游戏侧注入 AssetManager 解析）
      resolveAssetUrl: null,
      // 建筑前 NPC：只读 storyState.buildingNpcUnlocked（未解锁由面板置灰）
      getNpcMarkers: null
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
    /** 移动命令十字选点（2026-12-06）：{ marker, world:{x,y}, scheme, lastMoveAt }；非空 = 选点中 */
    this._crosshair = null;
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
    const mouse = inputManager?.getMousePosition?.() || { x: 0, y: 0 };
    const down = inputManager?.isMouseButtonDown?.(0) === true;
    const mouseState = inputManager?.mouse;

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
      const stickX = Number(gamepad.leftStick?.x) || 0;
      const stickDir = stickX > 0.6 ? 1 : (stickX < -0.6 ? -1 : 0);
      if (stickDir !== 0 && this._padArmyStickDir === 0) {
        this._padArmyStickDir = stickDir;
        if (this._cycleArmyMarker(stickDir)) return true;
      } else if (stickDir === 0) {
        this._padArmyStickDir = 0;
      }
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
          this._drawerScrollTop = Math.max(0, Math.min(this._drawerMaxScroll,
            this._drawerScrollTop + Number(wheel.y) * 0.6));
          this._wasMouseDown = down;
          return true;
        }
      }
      // 滚轮缩放：只在视口内生效，锚点跟随鼠标；缩放后格子/标记/边界一起重算。
      if (this._inViewport(mouse.x, mouse.y) && !this._minimapHitAt(mouse.x, mouse.y)) {
        this._stopInertia();
        this._dragSamples = [];
        const factor = Math.exp(-Number(wheel.y) * 0.0015);
        this._setZoom(this._zoom * factor, { x: mouse.x, y: mouse.y });
        this._wasMouseDown = down;
        return true;
      }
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
        const button = this._buttonAt(mouse.x, mouse.y);
        if (button) {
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
            && this._press.kind !== 'drawer' && this._press.kind !== 'selbar') {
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
        // 抽屉内按住拖动：只滚动列表，不平移地图、不触发按钮
        this._drawerScrollTop = Math.max(0, Math.min(this._drawerMaxScroll,
          this._drawerScrollTop + (source.startY - mouse.y)));
      } else if (this._marchDrag) {
        const world = this._screenToWorld(mouse.x, mouse.y);
        this._marchDrag.target = world ? this._clampWorld(world) : null;
      } else if (source.moved && this._press?.kind !== 'bar' && this._press?.kind !== 'selbar') {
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
      this._setZoom(this._zoom * (distance / last.distance), center);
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
      this._setZoom(this._zoom * ZOOM_STEP);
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
    if (this._encounterRects.length > 0) {
      const hit = this._encounterAt(x, y);
      if (hit?.enabled) this._handleEncounterHit(hit.choice);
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

  render(ctx) {
    if (!this.visible) return;
    ctx.save();
    if (this.alpha < 1) ctx.globalAlpha = this.alpha;

    // 遮罩
    ctx.fillStyle = 'rgba(6, 5, 4, 0.78)';
    ctx.fillRect(this.x, this.y, this.width, this.height);

    const panel = this._panelRect();
    ctx.fillStyle = 'rgba(24, 20, 15, 0.96)';
    this._roundRect(ctx, panel.x, panel.y, panel.w, panel.h, 0);
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 2;
    this._roundRect(ctx, panel.x, panel.y, panel.w, panel.h, 0);
    ctx.stroke();

    // 标题
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 20px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('大地图', panel.x + PAD, panel.y + HEADER_H / 2 + 2);

    this._renderButtons(ctx, panel);
    this._renderZoomBadge(ctx, panel);
    // 军团位置/路线逐帧变化（战略刻），每帧重取；不做任何通行计算。
    this._refreshArmies();
    this._renderMap(ctx);
    // 鹰眼小地图 + 位置标签（地图视口内浮层；指令环/浮层/弹窗仍在其上）
    this._renderMinimap(ctx);
    this._renderLocationBadge(ctx);
    this._renderSelectionBar(ctx);
    this._renderCommandRing(ctx);
    this._renderMarchDrag(ctx);
    // 军团详情浮层（点军团旗打开）盖在指令环之上
    this._renderArmyOverlay(ctx);
    // 底部 66px 功能栏 + 右侧覆盖式抽屉（抽屉在小地图/地图之上、模态弹窗之下）
    this._renderBottomBar(ctx, panel);
    this._renderDrawer(ctx);
    this._renderEncounter(ctx, panel);
    // 移动命令十字选点 + 提示浮条（2026-12-06；盖在全部地图元素之上）
    this._renderMoveCrosshair(ctx);

    ctx.restore();
  }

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
    const map = this.worldToMap(player.x, player.y);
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
    this._armies = [];
    for (const state of list) {
      const x = Number(state?.position?.x);
      const y = Number(state?.position?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const roster = state.roster && typeof state.roster === 'object' ? state.roster : {};
      const morale = Number(state.morale);
      this._armies.push({
        id: String(state.id || state.armyId || ''),
        kind: 'army',
        name: state.name || String(state.id || ''),
        factionId: state.factionId || '',
        x,
        y,
        route: state.route || null,
        order: state.order || null,
        commanderHeroId: state.commanderHeroId != null ? String(state.commanderHeroId) : null,
        morale: Number.isFinite(morale) ? morale : null,
        aliveCount: Array.isArray(roster.unitIds)
          ? roster.unitIds.length
          : Math.max(0, Math.floor(Number(roster.count) || 0)),
        deadCount: Array.isArray(roster.dead) ? roster.dead.length : 0,
        hiddenCount: Math.max(0, Math.floor(Number(state.scouting?.hiddenCount) || 0)),
        siege: state.siege && typeof state.siege === 'object' ? state.siege : null
      });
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
    let best = null;
    for (const marker of candidates) {
      const screen = this._markerScreen(marker);
      const distance = Math.hypot(screen.x - x, screen.y - y);
      if (distance > MARKER_HIT_RADIUS) continue;
      if (!best || distance < best.distance) best = { marker, distance };
    }
    return best ? best.marker : null;
  }

  /**
   * 标记点击：处于「待选目标」时把本次点击作为目标消费（move/attack），
   * 否则正常打开指令环。目标坐标只取自标记，不做任何通行/可达判定。
   */
  _handleMarkerClick(marker) {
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
      // 已有多选时点击军团旗 = 追加/取消（无多选时保持原样单选开指令环）
      if (this._selection.size > 0) {
        this._toggleArmySelection(marker.id);
        return;
      }
      if (marker.siege) {
        this._openArmyOverlay(marker);
        return;
      }
      this._selectMarker(marker);
      return;
    }
    this._selectMarker(marker);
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
   * 指令环页签（模块 15 · 一级 4 军令）：
   * 指令页 = 出征（二级六项）/ 驻守 / 运输（占位）/ 扎营；部署页 = 前/中/后。
   * 出征二级页：行军（默认）/ 攻击 / 伏兵 / 攻城 / 围城 / 劫掠。
   */
  _ringTabs() {
    return [
      {
        key: 'orders',
        label: '军令',
        items: ARMY_STRATEGIC_COMMANDS.map(command => ({
          key: command.key,
          label: command.label,
          disabled: command.disabled === true
        }))
      },
      {
        key: 'deploy',
        label: '部署',
        items: [{ key: 'front', label: '前' }, { key: 'mid', label: '中' }, { key: 'rear', label: '后' }]
      }
    ];
  }

  /** 出征二级环页签（默认项=行军，列首位）。 */
  _expeditionTabs() {
    return [
      {
        key: 'expedition',
        label: '出征',
        items: ARMY_EXPEDITION_COMMANDS.map(command => ({
          key: command.key,
          label: command.label
        }))
      },
      ...this._ringTabs()
    ];
  }

  /** 从军团面板/外部进入目标点选令（下一次点标记即下达）：{unitId, order, label}。 */
  beginTargetOrder({ unitId = null, order = null, label = '' } = {}) {
    if (!unitId || !order) return false;
    this._awaitTargetOrder = { unitId: String(unitId), order: String(order), label: String(label || order) };
    this._pendingOrder = null;
    this._crosshair = null;
    this._selected = null;
    this._ring.close();
    this._refreshLogicNodes();
    this._refreshCities();
    this._refreshArmies();
    if (this.visible) this._centerOnPlayer();
    return true;
  }

  /** 手柄 LB/RB 切军团：轮换选中军团旗并打开其指令环。 */
  _cycleArmyMarker(direction = 1) {
    if (!Array.isArray(this._armies) || this._armies.length === 0) return false;
    const currentIndex = this._selected?.kind === 'army'
      ? this._armies.findIndex(army => String(army.id) === String(this._selected.id))
      : -1;
    let nextIndex;
    if (currentIndex < 0) nextIndex = direction > 0 ? 0 : this._armies.length - 1;
    else nextIndex = (currentIndex + direction + this._armies.length) % this._armies.length;
    const marker = this._armies[nextIndex];
    if (!marker) return false;
    if (this._mapWidth > 0) {
      const map = this.worldToMap(marker.x, marker.y);
      this._scrollX = map.x - this._viewport.width / 2;
      this._scrollY = map.y - this._viewport.height / 2;
      this._clampScroll();
    }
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
    if (hit.kind === 'tab') {
      this._ring.setActiveTab(hit.key);
      return;
    }
    if (hit.kind === 'close') {
      const defaulted = this._ring.activeTab === 'expedition' && this._defaultExpeditionOrder();
      this._ring.close();
      this._selected = null;
      return defaulted;
    }
    if (hit.kind !== 'item' || hit.disabled) return;
    const tab = this._ring.activeTab;
    // 一级「出征」：切入二级六项环（行军/攻击/伏兵/攻城/围城/劫掠）
    if (tab === 'orders' && hit.key === 'expedition') {
      this._ring.setTabs(this._expeditionTabs(), 'expedition');
      return;
    }
    // 出征二级子项
    if (tab === 'expedition') {
      if (hit.key === 'move' && this._selected) {
        this._beginMoveCrosshair(this._selected);
        this._ring.close();
        return;
      }
      // 攻击/攻城/围城/劫掠：需要目标地点——收起指令环进入一次点选（下一次点标记即目标）
      if (['attack', 'assault', 'siege', 'raid'].includes(hit.key) && this._selected) {
        this._pendingOrder = { marker: this._selected, key: hit.key };
        this._ring.close();
        return;
      }
      const payload = { marker: this._selected, tab: 'orders', key: hit.key };
      this._ring.close();
      this._selected = null;
      this._previewDirty = true;
      const result = this.onCommand?.(payload);
      this._toastOrderResult(result);
      return;
    }
    if (tab !== 'orders') {
      const payload = { marker: this._selected, tab, key: hit.key };
      this._ring.close();
      this._selected = null;
      this._previewDirty = true;
      this.onCommand?.(payload);
      return;
    }
    // 一级军令（驻守/扎营等即刻指令；运输占用置灰由 disabled 拦下）
    const payload = { marker: this._selected, tab: 'orders', key: hit.key };
    // 指令下达后自动收起（选择是瞬态的，不存在滞留指挥模式）。
    this._ring.close();
    this._selected = null;
    this._previewDirty = true;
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
  _beginMoveCrosshair(marker) {
    const x = Number(marker?.x);
    const y = Number(marker?.y);
    this._crosshair = {
      marker,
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

  /** 确认移动：目标世界坐标走权威命令链；拒绝在地图内浮条提示。 */
  _confirmMoveCrosshair() {
    const crosshair = this._crosshair;
    if (!crosshair) return;
    this._crosshair = null;
    const marker = crosshair.marker;
    this._selected = null;
    const result = this.onCommand?.({
      marker,
      tab: 'orders',
      key: 'move',
      target: { x: crosshair.world.x, y: crosshair.world.y }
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

  /** 拒绝码 → 中文提示（与 ArmyOrderSystem.issueOrder 的 code 对应）。 */
  _moveOrderErrorText(failure) {
    const code = String(failure?.code || '');
    if (code === 'noPath' || code === 'routePlannerError') return '该位置无法通行（无可行军路线）';
    if (code === 'unknownNode') return '距离可通行路线太远，请靠近道路或城池';
    if (code === 'siegeInProgress') return '该军团正在围城，指令暂时锁定';
    if (code === 'BATTLE_ACTIVE') return '已接战，不可更改战略指令';
    if (code === 'siegeTargetNotSettlement') return '攻城/围城目标必须是敌方城池或关隘';
    if (code === 'siegeTargetInvalid') return '目标无效：请选择城池或关隘';
    if (code === 'raidTargetNotVillage') return '劫掠目标必须是敌方或中立村镇';
    if (code === 'raidTargetFriendly') return '不能劫掠己方村镇';
    if (code === 'raidTargetInvalid') return '目标无效：请选择村镇';
    if (code === 'noOrder') return '该军团当前没有可撤退的指令';
    if (code === 'unknownUnit') return '军团不存在';
    if (code === 'targetRequired' || code === 'unknownOrder') return '指令无效';
    return '指令无法执行';
  }

  /** 地图内提示浮条（底部居中，自动消退）。 */
  _showMapToast(text) {
    this._mapToast = { text: String(text || ''), until: this._now() + CROSSHAIR_TOAST_MS };
  }

  /** 十字标识与提示浮条绘制（盖在地图与图例之上）。 */
  _renderMoveCrosshair(ctx) {
    const now = this._now();
    if (this._mapToast && now >= this._mapToast.until) this._mapToast = null;
    if (!this._crosshair && !this._mapToast) return;
    ctx.save();

    if (this._crosshair) {
      const crosshair = this._crosshair;
      const map = this.worldToMap(crosshair.world.x, crosshair.world.y);
      const screen = this.mapToScreen(map.x, map.y);
      const view = this._viewport;
      ctx.save();
      ctx.beginPath();
      ctx.rect(view.left, view.top, view.width, view.height);
      ctx.clip();
      // 光晕圈 + 十字臂 + 中心环（金色，行军选点视觉）
      ctx.strokeStyle = 'rgba(255, 224, 138, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, CROSSHAIR_RING + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#ffe08a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(screen.x - CROSSHAIR_ARM, screen.y);
      ctx.lineTo(screen.x - CROSSHAIR_RING, screen.y);
      ctx.moveTo(screen.x + CROSSHAIR_RING, screen.y);
      ctx.lineTo(screen.x + CROSSHAIR_ARM, screen.y);
      ctx.moveTo(screen.x, screen.y - CROSSHAIR_ARM);
      ctx.lineTo(screen.x, screen.y - CROSSHAIR_RING);
      ctx.moveTo(screen.x, screen.y + CROSSHAIR_RING);
      ctx.lineTo(screen.x, screen.y + CROSSHAIR_ARM);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, CROSSHAIR_RING, 0, Math.PI * 2);
      ctx.stroke();
      // 目标世界坐标（军师视角读数）
      ctx.fillStyle = 'rgba(255, 236, 190, 0.9)';
      ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(crosshair.world.x)}, ${Math.round(crosshair.world.y)}`,
        screen.x + CROSSHAIR_ARM + 6, screen.y - CROSSHAIR_ARM - 2);
      ctx.restore();

      // 底部操作提示（按最近输入方案给词）
      const hint = crosshair.scheme === 'pad'
        ? '左摇杆移动标识　A 确认　B 取消'
        : crosshair.scheme === 'touch'
          ? '点击位置确认移动'
          : '移动鼠标选择位置　右键确认　Esc 取消';
      this._drawMapHint(ctx, hint);
    }

    if (this._mapToast) {
      this._drawMapHint(ctx, this._mapToast.text, 'rgba(226, 96, 80, 0.92)');
    }
    ctx.restore();
  }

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
    const overlay = this._overlay;
    if (!overlay) return null;
    const rect = this._overlayRect();
    if (x < rect.x || x > rect.x + rect.w || y < rect.y || y > rect.y + rect.h) return null;
    for (const button of this._overlayRects) {
      if (x >= button.x && x <= button.x + button.w && y >= button.y && y <= button.y + button.h) {
        return { type: button.type, unitId: button.unitId || null };
      }
    }
    return { type: 'body' };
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
    const label = definition?.label ? String(definition.label) : String(order.type || '指令');
    let text = label;
    const destination = this._orderDestinationName(order);
    if (destination) text += ` → ${destination}`;
    const isMarch = String(order.type) === 'move' || String(order.type) === 'attack'
      || String(definition?.executor || '') === 'march';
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
  _renderArmyOverlay(ctx) {
    this._overlayRects = [];
    const overlay = this._overlay;
    if (!overlay) return;
    const army = this._armies.find(entry => entry.id === overlay.armyId) || null;
    if (!army) {
      this._overlay = null;
      return;
    }
    const summary = this._armySummaryFor(army.id);
    const rect = this._overlayRect();
    ctx.save();
    ctx.fillStyle = 'rgba(24, 20, 15, 0.96)';
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 2;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 15px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillText(String(summary?.name || army.name || army.id), rect.x + 14, rect.y + 20, rect.w - 64);
    // 关闭按钮（红底 ✕）
    const closeRect = { x: rect.x + rect.w - 30, y: rect.y + 8, w: 22, h: 22 };
    ctx.fillStyle = 'rgba(120, 40, 40, 0.85)';
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.stroke();
    ctx.fillStyle = '#ffe9e9';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('✕', closeRect.x + closeRect.w / 2, closeRect.y + closeRect.h / 2 + 1);
    this._overlayRects.push({ type: 'close', x: closeRect.x, y: closeRect.y, w: closeRect.w, h: closeRect.h });
    ctx.textAlign = 'left';

    const rowLeft = rect.x + 14;
    const rowWidth = rect.w - 28;
    let cursorY = rect.y + 46;
    const drawRow = (label, value, valueColor = '#d6dbe8') => {
      ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(240, 217, 168, 0.85)';
      ctx.fillText(label, rowLeft, cursorY);
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = valueColor;
      ctx.fillText(String(value), rowLeft + labelWidth + 6, cursorY, Math.max(40, rowWidth - labelWidth - 6));
      cursorY += 22;
    };

    drawRow('主将：', summary?.commanderText || '——');
    const alive = Number(army.aliveCount) || 0;
    const dead = Number(army.deadCount) || 0;
    const hidden = Math.max(0, Math.floor(Number(army.hiddenCount) || 0));
    const capacity = Number(summary?.capacity);
    const rosterText = (Number.isFinite(capacity) && capacity > 0
      ? `存活 ${alive} · 阵亡 ${dead} / 编制 ${capacity}`
      : `存活 ${alive} · 阵亡 ${dead}`)
      + (hidden > 0 ? ` · 伏兵 ${hidden} 隐匿` : '');
    drawRow('兵力：', rosterText, alive > 0 ? '#d6dbe8' : '#e28b7c');
    const units = Array.isArray(summary?.units) ? summary.units : [];
    if (units.length > 0) {
      drawRow('构成：', units.slice(0, 3).map(unit => `${unit.label} ×${unit.count}`).join(' · '));
    }
    drawRow('指令：', this._armyOrderText(army), '#8fd6a1');
    // 粮道行（畅通/受威胁/被切断 + 存粮可支天数；账本未跟踪显示 ——）
    const lane = summary?.supplyLane || null;
    const supplyDays = summary?.supplyDays;
    let laneText = '——';
    if (lane?.status) {
      laneText = SUPPLY_LANE_LABELS[lane.status] || String(lane.status);
      if (lane.viaNodeName) laneText += `（经 ${lane.viaNodeName}）`;
      const days = supplyDays != null ? Number(supplyDays) : null;
      if (days != null && Number.isFinite(days)) laneText += ` · 存粮可支 ${Math.max(0, Math.round(days * 10) / 10)} 日`;
      else if (days != null) laneText += ' · 存粮充足';
    }
    const laneColor = lane?.status === 'open' ? '#8fd6a1'
      : (lane?.status === 'threatened' ? '#e8c766'
        : (lane?.status === 'cut' ? '#e28b7c' : '#8b93a7'));
    drawRow('粮道：', laneText, laneColor);
    const morale = Number(army.morale);
    drawRow('姿态：',
      `${summary?.stanceLabel || '——'} · 士气 ${Number.isFinite(morale) ? Math.round(morale) : '—'}`,
      Number.isFinite(morale) && morale <= 30 ? '#e28b7c' : '#d6dbe8');

    // 围城状态（模块 17：无回合限制 + 城墙/城门/先登/粮道状态）
    if (army.siege) {
      const startDay = Math.max(1, Number(army.siege.startDay) || 1);
      const currentDay = Math.max(1, Number(summary?.day) || startDay);
      const elapsed = Math.max(0, currentDay - startDay);
      const phaseLabels = {
        approach: '兵临城下', wall: '拆城墙', wallBreached: '城墙已破',
        firstLanding: '先登攻墙', gate: '攻城门', city: '城内巷战'
      };
      const phase = phaseLabels[army.siege.phase] || '围城';
      const supply = army.siege.supply || null;
      const supplyFlag = supply && supply.aborted ? ' · 后勤断绝' : (supply?.hasRoute === false ? ' · 粮道断' : '');
      drawRow('围城：', `第 ${elapsed + 1} 日 · ${phase}${supplyFlag}${army.siege.intervened === true ? '（介入中）' : ''}`,
        army.siege.intervened === true ? '#e8c766' : (supply?.aborted ? '#e28b7c' : '#e2a85c'));
      const report = Array.isArray(army.siege.report) ? army.siege.report : [];
      const lastLine = report[report.length - 1];
      if (lastLine) drawRow('战报：', typeof lastLine === 'string' ? lastLine : (lastLine.text || ''), '#c9bfa8');
      const interveneW = 120;
      const interveneH = 28;
      const interveneX = rect.x + 14;
      const interveneY = rect.y + rect.h - interveneH - 12;
      ctx.fillStyle = 'rgba(112, 62, 40, 0.95)';
      this._roundRect(ctx, interveneX, interveneY, interveneW, interveneH, 6);
      ctx.fill();
      ctx.strokeStyle = '#c46a4a';
      ctx.lineWidth = 1.5;
      this._roundRect(ctx, interveneX, interveneY, interveneW, interveneH, 6);
      ctx.stroke();
      ctx.fillStyle = '#ffe9d9';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('亲自介入', interveneX + interveneW / 2, interveneY + interveneH / 2 + 1);
      ctx.textAlign = 'left';
      this._overlayRects.push({ type: 'siegeIntervene', x: interveneX, y: interveneY, w: interveneW, h: interveneH, unitId: army.id });
      ctx.restore();
      return;
    }

    // 下达指令按钮 → 收浮层并打开该军团指令环
    const buttonW = 120;
    const buttonH = 28;
    const buttonX = rect.x + 14;
    const buttonY = rect.y + rect.h - buttonH - 12;
    ctx.fillStyle = 'rgba(70, 58, 40, 0.95)';
    this._roundRect(ctx, buttonX, buttonY, buttonW, buttonH, 6);
    ctx.fill();
    ctx.strokeStyle = '#a98a52';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, buttonX, buttonY, buttonW, buttonH, 6);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('下达指令', buttonX + buttonW / 2, buttonY + buttonH / 2 + 1);
    ctx.textAlign = 'left';
    this._overlayRects.push({ type: 'order', x: buttonX, y: buttonY, w: buttonW, h: buttonH });
    ctx.restore();
  }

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
    const rects = this._buttonRects();
    for (const [name, rect] of Object.entries(rects)) {
      if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) return name;
    }
    return null;
  }

  _renderButtons(ctx, panel) {
    const rects = this._buttonRects();
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [name, rect] of Object.entries(rects)) {
      const active = name === 'grid' && this._showGrid;
      ctx.fillStyle = active ? 'rgba(120, 96, 48, 0.98)' : 'rgba(60, 50, 38, 0.95)';
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.fill();
      ctx.strokeStyle = active ? '#f0d9a8' : '#8B7355';
      ctx.lineWidth = 1.5;
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.stroke();
      ctx.fillStyle = active ? '#fff4d6' : '#f0d9a8';
      ctx.fillText(rect.label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 1);
    }
  }

  _renderMap(ctx) {
    const region = this._region();
    if (!region || !Array.isArray(region.coverage) || region.coverage.length === 0) {
      ctx.fillStyle = 'rgba(240, 217, 168, 0.7)';
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('暂无可显示的世界地图', this._viewport.left + this._viewport.width / 2,
        this._viewport.top + this._viewport.height / 2);
      return;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(this._viewport.left, this._viewport.top, this._viewport.width, this._viewport.height);
    ctx.clip();

    const cache = this._staticCanvas;
    if (cache) {
      // 缓存始终是 1 倍图；按当前缩放做源裁剪 + 目标缩放，避免每帧重画整张 2560×1440。
      const zoom = this._zoom;
      const origin = this.mapToScreen(0, 0);
      const dstLeft = Math.max(this._viewport.left, origin.x);
      const dstTop = Math.max(this._viewport.top, origin.y);
      const dstRight = Math.min(this._viewport.left + this._viewport.width, origin.x + cache.width * zoom);
      const dstBottom = Math.min(this._viewport.top + this._viewport.height, origin.y + cache.height * zoom);
      const w = dstRight - dstLeft;
      const h = dstBottom - dstTop;
      if (w > 0 && h > 0) {
        ctx.drawImage(
          cache,
          (dstLeft - origin.x) / zoom,
          (dstTop - origin.y) / zoom,
          w / zoom,
          h / zoom,
          dstLeft,
          dstTop,
          w,
          h
        );
      }
    }

    // 通行色叠加（WorldRouteLayer 派生投影，面板只读快照，不做通行判定）
    this._renderPassability(ctx);
    // 格间网格线：默认显示，1px 细线，不影响命中与拖拽
    this._renderGridLines(ctx, region);

    // 场景锚点标签
    const currentScene = this._currentSceneId();
    const cityScenes = new Set(this._cities.map(city => city.sceneId));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '11px system-ui, sans-serif';
    for (const anchor of region.cells || []) {
      if (!anchor || !anchor.loadable) continue;
      const center = this.worldToMap(
        anchor.offset.x + anchor.worldWidth / 2,
        anchor.offset.y + anchor.worldHeight / 2
      );
      const screen = this.mapToScreen(center.x, center.y);
      if (!this._inViewport(screen.x, screen.y, 24)) continue;
      const isCurrent = anchor.sceneId === currentScene;
      ctx.fillStyle = isCurrent ? '#ffe9b0' : 'rgba(255, 255, 255, 0.55)';
      ctx.fillText(anchor.sceneId, screen.x, screen.y + (cityScenes.has(anchor.sceneId) ? 16 : 0));
    }

    // 城池（有 worldLogic 时由逻辑节点标记接管，避免同一位置双图元互抢命中）
    for (const city of (this._logicNodes.length === 0 ? this._cities : [])) {
      const map = this.worldToMap(city.x, city.y);
      const screen = this.mapToScreen(map.x, map.y);
      if (!this._inViewport(screen.x, screen.y, 40)) continue;
      const color = CITY_FACTION_COLORS[city.factionId] || CITY_DEFAULT_COLOR;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // 旗杆
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y);
      ctx.lineTo(screen.x, screen.y - 22);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y - 22);
      ctx.lineTo(screen.x + 9, screen.y - 18);
      ctx.lineTo(screen.x, screen.y - 14);
      ctx.closePath();
      ctx.fill();
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f7e9c6';
      ctx.textAlign = 'left';
      ctx.fillText(city.name, screen.x + 13, screen.y - 18);
      ctx.textAlign = 'center';
      ctx.font = '11px system-ui, sans-serif';
    }

    // 军团路线与旗子、逻辑节点标记（粮道线压在旗子之下、路线之上）
    this._renderArmyRoutes(ctx);
    this._renderSupplyLanes(ctx);
    this._renderArmyFlags(ctx);
    this._renderLogicMarkers(ctx);
    this._renderNpcMarkers(ctx);

    // 玩家
    const player = this._playerWorldPosition();
    if (player) {
      const map = this.worldToMap(player.x, player.y);
      const screen = this.mapToScreen(map.x, map.y);
      const pulse = (Math.sin(Date.now() / 380) + 1) / 2;
      ctx.strokeStyle = `rgba(89, 217, 107, ${0.25 + pulse * 0.35})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 14 + pulse * 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = PLAYER_COLOR;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();
  }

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
  _renderPassability(ctx) {
    this._refreshPreview();
    const preview = this._preview;
    if (!preview) return;
    for (const edge of preview.edges || []) {
      if (!edge?.fromPosition || !edge?.toPosition) continue;
      const a = this._markerScreen(edge.fromPosition);
      const b = this._markerScreen(edge.toPosition);
      const roadColor = edge.status === 'passable' && edge.roadType
        ? ROAD_TYPE_LINE_COLORS[edge.roadType] || null
        : null;
      ctx.save();
      ctx.setLineDash([5, 6]);
      ctx.strokeStyle = roadColor
        || ROUTE_EDGE_LINE_COLORS[edge.status]
        || 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 行军路线虚线 + 终点圈。 */
  _renderArmyRoutes(ctx) {
    const nodeById = new Map(this._logicNodes.map(node => [node.id, node]));
    for (const army of this._armies) {
      const route = army.route;
      if (!route) continue;
      const points = Array.isArray(route.points) && route.points.length > 1
        ? route.points
        : (route.nodeIds || []).map(id => nodeById.get(String(id))).filter(Boolean);
      if (points.length < 2) continue;
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = this._selected?.id === army.id
        ? '#ffe9b0'
        : 'rgba(240, 217, 168, 0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const first = this._markerScreen(points[0]);
      ctx.moveTo(first.x, first.y);
      for (let index = 1; index < points.length; index += 1) {
        const point = this._markerScreen(points[index]);
        ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
      ctx.restore();

      const last = this._markerScreen(points[points.length - 1]);
      ctx.strokeStyle = '#ffe9b0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(last.x, last.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /**
   * 粮道线（粮道二期 B）：军团 → 补给点路径按三态着色——
   * open 实线绿 / threatened 虚线黄 / cut 红虚线（路径被断）或军团红环（无路径）。
   * 数据全部来自 getArmySummary 摘要（supplyLane.status + supplyPathNodes），面板哑渲染。
   */
  _renderSupplyLanes(ctx) {
    for (const army of this._armies) {
      const summary = this._armySummaryFor(army.id);
      const lane = summary?.supplyLane;
      if (!lane?.status) continue;
      const start = this._markerScreen(army);
      if (!this._inViewport(start.x, start.y, 220)) continue;
      const color = lane.status === 'open' ? '#59d96b'
        : lane.status === 'threatened' ? '#ffb84d'
        : '#e05040';
      const pathNodes = Array.isArray(summary.supplyPathNodes) ? summary.supplyPathNodes : [];
      if (pathNodes.length > 0) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash(lane.status === 'open' ? [] : [6, 4]);
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        for (const node of pathNodes) {
          const point = this._markerScreen(node);
          ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      } else if (lane.status === 'cut') {
        // 无补给点或路径不通：军团位置画红色警示环（不给假路径）
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(start.x, start.y, 15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  /** 军团旗子（位置来自 armyStates，已由逻辑层权威维护）+ 兵力数字 + 状态角标。 */
  _renderArmyFlags(ctx) {
    for (const army of this._armies) {
      const screen = this._markerScreen(army);
      if (!this._inViewport(screen.x, screen.y, 24)) continue;
      const summary = this._armySummaryFor(army.id);
      const color = CITY_FACTION_COLORS[army.factionId] || CITY_DEFAULT_COLOR;
      const selected = this._selected?.id === army.id;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y + 4);
      ctx.lineTo(screen.x, screen.y - 15);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y - 15);
      ctx.lineTo(screen.x + 11, screen.y - 11);
      ctx.lineTo(screen.x, screen.y - 7);
      ctx.closePath();
      ctx.fill();
      const alive = Number(army.aliveCount) || 0;
      const flagName = String(summary?.name || army.name || army.id);
      const flagText = alive > 0 ? `${flagName} ×${alive}` : flagName;
      ctx.fillStyle = selected ? '#fff4d8' : '#e8d5ab';
      ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(flagText, screen.x + 13, screen.y - 11);
      ctx.textAlign = 'center';
      // 状态角标：交战红环（待决遭遇）> 驻守绿点（无执行中指令）；行军沿用路线虚线
      const engaging = army.order?.pendingEncounter != null;
      const executing = army.order?.state === 'executing';
      if (engaging) {
        ctx.strokeStyle = '#e05040';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 13, 0, Math.PI * 2);
        ctx.stroke();
      } else if (!executing && alive > 0) {
        ctx.fillStyle = '#59d96b';
        ctx.beginPath();
        ctx.arc(screen.x - 9, screen.y + 6, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (selected) {
        ctx.strokeStyle = '#ffe9b0';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 12, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  /** 四类逻辑标记：城 / 关 / 桥 / 渡（另有岔路、营寨、粮仓、粮田）。 */
  _renderLogicMarkers(ctx) {
    if (this._logicNodes.length === 0) return;
    for (const node of this._logicNodes) {
      const screen = this._markerScreen(node);
      if (!this._inViewport(screen.x, screen.y, 24)) continue;
      const color = CITY_FACTION_COLORS[node.factionId] || CITY_DEFAULT_COLOR;
      const half = 8;
      ctx.fillStyle = 'rgba(20, 16, 12, 0.85)';
      ctx.fillRect(screen.x - half, screen.y - half, half * 2, half * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(screen.x - half, screen.y - half, half * 2, half * 2);
      ctx.fillStyle = color;
      ctx.font = 'bold 9px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(NODE_KIND_GLYPHS[node.kind] || '·', screen.x, screen.y + 1);
      ctx.fillStyle = '#f7e9c6';
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(node.name || '', screen.x + half + 3, screen.y - 2);
      // 补给点存量小字（粮道二期 B）：军营/粮仓/城池显示「粮 N」，容量满 N/M
      const stock = this._providers.getSupplyStock?.(node.id) || null;
      if (stock?.food != null) {
        ctx.fillStyle = stock.food > 0 ? 'rgba(240, 217, 168, 0.85)' : 'rgba(224, 80, 64, 0.9)';
        ctx.font = '9px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillText(
          stock.capacity != null ? `粮 ${stock.food}/${stock.capacity}` : `粮 ${stock.food}`,
          screen.x + half + 3,
          screen.y + 10
        );
      }
      ctx.textAlign = 'center';
    }
  }

  /** 建筑 NPC 标记：已解锁实心可点，未解锁置灰（点击由宿主给「先到实地」提示）。 */
  _renderNpcMarkers(ctx) {
    for (const npc of this._npcs) {
      const screen = this._markerScreen(npc);
      if (!this._inViewport(screen.x, screen.y, 30)) continue;
      const color = npc.unlocked ? '#ffe9b0' : 'rgba(240, 217, 168, 0.28)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.stroke();
      if (npc.unlocked) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = color;
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(npc.name || '', screen.x + 13, screen.y - 2);
      ctx.textAlign = 'center';
    }
  }

  /** 拖旗行军预览（模块 15 · M15-4）：从军团旗到目标的虚线 + 落点环。 */
  _renderMarchDrag(ctx) {
    const drag = this._marchDrag;
    if (!drag?.marker || !drag.target) return;
    const from = this._markerScreen(drag.marker);
    const map = this.worldToMap(drag.target.x, drag.target.y);
    const to = this.mapToScreen(map.x, map.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(this._viewport.left, this._viewport.top, this._viewport.width, this._viewport.height);
    ctx.clip();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = '#ffe08a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(to.x, to.y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffe08a';
    ctx.font = 'bold 11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('拖令行军', to.x, to.y - 14);
    ctx.restore();
  }

  _renderCommandRing(ctx) {
    if (this._ring.visible) this._ring.render(ctx);
    if (!this._pendingOrder) return;
    // 待选目标提示（纯提示文案，不参与任何通行判定）
    const view = this._viewport;
    ctx.save();
    ctx.fillStyle = 'rgba(24, 20, 15, 0.86)';
    this._roundRect(ctx, view.left + view.width / 2 - 130, view.top + 8, 260, 26, 6);
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1;
    this._roundRect(ctx, view.left + view.width / 2 - 130, view.top + 8, 260, 26, 6);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.font = '13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('点击目标地点下达指令', view.left + view.width / 2, view.top + 21);
    ctx.restore();
  }

  // ─── 四选确认框（4C）──────────────────────────────────────

  /**
   * 遭遇确认框（撞见时弹，不是判定后直接结算）。
   * 纯展示 + 命中表：后果说明与置灰只读 `encounter.available`，不做任何结算。
   */
  _renderEncounter(ctx, panel) {
    const encounter = this._providers.getPendingEncounter?.() || null;
    this._encounterRects = [];
    if (!encounter) return;

    const cardW = Math.min(580, Math.max(360, panel.w - 96));
    const cardH = 272;
    const cardX = panel.x + (panel.w - cardW) / 2;
    const cardY = panel.y + (panel.h - cardH) / 2;

    ctx.save();
    ctx.fillStyle = 'rgba(6, 5, 4, 0.58)';
    ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
    ctx.fillStyle = 'rgba(30, 25, 18, 0.98)';
    this._roundRect(ctx, cardX, cardY, cardW, cardH, 12);
    ctx.fill();
    ctx.strokeStyle = '#c9a15a';
    ctx.lineWidth = 2;
    this._roundRect(ctx, cardX, cardY, cardW, cardH, 12);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 20px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillText('遭遇敌军', cardX + 20, cardY + 30);

    const kindLabel = encounter.kind === 'city'
      ? '攻城'
      : (encounter.kind === 'pass' ? '关隘' : (encounter.kind === 'banditLair' ? '剿匪' : '野战'));
    const node = (this._logicNodes || []).find(entry => entry && entry.id === encounter.nodeId);
    const targetName = node?.name ? ` · ${node.name}` : '';
    ctx.fillStyle = '#c9bfa8';
    ctx.font = '13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillText(`${kindLabel}${targetName} · ${encounter.unitId || ''}`, cardX + 20, cardY + 56);

    // 超时倒计时（到点由场景层默认撤退；这里只画剩余量）
    const total = Math.max(1, Number(encounter.expiresAt) - Number(encounter.createdAt) || 8000);
    const ratio = Math.max(0, Math.min(1, (Number(encounter.remainingMs) || 0) / total));
    const barW = cardW - 40;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(cardX + 20, cardY + 70, barW, 6);
    ctx.fillStyle = ratio < 0.3 ? '#d64a3c' : '#c9a15a';
    ctx.fillRect(cardX + 20, cardY + 70, barW * ratio, 6);

    const options = [
      { choice: 'ambush', label: '埋伏', hint: '先手 · 消耗 1 刻 · 攻方加成' },
      { choice: 'detour', label: '绕道', hint: '不战 · 不耗刻 · 改走替代路线' },
      { choice: 'fight', label: '战斗', hint: '公式结算 · 败则强制撤退' },
      { choice: 'retreat', label: '撤退', hint: '不战 · 消耗 1 刻 · 士气与位置代价' }
    ];
    const buttonW = (cardW - 60) / 2;
    const buttonH = 52;
    options.forEach((option, index) => {
      const x = cardX + 20 + (index % 2) * (buttonW + 20);
      const y = cardY + 96 + Math.floor(index / 2) * (buttonH + 14);
      const enabled = encounter.available?.[option.choice] !== false;
      ctx.fillStyle = enabled ? 'rgba(70, 58, 40, 0.95)' : 'rgba(52, 48, 42, 0.6)';
      this._roundRect(ctx, x, y, buttonW, buttonH, 8);
      ctx.fill();
      ctx.strokeStyle = enabled ? '#a98a52' : 'rgba(120, 112, 100, 0.5)';
      ctx.lineWidth = 1.5;
      this._roundRect(ctx, x, y, buttonW, buttonH, 8);
      ctx.stroke();
      ctx.fillStyle = enabled ? '#f0d9a8' : 'rgba(190, 182, 165, 0.45)';
      ctx.font = 'bold 15px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillText(option.label, x + 14, y + 18);
      ctx.fillStyle = enabled ? '#c9bfa8' : 'rgba(190, 182, 165, 0.35)';
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillText(enabled ? option.hint : '当前不可用', x + 14, y + 38);
      this._encounterRects.push({ x, y, w: buttonW, h: buttonH, choice: option.choice, enabled });
    });

    ctx.restore();
  }

  _encounterAt(x, y) {
    for (const rect of this._encounterRects) {
      if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) return rect;
    }
    return null;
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
    const inside = r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    const rect = this._minimapRect();
    if (this._minimapCollapsed) return inside(rect) ? 'toggle' : null;
    if (inside(this._minimapToggleRect())) return 'toggle';
    return inside(rect) ? 'body' : null;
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
  _renderZoomBadge(ctx, panel) {
    if (!(this._baseMapWidth > 0)) return;
    const allRect = this._buttonRects().all;
    if (!allRect) return;
    const text = `缩放 ${Math.round(this._zoom * 100)}% · 视野 ${Math.round(this._visibleAreaRatio() * 100)}%`;
    ctx.save();
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    const padX = 10;
    const h = 22;
    const w = Math.ceil(ctx.measureText(text).width + padX * 2);
    const x = allRect.x - 8 - w;
    const y = allRect.y + (allRect.h - h) / 2;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = 'rgba(60, 50, 38, 0.7)';
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
    ctx.restore();
  }

  /** 位置标签（视口左上）：最近地标名 + 视野占比。 */
  _renderLocationBadge(ctx) {
    if (!(this._baseMapWidth > 0)) return;
    const view = this._viewport;
    const centerWorld = this._screenToWorld(view.left + view.width / 2, view.top + view.height / 2);
    let name = '';
    if (centerWorld) {
      let best = null;
      let bestDist = Infinity;
      const consider = (list) => {
        for (const entry of Array.isArray(list) ? list : []) {
          if (!entry) continue;
          const ex = Number(entry.x);
          const ey = Number(entry.y);
          if (!Number.isFinite(ex) || !Number.isFinite(ey)) continue;
          const d = (ex - centerWorld.x) ** 2 + (ey - centerWorld.y) ** 2;
          if (d < bestDist) { bestDist = d; best = entry; }
        }
      };
      consider(this._logicNodes);
      consider(this._cities);
      name = best?.name ? String(best.name) : '';
    }
    const text = `${name || '当前区域'}周边 · 视野 ${Math.round(this._visibleAreaRatio() * 100)}%`;
    ctx.save();
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    const dot = 6;
    const padX = 9;
    const gap = 6;
    const h = 22;
    const w = Math.ceil(padX * 2 + dot + gap + ctx.measureText(text).width);
    const x = view.left + 12;
    const y = view.top + 12;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = 'rgba(20, 17, 12, 0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.8)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.stroke();
    ctx.fillStyle = '#ffe9b0';
    ctx.beginPath();
    ctx.arc(x + padX + dot / 2, y + h / 2, dot / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f0d9a8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX + dot + gap, y + h / 2 + 0.5);
    ctx.restore();
  }

  /** 右下鹰眼小地图：全图缩略 + 据点/军团/玩家点位 + 金色视野框 + 折叠钮。 */
  _renderMinimap(ctx) {
    if (!(this._baseMapWidth > 0)) return;
    const rect = this._minimapRect();
    ctx.save();
    if (this._minimapCollapsed) {
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.fillStyle = 'rgba(20, 15, 10, 0.90)';
      ctx.fill();
      ctx.strokeStyle = '#8B7355';
      ctx.lineWidth = 2;
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.stroke();
      ctx.fillStyle = '#f0d9a8';
      ctx.font = 'bold 14px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('图', rect.x + rect.w / 2, rect.y + rect.h / 2 + 1);
      ctx.restore();
      return;
    }

    // 背板 + 圆角裁剪
    ctx.save();
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
    ctx.fillStyle = 'rgba(20, 15, 10, 0.90)';
    ctx.fill();
    ctx.clip();

    // 全图缩略底图（复用静态地图缓存，cover 裁剪）
    const cache = this._staticCanvas;
    const cw = cache ? (cache.width || 0) : 0;
    const ch = cache ? (cache.height || 0) : 0;
    if (cw > 0 && ch > 0) {
      const scale = Math.max(rect.w / cw, rect.h / ch);
      const sw = rect.w / scale;
      const sh = rect.h / scale;
      ctx.drawImage(cache, (cw - sw) / 2, (ch - sh) / 2, sw, sh, rect.x, rect.y, rect.w, rect.h);
    }
    ctx.fillStyle = 'rgba(10, 8, 6, 0.22)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    // 世界坐标 → 小地图像素
    const toMini = (wx, wy) => {
      const map = this.worldToMap(wx, wy);
      return {
        x: rect.x + (map.x / Math.max(1, this._mapWidth)) * rect.w,
        y: rect.y + (map.y / Math.max(1, this._mapHeight)) * rect.h
      };
    };
    const insideRect = p => p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
    const drawSite = (entry) => {
      if (!entry) return;
      const wx = Number(entry.x);
      const wy = Number(entry.y);
      if (!Number.isFinite(wx) || !Number.isFinite(wy)) return;
      const p = toMini(wx, wy);
      if (!insideRect(p)) return;
      ctx.fillStyle = CITY_FACTION_COLORS[entry.factionId] || CITY_DEFAULT_COLOR;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - 2, p.y - 2, 4, 4);
    };
    for (const node of this._logicNodes) drawSite(node);
    for (const city of (this._logicNodes.length === 0 ? this._cities : [])) drawSite(city);

    const playerFaction = this._providers.getPlayerFactionId?.() || null;
    for (const army of this._armies) {
      const p = toMini(army.x, army.y);
      if (!insideRect(p)) continue;
      const own = playerFaction != null && String(army.factionId || '') === String(playerFaction);
      const selected = this._selected?.id === army.id;
      ctx.fillStyle = own ? '#e8c25a' : (CITY_FACTION_COLORS[army.factionId] || '#5b8fc9');
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? 3 : 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (selected) {
        ctx.strokeStyle = '#ffe9b0';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const player = this._playerWorldPosition();
    if (player) {
      const p = toMini(player.x, player.y);
      if (insideRect(p)) {
        ctx.fillStyle = '#59d96b';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 当前视野框：金色 + 10% 填充 + 左上/右下角标
    if (this._mapWidth > 0 && this._mapHeight > 0) {
      const rx = rect.x + (this._scrollX / this._mapWidth) * rect.w;
      const ry = rect.y + (this._scrollY / this._mapHeight) * rect.h;
      const rw = (this._viewport.width / this._mapWidth) * rect.w;
      const rh = (this._viewport.height / this._mapHeight) * rect.h;
      const left = Math.max(rect.x, Math.min(rect.x + rect.w, rx));
      const top = Math.max(rect.y, Math.min(rect.y + rect.h, ry));
      const right = Math.max(rect.x, Math.min(rect.x + rect.w, rx + rw));
      const bottom = Math.max(rect.y, Math.min(rect.y + rect.h, ry + rh));
      const vw = Math.max(2, right - left);
      const vh = Math.max(2, bottom - top);
      ctx.fillStyle = 'rgba(255, 233, 176, 0.10)';
      ctx.fillRect(left, top, vw, vh);
      ctx.strokeStyle = '#ffe9b0';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(left + 0.75, top + 0.75, Math.max(1, vw - 1.5), Math.max(1, vh - 1.5));
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(left, top + 7);
      ctx.lineTo(left, top);
      ctx.lineTo(left + 7, top);
      ctx.moveTo(right, bottom - 7);
      ctx.lineTo(right, bottom);
      ctx.lineTo(right - 7, bottom);
      ctx.stroke();
    }
    ctx.restore();

    // 外框描边
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 左上标题「全图」
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 10px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 3;
    ctx.fillText('全图', rect.x + 8, rect.y + 6);
    ctx.shadowBlur = 0;

    // 右上折叠钮 ▾
    const btn = this._minimapToggleRect();
    this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 4);
    ctx.fillStyle = 'rgba(20, 15, 10, 0.9)';
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1;
    this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 4);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('▾', btn.x + btn.w / 2, btn.y + btn.h / 2 + 1);
    ctx.restore();
  }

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
    for (const rect of this._barButtonRects()) {
      if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
        return rect.disabled ? { type: 'bar' } : { type: 'button', key: rect.key };
      }
    }
    const bar = this._bottomBarRect();
    if (x >= bar.x && x <= bar.x + bar.w && y >= bar.y && y <= bar.y + bar.h) return { type: 'bar' };
    return null;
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

  _drawerHitAt(x, y) {
    if (!this.visible || !this._activeDrawer) return null;
    const rect = this._drawerRect();
    if (x < rect.x || x > rect.x + rect.w || y < rect.y || y > rect.y + rect.h) return null;
    for (const item of this._drawerRects) {
      if (x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h) return item;
    }
    return { type: 'body', action: null };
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
    this._ring.close();
    this._overlay = null;
    this._pendingOrder = null;
    return true;
  }

  /** 抽屉内可点区域动作分发（按钮/行/关闭/快捷面板）。 */
  _handleDrawerHit(hit) {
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
    if (action === 'armyRow') {
      this._toggleArmySelection(hit.id);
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
    if (!marker) return false;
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

  _renderBottomBar(ctx, panel) {
    const bar = this._bottomBarRect();
    ctx.save();
    ctx.fillStyle = 'rgba(16, 13, 10, 0.92)';
    ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bar.x + PAD, bar.y + 0.5);
    ctx.lineTo(bar.x + bar.w - PAD, bar.y + 0.5);
    ctx.stroke();

    const rects = this._barButtonRects();
    for (const rect of rects) {
      const active = this._activeDrawer === rect.key;
      // 与 ARPG IconButton 同一套外观：直角方钮、暗底 rgba(40,40,40,0.85)、2px #888 边、HudIconPainter 矢量图标 + 底部 Arial 标签
      ctx.fillStyle = rect.disabled ? 'rgba(40, 40, 40, 0.55)'
        : (active ? 'rgba(80, 68, 46, 0.95)' : 'rgba(40, 40, 40, 0.85)');
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeStyle = rect.disabled ? 'rgba(120, 120, 120, 0.6)' : (active ? '#ffd479' : '#888');
      ctx.lineWidth = 2;
      ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      // 图标定位/尺寸与 IconButton._renderStaticChrome 一致（cy - h*0.12, 边长 h*0.62）
      ctx.save();
      if (rect.disabled) ctx.globalAlpha = 0.35;
      HudIconPainter.draw(ctx, rect.icon, cx, cy - rect.h * 0.12, Math.floor(rect.h * 0.62));
      ctx.restore();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${Math.floor(rect.h * 0.22)}px Arial`;
      ctx.fillStyle = rect.disabled ? 'rgba(221, 221, 221, 0.4)' : '#dddddd';
      ctx.fillText(rect.label, cx, cy + rect.h * 0.3);

      if (rect.disabled) {
        // 顶部「建设中」条（P1 置灰不可点、不响应）
        ctx.fillStyle = 'rgba(96, 52, 36, 0.95)';
        ctx.fillRect(rect.x + 1, rect.y + 1, rect.w - 2, 13);
        ctx.fillStyle = '#f0c9a8';
        ctx.font = 'bold 8.5px system-ui, "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('建设中', cx, rect.y + 7.5);
      } else {
        const badge = this._barBadge(rect.key);
        if (badge > 0) {
          const bx = rect.x + rect.w - 5;
          const by = rect.y + 6;
          ctx.beginPath();
          ctx.arc(bx, by, 7, 0, Math.PI * 2);
          ctx.fillStyle = rect.key === 'army' ? '#e8c25a' : '#c9442f';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = rect.key === 'army' ? '#1c1710' : '#fff3e0';
          ctx.font = 'bold 9px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badge > 9 ? '9+' : String(badge), bx, by + 0.5);
        }
      }
    }
    this._renderLegend(ctx, panel, rects);
    ctx.restore();
  }

  /** 底栏右侧：地形图例 + 操作提示（空间不足时自动让位不画）。 */
  _renderLegend(ctx, panel, barButtons = null) {
    const bar = this._bottomBarRect();
    const buttons = Array.isArray(barButtons) ? barButtons : this._barButtonRects();
    const lastButton = buttons[buttons.length - 1] || null;
    const buttonsEnd = lastButton ? lastButton.x + lastButton.w : panel.x + PAD;
    const items = [
      { color: TERRAIN_COLORS.mountain, label: '山脉' },
      { color: TERRAIN_COLORS.forest, label: '森林' },
      { color: TERRAIN_COLORS.yellowRiver, label: '河流' },
      { color: TERRAIN_COLORS.plain, label: '平原' }
      // 通行状态格子底色已移除：通行关系由编辑器配置的路径边线表达，图例不再列出五态色块
    ];
    const hint = 'M / ESC 关闭地图 → 回到当前 ARPG 场景 · 拖动查看 · 滚轮/＋－缩放';
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'middle';
    let legendW = 0;
    for (const item of items) legendW += 20 + ctx.measureText(item.label).width + 18;
    legendW = Math.max(0, legendW - 18);
    const hintW = ctx.measureText(hint).width;
    const blockW = Math.max(legendW, hintW);
    const right = bar.x + bar.w - PAD;
    const x0 = right - blockW;
    if (x0 < buttonsEnd + 16) return;
    let x = x0;
    const legendY = bar.y + 23;
    ctx.textAlign = 'left';
    for (const item of items) {
      ctx.fillStyle = item.color;
      ctx.fillRect(x, legendY - 6, 14, 12);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, legendY - 6, 14, 12);
      ctx.fillStyle = '#cbb98f';
      ctx.fillText(item.label, x + 20, legendY);
      x += 20 + ctx.measureText(item.label).width + 18;
    }
    ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
    ctx.textAlign = 'right';
    ctx.fillText(hint, right, bar.y + 46);
  }

  _drawerMeta(kind) {
    switch (kind) {
      case 'army': return { title: '我的军团', hint: '点军团行勾选多选 · 再点取消 · 底部条批量下令' };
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
  _renderDrawer(ctx) {
    this._drawerRects = [];
    const kind = this._activeDrawer;
    if (!kind) return;
    const rect = this._drawerRect();
    const meta = this._drawerMeta(kind);
    const status = this._drawerStatusText(kind);
    const scrollTop = Math.max(0, this._drawerScrollTop);
    ctx.save();

    // 背板 + 阴影 + 金边
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.fillStyle = 'rgba(24, 20, 15, 0.955)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.stroke();

    // 标题 + 状态 + 关闭钮
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 15px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.fillText(meta.title, rect.x + 14, rect.y + 20);
    const closeRect = { x: rect.x + rect.w - 14 - 22, y: rect.y + 9, w: 22, h: 22 };
    if (status) {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#c9bfa8';
      ctx.textAlign = 'right';
      ctx.fillText(status, closeRect.x - 8, rect.y + 21, Math.max(40, closeRect.x - 8 - rect.x - 86));
    }
    ctx.fillStyle = 'rgba(120, 40, 40, 0.85)';
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.stroke();
    ctx.fillStyle = '#ffe9e9';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✕', closeRect.x + closeRect.w / 2, closeRect.y + closeRect.h / 2 + 1);
    this._drawerRects.push({ type: 'item', ...closeRect, action: 'close' });

    // 标题分隔线
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rect.x + 12, rect.y + 43.5);
    ctx.lineTo(rect.x + rect.w - 12, rect.y + 43.5);
    ctx.stroke();

    const clipTop = rect.y + 46;
    const clipBottom = rect.y + rect.h - 24;
    const startY = rect.y + 54 - scrollTop;
    const area = {
      x: rect.x + 14,
      w: rect.w - 28 - 6,
      top: startY,
      clipTop,
      clipBottom
    };
    const register = (x, y, w, h, action, extra = {}) => {
      if (y + h < clipTop || y > clipBottom) return;
      this._drawerRects.push({ type: 'item', x, y, w, h, action, ...extra });
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x + 1, clipTop, rect.w - 2, Math.max(1, clipBottom - clipTop));
    ctx.clip();

    let endY = startY;
    if (kind === 'army') endY = this._drawArmyDrawerContent(ctx, area, register);
    else if (kind === 'site') endY = this._drawSiteDrawerContent(ctx, area, register);
    else if (kind === 'military') endY = this._drawMilitaryDrawerContent(ctx, area, register);
    else if (kind === 'personnel') endY = this._drawPersonnelDrawerContent(ctx, area, register);
    else if (kind === 'system') endY = this._drawSystemDrawerContent(ctx, area, register);
    ctx.restore();

    // 滚动高度统计与夹紧（下一帧生效，单帧误差可接受）
    const contentHeight = Math.max(0, endY - startY);
    const viewHeight = Math.max(1, clipBottom - clipTop);
    this._drawerMaxScroll = Math.max(0, contentHeight - viewHeight + 4);
    if (this._drawerScrollTop > this._drawerMaxScroll) this._drawerScrollTop = this._drawerMaxScroll;

    // 滚动条
    if (this._drawerMaxScroll > 0) {
      const trackX = rect.x + rect.w - 8;
      const trackY = clipTop + 4;
      const trackH = Math.max(10, viewHeight - 8);
      const thumbH = Math.max(18, Math.round(trackH * Math.min(1, viewHeight / Math.max(viewHeight, contentHeight))));
      const thumbY = trackY + Math.round((trackH - thumbH) * Math.min(1, this._drawerScrollTop / this._drawerMaxScroll));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      this._roundRect(ctx, trackX, trackY, 3, trackH, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(240, 217, 168, 0.5)';
      this._roundRect(ctx, trackX, thumbY, 3, thumbH, 2);
      ctx.fill();
    }

    // 底部提示
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.7)';
    ctx.fillText(meta.hint, rect.x + 14, rect.y + rect.h - 13, rect.w - 28);
    ctx.restore();
  }

  /** 抽屉内小按钮（暗底金边，与军团浮层按钮同观感）。 */
  _drawDrawerButton(ctx, x, y, w, h, label, active = false) {
    this._roundRect(ctx, x, y, w, h, 6);
    ctx.fillStyle = active ? 'rgba(70, 58, 40, 0.95)' : 'rgba(48, 40, 30, 0.95)';
    ctx.fill();
    ctx.strokeStyle = active ? '#ffe9b0' : '#a98a52';
    ctx.lineWidth = 1.3;
    this._roundRect(ctx, x, y, w, h, 6);
    ctx.stroke();
    ctx.fillStyle = active ? '#fff4d6' : '#f0d9a8';
    ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 0.5, Math.max(10, w - 8));
  }

  /** 军团抽屉：己方军团列表（主将/兵力/士气/军令/粮道）+ 快捷入口。 */
  _drawArmyDrawerContent(ctx, area, register) {
    let y = area.top;
    const x = area.x;
    const w = area.w;
    const armies = this._ownArmies();
    const totalAlive = armies.reduce((sum, army) => sum + (Number(army.aliveCount) || 0), 0);
    const moraleValues = armies.map(army => Number(army.morale)).filter(Number.isFinite);
    const avgMorale = moraleValues.length
      ? Math.round(moraleValues.reduce((sum, value) => sum + value, 0) / moraleValues.length)
      : null;
    const warningCount = armies.filter(army => {
      const lane = this._armySummaryFor(army.id)?.supplyLane?.status;
      return lane === 'threatened' || lane === 'cut';
    }).length;
    const summaryText = `总兵力 ${totalAlive}`
      + (avgMorale != null ? ` · 均士气 ${avgMorale}` : '')
      + (warningCount > 0 ? ` · 粮道告警 ${warningCount}` : '');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#c9bfa8';
    ctx.fillText(summaryText, x, y + 8, w);
    y += 24;

    if (armies.length === 0) {
      ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
      ctx.fillText('暂无己方军团', x, y + 16, w);
      y += 44;
    } else {
      const rowH = 58;
      const selectionIds = this._selection ? Array.from(this._selection) : [];
      armies.forEach((army, index) => {
        const summary = this._armySummaryFor(army.id);
        const selectionOrder = selectionIds.indexOf(String(army.id));
        const selected = selectionOrder >= 0;
        this._roundRect(ctx, x, y, w, rowH, 6);
        ctx.fillStyle = selected ? 'rgba(70, 58, 40, 0.95)' : 'rgba(40, 34, 26, 0.92)';
        ctx.fill();
        ctx.strokeStyle = selected ? '#ffe9b0' : 'rgba(139, 115, 85, 0.65)';
        ctx.lineWidth = selected ? 1.5 : 1;
        this._roundRect(ctx, x, y, w, rowH, 6);
        ctx.stroke();

        // 序号/勾选徽标（多选顺序；未选显示列表序号）
        const cx = x + 22;
        const cy = y + rowH / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 11, 0, Math.PI * 2);
        ctx.fillStyle = selected ? 'rgba(120, 96, 48, 0.98)' : 'rgba(90, 74, 48, 0.95)';
        ctx.fill();
        ctx.strokeStyle = selected ? '#ffe9b0' : '#a98a52';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = selected ? '#fff4d6' : '#f0d9a8';
        ctx.font = 'bold 11px system-ui, "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(selected ? String(selectionOrder + 1) : String(index + 1), cx, cy + 0.5);

        // 名称 + 主将（左）
        const textX = x + 42;
        const nameMaxW = Math.max(40, w - 42 - 92);
        const name = String(summary?.name || army.name || army.id);
        ctx.textAlign = 'left';
        ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#f0d9a8';
        ctx.fillText(name, textX, y + 16, nameMaxW);
        const nameW = Math.min(nameMaxW, ctx.measureText(name).width);
        if (summary?.commanderText) {
          ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = '#c9bfa8';
          ctx.fillText(`主将 ${summary.commanderText}`, textX + nameW + 8, y + 17,
            Math.max(1, w - 42 - 92 - nameW - 8));
        }

        // 兵力 alive / capacity（右）
        const capacity = Number(summary?.capacity);
        const alive = Number(army.aliveCount) || 0;
        ctx.textAlign = 'right';
        let rightCursor = x + w - 10;
        if (Number.isFinite(capacity) && capacity > 0) {
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = 'rgba(203, 185, 143, 0.7)';
          const capText = `/${Math.round(capacity)}`;
          ctx.fillText(capText, rightCursor, y + 17);
          rightCursor -= ctx.measureText(capText).width + 1;
        }
        ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = alive > 0 ? '#e9e9e9' : '#e28b7c';
        ctx.fillText(String(alive), rightCursor, y + 17);

        // 指令行（左）+ 粮道告警后缀
        const laneStatus = summary?.supplyLane?.status || null;
        let orderText = this._armyOrderText(army);
        if (laneStatus === 'cut') orderText += ' · 粮道切断';
        else if (laneStatus === 'threatened') orderText += ' · 粮道受胁';
        ctx.textAlign = 'left';
        ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = laneStatus === 'cut' ? '#e28b7c'
          : (laneStatus === 'threatened' ? '#e8c766' : (army.order ? '#8fd6a1' : '#a89f8e'));
        ctx.fillText(orderText, textX, y + 36, Math.max(40, w - 42 - 90));

        // 士气条（右，指令行同高）
        const moraleValue = Number(army.morale);
        if (Number.isFinite(moraleValue)) {
          const morale = Math.max(0, Math.min(100, moraleValue));
          const barW = 70;
          const barH = 5;
          const bx = x + w - 10 - barW;
          const by = y + 34;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
          ctx.fillRect(bx, by, barW, barH);
          ctx.fillStyle = morale >= 60 ? '#6fbf73' : (morale >= 30 ? '#e8c766' : '#d64a3c');
          ctx.fillRect(bx, by, Math.max(2, barW * morale / 100), barH);
        }

        // 存粮可支天数（第三行）
        const rawDays = summary?.supplyDays;
        if (rawDays != null && Number.isFinite(Number(rawDays))) {
          ctx.textAlign = 'left';
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = 'rgba(203, 185, 143, 0.65)';
          ctx.fillText(`存粮可支 ${Math.max(0, Math.round(Number(rawDays) * 10) / 10)} 日`,
            textX, y + 51, Math.max(40, w - 52));
        }

        register(x, y, w, rowH, 'armyRow', { id: army.id });
        y += rowH + 8;
      });
    }

    y += 6;
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + w, y + 0.5);
    ctx.stroke();
    y += 12;

    const buttons = [
      { label: '军团面板', kind: 'legion' },
      { label: '亲卫队', kind: 'companion' },
      { label: '战报', kind: 'battleReport' }
    ];
    const gap = 8;
    const bw = (w - gap * (buttons.length - 1)) / buttons.length;
    const bh = 28;
    buttons.forEach((button, index) => {
      const bx = x + index * (bw + gap);
      this._drawDrawerButton(ctx, bx, y, bw, bh, button.label);
      register(bx, y, bw, bh, 'openPanel', { kind: button.kind });
    });
    y += bh + 8;
    return y;
  }

  /** 据点抽屉：己方据点列表 + 选中详情（等级/民心/耐久/库存/日产出）+ 定位。 */
  _drawSiteDrawerContent(ctx, area, register) {
    let y = area.top;
    const x = area.x;
    const w = area.w;
    const sites = this._ownSites();
    if (sites.length === 0) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
      ctx.fillText('暂无己方据点', x, y + 16, w);
      return y + 40;
    }
    if (!sites.some(site => String(site.id) === String(this._siteSelectedId))) {
      this._siteSelectedId = String(sites[0].id);
    }
    const getStock = site => {
      try {
        return this._providers.getSupplyStock?.(site.id) || null;
      } catch {
        return null;
      }
    };
    const stockText = stock => {
      if (!stock || !Number.isFinite(Number(stock.food))) return '粮 ——';
      const food = Math.max(0, Math.floor(Number(stock.food)));
      const cap = Number(stock.capacity);
      return Number.isFinite(cap) && cap > 0 ? `粮 ${food}/${Math.round(cap)}` : `粮 ${food}`;
    };

    const rowH = 44;
    for (const site of sites) {
      const selected = String(site.id) === String(this._siteSelectedId);
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.fillStyle = selected ? 'rgba(70, 58, 40, 0.95)' : 'rgba(40, 34, 26, 0.92)';
      ctx.fill();
      ctx.strokeStyle = selected ? '#ffe9b0' : 'rgba(139, 115, 85, 0.65)';
      ctx.lineWidth = selected ? 1.5 : 1;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.stroke();

      this._roundRect(ctx, x + 8, y + 9, 26, 26, 5);
      ctx.fillStyle = 'rgba(60, 50, 38, 0.95)';
      ctx.fill();
      ctx.strokeStyle = '#a98a52';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x + 8, y + 9, 26, 26, 5);
      ctx.stroke();
      ctx.fillStyle = '#f0d9a8';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(NODE_KIND_GLYPHS[site.kind] || '点', x + 21, y + 22.5);

      ctx.textAlign = 'left';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(String(site.name || site.id), x + 42, y + 15, Math.max(40, w - 42 - 80));
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
      ctx.fillText(`${NODE_KIND_LABELS[site.kind] || '据点'} · 己方`, x + 42, y + 31, Math.max(40, w - 42 - 80));

      ctx.textAlign = 'right';
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e8c25a';
      ctx.fillText(stockText(getStock(site)), x + w - 8, y + 22, 74);

      register(x, y, w, rowH, 'siteRow', { id: site.id });
      y += rowH + 6;
    }

    y += 4;
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + w, y + 0.5);
    ctx.stroke();
    y += 12;

    // 选中据点详情
    const site = sites.find(entry => String(entry.id) === String(this._siteSelectedId)) || sites[0];
    const stock = getStock(site);
    const states = this._cityStates();
    const state = states.find(entry => site.refId != null && String(entry?.id) === String(site.refId))
      || states.find(entry => String(entry?.nodeId) === String(site.id))
      || states.find(entry => String(entry?.id) === String(site.id))
      || null;
    const rows = [];
    rows.push(['类型', NODE_KIND_LABELS[site.kind] || '据点']);
    rows.push(['归属', '己方']);
    if (stock && Number.isFinite(Number(stock.food))) {
      rows.push(['粮草库存', stockText(stock).replace(/^粮 /, '')]);
    } else if (state?.resources && Number.isFinite(Number(state.resources.food))) {
      rows.push(['粮草库存', String(Math.max(0, Math.floor(Number(state.resources.food))))]);
    } else {
      rows.push(['粮草库存', '——']);
    }
    if (state) {
      if (Number.isFinite(Number(state.buildingLevel))) {
        rows.push(['治所等级', `Lv.${Math.floor(Number(state.buildingLevel))}`]);
      }
      if (Number.isFinite(Number(state.morale))) rows.push(['民心', String(Math.floor(Number(state.morale)))]);
      if (Number.isFinite(Number(state.damageRatio))) {
        rows.push(['耐久', `${Math.round((1 - Number(state.damageRatio)) * 100)}%`]);
      }
      const res = state.resources && typeof state.resources === 'object' ? state.resources : null;
      if (res) {
        if (Number.isFinite(Number(res.coin))) rows.push(['铜钱', String(Math.floor(Number(res.coin)))]);
        if (Number.isFinite(Number(res.wood))) rows.push(['木材', String(Math.floor(Number(res.wood)))]);
        if (Number.isFinite(Number(res.iron))) rows.push(['铁料', String(Math.floor(Number(res.iron)))]);
      }
      const prod = state.production && typeof state.production === 'object' ? state.production : null;
      if (prod) {
        const parts = Object.entries(prod)
          .filter(([, value]) => Number.isFinite(Number(value)) && Number(value) !== 0)
          .map(([key, value]) => `${RESOURCE_SHORT_LABELS[key] || key} ${Number(value) >= 0 ? '+' : ''}${Math.round(Number(value))}`);
        if (parts.length > 0) rows.push(['日产出', parts.join(' · ')]);
      }
      if (state.destroyed === true) rows.push(['状态', '已摧毁']);
      else if (state.breached === true) rows.push(['状态', '关隘已破']);
      else if (state.active === false) rows.push(['状态', '已剿灭']);
    }
    const detailH = 46 + rows.length * 20 + 42;
    this._roundRect(ctx, x, y, w, detailH, 8);
    ctx.fillStyle = 'rgba(40, 34, 26, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.65)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, x, y, w, detailH, 8);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 14px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.fillText(String(site.name || site.id), x + 12, y + 20, Math.max(40, w - 96));
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8fd6a1';
    ctx.fillText('己方', x + w - 12, y + 20);

    let rowY = y + 45;
    ctx.textAlign = 'left';
    for (const [label, value] of rows) {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(240, 217, 168, 0.85)';
      ctx.fillText(label, x + 12, rowY);
      ctx.fillStyle = '#d6dbe8';
      ctx.fillText(String(value), x + 74, rowY, Math.max(20, w - 86));
      rowY += 20;
    }
    const btnW = 84;
    const btnH = 26;
    const btnX = x + w - 12 - btnW;
    const btnY = y + detailH - btnH - 8;
    this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '地图定位');
    register(btnX, btnY, btnW, btnH, 'locateNode', { id: site.id });
    y += detailH + 10;
    return y;
  }

  /** 军务抽屉：战报入口 / 待决遭遇 / 围城 / 粮道告警（点击定位地图）。 */
  _drawMilitaryDrawerContent(ctx, area, register) {
    let y = area.top;
    const x = area.x;
    const w = area.w;
    const armies = this._ownArmies();
    const encounter = this._providers.getPendingEncounter?.() || null;
    const sieges = armies.filter(army => army.siege);
    const supplyAlerts = [];
    for (const army of armies) {
      const summary = this._armySummaryFor(army.id);
      const lane = summary?.supplyLane || null;
      if (lane?.status === 'threatened' || lane?.status === 'cut') {
        supplyAlerts.push({ army, summary, lane });
      }
    }
    const drawSection = (title, countText) => {
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.textAlign = 'left';
      ctx.fillText(title, x, y + 8);
      if (countText) {
        ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
        ctx.textAlign = 'right';
        ctx.fillText(countText, x + w, y + 8);
      }
      y += 22;
    };
    const drawEmpty = text => {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 8, w);
      y += 26;
    };

    // 战报
    drawSection('战报', '历史');
    const reportBtnH = 30;
    this._drawDrawerButton(ctx, x, y, w, reportBtnH, '打开历史战报');
    register(x, y, w, reportBtnH, 'openPanel', { kind: 'battleReport' });
    y += reportBtnH + 12;

    // 待决遭遇
    drawSection('待决遭遇', String(encounter ? 1 : 0));
    if (encounter) {
      const kindLabel = encounter.kind === 'city' ? '攻城'
        : (encounter.kind === 'pass' ? '关隘' : (encounter.kind === 'banditLair' ? '剿匪' : '野战'));
      const node = this._logicNodes.find(entry => String(entry.id) === String(encounter.nodeId));
      const cardH = 52;
      this._roundRect(ctx, x, y, w, cardH, 6);
      ctx.fillStyle = 'rgba(64, 44, 30, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(196, 106, 74, 0.8)';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x, y, w, cardH, 6);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(`${kindLabel}${node?.name ? ` · ${node.name}` : ''}`, x + 10, y + 16, Math.max(30, w - 76));
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2b79a';
      ctx.fillText(`军团 ${encounter.unitId || '——'} · 等待应对`, x + 10, y + 34, Math.max(30, w - 76));
      const btnW = 56;
      const btnH = 24;
      const btnX = x + w - 8 - btnW;
      const btnY = y + (cardH - btnH) / 2;
      this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '处理');
      register(btnX, btnY, btnW, btnH, 'openEncounter');
      y += cardH + 10;
    } else {
      drawEmpty('当前无待决遭遇');
    }
    y += 4;

    // 围城
    drawSection('围城', String(sieges.length));
    if (sieges.length === 0) drawEmpty('当前无进行中的围城');
    for (const army of sieges) {
      const summary = this._armySummaryFor(army.id);
      const startDay = Math.max(1, Number(army.siege.startDay) || 1);
      const currentDay = Math.max(1, Number(summary?.day) || startDay);
      const elapsed = Math.max(0, currentDay - startDay);
      const phase = SIEGE_PHASE_LABELS[army.siege.phase] || '围城';
      const rowH = 42;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.fillStyle = 'rgba(40, 34, 26, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(139, 115, 85, 0.65)';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(String(summary?.name || army.name || army.id), x + 10, y + 14, Math.max(30, w - 66));
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2a85c';
      ctx.fillText(`第 ${elapsed + 1} 日 · ${phase}`, x + 10, y + 30, Math.max(30, w - 66));
      const btnW = 48;
      const btnH = 24;
      const btnX = x + w - 8 - btnW;
      const btnY = y + (rowH - btnH) / 2;
      this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '定位');
      register(btnX, btnY, btnW, btnH, 'locateArmy', { id: army.id });
      y += rowH + 8;
    }
    y += 4;

    // 粮道告警
    drawSection('粮道告警', String(supplyAlerts.length));
    if (supplyAlerts.length === 0) drawEmpty('粮道畅通，暂无告警');
    for (const { army, summary, lane } of supplyAlerts) {
      const rowH = 46;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.fillStyle = 'rgba(56, 38, 28, 0.92)';
      ctx.fill();
      ctx.strokeStyle = lane.status === 'cut' ? 'rgba(214, 74, 60, 0.8)' : 'rgba(196, 154, 82, 0.7)';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(`${summary?.name || army.name || army.id} · ${SUPPLY_LANE_LABELS[lane.status] || lane.status}`,
        x + 10, y + 15, Math.max(30, w - 66));
      const rawDays = summary?.supplyDays;
      const dayText = rawDays != null && Number.isFinite(Number(rawDays))
        ? `存粮可支 ${Math.max(0, Math.round(Number(rawDays) * 10) / 10)} 日`
        : '存粮情况未知';
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = lane.status === 'cut' ? '#e28b7c' : '#e8c766';
      ctx.fillText(dayText, x + 10, y + 32, Math.max(30, w - 66));
      const btnW = 48;
      const btnH = 24;
      const btnX = x + w - 8 - btnW;
      const btnY = y + (rowH - btnH) / 2;
      this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '定位');
      register(btnX, btnY, btnW, btnH, 'locateArmy', { id: army.id });
      y += rowH + 8;
    }
    y += 4;
    return y;
  }

  /** 人事抽屉：将领名册 + 快捷入口（军团/亲卫/图鉴/战报）。 */
  _drawPersonnelDrawerContent(ctx, area, register) {
    let y = area.top;
    const x = area.x;
    const w = area.w;
    let generals = [];
    try {
      const raw = this._providers.getLegionGenerals?.();
      generals = Array.isArray(raw) ? raw.filter(entry => entry && entry.name) : [];
    } catch {
      generals = [];
    }
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.textAlign = 'left';
    ctx.fillText('将领', x, y + 8);
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
    ctx.textAlign = 'right';
    ctx.fillText(String(generals.length), x + w, y + 8);
    y += 22;
    if (generals.length === 0) {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
      ctx.textAlign = 'left';
      ctx.fillText('暂未获取到将领名册，明细在军团面板查看', x, y + 8, w);
      y += 28;
    } else {
      for (const general of generals) {
        const rowH = 30;
        this._roundRect(ctx, x, y, w, rowH, 6);
        ctx.fillStyle = 'rgba(40, 34, 26, 0.92)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(139, 115, 85, 0.5)';
        ctx.lineWidth = 1;
        this._roundRect(ctx, x, y, w, rowH, 6);
        ctx.stroke();
        ctx.fillStyle = '#e8c25a';
        ctx.beginPath();
        ctx.arc(x + 14, y + rowH / 2, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#f0d9a8';
        ctx.fillText(String(general.name), x + 26, y + rowH / 2 + 0.5, Math.max(30, w - 76));
        ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = 'rgba(203, 185, 143, 0.75)';
        ctx.textAlign = 'right';
        ctx.fillText('将领', x + w - 10, y + rowH / 2 + 0.5);
        y += rowH + 6;
      }
    }
    y += 10;
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + w, y + 0.5);
    ctx.stroke();
    y += 12;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.fillText('快捷入口', x, y + 8);
    y += 22;
    const entries = [
      { label: '军团面板（将领 / 名册 / 俘虏）', kind: 'legion' },
      { label: '亲卫队', kind: 'companion' },
      { label: '英雄图鉴', kind: 'handbook' },
      { label: '战报记录', kind: 'battleReport' }
    ];
    for (const entry of entries) {
      const bh = 34;
      this._drawDrawerButton(ctx, x, y, w, bh, entry.label);
      register(x, y, w, bh, 'openPanel', { kind: entry.kind });
      y += bh + 8;
    }
    return y;
  }

  /** 系统抽屉：战报/系统菜单/返回 ARPG 场景。 */
  _drawSystemDrawerContent(ctx, area, register) {
    let y = area.top;
    const x = area.x;
    const w = area.w;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.75)';
    ctx.fillText('存档 / 设置 / 返回当前 ARPG 场景', x, y + 8, w);
    y += 24;
    const entries = [
      { label: '战报记录', kind: 'battleReport' },
      { label: '系统菜单（存读档 / 设置）', kind: 'system' }
    ];
    for (const entry of entries) {
      const bh = 38;
      this._drawDrawerButton(ctx, x, y, w, bh, entry.label);
      register(x, y, w, bh, 'openPanel', { kind: entry.kind });
      y += bh + 10;
    }
    const bh = 38;
    this._drawDrawerButton(ctx, x, y, w, bh, '返回 ARPG 场景', true);
    register(x, y, w, bh, 'closeMap');
    y += bh + 14;
    ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
    ctx.fillText('按 M / ESC 也可关闭大地图回到当前场景', x, y + 8, w);
    y += 24;
    return y;
  }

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
    for (const item of this._selectionRects) {
      if (x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h) return item;
    }
    const rect = this._selectionBarRect();
    if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
      return { type: 'body', action: null };
    }
    return null;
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
        this._pendingBatchOrder = { key: 'move', label: '行军' };
        this._ring.close();
        this._overlay = null;
        this._pendingOrder = null;
        this._showMapToast('请选择行军目标（点地图标记）');
        return;
      }
      if (key === 'defend') {
        this._issueBatchCommand('defend', { label: '驻守' });
        return;
      }
      if (key === 'retreat') {
        this._issueBatchCommand('retreat', { label: '撤退' });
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
      : key);
    if (actionable.length === 0) {
      this._showMapToast(`${verb}：所选军团均在围城中，指令锁定`);
      return;
    }
    const results = actionable.map(army => {
      try {
        if (key === 'retreat') {
          return this.onCancelOrder ? this.onCancelOrder(army) : null;
        }
        const payload = {
          marker: army,
          tab: deploySlot ? 'deploy' : 'orders',
          key: deploySlot || key
        };
        if (target) payload.target = { ...target };
        if (targetMarker) payload.targetMarker = targetMarker;
        return this.onCommand ? this.onCommand(payload) : null;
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

  _drawSelectionButton(ctx, def, active = false) {
    this._roundRect(ctx, def.x, def.y, def.w, def.h, 5);
    ctx.fillStyle = def.disabled ? 'rgba(46, 44, 40, 0.8)'
      : (active ? 'rgba(90, 74, 48, 0.98)' : 'rgba(48, 40, 30, 0.95)');
    ctx.fill();
    ctx.strokeStyle = def.disabled ? 'rgba(120, 112, 100, 0.5)' : (active ? '#ffe9b0' : '#a98a52');
    ctx.lineWidth = 1.2;
    this._roundRect(ctx, def.x, def.y, def.w, def.h, 5);
    ctx.stroke();
    ctx.fillStyle = def.disabled ? 'rgba(190, 182, 165, 0.45)' : '#f0d9a8';
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.label, def.x + def.w / 2, def.y + def.h / 2 + 0.5, Math.max(10, def.w - 6));
  }

  /** 多选紧凑条：C 迷你条（默认 42px）/ A 单位卡带（展开 66px）+ 批量动作按钮。 */
  _renderSelectionBar(ctx) {
    this._selectionRects = [];
    if (!this._selection || this._selection.size === 0) return;
    const markers = this._selectedArmyMarkers();
    if (markers.length === 0) return;
    const rect = this._selectionBarRect();
    const expanded = this._selectionExpanded;
    const totalAlive = markers.reduce((sum, army) => sum + (Number(army.aliveCount) || 0), 0);
    const moraleValues = markers.map(army => Number(army.morale)).filter(Number.isFinite);
    const avgMorale = moraleValues.length
      ? Math.round(moraleValues.reduce((sum, value) => sum + value, 0) / moraleValues.length)
      : null;
    const warningCount = markers.filter(army => {
      const lane = this._armySummaryFor(army.id)?.supplyLane?.status;
      return lane === 'threatened' || lane === 'cut';
    }).length;
    const summaryRest = `总兵力 ${totalAlive}`
      + (avgMorale != null ? ` · 均士气 ${avgMorale}` : '')
      + (warningCount > 0 ? ` · 粮道告警 ${warningCount}` : '');
    const actionable = markers.some(army => !army.siege);

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8);
    ctx.fillStyle = 'rgba(24, 20, 15, 0.94)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8);
    ctx.stroke();

    // 左侧数量徽标
    const cy = rect.y + rect.h / 2;
    ctx.beginPath();
    ctx.arc(rect.x + 23, cy, 13, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(90, 74, 48, 0.95)';
    ctx.fill();
    ctx.strokeStyle = '#e8c25a';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffe9b0';
    ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(markers.length), rect.x + 23, cy + 0.5);

    // 右侧动作按钮（右对齐，绘制顺序：行军/驻守/撤退/部署▾/清空/收起|详情）
    const btnDefs = [
      { action: 'toggleExpand', label: expanded ? '收起 ▾' : '详情 ▴', w: 54 },
      { action: 'clear', label: '清空', w: 42 },
      { action: 'deployToggle', label: '部署 ▾', w: 54, disabled: !actionable },
      { action: 'order', key: 'retreat', label: '撤退', w: 42, disabled: !actionable },
      { action: 'order', key: 'defend', label: '驻守', w: 42, disabled: !actionable },
      { action: 'order', key: 'move', label: '行军', w: 42, disabled: !actionable }
    ];
    const btnH = 26;
    const btnGap = 6;
    const btnY = rect.y + (rect.h - btnH) / 2;
    let cursor = rect.x + rect.w - 10;
    const buttonRects = [];
    for (const def of btnDefs) {
      const bx = cursor - def.w;
      buttonRects.push({ ...def, x: bx, y: btnY, w: def.w, h: btnH });
      cursor = bx - btnGap;
    }
    buttonRects.reverse();
    const buttonsStart = buttonRects[0]?.x ?? (rect.x + rect.w);
    const textX = rect.x + 44;

    if (!expanded) {
      // C 款迷你条：单行摘要
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      const lead = `已选 ${markers.length} 支`;
      ctx.fillText(lead, textX, cy + 0.5);
      const leadW = ctx.measureText(lead).width;
      const restMax = Math.max(1, buttonsStart - 10 - (textX + leadW + 10));
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#c9bfa8';
      ctx.fillText(summaryRest, textX + leadW + 10, cy + 1, restMax);
    } else {
      // A 款单位卡带：左侧两行摘要 + 军团卡（尽宽显示，超出在右侧军团抽屉查看）
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(`已选 ${markers.length} 支军团`, textX, rect.y + 22, 104);
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#c9bfa8';
      ctx.fillText(summaryRest, textX, rect.y + 42, 104);

      const cardsX = rect.x + 154;
      const gap = 6;
      const avail = Math.max(0, buttonsStart - 12 - cardsX);
      const cardH = 50;
      const cardY = rect.y + 8;
      const shown = Math.min(markers.length, Math.max(0, Math.floor((avail + gap) / (140 + gap))));
      if (shown > 0) {
        const cardW = Math.min(176, Math.floor((avail - gap * (shown - 1)) / shown));
        for (let i = 0; i < shown; i += 1) {
          const army = markers[i];
          const summary = this._armySummaryFor(army.id);
          const cardX = cardsX + i * (cardW + gap);
          this._roundRect(ctx, cardX, cardY, cardW, cardH, 6);
          ctx.fillStyle = 'rgba(44, 37, 28, 0.95)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(169, 138, 82, 0.75)';
          ctx.lineWidth = 1;
          this._roundRect(ctx, cardX, cardY, cardW, cardH, 6);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cardX + 14, cardY + 15, 8, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(120, 96, 48, 0.98)';
          ctx.fill();
          ctx.strokeStyle = '#e8c25a';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#ffe9b0';
          ctx.font = 'bold 9px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(i + 1), cardX + 14, cardY + 15.5);

          const alive = Number(army.aliveCount) || 0;
          const capacity = Number(summary?.capacity);
          const troopText = Number.isFinite(capacity) && capacity > 0
            ? `${alive}/${Math.round(capacity)}`
            : String(alive);
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          const troopW = ctx.measureText(troopText).width;
          ctx.textAlign = 'left';
          ctx.font = 'bold 11.5px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = '#f0d9a8';
          ctx.fillText(String(summary?.name || army.name || army.id), cardX + 27, cardY + 14,
            Math.max(20, cardW - 34 - troopW - 4));
          ctx.textAlign = 'right';
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = 'rgba(232, 232, 232, 0.9)';
          ctx.fillText(troopText, cardX + cardW - 6, cardY + 14);

          const laneStatus = summary?.supplyLane?.status || null;
          let orderText = this._armyOrderText(army);
          if (laneStatus === 'cut') orderText += ' · 粮道断';
          else if (laneStatus === 'threatened') orderText += ' · 粮道受胁';
          ctx.textAlign = 'left';
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = laneStatus === 'cut' ? '#e28b7c'
            : (laneStatus === 'threatened' ? '#e8c766' : (army.order ? '#8fd6a1' : '#a89f8e'));
          ctx.fillText(orderText, cardX + 27, cardY + 32, Math.max(20, cardW - 34));

          const moraleValue = Number(army.morale);
          if (Number.isFinite(moraleValue)) {
            const morale = Math.max(0, Math.min(100, moraleValue));
            const barW = Math.max(20, cardW - 34);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
            ctx.fillRect(cardX + 27, cardY + 42, barW, 4);
            ctx.fillStyle = morale >= 60 ? '#6fbf73' : (morale >= 30 ? '#e8c766' : '#d64a3c');
            ctx.fillRect(cardX + 27, cardY + 42, Math.max(2, barW * morale / 100), 4);
          }
          this._selectionRects.push({
            type: 'item', x: cardX, y: cardY, w: cardW, h: cardH, action: 'selCard', id: army.id
          });
        }
      }
    }

    // 动作按钮
    for (const def of buttonRects) {
      const active = def.action === 'deployToggle' && this._deployMenuOpen;
      this._drawSelectionButton(ctx, def, active);
      if (def.disabled) continue;
      const entry = { type: 'item', x: def.x, y: def.y, w: def.w, h: def.h, action: def.action };
      if (def.key) entry.key = def.key;
      this._selectionRects.push(entry);
    }

    // 部署子弹层（前/中/后）
    const deployRect = buttonRects.find(item => item.action === 'deployToggle');
    if (this._deployMenuOpen && deployRect && actionable) {
      const itemH = 28;
      const menuW = 74;
      const menuX = deployRect.x + deployRect.w - menuW;
      const menuY = deployRect.y - itemH * 3 - 8;
      this._roundRect(ctx, menuX, menuY, menuW, itemH * 3 + 8, 6);
      ctx.fillStyle = 'rgba(24, 20, 15, 0.97)';
      ctx.fill();
      ctx.strokeStyle = '#8B7355';
      ctx.lineWidth = 1.2;
      this._roundRect(ctx, menuX, menuY, menuW, itemH * 3 + 8, 6);
      ctx.stroke();
      for (let i = 0; i < 3; i += 1) {
        const slot = ['front', 'mid', 'rear'][i];
        const itemY = menuY + 4 + i * itemH;
        this._roundRect(ctx, menuX + 4, itemY, menuW - 8, itemH - 2, 4);
        ctx.fillStyle = 'rgba(48, 40, 30, 0.95)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(169, 138, 82, 0.7)';
        ctx.lineWidth = 1;
        this._roundRect(ctx, menuX + 4, itemY, menuW - 8, itemH - 2, 4);
        ctx.stroke();
        ctx.fillStyle = '#f0d9a8';
        ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`部署·${DEPLOY_SLOT_LABELS[slot]}`, menuX + menuW / 2, itemY + (itemH - 2) / 2 + 0.5, menuW - 16);
        this._selectionRects.push({
          type: 'item', x: menuX + 4, y: itemY, w: menuW - 8, h: itemH - 2, action: 'deploy', slot
        });
      }
    }

    ctx.restore();
  }

  _inViewport(x, y, margin = 0) {
    return x >= this._viewport.left - margin
      && x <= this._viewport.left + this._viewport.width + margin
      && y >= this._viewport.top - margin
      && y <= this._viewport.top + this._viewport.height + margin;
  }

  /** 格间网格线：只画视口内的线，1px、半透明，不拦截任何输入。 */
  _renderGridLines(ctx, region) {
    if (!this._showGrid) return;
    const cellW = this._cellWidth;
    const cellH = this._cellHeight;
    if (!(cellW > 0) || !(cellH > 0)) return;
    const origin = this.mapToScreen(0, 0);
    const view = this._viewport;
    const left = view.left;
    const top = view.top;
    const right = left + view.width;
    const bottom = top + view.height;
    const mapRight = origin.x + region.cols * cellW;
    const mapBottom = origin.y + region.rows * cellH;
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.lineWidth = 1;
    const colFrom = Math.max(1, Math.floor((left - origin.x) / cellW));
    const colTo = Math.min(region.cols - 1, Math.ceil((right - origin.x) / cellW));
    for (let col = colFrom; col <= colTo; col += 1) {
      const x = Math.round(origin.x + col * cellW) + 0.5;
      ctx.moveTo(x, Math.max(top, origin.y));
      ctx.lineTo(x, Math.min(bottom, mapBottom));
    }
    const rowFrom = Math.max(1, Math.floor((top - origin.y) / cellH));
    const rowTo = Math.min(region.rows - 1, Math.ceil((bottom - origin.y) / cellH));
    for (let row = rowFrom; row <= rowTo; row += 1) {
      const y = Math.round(origin.y + row * cellH) + 0.5;
      ctx.moveTo(Math.max(left, origin.x), y);
      ctx.lineTo(Math.min(right, mapRight), y);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** 底图缓存（惰性创建；URL 解析走宿主注入的 resolveAssetUrl）。 */
  _backgroundImages() {
    if (!this._backgroundCache) {
      this._backgroundCache = new WorldMapBackgroundImageCache({
        resolveUrl: src => this._providers.resolveAssetUrl?.(src) || src
      });
    }
    return this._backgroundCache;
  }

  _rebuildStaticCache() {
    if (typeof document === 'undefined') return;
    const region = this._region();
    this._applyRegionMetrics();
    if (!region || this._baseMapWidth <= 0 || this._baseMapHeight <= 0) {
      this._staticCanvas = null;
      this._staticSignature = '';
      return;
    }
    // 缓存固定按 1 倍图构建；缩放只影响绘制时的目标尺寸。
    const background = normalizeWorldMapBackgroundPath(region.backgroundImage);
    const hasAtlas = isWorldMapBackgroundFile(background);
    const signature = `${region.id}:${region.rows}x${region.cols}:${Math.round(this._baseMapWidth)}x${Math.round(this._baseMapHeight)}:${background}`;
    if (signature === this._staticSignature && this._staticCanvas) return;
    // 只有最后一次构建的等待者能触发重绘，避免旧缓存的回调重复重建。
    const buildToken = ++this._staticBuildToken;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(this._baseMapWidth));
    canvas.height = Math.max(1, Math.round(this._baseMapHeight));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      this._staticCanvas = null;
      return;
    }
    ctx.fillStyle = EMPTY_CELL_COLOR;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cellW = this._baseCellWidth;
    const cellH = this._baseCellHeight;
    // 底图先全部登记加载；加载完成后按同一签名重绘一次，避免逐格重复重建。
    const backgroundCache = this._backgroundImages();
    const tilePaths = background
      ? (hasAtlas
        ? [background]
        : (region.coverage || []).map(cell => (
          resolveWorldMapBackgroundTilePath(background, cell?.row, cell?.col)
        )))
      : [];
    if (tilePaths.length > 0) {
      backgroundCache.ensure(tilePaths, () => {
        if (buildToken !== this._staticBuildToken) return;
        this._staticSignature = '';
        this._rebuildStaticCache();
        this._clampScroll();
      });
    }

    const atlas = hasAtlas ? backgroundCache.get(background) : null;
    if (atlas) {
      // 整图模式：一次 drawImage 铺满 2560×1440 缓存。
      ctx.drawImage(atlas, 0, 0, canvas.width, canvas.height);
    } else {
      for (const cell of region.coverage) {
        if (!cell) continue;
        const tile = hasAtlas
          ? null
          : backgroundCache.get(resolveWorldMapBackgroundTilePath(background, cell.row, cell.col));
        if (tile) {
          ctx.drawImage(tile, cell.col * cellW, cell.row * cellH, cellW, cellH);
          continue;
        }
        const color = terrainColor(cell.terrain)
          || (cell.sceneId ? SCENE_NO_TERRAIN_COLOR : EMPTY_CELL_COLOR);
        ctx.fillStyle = color;
        ctx.fillRect(cell.col * cellW, cell.row * cellH, cellW + 0.5, cellH + 0.5);
      }
    }

    // 网格线：跟随 _showGrid 开关烘焙（切换开关时静态缓存会失效重建）
    if (this._showGrid) {
      ctx.strokeStyle = GRID_LINE_COLOR;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let col = 0; col <= region.cols; col++) {
        const x = Math.round(col * cellW) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
      }
      for (let row = 0; row <= region.rows; row++) {
        const y = Math.round(row * cellH) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
      }
      ctx.stroke();
    }

    // 场景 footprint 描边已移除：M 键大地图保持「整体图」观感；
    // 场景位置由锚点标签/城池/玩家/军团标记表达，选中反馈走实时层（指令环）。

    this._staticCanvas = canvas;
    this._staticSignature = signature;
  }

  _roundRect(ctx, x, y, w, h, radius) {
    const r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }
}

export default WorldMapPanel;
