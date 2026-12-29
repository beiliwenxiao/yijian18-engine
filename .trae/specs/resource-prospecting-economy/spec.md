# 勘探与真实资源经济（营地 ↔ 城池）设计规格

> 状态：**全部决策已拍板（D1~D4，D4 选定方案 D4-A）** · **M4 已本地提交（commit `576be5d7`）；M1、M2、M3 已实现（2026-12-30，未自动 git commit）** · M5 待实现 · **本轮 M1~M3 按「不主动运行测试」规则只编写单测与做静态检查，未运行 vitest / node --test**
> **第二批闭环补强（2026-12-30，M1~M3 主体提交后）**：① 实查任务/触发器 `scenario.command` 的 `ActionDescriptorRegistry` 只强制 `scenarioId`（`scenario.command.<op>`）而 `operation` 可选，在 `SanguoDomainCommandFacade.execute` 增加 `scenario.command` 从 `scenarioId` 前缀回退解析 `operation`（显式 `operation` 优先，其它 commandType 不受影响），使 5 个新命令（`resource.revealVeins`、`resource.grantVeinReport`、`resource.survey.start`、`resource.survey.cancel`、`camp.veinPorter.adjust`）可被任务/触发器仅凭 `scenarioId` 直接调起；确认 `scenario.command` 的 `referenceFields` 为空故不需进 `commands.json`；② 远勘半路 `order` 被取消（置空且 `lastDistance > radius`）判 `orderReplaced` 中止，圈内自然停下不误判，扣粮前先校验 `_canCommitStory` 杜绝跨账本半截窗口；③ `DataDrivenPrologueScene.validateVeinCatalog()` 在账本单例创建时对 `resourceDeposits` 与场景 placement 跑一次 §2.2 静态契约自检（缓存 `veinCatalogValidation`，仅 `console.warn` 不阻断开局）；④ `LegionPanel`「区域远勘」标题行新增与 `CAMP_TRANSPORT_LABELS.viewProspectedSites` 同源的「查看已探明矿点」按钮，`viewProspectedSites` 动作打开大地图时用 `openAtWorld` 优先定位到未采空矿脉并屏显标记数量（打通 M4 一键调度缺料引导 ↔ M2 地图矿标记闭环）；⑤ 民夫 `_releasePorterSlot` 先清旧 `_workerWalks` 再调 `_releaseWorker` 防误删回家寻路项。新增 `test/resourceProspectingClosure.test.js`（已编写，未运行）。
> **M1~M3 落地摘要（2026-12-30）**：M1 交付 `VeinLedgerService`（`src/systems/VeinLedgerService.js`）、`config/resource-deposits.json`（10 个野外 `direct` 铁矿点 placement + 5 个 `city` 产业情报点，与 M4 五个矿场 `hinterlandSites.depositId` 回填互指）、`node.iron_vein_rich` / `node.iron_vein_poor`（`refreshMode: none`）、`ScenePlacementRuntime.onResourceNodeAttached` 实体生成/恢复对齐钩子、S02 `S02-camp-mine-point` 永久关闭 `spawnWhen` 与旧档幂等墓碑清理、旧 45s 虚空脚夫矿线彻底退役；M2 交付 `ProspectSurveyService` 与 `ResourceSurveyFlow`、`ARMY_UTILITY_COMMANDS`（九键 `ARMY_ORDER_TYPES` 零改动）与 `army.survey → surveyOrder` 路由、`CampSitePanel` 初勘节流预览与地面方位点、`LegionPanel` 营地页「区域远勘」、`WorldMapPanel` 十字选点「勘探」与已探明矿标记层、`triggerCatalog.json` 三事件登记、存档前 `flushProgressToBlackboard` 与读档恢复；M3 交付 `SanguoSceneCommandFlow` `direct` 矿手采原子 policy（`GatheringSystem.js` 零改动）与 `CampVeinPorterFlow` 民夫外勤（真扣 `veins`、仓满不吞矿、守敌/战时停工、离线聚合守恒、`camp.veinPorter.adjust` 命令、`LegionPanel`「外勤采掘」与 `CampBuildPanel` 木铁库存/摘要行）。详细落点、坐标与口径核实及衔接记录见各分册顶部落地实施记录（[01 §0](01-resource-contract.md)、[02 §0](02-prospecting-survey.md)、[03 §0](03-mining-logistics.md)）。
> **M4 落地摘要（2026-12-30）**：已接通城池日结（`SceneArmyOrderFlow` → `cityAdmin.settleDay` → `commitCities` 写 `locationStates` → `syncWarLogisticsState` 镜像）、辖区产业 `hinterlandSites` 产出与 `storyState.resourceSites` 状态、人口日耗粮与新饥荒模型（`useDailyUpkeepModel: true`，`dailyFoodPerCapita: 0.1`（斗口径），`graceDays: 2`）、产业随城易主与归属对齐、S05 塌方剧情联动（事实路径实测为 `s05Mine.collapseCommitted`，一次性 tag 不覆盖玩家抢修）与抢修、城池采购与城池调运，以及 **D4-A**（多源真库存一键调度、单趟/自动 `camp`+`city` 双源真扣、紧急调拨改向仅限军粮补入军团随身粮账）。与 M1~M3 的解耦处理及既有 P30 `resolveCityFoodDays` 尺度不一致遗留项详见 [04-city-hinterland-economy.md §0](04-city-hinterland-economy.md)。
> 核心结论：**矿脉先于营地存在于世界（按地质预置的真实资源节点），勘探只负责“发现”，不负责“生成”**；铁/铜等战略矿稀缺按地质带分布，不做“每个营地周围必有矿”；探索分「选址初勘 + 派队远勘」；采集真实扣减权威矿藏账本，民夫外勤与玩家手采共用同一本账；城池产出绑定「辖区产业」与人口铜钱税，并修正人口粮耗/饥荒口径，形成「地质分布 → 勘探 → 争夺/开采 → 运输/贸易 → 升级与军备消耗」闭环。

---

## 1. 已拍板决策记录与派生定稿值

### 1.1 用户拍板的核心决策（D1~D3 于 2026-12-29，D4 于 2026-12-30）

| # | 决策点 | 最终取值 | 理由 | 事后推翻的改动面 |
|---|---|---|---|---|
| D1 | 战略矿空间分布 | **稀缺按地质带分布**。营地近处常见木/草/药/石，铁/铜等战略矿只在特定山系与矿区；营地周围有没有铁取决于选址与外出远勘，**不保证每个营地周围都有矿** | 若到处都能探出铁，宛城/下曲阳矿带、运输商路与攻城的经济动机全部失效；稀缺分布让“选址、远勘、护矿、买矿、夺矿”成为真实选择 | **中**：地理摆放集中在场景 placement 与 `resourceDeposits` 静态目录数据层，不改账本/勘探状态机代码；把某些矿挪近营地属于纯数据调整 |
| D2 | 勘探触发与完成方式 | **选址初勘 + 派队远勘**（玩家也可亲自带队前往目标区域触发同一远勘流程），过程与结果纳入任务/触发器系统，保留玩家自主权 | 初勘让扎营选址有地质差异且所见即所得；远勘支撑战略纵深；全部走任务/命令体系，不回到写死在 Flow 里的私有计时器 | **小~中**：初勘与远勘是两个独立入口函数，共用同一个 `commitProspectedVeins` 揭示结算；调整入口 UI 不影响揭示与存档契约 |
| D3 | 城池日常产出 | **绑定辖区资源点（辖区产业）**。城池按实际控制的农田/林场/矿场（完好度）产粮/木/铁，人口只产铜钱与兵源；同步修正人口日耗粮与饥荒口径，并把城池 `settleDay` 接入运行日结 | 实查城池 `settleDay` 未接入运行日结且建筑 `production` 全空，同时饥荒按 `人口×3` 死阈值判定却从不扣人口日常口粮，产耗与民心完全脱节；绑定辖区产业并接通日结，让攻城、护矿、劫道直接改变城池收入 | **中**：集中在 `CityAdministrationService.computeCityProduction` / `settleDay` 与日结序列接线处；新模型由项目配置显式开启（`useDailyUpkeepModel` 等），引擎默认路径保持旧逻辑，旧单测零改动通过 |
| D4 | 旧「一键调度 / 紧急调拨」虚空直补的处理 | **D4-A：区分「真源调度调货」与「应急军粮保命直补」**（2026-12-30 用户拍板）。单趟/自动循环源扩展为本方营地+己方城池并严格扣真实源库存；一键调度改为多源真库存凑货（扣源库存、合并计一次运费、过遇袭损耗），凑不齐只列剩余缺口、不再虚空补齐；「紧急调拨」只保留**断粮保命粮食直补**（补军团随身粮），建材一律禁止应急虚空直补 | 若保留旧直补，玩家升 L3（木 300/铁 150）仍可靠少量铜钱凭空变出建材，勘探、挖矿与辖区产业全被架空；而保留粮食保命直补可避免极端围困局面无兜底死档 | **中（用户已明确拍板，允许推翻旧 §7.4 建材直补）**：改 `CampUpgradeTransportFlow` 的单趟/自动源判定、一键调度凑货结算与 `requestCampUpgradeEmergencyRemote` 路由；紧急弹窗拆分为「紧急军粮调拨」与「营地建材调度」两条路径；受影响的旧运输单测断言按 D4-A 新口径更新并在 M4 回报逐项列明 |

### 1.2 随方案一并记录的推荐定稿值（实现按此执行，策划可在配置调数值）

| 项 | 推荐定稿取值 | 说明 |
|---|---|---|
| 勘探揭示持久门 | 黑板 `storyState.prospected`（嵌套路径键） + placement `spawnWhen` | `storyState` 原生随存档落盘；与 S01 枯木 `s01Survival.axeFound` 门同一机制；`spawnWhen` 支持运行时显形、流式加载与墓碑优先 |
| 矿藏余量权威账本 | 黑板 `storyState.veins`（按矿点 id 存 `{ remaining, initialRemaining, depleted, updatedAtDay }`） | `pendingResourceNodeStates` 在 `applyPendingResourceNodeState` 应用后即 `delete`，只是恢复暂存缓冲，**不能**当离屏长期账本；放 `storyState` 零新存档段、天然跨 chunk/跨场景/离屏一致 |
| 玩家手采接入点 | 既有 `GatheringSystem` `settlementPolicy`（`SanguoSceneCommandFlow.prepareGatheringSettlement`） | 复用现成 `policy.commit` / `policy.rollback` 原子事务（`GatheringSystem.js:227-271`），**不修改 `GatheringSystem.js` 核心代码** |
| 初勘近圈半径 | **1000px**（配置 `cityAdmin.prospecting.initialRadius` / 场景覆盖） | 初勘直接揭示近圈内真实预置资源点：有矿就亮、没矿就明说无矿；选址预览与落营结果严格一致，不玩概率 |
| 初勘远方地质线索 | 仅给方向扇区与模糊描述（如“西北山麓似有矿脉延伸”），**不显形、不给精确坐标** | 防止初勘把全图矿脉直接看光导致远勘失去意义；线索来自静态矿带的 `hintDirection` 配置，不做随机 |
| 远勘区域半径 / 驻扎耗时 / 粮草成本 | 半径 **900px**；队伍抵达目标圈后驻扎 **10 秒**（同场景计时，跨场景战略行军抵达后按战略 tick 计时）；粮草 **5** | 粮草从派遣军团的随身粮账扣（不足则拒绝出发并提示，不赊账、不扣营地仓）；数值走 `game.project.json` 配置 |
| 远勘中断与重探 | 队伍全灭、主动撤回或离开目标圈 >1.5 倍半径 → 进度清零、已耗粮草不退，发 `surveyFailed`；区域已全部探明时拒绝重复扣费并提示「该区域已探明」 | 规则直白、防刷；区域探明状态存 `storyState.surveyAreas` |
| 野外矿刷新模式 | 战略矿 `refreshMode: "none"`（有限储量；富矿 `remaining` 120~240，贫矿 30~60）；常见木/草可再生但按游戏日/长周期配置 | 现有 `node.s05_iron_ore` 的 `refreshIntervalSeconds: 7200` 是 2 个现实小时，对战役等于不刷新；有限富矿才逼出贸易与扩张 |
| 常见地表资源初勘刷新 | 木/草沿用既有 `resourceNodes` 规则；新增野外木/草节点默认同类既有配置，不全局改旧节点 | 避免改动 S01/S05 等既有生存与任务节点导致回归 |
| 人口日常粮耗 | `ceil(population.total × dailyFoodPerCapita)`，默认 `dailyFoodPerCapita = 0.1`（**1 粮 = 1 斗 = 10 人日步兵口粮**，1000 人日耗 100 斗；2026-12-30 用户拍板定稿），`settleDay` **先扣粮耗再算饥荒** | 取代“只检查 `food < population*3` 却从不扣日常口粮”的失真逻辑；初始农田基础日产设为人口粮耗的 1.2~1.5 倍 |
| 辖区产业矿与野外手采矿隔离 | `mode:'city'` 产业矿场为据点级日结（`placementId: null`，不生成同名可手采矿节点），产出只受控制归属、完好度 `damageRatio` 与民心影响；`mode:'direct'` 野外矿才生成 `resourceNode` 供手采/民夫采，采空即永久墓碑 | 从数据结构上实现「一点一账」，杜绝“玩家在矿场按 E 挖一份、矿场每天又给城池刷一份”的双轨重复产出 |
| 勘探与迷雾的关系 | 首版**不依赖** `fog-of-war-vision` 的 `explored` 掩码（尚未实现）；只走 `spawnWhen` + 黑板事实 + 已探明标记 | 两个特性解耦可独立落地；迷雾 M2/M3 落地后仅需在视野过滤处多读一个 `isProspected` 判断 |

### 1.3 D4 拍板结论记录：推翻旧「建材虚空直补」，保留「粮食保命兜底」（D4-A）

**拍板时间与效力**：2026-12-30 用户明确选择 **D4-A**，授权推翻 [camp-blueprint/spec.md](../camp-blueprint/spec.md) §7.4（2026-12-23 拍板）中「一键调度直接补足升级缺口」与「紧急调拨直接补足升级材料缺口」的旧结论（原文保留在旧文档并加修订注，不改写历史过程）。未采纳的 D4-B（高价商购直补）与 D4-C（取消一切直补）仅作决策备查留档（见 [04-city-hinterland-economy.md](04-city-hinterland-economy.md) §6.4），**实现禁止走 B 或 C 分支**。

拍板背景（实查代码）：
- [CampUpgradeTransportFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampUpgradeTransportFlow.js#L168-L176) 的「自动循环/单趟」源端原先只认其他玩家营地（`listCamps({ ownerFactionId: 'player' })`），不支持以城池为源端（本方案扩展为支持己方城池源）。
- 同文件 [L277-L287](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampUpgradeTransportFlow.js#L277-L287) 的「一键调度 / 紧急调拨」原先直接 `扣运费 + remoteFilled = missingTotal` 凭空补缺口，不扣任何源仓库库存；`requestCampUpgradeEmergencyRemote` 实际也是为升级缺口补货而非给断粮军队补口粮。

D4-A 落地细则（实现 M4 严格按此执行，详见 04 §6.2）：
1. **单趟 / 自动循环运输**：源支持本方营地（`sourceKind: 'camp'`）与本方城池（`sourceKind: 'city'`），一律真实扣源端库存，禁止超装；扣运费 + 过遇袭损耗后入目标营仓（城源受非围城限制）。
2. **一键调度（营地升级缺口）**：改为多源真库存凑货（源为本方全部营地 + 己方全部非围城城池），合并只计一次运费 `fee = computeCampTransportFee(totalMovedQty)` 并按批次过遇袭损耗；**全势力库存凑不齐时，只入已凑到的货、不触发升级、不虚空补差额**，面板列出剩余缺口并提供「查看矿点 / 前往采购」引导；凑齐且扣除损耗后仍满足全部升级需求时才可接续执行升级扣费。
3. **紧急调拨（唯一保留的直补）**：改名为/UI 显示为「紧急军粮调拨」，只在**军队断粮（`supply.state ∈ {empty, collapse}` / `starved`）或士气 < 阈值（默认 50）**时触发可用，**补入目标为缺粮军团的随身粮账 `food`（脱离断粮状态）**，运费沿用 `computeCampTransportFee(补粮数量)`（基础 20 + 每单位 2 铜钱，不乘额外倍率）。木材/铁料等建材一律禁止进入应急直补分支。
4. **UI 分流与文案一致**：原紧急弹窗与营地页按钮拆开两条清晰入口——「紧急军粮调拨」（仅断粮/低士气应急，补军队口粮）与「一键调度（多源调货）」（补营地仓/升级缺口，需真实库存）。按钮文字、提示小字与真实行为严格一致。

---

## 2. 现状勘察结论（2026-12-29 实查代码，实施前必读防踩坑）

### 2.1 现行“营地自动变矿”与“城池产出不实”的证据链

1. **假矿摆设随扎营自动出现**：
   - [TPL-S02-camp.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/scenes/TPL-S02-camp.json#L28-L40) 对象 `S02-camp-mine-point` 在 `storyState.s02CampLaid === true` 时生成，引用 [library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L897-L903) `prop.s02.camp_mine`。
   - 该条目为 `type: "story"`、`worldProp: true` 的静态道具，贴图 `s05.environment.mineCollapse`（塌方矿坑图），**不是 `kind: "resourceNode"`，没有 `ResourceNodeComponent`**，玩家无法真正采集。
2. **脚夫矿线向虚空要矿**：
   - [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L188-L198) 写死 `logistics.minePoint = { placementId: 'S02-camp-mine-point', resource: 'iron', perTrip: 4, tripSeconds: 45, dwellSeconds: 6 }`。
   - [CampProductionStashFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampProductionStashFlow.js#L583-L640)：L2 蓝图 `unlocksLogistics: true` 后自动抓空闲民夫，到点蹲 `dwellSeconds`，经过 `tripSeconds` 后直接 `foodLedgerSystem.addCampStock({ entries: { iron: 4 } })`。无限循环、无储量概念、位置固定在营边模板偏移处，与扎营选址的地形无关，且写死在 Flow 私有 `_porterPhase` 计时状态中，任务系统不可见。
   - 仓满失败分支提示玩家扩建粮仓，且注释写明“容量满则本轮白跑”——已“采出”的矿被直接吞掉。
3. **两套资源键口径并存**：
   - `FoodLedgerSystem` 营地账 `camp.stock` 使用 `food / wood / iron / copper` 短键（`BuildingBlueprints` 将 `resource.wood → wood`、`resource.iron → iron`）。
   - 玩家采集/背包与 `ProductionSystem` 物品使用 `resource.iron / resource.wood / resource.food` 物品 id；[CampStockContainerAdapter.js](file:///d:/yijian18-engine/src/core/scene/CampStockContainerAdapter.js#L106) 的 `bagRows = ['resource.wood', 'resource.iron']` 负责背包侧映射。所有新入仓/扣费路径必须经同一个键规范化函数，不允许各写各的字符串。
4. **城池产出空转、饥荒失真**：
   - [CityAdministrationService.js](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L141-L174) `computeCityProduction` 只累加 `construction.definitions[].production` 与 `population.total * coinPerPopulation`（`coinPerPopulation = 0.02`）。
   - 实查 `game.project.json` `construction.definitions` 共 17 条，`production` **全部为空**。且进一步实查发现 `CityAdministrationService.settleDay` **在运行时没有任何调用方**（只有单测调用，日结序列只跑 `FoodLedgerSystem.settleDay`），存档里的 `production: {}` 是建条目时的初始空快照——即当前城池内政日结整体未接入运行，即便配了建筑 `production` 也不会自动按日生效（详见 [04-city-hinterland-economy.md](04-city-hinterland-economy.md) §1）。
   - 同文件 [L203-L214](file:///d:/yijian18-engine/src/systems/CityAdministrationService.js#L203-L214) `resolveFaminePenalty` 以 `food < population × thresholdDays`（默认 `thresholdDays=3`，人口 1000 即 3000 粮）判饥荒，但 `settleDay` **从不扣除人口日常口粮**（只扣可选 `garrisonSupplies` 驻军粮），导致粮仓静态不耗粮、一旦低于 3000 又猛扣民心，产耗完全对不上。

### 2.2 可直接复用的现有能力与硬约束（禁止重造轮子）

| 能力 | 实查位置与结论 | 对本方案的约束/用法 |
|---|---|---|
| `spawnWhen` 黑板门控 | [ScenePlacementRuntime.js](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L445-L457)：`path` 按 `.` 分段读取黑板，`equals / gte / lte / in / exists` 均支持 | **勘探矿 placement 严禁设置 `spawnMode: "story"`**！因为 [L436-L444](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L436-L444) 明确写着 story 模式下 `spawnWhen` 被忽略。保持默认 spawnMode 才会走 `spawnWhen` |
| 墓碑优先级与永久采空 | [L431-L435](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L431-L435) 墓碑判定在 `spawnWhen` 之前；`tombstonePlacement`（L403-428）写 `removed:true` 进 `pendingPlacementStates`（参与流式快照、跨场景持久），并销毁 live 实体、`forgetPlacements` | 采空矿优先走 `tombstonePlacement`；`refreshMode: "none"` 不给 `refreshAt`，[L530-L535](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L530-L535) 保证无 `refreshAt` 的墓碑永不自动释放，即便 `storyState.prospected` 仍为 true 也绝不复活 |
| 采空墓碑幂等清理前提 | `tombstonePlacement` L407-408：`_findPlacement(placementId)` 找不到 canonical placement 时直接返回 `{ ok:false, code:'placementNotFound' }` | **清理 S02 旧假矿不能直接删掉模板里的 placement 条目**！必须保留 canonical 条目（改成永不触发的 `spawnWhen`）或在流式合并前从活动模板投影中过滤后按旧签名墓碑化；推荐“保留条目、改永不触发 `spawnWhen` + 加载对账墓碑化”，详见 01 文档 §6 |
| `pendingResourceNodeStates` 性质 | [L1212-L1218](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L1212-L1218) `applyPendingResourceNodeState` 执行 `node.deserialize(state)` 后立刻 `delete`；`SceneFramePipeline` 只在 refresh 等时点写入 | 它是“应用到实体前的暂存恢复缓冲”，不是离屏期间持续可读的账本。权威余量放 `storyState.veins`，实体生成后对齐，见 01/03 文档 |
| `GatheringSystem` 事务钩子 | 构造函数与 setter 已支持 `settlementPolicy`（`GatheringSystem.js:28-53`）；结算 L227-271 调 `policy.commit({accepted, remainder})`，抛错或返回 `ok:false` 自动执行 `policy.rollback()` 并回滚背包快照、`node.remaining`、`node.depleted`、工具耐久与 `forgetOperation` | 玩家手采勘探矿只需在 `SanguoSceneCommandFlow.prepareGatheringSettlement`（[L30-35](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L30-L35)）为勘探矿追加账本 policy 分支，与 S09 未授权采集政策串联，**不改框架采集代码** |
| 矿藏耗尽时间戳 | [ResourceNodeComponent.js](file:///d:/yijian18-engine/src/ecs/components/ResourceNodeComponent.js#L87-L90) `beginDepletion(now, disappearDelaySeconds=30)` 写 `disappearAtMs` 与 `refreshAtMs` | 民夫离屏扣空矿点时应复用 `ResourceNodeComponent` 或同口径计算 `disappearAtMs`；为避免离屏 30 秒后实体永远不刷新的边界混乱，勘探矿统一采用“采空即 `tombstonePlacement` 立即下架墓碑化”（`remaining=0` 即不可再采，不拖延 30 秒） |
| 战略军令目录顺序契约 | [ArmyCommandCatalog.js](file:///d:/yijian18-engine/src/systems/ArmyCommandCatalog.js#L235) `ARMY_ORDER_TYPES = ARMY_COMMAND_CATALOG.map(key)`，`buildArmyOrderDefinitions()`（L332-339）同源派生；注释明确“顺序与 `armyOrders.orders` 数据表一致” | **禁止把 `survey` 塞进 `ARMY_COMMAND_CATALOG` 数组**，否则会改变 `ARMY_ORDER_TYPES` 和默认军令表。应仿照 `ARMY_TACTICAL_COMMANDS`（L185-199，`retreat`）单独建并列导出清单并合入 `COMMAND_BY_KEY`，复用 `label/hint` 查表而不污染九条战略令顺序 |
| 命令意图路由边界 | [CommandIntentRouter.js](file:///d:/yijian18-engine/src/systems/CommandIntentRouter.js#L53-L108) v1：场景点走战术、地图点走 `strategicOrder`（`unit.order`），跨域拒绝 `targetDomainMismatch` | 远勘加显式 `case 'army.survey'`：自己校验 `scenePoint` 或 `mapPoint`，返回新执行器 `okRoute('surveyOrder', ...)`，**不落入默认 `strategicOrder`/`unit.order` 九键分支**，由统一 `ResourceSurveyFlow` 接管后续行军/勘探 |
| 现代持久应用事件 → 触发器 / 任务目标 | `publishApplicationEvent('gathering.completed', data, { operationId, sceneId })` 是项目现行发布范式（[SanguoSceneCommandFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js#L129-L132)）；触发器与任务 `when` 以 `{ type, params: {...} }` 匹配；任务支持内置 `objectiveType: "custom.event"`（`QuestRuntime.js:92`）与项目 `questCatalog.objectiveTypes` 纯 JSON 扩展 | 远勘统一发布 `resource.surveyStarted` / `resource.surveyCompleted` / `resource.surveyFailed`（带确定性 `operationId`）+ `tutorialFlow.notify('surveyCompleted', payload)` 教程信号；在 `project/triggerCatalog.json` 登记三个事件供编辑器下拉选择，**不修改** `whenApplicationEventTypes` 白名单、不新建 JS 任务目标类 |
| 教程开始 / 结束原生机制 | 任务步骤原生支持 `{ type: 'tutorial', tutorialId, await: true }` 与 `{ type: 'tutorial', operation: 'showStep', ... }`（`quests.json` 实查）；`TutorialSystem` 支持 `completionPolicy: 'signal'` + `signalRules[{ signal, threshold, conditions }]`（`conditions` 支持 `field/operator/value`，无 operator 默认 `===`），且只消费当前正在显示的教程（`TutorialSystem.js:161-178,218-228`） | 勘探教程开始由任务 `tutorial` 步骤显式触发，结束由 `tutorialFlow.notify('surveyCompleted', payload)` 匹配 `conditions` 自动完成；`TutorialSystem` 的 `autoTrigger` 保持 false，禁止后台按顺序偷跑教程 |
| 城市运行时数据落点 | [SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L301-L315)：城市读写经 `readRuntimeCities`/`commitRuntimeCities` 落黑板 **`locationStates`**（按 id 整条替换合并），配置来自 `gameLoader.project.cityAdmin`（L436-443）；`variables.cityStates` 已被 `worldLocations + locationStates` 取代 | `CityAdministrationService` 的 `hinterlandSites` 相关运行时快照若挂在 city entry 上，`commitCities` 前必须保留完整字段；本规格将辖区产业运行时状态统一放 `storyState.resourceSites`，与 `locationStates` 解耦，避免被城池条目替换逻辑误删 |
| `worldLocations` 枚举与路网耦合 | [WorldLocations.js](file:///d:/yijian18-engine/src/core/world/WorldLocations.js#L136-L138) 严格拒绝未知 `kind`；文件头 L18 说明 `worldLogic.nodes/edges` 会按城池+据点自动重建拓扑；`WorldMapExtractor.test.js:192-198` 固定断言“8 城池 + 10 据点 + 每个 worldLocation 都有 locationState” | **不往 `worldLocations` 新增 `mine` kind、不塞勘探矿点**。否则会自动改变战略寻路路网拓扑并打破既有 8+10 契约测试。勘探矿与辖区产业图标由 `WorldMapPanel` 读静态目录 + 已探明事实单独画轻量标记层 |

---

## 3. 总体经济闭环（一张图看懂钱和物从哪来、到哪去）

```
【世界静态地质层】
  resourceDeposits（野外矿点/木草点目录：坐标、储量、富贫、地形线索、spawnWhen 事实路径）
  hinterlandSites（辖区产业目录：农田/林场/矿场、所属城池、关联矿点 id、基础日产）

        │  ① 勘探揭示（只写 storyState.prospected，不创造资源）
        ▼
【勘探层：玩家自主选择】
  初勘：扎营选址预览/落营 → 揭示营地近圈 1000px 内真实矿点（所见即所得）
  远勘：派小队/军团或亲自前往目标区（900px）→ 行军到点 + 驻扎 10s + 5 粮 → 写揭示事实 + fire('surveyCompleted')

        │  ② 发现后玩家三选一：亲自去挖 / 派民夫外勤（仅野外自由矿）/ 花钱或出兵取得
        ▼
【开采层：一点一账，真扣 storyState.veins】
  野外自由矿（非城池辖区产业）：
    - 玩家手采 → GatheringSystem（铁镐/耐久/背包事务）+ settlementPolicy 原子扣 veins 账本
    - 民夫外勤 → 玩家在营地绑定矿点与人数（L2 门槛保留）→ 扣同一 veins 账本 → 背回营地仓（仓满不卸货、不吞矿）
  采空（remaining=0）→ tombstonePlacement 永久墓碑 → 节点下架、脚夫解绑、城池辖区余量系数降为 0

【城池辖区产业】（据点级日结，归属 ownerFactionId + 完好度 damageRatio 决定归属与产能）
  形态：配置在 hinterlandSites（mode:'city' 产业情报点，placementId=null），不在地面摆同名可手采矿节点
  矿场：按基础产出 × 控制系数 × 完好度(1-damageRatio) × 民心乘数 × 等级乘数，产 iron（不受手采双重消耗）
  农田/林场：按基础产出 × 控制系数 × 完好度 × 民心乘数 × 等级乘数，产 food / wood
  人口：产 coin（税收）与 recruitable（兵源）；每日按人口消耗 food，粮仓不足触发 famine 扣民心

        │  ③ 跨主体流通（都要付成本，无免费瞬移）
        ▼
【流通与回收层】
  城池 → 营地：领用/输送（扣城池真实库存 + 运费 + 遇袭风险 → 入 foodLedger 营地账）
  城池 ↔ 铜钱：向城池采购铁/粮（花铜钱、耗城池库存）/ 商路贸易
  营地 → 消耗：升级 L1→L2→L3、工位锻造（铁→铁锭→箭/甲）、装备耐久维修、栅栏维修、驻军日维护与出征粮耗、运费与军饷
  防死锁底线：S02 剧情 L1→L2 资助保留；木/草可再生；有钱可向城池买矿，有力可打矿场，有手可挖贫矿
```

**「一点一账」核心原则（防止资源翻倍的第一铁律）**：
- `mode` 在静态目录中一次定义、运行期不变（首版不做 `direct ↔ city` 模式互转，彻底避免民夫/墓碑/储量迁移边角 bug）：
  - `mode: 'direct'` 野外直采矿（`placementId` 非空、`siteId: null`）在场景生成真实 `resourceNode`，供玩家手采与民夫外勤扣 `storyState.veins` 储量；永不计入任何城池的日结产出。
  - `mode: 'city'` 辖区产业情报点（`placementId: null`、`nodeRef: null`、`siteId` 非空）不生成手采矿节点，勘探揭示后点亮地图产业图标与情报（位置、归属、基础日产、守军概况）；产出只走城池 `settleDay` 日结。
- 玩家想获得 `city` 产业矿的铁，必须控制所属城池/产业（改变 `ownerFactionId`）后走领用/调拨，或花铜钱采购交易；不能直接在矿场按 E 挖。两条通道的对象、数据字段、实体生成与产出结算完全分离，从契约层物理保证同一批资源绝不双份发放。

---

## 4. 文档目录与依赖顺序

按模块分批编写、按依赖顺序实施；后续实现**一次只做一个里程碑**，前一个里程碑完成并经验收后再进入下一个：

| 顺序 | 文档 | 覆盖里程碑 | 核心内容 |
|---|---|---|---|
| M1 | [01-resource-contract.md](01-resource-contract.md) | 资源契约、账本与假矿退役 | `resourceDeposits` 静态目录与校验、`node.iron_vein_rich` / `node.iron_vein_poor` 通用节点、`storyState.prospected` / `veins` / `surveyAreas` / `resourceSites` 黑板契约、矿藏账本服务 `VeinLedgerService` 接口、S02 假矿与虚空矿线停用及旧档安全墓碑清理 |
| M2 | [02-prospecting-survey.md](02-prospecting-survey.md) | 初勘与远勘（接入命令与任务系统） | `CampSitePanel` 初勘预览与近圈揭示、`army.survey` 意图与目录投影（不动九键 `ARMY_ORDER_TYPES`）、`ResourceSurveyFlow` 状态机与复用行军、开始/完成/中断/防重条件、原子提交 + `publishApplicationEvent`（`resource.survey*`）+ `triggerCatalog.json` 登记 + 教程 signal 通知、地图/小地图已探明矿标记层 |
| M3 | [03-mining-logistics.md](03-mining-logistics.md) | 真储量开采与民夫外勤 | 玩家手采接 `prepareGatheringSettlement` policy 原子扣账、实体加载时按账本对齐、民夫外勤绑定 UI（玩家决定挖哪/派几人）、在场与离屏统一扣账、入仓键统一与仓满不吞矿、守敌/战时停工与采空解绑 |
| M4 | [04-city-hinterland-economy.md](04-city-hinterland-economy.md) | 城池辖区产业与粮耗闭环 | `hinterlandSites` 配置与 `storyState.resourceSites` 状态、`computeCityProduction` 扩展与产出明细、人口日耗粮与饥荒顺序修正、S05 塌方剧情联动、一点一账静态隔离与产业控制权易主、城池↔营地运输与采购、D4-A 拍板落地（真源凑货 + 仅限粮食应急直补） |
| M5 | [05-content-tasks-acceptance.md](05-content-tasks-acceptance.md) | 地质关卡布置、任务教程与总验收 | 各区域矿带/农田/林场摆放规范、守矿与风险配置、「勘探与立足」示例任务链 JSON（明确开始/结束条件、mapTargets、教程起止）、各里程碑验收清单与旧规格修订清单 |

---

## 5. 跨里程碑共享硬规则

1. **不新增资源种类**：只使用现有物品/账本资源键（`food/wood/iron/stone/herb` 与 `coin/currency.copper`）。需要铁锭、箭矢、装备时仍走既有 `ProductionSystem` 工位配方，勘探只产出原材料。
2. **性能优先（第一工程原则）**：
   - 勘探初勘只在选址面板打开/光标落点变更（节流 ≥150ms）与落营确认时计算；主场景每帧热路径**零全图扫描、零数组深拷贝**。
   - 远勘活动状态仅存“正在进行中的勘探单”（通常 0~3 单），每帧只推进这几单的计时与一次距离检查；已探明结果写入黑板静态事实，运行期不再重复计算。
   - 民夫外勤沿用事件/阶段推进（`_walkWorkerTo` 航点或阶段计时器），不给每个民夫加独立逐帧 A*；每营地同时外勤民夫上限取蓝图 `staff.worker` 配置（L2 为 3、L3 为 5）。
3. **幂等与事务**：所有跨账本写操作（扣矿、扣粮、扣铜钱、入仓、写 `prospected`）带确定性 `operationId`（禁止 `Date.now()` / `Math.random()` 作为唯一幂等键，跨会话/读档续跑要带稳定序号或 boot nonce 的确定组合，参照 `CampFoundationFlow` 既有幂等键规则），先全量校验再一次性提交，失败回滚不留半截状态。
4. **玩家自主权**：系统不替玩家默认开矿、不自动把玩家背包材料充公。民夫外勤必须玩家主动绑定矿点并确认人数；远勘必须由玩家下令或亲自带队进入；自动选项一律做成显式开关且默认关闭（战时避难、采空停工等“保护性停工”除外，但必须明示原因）。
5. **存档兼容与离线推进**：
   - 新黑板字段全部可选（缺省视为 `{}` / 未勘探 / 初始储量），旧档读入不报错。
   - 旧档中已扎营但未勘探的营地**不会追溯补发矿脉**（也不会继续白送铁）；初勘可对旧档已存在的营地提供一次“补做初勘”按钮，由玩家点击触发（不自动执行）。
   - 跨场景/离屏结算（远勘、离屏民夫外勤、城池日结）不依赖矿实体必须加载在内存中；以 `storyState` 账本与战略时钟为准。
6. **按钮写法与提示文本一致**：所有 UI 按钮、右键菜单、指令环项与 `InputHints` / 教程文案引用同一来源（`ArmyCommandCatalog` 查表函数 `getArmyCommandLabel` / `resolveArmyCommandHint` 或统一配置表），禁止手写两处不同文案。
7. **测试纪律**：本规格记录阶段不运行任何测试。后续每个里程碑实现时补充对应单测；全量测试中本批引入的失败必须修复，历史存量失败仅记录、不改断言、不掩盖。
