# 场景运行时（scene.runtime）

> 层：引擎平台层｜玩法系统的宿主：系统的登记与生命周期归属、帧更新与渲染的编排顺序、区块流式加载、场景与大区切换

## 1. 领域定义

本引擎的系统没有基类，容器按方法名推断每个系统的更新与释放钩子。「场景运行时」回答四个问题：谁创建、持有并释放这些系统；它们每帧按什么顺序更新和绘制；世界很大时应该加载哪些区块；怎样从一个场景或大区切换到另一个而不留下半初始化的状态。

**负责**

- 系统的登记、更新调度与释放：SceneSystemContainer、GameSceneRuntime。
- 场景资源进入与退出的顺序：SceneLifecycleCoordinator、GameSceneContext、PausableClock；场景级资源（定时器、监听、清理函数、异步令牌）的登记与释放：SceneResourceScope。
- 帧更新的固定顺序与渲染的分层顺序：SceneFramePipeline、SceneRenderPipeline。
- 创建通用玩法系统并接线：SceneGameplaySystemAssembler；把 GameLoader 接入场景生命周期：SceneGameLoaderBridge。
- 区块流式加载：WorldStreamingManager、LoadedChunk、SceneStreamingRuntime、WorldReadyGate、SceneCameraBounds。
- 场景基类与切换：Scene、SceneManager、SceneTransitionFlow、RegionCoordinator、ChunkNavigator。
- 诊断与调试开关：SceneDiagnostics、RuntimeDebugWiring。
- 性能优化器 PerformanceOptimizer：由 SceneDiagnostics 创建。

**不负责**

- 玩法规则本身。装配器只创建战斗、移动、军团等系统并把它们登记到运行时，规则归各自的玩法上下文。
- 命令与事务的语义。GameSceneRuntime 在没有收到注入时会自建命令网关、本地权威适配、操作账本、提交后通知总线等对象并拥有它们，这些对象的行为归「命令、事务与事件总线」。
- 场景内容的解释。场景数据如何变成地形、放置物和碰撞归「世界、地形与移动」，世界索引与大区定义归「大地图与行军」。
- 具体剧情场景的编排，归「三国张角剧情场景流程」（game.story）。
- 引擎自带的演示场景 GameScene 及其演示数据源 MockDataService 也划在本上下文。该场景由 SceneManager 驱动，不使用场景运行时，见下文。

**上游与下游**

- 代码依赖上，装配器直接 import 了几乎所有玩法上下文的系统类，所以本上下文是这些上下文的代码下游；领域关系上本上下文是它们的宿主，见第 5 节。
- 下游是示例游戏的场景基类（game.story），它直接使用本上下文的运行时与两个管线。引擎自带的演示场景 GameScene 由 SceneManager 驱动，不使用运行时：它在 `enter` 中直接创建系统，在 `update` 中按固定顺序调用它们。

**运行方式**

场景的生命周期以示例游戏的场景基类为例：

1. 进入：`enter` 先创建 GameSceneRuntime 并调用它的 `enter`，再创建 SceneLifecycleCoordinator，把场景自身登记为第一个被跟踪的资源；然后调用装配器的 `initialize` 得到登记计划并应用到运行时，最后用 `registerSystem`、`onUpdate` 等补充登记。[BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L1075-L1092)、[应用登记计划](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L1173-L1176)
2. 更新与渲染：每帧调用 `SceneFramePipeline.run` 与 `SceneRenderPipeline.render`。渲染依次绘制世界层、屏幕层、模态层，最后调用场景的 `renderPostPipeline`。[SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js#L323-L372)
3. 退出：`exit` 调用协调器的同步退出，按进入顺序的逆序释放资源。[BaseGameScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScene.js#L35-L38)

帧更新的先后顺序（[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L52-L642)）：

1. 帧首：`beforeInput` 阶段，随后场景输入流程采集本帧输入。
2. 优先输入：`priorityInput` 阶段。跳跃与攀爬输入由输入流程经输入动作路由器在攻击之前统一消费；技能轮盘暂停世界时在这里返回。
3. 位移：更新武器瞄准角度后进入 `systems` 阶段，容器在这一阶段更新登记的系统；随后依次是能力与采集系统、逐个实体的 `entity.update`、攀爬执行器、跳跃、轻功、闪避、移动、实体间碰撞、地形碰撞、相机。
4. 战斗与玩法：敌人选中、AI、战斗、打坐、区域效果、装备、教程与对话、触发器计时、特效与粒子。
5. 收尾：对话输入、HUD 面板、死亡实体清理、小地图，然后是 `afterScene` 阶段，最后清空本帧输入。

输入边沿的生命周期（时序契约）：浏览器把按下事件投递在帧与帧之间，鼠标点击沿（`mouse.clicked` / `isMouseClicked()`）只在帧管线 `run` 的内部可见，帧尾的清帧把它清掉。每帧内与点击沿相关的固定顺序：

```
mousedown（帧间投递，InputManager 置 clicked=true）
  → beforeFrame：SceneInputFlow.beforeFrame → 输入动作路由器派发事件
    （E 键交互、拾取、采集取消、NPC 交互在这一层按优先级消费）
  → systems 阶段：移动（右键点击移动）、战斗选中、实体更新
  → UI 点击派发（worldInteraction.handleUIClick）：可见面板经 UIClickHandler
    消费点击并 markMouseClickHandled（clicked=false）
  → afterScene 帧钩子（onFramePhase(FramePhase.AFTER_SCENE)）：
    清帧前最后一个能读到点击沿的挂点（流式更新、尸体衰减、营地建造世界输入都挂这里）
  → inputFlow.flush() → runtime.flushInput() → inputManager.update()：
    清掉 clicked / clickedButton / handled，本帧点击沿消失
  → （帧管线 run 返回后）任何更新都读不到本帧的点击沿
```

因此读点击沿的更新代码只有两个合法位置：帧管线内部（系统阶段、UI 派发之后的场景阶段），或 `onFramePhase(FramePhase.AFTER_SCENE)` 钩子。示例游戏的场景基类把每帧拆成三层：`updateBeforeBase`（清帧前，点击沿存活）→ `super.update`（即 `SceneFramePipeline.run`，末尾清帧）→ `updateAfterBase`（清帧后，点击沿恒为 false）。`updateAfterBase` 层直接读 `mouse.clicked` 的代码永远收不到点击——2026-12-21 实锤并修复的三处：S02 扎营选址的左键钉住营心/右键取消（世界点击拆成 `CampFoundationFlow.handleWorldInput`）、军团待选指令的右键点地面确认（`_handlePendingCommand` 移出 update）、运输车左键点车开货舱（拆成 `PlayerConvoyFlow.handleWorldInput`），统一挂 AFTER_SCENE 钩子；钩子按 runtime 实例懒注册（[S02ArmyRescueFlow._ensureCampWorldInputHook](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L635-L652)、[PlayerConvoyFlow._ensureWorldInputHook](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/PlayerConvoyFlow.js#L74-L89)），因为协调器创建于场景构造器、早于 `enter()` 建 sceneRuntime，构造期注册会静默失效。模态输入层（`handleModalInput`，SceneInputFlow 的 `onModalInput` 出口）在 beforeFrame 执行，点击沿存活，不受此约束。

```
跨格切换（WorldStreamingManager.update）
  准备：并行准备九宫格中尚未加载的逻辑场景，并采集离中心超过 2 格的已加载区块的状态
  校验：草稿版本、大区和区块身份必须与当前一致
  提交：先逐个提交区块，再提交状态提供者；任何一步失败，就按相反顺序回滚已提交的部分
  收尾：整体替换已加载表与已保存状态表，然后释放被卸载的区块

跨大区切换（RegionCoordinator.switchTo）
  第一阶段：采集当前状态的草稿，创建影子会话并加载目标大区，校验目标
  第二阶段：提交目标；提交失败时用草稿恢复；成功后释放旧会话
```

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 场景（Scene） | 带 `enter`、`update`、`render`、`exit`、`handleInput` 生命周期方法的对象，`isActive` 为 true 时才会被更新 | [Scene.js](file:///d:/yijian18-engine/src/core/Scene.js#L24-L131) | 运行时对象 |
| 场景运行时（GameSceneRuntime） | 场景内有状态能力的唯一生命周期 owner，持有系统容器、输入路由器、快照管理器和命令权威组件 | [GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L48-L252) | 运行时对象 |
| 系统容器（SceneSystemContainer） | 以对象身份为边界的登记表，每个登记项记录名称、实例、归属、顺序值、阶段和各钩子的开关 | [SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L51-L89) | 运行时对象 |
| 归属（DependencyOwnership） | `OWNED` 表示容器负责释放该实例；`BORROWED` 表示借用的别名，容器永不释放 | [SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L13-L16) | 运行时对象 |
| 登记项（registration） | 容器中的一条记录。默认规则：OWNED 且实例有 `update` 方法时每帧调用；释放钩子依次取 `dispose`、`destroy`、`cleanup` 中最先存在的方法；BORROWED 默认不更新也不释放 | [SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L64-L87) | 运行时对象 |
| 登记计划（registration plan） | 装配器产出的纯数据，含 `id`、`registrations`、`projections`、`disposers`，由 `applyRegistrationPlan` 一次性登记并投影 | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L817-L821)、[applyRegistrationPlan](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L307-L343) | 运行时对象 |
| 投影（projection） | 把系统实例写到场景上下文的分组和场景的同名字段上。两个管线读取场景上下文，场景字段只是兼容投影 | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L13-L18) | 运行时对象 |
| 场景上下文（GameSceneContext） | 场景运行状态的显式分组：input、camera、runtime、systems、player、ui、world、presentation、services、lifecycle、entities | [GameSceneContext.js](file:///d:/yijian18-engine/src/core/scene/GameSceneContext.js#L104-L123) | 运行时对象 |
| 帧令牌（frame token） | 每帧开始时生成的冻结对象。同一帧令牌下，每个阶段和每个登记项最多执行一次 | [beginFrame](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L461-L465) | 运行时对象 |
| 帧阶段（FramePhase） | 钩子的执行时机：`beforeInput`、`priorityInput`、`systems`、`afterScene`、`postScene` | [GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L40-L46) | 运行时对象 |
| 顺序值（order） | 登记项的排序值。同一阶段内按 order 升序更新，容器销毁时按 order 降序释放 | [SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L167-L173)、[destroy](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L230-L244) | 运行时对象 |
| 模拟时钟（PausableClock） | 单调、可暂停的时钟，暂停期间 `now()` 保持不变 | [PausableClock.js](file:///d:/yijian18-engine/src/core/scene/PausableClock.js#L13-L50) | 运行时对象 |
| 资源作用域（SceneResourceScope） | 统一管理场景定时器、监听器、清理函数和异步令牌的有效期，`createToken` 与 `isCurrent` 用来丢弃过期的异步结果 | [SceneResourceScope.js](file:///d:/yijian18-engine/src/core/scene/SceneResourceScope.js#L87-L93) | 运行时对象 |
| 已加载区块（LoadedChunk） | 一个逻辑场景在世界中的一格，持有场景数据、空间投影、实体和动态状态 | [LoadedChunk.js](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L27-L65) | 运行时对象与存档 |
| 九宫格 | 以玩家所在格为中心的 3×3 格，流式管理器保证这九格对应的逻辑场景处于已加载状态 | [_getNeededChunks](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L175-L194) | 运行时对象 |
| 状态提供者（state provider） | 为区块附加动态状态的插件，必须提供 `capture`，可以附带校验与两阶段恢复方法 | [registerStateProvider](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L120-L132) | 存档中每个区块的 `providers` 段 |
| 世界就绪门（WorldReadyGate） | 汇合若干必需资源的闸门，默认等待 `terrains` 与 `placements`，带超时 | [WorldReadyGate.js](file:///d:/yijian18-engine/src/core/scene/WorldReadyGate.js#L14-L38) | 运行时对象 |
| 大区切换协调器（RegionCoordinator） | 跨大区的两阶段协调器：影子加载并校验目标，然后提交并释放旧会话 | [RegionCoordinator.js](file:///d:/yijian18-engine/src/core/scene/RegionCoordinator.js#L18-L22) | 运行时对象 |
| 场景过渡（SceneTransitionFlow） | 黑幕渐入、显示文字、切换场景三段式转场的状态机与绘制，不认识 SceneManager | [SceneTransitionFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneTransitionFlow.js#L11-L22) | 运行时对象 |

## 3. 实体、值对象与聚合

「场景有状态能力的唯一生命周期 owner」的含义：场景里需要释放的有状态对象（系统、输入处理器、命令处理器、快照提供者、清理函数）都登记到 GameSceneRuntime 一处，场景退出时由它释放自己拥有的对象，借用的对象保持不动。下面的聚合按这一职责划分。

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 系统登记 | SceneSystemContainer | 名称唯一，重名必须显式调用 `replace`；同一对象身份只能被一个 OWNED 登记项拥有；BORROWED 登记项永不被释放；同一帧令牌下每个登记项和每个对象身份只更新一次 | [SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L51-L89)、[updateFrame](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L193-L208) |
| 场景有状态能力 | GameSceneRuntime | 未注入的权威组件由运行时自建并拥有；通知总线必须使用运行时的逻辑时钟；命令网关与权威端口必须指向同一权威；`dispose` 幂等，释放后拒绝任何登记 | [GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L105-L251)、[#L181-L183](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L181-L183)、[#L571-L581](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L571-L581) |
| 场景生命周期 | SceneLifecycleCoordinator | 只能在 idle 状态登记；进入按（order、sequence）升序执行，任一步失败就逆序释放已进入的资源并进入 failed 状态；退出是唯一出口，严格逆序，重复调用无操作；同步退出遇到返回 Promise 的释放器会报错 | [SceneLifecycleCoordinator.js](file:///d:/yijian18-engine/src/core/scene/SceneLifecycleCoordinator.js#L31-L51)、[enter](file:///d:/yijian18-engine/src/core/scene/SceneLifecycleCoordinator.js#L85-L110)、[exit](file:///d:/yijian18-engine/src/core/scene/SceneLifecycleCoordinator.js#L112-L159) |
| 场景运行状态 | GameSceneContext | 必须由组合根注入 SceneEntityStore，上下文不创建第二份实体所有权；`resetTransient` 原地清空各分组，已持有的引用不失效 | [GameSceneContext.js](file:///d:/yijian18-engine/src/core/scene/GameSceneContext.js#L104-L123)、[#L144-L160](file:///d:/yijian18-engine/src/core/scene/GameSceneContext.js#L144-L160) |
| 帧更新 | SceneFramePipeline | 场景未激活或已暂停时不更新；转场进行到显示文字或切换场景的阶段时提前返回；输入清帧固定在正常帧的末尾 | [SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L92-L96)、[#L150-L158](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L150-L158)、[#L613-L618](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L613-L618) |
| 帧阶段调度 | GameSceneRuntime.runFramePhase | 运行时未激活或已释放时不执行；同一阶段在同一帧令牌下只执行一次；钩子抛错只告警，不中断同阶段的其它钩子 | [GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L471-L524) |
| 流式状态 | WorldStreamingManager | 一个大区内唯一的流式状态权威；一个逻辑场景只保存一份已加载或已保存的状态；区块的身份、尺寸、偏移和 footprint 必须与世界索引一致；跨格切换按准备、校验、提交进行，提交失败时逆序回滚 | [WorldStreamingManager.js](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L61-L64)、[commitPrepared](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L499-L586) |
| 已加载区块 | LoadedChunk | 提交前的校验必须同步完成；NPC 位置以减去区块原点的局部坐标保存；动态状态的版本必须等于 1 | [LoadedChunk.js](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L217-L235)、[#L318-L322](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L318-L322)、[#L337-L342](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L337-L342) |
| 流式运行时 | SceneStreamingRuntime | 热替换草稿按 preparing、prepared、committed 等状态推进，每个动作只在特定状态下有效；提交、回滚、终结之前都确认原区块仍是当前区块，否则返回 superseded | [SceneStreamingRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneStreamingRuntime.js#L287-L311)、[#L352-L463](file:///d:/yijian18-engine/src/core/scene/SceneStreamingRuntime.js#L352-L463) |
| 世界就绪 | WorldReadyGate | 状态在 pending、ready、rejected、timedOut、disposed 之间单向变化；任一必需项被拒绝立即终止；超时计时器托管给资源作用域 | [WorldReadyGate.js](file:///d:/yijian18-engine/src/core/scene/WorldReadyGate.js#L55-L94) |
| 跨大区切换 | RegionCoordinator | 同一时刻只允许一次切换；只有提交开始后才需要回滚；返回值只包含可序列化的字段 | [RegionCoordinator.js](file:///d:/yijian18-engine/src/core/scene/RegionCoordinator.js#L44-L106) |
| 模拟时钟 | PausableClock | `now()` 单调不减：暂停期间保持不变，恢复后扣除暂停的时长 | [PausableClock.js](file:///d:/yijian18-engine/src/core/scene/PausableClock.js#L24-L45) |
| 场景资源 | SceneResourceScope | 只能释放一次。释放时先让守卫回调与异步令牌失效，再取消全部定时器，最后按登记的逆序执行清理函数，每个清理函数只执行一次 | [dispose](file:///d:/yijian18-engine/src/core/scene/SceneResourceScope.js#L105-L122) |

资源作用域管理四类东西：定时器（`setTimeout` 与 `clearTimeout`）、事件监听（`listen`，目标需要支持 `addEventListener`，或者 `on` 与 `off`）、清理函数（`track` 与 `add`）、带有效期的回调与异步令牌（`guard`、`createToken` 与 `isCurrent`）。示例游戏在场景释放事务里先调用运行时的 `invalidate`，由它注销运行时自己创建的作用域并触发释放：[GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L63-L70)。

## 4. 领域事件与命令

### 发布的领域事件

本上下文用两种通道对外发布事实。

应用事件经场景的 `publishApplicationEvent` 进入命令网关，提交之后才会分发：

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `item.dropped` | `entityId`、`groundId`、`definitionId`、`quantity`、`position`、`reason`（`enemyLoot` 或 `downedDrop`） | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L265-L273)、[#L1839-L1846](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1839-L1846) |
| `city.battleResult` | 战斗结果对象；仅当场景中没有城战系统接管结果时才发布 | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1123-L1132) |

触发器事件直接调用触发系统的 `fire` 或 `fireAndWait`，由 when 条件匹配的触发器消费：

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `sceneEnter` | `{ sceneId }`；等待触发器执行完毕，失败时抛出错误码为 `sceneEnterTriggerFailed` 的异常 | [SceneGameLoaderBridge.js](file:///d:/yijian18-engine/src/core/scene/SceneGameLoaderBridge.js#L106-L114) |
| `dialogueEnd` | `{ id }` | [SceneGameLoaderBridge.js](file:///d:/yijian18-engine/src/core/scene/SceneGameLoaderBridge.js#L172-L180) |
| `dialogueChoice` | 对话选项的载荷；等待触发器执行完毕 | [SceneGameLoaderBridge.js](file:///d:/yijian18-engine/src/core/scene/SceneGameLoaderBridge.js#L182-L189) |
| `jump.landed`、`jump.relocate.landed` | 落地信息；后者带 `entity`、`from`、`to` | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L186-L193) |
| `jump.big`、`jump.double` | `entity`，前者另带 `distance` | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L212-L227) |
| `playerSpecialFaint` | `rescueType`、`sceneId` | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L668-L673) |

另外 `attackPerformed` 与 `climbPerformed` 是发给教程系统的信号，不是领域事件。

### 消费的领域事件

没有按事件名订阅的领域事件。本上下文通过回调接收其它系统的事实，例如 SceneGameLoaderBridge 注册对话系统的 `onEnd` 回调，装配器注册跳跃落地、击杀、玩家死亡等回调，再把它们转换成上面的事件。

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| 登记（GameSceneRuntime） | `registerSystem`、`provide`、`applyRegistrationPlan`、`get`、`addDisposer` | 登记系统与清理函数，按名称取回实例 |
| 扩展接线（GameSceneRuntime） | `registerCommandHandler`、`registerInputHandler`、`registerSnapshotProvider`、`onUpdate`、`onFramePhase` | 登记命令处理器、输入处理器、快照提供者与帧内钩子，返回值可以用来注销 |
| 帧与生命周期（GameSceneRuntime） | `enter`、`beginFrame`、`runFramePhase`、`flushInput`、`captureCheckpoint`、`restoreCheckpoint`、`attachWorldStreaming`、`invalidate`、`dispose` | 帧阶段调度、检查点、流式加载的挂接与释放 |
| 装配（SceneGameplaySystemAssembler） | `initialize`、`configureAbilities`、`configureSharedSystems` | 分别产出 gameplay-core、gameplay-ability、gameplay-shared 三份登记计划 |
| 两个管线 | `SceneFramePipeline.run`、`SceneRenderPipeline.render` | 示例场景的 `update` 与 `render` 直接转调这两个方法 |
| 流式加载 | `configureRegion`、`registerStateProvider`、`update`、`serialize`、`validateSerialized`、`deserialize`、`unloadAll`；`SceneStreamingRuntime` 的 `prepare`、`initialize`、`prepareLoadedSceneData`、`syncProjection` | 前七个是 WorldStreamingManager 的方法 |
| 切换 | `SceneManager.registerScene`、`switchTo`、`startTextTransition`；`RegionCoordinator.switchTo`；`ChunkNavigator.teleport`；`SceneTransitionFlow.start` | 注册场景、切换场景、跨大区切换、区块传送、黑屏转场 |
| 生命周期与调试 | `SceneLifecycleCoordinator` 的 `register`、`enter`、`track`、`exit`；`applySceneRuntimeConfig`、`toggleSceneDebugPanel` | 资源的进入与退出，调试开关 |
| 资源作用域（SceneResourceScope） | `setTimeout`、`clearTimeout`、`listen`、`guard`、`track`、`add`、`trackDisposer`、`createToken`、`isCurrent`、`getLifecycleSnapshot`、`dispose` | 场景资源的登记与释放 |

装配器还通过 `registerCommandHandler` 登记了数十个场景级命令处理器，例如 `item.repair`、`unit.order`、`convoy.dispatch`、`city.recruit`、`battle.entry.join`。命令的语义归各玩法上下文；同一个命令类型重复装配时，装配器先撤销旧句柄再登记。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| character、world.scene、combat、ai、items、equipment、production、progression、logistics、war.army、town、effects、network.social | 宿主 | 装配器 import 这些上下文的系统类，在场景进入时创建、接线并登记到运行时；运行时决定它们的更新时机，并在场景退出时释放它们。本上下文不定义它们的规则 |
| game.story | 上游 / 下游 | 本上下文是供给方。示例游戏的场景基类创建 GameSceneRuntime 与 SceneLifecycleCoordinator，调用装配器并应用登记计划，并用两个管线作为 `update` 与 `render` 的实现 |
| engine.kernel | 上游 / 下游 | 双向依赖。GameEngine 创建 SceneManager 并注册场景；本上下文使用内核的日志、性能监控和 GameLoader |
| command.transaction | 上游 / 下游 | GameSceneRuntime 默认自建命令网关、本地权威适配、操作账本、状态版本、投影存储和提交后通知总线；装配器登记的命令处理器挂在这些对象上 |
| save | 上游 / 下游 | GameSceneRuntime 默认自建 SnapshotManager 并拥有资源作用域；快照提供者经 `registerSnapshotProvider` 登记 |
| ecs | 上游 / 下游 | 帧管线每帧对每个实体调用 `entity.update`，由此带动组件自身的更新 |
| world.map | 上游 / 下游 | 流式管理器依据 ProjectWorldIndex 与 Region 计算需要加载的区块；ChunkNavigator 按世界索引定位传送目标 |
| world.scene | 上游 / 下游 | LoadedChunk 把场景数据中的图层对象分拣为放置物、装饰、触发绑定等投影；地形对象的创建由宿主通过 `createTerrain` 注入 |
| input.platform | 上游 / 下游 | GameSceneRuntime 自建输入动作路由器，输入处理器经 `registerInputHandler` 登记 |
| render、presentation、ui.framework | 上游 / 下游 | 两个管线按固定顺序调用这些上下文的绘制与更新方法 |
| narrative | 领域事件 | 装配器与 SceneGameLoaderBridge 向触发系统发布 `sceneEnter`、`dialogueEnd`、`jump.landed` 等事件，由触发器消费 |
| narrative | 上游 / 下游 | GameSceneRuntime 默认自建任务图系统 TaskGraphSystem，任务图的语义归对方 |

## 6. 数据契约

- 定义：没有。本上下文没有规范模型，也不拥有工程文件的顶层键。它读取的定义归其它上下文：世界索引与大区归「大地图与行军」，场景数据中的图层与对象归「世界、地形与移动」。
- 运行时状态：
  - 流式状态快照：`WorldStreamingManager.serialize()` 返回 `{ schemaVersion: 2, regionId, current, chunks }`，`chunks` 的每个条目含 `schemaVersion`、`regionId`、`chunkId`、`sceneId`、`sceneNamespace`、`col`、`row`、`worldWidth`、`worldHeight`、`footprint`、`chunkState` 和 `providers`。[WorldStreamingManager.js](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L623-L638)
  - 区块动态状态：`chunkState` 的形状是 `{ schemaVersion: 1, pickedItems, killedEnemies, switches, npcPositions, placementState }`，其中 `npcPositions` 是减去区块原点后的局部坐标。[LoadedChunk.js](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L67-L76)
  - 快照提供者的键：`authority`、`worldStreaming`、`gameplay.armyStrategic`、`gameplay.production`、`gameplay.warLogistics`；后三者声明为非必需，旧档缺少这一段时不会拒档。
  - 运行时配置：场景上下文的 `runtime.config` 保存唯一的运行时配置，目前只使用其中的 `debug` 开关。
- 创作文档：没有，本上下文没有编辑器。编辑器提交的场景数据可以通过 `SceneStreamingRuntime.prepareLoadedSceneData` 热替换已加载的区块：调用方得到带 `commit` 与 `discard` 的草稿，提交成功后再得到 `rollback` 与 `finalize`。

## 7. 扩展点

向场景注册一个新系统并让它进入帧更新：

1. 系统写成普通类，可以带 `update(deltaTime)`，以及 `dispose`、`destroy`、`cleanup` 之一；容器按方法名识别这些钩子。
2. 登记方式二选一。单个登记调用 `scene.sceneRuntime.registerSystem(name, instance, options)`，示例见 [BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L1227-L1231)；批量登记在装配器的登记计划里追加 `{ name, instance, options }`，由 `applyRegistrationPlan` 统一登记并写投影。
3. 选择帧内时机，三选一。不关闭 `updateHook` 的 OWNED 登记项在 `systems` 阶段被调用，位置在能力系统与采集系统之前；`sceneRuntime.onUpdate(fn)` 在 `systems` 阶段之后执行；`sceneRuntime.onFramePhase(FramePhase.AFTER_SCENE, fn, name)` 在小地图刷新之后、输入清帧之前执行，流式加载更新、尸体衰减、死亡倒计时都挂在这里。
4. 声明归属。场景自己创建的实例用默认的 OWNED；引用别处拥有、场景退出后仍需存活的对象必须登记为 BORROWED，也可以用 `sceneRuntime.provide({ name: instance })`，否则容器销毁时会释放它。
5. 需要清理却没有释放方法的系统，用 `disposeHook` 指定，或者用 `sceneRuntime.addDisposer(fn, label)` 登记清理函数。`onUpdate`、`onFramePhase`、`registerInputHandler` 等方法的返回值就是注销函数。
6. 让管线读到它：把实例写入 `scene.context.systems`、`presentation` 或 `services` 的某个键。登记计划的 `projections` 做的就是这件事。
7. 按能力追加登记：处理命令用 `sceneRuntime.registerCommandHandler(commandType, handler)`；状态需要入档用 `registerSnapshotProvider(key, provider)`；随区块走的动态状态改用 `worldStreamingManager.registerStateProvider(id, provider)`，它的校验与采集必须是同步的。

登记阶段没有 schema 校验。容器在登记时拒绝重名、重复拥有同一对象身份、非法归属、空实例和已销毁的容器，错误经 `onError` 上报并返回 null；`applyRegistrationPlan` 遇到被拒绝的登记项时，会撤销本次已登记的项并抛错。

其它扩展入口：

- 新增场景：继承 Scene，用 `sceneManager.registerScene` 注册；`switchTo(name, data)` 先调用旧场景的 `exit`，再把 `data` 交给新场景的 `enter`。
- 新增一类区块动态状态：实现状态提供者并调用 `registerStateProvider`；提供 `commitRestore` 时必须同时提供 `rollbackRestore`。
- 新增一类场景对象：在 [_collectSceneProjection](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L98-L125) 的分拣中加入新的对象类型，目前分拣为放置物、装饰、触发绑定、效果区域、锚点和路段。
- 顺序值直接写数字，不要使用 `UpdateOrder` 常量，它只有定义和再导出，没有引用。现有登记项中，核心系统从 100 起，共享系统从 500 起，运行时自建的基础设施在 75 万以上。
- `phase: 'postScene'` 已经被装配器用于载具与载人建筑两项登记，但没有找到驱动这个阶段的调用，新系统不要依赖它。

## 8. 不变式与红线

- 名称在容器内唯一，重名登记被拒绝，必须显式调用 `replace`；同一对象身份不能被两个 OWNED 登记项拥有。[SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L57-L62)
- 借用的别名永不被当前容器释放；只有 OWNED 登记项在注销或销毁时调用释放钩子。[SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L216-L228)
- 系统、渲染与释放钩子抛错时由 `onError` 上报，不向外抛出，不影响同一帧的其它系统。[SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js#L175-L187)
- 帧管线只调用运行时的阶段入口，场景上的同名字段只是兼容投影，不参与生命周期调度。[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L103)
- 输入清帧固定在正常帧的末尾；转场提前返回的路径只释放输入帧。[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L613-L618)
- 读鼠标点击沿（`mouse.clicked` / `isMouseClicked()`）的更新代码必须在清帧之前执行：帧管线内部，或 `onFramePhase(FramePhase.AFTER_SCENE)` 钩子（清帧前最后一个挂点）。`inputFlow.flush()` 之后的更新（示例场景 `updateAfterBase` 层）读到的点击沿恒为 false，这类输入必须改为 AFTER_SCENE 钩子驱动，不得放在 `updateAfterBase` 直读。[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L637-L640)、[SceneInputFlow.flush](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js#L234-L239)、[GameSceneRuntime.flushInput](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L532-L538)
- 转场进行到显示文字或切换场景的阶段时暂停世界逻辑，避免在切换瞬间读到未初始化完成的状态。[SceneTransitionFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneTransitionFlow.js#L64-L71)
- 世界就绪门未就绪时，渲染管线只绘制加载背景，不进入相机投影。[SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js#L288-L298)
- 一个逻辑场景只能保存一份状态；区块的 worldOffset 只能应用一次，身份、尺寸与 footprint 必须与世界索引一致，否则抛错。[WorldStreamingManager.js](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L805)、[#L439-L468](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L439-L468)
- 快照路径上的区块校验、状态采集和状态提供者校验必须是同步的，返回 Promise 会被判定为不支持。[WorldStreamingManager.js](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js#L640-L670)、[LoadedChunk.js](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L217-L235)
- 流式更新每帧在 `afterScene` 阶段触发，异步结果必须通过资源作用域的令牌检查，场景退出后到达的结果被丢弃。[GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L384-L399)
- 资源作用域释放时，先让守卫与令牌失效，再清理资源。释放之后再登记的定时器与监听不会被创建，登记的清理函数会被立即执行。
- 帧画像与性能监控关闭时不读取高精度时钟；逐钩子计时只在采样时进行，阶段钩子按长度快照遍历，不每帧复制数组。[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L139-L142)、[GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L492-L499)
- 发光源每帧最多 32 个，光晕与阴影点光源共用这个上限。[SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js#L20-L21)
- 调试模式只由运行时配置决定，只有 `true`、`1`、`"1"` 会启用。[GameSceneContext.js](file:///d:/yijian18-engine/src/core/scene/GameSceneContext.js#L125-L130)

## 9. 相关规格与规则文档

- [after-scene-phase-longframe/spec.md](file:///d:/yijian18-engine/.trae/specs/after-scene-phase-longframe/spec.md)：`afterScene` 阶段长帧的归因方案。第 2 节 A 部分规定了帧阶段钩子的命名与逐钩子计时，对应 `onFramePhase` 的 `name` 参数与 `runFramePhase` 的 `profile` 参数。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「调试模式」一节说明 `scene.debugMode` 的开启方式；「Canvas 2D 离屏缓存禁忌」与「性能要求」约束两个管线的热路径；「领域模型文档」是本套文档的维护约定。
- [air-aim-jump-design.md](file:///d:/yijian18-engine/.trae/rules-archive/air-aim-jump-design.md)：第 2 节列出帧管线向 AirAimController 传递 `dt`、装配器接入空中轻推回调；第 9 节的 `jump.*` 事件与本文第 4 节的触发器事件对应。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 3 节描述渲染管线中发光源的收集与光晕绘制所在的层，以及 32 个光源的上限；第 5.3 节说明编辑器画布不经过 `SceneRenderPipeline`。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第一章的采集树标明流式状态快照位于存档的场景段之下；第零章的硬规则是存档采集与回滚必须遵守的约定。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：第 2.2 节指出 GameSceneRuntime 用 `config.taskDefinitions` 构造任务图系统。
- [scene-visual-fx-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-visual-fx-design.md)：第 5 节 M3 规定 `SceneRenderPipeline.renderWorldObjects` 把风态作为第四个参数传给 `terrain.collectDecorations`。

<!-- AUTO-INVENTORY:START -->
### 模块清单（29 个，14,407 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [LoadedChunk.js](file:///d:/yijian18-engine/src/core/LoadedChunk.js) | 402 | LoadedChunk | prepare, prepareSceneData, commitSceneData, replaceSceneData, validatePrepared, commit, rollbackPrepared, discardPrepared … | detached chunk 容器 |
| [Scene.js](file:///d:/yijian18-engine/src/core/Scene.js) | 141 | Scene |  | 场景基类 |
| [ChunkNavigator.js](file:///d:/yijian18-engine/src/core/scene/ChunkNavigator.js) | 212 | ChunkNavigator | teleport | 大地图区块传送器；所有状态访问和副作用均由构造参数注入 |
| [GameSceneContext.js](file:///d:/yijian18-engine/src/core/scene/GameSceneContext.js) | 163 | GameSceneContext | applyRuntimeConfig, setCanvasRuntime, resetTransient | 场景运行状态的显式分组上下文 |
| [GameSceneRuntime.js](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js) | 591 | GameSceneRuntime | setInput, provide, registerSystem, registerCommandHandler, applyRegistrationPlan, get, registerInputHandler, registerSnapshotProvider … | 场景有状态能力的唯一生命周期 owner |
| [index.js](file:///d:/yijian18-engine/src/core/scene/index.js) | 69 |  |  | core/scene/index.js |
| [PausableClock.js](file:///d:/yijian18-engine/src/core/scene/PausableClock.js) | 52 | PausableClock | now, nowSeconds, pause, resume, isPaused | 单调、可暂停的场景模拟时钟 |
| [RegionCoordinator.js](file:///d:/yijian18-engine/src/core/scene/RegionCoordinator.js) | 130 | RegionCoordinator | switchTo | 跨 Region 两阶段协调器 |
| [RuntimeDebugWiring.js](file:///d:/yijian18-engine/src/core/scene/RuntimeDebugWiring.js) | 37 |  |  | 将唯一 RuntimeConfig 投影到 Scene、Context、Diagnostics 与 TriggerSystem |
| [SceneCameraBounds.js](file:///d:/yijian18-engine/src/core/scene/SceneCameraBounds.js) | 44 | SceneCameraBounds | clamp, clampToWorldIndex | Bounds-only camera projection for streamed or single-scene worlds. |
| [SceneDiagnostics.js](file:///d:/yijian18-engine/src/core/scene/SceneDiagnostics.js) | 652 | SceneDiagnostics | setRuntimeConfig, isDebugEnabled, recordTriggerFailure, recordEventConflict, recordApplicationEventConsumerFailure, getRecords, togglePerformance, startPerformanceMeasurement … | 启动 P6.2 的真实性能采样 |
| [SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js) | 702 | SceneFramePipeline | run | SceneFramePipeline - 游戏场景帧更新编排（框架级） |
| [SceneGameLoaderBridge.js](file:///d:/yijian18-engine/src/core/scene/SceneGameLoaderBridge.js) | 207 | SceneGameLoaderBridge | initialize, dispose | SceneGameLoaderBridge - 将 GameLoader 的通用依赖与场景生命周期连接起来 |
| [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js) | 4888 | SceneGameplaySystemAssembler | initialize, configureAbilities, configureSharedSystems | SceneGameplaySystemAssembler - 通用游戏场景系统装配器 |
| [SceneLifecycleCoordinator.js](file:///d:/yijian18-engine/src/core/scene/SceneLifecycleCoordinator.js) | 190 | SceneLifecycleCoordinator | register, get, track, enter, exit | 进入按 (order,sequence)，退出严格逆序；borrowed 只解除投影 |
| [SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js) | 1094 | SceneRenderPipeline | render, renderWorldObjects, renderTimeWeatherBadge, renderCombatStateUI | 物品发光源单帧上限（光晕 + 阴影点光源共用，防滥用拖垮阴影批量 pass） |
| [SceneResourceScope.js](file:///d:/yijian18-engine/src/core/scene/SceneResourceScope.js) | 125 | SceneResourceScope | setTimeout, clearTimeout, listen, guard, trackDisposer, add, track, createToken … | 统一管理场景定时器、监听器、清理函数和异步任务有效期 |
| [SceneStreamingRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneStreamingRuntime.js) | 522 | SceneStreamingRuntime | prepare, initialize, getLoadedChunk, prepareLoadedSceneData, dispose | SceneStreamingRuntime owns the generic lifecycle around one WorldStreamingManage… |
| [SceneSystemContainer.js](file:///d:/yijian18-engine/src/core/scene/SceneSystemContainer.js) | 248 | SceneSystemContainer | register, provide, replace, registerAll, resolve, getRegistration, has, getNames … | 以对象身份为边界的场景生命周期容器 |
| [SceneTransitionFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneTransitionFlow.js) | 125 | SceneTransitionFlow | start, reset, shouldPauseWorld, update, render | SceneTransitionFlow - 场景过渡（框架级） |
| [WorldReadyGate.js](file:///d:/yijian18-engine/src/core/scene/WorldReadyGate.js) | 160 | WorldReadyGate | ready, status, resolve, reject, wait, dispose | 汇合多个异步世界资源，并将超时计时器托管给场景资源作用域 |
| [SceneManager.js](file:///d:/yijian18-engine/src/core/SceneManager.js) | 344 | SceneManager |  | 场景管理器 |
| [WorldStreamingManager.js](file:///d:/yijian18-engine/src/core/WorldStreamingManager.js) | 1033 | WorldStreamingManager | configureRegion, initFromRegion, registerStateProvider, worldToChunk, chunkOrigin, getSceneId, getSceneNamespace, getActiveNineGridCoverage … | Region 内唯一九宫格流式状态权威 |
| [MockDataService.js](file:///d:/yijian18-engine/src/data/MockDataService.js) | 717 | MockDataService |  | 模拟数据服务 |
| [GameScene.js](file:///d:/yijian18-engine/src/scenes/GameScene.js) | 787 | GameScene<Scene> | enter, initializeSystems, loadMap, createPlayer, initializePlayerAttributes, onAttributeChanged, applyAttributeEffectsToPlayer, createAttributePanel … | 游戏主场景 |
| [index.js](file:///d:/yijian18-engine/src/scenes/index.js) | 20 |  |  | Scenes module exports |
| [index.js](file:///d:/yijian18-engine/src/systems/index.js) | 55 |  |  | Systems Index |
| [PerformanceOptimizer.js](file:///d:/yijian18-engine/src/systems/PerformanceOptimizer.js) | 608 | SpatialGrid, EntityBatcher, PerformanceOptimizer | getKey, getEntityKeys, insert, remove, query, queryPoint, clear, rebuild … | PerformanceOptimizer - 序章性能优化管理器 |
| [WorldStreamingManager.js](file:///d:/yijian18-engine/src/systems/WorldStreamingManager.js) | 89 | WorldStreamingManager | init, update, getVisibleEntities, getLoadedChunks, worldToChunk, chunkOrigin, getChunkAt, unloadAll … | 旧 systems 路径的无状态兼容适配器 |

### 代码依赖（按 import 计数）

- 上游：「世界、地形与移动」(24)、「任务、触发、教程与对话」(18)、「引擎内核与注册表」(17)、「战斗与技能」(16)、「军团与大地图战争」(15)、「军需、运输与遭遇」(15)、「角色、NPC 与实体生命周期」(13)、「表现配置、特效与音频」(11)、「物品、背包与掉落」(10)、「角色成长」(10)、「命令、事务与事件总线」(9)、「渲染」(9)、「装备与强化」(6)、「联机、同步与社交」(6)、「大地图与行军」(5)、「输入与平台适配」(4)、「UI 框架」(4)、「采集与生产锻造」(4)、「存档与快照」(3)、「AI 与行为」(3)、「建设与城镇治理」(3)、「效果与状态」(1)、「ECS 内核」(1)
- 下游：「三国张角剧情场景流程」(30)、「军团与大地图战争」(4)、「引擎内核与注册表」(2)、「角色、NPC 与实体生命周期」(1)、「联机、同步与社交」(1)、「军需、运输与遭遇」(1)

### 事件字面量（启发式提取）

- 发布：`attackPerformed`、`climbPerformed`、`dialogueEnd`
- 监听：无
<!-- AUTO-INVENTORY:END -->
