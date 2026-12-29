# M3 · 真储量开采与民夫外勤物流

> 所属总纲：[spec.md](spec.md) · 前置依赖：M1（`VeinLedgerService`、`storyState.veins`）与 M2（勘探揭示、`prospected`）。
> 覆盖里程碑：**M3（真储量开采与民夫外勤）**。本里程碑只处理 `mode: 'direct'` 野外矿的手采与营地民夫外勤，城池产业日结与采购在 M4 落地。

---

## 0. M3 落地实施记录（2026-12-30，本轮未运行任何测试）

### 0.1 玩家手采 `settlementPolicy`（零改动 `GatheringSystem.js`）
- **§2.2 实查结论**：`GatheringSystem._prepareSettlementPolicy`（`GatheringSystem.js:289-298`）原本就传了 `nodeEntity: session.nodeEntity`！因此 **`src/systems/GatheringSystem.js` 完全未修改**（0 行框架透传改动，守住了总纲「不修改 GatheringSystem.js 核心代码」原则）。
- **幂等键同源精确对应**：`GatheringSystem._settle` 第 238 行背包入库 `settleOperationId = `${session.operationId}:settle``，而 policy `context.operationId` 是 `session.operationId`。因此手采 policy 显式传给 `veinLedger.consumeVein` 的 `operationId` 为 `` `${context.operationId}:settle` ``——与背包入库 `settleOperationId` **字面相等**，完全实现「同一本幂等源」。
- **落点 `example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js`**：
  - 导出纯函数 `prepareDirectVeinGatheringPolicy(context, { veinLedger, blackboard, placements })`：非目录 `direct` 矿返回 `null`；`prepare` 阶段同步预检 `isProspected`（否则 `{ ok:false, code:'veinNotProspected' }`）与 `getRemaining > 0`（否则 `veinDepleted`），在 `GatheringSystem` L228-230 直接拒绝、背包不入库。
  - `commit({ accepted })`：先按原逻辑写 `endingInputs.cumulativeGathering`（保持结局隐藏输入统计不丢），**最后一步**调 `veinLedger.consumeVein(placementId, accepted, { operationId: settleOperationId })`；若 `!res.ok || res.idempotent === true || res.accepted !== accepted` 立即 `throw` 交 `GatheringSystem` L263-271 原子回滚背包快照、`node.remaining`/`depleted`、`revokeDepletion`、工具耐久与 `forgetOperation`。成功后只同步赋值 `context.node.remaining = res.remaining; context.node.depleted = res.depleted`（**绝不二次扣减**），采空时补调 `placements.tombstonePlacement(placementId, { reason: 'resourceNodeDepleted' })`（`consumeVein` 内部已兜底墓碑，两者幂等且 `refreshAt` 缺省永久不释放）。
  - `rollback()` 只在 `wroteEnding === true`（即前半段写过 `endingInputs`、`consumeVein` 尚未成功提交）时恢复 `endingInputs` 到快照值（若原先无该键则删除该键），绝不整棵覆盖 `storyState` 或触碰 `veins`/`prospected`。`consumeVein` 失败后不再串任何第三方 commit。
  - `SanguoSceneCommandCoordinator.prepareGatheringSettlement`：在原 `scenePolicy?.ok === false || idempotent` 最高优先返回之后拦截 `mode === 'direct'` 矿点，并保留 `endingInputs.gatheringOperations` 重复 `operationId` → `{ ok:true, idempotent:true }` 短路；非勘探矿原代码逐字未动。
  - **实查排雷修正**：`prepareSceneGatheringSettlement` 原逻辑对 `currentSceneId === 'S05' && node?.resourceType === 'iron'` 一律走 S05 剧情矿塌方结算，会把我们放在 S05 的野外 `dep-S05-iron-*` 误当宛城剧情矿！已在该方法首行对目录内 `direct` 矿点直接返回 `null`（S05 `node.s05_iron_ore` 不在目录中，原剧情链完全不受影响）。
- 玩家手采熟练度、`gathering.completed` 应用事件与 `tutorialFlow.notify('gatheringCompleted', data)` 照旧走原链路；§9.1 核对结论：`GatheringSystem._finish` 的 `describe()` 已包含 `itemId`（L193），因此 `gatheringCompleted` 教程信号 payload **已带 `itemId`，无需改动**。

### 0.2 民夫外勤 `CampVeinPorterFlow`（新建）与宿主/命令接线
- 新文件 `example/sanguo_zhangjiao/systems/CampVeinPorterFlow.js`（宿主薄委托模式同 `CampProductionStashFlow`，构造注入 `host` 及可选 `{ veinLedger, foodLedger }` 便于纯单测）：
  - 持久配置 `storyState.campVeinAssignments[campId].counts`（`pid → 正整数`；采空自动清理时按 §6 写显式 `0`），在途负重快照写 `storyState.campPorterInTransit[campId]` 数组。
  - 内存 `porters: Map<workerId, PorterState>`，每次寻路自增 `walkEpoch` 并在 `onArrive` 闭包校验 epoch 与 `porters.has(workerId)`（防止改派/避难打断后旧回调串台或距离 <6px 同步回调覆盖新 phase）；状态推进时钟使用 Flow 内单调 `_clockSeconds`（初值取 `host._logisticsClock`，每次 `update(deltaTime)` 累加），不依赖黑板写入。
  - 移动与距离坐标核实（对 §4.1 #5 的必要修正）：实查 `CampFoundationFlow.getCampCenter()` 返回的是**世界坐标**（`site.world` / 锚点+offset），实体 `transform.position` 也是世界坐标（`SceneArmyOrderFlow.js:297` 明确注释），`foodLedger` 营地 `position` 同为世界坐标；而 `resourceDeposits.deposits[].x/y` 是场景局部坐标。因此本模块统一通过 `veinLedger.getWorldPosition(deposit)` 取矿点世界坐标与 `getCampCenter()` / `camp.position` 比较和 `_walkWorkerTo`（距离与坐标系平移无关，距离数值本身等价），**杜绝把局部 `deposit.x` 与世界 `transform.position` 混算导致民夫走错场景块偏移**。
  - 名额与互斥：派岗立刻写 `host._workerAssignments['porter:' + placementId + ':' + worker.id] = worker` 并补 `_workerAnchors`（未设时记当前位置），工位自动派工 `_takeWorker → _freeWorkers` 原生排除 `_workerAssignments` 与 `_workerWalks`，双向不抢；`+1` 只从 `_freeWorkers` 空闲池拉人，超出空闲的配额在 `inTransitNote` 提示「待有空闲民夫后上岗（当前空闲民夫不足）」；`adjust` 校验 `assignedTotalAfter <= maxWorkerBudget`（蓝图 `staff.worker`）。召回/减员时身上无矿立即释放，有矿标记 `recallAfterUnload` 卸完入仓后走 `host._releaseWorker` 回空闲池。
  - 硬条件：仅 `mode:'direct'`（`city` 拒绝且不进可派行）、已揭示（未揭示点**绝不进 UI rows 防透视剧透**）、未枯竭、同场景且距离 `<= maxPorterDistance`（默认 3600，超出显示「距离过远」及完整提示语）、守卫检查严格按 §4.1 #6（活敌对实体=未清；查不到实体又无 `removed:true` 墓碑=未确认；死/已墓碑/己方友好=已清，清剿后自动复工）；L2 门槛用 `host.isBlueprintLogisticsAllowed()`（L1 区块显示「民夫外勤采矿需营地升至 L2 军营解锁」且全部禁用增派）。
  - 单趟账本：采矿到点用 `consumeVein(pid, want, { autoOperationKeyPrefix: 'porter-mine:' + campId })` 在同一事务自增 `storyState.veinAutoSeq`，并用返回的 `nextSeq` 拼 `tripStashOpId = 'porter:stash:' + campId + ':' + nextSeq`（全局单调不撞键）；立即同步旁边的 live `ResourceNodeComponent.remaining/depleted` 并在采空时 `tombstonePlacement`。
  - 卸货与仓满：`tryUnload` 预检 `_canFitInCamp`（复用 `foodLedger._isUncappedStockResource` 与 `_stockUsedForCapacity`，若 `ledger.appliedOperations` 已含本 `tripStashOpId` 则跳过预检直接交 `addCampStock` 走幂等），仓满进 `waitingSpace`（`retryAt = clock + 3`，保留 `carryQty` 不清零、不重复扣 `veins`，60s 冷却屏显提示），容量足够调 `addCampStock({ entries: { [toLedgerResourceKey(...)] : qty }, operationId: tripStashOpId })`，返回 `ok`（含 `idempotent: true`）才先缓存 `deliveredQty` 再清 `carryQty`。成功时飘 `+铁料×N`（`#8fd6a1`，标签用统一 `resourceLabel` → `铁料`）、`scene.syncWarLogisticsState()`、发布 `camp.veinDelivered`（幂等键 `application:camp.veinDelivered:<tripStashOpId>`）与教程信号 `campVeinDelivered`；`added.idempotent === true` 的重放只清负重不重复飘字/发事件。
  - 保护性停工全部按 §6 实现：采空（带矿卸完撤回、`counts` 清 0、一次性提示「矿脉已采空，外勤民夫已撤回」、永不自动恢复）；仓满（派岗前余量不足 1 趟量不派新趟 + 在途 `waitingSpace` 每 3s 重试）；战时避难 `_wartimeSheltered`（打断寻路带矿去火堆 `_shelterPoint` `phase: 'sheltering'`，不产矿，战停解除后带矿先 `returning` 卸货、空手自动续挖，UI 显示「战时避难中（战后自动复工）」）；守敌未清（不出发留岗待自动复工）；去矿超时 45s（释放空手回池、矿点标 `道路受阻（栅栏/地形）` 冷却 60s 不后台死循环寻路）与返程超时（不弃货重寻路 + 60s 冷却提示）；民夫死亡时身上 `carryQty` 转入 `_pendingInTransit` 不丢。
  - 读档与跨场景离线（§8）：`captureInTransit()` 写 `campPorterInTransit` 与 `campPorterOffline[campId].atMs`（存档墙钟时间）；`restoreFromBlackboard({ force })` 优先恢复未卸货负重（实体在线挂载走卸货、不在线进 `_pendingInTransit` 等实体挂载或按 `tripStashOpId` 幂等代领 `addCampStock` 直至仓容允许），并按保存时戳结算一次离线秒数后**立即清除时间戳记录**防重复结算；玩家切离营地场景再返回时按墙钟离线秒差调用同一 `settleOffline(campId, elapsedSeconds)`。`settleOffline` 先强制尝试在途入仓（入不了保留在途），再按单趟周期 `mineSeconds + 2*distance/70` 向下取整折算趟数（每批上限 `min(总趟数, 100)` 趟），逐趟真 `consumeVein` + 真 `addCampStock`，**满仓或采空即停止剩余趟次**（若极端并发 `addCampStock` 失败立即 `refundVein` 回补已扣矿，保证 1:1 守恒）。
  - 快照 `getSnapshot(campId)` 带 0.5s TTL + `_snapshotDirty` 缓存（`adjust` 立即失效缓存），输出 §4.2 规定字段与行枚举 `working / guarded / full / tooFar / depleted` 及 `canAdd` / `canRemove`、`inTransitNote`、供一行只读显示的 `summaryText`（如 `外勤采掘：2 人 → 贫铁矿脉`）。
- 宿主与命令接线：
  - `CampFoundationFlow` 增加 `_ensureCampVeinPorterFlow`、`_updateCampVeinPorters`、`getCampVeinWorkSnapshot`、`adjustCampVeinPorter`、`_captureCampPorters`、`_restoreCampPorters`；`CampProductionStashFlow._updateCampLogistics`（由 `CampLifecycleBlueprintFlow.update` 每帧调用并传 `deltaTime`）挂载 `_updateCampVeinPorters`，旧虚空脚夫循环已删净。
  - `BaseGameSceneSetup`：`captureSaveState` 调 `this.campFoundation?._captureCampPorters?.()`，`restoreSaveState` 落盘成功后调 `this.campFoundation?._restoreCampPorters?.()`（纯 `this` 可选链，源码提取测试安全）。
  - 命令 `camp.veinPorter.adjust` 同时注册进 `SanguoDomainCommandFacade`（`scenario.command`）与 `SceneGameplaySystemAssembler`（场景命令总线 `intentType: 'camp.veinPorter.adjust'`），UI 经 `LegionPanel.onCampAction` → `S02ArmyRescueFlow.executeCampManagementAction`（动作 `veinPorterAdd` / `veinPorterRemove` / `veinPorterRecallAll` / `veinPorterAdjust`，失败统一提示 `outcome.hint || outcome.codeMessage`）进入 `CampFoundationFlow.adjustCampVeinPorter`。
  - `triggerCatalog.json` 按既有格式登记 `camp.veinDelivered`（label `民夫运矿入仓`，字段 `campId, placementId, workerId, itemKey, itemId, quantity, operationId, day`）。

### 0.3 键口径、教程与 UI 核对结果（§7 / §4.2）
1. **背包铁料与民夫入仓同账（无需改 `CampStockContainerAdapter`）**：实查 `CampStockContainerAdapter.transferWithInventory`（L173-204）对 `resource.wood` / `resource.iron` 经 `parseResource` 转为 `'wood'` / `'iron'` 后调 `foodLedger.addCampStock({ entries: { [resource]: amount } })`，直接入 `camp.stock.iron`——与民夫 `toLedgerResourceKey('resource.iron') === 'iron'` 完全同一本账同一行数字，`CampStockContainerAdapter.test.js` 预期无需任何改动。`BuildingBlueprints.js` 的 `toLedgerResourceKey` 在 M4 已导出直接复用。
2. **仓库面板可见性**：`S02ArmyRescueFlow._getCampBuildPanelSnapshot()` 在原 `CampFoundationFlow.getPanelSnapshot()` 上附加 `stockSummary: { food, wood, iron }`（读同一 `camp.stock`）与 `porterSummary.summaryText`；`CampBuildPanel` 在升级区下方渲染两行只读文本（`营仓库存：粮草 N 斗 · 木材 N · 铁料 N` 与 `外勤采掘：…`），高度由 `rows.length * ROW_HEIGHT` 自动扩容，不增按钮、不改手柄按钮索引（无 `stockSummary` 时行数组与旧版一致）。
3. **`LegionPanel` 营地页「外勤采掘」子区块**：与「区域远勘」分属独立子标题（`_renderCampVeinWorkSection`），含顶部「召回全部外勤」（`assignedTotal=0` 时禁用）与每行「增派1人」「减少1人」（受 `canAdd` / `canRemove` 控制禁用）及余量/状态文案；按钮全部推入 `_campButtons` 自动支持鼠标与手柄焦点，显示行数上限 3（按已派人数排序优先保证已配置矿可见），`_measureVeinWorkHeight` 与绘制游标严格同高，未注入 `veinWork` 快照时 `_measure` 公式与旧版逐像素一致。

### 0.4 M3 新增测试清单（已编写，本轮未运行）
- `test/miningLogisticsM3.test.js`：使用**真实** `GatheringSystem` + 真实 `InventoryTransactionService` + 真实 `InventoryComponent` / `ResourceNodeComponent` + 真实 `FoodLedgerSystem` + 真实 `VeinLedgerService` 与手控航点民夫宿主夹具，覆盖 §9.2 全部 12 项：
  1. 手采正路径（背包 +4 / 实体 41 / 账本 41 / 镐耐久 -1）；
  2. `consumeVein` 不一致/idempotent 抛错后 `GatheringSystem` 回滚背包、实体、耐久、调 `forgetOperation` 且 `endingInputs` 复原，外加未揭示预检拒绝；
  3. 非勘探枯木原逻辑（`endingInputs` 正常累加、不碰 `veins`）与 S09 `scenePolicy` 拒绝最高优先；
  4. 离屏扣储量后实体生成 `alignEntityNode` 对齐再手采两边同步 32 → 28；
  5. 民夫完整趟（含在途矿未入仓阶段仓里不多加、`tripStashOpId` 跨趟唯一、飘字/事件/教程信号、玩家镐耐久不变）；
  6. 仓满 `waitingSpace` 不吞矿不二次扣储量、腾容后自动入仓；
  7. 幂等重放（模拟入仓成功内存未清且仓已满）不重复加仓清负重；
  8. 最后 3 铁采空 → 背回入仓、`counts` 清 0、岗位释放、墓碑 `removed:true`、`prospected` 为 true 下 `shouldSpawn` 仍 false；
  9. 守敌未确认不派民夫但玩家可手采、清剿后自动复工 + 战时带矿避难不丢、战后自动续运；
  10. 工位民夫不被强拉、工位 `_freeWorkers` 抓不到外勤民夫、减员卸完释放回池、编制上限 `porterBudgetExceeded`；
  11. 离线聚合守恒（仓满即停守恒、大仓 45 矿采空即停 `tripsRun=12` 且 `counts` 清 0、在途负重优先入库不重复）；
  12. `toLedgerResourceKey` 三例；另附 `captureInTransit` 存读恢复幂等测试与 L1 解锁拒绝测试。
- 所有 M3 新改文件均已通过 `node --check` 语法核对与 JSON 解析核对（未运行 vitest / node --test）。

---

## 1. 核心目标与原则

1. **每一单位铁料都有出处**：玩家手采进背包的数量、民夫外勤背回营地仓的数量，全部 1:1 来自 `storyState.veins` 真实扣减，永远不再有无中生有的 `addCampStock`。
2. **在场与离屏同一本账**：无论矿节点实体此刻是否实例化在场景内存里，扣的都是 `storyState.veins[placementId]`；live `ResourceNodeComponent` 的余量始终与账本对齐。
3. **玩家完全做主**：民夫不自动挖矿、不自动派岗。玩家显式选择「哪个矿点、派几名民夫」，随时可以增减或召回；系统只做保护性停工（矿空、仓满、战祸、守敌未清）并明确告知原因。
4. **不丢矿、不双发、不耗玩家镐**：仓满时矿背在民夫身上等卸货；民夫外勤使用民夫自带工具，**不扣玩家背包铁镐耐久**；玩家手采铁镐耐久仍按 `GatheringSystem` 原规则消耗。

---

## 2. 玩家手采接入 `settlementPolicy`（零侵入 `GatheringSystem` 结算核心）

### 2.1 现有调用链（实查）

- [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L521-L523)：`gathering: { settlementPolicy: context => this.prepareGatheringSettlement(context) }`。
- [DataDrivenPrologueScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L1835-L1837)：`prepareGatheringSettlement` 委托给 `sanguoSceneCommandCoordinator.prepareGatheringSettlement(context)`。
- [SanguoSceneCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L30-L35)：先跑 `prepareSceneGatheringSettlement(context)`（含 S09 未授权采集政策），返回 `scenePolicy`。
- [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L246-L272) 结算顺序：
  1. 背包 `inventoryTransactions` 入库 `accepted`（L246-248）；
  2. **先扣实体** `session.node.remaining -= result.accepted`、`node.depleted`、满 0 时 `node.beginDepletion()`（L250-253）；
  3. 扣工具耐久（L255-258）；
  4. 调 `policy.commit({ accepted, remainder })`（L261）；若抛错或 `ok:false` → 执行 `policy.rollback()`、恢复背包快照、`node.remaining = nodeBefore`、`node.revokeDepletion()`、回滚工具耐久、`inventoryTransactions.forgetOperation`（L263-271，完整回滚）。

### 2.2 获取 `placementId` 的方式（实施前先确认 context 字段）

`prepareGatheringSettlement(context)` 当前解构了 `{ operationId, node }`，其中 `node` 是 `ResourceNodeComponent`（组件上没有 `placementId`）。实施 M3 时先读 `GatheringSystem` 的 `_prepareSettlementPolicy(session, ...)`（约 L285-302）确认传给 `settlementPolicy` 的 `context` 是否已含 `session` 或 `nodeEntity`：
- 优先从 `context.session?.nodeEntity?.placementId || context.nodeEntity?.placementId` 获取。
- 若 `context` 确实只有 `node` 而没有实体引用，允许在 `GatheringSystem` 组装 policy `context` 的那**一处**追加 `nodeEntity: session.nodeEntity` 只读引用字段（1 行纯参数透传，不改任何结算/回滚逻辑，并在里程碑回报中单独声明这处框架透传改动）。

### 2.3 勘探矿手采 policy 分支（追加在 `SanguoSceneCommandFlow.prepareGatheringSettlement`）

在原 `scenePolicy` 检查（若 `scenePolicy?.ok === false` 或 `idempotent` 直接按原样返回，保持 S09 等既有政策最高优先）之后，若 `placementId` 命中 `VeinLedgerService` 目录中的 `direct` 矿点：

1. **开采前预检（在 `prepare` 阶段同步校验，失败直接返回 `{ ok:false, code }` 走 `GatheringSystem` L228-230 拒绝分支，连背包入库都不会发生）**：
   - `veinLedger.isProspected(depositId)` 必须为 `true`（防实体异常残留绕过勘探）；
   - `veinLedger.getRemaining(placementId) > 0`（账本未枯竭）；
   - `requested = context.requested` 若大于账本剩余，不在这里截断背包数量，而是返回包装后的 `policy.commit` 中按账本实际可扣量校验——**为避免“背包已按 requested 入库但账本只剩更少”的不一致**，规定预检阶段若 `veinLedger.getRemaining(placementId) < (context.requested || 1)`，返回的 `policy` 为 `{ ok:false, code:'veinInsufficientRemainder' }`？**不行**：`GatheringSystem` L219 `requested` 已按 `Math.min(session.node.remaining, yieldAmount)` 夹紧，而 §4.4 `alignEntityNode` 保证了 live `session.node.remaining <= ledgerRemaining`！因此正常情况下 `requested <= live.remaining <= ledgerRemaining` 恒成立。为防极端并发（民夫在同一帧先扣了账本），在 `policy.commit` 里检查 `res.accepted === accepted` 不一致即抛错回滚背包与实体，完全由 `GatheringSystem` 现成的 L263-271 原子回滚兜底！
2. **返回单一原子 `policy`（不与其它会失败的 `commit` 串联）**：
   - `commit({ accepted })`：
     - 调 `veinLedger.consumeVein(placementId, accepted, { operationId: context.operationId })`（**显式传 `GatheringSystem` 的 `settleOperationId`**，使背包入库幂等键与矿藏账本扣减幂等键同源）。
     - 若 `res.ok !== true` 或 `res.idempotent === true` 或 `res.accepted !== accepted` → `throw new Error(res.code || 'veinConsumeMismatch')`（由 `GatheringSystem` 捕获并完整回滚背包、`session.node.remaining`、工具耐久）。
     - 账本扣减成功后，对齐一下实体引用：`session.node.remaining` 刚才已被 `GatheringSystem` 减过 `accepted`，正常情况下恰好等于 `res.remaining`；若因浮点/并发差异不等，令 `session.node.remaining = res.remaining`、`session.node.depleted = res.depleted`（**只同步赋值、绝不再减一次！**），若 `res.depleted` 且 `session.nodeEntity` 存在则触发既有下架/墓碑逻辑（`placements.tombstonePlacement(placementId, { reason: 'resourceNodeDepleted' })`，直接永久下架，不走 30 秒倒计时消失，避免尸体/资源延迟残留）。
     - 返回 `{ ok: true }`。
   - 无需自定义 `rollback`（因为 `consumeVein` 是 `commit` 内最后一个可能失败的步骤；它抛错时自身未写黑板，或写黑板过程为单次 `commitStoryState` 同步赋值要么成要么不成）。若未来在 `consumeVein` 后再追加会失败的第三方 `commit`，必须先给 `VeinLedgerService` 加 `refundVein(placementId, amount, { operationId })` 补偿接口并在 `rollback` 中调用；**首版明确禁止在此 policy 后再串其他非幂等 commit**。
3. 熟练度与剧情反馈照旧走既有 `onGatheringEvent` → `SanguoSceneCommandFlow.handleGatheringEvent`（不改动，任务里“采集铁矿”类既有目标仍然兼容 `resource.iron` 入账事件）。

---

## 3. 民夫外勤分配数据契约（玩家显式配置人数）

### 3.1 黑板持久结构

`storyState.campVeinAssignments`（只存“哪座营、在哪个矿、派几人”的配置，不存每帧位置）：

```json
{
  "campVeinAssignments": {
    "camp-s02-main": {
      "counts": { "dep-S03-iron-01": 2 },
      "porterSeq": 17
    }
  }
}
```
- `counts` 的 key 为 `direct` 矿点 `placementId`（普通对象键，不经过 `spawnWhen` 分段，无需担忧 `.` 问题），value 为正整数人数。
- `porterSeq`：该营地外勤趟次单调序号（用于生成入仓幂等键），每次有民夫**从营地出发去采矿**时在写 `storyState` 的低频阶段切换里不递增——**只在该民夫采完矿准备回程、把负重信息写一次 `inTransit` 时递增**（见 §5.4）。简化：入仓幂等键所需唯一序号直接复用 `porterSeq`，只在「一次新负重落账前生成入仓键」时递增并随该次事务写入黑板（见 §5.4 原子入仓流程）。

### 3.2 运行时内存状态（每营地 Map）

每个在外民夫对应一个复用的内存对象 `PorterState`（存于 `CampFoundationFlow` 或拆出的 `CampVeinPorterFlow` 内 `Map<workerEntityId, PorterState>`）：

```js
{
  worker,              // 民夫实体引用
  workerId,            // 缓存字符串 id，避免每帧 getComponent
  campId,              // 所属营地 id
  placementId,         // 目标矿点 placementId
  phase,               // 'idle' | 'toMine' | 'mining' | 'returning' | 'waitingSpace' | 'sheltering'
  phaseEndsAt,         // 采矿完成时钟（秒，使用 host._logisticsClock）
  retryAt,             // waitingSpace 下次重试时刻
  carryResourceKey,    // 'iron'（账本短键）
  carryItemName,       // '铁料'（缓存显示名）
  carryQty,            // 当前背负量，未卸货前绝不清零
  tripStashOpId,       // 本趟入仓幂等键（回程生成一次）
  shelteredNotified,   // 布尔，防刷屏
  lastWarnCode         // 上次提示原因，避免重复刷屏
}
```
- 内存 `PorterState` 的高频计时字段**不写 `storyState`**；只有 `counts` 分配变更与 §5.4「入仓事务 / 存档在途负重快照」才写黑板。
- 存档 capture 时（挂现有营地状态 capture 钩子），将身上 `carryQty > 0` 的民夫写入 `storyState.campPorterInTransit[campId]` 数组：
  ```json
  [{ "workerId": "bp:worker-1", "placementId": "dep-S03-iron-01", "carryResourceKey": "iron", "carryQty": 4, "tripStashOpId": "porter:stash:camp-s02-main:bp:worker-1:18", "phase": "returning" }]
  ```
  读档恢复时：先按 `tripStashOpId` 检查是否已入过仓（`addCampStock` 幂等），未入过仓的恢复 `PorterState`（`phase` 统一重置为 `'returning'` 重新走回仓库卸货；若对应 `workerId` 实体暂未生成，则暂存 `pendingInTransit` 待实体挂载或下一 tick 由空闲民夫代领/直接尝试入仓退回营地仓，**绝不丢弃 `carryQty`**）。

### 3.3 与现有 `_workerAssignments` / 民夫池的复用（避免和工位派工打架）

实查 [CampProductionStashFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampProductionStashFlow.js#L63-L87)：
- `_freeWorkers()` 取空闲民夫时会排除 `assigned`（`host._workerAssignments` 中的 entity.id）和 `host._workerWalks` 中的民夫，并受 `host.getCampBlueprintStaffCount('worker')` 数量上限约束。
- 因此外勤民夫一旦被派出，**必须立刻登记进 `host._workerAssignments`**，key 使用 `'porter:' + placementId + ':' + worker.id`（value 存 `worker` 实体引用），并同步加入既有 `_workerWalks` 寻路流程——这样现有工位自动派工（L248-273）和既有占位逻辑**自动不会抢外勤民夫**，不需要改 `_freeWorkers()` 代码。
- 反向隔离：**已经在工位上岗（`host._workerAssignments` 有非 `porter:` key）的民夫不能被外勤强抓**。`+1` 增派按钮只从“当前空闲民夫”里分配名额；如果玩家配置的 `counts` 总人数多于当前空闲民夫，超出部分显示为「待有空闲民夫后上岗（当前空闲民夫不足）」，不强行把铁匠铺里的民夫拖走。玩家若想多挖矿，去现有工位界面把工位民夫撤岗，或升 L3 增加蓝图 `staff.worker` 名额（L1=2、L2=3、L3=5，复用现有蓝图配置不改数值）。
- 召回/停工撤人：调用现有 `host._releaseWorker(stationKey)` 同源逻辑（从 `_workerAssignments` 删除、清 `_workerAnchors`、走回出生锚点 `_walkWorkerTo(anchor)`），保证民夫干净回到工位空闲池。**注意**：身上还有 `carryQty > 0` 的民夫不允许“空手回空闲池”，必须先走完 `returning` 把矿卸进仓（或仓满等位）后才释放 `_workerAssignments` 名额。

---

## 4. 外勤可绑条件与外勤 UI（玩家决定在哪挖、派几人）

### 4.1 矿点可派外勤的硬条件（不满足的行在 UI 中列出原因并禁用 `+1`）

1. 营地 `host.isBlueprintLogisticsAllowed() === true`（L2 后勤门槛，与既有判定同源；若玩家在非蓝图营地则按既有 L2 判定函数结果为准）。L1 时整个区块显示「民夫外勤采矿需营地升至 L2 军营解锁」，所有 `+1` 禁用。
2. 矿点属于 `resourceDeposits` 中 `mode === 'direct'` 的条目（`mode: 'city'` 产业矿场永不进民夫可派列表）。
3. 矿点已被揭示（`veinLedger.isProspected(depositId) === true`）。
4. 矿点未枯竭（`veinLedger.getRemaining(placementId) > 0`）。
5. **距离与场景限制（防跨半个地图派民夫）**：矿点所在 `sceneId` 必须**等于营地所在 `sceneId`**，且矿点到营地营心距离 `<= maxPorterDistance`（默认 **3600px**，配置在 `resourceDeposits.prospecting.maxPorterDistance`，可调）。超出的矿点显示「距离过远，无法由本国民夫外勤（请亲采、建分营或走运输）」。
   - 营地营心位置读取复用现有 `host.getCampCenter()`（返回当前场景局部坐标），与矿点 placement 局部坐标直接比较距离；注意坐标系一致性：民夫移动用 `host._walkWorkerTo`（场景局部坐标），因此本外勤模块内部距离统一用**场景局部坐标**（`deposit.x, deposit.y` 与 `getCampCenter()` 同属本场景局部坐标，正好一致；不要用世界坐标和 `_walkWorkerTo` 的局部坐标混用！）。
6. **守敌状态安全（仅约束 AI 民夫，不约束玩家亲采）**：
   - 若 `deposit.guardUnitIds` 为空 → 安全。
   - 若 `guardUnitIds` 非空：所列守卫中只要存在“未被确认清除”的敌人（判定规则：在当前场景 `entityStore` 中能查到对应实体且未 `isDead`/`picked` 且 faction 非己方/非 friendly；若当前场景实体表查不到该守卫 id，则检查 placement `pendingPlacementStates` 是否已有 `removed:true` 墓碑——**既没有活实体证明已死/有友好标、又没有墓碑证明已清除，即视为“守卫状态未确认”**），则外勤**暂停**，UI 显示「有守军盘踞/未确认安全，民夫不敢前往（可先亲往清剿）」。
   - 玩家亲自去把守卫杀掉（生成死亡/墓碑记录）后，守敌检查自动通过，已派名额自动复工，无需重新配置。

### 4.2 UI 落点与快照数据

- **落点**：放在 `CampBuildPanel` 的营地管理区或 `LegionPanel`「营地」页（与 M2 的远勘状态区同一面板但独立子区块「外勤采掘」）。优先放 `LegionPanel`「营地」页（跨场景也能看/管营地配置，符合现有营地运输入口习惯），并在 `CampBuildPanel` 放一个跳转到该区/同组件快照的只读摘要（若两处实现成本高，首版只做 `LegionPanel`「营地」页一处完整操作 + `CampBuildPanel` 一行状态摘要，避免两处逻辑重复）。**定稿：首版完整交互只做 `LegionPanel`「营地」页「外勤采掘」子区块，`CampBuildPanel` 只显示一行只读状态**（如 `外勤采掘：2 人 → 贫铁矿脉`）。
- 快照函数（由 `CampFoundationFlow` 薄委托调用 `CampVeinPorterFlow.getSnapshot(campId)` 生成，节流每 0.5 秒或状态变化时刷新给面板，面板 `render` 只读缓存快照，不每帧遍历实体）：
  ```
  {
    unlocked: true,
    workersInPorters: 2,
    maxWorkerBudget: 3,       // 蓝图 staff.worker 上限
    assignedTotal: 2,         // counts 总和
    inTransitNote: '',        // 如“1 名民夫携带 4 铁料返程中”或“仓满待卸：1 人”
    rows: [
      {
        placementId, name: '贫铁矿脉', resourceKey: 'iron', itemName: '铁料',
        distance: 820, remaining: 37, assignedCount: 2,
        status: 'working' | 'guarded' | 'full' | 'tooFar' | 'depleted',
        statusText: '采集中' / '守敌未清' / '仓库已满·待卸货' / '距离过远' / '已采空',
        canAdd: true, canRemove: true
      }
    ]
  }
  ```
- 每行三个按钮（`canAdd` / `canRemove` 控制禁用）：
  - `增派 1 人`（调用命令 `camp.veinPorter.adjust`，params `{ campId, placementId, delta: 1, operationId }`）
  - `减少 1 人`（`delta: -1`）
  - 区块顶部/底部提供 `召回全部外勤`（清空该营 `counts` 为 `{}`，在途带矿民夫卸完货后回空闲池）。
- **命令路由**：复用现有营地命令入口（`SanguoDomainCommandFacade` 或 `CampFoundationFlow` 已注册的 `camp.*` 命令族，参照 `camp.transfer` 注册方式在 `SceneCampLogisticsFlow` 或营地命令注册处加 `camp.veinPorter.adjust`）。命令内做全量预校验（营地归属玩家、`mode:'direct'`、已揭示、未枯竭、`0 <= newCount`、`assignedTotalAfter <= 可分配民夫上限`、距离达标），校验失败返回 `{ ok:false, code, hint: 中文提示 }` 并原样展示给玩家，不改部分数据。

---

## 5. 民夫单趟执行状态机（精确流程）

### 5.1 `idle` → 派岗 → `toMine`
- 触发：分配同步器（每次配置变更、民夫卸货完成、战祸结束、低频每 1 秒兜底检查一次，只遍历当前营 `counts` 涉及的那几个矿点，不全图扫描）发现某矿 `counts[placementId]` 大于当前已为该矿工作的民夫数，且营地有可拉出的空闲民夫（不在 `_workerAssignments` 非本矿 key 中、不在 `_workerWalks` 中）。
- 动作：
  1. 全量检查停工条件（§6）：矿未空、距离达标、守敌已清、非战时避难。
  2. 取一个空闲民夫实体，登记 `_workerAssignments['porter:' + placementId + ':' + worker.id] = worker`。
  3. 创建 `PorterState`（`phase: 'toMine'`, `carryQty: 0`），调 `host._walkWorkerTo(worker, { x: deposit.x + 24, y: deposit.y + 20 }, { onArrive: ... })` 走向矿点旁。

### 5.2 `toMine` → `mining`
- 到达回调（或 `_updateWorkerWalks` 完成航点）触发：将 `phase` 置为 `'mining'`，设置 `phaseEndsAt = clock + mineWorkSeconds`（默认 **8 秒**，配置 `prospecting.porterMineSeconds`）。
- 寻路不可达兜底：若 `_walkWorkerTo` 进入等待重试态，复用现有逻辑每 2 秒在碰撞签名变化时重试；额外加一条：从出发起超过 `porterUnreachableGiveUpSeconds`（默认 **45 秒**）仍未到达矿点，则放弃本次空跑（身上无矿，零损失），释放该民夫回空闲池，给该矿点标 `statusText: '道路受阻（栅栏/地形）'` 并提示一次玩家检查营门或道路，**不在后台死循环每 2 秒空耗寻路**（安全/可达性：矿点配在栅栏外，玩家若关门把矿围在墙外或围死，民夫提示受阻而不是穿墙！）。

### 5.3 `mining` → 真实扣账本 → `returning`
- 到达 `phaseEndsAt` 时（每帧 `update` 只遍历 `PorterState` Map，通常 ≤5 个/营，开销可忽略）：
  1. 若身上已有 `carryQty > 0`（不应发生，防御性）→ 直接转 `returning`。
  2. 检查矿点剩余：若 `veinLedger.getRemaining(placementId) <= 0` → 转 §6 `depleted` 撤回流程。
  3. 本次计划采集量 `want = nodeBase.yieldPerGather`（贫矿 4、富矿 6，取自库配置）。
  4. 调 `veinLedger.consumeVein(placementId, want, { operationId })`：
     - **幂等键设计（关键防双扣/防重放）**：民夫每趟开采使用**持久自增序号生成的新键**，由 `VeinLedgerService.consumeVein` 原生支持：当调用方不传显式 `operationId` 而传 `{ autoOperationKeyPrefix: 'porter-mine:' + campId }` 时，`VeinLedgerService` 在扣减的**同一次 `storyState` 提交事务内**读取并自增 `storyState.veinAutoSeq`（顶层数字，缺省 0），以 `${autoOperationKeyPrefix}:${nextSeq}` 作为本次扣减的持久幂等键一并登记。这样即使读档，序号也严格递增，永远不会复用旧键导致“民夫白干”；同时扣减动作若因崩溃重放同一内存阶段，阶段切换也在同一原子步骤完成。手采则继续传显式 `operationId` 走纯幂等分支。
     - 返回 `accepted`（可能是 0，若刚才被手采挖空）：
       - `accepted <= 0` → 不背矿，按 §6 采空撤回。
       - `accepted > 0` → 写入民夫 `PorterState`：`carryQty = accepted`、`carryResourceKey = deposit.resourceKey`、`carryItemName = 查表中文名`、`phase = 'returning'`，并生成 `tripStashOpId = 'porter:stash:' + campId + ':' + nextSeq`（复用同一个 `veinAutoSeq` 的 `nextSeq` 拼串即可，本趟内固定不变）。
  5. 同步 live 实体余量（若矿实体当前就在场景中活着，民夫就在它旁边挖）：`consumeVein` 只改了黑板账本，**必须立刻把差值同步到旁边的 live 矿实体**——令 `node = liveEntity?.getComponent?.('resourceNode')`，若存在则 `node.remaining = res.remaining`、`node.depleted = res.depleted`，且当 `res.depleted` 时调用 `placements.tombstonePlacement(placementId, { reason: 'resourceNodeDepleted' })` 立即下架（民夫模型站在旁边看着矿脉被挖光消失，完全自洽！）。若实体未加载（离屏/相邻 chunk 边缘未生成）则跳过实体同步，下次生成时由 §4.4 `alignEntityNode` 对齐。
  6. 调 `host._walkWorkerTo(worker, stashPosition, { onArrive: tryUnload })` 回仓库卸货点（`stashPosition` 取现有粮仓位置 `host._placementPositionById('granary')` 或既有 `_stationViewPosition` / 营地仓入口坐标，若无粮仓建筑则取 `host.getCampCenter()`，与现有工位产物入仓锚点一致）。

### 5.4 `returning` / `waitingSpace` → 原子入仓（仓满绝不吞矿）

`tryUnload(porter)` 流程：
1. 预检营地剩余容量：`carryResourceKey` 若属于 `foodLedger` 的不限量资源（`_isUncappedStockResource`）则必可入；否则比较 `currentUsed + carryQty <= camp.capacity`（只读预检，不修改库存）。
2. 若容量不足 → 将 `porter.phase = 'waitingSpace'`，`porter.retryAt = clock + 3`（每 3 秒重试一次，O(1) 判断），`porter.carryQty` **保持原值不变**，不重新出发。首次进入 `waitingSpace` 时屏显一次提示（冷却 60 秒防刷）：
   `仓库已满：外勤民夫携带的铁料暂未卸货，请使用库存或扩建仓储后再运。`
3. 若容量足够 → 调 `foodLedger.addCampStock({ campId, entries: { [porter.carryResourceKey]: porter.carryQty }, operationId: porter.tripStashOpId })`：
   - 返回 `ok === true`（含 `idempotent: true`）→ 说明这一笔货**已确定在仓里**（或之前已加过，幂等保护），此时才清零 `porter.carryQty = 0`。
   - 返回 `campCapacityExceeded`（并发下容量被别人抢先占了）→ 回到 `waitingSpace` 等待，**不清 `carryQty`**。
   - 其他错误 → 停在 `waitingSpace` 每 5 秒重试并 `console.warn` 一次，绝不丢 `carryQty`。
4. 卸货成功后（**先缓存局部变量 `deliveredQty = porter.carryQty` 再清零，防止后续事件发 0**）：
   - 头顶/仓库处飘字：`+铁料×4`（查中文标签表 `iron:'铁料', wood:'木材', food:'粮食', herb:'草药'`，颜色 `#8fd6a1`；不再使用可能显示英文 `iron` 的裸 fallback）。
   - 调 `scene.syncWarLogisticsState?.()` 同步后勤状态。
   - 发布持久应用事件 `camp.veinDelivered`（供任务目标与教程结束判定，登记进 `project/triggerCatalog.json`）：
     `publishApplicationEvent('camp.veinDelivered', { campId, placementId: porter.placementId, workerId: porter.workerId, itemKey: porter.carryResourceKey, itemId: 'resource.' + porter.carryResourceKey, quantity: deliveredQty, operationId: porter.tripStashOpId, day: currentDay }, { operationId: 'application:camp.veinDelivered:' + porter.tripStashOpId, sceneId })`，并调用 `scene.context?.services?.tutorialFlow?.notify?.('campVeinDelivered', 同一 payload)`。注意 `camp.veinDelivered` 在 `commitStoryState`/入仓持久成功后发布，若 `publishApplicationEvent` 异常只 `console.warn` 不回滚已入仓货物（事件幂等键保证补发不重复）。
   - 检查该矿在 `counts` 中是否仍需要这么多民夫：需要且未触发停工条件 → 立即开始下一趟 `toMine`；不需要（玩家减少了人数或点了召回）→ 释放 `_workerAssignments` 岗位、从 `porters` Map 移除、民夫走回出生锚点回空闲池。

---

## 6. 保护性停工与恢复条件汇总

| 情形 | 触发判定（明确条件） | 在途带矿民夫处理 | 空手/途中民夫处理 | 恢复条件（自动/玩家） |
|---|---|---|---|---|
| 矿脉采空 | `veinLedger.getRemaining(placementId) <= 0` | 继续走回仓把身上矿卸完，卸完释放回空闲池 | 立即停脚回营释放回空闲池 | **不自动恢复**；自动把 `counts[placementId]` 清 0 写回黑板并提示一次「矿脉已采空，外勤民夫已撤回」 |
| 仓库已满 | 卸货预检容量不足 | 在 `waitingSpace` 原地等卸（保留 `carryQty`） | 无新货可采（若库存仍满，空手民夫不再派去采——在派岗前也检查一次仓库余量：剩余容量 < 1 趟量时直接不派新趟，全员原地休整，避免全民夫堵在矿边） | **自动**：每 3 秒重试，玩家消耗/运走仓库物资腾出空间后自动卸货复工 |
| 战时避难 | `host._wartimeSheltered === true`（既有 M7 战争避难状态） | **先保人**：打断去矿/回程寻路，携带 `carryQty` 走向火堆避难点（沿用 `_walkWorkerTo` 到 `shelterPoint` 坐标）；战停解除后若 `carryQty > 0` 先去 `returning` 卸货再继续挖 | 走向火堆避难点，停战前不参与派岗 | **自动**：`_wartimeSheltered` 变回 `false` 后，下一 tick 自动恢复（沿用现有战后复产习惯），UI 显示「战时避难中（战后自动复工）」 |
| 守敌未清/未确认 | §4.1 第 6 条守卫判定不通过 | 已在矿边采到手的矿仍带回仓（不黑掉已有矿），卸完后若仍未安全则留营休整 | 不出发，留营待命（释放占用的物理移动，但名额标记 `pausedByGuard`） | **自动**：守卫被清剿/墓碑确认后自动复工 |
| 道路受阻超时 | `toMine` / `returning` 寻路等待累计超 45 秒 | `returning` 超时：原地重试等待门开，不弃货；向玩家提示「外勤民夫被栅栏/门阻挡，请开门或调整道路」（冷却 60s） | 放弃该次空跑释放回空闲池，提示检查道路 | `returning` 由玩家开门/拆障后重寻路自动送达；空手民夫等玩家调整配置或重派 |
| 玩家手动减员/召回 | `camp.veinPorter.adjust` 减少 `counts` 或清空 | 身上矿卸完后释放回空闲池 | 立即释放回空闲池 | 玩家再次 `+1` 增派 |

---

## 7. 仓库显示与键口径一致性核对

1. **入仓键**：`entries` 用 `{ [porter.carryResourceKey]: qty }`，而 `deposit.resourceKey` 在 M1 定义中就是 `'iron'`（与 `foodLedger` 账本键一致）。为防未来配置写错，入仓前统一调用 `BuildingBlueprints` 的资源→账本键规范化函数（若该转换函数目前未导出，在 [BuildingBlueprints.js](file:///d:/yijian18-engine/src/core/blueprint/BuildingBlueprints.js#L102) 对应转换处导出纯函数 `toLedgerResourceKey(idOrKey)` 并复用，`resource.iron → iron`、`resource.wood → wood`），禁止在 `CampVeinPorterFlow` 手写字符串替换 `.replace('resource.', '')`。
2. **升级扣费同源**：营地 L2/L3 升级扣铁走的是 `foodLedger` 营仓账本键（`BuildingBlueprints` 规范化后的 `iron`）。民夫入的 `iron` 与玩家手采后通过仓库容器存进来的 `resource.iron` 必须汇入**同一个 `camp.stock.iron`**。实施 M3 时核对 [CampStockContainerAdapter.js](file:///d:/yijian18-engine/src/core/scene/CampStockContainerAdapter.js) 的 `bagRows` 存取映射：若它当前把 `resource.iron` 存到别处而非 `camp.stock.iron`，修正其映射走 `toLedgerResourceKey(itemId)`（并同步检查既有测试对 `bagRows` 的预期，必要时更新测试并记录原因），保证「背包里存的铁」和「民夫背回的铁」在同一行库存数字里相加，升级时一起可用。
3. **仓库面板可见性**：营地页仓库区确保能看到 `粮草 / 木材 / 铁料` 的实时余量（读取同一 `camp.stock`）。若 `CampBuildPanel` 现在只显示粮草数字，补两行简单文本即可，不另建库存账本。

---

## 8. 与存档、蓝图实例和跨场景的边界

- **跨场景离线时民夫怎么办**：当玩家离开营地所在场景（流式卸载或切换到别的 `Sxx` 场景）时：
  - 场景内实体行走表演（`_walkWorkerTo`）随场景实体休眠/暂停；为保持“离屏也在真实采矿”的经济一致性，跨场景驻留期间采用**低频时间片折算**：在营地状态随 `settleDay` 或跨场景 tick 结算时，按离线经过的现实秒数（或游戏内时间，按统一 `logisticsClock` 差值）对每个已配置 `counts` 模拟 N 趟循环（每趟周期 = `采矿 8s + 估算往返时间（2 * distance / walkSpeed 70px/s）`），同样走 `consumeVein` 扣真储量与 `addCampStock` 真实入仓（容量满或矿采空即停止后续趟次），并受守敌与 `wartime` 规则约束！
  - **更简单且零漂移的首版定稿**：离场景时不做逐趟模拟，而是按**单位时间产率聚合结算**：`离线秒数 / 单趟周期秒数 = 完整趟次数`（向下取整，不满一趟的余数时间记录在营地状态 `carryOverSeconds` 下次累加，**不浪费玩家已配置的时间**），每批结算最多推进 `min(完整趟次数, 100)` 趟防死循环，循环内逐趟调 `consumeVein` 与 `addCampStock`（仓满/矿空立即 break，剩余时间转入 `carryOverSeconds` 还是清零？矿空直接清零停止；仓满则保留时间不合理（像凭空囤矿），规定**因仓满中断时剩余离线时间作废并记录提示「离线期间仓库曾满仓，部分外勤产出未入仓」**——不对，这也像吞矿。最公平的做法：**离线结算按趟检查容量，第一趟放不下就直接停止，剩余所有离线时间不再产矿（因为仓满了民夫自然停工等着）**，记录未产出时间，等仓有空间后再继续？离线时间已过无法补。简单直白规则：**离线结算只结算“仓能装下 + 矿还有货”的那些趟，装满仓库或采空矿脉即停止结算剩余时间**，这与在线时“仓满停工等待”的经济结果完全一致（在线时仓满后也是不产新矿的）！没有凭空产矿、没有吞已产矿（因为离线抽象里还没扣矿的趟根本没采）——**逻辑严密且无需补偿**。
  - 在途已扣矿未入仓的负重（`carryQty > 0` 的 `PorterState`）在离线结算前**先强制尝试入仓**（能入则入，入不了保留在 `inTransit` 不丢）。这样玩家离开场景几天回来，能看到：矿脉储量确实少了、营地仓确实多了铁（直到仓满或矿空）、没有一分虚空铁。这个离线规则既符合现实又极易单测，定稿采用！

---

## 9. M3 改动文件预估与单测清单

### 9.1 改动文件

| 文件 | 改动要点 |
|---|---|
| `example/sanguo_zhangjiao/systems/CampVeinPorterFlow.js` | 新建民夫外勤子模块（与 `CampProductionStashFlow` 同目录/同 `host` 委托模式），承载分配读写、派岗/撤岗、`PorterState` 状态机、离线趟次聚合结算、快照生成 |
| `example/sanguo_zhangjiao/systems/CampProductionStashFlow.js` | ① `update` 每帧调度挂一行 `host._campVeinPorterFlow?.update(deltaTime)`（按既有 `host` 薄委托惯例）；② 确认 M1 退役后的旧 `_porter` 虚空矿线不再执行；③ 工位自动派工继续走原 `_freeWorkers`（靠 `_workerAssignments` 自动避开外勤民夫） |
| `example/sanguo_zhangjiao/systems/CampFoundationFlow.js` | 增加宿主薄委托与 `PorterState` 容器字段初始化/读档恢复、`getCampVeinWorkSnapshot(campId)`、`adjustCampVeinPorter(...)` |
| `example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js` | `prepareGatheringSettlement` 在原政策通过后增加 `direct` 勘探矿账本 policy 分支（§2.3） |
| `src/systems/GatheringSystem.js`（仅当实查 context 缺实体引用时） | `_prepareSettlementPolicy` 组 context 处仅追加 `nodeEntity: session.nodeEntity` 一个只读字段（1 行透传） |
| `src/core/blueprint/BuildingBlueprints.js` | 导出账本键规范化纯函数 `toLedgerResourceKey`（复用内部既有映射，不改行为） |
| `src/systems/VeinLedgerService.js` | 补充 §5.3 第 4 步的 `{ autoOperationKeyPrefix }` 自增序号幂等分支（同事务自增 `storyState.veinAutoSeq`），供民夫无显式 operationId 的新趟扣减使用 |
| `src/core/scene/SceneCampLogisticsFlow.js`（或现有 `camp.*` 命令注册处） | 注册命令 `camp.veinPorter.adjust`（payload `{ campId, placementId, delta }` / `{ campId, clearAll: true }`）与快照查询 |
| `example/sanguo_zhangjiao/project/triggerCatalog.json` | 登记 `camp.veinDelivered` 事件 schema（中文标签：`民夫运矿入仓`；字段 `campId, placementId, workerId, itemKey, itemId, quantity, operationId, day`）供任务/触发器编辑器选择 |
| `example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js`（教程信号补齐核对） | Grep 项目现有 `tutorialFlow.notify('gatheringCompleted'` 调用点；若现有 `gatheringCompleted` 教程信号的 payload 未带 `itemId`，统一透传带 `itemId` 的采集结算 `data`（本表外不重复造信号，若现有调用已带 `itemId` 则无需改动） |
| `src/ui/LegionPanel.js`（营地页） | 增加「外勤采掘」子区块（调用上述命令与快照，不直接 new Flow）与进行中远勘的跳转/并列表述；手柄/键盘导航索引同步纳入新区块按钮 |
| `src/ui/CampBuildPanel.js` | 仓库显示补齐木/铁行（读同一 `camp.stock`），一行只读外勤摘要 |
| 营地状态 capture/restore 落点 | 写/读 `storyState.campPorterInTransit` 与离线时间差结算调用 |

### 9.2 单测清单（实现 M3 时编写，本轮不运行）

1. **手采 policy 正路径**：`direct` 矿余量 45，玩家一次采 4 → 背包 +4、实体 `remaining` = 41、账本 `veins.remaining` = 41（**不多扣也不少扣**），工具耐久 -1。
2. **手采 policy 回滚**：模拟 `consumeVein` 返回 `accepted !== accepted` 或抛错 → `GatheringSystem` 结算返回失败，背包数量复原、`node.remaining` 复原、工具耐久复原、`forgetOperation` 被调用。
3. **手采非勘探矿不受影响**：S01 枯木、S09 粮仓散粮（原 `scenePolicy` 特殊政策）走原逻辑，结果与改动前一致。
4. **实体与离屏一致性**：矿点 A 余量 40；民夫离屏采走 8（余 32）；随后 spawn 矿实体 → `alignEntityNode` 使 live 节点 `remaining = 32`；玩家手采 4 → 两边都变 28。
5. **民夫完整趟**：`toMine` 到位 → `mining` 8 秒 → `consumeVein` 扣 4 → 民夫 `carryQty=4` → `returning` → 入仓 `addCampStock` +4、营仓 `iron` +4、`carryQty` 清 0；进入下一趟生成不同 `tripStashOpId`。
6. **仓满不吞矿**：仓容量满时 `tryUnload` → 进入 `waitingSpace`、`carryQty` 仍为 4、账本 `veins` 不二次扣；腾出容量后下一次重试入仓成功，`carryQty` 才归 0。
7. **幂等入仓重放**：模拟入仓成功但崩溃前内存未清，恢复同一 `tripStashOpId` 与 `carryQty` 再调 `tryUnload` → `addCampStock` 幂等命中不加第二次，随后清 `carryQty`。
8. **采空解绑与永久下架**：最后 3 铁被采走后 `remaining=0` → `tombstonePlacement` 写入 `removed:true`；`counts[placementId]` 自动清 0；即便 `prospected` 仍为 true，重新 `shouldSpawn` 也返回 false（不复活）。
9. **守敌与战时避难**：`guardUnitIds` 有未确认清除守卫 → 不派新趟，玩家手采仍可正常采；战时 `_wartimeSheltered=true` 民夫去火堆、带矿不丢，战后自动续运。
10. **民夫名额与工位互斥**：外勤民夫出现在 `_workerAssignments` 后，工位自动派工不会选到他们；工位已在岗民夫也不会被外勤 `+1` 强拉；减少外勤人数后民夫卸完矿回归空闲池。
11. **离线聚合结算**：营地离线 1000 秒，按单趟周期折算趟数逐趟真扣真入，遇到矿空或仓满即停，储量与入仓量守恒；在途未卸矿优先入库。
12. **`toLedgerResourceKey`**：`resource.iron → iron`、`iron → iron`、`resource.wood → wood`。

---

## 10. M3 验收标准

1. 玩家亲手挖矿脉：铁镐与读条正常，挖多少背包多 `resource.iron`、矿脉余量与账本 `remaining` 就同步少多少；采空后矿脉实体永久消失，重进场景与读档均不复活。
2. 玩家在营地页把 2 名民夫派去已探明矿点：能在大世界看到民夫走向矿点、驻留采集、背回仓库并跳 `+铁料×N`；营地 `iron` 库存与矿脉余量严格守恒（入仓累计 + 民夫在途背负 + 玩家中途手采 = 初始总储量 - 当前 `remaining`）。
3. 仓库塞满时民夫带着矿等卸货、不吞矿、不去重复扣储量；玩家运走/用掉库存后自动卸货继续。
4. 民夫外勤不消耗玩家背包铁镐耐久；外勤民夫不会被铁匠铺自动派工抢走，也不会强拉铁匠铺工人；切场景离线一段时间后结算结果与“留在原地跑同样时间”在仓满/矿空边界上一致（都不超产、不虚空）。
