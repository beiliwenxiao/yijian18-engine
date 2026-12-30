# 模块 20：粮道与通缩经济补漏方案（第一、二批实施 + A1/B1 定稿）

> 状态：**第一、二、三批已全部落地（2026-12-29，含 P29=A1 / P30=B1；代码与单测断言已同步、按规则未执行测试）** · 2026-12-29
> 归属：[军需—配给—押运—军团体系总纲](spec.md) 后勤经济修订
> 上游关联：[09-food-logistics-economy.md](09-food-logistics-economy.md)（模块 9 原始骨架）、[decisions.md](decisions.md)（P13~P17、P25、P29、P30）
> 拍板原话：「先记录方案，按推荐的 A1 和 B1 来。要做第一批和第二批的补漏」
> 优先级约定：本文件与 09 文档冲突处以本文件为准；**P14（允许抢村）、P15（散兵池 30 日招回）、P13（饥荒喂民心）、自建仓免粮道、P25（卖价上限 ×3 且不防倒卖）、12-08 任务奖励实物入包等既定拍板一律不推翻。**
>
> **2026-12-30 后续定稿提示**：粮仓/通用仓关系、粮食消耗链、农时季收、野外资源刷新与推日方式、草料入仓及总量展示的最新定稿已记录在 **[21-narrative-time-unified-supply.md](21-narrative-time-unified-supply.md)（P31~P37，状态：已记录待实施）**。本文件后续涉及「通用仓散粮兜底池」「每夜自然跨日结算」「农田日薪日结进 `city.resources.food`」「`campSpoil` 按通用仓口径」等口径若与模块 21 冲突，**一律以模块 21 为准**。当前工作区 12 个未提交文件属于 20 文档末期（方案 A 造价 + 20 斗/格 + 粮仓实体分离）的未测试中间实现，后续实施模块 21 时需在其基础上按模块 21 §7 调整。

---

## 1. 总体方向（记录备案）

- **粮草模式可行性**：完全成立，引擎已实装约八成（背包/货舱、押运、日耗账本、四档断粮状态、士气与散兵池、烧仓/烧田/抢车）。要做的是补齐断线与堵住通缩漏洞，不是重做系统。
- **经济形态 = 双轨非对称通缩**：
  - **物资轨（粮/草料/箭矢/耐久）做潮汐通缩**：世界总存粮缓慢净减，后方保持产出、战区局部紧缺，给运输与劫掠制造需求。
  - **货币轨（`currency.copper`，显示名即「军饷」，同账本）做稳态高周转**：不搞货币纯通缩（单机固定标价下货币通缩不会让钱更值钱、只会买不起）；靠真实回收口消耗铜钱，并封堵军功无限换钱的印钞口（P29）。
  - **核心驱动力 = 区域紧缺价差**：丰产区粮平价低 → 押运/商队运往饥荒/围城紧缺区换高价或赏格（受 P25 ×3 卖价硬顶约束，B1/P30）→ 敌袭抢粮（转移）或烧粮/烧车（销毁）→ 军需消耗与城库饥荒完成闭环。

---

## 2. 现状实证（本轮勘察核实的 5 组断线/漏洞）

| # | 问题 | 代码实证 | 后果 |
|---|---|---|---|
| E1 | 断粮禁出兵未接到战略命令链 | `FoodLedgerSystem.canIssueStrategicOrder` 只有单测调用；`unit.order`（`SceneGameplaySystemAssembler.js:2132` → `ArmyOrderSystem.issueOrder`）不查 `starved` | 断粮军团照样能下 `move/attack` 出兵，只能等士气 <15 被动溃退或围城中止 |
| E2 | `army.forage` 无日限凭空印粮 | `forage`（`FoodLedgerSystem.js:621-647`）只查 `state`，而 `state` 仅日结更新；抢后不刷新状态、无 `foragedDay`；记 `supplyBalance.produced` | 同一天换 `operationId` 连发即可塞满军粮；民心 -6 无任何代码扣减（`army.forage` 包装层只扣声望 -3） |
| E3 | 容量倒挂 + 拆堆免烧 + 双货损表 | 背包 24 槽×99=2376（实用 300~800）；运输车 `20×99=1980`、20 槽，牵引只加速度；`ConvoyCargoLoss` 每堆 `quantity-1` 保底 | 玩家清包背粮 ≈ 拉一辆车；20 格每格放 1 个粮时烧毁/击毁损失为 0 |
| E4 | 粮道三态旁路 + 无仓 AI 虚空补粮 | `createAutoResupplyAdapter`：`supplyFromCamp` 返回非 null 直接 return 不乘 `laneRatio`；返回 null 落入 `return quota` 凭空产粮 | 有仓/带车粮军团完全不受 `cut` 影响；无仓 AI 路通就白送粮、断才停，且不进账 |
| E5 | `supplyBalance` 账不平 + 先支后收 | `consumed` 记理论 `upkeep`（断粮也记全额）、漏营地维护实扣；`spoiled` 漏烧粮与车毁真损；`forage` 记 `produced`；`settleFields` 在 `settleDay` 之后 | 通缩监控数据不可信；当天收粮救不了当天断粮 |

---

## 3. 第一批实施口径（5 项）

### 3.1 `unit.order` 接断粮锁（锁出征、放行撤回）

- **单点接入**：`ArmyOrderSystem` 新增构造参数 `canIssueOrder`（默认 `null` 不拦截，裸系统零回归）；在 `issueOrder` 完成目标校验与「己方据点 `siege/assault` → `move`」改写之后、选路与扣士气之前调用。命令网关 `unit.order` 与直接 `issueOrder` 调用共用同一闸门。
- **判定函数**：纯函数 `evaluateStarvedOrderGate`（落 `WarLogisticsAdapters.js`，生产由装配器闭包注入，`ledger` 实时取 `scene.foodLedgerSystem`）。
  - 账本未启用或未注册该军团、`starved !== true` → 放行（`{ ok: true }`）。
  - 断粮（`empty/collapse`）时：
    - **始终放行**：`retreat`、`defend`、`ambush`、`camp`（撤退与原地驻守/扎营，不向外投送兵力）。
    - **有条件放行 `move` / `transport`**：目标解析为**己方补给点**即放行——解析顺序：显式 `target.nodeId/id/targetId` 或字符串 id → `routeLayer.resolveTarget`（`maxSnapDistance: 320`）/ ledger `camps` 键命中；满足以下任一归属即算己方：①`routeLayer.getOwner(nodeId) === unit.factionId`；②ledger 仓 `ownerArmyId === unit.id` 或 `ownerFactionId === unit.factionId`；③`army.boundSettlement.id === nodeId`。且节点类别属于 `city/camp/granary/pass/fortress` 或为 ledger 仓。
    - **拒绝其余指令**（`attack/siege/assault/raid` 及非己方粮点 `move/transport`）：返回 `{ ok: false, code: 'armyStarved', starved: true, unitId, order: type, message }`，不写 `state.order`、不扣士气、不触发 `unit.orderCancelled`。

### 3.2 `army.forage` 真实来源、日限、当日止血与民心落账

- **领域层 `FoodLedgerSystem`**：
  - 构造参数新增 `resolveForageSource`（生产由 `warLogisticsAssembly` 注入；未注入时 `forage` 返回 `{ ok:false, code:'forageSourceUnavailable' }`，**领域层不再有无源造粮兜底**）。
  - 顺序：`army` 存在 → **`operationId` 幂等重放优先**（命中返回 `{ ok:true, idempotent:true, gained:0 }`，即使首次抢后已脱离断粮档）→ `state ∈ {empty, collapse}`（否则 `notStarved`）→ **`supply.foragedDay < currentDay`**（否则 `forageDailyLimit`，不写来源库存）。
  - 缺口与上限：`upkeep = computeDailyUpkeep(roster)`，`rawWant = round(upkeep × yieldRatio(0.6) × yieldScale)`，`want = min(rawWant, max(0, ceil(upkeep) - floor(food)), capRoom)`；`want <= 0` 返回 `noForageNeed`。
  - 调 `resolveForageSource({ armyId, factionId, want, moraleCost, day, operationId })`：同步原子地从**非本阵营真实库存**扣粮并落来源城池民心代价，返回 `{ gained, sourceKind, sourceId, cityId }`。未抢到（`gained <= 0`）返回 `forageNoSource`，**不消耗当日 `foragedDay`**。
  - 入账与止血：`gained = min(want, floor(sourceResult.gained))`；`army.supply.food` 增加（受 `cap` 夹取），`supply.foragedDay = currentDay`；立即重算派生态：有粮且 `food >= upkeep` → `normal`；`0 < food < upkeep` → `tight`；脱离 `empty/collapse` 时 `emptyDays = 0`、`starved = false`，刷新 `days`（不二次扣/加士气，士气回升仍走次日日结）。
  - `supply` 新增持久字段 `foragedDay`（默认 `null`，`registerArmy` 合并保留，随 `armies` 快照入档/恢复）。
  - 账本记 `supplyBalance.transferred += gained`（**不记 `produced`**）。`army.foraged` 事件载荷补 `sourceKind / sourceId / cityId`。
- **来源适配器 `createForageSourceAdapter`（`WarLogisticsAdapters.js` 纯工厂）+ 生产 IO（`warLogisticsAssembly.js`）**：
  - 半径 `forage.radius`（默认 `2400` 世界单位，入 `DEFAULT_LOGISTICS_CONFIG.forage` 与 `game.project.json.logistics.forage`）。取军团运行态坐标（`armyOrderSystem.getUnit(armyId).position`，缺省回退 `army.position` / 名下仓坐标）。
  - 候选池（与 `army.raze` 可烧目标池同源）：
    1. ledger `camps`（军营/乌巢式 `granary` 大仓）：排除本军团与本阵营仓（`ownerFactionId === factionId` 跳过），`stock.food > 0`；坐标优先 `camp.position`，缺省用 `routeLayer.getNode(campId).position`。
    2. 非本阵营城池（`cityAdmin.listCities()`，`factionId` 归属以 `routeLayer.getOwner` 优先、城记录 `factionId` 兜底）：排除 `destroyed === true` 与本阵营城，`resources.food > 0`；坐标用 `routeLayer.getNode(id).position` 或城记录坐标。
  - 取半径内**距离最近**且有粮的候选；`taken = min(want, available)`：
    - 仓源：经 `takeFromCamp({ campId, entries: { food: taken } })` 实扣（`taken <= available` 必足额）；民心城 `cityId = camp.settlementId`（仅当该 id 在 `cityAdmin` 中存在才落民心，否则 `cityId = null`）。
    - 城源：实扣 `city.resources.food`；`cityId = city.id`。
  - **原子落盘（城源食物 + 民心一次写回）**：当 `cityAdmin` 与 `config.cityAdmin.commitCities` 可用时，先在 `cityAdmin` 内完成食物扣减（`setCity`）与民心扣减（`applyMoraleChange`，夹取 `[min,max]` 并发 `city.moraleChanged`），再一次 `commitCities(cityAdmin.listCities())` 写回 `locationStates`；若对应城不在 `cityAdmin` 或无 `commitCities`，回退直写黑板 `locationStates` 对应条目 `resources.food` / `morale`（`[0,100]` 夹取）并 `blackboard.set('locationStates', ...)`（与 `army.raze` 写回同通道）。仓源扣仓 + 关联城民心在同一回调内顺序完成后单次 `commitCities`。
- **命令包装层**：补 `ensureArmy(payload.armyId)` 与 `day` 透传；仅当 `result.ok && result.gained > 0` 时扣声望 `renownCost`（`reputationSystem.adjust`）并 `sync()`（民心已在来源回调内原子落地，命令层不再重复扣）。

### 3.3 整车货损按总量分摊 + 单车载量与货舱堆叠上限

> **2026-12-30 斗口径定稿提示**：粮草单位已统一为 **1 粮 = 1 斗 = 10 人日步兵口粮**（步兵/弓 0.1、骑兵 0.2 斗/人·日，100 人日耗 10 斗、1000 人日耗 100 斗，由 `576be5d7` 落地）。本节及以下出现的旧「5000 车容 / 250 堆叠 / 日耗 800」数字为历史初版记录，**现行实装以本节末尾「§4.4 斗口径储运与损耗适配」为准**。

- **`resolveConvoyCargoLoss`（`ConvoyCargoLoss.js`）**：
  - 比例常量不动（击毁 0.3~0.6、烧毁 0.9~1.0）；槽数常量 2026-12-30 修订为 `CART_CARGO_SLOTS = 30`。
  - 导出常量现行值（2026-12-30 修订）：`CART_CARGO_CAPACITY = 600`、`CART_FOOD_STACK_LIMIT = 20`、`CART_FOOD_ITEM_ID = 'resource.food'`（初版曾为 5000/250）。
  - 结算改为**整车总量口径**：先按原过滤条件得到 `normalized`（保持与原有效输入**一一对应且顺序一致**，兼容 `PlayerConvoyFlow.destroyCart` 按下标回填实例物品的写法），`totalBefore = Σ quantity`。
  - `totalLost = min(max(0, totalBefore - 1), floor(totalBefore × ratio))`（**整车至少保留 1 件**，不再按堆保底）。
  - 分摊用**最大余数法**：每堆 `exact = totalLost × q_i / totalBefore`，先取 `loss_i = min(q_i, floor(exact))`，剩余 `rem = totalLost - Σ loss_i` 按小数余量从大到小（并列按下标升序）依次补 1（保证不超该堆 `q_i`）。
  - 返回 `{ entries, totalLost, totalBefore, ratio }`（形状不变；`ratio` 仍为掷出比例）。
  - 效果：20 格每格放 1 个共 20 件粮、烧毁 `ratio=0.9` → `totalLost = 18`（损失 90%），彻底堵死拆堆防烧；单车总件数仅 1 时仍保底留 1。
- **容器级堆叠上限（机制层保留；2026-12-30 起背包物品 `maxStack` 本身也统一为 20 斗/格，与货舱一致）**：
  - `InventoryComponent` 新增可覆写方法 `getStackLimit(item)`（默认等价原逻辑：实例物品 1，其余 `max(1, item.maxStack || 1)`）；`ItemStack` 构造支持传入 `maxStack` 覆盖；`addItem` / `addToSlot` 统一经 `this.getStackLimit` 建堆与合并，并同步刷新已有堆 `slot.maxStack`（`restoreSlots` → `addToSlot`、`loadItems` → `addItem` 自动继承）。
  - `InventoryTransactionService` 新增内部 `maxStackIn(inventory, item)`（优先读 `inventory.getStackLimit`），`previewAdd / previewBatchAdd / previewAddToSlot / previewMoveToSlot` 四处预检同步使用，保证事务预检、提交与回滚口径一致。
  - `CargoComponent` 支持 `stackLimits`（`{ [itemId]: maxStack }` 映射，仅对非实例物品放宽，取 `max(base, override)`）：构造时先于 `loadItems` 赋值；`serialize()` 非空时写入 `stackLimits`；`deserialize()` 优先读快照 `stackLimits`，**旧档快照缺该字段时沿用当前实例 `stackLimits`**（保证旧运输车读档后仍按新大容量堆叠）。
- **运输车定义（现行斗口径 2026-12-30）**：
  - `PlayerConvoyFlow.spawnCart` 货舱默认值引用常量：`capacity = definition.cargo?.capacity || CART_CARGO_CAPACITY(600)`、`maxSlots = ... || CART_CARGO_SLOTS(30)`、`stackLimits = definition.cargo?.stackLimits || { 'resource.food': 20 }`。
  - 面板快照 `cargo.capacity`（格数分母）读 `entry.cargo.maxSlots`（30），与 `total = getUsedSlotCount()`（已用格数）一致；`CargoTransferView` 从快照读 `maxSlots/capacity`，无 20 格硬编码。
  - `library.json` 的 `vehicle.player.supplyCart.cargo` 已显式对齐为 `{ "capacity": 600, "maxSlots": 30, "stackLimits": { "resource.food": 20 } }`。
  - 背包 `resource.food.maxStack` 已改为 `20`（1 格 = 20 斗 = 200 人日，够 100 人小队 2 天）。
  - 锚点自检：单车 600 斗 ÷ 1000 人军团日耗 100 斗 = **6.0 天**；背包实用 2~4 格为 **40~80 斗**，按 3 格（60 斗）基准对比单车为 **10 倍**（回到 5~10 倍设计区间中心）。
  - 两表并存说明：`ConvoySystem`（领用单押运，未接产品存档链）保留原抽象表不扩散；玩家实体运输车统一走 `PlayerConvoyFlow` + `ConvoyCargoLoss`（本批即实装口径）。

### 3.4 日结顺序改为「先收后支」

- `SceneArmyOrderFlow` 日切调整顺序：
  1. `ledger.settleFields({ day })`（粮田当日产出先入目标粮仓，`produced` 入账；逐田 `settledDay` 幂等不变）
  2. `ledger.settleDay({ day })`（内部依次：营地维护扣仓 → 军团自动输送 → 随身粮损耗 → 日耗 → 状态/士气/逃散）
  3. 逃散名册/俘虏等后续处理保持原顺序
  4. `settleForageDay`（马料）
  5. `ledger.settleCampSpoil({ day })`（梯度损耗放最后，当天新收粮不被当天烂掉）
- 全部日结入口本身已有 `settledDay / upkeepSettledDay / spoiledDay` 幂等，换序不引入双扣。

### 3.5 `supplyBalance` 世界净粮流账补全

- **账本结构**（向后兼容，旧档恢复缺字段默认 `0`）：
  ```jsonc
  { "day": 12, "produced": 0, "consumed": 0, "spoiled": 0, "destroyed": 0, "transferred": 0 }
  ```
  - `produced`：世界新产粮（粮田 `settleFields` 实入仓 + 城池 `city.productionSettled` 产粮经 `recordProduction` 入账）。
  - `consumed`：实际被吃掉的粮（`settleDay` 按日耗前后库存差计实吃量，修正断粮日虚报全额 `upkeep`；`settleCampUpkeep` 实扣 `paid`；`marchCost` 行军加收 `extraFood`）。
  - `spoiled`：被动仓储损耗（随身粮 `storageSpoilPerDay` + 大仓 `settleCampSpoil`）。
  - `destroyed`：战争/事故不可逆销毁（`army.raze` 烧掉的 `razed.food`；玩家运输车被击毁/烧毁真正损失的 `resource.food`，在车毁成功提交掉落后由 `PlayerConvoyFlow.destroyCart` 调 `recordDestruction(lostFood)` 入账）。
  - `transferred`：主体间划转观察量（`autoResupply` 实际送达量 + `forage` 实抢量），**不计入世界净增减**。
  - 净粮流口径：`net = produced - consumed - spoiled - destroyed`。
- **跨日一致性**：新增私有 `_ensureBalanceDay(day)`，所有写入点（`settleDay/settleCampUpkeep/forage/marchCost/raze/settleFields/settleCampSpoil/recordProduction/recordDestruction`）在累加前调用——即使外部先调 `settleCampUpkeep` 或白天调 `forage`/`raze` 也不会把量记到昨日账上。`serialize/restore` 带上新增字段。
- **城池产粮接账**：`citySettlementAssembly` 包装 `cityAdmin.onEvent`：遇 `city.productionSettled` 且 `production.food > 0` 时先调 `scene.foodLedgerSystem?.recordProduction(food, day)`（懒读 `scene.foodLedgerSystem`，与装配先后无关），再转发原 `ctx.cityAdminConfig.onEvent`。城库④段 `garrisonSupplies` 划拨属转移不重复记产出/消耗。

---

## 4. 第二批实施口径（2 项 + UI 提示）

### 4.1 无仓军团 `autoResupply` 取消虚空粮（保留自建仓免粮道）

- **`createAutoResupplyAdapter`（`WarLogisticsAdapters.js`）**：
  - 链路与顺序保持：未知军团 / `need <= 0` 返回 `0`；`quota = floor(ai ? required × efficiency : required)`。
  - 第一分支不变：若注入 `supplyFromCamp`，调用 `supplyFromCamp(armyId, quota)`，返回非 `null` 时直接返回实际值（自建仓/绑定据点仓划扣 + 玩家运输车/背包划扣仍按 2026-12-10 与自建仓拍板口径，不乘 `laneRatio`）。
  - 第二分支（`supplyFromCamp` 未注入或返回 `null` = 无仓且无车包补给）：**不再 `return quota`**。改为调用 `supplyFromReachableSource(armyId, quota)`（若注入），返回其非负整数实扣送达量；未注入 `supplyFromReachableSource` 时**返回 `0`**（彻底无凭空粮）。
- **生产接线 `supplyFromReachableSource`（`warLogisticsAssembly.js`）**：
  - `laneRatio`（`open:1 / threatened:0.5 / cut:0`）由 `createAutoResupplyAdapter` 在无仓分支统一乘算后，把 `laneScaledWant` 传给 `supplyFromReachableSource`；`laneScaledWant <= 0`（含 `cut`）时适配器直接返回 `0`，**不调用来源回调、来源仓也一分不扣**（只按实际送达量扣源，受威胁折损不扣源仓库存）。
  - `evaluateSupplyLane` 返回值补充 `supplyNodeId`（最近己方补给点节点 id；无补给点的 `cut` 分支无此字段）——新增字段不改既有 `{status, viaNodeName, pathNodeIds}` 消费方。`supplyFromReachableSource` 闭包据此定位唯一源节点 `supplyNodeId`（无则返回 `0`）。
  - 按 `supplyNodeId` 从真实库存划扣：
    - 命中 `foodLedgerSystem.camps`（camp / granary 仓）：`taken = min(want, floor(stock.food))`，经 `takeFromCamp` 扣减，返回 `taken`。
    - 否则按城池处理：`cityAdmin` 命中该城 → `setCity` 扣 `resources.food` 并 `commitCities(listCities())`（与 forage 同一写通道），返回实扣量；`cityAdmin` 未收录该城但有 `locationStates` 条目 `resources.food` → 直写 `locationStates` 写回并返回实扣量；都无 → 返回 `0`。
  - 送达量由 `settleDay` 统一加进 `army.supply.food`（`credit:false` 语义，不双入账），并在 `settleDay` 计入 `supplyBalance.transferred`。
- **单测口径同步**：`WarLogisticsAdapters.test.js` 中测 `aiSupplyEfficiency` 算术的原用例显式传 mock `supplyFromReachableSource`（模拟无限测试源仓），并新增断言「未提供 `supplyFromReachableSource` 时默认返回 0（不产虚空粮）」「无仓走真实源仓并扣源库存」「`cut` 时不向源仓划扣」。

### 4.2 粮道 UI 明示「自建仓免断道」与反制手段

- `ScenePanelLayout._computeArmyWorldSummary` 计算 `hasOwnCamp`（与 `deliverFromCamp` 找仓同口径：存在 `ownerArmyId === armyId` 的仓，或匹配 `boundSettlement` 的仓），并入返回摘要（只读派生，不落档）。
- `WorldMapRenderer`（不新增行，避免挤压底部固定按钮）：
  - 军团详情浮层「粮道：」行：`hasOwnCamp` 为 true 时显示 `自建仓补粮（不受断道影响） · 反制：焚仓/截车`（有剩余可支天数则附 `· 存粮可支 N 日`），颜色用提示色 `#e8c766`；`false` 保持原文案。
  - 缺粮军团抽屉列表行：标题行在 `hasOwnCamp` 时补 ` · 自建仓免断道`（沿用 `fillText` `maxWidth` 自适应宽度，不溢出）。

### 4.3 仓储损耗 `campSpoil`（2026-12-30 按仓容半仓比例定稿）

- 配置（`DEFAULT_LOGISTICS_CONFIG.campSpoil` 与 `game.project.json.logistics.campSpoil` 同步）：
  ```jsonc
  { "baseRate": 0.0005, "midThresholdRatio": 0.5, "extraRate": 0.0015 }
  ```
- 公式（逐仓独立 `spoiledDay` 幂等、保留 3 位小数）：`lowCap = capacity × midThresholdRatio`；`spoiled = round3(stock × baseRate + max(0, stock - lowCap) × extraRate)`——即 **半仓以内每天 0.05%，超半仓部分每天合计 0.2%**。
- 结算对象：每座专用粮仓（容量取该粮仓 `capacity`，结果返回 `granaries` 列表）+ 通用数字池里的散粮（容量取 `camp.capacity`，结果返回 `camps` 列表）；随身粮 `storageSpoil` 同样保留 3 位小数。
- 设计目的：替代旧「10 天/25 天按日耗天数」惩罚（那会惩罚粮仓正常备战存粮并在大容量斗口径下让小库存因 floor 归零）。L1 6000 斗纯存放 60 天只损约 450 斗；千人军团（日耗 100 斗）可吃约 56~57 天，契合「L1 坚持约 2 个月」。

### 4.4 粮仓（专用建筑）与仓库（通用仓）分离及斗口径适配（2026-12-30 最终共识已执行）

- **概念拍板**：
  - **粮仓**：就是营地营建菜单里的粮仓建筑（`construction.camp.granary`）。**只存粮食、纯按斗数不按格子**；每座粮仓独立持有存粮与等级容量；**既可在原建筑上升等级，也可在营地空位新增建筑**。
  - **仓库（通用仓）**：存放木材、铁料等物资也能放粮——游戏内玩家/私人储物走现成的格子容器（私人 `player-stash` 30 格全局互通；营地通用数字池 `camp.stock` 兼供 D4-A 材料池，其中 `food` 视为通用散粮）。**粮仓不搞物品格子堆叠**，只有物品容器里的粮按 **20 斗/格** 堆叠（背包 `maxStack:20`、运粮车 30 格×20=600 斗）。
- **专用粮仓台账（`FoodLedgerSystem.granaries`，随粮账快照入档）**：
  - 结构：`{ id, campId, level, capacity, food, siteId, spoiledDay }`（`id` 与建筑 `siteId` 对应时同串，直接稳定关联实例）。
  - 单座容量只由自身等级决定：`levelCapacities { 1:6000, 2:12000, 3:30000 }`（10 车 / 20 车 / 50 车，1 车 = 600 斗），表外每级 +`fallbackStep: 12000`；**不设 max 封顶、不再叠加粮仓座数扩建 bonus**（`CampProductionStashFlow` 对账传 `extraCapacity: 0`）。营房驻军容量 `garrisonCapacity` 照旧按营房数算。
  - **新建（新增建筑）**：`construction.camp.granary` 建造成本调整为 **40 木 10 铁**（方案 A），走现有 `CampSitePlacementFlow`「营地内有空位（选址有效）+ 有材料（施工扣料）」流程；完工对账 `syncCampGranaries` 自动登记为 **L1 粮仓、初始存粮 `0`（空库不白送粮）**；蓝图/初始自带存活粮仓建筑也在对账时登记为 L1 空粮仓；建筑损毁移除时该座余粮焚毁记入 `supplyBalance.destroyed`。
  - **原位升级（原建筑升级）**：`upgradeGranary` 按 `upgradeCosts` 收取方案 A 材料（**L1→L2：120 木 20 铁；L2→L3：300 木 40 铁**），经注入的 `consumeGranaryCosts` 原子扣料成功后才升等级与容量、**原存粮保留**；未注入扣料器或材料不足拒绝升级，`operationId` 幂等防跳级。扣料器在 `warLogisticsAssembly` 实现（先验总量，先扣营地 `camp.stock` 木铁材料池、余缺扣玩家背包）。
  - **存取**：`depositGranary` / `withdrawGranary` 只操作粮食斗数（超容/超库存整笔拒绝），命令入口 `granary.list / upgrade / deposit / withdraw`（走命令网关）。
- **与军粮/押运主链打通（粮仓优先、通用散粮补充）**：
  - `FoodLedgerSystem` 内新增路由：营地可用粮 = 各粮仓存粮和 + `camp.stock.food`；入仓可存空间 = 各粮仓空余容量和 + 通用池剩余容积。
  - `deliverFromCamp`（军团自动补给）、`withdraw`、`takeFromCamp`（押运出仓）的 food 部分均**先扣各粮仓、再扣 `camp.stock.food`**；`deposit`、`addCampStock`（押运/脚夫入仓）的 food 部分**先填各粮仓剩余容量、溢出再入 `camp.stock.food`**（总容量含粮仓空余容量，不被通用池 2000 封顶限制）。
  - **零回归保证**：当营地没有任何专用粮仓（`granaries` 为空）时，所有上述路由自动退化为直接读写 `camp.stock.food`，通用仓 `campStorage` 已恢复 `{ base:500, perLevel:250, max:2000 }` 与蓝图 `500/750/1000`，既有测试与上游 D4-A 材料池完全不受影响。
- **斗口径物品堆叠锚点**：背包 `resource.food.maxStack = 20`（1 格 20 斗 = 200 人日）；运粮车 `CART_CARGO_SLOTS = 30`、`CART_CARGO_CAPACITY = 600`、`CART_FOOD_STACK_LIMIT = 20`（30 格 × 20 = 600 斗，1000 人军团 6 天口粮），UI 格数容量分母读 `entry.cargo.maxSlots`。
- **测试同步**：`FoodLedgerSystem.test.js` 保留通用仓原容量（L1 500、封顶 2000）与溢出测试，更新 `campSpoil` 半仓比例断言（`0.05 / 0.225`）、随身粮 50 斗损 `0.15`，新增「专用粮仓」测试组（等级容量无 2000 封顶、按斗数超容拒绝、原位升级方案 A 材料保留存粮且材料不足不升与幂等、先粮仓后散粮吃粮与先粮仓后散粮入仓、建筑对账新建/注销与序列化恢复）；`playerConvoyCart.test.js` 为 30 格/600/20 堆叠与 20/格背包用例。按规则改完未擅自运行测试、未 commit。

---

## 5. 第三批已落地规则（P29=A1 / P30=B1，2026-12-29 实施）

### 5.1 P29 = A1：军功 → 铜钱（军饷）每日软上限 + 超额递减汇率（已实施）

- 背景：`MilitaryMeritSystem` 中 `currency.copper` 的 `ledgerLabel` 即「军饷」（铜钱军饷同账本），原 `exchange` 固定 `50:1` 无限额单向兑换，是货币端最大印钞口。反向兑换保持禁止（`bidirectional: false`）。
- **生效参数**（已落 `MilitaryMeritSystem.DEFAULT_MERIT_CONFIG.exchange`、`game.project.json.militaryMerit.exchange` 与 `mergeConfig` 深合并）：
  - 基础汇率保持拍板原值：`copperPerMerit: 50`、`armyPayPerMerit: 50`（同 `currency.copper`）。
  - 每日软上限与超额档（按当日累计消耗军功 `spentMerit` 阶梯计）：
    - `dailyBaseQuota: 100`（含）以内部分：`50:1`；
    - `100` 至 `dailySoftCap: 300` 之间部分：`overflowRate: 20`（即 `20:1`）；
    - 单笔请求超出当日硬日顶剩余额度时：**整笔拒绝**（`code: 'exchangeDailyCapReached'`、附 `remainingMerit` 与中文 `message`，不扣军功、不部分成交，杜绝误扣意外数量）。
  - 跨「基础/超额档」拆档结算（如当日已用 80、本次兑 40 → 前 20 按 50:1、后 20 按 20:1），返回 `rate`（单段为段汇率，跨段为平均汇率 `appliedRate`）、`appliedRate`、`gained`、`breakdown`、`daily`。
  - **幂等与回滚护栏**：
    - 同 `operationId` 重放检查提前到余额/日额度检查**之前**——日顶兑满或跨日后再重放也返回首次原回执且不双扣。
    - `previewMeritExchange` 与 `exchangeMerit` 共用同一纯预览函数（预览不翻日写状态）；`applyGrant` 发钱失败直接返回原错误码，**不扣军功也不占当日兑换额度**。
    - 日累计状态 `this.meritExchangeDay = { day, spentMerit }` 已接入 `serialize/restore`（旧档无此字段默认 `day:null, spentMerit:0`），按 `getDay()` 跨日自动归零。
  - **UI 展示与操作闭环**：
    - `getShopView()` 新增 `exchangeDaily` 汇总；`getExchangeOptions()` 每项附 `baseRate / currentRate / overflowRate / remainingMerit / preview10`（预演不足 10 军功时按剩余额度给 `merit/gained`，日顶满时 `preview10:null`、`currentRate:0`）。`S02ArmyRescueFlow.getMilitaryMeritSnapshot` 原样展开 `view` 自动透传，无需双写。
    - [LegionPanel.js](file:///d:/yijian18-engine/src/ui/LegionPanel.js) 军功页兑换区显示「今日已兑 X/300 · 100 内 50:1，超额 20:1」提示行，每行显示当前汇率与「兑 N 得 M」预计到账，按钮发实际可兑军功数（日顶满显示「今日已满」置灰）；军功页 `_measure` 高度改为与实际游标行数精确对齐（含空态行与提示行），杜绝底部裁切。
    - 错误提示：`S02ArmyRescueFlow` 文案表补 `exchangeDailyCapReached`（优先用后端中文 `message`）并在 fallback 链支持 `result.message`（仅改局部文案行，并行会话在 604/1124 行的 hunk 已核实完整未动）。
- 影响面：只动军功 → 铜钱兑换链，不动 `copperPerMerit` 名义基础价，不碰商店买卖定价与军功商店货架。

### 5.2 P30 = B1：紧缺/饥荒城粮食价格系数（封顶在 P25 `×3` 卖价上限内，已实施）

- **代码现状勘察与落点选择（重要说明）**：
  - 规格里的 `PricingService.quote` 在代码中没有独立类，R3 统一报价单点实装在 **`ReputationSystem.quote`**（`src/systems/ReputationSystem.js`，含 `SELL_PRICE_CAP = 3` 与声望态度系数）。为避免另立第二套报价器造成双源，**B1 直接挂在 `ReputationSystem.quote` 内部统一乘算一次**。
  - `ShopSystem` / `ShopPanel` 按 `domain-model/33-items.md` 记录**尚未接入示例游戏运行链**（`library.json.shops` 为空，且文档明确禁止在新代码中使用未接入模块），因此本批**不启用 `ShopSystem` 死模块**；同时新增场景命令 **`pricing.quote`**（`SceneGameplaySystemAssembler` 经命令网关注册，转发 `reputationSystem.quote`）作为商店/交易 UI、任务与触发器后续接入的唯一命令入口。未来钱货商店买卖接通时，把报价处改为调用 `pricing.quote`（或 `reputationSystem.quote`）并传 `cityId`、`itemId` 即自动获得声望 + 紧缺叠加报价。
- **生效数据源**：`ReputationSystem` 构造支持注入 `resolveFoodSupplyDays({ cityId })`；场景在 `citySettlementAssembly` 注入 `resolveCityFoodDays`——读 `cityAdmin`（缺省回退 `locationStates`）城池粮仓 `resources.food` 与人口 `population.total`，`days = food / population.total`（与 P13 `resolveFaminePenalty` 的 `demand = population × thresholdDays` 同源：每人每日 1 单位粮）。无人口城或已毁城返回 `null` → 不乘紧缺系数。
- **生效系数表**（`DEFAULT_REPUTATION_CONFIG.foodSupplyScale` 与 `game.project.json.reputation.foodSupplyScale` 均已写入，`merge` 深合并子键）：
  - 丰产（`days ≥ 7`）：`0.8`
  - 平稳（`3 ≤ days < 7`）：`1.0`
  - 紧缺（`1 ≤ days < 3`）：`1.5`
  - 饥荒（**`days < 1`**）：`2.5`
  - 系数本身 `clamp [minScale 0.8, maxScale 2.5]`。
  - **规格歧义修正记录**：定稿原稿饥荒行写过「`days < 1` 或已触发 `city.famine` 状态」——代码里 P13 `city.famine` 在 `days < famineThresholdDays(3)` 就会触发，若挂该条件会把 `1~3 天` 全部吞成 2.5，导致 1.5 紧缺档永不出现。且代码中城池并未持久化 `famine` 布尔字段（只在日结发事件）。故统一钉死为**纯 `days` 四档互斥阈值（7 / 3 / 1）**，四档全部有效；P13 的 `<3 天` 饥荒民心惩罚继续独立在民心轴生效，两轴互不抢占。
- **生效范围与上下限保护（严格守 P25）**：
  - 仅当 `kind ∈ { buy, sell }`、物品为粮食类（`foodItemIds` 默认 `['resource.food']` 或传入 `item.subType === 'food'`）、`cityId` 非空、已注入天数回调且 `foodSupplyScale.enabled !== false` 时乘算；`repair / craft / recruit` 或非粮食一律不乘（`supplyScale=1`）。
  - 买价：`base × multiplier × supplyScale`（`multiplier` 为现有声望态度系数），下限 `max(1, round(...))` 不变。
  - 卖价：`min(base × sellPriceCap, (base ÷ multiplier) × supplyScale)`，整数化后再次硬夹 `≤ round(base × sellPriceCap)`——**无论紧缺系数与声望系数怎么配，玩家卖价永不超过 `基础价 × 3`**。
  - `ReputationSystem.enabled === false`（P25 总开关）时保持原有零回归分支全部 `1.0`；裸 `ReputationSystem` 未注入 `resolveFoodSupplyDays` 时 `supplyScale` 恒为 `1`，既有报价单测零变化。
  - `quote` 返回新增 `supplyScale / supplyTier` 只读字段，另提供 `getFoodSupplyInfo(cityId, itemId)` 供后续 UI 查询档位；纯分档函数 `resolveFoodSupplyTier` 已导出。

---

## 6. 零回归与测试说明

- **零回归边界**：
  - `ArmyOrderSystem.canIssueOrder` 未注入时完全不拦截，既有裸 `ArmyOrderSystem` 单测不变。
  - `InventoryComponent.getStackLimit` 默认与旧 `item.maxStack` 完全一致；非运输车货舱（无 `stackLimits`）堆叠行为零变化。
  - `FoodLedgerSystem` 未注入 `resolveForageSource` 时拒绝无源抢掠（这是有意封堵印钞漏洞）；生产装配必注入。
  - `createAutoResupplyAdapter` 未注入 `supplyFromReachableSource` 且无仓补给时返回 `0`（有意取消虚空粮兜底）；`game.project.json.logistics.autoResupplyFromCamp` 维持 `true`。
  - `supplyBalance` 保留 `spoiled` 字段、新增字段恢复默认 `0`，旧存档直接可读；`foragedDay` 旧档为 `null` 不影响首日判定。
  - `MilitaryMeritSystem` 的 `meritExchangeDay` 旧档无此字段恢复为 `{day:null, spentMerit:0}`；`dailyBaseQuota/dailySoftCap/overflowRate` 配置由 `mergeConfig` 与 `game.project.json` 双保险补齐。
  - `ReputationSystem` 未注入 `resolveFoodSupplyDays` 或 `foodSupplyScale.enabled === false` 时 `supplyScale` 恒 `1`，既有报价断言零变化。
- **测试执行约束**：遵循用户规则，本轮代码改完后**不运行测试/构建/探针**；已同步更新直接受口径变更影响的单测断言（第一、二批：`FoodLedgerSystem.test.js`、`WarLogisticsAdapters.test.js`、`convoyCargoLoss.test.js`、`playerConvoyCart.test.js`；第三批：`MilitaryMeritSystem.test.js`、`ReputationSystem.test.js`）并用 Read/Grep 核实代码与测试写入一致，实际测试留待用户明确要求时执行。
