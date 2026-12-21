/************************************************************
 * S02 开场救援对话链路集成诊断测试。
 *
 * 用真实工程数据（project/dialogues.json、project/quests.json、
 * project/commands.json）复盘 2026-12-21 拆分后的两段链路：
 *   dialogue.s02.prologue（第一句：主角昏倒，不切换张角）→ 结束
 *   → dialogueEnd(prologue) →
 *   trg_task.s02.verdict_event_possessAfterCollapse（quest 事件步骤编译触发器）
 *   → scenario.command(army.possess 切换张角) + startDialogue(dialogue.s02.rescueOrder)
 *   → collapse → report（斥候汇报）→ saveOrder（张角直接下令救人）→ 结束
 *   → dialogueEnd(rescueOrder) →
 *   trg_task.s02.verdict_after_zhangjiaoVerdict（quest 目标后段编译触发器）
 *   → state.transaction(救人事实：judgement.save / rescued.byZhangjiao)
 *   → dialogue.command(dialogue.s02.awakening) 自动开播。
 * 2026-11-30：开场「救/不管」玩家选择移除——张角得到斥候汇报后直接回答救人；
 * 2026-12-21：附身切换从 sceneEnter 挪到第一句对话完成后（用户裁定）。
 ************************************************************/

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CanonicalSnapshot } from '../src/core/CanonicalSnapshot.js';
import { DefinitionRepository } from '../src/core/DefinitionRepository.js';
import { Blackboard } from '../src/core/Blackboard.js';
import { TriggerSystem } from '../src/systems/TriggerSystem.js';
import { registerDefaultActions } from '../src/systems/TriggerActions.js';
import { CommandAdapter } from '../src/systems/CommandAdapter.js';
import { createStandardActionDescriptorRegistry } from '../src/systems/ActionDescriptorRegistry.js';
import { CanonicalStateTransactionService } from '../src/systems/CanonicalStateTransactionService.js';
import { compileQuestProject } from '../src/systems/quest/QuestRuntime.js';
import { DialogueSystem } from '../src/systems/DialogueSystem.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_DIR = path.join(ROOT, 'example/sanguo_zhangjiao');

function readProjectJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(PROJECT_DIR, relativePath), 'utf8'));
}

function commandResult(operationId, overrides = {}) {
  return {
    ok: true, operationId, status: 'committed', committed: true, code: null,
    stateId: 'stub:state', stateRevision: 1, eventFrom: 1, eventTo: 1, value: null, error: null,
    ...overrides
  };
}

async function buildRescueChain({ storyStateOverrides = {} } = {}) {
  const dialogues = readProjectJson('project/dialogues.json');
  const commands = readProjectJson('project/commands.json');
  const quests = readProjectJson('project/quests.json');
  const tutorials = readProjectJson('project/tutorials.json');

  const prologue = dialogues.find(dialogue => dialogue?.id === 'dialogue.s02.prologue');
  const rescueOrder = dialogues.find(dialogue => dialogue?.id === 'dialogue.s02.rescueOrder');
  const verdictQuest = quests.find(quest => quest?.id === 'task.s02.verdict');
  const rescueQuest = quests.find(quest => quest?.id === 'task.s02.rescue');
  const rescueCommands = commands.filter(command => (
    ['story.s02.judgement.save', 'story.s02.rescued.byZhangjiao'].includes(command?.id)
  ));
  // rescue intro 教学位引用两条指挥教程：最小快照必须带全，否则定义库校验报悬空引用
  const choiceTutorials = tutorials.filter(tutorial => (
    ['s02.command.move', 's02.command.carry'].includes(tutorial?.id)
  ));

  expect(prologue, 'dialogue.s02.prologue 存在').toBeTruthy();
  expect(rescueOrder, 'dialogue.s02.rescueOrder 存在').toBeTruthy();
  expect(verdictQuest, 'task.s02.verdict 定义存在').toBeTruthy();
  expect(rescueQuest, 'task.s02.rescue 定义存在').toBeTruthy();
  expect(rescueCommands, '两条救人事实事务定义存在').toHaveLength(2);
  expect(choiceTutorials, '两条指挥教程定义存在').toHaveLength(2);

  // 编译产物：possessAfterCollapse 事件触发器（第一句播完 → 附身 + 接播救援对话）
  // + zhangjiaoVerdict 目标后段（rescueOrder 播完 → 救人事实 + awakening 开播）
  const compiledQuests = compileQuestProject({ quests: [verdictQuest, rescueQuest] });
  const possessTrigger = compiledQuests.triggers.find(trigger => (
    trigger?.id === 'trg_task.s02.verdict_event_possessAfterCollapse'
  ));
  expect(possessTrigger, '附身接播事件编译触发器存在').toBeTruthy();
  expect(possessTrigger.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.prologue' } });
  // once:false——读档重放（reconcile 重播第一句）后必须能再次接播救援对话
  expect(possessTrigger.once).toBe(false);
  expect(possessTrigger.do.map(action => action.action)).toEqual(['scenario.command', 'startDialogue']);
  expect(possessTrigger.do[0].params).toEqual({ operation: 'army.possess', scenarioId: 'scenario.command.army.possess' });
  expect(possessTrigger.do[1].params).toEqual({ id: 'dialogue.s02.rescueOrder' });

  const afterTrigger = compiledQuests.triggers.find(trigger => (
    trigger?.id === 'trg_task.s02.verdict_after_zhangjiaoVerdict'
  ));
  expect(afterTrigger, '救人后段编译触发器存在').toBeTruthy();
  expect(afterTrigger.when).toEqual({ type: 'dialogueEnd', params: { id: 'dialogue.s02.rescueOrder' } });
  expect(afterTrigger.once).toBe(true);
  expect(afterTrigger.do.map(action => action.action)).toEqual(['state.transaction', 'state.transaction', 'dialogue.command']);
  expect(afterTrigger.do[0].params).toEqual({ definitionId: 'story.s02.judgement.save' });
  expect(afterTrigger.do[1].params).toEqual({ definitionId: 'story.s02.rescued.byZhangjiao' });
  expect(afterTrigger.do[2].params).toEqual({ dialogueId: 'dialogue.s02.awakening', operation: 'start', await: true });
  expect(compiledQuests.triggers.some(trigger => String(trigger?.id || '').includes('zhangjiaoChoice'))).toBe(false);

  const project = {
    schemaVersion: 1,
    scenes: [{ id: 'S02' }],
    battles: [], rescues: [], tutorials: readProjectJson('project/tutorials.json'), library: readProjectJson('project/library.json'),
    endings: [readProjectJson('config/endings.json')],
    dialogues,
    triggers: [possessTrigger, afterTrigger],
    commands,
    quests: [verdictQuest, rescueQuest],
    // 任务中心制：quests[] 编译出 taskGraph 定义，供 task.command 引用校验
    taskGraphs: compiledQuests.taskGraphs || [],
    triggerCatalog: { actions: ['spawnPlacements'] },
    variables: {}
  };
  const snapshot = CanonicalSnapshot.fromProject(project, { revision: 'diag:s02-rescue' });
  const repository = DefinitionRepository.fromSnapshot(snapshot);
  const descriptors = createStandardActionDescriptorRegistry();

  const blackboard = new Blackboard();
  blackboard.set('storyState', {
    currentSceneId: 'S02',
    s01Completed: true,
    ...storyStateOverrides
  });

  const canonicalTransactions = new CanonicalStateTransactionService({
    definitionRepository: repository,
    getBlackboard: () => blackboard,
    // checkpoint.request / travel 在无头环境以恒真桩代替
    executeScenarioCommand: async () => commandResult('stub-scenario'),
    stateId: () => 'diag:canonical'
  });

  let stateRevisionCursor = 1;
  // dialogue.command / scenario.command 由 ScenarioCommandService 承担（无头桩：直接驱动 DialogueSystem）
  let dialogueSystemRef = null;
  const gateway = {
    async execute(intent) {
      if (intent.intentType === 'dialogue.command') {
        const started = dialogueSystemRef?.startDialogue(intent.payload.dialogueId);
        return started === false
          ? { ok: false, committed: false, code: 'dialogueActive', operationId: intent.operationId }
          : commandResult(intent.operationId);
      }
      if (intent.intentType === 'scenario.command') {
        // army.possess 无头桩：真实切换由场景协调器承担，这里只需放行触发器链
        return commandResult(intent.operationId);
      }
      const command = {
        commandType: intent.intentType,
        operationId: intent.operationId,
        actorId: intent.actorRef,
        definitionRevision: repository.definitionRevision,
        payload: intent.payload
      };
      if (command.commandType !== 'state.transaction') {
        throw new Error(`未路由的命令类型: ${command.commandType}`);
      }
      // 模拟 LocalAuthorityAdapter：预置状态修订并注入提交回调
      const prepared = { stateId: 'diag:canonical', stateRevision: stateRevisionCursor, next: stateRevisionCursor + 1 };
      const context = {
        preparedStateRevision: prepared,
        commitStateRevision: p => {
          stateRevisionCursor = p.next;
          return { ok: true, stateRevision: p.next };
        },
        rng: { chance: () => false },
        logicalNow: () => 1,
        clocks: {}
      };
      const outcome = await canonicalTransactions.execute(command, context);
      return outcome.result;
    }
  };

  const adapter = new CommandAdapter({ registry: descriptors, definitionRepository: repository, commandGateway: gateway });
  const triggerSystem = new TriggerSystem({
    actionDescriptorRegistry: descriptors,
    commandAdapter: adapter,
    definitionRevision: snapshot.definitionRevision
  });
  triggerSystem.init({ definitionRepository: repository, player: { id: 'player-1' } });
  registerDefaultActions(triggerSystem);
  triggerSystem.registerAll([possessTrigger, afterTrigger]);

  const dialogueSystem = new DialogueSystem();
  dialogueSystemRef = dialogueSystem;
  // startDialogue 默认动作经 ctx.dialogue 驱动（与 GameLoader.init 注入同源）
  triggerSystem.updateContext({ dialogue: dialogueSystem });
  dialogueSystem.registerDialogue(prologue.id, prologue);
  dialogueSystem.registerDialogue(rescueOrder.id, rescueOrder);
  dialogueSystem.registerDialogue('dialogue.s02.awakening', dialogues.find(d => d?.id === 'dialogue.s02.awakening'));
  // 与真实 SceneGameLoaderBridge._bindDialogueEnd 同款：对话结束 → dialogueEnd 事件
  dialogueSystem.onEnd(data => triggerSystem.fire('dialogueEnd', { id: data?.id }));

  return { dialogueSystem, blackboard };
}

function playPrologueFirstSentence(dialogueSystem) {
  // 关闭打字机：startDialogue 直接进首节点；continue 播完第一句即结束对话
  dialogueSystem.enableTypewriter = false;
  dialogueSystem.startDialogue('dialogue.s02.prologue');
  expect(dialogueSystem.getCurrentNode()?.id).toBe('start');
  dialogueSystem.continue();
}

describe('S02 开场救援对话链路（真实工程数据）', () => {
  it('prologue 只剩第一句（昏倒），rescueOrder 链为 collapse → report → saveOrder 且节点无 choices', async () => {
    const { dialogueSystem } = await buildRescueChain();
    playPrologueFirstSentence(dialogueSystem);
    // 第一句播完 → dialogueEnd(prologue) → 附身事件触发器接播救援对话
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(dialogueSystem.getCurrentDialogue?.()?.id ?? dialogueSystem.currentDialogue?.id).toBe('dialogue.s02.rescueOrder');

    const nodeAtCollapse = dialogueSystem.getCurrentNode();
    expect(nodeAtCollapse?.id).toBe('collapse');
    expect(nodeAtCollapse?.choices).toEqual([]);

    dialogueSystem.continue();
    const nodeAtReport = dialogueSystem.getCurrentNode();
    expect(nodeAtReport?.id).toBe('report');
    expect(nodeAtReport?.choices).toEqual([]);

    dialogueSystem.continue();
    const nodeAfter = dialogueSystem.getCurrentNode();
    expect(nodeAfter?.id).toBe('saveOrder');
    expect(nodeAfter?.choices).toEqual([]);
  });

  it('第一句播完：dialogueEnd(prologue) → 附身 + rescueOrder 接播；救援对话播完 → 救人事实提交 + awakening 自动开播', async () => {
    const { dialogueSystem, blackboard } = await buildRescueChain();
    playPrologueFirstSentence(dialogueSystem);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(dialogueSystem.getCurrentDialogue?.()?.id ?? dialogueSystem.currentDialogue?.id).toBe('dialogue.s02.rescueOrder');

    dialogueSystem.continue(); // → report
    dialogueSystem.continue(); // → saveOrder
    expect(dialogueSystem.getCurrentNode()?.id).toBe('saveOrder');

    // 播完最后节点：对话结束 → dialogueEnd 事件同步触发 → 后段触发器提交事实并开播 awakening
    dialogueSystem.continue();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(blackboard.get('storyState')?.s02ZhangjiaoChoice).toBe('save');
    expect(dialogueSystem.getCurrentDialogue?.()?.id ?? dialogueSystem.currentDialogue?.id).toBe('dialogue.s02.awakening');
  });

  it('救人事务前置条件：storyState.currentSceneId 缺失时事务拒绝，awakening 不开播', async () => {
    const { dialogueSystem, blackboard } = await buildRescueChain({
      storyStateOverrides: { currentSceneId: undefined }
    });
    playPrologueFirstSentence(dialogueSystem);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(dialogueSystem.getCurrentDialogue?.()?.id ?? dialogueSystem.currentDialogue?.id).toBe('dialogue.s02.rescueOrder');

    dialogueSystem.continue(); // → report
    dialogueSystem.continue(); // → saveOrder
    dialogueSystem.continue(); // 结束对话 → dialogueEnd → 触发器内事务被拒

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(blackboard.get('storyState')?.s02ZhangjiaoChoice).toBeUndefined();
    expect(dialogueSystem.getCurrentDialogue?.()?.id ?? dialogueSystem.currentDialogue?.id ?? null).toBeFalsy();
  });
});
