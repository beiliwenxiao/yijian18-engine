# 军需、运输与遭遇（logistics）

> 层：游戏玩法层｜军需补给、粮草账本、运输队、载具、关税遭遇与救援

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
### 模块清单（23 个，7,686 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [PlayerConvoyFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/PlayerConvoyFlow.js) | 446 | PlayerConvoyFlow | summon, ignite, destroyCart, update, openCargo, serialize, restore, removeVehicle … | 战役 canonical 阵营判定只接受 battleParticipant/battleIntervenor；运输车是玩家方介入目标 |
| [WarSupplyLedger.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/WarSupplyLedger.js) | 82 |  |  | B4 战争物资账 |
| [CampStockContainerAdapter.js](file:///D:/yijian18-engine/src/core/scene/CampStockContainerAdapter.js) | 235 | CampStockContainerAdapter | getCamp, exportItems, loadItems, nextOperationId, buildSnapshot, transfer, transferWithInventory | CampStockContainerAdapter - 军营粮草容器（M9 9B）与 CargoTransferView 的接线适配器 |
| [SceneVehicleRuntime.js](file:///D:/yijian18-engine/src/core/scene/SceneVehicleRuntime.js) | 347 | SceneVehicleRuntime | disposeScene, disposeAll, resolveInventoryOwnerId, validate, restore, dispose | canonical 场景载具的实体、命名空间快照与原子恢复运行时 |
| [WarLogisticsAdapters.js](file:///D:/yijian18-engine/src/core/scene/WarLogisticsAdapters.js) | 183 |  |  | WarLogisticsAdapters - 军需体系（M6/M7/M9）的纯适配器工厂 |
| [WarLogisticsSnapshot.js](file:///D:/yijian18-engine/src/core/scene/WarLogisticsSnapshot.js) | 86 |  |  | WarLogisticsSnapshot - 军需体系存档落点（checkpoint.warState.logistics） |
| [CargoComponent.js](file:///D:/yijian18-engine/src/ecs/components/CargoComponent.js) | 108 | CargoComponent<InventoryComponent> | getItemCountTotal, getAvailableCapacity, addItem, serialize, validateSerialized, deserialize | 载具独立货舱 |
| [RiderComponent.js](file:///D:/yijian18-engine/src/ecs/components/RiderComponent.js) | 54 | RiderComponent<Component> | serialize, deserialize | 乘员组件 —— 记录该实体当前驾乘的载具与席位（§14.3 驾乘关系） |
| [VehicleComponent.js](file:///D:/yijian18-engine/src/ecs/components/VehicleComponent.js) | 221 | VehicleComponent<Component> | findFreeSeat, getSeat, occupySeat, releaseSeat, hasDriver, getRiders, takeDamage, serialize … | 载具组件 —— 战马/战车/八床弩等（§14.3） |
| [ConvoyCargoLoss.js](file:///D:/yijian18-engine/src/systems/ConvoyCargoLoss.js) | 67 |  |  | 运输车货物损失（2026-12-08 用户裁定） |
| [ConvoySystem.js](file:///D:/yijian18-engine/src/systems/ConvoySystem.js) | 959 | ConvoySystem | assemble, bindCargo, load, loadCargoDirect, dispatch, setOrder, resolveAmbush, recover … | 通用押运领域系统 |
| [FoodLedgerSystem.js](file:///D:/yijian18-engine/src/systems/FoodLedgerSystem.js) | 1135 | FoodLedgerSystem | registerArmy, getArmy, bindArmySettlement, getArmySettlement, queryDays, canIssueStrategicOrder, settleDay, catchUp … | FoodLedgerSystem - 粮草与后勤经济（模块 9 · M9） |
| [MannedStructureAdapter.js](file:///D:/yijian18-engine/src/systems/MannedStructureAdapter.js) | 182 | MannedStructureAdapter | registerStructure, unregisterStructure, isMannedStructure, getSeats, mount, dismount, routeIntent, syncStructure … | 有人建筑到 VehicleSystem 的薄适配层 |
| [RescueSystem.js](file:///D:/yijian18-engine/src/systems/RescueSystem.js) | 297 | RescueSystem | reset, start, completeStage, fail, serialize, validateSerialized, deserialize | 通用救援状态机 |
| [SupplySystem.js](file:///D:/yijian18-engine/src/systems/SupplySystem.js) | 631 | SupplySystem | open, requisition, cancel, transitionOrder, getOrder, listOrders, captureRuntime, restoreRuntime … | 通用军需配给领域系统 |
| [VehicleLogisticsSystem.js](file:///D:/yijian18-engine/src/systems/VehicleLogisticsSystem.js) | 577 | VehicleLogisticsSystem | transfer, transferBatch, recordHorseTravel, refeedHorse, destroyCargoVehicle, emitCargoVehicleDestroyed, burnLadder, assembleCatapult … | 载具运输、耗粮、摧毁与攻城资源的原子领域服务 |
| [VehicleSystem.js](file:///D:/yijian18-engine/src/systems/VehicleSystem.js) | 243 | VehicleSystem | registerVehicle, unregisterVehicle, mount, dismount, update, onVehicleDestroyed, routeIntent | 载具系统（§14.5）—— 只管驾乘关系与 intent 路由，不重写移动/战斗 |
| [EncounterResolver.js](file:///D:/yijian18-engine/src/systems/world/EncounterResolver.js) | 929 | EncounterResolver | detect, resolve, beginSiege, resolveSiegeDay, toBattleResult | EncounterResolver - 大地图遭遇探测与公式结算（模块 4 · 4C） |
| [PassTariffSystem.js](file:///D:/yijian18-engine/src/systems/world/PassTariffSystem.js) | 197 | PassTariffSystem | collect, settle, serialize, restore | PassTariffSystem - 关隘关税（模块 4 · 4C） |
| [SiegeState.js](file:///D:/yijian18-engine/src/systems/world/SiegeState.js) | 145 |  |  | SiegeState - 大地图围城/对峙阶段（纯函数模块，2026-12-03 用户裁定） |
| [CargoTransferView.js](file:///D:/yijian18-engine/src/ui/CargoTransferView.js) | 342 | CargoTransferView<UIElement> | open, setSnapshot, close, setBusy, handleInput, render | 只消费库存/容器快照并发出命令；领域事务由场景和注入的库存服务拥有 |
| [RescueObjectiveView.js](file:///D:/yijian18-engine/src/ui/RescueObjectiveView.js) | 93 | RescueObjectiveView<UIElement> | setSnapshot, clear, render | YiJian18-Engine - read-only rescue objective HUD |
| [SupplyStatusBar.js](file:///D:/yijian18-engine/src/ui/SupplyStatusBar.js) | 127 | SupplyStatusBar<UIElement> | setEntries, getEntries, render | 与 FoodLedgerSystem.SUPPLY_STATES 对齐的展示阈值 |

### 代码依赖（按 import 计数）

- 上游：「UI 框架」(3)、「输入与平台适配」(3)、「ECS 内核」(2)、「物品、背包与掉落」(1)、「AI 与行为」(1)、「角色、NPC 与实体生命周期」(1)、「战斗与技能」(1)、「军团与大地图战争」(1)
- 下游：「场景运行时」(15)、「三国张角剧情场景流程」(11)、「ECS 内核」(5)、「军团与大地图战争」(1)、「UI 框架」(1)、「引擎内核与注册表」(1)

### 内容数据
- 工程字段：supply（object{11}）、logistics（object{19}）、rescues（array[4]）
- 内容库 `vehicles`（5 条）：随军运输车(vehicle.player.supplyCart)、广宗突围战马(vehicle.s11.breakoutHorse)、下曲阳攻城云梯(vehicle.s12.siegeLadder)、最后的伤员马车(vehicle.s14.lastCart)、缺少主梁的投石车(vehicle.s14.catapult)
- 内容库 `convoys`（1 条）：轻车押运队(convoy.light_cart)
<!-- AUTO-INVENTORY:END -->
