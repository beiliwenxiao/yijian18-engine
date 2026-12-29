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

import { STANDARD_ACTION_DESCRIPTORS } from './ActionDescriptorRegistry.js';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value.trim() : '';

const eventSchema = (properties = {}, required = []) => Object.freeze({
  type: 'object',
  additionalProperties: true,
  ...(required.length ? { required } : {}),
  properties
});

const CORE_EVENT_PARAMS = Object.freeze({
  sceneEnter: eventSchema({ sceneId: { type: 'string', title: '场景 ID' } }),
  enterRegion: eventSchema({ regionId: { type: 'string', title: '区域 ID' } }),
  dialogueEnd: eventSchema({ id: { type: 'string', title: '对话 ID' } }),
  dialogueChoice: eventSchema({ id: { type: 'string', title: '对话 ID' }, choiceId: { type: 'string', title: '选项 ID' } }),
  itemPickup: eventSchema({ placementId: { type: 'string', title: '放置点 ID' }, itemId: { type: 'string', title: '物品 ID' }, complete: { type: 'boolean', title: '拾取完整' } }),
  interact: eventSchema({ bindingId: { type: 'string', title: '空间 Binding ID' }, target: { type: 'string', title: '目标 ID' }, sceneId: { type: 'string', title: '场景 ID' } }),
  questComplete: eventSchema({ questId: { type: 'string', title: '任务 ID' } }),
  questProgress: eventSchema({ questId: { type: 'string', title: '任务 ID' } }),
  chunkEnter: eventSchema({ sceneId: { type: 'string', title: '场景／Chunk ID' } }),
  sceneComplete: eventSchema({ sceneId: { type: 'string', title: '场景 ID' } }),
  equipItem: eventSchema({ slot: { type: 'string', title: '装备槽位' }, item: { type: 'string', title: '物品 ID' } }),
  unequipItem: eventSchema({ slot: { type: 'string', title: '装备槽位' }, item: { type: 'string', title: '物品 ID' } }),
  classSelected: eventSchema({ classId: { type: 'string', title: '职业 ID' } }),
  triggerSucceeded: eventSchema({ triggerId: { type: 'string', title: 'Trigger ID' } }),
  triggerFailed: eventSchema({ triggerId: { type: 'string', title: 'Trigger ID' }, code: { type: 'string', title: '失败代码' } }),
  // 任务中心制阶段①：任务图高频事件补全（此前仅项目级 triggerCatalog 登记才可见）
  'gathering.completed': eventSchema({ itemId: { type: 'string', title: '物品 ID' }, resourceType: { type: 'string', title: '资源类型' }, nodeId: { type: 'string', title: '资源节点 ID' }, accepted: { type: 'integer', title: '入包份数' } }),
  'state.transaction': eventSchema({ definitionId: { type: 'string', title: '状态事务 ID', minLength: 1 } }),
  'task.objectiveCompleted': eventSchema({ definitionId: { type: 'string', title: '任务定义 ID' }, instanceId: { type: 'string', title: '任务实例 ID' }, nodeId: { type: 'string', title: '目标节点 ID' } }),
  'enemy.killed': eventSchema({ enemyRole: { type: 'string', title: '敌人角色 ID' }, entityId: { type: 'string', title: '实体 ID' }, corpseReady: { type: 'boolean', title: '尸体已成立' } }),
  'prisoner.heroStateChanged': eventSchema({ heroId: { type: 'string', title: '武将 ID' }, status: { type: 'string', title: '状态', enum: ['captured', 'recruited', 'ransomed', 'released', 'rescued', 'executed', 'killed', 'escaped', 'recovering'] }, armyId: { type: 'string', title: '军团 ID' }, factionId: { type: 'string', title: '势力 ID' } }),
  'banditLair.cleared': eventSchema({ lairId: { type: 'string', title: '老巢 ID' }, armyId: { type: 'string', title: '剿灭军团 ID' }, rebuildDay: { type: 'integer', title: '重建日' } }),
  'banditLair.rebuilt': eventSchema({ lairId: { type: 'string', title: '老巢 ID' }, day: { type: 'integer', title: '重建日' } }),
  'character.levelUp': eventSchema({ level: { type: 'integer', title: '升级后等级' }, levelsGained: { type: 'integer', title: '连升级数' }, gainedPoints: { type: 'integer', title: '获得成长点' }, pool: { type: 'string', title: '成长点池' } }),
  playerSpecialFaint: eventSchema({ rescueType: { type: 'string', title: '昏迷类型' }, sceneId: { type: 'string', title: '场景 ID' } }),
  'unit.orderIssued': eventSchema({ unitId: { type: 'string', title: '军团 ID' }, orderType: { type: 'string', title: '战略令类型' }, issuedDay: { type: 'number', title: '下达游戏日' } }),
  'unit.orderCompleted': eventSchema({ unitId: { type: 'string', title: '军团 ID' }, orderType: { type: 'string', title: '战略令类型' } }),
  'unit.orderFailed': eventSchema({ unitId: { type: 'string', title: '军团 ID' }, orderType: { type: 'string', title: '战略令类型' }, code: { type: 'string', title: '失败码' } }),
  'unit.orderCancelled': eventSchema({ unitId: { type: 'string', title: '军团 ID' }, orderType: { type: 'string', title: '战略令类型' }, reason: { type: 'string', title: '结束原因', enum: ['cancel', 'replaced'] } }),
  'army.tacticalCommandIssued': eventSchema({ armyId: { type: 'string', title: '军团 ID' }, kind: { type: 'string', title: '战术动作类型', enum: ['stance', 'move', 'ambush'] }, stance: { type: 'string', title: '姿态键' } }),
  'fogOfWar.areaFirstExplored': eventSchema({ regionId: { type: 'string', title: '区域 ID' }, areaId: { type: 'string', title: '探索区域 ID' }, x: { type: 'number', title: '区域中心世界 X' }, y: { type: 'number', title: '区域中心世界 Y' } }, ['regionId', 'areaId']),
  'fogOfWar.enemySpotted': eventSchema({ unitId: { type: 'string', title: '军团 ID' }, factionId: { type: 'string', title: '势力 ID' }, x: { type: 'number', title: '发现位置世界 X' }, y: { type: 'number', title: '发现位置世界 Y' } }, ['unitId'])
});

const CORE_EVENT_IDENTITIES = Object.freeze({
  sceneEnter: ['sceneId'], enterRegion: ['regionId'], dialogueEnd: ['id'], dialogueChoice: ['id', 'choiceId'],
  itemPickup: ['placementId', 'itemId'], interact: ['bindingId', 'target'], questComplete: ['questId'],
  questProgress: ['questId'], chunkEnter: ['sceneId'], sceneComplete: ['sceneId'], equipItem: ['slot', 'item'],
  unequipItem: ['slot', 'item'], classSelected: ['classId'], triggerSucceeded: ['triggerId'], triggerFailed: ['triggerId'],
  'gathering.completed': ['itemId'], 'state.transaction': ['definitionId'], 'task.objectiveCompleted': ['definitionId', 'nodeId'], 'enemy.killed': ['enemyRole'],
  'prisoner.heroStateChanged': ['heroId', 'status'],
  'banditLair.cleared': ['lairId'], 'banditLair.rebuilt': ['lairId'],
  'character.levelUp': ['level'], playerSpecialFaint: ['sceneId'],
  'unit.orderIssued': ['unitId'], 'unit.orderCompleted': ['unitId'],
  'unit.orderFailed': ['unitId'], 'unit.orderCancelled': ['unitId'],
  'army.tacticalCommandIssued': ['armyId'],
  'fogOfWar.areaFirstExplored': ['regionId', 'areaId'],
  'fogOfWar.enemySpotted': ['unitId']
});

const EVENT_SOURCES = Object.freeze({
  'gathering.completed': 'GatheringSystem',
  'state.transaction': 'CanonicalStateTransactionService',
  'task.objectiveCompleted': 'QuestTransactionService',
  'enemy.killed': 'CombatSystem',
  'character.levelUp': 'SanguoExperienceFlow',
  'unit.orderIssued': 'ArmyOrderSystem',
  'unit.orderCompleted': 'ArmyOrderSystem',
  'unit.orderFailed': 'ArmyOrderSystem',
  'unit.orderCancelled': 'ArmyOrderSystem',
  'army.tacticalCommandIssued': 'SceneArmyCommandInputFlow',
  'fogOfWar.areaFirstExplored': 'FogOfWarSystem',
  'fogOfWar.enemySpotted': 'FogOfWarSystem'
});

const CORE_EVENTS = [
  ['sceneEnter', '进入场景'], ['enterRegion', '进入区域'], ['dialogueEnd', '对话结束'],
  ['dialogueChoice', '对话选项确认'], ['kill', '击杀敌人'], ['itemPickup', '拾取物品'], ['interact', '交互', true],
  ['questComplete', '任务完成'], ['questProgress', '任务进度'], ['flagChange', '变量变化'],
  ['timer', '定时器'], ['chunkEnter', '进入区块'], ['campfireLit', '火堆点燃'],
  ['waveCleared', '波次清空'], ['gatheringRisk', '采集风险'], ['playerMoved', '玩家移动'], ['panelOpen', '打开面板'],
  ['equipItem', '装备物品'], ['unequipItem', '卸下物品'], ['classSelected', '选择职业'],
  ['approach', '靠近', true], ['enter', '进入范围', true], ['leave', '离开范围', true],
  ['stand', '站立'], ['climb', '攀爬'], ['jump', '跳跃'], ['itemTransform', '物品转化'],
  ['sceneComplete', '场景完成'], ['triggerSucceeded', 'Trigger 执行成功'], ['triggerFailed', 'Trigger 执行失败'],
  ['gathering.completed', '采集完成'], ['state.transaction', '状态事务已提交'], ['task.objectiveCompleted', '任务目标完成'], ['enemy.killed', '敌人死亡已提交'], ['character.levelUp', '角色升级'],
  ['prisoner.heroStateChanged', '武将状态改变'], ['banditLair.cleared', '盗匪老巢被剿灭'], ['banditLair.rebuilt', '盗匪老巢重建'],
  ['playerSpecialFaint', '剧情昏迷'],
  ['unit.orderIssued', '军团战略令下达'], ['unit.orderCompleted', '军团战略令完成'],
  ['unit.orderFailed', '军团战略令失败'], ['unit.orderCancelled', '军团战略令取消或覆盖'],
  ['army.tacticalCommandIssued', '玩家战术指挥生效'],
  ['fogOfWar.areaFirstExplored', '首次探索命名区域'], ['fogOfWar.enemySpotted', '战略军团进入情报视野']
].map(([value, label, spatial = false]) => Object.freeze({
  value,
  v: value,
  label,
  spatial,
  ...(EVENT_SOURCES[value] ? { source: EVENT_SOURCES[value] } : {}),
  identityFields: CORE_EVENT_IDENTITIES[value] || [],
  ...(CORE_EVENT_PARAMS[value] ? { paramsSchema: CORE_EVENT_PARAMS[value] } : {})
}));

const CORE_ACTION_PARAMS = Object.freeze({
  'fogOfWar.command': {
    type: 'object',
    additionalProperties: true,
    required: ['operation'],
    properties: {
      operation: {
        type: 'string',
        title: '迷雾操作',
        enum: ['revealArea', 'addTempViewer', 'removeTempViewer', 'setGlobalReveal', 'setMode', 'resetExplored'],
        default: 'revealArea'
      },
      areaId: { type: 'string', title: '命名探索区域 ID（可选，填了则用配置的区域中心与半径）' },
      x: { type: 'number', title: '中心世界 X（世界坐标，与 areaId 二选一）' },
      y: { type: 'number', title: '中心世界 Y（世界坐标，与 areaId 二选一）' },
      radius: { type: 'number', title: '半径(px，revealArea/addTempViewer 使用，须 > 0)', minimum: 0 },
      mode: {
        type: 'string',
        title: '揭开模式（revealArea 用）',
        enum: ['explored', 'reveal'],
        default: 'explored',
        description: 'explored=永久点亮地形（显示暗色地貌，不显示敌军）；reveal=限时完全照亮（连伏兵一起显形，到期恢复暗色但保留地形探索）'
      },
      durationSeconds: { type: 'number', title: '持续秒数（临时视野源/限时揭开使用，>0 生效）', minimum: 0, default: 10 },
      viewerId: { type: 'string', title: '临时视野源 ID（addTempViewer/removeTempViewer 必填）' },
      followEntityId: { type: 'string', title: '跟随实体 ID（可选，填了则临时视野源每 tick 跟随该实体位置）' },
      target: {
        type: 'string',
        title: '作用层',
        enum: ['local', 'strategic', 'both'],
        default: 'both'
      },
      enabled: { type: 'boolean', title: '开关（setGlobalReveal 用）', default: true },
      writeExplored: { type: 'boolean', title: '是否把全图永久写入已探索存档（setGlobalReveal 用，默认 false 仅临时全亮）', default: false },
      fogMode: {
        type: 'string',
        title: '迷雾模式（setMode 用：off 关 / visual 视觉雾 / tactical 战术雾）',
        enum: ['off', 'visual', 'tactical'],
        default: 'tactical'
      },
      clearIntel: { type: 'boolean', title: '重置探索时是否清空情报快照（resetExplored 用）', default: true },
      waitForCompletion: { type: 'boolean', title: '等待持续效果结束再执行后续动作', default: false }
    }
  },
  'panorama.command': {
    type: 'object',
    additionalProperties: true,
    properties: {
      operation: { type: 'string', title: '操作', enum: ['show', 'hide'], default: 'show' },
      assetId: { type: 'string', title: '全景资产 ID（assets.json）' },
      path: { type: 'string', title: '直接路径（可选，免清单）' },
      kind: { type: 'string', title: '媒体类型', enum: ['auto', 'image', 'video'], default: 'auto' },
      durationMs: { type: 'number', title: '停留时长(ms，0=手动)' },
      fadeMs: { type: 'number', title: '淡入淡出(ms)' },
      loop: { type: 'boolean', title: '循环播放' },
      skippable: { type: 'boolean', title: '可跳过' },
      pan: { type: 'boolean', title: '图片可拖动查看' },
      autoPan: { type: 'number', title: '自动平移(px/s)' },
      muted: { type: 'boolean', title: '视频静音' },
      await: { type: 'boolean', title: '等待播放结束再执行后续步骤' }
    }
  },
  // 音频 id 支持两种形态（与场景 audio.bgm 同约定）：相对路径（assets/audio/xxx.ogg，
  // 运行时免登记按需播放）或 Manifest 音频资产 ID；format:'audio-asset' 让编辑器渲染
  // 为「路径/ID 文本框 + ▶试听」。
  playBgm: {
    type: 'object',
    additionalProperties: true,
    properties: {
      id: { type: 'string', title: 'BGM 相对路径或资产 ID', format: 'audio-asset' },
      fadeIn: { type: 'boolean', title: '淡入' }
    }
  },
  playSound: {
    type: 'object',
    additionalProperties: true,
    properties: {
      id: { type: 'string', title: '音效相对路径或资产 ID', format: 'audio-asset' },
      volume: { type: 'number', title: '音量(0-1)' },
      loop: { type: 'boolean', title: '循环' },
      pitchJitter: { type: 'number', title: '音高抖动(0~1，0.1≈±5%)', description: 'Web Audio 池生效；混战中同类音效随机变调不单调' }
    }
  }
});

const CORE_ACTIONS = [
  ['setVar', '设置变量'], ['addVar', '变量累加'], ['setFlag', '设置标记'], ['toggleFlag', '切换标记'],
  ['startDialogue', '开始对话'], ['teleportToChunk', '大地图传送'], ['switchScene', '切换场景'],
  ['loadRegion', '加载区域'], ['giveReward', '给予奖励'], ['heal', '治疗/恢复'],
  ['startQuest', '开始任务'], ['completeQuest', '完成任务'], ['showTip', '显示提示'],
  ['playSound', '播放音效'], ['playBgm', '播放 BGM'], ['spawnEnemy', '生成敌人'], ['wait', '等待'],
  ['parallel', '并行执行'], ['battleWin', '战斗胜利'], ['battleLose', '战斗失败'],
  ['mount', '上载具/骑乘'], ['panorama.command', '全景 / 过场播放'],
  ['fogOfWar.command', '战争迷雾命令']
].map(([value, label]) => Object.freeze({
  value,
  v: value,
  label,
  ...(CORE_ACTION_PARAMS[value] ? { paramsSchema: CORE_ACTION_PARAMS[value] } : {})
}));

const STANDARD_ACTION_LABELS = Object.freeze({
  'rescue.command': '救援命令',
  'battle.command': '战役命令',
  'construction.command': '营建命令',
  'vehicle.command': '载具命令',
  'quest.command': '任务命令',
  'task.command': '任务图命令',
  'world.teleport': '世界传送',
  'checkpoint.request': '检查点请求',
  'ending.command': '结局命令',
  'dialogue.command': '对话命令',
  'tutorial.command': '教学命令',
  'state.transaction': '状态事务',
  'scenario.command': '场景编排命令',
  'fogOfWar.command': '战争迷雾命令'
});

const STANDARD_CATALOG_ACTIONS = STANDARD_ACTION_DESCRIPTORS.map(descriptor => Object.freeze({
  ...descriptor,
  value: descriptor.id,
  v: descriptor.id,
  label: STANDARD_ACTION_LABELS[descriptor.id] || descriptor.id
}));

function catalogId(raw) {
  if (typeof raw === 'string') return text(raw);
  return text(raw?.value || raw?.v || raw?.id);
}

function normalizeOperation(raw) {
  const value = catalogId(raw);
  if (!value) return null;
  if (typeof raw === 'string') return { value, v: value, id: value, label: value };
  return {
    ...raw,
    id: text(raw.id) || value,
    value,
    v: value,
    label: text(raw.label) || value
  };
}

function mergeOperations(base = [], extra = []) {
  const merged = new Map();
  for (const raw of [...(base || []), ...(extra || [])]) {
    const normalized = normalizeOperation(raw);
    if (!normalized) continue;
    const previous = merged.get(normalized.value) || {};
    merged.set(normalized.value, { ...previous, ...normalized });
  }
  return [...merged.values()];
}

function mergeCatalog(core, extra = []) {
  const merged = new Map(core.map(item => [item.value, { ...item }]));
  for (const rawValue of extra || []) {
    const raw = typeof rawValue === 'string' ? { value: rawValue } : rawValue;
    const value = catalogId(raw);
    if (!value) continue;
    const previous = merged.get(value) || {};
    const rawLabel = text(raw?.label);
    const label = rawLabel && rawLabel !== value ? rawLabel : previous.label || rawLabel || value;
    const operations = raw?.operations === undefined
      ? previous.operations
      : mergeOperations(previous.operations, raw.operations);
    const next = { ...previous, ...raw, value, v: value, label };
    if (operations?.length) next.operations = operations;
    else delete next.operations;
    merged.set(value, next);
  }
  return [...merged.values()];
}

export const getTriggerEvents = project => mergeCatalog(CORE_EVENTS, project?.triggerCatalog?.events);
export const getTriggerActions = project => mergeCatalog(
  [...CORE_ACTIONS, ...STANDARD_CATALOG_ACTIONS],
  project?.triggerCatalog?.actions
);

export function getTriggerEventDescriptor(eventType, project = null) {
  const type = text(eventType);
  return getTriggerEvents(project).find(event => event.value === type) || null;
}

export function getTriggerActionDescriptor(actionId, project = null) {
  const id = text(actionId);
  return getTriggerActions(project).find(action => action.value === id) || null;
}

export function getTriggerActionOperations(actionId, project = null) {
  return [...(getTriggerActionDescriptor(actionId, project)?.operations || [])];
}

export function getTriggerActionOperation(actionId, operationId, project = null) {
  const id = text(operationId);
  return getTriggerActionOperations(actionId, project).find(operation => operation.value === id) || null;
}

export const isSpatialTriggerEvent = (type, project = null) => (
  getTriggerEvents(project).some(item => item.value === type && item.spatial)
);

function schemaType(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  return typeof value;
}

function validateSchema(value, schema, path, errors) {
  if (!isObject(schema)) return;
  const actualType = schemaType(value);
  const typeMatches = schema.type === 'integer'
    ? Number.isInteger(value)
    : !schema.type || actualType === schema.type;
  if (!typeMatches) {
    errors.push(`${path} 必须是 ${schema.type}`);
    return;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${path} 不在允许值中`);
  }
  if (schema.type === 'object' && isObject(value)) {
    for (const field of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, field)) errors.push(`${path}.${field} 不能为空`);
    }
    for (const [field, child] of Object.entries(value)) {
      if (field === 'operation') continue;
      const childSchema = schema.properties?.[field];
      if (childSchema) validateSchema(child, childSchema, `${path}.${field}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}.${field} 未在参数 Schema 中登记`);
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((child, index) => validateSchema(child, schema.items, `${path}[${index}]`, errors));
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) errors.push(`${path} 不得小于 ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) errors.push(`${path} 不得大于 ${schema.maximum}`);
  }
  if (typeof value === 'string' && schema.minLength != null && value.length < schema.minLength) {
    errors.push(`${path} 长度不得小于 ${schema.minLength}`);
  }
}

export function validateTriggerActionParams(action, project = null, path = 'action') {
  const errors = [];
  const descriptor = getTriggerActionDescriptor(action?.action, project);
  if (!descriptor) return [`${path}.action 未登记: ${action?.action || ''}`];
  const params = action?.params ?? {};
  if (!isObject(params)) return [`${path}.params 必须是对象`];
  const operations = descriptor.operations || [];
  let paramsSchema = descriptor.paramsSchema;
  if (operations.length) {
    const operationId = text(params.operation);
    if (!operationId) errors.push(`${path}.params.operation 不能为空`);
    const operation = operations.find(candidate => candidate.value === operationId);
    if (operationId && !operation) errors.push(`${path}.params.operation 未登记: ${operationId}`);
    if (operation?.paramsSchema) paramsSchema = operation.paramsSchema;
  }
  validateSchema(params, paramsSchema, `${path}.params`, errors);
  return errors;
}

export function summarizeTrigger(trigger, project = null) {
  if (!trigger) return '未找到行为定义';
  const names = new Map(getTriggerActions(project).map(item => [item.value, item.label || item.value]));
  const actions = (trigger.do || []).map(item => {
    const actionName = names.get(item.action) || item.action || '?';
    const operation = getTriggerActionOperation(item.action, item.params?.operation, project);
    return operation ? `${actionName}／${operation.label}` : actionName;
  }).join(' → ') || '无动作';
  return `${trigger.when?.type || '?'} · ${actions}${trigger.once ? ' · 一次' : ''}${trigger.cooldown ? ` · ${trigger.cooldown}s` : ''}`;
}

export function validateTriggerDefinition(trigger, project = null) {
  const errors = [];
  if (!trigger?.id || typeof trigger.id !== 'string') errors.push('id 必须是非空字符串');
  if (trigger?.name !== undefined && (typeof trigger.name !== 'string' || !trigger.name.trim())) {
    errors.push('name 必须是非空字符串');
  }
  if (!trigger?.when?.type) errors.push('when.type 不能为空');
  const whenParams = trigger?.when?.params;
  if (whenParams !== undefined && !isObject(whenParams)) {
    errors.push('when.params 必须是对象');
  } else if (isObject(whenParams)) {
    const eventDescriptor = getTriggerEventDescriptor(trigger.when.type, project);
    if (eventDescriptor?.paramsSchema) {
      validateSchema(whenParams, eventDescriptor.paramsSchema, 'when.params', errors);
    }
  }
  if (!Array.isArray(trigger?.do)) errors.push('do 必须是数组');
  if (trigger?.sceneEventId !== undefined
    && (typeof trigger.sceneEventId !== 'string' || !trigger.sceneEventId.trim())) {
    errors.push('sceneEventId 必须是非空字符串');
  }
  if (trigger?.editorScope !== undefined) {
    const editorScope = trigger.editorScope;
    if (!isObject(editorScope)) {
      errors.push('editorScope 必须是对象');
    } else if (!Array.isArray(editorScope.sceneIds)) {
      errors.push('editorScope.sceneIds 必须是数组');
    } else {
      const normalized = editorScope.sceneIds.map(sceneId => text(sceneId));
      if (normalized.some(sceneId => !sceneId)) errors.push('editorScope.sceneIds 只能包含非空字符串');
      if (new Set(normalized).size !== normalized.length) errors.push('editorScope.sceneIds 不允许重复');
    }
  }
  if (trigger?.coordination !== undefined) {
    const coordination = trigger.coordination;
    if (!isObject(coordination)) {
      errors.push('coordination 必须是对象');
    } else {
      if (!text(coordination.group)) errors.push('coordination.group 必须是非空字符串');
      if (coordination.priority !== undefined && !Number.isInteger(coordination.priority)) {
        errors.push('coordination.priority 必须是整数');
      }
      const policy = coordination.policy ?? 'broadcast';
      if (!['broadcast', 'firstSuccess'].includes(policy)) errors.push('coordination.policy 仅允许 broadcast 或 firstSuccess');
      if (policy === 'firstSuccess' && !text(coordination.group)) errors.push('firstSuccess 必须声明 coordination.group');
    }
  }

  const known = new Set(getTriggerActions(project).map(item => item.value));
  const stepIds = new Set();
  const requiresStableSteps = Boolean(text(trigger?.flowGroupId) || text(trigger?.sceneEventId));
  const validateStepList = (actions, path) => {
    for (const [index, action] of (actions || []).entries()) {
      const stepPath = `${path}[${index}]`;
      if (Array.isArray(action?.branch)) {
        // 分支容器：无 action 键，递归校验各分支条件与子步骤（单 Trigger 多路径/多教程）
        action.branch.forEach((branch, bIndex) => {
          const branchPath = `${stepPath}.branch[${bIndex}]`;
          if (branch?.otherwise === true && branch?.when != null) {
            errors.push(`${branchPath} 不能同时设置 otherwise 与 when`);
          }
          if (!Array.isArray(branch?.do)) {
            errors.push(`${branchPath}.do 必须是数组`);
          } else {
            validateStepList(branch.do, `${branchPath}.do`);
          }
        });
      } else {
        if (!known.has(action?.action)) errors.push(`${stepPath}.action 未登记: ${action?.action || ''}`);
        const stepId = text(action?.stepId);
        if (requiresStableSteps && !stepId) errors.push(`${stepPath}.stepId 不能为空`);
        if (stepId && stepIds.has(stepId)) errors.push(`${stepPath}.stepId 重复: ${stepId}`);
        if (stepId) stepIds.add(stepId);
        if (requiresStableSteps && Object.prototype.hasOwnProperty.call(action || {}, 'await')) {
          errors.push(`${stepPath}.await 已废弃；TriggerSystem 始终严格串行等待并在失败时短路`);
        }
        if (action?.params?.await === true && action.action !== 'tutorial.command' && action.action !== 'dialogue.command') {
          errors.push(`${stepPath}.params.await 仅允许用于 tutorial.command / dialogue.command 步骤`);
        }
        errors.push(...validateTriggerActionParams(action, project, stepPath));
      }
    }
  };
  validateStepList(trigger?.do, 'do');
  return errors;
}

export default {
  getTriggerEvents,
  getTriggerEventDescriptor,
  getTriggerActions,
  getTriggerActionDescriptor,
  getTriggerActionOperations,
  getTriggerActionOperation,
  isSpatialTriggerEvent,
  summarizeTrigger,
  validateTriggerActionParams,
  validateTriggerDefinition
};
