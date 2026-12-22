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
 * WorldLogicDocument - 世界逻辑路径层的无 DOM 文档/控制器。
 *
 * 负责 worldLogic 人工层的全部数据操作：节点/边 CRUD、校验、只读求路、
 * 自动层（auto）与人工层（manual）的差异采纳；不依赖 DOM、canvas 或渲染。
 * 编辑器（WorldLogicEditor 与独立据点与路径编辑器）只读 getLogic() 或快照字段，
 * 所有写入必须经这里，保证唯一事实源与通行判定口径（WorldRouteLayer）不被绕过。
 */

import {
  ROUTE_NODE_KINDS,
  ROUTE_ROAD_TYPES,
  WorldRouteLayer,
  resolveEdgeConditions,
  validateWorldLogic
} from '../src/core/world/WorldRouteLayer.js';
import {
  DIFF_CATEGORIES,
  adoptAllOfCategory,
  adoptAuto,
  buildDiff
} from '../src/core/world/WorldLogicDiff.js';

const clone = value => {
  if (value == null) return null;
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
};

function normalizeLogic(logic) {
  const next = clone(logic) || {};
  if (!Array.isArray(next.nodes)) next.nodes = [];
  if (!Array.isArray(next.edges)) next.edges = [];
  return next;
}

/** 不可达错误码 → 玩家/策划可读提示。 */
export const ROUTE_ERROR_MESSAGES = Object.freeze({
  noPath: '不可达：图中没有连通路线',
  unknownNode: '不可达：节点不存在',
  passBlocked: '不可达：关隘/桥渡被敌方控制或阵营禁行',
  blockedByDay: '不可达：剧情封路尚未解封',
  terrainBlocked: '不可达：地形永久阻隔',
  hostileBlocked: '不可达：阵营禁行'
});

/** worldLogic 中可经分区编辑器修改的非节点/边/全局路顶层键。 */
export const WORLD_LOGIC_SECTION_KEYS = Object.freeze([
  'combat',
  'tariff',
  'trace',
  'siege',
  'raid'
]);

export class WorldLogicDocument {
  /**
   * @param {Object} [options]
   * @param {Object|null} [options.logic] - worldLogic 草稿（人工层，唯一事实源）
   * @param {Object|null} [options.autoLayer] - 自动层（不参与判定）
   * @param {Function|null} [options.autoLayerProvider] - () => autoLayer|null（重抽入口）
   * @param {string[]} [options.factions] - 可选阵营
   * @param {string|null} [options.moverFactionId] - 预览用行军方
   * @param {Function|null} [options.getDay] - () => number（编辑器缺省 1）
   * @param {Function|null} [options.sceneResolver] - node => sceneId|null
   * @param {Function|null} [options.onChange] - (logic, change) => void 草稿变更回调
   */
  constructor({
    logic = null,
    autoLayer = null,
    autoLayerProvider = null,
    factions = [],
    moverFactionId = null,
    getDay = null,
    sceneResolver = null,
    onChange = null
  } = {}) {
    this.factions = Array.isArray(factions) ? factions.slice() : [];
    this._getDay = typeof getDay === 'function' ? getDay : () => 1;
    this.autoLayerProvider = typeof autoLayerProvider === 'function' ? autoLayerProvider : null;
    this.sceneResolver = typeof sceneResolver === 'function' ? sceneResolver : null;
    this.onChange = typeof onChange === 'function' ? onChange : null;

    this.logic = normalizeLogic(logic);
    this.autoLayer = autoLayer || null;
    this.diff = null;
    this.diffIgnores = new Set();
    this.diffResolved = new Set();
    this.diffMessage = '';
    this.lastRebuildSummary = null;
    this.layer = null;

    this._dirty = false;

    this._rebuildLayer(moverFactionId);
    this._rebuildDiff();
  }

  // ================ 文档状态 ================

  /** 替换草稿；保留 source/autoRevision 等全部字段。 */
  setLogic(logic, { factions = null, moverFactionId = undefined } = {}) {
    this.logic = normalizeLogic(logic);
    if (Array.isArray(factions)) this.factions = factions.slice();
    this._dirty = false;
    this._rebuildLayer(moverFactionId);
    this._rebuildDiff();
    return this;
  }

  /** 返回可安全修改的克隆；存档只写人工层，autoLayer 永不并入。 */
  getLogic() {
    return clone(this.logic);
  }

  isDirty() {
    return this._dirty;
  }

  /** 撤销/重做恢复历史快照后同步脏标记（不触发数据变更）。 */
  markDirty() {
    this._dirty = true;
    return this;
  }

  getLayer() {
    return this.layer;
  }

  getDiff() {
    return this.diff;
  }

  getAutoLayer() {
    return this.autoLayer;
  }

  getDiffMessage() {
    return this.diffMessage;
  }

  getLastRebuildSummary() {
    return this.lastRebuildSummary;
  }

  hasAutoLayerProvider() {
    return Boolean(this.autoLayerProvider);
  }

  // ================ 节点 / 边 CRUD ================

  getNode(nodeId) {
    return this.layer.getNode(nodeId);
  }

  getEdge(edgeId) {
    return this.layer.getEdge(edgeId);
  }

  /** 拖拽/数值输入统一走这里：写 nodes[].position（清掉过期 cell 吸附）。 */
  moveNode(nodeId, position) {
    const node = this.layer.getNode(nodeId);
    const x = Number(position?.x);
    const y = Number(position?.y);
    if (!node || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    node.position = { x, y };
    delete node.cell;
    this._touch({ type: 'node:moved', nodeId: String(nodeId) });
    return true;
  }

  /** 改已有节点（name/kind/ownerFactionId/level/tollRate/ref）。 */
  updateNode(nodeId, patch = {}) {
    const node = this.layer.getNode(nodeId);
    if (!node || !patch || typeof patch !== 'object') return false;
    const nextPatch = { ...patch };
    // ref 锚点引用（map-scene-mapping-design.md §5-②）：sceneId/anchorId 收敛进 ref 子对象；
    // 两个键都空 = 清掉场景引用（保留旧 ref.id 变量引用不动）
    if ('anchorSceneId' in nextPatch || 'anchorId' in nextPatch) {
      const ref = { ...(node.ref || {}) };
      const sceneId = 'anchorSceneId' in nextPatch ? nextPatch.anchorSceneId : ref.sceneId;
      const anchorId = 'anchorId' in nextPatch ? nextPatch.anchorId : ref.anchorId;
      if (sceneId && anchorId) {
        ref.sceneId = String(sceneId);
        ref.anchorId = String(anchorId);
      } else {
        delete ref.sceneId;
        delete ref.anchorId;
      }
      if (Object.keys(ref).length === 0) delete node.ref;
      else node.ref = ref;
      delete nextPatch.anchorSceneId;
      delete nextPatch.anchorId;
      if (Object.keys(nextPatch).length === 0) {
        this._touch({ type: 'node:updated', nodeId: String(nodeId) });
        return true;
      }
    }
    Object.assign(node, nextPatch);
    for (const key of Object.keys(nextPatch)) {
      if (nextPatch[key] == null) delete node[key];
    }
    this._touch({ type: 'node:updated', nodeId: String(nodeId) });
    return true;
  }

  /** 改已有边（mode/cost/bidirectional/supply）；写 cost 时删除 weight 别名，null 值删除字段保持单源。 */
  updateEdge(edgeId, patch = {}) {
    const edge = this.layer.getEdge(edgeId);
    if (!edge || !patch || typeof patch !== 'object') return false;
    Object.assign(edge, patch);
    if (Object.hasOwn(patch, 'cost')) {
      delete edge.weight;
      if (patch.cost == null) delete edge.cost;
    }
    for (const key of Object.keys(patch)) {
      if (key !== 'cost' && patch[key] == null) delete edge[key];
    }
    this._touch({ type: 'edge:updated', edgeId: String(edgeId) });
    return true;
  }

  /** 改边通行条件（白名单/过河节点/封路日/地形阻隔）；统一收敛到 edge.conditions。 */
  updateEdgeConditions(edgeId, patch = {}) {
    const edge = this.layer.getEdge(edgeId);
    if (!edge || !patch || typeof patch !== 'object') return false;
    const conditions = { ...resolveEdgeConditions(edge), ...patch };
    for (const key of Object.keys(conditions)) {
      if (conditions[key] == null) delete conditions[key];
    }
    for (const key of ['crossingNodeId', 'factionIds', 'blockedUntilDay', 'terrainBlocked']) {
      delete edge[key];
    }
    if (Object.keys(conditions).length === 0) delete edge.conditions;
    else edge.conditions = conditions;
    this._touch({ type: 'edge:updated', edgeId: String(edgeId) });
    return true;
  }

  /**
   * 新建节点：id 冲突拒绝；kind 必须在 ROUTE_NODE_KINDS；坐标非法拒绝。
   * 画布「+ 节点」模式点击落点自动派生 id/name。
   */
  addNode({ id = null, kind = null, name = null, position = null, ownerFactionId = null } = {}) {
    const key = String(id || '').trim();
    if (!key) return { ok: false, code: 'idRequired' };
    if (!ROUTE_NODE_KINDS.includes(kind)) return { ok: false, code: 'unknownNodeKind', kind };
    if ((this.logic.nodes || []).some(node => String(node.id) === key)) {
      return { ok: false, code: 'duplicateNodeId', id: key };
    }
    const x = Number(position?.x);
    const y = Number(position?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, code: 'nodePositionInvalid' };
    const node = { id: key, kind, name: String(name || key), position: { x, y } };
    if (ownerFactionId) node.ownerFactionId = String(ownerFactionId);
    this.logic.nodes = [...(this.logic.nodes || []), node];
    this._touch({ type: 'node:added', nodeId: key });
    return { ok: true, id: key };
  }

  /** 批量改节点普通字段（多选）：一次 _touch / 一条历史记录；ref 锚点引用仍走单节点 updateNode。 */
  updateNodes(nodeIds, patch = {}) {
    const ids = (nodeIds instanceof Set ? [...nodeIds] : (Array.isArray(nodeIds) ? nodeIds : []))
      .map(String);
    if (!patch || typeof patch !== 'object' || ids.length === 0) {
      return { ok: false, code: 'invalidInput' };
    }
    const allowed = ['name', 'kind', 'ownerFactionId', 'level', 'tollRate'];
    const keys = Object.keys(patch).filter(key => allowed.includes(key) && patch[key] !== undefined);
    if (keys.length === 0) return { ok: false, code: 'noAllowedField' };
    if (keys.includes('kind') && !ROUTE_NODE_KINDS.includes(patch.kind)) {
      return { ok: false, code: 'unknownNodeKind', kind: patch.kind };
    }
    let changed = 0;
    for (const id of ids) {
      const node = this.layer.getNode(id);
      if (!node) continue;
      for (const key of keys) {
        const value = patch[key];
        if (value == null) {
          if (Object.hasOwn(node, key)) {
            delete node[key];
            changed += 1;
          }
        } else if (node[key] !== value) {
          node[key] = value;
          changed += 1;
        }
      }
    }
    if (changed === 0) return { ok: true, changed: 0 };
    this._touch({ type: 'nodes:updated', nodeIds: ids, keys });
    return { ok: true, changed };
  }

  /** 批量删除节点（级联清理关联边）：一次 _touch / 一条历史记录。 */
  removeNodes(nodeIds) {
    const ids = new Set((nodeIds instanceof Set ? [...nodeIds] : (Array.isArray(nodeIds) ? nodeIds : []))
      .map(String));
    if (ids.size === 0) return { ok: false, code: 'noNodes' };
    const existing = [...ids].filter(id => this.layer.getNode(id));
    if (existing.length === 0) return { ok: false, code: 'unknownNode' };
    const removedEdges = (this.logic.edges || [])
      .filter(edge => ids.has(String(edge.from)) || ids.has(String(edge.to)))
      .map(edge => String(edge.id));
    this.logic.nodes = (this.logic.nodes || []).filter(node => !ids.has(String(node.id)));
    this.logic.edges = (this.logic.edges || []).filter(
      edge => !ids.has(String(edge.from)) && !ids.has(String(edge.to))
    );
    this._touch({ type: 'nodes:removed', nodeIds: existing, removedEdges });
    return { ok: true, removedNodeIds: existing, removedEdges };
  }

  /** 删除节点：级联清理关联边，返回删除摘要。 */
  removeNode(nodeId) {
    const key = String(nodeId || '');
    if (!this.layer.getNode(key)) return { ok: false, code: 'unknownNode', id: key };
    const removedEdges = (this.logic.edges || [])
      .filter(edge => String(edge.from) === key || String(edge.to) === key)
      .map(edge => String(edge.id));
    this.logic.nodes = (this.logic.nodes || []).filter(node => String(node.id) !== key);
    this.logic.edges = (this.logic.edges || []).filter(
      edge => String(edge.from) !== key && String(edge.to) !== key
    );
    this._touch({ type: 'node:removed', nodeId: key, removedEdges });
    return { ok: true, removedEdges };
  }

  /**
   * 连线（点选两节点）：权重缺省按两端大地图坐标距离取整；
   * supply=true 标记粮道段（道路的语义子集，供粮道判定/表现层消费）。
   */
  addEdge({ fromId = null, toId = null, mode = 'road', cost = null, bidirectional = true, supply = false } = {}) {
    const from = String(fromId || '');
    const to = String(toId || '');
    const fromNode = this.layer.getNode(from);
    const toNode = this.layer.getNode(to);
    if (!fromNode || !toNode) {
      return { ok: false, code: 'endpointMissing', missing: [!fromNode ? from : null, !toNode ? to : null].filter(Boolean) };
    }
    if (from === to) return { ok: false, code: 'edgeSelfLoop' };
    if ((this.logic.edges || []).some(edge => String(edge.from) === from && String(edge.to) === to)) {
      return { ok: false, code: 'duplicateEdgeId' };
    }
    const weight = Number.isFinite(Number(cost)) && Number(cost) > 0
      ? Math.round(Number(cost))
      : Math.max(1, Math.round(Math.hypot(
        Number(toNode.position?.x) - Number(fromNode.position?.x),
        Number(toNode.position?.y) - Number(fromNode.position?.y)
      )));
    let id = `edge.${from}.${to}`.replace(/[^A-Za-z0-9.]/g, '_');
    let sequence = 2;
    while ((this.logic.edges || []).some(edge => String(edge.id) === id)) {
      id = `edge.${from}.${to}.${sequence}`.replace(/[^A-Za-z0-9.]/g, '_');
      sequence += 1;
    }
    const edge = { id, from, to, mode, cost: weight };
    if (bidirectional === false) edge.bidirectional = false;
    if (supply === true) edge.supply = true;
    this.logic.edges = [...(this.logic.edges || []), edge];
    this._touch({ type: 'edge:added', edgeId: id });
    return { ok: true, id };
  }

  /** 删除边。 */
  removeEdge(edgeId) {
    const key = String(edgeId || '');
    if (!this.layer.getEdge(key)) return { ok: false, code: 'unknownEdge', id: key };
    this.logic.edges = (this.logic.edges || []).filter(edge => String(edge.id) !== key);
    this._touch({ type: 'edge:removed', edgeId: key });
    return { ok: true };
  }

  // ================ 求路与校验 ================

  /** 只读求路；失败时给出原因码。不修改数据。 */
  previewRoute(fromId, toId) {
    const from = fromId != null ? String(fromId) : '';
    const to = toId != null ? String(toId) : '';
    const result = this.layer.shortestPath(from, to);
    if (result.ok) {
      return { ...result, code: null, message: '' };
    }
    const code = result.code === 'unknownNode' ? 'unknownNode' : this._explainUnreachable(from, to);
    return {
      ok: false,
      code,
      message: ROUTE_ERROR_MESSAGES[code] || ROUTE_ERROR_MESSAGES.noPath,
      from,
      to
    };
  }

  /** 结构校验（编辑器保存前与测试共用同一实现）。 */
  validate() {
    return validateWorldLogic(this.logic, {
      knownFactions: this.factions.length > 0 ? new Set(this.factions) : null
    });
  }

  // ================ 全局路（roads[]）与分区字段 ================

  getRoad(roadId) {
    return this.layer.getRoad(roadId);
  }

  /** 新建全局路：缺省按两端节点生成唯一 id；from/to 必须是已存在节点。 */
  addRoad({ id = null, fromId = null, toId = null, roadType = 'dirt', march = null, segments = null } = {}) {
    const from = String(fromId || '');
    const to = String(toId || '');
    if (!this.layer.getNode(from) || !this.layer.getNode(to)) {
      return { ok: false, code: 'endpointMissing' };
    }
    if (from === to) return { ok: false, code: 'roadSelfLoop' };
    if (roadType != null && !ROUTE_ROAD_TYPES.includes(roadType)) {
      return { ok: false, code: 'unknownRoadType' };
    }
    const roads = Array.isArray(this.logic.roads) ? this.logic.roads : [];
    let roadId = String(id || '').trim();
    if (!roadId) {
      roadId = `road.${from}.${to}`.replace(/[^A-Za-z0-9.]/g, '_');
      let sequence = 2;
      while (roads.some(road => String(road?.id) === roadId)) {
        roadId = `road.${from}.${to}.${sequence}`.replace(/[^A-Za-z0-9.]/g, '_');
        sequence += 1;
      }
    } else if (roads.some(road => String(road?.id) === roadId)) {
      return { ok: false, code: 'duplicateRoadId' };
    }
    const road = { id: roadId, from, to };
    if (roadType != null) road.roadType = roadType;
    if (march && typeof march === 'object' && Object.keys(march).length > 0) road.march = clone(march);
    if (Array.isArray(segments) && segments.length > 0) road.segments = segments.map(String);
    this.logic.roads = [...roads, road];
    this._touch({ type: 'road:added', roadId });
    return { ok: true, id: roadId };
  }

  /** 改全局路（from/to/roadType/march/segments）；id 只读（场景路段按 id 关联）。 */
  updateRoad(roadId, patch = {}) {
    const roads = Array.isArray(this.logic.roads) ? this.logic.roads : null;
    const road = roads?.find(item => String(item?.id) === String(roadId));
    if (!road) return { ok: false, code: 'unknownRoad', id: String(roadId) };
    if (!patch || typeof patch !== 'object') return { ok: false, code: 'invalidPatch' };
    if (Object.hasOwn(patch, 'id') && String(patch.id) !== String(road.id)) {
      return { ok: false, code: 'roadIdReadonly' };
    }
    const nextPatch = { ...patch };
    delete nextPatch.id;
    if (Object.hasOwn(nextPatch, 'from') && !this.layer.getNode(nextPatch.from)) {
      return { ok: false, code: 'endpointMissing', message: '起点据点不存在' };
    }
    if (Object.hasOwn(nextPatch, 'to') && !this.layer.getNode(nextPatch.to)) {
      return { ok: false, code: 'endpointMissing', message: '终点据点不存在' };
    }
    const nextFrom = Object.hasOwn(nextPatch, 'from') ? String(nextPatch.from) : String(road.from);
    const nextTo = Object.hasOwn(nextPatch, 'to') ? String(nextPatch.to) : String(road.to);
    if (nextFrom === nextTo) return { ok: false, code: 'roadSelfLoop', message: '起终点不能相同' };
    if (Object.hasOwn(nextPatch, 'roadType') && nextPatch.roadType != null
      && !ROUTE_ROAD_TYPES.includes(nextPatch.roadType)) {
      return { ok: false, code: 'unknownRoadType', message: '路面类型非法' };
    }
    Object.assign(road, nextPatch);
    for (const key of Object.keys(nextPatch)) {
      if (nextPatch[key] == null) delete road[key];
    }
    this._touch({ type: 'road:updated', roadId: String(roadId) });
    return { ok: true };
  }

  /** 删除全局路；场景侧 roadSegment 的 roadId 引用由场景内容自行处理。 */
  removeRoad(roadId) {
    const key = String(roadId || '');
    const roads = Array.isArray(this.logic.roads) ? this.logic.roads : [];
    if (!roads.some(road => String(road?.id) === key)) {
      return { ok: false, code: 'unknownRoad', id: key };
    }
    this.logic.roads = roads.filter(road => String(road?.id) !== key);
    this._touch({ type: 'road:removed', roadId: key });
    return { ok: true };
  }

  /** 改 worldLogic 分区字段（combat/tariff/trace/siege/raid）；value=null 删除该分区。 */
  updateSection(key, value) {
    if (!WORLD_LOGIC_SECTION_KEYS.includes(key)) {
      return { ok: false, code: 'unknownSection', key };
    }
    if (value == null) {
      delete this.logic[key];
    } else if (typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, code: 'invalidSection', key };
    } else {
      this.logic[key] = clone(value);
    }
    this._touch({ type: 'section:updated', section: key });
    return { ok: true };
  }

  // ================ 差异（auto vs manual）================

  /** 设置自动层（null=未接入抽取器）；重设会清空本次忽略/保留标记。 */
  setAutoLayer(autoLayer) {
    this.autoLayer = autoLayer || null;
    this.diffIgnores.clear();
    this.diffResolved.clear();
    this.diffMessage = '';
    this._rebuildDiff();
    return this;
  }

  /** 重抽自动层：只重建 auto，人工层原样不动；返回新增/消失条目摘要。 */
  rebuildAutoLayer() {
    if (!this.autoLayerProvider) {
      this.diffMessage = '自动层抽取器尚未接入（下一批），本轮只支持外部注入 auto 层。';
      return null;
    }
    const previous = this.autoLayer;
    const next = this.autoLayerProvider();
    const summary = this._summarizeRebuild(previous, next);
    this.setAutoLayer(next);
    this.lastRebuildSummary = summary;
    return summary;
  }

  /** 采纳单条差异（写人工层）。返回 {ok, code?}。 */
  adoptDiffEntry(key) {
    const entry = this.findDiffEntry(key);
    if (!entry) return { ok: false, code: 'entryMissing' };
    const result = adoptAuto(this.autoLayer, this.logic, entry);
    if (!result.ok) {
      this.diffMessage = this._diffErrorText(result);
      return result;
    }
    this.logic = result.logic;
    this.diffResolved.delete(key);
    this.diffIgnores.delete(key);
    this.diffMessage = Array.isArray(result.removedEdgeIds) && result.removedEdgeIds.length > 0
      ? `已删除 1 个人工条目，并级联删除 ${result.removedEdgeIds.length} 条关联边。`
      : '';
    this._touch({ type: 'diff:adopt', key: String(key) });
    return result;
  }

  /** 保留人工：不改数据，本次对比不再列出该条。 */
  keepManualDiff(key) {
    if (!this.findDiffEntry(key)) return false;
    this.diffResolved.add(String(key));
    this._rebuildDiff();
    return true;
  }

  /** 忽略此差异：本次对比不再列出（重抽/重开清空）。 */
  ignoreDiff(key) {
    if (!this.findDiffEntry(key)) return false;
    this.diffIgnores.add(String(key));
    this._rebuildDiff();
    return true;
  }

  /** 单类「全部采纳」——只处理该类别，绝不跨类。 */
  adoptAllDiff(category) {
    if (!DIFF_CATEGORIES.includes(category) || !this.diff) {
      return { ok: false, code: 'unknownCategory' };
    }
    const entries = this.diff.categories[category];
    const result = adoptAllOfCategory(this.autoLayer, this.logic, category, entries);
    this.logic = result.logic;
    for (const key of result.applied) this.diffResolved.add(key);
    this.diffMessage = result.skipped.length > 0
      ? `已采纳 ${result.applied.length} 条，${result.skipped.length} 条因端点缺失被跳过。`
      : `已采纳 ${result.applied.length} 条。`;
    this._touch({ type: 'diff:adoptAll', category });
    return result;
  }

  findDiffEntry(key) {
    if (!this.diff || key === null || key === undefined) return null;
    for (const category of DIFF_CATEGORIES) {
      const entry = this.diff.categories[category].find(item => item.key === String(key));
      if (entry) return entry;
    }
    return null;
  }

  /** 差异条目对应的场景 id；定位失败时写 diffMessage 并返回 null。 */
  resolveDiffSceneId(key) {
    const entry = this.findDiffEntry(key);
    if (!entry) return null;
    const node = entry.target === 'node'
      ? (entry.manual || entry.auto)
      : this._entryEndpointNode(entry);
    const sceneId = this._resolveSceneId(node);
    if (!sceneId) {
      this.diffMessage = '无法定位场景：该对象没有 sceneId，且坐标不在任何场景格内。';
      return null;
    }
    return sceneId;
  }

  setMoverFaction(factionId) {
    const next = factionId ? String(factionId) : null;
    this.layer.setMoverFaction(next);
    return next;
  }

  // ================ 内部：数据与差异 ================

  _rebuildLayer(moverFactionId = undefined) {
    const mover = moverFactionId === undefined
      ? this.layer?.moverFactionId ?? null
      : moverFactionId;
    this.layer = new WorldRouteLayer({
      logic: this.logic,
      getDay: this._getDay,
      moverFactionId: mover
    });
  }

  _touch(change = null) {
    this._dirty = true;
    this.layer.load(this.logic);
    this._rebuildDiff();
    if (this.onChange) this.onChange(this.logic, change);
  }

  _rebuildDiff() {
    this.diff = buildDiff(this.autoLayer, this.logic, {
      ignoredKeys: [...this.diffIgnores],
      resolvedKeys: [...this.diffResolved]
    });
    return this.diff;
  }

  /** 重抽摘要：按 id 比对前后两份自动层（人工层不参与）。 */
  _summarizeRebuild(previous, next) {
    const collect = layer => {
      const map = new Map();
      for (const node of layer?.nodes || []) map.set(`node:${node.id}`, JSON.stringify(node));
      for (const edge of layer?.edges || []) map.set(`edge:${edge.id}`, JSON.stringify(edge));
      return map;
    };
    const before = collect(previous);
    const after = collect(next);
    return {
      added: [...after.keys()].filter(key => !before.has(key)),
      removed: [...before.keys()].filter(key => !after.has(key)),
      changed: [...after.keys()].filter(key => before.has(key) && before.get(key) !== after.get(key))
    };
  }

  _diffErrorText(result) {
    if (result.code === 'missingEndpoint') {
      return `无法采纳：端点 ${(result.missing || []).join('、')} 还不在人工层，请先采纳对应节点。`;
    }
    if (result.code === 'duplicateId') return '无法采纳：人工层已存在同 id 条目。';
    return '无法采纳该差异。';
  }

  _entryEndpointNode(entry) {
    const edge = entry?.manual || entry?.auto;
    if (!edge) return null;
    const from = String(edge.from);
    return (this.logic.nodes || []).find(item => String(item.id) === from)
      || (this.autoLayer?.nodes || []).find(item => String(item.id) === from)
      || null;
  }

  _resolveSceneId(node) {
    if (!node) return null;
    if (node.sceneId) return String(node.sceneId);
    if (this.sceneResolver) {
      const resolved = this.sceneResolver(node);
      if (resolved) return String(resolved);
    }
    return null;
  }

  /** 不可达原因：只读快照 + 结构连通性（忽略通行）推断第一个阻断原因。 */
  _explainUnreachable(fromId, toId) {
    const structural = this._structuralPath(fromId, toId);
    if (!structural) return 'noPath';
    const snapshot = this.layer.getSnapshot();
    let worst = 'noPath';
    for (const edgeId of structural) {
      const entry = snapshot.edges[edgeId];
      if (!entry || entry.passable) continue;
      for (const reason of entry.reasons || []) {
        if (reason === 'terrainBlocked') return 'terrainBlocked';
        if (reason.startsWith('blockedUntilDay')) worst = 'blockedByDay';
        else if (reason.startsWith('passBlocked') || reason.startsWith('crossingHeldByEnemy')) worst = 'passBlocked';
        else if (reason === 'factionNotAllowed') worst = 'hostileBlocked';
      }
      if (worst === 'noPath') worst = 'passBlocked';
    }
    return worst;
  }

  /** 忽略通行状态的 BFS（仅用于解释「为什么不可达」，不参与寻路结果）。 */
  _structuralPath(fromId, toId) {
    if (!this.layer.nodes.has(fromId) || !this.layer.nodes.has(toId)) return null;
    const adjacency = new Map();
    for (const edge of this.layer.edges.values()) {
      const from = String(edge.from);
      const to = String(edge.to);
      if (!adjacency.has(from)) adjacency.set(from, []);
      if (!adjacency.has(to)) adjacency.set(to, []);
      adjacency.get(from).push({ to, edgeId: edge.id });
      if (edge.bidirectional !== false) adjacency.get(to).push({ to: from, edgeId: edge.id });
    }
    const queue = [fromId];
    const previous = new Map([[fromId, null]]);
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === toId) break;
      for (const step of adjacency.get(current) || []) {
        if (previous.has(step.to)) continue;
        previous.set(step.to, { from: current, edgeId: step.edgeId });
        queue.push(step.to);
      }
    }
    if (!previous.has(toId)) return null;
    const edgeIds = [];
    let cursor = toId;
    while (cursor !== fromId) {
      const step = previous.get(cursor);
      if (!step) return null;
      edgeIds.unshift(step.edgeId);
      cursor = step.from;
    }
    return edgeIds;
  }
}

export default WorldLogicDocument;
