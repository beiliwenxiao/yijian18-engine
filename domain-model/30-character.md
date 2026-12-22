# 角色、NPC 与实体生命周期（character）

> 层：游戏玩法层｜阵营敌我判定、属性与 NPC 组件、实体仓库与死亡清理、玩家失败结算与魂魄复活、玩家实体的创建与查看

## 1. 领域定义

本上下文回答五个问题：一个实体怎样被登记到场景并在死亡后被清理；对一个单位来说哪些目标与它敌对；实体的属性保存在哪里、怎样变化；玩家死亡之后怎样经过结算、倒计时和确认而复活；玩家实体由谁创建、怎样跨场景继承。NPC 的世界交互（靠近或按 E 触发对话与商店）也归这里。

**负责**

- 阵营规则：[FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js)。
- 三个组件：[StatsComponent](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js)（属性）、[NameComponent](file:///d:/yijian18-engine/src/ecs/components/NameComponent.js)（名字）、[NpcComponent](file:///d:/yijian18-engine/src/ecs/components/NpcComponent.js)（NPC 的交互配置）。
- 实体仓库与死亡清理：[SceneEntityStore](file:///d:/yijian18-engine/src/core/scene/SceneEntityStore.js)、[EntityLifecycleSystem](file:///d:/yijian18-engine/src/systems/EntityLifecycleSystem.js)、[SceneEntityState](file:///d:/yijian18-engine/src/core/scene/SceneEntityState.js)。
- 玩家失败结算与复活：[PlayerDefeatService](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js)、[PlayerSoulRespawn](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js)、[PlayerDeathCountdown](file:///d:/yijian18-engine/src/core/scene/PlayerDeathCountdown.js)。
- 玩家实体的创建与继承：[ScenePlayerLifecycle](file:///d:/yijian18-engine/src/core/scene/ScenePlayerLifecycle.js)，以及示例游戏的内容工厂 [DemoPlayerFactory](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/DemoPlayerFactory.js)。
- 实体查看：[EntityInspectAdapter](file:///d:/yijian18-engine/src/core/scene/EntityInspectAdapter.js) 把实体聚合为信息弹窗的数据，[EntityInspectPanel](file:///d:/yijian18-engine/src/ui/EntityInspectPanel.js) 绘制弹窗。
- 玩家面板 [PlayerInfoPanel](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js) 与 [PlayerStatusHUD](file:///d:/yijian18-engine/src/ui/PlayerStatusHUD.js)，NPC 世界交互 [SceneNpcInteractionFlow](file:///d:/yijian18-engine/src/core/scene/SceneNpcInteractionFlow.js)，打坐 [MeditationSystem](file:///d:/yijian18-engine/src/systems/MeditationSystem.js)。
- 内容库的 `enemies`、`npcs`、`players` 三类定义。

**不负责**

- 伤害计算、死亡判定、掉落物生成以及复活时的数值恢复，归「战斗与技能」（combat）。实体上的 `isDying`、`isDead` 由 CombatSystem 写入。
- 尸体的采集与衰减、倒地掉落、地面掉落物，归「物品、背包与掉落」（items）。尸体运行时通过本上下文的 `reclassifyAsCorpse` 把敌人改列为尸体。
- 属性的成长、加点与修正管线，归「角色成长」（progression）。本上下文只提供属性组件以及基础值、当前值两套字段。
- 对话、商店、任务的内容与语义，归 narrative 与 items。本上下文只判断 NPC 能否交互、玩家是否在交互范围内。
- 玩家实体的组件装配，归 ECS 内核的 `createPlayer`。敌人的行为归 ai。

**演示场景与当前没有接入的模块**

- 引擎自带的 [CharacterScene](file:///d:/yijian18-engine/src/scenes/CharacterScene.js) 由 GameEngine 注册为名为 `Character` 的场景：[GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L177-L179)。它在 `list` 与 `create` 两个模式之间切换，角色列表是代码内写死的一条模拟数据，创建角色时校验名字长度在 2 到 12 之间且不含非法字符，然后带着角色数据切换到 `Game` 场景：[loadCharacters](file:///d:/yijian18-engine/src/scenes/CharacterScene.js#L93-L103)、[validateCharacterName](file:///d:/yijian18-engine/src/scenes/CharacterScene.js#L586-L610)、[enterGame](file:///d:/yijian18-engine/src/scenes/CharacterScene.js#L655-L672)。
- 示例游戏没有使用 CharacterScene。新建游戏时登录菜单把输入的昵称写入 [SelectedCharacterStore](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/SelectedCharacterStore.js)，角色模型取其中保存的角色配置，默认是 [CharactersConfig](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/CharactersConfig.js) 的第一项：[LoginMenuCore.js](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js#L40-L45)。
- NPCSystem、NPCRecruitmentSystem、NPCPanel 目前没有生产代码创建它们的实例：NPCSystem 只在自身的测试中被创建，NPCPanel 只有导出，NPCRecruitmentSystem 只被测试和 `src/systems/index.js` 引用。它们是自带示例数据的独立模块，与内容库的 NPC 不是同一套实现。
- [HistoricalGeneral](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/HistoricalGeneral.js) 是示例游戏目录下独立的历史武将实体类，目前只被它自己的测试引用。

**上游与下游**

- 代码依赖上，本上下文使用引擎内核、UI 框架、ECS 内核等平台层的模块，清单见文末的自动清单段。下游有示例游戏的场景基类（game.story），它创建玩家生命周期与实体生命周期系统；有场景运行时（scene.runtime）的装配器，它创建失败结算、魂魄复活与倒计时对象；还有 combat、ai、items，它们直接使用阵营规则、组件与实体仓库。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 阵营（faction）与战役阵营（factionId） | 实体上的字符串字段 `faction`。玩家实体固定为 `ally`；操控中的将领由 switchGeneral 幂等归一为 `ally`（玩家方参照，血条分色/AI 索敌/AOE 过滤都以操控实体为基准）；敌人默认是 `enemy`，也可以是 `neutral`；NPC 组件默认是 `friendly`，内容库可以写成 `hostile`。带 `battleParticipant` 标签的战役单位只与 `factionId` 不同的参战方敌对，带 `battleIntervenor` 标签的介入方也算参战方 | [EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L215)、[NpcComponent.js](file:///d:/yijian18-engine/src/ecs/components/NpcComponent.js#L35)、[FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js#L92-L99)、[switchGeneral](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L2037) | 内容库条目的 `faction` 与 `factionId` |
| 敌对目标 | 回答「现在能不能把它当作攻击目标」。在阵营关系之上叠加索敌守卫：已死亡、剧情倒地、骑乘中、休眠的单位都不是目标 | [isHostileTarget](file:///d:/yijian18-engine/src/core/FactionRules.js#L39-L74) | 运行时对象 |
| 敌对势力 | 回答「它所属的势力是否与我敌对」。只看阵营关系，不含索敌守卫，所以休眠待命的敌人仍然属于敌对势力。判定前先过友好势力对（`FRIENDLY_FACTION_PAIRS`：player_faction⇄yellow_turban 双侧对称，任一侧缺 `factionId` 不判定）——自建势力与黄巾默认友军，不同阵营不等于敌对 | [isHostileFaction](file:///d:/yijian18-engine/src/core/FactionRules.js#L82-L104) | 运行时对象 |
| 休眠单位 | `aiActive` 为 false 的单位，等待剧情激活。它不构成任何人的敌对目标 | [FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js#L70-L73) | 运行时对象 |
| 剧情倒地（plotDowned） | 剧情演出把单位放倒。单位没有死亡，敌人不再把它当作目标。场景另有 `playerDowned` 标志，只用于禁用玩家操作，两者互相独立，可以只置其中一个 | [FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js#L41-L42)、[BaseGameSceneGameplayHooks.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js#L70-L102) | 运行时对象 |
| 正在死亡与已死亡 | 实体字段 `isDying` 与 `isDead`，由 CombatSystem 在生命值归零时写入 | [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L2953)、[handlePlayerDeath](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L3109-L3112) | 运行时对象 |
| 尸体（corpse） | 死亡的敌人实体被原地改列：实体类型改为 `corpse`，移出敌人分类，可以带资源节点供采集，也可以衰减下架。尸体不是掉落物 | [SceneCorpseRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js#L47-L102)、[reclassifyAsCorpse](file:///d:/yijian18-engine/src/core/scene/SceneEntityStore.js#L67-L73) | 运行时对象与区块动态状态 |
| 掉落物 | 敌人死亡时另行生成的独立实体，不属于尸体 | [spawnLoot](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L2993-L3010) | 归 items |
| 普通死亡（normalDeath） | 玩家生命值归零。不掉落背包物品；确认后在复活锚点恢复 15% 的生命与法力 | [PlayerDefeatService.js](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L59-L63)、[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L416) | 运行时对象 |
| 特殊昏迷（specialFaint） | 剧情安排的昏迷，与普通死亡共用同一个结算入口，复活位置由场景决定 | [PlayerDefeatService.js](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L65-L74) | 运行时对象 |
| 死亡编号（deathId） | 形如 `player-death-序号`。同一个编号只结算一次，死亡命令的操作号也由它组成 | [PlayerDefeatService.js](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L32-L46) | 存档的 `defeatState` |
| 魂魄状态（soul state） | `player.isSoulState` 为 true 的阶段：死亡结算提交后，玩家被移到复活锚点，倒下的位置绘制骷髅遗体，倒计时结束后等待玩家确认 | [PlayerSoulRespawn.js](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js#L52-L95) | 运行时对象 |
| 复活锚点 | 魂魄倒计时期间玩家所在的地点：已点燃的火堆下方 46 像素处，没有火堆时是场景的玩家出生点 | [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L485-L496)、[PlayerSoulRespawn.js](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js#L60-L69) | 运行时对象 |
| 基础值与当前值 | 属性组件中 `baseMaxHp`、`baseAttack` 等是不受加成影响的原始值，`maxHp`、`attack` 等是应用加成之后的值 | [StatsComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js#L43-L65) | 存档的玩家段 |
| 玩家生命周期与受保护实体 | 创建或继承玩家实体，把它登记到实体仓库与场景上下文，绑定面板，并登记死亡清理保护。受保护的实体死亡后不会被死亡清理收集 | [ScenePlayerLifecycle.js](file:///d:/yijian18-engine/src/core/scene/ScenePlayerLifecycle.js#L39-L56)、[configureCleanup](file:///d:/yijian18-engine/src/core/scene/ScenePlayerLifecycle.js#L72-L91) | 运行时对象 |
| 角色配置 | 示例游戏的可选主角条目：名字、预览图、骨骼资产 ID、个人属性 | [CharactersConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/CharactersConfig.js#L27-L97) | 源码中的静态数组 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 实体集合 | SceneEntityStore | 四个数组在构造时固定，不能替换，所有操作原地修改；`addEnemy` 同时写入全集与敌人分类，`addPickup` 与 `addEquipmentItem` 只写分类；同一个 id 有多个实体时，索引指向全集中的最后一个；`player` 指向最近加入的玩家类型实体；`destroyAll` 先对每个实体调用 `destroy`，再原地清空四个数组 | [SceneEntityStore.js](file:///d:/yijian18-engine/src/core/scene/SceneEntityStore.js#L22-L113)、[destroyAll](file:///d:/yijian18-engine/src/core/scene/SceneEntityStore.js#L119-L140) |
| 死亡清理 | EntityLifecycleSystem | 只收集 `isDead` 为 true、不是尸体且没有受保护的实体；`collectDeadEntities` 不修改任何列表，由调用方把结果交给 `entityStore.removeMany`，示例场景传入的列表就是 `entityStore.all`；每个被收集的实体先触发一次移除前回调 | [collectDeadEntities](file:///d:/yijian18-engine/src/systems/EntityLifecycleSystem.js#L83-L92)、[BaseGameSceneGameplayHooks.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js#L22-L26) |
| 玩家生命周期 | ScenePlayerLifecycle | 构造参数缺少任何一项都会抛出 TypeError；玩家同时写入实体仓库、场景上下文的 `player.entity` 与场景的 `playerEntity`；清理配置只生效一次，释放时恢复原有的移除前回调并解除保护；存档的玩家段始终采集 `context.player.entity`，因为附身期间 `scene.playerEntity` 可能指向别的实体 | [ScenePlayerLifecycle.js](file:///d:/yijian18-engine/src/core/scene/ScenePlayerLifecycle.js#L15-L21)、[configureCleanup](file:///d:/yijian18-engine/src/core/scene/ScenePlayerLifecycle.js#L72-L108)、[BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L649-L651) |
| 属性 | StatsComponent | 生命值始终在 0 与上限之间；应用或重置属性加成时保持当前生命与法力的比例；体力每帧按恢复速度增加，不超过上限；升级时回满生命、法力与体力 | [StatsComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js#L107-L133)、[applyAttributeEffects](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js#L352-L407) |
| 阵营规则 | FactionRules 的两个纯函数 | 自己不是自己的目标；已死亡、正在死亡、处于魂魄状态或剧情倒地的候选不是任何人的目标；`friendly` 候选对任何人都不是敌对势力；友好势力对（player_faction⇄yellow_turban）内的双方互非敌对，且先于参战阵营判定；营地防御工事与战场障碍只在对方是敌方或列在它的敌对名单里时才算敌对，已摧毁的不再算 | [FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js#L39-L126) |
| 失败结算 | PlayerDefeatService | 构造时必须提供 inventoryTransactions；同一个死亡编号重复结算时返回幂等结果；延迟复活只能在该编号已经结算之后完成，否则返回 `unknownDeath` | [PlayerDefeatService.js](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L17)、[resolve](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L32-L57)、[completeDeferredRespawn](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L89-L102) |
| 魂魄复活 | PlayerSoulRespawn | 同一时刻只有一个待处理的死亡；只有复活结算成功才清除魂魄状态；取消确认不回滚死亡结算，只重新开始倒计时；释放时清除魂魄状态与遗体 | [confirm](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js#L124-L148)、[cancelConfirmation](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js#L154-L164)、[dispose](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js#L207-L219) |

## 4. 领域事件与命令

**发布的领域事件**

- 实体仓库、生命周期、失败结算与魂魄复活这条主链路不向事件总线发布事件。事实通过回调交给调用方：失败结算的 `onResolved`，魂魄复活的 `onCountdown`、`onSoulStateChange`、`onAwaitConfirmation`、`onComplete`，死亡清理的 `onBeforeRemove`。
- 自动清单列出的 `dialogStart`、`dialogProgress`、`dialogAction`、`dialogEnd` 来自 NPCSystem 自带的监听器表，不经过事件总线，订阅方只有 NPCPanel：[NPCSystem.js](file:///d:/yijian18-engine/src/systems/NPCSystem.js#L624-L703)、[NPCPanel.js](file:///d:/yijian18-engine/src/ui/NPCPanel.js#L116-L123)。NPCRecruitmentSystem 同样用回调通知结果：`onNPCRecruited`、`onNPCDismissed`、`onRecruitmentAvailable`：[NPCRecruitmentSystem.js](file:///d:/yijian18-engine/src/systems/NPCRecruitmentSystem.js#L43-L48)。
- 与本上下文的事实相关、但由协作方发布的事件有三个。`item.specialFaintResolved` 由 items 的 ItemLifecycleService 在特殊昏迷结算提交时发布：[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L963-L996)。`playerSpecialFaint` 由场景运行时的装配器在特殊昏迷时发给触发系统：[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L666-L678)。`interact` 由示例游戏的场景在 NPC 交互成功后发给触发系统：[DataDrivenPrologueScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L223-L227)。

**消费的领域事件**

没有按事件名订阅的事件。玩家的死亡流程由回调驱动：CombatSystem 在玩家生命值归零时调用装配器登记的玩家死亡回调，装配器再提交 `item.deathDrop` 命令：[handlePlayerDeath](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L3109-L3131)。

**对外命令与入口方法**

| 入口 | 方法 | 说明 |
|---|---|---|
| 死亡结算命令 | 命令类型 `item.deathDrop`，载荷含 `deathId`、`resolution`、`checkpointId`、`deferRespawn` | 经命令网关执行，处理器是 ItemLifecycleService 的 `_prepareDeathDrop`。它在提交阶段调用 `PlayerDefeatService.resolve`，回滚时恢复背包快照、已结算编号集合与序号：[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L886-L1004) |
| 失败结算 | `resolve`、`completeDeferredRespawn`、`serialize`、`deserialize` | 结算一次死亡，完成延迟复活，保存与恢复已结算的编号 |
| 魂魄复活与死亡倒计时 | `start`、`update`、`confirm`、`dispose`，魂魄复活另有 `cancelConfirmation` | 启动倒计时，逐帧推进，确认复活，释放。死亡倒计时已接线，但在 `src` 与 `example` 的 JS 源码中没有检索到调用它的 `start` 的位置 |
| 实体仓库 | `add`、`addEnemy`、`addPickup`、`addEquipmentItem`、`reclassifyAsCorpse`、`getById`、`remove`、`removeMany`、`removeDead`、`destroyAll`、`clear` | 实体的登记、查询与移除 |
| 死亡清理 | `protect`、`unprotect`、`trackList`、`setOnBeforeRemove`、`collectDeadEntities`、`removeDeadEntities` | 保护实体，跟踪额外的列表，收集与移除死亡实体 |
| 玩家生命周期 | `createOrInherit`、`configureCleanup`、`dispose` | 创建或继承玩家实体，配置清理，释放 |
| 阵营规则 | `isHostileTarget`、`isHostileFaction` | 敌对目标与敌对势力的判定 |
| 属性组件 | `takeDamage`、`heal`、`consumeMana`、`restoreMana`、`applyAttributeEffects`、`resetToBaseStats`、`gainExperience` | 修改属性的入口 |
| NPC 交互 | `updatePresence`、`handleInput` | 靠近时自动交互；响应 E 键与指针点击 |
| 实体查看 | `EntityInspectAdapter.inspect`，`EntityInspectPanel.show`、`hide` | 把实体聚合为弹窗数据，显示或隐藏弹窗 |
| 玩家内容工厂 | `create`、`configurePlayer`、`applyLibraryDefinition`、`applyClassAppearance` | 创建玩家实体，投影碰撞椭圆，应用内容库的主角定义与职业外观层 |
| 打坐 | `start`、`stop`、`update`、`isActive` | 开始与停止打坐，按秒恢复生命与法力 |

**状态是怎样被修改的**

- 经命令网关提交的修改只有玩家的死亡结算，也就是 `item.deathDrop` 命令，它带有提交与回滚两个阶段。
- 其余修改由系统直接写组件或实体字段。伤害、治疗与复活时的数值由 CombatSystem 修改：[revivePlayer](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L3138-L3168)。打坐恢复直接调用 `stats.heal` 与 `stats.restoreMana`：[MeditationSystem.js](file:///d:/yijian18-engine/src/systems/MeditationSystem.js#L144-L150)。魂魄流程直接写入 `isSoulState`、`deathSkeletonPosition` 与玩家的位置：[PlayerSoulRespawn.js](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js#L71-L91)。尸体改列直接改写实体的类型与标记：[SceneCorpseRuntime.js](file:///d:/yijian18-engine/src/core/scene/SceneCorpseRuntime.js#L57-L69)。内容库的主角定义直接覆盖属性组件上的八个属性字段：[DemoPlayerFactory.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/DemoPlayerFactory.js#L157-L168)。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| scene.runtime | 宿主 | 装配器创建失败结算、死亡倒计时、魂魄复活与打坐系统，把失败结算与打坐登记为 `gameplay.playerDefeat` 与 `gameplay.meditation`，并在每帧的收尾阶段更新两个倒计时：[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L446-L534) |
| command.transaction | 事务通道 | 死亡结算以 `item.deathDrop` 命令经命令网关执行，操作号为 `death:玩家id:死亡编号`；结算成功之后才启动魂魄流程：[executePlayerDeath](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L440-L445) |
| combat、ai | 上游 / 下游 | CombatSystem、AISystem、EnemySkillDirector 使用本上下文的 `isHostileTarget`。对 combat 是双向依赖：对方写入 `isDying` 与 `isDead`，调用玩家死亡回调，提供 `revivePlayer`。魂魄状态开始时，装配器在 `onSoulStateChange` 回调里让战斗系统脱离战斗 |
| items | 上游 / 下游 | 双向依赖。对方是供给方：ItemLifecycleService 承载死亡命令的处理器，尸体运行时调用 `reclassifyAsCorpse`，掉落物经 `addPickup` 或 `addEquipmentItem` 登记；本上下文是供给方：提供实体仓库与失败结算服务 |
| ecs | 上游 / 下游 | 双向依赖。本上下文使用 Entity 与 Component 基类；对方是供给方：EntityFactory 的 `createPlayer`、`createEnemy`、`createNPC` 构造三个组件并决定初始值 |
| progression | 上游 / 下游 | 本上下文是供给方：提供属性组件。职业与属性成长由对方的系统处理；属性组件的 `applyAttributeEffects` 目前只有引擎自带的演示场景 GameScene 调用 |
| narrative | 上游 / 下游 | 对方是供给方：NPC 交互把对话交给 DialogueSystem 的 `startDialogue`，用 `hasCompleted` 判断对话是否讲过，把商店交给 ShopSystem：[SceneNpcInteractionFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneNpcInteractionFlow.js#L86-L105) |
| ui.framework | 上游 / 下游 | 对方是供给方：三个面板与信息弹窗继承 UIElement；信息弹窗与状态 HUD 的位置可以由 UI 布局中的 `entity-inspect` 与 `hud-panel` 条目覆盖：[ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js#L505-L512) |
| game.story | 上游 / 下游 | 本上下文是供给方：示例场景基类创建玩家生命周期与实体生命周期系统，DataDrivenPrologueScene 创建 NPC 交互流，SanguoSceneCommandFlow 调用 `confirm`：[SanguoSceneCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L199-L222)。对方是供给方：剧情倒地的标记由对方置位与解除 |
| world.scene | 上游 / 下游 | 对方是供给方：实体点选状态机在选中实体时调用信息弹窗：[BaseGameSceneBehaviors.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js#L532-L544)；放置物运行时与世界交互用 `entityStore.removeMany` 移除实体 |
| save | 上游 / 下游 | 对方是供给方：玩家属性由场景的采集函数从属性组件读出，失败结算状态由示例游戏的运行时协调器采集为 `defeatState`：[SanguoWorldRuntimeCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js#L776) |

## 6. 数据契约

**定义**

- 规范模型：没有。`contexts.json` 中本上下文的 `schemas` 为空，内容库条目在运行时不做结构校验。
- 内容库 [library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json) 中有三类条目归本上下文。
  - `enemies[]` 从第 1867 行开始，共 32 条。条目的关键字段：`id`、`name`、`faction`、`level`、`stats`（`maxHp`、`attack`、`defense`、`speed`）、`attackRange`、`aiType`、`ai`（警戒、追击、回家范围，巡逻与攻击前摇）、`imageId`、`sprite`、`lootTable`、`experience`；声明了 `corpse` 的敌人死亡后留下尸体。
  - `npcs[]` 从第 3116 行开始，共 14 条。条目的关键字段：`id`、`name`、`title`、`faction`、`npcType`、`imageId` 或 `renderStyle`、`sprite`、`dialogueId`、`shopId`、`questId`、`idleText`、`interaction`（`prompt`、`radius`、`trigger`）。
  - `players[]` 只有一条，id 为 `player`，位于第 5181 到 5238 行。条目的关键字段：`id`、`name`、`skeletonId`、`visual`（显示宽高）、`shadow`、`baseStats`、`avatar`、`dialogueAvatar`、`portraitImage`、`sprite`、`animations`。
- 示例游戏的静态配置在 `example/sanguo_zhangjiao/data/` 下。
  - [CharactersConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/CharactersConfig.js#L27-L97) 是数组，现有 4 个可选主角，字段为 `id`、`name`、`class`、`previewImage`、`spriteSheet`、`spriteConfig`、`attributes`（力量、敏捷、耐力、智力、精神）。
  - [SelectedCharacterStore.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/SelectedCharacterStore.js#L23-L48) 是模块级的单例对象，保存当前选中的角色配置，提供 `get`、`set`、`setById`、`list`。
  - [PortraitsConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/PortraitsConfig.js#L21-L30) 是头像键到图片路径的映射，共 8 个键。
  - [EnemyData.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/EnemyData.json) 与 [GeneralData.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/GeneralData.json) 的顶层结构分别是 `enemies`、`templates`、`formations` 与 `generals`、`factions`、`unitTypes`。在 JS、HTML 与 JSON 文件中没有检索到读取这两个文件的代码。

**运行时状态**

- 实体上与本上下文有关的松散字段：`faction`、`factionId`、`isDead`、`isDying`、`isCorpse`、`isSoulState`、`deathSkeletonPosition`、`plotDowned`、`aiActive`、`tags`。它们都是直接挂在实体上的字段。
- StatsComponent 上的字段：`baseMaxHp`、`baseMaxMp`、`baseMaxStamina`、`baseStaminaRegen`、`baseAttack`、`baseDefense`、`baseSpeed`；`maxHp`、`hp`、`maxMp`、`mp`、`maxStamina`、`stamina`、`staminaRegen`、`attack`、`defense`、`speed`；`level`、`exp`；`mainElement`、`elementAttack`、`elementDefense`、`unitType`；八个属性 `strength`、`agility`、`endurance`、`intelligence`、`spirit`、`might`、`politics`、`leadership`；`gold` 与 `attributeEffects`：[StatsComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js#L43-L104)。
- NpcComponent 的运行时状态是 `interacted` 与 `inRange`，组件提供 `serialize` 与 `deserialize`，保存 `npcId`、`dialogueId`、`shopId`、`questId`、`interacted`：[NpcComponent.js](file:///d:/yijian18-engine/src/ecs/components/NpcComponent.js#L74-L89)。
- 玩家的存档段由示例场景的采集函数产生，包含 `transform`、`stats`、`inventory`、`equipment`、`name`，其中 `stats` 从属性组件读出 35 个字段：[BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L648-L667)。
- 失败结算的存档形状是 `{ schemaVersion: 2, nextDeathSequence, resolvedDeathIds }`：[PlayerDefeatService.js](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L104-L120)。

**创作文档**

本上下文没有专属的编辑器。内容库的 `enemies`、`npcs`、`players` 条目由内容库编辑器维护，归 editor.library；信息弹窗与状态 HUD 的位置由 UI 编辑器的布局条目决定；可选主角与对话头像的配置是源码中的静态文件，直接修改文件。

## 7. 扩展点

新增一个可交互的 NPC：

1. 在 `library.json` 的 `npcs[]` 中增加条目，写明 `id`、`name`、`faction`、`imageId` 或 `renderStyle`、`interaction`，以及 `dialogueId`、`shopId`、`questId` 中的至少一项。三项全为空时 `hasInteraction()` 返回 false，交互流会跳过它：[NpcComponent.js](file:///d:/yijian18-engine/src/ecs/components/NpcComponent.js#L60-L62)。
2. 在场景中放置对它的引用。放置物生成器按放置类型选择工厂方法，`npc` 对应 `EntityFactory.createNPC`：[PlacementSpawner.js](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L606)。
3. 需要新的交互字段时，在 NpcComponent 的构造函数中读取，并按需补进 `serialize`：[NpcComponent.js](file:///d:/yijian18-engine/src/ecs/components/NpcComponent.js#L29-L57)。

新增一类敌人：

1. 在 `enemies[]` 中增加条目。`stats` 进入属性组件，`faction` 成为实体的阵营。
2. 需要改变敌人实体的组件集合或默认值时，修改 `createEnemy`：[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L327)。
3. 希望它死后留下尸体时，在条目中声明 `corpse`；尸体的采集与衰减规则归 items。

新增一个可选主角：

1. 在 `CharactersConfig` 数组中追加条目。
2. 调用 `SelectedCharacterStore.setById(id)` 切换当前角色。`DemoPlayerFactory.create` 读取它来决定实体的 id、名字、骨骼资产与个人属性：[DemoPlayerFactory.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/DemoPlayerFactory.js#L31-L92)。
3. 希望由内容库覆盖骨骼、显示尺寸、阴影、碰撞椭圆、属性或头像时，在 `players[]` 中增加条目。`applyLibraryDefinition` 先按实体 id 匹配，找不到时回退到 id 为 `player` 的条目；它在内容库就绪后由示例游戏的加载协调器调用：[DemoPlayerFactory.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/DemoPlayerFactory.js#L122-L194)、[SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L191-L193)。

新增一种玩家死亡的处置方式：场景可以实现 `resolvePlayerDefeatResolution`（返回 `{ type: 'specialFaint', rescueType }`）、`resolvePlayerRespawnPosition`（指定复活点）与 `onPlayerDefeatResolved`（接管结算后的提示），也可以在 `context.services.defeatPolicy` 上提供 `resolve` 与 `handleResolved`：[BaseGameSceneGameplayHooks.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js#L38-L65)、[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L434-L436)。

其它入口：

- 给玩家属性增加一个字段：在 StatsComponent 的构造函数中初始化；需要入档时把它加进采集清单 `statsFields`；需要在面板上显示或加点时把它加进 PlayerInfoPanel 的 `ATTRIBUTE_ROW_KEYS`；需要允许内容库覆盖时把它加进 `applyLibraryDefinition` 的属性键列表：[PlayerInfoPanel.js](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js#L19-L28)。
- 让更多的实体列表参与死亡清理：调用 `entityLifecycleSystem.trackList(list)` 登记列表，之后 `removeDeadEntities` 会同步清理。新场景应改为调用 `collectDeadEntities`，再把结果交给 `entityStore.removeMany`：[EntityLifecycleSystem.js](file:///d:/yijian18-engine/src/systems/EntityLifecycleSystem.js#L94-L112)。
- 新增一条阵营规则：同时修改 `isHostileFaction` 与 `isHostileTarget`，前者决定关系，后者决定能否索敌。文件头注释列出了消费方，改动后需要逐个确认：[FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js#L13-L28)。
- 校验位置：构造期只有两处，PlayerDefeatService 要求提供 inventoryTransactions，ScenePlayerLifecycle 要求场景、上下文、玩家工厂、面板布局与生命周期系统齐全；登记内容库条目时没有校验。

## 8. 不变式与红线

- 阵营敌对判定只有 FactionRules 这一个来源。文件头约定新的判定不要再写「实体类型不是敌人」之类的硬编码：[FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js#L13-L28)。
- `isHostileFaction` 只表达阵营关系，`isHostileTarget` 在它之上叠加索敌守卫。表现层的血条颜色用前者，索敌与伤害过滤用后者，两者不能互换。
- 玩家死亡不掉落背包物品，死亡只走复活流程：[PlayerDefeatService.js](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js#L59-L63)。
- 死亡结算必须先在玩家真实倒下的位置提交，成功之后才允许把玩家移到火堆旁开始复活：[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L684-L712)。同一个死亡编号只结算一次，复活必须发生在该编号结算之后。
- 魂魄状态期间世界操作被拒绝，但移动不被冻结：[SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L111-L119)。进入魂魄状态时脱离战斗，战斗系统在魂魄状态期间不进入战斗状态：[CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L4254-L4258)。
- 尸体不会被死亡清理收集。尸体的下架由放置物运行时的墓碑机制完成。
- 玩家只有在场景调用 `configureCleanup` 之后才受到死亡清理保护；示例场景在进入流程的末尾调用它：[BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L1319)。
- 实体仓库的四个数组不能被替换，外部只能原地修改；需要整体清空时调用 `clear` 或 `destroyAll`。
- 性能约束：倒计时只在秒数变化时刷新提示，不逐帧重建文字：[PlayerDeathCountdown.js](file:///d:/yijian18-engine/src/core/scene/PlayerDeathCountdown.js#L117-L126)。NPC 的空闲台词有 2000 毫秒的节流：[SceneNpcInteractionFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneNpcInteractionFlow.js#L117-L124)。实体信息弹窗每帧重新聚合一次被选中实体的数据，所以生命值等动态属性保持最新；聚合函数只读，没有副作用：[EntityInspectAdapter.js](file:///d:/yijian18-engine/src/core/scene/EntityInspectAdapter.js#L184-L207)。

## 9. 相关规格与规则文档

- [entity-selection-inspect/spec.md](file:///d:/yijian18-engine/.trae/specs/entity-selection-inspect/spec.md)：第 3.5 节信息弹窗与第 3.6 节元数据聚合，对应 EntityInspectPanel 与 EntityInspectAdapter；第 6 节是不变式。
- [soul-revive-gamepad-focus/spec.md](file:///d:/yijian18-engine/.trae/specs/soul-revive-gamepad-focus/spec.md)：魂魄复活确认弹窗的手柄焦点与左摇杆切换，对应 PlayerSoulRespawn 的确认环节。
- [s02-m3-camp-raid-possession/spec.md](file:///d:/yijian18-engine/.trae/specs/s02-m3-camp-raid-possession/spec.md)：第 2.4 节列出附身时需要交换的玩家引用，其中 `context.player.entity` 是玩家生命周期持有的稳定主角引用；第 3.3 节说明主角观战时只置 `scene.playerDowned`，不置 `plotDowned`。
- [npc-patrol-boss-wolf-design.md](file:///d:/yijian18-engine/.trae/rules-archive/npc-patrol-boss-wolf-design.md)：第 2.1 节敌人定义的 `ai` 块与第 5 节的交付记录，对应内容库 `enemies[]` 的 AI 字段。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 17 节的「恢复操控自动起身」与「头顶元素门控」（NPC 的名称与血条常显），后者涉及头顶血条在表现层的敌我识别。
- [s02-rescue-campaign-design.md](file:///d:/yijian18-engine/.trae/rules-archive/s02-rescue-campaign-design.md)：第 4 节第二幕说明昏迷用剧情倒地表达，第 6 节第 3 行说明剧情战斗要拦截玩家的死亡弹窗。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第一章采集树中的 `player` 段列出了玩家属性入档的五个部分。
- [equipment-visual-slot-design.md](file:///d:/yijian18-engine/.trae/rules-archive/equipment-visual-slot-design.md)：第 1 节说明内容库 `players[].skeletonId` 经 `DemoPlayerFactory.applyLibraryDefinition` 更换主角模型。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「第一工程原则」要求效率优先；「美术资源」一节要求内容定义写稳定的 `imageId`。

<!-- AUTO-INVENTORY:START -->
### 模块清单（27 个，7,915 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [CharactersConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/CharactersConfig.js) | 100 |  |  | CharactersConfig - 可选主角配置 |
| [PortraitsConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/PortraitsConfig.js) | 33 |  |  | PortraitsConfig - 对话头像配置 |
| [SelectedCharacterStore.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/SelectedCharacterStore.js) | 51 |  | get, setById, set, list | SelectedCharacterStore - 当前选中主角的全局存储 |
| [DemoPlayerFactory.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/DemoPlayerFactory.js) | 261 | DemoPlayerFactory | create, configurePlayer, applyLibraryDefinition, applyClassAppearance | 张角 Demo 玩家内容工厂；底层 ECS 创建仍委托框架 EntityFactory |
| [HistoricalGeneral.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/HistoricalGeneral.js) | 770 | HistoricalGeneral<Entity>, HistoricalGeneralFactory | initializeComponents, playIntroduction, createIntroEffect, displayIntroText, useSpecialSkill, getSkillData, onSkillHit, shouldRetreat … | 历史武将系统 - 管理历史武将的登场、战斗和撤退 |
| [FactionRules.js](file:///d:/yijian18-engine/src/core/FactionRules.js) | 137 |  |  | 阵营敌我规则 - 全引擎统一的敌对判定单一来源 |
| [EntityInspectAdapter.js](file:///d:/yijian18-engine/src/core/scene/EntityInspectAdapter.js) | 211 | EntityInspectAdapter | inspect | EntityInspectAdapter - 实体信息聚合适配器（点选弹窗数据源） |
| [PlayerDeathCountdown.js](file:///d:/yijian18-engine/src/core/scene/PlayerDeathCountdown.js) | 130 | PlayerDeathCountdown | start, update, awaitingConfirmation, confirm, dispose | 管理普通死亡的倒计时表现；实际掉落、检查点与复活仍委托既有命令事务 |
| [PlayerSoulRespawn.js](file:///d:/yijian18-engine/src/core/scene/PlayerSoulRespawn.js) | 223 | PlayerSoulRespawn | start, isPendingFor, awaitingConfirmation, update, confirm, cancelConfirmation, dispose | PlayerSoulRespawn - 普通死亡后的延期复活流程 |
| [PlayerStronghold.js](file:///d:/yijian18-engine/src/core/scene/PlayerStronghold.js) | 63 |  |  | 有存档上下文时以剧情事实为准 |
| [SceneEntityState.js](file:///d:/yijian18-engine/src/core/scene/SceneEntityState.js) | 24 | SceneEntityState | isDead | Shared entity-state predicates for scene projections and observers. |
| [SceneEntityStore.js](file:///d:/yijian18-engine/src/core/scene/SceneEntityStore.js) | 143 | SceneEntityStore | getById, add, addEnemy, reclassifyAsCorpse, addPickup, addEquipmentItem, remove, removeMany … | 场景实体集合的唯一所有者；所有操作均原地修改稳定数组引用 |
| [SceneNpcInteractionFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneNpcInteractionFlow.js) | 140 | SceneNpcInteractionFlow | updatePresence, handleInput | 通用 NPC 世界交互流 |
| [ScenePlayerLifecycle.js](file:///d:/yijian18-engine/src/core/scene/ScenePlayerLifecycle.js) | 112 | ScenePlayerLifecycle | createOrInherit, configureCleanup, dispose | 统一拥有玩家创建/继承、绑定和 EntityLifecycleSystem 接线 |
| [NameComponent.js](file:///d:/yijian18-engine/src/ecs/components/NameComponent.js) | 62 | NameComponent<Component> | setName, setVisible, setColor | 名字组件 - 存储实体的显示名称 |
| [NpcComponent.js](file:///d:/yijian18-engine/src/ecs/components/NpcComponent.js) | 91 | NpcComponent<Component> | hasInteraction, getIdleText, serialize, deserialize | NPC 组件 - 存储 NPC 的交互/对话/立绘/称号/阵营等配置 |
| [StatsComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js) | 505 | StatsComponent<Component> | applyMightRatio, recomputeDerivedBaselines, update, takeDamage, heal, consumeMana, restoreMana, applyRestoredHp … | 属性组件 - 管理实体的生命值、怒气和战斗属性 |
| [CharacterScene.js](file:///d:/yijian18-engine/src/scenes/CharacterScene.js) | 683 | CharacterScene<Scene> |  | 角色选择场景 |
| [EntityLifecycleSystem.js](file:///d:/yijian18-engine/src/systems/EntityLifecycleSystem.js) | 123 | EntityLifecycleSystem | protect, unprotect, trackList, untrackList, setOnBeforeRemove, collectDeadEntities, removeDeadEntities, cleanup | EntityLifecycleSystem - 实体生命周期管理系统 |
| [MeditationSystem.js](file:///d:/yijian18-engine/src/systems/MeditationSystem.js) | 182 | MeditationSystem | init, isActive, start, stop, update, checkMovementInterrupt | 冥想/打坐系统 - 管理打坐状态、恢复逻辑、中断检测 |
| [NPCRecruitmentSystem.js](file:///d:/yijian18-engine/src/systems/NPCRecruitmentSystem.js) | 460 | NPCRecruitmentSystem | registerNPC, registerConditionChecker, checkRecruitmentCondition, makeAvailable, recruitNPC, dismissNPC, getNPC, getRecruitedNPCs … | NPCRecruitmentSystem - NPC招募系统 |
| [NPCSystem.js](file:///d:/yijian18-engine/src/systems/NPCSystem.js) | 776 | DialogOption, DialogNode, DialogTree, NPC | isAvailable, getAvailableOptions, addNode, getNode, getStartNode, isInRange, interact, endInteraction … | NPC交互系统 - 管理NPC、对话、商店和任务交互 |
| [PlayerDefeatService.js](file:///d:/yijian18-engine/src/systems/PlayerDefeatService.js) | 124 | PlayerDefeatService | resolve, completeDeferredRespawn, serialize, deserialize | 玩家失败结算 |
| [EntityInspectPanel.js](file:///d:/yijian18-engine/src/ui/EntityInspectPanel.js) | 224 | EntityInspectPanel<UIElement> | setLayoutRectProvider, show, hide, render | 实体信息弹窗（点选物体后的认识世界工具） |
| [NPCPanel.js](file:///d:/yijian18-engine/src/ui/NPCPanel.js) | 317 | NPCPanel | init, createContainer, bindEvents, show, hide, updateNPCInfo, getTypeLabel, updateDialog … | NPC交互面板UI组件 |
| [PlayerInfoPanel.js](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js) | 1500 | PlayerInfoPanel<UIElement> | applyPanelLayout, setPlayer, setCompanionEntity, setMemorial, setOnAttributeAllocate, setOnAllocateAttributePoint, setAttributePointsProvider, setAttributeAllocatedProvider … | 属性行中文标签 → stats 字段（属性行「+」加点用；M4.5 武力合并 |
| [PlayerStatusHUD.js](file:///d:/yijian18-engine/src/ui/PlayerStatusHUD.js) | 470 | PlayerStatusHUD<UIElement> | setAvatar, setLibraryAvatar, setPlayer, applyPanelDefinition, setPanelRect, setOnboardingComponentState, layout, update … | 内置默认面板矩形 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(7)、「UI 框架」(7)、「ECS 内核」(5)、「角色成长」(3)、「世界、地形与移动」(2)、「输入与平台适配」(1)、「场景运行时」(1)、「装备与强化」(1)、「渲染」(1)、「战斗与技能」(1)
- 下游：「三国张角剧情场景流程」(18)、「场景运行时」(13)、「ECS 内核」(4)、「UI 框架」(3)、「世界、地形与移动」(2)、「战斗与技能」(2)、「物品、背包与掉落」(2)、「引擎内核与注册表」(1)、「输入与平台适配」(1)、「AI 与行为」(1)、「军需、运输与遭遇」(1)

### 事件字面量（启发式提取）

- 发布：`dialogAction`、`dialogEnd`、`dialogProgress`、`dialogStart`
- 监听：`dialogAction`、`dialogEnd`、`dialogProgress`、`dialogStart`

### 内容数据
- 数据文件：data/EnemyData.json（enemies: object{14}, templates: object{2}, formations: object{3}）、data/GeneralData.json（generals: object{14}, factions: object{5}, unitTypes: object{9}）
- 内容库 `enemies`（33 条）：野兔(enemy.s01_rabbit)、虚弱的狼(enemy.s01_first_wolf)、追逐野狼(enemy.s01_chase_wolf)、狼王(enemy.s01_wolf_king)、孙夏(enemy.s13_sun_xia)、饥民村民(enemy.s02_villager)、乞讨孩童(enemy.s02_beggar_child)、黄巾小信众(enemy.s02_yellow_child)、官军前锋(enemy.s02_lu_vanguard)、官军精锐(enemy.s02_lu_mainforce)、傅燮(enemy.s02_lu_commander)、荒野盗匪(enemy.s01_bandit)、营地拾荒者(enemy.s02_scavenger)、粮仓哨兵(enemy.s09_granary_guard)、官军斥候(enemy.s09_refugee_scout)、颍川黄巾先军(enemy.s03_yellow_turban_soldier)、颍川官军守军(enemy.s03_han_soldier)、波才(enemy.s04_bocai)、张曼成(enemy.s05_zhang_mancheng)、秦颉(enemy.s05_qin_jie)、黄巾兵(enemy.s02_yellow_turban_soldier)、黄巾信众(enemy.s02_believer)、廖化(enemy.s02_hero_liaohua)、裴元绍(enemy.s02_hero_peiyuanshao)、北军督尉(enemy.s03_han_elite_commander)、纵火校尉(enemy.s04_fire_captain)、追击先锋(enemy.s07_vanguard_captain)、陷阵都尉(enemy.s11_siege_commander)、云梯都尉(enemy.s12_ladder_captain)、拾荒者头目(enemy.s02_scavenger_chief)、县兵(enemy.s02_county_guard)、县尉(enemy.s02_county_captain)、护卫乡勇(enemy.s02_militia)
- 内容库 `npcs`（15 条）：黄巾信使(npc.s02_messenger)、张角(npc.s09_zhangjiao)、张梁(npc.s09_zhangliang)、张宝(npc.s09_zhangbao)、黄巾残兵(npc.s09_refugee_soldier)、逃难妇人(npc.s09_refugee_woman)、饥饿孩童(npc.s09_refugee_child)、死去的饥民(npc.s09_refugee_dead)、断臂饥民(npc.s09_one_armed_refugee)、征召官(npc.bnp_recruit_officer)、监狱官(npc.bnp_prison_officer)、民夫(npc.s02_worker)、收编官(npc.bnp_muster_officer)、军府主簿(npc.bnp_rank_officer)、黄巾战士（示例）(npc.example.companion)
- 内容库 `players`（1 条）：主角(player)
<!-- AUTO-INVENTORY:END -->
