# 战斗与技能（combat）

> 层：游戏玩法层｜技能定义与执行准入、近战与战斗结算、会战运行时（阵型·地形·规模）、战役入口与战果结算

## 1. 领域定义

本上下文承担两级战斗。**角色级实时战斗**：玩家在场景内近战扇形、远程射击、技能施放、闪避、格挡、弹药消耗的结算，以及敌人按 `aiProfile.attackActions` 编排的普攻与技能，伤害公式集中在一个权威纯函数里。**战役级会战**：以 `battleId` 标识的战役会话——玩家选择观战或介入、实时战场按阵型部署与士气推导胜负、战果冻结后经命令落账（城池资源、军团战败/逃亡两本账、成长奖励）并写入存档与剧情统计。ability 目录（[AbilitySystem.js](file:///d:/yijian18-engine/src/systems/ability/AbilitySystem.js)）就是技能的执行层：定义注册、解锁判定、冷却消耗校验、运行期参数强化，不是另一类实体。

**负责**

- 技能定义与执行：[SkillDefinition.js](file:///d:/yijian18-engine/src/systems/ability/SkillDefinition.js)（只读定义与形态 variants）、[SkillRegistry.js](file:///d:/yijian18-engine/src/systems/ability/SkillRegistry.js)（注册表）、AbilitySystem（准入与参数解析，执行器转交 CombatSystem）。
- 实时战斗结算：[CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js)（目标选择、攻击、技能、格挡、掉落与死亡钩子）、[MeleeAttackSystem.js](file:///d:/yijian18-engine/src/systems/MeleeAttackSystem.js)（扇形攻击）、[DodgeSystem.js](file:///d:/yijian18-engine/src/systems/DodgeSystem.js)（闪避滑步）、[AmmoService.js](file:///d:/yijian18-engine/src/systems/AmmoService.js)（箭矢）、[SkillArea.js](file:///d:/yijian18-engine/src/systems/SkillArea.js)（AOE 形状）、[CombatResolver.js](file:///d:/yijian18-engine/src/systems/resolvers/CombatResolver.js)（权威伤害裁决）。
- 敌人攻击编排：[EnemySkillDirector.js](file:///d:/yijian18-engine/src/systems/EnemySkillDirector.js)，由 AI 系统逐帧驱动（见第 5 节）。
- 会战运行时：[BattleSystem.js](file:///d:/yijian18-engine/src/systems/BattleSystem.js)（模式选择与战果冻结）、[BattlefieldRuntimeSystem.js](file:///d:/yijian18-engine/src/systems/BattlefieldRuntimeSystem.js)（战场快照与胜负信号）、[FormationResolver.js](file:///d:/yijian18-engine/src/systems/FormationResolver.js)（军阵解析）、[HeroAuraResolver.js](file:///d:/yijian18-engine/src/systems/HeroAuraResolver.js)（主将光环）、[BattleScale.js](file:///d:/yijian18-engine/src/systems/BattleScale.js)（规模口径）、[BattlePoolReserve.js](file:///d:/yijian18-engine/src/systems/BattlePoolReserve.js)（兵力池补员）、[BattleEntryService.js](file:///d:/yijian18-engine/src/systems/BattleEntryService.js)（三种入场身份）、[BattleSettlementService.js](file:///d:/yijian18-engine/src/systems/BattleSettlementService.js)（战败/逃亡两本账）、[TerrainCombatResolver.js](file:///d:/yijian18-engine/src/systems/TerrainCombatResolver.js)（地势修正，见第 8 节接线状态）。
- 会话门面与界面：[BattleSessionFacade.js](file:///d:/yijian18-engine/src/core/scene/BattleSessionFacade.js)、[SceneBattleRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneBattleRuntime.js)、[SceneBattleFlowRegistry.js](file:///d:/yijian18-engine/src/core/scene/SceneBattleFlowRegistry.js)、[SceneCombatActions.js](file:///d:/yijian18-engine/src/core/scene/SceneCombatActions.js)、[SceneSkillActions.js](file:///d:/yijian18-engine/src/core/scene/SceneSkillActions.js)、[BattleInfoAdapter.js](file:///d:/yijian18-engine/src/core/scene/BattleInfoAdapter.js)，以及 [SkillBar.js](file:///d:/yijian18-engine/src/ui/SkillBar.js)、[SkillWheelOverlay.js](file:///d:/yijian18-engine/src/ui/SkillWheelOverlay.js) 和会战四视图。
- 乘员武器意图路由：[VehicleWeaponSystem.js](file:///d:/yijian18-engine/src/systems/VehicleWeaponSystem.js)。
- 组件 [CombatComponent.js](file:///d:/yijian18-engine/src/ecs/components/CombatComponent.js)（目标、攻击冷却、技能冷却与施法状态）。

**不负责**

- 状态效果、元素相克表、兵种克制表与阵型加成表、修正管线：归「效果与状态」（effects）。CombatSystem 是它们的调用方（创建 ElementSystem、乘算 UnitCombatModifiers）。
- 兵种定义、军团编制、将令与阵型站位、战果的城池落账内核：归「军团与大地图战争」（war.army）。CityWarSystem 由 SceneBattleRuntime 创建并调用，但属于 war.army。
- 掉落物生成、拾取与倒地掉落投影：归「物品、背包与掉落」（items）。CombatSystem 经 `onLootDrop` 与 `onDownedDropCallback` 回调把事实交出去，AmmoService 经注入的背包事务扣箭矢。
- 载具与粮草账本本体：归「军需、运输与遭遇」（logistics）。两本账的军团读写经适配器落到 FoodLedgerSystem。
- 角色属性组件、阵营规则、死亡倒计时与复活：归「角色」（character）。
- 具体战役的剧情编排（S03–S13 协调器、命令路由）：归「三国张角剧情场景流程」（game.story）。
- 技能解锁效果的产出（技能树/天赋）：归「角色成长」（progression）。

**上游与下游**

- 上游：engine.kernel（GameLoader 创建 BattleClient 与 SkillRegistry）、ecs、ui.framework、input.platform、character、presentation、effects、war.army。
- 下游：scene.runtime（装配器与帧管线）、game.story（战斗协调器）、ai（驱动 EnemySkillDirector）、ui.framework、editor.scene（形状画布消费 SkillArea）、war.army、effects、logistics。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 技能定义（SkillDefinition） | 只读描述「技能是什么」：目标方式、分类、参数、消耗、形态；不保存任何运行状态 | [SkillDefinition.js](file:///d:/yijian18-engine/src/systems/ability/SkillDefinition.js#L64-L119) | config/skills.json 的 skills 条目 |
| 技能形态（variant） | 同一技能的另一种玩法版本（如劈砍的旋风斩）；由成长效果的 `skill.<id>.variant` 规则选择 | [SkillDefinition.js](file:///d:/yijian18-engine/src/systems/ability/SkillDefinition.js#L42-L47) | skills 条目的 variants |
| 技能执行准入（AbilitySystem） | 能否释放：解锁、冷却、消耗、距离、目标、施法状态；执行器失败时回滚消耗与冷却 | [AbilitySystem.js](file:///d:/yijian18-engine/src/systems/ability/AbilitySystem.js#L295-L389) | 运行时对象 |
| 解锁（unlock） | 成长系统产出 `skill.unlock` 效果；附身实体可经 `availableSkillIds` 固有解锁 | [AbilitySystem.js](file:///d:/yijian18-engine/src/systems/ability/AbilitySystem.js#L82-L89) | 效果来源归 progression |
| 权威伤害裁决（CombatResolver） | 纯函数集中基础/技能两类伤害公式，只算不扣血；随机必须注入 RNG | [CombatResolver.js](file:///d:/yijian18-engine/src/systems/resolvers/CombatResolver.js#L13-L27) | 运行时对象 |
| 实时战斗（combat） | 场景内单兵交战，CombatSystem 的领域；240px 敌意接近拉战、5 秒脱战倒数 | [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L184-L190) | 运行时对象 |
| 战役会话（battle session） | 有 battleId 的会战：模式（观战/介入）一次锁定、战果单次冻结 | [BattleSystem.js](file:///d:/yijian18-engine/src/systems/BattleSystem.js#L6-L16) | 运行时对象，可序列化 |
| 战役定义（battle definition） | battles 配置条目：参战阵营、createParams、胜负优先级、模式卡文案 | [S04.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/battles/S04.json#L1-L57) | game.project.json 的 battles 键 |
| 入场身份（identity） | takeover 接管 / support 支援 / observe 旁观三种；接管每场 1 次，逃亡后禁止再接管 | [BattleEntryService.js](file:///d:/yijian18-engine/src/systems/BattleEntryService.js#L32-L56) | 会话账，可序列化 |
| 军阵（formation） | 军阵定义解析为行列部署槽位、姿态与攻防修正；策略别名归一到 7 种规范策略 | [FormationResolver.js](file:///d:/yijian18-engine/src/systems/FormationResolver.js#L27-L129) | library.json 的 formations（归 war.army） |
| 主将光环（aura） | 主将一律下场、光环常驻；多光环连乘，乘区钳制 0.1~10 | [HeroAuraResolver.js](file:///d:/yijian18-engine/src/systems/HeroAuraResolver.js#L12-L24) | 武将定义的 aura（归 war.army） |
| 战场规模（scale） | `scale: {pool, screen}`：总兵力池与同屏上限；兼容旧 total/screenCap | [BattleScale.js](file:///d:/yijian18-engine/src/systems/BattleScale.js#L13-L33) | 战役定义的 scale |
| 兵力池（battle pool） | `{total, screen, reserve, defeated}` 四数状态；同屏补员与「击破 total 即胜」的唯一算法 | [BattlePoolReserve.js](file:///d:/yijian18-engine/src/systems/BattlePoolReserve.js#L9-L54) | 运行时对象 |
| 战场士气（morale） | BattlefieldRuntimeSystem 每帧推导：初始士气 − 伤亡比×75 − 掉血比×35；与军团账本 morale 是两回事 | [BattlefieldRuntimeSystem.js](file:///d:/yijian18-engine/src/systems/BattlefieldRuntimeSystem.js#L342-L397) | 军团 morale 归 war.army 账 |
| 攻击编排（attackActions） | 敌人定义的普攻/技能序列：间隔兼开场延迟、链式触发、冷却硬闸；由 AI 系统驱动 | [EnemySkillDirector.js](file:///d:/yijian18-engine/src/systems/EnemySkillDirector.js#L13-L38) | enemy 定义的 ai.attackActions |
| 前摇预警（telegraph） | Boss 普攻与敌方施法先画形状化攻击范围（圆/矩形/多边形），到点在锁定落点结算，可跑位躲避 | [EnemySkillDirector.js](file:///d:/yijian18-engine/src/systems/EnemySkillDirector.js#L351-L403) | telegraph.windupMs |
| 战果（BattleResult） | 规范模型约束的结算单：胜方、伤亡、资源转移、城损；冻结后不可再生 | [BattleResultView.js](file:///d:/yijian18-engine/src/ui/BattleResultView.js#L42-L65) | 见第 6 节 BATTLE_RESULT_SCHEMA |
| 战斗账本（battle ledger） | 战败/逃亡各自独立记账（士气阶梯、随机减兵/丢辎重、散兵与辎重缓存）；战胜另记 `victory`：败方战损 × 政治转化率 → 后备俘虏，同 battleId 幂等 | [BattleSettlementService.js](file:///d:/yijian18-engine/src/systems/BattleSettlementService.js#L12-L29) | 存档 gameplay.warLogistics 段 |
| 洗刷（redemption） | 逃亡污点的回补：白名单主将走剧情命令，其余同军团胜利自动洗刷一次 | [BattleSettlementService.js](file:///d:/yijian18-engine/src/systems/BattleSettlementService.js#L496-L555) | 工程键 battleIntervene（缺省内置） |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 战役会话 | BattleSystem | 状态单向 idle→awaitingMode→active→resolved；模式一经选择锁定，换选拒绝（modeLocked）；战果只冻结一次，battleId 必须与定义一致，不同 resultId 再冻结拒绝；操作以 operationId 记账，同指纹重放同结果 | [BattleSystem.js](file:///d:/yijian18-engine/src/systems/BattleSystem.js#L79-L140) |
| 战场编排 | BattlefieldRuntimeSystem | 只有 BattleSystem 处于 ACTIVE 才能开战；参战实体必须带 battleParticipant 标签且阵营齐全，缺阵营拒绝开战；介入模式玩家换阵营并挂 battleIntervenor 标签，停止时恢复；快照可校验可恢复，参与者 id 去重 | [BattlefieldRuntimeSystem.js](file:///d:/yijian18-engine/src/systems/BattlefieldRuntimeSystem.js#L53-L115) |
| 入场会话账 | BattleEntryService.sessions | 每个 battleId 一条；takeovers/supportUsed/rejoinForbidden 累计不减；支援必须本人抵达且每场限一次；现场接管离开场景按逃亡处理，越界须先确认否则夹回边界内 | [BattleEntryService.js](file:///d:/yijian18-engine/src/systems/BattleEntryService.js#L122-L303) |
| 战斗账本 | BattleSettlementService | 战败与逃亡互不折算；同一 battleId 的同一事件只结算一次（幂等）；随机减兵/丢辎重以 battleId 哈希为种子，读档重放结果一致；兵力地板 0.30，触地板只丢辎重不再减兵；战胜俘虏接收失败时不落 `victory` 账、不清连败，允许重试补发 | [BattleSettlementService.js](file:///d:/yijian18-engine/src/systems/BattleSettlementService.js#L261-L605) |
| 兵力池 | BattlePoolReserve 的状态对象 | screen ≤ total；补员量 = min(同屏缺口, 余量)；阵亡累计到 defeated，达到 total 即判胜 | [BattlePoolReserve.js](file:///d:/yijian18-engine/src/systems/BattlePoolReserve.js#L22-L54) |
| 技能定义表 | SkillRegistry | 定义经 validate 后只读注册；批量注册时非法条目跳过并汇总错误；旧版自由对象经 fromLegacy 升格 | [SkillRegistry.js](file:///d:/yijian18-engine/src/systems/ability/SkillRegistry.js#L30-L65) |
| 实体战斗状态 | CombatComponent | 组件类型 `combat`：目标、攻击冷却、技能冷却表、施法状态互斥（isCasting 期间不能再起手）；组件自身无序列化方法 | [CombatComponent.js](file:///d:/yijian18-engine/src/ecs/components/CombatComponent.js#L24-L51) |
| 伤害事件 | applyDamage 的返回值 | 直接落账时同步执行终态（扣耐久、飘字、掉落、死亡链）；defer 模式返回 finalize/rollback，调用方确认后执行，回滚只在血量未被再次修改时生效 | [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L1559-L1668) |
| 场景战役元数据 | SceneBattleFlowRegistry | 场景 `gameplay.battleFlow` 必填 12 个字符串字段与 worldChanges；双索引 sceneId/battleId 各只允许一条，登记后深冻结 | [SceneBattleFlowRegistry.js](file:///d:/yijian18-engine/src/core/scene/SceneBattleFlowRegistry.js#L40-L105) |

## 4. 领域事件与命令

### 发布的领域事件

本上下文的模块大多以构造注入的 `onEvent` 回调上报事实，不直接进事件总线；只有击杀事实经场景转为应用事件（经命令网关提交后分发）。

| 通道 | 事件 | 载荷要点 | 发送位置 |
|---|---|---|---|
| 应用事件 | `enemy.killed` | `entityId`、`enemyRole`、`corpseReady` | CombatSystem.onKillCallback → 场景 `onEnemyKilled` → [S01S02SceneFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S01S02SceneFlow.js#L993-L1002) 的 publishApplicationEvent |
| onEvent 回调 | `battleStarted` / `battleRehydrated` / `battleModeSelected` / `battleResolved` | battleId、response、mode、result | [BattleSystem.js](file:///d:/yijian18-engine/src/systems/BattleSystem.js#L53-L138) |
| onEvent 回调 | `battlefieldStarted` / `battlefieldResolved` | 战场快照 / result+snapshot | [BattlefieldRuntimeSystem.js](file:///d:/yijian18-engine/src/systems/BattlefieldRuntimeSystem.js#L85-L102) |
| onEvent 回调 | `battle.join` / `battle.leave` | battleId、identity、plan / reason、effects | [BattleEntryService.js](file:///d:/yijian18-engine/src/systems/BattleEntryService.js#L186-L260) |
| onEvent 回调 | `army.defeated` / `army.commanderFled` / `army.commanderKilled` / `army.redeemed` / `army.supplyRecovered` | armyId、battleId、morale、lostTroops、lostSupply 等 | [BattleSettlementService.js](file:///d:/yijian18-engine/src/systems/BattleSettlementService.js#L420-L600) |
| onEvent 回调 | `abilityUsed` / `abilityRejected` / `abilityFailed` / `castCompleted` | casterId、skillId、reason | [AbilitySystem.js](file:///d:/yijian18-engine/src/systems/ability/AbilitySystem.js#L296-L461) |
| 回调出口 | 掉落（onLootDrop）、倒地掉落（onDownedDropCallback）、玩家死亡（onPlayerDeathCallback）、伤害监听（addDamageListener）、技能施放监听（addSkillCastListener） | 事实对象 | [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L4374-L4404)，由装配器与场景接线 |

### 消费的领域事件

无按事件名订阅的领域事件。场景向 BattleSystem 注入 `filterEffectAmount`，CombatSystem 据此在结算前过滤观战/介入的伤害与治疗（见第 8 节）。

### 对外命令与入口方法

| 入口 | 方法或命令 | 说明 |
|---|---|---|
| 事务通道命令（装配器登记） | `battle.entry.join` / `battle.entry.leave`、`battle.settle`、`battle.supply.recover`、`battle.redeem` | 分别转调 BattleEntryService 与 BattleSettlementService，见 [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2446-L2498) |
| 标准动作 | `battle.command`（战役命令） | 描述符引用 battles 定义；示例工程由 SanguoDomainCommandFacade 把 `battle.settle` 路由到 S03S14BattleCoordinator（game.story） |
| JSON-RPC 战斗契约 | BattleClient 的 `createBattle` / `intervene` / `reportBattleResult` | 战果来源的统一传输缝；BattleSystem 只面对这三个方法 |
| 会话流程（Facade） | `openByScene` / `selectMode` / `update` / `settleFrozenResult` / `capture` / `restore` | 内容层与战斗运行时的唯一出入口；update 只挂起战果，结算必须由 battle.settle 命令触发 |
| 实时战斗 | CombatSystem 的 `performAttack` / `executeSkill` / `applyDamage` / `calculateDamage`；MeleeAttackSystem 的 `performSectorAttack`；DodgeSystem 的 `startDodge`；AbilitySystem 的 `use` | 系统直改组件状态（stats.hp、mp/stamina、combat 冷却表、transform 位置），不经命令网关 |
| 敌人编排 | EnemySkillDirector 的 `update(entity, entities, combatSystem)` | 由 AISystem 每实体调用，basic 走 performAttack、skill 走 executeSkill |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 场景运行时 scene.runtime | 宿主 | 装配器创建 CombatSystem、DodgeSystem、MeleeAttackSystem、AmmoService 并接线回调，configureAbilities 创建 AbilitySystem 并把 SkillRegistry 注入 EnemySkillDirector，configureSharedSystems 创建两本账与入场服务；帧管线按固定顺序更新这些系统 |
| 命令、事务与事件总线 command.transaction | 事务通道；防腐层 | 会战结算走 `battle.settle` 等命令；BattleSystem 只面对 BattleClient 三方法，不接触 JSON-RPC 报文；resultSource 配置决定本地模拟或远端传输 |
| AI 与行为 ai | 上游 / 下游 | AISystem 构造 EnemySkillDirector 并在每实体决策前调用：有攻击编排的敌人普攻/技能触发让位本调度器，AI 控制器只负责索敌与走位（[AISystem.js](file:///d:/yijian18-engine/src/systems/AISystem.js#L640)） |
| 军团与大地图战争 war.army | 上游 / 下游 | 上游：CombatSystem import ArmyCommandSystem 的 resolveUnitClass 与兵种升级系统 UnitSystem；军阵/武将定义由对方提供。下游：BattleSettlementService 经适配器读写军团账本，SceneBattleRuntime 默认战果结算走对方的 CityWarSystem |
| 效果与状态 effects | 上游 / 下游 | CombatSystem 创建 ElementSystem 并在伤害结算调用；结算末段乘上 UnitCombatModifiers 的兵种克制与阵型加成；修正管线与地势修正的接线状态见第 8 节 |
| 物品、背包与掉落 items | 上游 / 下游（经注入与回调，无 import） | AmmoService 经装配器注入的 InventoryTransactionService 扣箭矢；掉落与倒地掉落事实经回调交由对方投影 |
| 角色成长 progression | 上游 / 下游 | 技能解锁效果来自技能树；会战成长奖励经 progression.grantPointsOnce 发放，观战不发（[SceneBattleRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneBattleRuntime.js#L496-L542)） |
| 三国张角剧情场景流程 game.story | 上游 / 下游 | S03S14BattleCoordinator 读 battles 配置、装配 SceneBattleRuntime 与 Facade、注册流程元数据、接管结算钩子与读档补发 battle.settle；S02/S13 等场景复用兵力池算法 |
| 军需、运输与遭遇 logistics | 上游 / 下游 | VehicleWeaponSystem 把炮手意图转成对方的 fireCatapult 领域事务；两本账的散兵与辎重写入粮草账本 |
| 角色 character | 上游 | StatsComponent（血量/攻防/士气乘数）、FactionRules 的敌我判定是结算输入 |
| 表现配置、特效与音频 presentation；UI 框架 ui.framework | 上游 | 技能特效 SkillEffects；BattleInfoAdapter 复用 SceneHudUpdater 的阵营判定；六块战斗 UI 基于 UIElement |
| 输入与平台适配 input.platform | 上游 | SceneCombatActions/SceneSkillActions 消费输入动作路由（手柄 IntentType、技能轮盘触发） |
| 场景编辑器 editor.scene | 上游 / 下游 | 技能形状编辑画布消费 SkillArea 的归一化与判定 |
| 引擎内核与注册表 engine.kernel | 上游 | Logger、RNG、Timers；GameLoader 按 `integration.battle.resultSource` 创建 BattleClient（localMock 走 LocalMockTransport），并把 config/skills.json 校验后注册进 SkillRegistry（[GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L194-L207)、[#L315-L324](file:///d:/yijian18-engine/src/core/GameLoader.js#L315-L324)） |

## 6. 数据契约

- 定义（工程文件与配置）：
  - `game.project.json` 顶层键 `battles`（7 条，S03/S04/S05/S07/S11/S12/S13）：`battleId`、`participantFactionIds`、`createParams`（双方军团、士气、seed、logicalTime、受影响城市与资源转移城市）、`outcomePriority`（胜负信号优先级）与 `outcomeSignals`（factionDefeated / factionMoraleBroken）、`realtimeMorale`、`realtimeResult`（按胜方的缴获/城损/受损资源点）、`entryPointRef`、`modeView`、可选 `identityPolicy` 与 `preBattleRules`。示例见 [S04.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/battles/S04.json)。
  - 场景 JSON 的 `gameplay.battleId` 与 `gameplay.battleFlow`：流程文案（标题/提示/结算语）、checkpointId 与 worldChanges，由 SceneBattleFlowRegistry 校验登记。
  - `config/skills.json`：`version`、`description`、`skills[13]`，条目为 id/name/category/targeting/params/costs/tags/vfx/variants/icon，见 [skills.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/skills.json#L1-L4)。
  - 内容库 `combatSkills` 类别已注册但当前 0 条，技能内容实际走 config/skills.json。
  - 工程键 `battleIntervene` 是两本账与入场服务的参数来源；示例工程未配置该键，实际全部走 `DEFAULT_BATTLE_INTERVENE` 内置缺省。
- 规范模型（`src/data/schema/CanonicalSchemas.js`）：
  - `BATTLE_INTEGRATION_SCHEMA`（[L949-L973](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L949-L973)）：`resultSource`（localMock 或 external，必填）与对应配置块；归属 integration.battle。
  - `BATTLE_RESOURCE_TRANSFER_SCHEMA`（[L576-L595](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L576-L595)）：`fromCityId`、`toCityId`、`resources`（非负整数表）；转出与转入城市不得相同。
  - `BATTLE_RESULT_SCHEMA`（[L597-L621](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L597-L621)）：`schemaVersion`、`resultId`、`responseId`、`battleId`、`winnerFactionId`、`casualties`、`capturedResources`、`resourceTransfer`、`affectedCityId`、`cityDamage`、`damagedResourceNodeIds`、`completedAt`。
- 运行时状态：
  - BattleSystem `serialize()`：`{schemaVersion: 1, state, definition, mode, frozenResult, operations}`；BattlefieldRuntimeSystem、BattleEntryService、BattleSettlementService 各有 schemaVersion 1 的快照（参与者、会话账、账本与辎重缓存）。
  - SceneBattleRuntime 的 `capture`/`restore` 汇总会话、城战状态与挂起结算；挂起结算是内存瞬态，读档后按快照重建并补发 battle.settle。
  - 战果落账结果写入黑板 `warState.battles` 与 `appliedBattleResultIds`（归 war.army 的 CityWarSystem 与剧情统计，combat 侧只读消费）。
  - CombatComponent 与伤害中间态不入档。
- 创作文档：没有专属编辑器。战役与技能配置为手写 JSON；技能形状在内容库/场景编辑器画布上可视化编辑（写回技能 params 的 shape/shapeData）。

## 7. 扩展点

新增一个技能：

1. 在 config/skills.json 的 `skills` 数组加条目，GameLoader 以 progression.skills 校验类别校验后注册进 SkillRegistry；非法条目跳过并汇总错误。
2. 解锁方式二选一：成长系统产出 `skill.unlock` 效果，或给实体注入 `availableSkillIds`（附身实体的固定技能）。
3. 参数强化：成长效果以 `skill.<skillId>.<参数名>` 目标叠加（damage/range/cooldown 等 11 项白名单，见 [SkillDefinition.js](file:///d:/yijian18-engine/src/systems/ability/SkillDefinition.js#L50-L62)）；形态替换写 `skill.<skillId>.variant`。
4. 释放入口无需改动：SceneSkillActions 检测到注册表有定义即走 AbilitySystem；AOE 形状写在 params.shape/shapeData，由 SkillArea 归一化。

新增一场战役：

1. 在 `config/battles/` 新建 JSON（battleId、阵营、createParams、胜负优先级与信号、模式卡文案），并登记进 `game.project.json` 的 battles 数组。
2. 在对应场景 JSON 写 `gameplay.battleId` 与完整的 `gameplay.battleFlow`（12 个字符串字段 + worldChanges）。
3. 在 game.story 的 S03S14BattleCoordinator 登记 battleId（[S03S14BattleCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S03S14BattleCoordinator.js#L38-L44)），初始化时会校验配置与场景数据齐备。
4. 触发器经剧情链调用会话门面进入战斗；资源转移与城损按 realtimeResult.byWinner 配置。

新增敌人攻击编排：在 enemy 定义的 `ai.attackActions` 写 `{id, type: basic 或 skill, skillId, intervalSeconds, afterSkillId, delayAfterSkillSeconds, paramsOverride}`；placement overrides 可覆盖，技能定义缺失只告警一次并跳过。

切换战果来源：工程 `integration.battle.resultSource` 取 `external` 并在装配时提供 `battleTransport`，GameLoader 用它构造 BattleClient；transport 只需实现 `request(request)`。

新增结算事件：在 `BATTLE_LEDGER_EVENTS` 与配置中登记事件类型，参数走 `DEFAULT_BATTLE_INTERVENE` 同构覆盖；两本账的军团读写通过构造适配器接入任何账本持有方。

## 8. 不变式与红线

- 权威伤害裁决集中在 [CombatResolver.js](file:///d:/yijian18-engine/src/systems/resolvers/CombatResolver.js#L19-L27)：纯函数、不直接扣血、随机走注入 RNG（禁止 Math.random，联网/回放需注入种子 RNG）；表现层粒子随机用独立 fxRng，与结算随机分离。
- 伤害下限 1；兵种克制只认表内组合、表外为 1；虚弱攻击（maxDamage）跳过相克与通用波动，单次伤害封顶。
- 战果唯一出口：胜负由 `evaluateOutcome` 按 outcomePriority 匹配信号后 `freezeResult` 冻结；结算必须经 battle.settle 命令，幂等键 `settle:<resultId>`（[battle-ending-controller spec P1](file:///d:/yijian18-engine/.trae/specs/battle-ending-controller/spec.md#L227)）。
- 观战不参战是引擎级保证：观战模式下玩家对参战阵营的伤害与治疗归零，介入模式下禁止对同阵营输出（filterEffectAmount，[BattleSystem.js](file:///d:/yijian18-engine/src/systems/BattleSystem.js#L157-L168)）。
- 两本账随机以 battleId 哈希为种子，保证读档重放一致；同一 battleId 同一事件不重复记账；逃亡士气阶梯 5/10/15 封顶 30，战败 10×次数封顶 60，胜利清零连续战败。
- 技能执行失败不产生消耗与冷却：AbilitySystem 在执行器调用前快照 mp/体力/冷却/施法状态，失败整体回滚（[AbilitySystem.js](file:///d:/yijian18-engine/src/systems/ability/AbilitySystem.js#L311-L378)）。
- 敌人编排每帧至多触发一个动作，数组顺序即优先级；头顶倒计时复用同数组与条目对象（热路径零分配）；死亡/剧情倒地清施法与前摇，防 telegraph 泄漏。
- 箭矢只在武器声明 `ammo` 时结算；不足即 outOfAmmo 且本次攻击不落账；扣减带 operationId 幂等。
- 接线缺口（当前事实）：CombatModifierPipeline（把克制/阵法/地形/光环合成攻防两乘数）与 TerrainCombatResolver 在产品代码中无调用方，只有单元测试在用——会战的军阵 combat 修正与主将光环聚合进战场快照（[BattlefieldRuntimeSystem.js](file:///d:/yijian18-engine/src/systems/BattlefieldRuntimeSystem.js#L224-L310)）但尚未进入实时伤害结算；实际乘算只有 UnitCombatModifiers 的克制与阵型两层。
- 场景战斗期间玩家位移技能（轻功/跳跃）与闪避共用逐帧增量推进，由现有碰撞系统修正，不穿静态障碍；闪避冷却与主动格挡一致（8 秒）。
- 修正式红线不在本上下文：态势弹窗战力公式（攻击×2 + 防御 + 生命÷10）只做展示口径，不得当结算公式复用。

## 9. 相关规格与规则文档

- [05-formation-terrain.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/05-formation-terrain.md)：军阵三类信息（数值/场景标签/地形偏好）与策略口径统一；buffZone 承载地势修正的方案。代码现状与规格 §5 的差异见第 8 节接线缺口。
- [06-battle-plan-intervene.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/06-battle-plan-intervene.md)：三种入场身份（§3）、边界确认（§5.3）、战败/逃亡两本账（§5.4/§5.5）、洗刷 hybrid（§12）；BattleEntryService 与 BattleSettlementService 的逐条规则来源。2026-12-03 补注说明大地图围城制与亲自介入的关系。
- [battle-ending-controller/spec.md](file:///d:/yijian18-engine/.trae/specs/battle-ending-controller/spec.md)：战斗会话与结局控制器解耦；P1 的 battle.settle 命令、结算幂等与读档补发是 SceneBattleRuntime 现行行为的依据。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 17 节「指挥条阵型按钮 + 兵种克制/阵型加成」是 UnitCombatModifiers 接入 CombatSystem 的裁定记录；第 16 节围城制说明亲自介入时才创建真实战斗会话。
- [military-supply-strategy/spec.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/spec.md)：军需—配给—押运—军团体系总纲，模块 5/6 的归属与上下文。

<!-- AUTO-INVENTORY:START -->
### 模块清单（34 个，14,409 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BattleInfoAdapter.js](file:///d:/yijian18-engine/src/core/scene/BattleInfoAdapter.js) | 133 |  |  | BattleInfoAdapter - 战场信息弹窗数据聚合（纯函数，2026-12-07 用户裁定） |
| [BattleSessionFacade.js](file:///d:/yijian18-engine/src/core/scene/BattleSessionFacade.js) | 135 | BattleSessionFacade | ready, openByScene, selectMode, update, registerDefinitions, getDefinition, getSessionState, isBattlefieldActive … | ---- 会话流程 ---- |
| [SceneBattleFlowRegistry.js](file:///d:/yijian18-engine/src/core/scene/SceneBattleFlowRegistry.js) | 107 | SceneBattleFlowRegistry | validate, register, registerMany, getBySceneId, getByBattleId, list, clear | Canonical scene battle-flow metadata registry. |
| [SceneBattleRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneBattleRuntime.js) | 768 | SceneBattleRuntime | handleResultCommand, registerDefinitions, getDefinition, getSessionState, isBattlefieldActive, canUseRescue, freezeResult, captureCityWarState … | YiJian18-Engine - reusable scene battle session runtime |
| [SceneCombatActions.js](file:///d:/yijian18-engine/src/core/scene/SceneCombatActions.js) | 854 | SceneCombatActions | attackByFacing, attackByDirection, jumpByInput, jumpByDirection, flightByFacing, flightByDirection, throwByFacing, throwByDirection … | SceneCombatActions - 场景层战斗交互动作（框架级） |
| [SceneSkillActions.js](file:///d:/yijian18-engine/src/core/scene/SceneSkillActions.js) | 361 | SceneSkillActions | isAiming, onSkillClicked, checkSkillUsable, useSkillByIndex, useSkillByDirection, setAimPreview, clearAimPreview, enterPCAimMode … | 统一处理技能释放、可用性检查及 PC 瞄准状态 |
| [CombatComponent.js](file:///d:/yijian18-engine/src/ecs/components/CombatComponent.js) | 223 | CombatComponent<Component> | setTarget, clearTarget, hasTarget, canAttack, attack, getAttackCooldownRemaining, addSkill, canUseSkill … | 战斗组件 - 管理实体的战斗相关数据 |
| [AbilitySystem.js](file:///d:/yijian18-engine/src/systems/ability/AbilitySystem.js) | 474 | AbilitySystem | setExecutor, isUnlocked, resolveSkillVariant, resolveSkillView, resolveSkillParams, resolveSkillCosts, canUse, use … | 技能执行准入与运行期参数解析 |
| [index.js](file:///d:/yijian18-engine/src/systems/ability/index.js) | 26 |  |  | ability/index.js |
| [SkillDefinition.js](file:///d:/yijian18-engine/src/systems/ability/SkillDefinition.js) | 269 | SkillDefinition | isLocomotion, hasVariant, resolveVariant, validate, toJSON, fromLegacy | 技能定义（只读） |
| [SkillRegistry.js](file:///d:/yijian18-engine/src/systems/ability/SkillRegistry.js) | 116 | SkillRegistry | register, registerAll, registerLegacyAll, get, has, getAll, getByTag, getByCategory … | 技能定义注册表 |
| [AmmoService.js](file:///d:/yijian18-engine/src/systems/AmmoService.js) | 120 | AmmoService | resolveAmmoWeapon, peek, consume | 箭矢消耗服务（P16） |
| [BattleEntryService.js](file:///d:/yijian18-engine/src/systems/BattleEntryService.js) | 385 | BattleEntryService | joinBattle, leaveBattle, boundaryCheck, getSession, getIdentity, canIssueBattleOrder, canAdjustDeployment, serialize … | BattleEntryService - 三种入场身份与进退战斗（模块 6 · 6C） |
| [BattlefieldRuntimeSystem.js](file:///d:/yijian18-engine/src/systems/BattlefieldRuntimeSystem.js) | 467 | BattlefieldRuntimeSystem | reset, start, update, stop, getSnapshot, serialize, validateSerialized, deserialize … | Coordinates a live battle without owning CombatSystem, AISystem or entity state. |
| [BattlePoolReserve.js](file:///d:/yijian18-engine/src/systems/BattlePoolReserve.js) | 55 |  |  | B6 战场兵力池（总池 / 同屏 / 补员）的唯一算法 |
| [BattleScale.js](file:///d:/yijian18-engine/src/systems/BattleScale.js) | 39 |  |  | B5 战场规模唯一口径 |
| [BattleSettlementService.js](file:///d:/yijian18-engine/src/systems/BattleSettlementService.js) | 856 | BattleSettlementService | settleBattle, applyCommanderKilled, settleVictory, applyVictory, redeem, autoRedeemOnVictory, recoverSupply, listSupplyCaches … | BattleSettlementService - 战败 / 逃亡两本账 + 战胜俘获账（模块 6 · 6D / 属性 M3） |
| [BattleSystem.js](file:///d:/yijian18-engine/src/systems/BattleSystem.js) | 237 | BattleSystem | reset, start, rehydrate, selectMode, reportResult, freezeResult, evaluateOutcome, filterEffectAmount … | BattleSystem owns the irreversible mode choice and the single frozen result. |
| [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js) | 4630 | CombatSystem | setEffectAmountFilter, setPlayerEntity, update, cleanupBlockedAttacks, activateBlock, getBlockCooldownRemaining, getBlockCooldownTotal, isBlocking … | 战斗系统 - 处理目标选择、攻击、技能释放等战斗逻辑 |
| [DodgeSystem.js](file:///d:/yijian18-engine/src/systems/DodgeSystem.js) | 211 | DodgeSystem | setParticleSystem, setFloatingTextManager, resolveBodySize, resolveDodgeDistance, startDodge, isDodging, update, getDodgeCooldownRemaining … | DodgeSystem - 闪避系统 |
| [EnemySkillDirector.js](file:///d:/yijian18-engine/src/systems/EnemySkillDirector.js) | 449 | EnemySkillDirector | setSkillRegistry, hasAttackActions, update, resetEntity, clear | 敌人攻击编排调度器 - 按 aiProfile.attackActions 逐帧调度普攻与技能 |
| [FormationResolver.js](file:///d:/yijian18-engine/src/systems/FormationResolver.js) | 398 |  |  | FormationResolver.js —— 军阵解析（模块 5 / 5B） |
| [HeroAuraResolver.js](file:///d:/yijian18-engine/src/systems/HeroAuraResolver.js) | 183 |  |  | HeroAuraResolver - 主将光环与入场位置（模块 6 · 6C/6D） |
| [MeleeAttackSystem.js](file:///d:/yijian18-engine/src/systems/MeleeAttackSystem.js) | 894 | MeleeAttackSystem | init, setPlayerEntity, setEntities, update, checkIsRangedWeapon, getAttackDistance, performSectorAttack, isPointInSector … | MeleeAttackSystem - 近战/远程扇形攻击系统 |
| [CombatResolver.js](file:///d:/yijian18-engine/src/systems/resolvers/CombatResolver.js) | 238 |  | resolveAttack, resolveSkillAttack, snapshot | 战斗结算纯函数（§13 约定1/5/6）—— 权威伤害裁决集中于此，便于将来 Golang 移植/服务器权威 |
| [SkillArea.js](file:///d:/yijian18-engine/src/systems/SkillArea.js) | 95 |  |  | 技能影响区域（AOE 形状）的归一化与命中判定 |
| [TerrainCombatResolver.js](file:///d:/yijian18-engine/src/systems/TerrainCombatResolver.js) | 87 |  |  | TerrainCombatResolver.js —— 地势战斗修正（M5 · 5C） |
| [VehicleWeaponSystem.js](file:///d:/yijian18-engine/src/systems/VehicleWeaponSystem.js) | 95 | VehicleWeaponSystem | handleIntent, dispose | 将乘员攻击意图路由为载具武器领域事务 |
| [BattleHudView.js](file:///d:/yijian18-engine/src/ui/BattleHudView.js) | 88 | BattleHudView<UIElement> | setSnapshot, clear, render | YiJian18-Engine - read-only live battle HUD |
| [BattleInfoPanel.js](file:///d:/yijian18-engine/src/ui/BattleInfoPanel.js) | 252 | BattleInfoPanel<UIElement> | setVisible, hide, render | 战场信息弹窗（军团战斗时的战场态势总览，2026-12-07 用户裁定） |
| [BattleModeView.js](file:///d:/yijian18-engine/src/ui/BattleModeView.js) | 170 | BattleModeView<UIElement> | open, close, setBusy, handleInput, render | UI only emits commands; BattleSystem owns the irreversible decision. |
| [BattleResultView.js](file:///d:/yijian18-engine/src/ui/BattleResultView.js) | 247 | BattleResultView<UIElement> | open, close, handleInput, render | YiJian18-Engine - read-only battle result modal |
| [SkillBar.js](file:///d:/yijian18-engine/src/ui/SkillBar.js) | 530 | SkillBar<UIElement> | updateSize, setSkills, update, render, renderSkillSlot, renderSkillIcon, drawSwordIcon, drawFireballIcon … | 技能栏组件 |
| [SkillWheelOverlay.js](file:///d:/yijian18-engine/src/ui/SkillWheelOverlay.js) | 217 | SkillWheelOverlay<UIElement> | setSkills, open, close, setSelectedIndex, render, handleMouseClick | SkillWheelOverlay - 手柄技能环形轮盘 UI |

### 代码依赖（按 import 计数）

- 上游：「UI 框架」(9)、「引擎内核与注册表」(8)、「输入与平台适配」(7)、「角色成长」(6)、「军团与大地图战争」(3)、「效果与状态」(3)、「表现配置、特效与音频」(2)、「角色、NPC 与实体生命周期」(2)、「ECS 内核」(1)
- 下游：「三国张角剧情场景流程」(22)、「场景运行时」(16)、「UI 框架」(6)、「ECS 内核」(2)、「军团与大地图战争」(2)、「场景编辑器」(2)、「引擎内核与注册表」(1)、「AI 与行为」(1)、「效果与状态」(1)、「角色、NPC 与实体生命周期」(1)、「军需、运输与遭遇」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `battleIntegration`（BATTLE_INTEGRATION_SCHEMA） | `resultSource*`(enum(localMock\|external))、`localMock`(object)、`external`(object) |
| `battleResourceTransfer`（BATTLE_RESOURCE_TRANSFER_SCHEMA） | `fromCityId*`(string)、`toCityId*`(string)、`resources*`(object) |
| `battleResult`（BATTLE_RESULT_SCHEMA） | `schemaVersion*`(integer)、`resultId*`(string)、`responseId*`(string)、`battleId*`(string)、`winnerFactionId*`(string)、`casualties*`(object)、`capturedResources*`(object)、`resourceTransfer*`(object)、`affectedCityId*`(string)、`cityDamage*`(number)、`damagedResourceNodeIds*`(array)、`completedAt*`(integer) |

### 内容数据
- 工程字段：battles（array[7]）
- 数据文件：config/skills.json（version: number, description: string, skills: array[14]）
- 内容库 `combatSkills`（0 条）：空
<!-- AUTO-INVENTORY:END -->
