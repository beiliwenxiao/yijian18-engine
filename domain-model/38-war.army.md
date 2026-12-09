# 军团与大地图战争（war.army）

> 层：游戏玩法层｜兵种、英雄、阵型、军团编制、军令与城战状态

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
### 模块清单（16 个，8,727 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [SceneArmyCommandFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneArmyCommandFlow.js) | 388 | SceneArmyCommandFlow | attach, update, render, syncUnits, getLegionAdmission, countAliveLegion, admitSoldier | SceneArmyCommandFlow - 武装单位行为内核装配流（军团体系 |
| [SceneArmyOrderFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js) | 1074 | SceneArmyOrderFlow | attach, update, syncArmies, requestPersist, getPendingEncounter, decideEncounter, interveneSiege, finishSiegeIntervention … | SceneArmyOrderFlow - 武装单位战略指令场景装配流（模块 3 · 3B） |
| [SceneCityWarStateBridge.js](file:///D:/yijian18-engine/src/core/scene/SceneCityWarStateBridge.js) | 138 | SceneCityWarStateBridge | read, project, commit, restore, syncResourceNodes | Bridges CityWarSystem drafts to a scene Blackboard and live resource-node projec… |
| [SceneCompanionSquadFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneCompanionSquadFlow.js) | 371 | SceneCompanionSquadFlow | attach, attachHud, onResize, toggleHud, notifyPanelClosed, update, syncRoster, requestPersist | SceneCompanionSquadFlow - 军团名册场景装配流（原随行小队；一张名册合并后即玩家军团） |
| [CommandStateComponent.js](file:///D:/yijian18-engine/src/ecs/components/CommandStateComponent.js) | 57 | CommandStateComponent<Component> |  | 攻击命令姿态（互斥；语义见 .trae/rules/army-command-design.md §2.2） |
| [SquadMemberComponent.js](file:///D:/yijian18-engine/src/ecs/components/SquadMemberComponent.js) | 39 | SquadMemberComponent<Component> |  | SquadMemberComponent - 军团成员组件 |
| [ArmyCommandSystem.js](file:///D:/yijian18-engine/src/systems/ArmyCommandSystem.js) | 1956 | ArmyCommandSystem | square, wedge, crane, echelon, line, fishscale, three_lanes, circle … | ArmyCommandSystem - 军团指挥系统 |
| [ArmyOrderSystem.js](file:///D:/yijian18-engine/src/systems/ArmyOrderSystem.js) | 954 | ArmyOrderSystem | getOrderDefinitions, registerUnit, disbandUnit, getUnit, listUnits, issueOrder, cancelOrder, commitDeployment … | ArmyOrderSystem - 武装单位战略指令系统（模块 3 · 3B） |
| [ArmyProject.js](file:///D:/yijian18-engine/src/systems/ArmyProject.js) | 445 |  |  | ArmyProject - 军团信息共享投影（纯函数模块） |
| [CityWarSystem.js](file:///D:/yijian18-engine/src/systems/CityWarSystem.js) | 194 | CityWarSystem | prepareDraft, applyBattleResult, serialize, deserialize | Applies one canonical BattleResult in the fixed order |
| [CompanionSquadSystem.js](file:///D:/yijian18-engine/src/systems/CompanionSquadSystem.js) | 694 | CompanionSquadSystem | getCommandCap, getCapacity, getMemberCount, getReserve, getTroops, addReserve, getArmyId, setRoster … | CompanionSquadSystem - 军团名册（原随行小队；一张名册合并后即玩家军团的人数/档位/士气领域） |
| [UnitSystem.js](file:///D:/yijian18-engine/src/systems/UnitSystem.js) | 422 | UnitCounterTable, UnitSystem | initializeCounterMatrix, getCounterMultiplier, getUnitName, canUpgradeUnit, getUpgradeOptions, upgradeUnit, calculateUnitDamage, getUnitCounterInfo … | 兵种升级系统 - 处理兵种相克、升级和战斗加成计算 |
| [CompanionListPanel.js](file:///D:/yijian18-engine/src/ui/CompanionListPanel.js) | 1109 | CompanionListPanel<UIElement> | applyPanelDefinition, containsPoint, getTitleBarRect, isInteractiveAt, followPanel, update, render, handleMouseMove … | 亲卫网格默认列数（member-cell.columns 未配置时每行三个头像图标） |
| [LegionPanel.js](file:///D:/yijian18-engine/src/ui/LegionPanel.js) | 344 | LegionPanel<UIElement> | open, close, toggle, containsPoint, handleMouseMove, handleMouseClick, render | 面板布局常量（设计像素） |
| [UnitInfoPanel.js](file:///D:/yijian18-engine/src/ui/UnitInfoPanel.js) | 307 | UnitInfoPanel | show, hide, toggle, render, getCategoryName, getCounteringUnits, handleKeyInput, handleMouseClick … | 兵种信息面板 - 显示兵种相克信息和升级选项 |
| [WorldCommandRing.js](file:///D:/yijian18-engine/src/ui/WorldCommandRing.js) | 235 | WorldCommandRing | open, close, visible, markerId, activeTab, setActiveTab, layout, hitTest … | WorldCommandRing - 大地图指令环（模块 4 · 4A） |

### 代码依赖（按 import 计数）

- 上游：「场景运行时」(3)、「效果与状态」(3)、「ECS 内核」(2)、「引擎内核与注册表」(2)、「UI 框架」(2)、「军需、运输与遭遇」(1)、「战斗与技能」(1)
- 下游：「场景运行时」(10)、「三国张角剧情场景流程」(5)、「战斗与技能」(3)、「UI 框架」(3)、「世界、地形与移动」(2)、「大地图与行军」(2)、「角色成长」(1)、「建设与城镇治理」(1)、「军需、运输与遭遇」(1)、「引擎内核与注册表」(1)

### 命令常量

- `ARMY_STRATEGIC_COMMANDS`：`attack`、`assault`、`defend`、`hold`、`retreat`、`retreat`、`skirmish`、`ambush`、`pursue`、`siege`、`transport`、`move`、`tower`、`camp`

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `unit`（UNIT_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`unitType*`(string)、`factionId*`(string)、`level`(integer)、`stats`(object)、`equipmentIds`(array)、`skillIds`(array)、`tags`(array)、`class`(enum(melee\|cavalry\|ranged))、`tier`(integer)、`upgradeFrom`(array)、`dealMultiplier`(object)、`damageTakenFrom`(object) |
| `hero`（HERO_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`unitId*`(string)、`classId*`(string)、`factionId*`(string)、`level`(integer)、`rankId`(string)、`stats`(object)、`skillIds`(array)、`tags`(array)、`aura`(object)、`deploySlot`(enum(front\|mid\|rear)) |
| `formation`（FORMATION_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`unitIds*`(array)、`leaderHeroId`(string)、`rows`(integer)、`columns`(integer)、`strategy`(string)、`modifiers`(object)、`tags`(array)、`sceneTags`(array)、`terrainPreference`(object)、`stanceByRole`(object)、`stackOffsets`(object)、`rowSlots`(array)、`source`(string) |
| `army`（ARMY_SCHEMA） | `schemaVersion*`(integer)、`id*`(string)、`name*`(string)、`factionId*`(string)、`formationIds*`(array)、`commanderHeroId`(string)、`morale*`(integer)、`resources`(object) |

### 内容数据
- 工程字段：armyOrders（object{5}）、companionRule（object{9}）
- 内容库 `heroes`（16 条）：张角(hero.zhangjiao)、汉军都尉(hero.s03.han_commander)、波才(hero.bocai)、汉军司马(hero.s04.han_commander)、张曼成(hero.zhang_mancheng)、秦颉(hero.qin_jie)、黄巾渠帅(hero.s07.yellow_turban_captain)、汉军骑都尉(hero.s07.han_commander)、张梁(hero.zhang_liang)、汉军三路督将(hero.s11.han_commander)、汉军围城将军(hero.s12.han_commander)、张宝(hero.zhang_bao)、傅燮(hero.fu_xie)、孙夏(hero.sun_xia)、汉军追将(hero.s13.han_commander)、你(hero.player)
- 内容库 `unitTypes`（8 条）：近战兵(unit.melee)、枪兵(unit.spear)、刀盾兵(unit.shield)、重甲兵(unit.heavy)、弓箭兵(unit.archer)、轻骑兵(unit.light_cav)、重骑兵(unit.heavy_cav)、弓骑兵(unit.horse_archer)
- 内容库 `formations`（14 条）：黄巾先军·锋矢(formation.s03.yellow_turban.vanguard)、汉军守备·横阵(formation.s03.han_garrison.line)、黄巾波才军·圆阵(formation.s04.yellow_turban)、汉军司马部·横阵(formation.s04.han)、黄巾张曼成军·锋矢(formation.s05.yellow_turban.vanguard)、汉军秦颉部·伏兵(formation.s05.han.ambush)、黄巾渠帅·缠斗横阵(formation.s07.yellow_turban.delay_lines)、汉军骑都尉·追击(formation.s07.han.pursuit)、黄巾三路纵队(formation.s11.yellow_turban.three_lanes)、汉军三路纵队(formation.s11.han.three_lanes)、汉军围城·攻城阵(formation.s12.han.siege)、黄巾张宝·衙门口坚守(formation.s12.yellow_turban.yamen)、黄巾张梁·撤退纵队(formation.s13.yellow_turban.retreat)、汉军追将·追击(formation.s13.han.pursuit)
- 内容库 `ranks`（22 条）：rank.wusheng、rank.wuzhang、rank.shizhang、rank.dubo、rank.tunzhang、rank.junhou、rank.quzhang、rank.xiaowei、rank.zhonglangjiang、rank.yamenjiang、rank.pianjiangjun、rank.pijiangjun、rank.zaohao、rank.sian、rank.sizhen、rank.sizheng、rank.sifang、rank.weijiangjun、rank.cheqi、rank.piaoqi、rank.jiangjun、rank.dajiangjun
- 内容库 `armies`（4 条）：张角信众队(army.s02.column)、荒村新募信众(army.s02.recruits)、荒村黄巾八十(army.s02.yellow80)、玩家部队(army.player.escort)
<!-- AUTO-INVENTORY:END -->
