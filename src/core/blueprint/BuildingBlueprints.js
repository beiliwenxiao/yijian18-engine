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
 * 建筑蓝图（Building Blueprint）数据模型与只读查询内核。
 *
 * 建筑蓝图是场景编辑器中的独立资产类型：描述某一类据点/建筑在某等级下的
 * 名称、蓝图类型、等级、需要资源、容量效果与内容布局；同类型按等级形成成长链。
 * 运行时不直接修改蓝图定义，只按类型 + 等级读取并据此结算升级。
 */

import {
  MIN_SITE_RADIUS,
  MIN_VERTEX_SPACING,
  DEFAULT_FENCE_GATE_LIMIT,
  resolveRingTemplateVertices,
  resolveRingTemplateGates,
  validateVertices
} from './BlueprintFenceGeometry.js';

export const BLUEPRINT_TYPES = Object.freeze(['camp', 'city', 'fortress', 'pass', 'bridge', 'building']);

export const BLUEPRINT_TYPE_LABELS = Object.freeze({
  camp: '营地',
  city: '城池',
  fortress: '要塞',
  pass: '关隘',
  bridge: '桥',
  building: '建筑'
});

/**
 * 各蓝图类型的等级上限（超出即禁止创建）：
 * 营地 L1 行军营地 / L2 军营 / L3 大营；L4（要塞化）仅预留、不实现，编辑器不提供创建入口。
 */
export const BLUEPRINT_TYPE_MAX_LEVELS = Object.freeze({
  camp: 3
});

/** 取某蓝图类型的等级上限；未声明的类型不设上限（返回 null）。 */
export function getBlueprintTypeMaxLevel(blueprintType) {
  const max = BLUEPRINT_TYPE_MAX_LEVELS[blueprintType];
  return Number.isFinite(Number(max)) && Number(max) >= 1 ? Math.floor(Number(max)) : null;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function positiveInt(value, fallback = 1) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

function nonNegativeInt(value, fallback = 0) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * 归一化需要资源表：
 * 接受 [{ itemId, quantity }] / [{ resource, amount }] / { 'resource.wood': 10 }
 * @returns {Array<{itemId:string, quantity:number}>}
 */
export function normalizeRequiredResources(raw) {
  const output = [];
  const push = (itemId, quantity) => {
    const id = typeof itemId === 'string' ? itemId.trim() : '';
    const qty = nonNegativeInt(quantity, 0);
    if (!id || qty <= 0) return;
    const existing = output.find(entry => entry.itemId === id);
    if (existing) existing.quantity += qty;
    else output.push({ itemId: id, quantity: qty });
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === 'string') continue;
      if (!isObject(entry)) continue;
      push(entry.itemId ?? entry.resource ?? entry.key, entry.quantity ?? entry.amount ?? entry.count);
    }
  } else if (isObject(raw)) {
    for (const [itemId, quantity] of Object.entries(raw)) push(itemId, quantity);
  }
  return output;
}

/**
 * 资源物品 id → 营地仓/粮账的资源键。
 * resource.wood → wood；currency.copper → copper；其余保留原 id（由调用方按库存键处理）。
 */
export function toCampResourceKey(itemId) {
  const id = String(itemId || '').trim();
  const resourceMatch = /^resource\.([a-z0-9_]+)$/i.exec(id);
  if (resourceMatch) return resourceMatch[1].toLowerCase();
  const currencyMatch = /^currency\.([a-z0-9_]+)$/i.exec(id);
  if (currencyMatch) return currencyMatch[1].toLowerCase();
  return id;
}

/**
 * 资源物品/配置 id → 账本短键（与 toCampResourceKey 同口径：resource.wood → wood，裸键原样返回）。
 * 供勘探经济 M4 的运输规划、紧急军粮资源白名单与采购接口统一使用。
 */
export function toLedgerResourceKey(itemId) {
  return toCampResourceKey(itemId);
}

/** 把需要资源列表转换为带资源键的结算条目。 */
export function resolveBlueprintCosts(requiredResources) {
  return normalizeRequiredResources(requiredResources).map(entry => ({
    itemId: entry.itemId,
    key: toCampResourceKey(entry.itemId),
    quantity: entry.quantity
  }));
}

/**
 * 归一化单个营型（fenceDefaults.shapes[]）：
 * id/label/preset/ringTemplate/style/gateCount；style/gateCount 缺省继承 fenceDefaults 顶层。
 */
function normalizeFenceShape(raw, index = 0) {
  if (!isObject(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const preset = typeof raw.preset === 'string' && raw.preset.trim() ? raw.preset.trim() : null;
  const label = typeof raw.label === 'string' && raw.label.trim()
    ? raw.label.trim()
    : (typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : (id || `shape${index + 1}`));
  const shape = {
    id,
    label,
    ringTemplate: isObject(raw.ringTemplate) ? clone(raw.ringTemplate) : null
  };
  if (preset) shape.preset = preset;
  const style = typeof raw.style === 'string' && raw.style.trim() ? raw.style.trim() : null;
  if (style) shape.style = style;
  const gateCount = raw.gateCount != null && Number.isFinite(Number(raw.gateCount))
    ? Math.max(1, Math.floor(Number(raw.gateCount)))
    : null;
  if (gateCount != null) shape.gateCount = gateCount;
  return shape;
}

/** 归一化默认栅栏/营门配置（style 素材键、gateCount 营门数、shapes 营型列表）。 */
export function normalizeFenceDefaults(raw) {
  if (!isObject(raw)) return null;
  const style = typeof raw.style === 'string' && raw.style.trim() ? raw.style.trim() : null;
  const gateCount = raw.gateCount != null ? Math.max(1, positiveInt(raw.gateCount, 1)) : null;
  const hasShapes = Array.isArray(raw.shapes);
  const shapes = hasShapes
    ? raw.shapes.map((entry, index) => normalizeFenceShape(entry, index)).filter(Boolean)
    : null;
  if (!style && gateCount == null && (!shapes || shapes.length === 0)) return null;
  const output = {
    ...sourceWithoutKeys(raw, ['style', 'gateCount', 'shapes', 'ringTemplate']),
    style,
    gateCount
  };
  if (shapes) output.shapes = shapes;
  return output;
}

function sourceWithoutKeys(source, keys) {
  const output = {};
  for (const [key, value] of Object.entries(source || {})) {
    if (!keys.includes(key)) output[key] = value;
  }
  return output;
}

/** 归一化人员/岗位默认配置：支持 [{ role, count }] 或 { worker: 2 }。 */
export function normalizeStaff(raw) {
  const list = [];
  const push = (role, count) => {
    const id = typeof role === 'string' ? role.trim() : '';
    const qty = nonNegativeInt(count, 0);
    if (!id || qty <= 0) return;
    const existing = list.find(entry => entry.role === id);
    if (existing) existing.count += qty;
    else list.push({ role: id, count: qty });
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!isObject(entry)) continue;
      push(entry.role ?? entry.id ?? entry.key, entry.count ?? entry.quantity ?? entry.amount);
    }
  } else if (isObject(raw)) {
    for (const [role, count] of Object.entries(raw)) push(role, count);
  }
  return list;
}

/** 归一化蓝图前置条件 [{ path, op, value }]，op 支持 equals/notEquals/in/gte/lte/exists。 */
export function normalizeRequires(raw) {
  const allowedOps = new Set(['equals', 'notEquals', 'in', 'gte', 'lte', 'exists']);
  const list = [];
  const entries = Array.isArray(raw) ? raw : [];
  for (const entry of entries) {
    if (!isObject(entry)) continue;
    const path = typeof entry.path === 'string' ? entry.path.trim() : '';
    if (!path) continue;
    const op = allowedOps.has(entry.op) ? entry.op : 'equals';
    const condition = { path, op };
    if (op === 'in') condition.value = Array.isArray(entry.value) ? clone(entry.value) : [entry.value];
    else if (op === 'exists') condition.value = entry.value !== false;
    else condition.value = entry.value;
    list.push(condition);
  }
  return list;
}

/** 归一化容量/效果字段（保持缺省为空对象，便于调用方按缺省回退）。 */
function normalizeCapacity(raw) {
  const source = isObject(raw) ? raw : {};
  return {
    food: raw?.food != null ? nonNegativeInt(raw.food, 0) : null,
    garrison: raw?.garrison != null ? nonNegativeInt(raw.garrison, 0) : null,
    ...source
  };
}

/**
 * 归一化单条蓝图定义。
 * 兼容旧的场景模板结构：内容可放在 scene 或 content，meta 里可带 campAnchor 等。
 */
export function normalizeBlueprint(raw, fallbackId = '') {
  const source = isObject(raw) ? raw : {};
  const id = String(source.id || fallbackId || '').trim();
  if (!id) throw new TypeError('BuildingBlueprint requires id');
  const blueprintType = BLUEPRINT_TYPES.includes(source.blueprintType)
    ? source.blueprintType
    : (BLUEPRINT_TYPES.includes(source.type) ? source.type : 'building');
  const scene = isObject(source.scene) ? clone(source.scene)
    : (isObject(source.content) ? clone(source.content) : null);
  const effects = isObject(source.effects) ? clone(source.effects) : null;
  return {
    id,
    name: String(source.name || id),
    blueprintType,
    level: positiveInt(source.level, 1),
    description: String(source.description || ''),
    requiredResources: normalizeRequiredResources(source.requiredResources || source.costs),
    capacity: normalizeCapacity(source.capacity),
    effects,
    fenceDefaults: normalizeFenceDefaults(source.fenceDefaults),
    staff: normalizeStaff(source.staff),
    requires: normalizeRequires(source.requires),
    scene,
    meta: {
      ...(isObject(source.meta) ? clone(source.meta) : {}),
      ...(isObject(source.scene?.meta) ? clone(source.scene.meta) : {})
    }
  };
}

/** 归一化整个蓝图配置对象（数组或 { blueprints }）。 */
export function normalizeBlueprintConfig(raw) {
  const source = Array.isArray(raw) ? { blueprints: raw }
    : (isObject(raw) ? raw : { blueprints: [] });
  const seen = new Set();
  const blueprints = [];
  for (let index = 0; index < (source.blueprints || []).length; index += 1) {
    const entry = source.blueprints[index];
    let normalized;
    try {
      normalized = normalizeBlueprint(entry, `blueprint.${index + 1}`);
    } catch (error) {
      continue;
    }
    if (seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    blueprints.push(normalized);
  }
  blueprints.sort((a, b) => (
    (BLUEPRINT_TYPES.indexOf(a.blueprintType) - BLUEPRINT_TYPES.indexOf(b.blueprintType))
    || (a.level - b.level)
    || a.id.localeCompare(b.id)
  ));
  return { schemaVersion: nonNegativeInt(source.schemaVersion, 1), blueprints };
}

/** 评估单条蓝图前置条件（conditionRoot 为 storyState 等条件根；支持 story. 前缀自动剥离）。 */
export function evaluateBlueprintRequires(requires, conditionRoot = {}) {
  const results = [];
  for (const condition of normalizeRequires(requires)) {
    const rawPath = String(condition.path || '');
    const path = rawPath.startsWith('story.') ? rawPath.slice('story.'.length) : rawPath;
    let current = conditionRoot;
    for (const segment of path.split('.').filter(Boolean)) {
      current = current && typeof current === 'object' ? current[segment] : undefined;
    }
    const actual = current;
    let met = false;
    switch (condition.op) {
      case 'exists': met = condition.value === false ? actual === undefined : actual !== undefined; break;
      case 'notEquals': met = actual !== condition.value; break;
      case 'in': met = Array.isArray(condition.value) && condition.value.includes(actual); break;
      case 'gte': met = Number(actual) >= Number(condition.value); break;
      case 'lte': met = Number(actual) <= Number(condition.value); break;
      case 'equals':
      default: met = actual === condition.value; break;
    }
    results.push({ ...condition, actual, met });
  }
  return results;
}

/**
 * 建筑蓝图资产校验（编辑器保存前 / 运行时加载期可复用）。
 * @param {Object} raw 蓝图定义（可未归一化）
 * @param {{existing?:Array<Object>, itemIds?:Set<string>|Array<string>|null, buildingIds?:Set<string>|Array<string>|null, currentId?:string|null}} [options]
 * @returns {{ok:boolean, errors:string[], warnings:string[], blueprint:Object|null}}
 */
export function validateBlueprintDefinition(raw, {
  existing = [],
  itemIds = null,
  buildingIds = null,
  currentId = null
} = {}) {
  const errors = [];
  const warnings = [];
  let blueprint = null;
  try {
    blueprint = normalizeBlueprint(raw, raw?.id || '');
  } catch (error) {
    return { ok: false, errors: [error?.message || 'invalidBlueprint'], warnings, blueprint: null };
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(blueprint.id)) errors.push('蓝图 ID 只能包含字母、数字、下划线、点与短横线');
  if (!blueprint.name) errors.push('蓝图名称不能为空');
  if (!BLUEPRINT_TYPES.includes(blueprint.blueprintType)) errors.push(`未知蓝图类型：${blueprint.blueprintType}`);
  if (!Number.isFinite(Number(blueprint.level)) || Number(blueprint.level) < 1) errors.push('蓝图等级必须为 >=1 的整数');
  const typeMaxLevel = getBlueprintTypeMaxLevel(blueprint.blueprintType);
  if (typeMaxLevel != null && blueprint.level > typeMaxLevel) {
    errors.push(`${BLUEPRINT_TYPE_LABELS[blueprint.blueprintType] || blueprint.blueprintType}蓝图最高 L${typeMaxLevel}（L${typeMaxLevel + 1} 仅预留，禁止创建）`);
  }
  const others = (Array.isArray(existing) ? existing : []).filter(entry => entry && entry.id !== (currentId || blueprint.id));
  if (others.some(entry => entry.id === blueprint.id)) errors.push(`蓝图 ID 已存在：${blueprint.id}`);
  const sameLevel = others.find(entry => entry.blueprintType === blueprint.blueprintType && Math.max(1, Math.floor(Number(entry.level) || 1)) === blueprint.level);
  if (sameLevel) errors.push(`同类型同等级已存在蓝图：「${sameLevel.name}」（${sameLevel.id}）`);
  const itemSet = itemIds instanceof Set ? itemIds : (Array.isArray(itemIds) ? new Set(itemIds) : null);
  const buildingSet = buildingIds instanceof Set ? buildingIds : (Array.isArray(buildingIds) ? new Set(buildingIds) : null);
  // 原始资源条目先行校验（归一化会静默丢弃非法条目——quantity<=0/缺 id 不能被吞掉）
  const rawResources = Array.isArray(raw?.requiredResources) ? raw.requiredResources : (Array.isArray(raw?.costs) ? raw.costs : []);
  for (const entry of rawResources) {
    const itemId = typeof entry?.itemId === 'string' && entry.itemId.trim()
      ? entry.itemId.trim()
      : (typeof entry?.resource === 'string' && entry.resource.trim() ? entry.resource.trim() : '');
    const quantity = Math.floor(Number(entry?.quantity ?? entry?.amount ?? entry?.count));
    if (!itemId) errors.push('需要资源缺少物品 ID');
    if (!Number.isFinite(quantity) || quantity <= 0) errors.push(`需要资源 ${itemId || '?'} 数量必须大于 0`);
  }
  for (const entry of blueprint.requiredResources) {
    if (!entry.itemId) errors.push('需要资源缺少物品 ID');
    if (entry.quantity <= 0) errors.push(`需要资源 ${entry.itemId} 数量必须大于 0`);
    if (itemSet && itemSet.size > 0 && !itemSet.has(entry.itemId)) errors.push(`需要资源不存在于物品库：${entry.itemId}`);
  }
  // 蓝图布局对象引用校验：布局里的建筑/物品 ref 必须都在内容库中（蓝图的建筑都要在内容库有定义）
  if (itemSet || buildingSet) {
    const missingBuildings = new Set();
    const missingItems = new Set();
    for (const layer of blueprint.scene?.layers || []) {
      const objects = Array.isArray(layer?.objects) ? layer.objects : [];
      for (const object of objects) {
        if (!object || object.type !== 'ref') continue;
        const ref = typeof object.ref === 'string' ? object.ref.trim() : '';
        if (!ref) continue;
        if (object.kind === 'building') {
          if (buildingSet && !buildingSet.has(ref)) missingBuildings.add(ref);
        } else if (object.kind === 'item') {
          if (itemSet && !itemSet.has(ref)) missingItems.add(ref);
        }
      }
    }
    for (const ref of missingBuildings) errors.push(`蓝图引用的建筑不存在于内容库：${ref}`);
    for (const ref of missingItems) errors.push(`蓝图引用的物品不存在于内容库：${ref}`);
  }
  if (blueprint.capacity.food != null && !(Number(blueprint.capacity.food) >= 0)) errors.push('基础粮草上限不能为负数');
  if (blueprint.capacity.garrison != null && !(Number(blueprint.capacity.garrison) >= 0)) errors.push('基础驻军上限不能为负数');
  const effects = blueprint.effects || {};
  if (effects.unlockedStations != null && !Array.isArray(effects.unlockedStations)) errors.push('effects.unlockedStations 必须为数组');
  if (blueprint.fenceDefaults?.style && typeof blueprint.fenceDefaults.style !== 'string') errors.push('默认栅栏材质必须为字符串');
  if (blueprint.fenceDefaults?.gateCount != null && !(Number(blueprint.fenceDefaults.gateCount) >= 1)) errors.push('默认营门数量必须 >=1');
  const rawFence = isObject(raw?.fenceDefaults) ? raw.fenceDefaults : null;
  if (rawFence?.style != null && typeof rawFence.style !== 'string') errors.push('默认栅栏材质必须为字符串');
  if (rawFence?.gateCount != null && !(Number(rawFence.gateCount) >= 1)) errors.push('默认营门数量必须 >=1');
  if (Array.isArray(rawFence?.shapes)) {
    const rawShapes = rawFence.shapes;
    if (rawShapes.length === 0) errors.push('营地蓝图至少需要定义 1 个营型（fenceDefaults.shapes）');
    const seenShapeIds = new Set();
    rawShapes.forEach((entry, index) => {
      if (!isObject(entry)) {
        errors.push(`第 ${index + 1} 个营型必须为对象`);
        return;
      }
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      const label = typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : '';
      const shapeName = label || id || `#${index + 1}`;
      if (!id) errors.push(`第 ${index + 1} 个营型缺少 id`);
      else if (seenShapeIds.has(id)) errors.push(`营型 id 重复：${id}`);
      else seenShapeIds.add(id);
      if (!label) errors.push(`营型「${shapeName}」缺少显示名 label`);
      if (entry.preset != null && typeof entry.preset !== 'string') errors.push(`营型「${shapeName}」preset 必须为字符串`);
      if (entry.style != null && typeof entry.style !== 'string') errors.push(`营型「${shapeName}」材质必须为字符串`);
      if (entry.gateCount != null && !(Number(entry.gateCount) >= 1)) errors.push(`营型「${shapeName}」门数必须 >=1`);
      const template = entry.ringTemplate;
      if (!isObject(template)) {
        errors.push(`营型「${shapeName}」缺少 ringTemplate`);
        return;
      }
      const vertices = resolveRingTemplateVertices(template, { center: { x: 0, y: 0 }, radius: MIN_SITE_RADIUS });
      if (!vertices || validateVertices(vertices) !== null) {
        errors.push(`营型「${shapeName}」环模板无效（顶点不足或缩放到最小选址半径后间距 < ${MIN_VERTEX_SPACING}px）`);
        return;
      }
      const rawGates = template.gates;
      const sanitizedGates = resolveRingTemplateGates(template, vertices.length, {
        gateLimit: DEFAULT_FENCE_GATE_LIMIT
      });
      if (!Array.isArray(rawGates) || rawGates.length === 0) {
        errors.push(`营型「${shapeName}」缺少有效门位 gates`);
      } else if (sanitizedGates.length !== rawGates.length || sanitizedGates.length === 0) {
        errors.push(`营型「${shapeName}」门位 gates 存在越界/重复或超过 ${DEFAULT_FENCE_GATE_LIMIT} 门上限`);
      }
    });
  }
  for (const entry of blueprint.staff) {
    if (!entry.role) errors.push('人员/岗位缺少角色名');
    if (!(entry.count > 0)) errors.push(`人员/岗位 ${entry.role || '?'} 人数必须大于 0`);
  }
  if (!Array.isArray(blueprint.scene?.layers)) errors.push('缺少布局内容（scene.layers）');
  if (blueprint.blueprintType === 'camp') {
    const anchor = blueprint.scene?.meta?.campAnchor;
    if (!anchor || !Number.isFinite(Number(anchor.x)) || !Number.isFinite(Number(anchor.y))) {
      errors.push('营地蓝图缺少内容原点 meta.campAnchor');
    }
  }
  // 等级链断档警告（不阻断）
  const levels = [...new Set(others
    .filter(entry => entry.blueprintType === blueprint.blueprintType)
    .map(entry => Math.max(1, Math.floor(Number(entry.level) || 1)))
    .concat([blueprint.level]))].sort((a, b) => a - b);
  const maxLevel = levels[levels.length - 1] || 1;
  const missing = [];
  for (let level = 1; level <= maxLevel; level += 1) if (!levels.includes(level)) missing.push(level);
  if (missing.length > 0) warnings.push(`等级链缺 L${missing.join('/L')}`);
  if (!blueprint.description) warnings.push('蓝图描述为空');
  return { ok: errors.length === 0, errors, warnings, blueprint };
}

/** 建筑蓝图只读注册表：按 id / 类型 / 等级查询。 */
export class BuildingBlueprintRegistry {
  constructor(config = null) {
    const normalized = normalizeBlueprintConfig(config);
    this.blueprints = normalized.blueprints;
    this._byId = new Map(this.blueprints.map(entry => [entry.id, entry]));
  }

  list() {
    return this.blueprints.slice();
  }

  get(id) {
    return this._byId.get(String(id || '')) || null;
  }

  listByType(blueprintType) {
    return this.blueprints.filter(entry => entry.blueprintType === blueprintType);
  }

  getByTypeLevel(blueprintType, level) {
    const target = positiveInt(level, 1);
    return this.listByType(blueprintType).find(entry => entry.level === target) || null;
  }

  getNext(blueprintType, level) {
    const current = positiveInt(level, 1);
    const candidates = this.listByType(blueprintType)
      .filter(entry => entry.level > current)
      .sort((a, b) => a.level - b.level);
    return candidates[0] || null;
  }

  getMaxLevel(blueprintType) {
    return this.listByType(blueprintType).reduce((max, entry) => Math.max(max, entry.level), 0);
  }
}

/** 快速创建注册表（兼容 project.buildingBlueprints 直接是数组或对象）。 */
export function createBlueprintRegistry(source) {
  if (source instanceof BuildingBlueprintRegistry) return source;
  return new BuildingBlueprintRegistry(source);
}
