# M4 · 城池辖区产业、粮耗闭环与流通采购

> 所属总纲：[spec.md](spec.md) · 原前置依赖：M1~M3（**2026-12-30 按用户指定 M4 独立先行落地**，与 M1~M3 的解耦边界见 §0.3）。
> 覆盖里程碑：**M4（城池辖区产业与粮耗闭环）**。本里程碑接通城池日推进、辖区产业产出、人口粮耗饥荒、产业控制权随城易主、剧情损毁联动与城池↔营地采购/调运。
> **实施状态：M4 已实现（2026-12-30）；新单测已编写但未运行（遵循项目“不主动运行测试”规则）。**
> **粮草计量单位定稿（2026-12-30 用户拍板）**：**1 粮 = 1 斗（1 斗 = 10 人日步兵口粮）**。全游戏军民两端人日耗粮统一为 `0.1 粮/人·日`（步兵/弓兵 0.1、骑兵 0.2），`dailyFoodPerCapita` 定稿 `0.1`。下文未特别说明处若仍出现历史推荐值 `0.01`（1 人日=0.01）或农田 `16~24`，均以此定稿及 §0.5 为准。

---

## 0. M4 落地实施记录（2026-12-30）

### 0.1 已落地的文件与方法

- **`src/core/blueprint/BuildingBlueprints.js`**：新增导出 `toLedgerResourceKey(itemId)`（与既有 `toCampResourceKey` 同口径：`resource.wood → wood`、`currency.copper → copper`、裸键原样）。
- **`src/systems/MultiSourceDispatch.js`（新增纯模块）**：
  - 纯函数 `planMultiSourceTransfer({ targetCampId, deficits, sources, capacityRoom })` → `{ sourcePlan, filledEntries, remainingDeficits, remainingMissingTotal, totalMovedQty, fullyCovered }`（跳过目标营自身与围城城源、支持 `capacityRoom` 容量上限、绝不虚空补差）；
  - 统一文案常量 `CAMP_TRANSPORT_LABELS`（`dispatch: '一键调度'`、`emergencyFood: '紧急调粮'`、`emergencyFoodFull: '紧急调粮（补军队口粮）'`、`emergencyFoodTitle: '紧急军粮调拨'`、`dispatchHint` 等）、`RESOURCE_LABELS`、`resourceLabel`、`formatResourceEntries`。
- **`src/systems/CityAdministrationService.js`**：
  - `DEFAULT_CITY_ADMIN_CONFIG` 新增默认项（**默认值保持旧行为**：`morale.famine.useDailyUpkeepModel: false`、`graceDays: 2`，`production.siteRecoveryPerDay: 0.05` / `hinterlandMode: 'sites'` / `ironYieldScale: 1`，`population.dailyFoodPerCapita: 0.1`，`market` 默认 `{ playerFactionId:'yellow_turban', prices:{food:3,wood:4,iron:10}, allowedResources:['food','wood','iron'], purchaseBatchMax:50 }`）并扩展 `mergeConfig`；`setCity` 在 `factionId` 缺失时由 `initialFactionById` 补齐（显式换旗后的值不覆盖）。
  - `computeCityProduction` 扩展可选 `hinterlandSites` / `resourceSiteStates`：城有辖区产业时实物产出完全由辖区产业决定（控制权系数 × 完好度 × `baseYieldPerDay` 汇总后乘民心与等级系数），建筑表仅允许贡献 `coin`，铜钱税照旧；明细不混入 `production` map。新增纯函数 `resolveDailyUpkeepFamine`。
  - `settleDay` 新增 `useDailyUpkeepModel === true` 分支（旧 `false` 分支代码原样保留）：产出上账 → `ceil(population.total × dailyFoodPerCapita)` 人口日耗先扣 → 本城归属且无 `storyDamageTag` 产业按 `siteRecoveryPerDay` 自然修复（一次性批量写回 `resourceSites`）→ 新饥荒判定（宽限期不扣分、足额吃粮 `foodDeficitDays` 递减恢复）→ 兵源/驻军补给与原有事件字段全部保留，明细附在 `changes[i].siteBreakdown`。
  - 新增 `commitCities()` 与辖区产业/采购方法：`getSiteState`、`listCityHinterland`、`applySiteDamage`（`appliedOps` 幂等）、`repairSite`（清标记与损毁）、`syncHinterlandOwnersForCity`、`alignFollowHostOwners`、`applyStoryDamageLinks`（`appliedStoryTags` 一次性标记，抢修后事实仍为真也不复发）、`purchaseResources`（纯城侧校验/扣城库/全额货款入 `city.resources.coin`/`purchaseOperations` 持久幂等）、`rollbackPurchase`（原子回滚城库/金库/幂等记录）；`captureCity` 同步产业归属。
- **`src/systems/FoodLedgerSystem.js`**：新增 `previewEmergencyRations(armyId, { amount })`（只读预演补至脱离断粮线的 food 量，0 需求时按 `config.emergencyRelief.fallbackFood` 默认 10 兜底，受粮袋容量上限约束）与 `grantEmergencyRations({ armyId, amount, operationId, day })`（直补 `army.supply.food`、脱离 `empty`/`collapse` 并清 `starved`/`emptyDays`，`operationId` 入 `appliedOperations` 幂等，计 `supplyBalance.transferred` 并发 `army.rationsGranted`）。
- **`example/sanguo_zhangjiao/systems/CampUpgradeTransportFlow.js` 与 `CampFoundationFlow.js`（已加委托）**：
  - `_chargeCampTransportFee` 保留实物铜钱道具优先兼容，随后补充扣除个人钱包 `stats.gold`（实查 `ItemLifecycleService` 货币直入个人钱包 `stats.gold`）与军饷账本 `inventory.removeLedger('currency.copper')`，再扣营仓 `copper`（最后是否扣营仓 `food` 抵运费由第 4 参 `allowCampFoodFallback` 控制，默认 `true`）；带 `operationId` 成功扣缴后写入 `ledger.appliedOperations` 实现真幂等。**2026-12-30 测试抓漏修正**：一键调度、城池采购、手动单趟与自动循环运输调用时传 `allowCampFoodFallback: false`，防止玩家铜钱不足运费时把**刚运抵入仓的粮食又扣去抵运费**（回吸导致升级粮消失并误报 `transportLossShortage`）；仅紧急军粮调粮保留默认序列。另修两处旧代码把 `listCamps` 方法当数组写的 `Array.isArray(ledger.listCamps)`（恒为 false 导致自动源漏掉所有玩家营地），统一改为 `typeof ledger?.listCamps === 'function'`（`_buildMultiSourceCandidates` 与 `getCampUpgradeSnapshot`）。
  - `dispatchCampUpgradeFromSources`（`requestCampUpgradeTransport` 与 `requestCampUpgrade({ dispatchTransport:true })` 均改道至此）：多源规划 → 原子扣各源（失败逆序全额退源）→ `addCampStock` 入目标仓（容量按 `_campCapacityRoom` 预限，失败全额退回各源原货）→ 合并收一次运费 `computeCampTransportFee(totalMovedQty)` → 过遇袭 → 满足全部需求才调 `requestCampUpgrade` 执行正常本地扣费升级。库存不足返回 `partialMultiSourceStock`（`totalMovedQty === 0` 不调运不扣费）；遇袭折损导致仍差量返回 `transportLossShortage`。
  - `requestEmergencyFoodRelief`（`requestCampUpgradeEmergencyRemote` 与 `requestCampUpgrade({ emergencyRemote:true })` 均改道至此）：非 `'food'` 经 `toLedgerResourceKey` 归一后返回 `emergencyFoodOnly`（`codeMessage: '紧急调拨仅限军粮保命，木材铁料请使用一键调度或采购'`）；非断粮/非低士气返回 `emergencyNotEligible`；通过 `ledger.grantEmergencyRations` 直补目标军团随身粮并按 `computeCampTransportFee(补粮量)` 收一次运费。
  - 单趟 `requestCampManualTransport` / `requestCampManualTransportForUpgrade` / `registerAutoTransportRoute` / `_processAutoTransportRoutes` / `setupCampUpgradeAutoRoute` 支持 `sourceKind: 'camp' | 'city'` 双源真扣（围城城源拒绝 `siegeNoTransportOut`），持久路线增加 `sourceKind`/`sourceId`（旧档缺 `sourceKind` 视为 `'camp'`），目标容量预检防吞货。
  - `requestCityToCampTransport`（§5.2 **情形 B**：实查 `city.transportDispatched` 在运行时无押运承运消费者，故复用真源单趟运输链作为唯一轻量适配器，无第二条运输链）、`requestCityPurchaseForCamp`（扣 `stats.gold` 其次军饷 → `purchaseResources` → `addCampStock` → 扣运费，失败/容量不足全额退款退城；同 `operationId` 随城状态持久幂等）、`requestHinterlandSiteRepair`（扣背包木/铁材料后调 `cityAdmin.repairSite`）。`storyAuto` 剧情自动升级原路径保留。
- **接线与命令**：
  - `SceneArmyOrderFlow._settleSupplyMoraleIfNeeded`：在 `ledger.settleFields` 之后、`ledger.settleDay` 之前执行 `applyStoryDamageLinks` → `alignFollowHostOwners` → `cityAdmin.settleDay({ day })` → `cityAdmin.commitCities()` → `scene.syncWarLogisticsState()`（日结末补 `syncWarLogisticsState` 同步 `foodLedger` 镜像）。关键：实查 `applyWarLogisticsSnapshot` 会从 `warState.logistics.cityAdmin` 调 `restore` 回灌内存城库，因此 `commitCities`（写 `locationStates`）与 `syncWarLogisticsState`（写 `warState.logistics`）两步必须成对执行。
  - `citySettlementAssembly`：传 `hinterlandSites` / `commitCities` / `readResourceSiteStates` / `commitResourceSiteStates` / `initialFactionById`（从 `worldLocations` 补齐 8 城归属），装配完成先跑一次 `applyStoryDamageLinks` 做对账。
  - `SanguoGameLoaderCoordinator`：`cityAdminSystemConfig` 注入 `readResourceSiteStates` / `commitResourceSiteStates` 读写 `storyState.resourceSites`。
  - `cityInteractionAssembly`：`syncCityFaction` 换旗时调 `syncHinterlandOwnersForCity`，并在 `city.factionSynced` payload 与返回值附带 `changedSiteIds`。
  - `SceneGameplaySystemAssembler`：`city.transport` 成功后补 `commitCities`+`sync`；新增 `city.purchaseResources`、`city.siteRepair` 命令。`SanguoDomainCommandFacade` 新增 `scenario.command` 路由：`camp.transport.emergencyFood`、`camp.transport.city`、`camp.transport.purchase`、`city.hinterland.repair`、`city.hinterland.damage`。
- **配置 `example/sanguo_zhangjiao/game.project.json` 与停用虚空矿线**：
  - 新增顶层 `cityAdmin`：`useDailyUpkeepModel: true`、`graceDays: 2`、`dailyFoodPerCapita: 0.01`、`siteRecoveryPerDay: 0.05`、`market` 与 `hinterlandSites`（覆盖全部 8 座 `locationStates` 城，共 21 条农田/林场/矿场，`depositId` 暂置 `null`；各城农田基础日产 120~210 斗按民心/等级系数折算均高于人口日耗（100/200 斗），开局净粮为正、铜钱税日增）；`city.s05_wancheng` 的 `site-S05-wancheng-mine` 配置 `storyDamageLinks` 绑定实查路径 **`s05Mine.collapseCommitted`**（`setDamageRatio: 0.8`，`storyDamageTag: 'mineCollapse'`）。`logistics.campUpgrade` 增加 `multiSourceDispatchEnabled: true`、`emergencyReliefResource: 'food'`。
  - `S02ArmyRescueFlow.js`：`logistics.minePoint` 改为 `null`（`CampProductionStashFlow` L587 在 `!minePoint?.placementId` 时直接 return），**立即停掉旧脚夫 45s→iron:4 虚空铁入营仓**，防止污染 D4-A 真源调运。
- **UI（按钮文字、小字说明与行为一致）**：
  - `CampBuildPanel`：升级行按钮统一用 `CAMP_TRANSPORT_LABELS`（「一键调度」「自动运输」「紧急调粮」），造价显示中文资源名；新增升级行下方小字行显示「一键调度：从本方各营地与己方城池按库存调货，需支付运费」与「紧急军粮调拨：补入军粮 N（运费 M 铜钱）」；「紧急调粮」按军队断粮/低士气显示（不再受建材缺口有无限制）。
  - `LegionPanel`：营地页按钮统一常量文案（「一键调度」「单趟」「自动运输」「紧急调粮」），明细行显示中文缺口及紧急调粮补粮量/运费；新增「城池采购」区（列己方非围城城库存，提供「买铁10 / 买木10 / 买粮10」按钮，payload 走 `action: 'purchase'` → `executeCampManagementAction` → `requestCityPurchaseForCamp`），`_desiredHeight` 同步扩容。
  - `S02ArmyRescueFlow.executeCampManagementAction` 透传 `sourceKind`/`sourceCityId`/`sourceCampId`，支持 `purchase`/`cityTransport` 动作，统一优先用 `outcome.codeMessage` 并尊重 `tipShown` 防双提示；`ArmyCommandCatalog` 运输提示文案同步。
  - `WorldMapRenderer` / `WorldMapPanel` / `ScenePanelLayout`：据点抽屉详情新增「人口日耗」（含余粮可支天数）与「辖区产业」（各产业正常/受损%/封路/失控状态）两行（数据来自 `cityAdmin` 实时计算，`getCityHinterlandSummary` provider 注入）。

### 0.2 测试清单与旧断言核对（本轮未运行任何测试）

**新增测试文件（已做 `node --check` 语法检查，未运行 vitest）：**
1. `src/systems/MultiSourceDispatch.test.js`：纯规划顺序/自源排除/围城排除/`capacityRoom`/`partialMultiSourceStock` 剩余缺口/键归一与文案常量。
2. `src/systems/CityHinterlandEconomy.test.js`：辖区产出与控制权/受损/民心等级系数、`production` 不混明细、新模型日耗与 `graceDays=2` 饥荒及恢复、旧分支零变化、自然修复跳过剧情标记、`s05Mine.collapseCommitted` 一次性塌方与抢修后事实仍为真不复发、`applySiteDamage` 幂等、换旗同步与 `initialFactionById` 补齐、`purchaseResources`/`rollbackPurchase` 幂等与回滚、`FoodLedgerSystem.grantEmergencyRations` 补粮脱离断粮/部分补粮落 tight/幂等且不碰营仓。
3. `test/campUpgradeTransportD4A.test.js`（真实 `FoodLedgerSystem` + 真实 `CityAdministrationService` + `CampUpgradeTransportFlow`）：城源单趟扣城库落盘与围城拒绝、旧档无 `sourceKind` 路线兼容与城源自动运输、一键调度多源真扣只收一次合并运费并升级、任一源失败全额回滚、库存不足 `partialMultiSourceStock` 不虚空补不升级与 `totalMovedQty=0` 不扣费、遇袭折损 `transportLossShortage` 不升级保留到货、紧急调拨建材拒绝/资格拒绝/断粮补随身粮扣运费幂等/低士气可触发/与升级缺口解耦、城池采购金库入账/幂等/容量并发失败全额退款退城、抢修扣背包材料、加载真实 `config/building-blueprints.json` L3（300木/150铁/300粮）跑通多源凑货升级。

**旧测试断言核对结果：0 条旧断言需要修改**（逐文件检索核实）：
- `CityAdministrationService.test.js`、`FoodLedgerSystem.test.js`：所有旧测试不传新开关（`useDailyUpkeepModel` 默认 `false`、`hinterlandSites` 默认 `[]`），旧分支逐字保留，`resolveFaminePenalty` 签名未动，断言无需改动。
- 全仓检索 `requestCampUpgrade`、`requestCampUpgradeTransport`、`requestCampUpgradeEmergencyRemote`、`remoteFilled`、`requestCampManualTransport`、`setupCampUpgradeAutoRoute`、`紧急调拨` 在全部 `*.test.js` / `test/**` 中**零命中**（旧虚空直补行为原本就没有单测断言）。
- `LegionPanel.test.js` 仅测俘虏页且 `purchaseCities` 缺省时营地页高度公式不变；`ArmyCommandCatalog.test.js` 只断言 `hint` 为字符串及 `resolveArmyCommandHint('transport')` 含「营地运输调度」（已保留）；`sceneGameplaySystemAssembler.wiring.test.js` 用 `filter(...).toEqual([])` 断言必备命令存在（新增 `city.purchaseResources`/`city.siteRepair` 不影响）；`sceneGameplaySystemAssembler.prisoner.test.js` 的换旗/占领断言均用 `toMatchObject` 且夹具 `hinterlandSites` 为空。

### 0.3 与 M1~M3 的解耦边界与后续衔接点

1. **`depositId` 暂为 `null`**：M1 的 `resourceDeposits` 目录尚未实现，`hinterlandSites` 全部条目 `depositId: null`；M1 落地后可为需勘探揭示的产业情报点回填 `mode:'city'` 目录项（固定近郊农田可保持 `null` 天然可见）。本批 `CityAdministrationService` 不校验 `resourceDeposits` 存在性，M1 落地无需返工。
   - **→ M1 已完成衔接（2026-12-30）**：5 个 `kind:'mine'` 矿场 `hinterlandSites.depositId` 已回填对应 `mode:'city'` 情报点 `id`（`siteId` 回指严格一致），并补齐这些矿场的局部 `localX/localY`（修正 S05 原先超出场景局部范围的 `3050/1420` 为 `1050/210`）；农田与林场保持 `depositId: null` 天然可见。详见 [01 §0.1](01-resource-contract.md)。
2. **`storyState.resourceSites` 契约兼容**：M4 按规格 §2.2 使用 `{ ownerFactionId, hostCityId, damageRatio, storyDamageTag, updatedDay }`，并附带 `appliedStoryTags`（防剧情损毁复发）与 `appliedOps`（`applySiteDamage` 幂等）数组；与 01 契约 §3.4 字段向后兼容（M1 若实现整键覆盖写 `resourceSites[siteId]` 需保留这两个数组，避免重置一次性幂等标记）。
   - **→ M1~M3 已遵守**：`VeinLedgerService` 全程只读 `resourceSites`（`getResourceSiteState` 返回副本不写黑板），`revealDeposits`/`consumeVein`/`commitCampInitialProspect`/`surveyOrders` 更新均用不可变路径拷贝保留 `resourceSites` 原对象与 `appliedStoryTags`/`appliedOps` 数组不动。M3 标记层读取 `resourceSites[siteId].ownerFactionId` 显示产业归属，不参与手采扣减。
3. **S02 假矿与脚夫矿线**：虚空铁来源已由 `S02ArmyRescueFlow.logistics.minePoint = null` **立即停用**；场景视觉摆件 `S02-camp-mine-point` 在 M1 落地前仅作无产出的惰性装饰保留（M1 负责墓碑清理/移除与 `TPL-S02-camp.json` 清理）。
   - **→ M1 已完成**：`TPL-S02-camp.json` 保留 canonical 条目并将 `spawnWhen` 改为永不触发的 `retiredProps.s02CampMinePoint`；`CampLifecycleBlueprintFlow.update` 每帧做 O(1) 幂等墓碑清理旧档实例；旧 45s 虚空脚夫 `_updateCampLogistics` 代码删除，替换为 M3 真矿外勤委托 `_updateCampVeinPorters`。D4-A 真源调货不再受虚空铁污染。
4. **矿采集与城池铁产隔离**：`mode:'city'` 辖区矿场（`hinterlandSites`）只按日结向 `city.resources.iron` 产铁，不生成同名可手采 `resourceNode`；野外自由矿（M1~M3）只进玩家/营地账，双方不互刷。
   - **→ M1~M3 已落地**：5 个 `city` 情报点 `placementId: null`、`nodeRef: null` 不生成 `resourceNode`，手采 policy 与民夫 `consumeVein` 均只接受 `mode:'direct'`（非 direct 返回 `veinNotDirectMine`）；野外 `direct` 手采只入玩家背包、民夫只入营仓 `camp.stock`，均不写 `city.resources`，`CityAdministrationService` 在 M1~M3 零改动。

### 0.4 既有 P30 尺度问题处置结果（已修复，2026-12-30）

- 原先记录的 P30 `resolveCityFoodDays`（按 `food / pop` 即 1 人日 1 粮）与 M4 人口粮耗口径不一致问题，已随本次「斗」口径统一直接修复：[citySettlementAssembly.js](file:///d:/yijian18-engine/src/core/scene/assembly/citySettlementAssembly.js) 中 `resolveCityFoodDays` 改为按真实日耗 `dailyUpkeep = ceil(pop × dailyFoodPerCapita)`（默认 0.1）计算 `food / dailyUpkeep`（`dailyUpkeep <= 0` 返回 null）。`ReputationSystem` 与 P30 公式本身未改，`ReputationSystem.test.js` 自带 `resolveFoodSupplyDays` 桩不受影响。

### 0.5 粮草单位定稿：1 粮 = 1 斗（2026-12-30 用户拍板，已落地）

**定稿锚点**：**1 粮 = 1 斗，约定 1 斗 = 10 人日步兵口粮**（民俗口诀「一斗十人饭」），因此步兵/弓兵 `0.1` 斗/人·日、骑兵 `0.2` 斗/人·日（人粮 + 马料折 2 倍步兵），城池人口日耗同为 `dailyFoodPerCapita = 0.1`。背包材料 `resource.food`（名称「粮食」、账签「军粮」，粮袋图标）1 单位即 1 斗军粮，入仓 1:1 无需换算。

| 参数 / 数值 | 改动前（旧军耗 / 原 M4 推荐） | 定稿后（斗口径） | 说明 |
|---|---|---|---|
| `personDayFactor`（代码默认与工程配置） | melee/archer 0.8、cavalry 2.4 | **melee/archer 0.1、cavalry 0.2** | 100 步兵日耗 **10 斗**（100 人日），100 骑兵日耗 20 斗 |
| `armySupplyCap`（新增）与军团默认 `supply.cap` | 缺省取 `campStorage.base` = 500 | **独立默认 100 斗**（工程 `logistics.armySupplyCap: 100`） | 随身粮袋与营仓容量解耦：100 斗够 100 步兵吃 10 天 |
| `campStorage` 与蓝图 `capacity.food`（营仓总容量） | 500 / 250 / 2000，蓝图 500/750/1000 | **保持不动** | 营仓容量被木/铁/粮共用，L3 一批需装 300 木+150 铁+300 粮=750，缩容会塞不下升级货 |
| `campUpkeep`（营地日常维护） | `foodPerLevel: 10, foodPerGarrison100: 5` | **`foodPerLevel: 1, foodPerGarrison100: 1`** | 每级营地 1 斗/天、每百驻军 1 斗/天（整数好算，L2 200 驻军营地 `due = 2` 斗） |
| `campSpoil.minDailyNeed` | 50 | **5** | 梯度损耗日耗兜底同步缩小 10 倍；50 人队日耗 5 斗对应 10 天囤粮阈值 50 斗 |
| `logistics.fields` 广宗屯田 `dailyYield` | 20 | **200** | 官田日产 200 斗（2000 人日），驻军屯田自给并有余粮入营 |
| `cityAdmin.population.dailyFoodPerCapita` | 0.01（默认与工程） | **0.1** | 1000 人 L1 城日耗 **100 斗**、2000 人 L2 城日耗 **200 斗** |
| `cityAdmin.market.prices.food` | 3 | **1**（木 4、铁 10 不变） | 采购粮价 1 铜钱/斗，木铁单价不变 |
| 各城农田 `baseYieldPerDay`（基础斗/天） | 16~24 | s09=**140**、s03=**210**、s04=**195**、s05=**190**、s07=**120**、s10=**120**、s11=**150**、s12=**180** | 乘各城民心/等级系数后：L1 净 +19~+30 斗/天，L2 净 +20~+33 斗/天（开局 8 城全部净粮为正） |
| 各城初始 `resources.food`（斗） | 32~80 | s09=**260**、s03=**380**、s04=**280**、s05=**320**、s07=**220**、s10=**240**、s11=**300**、s12=**220** | 不种地可独立撑约 2~4 天日耗；攻下一城缴获数百斗粮对百人军团有真实补给价值 |
| 征兵（内政 `perSoldier.food: 2` / 政令 10 军粮 / 施粥 10）与赈济 `reliefFoodCost: 20` | 原值 | **保持原值** | 1 新兵 2 斗安家米、政令 10 斗募兵口粮、施粥 10 斗煮粥、赈济 20 斗在斗口径下天然成立 |

**本轮因统一尺度而同步修改的旧测试断言清单（旧断言 → 新断言 → 修改理由）：**

| 文件 | 旧断言/夹具 | 新断言/夹具 | 修改理由 |
|---|---|---|---|
| `FoodLedgerSystem.test.js` 日耗公式 | 100 步兵团日耗 80；混合 68；+armyBaseUpkeep 4 时 12 | 10；8（50步+20弓+5骑）；5（10步=1 + base 4） | `personDayFactor` 从 0.8/0.8/2.4 改为定稿 0.1/0.1/0.2 |
| `FoodLedgerSystem.test.js` 默认 cap | `army.supply.cap === campStorage.base`（500） | `army.supply.cap === DEFAULT_LOGISTICS_CONFIG.armySupplyCap`（100） | 随身粮袋上限与营仓总容量解耦，防随身背 50kg 变成几百斗 |
| `FoodLedgerSystem.test.js` `queryDays` | upkeep 80、days 5 | upkeep 10、days 40（400/10） | 日耗降为 10 斗后同一库存可支天数 ×8 |
| `FoodLedgerSystem.test.js` 饱食档与幂等 | 剩粮 917（2 处）、days 11.5 | 剩粮 987（1000-损耗3-日耗10）、days 98.7 | 日耗从 80 改为 10，仓储损耗公式不变 |
| `FoodLedgerSystem.test.js` 紧张档 | 夹具 `food: 40` | 夹具 `food: 5` | 新日耗为 10，40 已够吃会落 NORMAL；改为 5 保持「不足一日耗 → tight」测试意图 |
| `FoodLedgerSystem.test.js` `forage` | gained 48、随身粮 48、transferred 48、源库存 452（2 处）/ <452 | 6、6、6、494（2 处）/ <494 | 抢掠仍按日耗 ×0.6，日耗 10×0.6=6；仍少于日耗 10 落 tight、状态止血逻辑不变 |
| `FoodLedgerSystem.test.js` `marchCost` | mud 加收 24、剩 976；foodScale 1.5 加收 40、剩 960 | mud 加收 3、剩 997；1.5 加收 5、剩 995 | 行军加收仍按 `upkeep × (foodScale-1) × days` 比例折算，日耗基数从 80 变 10 |
| `FoodLedgerSystem.test.js` `supplyBalance` | 夹具 `food: 40`、consumed 50（含 matchObject） | 夹具 `food: 6`、consumed 7（含 matchObject） | 营地维护 level1 从 10 改 1，军团 6<10 紧吃 6 → 1+6=7；保持测「紧张档只记实吃」意图 |
| `FoodLedgerSystem.test.js` `campSpoil` | 夹具默认 100 兵（日耗原 80） | 夹具改 800 兵（800×0.1=80 斗） | 让该梯度用例的 dailyNeed 仍为 80、阈值 800/2000 不变，原 700/3000 库存与 2/25/27 断言零改动 |
| `FoodLedgerCampBlueprint.test.js` `settleCampUpkeep` | 初始 food 25、扣 20 剩 5、次日 paid 5/short 15（due 20） | 初始 food 3、扣 2 剩 1、次日 paid 1/short 1（due 2） | `campUpkeep` 新值 1/1 使 L2 200 驻军 due=2；保持「首日足、次日不足扣到 0 发事件」原意图 |
| `FoodLedgerCampBlueprint.test.js` 日结内营耗 | 维护后剩 90 | 剩 99 | L1 营耗从 10 改为 1 斗 |
| `module15-command-simplification.test.js` | `upkeep === 8*0.8 + 2*2.4` | `upkeep === 8*0.1 + 2*0.2`（=1.2） | 与全局 `personDayFactor` 新定稿值对齐 |
| `CityHinterlandEconomy.test.js`（M4 新增） | 农田 20、人耗 0.01、日耗 10、产出 22/36、饥荒初始 5 补 50、紧急补 80 | 农田 200、人耗 0.1、日耗 100、产出 220/360、饥荒初始 50 补 300、紧急补 10（tight 测试补 2） | 新写测试同步为斗口径定稿值 |
| `campUpgradeTransportD4A.test.js`（M4 新增） | 50 兵军团日耗 40、紧急补 40 运费 100、余钱 900 | 50 兵日耗 5、紧急补 5 运费 30、余钱 970 | 50×0.1=5，运费 20+5×2=30 |

**不受影响已核实**：`CityAdministrationService.test.js`（新模型默认关闭、无 `personDayFactor` 耦合）、`ReputationSystem.test.js`（自传 `resolveFoodSupplyDays`）、`prisoner.test.js` 的 4970（显式招降成本 food 30 与 % 无关）、`buildingNpcFlow`/`armySettlementBinding`/`CampStockContainerAdapter.test.js`（不跑 `settleDay`/`computeDailyUpkeep` 或按显式数量存取）均无需改动。
---

## 1. 实查根因补充（M4 必须先修的断链，比“公式参数”更底层）

1. **`CityAdministrationService.settleDay` 在生产环境根本没有调用方**：
   - 全仓 `.js` 检索 `settleDay(`：`CityAdministrationService.prototype.settleDay` 只在 `CityAdministrationService.test.js` 被调用。运行时每日推进走的是 [SceneArmyOrderFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L2537-L2539)：`ledger.settleFields?.({ day })`（屯田先收）→ `ledger.settleDay({ day })`（`FoodLedgerSystem` 军团粮耗/断粮结算）→ 后续俘虏/逃散结算，**全程没有调用 `cityAdministrationService.settleDay`**。
   - 所以当前城池不是“每天产 0 铁只产 20 文铜钱”，而是**连那 20 文铜钱都不会按日自动入账**（存档里看到的 `city.production: {}` 是建条目时的初始空快照）。
2. **`settleDay` 只改内存，不会自动落 `locationStates`**：
   - `settleDay`（[CityAdministrationService.js:331-405](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L331-L405)）直接改 `this.cities` 后只 `_emit` 事件并返回 `{ cities: changes, events }`，**内部不调用 `commitCities`**。
   - 而运行时读写城市的权威持久落点是黑板 **`locationStates`**（`readRuntimeCities` / `commitRuntimeCities` 按 id 整条替换合并写回 `locationStates`，见 [SanguoGameLoaderCoordinator.js:301-315](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L301-L315)）。已有代码（如 `cityInteractionAssembly.js:40` 换旗后、`warLogisticsAssembly.js:15` 的 `commitCityList`）都是在调完 service 方法后**手动调 `config.cityAdmin.commitCities(cityAdmin.listCities())`** 再同步 `syncWarLogisticsState`。
   - 结论：M4 接通日结时必须显式执行「`settleDay` → `commitCities` 写 `locationStates` → `syncWarLogisticsState` 同步 `warState.logistics` 镜像」三步，缺后两步会在读档/跨场景恢复时丢产出。

---

## 2. 辖区产业配置与状态契约

### 2.1 静态配置 `hinterlandSites`（放 `game.project.json` `cityAdmin.hinterlandSites`）

```json
{
  "id": "site-S05-wancheng-mine",
  "hostCityId": "city.s05_wancheng",
  "name": "宛城铁矿场",
  "kind": "mine",
  "resourceKey": "iron",
  "itemId": "resource.iron",
  "baseYieldPerDay": 6,
  "sceneId": "S05",
  "localX": 3050,
  "localY": 1420,
  "depositId": "vein-S05-rich-01",
  "initialOwnerFactionId": "han_government",
  "repairBlockedByStoryTag": null
}
```

**字段规则与校验：**
- `kind` 限定三种：`'mine'`（矿场，对应 `resourceKey: 'iron'`）、`'farm'`（农田，对应 `'food'`）、`'lumber'`（林场，对应 `'wood'`）。`herb` 如需中药材产业可用 `'farm'` 配 `resourceKey: 'herb'` 扩展，首版三种产业即可闭环。
- `resourceKey` 必须是 `foodLedger` 与 `CityAdministrationService` 通用的资源短键（`iron / food / wood`），**不用** `resource.iron` 物品全名——因为 `city.resources` 账本键就是 `food / iron / wood / coin`（`CityAdministrationService.js:67` 注释与 `DEFAULT_CITY_ADMIN_CONFIG` 均为此口径）。配置校验器强校验 `resourceKey ∈ ['food','wood','iron','herb']`。
- `hostCityId` 指向 `locationStates` / `CityAdministrationService` 中真实存在的城池 id（如 `city.s05_wancheng`），校验时检查非空字符串且指向已登记城池（允许指向 AI 城池与玩家攻占后的城池，同一 id 不变）。
- `depositId` 可指向 `resourceDeposits` 中一条 `mode: 'city'`、`placementId: null` 的**产业情报点**（勘探远勘后可在大地图揭示该产业的位置与情报）；也可为 `null`（对玩家天然可见的固定农田，如各城近郊农田无需勘探）。校验器强校验：若 `depositId` 非空，必须存在对应目录项且 `mode === 'city'`、`siteId === 本 site.id`。
- `baseYieldPerDay`：该产业完好且满民心时的基础日产（整数 ≥ 0）。推荐量级（与 `coinPerPopulation=0.02` 铜钱日税 ~20 文、人口日耗粮 `0.01` 对齐）：
  - 普通 `farm`（农田）：`baseYieldPerDay = 18 ~ 30`（一座 1000 人口城日耗粮 10，配 1~2 块农田日产 24~40 粮，丰年可外运养军）。
  - 普通 `lumber`（林场）：`baseYieldPerDay = 8 ~ 15`。
  - `mine`（矿场）：普通矿场 `baseYieldPerDay = 5 ~ 8`，富矿大矿场 `baseYieldPerDay = 10 ~ 15`。这样**一座富铁矿城日产 10~15 铁，5~10 天即可攒出一次 L3 升级（铁 150 需联合多源或约 1~2 月单城富余积累，配合野外自采与商购）**——L3 铁 150 的缺口如果嫌单靠一城太慢，正好逼玩家同时开野外矿+贸易+攻占第二处矿源，形成中期战略追求。
- **产出不叠加建筑表实物 `production`**：一旦某城在 `hinterlandSites` 中拥有至少 1 条产业条目，该城的实物日产出**完全由 `hinterlandSites` 计算**（忽略 `construction.definitions[].production` 里的 `food/wood/iron/herb` 项，防止以后误填表造成双份产出）；铜钱部分保留 `人口铜钱税` 以及建筑 `production.coin`（当前全空，为 0）。对于 `hinterlandSites` 中一条都没有的城池，回退旧 `construction.definitions` 逻辑（兼容旧测试与特殊关卡城）。

### 2.2 运行时状态 `storyState.resourceSites`

沿用 [01-resource-contract.md](01-resource-contract.md) §3.4：
```json
{
  "resourceSites": {
    "site-S05-wancheng-mine": {
      "ownerFactionId": "han_government",
      "hostCityId": "city.s05_wancheng",
      "damageRatio": 0,
      "storyDamageTag": null,
      "updatedDay": 1
    }
  }
}
```
- 未写入时按静态默认值推导：`ownerFactionId = initialOwnerFactionId || hostCity.factionId`、`hostCityId = site.hostCityId`、`damageRatio = 0`、`storyDamageTag = null`。
- **`damageRatio`**：`0 ~ 1`，完好度损耗比例。`storyDamageTag` 非空（如 `'mineCollapse'` 代表 S05 塌方封路）时，日结**不自动恢复** `damageRatio`，必须执行指定抢修/剧情事务清除 `storyDamageTag` 并降低 `damageRatio` 后才恢复。

---

## 3. 产出公式与人口粮耗饥荒流水线（`CityAdministrationService` 改造）

### 3.1 默认兼容策略（保护旧单测零回归）

`CityAdministrationService.test.js` 现有测试基于旧默认 `DEFAULT_CITY_ADMIN_CONFIG`（直接 `new CityAdministrationService({...})` 不传新开关）。为严格满足「本批不破坏历史测试断言」：
- 在 `DEFAULT_CITY_ADMIN_CONFIG` 新增带默认值的字段，**默认值保持旧行为**：
  - `population.dailyFoodPerCapita = 0.01`（仅新模型使用）；
  - `morale.famine.useDailyUpkeepModel = false`（默认 `false` 走旧 `resolveFaminePenalty`；`game.project.json` `cityAdmin` 配置中**显式设 `true`** 启用新模型）；
  - `production.siteRecoveryPerDay = 0.05`；
  - `production.hinterlandMode = 'sites'`（仅当传入 `hinterlandSites` 非空时生效；未传时回退旧 `construction.definitions` 计算）。
- `resolveFaminePenalty` 原导出函数签名与公式**保持不动**（防止外部模块或单测直接 import 引用），新模型另写纯函数 `resolveDailyUpkeepFamine({ dailyUpkeep, foodShortfall, foodDeficitDays, moraleConfig })` 导出。

### 3.2 `computeCityProduction` 扩展（纯函数）

签名扩展（新增字段全部可选，旧调用方不受影响）：
```js
computeCityProduction(city, {
  constructionDefinitions = [],
  config = DEFAULT_CITY_ADMIN_CONFIG.production,
  hinterlandSites = [],
  resourceSiteStates = {}
} = {})
```
执行规则：
1. 过滤出 `citySites = hinterlandSites.filter(site => site.hostCityId === city.id)`（构造索引时可在 service 内预建 `Map<cityId, sites[]>`，纯函数外预分组避免每次 filter 也行，单城产业数通常 2~6 条，开销可忽略）。
2. **实物产业产出**：当 `citySites.length > 0` 时，逐个产业累加：
   - `siteState = resourceSiteStates[site.id] || 默认值`；
   - **控制系数** `controlFactor = String(siteState.ownerFactionId ?? '') === String(city.factionId ?? '') ? 1 : 0`（城被谁控制，城只能吃到控制权在自己手里的产业产出；城与产业不同主时为 0）。
   - **完好度系数** `intactFactor = clamp(1 - num(siteState.damageRatio, 0), 0, 1)`。
   - 单项基础产出 `base = site.baseYieldPerDay * controlFactor * intactFactor`。
   - 先汇总 `rawSiteProduction[site.resourceKey] += base`，最后统一乘 `民心乘数 × 等级乘数` 并 `Math.round`（与 L167-169 原有舍入位置一致，避免逐项四舍五入偏差）。
   - `citySites` 非空时不再读 `definition.production` 里的非 `coin` 键。
3. **建筑 `coin` 与人口铜钱税**：沿用 `population.total × config.coinPerPopulation × moraleMultiplier`（取整）。`population.total` 缺省推导必须与 `normalizePopulation` 一致（`level * defaultBasePerLevel`，M4 实查 `setCity` L273-290 是否已预填 `population`；若 `setCity` 未预填，就在 `computeCityProduction` 里用相同公式兜底 `city.population?.total ?? level * defaultBasePerLevel`，保证第一天税收人口基数不为 0）。
4. 返回 `{ ...production }`（键仍是非负整数资源 map，与旧返回结构一致；明细 `siteBreakdown` 不塞进 `city.production` 数值 map，而是在 `settleDay` 返回的 `changes` 条目里附带，避免污染 `city.resources` 累加循环 L354-356！）。**这条非常关键**：`settleDay` L354 `for (const [resource, amount] of Object.entries(production)) city.resources[resource] += amount`——如果往 `production` 对象里塞非数字的 `breakdown` 对象会把 `city.resources` 弄脏！所以明细一律放 `changes[i].siteBreakdown` 数组，不放 `production` 对象内。

### 3.3 `settleDay` 新流水线（`useDailyUpkeepModel === true` 分支）

保留开头的 `settledDay >= currentDay` 幂等跳过（L336）。对每个城市依次执行：
1. **算产出**：调用扩展后的 `computeCityProduction`（`food` 产出保留乘 `this.supplyYieldScale` 通缩阀 L350-352）。
2. **产出上账**：`city.resources[key] += amount`；`city.production = { ...production }`。
3. **人口日常粮耗（先收后支）**：
   - 计算当前人口（复用 `normalizePopulation(city, this.config.population)` 先拿到 `population` 对象并写回 `city.population`）。
   - `dailyUpkeep = Math.ceil(Math.max(0, population.total * num(this.config.population.dailyFoodPerCapita, 0.01)))`。
   - `foodBeforeUpkeep = Math.max(0, num(city.resources.food, 0))`。
   - `consumedUpkeep = Math.min(foodBeforeUpkeep, dailyUpkeep)`；`city.resources.food = foodBeforeUpkeep - consumedUpkeep`；`foodShortfall = dailyUpkeep - consumedUpkeep`。
4. **产业自然修复**：对该城 `citySites` 中 `ownerFactionId === city.factionId` 且状态 `storyDamageTag` 为空的产业：`damageRatio = Math.max(0, damageRatio - siteRecoveryPerDay)`，写回 `storyState.resourceSites`（由 service 外部的注入回调 `commitResourceSites` 或 `CityAdministrationService` 配置的 `resourceSitesProvider` 提交——见 §4.1，service 内部不直接读全局 blackboard，保持纯注入风格与该类现有架构一致，见 [CityAdministrationService.js:21-28](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L21-L28) 设计选择注释）。
5. **民心计算（围城惩罚 + 新饥荒模型 + 原五源兼容）**：
   - 围城/损毁暂停惩罚 `siege.moraleDaily` 照旧（L359-361）。
   - 新饥荒判定：
     - `foodShortfall <= 0`：`foodDeficitDays = Math.max(0, num(city.foodDeficitDays, 0) - 1)`；本日饥荒扣分 `0`。
     - `foodShortfall > 0`：`foodDeficitDays = num(city.foodDeficitDays, 0) + 1`；若 `foodDeficitDays >= famine.graceDays`（新增配置，默认 **2** 天宽限）→ 短缺比例 `shortageRatio = foodShortfall / Math.max(1, dailyUpkeep)`，`penalty = Math.min(maxPenalty, Math.max(minPenalty, Math.ceil(shortageRatio * maxPenalty)))`（`minPenalty/maxPenalty` 沿用现有 `morale.famine` 的 `1 / 4`），扣 `penalty` 并 `events.push({ event: 'city.famine', cityId, penalty, day, foodShortfall, foodDeficitDays, reason: 'dailyUpkeepShort' })`；若未达宽限天数，只记 `foodDeficitDays` 不扣分（给玩家 2 天调粮救灾窗口）。
     - 写回 `city.foodDeficitDays`。
   - `city.morale = clamp(before + moraleDelta, ...)` 照旧。
6. **后续步骤全部保留**：③ 兵源恢复（`computeRecruitableGain`）→ `city.settledDay = currentDay` → ④ `garrisonSupplies` 驻军口粮扣减 → push `changes`（附加 `dailyFoodUpkeep, foodShortfall, foodDeficitDays, siteBreakdown` 字段，**不删**原 `production, moraleBefore, moraleAfter, moraleDelta, recruitableBefore, recruitableAfter, supplyFood` 任何字段）→ push `city.productionSettled` / `city.moraleChanged` / `city.recruitPoolUpdated` 事件（payload 附带新增字段）→ `this._emit(...)`。
- 当 `useDailyUpkeepModel === false` 时，`settleDay` **逐行走原实现一行不差**，旧测试 100% 原样通过。

---

## 4. 外部接线：日结入口、状态存取与易主/塌方联动

### 4.1 辖区产业状态的存取注入（保持 `CityAdministrationService` 纯净）

`CityAdministrationService` 既有风格是构造注入 `readCities` / `commitCities` / `getDay` / `onEvent`，不直接摸全局 `blackboard`（见文件头 L21-28）。沿用同一风格：
- 构造函数新增可选注入：`readResourceSiteStates`、`commitResourceSiteStates`（由 `SanguoGameLoaderCoordinator.js` 的 `cityAdminSystemConfig` 处注入读写 `storyState.resourceSites` 的实现，读写均走 `gameLoader.blackboard.get/set('storyState', ...)`，缺省不传时回退到 service 内部一个内存对象以兼容独立单测）。
- 新增公开方法（全量校验+幂等，供命令/触发器/抢修调用）：
  - `getSiteState(siteId)` / `listCityHinterland(cityId)`（返回 `{ site, state, currentDailyContribution }` 列表，供城池详情 UI 直接显示“铁矿场：基础 10/日，受损 30%，当前产 7/日”）。
  - `applySiteDamage({ siteId, damageRatioAdd = 0, storyDamageTag = null, day = null, operationId = null })`：把 `damageRatio` 夹到 `[0,1]`，`storyDamageTag` 非空则覆写标记；幂等 `operationId`（用与 `settleDay` 相同的幂等机制或检查状态未变幂等返回）；触发 `_emit('city.hinterlandChanged', { siteId, hostCityId, damageRatio, ownerFactionId })`。
  - `repairSite({ siteId, targetDamageRatio = 0, clearStoryTag = true, costEntries = null, operationId = null })`：纯状态与成本参数由上层事务支付材料/铜钱后调用（上层走 `FoodLedgerSystem` / 背包事务扣材料并保证失败退款），把 `damageRatio` 降到目标值、`clearStoryTag` 时清 `storyDamageTag`；返回结果并发 `city.hinterlandChanged`。
- 以上方法只改 `resourceSites`（存 `storyState.resourceSites`），城池日结在每次 `settleDay` 开头通过 `readResourceSiteStates()` 读取最新状态，保证**不需重启即可当日反映抢修/塌方结果**（若当日已 `settledDay` 则次日生效，抢修界面明确提示「抢修完成，明日日结恢复产能」）。

### 4.2 接入每日日结序列（把断掉的日结真正跑起来）

- 接入点：[SceneArmyOrderFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneArmyOrderFlow.js#L2537-L2539) 的每日推进序列（`ledger.settleFields?.({ day })` 之后、`ledger.settleDay({ day })` **之前**——遵循同文件 L2535 注释「先收后支」原则：城池与屯田产出先入库，营地维护与军团日耗后扣除）。
- 伪代码（实施时按该函数内可用的 `this.scene` / `ctx` 引用访问现成实例）：
  ```js
  const cityAdmin = scene.cityAdministrationService;
  if (cityAdmin && typeof cityAdmin.settleDay === 'function') {
    const cityResult = cityAdmin.settleDay({ day, garrisonSupplies: cityGarrisonSupplies });
    // cityGarrisonSupplies：若现有日结已构造各城驻军消耗则传入，否则传 null 保留既有可选行为（本方案不强行新造驻军编制表）
    config.cityAdmin?.commitCities?.(cityAdmin.listCities()); // 落 locationStates（按 id 整条替换）
    scene.syncWarLogisticsState?.();                          // 同步 warState.logistics.cityAdmin 快照，防双镜像漂移
  }
  ```
  - **先核对**日结方法中 `commitCities` 与 `cityGarrisonSupplies` 的现成获取方式（`warLogisticsAssembly.js` 的 `commitCityList(ctx, cities)` 就是现成封装，若 `SceneArmyOrderFlow` 能拿到对应引用优先复用，禁止手写 filter `locationStates` 自己合并）。
  - `cityAdmin.settleDay` 内部 `settledDay` 幂等保证同一天重复触发日结函数也不会重复加粮/重复扣民心。
  - `cityAdmin` 未创建（非军需工程）时跳过，不影响其他 demo 工程。

### 4.3 产业控制权随城易主（复用统一换旗入口）

- 城池换旗唯一入口已实查为 [cityInteractionAssembly.js](file:///d:/yijian18-engine/src/core/scene/assembly/cityInteractionAssembly.js#L17-L59) 的 `scene.syncCityFaction({ cityId, factionId, ... })`（它统一处理 `captureCity` / `setCity` 阵营、监狱移交、`commitCities`、`syncWarLogisticsState` 并发布 `city.factionSynced` 应用事件）。
- **接入方式（双保险）**：
  1. 在 `cityInteractionAssembly.js` `scene.syncCityFaction` 中 `if (changed)` 块内、`commitCities` 之后：调用产业归属同步函数 `syncHinterlandOwnersForCity({ cityId, factionId: nextFaction, day })`（遍历静态 `hinterlandSites` 中 `hostCityId === cityId` 的条目，把 `storyState.resourceSites[site.id].ownerFactionId` 更新为 `nextFaction`，一次批量提交黑板），并随 `city.factionSynced` 应用事件 payload 附上 `changedSiteIds`（新增字段，不删旧字段）。
  2. **兜底自校正**：即便某条剧情路径绕过 `syncCityFaction` 直接改了 `city.factionId`，由于 §3.2 产出公式按 `siteState.ownerFactionId === city.factionId` 实时判定控制系数，错误的归属也**不会多发资源**；在下一次 `cityAdmin.settleDay` 外部包装里做一次轻量对齐（`if (site.ownerFactionId !== city.factionId && site.followHostCity !== false)` 则写回 `ownerFactionId = city.factionId`），把显示层 `ownerFactionId` 也对齐。配置字段 `followHostCity` 默认 `true`（表示城周产业归属随城主走，符合领地常识），留 `false` 口子给未来特殊独立矿山剧情，首版全部用 `true`。

### 4.4 剧情事件联动损毁（S05 矿场塌方即插即用）

- 实查 S05 既有事实：`storyState` / 矿场状态含 `mine.collapseCommitted`（`S05SceneFlow.js:175` 读 `mine.collapseCommitted`，`triggers.json` 有 `mine.prepare / mine.status / mine.retreat`）。M4 实施时 Grep 确认 `collapseCommitted` 写入的具体黑板路径（`storyState.mine.collapseCommitted` 或 `s05.mine...`，以 `S05SceneFlow` 实写路径为准）。
- 在 `hinterlandSites` 对应宛城矿场条目上加可选静态块 `"storyDamageLinks": [{ "factPath": "mine.collapseCommitted", "equals": true, "setDamageRatio": 0.8, "storyDamageTag": "mineCollapse" }]`。
- 在每日 `cityAdmin.settleDay` 之前（以及当前场景载入对账时）执行一次 `applyStoryDamageLinks()`：读 `storyState` 对应路径，若满足 `equals` 条件且 `resourceSites[siteId]` 尚未标记该 `storyDamageTag`（幂等判定，避免每天重复覆盖玩家已抢修的状态？**注意**：如果玩家已经抢修清掉了 `storyDamageTag`，第二天 `collapseCommitted` 仍为 true 又被盖回塌方！——所以要用**独立一次性事件标记**：状态里存 `appliedStoryTags` 记录数组，或 `storyDamageTag` 清除时写入 `resolvedStoryTags: ['mineCollapse']`，`applyStoryDamageLinks` 检查 `!appliedStoryTags.includes(tagKey)` 只在**首次发现事实成立**时应用一次并记入 `appliedStoryTags`，之后玩家抢修清除 `damageRatio` 与 `storyDamageTag` 就永不复发！）。
- 这样**剧情里炸塌矿坑 → 宛城铁矿场立即减产 80% 且不会自动恢复 → 玩家/官军可接「抢修矿道」任务花木料铁料修复 → 产能回升**，剧情与世界资源账第一次真正联动，而且全由 `storyDamageLinks` 配置驱动，后续策划想让别的剧情事件打伤农田/矿场只需加一行配置，不写新代码。

---

## 5. 城池 ↔ 营地流通与采购（真实扣源、有成本、不瞬移白嫖）

### 5.1 三条既有可用能力盘点（不造第四条运输链）

1. **城池发货**：`CityAdministrationService.orderTransport({ cityId, target, items })`（[L530-547](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L530-L547)）已经实现：校验城存在、非围城（围城返回 `siegeNoTransportOut`）、库存足够 → **真实扣减 `city.resources`** → 发 `city.transportDispatched` 事件并返回 `{ plan: { kind: 'convoy.assemble', ... }, ... }`。
   - 并且 `SceneGameplaySystemAssembler.js:2410` 已把 `orderTransport` 暴露为领域命令处理器（命令名实查约 L2408-2415，如 `city.transport`）。
2. **城池间直调**：`transfer({ fromCityId, toCityId, resources })`（L551-569，剧情用无押运原子划转）。
3. **营地运输三档**：`CampUpgradeTransportFlow`（`computeCampTransportFee`、`_chargeCampTransportFee`、遇袭损耗函数等已实装）；其自动源原先只选玩家营地，且一键调度/紧急调拨存在 `remoteFilled` 虚空直补——已按 **D4-A** 拍板改造（见 §6），实现时以最新工作区代码为准重对挂载点。

### 5.2 城池 → 营地调运的收口规则

M4 实施第一步先 Grep 确认 `city.transportDispatched` 与 `plan.kind === 'convoy.assemble'` 在现有装配中的消费者：
- **情形 A：现有 `convoy.assemble` 已接入实体 `ConvoySystem` 押运车生成与卸货入库**（或押运计划回调）。
  - 直接复用它！玩家从「己方城池」下「输送/调运」指令，把货物 `items`（`{ iron: 30, food: 50 }`）与目标（目标营地 `campId` 或其坐标/`worldLocations` 节点）传给既有 `orderTransport` 命令 → 系统扣城库存、生成押运队 → 玩家可选择派军护送或冒被劫风险 → 押运抵达目标营地后，在既有卸货回调里把 `CargoComponent` 货物按 `toLedgerResourceKey` 转成短键调用 `foodLedgerSystem.addCampStock`（带确定性 `operationId = 'convoy:' + convoyId + ':unload'`）入目标营地仓库（仓满按 `ConvoySystem` 既有卸货重试/暂存规则处理，不丢货）。
- **情形 B：若实查 `city.transportDispatched` 在运行时尚无实际货物承运消费者（只发了计划事件没人拉货）**。
  - 则做一个**唯一的轻量适配器**（不另建 UI）：监听/承接 `orderTransport` 返回的成功结果，直接复用 `CampUpgradeTransportFlow` 已有的运费计算 `computeCampTransportFee(totalQty)`、运费扣缴 `_chargeCampTransportFee` 与遇袭损耗规则，从 `orderTransport` 已扣下的货中按损耗扣除遇袭损失后，将余货 `addCampStock` 入目标营地仓（附确定性 `operationId`）。
  - 若遇袭损失，货差部分写一条事件 `camp.transportAmbushed`（复用既有事件名与提示）并返回明细，**绝不让 `orderTransport` 扣了城货却半路无声消失**（情形 B 适配器必须在同一命令调用栈内完成「城扣货 → 扣运费 → 风险结算 → 入营仓/损耗结算」闭环，失败则把未发出的货退还原城 `city.resources` 并 `commitCities`）。

**UI 入口收敛**：在 `LegionPanel`「营地」页现有的「单趟 / 自动运输 / 紧急调拨」区域旁加「城池调运」来源选项（源下拉除了玩家营地，列出**与目标营不同且归属玩家势力的己方城池**——`cityAdmin.listCities({ factionId: playerFactionId })`，排除 `UNDER_SIEGE` 状态的城池并显示「围城中不可出粮」）。按钮文本沿用已有「单趟」「自动运输」词系，城池来源标签明确写「来自城池库存」。

### 5.3 铜钱采购（玩家个人向己方/友方城池买材料）

- 目的：给 `currency.copper` 一个稳定、大额的回收口，同时给不擅长战斗清矿的玩家一条花钱解决铁荒的合法路径。
- 位置：`CityAdministrationService` 新增纯领域方法 `purchaseResources({ cityId, resourceKey, quantity, operationId })`（只负责城侧校验、扣城库存与返回应付铜钱金额和货物；玩家铜钱扣减与背包入包由外部注入事务回调完成，保证城库、铜钱、背包三方要么全成要么全退）：
  1. 校验 `city` 存在、`city.status !== UNDER_SIEGE`、数量正整数且 ≤ `market.purchaseBatchMax`（默认 50/次）；城池 `resources[resourceKey] >= quantity`（**只卖城里真实库存**，库存卖完就得等明日产出或商队）。
  2. 仅对**玩家所属势力或友好势力**城池开放（`city.factionId === playerFactionId`；敌方/中立敌对城显示「非本方城池，无法采买」——防止敌城给你无限倒卖套利）。
  3. 价格：配置 `cityAdmin.market.prices = { food: 3, wood: 4, iron: 10 }`（铜钱/单位），总价 `totalPrice = quantity * price`。不做浮动黑市价，保证策划可控。
  4. 事务步骤（`operationId` 全程幂等）：
     - 预检买家背包剩余空间（`quantity` 能入包）与玩家铜钱（`currency.copper` 账本）≥ `totalPrice`；
     - 扣玩家铜钱（走既有幂等账本扣费回调 `spendCopper(totalPrice, operationId)`）→ 扣 `city.resources[resourceKey]`（在 `CityAdministrationService` 内执行）→ 发放入玩家背包（既有 `InventoryTransactionService.batchExchange` 或等价幂等入包接口）→ 成功后 `commitCities(cityAdmin.listCities())` 落盘 `locationStates`；
     - 任一步失败立即逆序退款/退回城库/回收已入包物品（复用 `S02CampDecreeProduction` 购马失败全额退款的回滚模式），返回明确中文原因（如「城池铁料库存不足，今日仅剩 X」「铜钱不足，需 Y」「背包已满」）。
- **禁止套利漏洞**：城池卖给你铁，是通过消耗城自己的库存换得铜钱——铜钱留在哪？进城池金库 `city.resources.coin` 还是销毁？
  - 设计定稿：**城池出售物资所得的铜钱一半进该城金库 `city.resources.coin`、一半作为商税/成本回收（或直接全额进 `city.resources.coin`？若玩家势力拥有该城，金库仍是玩家的，等于左口袋进右口袋，只是付了“运输+库存周转”成本，这完全合理！）**。定稿：**玩家在自己势力城池采购时，支付的总铜钱全额计入该城金库 `city.resources.coin`**（玩家花背包私房钱充实公库，城里库存货变成库中钱），非本势力友好城采购时铜钱全额归对方城金库。因为货物本身来自城的真实库存且会消耗完，**不存在“左手倒右手凭空刷铁/刷钱”的漏洞**（铁是昨天田里/矿场真产出来的，钱也是真从背包扣的）。

---

## 6. D4-A 拍板落地方案：真源调度调货 + 仅限粮食应急直补（2026-12-30 用户已拍板）

### 6.1 背景与拍板效力

- 旧 `camp-blueprint` §7.4（2026-12-23 拍板）原文：
  - 第 3 档「系统一键调度」：「升级面板/军团面板『一键调度』，系统直接补足缺口并扣运费后完成升级」。
  - 「紧急远程直调」：断粮/士气 < 50 触发，「允许远程直接调拨升级所需资源，并直接扣除运费」。
- 原码 [CampUpgradeTransportFlow.js:277-287](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampUpgradeTransportFlow.js#L277-L287) 按此实现为 `remoteFilled = missingTotal`（只扣运费不扣源库存）；`requestCampUpgradeEmergencyRemote` 同样服务于升级缺口补齐（连建材也能直补），并非给断粮军团补随身口粮。
- **2026-12-30 用户拍板 D4-A**，明确授权推翻上述旧条款中的建材虚空直补。M4 实现直接按本节执行，**不再做三选一确认，也不实现 B/C 分支**（B/C 仅在 §6.4 留档备查）。实现时若 `CampUpgradeTransportFlow.js` 已被并行会话改动，以最新文件结构重对函数与行号，不改他人无关逻辑。

### 6.2 D4-A 可执行契约（实现严格照此）

1. **单趟运输 / 自动循环运输（严格真源）**
   - 源类型扩展为 `{ sourceKind: 'camp' | 'city', sourceId }`：源候选为本方其他营地（`foodLedger.listCamps({ ownerFactionId: 'player' })`）**+ 己方非围城城池**（`cityAdmin.listCities({ factionId: playerFactionId })` 且 `status !== UNDER_SIEGE`）。
   - 源端一律先按现有库存预检并真实扣减（营地源调 `takeFromCamp`，城池源从 `city.resources` 扣减后调 `commitCities` + `syncWarLogisticsState`），源有多少装多少、不许超装；扣运费 + 过遇袭损耗后入目标营 `addCampStock`（带确定性 `operationId`）。
   - 自动循环路线持久记录（`storyState.campTransportRoutes`）增加 `sourceKind` 字段；**旧档已保存的路线记录缺省 `sourceKind` 视为 `'camp'`**，行为兼容不报错。
2. **一键调度（营地升级缺口，多源真库存凑货）**
   - 触发：玩家在升级缺口界面点击「一键调度」，按钮旁小字说明「从本方各营地与己方城池按库存调货，需支付运费」（按钮文字与说明入常量表）。
   - 规划算法（纯函数 `planMultiSourceTransfer({ targetCampId, deficits, sources })` 独立可单测）：对每个缺口资源键（`wood / iron / food` 等）遍历可用源（排除目标营自身；城源排除围城），按确定性顺序（先玩家营地按 `listCamps` 顺序、后己方城池按 `listCities` 顺序）依次取用直到填满或耗尽，汇总得到 `sourcePlan: Array<{ sourceKind, sourceId, entries }>` 与 `totalMovedQty`。
   - **库存不足时（全势力可动用库存合计凑不满缺口）**：**不虚空补任何差额**！只把能凑到的部分照常执行真源调运（扣各源库存、按 `totalMovedQty` 合并计一次运费、过遇袭损耗后入目标仓；若 `totalMovedQty === 0` 则不调运也不扣运费），返回 `{ ok:false, code:'partialMultiSourceStock', codeMessage:'本方库存不足以凑齐缺口', filledEntries, remainingDeficits }`，面板展示最新剩余缺口并提供「查看已探明矿点」「从城池采购」两个跳转按钮。
   - **库存足够时**：按 `sourcePlan` 原子扣各源库存（任一源并发扣减失败则逆序全额退回已扣各源并中止本次操作，不留半扣状态），合并只计一次运费 `fee = computeCampTransportFee(totalMovedQty)`，过遇袭损耗函数后入目标营仓。
   - **与升级动作衔接**：一键调度本身只负责把货运入目标仓；若调用来自「升级并自动调度」组合流程，仅在调运完成且目标仓实时库存**满足全部升级需求**时才继续走既有升级扣费执行升级；若因遇袭损耗导致到货后仍差量，不强行升级，返回 `{ ok:false, code:'transportLossShortage' }` 与最新缺口，提示「运输途中折损导致尚缺少量物资，可补运或采购后再升级」（已入库的货与已付运费照实保留）。
3. **紧急调拨（唯一保留的直补：仅限断粮保命粮食）**
   - 方法重定位：`requestCampUpgradeEmergencyRemote` 改由新方法 `requestEmergencyFoodRelief({ armyId, operationId })` 承接（保留旧函数名薄委托以兼容外部命令路由时，内部必须拒绝一切非 `food` 资源键并走补军团粮新路径；所有原用于补升级建材的调用方一律改走上面的真源一键调度）。
   - **允许条件**：目标军团 `supply.state ∈ { 'empty', 'collapse' }` 或 `supply.starved === true` 或 `morale < emergencyMoraleThreshold`（默认 50）。不满足条件返回 `{ ok:false, code:'emergencyNotEligible', codeMessage:'仅在军队断粮或士气低于阈值时可用紧急军粮调拨' }`。
   - **补入位置**：**直接补入目标缺粮军团的随身粮账**（调用 `FoodLedgerSystem` 既有军团粮账补充/调拨接口，使该军团脱离 `empty` / `collapse` 断粮状态；默认补粮量自动计算为「补至脱离断粮安全线所需的 `food` 量」，按钮上明示具体补粮数字与运费，避免玩家误补过量）。
   - **运费**：`fee = computeCampTransportFee(deliveredFoodQty)`（基础 20 + 每单位 2 铜钱，不乘额外倍率），沿用 `_chargeCampTransportFee` 扣缴顺序与同一 `operationId` 幂等键。
   - **建材硬禁**：参数校验层只接受 `'food'`（传入 `'resource.food'` 先经 `toLedgerResourceKey` 归一化为 `'food'`）；传入 `wood / iron / herb` 等一律返回 `{ ok:false, code:'emergencyFoodOnly', codeMessage:'紧急调拨仅限军粮保命，木材铁料请使用一键调度或采购' }`。
   - **弹窗与按钮分流**：原 `_checkEmergencyUpgradePrompt` 拆开——因「军队断粮/士气 < 50」触发的弹窗显示「紧急军粮调拨」（按钮文字常量「紧急调粮（补军队口粮）」，小字说明运费与补入目标军团）；因「营地升级缺建材」触发的提示不再提供直补，直接打开营地页定位到「一键调度（多源调货）」区。
4. **理由与推翻改动面**
   - 理由：彻底切断“后期 L3 靠少量铜钱直接变出 150 铁”的无源建材管道，同时保留「军队快饿死时能花钱紧急运粮救命」的善意兜底，避免极端围困死档。
   - 改动面：**中**。集中在 `CampUpgradeTransportFlow` 源端抽象（camp/city 双源）、`planMultiSourceTransfer`、原 `requestCampUpgradeEmergencyRemote` 路径改向与 `_checkEmergencyUpgradePrompt` 弹窗分流，以及 `LegionPanel` / `CampBuildPanel` 相关按钮与提示更新。受影响的旧升级/运输单测断言按 D4-A 新口径同步更新，并在 M4 回报中逐条列出「旧断言 → D4-A 新口径 → 修改理由」。

### 6.3 配置项（写入 `game.project.json` `logistics.campUpgrade`）

- `multiSourceDispatchEnabled: true`（D4-A 多源真源凑货开关，代码默认同为 `true`；纯单元测试如需隔离旧桩可显式传 `false` 配合旧函数入口，主流程不使用旧虚空桩）。
- `emergencyReliefResource: 'food'`（固定 `'food'`，代码加载配置时若非 `'food'` 则告警并强制回退 `'food'`，从配置上杜绝被改成建材）。
- `transportFeeBase: 20`、`transportFeePerUnit: 2` 保持不变（`computeCampTransportFee` 公式不变）。

### 6.4 未采纳备选留档（仅作决策记录，**不实现**）

- **D4-B（未采纳）**：保留三档虚空补货逻辑，改为高价「商路采购」定价。未采纳原因：货物仍非来自源库存（逻辑上仍是无源到货），且铜钱攒多后依然能直接买穿矿场，按钮名「调度运输」与实际「高价直购」语义不符。
- **D4-C（未采纳）**：全部档位严格真源扣减，取消一切直补（紧急调粮也必须从源营地/城池库存出）。未采纳原因：极端围困且周边全势力无粮时失去最后保命兜底，容易造成死档重开；用户最终选择保留粮食应急直补的 D4-A。

---

## 7. 经济总阀门与防通胀检查表

1. **总产出阀门**：`FoodLedgerSystem` / `CityAdministrationService` 既有 `supplyYieldScale`（粮产出通缩系数）继续生效于 `food` 产出（L350-352）；如后期铁产量过高，可在 `cityAdmin.production` 增加可选 `ironYieldScale`（默认 `1`）乘在 `iron` 产出上——**默认 `1` 不配就不生效**，只作策划调平衡旋钮。
2. **回收口是否闭合**：
   - 铜钱支出：招募（10 粮 + 1000 军饷的既有征兵价！见 `S02CampDecreeProduction` L114/L641——征兵本身已经是极强铜钱回收口）、购马 600 军饷、军饷政令、装备/工具维修、**向城采购铁木粮（M4 新增）**、多源调度/单趟/自动运输运费、D4-A 紧急军粮调拨运费。
   - 物资支出：L2（10 木 8 铁 40 粮）、L3（300 木 150 铁 300 粮）、箭矢铁箭头、铁锭锻造、装备耐久维修、栅栏/城防维修（木 2~6 + 铁料，见 `S02ArmyRescueFlow` L217-220）。
   - 粮食支出：营地驻军日维护（`foodPerLevel 10 + foodPerGarrison100 5`）、军团出征粮耗与逃散、城池人口日耗粮（新增）、赈济（20 粮/次，`relief()` 已有）、远勘派遣粮草（每次 5 粮）。
3. **UI 明细透明**：城池详情/据点抽屉（`WorldMapPanel` 已有据点详情「等级/民心/耐久/库存/日产出」，见 `WorldMapPanel.js:2153` 注释）的「日产出」行扩展为显示 `computeCityProduction` 的结果 + 一行「人口日耗粮 -N」与民心影响提示（如「余粮可支 X 天」或「粮仓不足，民心将降」），让策划与玩家一眼看清城池为什么赚钱/亏钱。面板数据源接 `CityAdministrationService.getCity` 的 `production` 与 `config` 计算，不手写假预览数。

---

## 8. M4 改动文件预估与单测清单

### 8.1 改动文件

| 文件 | 改动要点 |
|---|---|
| `src/systems/CityAdministrationService.js` | 新增配置默认项（默认关闭新模型）；`computeCityProduction` 支持可选 `hinterlandSites` / `resourceSiteStates`；`settleDay` 支持 `useDailyUpkeepModel` 新分支（旧分支原样保留）；新增 `resolveDailyUpkeepFamine`、`applySiteDamage`、`repairSite`、`listCityHinterland`、`purchaseResources`；构造支持可选 `readResourceSiteStates` / `commitResourceSiteStates` 注入 |
| `example/sanguo_zhangjiao/game.project.json` | `cityAdmin` 节点补齐 `morale.famine.useDailyUpkeepModel: true`、`morale.famine.graceDays: 2`、`population.dailyFoodPerCapita: 0.1`、`hinterlandSites` 各城产业配置、`market.prices` |
| `example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js` | `cityAdminSystemConfig` 注入 `readResourceSiteStates` / `commitResourceSiteStates`（读写 `storyState.resourceSites`）与 `hinterlandSites` 传入 service 配置（核对 `CityAdministrationService` 构造如何接收额外参数：`cityAdminConfig.config` 会进 `mergeConfig`，`hinterlandSites` 通过构造新参数或 config 字段传入，保持 `mergeConfig` 对未知键安全忽略/支持） |
| `src/core/scene/SceneArmyOrderFlow.js` | 日结序列 `ledger.settleFields` 后、`ledger.settleDay` 前接入 `cityAdmin.settleDay` + `commitCities` + `syncWarLogisticsState`（并做 `storyDamageLinks` 应用与 `ownerFactionId` 对齐） |
| `src/core/scene/assembly/cityInteractionAssembly.js` | `syncCityFaction` 换旗成功分支同步 `resourceSites` 归属并在 `city.factionSynced` payload 附带 `changedSiteIds` |
| `src/core/scene/assembly/warLogisticsAssembly.js` / `SceneGameplaySystemAssembler.js` | 按需暴露 `city.purchaseResources` / `city.siteRepair` 命令注册（沿用既有 `guard(cityAdministrationService, 'cityAdminUnavailable')` 模式） |
| `example/sanguo_zhangjiao/systems/CampUpgradeTransportFlow.js` | 按已拍板 **D4-A** 落地：单趟/自动源支持 `camp` + `city` 双源真扣库存；新增纯函数 `planMultiSourceTransfer` 与多源一键凑货；原 `requestCampUpgradeEmergencyRemote` 路径改向为只补军团粮的「紧急军粮调拨」；城池调运适配器 `requestCityToCampTransport`（或复用 `orderTransport` 现有押运消费链） |
| `src/ui/WorldMapPanel.js`（据点/城池详情）与 `LegionPanel` 营地页 | 城池日产出与人口日耗粮明细、产业完好度状态；营地运输源下拉支持己方城池；个人采购界面复用既有交易/列表组件或简洁列表行（按钮文案统一入常量表） |

### 8.2 单测清单（实现 M4 时编写，本轮不运行）

1. **旧测试零回归**：`CityAdministrationService.test.js` 与 `FoodLedgerSystem` 既有测试**一行断言不改**全部通过（验证 `useDailyUpkeepModel` 默认 false 与 `hinterlandSites` 默认空时走原逻辑）。
2. **辖区产出计算**：只有 `ownerFactionId === city.factionId` 的产业计入；`damageRatio = 0.3` 时产出为 70%；民心乘数与等级乘数生效；`city.production` 只含数值键，无嵌套 `breakdown`；`changes[0].siteBreakdown` 明细与总产出一一对应。
3. **人口粮耗与饥荒**：1000 人日耗 10 粮，城产粮 18 → 库存净增 8 且不饥荒；库存 5 粮、日耗 10 → 缺口 5，第 1 天记录 `foodDeficitDays = 1` 宽限不扣分，连续第 2 天（`graceDays = 2`）扣对应民心并发 `city.famine`；补粮后 `foodDeficitDays` 每日递减恢复。
4. **幂等与落盘**：同日两次 `settleDay` 第二次 `skipped: true` 且资源不变；调用日结包装后 `commitCities` 被调用、`locationStates` 中对应城 `resources / production / foodDeficitDays` 更新。
5. **随城易主**：`syncCityFaction` 改城归属后，该城 `hostCityId` 下所有 `followHostCity` 产业 `ownerFactionId` 同步变更；敌军占城后原主城池不再获得这些产业产出。
6. **塌方与抢修**：`storyDamageLinks` 事实首次为 true 时应用 `damageRatio = 0.8` 与 `storyDamageTag`；多次日结不重复叠加；因带 `storyDamageTag` 不自动修复；执行 `repairSite` 清除标记后恢复日结并计入产出，且事实仍为 true 也不会二次触发塌方。
7. **采购事务**：城库铁 5，买 10 → 拒绝且钱、库不变；买 3（单价 10）→ 扣 30 铜钱、城库铁 -3、玩家背包铁 +3、`city.resources.coin` +30；模拟入包失败 → 铜钱全额退回且城库恢复；同 `operationId` 重放不重复扣钱扣货。
8. **城池→营地运输**：源城真实扣货、运费扣除、遇袭损耗按配置函数执行、目标营 `foodLedger` 增加剩余量；围城城池拒绝发货。
9. **D4-A 专项测试**：
   - 单趟/自动源为城池时：真实扣 `city.resources` 并落盘、围城城拒绝发货、旧档无 `sourceKind` 路线默认按 `'camp'` 兼容；
   - 一键调度库存足够时：从多源真实扣齐、只扣一次合并运费、无源内虚空生成；任一源并发扣减失败全量回滚；
   - 一键调度库存不足时：不补虚空差额、不触发升级，返回 `partialMultiSourceStock` 与实际剩余缺口；遇袭损耗导致凑齐后仍差量时返回 `transportLossShortage` 不升级；
   - 紧急调拨：传 `wood`/`iron` 返回 `emergencyFoodOnly` 不扣钱不加货；非断粮且士气 ≥50 时返回 `emergencyNotEligible`；断粮时正确向目标军团随身粮补 `food` 并按 `computeCampTransportFee` 扣运费、幂等键重放不双补。

---

## 9. M4 验收标准

1. 正常推进游戏天数（不跑手动调试代码），8 座城的 `locationStates` 与 `cityAdmin` 库存会按日发生真实变化：有粮田的城粮增加并同时扣人口日耗，有钱税的城 `coin` 增加，`settledDay` 幂等。
2. 玩家探明了一座野外自由矿（`direct`），其储量减少只会进入玩家/营地仓，**不会**让任何城池 `iron` 日结跟着变多；而玩家攻占一座有铁矿场的城后，该城铁矿场在控制归属正确、未损毁时每日向城库产铁。
3. 把 S05 矿坑塌方事实触发后，对应铁矿场产出显著下降且地图/详情提示受损；执行抢修后恢复。把一座产铁城切换归属后，其辖区矿场归新主所有。
4. 玩家无法从围城或库存不足的城池凭空调出物资；**D4-A** 落地后，L3 所需 300 木 / 150 铁可通过「野外挖矿 + 多源营地/城池调运 + 城池采购」组合获得，建材不再有任何免费虚空来源；紧急调拨只在断粮/低士气时向军队补口粮，UI 按钮文案与行为一致。
