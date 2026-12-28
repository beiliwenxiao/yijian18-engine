<!--
/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-28
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/
-->

# 模块 19：战场指挥与战略军令收敛（意图目录 + 显式路由 + 执行互斥）

> 状态：落地设计清单 v1.1 · 2026-12-28（方向与 §9 四项细则均已由用户拍板确认：方案 1 入口分层分工 + 预留方案 2 路由接口）
> 实施状态（2026-12-29）：M1–M3 代码与测试断言已按顺序全部落地（未运行测试、未提交）；已适配 assembler 解耦 `ctx.` 结构与中心死区退回逻辑。跨里程碑共享文件：若需按里程碑拆 commit，`ArmyCommandCatalog.js`（M1+M3）与 `S02ArmyCommandFlow.js`（M2+M3）请整体放入后序里程碑提交，避免拆出不可运行的中间态；也可以三个里程碑合并一次提交。
> 归属：[军需—配给—押运—军团体系总纲](spec.md)；上游交互稿：[15-command-input-simplification.md](15-command-input-simplification.md)、[04-worldmap-command.md](04-worldmap-command.md)
> 范围：命令目录投影、场景/地图入口分工、纯函数路由器、两套执行器之间的接管与清场、命令终态事件与任务/触发器/教程口径。**本批只落文档，不动实现代码。**

---

## 1. 与模块 15 旧拍板的关系（修订范围）

保留模块 15 已定结论：
- 战术五档名称「跟随将领 / 全军进攻 / 原地防守 / 骑兵冲锋 / 全军撤退」与战场 8 向轮盘主结构不变。
- 轮盘实时不暂停、松开执行、免选中默认对玩家军团；建造二级不含箭塔。
- 扎营「起事确认（`s02RevoltConfirmed`）后才开放」门控不变；营地政令归 `CampBuildPanel` 不变。

本文档修订项（2026-12-28 已拍板生效，取值与理由见 §9）：
1. 「出征」二级不再包含「伏兵」——伏兵本质是当前场景按树藏兵，归入战场轮盘二级页。
2. 军团面板 / 大旗轮盘不再列出「驻守（`defend`）」——它在场景中的实际执行就是 `hold`（原地防守），与战场轮盘完全重复；仅保留在大地图指令环（地图上没有「原地防守」按钮，不构成重复）。
3. 军团面板 / 大旗里的战略「行军（`move`）」不再在场景内等右键点地，改为打开大地图选点；场景内移动只由战场轮盘「移动」与右键短按承担。
4. 战略 `camp` 在大地图指令环的「临时施工扎营」建议不再列出（`mapRing:false`），玩家可见的「扎营」统一走正式营地选址 `enterCampSiteSelection`。

---

## 2. 现状代码实证（为什么玩家会觉得重复）

核查位置：引擎层在 `src/`，三国玩法层在 `example/sanguo_zhangjiao/`。

### 2.1 九条「战略军令」实际是四种东西混装

`LegionPanel` 点击与大旗轮盘点击最终都走 `S02ArmyCommandFlow._issueArmyCommand`（[S02ArmyCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyCommandFlow.js#L40-L108)）。九项的真实去向：

| key | 当前标签 | `_issueArmyCommand` 实际行为 | 写 `state.order`？ | 实质 |
|---|---|---|---|---|
| `move` | 行军（在出征二级） | 设 `host._pendingCommand`，在场景里等右键 → `_orderArmyMove` → `startMarch` | 否 | 场景行军（与战术移动高度重叠） |
| `attack` | 攻击 | 打开大地图 `beginTargetOrder` → `unit.order` | 是 | 真·跨场景战略令 |
| `ambush` | 伏兵 | 本地 `_issueAmbush` 按树数改 `command.stance='ambush'` | 否 | 纯场景战术姿态 |
| `assault` | 攻城 | 大地图 `beginTargetOrder` → `unit.order` | 是 | 真·战略令（但 key 与全军进攻 `assault` 同名） |
| `siege` | 围城 | 同上 | 是 | 真·战略令 |
| `raid` | 劫掠 | 同上 | 是 | 真·战略令 |
| `defend` | 驻守 | 直接 `companionSquadSystem.setStance('hold')` 或 `applyStanceToArmy('hold')` | 否 | **与战场轮盘「原地防守」完全同一行为**（[S02ArmyCommandFlow.js:60-77](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyCommandFlow.js#L60-L77)） |
| `transport` | 运输 | `legionPanel.openTab('camps')`（`openTab` 内部已自动 `open()`，[LegionPanel.js:212-218](file:///d:/yijian18-engine/src/ui/LegionPanel.js#L212-L218)） | 否 | UI 页签跳转（营地后勤） |
| `camp` | 扎营 | `enterCampSiteSelection` 正式营地选址 | 否 | 场景营地建设选址 |

补充对照：
- 大地图指令环上的 `move` 走的是地图 `crosshairOrder` → `unit.order`（[ScenePanelLayout.js:1017-1044](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js#L1017-L1044)），写 `state.order`。**同一个 `move` key，在地图上是战略行军，在 G 面板/大旗点下去却是场景行军**，这是割裂感来源之一。
- 大地图指令环上的 `camp` 走 `_executeCamp`（`startConstruction('camp')` + 虚拟节点，[SceneArmyOrderFlow.js:347-355](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L347-L355)），与场景正式营地选址 `enterCampSiteSelection` 也是两套结果。
- 更正前期口头判断：`issueStrategicOrder(key)` 在 [S02ArmyRescueFlow.js:1259](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L1258-L1261) **已实现**，大旗轮盘调用链是通的，不是断链问题。

### 2.2 两套执行器互相不清场（比菜单重复更严重的实机问题）

1. **`marchMission` 是 `ArmyCommandSystem` 上的单一全局行军任务**（[ArmyCommandSystem.js:1141](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L1134-L1144)），`startMarch` 直接整体覆盖。
2. **每次应用行军路点都会强写姿态为 `hold`**（[ArmyCommandSystem.js:1174](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L1164-L1188)）。
3. **战术 `orderMove` 与手动姿态不清 `marchMission`**（[ArmyCommandSystem.js:1082-1104](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L1082-L1104)）：战略军令或旧行军还在推进时，玩家在场景里手动点「移动」，下一个行军段/看门狗推进会把手动的 `goal` 和 `stance` 再盖回去。
4. **`ArmyOrderSystem.cancelOrder` 清空 `state.order/route` 但不发任何事件**（[ArmyOrderSystem.js:530-541](file:///d:/yijian18-engine/src/systems/ArmyOrderSystem.js#L530-L541)）。结果：
   - `SceneArmyOrderFlow._marches` 里的旧行军记录不会删；
   - `ArmyCommandSystem.marchMission` 不会停（`cancelMarch()` 存在于 [:1261](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L1260-L1265)，但没有被撤销军令路径调用），部队继续朝旧路点走。
5. **`issueOrder` 新令覆盖旧令也不给旧令发终态事件**（只在新令返回里标 `replaced:true`），若任务在等旧令 `unit.orderCompleted` 会永久悬挂。
6. **战略→姿态映射硬编码在 `SceneArmyOrderFlow._applyOrderStances`**（[SceneArmyOrderFlow.js:378-382](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L358-L385)）：`defend→garrison`、`camp→hold` 等写死 if-else，且 `_issueArmyCommand('defend')` 又单独写一套 `hold`（与 `garrison` 警戒/脱战半径不同：`STANCE_PROFILES` 中 `hold` leash=320、`garrison` leash=480）。
7. **大旗轮盘为了读 4 个菜单项，调用 `legionPanel.getArmyInfo()`**（[SceneArmyCommandInputFlow.js:835-838](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandInputFlow.js#L835-L838)），每次打开/刷新轮盘都触发一次完整军团投影计算；另有每帧挂在 `AFTER_SCENE` 上的 `_handlePendingCommand` 轮询右键点击（[S02ArmyRescueFlow.js:636-640](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L636-L640)）。

---

## 3. 总体设计原则（性能优先，结构其次）

1. **底层两个执行器不合并**：
   - `ArmyCommandSystem` 继续负责场景帧级走位、阵型目标点、姿态与战斗 AI。
   - `ArmyOrderSystem` 继续负责跨场景战略状态机、逻辑路网行军、遭遇、攻城/围城、持久化与幂等。
2. **上层只加一个薄路由**：纯数据进、纯数据出，`Map` 查表 O(1)，不读场景、不遍历实体、不发副作用。副作用全部留在明确的执行边界函数里。
3. **路由不靠隐式猜测**：v1 路由依据是**显式目标域（`target.domain`）+ 命令声明的 `routeKind`**，不按像素距离、不按坐标大小自动判断。为未来方案 2 预留 `auto` 分支位置，但 v1 不启用。
4. **命名空间彻底分离**：
   - 轮盘 UI `item.key` 一律带前缀或独立语义键（如 `'stance:hold'`、`'move'`、`'action:ambush'`、`'mapArmyRing'`）。
   - 姿态键 `stanceKey`（如 `'assault'`）与战略令键 `orderKey`（如 `'assault'`）绝不放进同一个字段互传。
5. **不在底层方法里藏接管副作用**：`applyStanceToArmy` / `startMarch` / `_applyMarchWaypoint` 是系统内部也会调用的原语，**不能**在里面自动取消 `state.order`，否则 `SceneArmyOrderFlow` 给军令下发姿态时会把自己的军令取消。接管只发生在「玩家输入边界」的显式调用点（见 §5.4 白名单）。
6. **三个里程碑文件互不重叠**：每个源文件只出现在一个里程碑内，方便用户按里程碑单独提交、互不夹带（见 §7）。

---

## 4. 统一意图目录与纯路由契约

### 4.1 扩展 `ArmyCommandCatalog.js`（保留 `ARMY_ORDER_TYPES` 九键与顺序）

**硬约束**：`ARMY_ORDER_TYPES` 与 `ARMY_COMMAND_CATALOG` 的九条领域军令（`move/attack/ambush/assault/siege/raid/defend/transport/camp`）的 `key`、顺序、`executor`、`requiresTarget` 全部保持不变。这样 `ArmyOrderSystem` 默认配置、旧存档里的 `state.order.type`、`game.project.json.armyOrders.orders` 合并逻辑零兼容风险。收敛只发生在**新增投影字段与 UI 投影函数**。

每条目录项新增字段（均可冻结）：

```js
{
  // —— 既有字段全部保留：key, label, group, executor, requiresTarget, persistent, targeting, open, mapRing, stance, hint
  placements: Object.freeze(['worldMapRing', 'legionPanel']), // 允许出现在哪些 UI 投影：'legionPanel' | 'worldMapRing' | 'bannerArmy'
  orderStance: 'assault' | 'hold' | 'ambush' | 'escort' | null // 战略令下发后投影到场景的姿态（替代 _applyOrderStances 硬编码）
}
```

新增纯数据常量（同样放在 `ArmyCommandCatalog.js` 导出，避免 UI 常量散落）：
- `BANNER_ARMY_COMMAND_ITEMS`：大旗「军团调度」二级固定 4 项（见 §5.2）。
- `BATTLE_AMBUSH_ITEM`：`{ key: 'action:ambush', label: '伏兵', kind: 'ambush' }`（战场阵型二级页首项）。
- 战术意图的**只读描述表** `TACTICAL_INTENT_DEFS`（只给路由查语义，不替换 `ArmyCommandWheel` 的角度布局常量）：包含 `stance`（五档）、`move`、`ambush`。

**`orderStance` 建议映射（保持现有代码行为等价，避免顺手改战斗数值）**：
- `defend → 'hold'`（注意：当前 `_applyOrderStances` 写的是 `garrison`，而 `_issueArmyCommand('defend')` 写的是 `hold`；既然玩家可见的战略 `defend` 只剩大地图入口，地图下令落回场景时用 `hold` 还是 `garrison` 需与 §9-2 一起确认。默认推荐 **`'hold'`**，与模块 15 文档「驻守（hold）」拍板一致，也让玩家看到的词和实际姿态规则统一）。
- `ambush → 'ambush'`（保留给 AI/旧存档；玩家 UI 不再从战略侧下发）。
- `transport → 'escort'`（保持现状）。
- `camp → 'hold'`（保持现状）。
- `attack / assault → 'assault'`（保持现状）。
- `move / siege / raid → null`（行军段由 `startMarch` 管 `hold`；抵达结算后按现有完成逻辑收尾，不强行补姿态）。

`SceneArmyOrderFlow._applyOrderStances` 改为查目录 `orderStance`（Map O(1)），非空才调 `applyStanceToArmy`；删除 5 行硬编码 if-else。

### 4.2 各菜单投影规则（目录派生）

| 目录项 | `placements`（`legionPanel` / `worldMapRing` 用） | 备注 |
|---|---|---|
| `expedition` 一级组 | 子项改为 `['move', 'attack', 'assault', 'siege', 'raid']`（去掉 `ambush`） | `ARMY_EXPEDITION_COMMANDS` 是否改为 5 项：**改**。它只服务 UI 二级投影（军团面板、大地图环），领域键 `ARMY_ORDER_TYPES` 不动。同步更新 `ArmyCommandCatalog.test.js` 对应断言。 |
| `defend` | `worldMapRing: true`、`legionPanel: false`、`banner: false` | 大地图环保留「驻守」；G 面板与大旗不再出现 |
| `ambush` | 三处战略菜单均为 `false`；`battleFormationSub: true` | 只出现在场景战场轮盘二级页 |
| `transport` | `worldMapRing: false`（原 `mapRing`）、`legionPanel: true`、`banner: true`（大旗经 `BANNER_ARMY_COMMAND_ITEMS` 映射） | G 面板点它跳 `camps` 页；大旗里显示为「运输调度」 |
| `camp` | `worldMapRing: false`、`legionPanel: true`、`banner: true` | 玩家可见入口统一走 `enterCampSiteSelection` |

`ARMY_STRATEGIC_COMMANDS`（供 `ArmyProject` → `LegionPanel.stances`）改为由 `placements` 含 `'legionPanel'` 的项生成：结果为一级 3 项 = `出征`（5 子项）/ `运输` / `扎营`。
`buildWorldMapRingTabs` / `buildWorldMapExpeditionTabs`（大地图环投影函数，当前在 `ArmyCommandCatalog.js` 尾部）改为按 `worldMapRing` / `mapRing` 过滤：一级 = `出征`（5 子项）/ `驻守`。

### 4.3 新建纯函数路由 `src/systems/CommandIntentRouter.js`

无类实例状态（或导出纯函数 + 预构建只读 `Map`），可单独单测。

**输入契约**（纯数据）：
```js
resolveCommandRoute({
  intent,        // string：UI 或玩家语义意图（'tactical.move' | 'tactical.stance' | 'tactical.ambush' | 'order.move' | ... | 'army.mapRing' | 'army.campSite' | 'army.transportTab' | 'army.cancelOrder'）
  stance = null, // 当 intent === 'tactical.stance' 时的 stanceKey
  orderKey = null, // 当战略意图时的 orderKey
  target = null  // { domain: 'scenePoint'|'sceneEntity'|'mapPoint'|'mapNode'|'none', x?, y?, nodeId?, entityId? }
}) 
```

**输出契约**：
```js
// 成功：
{ ok: true, executor, payload, uiKey }
// 失败（纯校验，如目标域不合法）：
{ ok: false, code, message? }
```

**`executor` 枚举（封闭集合，执行边界 switch 分发）**：
- `'tacticalMove'` → `ArmyCommandSystem.orderMove(worldPos)`（前置：玩家战术接管）
- `'tacticalStance'` → `ArmyCommandSystem.applyStanceToArmy(armyId, stance)`（前置：玩家战术接管；骑兵冲锋 `charge` 保留现有无骑兵置灰判断）
- `'tacticalAmbush'` → 战术接管 + `applyAmbush` 流程（见 §5.3）
- `'strategicOrder'` → `commandGateway.execute({ intentType: 'unit.order', ... })`（仅接受 `target.domain` 为 `'mapPoint'` 或 `'mapNode'`，若 `target` 为空但命令本身无需地图目标且由专门地图流程处理，拒绝直接裸发，交给 `openMapRing`）
- `'strategicCancel'` → `commandGateway.execute({ intentType: 'unit.order.cancel', ... })`
- `'campSite'` → `host.enterCampSiteSelection({ source })`
- `'campTransportTab'` → `legionPanel.openTab('camps')`
- `'openMapRing'` → `worldMapPanel.openArmyRing(armyId)`

**v1 显式路由规则表**：

| `intent` | 允许的目标域 | 输出 `executor` | 说明 |
|---|---|---|---|
| `tactical.move` | `scenePoint` | `tacticalMove` | 场景点地/轮盘选点移动，永远战术，不走 `routePlanner` |
| `tactical.stance` | `none` | `tacticalStance` | `stance` 必须在玩家允许姿态集内 |
| `tactical.ambush` | `none` | `tacticalAmbush` | 就地按树藏兵，只在场景 |
| `army.mapRing` | `none` | `openMapRing` | 大旗「地图军令」：去大地图选目标下战略令 |
| `army.campSite` | `none` | `campSite` | 正式营地选址 |
| `army.transportTab` | `none` | `campTransportTab` | 打开营地运输调度页 |
| `army.cancelOrder` | `none` | `strategicCancel` | 撤销当前 `unit.order` |
| `order.move`（未来方案2入口预留） | `mapPoint` / `mapNode` | `strategicOrder` | 若传 `scenePoint` 直接返回 `{ ok:false, code:'targetDomainMismatch' }`——**v1 不跨域自动转换** |
| `order.attack/assault/siege/raid` | `mapPoint` / `mapNode` | `strategicOrder` | 同上 |

**为方案 2 预留而不提前付代价的点**：
- 路由签名里预留 `policy: { allowAutoDomainSwitch = false } = {}` 参数位置（v1 恒 false，不实现 auto 分支代码，只留接口注释）。
- 所有 UI（轮盘、面板、快捷键）在 M3 之后都调同一个「意图执行函数」`executeCommandIntent(scene, intentInput)`（放在 `SceneArmyCommandInputFlow` 或独立场景级 helper），内部先 `resolveCommandRoute` 再分发到执行器。将来要开放方案 2，只改这一个执行函数和选目标器，不改底层执行器。

---

## 5. 执行链接管、清场与伏兵下沉（M2 核心）

### 5.1 场景行军增加来源标记 `source`

`ArmyCommandSystem.startMarch({ armyId = '', waypoints = [], source = 'order' } = {})`：
- `marchMission` 对象增加 `source` 字段并随任务生命周期存在（`marchMission` 本身当前不入档，读档后由 `state.order` 重新投影启动，无 schema 变更）。
- 两个调用方：
  - `SceneArmyOrderFlow._executeMarch` 调 `startMarch` 时不传（默认 `'order'`）。
  - `S02ArmyCommandFlow.marchArmy`（剧情命令 `army.march`，经 `SanguoDomainCommandFacade` 调用）传 `source: 'scenario'`。

### 5.2 战略令撤销/覆盖的终态事件与本地清场

**`ArmyOrderSystem`（领域层只发 `_emit`，保持同步纯内存、不调场景网关，避免网关重入）**：
1. `cancelOrder` 成功分支补发：
   `this._emit('unit.orderCancelled', { unitId: state.id, order: cancelled, route: cancelledRoute, reason: 'cancel' })`。
2. `issueOrder` 当 `state.order` 非空（`replaced === true`）且通过所有前置校验、准备写入新令前，先发：
   `this._emit('unit.orderCancelled', { unitId: state.id, order: clone(state.order), route: clone(state.route), reason: 'replaced', replacedBy: type })`。
   - 幂等保证：以上都在 `_runOperation` 回调内部，相同 `operationId` 重放直接返回缓存结果，不会重复发事件。
   - 效果：**每条进入 `executing` 的战略令，终态恰好是 `unit.orderCompleted` / `unit.orderFailed` / `unit.orderCancelled` 三者之一**，任务系统不会再悬挂。

**`SceneArmyOrderFlow`（表现层清理单点）**：
1. 新增公开方法 `stopOrderProjection(armyId, { keepScenarioMarch = true } = {})`：
   - 遍历 `_marches`（通常 0~1 条），删除所有 `entry.armyId === armyId`（或 key 以 `${armyId}:` 开头）的项。
   - 检查 `armySystem.marchMission`：若存在、未 `done`、且（`!marchMission.armyId || marchMission.armyId === armyId`），且（`!keepScenarioMarch || marchMission.source !== 'scenario'`）→ 调 `armySystem.cancelMarch()`。
   - 置 `this._dirty = true`（走既有持久化节流，不额外立刻写盘）。
2. **双保险触发**（即时性 + 兜底对账，平时零开销）：
   - **即时路径**：`SceneArmyOrderFlow` 在 `attach()` 时包装/挂接 `armyOrderSystem` 的事件通知（在装配层构造 `ArmyOrderSystem` 时注入统一的 `onEvent` 包装器最干净，见下），收到 `unit.orderCancelled` / `unit.orderCompleted` / `unit.orderFailed` 时调 `stopOrderProjection(payload.unitId, ...)`。
     - 装配处现写法是 `onEvent: ctx.armyOrderConfig.onEvent`（`ctx.armyOrderSystem = new ArmyOrderSystem` 参数内，[SceneGameplaySystemAssembler.js:1285](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1285)）。改为：
       `onEvent: (event, payload) => { ctx.armyOrderConfig.onEvent?.(event, payload); scene.armyOrderFlow?.enqueueDomainEvent?.(event, payload); }`
       - `ctx` 是 `configureSharedSystems` 局部对象（`{ scene, config, ... }`），闭包内直接用已挂载到 `scene` 上的 `scene.armyOrderFlow`（在 [:1420](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1420) 赋值，早于任何运行时事件）最稳，不依赖对 `ctx.armyOrderFlow` 的时序假设。
       - `SceneArmyOrderFlow.update` 在帧末统一消费队列：对本地执行 `stopOrderProjection`（同步立即清场），并异步调 `scene.publishApplicationEvent?.(event, payload)`（脱离 `unit.order` 网关同步栈，避免网关重入）。
   - **对账兜底（挂在既有 200ms `syncDue` 块内，不新增每帧扫描）**：
     - 不变量：对任意 `armyId`，`_marches` 中只保留其当前 `state.order` 仍存在且 `order.issuedAt` 与记录一致的项；非 `scenario` 的 `marchMission` 若所属军团当前无 `state.order`（且无剧情来源标记），清掉。
     - 成本：仅当 `_marches.size > 0 || marchMission != null` 时检查一次，0.2s 一次，空载零开销。

### 5.3 伏兵逻辑下沉到 `ArmyCommandSystem`，供战场轮盘直接调用

现状 `_issueAmbush` 在 `S02ArmyCommandFlow.js:115-161`，非 S02 场景无法复用，且战场轮盘调它需要跨层找玩法 coordinator。下沉纯分配逻辑（姿态/驻点写入）到 `ArmyCommandSystem`：

- 新方法 `applyAmbush({ armyId = '', capacity = 0, entities = null } = {})`：
  - 目标列表：`entities` 传入则直接用（保留 S02 现有的 `_armyEntities` 过滤口径），否则从 `this._marchUnits(armyId)` 取（排除施工/搬运/玩家本体）。
  - 空列表返回 `{ ok:false, code:'noUnits' }`；`capacity <= 0` 返回 `{ ok:false, code:'ambushCapacityZero' }`。
  - 按距质心距离升序（质心计算复用或保持原内联算法）：前 `capacity` 个设 `stance='ambush'`、`post=当前位置`、`goal=null`；其余设 `stance='assault'`、`post=null`、`goal=null`。`return { ok:true, hidden, visible, count }`。
- S02 的 `_issueAmbush(armyId)` 保留原有门控、`trees` 计数、`resolveAmbushCapacity`、屏显中文提示文案不变，内部循环替换为调用 `armySystem.applyAmbush({ armyId, capacity, entities })`。
- 场景轮盘「伏兵」执行器：
  1. 先执行 §5.4 玩家战术接管（取消非剧情战略行军与 `marchMission`）；
  2. 调 `host._issueAmbush(armyId)`（在 S02 内，保留全部提示与规则）或通用 `ambushExecutor` 注入回调；非 S02 场景无 `s02ArmyRescueCoordinator` 时，用 `scene` 的树木计数（若无树计数器则提示「当前场景未配置伏兵树木判定」，不静默失败）。
  - 简化决策：**v1 场景轮盘伏兵统一经场景注入的 `ambushHandler` 执行，S02 装配时注入 `armyId => host._issueAmbush(armyId)`**；这样提示、任务事实、门控都只有一份代码，不需要在引擎层再写一份提示逻辑。

### 5.4 玩家战术接管：唯一入口与调用白名单

在 `SceneArmyOrderFlow` 新增 `takeoverByPlayerCommand(armyId, reason)`：
1. 若 `armyOrderSystem.getUnit(armyId)?.order` 存在：
   - 走权威命令网关 `unit.order.cancel`（与大地图「撤退/撤销」完全同一入口：[ScenePanelLayout.js:803-816](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js#L803-L816)）。`operationId` 规则：`player-takeover:${currentSceneId}:${armyId}:${++seq}`（`seq` 挂在 `scene._worldOrderSequence` 或独立计数器，需带 boot-nonce/时间种子保证跨读档不撞——直接复用现有 `world-order-cancel` 的序号方式并加 `takeover` 前缀）。
   - 网关不可用时（如无 gateway 的单测环境）回退直接调 `armyOrderSystem.cancelOrder({ unitId: armyId })`（幂等）。
2. 若 `armySystem.marchMission` 活跃且 `source !== 'scenario'` 且归属该 `armyId` → 立即 `armySystem.cancelMarch()`（不等 200ms 对账，当帧生效）。
3. 返回 `{ cancelledOrder: boolean, stoppedMarch: boolean }`。
4. 屏显提示：若 `cancelledOrder === true`，在战术指令提示上追加或单独轻提示「已脱离原军团行军命令」（只提示一次，不刷屏）。

**只允许在以下 4 个「玩家主动输入边界」调用**：
1. `SceneArmyCommandInputFlow._applyStance`（轮盘手动切跟随/进攻/撤退/冲锋/原地防守）。
2. `SceneArmyCommandInputFlow._commitPlacement` 的 `placement.kind === 'move'` 分支（轮盘「移动」点地确认，在 `orderMove` 之前）。
3. 场景轮盘「伏兵」点击执行前。
4. **右键短按语义化指令**：`ArmyCommandSystem` 增加 `setPlayerOrderTakeoverHook(fn)`，`tryHandleMoveOrder`（[ArmyCommandSystem.js:1530](file:///d:/yijian18-engine/src/systems/ArmyCommandSystem.js#L1530)，明确是 `MovementSystem.js:768` 的玩家右键钩子）在 `this.orderIntent(worldPos)` 前调用 `this._playerOrderTakeoverHook?.()`；装配层将该 hook 绑定为 `(armyId = playerArmyId) => scene.armyOrderFlow?.takeoverByPlayerCommand?.(armyId, 'shortRightClick')`。
   - 注意：`tryHandleMoveOrder` 内有 `hasSquadSelection()` 前置条件（仅编组选择激活时拦截右键），只在真正要执行 `orderIntent` 时触发 hook，不影响普通玩家右键移动自己。
   - 不参与接管的操作：`setFormation`（换阵型不打断行军）、`construction`（施工优先级本来就在行军之上）、`bannerMoveMode`（只控大旗自身）、剧情/AI 内部调用 `applyStanceToArmy` 或 `startMarch`。

### 5.5 取消当前军令（主动撤销）与战术接管的区别

两者最终都走 `unit.order.cancel` + `stopOrderProjection`，区别只在**取消之后单位往哪走**：
- **战术接管**：取消旧令后，立刻由新战术命令给单位新目标/新姿态（玩家有明确的新去向）。
- **主动取消**（大旗「军团调度 → 取消当前军令」、大地图撤销）：
  - 清完旧行军后，给该军团场景实体下发一次当前驻点 `hold`（防止旧 `goal` 残留继续往旧目标漂）：在 `stopOrderProjection(armyId, { haltOnCancel: true })` 中对存活且非搬运/施工的单位执行一次 `applyStanceToArmy(armyId, 'hold')`（此时 `marchMission` 已先清掉，不会再被路点盖回）。
  - 若军团处于 `siege` 围城中，`ArmyOrderSystem.issueOrder/cancelOrder` 的围城限制规则优先——`issueOrder` 禁止围城中改令；`cancelOrder` 当前未禁 siege（保留现状，但按钮置灰判断先看 `state.siege`：有 `siege` 时「取消当前军令」置灰并提示「围城中请使用撤围指令」，不擅自改动围城系统规则）。

---

## 6. 各 UI 入口最终内容与交互流程

### 6.1 场景战场轮盘（`ArmyCommandWheel` `main` 页，8 向角度完全不动）

| 方向 | 项 key | kind | 执行 |
|---|---|---|---|
| 上 | `escort` | `stance` | `applyStanceToArmy(escort)`（前置战术接管） |
| 右 | `assault` | `stance` | 全军进攻（前置战术接管） |
| 下 | `move` | `move` | 进入现有选点放置态 → `orderMove`（前置战术接管） |
| 左 | `retreat` | `stance` | 全军撤退（前置战术接管） |
| 右上 | `charge` | `stance` | 骑兵冲锋（无骑兵置灰逻辑保留，前置战术接管） |
| 右下 | `hold` | `stance` | 原地防守（前置战术接管） |
| 左下 | `formation` | `submenu` | 进入二级页（标题改「阵型 · 伏兵」） |
| 左上 | `construction` | `submenu` | 建造二级（不动） |

**`formation` 二级页改动**：
- `PAGE_TITLES.formation` 改为 `'阵型 · 伏兵'`（根页按钮文案仍叫「阵型」，保持肌肉记忆）。
- `_itemsForPage('formation')` 返回 `[BATTLE_AMBUSH_ITEM, ...现有阵型映射]`，注意角度分配：现在阵型项是 `ringItems` 均分一圈，加 1 项后由 `ringItems` 自动均分（7 阵型 + 1 伏兵 = 8 项，正好一圈 8 项，角度反而更整齐！）。
- `_executeItem` 在 `SceneArmyCommandInputFlow` 增加 `if (item.kind === 'ambush')` 分支 → 走 `executeCommandIntent({ intent:'tactical.ambush' })`。
- `active` 高亮：阵型项维持原 `_currentFormation`；伏兵是动作项，不依赖阵型选中态，避免给 `formationId` 写入非阵型 key。

### 6.2 主将大旗右键轮盘（`banner` 页，十字 4 向）

根页 4 项：
- 上：**招兵**（`bannerRecruit`，完全不动）
- 右：**军团调度**（原「战略军令」；item `label` 与 `PAGE_TITLES.armyOrders` 改为 `'军团调度'`；key 仍用 `'armyOrders'` 内部页面键以缩小改动，或改名 `'armyAffairs'`——推荐保留页面内部 key `'armyOrders'` 不动，只改中文 label，减少状态机引用面）
- 下：**战场建造**（`construction`，不动）
- 左：**旗帜控制**（`bannerMode`，不动）

`armyOrders` 二级页固定 4 项（不再读 `_strategicOrders`、不再进 `armyOrderSub`）：

| 位置 | 标签 | key | kind | 可用条件 / 置灰 | 点击后行为 |
|---|---|---|---|---|---|
| 上 | 地图军令 | `mapArmyRing` | `mapArmyRing` | 玩家军团存在（`playerArmyId` 非空） | 关闭轮盘 → `worldMapPanel.openArmyRing(armyId)`：打开大地图、定位并选中玩家军团旗、弹出其指令环（指令环内就是完整的出征/驻守选点，不在场景轮盘里复刻） |
| 右 | 扎营 | `campSite` | `campSite` | 未起事（`s02RevoltConfirmed !== true`）时置灰 | `enterCampSiteSelection({ source: 'banner' })`（已有「营地已经立起」幂等提示与门控） |
| 下 | 运输调度 | `campTransport` | `campTransport` | 恒可用 | `legionPanel.openTab('camps')`（内部自动打开面板并切到「营地」页） |
| 左 | 取消军令 | `cancelArmyOrder` | `cancelArmyOrder` | 当前无 `state.order`、或处于 `siege`、或军团不存在时置灰 | 走 `unit.order.cancel` 网关 + `stopOrderProjection` 清场并原地 `hold`，提示「已取消当前军令」 |

**清理项（确认不再引用后彻底删，不留兼容壳）**：
- `ArmyCommandWheel.js`：删除 `armyOrderSub` 页分支；`armyOrders` 二级页子项全部是普通 action 项（`kind` 非 `submenu`），自然不会触发 `updatePointer` 的子菜单进入分支，`SUBMENU_CAPABLE_PAGES` 保持原值即可。删除 `_activeOrderParentKey`、`_activeOrderParentLabel`、`orderParentKey`（含 `enterPage` 参数与 `updatePointer` [:362](file:///d:/yijian18-engine/src/ui/ArmyCommandWheel.js#L362) 传参处的 `orderParentKey` 字段，改传 `{ pushCurrent: true }`）。
  - **保护新提交的「中心死区退回」逻辑（`a0b60be5`）**：`updatePointer` 死区退回分支（[:326-335](file:///d:/yijian18-engine/src/ui/ArmyCommandWheel.js#L326-L335)）、`_centerReturnLatched`、`lastCenterBack`、`release` 死区 `action:'back'` 分支全部原样保留——去掉 `armyOrderSub` 后，玩家从「军团调度」往中心推杆即退回大旗根页，手感与新规则一致。
- `SceneArmyCommandInputFlow.js`（基线行号参考：`_cancelPlacement` :227、`_applyStance` :1006、`_commitPlacement` :1130）：
  - **保护 `_trackWheelPointer` / `_wheelCenterReturned` / `_pagePointerLock`**（`a0b60be5` 新增），它们只负责指针追踪与退回待机，不在本次改动范围内。
  - 删除 `_readStrategicOrders()`（不再调 `legionPanel.getArmyInfo()`）与 `_syncBannerSubpage` 中 `armyOrderSub` 分支。
  - 改为每次打开 `banner` 或 `armyOrders` 页时，用 `ArmyCommandCatalog` 的静态 4 项 + 当帧计算出的 `disabled` 列表调 `wheel.setDisabled([...])`。读 `playerArmyId`、起事 flag、`armyOrderSystem.getUnit(armyId)?.order` 均为 O(1) 查询。
  - 删除 `_applyStrategicOrder` 与 `item.kind === 'strategicOrder'` 分支，替换为上表 4 个 kind 的分支（内部统一走意图路由）。

**`WorldMapPanel` 新增公开方法与统一前置（只改 `WorldMapPanel.js` 一个文件）**：
1. 私有 `_prepareExternalOrder()`（三个外部下令人口 `beginTargetOrder` / `openArmyRing` / `beginMoveOrder` 共用）：
   - `if (!this.visible) this.open()`；
   - 统一清理残留 `_awaitTargetOrder = null`、`_crosshair = null`、`_pendingOrder = null`、`_ring.close()`、`_selection.clear()`（与 `close()` 的清场清单对齐，[WorldMapPanel.js:349-359](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L349-L359)），保证行军、攻击、攻城从 G 面板/大旗进来后，地图的显隐、抽屉、选态表现完全一致，不会出现“行军关 G 面板、攻击不关”的差异。
2. 私有 `_activateArmyMarker(marker)`（抽取现有军团点击分支 [:1281-1292](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L1281-L1292) 的判定逻辑）：
   - 多选/Shift 判断 → 否则 **`marker.siege` 存在时打开 `_openArmyOverlay(marker)` 围城界面** → 否则 `_selectMarker(marker)` 弹指令环。
   - 原指针点击分支与 `openArmyRing` 都调用 `_activateArmyMarker`：**玩家在围城状态下点「地图军令」会进入现成的围城/撤围/介入界面，而不是被一个裸指令环卡死胡同**。
3. `openArmyRing(unitId)`：
   - 先 `_prepareExternalOrder()`；`this._refreshArmies?.()` 后在 `_armies` 中找 `String(m.id) === String(unitId)` 的 marker；
   - 找到：抽 `_focusMarkerOnMap(marker)`（复用 `_cycleArmyMarker` 里的地图滚动居中代码，[:1346-1351](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L1346-L1351)）居中后调 `_activateArmyMarker(marker)`。
   - 找不到：保持大地图打开并居中玩家，返回 `{ ok:false, code:'armyMarkerNotFound' }`，调用方提示「未找到该军团在地图上的旗帜」，玩家可正常关地图返回场景，无锁死。
4. `beginMoveOrder({ unitId, label = '行军' } = {})`：
   - 先 `_prepareExternalOrder()`，找到 `unitId` 对应 marker 后：先聚焦 marker，再复用现有 `_beginMoveCrosshair(marker)`（[:1429](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L1429)，与地图环默认行军 `_defaultExpeditionOrder` 同一原语，屏幕十字准星与手柄/触屏提示由 `WorldMapRenderer` 现有逻辑绘制）；
   - 找不到 marker：返回 `{ ok:false, code:'armyMarkerNotFound' }` 并给明确提示，不进入半武装选点态。

### 6.3 G 军团面板（`LegionPanel`）军令区

- 按钮数据 `info.stances` 由 `ArmyProject.js:372` 从更新后的 `ARMY_STRATEGIC_COMMANDS` 投影（一级 3 项：出征[5 子项] / 运输 / 扎营）。`LegionPanel` 内部渲染和手柄焦点逻辑不改（已支持任意一级项数 + `children` 二级）。
- **跨入口取消未完成的场景选点（防双选目标态叠加）**：玩家在场景里已点了轮盘「移动」或「建造」进入放置态（`_placement` 未空），此时通过大旗「地图军令/扎营/运输」或 G 面板跳转打开大地图/营地选址——必须在跳转前先取消场景放置态，否则从大地图下完令回到场景，左键一点又会把刚才没放完的旧建造/旧移动放下去。
  - 统一做法：在 `SceneArmyCommandInputFlow`（M3 文件）新增 `_prepareSceneCommandExit()`（内部调用已有的 `_cancelPlacement()` [:227](file:///d:/yijian18-engine/src/core/scene/SceneArmyCommandInputFlow.js#L227)，幂等可重复调），大旗所有跳转/选址类动作执行前先调它；
  - G 面板 `_issueArmyCommand` 的 `move` / `marker` / `camp` 分支在跳转前同样调 `scene.armyCommandInput?._cancelPlacement?.()`（`scene.armyCommandInput` 已由 [SceneGameplaySystemAssembler.js:464](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L464) 挂载）。不反向去动 `WorldMapPanel` 或营地模块的文件，保持里程碑文件隔离。
- `S02ArmyCommandFlow._issueArmyCommand(armyId, key)` 分支调整：
  - `transport`：保持 `openTab('camps')`（点击前调上述 `_cancelPlacement?.()`）。
  - `camp`：保持 `enterCampSiteSelection({ source: 'command' })` 与 `s02RevoltConfirmed` 门控（点击前清 `_placement`）。
  - `move`：**删除** `_pendingCommand = { key, armyId }` 分支；改为先 `scene.armyCommandInput?._cancelPlacement?.()`，再调 `worldMapPanel.beginMoveOrder({ unitId: armyId, label })`（失败给提示，不进入半武装态）。
  - `attack / assault / siege / raid`：保持 `panel.open()` + `beginTargetOrder(...)`。
  - `ambush` / `defend`：不再出现在 G 面板按钮中；`_issueArmyCommand` 中这两个分支**是否保留**？
    - `defend` 分支保留（内部/旧调用兜底无副作用，成本 0）；
    - `ambush` 分支保留（供 `ambushHandler` 委托调用 `_issueAmbush`）；
    - 但在 `ArmyCommandCatalog` 注释里注明「`defend`/`ambush` 不进入 G 面板/大旗战略按钮投影，场景伏兵由战场轮盘触发」。

### 6.4 下线场景内 `_pendingCommand` 行军链路

核实引用（已全局 Grep）：`_pendingCommand`、`_handlePendingCommand`、`_orderArmyMove` 只服务于 `move` 的场景右键分支，无剧情调用；剧情用的是 `marchArmy`（保留）。

删除清单：
- `S02ArmyRescueFlow.js`：
  - 字段初始化 `this._pendingCommand = null;`（[:105](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L105)）
  - `AFTER_SCENE` 注册的 `'s02ArmyPendingCommand'` 钩子（[:636-640](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L636-L640)）
  - 委托方法 `_handlePendingCommand`、`_orderArmyMove`（若 `_orderArmyMove` 无其他引用一并删；保留 `_armyEntities` 等公共方法）
- `S02ArmyCommandFlow.js`：删除 `_handlePendingCommand` 与 `_orderArmyMove` 方法、`_issueArmyCommand` 中 `targeting === 'crosshair'` 分支。
- 附带收益：少一个每帧右键点击轮询钩子；根除「点了战略行军后，场景里右键点地被半路截走、又不执行玩家移动」的输入抢占。

---

## 7. 任务 / 触发器 / 教程事件契约（策划可读口径）

### 7.1 统一事件出口与防重入

- 领域层 `ArmyOrderSystem` 继续只调同步 `this._emit`。
- 装配层把 `onEvent` 包装为：`armyOrderConfig.onEvent?.(event, payload)` + 交给 `armyOrderFlow.enqueueDomainEvent(event, payload)`（纯数组 push）。
- `SceneArmyOrderFlow.update` 帧末消费该队列：
  1. 同步做本地表现层清理（`stopOrderProjection`）；
  2. 调 `scene.publishApplicationEvent?.(event, payload, { operationId: ... })` 发布到应用事件总线（供触发器与任务系统消费）。发布发生在战略 tick/输入栈之外的队列消费段，不会嵌套调用 `commandGateway.execute('unit.order')`。
- 战术命令由玩家输入边界在命令**执行成功后**发一次应用事件（直接调 `scene.publishApplicationEvent?.('army.tacticalCommandIssued', ...)`；因为是从 UI 点击/鼠标松开边界触发，不在网关命令内，无重入风险；若外层已在网关内则同样走队列）。

### 7.2 事件类型与任务开始/结束条件

在 `src/systems/TriggerCatalog.js` 的 `eventSchema` 注册表（约 :26-50）与 `example/sanguo_zhangjiao/project/triggerCatalog.json`（若编辑器从该 JSON 读取，保持同步）登记：

| 事件类型 | 载荷字段（schema） | 含义 / 开始条件 | 对应结束条件 |
|---|---|---|---|
| `unit.orderIssued` | `unitId:string`、`orderType:string`、`issuedDay:number` | 战略令成功写入 `state.order`（含新令覆盖旧令后的新令） | 同一 `unitId` 收到下列任一终态事件即结束 |
| `unit.orderCompleted` | `unitId:string`、`orderType:string`、`code:string?` | 战略令自然完成 | （本身即终态） |
| `unit.orderFailed` | `unitId:string`、`orderType:string`、`code:string` | 战略令执行失败终止 | （本身即终态） |
| `unit.orderCancelled` | `unitId:string`、`orderType:string`、`reason:string`（`cancel`/`replaced`） | 被主动取消或被新战略令/战术接管覆盖 | （本身即终态） |
| `army.tacticalCommandIssued` | `armyId:string`、`kind:string`（`stance`/`move`/`ambush`）、`stance:string?` | 玩家战术指令生效 | 指令即达/覆盖型：下发即生效；持续态被下一条战术指令或战略令下发自然取代（需要「姿态持续 N 秒」类任务时由任务系统按状态轮询或监听下一事件，不额外造计时器） |

说明：现有 `unit.orderIssued` 载荷里 `order` 是嵌套对象，而触发器 schema 适合扁平匹配——发布到 `publishApplicationEvent` 时统一整形出扁平字段 `unitId`、`orderType`（`order.type`）、`issuedDay`，原始对象放 `order` 一并带上。任务条件直接读 `orderType`，不用写嵌套路径。`unit.orderCompleted`/`orderFailed` 的 `_emit` 载荷里也补扁平 `orderType`（保留原 `order` 字段不破坏现有消费者）。

### 7.3 教程文案同步

- `example/sanguo_zhangjiao/project/tutorials.json:364` 主将大旗教程：将「『战略军令』『战场建造』下达军团命令与工事」更新为新口径，推荐文本：
  「…「军团调度」可打开地图军令、扎营、运输调度或取消当前军令；「战场建造」修建战场工事；「旗帜控制」只调整大旗自身跟随或停驻，不影响士兵。战斗中长按右键呼出的指挥轮盘负责移动、进攻、防守、伏兵与阵型。」
- 检查项目内其余出现「战略军令」字样的提示文案：`S02ArmyRescueFlow.js` 标题 `'军团军令'`、`S02ArmyCommandFlow.js` 提示 `'军团军令：${label}'`——统一改为 `'军团调度'`（或 G 面板场景标题保留 `'军团军令'`、大旗来源用 `'军团调度'`，避免同一句提示标题混淆；推荐来源标题统一用「军团军令」，菜单按钮文案叫「军团调度」，符合模块 15 术语）。

---

## 8. 里程碑拆分与逐文件落地清单

执行顺序严格 `M1 → M2 → M3`，一次只做一个里程碑；每个里程碑内文件互不跨批，方便用户单独 commit。**每个里程碑只做代码与测试文件修改，不自动 commit，不主动跑测试（用户明确要求测试时再跑）。**

### M1：统一目录投影字段与纯函数路由（不接 UI，行为零变化）

**改动文件（仅 4 个）**：
1. `src/systems/ArmyCommandCatalog.js`
   - 新增 `placements`、`orderStance` 字段到各条目（`ARMY_ORDER_TYPES` 顺序与键不变）。
   - `expedition` 的 UI 子项数组更新为 5 项（`move/attack/assault/siege/raid`），使 `ARMY_EXPEDITION_COMMANDS` 不再含 `ambush`；确认 `buildWorldMapRingTabs` / `buildWorldMapExpeditionTabs` / `ARMY_STRATEGIC_COMMANDS` 按 §4.2 过滤规则派生。
   - 新增导出 `BANNER_ARMY_COMMAND_ITEMS`、`BATTLE_AMBUSH_ITEM`、`TACTICAL_STANCE_KEYS`。
2. `src/systems/CommandIntentRouter.js`（新建）
   - 纯函数 `resolveCommandRoute(input)` + 内部只读 `Map` 表，无场景/实体依赖。
3. `src/systems/CommandIntentRouter.test.js`（新建）
   - 覆盖 §4.3 路由表全部正向分支与非法目标域拒绝分支。
4. `src/systems/ArmyCommandCatalog.test.js`
   - 更新 `expedition` 二级为 5 项（不含 `ambush`）与 `ARMY_STRATEGIC_COMMANDS` 一级项的新预期断言（这是本里程碑主动变更的预期，属本批改动需同步维护的断言）。

**M1 验收点**：`ARMY_ORDER_TYPES` 仍为原 9 键原顺序；`CommandIntentRouter` 单测独立通过；`ArmyProject` 尚未接新字段前（`ArmyProject` 当前直接用 `ARMY_STRATEGIC_COMMANDS`——注意！`ArmyProject` 已经引用 `ARMY_STRATEGIC_COMMANDS`，所以 M1 改 `ARMY_STRATEGIC_COMMANDS` 会让 G 面板按钮**立即变成** 3 项，而 M1 没改 `_issueArmyCommand`，此时 G 面板点 `move` 仍会走场景右键！）。

> **为避免中间里程碑出现半成品 UI，M1 保持旧导出投影不变，只新增带过滤参数的新投影函数**：新增 `getLegionPanelCommandProjection()` 与 `getWorldMapCommandProjection()`（内部按新规则过滤），保留 `ARMY_STRATEGIC_COMMANDS` / `ARMY_EXPEDITION_COMMANDS` / `buildWorldMapRingTabs` 原样给旧代码用。M3 再把消费方切到新函数，M3 同步删旧导出并改测试断言。这样 M1 完成后现有行为 100% 不变，真正做到独立可提交。

修订后 M1 文件范围：
- `src/systems/ArmyCommandCatalog.js`（加字段 + 新增导出与新投影函数，旧导出常量不动）
- `src/systems/CommandIntentRouter.js`（新建）
- `src/systems/CommandIntentRouter.test.js`（新建）
- `src/systems/ArmyCommandCatalog.test.js`（只**新增**用例测新投影函数，不改旧断言）

### M2：执行链互斥、清场、接管原语与战略终态事件（修根 bug，不改菜单）

**改动文件（均集中在本批，不碰 UI 轮盘文件）**：
1. `src/systems/ArmyOrderSystem.js`
   - `cancelOrder` 发 `unit.orderCancelled`。
   - `issueOrder` 覆盖旧令前发旧令 `unit.orderCancelled`（`reason:'replaced'`）。
   - `orderCompleted` / `orderFailed` 的 `_emit` 载荷补扁平 `orderType`。
2. `src/systems/ArmyCommandSystem.js`
   - `startMarch` 支持 `source`（默认 `'order'`）存入 `marchMission`。
   - 新增 `applyAmbush({ armyId, capacity, entities = null })`（纯姿态/驻点分配）。
   - 新增 `setPlayerOrderTakeoverHook(fn)` 与内部字段，`tryHandleMoveOrder` 在 `orderIntent` 前调用 hook。
3. `src/core/scene/SceneArmyOrderFlow.js`
   - `_applyOrderStances` 改为读目录 `orderStance` 查表。
   - 新增 `enqueueDomainEvent(event, payload)` 与 `update` 帧末事件队列消费（本地清场 + `publishApplicationEvent` 扁平载荷发布）。
   - 新增 `stopOrderProjection(armyId, { haltOnCancel = false, keepScenarioMarch = true } = {})`（含 `haltOnCancel` 时的原地 `hold`）。
   - 新增 `takeoverByPlayerCommand(armyId, reason)`（走 `unit.order.cancel` 网关 + 清非剧情 `marchMission`，网关缺失回退 `cancelOrder`）。
   - 在 200ms `syncDue` 分支加 `_marches`/`marchMission` 一致性兜底（仅非空时执行）。
   - 注意 `marchArmy`（剧情 `source:'scenario'`）不经 `SceneArmyOrderFlow`，其完成与取消仍按现有剧情逻辑，不受影响。
4. `src/core/scene/SceneGameplaySystemAssembler.js`（已适配并行解耦提交 `1e450c75` 的 `ctx.` 结构）
   - `ctx.armyOrderSystem = new ArmyOrderSystem` 构造参数 `onEvent`（[:1285](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1285)）改为包装函数：先调 `ctx.armyOrderConfig.onEvent?.(event, payload)`，再调 `scene.armyOrderFlow?.enqueueDomainEvent?.(event, payload)`。
   - 接管钩子注入放在 `if (ctx.armyOrderSystem)` 块尾、`scene.armyOrderSystem`/`scene.armyOrderFlow` 挂载（[:1419-1420](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1419-L1420)）之后：调 `scene.armyCommandFlow?.system?.setPlayerOrderTakeoverHook?.(() => { const armyId = ...玩家军团 id...; scene.armyOrderFlow?.takeoverByPlayerCommand?.(armyId, 'shortRightClick'); })`。钩子参数从触发右键的军团系统读取（`scene.armyCommandFlow.system`），不在闭包里写死 `ctx.armyOrderSystem`。
   - 注意：`unit.order` / `unit.order.cancel` 已拆在独立方法 `_registerArmyOrderCommands(armyOrderSystem)`（[:2114](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2114-L2133)），本里程碑**不动**它。若后续另批加非己方权限门控，该方法内只有参数 `armyOrderSystem` 与 `this.scene`，**没有 `ctx` 变量，不可写 `ctx.xxx`**。
5. `example/sanguo_zhangjiao/systems/S02ArmyCommandFlow.js`
   - **仅限**：`marchArmy` 内的**两处** `system.startMarch` 调用——主调用（[:336](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyCommandFlow.js#L336)）以及模板 `armyId` 无编组时回退到玩家军团 `legionId` 的回退调用（[:346](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyCommandFlow.js#L346)）——都补传 `source: 'scenario'`，漏掉回退分支会导致剧情兜底行军被战术接管误取消。`_issueAmbush` 内部循环替换为 `system.applyAmbush` 调用（行为与提示不变）。其余 `_issueArmyCommand` 改动留到 M3。
6. 测试文件（仅本批相关）：
   - `src/systems/ArmyOrderSystem.test.js`（补撤销/覆盖各发一次终态事件、operationId 重放不重发）
   - `src/core/scene/SceneArmyOrderFlow.test.js`（补撤销清 `marchMission` 与 `_marches`、`haltOnCancel` 落 `hold`、战术接管幂等）
   - 新增或补充 `applyAmbush` 的单测（如已有 `ArmyCommandSystem` 测试文件则放入对应文件，需先确认文件名）

**M2 验收点**：现有 UI 原样可用；大地图撤销军令或 `unit.order.cancel` 后，场景部队当帧停止原行军、不再被后续路点拽回；战略令无论完成、失败、取消、被覆盖都各发且只发一次终态事件并进入应用事件总线。

### M3：UI 入口归位、玩家战术接管接线、旧 pending 清理与事件目录/教程

**改动文件**：
1. `src/ui/ArmyCommandWheel.js`
   - `banner` 根页右侧 label 改「军团调度」；`PAGE_TITLES.armyOrders` 改「军团调度」，移除 `armyOrderSub` 页标题。
   - `_itemsForPage('armyOrders')` 返回固定 4 项（由外部 `setSources` 或内置常量 + `disabled` 集驱动；采用内置静态模板 `BANNER_ARMY_COMMAND_ITEMS` + `_disabled` 集合最省事）。
   - `_itemsForPage('formation')` 首位插入 `BATTLE_AMBUSH_ITEM`。
   - 清理 `armyOrderSub` 页 case、`_activeOrderParentKey/_activeOrderParentLabel`（检查构造/close/open/enterPage 中所有引用后删净）。
2. `src/core/scene/SceneArmyCommandInputFlow.js`
   - 新增统一执行方法 `_executeCommandIntent(input)`：调用 `resolveCommandRoute`，分发到 §4.3 对应执行边界。
   - `_applyStance` 与 `_commitPlacement` 的 `move` 分支：先调 `scene.armyOrderFlow?.takeoverByPlayerCommand?.(armyId, 'wheel')`，再执行原逻辑；并在成功下发后发布 `army.tacticalCommandIssued`。
   - `kind === 'ambush'`：战术接管 + `ambushHandler`（默认委托 `s02ArmyRescueCoordinator?._issueAmbush(armyId)`）+ 发 `army.tacticalCommandIssued`。
   - `banner` / `armyOrders` 打开与刷新：用固定 4 项 + 状态计算 `disabled`（无 `state.order` 或 `siege` 时禁「取消军令」；未起事时禁「扎营」），不再调 `_readStrategicOrders` / `getArmyInfo`。
   - 删除 `_applyStrategicOrder`、`item.kind === 'strategicOrder'` 分支；接入 `mapArmyRing` / `campSite` / `campTransport` / `cancelArmyOrder` 四个新 kind。
   - 「取消军令」主动取消执行后调 `stopOrderProjection(armyId, { haltOnCancel: true })` 并提示。
3. `src/ui/WorldMapPanel.js`
   - 新增私有 `_prepareExternalOrder()`（三个外部下令人口共用，清理 `_awaitTargetOrder`/`_crosshair` 等残留）、`_activateArmyMarker(marker)`（抽取现有军团点击分支含 `siege` 覆盖层分支）、`_focusMarkerOnMap(marker)`（复用地图居中逻辑）。
   - 新增 `openArmyRing(unitId)` 与 `beginMoveOrder({ unitId, label })`（复用 `_beginMoveCrosshair`）；`beginTargetOrder` 接入 `_prepareExternalOrder()`。
4. `src/systems/ArmyProject.js`
   - `stances` 投影改用 M1 新增的 `getLegionPanelCommandProjection()`（`LegionPanel` 本身文件不改）。
   - **同步修状态文本 `describeArmyRuntime`（[:191-202](file:///d:/yijian18-engine/src/systems/ArmyProject.js#L191-L202)）的反馈闭环缺口**：它目前只读 `marchMission`/`constructionJob`/`activeOrder`，完全不读战略层 `strategicState.order`（导致逻辑层在行军、场景 `marchMission` 已完时面板还显示「跟随将领」）；且 `activeOrder` 倒计时已被拍板取消（`countdown` 为 undefined），会恒显示 `"执行军令 0s"`。修改后状态文本优先级（纯查表 O(1)）：
     1. `strategicState?.siege` → `siege.mode === 'assault' ? '攻城中' : '围城中'`；
     2. `strategicState?.order` → `` `执行军令：${getArmyCommandDefinition(order.type)?.label || '军令'}` ``（让玩家明确看到战略令仍在生效）；
     3. `constructionJob` 进行中 → 保留原建造倒计时；
     4. 非剧情 `marchMission`（`source !== 'scenario'` 或未标 source 的旧路径）未完成 → `'行军中'`；
     5. `activeOrder && !done` → `'移动中'`（去掉恒为 0 的秒数）；
     6. 兜底 `labels[stance]`（跟随将领/原地防守/伏兵等）。
   - 这样战术接管取消战略令的当帧，`stateText` 立即从「执行军令：行军」变成新战术姿态，状态反馈与执行结果一致。
5. `example/sanguo_zhangjiao/systems/S02ArmyCommandFlow.js`
   - `_issueArmyCommand('move')` 改为 `worldMapPanel.beginMoveOrder({ unitId: armyId, label })`。
   - 删除 `targeting === 'crosshair'` 设 `_pendingCommand` 分支、`_handlePendingCommand`、`_orderArmyMove`。
6. `example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js`
   - 删除 `_pendingCommand` 字段、`'s02ArmyPendingCommand'` 的 `AFTER_SCENE` 注册、`_handlePendingCommand`/`_orderArmyMove` 委托。
   - 注入战场轮盘伏兵 handler（若走 coordinator 委托已通，则只需保留 `_issueAmbush` 委托，不额外加线）。
7. `src/systems/TriggerCatalog.js` 与 `example/sanguo_zhangjiao/project/triggerCatalog.json`
   - 登记 §7.2 的 5 个事件 schema（先核对 JSON 是否由代码生成或需手工同步，按项目现有机制处理）。
8. `example/sanguo_zhangjiao/project/tutorials.json`
   - 更新 :364 主将大旗教程文本。
9. 测试文件同步：
   - `src/ui/ArmyCommandWheel.test.js`、`src/core/scene/SceneArmyCommandInputFlow.test.js` 按新页结构更新/新增断言。
   - `src/systems/ArmyCommandCatalog.test.js` 把 M1 保留的旧投影常量替换为 M3 实际使用的新投影断言，并删除已废弃旧导出（确认无其他引用后）。

**特别记录（不夹带掩盖）**：
- 核查发现 `src/ui/ArmyCommandWheel.test.js:142` 存在旧断言「不再提供 banner 页：指定 page=banner 回退一级指挥轮盘」，而 `ArmyCommandWheel.js` 现已明确支持 `banner` 根页（前序加主将大旗轮盘时漏改的过时断言）。M3 本身就在重构 `banner` 页并同步维护该测试文件，归入 M3 本批断言同步更新为「支持 banner 根页（十字 4 向）」，不计作掩盖无关历史失败。

---

## 9. 已拍板细则（2026-12-28 用户确认，4 项全部选定 A）

### 拍板 1：「伏兵」移入战场轮盘二级页 —— 已定 A
- **最终取值**：移出战略「出征」二级与大地图指令环；放进场景战场轮盘「阵型 · 伏兵」二级页首项（8 项均分一圈）。理由：它的代码实现 100% 是场景本地按树藏兵（改 `command.stance='ambush'`），大地图上对它下战略令也是等它回到场景才藏兵，语义割裂；移回战场轮盘后即时生效、和右键战斗指挥在同一处。
- 选项 B：只从 G 面板/大旗移除，但大地图指令环保留 `ambush`（供远程给未在场军团下埋伏）。
- 推翻影响面：若改回，只涉及目录 `placements` 一行与轮盘二级页来源过滤，底层 `applyAmbush` 不返工。

### 拍板 2：「驻守（defend）」去留与落点姿态 —— 已定 A
- **最终取值**：G 面板与大旗不再出现「驻守」（它当前实际执行就是场景 `hold` 原地防守）；**大地图指令环保留「驻守」**（地图上无「原地防守」按钮，不重复），其 `orderStance` 定为 `'hold'`（与模块 15 文字「驻守（hold）」一致，统一当前代码里 `hold`/`garrison` 两处不一致）。
- 选项 B：大地图环也不保留 `defend`（玩家地图军令只剩出征）；`garrison` 仅留给 AI/内部。
- 推翻影响面：目录 `placements` 与 `orderStance` 字段各一行，无结构返工。

### 拍板 3：G 面板与大旗里的战略「行军」交互 —— 已定 A
- **最终取值**：G 面板「出征 → 行军」点击后自动打开大地图并进入玩家军团的移动十字选点（`beginMoveOrder`）；大旗不再单放「行军」，统一由「地图军令」入口打开大地图指令环。场景里的移动只认战场轮盘/右键短按。同时彻底删除 `_pendingCommand` 场景右键等点链路。
- 选项 B：G 面板保留「行军」在场景内右键选点（保留 `_pendingCommand` 机制，仅做右键输入冲突隔离），只把大旗里的重复项删掉。
- 推荐 A 的理由：彻底消除「同一个叫行军/移动的命令，有时场景点右键、有时地图选点」；且能删掉一个每帧轮询右键的帧钩子。
- 推翻影响面：选项 B 需保留 `_pendingCommand`/`_handlePendingCommand` 并额外处理与战场轮盘右键取消的输入优先级，改动反而更大。

### 拍板 4：大地图指令环的「扎营（camp）」 —— 已定 A
- **最终取值**：`camp` 设 `mapRing:false` 不在大地图环列出（领域 `unit.order camp` 能力保留给 AI/剧情）；玩家所有「扎营」入口（G 面板、大旗）统一走正式营地选址 `enterCampSiteSelection`（起事后开放、只能立一个正式营地）。消除同名 `camp` 在地图是临时施工虚拟点、在场景是正式永久营地选址的两义。
- 选项 B：大地图环保留 `camp`，UI 投影单独把地图环上的 label 显示为「临时营寨」（目录 `key` 仍为 `camp`，投影函数覆写 `label`），让玩家明确区分正式营地与临时扎营。
- 推翻影响面：仅 `mapRing` 布尔值或投影 label 覆写一行。

---

## 10. 回归验证清单（仅当用户明确要求测试/验证时执行）

本清单不触发自动测试。后续用户明确要求验证时，按里程碑运行：

1. **单元测试（vitest）**：
   - M1：`ArmyCommandCatalog.test.js`、`CommandIntentRouter.test.js`
   - M2：`ArmyOrderSystem.test.js`、`SceneArmyOrderFlow.test.js`、`ArmyCommandSystem` 相关测试
   - M3：补跑 `ArmyCommandWheel.test.js`、`SceneArmyCommandInputFlow.test.js`、`LegionPanel.test.js`、`WorldMapPanel.test.js`、`WorldMapCommandController.test.js`、M3 改过的目录测试
   - 全量回归前核对 `git status` 区分并行改动；历史存量失败（含已确认的 `ArmyCommandWheel.test.js:142` 若用户选择不改）只记录不改断言。
2. **S02 实机手测路径（只读验证优先，严禁自动化点击新游戏/写自动存档）**：
   - 起事前：大旗「军团调度 → 扎营」置灰；「取消军令」在无军令时置灰。
   - 起事后未建营：大旗「扎营」进入水源/尺寸选址并正常落成；已建营地再点给出幂等提示。
   - 大旗「地图军令」：打开大地图并直接弹出玩家军团旗指令环，下「行军」或「攻击」后部队正常按逻辑路网移动。
   - 大旗「运输调度」：G 面板自动打开并落在「营地」页。
   - 战略行军途中（部队正在移动且 `state.order` 存在）：在场景长按右键选「原地防守」或「移动」→ 当帧停止战略行军、取消 `state.order`、部队执行新战术指令且不再被拉回；收到一次 `unit.orderCancelled` 和一条 `army.tacticalCommandIssued`。
   - 战略行军途中右键短按地面（编组选择激活时）→ 同样触发接管，不被旧路点抢回。
  - 大地图指令环瘦身至 2 个一级页签（出征/驻守）后：扇区命中、鼠标/手柄 LB/RB 切换页签、「出征进二级不选子项直接松开 = 默认行军」均正常。
  - 场景已处于移动/建造放置态时打开大旗「地图军令」或 G 面板行军/攻击：原放置态被取消，回到场景左键不会误放旧目标。
  - 围城状态下点大旗「地图军令」：打开大地图并进入围城覆盖层（而非普通指令环）。
   - 场景「阵型 · 伏兵 → 伏兵」：有树时按容量藏兵并提示数量；切「跟随将领」后正常退出伏兵；在无树区域给出无草木提示。
   - 点大旗「取消军令」：部队原地 `hold`，不再继续朝旧行军点漂移；若网关返回失败则提示失败原因，不盲报「已取消」。

---

## 11. 前序存量问题单独记录（不混入本批 M1–M3 改动）

按规则「前序里程碑遗留问题单独记录回报，不混入当前里程碑」，复查发现以下独立问题，留待用户决定是否另立小批处理：

1. **大地图指令环缺少「非己方军团不可下令」的权威门控**：
   - `getArmyStates` 直接返回 `armyOrderSystem.listUnits()` 全量（[ScenePanelLayout.js:701](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js#L701)）；
   - `WorldMapPanel._refreshArmies` 把所有这些单位都转成 `kind:'army'` 标记（[:1149-1156](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L1149-L1156)），`kind` 为 `city`/`pass`/`banditLair` 的 unit 若注册在内也会被当作军团旗画出；
   - 点击军团旗走 `_selectMarker` 直接弹指令环（[:1297-1302](file:///d:/yijian18-engine/src/ui/WorldMapPanel.js#L1297-L1302)），无 `factionId` / `unit.kind` 判断；
   - `_issueWorldCommand`（[ScenePanelLayout.js:1019](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js#L1019)）直接以 `marker.id` 作为 `unitId` 发 `unit.order`；而 `ArmyOrderSystem.issueOrder` 领域层也不校验阵营/归属。
   - **风险**：如果 `armyStates` 里存在非玩家阵营的军团（如敌军军团、山贼军团），玩家在大地图上点它的旗就能给它下 `move`/`defend` 命令。
   - **建议修法（另立小批）**：权威拦截放在网关 `unit.order` 注册处——现位于独立方法 `_registerArmyOrderCommands`（[SceneGameplaySystemAssembler.js:2123](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2123-L2133)）——与 `issueOrder` 的调用守卫——校验目标 `state.kind === 'army'` 且 `state.factionId` 属于玩家可控阵营（或白名单 `commandableArmyIds`），非授权军团返回 `{ ok:false, code:'notCommandable' }`；UI 层 `_selectMarker` 只对可控军团弹指令环，非可控军团改弹只读情报浮层。
   - **与本批的关系**：本批的 `openArmyRing(unitId)` 传的是玩家自己的 `_playerArmyId()`，不触发该风险；M1–M3 不需要为此改动 `ScenePanelLayout` 或 `SceneGameplaySystemAssembler` 的门禁逻辑，避免跨批文件重叠。

---

## 12. 测试结果记录（2026-12-29 用户明确要求测试后执行）

1. **相关单测**：21 个相关测试文件全部通过。过程中修掉 3 处失败：
   - 2 处本批测试断言/局部变量笔误（`ArmyCommandCatalog.test.js` 的 `defend.stance` 期望值改 `null`/`orderStance:'hold'`；`ArmyOrderSystem.test.js` 新用例补局部 `makeSystem()`/`registerArmy`）；
   - 1 处前序提交 `a0b60be5` 引入的真实回归：根页/普通二级页中心松开取消时 `result.item` 为 `null`，`_executeWheelItem(null)` 原样返回导致轮盘残留不关闭。已在 `_executeWheelItem` 加守卫：无 item 且非 `banner`/`gate` 停驻页时关闭轮盘（`banner`/`gate` 中心松开的停驻待机规则保持不变），鼠标/手柄/键盘/触屏四个来源一并修复。
2. **全量 vitest（含最终修复代码）**：284 个文件 278 通过、6 失败；3342 条用例 3331 通过、11 失败。所有命令相关测试文件全部通过。
3. **基线对照（证明 11+1 条均为历史存量失败、非本批引入）**：在临时目录建 HEAD `1e450c75`（不含本批改动）的 worktree（共享 `node_modules` 联接），单跑上述 6 个失败 vitest 文件 + `node --test test/s02ArmyPossession.test.js`：
   - 基线 HEAD 结果：vitest 同样 6 文件 11 条失败（49 通过）；node 测试同样 1 条失败（`s02ArmyPossession.test.js:299` 的 `_postureWakeOnMove` 期望 true，而旧提交 `6c1778db` 中 `S02GeneralRosterFlow._standEntityUp` 已将其置 false）。
   - 当前工作区对 6 个文件隔离单跑：同样 11 条失败（无并发偶发差异）。按规则不改历史断言、不掩盖。
   - 6 个存量失败文件清单：`test/questRuntimeCompilation.test.js`（2）、`src/ui/FormationHud.test.js`（3）、`test/sanguoSceneLifecycleCoordinator.modalInput.test.js`（3）、`editor/QuestSceneConditionSync.test.js`（1）、`test/gameEditorDataDrivenArchitecturePreservation.property.test.js`（1）、`src/systems/items/ItemRuntimeFactory.test.js`（1）。
   - 临时 worktree 与联接已清理，`git worktree list` 已恢复仅主工作区。

### 存量断言/快照清理结果（2026-12-29 用户确认按方案 1 仅改测试）

用户确认追溯根因后，已按当前已拍板行为更新 11 条纯过期断言与快照（**只改测试与黄金 JSON，未改运行代码**）：
- `src/ui/FormationHud.test.js`（3 条）：`hideOwnBar` 对齐将领自身血条常显口径（`false`，`teamLabel` 编制后缀保留）。
- `src/systems/items/ItemRuntimeFactory.test.js`（1 条）：改为断言静态 `spriteSheet/imageId` 已清空、`itemData`（`id/imageId/assetId`）正确投影（供 `_renderLootFallback` 斜放使用）。
- `test/s02ArmyPossession.test.js`（node，1 条）：断言解除附身后 force 播 `idle` 且 `_postureWakeOnMove === false`（`_standEntityUp` 统一收尾），实测 22/22 通过。
- `test/questRuntimeCompilation.test.js`（2 条，连带同测试体内被首断言遮蔽的旧招兵断言）：`rescueGraph` objectives 含 `bannerRecruit` 并断言其 `condition`（`story.s02RecruitDone` flag）与 `next`（`accusationReady`）；`summonsGraph` objectives 移除旧 `recruit`；事件触发器清单移除已删的 `recruitYellowIntro/recruitGuardIntro` 并补验手写 `trg_s02_banner_recruit` 存在；触发器总数 86 → 83（注释同步记录变更来源）。实测 22/22 通过。
- `test/fixtures/gameEditorDataDrivenArchitecturePreservation.golden.json`（Property 2 快照，1 条）：S02 触发器列表移除已删的 4 个旧触发器 ID，实测属性测试通过。
- `test/sanguoSceneLifecycleCoordinator.modalInput.test.js`（3 条）：`handleModalInput` 返回值断言改为 `{ handled: true|false, allowMovement: true }`，实测 3/3 通过。

最后 1 条 `editor/QuestSceneConditionSync.test.js` 也已按用户拍板的「方案 1（推荐）」处理清零：
- 根因：原门控同步引用域 `stepRefs` 读取复数 `mapTargets` 与 `gates`，而 `findSkinningKnife`（剥皮刀已改为首狼 lootTable 掉落）把首狼怪点 `S01-first-wolf` 写在复数 `mapTargets` 里，被误判需把 `spawnWhen` 改成 `firstWolfKilled`。
- 修法（只改 `example/sanguo_zhangjiao/project/quests.json` 数据，不动代码）：把 `findSkinningKnife` 的复数 `mapTargets: [...]` 改为单数对象 `mapTarget: { sceneId: 'S01', targetId: 'S01-first-wolf' }`。单数 `mapTarget` 是 `QuestRuntime`、`TaskGraphSystem`、`SceneHudUpdater`（小地图任务点与粒子信标）、`CandidateRuleValidator` 与引导审计都原生支持的一等引用字段，但不在门控同步 `stepRefs` 内，因此**保留小地图导航指引，同时不再触发出生门控计算**。
- 实测：`editor/QuestSceneConditionSync.test.js` + `test/questRuntimeCompilation.test.js` + `test/taskGraphWoodProgress.test.js` 三个文件 43/43 全部通过。至此原 12 条存量失败已全部处理完毕（11 条更新测试断言/快照 + 1 条修正配置引用字段）。
