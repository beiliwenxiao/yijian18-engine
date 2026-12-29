# M5 · 地质关卡布置、任务/教程编排与里程碑总验收

> 所属总纲：[spec.md](spec.md) · 覆盖里程碑：**M5（地质布置、任务教程与总验收）**，并规定 M1~M4 各里程碑的验收纪律与旧规格修订清单。
> 本文所有任务 / 教程 JSON 字段均已对照项目实查源码与现有配置核实（`quests.json`、`QuestRuntime.js`、`tutorials.json`、`TutorialSystem.js`、`triggers.json`、`TriggerCatalog`），可直接照结构录入。

---

## 1. 地质矿带与辖区产业关卡布置规范（策划作业流程）

### 1.1 核心布置原则：给方向，不给精确坐标；圈选必有所得，但不保证在营边

1. **选址差异真实存在**：
   - 平原/河口/村落附近：适合布置农田产业与可再生的木/草 `flora`；通常**没有**富铁矿脉（或只有很远的小贫矿）。
   - 山麓/岩壁/峡谷/既有矿坑外围：按地质带布置 `iron_vein_rich` 与 `iron_vein_poor`。富矿带全图稀缺（例如宛城山脉、下曲阳山系各成一条矿带），靠近官道但与城池有一定距离，形成「运输要走路、守卫要派人」的缓冲区。
2. **「指引区必中」布点数学法则（防任务卡死的关键）**：
   - 若任务或 NPC 提示玩家「去某片山麓勘探」（用区域锚点 `guideZoneId` 引导），**该区域锚点 `(gx, gy)` 周围 600px 半径内必须至少布置 1 个铁类 `direct` 矿点**。
   - 因为远勘勘探半径 `surveyRadius = 900px > 600px`，玩家只要在指引锚点附近任意位置（偏差在 300px 以内）圈选勘探，目标 900px 圆就**100% 覆盖至少一个铁矿点**，完成揭示！
   - 而矿点自身坐标不必画在地面箭头正中心：引导圈指到「山麓一带」，具体矿点藏在这一带的山脚/树后/岩缝旁，玩家完成任务后走到矿点 76px 交互半径内才能采集。
3. **绝不阻挡与穿模**：
   - 矿节点 placement 若自带碰撞多边形（参照 `S01` 枯木可配 `collision` 多边形，见 `S01-node-wood-3`），摆放后必须检查不堵住主路径、营门、传送点、剧情撤退区与骑兵通道。
   - 矿点与营地栅栏圈默认保持 ≥260px 净距（M1 校验器 `warnings` 提示）；初始 S02 营地预置的塌方摆设位（约局部 `(754, 527)`）**不再放铁脉**，避免旧玩家误以为“原来那个地方就该有矿”——铁脉往山林/岩壁方向布置。
4. **守卫与风险配置**：
   - 野外小贫矿（`tier: 'poor'`）：初期给玩家练手，`guardUnitIds: []` 或只在 200~300px 外配少量山贼游荡（不填 `guardUnitIds` 或填游荡山贼 placement id 均可——若填了 `guardUnitIds`，民夫外勤就必须先清掉他们才肯去！给纯新手第一处矿**不要填 `guardUnitIds`**，确保玩家一探到就能立刻派民夫体验外勤闭环！）。
   - 富矿带（`tier: 'rich'`）：配置守矿营地敌人 placement ids 写入 `guardUnitIds`，并在 `resourceDeposits` 对应 `nodeRef` 上可配 `riskEvents`（如沿用枯木式噪音引敌 `{ type: 'noise', chance: 0.3 }` 放库定义，注意 `riskEvents` 是 `library.resourceNodes` 条目级字段，`node.iron_vein_rich` 若配了 `riskEvents` 会被所有引用它的节点共享——只想给富矿加风险就单独建库条目或在 placement `overrides` 里覆写 `riskEvents`（若 `PlacementSpawner` 支持 `overrides.riskEvents`，M1 实现时核对 `ResourceNodeComponent` 构造是否合并 placement `overrides`；不支持就放库条目共享即可））。

### 1.2 首批内容落地清单（数据量控制，够用能验证闭环即可）

| 层级 | 建议数量与位置（策划在场景编辑器实际落点后回填） | 对应配置 |
|---|---|---|
| 新手引导贫铁矿（无守敌） | S02 营地东侧/东南侧山林边缘 2 处（距 S02 默认营址 1200~2400px，超出 1000px 初勘圈！逼玩家用一次远勘或亲自走过去发现，**不能落营白送**；另在距默认营址 800px 外再放 1 处供“近处也有惊喜”差异化选址对比） | 2~3 条 `mode: 'direct'` `tier: 'poor'` `deposits` + `dep-S02-iron-*` placement |
| 区域中等铁矿区（少量守卫） | S03 / S04 区域山系各 1 片，每片 2~3 条贫矿 + 1 条富矿，配 2~3 名山贼守卫 placement id | 6~8 条 `mode: 'direct'` `deposits` |
| 战略富矿带与城池产业矿 | 宛城（S05）与下曲阳（S12）周边按既有矿场据点设 `hinterlandSites` `mine` 产业（`mode: 'city'`，`placementId: null` 情报点）；各城近郊配 1~2 块 `farm`（其中一部分 `followHostCity: true`、`baseYieldPerDay: 20` 左右） | `hinterlandSites` 8 城全覆盖（每城至少 1 块 `farm` 保底粮，产铁城另配 `mine`，不设铁产的城铁就靠贸易/调拨） |
| 远方产业情报点 | 每处未默认公开的矿场产业配 1 条 `mode: 'city'` `deposits`（`depositId` 与 `hinterlandSites[].depositId` 互指），玩家远勘后可在大地图看到矿场图标与基础产出情报 | `deposits` 中 `mode: 'city'` 条目 |

> **重要说明**：`hinterlandSites` 中的城如果没有在初始 `locationStates` 里给足初始存粮，启用人口日耗粮后前 2 天虽有宽限期，但第 3 天可能触发饥荒扣民心。因此 M4 配置 `hinterlandSites` 时必须同步核对 `locationStates` 各城初始 `resources.food`：初始存粮 + 日产出至少够该城人口前 5 天口粮（例如 1000 人日耗 10，初始库存至少 50~80 粮），让玩家开局看到的是「正常城市略有结余」而不是「全城天天闹饥荒」。

### 1.3 策划编辑器工作流：placement 为准，目录自动生成/核对（防双份坐标写错）

用户偏好提升策划效率，禁止策划在两个 JSON 里手抄两遍 `x, y`：
- 策划的唯一摆放入口是**场景编辑器**：把内容库资源节点 `node.iron_vein_rich` / `node.iron_vein_poor` 拖进场景，把 placement `id` 改为规范命名（如 `dep-S03-iron-03`），设 `spawnWhen = { blackboardKey: 'storyState', path: 'prospected.S03.iron03', equals: true }`（M1 可提供场景编辑器“新建勘探矿节点”快捷模板自动填好 `kind/group/tags/spawnWhen` 骨架，避免手敲 JSON）。
- **一键同步目录工具（M1 静态校验器顺带提供的纯函数 `buildDepositsFromPlacements` + 编辑器按钮/脚本）**：扫描各场景 placement 中 `tags` 含 `'prospectVein'` 的对象，自动生成/更新 `resource-deposits.json` 的 `deposits` 条目：
  - 自动写入：`id`（取 `placement.id` 对应 depositId 或新建稳定 id）、`placementId`、`sceneId`、`nodeRef`（取 `ref`）、`x`、`y`（原样取 placement `x/y`）、`itemId`（取库节点 `itemId`）、`resourceKey`（由 `toLedgerResourceKey(itemId)` 推导）、`resourceType`、`factPath`（由 `spawnWhen.path` 去掉 `prospected.` 前缀得到）。
  - **已存在条目的策划手填字段绝不覆盖**：`tier`、`guardUnitIds`、`hintSector`、`hintText`、`mode`、`siteId` 保持原值（只有新追加的条目才写默认 `mode: 'direct', tier: 'poor', siteId: null, guardUnitIds: []`）。
  - 输出 diff 预览/写回 JSON 文件（沿用编辑器工程文件写入 API，不直接绕过编辑器外部改文件导致内存覆盖——记住 memory 教训：LibraryEditor 等编辑器若缓存了旧数据，外部改文件后需刷新或走编辑器保存接口，避免被旧草稿回写覆盖！工具直接改磁盘 JSON 后提示“请刷新场景编辑器页面后再编辑”）。

---

## 2. 任务与教程原生契约速查（全部实查通过）

| 机制 | 实查格式 / 位置 | 约束 |
|---|---|---|
| 任务定义结构 | `project/quests.json`：`{ id, category, description, scenes, when, rewards, steps }`；开始条件 `when: { "type": "event", "event": "sceneEnter", "params": { "sceneId": "..." } }`（`quests.json` L382-388） | `rewards` 条目形如 `{ "type": "items", "items": [{ "itemId": "...", "count": N }] }` |
| 对话步骤 | `{ "id": "...", "type": "dialogue", "title": "...", "dialogueId": "dialogue.xxx", "await": true }` | `await: true` 等对话结束再继续 |
| 教程步骤 | `{ "id": "...", "type": "tutorial", "title": "...", "tutorialId": "..." }`（`QuestRuntime.js:109` 只强制 `tutorialId`）；要换指定页签可用 `{ "type": "tutorial", "operation": "showStep", "tutorialId": "...", "tutorialStepId": "..." }`（`quests.json` L88-93） | **不阻塞任务主线的推荐写法是不写 `await`**（同 S01 `after.lightCampfire.2`），让教程与后续 `objective` 并行，玩家可自由跳过教程而不卡任务 |
| 自定义事件目标 | `{ "type": "objective", "id": "...", "title": "...", "objectiveType": "custom.event", "eventMatcher": { "type": "resource.surveyCompleted", "params": { ... } } }` | `QuestRuntime.js:92` 明确 `custom.event` 可免 `target`；`eventMatcher` 与触发器 `when` 同形（`params` 匹配 payload 字段，`QuestRuntime.js:200` 注释「与手写触发器 when params 同形」）。M5 编译验收时若发现 `custom.event` 外层包了一层，按编译输出调整 `eventMatcher` 内部键名 |
| 采集物品目标 | `{ "type": "objective", "objectiveType": "gather.item", "target": "resource.iron", "progressBy": "accepted", "requiredCount": 4, ... }`（`quests.json` L170-175 实证） | `progressBy: "accepted"` 按真实入包数量累计 |
| 事实事务目标 | `{ "type": "objective", "objectiveType": "commit.fact", "target": "story.camp.taskIronGathered" }`（`quests.json` L47/L98 实证） | **`target` 是 `commands.json` 中 `state.transaction` 的事务定义 ID，不是裸黑板路径**（`ObjectiveTypeRegistry.js:26,46` 实证）。任务完成事实由触发器执行 `state.transaction` 提交 |
| 条件目标 | `{ "type": "objective", "objectiveType": "state.condition", "when": { ... }, ... }`（`QuestRuntime.js:78-88`） | `when` 为状态条件表达式（用 `validateExpression` 校验），适合“库存达到 X”类条件；本方案主流程优先用上面三种更直观的目标 |
| 引导目标点 | `mapTargets: [{ "sceneId": "S03", "targetId": "<场景内真实 placement id>" }]` | `targetId` 必须指向场景真实存在的 placement/标记点，指到**区域引导锚点**而非隐藏矿脉本身；`inPlace: true` 表示不打地图引导（`QuestRuntime.js:95-96`） |
| 触发器匹配与动作 | `triggers.json`：`{ "id": "...", "once": true, "when": { "type": "gathering.completed", "params": { "itemId": "..." } }, "do": [ { "action": "state.transaction", "params": { "definitionId": "..." }, "stepId": "唯一步id" } ] }`（`triggers.json` L668-672、L871-875 实证 `action/params.definitionId/stepId` 形状） | 触发状态事务的 action 名就是 `"state.transaction"`，参数键为 `"definitionId"`，数组动作项带唯一 `"stepId"` |
| 教程信号规则 | `tutorials.json`：`"completionPolicy": "signal"` + `"signalRules": [{ "signal": "...", "threshold": 1, "conditions": [{ "field": "resultTag", "value": "ironFound" }] }]`，`"autoTrigger": false` | `TutorialSystem` 只消费当前显示教程；多条 `signalRules` 之间是 **“或”** 关系（任一规则满足即 `completeTutorial`）；`conditions` 内多条之间是 **“与”** 关系（`every`） |

---

## 3. 示例内容包：「探矿与立足」任务 + 2 个教程（策划可直接复制改场景 id）

设计意图：让玩家亲手体验一次完整小闭环——**对话引导 → 初勘认知 → 远勘找到铁矿 → 自由选择手挖或派民夫 → 铁料入仓 → 获得奖励并解锁后续认知**。玩家亲手挖也能过关，派民夫挖也能过关，绝不强迫特定玩法。

### 3.1 前置数据（非任务步骤，但要一起配齐）

1. **场景引导锚点 placement（在 `S03` 场景放一个普通静态标记点，不挂 `resourceNode`）**：
   - `id`: `"S03-prospect-guide-east"`，`kind`: `"item"` 或既有任务标记 prop（沿用 `S01` 标记 prop `ref`），放在东侧山麓边缘（保证其周围 600px 内按 §1.1 法则至少配了 1 个铁类 `direct` 矿点，而矿点本身不在锚点正脚下）。
   - 这个锚点**永远可见、只作 `mapTargets` 地图光圈落点**，本身无 `spawnWhen` 门控。
2. **`commands.json` 新增两个 `state.transaction` 事实定义**（仿照 `story.s01.campfireLit` 现有条目格式，把对应黑板布尔事实置为 `true`，幂等）：
   - `story.camp.s03IronVeinKnown`：表示「S03 区域的铁矿已被探明」。**由揭示统一入口自动提交**：在 `resourceDeposits.json` 顶层新增配置 `"regionIronFacts": { "S03": "story.camp.s03IronVeinKnown" }`；M1/M2 的 `revealAndRefresh` 在每次成功揭示后检查本次 `newlyRevealedDeposits` 中是否含 `iron` 类条目，若包含且对应 `sceneId` 配置了 `regionIronFacts`，则通过项目命令执行入口执行一次该 `state.transaction` 定义（附固定幂等 `operationId: 'fact:regionIronKnown:' + sceneId`，全存档只生效一次；代码侧调用具体入口名对照 `CanonicalStateTransactionService` 既有调用行接入）。无论初勘还是远勘揭示、无论接任务前还是接任务后探明，该事实都会成立，`commit.fact` 目标激活即完成！
   - `story.camp.taskIronGathered`：表示「玩家已获得铁料（亲手采入包或民夫运入营仓）」。提交方式完全走纯 JSON 触发器（见下条）。
3. **`triggers.json` 新增两条普通数据触发器（零代码，把两种采矿来源汇到同一个任务事实）**：
   ```json
   [
     {
       "id": "trg_task_camp_iron_gather",
       "once": false,
       "when": { "type": "gathering.completed", "params": { "itemId": "resource.iron" } },
       "do": [
         { "action": "state.transaction", "params": { "definitionId": "story.camp.taskIronGathered" }, "stepId": "commit-task-iron-gather" }
       ]
     },
     {
       "id": "trg_task_camp_iron_porter",
       "once": false,
       "when": { "type": "camp.veinDelivered", "params": { "itemKey": "iron" } },
       "do": [
         { "action": "state.transaction", "params": { "definitionId": "story.camp.taskIronGathered" }, "stepId": "commit-task-iron-porter" }
       ]
     }
   ]
   ```
   - `story.camp.taskIronGathered` 事务本身是幂等的，`commit.fact` 完成也只算一次；**玩家接任务前若已经采过铁**，该事实早已成立，`obj.obtainIron` 一激活就直接完成（`ObjectiveTypeRegistry.js:46`「任意 state.transaction 事实成立即完成」原生语义），不强迫玩家重复刷已经做过的事，尊重自主权。

### 3.2 `tutorials.json` 新增两条教程

```json
[
  {
    "id": "camp.prospect",
    "title": "勘探之法",
    "category": "camp-economy",
    "steps": [
      {
        "id": "camp.prospect.step.intro",
        "text": "营地不会凭空生矿。落营时的「营地初勘」只能看清近圈（约1000px）；更远的矿脉，要派队伍外出「勘探」查明。",
        "highlightTarget": false
      },
      {
        "id": "camp.prospect.step.action",
        "text": "在大地图选中己方队伍，或在营地页发起「勘探」并点选一片区域。成功派出队伍后本提示即完成。",
        "highlightTarget": false
      }
    ],
    "signalRules": [
      { "signal": "surveyStarted", "threshold": 1 }
    ],
    "completionPolicy": "signal",
    "pauseGame": false,
    "canSkip": true,
    "autoTrigger": false,
    "autoAdvance": false,
    "priority": 0
  },
  {
    "id": "camp.mining",
    "title": "采矿与入库",
    "category": "camp-economy",
    "steps": [
      {
        "id": "camp.mining.step.main",
        "text": "发现铁矿脉后，你可以装备铁镐亲自开采，也可以在己方 L2 军营的「外勤采掘」中增派民夫采矿。民夫自带工具，但矿脉会采空，仓库满时他们会停下等你清库。",
        "highlightTarget": false
      }
    ],
    "signalRules": [
      {
        "signal": "gatheringCompleted",
        "threshold": 1,
        "conditions": [{ "field": "itemId", "value": "resource.iron" }]
      },
      { "signal": "campVeinDelivered", "threshold": 1 }
    ],
    "completionPolicy": "signal",
    "pauseGame": false,
    "canSkip": true,
    "autoTrigger": false,
    "autoAdvance": false,
    "priority": 0
  }
]
```
> 教程开始/结束一览（给策划核对）：
> - `camp.prospect`：**开始** = 任务 step `tut.prospect` 执行；**结束** = 任意队伍成功发起远勘（`tutorialFlow.notify('surveyStarted')` 到达且未被跳过）；玩家手动跳过（`canSkip: true`）也不影响后续任务目标。
> - `camp.mining`：**开始** = 任务发现铁矿目标完成后的 after 段自动执行；**结束** = 「亲手采到 `resource.iron`」或「民夫外勤把任意铁料运入本阵营仓（`camp.veinDelivered`）」任一发生。

### 3.3 `quests.json` 任务定义示例

```json
{
  "id": "task.camp.prospect",
  "category": "main",
  "description": "营地周边有无矿脉取决于选址与勘探。探明一处铁矿并带回头一批铁料，打通军营锻造的第一道货源。",
  "scenes": ["S03"],
  "when": {
    "type": "event",
    "event": "sceneEnter",
    "params": { "sceneId": "S03" }
  },
  "rewards": [
    {
      "type": "items",
      "items": [
        { "itemId": "resource.iron", "count": 6 }
      ]
    }
  ],
  "steps": [
    {
      "id": "dlg.prospect.intro",
      "type": "dialogue",
      "title": "粮铁之忧",
      "dialogueId": "dialogue.camp.prospectIntro",
      "await": true
    },
    {
      "id": "tut.prospect",
      "type": "tutorial",
      "title": "勘探之法",
      "tutorialId": "camp.prospect"
    },
    {
      "id": "obj.surveyIron",
      "type": "objective",
      "title": "查明东侧山麓的铁矿脉（初勘或派队远勘均可）",
      "objectiveType": "commit.fact",
      "target": "story.camp.s03IronVeinKnown",
      "mapTargets": [
        { "sceneId": "S03", "targetId": "S03-prospect-guide-east" }
      ]
    },
    {
      "id": "tut.mining",
      "type": "tutorial",
      "title": "采矿与入库",
      "tutorialId": "camp.mining"
    },
    {
      "id": "dlg.prospect.found",
      "type": "dialogue",
      "title": "岩层见铁",
      "dialogueId": "dialogue.camp.prospectFound",
      "await": true
    },
    {
      "id": "obj.obtainIron",
      "type": "objective",
      "title": "取得铁料（亲采或派民夫运回营地均可）",
      "objectiveType": "commit.fact",
      "target": "story.camp.taskIronGathered",
      "inPlace": true
    }
  ]
}
```

**`step` 字段说明与实查校验对照：**
- 任务第 1 段非 objective 步骤只有 `dialogue` 与 `tutorial`：对话 `await: true` 播完后弹出 `camp.prospect` 教程（不阻塞任务图），随即激活 `obj.surveyIron`。
- `obj.surveyIron` 用 `commit.fact` 监听区域事实 `story.camp.s03IronVeinKnown`（由 `revealAndRefresh` 在揭示 `iron` 类矿时按 `regionIronFacts` 配置提交）：玩家既可以远勘查明铁矿，如果选址附近初勘恰好有铁也会算完成；如果玩家接任务前早已探明，本目标立即完成。地图光圈指向山麓引导锚点，不泄露矿点精确坐标。
- `dlg.prospect.found` 放在 `obj.surveyIron` 之后、`obj.obtainIron` 之前，按 `QuestRuntime.js:29` 规则自动归入 `obj.surveyIron` 的目标后编排触发器，在铁矿探明后依次播放「发现铁矿」对话、触发采集教程、激活 `obj.obtainIron` 目标，顺序清晰。
- 若策划后续想做一个“严格必须完成一次远勘动作”的独立挑战目标（不允许初勘或历史探矿抵算），再把对应步骤换成内置 `objectiveType: "custom.event"` + `"eventMatcher": { "type": "resource.surveyCompleted", "params": { "resultTag": "ironFound" } }` 即可（二者都无需改 JS）。
- `obj.obtainIron` 设 `inPlace: true` 不打固定点光圈（因为玩家可能去矿脉手采、也可能去仓库看民夫运矿，打单一坐标光圈反而误导）；任务标题明确写出两种途径都可以。若策划希望给“回营”一个引导点，把 `mapTargets` 指向己方营地仓库 placement id 即可。

### 3.4 对话文本要点（写入 `project/dialogues.json`，供文案/策划补全正式台词）

- `dialogue.camp.prospectIntro`：交代营地升 L2 后不能再靠“营边自动出铁”的老印象，铁料要看选址地质与周边勘探；告诉玩家「往东边的山麓一带派人去探一探」（对应 `S03-prospect-guide-east` 方向）。
- `dialogue.camp.prospectFound`：确认已查明铁矿位置（大地图图标已点亮），提示玩家「亲自带铁镐去挖」或「回营在外勤采掘派民夫」，并提醒富矿附近往往有守矿敌人，民夫遇到守军不会贸然上前。

---

## 4. 里程碑验收纪律与总验收清单

### 4.1 执行纪律（严格对齐用户全局规则，优先于任何“自动验证”惯性）

1. **一次只做一个里程碑**：M1 完成并获用户确认进入下一步后，才动 M2；以此类推至 M5。禁止跨里程碑同时铺开改动。
2. **禁止主动测试与验证脚本**：除非用户**当次明确**说「测试 / 验证 / 跑一下」，否则完成代码后**不运行** `vitest` / `npm test` / `npm run build` / `.trae/verify/` 脚本 / 浏览器自动化。允许做的轻量静态确认仅限用户偏好允许的 `node --check` 语法检查与 `Grep/Read` 核实写入。
   - 各里程碑文档里的「单测清单」是指**实现该里程碑时要编写的测试文件与用例内容**；是否当场执行这些测试，以用户当次指令为准。
3. **禁止自动 commit / push**：所有改动留在工作区，短回报改动文件、决策取值落实与已知边界；用户自己提交。共享文件若与其他会话未提交改动交错，先停下报告，不强行覆盖或回滚他人文件。
4. **既有失败与断言处理**：若用户要求跑测试，本里程碑新引入的失败必须修复；历史存量失败只记录、不改断言、不掩盖。已拍板行为变更 **D4-A** 会改变旧「一键调度直接虚空补缺口 / 紧急调拨可补建材」的语义，由此导致过时的旧测试断言必须在 M4 里程碑回报中逐条列出“旧断言内容 → D4-A 新拍板口径 → 修改理由”，经用户知情后同步更新，绝不偷偷改绿，也不借 D4-A 之名顺手改无关失败断言。
5. **手改后核实**：每次 `Edit/Write` 后用 `Read/Grep` 确认写入落盘；文档与按钮热键/提示文本用同一常量源。

### 4.2 各里程碑验收要点汇总

| 里程碑 | 必须满足的验收结果（实机/单测按用户要求执行） | 对应文档详单 |
|---|---|---|
| M1 | 新通用铁矿节点可正常采集；`spawnWhen` 未揭示不出现、揭示后调用既有刷新立即显形；S02 塌方假矿 `S02-camp-mine-point` 新旧档均不再出现、旧档已生成的被墓碑清理且切 chunk 不复活；脚夫 45s 虚空加铁彻底停止；`VeinLedgerService` 懒初始化、扣减、幂等与墓碑接口单测齐备 | [01 §7~§8](01-resource-contract.md) |
| M2 | 选址面板初勘预览与落营后所见一致（近圈无铁明确提示）；远勘可通过大地图/营地页「勘探」发起，开始/完成/中断/防重扣费条件全部符合状态机；三个 `resource.survey*` 事件在 `triggerCatalog.json` 可查并触发 `custom.event` 目标；进行中读档恢复不丢单不双扣；已探明图标在 `WorldMapPanel` 位置准确、未探明图标绝不泄露；`ARMY_ORDER_TYPES` 与九键军令顺序零变化 | [02 §10~§11](02-prospecting-survey.md) |
| M3 | 玩家手采入账与节点/账本余量 1:1 守恒（失败完整回滚背包与工具）；民夫外勤完全由玩家绑定人数与矿点、不抢工位民夫、不耗玩家铁镐；仓满不吞矿（卸货等待直至清库）；采空永久墓碑不复活；守敌未清 AI 停工但玩家可自由亲采抢矿；战时避难保护性停工战后自动复工；离线离屏结算不超产不虚空；民夫入仓发布 `camp.veinDelivered` | [03 §9~§10](03-mining-logistics.md) |
| M4 | `CityAdministrationService.settleDay` 真正接入日结序列且 `commitCities` 落 `locationStates`、`syncWarLogisticsState` 同步；旧 `CityAdministrationService.test.js` 默认配置下断言零修改通过；辖区产业按归属/完好度产出入城库，人口日耗粮先扣后判饥荒（2 天宽限）；换旗经 `syncCityFaction` 同步产业归属；S05 塌方联动减产一次且抢修后不复燃；城池采购与调运真实扣城库存、失败回滚；**D4-A** 落地（双源真扣库存、多源凑货不虚空补齐、紧急调拨仅限补军队口粮） | [04 §8~§9](04-city-hinterland-economy.md) |
| M5 | 引导区 600px 内有矿、900px 勘探圈必中的布点法则落实；「探矿与立足」任务全流程跑通：玩家全程亲自挖能完成、玩家全程派民夫挖也能完成、中途远勘失败重派不卡死、教程中途手动跳过不卡任务；任务奖励正确发放；`triggerCatalog.json` 事件与编辑器下拉显示正常 | 本文 §1~§3 |

---

## 5. 旧规格与历史文档同步修订清单（实现对应里程碑时同步加修订注，不篡改历史拍板过程）

> 做法：在旧文档对应章节开头或行末加「> **修订说明（YYYY-MM-DD）**：本条已被 [resource-prospecting-economy] 规格取代/调整……」的标注，保留原文留档可追溯，并更新 `spec.md` 状态行注明「部分经济条款已由勘探经济规格取代」。

1. **[camp-blueprint/spec.md](../camp-blueprint/spec.md)**（在 M1、M3、M4 分批修订对应段落）：
   - **§1.2 L45**（「不把剧情专属物（…矿点…）写进通用营地蓝图」）：**继续有效**，补充说明野外勘探矿同样不进蓝图 `contents`，由场景静态目录与 `spawnWhen` 管理，蓝图只解锁「外勤能力」。
   - **§3.2 L178**（L2 解锁「矿点→营地自动运输」）：改为「L2 解锁民夫外勤采矿（需先探明 `direct` 矿脉并由玩家绑定矿点与人数，消耗矿脉真实储量）与既有营地间物流能力」。
   - **§7.1 L248**（物资来源含「矿点自动运输」）：改为「矿脉手采 / 民夫外勤（真实扣 `storyState.veins` 储量）/ 己方城池辖区调运 / 城池采购 / 战利品」，删除无源矿点自动产出的表述。
   - **§7.4 L271-276 与 §7.6 L293-297**：按已拍板的 **D4-A** 修订——单趟/自动运输源范围扩展为本方营地与己方非围城城池并严格真扣源库存；一键调度改为多源真库存凑货（合并计一次运费、遇袭损耗后入库、凑不齐不升级不虚空补齐）；原「紧急调拨」修订为仅限断粮/低士气的「紧急军粮调拨」（补军队随身粮、禁止补建材），并保留原 2026-12-23 拍板原文加修订注留档。
   - **§9 L340**（`TPL-S02-camp.json` 精简为剧情专属物，括注含「采矿点」）：更新括注移除「采矿点」，注明 `S02-camp-mine-point` 已在 M1 改为永不触发门并纳入旧档墓碑清理，不再作为营地内容。
2. **[military-supply-strategy/07-town-administration.md](../military-supply-strategy/07-town-administration.md)**（M4 修订）：
   - **§3.2 产出公式（L85-96）与 §4 日推进流水线（L114-118）**：加修订注说明：三国项目在 `game.project.json` `cityAdmin` 中显式开启 `hinterlandSites`（辖区产业实物产出替代建筑表实物 `production`）与 `morale.famine.useDailyUpkeepModel: true`（人口日耗粮 `0.01` + 缺口比例饥荒宽限模型）；文档中的旧公式与 `resolveFaminePenalty` 保留为引擎默认兼容路径。
   - **§6 城池产出与招募数据源**：补充 `CityAdministrationService.settleDay` 已接入 `SceneArmyOrderFlow` 日结序列并写回 `locationStates` 的说明（原文档假设日推进自动驱动，实查前并未接线）。
3. **[military-supply-strategy/09-food-logistics-economy.md](../military-supply-strategy/09-food-logistics-economy.md)**（M4 修订）：
   - 检查其中关于「粮食来源/城池产出/税收/通缩阀门」的段落，加交叉引用指向本规格（强调 `supplyYieldScale` 通缩阀继续作用于城池粮食产出，人口日耗粮与军团粮耗在同一「先收后支」日结链内先后执行）。
4. **相邻未实现规格的关系说明（无需改它们正文，仅在本规格知会）**：
   - `camera-zoom-arpg-slg/spec.md`：本规格远勘 UI 不依赖其相机自由镜头；若其 M2 先落地，自由镜头下点地选目标只是多了一个入口，路由仍走同一个 `army.survey`。
   - `fog-of-war-vision/`：本规格首版不依赖 `explored` 掩码；未来若要“未揭开战争迷雾的区域即便勘探过也不在大地图显示图标”，只需在 `getResourceMapMarkers()` 的过滤条件里追加 `fogService.isExplored(worldX, worldY)` 一个判断（加 0.5 天以内的小改动），不在本期耦合实现。

---

## 6. 风险清单与回退边界

1. **旧档经济数据兼容风险（低~中）**：
   - 旧档若已经靠虚空矿线攒了几百 `iron` 库存，本方案**不清零玩家已有财产**（已存进仓库的铁保留，属于合法库存），只是不再继续无中生有。这点要在给玩家的更新说明里写清，避免玩家误以为被回档惩罚。
   - 旧档城池 `settledDay` 若因历史单测/调试被写成未来日期（如大于当前 `day`），接入 `settleDay` 后会被 L336 幂等跳过——接线时加一个一次性保护：若 `city.settledDay > currentDay`，重置 `settledDay = currentDay - 1` 并在当日补一次正常日结（写入迁移日志），避免卡死永不结算。
2. **任务死锁风险（已用结构规避）**：
   - 教程步骤不写 `await` 阻塞、`canSkip: true`，手动跳过教程不影响后续 `objective`。
   - 远勘圈要求圈内真有 `iron` 点才有 `ironFound`：通过 §1.1「指引锚点 600px 内必有铁矿，勘探半径 900px 必覆盖」法则数学保证玩家按光圈走就不会遇到“引导区域内根本没有铁矿”的死局。
   - **“先自由探索后接任务”防卡死**：示例任务的两个关键目标均使用 `commit.fact`（`story.camp.s03IronVeinKnown` 与 `story.camp.taskIronGathered`）。`commit.fact` 原生支持“事实已成立即完成”：无论玩家在接任务前早已探明铁矿、还是初勘直接看到近圈矿、或接任务后派队远勘发现；也无论玩家任务前已有铁、任务后亲手挖铁或派民夫运回铁，只要事实成立目标就完成，不会要求玩家重复劳动或卡死在“等一次未来的勘探事件”。

Let's do that final polish Edit on 05 now.