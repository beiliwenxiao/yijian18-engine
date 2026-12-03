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

import { SceneEditorCanvas } from './SceneEditorCanvas.js';
import { loadGlobalAtlasesConfig, getGlobalAtlasImageUrl } from './SceneDataLoader.js';
import { ProjectWorldIndex } from '../src/core/ProjectWorldIndex.js';
import { AtlasRegistry } from '../src/core/scene/AtlasRegistry.js';
import { CanonicalSceneRepository } from '../src/core/scene/CanonicalSceneRepository.js';
import { FetchDiskSceneAdapter, LocalStorageSceneCacheAdapter } from '../src/core/scene/CanonicalSceneAdapters.js';
import {
  DEFAULT_WORLD_MAP_REGION_TYPE,
  getWorldMapCellPoi,
  getWorldMapCellSceneId,
  getWorldMapCellTerrain,
  isReservedWorldMapCell,
  isWorldMapRegionType,
  isWorldMapPoi,
  isWorldMapRoadCell,
  isWorldMapTerrain,
  WORLD_MAP_POI_TYPES,
  WORLD_MAP_REGION_TYPES,
  WORLD_MAP_TERRAINS
} from '../src/core/WorldMapCell.js';
import { WorldLogicEditor } from './WorldLogicEditor.js';
import { WorldMapRoadLayer } from './WorldMapRoadLayer.js';
import { resolveEdgeConditions, validateWorldLogic } from '../src/core/world/WorldRouteLayer.js';
import { collectSceneAnchors, computeReconciliation } from '../src/core/world/MapSceneReconciler.js';
import { extractWorldLogic } from '../src/core/world/WorldMapExtractor.js';
import { computeWorldMapDisplayMetrics } from '../src/core/world/WorldMapDisplayMetrics.js';
import {
  WorldMapBackgroundImageCache,
  computeWorldMapCellCropRect,
  isWorldMapBackgroundFile,
  normalizeWorldMapBackgroundPath,
  resolveWorldMapBackgroundPaths,
  resolveWorldMapBackgroundTilePath
} from '../src/core/world/WorldMapBackground.js';

const WORLD_MAP_TERRAIN_LABELS = Object.freeze({
  mountain: '山地',
  yellowRiver: '黄河',
  forest: '森林',
  plain: '平原'
});

export function validateWorldMapRepositoryClosure(project, repositorySceneIds) {
  const closure = repositorySceneIds instanceof Set
    ? repositorySceneIds
    : new Set(repositorySceneIds || []);
  const errors = [];
  for (const [regionIndex, region] of (project?.worldMap?.regions || []).entries()) {
    for (const [rowIndex, row] of (region?.grid || []).entries()) {
      for (const [colIndex, cell] of (row || []).entries()) {
        const sceneId = getWorldMapCellSceneId(cell, { includeReserved: true });
        if (sceneId && !closure.has(sceneId)) {
          errors.push({
            code: 'sceneOutsideRepositoryClosure',
            path: `worldMap.regions[${regionIndex}].grid[${rowIndex}][${colIndex}]`,
            message: `场景 ID 不在磁盘 repository closure: ${sceneId}`
          });
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * WorldMapEditor - 大地图块编辑器 Tab（P6.3 全量美术与发布整理）
 *
 * 功能：
 *   - 完整 worldMap 多 Region 草稿与稳定 Region ID 切换
 *   - terrainGrid / sceneGrid 类型、尺寸和 chunk 结构编辑
 *   - 每格分配已有 scene anchor 或移除 anchor
 *   - 场景根 width/height 自动派生只读 footprint coverage
 *   - 磁盘 canonical 场景缩略图与当前 Region 交互小地图
 *   - 通过共享 CanonicalEditorSession 提交 game.project.json 的完整 worldMap 字段
 *
 * 通过共享 CanonicalEditorSession 编辑 project.worldMap；场景缩略图仍从磁盘 repository 读取。
 */
export class WorldMapEditor {
  /**
   * @param {HTMLElement} container - 编辑器挂载容器
   * @param {Object} opts - { gameId, projectPath, canonicalSession }
   */
  constructor(container, opts = {}) {
    if (!opts.canonicalSession) {
      throw new TypeError('WorldMapEditor requires a shared CanonicalEditorSession');
    }
    this.container = container;
    this.gameId = opts.gameId || 'sanguo_zhangjiao';
    this.canonicalSession = opts.canonicalSession;
    this.projectPath = this._normalizeProjectPath(
      this.canonicalSession.sourceUri || opts.projectPath || `example/${this.gameId}/game.project.json`
    );
    this.project = null;
    this.worldIndex = null;
    this.draftWorldMap = { entrySceneId: null, regions: [] };
    this.draftWorldLogic = null;
    this.logicEditor = null;
    this._roadLayer = null;
    this._roadLayerVisible = false;
    this._roadLayerMode = 'connect';
    this._autoLayer = null;
    this._autoRevision = 0;
    this.selectedRegionId = null;
    this._draftIndex = null;
    this._renderGeneration = 0;
    this._sceneDataById = new Map();
    this._repositorySceneIds = null;
    this._loadedImages = new Map();
    // 格间网格线默认显示，工具栏「网格」可切换。
    this._gridVisible = true;
    // 底图（region.backgroundImage 指向的按格切图）缓存，与游戏内大地图同源同命名。
    this._backgroundImages = new WorldMapBackgroundImageCache({
      resolveUrl: src => this._resolveImagePath(src)
    });
    this._sharedAtlases = [];
    this._atlasRegistry = new AtlasRegistry();
    this._defaultDecoSprites = {};
    this._atlasLoadGeneration = 0;

    // 当前 Region 只是完整 worldMap 草稿中的选中投影，不持有第二份业务状态。
    this.region = {
      id: '',
      name: '',
      mapType: DEFAULT_WORLD_MAP_REGION_TYPE,
      chunkWidth: '',
      chunkHeight: '',
      backgroundImage: '',
      cols: 0,
      rows: 0,
      grid: []
    };

    // 可选场景列表（从 GameProject.scenes 读取）；名称只作下拉显示，不参与稳定身份。
    this.availableScenes = [];
    this._sceneNameById = new Map();

    this._el = null;
  }

  _normalizeProjectPath(projectPath) {
    return String(projectPath || '')
      .replace(/\\/g, '/')
      .replace(/^(?:\.\.\/)+/, '')
      .replace(/^\//, '');
  }

  /** 切换当前游戏时同步项目上下文，防止复用旧实例继续读取上一个项目。 */
  setProjectContext({ gameId, projectPath, canonicalSession } = {}) {
    const nextGameId = gameId || this.gameId;
    const nextSession = canonicalSession || this.canonicalSession;
    if (!nextSession) throw new TypeError('WorldMapEditor requires a shared CanonicalEditorSession');
    const nextProjectPath = this._normalizeProjectPath(
      nextSession.sourceUri || projectPath || `example/${nextGameId}/game.project.json`
    );
    const changed = nextGameId !== this.gameId
      || nextProjectPath !== this.projectPath
      || nextSession !== this.canonicalSession;
    this.gameId = nextGameId;
    this.projectPath = nextProjectPath;
    this.canonicalSession = nextSession;
    if (changed) {
      this._teardownMainlandNavigation();
      this._renderGeneration++;
      this.project = null;
      this.worldIndex = null;
      this.draftWorldMap = { entrySceneId: null, regions: [] };
      this.draftWorldLogic = null;
      this._autoLayer = null;
      this.logicEditor?.setLogic({ nodes: [], edges: [] }, { factions: [] });
      this.selectedRegionId = null;
      this._draftIndex = null;
      this.region = {
        id: '', name: '', mapType: DEFAULT_WORLD_MAP_REGION_TYPE,
        chunkWidth: '', chunkHeight: '', backgroundImage: '', cols: 0, rows: 0, grid: []
      };
      this._sceneDataById.clear();
      this._sceneNameById.clear();
      this._repositorySceneIds = null;
      this._loadedImages.clear();
      this._backgroundImages.clear();
      this._sharedAtlases = [];
      this._atlasRegistry = new AtlasRegistry();
      this._defaultDecoSprites = {};
      this._canvasRenderer = null;
    }
    return changed;
  }

  /**
   * 初始化 UI
   */
  async init() {
    this._el = document.createElement('div');
    this._el.className = 'world-map-editor';
    this._el.style.cssText = 'width:max-content;min-width:100%;';
    this._el.innerHTML = this._buildHTML();
    this.container.innerHTML = '';
    this.container.appendChild(this._el);
    this._bindEvents();
    this.logicEditor = new WorldLogicEditor({
      toolbarHost: this._el.querySelector('.wme-logic-toolbar'),
      panelHost: this._el.querySelector('.wme-logic-panel'),
      diffHost: this._el.querySelector('.wme-logic-diff'),
      autoLayer: this._provideAutoLayer(),
      autoLayerProvider: null,
      sceneResolver: node => this._resolveNodeScene(node),
      openScene: sceneId => this._openSceneEditor(sceneId),
      getDay: () => 1
    });
    await this.loadFromProject();
  }

  /** 从共享 canonical candidate 与磁盘场景加载完整 worldMap 草稿。 */
  async loadFromProject() {
    const previousSelectedRegionId = this.selectedRegionId;
    try {
      this.project = structuredClone(this.canonicalSession.getValue() || {});
    } catch (error) {
      console.warn('[WorldMapEditor] 从共享 canonical candidate 加载失败', error);
      this._showToast?.(`加载失败: ${error.message}`, 'error');
      return;
    }

    this.availableScenes = Array.isArray(this.project.scenes)
      ? this.project.scenes.map(scene => scene?.id).filter(Boolean)
      : [];
    await Promise.all([
      this._loadSceneDataFromDisk(),
      this._loadSharedAtlasCatalog()
    ]);
    this._rebuildSceneNameIndex();

    let draftIndex;
    let draftWorldMap;
    try {
      this.worldIndex = this._buildWorldIndex(this.project);
      draftWorldMap = structuredClone(this.project.worldMap);
      draftWorldMap.regions = draftWorldMap.regions.map(region => this._normalizeGrid(region));
      draftIndex = this._buildDraftIndex(draftWorldMap);
    } catch (error) {
      console.warn('[WorldMapEditor] 世界索引校验失败', error?.errors || error);
      this._showToast?.(error?.errors?.[0]?.message || error.message, 'error');
      return;
    }

    const regionIds = new Set(draftWorldMap.regions.map(region => region.id));
    const entryRegionId = draftIndex.getEntry()?.regionId || null;
    const selectedRegionId = regionIds.has(previousSelectedRegionId)
      ? previousSelectedRegionId
      : (regionIds.has(entryRegionId) ? entryRegionId : draftWorldMap.regions[0]?.id);
    this._commitDraftState({ draftWorldMap, worldIndex: draftIndex, selectedRegionId });
    this._refreshAutoLayer();
    this._syncLogicEditor();
    this._populateRegionSelect();
    this._syncRegionControls();
    this._render();
  }

  /** 把工程里的 worldLogic 草稿交给逻辑编辑器（保留 source/autoRevision 等扩展字段）。 */
  _syncLogicEditor() {
    this.draftWorldLogic = this.project?.worldLogic && typeof this.project.worldLogic === 'object'
      ? structuredClone(this.project.worldLogic)
      : null;
    if (!this.logicEditor) return;
    this.logicEditor.setAutoLayer(this._provideAutoLayer());
    this.logicEditor.setLogic(this.draftWorldLogic || { nodes: [], edges: [] }, {
      factions: this._collectFactions(),
      moverFactionId: this._defaultMoverFaction()
    });
  }

  /**
   * 自动层（run-time 不读）：由地图抽取器从当前 project 生成，编辑器只做对比。
   * 每次重新载入工程递增 revision，差异面板据此失效缓存。
   */
  _provideAutoLayer() {
    return this._autoLayer || null;
  }

  /** 按当前 project 重抽自动层（4E：cityStates → city → cell.poi → 关隘/渡口 → roadEdges → 边）。 */
  _refreshAutoLayer() {
    this._autoRevision = (this._autoRevision || 0) + 1;
    this._autoLayer = extractWorldLogic(this.project, { revision: this._autoRevision });
    return this._autoLayer;
  }

  /** 节点 → 场景：cityState 前缀 → 场景 id；否则按坐标找最近场景格。 */
  _resolveNodeScene(node) {
    if (!node) return null;
    if (node.sceneId) return String(node.sceneId);
    const token = String(node.ref?.id || node.id || '').match(/^city\.([a-z0-9]+)/i);
    if (token) {
      const wanted = token[1].toLowerCase();
      const scene = (this.project?.scenes || []).find(item => String(item.id).toLowerCase() === wanted);
      if (scene) return String(scene.id);
    }
    const x = Number(node.position?.x);
    const y = Number(node.position?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    let bestId = null;
    let bestDistance = Infinity;
    for (const scene of this.project?.scenes || []) {
      const location = this.worldIndex?.findScene?.(scene.id) || this._draftIndex?.findScene?.(scene.id);
      if (!location) continue;
      const centerX = location.offset.x + location.worldWidth / 2;
      const centerY = location.offset.y + location.worldHeight / 2;
      const distance = Math.hypot(centerX - x, centerY - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestId = scene.id;
      }
    }
    return bestId && bestDistance <= 1920 ? String(bestId) : null;
  }

  /** 打开场景编辑器（新标签页），落到对应场景。 */
  _openSceneEditor(sceneId) {
    if (!sceneId || typeof window === 'undefined' || typeof window.open !== 'function') return false;
    const url = `scene-workflow.html?gameId=${encodeURIComponent(this.gameId)}&sceneId=${encodeURIComponent(sceneId)}`;
    window.open(url, '_blank', 'noopener');
    return true;
  }

  /** 阵营候选项（节点归属 + 边白名单 + 城池运行态），只用于下拉，不参与判定。 */
  _collectFactions() {
    const factions = new Set();
    const add = id => { if (id != null && id !== '') factions.add(String(id)); };
    for (const node of this.draftWorldLogic?.nodes || []) add(node.ownerFactionId);
    for (const edge of this.draftWorldLogic?.edges || []) {
      const conditions = resolveEdgeConditions(edge);
      for (const id of conditions.factionIds || []) add(id);
    }
    for (const city of this.project?.variables?.cityStates || []) add(city.factionId);
    return [...factions].sort();
  }

  _defaultMoverFaction() {
    const factions = this._collectFactions();
    if (factions.includes('yellow_turban')) return 'yellow_turban';
    return factions[0] || null;
  }

  _getDraftRegion(regionId = this.selectedRegionId, worldMap = this.draftWorldMap) {
    return worldMap?.regions?.find(region => region?.id === regionId) || null;
  }

  _selectRegionState(regionId) {
    const region = this._getDraftRegion(regionId);
    if (!region) throw new Error(`无法找到 Region 草稿: ${regionId}`);
    this.selectedRegionId = region.id;
    this._currentRegionIndex = this.draftWorldMap.regions.indexOf(region);
    this.region = region;
    return region;
  }

  _buildWorldIndex(project) {
    return ProjectWorldIndex.build(project, {
      requireSceneDimensions: true
    });
  }

  _buildCandidateProject(worldMap = this.draftWorldMap) {
    const currentProject = this.canonicalSession.getValue() || this.project;
    const candidate = structuredClone(currentProject || {});
    candidate.worldMap = structuredClone(worldMap);
    return candidate;
  }

  _buildDraftIndex(worldMap = this.draftWorldMap) {
    return this._buildWorldIndex(this._buildCandidateProject(worldMap));
  }

  _commitDraftState({ draftWorldMap, worldIndex, selectedRegionId = this.selectedRegionId }) {
    this.draftWorldMap = draftWorldMap;
    this._draftIndex = worldIndex;
    this.worldIndex = worldIndex;
    this._selectRegionState(selectedRegionId);
    if (this._minimapParams) this._minimapParams.draftIndex = worldIndex;
    return this.region;
  }

  _terrainCell(terrain, sceneId = null, reserved = false) {
    const cell = { terrain: isWorldMapTerrain(terrain) ? terrain : 'plain' };
    if (sceneId) cell.sceneId = sceneId;
    if (reserved) cell.reserved = true;
    return cell;
  }

  _cellTerrain(cell) {
    return getWorldMapCellTerrain(cell) || 'plain';
  }

  _collectLoadableSceneIds() {
    const index = this._draftIndex || this.worldIndex;
    return index
      ? index.regions.flatMap(region => index.getCells(region.id).map(cell => cell.sceneId))
      : [];
  }

  async _readJsonFile(filePath) {
    try {
      const response = await fetch('/api/read-file?path=' + encodeURIComponent(filePath));
      if (response.ok) {
        const payload = await response.json();
        const content = typeof payload.content === 'string' ? payload.content : payload;
        return typeof content === 'string' ? JSON.parse(content) : content;
      }
    } catch (error) { /* 回退到静态文件 */ }

    try {
      const response = await fetch('/' + filePath.replace(/^\/+/, ''));
      return response.ok ? await response.json() : null;
    } catch (error) {
      return null;
    }
  }

  /** 磁盘 repository 是缩略图事实源；缓存仅在同 ID 不可读/解析失败时受限 fallback。 */
  async _loadSceneDataFromDisk() {
    this._sceneDataById.clear();
    const basePath = this.projectPath.slice(0, this.projectPath.lastIndexOf('/') + 1);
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
      console.warn('[WorldMapEditor] canonical 场景仓库刷新失败', result.errors);
      return;
    }
    this._repositorySceneIds = new Set(result.snapshot.ids);
    const projectSceneIds = Array.isArray(this.project?.scenes)
      ? this.project.scenes.map(scene => scene?.id).filter(Boolean)
      : [];
    this.availableScenes = projectSceneIds;
    const sceneLoadResults = await Promise.allSettled(
      projectSceneIds.map(sceneId => repository.loadScene(sceneId, { snapshot: result.snapshot }))
    );
    const unavailableSceneIds = [];
    for (const [index, sceneLoad] of sceneLoadResults.entries()) {
      const sceneId = projectSceneIds[index];
      const outcome = sceneLoad.status === 'fulfilled' ? sceneLoad.value : null;
      if (outcome?.ok === true && outcome.record?.data) {
        this._sceneDataById.set(sceneId, outcome.record.data);
      } else {
        unavailableSceneIds.push(sceneId);
      }
    }
    if (unavailableSceneIds.length > 0) {
      console.warn('[WorldMapEditor] canonical 场景缩略图读取失败', {
        sceneIds: unavailableSceneIds,
        results: sceneLoadResults
      });
      this._showToast?.(`部分场景缩略图读取失败：${unavailableSceneIds.join(', ')}`, 'warn');
    }
  }

  _createAtlasSliceProjection(atlas) {
    return Object.fromEntries(
      Object.entries(atlas?.slices || {}).map(([sliceKey, slice]) => [
        sliceKey,
        { scale: 1, ...slice }
      ])
    );
  }

  async _loadSharedAtlasCatalog() {
    const projectPath = this.projectPath;
    const generation = ++this._atlasLoadGeneration;
    const isCurrent = () => (
      generation === this._atlasLoadGeneration
      && projectPath === this.projectPath
    );
    try {
      const config = await loadGlobalAtlasesConfig(projectPath);
      if (!isCurrent()) return;
      const sharedAtlases = Array.isArray(config?.atlases) ? config.atlases : [];
      const atlasRegistry = new AtlasRegistry(sharedAtlases);
      const defaultDecoSprites = this._createAtlasSliceProjection(
        atlasRegistry.getAtlas('mountain_landscape')
      );
      const loadedImages = new Map();
      const gameBasePath = `/${projectPath.slice(0, projectPath.lastIndexOf('/') + 1)}`;
      await Promise.all(sharedAtlases.map(atlas => new Promise(resolve => {
        if (!atlas?.id) {
          resolve();
          return;
        }
        const imageUrl = getGlobalAtlasImageUrl(atlas, gameBasePath, projectPath);
        if (!imageUrl) {
          resolve();
          return;
        }
        const img = new Image();
        img.onload = () => {
          if (isCurrent()) loadedImages.set(atlas.id, img);
          resolve();
        };
        img.onerror = () => {
          if (isCurrent()) {
            console.warn('[WorldMapEditor] 共享图集图片加载失败', { atlasId: atlas.id, imageUrl });
          }
          resolve();
        };
        img.src = imageUrl;
      })));
      if (!isCurrent()) return;

      this._sharedAtlases = sharedAtlases;
      this._atlasRegistry = atlasRegistry;
      this._defaultDecoSprites = defaultDecoSprites;
      this._loadedImages = loadedImages;
      const terrainAtlas = loadedImages.get('mountain_landscape');
      if (terrainAtlas) loadedImages.set('terrain_atlas', terrainAtlas);
    } catch (error) {
      if (!isCurrent()) return;
      this._sharedAtlases = [];
      this._atlasRegistry = new AtlasRegistry();
      this._defaultDecoSprites = {};
      this._loadedImages.clear();
      console.warn('[WorldMapEditor] 共享图集配置加载失败', error);
    }
  }

  /**
   * 保存到 game.project.json
   */
  async save() {
    if (!this.project || !this.draftWorldMap?.regions?.length) {
      this._showToast('无工程数据，请先加载', 'error');
      return { ok: false, committed: false, status: 'rejected', code: 'missingProject' };
    }

    let candidate;
    let normalizedWorldMap;
    try {
      normalizedWorldMap = structuredClone(this.draftWorldMap);
      normalizedWorldMap.regions = normalizedWorldMap.regions.map(region => this._normalizeGrid(region));
      candidate = this._buildCandidateProject(normalizedWorldMap);
    } catch (error) {
      this._showToast(error.message, 'error');
      return { ok: false, committed: false, status: 'rejected', code: 'invalidWorldMap', error };
    }

    const closureResult = validateWorldMapRepositoryClosure(candidate, this._repositorySceneIds);
    if (!closureResult.ok) {
      this._showToast(closureResult.errors[0].message, 'error');
      return { ok: false, committed: false, status: 'rejected', errors: closureResult.errors };
    }
    try {
      this._buildWorldIndex(candidate);
    } catch (error) {
      const message = error?.errors?.[0]?.message || error.message;
      this._showToast(message, 'error');
      return { ok: false, committed: false, status: 'rejected', errors: error?.errors || [], error };
    }

    // 逻辑路径与大地图同一份 commit：只在有 worldLogic 或本轮改过时提交，
    // 避免给旧工程凭空写入空 worldLogic。
    let logicSnapshot = null;
    if (this.logicEditor && (this.project.worldLogic || this.logicEditor.isDirty())) {
      logicSnapshot = this.logicEditor.getLogic();
      const knownFactions = new Set(this._collectFactions());
      for (const node of logicSnapshot.nodes || []) {
        if (node?.ownerFactionId != null) knownFactions.add(String(node.ownerFactionId));
      }
      // 场景锚点保存对账（map-scene-mapping-design.md §2.2 / §5-②）：
      // 场景侧锚点动了大地图没动 → 静默回写节点坐标；两侧都动 → 冲突提示逐条后议；
      // 大地图动了场景没动（anchorWrites）→ 需写场景文件，交由场景保存链处理。
      const anchorIndex = this._draftIndex || this._worldIndex || null;
      const anchors = collectSceneAnchors(this._sceneDataById, anchorIndex);
      if (anchors.length > 0) {
        const reconciliation = computeReconciliation({
          nodes: logicSnapshot.nodes,
          anchors,
          baselines: logicSnapshot.syncBaselines || null
        });
        for (const write of reconciliation.nodeWrites) {
          const node = (logicSnapshot.nodes || []).find(entry => String(entry.id) === write.nodeId);
          if (node) node.position = { ...write.to };
        }
        logicSnapshot.syncBaselines = reconciliation.baselines;
        if (reconciliation.conflicts.length > 0) {
          this._showToast(`场景锚点对账：${reconciliation.conflicts.length} 处两侧都被改动，需在冲突清单中逐条裁决`, 'warn');
        }
        if (reconciliation.anchorWrites.length > 0) {
          this._showToast(`场景锚点对账：${reconciliation.anchorWrites.length} 处节点被拖动，打开对应场景保存后才会写回锚点`, 'warn');
        }
      }
      const logicResult = validateWorldLogic(logicSnapshot, {
        knownFactions: knownFactions.size > 0 ? knownFactions : null
      });
      if (!logicResult.ok) {
        const message = logicResult.errors[0]?.message || '结构非法';
        this._showToast(`逻辑路径校验失败: ${message}`, 'error');
        return { ok: false, committed: false, status: 'rejected', errors: logicResult.errors };
      }
    }

    try {
      this.canonicalSession.patch('worldMap', structuredClone(normalizedWorldMap));
      if (logicSnapshot) this.canonicalSession.patch('worldLogic', logicSnapshot);
      const result = await this.canonicalSession.save();
      if (result?.ok !== true || result.committed !== true) {
        const firstError = result?.errors?.[0];
        const message = [firstError?.path, firstError?.message || firstError?.reason]
          .filter(Boolean)
          .join(': ') || result?.error?.message || result?.error || '磁盘未提交';
        this._showToast(`保存失败: ${message}`, 'error');
        return result;
      }

      const previousSelectedRegionId = this.selectedRegionId;
      this.project = structuredClone(this.canonicalSession.getValue() || candidate);
      const committedWorldMap = structuredClone(this.project.worldMap);
      committedWorldMap.regions = committedWorldMap.regions.map(region => this._normalizeGrid(region));
      const committedIndex = this._buildDraftIndex(committedWorldMap);
      const selectedRegionId = committedWorldMap.regions.some(region => region.id === previousSelectedRegionId)
        ? previousSelectedRegionId
        : (committedIndex.getEntry()?.regionId || committedWorldMap.regions[0].id);
      this._commitDraftState({
        draftWorldMap: committedWorldMap,
        worldIndex: committedIndex,
        selectedRegionId
      });
      this._syncLogicEditor();
      this._populateRegionSelect();
      this._syncRegionControls();
      this._render();
      this._showToast(
        result.degraded ? '大地图已提交，但缓存/通知同步降级' : '大地图已保存 ✓',
        result.degraded ? 'warn' : 'success'
      );
      return result;
    } catch (error) {
      this._showToast('保存异常: ' + error.message, 'error');
      return error.result || { ok: false, committed: false, status: 'failed', error };
    }
  }

  // ================ 内部方法 ================

  /** 补齐任意 Region 的网格；超出声明尺寸的数据必须由显式缩容流程处理。 */
  _normalizeGrid(region = this.region) {
    if (!region || typeof region !== 'object' || Array.isArray(region)) {
      throw new TypeError('Region 必须是对象');
    }
    region.mapType ??= DEFAULT_WORLD_MAP_REGION_TYPE;
    if (!isWorldMapRegionType(region.mapType)) {
      throw new TypeError(`Region ${region.id || '(未命名)'} 的 mapType 无效: ${region.mapType}`);
    }
    this._assertGridSize(region.rows, region.cols);
    this._assertPositiveNumber(region.chunkWidth, 'Chunk 宽度');
    this._assertPositiveNumber(region.chunkHeight, 'Chunk 高度');
    // 背景图位置：统一成工程相对目录（斜杠/无尾斜杠）；空串表示无底图。
    region.backgroundImage = normalizeWorldMapBackgroundPath(region.backgroundImage);
    if (!Array.isArray(region.grid)) {
      throw new TypeError(`Region ${region.id || '(未命名)'}.grid 必须是数组`);
    }
    if (region.grid.length > region.rows) {
      throw new RangeError(`Region ${region.id} 的 grid 行数超过 rows，必须通过尺寸编辑显式缩容`);
    }

    while (region.grid.length < region.rows) region.grid.push([]);
    for (let row = 0; row < region.rows; row++) {
      if (region.grid[row] == null) region.grid[row] = [];
      if (!Array.isArray(region.grid[row])) {
        throw new TypeError(`Region ${region.id}.grid[${row}] 必须是数组`);
      }
      if (region.grid[row].length > region.cols) {
        throw new RangeError(`Region ${region.id}.grid[${row}] 列数超过 cols，必须通过尺寸编辑显式缩容`);
      }
      while (region.grid[row].length < region.cols) {
        region.grid[row].push(this._createEmptyRegionCell(region.mapType));
      }
      for (let col = 0; col < region.cols; col++) {
        const raw = region.grid[row][col];
        if (region.mapType === 'sceneGrid') {
          if (raw == null) {
            region.grid[row][col] = null;
            continue;
          }
          if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'terrain')) {
            throw new TypeError(`sceneGrid ${region.id}.grid[${row}][${col}] 禁止 terrain 字段`);
          }
          continue;
        }
        if (raw == null) {
          region.grid[row][col] = this._terrainCell('plain');
        } else if (typeof raw === 'string') {
          region.grid[row][col] = this._terrainCell('plain', raw);
        } else if (typeof raw === 'object' && !Array.isArray(raw) && !Object.hasOwn(raw, 'terrain')) {
          region.grid[row][col] = { ...raw, terrain: 'plain' };
        }
      }
    }
    return region;
  }

  _createEmptyRegionCell(mapType) {
    return mapType === 'sceneGrid' ? null : this._terrainCell('plain');
  }

  _assertGridSize(rows, cols) {
    if (!Number.isInteger(rows) || rows < 1 || rows > 100) {
      throw new RangeError('行数必须是 1..100 的整数');
    }
    if (!Number.isInteger(cols) || cols < 1 || cols > 100) {
      throw new RangeError('列数必须是 1..100 的整数');
    }
  }

  _assertPositiveNumber(value, label) {
    if (!Number.isFinite(Number(value)) || Number(value) <= 0) {
      throw new RangeError(`${label}必须是严格正数`);
    }
    return Number(value);
  }

  _buildHTML() {
    const mapTypeOptions = WORLD_MAP_REGION_TYPES.map(type => (
      `<option value="${type}">${type === 'terrainGrid' ? '地形网格' : '场景网格'}</option>`
    )).join('');
    return `
      <style>
        /* 上移后的逻辑面板/下拉不再把工具栏撑到超过地图宽度，窄窗口下按行内换行显示。 */
        .wme-toolbar .wme-logic-panel select { max-width: 180px; }
        .wme-toolbar .wme-logic-panel .wle-panel { min-width: 0; }
        /* 选中节点/路线预览/校验整框：左对齐，占屏 80% 封顶（不超屏幕宽度）。 */
        .wme-toolbar .wme-logic-panel { align-self: flex-start; width: 80%; max-width: 80vw; }
      </style>
      <div class="wme-toolbar" style="display:flex;flex-direction:column;gap:6px;padding:6px 0;">
        <div class="wme-tb-row" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0;">
        <strong style="color:#d9c28d;">世界地图</strong>
        <label>地图:
          <select class="wme-region-select" style="min-width:150px;"></select>
        </label>
        <button type="button" class="wme-save" title="保存地图到 game.project.json">💾 保存地图</button>
        <button type="button" class="wme-add-region">新建地图</button>
        <span style="margin:0 4px;color:#555;">|</span>
        <label>ID: <input type="text" class="wme-region-id" readonly style="width:110px;" title="Region ID 创建后只读，避免产生跨文件悬空引用" /></label>
        <label>名称: <input type="text" class="wme-region-name" style="width:120px;" /></label>
        <label>类型:
          <select class="wme-map-type">${mapTypeOptions}</select>
        </label>
        <label>Chunk:
          <input type="number" class="wme-chunk-w" min="0.000001" step="any" style="width:74px;" /> ×
          <input type="number" class="wme-chunk-h" min="0.000001" step="any" style="width:74px;" />
        </label>
        </div>
        <div class="wme-tb-row" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0;">
        <label title="整图文件（如 assets/images/big_map_3.jpg）或按格切图目录（tile_rNN_cNN.jpg，1-based 两位补零）；留空=无底图">背景图位置:
          <input type="text" class="wme-background" placeholder="assets/images/big_map_3.jpg 或 切图目录" style="width:340px;" />
        </label>
        <label>尺寸:
          <input type="number" class="wme-cols" min="1" max="100" step="1" style="width:55px;" /> ×
          <input type="number" class="wme-rows" min="1" max="100" step="1" style="width:55px;" />
        </label>
        <button type="button" class="wme-apply-size">应用结构</button>
        <button type="button" class="wme-focus-used">定位场景</button>
        </div>
        <div class="wme-tb-row" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0;">
        <span style="margin:0 4px;color:#555;">|</span>
        <label style="display:flex;align-items:center;gap:4px;" title="在格子之间显示 roadEdges，并标出关隘/渡口">
          <input type="checkbox" class="wme-road-layer-toggle" /> 路网
        </label>
        <label style="display:flex;align-items:center;gap:4px;" title="显示/隐藏图块之间的网格线（默认显示）">
          <input type="checkbox" class="wme-grid-toggle" checked /> 网格
        </label>
        <span class="wme-road-actions" style="display:none;gap:4px;align-items:center;">
          <button type="button" class="wme-road-mode" data-mode="connect">连线</button>
          <button type="button" class="wme-road-mode" data-mode="delete">删除</button>
          <button type="button" class="wme-road-derive" title="给所有正交相邻的道路格补缺失的边，不改动既有边">补全邻接</button>
          <span class="wme-road-hint" style="color:#9c927c;font-size:12px;"></span>
        </span>
        <span class="wme-logic-toolbar" style="display:contents;"></span>
        </div>
        <div class="wme-logic-panel" style="min-width:0;"></div>
      </div>
      <div class="wme-new-region-overlay" hidden
           style="position:fixed;inset:0;z-index:10000;align-items:center;justify-content:center;padding:20px;background:rgba(5,10,25,.72);">
        <form class="wme-new-region-form" role="dialog" aria-modal="true" aria-labelledby="wme-new-region-title"
              style="box-sizing:border-box;width:min(760px,calc(100vw - 40px));max-height:calc(100vh - 40px);overflow:auto;padding:16px;border:1px solid #66583f;border-radius:8px;background:#18150f;color:#e6ecf7;box-shadow:0 12px 40px rgba(0,0,0,.55);">
          <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid #66583f;">
            <strong id="wme-new-region-title" style="color:#d9c28d;font-size:16px;">新建地图</strong>
            <span style="color:#9c927c;font-size:12px;">设定新地图参数</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;align-items:center;">
            <label style="display:flex;align-items:center;gap:6px;">ID:
              <input name="regionId" required pattern="[A-Za-z][A-Za-z0-9._-]*" style="box-sizing:border-box;min-width:0;flex:1;" />
            </label>
            <label style="display:flex;align-items:center;gap:6px;">名称:
              <input name="regionName" required style="box-sizing:border-box;min-width:0;flex:1;" />
            </label>
            <label style="display:flex;align-items:center;gap:6px;">类型:
              <select name="mapType" style="min-width:0;flex:1;">${mapTypeOptions}</select>
            </label>
            <label style="display:flex;align-items:center;gap:6px;">Chunk:
              <input name="chunkWidth" type="number" min="0.000001" step="any" required value="1280" style="width:82px;" /> ×
              <input name="chunkHeight" type="number" min="0.000001" step="any" required value="720" style="width:82px;" />
            </label>
            <label style="display:flex;align-items:center;gap:6px;" title="整图文件或 tile_rNN_cNN.jpg 切图目录（1-based、两位补零）">
              背景图位置:
              <input name="backgroundImage" type="text" placeholder="assets/images/big_map_3.jpg 或 切图目录" style="box-sizing:border-box;min-width:0;flex:1;" />
            </label>
            <label style="display:flex;align-items:center;gap:6px;">尺寸:
              <input name="cols" type="number" min="1" max="100" step="1" required value="20" style="width:64px;" /> ×
              <input name="rows" type="number" min="1" max="100" step="1" required value="20" style="width:64px;" />
            </label>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;padding-top:12px;border-top:1px solid #66583f;">
            <button type="button" class="wme-cancel-new-region">取消</button>
            <button type="submit">创建</button>
          </div>
        </form>
      </div>
      <div class="wme-grid-container" style="position:relative;"></div>
      <div class="wme-logic-diff"></div>
      <div class="wme-toast" style="display:none;"></div>
    `;
  }

  _bindEvents() {
    this._el.querySelector('.wme-save').onclick = async () => {
      await this.save();
    };
    this._el.querySelector('.wme-focus-used').onclick = () => this._focusUsedArea({ smooth: true });
    this._el.querySelector('.wme-apply-size').onclick = () => this._applySize();
    this._el.querySelector('.wme-region-select').onchange = event => this._switchRegion(event.target.value);
    this._el.querySelector('.wme-add-region').onclick = () => this._addNewRegion();
    this._el.querySelector('.wme-cancel-new-region').onclick = () => this._cancelNewRegion();
    this._el.querySelector('.wme-new-region-form').onsubmit = event => this._submitNewRegion(event);
    const newRegionOverlay = this._el.querySelector('.wme-new-region-overlay');
    newRegionOverlay.onclick = event => {
      if (event.target === newRegionOverlay) this._cancelNewRegion();
    };
    newRegionOverlay.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      this._cancelNewRegion();
    };
    this._el.querySelector('.wme-region-name').oninput = event => {
      const region = this._getDraftRegion();
      if (!region) return;
      region.name = event.target.value;
      const selectedOption = this._el.querySelector('.wme-region-select')?.selectedOptions?.[0];
      if (selectedOption) selectedOption.textContent = this._regionOptionLabel(region);
    };
    this._el.querySelector('.wme-map-type').onchange = event => this._applyMapType(event.target.value);
    this._el.querySelector('.wme-background').onchange = event => {
      const region = this._getDraftRegion();
      if (!region) return;
      const next = normalizeWorldMapBackgroundPath(event.target.value);
      if (region.backgroundImage === next) {
        event.target.value = next;
        return;
      }
      region.backgroundImage = next;
      event.target.value = next;
      this._render();
      this._showToast(next ? `背景图位置: ${next}` : '已清空背景图位置');
    };
    this._el.querySelector('.wme-grid-toggle').onchange = event => {
      this._gridVisible = event.target.checked === true;
      this._syncGridVisible();
    };
    this._el.querySelector('.wme-road-layer-toggle').onchange = event => {
      this._roadLayerVisible = event.target.checked === true;
      this._syncRoadLayerControls();
      this._roadLayer?.setVisible(this._roadLayerVisible);
      if (this._roadLayerVisible) this._refreshRoadLayer();
    };
    this._el.querySelectorAll('.wme-road-mode').forEach(button => {
      button.onclick = () => {
        this._roadLayerMode = button.dataset.mode === 'delete' ? 'delete' : 'connect';
        this._syncRoadLayerControls();
        this._roadLayer?.setMode(this._roadLayerMode);
      };
    });
    this._el.querySelector('.wme-road-derive').onclick = () => {
      const added = this._deriveRoadEdges(this.region);
      if (added > 0) {
        this._commitRoadChange(`已补全 ${added} 条邻接道路`);
      } else {
        this._refreshRoadLayer();
        this._showToast('没有需要补的邻接道路', 'warn');
      }
    };
  }

  _syncRegionControls() {
    const region = this._getDraftRegion();
    if (!this._el || !region) return false;
    const values = {
      '.wme-region-select': region.id,
      '.wme-region-id': region.id,
      '.wme-region-name': region.name || '',
      '.wme-map-type': region.mapType || DEFAULT_WORLD_MAP_REGION_TYPE,
      '.wme-chunk-w': region.chunkWidth,
      '.wme-chunk-h': region.chunkHeight,
      '.wme-background': region.backgroundImage || '',
      '.wme-cols': region.cols,
      '.wme-rows': region.rows
    };
    for (const [selector, value] of Object.entries(values)) {
      const control = this._el.querySelector(selector);
      if (control) control.value = String(value ?? '');
    }
    return true;
  }

  _readStructureControls() {
    const cols = Number(this._el.querySelector('.wme-cols')?.value);
    const rows = Number(this._el.querySelector('.wme-rows')?.value);
    const chunkWidth = this._assertPositiveNumber(
      Number(this._el.querySelector('.wme-chunk-w')?.value),
      'Chunk 宽度'
    );
    const chunkHeight = this._assertPositiveNumber(
      Number(this._el.querySelector('.wme-chunk-h')?.value),
      'Chunk 高度'
    );
    this._assertGridSize(rows, cols);
    return { cols, rows, chunkWidth, chunkHeight };
  }

  _replaceDraftRegion(worldMap, region) {
    const index = worldMap.regions.findIndex(candidate => candidate?.id === region.id);
    if (index < 0) throw new Error(`无法找到 Region 草稿: ${region.id}`);
    worldMap.regions[index] = region;
    return worldMap;
  }

  _commitRegionStructure(worldMap, selectedRegionId, successMessage) {
    let worldIndex;
    try {
      worldIndex = this._buildDraftIndex(worldMap);
    } catch (error) {
      this._syncRegionControls();
      this._showToast(error?.errors?.[0]?.message || error.message, 'error');
      return { ok: false, committed: false, status: 'rejected', error };
    }
    this._commitDraftState({ draftWorldMap: worldMap, worldIndex, selectedRegionId });
    this._populateRegionSelect();
    this._syncRegionControls();
    this._render();
    if (successMessage) this._showToast(successMessage);
    return { ok: true, committed: false, status: 'draft' };
  }

  _applySize() {
    let structure;
    try {
      structure = this._readStructureControls();
    } catch (error) {
      this._syncRegionControls();
      this._showToast(error.message, 'error');
      return { ok: false, committed: false, status: 'rejected', error };
    }

    const candidateRegion = structuredClone(this.region);
    try {
      candidateRegion.grid = this._resizeRegionGrid(candidateRegion, structure.rows, structure.cols);
      Object.assign(candidateRegion, structure);
      this._normalizeGrid(candidateRegion);
    } catch (error) {
      this._syncRegionControls();
      this._showToast(error.message, 'error');
      return { ok: false, committed: false, status: 'rejected', error };
    }
    const candidateWorldMap = this._replaceDraftRegion(
      structuredClone(this.draftWorldMap),
      candidateRegion
    );
    return this._commitRegionStructure(
      candidateWorldMap,
      candidateRegion.id,
      `地图结构已更新：${candidateRegion.cols}×${candidateRegion.rows}`
    );
  }

  _resizeRegionGrid(region, nextRows, nextCols) {
    this._assertGridSize(nextRows, nextCols);
    this._assertSafeRegionShrink(region, nextRows, nextCols);
    return Array.from({ length: nextRows }, (_unused, row) => (
      Array.from({ length: nextCols }, (_empty, col) => (
        row < region.rows && col < region.cols
          ? structuredClone(region.grid[row]?.[col] ?? this._createEmptyRegionCell(region.mapType))
          : this._createEmptyRegionCell(region.mapType)
      ))
    ));
  }

  _assertSafeRegionShrink(region, nextRows, nextCols) {
    for (let row = 0; row < region.rows; row++) {
      for (let col = 0; col < region.cols; col++) {
        if (row < nextRows && col < nextCols) continue;
        const cell = region.grid[row]?.[col] ?? null;
        const sceneId = getWorldMapCellSceneId(cell, { includeReserved: true });
        const terrain = getWorldMapCellTerrain(cell);
        if (sceneId || isReservedWorldMapCell(cell) || (terrain && terrain !== 'plain')) {
          throw new RangeError(`缩容会删除有效单元 (${row}, ${col})，请先清空场景、预留标记或非 plain 地形`);
        }
      }
    }
  }

  _applyMapType(mapType) {
    if (!isWorldMapRegionType(mapType)) {
      this._syncRegionControls();
      this._showToast(`不支持的地图类型: ${mapType}`, 'error');
      return { ok: false, committed: false, status: 'rejected', code: 'invalidMapType' };
    }
    if (mapType === this.region.mapType) {
      return { ok: true, committed: false, status: 'noop' };
    }

    let candidateRegion;
    try {
      candidateRegion = this._convertRegionMapType(structuredClone(this.region), mapType);
    } catch (error) {
      this._syncRegionControls();
      this._showToast(error.message, 'error');
      return { ok: false, committed: false, status: 'rejected', error };
    }
    const candidateWorldMap = this._replaceDraftRegion(
      structuredClone(this.draftWorldMap),
      candidateRegion
    );
    return this._commitRegionStructure(
      candidateWorldMap,
      candidateRegion.id,
      `地图类型已切换为 ${mapType}`
    );
  }

  _convertRegionMapType(region, mapType) {
    if (mapType === 'terrainGrid') {
      region.grid = region.grid.map(row => row.map(cell => {
        if (cell == null) return this._terrainCell('plain');
        if (typeof cell === 'string') return this._terrainCell('plain', cell);
        if (typeof cell !== 'object' || Array.isArray(cell)) {
          throw new TypeError(`无法把非法单元转换为 terrainGrid: ${String(cell)}`);
        }
        return { ...cell, terrain: 'plain' };
      }));
    } else {
      region.grid = region.grid.map((row, rowIndex) => row.map((cell, colIndex) => {
        const terrain = getWorldMapCellTerrain(cell);
        if (terrain && terrain !== 'plain') {
          throw new RangeError(`单元 (${rowIndex}, ${colIndex}) 的地形为 ${terrain}，必须先改为 plain`);
        }
        const sceneId = getWorldMapCellSceneId(cell, { includeReserved: true });
        if (!sceneId) return null;
        if (typeof cell === 'string') return cell;
        const converted = { ...cell };
        delete converted.terrain;
        return converted;
      }));
    }
    region.mapType = mapType;
    return this._normalizeGrid(region);
  }

  _switchRegion(regionId) {
    if (!this._getDraftRegion(regionId)) {
      this._syncRegionControls();
      this._showToast(`找不到地图: ${regionId}`, 'error');
      return { ok: false, committed: false, status: 'rejected', code: 'missingRegion' };
    }
    if (regionId === this.selectedRegionId) {
      this._syncRegionControls();
      return { ok: true, committed: false, status: 'noop' };
    }
    this._selectRegionState(regionId);
    this._populateRegionSelect();
    this._syncRegionControls();
    this._render();
    return { ok: true, committed: false, status: 'selected' };
  }

  _addNewRegion() {
    const overlay = this._el.querySelector('.wme-new-region-overlay');
    const form = overlay?.querySelector('.wme-new-region-form');
    if (!overlay || !form) return false;
    const current = this.region;
    form.reset();
    form.elements.mapType.value = current?.mapType || DEFAULT_WORLD_MAP_REGION_TYPE;
    form.elements.chunkWidth.value = current?.chunkWidth || 1280;
    form.elements.chunkHeight.value = current?.chunkHeight || 720;
    form.elements.cols.value = current?.cols || 20;
    form.elements.rows.value = current?.rows || 20;
    form.elements.backgroundImage.value = current?.backgroundImage || '';
    overlay.hidden = false;
    overlay.style.display = 'flex';
    form.elements.regionId.focus({ preventScroll: true });
    return true;
  }

  _cancelNewRegion() {
    const overlay = this._el.querySelector('.wme-new-region-overlay');
    const form = overlay?.querySelector('.wme-new-region-form');
    if (!overlay || !form) return false;
    overlay.style.display = 'none';
    overlay.hidden = true;
    form.reset();
    this._el.querySelector('.wme-add-region')?.focus({ preventScroll: true });
    return true;
  }

  _submitNewRegion(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const regionId = form.elements.regionId.value.trim();
    const name = form.elements.regionName.value.trim();
    const mapType = form.elements.mapType.value;
    const cols = Number(form.elements.cols.value);
    const rows = Number(form.elements.rows.value);
    const chunkWidth = Number(form.elements.chunkWidth.value);
    const chunkHeight = Number(form.elements.chunkHeight.value);
    const backgroundImage = normalizeWorldMapBackgroundPath(form.elements.backgroundImage?.value);

    try {
      if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(regionId)) {
        throw new TypeError('Region ID 必须以字母开头，且只能包含字母、数字、点、下划线和短横线');
      }
      if (this.draftWorldMap.regions.some(region => region.id === regionId)) {
        throw new TypeError(`Region ID 已存在: ${regionId}`);
      }
      if (!name) throw new TypeError('地图名称不能为空');
      if (!isWorldMapRegionType(mapType)) throw new TypeError(`不支持的地图类型: ${mapType}`);
      this._assertGridSize(rows, cols);
      this._assertPositiveNumber(chunkWidth, 'Chunk 宽度');
      this._assertPositiveNumber(chunkHeight, 'Chunk 高度');
    } catch (error) {
      this._showToast(error.message, 'error');
      return { ok: false, committed: false, status: 'rejected', error };
    }

    const newRegion = {
      id: regionId,
      name,
      mapType,
      chunkWidth,
      chunkHeight,
      backgroundImage,
      cols,
      rows,
      grid: Array.from({ length: rows }, () => (
        Array.from({ length: cols }, () => this._createEmptyRegionCell(mapType))
      ))
    };
    const candidateWorldMap = structuredClone(this.draftWorldMap);
    candidateWorldMap.regions.push(newRegion);
    const result = this._commitRegionStructure(candidateWorldMap, regionId, `已创建地图: ${name}`);
    if (result.ok) this._cancelNewRegion();
    return result;
  }

  /** 从同一 canonical aggregate 与已加载磁盘正文建立场景显示名称投影。 */
  _rebuildSceneNameIndex() {
    let candidate = null;
    try {
      candidate = this.canonicalSession.model.getCandidate();
    } catch (error) {
      console.warn('[WorldMapEditor] 无法读取 canonical 场景名称 candidate', error);
    }

    const orderEntries = candidate?.sceneOrder?.scenes || {};
    const candidateScenes = candidate?.scenes || {};
    const projectEntries = new Map((this.project?.scenes || [])
      .filter(entry => entry?.id)
      .map(entry => [entry.id, entry]));
    this._sceneNameById = new Map(this.availableScenes.map(sceneId => {
      const names = [
        orderEntries[sceneId]?.name,
        candidateScenes[sceneId]?.name,
        this._sceneDataById.get(sceneId)?.name,
        projectEntries.get(sceneId)?.name
      ];
      const name = names.find(value => typeof value === 'string' && value.trim())?.trim() || sceneId;
      return [sceneId, name];
    }));
    return this._sceneNameById;
  }

  _sceneOptionLabel(sceneId) {
    const id = String(sceneId || '').trim();
    const name = this._sceneNameById.get(id) || id;
    if (!name || name === id || name.startsWith(id)) return name || id;
    return `${id} · ${name}`;
  }

  _terrainOptionLabel(terrain) {
    return WORLD_MAP_TERRAIN_LABELS[terrain] || terrain;
  }

  _regionOptionLabel(region) {
    return `${region.name || region.id} (${region.id})`;
  }

  _populateRegionSelect() {
    const select = this._el?.querySelector('.wme-region-select');
    if (!select) return false;
    select.innerHTML = this.draftWorldMap.regions.map(region => (
      `<option value="${this._escapeHtml(region.id)}">${this._escapeHtml(this._regionOptionLabel(region))}</option>`
    )).join('');
    select.value = this.selectedRegionId || '';
    return true;
  }

  _escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 渲染当前选中 Region；两种 mapType 共用 canonical footprint 路径。 */
  _render() {
    return this._renderMainland();
  }

  _renderMainland() {
    const gc = this._el.querySelector('.wme-grid-container');
    const region = this._getDraftRegion();
    if (!gc || !region) return;

    let draftIndex;
    try {
      draftIndex = this._buildDraftIndex(this.draftWorldMap);
    } catch (error) {
      this._showToast(error?.errors?.[0]?.message || error.message, 'error');
      return;
    }

    const generation = ++this._renderGeneration;
    const selectedRegionId = region.id;
    // 显示尺寸与游戏内 M 键大地图同源：region 格数 + chunk 尺寸（WorldMapDisplayMetrics）。
    const display = computeWorldMapDisplayMetrics(region);
    const thumbW = display.cellWidth;
    const thumbH = Math.max(1, Math.round(display.cellHeight));
    const metrics = { thumbW, thumbH, labelH: 0, cellH: thumbH };
    const terrainOptions = WORLD_MAP_TERRAINS.map(terrain => (
      `<option value="${this._escapeHtml(terrain)}">${this._escapeHtml(this._terrainOptionLabel(terrain))}</option>`
    )).join('');
    const sceneOptions = ['<option value="">（无场景 anchor）</option>']
      .concat(this.availableScenes.map(sceneId => (
        `<option value="${this._escapeHtml(sceneId)}">${this._escapeHtml(this._sceneOptionLabel(sceneId))}</option>`
      )))
      .join('');
    const minimapSize = this._calculateMinimapSize(region);

    // 格子只显示底图/缩略图，不加任何常驻文字或压条；信息改由悬停浮层显示。
    let html = `<style>.wme-grid>.wme-cell:hover{box-shadow:inset 0 0 0 2px #f6e7a8!important;}</style>`;
    html += `<div class="wme-grid" style="position:relative;display:grid;grid-template-columns:repeat(${region.cols},${thumbW}px);gap:0;width:max-content;">`;
    for (let row = 0; row < region.rows; row++) {
      for (let col = 0; col < region.cols; col++) {
        html += this._buildMainlandCellHtml({
          row,
          col,
          worldIndex: draftIndex,
          region,
          metrics
        });
      }
    }
    html += this._buildGridLinesSvg(region, thumbW, thumbH);
    html += '</div>';
    html += `<div style="margin-top:8px;color:#aaa;font-size:12px;">${this._escapeHtml(region.name || region.id)} · ${this._escapeHtml(region.mapType)} · ${region.cols}×${region.rows} 格 · 基准块 ${region.chunkWidth}×${region.chunkHeight}px · 显示 ${thumbW}×${thumbH}px/格 · 底图 ${region.backgroundImage ? this._escapeHtml(region.backgroundImage) : '无'}</div>`;
    html += `
      <div class="wme-minimap" title="点击定位，拖动选框移动主地图"
           style="position:fixed;top:60px;right:24px;width:${minimapSize.width}px;height:${minimapSize.height}px;background:rgba(20,15,10,.94);border:2px solid #8b7355;border-radius:4px;overflow:hidden;pointer-events:auto;touch-action:none;user-select:none;cursor:crosshair;z-index:10;">
        <canvas class="wme-minimap-canvas" width="${minimapSize.width}" height="${minimapSize.height}" style="width:100%;height:100%;pointer-events:none;"></canvas>
        <div class="wme-minimap-viewport" style="display:none;position:absolute;box-sizing:border-box;border:2px solid #f6e7a8;background:rgba(246,231,168,.10);box-shadow:0 0 0 1px rgba(0,0,0,.85),0 0 8px rgba(246,231,168,.75);pointer-events:none;z-index:1;"></div>
      </div>`;

    this._teardownMainlandNavigation();
    gc.innerHTML = html;
    this._draftIndex = draftIndex;
    this.worldIndex = draftIndex;
    this._mainlandMetrics = metrics;
    this._mainlandTerrainOptions = terrainOptions;
    this._mainlandSceneOptions = sceneOptions;
    this._minimapParams = { gc, thumbW, thumbH, draftIndex, generation, selectedRegionId };
    this._primeBackgroundImages(region, generation, selectedRegionId);

    const grid = gc.querySelector('.wme-grid');
    if (grid) grid.onchange = event => this._handleMainlandCellChange(event);
    gc.querySelectorAll('.wme-cell').forEach(cell => {
      const row = Number(cell.dataset.r);
      const col = Number(cell.dataset.c);
      this._renderFootprintThumbnail(cell, row, col, thumbW, thumbH, draftIndex, {
        generation,
        selectedRegionId
      });
    });

    this._bindMainlandMinimapNavigation(gc);
    this.logicEditor?.render(region, { gridEl: gc, ...metrics, gap: 0 });
    this._syncRoadLayer(grid, region, { ...metrics, gap: 0 });
    this._bindMainlandCellInfo(gc, region);
    requestAnimationFrame(() => {
      if (!this._isActiveMapRender({ generation, selectedRegionId, worldIndex: draftIndex, gc })) return;
      this._renderMainlandMinimap(gc, draftIndex);
      this._focusUsedArea();
      this._requestMainlandViewportSync();
    });
  }

  _calculateMinimapSize(region, maxEdge = 220) {
    const worldWidth = region.cols * region.chunkWidth;
    const worldHeight = region.rows * region.chunkHeight;
    if (worldWidth >= worldHeight) {
      return { width: maxEdge, height: Math.max(1, Math.round(maxEdge * worldHeight / worldWidth)) };
    }
    return { width: Math.max(1, Math.round(maxEdge * worldWidth / worldHeight)), height: maxEdge };
  }

  _isActiveMapRender({ generation, selectedRegionId, worldIndex, gc = null }) {
    return generation === this._renderGeneration
      && selectedRegionId === this.selectedRegionId
      && worldIndex === this._draftIndex
      && (!gc || gc === this._minimapParams?.gc);
  }

  _buildMainlandCellHtml({ row, col, worldIndex, region, metrics }) {
    const { thumbW, thumbH, cellH } = metrics;
    const raw = region.grid[row]?.[col] ?? null;
    const coverage = worldIndex.getCell(region.id, row, col);
    const sceneId = coverage?.sceneId || getWorldMapCellSceneId(raw, { includeReserved: true });
    const isCoverage = Boolean(sceneId && coverage && !coverage.isAnchor);
    // 只有画布：不画常驻文字/压条，相邻格无边距直接相接；覆盖格用内描边提示。
    return `
      <div class="wme-cell${isCoverage ? ' wme-footprint-coverage' : ''}" data-r="${row}" data-c="${col}"
           style="width:${thumbW}px;height:${cellH}px;position:relative;overflow:hidden;background:#111;box-shadow:${isCoverage ? 'inset 0 0 0 2px #c4a64e' : 'none'};">
        <canvas class="wme-cell-canvas" width="${thumbW}" height="${thumbH}" style="position:absolute;top:0;left:0;width:${thumbW}px;height:${thumbH}px;"></canvas>
      </div>`;
  }

  /** 单例悬停浮层：以格为锚点固定定位，显示信息与编辑控件，不随指针漂移。 */
  _bindMainlandCellInfo(gridEl, region) {
    if (!gridEl || typeof document === 'undefined') return;
    const panel = document.createElement('div');
    panel.className = 'wme-cell-info';
    panel.style.cssText = [
      'position:fixed', 'display:none', 'width:248px', 'box-sizing:border-box',
      'padding:8px 10px', 'background:rgba(20,17,12,.97)', 'border:1px solid #8b7355',
      'border-radius:6px', 'box-shadow:0 10px 28px rgba(0,0,0,.55)', 'color:#e6ecf7',
      'z-index:99999', 'pointer-events:auto'
    ].join(';');
    document.body.appendChild(panel);
    this._cellInfoEl = panel;
    this._cellInfoKey = '';
    // 锚点高亮：按网格推算出的格矩形绘制，明确标出浮层对应的是哪一格。
    const highlight = document.createElement('div');
    highlight.className = 'wme-cell-info-highlight';
    highlight.style.cssText = [
      'position:fixed', 'display:none', 'box-sizing:border-box', 'pointer-events:none',
      'border:2px solid #f6e7a8', 'box-shadow:0 0 0 1px rgba(0,0,0,.8), 0 0 10px rgba(246,231,168,.65)',
      'z-index:99998'
    ].join(';');
    document.body.appendChild(highlight);
    this._cellInfoHighlightEl = highlight;

    const hide = () => {
      if (panel.style.display === 'none') return;
      panel.style.display = 'none';
      highlight.style.display = 'none';
      this._cellInfoKey = '';
    };
    // 指针在「格 + 空隙 + 浮层」的外接矩形内都不关闭；只有离开整个区域才关。
    const inSafeRegion = (x, y) => {
      const cellRect = this._cellInfoAnchorRect;
      if (!cellRect) return false;
      const panelRect = panel.getBoundingClientRect();
      // 两个矩形的并集已完整覆盖 1px 接缝；外扩只用于吸收指针抖动，避免贴边时误关。
      const padding = 12;
      const left = Math.min(cellRect.left, panelRect.left) - padding;
      const top = Math.min(cellRect.top, panelRect.top) - padding;
      const right = Math.max(cellRect.right, panelRect.right) + padding;
      const bottom = Math.max(cellRect.bottom, panelRect.bottom) + padding;
      return x >= left && x <= right && y >= top && y <= bottom;
    };
    const onOver = event => {
      const cell = event.target?.closest?.('.wme-cell');
      if (!cell || !gridEl.contains(cell)) return;
      const row = Number(cell.dataset.r);
      const col = Number(cell.dataset.c);
      const key = `${row},${col}`;
      if (key === this._cellInfoKey && panel.style.display === 'block') return;
      this._cellInfoKey = key;
      this._fillCellInfoPanel(panel, cell, row, col, region);
    };
    const onPointerMove = event => {
      if (panel.style.display !== 'block') return;
      // 浮层内有控件获得焦点（例如展开中的下拉）时不关闭。
      if (panel.contains(document.activeElement)) return;
      if (!inSafeRegion(event.clientX, event.clientY)) hide();
    };
    const onViewportChange = () => hide();

    gridEl.addEventListener('pointerover', onOver);
    document.addEventListener('pointermove', onPointerMove, true);
    panel.onchange = event => this._handleMainlandCellChange(event);
    panel.onclick = event => event.stopPropagation();
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    this._cellInfoCleanup = () => {
      gridEl.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
      panel.remove();
      highlight.remove();
      this._cellInfoEl = null;
      this._cellInfoHighlightEl = null;
      this._cellInfoAnchorRect = null;
      this._cellInfoKey = '';
    };
  }

  /** 填充浮层内容：标题 + 该格的编辑控件（唯一副本，事件绑定与数据写入路径不变）。 */
  _fillCellInfoPanel(panel, cell, row, col, region) {
    const worldIndex = this._draftIndex;
    if (!worldIndex) return;
    const raw = region.grid[row]?.[col] ?? null;
    const coverage = worldIndex.getCell(region.id, row, col);
    const sceneId = coverage?.sceneId || getWorldMapCellSceneId(raw, { includeReserved: true });
    const isCoverage = Boolean(sceneId && coverage && !coverage.isAnchor);
    const terrain = this._cellTerrain(raw);
    const road = isWorldMapRoadCell(raw);
    const poi = getWorldMapCellPoi(raw);

    panel._cellEl = cell;
    panel.innerHTML = `
      <div style="font-size:11px;color:#8cf;font-weight:bold;margin-bottom:6px;">选中对象 · (${row}, ${col})</div>
      ${this._buildCellEditControls(row, col, region, { terrain, road, poi, sceneId, isCoverage })}
      <div style="margin-top:6px;font-size:10px;color:#7f7a6c;">移出格子/浮层即关闭</div>`;
    this._placeCellInfoPanel(panel, cell, row, col);
  }

  /** 浮层里的编辑控件（唯一副本；变更事件仍由浮层的 onchange 统一处理）。 */
  _buildCellEditControls(row, col, region, { terrain, road, poi, sceneId, isCoverage }) {
    const labelStyle = 'font-size:11px;color:#ddd;display:grid;gap:3px;';
    const selectStyle = 'font-size:11px;background:#222;color:#eee;width:100%;box-sizing:border-box;';
    const sceneOptions = this._cellSceneOptions(sceneId);
    if (isCoverage) {
      return '<div style="font-size:11px;color:#b7a778;line-height:1.5;">footprint 覆盖格<br>由 anchor 管理</div>';
    }
    if (region.mapType !== 'terrainGrid') {
      return `<label style="${labelStyle}">场景 anchor
        <select class="wme-scene-select" data-r="${row}" data-c="${col}" style="${selectStyle}">${sceneOptions}</select>
      </label>`;
    }
    const terrainOptions = (this._mainlandTerrainOptions || '')
      .replace(`value="${this._escapeHtml(terrain)}"`, `value="${this._escapeHtml(terrain)}" selected`);
    return `<label style="${labelStyle}">地形
        <select class="wme-terrain-select" data-r="${row}" data-c="${col}" style="${selectStyle}">${terrainOptions}</select>
      </label>
      <label style="font-size:11px;color:#ddd;display:flex;align-items:center;gap:6px;margin-top:5px;">道路格
        <input type="checkbox" class="wme-road-toggle" data-r="${row}" data-c="${col}"${road ? ' checked' : ''}>
      </label>
      <label style="${labelStyle};margin-top:5px;">POI 类型
        <select class="wme-poi-select" data-r="${row}" data-c="${col}" style="${selectStyle}">
          <option value=""${poi ? '' : ' selected'}>无</option>
          ${WORLD_MAP_POI_TYPES.map(type => `<option value="${type}"${poi === type ? ' selected' : ''}>${type === 'pass' ? '关隘' : '渡口'}</option>`).join('')}
        </select>
      </label>
      <label style="${labelStyle};margin-top:5px;">场景 anchor
        <select class="wme-scene-select" data-r="${row}" data-c="${col}" style="${selectStyle}">${sceneOptions}</select>
      </label>`;
  }

  /** 当前格的场景下拉（含未登记/预留场景的补选项）。 */
  _cellSceneOptions(sceneId) {
    let options = this._mainlandSceneOptions || '';
    if (sceneId && !this.availableScenes.includes(sceneId)) {
      const escapedId = this._escapeHtml(sceneId);
      const escapedLabel = this._escapeHtml(this._sceneOptionLabel(sceneId));
      options += `<option value="${escapedId}">${escapedLabel}（预留/未登记）</option>`;
    }
    return options.replace(
      `value="${this._escapeHtml(sceneId || '')}"`,
      `value="${this._escapeHtml(sceneId || '')}" selected`
    );
  }

  /** 浮层定位：优先格子右侧，空间不足移左侧，纵向夹在视口内。 */
  /**
   * 浮层定位：锚点矩形以网格为唯一基准（网格起点 + row/col × 128×72），
   * 与格子的 DOM 矩形逐项一致；同时画出该格高亮，明确浮层对应哪一格。
   */
  _placeCellInfoPanel(panel, cell, row, col) {
    const rect = this._cellDisplayRect(row, col) || cell.getBoundingClientRect();
    this._cellInfoAnchorRect = rect;
    const highlight = this._cellInfoHighlightEl;
    if (highlight) {
      highlight.style.display = 'block';
      highlight.style.left = `${Math.round(rect.left)}px`;
      highlight.style.top = `${Math.round(rect.top)}px`;
      highlight.style.width = `${Math.round(rect.width)}px`;
      highlight.style.height = `${Math.round(rect.height)}px`;
    }
    // 水平与格子重叠 1px（压住格边），保证浮层盖住该侧边框与网格线；纵向顶边对齐。
    const gap = -1;
    const margin = 8;
    panel.style.display = 'block';
    const width = panel.offsetWidth || 248;
    const height = panel.offsetHeight || 160;
    // 水平与格子重叠 1px（不做取整，确保恰好压住 1px 格边）；纵向顶边对齐该格。
    let left = rect.right + gap;
    if (left + width > window.innerWidth - margin) left = rect.left - width - gap;
    left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - width - margin));
    let top = Math.min(Math.max(margin, rect.top), Math.max(margin, window.innerHeight - height - margin));
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.round(top)}px`;
  }

  /** 按当前网格（128×72、20×20）推算某一格的屏幕矩形；网格不可用返回 null。 */
  _cellDisplayRect(row, col) {
    const grid = this._el?.querySelector('.wme-grid');
    const metrics = this._mainlandMetrics;
    if (!grid || !metrics) return null;
    const gridRect = grid.getBoundingClientRect();
    const left = gridRect.left + Number(col) * metrics.thumbW;
    const top = gridRect.top + Number(row) * metrics.cellH;
    return {
      left,
      top,
      right: left + metrics.thumbW,
      bottom: top + metrics.cellH,
      width: metrics.thumbW,
      height: metrics.cellH
    };
  }

  /** 格数据变化后同步刷新浮层（位置不变；格子可能已被替换，按坐标重新取）。 */
  _refreshCellInfoPanel(row, col) {
    const panel = this._cellInfoEl;
    if (!panel || this._cellInfoKey !== `${row},${col}`) return;
    const cell = this._el?.querySelector(`.wme-cell[data-r="${row}"][data-c="${col}"]`);
    if (!cell) return;
    this._fillCellInfoPanel(panel, cell, row, col, this.region);
  }

  _handleMainlandCellChange(event) {
    const target = event.target.closest?.('.wme-terrain-select, .wme-scene-select, .wme-road-toggle, .wme-poi-select');
    if (!target || !this._draftIndex) return;
    const row = Number(target.dataset.r);
    const col = Number(target.dataset.c);
    const previousIndex = this._draftIndex;
    const previousCoverage = previousIndex.getCell(this.region.id, row, col);
    if (previousCoverage?.sceneId && !previousCoverage.isAnchor) return;

    const previous = this.region.grid[row]?.[col] ?? null;
    const previousSceneId = getWorldMapCellSceneId(previous, { includeReserved: true });
    const terrain = target.classList.contains('wme-terrain-select')
      ? target.value
      : this._cellTerrain(previous);
    const selectedSceneId = target.classList.contains('wme-scene-select')
      ? (target.value || null)
      : previousSceneId;
    const road = target.classList.contains('wme-road-toggle')
      ? target.checked === true
      : isWorldMapRoadCell(previous);
    const poi = target.classList.contains('wme-poi-select')
      ? (target.value || null)
      : getWorldMapCellPoi(previous);
    const candidateRegion = structuredClone(this.region);

    // 同一 sceneID 允许搬移：先把旧格 anchor 清空（原地重设不清），
    // 否则 ProjectWorldIndex 的 duplicateSceneLocation 会直接拦下这次修改。
    let releasedCell = null;
    if (selectedSceneId && target.classList.contains('wme-scene-select')) {
      const anchor = typeof previousIndex.findScene === 'function'
        ? previousIndex.findScene(selectedSceneId)
        : null;
      const oldRow = anchor?.row;
      const oldCol = anchor?.col;
      if (anchor?.regionId === candidateRegion.id
        && Number.isInteger(oldRow) && Number.isInteger(oldCol)
        && (oldRow !== row || oldCol !== col)) {
        const oldCell = candidateRegion.grid[oldRow]?.[oldCol] ?? null;
        candidateRegion.grid[oldRow][oldCol] = this._buildEditedRegionCell(
          oldCell,
          candidateRegion.mapType,
          this._cellTerrain(oldCell),
          null
        );
        releasedCell = { row: oldRow, col: oldCol };
      }
    }

    try {
      candidateRegion.grid[row][col] = this._buildEditedRegionCell(
        previous,
        candidateRegion.mapType,
        terrain,
        selectedSceneId,
        { road, poi }
      );
    } catch (error) {
      this._restoreCellControl(target, previous, previousSceneId);
      this._showToast(error.message, 'error');
      return;
    }

    const candidateWorldMap = this._replaceDraftRegion(
      structuredClone(this.draftWorldMap),
      candidateRegion
    );
    let nextIndex;
    try {
      nextIndex = this._buildDraftIndex(candidateWorldMap);
    } catch (error) {
      this._restoreCellControl(target, previous, previousSceneId);
      this._showToast(error?.errors?.[0]?.message || error.message, 'error');
      return;
    }

    const affected = new Set([`${row},${col}`]);
    if (previousSceneId !== selectedSceneId) {
      this._collectMainlandFootprintKeys(previousIndex, previousSceneId, affected);
      this._collectMainlandFootprintKeys(nextIndex, selectedSceneId, affected);
    }
    if (releasedCell) {
      // 旧位置（含 footprint 覆盖格）也要重绘回「无场景」状态。
      affected.add(`${releasedCell.row},${releasedCell.col}`);
      this._collectMainlandFootprintKeys(previousIndex, selectedSceneId, affected);
    }

    let replacements;
    try {
      replacements = this._prepareMainlandCellReplacements(affected, nextIndex, candidateRegion);
    } catch (error) {
      this._restoreCellControl(target, previous, previousSceneId);
      this._showToast(`局部更新准备失败: ${error.message}`, 'error');
      return;
    }

    this._commitDraftState({
      draftWorldMap: candidateWorldMap,
      worldIndex: nextIndex,
      selectedRegionId: candidateRegion.id
    });
    this._commitMainlandCellReplacements(replacements, nextIndex);
    this._paintMainlandMinimapCells(affected, nextIndex);
    this._requestMainlandViewportSync();

    // 勾选「道路」后只给该格补正交邻接边；取消勾选不删任何既有边。
    if (target.classList.contains('wme-road-toggle')) {
      const added = road ? this._deriveRoadEdgesForCell(this.region, row, col) : 0;
      this._refreshAutoLayerFromDraft();
      this._refreshRoadLayer();
      if (added > 0) this._showToast(`已补 ${added} 条邻接连线`);
    }
    // 悬停浮层仍停在该格时，同步刷新文字与控件状态。
    this._refreshCellInfoPanel(row, col);
    if (target.classList.contains('wme-scene-select') && selectedSceneId) {
      const releasedText = releasedCell
        ? `：已清空原位置 (${releasedCell.row}, ${releasedCell.col})`
        : '';
      this._showToast(`sceneID ${selectedSceneId} 更新${releasedText}`);
    }
  }

  _buildEditedRegionCell(previous, mapType, terrain, sceneId, { road = false, poi = null } = {}) {
    if (mapType === 'sceneGrid') {
      if (!sceneId) return null;
      if (!previous || typeof previous !== 'object' || Array.isArray(previous)) return sceneId;
      const next = { ...previous, sceneId };
      delete next.terrain;
      delete next.road;
      delete next.poi;
      const metadataKeys = Object.keys(next).filter(key => key !== 'sceneId');
      return metadataKeys.length > 0 ? next : sceneId;
    }
    if (!isWorldMapTerrain(terrain)) throw new TypeError(`无效地形: ${terrain}`);
    const next = previous && typeof previous === 'object' && !Array.isArray(previous)
      ? { ...previous }
      : {};
    next.terrain = terrain;
    if (sceneId) {
      next.sceneId = sceneId;
    } else {
      delete next.sceneId;
      delete next.reserved;
    }
    if (road) next.road = true;
    else delete next.road;
    if (isWorldMapPoi(poi)) next.poi = poi;
    else delete next.poi;
    return next;
  }

  _restoreCellControl(target, previous, previousSceneId) {
    if (target.classList.contains('wme-road-toggle')) {
      target.checked = isWorldMapRoadCell(previous);
      return;
    }
    if (target.classList.contains('wme-poi-select')) {
      target.value = getWorldMapCellPoi(previous) || '';
      return;
    }
    target.value = target.classList.contains('wme-terrain-select')
      ? this._cellTerrain(previous)
      : (previousSceneId || '');
  }

  // ================ 路网图层（roadEdges / poi 显示与录入）================

  /** 每次主网格重建后重挂图层；只画不改数据，交互经 onChange 回到编辑器。 */
  _syncRoadLayer(gridEl, region, metrics = {}) {
    if (!gridEl || !region) return null;
    this._roadLayer?.destroy();
    this._roadLayer = new WorldMapRoadLayer({
      gridEl,
      onChange: change => this._handleRoadLayerChange(change)
    });
    this._roadLayer.setVisible(this._roadLayerVisible);
    this._roadLayer.setMode(this._roadLayerMode);
    this._roadLayer.render(region, { ...metrics, gap: 2 });
    this._syncRoadLayerControls();
    return this._roadLayer;
  }

  /** 格间网格线：单条 SVG path 覆盖整张主图，1px、默认显示、不拦截指针事件。 */
  _buildGridLinesSvg(region, thumbW, thumbH) {
    const width = region.cols * thumbW;
    const height = region.rows * thumbH;
    let d = '';
    for (let col = 1; col < region.cols; col += 1) {
      const x = col * thumbW + 0.5;
      d += `M${x} 0V${height}`;
    }
    for (let row = 1; row < region.rows; row += 1) {
      const y = row * thumbH + 0.5;
      d += `M0 ${y}H${width}`;
    }
    if (!d) return '';
    return `<svg class="wme-grid-lines" width="${width}" height="${height}" style="position:absolute;left:0;top:0;pointer-events:none;z-index:2;display:${this._gridVisible ? '' : 'none'};"><path d="${d}" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="1" shape-rendering="crispEdges"/></svg>`;
  }

  /** 同步网格线显隐（工具栏勾选 + SVG 叠加层），不重建格子。 */
  _syncGridVisible() {
    if (!this._el) return;
    const toggle = this._el.querySelector('.wme-grid-toggle');
    if (toggle) toggle.checked = this._gridVisible === true;
    const svg = this._el.querySelector('.wme-grid-lines');
    if (svg) svg.style.display = this._gridVisible ? '' : 'none';
  }

  _syncRoadLayerControls() {
    if (!this._el) return;
    this._syncGridVisible();
    const toggle = this._el.querySelector('.wme-road-layer-toggle');
    if (toggle) toggle.checked = this._roadLayerVisible === true;
    const actions = this._el.querySelector('.wme-road-actions');
    if (actions) actions.style.display = this._roadLayerVisible ? 'flex' : 'none';
    this._el.querySelectorAll('.wme-road-mode').forEach(button => {
      const active = button.dataset.mode === this._roadLayerMode;
      button.style.background = active ? '#6b5a33' : '';
      button.style.color = active ? '#f6e7a8' : '';
    });
  }

  _refreshRoadLayer() {
    if (!this._roadLayer || !this.region) return;
    this._roadLayer.render(this.region, { ...(this._mainlandMetrics || {}), gap: 2 });
  }

  _handleRoadLayerChange(change) {
    if (!change) return false;
    if (change.type === 'connect') return this._connectRoadCells(change.a, change.b);
    if (change.type === 'delete') return this._deleteRoadEdge(change.index);
    return false;
  }

  /** 两格正交相邻且都勾了「道路」才补边；对角不算连通。 */
  _connectRoadCells(a, b) {
    const region = this.region;
    if (!region || !Array.isArray(a) || !Array.isArray(b)) return false;
    const [rowA, colA] = a.map(Number);
    const [rowB, colB] = b.map(Number);
    if (![rowA, colA, rowB, colB].every(Number.isInteger)) return false;
    if (Math.abs(rowA - rowB) + Math.abs(colA - colB) !== 1) {
      this._showToast('只支持正交相邻格连线，对角不算连通', 'warn');
      return false;
    }
    if (!isWorldMapRoadCell(region.grid?.[rowA]?.[colA])
      || !isWorldMapRoadCell(region.grid?.[rowB]?.[colB])) {
      this._showToast('两端都必须是「道路」格才能连线', 'warn');
      return false;
    }
    const edges = this._roadEdgesOf(region);
    if (this._hasRoadEdge(edges, [rowA, colA], [rowB, colB])) {
      this._showToast('这两格之间已有道路', 'warn');
      return false;
    }
    region.roadEdges = [...edges, [[rowA, colA], [rowB, colB]]];
    this._commitRoadChange('已添加道路连线');
    return true;
  }

  _deleteRoadEdge(index) {
    const region = this.region;
    const edges = Array.isArray(region?.roadEdges) ? region.roadEdges : null;
    if (!edges || !Number.isInteger(index) || index < 0 || index >= edges.length) return false;
    const next = edges.slice();
    next.splice(index, 1);
    region.roadEdges = next;
    this._commitRoadChange('已删除道路连线');
    return true;
  }

  /** 勾选道路格后：只给该格补正交邻接边，既有边一条不动。 */
  _deriveRoadEdgesForCell(region, row, col) {
    if (!region) return 0;
    return this._appendMissingRoadEdges(region, [
      [row, col],
      [row - 1, col],
      [row + 1, col],
      [row, col - 1],
      [row, col + 1]
    ]);
  }

  /** 全图补缺：只补正交相邻两条道路格之间缺失的边；不覆盖、不删除既有边。 */
  _deriveRoadEdges(region = this.region) {
    if (!region) return 0;
    const targets = [];
    const rows = Math.floor(Number(region.rows) || 0);
    const cols = Math.floor(Number(region.cols) || 0);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) targets.push([row, col]);
    }
    return this._appendMissingRoadEdges(region, targets);
  }

  _appendMissingRoadEdges(region, cells) {
    const edges = this._roadEdgesOf(region);
    const additions = [];
    for (const [row, col] of cells) {
      if (!isWorldMapRoadCell(region.grid?.[row]?.[col])) continue;
      for (const [nextRow, nextCol] of [[row + 1, col], [row, col + 1]]) {
        if (!isWorldMapRoadCell(region.grid?.[nextRow]?.[nextCol])) continue;
        if (this._hasRoadEdge(edges, [row, col], [nextRow, nextCol])) continue;
        if (this._hasRoadEdge(additions, [row, col], [nextRow, nextCol])) continue;
        additions.push([[row, col], [nextRow, nextCol]]);
      }
    }
    if (additions.length === 0) return 0;
    region.roadEdges = [...edges, ...additions];
    return additions.length;
  }

  _roadEdgesOf(region) {
    return Array.isArray(region?.roadEdges) ? region.roadEdges.slice() : [];
  }

  _hasRoadEdge(edges, a, b) {
    return (edges || []).some(pair => {
      if (!Array.isArray(pair) || pair.length !== 2) return false;
      return (this._sameCell(pair[0], a) && this._sameCell(pair[1], b))
        || (this._sameCell(pair[0], b) && this._sameCell(pair[1], a));
    });
  }

  _sameCell(left, right) {
    return Number(left?.[0]) === Number(right?.[0])
      && Number(left?.[1]) === Number(right?.[1]);
  }

  /**
   * 路网改动后从草稿重抽自动层（与抽取器读同一份 roadEdges/poi），
   * 差异面板据此立即反映增删；再重画图层。
   */
  _refreshAutoLayerFromDraft() {
    this._autoRevision = (this._autoRevision || 0) + 1;
    try {
      this._autoLayer = extractWorldLogic(this._buildCandidateProject(this.draftWorldMap), {
        revision: this._autoRevision
      });
      this.logicEditor?.setAutoLayer(this._autoLayer);
    } catch (error) {
      this._showToast(`路网重抽失败: ${error.message}`, 'error');
    }
  }

  _commitRoadChange(message) {
    this._refreshAutoLayerFromDraft();
    this._refreshRoadLayer();
    this._showToast(message);
  }

  _collectMainlandFootprintKeys(worldIndex, sceneId, target) {
    const footprint = sceneId ? worldIndex?.getFootprint(sceneId) : null;
    if (!footprint) return target;
    for (let row = footprint.top; row < footprint.bottom; row++) {
      for (let col = footprint.left; col < footprint.right; col++) {
        target.add(`${row},${col}`);
      }
    }
    return target;
  }

  _prepareMainlandCellReplacements(affected, worldIndex, region) {
    const grid = this._el.querySelector('.wme-grid');
    if (!grid || !this._mainlandMetrics) throw new Error('mainland 网格尚未初始化');
    return [...affected]
      .map(key => key.split(',').map(Number))
      .sort(([rowA, colA], [rowB, colB]) => rowA - rowB || colA - colB)
      .map(([row, col]) => {
        const oldCell = grid.querySelector(`.wme-cell[data-r="${row}"][data-c="${col}"]`);
        if (!oldCell) throw new Error(`找不到待更新单元 (${row}, ${col})`);
        const template = document.createElement('template');
        template.innerHTML = this._buildMainlandCellHtml({
          row,
          col,
          worldIndex,
          region,
          metrics: this._mainlandMetrics
        }).trim();
        const newCell = template.content.firstElementChild;
        if (!newCell) throw new Error(`无法创建单元 (${row}, ${col})`);
        return { row, col, oldCell, newCell };
      });
  }

  _commitMainlandCellReplacements(replacements, worldIndex) {
    const { thumbW, thumbH } = this._mainlandMetrics;
    for (const replacement of replacements) replacement.oldCell.replaceWith(replacement.newCell);
    for (const { row, col, newCell } of replacements) {
      this._renderFootprintThumbnail(newCell, row, col, thumbW, thumbH, worldIndex);
    }
  }

  _paintMainlandMinimapCells(affected, worldIndex) {
    const params = this._minimapParams;
    const gc = params?.gc;
    const canvas = gc?.querySelector('.wme-minimap-canvas');
    if (!canvas || !this._isActiveMapRender({
      generation: params.generation,
      selectedRegionId: params.selectedRegionId,
      worldIndex,
      gc
    })) return;
    const ctx = canvas.getContext('2d');
    const cellW = canvas.width / this.region.cols;
    const cellH = canvas.height / this.region.rows;
    for (const key of affected) {
      const [row, col] = key.split(',').map(Number);
      const x = col * cellW;
      const y = row * cellH;
      ctx.fillStyle = this._cellBaseColor(this.region, this.region.grid[row]?.[col]);
      ctx.fillRect(x, y, cellW, cellH);
      const coverage = worldIndex.getCell(this.region.id, row, col);
      const cell = gc.querySelector(`.wme-cell[data-r="${row}"][data-c="${col}"]`);
      const thumbnail = cell?.querySelector('.wme-cell-canvas');
      if (coverage?.sceneId && thumbnail) {
        try { ctx.drawImage(thumbnail, x, y, cellW, cellH); } catch (_error) { /* 保留类型底色 */ }
      }
      ctx.strokeStyle = 'rgba(255,255,255,.16)';
      ctx.lineWidth = .5;
      ctx.strokeRect(x, y, cellW, cellH);
    }
  }

  _cellBaseColor(region, cell) {
    return region.mapType === 'sceneGrid'
      ? '#20252b'
      : this._terrainColor(this._cellTerrain(cell));
  }

  _mainlandScrollContainer() {
    return this.container.closest('#world-map-editor-page, .editor-main');
  }

  /**
   * 小地图横向仍表示地图网格，纵向则覆盖工具栏顶部到网格底部，
   * 使选框拖到最上方时能够回到“世界地图 / 保存地图”工具栏。
   */
  _mainlandNavigationRect(grid) {
    const gridRect = grid.getBoundingClientRect();
    const toolbarRect = this._el?.querySelector('.wme-toolbar')?.getBoundingClientRect();
    const top = toolbarRect && toolbarRect.height > 0
      ? Math.min(toolbarRect.top, gridRect.top)
      : gridRect.top;
    return {
      left: gridRect.left,
      right: gridRect.right,
      top,
      bottom: gridRect.bottom,
      width: gridRect.width,
      height: Math.max(0, gridRect.bottom - top)
    };
  }

  _teardownMainlandNavigation() {
    if (typeof this._cellInfoCleanup === 'function') {
      this._cellInfoCleanup();
    }
    this._cellInfoCleanup = null;
    this._roadLayer?.destroy();
    this._roadLayer = null;
    if (typeof this._mainlandNavigationCleanup === 'function') {
      this._mainlandNavigationCleanup();
    }
    this._mainlandNavigationCleanup = null;
    this._minimapParams = null;
    if (this._mainlandViewportFrameId != null) {
      cancelAnimationFrame(this._mainlandViewportFrameId);
      this._mainlandViewportFrameId = null;
    }
  }

  _bindMainlandMinimapNavigation(gc) {
    const minimap = gc.querySelector('.wme-minimap');
    const canvas = minimap?.querySelector('.wme-minimap-canvas');
    const viewport = minimap?.querySelector('.wme-minimap-viewport');
    const grid = gc.querySelector('.wme-grid');
    const scrollContainer = this._mainlandScrollContainer();
    if (!minimap || !canvas || !viewport || !grid || !scrollContainer) return false;

    let drag = null;
    const requestSync = () => this._requestMainlandViewportSync();
    const onPointerDown = event => {
      if (event.button !== 0) return;
      this._updateMainlandMinimapViewport();
      const frameRect = viewport.getBoundingClientRect();
      const inFrame = viewport.style.display !== 'none'
        && event.clientX >= frameRect.left
        && event.clientX <= frameRect.right
        && event.clientY >= frameRect.top
        && event.clientY <= frameRect.bottom;
      drag = {
        pointerId: event.pointerId,
        grabX: inFrame ? event.clientX - frameRect.left : frameRect.width / 2,
        grabY: inFrame ? event.clientY - frameRect.top : frameRect.height / 2
      };
      event.preventDefault();
      event.stopPropagation();
      minimap.style.cursor = 'grabbing';
      try { minimap.setPointerCapture?.(event.pointerId); } catch (_error) { /* pointer 已失效 */ }
      this._scrollMainlandFromMinimapPointer(event, drag);
    };
    const onPointerMove = event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.preventDefault();
      this._scrollMainlandFromMinimapPointer(event, drag);
    };
    const finishDrag = event => {
      if (!drag || (event?.pointerId != null && event.pointerId !== drag.pointerId)) return;
      const pointerId = drag.pointerId;
      drag = null;
      minimap.style.cursor = 'crosshair';
      try {
        if (minimap.hasPointerCapture?.(pointerId)) minimap.releasePointerCapture(pointerId);
      } catch (_error) { /* pointer 已自动释放 */ }
      requestSync();
    };

    scrollContainer.addEventListener('scroll', requestSync, { passive: true });
    minimap.addEventListener('pointerdown', onPointerDown);
    minimap.addEventListener('pointermove', onPointerMove);
    minimap.addEventListener('pointerup', finishDrag);
    minimap.addEventListener('pointercancel', finishDrag);
    minimap.addEventListener('lostpointercapture', finishDrag);
    window.addEventListener('resize', requestSync, { passive: true });
    const resizeObserver = typeof ResizeObserver === 'function'
      ? new ResizeObserver(requestSync)
      : null;
    resizeObserver?.observe(scrollContainer);
    resizeObserver?.observe(grid);
    const toolbar = this._el?.querySelector('.wme-toolbar');
    if (toolbar) resizeObserver?.observe(toolbar);
    resizeObserver?.observe(minimap);

    this._mainlandNavigationCleanup = () => {
      scrollContainer.removeEventListener('scroll', requestSync);
      minimap.removeEventListener('pointerdown', onPointerDown);
      minimap.removeEventListener('pointermove', onPointerMove);
      minimap.removeEventListener('pointerup', finishDrag);
      minimap.removeEventListener('pointercancel', finishDrag);
      minimap.removeEventListener('lostpointercapture', finishDrag);
      window.removeEventListener('resize', requestSync);
      resizeObserver?.disconnect();
      if (drag) {
        try {
          if (minimap.hasPointerCapture?.(drag.pointerId)) minimap.releasePointerCapture(drag.pointerId);
        } catch (_error) { /* pointer 已自动释放 */ }
        drag = null;
      }
    };
    this._updateMainlandMinimapViewport();
    return true;
  }

  _requestMainlandViewportSync() {
    if (this._mainlandViewportFrameId != null) return;
    this._mainlandViewportFrameId = requestAnimationFrame(() => {
      this._mainlandViewportFrameId = null;
      this._updateMainlandMinimapViewport();
    });
  }

  _updateMainlandMinimapViewport() {
    const gc = this._minimapParams?.gc;
    const minimap = gc?.querySelector('.wme-minimap');
    const canvas = minimap?.querySelector('.wme-minimap-canvas');
    const viewport = minimap?.querySelector('.wme-minimap-viewport');
    const grid = gc?.querySelector('.wme-grid');
    const scrollContainer = this._mainlandScrollContainer();
    if (!canvas || !viewport || !grid || !scrollContainer) return false;

    // 上部工具栏变高后，小地图跟随下移，避免压住上方控件；滚出视口时保持当前位置。
    const toolbarRect = this._el?.querySelector('.wme-toolbar')?.getBoundingClientRect();
    if (toolbarRect && toolbarRect.bottom > 0) {
      minimap.style.top = `${Math.max(60, Math.round(toolbarRect.bottom + 8))}px`;
    }

    const gridRect = grid.getBoundingClientRect();
    const navigationRect = this._mainlandNavigationRect(grid);
    const canvasRect = canvas.getBoundingClientRect();
    const scrollRect = scrollContainer.getBoundingClientRect();
    if (gridRect.width <= 0 || navigationRect.height <= 0 || canvasRect.width <= 0 || canvasRect.height <= 0) {
      viewport.style.display = 'none';
      return false;
    }
    const viewLeft = scrollRect.left + scrollContainer.clientLeft;
    const viewTop = scrollRect.top + scrollContainer.clientTop;
    const viewRight = viewLeft + scrollContainer.clientWidth;
    const viewBottom = viewTop + scrollContainer.clientHeight;
    const visibleLeft = Math.max(gridRect.left, viewLeft);
    const visibleTop = Math.max(navigationRect.top, viewTop);
    const visibleRight = Math.min(gridRect.right, viewRight);
    const visibleBottom = Math.min(navigationRect.bottom, viewBottom);
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) {
      viewport.style.display = 'none';
      return false;
    }

    viewport.style.display = 'block';
    viewport.style.left = `${((visibleLeft - gridRect.left) / gridRect.width) * canvasRect.width}px`;
    viewport.style.top = `${((visibleTop - navigationRect.top) / navigationRect.height) * canvasRect.height}px`;
    viewport.style.width = `${((visibleRight - visibleLeft) / gridRect.width) * canvasRect.width}px`;
    viewport.style.height = `${((visibleBottom - visibleTop) / navigationRect.height) * canvasRect.height}px`;
    return true;
  }

  _scrollMainlandFromMinimapPointer(event, drag) {
    const gc = this._minimapParams?.gc;
    const canvas = gc?.querySelector('.wme-minimap-canvas');
    const viewport = gc?.querySelector('.wme-minimap-viewport');
    const grid = gc?.querySelector('.wme-grid');
    const scrollContainer = this._mainlandScrollContainer();
    if (!canvas || !viewport || !grid || !scrollContainer) return false;

    const canvasRect = canvas.getBoundingClientRect();
    const frameRect = viewport.getBoundingClientRect();
    const gridRect = grid.getBoundingClientRect();
    const navigationRect = this._mainlandNavigationRect(grid);
    const scrollRect = scrollContainer.getBoundingClientRect();
    if (canvasRect.width <= 0 || canvasRect.height <= 0 || gridRect.width <= 0 || navigationRect.height <= 0) return false;

    const frameWidth = Math.min(canvasRect.width, Math.max(1, frameRect.width));
    const frameHeight = Math.min(canvasRect.height, Math.max(1, frameRect.height));
    const frameLeft = Math.max(0, Math.min(canvasRect.width - frameWidth, event.clientX - canvasRect.left - drag.grabX));
    const frameTop = Math.max(0, Math.min(canvasRect.height - frameHeight, event.clientY - canvasRect.top - drag.grabY));
    const normalizedLeft = frameLeft / canvasRect.width;
    const normalizedTop = frameTop / canvasRect.height;
    const viewLeft = scrollRect.left + scrollContainer.clientLeft;
    const viewTop = scrollRect.top + scrollContainer.clientTop;
    const gridContentLeft = scrollContainer.scrollLeft + gridRect.left - viewLeft;
    const navigationContentTop = scrollContainer.scrollTop + navigationRect.top - viewTop;
    const targetLeft = gridContentLeft + normalizedLeft * gridRect.width;
    const targetTop = navigationContentTop + normalizedTop * navigationRect.height;
    const maxLeft = Math.max(0, scrollContainer.scrollWidth - scrollContainer.clientWidth);
    const maxTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
    scrollContainer.scrollTo({
      left: Math.max(0, Math.min(maxLeft, targetLeft)),
      top: Math.max(0, Math.min(maxTop, targetTop)),
      behavior: 'auto'
    });
    this._requestMainlandViewportSync();
    return true;
  }

  /** 将滚动视口定位到所有 scene anchor/footprint coverage 的包围盒中心。 */
  _focusUsedArea({ smooth = false } = {}) {
    const scrollContainer = this.container.closest('#world-map-editor-page, .editor-main');
    if (!scrollContainer || typeof scrollContainer.scrollTo !== 'function') return false;
    const cells = [...this._el.querySelectorAll('.wme-cell')].filter(cell => {
      const row = Number(cell.dataset.r);
      const col = Number(cell.dataset.c);
      return Boolean(this._draftIndex?.getCell(this.region.id, row, col)?.sceneId);
    });
    if (cells.length === 0) return false;

    const containerRect = scrollContainer.getBoundingClientRect();
    const rects = cells.map(cell => cell.getBoundingClientRect());
    const left = Math.min(...rects.map(rect => rect.left));
    const right = Math.max(...rects.map(rect => rect.right));
    const top = Math.min(...rects.map(rect => rect.top));
    const bottom = Math.max(...rects.map(rect => rect.bottom));
    scrollContainer.scrollTo({
      left: Math.max(0, scrollContainer.scrollLeft + (left + right) / 2 - containerRect.left - scrollContainer.clientWidth / 2),
      top: Math.max(0, scrollContainer.scrollTop + (top + bottom) / 2 - containerRect.top - scrollContainer.clientHeight / 2),
      behavior: smooth ? 'smooth' : 'auto'
    });
    return true;
  }

  _terrainColor(terrain) {
    return ({
      mountain: '#554b42',
      yellowRiver: '#8c7650',
      forest: '#31523a',
      plain: '#6c6546'
    })[terrain] || '#2b2b2b';
  }

  /** 当前 Region 某格的底图来源（目录=单格小图；文件=整图按格裁剪）；未就绪返回 null。 */
  _backgroundSourceAt(region, row, col) {
    const value = normalizeWorldMapBackgroundPath(region?.backgroundImage);
    if (!value) return null;
    if (isWorldMapBackgroundFile(value)) {
      const image = this._backgroundImages.get(value);
      if (!image) return null;
      const cols = Math.max(1, region.cols);
      const rows = Math.max(1, region.rows);
      const sw = image.naturalWidth / cols;
      const sh = image.naturalHeight / rows;
      return { image, sx: col * sw, sy: row * sh, sw, sh };
    }
    const image = this._backgroundImages.get(resolveWorldMapBackgroundTilePath(value, row, col));
    if (!image) return null;
    return { image, sx: 0, sy: 0, sw: image.naturalWidth, sh: image.naturalHeight };
  }

  /**
   * 场景大地图底色的裁剪来源（缩略图用）：整图 = 按 footprint 跨格裁剪；切图目录 = 单格整张。
   * @param {{row:number,col:number,rows:number,cols:number,spanRows:number,spanCols:number}} base
   * @returns {{image:any, sx:number, sy:number, sw:number, sh:number}|null} 未就绪返回 null
   */
  _worldMapBaseSourceFor(base) {
    if (!base) return null;
    const region = this.region;
    const value = normalizeWorldMapBackgroundPath(region?.backgroundImage);
    if (!value) return null;
    if (isWorldMapBackgroundFile(value)) {
      const image = this._backgroundImages.get(value);
      if (!image) return null;
      const crop = computeWorldMapCellCropRect(
        image.naturalWidth, image.naturalHeight,
        base.rows, base.cols, base.row, base.col, base.spanRows, base.spanCols
      );
      return { image, ...crop };
    }
    const image = this._backgroundImages.get(resolveWorldMapBackgroundTilePath(value, base.row, base.col));
    if (!image) return null;
    return { image, sx: 0, sy: 0, sw: image.naturalWidth, sh: image.naturalHeight };
  }

  /** 一次性登记当前 Region 的全部底图（目录 400 张 / 整图 1 张）；加载完成后重绘格与小地图。 */
  _primeBackgroundImages(region, generation, selectedRegionId) {
    const paths = resolveWorldMapBackgroundPaths(region?.backgroundImage, region?.rows, region?.cols);
    if (paths.length === 0) return;
    // 过期渲染的回调会因 generation 不符直接返回，不会重复重绘。
    this._backgroundImages.ensure(paths, () => {
      if (generation !== this._renderGeneration || selectedRegionId !== this.selectedRegionId) return;
      this._refreshBackgroundThumbnails(generation, selectedRegionId);
    });
  }

  /** 底图就绪后重绘所有格缩略图与编辑器小地图（尺寸仍取自同一 metrics）。 */
  _refreshBackgroundThumbnails(generation, selectedRegionId) {
    const gc = this._el?.querySelector('.wme-grid-container');
    const metrics = this._mainlandMetrics;
    const worldIndex = this._draftIndex;
    if (!gc || !metrics || !worldIndex) return;
    gc.querySelectorAll('.wme-cell').forEach(cell => {
      this._renderFootprintThumbnail(
        cell,
        Number(cell.dataset.r),
        Number(cell.dataset.c),
        metrics.thumbW,
        metrics.thumbH,
        worldIndex,
        { generation, selectedRegionId }
      );
    });
    this._refreshMainlandMinimap({ generation, selectedRegionId, worldIndex });
  }

  _renderFootprintThumbnail(cell, row, col, thumbW, thumbH, worldIndex, renderContext = null) {
    const context = renderContext || {
      generation: this._renderGeneration,
      selectedRegionId: this.selectedRegionId
    };
    if (!cell?.isConnected || !this._isActiveMapRender({
      generation: context.generation,
      selectedRegionId: context.selectedRegionId,
      worldIndex
    })) return;
    const canvas = cell.querySelector('.wme-cell-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const raw = this.region.grid[row]?.[col] ?? null;
    ctx.clearRect(0, 0, thumbW, thumbH);
    const background = this._backgroundSourceAt(this.region, row, col);
    if (background) {
      ctx.drawImage(background.image, background.sx, background.sy, background.sw, background.sh, 0, 0, thumbW, thumbH);
    } else {
      ctx.fillStyle = this._cellBaseColor(this.region, raw);
      ctx.fillRect(0, 0, thumbW, thumbH);
    }
    const coverage = worldIndex.getCell(this.region.id, row, col);
    if (!coverage?.sceneId) {
      if (this.region.mapType === 'sceneGrid') {
        ctx.strokeStyle = 'rgba(255,255,255,.15)';
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(thumbW, thumbH);
        ctx.moveTo(thumbW, 0);
        ctx.lineTo(0, thumbH);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      return;
    }
    const anchor = worldIndex.findScene(coverage.sceneId);
    if (!anchor || (coverage.reserved && !coverage.isAnchor)) return;
    if (coverage.reserved) {
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(0, 0, thumbW, thumbH);
      ctx.strokeStyle = '#c9ad7a';
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(3, 3, thumbW - 6, thumbH - 6);
      ctx.setLineDash([]);
      return;
    }
    const scene = this._getSceneData(anchor.sceneId);
    if (!scene) return;
    const footprint = anchor.footprint;
    const totalW = thumbW * footprint.cols;
    const totalH = thumbH * footprint.rows;
    const offsetX = (col - anchor.col) * thumbW;
    const offsetY = (row - anchor.row) * thumbH;
    this._ensureImagesLoaded(scene, () => {
      if (!cell.isConnected || !this._isActiveMapRender({
        generation: context.generation,
        selectedRegionId: context.selectedRegionId,
        worldIndex
      })) return;
      this._renderFootprintThumbnail(cell, row, col, thumbW, thumbH, worldIndex, context);
      this._refreshMainlandMinimap(context);
    });
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, thumbW, thumbH);
    ctx.clip();
    ctx.translate(-offsetX, -offsetY);
    // 大地图派生底色：场景未显式隐藏该层时，缩略图先铺区块裁剪图（与游戏画面同源）。
    const sceneBase = scene.worldMapBase?.visible !== false
      ? {
        row: anchor.row,
        col: anchor.col,
        rows: this.region.rows,
        cols: this.region.cols,
        spanRows: Math.max(1, footprint.rows || 1),
        spanCols: Math.max(1, footprint.cols || 1)
      }
      : null;
    this._drawSceneToCanvas(ctx, scene, totalW, totalH, sceneBase);
    ctx.restore();
    if (!coverage.isAnchor) {
      ctx.fillStyle = 'rgba(196,166,78,.12)';
      ctx.fillRect(0, 0, thumbW, thumbH);
    }
  }

  _renderMainlandMinimap(gc, worldIndex) {
    const params = this._minimapParams;
    if (!params || !this._isActiveMapRender({
      generation: params.generation,
      selectedRegionId: params.selectedRegionId,
      worldIndex,
      gc
    })) return;
    const canvas = gc.querySelector('.wme-minimap-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const cellW = canvas.width / this.region.cols;
    const cellH = canvas.height / this.region.rows;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let row = 0; row < this.region.rows; row++) {
      for (let col = 0; col < this.region.cols; col++) {
        const x = col * cellW;
        const y = row * cellH;
        const background = this._backgroundSourceAt(this.region, row, col);
        if (background) {
          ctx.drawImage(background.image, background.sx, background.sy, background.sw, background.sh, x, y, cellW, cellH);
        } else {
          ctx.fillStyle = this._cellBaseColor(this.region, this.region.grid[row]?.[col]);
          ctx.fillRect(x, y, cellW, cellH);
        }
        const coverage = worldIndex.getCell(this.region.id, row, col);
        const cell = gc.querySelector(`.wme-cell[data-r="${row}"][data-c="${col}"]`);
        const thumbnail = cell?.querySelector('.wme-cell-canvas');
        if (coverage?.sceneId && thumbnail) {
          try { ctx.drawImage(thumbnail, x, y, cellW, cellH); } catch (_error) { /* 保留类型底色 */ }
        }
        ctx.strokeStyle = 'rgba(255,255,255,.16)';
        ctx.lineWidth = .5;
        ctx.strokeRect(x, y, cellW, cellH);
      }
    }
  }

  _refreshMainlandMinimap(renderContext = null) {
    const params = this._minimapParams;
    const context = renderContext || params;
    if (!params?.gc || !params?.draftIndex || !context) return;
    requestAnimationFrame(() => {
      if (!this._isActiveMapRender({
        generation: context.generation,
        selectedRegionId: context.selectedRegionId,
        worldIndex: params.draftIndex,
        gc: params.gc
      })) return;
      this._renderMainlandMinimap(params.gc, params.draftIndex);
    });
  }

  /**
   * 把场景数据绘制到 canvas（与场景编辑器完全一致的渲染）
   * @param {{row:number,col:number,rows:number,cols:number,spanRows:number,spanCols:number}|null} base
   *        大地图派生底色的格子定位（scene.worldMapBase.visible 未隐藏时先铺区块裁剪图）
   * @private
   */
  _drawSceneToCanvas(ctx, scene, thumbW, thumbH, base = null) {
    const sceneW = scene.width || this.region.chunkWidth;
    const sceneH = scene.height || this.region.chunkHeight;
    const scale = Math.min(thumbW / sceneW, thumbH / sceneH);

    ctx.clearRect(0, 0, thumbW, thumbH);

    // 背景色
    ctx.fillStyle = scene.backgroundColor || '#1a2a1a';
    ctx.fillRect(0, 0, thumbW, thumbH);

    // 大地图派生底色：铺在背景色之上、场景图层之下（区块未专门做背景时的默认观感）。
    // 此时 ctx 尚未 scale（thumb 像素空间），thumbW/H 即整个 footprint 的缩略图矩形。
    const baseSource = base ? this._worldMapBaseSourceFor(base) : null;
    if (baseSource) {
      try {
        ctx.drawImage(baseSource.image, baseSource.sx, baseSource.sy, baseSource.sw, baseSource.sh, 0, 0, thumbW, thumbH);
      } catch (_error) { /* 底图未就绪等异常静默 */ }
    }

    const atlasRegistry = new AtlasRegistry(
      this._sharedAtlases,
      Array.isArray(scene.atlases) ? scene.atlases : []
    );
    const sharedDecoSprites = this._createAtlasSliceProjection(
      atlasRegistry.getAtlas('mountain_landscape')
    );

    // 缩略图与主场景编辑器共用 AtlasRegistry；完整定义不写入场景。
    const fakeEditor = {
      sceneData: {
        ...scene,
        decoSprites: {
          ...(scene.decoSprites || {}),
          ...sharedDecoSprites
        }
      },
      viewport: { scale: 1, offsetX: 0, offsetY: 0 },
      options: { showGrid: false, showBackground: true },
      loadedImages: this._loadedImages,
      selectedObjects: [],
      activeLayerIndex: 0,
      getAvailableAtlases: () => atlasRegistry.getAll(),
      getAtlasDefinition: atlasId => atlasRegistry.getAtlas(atlasId),
      getAtlasSlice: (atlasId, sliceKey) => atlasRegistry.getSlice(atlasId, sliceKey)
    };

    if (!this._canvasRenderer) {
      this._canvasRenderer = new SceneEditorCanvas(fakeEditor);
    } else {
      this._canvasRenderer.editor = fakeEditor;
      // 清除缓存的 resolver，让它用新 editor 的 loadedImages
      this._canvasRenderer._shapeResolverObj = null;
    }
    const renderer = this._canvasRenderer;

    // 缩放到场景坐标系
    ctx.save();
    const sceneX = 0;
    const sceneY = 0;
    ctx.scale(scale, scale);
    ctx.translate(-sceneX, -sceneY);

    // 按图层顺序渲染
    if (Array.isArray(scene.layers)) {
      for (const layer of scene.layers) {
        if (layer.visible === false) continue;
        if (!Array.isArray(layer.objects)) continue;
        const lid = (layer.id || '').toLowerCase();
        if (/logic|placement/.test(lid)) continue;

        for (const obj of layer.objects) {
          if (obj.type === 'region' || obj.type === 'spawn' || obj.type === 'portal' || obj.type === 'npc' || obj.type === 'ref' || obj.type === 'anchor' || obj.type === 'roadSegment') continue;
          try {
            renderer._renderObject(ctx, obj);
          } catch (e) { /* 静默 */ }
        }
      }
    }

    ctx.restore();
  }

  /**
   * 确保场景所需的图集/图片已加载到 _loadedImages 缓存
   * @private
   */
  _ensureImagesLoaded(scene, onComplete) {
    if (!this._loadedImages) this._loadedImages = new Map();
    const toLoad = [];

    // 地形图集（terrain_atlas）
    const terrainImg = scene.terrain && scene.terrain.image;
    if (terrainImg && !this._loadedImages.has('terrain_atlas')) {
      toLoad.push({ id: 'terrain_atlas', src: terrainImg });
    }

    // 场景图集列表
    if (Array.isArray(scene.atlases)) {
      for (const atlas of scene.atlases) {
        if (atlas.id && atlas.path && !this._loadedImages.has(atlas.id)) {
          toLoad.push({ id: atlas.id, src: atlas.path });
        }
      }
    }

    // 场景内嵌图片（imageAssets）
    if (scene.imageAssets) {
      for (const [id, asset] of Object.entries(scene.imageAssets)) {
        if (!this._loadedImages.has(id)) {
          const src = typeof asset === 'string' ? asset : (asset && asset.src);
          if (src) toLoad.push({ id, src: this._resolveImagePath(src) });
        }
      }
    }

    if (toLoad.length === 0) return;

    let loaded = 0;
    for (const item of toLoad) {
      const img = new Image();
      img.onload = () => {
        this._loadedImages.set(item.id, img);
        loaded++;
        if (loaded >= toLoad.length && onComplete) onComplete();
      };
      img.onerror = () => {
        loaded++;
        if (loaded >= toLoad.length && onComplete) onComplete();
      };
      img.src = this._resolveImagePath(item.src);
    }
  }

  /**
   * 解析当前游戏 assets/ 相对路径；绝对 URL 与编辑器相对路径保持原样。
   * @private
   */
  _resolveImagePath(src) {
    const path = String(src || '').replace(/\\/g, '/');
    if (!path || /^(?:https?:|data:|blob:|\/|\.\.?\/)/.test(path)) return path;
    const basePath = this.projectPath.slice(0, this.projectPath.lastIndexOf('/') + 1);
    return path.startsWith('assets/') ? `/${basePath}${path}` : path;
  }

  _showToast(msg, type = 'success') {
    const t = this._el.querySelector('.wme-toast');
    if (!t) return;
    const backgrounds = {
      success: '#2e7d32',
      warn: '#9a6700',
      error: '#b3261e'
    };
    t.textContent = msg;
    t.dataset.type = type;
    t.style.cssText = `display:block;position:fixed;top:12px;left:50%;transform:translateX(-50%);background:${backgrounds[type] || backgrounds.success};color:#fff;padding:10px 20px;border-radius:6px;z-index:99999;box-shadow:0 6px 18px rgba(0,0,0,.45);max-width:min(560px,calc(100vw - 40px));`;
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      t.style.display = 'none';
      this._toastTimer = null;
    }, 2500);
  }

  _isCompleteSceneData(scene, sceneId) {
    return scene?.id === sceneId
      && Array.isArray(scene.layers)
      && scene.imageAssets !== null
      && typeof scene.imageAssets === 'object'
      && !Array.isArray(scene.imageAssets);
  }

  /**
   * 磁盘场景优先；仅在磁盘读取失败时使用完整的 localStorage 场景缓存。
   * @private
   */
  _getSceneData(sceneId) {
    const diskScene = this._sceneDataById.get(sceneId);
    if (this._isCompleteSceneData(diskScene, sceneId)) return diskScene;
    try {
      const raw = localStorage.getItem('yijian18-engine_editor_data_scenes_' + this.gameId);
      if (!raw) return null;
      const scenes = JSON.parse(raw);
      if (!Array.isArray(scenes)) return null;
      const cachedScene = scenes.find(scene => scene?.id === sceneId);
      return this._isCompleteSceneData(cachedScene, sceneId) ? cachedScene : null;
    } catch (error) {
      return null;
    }
  }
}


export default WorldMapEditor;
