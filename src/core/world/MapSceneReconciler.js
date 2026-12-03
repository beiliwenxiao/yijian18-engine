/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 ************************************************************/

/**
 * MapSceneReconciler - 大地图标记 × 场景锚点保存对账（map-scene-mapping-design.md §2.2 / §5-②）
 *
 * 语义（保存时对账，不做实时互写）：
 *   diff = 场景侧锚点位置 vs 同步基线 + 大地图侧节点位置 vs 同步基线
 *   ├─ 场景变、大地图未变 → 回写大地图节点坐标，刷新基线
 *   ├─ 大地图变、场景未变 → 反写场景锚点位置，刷新基线
 *   ├─ 两侧都变（冲突）   → 出冲突清单，由策划裁决后写回并刷新基线
 *   └─ 都未变             → 无操作
 *
 * 基线随 worldLogic 保存（worldLogic.syncBaselines: { [nodeId]: {x,y} }）；
 * 首次建立映射（无基线）时以场景锚点为准回写节点（场景 = 唯一事实源，§2.1）。
 *
 * 本模块是纯函数：不碰 DOM、不写文件、不渲染——只产写入计划。
 */

import { ProjectWorldIndex } from '../ProjectWorldIndex.js';

/** 位置比较容差（px）：浮点漂移/亚像素编辑不视为变更。 */
export const DEFAULT_POSITION_TOLERANCE = 0.5;

/** 从 project 派生格子索引（场景→大地图 offset 换算用）；失败返回 null。 */
function buildProjectWorldIndex(project) {
  return ProjectWorldIndex.build(project);
}

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function samePosition(a, b, tolerance) {
  if (!a || !b) return false;
  const ax = Number(a.x);
  const ay = Number(a.y);
  const bx = Number(b.x);
  const by = Number(b.y);
  if (![ax, ay, bx, by].every(Number.isFinite)) return false;
  return Math.abs(ax - bx) <= tolerance && Math.abs(ay - by) <= tolerance;
}

function normalizeBaselines(baselines) {
  const map = new Map();
  if (baselines && typeof baselines === 'object') {
    for (const [nodeId, position] of Object.entries(baselines)) {
      if (position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y))) {
        map.set(String(nodeId), { x: Number(position.x), y: Number(position.y) });
      }
    }
  }
  return map;
}

/**
 * 计算一次对账。
 *
 * @param {Object} input
 * @param {Array<Object>} input.nodes - worldLogic.nodes（人工层）
 * @param {Array<Object>} input.anchors - 场景锚点扁平集 [{ sceneId, anchorId, x, y }]
 * @param {Object|null} [input.baselines] - 上次同步基线 { [nodeId]: {x,y} }
 * @param {number} [input.tolerance] - 位置容差（默认 0.5px）
 * @returns {{
 *   nodeWrites: Array<{ nodeId, from, to, sceneId, anchorId }>,
 *   anchorWrites: Array<{ sceneId, anchorId, from, to, nodeId }>,
 *   conflicts: Array<{ nodeId, sceneId, anchorId, nodePosition, anchorPosition, baseline }>,
 *   baselines: Object<string, {x:number, y:number}>,   // 对账后的新基线（随 worldLogic 保存）
 *   stats: { mapped: number, nodeWrites: number, anchorWrites: number, conflicts: number }
 * }}
 */
export function computeReconciliation({ nodes, anchors, baselines = null, tolerance = DEFAULT_POSITION_TOLERANCE }) {
  const anchorMap = new Map();
  for (const anchor of Array.isArray(anchors) ? anchors : []) {
    if (!anchor?.anchorId || !anchor?.sceneId) continue;
    if (!Number.isFinite(Number(anchor.x)) || !Number.isFinite(Number(anchor.y))) continue;
    anchorMap.set(`${String(anchor.sceneId)}\u0000${String(anchor.anchorId)}`, {
      sceneId: String(anchor.sceneId),
      anchorId: String(anchor.anchorId),
      x: Number(anchor.x),
      y: Number(anchor.y)
    });
  }

  const baselineMap = normalizeBaselines(baselines);
  const nodeWrites = [];
  const anchorWrites = [];
  const conflicts = [];
  const nextBaselines = new Map(baselineMap);

  for (const node of Array.isArray(nodes) ? nodes : []) {
    const ref = node?.ref;
    if (!ref || typeof ref !== 'object') continue;
    const sceneId = ref.sceneId != null ? String(ref.sceneId) : '';
    const anchorId = ref.anchorId != null ? String(ref.anchorId) : '';
    if (!sceneId || !anchorId) continue; // 旧 {id} 变量引用或不成对：不参与位置对账

    const nodeId = String(node.id);
    const anchor = anchorMap.get(`${sceneId}\u0000${anchorId}`);
    if (!anchor) continue; // 场景尚未铺锚点：合法态（大地图示意、场景未实装）

    const nodePosition = { x: Number(node.position?.x), y: Number(node.position?.y) };
    const anchorPosition = { x: anchor.x, y: anchor.y };
    if (!Number.isFinite(nodePosition.x) || !Number.isFinite(nodePosition.y)) continue;

    const baseline = baselineMap.get(nodeId);
    const anchorMoved = baseline ? !samePosition(anchorPosition, baseline, tolerance) : true;
    const nodeMoved = baseline ? !samePosition(nodePosition, baseline, tolerance) : false;

    if (baseline) {
      if (anchorMoved && nodeMoved) {
        conflicts.push({
          nodeId, sceneId, anchorId,
          nodePosition: clone(nodePosition),
          anchorPosition: clone(anchorPosition),
          baseline: clone(baseline)
        });
        continue; // 冲突等裁决；基线不动
      }
      if (anchorMoved) {
        nodeWrites.push({ nodeId, from: clone(nodePosition), to: clone(anchorPosition), sceneId, anchorId });
        nextBaselines.set(nodeId, clone(anchorPosition));
        continue;
      }
      if (nodeMoved) {
        anchorWrites.push({ sceneId, anchorId, from: clone(anchorPosition), to: clone(nodePosition), nodeId });
        nextBaselines.set(nodeId, clone(nodePosition));
        continue;
      }
      continue; // 两侧都没动
    }

    // 首次建立映射（无基线）：以场景锚点为准回写节点（场景 = 唯一事实源）。
    if (!samePosition(nodePosition, anchorPosition, tolerance)) {
      nodeWrites.push({ nodeId, from: clone(nodePosition), to: clone(anchorPosition), sceneId, anchorId });
    }
    nextBaselines.set(nodeId, clone(anchorPosition));
  }

  const baselinesOut = {};
  for (const [nodeId, position] of nextBaselines) baselinesOut[nodeId] = position;

  return {
    nodeWrites,
    anchorWrites,
    conflicts,
    baselines: baselinesOut,
    stats: {
      mapped: nextBaselines.size,
      nodeWrites: nodeWrites.length,
      anchorWrites: anchorWrites.length,
      conflicts: conflicts.length
    }
  };
}

/**
 * 对账面板裁决：把冲突按选定方向转成写入计划。
 * @param {Array<Object>} conflicts - computeReconciliation 的 conflicts
 * @param {Object} resolutions - { [nodeId]: 'scene' | 'map' }（以场景为准 / 以大地图为准）；未裁决的跳过
 * @returns {{ nodeWrites, anchorWrites, baselines: Object<string, {x,y}> }}
 */
export function resolveConflicts(conflicts, resolutions = {}) {
  const nodeWrites = [];
  const anchorWrites = [];
  const baselines = {};
  for (const conflict of Array.isArray(conflicts) ? conflicts : []) {
    const choice = resolutions[conflict.nodeId];
    if (choice === 'scene') {
      nodeWrites.push({
        nodeId: conflict.nodeId,
        from: clone(conflict.nodePosition),
        to: clone(conflict.anchorPosition),
        sceneId: conflict.sceneId,
        anchorId: conflict.anchorId
      });
      baselines[conflict.nodeId] = clone(conflict.anchorPosition);
    } else if (choice === 'map') {
      anchorWrites.push({
        sceneId: conflict.sceneId,
        anchorId: conflict.anchorId,
        from: clone(conflict.anchorPosition),
        to: clone(conflict.nodePosition),
        nodeId: conflict.nodeId
      });
      baselines[conflict.nodeId] = clone(conflict.nodePosition);
    }
  }
  return { nodeWrites, anchorWrites, baselines };
}

/** 对账是否包含冲突。 */
export function hasConflicts(result) {
  return Array.isArray(result?.conflicts) && result.conflicts.length > 0;
}

/**
 * 从场景数据集合收集锚点的对账位置（大地图全局坐标）。
 * 场景 JSON 是局部坐标；格子 offset（ProjectWorldIndex.getOffset）把场景铺进
 * 大地图格子——锚点全局位置 = offset + 局部坐标。
 *
 * @param {Map<string, Object>|Object} sceneDataById - sceneId → 场景数据（{layers:[{objects:[]}] }）
 * @param {Object|null} worldIndex - ProjectWorldIndex（getOffset(sceneId)）
 * @returns {Array<{sceneId:string, anchorId:string, x:number, y:number}>}
 */
export function collectSceneAnchors(sceneDataById, worldIndex = null) {
  const entries = sceneDataById instanceof Map
    ? [...sceneDataById.entries()]
    : Object.entries(sceneDataById || {});
  const anchors = [];
  for (const [sceneId, sceneData] of entries) {
    const offset = worldIndex?.getOffset?.(sceneId) || { x: 0, y: 0 };
    for (const layer of Array.isArray(sceneData?.layers) ? sceneData.layers : []) {
      if (layer?.visible === false) continue;
      for (const object of Array.isArray(layer?.objects) ? layer.objects : []) {
        if (object?.type !== 'anchor' || object.anchorId == null) continue;
        const x = Number(object.x) + Number(offset.x);
        const y = Number(object.y) + Number(offset.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        anchors.push({ sceneId: String(sceneId), anchorId: String(object.anchorId), x, y });
      }
    }
  }
  return anchors;
}

/**
 * 场景→大地图方向的完整对账（编辑器场景保存链的入口）：
 * 收集单个场景的锚点（世界坐标）→ 与 worldLogic 对账 → 产出新的 worldLogic 草稿。
 * 调用方把 nextWorldLogic 写回 project 文档（保存时对账，不做实时互写）。
 *
 * @param {Object} input
 * @param {Object} input.project - canonical project（worldLogic + worldMap，用于派生格子 offset）
 * @param {Object} input.sceneData - 保存后的场景数据（局部坐标）
 * @param {string} input.sceneId
 * @param {Object|null} [input.worldIndex] - 已构建的 ProjectWorldIndex（缺省从 project.worldMap 构建）
 * @param {number} [input.tolerance]
 * @returns {{ ok: boolean, code?: string, reconciliation?: Object, nextWorldLogic?: Object, errors?: Array }}
 */
export function reconcileSceneToMap({ project, sceneData, sceneId, worldIndex = null, tolerance = DEFAULT_POSITION_TOLERANCE }) {
  const logic = project?.worldLogic;
  if (!logic || !Array.isArray(logic.nodes) || logic.nodes.length === 0) {
    return { ok: false, code: 'worldLogicMissing' };
  }
  let index = worldIndex;
  if (!index) {
    try {
      index = buildProjectWorldIndex(project);
    } catch (error) {
      return { ok: false, code: 'worldIndexBuildFailed', errors: [error] };
    }
  }
  const anchors = collectSceneAnchors(new Map([[String(sceneId), sceneData]]), index);
  if (anchors.length === 0) return { ok: false, code: 'noAnchors' };

  const reconciliation = computeReconciliation({
    nodes: logic.nodes,
    anchors,
    baselines: logic.syncBaselines || null,
    tolerance
  });

  // 冲突不静默裁决（对账面板后置）：只应用单侧变更分支，冲突侧保持原位
  const nextWorldLogic = clone(logic);
  for (const write of reconciliation.nodeWrites) {
    const node = nextWorldLogic.nodes.find(entry => String(entry.id) === write.nodeId);
    if (node) node.position = { ...write.to };
  }
  // 冲突条目的基线保持原值（computeReconciliation 未写入 nextBaselines）
  nextWorldLogic.syncBaselines = reconciliation.baselines;
  return { ok: true, reconciliation, nextWorldLogic };
}

export default {
  computeReconciliation,
  resolveConflicts,
  hasConflicts,
  collectSceneAnchors,
  reconcileSceneToMap,
  DEFAULT_POSITION_TOLERANCE
};
