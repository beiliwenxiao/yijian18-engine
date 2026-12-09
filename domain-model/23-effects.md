# 效果与状态（effects）

> 层：引擎平台层｜状态效果、元素、修正叠加与区域效果的解析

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
### 模块清单（15 个，3,812 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [StatusEffectComponent.js](file:///D:/yijian18-engine/src/ecs/components/StatusEffectComponent.js) | 448 | StatusEffect, StatusEffectComponent<Component> | update, shouldTrigger, getRemainingPercent, isExpired, addEffect, removeEffect, hasEffect, getEffect … | 状态效果组件 - 管理实体的状态效果（Buff/Debuff） |
| [EffectZoneRenderer.js](file:///D:/yijian18-engine/src/rendering/EffectZoneRenderer.js) | 261 | EffectZoneRenderer | loadFromSceneData, update, clear, getZoneCount | EffectZoneRenderer - 特效区域粒子渲染器 |
| [CombatModifierPipeline.js](file:///D:/yijian18-engine/src/systems/CombatModifierPipeline.js) | 157 |  |  | 战斗修正管线（M0 交付 |
| [EffectResolver.js](file:///D:/yijian18-engine/src/systems/effects/EffectResolver.js) | 435 | EffectResolver | addSource, addSources, removeSource, removeSourcesByKind, clearEntity, getSources, hasSource, invalidate … | 统一效果结算器（成长系统 S1 基础设施） |
| [EffectSource.js](file:///D:/yijian18-engine/src/systems/effects/EffectSource.js) | 87 | EffectSource | hasEffects, hasConditionalEffects, fromLegacy | 效果来源容器 |
| [EffectTypes.js](file:///D:/yijian18-engine/src/systems/effects/EffectTypes.js) | 220 |  |  | 统一效果协议 |
| [index.js](file:///D:/yijian18-engine/src/systems/effects/index.js) | 32 |  |  | effects/index.js |
| [ModifierStack.js](file:///D:/yijian18-engine/src/systems/effects/ModifierStack.js) | 172 | ModifierStack | add, isEmpty, resolve, explain | 单个目标数值的修饰栈结算 |
| [ElementSystem.js](file:///D:/yijian18-engine/src/systems/ElementSystem.js) | 380 | ElementCounterTable, ElementSystem | initializeCounterMatrix, getCounterMultiplier, getElementName, canUpgradeElement, upgradeElement, canSynthesizeElements, synthesizeElements, calculateElementDamage … | 五行元素系统 - 处理元素相克、升级和伤害计算 |
| [StatusEffectSystem.js](file:///D:/yijian18-engine/src/systems/StatusEffectSystem.js) | 429 | StatusEffectSystem | update, render, addStatusEffect, removeStatusEffect, clearAllStatusEffects, clearStatusEffectsByType, hasStatusEffect, getModifiedStats … | 状态效果系统 - 管理所有实体的状态效果更新和应用 |
| [UnitCombatModifiers.js](file:///D:/yijian18-engine/src/systems/UnitCombatModifiers.js) | 109 |  |  | UnitCombatModifiers - 兵种克制与阵型加成（纯函数，无状态） |
| [WarEffectAggregator.js](file:///D:/yijian18-engine/src/systems/WarEffectAggregator.js) | 65 |  |  | WarEffectAggregator.js —— 工事/建筑战争效果聚合（M5 · 5C） |
| [ZoneEffectSystem.js](file:///D:/yijian18-engine/src/systems/ZoneEffectSystem.js) | 294 | ZoneEffectSystem | setZones, resolveTerrainCombat, setCallbacks, update, dispose, serialize | ZoneEffectSystem - Buff 多边形区域效果系统 |
| [ElementInfoPanel.js](file:///D:/yijian18-engine/src/ui/ElementInfoPanel.js) | 239 | ElementInfoPanel<UIElement> | setPlayerEntity, setTargetEntity, render, renderPlayerElementInfo, renderElementCounterInfo, getElementColor, toggle, show … | 元素信息面板 - 显示角色元素属性和相克关系 |
| [StatusEffectBar.js](file:///D:/yijian18-engine/src/ui/StatusEffectBar.js) | 484 | StatusEffectBar<UIElement> | setEntity, updateSize, update, render, getIconPosition, renderEffectIcon, renderEffectShape, drawSkull … | 状态效果栏组件 - 显示角色身上的状态效果图标 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(5)、「UI 框架」(2)、「ECS 内核」(1)、「世界、地形与移动」(1)、「渲染」(1)、「战斗与技能」(1)
- 下游：「角色成长」(8)、「军团与大地图战争」(3)、「三国张角剧情场景流程」(3)、「战斗与技能」(2)、「场景运行时」(1)
<!-- AUTO-INVENTORY:END -->
