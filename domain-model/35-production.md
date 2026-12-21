# 采集与生产锻造（production）

> 层：游戏玩法层｜资源节点、采集会话、采集傀儡，以及工位与配方驱动的生产作业；库存、节点与工具的改动只在结算点提交

## 1. 领域定义

玩家从场景中的资源节点取得原材料，再在工位上按配方把材料做成物品。本上下文回答四个问题：一个资源节点装有多少，采一次得多少、要多久、需要什么工具或状态；一次采集怎样开始、推进、被打断和结算；节点采空之后何时消失、何时恢复；一次生产怎样预扣材料、推进工期、处理失败，并把产物交给调用方入库。

**负责**

- 资源键的约定：[ResourceIds.js](file:///d:/yijian18-engine/src/data/ResourceIds.js#L22-L38)。资源节点的运行时状态：[ResourceNodeComponent](file:///d:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js#L16-L62)。
- 采集会话的规则 [GatheringSystem](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L26-L43)，以及代替玩家采集的傀儡 [GatheringPuppetSystem](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L13-L31)。
- 生产作业：[ProductionSystem](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L13-L46)。五个规范模型与内容库类别 `resourceNodes`、`recipes`，见第 6 节。
- 采集进度条 [GatheringProgressPresenter](file:///d:/yijian18-engine/src/ui/GatheringProgressPresenter.js#L17-L27) 与配方选择界面 [RecipeSelectionView](file:///d:/yijian18-engine/src/ui/RecipeSelectionView.js#L22-L38)。

**不负责**

- 背包增减的规则。三个系统都通过注入的库存事务服务改背包，事务归「物品、背包与掉落」。
- 工具与装备槽，归「装备与强化」；本上下文只负责查找可用的工具。工位是营建结构定义上的 `stations` 条目，归「建设与城镇治理」。
- 熟练度，以及职业和成长对采集时长、傀儡充能的影响，归「角色成长」。
- 采集完成后的剧情结果、采集熟练度的发放、采集完成应用事件的发布，以及生产产物的入库。这些由示例游戏的场景代码完成，归「三国张角剧情场景流程」。
- 节点采空后的下架与重建，以及尸体类节点的创建与衰减，归「场景运行时」。

**上游与下游**

- 代码依赖上，本上下文使用了输入与平台适配的提示与手柄导航、ECS 内核的组件基类、引擎内核的随机源、动画上下文的工具键解析、装备上下文的工具槽位映射、UI 框架的界面元素基类。
- 下游是场景运行时，它的装配器创建三个系统，帧管线驱动采集；ECS 内核的实体工厂创建节点实体；示例场景直接使用配方选择界面。

**运行方式**

玩家交互时，场景在带有资源节点组件的实体里取离玩家最近的一个，调用 `gatheringSystem.start`，见 [harvestByFacing](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js#L197-L231)。之后的流程如下。

```
开始 start     校验会话、节点、距离、工具与状态准入，建立会话并掷出本次产量，发出 started
推进 update    执行者离开起点超过 2 像素时按 moved 中断；否则累计时间，到时进入结算
结算 _settle   结算政策准备，物品加入背包，扣减节点存量与工具耐久，政策提交，判定风险事件
               任一步失败时还原背包、节点与工具
结束 _finish   发出 completed 或 interrupted；风险事件命中时再发出 riskTriggered
```

生产由场景调用 `productionSystem.start` 发起。系统在开工时预扣材料与工钱并占用工位，工期由登记项的更新钩子推进。工单到点后进入 `ready` 状态并发出 `productionReady`；调用方完成产物入库后调用 `commitOutput`，工单才关闭并发放熟练度经验。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 资源键（Resource key） | 资源的短名，共六个：`wood`、`iron`、`food`、`herb`、`stone`、`coin`。资源节点的 `resourceType` 只能取除 `coin` 外的五个 | [ResourceIds.js](file:///d:/yijian18-engine/src/data/ResourceIds.js#L22-L38) | 规范模型 `resourceType` 的枚举 |
| 资源节点定义 | 内容库中的一个条目，描述一类节点的存量、产量、采集时长、准入条件与风险事件 | 模型 `resourceNodeDefinition`，见第 6 节 | `library.json` 的 `resourceNodes` |
| 资源节点（运行时） | 场景中一个实体类型为 `resourceNode` 的实体所挂的数据组件，保存该节点当前的存量与时间戳 | [ResourceNodeComponent](file:///d:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js#L16-L62) | 场景存档中的 `resourceNodes` |
| 产出（Yield） | 一次采集获得的份数。节点配置了产出区间时，在会话开始时按确定性随机源掷出；没有区间时取固定的 `yieldPerGather` | [_rollSessionYield](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L143-L152) | 定义的 `gatherYieldRange` 与 `yieldPerGather` |
| 风险事件（Risk event） | 节点定义中的一条记录，含 `id`、`type`、触发概率 `chance`、提示文字 `message` 与附加数据 `payload`。只在采集成功完成时逐条判定，第一条命中的生效 | [_resolveRisk](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L326-L357) | 定义的 `riskEvents` |
| 采集会话（Gathering session） | 一次采集从开始到结束的全程。整个系统同一时刻只有一条会话 | [start](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L82-L141) | 运行时对象，不写入存档 |
| 归属者与执行者 | 归属者 `owner` 提供背包、装备与速度属性，产物归它所有。执行者 `actor` 播放采集动作，离开起点会被中断。玩家自己采集时两者是同一个实体，使用傀儡时执行者是傀儡 | [start](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L82-L141) | 运行时对象 |
| 结算政策（Settlement policy） | 结算点上由场景注入的钩子，返回准备结果以及 `commit` 与 `rollback` 两个回调，用来把剧情结果与本次采集放进同一次提交或回滚 | [_settle](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L209-L284) | 由示例游戏提供 |
| 采集傀儡（Gathering puppet） | 召唤出的友方实体，代替玩家采集。可召唤的次数称为充能，由成长规则 `gather.puppetCharges` 给出，召唤一次消耗一次 | [GatheringPuppetSystem](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L39-L67) | 运行时对象 |
| 配方（Recipe） | 工位上可执行的一条生产规则：所属工位、输入、输出、时长、工钱、熟练度门槛、品质与失败配置 | [_normalizeRecipe](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L488-L517) | `library.json` 的 `recipes` |
| 工位（Station） | 营建结构定义上的一个生产点，带允许的配方清单。一个工位同一时刻只有一张工单 | [_resolveConstructionStation](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1872-L1890) | `game.project.json` 的 `construction.definitions[].stations`，归「建设与城镇治理」 |
| 工单（Pending job） | 生产系统等待表中的一条作业，以工位 id 为键，状态为 `active`、`ready`、`refundPending` 之一 | [start](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L193-L214) | 存档的 `gameplay.production` 段 |
| 预扣成本（Reserved costs） | 开工时从背包一次性扣除的材料，加上铜钱形式的工钱。铜钱的物品 id 固定为 `currency.copper` | [_costsOf](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L461-L466) | 运行时对象，随工单入档 |
| 品质倍率（Quality multiplier） | 开工时按配方的 `quality` 配置掷出的倍率，随完成结果返回。只有 `quality.mode` 为 `roll` 的配方才掷骰 | [_rollJob](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L437-L459) | 运行时对象，随工单入档 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 采集会话 | GatheringSystem | 同一时刻最多一条会话，重复开始返回 `gatheringBusy`。背包、节点存量与工具耐久只在结算点一起改动。同一操作 id 的成功结果会被记住，重复请求返回 `idempotent: true` 并重发上次的终态事件。结算政策提交失败时，背包、节点与工具耐久全部还原 | [start](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L82-L88)、[_settle](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L209-L284) |
| 资源节点 | ResourceNodeComponent | 存量不为负。结算时存量归零即标记为采空。采空后写入消失时间戳，默认 30 秒后下架。只有 `refreshMode` 为 `timed` 的节点会自行恢复到 `maxRemaining`，`refreshDays` 只为兼容旧存档，不会触发刷新 | [updateRefresh](file:///d:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js#L68-L80)、[beginDepletion](file:///d:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js#L87-L95) |
| 采集傀儡 | GatheringPuppetSystem | 同一时刻最多一个傀儡。傀儡的采集使用采集系统的同一条会话，归属者是玩家。傀儡到期、被摧毁或被取消时，正在进行的采集中断且不给产出；到期与被摧毁时还会按 `backlashDamage` 的数值对玩家造成伤害。读档恢复傀儡时不消耗充能 | [destroyActive](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L132-L144)、[deserialize](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L185-L209) |
| 生产作业 | ProductionSystem | 一个工位同一时刻只有一张工单。材料与工钱在开工时一次性预扣，预扣失败不建立工单。系统自身不发放产物：工单到点只进入 `ready`，产物入库后由调用方调用 `commitOutput` 关闭工单。取消时全额退还预扣成本；失败时只按比例返还材料，工钱不退，失败档位为 `destroy_materials` 时不返还。同一操作 id 重复提交时，指纹相同返回原结果，不同则拒绝 | [start](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L142-L230)、[commitOutput](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L248-L285)、[_fail](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L368-L386) |
| 配方目录 | ProductionSystem | 配方 id 唯一，重复登记返回 `duplicateRecipe`。`id` 与 `station` 必填，输入与输出条目的物品 id 不能为空且数量为正数。登记失败时场景装配抛错 | [registerRecipes](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L48-L61)、[_normalizeRecipe](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L488-L517) |

## 4. 领域事件与命令

### 发布的领域事件

三个系统不使用事件总线。事实通过构造时注入的 `onEvent` 回调交给宿主，每帧触发的 `progress` 与 `productionProgress` 不在此列出。

| 事件 | 来源 | 载荷要点 | 发送位置 |
|---|---|---|---|
| `started` | GatheringSystem | 会话描述：`operationId`、`nodeId`、`resourceType`、`itemId`、`duration`、`requestedYield`、`expectedYield` | [start](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L139) |
| `completed`、`interrupted` | GatheringSystem | 会话描述加结算结果：`ok`、`committed`、`code`、`accepted`、`nodeRemaining`、`toolBroken`、`risk` | [_finish](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L313-L324) |
| `riskTriggered` | GatheringSystem | 结算结果加命中的风险：`id`、`type`、`message`、`payload` | [_finish](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L320-L322) |
| `summoned`、`completed`、`expired`、`destroyed` | GatheringPuppetSystem | 傀儡描述：`puppetId`、`nodeId`、`operationId`、`duration`、`backlashDamage`、`position`。取消时发出调用方给出的原因 | [summon](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L105)、[destroyActive](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L132-L144) |
| `productionStarted` | ProductionSystem | `operationId`、`stationId`、`recipeId`、`duration`、`outputs` | [start](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L215-L229) |
| `productionReady` | ProductionSystem | 工单描述加 `pending: true`：`stationId`、`recipeId`、`status`、`elapsed`、`duration`、`progress` | [_finish](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L357-L366) |
| `productionCompleted` | ProductionSystem | `stationId`、`recipeId`、`outputs`、`qualityMultiplier`、`operationId`、`experienceResult` | [commitOutput](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L263-L281) |
| `productionFailed`、`productionCancelled` | ProductionSystem | `stationId`、`recipeId`、`refundCosts`、`operationId` | [_refundAndClose](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L412-L431) |

示例游戏把其中一部分转换成下列事件。发布代码归「三国张角剧情场景流程」，事件表达的事实属于本上下文。

| 事件 | 通道 | 载荷要点 | 发送位置 |
|---|---|---|---|
| `gathering.completed` | 应用事件，经命令网关提交 | 采集完成，或被打断但已有部分产出时发布。载荷是采集终态事件的完整内容，操作 id 为 `application:gathering.completed:` 加采集操作 id | [handleGatheringEvent](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L124-L139) |
| `gatheringRisk` | 触发器事件，直接调用触发系统的 `fire` | `riskId`、`riskType`、`nodeId` | [SanguoSceneCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L150-L156) |
| `production.completed` | 应用事件，每件产物一条 | `stationId`、`recipeId`、`itemId`、`quantity`、`outputs`、`source`（值为 `craft`） | [_publishProductionCompleted](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js#L2094-L2111) |
| `production.failed` | 应用事件 | `stationId`、`recipeId`、`reason` | [_collectProduction](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js#L2061-L2067) |
| `production.` 加回调事件名，例如 `production.productionReady` | 触发器事件 | 生产系统回调的载荷 | [trigger](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L254-L270) |

### 消费的领域事件

三个系统都不按事件名订阅事件。外部事实经两种方式进入本上下文：装配器注册的战斗伤害回调，它调用 `interruptByDamage` 中断采集，并把傀儡的死亡转交给傀儡系统，见 [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L403-L410)；以及宿主每帧调用的 `update`。

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| 采集（GatheringSystem） | `start`、`update`、`interrupt`、`interruptByDamage`、`describe`、`isActive`、`isActiveFor`、`isOwnedBy`、`getActivePlayer`、`getActiveActor`、`setEffectResolver`、`setSettlementPolicy`、`serialize`、`deserialize` | `start` 的拒绝码有 `gatheringBusy`、`invalidTarget`、`nodeDepleted`、`outOfRange`、`toolRequired`、`stateRequired`。`interruptByDamage` 按半数产量结算 |
| 傀儡（GatheringPuppetSystem） | `configure`、`initializeCharges`、`canSummon`、`summon`、`update`、`handleDamage`、`destroyActive`、`cancelActive`、`describe`、`serialize`、`deserialize`、`dispose` | `canSummon` 的拒绝码有 `puppetUnavailable`、`puppetLocked`、`gatheringBusy`、`noPuppetCharges`、`invalidTarget` |
| 生产（ProductionSystem） | `registerRecipes`、`getRecipe`、`getStationRecipes`、`previewStart`、`start`、`update`、`commitOutput`、`cancel`、`retryRefund`、`captureRuntime`、`restoreRuntime`、`serialize`、`validateSerialized`、`deserialize` | `start` 的拒绝码有 `invalidInput`、`operationIdConflict`、`stationUnavailable`、`stationDestroyed`、`stationMismatch`、`recipeNotAllowed`、`stationBusy`、`proficiencyRequired`、`materialsRequired`、`unknownMaterialDefinition` |
| 进度条与配方界面 | GatheringProgressPresenter 的 `handleEvent`、`render`、`clear`、`dispose`；RecipeSelectionView 的 `open`、`setSnapshot`、`close`、`setBusy`、`handleInput`、`render` | 进度条消费 `started`、`progress`、`completed`、`interrupted`，按归属名区分来源。配方界面只投影快照，确认时经 `onCommand` 发出带 `workstationId` 与 `recipeId` 的 `selectRecipe`，关闭时发出 `close` |

### 状态修改通道

下列状态由系统或场景回调直接修改，不经过命令网关。

| 状态 | 修改方式 | 位置 |
|---|---|---|
| 背包 | 采集结算把产物加入背包，操作 id 为采集操作 id 加 `:settle`。生产开工用 `batchRemove` 预扣，取消与失败用 `batchAdd` 退还。两者都调用注入的库存事务服务 | [采集结算](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L242-L245)、[预扣](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L184-L191) |
| 资源节点与工具 | 结算时直接写组件的 `remaining` 与 `depleted`，采空时调用 `beginDepletion` 写入消失与刷新时间戳。声明了耐久的工具同时减 1 耐久 | [节点与工具](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L250-L258) |
| 剧情状态 | 结算政策的提交与回滚回调直接读写黑板，例如累计采集量、声望、矿坑状态 | [SanguoSceneCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L43-L62)、[S09RefugeeFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09RefugeeFlow.js#L466-L491) |
| 熟练度 | 采集经验由场景在采集完成后提交，类型为 `gathering`。生产经验由 `commitOutput` 提交，类型为配方的 `kind` | [grantGatheringProficiency](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L72-L84)、[ProductionSystem.js](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L257-L262) |
| 生产工单 | 只保存在生产系统的内存表中，经快照提供者入档 | [serialize](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L318-L340) |

下列写入经过命令网关，由场景代码发起：

- 应用事件：`gathering.completed`、`production.completed` 与 `production.failed` 都经 `scene.publishApplicationEvent` 提交。
- 生产产物入库：场景提交 `craft.production.` 加配方 id 的状态事务，库存动作为 `batchAdd`，操作 id 为工单操作 id 加 `:output`；提交成功后才调用 `commitOutput`，见 [_collectProduction](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js#L2050-L2092)。营地民夫的工单是例外，按 CampFoundationFlow 中的注释，其产物直接写入营地仓库，见 [CampFoundationFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js#L2108-L2113)。
- 检查点：生产系统在工单建立、完成或关闭时请求一次检查点，由场景的营建检查点流程执行，见 [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L506)。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| scene.runtime | 宿主 | 装配器创建三个系统与进度条，登记为 `gameplay.gathering`、`gameplay.gatheringPuppet`、`gameplay.production`、`gameplay.gatheringProgress`。采集与傀儡由帧管线直接调用 `update`，生产由登记项的更新钩子驱动；帧管线还负责采空节点的刷新与下架；快照提供者 `gameplay.production` 登记到运行时。见 [创建](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L358-L400) 与 [帧驱动](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L221-L239) |
| command.transaction | 事务通道 | 本上下文的系统不直接调用命令网关。采集完成与生产结果由场景提交为应用事件，生产产物由场景提交状态事务，见第 4 节 |
| items | 上游 / 下游 | 依赖库存事务服务预览、扣除、加入与退还物品。节点定义的产出物品、配方的输入与输出都必须指向物品定义 |
| equipment | 上游 / 下游 | 工具查找使用工具类型到生活技能槽的映射 `TOOL_SLOT_BY_TYPE`，并读取装备组件的对应槽位与主手槽，见 [_findTool](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L367-L385) |
| progression | 上游 / 下游 | 采集时长与傀儡充能读取效果解析器的规则 `gather.duration`、`gather.puppetCharges` 与已解锁技能 `gathering_puppet`，见 [GatheringPuppetSystem.js](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L46-L58)；生产读写熟练度系统，见 [ProductionSystem.js](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L474-L486) |
| animation | 上游 / 下游 | 采集开始时用工具键解析函数 `weaponKeyOf` 写入手持工具覆盖，由骨骼状态映射器显示，见 [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L135) |
| input.platform、ui.framework、ecs、engine.kernel | 上游 / 下游 | 分别提供界面提示与手柄导航读取、界面元素基类、组件基类、随机源 |
| town | 上游 / 下游 | 工位来自营建结构定义的 `stations`。默认的工位解析只认状态为 `completed` 且耐久大于 0 的结构，工位本身归对方定义 |
| game.story | 上游 / 下游 | 本上下文是供给方。示例场景提供结算政策、采集事件的后处理与生产工单的开工和领取，并直接使用配方选择界面 |
| narrative | 领域事件 | `gathering.completed` 被触发器与任务目标 `gather.item` 消费；`production.completed` 被任务目标 `craft.item` 与触发器消费，见 [ObjectiveTypeRegistry.js](file:///d:/yijian18-engine/src/systems/quest/ObjectiveTypeRegistry.js#L80-L90) 与 [trg_s02_steward_craft](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/triggers.json#L3996-L4002)；`gatheringRisk` 与 `production.` 开头的触发器事件交给触发器匹配 |
| editor.library | 创作 | 内容库编辑器提供「资源节点」类别，见 [LibraryEditor.js](file:///d:/yijian18-engine/editor/LibraryEditor.js#L99-L105)。配方没有编辑器类别 |

## 6. 数据契约

### 定义

规范模型都定义在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js)。

| 模型常量 | 模型 id | 关键字段，星号表示必填 | 位置 |
|---|---|---|---|
| `RESOURCE_NODE_DEFINITION_SCHEMA` | `resourceNodeDefinition` | `name`*、`resourceType`*（五个可采集资源键之一）、`itemId`、`remaining`*、`maxRemaining`*、`yieldPerGather`*（不小于 1）、`gatherDuration`*、`interactionRadius`*、`requiredToolType`、`gatherYieldRange`、`harvestYieldRange`、`refreshDays`*、`refreshMode`、`refreshIntervalSeconds`、`guardUnitIds`*、`riskEvents`、`damageRatio`*。附加校验：`remaining` 不能大于 `maxRemaining` | [#L360-L407](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L360-L407) |
| `RESOURCE_NODE_RISK_EVENT_SCHEMA` | `resourceNodeRiskEvent` | `id`、`type`*、`chance`*、`message`、`payload`。不接受未声明的字段 | [#L333-L343](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L333-L343) |
| `RESOURCE_NODE_HARVEST_YIELD_RANGE_SCHEMA` | `resourceNodeHarvestYieldRange` | `min`*、`max`*，均不小于 1，且 `min` 不能大于 `max`。不接受未声明的字段 | [#L345-L357](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L345-L357) |
| `RECIPE_SCHEMA` | `recipe` | `name`*、`station`*、`inputs`*、`outputs`*（元素为 `itemId` 与 `quantity`）、`duration`、`experience` 与 `requiredProficiency`（以种类名为键的数值映射）、`wage`（数值映射，键为 `copper`）、`kind`（`craft`、`forge`、`repair` 之一）、`quality`、`failure`、`tags` | [#L163-L181](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L163-L181) |
| `RESOURCE_NODE_SCHEMA` | `resourceNode` | 存档用的节点状态：`id`、`resourceType`*、`remaining`*、`refreshDays`*、`refreshMode`、`refreshIntervalSeconds`、`refreshElapsedSeconds`、`guardUnitIds`*、`damageRatio`*、`sceneId`、`position` | [#L310-L331](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L310-L331) |

内容库条目按 [GAME_PROJECT_LIBRARY_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L983-L1005) 绑定模型：`resourceNodes` 用 `resourceNodeDefinition`，`recipes` 用 `recipe`。`RESOURCE_NODE_SCHEMA` 只被 [CHECKPOINT_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L699) 的 `resourceNodes` 字段引用，仓库中没有找到运行时用它校验节点序列化结果的调用。

工程文件中的相关数据：

- 内容库 [library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L3705-L4169)：
  - `resourceNodes`（第 3705 到 3919 行，七条）：除模型字段外，还带有表现字段 `imageId`、`sprite`、`sortYOffset` 与状态准入字段 `requiredState`（苹果丛为 `climbing`），它们不在模型内。节点组件只读取 `gatherYieldRange`；`harvestYieldRange` 由尸体运行时在敌人首次转为尸体时使用，见 [SceneCorpseRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js#L105-L115)。
  - `recipes`（第 3920 到 4169 行，八条）：`station` 取 `station.workshop.carpenter`、`station.forge.anvil`、`station.tannery`、`station.camp.bowyery` 四个值；`wage` 写作 `copper` 加数量；`experience` 与 `requiredProficiency` 以 `craft` 或 `forge` 为键。
- 工位定义在 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L617-L668) 的 `construction.definitions[].stations[]`，条目含 `id`、`kind`、`name`、`recipes`、`workerSlots`。
- 产物事务在 [commands.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/commands.json#L2206-L2333)，共八条 `craft.production.` 加配方 id 的定义，类型为 `state.transaction`，库存动作为 `batchAdd`。
- 熟练度类型在 game.project.json 的 `progression.proficiency.types`，目前只定义了 `construction` 与 `gathering`，见 [第 215 到 244 行](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L215-L244)。

### 运行时状态

- 资源节点：`serialize()` 输出 `schemaVersion`、`resourceType`、`itemId`、`remaining`、`maxRemaining`、`yieldPerGather`、`gatherYieldRange`、`gatherDuration`、`requiredToolType`、`requiredState`、`refreshDays`、`refreshProgressDays`、`refreshMode`、`refreshIntervalSeconds`、`refreshElapsedSeconds`、`disappearAtMs`、`refreshAtMs`、`guardUnitIds`、`riskEvents`、`damageRatio`、`depleted`，见 [ResourceNodeComponent.js](file:///d:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js#L110-L134)。示例游戏在采集场景快照时对每个节点实体调用它；读档时由放置运行时调用 `deserialize` 写回组件，见 [SanguoSceneStateFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L37-L44) 与 [ScenePlacementRuntime.js](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L1096-L1103)。
- 采集系统：`serialize()` 输出 `schemaVersion`、`nextOperationSequence` 与 `completedOperations`，后者最多保留 256 条成功结果。会话本身不序列化，读档后没有进行中的采集，见 [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L61-L80)。
- 傀儡系统：`serialize()` 输出 `chargesRemaining`、`nextSequence` 与 `active`。装配器没有为它登记快照提供者，见 [GatheringPuppetSystem.js](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L176-L183)。
- 生产系统：快照段 `gameplay.production` 的形状是 `{schemaVersion: 1, pending: [], operations: []}`。`pending` 的条目含 `stationId`、`recipeId`、`characterId`、`operationId`、`status`、`elapsed`、`duration`、`reservedCosts`、`reservedItems`、`failure`、`qualityMultiplier`、`cancelReason`；`operations` 的条目含 `operationId`、`fingerprint` 与 `result`，见 [ProductionSystem.js](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L318-L340)。这一段不是必需段：旧档缺少时放行，内容不可用时告警并跳过，见 [快照提供者](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L104-L123)。

### 创作文档

- 资源节点在内容库编辑器的「资源节点」类别中编辑，新增条目使用固定模板，见 [LibraryEditor.js](file:///d:/yijian18-engine/editor/LibraryEditor.js#L99-L105)。场景编辑器可以把资源节点定义作为引用型放置物放进场景，放置物的 `overrides` 会覆盖库定义后再生成实体，见 [PlacementSpawner.js](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L480)。
- 配方、工位的允许清单与产物事务没有专用的编辑界面，直接修改对应的 JSON 文件。

## 7. 扩展点

**新增一种资源节点**

1. 确认资源键。`resourceType` 只能使用五个可采集资源键。需要新的资源键时修改 [RESOURCE_IDS](file:///d:/yijian18-engine/src/data/ResourceIds.js#L22)，`coin` 会被自动排除在节点类型之外。
2. 在 `library.json` 的 `resourceNodes` 中新增条目，必填字段见第 6 节。产出物品 `itemId` 必须指向已有的物品定义；`requiredToolType` 必须是某个物品定义声明的 `toolType`，否则候选规则校验报告引用错误，见 [CandidateRuleValidator.js](file:///d:/yijian18-engine/src/core/validation/CandidateRuleValidator.js#L281-L294)。
3. 配置行为。随机产量写 `gatherYieldRange`，风险事件写入 `riskEvents`。需要定时刷新时把 `refreshMode` 设为 `timed` 并填写 `refreshIntervalSeconds`。需要状态准入时写 `requiredState`，并在装配器的 `stateCheckers` 中登记同名的校验函数，目前只有 `climbing`，见 [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L365-L368)。
4. 放进场景。添加 `kind` 为 `resourceNode` 的引用型放置物并指向该定义，见 [PlacementSpawner.js](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L601-L605)。尸体类节点在敌人定义的 `corpse.resourceNode` 中声明，由尸体运行时挂上组件，见 [SceneCorpseRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js#L89-L91)。
5. 校验位置。内容库条目在工程装载时按 `GAME_PROJECT_LIBRARY_SCHEMA` 绑定的模型校验，引用关系由候选规则校验器检查。

**新增一个配方**

1. 在 `library.json` 的 `recipes` 中新增条目。`id`、`name`、`station`、`inputs`、`outputs` 必填，`inputs` 与 `outputs` 的元素由 `itemId` 与正数 `quantity` 组成；`kind` 取 `craft`、`forge`、`repair` 之一。
2. 把配方 id 加入 game.project.json 中目标工位的 `recipes` 清单。工位没有声明清单时不限制配方；声明了清单而配方不在其中时，开工返回 `recipeNotAllowed`，见 [_stationAllows](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L468-L472)。
3. 在 `commands.json` 中新增 `craft.production.` 加配方 id 的状态事务，产物条目与配方的 `outputs` 对应。场景按这个规则拼接命令 id。
4. 检查熟练度类型。配方的 `kind` 需要出现在 `progression.proficiency.types` 中；类型不存在时等级恒为 0，要求等级大于 0 的配方无法开工，经验也不会发放。示例工程目前没有定义 `craft` 与 `forge`，因此要求 `craft` 等级 1 的木盾配方无法开工。
5. 登记与校验。`recipes` 是标准注册表类别之一，见 [Registry.js](file:///d:/yijian18-engine/src/core/Registry.js#L50-L57)。示例工程在装配时把整张表交给 `registerRecipes`，条目非法或 id 重复时装配抛错，见 [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L915-L920)。输入物品在开工时检查是否存在，缺失返回 `unknownMaterialDefinition`；没有找到对输出物品 id 与工位 id 的装载期引用校验。

**新增系统**

采集或生产类的新系统写成普通类，由装配器在登记计划中登记。需要每帧推进时，在登记项上提供 `updateHook`，写法见 [生产系统的登记](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1453-L1465)。需要入档的状态实现 `serialize`、`validateSerialized` 与 `deserialize`，再用 `registerSnapshotProvider` 登记快照提供者，写法见 [createProductionSnapshotProvider](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L104-L123)。

## 8. 不变式与红线

- 同一时刻只有一条采集会话，重复开始返回 `gatheringBusy`；执行者离开起点超过 2 像素即中断，且不给产出。见 [start](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L82-L83) 与 [update](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L154-L167)。
- 受击中断按半数产量结算；傀儡到期或被摧毁时中断采集，并对玩家造成反噬伤害。见 [interruptByDamage](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L176-L178) 与 [destroyActive](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js#L132-L144)。
- 产量与风险判定都用以操作 id 为种子的确定性随机源，同一操作重放时结果一致；风险事件只在采集成功完成时判定。见 [_rollSessionYield](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L143-L152) 与 [_resolveRisk](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L326-L357)。
- 工具只需持有即可使用，查找顺序为生活技能槽、主手槽、背包。声明了耐久的工具在耐久为 0 时不可用，未声明耐久的工具视为永久可用。见 [_findTool](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L359-L385)。
- 采集开始时写入手持工具覆盖并停止执行者的移动；结束时必须清除覆盖，否则工具会一直显示在手上。见 [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L135-L138) 与 [_finish](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L313-L317)。
- 尸体类节点采空时不打消失时间戳，它的衰减由尸体运行时负责。采空节点的下架必须在实体循环之外统一执行，因为下架会销毁实体并改写实体集合。见 [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L252-L253) 与 [SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L224-L239)。
- 生产系统不发放产物。材料在开工时预扣，预扣失败不建立工单。失败时只返还材料，工钱不退；失败档位为 `destroy_materials` 时不返还任何东西。见 [文件头注释](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L13-L21) 与 [_fail](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L368-L386)。
- 工单建立、完成或关闭时立即请求一次检查点；检查点失败只告警，不回滚已扣的材料。见 [_requestCheckpoint](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L607-L628)。
- 读档只重建工单与预扣凭证，不重放扣料事务；产物入库后工单才关闭，因此同一工单不会被重复结算。见 [快照提供者](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L96-L122)。
- 采集系统最多记住 256 条已完成的操作结果，生产系统默认也是 256 条，超过后淘汰最早的。见 [_rememberCompletedOperation](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L304-L311) 与 [_remember](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L640-L644)。
- 生产系统的事件回调抛错时只告警，不影响生产结果。见 [_emit](file:///d:/yijian18-engine/src/systems/ProductionSystem.js#L646-L652)。

## 9. 相关规格与规则文档

- [01-production-forging.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/01-production-forging.md)：第 3.2 节的三件套模型与规则 2（预扣与退还）、规则 3（提交走命令）；第 3.5 节的失败三档；第 4.1 节的生产作业状态机；第 5.1 节的配方表示例。该文档是设计稿，与代码不一致之处以代码为准，差异见本文第 6 节与第 7 节。
- [m1-implementation/spec.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/m1-implementation/spec.md)：D6 规定产物提交命令命名为 `craft.production.` 加配方 id；D11 说明配方没有编辑器界面，工位入口以场景操作 `openProductionStation` 暴露。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：第 3.5 节定义任务目标类型 `gather.item`，它以 `gathering.completed` 事件加 `itemId` 作为匹配条件。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：第一工程原则要求功能与架构的取舍以执行效率为先；「美术资源」一节要求内容定义写稳定的 `imageId`。

<!-- AUTO-INVENTORY:START -->
### 模块清单（7 个，1,806 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [ResourceIds.js](file:///d:/yijian18-engine/src/data/ResourceIds.js) | 41 |  |  | 资源键常量（单一来源） |
| [ResourceNodeComponent.js](file:///d:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js) | 162 | ResourceNodeComponent<Component> | updateRefresh, revokeDepletion, serialize, deserialize | 资源节点纯数据组件；采集规则由 GatheringSystem 处理 |
| [GatheringPuppetSystem.js](file:///d:/yijian18-engine/src/systems/GatheringPuppetSystem.js) | 228 | GatheringPuppetSystem | configure, initializeCharges, canSummon, summon, update, handleDamage, destroyActive, cancelActive … | 采集傀儡领域状态机 |
| [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js) | 395 | GatheringSystem | setEffectResolver, setSettlementPolicy, isActive, isActiveFor, isOwnedBy, getActivePlayer, getActiveActor, serialize … | 单活动采集会话；库存、节点与工具只在结算点提交 |
| [ProductionSystem.js](file:///d:/yijian18-engine/src/systems/ProductionSystem.js) | 656 | ProductionSystem | registerRecipes, getRecipe, getStationRecipes, previewStart, start, update, commitOutput, cancel … | 通用生产领域系统 |
| [GatheringProgressPresenter.js](file:///d:/yijian18-engine/src/ui/GatheringProgressPresenter.js) | 88 | GatheringProgressPresenter | handleEvent, render, clear, dispose | GatheringProgressPresenter - 世界空间头顶动作进度表现 |
| [RecipeSelectionView.js](file:///d:/yijian18-engine/src/ui/RecipeSelectionView.js) | 236 | RecipeSelectionView<UIElement> | open, setSnapshot, close, setBusy, handleInput, render | 只投影工作站配方快照并发出选择命令，材料与库存结算由调用方拥有 |

### 代码依赖（按 import 计数）

- 上游：「输入与平台适配」(3)、「ECS 内核」(1)、「引擎内核与注册表」(1)、「动画与骨骼」(1)、「装备与强化」(1)、「UI 框架」(1)
- 下游：「场景运行时」(4)、「ECS 内核」(2)、「物品、背包与掉落」(1)、「引擎内核与注册表」(1)、「三国张角剧情场景流程」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `resourceNode`（RESOURCE_NODE_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`resourceType*`(enum(wood\|iron\|food\|herb\|stone))、`remaining*`(integer)、`refreshDays*`(integer)、`refreshProgressDays`(integer)、`refreshMode`(enum(none\|timed))、`refreshIntervalSeconds`(number)、`refreshElapsedSeconds`(number)、`guardUnitIds*`(array)、`damageRatio*`(number)、`sceneId`(string)、`position`(object) |

### 内容数据
- 内容库 `resourceNodes`（7 条）：野果丛(node.wild_berry)、苹果丛(node.apple_thicket)、野狼尸体(node.wolf_carcass)、枯木(node.dry_wood)、野生草药(node.wild_herb)、受损粮仓散粮(node.s09_granary_food)、宛城铁矿(node.s05_iron_ore)
- 内容库 `recipes`（10 条）：削制木箭(recipe.wood_arrow)、拼装木盾(recipe.wooden_shield)、打制铁斧(recipe.iron_axe)、鞣制皮革(recipe.leather)、熔炼铁锭(recipe.iron_ingot)、打制铁箭头(recipe.iron_arrowhead)、攒制铁箭(recipe.iron_arrow)、制作木弓(recipe.camp_bow)、制造运输车(recipe.craft_convoy)、制作马具(recipe.harness)
<!-- AUTO-INVENTORY:END -->
