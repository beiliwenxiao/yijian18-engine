# 采集与生产锻造（production）

> 层：游戏玩法层｜资源节点、采集、配方与锻造生产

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
### 模块清单（7 个，1,810 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [ResourceIds.js](file:///D:/yijian18-engine/src/data/ResourceIds.js) | 41 |  |  | 资源键常量（单一来源） |
| [ResourceNodeComponent.js](file:///D:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js) | 162 | ResourceNodeComponent<Component> | updateRefresh, revokeDepletion, serialize, deserialize | 资源节点纯数据组件；采集规则由 GatheringSystem 处理 |
| [GatheringPuppetSystem.js](file:///D:/yijian18-engine/src/systems/GatheringPuppetSystem.js) | 228 | GatheringPuppetSystem | configure, initializeCharges, canSummon, summon, update, handleDamage, destroyActive, cancelActive … | 采集傀儡领域状态机 |
| [GatheringSystem.js](file:///D:/yijian18-engine/src/systems/GatheringSystem.js) | 399 | GatheringSystem | setEffectResolver, setSettlementPolicy, isActive, isActiveFor, isOwnedBy, getActivePlayer, getActiveActor, serialize … | 单活动采集会话；库存、节点与工具只在结算点提交 |
| [ProductionSystem.js](file:///D:/yijian18-engine/src/systems/ProductionSystem.js) | 656 | ProductionSystem | registerRecipes, getRecipe, getStationRecipes, previewStart, start, update, commitOutput, cancel … | 通用生产领域系统 |
| [GatheringProgressPresenter.js](file:///D:/yijian18-engine/src/ui/GatheringProgressPresenter.js) | 88 | GatheringProgressPresenter | handleEvent, render, clear, dispose | GatheringProgressPresenter - 世界空间头顶动作进度表现 |
| [RecipeSelectionView.js](file:///D:/yijian18-engine/src/ui/RecipeSelectionView.js) | 236 | RecipeSelectionView<UIElement> | open, setSnapshot, close, setBusy, handleInput, render | 只投影工作站配方快照并发出选择命令，材料与库存结算由调用方拥有 |

### 代码依赖（按 import 计数）

- 上游：「输入与平台适配」(3)、「ECS 内核」(1)、「引擎内核与注册表」(1)、「动画与骨骼」(1)、「装备与强化」(1)、「UI 框架」(1)
- 下游：「场景运行时」(4)、「ECS 内核」(2)、「物品、背包与掉落」(1)、「引擎内核与注册表」(1)、「三国张角剧情场景流程」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `resourceNode`（RESOURCE_NODE_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`resourceType*`(enum(wood\|iron\|food\|herb\|stone))、`remaining*`(integer)、`refreshDays*`(integer)、`refreshProgressDays`(integer)、`refreshMode`(enum(none\|timed))、`refreshIntervalSeconds`(number)、`refreshElapsedSeconds`(number)、`guardUnitIds*`(array)、`damageRatio*`(number)、`sceneId`(string)、`position`(object) |

### 内容数据
- 内容库 `resourceNodes`（7 条）：野果丛(node.wild_berry)、苹果丛(node.apple_thicket)、野狼尸体(node.wolf_carcass)、枯木(node.dry_wood)、野生草药(node.wild_herb)、受损粮仓散粮(node.s09_granary_food)、宛城铁矿(node.s05_iron_ore)
- 内容库 `recipes`（8 条）：削制木箭(recipe.wood_arrow)、拼装木盾(recipe.wooden_shield)、打制铁斧(recipe.iron_axe)、鞣制皮革(recipe.leather)、熔炼铁锭(recipe.iron_ingot)、打制铁箭头(recipe.iron_arrowhead)、攒制铁箭(recipe.iron_arrow)、制作木弓(recipe.camp_bow)
<!-- AUTO-INVENTORY:END -->
