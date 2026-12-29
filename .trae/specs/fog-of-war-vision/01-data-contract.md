# 01 数据契约、配置 Schema 与存档结构（里程碑 M0）

> 依赖：无（本规格所有后续里程碑的地基）。
> 核心架构红线：**逻辑层零 DOM / Canvas 依赖**。`FogOfWarGrid` 与 `FogOfWarSystem` 只操作 TypedArray 与数值，输出状态数组与 `revision` 版本号；所有 `canvas` / `ImageData` / `document.createElement` 只出现在渲染层（`FogOfWarRenderer`、`Minimap`、`WorldMapRenderer`）。这样 `FogOfWarSystem` 可在 Node `node --test` / 纯 vitest 环境无 Canvas mock 直接运行。

---

## 1. 模块文件规划（新增目录 `src/systems/fog/`）

| 文件 | 职责 | 环境约束 |
|---|---|---|
| `src/systems/fog/FogOfWarGrid.js` | 单个 region 的网格坐标换算、`explored`/`visible`/`displayAlpha` 三张 TypedArray 维护、按半径查找表盖章圆形、命名区域探索检查、脏矩形收集 | 纯 JS，零 DOM，零场景依赖 |
| `src/systems/fog/fogOfWarCodec.js` | `Uint8Array(0/1)` ↔ RLE（`uint16LE runLength` 游程对）+ Base64 字符串的纯函数编解码 | 纯 JS，用环境自带 `btoa/atob` 或 Buffer 兼容小工具（浏览器/小游戏/Node 三通） |
| `src/systems/fog/FogOfWarSystem.js` | 协调器：视野源收集、10Hz / 5Hz 双频节流更新、伏兵暴露判定、对外查询 API、`ArmyIntelSnapshot` 情报 Map 维护、`fogOfWar.command` 动作执行后端、事件发射、存档 `serializeState/restoreState` | 逻辑层不直接 `new` Canvas；通过注入的事件回调（如 `onEvent(eventName, payload)`）对接 `TriggerSystem` |

渲染层新增（M1）：`src/rendering/FogOfWarRenderer.js` —— 持有世界雾布离屏 canvas 与 `ImageData`，按 `visionRevision` / `exploredRevision` 增量刷新像素并提供 9 参 `drawImage` 绘制函数。

---

## 2. 网格数据模型（按 `regionId` 分桶）

### 2.1 网格尺寸与原点

- 一个 `regionId` 对应一张 `FogOfWarGrid`。
- 网格参数：`cellSize`（默认 `64` px）、`originX` / `originY`（该 region 世界包围盒左上角，向下对齐 `cellSize` 整数倍）、`cols = ceil((maxX - originX) / cellSize)`、`rows = ceil((maxY - originY) / cellSize)`。
- 默认 chunk 1280×720、region 20×20 chunk 时：世界跨度 25600×14400 → `cols = 400`、`rows = 225`、总格数 `N = 90,000`。
  - 内存：`explored`（Uint8Array）87.9 KB + `visible`（Uint8Array）87.9 KB + `displayAlpha`（Uint8ClampedArray）87.9 KB ≈ **264 KB / region**，仅当前激活 region 常驻内存；非激活 region 只保留存档 RLE 字符串（通常 2~15 KB）。

### 2.2 三张数组的职责（避免单数组 0/1/2 状态机回退拷贝）

| 数组 | 取值 | 生命周期 | 更新规则 |
|---|---|---|---|
| `explored` | `0` 或 `1` | **持久化进存档** | 只增不减（盖章 `visible` 时顺手 `explored[idx] = 1`；`revealArea` 直接写 1）；仅 `resetExplored` 或读档清空 |
| `visible` | `0` 或 `1` | **仅运行时，不入档** | 每次重算先 `visible.fill(0)`，再把所有活跃局部视野源圆形范围内置 1 |
| `displayAlpha` | `0 ~ 255` | **仅运行时，渲染插值用** | 目标 alpha 由 `(visible[idx] ? 0 : explored[idx] ? exploredAlpha : unexploredAlpha) * 255` 得出；每次 tick 向目标逼近 `displayAlpha += (target - displayAlpha) * fadeStep`（默认 `fadeStep = 0.35`，约 3 个 tick / 0.3 秒平滑过渡完） |

- **当前三态查询** `getCellState(wx, wy)` 纯计算得出，无需额外存储：`visible[i] ? 2 : (explored[i] ? 1 : 0)`。
- **`mode: 'visual'` 与 `'tactical'` 的 `displayAlpha` 目标值不同**：未探索用 `unexploredAlpha`（默认 0.94）、已探索不可见用 `exploredAlpha`（默认 0.48）、当前可见为 0。debug override `'allExplored'` 时目标值全按 `visible` 处理且不写 `explored`（见 `04` 文档 debug 规则）。

### 2.3 圆形盖章算法（零 sqrt、O(覆盖格数)）

- 预计算并按整数半径缓存行宽查找表：`spanTable[r]` 是长度 `2r+1` 的 Int32Array，第 `k` 项为 `floor(sqrt(r² - (k - r)²))`。
- 盖章半径像素 `R` 换算为格半径 `gr = max(1, round(R / cellSize))`（或按圆心世界坐标精确到格：以格中心 `(originX + (col+0.5)*cellSize, originY + (row+0.5)*cellSize)` 与圆心距离平方 `<= R²` 判定，配合 `spanTable` 先剪枝再精确比较边缘列，保证任意像素半径都准确且零 `sqrt`）。
- 边界裁剪到 `[0, cols-1] × [0, rows-1]` 内，不生成临时数组、不返回对象，直接写入 `visible` / `explored`。
- 开销估算：半径 760px（约 12 格）的圆约覆盖 `π × 12² ≈ 450` 格，10 个视野源合计约 4,500 次数组写入，耗时 < 0.05ms。

### 2.4 版本号（`revision`）纪律

`FogOfWarGrid` 维护三个只读递增整数，渲染层只凭版本号判断是否需要重绘缓存像素：
- `exploredRevision`：`explored` 有任何 `0 → 1` 变化时 `+1`（驱动战略大地图墨雾 canvas 与命名探索区域事件检查）。
- `visionRevision`：`visible` 网格有任何位变化时 `+1`。
- `displayRevision`：`displayAlpha` 数组在插值过程中有任何值变化时 `+1`（驱动局部雾布 canvas 的 ImageData 更新；动画收敛后不再递增，静止期主帧完全零重绘像素）。

---

## 3. 配置契约 Schema

### 3.1 挂载路径与合并规则

- 项目级配置挂载在 `system.fogOfWar`（对齐 `CandidateRuleValidator.js:480` 的 `candidate.system.weather` 同级位置），在 `game.project.json` 的 `system` 节下配置。实现 M0 时先读实际 `game.project.json` 确认 `system` 对象已存在（若不存在则新增 `system` 键并保证不覆盖其他子键）。
- 场景级覆盖：场景配置对象（`gameLoader` 场景定义 / 场景 JSON 的顶层可选字段 `fogOfWar`）覆盖项目默认：
  - `enabled`、`mode`、`exploreAreas` 为场景级整体替换；
  - `local`、`strategic` 两个子对象按键浅合并（场景写了哪个子键就覆盖哪个，未写的继承项目默认）。
- **未配置 `fogOfWar` 的项目与场景**：`enabled` 取 `false`、`mode` 取 `'off'`，所有逻辑与渲染入口第一行短路返回，**对现有所有项目零行为变化、零性能回归**。

### 3.2 完整字段表与默认值

JSONC 示意（仅契约说明，非代码改动）：

```jsonc
// game.project.json → system.fogOfWar
{
  "enabled": false,               // 总开关；false 时完全不初始化网格与情报计算
  "mode": "off",                  // 'off' | 'visual' | 'tactical'
  "cellSize": 64,                 // 网格边长(px)，合法范围 16 ~ 256
  "updateHz": 10,                 // 局部 visible 网格最大重算频率(Hz)，1 ~ 30
  "fadeStep": 0.35,               // 每次 tick 透明度趋近系数，0.05 ~ 1
  "unexploredColor": [10, 14, 22], // 迷雾 RGB 颜色（深墨蓝，非纯死黑更有层次）
  "local": {
    "playerRadius": 760,          // 主角视野半径(px)。对齐 zoom=1 视口 1280×720：横向基本覆盖屏幕，斜角留雾边
    "bannerRadius": 960,          // 主将大旗视野半径(px)；固定取本配置值，与大旗指挥范围圈（MainBannerSystem）相互独立
    "structureRadius": 700,       // 友方城池/营寨/哨塔建筑视野半径(px)
    "visionEllipseYRatio": 0.7071,// 斜45度地面投影局部视野纵向半轴比（ry = rx × 该值，≈sin45°；1=正圆，0.6 对齐营火地面光罩）
    "unexploredAlpha": 0.94,      // 未探索格显示不透明度(0~1)
    "exploredAlpha": 0.48,        // 已探索不可见格显示不透明度(0~1)
    "ambushRevealFactorOpen": 0.55,   // 伏兵空地暴露半径系数（相对视野源半径）
    "ambushRevealFactorForest": 0.3,  // 伏兵树林暴露半径系数
    "glowInExplored": false,          // 已探索不可见区的地面掉落物光晕是否透雾显示（默认 false 防泄漏）
    "teleportMarkerPierce": true      // 已激活传送点光圈是否穿透迷雾显示（未激活传送点恒不穿透）
  },
  "strategic": {
    "enabled": true,              // 模块 C 开关（总 enabled=true 时生效）；false 则 WorldMapPanel 不做迷雾过滤
    "playerIntelRadius": 1200,    // 玩家主角提供的大地图情报视野半径(px，世界坐标)
    "bannerIntelRadius": 1500,    // 主将大旗提供的大地图情报视野半径
    "armyIntelRadius": 900,       // 己方军团(ArmyState)提供的大地图情报视野半径
    "structureIntelRadius": 1500, // 己方城/关隘/营寨提供的大地图情报视野半径
    "updateHz": 5,                // 战略情报快照刷新频率(Hz)
    "intelFreshSeconds": 60,      // 快照保鲜阈值(逻辑秒)：超过即标「旧情报」并降低透明度
    "intelStaleSeconds": 240,     // 快照寿命阈值(逻辑秒)：超过后残影彻底消失(hidden)
    "spotCooldownSeconds": 30,    // 'fogOfWar.enemySpotted' 同一 unitId 重复发射冷却(逻辑秒)
    "unexploredMapAlpha": 0.75,   // 世界大地图未探索区墨雾不透明度(0~1)；已探索区恒为 0
    "showStaleCountPrefix": "~"   // 快照残影兵力数字前缀（如 ~120 表示约数）
  },
  "exploreAreas": [
    // 命名探索区域：用于 'fogOfWar.areaFirstExplored' 事件追踪，可留空数组
    // { "id": "heifeng_forest_edge", "label": "黑风林外围", "x": 1200, "y": 800, "radius": 260 }
  ]
}
```

> `mode` 各档精确语义：
> - `off`：`isVisible`/`isExplored` 在查询层恒返回 `true`（或走内部 override 短路），不画局部雾、不过滤小地图红点、不启用伏兵特殊显形与敌方索敌守卫；**但 `explored` 是否后台继续记录？定为：后台继续累积 `explored`（若 `enabled: true`），这样中途从 `off` 切到 `tactical` 时玩家已经走过的地方自然已探索，无需重走。**
> - `visual`：画局部三态雾、小地图过滤非视野敌点；敌方 AI 索敌不加视野守卫（`isEnemyUnitPerceivable` 恒 true）；伏兵不做特殊暴露半径（跟普通敌人一样进 `visible` 格即显形）。
> - `tactical`：`visual` 的全部效果 + 伏兵暴露系数判定 + `onAmbushReleased` 当帧刷新 + 敌方被动索敌视野守卫。

---

## 4. 对外查询 API 契约（`FogOfWarSystem`）

> 所有按坐标查询的函数必须是**纯算术数组下标直查、零对象分配、零闭包创建**，允许在实体渲染循环里每帧每个非己方实体调用一次。越界坐标（不在当前网格范围内）规则：`isExplored` 返回 `false`（若 `mode==='off'` 则返回 `true`），`isVisible` 返回 `false`（`mode==='off'` 返回 `true`），保证地图外不会出现「清晰无雾区」。

| 方法签名 | 返回 | 调用方与说明 |
|---|---|---|
| `configure({ projectConfig, sceneConfig })` | `void` | 场景装配时调用，合并配置并决定是否初始化当前 region |
| `activateRegion(regionId, worldBounds)` | `void` | 进入/切换 region 时调用：有存档缓存用缓存，无缓存按旧档规则初始化，末尾**同步执行一次立即重算** |
| `update(dtSeconds)` | `void` | 场景逻辑帧驱动（暂停时不推进内部逻辑时钟 `elapsed`）。内部按 `updateHz` 与位移阈值（视野源移动 > `cellSize * 0.25`）决定是否重算局部网格；按 `strategic.updateHz` 刷新战略情报 |
| `isExplored(wx, wy)` | `boolean` | 小地图/大地图图标显示判断；尊重 debug override，不修改数据 |
| `isVisible(wx, wy)` | `boolean` | 小地图敌点、掉落光晕、特效/飘字锚点判断 |
| `getCellState(wx, wy)` | `0 \| 1 \| 2` | 调试与少量需要三态枚举的渲染处 |
| `isEnemyEntityRenderable(entity)` | `boolean` | 场景敌方实体本体、血条、名字、telegraph、个体特效统一入口。内部：`mode==='off'` → true；非敌对阵营 → true；不满足 `visible` → false；`tactical` 且为 `ambush` 伏兵 → 再过 D9 暴露距离判定 |
| `isEnemyUnitPerceivable(targetEntity)` | `boolean` | **仅敌方 AI 被动索敌守卫调用**。`mode !== 'tactical'` 恒 true（零回归）；`tactical` 下若目标是己方/玩家且对玩家不可见 → false（详见 `02` §5 边界） |
| `getStrategicMarkerView(army, playerFactionId)` | 预分配/池化视图对象 | 返回 `{ mode:'live'\|'snapshot'\|'hidden', x, y, aliveCount, isStale, canAttack, showDetails }`（字段含义见 `03` 文档）。**调用方只读，不修改返回对象**；为防对象分配，内部按 `unitId` 缓存复用同一视图对象，每次刷新覆写字段 |
| `getLocalFogSnapshot()` | `{ displayAlpha, cols, rows, originX, originY, cellSize, displayRevision, unexploredColor } \| null` | 仅 `FogOfWarRenderer` 调用，拿 TypedArray 引用去更新离屏 canvas |
| `getExploredFogSnapshot()` | `{ explored, cols, rows, originX, originY, cellSize, exploredRevision, unexploredMapAlpha, unexploredColor } \| null` | 仅 `WorldMapRenderer`（含其鹰眼小地图）调用 |

**调用方黑名单（架构红线）**：`TriggerSystem` 条件评估、`TaskGraphSystem` 目标进度判定、`DialogueSystem`、`CollisionSystem`、`PathfindingSystem`、传送触发器**禁止调用** `isExplored/isVisible` 来决定逻辑是否执行（D7）。唯一允许读 `isEnemyUnitPerceivable` 的逻辑层是「敌方 AI 目标选择器」。

---

## 5. 存档契约与 RLE 编码

### 5.1 存档 JSON 结构

挂接位置（M0 实查确定）：注册为 `SnapshotManager` 的顶层快照参与者 `snapshotManager.register('fogOfWar', fogOfWar.asSnapshotProvider())`（或场景 `sceneRuntime.registerSnapshotProvider('fogOfWar', ...)`），持久化字段为 **`snapshot.data.fogOfWar`**。
- 实查 `src/platform/save/SaveStorageCore.js` 与 `SaveMirrorWorker.js`：落盘层直接对整份 `snapshot` 做 `JSON.stringify` / 文件写入，**无字段白名单剥离**，且 `SnapshotManager` 按注册的 providers 字典输出 `snapshot.data[key]`。
- 放在顶层 `data.fogOfWar` 而非 `data.game` 内部的好处：**完全不触碰 `data.game` 的字段形状与 `SddProjection` 双写往返等价契约**，也无需修改正在并行开发的 `BaseGameSceneSetup.js` 中的 `rawSnapshot`。

```jsonc
{
  "version": 1,
  "activeRegionId": "region_s02_world",
  "completedAreaIds": ["heifeng_forest_edge"],
  "regions": {
    "region_s02_world": {
      "originX": 0, "originY": 0, "cellSize": 64, "cols": 400, "rows": 225,
      "encoding": "rle-u16le-b64",
      "data": "..."            // RLE 二进制再 Base64
    }
  },
  "intelSnapshots": {
    "army_enemy_03": {
      "x": 8400, "y": 3200, "factionId": "han",
      "aliveCount": 120, "orderKind": "move",
      "ageSeconds": 35.2       // 存档瞬间快照年龄 = elapsed - updatedAtSeconds（≥0）
    }
  }
}
```

### 5.2 RLE 编码格式（`rle-u16le-b64`）

- 对 `explored`（值只有 0/1）按行优先顺序做游程编码：每段 `[runLength(uint16 LE 低字节在前), value(1 字节)]` 共 **3 字节**；若连续游程长度超过 65535，拆成多段（首段 65535，余下继续）。
- 解码后总长度若不等于 `cols * rows` → 视为损坏数据，按「全 1 已探索」安全降级并 `console.warn`，绝不抛异常阻断读档。
- Base64 编解码需兼容浏览器、小游戏宿主与 Node 测试环境（优先用全局 `btoa/atob` 分块处理避免栈溢出，或用项目已有的字节编码工具；禁止每次对 90KB 数组用 `String.fromCharCode(...bytes)` 一次性展开超 65535 参数上限——**分块 8192 字节转换**，写进实现注意点）。

### 5.3 旧档与异常恢复矩阵

| 场景 | 恢复行为 |
|---|---|
| 存档无 `fogOfWar` 字段（全部旧档） | 当前 region `explored` **全部置 1（全图已探索）**，`completedAreaIds = []`（不补发历史区域事件，避免读档瞬间连弹十几个旧任务事件！），`intelSnapshots` 为空；进入游戏后当前 `visible` 正常重算，未探索已在全图已探索前提下表现为「可见区清晰、其他已探索区半透明暗色」，玩家一眼能看清地形且不迷路 |
| 新游戏（无旧档）且场景开启迷雾 | 当前 region `explored` 全 0（全黑未探索），由初始视野源首 tick 点亮主角与大旗周围；`completedAreaIds = []` |
| `mode: 'off'` 或 `enabled: false` | 照常恢复/累积 `explored`（若 `enabled:true`），不画雾；读档首帧执行一次 `recomputeNow()`，**绝不出现首帧闪黑或闪全亮** |
| 存档网格 `originX/originY/cellSize/cols/rows` 与当前 region 配置不一致（地图改版） | 不硬套旧索引，该 region 降级为全 `explored = 1` + 警告日志，`intelSnapshots` 保留但坐标仍按世界坐标有效 |
| 读档时 `completedAreaIds` 恢复 | 直接写入 `Set` 防重集合，不触发 `fogOfWar.areaFirstExplored` 事件（只有**本次运行后新完成的区域**才发事件） |
