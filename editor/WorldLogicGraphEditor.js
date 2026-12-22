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
 * WorldLogicGraphEditor - 独立「据点与路径」编辑器页面控制器。
 *
 * 与大地图网格页并列：专注 worldLogic 人工层的可视化编辑（据点/边的列表、可缩放画布、属性检查器）。
 * 数据操作全部走 WorldLogicDocument；通行判定/快照只读 WorldRouteLayer；保存经 WorldLogicSaveService。
 * 路网（region.roadEdges/cell.poi）与校验/差异抽屉在后续批次接入。
 */

import { ProjectWorldIndex } from '../src/core/ProjectWorldIndex.js';
import { CanonicalSceneRepository } from '../src/core/scene/CanonicalSceneRepository.js';
import { FetchDiskSceneAdapter, LocalStorageSceneCacheAdapter } from '../src/core/scene/CanonicalSceneAdapters.js';
import {
  getWorldMapCellPoi,
  isWorldMapRoadCell
} from '../src/core/WorldMapCell.js';
import {
  ROAD_TYPE_LINE_COLORS,
  ROUTE_CROSSING_KINDS,
  ROUTE_EDGE_MODES,
  ROUTE_NODE_KINDS,
  ROUTE_ROAD_TYPES,
  ROUTE_STATUS,
  resolveEdgeConditions,
  resolveEdgeCost,
  resolveEdgeMarch,
  resolveRouteSource
} from '../src/core/world/WorldRouteLayer.js';
import {
  DIFF_CATEGORIES,
  DIFF_CATEGORY_LABELS
} from '../src/core/world/WorldLogicDiff.js';
import { extractWorldLogic } from '../src/core/world/WorldMapExtractor.js';
import {
  CITY_LOCATION_KIND,
  WORLD_LOCATION_KINDS,
  WORLD_LOCATION_SITE_KINDS,
  buildWorldLogicFromLocations,
  defaultLocationState,
  locationKindAnchor,
  normalizeWorldLocations,
  validateWorldLocations
} from '../src/core/world/WorldLocations.js';
import {
  isWorldMapBackgroundFile,
  normalizeWorldMapBackgroundPath,
  resolveWorldMapBackgroundPaths,
  resolveWorldMapBackgroundTilePath,
  WorldMapBackgroundImageCache
} from '../src/core/world/WorldMapBackground.js';
import {
  WORLD_LOGIC_SECTION_KEYS,
  WorldLogicDocument
} from './WorldLogicDocument.js';
import { commitWorldLogicSave } from './WorldLogicSaveService.js';
import {
  connectRoadCells,
  deleteRoadEdge,
  deriveRoadEdges,
  deriveRoadEdgesForCell,
  setCellPoi,
  setCellRoad
} from './WorldMapRoadNetwork.js';
import {
  createPlaneLogicViewTransform,
  fitPlaneLogicViewTransform
} from './WorldLogicViewTransform.js';

const NODE_KIND_LABELS = Object.freeze({
  city: '城池',
  pass: '关隘',
  fortress: '要塞',
  bridge: '桥',
  ferry: '渡口',
  junction: '岔路',
  camp: '营寨',
  granary: '粮仓',
  field: '粮田',
  banditLair: '贼寨',
  village: '村镇'
});

const NODE_KIND_COLORS = Object.freeze({
  city: '#f6e7a8',
  pass: '#e67e22',
  fortress: '#d35400',
  bridge: '#69b7ff',
  ferry: '#4fd1c5',
  junction: '#c8c8c8',
  camp: '#a3d977',
  granary: '#e8c46a',
  field: '#7fd98a',
  banditLair: '#e05a4f',
  village: '#b58de8'
});

const EDGE_MODE_LABELS = Object.freeze({
  road: '官道',
  bridge: '桥面',
  ferry: '渡船',
  mountainPath: '山径',
  waterway: '水路'
});

const ROAD_TYPE_LABELS = Object.freeze({
  stone: '石头路',
  dirt: '荒路',
  mud: '泥路',
  mountain: '山间小路'
});

const ROUTE_STATUS_STYLES = Object.freeze({
  [ROUTE_STATUS.PASSABLE]: { color: '#4caf50', dash: '' },
  [ROUTE_STATUS.HOSTILE]: { color: '#e74c3c', dash: '6 4' },
  [ROUTE_STATUS.CLOSED]: { color: '#f39c12', dash: '6 4' },
  [ROUTE_STATUS.TERRAIN]: { color: '#555b63', dash: '' },
  [ROUTE_STATUS.INVALID]: { color: '#b06bd6', dash: '2 3' },
  [ROUTE_STATUS.NO_ROUTE]: { color: '#8a8f98', dash: '' }
});

const NODE_ERROR_MESSAGES = Object.freeze({
  idRequired: '缺少节点 id',
  unknownNodeKind: '未知节点类别',
  duplicateNodeId: '节点 id 已存在',
  nodePositionInvalid: '节点坐标非法'
});

const EDGE_ERROR_MESSAGES = Object.freeze({
  endpointMissing: '连线端点不存在',
  edgeSelfLoop: '不能连接到自身',
  duplicateEdgeId: '两点之间已有同向连线'
});

const ROAD_ERROR_MESSAGES = Object.freeze({
  endpointMissing: '起点或终点据点不存在',
  roadSelfLoop: '起终点不能相同',
  duplicateRoadId: '全局路 id 已存在',
  unknownRoadType: '路面类型非法',
  roadIdReadonly: '全局路 id 只读（场景路段按 id 关联）',
  unknownRoad: '全局路不存在'
});

const ROAD_NETWORK_ERROR_MESSAGES = Object.freeze({
  invalidRegion: '地图数据无效',
  invalidCellCoord: '格子坐标非法',
  invalidCell: '该格不可编辑',
  sceneGridUnsupported: '场景网格不支持路网编辑',
  invalidPoi: '无效的落点类型'
});

const ROAD_TOOL_LABELS = Object.freeze({
  select: '选择',
  roadCell: '道路格',
  connect: '连线',
  deleteEdge: '删边',
  poiPass: '设关隘',
  poiFerry: '设渡口',
  poiClear: '清落点'
});

const MIN_ZOOM = 0.004;
const MAX_ZOOM = 4;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toNumberOrNull(value) {
  if (value === '' || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function edgeVisibleColor(edge, showStatus, snapshot) {
  const status = snapshot?.edges?.[String(edge.id)]?.status;
  if (showStatus) {
    if (status === ROUTE_STATUS.PASSABLE && edge.roadType && ROAD_TYPE_LINE_COLORS[edge.roadType]) {
      return { color: ROAD_TYPE_LINE_COLORS[edge.roadType], dash: '' };
    }
    const style = ROUTE_STATUS_STYLES[status] || ROUTE_STATUS_STYLES[ROUTE_STATUS.INVALID];
    return { color: style.color, dash: style.dash || '' };
  }
  if (edge.roadType && ROAD_TYPE_LINE_COLORS[edge.roadType]) {
    return { color: ROAD_TYPE_LINE_COLORS[edge.roadType], dash: '' };
  }
  return { color: '#8a94a6', dash: '' };
}

export class WorldLogicGraphEditor {
  /**
   * @param {HTMLElement} container - 页面挂载容器
   * @param {Object} opts - { gameId, projectPath, canonicalSession }
   */
  constructor(container, opts = {}) {
    if (!opts.canonicalSession) {
      throw new TypeError('WorldLogicGraphEditor requires a shared CanonicalEditorSession');
    }
    this.container = container;
    this.gameId = opts.gameId || 'sanguo_zhangjiao';
    this.canonicalSession = opts.canonicalSession;
    this.projectPath = String(
      this.canonicalSession.sourceUri || opts.projectPath || `example/${this.gameId}/game.project.json`
    )
      .replace(/\\/g, '/')
      .replace(/^(?:\.\.\/)+/, '')
      .replace(/^\//, '');

    this.project = null;
    this.worldIndex = null;
    this._sceneDataById = new Map();
    this.document = null;

    this.selected = { type: null, id: null };
    this.multiSelection = new Set();
    this.routeResult = null;
    this.selectedRegionId = null;

    this._el = null;
    this._svg = null;
    this._canvasWrap = null;
    this._nodeListEl = null;
    this._edgeListEl = null;
    this._inspectorEl = null;

    this._view = { scale: 1, offsetX: 0, offsetY: 0 };
    this._fitScale = 1;
    this._hasFitted = false;
    this._showGrid = true;
    this._showStatus = true;
    this._showLabels = true;
    this._showBackground = true;
    this._showRoadLayer = false;
    this._roadTool = 'select';
    this._roadPendingCell = null;
    this._worldMapDirty = false;
    this._locationsDirty = false;
    this._leftMode = 'graph';
    this._quests = null;
    this._backgroundImages = null;
    this._backgroundPrimedKey = '';

    this._addMode = null;
    this._addKind = 'junction';
    this._connecting = null;
    this._dragNode = null;
    this._pan = null;
    this._pointerPx = null;
    this._pointerWorld = null;

    this._undoStack = [];
    this._redoStack = [];
    this._currentSnapshot = null;
    this._drawerOpen = false;
    this._drawerTab = 'validation';
    this._drawerEl = null;
    this._sectionKey = 'combat';

    this._drawQueued = false;
    this._saving = false;
    this._autoRevision = 0;
    this._autoLayer = null;
    this._previewCache = null;
    this._lastHint = '';
    this._toastTimer = null;
    this._resizeObserver = null;

    this._handleKeydown = event => this._onKeydown(event);
  }

  async init() {
    this._el = document.createElement('div');
    this._el.className = 'wlge-root';
    this._el.innerHTML = this._buildHTML();
    this.container.innerHTML = '';
    this.container.appendChild(this._el);
    this._cacheElements();
    this._backgroundImages = new WorldMapBackgroundImageCache({
      resolveUrl: src => this._resolveBackgroundUrl(src)
    });

    this.project = structuredClone(this.canonicalSession.getValue() || {});
    await this._loadSceneData();
    await this._loadQuests();
    this.worldIndex = this._tryBuildWorldIndex(this.project);
    this._autoLayer = this._buildAutoLayer();

    const initialLogic = this.project.worldLogic && typeof this.project.worldLogic === 'object'
      ? this.project.worldLogic
      : { nodes: [], edges: [] };
    this.document = new WorldLogicDocument({
      logic: initialLogic,
      autoLayer: this._autoLayer,
      autoLayerProvider: () => this._buildAutoLayer(),
      factions: this._collectFactions(),
      moverFactionId: this._defaultMoverFaction(),
      getDay: () => 1,
      sceneResolver: node => this._resolveNodeScene(node),
      onChange: (logic, change) => this._handleDocumentChange(logic, change)
    });

    this._initRegionSelection();
    this._primeBackground(this._currentRegion());
    this._populateRegionSelect();
    this._populateMoverSelect();
    this._populateAddKindSelect();
    this._populateKindFilter();
    this._populateRouteSelects();
    this._worldMapDirty = false;
    this._locationsDirty = false;
    this._currentSnapshot = this._makeSnapshot();
    this._bindEvents();
    this._renderLeftLists();
    this._renderLocationLists();
    this._renderInspector();
    this._renderDrawer();
    this._syncRoadControls();
    this._syncToolbarState();

    document.addEventListener('keydown', this._handleKeydown);
    if (typeof ResizeObserver !== 'undefined' && this._canvasWrap) {
      this._resizeObserver = new ResizeObserver(() => {
        if (!this._hasFitted) {
          this._resizeCanvas();
          this._fitView();
          this._drawCanvas();
          this._syncToolbarState();
          return;
        }
        this._scheduleCanvasDraw();
      });
      this._resizeObserver.observe(this._canvasWrap);
    }

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        this._resizeCanvas();
        this._fitView();
        this._drawCanvas();
        this._syncToolbarState();
      });
    } else {
      this._resizeCanvas();
      this._fitView();
      this._drawCanvas();
      this._syncToolbarState();
    }
  }

  destroy() {
    document.removeEventListener('keydown', this._handleKeydown);
    this._resizeObserver?.disconnect?.();
    this._resizeObserver = null;
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = null;
    this.container.innerHTML = '';
    this._el = null;
  }

  // ================ 初始化辅助 ================

  _cacheElements() {
    this._canvasWrap = this._el.querySelector('.wlge-canvas-wrap');
    this._svg = this._el.querySelector('.wlge-canvas');
    this._nodeListEl = this._el.querySelector('.wlge-node-list');
    this._edgeListEl = this._el.querySelector('.wlge-edge-list');
    this._inspectorEl = this._el.querySelector('.wlge-inspector');
    this._drawerEl = this._el.querySelector('.wlge-drawer');
  }

  async _loadSceneData() {
    this._sceneDataById.clear();
    const basePath = this.projectPath.slice(0, this.projectPath.lastIndexOf('/') + 1);
    try {
      const repository = new CanonicalSceneRepository({
        diskAdapter: new FetchDiskSceneAdapter({
          projectUrl: `/${this.projectPath}`,
          sceneBaseUrl: `/${basePath}assets/scenes/`
        }),
        cacheAdapter: new LocalStorageSceneCacheAdapter({ gameId: this.gameId }),
        mode: 'thumbnail'
      });
      const result = await repository.refresh();
      if (!result.ok) {
        console.warn('[WorldLogicGraphEditor] 场景仓库刷新失败', result.errors);
        return;
      }
      const sceneIds = Array.isArray(this.project?.scenes)
        ? this.project.scenes.map(scene => scene?.id).filter(Boolean)
        : [];
      const settled = await Promise.allSettled(
        sceneIds.map(sceneId => repository.loadScene(sceneId, { snapshot: result.snapshot }))
      );
      for (const [index, outcome] of settled.entries()) {
        const value = outcome.status === 'fulfilled' ? outcome.value : null;
        if (value?.ok === true && value.record?.data) {
          this._sceneDataById.set(sceneIds[index], value.record.data);
        }
      }
    } catch (error) {
      console.warn('[WorldLogicGraphEditor] 加载场景锚点数据失败', error);
    }
  }

  _tryBuildWorldIndex(project) {
    try {
      return ProjectWorldIndex.build(project, { requireSceneDimensions: true });
    } catch (error) {
      console.warn('[WorldLogicGraphEditor] 世界索引构建失败（仅影响锚点对账偏移）', error);
      return null;
    }
  }

  _buildAutoLayer() {
    this._autoRevision = (this._autoRevision || 0) + 1;
    const candidate = structuredClone(this.project || {});
    candidate.worldMap = structuredClone(this.project?.worldMap || {});
    let layer = null;
    try {
      layer = buildWorldLogicFromLocations({ project: candidate, quests: this._quests });
      layer.revision = this._autoRevision;
    } catch (error) {
      layer = extractWorldLogic(candidate, { revision: this._autoRevision });
    }
    this._autoLayer = layer;
    return layer;
  }

  async _readJsonFile(filePath) {
    try {
      const response = await fetch('/api/read-file?path=' + encodeURIComponent(filePath));
      if (response.ok) {
        const payload = await response.json();
        const content = typeof payload.content === 'string' ? payload.content : payload;
        return typeof content === 'string' ? JSON.parse(content) : content;
      }
    } catch (error) { /* 回退静态路径 */ }
    try {
      const response = await fetch('/' + String(filePath).replace(/^\/+/, ''));
      return response.ok ? await response.json() : null;
    } catch (error) {
      return null;
    }
  }

  async _loadQuests() {
    const basePath = this.projectPath.slice(0, this.projectPath.lastIndexOf('/') + 1);
    const quests = await this._readJsonFile(`${basePath}project/quests.json`);
    this._quests = Array.isArray(quests) ? quests : (quests?.quests || []);
  }

  _resolveBackgroundUrl(src) {
    const path = String(src || '').replace(/\\/g, '/');
    if (!path || /^(?:https?:|data:|blob:|\/|\.\.?\/)/.test(path)) return path;
    const basePath = this.projectPath.slice(0, this.projectPath.lastIndexOf('/') + 1);
    return path.startsWith('assets/') ? `/${basePath}${path}` : path;
  }

  _primeBackground(region) {
    if (!this._backgroundImages || !region) return;
    const value = normalizeWorldMapBackgroundPath(region.backgroundImage);
    if (!value) return;
    const key = `${this.selectedRegionId}|${value}|${region.rows}x${region.cols}`;
    if (this._backgroundPrimedKey === key) return;
    this._backgroundPrimedKey = key;
    const paths = resolveWorldMapBackgroundPaths(value, region.rows, region.cols);
    if (paths.length === 0) return;
    this._backgroundImages.ensure(paths, () => this._scheduleCanvasDraw());
  }

  _collectFactions(logicOverride = null) {
    const logic = logicOverride || this.document?.logic || this.project?.worldLogic || {};
    const factions = new Set();
    const add = id => {
      if (id != null && id !== '') factions.add(String(id));
    };
    for (const node of logic.nodes || []) add(node.ownerFactionId);
    for (const edge of logic.edges || []) {
      const conditions = resolveEdgeConditions(edge);
      for (const id of conditions.factionIds || []) add(id);
    }
    for (const location of this.project?.worldLocations || []) {
      add(location.factionId ?? location.ownerFactionId);
    }
    return [...factions].sort();
  }

  _defaultMoverFaction() {
    const factions = this._collectFactions();
    if (factions.includes('yellow_turban')) return 'yellow_turban';
    return factions[0] || null;
  }

  _resolveNodeScene(node) {
    if (!node) return null;
    if (node.sceneId) return String(node.sceneId);
    const token = String(node.ref?.id || node.id || '').match(/^city\.([a-z0-9]+)/i);
    if (token) {
      const wanted = token[1].toLowerCase();
      const scene = (this.project?.scenes || []).find(item => String(item.id).toLowerCase() === wanted);
      if (scene) return String(scene.id);
    }
    return null;
  }

  _initRegionSelection() {
    const regions = Array.isArray(this.project?.worldMap?.regions) ? this.project.worldMap.regions : [];
    const entryRegionId = this.worldIndex?.getEntry?.()?.regionId || null;
    const hasEntry = entryRegionId && regions.some(region => region?.id === entryRegionId);
    this.selectedRegionId = hasEntry ? entryRegionId : (regions[0]?.id || null);
  }

  _currentRegion() {
    const regions = Array.isArray(this.project?.worldMap?.regions) ? this.project.worldMap.regions : [];
    return regions.find(region => region?.id === this.selectedRegionId) || null;
  }

  // ================ HTML / 样式 ================

  _buildHTML() {
    const kindOptions = ROUTE_NODE_KINDS.map(kind => (
      `<option value="${kind}">${escapeHtml(NODE_KIND_LABELS[kind] || kind)}</option>`
    )).join('');
    const siteKindOptions = WORLD_LOCATION_SITE_KINDS.map(kind => (
      `<option value="${kind}">${escapeHtml(NODE_KIND_LABELS[kind] || kind)}</option>`
    )).join('');
    return `
      <style>
        .wlge-root { height:100%; display:flex; flex-direction:column; overflow:hidden; background:#0a0a1e; color:#e6ecf7; font-family:'Microsoft YaHei',Arial,sans-serif; }
        .wlge-root * { box-sizing:border-box; }
        .wlge-root input, .wlge-root select, .wlge-root button { font-family:inherit; font-size:12px; color:#e6ecf7; }
        .wlge-root input[type="text"], .wlge-root input[type="number"], .wlge-root input[type="search"], .wlge-root select, .wlge-root textarea {
          background:#111a2d; border:1px solid #2a3a5e; border-radius:4px; padding:3px 6px; color:#e6ecf7; min-width:0;
        }
        .wlge-root input:focus, .wlge-root select:focus, .wlge-root textarea:focus { outline:1px solid #4CAF50; }
        .wlge-root textarea { font-family:Consolas,monospace; font-size:11px; line-height:1.45; resize:vertical; width:100%; min-height:150px; }
        .wlge-topbar { display:flex; flex-direction:column; gap:6px; padding:8px 12px; background:#16213e; border-bottom:1px solid #2a3a5e; flex:0 0 auto; }
        .wlge-tb-row { display:flex; flex-wrap:wrap; align-items:center; gap:8px; min-width:0; }
        .wlge-title { color:#d9c28d; font-size:15px; white-space:nowrap; }
        .wlge-inline { display:inline-flex; align-items:center; gap:4px; color:#c8d3e6; white-space:nowrap; }
        .wlge-inline select { max-width:150px; }
        .wlge-sep { width:1px; height:18px; background:#33456e; margin:0 2px; }
        .wlge-btn { padding:4px 9px; background:#263558; border:1px solid #3a4a7e; border-radius:4px; cursor:pointer; white-space:nowrap; }
        .wlge-btn:hover { background:#33477a; }
        .wlge-btn[data-active="1"] { background:#4CAF50; color:#08130a; border-color:#4CAF50; font-weight:bold; }
        .wlge-btn:disabled { opacity:.42; cursor:not-allowed; }
        .wlge-btn.wlge-primary { background:#2e7d32; border-color:#4CAF50; }
        .wlge-btn.wlge-danger { border-color:#7a3b3b; color:#ffb3ad; }
        .wlge-btn.wlge-danger:hover:not(:disabled) { background:#4a2626; }
        .wlge-dirty { color:#f39c12; font-size:12px; min-width:52px; }
        .wlge-zoom-label { min-width:44px; text-align:center; color:#9fb3c8; font-variant-numeric:tabular-nums; }
        .wlge-route-result { font-size:12px; color:#9c927c; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .wlge-body { flex:1 1 auto; min-height:0; display:flex; overflow:hidden; }
        .wlge-left { flex:0 0 280px; display:flex; flex-direction:column; min-height:0; border-right:1px solid #2a3a5e; background:#10182a; overflow:hidden; }
        .wlge-left-tabs { display:flex; gap:4px; padding:6px 8px; border-bottom:1px solid #2a3a5e; flex:0 0 auto; }
        .wlge-left-tabs button { flex:1 1 0; padding:3px 6px; background:#16213e; border:1px solid #2a3a5e; border-radius:4px; cursor:pointer; color:#c8d3e6; }
        .wlge-left-tabs button[data-active="1"] { background:#2e4d7a; border-color:#5c86c4; color:#fff; }
        .wlge-left-body { flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden; }
        .wlge-graph-sections, .wlge-locations-section { flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden; }
        .wlge-locations-section { padding:8px; gap:6px; }
        .wlge-location-block { flex:1 1 50%; min-height:0; display:flex; flex-direction:column; gap:6px; }
        .wlge-location-block .wlge-list { flex:1 1 auto; }
        .wlge-locations-section .wlge-section-head select { max-width:96px; font-weight:normal; }
        .wlge-section { display:flex; flex-direction:column; min-height:0; padding:8px; gap:6px; }
        .wlge-nodes-section { flex:1 1 44%; border-bottom:1px solid #2a3a5e; }
        .wlge-edges-section { flex:1 1 30%; }
        .wlge-roads-section { flex:1 1 26%; border-top:1px solid #2a3a5e; }
        .wlge-section-head { color:#d9c28d; font-weight:bold; font-size:13px; display:flex; align-items:center; gap:6px; }
        .wlge-section-head span { color:#9c927c; font-weight:normal; font-size:12px; }
        .wlge-section-head .wlge-btn { padding:1px 6px; font-size:11px; font-weight:normal; }
        .wlge-road-tools { display:inline-flex; align-items:center; gap:6px; }
        .wlge-road-tools select { max-width:104px; }
        .wlge-tools { display:flex; gap:6px; flex:0 0 auto; }
        .wlge-tools input { flex:1 1 auto; min-width:0; }
        .wlge-tools select { flex:0 0 96px; }
        .wlge-list { flex:1 1 auto; min-height:0; overflow:auto; display:flex; flex-direction:column; gap:2px; padding-right:2px; }
        .wlge-group { display:flex; flex-direction:column; gap:2px; margin-bottom:4px; }
        .wlge-group-title { display:flex; align-items:center; gap:5px; font-size:11px; color:#9c927c; padding:4px 4px 2px; position:sticky; top:0; background:#10182a; z-index:1; }
        .wlge-item { display:flex; align-items:flex-start; gap:6px; width:100%; text-align:left; background:transparent; border:1px solid transparent; border-radius:4px; padding:4px 6px; cursor:pointer; }
        .wlge-item:hover { background:#1a2740; }
        .wlge-item.is-selected { background:#23385e; border-color:#4a6aa8; }
        .wlge-dot { flex:0 0 9px; width:9px; height:9px; border-radius:50%; margin-top:4px; box-shadow:0 0 0 1px rgba(0,0,0,.6); }
        .wlge-edge-swatch { flex:0 0 10px; height:3px; border-radius:2px; margin-top:8px; box-shadow:0 0 0 1px rgba(0,0,0,.5); }
        .wlge-item-main { display:flex; flex-direction:column; min-width:0; flex:1 1 auto; }
        .wlge-item-name { font-size:12px; color:#e6ecf7; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .wlge-item-sub { font-size:11px; color:#8ea4c9; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .wlge-empty { color:#7f8fa8; font-size:12px; padding:10px 4px; }
        .wlge-canvas-wrap { flex:1 1 auto; min-width:0; min-height:0; position:relative; overflow:hidden; background:#0b1220; }
        .wlge-canvas { display:block; width:100%; height:100%; touch-action:none; user-select:none; }
        .wlge-hint { position:absolute; left:10px; bottom:8px; padding:4px 8px; border-radius:4px; background:rgba(10,14,26,.82); color:#a9bad3; font-size:11px; pointer-events:none; max-width:calc(100% - 20px); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .wlge-right { flex:0 0 330px; min-height:0; border-left:1px solid #2a3a5e; background:#10182a; overflow:auto; }
        .wlge-inspector { padding:10px; display:flex; flex-direction:column; gap:8px; }
        .wlge-insp-head { display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding-bottom:6px; border-bottom:1px solid #24344f; }
        .wlge-insp-title { color:#d9c28d; font-weight:bold; }
        .wlge-insp-head code { color:#8ea4c9; font-size:11px; word-break:break-all; }
        .wlge-tag { font-size:11px; color:#8ea4c9; border:1px solid #2c4055; border-radius:3px; padding:0 4px; }
        .wlge-field { display:flex; align-items:center; gap:6px; min-height:24px; }
        .wlge-field > label { flex:0 0 78px; color:#9c927c; font-size:12px; }
        .wlge-field input[type="text"], .wlge-field input[type="number"], .wlge-field select { flex:1 1 auto; min-width:0; }
        .wlge-field .wlge-coord-input { flex:0 0 88px; }
        .wlge-field .wlge-check-label { display:inline-flex; align-items:center; gap:5px; color:#c8d3e6; }
        .wlge-field-col { flex-direction:column; align-items:stretch; gap:4px; }
        .wlge-field-col > label { flex:none; }
        .wlge-note { font-size:11px; color:#7f8fa8; line-height:1.5; }
        .wlge-stats { color:#e6ecf7; font-size:13px; }
        .wlge-stat-line { color:#9fb3c8; font-size:12px; }
        .wlge-issues { display:flex; flex-direction:column; gap:3px; padding:6px 8px; border:1px solid #5a3a2a; border-radius:4px; background:#1e1710; }
        .wlge-issue { color:#f39c12; font-size:11px; }
        .wlge-legend-title { color:#d9c28d; font-size:12px; margin-top:4px; }
        .wlge-legend { display:flex; flex-wrap:wrap; gap:6px 10px; font-size:11px; color:#9fb3c8; }
        .wlge-legend span { display:inline-flex; align-items:center; gap:4px; }
        .wlge-legend i { display:inline-block; width:10px; height:10px; border-radius:50%; }
        .wlge-legend i.wlge-line { width:16px; height:3px; border-radius:2px; }
        .wlge-row-actions { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
        .wlge-section-editor { display:flex; flex-direction:column; gap:6px; margin-top:4px; padding-top:8px; border-top:1px solid #24344f; }
        .wlge-drawer { flex:0 0 auto; border-top:1px solid #2a3a5e; background:#0e1626; display:flex; flex-direction:column; max-height:300px; }
        .wlge-drawer-head { display:flex; align-items:center; gap:6px; padding:5px 10px; border-bottom:1px solid #1e2c44; flex:0 0 auto; }
        .wlge-drawer-tab[data-active="1"] { background:#2e4d7a; border-color:#5c86c4; }
        .wlge-drawer-summary { font-size:12px; color:#9fb3c8; }
        .wlge-drawer-body { flex:1 1 auto; min-height:0; overflow:auto; padding:8px 12px; display:flex; flex-direction:column; gap:6px; }
        .wlge-drawer[data-open="0"] .wlge-drawer-body { display:none; }
        .wlge-drawer-ok { color:#8fd6a4; font-size:12px; }
        .wlge-issue-row { display:flex; align-items:flex-start; gap:8px; width:100%; text-align:left; background:#141d2e; border:1px solid #263a57; border-radius:4px; padding:4px 8px; cursor:pointer; color:#e6ecf7; }
        .wlge-issue-row:hover { background:#1b2941; }
        .wlge-issue-row[data-level="warn"] { border-color:#5a4a2a; }
        .wlge-issue-row[data-jump="none"] { cursor:default; }
        .wlge-issue-tag { flex:0 0 auto; font-size:11px; padding:0 5px; border-radius:3px; background:#3a2a1a; color:#f39c12; }
        .wlge-issue-row[data-level="warn"] .wlge-issue-tag { background:#3a331a; color:#d8b45f; }
        .wlge-diff-block { border:1px solid #24364a; border-radius:5px; background:#111c2b; padding:6px 8px; display:flex; flex-direction:column; gap:5px; }
        .wlge-diff-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; color:#cfe4f7; font-size:12px; }
        .wlge-diff-cat { border-top:1px solid #1e2c3c; padding-top:5px; display:flex; flex-direction:column; gap:4px; }
        .wlge-diff-cat-title { display:flex; align-items:center; gap:8px; color:#dcecfa; font-size:12px; }
        .wlge-diff-entry { padding:4px 0; border-top:1px dashed #1e2c3c; display:flex; flex-direction:column; gap:3px; }
        .wlge-diff-fields { display:grid; grid-template-columns:120px 1fr 1fr; gap:1px 8px; font-size:11px; color:#9fb3c8; }
        .wlge-diff-fields .head { color:#7f97ad; }
        .wlge-mini-btn { background:#1b2a3a; color:#cfe4f7; border:1px solid #35506b; border-radius:4px; padding:1px 7px; font-size:11px; cursor:pointer; }
        .wlge-mini-btn:hover:not(:disabled) { background:#263f59; }
        .wlge-mini-btn[data-active="1"] { background:#4CAF50; color:#08130a; border-color:#4CAF50; }
        .wlge-mini-btn:disabled { opacity:.4; cursor:not-allowed; }
        .wlge-toast { display:none; position:fixed; right:20px; bottom:20px; z-index:99999; padding:8px 14px; border-radius:6px; font-size:13px; box-shadow:0 8px 24px rgba(0,0,0,.5); border:1px solid #2a3a5e; background:#1b2a3a; color:#e6ecf7; }
        .wlge-toast[data-type="success"] { border-color:#4CAF50; color:#b9f6ca; }
        .wlge-toast[data-type="warn"] { border-color:#f39c12; color:#ffe0a3; }
        .wlge-toast[data-type="error"] { border-color:#e74c3c; color:#ffb3ad; }
      </style>
      <div class="wlge-topbar">
        <div class="wlge-tb-row">
          <strong class="wlge-title">🧭 据点与路径</strong>
          <label class="wlge-inline">地图 <select class="wlge-region"></select></label>
          <button type="button" class="wlge-btn wlge-primary wlge-save" title="保存 worldLogic 到 game.project.json（Ctrl+S）">💾 保存</button>
          <span class="wlge-dirty"></span>
          <button type="button" class="wlge-btn wlge-undo" title="撤销（Ctrl+Z）">↶ 撤销</button>
          <button type="button" class="wlge-btn wlge-redo" title="重做（Ctrl+Y）">↷ 重做</button>
          <span class="wlge-sep"></span>
          <label class="wlge-inline">行军方 <select class="wlge-mover"></select></label>
          <span class="wlge-sep"></span>
          <button type="button" class="wlge-btn wlge-add-node" title="点击画布空白处放置新据点">+ 据点</button>
          <select class="wlge-add-kind" title="新建据点类别">${kindOptions}</select>
          <button type="button" class="wlge-btn wlge-danger wlge-delete" title="删除选中据点或边（Delete）">删除</button>
        </div>
        <div class="wlge-tb-row">
          <label class="wlge-inline"><input type="checkbox" class="wlge-layer-background" checked /> 底图</label>
          <label class="wlge-inline"><input type="checkbox" class="wlge-layer-grid" checked /> 网格</label>
          <label class="wlge-inline"><input type="checkbox" class="wlge-layer-status" checked /> 通行色</label>
          <label class="wlge-inline"><input type="checkbox" class="wlge-layer-labels" checked /> 标签</label>
          <label class="wlge-inline"><input type="checkbox" class="wlge-layer-road" /> 路网</label>
          <span class="wlge-road-tools" style="display:none;">
            ${Object.entries(ROAD_TOOL_LABELS).map(([value, label]) => (
              `<button type="button" class="wlge-mini-btn wlge-road-tool" data-road-tool="${value}" title="路网编辑工具：${escapeHtml(label)}">${escapeHtml(label)}</button>`
            )).join('')}
            <button type="button" class="wlge-mini-btn wlge-road-derive" title="给所有正交相邻道路格补缺失的 roadEdges">补全邻接</button>
          </span>
          <span class="wlge-sep"></span>
          <button type="button" class="wlge-btn wlge-zoom-out" title="缩小">－</button>
          <span class="wlge-zoom-label">100%</span>
          <button type="button" class="wlge-btn wlge-zoom-in" title="放大">＋</button>
          <button type="button" class="wlge-btn wlge-fit" title="缩放并居中到整张地图">适配全图</button>
          <span class="wlge-sep"></span>
          <span class="wlge-inline">路线 <select class="wlge-route-from"></select> → <select class="wlge-route-to"></select></span>
          <button type="button" class="wlge-btn wlge-route-run">预览</button>
          <button type="button" class="wlge-btn wlge-route-clear">清除</button>
          <span class="wlge-route-result"></span>
        </div>
      </div>
      <div class="wlge-body">
        <aside class="wlge-left">
          <div class="wlge-left-tabs">
            <button type="button" data-left-mode="graph" data-active="1">寻路图</button>
            <button type="button" data-left-mode="locations">城池 / 据点</button>
          </div>
          <div class="wlge-left-body">
            <div class="wlge-graph-sections">
              <div class="wlge-section wlge-nodes-section">
                <div class="wlge-section-head">据点 <span class="wlge-node-count"></span></div>
                <div class="wlge-tools">
                  <input type="search" class="wlge-node-search" placeholder="搜索名称 / ID / 阵营" />
                  <select class="wlge-node-kind-filter"></select>
                </div>
                <div class="wlge-list wlge-node-list"></div>
              </div>
              <div class="wlge-section wlge-edges-section">
                <div class="wlge-section-head">边 <span class="wlge-edge-count"></span></div>
                <div class="wlge-tools">
                  <input type="search" class="wlge-edge-search" placeholder="搜索起点 / 终点 / 边 ID" />
                </div>
                <div class="wlge-list wlge-edge-list"></div>
              </div>
              <div class="wlge-section wlge-roads-section">
                <div class="wlge-section-head">全局路 <span class="wlge-road-count"></span><span style="flex:1"></span><button type="button" class="wlge-btn wlge-add-road" title="以第一个据点/当前选中据点为起终点新建全局路">+ 新建</button></div>
                <div class="wlge-list wlge-road-list"></div>
              </div>
            </div>
            <div class="wlge-locations-section" style="display:none;">
              <div class="wlge-location-block">
                <div class="wlge-section-head">城池 <span class="wlge-city-count"></span><span style="flex:1"></span><button type="button" class="wlge-btn wlge-add-location" data-add-location="city">+ 城池</button></div>
                <div class="wlge-list wlge-city-list"></div>
              </div>
              <div class="wlge-location-block">
                <div class="wlge-section-head">据点 <span class="wlge-site-count"></span><span style="flex:1"></span><select class="wlge-add-site-kind" title="新建据点类别">${siteKindOptions}</select><button type="button" class="wlge-btn wlge-add-location" data-add-location="site">+ 据点</button></div>
                <div class="wlge-list wlge-site-list"></div>
              </div>
              <div class="wlge-row-actions">
                <button type="button" class="wlge-btn wlge-primary wlge-regenerate-logic" title="按城池 + 据点清单 + 任务场景 + 路网重新生成 worldLogic.nodes/edges">↻ 重新生成路径</button>
                <span style="font-size:11px;color:#9c927c;">修改地点配置后需重新生成并保存</span>
              </div>
            </div>
          </div>
        </aside>
        <main class="wlge-canvas-wrap">
          <svg class="wlge-canvas" xmlns="http://www.w3.org/2000/svg"></svg>
          <div class="wlge-hint"></div>
        </main>
        <aside class="wlge-right">
          <div class="wlge-inspector"></div>
        </aside>
      </div>
      <section class="wlge-drawer" data-open="0">
        <div class="wlge-drawer-head">
          <button type="button" class="wlge-btn wlge-drawer-tab" data-drawer-tab="validation">校验</button>
          <button type="button" class="wlge-btn wlge-drawer-tab" data-drawer-tab="diff">自动层差异</button>
          <button type="button" class="wlge-btn wlge-drawer-tab" data-drawer-tab="route">路线预览</button>
          <span class="wlge-drawer-summary"></span>
          <span style="flex:1"></span>
          <button type="button" class="wlge-btn wlge-drawer-toggle" data-drawer-toggle="1">展开</button>
        </div>
        <div class="wlge-drawer-body"></div>
      </section>
      <div class="wlge-toast"></div>
    `;
  }

  _bindEvents() {
    const q = selector => this._el.querySelector(selector);
    q('.wlge-save').onclick = () => this.save();
    q('.wlge-undo').onclick = () => this._undo();
    q('.wlge-redo').onclick = () => this._redo();
    q('.wlge-region').onchange = event => this._switchRegion(event.target.value);
    q('.wlge-mover').onchange = event => this._setMoverFaction(event.target.value);
    q('.wlge-add-node').onclick = () => this._toggleAddNodeMode();
    q('.wlge-add-kind').onchange = event => {
      this._addKind = event.target.value || 'junction';
      this._syncToolbarState();
    };
    q('.wlge-delete').onclick = () => this._deleteSelected();
    q('.wlge-layer-background').onchange = event => {
      this._showBackground = event.target.checked === true;
      this._primeBackground(this._currentRegion());
      this._scheduleCanvasDraw();
    };
    q('.wlge-layer-grid').onchange = event => {
      this._showGrid = event.target.checked === true;
      this._scheduleCanvasDraw();
    };
    q('.wlge-layer-status').onchange = event => {
      this._showStatus = event.target.checked === true;
      this._scheduleCanvasDraw();
    };
    q('.wlge-layer-labels').onchange = event => {
      this._showLabels = event.target.checked === true;
      this._scheduleCanvasDraw();
    };
    q('.wlge-layer-road').onchange = event => {
      this._showRoadLayer = event.target.checked === true;
      this._roadPendingCell = null;
      if (this._showRoadLayer && this._roadTool === 'select') {
        this._roadTool = 'roadCell';
      }
      this._syncRoadControls();
      this._syncToolbarState();
      this._scheduleCanvasDraw();
      if (this._showRoadLayer) {
        this._showToast('路网编辑已开启：默认「道路格」工具，点击地图格子开关道路；可切换连线/删边/落点工具', 'success');
      }
    };
    const roadToolsEl = q('.wlge-road-tools');
    if (roadToolsEl) {
      roadToolsEl.onclick = event => {
        const toolBtn = event.target.closest?.('[data-road-tool]');
        if (toolBtn) {
          this._roadTool = toolBtn.dataset.roadTool || 'select';
          this._roadPendingCell = null;
          this._syncRoadControls();
          this._syncToolbarState();
          this._scheduleCanvasDraw();
          return;
        }
        if (event.target.closest?.('.wlge-road-derive')) this._deriveAllRoadEdges();
      };
    }
    q('.wlge-add-road').onclick = () => this._addRoad();

    const leftEl = q('.wlge-left');
    if (leftEl) {
      leftEl.addEventListener('click', event => {
        const tab = event.target.closest?.('[data-left-mode]');
        if (tab) {
          this._setLeftMode(tab.dataset.leftMode);
          return;
        }
        const addBtn = event.target.closest?.('[data-add-location]');
        if (addBtn) {
          this._addLocation(addBtn.dataset.addLocation);
          return;
        }
        if (event.target.closest?.('.wlge-regenerate-logic')) {
          this._regenerateWorldLogic();
          return;
        }
        const item = event.target.closest?.('[data-location-id]');
        if (item) this._selectLocation(item.dataset.locationId, { center: true });
      });
    }
    q('.wlge-zoom-out').onclick = () => this._zoomAtCenter(0.8);
    q('.wlge-zoom-in').onclick = () => this._zoomAtCenter(1.25);
    q('.wlge-fit').onclick = () => {
      this._resizeCanvas();
      this._fitView();
      this._drawCanvas();
      this._syncToolbarState();
    };
    q('.wlge-route-run').onclick = () => this._runRoutePreview();
    q('.wlge-route-clear').onclick = () => this._clearRoutePreview();

    q('.wlge-node-search').oninput = () => this._renderNodeList();
    q('.wlge-node-kind-filter').onchange = () => this._renderNodeList();
    q('.wlge-edge-search').oninput = () => this._renderEdgeList();

    this._nodeListEl.onclick = event => {
      const item = event.target.closest?.('[data-node-id]');
      if (!item) return;
      const toggle = event.ctrlKey || event.metaKey;
      this._selectNode(item.dataset.nodeId, { center: !toggle, toggle });
    };
    this._edgeListEl.onclick = event => {
      const item = event.target.closest?.('[data-edge-id]');
      if (!item) return;
      this._selectEdge(item.dataset.edgeId, { center: true });
    };
    const roadListEl = this._el.querySelector('.wlge-road-list');
    if (roadListEl) {
      roadListEl.onclick = event => {
        const item = event.target.closest?.('[data-road-id]');
        if (!item) return;
        this._selectRoad(item.dataset.roadId, { center: true });
      };
    }
    this._inspectorEl.onchange = event => this._handleInspectorChange(event.target);
    this._inspectorEl.onclick = event => this._handleInspectorClick(event);
    if (this._drawerEl) {
      this._drawerEl.onclick = event => this._handleDrawerClick(event);
    }

    this._svg.addEventListener('pointerdown', event => this._onCanvasPointerDown(event));
    this._svg.addEventListener('pointermove', event => this._onCanvasPointerMove(event));
    this._svg.addEventListener('pointerup', event => this._onCanvasPointerUp(event));
    this._svg.addEventListener('pointercancel', event => this._onCanvasPointerUp(event));
    this._svg.addEventListener('wheel', event => this._onCanvasWheel(event), { passive: false });
  }

  _populateRegionSelect() {
    const select = this._el.querySelector('.wlge-region');
    if (!select) return;
    const regions = Array.isArray(this.project?.worldMap?.regions) ? this.project.worldMap.regions : [];
    if (regions.length === 0) {
      select.innerHTML = '<option value="">（无 Region）</option>';
      select.disabled = true;
      return;
    }
    select.disabled = false;
    select.innerHTML = regions.map(region => (
      `<option value="${escapeHtml(region.id)}">${escapeHtml(region.name || region.id)}（${region.cols}×${region.rows}）</option>`
    )).join('');
    if (regions.some(region => region.id === this.selectedRegionId)) {
      select.value = this.selectedRegionId;
    } else {
      this.selectedRegionId = regions[0].id;
      select.value = this.selectedRegionId;
    }
  }

  _populateMoverSelect() {
    const select = this._el.querySelector('.wlge-mover');
    if (!select) return;
    const current = this.document?.getLayer()?.moverFactionId || '';
    const factions = this.document ? this.document.factions.slice() : [];
    if (current && !factions.includes(current)) factions.push(current);
    select.innerHTML = ['<option value="">未指定</option>'].concat(
      factions.map(id => `<option value="${escapeHtml(id)}"${id === current ? ' selected' : ''}>${escapeHtml(id)}</option>`)
    ).join('');
    select.value = current;
  }

  _populateAddKindSelect() {
    const select = this._el.querySelector('.wlge-add-kind');
    if (!select) return;
    select.value = this._addKind;
  }

  _populateKindFilter() {
    const select = this._el.querySelector('.wlge-node-kind-filter');
    if (!select) return;
    select.innerHTML = ['<option value="">全部类别</option>'].concat(
      ROUTE_NODE_KINDS.map(kind => `<option value="${kind}">${escapeHtml(NODE_KIND_LABELS[kind] || kind)}</option>`)
    ).join('');
  }

  _populateRouteSelects() {
    if (!this._el) return;
    const fromEl = this._el.querySelector('.wlge-route-from');
    const toEl = this._el.querySelector('.wlge-route-to');
    if (!fromEl || !toEl) return;
    const prevFrom = fromEl.value;
    const prevTo = toEl.value;
    const nodes = this.document?.logic?.nodes || [];
    const build = placeholder => ['<option value="">' + placeholder + '</option>'].concat(
      nodes.map(node => (
        `<option value="${escapeHtml(node.id)}">${escapeHtml(node.name || node.id)}</option>`
      ))
    ).join('');
    fromEl.innerHTML = build('起点');
    toEl.innerHTML = build('终点');
    const ids = new Set(nodes.map(node => String(node.id)));
    fromEl.value = ids.has(String(prevFrom)) ? prevFrom : '';
    toEl.value = ids.has(String(prevTo)) ? prevTo : '';
  }

  // ================ 文档变更回流 ================

  _handleDocumentChange(logic, change = null) {
    if (!this.document) return;
    if (change?.type === 'node:added') {
      this.multiSelection.clear();
      this.selected = { type: 'node', id: String(change.nodeId) };
    } else if (change?.type === 'edge:added') {
      this.multiSelection.clear();
      this.selected = { type: 'edge', id: String(change.edgeId) };
    } else if (change?.type === 'road:added') {
      this.multiSelection.clear();
      this.selected = { type: 'road', id: String(change.roadId) };
    } else if (change?.type === 'nodes:removed') {
      this.multiSelection.clear();
      this.selected = { type: null, id: null };
    } else if (change?.type === 'node:removed' || change?.type === 'edge:removed' || change?.type === 'road:removed') {
      this.multiSelection.clear();
      this.selected = { type: null, id: null };
    }
    this._syncSelection();
    if (change?.type === 'node:removed' || change?.type === 'edge:removed' || change?.type === 'nodes:removed') {
      this.routeResult = null;
    }
    const isDragChange = Boolean(this._dragNode && change?.type === 'node:moved' && change.nodeId === this._dragNode.nodeId);
    if (!isDragChange && this._currentSnapshot) {
      this._recordHistoryFrom(this._currentSnapshot);
    }
    this._syncToolbarState();
    if (isDragChange) {
      this._updateInspectorPosition();
      this._scheduleCanvasDraw();
      return;
    }
    this._populateRouteSelects();
    this._renderLeftLists();
    this._renderLocationLists();
    this._renderInspector();
    this._renderDrawer();
    this._scheduleCanvasDraw();
  }

  _syncSelection() {
    const layer = this.document.getLayer();
    for (const id of [...this.multiSelection]) {
      if (!layer.getNode(id)) this.multiSelection.delete(id);
    }
    if (this.multiSelection.size === 0 && this.selected.type === 'node' && !layer.getNode(this.selected.id)) {
      this.selected = { type: null, id: null };
    }
    if (this.selected.type === 'edge' && !layer.getEdge(this.selected.id)) {
      this.selected = { type: null, id: null };
    }
    if (this.selected.type === 'road' && !layer.getRoad(this.selected.id)) {
      this.selected = { type: null, id: null };
    }
    if (this.selected.type === 'location'
      && !this._locationsDraft().some(item => String(item?.id) === String(this.selected.id))) {
      this.selected = { type: null, id: null };
    }
    if (this.multiSelection.size > 0 && this.selected.type !== 'node') {
      this.selected = { type: 'node', id: [...this.multiSelection][0] };
    }
    if (this.selected.type === 'node' && this.multiSelection.size > 0
      && !this.multiSelection.has(this.selected.id)) {
      this.selected = { type: 'node', id: [...this.multiSelection][0] };
    }
  }

  // ================ 左侧列表 ================

  _renderLeftLists() {
    this._renderNodeList();
    this._renderEdgeList();
    this._renderRoadList();
  }

  _locationsDraft() {
    if (!Array.isArray(this.project?.worldLocations)) this.project.worldLocations = [];
    return this.project.worldLocations;
  }

  _renderLocationLists() {
    if (!this._el) return;
    const locations = normalizeWorldLocations(this.project?.worldLocations);
    const cityList = this._el.querySelector('.wlge-city-list');
    const siteList = this._el.querySelector('.wlge-site-list');
    const cityCount = this._el.querySelector('.wlge-city-count');
    const siteCount = this._el.querySelector('.wlge-site-count');
    const cities = locations.filter(item => item.kind === CITY_LOCATION_KIND);
    const sites = locations.filter(item => item.kind !== CITY_LOCATION_KIND);
    if (cityCount) cityCount.textContent = `(${cities.length})`;
    if (siteCount) siteCount.textContent = `(${sites.length})`;
    const renderList = (items, host, emptyText) => {
      if (!host) return;
      if (items.length === 0) {
        host.innerHTML = `<div class="wlge-empty">${emptyText}</div>`;
        return;
      }
      host.innerHTML = items.map(item => {
        const selected = this.selected.type === 'location' && this.selected.id === String(item.id);
        const kindLabel = NODE_KIND_LABELS[item.kind] || item.kind;
        const anchor = item.sceneId
          ? `场景 ${item.sceneId}`
          : (Array.isArray(item.cell) ? `格 r${item.cell[0]}c${item.cell[1]}` : '未定位');
        return `<button type="button" class="wlge-item${selected ? ' is-selected' : ''}" data-location-id="${escapeHtml(item.id)}" title="${escapeHtml(item.id)}">`
          + `<span class="wlge-dot" style="background:${NODE_KIND_COLORS[item.kind] || '#fff'}"></span>`
          + `<span class="wlge-item-main"><span class="wlge-item-name">${escapeHtml(item.mapName || item.name || item.id)}</span>`
          + `<span class="wlge-item-sub">${escapeHtml(kindLabel)} · ${escapeHtml(anchor)}${item.factionId ? ` · ${escapeHtml(item.factionId)}` : ''}</span></span>`
          + '</button>';
      }).join('');
    };
    renderList(cities, cityList, '尚未配置城池');
    renderList(sites, siteList, '尚未配置据点');
  }

  _setLeftMode(mode) {
    this._leftMode = mode === 'locations' ? 'locations' : 'graph';
    if (!this._el) return;
    for (const btn of this._el.querySelectorAll('[data-left-mode]')) {
      btn.dataset.active = btn.dataset.leftMode === this._leftMode ? '1' : '0';
    }
    const graphEl = this._el.querySelector('.wlge-graph-sections');
    const locationsEl = this._el.querySelector('.wlge-locations-section');
    if (graphEl) graphEl.style.display = this._leftMode === 'graph' ? 'flex' : 'none';
    if (locationsEl) locationsEl.style.display = this._leftMode === 'locations' ? 'flex' : 'none';
    if (this._leftMode === 'locations') this._renderLocationLists();
  }

  _locationWorldPosition(location) {
    if (!location) return null;
    const logicNodes = this.document?.logic?.nodes || [];
    const node = logicNodes.find(entry => (
      String(entry.id) === String(location.nodeId || location.id)
      || String(entry.ref?.id || '') === String(location.id)
    ));
    if (node?.position) return { ...node.position };
    if (location.position && Number.isFinite(Number(location.position.x))) {
      return { x: Number(location.position.x), y: Number(location.position.y) };
    }
    const region = (this.project?.worldMap?.regions || []).find(item => item?.id === location.regionId)
      || this._currentRegion();
    if (!region) return null;
    const cw = Number(region.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
    const ch = Number(region.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
    let row = Array.isArray(location.cell) ? Number(location.cell[0]) : null;
    let col = Array.isArray(location.cell) ? Number(location.cell[1]) : null;
    if ((row == null || col == null) && location.sceneId) {
      const wanted = String(location.sceneId).toUpperCase();
      for (const [r, rowCells] of (region.grid || []).entries()) {
        for (const [c, cell] of (rowCells || []).entries()) {
          const sceneId = typeof cell === 'string' ? cell : cell?.sceneId;
          if (sceneId && String(sceneId).toUpperCase() === wanted) {
            row = r;
            col = c;
            break;
          }
        }
        if (row != null && col != null) break;
      }
    }
    if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
    const anchor = location.anchor || locationKindAnchor(location.kind);
    if (anchor === 'topCenter') return { x: col * cw + cw / 2, y: row * ch };
    if (anchor === 'topLeft') return { x: col * cw, y: row * ch };
    return { x: col * cw + cw / 2, y: row * ch + ch / 2 };
  }

  _selectLocation(locationId, { center = false } = {}) {
    const location = this._locationsDraft().find(item => String(item?.id) === String(locationId));
    if (!location) return;
    this.selected = { type: 'location', id: String(location.id) };
    this.multiSelection.clear();
    if (center) {
      const position = this._locationWorldPosition(location);
      if (position) this._centerOnWorld(position);
    }
    this._renderLeftLists();
    this._renderLocationLists();
    this._renderInspector();
    this._syncToolbarState();
    if (center) this._drawCanvas();
    else this._scheduleCanvasDraw();
  }

  _renderRoadList() {
    if (!this._el) return;
    const listEl = this._el.querySelector('.wlge-road-list');
    if (!listEl) return;
    const roads = Array.isArray(this.document?.logic?.roads) ? this.document.logic.roads : [];
    const countEl = this._el.querySelector('.wlge-road-count');
    if (countEl) countEl.textContent = `(${roads.length})`;
    if (roads.length === 0) {
      listEl.innerHTML = '<div class="wlge-empty">尚未定义全局路</div>';
      return;
    }
    const layer = this.document.getLayer();
    const parts = [];
    for (const road of roads) {
      const fromNode = layer.getNode(road.from);
      const toNode = layer.getNode(road.to);
      const fromName = fromNode?.name || road.from;
      const toName = toNode?.name || road.to;
      const selected = this.selected.type === 'road' && this.selected.id === String(road.id);
      const roadTypeLabel = road.roadType ? (ROAD_TYPE_LABELS[road.roadType] || road.roadType) : '默认路面';
      parts.push(`<button type="button" class="wlge-item${selected ? ' is-selected' : ''}" data-road-id="${escapeHtml(road.id)}" title="${escapeHtml(road.id)}">`
        + `<span class="wlge-edge-swatch" style="background:rgba(217,194,141,.85)"></span>`
        + `<span class="wlge-item-main"><span class="wlge-item-name">${escapeHtml(fromName)} → ${escapeHtml(toName)}</span>`
        + `<span class="wlge-item-sub">${escapeHtml(road.id)} · ${escapeHtml(roadTypeLabel)}</span></span>`
        + '</button>');
    }
    listEl.innerHTML = parts.join('');
  }

  _renderNodeList() {
    if (!this._el || !this._nodeListEl) return;
    const nodes = this.document?.logic?.nodes || [];
    const countEl = this._el.querySelector('.wlge-node-count');
    if (countEl) countEl.textContent = `(${nodes.length})`;
    const search = String(this._el.querySelector('.wlge-node-search')?.value || '').trim().toLowerCase();
    const kindFilter = this._el.querySelector('.wlge-node-kind-filter')?.value || '';
    const filtered = nodes.filter(node => {
      if (!node) return false;
      if (kindFilter && node.kind !== kindFilter) return false;
      if (!search) return true;
      const haystack = [
        node.name || '',
        node.id || '',
        NODE_KIND_LABELS[node.kind] || node.kind || '',
        node.ownerFactionId || ''
      ].join(' ').toLowerCase();
      return haystack.includes(search);
    });
    if (filtered.length === 0) {
      this._nodeListEl.innerHTML = '<div class="wlge-empty">没有匹配的据点</div>';
      return;
    }
    const groups = new Map();
    for (const node of filtered) {
      const kind = String(node.kind || 'unknown');
      if (!groups.has(kind)) groups.set(kind, []);
      groups.get(kind).push(node);
    }
    const orderedKinds = ROUTE_NODE_KINDS.concat(
      [...groups.keys()].filter(kind => !ROUTE_NODE_KINDS.includes(kind))
    );
    const parts = [];
    for (const kind of orderedKinds) {
      const items = groups.get(kind);
      if (!items || items.length === 0) continue;
      const color = NODE_KIND_COLORS[kind] || '#ffffff';
      const label = NODE_KIND_LABELS[kind] || kind;
      parts.push(`<div class="wlge-group"><div class="wlge-group-title"><span class="wlge-dot" style="background:${color}"></span>${escapeHtml(label)}<span>${items.length}</span></div>`);
      for (const node of items) {
        const selected = (this.selected.type === 'node' && this.selected.id === String(node.id))
          || this.multiSelection.has(String(node.id));
        parts.push(`<button type="button" class="wlge-item${selected ? ' is-selected' : ''}" data-node-id="${escapeHtml(node.id)}" title="${escapeHtml(node.id)}">`
          + `<span class="wlge-dot" style="background:${color}"></span>`
          + `<span class="wlge-item-main"><span class="wlge-item-name">${escapeHtml(node.name || node.id)}</span>`
          + `<span class="wlge-item-sub">${escapeHtml(node.id)}${node.ownerFactionId ? ` · ${escapeHtml(node.ownerFactionId)}` : ''}</span></span>`
          + '</button>');
      }
      parts.push('</div>');
    }
    this._nodeListEl.innerHTML = parts.join('');
  }

  _renderEdgeList() {
    if (!this._el || !this._edgeListEl) return;
    const edges = this.document?.logic?.edges || [];
    const countEl = this._el.querySelector('.wlge-edge-count');
    if (countEl) countEl.textContent = `(${edges.length})`;
    const layer = this.document.getLayer();
    const snapshot = layer.getSnapshot();
    const search = String(this._el.querySelector('.wlge-edge-search')?.value || '').trim().toLowerCase();
    const filtered = edges.filter(edge => {
      if (!edge) return false;
      if (!search) return true;
      const fromNode = layer.getNode(edge.from);
      const toNode = layer.getNode(edge.to);
      const haystack = [
        edge.id || '', edge.from || '', edge.to || '',
        fromNode?.name || '', toNode?.name || '',
        edge.mode || '', EDGE_MODE_LABELS[edge.mode] || ''
      ].join(' ').toLowerCase();
      return haystack.includes(search);
    });
    if (filtered.length === 0) {
      this._edgeListEl.innerHTML = '<div class="wlge-empty">没有匹配的边</div>';
      return;
    }
    const parts = [];
    for (const edge of filtered) {
      const fromNode = layer.getNode(edge.from);
      const toNode = layer.getNode(edge.to);
      const fromName = fromNode?.name || edge.from;
      const toName = toNode?.name || edge.to;
      const modeLabel = EDGE_MODE_LABELS[edge.mode] || edge.mode || 'road';
      const selected = this.selected.type === 'edge' && this.selected.id === String(edge.id);
      const lineColor = edgeVisibleColor(edge, this._showStatus, snapshot).color;
      const direction = edge.bidirectional === false ? ' · 单向' : '';
      parts.push(`<button type="button" class="wlge-item${selected ? ' is-selected' : ''}" data-edge-id="${escapeHtml(edge.id)}" title="${escapeHtml(edge.id)}">`
        + `<span class="wlge-edge-swatch" style="background:${lineColor}"></span>`
        + `<span class="wlge-item-main"><span class="wlge-item-name">${escapeHtml(fromName)} → ${escapeHtml(toName)}</span>`
        + `<span class="wlge-item-sub">${escapeHtml(edge.id)} · ${escapeHtml(modeLabel)} · 权重 ${escapeHtml(resolveEdgeCost(edge))}${direction}</span></span>`
        + '</button>');
    }
    this._edgeListEl.innerHTML = parts.join('');
  }

  // ================ 右侧检查器 ================

  _renderInspector() {
    if (!this._inspectorEl || !this.document) return;
    if (this.multiSelection.size > 1) {
      this._inspectorEl.innerHTML = this._buildBatchInspector();
      return;
    }
    if (this.selected.type === 'location') {
      this._inspectorEl.innerHTML = this._buildLocationInspector();
      return;
    }
    if (this.selected.type === 'node') {
      this._inspectorEl.innerHTML = this._buildNodeInspector();
      return;
    }
    if (this.selected.type === 'edge') {
      this._inspectorEl.innerHTML = this._buildEdgeInspector();
      return;
    }
    if (this.selected.type === 'road') {
      this._inspectorEl.innerHTML = this._buildRoadInspector();
      return;
    }
    this._inspectorEl.innerHTML = this._buildOverviewInspector();
  }

  _buildOverviewInspector() {
    const logic = this.document.logic;
    const validation = this.document.validate();
    const issueHtml = validation.ok
      ? ''
      : `<div class="wlge-issues">${validation.errors.slice(0, 6).map(item => (
        `<div class="wlge-issue">${escapeHtml(item.id ? `${item.id}: ` : '')}${escapeHtml(item.message)}</div>`
      )).join('')}${validation.warnings.slice(0, 4).map(item => (
        `<div class="wlge-issue" style="color:#d8b45f;">${escapeHtml(item.message)}</div>`
      )).join('')}</div>`;
    const kindLegend = ROUTE_NODE_KINDS.map(kind => (
      `<span><i style="background:${NODE_KIND_COLORS[kind] || '#fff'}"></i>${escapeHtml(NODE_KIND_LABELS[kind] || kind)}</span>`
    )).join('');
    const statusLegend = [
      [ROUTE_STATUS.PASSABLE, '可走'],
      [ROUTE_STATUS.HOSTILE, '敌情挡'],
      [ROUTE_STATUS.CLOSED, '剧情封闭'],
      [ROUTE_STATUS.TERRAIN, '地形挡'],
      [ROUTE_STATUS.NO_ROUTE, '无路']
    ].map(([status, label]) => (
      `<span><i class="wlge-line" style="background:${ROUTE_STATUS_STYLES[status].color}"></i>${label}</span>`
    )).join('');
    const sectionKey = WORLD_LOGIC_SECTION_KEYS.includes(this._sectionKey) ? this._sectionKey : WORLD_LOGIC_SECTION_KEYS[0];
    const sectionValue = logic[sectionKey];
    const sectionJson = sectionValue == null ? '{}' : JSON.stringify(sectionValue, null, 2);
    const sectionOptions = WORLD_LOGIC_SECTION_KEYS.map(key => (
      `<option value="${key}"${key === sectionKey ? ' selected' : ''}>${key}</option>`
    )).join('');
    const roads = Array.isArray(logic.roads) ? logic.roads.length : 0;
    return `
      <div class="wlge-insp-head"><span class="wlge-insp-title">地图概览</span></div>
      <div class="wlge-stats">据点 ${logic.nodes.length} · 边 ${logic.edges.length} · 全局路 ${roads}</div>
      <div class="wlge-stat-line">结构校验：${validation.ok ? '通过' : `错误 ${validation.errors.length} / 警告 ${validation.warnings.length}`}</div>
      ${issueHtml}
      <div class="wlge-legend-title">据点图例</div>
      <div class="wlge-legend">${kindLegend}</div>
      <div class="wlge-legend-title">通行状态</div>
      <div class="wlge-legend">${statusLegend}</div>
      <div class="wlge-section-editor">
        <div class="wlge-legend-title">分区配置（JSON）</div>
        <div class="wlge-field"><label>分区</label><select data-role="section-key">${sectionOptions}</select></div>
        <textarea class="wlge-section-json" spellcheck="false">${escapeHtml(sectionJson)}</textarea>
        <div class="wlge-row-actions">
          <button type="button" class="wlge-btn wlge-primary" data-action="apply-section">应用</button>
          <button type="button" class="wlge-btn" data-action="reload-section">重载</button>
          <button type="button" class="wlge-btn" data-action="clear-section">清空分区</button>
        </div>
        <div class="wlge-note">编辑 worldLogic.${escapeHtml(sectionKey)}（combat / tariff / trace / siege / raid）；内容必须是 JSON 对象，清空分区会删除该键。</div>
      </div>
      <div class="wlge-note">选择左侧列表或画布上的据点/边/全局路查看与修改属性；点击画布空白或 Esc 回到概览。<br/>滚轮缩放 · 拖空白或中键平移 · 拖节点移动 · 选中据点右上角「+」拖到另一据点连线 · Delete 删除选中 · Ctrl+Z/Y 撤销/重做。</div>`;
  }

  _buildLocationInspector() {
    const location = this._locationsDraft().find(item => String(item?.id) === String(this.selected.id));
    if (!location) return this._buildOverviewInspector();
    const isCity = location.kind === CITY_LOCATION_KIND;
    const factionIds = this.document.factions.slice();
    if (location.factionId && !factionIds.includes(String(location.factionId))) factionIds.push(String(location.factionId));
    const factionOptions = ['<option value="">中立</option>'].concat(
      factionIds.map(id => `<option value="${escapeHtml(id)}"${String(location.factionId || '') === id ? ' selected' : ''}>${escapeHtml(id)}</option>`)
    ).join('');
    const regionOptions = ['<option value="">（按场景格查找）</option>'].concat(
      (this.project?.worldMap?.regions || []).map(region => (
        `<option value="${escapeHtml(region.id)}"${location.regionId === region.id ? ' selected' : ''}>${escapeHtml(region.name || region.id)}</option>`
      ))
    ).join('');
    const anchorOptions = ['center', 'topCenter', 'topLeft'].map(anchor => (
      `<option value="${anchor}"${(location.anchor || locationKindAnchor(location.kind)) === anchor ? ' selected' : ''}>${anchor === 'center' ? '格中心' : (anchor === 'topCenter' ? '格上边中点' : '格左上角')}</option>`
    )).join('');
    const kindOptions = isCity
      ? '<option value="city" selected>城池</option>'
      : WORLD_LOCATION_SITE_KINDS.map(kind => (
        `<option value="${kind}"${location.kind === kind ? ' selected' : ''}>${escapeHtml(NODE_KIND_LABELS[kind] || kind)}</option>`
      )).join('');
    const cell = Array.isArray(location.cell) ? location.cell : [];
    const configText = location.config ? JSON.stringify(location.config, null, 2) : '{}';
    const stateEntry = (this.project?.variables?.locationStates || []).find(entry => String(entry?.id) === String(location.id))
      || { id: location.id, kind: location.kind, ...defaultLocationState(location.kind) };
    const stateText = JSON.stringify(stateEntry, null, 2);
    return `
      <div class="wlge-insp-head">
        <span class="wlge-insp-title">${isCity ? '城池配置' : '据点配置'}</span>
        <code>${escapeHtml(location.id)}</code>
      </div>
      <div class="wlge-field"><label>ID</label><code style="color:#8ea4c9;font-size:11px;word-break:break-all;">${escapeHtml(location.id)}</code></div>
      <div class="wlge-field"><label>名称</label><input type="text" data-scope="location" data-prop="name" value="${escapeHtml(location.name || '')}" /></div>
      <div class="wlge-field"><label>地图名</label><input type="text" data-scope="location" data-prop="mapName" value="${escapeHtml(location.mapName || '')}" placeholder="缺省用名称" /></div>
      <div class="wlge-field"><label>类别</label><select data-scope="location" data-prop="kind"${isCity ? ' disabled' : ''}>${kindOptions}</select></div>
      <div class="wlge-field"><label>归属阵营</label><select data-scope="location" data-prop="factionId">${factionOptions}</select></div>
      <div class="wlge-field"><label>承载场景</label><input type="text" data-scope="location" data-prop="sceneId" value="${escapeHtml(location.sceneId || '')}" placeholder="如 S09" /></div>
      <div class="wlge-field"><label>所属 Region</label><select data-scope="location" data-prop="regionId">${regionOptions}</select></div>
      <div class="wlge-field"><label>格行（0 起）</label><input class="wlge-coord-input" type="number" step="1" data-scope="location" data-prop="cellRow" value="${escapeHtml(cell[0] ?? '')}" /></div>
      <div class="wlge-field"><label>格列（0 起）</label><input class="wlge-coord-input" type="number" step="1" data-scope="location" data-prop="cellCol" value="${escapeHtml(cell[1] ?? '')}" /></div>
      <div class="wlge-field"><label>落点锚</label><select data-scope="location" data-prop="anchor">${anchorOptions}</select></div>
      <div class="wlge-field-col wlge-field">
        <label>业务配置（JSON）</label>
        <textarea class="wlge-location-config" spellcheck="false" style="min-height:100px;">${escapeHtml(configText)}</textarea>
      </div>
      <div class="wlge-field-col wlge-field">
        <label>初始运行时状态（JSON）</label>
        <textarea class="wlge-location-state" spellcheck="false" style="min-height:100px;">${escapeHtml(stateText)}</textarea>
      </div>
      <div class="wlge-row-actions">
        <button type="button" class="wlge-btn wlge-primary" data-action="apply-location-config">应用业务配置</button>
        <button type="button" class="wlge-btn" data-action="apply-location-state">应用初始状态</button>
        <button type="button" class="wlge-btn" data-action="regenerate-logic">↻ 应用并重新生成路径</button>
        <button type="button" class="wlge-btn wlge-danger" data-action="delete-selected">删除地点</button>
      </div>
      <div class="wlge-note">${isCity
        ? '城池的运行时状态（资源/民心/建筑损毁）保存在 locationStates，由玩法结算更新；此处只改静态定义。'
        : '据点静态配置（如 banditLair/loot/tollRate）投影到生成节点；桥毁/渡口无船/关隘破洞等运行时状态写 locationStates。'}
      <br/>修改后点击「应用并重新生成路径」按城池+据点+任务场景+路网重建 worldLogic。</div>`;
  }

  _updateLocationInDraft(locationId, patch = {}) {
    const locations = this._locationsDraft();
    const location = locations.find(item => String(item?.id) === String(locationId));
    if (!location) return null;
    Object.assign(location, patch);
    for (const key of Object.keys(patch)) {
      if (patch[key] == null || patch[key] === '') delete location[key];
    }
    this._locationsDirty = true;
    return location;
  }

  _commitLocationsChange(previousSnapshot, message = '') {
    this._locationsDirty = true;
    this._recordHistoryFrom(previousSnapshot);
    this._renderLocationLists();
    this._renderInspector();
    this._syncToolbarState();
    this._scheduleCanvasDraw();
    if (message) this._showToast(message);
  }

  _addLocation(type) {
    const locations = this._locationsDraft();
    const regions = this.project?.worldMap?.regions || [];
    const region = this._currentRegion() || regions[0];
    if (!region) {
      this._showToast('当前没有地图 Region，无法新建地点', 'warn');
      return;
    }
    const cw = Number(region.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
    const ch = Number(region.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
    const before = this._currentSnapshot;
    const usedCells = new Set(locations.filter(item => item.regionId === region.id && Array.isArray(item.cell))
      .map(item => `${Number(item.cell[0])},${Number(item.cell[1])}`));
    const sceneNames = new Map((this.project?.scenes || []).map(scene => [String(scene.id).toUpperCase(), scene.name || scene.id]));
    let row = -1;
    let col = -1;
    let sceneId = null;
    for (let r = 0; r < Math.floor(Number(region.rows) || 0) && row < 0; r += 1) {
      for (let c = 0; c < Math.floor(Number(region.cols) || 0); c += 1) {
        if (usedCells.has(`${r},${c}`)) continue;
        const cell = region.grid?.[r]?.[c];
        if (type === 'city') {
          const candidateScene = typeof cell === 'string' ? cell : cell?.sceneId;
          if (!candidateScene) continue;
          sceneId = String(candidateScene);
        }
        row = r;
        col = c;
        break;
      }
    }
    if (row < 0 || col < 0) {
      this._showToast(type === 'city' ? '没有尚未配置城池的场景格' : '当前地图没有空闲格', 'warn');
      return;
    }
    let index = 1;
    let id = '';
    let name = '';
    if (type === 'city') {
      const token = sceneId.toLowerCase();
      while (locations.some(item => String(item.id) === `city.${token}_settlement${index > 1 ? index : ''}`)) index += 1;
      id = `city.${token}_settlement${index > 1 ? index : ''}`;
      name = sceneNames.get(sceneId.toUpperCase()) || `${sceneId}城`;
      locations.push({
        id,
        kind: CITY_LOCATION_KIND,
        name,
        nodeId: `city.${token}`,
        sceneId,
        regionId: region.id
      });
    } else {
      const kindSelect = this._el?.querySelector('.wlge-add-site-kind');
      const kind = WORLD_LOCATION_SITE_KINDS.includes(kindSelect?.value) ? kindSelect.value : 'junction';
      while (locations.some(item => String(item.id) === `${kind}.${index}`)) index += 1;
      id = `${kind}.${index}`;
      name = `${NODE_KIND_LABELS[kind] || kind}${index}`;
      locations.push({
        id,
        kind,
        name,
        regionId: region.id,
        cell: [row, col],
        anchor: locationKindAnchor(kind)
      });
    }
    this.selected = { type: 'location', id };
    this.multiSelection.clear();
    this._locationsDirty = true;
    this._recordHistoryFrom(before);
    this._renderLocationLists();
    this._renderInspector();
    this._syncToolbarState();
    this._scheduleCanvasDraw();
    this._showToast(`已新建${type === 'city' ? '城池' : '据点'}，可修改后点击「重新生成路径」`);
  }

  _regenerateWorldLogic() {
    if (!this.document) return;
    const validation = validateWorldLocations(this.project?.worldLocations || []);
    if (!validation.ok) {
      this._showToast(`地点配置校验失败：${validation.errors[0]?.message || '结构非法'}`, 'error');
      return;
    }
    const before = this._currentSnapshot;
    const generated = buildWorldLogicFromLocations({ project: this.project, quests: this._quests });
    const nextLogic = {
      ...this.document.logic,
      nodes: generated.nodes,
      edges: generated.edges
    };
    const mover = this.document.getLayer().moverFactionId;
    this.document.setLogic(nextLogic, {
      factions: this._collectFactions(nextLogic),
      moverFactionId: mover
    });
    this.document.markDirty();
    this._autoLayer = this._buildAutoLayer();
    this.document.setAutoLayer(this._autoLayer);
    this._syncSelection();
    this._recordHistoryFrom(before);
    this._renderLeftLists();
    this._renderLocationLists();
    this._renderInspector();
    this._renderDrawer();
    this._drawCanvas();
    this._syncToolbarState();
    const gaps = generated.gaps?.length ? `，${generated.gaps.length} 条提示` : '';
    this._showToast(`已重新生成 ${generated.nodes.length} 个节点 / ${generated.edges.length} 条边${gaps}`);
  }

  _buildBatchInspector() {
    const layer = this.document.getLayer();
    const ids = [...this.multiSelection].filter(id => layer.getNode(id));
    const names = ids.map(id => layer.getNode(id)?.name || id);
    const factionIds = this.document.factions.slice();
    const kindOptions = ROUTE_NODE_KINDS.map(kind => (
      `<option value="${kind}">${escapeHtml(NODE_KIND_LABELS[kind] || kind)}</option>`
    )).join('');
    const factionOptions = factionIds.map(id => (
      `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`
    )).join('');
    return `
      <div class="wlge-insp-head">
        <span class="wlge-insp-title">批量编辑</span>
        <strong>已选 ${ids.length} 个据点</strong>
      </div>
      <div class="wlge-field"><label>设为类别</label><select data-role="batch-kind"><option value="">保持原类别</option>${kindOptions}</select></div>
      <div class="wlge-field"><label>设为阵营</label><select data-role="batch-owner"><option value="">保持原阵营</option><option value="__neutral__">中立（清空归属）</option>${factionOptions}</select></div>
      <div class="wlge-row-actions">
        <button type="button" class="wlge-btn wlge-danger" data-action="delete-batch">删除选中据点</button>
      </div>
      <div class="wlge-note">${escapeHtml(names.join('、'))}</div>
      <div class="wlge-note">Ctrl/⌘ + 点击左侧列表或画布据点可增减多选；批量改类别/阵营会一次提交并生成一条撤销记录。</div>`;
  }

  _buildNodeInspector() {
    const node = this.document.getLayer().getNode(this.selected.id);
    if (!node) return this._buildOverviewInspector();
    const source = resolveRouteSource(node.source);
    const factionIds = this.document.factions.slice();
    if (node.ownerFactionId && !factionIds.includes(String(node.ownerFactionId))) {
      factionIds.push(String(node.ownerFactionId));
    }
    const factionOptions = ['<option value="">中立</option>'].concat(
      factionIds.map(id => `<option value="${escapeHtml(id)}"${String(node.ownerFactionId ?? '') === id ? ' selected' : ''}>${escapeHtml(id)}</option>`)
    ).join('');
    const kindOptions = ROUTE_NODE_KINDS.map(kind => (
      `<option value="${kind}"${node.kind === kind ? ' selected' : ''}>${escapeHtml(NODE_KIND_LABELS[kind] || kind)}</option>`
    )).join('');
    const position = node.position || {};
    return `
      <div class="wlge-insp-head">
        <span class="wlge-insp-title">据点</span>
        <strong>${escapeHtml(node.name || node.id)}</strong>
        <span class="wlge-tag">${escapeHtml(source)}${node.autoRevision != null ? ` r${escapeHtml(node.autoRevision)}` : ''}</span>
      </div>
      <div class="wlge-field"><label>ID</label><code style="color:#8ea4c9;font-size:11px;word-break:break-all;">${escapeHtml(node.id)}</code></div>
      <div class="wlge-field"><label>名称</label><input type="text" data-scope="node" data-prop="name" value="${escapeHtml(node.name || '')}" /></div>
      <div class="wlge-field"><label>类别</label><select data-scope="node" data-prop="kind">${kindOptions}</select></div>
      <div class="wlge-field"><label>坐标 X</label><input class="wlge-coord-input" type="number" step="any" data-scope="node" data-prop="x" value="${escapeHtml(position.x ?? '')}" /></div>
      <div class="wlge-field"><label>坐标 Y</label><input class="wlge-coord-input" type="number" step="any" data-scope="node" data-prop="y" value="${escapeHtml(position.y ?? '')}" /></div>
      <div class="wlge-field"><label>归属阵营</label><select data-scope="node" data-prop="ownerFactionId">${factionOptions}</select></div>
      <div class="wlge-field"><label>规模</label><input type="number" step="1" data-scope="node" data-prop="level" value="${escapeHtml(node.level ?? '')}" /></div>
      ${node.kind === 'pass' ? `<div class="wlge-field"><label>关税税率</label><input type="number" step="any" data-scope="node" data-prop="tollRate" value="${escapeHtml(node.tollRate ?? '')}" /></div>` : ''}
      <div class="wlge-field"><label>锚点场景</label><input type="text" data-scope="node" data-prop="anchorSceneId" value="${escapeHtml(node.ref?.sceneId ?? '')}" placeholder="如 S09" /></div>
      <div class="wlge-field"><label>锚点 ID</label><input type="text" data-scope="node" data-prop="anchorId" value="${escapeHtml(node.ref?.anchorId ?? '')}" placeholder="场景锚点 anchorId" /></div>
      <div class="wlge-note">场景锚点引用 ref={sceneId, anchorId}：保存时按锚点位置对账节点坐标；旧 ref.id 状态绑定不受影响。</div>`;
  }

  _buildEdgeInspector() {
    const edge = this.document.getLayer().getEdge(this.selected.id);
    if (!edge) return this._buildOverviewInspector();
    const conditions = resolveEdgeConditions(edge);
    const source = resolveRouteSource(edge.source);
    const modeOptions = ROUTE_EDGE_MODES.map(mode => (
      `<option value="${mode}"${(edge.mode || 'road') === mode ? ' selected' : ''}>${escapeHtml(EDGE_MODE_LABELS[mode] || mode)}（${mode}）</option>`
    )).join('');
    const fromNode = this.document.getLayer().getNode(edge.from);
    const toNode = this.document.getLayer().getNode(edge.to);
    const crossingNodes = [...this.document.getLayer().nodes.values()]
      .filter(node => ROUTE_CROSSING_KINDS.includes(node.kind));
    const crossingOptions = ['<option value="">（无关隘/桥渡）</option>'].concat(
      crossingNodes.map(node => (
        `<option value="${escapeHtml(node.id)}"${String(conditions.crossingNodeId || '') === String(node.id) ? ' selected' : ''}>${escapeHtml(node.name || node.id)}</option>`
      ))
    ).join('');
    const factionIds = Array.isArray(conditions.factionIds) ? conditions.factionIds.join(',') : '';
    const roadTypeOptions = ['<option value="">（默认）</option>'].concat(
      ROUTE_ROAD_TYPES.map(roadType => (
        `<option value="${roadType}"${edge.roadType === roadType ? ' selected' : ''}>${escapeHtml(ROAD_TYPE_LABELS[roadType] || roadType)}</option>`
      ))
    ).join('');
    const march = resolveEdgeMarch(edge);
    return `
      <div class="wlge-insp-head">
        <span class="wlge-insp-title">边</span>
        <code>${escapeHtml(edge.id)}</code>
        <span class="wlge-tag">${escapeHtml(source)}${edge.autoRevision != null ? ` r${escapeHtml(edge.autoRevision)}` : ''}</span>
      </div>
      <div class="wlge-field"><label>连接</label><span style="color:#c8d3e6;">${escapeHtml(fromNode?.name || edge.from)} → ${escapeHtml(toNode?.name || edge.to)}</span></div>
      <div class="wlge-field"><label>形态</label><select data-scope="edge" data-prop="mode">${modeOptions}</select></div>
      <div class="wlge-field"><label>权重</label><input type="number" step="any" data-scope="edge" data-prop="cost" value="${escapeHtml(resolveEdgeCost(edge))}" /></div>
      <div class="wlge-field"><label>路面</label><select data-scope="edge" data-prop="roadType">${roadTypeOptions}</select></div>
      <div class="wlge-field"><label>粮耗系数</label><input type="number" step="any" min="0" data-scope="edge" data-prop="marchFoodScale" value="${escapeHtml(edge.march?.foodScale ?? '')}" placeholder="按路面默认 ${march.foodScale}" /></div>
      <div class="wlge-field"><label>伤亡风险</label><input type="number" step="any" min="0" max="1" data-scope="edge" data-prop="marchCasualtyRisk" value="${escapeHtml(edge.march?.casualtyRisk ?? '')}" placeholder="按路面默认 ${march.casualtyRisk}" /></div>
      <div class="wlge-field"><label>通行</label><label class="wlge-check-label"><input type="checkbox" data-scope="edge" data-prop="bidirectional"${edge.bidirectional === false ? '' : ' checked'} /> 双向可走</label></div>
      <div class="wlge-field"><label>粮道</label><label class="wlge-check-label"><input type="checkbox" data-scope="edge" data-prop="supply"${edge.supply === true ? ' checked' : ''} /> 粮道运粮段</label></div>
      <div class="wlge-field"><label>过关节点</label><select data-scope="conditions" data-prop="crossingNodeId">${crossingOptions}</select></div>
      <div class="wlge-field"><label>阵营白名单</label><input type="text" data-scope="conditions" data-prop="factionIds" value="${escapeHtml(factionIds)}" placeholder="逗号分隔，空=全通" /></div>
      <div class="wlge-field"><label>封路至日</label><input type="number" step="1" data-scope="conditions" data-prop="blockedUntilDay" value="${escapeHtml(conditions.blockedUntilDay ?? '')}" /></div>
      <div class="wlge-field"><label>地形阻隔</label><label class="wlge-check-label"><input type="checkbox" data-scope="conditions" data-prop="terrainBlocked"${conditions.terrainBlocked === true ? ' checked' : ''} /> 永久阻隔</label></div>`;
  }

  _buildRoadInspector() {
    const road = this.document.getRoad(this.selected.id);
    if (!road) return this._buildOverviewInspector();
    const nodes = this.document.logic.nodes || [];
    const nodeOptions = selectedId => nodes.map(node => (
      `<option value="${escapeHtml(node.id)}"${String(node.id) === String(selectedId ?? '') ? ' selected' : ''}>${escapeHtml(node.name || node.id)}</option>`
    )).join('');
    const roadTypeOptions = ['<option value="">（默认）</option>'].concat(
      ROUTE_ROAD_TYPES.map(roadType => (
        `<option value="${roadType}"${road.roadType === roadType ? ' selected' : ''}>${escapeHtml(ROAD_TYPE_LABELS[roadType] || roadType)}</option>`
      ))
    ).join('');
    const segmentsText = Array.isArray(road.segments) ? road.segments.join(', ') : '';
    return `
      <div class="wlge-insp-head">
        <span class="wlge-insp-title">全局路</span>
        <code>${escapeHtml(road.id)}</code>
      </div>
      <div class="wlge-field"><label>ID</label><code style="color:#8ea4c9;font-size:11px;word-break:break-all;">${escapeHtml(road.id)}</code></div>
      <div class="wlge-field"><label>起点</label><select data-scope="road" data-prop="from">${nodeOptions(road.from)}</select></div>
      <div class="wlge-field"><label>终点</label><select data-scope="road" data-prop="to">${nodeOptions(road.to)}</select></div>
      <div class="wlge-field"><label>默认路面</label><select data-scope="road" data-prop="roadType">${roadTypeOptions}</select></div>
      <div class="wlge-field"><label>粮耗系数</label><input type="number" step="any" min="0" data-scope="road" data-prop="marchFoodScale" value="${escapeHtml(road.march?.foodScale ?? '')}" /></div>
      <div class="wlge-field"><label>伤亡风险</label><input type="number" step="any" min="0" max="1" data-scope="road" data-prop="marchCasualtyRisk" value="${escapeHtml(road.march?.casualtyRisk ?? '')}" /></div>
      <div class="wlge-field"><label>段链顺序</label><input type="text" data-scope="road" data-prop="segments" value="${escapeHtml(segmentsText)}" placeholder="逗号分隔的段 id" /></div>
      <div class="wlge-note">全局路定义只描述逻辑层（起点/终点/默认路面/段链顺序）；场景侧路段多边形通过 roadId 关联本道路。ID 创建后只读；删除请用顶部「删除」或 Delete。</div>`;
  }

  _handleInspectorClick(event) {
    const button = event.target?.closest?.('[data-action]');
    if (!button || !this.document) return;
    const action = button.dataset.action;
    if (action === 'delete-batch') {
      this._deleteSelected();
      return;
    }
    if (action === 'delete-selected') {
      this._deleteSelected();
      return;
    }
    if (action === 'regenerate-logic') {
      this._regenerateWorldLogic();
      return;
    }
    if (action === 'apply-location-config' && this.selected.type === 'location') {
      const textarea = this._inspectorEl?.querySelector('.wlge-location-config');
      let parsed;
      try {
        parsed = JSON.parse(String(textarea?.value ?? '').trim() || '{}');
      } catch (error) {
        this._showToast(`业务配置 JSON 解析失败：${error.message}`, 'error');
        return;
      }
      if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
        this._showToast('业务配置必须是 JSON 对象', 'warn');
        return;
      }
      const before = this._currentSnapshot;
      this._updateLocationInDraft(this.selected.id, { config: parsed });
      this._commitLocationsChange(before, '已应用地点业务配置');
      return;
    }
    if (action === 'apply-location-state' && this.selected.type === 'location') {
      const textarea = this._inspectorEl?.querySelector('.wlge-location-state');
      let parsed;
      try {
        parsed = JSON.parse(String(textarea?.value ?? '').trim() || '{}');
      } catch (error) {
        this._showToast(`初始状态 JSON 解析失败：${error.message}`, 'error');
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this._showToast('初始状态必须是 JSON 对象', 'warn');
        return;
      }
      const location = this._locationsDraft().find(item => String(item?.id) === String(this.selected.id));
      if (!location) return;
      const before = this._currentSnapshot;
      this.project.variables = this.project.variables || {};
      const list = Array.isArray(this.project.variables.locationStates)
        ? this.project.variables.locationStates
        : [];
      const index = list.findIndex(entry => String(entry?.id) === String(location.id));
      const nextEntry = {
        ...(index >= 0 ? list[index] : {}),
        ...parsed,
        id: location.id,
        kind: location.kind
      };
      if (index >= 0) list[index] = nextEntry;
      else list.push(nextEntry);
      this.project.variables.locationStates = list;
      this._commitLocationsChange(before, '已应用初始运行时状态');
      return;
    }
    if (action === 'reload-section') {
      this._renderInspector();
      return;
    }
    const key = WORLD_LOGIC_SECTION_KEYS.includes(this._sectionKey) ? this._sectionKey : WORLD_LOGIC_SECTION_KEYS[0];
    if (action === 'apply-section') {
      const textarea = this._inspectorEl?.querySelector('.wlge-section-json');
      let parsed;
      try {
        parsed = JSON.parse(String(textarea?.value ?? '').trim() || 'null');
      } catch (error) {
        this._showToast(`JSON 解析失败：${error.message}`, 'error');
        return;
      }
      if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
        this._showToast('分区内容必须是 JSON 对象或 null', 'warn');
        return;
      }
      const result = this.document.updateSection(key, parsed);
      if (!result.ok) {
        this._showToast(`应用失败：${result.code}`, 'error');
        return;
      }
      this._showToast(parsed === null ? `已清除分区 ${key}` : `已应用分区 ${key}`);
      return;
    }
    if (action === 'clear-section') {
      const confirmFn = typeof window !== 'undefined' && typeof window.confirm === 'function'
        ? window.confirm.bind(window)
        : null;
      if (confirmFn && !confirmFn(`确定删除 worldLogic.${key} 分区？`)) return;
      this.document.updateSection(key, null);
      this._showToast(`已清除分区 ${key}`);
    }
  }

  _handleInspectorChange(target) {
    if (!target?.dataset || !this.document) return;
    if (target.dataset.role === 'section-key') {
      this._sectionKey = target.value || WORLD_LOGIC_SECTION_KEYS[0];
      this._renderInspector();
      return;
    }
    if (target.dataset.role === 'batch-kind') {
      if (!target.value) return;
      const result = this.document.updateNodes(this.multiSelection, { kind: target.value });
      if (!result.ok) {
        this._showToast(`批量改类别失败：${result.code}`, 'warn');
        this._renderInspector();
      }
      return;
    }
    if (target.dataset.role === 'batch-owner') {
      const raw = target.value;
      if (!raw) return;
      const ownerFactionId = raw === '__neutral__' ? null : raw;
      const result = this.document.updateNodes(this.multiSelection, { ownerFactionId });
      if (!result.ok) {
        this._showToast(`批量改阵营失败：${result.code}`, 'warn');
        this._renderInspector();
      }
      return;
    }
    if (this.selected.type === 'location' && target.dataset.scope === 'location') {
      const prop = target.dataset.prop;
      const location = this._locationsDraft().find(item => String(item?.id) === String(this.selected.id));
      if (!location || !prop) return;
      const before = this._currentSnapshot;
      let patch = null;
      if (prop === 'cellRow' || prop === 'cellCol') {
        const row = prop === 'cellRow' ? toNumberOrNull(target.value) : Number(location.cell?.[0]);
        const col = prop === 'cellCol' ? toNumberOrNull(target.value) : Number(location.cell?.[1]);
        if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) {
          this._showToast('格行/格列必须是非负整数', 'warn');
          this._renderInspector();
          return;
        }
        patch = { cell: [row, col] };
      } else if (prop === 'sceneId') {
        patch = { sceneId: String(target.value || '').trim() || null };
      } else if (prop === 'factionId' || prop === 'regionId') {
        patch = { [prop]: target.value || null };
      } else if (prop === 'kind') {
        if (location.kind === CITY_LOCATION_KIND) return;
        if (!WORLD_LOCATION_SITE_KINDS.includes(target.value)) return;
        patch = { kind: target.value, anchor: locationKindAnchor(target.value) };
      } else if (prop === 'name' || prop === 'mapName' || prop === 'anchor') {
        patch = { [prop]: String(target.value || '').trim() || null };
        if (prop === 'name' && !patch.name) {
          this._showToast('名称不能为空', 'warn');
          this._renderInspector();
          return;
        }
      } else {
        patch = { [prop]: target.value };
      }
      if (!patch) return;
      this._updateLocationInDraft(this.selected.id, patch);
      this._commitLocationsChange(before);
      return;
    }
    const scope = target.dataset.scope;
    const prop = target.dataset.prop;
    if (!scope || !prop) return;
    const isCheckbox = target.type === 'checkbox';
    const raw = isCheckbox ? target.checked : target.value;

    if (scope === 'node' && this.selected.type === 'node') {
      if (prop === 'x' || prop === 'y') {
        const node = this.document.getLayer().getNode(this.selected.id);
        const next = { ...(node?.position || {}), [prop]: toNumberOrNull(raw) };
        if (Number.isFinite(next.x) && Number.isFinite(next.y)) {
          this.document.moveNode(this.selected.id, next);
        } else {
          this._renderInspector();
        }
        return;
      }
      if (prop === 'ownerFactionId') {
        this.document.updateNode(this.selected.id, { ownerFactionId: raw || null });
        return;
      }
      const value = target.type === 'number' ? toNumberOrNull(raw) : raw;
      this.document.updateNode(this.selected.id, { [prop]: value });
      return;
    }
    if (scope === 'edge' && this.selected.type === 'edge') {
      if (prop === 'bidirectional') {
        this.document.updateEdge(this.selected.id, { bidirectional: raw === false ? false : null });
        return;
      }
      if (prop === 'supply') {
        this.document.updateEdge(this.selected.id, { supply: raw === true ? true : null });
        return;
      }
      if (prop === 'roadType') {
        this.document.updateEdge(this.selected.id, { roadType: raw || null });
        return;
      }
      if (prop === 'marchFoodScale' || prop === 'marchCasualtyRisk') {
        const edge = this.document.getLayer().getEdge(this.selected.id);
        const march = { ...(edge?.march || {}) };
        const key = prop === 'marchFoodScale' ? 'foodScale' : 'casualtyRisk';
        const value = toNumberOrNull(raw);
        if (value == null) delete march[key];
        else march[key] = value;
        this.document.updateEdge(this.selected.id, { march: Object.keys(march).length > 0 ? march : null });
        return;
      }
      this.document.updateEdge(this.selected.id, {
        [prop]: target.type === 'number' ? toNumberOrNull(raw) : raw
      });
      return;
    }
    if (scope === 'conditions' && this.selected.type === 'edge') {
      let value = raw;
      if (target.type === 'number') value = toNumberOrNull(raw);
      if (isCheckbox) value = raw === true ? true : null;
      if (prop === 'factionIds') {
        value = String(raw || '').split(',').map(item => item.trim()).filter(Boolean);
        if (value.length === 0) value = null;
      }
      if (prop === 'crossingNodeId' && !raw) value = null;
      this.document.updateEdgeConditions(this.selected.id, { [prop]: value });
      return;
    }
    if (scope === 'road' && this.selected.type === 'road') {
      const road = this.document.getRoad(this.selected.id);
      let result = null;
      if (prop === 'from' || prop === 'to') {
        result = this.document.updateRoad(this.selected.id, { [prop]: raw || null });
      } else if (prop === 'roadType') {
        result = this.document.updateRoad(this.selected.id, { roadType: raw || null });
      } else if (prop === 'marchFoodScale' || prop === 'marchCasualtyRisk') {
        const march = { ...(road?.march || {}) };
        const key = prop === 'marchFoodScale' ? 'foodScale' : 'casualtyRisk';
        const value = toNumberOrNull(raw);
        if (value == null) delete march[key];
        else march[key] = value;
        result = this.document.updateRoad(this.selected.id, { march: Object.keys(march).length > 0 ? march : null });
      } else if (prop === 'segments') {
        const segments = String(raw || '').split(',').map(item => item.trim()).filter(Boolean);
        result = this.document.updateRoad(this.selected.id, { segments: segments.length > 0 ? segments : null });
      } else {
        result = this.document.updateRoad(this.selected.id, {
          [prop]: target.type === 'number' ? toNumberOrNull(raw) : raw
        });
      }
      if (result && result.ok === false) {
        this._showToast(`修改全局路失败：${result.message || ROAD_ERROR_MESSAGES[result.code] || result.code}`, 'warn');
        this._renderInspector();
      }
    }
  }

  _updateInspectorPosition() {
    if (!this._inspectorEl || this.selected.type !== 'node') return;
    const node = this.document.getLayer().getNode(this.selected.id);
    if (!node) return;
    const xEl = this._inspectorEl.querySelector('[data-scope="node"][data-prop="x"]');
    const yEl = this._inspectorEl.querySelector('[data-scope="node"][data-prop="y"]');
    if (xEl) xEl.value = String(node.position?.x ?? '');
    if (yEl) yEl.value = String(node.position?.y ?? '');
  }

  // ================ 顶部工具条 ================

  _syncToolbarState() {
    if (!this._el) return;
    const dirtyEl = this._el.querySelector('.wlge-dirty');
    if (dirtyEl) {
      const dirty = this.document?.isDirty() || this._worldMapDirty || this._locationsDirty;
      dirtyEl.textContent = this._saving ? '保存中…' : (dirty ? '● 未保存' : '');
    }
    const saveBtn = this._el.querySelector('.wlge-save');
    if (saveBtn) saveBtn.disabled = this._saving === true;
    const undoBtn = this._el.querySelector('.wlge-undo');
    if (undoBtn) undoBtn.disabled = this._undoStack.length === 0;
    const redoBtn = this._el.querySelector('.wlge-redo');
    if (redoBtn) redoBtn.disabled = this._redoStack.length === 0;
    const deleteBtn = this._el.querySelector('.wlge-delete');
    if (deleteBtn) deleteBtn.disabled = !this.selected.type;
    const addNodeBtn = this._el.querySelector('.wlge-add-node');
    if (addNodeBtn) addNodeBtn.dataset.active = this._addMode === 'node' ? '1' : '0';
    const zoomEl = this._el.querySelector('.wlge-zoom-label');
    if (zoomEl) {
      const pct = this._fitScale > 0 ? Math.round((this._view.scale / this._fitScale) * 100) : 100;
      zoomEl.textContent = `${pct}%`;
    }
    const resultEl = this._el.querySelector('.wlge-route-result');
    if (resultEl) {
      const result = this.routeResult;
      if (!result) {
        resultEl.textContent = '';
        resultEl.style.color = '#9c927c';
      } else if (!result.ok) {
        resultEl.textContent = `[${result.code || 'error'}] ${result.message || '不可达'}`;
        resultEl.style.color = '#e74c3c';
      } else {
        const cost = Number.isFinite(Number(result.cost)) ? Number(result.cost).toFixed(1) : '-';
        resultEl.textContent = `可走：${result.nodeIds?.length || 0} 节点 / 总权重 ${cost}`;
        resultEl.style.color = '#4caf50';
      }
    }
    this._syncHint();
  }

  _syncRoadControls() {
    if (!this._el) return;
    const toggle = this._el.querySelector('.wlge-layer-road');
    if (toggle) toggle.checked = this._showRoadLayer === true;
    const bgToggle = this._el.querySelector('.wlge-layer-background');
    if (bgToggle) bgToggle.checked = this._showBackground === true;
    const tools = this._el.querySelector('.wlge-road-tools');
    if (tools) tools.style.display = this._showRoadLayer ? 'inline-flex' : 'none';
    for (const btn of this._el.querySelectorAll('[data-road-tool]')) {
      btn.dataset.active = btn.dataset.roadTool === this._roadTool ? '1' : '0';
    }
  }

  _syncHint() {
    const hintEl = this._el?.querySelector('.wlge-hint');
    if (!hintEl) return;
    let modeHint = '滚轮缩放 · 拖空白/中键平移 · 拖节点移动（Shift 吸附 1/8 格） · 选中据点右上角「+」拖出连线';
    if (this.multiSelection.size > 1) {
      modeHint = `已多选 ${this.multiSelection.size} 个据点：右侧可批量改类别/阵营，Delete 批量删除，Esc 取消多选`;
    }
    if (this._showRoadLayer && this._roadTool !== 'select') {
      const roadHints = {
        roadCell: '路网工具·道路格：点击格子切换道路标记（开启时自动补相邻连线）',
        connect: '路网工具·连线：依次点击两个正交相邻道路格',
        deleteEdge: '路网工具·删边：点击一条道路连线删除',
        poiPass: '路网工具·设关隘：点击格子设为关隘',
        poiFerry: '路网工具·设渡口：点击格子设为渡口',
        poiClear: '路网工具·清落点：点击格子清除 POI 落点'
      };
      modeHint = roadHints[this._roadTool] || modeHint;
    } else if (this._addMode === 'node') {
      modeHint = `放置模式：点击画布空白处放置「${NODE_KIND_LABELS[this._addKind] || this._addKind}」（Esc 取消）`;
    } else if (this._connecting) {
      modeHint = '连线模式：拖到目标据点上松开完成连线（Esc 取消）';
    }
    const coords = this._pointerWorld
      ? ` · 世界坐标 (${Math.round(this._pointerWorld.x)}, ${Math.round(this._pointerWorld.y)})`
      : '';
    const text = `${modeHint}${coords}`;
    if (text !== this._lastHint) {
      hintEl.textContent = text;
      this._lastHint = text;
    }
  }

  _switchRegion(regionId) {
    this.selectedRegionId = regionId || null;
    this._roadPendingCell = null;
    this._backgroundPrimedKey = '';
    this._primeBackground(this._currentRegion());
    this._resizeCanvas();
    this._fitView();
    this._drawCanvas();
    this._syncToolbarState();
  }

  _setMoverFaction(factionId) {
    if (!this.document) return;
    this.document.setMoverFaction(factionId);
    this.routeResult = null;
    this._populateMoverSelect();
    this._syncToolbarState();
    this._renderEdgeList();
    this._scheduleCanvasDraw();
  }

  _toggleAddNodeMode() {
    this._addMode = this._addMode === 'node' ? null : 'node';
    this._connecting = null;
    this._syncToolbarState();
    this._scheduleCanvasDraw();
  }

  _deleteSelected() {
    if (!this.document || !this.selected.type) return;
    const confirmFn = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm.bind(window)
      : null;
    if (this.selected.type === 'location') {
      if (confirmFn && !confirmFn('确定删除该地点配置？生成节点与路径需重新生成后才会移除。')) return;
      const before = this._currentSnapshot;
      const targetId = String(this.selected.id);
      this.project.worldLocations = this._locationsDraft().filter(item => String(item?.id) !== targetId);
      const stateList = this.project?.variables?.locationStates;
      if (Array.isArray(stateList)) {
        this.project.variables.locationStates = stateList.filter(entry => String(entry?.id) !== targetId);
      }
      this.selected = { type: null, id: null };
      this.multiSelection.clear();
      this._locationsDirty = true;
      this._recordHistoryFrom(before);
      this._renderLocationLists();
      this._renderInspector();
      this._syncToolbarState();
      this._scheduleCanvasDraw();
      this._showToast('已删除地点配置，记得重新生成路径并保存');
      return;
    }
    if (this.selected.type === 'node' && this.multiSelection.size > 1) {
      const layer = this.document.getLayer();
      const ids = [...this.multiSelection].filter(id => layer.getNode(id));
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const linked = (this.document.logic.edges || [])
        .filter(edge => idSet.has(String(edge.from)) || idSet.has(String(edge.to)))
        .length;
      const text = `确定删除选中的 ${ids.length} 个据点？${linked > 0 ? `将级联删除 ${linked} 条关联边。` : ''}`;
      if (confirmFn && !confirmFn(text)) return;
      this.document.removeNodes(ids);
      this._showToast(`已删除 ${ids.length} 个据点`);
      return;
    }
    if (this.selected.type === 'node') {
      const node = this.document.getLayer().getNode(this.selected.id);
      if (!node) return;
      const linked = (this.document.logic.edges || [])
        .filter(edge => String(edge.from) === String(node.id) || String(edge.to) === String(node.id))
        .length;
      const text = linked > 0
        ? `确定删除据点「${node.name || node.id}」？将级联删除 ${linked} 条关联边。`
        : `确定删除据点「${node.name || node.id}」？`;
      if (confirmFn && !confirmFn(text)) return;
      this.document.removeNode(node.id);
      this._showToast('已删除据点');
      return;
    }
    if (this.selected.type === 'edge') {
      if (confirmFn && !confirmFn('确定删除该连线？')) return;
      this.document.removeEdge(this.selected.id);
      this._showToast('已删除边');
      return;
    }
    if (this.selected.type === 'road') {
      if (confirmFn && !confirmFn('确定删除该全局路定义？场景侧路段的多边形不会自动删除。')) return;
      this.document.removeRoad(this.selected.id);
      this._showToast('已删除全局路');
    }
  }

  _addRoad() {
    if (!this.document) return;
    const nodes = this.document.logic.nodes || [];
    if (nodes.length < 2) {
      this._showToast('至少需要两个据点才能新建全局路', 'warn');
      return;
    }
    const fromNode = nodes.find(node => node.id === (this.selected.type === 'node' ? this.selected.id : '')) || nodes[0];
    const toNode = nodes.find(node => String(node.id) !== String(fromNode.id)) || nodes[1];
    const result = this.document.addRoad({ fromId: fromNode.id, toId: toNode.id });
    if (!result.ok) {
      this._showToast(`新建全局路失败：${ROAD_ERROR_MESSAGES[result.code] || result.code}`, 'warn');
      return;
    }
    this._showToast('已新建全局路，请在右侧修改起终点与参数');
  }

  _runRoutePreview() {
    if (!this.document) return;
    const from = this._el.querySelector('.wlge-route-from')?.value || '';
    const to = this._el.querySelector('.wlge-route-to')?.value || '';
    if (!from || !to) {
      this._showToast('请先选择起点和终点据点', 'warn');
      return;
    }
    this.routeResult = this.document.previewRoute(from, to);
    this._syncToolbarState();
    this._renderDrawer();
    this._scheduleCanvasDraw();
  }

  _clearRoutePreview() {
    this.routeResult = null;
    this._syncToolbarState();
    this._renderDrawer();
    this._scheduleCanvasDraw();
  }

  // ================ 选中 / 定位 ================

  _clearSelection() {
    if (!this.selected.type && this.multiSelection.size === 0) return;
    this.selected = { type: null, id: null };
    this.multiSelection.clear();
    this._renderLeftLists();
    this._renderInspector();
    this._syncToolbarState();
    this._scheduleCanvasDraw();
  }

  _selectRoad(roadId, { center = false } = {}) {
    if (!this.document?.getRoad(roadId)) return;
    this.multiSelection.clear();
    this.selected = { type: 'road', id: String(roadId) };
    if (this._addMode) this._addMode = null;
    if (center) {
      const road = this.document.getRoad(roadId);
      const from = this.document.getLayer().getNode(road?.from);
      const to = this.document.getLayer().getNode(road?.to);
      if (from?.position && to?.position) {
        this._centerOnWorld({
          x: (Number(from.position.x) + Number(to.position.x)) / 2,
          y: (Number(from.position.y) + Number(to.position.y)) / 2
        });
      }
    }
    this._renderLeftLists();
    this._renderInspector();
    this._syncToolbarState();
    if (center) this._drawCanvas();
    else this._scheduleCanvasDraw();
  }

  _selectNode(nodeId, { center = false, toggle = false } = {}) {
    if (!this.document?.getLayer().getNode(nodeId)) return;
    const key = String(nodeId);
    if (this._addMode) this._addMode = null;
    if (toggle) {
      if (this.multiSelection.has(key)) this.multiSelection.delete(key);
      else this.multiSelection.add(key);
      if (this.multiSelection.size === 0) {
        this.selected = { type: null, id: null };
      } else if (this.multiSelection.has(key)) {
        this.selected = { type: 'node', id: key };
      } else {
        this.selected = { type: 'node', id: [...this.multiSelection][0] };
      }
    } else {
      this.multiSelection.clear();
      this.selected = { type: 'node', id: key };
    }
    if (center) {
      const node = this.document.getLayer().getNode(nodeId);
      if (node?.position) this._centerOnWorld(node.position);
    }
    this._renderLeftLists();
    this._renderInspector();
    this._syncToolbarState();
    if (center) this._drawCanvas();
    else this._scheduleCanvasDraw();
  }

  _selectEdge(edgeId, { center = false } = {}) {
    if (!this.document?.getLayer().getEdge(edgeId)) return;
    this.multiSelection.clear();
    this.selected = { type: 'edge', id: String(edgeId) };
    if (this._addMode) this._addMode = null;
    if (center) {
      const edge = this.document.getLayer().getEdge(edgeId);
      const from = this.document.getLayer().getNode(edge?.from);
      const to = this.document.getLayer().getNode(edge?.to);
      if (from?.position && to?.position) {
        this._centerOnWorld({
          x: (Number(from.position.x) + Number(to.position.x)) / 2,
          y: (Number(from.position.y) + Number(to.position.y)) / 2
        });
      }
    }
    this._renderLeftLists();
    this._renderInspector();
    this._syncToolbarState();
    if (center) this._drawCanvas();
    else this._scheduleCanvasDraw();
  }

  _centerOnWorld(position) {
    const size = this._viewportSize();
    if (!size || !position) return;
    this._view = {
      ...this._view,
      offsetX: size.width / 2 - Number(position.x) * this._view.scale,
      offsetY: size.height / 2 - Number(position.y) * this._view.scale
    };
  }

  // ================ 路网编辑（worldMap.regions[].roadEdges / cell.road / cell.poi）================

  _snapWorldPosition(position, event = null) {
    if (!position || !event?.shiftKey) return position;
    const region = this._currentRegion();
    const cw = Number(region?.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
    const ch = Number(region?.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
    const stepX = Math.max(1, cw / 8);
    const stepY = Math.max(1, ch / 8);
    return {
      x: Math.round(Number(position.x) / stepX) * stepX,
      y: Math.round(Number(position.y) / stepY) * stepY
    };
  }

  _worldCellAt(world) {
    const region = this._currentRegion();
    if (!region || !world) return null;
    const cw = Number(region.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
    const ch = Number(region.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
    const cols = Math.max(0, Math.floor(Number(region.cols) || 0));
    const rows = Math.max(0, Math.floor(Number(region.rows) || 0));
    const col = Math.floor(Number(world.x) / cw);
    const row = Math.floor(Number(world.y) / ch);
    if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
    if (col < 0 || row < 0 || col >= cols || row >= rows) return null;
    return { row, col };
  }

  _finishWorldMapMutation(beforeSnapshot, toastMessage = '') {
    this._worldMapDirty = true;
    this._autoLayer = this._buildAutoLayer();
    this.document.setAutoLayer(this._autoLayer);
    this._recordHistoryFrom(beforeSnapshot);
    this._renderDrawer();
    this._syncToolbarState();
    this._scheduleCanvasDraw();
    if (toastMessage) this._showToast(toastMessage);
  }

  _applyRoadCellTool(row, col) {
    const region = this._currentRegion();
    if (!region) return;
    const before = this._currentSnapshot;
    const enable = !isWorldMapRoadCell(region.grid?.[row]?.[col]);
    const result = setCellRoad(region, row, col, enable);
    if (!result.ok) {
      this._showToast(`路网编辑失败：${ROAD_NETWORK_ERROR_MESSAGES[result.code] || result.code}`, 'warn');
      return;
    }
    if (!result.changed) return;
    let added = 0;
    if (enable) added = deriveRoadEdgesForCell(region, row, col);
    this._finishWorldMapMutation(
      before,
      enable ? (added > 0 ? `已开启道路格并补 ${added} 条邻接连线` : '已开启道路格') : '已关闭道路格'
    );
  }

  _applyRoadConnectTool(row, col) {
    const cell = [row, col];
    if (!this._roadPendingCell) {
      this._roadPendingCell = cell;
      this._scheduleCanvasDraw();
      return;
    }
    const from = this._roadPendingCell;
    this._roadPendingCell = null;
    if (from[0] === row && from[1] === col) {
      this._scheduleCanvasDraw();
      return;
    }
    const region = this._currentRegion();
    if (!region) return;
    const before = this._currentSnapshot;
    const result = connectRoadCells(region, from, cell);
    if (!result.ok) {
      this._showToast(result.message || ROAD_NETWORK_ERROR_MESSAGES[result.code] || result.code, 'warn');
      this._scheduleCanvasDraw();
      return;
    }
    this._finishWorldMapMutation(before, '已添加道路连线');
  }

  _applyRoadDeleteEdge(index) {
    const region = this._currentRegion();
    if (!region) return;
    const before = this._currentSnapshot;
    if (!deleteRoadEdge(region, index)) return;
    this._finishWorldMapMutation(before, '已删除道路连线');
  }

  _applyRoadPoiTool(row, col, poi) {
    const region = this._currentRegion();
    if (!region) return;
    const before = this._currentSnapshot;
    const result = setCellPoi(region, row, col, poi);
    if (!result.ok) {
      this._showToast(`落点编辑失败：${ROAD_NETWORK_ERROR_MESSAGES[result.code] || result.code}`, 'warn');
      return;
    }
    if (!result.changed) return;
    this._finishWorldMapMutation(
      before,
      poi ? `已设置落点：${poi === 'pass' ? '关隘' : '渡口'}` : '已清除落点'
    );
  }

  _deriveAllRoadEdges() {
    const region = this._currentRegion();
    if (!region) return;
    const before = this._currentSnapshot;
    const added = deriveRoadEdges(region);
    if (added <= 0) {
      this._showToast('没有需要补的邻接道路', 'warn');
      return;
    }
    this._finishWorldMapMutation(before, `已补全 ${added} 条邻接道路`);
  }

  // ================ 历史（撤销 / 重做）================

  _makeSnapshot() {
    return {
      logic: this.document ? this.document.getLogic() : { nodes: [], edges: [] },
      worldMap: structuredClone(this.project?.worldMap || {}),
      worldLocations: structuredClone(this.project?.worldLocations || []),
      variables: structuredClone(this.project?.variables || {}),
      documentDirty: this.document ? this.document.isDirty() : false,
      worldMapDirty: this._worldMapDirty === true,
      locationsDirty: this._locationsDirty === true,
      selectedRegionId: this.selectedRegionId
    };
  }

  _recordHistoryFrom(previousSnapshot) {
    if (!previousSnapshot || !this.document) return;
    this._undoStack.push(previousSnapshot);
    if (this._undoStack.length > 80) this._undoStack.shift();
    this._redoStack = [];
    this._currentSnapshot = this._makeSnapshot();
    this._syncToolbarState();
  }

  _restoreSnapshot(snapshot) {
    if (!snapshot || !this.document) return;
    this.project = {
      ...(this.project || {}),
      worldMap: structuredClone(snapshot.worldMap || {}),
      worldLocations: structuredClone(snapshot.worldLocations || this.project?.worldLocations || []),
      variables: structuredClone(snapshot.variables || this.project?.variables || {})
    };
    this.worldIndex = this._tryBuildWorldIndex(this.project) || null;
    const regions = Array.isArray(this.project.worldMap?.regions) ? this.project.worldMap.regions : [];
    if (snapshot.selectedRegionId && regions.some(region => region?.id === snapshot.selectedRegionId)) {
      this.selectedRegionId = snapshot.selectedRegionId;
    } else if (!regions.some(region => region?.id === this.selectedRegionId)) {
      this.selectedRegionId = regions[0]?.id || null;
    }
    const mover = this.document.getLayer().moverFactionId;
    const nextLogic = snapshot.logic || { nodes: [], edges: [] };
    this.document.setLogic(nextLogic, {
      factions: this._collectFactions(nextLogic),
      moverFactionId: mover
    });
    if (snapshot.documentDirty) this.document.markDirty();
    this._worldMapDirty = snapshot.worldMapDirty === true;
    this._locationsDirty = snapshot.locationsDirty === true;
    this._autoLayer = this._buildAutoLayer();
    this.document.setAutoLayer(this._autoLayer);
    this._roadPendingCell = null;
    this._syncSelection();
    this.routeResult = null;
    this._previewCache = null;
    this._populateRegionSelect();
    this._populateMoverSelect();
    this._populateRouteSelects();
    this._renderLeftLists();
    this._renderLocationLists();
    this._renderInspector();
    this._renderDrawer();
    this._drawCanvas();
    this._syncToolbarState();
    this._currentSnapshot = this._makeSnapshot();
  }

  _undo() {
    if (!this._undoStack.length || !this.document) return;
    const previous = this._undoStack.pop();
    this._redoStack.push(this._makeSnapshot());
    this._restoreSnapshot(previous);
    this._showToast('已撤销');
  }

  _redo() {
    if (!this._redoStack.length || !this.document) return;
    const next = this._redoStack.pop();
    this._undoStack.push(this._makeSnapshot());
    this._restoreSnapshot(next);
    this._showToast('已重做');
  }

  // ================ 底部抽屉：校验 / 自动层差异 ================

  _renderDrawer() {
    if (!this._el || !this._drawerEl || !this.document) return;
    const bodyEl = this._drawerEl.querySelector('.wlge-drawer-body');
    const summaryEl = this._drawerEl.querySelector('.wlge-drawer-summary');
    const toggleEl = this._drawerEl.querySelector('.wlge-drawer-toggle');
    const validation = this.document.validate();
    const diff = this.document.getDiff();
    const issueCount = validation.errors.length + validation.warnings.length;
    const diffCount = diff?.total || 0;

    this._drawerEl.dataset.open = this._drawerOpen ? '1' : '0';
    for (const tabBtn of this._drawerEl.querySelectorAll('[data-drawer-tab]')) {
      tabBtn.dataset.active = tabBtn.dataset.drawerTab === this._drawerTab ? '1' : '0';
    }
    if (summaryEl) summaryEl.textContent = `校验 ${issueCount} · 差异 ${diffCount}`;
    if (toggleEl) toggleEl.textContent = this._drawerOpen ? '收起' : '展开';
    if (!bodyEl) return;
    if (!this._drawerOpen) {
      bodyEl.innerHTML = '';
      return;
    }
    if (this._drawerTab === 'diff') bodyEl.innerHTML = this._buildDiffDrawerHtml();
    else if (this._drawerTab === 'route') bodyEl.innerHTML = this._buildRouteDrawerHtml();
    else bodyEl.innerHTML = this._buildValidationDrawerHtml(validation);
  }

  _buildRouteDrawerHtml() {
    const result = this.routeResult;
    if (!result) {
      return '<div class="wlge-drawer-ok">尚未预览路线：在顶部选择起点/终点据点后点击「预览」。</div>';
    }
    if (!result.ok) {
      return `<div class="wlge-issue-row" data-level="warn" data-jump="none">`
        + `<span class="wlge-issue-tag">不可达</span>`
        + `<span>[${escapeHtml(result.code || 'error')}] ${escapeHtml(result.message || '不可走')}</span></div>`;
    }
    const layer = this.document.getLayer();
    const names = (result.nodeIds || []).map(nodeId => {
      const node = layer.getNode(nodeId);
      return node ? (node.name || node.id) : nodeId;
    });
    const cost = Number.isFinite(Number(result.cost)) ? Number(result.cost).toFixed(1) : '-';
    return `<div class="wlge-diff-block">`
      + `<div class="wlge-diff-head"><strong>可走路线</strong><span>${escapeHtml(names.length)} 节点 / ${escapeHtml((result.edgeIds || []).length)} 条边 / 总权重 ${escapeHtml(cost)}</span></div>`
      + `<div style="font-size:12px;color:#cfe4f7;">${escapeHtml(names.join(' → '))}</div>`
      + '</div>';
  }

  _buildValidationDrawerHtml(validation) {
    const layer = this.document.getLayer();
    const items = []
      .concat(validation.errors.map(item => ({ ...item, level: 'error' })))
      .concat(validation.warnings.map(item => ({ ...item, level: 'warn' })));
    if (items.length === 0) {
      return '<div class="wlge-drawer-ok">结构校验通过：worldLogic.nodes / edges / roads 无错误或警告。</div>';
    }
    const parts = [];
    for (const item of items) {
      const id = item.id != null ? String(item.id) : '';
      let jumpType = '';
      if (id) {
        if (layer.getNode(id)) jumpType = 'node';
        else if (layer.getEdge(id)) jumpType = 'edge';
        else if (layer.getRoad(id)) jumpType = 'road';
      }
      const tag = item.level === 'error' ? '错误' : '警告';
      const attrs = jumpType
        ? ` data-jump="1" data-jump-type="${jumpType}" data-jump-id="${escapeHtml(id)}"`
        : ' data-jump="none"';
      parts.push(`<button type="button" class="wlge-issue-row" data-level="${item.level}"${attrs}>`
        + `<span class="wlge-issue-tag">${tag}</span>`
        + `<span>${escapeHtml(id ? `${id} · ` : '')}${escapeHtml(item.message || item.code || '')}</span>`
        + '</button>');
    }
    return parts.join('');
  }

  _buildDiffDrawerHtml() {
    const autoLayer = this.document.getAutoLayer();
    const diff = this.document.getDiff();
    const message = this.document.getDiffMessage();
    const summary = this.document.getLastRebuildSummary();
    const hasProvider = this.document.hasAutoLayerProvider();
    const parts = [];
    parts.push('<div class="wlge-diff-block">');
    parts.push('<div class="wlge-diff-head">');
    parts.push('<strong>自动层 / 人工修正层 差异</strong>');
    parts.push(`<span>自动层 revision ${Number(autoLayer?.revision) || 0}</span>`);
    parts.push(`<span>新增待确认 ${diff?.counts?.autoOnly || 0} · 地图上没了 ${diff?.counts?.manualOnly || 0} · 不一致 ${diff?.counts?.changed || 0}</span>`);
    parts.push('<span style="flex:1"></span>');
    parts.push(`<button type="button" class="wlge-mini-btn" data-diff-action="rebuild"${hasProvider ? '' : ' disabled'}>重抽自动层</button>`);
    parts.push('</div>');
    if (summary) {
      const list = items => (items.length === 0 ? '无' : `${items.length} 条（${items.slice(0, 5).join('、')}${items.length > 5 ? '…' : ''}）`);
      parts.push(`<div style="font-size:11px;color:#9fc4e2">本次重抽：新增 ${escapeHtml(list(summary.added))} / 消失 ${escapeHtml(list(summary.removed))} / 变化 ${escapeHtml(list(summary.changed))}（人工层未改动）</div>`);
    }
    if (message) {
      parts.push(`<div style="font-size:12px;color:#ffd18a">${escapeHtml(message)}</div>`);
    }
    if (!diff || (diff.total || 0) === 0) {
      parts.push('<div class="wlge-drawer-ok">自动层与人工层一致，无待处理差异。</div>');
      parts.push('</div>');
      return parts.join('');
    }
    for (const category of DIFF_CATEGORIES) {
      const entries = diff.categories?.[category] || [];
      parts.push('<div class="wlge-diff-cat">');
      parts.push(`<div class="wlge-diff-cat-title"><strong>${escapeHtml(DIFF_CATEGORY_LABELS[category])}</strong><span>${entries.length}</span><span style="flex:1"></span>`
        + `<button type="button" class="wlge-mini-btn" data-diff-action="adoptAll" data-diff-category="${category}"${entries.length === 0 ? ' disabled' : ''}>全部采纳（仅此类）</button></div>`);
      if (entries.length === 0) {
        parts.push('<div style="font-size:11px;color:#6f869b">无</div>');
      }
      for (const entry of entries) {
        parts.push('<div class="wlge-diff-entry">');
        parts.push('<div class="wlge-diff-head">');
        parts.push(`<strong>${escapeHtml(entry.label || entry.id)}</strong>`);
        parts.push(`<code style="color:#7fa6c8">${escapeHtml(entry.id)}</code>`);
        parts.push(`<span style="color:#7f97ad">${entry.target === 'node' ? '节点' : '边'}</span>`);
        parts.push('<span style="flex:1"></span>');
        parts.push(`<button type="button" class="wlge-mini-btn" data-diff-action="adopt" data-diff-key="${escapeHtml(entry.key)}">${category === 'manualOnly' ? '采纳（删除）' : '采纳自动'}</button>`);
        parts.push(`<button type="button" class="wlge-mini-btn" data-diff-action="keep" data-diff-key="${escapeHtml(entry.key)}"${category === 'autoOnly' ? ' disabled' : ''}>保留人工</button>`);
        parts.push(`<button type="button" class="wlge-mini-btn" data-diff-action="ignore" data-diff-key="${escapeHtml(entry.key)}">忽略</button>`);
        parts.push(`<button type="button" class="wlge-mini-btn" data-diff-action="scene" data-diff-key="${escapeHtml(entry.key)}">去场景改</button>`);
        parts.push('</div>');
        parts.push('<div class="wlge-diff-fields"><span class="head">字段</span><span class="head">自动值</span><span class="head">人工值</span>');
        for (const field of entry.fields || []) {
          const autoValue = field.autoValue === null || field.autoValue === undefined ? '—' : field.autoValue;
          const manualValue = field.manualValue === null || field.manualValue === undefined ? '—' : field.manualValue;
          parts.push(`<span style="color:#8aa7c0">${escapeHtml(field.name)}</span><span>${escapeHtml(String(autoValue))}</span><span>${escapeHtml(String(manualValue))}</span>`);
        }
        parts.push('</div>');
        parts.push('</div>');
      }
      parts.push('</div>');
    }
    parts.push('</div>');
    return parts.join('');
  }

  _handleDrawerClick(event) {
    if (!this._drawerEl || !this.document) return;
    const tabBtn = event.target.closest?.('[data-drawer-tab]');
    if (tabBtn) {
      const tab = tabBtn.dataset.drawerTab;
      if (this._drawerOpen && this._drawerTab === tab) {
        this._drawerOpen = false;
      } else {
        this._drawerTab = tab;
        this._drawerOpen = true;
      }
      this._renderDrawer();
      return;
    }
    const toggleBtn = event.target.closest?.('[data-drawer-toggle]');
    if (toggleBtn) {
      this._drawerOpen = !this._drawerOpen;
      this._renderDrawer();
      return;
    }
    const issueBtn = event.target.closest?.('[data-jump]');
    if (issueBtn) {
      if (issueBtn.dataset.jump === 'none') return;
      const type = issueBtn.dataset.jumpType;
      const id = issueBtn.dataset.jumpId;
      if (type === 'node') this._selectNode(id, { center: true });
      else if (type === 'edge') this._selectEdge(id, { center: true });
      else if (type === 'road') this._selectRoad(id, { center: true });
      return;
    }
    const actionBtn = event.target.closest?.('[data-diff-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.diffAction;
    const key = actionBtn.dataset.diffKey || '';
    const category = actionBtn.dataset.diffCategory || '';
    if (action === 'rebuild') {
      this.document.rebuildAutoLayer();
      this._renderDrawer();
      return;
    }
    if (action === 'adopt') {
      const result = this.document.adoptDiffEntry(key);
      if (!result.ok) this._showToast(this.document.getDiffMessage() || '无法采纳该差异', 'warn');
      this._renderDrawer();
      return;
    }
    if (action === 'keep') {
      this.document.keepManualDiff(key);
      this._renderDrawer();
      return;
    }
    if (action === 'ignore') {
      this.document.ignoreDiff(key);
      this._renderDrawer();
      return;
    }
    if (action === 'adoptAll') {
      this.document.adoptAllDiff(category);
      this._renderDrawer();
      return;
    }
    if (action === 'scene') {
      const sceneId = this.document.resolveDiffSceneId(key);
      if (!sceneId) {
        this._renderDrawer();
        this._showToast(this.document.getDiffMessage() || '无法定位场景', 'warn');
        return;
      }
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(
          `scene-workflow.html?gameId=${encodeURIComponent(this.gameId)}&sceneId=${encodeURIComponent(sceneId)}`,
          '_blank',
          'noopener'
        );
      }
    }
  }

  // ================ 画布：尺寸 / 缩放 / 绘制 ================

  _viewportSize() {
    if (!this._canvasWrap) return { width: 1, height: 1 };
    return {
      width: Math.max(1, this._canvasWrap.clientWidth),
      height: Math.max(1, this._canvasWrap.clientHeight)
    };
  }

  _resizeCanvas() {
    if (!this._svg) return { width: 1, height: 1 };
    const size = this._viewportSize();
    const width = String(size.width);
    const height = String(size.height);
    if (this._svg.getAttribute('width') !== width) this._svg.setAttribute('width', width);
    if (this._svg.getAttribute('height') !== height) this._svg.setAttribute('height', height);
    return size;
  }

  _currentTransform() {
    return createPlaneLogicViewTransform(this._view);
  }

  _computeWorldBounds() {
    const region = this._currentRegion();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    if (region) {
      const cols = Math.max(0, Math.floor(Number(region.cols) || 0));
      const rows = Math.max(0, Math.floor(Number(region.rows) || 0));
      const cw = Number(region.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
      const ch = Number(region.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
      if (cols > 0 && rows > 0) {
        minX = 0;
        minY = 0;
        maxX = cols * cw;
        maxY = rows * ch;
      }
    }
    for (const node of this.document?.logic?.nodes || []) {
      const x = Number(node?.position?.x);
      const y = Number(node?.position?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      return { minX: 0, minY: 0, maxX: 2560, maxY: 1440 };
    }
    if (maxX - minX < 1) {
      minX -= 500;
      maxX += 500;
    }
    if (maxY - minY < 1) {
      minY -= 500;
      maxY += 500;
    }
    return { minX, minY, maxX, maxY };
  }

  _fitView() {
    const size = this._resizeCanvas();
    if (!size || size.width < 2 || size.height < 2) return;
    const bounds = this._computeWorldBounds();
    const fit = fitPlaneLogicViewTransform({
      worldBounds: bounds,
      viewport: { width: size.width, height: size.height },
      padding: 48
    });
    this._view = { scale: fit.scale, offsetX: fit.offsetX, offsetY: fit.offsetY };
    this._fitScale = fit.scale || 1;
    this._hasFitted = true;
  }

  _zoomAtCenter(factor) {
    const size = this._viewportSize();
    this._zoomAtPixel(size.width / 2, size.height / 2, factor);
  }

  _zoomAtPixel(px, py, factor) {
    const transform = this._currentTransform();
    const world = transform.pixelToWorld(px, py);
    if (!world) return;
    const nextScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this._view.scale * factor));
    if (nextScale === this._view.scale) return;
    this._view = {
      scale: nextScale,
      offsetX: px - world.x * nextScale,
      offsetY: py - world.y * nextScale
    };
    this._syncToolbarState();
    this._scheduleCanvasDraw();
  }

  _scheduleCanvasDraw() {
    if (this._drawQueued) return;
    this._drawQueued = true;
    const run = () => {
      this._drawQueued = false;
      this._drawCanvas();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else run();
  }

  _getPreviewOverlay(region) {
    if (!region) return [];
    const layer = this.document.getLayer();
    const rows = Math.max(0, Math.floor(Number(region.rows) || 0));
    const cols = Math.max(0, Math.floor(Number(region.cols) || 0));
    const chunkWidth = Number(region.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
    const chunkHeight = Number(region.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
    const key = `${layer.revision}|${region.id || ''}|${rows}|${cols}|${chunkWidth}|${chunkHeight}`;
    if (this._previewCache?.key === key) return this._previewCache.overlay;
    const preview = layer.buildPreview({
      rows,
      cols,
      chunkWidth,
      chunkHeight,
      bounds: { left: 0, top: 0 }
    });
    const overlay = preview?.overlay || [];
    this._previewCache = { key, overlay };
    return overlay;
  }

  _drawCanvas() {
    const svg = this._svg;
    const wrap = this._canvasWrap;
    if (!svg || !wrap || !this.document) return;
    const width = Math.max(1, wrap.clientWidth);
    const height = Math.max(1, wrap.clientHeight);
    if (Number(svg.getAttribute('width')) !== width) svg.setAttribute('width', String(width));
    if (Number(svg.getAttribute('height')) !== height) svg.setAttribute('height', String(height));

    const transform = createPlaneLogicViewTransform(this._view);
    const toPx = position => transform.worldToPixel(position);
    const region = this._currentRegion();
    const layer = this.document.getLayer();
    const snapshot = layer.getSnapshot();
    const logic = this.document.logic;
    const parts = [];

    // 背景：Region 网格 + 通行色格覆盖（只读快照投影）
    const backgroundParts = [];
    if (region) {
      const cols = Math.max(0, Math.floor(Number(region.cols) || 0));
      const rows = Math.max(0, Math.floor(Number(region.rows) || 0));
      const cw = Number(region.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
      const ch = Number(region.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
      const bgValue = normalizeWorldMapBackgroundPath(region.backgroundImage);
      let hasBackgroundImage = false;
      if (this._showBackground && bgValue && this._backgroundImages && cols > 0 && rows > 0) {
        if (isWorldMapBackgroundFile(bgValue)) {
          const image = this._backgroundImages.get(bgValue);
          const tlBg = toPx({ x: 0, y: 0 });
          const brBg = toPx({ x: cols * cw, y: rows * ch });
          if (image && tlBg && brBg) {
            hasBackgroundImage = true;
            backgroundParts.push(`<image href="${escapeHtml(this._resolveBackgroundUrl(bgValue))}" x="${tlBg.x.toFixed(1)}" y="${tlBg.y.toFixed(1)}" width="${(brBg.x - tlBg.x).toFixed(1)}" height="${(brBg.y - tlBg.y).toFixed(1)}" preserveAspectRatio="none" />`);
          }
        } else {
          for (let row = 0; row < rows; row += 1) {
            for (let col = 0; col < cols; col += 1) {
              const tilePath = resolveWorldMapBackgroundTilePath(bgValue, row, col);
              const tileImage = this._backgroundImages.get(tilePath);
              if (!tileImage) continue;
              const cellTl = toPx({ x: col * cw, y: row * ch });
              const cellBr = toPx({ x: (col + 1) * cw, y: (row + 1) * ch });
              if (!cellTl || !cellBr) continue;
              hasBackgroundImage = true;
              backgroundParts.push(`<image href="${escapeHtml(this._resolveBackgroundUrl(tilePath))}" x="${cellTl.x.toFixed(1)}" y="${cellTl.y.toFixed(1)}" width="${(cellBr.x - cellTl.x).toFixed(1)}" height="${(cellBr.y - cellTl.y).toFixed(1)}" preserveAspectRatio="none" />`);
            }
          }
        }
      }
      const tl = toPx({ x: 0, y: 0 });
      const br = toPx({ x: cols * cw, y: rows * ch });
      if (tl && br) {
        backgroundParts.push(`<rect x="${tl.x}" y="${tl.y}" width="${(br.x - tl.x).toFixed(1)}" height="${(br.y - tl.y).toFixed(1)}" fill="${hasBackgroundImage ? 'rgba(18,26,46,.12)' : 'rgba(18,26,46,.55)'}" stroke="#3c4f78" stroke-width="1.5" />`);
      }
      if (this._showGrid && cols > 0 && rows > 0) {
        let d = '';
        for (let col = 1; col < cols; col += 1) {
          const p = toPx({ x: col * cw, y: 0 });
          const q = toPx({ x: col * cw, y: rows * ch });
          if (p && q) d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
        }
        for (let row = 1; row < rows; row += 1) {
          const p = toPx({ x: 0, y: row * ch });
          const q = toPx({ x: cols * cw, y: row * ch });
          if (p && q) d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
        }
        if (d) backgroundParts.push(`<path d="${d}" fill="none" stroke="rgba(120,140,180,.22)" stroke-width="1" />`);
      }
      if (this._showStatus && cols > 0 && rows > 0) {
        for (const cell of this._getPreviewOverlay(region)) {
          if (!cell || cell.status === ROUTE_STATUS.NO_ROUTE) continue;
          const style = ROUTE_STATUS_STYLES[cell.status] || ROUTE_STATUS_STYLES.noRoute;
          const cellTl = toPx({ x: cell.col * cw, y: cell.row * ch });
          const cellBr = toPx({ x: (cell.col + 1) * cw, y: (cell.row + 1) * ch });
          if (!cellTl || !cellBr) continue;
          backgroundParts.push(`<rect x="${cellTl.x}" y="${cellTl.y}" width="${cellBr.x - cellTl.x}" height="${cellBr.y - cellTl.y}" fill="${style.color}" fill-opacity="0.10" />`);
        }
      }
    }
    if (backgroundParts.length > 0) {
      parts.push(`<g class="wlge-background" pointer-events="none">${backgroundParts.join('')}</g>`);
    }

    // 路网层：region.roadEdges / cell.road / cell.poi（工具激活时显示）
    const roadHitParts = [];
    if (this._showRoadLayer && region) {
      const cols = Math.max(0, Math.floor(Number(region.cols) || 0));
      const rows = Math.max(0, Math.floor(Number(region.rows) || 0));
      const cw = Number(region.chunkWidth) > 0 ? Number(region.chunkWidth) : 1280;
      const ch = Number(region.chunkHeight) > 0 ? Number(region.chunkHeight) : 720;
      const roadParts = [];
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          const cell = region.grid?.[row]?.[col];
          if (!isWorldMapRoadCell(cell)) continue;
          const tl = toPx({ x: col * cw, y: row * ch });
          const br = toPx({ x: (col + 1) * cw, y: (row + 1) * ch });
          if (!tl || !br) continue;
          roadParts.push(`<rect x="${tl.x.toFixed(1)}" y="${tl.y.toFixed(1)}" width="${(br.x - tl.x).toFixed(1)}" height="${(br.y - tl.y).toFixed(1)}" fill="rgba(224,180,92,.10)" />`);
        }
      }
      if (this._roadTool === 'connect' && this._roadPendingCell) {
        const [pendingRow, pendingCol] = this._roadPendingCell;
        const tl = toPx({ x: pendingCol * cw, y: pendingRow * ch });
        const br = toPx({ x: (pendingCol + 1) * cw, y: (pendingRow + 1) * ch });
        if (tl && br) {
          roadParts.push(`<rect x="${tl.x.toFixed(1)}" y="${tl.y.toFixed(1)}" width="${(br.x - tl.x).toFixed(1)}" height="${(br.y - tl.y).toFixed(1)}" fill="none" stroke="#f6e7a8" stroke-width="2" stroke-dasharray="6 4" />`);
        }
      }
      const roadEdges = Array.isArray(region.roadEdges) ? region.roadEdges : [];
      roadEdges.forEach((pair, index) => {
        if (!Array.isArray(pair) || pair.length !== 2) return;
        const centerOf = cell => {
          const row = Number(cell?.[0]);
          const col = Number(cell?.[1]);
          if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
          return toPx({ x: col * cw + cw / 2, y: row * ch + ch / 2 });
        };
        const p1 = centerOf(pair[0]);
        const p2 = centerOf(pair[1]);
        if (!p1 || !p2) return;
        roadParts.push(`<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="#e0b45c" stroke-width="3.5" stroke-linecap="round" opacity="0.9" />`);
        if (this._roadTool === 'deleteEdge') {
          roadHitParts.push(`<line data-road-edge-index="${index}" x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="transparent" stroke-width="16" pointer-events="stroke" style="cursor:pointer;" />`);
        }
      });
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          const poi = getWorldMapCellPoi(region.grid?.[row]?.[col]);
          if (!poi) continue;
          const top = toPx({ x: col * cw + cw / 2, y: row * ch });
          if (!top) continue;
          if (poi === 'pass') {
            roadParts.push(`<rect x="${(top.x - 7).toFixed(1)}" y="${(top.y - 7).toFixed(1)}" width="14" height="14" transform="rotate(45 ${top.x.toFixed(1)} ${top.y.toFixed(1)})" fill="#d9822b" stroke="#2a1a08" stroke-width="2" />`);
          } else {
            roadParts.push(`<circle cx="${top.x.toFixed(1)}" cy="${top.y.toFixed(1)}" r="7" fill="#4aa3df" stroke="#0b2233" stroke-width="2" />`);
          }
          roadParts.push(`<text x="${top.x.toFixed(1)}" y="${(top.y + (poi === 'pass' ? 19 : -10)).toFixed(1)}" fill="#f2e3c6" font-size="11" text-anchor="middle" stroke="#0a0a1e" stroke-width="3" paint-order="stroke" pointer-events="none">${poi === 'pass' ? '关' : '渡'}</text>`);
        }
      }
      if (roadParts.length > 0) {
        parts.push(`<g class="wlge-road-layer" pointer-events="none">${roadParts.join('')}</g>`);
      }
    }

    // 节点像素坐标缓存
    const nodePx = new Map();
    for (const node of logic.nodes || []) {
      const px = toPx(node.position);
      if (px) nodePx.set(String(node.id), px);
    }

    // 全局路（worldLogic.roads[] 起终点示意带）
    const globalRoadParts = [];
    for (const road of Array.isArray(logic.roads) ? logic.roads : []) {
      const from = nodePx.get(String(road.from));
      const to = nodePx.get(String(road.to));
      if (!from || !to) continue;
      const selected = this.selected.type === 'road' && this.selected.id === String(road.id);
      globalRoadParts.push(`<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" stroke="${selected ? '#f6e7a8' : 'rgba(217,194,141,.35)'}" stroke-width="${selected ? 5 : 8}" stroke-linecap="round" pointer-events="none" />`);
    }
    if (globalRoadParts.length > 0) {
      parts.push(`<g class="wlge-global-roads" pointer-events="none">${globalRoadParts.join('')}</g>`);
    }

    // 边（含单向箭头与命中线）
    const edgeVisualParts = [];
    const edgeHitParts = [];
    for (const edge of logic.edges || []) {
      const from = nodePx.get(String(edge.from));
      const to = nodePx.get(String(edge.to));
      if (!from || !to) continue;
      const colorInfo = edgeVisibleColor(edge, this._showStatus, snapshot);
      const selected = this.selected.type === 'edge' && this.selected.id === String(edge.id);
      const width = selected ? 5 : 2.5;
      const dashAttr = colorInfo.dash ? ` stroke-dasharray="${colorInfo.dash}"` : '';
      edgeVisualParts.push(`<line class="wlge-edge" x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" stroke="${colorInfo.color}" stroke-width="${width}" stroke-linecap="round"${dashAttr} pointer-events="none" />`);
      if (edge.bidirectional === false) {
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const tipX = to.x - Math.cos(angle) * 11;
        const tipY = to.y - Math.sin(angle) * 11;
        const size = 7;
        const p1x = tipX - Math.cos(angle - Math.PI / 6) * size;
        const p1y = tipY - Math.sin(angle - Math.PI / 6) * size;
        const p2x = tipX - Math.cos(angle + Math.PI / 6) * size;
        const p2y = tipY - Math.sin(angle + Math.PI / 6) * size;
        edgeVisualParts.push(`<polygon points="${tipX.toFixed(1)},${tipY.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}" fill="${colorInfo.color}" pointer-events="none" />`);
      }
      edgeHitParts.push(`<line class="wlge-edge-hit" data-edge-id="${escapeHtml(edge.id)}" x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" stroke="transparent" stroke-width="14" pointer-events="stroke" style="cursor:pointer;" />`);
    }
    if (edgeVisualParts.length > 0) {
      parts.push(`<g class="wlge-edges" pointer-events="none">${edgeVisualParts.join('')}</g>`);
    }
    if (edgeHitParts.length > 0) {
      parts.push(`<g class="wlge-edge-hits">${edgeHitParts.join('')}</g>`);
    }

    // 路线预览
    if (this.routeResult?.ok && this.routeResult.nodeIds?.length > 1) {
      const points = this.routeResult.nodeIds
        .map(nodeId => nodePx.get(String(nodeId)))
        .filter(Boolean)
        .map(px => `${px.x.toFixed(1)},${px.y.toFixed(1)}`)
        .join(' ');
      if (points) {
        parts.push(`<polyline class="wlge-route-line" points="${points}" fill="none" stroke="#f6e7a8" stroke-width="3" stroke-dasharray="8 5" pointer-events="none" />`);
      }
    }

    // 节点（标签按屏幕矩形做避让，选中优先；缩放放大后自然展开标签）
    const multiActive = this.multiSelection.size > 1;
    const labelRects = [];
    const labelVisible = new Map();
    const labelOrder = [];
    for (const node of logic.nodes || []) {
      const px = nodePx.get(String(node.id));
      if (!px) continue;
      const selected = (this.selected.type === 'node' && this.selected.id === String(node.id))
        || this.multiSelection.has(String(node.id));
      labelOrder.push({ node, px, selected });
    }
    labelOrder.sort((a, b) => Number(b.selected) - Number(a.selected));
    if (this._showLabels) {
      for (const entry of labelOrder) {
        const text = String(entry.node.name || entry.node.id || '');
        const radius = entry.selected ? 9 : 7;
        const width = Math.max(24, text.length * 12 + 8);
        const rect = {
          left: entry.px.x - width / 2,
          right: entry.px.x + width / 2,
          top: entry.px.y - radius - 20,
          bottom: entry.px.y - radius - 5
        };
        const overlaps = labelRects.some(other => !(
          rect.right + 2 < other.left || rect.left - 2 > other.right
          || rect.bottom + 1 < other.top || rect.top - 1 > other.bottom
        ));
        if (overlaps) continue;
        labelRects.push(rect);
        labelVisible.set(String(entry.node.id), true);
      }
    }
    const nodeParts = [];
    const handleParts = [];
    for (const node of logic.nodes || []) {
      const px = nodePx.get(String(node.id));
      if (!px) continue;
      const isPrimary = this.selected.type === 'node' && this.selected.id === String(node.id);
      const selected = isPrimary || this.multiSelection.has(String(node.id));
      const color = NODE_KIND_COLORS[node.kind] || '#ffffff';
      const status = this._showStatus ? snapshot.nodes[String(node.id)]?.status : null;
      const ring = status === ROUTE_STATUS.HOSTILE ? '#e74c3c' : (selected ? '#f6e7a8' : '#0a0a1e');
      const radius = selected ? 9 : 7;
      const label = this._showLabels && labelVisible.get(String(node.id))
        ? `<text x="${px.x.toFixed(1)}" y="${(px.y - radius - 5).toFixed(1)}" fill="#e6ecf7" font-size="12" text-anchor="middle" stroke="#0a0a1e" stroke-width="3" paint-order="stroke" pointer-events="none">${escapeHtml(node.name || node.id)}</text>`
        : '';
      nodeParts.push(`<g class="wlge-node" data-node-id="${escapeHtml(node.id)}" data-selected="${selected ? '1' : '0'}" style="cursor:grab;">`
        + `<circle class="wlge-node-hit" cx="${px.x.toFixed(1)}" cy="${px.y.toFixed(1)}" r="${radius + 7}" fill="transparent" pointer-events="all" />`
        + `<circle cx="${px.x.toFixed(1)}" cy="${px.y.toFixed(1)}" r="${radius}" fill="${color}" stroke="${ring}" stroke-width="${selected ? 3 : 2}" pointer-events="none" />`
        + label
        + '</g>');
      if (isPrimary && !multiActive && this._addMode !== 'node') {
        const hx = px.x + radius + 9;
        const hy = px.y - radius - 9;
        handleParts.push(`<g class="wlge-connect-handle" data-connect-node-id="${escapeHtml(node.id)}" style="cursor:crosshair;">`
          + `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="8" fill="#263558" stroke="#f6e7a8" stroke-width="1.5" pointer-events="all" />`
          + `<text x="${hx.toFixed(1)}" y="${(hy + 4).toFixed(1)}" fill="#f6e7a8" font-size="12" text-anchor="middle" pointer-events="none">+</text>`
          + '</g>');
      }
    }
    if (nodeParts.length > 0) {
      parts.push(`<g class="wlge-nodes">${nodeParts.join('')}</g>`);
    }
    if (handleParts.length > 0) {
      parts.push(`<g class="wlge-connect-handles">${handleParts.join('')}</g>`);
    }

    // 连线拖拽预览
    if (this._connecting) {
      const fromPx = nodePx.get(String(this._connecting.fromId));
      if (fromPx) {
        parts.push(`<line class="wlge-connect-preview" x1="${fromPx.x.toFixed(1)}" y1="${fromPx.y.toFixed(1)}" x2="${this._connecting.toX.toFixed(1)}" y2="${this._connecting.toY.toFixed(1)}" stroke="#f6e7a8" stroke-width="2" stroke-dasharray="6 4" pointer-events="none" />`);
      }
    }
    // 放置模式幽灵光标
    if (this._addMode === 'node' && this._pointerPx) {
      parts.push(`<circle cx="${this._pointerPx.x.toFixed(1)}" cy="${this._pointerPx.y.toFixed(1)}" r="8" fill="none" stroke="#f6e7a8" stroke-width="1.5" stroke-dasharray="3 3" pointer-events="none" />`);
    }
    // 路网删边命中线（置顶，优先于逻辑边命中）
    if (roadHitParts.length > 0) {
      parts.push(`<g class="wlge-road-hits">${roadHitParts.join('')}</g>`);
    }

    svg.innerHTML = parts.join('');
  }

  // ================ 画布交互 ================

  _svgPoint(event) {
    const rect = this._svg.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  _onCanvasPointerDown(event) {
    if (!this.document) return;
    const point = this._svgPoint(event);
    this._pointerPx = point;
    this._pointerWorld = this._currentTransform().pixelToWorld(point.x, point.y);

    if (event.button === 0) {
      if (this._showRoadLayer && this._roadTool !== 'select') {
        if (this._roadTool === 'deleteEdge') {
          const roadHit = event.target.closest?.('[data-road-edge-index]');
          if (roadHit) this._applyRoadDeleteEdge(Number(roadHit.dataset.roadEdgeIndex));
          return;
        }
        const cell = this._worldCellAt(this._pointerWorld);
        if (!cell) {
          this._showToast('点击位置不在当前地图范围内', 'warn');
          return;
        }
        if (this._roadTool === 'roadCell') this._applyRoadCellTool(cell.row, cell.col);
        else if (this._roadTool === 'connect') this._applyRoadConnectTool(cell.row, cell.col);
        else if (this._roadTool === 'poiPass') this._applyRoadPoiTool(cell.row, cell.col, 'pass');
        else if (this._roadTool === 'poiFerry') this._applyRoadPoiTool(cell.row, cell.col, 'ferry');
        else if (this._roadTool === 'poiClear') this._applyRoadPoiTool(cell.row, cell.col, null);
        return;
      }
      const handle = event.target.closest?.('[data-connect-node-id]');
      if (handle) {
        const fromId = handle.dataset.connectNodeId;
        this._connecting = { fromId, toX: point.x, toY: point.y, pointerId: event.pointerId };
        try {
          this._svg.setPointerCapture(event.pointerId);
        } catch (error) { /* 部分环境不支持 pointer capture */ }
        event.preventDefault();
        this._syncToolbarState();
        this._scheduleCanvasDraw();
        return;
      }
      const nodeEl = event.target.closest?.('[data-node-id]');
      if (nodeEl) {
        const nodeId = nodeEl.dataset.nodeId;
        const node = this.document.getLayer().getNode(nodeId);
        if (!node) return;
        if (this._addMode === 'node') {
          this._addMode = null;
          this._selectNode(nodeId, { center: false });
          return;
        }
        if (event.ctrlKey || event.metaKey) {
          this._selectNode(nodeId, { center: false, toggle: true });
          event.preventDefault();
          return;
        }
        this._selectNode(nodeId, { center: false });
        const world = this._currentTransform().pixelToWorld(point.x, point.y);
        if (world) {
          this._dragNode = {
            pointerId: event.pointerId,
            nodeId: String(nodeId),
            grabDx: world.x - Number(node.position?.x || 0),
            grabDy: world.y - Number(node.position?.y || 0),
            moved: false
          };
          try {
            this._svg.setPointerCapture(event.pointerId);
          } catch (error) { /* 部分环境不支持 pointer capture */ }
        }
        event.preventDefault();
        return;
      }
      const edgeEl = event.target.closest?.('[data-edge-id]');
      if (edgeEl && this._addMode !== 'node') {
        this._selectEdge(edgeEl.dataset.edgeId, { center: false });
        event.preventDefault();
        return;
      }
      if (this._addMode === 'node') {
        this._placeNodeAt(this._pointerWorld, event.shiftKey);
        return;
      }
      // 空白处拖动平移；中键也可平移
      this._pan = {
        pointerId: event.pointerId,
        button: event.button,
        startX: event.clientX,
        startY: event.clientY,
        originX: this._view.offsetX,
        originY: this._view.offsetY,
        moved: false
      };
      try {
        this._svg.setPointerCapture(event.pointerId);
      } catch (error) { /* 部分环境不支持 pointer capture */ }
      event.preventDefault();
      return;
    }

    if (event.button === 1) {
      if (this._addMode === 'node') return;
      this._pan = {
        pointerId: event.pointerId,
        button: event.button,
        startX: event.clientX,
        startY: event.clientY,
        originX: this._view.offsetX,
        originY: this._view.offsetY,
        moved: false
      };
      try {
        this._svg.setPointerCapture(event.pointerId);
      } catch (error) { /* 部分环境不支持 pointer capture */ }
      event.preventDefault();
    }
  }

  _onCanvasPointerMove(event) {
    if (!this.document) return;
    const point = this._svgPoint(event);
    this._pointerPx = point;
    this._pointerWorld = this._currentTransform().pixelToWorld(point.x, point.y);

    if (this._pan) {
      if (this._pan.pointerId !== event.pointerId) return;
      const dx = event.clientX - this._pan.startX;
      const dy = event.clientY - this._pan.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) this._pan.moved = true;
      this._view = {
        ...this._view,
        offsetX: this._pan.originX + dx,
        offsetY: this._pan.originY + dy
      };
      this._pointerWorld = this._currentTransform().pixelToWorld(point.x, point.y);
      this._syncHint();
      this._scheduleCanvasDraw();
      return;
    }
    if (this._dragNode) {
      if (this._dragNode.pointerId !== event.pointerId) return;
      const world = this._pointerWorld;
      if (!world) return;
      this._dragNode.moved = true;
      const rawPosition = {
        x: world.x - this._dragNode.grabDx,
        y: world.y - this._dragNode.grabDy
      };
      const snapped = this._snapWorldPosition(rawPosition, event);
      this.document.moveNode(this._dragNode.nodeId, {
        x: Math.round(snapped.x),
        y: Math.round(snapped.y)
      });
      return;
    }
    if (this._connecting) {
      if (this._connecting.pointerId !== event.pointerId) return;
      this._connecting.toX = point.x;
      this._connecting.toY = point.y;
      this._scheduleCanvasDraw();
      return;
    }
    if (this._addMode === 'node') this._scheduleCanvasDraw();
    this._syncHint();
  }

  _onCanvasPointerUp(event) {
    if (this._pan) {
      if (this._pan.pointerId === event.pointerId) {
        const pan = this._pan;
        try {
          this._svg.releasePointerCapture(event.pointerId);
        } catch (error) { /* 部分环境不支持 pointer capture */ }
        this._pan = null;
        if (!pan.moved && pan.button === 0) this._clearSelection();
      }
      return;
    }
    if (this._dragNode) {
      if (this._dragNode.pointerId === event.pointerId) {
        try {
          this._svg.releasePointerCapture(event.pointerId);
        } catch (error) { /* 部分环境不支持 pointer capture */ }
        const drag = this._dragNode;
        this._dragNode = null;
        if (drag.moved && this._currentSnapshot) {
          this._recordHistoryFrom(this._currentSnapshot);
        }
        this._syncHint();
        this._scheduleCanvasDraw();
      }
      return;
    }
    if (this._connecting) {
      if (this._connecting.pointerId !== event.pointerId) return;
      const fromId = this._connecting.fromId;
      const under = typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(event.clientX, event.clientY)
        : null;
      const targetEl = under?.closest?.('[data-node-id]') || under?.closest?.('[data-connect-node-id]');
      const targetId = targetEl
        ? (targetEl.dataset.nodeId || targetEl.dataset.connectNodeId)
        : null;
      this._connecting = null;
      try {
        this._svg.releasePointerCapture(event.pointerId);
      } catch (error) { /* 部分环境不支持 pointer capture */ }
      if (targetId && String(targetId) !== String(fromId)) {
        const result = this.document.addEdge({ fromId, toId: targetId });
        if (!result.ok) {
          this._showToast(`连线失败：${EDGE_ERROR_MESSAGES[result.code] || result.code}`, 'warn');
        }
      }
      this._syncToolbarState();
      this._scheduleCanvasDraw();
    }
  }

  _onCanvasWheel(event) {
    if (!this.document) return;
    event.preventDefault();
    const point = this._svgPoint(event);
    this._pointerPx = point;
    this._pointerWorld = this._currentTransform().pixelToWorld(point.x, point.y);
    const factor = Math.exp(-event.deltaY * 0.0015);
    this._zoomAtPixel(point.x, point.y, factor);
    this._syncHint();
  }

  _placeNodeAt(world, snap = false) {
    if (!this.document || !world) return;
    const kind = ROUTE_NODE_KINDS.includes(this._addKind) ? this._addKind : 'junction';
    const nodes = this.document.logic.nodes || [];
    let seq = 1;
    while (nodes.some(node => String(node.id) === `node.${kind}.${seq}`)) seq += 1;
    const label = NODE_KIND_LABELS[kind] || kind;
    const position = snap ? this._snapWorldPosition(world, { shiftKey: true }) : world;
    const result = this.document.addNode({
      id: `node.${kind}.${seq}`,
      kind,
      name: `${label}${seq}`,
      position: { x: Math.round(position.x), y: Math.round(position.y) }
    });
    if (!result.ok) {
      this._showToast(`新建据点失败：${NODE_ERROR_MESSAGES[result.code] || result.code}`, 'warn');
      return;
    }
    this._addMode = null;
    this._pointerWorld = null;
    this._syncToolbarState();
  }

  _onKeydown(event) {
    const tag = String(event.target?.tagName || '').toLowerCase();
    const editable = tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable;
    const mod = event.ctrlKey || event.metaKey;
    const key = String(event.key || '').toLowerCase();
    if (mod && key === 's') {
      event.preventDefault();
      this.save();
      return;
    }
    if (event.key === 'Escape') {
      if (this._addMode || this._connecting || (this._showRoadLayer && this._roadTool !== 'select')) {
        this._addMode = null;
        this._connecting = null;
        this._roadPendingCell = null;
        if (this._showRoadLayer && this._roadTool !== 'select') {
          this._roadTool = 'select';
          this._syncRoadControls();
        }
        this._syncToolbarState();
        this._scheduleCanvasDraw();
        return;
      }
      if (this.selected.type) this._clearSelection();
      return;
    }
    if (editable) return;
    if (mod && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) this._redo();
      else this._undo();
      return;
    }
    if (mod && key === 'y') {
      event.preventDefault();
      this._redo();
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (this.selected.type) {
        event.preventDefault();
        this._deleteSelected();
      }
    }
  }

  // ================ 保存 ================

  async save() {
    if (!this.document || this._saving) {
      return { ok: false, committed: false, status: 'skipped' };
    }
    this._saving = true;
    this._syncToolbarState();
    try {
      const knownFactions = new Set(this._collectFactions());
      const worldMapForSave = this._worldMapDirty ? structuredClone(this.project?.worldMap || {}) : null;
      const worldLocationsForSave = this._locationsDirty
        ? structuredClone(this.project?.worldLocations || [])
        : null;
      const variablesForSave = this._locationsDirty
        ? structuredClone(this.project?.variables || {})
        : null;
      const result = await commitWorldLogicSave({
        canonicalSession: this.canonicalSession,
        logic: this.document.getLogic(),
        worldMap: worldMapForSave,
        worldLocations: worldLocationsForSave,
        variables: variablesForSave,
        worldIndex: this.worldIndex,
        sceneDataById: this._sceneDataById,
        knownFactions: knownFactions.size > 0 ? knownFactions : null
      });
      if (result?.ok !== true || result.committed !== true) {
        const firstError = result?.errors?.[0];
        const message = [firstError?.path, firstError?.message || firstError?.reason]
          .filter(Boolean)
          .join(': ') || result?.code || '磁盘未提交';
        this._showToast(`保存失败: ${message}`, 'error');
        return result;
      }
      const nextProject = typeof this.canonicalSession.getValue === 'function'
        ? this.canonicalSession.getValue()
        : null;
      this.project = structuredClone(nextProject || this.project || {});
      const savedLogic = result.prepared?.logic || this.project.worldLogic || this.document.getLogic();
      this.worldIndex = this._tryBuildWorldIndex(this.project) || this.worldIndex;
      this._autoLayer = this._buildAutoLayer();
      const mover = this.document.getLayer().moverFactionId;
      this.document.setLogic(savedLogic, { factions: this._collectFactions(savedLogic), moverFactionId: mover });
      this.document.setAutoLayer(this._autoLayer);
      this._worldMapDirty = false;
      this._locationsDirty = false;
      this._previewCache = null;
      this._roadPendingCell = null;
      this._undoStack = [];
      this._redoStack = [];
      this._syncSelection();
      this.routeResult = null;
      this._populateRegionSelect();
      this._populateMoverSelect();
      this._populateRouteSelects();
      this._renderLeftLists();
      this._renderLocationLists();
      this._renderInspector();
      this._renderDrawer();
      this._drawCanvas();
      this._syncToolbarState();
      this._currentSnapshot = this._makeSnapshot();
      const conflicts = result.prepared?.conflicts || [];
      const anchorWrites = result.prepared?.anchorWrites || [];
      if (conflicts.length > 0) {
        this._showToast(`已保存；${conflicts.length} 处场景锚点冲突待裁决`, 'warn');
      } else if (anchorWrites.length > 0) {
        this._showToast(`已保存；${anchorWrites.length} 处节点位置改动需在场景保存后写回锚点`, 'warn');
      } else {
        this._showToast(result.degraded ? '据点与路径已保存（缓存同步降级）' : '据点与路径已保存 ✓', result.degraded ? 'warn' : 'success');
      }
      return result;
    } catch (error) {
      this._showToast(`保存异常: ${error.message}`, 'error');
      return { ok: false, committed: false, status: 'failed', error };
    } finally {
      this._saving = false;
      this._syncToolbarState();
    }
  }

  _showToast(message, type = 'success') {
    const el = this._el?.querySelector('.wlge-toast');
    if (!el) return;
    el.textContent = message;
    el.dataset.type = type;
    el.style.display = 'block';
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.style.display = 'none';
    }, 3200);
  }
}

export default WorldLogicGraphEditor;
