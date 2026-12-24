# 命令、事务与事件总线（command.transaction）

> 层：引擎平台层｜写操作的单向通道：意图经命令网关成为权威命令，由本地权威完成幂等执行、状态版本与账本封账，再提交后通知并更新只读投影；另含事件账本与战斗服务的 JSON-RPC 边界

## 1. 领域定义

把「谁想改状态」与「谁来改状态」分开。调用方只提交一份可序列化的意图；权威端按固定顺序完成幂等检查、随机数事务、状态版本预留、处理器执行、账本封账、提交后通知和投影更新。一次写入要么完整提交并留下可重放的结果，要么被拒绝且不留副作用。

**负责**

- 命令契约：ClientIntent、AuthoritativeCommand、CommandResult、CommittedEvent、ApplicationEvent、Projection 六种结构的字段校验。
- 命令入口：CommandGateway 是构造权威命令的唯一入口。
- 本地权威执行：LocalAuthorityAdapter 负责操作幂等、同一状态的串行提交、随机数事务、状态版本校验与提交后分派。
- 确定性来源与记录：三种时钟、种子随机源、操作账本、状态版本库、只读投影、提交后通知总线、全局事件账本。除总线外，它们都提供快照、校验与恢复。
- 标准动作：ActionDescriptorRegistry 登记动作描述符，CommandAdapter 把动作转成意图，DomainCommandService 与 CanonicalStateTransactionService 是两个通用处理器。
- 外部服务契约：战斗服务的 JSON-RPC 2.0 客户端、请求去重与本地模拟实现。

**不负责**

- 业务规则。状态如何修改由各玩法上下文注入到处理器里的服务决定，例如 `state.transaction` 写入的黑板与背包；任务命令由「任务、触发、教程与对话」的处理器完成。
- 对象的创建与处理器的登记。这由「场景运行时」的 GameSceneRuntime 与各场景完成。
- 事件的业务消费。提交后事件的订阅者属于其它上下文，例如「任务、触发、教程与对话」的 SceneApplicationEventBridge。
- 存档的组织。把各 store 的快照汇总成存档中的权威段，由「存档与快照」的 AuthoritySnapshotService 完成。
- 真实网络传输。RemoteAuthorityAdapter 与 WebSocketJsonRpcTransport 只是调用即抛错的接口占位。

**上游与下游**

- 上游：「引擎内核与注册表」提供 DefinitionRepository、RNG、规范模型版本，以及 CanonicalSnapshot 中的深拷贝与冻结工具；「编辑器基础设施」提供内容校验器；「存档与快照」的 AuthoritySnapshotService 被本地权威适配器用来读写权威快照。
- 下游：「场景运行时」「任务、触发、教程与对话」「三国张角剧情场景流程」「引擎内核与注册表」「存档与快照」，以及所有经命令网关提交意图的玩法上下文。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 意图（ClientIntent） | 调用方提交的请求，字段为 `intentType`、`actorRef`、`payload`，可选 `operationId`、`expectedStateRevision`。出现任何其它 revision 字段即校验失败 | [CommandContracts.js](file:///d:/yijian18-engine/src/core/command/CommandContracts.js#L98-L111) | 运行时对象 |
| 权威命令（AuthoritativeCommand） | 网关由意图生成的命令，必填 `commandType`、`operationId`、`actorId`、`definitionRevision`、`payload`，可选 `sessionId`、`clientSequence`、`expectedStateRevision`。处理器收到的是它 | [CommandContracts.js](file:///d:/yijian18-engine/src/core/command/CommandContracts.js#L112-L127) | 运行时对象 |
| 命令结果（CommandResult） | 统一的返回结构：`ok`、`status`、`committed`、`code`、`stateId`、`stateRevision`、`eventFrom`、`eventTo`、`value`、`error` | [CommandContracts.js](file:///d:/yijian18-engine/src/core/command/CommandContracts.js#L128-L144) | 运行时对象 |
| 操作（operation） | 一次命令执行的身份，由 `operationId` 标识。同一操作重发得到同一结果；同一 `operationId` 配不同指纹被拒绝。指纹是命令去掉 `operationId`、`clientSequence`、`requestId`、`expectedStateRevision` 之后的稳定 JSON 文本 | [OperationLedger.js](file:///d:/yijian18-engine/src/core/command/OperationLedger.js#L31-L96) | 存档的 `operationLedger` 段 |
| 操作账本（OperationLedger） | 以 `operationId` 为键的幂等状态机，状态为 claim、in-flight、committed、failed。它回答「这条命令执行过没有」，与事件账本不同 | [OperationLedger.js](file:///d:/yijian18-engine/src/core/command/OperationLedger.js#L57-L216) | 存档的 `operationLedger` 段 |
| 状态与状态版本 | 处理器用稳定的 `stateId` 声明它修改哪一份状态；每次提交使该状态的版本加一 | [StateRevisionStore.js](file:///d:/yijian18-engine/src/core/command/StateRevisionStore.js#L16-L68) | 存档的 `stateRevisions` 段 |
| 准备（prepare）与提交（commit） | 准备只预留下一个版本号，不修改状态；处理器调用 `context.commitStateRevision` 才算提交 | [_createContext](file:///d:/yijian18-engine/src/core/command/LocalAuthorityAdapter.js#L156-L172) | 运行时对象 |
| 已提交事件（CommittedEvent） | 提交后产生的不可变事实，带 `eventId`、`eventSequence`、`logicalTime`、`stateId`、`stateRevision`、`type`、`payload`，是投影 reducer 的输入 | [CommandContracts.js](file:///d:/yijian18-engine/src/core/command/CommandContracts.js#L85-L95) | 事件账本 |
| 应用事件（ApplicationEvent） | 与已提交事件同批发布、共用序号的事件，供场景内容订阅 | [PostCommitNotificationBus.js](file:///d:/yijian18-engine/src/core/command/PostCommitNotificationBus.js#L82-L103) | 事件账本 |
| 提交后通知（PostCommitNotificationBus） | 给事件分配全局序号并写入事件账本，等权威端封账后再分派给监听器 | [PostCommitNotificationBus.js](file:///d:/yijian18-engine/src/core/command/PostCommitNotificationBus.js#L105-L165) | 存档的 `lastEventSequence` |
| 事件账本（EventJournal） | 全局事件的记录本，保存事件本身、触发器步骤的执行记录和每个消费者的回执。它回答「这个事件被谁处理到了哪一步」 | [EventJournal.js](file:///d:/yijian18-engine/src/core/events/EventJournal.js#L60-L491) | 存档的 `serviceStates.eventJournal` |
| 消费者回执 | 某个消费者处理某个事件的进度，状态为 pending、running、succeeded、failed、skipped | [EventJournal.js](file:///d:/yijian18-engine/src/core/events/EventJournal.js#L132-L191) | 事件账本 |
| 投影（Projection） | 由已提交事件经 reducer 推导出的只读查询结果，字段为 `projectionType`、`projectionId`、`stateRevision`、`projectionRevision`、`lastEventSequence`、`value`。投影不等于状态，不能反向写入状态 | [ProjectionStore.js](file:///d:/yijian18-engine/src/core/command/ProjectionStore.js#L60-L106) | 投影快照 |
| 权威时钟 | 逻辑时钟取非负整数，每条提交成功的命令使其加一；单调时钟以毫秒为单位，由 `GameSceneRuntime` 在去重后的 `SYSTEMS` 帧按 `deltaTime` 推进，供账本 TTL 与触发器冷却计时，并随权威快照持久化/恢复；墙钟可设置或推进。三者都由外部推进，不读取平台时间 | [AuthorityClocks.js](file:///d:/yijian18-engine/src/core/command/AuthorityClocks.js#L18-L49)、[GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L471-L488) | 存档的 `logicalClock`、`monotonicClock` |
| 权威随机 | 由种子、流名、子流名和计数器确定的随机源。每条命令开启一个事务，命令提交时才写回计数器 | [AuthorityRng.js](file:///d:/yijian18-engine/src/core/command/AuthorityRng.js#L31-L99) | 存档的 `rngState` |
| 标准动作描述符 | 触发器可用的一种动作的纯数据说明：命令类型、参数与结果的结构、引用的定义类别、副作用类别、检查点策略 | [ActionDescriptorRegistry.js](file:///d:/yijian18-engine/src/systems/ActionDescriptorRegistry.js#L125-L166) | 代码常量 |
| 权威端口（AuthorityPort） | 只有 `execute(command)` 一个方法的接口，本地权威与未来的远端权威都实现它 | [AuthorityPort.js](file:///d:/yijian18-engine/src/core/command/AuthorityPort.js#L13-L34) | 运行时对象 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 权威执行 | LocalAuthorityAdapter | 每个 `commandType` 只有一个处理器；同一 `stateId` 的命令串行执行；每条命令先在操作账本登记；已提交且修改状态的命令必须声明 `stateId` 并提交预留的版本；通知只在封账后分派 | [LocalAuthorityAdapter.js](file:///d:/yijian18-engine/src/core/command/LocalAuthorityAdapter.js#L113-L356) |
| 操作账本 | OperationLedger | 一个 `operationId` 只对应一个指纹；进入终态后重放返回同一结果；恢复快照时仍在进行的操作一律改记为失败 | [OperationLedger.js](file:///d:/yijian18-engine/src/core/command/OperationLedger.js#L67-L96)、[restore](file:///d:/yijian18-engine/src/core/command/OperationLedger.js#L184-L213) |
| 状态版本 | StateRevisionStore | 每个 `stateId` 同时最多只有一个预留；提交只接受持有预留令牌、且当前版本未变的一方 | [StateRevisionStore.js](file:///d:/yijian18-engine/src/core/command/StateRevisionStore.js#L30-L68) |
| 提交后通知 | PostCommitNotificationBus | 只有已提交的结果才能准备通知；一批事件共享同一逻辑时间，序号连续递增；监听器按订阅顺序逐个等待，抛错只记入降级信息 | [PostCommitNotificationBus.js](file:///d:/yijian18-engine/src/core/command/PostCommitNotificationBus.js#L82-L165) |
| 只读投影 | ProjectionStore | 事件序号必须恰好是上一个序号加一；重复事件按 `eventId` 去重；缺少 reducer 或序号断裂时置为过期并请求恢复 | [ProjectionStore.js](file:///d:/yijian18-engine/src/core/command/ProjectionStore.js#L60-L127) |
| 事件账本 | EventJournal | 同一 `eventId` 不得对应不同内容；执行记录与回执只能从 running 进入终态，重复完成要求结果一致；恢复时 running 的执行记录改记为失败，running 的回执退回 pending | [EventJournal.js](file:///d:/yijian18-engine/src/core/events/EventJournal.js#L236-L286)、[restore](file:///d:/yijian18-engine/src/core/events/EventJournal.js#L425-L450) |
| 确定性随机 | AuthorityRng | 提交时该子流的计数器必须仍等于事务开始时的值；快照的种子必须与当前实例一致 | [AuthorityRng.js](file:///d:/yijian18-engine/src/core/command/AuthorityRng.js#L85-L120) |
| 动作描述符 | ActionDescriptorRegistry | 描述符是纯数据，不得含可执行字段或函数；`id` 唯一；构造完成后整体冻结 | [ActionDescriptorRegistry.js](file:///d:/yijian18-engine/src/systems/ActionDescriptorRegistry.js#L69-L94) |
| 外部请求去重 | IdempotencyStore | 同一 `requestId` 只对应一份请求内容，内容不同时判为冲突 | [IdempotencyStore.js](file:///d:/yijian18-engine/src/integration/IdempotencyStore.js#L37-L58) |

## 4. 领域事件与命令

本上下文的模块自己不订阅任何事件；事件由其它上下文的订阅者消费。

**发布的领域事件**

| 事件类型 | 发布者 | payload | 说明 |
|---|---|---|---|
| `state.transaction.committed` | CanonicalStateTransactionService | `definitionId`、`inventory`、`travel`、`state` | 已提交事件 |
| `state.transaction` | CanonicalStateTransactionService | 同上 | 应用事件，表示一条事务定义已经生效 |
| `item.gained` | CanonicalStateTransactionService | `source`、`sourceDefinitionId`、`definitionId`、`itemId`、`quantity`、`item` | 应用事件；事务新增物品时每种物品一条，`gainIndex` 是序号 |
| `scenario.command.committed` 等六种 | DomainCommandService | `commandType`、`value` | 已提交事件；示例工程把该处理器登记在 scenario、battle、rescue、construction、vehicle、ending 六种 `*.command` 上 |
| `scenario.command` 等六种 | DomainCommandService | `commandType`、`value` | 应用事件，与上一行成对发布 |

- `gathering.completed` 的类型字符串出现在示例模块 SanguoSceneCommandFlow 中，但发布者是「任务、触发、教程与对话」的 SceneApplicationEventService：示例模块调用 `scene.publishApplicationEvent` 提交 `scene.applicationEvent` 意图，由该处理器生成应用事件。

**消费的领域事件**

无。

**对外命令与入口方法**

| 入口 | 方法 | 说明 |
|---|---|---|
| 提交意图 | CommandGateway 的 `execute(intent, options)` | 所有调用方的唯一入口；`options` 可指定 `actorId`、`sessionId`、`clientSequence`、`expectedStateRevision`，并可断言 `definitionRevision` |
| 登记与执行 | LocalAuthorityAdapter 的 `registerHandler`、`execute`、`captureSnapshot`、`restoreSnapshot` | 处理器可以是函数，或带 `execute` 方法的对象；对象可声明 `stateId` 或 `resolveStateId` |
| 通知总线 | PostCommitNotificationBus 的 `subscribe`、`prepareAfterCommit`、`dispatchPrepared`、`publishAfterCommit`、`waitForIdle` | `publishAfterCommit` 是准备与分派的合并写法 |
| 投影 | ProjectionStore 的 `registerReducer`、`seed`、`get`、`list`、`apply`、`observeApplication`、`snapshot`、`recover` | reducer 按事件的 `stateType` 登记，入参依次为当前值、事件、当前投影 |
| 事件账本 | EventJournal 的 `create`、`recordCommitted`、`beginConsumer`、`completeConsumer`、`interruptConsumer`、`getConsumerBacklog`、`beginExecution`、`completeExecution`、`snapshot`、`restore` | 消费者与触发器用它记录处理进度 |
| 标准动作 | CommandAdapter 的 `execute(action, context)` | `action` 是动作 id 字符串，或 `{action, params}` 对象 |
| 战斗服务 | BattleClient 的 `createBattle`、`intervene`、`reportBattleResult` | 每个方法对应一个 JSON-RPC 方法 |

### 一条命令的执行顺序

命令有三种发出方式。UI 与场景代码直接调用 `commandGateway.execute`，例如 [publishApplicationEvent](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L155-L174)。触发器的动作走标准动作：TriggerSystem 按动作名查描述符，交给 [CommandAdapter.execute](file:///d:/yijian18-engine/src/systems/CommandAdapter.js#L68-L114)，由适配器校验参数、解析定义引用、生成意图并调用网关。处理器通过 `registerCommandHandler` 登记，之后按下面的顺序执行。

1. 网关深拷贝并校验意图，检查 `payload.definitionRefs` 指向的定义存在，读取当前定义版本。
2. 网关确定 `operationId`：意图自带的优先，否则生成 `operation:${session}:${actorId}:${序号}`；再补上递增的 `clientSequence`，组装并冻结权威命令。
3. 权威端校验命令并计算操作指纹，向操作账本认领 `operationId`。指纹不同则拒绝（`operationConflict`）；同一操作仍在执行则等待并返回同一个结果；已有终态则直接重放结果。
4. 权威端按 `commandType` 找处理器，找不到则拒绝（`unknownCommand`）。处理器声明的 `stateId` 决定串行范围：同一状态的前一条命令完成提交校验之前，本条命令等待。
5. 权威端开启随机数事务，并向状态版本库准备下一个版本。命令带的 `expectedStateRevision` 与当前版本不符时拒绝（`stateRevisionConflict`）。
6. 处理器执行：修改由注入的服务持有的状态，调用 `context.commitStateRevision` 提交版本，返回 `result`、`committedEvents`、`applicationEvents`。
7. 权威端校验结果：必须符合 CommandResult，`operationId` 一致，未提交的结果不能带事件，已提交结果的 `stateId` 与 `stateRevision` 必须等于预留值。随机数事务随之提交或回滚。
8. 通知总线为这批事件分配连续的全局序号和同一逻辑时间，并把事件写入事件账本。结果补上 `eventFrom` 与 `eventTo`。
9. 操作账本把本操作标为 committed 或 failed。此后同一 `operationId` 再来，只会重放这次的结果。
10. 通知总线按先进先出分派，逐个事件、按订阅顺序逐个监听器地等待；顶层命令在分派完成后才返回。注入了 ProjectionStore 时，已提交事件交给 `apply` 更新投影，应用事件交给 `observeApplication` 只推进序号。

### 失败与重试时的幂等保证

- 处理器抛错：返回 `handlerFailed` 的拒绝结果，操作记为 failed，随机数事务回滚，预留的版本释放。已经写入的业务状态由处理器自己恢复，例如 CanonicalStateTransactionService 出错时还原背包与黑板。
- 处理器违反协议，例如结果不合约、版本不匹配、未提交却带事件：操作记为 failed，并把错误抛给调用方。
- 读档恢复：操作账本把快照中仍在进行的操作改记为失败（`operationInterrupted`）；事件账本把进行中的执行记录改记为失败，把进行中的消费者回执退回 pending，订阅者据此续传。
- 重复提交：调用方带同一个 `operationId` 重发即可，账本返回上次的结果；并发重发等待同一个结果。
- 监听器重入：监听器里再次提交的命令不等分派完成就返回，避免监听器等待排在它后面的批次。
- 外部请求：LocalMockTransport 用 IdempotencyStore 按 `requestId` 与请求内容去重，同一 `requestId` 配不同内容返回错误码 `-32009`。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 场景运行时 `scene.runtime` | 宿主 | GameSceneRuntime 创建本上下文的全套对象，并通过 `registerCommandHandler` 登记处理器：[GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L114-L304) |
| 存档与快照 `save` | 上游 / 下游 | 存档的 AuthoritySnapshotService 汇总本上下文各 store 的快照，并在有进行中的操作或事件时拒绝捕获；本上下文的各 store 只提供 `snapshot`、`validate`、`restore`，不关心存档如何组织 |
| 引擎内核与注册表 `engine.kernel` | 上游 / 下游 | 上游：DefinitionRepository 提供定义引用检查与定义版本，RNG 与规范模型版本供本地战斗模拟使用。下游：GameLoader 创建标准动作注册表与 CommandAdapter，并按 `integration.battle.resultSource` 创建战斗客户端 |
| 编辑器基础设施 `editor.infra` | 上游 / 下游 | LocalMockTransport 用它的内容校验器检查军队与战果是否符合规范模型 |
| 任务、触发、教程与对话 `narrative` | 上游 / 下游 | 上游：示例模块继承它的 SceneFlowCoordinator。下游：TriggerSystem 经 CommandAdapter 发起标准动作，场景登记 `quest.command` 等处理器；SceneApplicationEventBridge 订阅应用事件 |
| 三国张角剧情场景流程 `game.story` | 上游 / 下游 | DataDrivenPrologueScene 登记处理器并构造两个通用处理器，BaseGameSceneBehaviors 登记 `scene.applicationEvent` 的处理器。游戏侧的命令路由与场景命令协调模块（SanguoDomainCommandFacade、SanguoSceneCommandFlow）也归该上下文 |
| 物品、背包与掉落 `items`，军团与大地图战争 `war.army`，大地图与行军 `world.map` 等 | 事务通道 | 它们经命令网关提交意图（如 `item.pickup`、`item.use`、`unit.order`），或把处理器登记到权威端口（如 `item.repair`、`world.route.preview`） |
| 战斗与技能 `combat` | 防腐层 | BattleSystem 只面对 BattleClient 的三个方法，不接触 JSON-RPC 报文；未配置客户端时返回 `battleClientMissing` |
| 使用命令契约的各上下文 | 共享内核 | CommandContracts 定义的六种结构是调用方、处理器、存档与订阅者共同遵守的数据约定，例如 TriggerSystem 会再次断言 CommandResult |

## 6. 数据契约

- 定义：本上下文没有规范模型，也没有专属的工程数据。下面三项与它直接相关，但归属其它上下文。
  - 标准动作描述符是代码常量 [STANDARD_ACTION_DESCRIPTORS](file:///d:/yijian18-engine/src/systems/ActionDescriptorRegistry.js#L145-L166)，共 13 条。字段为 `id`、`commandType`、`adapterId`（固定为 `command`）、`sideEffect`、`requiresOperationId`、`checkpointPolicy`、`allowedReentryPolicies`、`paramsSchema`、`resultSchema`、`referenceFields`，可选 `emits`。TriggerCatalog 把它们映射为触发器动作目录的条目。
  - `commands` 分片里的 state.transaction 定义归「任务、触发、教程与对话」，由 CanonicalStateTransactionService 解释。条目含 `commandType` 与 `transaction`；`transaction` 含 `when`（前置条件）与 `writes`（每项有 `target`、`path`、`value`），可选 `selector` 与 `variants`、`inventory`、`checkpoint`、`travel`、`delayed`；条目还可带 `variantDefinitions`。
  - 工程文件的 `integration.battle.resultSource` 归「引擎内核与注册表」，示例工程取 `localMock`。
- 运行时状态：各 store 的快照由 AuthoritySnapshotService 汇总为存档的权威段，结构见 [capture](file:///d:/yijian18-engine/src/core/command/AuthoritySnapshotService.js#L50-L88)。
  - `stateRevisions`：状态 id 到版本号的映射。
  - `logicalClock`：非负整数。
  - `rngState`：`{seed, streams}`，`streams` 下按流名、子流名保存 `counter`。
  - `operationLedger`：`{version: 1, entries}`，每项含 `operationId`、`fingerprint`、`status`、`createdAt`、`updatedAt`，终态时带 `result`。
  - `lastEventSequence`：非负整数。
  - `serviceStates.eventJournal`：`{schemaVersion: 2, runId, nextSequence, events}`；每个事件含 `eventId`、`type`、`kind`、`source`、`actorRef`、`sceneId`、`payload`、`payloadFingerprint`、`logicalTime`、`persistent`、`status`、`executions`、`consumerReceipts`，提交产生的事件另带 `commitMetadata`。
- 创作文档：没有。本上下文没有对应的编辑器。

## 7. 扩展点

**新增一种标准动作（命令类型）**

1. 在 STANDARD_ACTION_DESCRIPTORS 中增加一条描述符，或在创建注册表时调用 `createStandardActionDescriptorRegistry(extraDescriptors)` 追加。描述符必须通过 [assertDescriptor](file:///d:/yijian18-engine/src/systems/ActionDescriptorRegistry.js#L69-L82) 的检查：不含可执行内容，有 `paramsSchema` 与 `resultSchema`，`sideEffect`、`checkpointPolicy`、重入策略只取规定的枚举值。
2. 写处理器：实现 `execute(command, context)`，返回 `{result, committedEvents, applicationEvents}`。修改状态的处理器要声明 `stateId`，成功时调用 `context.commitStateRevision(context.preparedStateRevision)`。现成的写法有两种：DomainCommandService 把命令转交给注入的端口；CanonicalStateTransactionService 按定义解释事务。
3. 登记处理器：在场景装配处调用 `sceneRuntime.registerCommandHandler(commandType, handler)`，示例见 [DataDrivenPrologueScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1613-L1659)。同一命令类型重复登记会抛错。
4. 供触发器使用：在触发器的 `do` 步骤里写动作 id 与参数。TriggerSystem 会查到描述符并经 CommandAdapter 提交，参数按 `paramsSchema` 校验，引用的定义按 `referenceFields` 检查。
5. 只给示例工程已有的命令类型增加一个操作时，不需要新增描述符：在 [SanguoDomainCommandFacade](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L25-L154) 的路由表加一行 `[commandType, operation, handler]`，触发器参数里写同名 `operation` 即可。

**游戏侧接线（归「三国张角剧情场景流程」上下文）**

- SanguoDomainCommandFacade 是 DomainCommandService 的端口实现。它把 `commandType` 与 `payload.operation` 拼成路由键，转调场景上各协调器的方法；未命中时返回 `unknownCanonicalOperation`。
- SanguoSceneCommandCoordinator（文件 SanguoSceneCommandFlow）继承 SceneFlowCoordinator，处理采集结算、采集熟练度、普攻意图和不可逆选择等场景命令。它与本上下文唯一的交集是采集完成后发布 `gathering.completed` 应用事件。

**新增投影或事件订阅者**

- 投影：调用 `projectionStore.registerReducer(stateType, reducer, {projectionType})`，reducer 返回新的 `value`；读档后用 `recover(snapshot)` 恢复。
- 订阅事件：调用 `notificationBus.subscribe(listener)`，监听器收到 `{kind, value}`，`value` 是事件本体。监听器抛错不影响其它监听器，只记入降级信息。

**替换战斗结果来源**

工程文件的 `integration.battle.resultSource` 取 `external` 并在装配时提供 `battleTransport`，GameLoader 就用它构造 BattleClient；transport 只需实现 `request(request)`。

## 8. 不变式与红线

- 所有写操作只经由 CommandGateway 进入，它是构造权威命令的唯一入口；权威端只接受 AuthorityPort 的 `execute`。
- 意图、命令、结果、事件与投影只能包含可序列化的 JSON 值，不得有循环引用、非有限数值或函数。
- revision 各归其位：ClientIntent 只能带 `expectedStateRevision`；AuthoritativeCommand 不能带 `stateRevision`、`eventSequence` 等字段；违反即校验失败。
- 业务代码不读取平台全局时间；处理器需要的随机数从事务型的 `context.rng` 取得。通知总线必须使用权威端注入的同一个逻辑时钟，否则构造失败。
- 通知只在提交后分派：未提交的结果不能带事件，总线也拒绝为未提交的结果准备通知。
- 已提交且修改状态的处理器必须声明稳定的 `stateId`，并提交预留的版本号，否则权威端抛错。
- 提交锁只覆盖到版本校验完成。事件消费阶段不得持有同一状态的锁，否则监听器重入提交命令时会死锁。
- 投影是只读的，只由事件驱动更新；事件序号必须连续，出现断裂即置为过期并请求恢复。
- 描述符是纯数据，登记后整体冻结；一个命令类型只能有一个处理器。
- 捕获权威快照时不得有进行中的操作、仍在执行的事件或尚未完成的分派，否则拒绝捕获。
- 操作账本默认最多 2048 条，终态条目在 24 小时后于下一次认领时清理；事件账本默认最多 2048 条，只清理非持久且不在 running 或 pending 状态的事件。

## 9. 相关规格与规则文档

- [battle-ending-controller/spec.md](file:///d:/yijian18-engine/.trae/specs/battle-ending-controller/spec.md)：第 7.2 节列出本上下文已有的能力（权威端口、本地权威、契约、传输）；第 7.5 节是现在就要遵守的约束（统一入口、禁用平台时间与随机数、事件只在提交后发）；第 8 节规定新增命令的接法。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：第 2.1 节说明 CanonicalStateTransactionService 与提交后通知到场景消费桥的链路；第 2.2 节给出 `commands` 等定义的注入点；第 3.4 节说明事实目录从 state.transaction 定义派生。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第一章描述存档权威段的组成与恢复顺序；第 6.5 节说明事件账本与时钟节点在读档时是权威源。
- [01-production-forging.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/01-production-forging.md)：第 6.1 节列出挂在 `scenario.command` 命名空间下的新增命令清单，是扩展点第 5 步的实例。
- [03-army-squads.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/03-army-squads.md)：第 7.1 节说明军团命令如何经场景命令服务与 SanguoDomainCommandFacade 落到领域处理。

<!-- AUTO-INVENTORY:START -->
### 模块清单（23 个，3,726 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AuthorityClocks.js](file:///d:/yijian18-engine/src/core/command/AuthorityClocks.js) | 59 | LogicalClock, MonotonicClock, WallClock, AuthorityClocks | now, tick, snapshot, validate, restore, advance, set | 三种时间语义显式注入；业务代码不读取平台全局时间 |
| [AuthorityPort.js](file:///d:/yijian18-engine/src/core/command/AuthorityPort.js) | 37 | AuthorityPort, RemoteAuthorityAdapter<AuthorityPort> | execute, dispose | 所有本地与未来远端 authority adapter 必须实现的唯一命令执行端口 |
| [AuthorityRng.js](file:///d:/yijian18-engine/src/core/command/AuthorityRng.js) | 135 | AuthorityRngTransaction, AuthorityRng | next, int, float, chance, commit, rollback, begin, snapshot … | seed + stream/substream + counter 的事务型确定性随机源 |
| [CommandContracts.js](file:///d:/yijian18-engine/src/core/command/CommandContracts.js) | 216 | CommandContractError<Error> | ClientIntent, AuthoritativeCommand, CommandResult, Projection | 命令历史（OperationLedger / EventJournal）的持久化瘦身 |
| [CommandGateway.js](file:///d:/yijian18-engine/src/core/command/CommandGateway.js) | 117 | CommandGateway | execute, dispose | UI、Trigger、Scene 与业务 client 构造权威命令的唯一入口 |
| [index.js](file:///d:/yijian18-engine/src/core/command/index.js) | 31 |  |  |  |
| [LocalAuthorityAdapter.js](file:///d:/yijian18-engine/src/core/command/LocalAuthorityAdapter.js) | 382 | LocalAuthorityAdapter<AuthorityPort> | registerHandler, execute, captureSnapshot, restoreSnapshot, dispose | 单机权威执行端口 |
| [OperationLedger.js](file:///d:/yijian18-engine/src/core/command/OperationLedger.js) | 251 | OperationLedger | claim, finalize, commit, fail, get, getInFlightIds, snapshot, validateSnapshot … | requestId/clientSequence/expectedStateRevision 不属于业务 operation fingerprint |
| [PostCommitNotificationBus.js](file:///d:/yijian18-engine/src/core/command/PostCommitNotificationBus.js) | 220 | PostCommitNotificationBus | subscribe, prepareAfterCommit, dispatchPrepared, isDispatching, isIdle, waitForIdle, publishAfterCommit, validateSequence … | 仅接受已提交结果；先准备全局事件序号，Authority 封账后再分派监听器 |
| [ProjectionStore.js](file:///d:/yijian18-engine/src/core/command/ProjectionStore.js) | 165 | ProjectionStore | registerReducer, seed, get, list, apply, observeApplication, snapshot, recover … | 提交后通知驱动的只读查询投影；绝不反向写 service state |
| [StateRevisionStore.js](file:///d:/yijian18-engine/src/core/command/StateRevisionStore.js) | 102 | StateRevisionStore | current, prepare, release, commit, rollbackCommitted, snapshot, validate, restore | 在 service commit 后分配 state revision；prepare 不修改状态 |
| [EventJournal.js](file:///d:/yijian18-engine/src/core/events/EventJournal.js) | 576 | EventJournal | create, get, getExecution, getConsumerReceipt, beginConsumer, completeConsumer, interruptConsumer, getConsumerBacklog … | 旧版 fingerprint 是 canonical JSON 原文；仅迁移旧档时按同一原文换算 SHA-256 |
| [StableDigest.js](file:///d:/yijian18-engine/src/core/StableDigest.js) | 142 |  |  | 生成确定的 canonical JSON，仅作为摘要输入，不应持久化敏感原文 |
| [BattleClient.js](file:///d:/yijian18-engine/src/integration/BattleClient.js) | 55 | BattleClient | createBattle, intervene, reportBattleResult | JSON-RPC 2.0 战斗契约的唯一客户端入口 |
| [IdempotencyStore.js](file:///d:/yijian18-engine/src/integration/IdempotencyStore.js) | 102 | IdempotencyStore | lookupRequest, rememberRequest, hasProcessedResponse, markResponseProcessed, hasProcessedResult, markResultProcessed, serialize, deserialize … | 仅保存 JSON-RPC request/response attempt 去重信息 |
| [index.js](file:///d:/yijian18-engine/src/integration/index.js) | 27 |  |  |  |
| [JsonRpcProtocol.js](file:///d:/yijian18-engine/src/integration/JsonRpcProtocol.js) | 105 | JsonRpcProtocolError<Error> |  |  |
| [LocalMockTransport.js](file:///d:/yijian18-engine/src/integration/LocalMockTransport.js) | 278 | LocalMockTransport | request | 确定性本地战斗服务；不直接修改任何游戏领域状态 |
| [WebSocketJsonRpcTransport.js](file:///d:/yijian18-engine/src/integration/WebSocketJsonRpcTransport.js) | 31 | WebSocketJsonRpcTransport | request | 未来 WebSocket JSON-RPC transport 的接口边界 |
| [ActionDescriptorRegistry.js](file:///d:/yijian18-engine/src/systems/ActionDescriptorRegistry.js) | 172 | ActionDescriptorRegistry | has, get, require, ids, all, validateParams, validateResult |  |
| [CanonicalStateTransactionService.js](file:///d:/yijian18-engine/src/systems/CanonicalStateTransactionService.js) | 324 | CanonicalStateTransactionService | execute | Interprets immutable canonical command definitions. The vocabulary is intentiona… |
| [CommandAdapter.js](file:///d:/yijian18-engine/src/systems/CommandAdapter.js) | 117 | CommandAdapterError<Error>, CommandAdapter | execute | ActionDescriptor 到 ClientIntent 的薄适配器；不持有或调用领域服务 |
| [DomainCommandService.js](file:///d:/yijian18-engine/src/systems/DomainCommandService.js) | 82 | DomainCommandService | execute | 标准领域命令的通用 Authority handler |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(5)、「存档与快照」(1)、「编辑器基础设施」(1)
- 下游：「场景运行时」(9)、「任务、触发、教程与对话」(6)、「引擎内核与注册表」(4)、「三国张角剧情场景流程」(3)、「存档与快照」(1)

### 标准动作描述符（ActionDescriptorRegistry）

| 动作 | 命令类型 | 引用定义 | 副作用 | 检查点 |
|---|---|---|---|---|
| 救援命令（`rescue.command`） | `rescue.command` | rescues | domain | onCommit |
| 战役命令（`battle.command`） | `battle.command` | battles | domain | onCommit |
| 营建命令（`construction.command`） | `construction.command` | constructions | domain | onCommit |
| 载具命令（`vehicle.command`） | `vehicle.command` | — | domain | onCommit |
| 任务命令（`quest.command`） | `quest.command` | quests | domain | onCommit |
| 任务图命令（`task.command`） | `quest.command` | — | domain | onCommit |
| 世界传送（`world.teleport`） | `world.teleport` | scenes | world | required |
| 检查点请求（`checkpoint.request`） | `checkpoint.request` | — | domain | required |
| 结局命令（`ending.command`） | `ending.command` | — | domain | required |
| 对话命令（`dialogue.command`） | `dialogue.command` | dialogues | domain | onCommit |
| 教学命令（`tutorial.command`） | `tutorial.command` | tutorials | domain | onCommit |
| 状态事务（`state.transaction`） | `state.transaction` | commands | domain | onCommit |
| 场景编排命令（`scenario.command`） | `scenario.command` | — | domain | onCommit |
<!-- AUTO-INVENTORY:END -->
