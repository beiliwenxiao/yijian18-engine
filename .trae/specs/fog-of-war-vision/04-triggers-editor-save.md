# 04 任务/触发器接入、配置校验、编辑器体验与 Debug 工具

> 对应里程碑：存档接口契约与 `CandidateRuleValidator` 基础校验在 **M0** 落地；`fogOfWar.command` 动作、事件目录、`F9` debug 热键与示例场景灰度配置在 **M4** 落地。
> 设计铁律：**所有功能纳入任务/触发器体系，不手写一次性剧情脚本**；每个动作与事件必须明确**开始条件与结束条件**，方便策划规划任务、教程和对话。

---

## 1. 标准触发动作：`fogOfWar.command`

遵循项目现有 `.command` 动作家族命名与参数结构（如 `panorama.command` 使用 `operation` 枚举 + `properties.title` 中文标签，见 `src/systems/TriggerCatalog.js:112-129`）。
**参数命名修正（M0 实查 TriggerSystem 后定稿）**：本动作的「是否等待持续效果结束」参数放在 `params.waitForCompletion`，**不使用 `params.await`**。理由：① `CandidateRuleValidator` 已将步骤级 `action.await` 标记废弃（FlowGroup/SceneEvent 下直接报 `legacyAwaitNotAllowed`：「TriggerSystem 始终严格串行等待」）；② `TriggerSystem._executeAction`（`src/systems/TriggerSystem.js:924`）对 legacy 动作返回值一律 `await Promise.resolve(pending)`。因此「后台计时、触发器不等」用处理器**立即返回 `true`** 实现，「触发器等持续效果结束再走下一步」用 `params.waitForCompletion === true` 让处理器**返回 Promise** 实现，与引擎串行机制严丝合缝。

### 1.1 参数 Schema（写入 `TriggerCatalog.js` 的 `CORE_ACTION_PARAMS['fogOfWar.command']`）

```jsonc
{
  "type": "object",
  "additionalProperties": true,
  "required": ["operation"],
  "properties": {
    "operation": {
      "type": "string",
      "title": "迷雾操作",
      "enum": ["revealArea", "addTempViewer", "removeTempViewer", "setGlobalReveal", "setMode", "resetExplored"],
      "default": "revealArea"
    },
    "areaId": { "type": "string", "title": "命名探索区域 ID（可选，填了则用配置的区域中心与半径）" },
    "x": { "type": "number", "title": "中心世界 X（世界坐标，与 areaId 二选一）" },
    "y": { "type": "number", "title": "中心世界 Y（世界坐标，与 areaId 二选一）" },
    "radius": { "type": "number", "title": "半径(px，revealArea/addTempViewer 使用，须 > 0)", "minimum": 0 },
    "mode": {
      "type": "string",
      "title": "揭开模式（revealArea 用）",
      "enum": ["explored", "reveal"],
      "default": "explored"
    },
    "durationSeconds": { "type": "number", "title": "持续秒数（临时视野源/限时揭开使用，>0 生效）", "minimum": 0, "default": 10 },
    "viewerId": { "type": "string", "title": "临时视野源 ID（addTempViewer/removeTempViewer 必填）" },
    "followEntityId": { "type": "string", "title": "跟随实体 ID（可选，填了则临时视野源每 tick 跟随该实体位置）" },
    "target": {
      "type": "string",
      "title": "作用层",
      "enum": ["local", "strategic", "both"],
      "default": "both"
    },
    "enabled": { "type": "boolean", "title": "开关（setGlobalReveal 用）", "default": true },
    "writeExplored": { "type": "boolean", "title": "是否把全图永久写入已探索存档（setGlobalReveal 用，默认 false 仅临时全亮）", "default": false },
    "fogMode": {
      "type": "string",
      "title": "迷雾模式（setMode 用：off 关 / visual 视觉雾 / tactical 战术雾）",
      "enum": ["off", "visual", "tactical"],
      "default": "tactical"
    },
    "clearIntel": { "type": "boolean", "title": "重置探索时是否清空情报快照（resetExplored 用）", "default": true },
    "waitForCompletion": { "type": "boolean", "title": "等待持续效果结束再执行后续动作", "default": false }
  }
}
```

> 说明：`setMode` 的模式参数键名定为 `fogMode` 而不是 `mode`，避免与 `revealArea` 的 `mode: 'explored'|'reveal'` 在同一 `properties` 字典里撞 `enum` 与 `title`！这一点对表单自动生成至关重要（同一份 `properties` 被所有 `operation` 共享，编辑器按字段渲染表单，若 `mode` 同时表示「揭开模式」和「迷雾模式」会导致下拉枚举混在一起）。同理 `revealArea` 的坐标优先取 `x/y`（若未提供有限 `x/y` 则回退查 `areaId` 在 `exploreAreas` 中的配置圆心与半径）。

### 1.2 各 `operation` 语义与「开始 / 结束条件」

动作处理器返回契约对齐 `TriggerActions.js`（如 L68 `setVar` 同步返回 `true/false`；L96 `startDialogue` 异步返回 `Promise`）：返回 `false` 表示参数/前置无效导致动作未成功执行；返回 `true` 表示立即执行成功；`waitForCompletion: true` 且带持续效果时返回 `Promise<boolean>` 在持续期结束时 resolve。

| operation | 开始条件（何时生效） | 结束条件（何时失效 / 触发器何时继续） | 持久性 |
|---|---|---|---|
| `revealArea` `mode: 'explored'` | **执行当帧立即生效**：将 `(x,y,radius)` 覆盖格子 `explored` 置 1、同步重算 `visible` 与 `displayAlpha`（无需等 10Hz），立即刷新 `exploredRevision` | **瞬时动作，执行即结束**（探索效果永久保留）。`waitForCompletion` 无意义，直接返回 `true` | `explored` 永久入档 |
| `revealArea` `mode: 'reveal'` | **执行当帧立即生效**：永久揭开 `explored`（同上），并注册一个半径为 `radius`、时长 `durationSeconds`（默认 10s，必须 > 0，≤0 时取默认 10）的临时「全亮视野源」（不受伏兵暴露系数限制——剧情揭开敌方营地布防时，营地里的伏兵也应一并暴露！给该临时源内部打 `bypassAmbush: true` 标记， `isEnemyEntityRenderable` 判定若点在某 `bypassAmbush` 源半径内则直接返回 true，只对 `target` 含 local 的源生效） | - 当 `waitForCompletion: false`（默认）：动作执行后立即返回 `true`，触发器继续下一步；视野源在 `durationSeconds` 计时耗尽的那一帧由系统**自动移除并当帧重算**（结束后 `visible` 收回，但 `explored` 保留已探索）。<br>- 当 `waitForCompletion: true`：动作返回 Promise，**结束条件 = `durationSeconds` 耗尽且临时源已移除后**，resolve `true`，触发器才执行后续步骤 | `explored` 永久入档；临时全亮视野源不入档（读档未到期临时源按剩余秒数恢复或按规则不恢复——定为**临时源不入档**，读档时剧情一次性揭开效果视为已播完，已永久写入的 `explored` 仍在，最安全不残留悬挂计时器） |
| `addTempViewer` | **执行当帧立即注册并生效**：`viewerId` 必填（非空字符串），`radius > 0`；若指定 `followEntityId`，每 tick 解析该实体坐标（找不到实体时保持最后已知坐标或暂挂起，暂定保持最后坐标不消失，直到超时/移除）；`target` 决定计入局部视野、战略情报源或两者 | - `durationSeconds > 0` 时：持续秒数耗尽自动移除；<br>- `durationSeconds` 省略或 `<=0` 时：**持续存在直到场景/region 切换或收到 `removeTempViewer`**（明确手动结束条件）；<br>- `waitForCompletion: true` 且给了 `durationSeconds > 0` 时等计时结束再 resolve `true`；其余立即返回 `true` | 不入档（场景重进/读档不恢复临时视野源；若剧情长驻视野需持久，策划在场景配置常驻建筑或用 `revealArea explored`） |
| `removeTempViewer` | 执行当帧立即从 `tempViewers` 移除所有匹配 `viewerId` 的源并立即重算 | 瞬时动作，执行即结束；`viewerId` 不存在视为**幂等成功返回 `true`**（防分支重复清理导致触发器误报失败） | — |
| `setGlobalReveal` | 执行当帧切换全局全亮 override：`enabled: true` 使当前场景所有区域 `visible` 等效可见（敌人全部显形，含伏兵）；若同时传 `writeExplored: true`，则**额外**把当前 region `explored` 永久全部写 1 并入档（默认 `writeExplored: false` **不污染探索存档**） | `enabled: false` 时立即关闭全局全亮并当帧恢复正常网格；场景切换时自动重置为 `false`（不跨场景残留全亮） | 仅当显式 `writeExplored: true` 时把 `explored` 写档 |
| `setMode` | 执行当帧将当前场景运行时 `mode` 切换为 `fogMode`（`'off' \| 'visual' \| 'tactical'`）并立即重算 | 持续到再次执行 `setMode` 或**场景切换**（场景重进/读档自动恢复场景配置文件的默认 `mode`，防剧情中临时关雾后忘记恢复导致后续永久没雾） | 运行时状态不入档（读档回场景配置默认） |
| `resetExplored` | 执行当帧将当前 `regionId` 的 `explored` 全部清 0，并从 `completedAreaIds` 移除属于当前 `regionId` 的命名区域 ID；`clearIntel: true` 时同步清空战略情报快照 Map | 瞬时动作，执行即结束；`mode === 'off'` 时执行也只清数据不改变 off 表现。用于章节重置、多周目地图重置等特殊设计，谨慎配置 | 下次存档写入已清空的掩码 |

### 1.3 动作在代码中的登记位置（实查锚点）

1. `src/systems/TriggerActions.js`：
   - `DEFAULT_TRIGGER_ACTION_IDS`（L54-63）数组末尾追加 `'fogOfWar.command'`（放在 `'panorama.command'` 之后）。
   - `registerDefaultActions`（L65 起 `triggerSystem.registerActions({...})`）注册 `'fogOfWar.command': (p, ctx) => ...` 处理函数：从 `ctx` 解析当前场景的 `FogOfWarSystem` 实例（M4 实现时对齐 `scenario.command` / `panorama.command` 的服务解析方式；解析不到系统时返回 `false`）。参数校验失败（如缺 `operation`、坐标半径无效）返回 `false`。
   - 长驻计时器与 Promise 由 `FogOfWarSystem` 管理（内部记录 pending timers，`waitForCompletion: true` 的 Promise 在到期清理临时源后 resolve；场景销毁时统一清理所有 pending timer 并 resolve(false) 或 true——定为 resolve(true) 避免场景切换后旧触发器误走失败分支）。

2. `src/systems/TriggerCatalog.js`：
   - `CORE_ACTION_PARAMS`（L111-151）追加 `'fogOfWar.command'` 的 schema（§1.1）。
   - `STANDARD_ACTION_LABELS`（L168 起）追加 `'fogOfWar.command': '战争迷雾命令'`。
   - 同时核对 `STANDARD_CATALOG_ACTIONS`（L242 拼接处）是如何包含 `xxx.command` 系列动作的（看它是引用 `DEFAULT_TRIGGER_ACTION_IDS` 还是从 `STANDARD_ACTION_LABELS` 生成）：M4 实现时对齐 `scenario.command` 在文件中的所有出现位置一并补齐，确保 **UI 编辑器下拉能选到、参数表单能自动生成、`CandidateRuleValidator` 引用校验能认**（参考 `TriggerActions.js:53` 注释：「稳定的内置 action 契约，供 canonical 候选引用校验复用」）。

---

## 2. 标准触发事件（写入 `TriggerCatalog.js`）

实查 `TriggerCatalog.js` 结构：一个事件要被完整识别，**必须同步登记 4 处**——
1. `CORE_EVENT_PARAMS`（L26 起 `eventSchema(properties, required)`）；
2. `CORE_EVENT_IDENTITIES`（L58-70）；
3. `EVENT_SOURCES`（L72-83）；
4. `CORE_EVENTS`（L85-100 的 `[value, label]` 三元组列表）。

### 2.1 事件一：`fogOfWar.areaFirstExplored`（首次探索命名区域）

| 项 | 契约 |
|---|---|
| 中文 label | `'首次探索命名区域'` |
| paramsSchema | `eventSchema({ regionId: { type: 'string', title: '区域 ID' }, areaId: { type: 'string', title: '探索区域 ID' }, x: { type: 'number', title: '区域中心世界 X' }, y: { type: 'number', title: '区域中心世界 Y' } }, ['regionId', 'areaId'])` |
| `CORE_EVENT_IDENTITIES` | `['regionId', 'areaId']` |
| `EVENT_SOURCES` | `'FogOfWarSystem'` |
| 追踪对象来源 | 项目/场景配置 `system.fogOfWar.exploreAreas: [{ id, label, x, y, radius, regionId? }]`（`regionId` 省略则默认属于当前场景所在 region）。**只追踪这里声明的命名圆区（通常几个到几十个），绝不对全图 9 万格逐格发事件** |

- **开始条件（何时发射）**：仅在 `exploredRevision` 发生变化（即本次重算有格子从 `0` 变为 `1`）后做一次检查：遍历 `exploreAreas` 中 `regionId` 匹配且尚未在 `completedAreaIds` 集合里的项，用网格维护的 **`baselineExplored` 基线快照**（`FogOfWarGrid` M0 已实现）判定：若区域圆 `(x, y, radius)` 内**存在满足 `explored[i] === 1 && baselineExplored[i] === 0` 的格子**（即「基线之后新揭开的格子」），即判定玩家首次探索该区域。
  - **基线规则（防旧档误发的关键机制）**：每次 `activateRegion` 首次点亮初始视野后、或 `restoreState` 读档恢复完成后，立即调用 `captureBaseline()` 把当时 `explored` 拷入 `baselineExplored`。因此：① 新游戏出生点自带点亮的格子在基线内，不会开局瞬间误弹「发现出生山谷」；② 旧档默认全图 `explored=1` 时基线也全 1，之后永远不会把已有地形误判为新探索补发事件；③ `resetExplored` 清空 `explored` 时同步清空 `baselineExplored`，可重新探索触发。
  1. **先把 `areaId` 加入 `completedAreaIds`（防重集合落档），再发事件**（保证即使监听器里又触发重算或立即存档，也绝不二次发射）。
  2. 发射事件 `fogOfWar.areaFirstExplored`，payload `{ regionId, areaId, x, y }`。
- **结束条件**：事件型脉冲，触发器监听到即完成（`once: true` 触发器执行一次后自身关闭）；持久化保证**读档后不重复发射**（见 `01` §5.3：读档恢复 `completedAreaIds` 时不补发事件）。只有执行 `fogOfWar.command { operation: 'resetExplored' }` 才会重置它。
- **策划怎么接任务/对话/教程**（与 `banditLair.cleared` 完全同构）：
  - 参考 `TriggerCatalog.js:47` 的 `'banditLair.cleared'`（按 `lairId` 区分不同巢穴），策划在触发器事件配置里选「首次探索命名区域」，通过 TriggerSystem **现有的 payload 字段条件匹配** `areaId = 'heifeng_forest_edge'`（具体条件字段名按 `TriggerSystem` 现有条件配置结构填写，与 `banditLair.cleared` 过滤 `lairId` 的写法完全一致）。
  - 典型编排：任务「探查黑风林」激活 → 玩家角色或先锋部队走进黑风林边缘圆 → `areaFirstExplored` 触发 → 触发器条件 `areaId` 匹配 → 播放短对话「前方林深草密，恐有伏兵！」 + 推进任务节点 + 可选同步执行 `fogOfWar.command(revealArea, 小半径营地范围)` 揭示远处山贼营盘轮廓（`mode: 'explored'` 只亮地形不露伏兵，戏剧张力拉满）。
- 性能保证：检查只在 `exploredRevision` 变化时跑（玩家站着不动、已探索区不重写时根本不跑），且只需扫描 `completedAreaIds` 之外的未完成区域（通常 0~20 个圆），每个圆只需把覆盖格数几十格扫到第一个 `explored=1` 即可提前 break，单次开销微秒级。

### 2.2 事件二：`fogOfWar.enemySpotted`（战略军团进入情报视野）

| 项 | 契约 |
|---|---|
| 中文 label | `'战略军团进入情报视野'`（文案清晰表达是「发现敌军位置」，避免和普通野怪混淆） |
| paramsSchema | `eventSchema({ unitId: { type: 'string', title: '军团 ID' }, factionId: { type: 'string', title: '势力 ID' }, x: { type: 'number', title: '发现位置世界 X' }, y: { type: 'number', title: '发现位置世界 Y' } }, ['unitId'])` |
| `CORE_EVENT_IDENTITIES` | `['unitId']` |
| `EVENT_SOURCES` | `'FogOfWarSystem'` |

- **适用范围**：**只针对战略层 `ArmyState` 非己方军团**（与模块 C `ArmyIntelSnapshot` 共用数据，5Hz 刷新检查），不对场景内几百个普通野怪实体逐个发事件（防事件风暴与性能坑）。
- **开始条件**：某非己方 `unitId` 的战略标记状态发生 **`hidden` 或 `snapshot` → `live` 的跳变沿**（上次检查时不可见/残影，本次检查进入实时战略视野），且距该 `unitId` 上次发射本事件已超过 `strategic.spotCooldownSeconds`（默认 30 逻辑秒）。持续处于 `live` 不重复发射；从 `live` 掉回 `snapshot` 再很快回到 `live` 也会受 30s 冷却拦截，不刷屏。
- **结束条件**：事件型脉冲立即完成；同一军团多次侦察之间由 `spotCooldownSeconds` 控制最小间隔。`unitId` 被歼灭（从 `ArmyOrderSystem` 移除）时清理其冷却记录。
- 典型策划用法：接「发现黄巾运粮队！」提示音/跑马灯提示，或触发「情报已获取」任务目标完成；不需要时不用配监听即可（无监听时发射成本仅一次空表遍历）。

---

## 3. `CandidateRuleValidator` 配置校验（M0 随数据契约落地）

实查锚点：`src/core/validation/CandidateRuleValidator.js:472-520` 的 `validateBusinessRules(candidate)`，已有 `const weather = candidate?.system?.weather; if (weather !== undefined) { ... }`（`makeError(ValidationCode.TYPE_MISMATCH, 'system.weather...', ...)`）。

**接入原则（吸取 `assets.json` status 枚举写错导致整个 GameLoader 静默降级事故的教训，见 project_memory 第 63 条）**：
1. **严格可选**：使用 `const fog = candidate?.system?.fogOfWar; if (fog !== undefined) { ... }` 守卫——未配置 `fogOfWar` 的任何旧项目/候选**直接跳过**，绝不因为「缺 `fogOfWar`」报错。
2. 场景级覆盖若也在 `CandidateRuleValidator` 候选结构内，按同样宽松默认值原则校验（只校验「写了的字段类型和范围对不对」，不要求每个子字段必填，因为项目默认已有齐全默认值）。
3. 校验规则表：
   - `enabled`：若存在须为 boolean。
   - `mode`：若存在须为 `['off', 'visual', 'tactical']` 之一。
   - `cellSize`：若存在须为有限数字且在 `[16, 256]`。
   - `updateHz` / `fadeStep`：`updateHz ∈ [1, 30]`，`fadeStep ∈ (0, 1]`。
   - `unexploredColor`：若存在须为长度 3 的数组且每项为 `[0, 255]` 有限数字。
   - `local` / `strategic`：若为对象则逐项校验各自正数字段（`radius` ≥ 0、`unexploredAlpha`/`exploredAlpha`/`unexploredMapAlpha` ∈ `[0,1]`、`intelFreshSeconds`/`intelStaleSeconds` > 0；不强制要求子对象齐全）。
   - `exploreAreas`：若为数组，每项必须是对象且 `id` 为非空字符串、`x/y` 为有限数字、`radius` 为 `> 0` 的有限数字；同一数组内 `id` 不得重复（防 `completedAreaIds` 串区）。
4. 测试用例（编写落盘、不自动运行）须包含：空配置通过、`off` 最小配置通过、非法 `mode` 报 `OUT_OF_RANGE`、重复 `exploreAreas.id` 报错、缺省子键不报错。

---

## 4. 存档读写时机与防丢字段核查（M0）

> M0 实查结论（已落盘 `FogOfWarSystem`）：
> - `src/platform/save/SaveStorageCore.js` 与 `SaveMirrorWorker.js` **没有字段白名单**，对整份 `snapshot` 直接 `JSON.stringify` / 写盘；引擎官方扩展点是 `SnapshotManager.register(key, provider)`（存 `snapshot.data[key]`）。
> - `SnapshotManager.restore`（L296）和 `AuthoritySnapshotService.restore`（L161）对缺失段（`section === undefined`）都直接 `continue` 跳过，**不会回调 `provider.restore(undefined)`**。因此旧档（无 `data.fogOfWar`）时不能指望 provider 自动收到通知。
> - 所以 M0 在 `FogOfWarSystem` 中实现了：标准 `asSnapshotProvider()`（`required: false`）、宽容 `validateSavedState`（恒 `{ ok: true, errors: [] }`，**迷雾段绝不阻断整个游戏存档恢复**）与显式 `restoreState(saved)`——**约定：传入 `null` 表示「本次是读档但旧档无该段」，默认全图 `explored=1` 且不补发探索事件；新游戏不调用 `restoreState`（或 `activateRegion(..., { fresh: true })`）则新 region 默认全 0 未探索**。

M1 场景装配与读档接线步骤（照此执行，零白名单丢失风险）：
1. **注册快照参与者**：场景创建 `FogOfWarSystem` 后，调 `sceneRuntime.registerSnapshotProvider('fogOfWar', fogOfWar.asSnapshotProvider())`（或 `snapshotManager.register('fogOfWar', ...)`），存档自动落到 `snapshot.data.fogOfWar`。若场景有销毁周期，注销函数挂进场景 disposer。
2. **旧档缺段补调**：在场景读档恢复入口（拿到已解析存档对象 `snapshot` 或 `savedData` 的地方，注意确认拿到的是完整 `snapshot` 含 `data` 还是 `data` 段本身）显式执行：
   `fogOfWar.restoreState(fogSection ?? null)`（其中 `fogSection` 为存档里的 `data.fogOfWar`）。
   - 注意 `SnapshotManager.restore` 内部正常有值时会自动调一次 `restore`，因此若场景读档入口也在 `SnapshotManager.restore` 之后补调 `restoreState(null)` 要小心**不能把刚恢复的新档又覆盖成全探索**！**正确做法（只认一条路径）**：不依赖 `SnapshotManager` 对该 provider 的自动 restore，而是在场景自身读档恢复流程里统一只调一次 `restoreState(snapshot?.data?.fogOfWar ?? null)`；或者注册一个薄 provider 包装，让它在 `restore` 被跳过时由读档入口兜底——**首选最简方案：直接放在场景读档函数里调用一次 `fogOfWar.restoreState(data.fogOfWar ?? null)`（若 `SnapshotManager` 也会调一次有值的 `restore`，幂等重放同一份数据无副作用，唯独 `undefined` 跳过不会把新档覆盖成旧档——因为 `SnapshotManager` 跳过的是 `undefined`，而我们只在确定「整份 snapshot 确实没有 `data.fogOfWar` 段」时才传 `null`，判断条件就是 `hasOwnProperty(snapshot.data, 'fogOfWar')`！）。
   - **精确判据（M1 直接照抄此逻辑）**：`const hasFogSection = snapshot?.data && Object.prototype.hasOwnProperty.call(snapshot.data, 'fogOfWar'); fogOfWar.restoreState(hasFogSection ? snapshot.data.fogOfWar : null);` —— 有段传对象（幂等），只有确认整份档没有该段才传 `null`，绝不会误伤新档。
3. **region 生命周期与编码缓存（M0 已实现）**：`activateRegion` 切走旧 region 时自动把旧网格 `explored` RLE 编码进 `_regionCache` 并释放 TypedArray，切回时优先读 `_savedRegions`（读档首次）再读 `_regionCache`（本会话切区缓存）恢复；`serializeState` 汇总当前激活网格 + 编码缓存 + 尚未进入过的 `_savedRegions` 原始记录，保证没去过的 region 存档不丢。
4. **首帧不闪黑**：`restoreState` / `activateRegion` 内部末尾已执行 `recomputeNow({ snap: true, emitEvents: false })` 并 `captureBaseline()`，透明度立即到位且不发历史事件。

---

## 5. 编辑器体验与配置文案规范

1. **参数表单自动生成**：所有 `fogOfWar.command` 参数均在 `CORE_ACTION_PARAMS` 中提供中文 `title`，`enum` 值提供清晰语义（策划看到「揭开模式 explored/reveal」若只有英文枚举不够直观，可在 schema `description` 中补充中文说明，如 `'explored=永久点亮地形（显示暗色地貌，不显示敌军）；reveal=限时完全照亮（连伏兵一起显形，到期恢复暗色但保留地形探索）'`，编辑器 `description` 提示会展示给策划）。
2. **首版不新建独立「迷雾编辑器」大面板**：控制范围与工作量，策划通过「项目 `system.fogOfWar` 默认配置 + 场景 `fogOfWar` 覆盖 + 触发器 `fogOfWar.command` 表单 + `F9` 调试热键」即可完成完整编排。后续若需要可视化拖拽 `exploreAreas` 圆圈，可在现有场景编辑器/世界地图编辑器中作为独立增强立项。
3. **按钮与提示文本一致性规则**：若在任何 UI 按钮（如设置菜单或 debug 面板）加迷雾开关，按钮显示文本必须与配置描述/提示文本完全一致（遵守「确保按钮写法与 UI 编辑器提示文本匹配」规则），不使用内部术语 `ambushRevealFactor` 直接做按钮文案，统一中文文案如「战争迷雾：关闭 / 视觉迷雾 / 战术迷雾」。

---

## 6. Debug 调试工具（`F9`，M4 落地）

- 热键占用核查（2026-12-29 实查）：`src/` 内无 `F9` 绑定；`src/core/DebugTools.js:105-113,293` 已占用 `F3~F8`（其中 `F8` 为导出日志，提示语写明 `Keyboard shortcuts set up (F3-F8)`）；字母键 `V` 预留给 `camera-zoom-arpg-slg` 自由镜头，`M` 大地图，`B/F/G/J/K/P/R` 等已占用。因此 **`F9` 完全空闲且紧邻既有 F3-F8 调试键组**。
- 实现位置：接入 `src/core/DebugTools.js` 的快捷键监听（L105 附近，仅在 `this.enabled` 为 true 时响应），并同步把 L113 日志与 L293 快捷键说明文本更新包含 `F9`（保持代码提示文本与实际按键一致）。
- `F9` 循环档位（写入 `FogOfWarSystem.debugOverride`，**纯运行时、绝不写入存档**）：
  1. `normal`（默认）：正常使用场景配置的 `mode`。
  2. `allExplored`：**调试全亮**。渲染与显隐查询等效全可见（`isVisible`/`isEnemyEntityRenderable` 返回 true，局部雾目标 alpha 全部 0），但**不写 `explored` 持久数组、不推进命名探索区域 `completedAreaIds`**（防止策划按一下 F9 把「首次探索黑风林」任务永久触发掉或污染存档！内部用独立的渲染 override 目标 alpha 计算，不碰 `explored` 数组）。切回 `normal` 立即恢复原迷雾。
  3. `off`：完全关闭迷雾渲染与过滤（等效 `mode: 'off'` 表现，同样不改存档数据），用于对照检查「是不是迷雾挡住了我的模型/血条/标记」。
  4. 回到 `normal`。
- 切换时通过现有 `showTip` / HUD 提示短暂显示当前档位中文名（如「[Debug] 迷雾：全亮预览（不写入探索存档）」），同时递增 `visionRevision` 并触发 `requestImmediateRefresh` 使小地图与主画面立即重绘。
