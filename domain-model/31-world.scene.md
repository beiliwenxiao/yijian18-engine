# 世界、地形与移动（world.scene）

> 层：游戏玩法层｜地形碰撞与可落脚、移动寻路、跳跃攀爬飞行、场景交互与选取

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
### 模块清单（34 个，15,726 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [Scene1Terrain.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js) | 2362 | Scene1Terrain | isBlocked, getTreeColliders, getClimbableSurfaces, staticCacheRevision, prepareStaticCaches, releaseStaticCaches, collectDecorations, renderBelowDecorations … | 树影只跟随全局方向光 |
| [SanguoPlacementCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoPlacementCoordinator.js) | 82 | SanguoPlacementCoordinator | handleSpawn, checkWaveEvents, removeValues | 《三国张角传》放置点生成后的剧情索引协调器 |
| [PlacementSpawner.js](file:///D:/yijian18-engine/src/core/scene/PlacementSpawner.js) | 652 | PlacementSpawner | forgetPlacements, rememberPlacements, spawnGroup, spawnMatching, expandArmyPlacement | 单条 placement 的实例数上限 |
| [SceneAnchorRuntime.js](file:///D:/yijian18-engine/src/core/scene/SceneAnchorRuntime.js) | 155 | SceneAnchorRuntime | syncAnchors, clearScene, getAnchor, getAnchors, getAnchorsByScene, dispose | 场景锚点实体运行时（map-scene-mapping-design.md §5-①） |
| [SceneCampfireService.js](file:///D:/yijian18-engine/src/core/scene/SceneCampfireService.js) | 1188 | SceneCampfireService | lightCampfire, updateCampfireAnimation, renderAtmosphere, renderCampfireBottom, renderCampfireTop, renderFuelStatus, renderRespawnCountdown, checkCampfireCollision … | 地面组合图层键（flame 是点燃态覆盖层，不参与层级调整） |
| [SceneClimbTargetResolver.js](file:///D:/yijian18-engine/src/core/scene/SceneClimbTargetResolver.js) | 326 | SceneClimbTargetResolver | resolve | 从已投影的世界对象解析最近攀爬面 |
| [SceneEntitySelection.js](file:///D:/yijian18-engine/src/core/scene/SceneEntitySelection.js) | 322 | SceneEntitySelection | handleInput, update, select, deselect, handleCancelKey, inspect, pickEntityAt, renderGround … | SceneEntitySelection - 实体点选状态机（认识世界的工具） |
| [SceneNavigationProjection.js](file:///D:/yijian18-engine/src/core/scene/SceneNavigationProjection.js) | 70 | SceneNavigationProjection | capture, apply, restore | 将已验证的导航事实投影到宿主状态 |
| [SceneObjectProjector.js](file:///D:/yijian18-engine/src/core/scene/SceneObjectProjector.js) | 222 | SceneObjectProjector | project, projectScene, verifyNoSharedReferences | 场景逻辑对象投影 |
| [SceneObjectSelector.js](file:///D:/yijian18-engine/src/core/scene/SceneObjectSelector.js) | 51 |  |  |  |
| [ScenePathLibrary.js](file:///D:/yijian18-engine/src/core/scene/ScenePathLibrary.js) | 67 | ScenePathLibrary | collectPaths | ScenePathLibrary - 场景剧情路径库（场景顶层 paths 的运行时收集器） |
| [ScenePickedObjectObserver.js](file:///D:/yijian18-engine/src/core/scene/ScenePickedObjectObserver.js) | 40 | ScenePickedObjectObserver | scan | Scans compatible scene object lists for objects already marked as picked. |
| [ScenePlacementRuntime.js](file:///D:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js) | 1344 | ScenePlacementRuntime | setProjection, getPlacements, findLivePlacementValue, inspectPlacement, getPendingStateSnapshot, restorePendingStateSnapshot, setPendingStates, addPendingResourceNodeState … | 生成与 canonical 放置定义绑定的稳定签名 |
| [SceneSpatialGeometry.js](file:///D:/yijian18-engine/src/core/scene/SceneSpatialGeometry.js) | 54 |  |  | 将 ECS 实体投影为“脚点锚点 + 真实精灵边界”的通用空间目标 |
| [SceneTerrainBinding.js](file:///D:/yijian18-engine/src/core/scene/SceneTerrainBinding.js) | 253 | SceneTerrainBinding | setEffectZoneRenderer, setEffectZones, clearEffectZoneRenderer, collectBuffZones, renderBuffZones, collectScenePaths, getCollisionShapes, checkTerrainCollision … | 逐索引比较两个 terrain 引用列表是否不同（模块级函数，热路径零闭包分配） |
| [SceneTerrainCollision.js](file:///D:/yijian18-engine/src/core/scene/SceneTerrainCollision.js) | 989 | SceneTerrainCollision | setJumpSystem, setClimbSystem, resolveEntities, resolveTerrains, isPositionBlocked, invalidate, scanEntityJumpPath, rememberEntityPosition … | SceneTerrainCollision - 地形碰撞与区域收集（框架级） |
| [SceneWorldInteraction.js](file:///D:/yijian18-engine/src/core/scene/SceneWorldInteraction.js) | 350 | SceneWorldInteraction | handleUIClick, handleMinimapDrag, handleGatheringCancel, handlePickupInput, handlePickupClick, tryCanonicalInteract, tryRangePickup, shouldYieldToNearPickup … | 统一处理 UI/世界点击、点击拾取、兼容轻功入口与右键反馈 |
| [SceneWorldQuery.js](file:///D:/yijian18-engine/src/core/scene/SceneWorldQuery.js) | 51 | SceneWorldQuery | findProjectedObject | Read-only scene-world query facade. Projected scene objects are always consumed |
| [CollisionComponent.js](file:///D:/yijian18-engine/src/ecs/components/CollisionComponent.js) | 28 | CollisionComponent<Component> |  | 实体物理碰撞中心相对 Transform 脚点的偏移和可选椭圆占地 |
| [MovementComponent.js](file:///D:/yijian18-engine/src/ecs/components/MovementComponent.js) | 224 | MovementComponent<Component> | setSpeed, setVelocity, setPath, clearPath, moveToNextPathPoint, hasReachedTarget, calculateVelocityToTarget, updateDirection … | 移动组件 - 管理实体的移动相关数据 |
| [WorldTerrainRenderer.js](file:///D:/yijian18-engine/src/rendering/WorldTerrainRenderer.js) | 206 | WorldTerrainRenderer | setTerrainData, setResolver, queryVisible, render, addShape, clear | WorldTerrainRenderer - 全局地形渲染器 |
| [ClimbSystem.js](file:///D:/yijian18-engine/src/systems/ClimbSystem.js) | 501 | ClimbSystem | startClimb, startControlledClimb, isClimbing, isControlledClimb, isAtControlledExit, getControlledClimbPresentation, finishControlledClimb, update … | 通用攀爬执行器 |
| [CollisionSystem.js](file:///D:/yijian18-engine/src/systems/CollisionSystem.js) | 263 | CollisionSystem | onCollision, update, createPositionBlocker, setCollidableLayers | 碰撞检测系统 - 处理实体之间的碰撞检测和推开 |
| [DungeonSystem.js](file:///D:/yijian18-engine/src/systems/DungeonSystem.js) | 843 | DungeonReward, DungeonWave, DungeonInstance, DungeonTemplate | calculateRewards, getTotalEnemyCount, start, onEnemyKilled, addWave, startNextWave, update, complete … | 副本系统 - 管理副本创建、进入、奖励和特殊机制 |
| [FlightSystem.js](file:///D:/yijian18-engine/src/systems/FlightSystem.js) | 480 | FlightSystem | setParticleSystem, setFloatingTextManager, setCamera, isPlayerFlying, startFlight, update, updateChargePhase, updateFlyPhase … | FlightSystem - 轻功飞行系统 |
| [JumpSystem.js](file:///D:/yijian18-engine/src/systems/JumpSystem.js) | 434 | JumpSystem | setPathProbe, setParticleSystem, startJump, isJumping, getLastLanding, clearLastLanding, setLandCallback, addJumpListener … | 通用跳跃系统 |
| [LocomotionSystem.js](file:///D:/yijian18-engine/src/systems/LocomotionSystem.js) | 131 | LocomotionSystem | execute, isBusy, update, getClimbPresentation, isAtControlledClimbExit, finishControlledClimb, cancelClimb, getControlledClimbDetachCooldown … | 位移能力执行层 |
| [MapSystem.js](file:///D:/yijian18-engine/src/systems/MapSystem.js) | 758 | Portal, GameMap, MapSystem | canUse, checkUnlockCondition, isInRange, unlock, getPortal, getAllPortals, checkPortalTrigger, complete … | 地图系统 - 管理多地图、传送点和地图切换 |
| [MovementSystem.js](file:///D:/yijian18-engine/src/systems/MovementSystem.js) | 947 | MovementSystem | setPlayerEntity, setMoveIntentRouter, tryRerouteAfterContact, isContactMovementLocked, setMovementContact, restoreContactLockAnchor, setCollisionMap, setMapData … | 移动系统 - 处理实体的移动逻辑 |
| [PathfindingSystem.js](file:///D:/yijian18-engine/src/systems/PathfindingSystem.js) | 290 | MinHeap, PathfindingSystem | size, push, pop, findPath | 有界网格 A*；只消费调用方提供的只读阻挡查询 |
| [TimeSystem.js](file:///D:/yijian18-engine/src/systems/TimeSystem.js) | 290 | TimeSystem | getCurrentPeriod, getProgress, getDarknessOpacity, hasAtmosphereOverlay, getTintColor, getCurrentDay, setCurrentDay, advanceDays … | TimeSystem - 游戏时间系统 |
| [WeatherSystem.js](file:///D:/yijian18-engine/src/systems/WeatherSystem.js) | 1001 | WeatherSystem | getFogImageIds, getSunbeamImageIds, setFogImages, setSunbeamImages, setWeather, setDebugWeatherOverride, clearDebugWeatherOverride, getVisualWeather … | 风强归一化上限 |
| [DungeonPanel.js](file:///D:/yijian18-engine/src/ui/DungeonPanel.js) | 455 | DungeonPanel<UIElement> | show, hide, toggle, handleClick, handleMouseMove, getDungeonAtPosition, getDifficultyAtPosition, isPointInCloseButton … | 副本面板UI组件 - 显示副本列表和进入界面 |
| [InteractionChoiceView.js](file:///D:/yijian18-engine/src/ui/InteractionChoiceView.js) | 297 | InteractionChoiceView<UIElement> | open, close, setBusy, moveSelection, activateSelected, handleInput, handleMouseClick, render | 通用空间交互选择窗 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(10)、「输入与平台适配」(8)、「表现配置、特效与音频」(4)、「ECS 内核」(3)、「渲染」(3)、「军团与大地图战争」(2)、「UI 框架」(2)、「编辑器基础设施」(1)、「角色、NPC 与实体生命周期」(1)、「存档与快照」(1)、「动画与骨骼」(1)、「资源与清单」(1)、「任务、触发、教程与对话」(1)
- 下游：「场景运行时」(23)、「三国张角剧情场景流程」(16)、「大地图与行军」(6)、「场景编辑器」(5)、「任务、触发、教程与对话」(4)、「UI 框架」(2)、「ECS 内核」(2)、「角色、NPC 与实体生命周期」(2)、「资源与清单」(1)、「表现配置、特效与音频」(1)、「效果与状态」(1)、「建设与城镇治理」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `position`（POSITION_SCHEMA） | `x*`(number)、`y*`(number)、`elevation`(number) |

### 内容数据
- 工程字段：scenes（array[19]）
<!-- AUTO-INVENTORY:END -->
