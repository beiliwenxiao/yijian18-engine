# 模块 3：军团与亲卫队体系（定稿 v2.5）

> 状态：**定稿 v2.5（2026-11-25 锁定；同日补充裁定：传令官取消、功能并入军团操作按钮；「副将」概念取消、即亲卫队队员）**——全文以「军团与亲卫队一体模型」为唯一口径（决策记录见 [decisions.md](decisions.md) P27/P28）。历史修订（v1/v2.0~v2.4）不再保留在正文；任何与旧口径（独立随行小队、从军团抽人、接管=临时将令身份）冲突的表述一律以本文件为准。
> 归属：[军需—配给—押运—军团体系总纲](spec.md) 模块 3
> 用户拍板要点：①玩家可有多支军团，亲卫队仅一支；军团 = 主将 ×1 + 亲卫队 + 兵种部队数值；亲卫队可独立成军团，也可扩展自身军团；②兵种部队既有数值、战斗时也出兵，但分批/代表制出实体；③接管 = 操作权由将领移交给玩家，玩家带该将领亲卫队打 ARPG；两种操作作用于**同一套军团数据**；④军团操作按钮（多军团切换 + ARPG 场景内军团级指令）+ 中/大地图视线可见军团右键下令；⑤只有亲卫队的军团显示「亲卫队 20/30 + 其他兵种 0」。

---

## 1. 核心概念

| 概念 | 定义 |
|---|---|
| **军团** | 玩家/将领名下的作战单位 = **主将 ×1 + 亲卫队（贴身实体小队）+ 兵种部队数值**。统一称「武装单位」的还有城池/关卡/军营（kind 四类，见 §3.1） |
| **亲卫队** | 主将的贴身实体小队（0~100 人），**军团的组成部分**（不是独立抽调的小队）；可独立成军团，也可扩展自身军团。每名将领都有自己的亲卫队（D31）；**玩家自己的亲卫队仅一支**。亲卫队里任何队员都可被玩家切换操控，但无亲卫队指挥权、只控自己（D30：此时主将交 AI、按亲卫队当前档位行动）；**不设「副将」独立概念** |
| **兵种部队** | 军团中除亲卫队外的部队数值（轻骑兵/重骑兵/轻步兵/重步兵/弓箭兵等，**可全 0**）；既有数值、战斗时也出兵，但**分批/代表制**出实体，不是全部一次出 |
| **主将** | 每军团唯一；拥有亲卫队控制权；极简光环（无养成）；一律下场参战（模块 5 §3.3） |
| **接管** | **操作权转移**：把军团操作权由该军团将领直接移交给玩家（不限玩家自己的军团，附身剧情同此）；玩家带着该将领的亲卫队打 ARPG |
| **军团操作按钮** | HUD 军团按钮：多支军团切换（编组/补兵/下令），**ARPG 场景内同样可用**——玩家不脱离战斗即可对所在军团下移动/扎营/运输等军团级指令，与未接管时的自动化指令**作用于同一套军团数据** |
| **多军团** | 玩家可拥有多支军团，可在不同城市/城池（类英雄无敌），同一玩家操作：军团操作按钮切换 + 中/大地图对视线可见军团**右键直接下令**（移动/驻扎/进攻） |

**兵力显示**：只有亲卫队的军团显示「玩家的某某军团」——亲卫队 **20/30**（当前/上限），轻骑兵 0、重骑兵 0、轻步兵 0、重步兵 0、弓箭兵 0（或统一折叠为「**其他兵种**」）。

**两层的分界线**：不再是「是否贴身」，而是**操作权归属**——
- 层级一（军团级）：未接管时操作权在军团将领手上，玩家经多军团按钮/右键/城池卡下**自动化指令**（进攻/防守/运输/移动/扎营 + 战前部署），下完自动执行，玩家可离场；
- 层级二（ARPG 级）：接管后操作权整体移交玩家，玩家带该军团主将的亲卫队打 ARPG（五档 + 将令），并可经军团操作按钮对**同一军团**下层级的自动化指令；
- 玩家未接管的其余军团仍按层级一自动执行。

---

## 2. 与现有系统的关系（复用判断）

| 现有系统 | 关系 |
|---|---|
| `ArmyCommandSystem`（姿态/阵型偏移/命令倒计时/搬运） | **复用内核，砍玩家编组 UI**：阵型偏移/倒计时照旧驱动士兵；`ARMY_SELECTION_SLOTS`/`SQUAD_SELECTION_CYCLE` 选择槽循环与 `squadPresets` 作废（P27）——指令只对整军下达 |
| `STANCE_PROFILES` 8 姿态 | **复用**：玩家 5 档映射 escort→跟随、assault→进攻、hold→防守、charge（新）→冲锋、retreat→撤退；其余 4 档保留给剧情（rescue）/守城 AI（garrison）等 |
| S02 剧情命令先例（`army.march`/`army.camp` 下发后自动执行） | **就是层级一的原型**——从"剧情专用"泛化为"玩家可下"，执行模型不变 |
| `SceneArmyCommandFlow`（单位注册/开战检测） | **原样复用**，亲卫队就是它注册的单位子集 |
| `BattleSystem` INTERVENE/OBSERVE（`filterEffectAmount` 已实现"在场才造成伤害"） | **复用**：玩家实体在战场则 INTERVENE，不在则纯 OBSERVE 自动结算，不需要玩家选择 |
| `CityWarSystem` / `BattlefieldRuntimeSystem.evaluateOutcome` | **原样复用**（自动结算链） |
| `CityPanel` 城池卡攻击/输送（模块 7） | **保留，升级为层级一主入口** |

**指令数据驱动**：`game.project.json.armyOrders` 五条战略指令 → 各自落到既有的 `startMarch`/`applyStance`/`startConstruction(camp)`/`convoy`（模块 2）/城池战（`CityWarSystem`）；布阵归战前部署（`army.deploy.commit`），不占战略指令位。

---

## 3. 军团（层级一：武装单位与自动化指令）

### 3.1 武装单位数据模型（`blackboard.armyStates` 统一表）

```jsonc
{
  "id": "army.player.main",                 // 军团/城池驻军/关卡守军/军营
  "kind": "army",                           // army | city | pass | camp
  "factionId": "yellow_turban",
  "ownerHeroId": "hero.zhangjiao",          // 主将（军团归属将领；极简光环，无养成）
  "sceneId": "S11",                         // 所在场景锚点（多军团可分布在不同城池）
  "position": { "x": 1200, "y": 800 },
  "guardSquad": {                           // 亲卫队（军团组成部分，P28）
    "current": 100, "cap": 100,             // 显示「亲卫队 20/30」
    "unitIds": ["u.guard_1", "..."],        // 进场景才展开实体，≤100（10×10 网格）
    "stance": "escort",                     // 五档之一（见 §4.2）
    "morale": 72,                           // 亲卫层士气（与军团层独立，见 §4.4）
    "moraleLedger": {                       // 士气台账（可审计、读档幂等）
      "lastRestDay": 12,
      "lossThisFight": 0,
      "lastBattleId": "battle.s11.03"
    }
  },
  "troops": {                               // 兵种部队数值（可全 0；战斗时出兵，分批/代表制出实体）
    "lightCavalry": 2000, "heavyCavalry": 0,
    "lightInfantry": 0, "heavyInfantry": 0, "archer": 0
  },
  "formationId": "formation.s11.line",      // 当前阵法（部署类，战中锁死）
  "deployment": {                           // 战前部署默认值（入口①大地图设默认、入口②战场 PRE_BATTLE 临时覆盖并勾选回写；接战后一律不可改，见 §3.2）
    "committed": true,
    "committedAt": 1720000000,
    "troops": { "spear": 6, "archer": 4 },  // 可选；空则取军团现有 troops
    "formationId": "formation.s11.line",
    "commanderSlot": "mid"                  // 主将下场位置 front | mid | rear
  },
  "order": {                                // 当前战略指令（五条之一）
    "type": "attack",                       // attack | defend | transport | move | camp
    "target": { "kind": "city", "id": "city.s12_xiacuyang" },
    "issuedDay": 3
  },
  "morale": 80,                             // 军团层士气（与亲卫层独立，见 §4.4）
  "supply": { "food": 120, "days": 6 }
}
```

玩家侧（`storyState`）：

```jsonc
"ownedArmyIds": ["army.player.main", "..."],  // 玩家名下军团（可多支，可在不同城池）
"currentArmyId": "army.player.main",          // 当前操控军团指针（多军团按钮切换写这里）
"playerRank": {                               // 官职（影响亲卫上限）——阶梯见 decisions §2-P1
  "rankId": "rank.xiaowei", "title": "校尉",
  "value": 35, "kind": "post"                 // 0~100；只有军职一条轨，无爵位维度
},
"armyPool": { "replenishFrom": ["city.guangzong", "camp.main"] }
// 玩家统兵 = 名下各军团 troops 之和（派生值，不单独存储）；上限 = 亲卫上限 × 100（P1e，满值 10000）
```

- **城池本体**仍在 `cityStates`（模块 7 不动）；城池被攻打/出征时以 `kind:'city'` 的 ArmyState 参与层级一（驻军 = troops）。
- **关卡 pass**：隘口/城门类咽喉点，`defend` 时封锁通路；被打下则通行权易主。
- **军营 camp**：驻扎点，`camp` 指令的落点；玩家寨子就是一座军营。

### 3.2 指令分类（部署 / 战略 / 将令）→ 执行落点

**部署类战中锁死，战略指令只在非战斗时能改，将令只有接管身份能下**。

| 类别 | 内容 | 下达时机 | 战中能否改 | 下令身份 | 落点 |
|---|---|---|---|---|---|
| **部署类（接战锁死）** | 兵种构成 `troops`、军团阵型/布阵 `formationId` + `rows`、主将位置 `deployment.commanderSlot` | 两处入口：①大地图非战斗状态（设默认值）②进战场 `PRE_BATTLE`（临时调整 + 可选回写默认） | **不能**（接战后任何身份） | 军团主将 / 大地图「战前部署」入口 / 战场 `PRE_BATTLE` 部署页 | ①`army.deploy.preview` / `army.deploy.commit`；②`army.deploy.temp { battleId, ..., setAsDefault? }`；锁口 `battle.deploy.lock` → `CombatModifierPipeline` 军阵层生效 |
| **战略指令（非战斗）** | **进攻** | 大地图、未接战 | 已接战不可改（改走撤退将令） | 玩家（层级一） | `startMarch` → 遭遇战 → `evaluateOutcome` → `CityWarSystem` 入档 |
| | **防守** | 同上 | 同上 | 玩家 | `applyStance('garrison')` + 关卡封锁标记 |
| | **运输** | 同上 | 同上 | 玩家 | 模块 2 `convoy.assemble/dispatch` |
| | **移动** | 同上 | 同上 | 玩家 | `startMarch`（模块 4 通路 A*） |
| | **扎营** | 同上 | 同上 | 玩家 | `startConstruction('camp')`（campBuff 既有） |
| **将令（战中）** | 姿态切换（进攻/防守/冲锋/撤退档）、集火目标、撤退（战术撤军） | 战斗中实时 | 能 | **仅「接管」身份** | `unit.battleOrder { kind }`，只影响本次战斗，**不写** `order` |

- **部署为什么锁死**：兵种/阵型/主将位置是"这场仗带着什么样的军队打"，战前定死才能让战前决策有分量；战中可改会被反复切阵法刷最优解。
- **将令为什么不写 `ArmyState.order`**：将令是"这一仗怎么打"的临阵指挥，战斗结束即失效；战略指令是"这支军团接下来做什么"，跨场景/跨日持续。
- **门控实现**：`unit.setFormation` / `army.deploy.commit` / `army.deploy.temp` 在 `DEPLOY_LOCKED` 期一律拒绝（`DEPLOYMENT_LOCKED`）；`unit.battleOrder` 校验"该战斗身份 === takeover（`'command'` 为兼容别名）"（模块 6 §3.6）。
- 布阵无"交战中切换 3s 硬直"——该设定随"部署锁死"作废。

### 3.3 自动执行循环（`StrategicAdvanceSystem`）

- 每 500ms 战略刻：沿通路推进 position → 检测遭遇（遇敌自动打）→ 补给扣减 → 到达判定 → fire `army.arrived`/`army.encounterResolved`。
- **玩家未锚定的军团**：战斗自动结算（抽象战果）。
- **玩家所在的军团**：接战即实体展开进入实时战斗（玩家带着亲卫队在场，在场即介入，见 §4.5）。
- 指令完成/失败都发事件（`army.orderCompleted` / `army.orderFailed`），由触发器接管剧情。

---

## 4. 亲卫队（军团组成部分，ARPG 时随玩家）

### 4.1 数据与上限

- 亲卫队 = 军团 `guardSquad`（§3.1）——**没有独立于军团的抽调动账**；招募/补员直接写入军团 `guardSquad`（当前/上限）。
- **亲卫上限** = ⌊(统率 + 官职) / 2⌋（P1：无基础项，各封顶 100 → 满值 100，恰合 10×10 网格）。
- **统率**来源：heroes 表 `commander.command` 字段；同时决定管理容量：1 点统率 = 可控 1 个武装单位（P1b，上限 100）。
- **官职阶梯**（P1c）：0 白身 / 5 伍长 / 10 什长 / 15 都伯 / 20 屯长 / 25 军侯 / 30 曲长 / 35 校尉 / 40 中郎将 / 45 牙门将 / 50 偏将军 / 55 裨将军 / 60 杂号将军 / 65 四安 / 70 四镇 / 75 四征 / 80 四方 / 85 卫将军 / 90 车骑 / 95 骠骑 / 100 大将军（唯一顶点）。
- **统兵上限** = 亲卫上限 × 100（1 亲卫 = 1 个百人队的尖兵代表；大地图自动战/抽象结算直接消费兵力数字，P1e）。
  > **2026-12-03 取代**：亲卫名额口径作废——可统兵 = (统率+官职)×50 为唯一上限，总兵力 = 在册 + 后备（1 名士兵 = 1 兵力），同屏上限 100 为技术约束，补位改从军团后备扣兵。见 `rules-archive/army-command-design.md` §15。
- **补位**：亲卫阵亡 → 按兵源优先级（`armyPool.replenishFrom`）扣 1 兵力 + 约 8 秒后从入场点跑入补位；城池被围/通路断 → 补充中断；兵源枯竭不补；战后满编重建（P1e）。
- **无分队**：前/中/后/左/右军概念彻底去除（P27）——跟随阵型用整体网格偏移（`FORMATION_SPACING` 既有算法，按 10×10 网格展开）。
- **性能边界**：100 实体同屏已验证可行（S13 城战规模）；实体进场景才展开（数值不占性能）。

### 4.2 五档指令（玩家唯一操作）

| 档 | 映射姿态 | 行为 |
|---|---|---|
| **跟随** | `escort` | 跟在玩家身后 2~3 身位，敌进警戒圈自动打（现状） |
| **进攻** | `assault` | 向玩家最近攻击目标/玩家目标推进接敌，自动打 |
| **防守** | `hold` | 原地驻守，敌进圈才打 |
| **冲锋** | `charge`（新） | 速 ×1.6 直扑最近敌群，4s 后自动转进攻 |
| **撤退** | `retreat` | 向玩家身后脱离，边撤边打（engageWhileMove 现有） |

- **自动战斗零微操**：索敌/攻击/击杀走现有 CombatSystem 链，玩家不逐个点人。
- **AI 兜底**：玩家不给指令时默认"跟随"；玩家倒地（plotDowned）时亲卫队自动转"防守"护主。

### 4.3 撤退与士气代价

- **军团级战术撤军**（层级一 `unit.order{order:'retreat'}`）**士气 -3**，参数 `tacticalRetreatMorale`（落点 `game.project.json.armyOrders`，P22 定为 3）。理由：必须低于逃亡首档 -5（模块 6 §5.4 逃亡阶梯 -5/-10/-15/-20/-25 → 封顶 -30），保持「战术撤军 -3 < 逃亡首档 -5 < 连续逃亡/战败阶梯」次序。
- **与逃亡的区别**：撤军是主动的战术退却（建制完整、回己方阵地、可再接管）；逃亡是溃逃（退出本场、不能再次接管、退回最近军营 + 部队交预演接管）。二者不同源、不同账，不双扣。
- **亲卫队五档撤退不额外扣士气**——即时操作，不是军团级撤退决策。

### 4.4 亲卫队士气（与军团层士气是两本独立的账）

| 项 | 规则 |
|---|---|
| 归属 | 军团 `guardSquad.morale`——**亲卫层**；军团层是 `blackboard.armyStates[].morale`。两层各自有初值、变动、恢复、下限，**互不自动传导** |
| 初值 | 新招募入亲卫 60；军团新建时取主将出身设定 |
| 变动 | 亲卫阵亡 **-2/人**（单场封顶 **-10**）；连续 **3 日未休整** -3/日；玩家亲自逃亡 **-5**；战斗胜利 **+5**；军营驻扎 **+2/日**（与休整叠加取高，不叠乘） |
| 恢复 | 休整 **+3/日**（`moraleLedger.lastRestDay` 保证同日不重复） |
| 上下限 | `clamp [5, 100]`（下限 5 防归零；`< 10` 触发下方惩罚） |
| 低士气惩罚 | `< 10` 时**锁定「防守」档**、拒绝「冲锋」档（HUD 冲锋按钮置灰），恢复 ≥10 解锁 |
| 镜像规则 | **玩家接管该军团时**，亲卫层 = 军团层（同一数值镜像显示、不独立扣减）；仅"支援他人"时亲卫层独立记账（模块 6 支援身份） |
| 入档 | `morale` 与 `moraleLedger` 一起入档；变动走幂等键（`lastBattleId` + 日序），读档不重复结算 |

### 4.5 "在场即介入"

- 玩家在战场场景 → 玩家实体参战（`filterEffectAmount` 自动放行玩家伤害）+ 亲卫队五档生效；**这就是全部的"玩家介入"**。
- 玩家不在 → 纯抽象结算（`evaluateOutcome`），战果入档发事件。
- **无模式选择 UI、无介入窗口**；`BattleSystem.selectMode` 按玩家是否在场自动定，不弹窗。
- 战场内细分身份（接管/支援/旁观）见 [模块 6](06-battle-plan-intervene.md) §3.6/§3.7；模块级接管（操作权转移）见 §7 `army.takeover`。

### 4.6 玩家倒地掉落（P8 定稿：鼓励穿戴、鼓励战斗）

| 规则 | 内容 |
|---|---|
| 触发 | 玩家**战斗倒地**瞬间（`plotDowned` 置位且非剧情豁免） |
| 掉落范围 | **背包内随机 1~3 件**装备或材料；**已穿戴装备不掉**（穿戴才安全）、钱包数字不掉 |
| 损耗 | **零损耗**（掉什么捡回什么，无 roll） |
| 归属 | 掉落物地面投影带 `ownerId`；本人/友方拾取无惩罚，敌方 NPC 拾取后归 NPC 临时持有 |
| 敌方拾取 | NPC「拾取」AI 行为（靠近 → 拾取 → 挂 `_carriedLoot`）；**击杀该 NPC 夺回其全部持有物**（走既有 lootTable → generateLoot 战利品链） |
| 恢复 | 玩家起立后回原地拾取剩余掉落；掉落物超时（默认 2 游戏日）消失 |
| 剧情豁免 | 剧情昏倒（S02 faint，`plotCause:'story'`）**不掉落** |

- 实现落点：倒地状态转换处挂 `inventory.dropAll`（随机抽 1~3 件、零损耗）→ `generateLoot` 地面掉落链 → NPC 拾取 AI；全程事件化（`player.downedDropped` / `npc.lootPicked` / `player.lootRecovered`）。

---

## 5. 状态机

### 5.1 军团（层级一）

```
IDLE（无指令，驻守）／任意战略态
  →(进入战场、未接战) PRE_BATTLE（战场内部署页可临时调整；勾"设为默认"回写军团默认值）
  →(接战 battle.deploy.lock) DEPLOY_LOCKED（兵种构成 / 军阵阵型 / 主将位置冻结；只受理将令）
      ├─ 接管身份：可将令（姿态切换 / 集火 / 撤退）
      └─ 支援/旁观：无指挥权，只可操作自己的亲卫（支援）或完全不可操作（旁观）
  →(战斗结束) IDLE（解锁部署，可重新战前部署）
  →(战败/逃亡) 见模块 6 §5.4/§5.5 两本账

IDLE
  →(五条战略指令) EXECUTING → 自动执行循环
      ├─ attack/move/transport：行军 → 接战(自动打) → 完成 → IDLE + orderCompleted
      ├─ defend：进入防御态（常驻，直到换指令）
      └─ camp：扎营完成 → CAMPED（buff 生效）→ (拔营/换指令) IDLE
EXECUTING →(无通路/目标失效) IDLE + orderFailed

操作权（P28）：将领 ⇄ 玩家
  army.takeover：将领 → 玩家（玩家带该主将亲卫队进入 ARPG）
  army.release：玩家 → 将领（回到自动化指令执行）
```

### 5.2 亲卫队（层级二）

```
ESCORT ⇄ ASSAULT ⇄ HOLD ⇄ CHARGE(4s→ASSAULT) ⇄ RETREAT
任一档 →(玩家倒地) 自动 HOLD 护主 →(玩家起立) 恢复原档
任一档 →(亲卫层士气 <10) 锁定 HOLD、拒绝 CHARGE →(士气恢复 ≥10) 解锁
```

---

## 6. 数据落点

| 数据 | 落点 |
|---|---|
| 武装单位（军团/城池/关卡/军营） | `blackboard.armyStates[]`（kind 四类；含 `guardSquad` + `troops`） |
| 玩家名下军团 / 当前操控军团 | `storyState.ownedArmyIds` / `storyState.currentArmyId` |
| 官职 | `storyState.playerRank` |
| 补员兵源优先级 | `storyState.armyPool.replenishFrom` |
| 战前部署 | `blackboard.armyStates[].deployment` + 同处 `troops` / `formationId`（战中锁死） |
| 五条战略指令映射 | `game.project.json.armyOrders` |
| 战术撤军士气 | `game.project.json.armyOrders.tacticalRetreatMorale`（= 3） |
| 亲卫层士气 | `armyStates[].guardSquad.morale` + `moraleLedger`（与军团层 `armyStates[].morale` 独立） |
| 玩家五档 | `CommandStateComponent.stance`（charge 值新增 `ARMY_STANCES`） |
| checkpoint | `gameplay.armyStrategic` |
| 兵种克制 | `library.json.unitTypes[]`（纯 AI 结算用，UI 不展示克制教学） |

---

## 7. 命令 / 事件 / 触发器

### 7.1 命令（`ScenarioCommandService` → `SanguoDomainCommandFacade`）

| operation | payload | 语义 |
|---|---|---|
| `unit.order` | `{ unitId, order, target }` | 层级一**战略指令**（五条：进攻/防守/运输/移动/扎营；查 armyOrders 表）——军团操作按钮/右键下令都落到本命令 |
| `unit.order.cancel` | `{ unitId }` | 撤指令回 IDLE |
| `unit.setFormation` | `{ unitId, formationId }` | 部署类：设置阵法——仅非战斗状态受理，战斗中拒绝 `DEPLOYMENT_LOCKED` |
| `army.deploy.commit` | `{ armyId, troops?, formationId?, commanderSlot? }` | 战前部署提交（入口 ①）——仅非战斗状态；提交后 `committed:true`，接战即冻结 |
| `army.deploy.temp` | `{ battleId, armyId, troops?, formationId?, commanderSlot?, setAsDefault? }` | 本场临时部署（入口 ②战场 `PRE_BATTLE`）；`setAsDefault:true` 回写 ①；接战后拒绝 |
| `unit.battleOrder` | `{ unitId, kind:'stance'\|'focus'\|'retreat', stance?, targetId? }` | 将令：姿态切换 / 集火 / 撤退——仅「接管」身份受理，只影响本次战斗 |
| `army.recruit` | `{ fromCityId, unitType, count }` | 招募入军团（模块 7 三路径）——编制变更，属部署类（战斗中拒绝） |
| `army.form` / `army.disband` | `{ ... }` | 组建/解散军团 |
| `army.takeover` / `army.release` | `{ armyId }` | **接管 / 归还**（P28）：操作权将领 ⇄ 玩家整体移交（不限己方军团，附身剧情同此）；玩家带该主将亲卫队进入/退出 ARPG。战场内身份判定（接管/支援/旁观）仍按模块 6 |
| `companion.stance` | `{ stance }` | 亲卫队五档切换 |
| `companion.dismiss` | `{ unitIds }` | 亲卫队成员遣散 |
| `inventory.dropAll` | `{ cause:'combat'\|'story' }` | 玩家倒地掉落（随机 1~3 件、零损耗；story 豁免） |

### 7.2 事件

`unit.orderIssued` / `unit.orderCompleted` / `unit.orderFailed` / `unit.encounterResolved` / `army.formed` / `army.disbanded` / `army.takeover` / `army.released` / `companion.stanceChanged` / `companion.memberDowned` / `camp.laid`（沿用 `armyCampLaid`）/ `player.downedDropped` / `npc.lootPicked` / `player.lootRecovered`

### 7.3 任务接法

- 招募 N 人：`custom.event:army.recruited` 累加（模块 7 已列）。
- 攻下某城：`commit.fact('unit.encounterResolved')` + payload 过滤（kind=city 胜利）。
- 用冲锋打赢一场：`custom.event:companion.stanceChanged` + 战果组合。
- 首版全走 `custom.event`，稳定后登记 `ObjectiveTypeRegistry`。

---

## 8. UI 入口

| 入口 | 形态 | 端 |
|---|---|---|
| 军团操作按钮 | HUD「军团」按钮支持多支军团切换（每军团一个按钮/下拉），选中后对该军团编组、补兵、下令；**ARPG 场景内同样可用**——玩家不脱离战斗即可对所在军团下军团级指令（移动/扎营/运输，即 `unit.order`）；不同军团可在不同城池（类英雄无敌），同一玩家操作 | PC / 手柄 / 触屏 |
| 视线可见军团右键 | 中/大地图对视线可见军团右键直接下令（移动/驻扎/进攻等）——`unit.order` 的快捷入口 | PC 右键 / 触屏长按 |
| 大地图点武装单位 | 简化指令环：五条战略指令 + 「战前部署」页签（兵种构成摘要 + 阵法选择（显示各阵法攻防加成）+ 主将位置）+ 目标选择（敌城/友城/地图点/军团） | PC 右键菜单 / 手柄 A 菜单 / 触屏点选 |
| 城池卡 | 模块 7 已设计（攻击/输送 = 层级一指令的两条别名入口） | 三端一致 |
| 亲卫队 HUD | `CompanionGridHud`：**10×10 小方格阵**——每格 = 成员姓氏首字 + 底部细血条（≤100 格），死亡格置灰、倒地格闪烁；上方单排五档按钮（跟/攻/守/冲/撤）；兵力区显示「亲卫队 20/30 + 其他兵种 0（可折叠『其他兵种』）」 | PC 1-5 快捷键 / 手柄方向+X / 触屏按钮 |
| 招募对话 | NPC 对话「花费 xx 铜钱，招募 xx 人」（用户原话）→ `army.recruit` | 走对话系统 |

- **砍掉的 UI**：编组选择条、Tab 循环、姿态面板 Row2、战前计划面板、模式选择弹层、战场 HUD、战果复盘卡、警戒圈/扇/痕迹交互。

---

## 9. 分级交付

| 级别 | 内容 | 验收 |
|---|---|---|
| **3A 亲卫队** | guardSquad + 五档（charge 新增）+ HUD 单排 + 自动护主 | 五档切换即时生效；NPC 自动打全程无微操；倒地自动转防守 |
| **3B 军团 + 五指令** | armyStates 四 kind + unit.order 表驱动 + 自动执行循环 + `army.deploy.commit` / `unit.battleOrder` | 对城池下"进攻"→ 全自动打完入档；下"扎营"→ buff 生效；战斗中改部署被拒、将令只有接管身份能下 |
| **3C 接管 / 多军团 / 军团操作按钮（P28）** | `army.takeover`/`release` + 军团操作按钮（含 ARPG 场景内军团级指令）+ 右键下令 + 兵力显示（亲卫 20/30 + 其他兵种 0） | 接管后玩家带该主将亲卫队打 ARPG；多军团跨城池各自可下令；ARPG 内经军团操作按钮下令与自动化指令同一套数据 |
| **3D 关卡与军营** | pass 封锁通路 + camp 驻扎强化 + 招募三路径（模块 7） | 关卡易主后通路变化；军营可扎营可出兵 |
| **3E 存档与剧情接线** | capture/restore + 触发器事件 + S02 命令迁移到 `unit.order` | 读档还原全部单位状态；S02 剧情链行为不变 |

---

## 10. 对其他模块的连带修订

| 模块 | 修订点 |
|---|---|
| 04 大地图 | 砍：接管军团/警戒圈/视野扇/痕迹 T2T3/消灭踪迹/城池 objective 罗盘；留：通路 A*+预烘焙通行色、ArmyState+战略刻、遭遇检测；UI 改"点单位→五条战略指令 + 战前部署页签"；**P28 增补：视线可见军团右键直接下令** |
| 05 阵法地势 | 阵法保留玩家可设置（六阵法 = 攻防加成预设）；主将一律下场 + 光环常驻 + 战前部署锁定（05 §3.3/§6.1/§6.3）；行列部署模板/策略模板降为 AI 内部；三层乘算保留；`buffZone.terrainCombat` 保留 |
| 06 战斗执行 | v4 三身份（接管/支援/旁观）+ 部署锁死/将令仅接管（06 §3.6/§3.7）；**P28 增补：模块级接管 `army.takeover` 为全局操作权转移，战场内三身份判定不变** |
| 07 内政 | 城池卡"攻击/输送"确认为层级一别名入口；**P28 增补：招募直接写入军团 guardSquad / troops，无抽调动账** |
| 08 教程 | 台阶缩并（大地图指令 / 在场接管）；**P28 增补：军团操作按钮（多军团切换）加一步** |
| tasks.md | M6 阶段并入 M4；M3/M4 内容合并瘦身；**P28 代码迁移（ArmyState 兵力结构 / CompanionSquadSystem 归并 / 多军团 UI）另批立项** |
