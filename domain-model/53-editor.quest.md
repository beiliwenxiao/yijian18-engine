# 任务、触发与教程编排编辑器（editor.quest）

> 层：编辑器层｜把 narrative 的编排定义做成可表单编辑的页面：任务向导、触发器与剧情编排、教程面板、状态事务与行为目录编辑

## 1. 领域定义

本上下文是「创作」侧：为编排中枢 narrative 生产 `quests`、`triggers`、`tutorials`、`commands`、`triggerCatalog` 五类定义。编辑器不做运行时解释——同一份定义保存后由 QuestRuntime 编译为任务图与触发器、由 TriggerSystem 执行，编辑器只保证「策划写下的是合法且可编译的定义」，并用目录（事件、动作、事实、目标类型）驱动下拉，做到所见即运行时所得。

**负责**

- 任务向导 [QuestWizardEditor.js](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L51-L60)：Quest v2 五区块表单（元信息/接取/步骤/奖励/后续），六类步骤（对话/教程/目标/动作/分支/事件编排）自由插拔；底部「编译预览」实时跑 [compileQuest](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L682-L694) 展示保存后将生成的任务图与触发器产物；对话/教程步骤支持就地内嵌编辑与 deep-link 跳转对话图编辑器。
- 任务步骤顺序 ⇄ 场景出生条件联动 [QuestSceneConditionSync.js](file:///d:/yijian18-engine/editor/QuestSceneConditionSync.js#L19-L34)：拖动步骤重排后，被步骤 mapTargets/gates 引用的场景对象 spawnWhen 可一键跟随新流程写回场景文件。
- 触发器编辑器 [TriggerEditor.js](file:///d:/yijian18-engine/editor/TriggerEditor.js#L13-L20)：when/if/do/once/cooldown/coordination/editorScope 全量编辑，三视图（剧情线总览 / Trigger 业务规则 / Tutorial 教学步骤）由 allowedTargets 按入口裁剪；[TriggerFlowAnalyzer.js](file:///d:/yijian18-engine/editor/TriggerFlowAnalyzer.js#L160-L182) 只读派生「开始事件 → 输出事件 → 下游 Trigger 连接状态」链路图。
- 剧情线总览与只读投影 [TriggerStorylinePanel.js](file:///d:/yijian18-engine/editor/TriggerStorylinePanel.js#L13-L22)、[TriggerProjectIndex.js](file:///d:/yijian18-engine/editor/TriggerProjectIndex.js#L9-L18)：以 Trigger 为唯一流程概念把触发器排成事件链卡片，支持从场景编辑器/轨迹面板反查定位。
- 教程详情编辑 [TutorialEditorPanel.js](file:///d:/yijian18-engine/editor/TutorialEditorPanel.js#L16-L26)：本定义与 steps[]（拖动排序）、signalRules/movementRule JSON、完成策略；全 Trigger 化——不再有 FlowGroup 归属，展示必须由触发器 `tutorial.command show` 显式调用。
- 状态事务编辑 [StateTransactionEditor.js](file:///d:/yijian18-engine/editor/StateTransactionEditor.js#L33-L40)：`commands[]`（state.transaction）的唯一可视化入口——事实的唯一定义处。
- 行为目录编辑 [BehaviorEditor.js](file:///d:/yijian18-engine/editor/BehaviorEditor.js#L25-L30)：`triggerCatalog.actions[]` 项目行为契约（action/operation 的 paramsSchema 与语义说明，不含可执行代码）。
- 执行轨迹调试 [TriggerTracePanel.js](file:///d:/yijian18-engine/editor/TriggerTracePanel.js#L13-L23)：只读接收运行时轨迹并标注良性跳过，提供事件探针。

**不负责**

- 定义的解释执行与存档投影：归 narrative、command.transaction、save。
- 场景文件（trigger 空间绑定、placement、spawnWhen 的画布编辑）与对话图的完整编辑：归 editor.scene 与 editor.dialogue；本上下文只对场景出生条件做定点改写、对对话节点做线性台词就地编辑。
- 工程文件的读写、事务提交与校验基础设施：归 editor.infra（CanonicalEditorSession/SchemaFieldEditor/事务客户端），本上下文全部编辑器共享同一会话提交。

**上游与下游**：上游是 narrative（编译器与目录即编辑期契约）、editor.infra（会话与事务）与 editor.scene（场景文档读写与定位）；下游是 narrative（定义被运行时消费）。行为编辑器同时被 editor.scene（scene-workflow 行为页签）与 editor.library（library-editor）的壳页挂载。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 任务向导 | Quest v2 的五区块表单编辑器；触发器/教程/对话在这里都是「任务的步骤」 | [QuestWizardEditor.js](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L51-L60) | `quests[]` |
| 步骤类型 | dialogue/tutorial/objective/action/choice/event 六类可插步骤；event 步骤编译为独立编排触发器、不占任务目标 | [STEP_TYPES](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L36-L43) | `quests[].steps[]` |
| 编译预览 | 保存前实时跑 compileQuest + 编译校验，展示任务图与触发器产物 | [_compilePreview](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L682-L694) | 只读 |
| 交互门（gates） | 步骤对场景对象的引用（场景+放置物+可选绑定），场景编辑器中显示任务门角标并参与出生条件联动 | [_gatesHtml](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L623-L662) | `steps[].gates` |
| 出生条件联动 | 步骤顺序 ⇄ 场景对象 spawnWhen 的期望门控推导（前序目标提交的事实）；只改不改错 | [computeConditionSyncPlan](file:///d:/yijian18-engine/editor/QuestSceneConditionSync.js#L130-L287) | 场景 JSON `spawnWhen` |
| 简单等值出生条件 | 可自动改写的 spawnWhen 形态 `{blackboardKey?:'storyState', path, equals:true}`；复合条件只提示不改写 | [isSimpleEqualityGate](file:///d:/yijian18-engine/editor/QuestSceneConditionSync.js#L37-L44) | 同上 |
| 孤儿三分 | 门控于任务事实却未被步骤引用的对象：ambient（环境豁免）/ result（产出型，relatedObjectIds 关联簇）/ broken（断链） | [QuestSceneConditionSync.js](file:///d:/yijian18-engine/editor/QuestSceneConditionSync.js#L239-L281) | `editor.taskRole`、`editor.relatedObjectIds` |
| 三视图 | TriggerEditor 的三个编辑目标：剧情线总览 / Trigger 业务规则 / Tutorial；壳页用 allowedTargets 裁剪入口 | [TRIGGER_EDITOR_TARGETS](file:///d:/yijian18-engine/editor/TriggerEditor.js#L43-L48) | — |
| 结构化参数 | 按动作/operation 的 paramsSchema 生成的表单控件，替代裸 JSON；未登记参数保留在高级 JSON | [_renderStructuredParams](file:///d:/yijian18-engine/editor/TriggerEditor.js#L1139-L1172) | `do[].params` |
| 步骤级 if | do 步骤的前置守卫（扁平条件表单；嵌套 and/or/not 降级为 JSON 编辑避免破坏结构） | [_renderStepIfEditor](file:///d:/yijian18-engine/editor/TriggerEditor.js#L1357-L1371) | `do[].if`、`branch[].when` |
| 链路派生图 | 由事件/动作 emits 声明推导「输出事件 → 下游 Trigger」连接状态（connected/ambiguous/unconnected），只读不保存 | [analyzeTriggerFlow](file:///d:/yijian18-engine/editor/TriggerFlowAnalyzer.js#L160-L182) | 只读 |
| 事件链总览 | 剧情线视图：按事件链阶段或场景把 Trigger 排成 when→if→do 卡片，tutorial 步骤高亮并可内联编排 | [TriggerStorylinePanel.js](file:///d:/yijian18-engine/editor/TriggerStorylinePanel.js#L13-L22) | 只读+内联 |
| 行为目录 | Trigger 可用 action/operation 的契约登记（paramsSchema、resultSemantics）；内置行为可被项目覆盖 | [BehaviorEditor.js](file:///d:/yijian18-engine/editor/BehaviorEditor.js#L146-L161) | `triggerCatalog.actions[]` |
| 状态事务 | state.transaction 命令定义：when 条件 + writes 写入 + inventory/travel/checkpoint；含高级字段时锁定表单只留 JSON | [StateTransactionEditor.js](file:///d:/yijian18-engine/editor/StateTransactionEditor.js#L21-L40) | `commands[]` |
| 执行轨迹 | 运行时 Trigger 触发/执行/跳过/失败记录（外部推入）；preconditionFailed→alreadyCommitted 标注为良性跳过 | [TriggerTracePanel.js](file:///d:/yijian18-engine/editor/TriggerTracePanel.js#L28-L35) | 只读 |
| 薄编辑适配器 | 面向共享会话的 QuestEditor：引用目录/引用校验/重命名改写，供程序化编辑与测试使用 | [QuestEditor.js](file:///d:/yijian18-engine/editor/QuestEditor.js#L41-L44) | `quests[]` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 任务定义草稿 | QuestWizardEditor.quests | id 稳定且唯一；保存前 validateQuestDefinition 与编译校验全过才提交；编译产物由运行时生成，编辑器不落盘 | [save](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L119-L146) |
| 步骤卡 | quest.steps[] | 拖动/上移下移/右键菜单只重排数组；type 切换保留 id 与 title、其余字段重建；objectiveType 联动身份字段候选 | [_updateStepField](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L1190-L1258) |
| 联动计划 | QuestSceneConditionSync 计划对象 | 只改不改错：仅重写被引用且已存在简单等值 spawnWhen 的对象；签名变化后忽略状态失效自动重展 | [conditionSyncPlanSignature](file:///d:/yijian18-engine/editor/QuestSceneConditionSync.js#L313-L324) |
| 触发器定义 | TriggerEditor.triggers | id 唯一且 validateTriggerDefinition 全过；保存删除 flowGroupId/sceneEventId 死字段；未登记的 when.type/action 保留原值不重置 | [save](file:///d:/yijian18-engine/editor/TriggerEditor.js#L228-L258) |
| do 步骤树 | trigger.do[]（含 branch 容器） | stepId 稳定且与数组下标解耦（拖动不改幂等身份）；unknown-but-allowed 字段在编辑往返中保留；同层才可拖动重排 | [_commitDetail](file:///d:/yijian18-engine/editor/TriggerEditor.js#L1941-L1942) |
| 教程定义 | TutorialEditorPanel 提交对象 | autoTrigger/autoAdvance 恒为 false（校验拒绝 true）；steps 非空且逐条有 text；signalRules/movementRule 为合法 JSON | [validate](file:///d:/yijian18-engine/editor/TutorialEditorPanel.js#L157-L175) |
| 状态事务定义 | StateTransactionEditor.commands | id 稳定唯一、commandType 必须为 `state.transaction`；表单模式仅覆盖 when/writes/inventory/travel/checkpoint，其余字段锁定为 JSON 模式 | [save](file:///d:/yijian18-engine/editor/StateTransactionEditor.js#L511-L526) |
| 行为条目 | BehaviorEditor 项目条目 | 只登记契约不写代码；删除仍被 Trigger 使用且无内置回退的行为被拒绝；改内置行为即创建项目覆盖 | [_deleteBehavior](file:///d:/yijian18-engine/editor/BehaviorEditor.js#L359-L375) |
| 触发器投影 | TriggerProjectIndex | 只读：trigger/tutorial 按 id 索引、场景绑定平铺投影、排序保持定义序；不持有执行或持久化 | [TriggerProjectIndex.js](file:///d:/yijian18-engine/editor/TriggerProjectIndex.js#L9-L18) |

## 4. 领域事件与命令

**发布的领域事件**：无。本上下文是纯编辑工具，不进入运行时事件总线；页面间协作用 URL 与 hash（deep-link），不用领域事件。

**消费的领域事件**

- 运行时执行轨迹：编辑器外部把轨迹条目经 [pushTrace](file:///d:/yijian18-engine/editor/TriggerTracePanel.js#L61-L78) 推入（运行时 SceneDiagnostics 桥接转发），面板只读展示，不写回工程文件。

**对外命令与入口方法**（全部落在 editor.infra 的事务通道上）

| 入口 | 方法 | 说明 |
|---|---|---|
| 各编辑器保存 | `save()` | 校验通过后 `canonicalSession.patch(...)` 写候选文档，再 `canonicalSession.save()` 按脏根路径经 [CanonicalEditorSession.save](file:///d:/yijian18-engine/editor/CanonicalEditorSession.js#L77-L82) 提交；底层由 [commitCanonicalChanges](file:///d:/yijian18-engine/editor/CanonicalTransactionClient.js#L28-L53) POST `/api/canonical-transaction` 原子写工程文件 |
| 出生条件写回场景 | `saveSceneDocument(sceneId, scene)` | quest-editor.html 注入的场景保存通道（与场景编辑器同一 canonical 命令），联动计划逐场景提交（[_applyConditionSync](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L831-L862)） |
| 跨页定位 | `selectById`、deep-link | storyline/tutorial 页按 hash 定位定义；对话步骤经 buildPageUrl 打开对话图编辑器并锚定对话 id（[QuestWizardEditor.js](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L984-L989)）；场景对象经 openScenePlacement 打开场景编辑器 |
| 校验入口 | `validateQuestDefinition`、`validateTriggerDefinition`、`TutorialEditorPanel.validate`、`BehaviorEditor` 删除检查 | 复用 narrative 的唯一校验器与目录，编辑器不维护第二份规则 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| narrative | 创作 | 生产 quests/triggers/tutorials/commands/triggerCatalog 定义；编辑期契约复用其单源目录与校验器（TriggerCatalog、ObjectiveTypeRegistry、FactCatalog、QuestRuntime、validateTriggerDefinition） |
| editor.infra | 共享内核 | 四个入口页共享同一 CanonicalEditorSession（候选文档、SchemaFieldEditor、undo/redo、脏根路径、事务提交）；保存链路全部经事务客户端 |
| editor.scene | 上游 / 下游 | 消费 canonical 场景文档（交互门下拉、绑定投影、联动计划），经场景保存通道写回 spawnWhen；scene-workflow 壳页挂载 BehaviorEditor；任务门角标由场景编辑器反查 gates 渲染 |
| editor.dialogue | 上游 / 下游 | 任务向导内嵌编辑对话节点的线性主链（speaker/text），分支/条件等完整编辑 deep-link 跳转对话图编辑器；两页同写 `dialogues[]`（内嵌改动随任务保存一并提交） |
| editor.library | 上游 / 下游 | library-editor.html 壳页挂载 BehaviorEditor（行为目录在两个壳页均可编辑，数据同源） |
| world.scene | 创作（间接） | 联动改写场景 JSON 的 spawnWhen，影响放置物出生时机；画布与对象编辑本身归 editor.scene |
| input.platform | 上游 | 剧情线总览复用 InputHints 清单做「按钮写法」帮助弹层（[TriggerStorylinePanel.js](file:///d:/yijian18-engine/editor/TriggerStorylinePanel.js#L24)） |

## 6. 数据契约

**定义（本上下文生产的工程分片，全部存于 game.project.json / project/*.json 分片）**

- `quests[]`：Quest v2——`id/title/description/category/scenes[]`、`accept{mode:auto/manual, when:{type:fact/questCompleted/event,...}}`（缺省 accept=由现有触发器接取）、`giver{npcId,dialogueId}`、`steps[]`（六类步骤 + `gates[]` 交互门 + `mapTargets`）、`rewards[]`（state 事实 / items 物品）、`next[]`。
- `triggers[]`：`{id,name,when{type,params},if,do[],once,cooldown,coordination{group,policy:broadcast/firstSuccess,priority},editorScope.sceneIds,enabled}`；do 元素为动作 `{stepId,action,params,if}` 或分支容器 `{stepId,branch:[{when,do,otherwise}]}`。
- `tutorials[]`：`{id,title,beginText,endText,category,scope.sceneIds,steps[],signalRules[],movementRule,completionPolicy:allSteps/signal/manual,pauseGame,canSkip,priority}`。
- `commands[]`：`{commandType:'state.transaction',id,name,transaction{when,writes,inventory,travel,checkpoint}}`；writes 支持 story/blackboard/city 目标与 `{$add:[{$get:...},delta]}` 增量表达式；variants/delayed/selector 等高级字段只能 JSON 编辑。
- `triggerCatalog.actions[]`：项目级动作契约 `{value,label,paramsSchema,operations[]}`，与引擎目录合并呈现。
- 编译产物（taskGraph + 触发器）不落盘：保存 quests 后由运行时编译，编辑器只有预览。

**运行时状态**：不拥有。轨迹面板展示的触发器运行态（firedOnce/ledger 等）归 narrative；编辑器只在调试弹层读取推送轨迹。

**创作文档（编辑器如何编辑与保存）**

| 入口页 | 挂载编辑器 | 保存目标 |
|---|---|---|
| [quest-editor.html](file:///d:/yijian18-engine/editor/quest-editor.html#L40-L61) | QuestWizardEditor（quests[] 的唯一编辑入口） | `quests[]`；内嵌教程/对话脏标记时连带 `tutorials[]`/`dialogues[]` |
| [storyline-editor.html](file:///d:/yijian18-engine/editor/storyline-editor.html#L40-L53) | TriggerEditor（target=storyline，可切 triggers） | `triggers[]`、`tutorials[]`、`dialogues[]`（保存时统一剥离 flowGroupId/sceneEventId） |
| [tutorial-editor.html](file:///d:/yijian18-engine/editor/tutorial-editor.html#L40-L53) | TriggerEditor（仅 tutorials 视图） | 同上 |
| [transaction-editor.html](file:///d:/yijian18-engine/editor/transaction-editor.html#L40-L46) | StateTransactionEditor（commands[] 的唯一可视化入口） | `commands[]` |
| scene-workflow / library-editor 的行为页签 | BehaviorEditor | `triggerCatalog.actions[]`（改名时连带改写 `triggers[]` 引用） |

保存链路统一为：表单改动 → `canonicalSession.patch`（候选文档 + 脏根路径）→ `save`（按脏根路径收窄提交范围）→ canonical 事务原子写盘；磁盘已提交但缓存/通知同步失败时结果标记 degraded 并明确提示，不静默（[TriggerEditor.save](file:///d:/yijian18-engine/editor/TriggerEditor.js#L273-L296)）。

## 7. 扩展点

**新增一种触发器动作的编辑支持**

1. 引擎级：在 [ActionDescriptorRegistry](file:///d:/yijian18-engine/src/systems/ActionDescriptorRegistry.js#L125) / [TriggerCatalog](file:///d:/yijian18-engine/src/systems/TriggerCatalog.js#L65) 登记描述符（paramsSchema、operations、emits、resultSemantics）——TriggerEditor 的动作下拉、结构化参数表单、链路派生图自动生效，零编辑器改动。
2. 项目级：在 `triggerCatalog.actions[]` 登记或覆盖——用 BehaviorEditor 表单（label/paramsSchema/operations）维护，无需改代码。
3. 需要专属可视化时（如 spawnPlacements 的放置目标选择、audio 试听、timer 间隔输入）在 [_renderDoItem](file:///d:/yijian18-engine/editor/TriggerEditor.js#L1209-L1292) / `_renderDetail` 加动作分支，并在 `_commitDetail` 对应读取函数里保留未知字段。

**新增一种任务目标类型的编辑支持**：在 [ObjectiveTypeRegistry](file:///d:/yijian18-engine/src/systems/quest/ObjectiveTypeRegistry.js#L45) 登记条目（matcherType、identityFields、progressBy）；目标候选来源由 `identityFields[0].source` 决定（libraryItems/commands/enemyRoles 已支持），新来源需在 [QuestWizardEditor._targetOptions](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L1433-L1449) 补一个分支。事件 payload 契约须先在 TriggerCatalog 或项目 triggerCatalog 登记，编辑器才有候选。

**新增一种任务步骤类型**：在 [STEP_TYPES](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L36-L43) 加一行，`_stepCard` 加类型分支，编译语义在 QuestRuntime.compileQuest 落地（编辑器预览自动跟随）。

**新增一类教程信号**：无需改编辑器——教程页的 signalRules/movementRule 以 JSON 编辑；发送方在信号成立处调 `tutorial.command notify`（教程只在槽内时消费信号）。

**新增场景关联数据源**：绑定投影统一走 [TriggerProjectIndex](file:///d:/yijian18-engine/editor/TriggerProjectIndex.js#L74-L96)，新绑定形态只需扩展其 `_indexBindings` 与场景编辑器的投影记录。

## 8. 不变式与红线

- 编辑器只写候选文档：一切改动经 canonicalSession.patch，保存是显式动作；校验不过即 rejected，不落半份定义。
- 目录单源：事件/动作/事实/目标类型候选全部来自运行时模块，编辑器不维护第二份目录——改目录即改编辑器行为。
- 全 Trigger 化：保存永远剥离 `flowGroupId`/`sceneEventId` 死字段；教程无自动触发与自动推进（validate 直接拒绝），展示必须由触发器 `tutorial.command show` 显式编排。
- 定义漂移只影响对应触发器：stepId 与 coordination 身份在编辑往返中稳定保留；未登记的 when.type/action 以「自定义：」项回填下拉，不静默重置。
- 联动只改不改错：出生条件联动仅重写简单等值 spawnWhen；复合条件、无出生条件的逻辑锚点、未被引用对象永不自动改写，断链只提示。
- 行为目录只登记契约：JSON 中不允许出现脚本或函数；新增行为必须另行注册运行时执行器（编辑器固定警示）。
- 调试只读：轨迹面板不写工程文件；良性结果码（preconditionFailed→alreadyCommitted）不刷红，与运行时「良性跳过」口径一致。
- 降级必须可见：磁盘提交成功但缓存/通知同步失败时，保存结果标记 degraded 并提示，禁止当作完全成功。

## 9. 相关规格与规则文档

- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md) 第 3.6 节「编辑器设计」：任务向导五区块、scenes 归属、目录驱动下拉的原始裁定；TriggerEditor 保留用于非任务编排。
- [08-tutorials.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/08-tutorials.md)（军需体系模块 8）：教程阶梯=触发器链+tutorials.json 的分工、四条引擎硬约束（显式 showTutorial、单槽位、只吃 committed 事件）——教程编辑器的字段语义与完成策略均由此约束。
- [41-narrative.md](file:///d:/yijian18-engine/domain-model/41-narrative.md)（领域文档）：被创作方，其数据契约与扩展点是本上下文所有下拉候选与校验的来源。

<!-- AUTO-INVENTORY:START -->
### 模块清单（16 个，7,703 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BehaviorEditor.js](file:///D:/yijian18-engine/editor/BehaviorEditor.js) | 580 | BehaviorEditor | init, refresh, invalidateUsageIndex, save | 项目行为目录编辑器 |
| [quest-editor.html](file:///D:/yijian18-engine/editor/quest-editor.html) | — |  |  | 网页入口页面 |
| [QuestEditor.js](file:///D:/yijian18-engine/editor/QuestEditor.js) | 242 | QuestEditor | model, fields, sourceUri, canUndo, canRedo, list, select, definition … | QuestDefinition 的薄编辑适配器 |
| [QuestSceneConditionSync.js](file:///D:/yijian18-engine/editor/QuestSceneConditionSync.js) | 334 |  |  | QuestSceneConditionSync - 任务步骤顺序 ⇄ 场景出生条件（spawnWhen）联动 |
| [QuestWizardEditor.js](file:///D:/yijian18-engine/editor/QuestWizardEditor.js) | 1591 | QuestWizardEditor | init, save | QuestWizardEditor - 任务中心制任务向导（编辑 project.quests[]，Quest v2 Schema） |
| [StateTransactionEditor.js](file:///D:/yijian18-engine/editor/StateTransactionEditor.js) | 621 | StateTransactionEditor | init, save | 表单可编辑的字段；出现其它字段（variants/delayed/selector 等高级语义）时锁定表单、仅 JSON 模式 |
| [storyline-editor.html](file:///D:/yijian18-engine/editor/storyline-editor.html) | — |  |  | 网页入口页面 |
| [transaction-editor.html](file:///D:/yijian18-engine/editor/transaction-editor.html) | — |  |  | 网页入口页面 |
| [TriggerEditor.js](file:///D:/yijian18-engine/editor/TriggerEditor.js) | 2174 | TriggerEditor | init, save, getTriggers, getTriggerById, selectById, refresh, refreshSceneList | TriggerEditor - 事件（触发器）编辑器 |
| [TriggerFlowAnalyzer.js](file:///D:/yijian18-engine/editor/TriggerFlowAnalyzer.js) | 189 |  |  |  |
| [TriggerInteractionPanel.js](file:///D:/yijian18-engine/editor/TriggerInteractionPanel.js) | 428 | TriggerInteractionPanel | render, injectStyles | TriggerInteractionPanel - 交互注册表视图（TriggerEditor 的「交互」页签） |
| [TriggerProjectIndex.js](file:///D:/yijian18-engine/editor/TriggerProjectIndex.js) | 114 | TriggerProjectIndex | getTrigger, getTutorial, compareTriggers, getBindingsForTrigger, getSceneProjection | TriggerProjectIndex - 纯 Trigger 视角的只读编辑器投影 |
| [TriggerStorylinePanel.js](file:///D:/yijian18-engine/editor/TriggerStorylinePanel.js) | 810 | TriggerStorylinePanel | render, revealTrigger, openButtonHelp, injectStyles | TriggerStorylinePanel - 剧情线总览（Trigger 链视图） |
| [TriggerTracePanel.js](file:///D:/yijian18-engine/editor/TriggerTracePanel.js) | 300 | TriggerTracePanel | pushTrace, pushTraces, clear, latestResultByTrigger, toggle, show, hide | TriggerTracePanel - Trigger 执行轨迹面板 |
| [tutorial-editor.html](file:///D:/yijian18-engine/editor/tutorial-editor.html) | — |  |  | 网页入口页面 |
| [TutorialEditorPanel.js](file:///D:/yijian18-engine/editor/TutorialEditorPanel.js) | 320 | TutorialEditorPanel | render, commit, create, validate | Tutorial 详情编辑器；只管理本定义与 steps[]（全 Trigger 化，不再有 FlowGroup 归属） |

### 代码依赖（按 import 计数）

- 上游：「任务、触发、教程与对话」(11)、「编辑器基础设施」(2)、「输入与平台适配」(1)
- 下游：「编辑器基础设施」(3)、「场景编辑器」(1)
<!-- AUTO-INVENTORY:END -->
