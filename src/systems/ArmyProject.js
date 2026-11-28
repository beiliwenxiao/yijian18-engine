/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * ArmyProject - 军团信息共享投影（纯函数模块）
 *
 * 场景军团详情面板（ArmyDetailPanel）与大地图军团浮层（WorldMapPanel）共用同一份
 * 聚合口径：兵力构成（armies 定义）+ 存活（entityStore 扫描）+ 当前状态（ArmyCommandSystem
 * 运行态）+ 主将 + 粮道三态（WorldRouteLayer 敌我判定，纯读不入档）。
 * 两处各自渲染，数据只此一份，防投影逻辑漂移。
 *
 * 粮道判定语义（粮道一期）：
 * - 畅通：军团 → 最近己方补给点（城/营）的路径节点全为己方；
 * - 受威胁：路径畅通但邻接敌占节点，或敌军团贴近军团当前位置；
 * - 被切断：路径必穿敌占节点 / 无路可达 / 附近没有己方补给点。
 */

import { COMPANION_ARMY_ID } from './CompanionSquadSystem.js';

/** 姿态显示名（五档预设之外补充剧情专用键）。 */
export const ARMY_STANCE_LABELS = Object.freeze({
  escort: '跟随', assault: '全速进攻', hold: '原地防守', advance: '缓慢推进',
  charge: '冲锋', retreat: '稳步撤退', rescue: '抢救伤员', garrison: '驻防', flee: '快速逃命'
});

/**
 * 军团战略指令（与大地图 armyOrders 同键同文案：进攻/防守/运输/移动/扎营）。
 * 场景军团详情面板按钮与大地图指令环共用此清单；transport 本期占位（置灰）。
 */
export const ARMY_STRATEGIC_COMMANDS = Object.freeze([
  { key: 'attack', label: '进攻', stance: 'assault' },
  { key: 'defend', label: '防守', stance: 'garrison' },
  { key: 'transport', label: '运输', disabled: true },
  { key: 'move', label: '移动' },
  { key: 'camp', label: '扎营' }
]);

/** 粮道三态。 */
export const SUPPLY_LANE_STATUS = Object.freeze({
  OPEN: 'open',
  THREATENED: 'threatened',
  CUT: 'cut'
});

/** 粮道状态显示名。 */
export const SUPPLY_LANE_LABELS = Object.freeze({
  open: '畅通',
  threatened: '受威胁',
  cut: '被切断'
});

/** 「敌军团贴近」判定半径（世界单位；逻辑节点间距约 1280，取 ~0.7 间距）。 */
const SUPPLY_LANE_THREAT_RADIUS = 900;
/** 军团吸附最近逻辑节点的最大距离（超出视为不邻网，粮道未知）。 */
const SUPPLY_LANE_ATTACH_RADIUS = 1600;
/** 补给点节点类别（归属城池/营寨）。 */
const SUPPLY_NODE_KINDS = new Set(['city', 'camp', 'granary']);

function ownerIsEnemy(routeLayer, nodeId, factionId) {
  if (factionId == null) return false;
  const owner = routeLayer.getOwner?.(String(nodeId));
  return owner != null && String(owner) !== String(factionId);
}

/**
 * 兵力构成：armies 定义按兵种聚合（兼容新 `units[]` 摊平与旧 `squads[]` 结构）。
 * @returns {{units: Array<{ref:string,label:string,count:number}>, capacity:number}}
 */
export function aggregateArmyDefinition(armyDef, { enemies = null } = {}) {
  const unitCounts = new Map();
  let capacity = 0;
  const rows = [];
  if (Array.isArray(armyDef?.units)) rows.push(...armyDef.units);
  for (const squad of Array.isArray(armyDef?.squads) ? armyDef.squads : []) {
    if (Array.isArray(squad?.units)) rows.push(...squad.units);
  }
  for (const unit of rows) {
    const count = Math.max(0, Math.floor(Number(unit?.count) || 0));
    capacity += count;
    if (!unit?.ref) continue;
    const ref = String(unit.ref);
    unitCounts.set(ref, (unitCounts.get(ref) || 0) + count);
  }
  const units = [...unitCounts.entries()].map(([ref, count]) => ({
    ref,
    label: enemies?.get?.(ref)?.name || ref,
    count
  }));
  return { units, capacity };
}

/**
 * 存活 + 当前姿态：扫编制成员（阵亡/濒死不计），取首个 commandState.stance。
 * @returns {{alive:number, stance:string|null}}
 */
export function countArmyRoster(entityStore, armyId) {
  let alive = 0;
  let stance = null;
  for (const entity of entityStore?.all || []) {
    if (entity?.isDead === true || entity?.isDying === true) continue;
    const member = entity?.getComponent?.('squadMember');
    if (member?.armyId !== armyId) continue;
    alive += 1;
    stance = stance || entity?.getComponent?.('commandState')?.stance || null;
  }
  return { alive, stance };
}

/**
 * 当前状态文本（ArmyCommandSystem 运行态优先级：行军 > 建造 > 军令 > 姿态）。
 */
export function describeArmyRuntime(armyCommandSystem, armyId, stance, labels = ARMY_STANCE_LABELS) {
  let stateText = labels[stance] || '待命';
  const system = armyCommandSystem;
  if (!system) return stateText;
  if (system.marchMission?.armyId === armyId && system.marchMission.done !== true) {
    stateText = '行军中';
  } else if (system.constructionJob?.phase) {
    stateText = `建造中 ${Math.ceil(Math.max(0, Number(system.constructionJob.countdown) || 0))}s`;
  } else if (system.activeOrder && system.activeOrder.done !== true) {
    stateText = `执行军令 ${Math.ceil(Math.max(0, Number(system.activeOrder.countdown) || 0))}s`;
  }
  return stateText;
}

/**
 * 主将文本：commander.heroId → heroes 库名；type==='player' → 玩家亲自统领；
 * 其余回退 commander.name / armies 定义 owner。owner 为 id（如 zhangjiao）时
 * 经 heroes/npcs/enemies 注册表解析中文名（精确 id 优先，其次唯一后缀匹配），
 * 解析不到才显示原始 id——主将名必须是中文，无中文的可在内容库 NPC 页补 name。
 */
export function resolveCommanderText(armyDef, {
  heroes = null,
  npcs = null,
  enemies = null,
  fallbackPlayer = '玩家亲自统领'
} = {}) {
  const commander = armyDef?.commander || null;
  const heroId = commander?.heroId != null ? String(commander.heroId) : null;
  if (heroId && heroId !== 'player') {
    const heroName = heroes?.get?.(heroId)?.name;
    return String(heroName || heroId);
  }
  if (commander?.type === 'player') return String(fallbackPlayer);
  if (commander?.name) return String(commander.name);
  const owner = armyDef?.owner != null ? String(armyDef.owner) : '';
  if (owner && owner !== 'player') {
    const resolved = resolveOwnerName(owner, { heroes, npcs, enemies });
    if (resolved) return resolved;
    return owner;
  }
  return String(owner || '——');
}

/** owner id → 中文姓名：heroes/npcs/enemies 精确 id 查找，其次唯一后缀（`.zhangjiao`）匹配。 */
function resolveOwnerName(ownerId, { heroes = null, npcs = null, enemies = null } = {}) {
  const registries = [heroes, npcs, enemies];
  for (const registry of registries) {
    const entry = registry?.get?.(ownerId);
    if (entry?.name) return String(entry.name);
  }
  const suffix = `.${ownerId}`;
  for (const registry of registries) {
    const matches = [];
    for (const entry of registry?.all?.() || []) {
      if (typeof entry?.id === 'string' && entry.id.endsWith(suffix) && entry.name) {
        matches.push(String(entry.name));
      }
    }
    if (matches.length === 1) return matches[0];
  }
  return null;
}

/**
 * 亲卫队存活数（entityStore 扫描 squadMember.armyId='companion'，阵亡/濒死不计）。
 * @returns {number}
 */
export function countCompanionAlive(entityStore) {
  let alive = 0;
  for (const entity of entityStore?.all || []) {
    if (entity?.isDead === true || entity?.isDying === true) continue;
    if (entity?.getComponent?.('squadMember')?.armyId === COMPANION_ARMY_ID) alive += 1;
  }
  return alive;
}

/**
 * 军团按兵种（placement ref）统计存活实体：templateId/definitionId/contentId 命中 ref 计数。
 * @returns {Map<string, number>}
 */
export function countArmyUnitsByRef(entityStore, armyId, refs = []) {
  const counts = new Map(refs.map(ref => [String(ref), 0]));
  for (const entity of entityStore?.all || []) {
    if (entity?.isDead === true || entity?.isDying === true) continue;
    if (entity?.getComponent?.('squadMember')?.armyId !== armyId) continue;
    const ref = String(entity?.templateId || entity?.definitionId || entity?.contentId || '');
    if (counts.has(ref)) counts.set(ref, counts.get(ref) + 1);
  }
  return counts;
}

/**
 * 场景军团详情投影（ArmyDetailPanel 数据源；剧情协调器共用）。
 *
 * 兵力口径（亲卫并入）：xx = 军团存活 + 亲卫队存活；yy = 统兵总兵力 = 100 × 亲卫队上限
 * （如亲卫上限 10 人则可统兵 1000），亲卫队兵力计入总兵力。
 * 传入 companionSquadSystem 时启用该口径，否则回退编制定义容量（大地图浮层不受影响）。
 *
 * @returns {Object|null} {name, commanderText, units, alive, capacity, stateText, stance, stances}
 */
export function projectArmyInfo(armyId, {
  registries = null,
  entityStore = null,
  armyCommandSystem = null,
  companionSquadSystem = null,
  playerName = null
} = {}) {
  const system = armyCommandSystem;
  const def = registries?.armies?.get?.(armyId);
  if (!system || !def) return null;
  const { units, capacity } = aggregateArmyDefinition(def, { enemies: registries?.enemies || null });
  const { alive, stance } = countArmyRoster(entityStore, armyId);
  const guardAlive = countCompanionAlive(entityStore);
  const guardCapacity = Number(companionSquadSystem?.getCapacity?.());
  const totalAlive = alive + guardAlive;
  const totalCapacity = guardCapacity > 0 ? guardCapacity * 100 : capacity;
  // 兵力构成（详情面板模式）：亲卫队行 + 军团按兵种存活计数（避免亲卫与编制定义双重计数）
  const liveRefs = companionSquadSystem
    ? countArmyUnitsByRef(entityStore, armyId, units.map(unit => unit.ref))
    : null;
  const unitRows = companionSquadSystem
    ? [
      ...(guardAlive > 0 ? [{ ref: COMPANION_ARMY_ID, label: '亲卫队', count: guardAlive }] : []),
      ...units
        .map(unit => ({ ref: unit.ref, label: unit.label, count: liveRefs.get(unit.ref) || 0 }))
        .filter(unit => unit.count > 0)
    ]
    : units;
  return {
    name: def.name || armyId,
    commanderText: resolveCommanderText(def, {
      heroes: registries?.heroes || null,
      npcs: registries?.npcs || null,
      enemies: registries?.enemies || null,
      fallbackPlayer: playerName || '玩家亲自统领'
    }),
    units: unitRows,
    alive: totalAlive,
    capacity: totalCapacity,
    stateText: describeArmyRuntime(system, armyId, stance),
    stance,
    stances: ARMY_STRATEGIC_COMMANDS.map(command => ({
      key: command.key,
      label: command.label,
      disabled: command.disabled === true,
      active: command.stance != null && command.stance === stance
    }))
  };
}

/**
 * 粮道三态判定（纯读，不入档）：军团位置 → 最近己方补给点（城/营）的路径检查。
 * 通行口径继承 routeLayer.moverFactionId（一期以玩家阵营的通行快照为准）。
 * @returns {{status:'open'|'threatened'|'cut', viaNodeName:string, pathNodeIds?:string[]}|null}
 *          pathNodeIds = 军团→补给点的路径节点 id（cut 无路径或无补给点时缺省）；数据不足返回 null
 */
export function evaluateSupplyLane({
  position = null,
  factionId = null,
  routeLayer = null,
  armyStates = [],
  threatRadius = SUPPLY_LANE_THREAT_RADIUS
} = {}) {
  if (!routeLayer
    || typeof routeLayer.getOwner !== 'function'
    || typeof routeLayer.shortestPath !== 'function'
    || factionId == null
    || !Number.isFinite(Number(position?.x))
    || !Number.isFinite(Number(position?.y))) {
    return null;
  }
  const point = { x: Number(position.x), y: Number(position.y) };
  // 军团吸附最近逻辑节点（作为路径起点；不邻网视为粮道未知）
  const attach = routeLayer.findNearestNode?.(point, { maxDistance: SUPPLY_LANE_ATTACH_RADIUS });
  if (!attach?.nodeId) return null;
  // 最近己方补给点（城/营）
  let target = null;
  for (const node of routeLayer.nodes?.values?.() || []) {
    if (!node?.id || !SUPPLY_NODE_KINDS.has(node.kind)) continue;
    const owner = routeLayer.getOwner(String(node.id));
    if (owner == null || String(owner) !== String(factionId)) continue;
    const x = Number(node.position?.x);
    const y = Number(node.position?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const distance = Math.hypot(x - point.x, y - point.y);
    if (!target || distance < target.distance) {
      target = { id: String(node.id), name: node.name || String(node.id), distance };
    }
  }
  if (!target) return { status: SUPPLY_LANE_STATUS.CUT, viaNodeName: '' };
  const finish = { status: SUPPLY_LANE_STATUS.CUT, viaNodeName: target.name };
  const path = routeLayer.shortestPath(String(attach.nodeId), target.id);
  if (!path?.ok || !Array.isArray(path.nodeIds) || path.nodeIds.length === 0) return finish;
  // 路径穿敌占节点 = 被切断（仍返回路径，供大地图画红色断线）
  for (const nodeId of path.nodeIds) {
    if (ownerIsEnemy(routeLayer, nodeId, factionId)) {
      return { ...finish, pathNodeIds: [...path.nodeIds] };
    }
  }
  // 路径节点邻接敌占节点 = 受威胁
  const snapshot = routeLayer.getSnapshot?.();
  let threatened = false;
  for (const nodeId of path.nodeIds) {
    for (const step of snapshot?.adjacency?.get?.(String(nodeId)) || []) {
      if (ownerIsEnemy(routeLayer, step.to, factionId)) {
        threatened = true;
        break;
      }
    }
    if (threatened) break;
  }
  if (threatened) {
    return { status: SUPPLY_LANE_STATUS.THREATENED, viaNodeName: target.name, pathNodeIds: [...path.nodeIds] };
  }
  // 敌军团贴近军团当前位置 = 受威胁
  const radius = Math.max(0, Number(threatRadius) || SUPPLY_LANE_THREAT_RADIUS);
  for (const army of Array.isArray(armyStates) ? armyStates : []) {
    if (army?.kind !== 'army' || army.factionId == null) continue;
    if (String(army.factionId) === String(factionId)) continue;
    const x = Number(army.position?.x);
    const y = Number(army.position?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (Math.hypot(x - point.x, y - point.y) <= radius) {
      return { status: SUPPLY_LANE_STATUS.THREATENED, viaNodeName: target.name, pathNodeIds: [...path.nodeIds] };
    }
  }
  return { status: SUPPLY_LANE_STATUS.OPEN, viaNodeName: target.name, pathNodeIds: [...path.nodeIds] };
}

/**
 * 存粮可支天数（FoodLedgerSystem.queryDays 薄封装；账本无此军团返回 null）。
 * days 为 Infinity 时表示零日耗（存粮充足），由表现层自行措辞。
 * @returns {{days:number|null, food:number, upkeep:number, state:string}|null}
 */
export function querySupplyDays(ledger, armyId) {
  const result = ledger?.queryDays?.(String(armyId || ''));
  if (!result?.ok) return null;
  const days = Number(result.days);
  return {
    days: Number.isFinite(days) ? days : Infinity,
    food: Math.max(0, Number(result.food) || 0),
    upkeep: Math.max(0, Number(result.upkeep) || 0),
    state: result.state || null
  };
}
