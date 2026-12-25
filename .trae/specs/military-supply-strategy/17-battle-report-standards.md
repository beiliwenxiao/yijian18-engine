<!--
/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/
-->

# 模块 17：统一战报系统、战略围城状态机、旗手与主将大旗

> 状态：方案稿 v1 · 2026-12-22（按用户裁定整理，待确认后编码）
> 归属：[军需—配给—押运—军团体系总纲](spec.md)
> 上游：[16-formation-combat-pool.md](16-formation-combat-pool.md)（军阵池化/破阵机制）、[15-command-input-simplification.md](15-command-input-simplification.md)（军令/政令层级）、[05-formation-terrain.md](05-formation-terrain.md)
> 现有基线：围城回合算术 `SiegeState` / `EncounterResolver`、场景军团 `NpcSquadSystem` / `FormationPool` / `FormationCombatSystem` / `FormationHud`、场景战斗流程（S02 / S09 / S11~S13）

---

## 0. 用户已拍板结论（实施依据）

1. **战略战斗**：扩展围城状态机与每日行动逻辑；城墙破、攻占城门、先登都要真实影响战果的状态机。城墙破/攻占城门后可直接进入城池攻击；先登 = 登上城墙、在城墙建立攻击区域、持续投入兵力上墙、进而攻占城门。关键节点按战斗类型出现，不要求每场六个节点都出现。
2. **战略回合上限**：强攻、野外遭遇都按最多 30 回合计算，30 回合后未分胜负判打平；**围城不设回合限制**（不设 30 回合上限、也不按回合数判平或到期撤围），逐日推进直到分出胜负或玩家中止/介入等。
3. **即时战斗战报**：统一战斗日志系统；战斗进行中记录信息，战斗完成后才生成战报；按现实时间每 1 分钟记录士兵消耗等摘要，同时记录关键节点（最大队伍阵破、旗手被击杀等）。
4. **历史战报**：全部保留、覆盖所有战斗；战报是独立系统，不塞进主存档；存档只存战报 id（或按玩家 ID 归类）；需要时从战报系统读取；战报带战斗类型标签。
5. **旗手**：每满 25 人 1 个，残队也 1 个；旗手占 25 人容量中的 1 个名额，不额外新增实体，只在小兵身上加旗帜标志；站位在 5×5 最中间 C 位（其他人数布局取最居中槽位）；**不允许点杀**。
6. **旗手与阵破**：旗手保护与阵破机制联动；旗手阵亡后本队拒绝新指令，直接按士气裁决——士气 ≥50 原地防守，士气 <50 逃离战场（跑到战场边缘/屏幕外即消失），同时军队同步减员；不设 30 秒延迟。
7. **主将大旗**：新增主将大旗单位，无攻击力，可缓慢移动，类似运输车；不限制主将移动范围，只在 HUD 显示“发号司令的范围”。
8. **阵线/陷阵**：不做“宽度半径两倍内不能绕过”的几何阻挡；只认军阵/阵型是否**阵破**。陷阵只保留**破阵机制**（即模块 16 的 `formationBreak` / 阵破）；不另立几何缺口语义。
9. **战报时间口径**：即时战报里的“分钟”= 现实时间。战报具备战斗类型标签。
10. **围城后勤**：围城每日都会消耗**军粮和军饷**；如果**无粮道**、或缺军粮/军饷，就无法持续围城；**被围住的城池每日也有消耗**。后勤结算复用现有粮草/军需账本与粮道体系，不另建第二套库存。

---

## 1. 范围与总体结构

本模块拆成三个相对独立的子系统，共享战报数据：

| 子系统 | 负责 | 改动重心 |
|---|---|---|
| **A. 统一战报系统（BattleReport）** | 战斗日志采集、完成后生成战报、独立存储、历史战报 UI、战斗类型标签 | 新建框架级系统 + 接入战略/实时战斗流程 |
| **B. 战略围城状态机** | 城墙/城门/先登/城内战/大旗等节点状态，逐回合结算与节点事件；强攻/野外遭遇 30 回合上限 | `SiegeState` / `EncounterResolver` / `SceneArmyOrderFlow` / `WorldMapPanel` |
| **C. 战场编制单位** | 旗手（队内 C 位、阵破暴露、阵亡后留守/溃逃）、主将大旗（后排慢速无攻击单位、指挥范围显示）、后排目标解锁只认阵破 | `NpcSquadSystem` / `FormationCombatSystem` / `FormationHud` / 新主将大旗单位与系统 |

---

## 2. A · 统一战报系统

### 2.1 定位与原则

- **独立系统**：战报不写入主存档快照的大段数据，避免增大存档与保存耗时（符合现有存档瘦身/第一工程原则）。
- **两阶段**：战斗进行中只做轻量采集（内存草案 `BattleSession`）；**战斗完成后**才生成并写入历史战报存储。
- **复用现有事实源，不新建高频事件总线**：
  - 不复用 `EventJournal`（其带 payload 指纹/消费回执，用于触发器重放，写入成本高且会撑大存档）；
  - 战略战斗从 `SiegeState` / `EncounterResolver` / `SceneArmyOrderFlow` 回合结果取结构化事实；
  - 实时战斗从既有战斗回调/流程事件取关键事实（`FormationCombatSystem` 减员/阵破、旗手阵亡、死亡/减员计数、场景流程里程碑、主将大旗事件等），禁止在 `applyDamage` 热路径逐击写日志。

### 2.2 战报数据契约（草案）

```text
BattleReport {
  schemaVersion: 1,
  id: string,                    // 稳定唯一 id：battle:<gameId>:<playerId>:<seq>（或 bootNonce 拼接）
  gameId: string,
  playerId: string | null,       // 历史战报按玩家归档/查询的键
  type: 'strategic.siege' | 'strategic.assault' | 'strategic.field'
       | 'strategic.raid' | 'realtime.battle',   // 战斗类型
  tags: string[],                // 战斗类型标签 + 场景/战役/特殊标签，如 ['siege','city','s09','boss','night']
  startedAt: number,             // 现实时间戳
  endedAt: number,
  realDurationMs: number,        // 现实持续时间（即时战报“分钟”口径）
  gameDay: number | null,        // 战略战斗时的游戏日
  location: { sceneId?, nodeId?, name?, x?, y? },
  sides: [{ factionId, armyId, name, commanderHeroId?, commanderName?, troopStart, troopEnd }],
  outcome: 'attackerWin' | 'defenderWin' | 'draw' | 'retreat' | 'aborted',
  summary: string,               // 一句话总览
  milestones: string[],          // 本场出现的关键节点（enum，见 2.4）
  entries: BattleReportEntry[]   // 回合/时间轴条目
}

BattleReportEntry {
  order: number,
  kind: 'start' | 'round' | 'period' | 'milestone' | 'end',
  round?: number,                // 战略战斗第几回合
  tSec?: number,                 // 现实时间：战斗开始后第几秒
  milestone?: string,            // 关键节点枚举
  text: string,                  // 中文战报行
  metrics?: { ... }              // 结构化数值：双方减员、剩余兵力、阵破队列、旗手死亡数等
}
```

### 2.3 采集与生成流程

1. **开战**：战斗流程（战略回合开始 / 实时场景战斗开始）调用 `battleReport.beginSession(...)` 创建内存草案，记录类型、标签、双方、地点、初始兵力，追加 `start` 条目。
2. **进行中采集**：
   - **战略**：每回合结算后追加 `round` 条目，节点状态跃迁追加 `milestone` 条目（见第 3 节）；
   - **实时**：
     - 每 **60 秒现实时间** 追加一条 `period` 摘要：双方累计减员/现存兵力、最大队伍阵破情况、旗手阵亡数、夺旗/斩将等累计；
     - 关键节点即时追加 `milestone`：最大队伍阵破（陷阵）、旗手被击杀、斩将、夺旗、先登、主将大旗相关事件等；
     - 计时由战斗循环按真实时间累加/定时检查，不做每帧全量扫描。
3. **战斗结束**：生成完整 `BattleReport`（`end` 条目 + 结果汇总 + 标签去重），写入 `BattleReportStore`；同时向主存档写入**仅引用**（如 `battleReportRefs` 中的最新 report id / 本场 id；或由 `playerId` 索引查询，不存战报正文）。
4. **中断/退出**：玩家中途离开战场按 `aborted/retreat` 收尾生成战报；战斗未完成时不写入主存档正文，避免半成品污染。

### 2.4 战斗类型标签与节点枚举

- **战斗类型（type）**：`strategic.siege` / `strategic.assault` / `strategic.field` / `strategic.raid` / `realtime.battle`。
- **标签（tags）**：类型标签（`siege`、`assault`、`field`、`raid`、`realtime`）+ 场景/战役标签（如 `s09`、`guangzong`、`boss`、`night`），供历史战报筛选与图标显示。
- **关键节点枚举（milestones）**：
  - 战略/攻城类：`wallBreached`（城墙破）、`gateCaptured`（攻占城门）、`firstLanding`（先登）、`formationBroken`（阵破/陷阵）、`commanderSlain`（斩将）、`bannerCaptured`（夺旗）、`supplyBroken`（断粮/断饷）、`citySupplyDepleted`（被围城池粮尽）、`siegeAbortedSupply`（缺粮饷无法持续围城）
  - 野战/即时类：`largestFormationBroken`（最大队伍阵破）、`flagBearerKilled`（旗手被击杀）、`formationBroken`、`commanderSlain`、`bannerCaptured`、`routed`（溃逃）、`mainBannerLost`（主将大旗被毁/被夺）
  - 按战斗类型决定可出现集合，有什么出现什么，不强制一场齐全。

### 2.5 存储与存档边界

- 新增 `BattleReportStore`（框架级独立存储）：
  - 浏览器侧推荐独立 IndexedDB 库/对象仓库（例如 `yijian18_battle_reports`，key = `reportId`，索引 `playerId` / `gameId` / `startedAt` / `type`），异步写入、按需读取，避免阻塞主线程与保存；
  - 提供 `saveReport(report)`、`getReport(id)`、`listReports({ playerId?, gameId?, type?, tags?, from, to, limit, offset })`、`deleteAllForTests?`（仅测试复用的测试库/独立命名空间，不污染正式数据）；
  - 历史战报**全部保留**（不做条数裁剪）；列表查询只取元数据摘要，点开详情再取 `entries`，降低内存与渲染开销；
  - 平台适配器：IndexedDB 后端支持；其他平台（如桌面壳/本地文件）通过同一接口适配；遵循现有 `IndexedDBAdapter` 框架能力。
- **主存档只存引用**：
  - 黑板/剧情状态只记录必要引用（例如当前/最近战斗的 `battleReportIds`、当前活跃 battle 草案 id），不复制战报内容；
  - 也可通过 `playerId` 在战报存储中直接归档和查询全部历史战报；新开档/读档后按同一 `playerId`/`gameId` 仍能读到历史战报；
  - 旧存档无该字段时按空处理，无需强制迁移；`schemaVersion` 保留后续扩展。
- **历史战报 UI**：
  - 新增“战报”面板（可复用现有模态面板框架/布局，入口放在世界地图/军团面板/主菜单的统一入口），列表支持按 **战斗类型标签** 筛选，显示开始时间、现实持续时长、地点、双方、结果、关键节点徽章；
  - 详情页按回合/时间轴展示 `entries`，关键节点高亮；
  - 现有 `WorldMapPanel` 围城详情保留“最新一行战报”，并增加“查看完整战报/历史”入口；点击哪行战报都读自 `BattleReportStore`。

---

## 3. B · 战略围城状态机与多回合战斗

### 3.1 围城状态机（新增状态）

在现有 `SiegeState`（`nodeId/kind/startDay/durationDays/losses/heroOutcomes/report`）上扩展结构化状态，旧字段与 `report` 字符串继续兼容：

```text
siege: {
  ...原有字段,
  schemaVersion: 1,
  phase: 'approach' | 'wall' | 'wallBreached' | 'firstLanding' | 'gate' | 'gateBreached' | 'city' | 'resolved',
  walls: { hp, maxHp, breached: boolean },        // 城墙耐久与城墙破
  gates: { hp, maxHp, captured: boolean },        // 城门耐久与攻占
  landing: {                                      // 先登：城墙攻击区域
    established: boolean,
    troopsOnWall: number,      // 已投入城墙的兵力
    progress: number,          // 攻占城门/清墙进度
    zone: string | null        // 城墙攻击区域标识（如 'east-wall'）
  },
  assaultTurns: number,        // 强攻/遭遇的已进行回合
  maxTurns: 30 | null,         // 强攻/野外 30 回合上限
  events: [                    // 结构化节点事件（与 report 文本并行）
    { round, day, type: 'wallHit'|'wallBreached'|'firstLanding'|'gateHit'|'gateCaptured'|'formationBroken'|'commanderSlain'|'bannerCaptured'|'draw'..., text, metrics }
  ],
  report: [ ... ]              // 保留旧字符串数组（兼容旧档/旧 UI）
}
```

### 3.2 围城每日行动与状态跃迁

- **入城前（城外阶段）**：攻方每日按行动策略（默认优先级可由守城状态/器械/兵力配置决定）分配：`拆城墙` / `先登登城` / `攻城门`；守方据城墙/城门耐久与守军反击。
  - 城墙耐久归零 → `wallBreached`（城墙破）：城墙节点出现攻击区域，攻方可进入城墙/城内方向；
  - 先登条件满足（有登城手段/达到登城阈值）→ `firstLanding`（先登）：在城墙建立攻击区域，每日可**持续投入兵力上墙**，推进攻占城门；
  - 城门耐久归零或先登推进满 → `gateCaptured`（攻占城门）：城门易手，可直接进入城内攻击；
  - 城墙破或攻占城门后，进入 `city` 阶段（城内巷战/清剿守军与守将）；
  - 守军耗尽 / 守将斩将 / 夺旗等对应胜负解锁（复用现有 `onHeroCapture`、`BattleResult`、城破/关破链）。
- **推进与损耗**：在现有 `EncounterResolver` 战力因子链（兵力、士气、主将权重、城防等级、守军、地形等）上叠加城墙/城门/先登/城内阶段修正；每日仍产出兵力/资源/城防损耗，并同步写 `siege.events`（结构化）与 `siege.report`（旧字符串行）及战报 `round`/`milestone` 条目。
- **攻城器械/工坊**：本模块不强制实现工坊器械，但预留影响“先登/拆墙/破门”的阶段参数入口（未来器械接入只调权重）。
- **城/关差异**：城池侧重城墙+城门+先登；关隘可简化（按配置 `kind='pass'` 减少城墙/先登节点或直接攻门）。
- **内容配置**：城墙/城门基础耐久与先登参数按城市/关隘等级和 `worldLocations`/工程配置（缺省走引擎默认表），不把数值硬编码到场景 JSON。
- **围城不设回合限制**：围城逐日回合持续进行（唯一的持续条件是后勤——粮道/军粮/军饷充足，见 3.3），不设 30 回合上限，也不因回合数到期判平/自动撤围；直到城破/关破、守军耗尽、斩将/夺旗、玩家主动撤围、介入结算或后勤断绝等明确结果才结束。旧 `durationDays` / `siegeTimeout`（城 30 日 / 关 14 日自动撤围）在实现时取消围城到期终结行为（字段可保留用于兼容旧档/展示，但不再作为强制结束条件；旧存档读回的既有围城也不因到期立即判负）。

### 3.3 围城后勤消耗与粮道约束

- **攻方每日消耗**：围城期间，攻方每日消耗军粮与军饷（按在围兵力/兵种构成与现有日耗口径计量，骑兵等按现有倍率；复用 `FoodLedgerSystem` 的军团粮草日结与现有军需/军饷账本，不新增第二套库存）。围城日切先做后勤检查与扣减，再推进战斗回合。
- **粮道要求**：围城军必须保持通往己方粮道/后方（城池、营地、友军据点、运输线等）的有效补给线。
  - **无粮道**：无法获得补给，按军粮/军饷库存逐日消耗；库存不足或第 2 日起仍无粮道 → 无法持续围城。
  - **缺军粮 / 缺军饷**：任一不足以支付当日围城消耗 → 无法继续维持围城（不进入下一回合战斗推进），按既有粮尽/断饷惩罚（士气下降、逃散减员等）并**中止围城**：攻方撤围（沿用 `_finishSiege` 的败退/撤围与位移回退逻辑，新结束原因如 `supplyBroken`/`payShortage`）；若已有 `intervened`（玩家介入中）则按介入结算优先或介入失败后按断粮撤围。
  - **可恢复性**：玩家可在围城期间通过补给/运粮/打通粮道恢复库存与连通；恢复后下一天可继续围城（是否允许断粮当刻即中止或给 1 日缓冲，实现默认按“当日结算不足即中止”，可在配置中调宽限日）。
- **被围城池消耗**：被围城池每日同样消耗守军军粮/军饷（库存记录在城池/据点状态，属于被围方；多支攻方围同一城时**每日只扣减一次**，避免重复扣除）。城内存粮/军饷耗尽后：守军战力/士气逐日下降、逃散或投降倾向增加，加快城破/斩将/夺旗结果；被围城消耗与断粮事件同样写入 `siege.events` 与战报。
- **日结与防重复**：与现有 `FoodLedgerSystem.settledDay` 日结统一节拍与幂等标记；避免围城回合额外再扣一遍普通军团日耗（单一扣减出口：日结时先结算军团日常消耗，再结算围城/被围方额外消耗；或统一在围城日切中扣一次，按实现落点定，需在代码中明确唯一扣减源）。战报 `round` 条目记录双方粮饷余量/日耗与断粮提示，供玩家在大地图浮层/历史战报中判断围城能否持续。
- **事件与标签**：`supplyBroken`（断粮/断饷）、`citySupplyDepleted`（城中粮尽）、`siegeAbortedSupply`（因缺粮饷撤围）进入战报节点与 `army.siegeReport` 结构化字段；大地图围城浮层增加粮饷/粮道状态提示（可复用现有浮层战报行）。

### 3.4 强攻与野外遭遇（多回合、30 回合平局）

- `assault`（强攻）与 `field`（野外遭遇）由现有“一次 `resolve(fight)` 定胜负”改为**多回合结算**：
  - 每回合记录双方兵力损耗、阵型/战果节点、攻方/守方态势；
  - 最多 **30 回合**（`MAX_STRATEGIC_ROUNDS = 30`）；
  - 30 回合后仍未分出胜负 → `draw`（打平）：双方按现有撤退/消耗规则收尾，记录平局战报并写回双方兵力/位置/冷却；具体平局后的军令状态（原地驻守/退回上一节点）沿用现有 retreat/遭遇冷却机制。
  - 强攻围城状态继续挂 `armyStates[].siege`（`mode='assault'`），回合数记录在 `siege`/`battle` 中，便于介入弹窗和读档恢复。
- 亲自介入：`interveneSiege` 暂停自动回合；实时战斗完成后 `finishSiegeIntervention` 将胜负/伤亡回写，并把该实时战报与围城战略战报关联（同一场战斗的 `battleReportId` 链或合并节点），避免两套独立记录。

### 3.5 实时/主线战斗回合编排

- 主线战斗（S02 围剿、S09 广宗攻城、S11~S13 等实时场景）**按节点事件排列回合**写战报：
  - 每 **1 分钟现实时间** 一条 `period` 条目：双方已减员/现存兵力、最大队伍阵破、旗手阵亡累计等；
  - 关键节点即时条目：最大队伍阵破（陷阵）、旗手被击杀、斩将、先登、夺旗、主将大旗事件、溃逃减员等；
  - 复用各场景现有战斗流程事件（如 S02/S09 的 boss 斩将判定、S11 云梯登城提示等）接入统一采集 API，不重复实现判定。

---

## 4. C · 旗手系统

### 4.1 编组与容量

- **名额**：每支 NPC 队伍（`NpcSquadSystem` 的 `squad`，容量 ≤25，含残队）**恰好 1 名旗手**；旗手占用队伍 25 人容量中的 1 个名额，**不新增实体、不改变 25/100/500/1000 满编判定与池容量**。
- **站位**：旗手固定站在队伍方阵的 **C 位（最居中槽位）**：
  - 25 人 5×5 → 正中 (2,2) 槽位；
  - 16 人 4×4、10 人 3×3+1、≤9 人 3 列方阵 → 预计算离几何中心最近的槽位；
  - 槽位在 `NpcSquadSystem` 模块加载时静态预计算（`layout.flagBearerSlotIndex`），逐帧零计算；`_refreshSquad` 按存活成员重排时保证旗手标记绑定到当前位于 C 位的存活成员（考虑残队重排后 C 位仍由旗手/最接近中心者担任，规则写入实现）。
- **选择**：新成员入队/重排时保持 `squad.flagBearer` 引用稳定；如果原旗手阵亡或被移出，从剩余成员中重新指定 1 名（仍占 C 位逻辑）——避免队伍无旗状态除非全员阵亡。
- **实体标志**：只给该成员加逻辑标记（如 `entity.isFlagBearer = true`、`entity.npcSquad` 关联），表现上在小兵身上绘制旗帜（单兵小旗/背部旗标），**不新建旗手实体**，不影响 AI/碰撞实体数量。

### 4.2 旗手不可点杀与阵破联动

- **不允许点杀**：旗手不进入玩家鼠标/技能选中目标列表，也不作为 AI 的独立目标；不能通过单体攻击/技能直接点选击杀。
- **死亡路径（确定性，无随机）**：
  - 非阵破状态：正常池化减员按外圈/前排先倒，C 位旗手最后才可能随池减员；队伍被全歼时随最后一次减员阵亡。
  - **阵破状态**（`FormationCombatSystem` 的 `formationBreak` 达到满值、`broken` 生效）：旗手 C 位保护失效；在该队阵破期间的下一次池减员判定中，**优先带走旗手**（确定性），旗手阵亡并触发后续行为；若阵破期间无减员直至破阵恢复，则旗手不死（保护恢复）。
  - 说明：旗手不可点杀 ≠ 不可被池化减员波及；阵破联动使“陷阵/阵破”成为击杀旗手的唯一可控手段。
- **旗手阵亡事件**：`FormationCombatSystem`/减员流程识别被移除成员是否为旗手，发事件 `formation.flagBearerKilled`（进战报里程碑与 HUD 提示），并锁定该队指挥。

### 4.3 旗手阵亡后的队伍行为

立即执行，**无 30 秒延迟**：

1. **拒绝新指令**：该队标记 `commandLocked = true`（或 `noFlag`）；玩家/军团/系统后续下达的新移动、姿态、目标指令对该队不生效（可给 HUD 提示“旗倒，军令不通”）。
2. **按士气裁决**：
   - 士气取队伍归属方士气（玩家军团读 `CompanionSquadSystem` 士气；敌人/将领队伍读所属军团/阵营士气或 `armyStates[].morale`；无来源时用默认值 60，具体接入按实体来源定）；
   - **士气 ≥ 50**：原地防守——写入 `hold` 姿态、以当前位置为驻点（复用现有 hold 语义：原地驻守，进入警戒范围仍会还击，但不主动追击/不移动）；
   - **士气 < 50**：逃离战场——切入溃逃状态，向最近战场边缘/屏幕外移动（可用现有 `flee` 姿态速度参数或专用 `routed` 状态），到达战场边缘或屏幕外即从场景消失。
3. **军队同步减员**：
   - 逃跑队伍消失时（以及溃逃过程中若继续损失）把队伍剩余人数按**阵亡/溃逃减员**结算，写回对应兵力池：玩家军团 `CompanionSquadSystem` 名册/后备与 `ArmyOrderSystem` 兵力、敌方则写回其战斗池/场景敌人计数/战略 `manpower`/`warState` 等；
   - 走统一的减员出口，避免与实体死亡/场景清理重复扣减；溃逃消失不产生战利品与任务击杀计数（或按既有任务口径区分 `deserted`），需在实现时与现有任务/战报统计对齐。
4. **与将领/主将区分**：`squad.commander`（Boss/将领）与 `squad.flagBearer`（旗手）为两个独立角色；Boss 队伍同样有旗手；将领阵亡逻辑保持现有 `resolveCommanderSideMembers` / 斩将流程不变。

---

## 5. C · 主将大旗与指挥范围

### 5.1 主将大旗单位

- **新增单位**：主将大旗（每支军队/军团 1 个，逻辑单位/独立实体），归属军队（`armyId`/`factionId`），与 25 人编制容量无关，不计入 `NpcSquadSystem` 队伍成员。
- **本质：也是小兵（2026-12-26 用户裁定）**：大旗只是把兵图换成举旗小兵，与其它小兵共用 `ArmyCommandSystem` 姿态机：挂 `movement`（`bannerSpeed` 90 = 普通小兵基准，按姿态倍率正常跑位，不再有高速冲刺）与 `commandState`，经 `registerMainBannerUnit` 入列，跟随将领（`escort`，队尾阵位）/ 原地防守（`hold`）/ 移动目标 / 阵型变形与其它小兵一致；**不占军队人数**（无 `squadMember`，不计名册/兵力池/队伍编制；`NpcSquadSystem.isCombatNpc` 与 `ArmyCommandSystem.getUnitCount/getAliveUnitCount` 均排除 `isMainBanner`）；不参与施工与担架搬运。
- **属性（2026-12-25 用户裁定）**：
  - **无攻击力**：无 `combat` 组件，姿态机对 `isMainBanner` 不索敌、不追击、不攻击；
  - **体型与普通小兵一致**（约 40×52，独立资产 `war.main-banner.soldier` 132×160，小兵扛旗）；
  - **初始落位（2026-12-26 调整）**：新建时落在主将背后（主将朝向的反方向 3~5 个身位，1 身位≈32px，`clamp(spread+32, 96, 160)`）；其后走位完全由军团姿态机按当前档位决定；
  - **阴影（2026-12-26 用户裁定）**：只按扛旗小兵体型计算（约 40×52，`shadowProfile.bodyWidth/bodyHeight`），不计算旗面精灵阴影；`ShadowRenderer` 的基础贴地影、点光长影与 `resolveEntityShadowGround` 同源生效。
- **被攻击条件/夺旗（2026-12-25 用户裁定）**：
  - **主将未阵亡前不可被攻击**（`FormationTargetRules.isRearTargetLocked` 对站立大旗永久锁定，`CombatSystem` 拦截攻/伤，AI/军团索敌跳过）；
  - **主将阵亡时**：大旗摔倒（侧倒）、从姿态机注销并停速、解除不可攻击，同时发 `bannerCaptured`「夺旗」战报里程碑并触发 `onBannerCaptured` 回调（对方达成夺旗奖励）；倒旗后被毁走 `mainBannerLost` 并**必定掉落**「XXX的主将大旗」。主将复活时大旗重新立起并重新入列姿态机。
- **表现**：大旗单位绘制「一名小兵双手扛旗杆、杆顶立大旗」（独立资产 `war.main-banner.soldier`，运行时按 Manifest 懒加载；2026-12-25 用户裁定不用马车）；HUD 可标识。
- **无单独右键功能（2026-12-26 用户裁定）**：右键点在旗上按普通右键处理（短按走 MovementSystem、长按开一级战场指挥轮盘），不再有「主将大旗」轮盘/选中态/模式切换；`ArmyCommandWheel` 无 `banner` 页；`MainBannerSystem` 不再提供选中/模式 API。
- **光圈/范围形状（2026-12-26 用户裁定）**：大旗影响范围与营地半径一样大，形状是斜 45° 2.5D 椭圆（`BlueprintFenceGeometry.ISO45_CAMP_ELLIPSE`，与圆营预设同源），不是正圆；`MainBannerSystem.render` 用 `ctx.ellipse` 绘制同一椭圆（柔光垫底 + 亮金虚线主圈：普通态 alpha 0.18/0.70、线宽 5/2；指挥态 0.30/0.95、线宽 8/3）；已无选中金环。

### 5.2 指挥笼罩（2026-12-25 用户裁定：旗帜的主要作用；2026-12-26 椭圆化）

- 站立大旗为圆心、与营地半径同大的**斜 45° 2.5D 椭圆**（`{ radius, ellipse }`，半径取营地实际半径 `campFoundation.getCampRadius()`/`campRadius`，无营地回退 780）范围内的小兵才算**受旗帜指挥**；不限制主将/玩家角色移动范围。
- 判定：`ArmyCommandSystem.isInCommandRange` 按 `(u/(a·R))²+(v/(b·R))² ≤ 1`（u/v = 相对大旗偏移投影到椭圆长短轴；无 ellipse 的旧提供器回退正圆距离）；绘制与判定共用同一 `ISO45_CAMP_ELLIPSE` 参数。
- 指挥范围内：军团单位享受阵型战斗加成（`ArmyCommandSystem.getCombatProfile`）；指挥范围外：阵型加成回退方阵基准 1.0，`assault/advance/charge` 单位不再脱队追击、收拢回旗下。
- 倒旗（主将阵亡）后指挥笼罩失效，范围圈不再绘制。
- 范围圈在军队指挥态（选择军团/战场指挥轮盘/军队模式/指挥条激活）时高亮，普通探索时仍保持清晰可辨（不再近乎透明）。

---

## 6. 阵破、后排目标解锁与陷阵口径

- **唯一判定**：只认**军阵阵破**（模块 16 的 `formationBreak` / `isFormationBroken` 节点状态），不做“宽度半径两倍内不能绕过”的几何/物理阻挡。
- **目标解锁规则**：
  - 敌方有效阵型（军阵有效池）**未阵破**时：其**后排/关键目标**——远程单位、后勤单位、主将大旗——不可被敌方近战/单体技能直接选中攻击（AI 与玩家技能目标选择/`FormationCombatSystem` 路由保持一致，将此类攻击路由回敌军前排/有效池）；
  - 敌方有效阵型**阵破后**：后排远程/后勤/主将大旗解锁，可直接攻击/夺取；
  - “近战最先打到对面远程 = 对面阵型破了”在本口径下自然成立：能打到远程即要求已阵破（无需额外检测；不再实现前后排像素判定）。
- **陷阵**：仅保留破阵机制，不新增独立几何“陷阵”动作；战报中 `陷阵/阵破` 里程碑对应某有效池首次进入阵破（`formationBreak` 满值）的事件。
- **与已有实现的关系**：现有 `FormationPool.resolveFormationPool` 的阵破降级（高层回退方阵块 / 方阵块散为单兵）、`FormationCombatSystem.isFormationBreaker`（将领/亲卫特性 + 骑兵 charge）、`FormationHud` 阵破显示继续沿用；本模块在其上增加“阵破→旗手暴露 / 后排目标解锁 / 战报里程碑”。
- **同兵种分池**：现有 `partitionFormationPoolByUnitClass` 保留为后续/辅助能力；本模块不依赖“同兵种分池”和前后排几何来判定陷阵/阵破。

---

## 7. 事件与数据流

```text
战略战斗（围城/强攻/遭遇）
  EncounterResolver/SiegeState 回合结算
    -> siege.events + siege.report（旧兼容）
    -> BattleReportSystem.addRound() / addMilestone()
    -> 战斗结束 -> finalize -> BattleReportStore.saveReport()
    -> 主存档仅存 reportRef/id（或按 playerId 查询）

实时战斗（主线/野战/城战）
  FormationCombatSystem 阵破/减员回调、旗手阵亡事件、斩将/夺旗/先登流程事件
    -> BattleReportSystem.addMilestone()/counters
  BattleSession 定时器（现实 60s）
    -> addPeriod()（双方减员/剩余/最大阵破等摘要）
  战斗结束/退出
    -> finalize -> BattleReportStore.saveReport()
    -> 主存档仅存 id/引用

战报 UI
  BattleReportStore.listReports(filter by type/tags) -> 列表
  getReport(id) -> 时间轴/回合详情
```

---

## 8. 代码落点（预计）

| 能力 | 新增/修改 |
|---|---|
| 统一战报服务与纯函数 | 新增 `src/systems/BattleReportSystem.js`（session、条目构建、统计、finalize）+ 单测 |
| 独立战报存储 | 新增 `src/platform/save/BattleReportStore.js`（IndexedDB 适配、按 playerId/gameId/type/tags 查询） |
| 历史战报 UI | 新增 `src/ui/BattleReportPanel.js`（列表/筛选/详情；模态与键鼠/手柄输入接入现有 UI 模式） |
| 战略围城状态机 | 扩展 `src/systems/world/SiegeState.js`、`EncounterResolver.js`、`src/core/scene/SceneArmyOrderFlow.js`、`WorldMapPanel.js`；强攻/野外 30 回合与平局；围城每日军粮/军饷/粮道检查与被围城消耗（复用 `FoodLedgerSystem`/军需账本/粮道）；旧档兼容与 `schemaVersion` |
| 旗手 | `NpcSquadSystem.js`（C 位/旗手标记/残队确保 1 名）、`FormationCombatSystem.js`（阵破联动旗手阵亡、拒绝新指令、士气裁决、溃逃减员）、`FormationHud.js`（旗手/阵破状态展示）、`AISystem`/`ArmyCommandSystem`（`commandLocked`/`routed` 行为落实） |
| 主将大旗 | 新增主将大旗单位/系统（可参考 `TransportCart`/载具实现：无攻击、慢速移动、后排跟随）；`SceneGameplaySystemAssembler.js` 装配；HUD 指挥范围圈（`SceneArmyCommandInputFlow` 或专用 HUD 层） |
| 实时流程接入 | S02BattleFlow / S09RefugeeFlow / S11S14 / S12 / S13 的既有斩将/先登/夺旗事件调用 `BattleReportSystem` 里程碑接口 |
| 后排目标解锁 | `CombatSystem` 目标过滤/`AISystem` 目标准入/`FormationCombatSystem` 路由统一读取目标池 `isFormationBroken`（玩家点选与 AI 同口径） |

---

## 9. 分期实施建议

1. **阶段 1：统一战报系统骨架 + 现有战斗接入**
   - `BattleReportSystem` 数据契约/session/finalize；`BattleReportStore` 独立存储；历史战报面板；
   - 接入现有围城（`SiegeState` 每日回合→ round 条目 + 现有事件转 milestone）、强攻/野外遭遇、即时战斗（每 60s 摘要 + 阵破/减员/斩将等事件）；
   - 先保证“记录-完成-生成-入独立存储-主存档只存引用-历史可查”闭环。
2. **阶段 2：战略围城状态机与多回合战斗**
   - 城墙/城门/先登/城内阶段、每日行动与状态跃迁、结构化节点事件；
   - 围城每日军粮/军饷消耗、粮道检查（无粮道或缺粮饷→中止围城/撤围）、被围城池每日消耗与粮尽效果，接入战报与浮层提示；
   - 强攻/野外遭遇多回合（上限 30 回合，平局规则）；亲自介入战报合并；旧档兼容。
3. **阶段 3：旗手与阵破联动**
   - 每队 1 旗手（含残队、占容量、C 位、身上旗标、不可点杀）；
   - 阵破→旗手保护失效/优先减员；阵亡→锁指令→按士气（≥50 hold / <50 逃至边缘消失）、军队减员、战报里程碑。
4. **阶段 4：主将大旗与后排目标解锁**
   - 主将大旗单位（无攻击、慢速、后排跟随、不限制主将移动）；HUD 指挥范围圈；
   - 统一“未阵破不可选中后排远程/后勤/主将大旗，阵破后解锁”；补齐战报/夺旗/斩将联动；
   - 验收：战略/实时战报、历史战报、旗手与主将大旗行为、阵破解锁均无回归。

---

## 10. 风险与工程约束

- **性能**：战报只在关键节点与 60 秒周期记录，聚合计数在池级/战斗流程层更新；`CombatSystem.applyDamage` 热路径不逐击写日志、不创建对象；战报 UI 与存储读取异步/按需；旗手仅成员标记（不增实体）；主将大旗每军 1 个单位。
- **存档**：战报独立存储，主存档只存 id/引用；`SiegeState` 结构扩展带 `schemaVersion`，保留旧 `report` 文本兼容；旧存档可正常读取（缺字段按默认值补）。
- **数值口径**：士气来源、溃逃减员与击杀统计分离、主将大旗速度/指挥范围半径、阵破后后排解锁的具体目标分类（远程/后勤/大旗标签来源）、围城日耗倍率/缺粮饷宽限日/城池守军日耗与粮尽效果曲线需在实现前以配置常量给出默认值，保持可调。
- **后勤防双扣**：围城军日耗与普通军团日耗、被围城日耗与市政日耗必须明确唯一扣减源（复用既有 `FoodLedgerSystem`/军需账本节拍与幂等日结），多军围同一城每日只扣一次城库存；粮道判定复用现有补给线/运输体系，不新写平行逻辑。
- **既有流程**：改变强攻/野外遭遇单回合为多回合会影响现有 `SceneArmyOrderFlow.encounter` 测试与 `EncounterResolver` 测试；实现时按新语义更新用例并保持 `army.siegeReport` 等事件兼容（新增结构化字段，不删旧字段）。

---

## 11. 确认项

本方案已按前述用户裁定整理；如无异议，按阶段 1→4 实施。围城已明确不设回合限制（不设 30 回合上限，也不因到期自动撤围）。实现前仅需确认实现参数默认值（主将大旗速度、指挥范围半径、非玩家队伍士气来源与默认值），均可先在配置/常量中给出默认值再调整。
