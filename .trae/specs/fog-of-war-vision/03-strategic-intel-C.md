# 03 模块 C：战略大地图与小地图情报迷雾（里程碑 M3）

> 范围：`WorldMapPanel`（世界大地图面板，含缩放/滚动/框选/指令环/详情卡/右下鹰眼小地图 `WorldMapPanel.js:1908`）、`WorldMapRenderer`、`WorldMapHitTest`，以及战略情报快照数据源。
> 不包含：场景内右上角 `Minimap`（已由模块 B `02` §6 覆盖，两者数据源不同：`Minimap` 用场景敌点 `enemyMarkers`，`WorldMapPanel` 用战略军团 `getArmyStates`）。

---

## 1. 与既有军需/战略规格的红线对齐

对齐 `.trae/specs/military-supply-strategy/04-worldmap-command.md`（v2.1）与 `15-command-input-simplification.md`、`19-command-layer-convergence.md`：
1. **不画圈扇**：不在大地图绘制警戒圈或视野扇（v2 已砍）。
2. **不做痕迹玩法**：不加痕迹 T2/T3、不加「追踪脚印」「消灭踪迹」军令（v2 已砍）。
3. **不改逻辑行军与遭遇**：`ArmyOrderSystem` / `StrategicAdvanceSystem` 的 `state.position` 权威推进、`route` A* 通路计算（`04` §3.2 地形代价表）、逻辑遭遇 `unit.encounterPending`（`ArmyOrderSystem.js:863,897`）、「在场即介入」自动结算（不在场景则纯抽象结算）**全部原样保留**。迷雾只改变**玩家在大地图 UI 上看到什么、能点选什么目标**。
4. **不改寻路成本**：玩家可以对未探索区直接下达 `move` 探索行军，逻辑层 `PathfindingSystem` 仍按真实地形代价寻路（不模拟「未知地形绕路」），路线虚线正常画给玩家看（己方路线恒可见）。
5. **不锁 `issueOrder` 逻辑接口**：拦截只加在**玩家 UI 输入层**（面板点选、指令环菜单项生成、键盘/触屏指令输入）；触发器 `unit.order`、剧情脚本、城池卡既定任务指令照常执行（D7、D14）。

---

## 2. 战略探索墨雾（未探索区暗化，已探索区清亮）

### 2.1 数据与离屏缓存

- 直接读取模块 M0 同一 `regionId` 的 `explored` 掩码（与局部 B 完全共用，`getExploredFogSnapshot()`）。
- 在 `WorldMapRenderer` 内维护一张**战略墨雾离屏 canvas**（尺寸 = `cols × rows`，默认 400×225）及复用 `ImageData`：
  - 仅当 `exploredRevision` 或 `strategic.unexploredMapAlpha` 配置变化时重绘像素：格子 `explored[i] === 0` → `rgba(unexploredColor, unexploredMapAlpha * 255)`（默认 alpha 0.75）；`explored[i] === 1` → `rgba(0, 0, 0, 0)`（全透明）。
  - 每帧只做**一次 9 参 `drawImage`** 将该墨雾布绘制到地图坐标系对应区域。
- 绘制顺序（在 `WorldMapRenderer.render` 内）：
  - **底图（预烘焙通行色 atlas `WorldMapRenderer.js:2162` 整图绘制 / L2171 tile 绘制 / L1007 缓存 `drawImage`）画完之后**；
  - **路线虚线 `_renderArmyRoutes`、粮道线 `_renderSupplyLanes`、站点图标、军团旗子 `_renderArmyFlags` 之前**。
  - 这样未探索区的通行色红绿底纹与地形细节被墨雾柔和压暗，而**已探索区墨雾 alpha=0，通行色底图 100% 原样清亮**（D11）；即使有漏判的装饰性绘制也会被墨雾盖在未探索区下面，不会浮在雾上。

### 2.2 静态据点图标与名称（城/关/桥/渡/营寨）

- 绘制位置锚点：`WorldMapRenderer.js` 站点绘制（如 L1034 `drawSite`、L1035 `_cities` 兜底循环，以及 L690 注释起的「四类逻辑标记：城/关/桥/渡（另有岔路、营寨、粮仓、粮田）」绘制函数）。
- 显隐规则：
  - `isExplored(site.x, site.y)` 为 `false`（未探索）→ **不画图标、不画名称文字、不画势力色块**。
  - 已探索 → **常画图标与名称**；势力归属旗色 `ownerFactionId` 按实时值着色（D12：州郡归属天下皆知，易主即变，不做归属快照）。
  - 岔路、桥梁、渡口等通行节点：已探索常显（方便行军规划）；未探索不显示文字名称（地形底图里隐约可见地势走向即可）。
  - 侧栏/详情若查看已探索但当前无战略实时情报的敌方城池：名称、归属照常显示；精确守军人数与驻军构成显示「守军不明 / 未侦察」，城防工事等级等静态城防属性可保留显示。

---

## 3. 战略情报视野源与 `ArmyIntelSnapshot` 状态机

### 3.1 战略情报视野源（只用于刷新情报快照，不改变局部 `visible` 网格）

按 `strategic.updateHz`（默认 5Hz，每 200ms）收集一次，取并集判断某个非己方军团坐标是否被实时覆盖：

| 来源 | 半径参数（默认） | 条件 |
|---|---|---|
| 玩家主角 | `strategic.playerIntelRadius`（1200 px，世界坐标） | 主角实体存在；与目标处于同一世界坐标体系（跨 region 时校验 `regionId` 或世界坐标有效距离） |
| 主将大旗 | `strategic.bannerIntelRadius`（1500 px） | 大旗已立且在世界地图上有效投影 |
| 己方城 / 关隘 / 营寨 | `strategic.structureIntelRadius`（1500 px） | `kind ∈ {city, pass, camp}` 且 `ownerFactionId/factionId === playerFactionId`（或逻辑节点归属为己方）。**让占领关隘有侦察边情价值** |
| 己方军团（`ArmyState` 整体） | `strategic.armyIntelRadius`（900 px） | `army.factionId === playerFactionId` 且 `aliveCount > 0`（或 `roster` 存活 > 0）。**一个军团是一个战略实体标记，给一个情报圈让前出侦察部队在大地图上有意义**（与 D4「场景内几百个小兵不各自盖章」不冲突） |
| 临时情报视野源 | 由 `fogOfWar.command` 指定 | `target ∈ {'strategic', 'both'}` 的 `addTempViewer` 与 `revealArea(mode:'reveal')` 未到期临时源 |

### 3.2 快照记录结构（存于 `FogOfWarSystem` 私有 `Map`，不写 `armyState.scouting`）

```jsonc
// 内存结构示意（存档序列化见 01 文档 §5，额外持久化 ageSeconds）
{
  "unitId": "army_bandit_01",
  "x": 12340, "y": 5670,          // 最后一次被实时侦察到的世界坐标
  "factionId": "bandit",
  "aliveCount": 180,              // 快照时刻兵力（已剔除 hiddenCount 之外的迷雾脱敏处理见 §5）
  "orderKind": "move",            // 快照时刻粗粒度指令键（move/attack/ambush/camp...），不存完整 route
  "updatedAtSeconds": 128.5       // FogOfWarSystem 内部逻辑时钟 elapsed（暂停不计时）
}
```

- `orderKind` 读取口径：`army.order?.order || army.order?.kind || army.order?.type || null`（`WorldMapPanel._refreshArmies` L1163 的 `order: state.order || null`，M3 实现时确认 `order` 字符串键名，兼容 `ArmyProject.js` 的指令键）。

### 3.3 `getStrategicMarkerView(army, playerFactionId)` 判定状态机

先判阵营：**己方军团（`String(army.factionId || '') === String(playerFactionId)`，或属于 `WorldMapPanel._ownArmies()` 集合）无条件返回 `mode: 'live'`**，位置、兵力、详情全量开放（自己部队永远全息可见）。

非己方军团（`army` 为 `kind: 'army'` 的机动武装标记）：

1. 模块 C 未开启（`!fogOfWar.enabled || !strategic.enabled || strategic mode off / debugOverride==='off'`）→ `mode: 'live'`（完全恢复现状行为，零回归）。
2. 当前被 §3.1 任一战略情报视野源覆盖：
   - 更新/创建快照 `{ x: army.x, y: army.y, ..., updatedAtSeconds: elapsed }`。
   - 返回 `{ mode: 'live', x: army.x, y: army.y, aliveCount: army.aliveCount, isStale: false, canAttack: true, showDetails: true }`。
3. 当前未被战略视野覆盖：
   - 查快照 `snap`；无快照 → `{ mode: 'hidden', ... }`。
   - `age = elapsed - snap.updatedAtSeconds`（读档恢复时令 `snap.updatedAtSeconds = elapsed - savedAge`）。
   - 若 `!isExplored(snap.x, snap.y)`（快照点尚未探索，例如剧情注入或跨图重置后）或 `age > strategic.intelStaleSeconds`（默认 240 逻辑秒）→ `{ mode: 'hidden', ... }`。
   - 否则返回 `{ mode: 'snapshot', x: snap.x, y: snap.y, aliveCount: snap.aliveCount, orderKind: snap.orderKind, isStale: age > strategic.intelFreshSeconds, canAttack: false, showDetails: false }`。

> **初始与旧档行为**：新游戏开局或旧档读档时快照 Map 为空，所有非己方野外军团初始均为 `hidden`；进入战略情报视野后（玩家主角周围 1200px 内的敌军首 tick 即被覆盖）立即变 `live` 出现在地图上，无需任何额外初始化。

---

## 4. `WorldMapPanel` / `WorldMapRenderer` 精确接入点（实查行号锚点）

### 4.1 `_refreshArmies`：保留全量数据，附加只读视图 `_fogView`（关键防坑）

`src/ui/WorldMapPanel.js:1145-1185` 当前把 `getArmyStates()` 投影进 `this._armies`，项含 `{ id, kind, name, factionId, x, y, route, order, ..., hiddenCount, siege }`。

**规则**：
1. **`this._armies` 保持全量不过滤**，且**绝不修改元素的 `x`、`y` 字段为快照坐标**！原因：`this._armies` 同时被己方指令目标查找（L323、L1222、L1245、L1354）、多选存活清理（L1175-1179）、面板统计使用，若把 `x/y` 改成过期快照坐标，会污染逻辑判断或导致选中的己方单位位置错乱。
2. 在 `_refreshArmies` 构建完每项对象后（或在刷新节流末尾统一循环一次），调用 `view = fogSys?.getStrategicMarkerView(state, playerFactionId)`，把视图挂在 `marker._fogView = view`（模块 C 未启用时 `_fogView = null`，所有读取处用 `army._fogView || DEFAULT_LIVE_VIEW` 兜底）。
3. 内部预缓存视图对象，M3 渲染循环里**直接读 `_fogView` 字段，不在每帧 `render()` 里调用会产生新对象的接口**。

### 4.2 `WorldMapRenderer` 中 `_armies` 的四处循环逐一处置（已实查确认用途）

| 序号 | 函数与循环行号 | 当前绘制内容 | 接入 `_fogView` 规则 |
|---|---|---|---|
| 1 | `_renderArmyRoutes`（L553，循环 **L556**） | 行军路线虚线 + 终点圈（L557 `route = army.route`） | 非己方：仅当 `view.mode === 'live'` 时照常绘制实时 `route` 虚线与终点圈；`snapshot` / `hidden` **一律 `continue` 不画**（敌军行军路线是最高机密，残影绝不画路线）。己方恒画 |
| 2 | `_renderSupplyLanes`（L593，循环 **L595**） | **粮道线**：绿实线/黄虚线/红虚线，起点直接用 `host._markerScreen(army)`（L599 实时 `x/y`） | **重大现有泄漏点收口**：非己方仅当 `view.mode === 'live'` 时才画粮道线；`snapshot` / `hidden` **直接跳过**（否则即使隐藏了旗子，玩家照样能从一条绿/黄/红粮道线的起点看到敌军实时位置、从终点看到补给点！）。己方恒画 |
| 3 | `_renderArmyFlags`（L633，循环 **L635**） | 军团旗子、兵力文字 `×N`、交战红环（L663 `army.order?.pendingEncounter`）、驻守绿点（L671）、选中金圈（L680） | 见 §4.3 详细绘制规范 |
| 4 | 鹰眼小地图军团圆点循环（循环 **L1038**，在 `toMini` / `playerFaction` 段 L1037-1053） | 鹰眼小地图上的军团小圆点：`own` 金色 `#e8c25a`、非 own 用 `CITY_FACTION_COLORS`、选中半径 3 | `hidden` → `continue`；`snapshot` → 用 `toMini(view.x, view.y)`（即快照坐标）画**低透明小圆点**（`ctx.save()` + `globalAlpha = view.isStale ? 0.25 : 0.45` 画空心圆或灰调小点 + `restore`），不画 `selected` 圈；`live` → 原样绘制。鹰眼小地图底图后同样叠 §2 的墨雾，未探索站点不 `drawSite` |

> 实现 M3 时若发现除此之外还有其他遍历 `host._armies` 做纯绘制的函数（如围城进度环、行军箭头浮标），执行同一原则：**非己方绘制一律先读 `_fogView`，`snapshot` 只能用 `(view.x, view.y)`，禁止用 `army.x/y`**。

### 4.3 `_renderArmyFlags` 三态绘制规范

- `view.mode === 'hidden'` → `continue`，不画任何内容。
- `view.mode === 'live'` → 完全按现有 L636-686 原逻辑绘制（位置 `_markerScreen(army)`，文字 `${name} ×${alive}`，交战红环/驻守绿点照常——**注意若玩家自己的部队与暗处敌军发生逻辑遭遇，暗处敌军本身仍隐藏，但玩家部队卡片上的交战红环照常显示**，保证玩家能发现自己部队「遇到情况了」，见 §5.3）。
- `view.mode === 'snapshot'` → 在 `(view.x, view.y)` 换算屏幕坐标绘制**情报残影**：
  - `ctx.save()`，设置 `ctx.globalAlpha = view.isStale ? 0.35 : 0.62`。
  - 旗杆与旗面用低饱和灰阵营色（如直接复用 `CITY_FACTION_COLORS` 但通过 `globalAlpha` 淡化，不新调复杂色表）。
  - 兵力文字：`` `${name} ${showStaleCountPrefix}${Math.max(0, view.aliveCount)}` ``（如「山贼军 ~180」，其中前缀取 `strategic.showStaleCountPrefix` 默认 `'~'`，避免看起来像实时精确数）；若 `view.isStale` 为 true，文字末尾或第二行加小字 `旧情报`（或统一文字改为 `~180（旧）`，简洁一行优先，防字宽挤压，推荐 `view.isStale` 时文字用 `~${view.aliveCount}·旧`，完整说明放悬停浮层）。
  - **不画** `pendingEncounter` 交战红环、**不画**驻守绿点（敌军现在是否交战/驻守已非实时可知），改画一个 3px 空心灰小圆点表示「最后已知位置锚点」。
  - **不画** `selected` 选中金圈（残影不可选入选择集，见 §4.5）。
  - `ctx.restore()` 恢复 `globalAlpha`。

---

## 5. 详情卡、粮道与机密字段脱敏（堵现有代码信息泄漏）

### 5.1 现有 `hiddenCount` 的真实含义（实查结论）

- `SceneArmyOrderFlow.js:317,333`：`state.scouting = { hiddenCount: group.hidden }`，注释明确为**「伏兵隐匿数（运行态派生，随 roster 每帧重算）」**。
- `WorldMapPanel.js:1170`：把 `state.scouting?.hiddenCount` 映射为 marker 的 `hiddenCount`。
- `WorldMapRenderer.js:276-282`：军团详情卡「兵力：」一行拼接 `+ (hidden > 0 ? ' · 伏兵 ' + hidden + ' 隐匿' : '')`。

**这意味着目前玩家点开任何敌军详情都能直接看到对方藏了多少伏兵！** 接入情报迷雾时必须一并收口，否则伏兵机制在战略层面毫无秘密可言。

### 5.2 军团详情/情报卡显示口径（`WorldMapRenderer.js:273-295` 段）

| 字段 | 己方军团（恒 `live`） | 敌方军团 `live`（实时侦察中） | 敌方 `snapshot`（情报残影浮层） | 敌方 `hidden` |
|---|---|---|---|---|
| 主将 | 显示 | 显示（若快照含名称可显示快照值；残影卡可标 `最后侦察主将`） | 显示快照时名称或「不明」 | 卡片不可打开（命中已过滤） |
| 兵力行 | 完整：`存活 A · 阵亡 D / 编制 C · 伏兵 H 隐匿` | `存活 A / 编制 C`；**默认不拼接 `· 伏兵 H 隐匿`**（由新增配置 `strategic.showEnemyHiddenCount` 控制，**默认 `false`**：让玩家知道敌军大致规模，但不知道埋伏了多少伏兵，保留战场搜林惊喜；策划想直观调试可改 true） | `约 ~A 人（最后侦察于 X 秒前）`，**无阵亡/伏兵隐匿数** | 不显示 |
| 构成 | 显示 `units` 前三项 | `live` 显示 | 显示「未侦察构成」或快照时前 2 项加「（旧）」（推荐简单显示「情报不足」，不存冗馀快照兵种明细） | 不显示 |
| 指令行 | 显示 `_armyOrderText` | 显示 | 显示「最后已知：行军 / 驻守 / 埋伏…」（用快照 `orderKind` 映射中文） | 不显示 |
| 粮道行 | 显示状态 + `可支天数` | 显示 `lane.status` 状态；**精确存粮可支天数 `supplyDays` 仅己方显示**，敌方显示「存粮不明」 | 显示「粮道未侦察」 | 不显示 |
| 卡片顶部提示 | 无 | 「实时侦察中」小绿标（可选，帮助玩家理解为什么看得到细节） | 固定提示「情报残影 · 位置为最后侦察位置，非实时」 | — |

> 若现有城池卡（`CityPanel` 或 `WorldMapPanel` 城池摘要）也展示敌方城池实时守军人数：按 D12，仅在玩家拥有该城的实时战略视野（任一己方视野源覆盖该城坐标）时显示精确守军数，否则显示「守军不明」。归属势力照常实时显示。M3 实现时读 `CityPanel` 数据源确认字段名后按同一守卫函数 `_isPointUnderStrategicVision(x, y)` 门控。

### 5.3 逻辑遭遇提示的透明性保护（防「兵遇到鬼」困惑）

- 模块 C 隐藏的是「地图上敌军的位置标记」，**绝不隐藏己方军团自身的遭遇状态**。
- 己方军团 `army.order?.pendingEncounter != null` 时，己方卡片上的交战红环与任务/军令提醒照常显示；若遭遇对象当前在大地图上因迷雾不可见，提示文案友好处理为「遭遇敌军拦截（未知番号）」或沿用现有遭遇提示（进入战场后局部 B 迷雾下近处敌人本来就在视野内）。
- 抽象结算战报（`BattleReportSystem`）照常记录推送，不受迷雾过滤。

---

## 6. 点选、命中、多选清理与军令 UI 拦截（D14 落地）

### 6.1 命中与选择候选过滤

涉及文件与锚点：
- `src/ui/WorldMapHitTest.js`（命中测试主入口）及 `WorldMapPanel.js` 内对 `_armies` 的查找/命中段：L318-323（`pool` 按 `wanted` 查 marker）、L1222（`candidates = [...this._armies, ...]` 构建可点候选）、L1354 / L1369（按 `unitId` 找 marker）、L1392-1399（循环切换选中）、L2049 / L2062 / L2287（点击/指令目标解析段）。

统一规则：
1. 己方军团：所有选择、多选、框选、循环切换、攻击/运输/指令目标查找**完全照旧**。
2. 非己方军团：
   - `_fogView.mode === 'live'`：允许被点选查看详情；可被作为 `attack` 目标（在当前 UI 允许对敌军发 `attack` 的入口下）。
   - `_fogView.mode === 'snapshot'`：**不进入地图上的点选/框选候选列表**（点它旗子位置不会把它加进选择集、不会弹出对敌军发 `attack` 的指令环）；悬停或靠近点击可给一条轻提示（走现有 `showTip` / 面板 hint 通道）：「最后侦察位置（X 秒前）· 可右键行军前往查看」。`snapshot` 坐标本身允许被玩家以空白地面方式右键/点地发 `move` 命令（因为 `move` 目标是坐标点，不依赖命中军团 marker）。
   - `_fogView.mode === 'hidden'`：完全不参与任何命中测试，等同地图上不存在该标记。
3. `WorldMapHitTest.js` 若直接接收 `_armies` 数组作为参数，则在调用处传入「过滤后的可命中数组」（己方全部 + `_fogView.mode === 'live'` 的非己方），或在 `WorldMapHitTest` 内加可选谓词回调参数 `canHitArmy`（默认空则全过，保证旧测试不传新参数时断言不变——**签名向后兼容，不改现有必填参数**）。

### 6.2 已选目标失去实时情报时的清理（自动解锁 + 单次提示）

- `WorldMapPanel._refreshArmies` 在 L1175-1184 现有「多选失效清理」段落后追加一段：
  - 遍历 `this._selection` 中选中的非己方 `id`：若其在 `_armies` 中对应的 `_fogView?.mode !== 'live'`，从 `_selection` 删除。
  - 若因此导致 `_selection` 从非空变空（或移除了原本正在作为攻击目标的敌军），执行与 L1180-1184 相同的重置（`_selectionExpanded = false`、`_pendingBatchOrder = null`、`_deployMenuOpen = false`），并调用一次场景提示（「目标脱离侦察，已丢失锁定」）。
  - **防刷屏保证**：只有当「本次刷新确实有某个非己方 ID 因非 `live` 被移出选择集」时才发一次提示，目标没选中的情况下敌军消失绝不弹提示。

### 6.3 指令入口的 `attack` 限制与 `move` 开放

- **固定城池/关隘/营寨**：只要该站点已探索（`isExplored`），对其下达 `attack` 攻城/强攻指令**完全不受战略情报快照限制**（城池不会跑，玩家探过城就能挥师攻城——绝不能误伤模块 4/7 的攻城玩法！）。
- **机动敌军军团**：
  - 玩家 UI 生成指令菜单（指令环 `ArmyCommandWheel` 在大地图/战场军令输入 `SceneArmyCommandInputFlow.js`、指令路由 `CommandIntentRouter` / `WorldMapCommandController` 的玩家输入侧）时：仅当目标 `ArmyState` 当前 `getStrategicMarkerView(...).canAttack === true`（即 `live`）才生成指向该活体军团的 `attack` 指令选项。
  - 若玩家选中己方军团后右键点击大地图某点：点在空白或残影位置（残影不可点中，所以点残影就是点空白地面）→ 天然走原有 `move` 行军到该坐标逻辑，**无需新增「侦查」命令类型**（严格不增加新军令概念，符合 v2 简化指令裁定）。
- 所有拦截仅限 UI 输入侧；`ArmyOrderSystem.issueOrder` 不加迷雾校验，剧情脚本与触发器军令不受影响（D7）。

---

## 7. 与模块 B 的交界确认清单（防 M1 和 M3 扯皮或漏改）

| 表面 | 迷雾数据来源 | 负责里程碑 | 关联文件 |
|---|---|---|---|
| 场景主画面三态雾 + 实体/血条/预警门控 | 局部 `visible` + `explored` | M1（B 视觉） | `SceneRenderPipeline`、`FogOfWarRenderer`、`EntityRenderer2D` 等 |
| 场景右上角小地图 `Minimap`（含展开态）及红点 | 局部 `isVisible` + `enemyMarkers` 过滤；地形盖局部雾布 | M1（B 视觉） | `src/ui/Minimap.js` |
| 场景内伏兵暴露、敌方 AI 防冷箭守卫 | 局部暴露系数 + `isEnemyUnitPerceivable` | M2（B 战术） | `FogOfWarSystem`、`ArmyCommandSystem`、AI 索敌入口 |
| 世界大地图 `WorldMapPanel` 未探索墨雾、站点图标探索显隐、敌军军团 `live/snapshot/hidden`、路线/粮道/详情脱敏 | `explored` + 战略情报 `ArmyIntelSnapshot` | M3（C） | `src/ui/WorldMapPanel.js`、`src/ui/WorldMapRenderer.js`、`src/ui/WorldMapHitTest.js` |
| `WorldMapPanel` 内右下鹰眼小地图 | 同 M3（`explored` 墨雾 + 静态站点 `isExplored` + 军团 `_fogView`） | **M3（C）**（注意不要漏：它不是 `Minimap.js`，是 `WorldMapRenderer` L1037 段自绘的圆点与 `toMini`） | `src/ui/WorldMapRenderer.js`、`src/ui/WorldMapPanel.js`（`1908` 注释处） |
