# 任务、触发、教程与对话（narrative）

> 层：游戏玩法层｜编排中枢：把「发生了什么事实」翻译为「接下来做什么」——事实事件经触发器与任务图变成标准命令，驱动任务、教程、对话、场景事件与结局

## 1. 领域定义

本上下文回答「剧情与引导如何被编排」：一条已经成立的事实（`state.transaction` 提交、敌人死亡、采集完成、玩家交互……）如何变成一条标准命令，再由命令改变领域状态、产生新的事实。核心链路是一个闭环：

```
事实事件 ──▶ 触发器（when 匹配 / if 守卫）──▶ 标准动作 ──▶ 命令网关 ──▶ 领域系统
   ▲                                                                          │
   └────────── 提交后通知总线 ── 应用事件 ── 场景事件桥 / 任务图消费 ◀─────────┘
```

**负责**

- 触发器编排内核 [TriggerSystem.js](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L118-L168)：when/if/do 定义、once、冷却、重入策略、协同仲裁、执行账本与失败封装；只保存技术状态，业务事实由各命令处理器拥有。
- 任务两套模型并存：任务图 [TaskGraphSystem.js](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js#L210-L221)（节点 objective 由事件驱动）与旧任务 [QuestSystem.js](file:///d:/yijian18-engine/src/systems/QuestSystem.js#L60-L69)（定义 + [QuestRuntimeState](file:///d:/yijian18-engine/src/systems/QuestRuntimeState.js#L27-L40) 运行态），写入唯一入口是 [QuestTransactionService.js](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L51-L55)。
- 任务中心制编译器：Quest v2 定义 →（[QuestRuntime.js](file:///d:/yijian18-engine/src/systems/quest/QuestRuntime.js#L17-L33)）→ 1 个 taskGraph + N 个触发器；事实目录 [FactCatalog.js](file:///d:/yijian18-engine/src/systems/quest/FactCatalog.js#L13-L26)、目标类型目录 [ObjectiveTypeRegistry.js](file:///d:/yijian18-engine/src/systems/quest/ObjectiveTypeRegistry.js#L13-L29)。
- 触发器事件目录与标准动作目录 [TriggerCatalog.js](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js#L65-L85)，以及内置遗留动作 [TriggerActions.js](file:///d:/yijian18-engine/src/systems/TriggerActions.js#L52-L64)。
- 教程（[TutorialSystem.js](file:///d:/yijian18-engine/src/systems/TutorialSystem.js#L13-L23)）、对话（[DialogueSystem.js](file:///d:/yijian18-engine/src/systems/DialogueSystem.js#L13-L23)）、结局（[EndingSystem.js](file:///d:/yijian18-engine/src/systems/EndingSystem.js#L125-L128)）、条件表达式引擎（[ExpressionEngine.js](file:///d:/yijian18-engine/src/systems/ExpressionEngine.js#L13-L30)）、全局变量黑板（[Blackboard.js](file:///d:/yijian18-engine/src/core/Blackboard.js#L13-L23)）。
- 流程组（FlowGroup，旧名 SceneEvent）的定义索引与条件求值；应用事件到场景的有序消费桥；场景空间触发绑定（传送点/交互点投影）。
- 本上下文的玩家界面：对话框与选项、任务面板与 HUD 投影、教程提示、结局演出、不可逆选择窗、事件通知面板。
- 叙事状态的存档投影：任务状态作为权威服务 `quests`、黑板与触发器作为 `campaignContent` 进入权威快照（与「存档与快照」共享 SDD 的 `quests`/`narrative` 节点）。

**不负责**

- 业务事实的写入。`state.transaction` 命令的处理器（CanonicalStateTransactionService）、命令网关与账本归「命令、事务与事件总线」；本上下文拥有 `commands[]` 定义，不拥有解释它的服务。
- 具体剧情场景的编排代码（S01–S14 场景基类、游戏侧命令路由、`handleApplicationEvent` 到 `fireCoordinated` 的接线），归「三国张角剧情场景流程」（game.story）。
- 系统的创建与登记时机，归「场景运行时」（GameSceneRuntime 自建 TaskGraphSystem，装配器接线其余系统）。
- 触发器事件与触发器任务投影之外的玩法规则。事件生成（击杀、拾取、波次）由各玩法系统与 game.story 完成，本上下文只消费。
- 世界事件（EventSystem）按文件名划入本上下文，但其真实职责是「精英刷新/宝箱/世界 Boss/入侵/商人」等动态世界事件的调度与参与奖励，与本上下文的编排链路无耦合（见第 5 节说明）。

**上游与下游**

- 上游：引擎内核（GameLoader 装配、CanonicalSnapshot 派生只读索引）、命令与事务（动作描述符、命令网关）、输入平台（交互输入）、UI 框架（组件基类）、世界场景（空间绑定坐标）、ECS（ObjectiveComponent）。
- 下游：game.story（37 处 import，是最大的消费方）、scene.runtime（装配器 import 系统类）、editor.quest 与 editor.dialogue（编辑器消费校验器）、ui.framework（HUD 挂任务投影）、progression 与 world.map（消费任务事件）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 任务图（TaskGraph） | 节点图模型：start/objective/sequence/parallel/branch/complete/fail 七类节点；objective 节点靠 eventMatcher 消费事件推进 | [TaskGraphSystem.js](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js#L15-L18) | `taskGraphs[]`；quests[] 编译产物 |
| 任务实例（instance） | 一次接取的运行态：instanceId、definitionId、actorId、逐节点状态与 eventIds 幂等集 | [TaskGraphSystem.js](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js#L265-L289) | 存档 `quests.taskGraph` |
| 旧任务（Quest） | 旧模型：定义含 objectives/reward/turnIn，运行态是唯一可持久化的值对象；支持重复任务与限时 | [QuestSystem.js](file:///d:/yijian18-engine/src/systems/QuestSystem.js#L16-L28) | `quests[]`（旧字段）；存档 `quests.actors` |
| Quest v2 | 任务中心制定义：steps 五种步骤（dialogue/tutorial/objective/action/choice）+ event 编排步骤，运行时编译为任务图与触发器 | [QuestRuntime.js](file:///d:/yijian18-engine/src/systems/quest/QuestRuntime.js#L41-L147) | `quests[]`（v2 条目） |
| 目标类型目录 | 每种目标登记事件 matcher 模板、身份字段与进度字段；节点只填「类型 + 目标 + 数量」 | [ObjectiveTypeRegistry.js](file:///d:/yijian18-engine/src/systems/quest/ObjectiveTypeRegistry.js#L45-L120) | 代码常量 + `questCatalog.objectiveTypes` |
| 事实（fact） | `commands[]` 中 state.transaction 写入黑板 storyState 的字段；同一事实名被接取条件、目标、对账共用 | [FactCatalog.js](file:///d:/yijian18-engine/src/systems/quest/FactCatalog.js#L31-L48) | `commands[]` 的 writes |
| 触发器（Trigger） | when（事件 + 参数浅匹配）/ if（表达式守卫）/ do（动作链）/ once / cooldown / reentryPolicy / coordination 的编排单元 | [TriggerSystem.js](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L231-L262) | `triggers[]` |
| 触发器事件 | 直接调 `fire/fireAndWait/fireCoordinated` 的事件（sceneEnter、dialogueEnd、interact、waveCleared、timer…），只被手写触发器消费 | [TriggerSystem.js](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L377-L386) | 运行时参数 |
| 应用事件（application event） | 命令提交后经通知总线分发的事实（state.transaction、enemy.killed、item.picked…）；任务图只消费这一路 | [SceneApplicationEventBridge.js](file:///d:/yijian18-engine/src/core/scene/SceneApplicationEventBridge.js#L17-L49) | 事件账本 |
| when 事件桥 | 白名单内的触发器事件按应用事件形状回发布，让任务目标也能消费直连事件；payload 带 `dispatchedViaTriggerFire` 防回流 | [TriggerSystem.js](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L388-L446) | 项目配置 `triggerWhenApplicationEventTypes` |
| 标准动作 / 遗留动作 | 标准动作走描述符 + CommandAdapter 提交命令；遗留动作从 ctx 取系统直接执行副作用，可编排表现但不是权威处理器 | [TriggerActions.js](file:///d:/yijian18-engine/src/systems/TriggerActions.js#L52-L64) | 描述符是代码常量；项目动作登记 `triggerCatalog.actions` |
| 失败封装（failure envelope） | 触发器失败时的可重放快照：动作、上下文、错误与回放指纹，敏感字段脱敏 | [TriggerFailureEnvelope.js](file:///d:/yijian18-engine/src/systems/TriggerFailureEnvelope.js#L78-L108) | 调试诊断 |
| 编排技术账本 | 每个触发器的执行记录（running/advance/finish），result 只允许 CommandResult 技术摘要，业务事实泄漏即校验失败 | [ScenarioExecutionLedger.js](file:///d:/yijian18-engine/src/systems/ScenarioExecutionLedger.js#L22-L25) | 存档 `triggers.ledger` |
| 教程信号（signalRule） | 教程在槽内时按 `{signal, threshold, conditions}` 计数，达标即完成；movementRule 是内置的第二类完成信号 | [TutorialSystem.js](file:///d:/yijian18-engine/src/systems/TutorialSystem.js#L159-L229) | `tutorials[].signalRules` |
| 对话链 | 节点图：speaker/text/choices/nextNode/condition；选项经派发器异步提交命令成功后才推进节点 | [DialogueSystem.js](file:///d:/yijian18-engine/src/systems/DialogueSystem.js#L261-L345) | `dialogues[]` |
| 流程组（FlowGroup） | 宏观流程身份与依赖（DAG、场景 order 排序）；全 Trigger 化后仅作兼容标签，教程顺序由触发器编排驱动 | [FlowGroupDefinitionRepository.js](file:///d:/yijian18-engine/src/core/scene/FlowGroupDefinitionRepository.js#L60-L68) | `flowGroups[]`（旧名 `sceneEvents[]`） |
| 空间触发绑定 | 场景 trigger 对象投影为世界坐标 binding：enter/leave/approach/interact 四类事件；含传送点 travel 元数据 | [SceneTriggerBindingSystem.js](file:///d:/yijian18-engine/src/core/scene/SceneTriggerBindingSystem.js#L24-L74) | 场景 JSON 的 trigger 对象 |
| 黑板（Blackboard） | 剧情变量与开关的扁平容器；storyState 是其中最重的键；只存可序列化纯数据 | [Blackboard.js](file:///d:/yijian18-engine/src/core/Blackboard.js#L13-L23) | `variables` 初值；存档 `blackboard` |
| 条件表达式 | JSON DSL：var/flag/and/or/比较/questState/hasItem/distanceTo；`story.` 前缀回退到 storyState 嵌套路径 | [ExpressionEngine.js](file:///d:/yijian18-engine/src/systems/ExpressionEngine.js#L13-L30) | `if` / branch.when / activeWhen |
| 场景编排命令 | dialogue.command / tutorial.command / world.teleport / checkpoint.request 的薄领域端口，把命令委托给各自唯一 owner | [ScenarioCommandService.js](file:///d:/yijian18-engine/src/systems/ScenarioCommandService.js#L31-L52) | 命令处理器注册 |
| 结局 | 从 JSON 安全的输入投影按优先级解析出唯一结局；endingSnapshotId 由规范化输入哈希决定 | [EndingSystem.js](file:///d:/yijian18-engine/src/systems/EndingSystem.js#L125-L146) | `config/endings.json`；storyState.endingId |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 任务图定义 | TaskGraphSystem.definitions | id 与节点 id 唯一；入口可达、节点从入口可达、无无界循环；必须有 complete/fail 终点；objective 必须声明事件类型 | [validateTaskGraphDefinitions](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js#L61-L207) |
| 任务图实例 | TaskGraphSystem | 修改只能经 prepare* 影子草稿提交或回滚；同一 eventId 对同一实例只生效一次；每次消费后 `_stabilize` 收敛到稳定节点状态 | [consumeEvent](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js#L291-L334)、[_prepareMutation](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js#L418-L444) |
| 旧任务运行态 | QuestRuntimeState（冻结值对象） | 字段白名单（未知字段即非法）；进度非负整数；奖励账本只存 operationId；任务定义之外唯一可持久化的运行态 | [QuestRuntimeState.js](file:///d:/yijian18-engine/src/systems/QuestRuntimeState.js#L72-L104) |
| 任务写入 | QuestTransactionService | QuestRuntimeState 的唯一写入者；状态转换经命令网关的权威执行；归属 actor 按项目注入的稳定主角引用归一 | [QuestTransactionService.js](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L51-L79)、[#L186-L239](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L186-L239) |
| 触发器技术状态 | TriggerSystem | id 唯一且与教程共用命名空间；when.type 必填；快照 schemaVersion 3，逐记录 operation fingerprint 绑定单触发器定义摘要，定义变更后仅重置该触发器的执行痕迹 | [register](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L231-L245)、[validateSnapshot](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L1362-L1399) |
| 教程进度 | TutorialSystem | 单槽 + FIFO 待显队列；定义来自只读 Repository，系统只拥有进度（completedTutorials、signalProgress） | [TutorialSystem.js](file:///d:/yijian18-engine/src/systems/TutorialSystem.js#L34-L80) |
| 对话会话 | DialogueSystem | 同 ID 重复启动幂等成功；已有对话在播时拒绝启动；在途选项失效于任何外部结束 | [startDialogue](file:///d:/yijian18-engine/src/systems/DialogueSystem.js#L124-L177)、[endDialogue](file:///d:/yijian18-engine/src/systems/DialogueSystem.js#L420-L427) |
| 结局 | EndingSystem | resolveEnding 原子：校验 → 草稿 → 提交 → 发事件 → 写检查点，任一步失败整体回滚；同输入哈希幂等；同一时刻只有一个结局解析 | [resolveEnding](file:///d:/yijian18-engine/src/systems/EndingSystem.js#L241-L313) |
| 流程组定义 | FlowGroupDefinitionRepository | id 唯一、scope 必须含场景、场景内 order 唯一、dependsOn 无环 | [FlowGroupDefinitionRepository.js](file:///d:/yijian18-engine/src/core/scene/FlowGroupDefinitionRepository.js#L69-L107) |
| 黑板 | Blackboard | 只存可序列化纯数据（不存函数/DOM/实体引用）；值变化才发 onChange | [Blackboard.js](file:///d:/yijian18-engine/src/core/Blackboard.js#L13-L23) |

## 4. 领域事件与命令

### 发布的领域事件

QuestTransactionService 经命令结果发布的应用事件（载荷平铺 definitionId/instanceId，供触发器 when.params 顶层浅匹配订阅）：

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `task.started` | definitionId、instanceId、instance | [_executeTaskGraph](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L319-L325) |
| `task.advanced`、`task.trackingChanged` | 同上，随 task.event / task.track 操作发布 | 同上 |
| `task.completed` | definitionId、instanceId、instance（完整实例） | [完成实例逐个追加](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L326-L336) |
| `task.start.committed` 等 `${operation}.committed` | 已提交事件，成对发布 | [同上](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L339) |
| `quest.questAccepted`、`quest.questTurnedIn` 等 | 旧任务操作的应用事件（`quest.${事件类型}`） | [_applicationEvents](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L484-L489) |

本地监听回调（`on/off`，供 UI 使用，非事件总线）：`questAccepted`、`questProgress`、`questCompleted`、`questTurnedIn`、`questAbandoned`、`questTrackingChanged`、`questFailed`（[_emitResolved](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L491-L500)）。

TriggerSystem 经 applicationEventPublisher 发布：

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `triggerSucceeded`、`triggerFailed` | triggerId、definitionRevision、status、actionIndex、code；调试态时失败事件附 failure envelope | [成功](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L800)、[失败](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L830) |
| 白名单 when 事件原样 | 触发器事件桥发布（见第 2 节） | [_publishWhenEvent](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L408-L446) |

EndingSystem 经注入的 emit 回调发布 `endingResolved`（结局快照）与 `endingResolutionRolledBack`（[resolveEnding](file:///d:/yijian18-engine/src/systems/EndingSystem.js#L288-L298)、[回滚](file:///d:/yijian18-engine/src/systems/EndingSystem.js#L595-L606)）。

### 消费的领域事件

- 任务图：只消费应用事件。场景事件桥（SceneApplicationEventBridge）订阅提交后通知总线，逐事件去重、记消费者回执、失败按 0.5/1/2 秒重试后转交 `onContentEvent`；游戏侧 `onContentEvent` 先转内容表现，再调 `questSystem.consumeTaskEvent` 喂任务图（桥的装配归 game.story，语义归本上下文）。
- 触发器：两条来路。①直连触发器事件——装配器与空间绑定系统调 `fire/fireAndWait/fireCoordinated`（sceneEnter、interact、dialogueEnd、waveCleared、timer…）；②应用事件回流——game.story 的 `handleApplicationEvent` 把 `state.transaction`、`enemy.killed`、`item.picked`（映射为 itemPickup）等应用事件转成 `fireCoordinated`，带 `sourceEventType` 标记防二次回流。
- 教程：`tutorial.command` 的 notify 操作与场景流调用 `notify(signal, payload)`；只有当前在槽且 completionPolicy='signal' 的教程能消费信号（[notify](file:///d:/yijian18-engine/src/systems/TutorialSystem.js#L159-L178)）。
- 触发器执行结果事件 `triggerSucceeded`/`triggerFailed` 可再被触发器 when 消费（引擎目录已登记），用于链式编排。

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| `quest.command` / `task.command` | QuestTransactionService：`submit`、`acceptQuest`、`advanceQuest`、`abandonQuest`、`turnInQuest`、`setTracking`、`startTaskGraph`、`consumeTaskEvent`、`setTaskTracking` | 旧任务与任务图的唯一写入口，全部经命令网关（[QUEST_COMMANDS](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L26-L37)） |
| `dialogue.command` / `tutorial.command` / `world.teleport` / `checkpoint.request` | ScenarioCommandService：`execute`、`navigate`、`requestCheckpoint` | 把命令委托给对话/教程系统、区块导航器与存档服务（[_dispatch](file:///d:/yijian18-engine/src/systems/ScenarioCommandService.js#L99-L105)） |
| `state.transaction` | 命令处理器归 command.transaction；定义归本上下文 `commands[]` | when 前置条件 + writes 写入黑板/背包 |
| 触发器执行 | TriggerSystem：`fire`、`fireAndWait`、`fireCoordinated`、`fireById`、`register/registerAll`、`registerAction(s)`、`clearCooldown`、`clearFiredOnce`、`waitForIdle`、`describeRejection` | 协同仲裁按 coordination.group + priority，broadcast 或 firstSuccess |
| 任务查询 | TaskGraphSystem：`getProjection`、`getInstance`、`snapshot/validate/restore`、`migrateSnapshot`；QuestTransactionService：`getQuest`、`getAllQuests`、`getActiveQuests` | HUD 投影与存档 |
| 对话表现 | DialogueSystem：`startDialogue`、`goToNode`、`selectChoice`、`continue`、`skipDialogue`、`endDialogue`、`setChoiceDispatcher` | skipDialogue 开 6 秒整链跳过窗口 |
| 教程表现 | TutorialSystem：`showTutorial`、`showTutorialStep`、`nextStep`、`skipTutorial`、`completeTutorial`、`saveProgress`、`loadProgress`、`restorePresentation` | `showNext` 已禁用 |
| 结局 | EndingSystem：`freezeEndingInput`、`selectEnding`、`resolveEnding`、`serialize/deserialize` | 输入投影由 game.story 提供 |
| 装配 | GameLoader：编译 quests、`registerAll` 触发器、黑板 init、对话/教程定义注入、serialize 出 campaignContent | 归 engine.kernel 的装配器消费本上下文 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| command.transaction | 事务通道 | 所有任务/对话/教程/场景编排写操作经命令网关；触发器标准动作经 CommandAdapter 提交；quest.command/task.command/dialogue.command/tutorial.command/state.transaction 处理器登记在权威端口；本上下文的 SceneApplicationEventBridge 是提交后通知总线的订阅者 |
| scene.runtime | 宿主 | GameSceneRuntime 自建 TaskGraphSystem（`config.taskDefinitions`）；装配器创建对话/教程/触发绑定等系统并接线，帧管线按固定顺序调用其更新 |
| game.story | 上游 / 下游 | 示例场景基类装配本上下文全部系统；SanguoSceneStateFlow（归 game.story）把应用事件转 `fireCoordinated`；EndingFlowCoordinator/EndingInputProjector 组装结局输入；BaseGameSceneSetup 装配事件桥并做任务事实对账 |
| engine.kernel | 上游 / 下游 | GameLoader 装配（编译 quests、注册触发器、初始化黑板）并持有 SDD `narrative` 节点；CanonicalSnapshot 派生 TriggerGraph 与 ScenarioDefinitionIndex 只读索引 |
| save | 共享内核 | 任务状态同时是权威服务 `quests` 与 SDD `quests` 节点（QuestTransactionService 自持 SddStore 镜像）；黑板与触发器作为 `campaignContent`（SDD `narrative` 节点）进入权威快照 |
| editor.quest、editor.dialogue | 创作 | 编辑器生产 triggers/quests/tutorials/dialogues/commands 定义，复用 TaskGraphSystem 与 TriggerCatalog 的唯一校验器 |
| combat、items、production、logistics、war.army、progression | 领域事件 | 它们发布 `enemy.killed`、`gathering.completed`、`production.completed`、`supply.requisitioned`、`convoy.arrived`、`character.levelUp` 等事实；触发器目录登记其 payload 契约，任务目标据此建模 |
| world.scene、input.platform | 上游 / 下游 | 空间绑定按世界坐标判定进入/离开/交互；交互输入（E/点击）经绑定系统转成 interact 触发器事件 |
| ui.framework | 上游 / 下游 | 面板组件继承 UIElement 挂进 HUD 布局；QuestIntentClient 经命令网关提交任务意图，只读投影来自 ProjectionStore |
| combat 等（触发器编排面） | 上游 / 下游 | 场景动作 spawnPlacements/despawnPlacements/setWeather 等由场景注入状态所有者后经 registerSceneTriggerActions 登记 |

关于两个按文件名划入的模块：`SceneGroupClearObserver` 的真实职责是「找出刚全灭的敌人组」，由游戏侧放置协调器调用并转成 `waveCleared` 触发器事件（[SanguoPlacementCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoPlacementCoordinator.js#L42-L59)），归属本上下文合理。`EventSystem` 的真实职责是动态世界事件（精英刷新/宝箱/世界 Boss/入侵/奖励加成）的调度与参与奖励，与编排链路零耦合，且 demo 中无任何运行时消费方（只有事件通知面板 EventPanel 引用其枚举，EventPanel 本身也未接线）——建议移出本上下文或标记为休眠模块。

## 6. 数据契约

**定义（工程文件）**

- 规范模型 18 个，都在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L725-L936)：任务图七个（`taskDefinition`/`taskNode`/`taskEventMatcher`/`taskMapTarget`/`taskBranch`/`taskBranchCount`/`taskParallel`）、教程六个（`tutorialDefinition`/`tutorialStep`/`tutorialSignalRule`/`tutorialSignalCondition`/`tutorialMovementRule`/`tutorialScope`）、流程组三个（`flowGroupDefinition`/`flowGroupScope`/`flowGroupControl`），以及两个已弃用的 `sceneEvent*` 旧名模型。
- 工程键（game.project.json 顶层，分片在 `example/sanguo_zhangjiao/project/`）：
  - `quests[]`：Quest v2 条目——`id`、`title`、`steps[]`（dialogue/tutorial/objective/action/choice/event）、`accept{mode,when}`、`rewards[]`、`scenes[]`；objective 步骤填 `objectiveType+target+requiredCount`，可带 `mapTargets`、`commitFact`。
  - `taskGraphs[]`：手写任务图（v2 出现前的形态，仍可用）。
  - `triggers[]`：`when{type,params}`、`if`、`do[]`（动作/branch 分支容器，带稳定 stepId）、`once`、`cooldown`、`reentryPolicy`、`coordination{group,priority,policy}`、`editorScope.sceneIds`。
  - `commands[]`：state.transaction 定义——`id`、`transaction{when, writes:[{target,path,value}]}`，可选 `variants`、`inventory`、`checkpoint`。
  - `tutorials[]`：steps、signalRules、movementRule、completionPolicy（allSteps/signal/manual）、scope。
  - `dialogues[]`：nodes 图 + presentation（旁白/头像/半身/全身演出配置）。
  - `triggerCatalog.json`：项目级事件/动作登记，与引擎目录合并（`actions[]` 可带 `operations[]` 参数子模式）。
  - `variables`：黑板初值。
- 触发目录（代码常量）：[CORE_EVENTS](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js#L65-L85) 35 个事件（含 payload paramsSchema、身份字段、来源系统标注）、CORE_ACTIONS 22 个遗留动作、13 个标准动作描述符映射进目录；空间事件（interact/approach/enter/leave）带 spatial 标记。

**运行时状态（存档）**

- `authority.serviceStates.quests`：`{schemaVersion: 2, definitionRevision, taskGraph: {schemaVersion: 1, nextInstanceSequence, instances}, actors: [{actorId, runtimes}]}`（[serialize](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L612-L624)；validateSerialized 内做定义漂移迁移与 actor 归一）。
- `authority.serviceStates.campaignContent`：`{blackboard, triggers}`（[GameLoader.serialize](file:///d:/yijian18-engine/src/core/GameLoader.js#L713-L714)）；`triggers` 是 TriggerSystem 快照（schemaVersion 3：firedOnce、cooldowns、ledger、timers、operationSequence）。
- `data.game.tutorial`：教程进度（completedTutorials、currentStepIndex、signalProgress、movementOrigins）；`data.game.dialogue`：对话状态（当前会话投影、history、completedDialogues）。两段归 game.story 的采集树。`history` 在写入、保存和读档恢复时统一只保留 `type/dialogueId/nodeId/choiceIndex/choiceId/timestamp` 等事件身份，不保存 `speaker/text/choiceText` 正文——需要内容时按 `dialogueId/nodeId` 从当前对话定义回查，旧副本会过时并可能把历史编码污染永久带入存档。任务进度与任务编号以 `quests` 权威段为准，不在对话历史中复制任务状态；旧档 history 中的正文及其他非白名单字段在恢复时直接剥离。
- SDD 节点：`quests`（任务勾选状态，QuestTransactionService 写时镜像）与 `narrative`（campaignContent 镜像）；读档时 transformer 以这两个节点为权威源覆盖旧字段。
- 结局事实：`storyState.endingId/endingSnapshotId/endingSnapshot` 随黑板 storyState 入档；EndingSystem 自带 serialize/deserialize 供检查点恢复。

**创作文档**

- editor.quest：任务向导（QuestEditor/QuestWizardEditor）、触发器与剧情编排（Trigger*）、教程面板（TutorialEditorPanel）、状态事务编辑（StateTransactionEditor）；保存经 editor.infra 事务写回工程分片。
- editor.dialogue：对话图编辑器，支持从 `data/DialogueData.json` 按幕导入迁移进 `dialogues[]`（非破坏合并）。
- `data/Act1Data.json` 与 `data/DialogueData.json` 是迁移源遗留数据，运行时无消费方（Scene3DHostScene 明确跳过 Act1Data）。

## 7. 扩展点

**新增一种触发器动作**

1. 优先做成标准动作：在 [STANDARD_ACTION_DESCRIPTORS](file:///d:/yijian18-engine/src/systems/ActionDescriptorRegistry.js#L125-L166)（src/systems/ActionDescriptorRegistry.js）加描述符（commandType、paramsSchema、resultSchema、referenceFields、副作用与检查点策略）；TriggerCatalog 会自动把它映射进动作目录（[STANDARD_CATALOG_ACTIONS](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js#L160-L165)）。
2. 写处理器并登记：实现 `execute(command, context)`，场景装配处调用 `sceneRuntime.registerCommandHandler(commandType, handler)`；示例工程已有命令类型只加操作时，在 SanguoDomainCommandFacade 路由表加一行即可（见 13-command.transaction 文档第 7 节）。
3. 遗留动作路径：内置动作在 [registerDefaultActions](file:///d:/yijian18-engine/src/systems/TriggerActions.js#L64-L347)；场景级动作经 [registerSceneTriggerActions](file:///d:/yijian18-engine/src/core/scene/SceneTriggerActionProvider.js#L17-L76)（spawnPlacements/despawnPlacements/setWeather/setTime/completeScene）。参数校验在 [validateTriggerActionParams](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js#L287-L304)；项目级动作与参数子模式登记在 `project/triggerCatalog.json` 的 `actions[]`。

**新增一种任务目标类型**

1. 在 [DEFAULT_OBJECTIVE_TYPES](file:///d:/yijian18-engine/src/systems/quest/ObjectiveTypeRegistry.js#L45-L120) 加条目：`{type, label, matcherType, identityFields, progressBy, defaultCount}`；或项目级在 `questCatalog.objectiveTypes` 按 type 浅合并覆盖。
2. 目标建模只填「类型 + 目标身份 + 数量」，eventMatcher 由目录模板生成（[compileObjectiveEventMatcher](file:///d:/yijian18-engine/src/systems/quest/QuestRuntime.js#L302-L312)）；事件本身的 payload 契约需在 TriggerCatalog CORE_EVENTS（引擎级）或项目 triggerCatalog 登记，否则任务编辑器看不到候选。
3. 校验链：[validateQuestDefinition](file:///d:/yijian18-engine/src/systems/quest/QuestRuntime.js#L41-L147) 检查目标类型已登记 → 编译产物复用 [validateTaskGraphDefinitions](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js#L61-L207) 与 [validateTriggerDefinition](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js#L317-L402)（[validateQuestCompilation](file:///d:/yijian18-engine/src/systems/quest/QuestRuntime.js#L581-L592)）。

**新增一类教程信号**

1. 在教程定义（`tutorials[]` 条目）的 `signalRules[]` 声明 `{id, signal, threshold, conditions[]}`（TUTORIAL_SIGNAL_RULE_SCHEMA 约束 operator 枚举与字段路径）；发送方在信号成立的代码处调 `tutorial.command` 的 `notify` 操作或 `SceneTutorialFlow.notify`。
2. 信号只在教程于槽内时被消费（`notify` 的守卫见 [TutorialSystem.js](file:///d:/yijian18-engine/src/systems/TutorialSystem.js#L159-L178)），因此触发器必须先 `tutorial.command show` 再等信号完成（params.await 支持）。
3. 不需要新信号类的移动完成直接配 `movementRule`（anyMovement/distance），无需代码。

**新增任务**：在 `project/quests.json` 写 Quest v2 条目（GameLoader 启动时 [compileQuestProject](file:///d:/yijian18-engine/src/core/GameLoader.js#L534-L535) 编译并 `registerAll`）；接取条件三种来源（fact/questCompleted/event）；奖励走 `state.transaction` 或 `giveReward`。**新增对话/教程**：分别在 `dialogues[]`/`tutorials[]` 加条目即可被装配（[GameLoader 装配草稿](file:///d:/yijian18-engine/src/core/GameLoader.js#L352-L389)）。

## 8. 不变式与红线

- 触发器只保存技术状态，业务事实由各自 service/provider 拥有（[TriggerSystem.js](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L118) 类注释）；遗留动作可以编排已提交命令后的表现，但本身不是权威处理器。
- 编排账本只存 CommandResult 技术摘要；业务事实泄漏会被快照校验以 `businessFactLeak` 拒绝（[ScenarioExecutionLedger.js](file:///d:/yijian18-engine/src/systems/ScenarioExecutionLedger.js#L113-L115)）。
- 触发器步骤严格串行 await 且失败短路；`params.await` 仅允许 tutorial.command/dialogue.command；声明 flowGroupId/sceneEventId（兼容标签）的触发器要求稳定 stepId 且禁止步骤级 await（[validateTriggerDefinition](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js#L365-L400)）。
- 良性结果码（preconditionFailed/notReady/alreadyCommitted/idempotent/notApplicable…）等同步骤级跳过：不中断链、不刷红诊断面板、不触发事件重试（[DEFAULT_BENIGN_RESULT_CODES](file:///d:/yijian18-engine/src/systems/TriggerSystem.js#L26-L31)）。
- 幂等分层：任务图按 eventIds、触发器按 once/firedOnce + cooldown + reentryPolicy + 操作指纹；同内容事件并发时按 coordination 组仲裁（broadcast/firstSuccess）并记事件冲突诊断。
- when 事件桥防环双保险：桥发的事件带 `dispatchedViaTriggerFire`（内容消费侧跳过回流），回流事件带 `sourceEventType`（桥不再转发）。
- 任务图实例修改只能经 prepare* 影子草稿提交或回滚；读档容错走 migrateSnapshot（结构对账 + 项目级节点语义合并），旧档实例不再被「节点已不存在」拒绝。
- 任务归属 actor 必须用项目注入的稳定主角引用，不能直接用命令 actorRef——附身剧情期 actorRef 是附身体，会挂错实例归属（[归一注释](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js#L186-L191)）。
- 教程只有当前在槽的教程能消费信号；`showNext` 禁用——教程只能由事件动作显式 showTutorial，禁止按定义顺序猜下一项。
- 对话：节点回调异常不得中断对话状态机（否则「对话激活即吞点击」守卫会把玩家锁进无响应）；含选项节点的对话不进整链跳过窗口。
- 结局解析是原子事务：校验 → 草稿 → 提交 → 发事件 → 写检查点，任一步失败整体回滚并发布 `endingResolutionRolledBack`；endingSnapshotId 由规范化输入的双哈希决定，同输入幂等。
- 黑板只存可序列化纯数据；叙事状态（黑板/触发器/任务）必须且只能存权威段，禁止在 authority 之外重复保存（SDD 迁移的 `duplicateAuthorityState` 守卫）。
- 性能：任务 HUD 投影用离屏缓存（行内容不变每帧只 blit）；触发器目录查询是每次构造合并后的快照，不在热路径逐帧重建。

## 9. 相关规格与规则文档

- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：本上下文的权威设计文档。第 2 节盘点运行时原语与数据注入点；第 3 节定义 Quest v2 schema、编译管线、事实目录与目标类型目录；第 3.7 节说明存档兼容（fingerprint 自动覆盖编译产物）。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：叙事状态的存档投影。第一章标明 `quests`（schemaVersion 2）与 `campaignContent`（blackboard+triggers）两个权威服务段的位置；第二、五、六章说明任务自持 SDD `quests` 节点与 `narrative` 节点的读写收敛。
- [battle-ending-controller/spec.md](file:///d:/yijian18-engine/.trae/specs/battle-ending-controller/spec.md)：结局系统的检查点、回滚与快照提供者约定（EndingSystem.resolveEnding 的原子链与其对应）。
- [scene-path-library-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-path-library-design.md)：场景剧情路径库——触发器/任务用 `routeId` 引用场景路径（army.march 消费），路径归属场景而非触发器。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「任务链与空间触发点的引导一致性」一节——靠踏入区域推进的玩法必须同时有任务步骤与 mapTarget 引导；「领域模型文档」一节是本套文档的维护约定。

<!-- AUTO-INVENTORY:START -->
### 模块清单（59 个，18,065 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [ProgressiveTipsConditions.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/conditions/ProgressiveTipsConditions.js) | 204 | ProgressiveTipsConditions | progressive_tip_1_trigger, progressive_tip_2_trigger, progressive_tip_3_trigger, progressive_tip_4_trigger, progressive_tip_5_trigger, progressive_tip_6_trigger, progressive_tip_7_trigger, progressive_tip_7_1_trigger … | ProgressiveTipsConditions - 渐进式提示条件判断器 |
| [TutorialConditions.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/conditions/TutorialConditions.js) | 154 | TutorialConditions | movement_trigger, movement_complete, pickup_trigger, pickup_complete, equipment_trigger, equipment_complete, combat_trigger, combat_complete … | TutorialConditions - 教程条件判断器 |
| [Act1Config.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/Act1Config.js) | 373 |  |  | 第一幕场景配置文件 |
| [ProgressiveTipsConfig.desktop.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/ProgressiveTipsConfig.desktop.js) | 158 |  |  | ProgressiveTipsConfig.desktop - 渐进式提示配置（桌面 / 键鼠版） |
| [ProgressiveTipsConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/ProgressiveTipsConfig.js) | 78 |  |  | ProgressiveTipsConfig - 渐进式提示配置（平台选择器） |
| [ProgressiveTipsConfig.mobile.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/ProgressiveTipsConfig.mobile.js) | 157 |  |  | ProgressiveTipsConfig.mobile - 渐进式提示配置（移动 / 触屏版） |
| [TutorialConfig.desktop.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/TutorialConfig.desktop.js) | 95 |  |  | TutorialConfig.desktop - 基础教程配置（桌面 / 键鼠版） |
| [TutorialConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/TutorialConfig.js) | 29 |  |  | TutorialConfig - 基础教程配置（平台选择器） |
| [TutorialConfig.mobile.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/TutorialConfig.mobile.js) | 97 |  |  | TutorialConfig.mobile - 基础教程配置（移动 / 触屏版） |
| [EndingFlowCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/EndingFlowCoordinator.js) | 354 | EndingFlowCoordinator<SceneFlowCoordinator> | executeEndingCommand, commitEndingById, openS14FinalDoctrine, resolveEnding | 懒创建结局演出视图 |
| [EndingInputProjector.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/EndingInputProjector.js) | 124 |  |  | 投影源必须有值的锚点字段（缺失即视为读取失败，而非合法的空结局输入） |
| [Blackboard.js](file:///d:/yijian18-engine/src/core/Blackboard.js) | 107 | Blackboard | init, get, set, add, toggle, has, all, onChange … | Blackboard - 全局变量黑板（剧情变量/开关的状态容器） |
| [ScenarioDefinitionIndex.js](file:///d:/yijian18-engine/src/core/scenario/ScenarioDefinitionIndex.js) | 130 | ScenarioDefinitionIndex | empty, fromSnapshot, get, has, ids, all, getScope, getReferenceClosure … | ScenarioDefinition 的快照派生只读索引；不拥有执行、序列化或 patch 能力 |
| [TriggerGraph.js](file:///d:/yijian18-engine/src/core/scenario/TriggerGraph.js) | 146 | TriggerGraph | fromSnapshot, get, has, ids, successors, predecessors, scenario, reachableFrom … | CanonicalSnapshot 派生的只读 Trigger 引用图；不执行且不持久化 |
| [FlowGroupConditionEvaluator.js](file:///d:/yijian18-engine/src/core/scene/FlowGroupConditionEvaluator.js) | 150 |  |  | FlowGroup 条件求值器（P1） |
| [FlowGroupDefinitionRepository.js](file:///d:/yijian18-engine/src/core/scene/FlowGroupDefinitionRepository.js) | 161 | FlowGroupDefinitionRepository | from, empty, size, has, get, values, all, getForScene … | 规范化一条 FlowGroup 定义 |
| [SceneApplicationEventBridge.js](file:///d:/yijian18-engine/src/core/scene/SceneApplicationEventBridge.js) | 358 | SceneApplicationEventBridge | bind, resumeBacklog, resetForRestore, update, dispose | committed application event 的有序场景消费桥 |
| [SceneApplicationEventService.js](file:///d:/yijian18-engine/src/core/scene/SceneApplicationEventService.js) | 97 | SceneApplicationEventService | execute | 将已经成立、但不属于特定领域 handler 的场景事实发布为 committed application event |
| [SceneDialogueFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneDialogueFlow.js) | 48 | SceneDialogueFlow | checkContinue | 统一处理对话继续、打字机跳过和点击消费 |
| [SceneEventDefinitionRepository.js](file:///d:/yijian18-engine/src/core/scene/SceneEventDefinitionRepository.js) | 27 |  |  | 本文件作为兼容别名转发导入，保留一个大版本（或到所有项目执行过一键迁移后）删除 |
| [SceneFlowCoordinator.js](file:///d:/yijian18-engine/src/core/scene/SceneFlowCoordinator.js) | 62 | SceneFlowCoordinator | invoke | Explicitly hosts a group of scene-flow functions without mutating a Scene protot… |
| [SceneGroupClearObserver.js](file:///d:/yijian18-engine/src/core/scene/SceneGroupClearObserver.js) | 30 | SceneGroupClearObserver |  | Finds enemy groups that transitioned to fully cleared state. |
| [SceneTriggerActionProvider.js](file:///d:/yijian18-engine/src/core/scene/SceneTriggerActionProvider.js) | 77 |  |  | 注册可复用的场景动作；具体场景通过回调注入状态所有者 |
| [SceneTriggerBindingSystem.js](file:///d:/yijian18-engine/src/core/scene/SceneTriggerBindingSystem.js) | 711 | SceneTriggerBindingSystem | setTriggerSystem, setEventJournal, setBindings, setTargetOffsets, resolveBindingAnchor, update, listInteractCandidates, executeInteractBinding … | 传送点/目标点语义 |
| [SceneTutorialFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneTutorialFlow.js) | 146 | SceneTutorialFlow | bindPresentation, show, complete, notify, isCurrent, isCompleted, resetMovementOrigin, updateMovement … | TutorialSystem 的场景薄适配器 |
| [SpatialTriggerBinding.js](file:///d:/yijian18-engine/src/core/scene/SpatialTriggerBinding.js) | 71 |  |  | 将场景 trigger 对象投影为不含行为目标副本和运行态的空间 binding |
| [ObjectiveComponent.js](file:///d:/yijian18-engine/src/ecs/components/ObjectiveComponent.js) | 89 | ObjectiveComponent<Component> | markCompleted, isCompleted, tickSurvive, serialize, deserialize | 战场目标物组件 —— 标记胜负目标（§14.2 / §14.3） |
| [SceneEventToFlowGroupMigrator.js](file:///d:/yijian18-engine/src/migration/SceneEventToFlowGroupMigrator.js) | 258 |  |  | SceneEvent → FlowGroup 的归一化与一键迁移工具 |
| [TaskMarkerBeacon.js](file:///d:/yijian18-engine/src/rendering/TaskMarkerBeacon.js) | 162 | TaskMarkerBeacon | setMarkers, getPointCount, update, clear | TaskMarkerBeacon - 任务点引导闪光信标 |
| [DialogueSystem.js](file:///d:/yijian18-engine/src/systems/DialogueSystem.js) | 850 | DialogueSystem | registerDialogue, startDialogue, goToNode, selectChoice, continue, canSkipDialogue, skipDialogue, endDialogue … | 对话系统 |
| [EndingSystem.js](file:///d:/yijian18-engine/src/systems/EndingSystem.js) | 614 | EndingSystem | freezeEndingInput, selectEnding, validateInput, resolveEnding, serialize, deserialize | Resolves one ending from a JSON-safe input projection. Runtime ownership, |
| [EventSystem.js](file:///d:/yijian18-engine/src/systems/EventSystem.js) | 870 | EventReward, WorldEvent, EventTemplate, EventSystem | calculate, start, update, addProgress, complete, expire, getRemainingTime, getProgressPercent … | 动态事件系统 - 管理世界事件、随机事件和事件奖励 |
| [ExpressionEngine.js](file:///d:/yijian18-engine/src/systems/ExpressionEngine.js) | 266 | ExpressionEngine | setContext, eval | ExpressionEngine - 数据化条件/取值求值器（B2 DSL） |
| [FactCatalog.js](file:///d:/yijian18-engine/src/systems/quest/FactCatalog.js) | 117 |  |  | FactCatalog - 事实目录（任务中心制底座，解决事实表述六轨并行） |
| [ObjectiveTypeRegistry.js](file:///d:/yijian18-engine/src/systems/quest/ObjectiveTypeRegistry.js) | 330 |  |  | ObjectiveTypeRegistry - 任务目标类型注册目录（任务中心制阶段①底座） |
| [QuestRuntime.js](file:///d:/yijian18-engine/src/systems/quest/QuestRuntime.js) | 752 |  |  | QuestRuntime - 任务中心制编译器（Quest v2 → 现有运行时原语） |
| [QuestRuntimeState.js](file:///d:/yijian18-engine/src/systems/QuestRuntimeState.js) | 108 | QuestRuntimeState | toJSON, create, validate | 任务定义之外唯一可持久化的运行态值对象 |
| [QuestSystem.js](file:///d:/yijian18-engine/src/systems/QuestSystem.js) | 96 | QuestObjective, QuestReward, Quest, QuestSystem<QuestTransactionService> | registerQuest, update | 任务定义分类；运行态由 QuestRuntimeState / QuestTransactionService 独占 |
| [QuestTransactionService.js](file:///d:/yijian18-engine/src/systems/QuestTransactionService.js) | 709 | QuestTransactionService | setDefinitionRepository, setCommandGateway, setTaskGraphSystem, prepareDefinitions, on, off, submit, acceptQuest … | QuestRuntimeState 的唯一写入者 |
| [QuestResolver.js](file:///d:/yijian18-engine/src/systems/resolvers/QuestResolver.js) | 154 |  | initialRuntime, isComplete, progressPercent, advance, abandon, setTracking, turnIn, canRepeat … | 唯一任务纯解析器 |
| [ScenarioCommandService.js](file:///d:/yijian18-engine/src/systems/ScenarioCommandService.js) | 194 | ScenarioCommandService | execute, navigate, requestCheckpoint | Scenario 标准命令的薄领域端口 |
| [ScenarioExecutionLedger.js](file:///d:/yijian18-engine/src/systems/ScenarioExecutionLedger.js) | 174 | ScenarioExecutionLedger | registerIdle, begin, advance, finish, get, all, snapshot, validateSnapshot … | Trigger 编排技术账本 |
| [TaskGraphSystem.js](file:///d:/yijian18-engine/src/systems/TaskGraphSystem.js) | 700 | TaskGraphSystem | prepareDefinitions, hasDefinition, getDefinition, getDefinitions, prepareStart, prepareConsumeEvent, prepareTracking, canConsumeEvent … | TaskGraph 定义唯一校验器；运行时、ContentValidator 与编辑器应复用 |
| [TriggerActions.js](file:///d:/yijian18-engine/src/systems/TriggerActions.js) | 351 |  |  | TriggerActions - 触发器默认动作注册表 |
| [TriggerCatalog.js](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js) | 424 |  |  | 任务中心制阶段① |
| [TriggerFailureEnvelope.js](file:///d:/yijian18-engine/src/systems/TriggerFailureEnvelope.js) | 122 | TriggerExecutionError<Error> |  |  |
| [TriggerSystem.js](file:///d:/yijian18-engine/src/systems/TriggerSystem.js) | 1675 | TriggerSystem | init, updateContext, isDebugEnabled, configureActionExecution, registerAction, registerActions, register, registerAll … | Legacy action 可以编排已提交命令后的表现，但本身不是 authority handler |
| [TutorialDefinitionRepository.js](file:///d:/yijian18-engine/src/systems/TutorialDefinitionRepository.js) | 145 | TutorialDefinitionRepository | from, size, get, has, values, all, getFlowGroupDefinitions, getSceneEventDefinitions … | Tutorial definitions 的不可变只读索引 |
| [TutorialSystem.js](file:///d:/yijian18-engine/src/systems/TutorialSystem.js) | 807 | TutorialSystem | registerTutorial, setDefinitionRepository, replaceDefinitions, getFlowGroupDefinitions, getSceneEventDefinitions, showNext, notify, updateMovement … | 教程系统 |
| [DialogueBox.js](file:///d:/yijian18-engine/src/ui/DialogueBox.js) | 1060 | DialogueBox<UIElement> | setLayoutRects, applyDialoguePanelLayouts, setActiveEntityPortrait, update, setChoiceBox, render, renderPortraitArea, renderFullBodyArt … | 对话框组件 (DialogueBox) |
| [DialogueChoiceBox.js](file:///d:/yijian18-engine/src/ui/DialogueChoiceBox.js) | 276 | DialogueChoiceBox | setLayoutRect, hasAudio, playSound, currentChoices, choiceRects, update, render, handleMouseMove … | DialogueChoiceBox - 对话选项弹窗（框架级） |
| [EndingPresentationView.js](file:///d:/yijian18-engine/src/ui/EndingPresentationView.js) | 640 | EndingPresentationView<UIElement> | open, close, setBusy, showNotice, update, handleInput, render | YiJian18-Engine - read-only ending presentation view |
| [EventPanel.js](file:///d:/yijian18-engine/src/ui/EventPanel.js) | 458 | EventPanel | init, createContainer, bindEvents, show, hide, toggle, refresh, createEventElement … | 事件通知面板UI组件 |
| [IrreversibleChoiceView.js](file:///d:/yijian18-engine/src/ui/IrreversibleChoiceView.js) | 234 | IrreversibleChoiceView<UIElement> | open, close, focusedChoiceId, setBusy, isCompact, allowsWorldMovement, handleInput, moveSelection … | 只消费不可变显示快照并发出命令；领域层拥有不可逆选择 |
| [QuestPanel.js](file:///d:/yijian18-engine/src/ui/QuestPanel.js) | 108 | QuestPanel | init, createContainer, show, hide, toggle, refresh, renderTabs, renderContent … | 只读任务面板 |
| [QuestProjectionView.js](file:///d:/yijian18-engine/src/ui/QuestProjectionView.js) | 96 | QuestProjectionView, QuestIntentClient, QuestTracker, QuestNpcMarker | projection, all, get, active, tracked, completed, send, accept … | ProjectionStore 的任务只读视图；不持有或回写 QuestRuntimeState |
| [TaskGraphProjectionView.js](file:///d:/yijian18-engine/src/ui/TaskGraphProjectionView.js) | 130 | TaskGraphProjectionView | setCounterLineProvider, render | TaskGraphSystem 的只读玩家任务投影；不持有任务状态、不发命令 |
| [TaskJournalPanel.js](file:///d:/yijian18-engine/src/ui/TaskJournalPanel.js) | 286 | TaskJournalPanel<UIElement> | open, close, toggle, getTitleBarRect, handleInput, handleMouseClick, render | TaskJournalPanel - 当前任务总览（只读） |
| [TutorialTooltip.js](file:///d:/yijian18-engine/src/ui/TutorialTooltip.js) | 666 | TutorialTooltip<UIElement> | showTutorial, updateCurrentStep, calculatePosition, nextStep, prevStep, skipTutorial, completeTutorial, update … | 教程提示组件 (TutorialTooltip) |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(13)、「输入与平台适配」(12)、「UI 框架」(8)、「命令、事务与事件总线」(6)、「世界、地形与移动」(3)、「ECS 内核」(1)、「渲染」(1)、「存档与快照」(1)
- 下游：「三国张角剧情场景流程」(38)、「场景运行时」(18)、「任务、触发与教程编排编辑器」(11)、「引擎内核与注册表」(10)、「UI 框架」(9)、「角色成长」(4)、「大地图与行军」(3)、「编辑器基础设施」(3)、「场景编辑器」(3)、「ECS 内核」(2)、「研发工具」(2)、「世界、地形与移动」(1)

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
| `task.objectiveCompleted` | 任务目标完成 |  | QuestTransactionService | `definitionId`、`nodeId` | `definitionId`、`instanceId`、`nodeId` |
| `enemy.killed` | 敌人死亡已提交 |  | CombatSystem | `enemyRole` | `enemyRole`、`entityId`、`corpseReady` |
| `character.levelUp` | 角色升级 |  | SanguoExperienceFlow | `level` | `level`、`levelsGained`、`gainedPoints`、`pool` |
| `prisoner.heroStateChanged` | 武将状态改变 |  |  | `heroId`、`status` | `heroId`、`status`、`armyId`、`factionId` |
| `banditLair.cleared` | 盗匪老巢被剿灭 |  |  | `lairId` | `lairId`、`armyId`、`rebuildDay` |
| `banditLair.rebuilt` | 盗匪老巢重建 |  |  | `lairId` | `lairId`、`day` |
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
- 工程字段：taskGraphs（array[0]）、flowGroups（array[0]）、sceneEvents（array[0]）、quests（array[18]）、dialogues（array[59]）、triggers（array[148]）、triggerCatalog（object{2}）、tutorials（array[12]）、commands（array[139]）、variables（object{7}）
- 数据文件：project/commands.json（array[139]）、project/dialogues.json（array[59]）、project/quests.json（array[18]）、project/triggers.json（array[149]）、project/triggerCatalog.json（actions: array[40], events: array[5]）、project/tutorials.json（array[12]）、config/endings.json（schemaVersion: number, id: string, sceneId: string, priority: array[8], snapshot: object{3}, resourceDivergence: object{6}, reviewTemplates: array[11], endings: array[9], formatMaps: object{5}）、data/DialogueData.json（act1: object{10}, act2: object{5}, act3: object{4}, act4: object{7}, act5: object{15}, act6: object{6}）
<!-- AUTO-INVENTORY:END -->
