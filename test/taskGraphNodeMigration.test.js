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

/** 用真实工程 quests.json 编译出当前 verdict 定义的任务图系统。 */
function buildSystem() {
  const quests = readProjectJson('project/quests.json');
  const verdictQuest = quests.find(quest => quest?.id === 'task.s02.verdict');
  expect(verdictQuest, 'task.s02.verdict 定义存在').toBeTruthy();
  const compiled = compileQuestProject({ quests: [verdictQuest] });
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
