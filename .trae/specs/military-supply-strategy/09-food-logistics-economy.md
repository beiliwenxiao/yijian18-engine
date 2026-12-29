# 模块 9：粮草与后勤经济（粮道 / 损耗 / 断粮 / 经济体系）

> 状态：设计稿（可行性已判；13 条全部定稿，含 P16/P17 联动生效值）· 2026-11-09
> **2026-12-29 修订提示**：断粮锁接线、就地抢掠日限/真实来源/民心落账、整车货损与单车载量、日结先后、`supplyBalance` 净粮流口径、`campSpoil` 按日耗分级均以 [20-supply-deflation-remediation.md](20-supply-deflation-remediation.md) 为准；经济补充拍板 P29（A1）/ P30（B1）亦已落地，规则见 20 文档 §5 与 [decisions.md](decisions.md)。
> **2026-12-30 修订注（勘探经济 M4 / D4-A 已落地）**：① `FoodLedgerSystem` 新增 `previewEmergencyRations` / `grantEmergencyRations`（D4-A 紧急军粮保命直补入目标军团随身粮 `army.supply.food`，脱离 `empty/collapse` 并清 `starved`/`emptyDays`，计 `supplyBalance.transferred` 与 `operationId` 幂等；与 `forage` 同不碰外部源仓的应急口径，但仅限粮食且按完整脱离断粮安全线计算补量）；② 每日推进序列在 `ledger.settleFields` 之后、`ledger.settleDay` 之前新增 `cityAdmin.settleDay`（人口日耗粮在城池侧扣 `city.resources.food`）→ `commitCities` → `syncWarLogisticsState`，随后才是军团 `ledger.settleDay` 与 `settleCampSpoil`；③ 营地运输运费 `_chargeCampTransportFee` 补充支持扣个人钱包 `stats.gold` 与军饷 `inventory.ledger['currency.copper']`，多源一键调度/城池采购/紧急调粮运费均入 `appliedOperations` 幂等；④ **粮草单位定稿（2026-12-30 用户拍板）**：全游戏统一 **1 粮 = 1 斗 = 10 人日步兵口粮**，`personDayFactor` 改为步兵/弓兵 `0.1`、骑兵 `0.2`，`dailyFoodPerCapita` 定稿 `0.1`；军团默认随身粮袋上限独立为 `armySupplyCap`（100 斗），`campUpkeep` 改 `1/1`、`campSpoil.minDailyNeed` 改 `5`，P30 `resolveCityFoodDays` 已同步改为 `food / (pop × dailyFoodPerCapita)` 消除尺度冲突（受影响的旧粮账断言已同步并逐条记录于勘探经济 `04` 文档 §0.5）。
> 归属：[军需—配给—押运—军团体系总纲](spec.md) 模块 9
> 需求原话映射：粮道抢夺、运输、烧毁；武器装备损耗；玩家背包粮食有限、运粮车/运输队运得多；
> 军团战斗时粮草存放在军营，没粮不能出兵、强留逃散、士气快速下降；粮草按时间消耗；
> 问可行性 + 是否要构造通缩经济体系。
> 定位：**不新增一套"粮草资源"，而是给现有 `resource.food` + 模块 2 物流 + 模块 3 军团 + 模块 7 日结
> 加一条"按日结算的消耗与惩罚"规则层**。

---

## 1. 可行性判断（结论先行）

**闭环成立，但不能按"实时逐兵消耗 + 断粮立刻逃散"裸实现。** 必须同时按下三条护栏，否则必然退化成"玩家被判死刑"的负体验：

| # | 护栏 | 一句话 |
|---|---|---|
| ① | **日结结算**，不是每帧 | 消耗/士气/逃散只在 `advanceDays` 结算一次；实时战斗内不扣粮 |
| ② | **断粮分级、可恢复、有下限** | 断粮 3 天内只掉士气不减员；逃散最低保留 30% 建制；补给到位当日止血 |
| ③ | **AI 同规则（带系数）** | 敌方军团同受粮草约束，只用"日结算术"轻量实现，不给玩家单方面豁免 |

### 1.1 五个关键风险逐条判定

| 风险 | 判定 | 护栏设计 |
|---|---|---|
| **死亡螺旋** | **真实存在，是最大风险**：逃散→战力降→打不赢→更没粮，正反馈失控 | ①逃散有**地板**（≥30% 初始兵力，建制不散）；②断粮只先扣士气、第 3 日才减员；③**散兵池**：逃散人员 30 天内可招回（`army.regroup`），不是永久蒸发；④剧情关键军团挂 `noDesertion` 白名单；⑤读档补算上限 7 天（§1.2-⑤） |
| **反复跑腿的琐碎感** | **次大风险**：如果"每天必须亲自运一趟"，玩法立刻变搬砖 | ①运量放大：一次运粮车 = 200 人日，不是几袋米；②**自动押运**：下达 `transport` 指令后无人值守（模块 2 押运队 + 模块 3 自动化）；③**驻地自动补粮**：城池→军营按日自动输送（有通路即自动），玩家只维护通路；④只在**通路被断/被烧**时才需要玩家亲自出手 → 把"重复劳动"转成"偶发危机处理" |
| **断粮惩罚是否可恢复** | **必须可恢复，否则等于删档** | 四档状态机 饱食→紧张→断粮→饥溃，**逐档可退回**；补给到位：当日停逃、士气 +5/日回升至基准；饥溃后 1 日缓冲才恢复战力（惩罚有惯性但非永久） |
| **AI 军团是否同样受约束** | **必须受，否则玩家观感崩**（"凭什么敌人不吃粮"） | 同一 `FoodLedger` 规则；AI 侧走**日结纯算术**（不展开实体），难度系数 `aiSupplyEfficiency`（默认 1.0，可调到 0.6 给简单难度）；玩家优势来自"干预"（截粮/烧粮）而非规则豁免 |
| **读档 / 离线时间怎么算** | **唯一口径 = `story.currentDay`**，不用真实时钟 | ①只按"日"结算，不按真实秒；②`supply.settledDay` 幂等标记 + 差值补算（同一 `operationId` 幂等，重复读档不双扣）；③补算上限 `maxCatchUpDays = 7`（超出按 7 天计 + warn），防"存个档放一周回来兵全跑光"；④**关闭离线惩罚**——不推进天数就不消耗 |

### 1.2 三层时间尺度（不混用）

| 尺度 | 触发 | 算什么 | 不算什么 |
|---|---|---|---|
| 实时帧 | 场景内战斗 | 什么都不算 | 粮草、士气、逃散 |
| **日结**（主） | `TimeSystem.advanceDays` | 军团日耗、士气、逃散、驻军自动补粮、城池产出（模块 7 ①②③④） | 位置、寻路 |
| 战略刻 500ms | 模块 4 `StrategicAdvanceSystem` | 行军位置、**通路/粮道被断检测**、遭遇判定 | 不做数值扣减（只发事件） |

> 关键设计：**断路检测在战略刻，扣粮在日结**。这样"粮道被断"是事件（可反应），而不是每 500ms 掉一次数。

### 1.3 一句话结论

这套玩法**值得做**，但它的乐趣点在"**偶发的后勤危机**"（粮道被截、军营被烧、断粮抉择：退回还是抢粮），**不在"每天的例行运粮"**。所以所有设计取舍都朝"把例行劳动自动化、把危机留给玩家"这一个方向收敛。

---

## 2. 接进现有模块的落点（可直接复用 / 需新增）

### 2.1 勘察实证（本轮）

| 现有件 | 位置 | 对模块 9 的价值 |
|---|---|---|
| **`VehicleLogisticsSystem.horseTravel` / `refeedHorse`** | `src/systems/VehicleLogisticsSystem.js:130-251` | **最重要的发现**：已有"按里程吃粮 → 不够则 `logistics.starved = true` → 载具不可移动 → 补粮解除"的完整范式。模块 9 的"军团断粮不可出兵"**照抄同一语义**（只是把"里程"换成"天数"、把"载具"换成"军团"） |
| `SceneVehicleRuntime` 断粮锁移动 | `src/core/scene/SceneVehicleRuntime.js:310` | `!starved` 才允许移动——军团侧同样一行判定即可 |
| `VehicleLogisticsSystem.transfer / transferBatch` | `:35-130` | 装车/卸车原语：`operationId` 幂等 + checkpoint + `cargoTransferred` 事件 + 容量校验（`cargoCapacityFull`） |
| `SceneContainerInventoryRegistry` | `src/core/scene/SceneContainerInventoryRegistry.js:19-102` | 军营/寨仓容器注册与入档（`register/resolve/nextOperationId/serialize/restore`） |
| `CargoTransferView` | `src/ui/CargoTransferView.js` | 装载 UI（背包↔货舱），粮草装载零新 UI |
| `ARMY_CONSTRUCTION_DEFS.camp`（扎营） | `src/systems/ArmyCommandSystem.js:103-108` | 扎营即"军营"落点；军营容器与粮草库存挂在这里 |
| `ArmyState`（`roster` / `morale` / `supply`） | 模块 3 §3.1 已定义 `supply: {food, days}` | **`supply` 字段本来就是为这个留的**，直接扩展 |
| `TimeSystem.advanceDays` / `currentDay` | `src/systems/TimeSystem.js:95-110` | 日结唯一时钟源 |
| 城池日结流水线 | 模块 7 §4（①产出 ②民心 ③兵源 ④补给 ⑤进度） | 模块 9 只需在 ④ 后插一格"⑥军粮结算"，顺序不动 |
| 押运损失表 | 模块 2 §3.4（胜 0% / 逃 30% / 败 50% / 车毁 100%） | 抢粮**共用这张表**，不另立一套 |
| `resource.food`（maxStack 99）、背包 24 槽 | `library.json:30`、`InventoryComponent:84-92` | "玩家背包携带有限"**天然成立**（槽位压力，无需新增重量系统） |

### 2.2 与模块 2 / 3 / 7 的咬合

| 模块 | 复用 | 新增 |
|---|---|---|
| **模块 2 配给押运** | 押运队组装/派遣、`CargoComponent` 容量、§3.4 损失表、追回任务（限时 2 日） | `transport` 指令增加"目的地 = 军营"；**粮道节点截击**（通路上的拦截点，胜者拿 50%） |
| **模块 3 军团** | `ArmyState.supply`、`camp` 扎营、`armyPool`、`morale` | 军团补给四档状态机、断粮 lock（不可 `attack`/`move`）、逃散与散兵池 |
| **模块 7 城池** | 日结流水线（插一格）、`construction.definitions[].production` | `production.food` 字段、城池→军营**自动输送**（有通路才生效） |
| **模块 2 ↔ 9 冲突点** | — | **不双扣**：押运被抢按 §3.4 扣；军营被袭烧毁走 `razeRatio`；同一批粮不叠加两套比例 |
| **模块 1 ↔ 9 冲突点** | — | **已定稿（P16 箭矢 + P17 耐久双开）**：粮草是三个回收口之一，粮耗按 **×0.8** 下调（步 0.8 / 弓 0.8 / 骑 2.4），`storageSpoilPerDay` 0.005 → 0.003；"烧毁/被抢"仍是战略主回收口（§5.6） |

### 2.3 需要新增的件（最小集）

| 新件 | 类型 | 职责 |
|---|---|---|
| `FoodLedgerSystem`（新） | 系统 | 纯算术：`日耗(roster) / 士气 / 逃散 / 自动输送`；无实体、无寻路；入档（`settledDay` + 各军团 `supply`） |
| `game.project.json.logistics`（新配置块） | 数据 | 全部可调参数（§3 参数表） |
| `army.supply.deposit / withdraw` | 命令 | 军营存取粮（走 `transferBatch`） |
| `army.raze`（烧粮） | 命令 | 对敌军营/粮车执行烧毁，按 `razeRatio` 结算 |
| **`army.forage`（就地抢掠）** | 命令 | **P14 拍板新增**：断粮档征得日耗 × 0.6，扣民心 -6 / 声望 -3，可能引追兵 |
| **`army.regroup`（收编散兵）** | 命令 | **P15 拍板新增**：30 日内招回 `scatteredPool` |
| 事件 7 个 | 事件 | `army.supplyLow` / `army.supplyEmpty` / `army.desertion` / `army.foraged` / `army.regrouped` / `army.supplyRazed` / `city.famine`（P13） |
| 军营粮草条 UI | UI | 军团面板/城墙面板上一根"还剩 N 日"的条（比"还有 N 石"直观），低于 3 日转红 |

---

## 3. 数值骨架（参数表，不是死数字）

### 3.1 消耗速率

```
军团日耗 = Σ( 人数 × personDayFactor[兵种] )            // 单位：粮秣单位（1 单位 = 1 个 resource.food）
personDayFactor：步兵 0.8 / 弓兵 0.8 / 辎重兵 0.8 / 骑兵 2.4（含马料）
  // 基准 1 / 1 / 1 / 3，因 M1-P16（箭矢）+ P17（耐久）双开已按 ×0.8 生效（见下表与 §5.6）
```

| 参数 | 默认 | 建议区间 | 影响 | 备注 |
|---|---|---|---|---|
| `personDayFactor.melee` | **0.8** | 0.5~1.5 | 步兵日耗 | 太低则粮草无压力；**0.8 为 M1-P16/P17 双开的生效值（基准 1 × 0.8）** |
| `personDayFactor.archer` | **0.8** | 0.5~1.5 | 弓兵日耗 | 同上（箭矢已单独收费，不重复加价） |
| `personDayFactor.cavalry` | **2.4** | 2~4 | 骑兵日耗（含马料） | 基准 3 × 0.8；骑兵强但贵，仍是"粮草约束"的主杠杆 |
| `army.baseUpkeep` | 0 | 0~10 | 军团固定日耗（辎重/杂役） | 0 = 纯人头计 |
| `storageSpoilPerDay` | **0.003** | 0~0.02 | 库存自然损耗（粮草专属 sink） | 由 0.005 下调，随日耗同向收紧；与"通缩"讨论挂钩（§4） |

> **下调依据（已生效）**：M1 三条已定稿——**P16 箭矢作消耗品 = 是**、**P17 装备耐久消耗 = 是**（P18 工坊可建造 = 是）。
> 粮草不再是唯一强制消耗口，按 [m1-foundation.md §7.1](m1-foundation.md) 的联动约定 **×0.8 执行**（基准值 1 / 1 / 3 → 0.8 / 0.8 / 2.4），
> `storageSpoilPerDay` 0.005 → 0.003。**改这里必须同步 [m1-foundation.md §7.1](m1-foundation.md) 的联动表，反之亦然。**
>
> 锚点自检（按 0.8 生效值）：一支 100 人步兵团 = **80 / 日**，1 辆运粮车（`cargo 200`）可撑 **2.5 天**；
> 一个满编 1000 人军团 = **800 / 日**，需军营常备 4000+ 才能出征 5 天。**量级仍让"运粮"有存在感但不至于搬砖**。
> 若将来改判 M1-P16/P17 任一为否，按 §5.6 的对照表反向恢复（两个都不开 → 基准 ×1.2）。

### 3.2 容量梯度

| 载体 | 容量（粮秣单位） | 依据 | 设计意图 |
|---|---|---|---|
| 玩家背包 | 实用 **200~400**（24 槽，粮占 2~4 槽 × 99） | `InventoryComponent.maxSlots:24` + `maxStack:99` | **必须装不满一场战役**——逼出"车/队/军营" |
| 辎重驮队 | **80** | 现有 `CargoComponent` 80 | 小队随身补给（百人队 1 日量） |
| 运粮车（大车） | **200** | 新增载具定义 | 一次运一个百人队的 **2.5 日量**（按 0.8 生效值 80/日） |
| 军营（营地仓） | **500 起，每级 +250，上限 2000** | `SceneContainerInventoryRegistry` 容器 `maxSlots` | 出征基地，容量就是"能打几天"（500 ≈ 百人队 6 日） |
| 城池粮仓 | 无上限（受产出/民心约束） | `cityStates.resources.food` | 战略储备，靠粮道运转 |

### 3.3 断粮衰减曲线（四档）

| 档位 | 判定 | 士气 | 逃散 | 其他 |
|---|---|---|---|---|
| 饱食 | 库存 ≥ 1 日耗 | — | 0 | — |
| 紧张 | 0 < 库存 < 1 日耗 | **-3 / 日** | 0 | 发 `army.supplyLow`，UI 转黄 |
| 断粮 | 库存 = 0 且缺口持续 ≤ 3 日 | **-8 / 日** | **2% / 日，逐日 +1.5%**（2/3.5/5/6.5/8 封顶） | **禁止 `attack`/`move`**（与 `starved` 同语义）；发 `army.supplyEmpty` |
| 饥溃 | 断粮 > 3 日 | **-15 / 日**（下限 0） | **8% / 日**（固定） | 战力系数 `×0.7`；发 `army.desertion` |

| 参数 | 默认 | 说明 |
|---|---|---|
| `moraleDrain.tight` | 3 / 日 | 紧张档 |
| `moraleDrain.empty` | 8 / 日 | 断粮档 |
| `moraleDrain.collapse` | 15 / 日 | 饥溃档 |
| `desertion.startDay` | 3 | 第 3 日起才减员（前 3 天只掉士气——护栏②） |
| `desertion.baseRate` | 0.02 | 起始逃散率 |
| `desertion.rateStep` | 0.015 | 每日递增 |
| `desertion.maxRate` | 0.08 | 封顶 |
| `desertion.floorRatio` | 0.30 | **兵力地板**（≥30% 初始，建制不散）——与 [模块 6](06-battle-plan-intervene.md) §5.5 `manpowerFloorRatio` **同值、独立参数、共享同一地板**：同一天先结战斗事件（战败/逃亡随机减兵）再日结饥荒逃散，任一方触地板即停（2026-11-09 第五次拍板） |
| `moraleRecoverPerDay` | 5 / 日 | 补给到位后回升速度（上限 = 基准士气） |
| `regroupWindowDays` | 30 | 散兵池可招回窗口 |
| `maxCatchUpDays` | 7 | 读档补算上限（护栏⑤） |

> `morale` 的下限效应：士气 < 30 时接战 **伤害 ×0.85、溃退阈值提前**（复用模块 5 的 `CombatModifierPipeline` 士气层，不新写战斗逻辑）。

### 3.4 烧毁（粮道/军营）

| 参数 | 默认 | 场景 |
|---|---|---|
| `razeRatio.base` | 0.60 | 常规焚粮 |
| `razeRatio.night` | 0.90 | 夜袭（无月光/火把加成） |
| `razeRatio.defended` | 0.30 | 守军在场且守方战败 |
| `razeRatio.defenderWins` | 0 | 守方胜 |
| `razeRecoverRatio` | 0.20 | 烧毁粮中可抢回比例（地面掉落 `resource.food`） |
| `razeRequiresFireSource` | `true` | 需火种/火把/火攻技能（与物品 `prop.torch`、模块 1 火把联动） |

- 烧毁的 80% **永久消失**（真消耗口，不是转移），20% 地面散落可抢回。
- **烧粮是"战略级"动作**：只能在军营/粮车这类"有存量容器"的目标上执行，不能烧玩家背包。

### 3.5 抢粮结算（复用模块 2 §3.4，不另立表）

| 场景 | 结算 |
|---|---|
| 押运队被截（战斗） | 直接套模块 2 §3.4：胜 0% / 逃 30% / 败 50% / 车毁 100%（回收 25%） |
| 粮道节点截击（无护卫/护卫战败） | 劫掠者得 **50%**，另 50% 散落原地（限时 2 日可回收） |
| 军营被攻破 | `razeRatio` 结算（守方战胜则为 0） |
| **防双扣** | 同一批粮只走一条路径：被押运表扣过的不再走 raze；军营被烧不再叠加押运损失 |

### 3.6 民心与抢掠参数（P13 / P14 拍板后新增）

| 参数 | 默认 | 区间 | 说明 |
|---|---|---|---|
| `famineMoralePenalty.min` | 1 / 日 | 0~2 | 城池粮仓见底（< 3 日量）时民心最低衰减 |
| `famineMoralePenalty.max` | 4 / 日 | 2~8 | 完全空仓时的民心衰减 |
| `famineThresholdDays` | 3 | 1~7 | 判定"饥荒"的库存天数阈值 |
| `forage.yieldRatio` | 0.60 | 0.3~1.0 | 抢掠征得 = 当日军耗 × 该比例 |
| `forage.moraleCost` | 6 | 0~15 | 玩家阵营民心惩罚（一次性） |
| `forage.renownCost` | 3 | 0~10 | 声望惩罚（一次性） |
| `forage.alertChance` | 0.25 | 0~0.6 | 触发"附近敌军警觉 → 追兵"的概率 |

- **P13 联动**：模块 7 §3.3 民心来源加第 ⑤ 项（饥荒），系数即上表；`famineMoralePenalty` 只读城池粮仓，**不反向影响产出**（避免与"高税→民心降→产出降"形成双负反馈）。
- **P14 联动**：`army.forage` 仅 `supply.state ∈ {empty, collapse}` 可用；征得的粮**直接入军营库存**（不走背包），当日可吃到；民心/声望扣减走模块 7 的 `state.transaction`，追兵走事件 `army.foraged` 下游触发器。

---

## 4. 经济体系对比：通缩 vs 受控通胀 vs 双轨分层

### 4.1 三种模式对照

| 维度 | A 纯通缩（需求方提议方向） | B 受控通胀 + 强回收口 | C 双轨/分层 |
|---|---|---|---|
| 核心手段 | 物资总量随时间净减少，钱越来越值钱、货越来越少 | 产出略高于回收，用"回收口"把多余资源吃掉 | 硬约束物资（粮草）+ 软约束货币（铜钱）两套规则 |
| 玩法节奏 | 玩家**不敢花**、倾向囤积，前期极易饿死 | 节奏平顺，回收口决定"富不富" | 粮草紧、铜钱松；战略层紧、战术层松 |
| 资源回收 | 靠"总量减少"被动回收，不可控 | 靠**显式回收口**（耐久/维修/粮耗/税/军饷/维护）主动调节 | 粮草靠消耗与烧毁回收；铜钱靠招募/工钱/税回收 |
| 玩家挫败感 | **高**：断粮已是最强惩罚，再叠"钱买不到东西"= 双重卡死 | 中：失败可归因（没修装备/没运粮），不憋屈 | 低：两套资源互为缓冲，单点失败不致命 |
| 实现成本 | 中：要在每条收入链上做减法，内容一改就饿死玩家 | **低**：只加回收口，收入链不动 | 中：两套口径需要清晰边界（易混） |
| 与本作契合 | 差——本作是剧情驱动、S01~S14 有固定难度曲线 | **好**——难度靠"回收口旋钮"调，不改剧情数值 | 好——粮草是天然的"硬"资源，铜钱天然"软" |

### 4.2 推荐：B 为主、C 为形（即"受控通胀 + 粮草硬约束"）

**结论：不采用纯通缩。** 三条理由：

1. **重复惩罚**：粮草本身就是"持续消耗"，已经是最强的时间压力；再让全经济通缩 = 同一件事罚两次，玩家只会得出"这游戏在劝退"的结论。
2. **不可控**：通缩要求对每条收入链做精确减法。本作有 S01~S14 固定剧情、掉落表、商店——任何一次内容迭代（多给 5 个野果）都会打破平衡，而**通胀侧只需调回收口**，改一个数即可。
3. **玩法冲突**：通缩鼓励"囤积不动"，而本作核心是"出征—战斗—扩张"；囤积最优 = 玩家不出门 = 玩法自毁。

**实施形态 = C 的双轨**：
- **粮草（硬约束）**：只能产出/缴获/截获，不能购买；`storageSpoilPerDay` 让囤积有成本；烧毁是唯一"大额销毁"手段。
- **铜钱（软约束）**：可通胀，用于招募、工钱、维修、税——它是"回收口"的主要载体。
- 两者**不互相兑换**（粮草不可买、铜钱不可换粮），保证"粮道"这件事永远有玩法意义。

### 4.3 替代抓手（如果最终仍想更"紧"）

不做通缩也能达到"资源紧张"的手感，按性价比排序：

| 抓手 | 归属 | 强度 | 说明 |
|---|---|---|---|
| 装备耐久 + 维修费 | 模块 1（**P17，已定稿=是**） | 高 | 最自然的"钱→物"回收口 |
| 箭矢消耗 | 模块 1（**P16，已定稿=是**） | 中 | 弓箭兵长期开销 |
| 粮草日耗 + 仓储损耗 | 模块 9 | 高 | 时间压力主干 |
| 军饷（按日发铜钱） | 模块 3/7 | 中 | 军团常备的"人头税"，鼓励解散/裁军 |
| 建筑维护费 | 模块 7 | 低 | 城池越多越贵，抑制无脑扩张 |
| 税收/民心双向 | 模块 7 | 中 | 高税→民心降→产出降（内生的自我平衡） |

---

## 5. 模块化设计（可直接进文档正文）

### 5.1 状态机

```
FoodLedger（每军团一条）
  日结时：库存 = 库存 + 自动输送 - 日耗
    ├─ 库存 ≥ 日耗           → 饱食
    ├─ 0 < 库存 < 日耗       → 紧张（-3 士气/日）
    ├─ 库存 = 0 且断粮日 ≤ 3 → 断粮（-8/日 + 禁出兵）
    └─ 库存 = 0 且断粮日 > 3 → 饥溃（-15/日 + 逃散 8%/日 + 战力 ×0.7）

补给到位（任意档 → 饱食）
    ├─ 当日停止逃散
    ├─ 士气 +5/日 回升
    └─ 断粮日计数清零（饥溃再经 1 日缓冲才恢复战力）
```

**断粮 lock**：`断粮/饥溃` 时 `ArmyState.supply.starved = true` → 拒绝 `attack`/`move` 指令（返回 `code: 'armyStarved'`）。
这与 `SceneVehicleRuntime:310` 的载具断粮锁同语义，**不新造概念**。

### 5.2 数据落点

```jsonc
// ① blackboard.armyStates[].supply 扩展（模块 3 §3.1 已有 supply 字段）
"supply": {
  "food": 1200,              // 当前军营库存（粮秣单位）
  "cap": 1500,               // 容量（随军营等级）
  "days": 6,                 // 可支撑天数（派生值，UI 直接显示）
  "state": "normal",         // normal | tight | empty | collapse
  "emptyDays": 0,            // 断粮持续天数
  "settledDay": 12,          // 已结算到第几日（幂等）
  "autoResupply": true,      // 自动输送开关（有通路才生效）
  "noDesertion": false       // 剧情军团白名单
}

// ② 城池产出（模块 7 §3.1 的 production 快照加一行）
"production": { "food": 340, "wood": 80, "iron": 40, "coin": 120 }

// ③ 建造定义（模块 7 §3.2 公式消费）
"construction.definitions[].production": { "food": 60 }   // 粮仓/农田

// ④ game.project.json 新增配置块（全部可调，§3 参数表逐项落地）
"logistics": {
  "personDayFactor": { "melee": 0.8, "archer": 0.8, "cavalry": 2.4 },   // M1-P16/P17 双开 ×0.8 生效值
  "armyBaseUpkeep": 0,
  "storageSpoilPerDay": 0.003,                                          // 0.005 → 0.003（同上联动）
  "moraleDrain": { "tight": 3, "empty": 8, "collapse": 15 },
  "desertion": { "startDay": 3, "baseRate": 0.02, "rateStep": 0.015, "maxRate": 0.08, "floorRatio": 0.30 },  // floorRatio 与 06 §5.5 manpowerFloorRatio 同值、独立参数、共享同一 30% 地板
  "moraleRecoverPerDay": 5,
  "regroupWindowDays": 30,
  "maxCatchUpDays": 7,
  "raze": { "base": 0.6, "night": 0.9, "defended": 0.3, "recoverRatio": 0.2, "requiresFireSource": true },
  "famineMoralePenalty": { "min": 1, "max": 4 },   // P13：城池饥荒→民心衰减/日
  "famineThresholdDays": 3,                        // P13：库存低于 N 日量判定饥荒
  "forage": { "yieldRatio": 0.6, "moraleCost": 6, "renownCost": 3, "alertChance": 0.25 },  // P14
  "aiSupplyEfficiency": 1.0,
  "campStorage": { "base": 500, "perLevel": 250, "max": 2000 }
}

// ⑤ 新增物品定义（仅 2 条，其余复用 resource.food）
"food.ration_pack"       // 军粮包（堆叠 20，重量感强、适合单兵携带）
"prop.raze_torch"        // 火种（可复用现有 prop.torch 的 glow 定义）
```

### 5.3 命令与事件

| 命令 | 参数 | 语义 |
|---|---|---|
| `army.supply.deposit` | `{armyId, entries, operationId}` | 背包/货舱 → 军营（`transferBatch`） |
| `army.supply.withdraw` | `{armyId, entries, operationId}` | 军营 → 背包/货舱 |
| `convoy.transport` | `{from, to, entries}` | 复用模块 2 押运派遣（目的地 = 军营） |
| `army.raze` | `{targetKind, targetId, operationId}` | 烧毁敌军营/粮车（需火种；`razeRatio`） |
| `army.forage` | `{armyId, operationId}` | **P14 拍板**：断粮档就地抢掠（得日耗 × 0.6，扣民心/声望，可能引追兵） |
| `army.regroup` | `{armyId}` | **P15 拍板**：招回散兵（`regroupWindowDays` 30 日内） |

| 事件 | payload | 消费方 |
|---|---|---|
| `army.supplyLow` | `{armyId, days}` | UI 预警、触发器（剧情：谋士提醒） |
| `army.supplyEmpty` | `{armyId, emptyDays}` | UI 红色、`starved` lock、任务失败判定 |
| `army.desertion` | `{armyId, lost, remain, morale}` | 旁白、散兵池、任务计数 |
| `army.foraged` | `{armyId, gained, moraleCost, alerted}` | **P14**：民心扣减、追兵触发器 |
| `army.regrouped` | `{armyId, returned, remain}` | **P15**：旁白、任务计数 |
| `army.supplyRazed` | `{armyId, lost, recovered}` | 剧情、追回任务生成 |
| `city.famine` | `{cityId, days, moralePenalty}` | **P13**：城池 UI 预警、剧情触发器 |

### 5.4 任务 / 触发器接法（全走现有体系）

- 任务目标：`gather.item`（粮秣计数，**已注册**）、`arrive`（押运抵达军营）、新增 `army.supplyAbove`（军营粮 ≥ N 日）。
- 触发器 `when`：`army.supplyLow` / `army.supplyEmpty` / `army.desertion` / `army.foraged` / `army.regrouped` / `army.supplyRazed` / `city.famine` / `advanceDay`。
- 典型编排：`trg_s0x_supply_warning`（`army.supplyLow` → 对话"军中粮草将尽"）；`trg_s0x_convoy_ambushed`（`convoy.robbed` → 追回任务）；`trg_s0x_raze_success`（`army.supplyRazed` → 敌人士气 debuff 事实）；**`trg_s0x_forage_fallout`（`army.foraged` 且 `alerted:true` → 追兵遭遇 + 声望惩罚旁白）**；**`trg_s0x_city_famine`（`city.famine` → 民心警告对话）**。

### 5.5 UI 入口（三处，不新造面板）

1. **军团面板**：一条"军粮 ◼◼◼◼◻ 还剩 4 日"进度条（比数字直观），< 3 日转红并弹一次提示。
2. **军营交互**：复用 `CargoTransferView`（背包↔军营），页面顶部显示"当前 X 日 / 上限 Y 日"。
3. **大地图军团旗**：粮草见底的军团旗加"缺粮"角标（纯表现，模块 4 标志层加一个状态位）。

### 5.6 与模块 1（耐久/箭矢）的相互影响 —— 已定稿并生效

> **双向引用契约**：本节的取值由 [m1-foundation.md §7.1](m1-foundation.md) 的「M1 ↔ 模块 9 联动」表驱动。
> **改任何一边必须同时改另一边**（§3.1 参数表 / §3.2 容量 / §5.2 配置块 / 本节 / m1 §7.1），否则数值漂移。
>
> 定稿状态（2026-11-09）：**P16 箭矢消耗 = 是**、**P17 装备耐久 = 是**、**P18 工坊可建造 = 是**
> → 联动结论 = **粮耗 ×0.8 已生效**（见 §3.1 表 `personDayFactor` 与 `storageSpoilPerDay` 那两行的取值）。

| 模块 1 决策 | 定稿 | 对模块 9 的影响 | 已落地取值 |
|---|---|---|---|
| **P17 装备耐久 + 维修** | **是** | 回收口从 1 个（粮）变 3 个（粮/耐久/箭矢），粮草压力下调 20% | `personDayFactor` **×0.8**（0.8 / 0.8 / 2.4）；`storageSpoilPerDay` **0.003** |
| **P16 箭矢消耗** | **是** | 弓兵变贵（箭矢单独收费），粮草侧**不重复加价** | `personDayFactor.archer` 取 **0.8**（不得为补偿箭矢而上调回 1） |
| **P18 工坊可建造** | **是** | 与粮草无直接耦合（只决定箭矢/装备的产出与修复场地） | 无 |
| 词条/锻造（M1-1C） | — | 与粮草无直接耦合 | 无 |

> **反向恢复口径（仅当将来改判为否时使用）**：P16/P17 **两个都不开** → `personDayFactor` 取基准 ×1.2（1.2 / 1.2 / 3.6）、
> `storageSpoilPerDay` 回 0.005，并把 `razeRatio` 作为主销毁口在 §3.4 强调；只开 P17 不开 P16 → 按 ×0.8 执行但
> `personDayFactor.archer` 保持 1（箭矢没收费，弓兵不额外减免粮耗）。

### 5.7 与模块 2（押运损失）的相互影响

- **共用一张损失表**（模块 2 §3.4），不新增第二套比例——避免"同一车粮被扣两次"。
- **互斥规则**：押运途中被抢 → 只走押运表；军营被攻破/被烧 → 只走 `razeRatio`；两者不在同一次结算中出现。
- **追回窗口统一 2 日**（模块 2 既定），`razeRecoverRatio` 的散落粮也走同一个追回任务模板。

### 5.8 分级交付

| 期 | 内容 | 验收 |
|---|---|---|
| **9A 日耗与断粮** | `FoodLedgerSystem` + `logistics` 配置 + `supply` 扩展 + 四档状态机 + `starved` lock + **散兵池 `scatteredPool` + `army.regroup`（P15）** + 军团面板粮条 | 100 人团日耗正确；断粮禁出兵；补给后 1 日恢复；逃兵进池且 30 日内可招回；重复推进不双扣 |
| **9B 运输与军营** | 军营容器（`camp` 落点）+ `deposit/withdraw` + 自动输送（城池→军营，有通路）+ `CargoTransferView` 复用 | 装车→运→卸货全链；通路断则自动输送停；读档补给一致 |
| **9C 抢夺与烧毁** | 粮道截击（复用押运表）+ `army.raze` + 火种要求 + 散落可回收 + **`army.forage` 就地抢掠（P14，含民心/声望/追兵）** + AI 军团同规则 | 截击胜者得 50%；烧毁按 `razeRatio`；断粮可抢村且代价正确；敌军 AI 也会断粮溃散 |

### 5.9 零回归与风险

| 项 | 论证 |
|---|---|
| 现有场景 | `logistics` 缺省 = 不启用（`supply.food` 未配置的军团不吃粮、不逃散）→ S01~S14 零变化 |
| 现有载具断粮 | `VehicleLogisticsSystem` 的 `starved` 语义**原样保留**，军团侧是新增独立字段，不复用载具字段 |
| 日结顺序 | 模块 7 流水线只**插入一格**（④ 之后），①~③ 顺序不动，`settledDay` 幂等沿用 |
| 性能 | 日结纯算术（军团数 ≤ 数十），单次 < 1ms；断粮判定在战略刻只读不写 |
| 风险 | ①补算天数过大 → 上限 7 天；②同一批粮双扣 → 互斥规则（§5.7）；③逃散不可逆挫败 → 地板 30% + 散兵池 30 日；④玩家被迫跑腿 → 自动输送 + 自动押运（§1.1） |

---

## 6. 拍板结论（13 条全部定稿：3 条拍板 + 10 条默认）

### 6.1 已拍板（2026-11-09 用户裁定，落 decisions.md P13~P15）

| # | 问题 | 定稿值 | 替代方案差异 | 改动成本 |
|---|---|---|---|---|
| **P13** | 粮草是否作为**城池饥荒/民心**输入？ | **是**。城池 `resources.food` < 城内人口 3 日量时，按缺口比例给民心 `-1 ~ -4 / 日` 的衰减项，并入模块 7 §3.3 民心来源第 ⑤ 项（只读消费，不改民心公式结构） | 只做军团补给：省一处民心来源，但"烧敌粮仓"退化成纯战术骚扰，失去战略收益层 | **低**——模块 7 加 1 个输入项 + 1 个系数 `logistics.famineMoralePenalty`；军团侧零改动 |
| **P14** | 断粮时是否允许**就地抢掠村庄**？ | **允许**（`army.forage`）：仅断粮档可用；一次性征得**当日军耗 × 0.6**，扣民心 -6 / 声望 -3，有概率触发"附近敌军警觉 → 追兵"事件 | 不允许：断粮只能硬等运粮，通路被断时无解，死亡螺旋显著上升——须把逃散地板 30% → 50% 才能缓过来 | **中**——1 个新命令 + 1 次民心扣减 + 1 个概率事件；复用 `state.transaction` 与事件总线，无新系统 |
| **P15** | 逃兵是否**永久损失**？ | **进散兵池可招回**：逃散人员 100% 进 `blackboard.scatteredPool[armyId]`，`regroupWindowDays`(30) 内可 `army.regroup` 收编，招回当日不入列战力、次日生效；超期清池 | 永久消失：死亡螺旋强度翻倍，必须同时把 `desertion.floorRatio` 30%→50%、`desertion.maxRate` 8%→5% | **低**——`scatteredPool` 纯数据 + 一条 `army.regroup` 命令，随 `armyStates` 同一快照入档 |

> **护栏数值核对（P15 = 可招回）**：§1.1 与 §3.3 的护栏**全部保持原值不变**——`desertion.startDay` 3 天、`desertion.maxRate` 8%、`desertion.floorRatio` 30%、`maxCatchUpDays` 7 天均无需调整。只有改判"永久损失"时才需要 `floorRatio` 50% / `maxRate` 5%（换算已写在 §3.3 表下）。
> **与模块 6 减兵的共享地板（2026-11-09）**：战斗减兵（06 §5.5 `manpowerFloorRatio`）与饥荒逃散（本文件 `desertion.floorRatio`）**同值 0.30、独立参数、共享同一地板**——同日结算顺序固定「先战斗事件（战败/逃亡减兵），后日结饥荒逃散」，任一方触地板即停，不叠穿。
> **P13/P14 的新增参数**（已落 §3.6）：`famineMoralePenalty`、`forage.yieldRatio` 0.6 / `forage.moraleCost` 6 / `forage.renownCost` 3 / `forage.alertChance` 0.25。

### 6.2 已按推荐值定稿（10 条）

| # | 项 | 定稿值 | 替代差异 / 改动成本 |
|---|---|---|---|
| D1 | 结算粒度 | **日结**（`advanceDays`），实时内不扣粮 | 实时逐帧：性能 + 琐碎 + 与暂停/读档冲突，成本高 |
| D2 | 离线/读档 | 按 `settledDay` 差值补算，**上限 7 天**，不推进天数不消耗 | 真实时钟：挂机惩罚，劝退；成本一样但体验差 |
| D3 | AI 约束 | **同规则**，`aiSupplyEfficiency` 默认 1.0 | AI 免粮：观感崩；成本一样 |
| D4 | 逃散地板 | **30%** 初始兵力 | 0%：死亡螺旋；50%：断粮不痛。改一个参数 |
| D5 | 经济体系 | **受控通胀 + 粮草硬约束双轨**，不通缩 | 通缩：§4.2 三条理由否掉；改口径成本高（要重做收入链） |
| D6 | 军营自动补粮 | **默认开**，条件 = 城池→军营通路畅通 | 必须手动：回到搬砖；改一个开关 |
| D7 | 烧毁比例 | base 0.6 / 夜袭 0.9 / 有守 0.3 / 守胜 0 | 全损 1.0：一次失误删档；纯参数 |
| D8 | 兵力换算 | 1 粮秣 = 1 `resource.food`，不新增资源类型 | 新增"军粮"资源：多一套采集/掉落/托运，成本高收益低 |
| D9 | 仓储损耗 | **0.3%/日**（P16/P17 双开后由 0.5% 下调；可设 0 关闭） | 0：囤积无成本，粮道压力减弱；一个参数 |
| D10 | 军团 `starved` 语义 | 照抄载具 `starved`（禁止移动/出兵），不新造状态名 | 新概念：学习成本 + 两套判定 |

---

## 7. 一页速览（给策划的判断依据）

- **能不能做**：能。引擎已有 8 成件（载具吃粮范式、货舱装卸、容器注册、日结流水线、押运损失表、军团 `supply` 字段）。
- **最大的坑不是技术，是节奏**：把"每天运粮"自动化，只保留"粮道被断/军营被烧"的危机时刻。
- **最危险的数值**：`desertion.startDay`（3 天）与 `floorRatio`（30%）——这两个决定玩家是"紧张"还是"删档"。
- **经济上不追通缩**：粮草已经够紧，铜钱要松；紧张感靠回收口旋钮，不靠把玩家饿死。
- **必须拍板的 3 条已定（2026-11-09）**：粮草喂民心 = 是（P13）；断粮可抢村（P14，带民心/声望代价）；逃兵进散兵池 30 日可招回（P15）。**13 条全部定稿，M9 无阻塞。**
- **M1 三条也已定稿（P16 箭矢消耗 / P17 装备耐久 / P18 工坊可建造 = 全是）**：粮草不再是唯一强制消耗口，**§3.1 的日耗已按 ×0.8 落地**（0.8 / 0.8 / 2.4）、仓储损耗 0.3%/日；改动须与 [m1-foundation.md §7.1](m1-foundation.md) 双向同步。
