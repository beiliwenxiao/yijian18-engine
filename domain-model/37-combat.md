# 战斗与技能（combat）

> 层：游戏玩法层｜技能与能力、近战与战斗结算、会战运行时与战役流程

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
### 模块清单（34 个，13,868 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BattleInfoAdapter.js](file:///D:/yijian18-engine/src/core/scene/BattleInfoAdapter.js) | 133 |  |  | BattleInfoAdapter - 战场信息弹窗数据聚合（纯函数，2026-12-07 用户裁定） |
| [BattleSessionFacade.js](file:///D:/yijian18-engine/src/core/scene/BattleSessionFacade.js) | 135 | BattleSessionFacade | ready, openByScene, selectMode, update, registerDefinitions, getDefinition, getSessionState, isBattlefieldActive … | ---- 会话流程 ---- |
| [SceneBattleFlowRegistry.js](file:///D:/yijian18-engine/src/core/scene/SceneBattleFlowRegistry.js) | 107 | SceneBattleFlowRegistry | validate, register, registerMany, getBySceneId, getByBattleId, list, clear | Canonical scene battle-flow metadata registry. |
| [SceneBattleRuntime.js](file:///D:/yijian18-engine/src/core/scene/SceneBattleRuntime.js) | 720 | SceneBattleRuntime | handleResultCommand, registerDefinitions, getDefinition, getSessionState, isBattlefieldActive, canUseRescue, freezeResult, captureCityWarState … | YiJian18-Engine - reusable scene battle session runtime |
| [SceneCombatActions.js](file:///D:/yijian18-engine/src/core/scene/SceneCombatActions.js) | 854 | SceneCombatActions | attackByFacing, attackByDirection, jumpByInput, jumpByDirection, flightByFacing, flightByDirection, throwByFacing, throwByDirection … | SceneCombatActions - 场景层战斗交互动作（框架级） |
| [SceneSkillActions.js](file:///D:/yijian18-engine/src/core/scene/SceneSkillActions.js) | 354 | SceneSkillActions | isAiming, onSkillClicked, checkSkillUsable, useSkillByIndex, useSkillByDirection, setAimPreview, clearAimPreview, enterPCAimMode … | 统一处理技能释放、可用性检查及 PC 瞄准状态 |
| [CombatComponent.js](file:///D:/yijian18-engine/src/ecs/components/CombatComponent.js) | 223 | CombatComponent<Component> | setTarget, clearTarget, hasTarget, canAttack, attack, getAttackCooldownRemaining, addSkill, canUseSkill … | 战斗组件 - 管理实体的战斗相关数据 |
| [AbilitySystem.js](file:///D:/yijian18-engine/src/systems/ability/AbilitySystem.js) | 468 | AbilitySystem | setExecutor, isUnlocked, resolveSkillVariant, resolveSkillView, resolveSkillParams, resolveSkillCosts, canUse, use … | 技能执行准入与运行期参数解析 |
| [index.js](file:///D:/yijian18-engine/src/systems/ability/index.js) | 26 |  |  | ability/index.js |
| [SkillDefinition.js](file:///D:/yijian18-engine/src/systems/ability/SkillDefinition.js) | 269 | SkillDefinition | isLocomotion, hasVariant, resolveVariant, validate, toJSON, fromLegacy | 技能定义（只读） |
| [SkillRegistry.js](file:///D:/yijian18-engine/src/systems/ability/SkillRegistry.js) | 116 | SkillRegistry | register, registerAll, registerLegacyAll, get, has, getAll, getByTag, getByCategory … | 技能定义注册表 |
| [AmmoService.js](file:///D:/yijian18-engine/src/systems/AmmoService.js) | 120 | AmmoService | resolveAmmoWeapon, peek, consume | 箭矢消耗服务（P16） |
| [BattleEntryService.js](file:///D:/yijian18-engine/src/systems/BattleEntryService.js) | 385 | BattleEntryService | joinBattle, leaveBattle, boundaryCheck, getSession, getIdentity, canIssueBattleOrder, canAdjustDeployment, serialize … | BattleEntryService - 三种入场身份与进退战斗（模块 6 · 6C） |
| [BattlefieldRuntimeSystem.js](file:///D:/yijian18-engine/src/systems/BattlefieldRuntimeSystem.js) | 460 | BattlefieldRuntimeSystem | reset, start, update, stop, getSnapshot, serialize, validateSerialized, deserialize … | Coordinates a live battle without owning CombatSystem, AISystem or entity state. |
| [BattlePoolReserve.js](file:///D:/yijian18-engine/src/systems/BattlePoolReserve.js) | 55 |  |  | B6 战场兵力池（总池 / 同屏 / 补员）的唯一算法 |
| [BattleScale.js](file:///D:/yijian18-engine/src/systems/BattleScale.js) | 39 |  |  | B5 战场规模唯一口径 |
| [BattleSettlementService.js](file:///D:/yijian18-engine/src/systems/BattleSettlementService.js) | 705 | BattleSettlementService | settleBattle, applyCommanderKilled, applyVictory, redeem, autoRedeemOnVictory, recoverSupply, listSupplyCaches, getLedger … | BattleSettlementService - 战败 / 逃亡两本账（模块 6 · 6D） |
| [BattleSystem.js](file:///D:/yijian18-engine/src/systems/BattleSystem.js) | 237 | BattleSystem | reset, start, rehydrate, selectMode, reportResult, freezeResult, evaluateOutcome, filterEffectAmount … | BattleSystem owns the irreversible mode choice and the single frozen result. |
| [CombatSystem.js](file:///D:/yijian18-engine/src/systems/CombatSystem.js) | 4450 | CombatSystem | setEffectAmountFilter, setPlayerEntity, update, cleanupBlockedAttacks, activateBlock, getBlockCooldownRemaining, getBlockCooldownTotal, isBlocking … | 战斗系统 - 处理目标选择、攻击、技能释放等战斗逻辑 |
| [DodgeSystem.js](file:///D:/yijian18-engine/src/systems/DodgeSystem.js) | 200 | DodgeSystem | setParticleSystem, setFloatingTextManager, resolveBodySize, resolveDodgeDistance, startDodge, isDodging, update, getDodgeCooldownRemaining … | DodgeSystem - 闪避系统 |
| [EnemySkillDirector.js](file:///D:/yijian18-engine/src/systems/EnemySkillDirector.js) | 446 | EnemySkillDirector | setSkillRegistry, hasAttackActions, update, resetEntity, clear | 敌人攻击编排调度器 - 按 aiProfile.attackActions 逐帧调度普攻与技能 |
| [FormationResolver.js](file:///D:/yijian18-engine/src/systems/FormationResolver.js) | 398 |  |  | FormationResolver.js —— 军阵解析（模块 5 / 5B） |
| [HeroAuraResolver.js](file:///D:/yijian18-engine/src/systems/HeroAuraResolver.js) | 122 |  |  | HeroAuraResolver - 主将光环与入场位置（模块 6 · 6C/6D） |
| [MeleeAttackSystem.js](file:///D:/yijian18-engine/src/systems/MeleeAttackSystem.js) | 890 | MeleeAttackSystem | init, setPlayerEntity, setEntities, update, checkIsRangedWeapon, getAttackDistance, performSectorAttack, isPointInSector … | MeleeAttackSystem - 近战/远程扇形攻击系统 |
| [CombatResolver.js](file:///D:/yijian18-engine/src/systems/resolvers/CombatResolver.js) | 191 |  | resolveAttack, resolveSkillAttack, snapshot | 战斗结算纯函数（§13 约定1/5/6）—— 权威伤害裁决集中于此，便于将来 Golang 移植/服务器权威 |
| [SkillArea.js](file:///D:/yijian18-engine/src/systems/SkillArea.js) | 91 |  |  | 技能影响区域（AOE 形状）的归一化与命中判定 |
| [TerrainCombatResolver.js](file:///D:/yijian18-engine/src/systems/TerrainCombatResolver.js) | 87 |  |  | TerrainCombatResolver.js —— 地势战斗修正（M5 · 5C） |
| [VehicleWeaponSystem.js](file:///D:/yijian18-engine/src/systems/VehicleWeaponSystem.js) | 95 | VehicleWeaponSystem | handleIntent, dispose | 将乘员攻击意图路由为载具武器领域事务 |
| [BattleHudView.js](file:///D:/yijian18-engine/src/ui/BattleHudView.js) | 88 | BattleHudView<UIElement> | setSnapshot, clear, render | YiJian18-Engine - read-only live battle HUD |
| [BattleInfoPanel.js](file:///D:/yijian18-engine/src/ui/BattleInfoPanel.js) | 252 | BattleInfoPanel<UIElement> | setVisible, hide, render | 战场信息弹窗（军团战斗时的战场态势总览，2026-12-07 用户裁定） |
| [BattleModeView.js](file:///D:/yijian18-engine/src/ui/BattleModeView.js) | 169 | BattleModeView<UIElement> | open, close, setBusy, handleInput, render | UI only emits commands; BattleSystem owns the irreversible decision. |
| [BattleResultView.js](file:///D:/yijian18-engine/src/ui/BattleResultView.js) | 236 | BattleResultView<UIElement> | open, close, handleInput, render | YiJian18-Engine - read-only battle result modal |
| [SkillBar.js](file:///D:/yijian18-engine/src/ui/SkillBar.js) | 530 | SkillBar<UIElement> | updateSize, setSkills, update, render, renderSkillSlot, renderSkillIcon, drawSwordIcon, drawFireballIcon … | 技能栏组件 |
| [SkillWheelOverlay.js](file:///D:/yijian18-engine/src/ui/SkillWheelOverlay.js) | 217 | SkillWheelOverlay<UIElement> | setSkills, open, close, setSelectedIndex, render, handleMouseClick | SkillWheelOverlay - 手柄技能环形轮盘 UI |

### 代码依赖（按 import 计数）

- 上游：「UI 框架」(9)、「引擎内核与注册表」(8)、「输入与平台适配」(7)、「军团与大地图战争」(3)、「表现配置、特效与音频」(2)、「效果与状态」(2)、「角色、NPC 与实体生命周期」(2)、「ECS 内核」(1)
- 下游：「三国张角剧情场景流程」(22)、「场景运行时」(15)、「UI 框架」(6)、「ECS 内核」(2)、「场景编辑器」(2)、「引擎内核与注册表」(1)、「AI 与行为」(1)、「军团与大地图战争」(1)、「效果与状态」(1)、「角色、NPC 与实体生命周期」(1)、「军需、运输与遭遇」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `battleIntegration`（BATTLE_INTEGRATION_SCHEMA） | `resultSource*`(enum(localMock\|external))、`localMock`(object)、`external`(object) |
| `battleResourceTransfer`（BATTLE_RESOURCE_TRANSFER_SCHEMA） | `fromCityId*`(string)、`toCityId*`(string)、`resources*`(object) |
| `battleResult`（BATTLE_RESULT_SCHEMA） | `schemaVersion*`(integer)、`resultId*`(string)、`responseId*`(string)、`battleId*`(string)、`winnerFactionId*`(string)、`casualties*`(object)、`capturedResources*`(object)、`resourceTransfer*`(object)、`affectedCityId*`(string)、`cityDamage*`(number)、`damagedResourceNodeIds*`(array)、`completedAt*`(integer) |

### 内容数据
- 工程字段：battles（array[7]）
- 数据文件：config/skills.json（version: number, description: string, skills: array[13]）
- 内容库 `combatSkills`（0 条）：空
<!-- AUTO-INVENTORY:END -->
