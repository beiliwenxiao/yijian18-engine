/************************************************************
 * 任务图定义漂移迁移（旧档读档容错）回归测试。
 *
 * 背景：S02 开场裁决选择移除（2026-11-30）——task.s02.verdict 定义从
 * choice 双选项节点（zhangjiaoChoice.save / zhangjiaoChoice.ignore）收敛为
 * 单目标 zhangjiaoVerdict。旧档实例 nodeStates 携带已不存在的节点 id，
 * SnapshotManager.restore 先跑 quests 服务 validate → 按「节点已不存在 /
 * 缺少节点状态」拒绝 → 整体读档失败。
 *
 * 修复：TaskGraphSystem.migrateSnapshot 定义漂移迁移（结构对账 + 图不变式重推）
 * + QuestTransactionService.taskNodeMigrations 项目级语义合并
 * （旧选项节点 succeeded → zhangjiaoVerdict 继承 succeeded）。
 * 用真实工程数据（project/quests.json 编译产物）验证旧档读入续走。
 ************************************************************/

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TaskGraphSystem } from '../src/systems/TaskGraphSystem.js';
import { QuestTransactionService } from '../src/systems/QuestTransactionService.js';
import { compileQuestProject } from '../src/systems/quest/QuestRuntime.js';
import { QUEST_RUNTIME_SCHEMA_VERSION } from '../src/systems/QuestRuntimeState.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_DIR = path.join(ROOT, 'example/sanguo_zhangjiao');
const readProjectJson = relativePath => JSON.parse(fs.readFileSync(path.join(PROJECT_DIR, relativePath), 'utf8'));

/** 用真实工程 quests.json 编译出当前 verdict/rescue 定义的任务图系统。 */
function buildSystem() {
  const quests = readProjectJson('project/quests.json');
  const questIds = ['task.s02.verdict', 'task.s02.rescue'];
  const picked = questIds.map(id => {
    const quest = quests.find(entry => entry?.id === id);
    expect(quest, `${id} 定义存在`).toBeTruthy();
    return quest;
  });
  const compiled = compileQuestProject({ quests: picked });
  const graph = compiled.taskGraphs.find(entry => entry.id === 'task.s02.verdict');
  // 当前定义的 objective 节点应为线性链（无 choice 分支）
  expect(graph.nodes.filter(node => node.type === 'objective').map(node => node.id))
    .toEqual(['zhangjiaoVerdict', 'awakeningDone']);
  return new TaskGraphSystem({ definitions: compiled.taskGraphs });
}

const nodeState = (status, eventIds = []) => ({ status, eventIds, selectedBranchId: null, progress: eventIds.length });

/** 构造旧档格式的 taskGraph 快照：nodeStates 携带已删除的 choice 选项节点，缺 zhangjiaoVerdict。 */
function makeOldTaskGraphSnapshot({ choiceSucceeded = true } = {}) {
  return {
    schemaVersion: 1,
    nextInstanceSequence: 3,
    instances: [{
      instanceId: 'task.s02.verdict.main',
      definitionId: 'task.s02.verdict',
      actorId: 'player-1',
      status: 'active',
      tracking: true,
      startedByEventId: 'evt-scene-enter',
      startedLogicalTime: 0,
      completedLogicalTime: null,
      nodeStates: {
        start: nodeState('succeeded', ['evt-scene-enter']),
        'zhangjiaoChoice.save': nodeState(choiceSucceeded ? 'succeeded' : 'active', choiceSucceeded ? ['evt-choice-save'] : []),
        'zhangjiaoChoice.ignore': nodeState('active'),
        awakeningDone: nodeState(choiceSucceeded ? 'active' : 'locked'),
        complete: nodeState('locked')
      },
      eventIds: ['evt-scene-enter', ...(choiceSucceeded ? ['evt-choice-save'] : [])]
    }]
  };
}

const VERDICT_MIGRATIONS = {
  'task.s02.verdict': {
    mergedNodes: { zhangjiaoVerdict: ['zhangjiaoChoice.save', 'zhangjiaoChoice.ignore'] }
  }
};

describe('TaskGraphSystem.migrateSnapshot 定义漂移迁移', () => {
  it('结构对账：旧档失效节点被丢弃、新增节点按前驱解锁（无语义映射也能过校验）', () => {
    const system = buildSystem();
    const migrated = system.migrateSnapshot(makeOldTaskGraphSnapshot({ choiceSucceeded: false }));
    expect(migrated).not.toBe(makeOldTaskGraphSnapshot({ choiceSucceeded: false }));
    const state = migrated.instances[0].nodeStates;
    expect(state['zhangjiaoChoice.save']).toBeUndefined();
    expect(state['zhangjiaoChoice.ignore']).toBeUndefined();
    // start 已 succeeded → zhangjiaoVerdict 解锁 → _stabilize 激活
    expect(state.zhangjiaoVerdict.status).toBe('active');
    expect(system.validate(migrated).ok).toBe(true);
  });

  it('语义合并：旧选项节点 succeeded → 新目标继承 succeeded（项目映射）', () => {
    const system = buildSystem();
    const migrated = system.migrateSnapshot(makeOldTaskGraphSnapshot({ choiceSucceeded: true }), VERDICT_MIGRATIONS);
    const state = migrated.instances[0].nodeStates;
    expect(state.zhangjiaoVerdict.status).toBe('succeeded');
    expect(state.zhangjiaoVerdict.eventIds).toEqual(['evt-choice-save']);
    expect(state.awakeningDone.status).toBe('active');
    expect(state.complete.status).toBe('locked');
    expect(system.validate(migrated).ok).toBe(true);
  });

  it('幂等：节点集合已对齐的快照原样返回（不重置稳定状态）', () => {
    const system = buildSystem();
    system.start('task.s02.verdict', { instanceId: 'task.s02.verdict.main', actorId: 'player-1' });
    const aligned = system.snapshot();
    expect(system.migrateSnapshot(aligned, VERDICT_MIGRATIONS)).toBe(aligned);
  });

  it('definition 缺失的实例原样保留（validate 仍按未知定义拒绝）', () => {
    const system = buildSystem();
    const snapshot = makeOldTaskGraphSnapshot();
    snapshot.instances.push({
      instanceId: 'task.gone.main', definitionId: 'task.gone', actorId: 'player-1',
      status: 'active', tracking: true, nodeStates: {}, eventIds: []
    });
    const migrated = system.migrateSnapshot(snapshot);
    expect(migrated.instances[1].nodeStates).toEqual({});
    expect(system.validate(migrated).ok).toBe(false);
  });
});

describe('QuestTransactionService 旧档读入（真实工程定义）', () => {
  function buildService() {
    const system = buildSystem();
    const service = new QuestTransactionService({
      taskGraphSystem: system,
      taskNodeMigrations: VERDICT_MIGRATIONS,
      getDefaultActorId: () => 'player-1'
    });
    return { system, service };
  }

  const makeQuestsSection = taskGraph => ({
    schemaVersion: QUEST_RUNTIME_SCHEMA_VERSION,
    definitionRevision: 0,
    actors: [],
    taskGraph
  });

  it('旧档 validate/restore 不再被失效节点拒绝，任务续走到当前目标', async () => {
    const { system, service } = buildService();
    const data = makeQuestsSection(makeOldTaskGraphSnapshot({ choiceSucceeded: true }));
    const checked = service.validate(data);
    expect(checked.errors, JSON.stringify(checked.errors)).toEqual([]);
    expect(checked.ok).toBe(true);

    const restored = service.restore(data);
    expect(restored.errors, JSON.stringify(restored.errors)).toEqual([]);
    expect(restored.ok).toBe(true);

    // 追踪投影：verdict 实例按迁移后状态续走——zhangjiaoVerdict 已完成，当前目标 awakeningDone
    const projection = system.getProjection('player-1');
    const verdict = projection.find(task => task.definitionId === 'task.s02.verdict');
    expect(verdict, 'verdict 实例应在追踪投影中').toBeTruthy();
    expect(verdict.nodes.map(node => node.nodeId)).toEqual(['awakeningDone']);
  });

  it('restore 幂等：迁移后的运行态再次 validate/restore 保持稳定', () => {
    const { service } = buildService();
    const data = makeQuestsSection(makeOldTaskGraphSnapshot({ choiceSucceeded: true }));
    expect(service.restore(data).ok).toBe(true);
    const reserialized = service.serialize();
    expect(service.validate(reserialized).ok).toBe(true);
    expect(service.restore(reserialized).ok).toBe(true);
    const projection = service.taskGraphSystem.getProjection('player-1');
    expect(projection.find(task => task.definitionId === 'task.s02.verdict')).toBeTruthy();
  });
});

describe('任务归属 actor 归一（附身期挂错附身体回归）', () => {
  /**
   * 背景：触发器命令（task.command）的 actorRef 兜底 ctx.player.id——附身剧情切换
   * playerEntity 后该 id 是附身体（张角）。觉醒对话结束（附身期）auto-accept 的
   * task.s02.rescue 实例被挂到张角 id，而 HUD 投影/事件消费按稳定主角引用过滤，
   * instance.actorId 失配 → 投影为空（任务框消失）且目标事件全部无法消费。
   * 修复：QuestTransactionService.execute 归一归属（getDefaultActorId 优先）；
   * 存量档读档时按 taskActorNormalize 改写 active 实例 actorId。
   */

  function buildService({ withNormalize = true } = {}) {
    const system = buildSystem();
    const service = new QuestTransactionService({
      taskGraphSystem: system,
      taskNodeMigrations: VERDICT_MIGRATIONS,
      getDefaultActorId: () => 'player-1',
      ...(withNormalize ? { taskActorNormalize: () => 'player-1' } : {})
    });
    return { system, service };
  }

  const makeQuestsSection = taskGraph => ({
    schemaVersion: QUEST_RUNTIME_SCHEMA_VERSION,
    definitionRevision: 0,
    actors: [],
    taskGraph
  });

  /** execute 直调的命令网关 context 最小桩（真实环境由 commandGateway 准备）。 */
  const gatewayContext = {
    preparedStateRevision: { stateId: 'quest:test', stateRevision: 0 },
    commitStateRevision: prepared => ({ ok: true, stateRevision: (prepared?.stateRevision || 0) + 1 })
  };

  it('execute 归一：附身期触发器命令（actorRef=张角）接取的任务归属主角', async () => {
    const { system, service } = buildService({ withNormalize: false });
    const result = await service.execute({
      actorRef: 'zhangjiao-possessed',
      payload: {
        definitionId: 'task.s02.rescue',
        instanceId: 'task.s02.rescue.main',
        operation: 'task.start',
        tracking: true
      }
    }, gatewayContext);
    // execute 返回命令信封（{ result, committedEvents, applicationEvents }）
    expect(result.result?.status, JSON.stringify(result.result?.error || result)).toBe('committed');
    const instance = system.instances.get('task.s02.rescue.main');
    expect(instance?.actorId, '归属应归一为稳定主角引用而非附身体').toBe('player-1');
    expect(system.getProjection('player-1').some(task => task.definitionId === 'task.s02.rescue')).toBe(true);
  });

  it('未注入 getDefaultActorId 时回落命令 actorId（引擎直用零回归）', async () => {
    const system = buildSystem();
    const service = new QuestTransactionService({ taskGraphSystem: system });
    const result = await service.execute({
      actorRef: 'npc-quest-giver',
      // 真实链路经 CommandAdapter 把 actorRef 映射为 command.actorId，直调时同形补齐
      actorId: 'npc-quest-giver',
      payload: { definitionId: 'task.s02.rescue', instanceId: 'task.s02.rescue.main', operation: 'task.start', tracking: true }
    }, gatewayContext);
    expect(result.result?.status).toBe('committed');
    expect(system.instances.get('task.s02.rescue.main')?.actorId).toBe('npc-quest-giver');
  });

  it('存量档读档归一：旧档 rescue 实例挂张角 id → restore 后改回主角引用且投影恢复', () => {
    const { system, service } = buildService();
    // 构造「旧版本行为」的存量档：附身期 accept → 实例 actorId=张角
    system.start('task.s02.rescue', { instanceId: 'task.s02.rescue.main', actorId: 'zhangjiao-possessed' });
    const data = makeQuestsSection(system.snapshot());
    expect(system.instances.get('task.s02.rescue.main')?.actorId).toBe('zhangjiao-possessed');
    // 归一前投影失配（复现症状）
    expect(system.getProjection('player-1').some(task => task.definitionId === 'task.s02.rescue')).toBe(false);

    const restored = service.restore(data);
    expect(restored.errors, JSON.stringify(restored.errors)).toEqual([]);
    expect(restored.ok).toBe(true);
    expect(system.instances.get('task.s02.rescue.main')?.actorId).toBe('player-1');
    expect(system.getProjection('player-1').some(task => task.definitionId === 'task.s02.rescue')).toBe(true);
  });
});
