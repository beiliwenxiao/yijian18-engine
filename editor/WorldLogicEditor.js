/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-10
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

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
import {
  WORLD_MAP_DISPLAY_CELL_HEIGHT,
  WORLD_MAP_DISPLAY_CELL_WIDTH
} from '../src/core/world/WorldMapDisplayMetrics.js';
import { WorldLogicDocument } from './WorldLogicDocument.js';
import { createGridLogicViewTransform } from './WorldLogicViewTransform.js';

/**
 * WorldLogicEditor - 世界逻辑路径编辑器（模块 4 · 4B）
 *
 * 本文件只保留 DOM 渲染与交互（三视图外壳、工具栏、属性/校验面板、差异面板、SVG 画布）；
 * 数据操作（节点/边 CRUD、校验、求路、自动层差异采纳）全部委托给无 DOM 的 WorldLogicDocument。
 *
 * 边界（改动前先读 spec §5.1）：
 * 1. 通行色与边线颜色**只读** `WorldRouteLayer` 的派生投影（buildCellOverlay / buildEdgeLines），
 *    本文件不得出现第二套阵营/关隘/封路判断。
 * 2. 数据结构预留 `source: 'auto'|'manual'` 与 `autoRevision`：原样保留、不参与判定、
 *    不在保存时裁剪（自动抽取方案拍板后，重抽只覆盖 auto 层）。
 */

/** 三视图：表现视图 / 逻辑视图 / 叠加只读（spec §4.3）。 */
export const WORLD_LOGIC_VIEW_MODES = Object.freeze(['presentation', 'logic', 'overlay']);

export const WORLD_LOGIC_VIEW_LABELS = Object.freeze({
  presentation: '表现视图',
  logic: '逻辑视图',
  overlay: '叠加只读'
});

/** 通行色（表现层常量；判定结果只来自 WorldRouteLayer 快照）。 */
export const WORLD_ROUTE_STATUS_STYLES = Object.freeze({
  [ROUTE_STATUS.PASSABLE]: { color: '#4caf50', dash: '' },
  [ROUTE_STATUS.HOSTILE]: { color: '#e74c3c', dash: '6 4' },
  [ROUTE_STATUS.CLOSED]: { color: '#f39c12', dash: '6 4' },
  [ROUTE_STATUS.TERRAIN]: { color: '#555b63', dash: '' },
  [ROUTE_STATUS.INVALID]: { color: '#b06bd6', dash: '2 3' },
  [ROUTE_STATUS.NO_ROUTE]: { color: '#8a8f98', dash: '' }
});

const NODE_KIND_LABELS = Object.freeze({
  city: '城池',
  pass: '关隘',
  bridge: '桥',
  ferry: '渡口',
  junction: '岔路',
  camp: '营寨',
  granary: '粮仓',
  field: '粮田'
});

const NODE_KIND_COLORS = Object.freeze({
  city: '#f6e7a8',
  pass: '#e67e22',
  bridge: '#69b7ff',
  ferry: '#4fd1c5',
  junction: '#c8c8c8',
  camp: '#a3d977',
  granary: '#e8c46a',
  field: '#7fd98a'
});

/** 路面类型标签（map-scene-mapping-design.md §5-③）。 */
const ROAD_TYPE_LABELS = Object.freeze({
  stone: '石头路',
  dirt: '荒路',
  mud: '泥路',
  mountain: '山间小路'
});

const VALIDATION_MESSAGES = Object.freeze({
  logicMissing: '逻辑数据缺失',
  nodesEmpty: '节点为空',
  nodeIdRequired: '节点缺少 id',
  duplicateNodeId: '节点 id 重复',
  unknownNodeKind: '未知节点类别',
  nodePositionInvalid: '节点坐标非法',
  nodeCellInvalid: '节点 cell 非法',
  tollOnNonPass: '非关隘配置了税率',
  unknownFaction: '归属阵营未登记',
  edgeIdRequired: '边缺少 id',
  duplicateEdgeId: '边 id 重复',
  edgeFromUnknown: '边起点不存在',
  edgeToUnknown: '边终点不存在',
  edgeSelfLoop: '边起终点相同',
  unknownEdgeMode: '未知边形态',
  edgeCostInvalid: '边权重必须为正数',
  crossingNodeUnknown: '过河节点不存在',
  crossingNodeInvalid: '过河节点类别不可过关',
  factionIdsInvalid: '阵营白名单必须是数组',
  unknownRouteSource: '来源标记未知',
  invalidAutoRevision: 'autoRevision 非法'
});

const SVG_NS = 'http://www.w3.org/2000/svg';

function toNumberOrNull(value) {
  if (value === '' || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class WorldLogicEditor {
  /**
   * @param {Object} [options]
   * @param {HTMLElement|null} [options.toolbarHost] - 工具栏挂点（WorldMapEditor 工具栏内）
   * @param {HTMLElement|null} [options.panelHost] - 属性/校验面板挂点（画布下方）
   * @param {HTMLElement|null} [options.diffHost] - 差异面板挂点（画布下方独立块）
   * @param {Object|null} [options.logic] - game.project.json 的 worldLogic 草稿（人工层，唯一事实源）
   * @param {Object|null} [options.autoLayer] - 自动层（{nodes,edges,revision}，不参与判定）
   * @param {Function|null} [options.autoLayerProvider] - () => autoLayer|null（重抽入口，抽取器接入后提供）
   * @param {Function|null} [options.sceneResolver] - node => sceneId|null（跳到场景改对象）
   * @param {Function|null} [options.openScene] - sceneId => void（打开场景编辑器）
   * @param {string[]} [options.factions] - 可选阵营
   * @param {string|null} [options.moverFactionId] - 预览用行军方
   * @param {Function|null} [options.getDay] - () => number（编辑器缺省 1）
   * @param {Function|null} [options.onChange] - 草稿变更回调
   * @param {boolean} [options.readOnly] - 只读叠加模式（大地图页）：去掉编辑控件，只保留视图/通行状态/路线预览
   * @param {Function|null} [options.openLogicEditor] - 只读模式「打开据点与路径编辑器」入口
   */
  constructor({
    toolbarHost = null,
    panelHost = null,
    diffHost = null,
    logic = null,
    autoLayer = null,
    autoLayerProvider = null,
    sceneResolver = null,
    openScene = null,
    factions = [],
    moverFactionId = null,
    getDay = null,
    onChange = null,
    readOnly = false,
    openLogicEditor = null
  } = {}) {
    this.toolbarHost = toolbarHost;
    this.panelHost = panelHost;
    this.diffHost = diffHost;
    this.openScene = typeof openScene === 'function' ? openScene : null;
    this.openLogicEditor = typeof openLogicEditor === 'function' ? openLogicEditor : null;
    this.readOnly = readOnly === true;
    this.onChange = typeof onChange === 'function' ? onChange : null;

    this.document = new WorldLogicDocument({
      logic,
      autoLayer,
      autoLayerProvider,
      factions,
      moverFactionId,
      getDay,
      sceneResolver,
      onChange: (logicRef, change) => this._handleDocumentChange(logicRef, change)
    });

    this.diffOpen = false;
    this.viewMode = 'presentation';
    this.selected = { type: null, id: null };
    this.routeResult = null;
    this.region = null;
    this.metrics = null;
    this._viewTransform = null;

    this._svg = null;
    this._drag = null;
    this._addMode = null;
    this._edgeFrom = null;

    this._renderToolbar();
    this._renderPanel();
    this._bindDiffHost();
    this._renderDiff();
  }

  /** 数据层（WorldRouteLayer 唯一通行判定来源）。 */
  get layer() {
    return this.document.getLayer();
  }

  // ================ 公共 API ================

  /** 替换草稿（WorldMapEditor 加载/保存后调用）；保留 source/autoRevision 等全部字段。 */
  setLogic(logic, { factions = null, moverFactionId = undefined } = {}) {
    this.document.setLogic(logic, { factions, moverFactionId });
    this.selected = { type: null, id: null };
    this.routeResult = null;
    this._renderToolbar();
    this._renderPanel();
    this._renderDiff();
    this._draw();
    return this;
  }

  getLogic() {
    // 存档只写人工层：autoLayer 是独立内存数据，永不并入这里。
    return this.document.getLogic();
  }

  isDirty() {
    return this.document.isDirty();
  }

  getLayer() {
    return this.document.getLayer();
  }

  getViewMode() {
    return this.viewMode;
  }

  // ================ 差异面板（auto vs manual）================

  /** 设置自动层（null=未接入抽取器）；重设会清空本次忽略/保留标记。 */
  setAutoLayer(autoLayer) {
    this.document.setAutoLayer(autoLayer);
    this._renderToolbar();
    this._renderDiff();
    return this;
  }

  /** 重抽自动层：只重建 auto，人工层原样不动；返回新增/消失条目摘要。 */
  rebuildAutoLayer() {
    const summary = this.document.rebuildAutoLayer();
    if (!summary) {
      this._renderDiff();
      return null;
    }
    this.diffOpen = true;
    this._renderToolbar();
    this._renderDiff();
    return summary;
  }

  getDiff() {
    return this.document.getDiff();
  }

  toggleDiff(open = !this.diffOpen) {
    this.diffOpen = open === true;
    this._renderToolbar();
    this._renderDiff();
    return this.diffOpen;
  }

  /** 采纳单条差异（写人工层）。返回 {ok, code?}。 */
  adoptDiffEntry(key) {
    const result = this.document.adoptDiffEntry(key);
    if (!result.ok) {
      this._renderDiff();
      return result;
    }
    return result;
  }

  /** 保留人工：不改数据，本次对比不再列出该条。 */
  keepManualDiff(key) {
    if (!this.document.keepManualDiff(key)) return false;
    this._renderToolbar();
    this._renderDiff();
    return true;
  }

  /** 忽略此差异：本次对比不再列出（重抽/重开清空）。 */
  ignoreDiff(key) {
    if (!this.document.ignoreDiff(key)) return false;
    this._renderToolbar();
    this._renderDiff();
    return true;
  }

  /** 单类「全部采纳」——只处理该类别，绝不跨类。 */
  adoptAllDiff(category) {
    return this.document.adoptAllDiff(category);
  }

  /** 跳到场景里改对象：返回 sceneId（找不到返回 null）。 */
  jumpToScene(key) {
    const sceneId = this.document.resolveDiffSceneId(key);
    if (!sceneId) {
      if (this.document.findDiffEntry(key)) this._renderDiff();
      return null;
    }
    if (this.openScene) this.openScene(sceneId);
    return sceneId;
  }

  /** 三视图切换（只影响交互与压暗，不影响数据）。 */
  setViewMode(mode) {
    if (!WORLD_LOGIC_VIEW_MODES.includes(mode)) return false;
    this.viewMode = mode;
    this._renderToolbar();
    this._applyViewMode();
    return true;
  }

  setMoverFaction(factionId) {
    this.document.setMoverFaction(factionId);
    this.routeResult = null;
    this._draw();
    this._renderToolbar();
    this._renderPanel();
  }

  /** 绑定画面 region 与像素度量，绘制只读通行投影 + 节点/边。 */
  render(region, metrics = {}) {
    this.region = region || null;
    const labelH = Number(metrics.labelH);
    const gap = Number(metrics.gap);
    this.metrics = {
      gridEl: metrics.gridEl || null,
      thumbW: Number(metrics.thumbW) || WORLD_MAP_DISPLAY_CELL_WIDTH,
      thumbH: Number(metrics.thumbH) || WORLD_MAP_DISPLAY_CELL_HEIGHT,
      labelH: Number.isFinite(labelH) ? labelH : 20,
      gap: Number.isFinite(gap) ? gap : 2
    };
    this._viewTransform = createGridLogicViewTransform({ region: this.region, metrics: this.metrics });
    this._draw();
    this._renderPanel();
  }

  selectNode(nodeId) {
    if (!this.layer.getNode(nodeId)) return false;
    this.selected = { type: 'node', id: String(nodeId) };
    this._draw();
    this._renderPanel();
    return true;
  }

  selectEdge(edgeId) {
    if (!this.layer.getEdge(edgeId)) return false;
    this.selected = { type: 'edge', id: String(edgeId) };
    this._draw();
    this._renderPanel();
    return true;
  }

  /** 拖拽/数值输入统一走这里：写 nodes[].position（清掉过期 cell 吸附）。 */
  moveNode(nodeId, position) {
    return this.document.moveNode(nodeId, position);
  }

  /** 改已有节点（name/kind/ownerFactionId/level/tollRate/ref）。 */
  updateNode(nodeId, patch = {}) {
    return this.document.updateNode(nodeId, patch);
  }

  /** 改已有边（mode/cost/bidirectional/supply）；写 cost 时删除 weight 别名，null 值删除字段保持单源。 */
  updateEdge(edgeId, patch = {}) {
    return this.document.updateEdge(edgeId, patch);
  }

  /** 改边通行条件（白名单/过河节点/封路日/地形阻隔）；统一收敛到 edge.conditions。 */
  updateEdgeConditions(edgeId, patch = {}) {
    return this.document.updateEdgeConditions(edgeId, patch);
  }

  // ================ 新建与删除（粮道三期编辑器）================

  /**
   * 新建节点：id 冲突拒绝；kind 必须在 ROUTE_NODE_KINDS；坐标非法拒绝。
   * 画布「+ 节点」模式点击落点自动派生 id/name。
   */
  addNode(spec = {}) {
    return this.document.addNode(spec);
  }

  /** 删除节点：级联清理关联边，返回删除摘要。 */
  removeNode(nodeId) {
    return this.document.removeNode(nodeId);
  }

  /**
   * 连线（点选两节点）：权重缺省按两端大地图坐标距离取整；
   * supply=true 标记粮道段（道路的语义子集，供粮道判定/表现层消费）。
   */
  addEdge(spec = {}) {
    return this.document.addEdge(spec);
  }

  /** 删除边。 */
  removeEdge(edgeId) {
    return this.document.removeEdge(edgeId);
  }

  /** 选中目标节点后做一次只读求路；失败时给出 spec 约定的错误码。 */
  previewRoute(fromId, toId) {
    this.routeResult = this.document.previewRoute(fromId, toId);
    this._draw();
    this._renderPanel();
    return this.routeResult;
  }

  clearRoutePreview() {
    this.routeResult = null;
    this._draw();
    this._renderPanel();
  }

  /** 结构校验（编辑器保存前与 M4Content 测试共用同一实现）。 */
  validate() {
    return this.document.validate();
  }

  destroy() {
    this._teardownDrag();
    if (this._svg?.parentNode) this._svg.parentNode.removeChild(this._svg);
    if (this.toolbarHost) this.toolbarHost.innerHTML = '';
    if (this.panelHost) this.panelHost.innerHTML = '';
    if (this.diffHost) this.diffHost.innerHTML = '';
    this._svg = null;
    this._bound = false;
  }

  // ================ 内部：文档变更回流 ================

  /** WorldLogicDocument 写入后的统一回流：选区清理 + 重绘 + 外部 onChange。 */
  _handleDocumentChange(logic, change = null) {
    if (change?.type === 'node:added') {
      this.selected = { type: 'node', id: String(change.nodeId) };
    } else if (change?.type === 'edge:added') {
      this.selected = { type: 'edge', id: String(change.edgeId) };
    } else if (change?.type === 'node:removed' || change?.type === 'edge:removed') {
      this.selected = { type: null, id: null };
    }
    if (this.selected.type === 'node' && !this.layer.getNode(this.selected.id)) {
      this.selected = { type: null, id: null };
    }
    if (this.selected.type === 'edge' && !this.layer.getEdge(this.selected.id)) {
      this.selected = { type: null, id: null };
    }
    this._draw();
    this._renderToolbar();
    this._renderPanel();
    this._renderValidation();
    this._renderDiff();
    if (this.onChange) this.onChange(logic);
  }

  _bindDiffHost() {
    if (this.readOnly || !this.diffHost || this._diffBound) return;
    this._diffBound = true;
    this.diffHost.addEventListener('click', event => {
      const button = event.target?.closest?.('[data-diff-action]');
      if (!button) return;
      event.preventDefault();
      const key = button.getAttribute('data-diff-key') || '';
      const action = button.getAttribute('data-diff-action') || '';
      if (action === 'toggle') this.toggleDiff();
      else if (action === 'rebuild') this.rebuildAutoLayer();
      else if (action === 'adopt') this.adoptDiffEntry(key);
      else if (action === 'keep') this.keepManualDiff(key);
      else if (action === 'ignore') this.ignoreDiff(key);
      else if (action === 'scene') this.jumpToScene(key);
      else if (action === 'adoptAll') this.adoptAllDiff(key);
      else if (action === 'close') this.toggleDiff(false);
    });
  }

  _diffButton(action, key, label, { disabled = false, title = '' } = {}) {
    return `<button type="button" data-diff-action="${action}" data-diff-key="${escapeHtml(key)}"`
      + ` title="${escapeHtml(title)}"${disabled ? ' disabled' : ''}`
      + ' style="background:#1b2a3a;color:#cfe4f7;border:1px solid #35506b;border-radius:4px;'
      + 'padding:2px 7px;font-size:11px;cursor:pointer">'
      + `${escapeHtml(label)}</button>`;
  }

  _renderDiff() {
    const host = this.diffHost;
    if (!host || this.readOnly) return;
    if (!this.diffOpen) {
      host.innerHTML = '';
      return;
    }
    const diff = this.document.getDiff();
    const autoLayer = this.document.getAutoLayer();
    const diffMessage = this.document.getDiffMessage();
    const lastRebuildSummary = this.document.getLastRebuildSummary();
    const hasProvider = this.document.hasAutoLayerProvider();
    const counts = diff?.counts || { autoOnly: 0, manualOnly: 0, changed: 0 };
    const total = diff?.total || 0;
    const parts = [];
    parts.push('<div style="margin-top:8px;border:1px solid #2c4055;border-radius:6px;'
      + 'background:#101b27;color:#c9dcee;font-size:12px">');
    parts.push('<div style="display:flex;align-items:center;gap:8px;padding:6px 10px;'
      + 'border-bottom:1px solid #24364a">');
    parts.push('<strong style="color:#e8f3ff">自动层 / 人工修正层 差异</strong>');
    parts.push(`<span style="color:#8fb0cc">共 ${total} 条</span>`);
    if (autoLayer) {
      parts.push(`<span style="color:#7f97ad">自动层 revision ${Number(autoLayer.revision) || 0}</span>`);
    }
    parts.push('<span style="flex:1"></span>');
    parts.push(this._diffButton('rebuild', '', '重抽自动层', {
      disabled: !hasProvider,
      title: hasProvider ? '只重建自动层，人工层不动' : '未注入自动层抽取器'
    }));
    parts.push(this._diffButton('close', '', '收起'));
    parts.push('</div>');

    if (!autoLayer) {
      parts.push('<div style="padding:10px;color:#94a9bd">自动层尚未注入（抽取器下一批接入）。'
        + '差异面板只读取自动层，不会改动人工层。</div>');
      parts.push('</div>');
      host.innerHTML = parts.join('');
      return;
    }

    if (lastRebuildSummary) {
      const summary = lastRebuildSummary;
      const list = (items) => (items.length === 0 ? '无'
        : `${items.length} 条（${items.slice(0, 5).join('、')}${items.length > 5 ? '…' : ''}）`);
      parts.push('<div style="padding:6px 10px;border-bottom:1px solid #24364a;color:#9fc4e2">'
        + `本次重抽：新增 ${list(summary.added)} / 消失 ${list(summary.removed)} / 变化 ${list(summary.changed)}`
        + '（人工层未改动）</div>');
    }
    if (diffMessage) {
      parts.push(`<div style="padding:6px 10px;border-bottom:1px solid #24364a;color:#ffd18a">`
        + `${escapeHtml(diffMessage)}</div>`);
    }
    if (total === 0) {
      parts.push('<div style="padding:10px;color:#8fd6a4">自动层与人工层一致，无待处理差异。</div>');
    }

    for (const category of DIFF_CATEGORIES) {
      const entries = diff?.categories[category] || [];
      parts.push('<div style="border-top:1px solid #24364a">');
      parts.push('<div style="display:flex;align-items:center;gap:8px;padding:6px 10px;'
        + 'background:#14212f">');
      parts.push(`<strong style="color:#dcecfa">${escapeHtml(DIFF_CATEGORY_LABELS[category])}</strong>`);
      parts.push(`<span style="color:#8fb0cc">${counts[category]}</span>`);
      parts.push('<span style="flex:1"></span>');
      parts.push(this._diffButton('adoptAll', category, '全部采纳（仅此类）', {
        disabled: entries.length === 0
      }));
      parts.push('</div>');
      if (entries.length === 0) {
        parts.push('<div style="padding:8px 10px;color:#6f869b">无</div>');
      }
      for (const entry of entries) {
        parts.push('<div style="padding:6px 10px;border-top:1px solid #1d2c3c">');
        parts.push('<div style="display:flex;align-items:center;gap:8px">');
        parts.push(`<strong style="color:#e3effb">${escapeHtml(entry.label || entry.id)}</strong>`);
        parts.push(`<code style="color:#7fa6c8">${escapeHtml(entry.id)}</code>`);
        parts.push(`<span style="color:#7f97ad">${entry.target === 'node' ? '节点' : '边'}</span>`);
        parts.push('<span style="flex:1"></span>');
        parts.push(this._diffButton('adopt', entry.key,
          category === 'manualOnly' ? '采纳（删除）' : '采纳自动'));
        parts.push(this._diffButton('keep', entry.key, '保留人工', {
          disabled: category === 'autoOnly'
        }));
        parts.push(this._diffButton('ignore', entry.key, '忽略'));
        parts.push(this._diffButton('scene', entry.key, '去场景改'));
        parts.push('</div>');
        parts.push('<div style="display:grid;grid-template-columns:120px 1fr 1fr;gap:2px 8px;'
          + 'margin-top:4px;font-size:11px;color:#9fb3c8">');
        parts.push('<span style="color:#7f97ad">字段</span><span>自动值</span><span>人工值</span>');
        for (const field of entry.fields) {
          const autoValue = field.autoValue === null || field.autoValue === undefined ? '—' : field.autoValue;
          const manualValue = field.manualValue === null || field.manualValue === undefined ? '—' : field.manualValue;
          parts.push(`<span style="color:#8aa7c0">${escapeHtml(field.name)}</span>`);
          parts.push(`<span>${escapeHtml(String(autoValue))}</span>`);
          parts.push(`<span>${escapeHtml(String(manualValue))}</span>`);
        }
        parts.push('</div>');
        parts.push('</div>');
      }
      parts.push('</div>');
    }

    parts.push('</div>');
    host.innerHTML = parts.join('');
  }

  // ================ 内部：DOM ================

  _renderToolbar() {
    if (!this.toolbarHost) return;
    const faction = this.layer.moverFactionId || '';
    const options = ['<option value="">未指定</option>'].concat(
      this.document.factions.map(id => `<option value="${escapeHtml(id)}"${id === faction ? ' selected' : ''}>${escapeHtml(id)}</option>`)
    ).join('');
    const views = WORLD_LOGIC_VIEW_MODES.map(mode => (
      `<button type="button" class="wle-view" data-view="${mode}"${mode === this.viewMode ? ' data-active="1"' : ''}>${WORLD_LOGIC_VIEW_LABELS[mode]}</button>`
    )).join('');
    if (this.readOnly) {
      this.toolbarHost.innerHTML = `
        <span class="wle-toolbar" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;color:#d9c28d;">
          <strong>逻辑路径（只读）</strong>
          <span class="wle-views">${views}</span>
          <label>行军方 <select class="wle-mover" style="max-width:150px;">${options}</select></label>
          <span class="wle-counts" style="color:#9c927c;">节点 ${this.document.logic.nodes.length} / 边 ${this.document.logic.edges.length}</span>
          <span style="color:#9c927c;font-size:12px;">编辑请前往「据点与路径」编辑器</span>
          ${this.openLogicEditor ? '<button type="button" class="wle-open-full" style="background:#2e7d32;border:1px solid #4CAF50;border-radius:4px;padding:2px 8px;color:#fff;cursor:pointer;">打开据点与路径编辑器 ↗</button>' : ''}
        </span>`;
      this._bindToolbar();
      return;
    }
    const diffCount = this.document.getAutoLayer() ? (this.document.getDiff()?.total || 0) : '—';
    const kindSelectOptions = ROUTE_NODE_KINDS.map(kind => (
      `<option value="${kind}">${NODE_KIND_LABELS[kind] || kind}</option>`
    )).join('');
    this.toolbarHost.innerHTML = `
      <span class="wle-toolbar" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;color:#d9c28d;">
        <strong>逻辑路径</strong>
        <span class="wle-views">${views}</span>
        <button type="button" class="wle-diff-toggle" data-open="${this.diffOpen ? '1' : '0'}">差异面板（${diffCount}）</button>
        <label>行军方 <select class="wle-mover" style="max-width:150px;">${options}</select></label>
        <span style="color:#3a3f4b;">|</span>
        <button type="button" class="wle-add-node"${this._addMode === 'node' ? ' data-active="1"' : ''} title="点击后在画布空白处落一个新节点">+ 节点</button>
        <button type="button" class="wle-add-edge"${this._addMode === 'edge' ? ' data-active="1"' : ''} title="点击后依次点两个节点连线">+ 连线</button>
        <select class="wle-add-kind" style="max-width:90px;" title="新建节点的类别">${kindSelectOptions}</select>
        ${this.selected.type ? `<button type="button" class="wle-delete" style="color:#e74c3c;">删除${this.selected.type === 'node' ? '节点' : '边'}</button>` : ''}
        <span class="wle-counts" style="color:#9c927c;">节点 ${this.document.logic.nodes.length} / 边 ${this.document.logic.edges.length}</span>
        <span class="wle-dirty" style="color:#f39c12;">${this.document.isDirty() ? '未保存' : ''}</span>
      </span>`;
    this._bindToolbar();
  }

  _bindToolbar() {
    if (!this.toolbarHost) return;
    this.toolbarHost.querySelectorAll('.wle-view').forEach(button => {
      button.onclick = () => this.setViewMode(button.dataset.view);
    });
    const moverSelect = this.toolbarHost.querySelector('.wle-mover');
    if (moverSelect) moverSelect.onchange = () => this.setMoverFaction(moverSelect.value);
    if (this.readOnly) {
      const openButton = this.toolbarHost.querySelector('.wle-open-full');
      if (openButton) openButton.onclick = () => this.openLogicEditor?.();
      return;
    }
    const diffToggle = this.toolbarHost.querySelector('.wle-diff-toggle');
    if (diffToggle) diffToggle.onclick = () => this.toggleDiff();
    const mover = this.toolbarHost.querySelector('.wle-mover');
    if (mover) mover.onchange = () => this.setMoverFaction(mover.value);
    const addNodeButton = this.toolbarHost.querySelector('.wle-add-node');
    if (addNodeButton) {
      addNodeButton.onclick = () => {
        this._addMode = this._addMode === 'node' ? null : 'node';
        this._edgeFrom = null;
        if (this._addMode && this.viewMode === 'presentation') this.setViewMode('logic');
        this._renderToolbar();
      };
    }
    const addEdgeButton = this.toolbarHost.querySelector('.wle-add-edge');
    if (addEdgeButton) {
      addEdgeButton.onclick = () => {
        this._addMode = this._addMode === 'edge' ? null : 'edge';
        this._edgeFrom = null;
        if (this._addMode && this.viewMode === 'presentation') this.setViewMode('logic');
        this._renderToolbar();
      };
    }
    const deleteButton = this.toolbarHost.querySelector('.wle-delete');
    if (deleteButton) {
      deleteButton.onclick = () => {
        if (this.selected.type === 'node') {
          const node = this.layer.getNode(this.selected.id);
          if (!node) return;
          const linked = (this.document.logic.edges || [])
            .filter(edge => String(edge.from) === String(node.id) || String(edge.to) === String(node.id)).length;
          const confirmText = linked > 0
            ? `确定删除节点「${node.name || node.id}」？将级联删除 ${linked} 条关联边。`
            : `确定删除节点「${node.name || node.id}」？`;
          if (!window.confirm(confirmText)) return;
          this.removeNode(node.id);
          return;
        }
        if (this.selected.type === 'edge') {
          if (!window.confirm('确定删除该边？')) return;
          this.removeEdge(this.selected.id);
        }
      };
    }
  }

  _renderPanel() {
    if (!this.panelHost) return;
    const logic = this.document.logic;
    if (this.readOnly) {
      const nodeOptions = ['<option value="">选择节点</option>'].concat(
        logic.nodes.map(node => (
          `<option value="${escapeHtml(node.id)}">${escapeHtml(node.name || node.id)}</option>`
        ))
      ).join('');
      this.panelHost.innerHTML = `
        <div class="wle-panel" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;padding:8px;border:1px solid #2a3a5e;border-radius:4px;margin-top:8px;">
          <div class="wle-route" style="min-width:300px;flex:1;">
            <div style="color:#d9c28d;margin-bottom:6px;">路线预览（只读求路）</div>
            <select class="wle-route-from">${nodeOptions}</select>
            <span style="color:#9c927c;"> → </span>
            <select class="wle-route-to">${nodeOptions}</select>
            <button type="button" class="wle-route-run">预览</button>
            <button type="button" class="wle-route-clear">清除</button>
            <div class="wle-route-result" style="margin-top:6px;font-size:12px;">${this._routeResultHtml()}</div>
            <div class="wle-legend" style="margin-top:8px;font-size:12px;color:#9c927c;display:flex;gap:10px;flex-wrap:wrap;">
              ${this._legendHtml()}
            </div>
          </div>
          <div class="wle-validation" style="min-width:260px;flex:1;"></div>
        </div>`;
      this._bindPanel();
      this._renderValidation();
      return;
    }
    if (!logic.nodes.length && !logic.edges.length) {
      this.panelHost.innerHTML = '<div class="wle-panel" style="padding:8px;border:1px solid #2a3a5e;border-radius:4px;color:#9c927c;">'
        + '当前工程没有 worldLogic。点击上方「+ 节点」并在画布空白处落点即可从零建图（粮道三期编辑器）。</div>';
      this._renderValidation();
      return;
    }
    const nodeOptions = ['<option value="">选择节点</option>'].concat(
      logic.nodes.map(node => (
        `<option value="${escapeHtml(node.id)}"${this.selected.type === 'node' && this.selected.id === node.id ? ' selected' : ''}>${escapeHtml(node.name || node.id)}</option>`
      ))
    ).join('');
    this.panelHost.innerHTML = `
      <div class="wle-panel" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;padding:8px;border:1px solid #2a3a5e;border-radius:4px;margin-top:8px;">
        <div class="wle-props" style="min-width:280px;flex:1;">
          <div style="color:#d9c28d;margin-bottom:6px;">选中节点：${this._selectionLabel()}</div>
          <div class="wle-fields">${this._buildFieldsHtml()}</div>
          <div style="margin-top:6px;color:#9c927c;font-size:12px;">节点下拉：<select class="wle-node-pick">${nodeOptions}</select></div>
        </div>
        <div class="wle-route" style="min-width:300px;flex:1;">
          <div style="color:#d9c28d;margin-bottom:6px;">路线预览（只读求路）</div>
          <select class="wle-route-from">${nodeOptions}</select>
          <span style="color:#9c927c;"> → </span>
          <select class="wle-route-to">${nodeOptions}</select>
          <button type="button" class="wle-route-run">预览</button>
          <button type="button" class="wle-route-clear">清除</button>
          <div class="wle-route-result" style="margin-top:6px;font-size:12px;">${this._routeResultHtml()}</div>
          <div class="wle-legend" style="margin-top:8px;font-size:12px;color:#9c927c;display:flex;gap:10px;flex-wrap:wrap;">
            ${this._legendHtml()}
          </div>
        </div>
        <div class="wle-validation" style="min-width:260px;flex:1;"></div>
      </div>`;
    this._bindPanel();
    this._renderValidation();
  }

  _bindPanel() {
    const panel = this.panelHost?.querySelector('.wle-panel');
    if (!panel) return;
    panel.onchange = event => this._handlePanelChange(event.target);
    const pick = panel.querySelector('.wle-node-pick');
    if (pick) {
      pick.value = this.selected.type === 'node' ? this.selected.id : '';
      pick.onchange = () => { if (pick.value) this.selectNode(pick.value); };
    }
    const from = panel.querySelector('.wle-route-from');
    const to = panel.querySelector('.wle-route-to');
    if (from && this.routeResult) from.value = this.routeResult.from || '';
    if (to && this.routeResult) to.value = this.routeResult.to || '';
    const run = panel.querySelector('.wle-route-run');
    if (run) run.onclick = () => this.previewRoute(from?.value, to?.value);
    const clear = panel.querySelector('.wle-route-clear');
    if (clear) clear.onclick = () => this.clearRoutePreview();
  }

  _selectionLabel() {
    if (this.selected.type === 'node') {
      const node = this.layer.getNode(this.selected.id);
      return `<span style="color:#69b7ff;">节点</span> ${escapeHtml(node?.name || '')} <code>${escapeHtml(this.selected.id)}</code>`;
    }
    if (this.selected.type === 'edge') {
      return `<span style="color:#e67e22;">边</span> <code>${escapeHtml(this.selected.id)}</code>`;
    }
    return '<span style="color:#9c927c;">未选中（点节点或边线）</span>';
  }

  _buildFieldsHtml() {
    if (this.selected.type === 'node') return this._buildNodeFields();
    if (this.selected.type === 'edge') return this._buildEdgeFields();
    return '<div style="color:#9c927c;font-size:12px;">点选节点/边后在此修改已有属性。</div>';
  }

  _buildNodeFields() {
    const node = this.layer.getNode(this.selected.id);
    if (!node) return '';
    const source = resolveRouteSource(node.source);
    const factionOptions = ['<option value="">中立</option>'].concat(
      this.document.factions.map(id => `<option value="${escapeHtml(id)}"${node.ownerFactionId === id ? ' selected' : ''}>${escapeHtml(id)}</option>`)
    ).join('');
    const kindOptions = ROUTE_NODE_KINDS.map(kind => (
      `<option value="${kind}"${node.kind === kind ? ' selected' : ''}>${NODE_KIND_LABELS[kind] || kind}</option>`
    )).join('');
    const position = node.position || {};
    return `
      <div class="wle-row">id <code>${escapeHtml(node.id)}</code>
        <span style="color:${source === 'auto' ? '#69b7ff' : '#9c927c'};">[${source}${node.autoRevision != null ? ` r${escapeHtml(node.autoRevision)}` : ''}]</span>
      </div>
      <div class="wle-row">名称 <input type="text" data-scope="node" data-prop="name" value="${escapeHtml(node.name || '')}" /></div>
      <div class="wle-row">类别 <select data-scope="node" data-prop="kind">${kindOptions}</select></div>
      <div class="wle-row">坐标
        <input type="number" step="any" data-scope="node" data-prop="x" value="${escapeHtml(position.x ?? '')}" style="width:90px;" />
        <input type="number" step="any" data-scope="node" data-prop="y" value="${escapeHtml(position.y ?? '')}" style="width:90px;" />
      </div>
      <div class="wle-row">归属 <select data-scope="node" data-prop="ownerFactionId">${factionOptions}</select></div>
      <div class="wle-row">规模 <input type="number" step="1" data-scope="node" data-prop="level" value="${escapeHtml(node.level ?? '')}" style="width:70px;" /></div>
      ${node.kind === 'pass' ? `<div class="wle-row">关税税率 <input type="number" step="any" data-scope="node" data-prop="tollRate" value="${escapeHtml(node.tollRate ?? '')}" style="width:90px;" /></div>` : ''}
      <div class="wle-row">锚点场景 <input type="text" data-scope="node" data-prop="anchorSceneId" value="${escapeHtml(node.ref?.sceneId ?? '')}" placeholder="如 S09" style="width:110px;" /></div>
      <div class="wle-row">锚点ID <input type="text" data-scope="node" data-prop="anchorId" value="${escapeHtml(node.ref?.anchorId ?? '')}" placeholder="场景锚点 anchorId" style="width:150px;" /></div>
      <div class="wle-row"><small style="color:#8ea4c9;">场景锚点引用（ref={sceneId, anchorId}）：保存时按锚点位置对账节点坐标；旧 ref.id 状态绑定不受影响。</small></div>`;
  }

  _buildEdgeFields() {
    const edge = this.layer.getEdge(this.selected.id);
    if (!edge) return '';
    const conditions = resolveEdgeConditions(edge);
    const source = resolveRouteSource(edge.source);
    const modeOptions = ROUTE_EDGE_MODES.map(mode => (
      `<option value="${mode}"${edge.mode === mode ? ' selected' : ''}>${mode}</option>`
    )).join('');
    const crossingNodes = [...this.layer.nodes.values()].filter(node => ROUTE_CROSSING_KINDS.includes(node.kind));
    const crossingOptions = ['<option value="">（无关隘/桥渡）</option>'].concat(
      crossingNodes.map(node => (
        `<option value="${escapeHtml(node.id)}"${String(conditions.crossingNodeId || '') === String(node.id) ? ' selected' : ''}>${escapeHtml(node.name || node.id)}</option>`
      ))
    ).join('');
    const factionIds = Array.isArray(conditions.factionIds) ? conditions.factionIds.join(',') : '';
    const roadTypeOptions = ['<option value="">（默认）</option>'].concat(
      ROUTE_ROAD_TYPES.map(roadType => `<option value="${roadType}"${edge.roadType === roadType ? ' selected' : ''}>${ROAD_TYPE_LABELS[roadType]}</option>`)
    ).join('');
    const march = resolveEdgeMarch(edge);
    return `
      <div class="wle-row">id <code>${escapeHtml(edge.id)}</code>
        <span style="color:${source === 'auto' ? '#69b7ff' : '#9c927c'};">[${source}${edge.autoRevision != null ? ` r${escapeHtml(edge.autoRevision)}` : ''}]</span>
      </div>
      <div class="wle-row">${escapeHtml(edge.from)} → ${escapeHtml(edge.to)}</div>
      <div class="wle-row">形态 <select data-scope="edge" data-prop="mode">${modeOptions}</select></div>
      <div class="wle-row">权重 <input type="number" step="any" data-scope="edge" data-prop="cost" value="${escapeHtml(resolveEdgeCost(edge))}" style="width:90px;" /></div>
      <div class="wle-row">路面 <select data-scope="edge" data-prop="roadType">${roadTypeOptions}</select></div>
      <div class="wle-row">粮耗系数 <input type="number" step="any" min="0" data-scope="edge" data-prop="marchFoodScale" value="${escapeHtml(edge.march?.foodScale ?? '')}" placeholder="按路面默认 ${march.foodScale}" style="width:80px;" /></div>
      <div class="wle-row">伤亡风险 <input type="number" step="any" min="0" max="1" data-scope="edge" data-prop="marchCasualtyRisk" value="${escapeHtml(edge.march?.casualtyRisk ?? '')}" placeholder="按路面默认 ${march.casualtyRisk}" style="width:80px;" /></div>
      <div class="wle-row"><label><input type="checkbox" data-scope="edge" data-prop="bidirectional"${edge.bidirectional === false ? '' : ' checked'} /> 双向可走</label></div>
      <div class="wle-row"><label><input type="checkbox" data-scope="edge" data-prop="supply"${edge.supply === true ? ' checked' : ''} /> 粮道（道路的运粮段，供粮道判定/表现消费）</label></div>
      <div class="wle-row">过河/过关 <select data-scope="conditions" data-prop="crossingNodeId">${crossingOptions}</select></div>
      <div class="wle-row">阵营白名单 <input type="text" data-scope="conditions" data-prop="factionIds" value="${escapeHtml(factionIds)}" placeholder="逗号分隔，空=全通" style="width:180px;" /></div>
      <div class="wle-row">封路至日 <input type="number" step="1" data-scope="conditions" data-prop="blockedUntilDay" value="${escapeHtml(conditions.blockedUntilDay ?? '')}" style="width:80px;" /></div>
      <div class="wle-row"><label><input type="checkbox" data-scope="conditions" data-prop="terrainBlocked"${conditions.terrainBlocked === true ? ' checked' : ''} /> 地形永久阻隔</label></div>`;
  }

  _handlePanelChange(target) {
    if (!target?.dataset) return;
    const scope = target.dataset.scope;
    const prop = target.dataset.prop;
    if (!scope || !prop) return;
    const isCheckbox = target.type === 'checkbox';
    const raw = isCheckbox ? target.checked : target.value;

    if (scope === 'node' && this.selected.type === 'node') {
      if (prop === 'x' || prop === 'y') {
        const node = this.layer.getNode(this.selected.id);
        const next = { ...(node?.position || {}), [prop]: toNumberOrNull(raw) };
        if (Number.isFinite(next.x) && Number.isFinite(next.y)) this.moveNode(this.selected.id, next);
        return;
      }
      const value = target.type === 'number' ? toNumberOrNull(raw) : raw;
      this.updateNode(this.selected.id, { [prop]: value });
      return;
    }
    if (scope === 'edge' && this.selected.type === 'edge') {
      if (prop === 'bidirectional') {
        this.updateEdge(this.selected.id, { bidirectional: raw !== false });
        return;
      }
      if (prop === 'supply') {
        // 粮道标记：勾选写 supply:true，取消删除字段（道路的语义子集）
        this.updateEdge(this.selected.id, { supply: raw === true ? true : null });
        return;
      }
      if (prop === 'marchFoodScale' || prop === 'marchCasualtyRisk') {
        // 行军参数（§5-③）：空 = 按路面类型默认（删除覆盖字段）；收敛进 edge.march
        const edge = this.layer.getEdge(this.selected.id);
        const march = { ...(edge?.march || {}) };
        const key = prop === 'marchFoodScale' ? 'foodScale' : 'casualtyRisk';
        const value = toNumberOrNull(raw);
        if (value == null) delete march[key];
        else march[key] = value;
        this.updateEdge(this.selected.id, {
          march: Object.keys(march).length > 0 ? march : null
        });
        return;
      }
      this.updateEdge(this.selected.id, {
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
      this.updateEdgeConditions(this.selected.id, { [prop]: value });
    }
  }

  _routeResultHtml() {
    const result = this.routeResult;
    if (!result) return '<span style="color:#9c927c;">选择起终点后预览；不可达会给出原因码。</span>';
    if (!result.ok) {
      return `<span style="color:#e74c3c;">[${escapeHtml(result.code)}] ${escapeHtml(result.message)}</span>`;
    }
    const cost = Number.isFinite(result.cost) ? result.cost.toFixed(1) : '-';
    return `<span style="color:#4caf50;">可走：${result.nodeIds.length} 节点 / 总权重 ${cost}</span>`;
  }

  _legendHtml() {
    return [
      [ROUTE_STATUS.PASSABLE, '可走'],
      [ROUTE_STATUS.HOSTILE, '敌情挡'],
      [ROUTE_STATUS.CLOSED, '剧情封闭'],
      [ROUTE_STATUS.TERRAIN, '地形挡'],
      [ROUTE_STATUS.NO_ROUTE, '无路']
    ].map(([status, label]) => {
      const style = WORLD_ROUTE_STATUS_STYLES[status];
      return `<span><i style="display:inline-block;width:10px;height:10px;background:${style.color};margin-right:4px;"></i>${label}</span>`;
    }).join('');
  }

  _renderValidation() {
    const host = this.panelHost?.querySelector('.wle-validation');
    if (!host) return;
    const result = this.validate();
    const items = []
      .concat(result.errors.map(item => ({ ...item, level: 'error' })))
      .concat(result.warnings.map(item => ({ ...item, level: 'warn' })));
    if (items.length === 0) {
      host.innerHTML = '<div style="color:#d9c28d;margin-bottom:6px;">校验</div><div style="color:#4caf50;font-size:12px;">结构校验通过</div>';
      return;
    }
    host.innerHTML = `<div style="color:#d9c28d;margin-bottom:6px;">校验（${result.errors.length} 错 / ${result.warnings.length} 警）</div>`
      + items.slice(0, 10).map(item => (
        `<div style="font-size:12px;color:${item.level === 'error' ? '#e74c3c' : '#f39c12'};">`
        + `${escapeHtml(item.id || '')} ${escapeHtml(VALIDATION_MESSAGES[item.code] || item.message)}</div>`
      )).join('');
  }

  // ================ 内部：画布投影（只读快照） ================

  _applyViewMode() {
    const grid = this.metrics?.gridEl;
    if (grid) {
      grid.style.filter = this.viewMode === 'logic' ? 'grayscale(.5) brightness(.55)' : '';
      grid.style.opacity = this.viewMode === 'logic' ? '0.85' : '';
    }
    if (this._svg) {
      this._svg.style.display = this.viewMode === 'presentation' ? 'none' : 'block';
      this._svg.style.pointerEvents = !this.readOnly && this.viewMode === 'logic' ? 'auto' : 'none';
    }
  }

  _ensureSvg() {
    const grid = this.metrics?.gridEl;
    if (!grid) return null;
    if (this._svg && this._svg.parentNode === grid) return this._svg;
    if (this._svg?.parentNode) this._svg.parentNode.removeChild(this._svg);
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'wle-overlay');
    svg.style.cssText = 'position:absolute;left:0;top:0;z-index:5;overflow:visible;';
    grid.appendChild(svg);
    this._svg = svg;
    this._bindSvg(svg);
    return svg;
  }

  _draw() {
    const svg = this._ensureSvg();
    if (!svg || !this.region || !this.metrics) {
      this._applyViewMode();
      return;
    }
    const region = this.region;
    const { thumbW, thumbH, labelH, gap } = this.metrics;
    const cellH = thumbH + labelH + gap;
    const cols = Math.max(0, Math.floor(Number(region.cols) || 0));
    const rows = Math.max(0, Math.floor(Number(region.rows) || 0));
    const width = Math.max(0, cols * (thumbW + gap) - gap);
    const height = Math.max(0, rows * cellH - gap);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.style.width = `${width}px`;
    svg.style.height = `${height}px`;

    const parts = [];
    const preview = this.layer.buildPreview({
      rows,
      cols,
      chunkWidth: region.chunkWidth,
      chunkHeight: region.chunkHeight,
      bounds: { left: 0, top: 0 }
    });
    parts.push('<g class="wle-cells">');
    for (const cell of preview.overlay) {
      if (cell.status === ROUTE_STATUS.NO_ROUTE) continue;
      const style = WORLD_ROUTE_STATUS_STYLES[cell.status] || WORLD_ROUTE_STATUS_STYLES.noRoute;
      parts.push(`<rect x="${cell.col * (thumbW + gap)}" y="${cell.row * cellH}" width="${thumbW}" height="${thumbH}" fill="${style.color}" fill-opacity="0.18" />`);
    }
    parts.push('</g>');

    parts.push('<g class="wle-edges">');
    for (const line of preview.edges) {
      const from = this._worldToPixel(line.fromPosition);
      const to = this._worldToPixel(line.toPosition);
      if (!from || !to) continue;
      // 可通行时按路面类型示意着色（现实地图式）；异常状态保留警示色
      const roadColor = line.status === ROUTE_STATUS.PASSABLE && line.roadType
        ? ROAD_TYPE_LINE_COLORS[line.roadType] || null
        : null;
      const style = roadColor
        ? { color: roadColor, dash: null }
        : (WORLD_ROUTE_STATUS_STYLES[line.status] || WORLD_ROUTE_STATUS_STYLES.invalid);
      const selected = this.selected.type === 'edge' && this.selected.id === line.edgeId;
      const dash = style.dash ? ` stroke-dasharray="${style.dash}"` : '';
      parts.push(`<line class="wle-edge" data-edge-id="${escapeHtml(line.edgeId)}" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" stroke="${style.color}" stroke-width="${selected ? 6 : 3}"${dash} />`);
      parts.push(`<line class="wle-edge-hit" data-edge-id="${escapeHtml(line.edgeId)}" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" stroke="transparent" stroke-width="14" />`);
    }
    parts.push('</g>');

    if (this.routeResult?.ok && this.routeResult.nodeIds?.length > 1) {
      const points = this.routeResult.nodeIds
        .map(nodeId => this._worldToPixel(this.layer.getNode(nodeId)?.position))
        .filter(Boolean)
        .map(point => `${point.x},${point.y}`)
        .join(' ');
      parts.push(`<polyline class="wle-route-line" points="${points}" fill="none" stroke="#f6e7a8" stroke-width="3" stroke-dasharray="8 5" />`);
    }

    parts.push('<g class="wle-nodes">');
    const snapshot = this.layer.getSnapshot();
    for (const node of this.layer.nodes.values()) {
      const point = this._worldToPixel(node.position);
      if (!point) continue;
      const selected = this.selected.type === 'node' && this.selected.id === String(node.id);
      const color = NODE_KIND_COLORS[node.kind] || '#ffffff';
      const status = snapshot.nodes[String(node.id)]?.status;
      const ring = status === ROUTE_STATUS.HOSTILE ? '#e74c3c' : (selected ? '#f6e7a8' : '#0a0a1e');
      parts.push(`<g class="wle-node" data-node-id="${escapeHtml(node.id)}" style="cursor:grab;">`
        + `<circle cx="${point.x}" cy="${point.y}" r="8" fill="${color}" stroke="${ring}" stroke-width="${selected ? 3 : 2}" />`
        + `<text x="${point.x}" y="${point.y - 12}" fill="#e6ecf7" font-size="12" text-anchor="middle">${escapeHtml(node.name || node.id)}</text>`
        + '</g>');
    }
    parts.push('</g>');

    svg.innerHTML = parts.join('');
    this._applyViewMode();
    this._bindSvg(svg);
  }

  _worldToPixel(position) {
    if (!this.region || !this.metrics) return null;
    const transform = this._viewTransform
      || createGridLogicViewTransform({ region: this.region, metrics: this.metrics });
    return transform.worldToPixel(position);
  }

  _bindSvg(svg) {
    if (this.readOnly) return;
    svg.onclick = event => {
      const rect = svg.getBoundingClientRect();
      const pixel = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const nodeTarget = event.target.closest?.('[data-node-id]');
      if (nodeTarget) {
        const nodeId = nodeTarget.dataset.nodeId;
        // 连线模式：依次点两个节点成边；第一个节点高亮由 selected 复用
        if (this._addMode === 'edge') {
          if (!this._edgeFrom) {
            this._edgeFrom = String(nodeId);
            this.selected = { type: 'node', id: String(nodeId) };
            this._draw();
            this._renderPanel();
            return;
          }
          const result = this.addEdge({ fromId: this._edgeFrom, toId: nodeId });
          this._edgeFrom = null;
          if (!result.ok) {
            window.alert(`连线失败：${VALIDATION_MESSAGES[result.code] || result.code}`);
            return;
          }
          this._addMode = null;
          this._renderToolbar();
          return;
        }
        event.stopPropagation();
        this.selectNode(nodeId);
        return;
      }
      const edgeTarget = event.target.closest?.('[data-edge-id]');
      if (edgeTarget && this._addMode !== 'node') {
        event.stopPropagation();
        this.selectEdge(edgeTarget.dataset.edgeId);
        return;
      }
      // 节点添加模式：空白处点击落点（落点落在已有节点上时由上面的 nodeTarget 分支接管）
      if (this._addMode === 'node') {
        const world = this._pixelToWorld(pixel.x, pixel.y);
        if (!world) {
          window.alert('落点超出地图范围，请在地图格子内点击。');
          return;
        }
        const kind = this.toolbarHost?.querySelector('.wle-add-kind')?.value || 'junction';
        const existing = (this.document.logic.nodes || []).filter(node => node.kind === kind).length;
        const label = NODE_KIND_LABELS[kind] || kind;
        const result = this.addNode({
          id: `node.${kind}.${existing + 1}`,
          kind,
          name: `${label}${existing + 1}`,
          position: world
        });
        if (!result.ok) {
          window.alert(`新建节点失败：${VALIDATION_MESSAGES[result.code] || result.code}`);
          return;
        }
        this._addMode = null;
        this._renderToolbar();
      }
    };
    svg.onmousedown = event => {
      if (this._addMode) return; // 添加模式下不启动节点拖拽
      const nodeTarget = event.target.closest?.('[data-node-id]');
      if (!nodeTarget) return;
      const node = this.layer.getNode(nodeTarget.dataset.nodeId);
      if (!node) return;
      event.preventDefault?.();
      this.selectNode(node.id);
      this._drag = {
        nodeId: String(node.id),
        startX: event.clientX,
        startY: event.clientY,
        origin: { ...(node.position || { x: 0, y: 0 }) }
      };
      this._bindDrag();
    };
  }

  /** 画布像素 → 世界坐标（_worldToPixel 的逆；落在格子标签/间隙内返回 null）。 */
  _pixelToWorld(pixelX, pixelY) {
    if (!this.region || !this.metrics) return null;
    const transform = this._viewTransform
      || createGridLogicViewTransform({ region: this.region, metrics: this.metrics });
    return transform.pixelToWorld(pixelX, pixelY);
  }

  _bindDrag() {
    if (this._dragBound) return;
    this._dragBound = true;
    this._onDragMove = event => {
      const drag = this._drag;
      if (!drag || !this.region || !this.metrics) return;
      const { chunkWidth, chunkHeight } = this.region;
      const { thumbW, thumbH } = this.metrics;
      const dx = (event.clientX - drag.startX) * (Number(chunkWidth) / thumbW);
      const dy = (event.clientY - drag.startY) * (Number(chunkHeight) / thumbH);
      this.moveNode(drag.nodeId, { x: drag.origin.x + dx, y: drag.origin.y + dy });
    };
    this._onDragEnd = () => {
      this._drag = null;
    };
    document.addEventListener('mousemove', this._onDragMove);
    document.addEventListener('mouseup', this._onDragEnd);
  }

  _teardownDrag() {
    if (this._onDragMove) document.removeEventListener('mousemove', this._onDragMove);
    if (this._onDragEnd) document.removeEventListener('mouseup', this._onDragEnd);
    this._dragBound = false;
    this._onDragMove = null;
    this._onDragEnd = null;
    this._drag = null;
  }

}

export default WorldLogicEditor;
