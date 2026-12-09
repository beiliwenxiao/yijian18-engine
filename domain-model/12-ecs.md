# ECS 内核（ecs）

> 层：引擎平台层｜实体、组件、实体工厂与系统三件套的基础抽象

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
### 模块清单（6 个，1,521 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [Component.js](file:///D:/yijian18-engine/src/ecs/Component.js) | 51 | Component | init, update, destroy | 组件基类 - ECS架构的基础接口 |
| [TransformComponent.js](file:///D:/yijian18-engine/src/ecs/components/TransformComponent.js) | 190 | TransformComponent<Component> | setPosition, setWorldPosition3D, translate, setElevation, setFloor, setRotation, rotate, setScale … | 变换组件 - 管理实体的位置、旋转和缩放 |
| [Entity.js](file:///D:/yijian18-engine/src/ecs/Entity.js) | 108 | Entity | addComponent, getComponent, hasComponent, removeComponent, update, destroy | 实体类 - ECS架构的核心，管理组件集合 |
| [EntityFactory.js](file:///D:/yijian18-engine/src/ecs/EntityFactory.js) | 887 | EntityFactory | setManifestReader, setAnimationDeps, attachSkeletonForEntity, setSkeletonForEntity, setAnimationModeForEntity, setItemRuntimeFactory, generateId, createPlayer … | 实体工厂 - 根据模板数据创建实体 |
| [example.js](file:///D:/yijian18-engine/src/ecs/example.js) | 245 |  |  | ECS系统使用示例 |
| [index.js](file:///D:/yijian18-engine/src/ecs/index.js) | 40 |  |  | ECS模块导出 |

### 代码依赖（按 import 计数）

- 上游：「军需、运输与遭遇」(5)、「角色、NPC 与实体生命周期」(4)、「渲染」(4)、「战斗与技能」(2)、「世界、地形与移动」(2)、「物品、背包与掉落」(2)、「建设与城镇治理」(2)、「任务、触发、教程与对话」(2)、「AI 与行为」(2)、「采集与生产锻造」(2)、「动画与骨骼」(2)、「装备与强化」(1)、「引擎内核与注册表」(1)
- 下游：「物品、背包与掉落」(5)、「角色、NPC 与实体生命周期」(5)、「三国张角剧情场景流程」(4)、「世界、地形与移动」(3)、「渲染」(3)、「军团与大地图战争」(2)、「军需、运输与遭遇」(2)、「建设与城镇治理」(1)、「战斗与技能」(1)、「AI 与行为」(1)、「装备与强化」(1)、「任务、触发、教程与对话」(1)、「采集与生产锻造」(1)、「动画与骨骼」(1)、「效果与状态」(1)、「场景运行时」(1)
<!-- AUTO-INVENTORY:END -->
