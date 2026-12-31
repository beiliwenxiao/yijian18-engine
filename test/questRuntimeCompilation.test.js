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
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateQuestDefinition,
  compileQuestProject,
  compileQuest,
  compileAcceptWhen,
  validateQuestCompilation
} from '../src/systems/quest/QuestRuntime.js';
import {
  buildFactCatalog,
  deriveFactsFromCommands,
  factPathsByDefinitionId
} from '../src/systems/quest/FactCatalog.js';
import { TaskGraphSystem } from '../src/systems/TaskGraphSystem.js';
import { QuestTransactionService } from '../src/systems/QuestTransactionService.js';
import { GameLoader } from '../src/core/GameLoader.js';
import { loadProjectWithShards } from './support/projectFixture.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
const project = await loadProjectWithShards();

const SAMPLE_QUEST = {
  id: 'quest.test.survival',
  title: '荒原求生',
  description: '测试任务',
  category: 'main',
  scenes: ['S01'],
  accept: { mode: 'auto', when: { type: 'fact', fact: 'story.test.introDone' } },
  steps: [
    { id: 'intro', type: 'dialogue', dialogueId: 'dlg_test_intro', await: true },
    { id: 'tut', type: 'tutorial', tutorialId: 'tut_test_move', await: true },
    { id: 'wood', type: 'objective', objectiveType: 'gather.item', target: 'resource.wood', requiredCount: 3, title: '采集木材' },
    { id: 'spawn', type: 'action', action: 'state.transaction', params: { definitionId: 'story.test.wolfSpawn' } },
    { id: 'wolf', type: 'objective', objectiveType: 'kill.enemy', target: 'story.test.wolfKilled', requiredCount: 1, title: '击杀野狼' },
    { id: 'tip', type: 'action', action: 'showTip', params: { text: '完成' } }
  ],
  completion: { mode: 'allObjectives' },
  rewards: [
    { type: 'state', definitionId: 'story.test.survivalDone' },
    { type: 'items', items: [{ itemId: 'item.potion', count: 2 }] }
  ]
};

describe('QuestRuntime Quest v2 编译器', () => {
  it('空 quests[] 返回空产物（零回归直通）', () => {
    expect(compileQuestProject({})).toEqual({ taskGraphs: [], triggers: [] });
    expect(compileQuestProject({ quests: [] })).toEqual({ taskGraphs: [], triggers: [] });
    expect(compileQuestProject(null)).toEqual({ taskGraphs: [], triggers: [] });
  });

  it('choice 步骤编译：分支选项目标并列解锁，任一分支链走到 complete 即任务完成', () => {
    const CHOICE_QUEST = {
      id: 'quest.test.verdict',
      title: '抉择',
      steps: [
        { id: 'prologue', type: 'dialogue', dialogueId: 'dlg.verdict', await: true },
        {
          id: 'makeVerdict',
          type: 'choice',
          dialogueId: 'dlg.verdict',
          title: '张角的抉择',
          options: [
            {
              choice: 'save',
              title: '救他',
              steps: [
                { type: 'action', action: 'scenario.command', params: { operation: 'army.rescue.begin' } },
                { id: 'carry', type: 'objective', objectiveType: 'interact.entity', target: 'S02-camp-rescue', title: '抬回营地' }
              ]
            },
            {
              choice: 'kill',
              title: '杀了',
              steps: [
                { type: 'action', action: 'ending.command', params: { endingId: 'ending.s02.heartless' } }
              ]
            }
          ]
        }
      ]
    };
    const { taskGraph, triggers } = compileQuest(CHOICE_QUEST, project);
    const byId = new Map(taskGraph.nodes.map(node => [node.id, node]));
    // 分支选项目标：start 并列解锁两个选项 objective
    expect(byId.get('start').next).toEqual(['makeVerdict.save', 'makeVerdict.kill']);
    expect(byId.get('makeVerdict.save').eventMatcher).toEqual({
      type: 'dialogueChoice', payload: { id: 'dlg.verdict', choiceId: 'save' }
    });
    expect(byId.get('makeVerdict.save').title).toBe('救他');
    expect(byId.get('makeVerdict.kill').eventMatcher).toEqual({
      type: 'dialogueChoice', payload: { id: 'dlg.verdict', choiceId: 'kill' }
    });
    // save 分支含子链 objective；kill 分支无子链直接到 complete
    expect(byId.get('makeVerdict.save').next).toEqual(['makeVerdict.save.carry']);
    expect(byId.get('makeVerdict.kill').next).toEqual(['complete']);
    expect(byId.get('makeVerdict.save.carry').eventMatcher).toEqual({
      type: 'interact', payload: { target: 'S02-camp-rescue' }
    });
    expect(byId.get('makeVerdict.save.carry').next).toEqual(['complete']);
    // intro 对话进开场触发器；选项段各自进 after 触发器（选项步骤选择后执行）
    const intro = triggers.find(trigger => trigger.id === 'trg_quest.test.verdict_intro');
    expect(intro.do.map(action => action.action)).toEqual(['dialogue.command']);
    const saveAfter = triggers.find(trigger => trigger.id === 'trg_quest.test.verdict_after_makeVerdict.save');
    expect(saveAfter.when).toEqual({ type: 'dialogueChoice', params: { id: 'dlg.verdict', choiceId: 'save' } });
    expect(saveAfter.do.map(action => action.action)).toEqual(['scenario.command']);
    const killAfter = triggers.find(trigger => trigger.id === 'trg_quest.test.verdict_after_makeVerdict.kill');
    expect(killAfter.do.map(action => action.action)).toEqual(['ending.command']);
  });

  it('commitFact：objective 声明事实提交时生成 commit 触发器（同事件 once 提交状态事务）', () => {
    const COMMIT_QUEST = {
      id: 'quest.test.commit',
      title: '事实提交',
      steps: [
        {
          id: 'arrive',
          type: 'objective',
          objectiveType: 'custom.event',
          eventMatcher: { type: 'enterRegion', payload: { regionId: 'S02-camp-rescue' } },
          commitFact: 'story.test.arrived',
          title: '抵达营地'
        }
      ]
    };
    const { triggers } = compileQuest(COMMIT_QUEST, project);
    const commit = triggers.find(trigger => trigger.id === 'trg_quest.test.commit_commit_arrive');
    expect(commit).toBeTruthy();
    expect(commit.when).toEqual({ type: 'enterRegion', params: { regionId: 'S02-camp-rescue' } });
    expect(commit.once).toBe(true);
    expect(commit.do).toEqual([{
      action: 'state.transaction',
      params: { definitionId: 'story.test.arrived' },
      stepId: 'commit.arrive'
    }]);
  });

  it('validateQuestDefinition：choice 缺 dialogueId/options/选项重名与 commitFact 空值报错', () => {
    const errors = validateQuestDefinition({
      id: 'quest.test.bad', title: '坏例子',
      steps: [
        { id: 'c1', type: 'choice', options: [{ choice: 'a' }] },
        { id: 'c2', type: 'choice', dialogueId: 'dlg.x', options: [] },
        { id: 'c3', type: 'choice', dialogueId: 'dlg.x', options: [{ choice: 'a' }, { choice: 'a' }] },
        { id: 'o1', type: 'objective', objectiveType: 'commit.fact', target: 'story.x', commitFact: '  ' }
      ]
    });
    expect(errors.some(error => error.includes('steps[0].dialogueId'))).toBe(true);
    expect(errors.some(error => error.includes('steps[1].options'))).toBe(true);
    expect(errors.some(error => error.includes('steps[2].options[1].choice 重复'))).toBe(true);
    expect(errors.some(error => error.includes('steps[3].commitFact'))).toBe(true);
  });

  it('event 编排步骤：编译为独立触发器（when 事件→动作链），不占任务目标节点', () => {
    const EVENT_QUEST = {
      id: 'quest.test.directed',
      title: '编排',
      steps: [
        {
          id: 'porridgeWaves',
          type: 'event',
          title: '施粥五批',
          eventMatcher: { type: 'dialogueEnd', params: { id: 'dialogue.s02.awakening' } },
          steps: [
            { id: 'lay', type: 'action', action: 'state.transaction', params: { definitionId: 'story.s02.porridge.laid' } },
            { id: 'spawn', type: 'action', action: 'spawnPlacements', params: { selector: { group: 'S02-porridge-batch-1' } } }
          ]
        },
        { id: 'goal', type: 'objective', objectiveType: 'commit.fact', target: 'story.s02.porridge.laid', title: '施粥赈济' }
      ]
    };
    const { taskGraph, triggers } = compileQuest(EVENT_QUEST, project);
    // event 步骤不产生节点：start → goal → complete
    expect(taskGraph.nodes.map(node => node.id)).toEqual(['start', 'goal', 'complete']);
    const eventTrigger = triggers.find(trigger => trigger.id === 'trg_quest.test.directed_event_porridgeWaves');
    expect(eventTrigger).toBeTruthy();
    expect(eventTrigger.once).toBe(true);
    expect(eventTrigger.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.awakening' } });
    expect(eventTrigger.do.map(action => action.action)).toEqual(['state.transaction', 'spawnPlacements']);
  });

  it('gates 附属字段：objective 原样带入任务图节点供编辑器反向查询与定位', () => {
    const GATE_QUEST = {
      id: 'quest.test.gate',
      title: '门引用',
      steps: [
        {
          id: 'enter',
          type: 'objective',
          objectiveType: 'commit.fact',
          target: 'story.test.inside',
          title: '进庇护所',
          gates: [
            { sceneId: 'S01', placementId: 'S01-shelter-door', bindingId: 'S01-binding-shelter-enter' }
          ]
        }
      ]
    };
    const { taskGraph } = compileQuest(GATE_QUEST, project);
    const node = taskGraph.nodes.find(candidate => candidate.id === 'enter');
    expect(node.gates).toEqual([
      { sceneId: 'S01', placementId: 'S01-shelter-door', bindingId: 'S01-binding-shelter-enter' }
    ]);
  });

  it('taskGraph 编译：objective 直连成链（裸 nodeId 与手写任务图寻址一致），matcher 由目标类型目录生成', () => {
    const { taskGraph } = compileQuest(SAMPLE_QUEST, project);
    expect(taskGraph.id).toBe('quest.test.survival');
    expect(taskGraph.entryNodeId).toBe('start');
    const types = taskGraph.nodes.map(node => node.type);
    expect(types).toEqual(['start', 'objective', 'objective', 'complete']);
    const wood = taskGraph.nodes.find(node => node.id === 'wood');
    expect(wood.eventMatcher).toEqual({ type: 'gathering.completed', payload: { itemId: 'resource.wood' } });
    expect(wood.progressBy).toBe('accepted');
    expect(wood.requiredCount).toBe(3);
    expect(wood.next).toEqual(['wolf']);
    const wolf = taskGraph.nodes.find(node => node.id === 'wolf');
    expect(wolf.eventMatcher).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.test.wolfKilled' } });
    expect(wolf.progressBy).toBeUndefined();
    // 非 objective 步骤不进节点链（藏进编排触发器 do 链）
    expect(taskGraph.nodes.find(node => node.id === 'intro')).toBeUndefined();
  });

  it('触发器编译：accept/intro/目标后段/completion 四类产物齐全且语义正确', () => {
    const { triggers } = compileQuest(SAMPLE_QUEST, project);
    const ids = triggers.map(trigger => trigger.id);
    expect(ids).toEqual([
      'trg_quest.test.survival_accept',
      'trg_quest.test.survival_intro',
      'trg_quest.test.survival_after_wood',
      'trg_quest.test.survival_after_wolf',
      'trg_quest.test.survival_complete'
    ]);

    const accept = triggers[0];
    expect(accept.when).toEqual({ type: 'state.transaction', params: { definitionId: 'story.test.introDone' } });
    expect(accept.once).toBe(true);
    expect(accept.editorScope).toEqual({ sceneIds: ['S01'] });
    expect(accept.do[0].params).toEqual({
      definitionId: 'quest.test.survival',
      instanceId: 'quest.test.survival.main',
      operation: 'task.start',
      tracking: true
    });

    const intro = triggers[1];
    expect(intro.when).toEqual({ type: 'task.started', params: { definitionId: 'quest.test.survival' } });
    expect(intro.do.map(action => action.action)).toEqual(['dialogue.command', 'tutorial.command']);
    expect(intro.do[0].params).toEqual({ dialogueId: 'dlg_test_intro', operation: 'start', await: true });
    expect(intro.do[1].params).toEqual({ operation: 'show', tutorialId: 'tut_test_move', await: true });

    const afterWood = triggers[2];
    // objective 的 eventMatcher 兼作编排触发器 when（同一事件双消费：任务图 + 编排）
    expect(afterWood.when).toEqual({ type: 'gathering.completed', params: { itemId: 'resource.wood' } });
    expect(afterWood.do.map(action => action.action)).toEqual(['state.transaction']);

    const completion = triggers[4];
    expect(completion.when).toEqual({ type: 'task.completed', params: { definitionId: 'quest.test.survival' } });
    expect(completion.do.map(action => action.action)).toEqual(['state.transaction', 'giveReward']);
    expect(completion.do[1].params).toEqual({ items: [{ id: 'item.potion', quantity: 2 }] });
  });

  it('manual 接取不生成 accept 触发器；无 scenes 不带 editorScope；accept.when 三来源编译', () => {
    const manual = compileQuest({ ...SAMPLE_QUEST, accept: { mode: 'manual', when: SAMPLE_QUEST.accept.when } }, project);
    expect(manual.triggers.some(trigger => trigger.id.endsWith('_accept'))).toBe(false);

    const globalQuest = compileQuest({ ...SAMPLE_QUEST, scenes: [] }, project);
    expect(globalQuest.triggers.every(trigger => trigger.editorScope === undefined)).toBe(true);

    expect(compileAcceptWhen({ type: 'questCompleted', questId: 'quest.a.b' }))
      .toEqual({ type: 'task.completed', params: { definitionId: 'quest.a.b' } });
    expect(compileAcceptWhen({ type: 'event', event: 'sceneEnter', params: { sceneId: 'S01' } }))
      .toEqual({ type: 'sceneEnter', params: { sceneId: 'S01' } });
  });

  it('编译确定性：同一定义两次编译产物 JSON 完全一致（per-trigger fingerprint 稳定的前提）', () => {
    const first = JSON.stringify(compileQuest(SAMPLE_QUEST, project));
    const second = JSON.stringify(compileQuest(structuredClone(SAMPLE_QUEST), project));
    expect(first).toBe(second);
  });

  it('编译产物通过 TaskGraphSystem 与 TriggerCatalog 的唯一校验器（与手写定义同规同矩）', () => {
    const compilation = compileQuest(SAMPLE_QUEST, project);
    expect(validateQuestCompilation(compilation, project)).toEqual([]);
  });

  it('validateQuestDefinition：缺失字段 / 未知目标类型 / 重复步骤 id 报错', () => {
    expect(validateQuestDefinition({ id: 'a.b', title: 'x', steps: [] }).length).toBeGreaterThan(0);
    expect(validateQuestDefinition({ ...SAMPLE_QUEST, steps: SAMPLE_QUEST.steps.map(step => ({ ...step, id: 'dup' })) }).length).toBeGreaterThan(0);
    expect(validateQuestDefinition({
      ...SAMPLE_QUEST,
      steps: [{ id: 'x', type: 'objective', objectiveType: 'no.such.type', target: 'y' }]
    }).some(message => message.includes('未在目标类型目录登记'))).toBe(true);
    expect(validateQuestDefinition(SAMPLE_QUEST)).toEqual([]);
  });

  it('QuestTransactionService：task.started/task.completed 应用事件带顶层 definitionId/instanceId（触发器浅匹配契约）', async () => {
    const { taskGraph } = compileQuest(SAMPLE_QUEST, project);
    const system = new TaskGraphSystem({ definitions: [taskGraph] });
    const service = new QuestTransactionService({ taskGraphSystem: system });
    const context = {
      preparedStateRevision: { stateId: 'quest:test', stateRevision: 1 },
      commitStateRevision: revision => ({ ok: true, stateRevision: revision.stateRevision })
    };
    const startOutcome = await service._executeTaskGraph({
      operation: 'task.start',
      command: { operationId: 'op-start', payload: { definitionId: 'quest.test.survival' } },
      context,
      actorId: 'player-1'
    });
    expect(startOutcome.result.ok).toBe(true);
    expect(startOutcome.result.value.definitionId).toBe('quest.test.survival');
    expect(startOutcome.applicationEvents[0].type).toBe('task.started');
    expect(startOutcome.applicationEvents[0].payload.definitionId).toBe('quest.test.survival');

    await service._executeTaskGraph({
      operation: 'task.event',
      command: {
        operationId: 'op-wood',
        payload: { event: { eventId: 'evt-wood-1', type: 'gathering.completed', payload: { itemId: 'resource.wood', accepted: 3 } } }
      },
      context,
      actorId: 'player-1'
    });
    const finishOutcome = await service._executeTaskGraph({
      operation: 'task.event',
      command: {
        operationId: 'op-wolf',
        payload: { event: { eventId: 'evt-wolf-1', type: 'state.transaction', payload: { definitionId: 'story.test.wolfKilled' } } }
      },
      context,
      actorId: 'player-1'
    });
    const completed = finishOutcome.applicationEvents.find(event => event.type === 'task.completed');
    expect(completed, '两个目标达成后应发布 task.completed').toBeTruthy();
    expect(completed.payload.definitionId).toBe('quest.test.survival');
    // 未显式指定 instanceId 时由 TaskGraphSystem 自动生成；顶层字段应与 task.started 的实际实例一致
    expect(completed.payload.instanceId).toBe(startOutcome.result.value.instanceId);
  });

  it('GameLoader：构造即暴露 questTaskDefinitions；s01/s02 全部由 quests[] 编译（taskGraphs[] 通道已清零）', () => {
    const loader = new GameLoader();
    expect(loader.questTaskDefinitions).toEqual([]);
    const compiled = compileQuestProject(project);
    // 新基线：S02-S14 主线全部任务化（S02 verdict/rescue/summons、S09 guangzongAssault/joinYellowTurban、
    // S03-S08/S10-S14 薄任务串接）+ 4C 支线样板 task.s09.encounterPatrol，共 18 条 quest 定义
    expect(compiled.taskGraphs.map(graph => graph.id)).toEqual([
      'task.s01.survival',
      'task.s02.verdict',
      'task.s02.rescue',
      'task.s02.summons',
      'task.s09.guangzongAssault',
      'task.s09.joinYellowTurban',
      'task.s09.encounterPatrol',
      'task.s03.yingchuanBattle',
      'task.s04.changsheDefense',
      'task.s05.wanchengOutskirts',
      'task.s06.wanchengSiege',
      'task.s07.xihuaDelay',
      'task.s08.xihuaRetreat',
      'task.s10.guangchengCamp',
      'task.s11.guangzongRescue',
      'task.s12.xiaquyangRescue',
      'task.s13.jingshanBattle',
      'task.s14.finalCommit'
    ]);
    // S01/S02 无 accept/rewards（接取由现有触发器承担）；S01 开场教程步骤（step.1.1 → s01.move）
    // S01 开场段：step.1.1 对话（await，用户勾选「等待对话完成后再继续」）→ step.1.2 教程（await）
    const s01Intro = compiled.triggers.find(trigger => trigger.id === 'trg_task.s01.survival_intro');
    expect(s01Intro).toBeTruthy();
    expect(s01Intro.when).toEqual({ type: 'task.started', params: { definitionId: 'task.s01.survival' } });
    expect(s01Intro.do.map(action => action.action)).toEqual(['dialogue.command', 'tutorial.command']);
    expect(s01Intro.do[0].params).toEqual({ dialogueId: 'dialogue.s01.wake', operation: 'start', await: true });
    expect(s01Intro.do[1].params).toEqual({ operation: 'show', tutorialId: 's01.move', await: true });
    // 方案 B 编排步骤化：S01 目标后段由步骤编译；编辑器重排后目标链为
    // lightCampfire → gatherBerries → eatBerry → findAxe → gatherWood…，
    // 编排段随步骤归属移动（after.eatBerry.2 现归属 findAxe 段）。
    // 新基线：全集 58 个（s01 编排 7 个 + s01 complete 1 个 + S02-S14 任务化 accept/complete 26 个
    // + s02 编排 5 个 + S03-S13/S09 开场段与目标后段 19 个 + verdict 抉择 3 个 + rescue 事件化增量 2 个），
    // s01 八个仍居首
    // 注意：verdict（accept/after save/after kill）在 s01 之后、rescue 之前——slice(0,7) 是 s01 编排段不受影响
    expect(compiled.triggers.slice(0, 7).map(trigger => trigger.id)).toEqual([
      'trg_task.s01.survival_intro',
      'trg_task.s01.survival_after_lightCampfire',
      'trg_task.s01.survival_after_gatherBerries',
      'trg_task.s01.survival_after_eatBerry',
      'trg_task.s01.survival_after_findAxe',
      'trg_task.s01.survival_after_spotWolf',
      'trg_task.s01.survival_after_skinWolf'
    ]);
    // 手写任务图通道已清零：taskGraphs[] 为空数组（保留数据通道，编辑入口收敛到任务编辑器）
    expect(project.taskGraphs).toEqual([]);
  });
});

describe('阶段③ S01 迁移契约：quest 编译产物与手写任务图逐节点等价', () => {
  const compiledGraph = compileQuestProject(project).taskGraphs.find(graph => graph.id === 'task.s01.survival');

  it('s02 迁移契约：符水/铜钱剑/感化村民/诬告/⑨起事 → 交权 → 分叉 → 招兵 → 整备 → 扎营 → 围剿 → 交代（v3 任务链）', () => {
    const compiled = compileQuestProject(project);
    const verdictGraph = compiled.taskGraphs.find(graph => graph.id === 'task.s02.verdict');
    const rescueGraph = compiled.taskGraphs.find(graph => graph.id === 'task.s02.rescue');
    const summonsGraph = compiled.taskGraphs.find(graph => graph.id === 'task.s02.summons');
    expect(verdictGraph.entryNodeId).toBe('start');
    expect(verdictGraph.nodes.filter(node => node.type === 'objective').map(node => node.id))
      .toEqual(['zhangjiaoVerdict', 'awakeningDone']);
    // villagersPious（三将齐后二次施水感化全村，story.s02.villagers.pious）位于铜钱剑与旗帜招兵之间
    expect(rescueGraph.nodes.filter(node => node.type === 'objective').map(node => node.id))
      .toEqual(['servePorridge', 'coinSword', 'villagersPious', 'bannerRecruit', 'accusationReady', 'revoltVictory']);
    // summonsUrgent 已移除：它与上一步 stewardship 目标等同一个事件
    //（story.s02.stewardship.ready），objective 只认激活后到来的事件，事实已在上一步落账 → 死目标
    expect(summonsGraph.nodes.filter(node => node.type === 'objective').map(node => node.id)).toEqual([
      // 2026-12-12 用户裁定：第一波战斗后先扎营，camp 目标位于链首；
      // 2026-12-28：旧 recruit 目标移出 summons，由 rescue 链的 bannerRecruit 承接；
      // 围剿开战前增加备战链节：整备（prepare）→ 造箭塔（buildArrowTowers）→ 弓手编队（formArchers）→ 围剿胜利。
      'camp', 'allegianceChoice.joined', 'allegianceChoice.independent',
      'prepare', 'buildArrowTowers', 'formArchers', 'raidVictory', 'aftermath', 'stewardship', 'travelToS09'
    ]);
    const matcherOf = (graph, id) => graph.nodes.find(node => node.id === id).eventMatcher;
    expect(matcherOf(rescueGraph, 'servePorridge')).toEqual({
      type: 'state.transaction', payload: { definitionId: 'story.s02.porridge.served' }
    });
    expect(matcherOf(rescueGraph, 'coinSword')).toEqual({
      type: 'state.transaction', payload: { definitionId: 'story.s02.coins.given' }
    });
    expect(matcherOf(rescueGraph, 'revoltVictory')).toEqual({
      type: 'state.transaction', payload: { definitionId: 'story.s02.revolt.confirmed' }
    });
    const bannerRecruitNode = rescueGraph.nodes.find(node => node.id === 'bannerRecruit');
    expect(bannerRecruitNode?.condition).toEqual({ name: 'story.s02RecruitDone', op: 'flag' });
    expect(bannerRecruitNode?.next).toEqual(['accusationReady']);
    // 围剿出路统一：斩将击退 / 主角力竭落败都以 story.s02.raid.resolved 推进（不再只认 repeled）
    expect(matcherOf(summonsGraph, 'raidVictory')).toEqual({
      type: 'state.transaction', payload: { definitionId: 'story.s02.raid.resolved' }
    });
    // 战后交代改为落账事实：胜版 / 败版交代对话各自提交 story.s02.debrief.done，同一目标两条出路都能过
    expect(matcherOf(summonsGraph, 'aftermath')).toEqual({
      type: 'state.transaction', payload: { definitionId: 'story.s02.debrief.done' }
    });
  });

  it('s02 编排步骤化：符水/问罪/⑨起事/交权/围剿开战均由 event 步骤编译，分支与围剿控制权透传', () => {
    const triggers = compileQuestProject(project).triggers.filter(trigger => trigger.id.startsWith('trg_task.s02.'));
    const byId = new Map(triggers.map(trigger => [trigger.id, trigger]));
    const rescueIntro = byId.get('trg_task.s02.rescue_intro');
    expect(rescueIntro).toBeTruthy();
    expect(rescueIntro.when).toEqual({ type: 'task.started', params: { definitionId: 'task.s02.rescue' } });
    expect(rescueIntro.do[0]).toMatchObject({ action: 'startDialogue', params: { id: 'dialogue.s02.ritualIntro' } });
    const ritualDone = byId.get('trg_task.s02.rescue_event_ritualIntroDone');
    expect(ritualDone.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.ritualIntro' } });
    // 交托步骤序：学习事实 → 张角补给（粮草 1000 + 饷钱 1000）→ 粥棚生成 → 开放提示
    expect(ritualDone.do.map(action => action.action)).toEqual(['state.transaction', 'state.transaction', 'spawnPlacements', 'showTip']);
    expect(ritualDone.do[1].params).toEqual({ definitionId: 'story.s02.supply.granted' });
    const accusationDone = byId.get('trg_task.s02.rescue_event_accusationDone');
    expect(accusationDone.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.accusation' } });
    expect(accusationDone.do[0].params).toEqual({ definitionId: 'story.s02.accused' });
    const revoltStart = byId.get('trg_task.s02.rescue_event_revoltStart');
    expect(revoltStart.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.revoltSpeech' } });
    expect(revoltStart.do.map(action => action.action)).toEqual(['state.transaction', 'spawnPlacements', 'scenario.command']);
    expect(revoltStart.do[2].params).toEqual({ operation: 's02.revolt.start', scenarioId: 'scenario.command.s02.revolt.start' });
    const controlReturn = byId.get('trg_task.s02.rescue_event_controlReturn');
    expect(controlReturn.when).toEqual({ type: 'state.transaction', params: { definitionId: 'story.s02.revolt.confirmed' } });
    expect(controlReturn.do[0].params).toEqual({ operation: 'army.possess.release', scenarioId: 'scenario.command.army.possess.release' });
    const campComplete = byId.get('trg_task.s02.summons_event_campComplete');
    expect(campComplete.when).toEqual({ type: 'armyCampLaid', params: {} });
    // 2026-12-04：围剿开战从「扎营完成」拆到玩家与黄巾信使的对话号令（raidStartCommand），
    // 扎营事件只保留事实/装饰/提示，不再有 branch；开战 branch 改在 raidStartCommand 上断言。
    expect(campComplete.do.at(-1)?.action).toBe('showTip');
    const raidStartCommand = byId.get('trg_task.s02.summons_event_raidStartCommand');
    expect(raidStartCommand.when).toEqual({
      type: 'dialogueChoice', params: { id: 'dialogue.s02.raidStart', choiceId: 'begin' }
    });
    expect(Array.isArray(raidStartCommand.do.at(-1)?.branch)).toBe(true);
    const assistAccept = byId.get('trg_task.s02.summons_event_raidAssistAccept');
    expect(assistAccept.when).toEqual({
      type: 'dialogueChoice', params: { id: 'dialogue.s02.raidAssist', choiceId: 'assist' }
    });
  });

  it('任务图结构：18 objective 线性链 + 裸 start/complete 节点（存档 nodeStates 寻址兼容）', () => {
    expect(compiledGraph, 'quests[] 迁移后应能编译出 task.s01.survival').toBeTruthy();
    expect(compiledGraph.entryNodeId).toBe('start');
    expect(compiledGraph.title).toBe('荒原求生');
    expect(compiledGraph.category).toBe('main');
    const objectives = compiledGraph.nodes.filter(node => node.type === 'objective');
    expect(objectives.map(node => node.id)).toEqual([
      'lightCampfire', 'gatherBerries', 'eatBerry', 'findAxe', 'gatherWood',
      'spotWolf', 'killWolf', 'findSkinningKnife', 'skinWolf', 'cookMeat', 'craftGear',
      'buildShelter', 'stayOvernight', 'leaveShelter', 'defeatWolfPack', 'defeatWolfKing',
      'crossRiver', 'reachCliff'
    ]);
    expect(compiledGraph.nodes.at(-1)).toEqual({ id: 'complete', type: 'complete' });
    // 线性链：前一个 objective 的 next 恰好指向后一个
    objectives.forEach((node, index) => {
      expect(node.next).toEqual([objectives[index + 1]?.id || 'complete']);
    });
  });

  it('事件 matcher 逐节点等价：state.transaction 事实 / gathering.completed 采集（含 resourceType 附加限定与 progressBy）', () => {
    const matcherOf = id => compiledGraph.nodes.find(node => node.id === id)?.eventMatcher;
    expect(matcherOf('lightCampfire')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.campfireLit' } });
    expect(matcherOf('findAxe')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.axeFound' } });
    // gatherBerries 手写定义无 progressBy——迁移后保持逐事件 +1 语义（progressBy:null 显式覆盖目录默认）
    expect(matcherOf('gatherBerries')).toEqual({ type: 'gathering.completed', payload: { itemId: 'resource.wild_berry' } });
    expect(compiledGraph.nodes.find(node => node.id === 'gatherBerries').progressBy).toBeUndefined();
    expect(matcherOf('eatBerry')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.berryEaten' } });
    // gatherWood：resourceType 附加限定保留 + 按入包份数累计
    expect(matcherOf('gatherWood')).toEqual({
      type: 'gathering.completed',
      payload: { itemId: 'resource.wood', resourceType: 'wood' }
    });
    expect(compiledGraph.nodes.find(node => node.id === 'gatherWood').progressBy).toBe('accepted');
    expect(matcherOf('spotWolf')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.refuelCampfire' } });
    expect(matcherOf('killWolf')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.firstWolfKilled' } });
    expect(matcherOf('skinWolf')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.wolfSkinned' } });
    expect(matcherOf('findSkinningKnife')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.skinningKnifeFound' } });
    expect(matcherOf('cookMeat')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.cookMeat' } });
    expect(matcherOf('defeatWolfPack')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.wolfPackCleared' } });
    expect(matcherOf('defeatWolfKing')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.wolfKingDefeated' } });
    expect(matcherOf('reachCliff')).toEqual({ type: 'state.transaction', payload: { definitionId: 'story.s01.cliffReached' } });
    // 全部 objective requiredCount 语义等价（手写仅 gatherWood 显式 1，其余缺省按 1）
    for (const node of compiledGraph.nodes.filter(entry => entry.type === 'objective')) {
      expect(node.requiredCount).toBe(1);
    }
  });

  it('迁移后触发器零删除：trg_s01_start_survival_task 等仍由 triggers[] 手写承担', () => {
    const acceptTrigger = project.triggers.find(trigger => trigger.id === 'trg_s01_start_survival_task');
    expect(acceptTrigger).toBeTruthy();
    expect(acceptTrigger.do[0].params.definitionId).toBe('task.s01.survival');
    // 方案 B 编排步骤化：开场段 + 6 个目标后段由步骤编译（lightCampfire/gatherBerries/eatBerry/findAxe/spotWolf/skinWolf）；
    // 交互/机制类触发器（拾斧、添柴交互、sceneEnter 装配等）仍由 triggers[] 手写承担。
    // 新基线：S02-S14 任务化 accept 13 个 + complete 13 个（含 s02.rescue 无 accept、s01 complete 奖励），
    // 编译触发器全集 = 上一基线 76 + S02 summons 召见线全量收编 8（进场装配/召见对话/招募/扎营/
    //   围剿胜利/拾荒者遭遇×2/北上广宗出口，手写 trg_s02_* 七个已删除）= 84
    //   + S02 举事步骤 uprising（张角举事、荒村转军营）= 85
    //   + B3 沿溪立营交接动作组（S10 after_completeRelocation：交接对话 + 归属事实）= 79 为新基线
    //   + 4C 支线样板 task.s09.encounterPatrol（accept / 入营后集结 / 遭遇结算提示）= 82
    //   ± 0：choice 后公共步骤修复——task.s02.verdict 的 awakening 对话从开场段（task.started，
    //     与 prologue 并行触发、相互顶掉）改挂 dialogueEnd(prologue) 触发器：
    //     verdict_intro 触发器消失 -1，choiceDialogues 触发器新增 +1 = 82 不变
    //   -1：S02 围剿失败出路统一——raidVictory 后置动作链（summons_after_raidVictory）与
    //     event_raidDefeat 并入单条 event_raidDefeatEvent（胜/败同走 resolved 出口）= 81
    //   +4 / quest +1：task.s09.guangzongAssault 广宗攻城战（accept/开场 showTip/目标后段/complete）= 85
    //   -2：S02 开场裁决选择移除（张角直接下令救人）——zhangjiaoChoice 选项段两触发器与
    //     choiceDialogues 触发器消失（-3），zhangjiaoVerdict 目标后段新增（+1）= 83
    //   +1（2026-12-04）：围剿开战改由玩家对话号令——新增 raidStartCommand 事件触发器 = 84；
    //     同时 campComplete 不再带 branch（见上方 campComplete 断言）
    //   +2（2026-12-21）：S02 守营目标改 state.condition——after_stewardship（task.objectiveCompleted）
    //     与 commit_stewardship（完成时写 story.s02.stewardship.ready）两条触发器 = 86
    //   -3（2026-12-28）：bf9926e5 去除扎营令旗/征召官触发器，6b7a507c 移除黄巾/官军双线招兵触发器并改为
    //     主将大旗 bannerRecruit（含任务编译触发器净变）→ 总数 83
    //   +2（2026-12-29 需求 24 战前整备）：prepare 目标后物资入仓段 after_prepare（+1）+
    //     buildArrowTowers 目标后组兵提示段 after_buildArrowTowers（+1）→ 总数 85
    //   +1（2026-12-31 e47cbcbf S02 邀请选项卡死修复）：选项后的「听守营方略→姿态教程→提交整备事实」
    //     从 allegianceChoice 选项内联动作抽为独立 event 步骤 postAllegianceBriefing
    //     （挂 dialogueEnd(dialogue.s02.allegiance)）→ 总数 86
    const triggers = compileQuestProject(project).triggers;
    expect(triggers.length).toBe(86);
    const stewardshipTriggers = triggers.filter(trigger => (
      trigger.id.endsWith('_after_stewardship') || trigger.id.endsWith('_commit_stewardship')
    ));
    expect(stewardshipTriggers).toHaveLength(2);
    expect(stewardshipTriggers.map(trigger => trigger.when.type)).toEqual([
      'task.objectiveCompleted', 'task.objectiveCompleted'
    ]);
    // 2026-12-31 e47cbcbf：邀请对话结束后串行播守营方略/姿态教程/提交事实，选项触发器只含瞬时动作（不再塞 startDialogue）
    const postAllegiance = triggers.find(trigger => trigger.id === 'trg_task.s02.summons_event_postAllegianceBriefing');
    expect(postAllegiance).toBeTruthy();
    expect(postAllegiance.once).toBe(true);
    expect(postAllegiance.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.allegiance' } });
    expect(postAllegiance.do.map(step => step.stepId)).toEqual([
      'post-allegiance-prepare-dialogue',
      'post-allegiance-stance-tutorial',
      'post-allegiance-prepared-fact'
    ]);
    expect(triggers.slice(0, 7).map(trigger => trigger.id)).toEqual([
      'trg_task.s01.survival_intro',
      'trg_task.s01.survival_after_lightCampfire',
      'trg_task.s01.survival_after_gatherBerries',
      'trg_task.s01.survival_after_eatBerry',
      'trg_task.s01.survival_after_findAxe',
      'trg_task.s01.survival_after_spotWolf',
      'trg_task.s01.survival_after_skinWolf'
    ]);
    const acceptIds = triggers.filter(trigger => trigger.id.endsWith('_accept')).map(trigger => trigger.id);
    expect(acceptIds).toEqual([
      'trg_task.s02.verdict_accept',
      'trg_task.s02.rescue_accept',
      'trg_task.s02.summons_accept',
      'trg_task.s09.guangzongAssault_accept',
      'trg_task.s09.joinYellowTurban_accept',
      'trg_task.s09.encounterPatrol_accept',
      'trg_task.s03.yingchuanBattle_accept',
      'trg_task.s04.changsheDefense_accept',
      'trg_task.s05.wanchengOutskirts_accept',
      'trg_task.s06.wanchengSiege_accept',
      'trg_task.s07.xihuaDelay_accept',
      'trg_task.s08.xihuaRetreat_accept',
      'trg_task.s10.guangchengCamp_accept',
      'trg_task.s11.guangzongRescue_accept',
      'trg_task.s12.xiaquyangRescue_accept',
      'trg_task.s13.jingshanBattle_accept',
      'trg_task.s14.finalCommit_accept'
    ]);
    // S02 v3 任务链：verdict 由场景进入接取；rescue/summons 由前置任务完成接取
    expect(triggers.find(trigger => trigger.id === 'trg_task.s02.verdict_accept').when)
      .toEqual({ type: 'sceneEnter', params: { sceneId: 'S02' } });
    // 4C 支线样板：S09 进入接取，结算挂在 unit.encounterResolved 触发的 trg_s09_encounter_resolved 上
    expect(triggers.find(trigger => trigger.id === 'trg_task.s09.encounterPatrol_accept').when)
      .toEqual({ type: 'sceneEnter', params: { sceneId: 'S09' } });
    expect(triggers.find(trigger => trigger.id === 'trg_task.s09.encounterPatrol_after_patrol.resolve').when)
      .toEqual({ type: 'triggerSucceeded', params: { triggerId: 'trg_s09_encounter_resolved' } });
    expect(triggers.find(trigger => trigger.id === 'trg_task.s02.rescue_accept').when)
      .toEqual({ type: 'task.completed', params: { definitionId: 'task.s02.verdict' } });
    expect(triggers.find(trigger => trigger.id === 'trg_task.s09.guangzongAssault_accept').when)
      .toEqual({ type: 'state.transaction', params: { definitionId: 'story.s09.enlist' } });
    // 入营任务：S09 进入事件 + S02 收尾前置（accept.if），避免跨章节误接
    expect(triggers.find(trigger => trigger.id === 'trg_task.s09.joinYellowTurban_accept').if)
      .toEqual({ op: 'flag', name: 'story.s02StewardshipReady' });
    // 开场裁决选择移除（张角直接下令救人）：救人事实 + awakening 对话由 zhangjiaoVerdict
    // 目标（dialogueEnd rescueOrder）的目标后段承担——救援对话播完串行提交事实并开播。
    // 2026-12-21 拆分：prologue 只剩第一句（昏倒），救援对话另立 dialogue.s02.rescueOrder，
    // 附身切换由 possessAfterCollapse 事件步骤在第一句播完后执行。
    const verdictAfter = triggers.find(trigger => trigger.id === 'trg_task.s02.verdict_after_zhangjiaoVerdict');
    expect(verdictAfter.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.rescueOrder' } });
    expect(verdictAfter.do.map(action => action.action)).toEqual(['state.transaction', 'state.transaction', 'dialogue.command']);
    expect(verdictAfter.do[0].params).toEqual({ definitionId: 'story.s02.judgement.save' });
    expect(verdictAfter.do[1].params).toEqual({ definitionId: 'story.s02.rescued.byZhangjiao' });
    expect(verdictAfter.do[2].params).toEqual({ dialogueId: 'dialogue.s02.awakening', operation: 'start', await: true });
    expect(triggers.find(trigger => trigger.id === 'trg_task.s02.verdict_choiceDialogues_zhangjiaoChoice')).toBeUndefined();
    expect(triggers.find(trigger => trigger.id === 'trg_task.s02.verdict_intro')).toBeUndefined();
    expect(triggers.find(trigger => trigger.id === 'trg_task.s03.yingchuanBattle_accept').when)
      .toEqual({ type: 'sceneEnter', params: { sceneId: 'S03' } });
    // 目标后段语义抽查（编辑器重排后）：eatBerry 段 = 投斧 + 完成吃教程 + 拾取教程；
    // 砍柴教程步骤现归属 findAxe 段（先完成拾取教程）；spotWolf 段合并了首狼生成链
    const eatBerryAfter = triggers.find(trigger => trigger.id === 'trg_task.s01.survival_after_eatBerry');
    expect(eatBerryAfter.when).toEqual({ type: 'state.transaction', params: { definitionId: 'story.s01.berryEaten' } });
    expect(eatBerryAfter.do.map(action => action.action)).toEqual(['s01Survival', 'tutorial.command', 'tutorial.command']);
    expect(eatBerryAfter.do[0].params).toEqual({ operation: 'dropWornAxe' });
    const findAxeAfter = triggers.find(trigger => trigger.id === 'trg_task.s01.survival_after_findAxe');
    expect(findAxeAfter.do.map(action => action.action)).toEqual(['tutorial.command', 'tutorial.command']);
    expect(findAxeAfter.do[0].params).toEqual({ operation: 'complete', tutorialId: 's01.pickup' });
    expect(findAxeAfter.do[1].params).toEqual({ operation: 'show', tutorialId: 's01.chopWood', await: true });
    const spotWolfAfter = triggers.find(trigger => trigger.id === 'trg_task.s01.survival_after_spotWolf');
    expect(spotWolfAfter.do.map(action => action.params.operation)).toEqual(['commitStoryWhenReady', 'ensureFirstWolf', 'show']);
    // S02 v3 任务链：符水/问罪/起事/交权 + 分叉/招兵/围剿编排全部由 quest 步骤编译
    const summonsEventIds = [
      'trg_task.s02.verdict_event_spawnInitial',
      'trg_task.s02.verdict_event_possessAfterCollapse',
      'trg_task.s02.rescue_event_ritualIntroDone',
      'trg_task.s02.rescue_event_accusationDone',
      'trg_task.s02.rescue_event_arrestDone',
      'trg_task.s02.summons_event_campComplete',
      'trg_task.s02.rescue_event_revoltStart',
      'trg_task.s02.rescue_event_controlReturn',
      // 旧 summon 段的 recruitYellowIntro / recruitGuardIntro 已随双线招兵移除，改由大旗招兵承接
    ];
    for (const id of summonsEventIds) {
      expect(triggers.find(trigger => trigger.id === id)).toBeTruthy();
    }
    expect(project.triggers.some(trigger => trigger.id === 'trg_s02_banner_recruit')).toBe(true);
    // 围剿开战分支与斩将收尾由 branch 结构透传：branch 在 raidStartCommand（2026-12-04 起）
    const raidStartCompiled = triggers.find(trigger => trigger.id === 'trg_task.s02.summons_event_raidStartCommand');
    expect(raidStartCompiled.do.at(-1)?.branch).toBeTruthy();
    const raidStart = triggers.find(trigger => trigger.id === 'trg_task.s02.summons_event_raidAssistAccept');
    expect(raidStart.do.at(-1).params).toEqual({
      operation: 's02.raid.start', scenarioId: 'scenario.command.s02.raid.start', branch: 'independent', assist: true
    });
    // 手写旧乞讨/举事触发器已删除（新链不再有乞讨/求饶/打晕段）
    for (const goneId of ['trg_s02_beg_children_enter', 'trg_s02_beg_confront_choice', 'trg_s02_recruit']) {
      expect(project.triggers.find(trigger => trigger.id === goneId)).toBeUndefined();
    }
  });

  it('编译产物通过唯一校验器', () => {
    expect(validateQuestCompilation(compileQuestProject(project), project)).toEqual([]);
  });
});

describe('FactCatalog 事实目录', () => {
  it('从 commands[] 自动派生 state.transaction 事实（reconcileTaskFacts 同源推导）', () => {
    const facts = deriveFactsFromCommands(project);
    expect(facts.length).toBeGreaterThan(0);
    const refuel = facts.find(fact => fact.id === 'story.s01.refuelCampfire');
    expect(refuel).toBeTruthy();
    expect(refuel.source).toBe('transaction');
    expect(Array.isArray(refuel.paths)).toBe(true);
    const map = factPathsByDefinitionId(project);
    expect(map.get('story.s01.firstWolfKilled')?.length).toBeGreaterThan(0);
  });

  it('项目 questCatalog.facts 可覆盖派生条目 label 并登记事件型事实', () => {
    const extended = {
      ...project,
      questCatalog: {
        facts: [
          { id: 'story.s01.refuelCampfire', label: '添柴重燃' },
          { id: 'gather.wood', label: '采集木材', source: 'event', eventType: 'gathering.completed', identityPayload: { itemId: 'resource.wood' } }
        ]
      }
    };
    const catalog = buildFactCatalog(extended);
    const refuel = catalog.find(fact => fact.id === 'story.s01.refuelCampfire');
    expect(refuel.label).toBe('添柴重燃');
    expect(refuel.paths.length).toBeGreaterThan(0); // 覆盖时未提供的字段保留
    const gather = catalog.find(fact => fact.id === 'gather.wood');
    expect(gather.source).toBe('event');
    expect(gather.eventType).toBe('gathering.completed');
  });
});
