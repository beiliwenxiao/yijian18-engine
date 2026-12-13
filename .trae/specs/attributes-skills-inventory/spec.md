# 属性与技能总览（个人属性 / 武将属性 / 装备属性 / 技能）

> 状态：现状整理（2026-12-12）｜本文回答四类数值「定义在哪、怎么变、谁在消费」，
> 全部结论以代码与数据文件为准，引用行号为当前工作区实况。

## 0. 四类属性的关系一张图

```
战斗属性（HP/MP/攻击/防御/速度）StatsComponent
  = 基础值 base*（创建时写入）
  + 装备加成 bonusStats（EquipmentSystem 差量写入）        ← 装备属性
  + 职业成长差量投影（SanguoProgressionStatsFlow）
  + 属性效果 applyAttributeEffects（仅引擎演示场景用）

八项属性（StatsComponent 平铺字段，默认 10）
  ├─ 个人属性 5 项：力量/敏捷/耐力/智力/精神   ← 主角个性（CharactersConfig）
  └─ 武将属性 3 项：武力/政治/统御             ← 武将数值（heroes[] 单源）

技能（config/skills.json 13 条）
  解锁 = 成长树 skill.unlock 效果 ｜ 附身实体 availableSkillIds 固有
  执行 = AbilitySystem 准入 → CombatSystem.executeSkill → CombatResolver 伤害裁决
```

要点：八项属性**不直接进伤害公式**（攻击/防御只吃装备、成长与属性效果）；
目前有实际玩法消费的只有**统御**（加点进统兵上限）与武将的**统率 command**。

## 1. 个人属性（八项属性）

### 1.1 字段与默认值

落点 [StatsComponent.js](file:///d:/yijian18-engine/src/ecs/components/StatsComponent.js#L79-L100)：

| 组 | 字段 | 中文 | 默认 |
|----|------|------|------|
| 个人属性 | `strength` | 力量 | 10 |
| 个人属性 | `agility` | 敏捷 | 10 |
| 个人属性 | `endurance` | 耐力 | 10 |
| 个人属性 | `intelligence` | 智力 | 10 |
| 个人属性 | `spirit` | 精神 | 10 |
| 武将属性 | `might` | 武力 | 10 |
| 武将属性 | `politics` | 政治 | 10 |
| 武将属性 | `leadership` | 统御 | 10 |

- 2026-11-29 裁定：**所有 NPC 都有默认值 10**，面板不再显示「—」；个别角色经
  `stats.attributes` 对象或 `stats` 直接键覆盖（取值优先级：`attributes[key]` > `stats[key]` > 10）。
- 2026-11-30 裁定：玩家的武将属性**不声明**，走默认 10——武将数值只归内容库
  `heroes[]`（张角等），不与玩家串用。

### 1.2 数据源

| 来源 | 内容 | 落点 |
|------|------|------|
| 角色配置 | 4 个可选主角，各带个人 5 项个性值（如女骑士 力14/敏12/耐13/智10/精10） | [CharactersConfig.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/CharactersConfig.js#L27-L97) |
| 内容库覆盖 | `players[]` 条目的 `baseStats`/`attributes` 经 `applyLibraryDefinition` 覆盖 | [DemoPlayerFactory.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/DemoPlayerFactory.js#L157-L168) |
| 附身实体 | 张角读 `hero.zhangjiao.stats` 单源（见 §2.3） | [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L2411-L2443) |

### 1.3 加点管线（玩家主动加点）

- **每升 1 级得 3 点**，八项属性均可加（[SanguoExperienceFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js#L26-L36)）。
- **账本是唯一事实源**：黑板 `storyState.playerAttributePoints = { available, allocated }`
  入档；`stats` 上的增量按玩家实体幂等应用一次（`_attributePointsApplied` 标记）。
- 入口：[PlayerInfoPanel](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js#L19-L28)
  属性行「+」按钮（`ATTRIBUTE_ROW_KEYS` 八行中文标签）→
  `allocateAttributePoint`（[SanguoExperienceFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js#L105-L124)）→ 记账后立刻补 1 点到 `stats`。
- 读档/进场：`restoreAllocatedAttributes` 把 `allocated` 写回主角 stats（新档账本为空不改）。

### 1.4 消费点（谁在读八项属性）

| 属性 | 现状 |
|------|------|
| 统御 leadership | **有消费**：统兵上限 =（英雄统率 + 统御加点 + 官职值）× 50，封顶 10000（[CompanionSquadSystem.resolveCommandCap](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L55-L66)；同口径读取 [BuildingNpcFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/BuildingNpcFlow.js#L256-L262)） |
| 其余七项 | 仅面板展示（[PlayerInfoPanel](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js#L811-L824)），不进伤害/速度公式 |

### 1.5 战斗属性与其它字段（同组件）

| 字段组 | 内容 |
|--------|------|
| 基础/当前两套 | `baseMaxHp/baseAttack/...` 不受加成影响；`maxHp/hp/attack/defense/speed/...` 是应用加成后的值 |
| 资源 | hp、mp、stamina（体力每帧按 `staminaRegen` 恢复）、gold |
| 成长 | `level`、`exp`（升级经验 = 等级×100，升级回满血蓝体力） |
| 元素 | `mainElement`、`elementAttack`/`elementDefense`（按元素类型键值对） |
| 兵种 | `unitType`（默认刀盾步兵） |
| 效果缓存 | `attributeEffects`（`applyAttributeEffects` 只被引擎演示场景 GameScene 调用） |

## 2. 武将属性

### 2.1 定义单源：内容库 `heroes[]`

[library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L4770-L5123)
共 **19 条**（schemaVersion 2）：张角、廖化、裴元绍、黄巾小信众、波才、张曼成、秦颉、
张梁、张宝、傅燮、孙夏、4 条汉军都尉（s03/s04/s07/s11/s12/s13）、黄巾队长、`hero.player`（你）。

| 字段 | 含义 |
|------|------|
| `id/name` | `hero.*`、姓名 |
| `unitId` | 兵种（unit.spear/unit.shield/unit.melee） |
| `classId` | commander / warrior / growth |
| `factionId` | yellow_turban / han / player |
| `level`、`rankId` | 等级与官职（ranks[]：白身 0 → 伍长 5 → 什长 10 → 都伯 15 → 屯长 20 → 军侯 25 …） |
| `stats` | **战斗四维** `maxHp/attack/defense/speed` + **武将三维** `command 统率 / intelligence 智力 / might 武力 / leadership 统御`（缺失键不写，运行时按缺省处理） |
| `tags` | 标记（如 `m0.placeholder`） |

示例（张角）：attack 24 / command 88 / defense 16 / intelligence 78 / leadership 98 /
maxHp 460 / might 66 / speed 64，level 6，rankId `rank.piaoqi`。

注意：武将 stats 的「智力」直接用 `intelligence`（与个人属性同键），没有 `politics`；
多出的 `command`（统率）是武将专用键。

### 2.2 消费点

| 消费 | 语义 | 落点 |
|------|------|------|
| 统兵上限 | （统率 command + 官职 rankValue）× 50，封顶 10000；玩家侧再叠加统御加点（§1.4） | [resolveCommandCap](file:///d:/yijian18-engine/src/systems/CompanionSquadSystem.js#L55-L66)、规则表 [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md#L282) |
| 主将光环 | 武将定义的 `aura {radius, modifiers:{attack,defense}}`：主将下场光环常驻，多光环连乘、乘区钳制 0.1~10 | [HeroAuraResolver.js](file:///d:/yijian18-engine/src/systems/HeroAuraResolver.js#L58-L94) |
| 入场位置 | 部署 `deployment.commanderSlot` > 武将 `deploySlot` > mid（front/mid/rear） | [resolveCommanderSlot](file:///d:/yijian18-engine/src/systems/HeroAuraResolver.js#L43-L49) |
| 附身实体 | 见 §2.3 | S02ArmyRescueFlow |

**接线缺口（现状事实）**：光环已聚合进战场快照，但 CombatModifierPipeline /
TerrainCombatResolver 在产品代码中无调用方——光环尚未进入实时伤害结算，实际乘算只有
兵种克制与阵型两层（详见 [37-combat.md](file:///d:/yijian18-engine/domain-model/37-combat.md) §8）。

### 2.3 附身张角的属性装配

[_ensureZhangjiaoEntity](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L2402-L2447)：

- 战斗面板 BOSS 级硬编码（level 3：maxHp 240 / attack 14 / defense 5 / speed 100）——
  为起事战斗可赢线裁定，**不读** hero.zhangjiao 的四维；
- 武将三维读注册表单源：`might/intelligence/leadership` 取 `hero.zhangjiao.stats`，
  缺失回退裁定值 66/78/98；
- 固有技能三只（见 §4.5）；职业显示名 `classTitle = 大贤良师`；
- 全身装备六件 + 红蓝瓶各 10（`_outfitZhangjiao`），装备加成差量同步进 live stats。

### 2.4 面板与死数据

- PlayerInfoPanel 显示武力/政治/统御三行（[L821-L823](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js#L821-L823)）；
- [HistoricalGeneral.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/entities/HistoricalGeneral.js)
  是独立历史武将实体类，只被自己的测试引用，未接入；
- [GeneralData.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/GeneralData.json)
  （generals 14 / factions 5 / unitTypes 9）无读取代码，死数据——武将真实单源是 `heroes[]`。

## 3. 装备属性

### 3.1 定义

装备就是内容库 `items[]` 中 `type = equipment | tool` 的普通物品条目（顶层 `equipment[]` 数组为空）。
关键字段：

| 字段 | 作用 |
|------|------|
| `subType` | 决定进哪个槽（SLOT_MAP：weapon→主手、shield/ammo→副手、ring→戒指、armor/helmet/boots/pants/accessory/necklace/belt/mount/instrument 同名槽） |
| `stats` | 属性加成（白名单见 §3.2） |
| `rarity/maxStack/imageId` | 品质/堆叠/图标 |
| `weaponKey`/`toolType` | 武器骨架槽识别 / 工具类型（skinningKnife/axe/pickaxe/fishingRod 可进对应生活槽） |
| `skeletonPart` | 视觉块（部件图、宽高、directionOffsets、slots、weaponKey） |
| `durabilityMax/durabilityPerUse/durabilityPerHit/brokenMultiplier` | 耐久配置（不声明则永不扣减，系数恒 1） |
| 工具：`capabilities/durability/maxDurability/repairCosts` | 采集能力与耐久 |

### 3.2 stats 白名单

只有 **7 个键**进入加成，其它键忽略：
`attack`、`defense`、`maxHp`、`maxMp`、`speed`、`elementAttack`、`elementDefense`
（[34-equipment.md](file:///d:/yijian18-engine/domain-model/34-equipment.md) §6）。

### 3.3 槽位与加成管线

- **19 槽**（[EquipmentComponent](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L50-L70)）：
  15 个战斗/外观槽（主手、副手、头盔、胸甲、裤、靴、项链、腰带、饰品×2、戒指×2、器械、坐骑）
  + 4 个生活槽 `skinning/logging/mining/fishing`（只收对应 toolType 的工具）。
- **加成重算**：`recalculateBonusStats` 汇总各槽 `stats` 合计并乘损坏折损；
  **生活槽永远不计入**（防工具白嫖战斗属性，2026-12-07 D2 裁定）。
- **差量写入**：`EquipmentSystem.updateEntityStats` 按当前值 − 旧加成 + 新加成更新属性组件，
  禁止重置基础值再叠加（否则职业/成长/区域加成丢失）。
- **耐久**：出手扣 `durabilityPerUse`、受击扣 `durabilityPerHit`；耐久 0 的装备加成乘
  `brokenMultiplier`（缺省 0.5），不销毁；穿脱与耐久变化当帧生效。
- **修理**：`item.repair` 命令分流装备/工具两个服务，一次修满，只认背包中带实例 ID 的物品。
- **强化**：EnhancementSystem 已写代码（15 级上限、成功/失败/损坏三结果）但**未接入场景**。

### 3.4 UI

PlayerInfoPanel 装备区 3×5 战斗网格 + 生活装备 2×2（[equipSlotPositions](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js#L116-L137)）；
将领独立背包/拖拽互传见 [general-gear-backpack spec](file:///d:/yijian18-engine/.trae/specs/general-gear-backpack/spec.md)。

## 4. 技能

### 4.1 定义与注册

- **定义单源**：[config/skills.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/skills.json)
  共 13 条；内容库 `combatSkills` 类别已注册但 0 条。
- 字段：`id/name/category/targeting/params/costs/tags/vfx/variants/icon`；
  `params` 为基线值，`variants` 为形态替换，均可被 `skill.modify` 效果调整。
- 经 SKILL_SCHEMA 校验后由 GameLoader 注册进 [SkillRegistry](file:///d:/yijian18-engine/src/systems/ability/SkillRegistry.js)（非法条目跳过并汇总错误）。

### 4.2 十三技能清单

| id | 名 | 分类 | 定向 | 备注 |
|----|----|------|------|------|
| cleave | 劈砍 | attack | direction | 形态：旋风斩（周身 AOE）/ 斩杀（单体高伤） |
| arrow_shot | 劲射 | attack | position | 远程；形态：多重射击 / 穿甲射击 |
| talisman_water | 符水 | — | — | 治疗（张角 AI 首选） |
| flame_palm | 火焰掌 | — | — | 张角 AI 次选 |
| inferno_palm | 烈焰掌 | — | — | 张角固有第三只 |
| ice_finger | 寒冰指 | — | — | 张角固有第一只 |
| wolf_bite | 撕咬 | — | — | 敌人（狼）用 |
| wolf_dash_bite | 冲刺撕咬 | — | — | 敌人（狼王）用 |
| gathering_puppet | 采集傀儡 | — | — | 功能技能 |
| jump | 跳跃 | — | — | 跑酷位移 |
| power_jump | 用力跳跃 | — | — | 跑酷位移 |
| flight | 轻功 | — | — | 形态：二段轻功 / 越障轻功 |
| climb | 攀爬 | — | — | 跑酷位移 |

### 4.3 解锁途径（二选一）

1. **成长树产出 `skill.unlock` 效果**——8 张成长图（战士/弓手/军师技能树 ×3、职业天赋树 ×3、
   兵种天赋树、全局天赋盘）节点投入后由 EffectResolver 结算；
2. **实体固有解锁**：`availableSkillIds` 直接注入（附身张角的三只技能）。

参数强化：`skill.<skillId>.<参数名>`（damage/range/cooldown 等 11 项白名单）；
形态替换：`skill.<skillId>.variant` 规则选中 variants 之一。

### 4.4 执行链路

```
SceneSkillActions（按键/轮盘/瞄准）→ AbilitySystem.use
  准入：解锁、冷却、mp/体力消耗、距离、目标、施法互斥
  失败 → 整体回滚消耗与冷却（不产生副作用）
通过 → CombatSystem.executeSkill → CombatResolver 权威伤害裁决（纯函数，RNG 注入）
```

- 技能冷却与施法状态在 CombatComponent（`skillCooldowns`、`isCasting` 互斥）。
- AOE 形状写在 `params.shape/shapeData`，经 SkillArea 归一化；形状可在编辑器画布可视化编辑。
- 伤害公式红线：权威裁决集中在 [CombatResolver](file:///d:/yijian18-engine/src/systems/resolvers/CombatResolver.js#L19-L27)，
  伤害下限 1，虚弱攻击跳过相克封顶；战力展示公式（攻×2+防+血÷10）不得复用为结算。

### 4.5 敌人编排与张角固有技能

- **敌人**：enemy 定义 `ai.attackActions`（`{id, type: basic|skill, skillId, intervalSeconds, ...}`）
  由 AI 系统逐帧驱动 [EnemySkillDirector](file:///d:/yijian18-engine/src/systems/EnemySkillDirector.js)——
  每帧至多触发一个动作、数组顺序即优先级、Boss 普攻/施法带 telegraph 前摇预警。
- **附身张角（AI 控制时）**：`aiProfile.attackActions = [符水 12s → 火焰掌 5s → 普攻 2s]`
  （2026-12-12 裁定）；操控中不触发。
- **张角固有技能**：`_syncZhangjiaoSkills` 把 `ice_finger → flame_palm → inferno_palm`
  三只注入 CombatComponent（[S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L2558-L2594)），
  并打 `_intrinsicSkillLoadout = true` 标记——进度树重投影见到标记直接跳过，
  防止战斗中升级触发 onChange 时把三只技能当「旧职业遗留」剥掉（2026-12-01 修复）。

### 4.6 遗留实现（勿混淆）

| 模块 | 状态 |
|------|------|
| SkillTreeSystem / TalentSystem（硬编码树）| 遗留，经 LegacyProgressionAdapter 转 GraphDefinition，示例游戏不调用其学习/重置 |
| AttributeSystem（五大属性点：力量/敏捷/智力/体质/精神）| 遗留，只作 ClassSystem.calculateFinalStats 内部成员；与八项属性**不是同一组数据** |
| progression 图（现行）| 8 张图走 ProgressionGraphSystem + 成长点账本 + 标准效果协议，面板统一为 ProgressionPanel（T 热键） |

## 5. 边界与缺口速查

| # | 事实 | 影响 |
|---|------|------|
| 1 | `politics（政治）`无任何运行时消费点 | 展示项；后续如要玩法化需先定消费口径 |
| 2 | 八项属性不进伤害公式 | 加点除统御外均为成长值储备；调数值前先确认消费点 |
| 3 | 主将光环未进实时伤害结算 | 会战战场快照含光环，实际乘算只有克制+阵型 |
| 4 | EnhancementSystem 未接入场景 | 强化规则存在但无入口 |
| 5 | GeneralData.json / EquipmentData.json（示例）为死数据 | 武将/装备真实单源是 library.json |
| 6 | 武将 stats 与个人属性键不统一（command vs politics，intelligence 复用） | 做属性面板或导入导出时注意两套键名 |
| 7 | 死亡/读档链 | 玩家 stats 入档 35 字段（BaseGameSceneSetup statsFields）；属性点账本随 storyState 持久化 |

## 6. 相关文档

- [domain-model/30-character.md](file:///d:/yijian18-engine/domain-model/30-character.md)（属性组件、阵营、存档玩家段）
- [domain-model/34-equipment.md](file:///d:/yijian18-engine/domain-model/34-equipment.md)（装备槽、加成、耐久、修理）
- [domain-model/36-progression.md](file:///d:/yijian18-engine/domain-model/36-progression.md)（成长图、属性点账本、遗留系统）
- [domain-model/37-combat.md](file:///d:/yijian18-engine/domain-model/37-combat.md)（技能执行、敌人编排、会战）
- [domain-model/38-war.army.md](file:///d:/yijian18-engine/domain-model/38-war.army.md)（统兵上限、军团账）
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)（统兵公式裁定）
- [general-gear-backpack/spec.md](file:///d:/yijian18-engine/.trae/specs/general-gear-backpack/spec.md)（装备槽/背包布局）
- [14-s02plus-realignment.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/14-s02plus-realignment.md)（每级 3 点、八项可加的裁定来源）
