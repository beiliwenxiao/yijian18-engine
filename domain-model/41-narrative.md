# 任务、触发、教程与对话（narrative）

> 层：游戏玩法层｜任务中心制的编排中枢：任务图、触发器、教程、对话、场景事件与流程组

> 状态：语义层待编写，推进顺序见 00-overview.md 第 7 节；文末的清单段已由脚本生成。

## 1. 领域定义

（待编写）

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|

## 4. 领域事件与命令

（待编写）

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|

## 6. 数据契约

（待编写）

## 7. 扩展点

（待编写）

## 8. 不变式与红线

（待编写）

## 9. 相关规格与规则文档

（待编写）

<!-- AUTO-INVENTORY:START -->
### 模块清单（58 个，17,561 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [ProgressiveTipsConditions.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/conditions/ProgressiveTipsConditions.js) | 204 | ProgressiveTipsConditions | progressive_tip_1_trigger, progressive_tip_2_trigger, progressive_tip_3_trigger, progressive_tip_4_trigger, progressive_tip_5_trigger, progressive_tip_6_trigger, progressive_tip_7_trigger, progressive_tip_7_1_trigger … | ProgressiveTipsConditions - 渐进式提示条件判断器 |
| [TutorialConditions.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/conditions/TutorialConditions.js) | 154 | TutorialConditions | movement_trigger, movement_complete, pickup_trigger, pickup_complete, equipment_trigger, equipment_complete, combat_trigger, combat_complete … | TutorialConditions - 教程条件判断器 |
| [Act1Config.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/Act1Config.js) | 373 |  |  | 第一幕场景配置文件 |
| [ProgressiveTipsConfig.desktop.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/ProgressiveTipsConfig.desktop.js) | 158 |  |  | ProgressiveTipsConfig.desktop - 渐进式提示配置（桌面 / 键鼠版） |
| [ProgressiveTipsConfig.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/ProgressiveTipsConfig.js) | 78 |  |  | ProgressiveTipsConfig - 渐进式提示配置（平台选择器） |
| [ProgressiveTipsConfig.mobile.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/ProgressiveTipsConfig.mobile.js) | 157 |  |  | ProgressiveTipsConfig.mobile - 渐进式提示配置（移动 / 触屏版） |
| [TutorialConfig.desktop.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/TutorialConfig.desktop.js) | 95 |  |  | TutorialConfig.desktop - 基础教程配置（桌面 / 键鼠版） |
| [TutorialConfig.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/TutorialConfig.js) | 29 |  |  | TutorialConfig - 基础教程配置（平台选择器） |
| [TutorialConfig.mobile.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/TutorialConfig.mobile.js) | 97 |  |  | TutorialConfig.mobile - 基础教程配置（移动 / 触屏版） |
| [EndingFlowCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/EndingFlowCoordinator.js) | 317 | EndingFlowCoordinator<SceneFlowCoordinator> | executeEndingCommand, commitEndingById, openS14FinalDoctrine, resolveEnding | 懒创建结局演出视图 |
| [EndingInputProjector.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/EndingInputProjector.js) | 124 |  |  | 投影源必须有值的锚点字段（缺失即视为读取失败，而非合法的空结局输入） |
| [SanguoSceneStateFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js) | 540 | SanguoSceneStateFlow<SceneFlowCoordinator> |  | Demo-owned S01–S14 scene state composition. The coordinator deliberately owns |
| [ScenarioDefinitionIndex.js](file:///D:/yijian18-engine/src/core/scenario/ScenarioDefinitionIndex.js) | 130 | ScenarioDefinitionIndex | empty, fromSnapshot, get, has, ids, all, getScope, getReferenceClosure … | ScenarioDefinition 的快照派生只读索引；不拥有执行、序列化或 patch 能力 |
| [TriggerGraph.js](file:///D:/yijian18-engine/src/core/scenario/TriggerGraph.js) | 146 | TriggerGraph | fromSnapshot, get, has, ids, successors, predecessors, scenario, reachableFrom … | CanonicalSnapshot 派生的只读 Trigger 引用图；不执行且不持久化 |
| [FlowGroupConditionEvaluator.js](file:///D:/yijian18-engine/src/core/scene/FlowGroupConditionEvaluator.js) | 150 |  |  | FlowGroup 条件求值器（P1） |
| [FlowGroupDefinitionRepository.js](file:///D:/yijian18-engine/src/core/scene/FlowGroupDefinitionRepository.js) | 161 | FlowGroupDefinitionRepository | from, empty, size, has, get, values, all, getForScene … | 规范化一条 FlowGroup 定义 |
| [SceneApplicationEventBridge.js](file:///D:/yijian18-engine/src/core/scene/SceneApplicationEventBridge.js) | 358 | SceneApplicationEventBridge | bind, resumeBacklog, resetForRestore, update, dispose | committed application event 的有序场景消费桥 |
| [SceneApplicationEventService.js](file:///D:/yijian18-engine/src/core/scene/SceneApplicationEventService.js) | 97 | SceneApplicationEventService | execute | 将已经成立、但不属于特定领域 handler 的场景事实发布为 committed application event |
| [SceneDialogueFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneDialogueFlow.js) | 48 | SceneDialogueFlow | checkContinue | 统一处理对话继续、打字机跳过和点击消费 |
| [SceneEventDefinitionRepository.js](file:///D:/yijian18-engine/src/core/scene/SceneEventDefinitionRepository.js) | 27 |  |  | 本文件作为兼容别名转发导入，保留一个大版本（或到所有项目执行过一键迁移后）删除 |
| [SceneFlowCoordinator.js](file:///D:/yijian18-engine/src/core/scene/SceneFlowCoordinator.js) | 62 | SceneFlowCoordinator | invoke | Explicitly hosts a group of scene-flow functions without mutating a Scene protot… |
| [SceneGroupClearObserver.js](file:///D:/yijian18-engine/src/core/scene/SceneGroupClearObserver.js) | 30 | SceneGroupClearObserver |  | Finds enemy groups that transitioned to fully cleared state. |
| [SceneTriggerActionProvider.js](file:///D:/yijian18-engine/src/core/scene/SceneTriggerActionProvider.js) | 77 |  |  | 注册可复用的场景动作；具体场景通过回调注入状态所有者 |
| [SceneTriggerBindingSystem.js](file:///D:/yijian18-engine/src/core/scene/SceneTriggerBindingSystem.js) | 678 | SceneTriggerBindingSystem | setTriggerSystem, setEventJournal, setBindings, update, listInteractCandidates, handleInteract, hasActivePrompt, getGroundMarkerAnchors … | 传送点/目标点语义 |
| [SceneTutorialFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneTutorialFlow.js) | 146 | SceneTutorialFlow | bindPresentation, show, complete, notify, isCurrent, isCompleted, resetMovementOrigin, updateMovement … | TutorialSystem 的场景薄适配器 |
| [SpatialTriggerBinding.js](file:///D:/yijian18-engine/src/core/scene/SpatialTriggerBinding.js) | 71 |  |  | 将场景 trigger 对象投影为不含行为目标副本和运行态的空间 binding |
| [ObjectiveComponent.js](file:///D:/yijian18-engine/src/ecs/components/ObjectiveComponent.js) | 89 | ObjectiveComponent<Component> | markCompleted, isCompleted, tickSurvive, serialize, deserialize | 战场目标物组件 —— 标记胜负目标（§14.2 / §14.3） |
| [SceneEventToFlowGroupMigrator.js](file:///D:/yijian18-engine/src/migration/SceneEventToFlowGroupMigrator.js) | 258 |  |  | SceneEvent → FlowGroup 的归一化与一键迁移工具 |
| [TaskMarkerBeacon.js](file:///D:/yijian18-engine/src/rendering/TaskMarkerBeacon.js) | 162 | TaskMarkerBeacon | setMarkers, getPointCount, update, clear | TaskMarkerBeacon - 任务点引导闪光信标 |
| [DialogueSystem.js](file:///D:/yijian18-engine/src/systems/DialogueSystem.js) | 823 | DialogueSystem | registerDialogue, startDialogue, goToNode, selectChoice, continue, canSkipDialogue, skipDialogue, endDialogue … | 对话系统 |
| [EndingSystem.js](file:///D:/yijian18-engine/src/systems/EndingSystem.js) | 614 | EndingSystem | freezeEndingInput, selectEnding, validateInput, resolveEnding, serialize, deserialize | Resolves one ending from a JSON-safe input projection. Runtime ownership, |
| [EventSystem.js](file:///D:/yijian18-engine/src/systems/EventSystem.js) | 870 | EventReward, WorldEvent, EventTemplate, EventSystem | calculate, start, update, addProgress, complete, expire, getRemainingTime, getProgressPercent … | 动态事件系统 - 管理世界事件、随机事件和事件奖励 |
| [ExpressionEngine.js](file:///D:/yijian18-engine/src/systems/ExpressionEngine.js) | 161 | ExpressionEngine | setContext, eval | ExpressionEngine - 数据化条件/取值求值器（B2 DSL） |
| [FactCatalog.js](file:///D:/yijian18-engine/src/systems/quest/FactCatalog.js) | 117 |  |  | FactCatalog - 事实目录（任务中心制底座，解决事实表述六轨并行） |
| [ObjectiveTypeRegistry.js](file:///D:/yijian18-engine/src/systems/quest/ObjectiveTypeRegistry.js) | 304 |  |  | ObjectiveTypeRegistry - 任务目标类型注册目录（任务中心制阶段①底座） |
| [QuestRuntime.js](file:///D:/yijian18-engine/src/systems/quest/QuestRuntime.js) | 606 |  |  | QuestRuntime - 任务中心制编译器（Quest v2 → 现有运行时原语） |
| [QuestRuntimeState.js](file:///D:/yijian18-engine/src/systems/QuestRuntimeState.js) | 108 | QuestRuntimeState | toJSON, create, validate | 任务定义之外唯一可持久化的运行态值对象 |
| [QuestSystem.js](file:///D:/yijian18-engine/src/systems/QuestSystem.js) | 96 | QuestObjective, QuestReward, Quest, QuestSystem<QuestTransactionService> | registerQuest, update | 任务定义分类；运行态由 QuestRuntimeState / QuestTransactionService 独占 |
| [QuestTransactionService.js](file:///D:/yijian18-engine/src/systems/QuestTransactionService.js) | 694 | QuestTransactionService | setDefinitionRepository, setCommandGateway, setTaskGraphSystem, prepareDefinitions, on, off, submit, acceptQuest … | QuestRuntimeState 的唯一写入者 |
| [QuestResolver.js](file:///D:/yijian18-engine/src/systems/resolvers/QuestResolver.js) | 154 |  | initialRuntime, isComplete, progressPercent, advance, abandon, setTracking, turnIn, canRepeat … | 唯一任务纯解析器 |
| [ScenarioCommandService.js](file:///D:/yijian18-engine/src/systems/ScenarioCommandService.js) | 194 | ScenarioCommandService | execute, navigate, requestCheckpoint | Scenario 标准命令的薄领域端口 |
| [ScenarioExecutionLedger.js](file:///D:/yijian18-engine/src/systems/ScenarioExecutionLedger.js) | 174 | ScenarioExecutionLedger | registerIdle, begin, advance, finish, get, all, snapshot, validateSnapshot … | Trigger 编排技术账本 |
| [TaskGraphSystem.js](file:///D:/yijian18-engine/src/systems/TaskGraphSystem.js) | 644 | TaskGraphSystem | prepareDefinitions, hasDefinition, getDefinition, getDefinitions, prepareStart, prepareConsumeEvent, prepareTracking, canConsumeEvent … | TaskGraph 定义唯一校验器；运行时、ContentValidator 与编辑器应复用 |
| [TriggerActions.js](file:///D:/yijian18-engine/src/systems/TriggerActions.js) | 350 |  |  | TriggerActions - 触发器默认动作注册表 |
| [TriggerCatalog.js](file:///D:/yijian18-engine/src/systems/TriggerCatalog.js) | 416 |  |  | 任务中心制阶段① |
| [TriggerFailureEnvelope.js](file:///D:/yijian18-engine/src/systems/TriggerFailureEnvelope.js) | 122 | TriggerExecutionError<Error> |  |  |
| [TriggerSystem.js](file:///D:/yijian18-engine/src/systems/TriggerSystem.js) | 1675 | TriggerSystem | init, updateContext, isDebugEnabled, configureActionExecution, registerAction, registerActions, register, registerAll … | Legacy action 可以编排已提交命令后的表现，但本身不是 authority handler |
| [TutorialDefinitionRepository.js](file:///D:/yijian18-engine/src/systems/TutorialDefinitionRepository.js) | 145 | TutorialDefinitionRepository | from, size, get, has, values, all, getFlowGroupDefinitions, getSceneEventDefinitions … | Tutorial definitions 的不可变只读索引 |
| [TutorialSystem.js](file:///D:/yijian18-engine/src/systems/TutorialSystem.js) | 807 | TutorialSystem | registerTutorial, setDefinitionRepository, replaceDefinitions, getFlowGroupDefinitions, getSceneEventDefinitions, showNext, notify, updateMovement … | 教程系统 |
| [DialogueBox.js](file:///D:/yijian18-engine/src/ui/DialogueBox.js) | 909 | DialogueBox<UIElement> | setLayoutRects, applyDialoguePanelLayouts, setActiveEntityPortrait, update, setChoiceBox, render, renderPortraitArea, renderFullBodyArt … | 对话框组件 (DialogueBox) |
| [DialogueChoiceBox.js](file:///D:/yijian18-engine/src/ui/DialogueChoiceBox.js) | 276 | DialogueChoiceBox | setLayoutRect, hasAudio, playSound, currentChoices, choiceRects, update, render, handleMouseMove … | DialogueChoiceBox - 对话选项弹窗（框架级） |
| [EndingPresentationView.js](file:///D:/yijian18-engine/src/ui/EndingPresentationView.js) | 594 | EndingPresentationView<UIElement> | open, close, setBusy, showNotice, update, handleInput, render | YiJian18-Engine - read-only ending presentation view |
| [EventPanel.js](file:///D:/yijian18-engine/src/ui/EventPanel.js) | 458 | EventPanel | init, createContainer, bindEvents, show, hide, toggle, refresh, createEventElement … | 事件通知面板UI组件 |
| [IrreversibleChoiceView.js](file:///D:/yijian18-engine/src/ui/IrreversibleChoiceView.js) | 234 | IrreversibleChoiceView<UIElement> | open, close, focusedChoiceId, setBusy, isCompact, allowsWorldMovement, handleInput, moveSelection … | 只消费不可变显示快照并发出命令；领域层拥有不可逆选择 |
| [QuestPanel.js](file:///D:/yijian18-engine/src/ui/QuestPanel.js) | 108 | QuestPanel | init, createContainer, show, hide, toggle, refresh, renderTabs, renderContent … | 只读任务面板 |
| [QuestProjectionView.js](file:///D:/yijian18-engine/src/ui/QuestProjectionView.js) | 96 | QuestProjectionView, QuestIntentClient, QuestTracker, QuestNpcMarker | projection, all, get, active, tracked, completed, send, accept … | ProjectionStore 的任务只读视图；不持有或回写 QuestRuntimeState |
| [TaskGraphProjectionView.js](file:///D:/yijian18-engine/src/ui/TaskGraphProjectionView.js) | 130 | TaskGraphProjectionView | setCounterLineProvider, render | TaskGraphSystem 的只读玩家任务投影；不持有任务状态、不发命令 |
| [TutorialTooltip.js](file:///D:/yijian18-engine/src/ui/TutorialTooltip.js) | 666 | TutorialTooltip<UIElement> | showTutorial, updateCurrentStep, calculatePosition, nextStep, prevStep, skipTutorial, completeTutorial, update … | 教程提示组件 (TutorialTooltip) |

### 代码依赖（按 import 计数）

- 上游：「输入与平台适配」(12)、「引擎内核与注册表」(9)、「存档与快照」(6)、「命令、事务与事件总线」(6)、「UI 框架」(5)、「世界、地形与移动」(4)、「ECS 内核」(1)、「渲染」(1)
- 下游：「三国张角剧情场景流程」(33)、「场景运行时」(18)、「引擎内核与注册表」(12)、「任务、触发与教程编排编辑器」(11)、「UI 框架」(7)、「角色成长」(4)、「大地图与行军」(3)、「编辑器基础设施」(3)、「场景编辑器」(3)、「ECS 内核」(2)、「研发工具」(2)、「世界、地形与移动」(1)、「命令、事务与事件总线」(1)

### 事件字面量（启发式提取）

- 发布：`endingResolutionRolledBack`、`endingResolved`、`eventComplete`、`eventCreated`、`eventExpire`、`eventFailed`、`eventProgress`、`eventStart`
- 监听：`eventComplete`、`eventCreated`、`eventExpire`、`eventProgress`、`eventStart`

### 触发目录：事件

| 事件 | 名称 | 空间 | 来源 | 标识字段 | 参数 |
|---|---|---|---|---|---|
| `sceneEnter` | 进入场景 |  |  | `sceneId` | `sceneId` |
| `enterRegion` | 进入区域 |  |  | `regionId` | `regionId` |
| `dialogueEnd` | 对话结束 |  |  | `id` | `id` |
| `dialogueChoice` | 对话选项确认 |  |  | `id`、`choiceId` | `id`、`choiceId` |
| `kill` | 击杀敌人 |  |  | — | — |
| `itemPickup` | 拾取物品 |  |  | `placementId`、`itemId` | `placementId`、`itemId`、`complete` |
| `interact` | 交互 | 是 |  | `bindingId`、`target` | `bindingId`、`target`、`sceneId` |
| `questComplete` | 任务完成 |  |  | `questId` | `questId` |
| `questProgress` | 任务进度 |  |  | `questId` | `questId` |
| `flagChange` | 变量变化 |  |  | — | — |
| `timer` | 定时器 |  |  | — | — |
| `chunkEnter` | 进入区块 |  |  | `sceneId` | `sceneId` |
| `campfireLit` | 火堆点燃 |  |  | — | — |
| `waveCleared` | 波次清空 |  |  | — | — |
| `gatheringRisk` | 采集风险 |  |  | — | — |
| `playerMoved` | 玩家移动 |  |  | — | — |
| `panelOpen` | 打开面板 |  |  | — | — |
| `equipItem` | 装备物品 |  |  | `slot`、`item` | `slot`、`item` |
| `unequipItem` | 卸下物品 |  |  | `slot`、`item` | `slot`、`item` |
| `classSelected` | 选择职业 |  |  | `classId` | `classId` |
| `approach` | 靠近 | 是 |  | — | — |
| `enter` | 进入范围 | 是 |  | — | — |
| `leave` | 离开范围 | 是 |  | — | — |
| `stand` | 站立 |  |  | — | — |
| `climb` | 攀爬 |  |  | — | — |
| `jump` | 跳跃 |  |  | — | — |
| `itemTransform` | 物品转化 |  |  | — | — |
| `sceneComplete` | 场景完成 |  |  | `sceneId` | `sceneId` |
| `triggerSucceeded` | Trigger 执行成功 |  |  | `triggerId` | `triggerId` |
| `triggerFailed` | Trigger 执行失败 |  |  | `triggerId` | `triggerId`、`code` |
| `gathering.completed` | 采集完成 |  | GatheringSystem | `itemId` | `itemId`、`resourceType`、`nodeId`、`accepted` |
| `state.transaction` | 状态事务已提交 |  | CanonicalStateTransactionService | `definitionId` | `definitionId` |
| `enemy.killed` | 敌人死亡已提交 |  | CombatSystem | `enemyRole` | `enemyRole`、`entityId`、`corpseReady` |
| `character.levelUp` | 角色升级 |  | SanguoExperienceFlow | `level` | `level`、`levelsGained`、`gainedPoints`、`pool` |
| `playerSpecialFaint` | 剧情昏迷 |  |  | `sceneId` | `rescueType`、`sceneId` |

### 触发目录：动作

| 动作 | 名称 | 参数 | 操作 |
|---|---|---|---|
| `setVar` | 设置变量 | — | — |
| `addVar` | 变量累加 | — | — |
| `setFlag` | 设置标记 | — | — |
| `toggleFlag` | 切换标记 | — | — |
| `startDialogue` | 开始对话 | — | — |
| `teleportToChunk` | 大地图传送 | — | — |
| `switchScene` | 切换场景 | — | — |
| `loadRegion` | 加载区域 | — | — |
| `giveReward` | 给予奖励 | — | — |
| `heal` | 治疗/恢复 | — | — |
| `startQuest` | 开始任务 | — | — |
| `completeQuest` | 完成任务 | — | — |
| `showTip` | 显示提示 | — | — |
| `playSound` | 播放音效 | `id`、`volume`、`loop`、`pitchJitter` | — |
| `playBgm` | 播放 BGM | `id`、`fadeIn` | — |
| `spawnEnemy` | 生成敌人 | — | — |
| `wait` | 等待 | — | — |
| `parallel` | 并行执行 | — | — |
| `battleWin` | 战斗胜利 | — | — |
| `battleLose` | 战斗失败 | — | — |
| `mount` | 上载具/骑乘 | — | — |
| `panorama.command` | 全景 / 过场播放 | `operation`、`assetId`、`path`、`kind`、`durationMs`、`fadeMs`、`loop`、`skippable`、`pan`、`autoPan`、`muted`、`await` | — |
| `rescue.command` | 救援命令 | `actorRef`、`operationId`、`expectedStateRevision`、`rescueId`、`operation` | — |
| `battle.command` | 战役命令 | `actorRef`、`operationId`、`expectedStateRevision`、`battleId`、`operation` | — |
| `construction.command` | 营建命令 | `actorRef`、`operationId`、`expectedStateRevision`、`definitionId`、`operation` | — |
| `vehicle.command` | 载具命令 | `actorRef`、`operationId`、`expectedStateRevision`、`vehicleId`、`operation` | — |
| `quest.command` | 任务命令 | `actorRef`、`operationId`、`expectedStateRevision`、`questId`、`operation` | — |
| `task.command` | 任务图命令 | `actorRef`、`operationId`、`expectedStateRevision`、`definitionId`、`operation` | — |
| `world.teleport` | 世界传送 | `actorRef`、`operationId`、`expectedStateRevision`、`sceneId`、`operation` | — |
| `checkpoint.request` | 检查点请求 | `actorRef`、`operationId`、`expectedStateRevision`、`checkpointId`、`operation` | — |
| `ending.command` | 结局命令 | `actorRef`、`operationId`、`expectedStateRevision`、`endingId`、`operation` | — |
| `dialogue.command` | 对话命令 | `actorRef`、`operationId`、`expectedStateRevision`、`dialogueId`、`operation`、`await` | — |
| `tutorial.command` | 教学命令 | `actorRef`、`operationId`、`expectedStateRevision`、`tutorialId`、`operation`、`await` | — |
| `state.transaction` | 状态事务 | `actorRef`、`operationId`、`expectedStateRevision`、`definitionId`、`operation` | — |
| `scenario.command` | 场景编排命令 | `actorRef`、`operationId`、`expectedStateRevision`、`scenarioId`、`operation` | — |

### 内容数据
- 工程字段：taskGraphs（array[0]）、flowGroups（array[0]）、sceneEvents（array[0]）、quests（array[18]）、dialogues（array[58]）、triggers（array[147]）、triggerCatalog（object{2}）、tutorials（array[12]）、commands（array[129]）、variables（object{7}）
- 数据文件：project/commands.json（array[129]）、project/dialogues.json（array[58]）、project/quests.json（array[18]）、project/triggers.json（array[147]）、project/triggerCatalog.json（actions: array[40], events: array[5]）、project/tutorials.json（array[12]）、config/endings.json（schemaVersion: number, id: string, sceneId: string, priority: array[8], snapshot: object{3}, resourceDivergence: object{6}, reviewTemplates: array[11], endings: array[8], formatMaps: object{5}）、data/DialogueData.json（act1: object{10}, act2: object{5}, act3: object{4}, act4: object{7}, act5: object{15}, act6: object{6}）
<!-- AUTO-INVENTORY:END -->
