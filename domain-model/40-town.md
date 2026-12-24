# 建设与城镇治理（town）

> 层：游戏玩法层｜营建施工（定义校验、材料托管、工期与维修）、建筑实体、营地营建编排（面板、栅栏、建筑前 NPC）与城池内政（日结产出、民心、兵源、围城易主）

## 1. 领域定义

回答「怎么把资源变成建筑」与「建筑建成之后归谁管」两个问题。前者的核心是 [ConstructionSystem.js](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js)：一份营建定义（construction definition）声明造价、工期、熟练度门槛与建成后的生产工位（station），系统负责前置校验、材料托管预扣、工期推进、完成结算与取消退款，全部操作以 `operationId` 幂等。后者的核心是 [CityAdministrationService.js](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js)：城池（city）按日结（settleDay）推进产出、民心（morale）与兵源名额，并提供招募三路径、围城与易主状态机。示例游戏侧由 [CampFoundationFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js) 做营地营建编排，场景差异全部走配置。

**负责**

- 营建领域系统：定义归一化与校验、材料托管、施工进度、维修事务、剧情建筑播种（seed）、结构耐久镜像同步。
- 建筑组件与建筑实体：BuildingComponent（血量/摧毁状态），EntityFactory.createBuilding 的建筑分支。
- 营地营建编排：扎营落成批次、营帐升级链、营建面板数据、锚点选址、栅栏环成圈与调整、工事交互（营门/箭塔/修理/缺口）、营地仓库与后勤容量对账。
- 建筑蓝图（building blueprint）：场景编辑器独立资产类型（营地 L1/L2/L3、城池、要塞、关隘、桥、建筑），按类型+等级线性成长链；`BuildingBlueprints` 负责归一化/校验/前置条件/只读注册表，`BlueprintRuntimeService` 负责按实例中心投影 placement、升级差分（保留未变 live 实体/移除消失项/新增落位）、实例持久化（`storyState.blueprintInstances`）；`CampFoundationFlow` 消费蓝图成本/容量/effects/栅栏/人员并驱动营地升级与跨场景调度。
- 建筑前 NPC（BuildingNpcFlow / BuildingNpcRoles）：征召官补员、收编官收散兵、军府主簿擢升三项业务。
- 城池内政服务与 CITY_SCHEMA 数据契约；营建面板（CampBuildPanel）与城况摘要（CityStateSummaryPanel）两个界面。

**不负责**

- 粮草账本与营地存粮数字账（FoodLedgerSystem，归 logistics）；本上下文只调用其登记/扣减/入库口。
- 工位的配方执行与产出结算（ProductionSystem，归 production）；本上下文只提供 stations 定义与民夫派岗演出。
- 军团「扎营」命令本体与箭塔自动射击结算（ArmyCommandSystem，归 war.army）；本上下文只在完工回调与 registerTower 上衔接。
- 触发器、对话、任务与事实定义的编排（归 narrative）；场景专属施工协调（S01S02SceneFlow、S10ConstructionFlow，归 game.story）。
- 地形动态碰撞通道本体（setDynamicCollider，归 world.scene）；物品转移权威链本体（`item.transfer`，归 items）。

**上游与下游**：上游为 items（材料扣退走 InventoryTransactions 的 batchRemove/batchAdd）、war.army（统兵上限口径、扎营完工回调）、ecs（Component 基类）、ui.framework（UIElement）、world.scene（选址读碰撞多边形、栅栏注册动态碰撞）。下游为 game.story（S02ArmyRescueFlow 等创建并配置本上下文的编排类）、scene.runtime（装配器创建两个系统）、ecs（EntityFactory import BuildingComponent）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 营建（construction） | 把材料变成建筑的施工过程：发起、材料托管、工期、完成、取消、维修 | [ConstructionSystem.js](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L13-L15) | 工程键 `construction` |
| 营建定义（definition） | 施工配方：costs/duration/experience/maxDurability/manned/stations 等，注册时归一化校验 | [registerDefinitions](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L42-L57) | `construction.definitions[]` |
| 工位（site） | 施工地点白名单条目：id、definitionId、sceneId；固定工位一地一建筑，营地实例 `site.camp.<definitionId 后缀>:<n>`（如 `site.camp.arrow_tower:1`）支持同类多栋 | validateSite 注入（[SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L470-L501)） | `construction.sites[]` |
| 营地政令 | 营地面板（CampBuildPanel）政令页：造车/购马/购马具/造箭塔/征兵/训练骑兵/工坊器械占位（M15-7 仅扩展位）；仅营地内可执行；由 `S02ArmyRescueFlow.getDecreeSnapshot / executeDecreeAction` 提供，训练队列 `storyState.cavalryTraining.queue` 入档 | [CampDecreeSnapshot](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js)、[CampBuildPanel](file:///d:/yijian18-engine/src/ui/CampBuildPanel.js) | `storyState.cavalryTraining`、`storyState.s02Camp` |
| 生产工位（station） | 建成后的岗位：kind ∈ craft/forge/repair，挂配方与工位数，由 ProductionSystem 执行 | [_normalizeStations](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L685-L710) | `definitions[].stations[]` |
| 结构（structure） | 营建账本中「已建成/施工中」条目（siteId/definitionId/durability）；ECS 建筑组件是运行时事实源，经 synchronizeStructure 回写镜像 | [synchronizeStructure](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L103-L117) | 存档 `constructionState` |
| 播种（seed） | 剧情前置建筑直接登记为已建成（铁匠铺/工坊/制皮架），幂等、不扣材料、不建检查点 | [seedStructures](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L70-L101) | 运行时 |
| 建筑实体（building entity） | ECS 实体 type `building`，挂 BuildingComponent（hp/destroyed/team/footprint） | [EntityFactory.createBuilding](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L752-L796) | 内容库 `buildings[]` 或施工生成 |
| 建筑前 NPC（building NPC） | 由建筑承载的交互 NPC（征召官/收编官/军府主簿）：placement + interact 绑定 + 改写既有对话数据后覆盖注册 | [BuildingNpcFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcFlow.js#L13-L26) | 工程键 `buildingNpc`、dialogues |
| 营地（camp） | 军团野外据点：粮账营地（campId）+ 营地营建状态 | [registerFieldCamp](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js#L161-L185) | 黑板 `storyState.s02Camp` |
| 城池（city） | 大地图内政单元，静态定义在工程 `worldLocations`（kind=city），运行时动态字段在 blackboard `locationStates`（CITY_SCHEMA 形状 + kind/id）；营地 ≠ 城池，招募营地登记在粮账/内政两条通道 | [setCity](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L273-L289) | `worldLocations` + `locationStates` |
| 栅栏环（fence ring） | 顶点序列（唯一事实源）+ 材质造型 + 门位边集合；段不进存档，由纯函数重新离散化 | [CampFenceRing.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFenceRing.js#L9-L20) | `storyState.s02Camp.fence` |
| 日结（settleDay） | 按日推进：①产出 ②民心 ③兵源（④可选军团补给），以 settledDay 幂等 | [settleDay](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L331-L405) | city.settledDay |
| 建筑蓝图（building blueprint） | 场景编辑器独立资产类型：`id/name/blueprintType/level/requiredResources/capacity/effects/fenceDefaults(含归一化环模板 ringTemplate)/staff/requires/scene(布局+meta.campAnchor/campShape/campRadius)`；同类型同等级唯一、按等级线性成长链（L4 仅预留） | [BuildingBlueprints.js](file:///d:/yijian18-engine/src/core/blueprint/BuildingBlueprints.js) | `config/building-blueprints.json`（经 `game.project.json.buildingBlueprints.$ref` 注入） |
| 蓝图实例（blueprint instance） | 运行时按实例中心实例化的蓝图布局：`storyState.blueprintInstances` 保存 `instanceId/blueprintId/level/sceneId/center/positionDeltas`；升级按 placement 签名差分，锚点被占螺旋挪位；`scene.meta.hostScene` 声明稳定 placementId 仅宿主场景使用，其他场景用 `bp:<instanceId>:<key>` | [BlueprintRuntimeService.js](file:///d:/yijian18-engine/src/core/blueprint/BlueprintRuntimeService.js) | `storyState.blueprintInstances` |
| 营地升级（camp upgrade） | 营地等级 L1→L2→L3（L4 预留）：从营地仓扣蓝图成本，缺口可单趟/一键调度/自动循环/紧急远程调拨（扣运费，运输有遇袭风险）；升级先落粮账等级与容量，再套用蓝图实例差分与模板等级事实门；扣费/运费幂等 | [requestCampUpgrade](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js) | 粮账 camp.level/capacity + `storyState.blueprintInstances` + `storyState.campTransportRoutes` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 营建账本 | ConstructionSystem | 同一 siteId 同时最多一个 pending 或一个 structure；施工前置固定顺序「占用→熟练度→材料→工具→位置」，任一步失败不扣材料；全部操作以 operationId+指纹幂等 | [start](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L221-L321) |
| 施工中（pending） | ConstructionSystem 内部条目 | 开工即托管材料，取消/中断全额退款；工具按 instanceId 独占预约，完成时耐久 −1、归零按 toolBroken 取消退款；紧急施工（城损 >0.5）工期与成品耐久减半 | [_complete](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L416-L463)、[_refundAndClose](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L471-L506) |
| 城池 | CityAdministrationService.cities 条目 | 状态机 NORMAL/UNDER_SIEGE/OCCUPIED；日结以 settledDay 幂等；招募三路径先全量校验再一次性原子扣减；围城禁止输送出城 | [recruit](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L449-L515)、[orderTransport](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L530-L548) |
| 营地营建状态 | storyState.s02Camp（黑板节点） | fence 顶点序列是唯一事实源（顶点 ≥3、相邻间距 ≥24px、环始终闭合）；buildings 以 siteId 记位；损毁记 breaches/gateOpen 供读档对账重建 | [_setCampState](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js#L470-L479)、[validateVertices](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFenceRing.js#L61-L70) |
| 建筑蓝图注册表与实例 | BuildingBlueprintRegistry / BlueprintRuntimeService | 同一 `blueprintType+level` 唯一；升级差分不重建未变 live 实体；实例所属 `sceneId/center` 不随跨场景操作漂移；蓝图 placementId 稳定仅限宿主场景 | [BuildingBlueprints.js](file:///d:/yijian18-engine/src/core/blueprint/BuildingBlueprints.js)、[BlueprintRuntimeService.js](file:///d:/yijian18-engine/src/core/blueprint/BlueprintRuntimeService.js) | `config/building-blueprints.json`、`storyState.blueprintInstances` |
| 建筑实体 | Entity + BuildingComponent | takeDamage 是纯状态改动，演出与触发由外部结算；摧毁后 destroyed=true 不再承受伤害 | [takeDamage](file:///d:/yijian18-engine/src/ecs/components/BuildingComponent.js#L65-L70) |
| 建筑前 NPC 会话 | BuildingNpcFlow._active | 执行顺序 preview→spawn→扣减（takeScattered/consume）→submit 事实；任一步失败整体回滚（实体退回、散兵放回、粮草退款），失败只写话术不改状态 | [BuildingNpcRoles 各 execute](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcRoles.js#L82-L126) |

## 4. 领域事件与命令

**发布的领域事件**（经构造注入的 onEvent 回调交场景桥接）

| 事件 | 载荷要点 | 发送位置 |
|---|---|---|
| `construction.constructionCompleted`、`construction.constructionCancelled` | siteId、definitionId、operationId、structure；写入事件账本，由触发器消费 | [ConstructionSystem L456/L499](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js#L416-L506) |
| `constructionStarted`、`constructionCompleted`、`constructionCancelled`、`constructionRepaired`、`constructionRepairRolledBack` | 回调形态；场景转成 `construction.*` 触发器事件（补 siteId） | [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L459-L469) |
| `city.productionSettled`、`city.moraleChanged`、`city.recruitPoolUpdated`、`city.famine`、`city.recruited`、`city.siegeStarted`、`city.siegeLifted`、`city.captured`、`city.transportDispatched` | cityId、day、变化前后值；经 publishApplicationEvent 成为提交后应用事件（示例工程未装配 cityAdmin，当前无消费方） | [_emit](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L659-L666) |
| `armyCampLaid` | {x, y}；营地落成剧情事件（campLaidEvent 可配置），在触发器应用事件白名单中 | [CampFoundationFlow L210-L214](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js#L210-L214) |
| `army.raidResolved` | 模块 15 劫掠结算（由 SceneArmyOrderFlow 发）：unitId/nodeId/gains/reputationDelta/day；产出资源入账，村镇进入 `warState.villageRaids` 冷却 | [SceneArmyOrderFlow._resolveRaidEncounter](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js) |

`constructionProgress` 在 update 工期推进中每帧触发，属进度回调，不列。

**消费的领域事件**

- 触发器监听 `construction.constructionCompleted`（triggers.json 的庇护所链）与 `armyCampLaid`。本上下文的模块自身不按事件名订阅：营帐升级由 `construction.command` 驱动，营地落成由军团命令完工回调 handleCampCompleted 驱动。

**对外命令与入口方法**

| 入口 | 方法/命令 | 说明 |
|---|---|---|
| 标准动作 `construction.command` | definitionId + operation（construction.start.s01/s02/s06/s10） | 经命令网关与 DomainCommandService，由 [SanguoDomainCommandFacade L148-L151](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L148-L151) 路由到各场景协调器 |
| 编排命令 `scenario.command` | `bnp.interact` / `bnp.execute` | 建筑前 NPC 的打开对话与唯一结算入口（[L138-L139](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js#L138-L139)） |
| 事实提交 `state.transaction` | story.s02.camp.laid/walls、story.s02.barracksTentBuilt、story.bnp.recruit/muster/rank 等 | 经 commandGateway.execute 提交（[_submitFact](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js#L252-L262)、[_submit](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcFlow.js#L465-L478)） |
| 施工（ConstructionSystem） | start、update、cancel、retryRefund、repair、seedStructures、synchronizeStructure | 场景 ticker 逐帧调 update 推进工期（[S01S02SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js#L2444)），终态委托 handleCampConstructionTerminal |
| 城镇内政（CityAdministrationService） | settleDay、recruit、relief、applyMoraleChange、orderAttack、orderTransport、transfer、beginSiege、liftSiege、captureCity | 状态自带于服务，由调用方写回黑板 |
| 营地营建（CampFoundationFlow） | toggleBuildPanel、startBuildPlacement、startFencePlacement、enterFenceAdjust、confirmBuildMode、cancelBuildMode、handleInteract、reconcileCampBuild | 营建面板回调与世界输入的唯一入口 |
| 建筑蓝图/营地升级（CampFoundationFlow / BlueprintRuntimeService） | getCampUpgradeSnapshot、requestCampUpgrade、requestCampUpgradeTransport、requestCampUpgradeEmergencyRemote、requestCampManualTransportForUpgrade、setupCampUpgradeAutoRoute、applyCampLevelByBlueprint、instantiate、upgradeInstance、removeInstance | 营地升级、跨场景调度、蓝图实例化/差分/移除；命令路由 `camp.upgrade*`、`camp.transport.*`、`blueprint.instantiate/upgrade/remove` |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| command.transaction | 事务通道 | 营建命令、建筑 NPC 结算与营地剧情事实经命令网关提交；ConstructionSystem 另有独立的 operationId 幂等表，检查点经 createCheckpoint 注入 |
| logistics | 上游 / 下游 | 营地登记与存粮（registerCamp/addCampStock）、建筑 NPC 扣粮（preview/consume/takeScattered）都在粮草账本；脚夫矿线与容量对账只是编排 |
| items | 上游 / 下游 | 材料托管与退款走 InventoryTransactions；营地仓库是 InventoryComponent 容器，存取走 `item.transfer` 权威链 |
| production | 上游 / 下游 | 营建定义的 stations 是 ProductionSystem 的工位来源（resolveStation）；营地民夫派岗与就绪工单入库由 CampFoundationFlow 编排 |
| war.army | 上游 / 下游 | 军团「扎营」命令完工回调 handleCampCompleted；箭塔登记 ArmyCommandSystem.registerTower；招募容量与 CompanionSquadSystem 同口径（同屏上限与可统兵取小） |
| ecs | 上游 / 下游 | BuildingComponent 归本上下文，由 EntityFactory.createBuilding 组装为 `building` 实体；placement `kind:'building'` 经 PlacementSpawner 到该工厂 |
| world.scene | 上游 / 下游 | 选址校验读 terrain 碰撞多边形；栅栏段/营门经 setDynamicCollider 注册动态碰撞（block + jumpBlock），缺口即摘除 |
| narrative | 领域事件 | 触发器消费 `construction.constructionCompleted`、`armyCampLaid` 与 `state.transaction` 事实；bnp.* 对话数据归对方，BuildingNpcFlow 只改写后覆盖注册 |
| scene.runtime | 宿主 | 装配器创建 ConstructionSystem（[L861](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L861-L875)）与 CityAdministrationService（[L1249](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1245-L1261)），营建存档经 SceneGameplaySnapshotRuntime 采集 |
| game.story | 下游 / 上游 | S02ArmyRescueFlow 创建 CampFoundationFlow 与 CampBuildPanel 并注入全部场景差异配置（[L115-L224](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L115-L224)）；S09RefugeeFlow 装配 CityStateSummaryPanel；S01S02SceneFlow 承担施工 ticker |
| ui.framework | 上游 / 下游 | CampBuildPanel、CityStateSummaryPanel 继承 UIElement，点击契约走 UIClickHandler |

## 6. 数据契约

- 定义：
  - 规范模型 `city`（CITY_SCHEMA，[CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L541-L559)）：必填 id/name/buildingLevel/resources/damageRatio，可选 buildingDamage/morale/damagePausedUntilDay/population/production/settledDay/status。population/production 为可选块，缺失按等级与民心走默认公式，旧数据零改动。
  - 工程键 `construction`（[game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L308-L755)）：`definitions[]`（id/name/costs[{itemId,quantity}]/duration/experience/maxDurability/manned/imageId/requiredProficiency/requiredToolType/stations[]）、`sites[]`（id/definitionId/sceneId 白名单）、maxOperations；熟练度类型 `construction` 配在 `proficiency.types`。
  - 工程键 `buildingNpc`（[L3142](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L3142-L3152)）：recruit/muster/rank 三块单价（foodPerHead/foodPerRank）。
  - 内容库 `buildings[]`（[library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L3543)）：id/name/buildingType（generic/barracks/wall/gate 等）/imageId/width/height/footprint{width,depth}/maxHp/tags；场景 placement `kind:'building'` 引用。
- 运行时状态：
  - 营建存档 `constructionState`（data.game.scene 下）：{schemaVersion:1, structures[], pending[], operations[]}，由 [SceneGameplaySnapshotRuntime.capture](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySnapshotRuntime.js#L17-L28) 采集、restoreFoundations 原子恢复（pending 按 characterId 重绑玩家背包，校验失败拒档）。
  - BuildingComponent.serialize：buildingType/hp/maxHp/team/destroyed。
  - 营地营建：黑板 storyState.s02Camp（buildings 位置表、fence{style,vertices,gates,breaches,gateOpen}）随剧情状态入档；读档/进场由 reconcileCampBuild 幂等重建实体与动态碰撞。
  - 建筑前 NPC：storyState.buildingNpcUnlocked（解锁事实）与 story.bnp.* 事实；士兵实体不入档，spawn 序号 storyState.bnpSpawnSeq 防翻倍。
  - CityAdministrationService.serialize：{schemaVersion:1, cities, camps, playerResources}；城池静态定义在工程 `worldLocations`（kind=city），初始/运行时动态状态在 blackboard `locationStates`（旧档 cityStates 由 GameLoader 迁移），服务未装配时只有黑板一路。
- 创作文档：无专属编辑器。营建定义与工位白名单在项目 JSON 域编辑；内容库建筑走内容库编辑器的 buildings 类别；引用校验在 CandidateRuleValidator（construction.command 的 definitionId 引用检查）。

## 7. 扩展点

新增一种营建建筑（营地营建面板可建）：

1. 在 game.project.json `construction.definitions[]` 加施工定义。`_normalizeDefinition` 校验：costs 非空且每项 itemId/quantity>0、duration ≥0.1、maxDurability ≥1、stations 的 kind ∈ craft/forge/repair 且 id 定义内唯一。
2. 在 `construction.sites[]` 登记 `site.camp.<definitionId 后缀>`（definitionId + sceneId，如 `site.camp.training_ground`）。validateSite 校验场景与定义匹配，并按场景事实门放行（S02 要求 s02CampLaid）。
3. 在 S02ArmyRescueFlow 的 `buildables[]` 加条目（key/definitionId/buildingType/width/height/footprint，可选 controllable+towerCombat、stationId、granary、viaDecree）。CampFoundationFlow 直接消费，`site.camp.<definitionId 后缀>:<n>` 实例自动支持同类多栋，完工按 storyState 位置生成建筑实体；`viaDecree:true`（如箭塔）入口只在政令页出现。训练场 `trainingGround`（construction.camp.training_ground）是政令训练骑兵的前置建筑。
4. 需要生产工位时在定义里写 `stations[]` 并注册对应配方；需要驻军容量/粮仓扩容时给条目标 barracks/granary，`_syncCampCapacity` 自动对账。

其它扩展入口：

- 新增固定工位建筑（剧情驱动）：SanguoDomainCommandFacade 加一行 `['construction.command', 'construction.start.<scene>', …]` 路由，场景协调器实现开工与终态结算（S10 四件套即此模式）。
- 新增内容库建筑（静态摆放）：library.json buildings[] 加条目，场景 placement `kind:'building'` 引用，PlacementSpawner 按 REGISTRY_KEYS 到 EntityFactory.createBuilding 生成。
- 新增建筑前 NPC 业务：BuildingNpcRoles 写一个 role（id/dialogueId/mapPosition/buildView/execute），dialogues 备好含 start/done/cancel 节点的对话，触发器挂 `bnp.interact`/`bnp.execute`，单价配在工程 `buildingNpc`。

## 8. 不变式与红线

- 施工前置顺序固定：占用→熟练度→材料→工具→位置；任何一步失败都不扣材料（源码注释明确「失败不扣材料」）。
- 材料托管与退款对称：开工 batchRemove、取消/中断/工具损毁全额 batchAdd 退款；背包放不下退款时进入 refundPending，等 retryRefund。
- 检查点失败整体回滚：维修事务、营帐升级终态、营地营建终态在检查点被拒时恢复提交前状态（材料/施工/剧情状态三处）。
- 幂等凭 operationId：同 operationId 同参数重放返回上次结果，不同参数拒绝（operationIdConflict）；seedStructures 与营地登记按存在性跳过。
- 建筑组件只做状态：takeDamage 不触发演出或事件，摧毁动作 onDestroyed 是数据化序列交触发系统执行。
- 栅栏环顶点序列是唯一事实源：段实体与碰撞随时可由 CampFenceRing 纯函数重建；顶点 ≥3、相邻间距 ≥24px；营门每环限 gateLimit（2）处。
- 营建选址三重校验：营地半径内（2.5D 椭圆）+ 不落阻挡碰撞多边形 + 与既有工事间距 ≥64px；刻意不做 walkable 校验（源码注释：场景 walkable 非全覆盖，误拒风险大于收益）。
- 招募与结算的原子性：城池招募先全量校验（名额/资源/批次上限）再一次性扣减；建筑 NPC 的生成与扣粮任一步失败即回滚；军团编制人数以实兵为准（story 计数只做镜像，读档不翻倍）。
- CityStateSummaryPanel 只绘制调用方 setSnapshot 的快照，不持有也不修改 Blackboard；CityAdministrationService 的事件消费方异常被吞掉，不影响内政结算。
- 民夫走路走 A* 碰撞寻路，被隔断时原地等待重试（每 2 秒重寻路），不穿墙；战争避难期不派工不运矿，在产工单照常推进。

## 9. 相关规格与规则文档

- [07-town-administration.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/07-town-administration.md)：城镇与内政全模块——§3 数据模型与产出公式、§4 日结流水线、§6 招募三路径与 fromCampId、§7 攻击/输送入口、§8 围城状态机；CityAdministrationService 头注释声明按该文档实现。
- [camp-building-plan.md](file:///d:/yijian18-engine/.trae/documents/camp-building-plan.md)：营地落地 M1 与营建面板/栅栏环 M2 的决策记录（锚点吸附、顶点唯一事实源、多栋实例），CampFoundationFlow 与 CampFenceRing 的设计依据。
- [01-production-forging.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/01-production-forging.md)：`construction.command` + `construction.start.<场景>` 的标准范式与工坊/铁匠建造链。
- [14-s02plus-realignment.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/14-s02plus-realignment.md)：S10 四件套迁营地建造面板、建造入口收敛的后续规划。

<!-- AUTO-INVENTORY:START -->
### 模块清单（14 个，11,019 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BuildingNpcFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcFlow.js) | 555 | BuildingNpcFlow | registerRole, storyState, isUnlocked, unlock, getMapMarkers, interact, execute, resolveCapacity … | BuildingNpcFlow - 建筑前 NPC 交互骨架（场景交互 + 大地图点选共用） |
| [BuildingNpcRoles.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcRoles.js) | 363 |  |  | BuildingNpcRoles - 建筑前 NPC 的三项业务视图与执行器 |
| [CampFenceRing.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFenceRing.js) | 177 |  |  | CampFenceRing - 栅栏环纯函数规划（camp-building-plan.md M2，决策点 2） |
| [CampFoundationFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js) | 4685 | CampFoundationFlow | getCampBlueprint, getCampLevel, isCampUpgradeEmergencyEligible, computeCampTransportFee, getCampUpgradeSnapshot, requestCampUpgrade, requestCampUpgradeTransport, requestCampUpgradeEmergencyRemote … | CampFoundationFlow - 营地落地/营建通用编排（camp-building-plan.md M1/M2） |
| [BlueprintFenceGeometry.js](file:///d:/yijian18-engine/src/core/blueprint/BlueprintFenceGeometry.js) | 1049 |  |  | BlueprintFenceGeometry - 营地栅栏环纯几何（框架层单一来源） |
| [BlueprintRuntimeService.js](file:///d:/yijian18-engine/src/core/blueprint/BlueprintRuntimeService.js) | 601 | BlueprintRuntimeService | getDeclaredPlacementIds, getInstances, getInstance, instantiate, upgradeInstance, removeInstance, mergeInstancePlacementsForScene | BlueprintRuntimeService |
| [BuildingBlueprints.js](file:///d:/yijian18-engine/src/core/blueprint/BuildingBlueprints.js) | 497 | BuildingBlueprintRegistry | list, get, listByType, getByTypeLevel, getNext, getMaxLevel | 建筑蓝图（Building Blueprint）数据模型与只读查询内核 |
| [FenceSpriteDraw.js](file:///d:/yijian18-engine/src/core/blueprint/FenceSpriteDraw.js) | 301 |  |  | FenceSpriteDraw - 2.5D 贴图体积厚度绘制（运行时 EntityRenderer2D、蓝图编辑器预览共用） |
| [BuildingComponent.js](file:///d:/yijian18-engine/src/ecs/components/BuildingComponent.js) | 100 | BuildingComponent<Component> | takeDamage, isAlive, getHpRatio, serialize, deserialize | 建筑组件 —— 城墙/城门/箭塔/兵营等（§14.3） |
| [CityAdministrationService.js](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js) | 670 | CityAdministrationService | setCity, getCity, listCities, registerCamp, removeCamp, settleDay, applyMoraleChange, relief … | CityAdministrationService - 城镇与内政（模块 7 · M7） |
| [ConstructionSystem.js](file:///d:/yijian18-engine/src/systems/ConstructionSystem.js) | 727 | ConstructionSystem | registerDefinitions, getDefinition, getStructure, getPending, getStructures, seedStructures, synchronizeStructure, prepareRepairDraft … | 通用营建领域系统 |
| [CampBuildPanel.js](file:///d:/yijian18-engine/src/ui/CampBuildPanel.js) | 754 | CampBuildPanel<UIElement> | open, close, toggle, containsPoint, handleMouseMove, handleMouseClick, handleInput, render | 顶部页签 |
| [CampSitePanel.js](file:///d:/yijian18-engine/src/ui/CampSitePanel.js) | 429 | CampSitePanel<UIElement> | open, close, containsPoint, handleMouseMove, handleMouseClick, render | CampSitePanel - 扎营选址面板（模态，扎营双入口统一交互的参数/确认端） |
| [CityStateSummaryPanel.js](file:///d:/yijian18-engine/src/ui/CityStateSummaryPanel.js) | 111 | CityStateSummaryPanel<UIElement> | setSnapshot, render | 只绘制调用方提供的领域快照，不持有也不修改 Blackboard |

### 代码依赖（按 import 计数）

- 上游：「世界、地形与移动」(3)、「UI 框架」(3)、「输入与平台适配」(2)、「ECS 内核」(1)、「军团与大地图战争」(1)、「角色成长」(1)、「物品、背包与掉落」(1)
- 下游：「三国张角剧情场景流程」(9)、「场景运行时」(3)、「ECS 内核」(2)、「渲染」(2)、「编辑器基础设施」(1)、「场景编辑器」(1)、「大地图与行军」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `city`（CITY_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`factionId*`(string)、`buildingLevel*`(integer)、`resources*`(object)、`damageRatio*`(number)、`buildingDamage`(object)、`morale`(integer)、`damagePausedUntilDay`(integer)、`population`(object)、`production`(object)、`settledDay`(integer)、`status`(string) |

### 内容数据
- 工程字段：construction（object{4}）、buildingNpc（object{3}）、buildingBlueprints（object{1}）
- 数据文件：config/building-blueprints.json（schemaVersion: number, blueprints: array[8]）
- 内容库 `buildings`（21 条）：铁匠铺(building.s02.smithy)、军械工坊(building.s02.workshop)、弓箭坊(building.s02.bowyery)、箭塔(building.s02.arrowTower)、训练场(building.s02.trainingGround)、征召处(building.s02.recruitPost)、粮仓(building.s02.granary)、粥棚(building.s02.porridgeShed)、城市监狱(building.city.prison)、兵营(building.s02.barracks)、营栅(building.s02.wall)、营门(building.s02.gate)、拒马(construction.s10.barricade)、栅栏(construction.s10.simple_wall)、军帐(building.s10.commandTent)、城墙段(building.city.wall)、城墙段·斜(building.city.wallSide)、城门楼(building.city.gateTower)、市井民居(building.city.house)、关楼(building.pass.tower)、桥面段(building.bridge.deck)
- 内容库 `fenceStyles`（6 条）：木栅栏(wood)、拒马(barricade)、土垒(wall)、石垒(stone)、城墙(cityWall)、城墙·小(cityWallSmall)
<!-- AUTO-INVENTORY:END -->
