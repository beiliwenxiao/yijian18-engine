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
 * WorldLogicSaveService - worldLogic 保存前的场景锚点对账、结构校验与提交。
 *
 * 纯准备函数 + 唯一提交入口：
 * - reconcileWorldLogicWithScenes：场景=唯一事实源，保存时对账回写节点坐标并刷新 syncBaselines；
 * - prepareWorldLogicSave：对账 + validateWorldLogic，失败返回 errors 供编辑器拒绝提交；
 * - commitWorldLogicSave：经 CanonicalEditorSession 提交（可选同批提交 worldMap 草稿）。
 * 旧大地图页（worldMap + worldLogic 同次保存）与独立据点与路径编辑器共用这一份逻辑。
 */

import { collectSceneAnchors, computeReconciliation } from '../src/core/world/MapSceneReconciler.js';
import { validateWorldLogic } from '../src/core/world/WorldRouteLayer.js';
import { validateWorldLocations } from '../src/core/world/WorldLocations.js';

const clone = value => {
  if (value === undefined) return undefined;
  if (value === null) return null;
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

/**
 * 场景锚点 × 逻辑节点保存对账（只产新草稿，不改入参）。
 * 场景锚点为空时不建立基线、不触碰 syncBaselines。
 * @param {Object} input
 * @param {Object} input.logic - worldLogic 人工层
 * @param {Object|null} [input.worldIndex] - ProjectWorldIndex（collectSceneAnchors 取格子 offset）
 * @param {Map<string,Object>|Object|null} [input.sceneDataById] - sceneId → 场景数据
 * @returns {{logic:Object, anchors:Array, reconciliation:Object|null, conflicts:Array, anchorWrites:Array}}
 */
export function reconcileWorldLogicWithScenes({ logic, worldIndex = null, sceneDataById = null } = {}) {
  const snapshot = normalizeLogic(logic);
  const anchors = collectSceneAnchors(sceneDataById, worldIndex);
  if (anchors.length === 0) {
    return { logic: snapshot, anchors, reconciliation: null, conflicts: [], anchorWrites: [] };
  }
  const reconciliation = computeReconciliation({
    nodes: snapshot.nodes,
    anchors,
    baselines: snapshot.syncBaselines || null
  });
  for (const write of reconciliation.nodeWrites) {
    const node = snapshot.nodes.find(entry => String(entry.id) === write.nodeId);
    if (node) node.position = { ...write.to };
  }
  snapshot.syncBaselines = reconciliation.baselines;
  return {
    logic: snapshot,
    anchors,
    reconciliation,
    conflicts: reconciliation.conflicts,
    anchorWrites: reconciliation.anchorWrites
  };
}

/**
 * 保存前准备：对账 + 结构校验。
 * @param {Object} input
 * @param {Object} input.logic
 * @param {Object|null} [input.worldIndex]
 * @param {Map<string,Object>|Object|null} [input.sceneDataById]
 * @param {Set<string>|string[]|null} [input.knownFactions]
 * @param {Array|null} [input.worldLocations] - 同批提交的静态地点定义（传入时先校验）
 * @returns {{ok:boolean, code?:string, logic:Object, errors:Array, warnings:Array,
 *            conflicts:Array, anchorWrites:Array, reconciliation:Object|null}}
 */
export function prepareWorldLogicSave({
  logic,
  worldIndex = null,
  sceneDataById = null,
  knownFactions = null,
  worldLocations = null
} = {}) {
  const prepared = reconcileWorldLogicWithScenes({ logic, worldIndex, sceneDataById });
  const known = knownFactions instanceof Set
    ? (knownFactions.size > 0 ? knownFactions : null)
    : (Array.isArray(knownFactions) && knownFactions.length > 0 ? new Set(knownFactions) : null);
  const validation = validateWorldLogic(prepared.logic, { knownFactions: known });
  const locationValidation = worldLocations != null
    ? validateWorldLocations(worldLocations)
    : { ok: true, errors: [], warnings: [] };
  const errors = [...locationValidation.errors, ...validation.errors];
  const warnings = [...locationValidation.warnings, ...validation.warnings];
  if (!validation.ok || !locationValidation.ok) {
    return {
      ok: false,
      code: !locationValidation.ok ? 'invalidWorldLocations' : 'invalidWorldLogic',
      logic: prepared.logic,
      errors,
      warnings,
      conflicts: prepared.conflicts,
      anchorWrites: prepared.anchorWrites,
      reconciliation: prepared.reconciliation
    };
  }
  return {
    ok: true,
    logic: prepared.logic,
    errors,
    warnings,
    conflicts: prepared.conflicts,
    anchorWrites: prepared.anchorWrites,
    reconciliation: prepared.reconciliation
  };
}

/**
 * 提交 worldLogic（可选同批提交 worldMap 草稿）：先 patch 再 save。
 * @param {Object} input
 * @param {Object} input.canonicalSession - CanonicalEditorSession（需有 patch/save）
 * @param {Object} input.logic
 * @param {Object|null} [input.worldMap] - 同批提交的完整 worldMap 草稿
 * @param {Array|null} [input.worldLocations] - 同批提交的静态地点定义（城池+据点）
 * @param {Object|null} [input.variables] - 同批提交的 variables 草稿（含 locationStates 初始状态）
 * @param {Object|null} [input.worldIndex]
 * @param {Map<string,Object>|Object|null} [input.sceneDataById]
 * @param {Set<string>|string[]|null} [input.knownFactions]
 * @returns {Promise<Object>} 准备失败返回 { ok:false, committed:false, status:'rejected', ... }；
 *          成功返回 canonicalSession.save() 的结果（附带 prepared）。
 */
export async function commitWorldLogicSave({
  canonicalSession,
  logic,
  worldMap = null,
  worldLocations = null,
  variables = null,
  worldIndex = null,
  sceneDataById = null,
  knownFactions = null
} = {}) {
  if (!canonicalSession || typeof canonicalSession.patch !== 'function' || typeof canonicalSession.save !== 'function') {
    throw new TypeError('commitWorldLogicSave requires canonicalSession.patch/save');
  }
  const prepared = prepareWorldLogicSave({ logic, worldIndex, sceneDataById, knownFactions, worldLocations });
  if (!prepared.ok) {
    return {
      ok: false,
      committed: false,
      status: 'rejected',
      code: prepared.code,
      errors: prepared.errors,
      warnings: prepared.warnings,
      conflicts: prepared.conflicts,
      anchorWrites: prepared.anchorWrites,
      prepared
    };
  }
  if (worldLocations != null) canonicalSession.patch('worldLocations', clone(worldLocations));
  if (variables != null) canonicalSession.patch('variables', clone(variables));
  if (worldMap != null) canonicalSession.patch('worldMap', clone(worldMap));
  canonicalSession.patch('worldLogic', prepared.logic);
  const result = await canonicalSession.save();
  return { ...(result && typeof result === 'object' ? result : {}), prepared };
}
