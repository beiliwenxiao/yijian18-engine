# 世界、地形与移动（world.scene）

> 层：游戏玩法层｜把场景数据变成地形、碰撞与放置物，并负责实体在地形上的移动、跳跃、攀爬、轻功、点选以及昼夜与天气

## 1. 领域定义

本上下文回答五个问题：编辑器保存的场景文件如何变成可以站立、被阻挡、被攀爬的地形和活着的实体；实体如何在地形上移动而不穿过障碍；角色如何用跳跃、攀爬、轻功越过地形；玩家如何点击、拾取和点选世界里的对象；世界如何计时与变天。

**负责**

- 场景投影：把场景局部坐标的对象一次性加上区块偏移，派生出互不共享引用的渲染、碰撞、交互三份视图，见 [SceneObjectProjector.js](file:///d:/yijian18-engine/src/core/scene/SceneObjectProjector.js#L110-L146)。
- 地形：把图层中的形状与装饰分拣成可碰撞、可落脚、可阻挡跳跃、可攀爬四类集合和渲染数据（Scene1Terrain）；把地形接入场景的帧更新（SceneTerrainBinding）；逐帧解算实体与地形的碰撞（SceneTerrainCollision）。
- 放置物：按选择器把放置点与内容库定义合成为实体（PlacementSpawner），管理生成幂等、墓碑、动态碰撞体和原子重建（ScenePlacementRuntime）。
- 位移：键盘与点击移动、寻路与绕行、实体之间的推开（MovementSystem、PathfindingSystem、CollisionSystem、MovementComponent、CollisionComponent）；跳跃、攀爬、轻功以及它们的统一入口（JumpSystem、ClimbSystem、FlightSystem、LocomotionSystem）。
- 世界交互与查询：点击分发与拾取后备链路（SceneWorldInteraction）、实体点选（SceneEntitySelection）、攀爬目标解析（SceneWorldQuery、SceneClimbTargetResolver）、空间目标几何与对象选择器（SceneSpatialGeometry、SceneObjectSelector、ScenePickedObjectObserver）、交互选择窗（InteractionChoiceView）。
- 场景级附属数据与时间天气：剧情路径库（ScenePathLibrary）、场景锚点实体（SceneAnchorRuntime）、导航事实投影（SceneNavigationProjection）、剧情营火服务（SceneCampfireService），以及昼夜（TimeSystem）与天气（WeatherSystem）。

本上下文还包含四个没有被示例游戏或装配器引用的独立模块：MapSystem 是写死了新手村、森林等演示地图的旧地图系统；DungeonSystem 与 DungeonPanel 是写死了史莱姆、哥布林等演示数据的副本系统；WorldTerrainRenderer 在仓库中没有调用方。它们的归属需要重新划分。

**不负责**

- 场景对象的分拣与区块的加载、卸载归「场景运行时」：LoadedChunk 把图层对象分为放置物、装饰、触发绑定、效果区域、锚点和路段，本上下文消费这些已投影的结果，见 [LoadedChunk.js](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L98-L125)。
- 世界索引、大区以及场景之间的切换归「大地图与行军」。
- 放置物引用的内容定义归各自的上下文。本上下文只按放置点的 `kind` 查对应注册表，再交给实体工厂。
- 技能的解锁、冷却与体力归「战斗与技能」；跳跃按键的状态机 AirAimController 归「输入与平台适配」，本上下文只提供它回调的执行原语。
- 场景文件的编辑归「场景编辑器」；点选后的信息聚合与信息弹窗归「角色、NPC 与实体生命周期」和「UI 框架」。

**上游与下游**

- 上游（代码依赖）：ECS 内核的组件基类与实体工厂；引擎内核的日志、随机数、计时器和内容注册表；输入上下文的输入管理器与输入事件；渲染与表现上下文的形状、阴影、区域特效、摆动和点击反馈绘制器；动画上下文的跳跃剪辑解析；军团上下文的士兵组件与军队定义归一化；UI 框架的 UIElement。
- 下游：场景运行时的装配器创建本上下文的位移系统并接线，帧管线按固定顺序调用；示例游戏的场景基类创建地形绑定、放置运行时等对象；触发绑定系统、军团指挥流、尸体运行时、小地图、渲染管线、HUD 更新和场景编辑器 import 本上下文的模块。

**场景如何变成地形、放置物与碰撞体**

1. 区块加载时，LoadedChunk 把每个可见图层的对象投影为世界坐标并按 `type` 分拣，`ref` 与 `spawn` 类型的对象成为放置物。
2. 地形对象读取同一份场景数据：`deco` 与 `slice` 成为装饰物，`image` 与图片填充的 `fill` 成为背景图片或按深度排序的图片，`shape` 按 `walkable`、`collide`、`climbable`、`jumpBlock` 四个标记进入四个形状集合，第一个椭圆成为地形椭圆，见 [Scene1Terrain.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js#L438-L473)。
3. 放置运行时在生成前校验引用，生成后把放置点声明的多边形碰撞体安装到对应地形上，见 [ScenePlacementRuntime.js](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L1151-L1210)。
4. 每帧的地形碰撞阶段，解算器对每个实体依次做水池与树木的推出、跳跃落地修正、编辑器形状的推出，最后更新已解算位置，见 [SceneTerrainCollision.js](file:///d:/yijian18-engine/src/core/scene/SceneTerrainCollision.js#L78-L181)。

**位移能力的配合**

帧管线在位移阶段的调用顺序是：攀爬执行器更新，处理攀爬中的跳跃键，AirAimController 更新，跳跃更新，轻功更新，闪避更新，移动系统更新，实体间碰撞，地形碰撞，最后相机更新，见 [SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L300-L461)。几种位移能力互斥：装配器把移动锁定义为「正处于任一位移能力中」，所以跳跃、攀爬、轻功、闪避期间移动系统不推进该实体；地形碰撞跳过滞空与受控攀爬中的实体，实体间碰撞也跳过滞空的实体。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 场景数据 | 一个场景的编辑器文档，顶层是一个图层数组和少量元信息；加载后就是世界中的一格 | Scene1Terrain._applySceneData | `example/sanguo_zhangjiao/assets/scenes/<场景id>.json` |
| 区块偏移（worldOffset） | 场景原点在世界中的位置。场景内坐标加上它得到世界坐标，每个对象只加一次 | [project](file:///d:/yijian18-engine/src/core/scene/SceneObjectProjector.js#L56-L98) | 投影对象上的 `_localX`、`_localY`、`_worldOffset` |
| 地形（terrain） | 由一份场景数据构建的运行时对象，持有装饰、图片和各类形状的集合 | [Scene1Terrain](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js#L49-L273) | 运行时对象 |
| 形状（shape） | 图层中 `type` 为 `shape` 的对象，几何类型有 polygon、path、rect、circle、ellipse；四个布尔标记决定它的语义 | [形状分类](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js#L449-L461) | 形状对象的 `walkable`、`collide`、`jumpBlock`、`climbable` |
| 可落脚（walkable） | 其中的点不会被可碰撞形状阻挡；跳跃路径遇到它就提前落下。水池和树木不受它影响 | [scanEntityJumpPath](file:///d:/yijian18-engine/src/core/scene/SceneTerrainCollision.js#L307-L349) | 形状对象的 `walkable`；放置物 `collision.mode` 为 `walkable` |
| 可碰撞（collide） | 行走的实体被推出到它的外沿之外；多边形还检测单帧跨越 | [resolveShape](file:///d:/yijian18-engine/src/core/scene/SceneTerrainCollision.js#L594-L665) | 形状对象的 `collide`；放置物 `collision.mode` 为 `block` |
| 可阻挡跳跃（jumpBlock） | 滞空时进入即贴墙反向弹回；只拦进入，不困住已在区内者；单独勾选时不拦行走 | [_bounceOffWall](file:///d:/yijian18-engine/src/systems/JumpSystem.js#L408-L422) | 形状对象的 `jumpBlock`；放置物 `collision.jumpBlock` |
| 可攀爬（climbable） | 跳跃进入后附着，由玩家在攀爬范围内推动，按跳跃键离开或跳下 | [SceneClimbTargetResolver.resolve](file:///d:/yijian18-engine/src/core/scene/SceneClimbTargetResolver.js#L18-L134) | 形状或物件对象的 `climbable`、`climbZones` |
| 放置物（placement） | 图层中 `type` 为 `ref` 或 `spawn` 的对象，引用内容库中的一条定义 | [LoadedChunk._collectSceneProjection](file:///d:/yijian18-engine/src/core/LoadedChunk.js#L98-L125) | 场景数据图层对象 |
| 派生实例 | 声明了数量 `count` 的放置点展开出的第 N 个实例，id 为「原id-N」，坐标只取决于序号 | [expandPlacement](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L171-L193) | 实体上的 `placementId`；存档中的放置点状态 |
| 墓碑（tombstone） | 放置点被拾取、采空或剧情移除后留下的状态，带定义签名；签名相同的定义不再重建 | [tombstonePlacement](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L284-L314) | 存档中的放置点状态 |
| 生成账本（spawnLedger） | 剧情模式的放置组是否已被触发器生成过的事实，按组名记录 | [shouldSpawn](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L316-L343) | 黑板 `spawnLedger` |
| 动态碰撞体 | 运行时安装到某个地形上的可碰撞或可落脚多边形，随放置物或工事增删 | [setDynamicCollider](file:///d:/yijian18-engine/src/core/scene/SceneTerrainBinding.js#L184-L221) | 运行时对象 |
| 跳跃路径探针 | 跳跃中每帧扫描剩余路径，返回最近的可落脚距离与跳跃阻挡距离 | [checkTerrainCollision](file:///d:/yijian18-engine/src/core/scene/SceneTerrainBinding.js#L139-L165) | 运行时对象 |
| 跳跃（jump） | 一段有时限的弧线位移：高度只写入 `elevation`，地面位置逐帧推进，滞空时不参与地形与实体间碰撞 | [JumpSystem](file:///d:/yijian18-engine/src/systems/JumpSystem.js#L100-L159) | 运行时对象，不入档 |
| 轻功（flight） | 蓄力、飞行、落地三个阶段的定向位移，有最远距离和冷却，飞行中相机暂停跟随 | [FlightSystem](file:///d:/yijian18-engine/src/systems/FlightSystem.js#L101-L218) | 运行时对象，不入档 |
| 攀爬（climb） | 附着在攀爬面上的位移。受控攀爬只能由玩家推动，到达真实出口才能正常结束 | [ClimbSystem](file:///d:/yijian18-engine/src/systems/ClimbSystem.js#L86-L200) | 存档中的攀爬状态 |
| 位移能力 | 跳跃、轻功、攀爬、闪避的统称；同一实体同一时刻只处于一种 | [LocomotionSystem.isBusy](file:///d:/yijian18-engine/src/systems/LocomotionSystem.js#L76-L81) | 运行时对象 |
| 寻路与碰撞停顿 | 有界网格 `A*`，只消费调用方提供的阻挡查询；玩家在非战斗中撞到障碍后进入短时移动锁，并发起一次绕行 | [findPath](file:///d:/yijian18-engine/src/systems/PathfindingSystem.js#L61-L151)、[tryRerouteAfterContact](file:///d:/yijian18-engine/src/systems/MovementSystem.js#L194-L251) | 运行时对象 |
| 实体点选 | 左键点中物品/实体或手柄光标加 A 键选中（不立刻弹 EntityInspectPanel，只显示目标上方紧凑浮层：名称；战斗单位另显示名称+血条）。右键点中物品或已选中目标（营门除外）时选中/切换详情并消费本次右键（不弹军队控制圆盘、不播右键移动圆圈动画、不落移动/拾取）；在已选中目标上再次右键在目标上方展开/收起具体信息卡；战斗状态下不能选中物品 | [SceneEntitySelection.select](file:///d:/yijian18-engine/src/core/scene/SceneEntitySelection.js) | 运行时对象 |
| 剧情路径 | 场景顶层的命名折线，点序即行进序，供触发器按 id 引用 | [collectPaths](file:///d:/yijian18-engine/src/core/scene/ScenePathLibrary.js#L31-L65) | 场景数据的 `paths` |
| 昼夜与天气 | 八个时间段循环的游戏时钟，以及按类型切换、带过渡的天气表现 | [TimeSystem](file:///d:/yijian18-engine/src/systems/TimeSystem.js#L22-L64)、[WeatherSystem](file:///d:/yijian18-engine/src/systems/WeatherSystem.js#L144-L199) | 存档中的时间与天气状态 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 地形 | Scene1Terrain | 只消费世界会话已加载并校验过的场景数据，不自行读盘；每个场景对象只投影一次；同一个形状按可落脚、可碰撞、可攀爬的顺序归入一个集合；离屏缓存属于表现层，释放时不写入区块状态 | [构造](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js#L249-L259)、[releaseStaticCaches](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js#L1191-L1220) |
| 地形碰撞解算 | SceneTerrainCollision | 就地修改位置对象；可落脚优先于可碰撞形状，水池与树木始终阻挡；滞空与受控攀爬中的实体跳过；空间索引以地形为键弱引用缓存，来源数组或半径变化时重建 | [resolveEntities](file:///d:/yijian18-engine/src/core/scene/SceneTerrainCollision.js#L78-L181)、[_getSpatialIndex](file:///d:/yijian18-engine/src/core/scene/SceneTerrainCollision.js#L381-L436) |
| 放置物集合 | ScenePlacementRuntime | 同一实例 id 只生成一次；墓碑与定义签名绑定，定义改变后旧墓碑失效；剧情模式的放置组只由权威生成或生成账本放行；重建按保留旧实体、生成并校验、提交的顺序进行，任一步失败就回滚 | [shouldSpawn](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L316-L343)、[rebuild](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L637-L1034) |
| 放置生成 | PlacementSpawner | 选择器的各条件取交集，没有条件时不生成；单条放置点最多 200 个实例；派生坐标只取决于序号与已占位置，同一份数据跨会话一致；定义与覆盖合并时顶层字段覆盖、直接子对象再合并一层 | [PlacementSpawner](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L10-L52)、[spawnMatching](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L286-L351) |
| 跳跃 | JumpSystem | 每个实体同一时刻只有一段跳跃；距离越长起跳越高、滞空越久；落地追踪只对落地那一帧有效；轻推转向只改变方向，不改变剩余水平距离 | [startJump](file:///d:/yijian18-engine/src/systems/JumpSystem.js#L100-L159)、[steerJump](file:///d:/yijian18-engine/src/systems/JumpSystem.js#L257-L272) |
| 攀爬 | ClimbSystem | 受控攀爬中实体位置只由本系统驱动，脚点始终保持在攀爬多边形或包围盒内；没有真实出口的攀爬面只能跳下；进入时申请的渲染层租约在结束时必须释放 | [startControlledClimb](file:///d:/yijian18-engine/src/systems/ClimbSystem.js#L86-L147)、[_applyControlledPosition](file:///d:/yijian18-engine/src/systems/ClimbSystem.js#L391-L422) |
| 位移能力 | LocomotionSystem | 一次执行只路由一种能力；忙判定覆盖跳跃、轻功、闪避、攀爬 | [LocomotionSystem](file:///d:/yijian18-engine/src/systems/LocomotionSystem.js#L28-L81) |
| 实体间碰撞 | CollisionSystem | 默认只处理 `player` 与 `enemy` 两类实体，双方对称推开；参与碰撞的实体少于 24 个时两两比较，否则先用网格粗筛 | [CollisionSystem.update](file:///d:/yijian18-engine/src/systems/CollisionSystem.js#L53-L123) |
| 移动状态 | MovementComponent | `movementType` 只取 `none`、`keyboard`、`path` 三种；设置新路径会替换旧路径 | [MovementComponent](file:///d:/yijian18-engine/src/ecs/components/MovementComponent.js#L73-L109) |
| 昼夜 | TimeSystem | 游戏日是从 1 开始的整数；经过时间落在当前周期内；非法快照不修改运行态 | [TimeSystem](file:///d:/yijian18-engine/src/systems/TimeSystem.js#L189-L260) |
| 天气 | WeatherSystem | 只有序列化天气名、过渡进度和各地区的天气；粒子、雾团、闪电都是可以重建的瞬态；未登记的天气类型被拒绝 | [WeatherSystem](file:///d:/yijian18-engine/src/systems/WeatherSystem.js#L320-L432) |

## 4. 领域事件与命令

### 发布的领域事件

以下事件都经触发系统的 `fire` 发出，由触发条件匹配的触发器消费。

| 事件 | 载荷 | 发送位置 |
|---|---|---|
| `jump.landed` | `entity`、`from`、`to`、`relocate` | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L186-L187) |
| `jump.relocate.landed` | `entity`、`from`、`to`；二段跳或撞墙弹回落地的同一次额外发送 | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L188-L191) |
| `jump.big` | `entity`、`distance`；大跳升级成功时 | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L208-L217) |
| `jump.double` | `entity`；空中换向跳成功时 | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L219-L229) |
| `entity.selected`、`entity.deselected` | 选中时带 `entity`、`name`、`typeLabel`、`source`（物品另带 `item: true`，战斗单位另带 `combatUnit: true`）；取消选中时只带 `entity` | [SceneEntitySelection.js](file:///d:/yijian18-engine/src/core/scene/SceneEntitySelection.js) |
| `entity.inspectToggle` | 已选中目标（物品/NPC/小兵/Boss/栅栏等）再次右键时带 `entity`、`expanded`（true=展开目标上方具体信息卡，false=收起回紧凑浮层） | [SceneEntitySelection.js](file:///d:/yijian18-engine/src/core/scene/SceneEntitySelection.js) |
| `waveCleared` | `group`；放置点的敌人组全部死亡时 | [SanguoPlacementCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoPlacementCoordinator.js#L46-L59) |

跳跃系统自己不发送事件：起跳与落地通过 `addJumpListener`、`addLandListener` 注册的回调通知，落地另有单回调通道 `setLandCallback`。

### 消费的领域事件

没有按事件名订阅的领域事件。触发器动作 `setTime`、`setWeather` 与放置点的生成、移除动作都是直接调用本上下文的入口方法。

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| 地形绑定（SceneTerrainBinding） | `checkTerrainCollision`、`setDynamicCollider`、`rememberEntityResolvedPosition`、`collectScenePaths`、`getCollisionShapes` | 第一个由帧管线每帧调用；其余供宿主在安装碰撞体、传送、收集剧情路径和批量刷出避障时使用 |
| 放置运行时（ScenePlacementRuntime） | `spawn`、`spawnGroup`、`spawnLoadedChunks`、`despawn`、`tombstonePlacement`、`rebuild`、`inspectPlacement`、`applySpawnPoints` | 按选择器生成与移除放置点；原子重建；检查实体位置与投影是否一致；按出生点放置玩家 |
| 放置生成器（PlacementSpawner） | `spawnMatching`、`spawnGroup`、`expandArmyPlacement`、`forgetPlacements`、`rememberPlacements` | 已生成 id 的集合只在内存中，后两个方法直接增删它 |
| 跳跃（JumpSystem） | `startJump`、`launchJump`、`extendJumpTo`、`steerJump`、`relocateJump`、`setPathProbe` | 依次是起跳、空中跳出、大跳升级、轻推转向、二段跳；最后一个注入路径探针 |
| 攀爬、位移与轻功（LocomotionSystem、ClimbSystem、FlightSystem） | `execute`、`isBusy`、`cancelClimb`、`finishControlledClimb`、`getControlledClimbPresentation`、`startFlight`、`cancelFlight`、`getCooldownRemaining` | 把技能路由到执行器；受控攀爬的结束、取消与表现投影；轻功及其冷却 |
| 移动（MovementSystem） | `update`、`tryRerouteAfterContact`、`setMovementContact`、`setMoveIntentRouter`、`teleport` | 帧更新、绕行、碰撞停顿、把移动输入转发给载具、楼层传送 |
| 寻路与实体间碰撞 | `PathfindingSystem.findPath`；`CollisionSystem.onCollision`、`createPositionBlocker` | `findPath` 接收起点、终点、可选边界和阻挡查询；`createPositionBlocker` 生成只读的实体阻挡查询 |
| 世界交互（SceneWorldInteraction） | `handleUIClick`、`handleMinimapDrag`、`handlePickupInput`、`shouldYieldToNearPickup`、`showRightClickFeedback` | 点击分发、小地图输入、拾取后备链路、让位判定、右键落点反馈 |
| 点选（SceneEntitySelection） | `handleInput`、`update`、`select`、`deselect`、`pickEntityAt` | 输入观察者；命中检测按层级取距离最近者；两段式浮层（名称/战斗单位血条→再次右键具体信息卡），已选中目标再次右键消费（营门除外），战斗禁选物品 |
| 查询与路径 | `SceneWorldQuery.resolveClimbTarget`；`ScenePathLibrary.collectPaths`；`SceneAnchorRuntime.syncAnchors` | 解析攀爬目标、收集剧情路径、同步锚点实体 |
| 时间与天气 | `TimeSystem.update`、`setTimePeriod`、`advanceDays`、`serialize`；`WeatherSystem.setWeather`、`setRegionWeather`、`getWindState`、`serialize` | 供帧更新、触发器动作与存档调用 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| scene.runtime | 宿主 | 装配器创建跳跃、轻功、攀爬、闪避、实体间碰撞、移动与寻路系统并登记到运行时，把 AirAimController 的回调接到跳跃原语上；帧管线按固定顺序调用这些系统；LoadedChunk 为本上下文分拣场景对象 |
| ecs | 上游 / 下游 | CollisionComponent 与 MovementComponent 继承组件基类；放置生成器用实体工厂创建实体；实体工厂也 import 这两个组件类 |
| input.platform | 上游 / 下游 | 移动系统读取输入管理器的移动轴与鼠标状态；世界交互与点选消费输入事件；AirAimController 决定何时起跳、跳出、升级大跳、换向与轻推，本上下文提供它调用的执行原语 |
| engine.kernel | 上游 / 下游 | 提供日志、随机数、计时器；内容注册表提供放置物引用的定义；工程文件携带场景索引与时间、天气配置 |
| war.army | 上游 / 下游 | 放置生成器 import 士兵组件与军队定义归一化来展开 army 放置点；军团指挥流向放置生成器注入士兵入列许可钩子 `admitSoldier` |
| narrative | 领域事件 | 本上下文经触发系统发布跳跃事件、点选事件与 `waveCleared`，由触发器消费；触发器动作 `setTime`、`setWeather` 与放置点的生成、移除动作反向调用本上下文的入口 |
| narrative | 上游 / 下游 | 触发绑定系统与空间触发绑定 import 本上下文的对象选择器与空间几何函数 |
| character | 上游 / 下游 | 移动速度以 StatsComponent 的 `speed` 为事实，状态效果只叠加临时修正；点选的信息聚合与信息弹窗由对方提供 |
| effects | 上游 / 下游 | 地形绑定把收集到的 buffZone 多边形交给区域效果系统的 `setZones` |
| render、presentation、animation | 上游 / 下游 | 地形使用形状、阴影、区域特效与摆动渲染器；世界交互使用点击反馈渲染器；起跳时按实体朝向解析跳跃剪辑名 |
| ui.framework | 上游 / 下游 | InteractionChoiceView 继承 UIElement；面板布局创建交互选择窗 |
| editor.scene | 创作 | 场景编辑器产出场景数据，热同步时经区块热替换与放置点重建更新运行中的场景；编辑器也 import 本上下文的对象选择器、覆盖合并函数和单条放置点的实例上限常量 |
| game.story | 上游 / 下游 | 本上下文是供给方。示例场景创建地形绑定、放置运行时、世界查询、锚点运行时等对象，并注入出生点、动态碰撞体、生成账本等回调 |
| world.map | 上游 / 下游 | 本上下文是供给方。大地图侧的世界运行时协调器 import 放置签名函数 `getPlacementSignature` |
| save | 上游 / 下游 | 攀爬、时间、天气与放置点状态各自提供序列化、校验和恢复方法，供存档采集与恢复 |

## 6. 数据契约

### 定义

- 场景索引：工程文件顶层的 `scenes` 数组，目前有 19 项，每项只有 `id`、`name`、`width`、`height`、`worldMap`、`previewOnly`、`productionState`。`scenes` 是必须留在主文件中的保留字段，不能拆成分片，见 [projectShards.js](file:///d:/yijian18-engine/src/core/projectShards.js#L27-L31)。
- 场景数据：示例游戏把每个场景放在 `example/sanguo_zhangjiao/assets/scenes/<场景id>.json`。本上下文拥有的规范模型只有位置。
- 时间与天气的配置在工程文件的 `system.time` 与 `system.weather`，由示例游戏的世界运行时协调器读取后构造两个系统。

```
game.project.json
  scenes: [{ id, name, width, height, worldMap, previewOnly, productionState }]
  system.time: { enabled, startTime, periods: { 时段: { duration, darknessOpacity, tintColor } } }
  system.weather: { default, particles, fog: { imageIds, maxClouds, fadeDurationSeconds }, sunbeams }
assets/scenes/<场景id>.json
  id, name, type, sceneType, width, height, worldMap, backgroundColor, imageAssets
  paths: [{ id, name, color, points: [[x, y]] }]        可选，场景局部坐标
  layers: [{ id, name, visible, objects: [...] }]
    对象类型：shape、ellipse、image、fill、deco、slice、ref、spawn、trigger、effectZone、anchor、roadSegment、buffZone
    ref 放置物：{ id, type, kind, ref, x, y, group, tags, count, overrides, spawnWhen, spawnMode, collision }
    collision：{ mode, shapeType: 'polygon', points 或 polygons, jumpBlock }，顶点相对放置点的锚点
```

- 放置点字段：`kind` 决定查哪个注册表，可选值是 `item`、`equipment`、`enemy`、`soldier`、`army`、`npc`、`building`、`vehicle`、`resourceNode`；`overrides` 覆盖定义中的同名字段；`count` 是正整数或 `{ blackboardKey, path }` 动态条件；`spawnWhen` 支持 `exists`、`equals`、`gte`、`lte`、`in` 五种判断；`spawnMode` 为 `story` 时改由生成账本把关。
- 规范模型：POSITION_SCHEMA 位于 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L61-L69)，字段是必填的数值 `x`、`y` 与可选的数值 `elevation`。

### 运行时状态

- 放置点状态：`pendingPlacementStates` 与 `pendingResourceNodeStates` 两个映射。墓碑条目形如 `{ kind, removed: true, reason, placementSignature, refreshAt }`，带 `refreshAt` 的墓碑到期后自动释放。生成器记录已生成 id 的集合只在内存中；生成账本是黑板 `spawnLedger` 中按组名保存的布尔值。
- 昼夜与天气：TimeSystem 序列化为 `{ enabled, paused, currentDay, elapsed }`；WeatherSystem 序列化为 `{ currentWeather, targetWeather, transitionProgress, regions }`。
- 攀爬：LocomotionSystem 序列化为 `{ schemaVersion: 1, climb }`，其中保存模式、范围、出口、速度和高度。
- 跳跃、轻功、移动组件都没有序列化方法，不入档。

### 创作文档

场景编辑器直接编辑场景数据里的图层与对象。编辑器热同步时，宿主先为区块准备新数据，再调用放置运行时的 `rebuild` 重建该场景的放置实体；传入 `deferFinalize` 时返回 `rollback` 与 `finalize` 两个句柄，由外层事务决定提交或回滚，见 [ScenePlacementRuntime.js](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L1016-L1033)。

## 7. 扩展点

新增一类放置物：

1. 在 [PlacementSpawner.js](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L10-L20) 的 `REGISTRY_KEYS` 中登记 `kind` 与注册表名的对应关系。
2. 在 [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L237-L242) 的 `validatePlacementReferences` 中登记同一对应关系，加载工程时校验引用是否存在。
3. 在 PlacementSpawner 的 `_spawn` 中增加生成分支，按需要调用实体工厂的某个 `createXxx` 方法并把实体加入仓库，见 [PlacementSpawner.js](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L540-L616)。
4. 在内容库中添加定义，在场景数据的某个图层中添加 `type` 为 `ref` 的对象。

每次生成之前，放置运行时还会再校验一次引用。未登记的 `kind` 记为 `unsupportedKind`，找不到定义记为 `definitionNotFound`，两者都写入返回结果的 `errors` 与 `outcomes`。

给形状增加一种地形语义：在场景编辑器为形状或物件增加标记，在 Scene1Terrain 的 `_applySceneData` 中把带标记的对象收集到一个数组，再让 SceneTerrainCollision 或跳跃路径探针读取这个数组。

新增一种位移能力：

1. 写一个带 `update(deltaTime)` 与 `cleanup` 的系统类。
2. 在 [LocomotionSystem.execute](file:///d:/yijian18-engine/src/systems/LocomotionSystem.js#L28-L74) 中增加技能 id 分支，并在 `isBusy` 中加入它的忙判定。
3. 在装配器创建 LocomotionSystem 的地方传入新系统的实例，见 [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L172-L183)。

运行时安装碰撞体：调用 `setDynamicCollider({ sceneId, id, shapes, mode, enabled })`。顶点用场景局部坐标，`id` 是成组增删的标记，`enabled` 为 false 时按标记移除，见 [SceneTerrainBinding.js](file:///d:/yijian18-engine/src/core/scene/SceneTerrainBinding.js#L184-L221)。

新增天气类型或时间段：天气类型要在 [WeatherSystem.js](file:///d:/yijian18-engine/src/systems/WeatherSystem.js#L154-L163) 的 `weatherDefs` 中登记，粒子数量与风速是它的定义；时间段要在 [TimeSystem.js](file:///d:/yijian18-engine/src/systems/TimeSystem.js#L23-L40) 的 `PERIODS` 与 `DEFAULTS` 中成对登记，工程文件的 `system.time.periods` 可以覆盖各时段的参数。切换入口是触发器动作 `setWeather`（参数 `type`）与 `setTime`（参数 `period`）。

其它入口：

- 调整跳跃手感：通过 `scene.airAimConfig` 覆盖 AirAimController 的默认参数，不必修改 JumpSystem。
- 新增可被点选的实体类别：修改 [SceneEntitySelection._tierOf](file:///d:/yijian18-engine/src/core/scene/SceneEntitySelection.js#L230-L238)，数值越小优先级越高。
- 新增一条剧情路径：在场景数据顶层的 `paths` 中添加条目，收集之后可以从 `scene._scenePathMap` 按 id 取到世界坐标的点列，见 [collectScenePaths](file:///d:/yijian18-engine/src/core/scene/SceneTerrainBinding.js#L109-L120)。

## 8. 不变式与红线

- 滞空与受控攀爬中的实体不参与地形碰撞，这是跳跃能越过水面的前提，见 [SceneTerrainCollision.js](file:///d:/yijian18-engine/src/core/scene/SceneTerrainCollision.js#L91-L93)。实体间碰撞同样跳过滞空的实体。
- 跳跃落地帧有三条规则：落点落在阻挡形状内时，沿跳跃路径回溯到离落点最近的可站立点，而不是回到起跳点；落地帧跳过「上一帧在可落脚区」的推回分支；穿墙判定的起点改用跳跃起点。已解算位置在滞空期间不更新。
- 可阻挡跳跃只拦进入：起点已经在跳跃阻挡区内时不报命中。可落脚只覆盖编辑器的可碰撞形状，水池和树木是独立的阻挡。
- 区块偏移只应用一次。投影对象带有不可枚举的标记 `_worldOffsetApplied`，之后的消费者不得再补偏移。
- 传送等位置事实变更之后必须调用 `rememberEntityResolvedPosition`，否则防穿越判定会把实体拉回旧位置。增删动态碰撞体之后必须让地形的空间索引失效，并递增地形的 `_editorShapesVersion`。
- 跳跃路径探针查询空间索引时必须使用默认实体半径。索引按半径缓存，换一个半径会与常规解算互相挤掉缓存，导致逐帧重建。
- 放置碰撞只接受至少有三个顶点的多边形，模式只能是 `block` 或 `walkable`。碰撞体安装失败时，这一批生成的实体全部回滚。
- 派生实例 id 的匹配必须走放置运行时的 `_findPlacement`，它能把「原id-N」反查回模板并重算同一坐标。单条放置点最多生成 200 个实例，超出时按上限钳制。
- 剧情模式的放置组忽略 `spawnWhen`，一个组只有生成账本这一个门。
- 非载具实体的移动速度以 StatsComponent 的 `speed` 为准，状态效果只叠加临时修正。标记为远程玩家的实体不由本地移动系统驱动。战斗状态不加碰撞停顿，也不累计被阻挡的时长。
- 寻路是有界的：默认格子为 32 像素，最多访问 2048 个格子，找不到路径时返回空数组。
- 装饰物切片声明了碰撞却缺少椭圆半径时，构造地形会直接抛出 TypeError。

## 9. 相关规格与规则文档

- [air-aim-jump-design.md](file:///d:/yijian18-engine/.trae/rules-archive/air-aim-jump-design.md)：v3.3 的落点三规则对应 `scanEntityJumpPath`、`_findLastWalkableAlongJump` 与 `_bounceOffWall`；第 3 节的状态机对应 AirAimController；第 9 节的事件对应本文第 4 节的跳跃事件。
- [scene-path-library-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-path-library-design.md)：场景顶层 `paths` 的数据模型，以及 ScenePathLibrary 与 `collectScenePaths` 的运行时约定。
- [entity-selection-inspect/spec.md](file:///d:/yijian18-engine/.trae/specs/entity-selection-inspect/spec.md)：第 3.2 节的命中层级对应 `pickEntityAt`，第 3.3 节的事件对应 `entity.selected` 与 `entity.deselected`。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「跳跃落地与地形碰撞（落地帧语义）」是落地帧规则的出处；「Canvas 2D 离屏缓存禁忌」约束地形的静态缓存；「美术资源」要求场景图片使用稳定 ID。
- [scene-visual-fx-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-visual-fx-design.md)：第 4 节的痕迹特效在地形解算之后由 `checkTerrainCollision` 的末尾触发；第 5 节的风态经 `collectDecorations` 的第四个参数传给地形。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 6 节实施落点说明放置生成器把定义中的 `glow` 写到实体的 `glowProfile`。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 12.3 节描述 army 放置点展开为士兵的链路，对应 `_expandArmyPlacement`；第 14 节的士兵入列许可对应 `_admitSoldier`。
- [npc-patrol-boss-wolf-design.md](file:///d:/yijian18-engine/.trae/rules-archive/npc-patrol-boss-wolf-design.md)：第 5.1 节说明放置点的 `overrides.ai` 经 `mergeOverrides` 合成进实体。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第零章硬规则第 3 条要求派生 id 的匹配走统一工具，对应放置运行时的 `_findPlacement`。

air-aim-jump-design.md 与代码有三处出入，以代码为准：`airSteer.strength` 的默认值在文档中是 1.2，在代码中是 1.6；第 3 节表格中的跳出距离 84 与大跳距离 120 是旧数值，代码默认值与第 4 节参数表一致，是 100 与 150；事件 `jump.performed` 在代码中没有发送点。

<!-- AUTO-INVENTORY:START -->
### 模块清单（36 个，17,222 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [Scene1Terrain.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js) | 2385 | Scene1Terrain | isBlocked, getTreeColliders, getClimbableSurfaces, staticCacheRevision, prepareStaticCaches, releaseStaticCaches, collectDecorations, renderBelowDecorations … | 树影只跟随全局方向光 |
| [SanguoPlacementCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoPlacementCoordinator.js) | 82 | SanguoPlacementCoordinator | handleSpawn, checkWaveEvents, removeValues | 《三国张角传》放置点生成后的剧情索引协调器 |
| [PlacementSpawner.js](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js) | 707 | PlacementSpawner | forgetPlacements, rememberPlacements, spawnGroup, spawnMatching, expandArmyPlacement | 单条 placement 的实例数上限 |
| [SceneAnchorRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneAnchorRuntime.js) | 155 | SceneAnchorRuntime | syncAnchors, clearScene, getAnchor, getAnchors, getAnchorsByScene, dispose | 场景锚点实体运行时（map-scene-mapping-design.md §5-①） |
| [SceneCampfireService.js](file:///d:/yijian18-engine/src/core/scene/SceneCampfireService.js) | 1188 | SceneCampfireService | lightCampfire, updateCampfireAnimation, renderAtmosphere, renderCampfireBottom, renderCampfireTop, renderFuelStatus, renderRespawnCountdown, checkCampfireCollision … | 地面组合图层键（flame 是点燃态覆盖层，不参与层级调整） |
| [SceneClimbTargetResolver.js](file:///d:/yijian18-engine/src/core/scene/SceneClimbTargetResolver.js) | 326 | SceneClimbTargetResolver | resolve | 从已投影的世界对象解析最近攀爬面 |
| [SceneEntitySelection.js](file:///d:/yijian18-engine/src/core/scene/SceneEntitySelection.js) | 802 | SceneEntitySelection | handleInput, update, select, deselect, handleCancelKey, inspect, pickEntityAt, renderGround … | SceneEntitySelection - 实体点选状态机（认识世界的工具） |
| [SceneNavigationProjection.js](file:///d:/yijian18-engine/src/core/scene/SceneNavigationProjection.js) | 70 | SceneNavigationProjection | capture, apply, restore | 将已验证的导航事实投影到宿主状态 |
| [SceneObjectProjector.js](file:///d:/yijian18-engine/src/core/scene/SceneObjectProjector.js) | 222 | SceneObjectProjector | project, projectScene, verifyNoSharedReferences | 场景逻辑对象投影 |
| [SceneObjectSelector.js](file:///d:/yijian18-engine/src/core/scene/SceneObjectSelector.js) | 51 |  |  |  |
| [ScenePathLibrary.js](file:///d:/yijian18-engine/src/core/scene/ScenePathLibrary.js) | 67 | ScenePathLibrary | collectPaths | ScenePathLibrary - 场景剧情路径库（场景顶层 paths 的运行时收集器） |
| [ScenePickedObjectObserver.js](file:///d:/yijian18-engine/src/core/scene/ScenePickedObjectObserver.js) | 40 | ScenePickedObjectObserver | scan | Scans compatible scene object lists for objects already marked as picked. |
| [ScenePlacementRuntime.js](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js) | 1460 | ScenePlacementRuntime | setGroupOffset, getGroupOffset, setProjection, upsertProjectionPlacements, removeProjectionPlacements, getPlacements, findLivePlacementValue, inspectPlacement … | 生成与 canonical 放置定义绑定的稳定签名 |
| [SceneSpatialGeometry.js](file:///d:/yijian18-engine/src/core/scene/SceneSpatialGeometry.js) | 54 |  |  | 将 ECS 实体投影为“脚点锚点 + 真实精灵边界”的通用空间目标 |
| [SceneTerrainBinding.js](file:///d:/yijian18-engine/src/core/scene/SceneTerrainBinding.js) | 256 | SceneTerrainBinding | setEffectZoneRenderer, setEffectZones, clearEffectZoneRenderer, collectBuffZones, renderBuffZones, collectScenePaths, getCollisionShapes, checkTerrainCollision … | 逐索引比较两个 terrain 引用列表是否不同（模块级函数，热路径零闭包分配） |
| [SceneTerrainCollision.js](file:///d:/yijian18-engine/src/core/scene/SceneTerrainCollision.js) | 1101 | SceneTerrainCollision | setJumpSystem, setClimbSystem, setWaterFlowSystem, resolveEntities, resolveTerrains, isPositionBlocked, queryWaterSurfaceAt, isStandableLocation … | SceneTerrainCollision - 地形碰撞与区域收集（框架级） |
| [SceneWorldInteraction.js](file:///d:/yijian18-engine/src/core/scene/SceneWorldInteraction.js) | 350 | SceneWorldInteraction | handleUIClick, handleMinimapDrag, handleGatheringCancel, handlePickupInput, handlePickupClick, tryCanonicalInteract, tryRangePickup, shouldYieldToNearPickup … | 统一处理 UI/世界点击、点击拾取、兼容轻功入口与右键反馈 |
| [SceneWorldQuery.js](file:///d:/yijian18-engine/src/core/scene/SceneWorldQuery.js) | 51 | SceneWorldQuery | findProjectedObject | Read-only scene-world query facade. Projected scene objects are always consumed |
| [WaterSourceResolver.js](file:///d:/yijian18-engine/src/core/scene/WaterSourceResolver.js) | 215 | WaterSourceResolver | fromScene, collectWaterSources, distanceTo, nearestSource | WaterSourceResolver - 水源解析 |
| [CollisionComponent.js](file:///d:/yijian18-engine/src/ecs/components/CollisionComponent.js) | 28 | CollisionComponent<Component> |  | 实体物理碰撞中心相对 Transform 脚点的偏移和可选椭圆占地 |
| [MovementComponent.js](file:///d:/yijian18-engine/src/ecs/components/MovementComponent.js) | 224 | MovementComponent<Component> | setSpeed, setVelocity, setPath, clearPath, moveToNextPathPoint, hasReachedTarget, calculateVelocityToTarget, updateDirection … | 移动组件 - 管理实体的移动相关数据 |
| [WorldTerrainRenderer.js](file:///d:/yijian18-engine/src/rendering/WorldTerrainRenderer.js) | 206 | WorldTerrainRenderer | setTerrainData, setResolver, queryVisible, render, addShape, clear | WorldTerrainRenderer - 全局地形渲染器 |
| [ClimbSystem.js](file:///d:/yijian18-engine/src/systems/ClimbSystem.js) | 501 | ClimbSystem | startClimb, startControlledClimb, isClimbing, isControlledClimb, isAtControlledExit, getControlledClimbPresentation, finishControlledClimb, update … | 通用攀爬执行器 |
| [CollisionSystem.js](file:///d:/yijian18-engine/src/systems/CollisionSystem.js) | 296 | CollisionSystem | onCollision, update, createPositionBlocker, setCollidableLayers | 碰撞检测系统 - 处理实体之间的碰撞检测和推开 |
| [DungeonSystem.js](file:///d:/yijian18-engine/src/systems/DungeonSystem.js) | 843 | DungeonReward, DungeonWave, DungeonInstance, DungeonTemplate | calculateRewards, getTotalEnemyCount, start, onEnemyKilled, addWave, startNextWave, update, complete … | 副本系统 - 管理副本创建、进入、奖励和特殊机制 |
| [FlightSystem.js](file:///d:/yijian18-engine/src/systems/FlightSystem.js) | 481 | FlightSystem | setParticleSystem, setFloatingTextManager, setCamera, isPlayerFlying, startFlight, update, updateChargePhase, updateFlyPhase … | FlightSystem - 轻功飞行系统 |
| [JumpSystem.js](file:///d:/yijian18-engine/src/systems/JumpSystem.js) | 469 | JumpSystem | setPathProbe, setParticleSystem, startJump, isJumping, getLastLanding, clearLastLanding, setLandCallback, addJumpListener … | 通用跳跃系统 |
| [LocomotionSystem.js](file:///d:/yijian18-engine/src/systems/LocomotionSystem.js) | 131 | LocomotionSystem | execute, isBusy, update, getClimbPresentation, isAtControlledClimbExit, finishControlledClimb, cancelClimb, getControlledClimbDetachCooldown … | 位移能力执行层 |
| [MapSystem.js](file:///d:/yijian18-engine/src/systems/MapSystem.js) | 758 | Portal, GameMap, MapSystem | canUse, checkUnlockCondition, isInRange, unlock, getPortal, getAllPortals, checkPortalTrigger, complete … | 地图系统 - 管理多地图、传送点和地图切换 |
| [MovementSystem.js](file:///d:/yijian18-engine/src/systems/MovementSystem.js) | 1061 | MovementSystem | setPlayerEntity, setMoveIntentRouter, tryRerouteAfterContact, isContactMovementLocked, setMovementContact, restoreContactLockAnchor, setCollisionMap, setMapData … | 移动系统 - 处理实体的移动逻辑 |
| [PathfindingSystem.js](file:///d:/yijian18-engine/src/systems/PathfindingSystem.js) | 290 | MinHeap, PathfindingSystem | size, push, pop, findPath | 有界网格 A*；只消费调用方提供的只读阻挡查询 |
| [TimeSystem.js](file:///d:/yijian18-engine/src/systems/TimeSystem.js) | 290 | TimeSystem | getCurrentPeriod, getProgress, getDarknessOpacity, hasAtmosphereOverlay, getTintColor, getCurrentDay, setCurrentDay, advanceDays … | TimeSystem - 游戏时间系统 |
| [WaterFlowSystem.js](file:///d:/yijian18-engine/src/systems/WaterFlowSystem.js) | 309 | WaterFlowSystem | isActiveFor, getPhase, startLanding, update, cleanup | WaterFlowSystem - 落水冲走与挣扎上岸（框架级） |
| [WeatherSystem.js](file:///d:/yijian18-engine/src/systems/WeatherSystem.js) | 1001 | WeatherSystem | getFogImageIds, getSunbeamImageIds, setFogImages, setSunbeamImages, setWeather, setDebugWeatherOverride, clearDebugWeatherOverride, getVisualWeather … | 风强归一化上限 |
| [DungeonPanel.js](file:///d:/yijian18-engine/src/ui/DungeonPanel.js) | 455 | DungeonPanel<UIElement> | show, hide, toggle, handleClick, handleMouseMove, getDungeonAtPosition, getDifficultyAtPosition, isPointInCloseButton … | 副本面板UI组件 - 显示副本列表和进入界面 |
| [InteractionChoiceView.js](file:///d:/yijian18-engine/src/ui/InteractionChoiceView.js) | 297 | InteractionChoiceView<UIElement> | open, close, setBusy, moveSelection, activateSelected, handleInput, handleMouseClick, render | 通用空间交互选择窗 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(11)、「输入与平台适配」(8)、「表现配置、特效与音频」(4)、「渲染」(4)、「军团与大地图战争」(3)、「ECS 内核」(3)、「角色、NPC 与实体生命周期」(3)、「UI 框架」(2)、「编辑器基础设施」(1)、「动画与骨骼」(1)、「资源与清单」(1)、「任务、触发、教程与对话」(1)
- 下游：「场景运行时」(24)、「三国张角剧情场景流程」(18)、「大地图与行军」(7)、「场景编辑器」(5)、「建设与城镇治理」(3)、「任务、触发、教程与对话」(3)、「UI 框架」(2)、「ECS 内核」(2)、「角色、NPC 与实体生命周期」(2)、「资源与清单」(1)、「表现配置、特效与音频」(1)、「效果与状态」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `position`（POSITION_SCHEMA） | `x*`(number)、`y*`(number)、`elevation`(number) |

### 内容数据
- 工程字段：scenes（array[20]）
<!-- AUTO-INVENTORY:END -->
