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

/** 面板内边距与标题栏/图例高度。 */
const PAD = 24;
const HEADER_H = 54;
const LEGEND_H = 42;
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
    // 格间网格线默认显示，工具栏「格」按钮切换。
    this._showGrid = true;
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
  }

  /** 选中/下令回调（宿主转 commands）；null 时只显示。 */
  setHandlers({ onSelect = null, onCommand = null, onEncounterDecide = null, onNpcSelect = null } = {}) {
    this.onSelect = typeof onSelect === 'function' ? onSelect : null;
    this.onCommand = typeof onCommand === 'function' ? onCommand : null;
    this.onEncounterDecide = typeof onEncounterDecide === 'function' ? onEncounterDecide : null;
    this.onNpcSelect = typeof onNpcSelect === 'function' ? onNpcSelect : null;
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
    const height = Math.max(1, panel.h - HEADER_H - LEGEND_H - PAD / 2);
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

    // 滚轮缩放：只在视口内生效，锚点跟随鼠标；缩放后格子/标记/边界一起重算。
    const wheel = inputManager?.consumeWheelDelta?.();
    if (wheel && Number(wheel.y) !== 0 && this._inViewport(mouse.x, mouse.y)) {
      this._stopInertia();
      this._dragSamples = [];
      const factor = Math.exp(-Number(wheel.y) * 0.0015);
      this._setZoom(this._zoom * factor, { x: mouse.x, y: mouse.y });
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
        const button = this._buttonAt(mouse.x, mouse.y);
        if (button) {
          this._press = this._beginPress('button', button, mouse);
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
          } else {
            // 从标记/按钮上开始拖动 → 转为拖图，松开时不再触发点选。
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
      if (this._marchDrag) {
        const world = this._screenToWorld(mouse.x, mouse.y);
        this._marchDrag.target = world ? this._clampWorld(world) : null;
      } else if (source.moved) {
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
      const ringHit = this._ring.hitTest(x, y);
      if (ringHit) this._handleRingHit(ringHit);
      else {
        const marker = this._markerAt(x, y);
        if (marker) this._handleMarkerClick(marker);
        else {
          const wasExpedition = this._ring.activeTab === 'expedition';
          this._awaitTargetOrder = null;
          if (wasExpedition && this._defaultExpeditionOrder()) {
            this._ring.close();
          } else {
            this._ring.close();
            this._selected = null;
            this._pendingOrder = null;
            this._overlay = null;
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
    // 军团位置/路线逐帧变化（战略刻），每帧重取；不做任何通行计算。
    this._refreshArmies();
    this._renderMap(ctx);
    this._renderLegend(ctx, panel);
    this._renderCommandRing(ctx);
    this._renderMarchDrag(ctx);
    // 军团详情浮层（点军团旗打开）盖在指令环之上
    this._renderArmyOverlay(ctx);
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
      grid: { x: panel.x + panel.w - PAD - size * 5 - 32, y: top, w: size, h: size, label: '格' }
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

  _renderLegend(ctx, panel) {
    const y = panel.y + panel.h - LEGEND_H / 2 + 4;
    let x = panel.x + PAD;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '12px system-ui, sans-serif';
    const items = [
      { color: TERRAIN_COLORS.mountain, label: '山脉' },
      { color: TERRAIN_COLORS.forest, label: '森林' },
      { color: TERRAIN_COLORS.yellowRiver, label: '河流' },
      { color: TERRAIN_COLORS.plain, label: '平原' }
      // 通行状态格子底色已移除：通行关系由编辑器配置的路径边线表达，图例不再列出五态色块
    ];
    for (const item of items) {
      ctx.fillStyle = item.color;
      ctx.fillRect(x, y - 6, 14, 12);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y - 6, 14, 12);
      ctx.fillStyle = '#cbb98f';
      ctx.fillText(item.label, x + 20, y);
      x += 20 + ctx.measureText(item.label).width + 18;
    }
    ctx.fillStyle = 'rgba(203, 185, 143, 0.75)';
    ctx.textAlign = 'right';
    ctx.fillText('M / ESC 关闭 · 拖动查看 · 滚轮/＋－缩放', panel.x + panel.w - PAD, y);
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
