# 军需、运输与遭遇（logistics）

> 层：游戏玩法层｜军需配给与领用单、粮草账本与军营仓、押运队与货损、载具驾乘与货舱、大地图遭遇关税围城、限时救援

## 1. 领域定义

把「后勤」从战斗里拆成独立规则层：己方势力怎么按等级领物资（SupplySystem）、粮草怎么按日消耗并因断粮掉士气逃散（FoodLedgerSystem）、大额物资怎么装车押运并在被抢时按比例结算损失（ConvoySystem 与 ConvoyCargoLoss）、载具怎么驾乘载货并按里程吃粮（VehicleSystem、VehicleLogisticsSystem 与三个组件）、军团在大地图撞上敌军或敌占城关怎么探测结算（EncounterResolver、SiegeState）、过关隘怎么计税（PassTariffSystem）、限时救援关卡怎么推进（RescueSystem）。此外还有玩家随军运输车（PlayerConvoyFlow，示例游戏侧）与军需四本账的存档快照（WarLogisticsSnapshot）。

**负责**

- 配给领用单与额度：城池共享库存扣减、随身直达或转押运、取消双退、幂等重放。
- 粮草账本：军团日耗与四档补给状态机、士气衰减与逃散散兵池、军营仓存取、粮田产出、烧掠与就地抢掠、世界净粮流监控。
- 押运业务状态：装配/装车/出发/指令/伏击结算/追回/卸货，损失比例表单点实现。
- 载具：驾乘关系与席位路由（VehicleSystem）、货舱与马匹耗粮与攻城资源（VehicleLogisticsSystem）、场景载具实体的生成校验与原子恢复（SceneVehicleRuntime）、有人建筑接入驾乘（MannedStructureAdapter）。
- 大地图遭遇与围城：探测只判定、结算只返回后果，围城按游戏日一回合对撞并产出文字战报。
- 关税：进入关隘计税累计，跨日转成 transfers 供调用方单点写城。
- 限时救援：通用阶段状态机（不识别场景与人物）。
- 以上状态的命令入口、存档快照与军需事件发布。

**不负责**

- 物品定义、背包、掉落与拾取，归「物品、背包与掉落」；本上下文只经 InventoryTransactionService 写库存，CargoComponent 继承其 InventoryComponent。
- 城池归属、内政日结与城池税收，归「建设与城镇治理」（CityAdministrationService、CITY_SCHEMA）；SupplySystem 经注入的 readCities/commitCities 适配器读写城库。
- 军团编制、军令、姿态与 armyStates 本体，归「军团与大地图战争」；FoodLedgerSystem 是它的后勤账本，经 WarLogisticsAdapters 适配回写，围城指令锁与 `army.siege*` 事件由其 SceneArmyOrderFlow 编排。
- 行军路线层（WorldRouteLayer）与战略刻，归「大地图与行军」；EncounterResolver 只消费它的节点/边/归属查询。
- 战斗系统与载具武器操作，归「战斗与技能」（VehicleWeaponSystem）。
- 事件编排消费（触发器/任务），归「任务、触发、教程与对话」。

**上游与下游**

- 上游（代码依赖）：ui.framework（三个 UI 元件继承 UIElement）、input.platform（CargoTransferView 的 InputHints 与手柄读取器）、ecs（组件基类）、items（InventoryComponent 与库存事务）、war.army（CommandStateComponent、ArmyProject.resolveCartHaul）、ai（ControllerComponent）、character 与 combat（PlayerConvoyFlow 为运输车补挂 StatsComponent/CombatComponent）。
- 下游：scene.runtime（装配器创建全部系统并登记命令）、game.story（各剧情流程消费）、ecs（EntityFactory 组装载具组件）、war.army（SceneArmyOrderFlow 日切调账本）、ui.framework（面板被场景 UI 装配消费）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 军需配给（supply） | 己方城池按军衔开领用单的过程，与按日结算的粮草是两套规则 | [SupplySystem.js](file:///d:/yijian18-engine/src/systems/SupplySystem.js#L12-L22) | 工程键 supply |
| 领用单（SupplyOrder） | 取货凭证，状态 APPROVED→LOADING→IN_TRANSIT→ARRIVED→DELIVERED/LOST/CANCELLED，只由 SupplySystem 持有 | [transitionOrder](file:///d:/yijian18-engine/src/systems/SupplySystem.js#L314-L326) | 领用单 Map（serialize 预留，见第 6 节） |
| 额度（quota） | 按 rank 查表、经城池建筑等级与民心修正的每日可领量，按「角色×城池×日」记账 | [_quotaFor](file:///d:/yijian18-engine/src/systems/SupplySystem.js#L470-L491) | 运行时 quotas Map |
| 粮草账本（FoodLedger） | 每军团一条 supply（food/cap/state/emptyDays/settledDay/starved）+ morale/manpower，是军团后勤的单一事实源 | [registerArmy](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L182-L214) | warState.logistics.foodLedger |
| 补给四档（SUPPLY_STATES） | normal/tight/empty/collapse；断粮前 startDay（3 日）只掉士气，之后逐日逃散 | [settleDay](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L300-L420) | 同上 |
| 军营仓（camp） | 据点/营地的库存容器：stock + capacity（蓝图 `baseCapacity` + 粮仓 `extraCapacity`；缺省 500 起每级 250 封顶 2000），可绑定 ownerArmyId/settlementId；含 `garrisonCapacity` 与逐日维护 `settleCampUpkeep`（只扣玩家营地驻军粮草，幂等 upkeepSettledDay，缺粮发 `camp.upkeepShort`） | [registerCamp](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L838-L891)、[settleCampUpkeep](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L453-L475) | logistics.camps 种子 + 账本 |
| 粮田（field） | 产出源非容器：dailyYield 经归属判定进 targetCampId 仓，可被烧田封锁 razeDays 天 | [settleFields](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L712-L752) | logistics.fields |
| 散兵池（scatteredPool） | 逃散兵员的回招账，regroupWindowDays（30 日）内可收编；供建筑 NPC 收编取走 | [regroup、takeScattered](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L452-L511) | 同上 |
| 押运队（Convoy） | 逻辑车队：模板 convoy + 载具货舱 + 护卫，状态 STAGING→LOADING→MARCHING→DELIVERED/LOST/DESTROYED | [ConvoySystem.js](file:///d:/yijian18-engine/src/systems/ConvoySystem.js#L12-L23) | 押运 Map（serialize 预留） |
| 押运损失表 | 胜 0 / 逃 30% / 败 50% / 载具毁 100%；损失 50% 转掉落、25% 记入限时追回（2 日） | [resolveAmbush、_applyLoss](file:///d:/yijian18-engine/src/systems/ConvoySystem.js#L428-L478) | 运行时 |
| 货损（ConvoyCargoLoss） | 运输车被击毁/烧毁时**按整车总量**的损失（2026-12-29 修订）：击毁 30%~60%、烧毁 90%~100%，按堆占比最大余数法分摊，**整车**至少留 1（堵死拆堆免烧）；2026-12-30 斗口径起物品容器统一 **20 斗/格**（背包 `resource.food.maxStack=20`，单车 **30 格、容量 600 斗、堆叠上限 20**，1000 人军团可支 6 天；专用粮仓本身按斗数分仓不按格） | [ConvoyCargoLoss.js](file:///d:/yijian18-engine/src/systems/ConvoyCargoLoss.js) | 纯函数，无常驻状态 |
| 载具（Vehicle） | 场景实体：vehicleType（horse/cart/ladder/catapult）+ 席位 seats + 里程物流 logistics | [VehicleComponent.js](file:///d:/yijian18-engine/src/ecs/components/VehicleComponent.js#L34-L76) | library.json vehicles |
| 席位与乘组 | 席位角色 driver/gunner/passenger；乘员挂 RiderComponent，上下车转移控制权 | [VehicleSystem.js](file:///d:/yijian18-engine/src/systems/VehicleSystem.js#L65-L146) | 运行时组件 |
| 货舱（cargo） | 载具独立库存：总件数 capacity + 槽位，复用 InventoryComponent 契约 | [CargoComponent.js](file:///d:/yijian18-engine/src/ecs/components/CargoComponent.js#L20-L34) | 运行时组件 |
| 随军运输车 | 玩家造的运输道具实体：马匹/人力牵引、follow/hold/move 三模式、到仓自动交货 | [PlayerConvoyFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/PlayerConvoyFlow.js#L8-L18) | 场景快照 playerConvoys |
| 遭遇（encounter） | 大地图行军撞上敌对单位/城/关的判定产物，野战四选 ambush/detour/fight/retreat，城关直接开围城 | [EncounterResolver.js](file:///d:/yijian18-engine/src/systems/world/EncounterResolver.js#L180-L266) | armyStates（归 war.army） |
| 围城（siege） | 攻城/关隘按游戏日一回合「兵力×战力」对撞并产出文字战报，不进实时场景 | [SiegeState.js](file:///d:/yijian18-engine/src/systems/world/SiegeState.js#L9-L22) | armyStates[unit].siege |
| 关税（toll） | 非同阵营单位过关隘按 cargoValue×rate 计税，当日累计在 supply.toll | [PassTariffSystem.js](file:///d:/yijian18-engine/src/systems/world/PassTariffSystem.js#L13-L24) | armyStates[passId].supply.toll |
| 限时救援（Rescue） | 阶段顺序推进的定时状态机：duration、stages[]、超时或目标失败即 FAILED | [RescueSystem.js](file:///d:/yijian18-engine/src/systems/RescueSystem.js#L16-L19) | 工程键 rescues + 场景快照 rescueState |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 配给 | SupplySystem | 城库存扣减与订单创建同一次 commitCities 提交（防「领空」）；写操作 operationId 幂等，指纹不同拒绝；订单状态只经 transitionOrder 单向推进；仅 APPROVED 可取消并双退（退库存+退额度）；个人单次负重超 carryLimits 强制转押运 | [SupplySystem.js](file:///d:/yijian18-engine/src/systems/SupplySystem.js#L106-L309) |
| 押运队 | ConvoySystem | 货物在「领用单→货舱→目标容器」只存一份，转移一律 InventoryTransactionService；flee 下令立即按比例扣货；失败回滚保持运行状态不变；非法落点在 48px 内 8 方向×2 圈就近采样 | [assemble、unload、_resolveVehicleSpawnPoint](file:///d:/yijian18-engine/src/systems/ConvoySystem.js#L82-L216) |
| 粮草账本 | FoodLedgerSystem | 军营库存即 army.supply.food，不立第二本账；日结链顺序固定为「先收后支」（外部先 settleFields → settleDay 内：营地维护→自动输送→随身损耗→日耗→状态→士气→逃散 → 最后 settleCampSpoil）；settledDay/spoiledDay 幂等；断粮锁经 `canIssueOrder` 钩子接入 `ArmyOrderSystem.issueOrder`（evaluateStarvedOrderGate：锁进攻与非回援行军，放行撤退/驻守/回己方补给点）；逃散有 30% 兵力地板且尊重 noDesertion；`army.forage` 每日每军团限 1 次（`foragedDay`）且从非本阵营真实仓/城库存转移，抢后立即重算断粮状态止血 | [settleDay、forage、canIssueStrategicOrder](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js) |
| 载具乘组 | VehicleSystem | 一个席位至多一个乘员；已上车的实体拒绝再次 mount；载具摧毁强制弹员并按 10% maxHp 受伤；driver 下车控制权归还 AI | [VehicleSystem.js](file:///d:/yijian18-engine/src/systems/VehicleSystem.js#L65-L196) |
| 场景载具 | SceneVehicleRuntime | 载具实体 id 等于定义 id；快照校验用探针实体逐字段验证且必须齐全（incompleteSceneVehicleStates）；恢复失败整体回滚（含载具组件、货舱、移动状态与操作账本） | [SceneVehicleRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneVehicleRuntime.js#L129-L338) |
| 遭遇与围城 | EncounterResolver | detect 只判定绝不写 armyStates；resolve 只返回后果（路线请求、士气、战果），写状态由 SceneArmyOrderFlow 单点执行；围城算术单源在 SiegeState，战力因子由 Resolver 逐日注入 | [文件头注释](file:///d:/yijian18-engine/src/systems/world/EncounterResolver.js#L15-L28)、[beginSiege](file:///d:/yijian18-engine/src/systems/world/EncounterResolver.js#L542-L598) |
| 关税 | PassTariffSystem | toll 是唯一累计点，不建第二本账；settle 只返回 transfers，写城由调用方单点执行且不并入城池常规税收；找不到归属城池的关隘保留累计 | [PassTariffSystem.js](file:///d:/yijian18-engine/src/systems/world/PassTariffSystem.js#L13-L170) |
| 救援 | RescueSystem | 阶段必须按定义顺序完成（stageNotActive）；超时即 FAILED；操作账本幂等重放；定义校验覆盖 duration>0、阶段 id 唯一、followDistance<followMaxDistance | [RescueSystem.js](file:///d:/yijian18-engine/src/systems/RescueSystem.js#L40-L97)、[_validateDefinition](file:///d:/yijian18-engine/src/systems/RescueSystem.js#L253-L281) |
| 军需四本账快照 | WarLogisticsSnapshot | 任一服务缺失记 null；回灌缺段/脏段一律跳过绝不抛错（旧档兼容优先）；黑板 warState 既有键（battles 等）不被覆盖 | [WarLogisticsSnapshot.js](file:///d:/yijian18-engine/src/core/scene/WarLogisticsSnapshot.js#L25-L85) |

## 4. 领域事件与命令

### 发布的领域事件（应用事件）

经场景的 publishApplicationEvent 提交（示例侧 [publishGameplayEvent](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L286-L289)），SupplySystem/ConvoySystem/FoodLedgerSystem 的 onEvent 均接此通道：

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `supply.requisitioned`、`supply.delivered` | orderId、items、destination、partial；后者仅随身直达分支 | [SupplySystem.js](file:///d:/yijian18-engine/src/systems/SupplySystem.js#L247-L262) |
| `convoy.assembled`、`convoy.loaded`、`convoy.dispatched`、`convoy.orderChanged` | convoyId、orderId、items、order | [ConvoySystem.js](file:///d:/yijian18-engine/src/systems/ConvoySystem.js#L154-L421) |
| `convoy.ambushed`、`convoy.robbed`、`convoy.recovered`、`convoy.arrived` | convoyId、lost、recoverable、expiresDay、stashId/campId | [resolveAmbush、recover、unload](file:///d:/yijian18-engine/src/systems/ConvoySystem.js#L463-L635) |
| `army.supplyLow`、`army.supplyEmpty`、`army.desertion`、`army.regrouped` | armyId、emptyDays、lost、returned | [FoodLedgerSystem.js](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L300-L511) |
| `army.supplyRazed`、`army.foraged`、`army.marchCost` | razed/recovered、gained/moraleCost/alerted、foodCost/casualties | [raze、forage、marchCost](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L525-L656) |
| `army.fieldRazed`、`army.fieldHarvest` | fieldId、burntUntilDay、yielded | [razeField、settleFields](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L691-L752) |
| `camp.upkeepShort`、`camp.transportAmbushed` | 营地维护缺粮（campId/day/due/paid/short）、运输遇袭损耗（sourceCampId/targetCampId/lost） | [settleCampUpkeep](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L453-L475)、[CampFoundationFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js) |
| `logistics.consumed` | campId、armyId、entries、fromCamp、fromArmy | [consume](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L1006-L1031) |

### 触发器事件

VehicleSystem、VehicleLogisticsSystem、MannedStructureAdapter 的 onEvent 回调由示例侧 [trigger](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L254-L270) 加前缀后 `triggerSystem.fire` 直接进触发器：`vehicle.mount`/`vehicle.dismount`/`vehicle.vehicleDestroyed`；`vehicleLogistics.cargoTransferred`/`horseTravelCommitted`/`horseRefed`/`cargoVehicleDestroyed`/`ladderBurned`/`catapultAssembled`/`catapultFired`；`mannedStructure.mannedStructureRegistered`/`…Unregistered`/`…Destroyed`/`…Restored`。PassTariffSystem 的 `pass.tariffCollected`/`pass.tariffSettled` 经 ArmyOrderSystem 的事件通道转发。

### 内部回调（非总线）

- RescueSystem 的 `rescueStarted`/`rescueStageAdvanced`/`rescueResolved` 只进 RescueObjectiveView 与命令返回值（[S03S14BattleCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S14BattleCoordinator.js#L278-L290)）。
- ConvoySystem 的 onLootDrop 掉落投影回调；PlayerConvoyFlow 经 combatSystem.addDamageListener 接收伤害并驱动燃烧/击毁。

### 消费的领域事件

无按事件名订阅。事实经注入回调接收：装配器在 afterScene 阶段轮询押运队到达（[convoyMarch](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2540-L2571)）；SceneArmyOrderFlow 在日切驱动账本（settleDay/settleFields/settleCampSpoil）、关税结算与围城回合（[_settleSupplyMoraleIfNeeded](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L923-L964)）。

### 对外命令与入口方法

全部经命令网关提交（场景装配器 [registerCommandHandler](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2051-L2056)）：

| 入口 | 命令 | 说明 |
|---|---|---|
| 配给（[_registerSupplyCommands](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1878-L1904)） | supply.open、supply.requisition、supply.cancel | UI 与触发器共用同一入口 |
| 押运（[_registerConvoyCommands](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1910-L1939)） | convoy.assemble、convoy.load、convoy.dispatch、convoy.order、convoy.resolveAmbush、convoy.recover、convoy.unload | unload 的 personal 目标在此解析玩家背包 |
| 粮草账本（[_registerWarLogisticsCommands](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2185-L2392)） | army.supply.deposit、army.supply.withdraw、army.raze、army.razeField、army.forage、army.regroup、army.escortConvoy | 成功后同步黑板 warState.logistics |
| 救援与载具 | rescue.command、vehicle.command | 标准动作经 DomainCommandService 转交 [SanguoDomainCommandFacade](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L61-L165) 的 operation 路由到剧情协调器 |
| 直连方法（不走命令） | VehicleSystem.mount/dismount；VehicleLogisticsSystem.transfer/transferBatch/recordHorseTravel/refeedHorse/destroyCargoVehicle/burnLadder/assembleCatapult/fireCatapult | 由 game.story 场景流程直接调用，写检查点经注入的 createCheckpoint |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 物品、背包与掉落 `items` | 上游 / 下游 | CargoComponent 继承 InventoryComponent；配给入包、押运装卸、载具货舱转移全部经 InventoryTransactionService 提交并带 operationId |
| 军团与大地图战争 `war.army` | 上游 / 下游（双向） | war.army 提供军团单位与 armyStates，本上下文的 FoodLedgerSystem 是其后勤账本：装配时经 [createArmyLogisticsAdapter](file:///d:/yijian18-engine/src/core/scene/WarLogisticsAdapters.js#L58-L97) 读初始编制、结算后回写 supply/morale/manpower；SceneArmyOrderFlow 日切调用账本与围城推进 |
| 建设与城镇治理 `town` | 上游 / 下游 | 城池归属/日结/税收归 town；SupplySystem 经 readCities/commitCities 适配器读写城库，army.raze 的城池粮仓目标按 locationStates 快照写回；MannedStructureAdapter 被 S10 建造流与营地基建流消费 |
| 大地图与行军 `world.map` | 上游 / 下游 | EncounterResolver 与关税消费 WorldRouteLayer 的节点/边/归属/shortestPath；自动输送的粮道三态（open/threatened/cut）经 [createAutoResupplyAdapter](file:///d:/yijian18-engine/src/core/scene/WarLogisticsAdapters.js#L119-L149) 由路由层判定 |
| 场景运行时 `scene.runtime` | 宿主 | 装配器创建并登记全部系统（gameplay.supply/convoy/vehicle/vehicleLogistics/mannedStructure 等登记项）、命令处理器与 gameplay.warLogistics 快照提供者；convoyMarch 挂 afterScene 钩子 |
| 命令、事务与事件总线 `command.transaction` | 事务通道 | supply.*/convoy.*/army.* 场景命令与 rescue.command/vehicle.command 经命令网关提交；领用单与押运另有系统内 operationId 幂等账（与操作账本互补而非重复） |
| 存档与快照 `save` | 上游 / 下游 | 四本账镜像进黑板 warState.logistics（随 checkpoint.warState 落盘）；场景载具与车辆日志进区块动态状态 vehicleStates；救援与玩家运输车进场景快照 |
| 任务、触发、教程与对话 `narrative` | 领域事件 | supply.*/convoy.*/army.* 应用事件供任务与触发器消费；当前示例内容尚未为这些事件编排触发器 |
| 战斗与技能 `combat` | 上游 / 下游 | 运输车被击毁由战斗伤害回调驱动（含火伤点燃）；投石车开火经 fireCatapult 的 execute 注入战斗表现；载具武器操作归 combat 的 VehicleWeaponSystem |
| ECS 内核 `ecs` | 上游 / 下游 | CargoComponent/RiderComponent/VehicleComponent 由 EntityFactory 组装；本上下文是 ecs 的上游之一 |
| AI 与行为 `ai` | 上游 / 下游 | VehicleSystem 用 ControllerComponent/ControllerKind 转移与恢复乘员控制权 |
| UI 框架 `ui.framework`、输入与平台适配 `input.platform` | 上游 / 下游 | CargoTransferView/RescueObjectiveView/SupplyStatusBar 继承 UIElement；CargoTransferView 用 InputHints 与手柄导航读取器 |
| 三国张角剧情场景流程 `game.story` | 下游 | S02ArmyRescueFlow（玩家运输车、军营面板）、S03S14BattleCoordinator（救援）、S10ConstructionFlow/CampFoundationFlow（有人建筑）、S11S14SceneFlow（S11 马车/S12 云梯/S14 投石车）消费本上下文 |

## 6. 数据契约

**定义**

- 规范模型 `CONVOY_SCHEMA`（模型 id `convoy`，[CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L184-L196)）：`id`、`name`、`vehicleRef`（必填）、`escort`、`speed`、`cargoCapacity`、`tags`，约束 library.json 的 convoys 条目。
- 工程键 `supply`（[game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L756-L836)）：`quotaMode`、`quotaRefresh`、`quotas[].{rank,daily{food,wood,iron,herb}}`、`cityModifiers`、`carryLimits.personalMaxWeight`、`ambush`（ConvoySystem 的伏击与损失参数）、`firstConvoySafe`、`resourceItems`、`resourceWeights`、`playerFactionId`、`alliedFactionIds`。
- 工程键 `logistics`（[#L3153-L3268](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L3153-L3268)）：`personDayFactor`、`moraleDrain`、`desertion`、`campStorage`、`campSpoil`、`raze`、`forage`、`regroupWindowDays`、`maxCatchUpDays`、`storageSpoilPerDay`、`supplyYieldScale`、`aiSupplyEfficiency`、`autoResupplyFromCamp`；种子数组 `camps[]`（campId/level/stock/ownerArmyId/ownerFactionId/position/sceneId/entryPosition/settlementId）与 `fields[]`（fieldId/dailyYield/ownerFactionId/targetCampId）。
- 工程键 `rescues`（[#L1275-L1292](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L1275-L1292)）：4 条 `$ref` 引用 config/rescues/*.json；条目字段 `id`、`battleId`、`duration`、`allowedModes`、`targetEntityId`、`evacuationRef/evacuationRadius`、`followDistance/followMaxDistance/followOffset`、`stages[].{id,objective}`、`costs`。
- 内容库 `vehicles`（5 条，[library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L3403-L3542)）：`vehicleType`（cart/horse/ladder/catapult）、`seats[].{id,role,offset,weapon}`、`cargo{capacity,maxSlots}`、`consumption{distancePerFood|distancePerForage,…}`、`logistics` 初始态、投石车的 `assemblyRequirements`/`fireCosts`；内容库 `convoys`（1 条 convoy.light_cart）：`vehicleRef`、`escort{count,ref}`、`speed{base,loadedMultiplier}`、`cargoCapacity`。

**运行时状态**

- 黑板 `warState.logistics`（存档正式落点，随 checkpoint.warState 落盘）：`{schemaVersion:1, foodLedger, cityAdmin, battleSettlement, reputation}`（[WarLogisticsSnapshot.js](file:///d:/yijian18-engine/src/core/scene/WarLogisticsSnapshot.js#L25-L38)）；foodLedger 段 = armies/camps/fields/supplyBalance/scatteredPool/appliedOperations（[serialize](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js#L1035-L1045)）。
- 场景快照：`rescueState`（RescueSystem.serialize，[SanguoSceneStateFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L108)）与 `playerConvoys`（[#L109](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L109)）；区块动态状态 `vehicleStates` + 载具操作账本（SceneVehicleRuntime.capture/validate 与 [SanguoWorldRuntimeCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js#L491-L556) 的采集/合并/恢复）。
- 快照提供者键：`gameplay.warLogistics`（required:false，[注册点](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2616-L2648)；快照时镜像到黑板，恢复时优先读黑板）。
- 预留未接线：SupplySystem 的领用单/额度与 ConvoySystem 的押运队都提供 serialize/captureRuntime，但产品存档链中没有调用方；demo 亦未使用 supply.open/requisition。一次性剧情事实（救援完成等）按惯例走 state.transaction/storyState，不在本上下文。

**创作文档**

没有专属编辑器。vehicles/convoys 是内容库类别（归 library.json，由内容库编辑器维护），supply/logistics/rescues 是项目 JSON 顶层键；未核实编辑器是否为这些类别提供专属表单。

## 7. 扩展点

1. 新增一类载具：在 library.json `vehicles` 加条目（vehicleType、seats、cargo、consumption）；场景在 gameplay.vehicles 声明 `{id, markerId, …}` 由 [SceneVehicleRuntime.ensure](file:///d:/yijian18-engine/src/core/scene/SceneVehicleRuntime.js#L37-L70) 生成，或剧情经 `vehicle.command` 操作；载具物流字段在 VehicleComponent 构造函数归一。
2. 新增押运模板：library.json `convoys` 加条目；模板经装配时注入的 resolveTemplate（从 registries.convoys 取，[SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L303-L314)）被 ConvoySystem 读取。
3. 新增配给额度档：game.project.json `supply.quotas` 加 `{rank, daily}` 档位；额度修正调 `cityModifiers`；资源↔物品映射扩 `resourceItems`。
4. 新增军营/粮田：`logistics.camps`/`logistics.fields` 加种子（装配器 [L1219-L1235](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1219-L1235) 幂等注册），运行时也可调 registerCamp/registerField；消费入口为 army.supply.deposit/withdraw 与 army.escortConvoy。
5. 新增救援关卡：写 config/rescues/*.json 并在 `rescues` 键 `$ref`；定义由剧情协调器装载（[S03S14BattleCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S14BattleCoordinator.js#L66-L79)），经 rescue.command 驱动；字段合法性由 RescueSystem._validateDefinition 校验。
6. 调整遭遇与围城公式：worldLogic.combat 覆盖 [DEFAULT_COMBAT](file:///d:/yijian18-engine/src/systems/world/EncounterResolver.js#L37-L80) 的键，worldLogic.siege 覆盖围城限期（cityDays/passDays）；遭遇类别固定为 field/city/pass 三种。
7. 新增军需命令：在装配器 _registerSupplyCommands/_registerConvoyCommands/_registerWarLogisticsCommands 中 register；或复用 rescue.command/vehicle.command 在 SanguoDomainCommandFacade 路由表加一行 operation。

## 8. 不变式与红线

- 货物只存一份：领用单→货舱→目标容器之间只经 InventoryTransactionService 转移，不手写库存（[ConvoySystem 文件头](file:///d:/yijian18-engine/src/systems/ConvoySystem.js#L18-L22)）。
- 所有跨容器写操作带 operationId 幂等；FoodLedger 另有 settledDay/spoiledDay 防重复日结、读档补算上限 maxCatchUpDays=7 天；操作账本快照截尾保留最近 500 条。
- 断粮护栏：前 startDay（3）日只掉士气不减员；逃散率从 baseRate 逐日 +rateStep 封顶 maxRate（8%）；兵力地板 floorRatio 30%；剧情军团可用 noDesertion 豁免。断粮锁（`starved`）经 `ArmyOrderSystem.canIssueOrder` 统一拦截 `unit.order` 与直接 `issueOrder`（未注入钩子不拦截），只锁进攻与非己方补给点行军，不锁撤退/回仓。
- 日结纯算术：实时帧不算粮，消耗/士气/逃散只在日切结算一次；账本无实体、无寻路（FoodLedgerSystem 只读写 supply/morale/manpower，外部资源经注入回调 `resolveForageSource` 等原子处理）。
- 货损与押运双口径边界（20 文档 §3.3）：玩家实体运输车统一走 `PlayerConvoyFlow` + `ConvoyCargoLoss` 整车总量口径（击毁 30~60%/烧 90~100%，整车保底 1 件）；`ConvoySystem` 抽象押运表（胜 0/逃 30%/败 50%/车毁 100%，50% 掉落 + 25% 限时 2 日追回）仅在未接产品存档链的领用单押运链保留。
- 反虚空粮红线（20 文档 §3.2 / §4.1）：`army.forage` 未注入 `resolveForageSource` 一律拒绝（`forageSourceUnavailable`），同 `operationId` 幂等优先于状态/日限判断，仅实抢到时扣声望（民心在来源回调内随扣粮一次 `commitCities` 落盘）；无仓军团 `autoResupply` 只能经 `supplyFromReachableSource` 从 `evaluateSupplyLane` 的 `supplyNodeId` 真实源仓按粮道系数划扣，未注入或 `cut` 时返回 0，绝不 `return quota` 凭空发粮；自建仓/车队划扣仍保留「自建仓免粮道」，UI 明示反制为焚仓/截车。
- 净粮流监控口径（`supplyBalance`）：`{ day, produced, consumed, spoiled, destroyed, transferred }`——`net = produced - consumed - spoiled - destroyed`，`transferred`（autoResupply 送达 + forage 实抢）不进净额；所有累加前经 `_ensureBalanceDay` 翻日；`consumed` 只记实际吃掉量，车毁损失在掉落确认生成后才记 `recordDestruction`。
- 仓储损耗（`campSpoil`，2026-12-30 仓容比例口径）：`{ baseRate: 0.0005, midThresholdRatio: 0.5, extraRate: 0.0015 }`——库存不超过本仓容量 50% 部分只吃基础损耗（0.05%/日），超过半仓部分追加 extraRate（该段合计 0.2%/日）；专用粮仓按各自 `capacity` 计算、通用散粮按通用池容量计算；随身粮 `storageSpoil` 与 `campSpoil` 均保留 3 位小数扣减（不 floor 成整数 0）。保护粮仓 L1 6000 斗真可支撑千人军团约 2 个月。
- 粮仓与通用仓分离（2026-12-30 最终共识）：
  - **粮仓（专用粮仓建筑，台账 `FoodLedgerSystem.granaries`）**：每座粮仓 `{ id, campId, level, capacity, food, siteId, spoiledDay }` **只存粮、纯按斗数不按格子**；单座容量只由自身等级决定（L1 6000 / L2 12000 / L3 30000，表外每级 +12000，**不设 max 封顶、不叠座数 bonus**）；新建走营建菜单「粮仓」（`construction.camp.granary`，**40 木 10 铁**）选址空位施工，完工对账 `syncCampGranaries` 自动登记 L1 空粮仓（初始 food=0），建筑损毁销账余粮记 `destroyed`；**原位升级 `upgradeGranary`** 扣方案 A 材料（L1→L2 **120木20铁**、L2→L3 **300木40铁**）保留原存粮，需 `consumeGranaryCosts` 原子扣料成功（未注入拒绝白嫖）。
  - **2026-12-30 模块 21 最新口径（取代上方散粮兜底池表述）**：城池/营地/要塞/关隘粮仓统一为**纯数值无格子**（对外 `getHostGranaryStats` 合并为单一数值）；粮仓是库存粮唯一真源，`camp.stock.food` 与 `city.resources.food` 为自动刷新的**只读镜像**（镜像不另存粮、不单独计仓储损耗）；**草料可入粮仓且享独立半量额度**（`forageCapacity = floor(capacity×0.5)`，不挤占粮食容量），消耗链为 **①可达据点粮仓（粮/草）→ ②通用仓物品 `camp-stash`（1件=1斗/1束折算） → ③运粮车/运货车货舱物品 → ④背包物品**（粮仓不存在或为 0 自动向下折算；铜钱军饷走 `ledger` 数字池的库钱/通用仓→车→背包；①②层受补给可达性护栏约束，断粮道 `cut` 或脱离覆盖时从车起扣）。物品级粮仓存取走 `granary.deposit / withdraw` 从背包/通用仓实物转入转出。详见模块 21。
- 军功兑换节流（P29/A1，`MilitaryMeritSystem`）：单向不可反兑不变；当日军功消耗 ≤`dailyBaseQuota`(100) 按 50:1、100~`dailySoftCap`(300) 部分按 `overflowRate`(20:1)，超当日剩余硬顶额度整笔拒兑（`exchangeDailyCapReached`）；同 `operationId` 幂等重放优先于余额/日额度判断，`applyGrant` 失败不占日额度；`meritExchangeDay` 随快照入档按日翻日。
- 粮食紧缺报价（P30/B1，2026-12-30 模块 21 农时阈值）：唯一报价点在 `ReputationSystem.quote`（不在各商店/子系统内重复乘算；另有命令网关 `pricing.quote` 入口）。仅 `buy/sell` 粮食类且带 `cityId` 且有 `resolveFoodSupplyDays` 数据源时乘 `clamp[0.8,2.5]` 紧缺系数（按 `days` **45/15/5** 纯阈值分档 0.8/1.0/1.5/2.5，数据源与 P13 同源 = 粮仓总粮 ÷ 人口日耗）；玩家卖价最终硬夹不超过 `basePrice × sellPriceCap(×3)`。不启用未接示例运行链的 `ShopSystem`。
- EncounterResolver 的 detect/resolve 不写 armyStates；围城战报上限 60 条；围城期 issueOrder 由 war.army 锁定。
- 关税与城池常规税收严格分离：toll 唯一累计点，settle 只返回 transfers，写城由调用方单点执行（防双算）。
- 载具读档严格校验：vehicleType 不符、hp 越界、destroyed 与 hp 不一致、席位集合不符、乘员重复一律拒档（[validateSerialized](file:///d:/yijian18-engine/src/ecs/components/VehicleComponent.js#L143-L200)）；货舱恢复溢出整体回滚（cargoRestoreOverflow）。
- CampStockContainerAdapter 只开放军粮 food（走军团随身粮口径）与背包 wood/iron，其余资源显式拒绝，防止资源凭空增减（[文件头](file:///d:/yijian18-engine/src/core/scene/CampStockContainerAdapter.js#L13-L23)）。
- 幂等键的 boot nonce：军营容器适配器用启动随机 nonce 生成 operationId，避免读档后序号重置撞上旧账本。
- 规模上限：ConvoySystem 车队 Map 裁剪终态车队（maxConvoys 128）、操作 Map 256；日结军团数量级为数十、单次毫秒级（规格 09 的护栏，代码按纯算术实现）。
- 运输车击毁时掉落生成失败则恢复存活重试（不执行货损），保证「先掉落后清舱」的原子性（[destroyCart](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/PlayerConvoyFlow.js#L371-L422)）。

## 9. 相关规格与规则文档

- [20-supply-deflation-remediation.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/20-supply-deflation-remediation.md)：2026-12-29 粮道与通缩补漏（第一、二、三批全部已落地，含 P29=A1 军功兑换节流、P30=B1 紧缺城粮价系数）。本文件涉及的断粮锁、forage、货损/载量、净粮流与 campSpoil 口径均以 20 文档与代码为准。
- [02-supply-escort.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/02-supply-escort.md)：领用/押运/被抢的规则与状态机（§3、§4）、命令接法（§6.1）。其押运损失表仅属未接产品存档链的 `ConvoySystem` 抽象链；玩家实体运输车以 `ConvoyCargoLoss`（20 文档整车总量口径）为准。
- [09-food-logistics-economy.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/09-food-logistics-economy.md)：日耗/断粮四档/逃散/烧掠的数值骨架（§3）与状态机、命令、事件（§5）；粮耗 ×0.8 与装备耐久联动见 §5.6。
- [spec.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/spec.md)：体系总纲的单一事实源表与「禁止旁路」（UI→command→System）约束。
- [m4-implementation/spec.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/m4-implementation/spec.md)：EncounterResolver 与 PassTariffSystem 的设计依据（文件头注释引用其 §6/§7/§8.3）。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 16 节「大地图围城制」是 SiegeState 的裁定来源；第 13/14 节的军团 id 单匹配约束 WarSupplyLedger.resolvePlayerArmyId 的解析顺序。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md) 与 20-save 文档：军需账本存档落点（D3、批次 2，另见 [wiring-implementation/tasks.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/wiring-implementation/tasks.md)）。
- [map-scene-mapping-design.md](file:///d:/yijian18-engine/.trae/documents/map-scene-mapping-design.md)：§5-④ 行军边结算，FoodLedgerSystem.marchCost 的口径来源（路面系数 × 路程折算天数）。

<!-- AUTO-INVENTORY:START -->
### 模块清单（23 个，8,670 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [PlayerConvoyFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/PlayerConvoyFlow.js) | 823 | PlayerConvoyFlow | spawnCart, spawnHorse, consumeHorse, settleForageDay, setMode, orderCartMove, pickAt, igniteCart … | 战马（购马入口生成；闲置无骑手时计入牵引计数） |
| [WarSupplyLedger.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/WarSupplyLedger.js) | 82 |  |  | B4 战争物资账 |
| [CampStockContainerAdapter.js](file:///d:/yijian18-engine/src/core/scene/CampStockContainerAdapter.js) | 235 | CampStockContainerAdapter | getCamp, exportItems, loadItems, nextOperationId, buildSnapshot, transfer, transferWithInventory | CampStockContainerAdapter - 军营粮草容器（M9 9B）与 CargoTransferView 的接线适配器 |
| [SceneVehicleRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneVehicleRuntime.js) | 347 | SceneVehicleRuntime | disposeScene, disposeAll, resolveInventoryOwnerId, validate, restore, dispose | canonical 场景载具的实体、命名空间快照与原子恢复运行时 |
| [WarLogisticsAdapters.js](file:///d:/yijian18-engine/src/core/scene/WarLogisticsAdapters.js) | 187 |  |  | WarLogisticsAdapters - 军需体系（M6/M7/M9）的纯适配器工厂 |
| [WarLogisticsSnapshot.js](file:///d:/yijian18-engine/src/core/scene/WarLogisticsSnapshot.js) | 89 |  |  | WarLogisticsSnapshot - 军需体系存档落点（checkpoint.warState.logistics） |
| [CargoComponent.js](file:///d:/yijian18-engine/src/ecs/components/CargoComponent.js) | 108 | CargoComponent<InventoryComponent> | getItemCountTotal, getAvailableCapacity, addItem, serialize, validateSerialized, deserialize | 载具独立货舱 |
| [RiderComponent.js](file:///d:/yijian18-engine/src/ecs/components/RiderComponent.js) | 54 | RiderComponent<Component> | serialize, deserialize | 乘员组件 —— 记录该实体当前驾乘的载具与席位（§14.3 驾乘关系） |
| [VehicleComponent.js](file:///d:/yijian18-engine/src/ecs/components/VehicleComponent.js) | 221 | VehicleComponent<Component> | findFreeSeat, getSeat, occupySeat, releaseSeat, hasDriver, getRiders, takeDamage, serialize … | 载具组件 —— 战马/战车/八床弩等（§14.3） |
| [ConvoyCargoLoss.js](file:///d:/yijian18-engine/src/systems/ConvoyCargoLoss.js) | 67 |  |  | 运输车货物损失（2026-12-08 用户裁定） |
| [ConvoySystem.js](file:///d:/yijian18-engine/src/systems/ConvoySystem.js) | 959 | ConvoySystem | assemble, bindCargo, load, loadCargoDirect, dispatch, setOrder, resolveAmbush, recover … | 通用押运领域系统 |
| [FoodLedgerSystem.js](file:///d:/yijian18-engine/src/systems/FoodLedgerSystem.js) | 1227 | FoodLedgerSystem | registerArmy, getArmy, bindArmySettlement, getArmySettlement, queryDays, canIssueStrategicOrder, settleDay, settleCampUpkeep … | FoodLedgerSystem - 粮草与后勤经济（模块 9 · M9） |
| [MannedStructureAdapter.js](file:///d:/yijian18-engine/src/systems/MannedStructureAdapter.js) | 182 | MannedStructureAdapter | registerStructure, unregisterStructure, isMannedStructure, getSeats, mount, dismount, routeIntent, syncStructure … | 有人建筑到 VehicleSystem 的薄适配层 |
| [RescueSystem.js](file:///d:/yijian18-engine/src/systems/RescueSystem.js) | 297 | RescueSystem | reset, start, completeStage, fail, serialize, validateSerialized, deserialize | 通用救援状态机 |
| [SupplySystem.js](file:///d:/yijian18-engine/src/systems/SupplySystem.js) | 631 | SupplySystem | open, requisition, cancel, transitionOrder, getOrder, listOrders, captureRuntime, restoreRuntime … | 通用军需配给领域系统 |
| [VehicleLogisticsSystem.js](file:///d:/yijian18-engine/src/systems/VehicleLogisticsSystem.js) | 577 | VehicleLogisticsSystem | transfer, transferBatch, recordHorseTravel, refeedHorse, destroyCargoVehicle, emitCargoVehicleDestroyed, burnLadder, assembleCatapult … | 载具运输、耗粮、摧毁与攻城资源的原子领域服务 |
| [VehicleSystem.js](file:///d:/yijian18-engine/src/systems/VehicleSystem.js) | 256 | VehicleSystem | registerVehicle, unregisterVehicle, mount, dismount, releaseRider, update, onVehicleDestroyed, routeIntent | 载具系统（§14.5）—— 只管驾乘关系与 intent 路由，不重写移动/战斗 |
| [EncounterResolver.js](file:///d:/yijian18-engine/src/systems/world/EncounterResolver.js) | 1213 | EncounterResolver | detect, resolve, resolveRaid, beginSiege, resolveSiegeDay, toBattleResult | EncounterResolver - 大地图遭遇探测与公式结算（模块 4 · 4C） |
| [PassTariffSystem.js](file:///d:/yijian18-engine/src/systems/world/PassTariffSystem.js) | 197 | PassTariffSystem | collect, settle, serialize, restore | PassTariffSystem - 关隘关税（模块 4 · 4C） |
| [SiegeState.js](file:///d:/yijian18-engine/src/systems/world/SiegeState.js) | 329 |  |  | SiegeState - 大地图围城/对峙阶段（纯函数模块，2026-12-03 用户裁定） |
| [CargoTransferView.js](file:///d:/yijian18-engine/src/ui/CargoTransferView.js) | 369 | CargoTransferView<UIElement> | open, setSnapshot, close, setBusy, handleInput, render | 只消费库存/容器快照并发出命令；领域事务由场景和注入的库存服务拥有 |
| [RescueObjectiveView.js](file:///d:/yijian18-engine/src/ui/RescueObjectiveView.js) | 93 | RescueObjectiveView<UIElement> | setSnapshot, clear, render | YiJian18-Engine - read-only rescue objective HUD |
| [SupplyStatusBar.js](file:///d:/yijian18-engine/src/ui/SupplyStatusBar.js) | 127 | SupplyStatusBar<UIElement> | setEntries, getEntries, render | 与 FoodLedgerSystem.SUPPLY_STATES 对齐的展示阈值 |

### 代码依赖（按 import 计数）

- 上游：「UI 框架」(3)、「输入与平台适配」(3)、「ECS 内核」(2)、「军团与大地图战争」(2)、「物品、背包与掉落」(1)、「AI 与行为」(1)、「角色、NPC 与实体生命周期」(1)、「战斗与技能」(1)、「效果与状态」(1)、「场景运行时」(1)
- 下游：「场景运行时」(15)、「三国张角剧情场景流程」(12)、「ECS 内核」(5)、「军团与大地图战争」(1)、「UI 框架」(1)

### 内容数据
- 工程字段：supply（object{11}）、logistics（object{21}）、rescues（array[4]）
- 内容库 `vehicles`（6 条）：随军运输车(vehicle.player.supplyCart)、广宗突围战马(vehicle.s11.breakoutHorse)、战马(vehicle.player.warHorse)、下曲阳攻城云梯(vehicle.s12.siegeLadder)、最后的伤员马车(vehicle.s14.lastCart)、缺少主梁的投石车(vehicle.s14.catapult)
- 内容库 `convoys`（1 条）：轻车押运队(convoy.light_cart)
<!-- AUTO-INVENTORY:END -->
