# 大地图与行军（world.map）

> 层：游戏玩法层｜世界地图单元格、地图与场景映射、路线与行军执行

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
### 模块清单（20 个，12,918 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [world-map-editor.html](file:///D:/yijian18-engine/editor/world-map-editor.html) | — |  |  | 网页入口页面 |
| [WorldLogicEditor.js](file:///D:/yijian18-engine/editor/WorldLogicEditor.js) | 1492 | WorldLogicEditor | setLogic, getLogic, isDirty, getLayer, getViewMode, setAutoLayer, rebuildAutoLayer, getDiff … | WorldLogicEditor - 世界逻辑路径编辑器（模块 4 · 4B） |
| [WorldMapEditor.js](file:///D:/yijian18-engine/editor/WorldMapEditor.js) | 2655 | WorldMapEditor | setProjectContext, init, loadFromProject, save | WorldMapEditor - 大地图块编辑器 Tab（P6.3 全量美术与发布整理） |
| [WorldMapRoadLayer.js](file:///D:/yijian18-engine/editor/WorldMapRoadLayer.js) | 231 | WorldMapRoadLayer | setVisible, isVisible, setMode, getMode, render, destroy | WorldMapRoadLayer - 世界地图编辑器的「路网」图层（只画、不改数据） |
| [SanguoSceneNavigationFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneNavigationFlow.js) | 36 | SanguoSceneNavigationCoordinator<SceneFlowCoordinator> | projectEntryRuntime | Demo navigation projection adapter. It contains historical scene entry rules onl… |
| [SanguoWorldRuntimeCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js) | 818 | SanguoWorldRuntimeCoordinator<SceneFlowCoordinator> |  | 《三国张角传》的流式动态状态与跨 Region 编排 |
| [ProjectWorldIndex.js](file:///D:/yijian18-engine/src/core/ProjectWorldIndex.js) | 520 | ProjectWorldIndexValidationError<TypeError>, ProjectWorldIndex | fromRegion, build, regions, getRegion, getCell, getGlobalCells, getAdjacentSceneAnchors, findScene … | 从完整项目与 canonical 场景尺寸派生世界地图 |
| [WorldMapLoadSession.js](file:///D:/yijian18-engine/src/core/scene/WorldMapLoadSession.js) | 469 | WorldMapLoadSession | load, getSceneData, forgetScene, replaceSceneData, loadSceneData, getChunk, findSceneObject, findSpawn … | 加载项目世界地图，并缓存项目及每个场景的唯一加载 Promise |
| [MapSceneReconciler.js](file:///D:/yijian18-engine/src/core/world/MapSceneReconciler.js) | 282 |  |  | MapSceneReconciler - 大地图标记 × 场景锚点保存对账（map-scene-mapping-design.md §2.2 / §5-②） |
| [WorldLogicDiff.js](file:///D:/yijian18-engine/src/core/world/WorldLogicDiff.js) | 498 |  |  | WorldLogicDiff - 自动层 vs 人工修正层的差异模型（模块 4 · 4D） |
| [WorldMapBackground.js](file:///D:/yijian18-engine/src/core/world/WorldMapBackground.js) | 208 | WorldMapBackgroundImageCache | get, ensure, clear | WorldMapBackground - 世界地图底图的唯一来源 |
| [WorldMapDisplayMetrics.js](file:///D:/yijian18-engine/src/core/world/WorldMapDisplayMetrics.js) | 71 |  |  | WorldMapDisplayMetrics - 世界地图显示尺寸的唯一来源 |
| [WorldMapExtractor.js](file:///D:/yijian18-engine/src/core/world/WorldMapExtractor.js) | 270 |  |  | WorldMapExtractor - 世界地图 → 自动逻辑层抽取（模块 4 · 4E） |
| [WorldMarchExecutor.js](file:///D:/yijian18-engine/src/core/world/WorldMarchExecutor.js) | 168 | WorldMarchExecutor | execute | WorldMarchExecutor - 无实体军团的大地图行军执行器（模块 4 · 4A） |
| [WorldRouteLayer.js](file:///D:/yijian18-engine/src/core/world/WorldRouteLayer.js) | 877 | WorldRouteLayer | load, getValidation, setMoverFaction, invalidate, revision, getNode, getEdge, getRoad … | WorldRouteLayer - 世界逻辑路径层 + 通行色投影（模块 4 · 4A） |
| [WorldMapCell.js](file:///D:/yijian18-engine/src/core/WorldMapCell.js) | 122 |  |  | Region 地图类型 |
| [MapPanel.js](file:///D:/yijian18-engine/src/ui/MapPanel.js) | 581 | MapPanel<UIElement> | calculateMapLayout, show, hide, toggle, handleClick, handleMouseMove, getMapAtPosition, handleTeleport … | 地图面板UI组件 - 显示世界地图和传送点 |
| [Minimap.js](file:///D:/yijian18-engine/src/ui/Minimap.js) | 1033 | Minimap<UIElement> | setLayoutManaged, setTerrains, setWorldIndex, setWorldMapBackground, setWorldMapProviders, setTerrain, dispose, setPlayerPosition … | 扩展态世界标记 |
| [TravelMenuPanel.js](file:///D:/yijian18-engine/src/ui/TravelMenuPanel.js) | 243 | TravelMenuPanel<UIElement> | open, close, containsPoint, handleInput, render | 路牌驿站传送菜单（2026-12-07 巫师3式传送） |
| [WorldMapPanel.js](file:///D:/yijian18-engine/src/ui/WorldMapPanel.js) | 2344 | WorldMapPanel<UIElement> | setHandlers, setDataProviders, open, selectMarkerById, close, toggle, refreshLayout, worldToMap … | 面板内边距与标题栏/图例高度 |

### 代码依赖（按 import 计数）

- 上游：「世界、地形与移动」(6)、「UI 框架」(4)、「编辑器基础设施」(4)、「任务、触发、教程与对话」(3)、「军团与大地图战争」(2)、「场景编辑器」(2)、「输入与平台适配」(1)、「资源与清单」(1)
- 下游：「编辑器基础设施」(7)、「三国张角剧情场景流程」(7)、「场景运行时」(4)、「UI 框架」(4)、「场景编辑器」(2)、「引擎内核与注册表」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `gameProjectWorldMapRegion`（GAME_PROJECT_WORLD_MAP_REGION_SCHEMA） | `id*`(string)、`name`(string)、`mapType`(enum(terrainGrid\|sceneGrid))、`previewOnly`(boolean)、`rows*`(integer)、`cols*`(integer)、`chunkWidth*`(number)、`chunkHeight*`(number)、`backgroundImage`(string)、`grid*`(array)、`roadEdges`(array) |
| `gameProjectWorldMap`（GAME_PROJECT_WORLD_MAP_SCHEMA） | `entrySceneId*`(string)、`regions*`(array) |

### 内容数据
- 工程字段：worldMap（object{2}）、worldLogic（object{6}）
<!-- AUTO-INVENTORY:END -->
