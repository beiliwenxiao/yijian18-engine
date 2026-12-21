# 效果与状态（effects）

> 层：引擎平台层｜状态效果的叠加与过期、成长效果来源的统一结算、元素相克、兵种克制与阵型加成、区域效果的解析

## 1. 领域定义

本上下文收录五组互相独立的「效果与修正」能力。它们的共同点是不改动角色的基础数据，而是在结算或触发时叠加修正。各组有自己的数据结构和调用方，没有统一的运行时容器。

**负责**

- 状态效果（Buff/Debuff）：带时长的实体状态，负责叠加、周期触发、过期与解除，见 [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js) 和 [StatusEffectSystem.js](file:///d:/yijian18-engine/src/systems/StatusEffectSystem.js)。
- 燃烧状态：持续掉血的简易减益，适用于运输车、箭塔、栅栏等可燃物；点燃方负责筛选可燃物，本模块只管状态与扣血，见 [BurningStatus.js](file:///d:/yijian18-engine/src/systems/BurningStatus.js)。
- 统一效果协议与结算器：把职业、技能树、天赋、装备等来源的效果规范化为标准效果，按固定顺序结算数值，并查询技能解锁、建造解锁、规则覆盖等标记，位于 `src/systems/effects/`。
- 元素：元素种类、升级与合成关系、相克矩阵、元素伤害，见 [ElementSystem.js](file:///d:/yijian18-engine/src/systems/ElementSystem.js)。
- 战斗修正：三层修正管线（CombatModifierPipeline）、兵种克制与阵型加成（UnitCombatModifiers）、工事战争效果聚合（WarEffectAggregator）。
- 区域效果：多边形区域的进入、停留、离开时序与地势战斗修正查询（ZoneEffectSystem），以及只做表现的粒子区域 [EffectZoneRenderer.js](file:///d:/yijian18-engine/src/rendering/EffectZoneRenderer.js)。
- 显示：元素信息面板 ElementInfoPanel 与状态效果图标栏 StatusEffectBar。

**不负责**

- 伤害公式与结算顺序。CombatSystem 把元素伤害、兵种克制与阵型乘数当作计算器，接进自己的结算流程；公式本身归「战斗与技能」，旧版的兵种克制表（UnitSystem）归「军团与大地图战争」。
- 技能施放、技能范围效果和会战编排，归「战斗与技能」。本上下文的区域效果只指场景中的 buffZone 多边形。
- 效果来源的定义。技能树节点、天赋、职业、装备、工事的内容由「角色成长」「装备与强化」「建设与城镇治理」等上下文定义，本上下文只负责结算。
- 修正数据的来源。兵种定义 `unitTypes`、阵法定义、英雄光环，以及 buffZone 的收集与投影，都不在本上下文。

**接线情况**

以下结论按当前代码的调用关系核对。

- 已接入运行时：ElementSystem（CombatSystem 创建，并在伤害结算中调用）；UnitCombatModifiers（CombatSystem 结算末段乘算，军团系统读取阵型表）；WarEffectAggregator（S10ConstructionFlow 调用）；ZoneEffectSystem（装配器创建，帧管线每帧更新）；EffectResolver（角色成长各系统与装配器使用）；EffectZoneRenderer（区块加载后由地形绑定装配）；燃烧状态（场景生命周期每帧调用 `tickBurnings` 推进）。
- 产品代码中没有调用方：修正管线的 `resolveCombatModifier`、区域系统的 `resolveTerrainCombat`、结算器的 `getGrantedStatuses`，前两者只有单元测试在用。
- 没有实例化点：StatusEffectSystem、ElementInfoPanel、StatusEffectBar。`addStatusEffect` 和各 `applyXxx` 方法没有调用方，所以状态效果目前不会在游戏中出现。CombatSystem 与 MovementSystem 会通过可选参数 `statusEffectSystem` 读取修正后的属性，但装配器没有传入这个参数。

**上游与下游**

- 上游：「引擎内核与注册表」（Logger、RNG）、「ECS 内核」（组件基类）、「UI 框架」（界面元素基类）、「世界、地形与移动」（SceneObjectProjector）、「战斗与技能」（TerrainCombatResolver）、「渲染」（特效区域发射粒子所用的粒子系统）。
- 下游：「角色成长」是结算器的主要使用方；其余为「战斗与技能」「军团与大地图战争」「三国张角剧情场景流程」和「场景运行时」。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 状态效果（StatusEffect） | 挂在实体上、带剩余时间的增益或减益实例。同一类型在一个实体上只保留一个实例 | [StatusEffect 类](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L90-L157) | 运行时对象 |
| 状态效果类型（StatusEffectType） | 内置六种：中毒、恢复、加速、护盾、虚弱、狂暴。各自的数值与颜色写在 `StatusEffectData` | [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L24-L85) | 代码常量 |
| 状态效果组件 | 组件类型 `statusEffect`。保存「类型到实例」的表 `effects` 和修正缓存 `modifiers` | [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L163-L179) | 运行时对象 |
| 效果来源（EffectSource） | 可以整体添加或移除的一组效果，用 `id` 和来源种类 `kind` 标识。来源种类有九种：`class`、`skill`、`talent`、`unitTalent`、`passiveBoard`、`equipment`、`status`、`proficiency`、`other` | [EffectSource.js](file:///d:/yijian18-engine/src/systems/effects/EffectSource.js#L23-L62) | 运行时对象，定义来自各成长系统 |
| 标准效果（Effect） | 统一结构 `{type, target, operation, value, sourceId, sourceKind, condition, duration, stackGroup, priority}`。共十种类型，六种数值型参与结算，四种标记型只供查询。操作有 `add`、`addPercent`、`multiply`、`override`、`clampMin`、`clampMax` | [EffectTypes.js](file:///d:/yijian18-engine/src/systems/effects/EffectTypes.js#L21-L63)、[normalizeEffect](file:///d:/yijian18-engine/src/systems/effects/EffectTypes.js#L128-L152) | 同上 |
| 修饰栈（ModifierStack） | 作用于同一个目标数值的全部数值型效果，以及它们的结算 | [ModifierStack.js](file:///d:/yijian18-engine/src/systems/effects/ModifierStack.js#L29-L140) | 运行时对象 |
| 效果结算器（EffectResolver） | 按实体登记效果来源，结算数值，查询标记，并提供来源明细 `explain` | [EffectResolver.js](file:///d:/yijian18-engine/src/systems/effects/EffectResolver.js#L30-L46) | 运行时对象 |
| 旧字段映射（LEGACY_FIELD_MAP） | 旧系统的自由键值（如 `attackBonus`）到标准效果的对照表 | [EffectTypes.js](file:///d:/yijian18-engine/src/systems/effects/EffectTypes.js#L91-L120) | 代码常量 |
| 元素（ElementTypes） | 十三种元素：火、爆、水、冰、风、电、暴风、雷电、雷暴、土、滚石、木、落木。火、水、风、电、土、木六种是基础元素，可以各自升级一次；雷暴由暴风与雷电合成 | [ElementSystem.js](file:///d:/yijian18-engine/src/systems/ElementSystem.js#L23-L86) | 代码常量 |
| 元素相克矩阵 | 13×13 的倍率表。克制为 1.5，反向为 0.75，其余为 1。相克关系是火克木、木克土、土克水、水克火，风、电一系克木；升级和合成得到的元素沿用所属基础元素的克制对象 | [ElementCounterTable](file:///d:/yijian18-engine/src/systems/ElementSystem.js#L91-L166) | 代码常量 |
| 元素属性 | 角色属性组件上的主元素 `mainElement`（默认是火）、按元素索引的 `elementAttack` 与 `elementDefense` | [StatsComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js#L72-L74) | 实体属性 |
| 兵种克制（UnitCombatModifiers） | 按兵种类别查表得到的攻方伤害倍率。骑兵对枪兵为 0.8，对骑兵为 1，对其余兵种为 1.25；枪兵对骑兵为 1.3；其它组合为 1 | [UnitCombatModifiers.js](file:///d:/yijian18-engine/src/systems/UnitCombatModifiers.js#L26-L95) | 代码常量 |
| 阵型加成 | 八种阵型（方阵、横阵、锋矢、鹤翼、鱼鳞、圆阵、雁行、三路纵队）各自的攻击与防御乘数，阵型之间没有克制 | [UnitCombatModifiers.js](file:///d:/yijian18-engine/src/systems/UnitCombatModifiers.js#L44-L77) | 代码常量 |
| 战斗修正管线（CombatModifierPipeline） | 把三层修正合成两个乘数。攻方乘数是克制、阵法攻击、地形攻击、光环攻击四项相乘；守方乘数是受击倍率、阵法防御、地形防御、光环防御四项相乘 | [CombatModifierPipeline.js](file:///d:/yijian18-engine/src/systems/CombatModifierPipeline.js#L99-L150) | 钳制参数可由工程根键 `combatModifiers` 覆盖 |
| 战争效果（warEffects） | 工事定义上的五项战争数值：士气加成、饥饿消耗、敌军推进速度、友军伤亡、友军防御 | [WarEffectAggregator.js](file:///d:/yijian18-engine/src/systems/WarEffectAggregator.js#L26-L62) | 营建定义的 `warEffects` |
| 区域效果（buffZone） | 场景中的多边形区域，实体进入、停留、离开时修改它的属性。效果类型有即时、周期、延迟三种，离开时可以立即撤回、倒计时后撤回或永久保留 | [ZoneEffectSystem.js](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L11-L25) | 场景 JSON 中 `buffZone` 对象的 `effect` |
| 地势战斗（terrainCombat） | 区域效果的一个类别。不逐帧生效，按位置查询出攻击、防御、射程、移动速度四项修正 | [resolveTerrainCombat](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L53-L61) | `effect.kind` 为 `terrainCombat` |
| 特效区域（effectZone） | 只产生粒子、不影响玩法的多边形区域 | [EffectZoneRenderer.js](file:///d:/yijian18-engine/src/rendering/EffectZoneRenderer.js#L110-L167) | 场景 JSON 中的 `effectZone` 对象 |
| 燃烧（Burning） | 实体上的持续掉血状态，存在实体字段 `_burning`：截止时间、每秒伤害、来源、开始时间。默认每秒 6 点、持续 6 秒 | [ignite](file:///d:/yijian18-engine/src/systems/BurningStatus.js#L24-L38) | 运行时对象，不入档 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 实体的状态效果 | StatusEffectComponent | 每种类型至多一个实例：新效果的持续时间更长或强度更高时整体替换，否则只把剩余时间刷新为两者中较大的值，两种情况都不新增实例；过期实例先移出，再重算修正缓存 | [addEffect](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L189-L215)、[update](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L289-L324) |
| 状态效果实例 | StatusEffect | 剩余时间从等于持续时间开始只减不增；每满一秒结算一次，首次更新时立即结算 | [StatusEffect 类](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L97-L156) |
| 实体的效果来源 | EffectResolver（以实体 id 为键） | 同一实体内来源 id 唯一，后添加的覆盖先添加的；来源增删必须使该实体的结算缓存失效；存在条件效果的实体不缓存结算结果 | [addSource](file:///d:/yijian18-engine/src/systems/effects/EffectResolver.js#L56-L65)、[getValue](file:///d:/yijian18-engine/src/systems/effects/EffectResolver.js#L230-L254) |
| 单个目标数值的修饰栈 | ModifierStack | 结算顺序固定；同一 `stackGroup` 且同一操作只保留绝对值最大的一条；`override` 取优先级最高者，同优先级取后加入者 | [ModifierStack.js](file:///d:/yijian18-engine/src/systems/effects/ModifierStack.js#L58-L140) |
| 元素相克表 | ElementCounterTable | 矩阵为 13×13；甲克乙时 `[甲][乙]` 为 1.5 且 `[乙][甲]` 为 0.75；下标越界返回 1 | [ElementSystem.js](file:///d:/yijian18-engine/src/systems/ElementSystem.js#L120-L166) |
| 区域效果状态 | ZoneEffectSystem 的 `_active` 与 `_leaving` | 地势战斗区域不进入逐帧状态机；即时效果离开时按原值反向撤回，周期与延迟效果的结果不撤回；离开倒计时期间重新进入会恢复原来的状态 | [update](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L81-L158)、[_onLeave](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L199-L225) |
| 燃烧状态 | BurningStatus 的模块级函数 | 点燃幂等：已燃烧的实体取「剩余截止时间的较大值」与「新旧每秒伤害的较大值」，不叠加成多份；到时自然熄灭，死亡实体立即清除状态；扣血双路径——有 `stats` 组件的直接扣血并在归零时回调 `onEntityDestroyed`（死亡与货损结算归调用方），只有 `building` 组件的走 `BuildingComponent.takeDamage`，摧毁语义沿用既有的 destroyed 标记 | [ignite](file:///d:/yijian18-engine/src/systems/BurningStatus.js#L24-L38)、[tickBurnings](file:///d:/yijian18-engine/src/systems/BurningStatus.js#L62-L89) |
| 特效区域集合 | EffectZoneRenderer | 每个区域一个发射累积器，按 `particleRate`（默认每秒 12 个）发射；顶点少于三个的区域不加载；未知的特效类型按火焰处理 | [EffectZoneRenderer.js](file:///d:/yijian18-engine/src/rendering/EffectZoneRenderer.js#L128-L192) |

## 4. 领域事件与命令

- 发布的领域事件：无。本上下文的模块不向事件总线发送事件，变化只写日志或调用注入的回调。
- 消费的领域事件：无。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 施加与解除状态效果 | `addStatusEffect`、`removeStatusEffect`、`clearAllStatusEffects`、`clearStatusEffectsByType` | `addStatusEffect(entity, type, duration, intensity, source)` 在实体没有状态效果组件时先挂上组件；另有 `applyPoison`、`applyRegeneration`、`applyHaste`、`applyShield`、`applyWeakness`、`applyRage` 六个快捷方法，见 [StatusEffectSystem.js](file:///d:/yijian18-engine/src/systems/StatusEffectSystem.js#L79-L97) |
| 登记效果来源 | `addSource`、`addSources`、`removeSource`、`removeSourcesByKind`、`clearEntity` | 以实体 id 为键；添加和移除都会让缓存失效 |
| 结算数值 | `getValue`、`getAttribute`、`resolveAll`、`getModifiers`、`explain` | `getValue(entityId, target, baseValue, context)`；`explain` 返回每个来源的贡献和未满足条件的来源 |
| 查询标记 | `getUnlockedSkills`、`getUnlockedConstructions`、`getGrantedStatuses`、`hasRuleOverride`、`getRuleValue` | 对应四种标记型效果 |
| 元素 | `calculateElementDamage`、`getElementCounterInfo`、`getCounterMultiplier`、`upgradeElement`、`synthesizeElements` | `calculateElementDamage(attacker, defender, skillElementType, baseDamage)`：基础伤害加上技能元素的攻击与防御之差（下限 1），再乘以技能元素对守方主元素的相克倍率，结果下限为 1 |
| 兵种与阵型 | `resolveCounterMultiplier(attackerClass, targetClass)`、`resolveFormationCombat(formationKey)` | 纯函数；可以用第三个参数传入另一张表 |
| 战斗修正管线 | `resolveCombatModifier(input)`、`applyLevelDecay` | 输出 `attackMultiplier`、`defenseMultiplier`、是否触发钳制 `clamped` 和分层明细 `breakdown` |
| 战争效果 | `aggregateWarEffects(entries)` | 入参每一项为 `{warEffects, alive}` |
| 区域效果 | `setZones`、`setCallbacks`、`update`、`resolveTerrainCombat`、`dispose`、`serialize` | `setCallbacks` 接收 `onEnterZone`、`onLeaveZone`、`onEffectApply` 三个回调，见 [ZoneEffectSystem.js](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L70-L74) |
| 特效区域 | `loadFromSceneData`、`update`、`clear` | 运行时由地形绑定直接写入区域列表，`loadFromSceneData` 当前没有调用方 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 战斗与技能 | 上游 / 下游 | 上游：ZoneEffectSystem 用 TerrainCombatResolver 解析地势战斗修正。下游：CombatSystem 创建 ElementSystem 并在结算中调用 `calculateElementDamage`，结算末段把兵种克制与阵型加成相乘，见 [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L1490-L1506)。CombatSystem 和 MovementSystem 还预留了可选的状态效果系统参数，目前没有传入 |
| 角色成长 | 下游 | ClassSystem、SkillTreeSystem、TalentSystem、ProgressionGraphSystem、LegacyProgressionAdapter、LegacyTreeConverter 引入效果协议与结算器，把职业、技能树、天赋等登记为效果来源。效果怎么定义归角色成长，效果怎么叠加归本上下文 |
| 军团与大地图战争 | 下游 | ArmyCommandSystem 和 CompanionSquadSystem 引入阵型表；ArmyCommandSystem 的 `getCombatProfile` 向战斗提供兵种与当前阵型，见 [ArmyCommandSystem.js](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L578-L582) |
| 三国张角剧情场景流程 | 下游 | S10ConstructionFlow 用 `aggregateWarEffects` 聚合工事效果，见 [S10ConstructionFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S10ConstructionFlow.js#L538-L545)；BaseGameSceneSetup 注入区域效果的提示与飘字回调，见 [BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L1395-L1424) |
| 场景运行时 | 宿主 | SceneGameplaySystemAssembler 创建 ZoneEffectSystem，把结算器注入采集、交易与物品生命周期系统，并为 CombatSystem 注入兵种画像提供器，见 [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L724-L725)；SceneFramePipeline 每帧更新区域效果，见 [SceneFramePipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneFramePipeline.js#L496-L503) |
| 世界、地形与移动 | 上游 / 下游 | 上游：EffectZoneRenderer 用 SceneObjectProjector 把区域顶点投影到世界坐标。下游：SceneTerrainBinding 把收集到的 buffZone 交给 `setZones`，见 [SceneTerrainBinding.js](file:///d:/yijian18-engine/src/core/scene/SceneTerrainBinding.js#L77-L92) |
| 引擎内核与注册表 | 共享内核 | 规范模型 UNIT_TYPE_SCHEMA 的 `dealMultiplier` 与 `damageTakenFrom`、FORMATION_SCHEMA 的 `modifiers` 是修正管线克制层与阵法层的输入契约，见 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L98-L114)。引擎内核另外提供 Logger 与 RNG |
| ECS 内核、UI 框架、渲染 | 上游 | 分别提供组件基类 Component、界面元素基类 UIElement，以及接收特效区域粒子的 ParticleSystem |
| 场景编辑器 | 创作 | 场景编辑器创作 buffZone 与 effectZone 两类场景对象，见第 6 节「创作文档」 |

## 6. 数据契约

- 定义：本上下文没有自己的规范模型，也没有专属的工程顶层键。相关的定义字段分属其它上下文。
  - 兵种克制数据：`library.unitTypes[]` 每项的 `dealMultiplier`（攻方视角，键为守方兵种 id）和 `damageTakenFrom`（守方视角），规范模型是 UNIT_TYPE_SCHEMA，见 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L98-L114)，示例数据见 [library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L4197-L4203)。
  - 阵法定义：`library.formations[]` 的 `modifiers`，规范模型是 FORMATION_SCHEMA，见 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js#L137-L160)。
  - 工事战争效果：营建定义的 `warEffects`，字段有 `moraleBonus`、`hungerDrainMultiplier`、`enemyAdvanceSpeedMultiplier`、`friendlyCasualtyMultiplier`、`friendlyDefenseMultiplier`、`destroyedDefenseMultiplier`，示例见 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L343-L346)。规范模型中没有这些字段。
  - 区域效果：场景 JSON 中 `type` 为 `buffZone` 的对象。时序效果的 `effect` 字段有 `effectType`、`stat`、`value`、`interval`、`delay`、`onLeave`、`leaveDuration`、`target`，示例见 [S04.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/scenes/S04.json#L257-L289)；地势战斗的 `effect` 字段有 `kind`、`tags`、`side`、`unitTypeFilter`、`modifiers`，其中 `modifiers` 的四个键是 `attackMultiplier`、`defenseMultiplier`、`archerRangeMultiplier`、`moveSpeedMultiplier`。
  - 特效区域：场景 JSON 中 `type` 为 `effectZone` 的对象，字段有 `effectType`、`points`、`particleRate`、`particleLife`、`particleSize`、`particleSpeed`、`particleColor`、`particleAlpha`、`depthSort`、`sortY`，示例见 [S04.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/scenes/S04.json#L143-L179)。
  - 只能改代码的定义：状态效果的六种类型与数值、元素种类与相克关系、兵种类别克制表、八种阵型加成都是代码常量。修正管线的钳制与等级压制参数默认在 [CombatModifierPipeline.js](file:///d:/yijian18-engine/src/systems/CombatModifierPipeline.js#L29-L46)，可以由工程根键 `combatModifiers` 覆盖，示例工程目前没有这个键。
- 运行时状态：
  - 状态效果组件：`effects`（类型到实例），每个实例有 `type`、`duration`、`remainingTime`、`intensity`、`source`、`id`；`modifiers` 有 `attackMultiplier`、`defenseBonus`、`speedMultiplier`。组件没有序列化方法。
  - 效果结算器：`sources`（实体 id 到来源 id 到效果来源）和结算缓存 `_cache`。`serializeEntity` 只输出每个来源的 `id`、`kind`、`priority`，效果内容要由配置重新提供，见 [EffectResolver.js](file:///d:/yijian18-engine/src/systems/effects/EffectResolver.js#L425-L431)。
  - 区域效果：`_active` 与 `_leaving` 两张表。`serialize` 输出 `{active, leaving}`，没有对应的读回方法。
  - 元素属性保存在角色的属性组件上。区域效果直接改写属性组件的 `hp`、`mp`、`attack`、`defense`、`speed`，不经过命令与事务，也不产生事件，见 [ZoneEffectSystem.js](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L238-L250)。
- 创作文档：
  - 区域效果：场景编辑器资产面板的「Buff区域」「Buff四边形」「Buff椭圆形」放置 buffZone，默认带一个周期效果，见 [SceneEditorAssets.js](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L1338-L1408)。属性面板编辑效果类别、效果类型、目标属性、数值、周期、延迟、离开行为、离开倒计时、作用目标；地势战斗另外编辑作用方、兵种过滤和四项倍率，见 [SceneEditorUI.js](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L1991-L2063)。
  - 特效区域：资产面板的「特效区域」放置，属性面板编辑特效类型与粒子参数，见 [SceneEditorUI.js](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L2069-L2096)。
  - 状态效果、元素、兵种类别克制表、阵型加成表没有编辑入口。

## 7. 扩展点

新增一种状态效果：

1. 在 `StatusEffectType` 中增加类型编号，并在 `StatusEffectData` 中增加同名条目，写上 `name`、`icon`、`color` 和数值字段，见 [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L24-L85)。现有的数值字段是 `hpPerSecond`、`speedMultiplier`、`defenseBonus`、`attackMultiplier`。
2. 使用已有数值字段时，修正缓存会自动把它算进去。新增数值字段要同时修改 `modifiers` 的初值、`recalculateModifiers` 和对应的 `getModifiedXxx` 方法，见 [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L362-L413)。
3. 把新类型归入增益或减益。`clearEffectsByType`、`getBuffCount`、`getDebuffCount` 各有一份写死的类型清单，要同步修改，见 [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L271-L282)。
4. 图标栏按类型编号画图形，新类型默认显示为圆形；需要专属图形时在 `renderEffectShape` 中增加分支，见 [StatusEffectBar.js](file:///d:/yijian18-engine/src/ui/StatusEffectBar.js#L237-L268)。
5. 这一组数据没有规范模型，也没有注册表和校验入口。

新增一种修正来源：

1. 在 `EffectSourceKind` 中增加来源种类，见 [EffectSource.js](file:///d:/yijian18-engine/src/systems/effects/EffectSource.js#L23-L33)。
2. 来源方用 `new EffectSource({ id, kind, effects, priority })` 或 `EffectSource.fromLegacy(id, kind, legacyEffects)` 构造来源，再调用 `resolver.addSource(entityId, source)`。
3. 沿用旧键值写法时，要在 `LEGACY_FIELD_MAP` 中登记键名。没有登记的键不进入结算，只保留在 `unmappedLegacy` 中，可以用 `getRawLegacy` 查看，见 [EffectTypes.js](file:///d:/yijian18-engine/src/systems/effects/EffectTypes.js#L179-L206)。
4. 需要新的效果类型时，在 `EffectType` 中增加键，并把它加入数值型集合 `NUMERIC_TYPES` 或标记型集合 `FLAG_TYPES` 之一，见 [EffectTypes.js](file:///d:/yijian18-engine/src/systems/effects/EffectTypes.js#L48-L63)。数值型自动进入修饰栈；标记型要在 EffectResolver 中增加查询方法。
5. 带条件的效果需要在构造 EffectResolver 时注入 `conditionEvaluator`。没有注入时，带条件的效果一律不生效，见 [EffectResolver.js](file:///d:/yijian18-engine/src/systems/effects/EffectResolver.js#L207-L220)。

新增一对元素克制关系：

1. 在 `ElementCounters` 中给攻击元素加一行，或在已有的行里追加被克的元素。相克矩阵在构造时自动生成，克制倍率 1.5 和反向倍率 0.75 是 `initializeCounterMatrix` 中的局部常量，见 [ElementSystem.js](file:///d:/yijian18-engine/src/systems/ElementSystem.js#L91-L150)。
2. 如果要新增元素本身，还要在 `ElementTypes` 和 `ElementNames` 中登记，按需补充 `ElementUpgrades` 或 `ElementSynthesis`，并把矩阵维度中的 13 和取值时边界判断中的 13 改为新的元素总数，见 [ElementSystem.js](file:///d:/yijian18-engine/src/systems/ElementSystem.js#L122-L126) 和 [ElementSystem.js](file:///d:/yijian18-engine/src/systems/ElementSystem.js#L158-L165)。

新增兵种克制、阵型或区域效果：

- 兵种克制：修改 `DEFAULT_UNIT_COUNTER_TABLE`，每行以攻方兵种为键，`default` 是该行的兜底倍率；也可以在构造 CombatSystem 时用参数 `unitCounterTable` 传入另一张表，见 [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L77)。兵种类别来自敌人定义的 `unitClass`，由 EntityFactory 写到实体的 `unitClass` 字段，见 [EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L335)。
- 阵型：在 `ARMY_FORMATIONS` 中增加档位，并在 `DEFAULT_FORMATION_COMBAT` 中给出攻击与防御乘数，见 [UnitCombatModifiers.js](file:///d:/yijian18-engine/src/systems/UnitCombatModifiers.js#L44-L77)。阵型的站位形状在 ArmyCommandSystem 中实现，属于「军团与大地图战争」。
- 区域效果：在场景编辑器放置 buffZone 并配置 `effect`。新增效果类型要修改 ZoneEffectSystem 的 `_onEnter`、`_onStay`、`_onLeave`、`_removeEffect`；新增可以修改的属性要修改 `_modStat`，见 [ZoneEffectSystem.js](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L160-L250)。
- 特效类型：在 `EFFECT_PRESETS` 中增加预设，见 [EffectZoneRenderer.js](file:///d:/yijian18-engine/src/rendering/EffectZoneRenderer.js#L44-L108)，并在编辑器的特效类型下拉框中增加选项，见 [SceneEditorUI.js](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L2075-L2082)。

## 8. 不变式与红线

- 数值结算顺序固定：基线加上全部 `add`，乘以「1 加全部 `addPercent` 之和」，再乘全部 `multiply` 的连乘积，然后应用 `override`，最后钳制。这样可以保证职业固定修正是基线，其余来源在它之上叠加，见 [ModifierStack.js](file:///d:/yijian18-engine/src/systems/effects/ModifierStack.js#L16-L24)。
- 业务系统只读取结算器的结果，不各自解释效果字段，见 [EffectResolver.js](file:///d:/yijian18-engine/src/systems/effects/EffectResolver.js#L16-L23)。
- 来源一旦增删，就必须让该实体的缓存失效。结算结果按「目标与基线」缓存，不做每帧全量重算；存在条件效果时不缓存，见 [EffectResolver.js](file:///d:/yijian18-engine/src/systems/effects/EffectResolver.js#L143-L153)。
- 旧字段中没有登记的键不能丢弃，要保留在 `unmappedLegacy` 中供排查，见 [EffectTypes.js](file:///d:/yijian18-engine/src/systems/effects/EffectTypes.js#L170-L173)。
- 兵种克制只认表内组合，表外一律为 1；阵型之间没有克制，见 [UnitCombatModifiers.js](file:///d:/yijian18-engine/src/systems/UnitCombatModifiers.js#L14-L21)。战斗系统乘上克制与阵型之后，伤害下限为 1，见 [CombatSystem.js](file:///d:/yijian18-engine/src/systems/CombatSystem.js#L1470-L1475)。
- 修正管线的每一层倍率限制在 0.6 到 1.6，攻守两个总倍率限制在 0.4 到 2.2；等级压制在克制层内部把倍率向 1 收缩，不新增乘数层，见 [CombatModifierPipeline.js](file:///d:/yijian18-engine/src/systems/CombatModifierPipeline.js#L14-L46)。
- 战争效果中只有士气加成是求和，其余四项都是连乘；已损毁的工事只保留 `destroyedDefenseMultiplier` 这一项，见 [WarEffectAggregator.js](file:///d:/yijian18-engine/src/systems/WarEffectAggregator.js#L18-L23)。
- 地势战斗区域不参与逐帧状态机，只在查询时求值，见 [ZoneEffectSystem.js](file:///d:/yijian18-engine/src/systems/ZoneEffectSystem.js#L96-L99)。区域效果只处理同时带位置组件和属性组件的实体；场景中没有区域时，每帧更新直接返回。
- 状态效果组件的 `update(deltaTime, entity)` 需要实体参数，而实体的通用组件更新只传入 `deltaTime`，见 [Entity.js](file:///d:/yijian18-engine/src/ecs/Entity.js#L87-L95)。所以它必须由 StatusEffectSystem 逐个实体调用；如果走通用更新路径，`triggerEffect` 会在读取属性组件时出错，见 [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L331-L333)。
- 状态效果的周期按 `performance.now()` 计时，不受帧时间和暂停影响，见 [StatusEffectComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatusEffectComponent.js#L290)。
- 燃烧同样按挂钟计时（`performance.now()`，回退 `Date.now()`），与状态效果的计时约定一致；逐帧扣血的单帧时间差钳制在 0.5 秒内，防止长帧放大伤害，见 [tickBurnings](file:///d:/yijian18-engine/src/systems/BurningStatus.js#L62-L65)。
- 元素相克矩阵的维度写死为 13，下标越界时返回 1，见 [ElementSystem.js](file:///d:/yijian18-engine/src/systems/ElementSystem.js#L122-L126)。
- 特效区域只做表现，不产生任何玩法效果，见 [EffectZoneRenderer.js](file:///d:/yijian18-engine/src/rendering/EffectZoneRenderer.js#L36)。

## 9. 相关规格与规则文档

- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 17 节「指挥条阵型按钮 + 兵种克制/阵型加成」，说明兵种克制的最小版本、阵型加成表和战斗画像的接线。
- [decisions.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/decisions.md)：第 3 节「P4b 兵种克制设计」，含骑兵压制规则、枪兵反骑的特例层、等级修正和数据落点；P3 定稿「阵法无克制」。
- [m0-foundation.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/m0-foundation.md)：第 2 节的 Step 2 为兵种定义补充 `dealMultiplier` 与 `damageTakenFrom`，Step 7 是修正管线的设计（只建模块，不接线），第 4 节是零回归论证。
- [05-formation-terrain.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/05-formation-terrain.md)：第 4 节「加成与克制的三层乘算」，第 5.2 节把战争效果聚合提为引擎通用能力，第 5.3 节用 buffZone 承载地势修正。
- [m5-implementation/tasks.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/m5-implementation/tasks.md)：C 节「5C 地势」记录地势战斗解析、区域效果查询和战争效果聚合的交付。
- [p23-progression-wiring/spec.md](file:///d:/yijian18-engine/.trae/specs/p23-progression-wiring/spec.md)：提到结算器 `onChange` 的注册位置。

<!-- AUTO-INVENTORY:START -->
### 模块清单（16 个，3,906 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [StatusEffectComponent.js](file:///D:/yijian18-engine/src/ecs/components/StatusEffectComponent.js) | 448 | StatusEffect, StatusEffectComponent<Component> | update, shouldTrigger, getRemainingPercent, isExpired, addEffect, removeEffect, hasEffect, getEffect … | 状态效果组件 - 管理实体的状态效果（Buff/Debuff） |
| [EffectZoneRenderer.js](file:///D:/yijian18-engine/src/rendering/EffectZoneRenderer.js) | 261 | EffectZoneRenderer | loadFromSceneData, update, clear, getZoneCount | EffectZoneRenderer - 特效区域粒子渲染器 |
| [BurningStatus.js](file:///D:/yijian18-engine/src/systems/BurningStatus.js) | 92 |  |  | 默认燃烧参数 |
| [CombatModifierPipeline.js](file:///D:/yijian18-engine/src/systems/CombatModifierPipeline.js) | 157 |  |  | 战斗修正管线（M0 交付 |
| [EffectResolver.js](file:///D:/yijian18-engine/src/systems/effects/EffectResolver.js) | 435 | EffectResolver | addSource, addSources, removeSource, removeSourcesByKind, clearEntity, getSources, hasSource, invalidate … | 统一效果结算器（成长系统 S1 基础设施） |
| [EffectSource.js](file:///D:/yijian18-engine/src/systems/effects/EffectSource.js) | 87 | EffectSource | hasEffects, hasConditionalEffects, fromLegacy | 效果来源容器 |
| [EffectTypes.js](file:///D:/yijian18-engine/src/systems/effects/EffectTypes.js) | 220 |  |  | 统一效果协议 |
| [index.js](file:///D:/yijian18-engine/src/systems/effects/index.js) | 32 |  |  | effects/index.js |
| [ModifierStack.js](file:///D:/yijian18-engine/src/systems/effects/ModifierStack.js) | 172 | ModifierStack | add, isEmpty, resolve, explain | 单个目标数值的修饰栈结算 |
| [ElementSystem.js](file:///D:/yijian18-engine/src/systems/ElementSystem.js) | 380 | ElementCounterTable, ElementSystem | initializeCounterMatrix, getCounterMultiplier, getElementName, canUpgradeElement, upgradeElement, canSynthesizeElements, synthesizeElements, calculateElementDamage … | 五行元素系统 - 处理元素相克、升级和伤害计算 |
| [StatusEffectSystem.js](file:///D:/yijian18-engine/src/systems/StatusEffectSystem.js) | 429 | StatusEffectSystem | update, render, addStatusEffect, removeStatusEffect, clearAllStatusEffects, clearStatusEffectsByType, hasStatusEffect, getModifiedStats … | 状态效果系统 - 管理所有实体的状态效果更新和应用 |
| [UnitCombatModifiers.js](file:///D:/yijian18-engine/src/systems/UnitCombatModifiers.js) | 111 |  |  | UnitCombatModifiers - 兵种克制与阵型加成（纯函数，无状态） |
| [WarEffectAggregator.js](file:///D:/yijian18-engine/src/systems/WarEffectAggregator.js) | 65 |  |  | WarEffectAggregator.js —— 工事/建筑战争效果聚合（M5 · 5C） |
| [ZoneEffectSystem.js](file:///D:/yijian18-engine/src/systems/ZoneEffectSystem.js) | 294 | ZoneEffectSystem | setZones, resolveTerrainCombat, setCallbacks, update, dispose, serialize | ZoneEffectSystem - Buff 多边形区域效果系统 |
| [ElementInfoPanel.js](file:///D:/yijian18-engine/src/ui/ElementInfoPanel.js) | 239 | ElementInfoPanel<UIElement> | setPlayerEntity, setTargetEntity, render, renderPlayerElementInfo, renderElementCounterInfo, getElementColor, toggle, show … | 元素信息面板 - 显示角色元素属性和相克关系 |
| [StatusEffectBar.js](file:///D:/yijian18-engine/src/ui/StatusEffectBar.js) | 484 | StatusEffectBar<UIElement> | setEntity, updateSize, update, render, getIconPosition, renderEffectIcon, renderEffectShape, drawSkull … | 状态效果栏组件 - 显示角色身上的状态效果图标 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(5)、「UI 框架」(2)、「ECS 内核」(1)、「世界、地形与移动」(1)、「渲染」(1)、「战斗与技能」(1)
- 下游：「角色成长」(8)、「军团与大地图战争」(4)、「三国张角剧情场景流程」(4)、「战斗与技能」(3)、「场景运行时」(1)、「UI 框架」(1)、「军需、运输与遭遇」(1)
<!-- AUTO-INVENTORY:END -->
