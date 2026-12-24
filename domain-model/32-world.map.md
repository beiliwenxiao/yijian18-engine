# 大地图与行军（world.map）

> 层：游戏玩法层｜世界地图定义与场景映射、世界逻辑路径层与无实体行军执行，含大地图/小地图/路牌传送界面与大地图编辑器

## 1. 领域定义

回答三个问题：世界在「大地图」上长什么样——Region（大区）网格、场景锚点映射与底图；军团如何在「世界逻辑层」行军——节点、边、通行判定与最短路；玩家与策划通过哪些界面和编辑器操作这张地图。

**负责**

- 世界地图定义与索引：单元语义常量与判定函数 [WorldMapCell.js](file:///d:/yijian18-engine/src/core/WorldMapCell.js)；从工程文件派生只读索引 [ProjectWorldIndex.js](file:///d:/yijian18-engine/src/core/ProjectWorldIndex.js#L125-L128)（结构校验、footprint coverage、邻接查询、入口）。
- 世界逻辑路径层：worldLogic 的唯一通行判定、Dijkstra 最短路、指令目标解析与按 revision 缓存的派生投影：[WorldRouteLayer.js](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L13-L29)。
- 无实体行军执行：[WorldMarchExecutor.js](file:///d:/yijian18-engine/src/core/world/WorldMarchExecutor.js#L13-L24) 按 500ms 战略刻推进路线，不选路、不写黑板。
- 地图×场景映射：保存时对账 [MapSceneReconciler.js](file:///d:/yijian18-engine/src/core/world/MapSceneReconciler.js#L6-L20)、自动逻辑层抽取 [WorldMapExtractor.js](file:///d:/yijian18-engine/src/core/world/WorldMapExtractor.js#L13-L33) 与差异采纳 [WorldLogicDiff.js](file:///d:/yijian18-engine/src/core/world/WorldLogicDiff.js#L10-L19)。
- 项目世界加载会话（含编辑器保存后的热同步）：[WorldMapLoadSession.js](file:///d:/yijian18-engine/src/core/scene/WorldMapLoadSession.js#L79-L98)。
- 界面：M 键大地图 [WorldMapPanel.js](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L109-L119)、小地图 [Minimap.js](file:///d:/yijian18-engine/src/ui/Minimap.js#L35-L48)、路牌传送菜单 [TravelMenuPanel.js](file:///d:/yijian18-engine/src/ui/TravelMenuPanel.js#L13-L21)；[MapPanel.js](file:///d:/yijian18-engine/src/ui/MapPanel.js#L13-L16) 是绑定 MapSystem 的旧演示面板，运行时无消费者。
- 编辑器：[WorldMapEditor.js](file:///d:/yijian18-engine/editor/WorldMapEditor.js)（网格/锚点/底图/保存对账；逻辑与路网只读叠加）、[WorldLogicEditor.js](file:///d:/yijian18-engine/editor/WorldLogicEditor.js)（readOnly 三视图/路线预览，完整编辑态保留供单测）、[WorldMapRoadLayer.js](file:///d:/yijian18-engine/editor/WorldMapRoadLayer.js)（只读路网图层）；独立「据点与路径」编辑器 [WorldLogicGraphEditor.js](file:///d:/yijian18-engine/editor/WorldLogicGraphEditor.js)（worldLogic 与路网唯一写入口），核心模块 [WorldLogicDocument.js](file:///d:/yijian18-engine/editor/WorldLogicDocument.js)、[WorldMapRoadNetwork.js](file:///d:/yijian18-engine/editor/WorldMapRoadNetwork.js)、[WorldLogicSaveService.js](file:///d:/yijian18-engine/editor/WorldLogicSaveService.js)、[WorldLogicViewTransform.js](file:///d:/yijian18-engine/editor/WorldLogicViewTransform.js)；入口 [world-map-editor.html](file:///d:/yijian18-engine/editor/world-map-editor.html) 与 [world-logic-editor.html](file:///d:/yijian18-engine/editor/world-logic-editor.html)。
- 示例游戏编排：[SanguoWorldRuntimeCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js#L24-L29)（流式动态状态与跨 Region 编排）与 [SanguoSceneNavigationFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneNavigationFlow.js#L27-L34)（进场投影）。

**不负责**

- 行军指令语义与军团存档：`unit.order`、armyStates 归「军团与大地图战争」；行军粮耗/伤亡的落地结算归对方与「军需、运输与遭遇」的粮草账本。
- 区块流式加载事务、九宫格策略与场景切换：WorldStreamingManager、RegionCoordinator、ChunkNavigator 归「场景运行时」；本上下文只供给世界索引与大区定义。
- 场景内部地形、移动、交互与场景数据本身（`scenes` 键、锚点对象与实体创建），归「世界、地形与移动」。
- 路牌驿站的发现检测与传送执行（travel 绑定与 `world.teleport` 权威链）；TravelMenuPanel 只做目的地列表。
- 地点运行时状态（locationStates：城池 + 据点动态状态）的推进；本上下文按节点 `ref.id` / 节点 id 只读绑定显示，静态定义来自工程 `worldLocations`。

**上游与下游**

- 上游：world.scene（场景数据与 SceneObjectProjector 投影）、editor.infra（CanonicalEditorSession）、ui.framework（UIElement 基类）、war.army（ArmyProject 共享投影）。
- 下游：scene.runtime（流式加载与大区切换消费世界索引）、game.story（场景基类与示例编排）、ui.framework（面板装配）、editor.infra（保存链）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 大地图（世界地图） | Region 网格加场景锚点、逻辑标记与底图的缩略视图；游戏内 M 键打开 | [WorldMapPanel.js](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L109-L119) | 工程键 worldMap |
| 大区（Region） | worldMap.regions[] 的一项：rows×cols 个格子，每格 chunkWidth×chunkHeight（示例 20×20 格、1280×720） | [ProjectWorldIndex.build](file:///d:/yijian18-engine/src/core/ProjectWorldIndex.js#L163-L372) | worldMap.regions[] |
| 地图类型（mapType） | terrainGrid=地形网格保存 terrain；sceneGrid=只保存场景拓扑 | [WorldMapCell.js](file:///d:/yijian18-engine/src/core/WorldMapCell.js#L14-L17) | region.mapType |
| 单元格（cell） | region.grid[row][col] 的原始声明：terrain、sceneId、poi、road、reserved | [WorldMapCell.js](file:///d:/yijian18-engine/src/core/WorldMapCell.js#L98-L114) | region.grid |
| 覆盖格（coverage） | 索引派生值：大场景 footprint 占多格，每格指回同一锚点，绝不写回 grid | [ProjectWorldIndex.js](file:///d:/yijian18-engine/src/core/ProjectWorldIndex.js#L293-L310) | 运行时派生 |
| 场景锚点（scene anchor） | 世界网格中定位一个场景的单元；也指场景内永不渲染的定位实体（worldLogic 节点 ref 引用它） | [findScene](file:///d:/yijian18-engine/src/core/ProjectWorldIndex.js#L456) | grid 单元的 sceneId |
| 预留单元（reserved） | 仅规划展示、禁止运行时加载的格子 | [WorldMapCell.js](file:///d:/yijian18-engine/src/core/WorldMapCell.js#L40-L42) | cell.reserved |
| 世界逻辑（worldLogic） | 人工修正层：节点/边/全局路/关税/战斗参数，运行时唯一事实源 | [WorldRouteLayer.load](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L449-L468) | 工程键 worldLogic |
| 地点（location） | 统一静态定义：城池（kind=city，nodeId + id=city.s09_*）+ 各类据点（pass/fortress/bridge/ferry/junction/camp/granary/field/banditLair/village），带 sceneId 或 regionId+cell、anchor、factionId、config；运行时状态在 locationStates（桥 destroyed/渡口 boats/关隘 breached/贼寨 active/村落 lootedUntilDay 等） | [WorldLocations.js](file:///d:/yijian18-engine/src/core/world/WorldLocations.js) | 工程 `worldLocations` + blackboard `locationStates` |
| 逻辑节点（node） | 城池/关隘/桥/渡口/岔路/营寨/粮仓/粮田/村镇（village，模块 15 劫掠目标，带 loot 与 raidCooldownDays）；由 buildWorldLogicFromLocations 从 worldLocations + 任务场景 + roadEdges 生成，ref 可绑地点或场景锚点 {sceneId, anchorId}；桥毁/渡口无船/关隘破洞等由 locationStates 经 getLocationState 影响通行 | [ROUTE_NODE_KINDS](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L31-L32) | worldLogic.nodes[] |
| 逻辑边（edge） | from/to 加 mode（road/bridge/ferry/mountainPath/waterway）、cost 与通行条件 | [ROUTE_EDGE_MODES](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L34-L35) | worldLogic.edges[] |
| 路面类型（roadType） | stone/dirt/mud/mountain；与 mode 正交，驱动大地图示意着色与行军默认参数 | [ROUTE_ROAD_TYPES](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L37-L52) | edge.roadType |
| 全局路（road） | 一条路一份数据（起点/终点/默认路面/行军参数/段链顺序）；场景侧 roadSegment 多边形是物理层 | [getRoad](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L503-L506) | worldLogic.roads[] |
| 通行状态（ROUTE_STATUS） | passable/hostile/closed/terrain/invalid/noRoute；一格被多边覆盖时取严重度最高 | [ROUTE_STATUS](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L98-L119) | 运行时派生 |
| 快照（snapshot） | 通行判定唯一出口 getSnapshot()，按 revision 缓存；UI 缓存键即 revision | [getSnapshot](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L524-L530) | 运行时派生 |
| 行军路线（route） | {nodeIds, edgeIds, index, travelled, totalDistance, progress}；由战略刻推进 | [WorldMarchExecutor.execute](file:///d:/yijian18-engine/src/core/world/WorldMarchExecutor.js#L70-L152) | armyStates[].route（归 war.army 存档） |
| 自动层/人工层 | 抽取器产出的 source:'auto' 条目永不直接生效，只进差异面板待采纳；人工层是唯一事实源 | [DIFF_CATEGORIES](file:///d:/yijian18-engine/src/core/world/WorldLogicDiff.js#L24) | 节点/边的 source 字段 |
| 同步基线（syncBaselines） | 节点↔场景锚点保存对账的比对基准，随 worldLogic 保存 | [MapSceneReconciler.js](file:///d:/yijian18-engine/src/core/world/MapSceneReconciler.js#L16-L17) | worldLogic.syncBaselines |
| 路牌驿站（travel checkpoint） | 场景内 travel 绑定命名的传送点；走进范围点亮，菜单只列已发现地标 | [TravelMenuPanel.js](file:///d:/yijian18-engine/src/ui/TravelMenuPanel.js#L13-L21) | storyState.travel.discovered |
| 底图（backgroundImage） | 整图文件或按格切图目录 tile_rNN_cNN.jpg（1-based 两位补零）；编辑器与游戏共用 | [WorldMapBackground.js](file:///d:/yijian18-engine/src/core/world/WorldMapBackground.js#L13-L27) | region.backgroundImage |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 世界索引 | ProjectWorldIndex | grid 只保存场景锚点，footprint coverage 是只读派生值；sceneId 只能定位一次；场景尺寸必须是 chunk 的整数倍且 footprint 不重叠、不越界；entrySceneId 必须显式声明且不能是 reserved | [ProjectWorldIndex.build](file:///d:/yijian18-engine/src/core/ProjectWorldIndex.js#L163-L372) |
| Region 地图契约 | WorldMapCell 判定函数族 | sceneGrid 单元不得声明 terrain；roadEdges 归一化时非法与重复边（含反向）静默丢弃；未声明 POI 即无 POI | [WorldMapCell.js](file:///d:/yijian18-engine/src/core/WorldMapCell.js#L74-L96) |
| 世界逻辑路径层 | WorldRouteLayer | 通行判定只有 evaluateEdgePassability 一处；动态因素只经 invalidate(reason) 重算；节点/边按引用原样保留（source/autoRevision 不裁剪）；不依赖 canvas/DOM/实体/黑板 | [WorldRouteLayer.js](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L18-L24)、[load](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L449-L468) |
| 行军路线状态 | WorldMarchExecutor（消费方） | 只消费 state.route 不选路；每战略刻最多推进一条边；途中边变不可走即 failed(routeBlocked)；位置写回由 ArmyOrderSystem 统一完成 | [WorldMarchExecutor.js](file:///d:/yijian18-engine/src/core/world/WorldMarchExecutor.js#L13-L24) |
| 世界加载会话 | WorldMapLoadSession | 项目与每个场景的加载 Promise 全会话唯一；场景数据尺寸必须与世界索引一致否则拒绝；dispose 后拒绝一切加载 | [WorldMapLoadSession.js](file:///d:/yijian18-engine/src/core/scene/WorldMapLoadSession.js#L62-L77)、[_assertActive](file:///d:/yijian18-engine/src/core/scene/WorldMapLoadSession.js#L458-L460) |
| 地图×场景映射 | MapSceneReconciler（纯函数） | 保存时对账，不做实时互写；首次建立映射以场景锚点为准（场景=唯一事实源）；两侧都变的冲突不静默裁决 | [computeReconciliation](file:///d:/yijian18-engine/src/core/world/MapSceneReconciler.js#L72-L155) |
| 自动逻辑层 | WorldMapExtractor + WorldLogicDiff | 读取顺序固定：worldLocations(kind=city)→城池、cell.poi→关隘/渡口、roadEdges→边，不按地形臆测；产物全部 source:'auto'，只能经差异采纳进入人工层；worldLogic 生成主线为 buildWorldLogicFromLocations（worldLocations + 任务场景 + roadEdges + 自动连通补边） | [WorldMapExtractor.js](file:///d:/yijian18-engine/src/core/world/WorldMapExtractor.js#L13-L33)、[WorldLocations.js](file:///d:/yijian18-engine/src/core/world/WorldLocations.js) |

## 4. 领域事件与命令

### 发布的领域事件

本上下文核心模块（索引、路线层、行军执行器、四个界面）不向事件总线发布事件，对外一律经回调与数据提供器。唯一经触发系统发布的事实事件：

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| sceneEnter | { sceneId }；跨块进入场景后 fireAndWait，随后做任务事实对账（失败不阻断） | [SanguoWorldRuntimeCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js#L294-L308) |

### 消费的领域事件

没有按事件名订阅的领域事件。行军结算（进入节点、走完一条边）、指令环点击、围城「亲自介入」、遭遇四选都经宿主回调接收；其中围城介入由 ScenePanelLayout 转成 army.siegeInterveneRequested 应用事件（发布动作在 ui.framework）。

### 对外命令与入口方法

世界逻辑命令桥由场景装配器注册（落点在 scene.runtime），判定与实现归本上下文：

| 命令 | 语义 | 落点 |
|---|---|---|
| world.route.preview | { region } → 派生投影（格覆盖+边线），UI 不持有第二份通行判定 | [命令桥](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2091-L2100) |
| world.route.invalidate | 动态因素变化后重算并请求持久化，返回新 revision | [命令桥](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2101-L2105) |
| world.unit.teleport | 逻辑节点直移军团状态位置（吸附最近节点） | [命令桥](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2106-L2118) |
| world.encounter.decide | 遭遇四选确认（转 SceneArmyOrderFlow 结算） | [命令桥](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2119-L2125) |

大地图指令环的指令经权威命令网关下发 unit.order（语义归 war.army），面板只提供目标坐标不做通行判定，城池卡「攻击」以 target.cityId 与逻辑节点互认：[ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js#L874-L897)。

主要入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 世界索引 | ProjectWorldIndex.build / fromRegion / findScene / getGlobalCells / getAdjacentSceneAnchors / getOffset | 校验与只读查询 |
| 路线层 | load / setMoverFaction / invalidate / getSnapshot / shortestPath / resolveTarget / buildPreview / getValidation | 加载、通行、选路与投影 |
| 行军执行 | WorldMarchExecutor.execute | 每战略刻推进一段 |
| 加载会话 | load / getSceneData / forgetScene / replaceSceneData / getChunk / findSpawn | 项目世界加载与编辑器热同步 |
| 映射对账 | computeReconciliation / reconcileSceneToMap / collectSceneAnchors / resolveConflicts | 保存时对账与冲突裁决 |
| 自动层 | extractWorldLogic；buildDiff / adoptAuto / adoptAllOfCategory | 抽取与差异采纳 |
| 界面 | WorldMapPanel 的 open / selectMarkerById / toggle；Minimap.setWorldMapProviders；TravelMenuPanel.open | 数据全部惰性提供器 |
| 编辑器 | WorldMapEditor.save；WorldLogicGraphEditor（经 WorldLogicDocument / WorldMapRoadNetwork / WorldLogicSaveService） | 提交、校验、对账与差异（唯一写入口） |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| scene.runtime | 上游 / 下游 | 流式管理器依据 ProjectWorldIndex 计算需要加载的区块，ChunkNavigator.teleport 按世界索引定位传送目标，RegionCoordinator 跨大区切换；本上下文供给索引与大区定义，加载事务归对方 |
| war.army | 上游 / 下游 | ArmyOrderSystem 以 WorldRouteLayer.shortestPath 作 routePlanner；WorldMarchExecutor 的 onEnterNode/onEdgeTraversed 回调喂 SceneArmyOrderFlow 做行军结算；unit.order 语义归对方 |
| ui.framework | 上游 / 下游 | ScenePanelLayout 创建 WorldMapPanel/Minimap 并注入全部数据提供器与处理器；面板类与其数据归本上下文 |
| world.scene | 上游 / 下游 | WorldMapLoadSession 用 SceneObjectProjector 把场景对象投影到世界坐标并分拣 ref/spawn/effectZone/anchor/roadSegment；场景数据与锚点实体归对方 |
| command.transaction | 事务通道 | 大地图指令与 world.route.* 命令经命令网关执行，operationId 幂等；面板把拒绝码映射成中文浮条提示 |
| narrative | 领域事件 | 跨块进场发布 sceneEnter 由触发器消费；触发器目录登记 world.teleport 供剧情编排传送 |
| editor.infra | 创作 | WorldMapEditor/WorldLogicGraphEditor 经共享 CanonicalEditorSession 与 WorldLogicSaveService 校验并提交 game.project.json 的 worldMap/worldLogic（新编辑器可同批提交 worldMap 路网字段） |
| editor.scene | 上游 / 下游 | 场景编辑器提供锚点对象与路段多边形（roadSegment），世界逻辑节点经 ref 引用锚点；WorldMapEditor 复用 SceneEditorCanvas |
| game.story | 下游 | 示例场景基类经 SanguoWorldRuntimeCoordinator 接入世界加载、跨大区切换与区块动态状态；TravelMenuPanel 由场景接线 |

## 6. 数据契约

- 定义（规范模型）：三个 schema 都在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js)。
  - [GAME_PROJECT_WORLD_MAP_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L1031-L1042)：entrySceneId（必填，唯一入口）与 regions[]（必填）。
  - [GAME_PROJECT_WORLD_MAP_REGION_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L1008-L1029)：id、mapType(terrainGrid\|sceneGrid)、previewOnly、rows/cols/chunkWidth/chunkHeight（必填）、backgroundImage、grid（必填）、roadEdges。
  - [WORLD_LOGIC_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L289-L307)：nodes/edges 必填，roads/combat/tariff/trace/syncBaselines 可选；节点/边语义校验在 WorldRouteLayer.validateWorldLogic。
- 定义（工程文件）：[game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L1509-L1520) 顶层键 worldMap（示例 entrySceneId=S01、mainland 20×20 格）与 [worldLogic](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L922)（示例含 city.s09 广宗、granary.guangzong 等节点）。
- 运行时状态：
  - 行军路线与军团位置：armyStates[].route/position（随存档，规范模型 armyState，语义归 war.army）。
  - 路牌驿站发现状态：storyState.travel.discovered（TravelMenuPanel 只读，写入归场景侧命令）。
  - 会话缓存（不入档）：WorldMapLoadSession 的项目/场景/对象投影；WorldRouteLayer 的 revision 快照与派生投影。
  - 底图图片缓存：WorldMapBackgroundImageCache 按 URL 去重加载。
- 创作文档：WorldMapEditor 的 draftWorldMap 网格草稿（逻辑只读叠加）；WorldLogicGraphEditor 经 WorldLogicDocument 持有人工层草稿与本地撤销/重做快照，自动层差异经 WorldLogicDiff；保存经 CanonicalEditorSession.patch('worldMap'/'worldLogic') 提交，对账基线随 worldLogic.syncBaselines 一起落盘。

## 7. 扩展点

新增一类逻辑节点（如「码头」）：

1. 在 [ROUTE_NODE_KINDS](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L31-L32) 追加类别，validateWorldLogic 随之自动接受。
2. 编辑器 [WorldLogicGraphEditor.js](file:///d:/yijian18-engine/editor/WorldLogicGraphEditor.js) 的 NODE_KIND_LABELS/COLORS（及旧只读叠加层 WorldLogicEditor.js 的 NODE_KIND_LABELS/COLORS）加标签与颜色。
3. 大地图 [WorldMapPanel.js](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L91-L100) 与小地图 [Minimap.js](file:///d:/yijian18-engine/src/ui/Minimap.js#L17-L19) 的字形表加字形。
4. 若可作过河/过关节点，追加到 ROUTE_CROSSING_KINDS。

其它扩展入口：

- 新增边形态：ROUTE_EDGE_MODES 加枚举，并在 [WorldMarchExecutor.js](file:///d:/yijian18-engine/src/core/world/WorldMarchExecutor.js#L29-L35) 的 DEFAULT_MODE_SPEED 声明速度倍率（缺省 1）。
- 新增路面类型：ROUTE_ROAD_TYPES 与 ROAD_TYPE_DEFAULT_MARCH（行军默认参数）之外，还要同步 WorldRouteLayer 与 WorldMapPanel 两处示意色表。
- 新增地图单元语义（如新的 poi）：WorldMapCell.js 的常量与判定函数，加 WorldMapExtractor.buildPoiNodes 的节点构建与 WorldMapRoadLayer 的标识绘制。
- 让大地图会话收集新的场景对象类型：在 [WorldMapLoadSession._collectChunkObjects](file:///d:/yijian18-engine/src/core/scene/WorldMapLoadSession.js#L429-L456) 的分拣中追加分支。
- 给界面加数据源：WorldMapPanel.setDataProviders / Minimap.setWorldMapProviders 注入惰性提供器，面板保持哑渲染。
- 编辑器保存校验链：WorldMapEditor.save 依次跑 validateWorldMapRepositoryClosure（磁盘场景闭包）、_buildWorldIndex（ProjectWorldIndex 结构校验）、prepareWorldLogicSave（对账 + validateWorldLogic），任一失败拒绝提交；WorldLogicGraphEditor 走 commitWorldLogicSave（可选同批 patch worldMap 路网字段），世界地图页只读叠加不再编辑 worldLogic/路网。

## 8. 不变式与红线

- 通行判定只有一处：evaluateEdgePassability；本类内部、派生投影与 UI/编辑器一律只读 getSnapshot()，不得另写阵营/关隘/封路判断；没有第二份缓存，动态因素只能经 invalidate(reason) 触发重算，快照以 revision 标识（[WorldRouteLayer.js](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L18-L24) 头注释硬约束）。
- 边权重唯一口径是 cost（weight 只是兼容别名，编辑器写 cost 必须删除 weight）；边条件唯一口径是 edge.conditions（[resolveEdgeCost](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L142-L144)、[resolveEdgeConditions](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js#L150-L157)）。
- 自动层永不直接生效：未采纳的抽取结果不参与任何运行时判定；人工修正层 worldLogic.nodes/edges 是唯一事实源（[WorldLogicDiff.js](file:///d:/yijian18-engine/src/core/world/WorldLogicDiff.js#L10-L19)）。
- 场景=唯一事实源：格子图只承担坐标系；首次建立映射以场景锚点回写节点；对账只在保存时进行，冲突必须显式裁决（[MapSceneReconciler.js](file:///d:/yijian18-engine/src/core/world/MapSceneReconciler.js#L6-L20)）。
- 预留单元与预览大区禁止进入运行时加载：previewOnly 的 Region 在跨大区校验中被拒绝（[SanguoWorldRuntimeCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js#L640-L671)）。
- 场景数据尺寸与世界索引不一致即拒绝加载（sceneDimensionsMismatch），保证大场景多格 footprint 对齐（[WorldMapLoadSession.js](file:///d:/yijian18-engine/src/core/scene/WorldMapLoadSession.js#L62-L77)）。
- 行军执行不写黑板、不碰实体，位置写回由 ArmyOrderSystem 统一完成；走完一条边才触发结算，distance 取整条边长（[WorldMarchExecutor.js](file:///d:/yijian18-engine/src/core/world/WorldMarchExecutor.js#L13-L24)）。
- 显示尺寸唯一来源 computeWorldMapDisplayMetrics（显示比例 0.1），编辑器与游戏内大地图共用，不各自硬编码宽高（[WorldMapDisplayMetrics.js](file:///d:/yijian18-engine/src/core/world/WorldMapDisplayMetrics.js#L13-L21)）；底图唯一来源 WorldMapBackground，两端同路径同缓存（[WorldMapBackground.js](file:///d:/yijian18-engine/src/core/world/WorldMapBackground.js#L13-L24)）。
- WorldRouteLayer 不依赖 canvas/DOM/实体/黑板，可直接单测；WorldLogicEditor（readOnly 叠加层）与 WorldLogicGraphEditor 的通行色只读派生投影，不得出现第二套判定。
- 编辑器分工：大地图页只读叠加逻辑与路网（WorldLogicEditor/WorldMapRoadLayer 均 readOnly:true，不响应编辑点击）；worldLogic 与路网（region.roadEdges/cell.road/cell.poi）唯一写入口是「据点与路径」编辑器（WorldLogicGraphEditor + WorldLogicDocument + WorldMapRoadNetwork + WorldLogicSaveService），旧 WorldMapRoadLayer 不再承担写入/补边职责。

## 9. 相关规格与规则文档

- [04-worldmap-command.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/04-worldmap-command.md)：模块 4 武装单位地图层与自动行军（v2.1）；第 3 节定义地图态与自动行军循环，第 6 节的 unit.order / world.teleport 命令表与本文第 4 节对应。
- [m4-implementation/spec.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/m4-implementation/spec.md)：4A-4E 实施规格，是 WorldRouteLayer、WorldMarchExecutor、WorldMapExtractor、WorldLogicDiff 的直接设计依据（各模块头注释引用其 §3/§4.4/§5.1）。
- [map-scene-mapping-design.md](file:///d:/yijian18-engine/.trae/documents/map-scene-mapping-design.md)：场景=唯一事实源、保存时对账、路径双形态（全局路定义×场景路段）三条裁定与实施落点表。
- [world-map-overlay/spec.md](file:///d:/yijian18-engine/.trae/specs/world-map-overlay/spec.md)：M 键大地图面板的需求、数据来源与坐标换算（早期版本，逻辑层与缩放为后续演进）。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 16 节围城制（浮层与亲自介入）、第 17 节三层地图（大地图/中地图/场景）操作入口统一与移动命令十字选点。

<!-- AUTO-INVENTORY:START -->
### 模块清单（27 个，18,567 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [world-logic-editor.html](file:///d:/yijian18-engine/editor/world-logic-editor.html) | — |  |  | 网页入口页面 |
| [world-map-editor.html](file:///d:/yijian18-engine/editor/world-map-editor.html) | — |  |  | 网页入口页面 |
| [WorldLogicDocument.js](file:///d:/yijian18-engine/editor/WorldLogicDocument.js) | 748 | WorldLogicDocument | setLogic, getLogic, isDirty, markDirty, getLayer, getDiff, getAutoLayer, getDiffMessage … | WorldLogicDocument - 世界逻辑路径层的无 DOM 文档/控制器 |
| [WorldLogicEditor.js](file:///d:/yijian18-engine/editor/WorldLogicEditor.js) | 1214 | WorldLogicEditor | layer, setLogic, getLogic, isDirty, getLayer, getViewMode, setAutoLayer, rebuildAutoLayer … | WorldLogicEditor - 世界逻辑路径编辑器（模块 4 · 4B） |
| [WorldLogicGraphEditor.js](file:///d:/yijian18-engine/editor/WorldLogicGraphEditor.js) | 3509 | WorldLogicGraphEditor | init, destroy, save | WorldLogicGraphEditor - 独立「据点与路径」编辑器页面控制器 |
| [WorldLogicSaveService.js](file:///d:/yijian18-engine/editor/WorldLogicSaveService.js) | 175 |  |  | WorldLogicSaveService - worldLogic 保存前的场景锚点对账、结构校验与提交 |
| [WorldLogicViewTransform.js](file:///d:/yijian18-engine/editor/WorldLogicViewTransform.js) | 141 |  |  | WorldLogicViewTransform - 世界逻辑层坐标 → 屏幕像素变换的唯一工具 |
| [WorldMapEditor.js](file:///d:/yijian18-engine/editor/WorldMapEditor.js) | 2456 | WorldMapEditor | setProjectContext, init, loadFromProject, save | WorldMapEditor - 大地图块编辑器 Tab（P6.3 全量美术与发布整理） |
| [WorldMapRoadLayer.js](file:///d:/yijian18-engine/editor/WorldMapRoadLayer.js) | 234 | WorldMapRoadLayer | setVisible, isVisible, setMode, getMode, render, destroy | WorldMapRoadLayer - 世界地图编辑器的「路网」图层（只画、不改数据） |
| [WorldMapRoadNetwork.js](file:///d:/yijian18-engine/editor/WorldMapRoadNetwork.js) | 163 |  |  | WorldMapRoadNetwork - Region 路网（roadEdges / 格道路标记 / cell.poi）的无 DOM CRUD |
| [SanguoSceneNavigationFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneNavigationFlow.js) | 36 | SanguoSceneNavigationCoordinator<SceneFlowCoordinator> | projectEntryRuntime | Demo navigation projection adapter. It contains historical scene entry rules onl… |
| [SanguoWorldRuntimeCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js) | 931 | SanguoWorldRuntimeCoordinator<SceneFlowCoordinator> | loadCampTemplate, mergeSceneTemplatePlacements, refreshCampTemplateProjection | 《三国张角传》的流式动态状态与跨 Region 编排 |
| [ProjectWorldIndex.js](file:///d:/yijian18-engine/src/core/ProjectWorldIndex.js) | 520 | ProjectWorldIndexValidationError<TypeError>, ProjectWorldIndex | fromRegion, build, regions, getRegion, getCell, getGlobalCells, getAdjacentSceneAnchors, findScene … | 从完整项目与 canonical 场景尺寸派生世界地图 |
| [WorldMapLoadSession.js](file:///d:/yijian18-engine/src/core/scene/WorldMapLoadSession.js) | 469 | WorldMapLoadSession | load, getSceneData, forgetScene, replaceSceneData, loadSceneData, getChunk, findSceneObject, findSpawn … | 加载项目世界地图，并缓存项目及每个场景的唯一加载 Promise |
| [MapSceneReconciler.js](file:///d:/yijian18-engine/src/core/world/MapSceneReconciler.js) | 282 |  |  | MapSceneReconciler - 大地图标记 × 场景锚点保存对账（map-scene-mapping-design.md §2.2 / §5-②） |
| [WorldLocations.js](file:///d:/yijian18-engine/src/core/world/WorldLocations.js) | 761 |  |  | WorldLocations - 世界地点统一模型（B 方案 |
| [WorldLogicDiff.js](file:///d:/yijian18-engine/src/core/world/WorldLogicDiff.js) | 498 |  |  | WorldLogicDiff - 自动层 vs 人工修正层的差异模型（模块 4 · 4D） |
| [WorldMapBackground.js](file:///d:/yijian18-engine/src/core/world/WorldMapBackground.js) | 208 | WorldMapBackgroundImageCache | get, ensure, clear | WorldMapBackground - 世界地图底图的唯一来源 |
| [WorldMapDisplayMetrics.js](file:///d:/yijian18-engine/src/core/world/WorldMapDisplayMetrics.js) | 71 |  |  | WorldMapDisplayMetrics - 世界地图显示尺寸的唯一来源 |
| [WorldMapExtractor.js](file:///d:/yijian18-engine/src/core/world/WorldMapExtractor.js) | 281 |  |  | WorldMapExtractor - 世界地图 → 自动逻辑层抽取（模块 4 · 4E） |
| [WorldMarchExecutor.js](file:///d:/yijian18-engine/src/core/world/WorldMarchExecutor.js) | 208 | WorldMarchExecutor | execute | WorldMarchExecutor - 无实体军团的大地图行军执行器（模块 4 · 4A） |
| [WorldRouteLayer.js](file:///d:/yijian18-engine/src/core/world/WorldRouteLayer.js) | 1024 | WorldRouteLayer | load, upsertVirtualNode, removeVirtualNode, getVirtualNodeIds, getValidation, setMoverFaction, invalidate, revision … | WorldRouteLayer - 世界逻辑路径层 + 通行色投影（模块 4 · 4A） |
| [WorldMapCell.js](file:///d:/yijian18-engine/src/core/WorldMapCell.js) | 122 |  |  | Region 地图类型 |
| [MapPanel.js](file:///d:/yijian18-engine/src/ui/MapPanel.js) | 581 | MapPanel<UIElement> | calculateMapLayout, show, hide, toggle, handleClick, handleMouseMove, getMapAtPosition, handleTeleport … | 地图面板UI组件 - 显示世界地图和传送点 |
| [Minimap.js](file:///d:/yijian18-engine/src/ui/Minimap.js) | 1126 | Minimap<UIElement> | setLayoutManaged, setTerrains, setWorldIndex, setWorldMapBackground, setWorldMapProviders, setTerrain, dispose, setPlayerPosition … | 扩展态世界标记 |
| [TravelMenuPanel.js](file:///d:/yijian18-engine/src/ui/TravelMenuPanel.js) | 243 | TravelMenuPanel<UIElement> | open, close, containsPoint, handleInput, render | 路牌驿站传送菜单（2026-12-07 巫师3式传送） |
| [WorldMapPanel.js](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js) | 2566 | WorldMapPanel<UIElement> | setHandlers, setDataProviders, open, selectMarkerById, close, toggle, refreshLayout, worldToMap … | 面板内边距与标题栏/图例高度 |

### 代码依赖（按 import 计数）

- 上游：「世界、地形与移动」(7)、「编辑器基础设施」(6)、「UI 框架」(4)、「任务、触发、教程与对话」(3)、「军团与大地图战争」(2)、「场景编辑器」(2)、「输入与平台适配」(1)、「资源与清单」(1)、「建设与城镇治理」(1)
- 下游：「编辑器基础设施」(7)、「三国张角剧情场景流程」(7)、「场景运行时」(5)、「UI 框架」(4)、「引擎内核与注册表」(2)、「场景编辑器」(2)、「研发工具」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `gameProjectWorldMapRegion`（GAME_PROJECT_WORLD_MAP_REGION_SCHEMA） | `id*`(string)、`name`(string)、`mapType`(enum(terrainGrid\|sceneGrid))、`previewOnly`(boolean)、`rows*`(integer)、`cols*`(integer)、`chunkWidth*`(number)、`chunkHeight*`(number)、`backgroundImage`(string)、`grid*`(array)、`roadEdges`(array) |
| `gameProjectWorldMap`（GAME_PROJECT_WORLD_MAP_SCHEMA） | `entrySceneId*`(string)、`regions*`(array) |
| `worldLocation`（WORLD_LOCATION_SCHEMA） | `id*`(string)、`kind*`(string)、`name*`(string)、`mapName`(string)、`nodeId`(string)、`factionId`(string)、`sceneId`(string)、`regionId`(string)、`cell`(array)、`anchor`(string)、`position`(object)、`ref`(object)、`config`(object) |
| `locationState`（LOCATION_STATE_SCHEMA） | `id*`(string)、`kind`(string)、`name`(string)、`factionId`(string)、`sceneId`(string)、`nodeId`(string)、`schemaVersion*`(integer)、`buildingLevel`(integer)、`resources`(object)、`damageRatio`(number)、`buildingDamage`(object)、`morale`(integer)、`damagePausedUntilDay`(integer)、`population`(object)、`production`(object)、`settledDay`(integer)、`status`(string)、`destroyed`(boolean)、`boats`(integer)、`breached`(boolean)、`active`(boolean)、`lootedUntilDay`(integer)、`config`(object) |

### 内容数据
- 工程字段：worldMap（object{2}）、worldLogic（object{7}）、worldLocations（array[18]）
<!-- AUTO-INVENTORY:END -->
