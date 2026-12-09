# 三国张角剧情场景流程（game.story）

> 层：游戏玩法层｜示例游戏的场景基类与 S01–S14 各场景的剧情编排代码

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
### 模块清单（24 个，18,424 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BaseGameScene.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScene.js) | 80 | BaseGameScene<BaseGameScenePresentation> | update, render, exit, eventTargetFlash, flashEventTarget | 场景薄组合根 |
| [BaseGameSceneBehaviors.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js) | 854 | BaseGameSceneBehaviors<BaseGameSceneSetup> | initializeUIPanels, onItemUsed, submitItemIntent, publishApplicationEvent, getItemLifecycleProjection, seedItemLifecycleProjection, onItemGained, onEquipmentChanged … | BaseGameScene - 游戏场景基类 |
| [BaseGameSceneGameplayHooks.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js) | 302 | BaseGameSceneGameplayHooks<BaseGameSceneBehaviors> | removeDeadEntities, handlePickupClick, enqueueInteract, resolvePlayerDefeatResolution, resolvePlayerRespawnPosition, onPlayerDefeatResolved, isPlayerActionLocked, isPlayerMovementLocked … | 通用场景玩法兼容钩子 |
| [BaseGameScenePresentation.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScenePresentation.js) | 453 | BaseGameScenePresentation<BaseGameSceneGameplayHooks> | startTransition, isTransitioning, transitionPhase, resetTransition, updateTransition, renderTransition, handleUIClick, handleTeleport … | 场景表现与兼容转发层；不拥有领域状态或生命周期 owner |
| [BaseGameSceneSetup.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js) | 1429 | BaseGameSceneSetup<Scene> | configureSceneBattleFlows, getBattleFlowByScene, getBattleFlowById, getBattleFlows, setSceneManager, setSystemMenuCallback, openSystemMenu, setUiChromeHidden … | BaseGameScene - 游戏场景基类 |
| [DataDrivenPrologueScene.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js) | 2149 | DataDrivenPrologueScene<BaseGameScene> | getPanoramaOverlay, setProgressionBootstrap, renderWorldMapBaseLayer, notifyOnboardingControlActivated, enter, update, handleBasicAttackIntent, canPerformBasicAttack … | DataDrivenPrologueScene - 数据驱动 S01–S14 世界场景 |
| [S01S02SceneFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js) | 2581 | S01S02Coordinator | openShelterChest, handleShelterChestCommand, enterShelter, leaveShelter, markBackpackOpened, projectRestoredAtmosphere, projectRestoredProgress, reconcileS02RestoredState … | P1.1/P1.3 S01 生存流程协调器；领域写入统一提交 canonical command |
| [S02ArmyRescueFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) | 2264 | S02ArmyRescueCoordinator | update, recruitSoldier, ritualStep, startRevolt, finishRevolt, startRaid, resumeRaid, defeatRaid … | S02ArmyRescueCoordinator - S02 废弃营地「山道救援」流程协调器（M4） |
| [S02BattleFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S02BattleFlow.js) | 452 | S02BattleFlow | startRevolt, finishRevolt, startRaid, resumeRaid, update, defeat | S02BattleFlow - S02 两场战斗的刷兵逻辑（⑨ 起事 / 围剿） |
| [S02RitualFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js) | 718 | S02RitualFlow | step, servedCount, coinCount, believersCount, update | S02RitualFlow - 荒村符水/铜钱剑交互流程（v3 任务链 ⑤⑥） |
| [S03S08SceneFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S08SceneFlow.js) | 358 | S03S08Coordinator<SceneFlowCoordinator> | travelToS03, checkS03Exit, startS04BocaiRescue, completeS04BocaiEvacuation, openS04RouteChoice |  |
| [S03S14BattleCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S14BattleCoordinator.js) | 611 | S03S14BattleCoordinator | initialize, settle, open, selectMode, update, getDefinition, getRescueDefinition, hasRescueDefinition … | 无 battleId→armyId 映射时回落到玩家（黄巾、非 AI）军团 |
| [S04RouteCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S04RouteCoordinator.js) | 132 | S04RouteCoordinator | getRoute, getCommittedRoute, validateOpen, validateSelection, commit | 只拥有路线领域事务；UI、场景传送和历史演出由调用方编排 |
| [S05SceneFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S05SceneFlow.js) | 522 | S05SceneCoordinator<SceneFlowCoordinator> | prepareS05Mine, showS05MineStatus, completeS05MineRetreat, startS05ZhangManchengRescue, checkS05Exit |  |
| [S06SceneFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S06SceneFlow.js) | 348 | S06SceneCoordinator<SceneFlowCoordinator> | startS06FieldConstruction, openS06DefenseChoice, completeS06Recall |  |
| [S07S08SceneFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S07S08SceneFlow.js) | 419 | S07S08Coordinator<SceneFlowCoordinator> | commitS07DelayPoint, checkS07Exit, openS08RetreatChoice, completeS08Recall | 西华战略资源键 → 玩家可读名称（提示文案不直接显示内部键） |
| [S09RefugeeFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S09RefugeeFlow.js) | 511 | S09RefugeeCoordinator<SceneFlowCoordinator> | acceptEnlistment, advanceGameDay, bindSiegeIntervention, failSiegeIntervention, installCitySummaryUI, installSupplyStatusUI, updateSupplyStatus, updateCitySummary … | 广宗攻城战规模（粮道三期） |
| [S10ConstructionFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S10ConstructionFlow.js) | 884 | S10ConstructionCoordinator<SceneFlowCoordinator> | startS10Construction, cancelS10Construction, repairS10Structure, mountS10ArrowTower, leaveS10ArrowTower, interactS10Structure, getCampPanelSnapshot, startFromCampPanel … | S10 拒马在战役场景里的实体障碍（2026-12-08 用户裁定 |
| [S10StoryFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S10StoryFlow.js) | 184 | S10StoryCoordinator<SceneFlowCoordinator> | commitS10ZhangJiaoDeath, acknowledgeS10TemporaryCamp, completeS10CampRelocation | B3 根据地 |
| [S11S12Coordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S11S12Coordinator.js) | 515 | S11S12Coordinator | reset, getState, serialize, validateSerialized, deserialize, startS11Rescue, advanceBeaconStage, completeS11GuardRally … | S11/S12 历史内容编排器 |
| [S11S14SceneFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S11S14SceneFlow.js) | 1550 | S11S14SceneCoordinator<SceneFlowCoordinator> | executeRescueCommand, interactS11Horse, mountS11Horse, leaveS11Horse, useS12LadderEntry, burnS12Ladder, startS11Rescue, advanceRescueBeacon … | S11–S14 历史场景编排器 |
| [S13BattlePoolFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S13BattlePoolFlow.js) | 191 | S13BattlePoolFlow | start, update | B6 S13 精山兵力池 |
| [S13S14Coordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S13S14Coordinator.js) | 303 | S13S14Coordinator | resolvePostS12Target, commitS13Choice, normalizeEndingSnapshot, createEndingSnapshot, resolveResourceDivergence, commitResourceDivergence, selectConfiguredEnding, commitEnding | Demo 历史编排器；所有持久化、战果事务、检查点和演出均通过依赖注入 |
| [SanguoSceneLifecycleCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js) | 614 | SanguoSceneLifecycleCoordinator<SceneFlowCoordinator> |  | 《三国张角传》的场景生命周期领域编排 |

### 代码依赖（按 import 计数）

- 上游：「任务、触发、教程与对话」(33)、「场景运行时」(28)、「战斗与技能」(22)、「表现配置、特效与音频」(18)、「UI 框架」(18)、「角色、NPC 与实体生命周期」(18)、「物品、背包与掉落」(17)、「世界、地形与移动」(16)、「输入与平台适配」(11)、「军需、运输与遭遇」(11)、「渲染」(10)、「引擎内核与注册表」(8)、「大地图与行军」(7)、「建设与城镇治理」(7)、「军团与大地图战争」(5)、「命令、事务与事件总线」(5)、「ECS 内核」(4)、「角色成长」(4)、「装备与强化」(3)、「效果与状态」(3)、「存档与快照」(2)、「动画与骨骼」(2)、「资源与清单」(2)、「采集与生产锻造」(1)
- 下游：「引擎内核与注册表」(1)

### 事件字面量（启发式提取）

- 发布：`gainedPopupClosed`、`itemUsed`、`jumpPerformed`、`panelOpen`、`playerMoved`
- 监听：无
<!-- AUTO-INVENTORY:END -->
