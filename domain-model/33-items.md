# 物品、背包与掉落（items）

> 层：游戏玩法层｜物品定义与运行时状态、背包事务、掉落拾取与商店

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
### 模块清单（26 个，10,746 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [SceneContainerInventoryRegistry.js](file:///D:/yijian18-engine/src/core/scene/SceneContainerInventoryRegistry.js) | 121 | SceneContainerInventoryRegistry | register, registerVolatile, resolve, nextOperationId, serialize, validateSerialized, restore | 注册场景中具备独立库存的固定容器，并提供稳定的存档与操作序号 |
| [SceneCorpseRuntime.js](file:///D:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js) | 211 | SceneCorpseRuntime | retain, startDecay, update, capture, dispose | 将死亡敌对实体原地转换为非战斗尸体，并维护可保存的尸体衰减状态 |
| [SceneDeathDropRuntime.js](file:///D:/yijian18-engine/src/core/scene/SceneDeathDropRuntime.js) | 165 | SceneDeathDropRuntime | capture, validate, restore | DeathDrop 的场景列表捕获、纯校验和 draft-first 原子替换恢复 |
| [SceneInventoryFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneInventoryFlow.js) | 112 | SceneInventoryFlow | unequip, itemUsed, itemGained, confirmGainedPopup | 背包、装备与获得物品反馈的显式依赖流程 |
| [SceneItemGainedFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneItemGainedFlow.js) | 176 | SceneItemGainedFlow | onItemGained, showNext, cancel, dispose, computeEquipComparison, handlePrimary | SceneItemGainedFlow - 拾取/奖励后的物品提示与 FIFO 决策流 |
| [SceneWorldItemEventPresenter.js](file:///D:/yijian18-engine/src/core/scene/SceneWorldItemEventPresenter.js) | 125 | SceneWorldItemEventPresenter | present, update, getRenderOffset, dispose | 星形粒子闪光（与物品掉落/死亡掉落表现一致） |
| [ItemData.js](file:///D:/yijian18-engine/src/data/ItemData.js) | 392 | ItemData | initItemTemplates, getItemTemplate, getAllItemTemplates, getItemsByType, getItemsByRarity, createItem, useItemEffect | 物品数据定义和管理 |
| [DeathDropComponent.js](file:///D:/yijian18-engine/src/ecs/components/DeathDropComponent.js) | 120 | DeathDropComponent<Component> | take, isEmpty, validateSerialized, deserialize, serialize, destroy | DeathDrop ECS 投影；只保存 definition/instance 引用、quantity 与最小 mutable state |
| [InventoryComponent.js](file:///D:/yijian18-engine/src/ecs/components/InventoryComponent.js) | 580 | ItemStack, InventoryComponent<Component> | canStack, addToStack, removeFromStack, isEmpty, isFull, setDefinitionResolver, ensureSlotCapacity, addItem … | 背包组件 - 管理实体的物品存储 |
| [ItemProjectionComponent.js](file:///D:/yijian18-engine/src/ecs/components/ItemProjectionComponent.js) | 47 | ItemProjectionComponent<Component> | serialize | 可从 ItemDefinition + ItemRuntimeState 重建的 ECS 高频投影，不拥有定义或业务事务 |
| [ItemSpriteRenderer.js](file:///D:/yijian18-engine/src/rendering/ItemSpriteRenderer.js) | 394 | ItemSpriteRenderer | draw, drawCopperCoin, drawLeftoverFood, drawRaggedClothes, drawWoodenSword, drawWoodenBow, drawWoodenArrow, drawPotion | ItemSpriteRenderer - 世界地面物品的手绘精灵（框架级，纯绘制无状态） |
| [DownedDropService.js](file:///D:/yijian18-engine/src/systems/DownedDropService.js) | 326 | DownedDropService | dropAll, recover, expire | DownedDropService - 玩家倒地掉落（M3 3D） |
| [InventoryTransactionService.js](file:///D:/yijian18-engine/src/systems/InventoryTransactionService.js) | 590 | InventoryTransactionService | configureEffects, previewAdd, previewRemove, previewTransfer, maxStackOf, previewAddToSlot, previewMoveToSlot, previewBatchAdd … | 对 InventoryComponent 提供预检、原子提交与 operationId 幂等 |
| [ItemLifecycleService.js](file:///D:/yijian18-engine/src/systems/ItemLifecycleService.js) | 1065 | ItemLifecycleService | execute, seedProjection | pickup/use/drop/equip/unequip/transfer/death-drop 的唯一普通 command handler |
| [CapabilityStrategyRegistry.js](file:///D:/yijian18-engine/src/systems/items/CapabilityStrategyRegistry.js) | 230 | CapabilityStrategyRegistry | register, seal, get, has, entries, find, validateDefinition, project |  |
| [ItemRuntimeFactory.js](file:///D:/yijian18-engine/src/systems/items/ItemRuntimeFactory.js) | 173 | ItemRuntimeFactory | resolveDefinition, validateRuntimeState, validateRuntimeStates, projectPresentation, createGroundDropProjection, validateDeathDropProjection, createDeathDropProjection | Definition + minimal runtime state 到 ECS/表现的唯一正式物品 Factory |
| [ItemRuntimeState.js](file:///D:/yijian18-engine/src/systems/items/ItemRuntimeState.js) | 138 |  |  | 将 legacy item/stack 或 canonical state 收口为最小运行态，不保留定义、表现和资源路径 |
| [LootSystem.js](file:///D:/yijian18-engine/src/systems/LootSystem.js) | 476 | LootTableEntry, LootTable, GroundItem, LootSystem | shouldDrop, getDropQuantity, addEntry, generateLoot, isExpired, canBePickedUp, isInRange, initLootTables … | 掉落系统 - 管理物品掉落和拾取 |
| [PickupSystem.js](file:///D:/yijian18-engine/src/systems/PickupSystem.js) | 171 | PickupSystem | init, onPickup, update, triggerPickup, requestPickup, getFocusCandidate, checkWeaponPickup | PickupSystem 只负责候选检测与 item.pickup intent 转发 |
| [LootResolver.js](file:///D:/yijian18-engine/src/systems/resolvers/LootResolver.js) | 64 |  | roll, resolveKillReward | 掉落结算纯函数（§13 约定4/5/6）—— 掉落判定集中、数据化、可复现 |
| [ShopSystem.js](file:///D:/yijian18-engine/src/systems/ShopSystem.js) | 611 | ShopItem, Shop, ShopSystem | getActualPrice, canPurchase, purchase, restock, resetPurchaseCount, addItem, removeItem, getItem … | 商店系统 - 管理商店、商品和交易 |
| [BackpackPanel.js](file:///D:/yijian18-engine/src/ui/BackpackPanel.js) | 1644 | BackpackPanel<UIElement> | scrollbarDragging, personalStripVisible, hasPendingDragPress, setEntity, setPlayer, updatePlayer, updateInventory, selectCompanion … | 单一背包面板 |
| [InventoryPanel.js](file:///D:/yijian18-engine/src/ui/InventoryPanel.js) | 1824 | InventoryPanel<UIElement> | setEntity, applyPanelLayout, setInputManager, cancelLongPress, getDropAreaRect, getSlotRect, getTotalRows, getMaxScrollRow … | 背包UI组件 - 显示和管理物品 |
| [ItemGainedPopup.js](file:///D:/yijian18-engine/src/ui/ItemGainedPopup.js) | 439 | ItemGainedPopup<UIElement> | show, hide, update, moveSelection, activateSelected, handleInput, render, handleMouseClick | 拾取 / 获得「食物·装备」时弹出的小窗口 |
| [PickupPrompt.js](file:///D:/yijian18-engine/src/ui/PickupPrompt.js) | 288 | PickupPrompt<UIElement> | show, hide, update, render, renderItemInfo, renderKeyHints, getItemRarityColor, nextItem … | 物品拾取提示UI组件 |
| [ShopPanel.js](file:///D:/yijian18-engine/src/ui/ShopPanel.js) | 264 | ShopPanel | init, createContainer, bindEvents, openShop, show, hide, toggle, refresh … | 商店面板UI组件 |

### 代码依赖（按 import 计数）

- 上游：「UI 框架」(7)、「ECS 内核」(5)、「输入与平台适配」(5)、「引擎内核与注册表」(3)、「装备与强化」(2)、「角色、NPC 与实体生命周期」(2)、「采集与生产锻造」(1)、「编辑器基础设施」(1)、「渲染」(1)
- 下游：「三国张角剧情场景流程」(17)、「场景运行时」(9)、「引擎内核与注册表」(4)、「UI 框架」(4)、「ECS 内核」(2)、「表现配置、特效与音频」(1)、「编辑器基础设施」(1)、「军需、运输与遭遇」(1)、「渲染」(1)、「建设与城镇治理」(1)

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
- 内容库 `items`（86 条）：木材(resource.wood)、草药(resource.herb)、粮食(resource.food)、草料(resource.forage)、运输车(vehicle.supplyCart)、铁料(resource.iron)、荒野酸果(resource.wild_berry)、符水(consumable.fushui)、红瓶·伤药(consumable.red_potion)、蓝瓶·法力药(consumable.blue_potion)、苹果(resource.apple)、旧剥皮刀(tool.skinning_knife)、生狼肉(resource.raw_wolf_meat)、生兔肉(resource.raw_rabbit_meat)、狼皮(resource.wolf_hide)、狼皮背心(equipment.s01.wolf_hide_vest)、狼皮护腕(equipment.s01.wolf_hide_bracers)、狼皮裙(equipment.s01.wolf_hide_skirt)、狼皮靴(equipment.s01.wolf_hide_boots)、烤狼肉(food.roasted_wolf_meat)、烤兔肉(food.roasted_rabbit_meat)、保存好的火种(story.s01.firestarter)、烤肉架(story.s01.cooking_rack)、制皮木支架(story.s01.tanning_rack)、熄灭的火堆(story.s01.campfire)、蜡烛(prop.candle)、火把(prop.torch)、火堆(prop.campfire)、熄灭的火堆(prop.campfire.unlit)、萤火虫(prop.firefly)、小庇护所(story.s01.small_shelter)、断臂饥民的半块饼(story.s09.bread)、黄巾军帐(story.s02.camp_tent)、军营营帐(construction.camp.barracks_tent)、采矿点(prop.s02.camp_mine)、施粥大锅(story.s02.porridge_cauldron)、稻草铺(story.s02.straw_bed)、破草棚(story.s02.broken_hut)、满载粮车(story.s02.grain_cart)、发放长桌(story.s02.porridge_table)、招兵旗(story.s02.recruit_banner)、破损帐布(salvage.torn_cloth)、破损军需器具(salvage.broken_utensil)、破旧斧头(tool.worn_axe)、矿坑封路塌方(story.s05.mine_collapse)、破旧铁镐(tool.worn_pickaxe)、开裂的旧铲(tool.worn_shovel)、营建铁铲(tool.shovel)、已建营地火堆(construction.s10.campfire)、已建拒马(construction.s10.barricade)、已建简易壁垒(construction.s10.simple_wall)、已建箭楼(construction.s10.arrow_tower)、黄巾铁剑(iron_sword)、狼牙(weapon.wolf_fang)、黄巾皮甲(leather_armor)、桃木杖(weapon.peachwood_staff)、太平道袍(equipment.s02.taiping_robe)、黄天道冠(equipment.s02.taiping_crown)、道缚裤(equipment.s02.dao_legwraps)、云履(equipment.s02.cloud_shoes)、太平符囊(equipment.s02.taiping_pouch)、北军环首刀(weapon.s03.han_ring_blade)、火燎皮甲(equipment.s04.fire_hardened_armor)、官制铁铠(equipment.s05.prefect_iron_armor)、西华护身符(equipment.s07.xihua_talisman)、追风长枪(weapon.s07.pursuit_spear)、大贤良师的符杖(weapon.s10.talisman_staff)、陷阵铁铠(equipment.s11.breakthrough_armor)、《太平经》残卷(equipment.s12.taiping_scripture)、孙夏的将盾(equipment.s13.sunxia_shield)、木盾(wooden_shield)、短弓(short_bow)、生皮(raw_hide)、皮革(leather)、铁锭(iron_ingot)、铁箭头(iron_arrowhead)、铁箭(iron_arrow)、木弓(camp_bow)、轻便皮背心(leather_vest)、木箭(wooden_arrow)、木盾(equipment.workshop.wooden_shield)、铜钱(currency.copper)、符杖(strategist_talisman_staff)、军师道袍(strategist_robe)、护身符(strategist_talisman)、铜钱剑(item.s02.coin_sword)
- 内容库 `shops`（0 条）：空
<!-- AUTO-INVENTORY:END -->
