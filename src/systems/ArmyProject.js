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
 * 场景军团面板（LegionPanel）与大地图军团浮层（WorldMapPanel）共用同一份
 * 聚合口径：兵力构成（armies 定义）+ 存活（entityStore 扫描）+ 当前状态（ArmyCommandSystem
 * 运行态）+ 主将 + 粮道三态（WorldRouteLayer 敌我判定，纯读不入档）。
 * 两处各自渲染，数据只此一份，防投影逻辑漂移。
 *
 * 粮道判定语义（粮道一期）：
 * - 畅通：军团 → 最近己方补给点（城/营）的路径节点全为己方；
 * - 受威胁：路径畅通但邻接敌占节点，或敌军团贴近军团当前位置；
 * - 被切断：路径必穿敌占节点 / 无路可达 / 附近没有己方补给点。
 */

/** 姿态显示名（战场指挥五档与名册 COMPANION_STANCES 同步；另含剧情/AI 专用键）。 */
export const ARMY_STANCE_LABELS = Object.freeze({
  escort: '跟随将领', assault: '全军进攻', hold: '原地防守', advance: '缓慢推进',
  charge: '骑兵冲锋', retreat: '全军撤退', rescue: '抢救伤员', garrison: '驻防', flee: '快速逃命',
  ambush: '埋伏'
});

/**
 * 出征二级军令（模块 15：军团军令一级「出征」的六个子项）。
 * 键与 ArmyOrderSystem 同键；行军为默认项（不选子项直接松开 = 行军）。
 */
export const ARMY_EXPEDITION_COMMANDS = Object.freeze([
  { key: 'move', label: '行军' },
  { key: 'attack', label: '攻击' },
  { key: 'ambush', label: '伏兵' },
  { key: 'assault', label: '攻城' },
  { key: 'siege', label: '围城' },
  { key: 'raid', label: '劫掠' }
]);

/**
 * 语义化意图展示元数据（模块 15 · M15-1/M15-2 共用）：
 * 悬停意图预览、手柄军队模式军旗光标、触屏轮盘共用同一套图标 + 文案。
 * key 与 ArmyCommandSystem.orderIntent 的 intent 字段一致。
 */
export const ARMY_INTENT_META = Object.freeze({
  assault: Object.freeze({ glyph: '⚔', label: '突击', color: '#ff7a59' }),
  hold: Object.freeze({ glyph: '⚑', label: '移动驻守', color: '#5fd38d' }),
  regroup: Object.freeze({ glyph: '❖', label: '跟随', color: '#6fb7ff' }),
  rescue: Object.freeze({ glyph: '✚', label: '抢救', color: '#ffd166' })
});

/**
 * 军团军令（战略层一级 4 项，模块 15）：出征（二级六项）/ 驻守 / 运输 / 扎营。
 * 场景军团详情面板（LegionPanel）与大地图指令环共用此清单；运输走军团面板入口
 * （打开营地运输调度页），大地图指令环因暂无目标营地选址 UX 不列出该项。
 * 造车/购马/造箭塔/征兵/训练骑兵归营地政令（CampBuildPanel 政令页），不再进军团面板。
 */
export const ARMY_STRATEGIC_COMMANDS = Object.freeze([
  { key: 'expedition', label: '出征', children: ARMY_EXPEDITION_COMMANDS },
  { key: 'defend', label: '驻守', stance: 'hold' },
  { key: 'transport', label: '运输' },
  { key: 'camp', label: '扎营' }
]);

/**
 * 缠斗兵力分界（2026-12-08 用户裁定）：敌方总兵力 / 我方总兵力。
 * ≥ 1.3 边打边退（切 retreat）；≤ 0.8 边打边追（切 assault）；之间保持当前姿态。
 */
export const SKIRMISH_RETREAT_RATIO = 1.3;
export const SKIRMISH_PURSUE_RATIO = 0.8;

/**
 * 缠斗决策（纯函数）：按敌我兵力决定退 / 追 / 保持。
 * @param {{friendly?:number, enemy?:number}} counts - 双方总兵力（≤0 视为未知）
 * @returns {{mode:'retreat'|'pursue'|'hold', stance:string, ratio:number|null}}
 */
export function resolveSkirmishMode({ friendly = 0, enemy = 0 } = {}) {
  const own = Math.max(0, Number(friendly) || 0);
  const foe = Math.max(0, Number(enemy) || 0);
  if (own <= 0 || foe <= 0) return { mode: 'hold', stance: 'hold', ratio: null };
  const ratio = foe / own;
  if (ratio >= SKIRMISH_RETREAT_RATIO) return { mode: 'retreat', stance: 'retreat', ratio };
  if (ratio <= SKIRMISH_PURSUE_RATIO) return { mode: 'pursue', stance: 'assault', ratio };
  return { mode: 'hold', stance: 'hold', ratio };
}

/** 伏兵容量（2026-12-10 用户裁定）：以场景内可藏身物体（树木等）计数，1 棵树可埋伏 10 人；
 *  超出容量的兵力不隐藏（仍可见、可被索敌）。伏兵不改地形限制——所有场景可用。 */
export const AMBUSH_TEN_PER_TREE = 10;

/** 伏兵容量：树数 × 每树可藏人数。 */
export function resolveAmbushCapacity(trees) {
  const count = Math.max(0, Math.floor(Number(trees) || 0));
  return count * AMBUSH_TEN_PER_TREE;
}

/** 运输车牵引参数（2026-12-10 用户裁定）：马 1~2 匹；人力最少 5 人、最多 10 人。 */
export const CART_MIN_MEN = 5;
export const CART_MAX_MEN = 10;
export const CART_MAX_HORSES = 2;
/** 基准速度系数：人力 10 人或马 1 匹 = 100%。 */
export const CART_BASE_MULTIPLIER = 1.0;

/**
 * 运输车牵引（纯函数）：有马用马（1 匹 100%、2 匹 200%，马优先、人力不计加成）；
 * 无马时按人力：最少 5 人才拉得动，5 人 50%，每多 1 人 +10%，10 人 100%（超出封顶）。
 * @param {{men?:number, horses?:number}} pullers
 * @returns {{canHaul:boolean, multiplier:number, reason:string|null}}
 *          reason: 'notEnoughMen' | null
 */
export function resolveCartHaul({ men = 0, horses = 0 } = {}) {
  const manCount = Math.max(0, Math.floor(Number(men) || 0));
  const horseCount = Math.max(0, Math.floor(Number(horses) || 0));
  if (horseCount > 0) {
    return { canHaul: true, multiplier: Math.min(horseCount, CART_MAX_HORSES) * CART_BASE_MULTIPLIER, reason: null };
  }
  if (manCount < CART_MIN_MEN) {
    return { canHaul: false, multiplier: 0, reason: 'notEnoughMen' };
  }
  const capped = Math.min(manCount, CART_MAX_MEN);
  // 5 人 → 0.5，每多 1 人 +0.1，10 人 → 1.0
  const multiplier = 0.5 + (capped - CART_MIN_MEN) * 0.1;
  return { canHaul: true, multiplier, reason: null };
}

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
 * 军团按兵种统计存活实体（templateId/definitionId/contentId 归组；名册合并后模板来源各异，
 * 不限于军团定义 units）：返回 ref → 存活数。
 * @returns {Map<string, number>}
 */
export function countLegionUnitsByType(entityStore, armyId) {
  const counts = new Map();
  for (const entity of entityStore?.all || []) {
    if (entity?.isDead === true || entity?.isDying === true) continue;
    if (entity?.getComponent?.('squadMember')?.armyId !== armyId) continue;
    const ref = String(entity?.templateId || entity?.definitionId || entity?.contentId || '') || armyId;
    counts.set(ref, (counts.get(ref) || 0) + 1);
  }
  return counts;
}

/** registry（按 id 索引）→ templateId 中文名快照缓存：placement ref 生成的实体只有
 * templateId（如信众 'believer'），registry 直查必落空；按 templateId 反查定义名。
 * WeakMap 按 registry 实例缓存，编辑器热更 registry 替换实例后自动重建。 */
const unitLabelIndexCache = new WeakMap();

function buildUnitLabelIndex(enemies) {
  if (!enemies) return null;
  const cached = unitLabelIndexCache.get(enemies);
  if (cached) return cached;
  // Registry Facade 无 values()（只读 all()/get()）；Map 形态（测试/编辑器）走 values()
  const definitions = typeof enemies.values === 'function'
    ? [...enemies.values()]
    : (Array.isArray(enemies.all?.()) ? enemies.all() : null);
  if (!definitions) return null;
  const index = new Map();
  for (const def of definitions) {
    if (def?.templateId && def?.name && !index.has(def.templateId)) index.set(def.templateId, def.name);
  }
  unitLabelIndexCache.set(enemies, index);
  return index;
}

/** 兵种名册显示名：registry id 直查 → templateId 反查 → 原文兜底。 */
function resolveUnitLabel(ref, enemies) {
  const direct = enemies?.get?.(ref)?.name;
  if (direct) return direct;
  return buildUnitLabelIndex(enemies)?.get(ref) || ref;
}

/**
 * 场景军团详情投影（LegionPanel 数据源；剧情协调器共用）。
 *
 * 兵力口径（兵力池，只认总兵力）：xx = 军团总兵力 = 在册成员（含倒地待补位）+ 后备，
 * 1 名士兵 = 1 兵力；yy = 可统兵 = (统率+官职)×50。传入 companionSquadSystem 时启用该口径，
 * 并附带 onScreen / screenCap / reserve 供面板显示；否则回退编制定义容量
 * （大地图浮层不受影响）。
 *
 * @returns {Object|null} {name, commanderText, units, alive, capacity, stateText, stance, stances,
 *                        onScreen, screenCap, reserve}
 */
export function projectArmyInfo(armyId, {
  registries = null,
  entityStore = null,
  armyCommandSystem = null,
  companionSquadSystem = null,
  playerName = null,
  armyOrderSystem = null,
  resolveCommanderState = null
} = {}) {
  const system = armyCommandSystem;
  const def = registries?.armies?.get?.(armyId);
  if (!system || !def) return null;
  const { units, capacity } = aggregateArmyDefinition(def, { enemies: registries?.enemies || null });
  const { alive, stance } = countArmyRoster(entityStore, armyId);
  const squad = companionSquadSystem || null;
  // 兵力池口径：总兵力 = max(在册, 场上存活) + 后备；可统兵取名册系统（缺席回退编制定义容量）
  const reserve = Math.max(0, Number(squad?.getReserve?.()) || 0);
  const troops = Math.max(Number(squad?.getMemberCount?.()) || 0, alive) + reserve;
  const totalCapacity = Math.max(0, Number(squad?.getCommandCap?.()) || 0) || capacity;
  // 兵种名册（详情面板模式）：按兵种归组的军团存活计数（模板来源不限）
  const enemies = registries?.enemies || null;
  const strategicState = armyOrderSystem?.getUnit?.(armyId) || null;
  const commanderState = strategicState && typeof resolveCommanderState === 'function'
    ? resolveCommanderState({ unit: strategicState, side: 'panel' })
    : null;
  const runtimeHeroId = strategicState?.commanderHeroId || commanderState?.heroId || null;
  const runtimeHero = (runtimeHeroId ? registries?.heroes?.get?.(runtimeHeroId) : null)
    || commanderState?.hero
    || null;
  let commanderText = runtimeHero?.name
    || (runtimeHeroId ? String(runtimeHeroId) : resolveCommanderText(def, {
      heroes: registries?.heroes || null,
      npcs: registries?.npcs || null,
      enemies: registries?.enemies || null,
      fallbackPlayer: playerName || '玩家亲自统领'
    }));
  if (commanderState?.hasCommander === false) {
    commanderText = '空缺（攻防×0.8 · 士气-30）';
  } else if (commanderState?.playerControlled === true && !strategicState?.commanderHeroId) {
    commanderText = `${commanderText}（亲自接管）`;
  }
  const unitRows = companionSquadSystem
    ? [...countLegionUnitsByType(entityStore, armyId).entries()]
      .map(([ref, count]) => ({
        ref,
        label: resolveUnitLabel(ref, enemies),
        count
      }))
      .sort((a, b) => b.count - a.count)
    : units;
  return {
    name: def.name || armyId,
    commanderText,
    commanderState,
    units: unitRows,
    alive: troops,
    capacity: totalCapacity,
    onScreen: alive,
    screenCap: Math.max(0, Number(squad?.getCapacity?.()) || 0),
    reserve,
    stateText: describeArmyRuntime(system, armyId, stance),
    stance,
    stances: ARMY_STRATEGIC_COMMANDS.map(command => ({
      key: command.key,
      label: command.label,
      disabled: command.disabled === true,
      active: command.stance != null && command.stance === stance,
      children: Array.isArray(command.children)
        ? command.children.map(child => ({ key: child.key, label: child.label }))
        : undefined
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
