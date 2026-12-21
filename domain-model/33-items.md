# 物品、背包与掉落（items）

> 层：游戏玩法层｜用「定义、实例状态、堆叠」三层模型管理背包与地面物品，提供原子背包事务与物品生命周期命令，并负责敌人掉落、倒地掉落、死亡掉落包和尸体衰减

## 1. 领域定义

本上下文回答五个问题：一件物品在代码里有哪几种形态；它怎样进入背包，怎样被使用、装备、转移、丢弃和拾取；离开背包之后以什么形态存在于地面；哪些状态经命令网关修改、哪些由系统直接改组件；这些状态如何写入存档。

**负责**

- 物品的三种形态及其规范化与校验：ItemRuntimeState；由定义和运行时状态生成地面实体的 ItemRuntimeFactory。
- 物品能力的声明、校验与投影：CapabilityStrategyRegistry。
- 背包组件 InventoryComponent，以及只通过组件公开方法读写的原子事务 InventoryTransactionService。
- 八个物品命令的唯一处理器 ItemLifecycleService；拾取候选检测与意图转发 PickupSystem。
- 地面物品：地面掉落物与死亡掉落包两种实体，它们的存档采集与恢复 SceneDeathDropRuntime，发现与掉落提示 SceneWorldItemEventPresenter，地面绘制 ItemSpriteRenderer。
- 容器背包登记 SceneContainerInventoryRegistry。
- 把死亡敌人原地转为尸体的 SceneCorpseRuntime，玩家倒地掉落 DownedDropService，掉落掷骰纯函数 LootResolver。
- 背包界面 BackpackPanel、InventoryPanel、ItemGainedPopup，以及协调界面与命令的 SceneInventoryFlow、SceneItemGainedFlow。

**不负责**

- 物品定义的加载与全局校验，归引擎内核的 DefinitionRepository。
- 命令网关、操作账本、状态版本与提交后通知，归命令事务上下文。本上下文只提供命令处理器。
- 装备槽位、属性加成与修复，归装备上下文。装备与卸下命令调用对方的 EquipmentSystem 和 SceneEquipmentFlow。
- 敌人掉落表的掷骰，归战斗上下文的 CombatSystem；本上下文只把掷骰结果生成地面实体。
- 玩家死亡与复活的流程，以及死亡时是否掉落，归角色上下文的 PlayerDefeatService。
- 物品图标的绘制归 UI 框架的 ItemIconRenderer；存档的组织归存档上下文；示例游戏的采集与恢复代码归 game.story。

ShopSystem、ShopPanel、LootSystem、ItemData、ItemData.json、PickupPrompt 目前没有接入示例游戏的运行链路，见第 8 节。

**上游与下游**

- 上游：ECS 内核提供 Entity 与 Component；UI 框架提供面板基类；装备上下文提供 SceneEquipmentFlow；角色上下文的 PlayerDefeatService 由装配器注入。完整的模块依赖见文末自动清单。
- 下游：场景运行时的装配器创建并登记本上下文的大部分系统；game.story 创建物品工厂并实现存档的采集与恢复；装备、生产、战斗、军需、建设、剧情等上下文通过 InventoryTransactionService 读写背包与货舱。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 物品定义（ItemDefinition） | 内容库 `library.items` 中的一个条目，运行时只读。装备类物品也定义在这里，`library.equipment` 目前为空 | [resolveDefinition](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeFactory.js#L49-L52) | 内容库 `items` |
| 物品运行时状态（ItemRuntimeState） | 一件物品在运行时携带的全部信息，只有堆叠状态和实例状态两种形态，不含定义字段、表现和资源路径 | [normalizeItemRuntimeState](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeState.js#L54-L73) | 运行时对象，写入存档 |
| 堆叠状态（stack state） | `{ definitionId, quantity }`，表示可堆叠物品的数量，不区分个体 | [createItemStack](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeState.js#L39-L44) | 存档 `player.inventory` |
| 实例状态（ItemInstanceState） | `{ definitionId, instanceId, mutable }`，表示一件带个体信息的物品，数量恒为 1；`mutable` 只允许 `durability`、`binding`、`charges`、`container` 四个字段 | [createItemInstanceState](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeState.js#L46-L51)、[字段白名单](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeState.js#L14) | 存档 `player.inventory` |
| 背包（Inventory） | 挂在实体上的组件，组件类型名 `inventory`。`slots` 是定长数组，每格放一个槽位堆叠对象或 null，默认 24 格；另有一个不占格的账本 | [InventoryComponent](file:///d:/yijian18-engine/src/ecs/components/InventoryComponent.js#L87-L112) | 运行时对象 |
| 槽位堆叠对象（ItemStack） | 背包一格中的 `{ item, quantity, maxStack }`。`item` 是定义字段的拷贝；实例物品的 `item` 另带 `instanceId`，可变字段直接展开在 `item` 上 | [ItemStack](file:///d:/yijian18-engine/src/ecs/components/InventoryComponent.js#L23-L76) | 运行时对象 |
| 背包账本（ledger） | 背包组件上的 `Map`，记录不占格子的数值资源，数量没有上限 | [addLedger](file:///d:/yijian18-engine/src/ecs/components/InventoryComponent.js#L465-L471) | 存档 `player.ledger` |
| 背包标识（inventoryId） | 命令载荷中用来指定一个背包的字符串：容器 id、`${实体id}:inventory` 或 `${实体id}:cargo` | [resolveInventory](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L538-L548) | 命令载荷 |
| 容器背包（container inventory） | 登记在场景容器登记表里的独立背包，例如庇护所储物箱。持久容器写入存档，易失容器不写 | [SceneContainerInventoryRegistry](file:///d:/yijian18-engine/src/core/scene/SceneContainerInventoryRegistry.js#L27-L51) | 存档 `containerInventories` |
| 背包事务（inventory transaction） | 对一个或两个背包的一次原子操作：先预检，再提交，结果与预检不符时恢复快照 | [commit](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js#L281-L305) | 运行时对象 |
| 物品命令（item command） | 经命令网关提交的八个命令类型：`item.pickup`、`item.use`、`item.drop`、`item.equip`、`item.unequip`、`item.transfer`、`item.moveToSlot`、`item.deathDrop` | [ITEM_LIFECYCLE_COMMANDS](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L17-L26) | 命令载荷 |
| 放置物拾取物 | 由物品放置物生成的普通对象，不是实体，没有组件。字段来自物品定义，另有 `placementId`、`x`、`y`、`quantity`、`picked` | [_spawn](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L543-L560) | 存档中该放置物的状态 |
| 地面掉落物（ground drop） | 实体类型为 `loot` 的实体，带变换、物品投影、精灵和名字四个组件，表示地上一组可拾取的物品 | [createGroundDropProjection](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeFactory.js#L77-L91) | 不单独入档 |
| 死亡掉落包（DeathDrop） | 实体类型为 `loot` 的实体，一个实体装多个堆叠，默认名称「遗失物资」 | [createDeathDropProjection](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeFactory.js#L106-L142) | 存档 `deathDrops` |
| 敌人掉落（enemy loot） | 敌人死亡时按其 `lootTable` 掷骰得到的物品列表，每个条目生成一个地面掉落物 | [generateLoot](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L3019-L3072) | 敌人定义的 `lootTable` |
| 倒地掉落（downed drop） | 玩家战斗倒地时从背包随机掉出的 1 到 3 件物品，是带 `ownerId` 和 `expiresAtDay` 的地面掉落物 | [dropAll](file:///d:/yijian18-engine/src/systems/DownedDropService.js#L95-L128) | 不单独入档 |
| 尸体（corpse） | 死亡敌人原地转换成的非战斗实体，可以挂资源节点供采集，到期后下架。尸体和掉落物是相互独立的两样东西 | [retain](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js#L47-L102) | 存档中敌人的放置物状态 |
| 拾取（pickup）与获得（gained） | 拾取是把地面物品转入背包的命令。获得是物品已经在背包里之后的通知和弹窗流程，来源可以是拾取，也可以是奖励发放 | [onItemGained](file:///d:/yijian18-engine/src/core/scene/SceneItemGainedFlow.js#L43-L58) | 运行时对象 |
| 能力（capability） | 定义上的声明，说明物品可以被怎样使用，共十二种，可以带策略和参数 | [ITEM_CAPABILITY_IDS](file:///d:/yijian18-engine/src/systems/items/CapabilityStrategyRegistry.js#L19-L22) | 内容库 `items` 条目的 `capabilities` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 物品运行时状态 | ItemRuntimeState | 堆叠状态的数量是正整数；实例状态必须带非空 `instanceId` 且数量为 1；`durability` 是非负整数，`charges` 是非负数；同一批状态里 `instanceId` 不重复 | [validateItemRuntimeState](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeState.js#L75-L100)、[validateItemRuntimeStates](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeState.js#L103-L124) |
| 背包 | InventoryComponent | 一格最多 `maxStack` 件；带 `instanceId` 的物品不与任何物品合并；`loadItems` 遇到解析不出的定义会抛错；账本数量是非负整数，扣到 0 时删除条目 | [addItem](file:///d:/yijian18-engine/src/ecs/components/InventoryComponent.js#L138-L163)、[loadItems](file:///d:/yijian18-engine/src/ecs/components/InventoryComponent.js#L519-L534) |
| 背包事务 | InventoryTransactionService | 实际改动量必须等于预检接受量，否则恢复快照并返回 `commitMismatch`；同一 `operationId` 且指纹相同返回上次结果并标记幂等，指纹不同返回 `operationIdConflict`；批量扣除与账本扣除不足额时整体不扣 | [commit](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js#L281-L305)、[指纹](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js#L566-L587) |
| 物品生命周期 | ItemLifecycleService | 每个命令先准备后提交；提交、检查点、状态版本三步中任何一步失败都会回滚并释放事务号；`finalize` 只在封账后执行；每个角色对应一个状态 `item-lifecycle:角色id` | [execute](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L119-L171) |
| 地面掉落物 | ItemProjectionComponent | 创建时运行时状态必须通过校验；组件只保存定义引用、实例 id、数量、可变字段和能力投影；`pickupState` 的取值是 `available` 或 `picked` | [ItemProjectionComponent](file:///d:/yijian18-engine/src/ecs/components/ItemProjectionComponent.js#L21-L44) |
| 死亡掉落包 | DeathDropComponent、SceneDeathDropRuntime | 堆叠 id 非空且不重复，取空的堆叠被移除；读档接受版本 1 和 2，写出版本 2；恢复时先创建全部草稿再替换旧实体，创建阶段失败不影响现状，提交阶段失败会恢复旧实体的登记 | [DeathDropComponent](file:///d:/yijian18-engine/src/ecs/components/DeathDropComponent.js#L60-L111)、[restore](file:///d:/yijian18-engine/src/core/scene/SceneDeathDropRuntime.js#L58-L140) |
| 容器登记 | SceneContainerInventoryRegistry | 持久容器的 id 与背包实例一一对应，用同一 id 登记另一个实例会抛错；存档条目不得重复、不得引用未注册容器；已注册但存档缺失的持久容器视为版本演进新增（旧档尚未创建，如营地储物箱 `player-stash:inventory`），不算错误——恢复只回放存档内条目，缺失容器保持注册时的初始（空）状态；恢复失败时逐个还原 | [validateSerialized](file:///d:/yijian18-engine/src/core/scene/SceneContainerInventoryRegistry.js#L81-L96)、[restore](file:///d:/yijian18-engine/src/core/scene/SceneContainerInventoryRegistry.js#L98-L119) |
| 尸体 | SceneCorpseRuntime | 只转换 `enemy` 类型的实体，玩家不转换；可采集量只在首次转换时按稳定 id 确定一次；资源没有采完时不能启动衰减；到期的尸体统一下架，下架委托放置物服务 | [retain](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js#L47-L102)、[startDecay](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js#L118-L134) |
| 倒地掉落 | DownedDropService | 原因为 `story` 时整体跳过；不掉货币、任务物品和已穿戴的物品；地面投影生成失败时物品退回背包；夺回时放不下的部分返回给调用方 | [dropAll](file:///d:/yijian18-engine/src/systems/DownedDropService.js#L95-L128)、[recover](file:///d:/yijian18-engine/src/systems/DownedDropService.js#L134-L157) |
| 能力策略 | CapabilityStrategyRegistry | `strategyId` 唯一；`capabilityId` 必须是已知 id；策略声明的依赖与互斥关系在定义校验时检查；注册表封存后不能再登记 | [register](file:///d:/yijian18-engine/src/systems/items/CapabilityStrategyRegistry.js#L75-L93)、[validateDefinition](file:///d:/yijian18-engine/src/systems/items/CapabilityStrategyRegistry.js#L112-L152) |

## 4. 领域事件与命令

### 发布的领域事件

物品命令的处理器在返回值里给出两类事件，由命令网关在封账后分发。已提交事件的类型是命令类型加 `.committed`，载荷是命令结果中的 `value`，其中带有背包、装备和属性的投影 `projection`，用于更新 `itemLifecycle` 投影：[execute](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L159-L170)、[投影登记](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L645-L652)。

处理器返回的应用事件：

| 事件 | 何时产生 | 载荷要点 | 发送位置 |
|---|---|---|---|
| `item.picked` | `item.pickup` 提交，每拾取一种物品一条 | `groundId`、`placementId`、`entityId`、`complete`、`definitionId`、`itemId`、`instanceId`、`name`、`imageId`、`quantity`、`position`、`tutorialSignal`（固定为 `itemPicked`）、`item` | [_createPickupEvents](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L415-L456) |
| `item.dropped` | `item.drop` 提交 | `groundId`、`entityId`、`definitionId`、`itemId`、`instanceId`、`name`、`quantity`、`position`、`reason`（缺省为 `manualDrop`） | [_prepareDrop](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L628-L641) |
| `item.equipped`、`item.unequipped` | `item.equip`、`item.unequip` 提交 | `messages`（提示文字数组）、`info`（`slot`、`item`、`oldItem`、`action`） | [L726](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L726)、[L800](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L800) |
| `item.deathDropCreated` | `item.deathDrop` 的结算结果带有掉落包时 | `deathId`、`dropId`、`entityId`、`name`、`loot`、`stacks`、`position`、`reason`（`deathDrop`）、`announce` | [_prepareDeathDrop](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L981-L995) |
| `item.specialFaintResolved` | `item.deathDrop` 的结算类型为特殊昏迷 | 字段同上，`reason` 为 `specialFaint`，`announce` 为 false | [L966](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L966-L980) |

不经物品命令处理器、由场景直接发布的应用事件：

| 事件 | 发布者 | 载荷要点 |
|---|---|---|
| `item.dropped` | 装配器，敌人死亡掉落或倒地掉落生成时 | `entityId`、`groundId`、`definitionId`、`name`、`quantity`、`position`；`reason` 为 `enemyLoot` 或 `downedDrop` |
| `player.downedDropped`、`player.lootRecovered` | DownedDropService，倒地掉落掉出与夺回时 | `playerId`、`cause`、`items` |
| `worldItem.revealed` | game.story 的 S01S02SceneFlow，放置物被玩家发现时 | `placementId`、`entityId`、`groundId`、`definitionId`、`name`、`position`、`reason` |

发送位置依次是 [敌人掉落](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L253-L278)、[倒地掉落](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1827-L1848)、[DownedDropService](file:///d:/yijian18-engine/src/systems/DownedDropService.js#L28-L31)、[S01S02SceneFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js#L721-L733)。ShopSystem 也发出 `itemPurchased`、`itemSold`、`shopRefreshed`，但只有 ShopPanel 监听，属于模块内部回调，不进事件总线。

### 消费的领域事件

SceneWorldItemEventPresenter 接收应用事件，对 `worldItem.revealed`、`item.dropped`、`item.deathDropCreated` 三种事件做表现：通知文字、目标物跳动和星形粒子；`reason` 为 `restore` 或 `announce` 为 false 时不表现。[present](file:///d:/yijian18-engine/src/core/scene/SceneWorldItemEventPresenter.js#L60-L88)

本上下文没有其它事件订阅。`item.picked` 等应用事件的业务消费在 game.story：场景把 `item.picked` 转成触发器事件 `itemPickup` 并记入 `firedPickups`，其它事件转给触发系统和任务系统，见 [handleApplicationEvent](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L217-L287)。物品获得弹窗有两个入口：拾取收尾时的 `onItemGained` 回调，以及剧情事务发出的 `item.gained`。

### 对外命令与入口方法

| 命令 | 载荷要点 | 结果 |
|---|---|---|
| `item.pickup` | `groundId`、可选 `quantity`、`checkpointId` | 地面物品转入背包；死亡掉落包里的各堆叠按批次转入，放不下的留在地上；`currency` 类型的物品不进背包，数量直接加到角色的 `stats.gold` |
| `item.use` | `itemId`、可选 `instanceId`、`inventoryId` | 消耗一件，`effect.type` 为 `heal` 时恢复生命，为 `restore_mana` 时恢复法力；带 `vehicle` 能力的物品改走载具放置分支 |
| `item.drop` | `itemId`、可选 `instanceId`、`quantity`、`position`、`groundId`、`reason` | 从背包扣除，并在角色位置生成一个地面掉落物；带 `questBound` 能力的物品不能丢弃 |
| `item.equip` | `itemId`、可选 `instanceId`、`slot`、`targetId`、`inventoryId` | 从背包扣除并装备到 `targetId` 指向的角色，缺省是执行者；被替换的旧装备和自动卸下的箭矢放回背包 |
| `item.unequip` | `slot`、可选 `targetId`、`inventoryId`、`toInventoryId`、`toSlotIndex` | 卸下装备，按候选顺序放入背包：拖拽落点所在的背包、装备归属者的背包、其余背包 |
| `item.transfer` | `sourceId`、`targetId`、`itemId`、可选 `instanceId`、`quantity` | 两个背包之间转移，允许部分成功 |
| `item.moveToSlot` | `sourceId`、`targetId`、`itemId`、可选 `instanceId`、`quantity`、`fromIndex`、`toIndex` | 格到格的放置、合并或互换 |
| `item.deathDrop` | `deathId`、可选 `resolution`、`deferRespawn`、`checkpointId` | 委托 PlayerDefeatService 结算玩家死亡 |
| `inventory.dropAll` | 可选 `cause`、`position` | 触发倒地掉落；由装配器直接登记处理器，不经过 ItemLifecycleService，也不提交状态版本 |

常见的拒绝码：`inventoryFull`、`resourceCapacityFull`、`itemMissing`、`itemNotConsumable`、`itemNotEquippable`、`itemQuestBound`、`invalidEquipmentSlot`、`invalidTransfer`、`duplicateInstanceId`、`itemDefinitionMissing`、`groundItemMissing`。

不经命令网关的入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 背包事务 | `previewAdd`、`previewRemove`、`previewTransfer`、`previewBatchAdd`、`previewAddToSlot`、`previewMoveToSlot`、`commit`、`forgetOperation` | 预检不修改库存；`commit` 支持十种操作类型；`forgetOperation` 在外层事务回滚后释放事务号，以便重试 |
| 物品工厂 | `resolveDefinition`、`createGroundDropProjection`、`createDeathDropProjection`、`validateRuntimeState` | 按 `items`、`equipment` 的顺序查定义；创建实体之前先校验运行时状态 |
| 拾取 | `requestPickup`、`triggerPickup`、`getFocusCandidate` | 找出拾取半径（默认 75 像素）内最近的未拾取物品，逐个提交 `item.pickup` 意图；两次拾取的间隔默认 300 毫秒 |
| 容器登记 | `register`、`registerVolatile`、`resolve`、`nextOperationId` | 登记容器，并生成递增的操作序号 |
| 场景运行时 | SceneCorpseRuntime 的 `retain`、`startDecay`、`update`；SceneDeathDropRuntime 的 `capture`、`validate`、`restore`；DownedDropService 的 `dropAll`、`recover`、`expire` | 转换与衰减尸体；采集、校验、恢复死亡掉落包；掉出、夺回、到期清理倒地掉落 |
| 获得流程 | `onItemGained`、`showNext`、`handlePrimary`、`cancel` | 物品获得队列：装备类和可用消耗品才弹窗，一次处理一件，其它物品只发通知；弹窗的主动作经意图 `item.equip` 或 `item.use` 提交 |

**状态修改的通道**

- 经命令网关：上表的九个命令。剧情奖励与扣除走 `state.transaction` 命令的背包规格（`batchAdd`、`batchRemove`、`batchExchange`、`ledgerAdd`、`ledgerRemove`），由 CanonicalStateTransactionService 调用本上下文的背包事务执行，见 [L203-L235](file:///d:/yijian18-engine/src/systems/CanonicalStateTransactionService.js#L203-L235)。
- 系统直接改组件：DownedDropService 掉出时直接调用背包的 `removeFromSlot`，夺回时直接调用 `addItem`，没有事务和回滚；采集、生产、施工、押运、载具后勤、箭矢消耗等系统直接调用 `InventoryTransactionService.commit`，各自的快照与回滚由这些系统负责。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| command.transaction | 事务通道 | 八个物品命令经命令网关提交，由 ItemLifecycleService 作为处理器执行；状态版本、操作账本、提交后通知和投影存储都使用对方的设施 |
| command.transaction | 上游 / 下游 | 本上下文是供给方。剧情事务的处理器 CanonicalStateTransactionService 用 InventoryTransactionService 执行背包规格，奖励与扣除因此走同一套事务 |
| scene.runtime | 宿主 | 装配器创建 InventoryTransactionService、PickupSystem、ItemLifecycleService、SceneCorpseRuntime、DownedDropService，登记命令处理器与投影，并把敌人击杀和玩家死亡的回调接到本上下文 |
| ecs | 共享内核 | 物品组件继承 Component；EntityFactory 创建玩家时挂背包组件，`createDeathDrop` 转交注入的 ItemRuntimeFactory |
| engine.kernel | 上游 / 下游 | 双向依赖。本上下文从 DefinitionRepository 取定义；DefinitionRepository 与 GameLoader 反过来 import 本上下文的 CapabilityStrategyRegistry，在加载时校验能力声明 |
| equipment | 上游 / 下游 | 双向依赖。本上下文的装备与卸下命令调用 EquipmentSystem 和 SceneEquipmentFlow；对方的两个修复服务使用注入的 InventoryTransactionService |
| character | 上游 / 下游 | `item.deathDrop` 命令调用 PlayerDefeatService 完成死亡结算；使用物品的结果写在角色的属性组件 `stats` 上 |
| combat | 上游 / 下游 | 双向依赖。CombatSystem 在敌人死亡时掷骰并回调本上下文生成地面掉落物；它的箭矢服务 AmmoService 用背包事务扣除箭矢 |
| production、logistics、town | 上游 / 下游 | 采集、生产、押运、载具后勤、施工系统使用注入的 InventoryTransactionService 读写背包与货舱，依赖方式是实例注入，没有 import |
| narrative | 领域事件 | 应用事件经场景桥接转成触发器事件，例如 `item.picked` 转为 `itemPickup`；剧情事务处理器发出的 `item.gained` 驱动物品获得弹窗 |
| ai | 上游 / 下游 | 敌对 NPC 的 LootPickupBehavior 读取地面掉落物的物品投影组件，拾取倒地掉落物 |
| ui.framework、render | 上游 / 下游 | 背包等面板继承 UIElement，图标由 ItemIconRenderer 绘制，ScenePanelLayout 创建背包面板并接上意图出口；EntityRenderer2D 调用本上下文的 ItemSpriteRenderer 绘制没有贴图的地面物品 |
| game.story、save | 上游 / 下游 | 本上下文是供给方。示例游戏的场景基类创建物品工厂与死亡掉落包运行时，实现采集与恢复，剧情流程生成死亡掉落包并登记庇护所储物箱；背包、账本、容器与死亡掉落包的状态由存档上下文汇入存档 |
| editor.library | 创作 | 内容库编辑器编辑 `library.items`，保存前由内容校验器校验能力声明 |

## 6. 数据契约

### 定义

规范模型定义在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L409-L538)，并登记在 `CANONICAL_SCHEMAS` 中：

| 模型 | 常量 | 关键字段 |
|---|---|---|
| 物品能力 | `ITEM_CAPABILITY_SCHEMA` | `id` 或 `capabilityId`、`strategyId`、`parameters`、`requires`、`conflictsWith` |
| 物品定义 | `ITEM_DEFINITION_SCHEMA` | `id`、`name`、`description`、`type`、`imageId`、`assetId`、`capabilities`、`tags`；校验 `imageId` 与 `assetId` 相同 |
| 物品堆叠 | `ITEM_STACK_SCHEMA` | `definitionId`、`quantity`（不小于 1） |
| 物品实例状态 | `ITEM_INSTANCE_STATE_SCHEMA` | `definitionId`、`instanceId`、`mutable` |
| 地面掉落投影 | `GROUND_DROP_PROJECTION_SCHEMA` | `entityId`、`definitionId`、`instanceId`、`quantity`、`transform`、`pickupState` |
| 死亡掉落投影 | `DEATH_DROP_PROJECTION_SCHEMA` | `entityId`、`deathId`、`stacks`、`transform` |
| 背包堆叠 | `INVENTORY_STACK_SCHEMA` | `itemId`、`quantity`、`maxStack`、`instanceIds` |
| 背包 | `INVENTORY_SCHEMA` | `schemaVersion`、`id`、`capacity`、`stacks`；校验物品 id 不重复、总量不超过 `capacity` |

这八个模型目前只有声明。在 `src` 中只有 `INVENTORY_SCHEMA` 被检查点玩家模型的 `inventory` 字段引用，没有找到用它们校验运行时数据的调用。运行时数据的实际校验由 ItemRuntimeState 和 DeathDropComponent 完成，形状是数组形式的运行时状态，与 `INVENTORY_SCHEMA` 的 `stacks` 结构不同。

工程文件：

- 内容库 `example/sanguo_zhangjiao/project/library.json` 的 `items` 数组。通用字段有 `id`、`name`、`description`、`type`、`imageId`（与 `assetId` 相同）、`maxStack`、`sprite`（`width`、`height`）、`rarity`、`capabilities`。类型专属字段直接写在定义上：消耗品的 `usable`、`effect`（`type`、`value`）、`subType`；装备的 `subType`、`stats`、`skeletonPart`；货币的 `ledgerLabel`；场景静物的 `worldProp`。`equipment` 与 `shops` 两个数组目前为空。
- 工程配置 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L911-L921) 的 `downedDrop` 键：`minItems`、`maxItems`、`lossRatio`、`includeCurrency`、`plotExempt`、`ownerExpiryDays`、`spreadRadius`、`npcMaxCarried`、`npcPickupRadius`。

### 运行时状态

背包组件的 `slots` 是定长数组，每格是一个槽位堆叠对象 `{ item, quantity, maxStack }`。`item` 是定义字段的拷贝；实例物品的 `item` 另带 `instanceId`，四个可变字段直接展开在 `item` 上。`maxStack` 取自定义，带 `instanceId` 的物品按 1 处理。`type` 为 `material` 或 `resource` 的物品总量受 `resourceCapacity` 效果值约束，基础值 120，没有注入效果解析器时不限。

存档结构以示例游戏的实现为准：

| 存档位置 | 结构 | 写入位置 |
|---|---|---|
| `player.inventory` | 数组，元素是堆叠状态 `{definitionId, quantity}` 或实例状态 `{definitionId, instanceId, mutable}`；只记录非空的格子，不保留格位 | [L711-L715](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L711-L715) |
| `player.ledger`、`player.generals` | `ledger` 是对象，物品 id 到数量；`generals` 是数组，每个将领一条，含 `entityId`、`inventory`、`ledger`、`equipment` | [L717](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L717)、[L727-L743](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L727-L743) |
| `containerInventories` | `{schemaVersion: 1, entries: [{id, items, operationSequence}]}`；`items` 的元素是 `{item, quantity}`，`item` 是含定义字段的完整对象 | [serialize](file:///d:/yijian18-engine/src/core/scene/SceneContainerInventoryRegistry.js#L64-L73) |
| `deathDrops` | 数组，元素为 `{id, position, state}`；`state` 含 `schemaVersion`（2）、`deathId`、`stacks`，每个堆叠是 `{id, definitionId, quantity}` 或 `{id, definitionId, instanceId, mutable}` | [capture](file:///d:/yijian18-engine/src/core/scene/SceneDeathDropRuntime.js#L19-L27) |
| 放置物状态 | 每个物品放置点一条 `{kind: 'item', removed, quantity, placementSignature}` | [L56-L63](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L56-L63) |
| `firedPickups` | 已消费的拾取事件标识数组，用来防止重复触发 | [L98](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L98) |

背包读档时调用 `loadItems` 重新放入，格位可能与存档时不同。`containerInventories`、`deathDrops`、`firedPickups` 在场景段中；使用流式加载时，`deathDrops` 改由 game.story 的 SanguoWorldRuntimeCoordinator 随区块状态采集与恢复。地面掉落物与倒地掉落不单独入档。

### 创作文档

- 物品在内容库编辑器的物品类别下编辑，保存到 `library.items`。编辑器统一管理的字段是 `id`、`name`、`type`、`imageId`、`assetId`；`id` 必须匹配 `STABLE_ID_PATTERN`；类型标签表 `ITEM_TYPE_LABELS` 列出十种类型，其它取值显示为自定义类型。见 [LibraryEditor](file:///d:/yijian18-engine/editor/LibraryEditor.js#L209-L222)。
- 能力声明在保存前由内容校验器校验（[L460-L464](file:///d:/yijian18-engine/src/core/validation/CandidateRuleValidator.js#L460-L464)），加载工程时由 DefinitionRepository 再校验一次（[L411-L439](file:///d:/yijian18-engine/src/core/DefinitionRepository.js#L411-L439)）。
- 没有在编辑器代码中找到 `downedDrop` 的专属编辑界面，这些参数直接写在工程文件里。

## 7. 扩展点

新增一个物品：

1. 在 `example/sanguo_zhangjiao/project/library.json` 的 `items` 数组里加一条定义，可以直接使用内容库编辑器。通用字段写 `id`（稳定 ID）、`name`、`type`；需要在地面或背包里显示时填 `imageId`，并在资源清单登记同 ID 的图片。
2. 按用途补字段。可使用：`usable` 与 `effect`，目前 `item.use` 只实现 `heal` 和 `restore_mana` 两种效果。可装备：`type` 为 `equipment`，加 `subType`、`stats`，外观写 `skeletonPart`，槽位由装备上下文的 `SceneEquipmentFlow.resolveSlot` 判定。采集工具：在 `capabilities` 里声明 `tool` 能力，参数是 `toolType` 和 `gatherSpeed`。
3. 让它出现在游戏里。放在场景里：添加 `kind` 为 `item` 的放置物，定义带 `worldProp: true` 时生成不可拾取的静物，否则生成放置物拾取物。作为掉落：在敌人定义的 `lootTable` 里写 `{ itemId, chance, minQuantity, maxQuantity }`。作为奖励：在 `state.transaction` 定义的背包规格里引用。
4. 校验位置：能力声明的参数、依赖与互斥在保存前和加载时各校验一次；生成地面实体时 ItemRuntimeFactory 检查定义是否存在；读档放入背包时遇到不存在的定义会抛错。存档结构不需要改动，因为背包只保存定义 id、数量和实例信息。

其它扩展入口：

| 要新增的内容 | 修改位置 | 生效方式 |
|---|---|---|
| 一种物品能力 | 在 [createStandardCapabilityStrategyRegistry](file:///d:/yijian18-engine/src/systems/items/CapabilityStrategyRegistry.js#L170-L227) 追加一个 `register` 调用，并把 id 加进 `ITEM_CAPABILITY_IDS` | 物品工厂、DefinitionRepository 与内容校验器都用这个函数创建各自的注册表 |
| 一种背包事务操作 | 在 InventoryTransactionService 增加预检方法和提交分支，并在 `commit` 与 `_fingerprint` 中登记 | 由 ItemLifecycleService 的准备函数调用 |
| 一种物品命令 | 在 ItemLifecycleService 增加准备函数，登记到 `_prepare` 的分派表，并把命令类型加进 `ITEM_LIFECYCLE_COMMANDS` | 装配器遍历该常量登记命令处理器 |
| 一个持久容器 | 创建 InventoryComponent 后调用容器登记表的 `register(id, inventory)`，id 用稳定的字符串 | 命令里用这个 id 作为 `inventoryId` 即可转移；不写存档的容器用 `registerVolatile` |
| 一种地面上的物品实体 | 在 ItemRuntimeFactory 增加创建方法 | 生成后调用实体仓库的 `add` 与 `addEquipmentItem` |
| 一种界面上的物品操作 | BackpackPanel 经 `_forwardIntent` 发出意图，由场景的 `submitItemIntent` 提交 | 意图类型必须对应一个已登记的命令处理器 |

## 8. 不变式与红线

- 定义与运行时状态分离。地面上的物品组件只保存定义引用、实例 id、数量和最小可变状态，定义每次经解析函数取得；ItemRuntimeState 不保留定义、表现和资源路径。ItemRuntimeFactory 是由定义和运行时状态生成物品实体的唯一正式工厂。
- `assetId` 与 `imageId` 必须是同一个稳定 ID，否则物品工厂抛错。物品进入背包、地面和存档的整个链路都要带上这个 ID。
- 实例物品的数量恒为 1，不与任何物品堆叠；同一批运行时状态或同一个背包里 `instanceId` 不能重复。背包事务只使用背包组件的公开方法，提交结果必须等于预检结果，否则恢复快照并返回 `commitMismatch`；资源类物品的预检与提交都受资源容量约束。
- 回滚有两种快照。整体快照经 `loadItems` 恢复，物品会被重新堆叠，格位可能变化，`item.drop`、`item.use` 等命令的回滚属于这一种；格位级操作用 `exportSlots` 与 `restoreSlots` 原位恢复，见 [L37-L45](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js#L37-L45) 与 [L191-L197](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js#L191-L197)。
- 事务号幂等的记录只存在于 InventoryTransactionService 实例的内存中，没有序列化方法。外层命令回滚后必须调用 `forgetOperation` 释放事务号，否则重试时同一事务号会被判为已执行，背包改动被跳过。
- 物品命令的 `finalize` 延后到权威校验、事件发布和账本封账之后执行，因为装备反馈可能同步触发剧情逻辑。
- 拾取只由 ItemLifecycleService 结算。PickupSystem 只检测候选并转发意图，不修改库存、世界实体和表现。
- 尸体的衰减由帧管线的 `afterScene` 阶段驱动，禁止为尸体单独创建计时器；`update` 按索引遍历实体数组、原地递减，不在遍历中执行下架。
- 能力声明与类型字段取并集。使用、装备、丢弃的判定同时看 `capabilities` 声明和旧字段（`type`、`usable`、`questBound`、`vehicle`），声明了部分能力不会屏蔽类型自带的行为。
- 不要在新代码中使用未接入的模块。LootSystem 内置史莱姆、哥布林、骷髅三张掉落表，掷骰用 `Math.random`，见 [initLootTables](file:///d:/yijian18-engine/src/systems/LootSystem.js#L172-L196)；ShopSystem 自带一份货币表 `playerCurrencies`，与示例游戏角色属性里的 `stats.gold` 不是同一份数据；ItemData 内置的物品模板与内容库是两套物品来源。

## 9. 相关规格与规则文档

- [general-gear-backpack/spec.md](file:///d:/yijian18-engine/.trae/specs/general-gear-backpack/spec.md)：第 1 节是物品操作的总规则；第 3.2 节定义扣减源背包 `inventoryId`；第 6.2 节定义卸下与阵亡时的物品去向；第 7 节定义拖拽互传的语义，对应 `item.moveToSlot` 与 `item.unequip` 的 `toInventoryId`、`toSlotIndex`。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第一章的采集树标明背包位于存档的 `player` 段、容器位于场景段；第零章的硬规则约束采集函数必须纯。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 2 节定义物品的 `glow` 属性；第 7 节说明地面掉落物不消耗 `glow`。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 17 节的「钱包口径 + 货币拾取直入」与「E 键归属终态」两行，对应货币拾取直接写入 `stats.gold`，以及拾取输入与交互绑定的让位规则。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「美术资源」一节要求稳定 ID 贯穿拾取、奖励、装备和存档的整条链路。

<!-- AUTO-INVENTORY:START -->
### 模块清单（27 个，11,083 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [TeamBagFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/TeamBagFlow.js) | 151 | TeamBagFlow | update, protagonistBody, bag, syncHolders, absorbLegacyInventory, mergeLegacyState, syncCapacity | 队伍背包（2026-12-12 用户裁定「全队共用一个背包，角色只有装备栏」，参考骑砍） |
| [SceneContainerInventoryRegistry.js](file:///d:/yijian18-engine/src/core/scene/SceneContainerInventoryRegistry.js) | 122 | SceneContainerInventoryRegistry | register, registerVolatile, resolve, nextOperationId, serialize, validateSerialized, restore | 注册场景中具备独立库存的固定容器，并提供稳定的存档与操作序号 |
| [SceneCorpseRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js) | 211 | SceneCorpseRuntime | retain, startDecay, update, capture, dispose | 将死亡敌对实体原地转换为非战斗尸体，并维护可保存的尸体衰减状态 |
| [SceneDeathDropRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneDeathDropRuntime.js) | 165 | SceneDeathDropRuntime | capture, validate, restore | DeathDrop 的场景列表捕获、纯校验和 draft-first 原子替换恢复 |
| [SceneInventoryFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneInventoryFlow.js) | 117 | SceneInventoryFlow | unequip, itemUsed, itemGained, confirmGainedPopup | 背包、装备与获得物品反馈的显式依赖流程 |
| [SceneItemGainedFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneItemGainedFlow.js) | 183 | SceneItemGainedFlow | onItemGained, showNext, cancel, dispose, computeEquipComparison, handlePrimary | SceneItemGainedFlow - 拾取/奖励后的物品提示与 FIFO 决策流 |
| [SceneWorldItemEventPresenter.js](file:///d:/yijian18-engine/src/core/scene/SceneWorldItemEventPresenter.js) | 125 | SceneWorldItemEventPresenter | present, update, getRenderOffset, dispose | 星形粒子闪光（与物品掉落/死亡掉落表现一致） |
| [ItemData.js](file:///d:/yijian18-engine/src/data/ItemData.js) | 392 | ItemData | initItemTemplates, getItemTemplate, getAllItemTemplates, getItemsByType, getItemsByRarity, createItem, useItemEffect | 物品数据定义和管理 |
| [DeathDropComponent.js](file:///d:/yijian18-engine/src/ecs/components/DeathDropComponent.js) | 120 | DeathDropComponent<Component> | take, isEmpty, validateSerialized, deserialize, serialize, destroy | DeathDrop ECS 投影；只保存 definition/instance 引用、quantity 与最小 mutable state |
| [InventoryComponent.js](file:///d:/yijian18-engine/src/ecs/components/InventoryComponent.js) | 643 | ItemStack, InventoryComponent<Component> | canStack, addToStack, removeFromStack, isEmpty, isFull, setDefinitionResolver, ensureSlotCapacity, setCapacitySlots … | 背包组件 - 管理实体的物品存储 |
| [ItemProjectionComponent.js](file:///d:/yijian18-engine/src/ecs/components/ItemProjectionComponent.js) | 47 | ItemProjectionComponent<Component> | serialize | 可从 ItemDefinition + ItemRuntimeState 重建的 ECS 高频投影，不拥有定义或业务事务 |
| [ItemSpriteRenderer.js](file:///d:/yijian18-engine/src/rendering/ItemSpriteRenderer.js) | 394 | ItemSpriteRenderer | draw, drawCopperCoin, drawLeftoverFood, drawRaggedClothes, drawWoodenSword, drawWoodenBow, drawWoodenArrow, drawPotion | ItemSpriteRenderer - 世界地面物品的手绘精灵（框架级，纯绘制无状态） |
| [DownedDropService.js](file:///d:/yijian18-engine/src/systems/DownedDropService.js) | 327 | DownedDropService | dropAll, recover, expire | DownedDropService - 玩家倒地掉落（M3 3D） |
| [InventoryTransactionService.js](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js) | 627 | InventoryTransactionService | configureEffects, previewAdd, previewRemove, previewTransfer, maxStackOf, previewAddToSlot, previewMoveToSlot, previewBatchAdd … | 对 InventoryComponent 提供预检、原子提交与 operationId 幂等 |
| [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js) | 1217 | ItemLifecycleService | execute, seedProjection | pickup/use/drop/equip/unequip/transfer/death-drop 的唯一普通 command handler |
| [CapabilityStrategyRegistry.js](file:///d:/yijian18-engine/src/systems/items/CapabilityStrategyRegistry.js) | 227 | CapabilityStrategyRegistry | register, seal, get, has, entries, find, validateDefinition, project |  |
| [ItemRuntimeFactory.js](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeFactory.js) | 173 | ItemRuntimeFactory | resolveDefinition, validateRuntimeState, validateRuntimeStates, projectPresentation, createGroundDropProjection, validateDeathDropProjection, createDeathDropProjection | Definition + minimal runtime state 到 ECS/表现的唯一正式物品 Factory |
| [ItemRuntimeState.js](file:///d:/yijian18-engine/src/systems/items/ItemRuntimeState.js) | 138 |  |  | 将 legacy item/stack 或 canonical state 收口为最小运行态，不保留定义、表现和资源路径 |
| [LootSystem.js](file:///d:/yijian18-engine/src/systems/LootSystem.js) | 477 | LootTableEntry, LootTable, GroundItem, LootSystem | shouldDrop, getDropQuantity, addEntry, generateLoot, isExpired, canBePickedUp, isInRange, initLootTables … | 掉落系统 - 管理物品掉落和拾取 |
| [PickupSystem.js](file:///d:/yijian18-engine/src/systems/PickupSystem.js) | 171 | PickupSystem | init, onPickup, update, triggerPickup, requestPickup, getFocusCandidate, checkWeaponPickup | PickupSystem 只负责候选检测与 item.pickup intent 转发 |
| [LootResolver.js](file:///d:/yijian18-engine/src/systems/resolvers/LootResolver.js) | 64 |  | roll, resolveKillReward | 掉落结算纯函数（§13 约定4/5/6）—— 掉落判定集中、数据化、可复现 |
| [ShopSystem.js](file:///d:/yijian18-engine/src/systems/ShopSystem.js) | 611 | ShopItem, Shop, ShopSystem | getActualPrice, canPurchase, purchase, restock, resetPurchaseCount, addItem, removeItem, getItem … | 商店系统 - 管理商店、商品和交易 |
| [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | 1558 | BackpackPanel<UIElement> | scrollbarDragging, hasPendingDragPress, setEntity, setPlayer, updatePlayer, updateInventory, refreshAfterItemChange, selectCompanion … | 单一背包面板 |
| [InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js) | 1832 | InventoryPanel<UIElement> | setEntity, applyPanelLayout, setInputManager, cancelLongPress, getDropAreaRect, getSlotRect, getTotalRows, getMaxScrollRow … | 背包UI组件 - 显示和管理物品 |
| [ItemGainedPopup.js](file:///d:/yijian18-engine/src/ui/ItemGainedPopup.js) | 439 | ItemGainedPopup<UIElement> | show, hide, update, moveSelection, activateSelected, handleInput, render, handleMouseClick | 拾取 / 获得「食物·装备」时弹出的小窗口 |
| [PickupPrompt.js](file:///d:/yijian18-engine/src/ui/PickupPrompt.js) | 288 | PickupPrompt<UIElement> | show, hide, update, render, renderItemInfo, renderKeyHints, getItemRarityColor, nextItem … | 物品拾取提示UI组件 |
| [ShopPanel.js](file:///d:/yijian18-engine/src/ui/ShopPanel.js) | 264 | ShopPanel | init, createContainer, bindEvents, openShop, show, hide, toggle, refresh … | 商店面板UI组件 |

### 代码依赖（按 import 计数）

- 上游：「UI 框架」(7)、「ECS 内核」(5)、「输入与平台适配」(5)、「装备与强化」(4)、「引擎内核与注册表」(3)、「角色、NPC 与实体生命周期」(2)、「采集与生产锻造」(1)、「编辑器基础设施」(1)、「渲染」(1)
- 下游：「三国张角剧情场景流程」(17)、「场景运行时」(10)、「UI 框架」(4)、「引擎内核与注册表」(3)、「ECS 内核」(2)、「表现配置、特效与音频」(1)、「编辑器基础设施」(1)、「军需、运输与遭遇」(1)、「渲染」(1)、「建设与城镇治理」(1)

### 事件字面量（启发式提取）

- 发布：`itemPurchased`、`itemSold`、`shopRefreshed`
- 监听：`itemPurchased`、`itemSold`

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `inventoryStack`（INVENTORY_STACK_SCHEMA） | `itemId*`(string)、`quantity*`(integer)、`maxStack*`(integer)、`instanceIds`(array) |
| `inventory`（INVENTORY_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`capacity*`(integer)、`stacks*`(array) |

### 内容数据
- 工程字段：downedDrop（object{9}）
- 数据文件：data/ItemData.json（comment: string, version: string, items: object{23}, shopInventories: object{6}, dropTables: object{5}）
- 内容库 `items`（88 条）：木材(resource.wood)、草药(resource.herb)、马具(item.horse.harness)、粮食(resource.food)、草料(resource.forage)、运输车(vehicle.supplyCart)、储物箱(prop.storage_chest)、铁料(resource.iron)、荒野酸果(resource.wild_berry)、符水(consumable.fushui)、红瓶·伤药(consumable.red_potion)、怒气药剂(consumable.blue_potion)、苹果(resource.apple)、旧剥皮刀(tool.skinning_knife)、生狼肉(resource.raw_wolf_meat)、生兔肉(resource.raw_rabbit_meat)、狼皮(resource.wolf_hide)、狼皮背心(equipment.s01.wolf_hide_vest)、狼皮护腕(equipment.s01.wolf_hide_bracers)、狼皮裙(equipment.s01.wolf_hide_skirt)、狼皮靴(equipment.s01.wolf_hide_boots)、烤狼肉(food.roasted_wolf_meat)、烤兔肉(food.roasted_rabbit_meat)、保存好的火种(story.s01.firestarter)、烤肉架(story.s01.cooking_rack)、制皮木支架(story.s01.tanning_rack)、熄灭的火堆(story.s01.campfire)、蜡烛(prop.candle)、火把(prop.torch)、火堆(prop.campfire)、熄灭的火堆(prop.campfire.unlit)、萤火虫(prop.firefly)、小庇护所(story.s01.small_shelter)、断臂饥民的半块饼(story.s09.bread)、黄巾军帐(story.s02.camp_tent)、军营营帐(construction.camp.barracks_tent)、采矿点(prop.s02.camp_mine)、施粥大锅(story.s02.porridge_cauldron)、稻草铺(story.s02.straw_bed)、破草棚(story.s02.broken_hut)、满载粮车(story.s02.grain_cart)、发放长桌(story.s02.porridge_table)、招兵旗(story.s02.recruit_banner)、破损帐布(salvage.torn_cloth)、破损军需器具(salvage.broken_utensil)、破旧斧头(tool.worn_axe)、矿坑封路塌方(story.s05.mine_collapse)、破旧铁镐(tool.worn_pickaxe)、开裂的旧铲(tool.worn_shovel)、营建铁铲(tool.shovel)、已建营地火堆(construction.s10.campfire)、已建拒马(construction.s10.barricade)、已建简易壁垒(construction.s10.simple_wall)、已建箭楼(construction.s10.arrow_tower)、黄巾铁剑(iron_sword)、狼牙(weapon.wolf_fang)、黄巾皮甲(leather_armor)、桃木杖(weapon.peachwood_staff)、太平道袍(equipment.s02.taiping_robe)、黄天道冠(equipment.s02.taiping_crown)、道缚裤(equipment.s02.dao_legwraps)、云履(equipment.s02.cloud_shoes)、太平符囊(equipment.s02.taiping_pouch)、北军环首刀(weapon.s03.han_ring_blade)、火燎皮甲(equipment.s04.fire_hardened_armor)、官制铁铠(equipment.s05.prefect_iron_armor)、西华护身符(equipment.s07.xihua_talisman)、追风长枪(weapon.s07.pursuit_spear)、大贤良师的符杖(weapon.s10.talisman_staff)、陷阵铁铠(equipment.s11.breakthrough_armor)、《太平经》残卷(equipment.s12.taiping_scripture)、孙夏的将盾(equipment.s13.sunxia_shield)、木盾(wooden_shield)、短弓(short_bow)、生皮(raw_hide)、皮革(leather)、铁锭(iron_ingot)、铁箭头(iron_arrowhead)、铁箭(iron_arrow)、木弓(camp_bow)、轻便皮背心(leather_vest)、木箭(wooden_arrow)、木盾(equipment.workshop.wooden_shield)、铜钱(currency.copper)、符杖(strategist_talisman_staff)、军师道袍(strategist_robe)、护身符(strategist_talisman)、铜钱剑(item.s02.coin_sword)
- 内容库 `shops`（0 条）：空
<!-- AUTO-INVENTORY:END -->
