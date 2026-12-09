# 引擎内核与注册表（engine.kernel）

> 层：引擎平台层｜引擎启动、工程文档加载、通用工具与内容定义注册表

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
### 模块清单（22 个，8,031 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [SanguoGameLoaderCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js) | 745 | SanguoGameLoaderCoordinator<SceneFlowCoordinator> |  | 《三国张角传》的 GameProject 装配协调器 |
| [vite.config.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/vite.config.js) | 73 |  |  | project/ = game.project.json 的 shards 分片目录，与主文件一同随构建拷贝 |
| [ConfigConsumptionRegistry.js](file:///D:/yijian18-engine/src/core/ConfigConsumptionRegistry.js) | 351 | ReadonlyConfigView, ConfigConsumerView, ConfigConsumptionSnapshot, ConfigConsumptionRegistry | get, has, project, entries, projection, empty, getConsumer, hasConsumer … | M0 新增五类内容库（空数组时零条目，不触发覆盖校验） |
| [DebugTools.js](file:///D:/yijian18-engine/src/core/DebugTools.js) | 552 | DebugTools |  | 调试工具 |
| [DefinitionRepository.js](file:///D:/yijian18-engine/src/core/DefinitionRepository.js) | 465 | DefinitionRepositoryValidationError<Error>, DefinitionRevisionLock, DefinitionRepository | get, has, warnings, empty, fromSnapshot, all, ids, kinds … | 递归收集触发步骤（branch[] 分支容器是一等步骤类型 |
| [ErrorHandler.js](file:///D:/yijian18-engine/src/core/ErrorHandler.js) | 369 | ErrorHandler |  | 错误处理器 |
| [GameEngine.js](file:///D:/yijian18-engine/src/core/GameEngine.js) | 348 | GameEngine |  | 游戏引擎核心类 |
| [GameLoader.js](file:///D:/yijian18-engine/src/core/GameLoader.js) | 830 | GameLoader | questTaskDefinitions, assembleProgression, validateProjectCandidate, createValidationError, getValidationReport, getRegistry, getConfigConsumer, getConfigConsumptionStatus … | GameLoader - 数据驱动游戏装配器（P4） |
| [Logger.js](file:///D:/yijian18-engine/src/core/Logger.js) | 589 | Logger |  | 日志级别枚举 |
| [ObjectPool.js](file:///D:/yijian18-engine/src/core/ObjectPool.js) | 138 | ObjectPool | initialize, acquire, release, releaseAll, clear, getPoolSize, getActiveCount, getTotalCount | ObjectPool - 通用对象池 |
| [PerformanceMonitor.js](file:///D:/yijian18-engine/src/core/PerformanceMonitor.js) | 430 | PerformanceMonitor | setEnabled, toggle, setDrawCallTracking, shouldTrackDrawCalls, startMeasurement, stopMeasurement, startTimer, endTimer … | PerformanceMonitor - 场景性能监控与 P6.2 实测采样器 |
| [PlatformBootstrap.js](file:///D:/yijian18-engine/src/core/PlatformBootstrap.js) | 106 |  |  | 平台引导边界 |
| [PlatformProfile.js](file:///D:/yijian18-engine/src/core/PlatformProfile.js) | 155 |  | platform, isMobile, isDesktop, host, isWeb, isElectron, isCapacitor, isWeapp … | PlatformProfile - 平台判定中心（框架级） |
| [projectShards.js](file:///D:/yijian18-engine/src/core/projectShards.js) | 99 |  |  | GameProject 分片（shards） |
| [Registry.js](file:///D:/yijian18-engine/src/core/Registry.js) | 67 | Registry | get, has, all, ids, size, register, registerAll, remove … | 兼容只读 Registry Facade |
| [RNG.js](file:///D:/yijian18-engine/src/core/RNG.js) | 92 | RNG | next, int, float, chance, pick, serialize, deserialize | 可注入的确定性随机数发生器（§13 约定6） |
| [Timers.js](file:///D:/yijian18-engine/src/core/Timers.js) | 29 |  |  | Timers.js - 定时器边界基础设施（platformInfra） |
| [MockDataService.js](file:///D:/yijian18-engine/src/data/MockDataService.js) | 717 | MockDataService |  | 模拟数据服务 |
| [CanonicalSchemas.js](file:///D:/yijian18-engine/src/data/schema/CanonicalSchemas.js) | 1148 |  | validate | 跨内容、存档和集成边界共享的规范业务模型 |
| [index.js](file:///D:/yijian18-engine/src/data/schema/index.js) | 47 |  |  |  |
| [main.js](file:///D:/yijian18-engine/src/main.js) | 73 |  |  | 游戏入口点 |
| [PerformanceOptimizer.js](file:///D:/yijian18-engine/src/systems/PerformanceOptimizer.js) | 608 | SpatialGrid, EntityBatcher, PerformanceOptimizer | getKey, getEntityKeys, insert, remove, query, queryPoint, clear, rebuild … | PerformanceOptimizer - 序章性能优化管理器 |

### 代码依赖（按 import 计数）

- 上游：「任务、触发、教程与对话」(12)、「编辑器基础设施」(10)、「物品、背包与掉落」(4)、「命令、事务与事件总线」(4)、「存档与快照」(3)、「场景运行时」(3)、「资源与清单」(2)、「联机、同步与社交」(2)、「渲染」(2)、「角色成长」(2)、「输入与平台适配」(1)、「角色、NPC 与实体生命周期」(1)、「AI 与行为」(1)、「战斗与技能」(1)、「装备与强化」(1)、「采集与生产锻造」(1)、「大地图与行军」(1)、「三国张角剧情场景流程」(1)、「军需、运输与遭遇」(1)、「军团与大地图战争」(1)
- 下游：「场景运行时」(13)、「世界、地形与移动」(10)、「编辑器基础设施」(9)、「任务、触发、教程与对话」(9)、「角色成长」(9)、「战斗与技能」(8)、「三国张角剧情场景流程」(8)、「联机、同步与社交」(7)、「角色、NPC 与实体生命周期」(7)、「效果与状态」(5)、「渲染」(5)、「输入与平台适配」(4)、「UI 框架」(4)、「装备与强化」(4)、「表现配置、特效与音频」(3)、「物品、背包与掉落」(3)、「资源与清单」(2)、「命令、事务与事件总线」(2)、「军团与大地图战争」(2)、「场景编辑器」(2)、「存档与快照」(1)、「ECS 内核」(1)、「AI 与行为」(1)、「采集与生产锻造」(1)

### 事件字面量（启发式提取）

- 发布：`construction`、`mannedStructure`、`production`、`vehicle`、`vehicleLogistics`
- 监听：无

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `gameProjectMeta`（GAME_PROJECT_META_SCHEMA） | `id*`(string)、`name*`(string)、`version*`(integer)、`schema*`(integer)、`campaignId*`(string) |
| `gameProjectIntegration`（GAME_PROJECT_INTEGRATION_SCHEMA） | `battle*`(object) |
| `gameProjectLibrary`（GAME_PROJECT_LIBRARY_SCHEMA） | `items`(array)、`equipment`(array)、`enemies`(array)、`npcs`(array)、`shops`(array)、`classes`(array)、`skills`(array)、`vehicles`(array)、`buildings`(array)、`resourceNodes`(array)、`recipes`(array)、`unitTypes`(array)、`formations`(array)、`heroes`(array)、`ranks`(array)、`convoys`(array) |
| `gameProject`（GAME_PROJECT_SCHEMA） | `schemaVersion*`(integer)、`meta*`(object)、`assetManifest*`(object)、`presentation*`(object)、`extensions`(object)、`consumptionRequirements`(object)、`system`(object)、`progression`(object)、`construction`(object)、`supply`(object)、`companionRule`(object)、`armyOrders`(object)、`downedDrop`(object)、`worldLogic`(object)、`battles`(array)、`rescues`(array)、`scenarios`(array)、`capabilityCatalog`(array)、`strategyCatalog`(array)、`variables*`(object)、`worldMap*`(object)、`scenes*`(array)、`dialogues*`(array)、`quests*`(array)、`taskGraphs`(array)、`flowGroups`(array)、`sceneEvents`(array)、`triggerCatalog`(object)、`triggers*`(array)、`tutorials*`(array)、`library*`(object)、`integration*`(object) |

### 内容数据
- 工程字段：meta（object{5}）、system（object{5}）、integration（object{1}）
- 数据文件：game.project.json（schemaVersion: number, meta: object{5}, assetManifest: object{1}, presentation: object{1}, extensions: object{3}, system: object{5}, progression: object{12}, construction: object{4}, supply: object{11}, companionRule: object{9}, armyOrders: object{5}, downedDrop: object{9}, worldLogic: object{6}, battles: array[7]）、project/library.json（items: array[86], equipment: array[0], enemies: array[32], npcs: array[14], shops: array[0], classes: array[0], vehicles: array[5], buildings: array[9], resourceNodes: array[7], recipes: array[8], unitTypes: array[8], formations: array[14], heroes: array[16], ranks: array[22]）
<!-- AUTO-INVENTORY:END -->
