# 命令、事务与事件总线（command.transaction）

> 层：引擎平台层｜写侧主干：命令网关、权威端口、操作账本、事务提交后通知与外部集成边界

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
### 模块清单（25 个，3,970 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [SanguoDomainCommandFacade.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js) | 177 | SanguoDomainCommandFacade | execute | 《三国张角传》历史编排 Facade |
| [SanguoSceneCommandFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js) | 236 | SanguoSceneCommandCoordinator<SceneFlowCoordinator> | prepareSceneGatheringSettlement, prepareGatheringSettlement, shouldForwardGatheringEvent, grantGatheringProficiency, handleGatheringEvent, resumeGatheringAfterReveal, handleBasicAttackIntent, canPerformBasicAttack … | 将已通过场景政策的采集原子投影为结局隐藏输入，失败可完整回滚 StoryState |
| [AuthorityClocks.js](file:///D:/yijian18-engine/src/core/command/AuthorityClocks.js) | 52 | LogicalClock, MonotonicClock, WallClock, AuthorityClocks | now, tick, snapshot, validate, restore, advance, set | 三种时间语义显式注入；业务代码不读取平台全局时间 |
| [AuthorityPort.js](file:///D:/yijian18-engine/src/core/command/AuthorityPort.js) | 37 | AuthorityPort, RemoteAuthorityAdapter<AuthorityPort> | execute, dispose | 所有本地与未来远端 authority adapter 必须实现的唯一命令执行端口 |
| [AuthorityRng.js](file:///D:/yijian18-engine/src/core/command/AuthorityRng.js) | 135 | AuthorityRngTransaction, AuthorityRng | next, int, float, chance, commit, rollback, begin, snapshot … | seed + stream/substream + counter 的事务型确定性随机源 |
| [CommandContracts.js](file:///D:/yijian18-engine/src/core/command/CommandContracts.js) | 184 | CommandContractError<Error> | ClientIntent, AuthoritativeCommand, CommandResult, Projection |  |
| [CommandGateway.js](file:///D:/yijian18-engine/src/core/command/CommandGateway.js) | 117 | CommandGateway | execute, dispose | UI、Trigger、Scene 与业务 client 构造权威命令的唯一入口 |
| [index.js](file:///D:/yijian18-engine/src/core/command/index.js) | 31 |  |  |  |
| [LocalAuthorityAdapter.js](file:///D:/yijian18-engine/src/core/command/LocalAuthorityAdapter.js) | 382 | LocalAuthorityAdapter<AuthorityPort> | registerHandler, execute, captureSnapshot, restoreSnapshot, dispose | 单机权威执行端口 |
| [OperationLedger.js](file:///D:/yijian18-engine/src/core/command/OperationLedger.js) | 217 | OperationLedger | claim, finalize, commit, fail, get, getInFlightIds, snapshot, validateSnapshot … | requestId/clientSequence/expectedStateRevision 不属于业务 operation fingerprint |
| [PostCommitNotificationBus.js](file:///D:/yijian18-engine/src/core/command/PostCommitNotificationBus.js) | 220 | PostCommitNotificationBus | subscribe, prepareAfterCommit, dispatchPrepared, isDispatching, isIdle, waitForIdle, publishAfterCommit, validateSequence … | 仅接受已提交结果；先准备全局事件序号，Authority 封账后再分派监听器 |
| [ProjectionStore.js](file:///D:/yijian18-engine/src/core/command/ProjectionStore.js) | 165 | ProjectionStore | registerReducer, seed, get, list, apply, observeApplication, snapshot, recover … | 提交后通知驱动的只读查询投影；绝不反向写 service state |
| [StateRevisionStore.js](file:///D:/yijian18-engine/src/core/command/StateRevisionStore.js) | 102 | StateRevisionStore | current, prepare, release, commit, rollbackCommitted, snapshot, validate, restore | 在 service commit 后分配 state revision；prepare 不修改状态 |
| [EventJournal.js](file:///D:/yijian18-engine/src/core/events/EventJournal.js) | 492 | EventJournal | create, get, getExecution, getConsumerReceipt, beginConsumer, completeConsumer, interruptConsumer, getConsumerBacklog … | 全局事件账本 |
| [StableDigest.js](file:///D:/yijian18-engine/src/core/StableDigest.js) | 142 |  |  | 生成确定的 canonical JSON，仅作为摘要输入，不应持久化敏感原文 |
| [BattleClient.js](file:///D:/yijian18-engine/src/integration/BattleClient.js) | 55 | BattleClient | createBattle, intervene, reportBattleResult | JSON-RPC 2.0 战斗契约的唯一客户端入口 |
| [IdempotencyStore.js](file:///D:/yijian18-engine/src/integration/IdempotencyStore.js) | 102 | IdempotencyStore | lookupRequest, rememberRequest, hasProcessedResponse, markResponseProcessed, hasProcessedResult, markResultProcessed, serialize, deserialize … | 仅保存 JSON-RPC request/response attempt 去重信息 |
| [index.js](file:///D:/yijian18-engine/src/integration/index.js) | 27 |  |  |  |
| [JsonRpcProtocol.js](file:///D:/yijian18-engine/src/integration/JsonRpcProtocol.js) | 105 | JsonRpcProtocolError<Error> |  |  |
| [LocalMockTransport.js](file:///D:/yijian18-engine/src/integration/LocalMockTransport.js) | 278 | LocalMockTransport | request | 确定性本地战斗服务；不直接修改任何游戏领域状态 |
| [WebSocketJsonRpcTransport.js](file:///D:/yijian18-engine/src/integration/WebSocketJsonRpcTransport.js) | 31 | WebSocketJsonRpcTransport | request | 未来 WebSocket JSON-RPC transport 的接口边界 |
| [ActionDescriptorRegistry.js](file:///D:/yijian18-engine/src/systems/ActionDescriptorRegistry.js) | 172 | ActionDescriptorRegistry | has, get, require, ids, all, validateParams, validateResult |  |
| [CanonicalStateTransactionService.js](file:///D:/yijian18-engine/src/systems/CanonicalStateTransactionService.js) | 312 | CanonicalStateTransactionService | execute | Interprets immutable canonical command definitions. The vocabulary is intentiona… |
| [CommandAdapter.js](file:///D:/yijian18-engine/src/systems/CommandAdapter.js) | 117 | CommandAdapterError<Error>, CommandAdapter | execute | ActionDescriptor 到 ClientIntent 的薄适配器；不持有或调用领域服务 |
| [DomainCommandService.js](file:///D:/yijian18-engine/src/systems/DomainCommandService.js) | 82 | DomainCommandService | execute | 标准领域命令的通用 Authority handler |

### 代码依赖（按 import 计数）

- 上游：「存档与快照」(4)、「引擎内核与注册表」(2)、「编辑器基础设施」(1)、「任务、触发、教程与对话」(1)
- 下游：「场景运行时」(9)、「任务、触发、教程与对话」(6)、「三国张角剧情场景流程」(5)、「引擎内核与注册表」(4)、「存档与快照」(1)

### 事件字面量（启发式提取）

- 发布：`gatheringCompleted`
- 监听：无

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
