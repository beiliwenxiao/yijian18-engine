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

import { describe, expect, it } from 'vitest';
import { ExpressionEngine, validateExpression } from '../src/systems/ExpressionEngine.js';
import {
  auditQuestGuidance,
  compileQuest,
  validateQuestDefinition
} from '../src/systems/quest/QuestRuntime.js';
import { TaskGraphSystem } from '../src/systems/TaskGraphSystem.js';
import { QuestTransactionService } from '../src/systems/QuestTransactionService.js';
import { loadProjectWithShards } from './support/projectFixture.js';

const project = await loadProjectWithShards();

const storyBoard = state => ({
  get: key => (key === 'storyState' ? state : undefined)
});

const evaluateWith = state => expression => new ExpressionEngine({
  blackboard: storyBoard(state)
}).eval(expression);

const TWO_OF_FOUR = {
  op: 'or',
  args: [
    { op: 'flag', name: 'story.ready' },
    {
      op: 'atLeast',
      count: 2,
      args: [
        { op: 'flag', name: 'story.a' },
        { op: 'flag', name: 'story.b' },
        { op: 'flag', name: 'story.c' },
        { op: 'flag', name: 'story.d' }
      ]
    }
  ]
};

const conditionQuest = () => ({
  id: 'quest.test.condition',
  title: '条件目标',
  scenes: ['S02'],
  accept: {
    mode: 'auto',
    when: { type: 'event', event: 'sceneEnter', params: { sceneId: 'S02' } },
    if: { op: 'flag', name: 'story.ready' }
  },
  steps: [
    {
      id: 'first',
      type: 'objective',
      objectiveType: 'commit.fact',
      target: 'story.test.first',
      title: '第一步',
      mapTargets: [{ sceneId: 'S02', targetId: 'S02-zone-camp-banner' }]
    },
    {
      id: 'gate',
      type: 'objective',
      objectiveType: 'state.condition',
      when: TWO_OF_FOUR,
      title: '任选两项',
      commitFact: 'story.test.gateDone',
      mapTargets: [{ sceneId: 'S02', targetId: 'S02-zone-camp-banner' }]
    },
    { id: 'after', type: 'action', action: 'showTip', params: { text: '完成' } },
    {
      id: 'last',
      type: 'objective',
      objectiveType: 'state.condition',
      when: { op: 'flag', name: 'story.ready' },
      inPlace: true,
      title: '原地'
    }
  ]
});

const conditionGraph = () => ({
  id: 'task.test.condition.graph',
  title: '条件图',
  entryNodeId: 'start',
  nodes: [
    { id: 'start', type: 'start', next: ['gate'] },
    { id: 'gate', type: 'objective', title: '任选两项', condition: TWO_OF_FOUR, next: ['complete'] },
    { id: 'complete', type: 'complete' }
  ]
});

const taskContext = () => ({
  preparedStateRevision: { stateId: 'quest:test.condition', stateRevision: 1 },
  commitStateRevision: revision => ({ ok: true, stateRevision: revision.stateRevision })
});

describe('ExpressionEngine 条件表达式', () => {
  it('atLeast 按成立项数聚合，支持 story. 路径', () => {
    const engine = new ExpressionEngine({
      blackboard: storyBoard({ a: true, b: true, c: false, d: false })
    });
    expect(engine.eval({
      op: 'atLeast',
      count: 2,
      args: [
        { op: 'flag', name: 'story.a' },
        { op: 'flag', name: 'story.b' },
        { op: 'flag', name: 'story.c' }
      ]
    })).toBe(true);
    expect(engine.eval({
      op: 'atLeast',
      count: 3,
      args: [
        { op: 'flag', name: 'story.a' },
        { op: 'flag', name: 'story.b' },
        { op: 'flag', name: 'story.c' }
      ]
    })).toBe(false);
  });

  it('validateExpression 拒绝空对象/未知 op/缺字段', () => {
    expect(validateExpression(TWO_OF_FOUR)).toEqual([]);
    expect(validateExpression({ op: 'and', args: [true, { op: 'flag', name: 'story.a' }] })).toEqual([]);
    expect(validateExpression({}).length).toBeGreaterThan(0);
    expect(validateExpression({ op: 'flag' }).length).toBeGreaterThan(0);
    expect(validateExpression({ op: 'atLeast', count: 0, args: [] }).length).toBeGreaterThan(0);
    expect(validateExpression({ op: 'no.such.op' }).length).toBeGreaterThan(0);
    expect(validateExpression({ var: 'x', op: '==' }).length).toBeGreaterThan(0);
  });
});

describe('QuestRuntime state.condition 编译与校验', () => {
  it('条件目标编译为 condition 节点，后续编排挂 task.objectiveCompleted', () => {
    const { taskGraph, triggers } = compileQuest(conditionQuest());
    const gate = taskGraph.nodes.find(node => node.id === 'gate');
    expect(gate.condition).toEqual(TWO_OF_FOUR);
    expect(gate.eventMatcher).toBeUndefined();

    const afterGate = triggers.find(trigger => trigger.id.endsWith('_after_gate'));
    expect(afterGate.when).toEqual({
      type: 'task.objectiveCompleted',
      params: { definitionId: 'quest.test.condition', nodeId: 'gate' }
    });

    const commitGate = triggers.find(trigger => trigger.id.endsWith('_commit_gate'));
    expect(commitGate, 'commitFact 目标应生成事实提交触发器').toBeTruthy();
    expect(commitGate.when).toEqual(afterGate.when);

    const accept = triggers.find(trigger => trigger.id.endsWith('_accept'));
    expect(accept.if).toEqual({ op: 'flag', name: 'story.ready' });
  });

  it('validateQuestDefinition：残缺条件/不支持字段/空 accept.if 全部报错', () => {
    expect(validateQuestDefinition(conditionQuest())).toEqual([]);

    const emptyWhen = conditionQuest();
    emptyWhen.steps[1].when = {};
    expect(validateQuestDefinition(emptyWhen).some(message => message.includes('.when'))).toBe(true);

    const badCount = conditionQuest();
    badCount.steps[1].requiredCount = 2;
    expect(validateQuestDefinition(badCount).some(message => message.includes('requiredCount'))).toBe(true);

    const badProgress = conditionQuest();
    badProgress.steps[1].progressBy = 'accepted';
    expect(validateQuestDefinition(badProgress).some(message => message.includes('progressBy'))).toBe(true);

    const withMatcher = conditionQuest();
    withMatcher.steps[1].eventMatcher = { type: 'state.transaction', payload: {} };
    expect(validateQuestDefinition(withMatcher).some(message => message.includes('eventMatcher'))).toBe(true);

    const emptyAcceptIf = conditionQuest();
    emptyAcceptIf.accept.if = {};
    expect(validateQuestDefinition(emptyAcceptIf).some(message => message.includes('accept.if'))).toBe(true);
  });
});

describe('TaskGraphSystem 条件目标求值', () => {
  it('激活时条件已成立：start 直接完成并上报 change', () => {
    const state = { ready: true, a: false, b: false, c: false, d: false };
    const system = new TaskGraphSystem({
      definitions: [conditionGraph()],
      evaluateCondition: evaluateWith(state)
    });
    const started = system.start('task.test.condition.graph', { actorId: 'p1' });
    expect(started.ok).toBe(true);
    expect(started.completed).toBe(true);
    expect(started.changes.some(change => change.nodeId === 'gate' && change.completed === true)).toBe(true);
  });

  it('条件在后续事件到达时成立：consumeEvent 完成目标', () => {
    const state = { ready: false, a: true, b: false, c: false, d: false };
    const system = new TaskGraphSystem({
      definitions: [conditionGraph()],
      evaluateCondition: evaluateWith(state)
    });
    system.start('task.test.condition.graph', { actorId: 'p1' });
    expect(system.canConsumeEvent({
      eventId: 'evt-probe-0',
      type: 'state.transaction',
      payload: { definitionId: 'probe' }
    }, 'p1')).toBe(false);

    state.b = true;
    expect(system.canConsumeEvent({
      eventId: 'evt-probe-1',
      type: 'state.transaction',
      payload: { definitionId: 'probe' }
    }, 'p1')).toBe(true);

    const consumed = system.consumeEvent({
      eventId: 'evt-probe-1',
      type: 'state.transaction',
      payload: { definitionId: 'probe' }
    }, { actorId: 'p1' });
    expect(consumed.changes.some(change => change.nodeId === 'gate' && change.completed === true)).toBe(true);
    expect(system.getProjection('p1')).toEqual([]);
  });

  it('未注入求值器时条件目标保持 active（不误完成）', () => {
    const system = new TaskGraphSystem({ definitions: [conditionGraph()] });
    system.start('task.test.condition.graph', { actorId: 'p1' });
    const consumed = system.consumeEvent({
      eventId: 'evt-no-evaluator',
      type: 'state.transaction',
      payload: { definitionId: 'probe' }
    });
    expect(consumed.completedInstances).toEqual([]);
    expect(system.getProjection('p1')[0]?.nodes.some(node => node.nodeId === 'gate' && node.status === 'active')).toBe(true);
  });

  it('QuestTransactionService 在条件完成时发布 task.objectiveCompleted', async () => {
    const state = { ready: false, a: true, b: false, c: false, d: false };
    const system = new TaskGraphSystem({
      definitions: [conditionGraph()],
      evaluateCondition: evaluateWith(state)
    });
    const service = new QuestTransactionService({ taskGraphSystem: system });
    const context = taskContext();
    const startOutcome = await service._executeTaskGraph({
      operation: 'task.start',
      command: { operationId: 'op-start-condition', payload: { definitionId: 'task.test.condition.graph' } },
      context,
      actorId: 'p1'
    });
    expect(startOutcome.result.ok).toBe(true);

    state.b = true;
    const outcome = await service._executeTaskGraph({
      operation: 'task.event',
      command: {
        operationId: 'op-condition-probe',
        payload: {
          event: {
            eventId: 'evt-condition-probe',
            type: 'state.transaction',
            payload: { definitionId: 'probe' }
          }
        }
      },
      context,
      actorId: 'p1'
    });
    const completed = outcome.applicationEvents.find(event => event.type === 'task.objectiveCompleted');
    expect(completed, '条件完成应发布 task.objectiveCompleted').toBeTruthy();
    expect(completed.payload).toMatchObject({
      definitionId: 'task.test.condition.graph',
      nodeId: 'gate',
      completed: true
    });
  });
});

describe('任务引导审计与 S02 内容契约', () => {
  it('auditQuestGuidance 报缺引导/自证/重复生产者/sceneEnter 单条件', () => {
    const audit = auditQuestGuidance({
      quests: [
        {
          id: 'quest.audit.a',
          accept: { mode: 'auto', when: { type: 'event', event: 'sceneEnter', params: { sceneId: 'S02' } } },
          steps: [
            { id: 'produce', type: 'action', action: 'state.transaction', params: { definitionId: 'fact.self' } },
            { id: 'self', type: 'objective', objectiveType: 'commit.fact', target: 'fact.self', title: '自证' },
            { id: 'unguided', type: 'objective', objectiveType: 'commit.fact', target: 'fact.other', title: '无引导' }
          ]
        },
        {
          id: 'quest.audit.b',
          steps: [
            { id: 'inPlace', type: 'objective', objectiveType: 'commit.fact', target: 'fact.other', title: '原地', inPlace: true }
          ]
        }
      ],
      triggers: [
        { id: 'trg.a', do: [{ action: 'state.transaction', params: { definitionId: 'fact.other' } }] },
        { id: 'trg.b', do: [{ action: 'state.transaction', params: { definitionId: 'fact.other' } }] }
      ]
    });
    const codes = audit.warnings.map(warning => warning.code);
    expect(codes).toContain('objectiveWithoutMapTarget');
    expect(codes).toContain('selfSatisfiedObjective');
    expect(codes).toContain('duplicateFactProducer');
    expect(codes).toContain('sceneEnterOnlyAcceptance');
    expect(audit.stats).toMatchObject({ quests: 2, objectives: 3, guided: 0, inPlace: 1 });
  });

  it('S02 目标全部有引导或原地标记，守营条件与 S09 接取前置在数据里成立', () => {
    const s02Objectives = project.quests
      .filter(quest => quest.id.startsWith('task.s02.'))
      .flatMap(quest => quest.steps || [])
      .filter(step => step.type === 'objective');
    expect(s02Objectives.length).toBeGreaterThan(0);
    expect(s02Objectives.every(step => step.inPlace === true
      || step.mapTarget
      || (Array.isArray(step.mapTargets) && step.mapTargets.length > 0))).toBe(true);

    const summons = project.quests.find(quest => quest.id === 'task.s02.summons');
    const stewardship = summons.steps.find(step => step.id === 'stewardship');
    expect(stewardship.objectiveType).toBe('state.condition');
    expect(stewardship.commitFact).toBe('story.s02.stewardship.ready');

    const join = project.quests.find(quest => quest.id === 'task.s09.joinYellowTurban');
    expect(join.accept.if).toEqual({ op: 'flag', name: 'story.s02StewardshipReady' });
    const encounter = project.quests.find(quest => quest.id === 'task.s09.encounterPatrol');
    expect(encounter.accept.tracking).toBe(false);

    const s02Warnings = auditQuestGuidance(project).warnings
      .filter(warning => warning.questId?.startsWith('task.s02.') && warning.code === 'objectiveWithoutMapTarget');
    expect(s02Warnings).toEqual([]);
  });
});
