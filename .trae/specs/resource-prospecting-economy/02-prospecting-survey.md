# M2 · 初勘与远勘（接入统一命令路由与任务系统）

> 所属总纲：[spec.md](spec.md) · 前置依赖：[01-resource-contract.md](01-resource-contract.md)（`VeinLedgerService`、`resourceDeposits`、`storyState.prospected`）。
> 覆盖里程碑：**M2（初勘与远勘）**。本里程碑只负责“发现与情报显形”，不改手采/民夫账本结算（M3），不改城池产出（M4）。

---

## 0. M2 落地实施记录（2026-12-30，本轮未运行任何测试）

### 0.1 纯逻辑层 `src/systems/ProspectSurveyService.js`（新建）
- 实现 `getSiteSurveyPreview`（`nearbyDeposits` 每项严格为规格 7 键 `{ depositId, kind, resourceType, tier, distance, guardCount, sectorFromCamp }`，另附独立 `groundMarkers` 供地面画点不改行结构；`distantHints` 为去 `hintSector` 后最多 2 条 `hintText` 字符串数组，iron 优先于 flora；`summaryText` 用 `\n` 分隔主摘要与 `远方线索：…`，主摘要确定性包含「近圈（1000px）有铁矿脉 N 处（含富矿 M 处）」或「近圈未见铁矿脉」、林地木草句与产业据点名称前 2 个，另附 `hasIronNearby` / `richIronCount` / `ironCount` 布尔与计数字段供面板配色）。
- `commitCampInitialProspect(campId, ...)` 统一供新落营（`CampLifecycleBlueprintFlow.handleCampCompleted` 在 L1 `registerFieldCamp` 后触发）与旧营手动「勘察周边」调用；`operationId = 'prospect:initial:' + campId`，并先查 `storyState.campInitialProspect[campId]`（已存在直接返回 `idempotent: true` 不重复揭示不重复弹摘要，成功后写 `{ day, count, hasIronNearby }`），**不触发** `surveyCompleted` 事件与教程完成信号。
- `startSurvey` 全量开始条件（目标有限坐标 → `sceneId` 解析 → `personal/unitId` 执行者判定与同执行者不顶单 `unitAlreadySurveying` → `isExecutorValid` / `isExecutorInCombat` → 圈内实算 `unprospected` 非空防重 `areaAlreadySurveyed`（`hint: '该区域已探明，无新矿脉'`）→ 扣粮 `consumeSurveyFood` 失败则不写黑板不增序号 → `surveySeq + 1` 生成 `sv-<seq>` 并同事务写 `storyState.surveyOrders` → 发 `resource.surveyStarted` + `notify('surveyStarted')` → 调用注入 `moveExecutorTo`）。
- `update(dt)` 热路径只遍历 `activeSurveys` 内存 Map 数字字段：marching 进圈转 `surveying`（仅非 `personal` 队伍加驻留保护写一次黑板，`holdExecutor`；主角不强加移动锁）→ `surveying` 内圈累计、宽限带（`radius × interruptRadiusFactor`）冻结、超宽限带 `abortSurvey('leftArea')`、满 `surveySeconds` 调 `completeSurvey`。`storyState.surveyOrders` 只在创建、转阶段、完成、中断与存档前 `flushProgressToBlackboard()`（单次批量提交 `progressSec`）写入。
- `completeSurvey` 先重收集圈内矿、调 `revealAndRefresh`（`survey:done:<surveyId>`）→ 写 `surveyAreas['<sceneId>:<gridX>:<gridY>']` 并删 `surveyOrders` 提交黑板 → 释放驻留锁原地驻守 → 才调 `publishApplicationEvent('resource.surveyCompleted', payload, { operationId: 'application:resource.surveyCompleted:<surveyId>', sceneId })`（try/catch + Promise `.catch` 容错不回滚事实）与 `notifyTutorial('surveyCompleted', payload)`；`ironCount` 仅计新揭示的 `mode:'direct' && resourceType==='iron'`，`siteCount` 计 `mode:'city'`，`otherCount` 为差额，`resultTag` 四分支（`ironFound`/`siteIntel`/`floraFound`/`alreadyExplored`）与四种屏显提示文案均按 §6.4 实现。
- `abortSurvey` 覆盖 `leftArea / orderReplaced / unitLost / combatOrStoryLock` 四种 reason，清黑板 `surveyOrders` 与内存单、解除驻留锁、发 `resource.surveyFailed`（operationId `application:resource.surveyFailed:<surveyId>`）、粮不退；`handleExternalOrderForUnit` 供外部改令调用。
- `getResourceMapMarkers()` 只返回 `isProspected === true` 的目录项（含 `direct` 与 `city`），每项含 `{ id, x: worldX, y: worldY, mode, tier, resourceType, label, depleted, ownerFactionId, ... }`（富铁金框标签「富铁矿脉」、贫铁「铁矿脉」，采空追加「（已枯竭）」且 `depleted: true`，`city` 显示产业 `name`），基于 `story.prospected / veins / resourceSites` **引用比较的 O(1) 脏检查缓存**复用同一冻结数组引用。

### 0.2 目录、路由、接线 Flow 与存档
- `ArmyCommandCatalog.js`：新增 `ARMY_UTILITY_COMMANDS`（首条 `survey`：`label: '勘探'`、`group: 'utility'`、`targeting: 'crosshair'`、`open: true`、`mapRing: false`、`legionPanel: false`），`COMMAND_BY_KEY` 改为合并三表；`ARMY_ORDER_TYPES`、`buildArmyOrderDefinitions`、`ARMY_STRATEGIC_GROUPS`、`ARMY_STRATEGIC_COMMANDS`、`listMapRingStrategicCommands` 原样未动。
  - 提示文本两处规格措辞（§5.1「…矿脉与产业情报」vs §9「…矿脉与资源产地」）统一取 §5.1 显式代码块值，所有 UI 一律调 `resolveArmyCommandHint('survey')` 单一来源，不存在两处硬编码。
- `CommandIntentRouter.js`：`switch` 新增 `case 'army.survey'` 按 §5.2 返回 `okRoute('surveyOrder', { targetDomain, x, y, unitId, ...(personal ? { personal: true } : {}) }, 'order:survey')`（不传 `personal` 时 payload 严格三/四键与规格字面一致）；并在下方 `order.<key>` 战略令分支把 `group === 'utility'` 一并拒绝为 `unknownOrder`，确保 `order.survey` 也绝不落入 `strategicOrder` / `unit.order` 九键。
- `example/sanguo_zhangjiao/systems/ResourceSurveyFlow.js`（新建）：
  - 坐标适配：`startSurveyFromRoute` 把 `targetDomain === 'scenePoint'` 的局部 `(x,y)` 加 `offset(currentSceneId)` 转世界坐标并带 `sceneId`，`mapPoint` 原样世界坐标传入；`dispatchSurveyIntent` 走 `resolveCommandRoute({ intent: 'army.survey' })`。
  - 执行者位置适配统一读世界坐标（主角 `transform.position`、军团 `armyOrderSystem.getUnit(unitId).position`）；`resolveSceneIdAtWorld` 用 `worldIndex.getRegion(0)` 的 `chunkWidth/chunkHeight` 反查格位 `getCell`（校验 `isLoadable`）。`_moveExecutorTo` 对军团走 `armyOrderSystem.issueOrder({ order: 'move', ... })`（失败时经 `commandGateway.execute({ intentType: 'unit.order' })` 与大地图十字选点同路兜底），对主角经 `movementSystem` 指针意图 + `pathfindingSystem.findPath` 尽力设移动路径（不锁输入）；`_holdExecutor` 用九键内 `defend`（`requiresTarget: false, persistent: true`）驻留，`_releaseExecutorHold` 不改令保持原地待命。
  - 扣粮：军团扣 `foodLedger.consume({ campId: null, armyId: unitId, entries: { food: foodCost }, operationId })`（`campId: null` 保证**绝不远程扣营仓**）；`personal` 优先军团随身粮，不足时回退 `inventoryTransactions.commit({ type: 'remove', itemId: 'resource.food' })` 扣背包粮食，均不足返回 `insufficientFood`。
  - 场景地面选点：`enterSceneSurveyPickMode` 经 `sceneRuntime.onFramePhase(FramePhase.AFTER_SCENE, ...)` 处理左键选地面（跳过所有可见 UI 面板矩形、消费 `mouse.clicked` 防穿透）/ 右键取消，提示来自 `resolveArmyCommandHint('survey')`。
  - 事件与教程：`_publishEvent` 调 `scene.publishApplicationEvent`；`_notifyTutorial` 优先调 `scene.context.services.tutorialFlow.notify`（实查 `DataDrivenPrologueScene.js:178` 即 `this._tutorialFlow` 同一对象，与 `gatheringCompleted` 通知同一通道）。
  - 装配与生命周期：`DataDrivenPrologueScene._getResourceSurveyFlow()` 懒单例并挂 `scene.resourceSurveyFlow` / `context.services.resourceSurvey`；`DataDrivenPrologueScene.update` 在 `project.resourceDeposits` 就绪后每帧驱动 `update(deltaTime)`；`BaseGameSceneSetup.captureSaveState` 首行调 `this.resourceSurveyFlow?.flushProgressToBlackboard?.()`，`restoreSaveState` 落盘成功后调 `this.resourceSurveyFlow?.service?.restoreFromBlackboard?.()`（均纯 `this` 可选链，不影响 `scenarioRegionDraftCapture.test.js` 源码提取测试）。
  - 跨场景改令联动：`ScenePanelLayout._issueWorldCommand` 对非 `survey` 的军团战略令先调 `resourceSurveyFlow.service.handleExternalOrderForUnit(unitId)`（立即 `orderReplaced` 中断）；`SceneArmyCommandInputFlow._executeCommandIntent` 新增 `case 'surveyOrder'` 转 `ResourceSurveyFlow.startSurveyFromRoute`。
- **触发器与任务目录**：`project/triggerCatalog.json` `events` 按既有 `gathering.completed` 格式（`identityFields` / `label` / `paramsSchema` / `value`）登记 `resource.surveyStarted`、`resource.surveyCompleted`（`resultTag` 列 `enum` 四值与中文说明）、`resource.surveyFailed`（`reason` 列四值），不修改 `ObjectiveTypeRegistry.js`。按 §7 推荐零不确定性路线，项目任务目标使用内置 `objectiveType: 'custom.event'` + 显式 `eventMatcher`（工程原本无 `questCatalog` 配置项，故不新增可选 `survey.completed` 项）。`commands.json` 未改（命令经 `SanguoDomainCommandFacade` 的 `scenario.command` 的 `resource.survey.start` / `resource.survey.cancel` 与 `SceneGameplaySystemAssembler` 同名 `intentType` 双通道注册，触发器与 gateway 均可达）。

### 0.3 UI 落点与文案常量
- 文案常量统一在 `ProspectSurveyService.js` 导出：`INITIAL_PROSPECT_BUTTON_TEXT = '勘察周边'`、`INITIAL_PROSPECT_DONE_TEXT = '已完成初勘'`、`CANCEL_SURVEY_BUTTON_TEXT = '取消勘探'`、`CANCEL_SURVEY_NOTE = '中途撤回不退粮草'`（面板引用同一常量）。
- `CampSitePanel`：注入可选 `getSiteSurveyPreview`（`S02ArmyRescueFlow` 已注入），在 `params` 步骤按「位移 >32px 或间隔 ≥150ms」节流写 `this._siteSurveyCache`，`render` 只读缓存画 2 行初勘块（无铁琥珀 `#e6b85c`、有富矿 `#8fd6a1`、普通正文浅灰 `VALUE_COLOR`）；离开 `params`、快照为空、`open()` 或 `close()` 清空缓存；未注入 provider 时面板高度与旧版完全一致。
- 地面预览方位点：`CampSitePlacementFlow.getCampSiteSnapshot` 附加 `surveyPoint`（含局部与世界坐标），`renderWorldOverlay` 在 `_drawCampSiteGhost` 后调用本类 `_drawCampSiteProspectHints`，在预览圈圆周按矿点方位画恒定屏幕半径色点与单字标（铁/富/产/木），复用节流缓存不新建 overlay 层。
- `LegionPanel`「营地」页（key `'camps'`）：在既有「城池采购」区后新增「区域远勘」子区块（`_renderCampSurveySection`：「勘察周边」未完成时显示按钮、完成后替换为静态文本「已完成初勘」；「派遣：当前队伍 / 主角亲往」切换按钮 + 「勘探」按钮进入场景地面选点；进行中勘探单列与「取消勘探」按钮及「中途撤回不退粮草」注）。所有按钮推入 `_campButtons` 自动接入既有鼠标点击与手柄 `_focusables`，一级页签与「军团」页按钮索引完全未动；`_measure` 仅在 `camps.survey` 存在时追加高度（旧测试快照无该字段公式逐像素不变）。`S02ArmyRescueFlow.executeCampManagementAction` 已支持 `initialProspect / toggleSurveyDispatchMode / startSurvey / cancelSurvey / viewProspectedSites` 动作。
- `WorldMapPanel` 与 `WorldMapCommandController` / `WorldMapRenderer`：
  - `buildWorldMapRingTabs` 在 `orders.items` 末尾单独拼接 `{ key: 'survey', label: getArmyCommandLabel('survey'), disabled: !isArmyCommandOpen('survey') }`（`listMapRingStrategicCommands` 原函数输出未动）；`resolveRingHitAction` 对 `orders` 页 `survey` 在选中军团时返回 `{ type: 'crosshairOrder', key: 'survey' }`。
  - `WorldMapPanel` 复用十字选点（`_crosshair.orderKey`），确认载荷 `{ marker, tab: 'orders', key: 'survey', intent: 'army.survey', target: { domain: 'mapPoint', x, y } }` 经 `_issueWorldCommand` → `resolveCommandRoute('army.survey')` → `surveyOrder` → `ResourceSurveyFlow`；未选军团给地图浮条引导；`_moveOrderErrorText` 优先显示 `failure.hint` 保证勘探拒绝文案准确。
  - 已探明矿标记 `_renderResourceMapMarkers` 在 `_renderMap` 内战略迷雾/道路之后、军团实时旗标之前绘制（颜色与菱形/圆徽/产业方框/采空半透明斜线按 §8.2）；`_resourceMarkerAt` 低优先级命中（排在城池/军团/NPC 之后，屏幕半径 14px ≥12）点击弹轻量 tooltip（名称、direct 实时余量或 city 基础日产说明、守军提示、场景与已探明状态，无新增指令按钮）。

### 0.4 本轮同步修改的旧断言清单（仅此 1 处）

| 文件 | 旧断言 | 新断言 | 修改理由 |
|---|---|---|---|
| `src/ui/WorldMapCommandController.test.js:33` | `expect(tabs[0].items.map(item => item.key)).toEqual(['expedition', 'defend'])` | `.toEqual(['expedition', 'defend', 'survey'])` | §5.3.1 要求大地图指令环「军令」页在战略军令之外追加 utility「勘探」；实查发现旧断言直接精确锁定了 `buildWorldMapRingTabs()` 的 `items` 数组（仅不改 `listMapRingStrategicCommands` 仍会触发该断言），属规格要求的预期行为变更。`listMapRingStrategicCommands` 自身的旧断言（`ArmyCommandCatalog.test.js:105`）保持不变仍通过。 |

### 0.5 粮草「斗」口径审查结果
- `surveyFoodCost: 5` 保持定稿值 **5 斗**（= 50 人日步兵口粮，相当于一支 10 人勘探小队约 5 天的口粮预算，对一次需要行军+驻扎的远勘任务合理，不存在按旧尺度（1 人日 1 粮）直接搬用导致的量级失真；且随 `resourceDeposits.json` 可调）。扣的是随身粮/主角随身粮，不动营仓。

### 0.5.1 实跑测试后修复记录（2026-12-30，用户授权运行单测）
- **生产代码真实 bug 修复**：`ProspectSurveyService.getSiteSurveyPreview`（及 `commitCampInitialProspect`）原先 `let wx = Number(worldX)`，当缺省参数 `worldX = null` 时 `Number(null) === 0`（有限数值），被 `Number.isFinite(wx)` 误判为「已传世界坐标」而跳过局部→世界 offset 换算，导致以 `localX/localY` 查询初勘时实际跑去世界原点 `(0,0)` 取圆（近圈为空、无铁摘要缺产业名）。已改为 `hasWorldInput = worldX != null && worldY != null && Number.isFinite(Number(worldX)) && Number.isFinite(Number(worldY))` 严格判非空后再转数值。
- 其余 6 处原始测试失败均为测试夹具/mock 与真实接口契约不符，已修测试不改业务行为：① `VeinLedgerService.test.js` 的 `entityStore.removeMany` 替身改用 Set 兼容（真 `_destroyValues` 传 `Set`，旧替身调数组 `.includes` 抛错触发 `tombstonePlacement` 内部回滚墓碑）；② `ProspectSurveyM2.test.js` test 7 自定义 `publishApplicationEvent` 补上写入测试收集数组 `events`，且 `TutorialSystem` 改为先把教程定义传进 `TutorialDefinitionRepository` 构造参数再用 `currentTutorial = 'tut.survey.iron'` id 激活（引擎 `currentTutorial` getter 从 repository 读取，直接赋对象仅写 id 会导致仓库查不到定义）；③ `test/resourceProspectingClosure.test.js` 远勘目标圈改到包含未揭示矿点 `(200,100)`（原目标 `(1000,1000)` 离矿 1204px 超出 900 半径触发合理拒绝），`LegionPanel` 测试 mock `getCampInfo` 补齐真实宿主提供的 `survey` 快照字段。

### 0.6 M2 新增测试清单
- `src/systems/ProspectSurveyM2.test.js`：覆盖 §10.2 全部 9 项（九键不变与目录查表、`army.survey` 路由与 `order.survey` 拒绝、初勘预览与无铁提示与落营幂等、offset 世界坐标一致性、开始校验与防双扣、推进/宽限冻结/`leftArea`/`orderReplaced`、完成原子性 facts-before-publish 与四种 `resultTag` 及真 `TutorialSystem` `signalRules` 条件消费、flush 存读恢复续推不重复扣粮、地图标记过滤与脏缓存引用复用）+ `ResourceSurveyFlow` 坐标适配 + `CampSitePanel` 节流/清缓存。全部改动文件已通过 `node --check` 与 JSON 解析静态核对。

---

## 1. 分层与职责

| 层 | 落点文件（定稿） | 职责 |
|---|---|---|
| 纯逻辑状态机与查询 | `src/systems/ProspectSurveyService.js`（新建） | 初勘范围查询与地质线索汇总、远勘开始/推进/完成/中断规则、区域完成度与防重复扣费判定、摘要文案生成、写 `storyState.surveyOrders` 低频持久字段。纯 JS、无 DOM/Canvas，可直接单测 |
| 领域 Flow 接线 | `example/sanguo_zhangjiao/systems/ResourceSurveyFlow.js`（新建） | 绑定 `VeinLedgerService`、复用行军/移动接口、场景 placement 立即刷新回调、`triggerSystem.fire` 事件发布、`CampSitePanel` / `CampBuildPanel` / `LegionPanel` / `WorldMapPanel` 数据桥与屏显提示 |
| 账本与揭示持久门 | 复用 M1 `VeinLedgerService` | `revealDeposits`、`revealAndRefresh`（写黑板 + 刷新生成节点 + `alignEntityNode`） |

---

## 2. 坐标系统一铁律（防 world/local 混算）

实查项目坐标现状：
- 场景 JSON placement 的 `x, y` 是**场景局部坐标**（例如 `S05-iron-ore` 在 S05 内为 `x:317, y:291`；S01 `world = local + (7680, 3600)`）。
- 大地图 `WorldMapPanel.worldToMap(wx, wy)` 与相机中心使用**世界全局坐标**（见 `camera-zoom-arpg-slg/spec.md` §2.1 / §4）。
- 世界偏移查询现成接口：`scene._worldLoadResult?.worldIndex?.getOffset?.(sceneId)` 返回 `{ x, y }`（参照 [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L224-L229) `resolveCampCenterFallback` 用法）。

**强制契约：**
1. `resourceDeposits.deposits[]` 中的 `x, y` **存场景局部坐标**，必须与对应 `direct` placement 的 `x, y` 完全一致（M1 静态校验器强校验 `deposit.x === placement.x && deposit.y === placement.y`，`city` 情报点无 placement，其 `x,y` 也填所属场景局部坐标，与矿场守卫/建筑锚点对齐）。
2. `VeinLedgerService` 在构造/目录加载时一次性为每个 `deposit` 计算并缓存只读 **`worldX = x + offset(sceneId).x`**、**`worldY = y + offset(sceneId).y`**（若 `offset` 暂不可得则回退 `{x:0,y:0}` 并在 offset 就绪的流式初始化后重建一次缓存）。所有距离计算、初勘圈、远勘圈、地图标记**统一使用 `worldX / worldY`**，运行期零重复换算、零坐标系混用。
3. 主场景（ARPG/自由镜头）传入的 `scenePoint` 局部坐标 `(x, y)` 在入口适配层先转为世界全局坐标（`+ getOffset(currentSceneId)`），再调用 `ProspectSurveyService`；`WorldMapPanel` 传来的 `mapPoint` 本身已是世界全局坐标，直接传入。

---

## 3. 统一揭示结算入口

所有揭示（初勘、远勘、任务奖励直揭）最终都走同一个函数，确保“写事实、显实体、对齐账本”三件事原子顺序一致：

`revealAndRefresh(depositIds, { operationId, source }) -> { ok, code?, newlyRevealedIds, newlyRevealedDeposits }`
1. 过滤去重有效 `depositIds`；若为空返回 `{ ok:true, newlyRevealedIds: [], newlyRevealedDeposits: [] }`（幂等空操作）。
2. 调 `veinLedger.revealDeposits(depositIds, { operationId })`：
   - 写 `storyState.prospected`（按 `factPath` 分段）与 `direct` 矿的 `storyState.veins` 初始条目；
   - 登记持久幂等键；失败直接返回失败，不刷新场景、不发事件。
3. 对 `newlyRevealedIds` 中属于**当前加载场景**且 `mode === 'direct'` 的条目：调用项目既有 placement spawn 条件重评/同步入口（与 S01 枯木在 `axeFound` 写黑板后使用的同一个刷新方法；M1 接线时已实查确定方法名并封装在适配器 `refreshPlacementsByIds(placementIds)` 中）立即生成矿实体。
4. 对刚生成的实体执行 `veinLedger.alignEntityNode(entity, placementId)`（防历史账本余量被初始满储量覆盖）。
5. `mode: 'city'` 的产业情报点不生成实体，仅因 `storyState.prospected` 已为 true 而在地图标记层立即可见。
6. 本函数**不直接发剧情事件**（只返回 `newlyRevealedDeposits`），由初勘或远勘各自决定发什么事件、弹什么提示，避免剧情奖励揭示时也触发“远勘完成”任务。

---

## 4. 初勘（选址预览 + 落营揭示 + 旧营手动补勘）

### 4.1 初勘查询 `getSiteSurveyPreview({ sceneId, localX, localY })`

输入场景与局部坐标，内部转 `(worldX, worldY)` 后从 `VeinLedgerService` 场景分桶数组过滤（纯计算，不实例化实体）：

- **近圈揭示预览 `nearbyDeposits`**：圆心 `(worldX, worldY)`、半径 `initialRadius`（默认 **1000px**）内的全部 `deposits`（含 `direct` 与 `city`，含已揭示与未揭示——预览要告诉玩家“落营后你将知道这些”）。每项给出 `{ depositId, kind, resourceType, tier, distance, guardCount, sectorFromCamp }`（`guardCount` 取 `deposit.guardUnitIds.length`）。
- **远方地质线索 `distantHints`**：距离在 `(initialRadius, leashHintRadius]`（1000~2200px）内的 `deposits` 中，优先挑战略矿（`iron` 优先于 `flora`），按 `hintSector` 去重后最多取 **2 条** `hintText`。**只给方向与定性文本，不给精确坐标、不显形、不透露精确储量。**
- **汇总文案 `summaryText` 生成规则（确定性模板，无随机）**：
  - 近圈有铁类 `direct` 矿：`近圈（1000px）有铁矿脉 N 处（含富矿 M 处）`；
  - 近圈有木/草等 `flora`：列出种类，如 `附近有林地与野菜可采`；
  - 近圈有 `city` 产业情报点：`近处可见官营/地方矿场或农庄据点`（带名称列表前 2 个）；
  - 近圈没有任何铁类矿时**必须显式包含**：`近圈未见铁矿脉`（这是核心信息，不能省略或写模糊好话）；
  - 末尾拼接 `distantHints`（有则显示 `远方线索：…`，无则不显示该行）。

### 4.2 接入 `CampSitePanel`（选址阶段实时预览）

- 实查 [CampSitePanel.js](file:///d:/yijian18-engine/src/ui/CampSitePanel.js) 步骤状态：`params`（样式与大小，左键点地面落营）与 `gate`（选择营门位置）。
- 在 `params` 步骤底部面板区域绘制「营地初勘」信息块（2~3 行折行文本，使用面板既有 `ctx.fillText` 样式体系与颜色规范，正文字色浅灰、**无铁矿时该行用醒目的琥珀色 `#e6b85c`**，有富矿用 `#8fd6a1`），并在地面选址预览圈上对已探明/预览近圈的矿点方位画轻量指示点（挂接现有选址地面预览绘制函数，不新建屏幕层 overlay 系统）。
- **节流与缓存**：
  - 光标世界坐标与上次计算点距离 > 32px **或** 距上次计算时间 ≥ 150ms 时重算一次 `getSiteSurveyPreview` 并存入 `this._siteSurveyCache`。
  - 每帧 `render` 只读 `this._siteSurveyCache` 画字符串，不做任何目录遍历、不创建渐变对象。
  - 离开 `params` 步骤或面板关闭时清缓存引用。

### 4.3 落营提交与旧档手动补勘

- **新扎营落营完成时**（挂在现有落营成功事务的完成点，即产生 `armyCampLaid` / 营地 L1 登记之后）：用落营营心 `(x, y)` 调 `getSiteSurveyPreview` 取 `nearbyDeposits` 的全部 `depositId`，执行：
  `revealAndRefresh(ids, { operationId: 'prospect:initial:' + campId, source: 'initial' })`。
  - `operationId` 含 `campId`，同一座营地无论回调几次都只生效一次。
  - 成功后在 `storyState.campInitialProspect`（对象 map）写 `storyState.campInitialProspect[campId] = { day, count: ids.length, hasIronNearby: bool }`（与揭示同事务或紧随一次幂等写入；放在同一个 `storyState` 对象里一次 `commitStoryState` 提交最稳）。
  - 初勘**只弹一次屏显摘要**（复用 `summaryText`），不触发 `surveyCompleted`（因为初勘是扎营附属动作，远勘任务只认远勘事件，避免“没派队却完成了派队远勘任务”）。
- **旧档已存在营地 / 未记录初勘的营地**：不自动替玩家揭示（遵守自主权）。在 `CampBuildPanel` 或 `LegionPanel` 营地页显示按钮「勘察周边」（文字常量 `PROSPECT_BUTTON_LABEL = '勘察周边'`），仅当 `campInitialProspect[campId]` 不存在时可点击；点击执行与落营初勘完全相同的 `commitCampInitialProspect(campId)`（同一 `operationId` 保证幂等），完成后按钮替换为静态状态文本「已完成初勘」。

---

## 5. 远勘「勘探」命令接入（严格避让九条战略军令顺序）

### 5.1 目录注册：只进查表 Map，不进 `ARMY_COMMAND_CATALOG`

实查 [ArmyCommandCatalog.js](file:///d:/yijian18-engine/src/systems/ArmyCommandCatalog.js#L185-L235)：
- `ARMY_COMMAND_CATALOG` 的数组顺序直接决定 `ARMY_ORDER_TYPES`（L235）与 `buildArmyOrderDefinitions()`（L332），必须与 `armyOrders.orders` 数据表九项一致。
- `ARMY_TACTICAL_COMMANDS`（`retreat`）是“不进 `ARMY_ORDER_TYPES`、仅进 `COMMAND_BY_KEY` 统一中文名/提示”的现成先例。

**改法定稿：**
1. 新增并列常量 `ARMY_UTILITY_COMMANDS`（与 `ARMY_TACTICAL_COMMANDS` 同级的 freezeList），首条为：
   ```js
   {
     key: 'survey',
     label: '勘探',
     group: 'utility',
     executor: 'survey',
     requiresTarget: true,
     persistent: false,
     targeting: 'crosshair',
     open: true,
     mapRing: false,
     legionPanel: false,
     orderStance: null,
     stance: null,
     hint: '选择一片区域派遣队伍勘探（需粮草，查明后揭示当地矿脉与产业情报）。'
   }
   ```
2. 仅把 `COMMAND_BY_KEY` 的数据源从 `[...ARMY_COMMAND_CATALOG, ...ARMY_TACTICAL_COMMANDS]` 改为 `[...ARMY_COMMAND_CATALOG, ...ARMY_TACTICAL_COMMANDS, ...ARMY_UTILITY_COMMANDS]`。
3. **不改** `ARMY_ORDER_TYPES`、`buildArmyOrderDefinitions`、`ARMY_STRATEGIC_GROUPS`、`ARMY_STRATEGIC_COMMANDS` 任何一行。这样 `getArmyCommandLabel('survey')` 返回 `'勘探'`、`resolveArmyCommandHint('survey')` 返回标准提示，`ArmyOrderSystem.issueOrder` 的九键校验与 `armyOrders.orders` 索引完全不受影响。

### 5.2 意图路由 `army.survey`

在 [CommandIntentRouter.js](file:///d:/yijian18-engine/src/systems/CommandIntentRouter.js#L58-L87) `switch (intent)` 中新增显式分支（放在默认 `strategicOrder` 段之前）：

```js
case 'army.survey': {
  if (targetDomain !== 'scenePoint' && targetDomain !== 'mapPoint') {
    return fail('targetDomainMismatch', '勘探目标需要指定地面点或地图坐标点');
  }
  const x = Number(target?.x);
  const y = Number(target?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return fail('invalidPoint', '勘探目标点无效');
  }
  return okRoute('surveyOrder', {
    targetDomain,
    x,
    y,
    unitId: input.unitId ? String(input.unitId) : null
  }, 'order:survey');
}
```

- 若 UI 从大地图节点（`mapNode`）发起，调用方 UI 适配层先把节点坐标解析成 `{ domain: 'mapPoint', x, y }` 再传路由，路由本身只认数值坐标。
- **绝不落入** L90 之后的 `strategicOrder` / `unit.order` 默认分支，也不修改 `MAP_TARGET_DOMAINS`。

### 5.3 玩家入口（文字全部来自 `getArmyCommandLabel('survey')`）

1. **大地图 `WorldMapPanel`**：选中己方军团后打开指令环时，在现有 `listMapRingStrategicCommands()` 返回数组之外**单独追加** utility 项 `{ key: 'survey', label: getArmyCommandLabel('survey'), disabled: !isArmyCommandOpen('survey') }`（不修改 `listMapRingStrategicCommands` 原函数输出，防止大地图既有快照/顺序测试失败）。点选后进入目标点选择（`crosshair`），确认生成 `target: { domain:'mapPoint', x, y }, unitId: selectedArmyId, intent: 'army.survey'` 走路由到 `surveyOrder`。
2. **主场景/军团面板**：
   - 军团面板「军团军令」区在「出征 / 运输 / 扎营」之外单独追加一个独立按钮「勘探」（不塞进 `ARMY_STRATEGIC_COMMANDS` 投影数组，在面板渲染列表拼接处追加 utility 按钮，或放入「营地」页旁的「勘探」操作位——实现时选改动最小且不破坏 `LegionPanel.test.js` 既有按钮索引断言的位置，**优先加在「营地」页内的「区域远勘」区块**，彻底不动 `LegionPanel` 一级页签数与「军团」页按钮顺序索引！）。
   - 点「勘探」后提示（来自 `resolveArmyCommandHint('survey')`）玩家在主场景地面点选目标区域（复用现有军令点选地面模式或自由指挥镜头点选；相机缩放 M2 未实现时走现有场景点选/小地图点选同样可用）。
   - **未选特定队伍时默认行为**：提供明确下拉/选项「派遣：当前选中队伍 / 主角亲往」。默认选中当前主控队伍（若有军团）；若玩家选「主角亲往」则 `unitId = null`（内部标记 `personal: true`）。**绝不默认替玩家把主力军团派走**。

---

## 6. 远勘状态机（开始 / 进行 / 完成 / 中断 精确定义）

### 6.1 持久字段与内存高频状态分离（性能与存档兼得）

- **内存热状态 `activeSurveys: Map<surveyId, RuntimeSurvey>`**（放 `ProspectSurveyService` 内）：存 `{ surveyId, unitId, personal, sceneId, worldX, worldY, radius, phase, elapsedSec, lastPosX, lastPosY }`。每帧 `update` 只读写这些已有对象的数字字段，**零分配、零黑板写入、零 JSON 深拷贝**。
- **黑板低频持久镜像 `storyState.surveyOrders`**：只在「创建、行军转驻扎阶段切换、完成、中断」四个时点写 `storyState`：
  ```json
  {
    "surveyOrders": {
      "sv-camp-0001": {
        "unitId": "army-player-main",
        "personal": false,
        "sceneId": "S03",
        "worldX": 18400,
        "worldY": 11800,
        "radius": 900,
        "phase": "surveying",
        "progressSec": 4.5,
        "foodCost": 5,
        "foodOperationId": "survey:food:sv-camp-0001",
        "startedDay": 6
      }
    }
  }
  ```
- **存档捕获同步钩子**：在场景/全局存档 capture 收口处（`SanguoSceneStateFlow` 或 `SanguoGameLoaderCoordinator` 捕获 blackboard 前调用 `surveyService.flushProgressToBlackboard()`）把内存中的 `elapsedSec` 一次性写回各 `surveyOrders` 的 `progressSec`（只在存档时写一次），读档后从 `progressSec` 恢复 `elapsedSec` 继续勘探。正常玩的过程中玩家切场景不丢单（服务挂在游戏级协调器或随场景 coordinator 持久于黑板，读档恢复时遍历 `storyState.surveyOrders` 重建 `activeSurveys` 内存 Map）。
- **`surveyId` 生成**：单调序号持久于 `storyState.surveySeq`（每次创建新单时在同一个创建事务里 `+1` 并拼 `sv-${nextSeq}`），不用 `Math.random()`。

### 6.2 开始条件（`startSurvey`）——全部满足才扣粮创建

入参：`{ intentTarget: { targetDomain, worldX, worldY }, unitId = null, personal = false, operationIdSeed }`

1. **目标合法**：`worldX/worldY` 有限；目标能映射到有效 `sceneId`（复用 `worldIndex` 的坐标→场景/格解析函数），不在不可进入区域。
2. **执行者合法且空闲**：
   - `personal === true`（主角亲往）：玩家当前操控角色存活、非倒地剧情锁、非战斗硬锁（`isPlayerActionLocked` 既有判定），且该角色当前没有其他进行中的 `surveyOrder`。
   - 指定 `unitId`：该己方军团/队伍存在且存活，未处于活动战斗（`battleSystem.state === 'active'` 且参战方包含该单位时拒绝），当前 `unitId` 没有进行中的勘探单（否则返回 `unitAlreadySurveying`，不顶单、不扣粮）。
3. **防重复区域预检**：目标圈内（以 `(worldX, worldY)`、半径 `radius = prospecting.surveyRadius`，默认 **900px**）**至少存在 1 个尚未 `prospected` 的 `deposit`**（`direct` 或 `city` 均可）。若圈内全部已揭示或本来就没有任何 `deposits` → 返回 `{ ok:false, code:'areaAlreadySurveyed', hint:'该区域已探明，无新矿脉' }`，**不扣粮、不发事件**。
   - 注意：即便圈内只有木/草 `flora` 未揭示也算“有可探内容”，但如果该区域只有已知产业点，同样提示已探明。
4. **粮草扣除（一次事务）**：成本 `foodCost = prospecting.surveyFoodCost`（默认 **5**）。
   - 军团执行者：扣该军团**随身粮账**（`SupplySystem` / `FoodLedgerSystem` 军团粮扣减接口，幂等键 `survey:food:${surveyId}`）；随身粮 < 5 → 返回 `{ ok:false, code:'insufficientFood', hint:'该队伍军粮不足，派遣勘探需要 5 粮草' }`，不自动远程扣营地仓（要花运费调拨由玩家自己决定）。
   - 主角亲往：扣玩家随身粮草（优先军团随身粮（若主角在军团内）或背包 `resource.food`，走既有粮账扣费通道，幂等键同上）；不足 5 同样拒绝并提示。
5. **提交与发开始事件**：写 `storyState.surveyOrders[surveyId]` 与 `surveySeq` → 初始化内存 `activeSurveys`（`phase: 'marching'`, `elapsedSec: 0`）→ 通过应用事件总线发布开始事件：`publishApplicationEvent('resource.surveyStarted', { surveyId, unitId, sceneId, x: worldX, y: worldY, radius, day: currentDay }, { operationId: 'application:resource.surveyStarted:' + surveyId, sceneId })`（与 `gathering.completed` 发布方式一致），并同步调用 `scene.context?.services?.tutorialFlow?.notify?.('surveyStarted', 同一 payload)` 供教程完成判定 → 对执行者下达前往 `(worldX, worldY)` 的行军指令：
   - 若 `unitId` 是战略军团（地图目标）：调用**现有战略行军能力**（`ArmyOrderSystem.issueOrder` 的既有 `move` 键或 `ArmyCommandSystem` 行军入口，复用现成寻路与移动，不新增 `ARMY_ORDER_TYPES`）。
   - 若 `personal`（主角亲往）：主场景内给玩家设移动目标点（复用现有点击地面寻路移动入口，不接管输入锁——玩家随时可以 WASD 走开接管，走开即按中断规则处理，体现自主权）。
   - 同场景场景小队：复用 `ArmyCommandSystem` 移动命令。

### 6.3 推进（`update(dt)`，仅内存）

- `phase === 'marching'`：计算执行者当前位置（军团战略位置或场景角色世界坐标）到 `(worldX, worldY)` 的距离 `d`：
  - `d <= radius` → 进入 `surveying`（`elapsedSec = 0`）：让执行者就地停止移动并进入**驻留保护**（战略军团若底层 `move` 已达成会自然停；若底层仍是持续移动令，则对其下发既有 `hold`/`defend` 驻守，并记录 `surveyLockedHold: true`，勘探结束/中断时释放锁，不额外改玩家其他军令），将 `phase: 'surveying'` 低频写一次 `storyState.surveyOrders`。
- `phase === 'surveying'`：计算距离 `d` 与 `radius`（900px）、宽限半径 `leashRadius = radius × interruptRadiusFactor`（默认 1.5 倍 = **1350px**）：
  - `d <= radius`：`elapsedSec += dt`（正常累计）。
  - `radius < d <= leashRadius`：**宽限带内进度冻结**（不增加也不清零，给玩家走动捡物/短暂避让留出余地）。
  - `d > leashRadius`：立即调用 `abortSurvey(surveyId, 'leftArea')`。
  - `elapsedSec >= prospecting.surveySeconds`（默认 **10 秒**）→ 立即调用 `completeSurvey(surveyId)`。

### 6.4 完成条件与原子结算（`completeSurvey`）

**完成判定**：`phase === 'surveying'` 且累计有效驻留 `elapsedSec >= surveySeconds` 且未触发中断条件。

**结算顺序（严格按序，先事实后事件）：**
1. 重新收集目标圈内全部 `deposits`（因为行军途中可能被其他队伍/初勘探过一部分）。
2. 过滤出其中尚未 `prospected` 的条目，调 `revealAndRefresh(unprospectedIds, { operationId: 'survey:done:' + surveyId, source: 'survey' })` 原子提交揭示与初始账本，并立即在当前场景刷出对应矿节点。
3. 同一黑板批次（或紧随的一次幂等写）更新 `storyState.surveyAreas[gridKey]`（`completedDay`、`totalDepositsInArea`、`revealedCountAtCompletion`），从 `storyState.surveyOrders` 移除该单，删除内存 `activeSurveys` 项。
4. 释放该执行者的 `surveyLockedHold`：部队**原地驻守待命**（不自动开矿、不自动向下一个矿点移动、不擅自替玩家回城——去哪由玩家接着下令）。若执行者是主角本人，仅弹出完成提示，主角保持自由控制。
5. 生成结构化结果摘要（供事件、任务、UI 共用）：
   - `ironCount`：本次新揭示的铁类 `direct` 矿点数；
   - `siteCount`：本次新揭示的 `city` 产业情报点数；
   - `otherCount`：本次新揭示的其他资源点数；
   - `resultTag`：
     - `ironCount > 0` → `'ironFound'`；
     - 否则 `siteCount > 0` → `'siteIntel'`；
     - 否则 `newlyRevealed` 非空 → `'floraFound'`；
     - 否则（圈内矿被别的队伍在行军途中先探完了）→ `'alreadyExplored'`。
6. **发布持久化应用事件（剧情触发器 / 任务目标 / 教程信号同源消费）**：
   - 先发布应用事件（范式同 [SanguoSceneCommandFlow.js:129-132](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L129-L132) 发布 `gathering.completed`）：
     `publishApplicationEvent('resource.surveyCompleted', payload, { operationId: 'application:resource.surveyCompleted:' + surveyId, sceneId })`。
   - `payload` 扁平字段：
     ```js
     {
       surveyId, unitId: unitId || null, personal,
       sceneId,
       x: worldX, y: worldY, radius,
       revealedCount: newlyRevealedIds.length,
       ironCount, siteCount, otherCount,
       resultTag,
       depositIds: newlyRevealedIds,
       day: currentDay
     }
     ```
     `depositIds` 为字符串数组，不传实体引用或循环大对象。`publishApplicationEvent` 自带 `operationId` 幂等与持久事件投递，避免崩溃重放重复发奖；若返回 `ok !== true` 或抛异常，事实已提交不回滚（矿已经亮了），记录 `console.warn` 并依靠 `operationId` 补发/对账机制处理（同 `gathering.completed` L133-138 容错范式）。
   - 紧接着发送教程完成信号（供 `TutorialSystem` 当前显示教程消费，范式同 `tutorialFlow.notify('climbPerformed', info)`）：
     `scene.context?.services?.tutorialFlow?.notify?.('surveyCompleted', payload)`。
7. **玩家反馈**：屏显提示统一格式：
   - `'ironFound'`：`勘探完成：发现铁矿脉 N 处！已在地图上标记（剩余储量与守卫需前往查看）。`
   - `'siteIntel'`：`勘探完成：查明附近矿场/农庄产业据点，位置已标注在地图上。`
   - `'floraFound'`：`勘探完成：已标注附近可采集的木草资源。`
   - `'alreadyExplored'`：`勘探完成：该区域矿脉已被先行探明，无新增发现。`
   玩家已探明的矿图标即刻在地图/小地图出现。

### 6.5 中断条件与处理（`abortSurvey`）

| `reason` 取值 | 触发条件（开始/结束边界明确） | 处理 |
|---|---|---|
| `leftArea` | `surveying` 阶段执行者到目标圆心距离 `> radius × interruptRadiusFactor`（默认 >1350px） | 进度清零、已扣 5 粮不退、从 `surveyOrders` 与内存移除、解除驻留锁、发布 `resource.surveyFailed`、屏显提示「队伍脱离勘探区域，本次勘探中止（粮草已耗）」 |
| `orderReplaced` | 玩家对该执行者主动下达新的行军/攻击/撤退等非勘探指令，或点「取消勘探」按钮 | 同上，`reason: 'orderReplaced'`，不弹警告只给普通提示 |
| `unitLost` | 执行者军团/队伍覆灭、溃散或被俘（接既有军团状态变化事件或 `update` 检查单位失效） | 同上，`reason: 'unitLost'` |
| `combatOrStoryLock` | 执行者被强制卷入剧情战斗锁定、剧情传送或主角剧情锁死 | 同上，`reason: 'combatOrStoryLock'` |

- `marching` 阶段同样检查 `orderReplaced / unitLost / combatOrStoryLock`（玩家改令立即取消远勘，不强行拉走玩家队伍）。
- 所有中断统一发布持久应用事件：
  `publishApplicationEvent('resource.surveyFailed', { surveyId, unitId: unitId || null, personal, sceneId, reason, day: currentDay }, { operationId: 'application:resource.surveyFailed:' + surveyId, sceneId })`（一个勘探单只会因一种原因终结一次，`surveyId` 作为幂等键唯一后缀即可）。不额外调 `triggerSystem.fire`，全部由应用事件总线统一路由到触发器与任务图。

---

## 7. 接入任务系统、触发器与教程（全走现有目录配置，零 JS 新类型）

实查项目现代事件与任务链范式（以此为准，**不采用**旧式手写 `triggerSystem.fire` 白名单绕路）：
- 应用事件发布：`publishApplicationEvent(type, data, { operationId, sceneId })`（如 `gathering.completed`）。
- 触发器/任务 `when` 匹配形状：`{ "type": "gathering.completed", "params": { "itemId": "resource.wild_berry" } }`（`params` 按字段匹配应用事件 `data` 平铺字段，见 `triggers.json` 实证）。
- 任务目标类型目录：`ObjectiveTypeRegistry` 支持项目级纯 JSON 扩展 `project.questCatalog.objectiveTypes` 按 `type` 浅合并（`ObjectiveTypeRegistry.js:21-22`），内置已含 `custom.event` 兜底与 `commit.fact` / `gather.item` / `interact.entity` / `supply.requisition` 等。

**定稿接线三步（全部改 JSON/配置，不改任务系统 JS）：**

1. **事件目录登记（`example/sanguo_zhangjiao/project/triggerCatalog.json`）**：仿照 `triggerCatalog` 既有事件条目格式登记三个事件，供任务编辑器、触发器编辑器下拉选择与参数校验：
   - `resource.surveyStarted`（中文标签：`开始区域勘探`；params schema：`surveyId:string`、`unitId:string`、`sceneId:string`、`x:number`、`y:number`、`radius:number`、`day:integer`；身份字段：`surveyId` 或 `sceneId`）。
   - `resource.surveyCompleted`（中文标签：`完成区域勘探`；params schema：`surveyId`、`unitId`、`sceneId`、`x`、`y`、`radius`、`revealedCount:integer`、`ironCount:integer`、`siteCount:integer`、`otherCount:integer`、`resultTag:string`、`day:integer`；`resultTag` 注明可选值 `ironFound / siteIntel / floraFound / alreadyExplored`）。
   - `resource.surveyFailed`（中文标签：`勘探中断`；params schema：`surveyId`、`unitId`、`sceneId`、`reason:string`（`leftArea / orderReplaced / unitLost / combatOrStoryLock`））。
   - 具体字段格式严格对齐 `triggerCatalog.json` 现有事件条目的键名（实施时对照同文件一条 `gathering.*` 或 `unit.order*` 条目照格式写入）。

2. **任务目标类型登记（纯 JSON，不改 `ObjectiveTypeRegistry.js`）**：在 `game.project.json`（或 `questCatalog` 所在项目配置文件）的 `questCatalog.objectiveTypes` 追加一项项目目标类型：
   ```json
   {
     "type": "survey.completed",
     "label": "完成区域勘探",
     "description": "完成一次远勘；可用 resultTag 限定必须发现铁矿(ironFound)或产业情报(siteIntel)，留空表示任意完成结果均算",
     "matcherType": "resource.surveyCompleted",
     "identityFields": [
       { "name": "resultTag", "label": "发现结果（留空不限）", "required": false }
     ],
     "progressBy": null,
     "defaultCount": 1
   }
   ```
   - 如果项目 `identityFields` 到 `params` 的编译只在字段非空时写入条件（M2 实现时对照 `ObjectiveTypeRegistry` / `QuestRuntime` 组装 `matcher` 的函数核实空值跳过行为；若空字符串会被当作过滤条件，则**不注册新 type，直接让策划/05 示例使用内置 `objectiveType: 'custom.event'` + 显式 `eventMatcher: { "type": "resource.surveyCompleted", "params": { "resultTag": "ironFound" } }`**——`custom.event` 原生支持策划直写完整 `eventMatcher`，`QuestRuntime.js:92` 对 `custom.event` 免 `target` 必填校验已实查通过）。
   - **为了零不确定性，05 文档示例任务统一采用内置 `objectiveType: "custom.event"` + 显式 `eventMatcher`**（该写法已由 `QuestRuntime.js:92` 与 `ObjectiveTypeRegistry.js:149` 实查保证支持）；`survey.completed` 项目目录项作为可选的编辑器体验增强，在 M2 确认空参数跳过后再启用。

3. **剧情对话 / 奖励 / 触发器（`triggers.json` 或任务 `after` / `event` 步骤）**：全部用 `"when": { "type": "resource.surveyCompleted", "params": { "resultTag": "ironFound" } }` 匹配；动作链里需要提交事实时用项目现成的 `state.transaction`（`commands.json` 注册确定性 `definitionId`）或任务 `commitFact`（状态事务 ID，非裸路径）。`ResourceSurveyFlow` 代码里**不写死任何任务名、对话 id、奖励物品**，只发上述三个标准应用事件和教程信号。

4. **教程完成信号**：`tutorials.json` 中对应教程配 `"completionPolicy": "signal"` 与 `"signalRules": [{ "signal": "surveyCompleted", "threshold": 1, "conditions": [{ "field": "resultTag", "value": "ironFound" }] }]`（`conditions` 无 `operator` 时默认严格相等 `===`，已实查 `TutorialSystem.js:218-228`）。`TutorialSystem` 只让**当前正在显示**的教程消费信号，未显示的后台教程不会被提前完成（`TutorialSystem.js:161-167` 原生保护）。教程的开始与显示完全由任务步骤 `{ "type": "tutorial", "tutorialId": "...", "await": true }`（或 `operation: 'showStep'` 指定步骤）触发，与 S01 任务完全一致。

---

## 8. 地图与小地图的「已探明矿点标记」层

### 8.1 数据源与过滤（不进 `worldLocations`）

- 在 `WorldMapPanel` 渲染城池/军团标记的图层函数中，新增一次轻量标记绘制循环（放在城池标记之后、军团实时标记之前，保证军团标记压在最上层可读）。
- 数据由注入的只读 provider `getResourceMapMarkers()` 提供（场景内由 `ResourceSurveyFlow` 提供，结果做**脏标记缓存**：只有 `prospected` / `veins.depleted` / `resourceSites` 版本变化时才重建数组，平时每帧复用同一数组引用，**零逐帧分配**）：
  - 只包含 `isProspected(depositId) === true` 的 `deposits`（未勘探矿点绝不返回，防止“看数据就知道全图矿在哪”的透视作弊）。
  - 每项结构：`{ id: depositId, x: worldX, y: worldY, mode, tier, resourceType, label, depleted, ownerFactionId }`。
    - `label` 文案：`direct` 铁点按 `tier` 显示「富铁矿脉」/「铁矿脉」，采空追加「（已枯竭）」；`city` 产业点显示产业名称（从 `hinterlandSites` 读 `name` 字段，M4 前可先用静态 `siteId` 对应配置名）。

### 8.2 绘制与交互（首版轻量，不造新大面板）

- 图标：用 Canvas 基础图形绘制小菱形/圆徽（铁矿：灰褐填充 `#9b8b7a`、描边 `#3b332c`；富矿金描边 `#d8b24a`；木草：绿点 `#6f9e5b`；`depleted: true` 整体半透明 `alpha = 0.45` 并画小斜线）。若后续美术补图标资产，按 `imageId` 可选替换，首版不阻塞在美术资源上。
- 地图缩放联动：复用 `WorldMapPanel` 现有 `_zoom` 与 `worldToMap(wx, wy)` 变换，图标半径按屏幕像素恒定（不随 `_zoom` 缩成看不见的点），点击热区半径 ≥ 12 屏幕像素（手机 ≥ 20）。
- 点选/悬停：在 `WorldMapPanel` 既有命中测试链中追加一个低优先级层（排在城池、军团、道路之后，避免抢点击）——点中已探明矿图标时在侧边信息区或简单 tooltip 显示：名称、类型、余量（仅 `direct` 显示账本实时 `remaining`，未知/产业点显示基础日产概览）、守军提示（`guardCount > 0` 显示「有守军情报，需实地确认」）、是否在当前已探明区域。首版**不加新指令按钮**（去开采/攻打由玩家移动过去后用现有交互）。
- 主场景小地图：若现有小地图绘制资源/标记列表，追加同一 `getResourceMapMarkers()` 过滤到当前视口/区域的点；若无现成资源图层，首版只上 `WorldMapPanel` 与小地图已有标记接口二者中改动最小的通道，**绝不新写一套小地图面板**。

---

## 9. 按钮与提示文案一致性清单

以下文字**只允许在一处常量/目录定义**，UI 按钮、轮盘项、教程 `tip`、输入提示（`InputHints`）统一引用：

| 常量/来源 | 定稿文本 | 用途 |
|---|---|---|
| `ArmyCommandCatalog` `ARMY_UTILITY_COMMANDS[0].label` | `勘探` | 大地图指令环项、区域远勘按钮标题 |
| `resolveArmyCommandHint('survey')` | `选择一片区域派遣队伍勘探（需粮草，查明后揭示当地矿脉与资源产地）。` | 点选目标模式下的操作提示、教程提示文本 |
| `INITIAL_PROSPECT_BUTTON_TEXT` | `勘察周边` | 旧档/漏勘营地手动触发初勘的按钮 |
| `INITIAL_PROSPECT_DONE_TEXT` | `已完成初勘` | 初勘完成后的按钮态静态文本 |
| `CANCEL_SURVEY_BUTTON_TEXT` | `取消勘探` | 营地页/军团页正在执行勘探单的撤回按钮（与 `orderReplaced` 中断一致，扣掉的 5 粮不退在按钮旁注小字「中途撤回不退粮草」） |

---

## 10. M2 改动文件预估与单测清单

### 10.1 改动文件

| 文件 | 改动 |
|---|---|
| `src/systems/ProspectSurveyService.js` | 新建纯逻辑初勘/远勘状态机与摘要模板 |
| `example/sanguo_zhangjiao/systems/ResourceSurveyFlow.js` | 新建接线 Flow：移动/行军复用、placement 刷新适配、事件 `fire`、UI provider 与提示 |
| `src/systems/ArmyCommandCatalog.js` | 新增 `ARMY_UTILITY_COMMANDS` 并加入 `COMMAND_BY_KEY` 构建（不改 `ARMY_ORDER_TYPES` / `ARMY_STRATEGIC_GROUPS`） |
| `src/systems/CommandIntentRouter.js` | 新增 `case 'army.survey'` 路由到 `surveyOrder` |
| `src/ui/CampSitePanel.js` | `params` 步骤初勘摘要渲染与节流缓存、地面预览点提示（只读快照注入） |
| 扎营完成事务落点（`CampFoundationFlow` / `CampSitePlacementFlow` 既有落营成功回调） | 调用一次 `commitCampInitialProspect(campId)`（幂等） |
| `src/ui/CampBuildPanel.js` 或 `LegionPanel` 营地页 | 「区域远勘 / 外勤」信息区：发起远勘引导、「勘察周边」按钮、进行中勘探单列表与「取消勘探」按钮（不与 M3 外勤采掘 UI 冲突：远勘状态区与采矿分配区分开子标题） |
| `src/ui/WorldMapPanel.js` | 指令环拼接 utility「勘探」项、已探明矿标记绘制与低优先级命中摘要、脏标记缓存 |
| `example/sanguo_zhangjiao/project/triggerCatalog.json`（及可选 `questCatalog.objectiveTypes`） | 登记 `resource.surveyStarted` / `resource.surveyCompleted` / `resource.surveyFailed` 三个事件 schema 与中文标签；不修改 `ObjectiveTypeRegistry.js` 源码 |
| 装配处（`ResourceSurveyFlow` 装配注入点，如 `SanguoGameLoaderCoordinator` 或场景服务装配文件） | 实例化 `ProspectSurveyService` 并注入 `VeinLedgerService`、`publishApplicationEvent` 与 `tutorialFlow.notify` 回调、存档 capture 前挂 `flushProgressToBlackboard` |
| `commands.json` / 命令路由（若 UI 走 `commands.json` 命令总线） | 注册 `resource.survey.start` / `resource.survey.cancel` 命令参数 schema，保证触发器与 UI 都能通过命令调起（优先走统一命令通道，方便任务系统也调用） |

### 10.2 单测清单（实现 M2 时编写，本轮不运行）

1. `ArmyCommandCatalog`：`ARMY_ORDER_TYPES` 长度与顺序仍为原 9 键，`buildArmyOrderDefinitions()` 输出与改动前完全一致；`getArmyCommandLabel('survey') === '勘探'`、`resolveArmyCommandHint('survey')` 非空。
2. `CommandIntentRouter`：`army.survey` 接受合法 `scenePoint` / `mapPoint` 返回 `executor: 'surveyOrder'`；拒绝空坐标与非点域（`targetDomainMismatch`）；普通 `order.move` 与跨域拒绝回归不变。
3. 初勘预览：半径内包含 `direct` 与 `city` 条目；近圈无铁时 `summaryText` 必含「近圈未见铁矿脉」；远方 `distantHints` 最多 2 条且不含精确坐标；落营 `commitCampInitialProspect` 两次调用第二次幂等（`prospected` 不变、不重复弹事件）。
4. 坐标换算：给定 `sceneId` offset（如 S01 `7680,3600`），局部坐标与地图世界坐标圈选到的是同一组矿点。
5. 远勘开始校验：已探明区域拒绝且粮不变；粮不足拒绝；同单位重复派单拒绝；正常创建只扣一次 5 粮（幂等键防双扣）并发出 `surveyStarted`。
6. 推进与中断：进入半径后累计 10s 完成；在 `radius ~ 1.5*radius` 宽限带进度冻结；超过 `1.5*radius` 触发 `leftArea` 中断、粮不退、发 `surveyFailed`；玩家改令触发 `orderReplaced`。
7. 完成原子性：`completeSurvey` 后 `storyState.prospected` 在 `publishApplicationEvent('resource.surveyCompleted', ...)` 被调用**之前**就已经可读；发布调用携带确定性幂等 `operationId`；`payload.resultTag` 在四种分支（`ironFound/siteIntel/floraFound/alreadyExplored`）下计算准确；行军途中矿被其他队探完后本单完成为 `alreadyExplored` 且不报错。教程信号仅在存在匹配 `conditions` 的当前显示教程时触发 `completeTutorial`。
8. 存读恢复：进行中推进到 `progressSec=4` → `flushProgressToBlackboard` → 重建服务恢复 → 继续推进剩余 6 秒正常完成，不重复扣粮、不丢单。
9. 标记过滤：未探明矿绝不出现在 `getResourceMapMarkers()`；揭示后出现；采空标记带 `depleted: true`。

---

## 11. M2 验收标准

1. 玩家在扎营选址移动光标时能看到实时的「营地初勘」摘要与近圈方位点，且落营后近圈真实矿点立即显形、摘要与落营后所见完全一致；近圈无铁明确提示。
2. 玩家可在大地图对选中军团下达「勘探」，或在营地页发起远勘；全过程发布持久应用事件 `resource.surveyStarted / resource.surveyCompleted / resource.surveyFailed`，可由触发器与任务 `custom.event` 目标端到端接收（用一个 `custom.event` 目标或测试触发器监听 `resource.surveyCompleted` 验证通过）。
3. 远勘完成后，未实例化/远处的矿脉在对应场景进入加载范围时按 `spawnWhen` 正常生成，余量与 `storyState.veins` 一致；已探明矿图标在 `WorldMapPanel` 正确位置出现（世界坐标误差 ≤ 1 像素映射）。
4. 存档/读档后进行中的远勘不丢、不重复扣粮；旧任务与 `ArmyOrderSystem` 九键军令行为无回归。
