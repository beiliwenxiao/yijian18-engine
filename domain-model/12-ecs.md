# ECS 内核（ecs）

> 层：引擎平台层｜实体、组件与实体工厂的基础抽象；系统（System）没有基类，不在本上下文

## 1. 领域定义

提供「实体 = 组件容器」的基础抽象：一个 Entity 持有一组按类型索引的 Component，实体的功能由挂了哪些组件表达，而不是由类的继承表达。EntityFactory 按模板数据创建各类实体，并决定每一类实体挂哪些组件、取哪些默认值。

**负责**

- 实体的组件增删查与逐组件更新：[Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L24-L107)。
- 组件基类约定：类型、启用开关、`init` / `update` / `destroy` 生命周期：[Component.js](file:///d:/yijian18-engine/src/ecs/Component.js#L22-L49)。
- 空间状态：位置、地面深度、离地高度、旋转、缩放、楼层（TransformComponent）。
- 实体工厂：按模板数据组装各类实体，并在运行时切换实体的动画实现（骨骼与序列帧互换）。

**不负责**

- 系统（System）。本上下文没有系统基类，也没有系统的注册或调度。各系统是 `src/systems/**` 与 `src/core/scene/**` 中的普通类，由「场景运行时」的帧管线按固定顺序调用其 `update`。
- 组件的业务含义。生命值、背包、战斗、移动等组件类虽然放在 `src/ecs/components/` 目录下，但各自归属玩法上下文，见第 5 节。
- 实体的调度与回收。实体何时更新、何时销毁由帧管线和场景决定。

**上游与下游**

- 上游：EntityFactory 为了组装实体，直接 import 了几乎所有玩法上下文的组件类，以及动画上下文的骨骼组件。因此在代码依赖上，ECS 内核处于这些上下文的下游。
- 下游：所有创建实体或按组件查询实体的上下文。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 实体（Entity） | 组件的容器，带唯一 `id`、实体类型 `type`、组件表 `components` 与开关 `active` | [Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L24-L34) | 运行时对象 |
| 实体类型（type） | 由创建它的工厂方法决定，取值有 `player`、`enemy`、`npc`、`prop`、`resourceNode`、`building`、`vehicle`、`sceneAnchor` | EntityFactory 的各个 `createXxx` 方法 | 运行时对象 |
| 组件（Component） | 一份可挂到任意实体上的状态与行为；挂载时以 `type` 字符串登记到实体 | [Component.js](file:///d:/yijian18-engine/src/ecs/Component.js#L22-L26) | 运行时对象 |
| 组件类型（type） | 组件在实体内的唯一键，例如 `transform`、`sprite`、`skeleton`；系统用 `getComponent(type)` 取组件 | [Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L56-L58)、[TransformComponent.js](file:///d:/yijian18-engine/src/ecs/components/TransformComponent.js#L79) | 运行时对象 |
| 组件生命周期 | `init` 在挂到实体时调用；`update` 每帧调用，仅当组件 `enabled`；`destroy` 在移除或实体销毁时调用 | [Component.js](file:///d:/yijian18-engine/src/ecs/Component.js#L32-L49) | 运行时对象 |
| 模板数据 | 传给工厂方法的普通对象（`characterData`、`enemyData`、`npcData` 等），描述一个实体要挂哪些组件以及各组件的初始值 | [EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L211)、[createEnemy](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L327) | 字段来自各内容库条目，归属 character、items 等上下文 |
| 变换（Transform） | 平面位置 `x`、地面深度 `y`（别名 `z`）、离地高度 `elevation`、旋转 `rotation`、缩放 `scale`、楼层 `floorId` | [TransformComponent.js](file:///d:/yijian18-engine/src/ecs/components/TransformComponent.js#L17-L28) | 运行时状态 |
| 稳定 ID | 资源清单中图片或骨骼资产的 ID。工厂用它判断该实体是否应挂骨骼组件 | [EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L73-L89) | 资产清单，归「资源与清单」上下文 |
| 骨骼挂载 | 稳定 ID 指向骨骼资产时，精灵组件被标记为骨骼并清空帧动画表，改挂 SkeletonComponent；之后 `playAnimation` 由精灵组件转发给骨骼组件 | [_attachSkeletonIfAsset](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L73-L89) | 运行时对象 |
| 动画实现模式 | `skeleton`（骨骼剪辑或整帧帧表）与 `sprite`（序列帧）两种实现；系统侧的 `playAnimation(动作)` 调用在两种实现下不需要改动 | [setAnimationModeForEntity](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L158-L162) | 运行时对象 |
| 标准动作表 | 序列帧角色的帧动画名称：`idle`、`walk`、`attack`、`skill`、`hurt`、`hit`（旧名，与 `hurt` 同帧）、`death` | [addCharacterAnimations](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L519-L566) | 运行时对象 |
| 场景锚点 | 永不渲染的定位实体，实体 id 等于锚点 id，供大地图节点按坐标引用 | [createSceneAnchor](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L808-L820) | 被大地图节点引用，归「大地图与行军」上下文 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 实体 | Entity | 每种组件类型在实体内只占一个槽位（组件表以 `type` 为键）；`destroy` 之后 `active` 为 false 且组件表清空 | [Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L24-L107) |
| 空间状态 | TransformComponent | `position.y` 与 `position.z` 始终是同一个值；`setPosition(x, y)` 不改变已有的离地高度 | [TransformComponent.js](file:///d:/yijian18-engine/src/ecs/components/TransformComponent.js#L37-L64)、[setPosition](file:///d:/yijian18-engine/src/ecs/components/TransformComponent.js#L113-L117) |
| 实体装配 | EntityFactory | 一类实体对应一个 `createXxx` 方法，该类实体的组件集合与默认值都写在这个方法内；未显式传入 id 时生成 `entity_序号` 形式的 id | [EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L42-L48)、[generateId](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L196-L198) |

## 4. 领域事件与命令

- 发布的领域事件：无。Entity、Component、EntityFactory 中没有事件发送代码。
- 消费的领域事件：无。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 组件管理（Entity） | `addComponent`、`getComponent`、`hasComponent`、`removeComponent`、`update`、`destroy` | 组件的增删查与逐帧更新 |
| 创建实体（EntityFactory） | `createPlayer`、`createEnemy`、`createNPC`、`createProp`、`createResourceNode`、`createBuilding`、`createVehicle`、`createSceneAnchor`、`createDeathDrop`、`attachObjective` | 每个方法对应一类实体；`createDeathDrop` 转交注入的 ItemRuntimeFactory，未注入时抛错 |
| 切换动画实现（EntityFactory） | `setAnimationModeForEntity`、`setSkeletonForEntity`、`attachSkeletonForEntity` | 运行时替换骨骼资产，或在骨骼与序列帧之间切换 |
| 依赖注入（EntityFactory） | `setManifestReader`、`setAnimationDeps`、`setItemRuntimeFactory` | 由宿主场景在资源就绪后注入 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 全部玩法上下文，以及渲染、动画、效果 | 共享内核 | Entity 与 Component 是所有上下文共同遵守的最小契约：组件以 `type` 字符串登记，系统以 `getComponent(type)` 取用 |
| character、items、equipment、combat、world.scene、logistics、town、narrative、production、ai、war.army | 上游 / 下游 | EntityFactory 直接 import 这些上下文的组件类来组装实体。新增一类实体，或给已有实体增加组件，都要修改 EntityFactory |
| animation | 上游 / 下游 | 骨骼挂载与动画实现切换依赖 SkeletonComponent 与 PlayerSkeletonStateMapper |
| render | 上游 / 下游 | 可视实体都挂 SpriteComponent 与 LayerComponent，后者默认 `worldLayer: 'entity'` |
| scene.runtime | 宿主 | 帧管线每帧对每个实体调用 `entity.update(deltaTime)`，由此带动各组件自身的逐帧更新：[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L227-L228) |

## 6. 数据契约

- 定义：本上下文不拥有工程文件中的定义，也没有规范模型。工厂方法的入参是普通对象，字段来自对应的内容库条目，字段含义见各玩法上下文的文档。
- 运行时状态：
  - Entity 上的 `id`、`type`、`components`、`active`；工厂还会直接在实体上挂一批松散字段，例如 `name`、`faction`、`tags`、`spawnAnchor`、`noRender`。
  - TransformComponent 上的 `position`（`x`、`y`、`z`、`elevation`）、`rotation`、`scale`、`floorId`（默认 `'ground'`）。
  - Entity、Component、TransformComponent 都没有序列化方法。需要写入存档的状态由各组件自己以及「存档与快照」上下文处理。
- 创作文档：无。本上下文没有对应的编辑器。

## 7. 扩展点

新增一类实体：

1. 如果需要新的状态，在 `src/ecs/components/` 新建组件类并继承 Component，在构造函数中用 `super('组件类型名')` 给出唯一的组件类型，写法参考 [TransformComponent.js](file:///d:/yijian18-engine/src/ecs/components/TransformComponent.js#L78-L79)。
2. 在 EntityFactory 中新增 `createXxx(data)` 方法：创建 Entity，挂 TransformComponent，再挂这类实体需要的组件。需要显示的实体挂 SpriteComponent 与 LayerComponent。
3. 需要让其他模块直接使用该组件类时，在 [index.js](file:///d:/yijian18-engine/src/ecs/index.js#L23-L39) 的组件导出段登记。
4. 由场景或放置物生成器调用 `factory.createXxx(...)` 创建实体，再交给对应的系统处理。

给已有的实体类型增加状态，现有代码有两种做法：一是做成组件并挂在实体上，供多个系统按类型查询；二是直接在实体上挂字段，例如 `entity.tags`、`entity.isBoss`。

切换实体的动画实现：调用 `setAnimationModeForEntity(entity, mode, stableSpriteId)`。切到 `sprite` 时可以不传稳定 ID，沿用当前图集；切到 `skeleton` 时必须传入骨骼资产的稳定 ID。

## 8. 不变式与红线

- `addComponent` 只接受 Component 的实例，否则抛错：[Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L41-L44)。
- 对同一组件类型再次 `addComponent` 会直接覆盖旧组件，旧组件不会收到 `destroy`：[Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L46)。替换骨骼组件依赖这一行为。
- 不需要渲染的实体必须显式设置 `noRender = true`。没有精灵组件的实体也会被渲染器兜底画成色块：[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L815-L817)。
- 工厂生成的 id 只在一个 EntityFactory 实例内唯一。需要被外部按 id 引用的实体必须显式传入 id，例如场景锚点：[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L808-L810)。
- 挂载骨骼会清空精灵的帧动画表。摘除骨骼时必须重新登记标准动作表并复位到待机首帧，否则序列帧无法播放：[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L164-L182)。
- 更换骨骼资产时必须同时重建状态映射器，否则新资产的帧表不生效：[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L123-L125)。
- `Entity.update` 只更新 `enabled` 为 true 的组件，实体 `active` 为 false 时整体跳过：[Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L87-L95)。

## 9. 相关规格与规则文档

- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md)：第 3.4 节定义了 `setAnimationModeForEntity` 的切换语义，第 1 节说明了触发入口 `sprite.playAnimation(动作)`。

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
