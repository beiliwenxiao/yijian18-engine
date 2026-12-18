# 装备与强化（equipment）

> 层：游戏玩法层｜装备槽位与穿戴规则、装备属性加成、装备耐久与修理；强化规则已有代码但尚未接入场景

## 1. 领域定义

本上下文回答四个问题：实体身上有哪些装备槽，一件物品能放进哪个槽；穿上或脱下装备后角色属性如何变化；装备耐久如何随战斗消耗、如何修复；装备内容如何提供给骨骼显示。强化（EnhancementSystem）的规则已经写成代码，但目前没有场景、命令或界面调用它，见第 4 节。

**负责**

- 装备槽位模型与槽位校验：[EquipmentComponent.js](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L50-L70)。
- 穿戴、脱下的执行与属性加成重算：[EquipmentSystem.js](file:///d:/yijian18-engine/src/systems/EquipmentSystem.js#L107-L194)。
- 物品到槽位的解析、属性差值计算与变化文案：[SceneEquipmentFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js#L26-L114)。
- 装备耐久扣减，由战斗系统在出手与受击时调用：[consumeDurability](file:///d:/yijian18-engine/src/systems/EquipmentSystem.js#L289-L316)。
- 装备修理与工具修理两个命令处理器：EquipmentRepairService、ToolRepairService。
- 强化规则库 EnhancementSystem，以及装备栏、强化两个面板类 EquipmentPanel、EnhancementPanel。这三个类目前都没有被场景使用。

**不负责**

- 物品定义、物品实例、背包，以及物品的拾取、使用、丢弃，归「物品、背包与掉落」。装备和工具的定义就是内容库里的普通物品条目；穿脱命令的处理器 ItemLifecycleService 也位于该上下文，但它对装备槽和属性的实际修改全部经由本上下文的 EquipmentSystem。
- 命令网关、状态版本提交、检查点与回滚框架，归「命令、事务与事件总线」。
- 属性组件，以及职业、成长等来源的加成，归「角色、NPC 与实体生命周期」。本上下文只把装备加成以差量形式写入属性组件。
- 装备在骨骼上的绘制，归「动画与骨骼」。本上下文只提供物品上的 `skeletonPart` 绑定数据和各装备槽的当前内容。
- 采集时查找工具与扣减工具耐久，归「采集与生产锻造」。
- 显示装备的界面。示例游戏的装备栏是 PlayerInfoPanel，归「UI 框架」。

**上游与下游**

- 上游：ECS 内核（组件基类）、UI 框架（面板基类与物品图标绘制）、引擎内核（日志，以及可注入的随机数实例）。
- 下游：场景运行时（创建并登记 EquipmentSystem，登记修理命令）、物品（穿脱命令与物品获得弹窗使用槽位解析与属性差值）、动画（状态映射器读取装备槽）、采集（按工具类型查找生活装备槽）、游戏剧情场景（场景基类注入装备流程并读写装备存档）。战斗系统不 import 本上下文，由场景运行时把 EquipmentSystem 实例注入给它。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 装备槽（slot） | `EquipmentComponent.slots` 的键，共 19 个，其中 15 个是战斗与外观槽，4 个是生活装备槽 | [EquipmentComponent.js](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L50-L70) | 运行时对象；存档 `player.equipment` |
| 生活装备槽（LIFE_SKILL_SLOTS） | 剥皮、伐木、采矿、钓鱼四个槽，只收工具，槽内装备不计入属性加成 | [EquipmentComponent.js](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L26-L35) | 运行时对象 |
| 槽位解析（resolveSlot） | 由物品的 `subType` 得到目标槽。工具按 `toolType` 对应到生活装备槽，未映射的工具类型不可装备 | [SceneEquipmentFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js#L26-L67) | 定义字段 `subType`、`toolType` |
| 装备加成（bonusStats） | 各槽装备 `stats` 的合计，已乘损坏折损系数；生活装备槽不计入 | [recalculateBonusStats](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L203-L277) | 运行时对象 |
| 装备耐久 | 四个定义字段 `durabilityMax`、`durabilityPerUse`、`durabilityPerHit`、`brokenMultiplier`。出手扣 `durabilityPerUse`，受击扣 `durabilityPerHit`；归零后加成折损，装备不会消失 | [_equipmentStatMultiplier](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L233-L242) | 定义字段与实例字段 `durability` |
| 工具状态 | 工具的 `durability`、`maxDurability`、`repairCosts`。采集每次结算扣 1，归零后不可再用；对应规范模型 `checkpointTool` | [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L387-L396) | 实例可变字段 `durability`；规范模型 TOOL_STATE_SCHEMA |
| 装备修理与工具修理 | 两种修理都一次修满背包中的一件物品。装备修理按耐久配置识别物品，材料取 `repairCosts`，缺省按耐久缺口折算铁与铜钱，可带工位校验；工具修理要求物品有 `toolType` 与 `repairCosts`，不校验工位 | [EquipmentRepairService.js](file:///d:/yijian18-engine/src/systems/EquipmentRepairService.js#L49-L75)、[ToolRepairService.js](file:///d:/yijian18-engine/src/systems/ToolRepairService.js#L49-L125) | 运行时对象 |
| 强化（enhancement） | 把装备的强化等级提高 1 级并放大其 `stats`，有成功、失败、损坏三种结果；未接入场景 | [EnhancementSystem.js](file:///d:/yijian18-engine/src/systems/EnhancementSystem.js#L202-L277) | 无 |
| 部件绑定（skeletonPart） | 物品定义上的视觉块：部件图 `assetId` 或 `partId`、绘制宽高、方向形态 `directionOffsets`、显式骨架槽位 `slots`、武器标识 `weaponKey` | [resolveItemVisual](file:///d:/yijian18-engine/src/animation/SkeletonPartResolver.js#L102-L124) | 定义字段 `skeletonPart` |
| 武器标识（weaponKey） | 决定武器在骨骼上用哪个槽、收纳在哪里；取值优先级为 `skeletonPart.weaponKey`、`weaponKey`、`toolType` | [weaponKeyOf](file:///d:/yijian18-engine/src/animation/SkeletonPartResolver.js#L22-L24) | 定义字段 |
| 防具槽位 | 骨架资产中预建的槽位，ID 为 `armorTorso`、`armorSkirt`、`armorBootL`、`armorBootR`、`helmet`。它是骨骼上的槽位，不是装备槽 | [ARMOR_KIND_SLOT_IDS](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L116-L121) | 骨骼资产 JSON |
| 装备运行时状态 | 每个非空槽导出为定义 ID、实例 ID 与可变字段（`durability`、`binding`、`charges`、`container`） | [exportRuntimeState](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L351-L367) | 存档 `player.equipment` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 实体的装备 | EquipmentComponent | 每个槽最多一件物品；槽名必须是 `slots` 的自有键；放入物品的 `subType` 必须在该槽的允许列表内，生活装备槽还要求工具类型与槽对应；装备加成始终等于当前槽内装备的 `stats` 之和并已应用损坏折损 | [equip](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L100-L126)、[isValidEquipmentForSlot](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L171-L198) |
| 属性中的装备部分 | 属性组件（归角色上下文） | 装备只以差量方式改写属性：当前值减旧加成加新加成；生命与法力始终在 0 与最大值之间 | [updateEntityStats](file:///d:/yijian18-engine/src/systems/EquipmentSystem.js#L145-L194) |
| 修理事务 | EquipmentRepairService 或 ToolRepairService | 扣材料、回填耐久、写检查点、提交状态版本四步中任何一步失败，都恢复背包快照并遗忘本次事务号；一次修满 | [execute](file:///d:/yijian18-engine/src/systems/EquipmentRepairService.js#L77-L161) |
| 强化判定 | EnhancementSystem | 强化上限为 15 级；成功率上限为 1；损坏只在 7 级及以后出现、上限为 0.5，带保护符时为 0；费用不足或材料不合法时不进行随机判定 | [enhanceEquipment](file:///d:/yijian18-engine/src/systems/EnhancementSystem.js#L202-L277) |

装备如何显示在骨骼上。实现位于动画上下文的状态映射器，本上下文只提供数据，联动规则如下：

- 武器与工具：按 `weaponKey` 识别骨架中 ID 含 `weapon-{key}` 的槽位（[parseWeaponSlot](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L58-L67)）。收纳来源包括已装备的主手、副手、生活装备槽中的物品，以及背包中的武器与盾（[resolveWeaponInventory](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L215-L237)）。手持优先级为采集中的工具、战斗中的主手武器或自动上手的背包武器、不手持（[PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L327-L333)）；不手持且拥有该武器时，按 [WEAPON_CARRY](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L74-L83) 腰挂或背挂。背包中未装备的工具不显示。
- 防具：映射器只读取装备槽 `armor`、`pants`、`boots`、`helmet`、`accessory` 五个槽（[ARMOR_EQUIP_KINDS](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L108-L114)）。目标骨架槽位优先取物品 `skeletonPart.slots` 的显式声明，否则取内置对照表；饰品槽没有默认对照，必须显式声明。骨架没有对应槽位或物品没有部件绑定时，该槽位保持隐藏。
- 写入时机：五个槽的物品标识拼成装备签名，签名变化时才写覆盖层；上一轮写过、这一轮不再覆盖的槽位补写隐藏（[PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L339-L351)）。

## 4. 领域事件与命令

### 发布的领域事件

事件由命令处理器随结果返回，提交之后才分发。强化系统没有对应的命令与事件。

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `item.equipped`、`item.unequipped` | `messages`（文案数组）与 `info`（`slot`、`item`、`oldItem`、`action`） | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L722-L727)、[卸下分支](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L796-L801) |
| `item.equip.committed`、`item.unequip.committed` | 命令类型加 `.committed`；载荷为动作、槽位、物品 ID 与背包投影 | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L164-L168) |
| `item.repair.committed` | 动作、物品 ID、定义 ID、实例 ID、名称、修复前后耐久、最大耐久、消耗的材料；两个修理服务都发布 | [EquipmentRepairService.js](file:///d:/yijian18-engine/src/systems/EquipmentRepairService.js#L156-L160)、[ToolRepairService.js](file:///d:/yijian18-engine/src/systems/ToolRepairService.js#L120-L124) |
| `item.repaired` | 与上一行相同，另带背包投影；仅工具修理发布 | [ToolRepairService.js](file:///d:/yijian18-engine/src/systems/ToolRepairService.js#L123) |
| `item.durability.repaired` | 与 `item.repair.committed` 相同；仅装备修理发布 | [EquipmentRepairService.js](file:///d:/yijian18-engine/src/systems/EquipmentRepairService.js#L159) |

### 消费的领域事件

本上下文的模块不按事件名订阅任何事件。上面的事件里，只有 `item.repaired` 找到了消费者：示例游戏的状态流收到后显示通知（[SanguoSceneStateFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L200-L207)）。装备变化还会经场景回调 `onEquipmentChanged` 交给示例游戏，由它向触发系统发送 `equipItem` 与 `unequipItem`（[SanguoSceneStateFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L312-L328)）；这两条是触发器事件，发布者是游戏剧情上下文。

### 对外命令与入口方法

| 命令 | 载荷 | 处理方 | 主要拒绝码 |
|---|---|---|---|
| `item.equip` | `itemId`、`instanceId`，可选 `slot`、`targetId`、`inventoryId` | 物品上下文的装备处理器（[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L658-L737)），它调用 `EquipmentSystem.equipItem` | `itemNotEquippable`、`invalidEquipmentSlot`、`inventoryFull` |
| `item.unequip` | `slot`，可选 `targetId`、`inventoryId` | 物品上下文的卸下处理器（[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L739-L811)），它调用 `EquipmentSystem.unequipItem` | `equipmentSlotEmpty`、`inventoryFull` |
| `item.repair` | `itemId`、`instanceId`，可选 `stationId`、`checkpointId`、`kind` | `kind` 为 `equipment` 时走 EquipmentRepairService，否则走 ToolRepairService（[分流器](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L636-L644)） | `itemNotRepairable`、`repairNotNeeded`、`repairCostsMissing`、`insufficientRepairMaterials` |

界面意图经 `submitItemIntent` 提交给命令网关（[BaseGameSceneBehaviors.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L139-L153)）。不经命令网关、直接修改组件的状态写入有三处：

1. 装备耐久：战斗系统在攻击结算后调用 `consumeDurability(攻击者, 'use')`，在目标受到伤害后调用 `consumeDurability(目标, 'hit')`（[CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L1155-L1156)、[受击处](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L1597-L1598)）。该方法直接改写槽内装备的 `durability` 并重算属性。
2. 读档：`loadEquipment` 直接写入各槽（[EquipmentComponent.js](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L334-L349)）。
3. 兼容路径：[SceneEquipmentFlow.equip](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js#L126-L172) 与 `unequip` 不经命令直接穿脱。示例游戏的物品流程都改为提交 `item.equip`、`item.unequip` 命令，没有找到运行代码调用这两个方法。

`SceneEquipmentFlow.resolveSlot`、`computeComparison`、`statChangeText` 是静态工具函数，供命令处理器与物品获得弹窗使用。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| ecs | 上游 / 下游 | EquipmentComponent 继承组件基类；实体工厂创建玩家时挂上装备组件（[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L295-L298)）。新增一类可穿装备的实体要修改实体工厂 |
| items | 上游 / 下游 | 双向依赖。装备和工具的定义是内容库里的物品条目；本上下文读取背包组件并使用背包事务服务完成穿脱与修理扣料。物品上下文的穿脱命令处理器 import 本上下文的 SceneEquipmentFlow 与 EquipmentSystem |
| command.transaction | 事务通道 | 穿脱与修理都经命令网关提交；处理器登记在权威端口上，依次扣料、写检查点、提交状态版本，事件在提交后分发 |
| scene.runtime | 宿主 | 装配器创建 EquipmentSystem 并以 `gameplay.equipment` 登记（[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L314-L316)、[登记处](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L760)），把实例注入战斗系统与物品服务，登记修理命令。帧管线每帧调用 `equipmentSystem.update`（[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L510-L511)），该方法目前不做事 |
| animation | 上游 / 下游 | 本上下文是供给方。状态映射器 import 生活装备槽常量，读取主手、副手、生活装备槽、五个防具槽和背包中的武器，按物品的 `skeletonPart` 写槽位覆盖（[PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L215-L237)） |
| combat | 上游 / 下游 | 战斗系统是供给方。它在出手与受击两处调用耐久扣减；双方没有 import 依赖，靠装配器注入的实例关联 |
| production | 上游 / 下游 | 采集系统 import 工具类型到生活装备槽的映射表，按生活装备槽、主手、背包的顺序查找工具（[GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L367-L385)），并在结算时扣减工具耐久 |
| character | 上游 / 下游 | 装备加成以差量写入角色的属性组件；穿脱命令的 `targetId` 可以指向其它带装备组件的实体 |
| ui.framework | 上游 / 下游 | 双向依赖。PlayerInfoPanel、BackpackPanel、InventoryPanel 读取装备槽并发送意图；本上下文的面板类继承 UIElement |
| save | 上游 / 下游 | 存档的 `player.equipment` 段直接保存 `exportRuntimeState` 的结果，读档时交给 `loadEquipment`；装备条目与背包条目一起经过物品运行时状态校验 |
| editor.library | 创作 | 装备定义在内容库的物品数组中创作；顶层的 `equipment` 数组目前为空 |
| game.story | 领域事件 | 示例游戏消费 `item.repaired`，并把装备变化回调转成触发器事件 `equipItem`、`unequipItem` |

## 6. 数据契约

- 定义：
  - 装备没有专属的规范模型。装备与工具的定义是 `example/sanguo_zhangjiao/project/library.json` 的 `items[]` 数组中 `type` 为 `equipment` 或 `tool` 的条目；顶层 `equipment` 数组存在但为空（[library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L1866)）。条目的关键字段如下。
    - `id`、`name`、`type`、`subType`、`rarity`、`maxStack`、`imageId`、`sprite`。
    - `stats`：只有 `attack`、`defense`、`maxHp`、`maxMp`、`speed`、`elementAttack`、`elementDefense` 进入装备加成，其它键被忽略。
    - `weaponKey`、`toolType`，以及视觉块 `skeletonPart`（`assetId` 或 `partId`、`width`、`height`、`directionOffsets`、`slots`、`bone`、`offset`、`slotId`）。
    - 工具字段：`capabilities`（`tool` 与 `durable` 两类能力）、`durability`、`maxDurability`、`repairCosts`。
    - 装备耐久字段：`durabilityMax`、`durabilityPerUse`、`durabilityPerHit`、`brokenMultiplier`。示例库中只有 `equipment.workshop.wooden_shield` 声明了这组字段（[library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L1762-L1780)）。
  - 规范模型 `TOOL_STATE_SCHEMA` 的模型 ID 为 `checkpointTool`，定义在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L635-L656)：必填字段 `instanceId`、`itemId`、`durability`、`maxDurability`，校验耐久不大于最大耐久。它只被 `CHECKPOINT_PLAYER_SCHEMA` 的 `tools` 数组引用（[CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L667)），运行时的存档校验不使用它。
  - [EquipmentData.js](file:///d:/yijian18-engine/src/data/EquipmentData.js#L74-L378) 内置 16 个装备模板，字段为 `quality`（0 到 4 的数值）、`stats`、`requirements`、`value`，只被引擎演示场景使用的数据服务 MockDataService 读取。
  - [EquipmentData.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/EquipmentData.json) 含 `equipments`（14 个键，其中 `wooden_sword` 在文本中重复出现两次）、`enhancementRates`、`enhancementCosts`、`dismantleRates` 四段，没有找到加载它的代码。
- 运行时状态：
  - 组件内：`slots`（槽名到物品的映射）与 `bonusStats`。
  - 存档 `player.equipment`：以槽名为键。有实例 ID 的物品保存为 `{ definitionId, instanceId, mutable }`，`mutable` 只含 `durability`、`binding`、`charges`、`container`；没有实例 ID 的保存为 `{ definitionId, quantity: 1 }`。未附身将领的装备另存在 `player.generals[].equipment`（[BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L718-L743)）。
  - 读档：`loadEquipment` 按定义 ID 重新解析定义并叠加可变字段，定义缺失时抛出 `equipmentDefinitionMissing`；它不做槽位校验（[BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L944-L949)）。
  - 修理状态：状态类型为 `toolRepair` 与 `equipmentRepair`，状态 ID 为 `tool-repair:角色ID` 与 `equipment-repair:角色ID`。
- 创作文档：没有专属编辑器。装备条目随内容库一起编辑；骨架槽位与部件图在骨骼编辑器中制作。

## 7. 扩展点

新增一件装备：

1. 在 `library.json` 的 `items[]` 中增加条目，`type` 设为 `equipment`，并给出 `subType`、`stats`、`maxStack`、`imageId`。`subType` 决定它去哪个槽：`weapon` 到主手，`shield` 与 `ammo` 到副手，`ring` 到 `ring1`，`pants` 与 `skirt` 到 `pants`，`trinket` 到 `trinket1`，其余被支持的 `subType`（`armor`、`helmet`、`boots`、`accessory`、`necklace`、`belt`、`mount`、`instrument`）与槽同名（[SLOT_MAP](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js#L26-L34)）。
2. 需要显示在角色身上时加 `skeletonPart`。防具类（胸甲、裤裙、靴、头盔、饰品）用 `assetId`、`width`、`height`，可加 `directionOffsets`；饰品必须用 `slots` 指明骨架槽位。武器与工具用 `weaponKey`，骨架里要有 ID 含 `weapon-{key}` 的槽位。
3. 需要耐久时加 `durabilityMax`、`durabilityPerUse`、`durabilityPerHit`、`brokenMultiplier`；不加则耐久永不变化。
4. 工具另需 `subType` 为 `tool` 并给出 `toolType`。`toolType` 为 `skinningKnife`、`axe`、`pickaxe`、`fishingRod` 之一时可以装备到对应生活装备槽，其它工具类型只能放在背包里持有。
5. 校验点有三处：装备时检查物品是否可装备、`subType` 是否被目标槽接受（[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L658-L673)）；存档与读档时由物品运行时状态校验检查定义是否存在；读档时定义缺失会抛错。本上下文没有针对装备条目的结构校验。

新增一个装备槽位：

1. 在 [EquipmentComponent](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L50-L70) 的 `slots` 中加键。
2. 在 [isValidEquipmentForSlot](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L179-L195) 的允许列表中写明该槽接受哪些 `subType`。如果它是生活装备槽，改为登记到 `LIFE_SKILL_SLOTS` 与 `TOOL_SLOT_BY_TYPE`。
3. 物品的 `subType` 与槽名不同时，在 [SLOT_MAP](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js#L26-L34) 中补映射。
4. 在 [PlayerInfoPanel](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js#L116-L137) 的槽位位置表中加位置与标签。
5. 需要显示在身上时，在状态映射器的 `ARMOR_EQUIP_KINDS` 与 `ARMOR_KIND_SLOT_IDS` 中登记，并在骨骼资产中预建对应槽位；否则该槽的装备只影响属性，不显示。
6. 存档不需要改动：导出与加载都遍历全部槽位，加载时未知槽名会被跳过，新旧存档互相兼容。
7. 如果条目通过 `equippable` 能力声明槽位，还要扩充该能力参数的枚举（[CapabilityStrategyRegistry.js](file:///d:/yijian18-engine/src/systems/items/CapabilityStrategyRegistry.js#L179-L182)），目前只列了 6 个槽名。

新增系统或组件按「场景运行时」第 7 节登记；装备相关的命令处理器通过装配器的 `_registerSceneCommand` 登记。

## 8. 不变式与红线

- 改装备槽必须经过 `EquipmentSystem`。直接调用组件的 `equip`、`unequip` 只重算装备加成，不会更新属性组件。
- 属性只做差量更新，不得先把属性重置为基础值再加装备加成，否则职业、成长、区域等加成会丢失（[updateEntityStats](file:///d:/yijian18-engine/src/systems/EquipmentSystem.js#L139-L144)）。
- 生活装备槽的装备永远不计入属性加成，防止工具附带攻击词条（[recalculateBonusStats](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L215-L223)）。
- 未声明耐久配置的装备不参与耐久扣减，加成系数恒为 1。声明了配置但耐久为 0 的装备，加成乘以 `brokenMultiplier`（缺省 0.5）；耐久归零后不再继续扣减，装备也不会被销毁。
- 耐久扣减与穿脱一样，在加成变化后立即按差量更新属性，属性折损当帧生效。
- 修理一次修满。两个修理服务都只认背包里带实例 ID 的物品，已装备在身上的物品要先卸下才能修理。
- 穿脱命令任何一步失败都要恢复背包、装备、操作者与穿戴者的快照；装备变化的回调只能在命令提交并完成账本封账之后执行（[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L152-L155)）。
- 卸下的物品必须回到某个背包：先回穿戴者自己的背包，放不下再回操作者背包，都放不下则卸下失败，物品留在原槽位。
- 读档加载装备不做槽位校验，旧存档中放在主手的工具可以照常加载；但定义缺失必须报错，不能静默跳过。
- 强化（尚未接入）：随机数取自注入的实例，未注入时用 `Math.random`；需要可复现的结果时必须注入。
- 骨骼槽位覆盖写在实体本地的覆盖层上，不能修改共享的骨架资产；映射器只在装备签名变化时写入。

## 9. 相关规格与规则文档

- [equipment-visual-slot-design.md](file:///d:/yijian18-engine/.trae/rules-archive/equipment-visual-slot-design.md)：第 2 节是装备槽到骨架防具槽位的映射表与 `skeletonPart` 视觉块的字段说明；第 3 节是映射器联动与骨架预建槽位；第 6 节说明整帧资产不走这条链路。其中「槽位 ID 前缀约定」与「项链、腰带声明即上身」两点与当前代码不一致，以本文第 3 节的联动说明为准。
- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md)：方向形态与形态图 `directionOffsets` 的回退规则，同样适用于装备部件图。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：要求稳定 `imageId` 与 `assetId` 贯穿拾取、奖励、装备和存档；并约定示例游戏的装备栏指 PlayerInfoPanel。
- [decisions.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/decisions.md)：P17 是装备耐久与损坏不销毁的裁定。
- [m1-implementation/spec.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/m1-implementation/spec.md)：D8 是装备耐久的字段与扣减规则，1B 是装备修复服务与修理命令分流。
- [01-production-forging.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/01-production-forging.md)：现状盘点表说明强化系统只用于测试页、未接入场景。

<!-- AUTO-INVENTORY:START -->
### 模块清单（9 个，3,622 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [SceneEquipmentFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js) | 217 | SceneEquipmentFlow | resolveSlot, computeComparison, statChangeText, equip, unequip | SceneEquipmentFlow - 装备与物品流程（框架级） |
| [EquipmentData.js](file:///D:/yijian18-engine/src/data/EquipmentData.js) | 513 | EquipmentData | initEquipmentTemplates, getEquipmentTemplate, getAllEquipmentTemplates, getEquipmentsByType, getEquipmentsByQuality, getEquipmentsByLevel, createEquipment, applyEnhancement … | 装备数据定义和管理 |
| [EquipmentComponent.js](file:///D:/yijian18-engine/src/ecs/components/EquipmentComponent.js) | 422 | EquipmentComponent<Component> | setDefinitionResolver, equip, unequip, getEquipment, getAllEquipment, isValidEquipmentForSlot, recalculateBonusStats, addEquipmentStats … | 装备组件 - 管理实体的装备系统 |
| [EnhancementSystem.js](file:///D:/yijian18-engine/src/systems/EnhancementSystem.js) | 440 | EnhancementSystem | calculateSuccessRate, calculateEnhancementCost, calculateDestructionRate, enhanceEquipment, validateMaterials, applyEnhancement, recalculateStats, getEnhancementPreview … | 装备强化系统 - 管理装备强化和品质提升 |
| [EquipmentRepairService.js](file:///D:/yijian18-engine/src/systems/EquipmentRepairService.js) | 179 | EquipmentRepairService | quote, execute | 铁匠铺装备修复的权威 command handler（P17 / 1B） |
| [EquipmentSystem.js](file:///D:/yijian18-engine/src/systems/EquipmentSystem.js) | 419 | EquipmentSystem | update, updateEquipmentEffects, equipItem, unequipItem, updateEntityStats, normalizeEquippedLifeTools, calculateTotalEquipmentValue, getTotalEquipmentBonus … | 装备系统 - 管理装备的穿戴、卸下和属性计算 |
| [ToolRepairService.js](file:///D:/yijian18-engine/src/systems/ToolRepairService.js) | 155 | ToolRepairService | execute | 修复背包中单个耐久工具的权威 command handler |
| [EnhancementPanel.js](file:///D:/yijian18-engine/src/ui/EnhancementPanel.js) | 566 | EnhancementPanel<UIElement> | setEntity, setSelectedEquipment, update, render, renderBackground, renderTitle, renderEquipmentInfo, renderMaterialSlots … | 装备强化UI组件 |
| [EquipmentPanel.js](file:///D:/yijian18-engine/src/ui/EquipmentPanel.js) | 711 | EquipmentPanel<UIElement> | setEntity, update, render, renderBackground, renderTitle, renderEquipmentSlots, renderEquipment, renderEquipmentItem … | 装备栏UI组件 - 显示和管理角色装备 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(4)、「UI 框架」(3)、「ECS 内核」(1)、「角色成长」(1)
- 下游：「场景运行时」(6)、「物品、背包与掉落」(4)、「三国张角剧情场景流程」(3)、「UI 框架」(2)、「动画与骨骼」(1)、「ECS 内核」(1)、「采集与生产锻造」(1)、「军团与大地图战争」(1)、「角色、NPC 与实体生命周期」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `checkpointTool`（TOOL_STATE_SCHEMA） | `instanceId*`(string)、`itemId*`(string)、`durability*`(integer)、`maxDurability*`(integer) |

### 内容数据
- 数据文件：data/EquipmentData.json（comment: string, version: string, equipments: object{14}, enhancementRates: object{10}, enhancementCosts: object{10}, dismantleRates: object{5}）
- 内容库 `equipment`（0 条）：空
<!-- AUTO-INVENTORY:END -->
