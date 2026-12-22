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
 * WorldLocations - 世界地点统一模型（B 方案：静态定义 + 运行时状态分离）。
 *
 * 静态定义：game.project.json `worldLocations`（城池 + 各类据点，策划/编辑器管理）。
 * 运行时状态：blackboard `locationStates`（按 location.id 对应，进存档；可变字段）。
 * 寻路拓扑：worldLogic.nodes/edges 由本模块按「城池 + 据点 + 任务场景 + 路网」重新生成，
 *          不存运行时状态；WorldRouteLayer 读静态拓扑 + locationStates 判定通行。
 */

import { normalizeWorldMapRoadEdges } from '../WorldMapCell.js';

export const CITY_LOCATION_KIND = 'city';

/** 非城池据点类别（与 WorldRouteLayer.ROUTE_NODE_KINDS 对齐，去掉 city）。 */
export const WORLD_LOCATION_SITE_KINDS = Object.freeze([
  'pass',
  'fortress',
  'bridge',
  'ferry',
  'junction',
  'camp',
  'granary',
  'field',
  'banditLair',
  'village'
]);

export const WORLD_LOCATION_KINDS = Object.freeze([CITY_LOCATION_KIND, ...WORLD_LOCATION_SITE_KINDS]);

const KIND_ANCHORS = Object.freeze({
  city: 'center',
  pass: 'topCenter',
  ferry: 'topCenter',
  bridge: 'center',
  junction: 'topLeft',
  default: 'center'
});

/** 各类据点运行时状态默认值（静态配置之外的动态字段）。 */
export const LOCATION_STATE_DEFAULTS = Object.freeze({
  city: Object.freeze({}),
  bridge: Object.freeze({ destroyed: false }),
  ferry: Object.freeze({ boats: 1 }),
  pass: Object.freeze({ breached: false }),
  banditLair: Object.freeze({ active: true }),
  village: Object.freeze({ lootedUntilDay: 0 }),
  granary: Object.freeze({ destroyed: false }),
  field: Object.freeze({ destroyed: false }),
  camp: Object.freeze({ active: true }),
  fortress: Object.freeze({ destroyed: false }),
  junction: Object.freeze({})
});

const NODE_RESERVED_KEYS = new Set([
  'id', 'kind', 'name', 'position', 'ownerFactionId', 'ref', 'sceneId',
  'source', 'autoRevision', 'cell', 'regionId', 'mapName', 'nodeId', 'config'
]);

const DEFAULT_CHUNK_WIDTH = 1280;
const DEFAULT_CHUNK_HEIGHT = 720;

const clone = value => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
};

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function locationKindAnchor(kind) {
  return KIND_ANCHORS[kind] || KIND_ANCHORS.default;
}

export function defaultLocationState(kind) {
  // schemaVersion 是 LOCATION_STATE_SCHEMA 必填字段（旧城池状态 1/2，新据点默认 1）
  return { schemaVersion: 1, ...clone(LOCATION_STATE_DEFAULTS[kind] || {}) };
}

/** 静态定义归一（保留扩展字段；仅规整 id/kind/name/config）。 */
export function normalizeWorldLocations(locations) {
  if (!Array.isArray(locations)) return [];
  return locations
    .filter(location => location && typeof location === 'object' && location.id && location.kind)
    .map(location => {
      const next = clone(location);
      next.id = String(next.id);
      next.kind = String(next.kind);
      next.name = String(next.name || next.id);
      if (next.config != null && (typeof next.config !== 'object' || Array.isArray(next.config))) {
        delete next.config;
      }
      return next;
    });
}

/** 静态定义校验（编辑器保存与候选校验共用）。 */
export function validateWorldLocations(locations) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(locations)) {
    errors.push({ code: 'locationsMissing', message: 'worldLocations 必须是数组' });
    return { ok: false, errors, warnings };
  }
  const ids = new Set();
  const cells = new Set();
  for (const [index, location] of locations.entries()) {
    const path = `worldLocations[${index}]`;
    if (!location || typeof location !== 'object') {
      errors.push({ code: 'locationInvalid', path, message: '地点条目必须是对象' });
      continue;
    }
    if (!location.id || typeof location.id !== 'string') {
      errors.push({ code: 'locationIdMissing', path: `${path}.id`, message: '地点缺少字符串 id' });
    } else if (ids.has(location.id)) {
      errors.push({ code: 'duplicateLocationId', path: `${path}.id`, id: location.id, message: `地点 id 重复: ${location.id}` });
    } else {
      ids.add(location.id);
    }
    if (!WORLD_LOCATION_KINDS.includes(location.kind)) {
      errors.push({ code: 'unknownLocationKind', path: `${path}.kind`, message: `未知地点类别: ${String(location.kind)}` });
    }
    if (!location.name || typeof location.name !== 'string') {
      errors.push({ code: 'locationNameMissing', path: `${path}.name`, message: '地点缺少名称' });
    }
    const hasScene = location.sceneId != null && String(location.sceneId).trim() !== '';
    const hasCell = Array.isArray(location.cell) && location.cell.length === 2;
    const hasPosition = location.position && Number.isFinite(Number(location.position.x)) && Number.isFinite(Number(location.position.y));
    if (location.kind === CITY_LOCATION_KIND && !hasScene && !hasCell && !hasPosition) {
      warnings.push({ code: 'cityWithoutAnchor', path, id: location.id, message: '城池缺少 sceneId/cell/position，无法生成逻辑节点' });
    }
    if (hasCell) {
      const key = `${location.regionId || ''}:${Number(location.cell[0])},${Number(location.cell[1])}`;
      if (cells.has(key)) {
        warnings.push({ code: 'duplicateLocationCell', path, id: location.id, message: `同一格存在多个地点: ${key}` });
      } else {
        cells.add(key);
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** 静态定义 → 运行时状态条目的公共静态投影。 */
function staticStateFields(location) {
  const fields = {
    id: location.id,
    kind: location.kind,
    name: location.name || location.id
  };
  if (location.mapName != null) fields.mapName = location.mapName;
  if (location.nodeId != null) fields.nodeId = location.nodeId;
  if (location.factionId != null) fields.factionId = String(location.factionId);
  else if (location.ownerFactionId != null) fields.factionId = String(location.ownerFactionId);
  if (location.sceneId != null) fields.sceneId = String(location.sceneId);
  if (location.cell) fields.cell = [...location.cell];
  if (location.regionId != null) fields.regionId = location.regionId;
  if (location.position) fields.position = { ...location.position };
  if (location.config && typeof location.config === 'object') fields.config = clone(location.config);
  return fields;
}

/**
 * 合并静态地点定义与运行时状态：返回 blackboard.locationStates 数组。
 * @param {Object} project - 完整 game.project.json
 * @param {Array|Object|null} [rawStates] - 运行时状态数组或 id→state 对象（缺省读 project.variables.locationStates）
 */
export function mergeLocationStates(project, rawStates = null) {
  const locations = normalizeWorldLocations(project?.worldLocations);
  const source = rawStates != null ? rawStates : (project?.variables?.locationStates ?? []);
  const rawMap = new Map();
  if (Array.isArray(source)) {
    for (const entry of source) {
      if (entry?.id != null) rawMap.set(String(entry.id), entry);
    }
  } else if (source && typeof source === 'object') {
    for (const [id, entry] of Object.entries(source)) {
      if (entry && typeof entry === 'object') rawMap.set(String(id), entry);
    }
  }
  const merged = [];
  const seen = new Set();
  for (const location of locations) {
    const state = rawMap.get(location.id) || {};
    const entry = {
      ...staticStateFields(location),
      ...defaultLocationState(location.kind),
      ...clone(state),
      id: location.id,
      kind: location.kind
    };
    if (!entry.name) entry.name = location.mapName || location.name || location.id;
    if (entry.factionId === undefined && location.factionId != null) entry.factionId = String(location.factionId);
    merged.push(entry);
    seen.add(location.id);
  }
  // 保留未在静态定义中登记的运行时条目（如旧档/临时地点），不静默丢弃
  for (const [id, state] of rawMap) {
    if (seen.has(id)) continue;
    const entry = { ...defaultLocationState(state?.kind), ...clone(state), id };
    if (!entry.kind) entry.kind = id.startsWith('city.') ? CITY_LOCATION_KIND : 'junction';
    merged.push(entry);
  }
  return merged;
}

/** 读取运行时地点状态（数组/对象均可）。 */
export function findLocationState(locationStates, locationId) {
  if (locationId == null) return null;
  const key = String(locationId);
  if (Array.isArray(locationStates)) {
    return locationStates.find(entry => entry && String(entry.id) === key) || null;
  }
  if (locationStates && typeof locationStates === 'object') {
    return locationStates[key] || null;
  }
  return null;
}

function sceneTokenFromCityId(cityId) {
  const match = /^city\.(s\d+)(?:_|$)/i.exec(String(cityId || ''));
  return match ? match[1].toLowerCase() : null;
}

function buildRegionIndexes(project) {
  const regions = Array.isArray(project?.worldMap?.regions) ? project.worldMap.regions : [];
  return regions.map((region, index) => {
    const regionId = region?.id ?? `region${index}`;
    const chunkWidth = Number(region?.chunkWidth) > 0 ? Number(region.chunkWidth) : DEFAULT_CHUNK_WIDTH;
    const chunkHeight = Number(region?.chunkHeight) > 0 ? Number(region.chunkHeight) : DEFAULT_CHUNK_HEIGHT;
    const rows = Math.max(0, Math.floor(Number(region?.rows) || 0));
    const cols = Math.max(0, Math.floor(Number(region?.cols) || 0));
    const cells = new Map();
    const byScene = new Map();
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = region?.grid?.[row]?.[col] ?? null;
        const sceneId = typeof cell === 'string' ? cell : (cell?.sceneId || null);
        const entry = {
          key: `${index}:${row},${col}`,
          index,
          regionId,
          row,
          col,
          cell,
          sceneId: sceneId ? String(sceneId) : null,
          chunkWidth,
          chunkHeight,
          center: { x: col * chunkWidth + chunkWidth / 2, y: row * chunkHeight + chunkHeight / 2 },
          topCenter: { x: col * chunkWidth + chunkWidth / 2, y: row * chunkHeight },
          topLeft: { x: col * chunkWidth, y: row * chunkHeight }
        };
        cells.set(`${regionId}:${row},${col}`, entry);
        if (sceneId) byScene.set(String(sceneId).toUpperCase(), entry);
      }
    }
    return {
      index,
      region,
      regionId,
      chunkWidth,
      chunkHeight,
      rows,
      cols,
      cells,
      byScene,
      roadEdges: normalizeWorldMapRoadEdges(region?.roadEdges)
    };
  });
}

function findCellForLocation(location, regionIndexes) {
  if (Array.isArray(location.cell) && location.cell.length === 2) {
    const row = Number(location.cell[0]);
    const col = Number(location.cell[1]);
    if (location.regionId != null) {
      const view = regionIndexes.find(item => item.regionId === location.regionId);
      return view?.cells.get(`${view.regionId}:${row},${col}`) || null;
    }
    for (const view of regionIndexes) {
      if (row >= 0 && col >= 0 && row < view.rows && col < view.cols) {
        return view.cells.get(`${view.regionId}:${row},${col}`) || null;
      }
    }
  }
  if (location.sceneId != null) {
    const wanted = String(location.sceneId).toUpperCase();
    for (const view of regionIndexes) {
      if (view.byScene.has(wanted)) return view.byScene.get(wanted);
    }
    return null;
  }
  // 仅有坐标时反推格（用于旧数据迁移/手填坐标）
  if (location.position) {
    const x = Number(location.position.x);
    const y = Number(location.position.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      for (const view of regionIndexes) {
        const col = Math.floor(x / view.chunkWidth);
        const row = Math.floor(y / view.chunkHeight);
        if (row >= 0 && col >= 0 && row < view.rows && col < view.cols && !location.regionId) {
          return view.cells.get(`${view.regionId}:${row},${col}`) || null;
        }
        if (location.regionId === view.regionId && row >= 0 && col >= 0 && row < view.rows && col < view.cols) {
          return view.cells.get(`${view.regionId}:${row},${col}`) || null;
        }
      }
    }
  }
  return null;
}

function anchorPosition(cell, anchor) {
  if (!cell) return null;
  if (anchor === 'topCenter') return { ...cell.topCenter };
  if (anchor === 'topLeft') return { ...cell.topLeft };
  return { ...cell.center };
}

function resolveLocationNodeId(location, cell) {
  if (location.nodeId) return String(location.nodeId);
  if (location.kind === CITY_LOCATION_KIND) {
    const token = sceneTokenFromCityId(location.id)
      || (location.sceneId ? String(location.sceneId).toLowerCase() : null);
    if (token && /^s\d+$/i.test(token)) return `city.${token}`;
  }
  return String(location.id);
}

function collectQuestScenes(quests, project) {
  const scenes = new Set();
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === 'mapTargets' && Array.isArray(node[key])) {
        for (const target of node[key]) {
          if (target?.sceneId) scenes.add(String(target.sceneId));
        }
      } else if (key === 'mapTarget' && node[key]?.sceneId) {
        scenes.add(String(node[key].sceneId));
      } else if (key === 'scenes' && Array.isArray(node[key])) {
        for (const sceneId of node[key]) {
          if (typeof sceneId === 'string' && sceneId) scenes.add(sceneId);
        }
      } else {
        walk(node[key]);
      }
    }
  };
  walk(quests);
  // 过滤掉非场景锚（模板/子场景等找不到格子的会在生成时忽略）
  if (!scenes.size && Array.isArray(project?.quests)) walk(project.quests);
  return [...scenes];
}

function connectedComponents(nodeIds, edges) {
  const adjacency = new Map(nodeIds.map(id => [id, []]));
  for (const edge of edges) {
    const from = String(edge.from);
    const to = String(edge.to);
    if (!adjacency.has(from) || !adjacency.has(to)) continue;
    adjacency.get(from).push(to);
    if (edge.bidirectional !== false) adjacency.get(to).push(from);
  }
  const components = [];
  const visited = new Set();
  for (const id of nodeIds) {
    if (visited.has(id)) continue;
    const queue = [id];
    const component = [];
    visited.add(id);
    while (queue.length > 0) {
      const current = queue.shift();
      component.push(current);
      for (const next of adjacency.get(current) || []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    components.push(component);
  }
  return components;
}

/**
 * 按「城池 + 据点清单 + 任务场景 + 路网」重新生成 worldLogic.nodes / edges。
 * 节点不携带运行时状态；据点静态 config 的业务字段（banditLair/loot/tollRate 等）投影到节点上。
 * 孤立节点/孤立路网连通块按最近距离自动补边，保证自动寻路可达。
 *
 * @param {Object} input
 * @param {Object} input.project - 完整工程（worldLocations / worldMap / scenes）
 * @param {Object|Array|null} [input.quests] - quests 数组/对象（提取任务场景）
 * @param {Array|null} [input.worldLocations] - 可选覆盖静态地点清单
 * @returns {{nodes:Array, edges:Array, gaps:Array}}
 */
export function buildWorldLogicFromLocations({ project, quests = null, worldLocations = null } = {}) {
  const locations = normalizeWorldLocations(worldLocations || project?.worldLocations);
  const regionIndexes = buildRegionIndexes(project);
  const gaps = [];
  const nodes = [];
  const nodeIdByCell = new Map();
  const cellByNodeId = new Map();

  for (const location of locations) {
    const cell = findCellForLocation(location, regionIndexes);
    let position = null;
    if (location.position && Number.isFinite(Number(location.position.x)) && Number.isFinite(Number(location.position.y))) {
      position = { x: Number(location.position.x), y: Number(location.position.y) };
    } else if (cell) {
      position = anchorPosition(cell, location.anchor || locationKindAnchor(location.kind));
    }
    if (!position) {
      gaps.push({ code: 'locationWithoutAnchor', id: location.id, message: '地点无法解析位置（缺 sceneId/cell/position）' });
      continue;
    }
    const nodeId = resolveLocationNodeId(location, cell);
    if (nodes.some(node => node.id === nodeId)) {
      gaps.push({ code: 'duplicateNodeId', id: location.id, nodeId, message: '生成节点 id 重复' });
      continue;
    }
    const config = location.config && typeof location.config === 'object' ? clone(location.config) : {};
    const node = {};
    for (const [key, value] of Object.entries(config)) {
      if (!NODE_RESERVED_KEYS.has(key) && !['kind', 'id', 'name', 'position'].includes(key)) node[key] = value;
    }
    node.id = nodeId;
    node.kind = location.kind;
    node.name = location.mapName || location.name || nodeId;
    node.position = position;
    const faction = location.factionId ?? location.ownerFactionId;
    if (faction != null && faction !== '') node.ownerFactionId = String(faction);
    if (location.sceneId != null) node.sceneId = String(location.sceneId);
    if (location.kind === CITY_LOCATION_KIND) {
      node.ref = { ...(location.ref && typeof location.ref === 'object' ? clone(location.ref) : {}), id: location.ref?.id || location.id };
    } else if (location.ref && typeof location.ref === 'object') {
      node.ref = clone(location.ref);
    }
    if (location.level != null && node.level == null) node.level = location.level;
    nodes.push(node);
    if (cell) {
      nodeIdByCell.set(cell.key, node.id);
      cellByNodeId.set(node.id, cell);
    }
  }

  // 路网端点格若没有地点节点 → 推导岔路节点（保证 roadEdges 能落地）
  for (const view of regionIndexes) {
    for (const pair of view.roadEdges) {
      for (const cellCoord of pair) {
        const row = Number(cellCoord?.[0]);
        const col = Number(cellCoord?.[1]);
        if (!Number.isInteger(row) || !Number.isInteger(col)) continue;
        if (row < 0 || col < 0 || row >= view.rows || col >= view.cols) continue;
        const cell = view.cells.get(`${view.regionId}:${row},${col}`);
        if (!cell || nodeIdByCell.has(cell.key)) continue;
        const nodeId = `junction.${view.regionId}.r${row}c${col}`;
        if (nodes.some(node => node.id === nodeId)) {
          nodeIdByCell.set(cell.key, nodeId);
          continue;
        }
        nodes.push({
          id: nodeId,
          kind: 'junction',
          name: `岔路(${col},${row})`,
          position: { ...cell.topLeft }
        });
        nodeIdByCell.set(cell.key, nodeId);
        cellByNodeId.set(nodeId, cell);
      }
    }
  }

  // 任务场景：任务 mapTargets/quest.scenes 引用到的场景格若还没有任何地点节点 → 补任务据点
  const questScenes = collectQuestScenes(quests, project);
  const sceneNames = new Map();
  for (const scene of project?.scenes || []) {
    if (scene?.id) sceneNames.set(String(scene.id), scene.name || String(scene.id));
  }
  for (const sceneId of questScenes) {
    const wanted = String(sceneId).toUpperCase();
    let cell = null;
    for (const view of regionIndexes) {
      if (view.byScene.has(wanted)) {
        cell = view.byScene.get(wanted);
        break;
      }
    }
    if (!cell || nodeIdByCell.has(cell.key)) continue;
    const nodeId = `quest.${sceneId.toLowerCase()}`;
    if (nodes.some(node => node.id === nodeId)) continue;
    const node = {
      id: nodeId,
      kind: 'camp',
      name: sceneNames.get(String(sceneId)) || `${sceneId}据点`,
      position: { ...cell.center },
      sceneId: String(sceneId),
      questSite: true
    };
    nodes.push(node);
    nodeIdByCell.set(cell.key, node.id);
    cellByNodeId.set(node.id, cell);
  }

  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const edges = [];
  const seenPairs = new Set();
  const addEdge = (fromId, toId, options = {}) => {
    const from = nodeById.get(String(fromId));
    const to = nodeById.get(String(toId));
    if (!from || !to || from.id === to.id) return null;
    const pairKey = from.id <= to.id ? `${from.id}|${to.id}` : `${to.id}|${from.id}`;
    if (seenPairs.has(pairKey)) return null;
    seenPairs.add(pairKey);
    let mode = options.mode || 'road';
    let crossingNodeId = options.crossingNodeId || null;
    if (!options.mode) {
      for (const node of [from, to]) {
        if (node.kind === 'ferry') {
          mode = 'ferry';
          crossingNodeId = node.id;
          break;
        }
        if (node.kind === 'bridge') {
          mode = 'bridge';
          crossingNodeId = node.id;
          break;
        }
      }
    }
    const distance = Math.max(1, Math.round(Math.hypot(
      Number(to.position.x) - Number(from.position.x),
      Number(to.position.y) - Number(from.position.y)
    )));
    let edgeId = options.id || `edge.${from.id}__${to.id}`;
    if (edges.some(edge => edge.id === edgeId)) edgeId = `edge.${from.id}__${to.id}.${edges.length + 1}`;
    const edge = {
      id: edgeId,
      from: from.id,
      to: to.id,
      mode,
      cost: options.cost ?? distance
    };
    if (crossingNodeId) edge.conditions = { crossingNodeId };
    if (options.autoAttached) edge.autoAttached = true;
    edges.push(edge);
    return edge;
  };

  // 路网边：只认 region.roadEdges，端点按格解析到节点
  let declaredRoadEdges = 0;
  for (const view of regionIndexes) {
    for (const pair of view.roadEdges) {
      declaredRoadEdges += 1;
      const fromCell = pair[0] && view.cells.get(`${view.regionId}:${Number(pair[0][0])},${Number(pair[0][1])}`);
      const toCell = pair[1] && view.cells.get(`${view.regionId}:${Number(pair[1][0])},${Number(pair[1][1])}`);
      const fromId = fromCell ? nodeIdByCell.get(fromCell.key) : null;
      const toId = toCell ? nodeIdByCell.get(toCell.key) : null;
      if (!fromId || !toId) {
        gaps.push({ code: 'roadEdgeEndpointUnresolved', regionId: view.regionId, from: pair[0], to: pair[1] });
        continue;
      }
      addEdge(fromId, toId);
    }
  }
  if (declaredRoadEdges === 0) {
    gaps.push({ code: 'noRoadEdges', message: 'worldMap.regions[].roadEdges 为空，路网不会产出任何边' });
  }

  // 自动补边：把所有孤立节点/孤立连通块按最近距离连通，保证自动寻路可达
  let components = connectedComponents(nodes.map(node => node.id), edges);
  let guard = 0;
  while (components.length > 1 && guard < 500) {
    guard += 1;
    let best = null;
    for (let i = 0; i < components.length; i += 1) {
      for (let j = i + 1; j < components.length; j += 1) {
        for (const idA of components[i]) {
          for (const idB of components[j]) {
            const a = nodeById.get(idA);
            const b = nodeById.get(idB);
            if (!a?.position || !b?.position) continue;
            const distance = Math.hypot(
              Number(b.position.x) - Number(a.position.x),
              Number(b.position.y) - Number(a.position.y)
            );
            if (!best || distance < best.distance) {
              best = { i, j, a: idA, b: idB, distance };
            }
          }
        }
      }
    }
    if (!best) break;
    addEdge(best.a, best.b, { autoAttached: true });
    components = connectedComponents(nodes.map(node => node.id), edges);
  }

  return { nodes, edges, gaps };
}

/**
 * 旧工程迁移：把 variables.cityStates + 旧 worldLogic 手写节点转为 worldLocations 静态定义，
 * 并把城池动态字段搬到 variables.locationStates（不再保留 cityStates）。
 * 只在工程尚未有 worldLocations 时执行；迁移后由 buildWorldLogicFromLocations 重新生成拓扑。
 */
export function migrateLegacyProjectToLocations(project, { quests = null } = {}) {
  if (Array.isArray(project?.worldLocations) && project.worldLocations.length > 0) {
    const logic = buildWorldLogicFromLocations({ project, quests });
    project.worldLogic = { ...(project.worldLogic || {}), nodes: logic.nodes, edges: logic.edges };
    return { migrated: false, gaps: logic.gaps };
  }
  const regionIndexes = buildRegionIndexes(project);
  const oldLogic = project?.worldLogic || {};
  const oldNodes = Array.isArray(oldLogic.nodes) ? oldLogic.nodes : [];
  const oldNodeById = new Map(oldNodes.map(node => [String(node.id), node]));
  const oldCityStates = Array.isArray(project?.variables?.cityStates) ? project.variables.cityStates : [];
  const locations = [];
  const locationStates = [];
  const usedNodeIds = new Set();

  // 1) 城池：来自 variables.cityStates
  for (const city of oldCityStates) {
    if (!city?.id) continue;
    const token = sceneTokenFromCityId(city.id);
    const nodeId = token ? `city.${token}` : String(city.id);
    const oldNode = oldNodeById.get(nodeId);
    const sceneId = city.sceneId ? String(city.sceneId) : (token ? token.toUpperCase() : null);
    const location = {
      id: String(city.id),
      kind: CITY_LOCATION_KIND,
      name: String(city.name || oldNode?.name || city.id),
      factionId: city.factionId ?? oldNode?.ownerFactionId ?? null,
      nodeId
    };
    if (oldNode?.name && oldNode.name !== location.name) location.mapName = oldNode.name;
    if (sceneId) location.sceneId = sceneId;
    if (oldNode?.ref && typeof oldNode.ref === 'object') location.ref = clone(oldNode.ref);
    locations.push(location);
    usedNodeIds.add(nodeId);
    const state = {
      id: String(city.id),
      schemaVersion: city.schemaVersion ?? 2
    };
    for (const key of [
      'buildingLevel', 'resources', 'damageRatio', 'buildingDamage', 'morale',
      'damagePausedUntilDay', 'population', 'production', 'settledDay', 'status'
    ]) {
      if (city[key] !== undefined) state[key] = clone(city[key]);
    }
    if (city.factionId !== location.factionId && city.factionId !== undefined) {
      state.factionId = city.factionId;
    }
    locationStates.push(state);
  }

  // 2) 非城池据点：来自旧 worldLogic 手写节点
  for (const node of oldNodes) {
    const nodeId = String(node.id || '');
    if (!nodeId || usedNodeIds.has(nodeId)) continue;
    if (node.kind === CITY_LOCATION_KIND) continue;
    const context = normalizeWorldMapContext(regionIndexes, node.position, node.regionId);
    const config = {};
    for (const [key, value] of Object.entries(node)) {
      if (NODE_RESERVED_KEYS.has(key) || key === 'autoRevision' || key === 'source') continue;
      config[key] = clone(value);
    }
    const location = {
      id: nodeId,
      kind: String(node.kind || 'junction'),
      name: String(node.name || nodeId),
      cell: context ? [context.row, context.col] : undefined,
      regionId: context?.regionId,
      anchor: locationKindAnchor(node.kind)
    };
    if (location.kind === 'city') location.nodeId = nodeId;
    if (node.ownerFactionId != null) location.factionId = String(node.ownerFactionId);
    if (node.sceneId != null) location.sceneId = String(node.sceneId);
    if (node.ref && typeof node.ref === 'object') location.ref = clone(node.ref);
    if (Object.keys(config).length > 0) location.config = config;
    locations.push(location);
    usedNodeIds.add(nodeId);
    locationStates.push({ id: nodeId, ...defaultLocationState(location.kind), schemaVersion: 1 });
  }

  project.worldLocations = locations;
  project.variables = project.variables || {};
  project.variables.locationStates = locationStates;
  delete project.variables.cityStates;
  const logic = buildWorldLogicFromLocations({ project, quests });
  project.worldLogic = { ...oldLogic, nodes: logic.nodes, edges: logic.edges };
  return { migrated: true, gaps: logic.gaps, locations, locationStates };
}

function normalizeWorldMapContext(regionIndexes, position, regionId = null) {
  if (!position || !Number.isFinite(Number(position.x)) || !Number.isFinite(Number(position.y))) return null;
  const x = Number(position.x);
  const y = Number(position.y);
  const candidates = regionId
    ? regionIndexes.filter(view => view.regionId === regionId)
    : regionIndexes;
  for (const view of candidates) {
    const col = Math.floor(x / view.chunkWidth);
    const row = Math.floor(y / view.chunkHeight);
    if (row >= 0 && col >= 0 && row < view.rows && col < view.cols) {
      return { regionId: view.regionId, row, col };
    }
  }
  return null;
}

/** 运行时兼容迁移：旧存档若只有 cityStates，则迁移成 locationStates（GameLoader restore / 测试工厂复用）。 */
export function migrateLegacyBlackboardLocations(project, blackboardVars = null) {
  const vars = blackboardVars || {};
  if (Array.isArray(vars.locationStates)) {
    const next = { ...vars, locationStates: mergeLocationStates(project, vars.locationStates) };
    delete next.cityStates;
    return next;
  }
  const legacyCityStates = Array.isArray(vars.cityStates) ? vars.cityStates : [];
  if (legacyCityStates.length === 0 && !project?.worldLocations) return vars;
  const next = { ...vars };
  delete next.cityStates;
  if (!Array.isArray(project?.worldLocations) || project.worldLocations.length === 0) {
    const legacyProject = {
      ...project,
      variables: { ...(project?.variables || {}), cityStates: legacyCityStates }
    };
    const migrated = migrateLegacyProjectToLocations(legacyProject);
    next.locationStates = mergeLocationStates(
      { ...project, worldLocations: migrated.locations || [] },
      migrated.locationStates
    );
    return next;
  }
  next.locationStates = mergeLocationStates(project, legacyCityStates);
  return next;
}

export default buildWorldLogicFromLocations;
