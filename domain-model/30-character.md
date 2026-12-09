# 角色、NPC 与实体生命周期（character）

> 层：游戏玩法层｜玩家与 NPC 实体、阵营、属性、死亡倒计时与魂魄复活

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
### 模块清单（27 个，7,637 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [CharactersConfig.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/data/CharactersConfig.js) | 100 |  |  | CharactersConfig - 可选主角配置 |
| [PortraitsConfig.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/data/PortraitsConfig.js) | 33 |  |  | PortraitsConfig - 对话头像配置 |
| [SelectedCharacterStore.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/data/SelectedCharacterStore.js) | 51 |  | get, setById, set, list | SelectedCharacterStore - 当前选中主角的全局存储 |
| [DemoPlayerFactory.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/entities/DemoPlayerFactory.js) | 226 | DemoPlayerFactory | create, configurePlayer, applyLibraryDefinition, applyClassAppearance | 张角 Demo 玩家内容工厂；底层 ECS 创建仍委托框架 EntityFactory |
| [HistoricalGeneral.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/entities/HistoricalGeneral.js) | 770 | HistoricalGeneral<Entity>, HistoricalGeneralFactory | initializeComponents, playIntroduction, createIntroEffect, displayIntroText, useSpecialSkill, getSkillData, onSkillHit, shouldRetreat … | 历史武将系统 - 管理历史武将的登场、战斗和撤退 |
| [FactionRules.js](file:///D:/yijian18-engine/src/core/FactionRules.js) | 107 |  |  | 阵营敌我规则 - 全引擎统一的敌对判定单一来源 |
| [EntityInspectAdapter.js](file:///D:/yijian18-engine/src/core/scene/EntityInspectAdapter.js) | 211 | EntityInspectAdapter | inspect | EntityInspectAdapter - 实体信息聚合适配器（点选弹窗数据源） |
| [PlayerDeathCountdown.js](file:///D:/yijian18-engine/src/core/scene/PlayerDeathCountdown.js) | 130 | PlayerDeathCountdown | start, update, awaitingConfirmation, confirm, dispose | 管理普通死亡的倒计时表现；实际掉落、检查点与复活仍委托既有命令事务 |
| [PlayerSoulRespawn.js](file:///D:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js) | 223 | PlayerSoulRespawn | start, isPendingFor, awaitingConfirmation, update, confirm, cancelConfirmation, dispose | PlayerSoulRespawn - 普通死亡后的延期复活流程 |
| [PlayerStronghold.js](file:///D:/yijian18-engine/src/core/scene/PlayerStronghold.js) | 60 |  |  | 有存档上下文时以剧情事实为准 |
| [SceneEntityState.js](file:///D:/yijian18-engine/src/core/scene/SceneEntityState.js) | 24 | SceneEntityState | isDead | Shared entity-state predicates for scene projections and observers. |
| [SceneEntityStore.js](file:///D:/yijian18-engine/src/core/scene/SceneEntityStore.js) | 143 | SceneEntityStore | getById, add, addEnemy, reclassifyAsCorpse, addPickup, addEquipmentItem, remove, removeMany … | 场景实体集合的唯一所有者；所有操作均原地修改稳定数组引用 |
| [SceneNpcInteractionFlow.js](file:///D:/yijian18-engine/src/core/scene/SceneNpcInteractionFlow.js) | 127 | SceneNpcInteractionFlow | updatePresence, handleInput | 通用 NPC 世界交互流 |
| [ScenePlayerLifecycle.js](file:///D:/yijian18-engine/src/core/scene/ScenePlayerLifecycle.js) | 112 | ScenePlayerLifecycle | createOrInherit, configureCleanup, dispose | 统一拥有玩家创建/继承、绑定和 EntityLifecycleSystem 接线 |
| [NameComponent.js](file:///D:/yijian18-engine/src/ecs/components/NameComponent.js) | 62 | NameComponent<Component> | setName, setVisible, setColor | 名字组件 - 存储实体的显示名称 |
| [NpcComponent.js](file:///D:/yijian18-engine/src/ecs/components/NpcComponent.js) | 91 | NpcComponent<Component> | hasInteraction, getIdleText, serialize, deserialize | NPC 组件 - 存储 NPC 的交互/对话/立绘/称号/阵营等配置 |
| [StatsComponent.js](file:///D:/yijian18-engine/src/ecs/components/StatsComponent.js) | 417 | StatsComponent<Component> | update, takeDamage, heal, consumeMana, restoreMana, applyRestoredHp, isAlive, isDead … | 属性组件 - 管理实体的生命值、魔法值和战斗属性 |
| [CharacterScene.js](file:///D:/yijian18-engine/src/scenes/CharacterScene.js) | 683 | CharacterScene<Scene> |  | 角色选择场景 |
| [EntityLifecycleSystem.js](file:///D:/yijian18-engine/src/systems/EntityLifecycleSystem.js) | 123 | EntityLifecycleSystem | protect, unprotect, trackList, untrackList, setOnBeforeRemove, collectDeadEntities, removeDeadEntities, cleanup | EntityLifecycleSystem - 实体生命周期管理系统 |
| [MeditationSystem.js](file:///D:/yijian18-engine/src/systems/MeditationSystem.js) | 189 | MeditationSystem | init, isActive, start, stop, update, checkMovementInterrupt | 冥想/打坐系统 - 管理打坐状态、恢复逻辑、中断检测 |
| [NPCRecruitmentSystem.js](file:///D:/yijian18-engine/src/systems/NPCRecruitmentSystem.js) | 460 | NPCRecruitmentSystem | registerNPC, registerConditionChecker, checkRecruitmentCondition, makeAvailable, recruitNPC, dismissNPC, getNPC, getRecruitedNPCs … | NPCRecruitmentSystem - NPC招募系统 |
| [NPCSystem.js](file:///D:/yijian18-engine/src/systems/NPCSystem.js) | 776 | DialogOption, DialogNode, DialogTree, NPC | isAvailable, getAvailableOptions, addNode, getNode, getStartNode, isInRange, interact, endInteraction … | NPC交互系统 - 管理NPC、对话、商店和任务交互 |
| [PlayerDefeatService.js](file:///D:/yijian18-engine/src/systems/PlayerDefeatService.js) | 124 | PlayerDefeatService | resolve, completeDeferredRespawn, serialize, deserialize | 玩家失败结算 |
| [EntityInspectPanel.js](file:///D:/yijian18-engine/src/ui/EntityInspectPanel.js) | 230 | EntityInspectPanel<UIElement> | setLayoutRectProvider, show, hide, render | 实体信息弹窗（点选物体后的认识世界工具） |
| [NPCPanel.js](file:///D:/yijian18-engine/src/ui/NPCPanel.js) | 317 | NPCPanel | init, createContainer, bindEvents, show, hide, updateNPCInfo, getTypeLabel, updateDialog … | NPC交互面板UI组件 |
| [PlayerInfoPanel.js](file:///D:/yijian18-engine/src/ui/PlayerInfoPanel.js) | 1389 | PlayerInfoPanel<UIElement> | applyPanelLayout, setPlayer, setCompanionEntity, setMemorial, setOnAttributeAllocate, setOnAllocateAttributePoint, setAttributePointsProvider, setOnEquipmentClick … | 属性行中文标签 → stats 字段（属性行「+」加点用） |
| [PlayerStatusHUD.js](file:///D:/yijian18-engine/src/ui/PlayerStatusHUD.js) | 459 | PlayerStatusHUD<UIElement> | setAvatar, setLibraryAvatar, setPlayer, applyPanelDefinition, setPanelRect, setOnboardingComponentState, layout, update … | 内置默认面板矩形 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(7)、「UI 框架」(7)、「ECS 内核」(5)、「世界、地形与移动」(2)、「输入与平台适配」(1)、「场景运行时」(1)、「装备与强化」(1)、「渲染」(1)、「战斗与技能」(1)
- 下游：「三国张角剧情场景流程」(18)、「场景运行时」(13)、「ECS 内核」(4)、「UI 框架」(3)、「战斗与技能」(2)、「物品、背包与掉落」(2)、「引擎内核与注册表」(1)、「世界、地形与移动」(1)、「输入与平台适配」(1)、「AI 与行为」(1)、「军需、运输与遭遇」(1)

### 事件字面量（启发式提取）

- 发布：`dialogAction`、`dialogEnd`、`dialogProgress`、`dialogStart`
- 监听：`dialogAction`、`dialogEnd`、`dialogProgress`、`dialogStart`

### 内容数据
- 数据文件：data/EnemyData.json（enemies: object{14}, templates: object{2}, formations: object{3}）、data/GeneralData.json（generals: object{14}, factions: object{5}, unitTypes: object{9}）
- 内容库 `enemies`（32 条）：野兔(enemy.s01_rabbit)、虚弱的狼(enemy.s01_first_wolf)、追逐野狼(enemy.s01_chase_wolf)、狼王(enemy.s01_wolf_king)、孙夏(enemy.s13_sun_xia)、饥民村民(enemy.s02_villager)、乞讨孩童(enemy.s02_beggar_child)、官军前锋(enemy.s02_lu_vanguard)、官军精锐(enemy.s02_lu_mainforce)、傅燮(enemy.s02_lu_commander)、荒野盗匪(enemy.s01_bandit)、营地拾荒者(enemy.s02_scavenger)、粮仓哨兵(enemy.s09_granary_guard)、官军斥候(enemy.s09_refugee_scout)、颍川黄巾先军(enemy.s03_yellow_turban_soldier)、颍川官军守军(enemy.s03_han_soldier)、波才(enemy.s04_bocai)、张曼成(enemy.s05_zhang_mancheng)、秦颉(enemy.s05_qin_jie)、黄巾兵(enemy.s02_yellow_turban_soldier)、黄巾信众(enemy.s02_believer)、廖化(enemy.s02_hero_liaohua)、裴元绍(enemy.s02_hero_peiyuanshao)、北军督尉(enemy.s03_han_elite_commander)、纵火校尉(enemy.s04_fire_captain)、追击先锋(enemy.s07_vanguard_captain)、陷阵都尉(enemy.s11_siege_commander)、云梯都尉(enemy.s12_ladder_captain)、拾荒者头目(enemy.s02_scavenger_chief)、县兵(enemy.s02_county_guard)、县尉(enemy.s02_county_captain)、护卫乡勇(enemy.s02_militia)
- 内容库 `npcs`（14 条）：黄巾信使(npc.s02_messenger)、张角(npc.s09_zhangjiao)、张梁(npc.s09_zhangliang)、张宝(npc.s09_zhangbao)、黄巾残兵(npc.s09_refugee_soldier)、逃难妇人(npc.s09_refugee_woman)、饥饿孩童(npc.s09_refugee_child)、死去的饥民(npc.s09_refugee_dead)、断臂饥民(npc.s09_one_armed_refugee)、征召官(npc.bnp_recruit_officer)、民夫(npc.s02_worker)、收编官(npc.bnp_muster_officer)、军府主簿(npc.bnp_rank_officer)、黄巾战士（示例）(npc.example.companion)
- 内容库 `players`（1 条）：主角(player)
<!-- AUTO-INVENTORY:END -->
