# 场景运行时（scene.runtime）

> 层：引擎平台层｜场景生命周期、帧管线、系统装配、区块流式加载与场景切换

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
### 模块清单（26 个，10,815 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [LoadedChunk.js](file:///D:/yijian18-engine/src/core/LoadedChunk.js) | 402 | LoadedChunk | prepare, prepareSceneData, commitSceneData, replaceSceneData, validatePrepared, commit, rollbackPrepared, discardPrepared … | detached chunk 容器 |
| [Scene.js](file:///D:/yijian18-engine/src/core/Scene.js) | 141 | Scene |  | 场景基类 |
| [ChunkNavigator.js](file:///D:/yijian18-engine/src/core/scene/ChunkNavigator.js) | 212 | ChunkNavigator | teleport | 大地图区块传送器；所有状态访问和副作用均由构造参数注入 |
| [GameSceneContext.js](file:///D:/yijian18-engine/src/core/scene/GameSceneContext.js) | 163 | GameSceneContext | applyRuntimeConfig, setCanvasRuntime, resetTransient | 场景运行状态的显式分组上下文 |
| [GameSceneRuntime.js](file:///D:/yijian18-engine/src/core/scene/GameSceneRuntime.js) | 585 | GameSceneRuntime | setInput, provide, registerSystem, registerCommandHandler, applyRegistrationPlan, get, registerInputHandler, registerSnapshotProvider … | 场景有状态能力的唯一生命周期 owner |
| [index.js](file:///D:/yijian18-engine/src/core/scene/index.js) | 69 |  |  | core/scene/index.js |
| [PausableClock.js](file:///D:/yijian18-engine/src/core/scene/PausableClock.js) | 52 | PausableClock | now, nowSeconds, pause, resume, isPaused | 单调、可暂停的场景模拟时钟 |
| [RegionCoordinator.js](file:///D:/yijian18-engine/src/core/scene/RegionCoordinator.js) | 130 | RegionCoordinator | switchTo | 跨 Region 两阶段协调器 |
| [RuntimeDebugWiring.js](file:///D:/yijian18-engine/src/core/scene/RuntimeDebugWiring.js) | 37 |  |  | 将唯一 RuntimeConfig 投影到 Scene、Context、Diagnostics 与 TriggerSystem |
| [SceneCameraBounds.js](file:///D:/yijian18-engine/src/core/scene/SceneCameraBounds.js) | 44 | SceneCameraBounds | clamp, clampToWorldIndex | Bounds-only camera projection for streamed or single-scene worlds. |
| [SceneDiagnostics.js](file:///D:/yijian18-engine/src/core/scene/SceneDiagnostics.js) | 652 | SceneDiagnostics | setRuntimeConfig, isDebugEnabled, recordTriggerFailure, recordEventConflict, recordApplicationEventConsumerFailure, getRecords, togglePerformance, startPerformanceMeasurement … | 启动 P6.2 的真实性能采样 |
| [SceneFramePipeline.js](file:///D:/yijian18-engine/src/core/scene/SceneFramePipeline.js) | 680 | SceneFramePipeline | run | SceneFramePipeline - 游戏场景帧更新编排（框架级） |
| [SceneGameLoaderBridge.js](file:///D:/yijian18-engine/src/core/scene/SceneGameLoaderBridge.js) | 207 | SceneGameLoaderBridge | initialize, dispose | SceneGameLoaderBridge - 将 GameLoader 的通用依赖与场景生命周期连接起来 |
| [SceneGameplaySystemAssembler.js](file:///D:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js) | 2769 | SceneGameplaySystemAssembler | initialize, configureAbilities, configureSharedSystems | SceneGameplaySystemAssembler - 通用游戏场景系统装配器 |
| [SceneLifecycleCoordinator.js](file:///D:/yijian18-engine/src/core/scene/SceneLifecycleCoordinator.js) | 190 | SceneLifecycleCoordinator | register, get, track, enter, exit | 进入按 (order,sequence)，退出严格逆序；borrowed 只解除投影 |
| [SceneRenderPipeline.js](file:///D:/yijian18-engine/src/core/scene/SceneRenderPipeline.js) | 1099 | SceneRenderPipeline | render, renderWorldObjects, renderTimeWeatherBadge, renderCombatStateUI | 物品发光源单帧上限（光晕 + 阴影点光源共用，防滥用拖垮阴影批量 pass） |
| [SceneStreamingRuntime.js](file:///D:/yijian18-engine/src/core/scene/SceneStreamingRuntime.js) | 522 | SceneStreamingRuntime | prepare, initialize, getLoadedChunk, prepareLoadedSceneData, dispose | SceneStreamingRuntime owns the generic lifecycle around one WorldStreamingManage… |
| [SceneSystemContainer.js](file:///D:/yijian18-engine/src/core/scene/SceneSystemContainer.js) | 248 | SceneSystemContainer | register, provide, replace, registerAll, resolve, getRegistration, has, getNames … | 以对象身份为边界的场景生命周期容器 |
| [SceneTransitionFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneTransitionFlow.js) | 125 | SceneTransitionFlow | start, reset, shouldPauseWorld, update, render | SceneTransitionFlow - 场景过渡（框架级） |
| [WorldReadyGate.js](file:///D:/yijian18-engine/src/core/scene/WorldReadyGate.js) | 160 | WorldReadyGate | ready, status, resolve, reject, wait, dispose | 汇合多个异步世界资源，并将超时计时器托管给场景资源作用域 |
| [SceneManager.js](file:///D:/yijian18-engine/src/core/SceneManager.js) | 344 | SceneManager |  | 场景管理器 |
| [WorldStreamingManager.js](file:///D:/yijian18-engine/src/core/WorldStreamingManager.js) | 1033 | WorldStreamingManager | configureRegion, initFromRegion, registerStateProvider, worldToChunk, chunkOrigin, getSceneId, getSceneNamespace, getActiveNineGridCoverage … | Region 内唯一九宫格流式状态权威 |
| [GameScene.js](file:///D:/yijian18-engine/src/scenes/GameScene.js) | 787 | GameScene<Scene> | enter, initializeSystems, loadMap, createPlayer, initializePlayerAttributes, onAttributeChanged, applyAttributeEffectsToPlayer, createAttributePanel … | 游戏主场景 |
| [index.js](file:///D:/yijian18-engine/src/scenes/index.js) | 20 |  |  | Scenes module exports |
| [index.js](file:///D:/yijian18-engine/src/systems/index.js) | 55 |  |  | Systems Index |
| [WorldStreamingManager.js](file:///D:/yijian18-engine/src/systems/WorldStreamingManager.js) | 89 | WorldStreamingManager | init, update, getVisibleEntities, getLoadedChunks, worldToChunk, chunkOrigin, getChunkAt, unloadAll … | 旧 systems 路径的无状态兼容适配器 |

### 代码依赖（按 import 计数）

- 上游：「世界、地形与移动」(23)、「任务、触发、教程与对话」(18)、「战斗与技能」(15)、「军需、运输与遭遇」(15)、「角色、NPC 与实体生命周期」(13)、「引擎内核与注册表」(13)、「表现配置、特效与音频」(11)、「军团与大地图战争」(10)、「命令、事务与事件总线」(9)、「物品、背包与掉落」(9)、「角色成长」(9)、「渲染」(9)、「存档与快照」(8)、「联机、同步与社交」(6)、「输入与平台适配」(4)、「装备与强化」(4)、「UI 框架」(4)、「大地图与行军」(4)、「采集与生产锻造」(4)、「AI 与行为」(3)、「建设与城镇治理」(3)、「效果与状态」(1)、「ECS 内核」(1)
- 下游：「三国张角剧情场景流程」(28)、「引擎内核与注册表」(3)、「军团与大地图战争」(3)、「角色、NPC 与实体生命周期」(1)、「联机、同步与社交」(1)

### 事件字面量（启发式提取）

- 发布：`attackPerformed`、`climbPerformed`、`dialogueEnd`
- 监听：无
<!-- AUTO-INVENTORY:END -->
