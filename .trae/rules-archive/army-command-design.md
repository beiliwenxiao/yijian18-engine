<!--
  Copyright (c) 2026 Liu Xiao (beiliwenxiao)

  @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
  @author    刘枭 (beiliwenxiao)
  @email     beiliwenxiao@qq.com
  @date      2026-01-14
  @blog      https://blog.csdn.net/beiliwenxiao
  @repo      https://github.com/beiliwenxiao/yijian18-engine
             https://gitee.com/coderaaa/yijian18-engine
-->

# 军团指挥系统设计（Army Command System）

> 状态：设计稿（待评审） · 2026-09-25
> **2026-11-25 裁定（分队层整体作废）**：军队不分前/后/左/中/右军——Squad 分队层、选择槽循环（`ARMY_SELECTION_SLOTS` / `SQUAD_SELECTION_CYCLE` / Tab 循环 / 编组按钮）、`armies[].squads[]` 定义**全部作废**；军队=整体一队，阵型偏移按整队网格推导。现行规范以 [03-army-squads.md](../specs/military-supply-strategy/03-army-squads.md) v2.4 为准；本文档其余章节（姿态机/搬运/语义化右键/armies 分层）继续有效，分队相关表述按下文标注理解。
> 引出场景：S02 废弃营地剧情重构（张角抉择 + 救援搬运玩法）
> 定位：**通用军团指挥系统**——S02 救援关是首个使用场景，后续战场场景（S03～S13）复用

---

## 1. 背景与目标

S02 现状是"张角召见"过场（interact → 对话 → 接取+传送）。新设计：

1. 主角翻山途中伤饿交加昏倒 → 视角切至张角
2. 黄巾军来报"发现昏倒的人" → 张角二选一：**杀了**（乱世草芥结局）/ **救他**
3. 选"救他"进入**军团指挥玩法**：指挥士兵把晕倒的主角拖回营地 → 主角苏醒 → 衔接原征召线

由此沉淀一套可复用的军团指挥层：保留主角直接操控（ARPG），叠加 RTS 式军团指挥（选择军队、下令移动、行为姿态、工程建造；2026-11-25 起不分分队）。

## 2. 核心概念模型

### 2.1 编制与选择（2026-11-25 裁定：无分队）

```
Army（军队）                 —— 场景级编制，如"张角信众队"（整体一队，无分队层）
 └─ Unit（士兵实体）          —— ECS 实体（复用现有实体管线）
Commander（武将=玩家自己）    —— 不编入军队，ARPG 直接操控
```

- ~~选择视图：武将/全军/前军/后军/左军/中军/右军~~ → **选择只有「军（整军）」一层**——经「军团」入口/点选进入（P6），指令后自动回武将（M5 瞬态选择，见 §11）
- 阵型偏移按**整队网格**推导（`FORMATION_SPACING` 既有算法），定义层不逐兵硬编码
- **武将**不编入军队、不受 AI 命令（§4.1 已裁定）

### 2.2 命令体系（三类）

| 类别 | 命令 | 语义 |
|---|---|---|
| 移动 | 点地下令 | 选中军队向目标点寻路移动（保持整队阵型偏移） |
| **攻击命令**（行为姿态，互斥） | 全速进攻 | 速度上限拉满，向敌推进，接敌即战 |
| | 原地防守 | 驻守当前点，敌进入警戒范围接战 |
| | 缓慢推进 | 保持阵型稳步向前，接敌边战边推 |
| | 稳步撤退 | 向撤退点后撤，边撤边战，保持阵型 |
| | 抢救伤员 | 接近倒地单位执行搬运/救援（S02 核心） |
| | 快速逃命 | 放弃阵型与接战，全速脱离 |
| **特殊命令**（工程/状态） | 鹿角 / 挖坑 / 筑城 / 守城 / 扎营 / 行军（等） | 在目标点生成工程物或改变全军行军状态；清单可扩展 |

### 2.3 S02 搬运玩法（抢救伤员的具体化）

选中 ≥2 名士兵 → 姿态切「抢救伤员」→ 指定晕倒的主角为搬运目标 → 士兵到达后进入**搬运状态**（主角实体被拖动，播放拖拽表现）→ 进入营地触发区 → 主角苏醒过场。

**搬运遇敌规则（已裁定）**：处于搬运状态的士兵遇敌时——
1. 脱离搬运状态，**放下伤员**（伤员留在原地）
2. 自动切入**原地防守**姿态，开始战斗
3. 战斗结束后**不自动恢复搬运**——需玩家重新下达抢救命令（保留指挥决策权）

## 3. 数据模型

- **编制定义**：项目级 `armies`（library 扩展）或场景级定义；~~Squad 仅存 id + 名称 + 归属单位选择器~~（2026-11-25 分队作废）——定义直接列整队 `units[]` 构成
- **士兵实体**：复用现有 ECS 实体管线 + 新组件：
  - `SquadMemberComponent`（armyId、formationIndex；squadId 退化为兼容字段待移除）
  - `CommandStateComponent`（当前 stance、移动目标、搬运目标/状态）
- **存档**：军队/士兵为实体状态，**不入档**（沿用"事实入档、实体重建"惯例）；剧情事实（如"救援完成"）走 state.transaction 入档

## 4. 命令状态机要点

- **命令达成倒计时（已裁定）**：所有命令非瞬时生效——下令后进入执行窗口（一小段倒计时），士兵整队/移动到位后命令才算达成；UI 显示倒计时进度，营造"下令-行军-达成"的指挥节奏
- 姿态互斥，切换即全编组广播；移动下令不改姿态，仅设临时目标点（姿态决定途中行为）
- 接敌判定复用 CombatSystem 阵营判定；警戒范围按姿态参数化（防守 > 推进 > 撤退 > 逃命=0）
- 搬运状态：搬运者速度锁定为慢速、不可接战（或弱反击）；被搬运单位禁用一切输入
- 搬运中断：遇敌即脱离搬运 → 放下伤员 → 切原地防守自动战斗（§2.3），战斗后需玩家重新下令

## 4.1 武将自主权（已裁定）

- **武将完全由玩家控制，不响应任何军团命令**——全军命令只作用于军队整体（无分队），保留 ARPG 操作主权
- 军团指挥层与主角操控层并行不互相接管（切换选择到"武将"时即回到 ARPG 操控）

## 5. 三端输入映射

| 操作 | PC | 手柄 | 安卓 |
|---|---|---|---|
| 框选 | **左键按住不放拖拽**（已裁定） | — | — |
| 点选单位 | 左键单击（场景内） | 武将⇄全军（2026-11-25 裁定：无分队循环） | 点选 |
| ~~选择单位/编组（编组按钮）~~ | **作废**——整军选择经「军团」入口/点选进入（P6） | — | 同 PC |
| 移动下令 | **右键单击**（地面/目标） | —（左摇杆直接控位移） | 点地 |
| 命令选择 | **左键点选**命令面板（HUD 按钮，不与场景点击冲突） | 切换命令键循环 → **A 键确认** | 命令面板点选 |
| 武将自身移动 | WASD（现有） | 左摇杆（现有） | 虚拟摇杆（现有） |

> 左键双职责区分：按下后位移超阈值 = 框选；单击（无位移）= 点选单位。命令面板为 HUD 按钮，左键点击面板不落入场景点击判定。

## 6. 系统集成点

| 系统 | 集成内容 |
|---|---|
| CombatSystem | 士兵阵营标签（友军），敌我判定复用 |
| MovementSystem | 整队跟随（阵型偏移点）、搬运联动（被搬运单位位置由搬运者驱动） |
| 寻路 | 工程物（鹿角/坑）= 动态障碍，寻路网格需支持运行时打洞/恢复 |
| UI | 编组选择条、命令面板（攻击命令页 + 特殊命令页）、框选框渲染、搬运进度提示 |
| 输入 | InputManager 新增编组/命令层（PC 鼠标右键语义在指挥模式下接管；S02 晕倒状态禁用主角交互避免右键冲突） |
| 剧情层 | S02 编排全走任务中心（对话/触发器/quest），军团玩法经 scenario 命令接入 |

## 7. S02 关卡流程编排

1. `sceneEnter` → 旁白对话（翻山、追逃、昏倒；黑屏过渡）
2. 视角切张角 → 黄巾军来报对话（"主公，发现一个昏倒的人"）
3. 张角选项节点：**杀了 / 救他**
4. `dialogueChoice` 分支（沿用 S09 难民分支模式）：
   - `kill` → `ending.command(乱世草芥)`（endings 库新增结局定义）
   - `save` → 生成两名士兵 → 开放指挥玩法 → 任务目标「把伤者拖回营地」→ 到达触发 → 苏醒过场 → 张角征召对话 → 衔接原 acceptSummons 任务线
5. quest/triggers 改造：S02 任务步骤重排；旧 `trg_s02_zhangjiao_summons/accept_summons` 链并入新流程

## 8. 分期实施计划

| 期 | 内容 | 验证标准 |
|---|---|---|
| M1 | 编组数据结构 + 选择 UI + 三端输入 + 点地移动 | 三端可选 7 编组、下令后分队阵型移动到位；手柄循环切换流畅 |
| M2 | 攻击命令姿态机（6 姿态 AI 行为） | 各姿态行为符合 §2.2 语义表；接敌/脱离正确 |
| M3 | 特殊命令与工程建造 | 鹿角/坑落地为动态障碍并影响寻路；建造资源/耗时规则 |
| M4 | S02 整合（剧情 + 搬运 + 结局） | 两条分支全走通：杀→结局达成；救→搬运回营→苏醒→征召线继续；三端均可完成救援 |

## 9. 风险与开放问题（§1/§2/§4/§6 已裁定，见正文）

1. ~~右键双职责~~ → **已裁定**：左键按住拖拽=框选，右键=移动（§5）
2. ~~武将跟随策略~~ → **已裁定**：武将不动，完全由玩家控制，保留 ARPG 自主权（§4.1）
3. **安卓性能**：多单位寻路 + 阵型计算的机型适配（待 M1 实测）
4. ~~搬运中遇敌~~ → **已裁定**：脱离搬运、放下伤员、切原地防守自动战斗，战后需重新下令（§2.3）
5. **工程物与寻路**：动态障碍的网格打洞成本与恢复策略
6. ~~编制来源~~ → **已裁定：placement 声明（出兵点）**，见 §10

## 10. 出兵点归属裁定：placement 声明

**推荐：出兵点作为场景 placement 声明，编制数据挂在引用的军队定义上**——理由：

1. **空间归场景**：出兵点本质是"场景里哪里出现什么单位"，空间属性天然属于放置物；策划在场景编辑器里所见即所得地摆放出兵点
2. **复用现有管线**：`spawnPlacements { selector: { group } }` 生成管线已存在（trg_s01_spawn_initial 在用）——出兵点只是新增一种 placement 类别（如 `army-spawn`，携带 armyId/squadId/数量/朝向），生成时注入 SquadMemberComponent 即可，引擎零新概念
3. **编制归定义库**：Army/Squad 编制（兵种、数量构成）放项目级定义（armies），场景 placement 只引用 id——战斗定义（若未来引入）也只引用 armyId，不携带空间数据
4. **分层清晰**：空间数据=placement（场景编辑器编辑）、编制数据=armies 定义（内容库编辑）、生成时机=触发器（剧情编排）——与"场景代码让位给任务"的既有架构一致

battle 定义携带的方案被否原因：空间与编制分离导致策划要跨文件对照编辑、S02 这类非战斗救援场景也被迫造 battle 配置、且无法所见即所得

## 11. M5 简化改造：预设+偶尔覆盖（2026-09-25 裁定）

核心思路一句话：把"实时微操"变成"预设+偶尔覆盖"，武将从"可选单位之一"变成"永远手动的唯一主角"。战斗中玩家 90%+ 时间在 ARPG 控制武将，切军团只是偶尔给一下方向。

### 11.1 已裁定

1. **默认行为=跟随武将（escort）**：军队以阵型偏移跟在武将身后，武将移动他们跟随，武将站定自动结阵接战；全程无视军队也能打。所有指令都是对跟随态的临时覆盖
2. **右键语义化（意图指令）**：选中军后右键点目标即下达语义——
   | 右键点 | 军队行为 | 等价姿态 |
   |---|---|---|
   | 敌人 | 冲向该敌接战 | 全速进攻 |
   | 空地 | 移动到该点并驻守 | 原地防守 |
   | 武将附近 | 向武将靠拢回归跟随 | escort 集结 |
   姿态按钮降级为可选高级操作；**PC 姿态快捷键 2026-10-22 用户裁定不做**——维持
   「语义化右键 + HUD 面板点选」两条路径（QWER 原案作废：Q=格挡 / R=闪避 / F=亲卫队 / W=移动 / E=交互；
   2026-11-21 亲卫队面板 PC 热键定为 F，面板无队员时也可打开查看空态名册）
3. **指令后自动回武将**：选中军发完指令（右键意图/姿态）自动清除选择回到武将控制——选择是瞬态的，不存在"滞留在指挥模式"
4. ~~**Tab 循环选择**：全军→前军→左军→中军→右军→后军→全军~~（**2026-11-25 作废**：无分队即无循环）——选择收敛为「武将 ⇄ 军」一层，指令后自动回武将
5. **姿态收敛（终态）**：玩家可见 4 姿态（全速进攻/原地防守/缓慢推进/稳步撤退）；快速逃命→全军紧急按钮（长 CD，后做）；抢救伤员→剧情专用（S02 已实现）
6. **分期**：M5-1 核心手感（1-4）→ M5-2 选中军边缘高亮（**快捷键部分 2026-10-22 裁定不做**）→ M5-3 战前 per 军默认姿态（已接线 armies.defaultStance）+ 手柄按住 LB 指挥（已实施）+ 安卓底部图标栏（**2026-10-22 裁定不做**：安卓经 hb-army 打开 ArmyCommandHUD 面板点选，与 PC 一致，不另设快捷图标层）

### 11.2 与现有实现的关系

- 选择槽/姿态机/命令倒计时/阵型偏移计算全部复用；改动集中在输入层与默认行为
- **rescue（S02 搬运）与建造作业（任务驱动）不受影响**：rescue 姿态单位不接受意图指令（搬运任务优先）
- 命令倒计时保留——它就是"指令有执行过程、非瞬时生效"的表现
- HUD Row2 姿态按钮 M5-1 保留（含 rescue/flee），语义化右键作为主路径叠加；M5-3 再收敛可见项。

## 12. armies 定义库数据结构（2026-10-20 设计并实施；**2026-11-25 分队摊平裁定**，schema/数据迁移另批实施）

### 12.1 归属与分层

`library.json` 顶层注册键 `armies: []`（已实施：Registry STANDARD_REGISTRY_KINDS + GameLoader kind 映射 `army: 'armies'` + validatePlacementReferences 支持 soldier/army）。

分层职责（落实 §10 裁定，数量构成**单一来源归 armies**，placement 不重复携带避免双源漂移）：

| 数据 | 归属 | 说明 |
|------|------|------|
| 兵种构成 / 总数量 | armies 定义 | units[].ref + count（整队摊平，无分队） |
| 出兵点坐标 / 朝向 | placement（kind:'army'） | 空间属性所见即所得 |
| 生成时机 | 触发器 spawnPlacements / spawnWhen 门控 | 与现有出兵管线一致 |
| 运行时阵型偏移 | ArmyCommandSystem 自有算法 | 按整队网格推导（分队维度作废），定义层不逐兵硬编码 |

### 12.2 Schema

```jsonc
{
  "id": "army.s02.column",
  "name": "张角信众队",
  "commander": { "type": "player" },          // 可选；player=玩家自身，未来 NPC 武将时扩展
  "defaultStance": "escort",                  // 整军战前默认姿态（开战沿检测应用；缺省 escort）
  "units": [                                   // 整队编制，无分队层（2026-11-25 裁定）
    { "ref": "enemy.s02_yellow_turban_soldier", "count": 16 },
    { "ref": "enemy.yt_archer", "count": 4,
      "overrides": { "stats": { "speed": 65 } } }   // 复用 placement overrides 同款合并
  ]
}
```

字段约定：

- ~~squads[]（qian/zuo/zhong/you/hou 分队 + 选择槽对齐）~~ **作废（2026-11-25）**——编制摊平为整队 `units[]`；`SquadMemberComponent.squadId` 退化为运行时兼容字段（迁移完成后移除）。
- `units[].ref` 必须是 enemies 注册表 id——EntityFactory 整链免费继承（stats/ai 画像/imageId/lootTable/experience），生成时追加 `SquadMemberComponent {armyId, formationIndex}`。
- `count` 为静态数字（编制是定义不是事实，动态规模由触发器分段出兵表达）；count=0 该单位行不出兵。placement 上的 count 对 army kind 无效。
- 初始 CommandStateComponent 默认 assault（2026-11-28 裁定：军团默认战略进攻；此前为组件默认 hold）。
- 个体阵型位置由 ArmyCommandSystem 运行时按整队网格推导（个人跟随点/网格分布），定义层无阵型字段。

### 12.3 生成链路（已实施）

```
placement(kind:'army', ref:'army.s02.guard', faction?, tags?)
  → PlacementSpawner.spawnMatching：_expandArmyPlacement 按 squads×units 展开为 soldier 虚拟 placement
    （虚拟 id `{placementId}-{squadId}-{n}` 稳定派生；首兵出兵点原位、其余黄金角环形散布；
     spawnWhen/faction/group/tags 继承；复用 soldier 生成路径注入 SquadMember/CommandState 组件）
  → SceneArmyCommandFlow._syncUnits 扫描 squadMember 组件注册编组 → ArmyCommandSystem 指挥
```

- counts 统计：army 展开实体计入 `counts.soldier`（已补该键，修复旧 soldier 计数 NaN 缺陷）。
- 幂等：虚拟实例 id 稳定，重入 spawn 走 alreadySpawned。

### 12.4 实施落点（已完成）

1. Registry.js：STANDARD_REGISTRY_KINDS 加 armies。
2. GameLoader.js：validatePlacementReferences registryNames 加 soldier/army。
3. PlacementSpawner.js：REGISTRY_KEYS 加 army；_expandArmyPlacement 展开 + 单条生成抽为 _spawnPlacementInstance。
4. ContentSchemas.js：ARMY_SCHEMA / ARMY_SQUAD_SCHEMA / ARMY_UNIT_SCHEMA。
5. 首支军队：library.json `army.s02.guard`（qian/hou 各 1 黄巾兵）；S02.json 两条逐兵 placement 合并为一条 army placement（同 group S02-army，触发器 despawn 兼容）。
6. 单测：PlacementSpawner.army.test.js（展开数量/派生 id/组件注入/幂等/count 无效/门控/定义缺失/overrides 合并）。
7. 场景编辑器（已实施）：内容库新增「军队」类别（列表/拖放/新增定义/整库保存全链通用）；army placement 属性面板（阵营下拉 + 编制构成摘要）；画布 army 标记（军字圆标 + 分队锚点示意圈）。

## 13. 军团战略化 + 亲卫优先填充（2026-11-28 裁定，已实施）

> 用户裁定：军团面板从战术姿态（跟随/全速进攻/原地防守/缓慢推进/稳步撤退）改为**战略指令**
> **进攻/防守/运输/移动/扎营**（与大地图 armyOrders 同键同文案）；兵力补充**亲卫队优先**；
> 亲卫队与军团的**默认命令都改为进攻**（亲卫=ARPG 级，军团=战略级）。

| # | 裁定 | 实现落点 |
|---|------|----------|
| ① | 兵力显示 xx/yy：yy = 主将可统兵总兵力 = **100 × 统兵上限**（如统兵上限 10 → 1000）；xx = 军团存活（一张名册：全体玩家士兵同一军团 id，亲卫队不再单独计数）；文案「可统兵」（**2026-12-03 被 §15 取代**：名额 ×100 口径作废，改为总兵力/可统兵） | `ArmyProject.projectArmyInfo`（companionSquadSystem 注入时启用；`countLegionUnitsByType` 按兵种归组存活计数）；大地图浮层口径不变 |
| ② | 主将名必须中文：owner id 经 heroes/npcs/enemies 注册表解析（精确 id → 唯一后缀 `.owner` 匹配）；无姓名的在内容库「武将/NPC」页改 name | `ArmyProject.resolveCommanderText`（ScenePanelLayout 大地图摘要同源受益）；编辑器 heroes/npcs 分类已可编辑，无新增 |
| ③ | ~~亲卫队优先填充~~ **已由 §14「一张名册」取代**：玩家军（owner 缺省或 'player'）士兵的 armyId 统一改写为军团 id，不存在「先补亲卫、满员留军团」两套编制；施粥招募信众同为军团成员 | `SceneArmyCommandFlow.syncUnits` 改写 armyId；统兵上限在生成阶段把关（`admitSoldier`，见 §14） |
| ④ | 战略面板：进攻/防守=军团名册档位（assault / hold 原地驻守，与大地图 armyOrders 同键）、移动=右键选点行军驻守、扎营=军团质心 startConstruction('camp')、运输=**本期占位置灰** | `ArmyProject.ARMY_STRATEGIC_COMMANDS`（transport disabled）+ `LegionPanel` 按钮 + `S02ArmyRescueFlow._issueArmyCommand/_orderArmyMove`（进攻/防守经 `CompanionSquadSystem.setStance`，待选目标右键下令） |
| ⑤ | 默认档位防守化（2026-11-29 二次收敛）：**亲卫列表默认档=防守，且防守=原地驻守**（钉在施令/入列位置的 post，警戒圈接战、脱圈回归，**不随主将移动**；restore/倒地恢复同口径）；信众出场默认 hold；**开战沿**亲卫按小队当前档位、军团按 armies.defaultStance（assault）——玩家可随时 1-5 切进攻 | `CompanionSquadSystem`（构造/restore/setPlayerDowned 默认 hold）；`SceneCompanionSquadFlow` syncRoster 新成员档位即入即对齐（防生成默认 assault 在防守档下跑位）+ provider 回退 hold；`ArmyCommandSystem._combatStanceFor`；生成默认 CommandStateComponent hold（PlacementSpawner）；营府亲卫 spawnCompanionMember 保持 assault |
| ⑥ | 起兵（打败第一波县兵=trg_s02_revolt_win）后军职=**将军**、亲卫上限=60：公式 floor((统率88+军职32)/2)=60，进场时 44≥20 信众全入亲卫 | companionRule.heroId→`hero.zhangjiao`（统率88）；library 新军职 `rank.jiangjun`(将军,32)；`story.s02.revolt.confirmed` 事务加写 `playerRank`；剧情行军目标军被亲卫吸收后 `marchArmy` 回退 companion（抵达 `_completeMarch` 按小队档位归队） |
| ⑦ | 张角职业=**大贤良师**；附身时显示**全部职业技能**（寒冰指/火焰掌/烈焰掌/符水清心/裂地斩…，快捷栏 5 槽按序取前 5） | `PlayerInfoPanel` classTitle 优先于职业类型映射；附身实体 `classTitle='大贤良师'`；`_syncZhangjiaoSkills` 从 skillRegistry 全量装配（不再继承主角解锁集） |
| ⑧ | 县兵（县尉 100 兵问罪波）从**场景右侧**入场（左侧是大河） | S02.json `S02-revolt-county` x120→1240 / `S02-revolt-captain` x70→1258 |
| ⑨ | 首碗发放**单次交互**：六步教学作废，点 1 次即完成，全程以旁白交代（交互提示/教学对话/任务提示文案同步去步骤化） | `S02RitualFlow._advanceBowl` 首碗分支（FIRST_BOWL_NARRATION，title=旁白）；S02.json 施粥桌 prompt、trg_s02_ritual_serve 名称、quests 教学提示、dialogue.s02.ritualIntro how/tip 节点 |
| ⑩ | **军团面板征兵按钮**（战斗完成后可用）：粮草 10 + 铜钱 1000 征 1 人；**满员置灰**（不允许超上限） | `LegionPanel` 征兵按钮（info.recruit 门控=isInCombat 取反，recruitFull 置灰）+ `S02ArmyRescueFlow.recruitSoldier/_spawnRecruit`（统兵余量预检 + 账本预检 + `story.s02.recruit.one` ledgerRemove 原子扣减 → spawnCompanionMember 生成军团 id 信众 → syncUnits）；初始补给同批调整为粮草 1000 + 铜钱 100000（`story.s02.supply.granted`） |
| ⑪ | 发放粥/剑的位置闪烁**任务指引光**（S01 同款萤火信标）；亲卫面板选中随关闭/点外清除（2026-11-29 追加） | quests.json `servePorridge`/`coinSword` objective 补 `mapTargets`（S02-porridge-table/S02-coin-table）→ taskGraph 投影 → `TaskMarkerBeacon` 世界粒子信标（SceneHudUpdater 喂点）；`CompanionListPanel.clearSelection` + SceneCompanionSquadFlow 可见性翻转/点外清除 |
| ⑫ | 张角技能收敛为**三只固定槽**（按键 3/4/5=寒冰指/火焰掌/烈焰掌，无需解锁/装配）；6/7 回血/打坐专用槽不再显示 skills[3]/[4] 错误技能；技能集归张角实体，切回主角自然不再显示；**军团按钮进 UI 编辑器**（pc-legion）+ 热键 **G** | `_syncZhangjiaoSkills` SKILL_ORDER 收敛为三技能；`SceneInputBindings` LAYOUT_HOTKEY_BINDINGS 加 `pc-legion`（toggle_legion_panel，默认 G，布局 JSON 可覆盖）+ 构造参数 toggleArmyList；InputHints `legion`；UILayout.desktop.json + UIEditor 默认表/PC_HOTKEY_COMPONENT_IDS 加 pc-legion |
| ⑬ | **军团指令坐标系约定**：实体 `transform.position` 与军团质心是**世界坐标**；`campArmy({x,y})` 与触发器 `army.camp {x:624,y:404}` 同契约吃**场景局部坐标**（内部再加块偏移）。世界坐标直接喂进去 = 偏移叠加两次，营地落到世界格外、全军跑出地图 | 质心 → 局部必须先减偏移（`S02ArmyRescueFlow._worldToSceneLocal`）；跨世界格场景（如 S02）偏移量大，此错必现。判别口径：**参数文档写「场景局部」的入口，只能喂局部坐标** |
| ⑭ | ~~亲卫吸收 + sourceArmyId 双匹配~~ **已由 §14 取代**：玩家士兵只有军团 id 一个键，军团移动 / 大地图战略指令 / 粮草账本 / 名册全部按军团 id 单匹配 | `SceneArmyOrderFlow._resolveArmyId`、`ArmyCommandSystem._marchUnits`、`S02ArmyRescueFlow._armyEntities` 一律 armyId 精确匹配 |

## 14. 一张名册：亲卫队与军团合并（2026-12-02 裁定，已实施）

> 用户裁定：按骑马与砍杀的编制合并——**一张军团名册**，没有独立的亲卫队编制；操作只管全员，
> 不按兵种分组；将领单列一层。

| 约定 | 口径 | 实现落点 |
|------|------|----------|
| **军团 id 唯一键** | 不存在内部 id（'companion' 已删）：所有玩家士兵 `squadMember.armyId` = 军团 id，由 `game.project.json` `companionRule.armyId` 给出（现为 `army.s02.column` 张角信众队），引擎不写死；其余玩家军定义（army.s02.yellow80 / army.s02.recruits / army.player.escort）仅作出兵模板 | `CompanionSquadSystem.resolveLegionArmyId/getArmyId`；装配层写 `scene.playerArmyId`；`SceneArmyCommandFlow.syncUnits` 把玩家军模板（owner 缺省或 'player'）士兵改写为军团 id；`ArmyCommandSystem.setPlayerArmyId`（名册档位恢复/守卫判定） |
| **兵力口径** | ~~xx = 军团存活 × 100，yy = 100 × 统兵上限~~（2026-12-03 被 §15 取代：总兵力/可统兵，1 名士兵 = 1 兵力），文案「可统兵」；~~名册另示 占用/上限~~（2026-12-02 用户裁定删除：与兵力重复，面板不再出现「名册」字样） | `ArmyProject.projectArmyInfo`；`CompanionListPanel` 状态行；`LegionPanel` |
| **不允许超上限** | 无留营：生成阶段逐兵校验统兵余量，满员士兵不生成并提示一次；征兵满员置灰；施粥发放满员不启动（不感化村民、不扣粮草）；满员/村民池空的拒绝走触发器良性结果码（`notReady` / `notApplicable`），不记触发失败、不刷红 DebugPanel | `SceneArmyCommandFlow.getLegionAdmission/admitSoldier`（已用 = max(名册人数, 军团存活实体) + 本批已许可）；`PlacementSpawner.admitSoldier` 钩子（army/soldier 两类 placement）；`S02RitualFlow._legionHasRoom/_enlistBeliever` |
| **指挥 = 全员一档** | 指挥条（F / LS / 图标「指挥」）= 五档 + 兵力 + 将领层，无组页签；全员同档 | `CompanionListPanel` + `SceneCompanionSquadFlow`（`applyStanceToArmy(军团 id)`）；手柄维持现状（LS 开关、1-5 不变，无按组切换） |
| **兵种自动站位** | 阵型槽位按「阵型朝向上的投影」自后向前排：远程靠后、近战靠前，同类按阵型序号；朝向 = 行军方向（行军中）或主将面向 | `ArmyCommandSystem._formationPoints/_formationFacing`；兵种 = enemy 定义 `unitClass`（'melee'/'ranged'）显式声明，缺省按攻击距离推断（≥80 远程，见 `resolveUnitClass`） |
| **操控者免军令 / 变阵不挤主将** | `_commanderProvider` 的当前实体即玩家操控者：姿态机、整军姿态、行军、建造、开战/脱战预设与担架招募全部跳过，名册同步也不得覆盖其 `commandState`；切回 AI 后才恢复受命。变阵以当前武将位置为**一次性阵心**（无武将回退军质心），未选跟随的 hold 不会每帧随武将移动；阵位与武将保留 56px 安全圈。当前玩家与己方 `squadMember` 的碰撞由士兵承担全部分离位移，敌人仍保持双向推挤 | `ArmyCommandSystem._isPlayerControlled/_reformFormation/_updateUnitStance`、`SceneCompanionSquadFlow.syncRoster`、`SceneFramePipeline` → `CollisionSystem.update({ isImmovable, shouldYieldToImmovable })` |
| **将领层** | 军团指挥条的头像格列将领（本期张角一人，结构按将领列表预留）；点击 = 现有亲卫选中链路（`BackpackPanel.selectCompanion` → 背包左区显示该将领装备/属性），在将领之间切换选中；附身切换照旧 | `scene.getLegionGenerals`（`S02ArmyRescueFlow._generals`）→ `ScenePanelLayout` 提供者 → `CompanionListPanel` |
| **两个 UI 面** | 指挥条（指挥条面板）+ 军团面板（将领区 / 兵力 / 兵种名册 / 状态 / 战略指令 进攻·防守·运输置灰·移动·扎营 / 征兵；G / 图标「军团」 / 徽章点击） | `LegionPanel`（合并原 ArmyListPanel + ArmyDetailPanel，两旧面板已删）；`S02ArmyRescueFlow._installStatusBadges` |
| **大地图 / 粮草账本同键** | 玩家军团 = 单一 unit（id = 军团 id）；粮草账本玩家军条目、营地归属同用军团 id | `SceneArmyOrderFlow._resolveArmyId/syncArmies`；`WarSupplyLedger.resolvePlayerArmyId`（受控军团优先）；`S02ArmyRescueFlow._ensurePlayerArmy/_registerFieldCamp` |

- **旧存档**：`army.player.escort` / `'companion'` 仅作老存档回退识别（`BuildingNpcFlow.LEGACY_PLAYER_ARMY_IDS`、
  `WarSupplyLedger.LEGACY_PLAYER_ARMY_ID`）；粮草账本旧玩家军条目由 `_adoptLegacyPlayerArmy` 把编制/存粮转到
  军团 id 下并清零旧条目（账本无删除 API，零编制即零消耗），避免同一批士兵双份粮耗；营地归属仍指旧键时按军团解析。
- **剧情数值不动**：按模板出兵超出统兵上限的部分不生成（如加入线「荒村黄巾八十」上限 60 时只入列余量），
  提示一次；后续章节的玩家军模板出兵同样受统兵上限约束。

## 15. 兵力池：统兵只认总兵力（2026-12-03 裁定，已实施）

> 用户裁定：「之前的统兵名额，是因为有亲卫队的概念，现在没有了。统兵名额，只认总兵力。」
> §13 ① 的「名额 × 100」与 decisions.md P1e「双层兵力 v4（亲卫上限 = floor((统率+官职)/2)）」作废。

| 约定 | 口径 | 实现落点 |
|------|------|----------|
| **可统兵（唯一上限）** | (统率 + 官职) × 50，封顶 10000（张角 88/0 → 4400；起兵后官职 32 → 6000） | `resolveCommandCap` / `CompanionSquadSystem.getCommandCap` |
| **总兵力** | 在册成员（含倒地待补位）+ 后备；**1 名士兵 = 1 兵力** | `getTroops()`；`SceneArmyCommandFlow.getLegionAdmission`（已用 = max(名册, 存活) + 后备 + 本批已许可） |
| **同屏上限（技术约束）** | `companionRule.screenCap`（缺省 = capacityMax = 100），不是设定；同屏满员后新兵**编入后备**、不生成实体 | `getCapacity()`（语义 = 同屏上限）；`admitSoldier` 返回 `reserved`；`PlacementSpawner._admitSoldier` outcome `reserved` |
| **增兵去向** | 先上场，同屏满员进后备；面板征兵 / 施粥 / 出兵点 / 营府补员四条路径同口径 | `S02ArmyRescueFlow._spawnRecruit`、`S02RitualFlow._enlistBeliever`、`BuildingNpcFlow.resolveCapacity`（目标人数 = 同屏上限与可统兵余量取小） |
| **阵亡补位** | 阵亡 = 损失 1 兵力；有后备则扣 1、约 8 秒后上场（倒地/阵亡共用，逐帧重复上报不重复扣）；后备为空不补、名册位移出 | `refillFromReserve` / `reportMemberDowned` / `reportMemberKilled`；`SceneCompanionSquadFlow.syncRoster` 消失成员段 |
| **读档不重复入列** | 后备、补位在途（剩余毫秒 + 蓝图）、已入后备的出兵位随 `storyState.companionSquad` 入档；出兵位重入 spawn / 读档按已消耗跳过 | `serialize/restore`（`reserve` / `reinforcements` / `consumedPlacements`）；`isConsumedPlacement` |
| **显示** | 兵力 = 总兵力/可统兵（如 44/4400），下一行「同屏 场上/上限　后备 n」；徽章 ×N 仍是场上人数 | `ArmyProject.projectArmyInfo`；`LegionPanel`；`CompanionListPanel` 状态行 |
| **入档 schema** | `COMPANION_SQUAD_SCHEMA` 新增 `reserve` / `consumedPlacements` / `reinforcements`；`armyPool` 字段保留不再写入 | `CanonicalSchemas.js` |

- **良性拒绝码**：施粥满员 / 村民池空返回触发器良性码（`notReady` / `notApplicable`），不记触发失败。
- **大地图口径（2026-12-16 统一，取代下方「后续项」）**：`armyStates[].manpower` 是含后备的战略总兵力，
  `roster.unitIds` 只是当前场景实体投影，`roster.count` 是同一总兵力的数量投影。
  `EncounterResolver._composition` 优先按 `manpower` 缩放兵种构成；旧档无 `manpower` 才回退 roster/deployment。
  玩家军团的事实源是 `CompanionSquadSystem.unitIds + reserve`：每帧同步 manpower/count，日结前覆盖后勤账本，
  断粮逃散后必须经 `applyStrategicLosses` 扣回 reserve/名册，**不能只减 `FoodLedgerSystem.manpower`**，
  否则下一帧会被真实名册覆盖。增员（招降/散兵/征兵）走 `SceneArmyOrderFlow.reinforceArmy`，
  减员走 `_applyCasualties`；`getLegionGenerals` 返回的有名个体与当前操控者属于受保护对象，
  不按普通士兵删除实体，武将被俘/阵亡走独立战俘链。
- ~~后续项：大地图兵力口径未含后备~~（已由上一条取代）；~~营府征召官/主簿话术仍沿用「亲卫」措辞~~（2026-12-03 已去掉）。

### 15.1 随军俘虏账（2026-12-16 定稿，P1 已落地）

- **俘虏不是后备兵**：战斗产出先进入 `PrisonerSystem` 的军团俘虏池（`pools[armyId].count`），
  过夜招降成功后才经 `SceneArmyOrderFlow.reinforceArmy` 变成兵力；禁止在战斗结算里直接 `addReserve`。
- **来源幂等**：入账键是 `battleId|resultId`（`getSource/admit`）。实时会战、战略遭遇、围城、
  野外脱战各自提供稳定来源；同来源重放返回 `idempotent`，不重复发俘虏。
- **容量**：`max(8, floor(commandCap/10))`。战后允许临时超容，`sources[].overflow` 记录待处理数，
  战果卡用 `prisoner.release` / `prisoner.execute`（经 `prisoner.overflow.resolve`）处理；
  释放/杀俘先提交城市、声望等外部效果，成功后才扣池。
- **过夜招降**：只由主动扎营落成与剧情过夜调用 `recruitOvernight`，池上 `lastRecruitDay` 同日幂等；
  领兵上限已满直接 `legionFull`，不扣资源；成本按处理名额 × 3 粮 / 300 铜钱（正常征兵 30%）。
  未招降且未逃跑者继续关押，不能从池中消失。
- **存档**：`warState.logistics.prisoners`（`PrisonerSystem.serialize/restore`），含 pools/sources/ledger；
  旧档缺段按空态恢复。
- **后勤（P2）**：`FoodLedgerSystem` 的 `getPrisonerFood` 把随军俘虏并入当日 upkeep，缺省 0.4 粮/人/日；
  `prisonCityId` 非空的监狱池不占军团粮。行军前由 `SceneArmyOrderFlow` 写
  `state.prisonerSpeedMultiplier`，`WorldMarchExecutor` 与 `ArmyOrderSystem._defaultMarch` 共同消费，
  不要只改其中一个执行器。断粮 `empty/collapse` 时 `settleStarvation` 独立扣逃跑/死亡，不走士兵逃散公式。
- **AI 监狱（P2）**：`settleAiAfterBattle` 先招降，再用 `resolvePrisonCity` 找最近同阵营城市；
  `nextPrisonRecruitDay` 按绝对游戏日每 30 日推进，`prisonRound` 满 3 后由 `sellPrisoners` 出售。
  AI 招降成本与玩家同口径经 `checkRecruitCost` 预检、`consumeRecruitCost` 提交：扣军团随身粮
  与所属势力城市 `resources.coin`（军饷，取首个余额足够城市），不足返回 `aiInsufficientFood` /
  `aiInsufficientCoin`，预检必须先于 `reinforceArmy`，避免“兵已补入、军饷未扣”。
- **押送与营救（P3）**：`PrisonerSystem.escorts`（`escort.<armyId>.<seq>`）承载押送队，
  俘虏从军团池转入押送队，抵达城市 `arriveEscort` 入狱（设置 `prisonCityId`）。
  押送队以 `prisonerEscort: true` 的轻量军团单位注册进 `ArmyOrderSystem`（`armyStates`），
  可被敌对军团通过 `EncounterResolver.detect` 遭遇；它**不参与** `_settleSupplyMoraleIfNeeded`
  的军团登记/日结/日耗（循环里显式跳过 `prisonerEscort`）。被击败（攻方胜）由
  `SceneArmyOrderFlow._applyEncounterOutcome` 调 `onEscortDefeated` → `defeatEscort`：
  胜方阵营 = 俘虏 `originFactionId` 时救回（`rescuePrisoners` → `reinforceArmy`），
  否则按 `escort.banditShare` 化盗匪、其余流散。城市易主在 `_applyCapture` 调
  `transferCityPrisons` 更新 `prisonFactionId`。押送队移动在 `SceneArmyOrderFlow._advancePrisonerEscorts`
  （朝城市节点，无路网坐标按跨日兜底）。玩家派送命令 `prisoner.sendToPrison`。
- **武将战俘（P4）**：`PrisonerSystem` 以 `heroStates` 记被俘/赎金/招降/处斩/救回状态，
  `captureHero` 先查 `hero.protectedHeroes` 与 `hero.protectedFactions`（内容层 `battleSettlement.prisoners.hero`
  配置；Demo 默认保护黄巾阵营全体 + `hero.fu_xie`/`hero.sun_xia`），保护武将拒绝且不落账。
  武将在池 `pool.heroes`、不占普通容量；`createEscort({heroIds})` 随押送队转移、`arriveEscort` 归还、
  `defeatEscort` 同阵营救回/否则释放。赎金 `getHeroRansom` 按统御/官职/等级/政治定价，
  `ransomHero` 经 `payRansom`（玩家扣 `currency.copper`、AI 扣同阵营城市 `resources.coin`）成功后才移除；
  `recruitHero` 经 `enlistHero` 任命军团主将（`commanderHeroId`）并归入招降方，押送途中拒绝；
  `executeHero` 经 `executeHeroEffects` 扣声望后才移除。会战侧 `S03S14BattleCoordinator._settleVictoryCaptives`
  与 `SceneArmyOrderFlow.onHeroCapture` 两处接入；命令 `prisoner.heroRansomQuote/heroRansom/heroRecruit/heroExecute`。
  场景实体登场：`enlistHero` 调 `scene.spawnRecruitedHero`（`SceneGameplaySystemAssembler._spawnRecruitedHero`），
  按 `heroId` 显式关联的敌人蓝图（可选）与 hero 自身角色数据在玩家旁生成实体
  （id `recruited.<heroId>`、placementId `S02-hero-recruit-<heroId>`、装备栏 + SquadMember + hold）；
  S02 `_generals()` 扫描该前缀入将领层，通用装配器按 `heroStates` 中 `status='recruited'`
  且属于玩家军团的记录补生读档/回场实体；无 hero 定义返回 `heroDefinitionMissing`，不伪造实体。
  杀俘/处斩「恐惧」经 `_applyTerrorToNearbyArmies`
  同时降低施刑军团附近（缺省 300）敌方军团士气，与城市民心惩罚同源。
- **武将战役结局唯一且分层（D5/D6/Q1）**：`resolveHeroBattleOutcome` 先读
  `heroBattleOutcomes[battleId|resultId|heroId]`，同来源重放不得重新 roll；
  剧情 `capturePolicy.protected/mustDie/mustEscape/mustCapture` 优先，随后按
  战死 → 逃脱 → 被俘各判一次。普通将/主将基础被俘率 0.35/0.20，残血最多 +0.25、
  官职每 20 +0.02（上限 +0.10）、等级差最多 -0.10，最终夹到 [0.05,0.80]；
  实时战读实体 HP，战略战用败方士气/溃败折算，共用 `resolveHeroCaptureChance`。
  **守方胜不发普通或武将俘虏**，只允许攻方败方战死/逃脱；逃脱进入 `recovering`，
  缺省 3 个游戏日后尝试归队，不自动夺回已有新主将的军团指挥权。
- **围城武将判定（D6）**：`SceneArmyOrderFlow._settleSiegeHeroOutcomes` 只处理攻方与守城方
  当前 `commanderHeroId`，复用 `onHeroCapture` 的战死→逃脱→被俘链。`battleId` 固定为
  `siege.<攻方>.<节点>.<startDay>`，日常 `resultId` 带日期、收尾带 final；
  `siege.heroOutcomes[heroId]` 记录非 protected 结局，后续日期/城破不得重复 roll。
  日常消耗与 `siegeTimeout` 不允许被俘；城破允许守方被俘，守方胜允许攻方被俘。
  保护标签不写终结账，由原剧情继续控制。
- **主将清理只改军事运行时（D8/Q3）**：被俘、招降、处斩、战死和逃脱经
  `ArmyOrderSystem.clearCommander` 清 `armyStates.commanderHeroId` 与部署投影，
  并同步粮草军团账；**不改战役 JSON、任务目标或剧情角色存亡**。
  `commanderCleared=true` 随运行时状态保存，防止 `SceneArmyOrderFlow.syncArmies`
  每帧按旧 definition 把主将补回；只有明确任命新主将才清除该标记。
- **胜败账不得重复扣兵/发俘**：战略遭遇的实体与 `manpower` 战损已由
  `_applyCasualties` 扣除，再调 `settleBattle` 时必须传
  `troopsAlreadyApplied:true` 与 `appliedTroopLosses`；否则会再随机减一次兵。
  战略流已直接调 `onCaptives` 时，`settleVictory` 必须传 `captivesSettled:true`，
  只写胜利/清连败/洗刷账，禁止经 `addCaptives` 再发一批普通俘虏。
  `toLogisticsArmy` 必须携带并回写 `streak/fledRecord`，否则副本结算会丢连败与逃亡污点。
- **无主将严重惩罚（D9/Q2 最终值）**：统一走 `resolveArmyCommanderState`。无主将时
  光环不生效，攻击/防御各 **×0.8**，派生士气 `max(0, 原士气-30)`，上限仍为 **100**；
  这是战斗/面板读取的派生值，**不要每帧或每日重复扣减真实 `morale`**，任命或接管后自动恢复。
  战略 `EncounterResolver`（含围城日回合）与实时 `CombatSystem` 普攻/技能都必须消费；
  指挥乘区独立于阵型、克制、士气与光环，不能塞进有单层 `[0.6,1.6]` 钳制的光环层。
  玩家当前主控英雄所属军团按“接管即主将”，使用当前英雄光环；无主将不锁军令。
  面板主将名优先读运行时 `commanderHeroId`，不得继续只显示战役 definition 中的旧主将。
- **城市监狱独立成池（D10~D13/Q4~Q7）**：入狱后写 `cityPrisons[cityId]`，同一城市的普通俘虏与武将合并，
  不再把 `prisonCityId` 当作原 `armyId` 池的标记；旧档恢复时把这类池迁移到城市池并清空原池，避免双份计数。
  玩家监狱每 30 游戏日只自动招普通士兵，满编/缺资源不推进 nextDay、不逃跑、不出售；武将只能手动处置。
  AI 城市池保留三轮后出售，但招募/出售必须使用 `isCityPool` 分支，禁止把 cityId 当 armyId 调 `recruitOvernight`。
  城市易主 `transferCityPrisons` 时，新归属势力被扣押在本城监狱的武将立即转 `status='rescued'`
  （记 `liberatedHeroIds`，经 `onHeroStateChanged` 发布），不要让自己的武将仍关在自己的城市监狱里；
  其余俘虏只改归属，不迁移池子。
- **探监必须本人抵达**：命令层通过 `resolveVisitedPrisonCity` 校验玩家位置与城市节点/`ref.id`，
  `cityInspect/extractFromCity/cityRelease/cityExecute/heroRecruit/heroRelease/heroExecute/heroRansomAccept`
  都不能因远程携带 cityId 绕过；提回目标必须是显式玩家军团，恢复随军粮耗与移速。
  同一城市的 nodeId / `ref.id` / cityState.id 只在调用方显式给出这组别名时由
  `consolidateCityPrisons` 合并，禁止按名称或前缀猜城市；无任何已存在池时返回 null，不凭空建空池。
  监狱官大地图标记只在本人抵达时出现，远程点选仍走同一抵达校验。
- **赎金方向不可混用**：`ransomHero` = 玩家/原势力付款赎回己方武将；`acceptHeroRansom` = 玩家接受敌方报价，
  敌方付款、玩家通过 `receiveRansom` 收款后才释放。释放城市按路网边数 ≤5 的候选做确定性选择，
  无候选时野外流散/盗匪，不用直线距离或直接消失。
- **俘虏页批量与整批语义**：`LegionPanel` 俘虏页的批量档位（1 / 10 / 全部）只作用于普通俘虏的
  释放/处决/押送命令；`prisoner.sendToPrison` 分批押送只移送普通俘虏，**整批押送（count >= 池内普通数，
  含只有武将的池）才把 `pool.heroes` 一起交给押送队**；城市 `extractFromCity` 传显式 `heroIds`
  数组才能只提武将（count=0），面板「提回全部」同时移走普通与全部武将。
  玩家自己被他势力俘的武将（`heroStates` 中 `status='captured'` 且 `originFactionId` 为玩家势力）
  在俘虏页「我方被俘武将」区展示并走 `prisoner.heroRansom`（`ransomHero` 付款赎回，缺铜钱提示
  `insufficientCopper`）；不要与玩家所俘敌将的 `acceptHeroRansom` 按钮混用。
- **押送队沿路网移动**：`_advancePrisonerEscorts` 优先按 `findNearestNode → shortestPath → 下一节点`
  逐路点推进，避免直线穿地形；无路网/无路点坐标才退回直线或跨日兜底。`resolvePrisonCity` 同理：
  有路网时按最短路径 cost 选最近同阵营城市，不可达退回节点/城市坐标直线距离，均无坐标按
  `listCities` 顺序确定性取首城（不能造 `{0,0}` 假坐标参与比较）。
- **观战不写战果账**：除 `settleVictory` 外，`battle.entry.leave` 产生的 `fled` 账同样要求参与者身份
  （`identity === 'observe'` 直接跳过，返回 `observerNoSettlement`）；与战败/战胜共用“观战非参战者”口径。
  图鉴面板开启坐标按逻辑画布钳制（8px 边距），小屏不落到屏外。
- **装配器作用域与返回字段坑**：`configureSharedSystems` 里的 `worldRouteLayer` 是 `if (armyOrderConfig)` 块内
  局部变量，俘虏端口/监狱抵达校验必须读 `scene.worldRouteLayer`；`_registerWarLogisticsCommands` 内的命令处理器
  必须读 `scene.armyOrderSystem` 并在方法内自备 `defaultGetDay()`（不能引用 `configureSharedSystems` 的局部）。
  `BattleEntryService.leaveBattle` 顶层只返回 `identity/effects/session`，`battleId` 在 `session.battleId`——
  `battle.entry.leave` 传给 `settleBattle` 的 battleId 必须 `left.battleId || left.session?.battleId`，否则恒
  `battleIdRequired`、战败/逃亡账落不了地。
- **遗留项二次裁定（2026-12-20）**：①非玩家控制城市的监狱武将做月度循环——AI 不主动处斩武将，
  可招降/赎卖/售卖；被俘武将原属玩家势力时每月弹窗询问（交互同随机商人），其余静默记日志；
  ②AI 出售俘虏收入只加所在城市 `resources.coin`，不做势力金库/按城分配/抽成；③过夜招降只接
  主动扎营与 S01 剧情过夜，S02 夜战等其他休息点不触发；④押送队出发硬性要求路网节点可达，
  移除直线推进/跨日到达兜底；⑤城市监狱需补固定监狱建筑与固定监狱官 NPC（场景摆放+对话）；
  ⑥暂缓：玩家武将失陷专属剧情、剧情任务接入状态事件、老巢一期扩展、连续 G/M 问题、武将美术。
  ⑦`support` 身份战败/逃亡/被俘的战果账只结算参战支援军团本身，不影响玩家主军
  （`takeover` 结算主军、`observe` 跳过，见交接文档 Q10/D21）。
- **2026-12-20 裁定落地要点**：
  - D18：`prisoner.sendToPrison` 出发前必须经 `scene.armyOrderFlow._resolveEscortDestinationNodeId`
    解析到路网节点，缺节点返回 `routeNodeRequired`；`_advancePrisonerEscorts` 只沿最短路逐路点推进，
    无路点/无节点**原地待命**（停摆日志按 escort×游戏日去重，`escortRouteNodeMissing/PathMissing`），
    不再直线穿地形或跨日兜底到达。
  - D21：`battle.entry.leave` 对 `support` 身份只结算 `session.armyId`，未记录时跳过返回
    `supportArmyUnknown`（不回落战役定义军/玩家主军）；`battle.entry.join` 必须透传 `arrived`
    （support 入场硬校验 `playerOnsite && arrived`，漏传恒 `supportMustArriveInPerson`）。
  - D15：`PrisonerSystem.settleCityPrisonHeroes` 随 `settleAllPrisons` 日切触发，按 30 日月份桶
    幂等（`prison.heroCycleMonthKey`，随快照保存）；AI 城市监狱武将不处斩不出售——原属玩家势力的
    武将只生成月度报价（`heroRansomOffers`，事件 `prisoner.heroRansomOfferPending`），
    弹窗复用 `irreversibleChoiceView`（快照带 `heroRansomOffer` 标记），命令分支在
    `SanguoSceneCommandFlow.handleIrreversibleChoice`，支付走 `prisoner.heroRansom`；其余武将
    静默处理：先按普通招降概率 roll `recruitHero`（入 `prison.recruitArmyId`），失败再
    `ransomHero` 向原属势力赎卖（`payRansom` 端口扣原势力城市铜钱），付款失败继续关押；
    `ransomHero` 成功路径内部清 `heroRansomOffers`（任意入口赎回即清报价，弹窗命令分支
    later/cancel 也清），测试覆盖在 `test/sanguoSceneCommandFlow.heroRansomChoice.test.js`
    （经 `SanguoSceneCommandCoordinator` + mock scene 驱动，无需导出 `commandMethods`）。
  - **装配器大 options 对象同 key 覆盖坑**：`PrisonerSystem` 选项末尾的
    `onEvent: battleSettlementConfig.onEvent` 会覆盖对象前面同名字段——给 PrisonerSystem
    加事件必须**合并进末尾那个 onEvent**（先透传原回调再处理新事件），另起 `onEvent:` 键会被静默吞掉。
  - D19：监狱建筑 `building.city.prison`（SVG `s09.environment.cityPrison`）与监狱官
    `npc.bnp_prison_officer` 已摆进 S02 营地模板层（TPL-S02-camp）与 S10；场景内识别在
    `DataDrivenPrologueScene.onBeforeInteract` 按 `npcComponent.npcId === 'npc.bnp_prison_officer'`
    路由到 BuildingNpcFlow prison 角色（大地图动态监狱标记保留作引导）。
  - **城市场景坐标口径坑（2026-12-20 实查）**：场景实体是局部坐标（S10 约 0~1135），
    `worldRouteLayer` 节点是世界坐标（16000+），`findNearestNode` 不做坐标转换。因此
    `resolveVisitedPrisonCity` 不能只靠玩家 transform 吸附世界节点——城市场景内永远判
    “未抵达”。修法：`worldLogic.nodes[].sceneId`（或 `ref.sceneId`）声明节点对应场景，
    以及 `cityStates[].sceneId` 作为无世界节点城池的第二绑定源（S11 广宗/S12 下曲阳）；
    解析时**当前场景绑定优先**，无绑定才退回世界坐标吸附；S03/S04/S05/S07/S09/S10
    已绑世界节点，S11/S12 绑在城市记录上。
    同时 `requireOwned` 默认 true：城市 `factionId` 必须等于玩家势力（Q5 城易主后敌城
    不能提人/处决），城市状态优先于节点 `ownerFactionId`。
    S02 这类无城市绑定的营地监狱官允许打开**随军俘虏池**（`prisonFieldCount`），
    但 `atCity=false` 不提供提回；城市命令仍必须通过 visited 校验。
  - **攻城换旗必须同步城市行政账本（2026-12-20 补）**：`SceneArmyOrderFlow._applyCapture`
    原本只 `transferCityPrisons` + emit `city.captured`，而 `CityAdministrationService.factionId`
    没有任何监听者更新（`captureCity` 仅由 `city.capture` 命令调用，战略/围城真实链路不走它），
    导致税收/招募与 `resolveVisitedPrisonCity` 阵营校验读到旧阵营。现已加
    `onCityCaptured` 端口：装配器只 `setCity({...city, factionId})` + commit，
    **不调 `captureCity`**（民心/损毁/资源转移已由围城战损与 CityWarSystem 结算，避免重复惩罚）；
    同阵营重复回调返回 `unchanged` 不提交。实时攻城/剧情改旗若存在独立链路，也必须走同一同步。
  - **城市监狱 `recruitArmyId` 必须随换旗失效（2026-12-20）**：押送抵达时该字段被设为
    `escort.ownerArmyId`（玩家押送即玩家军团），旧实现换旗不清空，AI 夺回城市后月度
    招降会把士兵/武将补进**旧主军团**。现在 `transferCityPrisons` 换旗即置 null；
    `resolvePrisonRecruitArmy` 端口按 `factionId` 从 `armyOrderSystem.listUnits()`
    重新选择（`kind==='army'`、非 `prisonerEscort`，preferred 也要重新校验势力），
    普通兵 `settlePrisonDay` 与武将 `settleCityPrisonHeroes` 共用
    `_resolveCityRecruitArmy`；找不到同势力军团时跳过招降（武将继续走赎卖/关押），
    **绝不回落使用未校验的旧军团 id**。端口缺省（纯领域测试）才沿用旧字段。
  - **招降事务顺序（2026-12-20 补）**：`_recruitFromPool` 先 `reinforceArmy` 增员、
    再 `consumeRecruitCost` 扣资源、最后才扣俘虏。因此扣款失败必须经
    `rollbackReinforce`（装配器 = `withdrawSoldiers`）撤回已增员，并返回
    `reinforcementRolledBack`；回滚失败写 `prisonRecruitRollbackFailed` 台账。
    玩家扣款端口在**任何 removeLedger 之前**先一次性校验粮+铜钱余额（旧实现先扣粮
    再试扣钱，钱不足会留下半提交）；AI 端口本来就是先验两项再扣。
  - **赎金流程的补偿链（2026-12-20）**：
    - `acceptHeroRansom` 跨三方（敌方付款 → 玩家/AI 收款 → 释放武将）：收款失败要
      `refundRansom({direction:'refundPayer'})` 退敌方；释放失败要先
      `refundRansom({direction:'clawbackPayee'})` 扣回收款、再退敌方。
    - `ransomHero`（玩家/原属势力付款赎回己方将）：付款后内存提交段
      （移除位置→写 heroState→清报价→台账）包 try；提交异常必须
      `_restoreHeroToLocation` 放回原池/押送队、恢复原 heroState 与报价，再
      `refundPayer` 退款并返回 `ransomCommitFailed`。
    - **提交成功后的 `_emit/onHeroStateChanged` 异常不回滚交易**：状态已是事实，
      只记 `heroRansomNotifyFailed` 台账并仍返回 ok，否则调用方会误判失败而重试/退款。
    - 补偿本身失败写 `heroRansomRefundFailed/ClawbackFailed/Missing` 等台账，禁止静默。
    - **退款原路返回**：`payRansom` 返回的 `cityId`（AI 可能从任一余额足够的城市扣款）
      必须随付款结果保存并透传给 `refundPayer`；退款端口优先写该城，不能默认退到
      该势力第一座城。`clawbackPayee` 同理优先使用收款 `cityId`。
    - 城市 coin 扣回时用 `balance + delta` 判负，不能先 `Math.max(0,balance)` 再判
      （否则余额不足会被钳成 0，等于免费销账）。
  - **剧情/实时/命令改旗必须走 `scene.syncCityFaction`（2026-12-20，12-21 补）**：战略
    `onCityCaptured`、`city.capture` 命令与 S09 广宗守军覆灭的剧情改旗共用该口
    （行政换旗 + commit + `transferCityPrisons` + 后勤同步）。默认只改 factionId；
    `city.capture` 传 `applyCaptureEffects:true` 保留 `captureCity` 的民心/损毁/资源转移，
    其返回里的 `transferred` 仍是资源表，监狱移交列表读 `prisonTransferred`。
    **禁止再直写 blackboard `cityStates` 改 factionId 作为“兜底”**：那会造成城头已变色、
    监狱仍属旧主的半成功状态。S09 同步失败时不提交 `story.s09.guangzongTaken`，保留待结算
    状态逐帧重试并只提示一次；错误必须抛出/显示，不能掩盖。`enlistHero` 的军事登记失败
    必须中止招降；`heroSpawnUnavailable/heroDefinitionMissing`（战略场景无实体/无场景蓝图）
    只记 `heroRecruitSpawnSkipped` 不阻断，`heroSpawnFailed`/抛错则返回失败、保留在押。
  - **押送创建回滚不能吞掉护卫退款失败（2026-12-20）**：`createEscort` 注册大地图
    单位失败时归还俘虏/武将并 `reinforceArmy(reason:'escortGuardsRefund')` 退护卫；
    但该端口受领兵上限约束，可能返回 `legionFull`，旧代码忽略结果等于静默丢兵。
    现失败写 `escortGuardRefundFailed` 台账（含 count/code）。`escorts.set` 成功后
    `escortCreated` 事件回调抛错只记 `escortCreateNotifyFailed`，**不回滚**押送账
    （否则已注册单位 + 重复退款更难收拾）。
  - **押送途中禁止一切赎金交易（2026-12-21 用户裁定）**：`ransomHero`、
    `acceptHeroRansom` 与报价入口 `offerHeroRansom` 必须在 `_findHeroLocation` 后、
    **任何付款之前**检查 `location.escort` 并返回 `heroInTransit`（与
    `recruitHero/releaseHero/executeHero` 同口径）。UI 我方被俘武将行 `inTransit` 时
    赎回按钮 `disabled`、文案“押送中”，鼠标与手柄激活都不触发；月度弹窗若仍持旧报价，
    成交失败要提示“押送途中，抵达后才能赎回”。不要只靠 UI 置灰，命令/弹窗最终都汇到
    领域守卫。`prisoner.heroRansom` 必须用 `registerPrisonerAction` 同时注册到场景命令表
    与 UI 直连 `prisonerActions`，否则面板按钮调用会得到 `prisonerCommandUnavailable`。
  - **玩家俘虏命令的 armyId 必须校验归属（2026-12-20）**：`sendToPrison`、
    `extractFromCity`、`heroRecruit` 不能信任 payload.armyId——统一走
    `resolvePlayerArmyForCommand`：已注册军团须 `factionId===playerFactionId`
    且非 `prisonerEscort`；**显式传入但查不到的 id 一律 `unknownArmy`**
    （不要用 `scene.playerArmyId` 作例外，否则测试/旧档里 playerArmyId 为空时会被绕过）；
    未显式传 id、回退当前主军的旧路径保持兼容。
  - **押送目的地必须归一且属于本方（2026-12-20）**：`prisoner.sendToPrison` 不能只查
    路网节点——显式 `cityId` 还要经 `worldRouteLayer.resolveTarget({cityId})` 找节点，
    以 `node.ref.id` / `cityAdministrationService.id` 归一为监狱池唯一键（否则同一城
    会出现 `city.s10` 与 `city.s10_guangcheng_camp` 两份池）；城市阵营与押送军团
    `factionId` 不一致时返回 `prisonCityNotOwned`，禁止把俘虏送进敌城。
    注意命令注册回调位于 `armyOrderConfig` 块外，访问军团系统必须用
    `scene.armyOrderSystem`，不能直接引用块内 `const/let armyOrderSystem`（ReferenceError）。
  - **归属未知的城市监狱不得按 AI 出售（2026-12-20）**：旧档/手工建池可能缺
    `ownerFactionId`，而 `settleAllPrisons` 旧逻辑把“不等于玩家势力”一律当 AI，
    会走 `prisonRound>=max` 后的自动出售（不可逆，可能卖掉玩家旧档俘虏）。
    现统一走 `_resolvePrisonOwnerFaction`：字段缺失先用 `getCityFaction` 懒补全；
    仍未知则 `settleAllPrisons`/`settlePrisonDay(isCityPool)` 返回
    `prisonOwnerUnknown` 并保持关押（每城记一次台账），武将月度循环也跳过，
    **禁止把未知归属默认成 AI**。
  - **武将处置的统一守卫与提交（2026-12-20）**：`recruitHero/releaseHero/executeHero`
    都必须在付款/外部效果**之前**拒绝 `location.escort`（`heroInTransit`）——UI 置灰只是
    表现，服务端不能漏（旧 `executeHero` 漏守卫）。`_clearCommander` 是附带清理端口，
    返回失败或抛错只写 `heroCommanderClearFailed` 台账，**不得阻断**处决/招降主提交；
    `executeHero/releaseHero` 的内存提交段异常要 `_restoreHeroToLocation` 放回并返回
    `heroExecuteCommitFailed/heroReleaseCommitFailed`；提交成功后的事件/UI 回调异常
    只记 `*NotifyFailed`，不回滚、仍返回 ok。
  - Q7 释放选城（2026-12-20 核对修复）：`resolveReleaseCity` 只接受 `kind==='city'` 且
    `cityAdministrationService.getCity` 存在的节点——`pass/fortress` 无城市记录，选中会让
    `releaseToCity` 返回 `unknownCity`、整次释放失败；起点 `findNearestNode` 失败必须直接
    `releaseFieldFallback`（不能跳过 hop 过滤把全图城市当候选）；候选路径按 `edgeIds.length<=5`。
    哈希种子为 `battleId|resultId|armyId`，取模改用 32 位高位比例映射（FNV 低位对
    `battle.i|result.i` 同尾号变化有奇偶抵消，24 个种子曾全部落到索引 0）。
    `resolveOverflow` 必须把 `battleId/resultId` 透传给 `release`；手动释放无战斗来源时
    `PrisonerSystem.release` 用释放前 pool 数构造批次种子（`release:<armyId>:<poolCount>`），
    否则同一军团每次释放都选同一城。

### 15.2 武将角色化、通用切控与图鉴（2026-12-17）

- **`hero.*` 是武将角色单源，`enemies` 是关卡实例**：六维/等级/官职/技能/头像立绘/
  初始装备/`combatStats`/`capturePolicy`/`handbook` 放 hero；敌人定义保留 AI、攻击编排、
  掉落、尸体、关卡面板与部署差异。关联只认显式 `heroId`（兼容 `leaderHeroId`），
  **禁止按同名或 `id===heroId` 猜关联**。placement.overrides 在 hero 合并后再应用一次，
  保证剧情覆盖优先级最高。
- **`combatStats` 是裸装基线**：初始装备由 `HeroCharacterFactory` 创建后装入，
  并把装备攻击/防御/生命/速度加成计入 live `StatsComponent`。不要把含装备加成的旧面板
  原样复制成裸装基线，否则首次卸下装备会重复扣减。`hero.unitId` 是战略兵种 ID，
  场景 `unitClass` 必须经 `unitTypes[unitId].class` 转成 melee/ranged，不能直接透传。
- **固有技能**：`hero.skillIds` 同时写 `availableSkillIds` 与三槽 `skillLoadout`，
  并通过 `skillRegistry.resolveVariant` 装入 CombatComponent；AI 的 attackActions
  仍由 EnemySkillDirector 驱动。
- **切控归引擎 `HeroControlService`**：`scene.switchControlledGeneral` /
  `scene.heroControl.switchTo` 负责 bindPlayer、旧操控者入军团并激活 AI、
  新操控者脱离 AI、队伍背包同步与 `storyState.controlledGeneralId` 持久化。
  S02 只保留张角门禁、附身演出与主角卧病等剧情钩子，不再复制通用切换链。
  通用将领层只列我方/已入队且带 heroId 的存活实体，不能把战场上的敌方同名主将列入。
- **图鉴与保护同源**：`projectHeroHandbook` 读 heroes 注册表，`handbook.group/role/order/visible`
  控制展示；是否可俘/可斩读 `capturePolicy.protected`，不要再在 Demo 装配层维护
  protectedHeroes/protectedFactions 硬编码名单。狼王等非人形 Boss 不建 hero 角色定义。
  未遭遇仍显示名称/势力/官职/立绘，但 `stats=null`、技能为空；`recovering` 只表示逃脱后
  归队恢复，**不得据此点亮“曾俘获”**。收集标记只追加事实，普通释放/营救/赎金分别记录，
  赎金成交最终状态必须是 `ransomed`，不能先走 `released` 覆盖。
- **招降补生**：hero 自身即可生成，敌人蓝图只是可选的 AI/表现覆盖；统一 placementId
  `S02-hero-recruit-<heroId>`（历史前缀沿用，不代表只能在 S02），按 heroId 去重；
  读档/换场景在 AFTER_SCENE 补生，目标未生成时恢复切控要重试，不能首帧失败后永久放弃。
- **英雄装备/技能长期快照与整表恢复**：快照只收集带 `recruitedHeroId` 的已生成降将，
  存 `PrisonerSystem.heroLoadouts[heroId]`，随 `warState.logistics.prisoners` 落盘；
  不得继续只依赖 S02 `_savedGeneralsState`。读档统一走 `restoreHeroEquipment`：
  `loadEquipment` 是**按槽合并**而非整表替换，恢复前必须清空旧槽，否则已卸下的初始武器
  会复活；英雄工厂已把初始装备加成计入 live 面板，必须用恢复前 `getBonusStats()` 快照调
  `EquipmentSystem.updateEntityStats(entity, previousBonus)` 做差量，禁止再次全量叠加。
  缺 `equipmentSystem.updateEntityStats` 时拒绝恢复，不允许只换装备不结算属性。
- **武将状态对剧情只提供事实，不改写原任务**：任务目标用 `hero.state`
  （matcher=`prisoner.heroStateChanged`，`target=heroId`，`extraPayload.status` 可选），
  触发器可直接消费 `prisoner.hero*` 与 `banditLair.*`。按 Q3 不自动改战役 JSON 或既有任务目标；
  被俘/招降后的军事引用清理与剧情存亡判断是两层。实体离场注销军团单位必须传实体给
  `ArmyCommandSystem.unregisterUnit(entity)`，不能调用不存在的 `armyOrderFlow.system.unregisterUnit`。
- **军团/图鉴面板手柄与模态输入**：`SanguoSceneLifecycleCoordinator.handleModalInput` 在背包之后
  依次转发 `heroHandbook`（二级浮层优先）与 `legionPanel`（取自 `context.ui`）；两面板 `handleInput`
  左键/触屏仍走 `handleMouseClick`（标题栏按下或面板外点击返回 false，让出拖拽/下层），手柄用
  `UiNavStickReader` 左摇杆边沿移动焦点、A 激活当前焦点、B/RS 关闭；焦点列表由渲染末
  `_collectGamepadFocusables` 收集并画黄框，未使用手柄时 `_gamepadFocusIndex = -1` 不显示高亮。
- **AI 关押武将的出路**：AI 城市池的 `heroes` 不参与普通俘虏的月度招降/出售（避免误斩/误放剧情将），
  出路是玩家在俘虏页付款赎回（`prisoner.heroRansom`）或攻回关押城市（`transferCityPrisons`
  自动把己方被俘武将转 `rescued`）；玩家武将失陷时由装配器 `onHeroStateChanged` 提示这两条出路。

## 16. 大地图围城制：按日回合 + 文字战报（2026-12-03 裁定，已实施）

> 用户裁定：「大地图的战斗可以看成是独立的游戏。开战时并不是真的打，只需要计算两边兵力和战力，
> 按回合来即可，生成简单文字战报。开打会有围城阶段（比如 7 天到 30 天），方便玩家亲自介入战斗。
> 除非有玩家亲自介入，才按真实的战斗计算。」

| 约定 | 口径 | 实现落点 |
|------|------|----------|
| **城/关围城，野战四选** | 行军撞上敌占 city/pass → **不弹四选**，直接开围城（行军暂停在城下，`route=null` 保留 move 指令）；field 遭遇（野战部队）保留四选快节奏 | `EncounterResolver._buildEncounter`（city/pass `fight/retreat=false`、`expiresAt=null`）；`SceneArmyOrderFlow._processEncounters` city/pass 分支 → `beginSiege` |
| **围城状态零存档改造** | 挂 `armyStates[unit].siege`：`{nodeId, kind, startDay, durationDays, attacker/defenderFactionId, attackerLosses, defenderLosses, report[]}`；随 `ArmyOrderSystem.serialize` 的 units 克隆自动入档 | [SiegeState.js](file:///d:/yijian18-engine/src/systems/world/SiegeState.js)（新，纯函数：createSiege/siegeRound/describeSiege）；`ArmyOrderSystem._createState` 缺省 null |
| **日切一回合** | 与关税/粮 morale 同款日切检测（`_day()` = storyState.day）：每天一回合「兵力×战力」对撞——压力比=攻/守力×roll(0.85~1.15) clamp[0.25,4]，守方日损 5%×压力 clamp[1%,25%]，攻方按反向比；守军归零→城破，限期到→撤围 | `SceneArmyOrderFlow._settleSiegesIfNeeded/_advanceSiegeDay`；`EncounterResolver.resolveSiegeDay` 注入 `_battle` 因子链（战力公式**单源**，SiegeState 只做算术） |
| **战报** | 中文行「第 N 日：攻方损 a，守方损 b，守军余 c。」（report 上限 60 条）；开战首行「兵临城下/关下，围城开始（限期 N 日）」 | 每日发 `army.siegeReport`；大地图浮层围城块显示 elapsed/duration + 最后一行战报（WorldMapPanel） |
| **围城收尾** | 攻胜 → 复用城破链（`toBattleResult` + `applyBattleResult` + `_applyCapture`）；限期到 → 士气 -`combat.retreat.moraleCost` + 回退上一节点（复用撤退语义） | `SceneArmyOrderFlow._finishSiege`；事件 `army.siegeEnded {winner, reason: garrisonExhausted/siegeTimeout/intervention, report}` |
| **亲自介入** | 浮层红色「亲自介入」按钮 → `interveneSiege`（标记 `siege.intervened` 暂停日切）→ 场景真实战斗 → `finishSiegeIntervention({victory, casualties})`：胜→城破（casualties 记入战报「主将亲自督战」行），败→恢复自动结算 | `interveneSiege` / `finishSiegeIntervention`；UI 事件桥：`onSiegeIntervene` → `army.siegeInterveneRequested` |
| **围城中锁指令** | `issueOrder` 拒绝（`siegeInProgress`）；`decideEncounter` 对 city/pass 兜底只许 retreat | `ArmyOrderSystem.issueOrder`；`SceneArmyOrderFlow.decideEncounter` |
| **配置** | `worldLogic.siege: { cityDays: 30, passDays: 14 }`（game.project.json）；缺省 DEFAULT_SIEGE_DAYS 同值 | `SceneGameplaySystemAssembler` 透传 → `EncounterResolver.siege` |
| **触发器可挂事件** | `army.siegeStarted / siegeReport / siegeEnded / siegeIntervened / siegeInterveneRequested` 已入 `triggerWhenApplicationEventTypes` 白名单 | `SanguoGameLoaderCoordinator` |

- **与城防系统区分**：`city.siege.begin`（CityAdministrationService 守城方视角）与大地图军团围城是两套独立子系统，命令名不冲突。
- **留白（未做）**：①介入按钮只发 `army.siegeInterveneRequested`，创建场景战斗会话（BattleSystem INTERVENE）的接线留给战斗协调器消费（与 06 模块「接管」身份对接）；②战报无持久列表 UI（目前只在事件流与浮层单行）；③大地图兵力口径未含后备（§15 后续项同源）。

## 17. S02 将领层玩家入列 + 张角军团并入（2026-12-03 裁定，已实施）

> 用户裁定：玩家直接列为将领一员——S02 开场（附身主线）不可选玩家；进行到「是否加入黄巾」
> 抉择时玩家成为可选将领。加入黄巾→可继续附身张角（难度降低）；不加入→玩家自立门户、
> 不能附身张角（难度增加）。**无论什么选择**，围剿收尾后剩余黄巾众并入玩家军团、张角军团解散。
> 恢复操控不改变玩家躺/坐姿态，由玩家自己操作站起来。

| 约定 | 口径 | 实现落点 |
|------|------|----------|
| **玩家入将领层** | 抉择前=张角唯一将领；黄巾抉择后（`s02AllegianceJoined/s02AllegianceIndependent` 任一为 true）玩家入列两分支均生效；不加入线张角除名（独立势力不再列为玩家方将领） | `S02ArmyRescueFlow._generals`（张角含 `_zhangjiaoEntity` 释放后回退，不再依赖 `_possession` 在场；实体=稳定主角 `context.player.entity`） |
| **不加入线禁附身** | `possessCommander` 在 `s02AllegianceIndependent === true` 时拒绝（tip + `allegianceIndependent`）；抉择前开场附身与加入线全链不受影响，读档恢复触发器同被门禁 | `S02ArmyRescueFlow.possessCommander` 门禁 |
| **张角军团解散并入** | 围剿终局（`story.s02.raid.resolved`，胜/败均提交）后：`army.s02.yellow80` 成员 armyId 改写为军团 id + `registerUnit` + `syncUnits`；幂等（非该军成员零操作）；读档经 `resumeRaid` 重放 | `S02BattleFlow._absorbZhangjiaoArmy`（_victory/_defeat/resumeRaid 三处调用）→ `S02ArmyRescueFlow.absorbStoryArmy` |
| **恢复操控自动起身** | `releaseCommander` 清半坐硬状态 + `playAnimation('idle', true)` 自动起身（2026-12-04 用户裁定「任务后不应一直躺着」，取代前一日「由玩家起身」裁定）；force 必须——躺卧期间外部系统每帧写 currentAnimation，非 force 同名请求被去重守卫吞掉；`_postureWakeOnMove` 保留为行走打断兜底 | `S02ArmyRescueFlow.releaseCommander`；`PlayerSkeletonStateMapper` wake-on-move |
| **守城改对话开启** | 扎营完成（campComplete）只提交 camp.laid/overnight.done + 营寨装饰 + 整备指引 tip，**不再生成官兵/附身**；玩家整备（军团指令·扎营可加固）就绪后与黄巾信使 interact（trg_s02_raid_start_command，门控 s02CampLaid && !s02RaidFight）→ dialogue.s02.raidStart 选项「开战/再等等」→ 提交 story.s02.raid.prepare（s02RaidFight 开战标记，兵池/读档恢复门控依赖它）+ 生成 S02-raid-legion + joined 附身/independent 援军对话——开战链原样后移 | quests.json campComplete/raidStartCommand；triggers.json trg_s02_raid_start_command；dialogues.json dialogue.s02.raidStart；library npc.s02_messenger prompt |
| **头顶元素门控** | 倒计时条**仅 boss 级**（isBoss，狼王/傅燮等）。演化三步：①2026-12-04 裁定「普通单位默认头顶干净，选中或剧情 NPC 才显名字」；②2026-12-05 裁定「近战 2 倍内显名字+血条」（平方距离判定 + 离屏缓存位图）；③**2026-12-05 最终裁定「NPC 名称+血条常显，去掉近距显示」**——所有非玩家非 boss 非选中单位走离屏缓存头顶 UI 常显（失效键=名字|hp|maxHp|颜色，每帧一次 drawImage 零 fillText）；boss/选中走原路径；玩家血条沿用战斗态。isNearPlayer 注入链已删除 | `EntityRenderer2D` 主流程门控（useOverheadCache 分支）+ _renderOverheadCache（WeakMap per-entity 位图缓存）；`BaseGameScenePresentation`（isNearPlayer 注入删除） |
| **箭塔（守城工事）** | 军团面板第 6 指令「箭塔」→ 待选目标右键点地 → `startConstruction('tower')`（buildTime 8 / footprint 34 / attackRange 260 / damage 6 / interval 1.6s）→ 士兵环绕施工 → 完成回调分流 `registerTower` → `updateTowers` 每帧对射程内最近敌军即时结算伤害（combatSystem.applyDamage）+ onTowerShoot 木箭抛射（SkillEffects projectiles，纯表现）。**塔是逻辑工程物**（无实体，`_drawConstructions` 自绘木塔造型）；**位置全链世界坐标**（右键取点→AI goal→自绘→射击同系，与 campArmy 的局部坐标契约不同） | `ArmyCommandSystem`（ARMY_CONSTRUCTION_DEFS.tower / registerTower / updateTowers）；`SceneArmyCommandFlow` onTowerShoot 注入；`S02ArmyRescueFlow` _issueArmyCommand/_handlePendingCommand/_buildTowerAt + campArmy 回调 tower 分流；`ArmyProject.ARMY_STRATEGIC_COMMANDS` |
| **军队缺省驻守化** | ①**引擎缺省预设 escort→hold**（2026-12-04 用户裁定「黄巾军应该静止待在原地」）：未声明 defaultStance 的剧情军（army.s02.yellow80 等）开战即**原地驻守**，不再缺省跟随玩家（附身武将）四处走动；显式声明 `defaultStance: 'escort'` 才跟随（`SceneArmyCommandFlow._applyArmyDefaultStances` 门控同步反转：`hasArmyPreset` 判已设）。②**direct drive 整体废除**（2026-12-04 用户裁定「键盘 WASD 和手柄摇杆都不要直接控制军队移动，都通过命令控制」）：WASD/摇杆**永远驱动玩家本体**，军队移动一律走命令——右键语义化意图（orderIntent）/军团面板战略指令/移动选点（orderMove）；`handleDriveInput/isArmyDriveActive/endArmyDrive/_isDriveSuppressed/_isDriveExempt/setHudVisibleProvider/_driveUnitIds` 及 MovementSystem 接管调用全部移除 | `MovementSystem`（接管调用删除）；`ArmyCommandSystem`（驾驶机制整段删除）；`SceneArmyCommandFlow.attach`（setHudVisibleProvider/armyCommandSystem 注入删除）；测试「军队直接驾驶」describe 删除 |
| **三层地图军团/城池操作入口统一** | 2026-12-05 用户裁定「同一套数据的不同操作入口」：①**大地图**点军团旗→与城池同款指令环（进攻/防守/运输/移动/扎营+部署，经 onCommand 走权威命令网关）；围城军团保留详情浮层（围城期指令锁定，战报+亲自介入）；②**中地图**（Minimap 扩展态）新增点击命中——渲染时记录标记热区（军团旗 14px＞城池节点 10px＞场景锚点 8px）→ `onWorldMarkerClick` → 打开大地图并 `selectMarkerById(kind, id)` 居中选中（复用大地图全套操作）；③**场景**军团面板打开（G 键/徽章点击）→ Minimap 自动展开（`expanded=true`）方便操作 | `WorldMapPanel`（army 点击分支 + selectMarkerById 居中选中）；`Minimap`（_worldMarkerHits 热区 + handleClick 命中 + onWorldMarkerClick）；`ScenePanelLayout`（onWorldMarkerClick 注入）；`S02ArmyRescueFlow`（toggleArmyList/onBadgeClick 联动展开） |
| **知名武将来投（施粥感化阈值）** | 2026-12-05 用户裁定「早期黄巾信众中的知名武将，招募几个；转化时直接转化为武将并提供对白」，**2026-12-06 二次裁定：周仓移出 S02（放到后续章节）、阈值前移为 10/20**——施粥感化计数第 **10/20** 人时**廖化/裴元绍**各来投一名：转化即武将实体（新 enemy 定义，stats 强于信众）入编军团（复用 _enlistBeliever：deactivateAI + admitSoldier 把关 + hold 驻守）+ **入将领层**（_generals 按放置点前缀 `S02-hero-recruit-` 扫描军团实体）+ 播单节点对白（dialogue.s02.hero.*）；事实入档（story.s02.hero.*.joined）读档由 placement spawnWhen 投影恢复实体 + 周期补扫入编，对白只在转化时刻播一次；周仓对白（道场力士运粮版）与定义保留思路，后续章节再启用 | `S02RitualFlow`（S02_HERO_RECRUITS + _checkHeroRecruits，挂在 _afterRitualAction recruit 分支）；library.json enemy 定义（廖化/裴元绍）；S02.json placement（独立 group 幂等 spawn）；commands.json 事实；dialogues.json 对白；`S02ArmyRescueFlow._generals` 武将段 + _sweepUnenlistedRecruits 扩前缀 |
| **乞讨孩童入教** | 2026-12-05 用户裁定「乞讨孩童也要可以转化为黄巾众」，**2026-12-06 最终裁定「孩童招入教中只是施粥发剑中的一个特殊情况」**——无独立 E 键交互（原 S02-binding-beggar-child 绑定/trg_s02_beggar_join 触发器/s02.beggar.join 注册/独立对白整链删除）：**首碗自动转化**（旁白「递给排在最前的孩子」即入教叙事——`_joinBeggarChild()`：fact 成功后提交 → 改名「黄巾小信众」双写 entity.name+NameComponent → 入编 hold → 旁白提示）；军团满员缺位时**随后续发放自动补招**（_afterRitualAction 幂等重试）；入将领层（第一个转化为黄巾小信众，留作将来成长为名将）；读档由周期补扫按 s02BeggarJoined 事实恢复入编 | `S02RitualFlow._joinBeggarChild`（首碗分支 + _afterRitualAction 补招）；commands.json story.s02.beggar.joined；补扫孩童分支 |
| **扎营解锁（第一场战斗后）** | 2026-12-05 用户裁定「s02 第一场战斗后才允许使用扎营按钮」：起事确认（`s02RevoltConfirmed`，县兵问罪战胜）前军团面板「扎营」按钮**置灰**（getArmyInfo 覆写 stances.camp.disabled）+ `_issueArmyCommand('camp')` 兜底拒绝（tip「尚未起事，还无处安营扎寨」） | `S02ArmyRescueFlow` LegionPanel getArmyInfo + _issueArmyCommand camp 分支 |
| **战后招募计入先募** | 2026-12-05 用户裁定「第一场战斗后再次招募士兵时，之前招募的也算；已超过就直接旁边提示并完成任务」：招众旗交互触发器（trg_s02_recruit_yellow/guard）改**双 branch**——信众数 `story.s02Believers >= 80/20`（ExpressionEngine 展开式比较 `{op:'>=',left:{var},right}`）时只提交 recruit fact（含 s02RecruitDone=true）+ `showTip`「已经招募到足够的人手」（玩家头顶飘字）+ 起事链，**跳过出兵**（scenario.command recruit + spawnPlacements 剧情军）；不够数走原链出兵 | triggers.json trg_s02_recruit_yellow/guard 双分支 + showTip 步骤 |
| **钱包口径 + 货币拾取直入** | 2026-12-05 用户裁定五条：①**铜钱掉落不是剑**（currency.copper 曾挂铁剑占位图）——定义去 imageId，地面掉落走 ItemSpriteRenderer.drawCopperCoin（方孔铜钱代码绘制）、物品栏遗留条目走 ItemIconRenderer.drawSingleCoin；②**E 拾取不了=输入顺序 bug**——空间交互绑定（scene-trigger-interact）曾先于地面物品拾取（scene-input-pickup）消费 E，掉落堆在施粥桌/招众旗绑定圈内永远捡不了，已对调顺序（拾取无焦点候选时返回 false，绑定照常消费，零回归）；③**currency 拾取直入个人钱包**——ItemLifecycleService._preparePickup 对 definition.type==='currency' 分流：stats.gold += 数量不占物品栏（投影扣量/移除复用现有 finalize 链，item.picked 事件照发）；④**文案口径**——个人钱包=背包「铜钱」行（stats.gold），军团账本=「军粮」（resource.food ledgerLabel）/「军饷」（currency.copper ledgerLabel），资源读数（SceneStatusBadgesView 硬编码）、征兵文案、军营存粮面板（CampStockContainerAdapter）同步改名；同单位不同钱包；⑤**背包入仓**——粮仓交互（trg_s02_camp_granary）先执行 s02.warehouse.deposit 再开面板：个人钱包铜钱 + 物品栏粮食一次性转入军团账本（depositToWarehouse，tip 报「军粮+N 军饷+N」），入仓是军团军粮/军饷的来源补充方式 | `ItemSpriteRenderer/ItemIconRenderer`（铜钱画法）；`SceneInputFlow` PICKUP 顺序；`ItemLifecycleService` currency 分流；`library.json` ledgerLabel；`SceneStatusBadgesView/CampStockContainerAdapter/S02ArmyRescueFlow` 文案；triggers.json + `SanguoDomainCommandFacade` s02.warehouse.deposit + `S02ArmyRescueFlow.depositToWarehouse` |
| **E 键只一个意思 + 扎营桌变招兵旗** | 2026-12-05 用户裁定两条：①**E 键不再弹多候选选择菜单**——多绑定重叠（施粥桌+孩童+招兵旗）时曾弹「选择交互」列表，改为直接执行排序最优候选（interactionPriority > activePrompt > distance）：`SceneTriggerBindingSystem.handleInteract` 删 onInteractChoices 弹窗路径（onInteractChoices 注入与 executeInteractBinding 死代码一并清理；interactionChoiceView 组件保留——消耗品选择列表仍用）；施粥发剑绑定保留（E 直接施粥，不再「选择」）。②**扎营时桌子变成旗杆并直接招人**——扎营完成回调（campArmy onConstructionComplete camp 分支）`tombstonePlacement('S02-porridge-table')` 桌退场（读档不复活），原位立招兵旗 placement S02-recruit-banner（新 item story.s02.recruit_banner 复用 s09.flag.warrior 图，spawnWhen s02CampLaid）+ 两条桌位旗招募绑定（activeWhen s02CampLaid && 阵营事实，triggerId 复用 trg_s02_recruit_yellow/guard）；两招募触发器加第三分支（s02RecruitDone → showTip「已经招募到足够的人手」）——招募完成后按旗也有反馈 | `SceneTriggerBindingSystem`（E 直执行 + 死代码清理）；`BaseGameSceneSetup`（删 onInteractChoices 注入）；`S02ArmyRescueFlow.campArmy`（桌 tombstone）；S02.json（旗 placement + 两绑定）；library.json（recruit_banner item）；triggers.json（done-tip 分支） |
| **E 顺序终裁 + 信众驻守原地** | 2026-12-05 用户第三次裁定（前一轮「拾取优先于绑定」回归：玩家看顶部「按 E 施粥发剑」提示按 E 无反应——被拾取路径消费）：①**绑定优先 + 脚下豁免**——scene-trigger-interact 恢复先于 scene-input-pickup，`shouldYieldToNearPickup()`（拾取焦点候选 <40px 贴身，比任何绑定 radius 都近）时绑定让位给拾取；②**信众不应自动走向张角**——根因=亲卫指挥条数字键 1-5 切档（**1=跟随 escort**）静默无提示，误触后名册档位 escort → syncRoster 全员对齐 escort → 姿态机走向武将，读档 restore（stanceChosen=true）保留 escort 一直生效；修复=`registerUnit` 组件缺省 assault→**hold**（与 §13⑤/§17 防守化收敛一致）+ **切档即屏幕反馈**（「军团档位：跟随。」tip，误触立刻可见，按 3=防守即恢复驻守） | `SceneInputFlow`（PICKUP 顺序终态）；`SceneWorldInteraction.shouldYieldToNearPickup`；`ArmyCommandSystem.registerUnit`（缺省 hold）；`SceneCompanionSquadFlow._handleHotkeys`（切档 tip） |
| **E 键归属终态：按键归绑定、左键点物归拾取** | 2026-12-06 用户第四次报障（E 仍没反应）——上一轮 40px 豁免的真缺陷：**掉落堆+绑定区重叠时豁免持续抢走 E**（掉落堆贴身捡不完/背包满失败仅通知栏一条，玩家感知=施粥按 E 没反应）。终态：**E 键（KEY_PRESS）永不让位**——横幅「按 E 施粥发剑」所见即所得；**左键点击命中掉落物**（点击点 40px 内有可拾取物，POINTER_DOWN 且带 world）才让位给拾取——点击是精确指向、按键是区域提示，语义不冲突 | `SceneWorldInteraction.shouldYieldToNearPickup(event)`（按键恒 false + 左键 world 命中判定）；`SceneInputFlow`（传 event） |
| **对话跳过：一键跳过全链** | 2026-12-05 加跳过按钮（通用能力：canSkipDialogue/skipDialogue——抉择节点与在途 choice 禁跳，endDialogue 照发 dialogueEnd 推进任务链；对话框右上角徽章，框外热区独立判定，禁用态置灰）。**2026-12-06 用户裁定「跳过键应跳过全部对话，而不是一句两句」**——开场对话链逐段编排（一段 dialogueEnd 后触发器接下一段），单次跳过只跳一段：skipDialogue 置 **6 秒跳过会话窗口**（`_skipAllUntil`），窗口内后续 startDialogue 全部「开始即结束」——链的 fact/生成副作用照常推进、UI 不弹；onEnd **微任务延迟触发**（触发器/场景监听在 startDialogue 返回后才注册，同步 endDialogue 会抢前跑完导致链步骤永挂）；**含选项节点的对话不秒过**（抉择必须玩家做，绕过会卡死分支链）且窗口就此关闭 | `DialogueSystem`（_skipAllUntil 窗口 + startDialogue 秒过分支 + skipDialogue 置窗） |
| **指挥条去数字热键 + 亲卫栏不自动弹** | 2026-12-05 用户第四次裁定（紧接上条根因）：①**亲卫指挥条不再关联数字键 1-5**——`_handleHotkeys`/`STANCE_HOTKEYS`/`_prevHotkeys` 整链移除，档位切换只剩指挥条/军团面板**点选**（误触源消灭；上一条的切档 tip 随方法一并移除）；②**亲卫栏不自动打开**——面板可见性只由手动开关决定（`visible = _hudUserShown`）：亲卫队按钮（F）/面板 ✕ 手动开合，删除「有亲卫即自动弹出 + 对话抑制」的合并逻辑（`_hudUserHidden` 字段一并清理） | `SceneCompanionSquadFlow`（_handleHotkeys 链删除 + update 可见性收敛 + _hudUserHidden 清理） |
| **头顶 UI 收敛：道具豁免 + NPC 常显** | 2026-12-05 用户第五次裁定：①**NPC 名称+血条常显**（去掉近距显示门控，isNearPlayer 注入链删除）——非玩家/非 boss/非选中单位走离屏缓存常显；②**道具物品不需要血条与名称**（prop：锅/桌/车/罐等场景静物）与资源节点不进头顶 UI，落到原路径自然无名字；③**扎营可攻击工事（building：营栅/营门/箭塔建筑实体）保留**名称+血条（箭塔是逻辑工程物无实体不受影响，由 _drawConstructions 自绘）；④信众驻守自愈：读档 escort 一律降 hold（跟随档不跨存档持久化——旧档 escort 多为无提示时代误触残留）+ 战后 resetSquadsToEscort 对 hold 成员保留驻点（无驻点就地落定），不再无差别 post=null；⑤施粥判定半径 76→120（绑定 radius 同步——玩家站锅/棚视觉区但超旧半径时横幅不显示、step 判 notNearRitualSite，表现为按 E 无反应） | `EntityRenderer2D`（useOverheadCache 排除 prop/resourceNode）；`CompanionSquadSystem.restore`（escort 降档）；`ArmyCommandSystem.resetSquadsToEscort`（hold 驻点保留）；`S02RitualFlow` RELIEF_TABLE_RADIUS + S02.json 绑定 radius |
| **指挥条阵型按钮 + 兵种克制/阵型加成** | 2026-12-06 用户裁定：指挥条五档按钮下**增一排阵型按钮**控制 NPC 站位，并落兵种相克与加成；同日追加裁定「鱼鳞/圆阵/列阵也要加上；选择阵型时士兵要真的移动起来组成阵型」。①**七阵型**：方阵（原网格基准）/列阵（宽横列，上限 24 列折行）/锋矢（前窄后宽，锥形）/鹤翼（两翼前伸中军靠后）/鱼鳞（层叠错半格密网）/圆阵（环形逐圈外扩）/雁行（斜线梯次）——`ARMY_FORMATIONS`（UnitCombatModifiers 纯模块，CompanionSquadSystem 零依赖可引用）；形状生成在 `ArmyCommandSystem._formationPoints`（局部 {d 前向深度, w 侧向偏移} → 按阵型朝向旋转；朝向=行军方向/主将面向，默认 down 时方阵与旧网格逐点一致）。②**切阵即整队变形**：`setFormation` 档位实际变化时调 `_reformFormation`——玩家军团留守档（hold）单位以全军质心为阵心走向新阵型点（goal+post 同步，到达即驻新位、脱战回归对齐新阵；搬运/施工/接敌行军中不打扰）；跟随档（escort）由 `_escortFollowPoint` 每帧重算自然展开新阵。③**兵种自动站位排序倒挂修复**：原实现近战（rank 0）配投影最小槽位=后排，与「近战前排、远程后排」注释/规格 §14 相反——改为 `slotOrder[count-1-rank]`（近战取投影最大=前排）。④**阵型档位链**：CompanionListPanel 阵型条（commandBar 部件同宽紧随其下，七按钮自适应字号，active 金框，**hover 提示**=名称+攻防倍率（resolveFormationCombat 实时取，改表不漂移）+定位说明（ARMY_FORMATIONS.tip 单源），按钮上方优先/越顶改下方）→ `CompanionSquadSystem.setFormation`（玩家档，**运行时态不入档**，读档回方阵）→ `SceneCompanionSquadFlow._forwardFormation`（对比转发，与 _forwardStance 同式）→ `ArmyCommandSystem.setFormation`。⑤**克制（P4b 最小版）**：`UnitCombatModifiers.resolveCounterMultiplier`——骑兵压制非骑兵 1.25、唯一例外枪兵反骑（骑→枪 0.8、枪→骑 1.3），同类 1.0、表外 1.0；`CombatSystem.calculateDamage` 末尾乘算（下限 1）。⑥**阵型加成**：`DEFAULT_FORMATION_COMBAT`——列阵 防1.1、锋矢 攻1.15/防0.95、鹤翼 攻1.12/防0.90、鱼鳞 防1.15、圆阵 防1.25（机动代价不进乘算）、雁行 攻1.1、方阵 1.0；攻方取 attack、守方取 defense，与克制连乘。⑦**画像接线**：`combatSystem.setUnitCombatProfileProvider`（装配层注入）——编组单位由 `ArmyCommandSystem.getCombatProfile`（兵种声明+当前阵型），未编组回退 squadMember/entity.unitClass 或攻击距离推断；`EntityFactory.createEnemy` 注入 `entity.unitClass`（enemy 定义可声明 cavalry/spear） | `UnitCombatModifiers.js`（新，纯函数：克制表/阵型加成/ARMY_FORMATIONS）；`ArmyCommandSystem`（ARMY_FORMATIONS 再导出/FORMATION_SHAPES 七形状/rotateFormationOffset/setFormation+切阵变形 _reformFormation/getCombatProfile/_formationPoints 重写+倒挂修正）；`CombatSystem`（provider+`_resolveClassMultiplier`）；`EntityFactory`（unitClass 注入）；`SceneGameplaySystemAssembler`（provider 接线）；`CompanionSquadSystem`（formation 档位）；`SceneCompanionSquadFlow`（_forwardFormation）；`CompanionListPanel`（_drawFormationBar/_formationBarRect/_gridTop 让位） |
| **大地图移动命令十字选点** | 2026-12-06 用户裁定：中/大地图的移动命令生成**目标十字标识**，允许移到任意可移动位置——鼠标跟随光标**右键确认**、摇杆推移**A 确认**（B 取消）、安卓手指**直接点位置确认**。大地图落地（中地图保持「点标记跳大地图」，自然获得同能力）：指令环点「移动」→ `_beginMoveCrosshair`（标识落在军团旗当前位置）→ 选点模式：①鼠标标识跟随光标（触摸态不跟随）、右键松开沿确认；②触屏拖动仍平移地图、点按=确认该位置（按钮优先，✕/缩放可用）；③左摇杆推标识（420px/s，屏幕系换算世界坐标）、A/B 确认取消；④拖拽/滚轮缩放照常（缩放时标识钉世界点）；⑤按住候选不进标记/指令环（防误选）。**确认才走权威链**（unit.order→issueOrder）：节点 320 吸附/不可达由领域层判定，拒绝码映射中文浮条（noPath/unknownNode/siegeInProgress/BATTLE_ACTIVE…，底部居中 2.4s 自消退）；确认后选点态与选择同清（瞬态原则）。四选确认框存在时选点让位（模态优先） | `WorldMapPanel`（_crosshair/_mapToast 状态 + _handleCrosshairInput/_confirmMoveCrosshair/_screenToWorld/_clampWorld/_renderMoveCrosshair/_drawMapHint + handleInput 签名加 gamepad + 快速点击分支 + 按住候选守卫 + close/_selectMarker 清理）；`handleModalInput`（gamepad 参数既有透传，无需改动） |
| **战场信息弹窗（军团战斗态势总览）** | 2026-12-07 用户裁定：军团战斗时显示当前战场**敌我双方战力/兵力/将领存活**，弹窗样式类似属性信息弹窗（EntityInspectPanel 深底圆角条目化），显示在**游戏画面中上部**（贴顶居中，UI 编辑器「battle-info」条目可编辑位置宽度）。显示时机与「军团战斗中」徽章同口径（`combatSystem.isInCombat() && hasAliveUnits()`，由 `renderCombatStateUI` 每帧 setVisible 驱动，脱战自动隐藏）。**数据口径**（`BattleInfoAdapter.buildBattleSnapshot` 纯函数聚合，面板 250ms TTL 缓存防逐帧全量扫描）：①我方兵力=军团存活成员数（squadMember.armyId=军团 id，1 人=1 兵力，含入编武将——与 countAliveLegion 一致）；敌方兵力=场上存活敌对实体数；②**战力公式=攻击×2+防御+生命÷10**（实时战力口径；阵型/克制加成已在实际伤害结算生效不重复计）；阵营判定复用 `resolveMarkerRelation` 单源（SceneHudUpdater 导出）；③将领三态 alive/downed/dead——我方=getLegionGenerals 实体列表（附身含玩家，无 squadMember 者战力补录），敌方=敌对且 isGeneralEntity（isBoss/boss 标签）；无将领显示「无将领」 | `BattleInfoAdapter.js`（新，纯函数：buildBattleSnapshot/entityBattlePower/entityDisplayName/generalState）；`BattleInfoPanel.js`（新，UIElement： setVisible/_pullSnapshot/态势行/将领流式折行）；`SceneHudUpdater`（resolveMarkerRelation/isGeneralEntity 加 export）；`ScenePanelLayout`（创建 battleInfoPanel + 快照装配 + battle-info 槽位提供器）；`SceneRenderPipeline`（modalLayers 加渲染通道 + renderCombatStateUI 驱动 setVisible）；`BattleInfoAdapter.test.js`（口径/公式/将领三态单测） |
| **路牌驿站（巫师3式传送）** | 2026-12-07 用户裁定：①**没真实到达过的地方不能传送**——传送点=路牌驿站（光圈旁插旗帜：旗杆+红三角旗，马车车站观感）；②**走进路牌范围=发现**（`storyState.travel.discovered[checkpointId] = {name, sceneId, toSceneId, anchor, discoveredAt}` 入档，战斗中不点亮，幂等）；③**E 在路牌上**：存在其他已发现路牌 → 打开传送菜单（TravelMenuPanel 模态列表，只列已发现地标）选目的地直达（`teleportToChunk` 落点=目的路牌旗帜旁 fadeBlack），**无目的地时回落原剧情链**（S02 首次「随军南下广宗」直达不受影响）。**数据载体**：绑定 travel 元数据扩展 `{checkpoint, checkpointName, fromSceneId, toSceneId}`（checkpoint=跨场景唯一 id）；S02 路牌 s02.camp（荒村营地）/S09 新增路牌 s09.guangzong.camp（南侧入口旁 zone+binding+兜底 trigger）。战斗中传送点不显示不触发不发现（既有口径不变）；旧档零迁移（无 travel 字段=菜单空，剧情链照常） | `SceneTriggerBindingSystem`（onTravelDiscover/onTravelMenuOpen 回调 + _updateTravelDiscovery 发现检测 + handleInteract/_maybeOpenTravelMenu E 分流 + anchors 加 flag 字段）；`TravelMenuPanel.js`（新，模态列表：open/handleInput/render）；`SceneRenderPipeline`（modalLayers 加渲染通道 + _renderTravelFlagpole 旗帜）；`BaseGameSceneSetup`（_setupTravelCheckpoints 接线 + _handleTravelDiscover/_handleTravelMenuOpen/_travelToCheckpoint/_ensureTravelMenuPanel）；`SanguoSceneLifecycleCoordinator`（handleModalInput 加 travelMenuPanel 分支）；`S02.json`（binding travel 元数据）+ `S09.json`（S09-zone-travel-camp + S09-binding-travel-camp）+ `triggers.json`（兜底提示） |
| **术语口径：城池/要塞/关隘/营地统称「据点」** | 2026-12-10 用户裁定：城池、要塞、关隘、营地以后都简称**城池**或**据点**（文案/注释/规则文档统一用此口径）。NPC 头顶名称后缀所属势力（`FACTION_LABELS`：yellow_turban=黄巾军 / han_government=官军 / player_faction=自建势力，映射外不显示）。**玩家死亡/受伤回归口径**：本体受伤或阵亡，战斗结束后无论胜负都正常复活，回归**最近一次所在的据点**（`storyState.lastSettlementCampId` 随玩家所在场景的已注册营地 1s 幂等记录，复活链 DataDrivenPrologueScene.resolvePlayerRespawnPosition 优先消费） | `EntityRenderer2D`（FACTION_LABELS + overhead 名称后缀，缓存键含势力后缀）；`SanguoSceneLifecycleCoordinator`（lastSettlementCampId 记录）；`DataDrivenPrologueScene.resolvePlayerRespawnPosition`（最近据点优先） |
