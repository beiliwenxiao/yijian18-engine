# 存档与快照（save）

> 层：引擎平台层｜把各系统的运行时状态聚合成原子快照并写入存档槽位，管理自动存档、检查点与存储适配，并承载单一权威存档文档的投影与读回

## 1. 领域定义

游戏运行中的状态分散在各个系统里。如果每个系统各自写盘、各自恢复，就会出现「一部分系统已经恢复、另一部分失败」的半成品状态。本上下文把「采集、校验、恢复」约定为参与者协议（provider），由快照管理器（SnapshotManager）统一聚合并保证原子性，再由存档服务（SaveGameService）负责槽位、自动存档的调度和存储。

**负责**

- 快照的聚合、整体校验与原子恢复：[SnapshotManager.js](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L32-L370)。
- 多栏位存档、自动存档槽的轮换、检查点的调度与按检查点 ID 读档：[SaveGameService.js](file:///d:/yijian18-engine/src/core/snapshot/SaveGameService.js#L27-L418)。存储适配默认使用 IndexedDB，不可用时回退到 localStorage，见 [IndexedDBAdapter.js](file:///d:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js) 与 [LocalStorageAdapter.js](file:///d:/yijian18-engine/src/core/snapshot/LocalStorageAdapter.js)。
- 自动存档的串行队列、触发器静止判定与忙态重试：[AutoSaveCore.js](file:///d:/yijian18-engine/src/platform/save/AutoSaveCore.js#L14-L316)。
- 登录界面的存档浏览、手动保存、新游戏与继续游戏的选择流程：[SavePickerCore.js](file:///d:/yijian18-engine/src/platform/save/SavePickerCore.js)；存档元信息、缩略图与磁盘文件镜像：[SaveStorageCore.js](file:///d:/yijian18-engine/src/platform/save/SaveStorageCore.js)。
- 权威快照（AuthoritySnapshot）的聚合：[AuthoritySnapshotService.js](file:///d:/yijian18-engine/src/core/command/AuthoritySnapshotService.js#L28-L158)；玩法系统的通用快照字段：[SceneGameplaySnapshotRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySnapshotRuntime.js)。
- 单一权威存档文档（SDD）的内存持有者、投影函数与读写接线：[SddStore.js](file:///d:/yijian18-engine/src/core/snapshot/SddStore.js#L70-L200)、[SddProjection.js](file:///d:/yijian18-engine/src/core/snapshot/SddProjection.js#L57-L130)、[SddSaveWiring.js](file:///d:/yijian18-engine/src/core/snapshot/SddSaveWiring.js#L32-L89)。


**不负责**

- 各系统状态的具体采集、校验与恢复实现。它们由各系统自己的 `snapshot` 或 `serialize`、`validate`、`restore` 或 `deserialize` 提供。
- 存档内容的组织。产品存档只有一个参与者，键为 `game`，它由示例游戏的场景层实现（`captureSaveState`、`validateSaveState`、`restoreSaveState`），归「三国张角剧情场景流程」上下文。
- 命令、事务、操作账本、逻辑时钟等权威状态本身，归「命令、事务与事件总线」。本上下文只把它们聚合成权威快照。触发器、任务、黑板等叙事状态的语义归「任务、触发、教程与对话」。
- 存档界面的 DOM 结构（在 `example/sanguo_zhangjiao/index.html` 中）与文件镜像的服务端接口（`/api/save-file`）。

**一次存档的过程**

1. 触发。手动保存来自登录界面的存档栏位选择；自动存档来自每 5 分钟一次的定时器（场景暂停时跳过）、切换场景，以及业务流程调用 `scene.requestAutoSave` 发起的检查点，例如使用物品、修理、战果结算和结局演出之前。
2. 采集。存档服务调用快照管理器的 `capture`，参与者 `game` 进入场景层的 `captureSaveState`，由它读取玩家与将领、教程、对话、权威快照服务和场景运行态。
3. 校验。场景层在采集后立即调用 `validateSaveState` 自检，内容包括战役 ID、游戏状态版本、场景 ID、权威快照和物品状态；不通过就抛错，不写出存档。
4. 写入。快照交给存储适配器，产品默认使用 IndexedDB。写入成功后，再把同一份快照镜像到磁盘文件，镜像失败不影响存档结果。
5. 读档。先迁移并校验存档（`inspect`），准备存档所在的区域，然后由 `restore` 整体恢复：用 SDD 覆盖旧字段，再次校验，采集回滚快照，最后调用场景层的 `restoreSaveState`。

**上游与下游**

- 上游（代码依赖）：「命令、事务与事件总线」提供权威快照使用的值克隆工具。
- 下游：「场景运行时」创建快照管理器、资源作用域与权威快照服务；「任务、触发、教程与对话」与「引擎内核与注册表」各持有一个 SddStore；示例游戏入口创建存档服务并完成接线（[index.html](file:///d:/yijian18-engine/example/sanguo_zhangjiao/index.html#L1068-L1100)）。按数据流向，存档内容来自场景层，读档结果也写回场景层。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 快照（Snapshot） | 一次采集得到的可序列化对象，由版本号、创建时间、元信息和各参与者的数据组成。手动存档、自动存档、检查点和回滚快照都是同一种形状 | [capture](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L98-L136) | 存档正文，`version` 当前为 1 |
| 参与者（provider） | 向快照管理器登记的一段状态的来源，必须提供 `snapshot` 与 `restore`，可以提供 `validate`；`required` 为 true 时读档必须带有这一段。一个参与者的数据称为一个快照段，落在 `data.<键>` | [register](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L64-L78) | 运行时对象；存档 `data` |
| 游戏状态（game 段） | 产品存档中唯一的快照段 `data.game`，由场景层把玩家、将领、教程、对话、权威快照和场景运行态组装而成 | [captureSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L648-L760) | 存档 `data.game`，`schemaVersion` 当前为 5 |
| 权威快照（AuthoritySnapshot） | game 段中由命令层各权威部件组成的部分：状态版本、逻辑时钟、随机数状态、操作账本、事件序号和各权威服务的状态 | [AuthoritySnapshotService](file:///d:/yijian18-engine/src/core/command/AuthoritySnapshotService.js#L28-L158) | 存档 `data.game.authority` |
| 权威服务（authority service） | 登记到权威快照服务的子系统，状态落在 `serviceStates.<键>`。产品中登记了 `eventJournal`、`quests`、`campaignContent` | [registerService](file:///d:/yijian18-engine/src/core/command/AuthoritySnapshotService.js#L42-L48) | 存档 `data.game.authority.serviceStates` |
| 存档槽（slot） | 一份存档在存储中的位置。手动槽的 ID 为 `slot-序号`，最多 100 个；自动槽的 ID 为 `autosave-序号`，共 3 个 | [slotId、autoSlotId](file:///d:/yijian18-engine/src/core/snapshot/SaveGameService.js#L72-L86) | 存储键 `yijian18:<gameId>:save:<槽 ID>` |
| 存储适配器（storage adapter） | 把快照写入或读出某种存储的实现。默认是 IndexedDB，不可用时回退到 localStorage | [IndexedDBAdapter.js](file:///d:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js)、[LocalStorageAdapter.js](file:///d:/yijian18-engine/src/core/snapshot/LocalStorageAdapter.js) | IndexedDB 库 `yijian18_saves`，或 localStorage |
| 存档元信息（meta） | 快照的 `meta`：存档种类、槽位、原因、角色名、等级、场景、缩略图等。存档列表与检查点匹配只读取这一部分 | [currentSaveMeta](file:///d:/yijian18-engine/src/platform/save/SaveStorageCore.js#L135-L149) | 存档 `meta` |
| 自动存档（auto save） | 写入自动槽的存档，按原因分为定时 `interval`、切换场景 `scene-switch` 和检查点 `checkpoint` | [autoSaveCurrentGame](file:///d:/yijian18-engine/src/platform/save/AutoSaveCore.js#L254-L260) | 自动槽 `autosave-1` 到 `autosave-3` |
| 检查点（checkpoint） | 一类自动存档，带有 `checkpointId`，之后可以按这个 ID 精确读回。普通自动存档不会覆盖检查点所在的槽位。保存失败时是否阻断业务流程由 `checkpointMode` 决定：`required` 阻断，`bestEffort` 只跳过 | [requestAutoSave](file:///d:/yijian18-engine/src/core/snapshot/SaveGameService.js#L92-L132) | 自动槽；`meta.checkpointId`、`meta.checkpointMode` |
| 忙态（busy） | 事务、触发器或通知分派尚未结束时拒绝捕获的状态，用错误码表示，例如 `authoritySnapshotBusy`、`scenarioExecutionBusy` | [isAuthorityBusySaveResult](file:///d:/yijian18-engine/src/platform/save/AutoSaveCore.js#L111-L120) | 运行时错误对象 |
| 回滚快照（rollback snapshot） | 读档写入之前先采集的当前状态，`meta.label` 为 `rollback`，只在内存中存在，恢复失败时用它还原 | [restore](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L247-L304) | 内存 |
| 单一权威存档文档（SDD） | 与旧快照并存的纯数据文档。保存时由快照投影得到，读档时作为权威来源覆盖旧快照里的对应字段 | [SddProjection.js](file:///d:/yijian18-engine/src/core/snapshot/SddProjection.js#L57-L130) | 存档 `sdd`，`schemaVersion` 为 3 |
| 文档投影与读档变形 | 两个注入点。文档投影（`documentProjector`）在采集后产出 SDD；读档变形（`snapshotTransformer`）在恢复前用 SDD 覆盖旧快照 | [SddSaveWiring.js](file:///d:/yijian18-engine/src/core/snapshot/SddSaveWiring.js#L32-L89) | 运行时函数，产品与测试共用同一实现 |
| SddStore | 文档的内存持有者。节点按点路径读写，写入采用写时复制并使修订号加一，可以订阅节点变化 | [SddStore.js](file:///d:/yijian18-engine/src/core/snapshot/SddStore.js#L70-L200) | 运行时对象；产品中用来镜像 `quests` 和 `narrative` 两个节点 |
| 触发器静止（trigger settle） | 自动存档捕获前的等待条件：通知总线与触发器都空闲，并且持续 300 毫秒没有新的触发请求 | [waitForTriggerSettle](file:///d:/yijian18-engine/src/platform/save/AutoSaveCore.js#L126-L141) | 运行时状态 |
| 资源作用域（SceneResourceScope） | 场景级的资源登记处，统一管理定时器、事件监听、清理函数和异步任务的有效期，在场景释放时一次性清理。它位于 `src/core/scene/`，归「场景运行时」上下文 | [SceneResourceScope.js](file:///d:/yijian18-engine/src/core/scene/SceneResourceScope.js#L11-L123) | 运行时对象 |
| 规范检查点（`CHECKPOINT_SCHEMA`） | 规范模型中声明的存档形状，模型 ID 为 `checkpoint`。当前运行时的存档校验不使用它，它与上面的「检查点」不是同一个概念 | [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L684-L723) | 规范模型 `checkpoint` 与 `checkpointPlayer` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 存档快照 | SnapshotManager | 所有参与者在同一时点采集；任一参与者采集抛错，就不产出快照。标为必填的参与者在读档时必须带有数据段 | [capture](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L98-L136)、[validate](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L144-L196) |
| 读档事务 | SnapshotManager.restore | 顺序固定：读档变形、版本迁移、整体校验、采集回滚快照、按登记顺序逐个写入。任一写入失败，就把已写入的参与者和失败的参与者一起逆序还原到读档前的状态 | [restore](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L247-L304)、[_rollback](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L312-L324) |
| 权威状态 | AuthoritySnapshotService | 事件日志中有执行中的事件、通知总线未空闲或账本有在途操作时拒绝捕获。恢复顺序固定为状态版本、逻辑时钟、随机数、账本、事件序号、各权威服务。存档的定义修订号必须等于当前值 | [capture](file:///d:/yijian18-engine/src/core/command/AuthoritySnapshotService.js#L50-L88)、[restore](file:///d:/yijian18-engine/src/core/command/AuthoritySnapshotService.js#L113-L149) |
| 玩法系统快照 | SceneGameplaySnapshotRuntime | 固定六个字段：倒地、采集、位移、采集傀儡、熟练度、营建。恢复分为基础与角色两个阶段，每个阶段内的步骤要么全部成功，要么全部还原 | [capture](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySnapshotRuntime.js#L17-L28)、[_runAtomic](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySnapshotRuntime.js#L170-L221) |
| 存档文档 | SddStore（运行时）与 `snapshot.sdd`（落盘） | 文档只包含数据。节点被冻结，每次写入都产生新的文档并使修订号加一，订阅者的异常不影响写入 | [patchNode](file:///d:/yijian18-engine/src/core/snapshot/SddStore.js#L105-L138) |
| 存档槽位 | SaveGameService | 一个存档服务持有一个快照管理器和一个存储适配器。自动存档优先写入空槽，否则覆盖最旧的一槽，并尽量避开检查点所在的槽 | [_selectAutoSlotForSave](file:///d:/yijian18-engine/src/core/snapshot/SaveGameService.js#L240-L252) |
| 自动存档队列 | createAutoSaveCore 返回的闭包 | 请求串行执行；同一个检查点只排队一次；捕获之前必须等到触发器静止；遇到忙态按固定间隔重试 | [performQueuedAutoSave](file:///d:/yijian18-engine/src/platform/save/AutoSaveCore.js#L143-L158) |
| 存档列表元信息 | IndexedDBAdapter 的元信息库 | 正文与元信息在同一个事务中写入。读取存档列表时只访问元信息库，不解包正文 | [saveAsync](file:///d:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js#L118-L141)、[listAllSlots](file:///d:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js#L191-L213) |




## 4. 领域事件与命令

- 发布的领域事件：无。本上下文的模块没有向事件总线发送事件。
- 消费的领域事件：无。`SddStore.subscribe` 是文档节点变化的回调，不是事件总线事件；`SceneResourceScope.listen` 只是对事件监听的登记包装。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 存档服务（SaveGameService） | `saveAsync`、`saveAutoAsync`、`loadAsync`、`loadAutoAsync`、`inspectAsync`、`inspectAutoAsync` | 手动保存与读取。`inspect` 只迁移并校验存档，不写入运行状态 |
| 存档服务 | `requestAutoSave(meta)`、`loadCheckpoint(checkpointId)` | 请求自动存档或按检查点 ID 读档。`loadCheckpoint` 需要先通过 `setCheckpointLoadExecutor` 注入执行器，否则返回 `checkpointLoadUnavailable`；`requestAutoSave` 未注入执行器时由存档服务自己执行保存 |
| 存档服务 | `setStateProvider({ capture, validate, restore })` | 登记唯一的参与者 `game`，它是必填段；重复调用会替换旧的参与者 |
| 存档服务 | `getAutoSlotsAsync`、`listExistingSlotsAsync`、`getNextAvailableSlotIndex`、`hasAnyAsync`、`clearAsync`、`clearAutoAsync`、`migrateLegacyLocalStorage` | 存档列表查询、删除存档，以及把旧的 localStorage 手动存档迁入 IndexedDB |
| 快照管理器（SnapshotManager） | `register`、`unregister`、`capture`、`validate`、`migrate`、`restore`、`save`、`load` | 参与者登记与原子快照 |
| 权威快照（AuthoritySnapshotService） | `registerService`、`capture`、`validate`、`restore`、`asSnapshotProvider` | 权威服务登记；`asSnapshotProvider` 把整个权威快照包装成一个参与者 |
| 自动存档核心（AutoSaveCore） | `autoSaveCurrentGame`、`waitForAutoSaveQueueIdle`、`loadCheckpointAutoSave` | 自动存档入队、等待队列清空、按检查点 ID 找到最新的匹配存档并恢复 |
| 存档存储核心（SaveStorageCore） | `saveCurrentGame`、`currentSaveMeta`、`persistSaveFiles`、`captureFreshSavePreview` | 手动保存、生成元信息、写磁盘文件镜像、采集缩略图 |
| 存档选择器（SavePickerCore） | `renderSaveSlots(mode)`、`confirmSavePicker`、`startGameFromSelection`、`getLatestSaveSelection` | 存档浏览、确认与启动游戏；`mode` 为 `continue`、`manualSave` 或 `new` |
| 文档（SddStore） | `getNode`、`patchNode`、`subscribe`、`validate`、`toJSON`、`fromJSON` | 节点读写、订阅、校验与序列化 |


## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 命令、事务与事件总线 | 上游 / 下游 | 权威快照服务把这个上下文的状态版本、逻辑时钟、随机数、操作账本、通知总线和事件日志聚合成一段，并按固定顺序恢复；本地权威适配器通过它的 `capture` 与 `restore` 读写权威快照。模块文件放在 `src/core/command/` 目录下，但归属本上下文 |
| 场景运行时 | 宿主 | 场景运行时创建快照管理器、资源作用域和权威快照服务，登记 `authority` 参与者，并提供 `registerSnapshotProvider` 供玩法系统登记。本上下文的模块都运行在它创建的运行时里 |
| 任务、触发、教程与对话 | 共享内核 | 双方共同维护 SDD 的 `quests` 节点：任务系统持有一个 SddStore，在序列化与反序列化时写入该节点；文档投影以这个运行时节点为准，读档时再用它覆盖旧字段。任务状态同时作为权威服务 `quests` 进入权威快照 |
| 引擎内核与注册表 | 上游 / 下游 | 游戏加载器（GameLoader）持有 `sddStore`，在序列化与反序列化时写入 `narrative` 节点，约定与上一行相同 |
| 三国张角剧情场景流程 | 上游 / 下游 | 场景层实现参与者 `game`，负责采集、校验与恢复游戏状态；它调用 `requestAutoSave` 触发定时存档、切换场景存档和检查点。示例入口创建存档服务并注入两个 SDD 接线函数 |


## 6. 数据契约

**定义**

本上下文不拥有工程文件中的定义，也没有对应的编辑器。划分到本上下文的规范模型只有下面这一组，它声明的存档形状当前没有被运行时校验使用：

- 规范模型 `CHECKPOINT_SCHEMA`（模型 ID `checkpoint`）与 `CHECKPOINT_PLAYER_SCHEMA`（模型 ID `checkpointPlayer`）定义在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L658-L723)，并列入了规范模型清单 `CANONICAL_SCHEMAS`。检索 `src` 下的非测试代码，没有任何地方用 `checkpoint` 这个模型 ID 发起校验。它声明的字段全部必填：`schemaVersion`、`checkpointId`、`campaignId`、`createdAt`、`currentSceneId`、`player`、`storyState`、`sceneDynamicState`、`resourceNodes`、`fieldStructures`、`vehicles`、`cityStates`、`warState`、`progressionState`、`appliedBattleResultIds`、`endingState`。玩家段的字段是 `entityId`、`position`、`classId`、`health`、`maxHealth`、`inventory`、`tools`。模型自带两条校验：`currentSceneId` 必须是 S01 到 S14 或它们的附属块，`health` 不得大于 `maxHealth`。

**运行时状态**

存档文件就是一份快照。手动存档、自动存档、检查点和回滚快照的形状相同，区别只在 `meta`。整体结构如下（省略了各段的内部字段）：

```js
{
  version: 1,                        // 快照格式版本
  createdAt: 1730000000000,
  meta: { /* 存档元信息 */ },
  data: {
    game: { campaignId, schemaVersion, currentSceneId,
            player, generals, tutorial, dialogue, authority, scene }
  },
  sdd: { schemaVersion: 3, document: { /* 单一权威存档文档 */ } }
}
```

`meta` 由保存入口写入。公共字段是 `gameId` 和 `kind`（取值为 `manual` 或 `auto`）。手动存档带 `slot`；自动存档带 `autoSlot`、`reason` 和 `checkpointMode`，检查点另外带 `checkpointId`。场景层补充 `characterName`、`level`、`currentSceneId`、`location` 和 `preview`（缩略图的 data URL）。写入磁盘文件时，`preview` 被替换成文件名 `previewFile`；文件位于 `example/sanguo_zhangjiao/saves/<槽 ID>/` 下，包括 `snapshot.json` 和缩略图。旧存档没有 `sdd` 这一段。

`data.game` 的顶层字段：

| 字段 | 内容 | 来源 |
|---|---|---|
| `campaignId`、`schemaVersion`、`currentSceneId` | 战役 ID、游戏状态版本（当前为 5）、当前场景 ID | 场景层常量 |
| `player` | `id`、`name`、`transform`、`stats`、`inventory`、`ledger`（战略物资账本）、`equipment` | 玩家实体的组件 |
| `generals` | 未被操控的将领各自的背包、账本与装备 | 将领实体 |
| `tutorial`、`dialogue` | 教程进度与对话状态 | 教程系统、对话系统 |
| `authority` | 权威快照 | 权威快照服务 |
| `scene` | 场景运行态：流式区块状态、区域状态、篝火、容器背包、已拾取与已清空的放置物、六个玩法系统字段、战斗与救援状态、昼夜与天气等 | [captureSceneSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L37-L115) |

`authority` 的字段是 `snapshotSchemaVersion`、`definitionRevision`、`stateRevisions`、`lastEventSequence`、`logicalClock`、`monotonicClock`（旧档可缺省）、`rngState`、`operationLedger`、`serviceStates` 和 `providerMetadata`。`monotonicClock` 是操作账本 TTL 的毫秒时间基准，读档时先于 `operationLedger` 恢复；缺少该字段的旧档把已有记录的 TTL 起点视为本次恢复，避免 `updatedAt=0` 导致全部旧幂等记录被立即误删。跨区域的回滚草稿不带 `authority`，改为带 `content`；产品存档里出现 `content` 会被判定为不合法。

`sdd.document` 的节点分三类：标量 `campaignId`、`gameSchemaVersion`、`currentSceneId`；与 game 段对应的 `player`、`ui.tutorial`、`ui.dialogue`、`world.scene`、`quests`、`narrative`、`eventJournal`；以及 `clock`，它包含权威快照的时钟、版本、随机数与账本字段。

**创作文档**

没有。存档不经过编辑器创作。

## 7. 扩展点

让一个新系统的状态进入存档，按状态的性质选择入口：

1. 事务性状态，需要与命令账本在同一时点恢复。实现 `{ snapshot, validate, restore }`，调用 `sceneRuntime.authoritySnapshotService.registerService(键, 提供者)`。状态落在 `data.game.authority.serviceStates.<键>`，恢复顺序由登记顺序决定。现有例子：[任务状态](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L313-L318)、[剧情内容](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L145-L165)。
2. 通用玩法系统。在 [SceneGameplaySnapshotRuntime](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySnapshotRuntime.js#L17-L28) 的 `capture` 中增加一个字段，读取 `context.systems.<系统>.serialize()`。同时在 `validate` 中补充校验，并在 `restoreFoundations` 或 `restoreActors` 中增加恢复步骤。状态落在 `data.game.scene.<字段>`。
3. 场景动态状态。在示例游戏的 [captureSceneSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L37-L115) 和与之对应的 `applySceneSaveState` 中各增加一个键。
4. 只作恢复兜底的可选段。调用 `sceneRuntime.registerSnapshotProvider(键, 提供者)`（[GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L360-L367)），并把 `required` 设为 false，这样旧存档缺少这一段时不会被拒绝。装配器用这种方式登记了 `gameplay.armyStrategic`、`gameplay.production` 和 `gameplay.warLogistics`。在 `example/` 目录下没有找到对运行时的 `captureCheckpoint` 与 `restoreCheckpoint` 的调用，所以这里登记的提供者不会自动进入产品存档，数据仍然要经过上面的入口保存。
5. 剧情事实。按「事实入档、实体重建」的惯例写入黑板 `storyState`，它会随 `campaignContent` 进入权威快照，不需要新增入口。

其他扩展：

- 新的存储方式：实现 `save`、`load`、`remove`、`has`，或者异步接口 `init`、`saveAsync`、`loadAsync`、`removeAsync`（可选 `listAllSlots`），再通过 `storage` 参数传给 [SaveGameService](file:///d:/yijian18-engine/src/core/snapshot/SaveGameService.js#L28-L58)。
- 新的 SDD 节点：在 `projectSnapshotToSdd` 与 `projectSddToSnapshot` 中成对地增加，并在读档变形中补充覆盖逻辑。这三处只允许写在 [SddProjection.js](file:///d:/yijian18-engine/src/core/snapshot/SddProjection.js#L57-L130) 和 [SddSaveWiring.js](file:///d:/yijian18-engine/src/core/snapshot/SddSaveWiring.js#L32-L89) 中。
- 触发检查点：调用 `scene.requestAutoSave({ reason: 'checkpoint', checkpointId, sceneId })`。需要保存失败就阻断业务流程时，通过场景命令 `requestCheckpoint` 传入 `checkpointMode: 'required'`（[ScenarioCommandService.js](file:///d:/yijian18-engine/src/systems/ScenarioCommandService.js#L142-L167)）。
- 存档格式不兼容：修改场景层的 `SAVE_SCHEMA_VERSION`，旧存档会被判为 `incompatibleSave`。快照管理器支持用 `migrations` 配置逐级升级旧版本，但存档服务没有把这个配置开放出来，当前也没有迁移器。

参与者的 `validate` 会在保存和读取时各调用一次：保存时由场景层在采集后自检，读取时由快照管理器调用。两次调用都不得修改运行状态。

## 8. 不变式与红线

- 采集与校验函数必须是纯函数：只读取状态，不做业务判断，也不修改运行状态。「要不要写档」的守卫放在保存入口（[validate 的约定](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js#L138-L144)）。
- 采集用的元信息必须逐层透传。给采集链新增包装函数时，要把 `meta` 原样传下去；回滚用途的采集要带上 `label: 'rollback'` 标记（[setStateProvider](file:///d:/yijian18-engine/src/core/snapshot/SaveGameService.js#L144-L155)）。
- 有在途操作时不允许捕获。事件日志中有执行中的事件、通知总线未空闲、账本有在途操作、触发器仍在执行，这几种情况都会拒绝采集并返回忙态错误码。自动存档遇到忙态只重试，不覆盖原有的存档。
- 读档要么整体成功，要么运行状态完全不变。校验不通过时不写入任何状态；写入失败时回滚到读档前的状态。
- SDD 的接线只允许写在 [SddSaveWiring.js](file:///d:/yijian18-engine/src/core/snapshot/SddSaveWiring.js)，产品与测试共用同一个实现，不要在别处复制投影或变形逻辑。投影或读档变形失败时只告警：投影失败不影响存档，变形失败时用原快照继续恢复。旧存档没有 `sdd` 段时按旧链路恢复。
- IndexedDB 的读写必须等待事务完成，不能把「请求已提交」当作「已经保存」（[IndexedDBAdapter.js](file:///d:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js#L13-L27)）。存档列表只读取元信息库，不解包正文；列表读取失败时必须抛出错误，不能返回空列表，否则会被误判为没有存档（[listAllSlots](file:///d:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js#L184-L213)）。
- 普通自动存档不得覆盖检查点所在的自动槽，除非三个自动槽都是检查点。读取检查点只按 `checkpointId` 精确匹配，不猜测普通的自动槽。
- 新游戏只清理选中的手动槽。开始游戏与手动保存只能写入手动槽，不允许覆盖自动槽。
- 缩略图编码、存储就绪、选择存档槽这些较慢的操作，必须排在「判定触发器静止」之前完成，避免静止判定与捕获之间隔着宏任务（[prepareAutoSave](file:///d:/yijian18-engine/src/platform/save/AutoSaveCore.js#L38-L58)）。
- 缩略图不得取自淡黑转场中的画面或首帧。复制主画布要避开游戏的渲染帧（[SaveStorageCore.js](file:///d:/yijian18-engine/src/platform/save/SaveStorageCore.js#L65-L84)）。
- 存档的玩家段始终读取稳定的主角引用，附身期间不被临时操控的实体影响（[captureSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L648-L651)）。


## 9. 相关规格与规则文档

- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：本上下文的主要规则文档。第零章是存档链的架构硬规则（采集函数必须纯、元信息透传、ID 匹配、回滚标记、接线位置）；第一章描述产品存档的采集树；第五、六章说明 SDD 的终态，即运行时系统继续使用组件与 Map，文档在保存时组装、读档时作为权威来源。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 3 节数据模型中的「存档」条目，以及第 15、16 节，说明了「事实入档、实体重建」的惯例，以及军团状态如何随已有的存档字段保存。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：第 3.7 节「存档兼容」说明任务实例状态和编译出的触发器如何进入快照。
- [wiring-implementation/tasks.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/wiring-implementation/tasks.md)：D3 与「批次 2」说明军需账本的存档落点，以及 `gameplay.warLogistics` 参与者的兜底作用。
- [01-production-forging.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/01-production-forging.md)：第 5.4 节「运行时与存档」说明生产作业如何进入场景快照。
- [battle-ending-controller/spec.md](file:///d:/yijian18-engine/.trae/specs/battle-ending-controller/spec.md)：涉及战果结算链上的检查点、结局系统的检查点与回滚，以及权威状态进入快照提供者的约定。
- [s02-m3-camp-raid-possession/tasks.md](file:///d:/yijian18-engine/.trae/specs/s02-m3-camp-raid-possession/tasks.md)：M3-0 记录了存档采集点改为读取稳定主角引用的结论。

<!-- AUTO-INVENTORY:START -->
### 模块清单（14 个，3,948 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AuthoritySnapshotService.js](file:///d:/yijian18-engine/src/core/command/AuthoritySnapshotService.js) | 191 | AuthoritySnapshotService | registerService, capture, validate, restore, asSnapshotProvider | AuthoritySnapshot 聚合器；通知日志不参与业务状态恢复 |
| [SceneGameplaySnapshotRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySnapshotRuntime.js) | 239 | SceneGameplaySnapshotRuntime | capture, validate, restoreFoundations, restoreActors | 为场景通用玩法系统提供稳定快照字段、纯校验和分阶段恢复 |
| [IndexedDBAdapter.js](file:///d:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js) | 289 | IndexedDBAdapter | init, saveAsync, loadAsync, removeAsync, exportAllRecords, importRecords, listAllSlots | IndexedDB 快照存储适配器 |
| [LocalStorageAdapter.js](file:///d:/yijian18-engine/src/core/snapshot/LocalStorageAdapter.js) | 169 | LocalStorageAdapter | readRaw, writeRaw, save, load, has, remove, getInfo | 快照存储适配器 |
| [SaveGameService.js](file:///d:/yijian18-engine/src/core/snapshot/SaveGameService.js) | 442 | SaveGameService | ready, isUsingIndexedDB, slotId, autoSlotId, setAutoSaveExecutor, requestAutoSave, setCheckpointLoadExecutor, loadCheckpoint … | 多栏位存档服务 |
| [SddProjection.js](file:///d:/yijian18-engine/src/core/snapshot/SddProjection.js) | 140 |  |  | YiJian18-Engine - SDD v3 projection (legacy snapshot ⇄ single document) |
| [SddSaveWiring.js](file:///d:/yijian18-engine/src/core/snapshot/SddSaveWiring.js) | 93 |  |  | YiJian18-Engine - SDD save wiring（documentProjector / snapshotTransformer 工厂） |
| [SddStore.js](file:///d:/yijian18-engine/src/core/snapshot/SddStore.js) | 203 | SddStore | revision, document, getNode, patchNode, subscribe, validate, toJSON, fromJSON | YiJian18-Engine - Single authoritative Save Data Document store |
| [SnapshotManager.js](file:///d:/yijian18-engine/src/core/snapshot/SnapshotManager.js) | 389 | SnapshotManager | register, unregister, getKeys, capture, validate, migrate, restore, save … | 原子检查点 |
| [AutoSaveCore.js](file:///d:/yijian18-engine/src/platform/save/AutoSaveCore.js) | 368 |  |  | 触发器静止窗口（ms） |
| [BattleReportStore.js](file:///d:/yijian18-engine/src/platform/save/BattleReportStore.js) | 227 | BattleReportStore | saveReport, getReport, listReports, deleteReport, clearForTests | BattleReportStore - 独立战报存储（模块 17） |
| [SavePickerCore.js](file:///d:/yijian18-engine/src/platform/save/SavePickerCore.js) | 647 |  |  | 自动档与手动档统一按保存时间挑选，继续游戏始终恢复最近有效进度 |
| [SaveStorageCore.js](file:///d:/yijian18-engine/src/platform/save/SaveStorageCore.js) | 380 |  |  | 生成不依赖主画布的保底缩略图，保证每个磁盘存档目录始终有图片文件 |
| [SaveTransferCore.js](file:///d:/yijian18-engine/src/platform/save/SaveTransferCore.js) | 171 |  |  | 存储适配器（仅 IndexedDB 后端支持迁移；localStorage 后端拒绝并提示） |

### 代码依赖（按 import 计数）

- 上游：「命令、事务与事件总线」(1)
- 下游：「场景运行时」(3)、「三国张角剧情场景流程」(2)、「命令、事务与事件总线」(1)、「引擎内核与注册表」(1)、「任务、触发、教程与对话」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `checkpointPlayer`（CHECKPOINT_PLAYER_SCHEMA） | `entityId*`(string)、`position*`(object)、`classId*`(string)、`health*`(integer)、`maxHealth*`(integer)、`inventory*`(object)、`tools*`(array) |
| `checkpoint`（CHECKPOINT_SCHEMA） | `schemaVersion*`(integer)、`checkpointId*`(string)、`campaignId*`(string)、`createdAt*`(integer)、`currentSceneId*`(string)、`player*`(object)、`storyState*`(object)、`sceneDynamicState*`(object)、`resourceNodes*`(array)、`fieldStructures*`(array)、`vehicles*`(array)、`locationStates*`(array)、`warState*`(object)、`progressionState*`(object)、`appliedBattleResultIds*`(array)、`endingState*`(object) |
<!-- AUTO-INVENTORY:END -->
