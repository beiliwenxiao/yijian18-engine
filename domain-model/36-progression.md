# 角色成长（progression）

> 层：游戏玩法层｜成长图、成长点账本与效果来源：角色把成长点花在节点上，结果经效果结算器作用到角色属性

## 1. 领域定义

「角色成长」回答三个问题：角色升级、选定职业或打完战役后得到的成长点记在哪里；这些点能花在哪些节点上；花出去之后怎样变成角色身上的数值。

**负责**

- 成长图内核：图的定义与校验、每个角色的分配状态、成长点账本、分配规则、项目级成长配置，统一由 [ProgressionGraphSystem.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js) 对外提供。
- 把加点结果登记为效果来源（EffectSource），交给「效果与状态」上下文的 EffectResolver 结算。本上下文不直接改写角色属性。
- 熟练度系统（ProficiencySystem）：按经验阈值升级的独立状态，供采集、营建、生产使用。
- 遗留实现：五大属性点系统 AttributeSystem、硬编码的技能树 SkillTreeSystem 与天赋树 TalentSystem、职业系统 ClassSystem。
- 界面：统一成长面板 ProgressionPanel 及其视图模型与视口；三个遗留面板 AttributePanel、SkillTreePanel、TalentPanel。
- 示例游戏的四个衔接模块：经验与升级、成长属性的差量投影、面板与热键装配、定职流程。

**不负责**

- 效果结算。数值修饰如何叠加、技能是否已解锁、规则覆盖取哪个值，归「效果与状态」（effects）。
- 角色属性值本身。`stats` 组件归「角色、NPC 与实体生命周期」（character）。
- 经验值与等级的保存和升级公式。它们在 `stats` 组件里，示例游戏的经验流只是调用方。
- 技能的释放，归「战斗与技能」（combat）。技能定义放在 `progression.skills` 下，由 GameLoader 组装成技能注册表后交给技能系统。
- 存档的格式与写入时机，归「存档与快照」（save）。本上下文只提供序列化、校验和恢复三个方法。

**现行实现与遗留实现**

- 现行实现是 `src/systems/progression/` 与 `src/ui/progression/`。示例游戏加载的 8 张图、面板加点、升级发点和战役发点都走这一条链。
- AttributeSystem 管理力量、敏捷、智力、体质、精神五项属性点，每升一级发 5 点。引擎自带的演示场景 GameScene.js 会直接创建它。在示例游戏里，它只作为 ClassSystem 的内部成员参与 `calculateFinalStats` 的结算。示例游戏中玩家自己分配的八项属性点不走这个系统，而是记在黑板的 `storyState.playerAttributePoints` 下。
- SkillTreeSystem 与 TalentSystem 把硬编码的节点转换成图配置，交给各自的 LegacyProgressionAdapter 和一个私有的 ProgressionGraphSystem。示例游戏不调用它们的学习与重置方法。ClassSystem 构造时会创建一个 SkillTreeSystem；TalentSystem 在示例游戏中没有被实例化。
- ProgressManager 是基于 localStorage 的序章进度存取器，与角色成长无关，只在 `example/sanguo_zhangjiao_3d` 的 Act6Scene 中使用。

**上游与下游**

- 上游：效果与状态（结算器、效果来源、效果协议）；引擎内核与注册表（日志、内容校验、GameLoader）；UI 框架（UIElement）；输入与平台适配（按键提示与手柄按键）；军团与大地图战争（ClassSystem 引用 UnitSystem 的兵种枚举）。
- 下游：场景运行时（装配器创建 ClassSystem 与 ProficiencySystem，SceneBattleRuntime 发放战役成长点）；三国张角剧情场景流程（创建并调用四个衔接模块）；引擎内核与注册表（GameLoader 构造成长图系统）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 成长图（Graph） | 只读的节点与连线定义。每张图对应一种图模式，使用一个点数池 | [GraphDefinition.js](file:///d:/yijian18-engine/src/systems/progression/GraphDefinition.js#L49-L90) | 工程文件 `progression.graphs` |
| 图模式（GraphMode） | 四种成长表现：`classSkill` 技能树、`classTalent` 职业天赋树、`unitTalent` 兵种天赋树、`passiveBoard` 天赋盘 | [GraphMode](file:///d:/yijian18-engine/src/systems/progression/GraphDefinition.js#L26-L31) | 图文件的 `mode` |
| 成长结构（ProgressionKind） | 面向项目配置的名称：`skillTree`、`talentTree`、`unitTalent`、`passiveBoard`，与图模式一一对应 | [ProgressionProfile.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionProfile.js#L28-L41) | `progression.enabled`、`progression.primary` |
| 成长配置（ProgressionProfile） | 项目级开关：启用哪些结构、哪个是主要结构、点数池是否共享、页签的顺序 | [ProgressionProfile.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionProfile.js#L83-L118) | 工程文件 `progression` 键 |
| 成长节点（Node） | 图中可以投入的单元，带类型、等级上限、消耗、前置、互斥、门槛和效果。类型见 NodeKind，例如 `activeSkill`、`skillModifier`、`keystone`、`start` | [NodeDefinition.js](file:///d:/yijian18-engine/src/systems/progression/NodeDefinition.js#L21-L32) | 图文件的 `nodes` |
| 等级（rank） | 角色在某个节点上已投入的级数，0 表示未投入 | [setRank](file:///d:/yijian18-engine/src/systems/progression/ProgressionState.js#L72-L77) | 存档 `state.graphs` |
| 成长点（progression points） | 花在节点上的点数，分 `skill`、`talent`、`unit`、`passive` 四个池 | [PointPool](file:///d:/yijian18-engine/src/systems/progression/GraphDefinition.js#L34-L39) | 存档 `ledger.pools` |
| 成长点账本（PointLedger） | 每个角色一本，记录各池的可用数和已花数。别名可以把多个逻辑池指向同一个物理池 | [PointLedger.js](file:///d:/yijian18-engine/src/systems/progression/PointLedger.js#L41-L51) | 存档 `ledger` |
| 成长状态（ProgressionState） | 每个角色在各张图上的分配情况，按图 id 分开保存 | [ProgressionState.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionState.js#L26-L38) | 存档 `state` |
| 效果来源（EffectSource） | 一组可以整体添加或移除的效果。每张图为每个角色最多产生一个来源，id 是 `progression:` 加图 id | [syncEffectSource](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js#L464-L493) | 运行时对象，不入档 |
| 标准效果 | 统一效果协议中的一条，含类型、目标、操作、数值。例如给 `attack` 加 3 点，写成 `attribute.modify`、`add`、`3` | [EffectTypes.js](file:///d:/yijian18-engine/src/systems/effects/EffectTypes.js#L21-L45) | 图文件 `nodes` 中的 `effects` |
| 属性点（attribute points） | 示例游戏中玩家升级得到的可分配点，加在 `stats` 的八项属性上，例如力量、统御。它与成长点是两种互不相干的点数 | [SanguoExperienceFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js#L26-L36) | 黑板 `storyState.playerAttributePoints` |
| 五大属性（AttributeSystem） | 遗留系统管理的力量、敏捷、智力、体质、精神。它与上一行的八项属性不是同一组数据 | [AttributeType](file:///d:/yijian18-engine/src/systems/AttributeSystem.js#L23-L29) | 运行时对象，不入档 |
| 职业（class） | 角色的固定身份：战士 `warrior`、弓箭手 `archer`、军师 `strategist`。职业决定基线效果、初始装备和可用的职业成长图 | [ClassType](file:///d:/yijian18-engine/src/systems/ClassSystem.js#L55-L59) | 事实 `storyState.selectedClass`、`storyState.classSelectionCommitted`；`stats.class` |
| 职业基线效果 | 选定职业后无条件生效的一组规则，例如战士采集更快但携带的资源更少 | [CLASS_FIXED_EFFECTS](file:///d:/yijian18-engine/src/systems/ClassSystem.js#L37-L50) | 代码中的常量 |
| 兵种特化（specialization） | 遗留的职业分支，有等级要求，每个角色只能选一个 | [selectSpecialization](file:///d:/yijian18-engine/src/systems/ClassSystem.js#L522-L553) | 运行时对象，不入档 |
| 熟练度（proficiency） | 按经验阈值升级的状态，与成长点无关。示例工程配置了营建和采集两种 | [ProficiencySystem.js](file:///d:/yijian18-engine/src/systems/progression/ProficiencySystem.js#L59-L106) | 定义在 `progression.proficiency`，状态在运行时 |
| 门槛（gate） | 节点的附加条件：`characterLevel` 角色等级、`spentInRegion` 同区域已投入的级数、`spentInGraph` 整张图已投入的级数 | [checkGates](file:///d:/yijian18-engine/src/systems/progression/AllocationRules.js#L140-L165) | 图文件 `nodes` 中的 `gates` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 成长图定义 | GraphDefinition | 注册前必须通过校验：图 id 与模式合法、至少有一个节点、前置和互斥引用的节点存在、前置关系无环；要求连通的图必须有起点。节点 id 不重复由内容校验的 GRAPH_SCHEMA 检查 | [validate](file:///d:/yijian18-engine/src/systems/progression/GraphDefinition.js#L193-L252)、[GRAPH_SCHEMA](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L113-L181) |
| 角色成长状态 | ProgressionState | 每个角色一份。定义对象里不保存角色状态；等级为 0 时删除记录；图被禁用时不删除状态 | [ProgressionState.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionState.js#L12-L38) |
| 成长点账本 | PointLedger | 扣点前先判断能否支付，不足时不修改任何池；共享池先按物理池合并再判断 | [canAfford](file:///d:/yijian18-engine/src/systems/progression/PointLedger.js#L96-L117)、[spend](file:///d:/yijian18-engine/src/systems/progression/PointLedger.js#L124-L135) |
| 节点分配 | ProgressionGraphSystem 的 `allocateNode` | 预检通过后才扣点，扣点成功才写入等级并同步效果来源；任一步失败，分配与点数都保持不变 | [ProgressionGraphSystem.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js#L343-L364) |
| 节点撤销 | ProgressionGraphSystem 的 `deallocateNode` | 先在克隆出的草稿上撤销，检查是否使其它已分配节点失去前置或断开连接；有问题就拒绝，通过后整体替换状态并退点 | [ProgressionGraphSystem.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js#L373-L410) |
| 成长点发放 | ProgressionGraphSystem 的 `grantPointsOnce` | 同一 operationId 且载荷相同，返回上次的结果；载荷不同则拒绝。每个角色默认保留 256 条记录 | [ProgressionGraphSystem.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js#L211-L247) |
| 存档恢复 | ProgressionGraphSystem 的 `deserializeCharacter` | 先纯校验，不合格时不写入任何状态；合格后整体替换状态、账本和幂等记录，并重建全部效果来源 | [ProgressionGraphSystem.js](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js#L686-L696) |
| 熟练度 | ProficiencySystem | 写入按校验、草稿、提交、通知的顺序进行；operationId 提供有界幂等；等级必须与经验值对应的阈值一致 | [ProficiencySystem.js](file:///d:/yijian18-engine/src/systems/progression/ProficiencySystem.js#L59-L106) |
| 职业 | ClassSystem | 一个角色只能选一次职业，不可更改；读档用 `restoreClass` 幂等重建；同一角色只有一个职业来源和一个特化来源 | [ClassSystem.js](file:///d:/yijian18-engine/src/systems/ClassSystem.js#L405-L491) |
| 属性点账本 | 黑板键 `storyState.playerAttributePoints` | 账本是唯一事实源；`stats` 上的增量对每个玩家实体只应用一次 | [SanguoExperienceFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js#L44-L124) |

成长结果作用到角色属性有两条路径。第一条是即时查询：其它系统在需要时直接向 EffectResolver 取值，例如技能系统用 `getUnlockedSkills` 取已解锁的技能。第二条是示例游戏的差量投影：效果来源一变化，EffectResolver 调用 `onChange` 回调，[SanguoProgressionStatsFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoProgressionStatsFlow.js#L72-L122) 随即调用 `classSystem.calculateFinalStats` 得到结算值，只把与上一次相比的差量加到玩家 `stats` 组件的 `maxHp`、`maxMp`、`attack`、`defense`、`speed` 上；第一次只记录基线，不改动当前值。

## 4. 领域事件与命令

### 发布的领域事件

示例游戏经触发系统的 `fire` 向外发布两个事件。

| 事件 | 载荷 | 发送位置 | 已知的消费方 |
|---|---|---|---|
| `character.levelUp` | `level`、`levelsGained`、`gainedPoints`、`pool` | [SanguoExperienceFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js#L206-L211) | 已在 TriggerCatalog 登记契约；工程文件的触发器和任务里没有找到以它为条件的内容 |
| `classSelected` | `class`、`className` | [S09ClassSelectionFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09ClassSelectionFlow.js#L299-L306) | 任务目标「在军旗前选定职业方向」，匹配时只看事件类型：[quests.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/quests.json#L1651-L1659) |

TriggerCatalog 为 `classSelected` 登记的身份字段是 `classId`，与实际载荷里的 `class` 不是同一个键。

系统内部还有一层回调通知，经构造参数 `onEvent` 发出，不进入事件总线。

- ProgressionGraphSystem 发出 `pointsGranted`、`allocationRejected`、`nodeAllocated`、`nodeDeallocated`、`graphReset`。GameLoader 构造它时没有传入 `onEvent`，示例游戏中这些通知没有订阅方。
- ProficiencySystem 发出 `experienceGained`、`levelUp`。示例游戏在 `levelUp` 时弹出通知：[SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L441-L451)。

### 消费的领域事件

没有按事件名订阅的事件。击杀经验来自场景的 `onEnemyKilled` 回调，不是订阅 `enemy.killed` 应用事件：[DataDrivenPrologueScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1938-L1942)。

### 对外命令与入口方法

| 操作 | 入口 | 如何提交 |
|---|---|---|
| 面板加点与撤销 | 面板点击经 ProgressionViewModel 的 `allocate`、`deallocate`、`resetActiveGraph`，调用 `allocateNode`、`deallocateNode`、`resetGraph` | 系统方法直接修改成长状态和账本，不经命令网关 |
| 选择职业 | 命令 `scenario.command` 的 `class.select`，经命令网关路由到 [selectClass](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09ClassSelectionFlow.js#L58-L206) | 经命令网关提交。处理器内部直接调用背包事务、`classSystem.selectClass` 以及成长点的发放与分配，并直接写黑板，然后再经命令网关提交 `checkpoint.request`；检查点失败时按事先保存的快照逐项回滚 |
| 升级发点 | [_onCharacterLevelUp](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js#L159-L214) | 直接调用 `grantPoints` 发成长点；属性点直接写黑板 |
| 加属性点 | [allocateAttributePoint](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js#L105-L124) | 直接写黑板，并直接修改 `stats` 组件 |
| 战役成长点 | [grantProgressionRewards](file:///d:/yijian18-engine/src/core/scene/SceneBattleRuntime.js#L496-L542) | 直接调用 `grantPointsOnce`，随后请求检查点；保存失败时用 `deserializeCharacter` 回滚 |
| 熟练度经验 | `proficiencySystem.gainExperience({ characterId, type, amount, operationId })` | 直接调用，按 operationId 幂等 |

其它入口方法：`registerGraph` 与 `registerGraphs` 注册成长图；`getViewModel` 为面板提供视图；`getUnlockedSkills` 取已解锁的主动技能；`serializeCharacter`、`validateSerializedCharacter`、`deserializeCharacter` 供存档使用。职业方面有 `selectClass`、`restoreClass`、`clearClass` 和 `calculateFinalStats`。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 效果与状态 | 上游 / 下游 | 本上下文引用 EffectResolver、EffectSource 与效果协议。成长图、职业、特化把结果登记为效果来源，由对方结算；来源变化时对方调用 `onChange` 回调 |
| 效果与状态 | 防腐层 | [LegacyProgressionAdapter.js](file:///d:/yijian18-engine/src/systems/progression/LegacyProgressionAdapter.js#L49-L61) 保留旧版的 `learnSkill`、`learnTalent` 等调用方式，并把 `character.skillPoints` 这类旧字段与成长点账本双向同步；[LegacyTreeConverter.js](file:///d:/yijian18-engine/src/systems/progression/LegacyTreeConverter.js#L40-L67) 把旧版的自由键值效果翻译成标准效果 |
| 场景运行时 | 宿主 | 装配器的 [configureSharedSystems](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L863-L873) 创建 ClassSystem 与 ProficiencySystem 并登记到运行时；SceneBattleRuntime 在战役结算后发放成长点 |
| 引擎内核与注册表 | 上游 / 下游 | 本上下文使用日志与内容校验。GameLoader 读取 `progression` 键，构造成长配置、成长图系统和技能注册表，并在存档数据中带上成长状态 |
| 存档与快照 | 上游 / 下游 | 成长状态由 GameLoader 序列化后进入 `campaignContent` 服务状态：[SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L145-L165)。存档如何聚合由对方决定 |
| command.transaction | 事务通道 | 只有选择职业经命令网关提交。面板加点、升级发点、战役发点、属性点和熟练度都不经命令网关 |
| 任务、触发、教程与对话 | 领域事件 | 示例游戏向触发系统发布 `character.levelUp` 和 `classSelected`，后者被任务目标消费 |
| 战斗与技能 | 上游 / 下游 | 技能定义放在 `progression.skills` 下；节点产出 `skill.unlock` 和 `skill.modify` 效果，技能能否释放取决于这些效果；定义与释放归对方 |
| 角色、NPC 与实体生命周期 | 上游 / 下游 | 经验与等级保存在 `stats` 组件中；示例游戏的差量投影和属性点直接写入该组件 |
| 物品、背包与掉落 | 上游 / 下游 | 定职时的初始装备经背包事务批量提交，并带上 operationId |
| 军团与大地图战争 | 上游 / 下游 | ClassSystem 引用对方 UnitSystem 的兵种枚举 |
| UI 框架 | 上游 / 下游 | 成长面板继承 UIElement；属性点的加号入口在背包信息面板 PlayerInfoPanel 中 |
| 输入与平台适配 | 上游 / 下游 | 示例游戏注册 T 热键打开成长面板；定职确认窗读取键盘和手柄的按键状态 |
| 三国张角剧情场景流程 | 上游 / 下游 | 示例场景创建四个成长相关模块，并在场景回调和命令路由中调用它们 |

## 6. 数据契约

### 定义

- 工程文件的 `progression` 键位于 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L156-L307)，对应规范模型常量 PROGRESSION_CONFIG_SCHEMA（id 为 `progressionConfig`）：[ContentSchemas.js](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L232-L266)。12 个顶层字段的用途如下。
  - `profile` 是预设名，可取 `classicRpg`、`arpg`、`poeLike`、`roguelite`；`primary`、`enabled`、`secondary` 指定主要、启用和辅助的成长结构。
  - `pointPools` 为每个池指定 `independent` 或共享的池名；`unlock` 是各结构的开放条件标识；`graphIds` 为结构指定图 id。
  - `graphs` 是图的数组，示例中用 `$ref` 指向 `config/progression-*.json`；`skills` 指向技能定义文件。
  - `proficiency` 是熟练度定义；`levelUpPoints` 是升级发点的池和数量；`battleRewards` 是战役发点，分 `byScene`、`intervention`、`victory` 三部分。
- 成长图的规范模型常量是 GRAPH_SCHEMA（id 为 `progressionGraph`）：[ContentSchemas.js](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L90-L182)。图的字段有 `id`、`mode`、`version`、`pointPool`、`startNodes`、`rules.requireConnected`、`nodes`、`edges`。节点的字段定义在 NODE_SCHEMA（id 为 `progressionNode`），常用的有 `id`、`kind`、`maxRank`、`costs`、`prerequisites`、`choiceGroup`、`exclusiveWith`、`gates`、`region`、`position`、`effects`。`prerequisites` 可以写成节点 id 的数组，也可以写成 `{ mode, nodes }`，`mode` 取 `all` 或 `any`。
- 示例工程的 8 张图：`warrior-skill`、`archer-skill`、`strategist-skill` 是技能树；`warrior-talent`、`archer-talent`、`strategist-talent` 是职业天赋树；`unit-talent` 是兵种天赋树；`global-passive` 是天赋盘，要求路径连通。
- 其它规范模型常量：SKILL_SCHEMA（id 为 `skill`，技能定义）、PROFICIENCY_CONFIG_SCHEMA（id 为 `proficiencyConfig`，要求阈值从 0 开始严格递增，`maxLevel` 等于阈值个数）、LEVEL_UP_POINTS_SCHEMA（id 为 `levelUpPointsConfig`）。`battleRewards` 只声明为对象，没有字段校验。
- 内容库类别 `classes` 和 `talents` 在 [library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L3410) 中都是空数组。`classes` 登记在标准注册表种类中，`talents` 没有；没有找到读取这两个类别的运行时代码。

### 运行时状态

- 成长状态（入档）：`serializeCharacter` 返回 `{ state, ledger, pointGrantOperations }`。`state` 含 `characterId` 和按图 id 分组的 `{ version, allocations, revision }`，`allocations` 是节点 id 到等级的映射；`ledger` 含各池的 `available`、`spent` 以及别名表；`pointGrantOperations` 是幂等发放记录。GameLoader 把它放在存档数据的 `progression` 字段，与黑板和触发器快照并列：[GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L711-L724)。
- 读档校验：缺少 `state`、幂等记录无效或重复、引用了未注册的图、图版本与当前不一致，都判为不合格，此时不写入任何状态。效果来源不入档，读档后按状态重建。
- 职业（事实入档）：黑板中有 `storyState.classSelectionCommitted`、`storyState.selectedClass` 以及顶层键 `selectedClass`、`classSelected`；玩家的 `stats.class` 随玩家数据保存。读档时先核对事实与属性是否一致，再用 `restoreClass` 重建运行时状态：[SanguoSceneStateFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneStateFlow.js#L485-L499)。
- 属性点（事实入档）：`storyState.playerAttributePoints` 含 `available` 和 `allocated`，旧存档缺省为 0。读档时把已分配的点数补回 `stats`，每个玩家实体只补一次。
- 经验与等级：`stats` 组件的 `exp` 和 `level`。升到下一级所需的经验是当前等级乘 100，升级后回满生命、法力和体力：[StatsComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js#L212-L243)。
- 熟练度：序列化结果含 `schemaVersion`、角色列表和幂等记录。示例游戏中只看到营建流程的回滚快照使用它，没有找到它进入主存档的代码。
- 不入档的运行时状态：AttributeSystem 的属性数据、ClassSystem 的职业与特化映射、旧版技能树和天赋树的节点投影。

### 创作文档

成长图和成长配置以 JSON 文件的形式存在，加载时由 GameLoader 校验。本上下文没有专门的编辑器文档模型；编辑器是否为 `progression` 键提供表单，本次没有核实。[ConfigConsumptionRegistry.js](file:///d:/yijian18-engine/src/core/ConfigConsumptionRegistry.js#L314) 把 `progression.**` 登记为可观察的配置路径。

## 7. 扩展点

新增一张成长图：

1. 在 `example/sanguo_zhangjiao/config/` 下新建图文件，写入 `id`、`mode`、`pointPool`、`nodes`；天赋盘另加 `startNodes` 和 `edges`。
2. 在工程文件的 `progression.graphs` 中追加一条 `$ref`。GameLoader 加载时先做内容校验，再调用 [registerGraph](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js#L119-L129)；校验不通过时装配报错，这张图不会进入运行时。
3. 让图能在面板中显示：图的模式要对应 `progression.enabled` 里的某个成长结构。面板依次选取 `graphIds` 指定的图、id 以职业名加连字符开头的图、该模式下的第一张图：[ProgressionViewModel.js](file:///d:/yijian18-engine/src/ui/progression/ProgressionViewModel.js#L45-L66)。
4. 节点效果只使用标准效果协议的格式。数值效果按等级线性累计，数组值按等级取对应项：[getEffectsAtRank](file:///d:/yijian18-engine/src/systems/progression/NodeDefinition.js#L105-L120)。

新增一种图模式：

1. 在 GraphMode 中加入常量，并在 [ProgressionKind 与 KIND_TO_MODE](file:///d:/yijian18-engine/src/systems/progression/ProgressionProfile.js#L28-L41) 中登记对应的成长结构。
2. 在 [SOURCE_KIND_BY_MODE](file:///d:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js#L47-L52) 中登记该模式对应的效果来源种类。
3. 在内容校验中放宽 GRAPH_SCHEMA 的 `mode` 枚举和 PROGRESSION_CONFIG_SCHEMA 的 `primary` 取值；需要预设时在 PROGRESSION_PRESETS 中添加。

新增或修改职业相关的内容：

- 技能树和天赋树的节点来自图配置，新增或修改节点只需改图文件。
- 职业本身写在代码里：ClassSystem 的 `initializeClasses`、`ClassType`、`ClassNames`、`ClassInstructors`、`CLASS_FIXED_EFFECTS`，以及 S09ClassSelectionFlow 中的 `SUPPORTED_CLASSES`、`STARTER_NODES`、`STARTER_POINT_TOTALS`。新增职业需要同时修改这些位置，以及面板热键处的职业判断：[SanguoProgressionPresentationCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoProgressionPresentationCoordinator.js#L59-L72)。

新增一种熟练度：在 `progression.proficiency.types` 下增加一项，阈值从 0 开始严格递增，`maxLevel` 等于阈值个数。ProficiencySystem 在构造时校验，不满足时抛错。

调整发点数量：修改 `progression.levelUpPoints` 或 `progression.battleRewards`，不需要改代码。示例游戏中每级发放的属性点是 SanguoExperienceFlow 里的常量 `ATTRIBUTE_POINTS_PER_LEVEL`，当前为 3。

系统登记：ClassSystem 与 ProficiencySystem 在装配器的 `configureSharedSystems` 中创建，登记名是 `gameplay.classes` 和 `gameplay.proficiency`，不参与帧更新：[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1450-L1451)。

## 8. 不变式与红线

- 节点定义中禁止出现角色的运行状态，例如等级、是否学会。角色的分配情况只保存在 ProgressionState 中。
- 效果一律经 EffectResolver 输出，成长图系统不直接改写角色属性。
- 扣点前必须先判断能否支付，不允许出现「节点已分配但扣点失败」的情况。
- 分配或撤销失败时，分配状态与点数都保持不变。撤销不能使其它已分配的节点失去前置或断开连接。
- 禁用某个成长结构只关闭分配入口，不删除它的存档状态，重新启用后可以继续使用。
- 没有通过校验的图和技能配置不会写入运行时。
- 面板只读取视图模型，不直接修改成长状态或点数。移动端分配节点需要点击两次确认。
- 天赋盘的节点多，渲染只能处理可见节点；裁剪结果按视口状态缓存，视口状态不变时不重复计算。
- 职业选定后不可更改。重复选择同一职业返回失败，读档恢复必须使用 `restoreClass`。
- 示例游戏中经验一律归主角，不区分击杀者；附身期间的击杀经验同样归主角。

## 9. 相关规格与规则文档

- [p23-progression-wiring/spec.md](file:///d:/yijian18-engine/.trae/specs/p23-progression-wiring/spec.md)：成长与界面收口的接线规格。「断点 A 加 D」对应属性差量投影，「断点 B」对应技能重投影，「断点 C 加 F」对应击杀经验与升级发点。规格与代码有三处出入，以代码为准：经验结算由场景的 `onEnemyKilled` 回调触发，不是订阅 `enemy.killed` 应用事件；升级发点的池和数量取自 `progression.levelUpPoints`，不是规格前文所说的按主要成长结构推算；文中的行号已过期。
- [14-s02plus-realignment.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/14-s02plus-realignment.md)：第 13.4 节与第 13.5 节说明示例游戏的属性点，包括每级 3 点、八项属性可加、加点入口和存档字段；第 13.10 节规定观战模式不发放战役成长点。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：第一章的采集树说明 `campaignContent` 位于权威存档的服务状态之下，成长状态随之保存。

<!-- AUTO-INVENTORY:START -->
### 模块清单（28 个，10,867 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [S09ClassSelectionFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S09ClassSelectionFlow.js) | 543 | S09ClassSelectionCoordinator<SceneFlowCoordinator> | openEnlistmentDialogue, selectClass, showConfirmation, getConfirmationLayout, updateConfirmationHover, handleConfirmationInput, updateConfirmation, confirmSelection … | 定职前置 |
| [SanguoExperienceFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js) | 293 | SanguoExperienceFlow<SceneFlowCoordinator> | getAttributePointsState, getAvailableAttributePoints, getAllocatedAttribute, setMightRatio, getMightRatio, restoreAllocatedAttributes, allocateAttributePoint, handleEnemyKilled | ARPG 击杀经验流 |
| [SanguoProgressionPresentationCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoProgressionPresentationCoordinator.js) | 105 | SanguoProgressionPresentationCoordinator<SceneFlowCoordinator> |  | 《三国张角传》的成长表现装配 |
| [SanguoProgressionStatsFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoProgressionStatsFlow.js) | 132 | SanguoProgressionStatsFlow<SceneFlowCoordinator> | installProgressionStatsProjection, projectProgressionStats | 成长效果 → 战斗属性投影层 |
| [AttributeSystem.js](file:///D:/yijian18-engine/src/systems/AttributeSystem.js) | 494 | AttributeData, AttributeEffectCalculator, AttributeSystem | getAttribute, setAttribute, addAttribute, getAllAttributes, resetAttributes, addAvailablePoints, calculateStrengthEffects, calculateAgilityEffects … | 属性点分配系统 - 管理角色的五大属性点分配和效果计算 |
| [ClassSystem.js](file:///D:/yijian18-engine/src/systems/ClassSystem.js) | 861 | ClassData, SpecializationData, ClassSystem | initializeClasses, getClassData, getAllClasses, selectClass, restoreClass, clearClass, syncClassSource, getCharacterClass … | 职业系统 - 管理职业选择、技能树和兵种特化 |
| [AllocationRules.js](file:///D:/yijian18-engine/src/systems/progression/AllocationRules.js) | 194 |  |  | 节点分配与撤销的纯规则校验，不修改任何状态 |
| [GraphDefinition.js](file:///D:/yijian18-engine/src/systems/progression/GraphDefinition.js) | 310 | GraphDefinition | getNode, getAllNodes, size, getNeighbors, getNodesByRegion, getNodesByKind, getChoiceGroupNodes, validate … | 成长图定义（只读） |
| [index.js](file:///D:/yijian18-engine/src/systems/progression/index.js) | 50 |  |  | progression/index.js |
| [LegacyProgressionAdapter.js](file:///D:/yijian18-engine/src/systems/progression/LegacyProgressionAdapter.js) | 420 | LegacyProgressionAdapter | effectResolver, registerGraphs, resolveGraphId, learnSkill, learnTalent, canLearnSkill, canLearnTalent, resetSkillTree … | 旧 API 适配器 |
| [LegacyTreeConverter.js](file:///D:/yijian18-engine/src/systems/progression/LegacyTreeConverter.js) | 189 |  |  | 把旧版硬编码的 SkillTree / TalentTree 节点转换为 GraphDefinition 配置 |
| [NodeDefinition.js](file:///D:/yijian18-engine/src/systems/progression/NodeDefinition.js) | 186 | NodeDefinition | isStart, getEffectsAtRank, getCostsAtRank, validate, toJSON | 成长节点定义（只读） |
| [PointLedger.js](file:///D:/yijian18-engine/src/systems/progression/PointLedger.js) | 177 | PointLedger | grant, grantAll, getAvailable, getSpent, canAfford, spend, refund, serialize … | 成长点数账本 |
| [ProficiencySystem.js](file:///D:/yijian18-engine/src/systems/progression/ProficiencySystem.js) | 274 | ProficiencySystem | getDefinition, getState, gainExperience, serialize, validateSerialized, deserialize | 独立于成长点池的熟练度系统 |
| [ProgressionGraphSystem.js](file:///D:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js) | 701 | ProgressionGraphSystem | setProfile, isGraphEnabled, registerGraph, registerGraphs, getGraph, getAllGraphs, getGraphsByMode, getState … | 统一成长图系统（S3 内核） |
| [ProgressionProfile.js](file:///D:/yijian18-engine/src/systems/progression/ProgressionProfile.js) | 228 | ProgressionProfile | isEnabled, isPrimary, getEnabledModes, getMode, getPointAliases, getUnlockCondition, getTabOrder, validate … | 成长系统的项目级配置 |
| [ProgressionState.js](file:///D:/yijian18-engine/src/systems/progression/ProgressionState.js) | 158 | ProgressionState | ensureGraph, getRank, setRank, getAllocations, getAllocatedIds, clearGraph, clone, replaceWith … | 角色成长状态 |
| [ProgressManager.js](file:///D:/yijian18-engine/src/systems/ProgressManager.js) | 337 | ProgressManager |  | 进度管理器 |
| [AttributeMath.js](file:///D:/yijian18-engine/src/systems/resolvers/AttributeMath.js) | 365 |  |  | AttributeMath - 六项核心属性数学入口（唯一权威公式，纯函数无状态） |
| [SkillTreeSystem.js](file:///D:/yijian18-engine/src/systems/SkillTreeSystem.js) | 949 | SkillTreeNode, SkillTreeSystem, SkillTree | canLearn, learn, reset, getCurrentEffects, projectCharacterState, initializeSkillTrees, createWarriorSkillTree, createStrategistSkillTree … | 技能树系统 - 管理技能树数据结构、技能点分配和技能解锁 |
| [TalentSystem.js](file:///D:/yijian18-engine/src/systems/TalentSystem.js) | 995 | TalentNode, TalentTree, TalentSystem | canLearn, learn, reset, getCurrentEffects, getNextLevelEffects, getNode, getAllNodes, getNodesByType … | 天赋系统 - 管理角色天赋的解锁、效果计算和重置 |
| [AttributePanel.js](file:///D:/yijian18-engine/src/ui/AttributePanel.js) | 465 | AttributePanel | createPanel, createAttributeItems, createAttributeItem, bindEvents, show, hide, updateDisplay, allocateAttribute … | 属性分配面板UI组件 |
| [GraphViewport.js](file:///D:/yijian18-engine/src/ui/progression/GraphViewport.js) | 258 | GraphViewport | invalidate, setSize, zoomBy, setScale, panBy, reset, toScreen, toGraph … | 成长图视口 |
| [index.js](file:///D:/yijian18-engine/src/ui/progression/index.js) | 20 |  |  | ui/progression/index.js |
| [ProgressionPanel.js](file:///D:/yijian18-engine/src/ui/progression/ProgressionPanel.js) | 659 | ProgressionPanel<UIElement> | onStateChanged, graphOrigin, show, hide, switchTab, getTabRects, getViewportRect, isPointInViewport … | 统一「角色成长」面板 |
| [ProgressionViewModel.js](file:///D:/yijian18-engine/src/ui/progression/ProgressionViewModel.js) | 271 | ProgressionViewModel | profile, setCharacter, getTabs, setActiveTab, getActiveGraphId, getActiveGraphView, getNodeDetail, allocate … | 成长系统 UI 视图模型 |
| [SkillTreePanel.js](file:///D:/yijian18-engine/src/ui/SkillTreePanel.js) | 544 | SkillTreePanel<UIElement> | updateSkillTree, show, hide, toggle, handleClick, handleMouseMove, getNodeAtPosition, handleNodeClick … | 技能树面板 |
| [TalentPanel.js](file:///D:/yijian18-engine/src/ui/TalentPanel.js) | 689 | TalentPanel<UIElement> | updateTalentTree, setCharacter, show, hide, toggle, handleClick, handleMouseMove, getNodeAtPosition … | 天赋面板UI组件 - 显示天赋树界面，支持天赋学习和重置 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(9)、「效果与状态」(8)、「任务、触发、教程与对话」(4)、「UI 框架」(3)、「输入与平台适配」(2)、「军团与大地图战争」(1)
- 下游：「场景运行时」(10)、「战斗与技能」(6)、「三国张角剧情场景流程」(5)、「角色、NPC 与实体生命周期」(3)、「UI 框架」(3)、「引擎内核与注册表」(2)、「军团与大地图战争」(1)、「装备与强化」(1)、「建设与城镇治理」(1)

### 事件字面量（启发式提取）

- 发布：`classSelected`
- 监听：无

### 内容数据
- 工程字段：progression（object{12}）
- 内容库 `talents`（0 条）：空
- 内容库 `classes`（0 条）：空
<!-- AUTO-INVENTORY:END -->
