# 军团与大地图战争（war.army）

> 层：游戏玩法层｜军团编制（兵种/英雄/军衔/阵型/军队定义）、场景军团指挥与名册（兵力池·士气·姿态）、大地图军令与围城、城战结算

## 1. 领域定义

回答三类问题：一支军队由什么构成、场景里怎么指挥它、大地图上它听什么命令。

**负责**

- 定义层：兵种模板与克制扩面（unitTypes）、英雄（heroes）、军衔（ranks）、阵法内容（formations）、军队编制（armies）的内容契约与装载校验。
- 场景军团指挥：[ArmyCommandSystem](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L13-L30) 姿态机（十档行为）、八阵型站位、语义化意图指令、剧情行军、担架搬运、工程建造与箭塔；[SquadMemberComponent](file:///d:/yijian18-engine/src/ecs/components/SquadMemberComponent.js#L22-L36) 与 [CommandStateComponent](file:///d:/yijian18-engine/src/ecs/components/CommandStateComponent.js#L39-L54) 两个组件；战场指挥轮盘输入流 [SceneArmyCommandInputFlow](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandInputFlow.js) 与轮盘组件 [ArmyCommandWheel](file:///d:/yijian18-engine/src/ui/ArmyCommandWheel.js)（右键/键盘 V/手柄 LB 长按、触屏长按「指挥」按钮呼出；五档/阵型/移动/建造 统一入口，不含 `rescue` 等剧情专用姿态）。
- 军团名册：[CompanionSquadSystem](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L114-L184) 的兵力池（总兵力/后备/同屏上限）、五档指令、士气账本、阵亡补位与入档。
- 大地图战略：[ArmyOrderSystem](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js#L13-L29) 的 armyStates 运行态、军令与 500ms 战略刻、战前部署锁与将令；[SceneArmyOrderFlow](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L13-L26) 的遭遇四选、围城回合、关税与粮尽溃散结算。
- 城战结算：[CityWarSystem](file:///d:/yijian18-engine/src/systems/CityWarSystem.js#L9-L13) 把一份 BattleResult 原子落账；[ArmyProject](file:///d:/yijian18-engine/src/systems/ArmyProject.js#L13-L19) 是军团面板与大地图浮层共用的纯函数投影（含粮道三态、缠斗分界、运输车牵引）。
- 界面：CompanionListPanel（指挥条+阵型条）、LegionPanel（军团面板：军粮/军饷资源行 + 军团单行（旗帜+军团名+总兵力+状态+内联详情开关）+ 可展开军团详情（将领头像卡在最前）——右侧原资源读数与军团徽章条已删除，全部功能由本面板承载）、UnitInfoPanel（兵种相克）、WorldCommandRing（大地图指令环）。

**不负责**

- 士兵实体的创建与阵营：armies.units[].ref 引用的 enemies 定义归「角色、NPC 与实体生命周期」；placement 展开出兵的 PlacementSpawner 归「世界、地形与移动」（本上下文只向它注入 admitSoldier 钩子）。
- 兵种克制与阵型加成的现行表：UnitCombatModifiers 归「效果与状态」；本上下文的 [UnitSystem](file:///d:/yijian18-engine/src/systems/UnitSystem.js#L15-L18) 是它旁边一份旧克制表，两表并存（见第 2 节）。
- 逻辑路径层与无实体行军执行器：WorldRouteLayer / WorldMarchExecutor 归「大地图与行军」，本上下文是消费方。
- 围城与遭遇的算术（SiegeState、EncounterResolver，`src/systems/world/`）、粮草账本、押运队与关税解析：归「军需、运输与遭遇」。
- 战斗公式与近战结算：归「战斗与技能」。姿态机只调 CombatSystem.performAttack / applyDamage。
- 触发器与任务编排：军团相关事件的白名单登记在示例装配层，语义归「任务、触发、教程与对话」。

**上游与下游**

- 上游：effects（阵型/克制表）、combat（战斗结算）、world.map（选路与行军执行）、logistics（押运/关税/账本）、character（士兵定义）、ecs、ui.framework。
- 下游：scene.runtime（装配本上下文全部系统与流）、game.story（示例接线）、world.scene（生成钩子）、combat / ui.framework / world.map（消费投影与旧克制表）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 军团（Legion） | 玩家全体士兵的唯一编制键；companionRule.armyId 给出，引擎不写死 | [resolveLegionArmyId](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L51-L53) | companionRule.armyId |
| 军队（Army） | armies 内容定义：出兵模板（units[].ref+count、owner、defaultStance）；是定义不是运行态 | [ContentSchemas ARMY_SCHEMA](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L353-L368) | library.json armies（4 条） |
| 士兵（Unit） | 带 SquadMemberComponent 的场景实体；armyId/formationIndex/unitClass | [SquadMemberComponent.js](file:///d:/yijian18-engine/src/ecs/components/SquadMemberComponent.js#L14-L21) | 运行时对象 |
| 兵种（unitType） | 内容库模板+克制表；与实体上的 unitClass（melee/ranged 声明，缺省按攻击距离推断）是两层 | [resolveUnitClass](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L297-L315) | library.json unitTypes（8 条） |
| 英雄与将领 | HERO_SCHEMA（stats.command 进统兵公式）；场景「将领层」由示例提供 getLegionGenerals | [HERO_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L116-L135) | library.json heroes（16 条） |
| 军衔（Rank） | 纯军职 title/value（0-100）；value 进可统兵公式；运行时读 storyState.playerRank | [RANK_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L199-L209) | library.json ranks（22 条） |
| 阵型 | 双义：formations 内容定义（会战部署）与运行时站位档 ARMY_FORMATIONS 八阵型（表在 effects） | [ARMY_FORMATIONS](file:///d:/yijian18-engine/src/systems/UnitCombatModifiers.js#L44-L53)、[FORMATION_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L137-L160) | library.json formations（14 条） |
| 姿态（Stance） | 实体命令姿态（十档互斥）；名册五档是「档位→整军应用」，二者键互通（玩家显示名：跟随将领/全军进攻/原地防守/骑兵冲锋/全军撤退；**骑兵冲锋只作用于 `unitClass==='cavalry'` 单位**，非骑兵保持原档位） | [STANCE_PROFILES](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L236-L248)、[COMPANION_STANCES](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L37-L43) | 运行时对象 |
| 战场指挥轮盘 | 场景内玩家五档/阵型/移动/建造的统一入口：PC 右键长按或 V 长按 ≥250ms（鼠标选向）、手柄 LB 长按（摇杆选向）、触屏长按「指挥」按钮（拖动选向）；选择「移动/建造」进入一次性选点态（鼠标左键/手柄左摇杆光标+A 确认·B 取消/触屏点地；右键或再点「指挥」取消）；已选中营门时右键另开「营门」页（开门/关门）；主将大旗无独立右键页 | [SceneArmyCommandInputFlow](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandInputFlow.js)、[ArmyCommandWheel](file:///d:/yijian18-engine/src/ui/ArmyCommandWheel.js) | 运行时对象（不入档） |
| 主将大旗（Main Banner） | 每军 1 个无攻击单位（本质也是小兵：举旗小兵图，体型同普通小兵、阴影只按扛旗小兵体型计算；挂 movement+commandState 入列 `ArmyCommandSystem`，与其它小兵一样跟随将领/原地防守/移动目标，正常小兵移速；不占军队人数，不参与施工/搬运/索敌攻击，无单独右键菜单）；主将阵亡前不可被攻击，阵亡后倒旗并可被攻击、对方达成夺旗，死亡必定掉落「XXX的主将大旗」；站立大旗向与营地半径同大的斜 45° 2.5D 椭圆范围（`ISO45_CAMP_ELLIPSE`，非正圆）内小兵提供指挥笼罩（阵型加成/不脱队追击） | [MainBannerSystem](file:///d:/yijian18-engine/src/systems/MainBannerSystem.js)、[ArmyCommandSystem](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js) | 运行时对象（不入档） |
| 军团命令 | 场景内指挥：右键意图/移动下令/阵型/建造/搬运，由 ArmyCommandSystem 姿态机执行 | [orderIntent](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L888-L954) | 不入档 |
| 军团军令（Order） | 战略层一级 4 项：出征（二级六项 move/attack/ambush/assault/siege/raid）/ defend（驻守）/ transport（占位）/ camp（扎营）；每单位同时最多 1 条 | [ARMY_STRATEGIC_COMMANDS](file:///d:/yijian18-engine/src/systems/ArmyProject.js#L34-L56)、[issueOrder](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js#L369-L455) | armyStates[].order |
| 攻城（强攻 assault） | 出征二级「攻城」：抵达敌城/关后按单回合强攻结算（`encounter.assault=true` → `resolve(fight)`），可经既有 `army.siegeInterveneRequested`/`interveneSiege` 亲自介入；对本方据点自动转 move | [SceneArmyOrderFlow._beginAssault / _resolvePendingAssaults](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js) | armyStates[].siege（mode='assault'，单回合） |
| 围城（siege） | 出征二级「围城」：围而不攻，按日回合消耗（30/14 日）+ 围城分散阵型（`formation='encircle'`，部队环形散布到四周多方向 hold）；攻城时集中为突击阵 | [EncounterResolver.beginSiege](file:///d:/yijian18-engine/src/systems/world/EncounterResolver.js#L568-L600)、[SceneArmyOrderFlow._applySiegeFormation](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js) | armyStates[].siege |
| 劫掠（raid） | 出征二级「劫掠」：对敌/中立村镇节点（`worldLogic` kind='village'）下令，抵达即按 `loot × raid.lootRatio` 产出资源入账、声望按 `raid.reputationDelta` 扣减、该村镇冷却 `cooldownDays` 日 | [EncounterResolver.resolveRaid](file:///d:/yijian18-engine/src/systems/world/EncounterResolver.js#L602-L640)、[SceneArmyOrderFlow._resolveRaidEncounter](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js) | `warState.villageRaids[nodeId]` |
| 营地政令 | 营地面板（CampBuildPanel）政令页：造车（运输车木材60+铁料10）/ 购马（军饷600）/ 购马具（军饷150，训练骑兵用）/ 造箭塔（营地固定防御塔选址建造）/ 征兵（军粮10+军饷1000）/ 训练骑兵（步兵+战马+马具+武器→cavalry，排队计时）；工坊器械（M15-7）仅占位置灰 | [CampBuildPanel](file:///d:/yijian18-engine/src/ui/CampBuildPanel.js)、[S02ArmyRescueFlow.getDecreeSnapshot / executeDecreeAction](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) | 不入档（训练队列 `storyState.cavalryTraining.queue` 入档） |
| 训练骑兵 | 政令「训练骑兵」：每名消耗 1 步兵实体（melee）+ 1 战马实体 + 1 马具（item.horse.harness）+ 1 武器；入队后按 TRAIN_CAVALRY_MS 逐人完成，完成时实体 `unitClass='cavalry'` 并同步军令系统单位表与粮草账本名册（骑兵 2.4 倍日耗） | [S02ArmyRescueFlow.trainCavalry / _updateCavalryTraining](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js)、[SceneArmyOrderFlow.syncPlayerRosterComposition](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js) | `storyState.cavalryTraining` |
| 将令（BattleOrder） | 只影响本次战斗的姿态/集火/撤退；仅接管（takeover）身份可发 | [issueBattleOrder](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js#L652-L694) | armyStates[].battleOrder |
| 名册 | 军团人数/档位/士气/兵力池领域；serialize 进 storyState.companionSquad | [CompanionSquadSystem](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L616-L635) | storyState.companionSquad |
| 兵力池 | 总兵力=在册+后备（1 士兵=1 兵力）；可统兵=(统率+官职)×50 封顶 10000；同屏上限 screenCap 是技术约束 | [resolveCommandCap](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L55-L66) | companionRule |
| 战略刻 | 军令推进节拍 500ms（tickMs）；挂起后单次最多补 20 刻 | [tick](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js#L731-L747) | armyOrders.tickMs |
| 遭遇四选 | 行军撞上野战敌情暂停战略刻等玩家四选；城/关遭遇不走四选直接开围城 | [decideEncounter](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L359-L386) | armyStates[].order.pendingEncounter |
| 围城（Siege） | 行军撞上敌占城/关：按日回合「兵力×战力」对撞 + 中文文字战报，挂 armyStates[].siege | [_advanceSiegeDay](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L657-L687) | armyStates[].siege |
| 城战结算 | 一份 BattleResult 的原子落账（资源→城损→资源节点→warState→剧情统计） | [CityWarSystem.prepareDraft](file:///d:/yijian18-engine/src/systems/CityWarSystem.js#L27-L98) | 黑板 warState / locationStates |
| 兵种克制 | 新表 UnitCombatModifiers（effects，现行）与旧表 UnitSystem（9×9 矩阵，经 CombatSystem 接入）并存 | [UnitSystem.js](file:///d:/yijian18-engine/src/systems/UnitSystem.js#L75-L145) | 代码常量 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 场景军团单位 | ArmyCommandSystem | 注册幂等；缺命令组件补默认 hold；姿态必须命中 STANCE_PROFILES；军团名册单位不进选择槽（选择只有武将⇄全军）；剧情性离场/换人迁移前必须显式 unregisterUnit——despawn 已入编单位不走死亡链，units 表无惰性清理，漏注会留幽灵条目 | [registerUnit](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L524-L542) |
| 命令状态 | CommandStateComponent | stance 只接受 ARMY_STANCES 键；hold/ambush 以 post 为驻守锚点；goal 到达即清（hold/rescue 记为新驻点） | [CommandStateComponent.js](file:///d:/yijian18-engine/src/ecs/components/CommandStateComponent.js#L30-L54) |
| 军团名册 | CompanionSquadSystem | 名册超同屏上限拒绝（不静默截断）；总兵力超可统兵拒绝（legionFull）；士气 clamp [5,100]，低于 10 锁防守档；读档 escort 一律降 hold | [setRoster](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L239-L252)、[restore](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L637-L682) |
| armyStates 运行态 | ArmyOrderSystem | 每单位同时持 1 条 order；围城与接战锁期间拒绝新指令（siegeInProgress / DEPLOYMENT_LOCKED / BATTLE_ACTIVE）；route 有效时位置由行军执行器权威 | [issueOrder](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js#L369-L455)、[syncArmies](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L155-L163) |
| 城战结算 | CityWarSystem | BattleResult 按 resultId 幂等（appliedBattleResultIds）；五步固定顺序；提交失败整体回滚并保留幂等账 | [applyBattleResult](file:///d:/yijian18-engine/src/systems/CityWarSystem.js#L100-L136) |
| 军团投影 | ArmyProject | 纯函数无状态：军团面板与大地图浮层共用同一聚合口径（兵力池/主将/粮道），防投影漂移 | [projectArmyInfo](file:///d:/yijian18-engine/src/systems/ArmyProject.js#L295-L357) |

## 4. 领域事件与命令

### 发布的领域事件

两个领域系统的 `onEvent` 在示例装配里接到 `scene.publishApplicationEvent`——应用事件经命令网关提交后由总线分发；场景流补充的围城事实经同一通道发出：

| 事件 | 载荷要点与来源 |
|---|---|
| companion.stanceChanged / moraleChanged / memberDowned / memberReinforced / replenishBlocked | CompanionSquadSystem 档位/士气/阵亡/补位/后备枯竭 |
| army.formed / army.disbanded / deployment.committed / army.deployLocked / army.battleOrderIssued | ArmyOrderSystem 编制与部署 |
| unit.orderIssued / unit.orderCompleted / unit.orderFailed / unit.routeBlocked / unit.encounterPending / army.siegeConverted | ArmyOrderSystem 军令状态机（己方据点攻城自动转 move 时发 army.siegeConverted） |
| army.siegeStarted / army.siegeReport / army.siegeEnded / army.siegeIntervened、unit.encounterResolved / unit.battleResultFailed、pass.captured / city.captured、army.mutiny、army.raidResolved | SceneArmyOrderFlow 围城/强攻（siegeStarted 带 mode='siege'|'assault' 与 formation）与遭遇结算；劫掠完成发 army.raidResolved（gains/reputationDelta）；粮尽士气跌破阈值强制撤退发 army.mutiny |

`army.siegeInterveneRequested` 由 ui.framework 的 ScenePanelLayout 在大地图浮层点「亲自介入」时发布，消费方是示例工程的 SanguoSceneStateFlow（转调 [interveneSiege](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L752-L772)）。剧情行军抵达由 game.story 的 S02ArmyRescueFlow 经触发系统 fire `armyMarchArrived`。

### 消费的领域事件

核心系统没有按事件名订阅的总线事件：全部经构造注入的回调接收其它系统的事实（onEvent、admitSoldier、spawnMember、onMarchComplete、onRescueComplete、applyBattleResult 等）。

### 对外命令与入口方法

命令桥由场景装配器注册（落点在 scene.runtime），写路径走权威命令网关、operationId 幂等：[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2110-L2178) 与遭遇确认 [world.encounter.decide](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2101-L2107)。

| 命令 | 语义 |
|---|---|
| unit.order / unit.order.cancel | 下达/撤销战略指令（noPath / siegeInProgress / BATTLE_ACTIVE 等拒绝码由领域层给出） |
| unit.setFormation | 设置军团阵法（部署类；战斗中拒绝） |
| army.deploy.commit / army.deploy.temp / battle.deploy.lock | 战前部署默认值 / 本场临时覆盖 / 接战锁 |
| unit.battleOrder | 将令（takeover 身份门控，observe/support 拒绝） |
| army.form / army.disband | 注册/解散武装单位（armyStates） |

不经命令网关的写路径：场景指挥链（指挥条点档 → CompanionSquadSystem.setStance → SceneCompanionSquadFlow 对比转发 applyStanceToArmy / setFormation）、名册同步 syncRoster、士兵入列 admitSoldier、两处入档持久化（直接写黑板）都是装配流直接改组件与领域状态，见第 5 节。

主要入口方法：

| 入口 | 方法 |
|---|---|
| ArmyCommandSystem | orderIntent / orderMove / applyStanceToArmy（`charge` 仅骑兵） / convergeChargeToAssault / setFormation / startMarch / startConstruction / setRescueTarget / registerTower / updateTowers / registerUnit / unregisterUnit / getPlayerArmyUnits / hasPlayerArmyCavalry / isCavalryUnit |
| CompanionSquadSystem | setStance / setFormation / setRoster / assign / dismiss / reportMemberDowned / reportMemberKilled / refillFromReserve / rest / camp / onDayChanged / setPlayerDowned / tick |
| ArmyOrderSystem | issueOrder / cancelOrder / setFormation / commitDeployment / applyTempDeployment / lockDeployment / issueBattleOrder / tick / serialize / restore |
| SceneArmyOrderFlow | decideEncounter / getPendingEncounter / interveneSiege / finishSiegeIntervention / listSieges / handleEnterNode / handleEdgeTraversed |
| SceneArmyCommandFlow | admitSoldier / getLegionAdmission / syncUnits / countAliveLegion |
| CityWarSystem | prepareDraft / applyBattleResult / serialize / deserialize |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| scene.runtime | 宿主 | 装配器创建 CompanionSquadSystem、ArmyOrderSystem 与四个装配流并登记 AFTER_SCENE 帧更新（[companion](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L969-L997)、[armyOrder](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L999-L1135)）；随场景生命周期释放 |
| command.transaction | 事务通道 | 战略指令与部署写路径经命令网关（见第 4 节命令桥）；场景指挥/名册/入列等高频写由装配流直接改组件，不入网关 |
| world.map | 上游 / 下游 | ArmyOrderSystem 以 WorldRouteLayer.shortestPath 作 routePlanner、resolveSiegeTarget 解析节点；WorldMarchExecutor 推进 route 并回调行军结算（关税/粮耗）；unit.order 语义归本上下文 |
| effects | 上游 | ArmyCommandSystem / CompanionSquadSystem 引入 UnitCombatModifiers 八阵型表与克制表；getCombatProfile 向 CombatSystem 供兵种+当前阵型 |
| combat | 上游 / 下游 | 姿态机调 CombatSystem.performAttack、箭塔调 applyDamage；CombatSystem 同时 import 本上下文旧 UnitSystem 作 unitCalc 结算 |
| logistics | 上游 / 下游 | 运输执行器调 ConvoySystem；关税走 PassTariffSystem；粮尽溃散读 FoodLedgerSystem 日结并回写 armyStates；SiegeState / EncounterResolver 算术归对方 |
| character | 上游 | armies.units[].ref 引 enemies 注册表，士兵按 enemy 定义生成后由本上下文登记指挥 |
| world.scene | 下游 | PlacementSpawner 展开 army placement 生成士兵；本上下文向它注入 admitSoldier 钩子把关统兵上限 |
| ecs | 上游 | 两个组件继承 Component；EntityFactory.createEnemy 注入 entity.unitClass 兵种声明 |
| ui.framework | 上游 / 下游 | 四个面板继承 UIElement；ScenePanelLayout 创建并注入数据提供器与回调，面板数据归本上下文 |
| game.story | 下游 | 示例接线军团面板/将领层/征兵/剧情行军（marchArmy → startMarch）与围城介入消费 |
| narrative | 领域事件 | army.siege* / unit.encounterResolved / armyMarchArrived 已入触发器事件白名单，任务与触发器可挂 |

## 6. 数据契约

- 定义（规范模型，[CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js)）：
  - [UNIT_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L72-L92)（unit）：场景单位实例；class/tier/upgradeFrom/dealMultiplier 是克制扩面可选字段。
  - [UNIT_TYPE_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L98-L114)（unitType）：兵种模板 + 攻方 dealMultiplier / 守方 damageTakenFrom 两视角倍率表。
  - [HERO_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L116-L135)（hero）：unitId/classId/rankId/stats.command/aura/deploySlot。
  - [FORMATION_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L137-L160)（formation）：unitIds*/rows/columns/modifiers/terrainPreference/rowSlots。
  - [RANK_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L199-L209)（rank）：title/value（0-100），kind 固定 post。
  - [ARMY_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L211-L227)（army）：factionId/formationIds*/morale*/resources。注意：armies 内容库实际结构（commander/units[]/owner/defaultStance）与该 schema 不一致，实际装载校验走 ContentSchemas 的 [ARMY_SCHEMA（armyDefinition）](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L359-L420)，旧 squads[] 由 [normalizeArmyDefinition](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L422-L445) 装载期摊平。
  - [COMPANION_SQUAD_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L233-L250)（companionSquad）：名册/档位/士气/后备/补位在途/已消耗出兵位。
  - [ARMY_STATE_SCHEMA](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L253-L282)（armyState）：kind/roster/deployment/order/route/encounterCooldown/morale/supply/manpower。
- 定义（工程文件）：[game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L837-L910) 顶层键 companionRule（armyId/capacityMax/screenCap/heroIdWhen/initialRankId/morale 规则）与 armyOrders（tickMs 500、orders 六条、tacticalRetreatMorale 3、marchSpeed）；[library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L4162) 的 unitTypes/heroes/formations/ranks/armies 五类（armies 条目含 owner/defaultStance/units[].ref+count+overrides）。
- 运行时状态：storyState.companionSquad（名册，变更即写，[SceneCompanionSquadFlow._persist](file:///d:/yijian18-engine/src/core/scene/SceneCompanionSquadFlow.js#L361-L367)）；黑板 armyStates + armyStatesMeta.lastTickAt（重入补算，[SceneArmyOrderFlow._persist](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L1058-L1070)）；黑板 warState / cityStates / warResourceNodeStates（城战结算经 [SceneCityWarStateBridge](file:///d:/yijian18-engine/src/core/scene/SceneCityWarStateBridge.js#L125-L135) 落盘）；storyState.playerRank（官职，进统兵公式）。士兵实体与姿态不入档——「事实入档、实体重建」：读档靠出兵 placement 按 spawnWhen 重放 + 名册快照恢复（补位在途连蓝图入档）。
- 创作文档：内容库编辑器（editor.library）编辑五类内容条目；场景编辑器可摆放 army placement 并引用军队定义；保存经 editor.infra 事务由 ContentSchemas 校验。

## 7. 扩展点

- 新增一条军令：game.project.json 的 armyOrders.orders 追加（缺省表在 [DEFAULT_ARMY_ORDER_CONFIG](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js#L64-L78)）；执行器在 [SceneArmyOrderFlow._installExecutors](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L180-L189) 安装（march/defend/transport/camp 已装）；按钮同步 ArmyProject.ARMY_STRATEGIC_COMMANDS 与指令环页签。
- 新增一种姿态：CommandStateComponent.ARMY_STANCES 加键 → ArmyCommandSystem.STANCE_PROFILES 加行为参数 → CanonicalSchemas 的 ARMY_STANCE_KEYS 同步 → ArmyProject.ARMY_STANCE_LABELS 补显示名；要进玩家五档再加 CompanionSquadSystem.COMPANION_STANCES。
- 新增一种运行时阵型：在 effects 的 UnitCombatModifiers.ARMY_FORMATIONS 注册 key 与攻防加成，并在 ArmyCommandSystem.FORMATION_SHAPES 写槽位形状函数；会战用阵法内容另走 formations 内容库。
- 新增兵种/英雄/军衔内容：library.json 对应类别加条目；armies 类别已在 [Registry.STANDARD_REGISTRY_KINDS](file:///d:/yijian18-engine/src/core/Registry.js#L50-L54) 注册。
- 新增一支军队：library.json armies 加条目（units[].ref 必须是 enemies id，count=0 该行不出兵，overrides 合并进实体 stats），场景放 kind:'army' 的 placement 引用其 id，出兵时机由触发器 spawnPlacements 门控。
- 新增特殊命令/工程物：ArmyCommandSystem.[ARMY_CONSTRUCTION_DEFS](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L283-L294) 加定义（buildTime/footprint/作战参数），完成回调在 SceneArmyCommandFlow 分流（生成建筑实体或 registerTower 注册逻辑工事）。
- 新招募路径接统兵上限：调用 SceneArmyCommandFlow.[admitSoldier](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandFlow.js#L319-L360)（PlacementSpawner 钩子已接 army/soldier 两类 placement），满员自动落「编入后备」语义。

## 8. 不变式与红线

- 挂钟基准：ArmyCommandSystem.now 缺省 performance.now()，必须与 CombatSystem 同基准——曾混用 Date.now() 致士兵攻击冷却显示成天文数字并每帧 fillText 成渲染热点（[ArmyCommandSystem.js](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L322-L328)）。
- AFTER_SCENE 阶段的 deltaTime 是秒；ArmyOrderSystem.tick 吃毫秒，装配流必须 ×1000，否则 500ms 刻约 500 秒才走一格（[SceneArmyOrderFlow.attach](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L79-L85)）。
- 坐标系契约：ArmyCommandSystem 行军/阵型/箭塔/建造全链世界坐标；campArmy 类入口吃场景局部坐标（内部加块偏移）——喂错系营地会落到地图格外；armyStates 质心直接用实体世界坐标，不再叠块偏移（[syncArmies](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L135-L142)）。
- 兵力上限双闸：可统兵（设定）与同屏上限（技术约束）逐兵把关；总兵力满不生成、同屏满编后备并登记 consumedPlacements，重入 spawn 与读档不重复入列（[admitSoldier](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandFlow.js#L328-L360)）。
- 军团 id 唯一键：玩家士兵 armyId 一律军团 id；army.player.escort 与 'companion' 只作旧档回退识别。
- 位置权威：route 有效时 syncArmies 不得用实体质心覆盖 armyStates.position；samples=0 保留原值，防行军军团被拉回原点。
- 围城制铁则：city/pass 遭遇不走四选直接 beginSiege；围城中 issueOrder 拒绝（siegeInProgress）；介入（intervened）暂停日切，场景战斗结果经 finishSiegeIntervention 回写——胜则城破、败则恢复自动结算。
- 阵亡补位去重：refillFromReserve 以补位在途去重，逐帧重复上报不重复扣后备；后备为空发 companion.replenishBlocked。
- 伏兵（ambush）解除是唯一允许写该姿态的切换点（受击或敌军近身）；开战/战毕预设不得覆盖伏兵，埋伏中的敌军也不进军团索敌池。
- 事件消费方异常被 _emit 吞掉，不得让订阅方故障破坏战略刻与姿态机；名册 restore 非法输入不改现有状态。
- 兵种站位：阵型槽位按「阵型朝向投影」自后向前排——远程靠后、近战靠前（近战取投影最大槽位，2026-12-06 修正过一次倒挂 bug）。
- 骑兵冲锋（`charge`）只作用于 `unitClass === 'cavalry'` 单位（`resolveUnitClass` 保留 `cavalry` 声明，不再被攻击距离推断抹成 melee）；非骑兵保持原档位不打断。名册 4s 自动收敛 `charge→assault` 只收敛仍处于 `charge` 的单位（`convergeChargeToAssault`），不得对全军广播 `assault`；无骑兵时轮盘该项置灰。
- 战场指挥轮盘选「移动/建造」后免选中：`orderMove` / `getPlayerArmyUnits` 在无选中时默认对玩家军团全体下令；`startConstruction` 显式传 `getPlayerArmyUnits()`。手柄选点（左摇杆移动光标、A 确认、B 取消）经 `SanguoSceneLifecycleCoordinator.handleModalInput` 末尾的 `handlePlacementModalInput` 占用输入（`_modalConsumed=true`），A 的虚拟键 `e` 不会触发世界交互。
- 军团军令分层（模块 15）：一级只留 4 项（出征/驻守/运输/扎营）；造车/购马/造箭塔/征兵/训练骑兵归营地政令（营地内整备）；`ARMY_STRATEGIC_COMMANDS` 与 `ARMY_EXPEDITION_COMMANDS` 是军团面板与大地图指令环共用清单。
- 强攻 vs 围城：`assault` 抵达敌城/关后 `_beginAssault` 创建 `mode='assault'` 单回合 siege 并把订单置 `state='assaultPending'`（跳过战略刻执行，避免 route 清零后被行军执行器判失败清单）并延后 `ASSAULT_RESOLVE_GRACE_MS` 给介入弹窗窗口，无介入则 `_resolvePendingAssaults` 用 `resolve(fight)` 单回合定胜负；`siege` 保持按日围城并施 `encircle` 分散阵型。攻/围己方据点统一转 move（发 `army.siegeConverted` 带 convertedFrom）。
- 劫掠（raid）只对 `village` 节点生效（`EncounterResolver.detect` 仅 raid 军令触发 village 遭遇），抵达即结算：loot×lootRatio 入账（粮/饷走账本，木/铁走背包 batchAdd）、声望 `reputationDelta`、`warState.villageRaids[nodeId].untilDay` 冷却。
- 训练骑兵连锁同步：完成时同时改实体 `unitClass`、`squadMember.unitClass`、`ArmyCommandSystem.units` 缓存，并调用 `SceneArmyOrderFlow.syncPlayerRosterComposition` 把后勤名册拆成 `{soldier, cavalry}`（骑兵 2.4 倍日耗）；仅近战实体可训练（`resolveUnitClass==='melee'`），队列持久化在 `storyState.cavalryTraining.queue`。
- 营地营建实例 site 的基础名取 `definitionId` 后缀（`construction.camp.arrow_tower` → `site.camp.arrow_tower:n`），不能直接用 `buildable.key`（camelCase 与 `construction.sites` 白名单不匹配会 `invalidSite`）。
- 语义化意图单一判定：`ArmyCommandSystem.resolveIntentAt(worldPos)` 只算不改（rescue/assault/regroup/hold），`orderIntent` 与 `executeIntentForUnits(worldPos, units)` 共用它；悬停意图预览与手柄军旗光标 A 确认共用 `ARMY_INTENT_META`（图标/文案/主题色）。
- 悬停意图预览（M15-1）：选中编组（`hasSquadSelection()`）时 `SceneArmyCommandInputFlow._renderIntentPreview` 在鼠标光标旁画意图 chip（不消费输入、纯显示）。
- 二级轮盘返回语义：`ArmyCommandWheel.updatePointer` 在子页（阵型/建造）指针回到中心死区（`POINTER_DEADZONE`）时**只取消高亮，不切页**（未释放仍留在本级）；松手经 `ArmyCommandWheel.release(px,py)` 判定：子页中心 → `{action:'back'}` 切回 `main` 页并保持打开，进入待机锁存 `_wheelLatched`（鼠标移指针高亮一级项、左键确认/再按右键抓取/Esc 关闭；手柄 A 确认/B 关闭/再按 LB 抓取；键盘 Enter/空格/左键确认/Esc 关闭/再按 V 抓取；触屏再次长按重开）；一级页中心释放 → cancel 关闭；其余按高亮 select 执行并关闭。
- 主将大旗就是小兵（2026-12-26 用户裁定，模块 17）：大旗不再有独立右键菜单/跟随-停留模式/高速转身冲刺；它挂 `movement`（`bannerSpeed` 90 = 普通小兵基准，按姿态倍率正常跑位）与 `commandState`，经 `ArmyCommandSystem.registerMainBannerUnit` 入列（`formationIndex: 9999` 队尾旗手位）：跟随将领 `escort` 走跟随阵位、原地防守 `hold` 守驻点、移动/扎营/阵型变形与其它小兵一致；无 `combat` 组件，姿态机对 `isMainBanner` 不索敌/不追击/不攻击，不参与施工与担架搬运。**不占军队人数**：无 `squadMember`，`NpcSquadSystem.isCombatNpc` 排除 `isMainBanner`，`ArmyCommandSystem.getUnitCount/getAliveUnitCount` 不计大旗。新建初始落位在主将背后 `clamp(spread+32, 96, 160)`（3~5 身位）；主将阵亡时倒旗（`transform.rotation = π/2`）并注销停速、可被攻击、对方达成 `bannerCaptured` 夺旗奖励（主将复活重新立起并重新入列）；大旗死亡走 `mainBannerLost` 并必定掉落「XXX的主将大旗」。阴影只按扛旗小兵体型（`shadowProfile.bodyWidth/bodyHeight` 40×52）计算，不按 132×160 旗面精灵；指挥范围圈按斜 45° 椭圆（与营地同半径）用柔光+亮金虚线保证清晰（无选中金环/选中态）。站立大旗向「与营地半径一样大」的斜 45° 2.5D 椭圆范围（`MainBannerSystem._resolveCommandRadius` 取 `campFoundation.getCampRadius()`/`campRadius`，无营地回退 780；形状唯一来源 `ISO45_CAMP_ELLIPSE`，与圆营预设同源）内小兵提供指挥笼罩：`ArmyCommandSystem.isInCommandRange` 按椭圆局部系 `(u/(a·R))²+(v/(b·R))² ≤ 1` 判定、`MainBannerSystem.render` 用 `ctx.ellipse` 画同一椭圆；范围内享受阵型加成，范围外 `assault/advance/charge` 收拢回旗下、阵型加成失效。`SceneArmyCommandInputFlow` 右键不再探测大旗（按普通右键处理），`ArmyCommandWheel` 无 `banner` 页。
- 军队模式（M15-2，手柄）：LS 短按进入（长按仍开关指挥条，L3 时长判定在 `_trackArmyButton`，`SceneInputBindings` 的 `toggle_army_command` 热键已不含 `armyCommand`）；左摇杆移军旗光标（`PAD_CURSOR_SPEED`）、A 调 `executeIntentForUnits(getPlayerArmyUnits())`、右摇杆每 `140ms` 在军队质心前方 `240px` 喂 `orderMove`、松手 `companionSquadSystem.setStance('hold')` 停在原地、B/LS 短按退出、外部模态抢占自动退出；`handleArmyModeModalInput` 经场景 `handleModalInput` 链返回 true 吞掉世界移动/攻击（未接入链时在 PRIORITY_INPUT 兜底）。

## 9. 相关规格与规则文档

- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：本上下文主设计文档——§2 命令体系与搬运、§11 M5 语义化右键、§12 armies 定义库、§13 军团战略化、§14 一张名册、§15 兵力池、§16 大地图围城制、§17 将领层与守城工事。
- [03-army-squads.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/03-army-squads.md)：名册/五档/士气与补位（v2.4 现行规范）。
- [04-worldmap-command.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/04-worldmap-command.md)：大地图指令环与 unit.order 命令链。
- [05-formation-terrain.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/05-formation-terrain.md)：阵型与地形战斗。
- [06-battle-plan-intervene.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/06-battle-plan-intervene.md)：会战介入身份（takeover/observe/support）与将令门控。
- [09-food-logistics-economy.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/09-food-logistics-economy.md)：粮道三态与粮尽溃散的账本口径。
- [scene-path-library-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-path-library-design.md)：army.march 的 routeId 消费场景路径库。
- [32-world.map.md](file:///d:/yijian18-engine/domain-model/32-world.map.md) 与 [23-effects.md](file:///d:/yijian18-engine/domain-model/23-effects.md)：相邻上下文文档——路线层/行军执行器与现行克制表/阵型加成表。

<!-- AUTO-INVENTORY:START -->
### 模块清单（24 个，17,879 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [SceneArmyCommandFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandFlow.js) | 403 | SceneArmyCommandFlow | attach, update, render, syncUnits, getLegionAdmission, countAliveLegion, admitSoldier | SceneArmyCommandFlow - 武装单位行为内核装配流（军团体系 |
| [SceneArmyCommandInputFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandInputFlow.js) | 1142 | SceneArmyCommandInputFlow | attach, active, armyMode, update, toggleArmyMode, enterArmyMode, exitArmyMode, handleArmyModeModalInput … | SceneArmyCommandInputFlow - 战场指挥输入流（模块 15 · M15-1） |
| [SceneArmyOrderFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js) | 2595 | SceneArmyOrderFlow | attach, update, syncArmies, requestPersist, getPendingEncounter, decideEncounter, reinforceArmy, withdrawSoldiers … | SceneArmyOrderFlow - 武装单位战略指令场景装配流（模块 3 · 3B） |
| [SceneCityWarStateBridge.js](file:///d:/yijian18-engine/src/core/scene/SceneCityWarStateBridge.js) | 138 | SceneCityWarStateBridge | read, project, commit, restore, syncResourceNodes | Bridges CityWarSystem drafts to a scene Blackboard and live resource-node projec… |
| [SceneCompanionSquadFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneCompanionSquadFlow.js) | 387 | SceneCompanionSquadFlow | attach, attachHud, onResize, toggleHud, notifyPanelClosed, update, syncRoster, requestPersist | SceneCompanionSquadFlow - 军团名册场景装配流（原随行小队；一张名册合并后即玩家军团） |
| [CommandStateComponent.js](file:///d:/yijian18-engine/src/ecs/components/CommandStateComponent.js) | 57 | CommandStateComponent<Component> |  | 攻击命令姿态（互斥；语义见 .trae/rules-archive/army-command-design.md §2.2） |
| [SquadMemberComponent.js](file:///d:/yijian18-engine/src/ecs/components/SquadMemberComponent.js) | 39 | SquadMemberComponent<Component> |  | SquadMemberComponent - 军团成员组件 |
| [ArmyCommandSystem.js](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js) | 2597 | ArmyCommandSystem | square, wedge, crane, echelon, line, fishscale, three_lanes, circle … | ArmyCommandSystem - 军团指挥系统 |
| [ArmyOrderSystem.js](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js) | 1061 | ArmyOrderSystem | getOrderDefinitions, registerUnit, disbandUnit, clearCommander, getUnit, listUnits, issueOrder, cancelOrder … | ArmyOrderSystem - 武装单位战略指令系统（模块 3 · 3B） |
| [ArmyProject.js](file:///d:/yijian18-engine/src/systems/ArmyProject.js) | 494 |  |  | ArmyProject - 军团信息共享投影（纯函数模块） |
| [BanditLairSystem.js](file:///d:/yijian18-engine/src/systems/BanditLairSystem.js) | 325 | BanditLairSystem | registerDefinition, listDefinitions, getDefinition, getState, listStates, settleDay, canSpawnRaid, createRaid … | 盗匪老巢长期账 |
| [CityWarSystem.js](file:///d:/yijian18-engine/src/systems/CityWarSystem.js) | 194 | CityWarSystem | prepareDraft, applyBattleResult, serialize, deserialize | Applies one canonical BattleResult in the fixed order |
| [CompanionSquadSystem.js](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js) | 746 | CompanionSquadSystem | getCommandCap, getCapacity, getTroopPressure, getMemberCount, getReserve, getTroops, addReserve, applyStrategicLosses … | CompanionSquadSystem - 军团名册（原随行小队；一张名册合并后即玩家军团的人数/档位/士气领域） |
| [HeroCharacterFactory.js](file:///d:/yijian18-engine/src/systems/HeroCharacterFactory.js) | 242 |  |  | 把 hero.* 的角色表现/战斗字段合并到 enemies 定义 |
| [HeroControlService.js](file:///d:/yijian18-engine/src/systems/HeroControlService.js) | 169 | HeroControlService | getProtagonist, switchTo, restoreControlled, fallbackToProtagonistIfDowned | 通用武将切控服务 |
| [HeroHandbook.js](file:///d:/yijian18-engine/src/systems/HeroHandbook.js) | 107 |  |  | 势力/分组归一；未声明 handbook.group 时按 factionId 推断 |
| [PrisonerSystem.js](file:///d:/yijian18-engine/src/systems/PrisonerSystem.js) | 2465 | PrisonerSystem | getPrisoners, getPool, getCityPrison, listCityPrisons, listHeroesAtCity, consolidateCityPrisons, releaseFromCity, executeFromCity … | 武将被俘概率（D6） |
| [UnitSystem.js](file:///d:/yijian18-engine/src/systems/UnitSystem.js) | 422 | UnitCounterTable, UnitSystem | initializeCounterMatrix, getCounterMultiplier, getUnitName, canUpgradeUnit, getUpgradeOptions, upgradeUnit, calculateUnitDamage, getUnitCounterInfo … | 兵种升级系统 - 处理兵种相克、升级和战斗加成计算 |
| [ArmyCommandWheel.js](file:///d:/yijian18-engine/src/ui/ArmyCommandWheel.js) | 365 | ArmyCommandWheel | open, close, visible, page, highlighted, center, items, setCurrentFormation … | ArmyCommandWheel - 战场指挥轮盘（模块 15 |
| [CompanionListPanel.js](file:///d:/yijian18-engine/src/ui/CompanionListPanel.js) | 1684 | CompanionListPanel<UIElement> | applyPanelDefinition, containsPoint, getTitleBarRect, isInteractiveAt, followPanel, update, render, handleMouseMove … | 阵型条 UI 档位 |
| [HeroHandbookPanel.js](file:///d:/yijian18-engine/src/ui/HeroHandbookPanel.js) | 427 | HeroHandbookPanel<UIElement> | open, close, containsPoint, handleMouseMove, handleMouseClick, handleInput, render | 武将图鉴 |
| [LegionPanel.js](file:///d:/yijian18-engine/src/ui/LegionPanel.js) | 1263 | LegionPanel<UIElement> | open, close, toggle, openTab, containsPoint, handleMouseMove, handleMouseClick, handleInput … | 面板布局常量（设计像素） |
| [UnitInfoPanel.js](file:///d:/yijian18-engine/src/ui/UnitInfoPanel.js) | 307 | UnitInfoPanel | show, hide, toggle, render, getCategoryName, getCounteringUnits, handleKeyInput, handleMouseClick … | 兵种信息面板 - 显示兵种相克信息和升级选项 |
| [WorldCommandRing.js](file:///d:/yijian18-engine/src/ui/WorldCommandRing.js) | 250 | WorldCommandRing | open, setTabs, close, visible, markerId, activeTab, setActiveTab, layout … | WorldCommandRing - 大地图指令环（模块 4 · 4A） |

### 代码依赖（按 import 计数）

- 上游：「输入与平台适配」(5)、「场景运行时」(4)、「效果与状态」(4)、「UI 框架」(4)、「ECS 内核」(2)、「战斗与技能」(2)、「引擎内核与注册表」(2)、「军需、运输与遭遇」(1)、「角色成长」(1)、「装备与强化」(1)
- 下游：「场景运行时」(15)、「三国张角剧情场景流程」(10)、「UI 框架」(5)、「世界、地形与移动」(3)、「战斗与技能」(3)、「大地图与行军」(2)、「军需、运输与遭遇」(2)、「角色成长」(1)、「建设与城镇治理」(1)

### 命令常量

- `ARMY_EXPEDITION_COMMANDS`：`move`、`attack`、`ambush`、`assault`、`siege`、`raid`
- `ARMY_STRATEGIC_COMMANDS`：`expedition`、`defend`、`hold`、`transport`、`camp`

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `unit`（UNIT_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`unitType*`(string)、`factionId*`(string)、`level`(integer)、`stats`(object)、`equipmentIds`(array)、`skillIds`(array)、`tags`(array)、`class`(enum(melee\|cavalry\|ranged))、`tier`(integer)、`upgradeFrom`(array)、`dealMultiplier`(object)、`damageTakenFrom`(object) |
| `hero`（HERO_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`unitId*`(string)、`classId*`(string)、`factionId*`(string)、`level`(integer)、`rankId`(string)、`stats`(object)、`skillIds`(array)、`tags`(array)、`combatStats`(object)、`imageId`(string)、`avatar`(string)、`dialogueAvatar`(string)、`portraitImage`(string)、`detailImage`(string)、`sprite`(object)、`visual`(object)、`initialEquipment`(object)、`handbook`(object)、`capturePolicy`(object)、`aura`(object)、`deploySlot`(enum(front\|mid\|rear)) |
| `formation`（FORMATION_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`unitIds*`(array)、`leaderHeroId`(string)、`rows`(integer)、`columns`(integer)、`strategy`(string)、`modifiers`(object)、`tags`(array)、`sceneTags`(array)、`terrainPreference`(object)、`stanceByRole`(object)、`stackOffsets`(object)、`rowSlots`(array)、`source`(string) |
| `army`（ARMY_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`factionId*`(string)、`formationIds*`(array)、`commanderHeroId`(string)、`morale*`(integer)、`resources`(object) |

### 内容数据
- 工程字段：armyOrders（object{5}）、companionRule（object{9}）
- 内容库 `heroes`（26 条）：张角(hero.zhangjiao)、廖化(hero.s02.liaohua)、裴元绍(hero.s02.peiyuanshao)、黄巾小信众(hero.s02.yellowchild)、汉军都尉(hero.s03.han_commander)、波才(hero.bocai)、汉军司马(hero.s04.han_commander)、张曼成(hero.zhang_mancheng)、秦颉(hero.qin_jie)、黄巾渠帅(hero.s07.yellow_turban_captain)、汉军骑都尉(hero.s07.han_commander)、张梁(hero.zhang_liang)、汉军三路督将(hero.s11.han_commander)、汉军围城将军(hero.s12.han_commander)、张宝(hero.zhang_bao)、傅燮(hero.fu_xie)、孙夏(hero.sun_xia)、汉军追将(hero.s13.han_commander)、你(hero.player)、汉军前锋将(hero.s02.lu_vanguard)、汉军主力都尉(hero.s02.lu_mainforce)、县尉(hero.s02.county_captain)、拾荒者头目(hero.s02.scavenger_chief)、裴黑子(hero.bandit.heifeng)、梁横(hero.bandit.duanliang)、沙虎(hero.bandit.chisha)
- 内容库 `unitTypes`（8 条）：近战兵(unit.melee)、枪兵(unit.spear)、刀盾兵(unit.shield)、重甲兵(unit.heavy)、弓箭兵(unit.archer)、轻骑兵(unit.light_cav)、重骑兵(unit.heavy_cav)、弓骑兵(unit.horse_archer)
- 内容库 `formations`（14 条）：黄巾先军·锋矢(formation.s03.yellow_turban.vanguard)、汉军守备·横阵(formation.s03.han_garrison.line)、黄巾波才军·圆阵(formation.s04.yellow_turban)、汉军司马部·横阵(formation.s04.han)、黄巾张曼成军·锋矢(formation.s05.yellow_turban.vanguard)、汉军秦颉部·伏兵(formation.s05.han.ambush)、黄巾渠帅·缠斗横阵(formation.s07.yellow_turban.delay_lines)、汉军骑都尉·追击(formation.s07.han.pursuit)、黄巾三路纵队(formation.s11.yellow_turban.three_lanes)、汉军三路纵队(formation.s11.han.three_lanes)、汉军围城·攻城阵(formation.s12.han.siege)、黄巾张宝·衙门口坚守(formation.s12.yellow_turban.yamen)、黄巾张梁·撤退纵队(formation.s13.yellow_turban.retreat)、汉军追将·追击(formation.s13.han.pursuit)
- 内容库 `ranks`（22 条）：rank.wusheng、rank.wuzhang、rank.shizhang、rank.dubo、rank.tunzhang、rank.junhou、rank.quzhang、rank.xiaowei、rank.zhonglangjiang、rank.yamenjiang、rank.pianjiangjun、rank.pijiangjun、rank.zaohao、rank.sian、rank.sizhen、rank.sizheng、rank.sifang、rank.weijiangjun、rank.cheqi、rank.piaoqi、rank.jiangjun、rank.dajiangjun
- 内容库 `armies`（4 条）：张角信众队(army.s02.column)、荒村新募信众(army.s02.recruits)、荒村黄巾八十(army.s02.yellow80)、玩家部队(army.player.escort)
<!-- AUTO-INVENTORY:END -->
