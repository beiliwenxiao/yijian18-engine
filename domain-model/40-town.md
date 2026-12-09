# 建设与城镇治理（town）

> 层：游戏玩法层｜营建施工、建筑 NPC、营地设施与城镇治理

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
### 模块清单（9 个，5,395 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BuildingNpcFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcFlow.js) | 482 | BuildingNpcFlow | registerRole, storyState, isUnlocked, unlock, getMapMarkers, interact, execute, resolveCapacity … | BuildingNpcFlow - 建筑前 NPC 交互骨架（场景交互 + 大地图点选共用） |
| [BuildingNpcRoles.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcRoles.js) | 311 |  |  | BuildingNpcRoles - 建筑前 NPC 的三项业务视图与执行器 |
| [CampFenceRing.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFenceRing.js) | 241 |  |  | CampFenceRing - 栅栏环纯函数规划（camp-building-plan.md M2，决策点 2） |
| [CampFoundationFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js) | 2369 | CampFoundationFlow | registerFieldCamp, handleCampCompleted, startBarracksTentUpgrade, handleCampConstructionTerminal, getCampCenter, isCampReady, getPanelSnapshot, toggleBuildPanel … | CampFoundationFlow - 营地落地/营建通用编排（camp-building-plan.md M1/M2） |
| [BuildingComponent.js](file:///D:/yijian18-engine/src/ecs/components/BuildingComponent.js) | 100 | BuildingComponent<Component> | takeDamage, isAlive, getHpRatio, serialize, deserialize | 建筑组件 —— 城墙/城门/箭塔/兵营等（§14.3） |
| [CityAdministrationService.js](file:///D:/yijian18-engine/src/systems/CityAdministrationService.js) | 670 | CityAdministrationService | setCity, getCity, listCities, registerCamp, removeCamp, settleDay, applyMoraleChange, relief … | CityAdministrationService - 城镇与内政（模块 7 · M7） |
| [ConstructionSystem.js](file:///D:/yijian18-engine/src/systems/ConstructionSystem.js) | 727 | ConstructionSystem | registerDefinitions, getDefinition, getStructure, getPending, getStructures, seedStructures, synchronizeStructure, prepareRepairDraft … | 通用营建领域系统 |
| [CampBuildPanel.js](file:///D:/yijian18-engine/src/ui/CampBuildPanel.js) | 384 | CampBuildPanel<UIElement> | open, close, toggle, containsPoint, handleMouseMove, handleMouseClick, render | CampBuildPanel - 营建面板（模态，与军团面板同级；军营营帐交互入口） |
| [CityStateSummaryPanel.js](file:///D:/yijian18-engine/src/ui/CityStateSummaryPanel.js) | 111 | CityStateSummaryPanel<UIElement> | setSnapshot, render | 只绘制调用方提供的领域快照，不持有也不修改 Blackboard |

### 代码依赖（按 import 计数）

- 上游：「UI 框架」(2)、「ECS 内核」(1)、「军团与大地图战争」(1)、「世界、地形与移动」(1)、「物品、背包与掉落」(1)
- 下游：「三国张角剧情场景流程」(7)、「场景运行时」(3)、「ECS 内核」(2)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `city`（CITY_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`factionId*`(string)、`buildingLevel*`(integer)、`resources*`(object)、`damageRatio*`(number)、`buildingDamage`(object)、`morale`(integer)、`damagePausedUntilDay`(integer)、`population`(object)、`production`(object)、`settledDay`(integer)、`status`(string) |

### 内容数据
- 工程字段：construction（object{4}）、buildingNpc（object{3}）
- 内容库 `buildings`（9 条）：铁匠铺(building.s02.smithy)、军械工坊(building.s02.workshop)、征召处(building.s02.recruitPost)、粮仓(building.s02.granary)、粥棚(building.s02.porridgeShed)、兵营(building.s02.barracks)、营栅(building.s02.wall)、营门(building.s02.gate)、军帐(building.s10.commandTent)
<!-- AUTO-INVENTORY:END -->
