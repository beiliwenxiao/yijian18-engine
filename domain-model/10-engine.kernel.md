# 引擎内核与注册表（engine.kernel）

> 层：引擎平台层｜引擎启动与帧循环、工程文档的校验与装配、只读定义注册表，以及日志、时间、随机数等全局约定

## 1. 领域定义

把一份工程文档（GameProject）在进入运行之前校验成不可变的规范快照（CanonicalSnapshot），并据此一次性装配出运行时对象；同时提供所有上下文共用的一组底层约定。

**负责**

- 最外层启动：入口、引擎实例、帧循环、平台判定、浏览器宿主访问边界，见 [main.js](file:///d:/yijian18-engine/src/main.js#L29-L72)、[GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L71-L346)、[PlatformBootstrap.js](file:///d:/yijian18-engine/src/core/PlatformBootstrap.js#L13-L105)、[PlatformProfile.js](file:///d:/yijian18-engine/src/core/PlatformProfile.js#L13-L152)。
- 工程文档的加载与装配：分片合并、`$ref` 解析、校验、影子装配与原子发布，见 [projectShards.js](file:///d:/yijian18-engine/src/core/projectShards.js#L13-L98) 与 [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L289-L300)。
- 定义的只读索引与查询：[DefinitionRepository.js](file:///d:/yijian18-engine/src/core/DefinitionRepository.js#L349-L462)、[Registry.js](file:///d:/yijian18-engine/src/core/Registry.js#L10-L64)、[ConfigConsumptionRegistry.js](file:///d:/yijian18-engine/src/core/ConfigConsumptionRegistry.js#L169-L296)。
- 工程文档自身的四个规范模型：`GAME_PROJECT_META_SCHEMA`、`GAME_PROJECT_INTEGRATION_SCHEMA`、`GAME_PROJECT_LIBRARY_SCHEMA`、`GAME_PROJECT_SCHEMA`，位于 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L938-L1088)。
- 通用工具：日志、错误处理、定时器边界、对象池、确定性随机数、性能监控、调试工具。
- 规范快照（CanonicalSnapshot）以及只读的运行时配置视图：[CanonicalSnapshot.js](file:///d:/yijian18-engine/src/core/CanonicalSnapshot.js#L87-L146)。

**不负责**

- 规范模型的登记入口与字段校验器。`createContentValidator` 与候选管线 `CanonicalCandidatePipeline` 位于 `src/core/validation/`，归「编辑器基础设施」。
- 示例游戏侧的装配适配。`SanguoGameLoaderCoordinator` 把 GameLoader 接到具体场景，并注册项目专属的触发器动作；它位于 `example/sanguo_zhangjiao/systems/`，归「三国张角剧情场景流程」。
- 被装配的运行时系统本身。触发器、黑板、对话、任务归「任务、触发、教程与对话」与「AI 与行为」，成长、技能、战斗集成归各自的上下文，GameLoader 只负责创建并接线。
- 场景内的系统调度、帧管线与场景切换，归「场景运行时」。GameEngine 只提供进程级的帧循环。
- 规范模型的业务含义。[CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L1090-L1146) 的 `CANONICAL_SCHEMAS` 共收录 55 个模型，只有上述 4 个归本上下文，其余分属其它上下文。

**上游与下游**

- 上游：GameLoader 为完成装配直接 import 了触发器、任务编译、成长、能力策略、战斗集成等模块，因此在代码依赖上，本上下文是「任务、触发、教程与对话」「物品、背包与掉落」「命令、事务与事件总线」「存档与快照」的下游。
- 下游：几乎所有上下文都 import 日志、随机数、定时器或平台档案。依赖最重的是「场景运行时」，它与本上下文在代码上互相依赖。

### 启动链

引擎自带的入口按下面的顺序执行：

1. `onDomReady` 等待 DOM 就绪，`checkBrowserCompatibility` 确认浏览器支持 Canvas 与 requestAnimationFrame，然后执行 `main`。
2. `resolveGameCanvas` 取得画布并创建 GameEngine；`exposeGameEngine` 把实例挂到 `window.gameEngine`，供调试工具访问。
3. `gameEngine.init()` 依次完成：创建 ErrorHandler；用 `pickBackend` 选择并初始化渲染后端；创建 AssetManager、InputManager、SceneManager；注册 `Login`、`Character`、`Game` 三个场景并切换到 `Login`；创建 DebugTools 并挂到 `window.debugTools`。
4. `gameEngine.start()` 启动帧循环：按 requestAnimationFrame 把帧率限制在 60，每帧依次轮询手柄、分发场景输入、更新场景、更新调试工具、清除本帧输入状态，最后渲染场景与调试信息。

示例游戏不经过 `main.js` 与 GameEngine，它的入口写在 [index.html](file:///d:/yijian18-engine/example/sanguo_zhangjiao/index.html#L1363-L1416)：

1. 宿主创建 AssetManager、SceneManager 和 DataDrivenPrologueScene，并切换到该场景。
2. 场景进入时调用 `_initGameLoader`，转到游戏侧协调器的 `initializeGameLoader`：创建 SceneGameLoaderBridge，由它创建 GameLoader 并调用 `load('game.project.json', deps)`。
3. GameLoader 取回主文件，用 `mergeShardedProject` 合并分片，用 `_resolveRefs` 递归替换 `$ref`，然后进入 `assemble`。
4. `assemble` 把工程交给候选管线：解析、补默认值、结构校验、引用校验、业务规则校验、规范化；通过后生成规范快照与定义仓库，见 [CanonicalCandidatePipeline.js](file:///d:/yijian18-engine/src/core/validation/CanonicalCandidatePipeline.js#L50-L102)。
5. GameLoader 在一份影子草稿上构建黑板、触发器、注册表、战斗集成、任务编译结果、成长系统、配置消费快照和各外部消费方的提交草稿，见 [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L474-L549)。
6. 发布时逐个提交外部消费方，全部成功后才把 GameLoader 的字段整体换成新的一份；任何一个失败，就回滚已提交的部分并恢复上一次成功装配的对象，见 [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L551-L624)。
7. 桥接层执行场景给出的 `onReady`：场景把定义仓库接入命令网关，向权威快照服务登记叙事状态的采集口，登记资源清单，并把内容库中的主角定义应用到玩家实体。
8. 协调器等待世界加载完成，校验放置点并生成已加载区块的放置物。
9. 宿主等世界加载、GameLoader、世界运行时三项都就绪后隐藏加载屏，再调用 `fireSceneEnterTriggers`，以 `triggerSystem.fireAndWait('sceneEnter', { sceneId })` 启动场景编排，见 [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L46-L66)。这一步刻意放在加载屏隐藏之后，因为编排触发器可能包含等待对话或教程完成的步骤，加载屏遮住画面时双方会互相等待。

构建时，[vite.config.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/vite.config.js#L23-L50) 把 `assets`、`data`、`config`、`project` 四个目录和 `game.project.json` 一并拷贝到产物根目录，运行时按相对路径读取主文件和分片。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 工程文档（GameProject） | 一个游戏的全部定义数据：主文件 `game.project.json`，加上它声明的分片和 `$ref` 引用的文件 | `GAME_PROJECT_SCHEMA` | `game.project.json`、`project/*.json` |
| 分片（shard） | 主文件 `shards` 字段把某个顶层字段整体放进独立 JSON；加载时用分片内容整体替换同名字段，只做浅合并 | [mergeShardedProject](file:///d:/yijian18-engine/src/core/projectShards.js#L67-L75) | 主文件的 `shards` 声明 |
| `$ref` 引用 | 文档任意位置的 `{ "$ref": "相对路径" }`，加载时取回内容并原地替换；与分片的区别是它可以出现在任意深度，且只替换一个值 | [_resolveRefs](file:///d:/yijian18-engine/src/core/GameLoader.js#L803-L826) | 例如 `assetManifest`、`presentation` |
| 候选管线（CanonicalCandidatePipeline） | 校验并规范化工程文档的固定流程：解析、补默认值、结构校验、引用校验、业务规则、规范化；未通过的候选不进入运行 | [assemble](file:///d:/yijian18-engine/src/core/GameLoader.js#L630-L661) | 运行时对象 |
| 规范快照（CanonicalSnapshot） | 校验通过后冻结的工程事实源，带定义修订号；定义在本上下文 | [CanonicalSnapshot.js](file:///d:/yijian18-engine/src/core/CanonicalSnapshot.js#L120-L146) | 运行时对象 |
| 定义仓库（DefinitionRepository） | 按类别（kind）和 `id` 建立的只读定义索引，同时执行跨定义的引用校验并产出非阻断告警 | [fromSnapshot](file:///d:/yijian18-engine/src/core/DefinitionRepository.js#L366-L453) | 运行时对象，内容来自工程文档 |
| 注册表（Registry） | 给使用方的只读门面，一个类别一个实例，只有 `get`、`has`、`all`、`ids`、`size`；不持有数据，写入方法一律抛错 | [Registry.js](file:///d:/yijian18-engine/src/core/Registry.js#L14-L48) | 委托定义仓库 |
| 标准注册类别（STANDARD_REGISTRY_KINDS） | 引擎预先创建注册表门面的内容库类别清单；不在清单里的类别仍可经定义仓库查询 | [Registry.js](file:///d:/yijian18-engine/src/core/Registry.js#L50-L64) | 无 |
| 定义修订号（definitionRevision） | 每次成功装配加一的版本号；`lockDefinitionRevision` 可以固定一次命令开始时的定义版本 | [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L630-L666) | 存档只记录修订号与 id 引用 |
| 配置消费登记（ConfigConsumptionRegistry） | 声明工程文档中哪些配置路径由哪个消费者读取；装配时据此生成只读配置视图并做覆盖校验 | [build](file:///d:/yijian18-engine/src/core/ConfigConsumptionRegistry.js#L200-L208)，由 GameLoader 装配时调用 | 运行时对象 |
| 影子草稿与发布 | 装配先在临时对象上构建全部运行时，全部成功后再一次性替换到 GameLoader 的字段上 | [_publishShadowDraft](file:///d:/yijian18-engine/src/core/GameLoader.js#L551-L624) | 运行时对象 |
| 运行配置快照（RuntimeConfigSnapshot） | 规范快照中供运行时读取的只读配置子集，例如 `debug`、`system`、`presentation` | [CanonicalSnapshot.js](file:///d:/yijian18-engine/src/core/CanonicalSnapshot.js#L87-L118) | 运行时对象 |
| 平台档案（PlatformProfile） | 两个互相独立的判定：`platform` 取 `desktop` 或 `mobile`，决定界面策略；`host` 取 `web`、`electron`、`capacitor` 或 `weapp`，决定可用的平台接口和渲染后端默认值 | [PlatformProfile.js](file:///d:/yijian18-engine/src/core/PlatformProfile.js#L31-L81) | 可用 URL 参数 `platform` 覆盖 |
| 宿主访问边界（PlatformBootstrap） | 浏览器 DOM 与全局对象访问的集中入口，`main.js` 只通过它取画布、更新加载进度、显示错误 | [PlatformBootstrap.js](file:///d:/yijian18-engine/src/core/PlatformBootstrap.js#L19-L105) | 页面元素 id |
| 调试日志开关（IS_TEST） | 全局唯一的日志开关：`log`、`debug`、`info` 受它控制，`warn`、`error` 始终输出 | [Logger.js](file:///d:/yijian18-engine/src/core/Logger.js#L58-L138) | 无 |
| 定时器边界（Timers） | 对 `setTimeout`、`setInterval` 及对应清除函数的薄封装，业务代码不直接使用平台定时器 | [Timers.js](file:///d:/yijian18-engine/src/core/Timers.js#L6-L28) | 无 |
| 确定性随机数（RNG） | mulberry32 伪随机发生器，同一种子得到同一序列，状态可以序列化 | [RNG.js](file:///d:/yijian18-engine/src/core/RNG.js#L29-L77) | `{ state }` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 工程装配 | GameLoader | 任一时刻要么完整持有上一次成功装配的全部运行时对象，要么整体换成新的一份；装配失败时保留旧状态并记录 `lastValidationErrors` | [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L551-L661) |
| 定义索引 | DefinitionRepository | 同一类别内 `id` 必须是非空字符串且唯一；声明为全局唯一的定义跨类别也不能重名；定义与索引全部冻结；引用悬空时抛出 `DefinitionRepositoryValidationError` | [DefinitionRepository.js](file:///d:/yijian18-engine/src/core/DefinitionRepository.js#L366-L453) |
| 标准注册表 | Registry，每个类别一个 | 自身被冻结且不持有数据，全部查询委托给同一修订号的定义仓库；`register`、`registerAll`、`remove`、`clear` 抛出 `readOnlyDefinitionRegistry` 错误 | [Registry.js](file:///d:/yijian18-engine/src/core/Registry.js#L14-L48) |
| 配置消费快照 | ConfigConsumptionSnapshot | 消费者视图、消费记录和状态记录全部冻结；构建时任一覆盖错误都会使整次构建失败 | [ConfigConsumptionRegistry.js](file:///d:/yijian18-engine/src/core/ConfigConsumptionRegistry.js#L123-L137) |
| 分片声明 | 主文件的 `shards` 字段 | 字段名必须是安全标识符且不是保留字段；路径必须以 `.json` 结尾、是相对路径、不含 `..`、不重复 | [projectShards.js](file:///d:/yijian18-engine/src/core/projectShards.js#L25-L55) |
| 引擎实例 | GameEngine | `isRunning` 为 false 时循环立即退出；重复调用 `start` 被忽略；更新和渲染中的异常被捕获并交给 ErrorHandler，循环不中断 | [GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L206-L346) |
| 对象池 | ObjectPool | 只有处于活跃集合中的对象才能归还；归还时先执行重置函数；池内对象数不超过 `maxSize` | [ObjectPool.js](file:///d:/yijian18-engine/src/core/ObjectPool.js#L52-L104) |

## 4. 领域事件与命令

### 发布的领域事件

- 内核模块不向事件总线发布领域事件。配置消费登记在装配时生成的 `events` 与 `status` 是消费记录，`eventType` 取 `runtimeConfigConsumed` 或 `configConsumed`，只保存在消费快照中。
- 供查阅：游戏侧装配协调器（归「三国张角剧情场景流程」）把玩法系统的回调转发为触发器事件，事件名由「前缀.事件名」拼成，前缀共五种：`construction`、`production`、`vehicle`、`vehicleLogistics`、`mannedStructure`，见 [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L254-L270)。
- 触发器系统发出的 `triggerStart`、`triggerEnd`、`triggerFailed` 归「任务、触发、教程与对话」上下文，本上下文不发布。

### 消费的领域事件

- 本上下文的模块不订阅领域事件。游戏侧装配协调器（归「三国张角剧情场景流程」）订阅 `triggerStart`，只用于打印触发器执行日志，见 [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L173-L176)。

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| 加载与装配（GameLoader） | `load`、`assemble`、`validateProjectCandidate`、`validatePlacementReferences`、`update`、`dispose` | `load` 从 URL 读取，`assemble` 接受已解析的对象；`update` 每帧驱动计时触发器 |
| 查询定义（GameLoader） | `getRegistry`、`registries`、`definitionRepository`、`lockDefinitionRevision`、`getConfigConsumer`、`getValidationReport` | 取某类定义的注册表，固定命令所用的定义版本，取配置消费视图，取校验错误文本 |
| 叙事状态存读（GameLoader） | `serialize`、`validateSerialized`、`deserialize` | 结果包含 `blackboard`、`triggers` 和可选的 `progression`，并同步写入存档文档的 `narrative` 节点 |
| 定义仓库与注册表 | `DefinitionRepository.fromSnapshot`、`get`、`has`、`all`、`ids`、`warnings`；Registry 的 `get`、`has`、`all`、`ids`、`size`、`serialize` | 全部是只读查询；Registry 的 `serialize` 只记录类别、定义修订号和 id 列表 |
| 分片 | `mergeShardedProject`、`splitShardedProject`、`normalizeShardDeclaration`、`findShardFieldDuplication` | 加载端合并，保存端拆分，声明校验，保存一致性检查 |
| 配置消费登记 | `registerPath`、`registerDefinition`、`build` | 登记路径消费者与定义消费者，装配时生成消费快照 |
| 触发器动作（由游戏侧协调器注册，归「三国张角剧情场景流程」） | `s01Survival`、`reputation.adjust`、`buildingNpc.execute`、`warSupply.applyLoss`、`army.form`、`s09Encounter.recordOutcome`，以及经 `registerSceneTriggerActions` 登记的 `spawnPlacements`、`despawnPlacements` | 供触发器的 `do` 步骤按名称调用；动作的语义分属各玩法上下文 |
| 引擎与监控 | GameEngine 的 `init`、`start`、`stop`；PerformanceMonitor 的 `startMeasurement`、`stopMeasurement`、`getMeasurementSnapshot` | 引擎生命周期；一次明确标识的性能采样 |

`getConfigConsumer`、`getConfigConsumptionStatus` 与 `lockDefinitionRevision` 在仓库中除测试外没有调用方，目前它们的实际作用是装配时的覆盖校验与修订号记录。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 全部上下文 | 共享内核 | Logger、RNG、Timers、ObjectPool、PlatformProfile 是共同遵守的底层约定：调试日志受 `IS_TEST` 控制，结算随机数使用注入的 RNG，定时不直接使用平台定时器 |
| editor.infra | 上游 / 下游 | GameLoader 用该上下文的 `createContentValidator` 和 `CanonicalCandidatePipeline` 校验并规范化工程文档；编辑器反向使用 `validateProjectCandidate`、`assemble` 和 `splitShardedProject` 校验并保存工程 |
| save | 上游 / 下游 | GameLoader import 该上下文的 `SddStore`，并通过 `serialize`、`deserialize` 把叙事状态镜像到 `narrative` 节点 |
| narrative | 上游 / 下游 | GameLoader 装配 TriggerSystem、登记默认触发动作、调用 `compileQuestProject` 编译任务，并执行对话图的引用校验；游戏侧协调器发出 `sceneEnter` |
| command.transaction | 上游 / 下游 | GameLoader 为触发器创建 CommandAdapter，并要求外部消费方的准备步骤同步完成；游戏侧协调器把定义仓库接入命令网关 |
| items、progression、装备与强化、game.story 等 | 上游 / 下游 | GameLoader 和游戏侧协调器为完成装配直接 import 这些上下文的系统，例如能力策略注册表、成长图系统、技能注册表和各玩法的配置装配 |
| scene.runtime | 宿主 | 场景经 SceneGameLoaderBridge 创建并持有 GameLoader；SceneDiagnostics 创建 PerformanceOptimizer 和 PerformanceMonitor，帧管线调用它们的节流判断与更新。代码依赖在两个方向上都存在 |
| render、input.platform、ui.framework、network.social | 上游 / 下游 | 这些上下文 import PlatformProfile 来决定渲染后端默认值、输入提示和界面策略 |
| asset、scene.runtime、character、network.social | 上游 / 下游 | GameEngine 的 `initSystems` 直接创建 AssetManager、InputManager、SceneManager，并注册 `Login`、`Character`、`Game` 三个场景 |
| world.scene | 上游 / 下游 | 场景放置运行时在生成实体之前调用 `gameLoader.validatePlacementReferences` 校验放置点引用的定义 |
| 编辑器层各上下文 | 创作 | 编辑器产出工程文档及其分片，是本上下文加载的定义来源；保存入口是 `/api/save-file`，分片写入 `project/` 目录 |

## 6. 数据契约

### 定义

工程文档主文件是 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json)，结构由 `GAME_PROJECT_SCHEMA`（schema id 为 `gameProject`）约束：

- 必填字段：`schemaVersion`、`meta`、`assetManifest`、`presentation`、`variables`、`worldMap`、`scenes`、`dialogues`、`quests`、`triggers`、`tutorials`、`library`、`integration`。
- 可选字段：`extensions`、`consumptionRequirements`、`system`、`progression`、`construction`、`supply`、`companionRule`、`armyOrders`、`downedDrop`、`worldLogic`、`battles`、`rescues`、`scenarios`、`capabilityCatalog`、`strategyCatalog`、`taskGraphs`、`flowGroups`、`triggerCatalog`，以及已弃用的 `sceneEvents`。
- 未声明的顶层字段默认放行，例如 `shards`、`audio`、`logistics`；只有 `allowUnknown` 为 false 的模型才拒绝未知字段。

本上下文拥有的四个规范模型：

| 常量 | schema id | 关键字段 |
|---|---|---|
| `GAME_PROJECT_META_SCHEMA` | `gameProjectMeta` | 必填 `id`、`name`、`version`、`schema`；可选 `campaignId` |
| `GAME_PROJECT_INTEGRATION_SCHEMA` | `gameProjectIntegration` | 必填 `battle`，按 `battleIntegration` 校验：`resultSource` 取 `localMock` 或 `external`，并且同名的配置块必须存在；不允许未知字段 |
| `GAME_PROJECT_LIBRARY_SCHEMA` | `gameProjectLibrary` | 16 个可选的数组字段。`items`、`resourceNodes`、`recipes`、`unitTypes`、`formations`、`heroes`、`ranks`、`convoys` 按各自的条目模型校验；`equipment`、`enemies`、`npcs`、`shops`、`classes`、`skills`、`vehicles`、`buildings` 只声明为数组 |
| `GAME_PROJECT_SCHEMA` | `gameProject` | 工程文档整体，字段见上文 |

工程文档的拆分方式有两种：

- 分片：主文件的 [shards 声明](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L3269-L3277) 把 `commands`、`dialogues`、`library`、`quests`、`triggerCatalog`、`triggers`、`tutorials` 七个字段拆到 `project/` 目录，例如 `library` 对应 `project/library.json`。`shards`、`schemaVersion`、`meta`、`assetManifest`、`presentation`、`variables`、`worldMap`、`scenes`、`integration` 是保留字段，必须留在主文件。
- `$ref`：主文件中的 `assetManifest` 和 `presentation` 通过 [`$ref`](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L10-L15) 分别指向 `assets/manifests/assets.json` 和 `config/presentation.json`。

内容库条目的登记与查询：

- `project/library.json` 的每个顶层键是一个定义类别（kind），数组中的每个条目以 `id` 为键。
- 示例内容库共有 22 个顶层键。其中 15 个在 `GAME_PROJECT_LIBRARY_SCHEMA` 中声明；`armies`、`combatSkills`、`craftSkills`、`gatherSkills`、`players`、`skeletonParts`、`talents` 这 7 个没有声明，依靠默认放行未知字段通过校验。
- 加载时，规范快照把 `library` 下的每个键收集为定义集合，其中 `armies` 先做结构归一；定义仓库再按类别建立索引并冻结，见 [collectDefinitionCollections](file:///d:/yijian18-engine/src/core/CanonicalSnapshot.js#L44-L81)。
- 标准注册类别共 17 个：`npcs`、`enemies`、`items`、`equipment`、`shops`、`classes`、`skills`、`vehicles`、`buildings`、`resourceNodes`、`armies`、`recipes`、`unitTypes`、`formations`、`heroes`、`ranks`、`convoys`。这些类别可以用 `gameLoader.getRegistry(类别)` 取到只读注册表。
- 不在标准注册类别里的键，例如 `players`、`skeletonParts`，仍会进入定义仓库，但只能用 `gameLoader.definitionRepository.get(类别, id)` 查询。

### 运行时状态

- GameLoader 持有装配结果：`project`、`lastSuccessfulSnapshot`、`runtimeConfigSnapshot`、`definitionRepository`、`registries`、`configConsumptionSnapshot`、`blackboard`、`triggerSystem`、`questCompilation`、`battleClient`、`progressionSystem`、`skillRegistry`，以及 `lastValidationErrors`、`lastValidationWarnings` 和定义修订号 `_definitionRevision`。
- `GameLoader.serialize` 返回 `{ blackboard, triggers, progression }`，其中 `progression` 只在传入角色 id 时出现；这份结构由「存档与快照」上下文负责落盘。
- `Registry.serialize` 返回 `{ kind, definitionRevision, ids }`，`RNG.serialize` 返回 `{ state }`。
- 运行配置快照向运行时开放的字段：`definitionRevision`、`debug`、`schemaVersion`、`meta`、`assetManifest`、`presentation`、`extensions`、`progression`、`construction`、`variables`、`system`、`scenes`、`battles`、`rescues`、`dialogues`、`quests`、`triggers`、`tutorials`、`worldMap`、`integration`，全部冻结。
- 日志历史和错误队列只保存在内存中：全局日志器最多保留 1000 条记录，ErrorHandler 最多保留 50 条错误。

### 创作文档

编辑器读写的就是同一份工程文档。保存时 `splitShardedProject` 把分片字段从主文件摘出并写入各自的分片文件，主文件只保留 `shards` 声明和保留字段；主文件中误留了分片字段时，`findShardFieldDuplication` 会把它们列出来。[vite.config.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/vite.config.js#L57-L60) 通过编辑器文件接口插件（EditorFileApiPlugin）的 `allowedProjectPaths` 登记了示例工程主文件的路径。

## 7. 扩展点

新增一类内容库定义，以新类别 `foo` 为例：

1. 定义规范模型：在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js) 中新增 `FOO_SCHEMA`，写法包含 `id` 和 `fields`，需要跨字段约束时再加 `validate`；并把它加入 `CANONICAL_SCHEMAS` 数组。
2. 挂到内容库：在 `GAME_PROJECT_LIBRARY_SCHEMA` 中增加字段 `foo`，类型为数组，`itemSchema` 填模型 id。
3. 让它可以通过注册表查询：在 `STANDARD_REGISTRY_KINDS` 中追加 `'foo'`，之后 `gameLoader.getRegistry('foo')` 可用。
4. 让场景放置点可以引用它，仅在需要时：在 `GameLoader.validatePlacementReferences` 的 `registryNames` 中增加「放置点 kind 到内容库类别」的映射。
5. 登记配置消费路径：在 `createStandardConfigConsumptionRegistry` 中追加一条 `registerPath`，路径模式写作 `library.foo[*].**`。
6. 补数据：在 `project/library.json` 中增加 `foo` 数组。
7. 增加引用校验，可选：在 `DefinitionRepository` 的 `validateKnownReferences` 中补充指向 `foo` 的引用检查；只告警不阻断的检查写入 `warnings`。

各步骤的作用范围：第 1、2 步决定条目能否通过结构校验；第 3 步只影响查询方式，漏掉时数据仍会进入定义仓库，只是取不到注册表；第 5 步只在 `consumptionRequirements` 列出该路径时才是硬性要求。

其它几种扩展：

- 新增不在 `library` 下的顶层定义类别：规范快照只收集固定清单中的类别，即 `scenes`、`dialogues`、`quests`、`triggers`、`tutorials`、`rescues`、`battles`、`endings`、`scenarios`、`commands`、`actions`，以及工程文档 `definitionCollections` 中显式声明的类别。新类别要进入这两处之一，才会被定义仓库索引。
- 把一个字段拆成分片：在主文件的 `shards` 中写「字段名到相对路径」的映射，路径必须以 `.json` 结尾，字段不能是保留字段。示例工程的分片统一放在 `project/` 目录，该目录随构建拷贝。
- 新增触发器动作：项目专属动作在游戏侧装配协调器（归「三国张角剧情场景流程」）的 `registerGameLoaderActions` 中用 `triggerSystem.registerAction(名称, 处理函数)` 注册；触发器可以监听的应用事件类型写在同一协调器的 `triggerWhenApplicationEventTypes` 列表中，见 [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L105-L113)。
- 新增系统或组件：不在本上下文注册。系统由「场景运行时」的装配器和帧管线调度，组件经 `EntityFactory` 挂到实体；新的系统可以直接使用本上下文的 Logger、RNG、Timers 和 ObjectPool。

## 8. 不变式与红线

- 定义只读：注册表的写入方法一律抛错，定义只能通过发布新的规范快照来更换，见 [Registry.js](file:///d:/yijian18-engine/src/core/Registry.js#L29-L38)。
- 装配是原子的：影子草稿全部构建成功之后才发布；外部消费方按顺序提交，失败时逆序回滚，并恢复上一次成功装配的全部对象。
- 校验先于写入：`validateProjectCandidate` 在任何运行状态写入之前完成工程、成长配置、触发器和内容库的预检。
- 外部消费方的准备步骤必须同步完成，返回 Promise 时直接抛出 `TypeError`，见 [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L407-L422)。
- 过期的加载自动失效：`load` 为每次加载分配递增的代次，取回数据后发现代次已变就不再装配；`dispose` 同样使在途加载失效。
- 分片只做浅合并：分片内容整体替换同名字段，保留字段不得分片。
- 取回 JSON 时使用 `contentValidator.parseJson` 而不是 `JSON.parse`，解析错误会带上资源路径记入 `lastValidationErrors`。
- 调试日志受开关控制：`log`、`debug`、`info` 在 `IS_TEST` 为 false 时零输出，`warn`、`error` 始终输出；热路径应先用 `isTestEnabled` 判断或使用 `logLazy`，避免为不会输出的日志构造参数。实例日志器 `logger` 不受该开关控制，只按级别过滤。
- 业务代码不得直接调用 `setTimeout`、`setInterval`，需要定时的系统应注入可暂停的调度器，未注入时经 Timers 边界回落到真实定时器；审计规则 `story-timer` 把被审计代码直接使用定时器视为错误，见 [JavaScriptAuditGate.js](file:///d:/yijian18-engine/src/dev/JavaScriptAuditGate.js)。
- 结算逻辑不得使用 `Math.random` 或 `Date.now`，应使用注入的 RNG；不传种子的 RNG 以时间戳为种子，结果不可复现，只适合演示。
- 帧循环限制为 60 帧，单帧的时间差上限为 100 毫秒；手柄轮询必须放在帧首，否则本帧读到的是上一帧的状态。
- 性能监控保持轻量：只有显式调用 `startMeasurement` 才保存完整帧样本、长任务和内存峰值；1% 低帧率只在指标刷新周期计算，不进入每帧路径，见 [PerformanceMonitor.js](file:///d:/yijian18-engine/src/core/PerformanceMonitor.js#L31-L36)。
- ErrorHandler 模块被导入时就会创建全局实例并注册浏览器错误监听，`GameEngine.init` 又创建第二个实例，两者都会在出错时弹出错误界面，见 [ErrorHandler.js](file:///d:/yijian18-engine/src/core/ErrorHandler.js#L365-L368)。
- 宿主访问尚未完全收口：`main.js` 经 PlatformBootstrap 访问 DOM，但 GameEngine 仍直接使用 `window.addEventListener('resize')` 和 `window.debugTools`，ErrorHandler、DebugTools、PerformanceMonitor 也直接访问 `window` 或 `document`。
- `sceneEnter` 触发器必须在加载屏隐藏之后触发，否则含等待交互步骤的编排会与加载屏互相等待。

## 9. 相关规格与规则文档

- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「第一工程原则」要求效率优先、热路径零分配，是日志开关与性能监控保持轻量的依据；「领域模型文档」一节说明上下文文档与 `contexts.json` 的维护方式；「生产包黑屏排查顺序」与 `vite.config.js` 的构建目标 `es2018` 相关；「美术资源」一节要求内容定义写稳定的 `imageId`。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 12.1 节与第 12.4 节记录了新增 `armies` 内容库时的注册位置，即 `STANDARD_REGISTRY_KINDS` 与 `validatePlacementReferences`；第 16 节说明 `triggerWhenApplicationEventTypes` 白名单由游戏侧装配协调器提供。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第一章说明叙事状态 `campaignContent` 经 GameLoader 的 `serialize` 与 `deserialize` 采集；第 6.4 节说明该采集与存档文档的 `narrative` 节点同源。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：第 2.2 节的触发器注入点，即 GameLoader 装配时登记全部触发器；第 3.3 节的任务编译在 GameLoader 装配时调用。
- [m0-foundation.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/m0-foundation.md)：第 1 节与第 2 节是新增五类内容库的改动清单，涵盖注册类别、规范模型、引用校验和配置消费登记，可作为第 7 节的实例。
- [05-formation-terrain.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/05-formation-terrain.md)：其中提到军阵定义通过加入 `STANDARD_REGISTRY_KINDS` 成为可查询的注册表。

<!-- AUTO-INVENTORY:START -->
### 模块清单（20 个，6,205 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [vite.config.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/vite.config.js) | 80 |  |  | project/ = game.project.json 的 shards 分片目录，与主文件一同随构建拷贝 |
| [CanonicalSnapshot.js](file:///d:/yijian18-engine/src/core/CanonicalSnapshot.js) | 149 | RuntimeConfigSnapshot, CanonicalSnapshot | fromProject, getDefinitions | Canonical project 中具有稳定 ID、可由仓库查询的定义集合 |
| [ConfigConsumptionRegistry.js](file:///d:/yijian18-engine/src/core/ConfigConsumptionRegistry.js) | 351 | ReadonlyConfigView, ConfigConsumerView, ConfigConsumptionSnapshot, ConfigConsumptionRegistry | get, has, project, entries, projection, empty, getConsumer, hasConsumer … | M0 新增五类内容库（空数组时零条目，不触发覆盖校验） |
| [DebugTools.js](file:///d:/yijian18-engine/src/core/DebugTools.js) | 552 | DebugTools |  | 调试工具 |
| [DefinitionRepository.js](file:///d:/yijian18-engine/src/core/DefinitionRepository.js) | 483 | DefinitionRepositoryValidationError<Error>, DefinitionRevisionLock, DefinitionRepository | get, has, warnings, empty, fromSnapshot, all, ids, kinds … | 递归收集触发步骤（branch[] 分支容器是一等步骤类型 |
| [ErrorHandler.js](file:///d:/yijian18-engine/src/core/ErrorHandler.js) | 369 | ErrorHandler |  | 错误处理器 |
| [GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js) | 348 | GameEngine |  | 游戏引擎核心类 |
| [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js) | 831 | GameLoader | questTaskDefinitions, assembleProgression, validateProjectCandidate, createValidationError, getValidationReport, getRegistry, getConfigConsumer, getConfigConsumptionStatus … | GameLoader - 数据驱动游戏装配器（P4） |
| [Logger.js](file:///d:/yijian18-engine/src/core/Logger.js) | 589 | Logger |  | 日志级别枚举 |
| [ObjectPool.js](file:///d:/yijian18-engine/src/core/ObjectPool.js) | 138 | ObjectPool | initialize, acquire, release, releaseAll, clear, getPoolSize, getActiveCount, getTotalCount | ObjectPool - 通用对象池 |
| [PerformanceMonitor.js](file:///d:/yijian18-engine/src/core/PerformanceMonitor.js) | 430 | PerformanceMonitor | setEnabled, toggle, setDrawCallTracking, shouldTrackDrawCalls, startMeasurement, stopMeasurement, startTimer, endTimer … | PerformanceMonitor - 场景性能监控与 P6.2 实测采样器 |
| [PlatformBootstrap.js](file:///d:/yijian18-engine/src/core/PlatformBootstrap.js) | 106 |  |  | 平台引导边界 |
| [PlatformProfile.js](file:///d:/yijian18-engine/src/core/PlatformProfile.js) | 155 |  | platform, isMobile, isDesktop, host, isWeb, isElectron, isCapacitor, isWeapp … | PlatformProfile - 平台判定中心（框架级） |
| [projectShards.js](file:///d:/yijian18-engine/src/core/projectShards.js) | 99 |  |  | GameProject 分片（shards） |
| [Registry.js](file:///d:/yijian18-engine/src/core/Registry.js) | 67 | Registry | get, has, all, ids, size, register, registerAll, remove … | 兼容只读 Registry Facade |
| [RNG.js](file:///d:/yijian18-engine/src/core/RNG.js) | 92 | RNG | next, int, float, chance, pick, serialize, deserialize | 可注入的确定性随机数发生器（§13 约定6） |
| [Timers.js](file:///d:/yijian18-engine/src/core/Timers.js) | 29 |  |  | Timers.js - 定时器边界基础设施（platformInfra） |
| [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js) | 1215 |  | validate | 跨内容、存档和集成边界共享的规范业务模型 |
| [index.js](file:///d:/yijian18-engine/src/data/schema/index.js) | 49 |  |  |  |
| [main.js](file:///d:/yijian18-engine/src/main.js) | 73 |  |  | 游戏入口点 |

### 代码依赖（按 import 计数）

- 上游：「编辑器基础设施」(11)、「任务、触发、教程与对话」(10)、「命令、事务与事件总线」(4)、「物品、背包与掉落」(3)、「资源与清单」(2)、「场景运行时」(2)、「联机、同步与社交」(2)、「渲染」(2)、「大地图与行军」(2)、「角色成长」(2)、「输入与平台适配」(1)、「角色、NPC 与实体生命周期」(1)、「战斗与技能」(1)、「存档与快照」(1)、「采集与生产锻造」(1)
- 下游：「场景运行时」(17)、「任务、触发、教程与对话」(13)、「世界、地形与移动」(11)、「编辑器基础设施」(10)、「角色成长」(9)、「三国张角剧情场景流程」(9)、「战斗与技能」(8)、「联机、同步与社交」(7)、「角色、NPC 与实体生命周期」(7)、「效果与状态」(5)、「命令、事务与事件总线」(5)、「渲染」(5)、「输入与平台适配」(4)、「UI 框架」(4)、「装备与强化」(4)、「表现配置、特效与音频」(3)、「物品、背包与掉落」(3)、「资源与清单」(2)、「军团与大地图战争」(2)、「场景编辑器」(2)、「ECS 内核」(1)、「AI 与行为」(1)、「采集与生产锻造」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `gameProjectMeta`（GAME_PROJECT_META_SCHEMA） | `id*`(string)、`name*`(string)、`version*`(integer)、`schema*`(integer)、`campaignId*`(string) |
| `gameProjectIntegration`（GAME_PROJECT_INTEGRATION_SCHEMA） | `battle*`(object) |
| `gameProjectLibrary`（GAME_PROJECT_LIBRARY_SCHEMA） | `items`(array)、`equipment`(array)、`enemies`(array)、`npcs`(array)、`shops`(array)、`classes`(array)、`skills`(array)、`vehicles`(array)、`buildings`(array)、`resourceNodes`(array)、`recipes`(array)、`unitTypes`(array)、`formations`(array)、`heroes`(array)、`ranks`(array)、`convoys`(array) |
| `gameProject`（GAME_PROJECT_SCHEMA） | `schemaVersion*`(integer)、`meta*`(object)、`assetManifest*`(object)、`presentation*`(object)、`extensions`(object)、`consumptionRequirements`(object)、`system`(object)、`progression`(object)、`construction`(object)、`supply`(object)、`companionRule`(object)、`armyOrders`(object)、`downedDrop`(object)、`worldLogic`(object)、`battles`(array)、`rescues`(array)、`scenarios`(array)、`capabilityCatalog`(array)、`strategyCatalog`(array)、`worldLocations`(array)、`variables*`(object)、`worldMap*`(object)、`scenes*`(array)、`dialogues*`(array)、`quests*`(array)、`taskGraphs`(array)、`flowGroups`(array)、`sceneEvents`(array)、`triggerCatalog`(object)、`triggers*`(array)、`tutorials*`(array)、`library*`(object)、`integration*`(object) |

### 内容数据
- 工程字段：meta（object{5}）、system（object{5}）、integration（object{1}）
- 数据文件：game.project.json（schemaVersion: number, meta: object{5}, assetManifest: object{1}, presentation: object{1}, extensions: object{3}, system: object{5}, progression: object{12}, construction: object{4}, supply: object{11}, companionRule: object{9}, armyOrders: object{5}, downedDrop: object{9}, worldLogic: object{7}, battles: array[7]）、project/library.json（items: array[87], equipment: array[0], enemies: array[33], npcs: array[15], shops: array[0], classes: array[0], vehicles: array[6], buildings: array[21], resourceNodes: array[7], recipes: array[10], unitTypes: array[8], formations: array[14], heroes: array[26], ranks: array[22]）
<!-- AUTO-INVENTORY:END -->
