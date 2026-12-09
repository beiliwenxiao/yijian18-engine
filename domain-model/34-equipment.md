# 装备与强化（equipment）

> 层：游戏玩法层｜装备穿戴、强化、修理与工具状态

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
### 模块清单（9 个，3,515 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [SceneEquipmentFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js) | 218 | SceneEquipmentFlow | resolveSlot, computeComparison, statChangeText, equip, unequip | SceneEquipmentFlow - 装备与物品流程（框架级） |
| [EquipmentData.js](file:///D:/yijian18-engine/src/data/EquipmentData.js) | 514 | EquipmentData | initEquipmentTemplates, getEquipmentTemplate, getAllEquipmentTemplates, getEquipmentsByType, getEquipmentsByQuality, getEquipmentsByLevel, createEquipment, applyEnhancement … | 装备数据定义和管理 |
| [EquipmentComponent.js](file:///D:/yijian18-engine/src/ecs/components/EquipmentComponent.js) | 382 | EquipmentComponent<Component> | setDefinitionResolver, equip, unequip, getEquipment, getAllEquipment, isValidEquipmentForSlot, recalculateBonusStats, addEquipmentStats … | 装备组件 - 管理实体的装备系统 |
| [EnhancementSystem.js](file:///D:/yijian18-engine/src/systems/EnhancementSystem.js) | 440 | EnhancementSystem | calculateSuccessRate, calculateEnhancementCost, calculateDestructionRate, enhanceEquipment, validateMaterials, applyEnhancement, recalculateStats, getEnhancementPreview … | 装备强化系统 - 管理装备强化和品质提升 |
| [EquipmentRepairService.js](file:///D:/yijian18-engine/src/systems/EquipmentRepairService.js) | 179 | EquipmentRepairService | quote, execute | 铁匠铺装备修复的权威 command handler（P17 / 1B） |
| [EquipmentSystem.js](file:///D:/yijian18-engine/src/systems/EquipmentSystem.js) | 346 | EquipmentSystem | update, updateEquipmentEffects, equipItem, unequipItem, updateEntityStats, calculateTotalEquipmentValue, getTotalEquipmentBonus, getBrokenEquipment … | 装备系统 - 管理装备的穿戴、卸下和属性计算 |
| [ToolRepairService.js](file:///D:/yijian18-engine/src/systems/ToolRepairService.js) | 155 | ToolRepairService | execute | 修复背包中单个耐久工具的权威 command handler |
| [EnhancementPanel.js](file:///D:/yijian18-engine/src/ui/EnhancementPanel.js) | 566 | EnhancementPanel<UIElement> | setEntity, setSelectedEquipment, update, render, renderBackground, renderTitle, renderEquipmentInfo, renderMaterialSlots … | 装备强化UI组件 |
| [EquipmentPanel.js](file:///D:/yijian18-engine/src/ui/EquipmentPanel.js) | 715 | EquipmentPanel<UIElement> | setEntity, update, render, renderBackground, renderTitle, renderEquipmentSlots, renderEquipment, renderEquipmentItem … | 装备栏UI组件 - 显示和管理角色装备 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(4)、「UI 框架」(3)、「ECS 内核」(1)
- 下游：「场景运行时」(4)、「三国张角剧情场景流程」(3)、「物品、背包与掉落」(2)、「UI 框架」(2)、「动画与骨骼」(1)、「引擎内核与注册表」(1)、「ECS 内核」(1)、「采集与生产锻造」(1)、「角色、NPC 与实体生命周期」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `checkpointTool`（TOOL_STATE_SCHEMA） | `instanceId*`(string)、`itemId*`(string)、`durability*`(integer)、`maxDurability*`(integer) |

### 内容数据
- 数据文件：data/EquipmentData.json（comment: string, version: string, equipments: object{14}, enhancementRates: object{10}, enhancementCosts: object{10}, dismantleRates: object{5}）
- 内容库 `equipment`（0 条）：空
<!-- AUTO-INVENTORY:END -->
