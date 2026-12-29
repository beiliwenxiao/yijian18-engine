/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-26
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * ArmyCommandCatalog - 军团军令目录（单一配置源）
 *
 * 模块 15 军令的 key / 中文名 / 是否开放 / 需要目标 / 执行器 / 交互点选方式 / 操作提示
 * 全部在此定义一次，供以下消费方共用：
 * - 领域层 `ArmyOrderSystem`：`ARMY_ORDER_TYPES` 与 `DEFAULT_ARMY_ORDER_CONFIG.orders`；
 * - 投影层 `ArmyProject`：`ARMY_STRATEGIC_COMMANDS` / `ARMY_EXPEDITION_COMMANDS`（军团面板按钮）；
 * - UI 层 `WorldMapPanel`：大地图指令环一级页签（`mapRing` 标记决定列出与否）与失败提示；
 * - 场景层 `S02ArmyRescueFlow`：`_issueArmyCommand` 的中文名、目标点选判定与屏显提示。
 *
 * 字段说明：
 * - key：军令键（与 `armyStates[].order.type`、`unit.order` 载荷一致）；
 * - label：中文显示名；
 * - group：`expedition`（出征二级六项）| `strategic`（一级独立项）；
 * - executor：`armyOrders.orders[].executor`（march / defend / transport / camp）；
 * - requiresTarget：领域层 `issueOrder` 是否强制携带 target；
 * - persistent：执行器是否持续驻留（驻守/伏兵）；
 * - targeting：UI 交互口径——`crosshair` 十字选点（行军）/ `marker` 大地图点标记（攻击/攻城/围城/劫掠）/ `null` 无需地图目标；
 * - open：是否开放（false 时军团面板/大地图环置灰）；
 * - mapRing：大地图指令环是否列出（运输、伏兵、扎营为 false：运输在营地调度页，伏兵归场景战术，扎营走场景正式选址）；
 * - legionPanel：军团面板「军团军令」区是否列出（一级仅出征/运输/扎营）；
 * - orderStance：战略令下发后投影到场景单位的战术姿态（SceneArmyOrderFlow 查表，null 表示不额外改姿态）；
 * - stance：军团面板按钮的激活姿态（历史字段，当前一级按钮均不直接设 stance）；
 * - hint：用户可见操作提示模板（支持 `{label}` 占位，经 `resolveArmyCommandHint` 展开）。
 */

const freezeCommand = definition => Object.freeze(definition);
const freezeList = list => Object.freeze(list.map(entry => freezeCommand(entry)));

/** 九条战略军令（顺序 = `ARMY_ORDER_TYPES` = `armyOrders.orders` 数据表顺序；领域键与顺序不随 UI 收敛变化）。 */
export const ARMY_COMMAND_CATALOG = freezeList([
  freezeCommand({
    key: 'move',
    label: '行军',
    group: 'expedition',
    executor: 'march',
    requiresTarget: true,
    persistent: false,
    targeting: 'crosshair',
    open: true,
    mapRing: true,
    legionPanel: true,
    orderStance: null,
    stance: null,
    hint: '在大地图上移动准星并确认，指定军团行军目的地。'
  }),
  freezeCommand({
    key: 'attack',
    label: '攻击',
    group: 'expedition',
    executor: 'march',
    requiresTarget: true,
    persistent: false,
    targeting: 'marker',
    open: true,
    mapRing: true,
    legionPanel: true,
    orderStance: 'assault',
    stance: null,
    hint: '在大地图上选择目标，下达「{label}」。'
  }),
  freezeCommand({
    key: 'ambush',
    label: '伏兵',
    group: 'expedition',
    executor: 'defend',
    requiresTarget: false,
    persistent: true,
    targeting: null,
    open: true,
    mapRing: false,
    legionPanel: false,
    orderStance: 'ambush',
    stance: null,
    hint: '就地隐蔽：按附近树木藏兵（每棵 10 人）。'
  }),
  freezeCommand({
    key: 'assault',
    label: '攻城',
    group: 'expedition',
    executor: 'march',
    requiresTarget: true,
    persistent: false,
    targeting: 'marker',
    open: true,
    mapRing: true,
    legionPanel: true,
    orderStance: 'assault',
    stance: null,
    hint: '在大地图上选择目标，下达「{label}」。'
  }),
  freezeCommand({
    key: 'siege',
    label: '围城',
    group: 'expedition',
    executor: 'march',
    requiresTarget: true,
    persistent: false,
    targeting: 'marker',
    open: true,
    mapRing: true,
    legionPanel: true,
    orderStance: null,
    stance: null,
    hint: '在大地图上选择目标，下达「{label}」。'
  }),
  freezeCommand({
    key: 'raid',
    label: '劫掠',
    group: 'expedition',
    executor: 'march',
    requiresTarget: true,
    persistent: false,
    targeting: 'marker',
    open: true,
    mapRing: true,
    legionPanel: true,
    orderStance: null,
    stance: null,
    hint: '在大地图上选择目标，下达「{label}」。'
  }),
  freezeCommand({
    key: 'defend',
    label: '驻守',
    group: 'strategic',
    executor: 'defend',
    requiresTarget: false,
    persistent: true,
    targeting: null,
    open: true,
    mapRing: true,
    legionPanel: false,
    orderStance: 'hold',
    stance: null,
    hint: '军团原地驻守，警戒周边。'
  }),
  freezeCommand({
    key: 'transport',
    label: '运输',
    group: 'strategic',
    executor: 'transport',
    requiresTarget: true,
    persistent: false,
    targeting: null,
    open: true,
    mapRing: false,
    legionPanel: true,
    orderStance: 'escort',
    stance: null,
    hint: '营地运输调度：选择营地使用升级 / 一键调度（多源调货）/ 自动运输 / 紧急调粮。'
  }),
  freezeCommand({
    key: 'camp',
    label: '扎营',
    group: 'strategic',
    executor: 'camp',
    requiresTarget: false,
    persistent: false,
    targeting: null,
    open: true,
    mapRing: false,
    legionPanel: true,
    orderStance: 'hold',
    stance: null,
    hint: '选择营址扎营（起事后开放）。'
  })
]);

/**
 * 战术撤军（大地图多选条「撤退」，不属九条战略军令，不进 ARMY_ORDER_TYPES）：
 * 仅用于统一中文名与提示；`ArmyOrderSystem.issueOrder` 单独受理该保留键。
 */
export const ARMY_TACTICAL_COMMANDS = freezeList([
  freezeCommand({
    key: 'retreat',
    label: '撤退',
    group: 'tactical',
    executor: null,
    requiresTarget: false,
    persistent: false,
    targeting: null,
    open: true,
    mapRing: false,
    stance: null,
    hint: '放弃当前军令并后撤（扣减士气）。'
  })
]);

/**
 * 通用辅助指令（勘探经济 M2）：只进 COMMAND_BY_KEY 统一中文名/提示查表，
 * 绝不进入 ARMY_COMMAND_CATALOG，因而不改变 ARMY_ORDER_TYPES、buildArmyOrderDefinitions
 * 或 armyOrders.orders 九键顺序；也不被 ArmyOrderSystem.issueOrder 受理。
 */
export const ARMY_UTILITY_COMMANDS = freezeList([
  freezeCommand({
    key: 'survey',
    label: '勘探',
    group: 'utility',
    executor: 'survey',
    requiresTarget: true,
    persistent: false,
    targeting: 'crosshair',
    open: true,
    mapRing: false,
    legionPanel: false,
    orderStance: null,
    stance: null,
    hint: '选择一片区域派遣队伍勘探（需粮草，查明后揭示当地矿脉与产业情报）。'
  })
]);

/** 一级战略军令分组（`mapRing` 决定大地图指令环列出与否；`legionPanel` 决定军团面板列出与否）。 */
export const ARMY_STRATEGIC_GROUPS = Object.freeze([
  Object.freeze({
    key: 'expedition',
    label: '出征',
    children: Object.freeze(['move', 'attack', 'assault', 'siege', 'raid']),
    mapRing: true
  }),
  Object.freeze({ key: 'defend', commandKey: 'defend', mapRing: true }),
  Object.freeze({ key: 'transport', commandKey: 'transport', mapRing: false }),
  Object.freeze({ key: 'camp', commandKey: 'camp', mapRing: false })
]);

/** 玩家可用的战场即时姿态（与模块 15 战术五档一致）。 */
export const TACTICAL_STANCE_KEYS = Object.freeze(['escort', 'assault', 'hold', 'retreat', 'charge']);

const TACTICAL_STANCE_SET = new Set(TACTICAL_STANCE_KEYS);

/** 主将大旗「军团调度」二级固定 4 项（角度 0=右、90=下、-90=上、180=左）。 */
export const BANNER_ARMY_COMMAND_ITEMS = Object.freeze([
  Object.freeze({ key: 'mapArmyRing', label: '地图军令', kind: 'mapArmyRing', angle: -90 }),
  Object.freeze({ key: 'campSite', label: '扎营', kind: 'campSite', angle: 0 }),
  Object.freeze({ key: 'campTransport', label: '运输调度', kind: 'campTransport', angle: 90 }),
  Object.freeze({ key: 'cancelArmyOrder', label: '取消军令', kind: 'cancelArmyOrder', angle: 180 })
]);

/** 战场轮盘「阵型 · 伏兵」二级页首项（动作项，非阵型 key）。 */
export const BATTLE_AMBUSH_ITEM = Object.freeze({ key: 'action:ambush', label: '伏兵', kind: 'ambush' });

const COMMAND_BY_KEY = new Map(
  [...ARMY_COMMAND_CATALOG, ...ARMY_TACTICAL_COMMANDS, ...ARMY_UTILITY_COMMANDS].map(entry => [entry.key, entry])
);

/** 战略军令键列表（模块 15 九项，顺序与 armyOrders.orders 数据表一致）。 */
export const ARMY_ORDER_TYPES = Object.freeze(ARMY_COMMAND_CATALOG.map(entry => entry.key));

/** 出征二级军令投影（军团面板子项 `{key,label}` 形态；大地图出征环另按 mapRing 过滤）。 */
export const ARMY_EXPEDITION_COMMANDS = Object.freeze(
  ARMY_COMMAND_CATALOG
    .filter(entry => entry.group === 'expedition' && entry.legionPanel === true)
    .map(entry => Object.freeze({ key: entry.key, label: entry.label }))
);

function projectStrategicGroup(group) {
  if (group.key === 'expedition') {
    return Object.freeze({ key: 'expedition', label: group.label, children: ARMY_EXPEDITION_COMMANDS });
  }
  const definition = COMMAND_BY_KEY.get(group.commandKey);
  const entry = { key: definition.key, label: definition.label };
  if (definition.stance != null) entry.stance = definition.stance;
  if (definition.open !== true) entry.disabled = true;
  return Object.freeze(entry);
}

const ALL_STRATEGIC_PROJECTIONS = Object.freeze(ARMY_STRATEGIC_GROUPS.map(projectStrategicGroup));

/** 一级战略军令投影（军团面板一级 3 项：出征（含 5 二级）/ 运输 / 扎营）。 */
export const ARMY_STRATEGIC_COMMANDS = Object.freeze(
  ARMY_STRATEGIC_GROUPS
    .filter(group => group.key === 'expedition' || COMMAND_BY_KEY.get(group.commandKey)?.legionPanel === true)
    .map(group => ALL_STRATEGIC_PROJECTIONS.find(item => item.key === group.key))
);

const STRATEGIC_BY_KEY = new Map(ALL_STRATEGIC_PROJECTIONS.map(entry => [entry.key, entry]));

/** 按 key 查军令目录条目（含战术撤军；未收录返回 null）。 */
export function getArmyCommandDefinition(key) {
  return COMMAND_BY_KEY.get(String(key ?? '')) || null;
}

/** 军令中文名（未收录时返回 fallback，缺省回退原始 key）。 */
export function getArmyCommandLabel(key, fallback = null) {
  const definition = COMMAND_BY_KEY.get(String(key ?? ''));
  if (definition) return definition.label;
  if (fallback != null) return String(fallback);
  return String(key ?? '');
}

/** 军令是否开放（未收录键按开放处理，避免未知键被误置灰）。 */
export function isArmyCommandOpen(key) {
  const definition = COMMAND_BY_KEY.get(String(key ?? ''));
  return definition ? definition.open === true : true;
}

/** 领域层 `issueOrder` 是否要求目标点。 */
export function armyCommandRequiresTarget(key) {
  const definition = COMMAND_BY_KEY.get(String(key ?? ''));
  return definition ? definition.requiresTarget === true : false;
}

/** 展开军令操作提示（`{label}` 替换为中文名；未收录返回空串）。 */
export function resolveArmyCommandHint(key) {
  const definition = COMMAND_BY_KEY.get(String(key ?? ''));
  if (!definition) return '';
  return String(definition.hint || '').replace('{label}', definition.label);
}

/** 大地图指令环一级军令项（按一级分组 `mapRing` 过滤：运输不在大地图环列出）。 */
export function listMapRingStrategicCommands() {
  return ARMY_STRATEGIC_GROUPS
    .filter(group => group.mapRing === true)
    .map(group => {
      const entry = STRATEGIC_BY_KEY.get(group.key);
      return {
        key: entry.key,
        label: entry.label,
        disabled: entry.disabled === true
      };
    });
}

/** 大地图出征二级环项（按目录 `mapRing` 过滤）。 */
export function listMapRingExpeditionCommands() {
  return ARMY_EXPEDITION_COMMANDS
    .filter(entry => COMMAND_BY_KEY.get(entry.key)?.mapRing === true)
    .map(entry => {
      const definition = COMMAND_BY_KEY.get(entry.key);
      return {
        key: entry.key,
        label: entry.label,
        disabled: definition?.open !== true
      };
    });
}

/** 战略令投影到场景单位的战术姿态（未声明返回 null）。 */
export function getArmyOrderStance(key) {
  return COMMAND_BY_KEY.get(String(key ?? ''))?.orderStance || null;
}

/** `armyOrders.orders` 缺省定义（领域层 DEFAULT_ARMY_ORDER_CONFIG 由此派生，与数据表同构）。 */
export function buildArmyOrderDefinitions() {
  return ARMY_COMMAND_CATALOG.map(entry => Object.freeze({
    key: entry.key,
    label: entry.label,
    executor: entry.executor,
    requiresTarget: entry.requiresTarget,
    persistent: entry.persistent
  }));
}

/** 指令下达拒绝码 → 中文提示（ArmyOrderSystem.issueOrder / cancelOrder 的 code 口径）。 */
export const ARMY_ORDER_FAILURE_HINTS = Object.freeze({
  noPath: '该位置无法通行（无可行军路线）',
  routePlannerError: '该位置无法通行（无可行军路线）',
  unknownNode: '距离可通行路线太远，请靠近道路或城池',
  siegeInProgress: '该军团正在围城，指令暂时锁定',
  BATTLE_ACTIVE: '已接战，不可更改战略指令',
  siegeTargetNotSettlement: '攻城/围城目标必须是敌方城池或关隘',
  siegeTargetInvalid: '目标无效：请选择城池或关隘',
  raidTargetNotVillage: '劫掠目标必须是敌方或中立村镇',
  raidTargetFriendly: '不能劫掠己方村镇',
  raidTargetInvalid: '目标无效：请选择村镇',
  noOrder: '该军团当前没有可撤退的指令',
  unknownUnit: '军团不存在',
  targetRequired: '指令无效',
  unknownOrder: '指令无效'
});

/** 指令下达拒绝码 → 中文提示（未知码回退通用文案）。 */
export function describeArmyOrderFailure(code) {
  return ARMY_ORDER_FAILURE_HINTS[String(code || '')] || '指令无法执行';
}
