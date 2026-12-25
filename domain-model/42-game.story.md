# 三国张角剧情场景流程（game.story）

> 层：游戏玩法层｜示例游戏的场景基类五件套与数据驱动的世界场景，S01–S14 各场景的剧情协调器，以及游戏侧的装配、命令路由、音频编排与存档参与者接线

## 1. 领域定义

示例游戏「三国张角传」不经过引擎的 main.js 与 GameEngine 启动：可玩内容只有一个运行时世界场景 [DataDrivenPrologueScene](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L109)，S01–S14 及子场景（如庇护所室内 S01-C01）都是它内部的世界格区块，历史剧情由 GameProject 的触发器与命令数据驱动。本上下文回答四个问题：引擎的通用场景能力如何装配成一个可玩场景；每个历史场景的流程由哪段代码编排；游戏专属的装配、命令路由和音频在哪里接线；存档参与者 `game` 如何在场景层实现。

**负责**

- 场景基类五件套（scenes/）：[BaseGameSceneSetup](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L122)（构造、进入顺序与存档参与者）、[BaseGameSceneBehaviors](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L105)（Runtime 初始化与 UI/物品/输入行为）、[BaseGameSceneGameplayHooks](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js#L20)（死亡/拾取/交互/锁定等玩法钩子）、[BaseGameScenePresentation](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScenePresentation.js#L24)（渲染与兼容转发）、[BaseGameScene](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScene.js#L22)（薄组合根）。
- [DataDrivenPrologueScene](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1412)：世界加载会话、区块流式投影、各协调器的装配。
- S01–S14 剧情协调器（systems/）：S01 生存与庇护所（S01S02Coordinator）、S02 军团救援/符水仪式/两场战斗（S02ArmyRescueCoordinator 及其子流程）、S03–S08 场景编排（S03S08Coordinator、S04RouteCoordinator、S05/S06/S07S08Coordinator）、S09 难民征召与攻城（S09RefugeeCoordinator）、S10 剧情检查点与营建（S10StoryCoordinator、S10ConstructionCoordinator）、S11–S14（S11S12Coordinator、S11S14SceneCoordinator、S13BattlePoolFlow、S13S14Coordinator）、七场战役装配（S03S14BattleCoordinator）。
- 游戏侧接线：[SanguoGameLoaderCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L30)（GameLoader 装配与触发器动作注册）、[SanguoDomainCommandFacade](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L21)（命令路由表）、[SanguoSceneCommandFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L231)（场景命令协调器）、[SanguoSceneLifecycleCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js#L24)（场景释放事务与帧编排）、[SanguoSceneStateFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L23)（S01–S14 场景状态组合：存档 scene 段采集/恢复、应用事件流转、玩家势力归属）、[S09AudioDirector](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09AudioDirector.js#L31) 与 [SanguoCombatSfxCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoCombatSfxCoordinator.js#L50)（音频编排）。
- 存档参与者 `game` 的采集、校验与恢复（见第 6 节）。

**不负责**

- 任务图、触发器、对话、教程、黑板与场景事件的语义，归「任务、触发、教程与对话」（narrative）。EndingFlowCoordinator、Act1Config 等示例模块也划在那边；本上下文只调用它们并把玩法回调翻译成事件。（对象与行为分离，2026-12-12 用户裁定：storyState 的主写入者 SanguoSceneStateFlow 归本上下文——它是剧情场景流程，不是任务编排语义。）
- 战斗、物品、军团、军需、营建、采集等领域系统的规则本身，归各自的玩法上下文。本上下文只装配参数、转发命令、消费回调。
- 命令网关、事务与操作账本的语义，归「命令、事务与事件总线」；帧管线、系统装配、区块流式与场景基类 Scene，归「场景运行时」；GameLoader 本身归「引擎内核与注册表」。

**上游与下游**：代码依赖覆盖所有玩法上下文与大部分平台层（清单见文末），是全仓库依赖最重的上下文；代码上没有下游（没有模块 import 本上下文）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 场景基类五件套 | 继承链 BaseGameScene → Presentation → GameplayHooks → Behaviors → Setup → Scene。Setup 管构造与进入顺序，Behaviors 管 Runtime 与 UI/输入行为，GameplayHooks 管玩法钩子，Presentation 管渲染与兼容转发，BaseGameScene 只留生命周期入口 | [BaseGameScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScene.js#L13) | 运行时对象 |
| 世界场景（DataDrivenPrologueScene） | 唯一运行时世界场景；进入顺序由 ProjectWorldIndex 的 entrySceneId 决定，S01–S14 是区块 | [构造器](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L127) | 运行时对象 |
| 剧情协调器（SceneFlowCoordinator 子类） | 以场景投影为 this 的方法对象；不拥有领域状态，也不修改 Scene 原型 | [S03S08Coordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S08SceneFlow.js#L352) 等 | 运行时对象 |
| 流程模块（普通类协调器） | 持有 scene 引用的普通类，可含子流程：S01S02Coordinator、S02ArmyRescueCoordinator（内含 S02RitualFlow、S02BattleFlow、PlayerConvoyFlow）、S03S14BattleCoordinator、S11S12Coordinator、S13S14Coordinator、S04RouteCoordinator、S13BattlePoolFlow | [S02ArmyRescueCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L84) | 运行时对象 |
| 装配协调器 | 把 GameLoader 接到场景：创建 SceneGameLoaderBridge、登记触发器动作与 campaignContent 权威服务 | [SanguoGameLoaderCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L68) | 运行时对象 |
| 命令路由表 | `[commandType, operation, handler]` 三元组表，把 canonical 命令转调场景协调器方法，未命中返回 unknownCanonicalOperation | [SanguoDomainCommandFacade.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L25-L155) | 运行时对象 |
| 场景命令协调器 | 采集结算政策、采集熟练度、普攻意图与不可逆选择的组合，路由到各场景协调器 | [SanguoSceneCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L17-L228) | 运行时对象 |
| 场景生命周期协调器 | Demo 系统的初始化、帧通知、模态输入分发、释放事务与最高层渲染 | [SanguoSceneLifecycleCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js#L24-L39) | 运行时对象 |
| 剧情状态（storyState） | 黑板键 `variables.storyState` 的冻结快照；写入一律克隆-合并-写回。语义归 narrative，本上下文是主要写入者与消费者 | [写入示例](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1395-L1410) | 存档 authority.campaignContent |
| 场景状态 | context.world/services 的运行时投影与区块动态状态；存档 scene 段由 DataDrivenPrologueScene 委托 SanguoSceneStateFlow 采集 | [captureSceneSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1912-L1918) | 存档 data.game.scene |
| 协调器实例状态 | 流程模块的字段（busy、pending、会话进度）；不入档，读档后从 storyState 事实恢复 | [S02RitualFlow 头注释](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js#L49-L51) | — |
| 将领切换操控（switchGeneral） | 指挥面板点击将领格=切换操控任意将领（张角/招募将领/玩家本体）；附身与切换是同一状态机——附身态先 releaseCommander 清剧情态再统一切换。被切换者自动小兵化（挂 SquadMember formationIndex90 + registerUnit + AI 激活听军团命令），新操控者走 bindPlayer 总绑定并把 faction 幂等归一 ally（玩家方参照，血条分色/AI 索敌/AOE 过滤基准）；操控者倒地/阵亡自动切回本体；随档 `storyState.controlledGeneralId` 读档每秒幂等恢复；releaseCommander 释放张角即收容归营（入军团 formationIndex89 + hold 驻守稻草铺旁锚点） | [switchGeneral](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L2037)、[releaseCommander](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L2175) | `storyState.controlledGeneralId` |
| 乞讨孩童→黄巾小信众换人与旧档迁移 | 两个不同 NPC（用户裁定）：入教即换位——提交 s02BeggarJoined/s02YellowChildSpawned 两事实 → 孩童 tombstone 永久离场 → 黄巾小信众（enemy.s02_yellow_child，ally/yellow_turban）在孩童原位生成并入编；改名链旧档由每秒补扫幂等迁移（_migrateLegacyYellowChild）：新 NPC 在旧实体当前位置生成，过户优先级=本会话实时背包/装备/账本>存档 generals 段（旧 entityId S02-relief-child 显式过户）>默认空包，旧实体 unregisterUnit+离场；实体不在场时只补事实+远程墓碑防双生成 | [_joinBeggarChild](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js#L474)、[_migrateLegacyYellowChild](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js#L660) | `storyState.s02BeggarJoined` / `storyState.s02YellowChildSpawned` |
| 触发器事件 | 直接调触发系统 fire/fireAndWait 的事件，由 when 条件匹配的触发器消费 | [fireSceneEnterTriggers](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L46-L66) | game.project.json triggers |
| 应用事件（applicationEvent） | 经 `scene.applicationEvent` 命令提交后由通知总线分发，触发器与任务图双分发 | [publishApplicationEvent](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L156-L174) | 事件账本 |
| 教程信号（tutorial signal） | `tutorialFlow.notify` 的信号（jumpPerformed、gatheringCompleted），不是领域事件 | [SanguoSceneCommandFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L159) | — |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 场景组合根 | BaseGameScene / DataDrivenPrologueScene | GameSceneRuntime 是场景有状态能力的唯一生命周期 owner；释放只走 `_disposeSceneResources` 一次（`_sceneResourcesDisposed` 守卫），exit 由 SceneLifecycleCoordinator 逆序执行；WorldReadyGate 就绪前渲染只画加载背景 | [_disposeSceneResources](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScenePresentation.js#L391-L449) |
| 存档参与者 game | BaseGameSceneSetup.captureSaveState | 产品档的叙事状态只存 authority 段，出现 content 字段即 `duplicateAuthorityState`；版本字段或场景 ID 不匹配即 `incompatibleSave`；possession 期间玩家段始终采集稳定主角引用；运行中 Trigger 拒绝捕获（`scenarioExecutionBusy`） | [captureSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L648-L760)、[validateSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L762-L855) |
| S04 路线事务 | S04RouteCoordinator | 只拥路线领域事务：提交先写 storyState 再建检查点，任一步失败回滚草稿；已提交路线幂等，另一条被拒（routeLocked） | [commit](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S04RouteCoordinator.js#L77-L129) |
| S11/S12 阶段状态 | S11S12Coordinator | `state {schemaVersion:1, s11, s12}` 可序列化，validateSerialized 校验刺杀波次计数与城门 deadline；领域提交全部经注入的账本/战斗/检查点端口 | [类定义](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S11S12Coordinator.js#L23-L56) |
| 命令路由表 | SanguoDomainCommandFacade.routes | 不保存业务状态、不生成 operationId；以 `commandType:operation` 为键精确匹配；rescue/vehicle/ending 未命中路由时回落协调器的 executeXxxCommand | [execute](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L158-L174) |

## 4. 领域事件与命令

### 发布的领域事件

触发器事件（直接调触发系统的 fire / fireAndWait）：

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `sceneEnter` | `{ sceneId }`，fireAndWait 等待编排完成 | [SanguoGameLoaderCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L46-L66) |
| `interact` | `{ target }`，NPC 交互转发 | [DataDrivenPrologueScene](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L218-L230) |
| `campfireLit` / `campfireExtinguished` | `{ sceneId }` | [营火服务回调](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L206-L212) |
| `playerMoved` / `panelOpen` | 教程渐进事件源 | [observeTutorialEventSources](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js#L350-L370) |
| `itemUsed` / `gainedPopupClosed` | 物品使用与获得弹窗清空 | [BaseGameSceneBehaviors](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L402)、[#L464](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L464) |
| `enterRegion` | `{ regionId }`，S02 搬运完成（regionId 归触发器数据所有） | [S02ArmyRescueFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L1461-L1468) |
| `armyMarchArrived` | 军团剧情行军抵达终点 | [S02ArmyRescueFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L1564-L1568) |
| `gatheringRisk` | `{ riskId, riskType, nodeId }` | [SanguoSceneCommandFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L150-L156) |
| `construction.*` / `production.*` / `vehicle.*` / `vehicleLogistics.*` / `mannedStructure.*` | 玩法系统回调按「前缀.事件名」派发 | [configureSharedClassEffects](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L254-L270) |

应用事件（经 publishApplicationEvent 提交 `scene.applicationEvent`，提交后才分发）：

- `gathering.completed`：采集完成原子投影，载荷带稳定 operationId。[SanguoSceneCommandFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L124-L140)
- 军需家族事件：supply、convoy、companion、armyOrder、logistics、cityAdmin、battleSettlement、battleEntry、reputation 各系统的 `onEvent` 经 publishGameplayEvent 转发，事件名由对应系统生成。[configureSharedClassEffects](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L286-L301)
- 触发器 when 事件回流：triggerApplicationEventPublisher 把触发器监听的事件经命令网关提交回通知总线，形成触发器/任务图双分发。[SanguoGameLoaderCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L86-L104)

### 消费的领域事件

- `triggerStart`：只用于打印触发器执行日志。[SanguoGameLoaderCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L173-L176)
- 应用事件桥的 onContentEvent：转给 SanguoSceneStateFlow.handleApplicationEvent（本上下文）与 questSystem.consumeTaskEvent；onAuxiliaryEvent 处理 `item.gained`（入包弹窗）与教程信号。[DataDrivenPrologueScene](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1232-L1279)

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| 物品与应用事件意图 | submitItemIntent、publishApplicationEvent | 经命令网关提交，operationId 自动生成 | 
| 存档参与者 game | captureSaveState、validateSaveState、restoreSaveState | 场景层实现，SnapshotManager 的唯一产品参与者 |
| 检查点与自动存档 | requestAutoSave、requestCheckpointLoad | 切换场景与业务流程触发，失败不吞掉 |
| 六种领域命令 | SanguoDomainCommandFacade.execute | `scenario/battle/rescue/construction/vehicle/ending.command` 按 payload.operation 路由 |
| 触发器动作 | s01Survival、reputation.adjust、buildingNpc.execute、warSupply.applyLoss、army.form、s09Encounter.recordOutcome | [registerGameLoaderActions](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L546-L743) 内注册 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 场景运行时 scene.runtime | 宿主 | 五件套创建 GameSceneRuntime、两个管线、装配器、SceneLifecycleCoordinator 与 WorldReadyGate；区块流式由 DataDrivenPrologueScene 建立会话并在投影回调里接线 |
| 引擎内核与注册表 engine.kernel | 上游 / 下游 | SceneGameLoaderBridge 创建 GameLoader 加载 game.project.json；装配 onReady（接命令网关、登记权威服务、应用主角定义）由本上下文提供 |
| 任务、触发、教程与对话 narrative | 领域事件 | 本上下文发布第 4 节的触发器与应用事件，触发器与任务图消费 |
| 任务、触发、教程与对话 narrative | 上游 / 下游 | 上游：SceneFlowCoordinator 基类与 TutorialSystem/DialogueSystem/QuestTransactionService 等系统的实例由场景基类创建；下游：任务事实对账 reconcileTaskFacts 在本上下文执行 |
| 命令、事务与事件总线 command.transaction | 事务通道 | DataDrivenPrologueScene 把六种 `*.command` 与 `state.transaction`、`scene.applicationEvent` 处理器登记到命令网关；Facade 是 DomainCommandService 的端口实现 |
| 存档与快照 save | 上游 / 下游 | 对方提供快照协议；本上下文实现参与者 game 并调用 requestAutoSave 触发定时与切换场景存档 |
| 战斗与技能 combat | 上游 / 下游 | S03S14BattleCoordinator 用 SceneBattleRuntime/BattleSessionFacade 装配七场战役；S02/S13/S09 兵力池补员复用 BattlePoolReserve |
| 军团与大地图战争 war.army | 上游 / 下游 | 军团战略指令、名册与 LegionPanel 的接线在 S02ArmyRescueFlow；companionRule/armyOrders 配置由装配协调器投影给对方系统 |
| 军需、运输与遭遇 logistics | 上游 / 下游 | WarSupplyLedger、PlayerConvoyFlow 归对方；warSupply.applyLoss 触发器动作经它核销粮草与兵力 |
| 建设与城镇治理 town | 上游 / 下游 | BuildingNpcFlow、CampFoundationFlow 归对方；S10ConstructionCoordinator 驱动 ConstructionSystem 并把工事效果投影进战役定义 |
| 大地图与行军 world.map | 上游 / 下游 | SanguoWorldRuntimeCoordinator、SanguoSceneNavigationFlow 归对方；RegionCoordinator 的校验/提交/回滚委托给它 |
| 世界、地形与移动 world.scene | 上游 / 下游 | 区块地形由 Scene1Terrain 创建（createTerrain 回调）；放置点生成与空间交互经 ScenePlacementRuntime、SceneWorldInteraction 等场景服务 |
| 角色、NPC 与实体生命周期 character | 上游 / 下游 | DemoPlayerFactory 与 PortraitsConfig 归对方；玩家创建/继承走 ScenePlayerLifecycle，任务归属固定稳定主角引用 |
| 物品、采集、装备 items / production / equipment | 上游 / 下游 | 物品意图、拾取弹窗、采集结算政策与装备回调经本上下文转发；SanguoSceneCommandFlow 把采集投影为结局隐藏输入 |
| 表现与输入 presentation / ui.framework / render / input.platform | 上游 / 下游 | 音频编排消费 AudioManager；SanguoSceneLifecycleCoordinator 调度模态层与 renderPostPipeline；输入绑定经 SceneInputBindings |
| 编辑器基础设施 editor.infra | 上游 / 下游 | 装配时注入 SanguoZhangjiaoContentPolicy 内容政策 |

## 6. 数据契约

- 定义：没有。本上下文没有规范模型，也不拥有工程文件的顶层键。读取的定义归其它上下文：剧情数据（triggers、quests、dialogues、commands 等）归 narrative；battles、rescues 归 combat 与 logistics。S03S14BattleCoordinator 在 initialize 时从 `gameLoader.project` 取七个战役与四个救援定义并克隆入 Map（[initialize](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S14BattleCoordinator.js#L66-L79)），缺配置直接抛错。
- 运行时状态：
  - 存档参与者 `game`（`data.game`）：campaignId 为常量 `sanguo-zhangjiao-s01-s14`、schemaVersion 为 5（[常量](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L104-L105)）；currentSceneId 必须匹配 `^S(0[1-9]|1[0-4])(-C\d{2})?$` 正则。player 段采集 transform、stats（32 个字段清单）、inventory、ledger（战略物资账本）、equipment；generals 段按 getLegionGenerals 导出非操控将领的随身背包；tutorial、dialogue、authority、scene 各一段（[captureSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L648-L760)）。scene 段由 DataDrivenPrologueScene 委托 SanguoSceneStateFlow（narrative）采集。
  - 跨大区回滚草稿：`captureSaveState({ includeAuthority:false })` 以 content 段携带 GameLoader.serialize 结果，读回时 `restoreTriggers:false` 消费（[captureSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L669-L694)）。
  - S11/S12 阶段状态：S11S12Coordinator.serialize 的 `{schemaVersion:1, s11, s12}`。
  - 剧情状态 storyState：黑板冻结快照，本上下文按「克隆-合并-写回」追加键——教程完成（tutorialsCompleted）、教学高亮熄灭（onboardingDismissed）、采集结局隐藏输入（endingInputs）都在此落档；事实写入的正式通道是 canonical `state.transaction` 命令（commands.json 定义），项目级触发器动作（如 s09Encounter.recordOutcome）是例外通道。
- 创作文档：没有，剧情编排是代码。数据驱动的部分——Act1Config、Act*Data.json 与 project/*.json——由 GameLoader 在装配链（engine.kernel 的启动链第 2–8 步）读取；battles/rescues 等配置由各协调器从装配结果投影，本上下文不直接解析工程文件。

## 7. 扩展点

1. 新增一个剧情场景（SXX）：世界格与场景数据在场景编辑器/大地图定义（归 world.map 与 world.scene）；新协调器写成 SceneFlowCoordinator 子类或普通类，在 [DataDrivenPrologueScene 构造器](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L492-L518) 创建并挂到 context.services；每帧更新在 [updateAfterBase](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js#L190-L222) 按 currentSceneId 分支接入；对外入口进命令路由表。两条时序红线见 [11-scene.runtime 第 8 节](file:///d:/yijian18-engine/domain-model/11-scene.runtime.md)：① `updateAfterBase` 在输入清帧之后执行，需要读鼠标点击沿的逻辑挂 `onFramePhase(FramePhase.AFTER_SCENE)` 钩子（按 runtime 实例懒注册），不得在 update 里直读；② 协调器创建于场景构造器，早于 `enter()` 建 sceneRuntime，构造期调用 `scene.sceneRuntime.onFramePhase` 会静默失效。
2. 新增一个场景命令：在 [SanguoDomainCommandFacade 路由表](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L25-L155) 加一行 `[commandType, operation, handler]`；触发器要监听的应用事件类型追加到 [triggerWhenApplicationEventTypes](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L105-L113)。
3. 新增触发器动作：在 [registerGameLoaderActions](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L546-L743) 里 `triggerSystem.registerAction`；生成/移除放置点等空间动作走 registerSceneTriggerActions 共享入口；动作内不得嵌套提交同 stateId 的 state.transaction（见第 8 节）。
4. 新增一段音频编排：场景默认 BGM 走 sceneData.audio.bgm（SceneBgmDirector，本上下文创建并 syncScene）；场景专属编排在 [initializeEnteredRuntime](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js#L41-L114) 创建专属 director；战斗/移动音效映射在 [SanguoCombatSfxCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoCombatSfxCoordinator.js#L33-L48) 的 DEFAULT_EVENT_CUES，项目级覆盖写在 game.project.json 的 `audio.events`；S09 专属 cue 表在 S09AudioDirector。
5. 新增一段持久化剧情事实：在 commands.json 定义 state.transaction 写入点，触发器或场景命令经它写 storyState；读档恢复由 reconcileTaskFacts（任务事实对账）与触发器重放完成，流程模块只保留会话状态。

## 8. 不变式与红线

- Runtime 是唯一生命周期 owner：`_disposeSceneResources` 只执行一次，重复调用 no-op；`exit` 先 super.exit 再 `lifecycleCoordinator.exit({synchronous:true})`（[BaseGameScene.exit](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScene.js#L35-L38)）。
- 存档采集与校验必须纯：captureSaveState/validateSaveState 只读状态；「要不要写档」的守卫（运行中 Trigger 抛 `scenarioExecutionBusy`）显式在采集入口（[captureSaveState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L678-L691)）。
- 产品存档不得在 AuthoritySnapshot 外重复保存叙事状态：validateSaveState 发现 `data.content` 即报 `duplicateAuthorityState`；跨大区回滚草稿是唯一例外（requireAuthority=false）。
- possession（剧情附身）期间，存档玩家段永远采集 `context.player.entity` 稳定主角引用；任务 actorId 统一走 `_questActorId`，避免任务事件挂到被附身实体（[captureSaveState 注释](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L649-L651)）。
- `sceneEnter` 触发器必须在加载屏隐藏后才 fireAndWait：编排触发器含等待对话/教程完成的步骤，加载页遮住画面时双方互相等待（[fireSceneEnterTriggers 注释](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L41-L45)）。
- 任务事实对账的合成 eventId 固定为 `reconcile:<definitionId>`，靠任务实例的 eventId 去重天然幂等（[reconcileTaskFacts](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L571-L576)）。
- 协调器不保存业务状态：领域写入统一提交 canonical command（S01S02Coordinator 头注释）；流程模块字段只是会话状态，读档后从 storyState 事实恢复。
- storyState 冻结不可扩展：写入一律克隆-合并-写回（引用替换），不得原地改（[_persistTutorialCompletion](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1347-L1351)）。
- 命令 operationId 幂等：剧情事实按 `story:<definitionId>:<序号>`，应用事件按 `application:<类型>:<源 operationId>`；S01S02Coordinator 用 sequenceBootNonce 防止重载后操作账本冲突（[构造器注释](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js#L87-L89)）。
- 触发器动作里不得嵌套提交同 stateId 的 state.transaction（同锁自等死锁），这类结算改走项目级触发器动作（buildingNpc.execute、army.form 的注册注释）。
- 战斗补员单位是运行态不入档：S02BattleFlow 与 S13BattlePoolFlow 用 EntityFactory 直接重建，不写 canonical placement 账本（[S02BattleFlow 头注释](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02BattleFlow.js#L22-L24)）。

## 9. 相关规格与规则文档

- [s01-s02-story-revision.md](file:///d:/yijian18-engine/.trae/rules-archive/s01-s02-story-revision.md)：S01 狼斗两段式与 S02 荒村冲突的修订与删除清单，涉及 S01S02Coordinator 的钩子清理与任务链接取条件。
- [s02-rescue-campaign-design.md](file:///d:/yijian18-engine/.trae/rules-archive/s02-rescue-campaign-design.md)：S02 五幕全流程（乞讨冲突/军队救援/扎营/围剿/行军），§10 的施粥招兵与规模裁剪直接约束 S02ArmyRescueCoordinator、S02RitualFlow、S02BattleFlow。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：§13–§15、§17 军团战略化/一张名册/兵力池/S02 将领层与附身，接线落点在 S02ArmyRescueFlow 与装配协调器。
- [scene-path-library-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-path-library-design.md)：S02 剧情路径库，army.march 的 routeId 引用链。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第零章存档硬规则与第一章采集树——captureSaveState、game 参与者与 duplicateAuthorityState 的出处。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：第 2.1/3.4 节说明事实对账 reconcileTaskFacts 的由来与任务编译产物（questTaskDefinitions）的注入点。
- [.trae/specs/military-supply-strategy/](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/) 下的 [10-s02-quest-rework.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/10-s02-quest-rework.md)、[11-s02-persecution-uprising.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/11-s02-persecution-uprising.md)、[14-s02plus-realignment.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/14-s02plus-realignment.md)：S02 任务链 v2、问罪举事与二段重构的现行裁定；[s02-m3-camp-raid-possession/tasks.md](file:///d:/yijian18-engine/.trae/specs/s02-m3-camp-raid-possession/tasks.md) M3-0 记录存档采集点改为稳定主角引用的结论。

<!-- AUTO-INVENTORY:START -->
### 模块清单（30 个，22,937 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BaseGameScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScene.js) | 80 | BaseGameScene<BaseGameScenePresentation> | update, render, exit, eventTargetFlash, flashEventTarget | 场景薄组合根 |
| [BaseGameSceneBehaviors.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js) | 885 | BaseGameSceneBehaviors<BaseGameSceneSetup> | initializeUIPanels, onItemUsed, submitItemIntent, publishApplicationEvent, getItemLifecycleProjection, seedItemLifecycleProjection, onItemGained, onEquipmentChanged … | BaseGameScene - 游戏场景基类 |
| [BaseGameSceneGameplayHooks.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js) | 304 | BaseGameSceneGameplayHooks<BaseGameSceneBehaviors> | removeDeadEntities, handlePickupClick, enqueueInteract, resolvePlayerDefeatResolution, resolvePlayerRespawnPosition, onPlayerDefeatResolved, isPlayerActionLocked, isPlayerMovementLocked … | 通用场景玩法兼容钩子 |
| [BaseGameScenePresentation.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScenePresentation.js) | 486 | BaseGameScenePresentation<BaseGameSceneGameplayHooks> | startTransition, isTransitioning, transitionPhase, resetTransition, updateTransition, renderTransition, handleUIClick, handleTeleport … | 场景表现与兼容转发层；不拥有领域状态或生命周期 owner |
| [BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js) | 1499 | BaseGameSceneSetup<Scene> | configureSceneBattleFlows, getBattleFlowByScene, getBattleFlowById, getBattleFlows, setSceneManager, setSystemMenuCallback, openSystemMenu, setUiChromeHidden … | BaseGameScene - 游戏场景基类 |
| [DataDrivenPrologueScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js) | 2220 | DataDrivenPrologueScene<BaseGameScene> | getPanoramaOverlay, setProgressionBootstrap, renderWorldMapBaseLayer, notifyOnboardingControlActivated, enter, update, handleBasicAttackIntent, canPerformBasicAttack … | DataDrivenPrologueScene - 数据驱动 S01–S14 世界场景 |
| [S01S02SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js) | 2712 | S01S02Coordinator | openShelterChest, handleShelterChestCommand, openStash, closeStash, handleStashCommand, enterShelter, leaveShelter, markBackpackOpened … | 玩家储物箱（2026-12-10 用户裁定） |
| [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) | 3574 | S02ArmyRescueCoordinator | update, prepareCampSiteProjection, getDecreeSnapshot, executeDecreeAction, buyHarness, trainCavalry, enterCampSiteSelection, buyHorse … | S02ArmyRescueCoordinator - S02 废弃营地「山道救援」流程协调器（M4） |
| [S02BattleFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02BattleFlow.js) | 548 | S02BattleFlow | startRevolt, finishRevolt, startRaid, resumeRaid, update, defeat | S02BattleFlow - S02 两场战斗的刷兵逻辑（⑨ 起事 / 围剿） |
| [S02RitualFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js) | 874 | S02RitualFlow | step, servedCount, coinCount, believersCount, update | S02RitualFlow - 荒村符水/铜钱剑交互流程（v3 任务链 ⑤⑥） |
| [S03S08SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S08SceneFlow.js) | 362 | S03S08Coordinator<SceneFlowCoordinator> | travelToS03, checkS03Exit, startS04BocaiRescue, completeS04BocaiEvacuation, openS04RouteChoice | 逐帧护送判定（_updateS04BocaiEvacuation）会在目标进入撤离圈时先完成救援； |
| [S03S14BattleCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S14BattleCoordinator.js) | 810 | S03S14BattleCoordinator | initialize, settle, open, selectMode, update, getDefinition, getRescueDefinition, hasRescueDefinition … | 无 battleId→armyId 映射时回落到玩家（黄巾、非 AI）军团 |
| [S04RouteCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S04RouteCoordinator.js) | 132 | S04RouteCoordinator | getRoute, getCommittedRoute, validateOpen, validateSelection, commit | 只拥有路线领域事务；UI、场景传送和历史演出由调用方编排 |
| [S05SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S05SceneFlow.js) | 522 | S05SceneCoordinator<SceneFlowCoordinator> | prepareS05Mine, showS05MineStatus, completeS05MineRetreat, startS05ZhangManchengRescue, checkS05Exit |  |
| [S06SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S06SceneFlow.js) | 351 | S06SceneCoordinator<SceneFlowCoordinator> | startS06FieldConstruction, openS06DefenseChoice, completeS06Recall | 完工或旧铲损毁已结算 |
| [S07S08SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S07S08SceneFlow.js) | 419 | S07S08Coordinator<SceneFlowCoordinator> | commitS07DelayPoint, checkS07Exit, openS08RetreatChoice, completeS08Recall | 西华战略资源键 → 玩家可读名称（提示文案不直接显示内部键） |
| [S09AudioDirector.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09AudioDirector.js) | 87 | S09AudioDirector | syncScene, enter, playFeedback, leave, dispose | S09 音频编排器 |
| [S09RefugeeFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09RefugeeFlow.js) | 549 | S09RefugeeCoordinator<SceneFlowCoordinator> | acceptEnlistment, advanceGameDay, bindSiegeIntervention, failSiegeIntervention, installCitySummaryUI, installSupplyStatusUI, updateSupplyStatus, updateCitySummary … | 广宗攻城战规模（粮道三期） |
| [S10ConstructionFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S10ConstructionFlow.js) | 896 | S10ConstructionCoordinator<SceneFlowCoordinator> | startS10Construction, cancelS10Construction, repairS10Structure, mountS10ArrowTower, leaveS10ArrowTower, interactS10Structure, getCampPanelSnapshot, startFromCampPanel … | S10 拒马在战役场景里的实体障碍（2026-12-08 用户裁定 |
| [S10StoryFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S10StoryFlow.js) | 198 | S10StoryCoordinator<SceneFlowCoordinator> | commitS10ZhangJiaoDeath, acknowledgeS10TemporaryCamp, completeS10CampRelocation | B3 根据地 |
| [S11S12Coordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S11S12Coordinator.js) | 515 | S11S12Coordinator | reset, getState, serialize, validateSerialized, deserialize, startS11Rescue, advanceBeaconStage, completeS11GuardRally … | S11/S12 历史内容编排器 |
| [S11S14SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S11S14SceneFlow.js) | 1558 | S11S14SceneCoordinator<SceneFlowCoordinator> | executeRescueCommand, interactS11Horse, mountS11Horse, leaveS11Horse, useS12LadderEntry, burnS12Ladder, startS11Rescue, advanceRescueBeacon … | S11–S14 历史场景编排器 |
| [S13BattlePoolFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S13BattlePoolFlow.js) | 191 | S13BattlePoolFlow | start, update | B6 S13 精山兵力池 |
| [S13S14Coordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S13S14Coordinator.js) | 303 | S13S14Coordinator | resolvePostS12Target, commitS13Choice, normalizeEndingSnapshot, createEndingSnapshot, resolveResourceDivergence, commitResourceDivergence, selectConfiguredEnding, commitEnding | Demo 历史编排器；所有持久化、战果事务、检查点和演出均通过依赖注入 |
| [SanguoCombatSfxCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoCombatSfxCoordinator.js) | 167 | SanguoCombatSfxCoordinator | dispose | SanguoCombatSfxCoordinator - 战斗/技能/移动音效反馈协调器 |
| [SanguoDomainCommandFacade.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js) | 191 | SanguoDomainCommandFacade | execute | 《三国张角传》历史编排 Facade |
| [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js) | 798 | SanguoGameLoaderCoordinator<SceneFlowCoordinator> |  | 《三国张角传》的 GameProject 装配协调器 |
| [SanguoSceneCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js) | 276 | SanguoSceneCommandCoordinator<SceneFlowCoordinator> | prepareSceneGatheringSettlement, prepareGatheringSettlement, shouldForwardGatheringEvent, grantGatheringProficiency, handleGatheringEvent, resumeGatheringAfterReveal, handleBasicAttackIntent, canPerformBasicAttack … | 将已通过场景政策的采集原子投影为结局隐藏输入，失败可完整回滚 StoryState |
| [SanguoSceneLifecycleCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js) | 682 | SanguoSceneLifecycleCoordinator<SceneFlowCoordinator> |  | 《三国张角传》的场景生命周期领域编排 |
| [SanguoSceneStateFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js) | 748 | SanguoSceneStateFlow<SceneFlowCoordinator> | applyAllegianceFaction, isSiegeInvitationAwaiting, handleSiegeInvitationCommand | Demo-owned S01–S14 scene state composition. The coordinator deliberately owns |

### 代码依赖（按 import 计数）

- 上游：「任务、触发、教程与对话」(38)、「场景运行时」(30)、「战斗与技能」(22)、「UI 框架」(18)、「角色、NPC 与实体生命周期」(18)、「世界、地形与移动」(18)、「物品、背包与掉落」(17)、「表现配置、特效与音频」(15)、「军需、运输与遭遇」(12)、「输入与平台适配」(11)、「渲染」(10)、「军团与大地图战争」(10)、「引擎内核与注册表」(9)、「建设与城镇治理」(9)、「大地图与行军」(6)、「角色成长」(5)、「ECS 内核」(4)、「效果与状态」(4)、「装备与强化」(3)、「命令、事务与事件总线」(3)、「存档与快照」(2)、「动画与骨骼」(2)、「资源与清单」(2)、「采集与生产锻造」(1)、「编辑器基础设施」(1)
- 下游：无

### 事件字面量（启发式提取）

- 发布：`construction`、`gainedPopupClosed`、`gatheringCompleted`、`itemUsed`、`jumpPerformed`、`mannedStructure`、`panelOpen`、`playerMoved`、`production`、`vehicle`、`vehicleLogistics`
- 监听：无
<!-- AUTO-INVENTORY:END -->
