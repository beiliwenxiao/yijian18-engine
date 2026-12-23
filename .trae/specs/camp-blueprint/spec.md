# 建筑蓝图与营地等级 设计规格

> 状态：需求与决策已拍板（2026-12-23）；本文档全部章节已实现并落地（实现落点见第 9 节）。
> 经济循环已拍板（见第 7 节）；数值与配置已定稿（见第 7.6 节）。
> 定位：ARPG + 轻 SLG 融合；建筑蓝图是场景编辑器的独立资产类型，营地等级是蓝图按类型+等级的成长链。

---

## 1. 需求与已拍板决策

### 1.1 建筑蓝图

- 在场景编辑器中新增**建筑蓝图**类型（独立资产类型，不是场景模板、不是场景文件）。
- 现有营地相关的模板，类型全部改为建筑蓝图。
- 建筑蓝图必须有：**名称、蓝图类型、等级、需要资源**等属性；另含内容布局（图层/放置物/锚点/默认栅栏/人员工位）、容量与效果。
- 蓝图类型至少包含：**营地、城池、要塞、关隘、桥**，以及单体建筑类蓝图；类型可扩展。
- 同一蓝图类型下按**等级**形成成长链（营地：L1→L2→L3；桥等单级类型等级固定为 1）。

### 1.2 营地等级与升级

- 营地等级先做 **L1 / L2 / L3 三级**，L4（要塞化）仅预留，不实现。**L4 禁止创建（2026-12-23 用户裁定）**：编辑器等级输入钳到 L3 并提示「L4 仅预留，禁止创建」，不提供创建入口；`validateBlueprintDefinition`（`BLUEPRINT_TYPE_MAX_LEVELS.camp = 3`）对超限蓝图直接报错。
- 升级节奏：**一键确认 + 几秒演出**（约 2~4 秒），不做计时等待，演出可跳过、不阻塞行动。**演出播放位置 = 营地中心（2026-12-23 用户裁定）**：`CampFoundationFlow.getCampUpgradePerformance()` 提供锚点（S02 选址世界坐标 → 粮账营地坐标 → 营心回退）与进度，`renderWorldOverlay` 在演出窗口按锚点播放图片（`campUpgradeConfig.performanceImage` 可换美术图）或内置金环扩散+尘土升腾动画。
- 默认**全自动**：升级时按蓝图锚点自动落位/替换建筑，玩家手动仅做微调。
- **不允许**同一等级多种蓝图变体（轻 SLG 边界，保持线性等级）。

### 1.3 剧情与场景衔接

- **S02**：营地由玩家通过扎营功能自行选址与建造。等级路径取 **A 案**：
  - 扎营完成按 **L1 行军营地**落成；
  - 战后「营地交接」提升到 **L2 军营**（自然作为升级系统教学）；
  - 紧接的「营务上手」（粮仓/军械工坊/征召处/招众旗）在 L2 建筑就位后交互。
- **S10 临时扎营**：继续保持固定工位逐项修筑（营火/拒马/栅栏/箭塔）；修复完成后相当于直接达到 **L2 蓝图**。

### 1.4 跨场景与持续升级

- 离开营地所在场景后，**仍可继续升级**，且要能跨场景。
- 与跨场景战略级军团命令联动：输送资源、输送军队、出征等。
- 离线/不在场状态不影响升级完成与等级持久化（无在线等待门槛）。

### 1.5 非目标

- 不做逐栋手动选址建造强制流程（手动仅微调/补建）。
- 不做同等级多条升级分支。
- 不做长计时等待或付费加速。
- 不把剧情专属物（粥棚、令旗、招众旗、征召官、矿点、任务区）写进通用营地蓝图。

---

## 2. 建筑蓝图定义（设计概念）

### 2.1 资产属性

| 字段 | 说明 |
|---|---|
| id / 名称 | 蓝图稳定标识与显示名 |
| 蓝图类型 | 营地、城池、要塞、关隘、桥、建筑…… |
| 等级 | 同类型内成长档位（营地 1/2/3） |
| 需要资源 | 升级/建造该蓝图扣除的资源清单（物品 id + 数量） |
| 内容布局 | 图层 + 放置物/分组，坐标以**营地中心为原点**（模板坐标原点 = 营地中心） |
| 默认栅栏/营门 | 栅栏材质、门位默认值（外形与半径仍由落位选址决定） |
| 容量与效果 | 粮草上限、驻军上限、工位/配方解锁、防御项 |
| 人员/岗位 | 民夫/脚夫/守卫等默认配置 |
| 前置条件 | 可空（L3 已定：不需要额外门槛，仅按需要资源） |

### 2.2 运行时用法

- 创建营地：按落位点 + 选址外形/半径实例化当前等级蓝图，剧情附加内容留在宿主场景层。
- 升级：选择同类型下一等级蓝图做**增量/替换**——旧建筑退场或被替换项替换，新建筑按蓝图锚点落位，其余已有建筑与玩家手动调整保留。
- 升降级不重置已调整的栅栏环与建筑位置；锚点被占时自动挪到最近空闲合法点。
- 同一套蓝图定义可服务多个营地实例（跨场景实例独立持有等级与状态）。
- 实现口径（`BlueprintRuntimeService`）：实例状态存 `storyState.blueprintInstances`（`instanceId/blueprintId/level/sceneId/center/positionDeltas/skipObjectKeys`）；坐标 = 蓝图对象坐标 +（实例中心 − 蓝图锚点）+ 偏移；差分按忽略蓝图元数据的 placement 签名判断保留/替换/移除/新增；**实例所属场景固定为营地所属场景**，跨场景升级只更新持久化与当前场景投影（不在当前场景时 deferred，回到场景按投影重建）。**营地蓝图通用（2026-12-23 用户裁定）**：稳定 `placementId` 为场景无关命名（`camp-*`，= 蓝图对象 id），任意野外场景实例化复用同一稳定 ID（placement id 按场景作用域隔离），`hostScene` 限制已删除；任务/固定工位已建成的建筑经实例 `skipObjectKeys` **对比叠加**跳过生成，升级差分按 skip 过滤。S02 建筑/装饰/营帐布局由 `blueprint.camp.l1/l2/l3` 单一来源提供，`TPL-S02-camp.json` 只保留剧情专属物（储物箱/采矿点/民夫/监狱与官署 NPC）；模板合并时按 `getDeclaredPlacementIds()` 跳过蓝图已声明同名对象。

### 2.3 编辑器

- 场景编辑器新增「建筑蓝图」文档类型与入口；现有营地相关模板条目迁入该类型（`editor/config/scene-templates.json` 只保留通用场景模板 blank/outdoor/indoor/battlefield）。
- 蓝图编辑器与场景摆放共用图层/放置物能力；蓝图坐标原点固定为营地中心（`meta.campAnchor` 语义）。
- 编辑器需能编辑：名称、蓝图类型、等级、需要资源、内容布局、容量/效果字段。
- 已实现项：左侧按类型分组的蓝图列表（等级、校验告警、属性/复制/删除）、属性弹窗（ID/名称/类型/等级/描述/基础粮草与驻军/可用外形/解锁工位/解锁后勤/骑兵训练/锚点/默认半径/默认外形/默认栅栏材质/默认营门数/人员岗位/前置条件/需要资源）、保存前校验（同类型同等级唯一、资源 id 对照工程物品库、营地锚点必填、等级链断档警告）、顶部蓝图属性条（属性/布局统计/告警/等级链前后切换/复制）、`?blueprint=<id>` 深链定位、蓝图内容布局直接写回 `config/building-blueprints.json`。

---

## 3. 营地等级与内容

| 等级 | 名称 | 定位 | 核心内容 |
|---|---|---|---|
| L1 | 行军营地 / 临时营地 | 扎营起步，过夜、休整、避战 | 火堆、制皮木支架、小庇护所、木栅栏圈 + 营门 |
| L2 | 军营（标准营） | 正式军团驻地与经营中枢（对标 S02 当前形态） | 军营营帐、铁匠铺、军械工坊、征召处、粮仓、营房×2、弓箭坊、箭塔×2、制皮工位、民夫/脚夫 |
| L3 | 大营（中军大营） | 战役间的战略支点、出征基地 | 中军帅帐、训练场（骑兵前营）、粮仓×2、营房×4、箭塔×4、土垒/石墙、自动运输与工位扩容 |
| L4（预留） | 要塞化营地 | 与城池/要塞蓝图衔接 | 城垣、城楼、医馆、马厩、校场（本期不做） |

### 3.1 L1 行军营地

- 内容：三件套 + 默认木栅栏圈 + 营门；可休整、点火、制皮。
- 容量：粮草 500；驻军 50（小庇护所）。
- 不开放铁匠铺/粮仓/征召处/营房。
- 资源门槛：无（沿用扎营指令现有消耗）。
- 蓝图效果：可用外形圆/方/六/八边形；解锁 `station.tannery` 制皮工位；默认木栅栏×1 门；人员 worker×2。

### 3.2 L2 军营（标准营）

- 相对 L1 增量：小庇护所→军营营帐（替换）；新增铁匠铺、军械工坊、征召处、粮仓、弓箭坊、营房×2、箭塔×2、制皮工位、民夫/脚夫。
- 解锁：武器装备/箭矢生产链、存粮/补给交互、招兵与驻军、守营防御、矿点→营地自动运输。
- 容量：粮草 1250（蓝图基础 750 + 粮仓 500）；驻军 300（2 营房×100 + 营帐 100）。
- 资源门槛（定稿）：木料 10、铁料 8、粮草 40（S02 初始营地仓库存即可覆盖，符合「无需额外刷材料」）。
- 蓝图效果：解锁 `station.tannery` / `station.forge.anvil` / `station.workshop.carpenter` / `station.camp.bowyery` 与自动运输 `unlocksLogistics`；默认木栅栏×1 门；人员 worker×3 + guard×1。

### 3.3 L3 大营（中军大营）

- 相对 L2 增量：军营营帐→中军帅帐（替换）；新增训练场、粮仓×1、营房×2、箭塔×2~4；栅栏可选土垒/石墙；自动运输与工位扩容。
- 容量：粮草 2000（基础 1000 + 粮仓×2 1000）；驻军 500（4 营房×100 + 营帐 100）。
- 资源门槛（定稿）：木料 300、铁料 150、粮草 300（中期目标；铜钱通过运输运费/紧急调拨运费回收）。
- 前置条件：**无额外门槛**（仅按需要资源）。
- 蓝图效果：解锁训练场工位与 `cavalryTraining`；默认土垒栅栏×1 门；人员 worker×5 + porter×2 + guard×2。

> 容量与门槛最终写入蓝图属性，由策划调整；粮草上限/驻军上限由蓝图直接声明。

---

## 4. 升级流程

1. 入口：营地主要交互（火堆/帅帐/营建面板顶部）显示当前等级→下一级、资源缺口、前置状态；军团面板「营地」页可跨场景管理所有玩家营地。
2. 确认：校验并扣除资源，进入 2~4 秒演出（不阻塞、可跳过）。
3. 演出内容：旧建筑退场/替换，新建筑按蓝图锚点错开落位；已有建筑与玩家手动微调保留。
4. 结束：提交营地等级事实并存检查点；离线或离开场景不阻止升级结果落地。
5. 实现口径：一键确认 `requestCampUpgrade` 异步校验蓝图前置 `requires` 与资源缺口；本地仓扣费 operationId 固定为 `camp-upgrade-cost:<campId>:<from>-><to>`，运费为 `camp-upgrade-fee:...`（幂等不重复扣）；扣费失败回滚运费；扣费成功先落粮账等级/容量、执行 S02 模板等级内容（事实/退场/剧情残留组分批），再按蓝图实例做增量升级（未变 live 实体保留、消失项销毁、新增/替换项落位），最后更新栅栏默认材质并写检查点。`performanceMs` 驱动面板“升级演出中”与分批节奏（S02 `levelContent` 分组逐批 spawn，画面层不阻塞操作）。
6. 资源不足路径：缺口只提示不扣费；可走「一键调度运输」「单趟运输」「自动运输」「紧急调拨」。紧急调拨在军团断粮/濒饿或士气 < 阈值（默认 50）时自动弹窗（打开营建面板并提示运费），允许直接补足缺口并扣运费。

---

## 5. S02 与 S10 衔接

### 5.1 S02 营地（A 案）

1. 营旗/军团指令扎营 → 选址（外形/半径）→ 按 **L1 行军营地**落成。
2. 夜袭 500 → 决战 1000 + 傅燮。
3. 战后「营地交接」→ 触发 **L1 → L2** 一键升级（演出 2~4 秒，素材可用张角给的粮草/铜钱与战利品覆盖门槛）。
4. 「营务上手（任选两项）」交互点全部就位（粮仓/军械工坊/征召处/招众旗）。
5. S02 剧情专属物保留在场景层，不进入通用营地蓝图；S02 营地内容作为 L2 标准蓝图的参考来源。
6. 实现口径（蓝图单一来源）：扎营落成时 `CampFoundationFlow.handleCampCompleted` 按 `blueprint.camp.l1` 实例化 L1（`camp-shelter/camp-fire/camp-tanning-rack/camp-gate`），营址取选址 `site.world`；战后 `storyLevelUpgrade` 对账 `s02CampHandover ∈ {joined, independent}` → `requestCampUpgrade(storyAuto)` → 提交 `story.s02.camp.level2`（写 `s02CampL2/s02BarracksTentBuilt`）并升级蓝图实例到 L2（移除庇护所、新增军营营帐/铁匠铺/军械工坊/弓箭坊/征召处/粮仓/营房×2/箭塔×2等）；L3 由营地面板/军团面板或命令 `story.s02.camp.level3` + 升级触发。`TPL-S02-camp.json` 只保留剧情专属物（储物箱/采矿点/民夫/监狱与官署 NPC），合并投影时跳过蓝图声明过的稳定 ID；模板坐标已是宿主局部（营心 624,404），合并只加块偏移、选址平移走组级偏移。旧「小庇护所单独施工升营帐」入口在蓝图模式下关闭，避免绕过蓝图差分。

### 5.2 S10 临时扎营

- 保持固定工位逐项修筑（营火/拒马/栅栏/箭塔）。
- 四项完成后直接套用 **L2 蓝图布局（2026-12-23 用户裁定）**：等级/容量/工位按 L2 结算，同时实例化 L2 蓝图布局；任务已建成的营火/箭塔经 `skipObjectKeys` 对比叠加跳过（拒马/栅栏无蓝图对应物），其余蓝图对象全部落位。
- 任务步骤（点燃营火/修筑拒马/垒砌栅栏/修筑箭塔/完成营地迁移）保持原样。
- 实现口径：`S10ConstructionFlow` 四件套完工结算调用 `CampFoundationFlow.applyCampLevelByBlueprint('camp.s10.creek', 2, { taskBuiltKeys: [...] })` 落等级并同步蓝图实例（skip 对象持久化进实例）；`S10StoryFlow` 迁移登记时已完成施工同样直接套用 L2 布局；S10 后续 L2→L3 走统一 `requestCampUpgrade`（蓝图稳定 placementId 场景无关，各场景实例复用不冲突）。

---

## 6. 跨场景与战略命令

- 营地实例与蓝图分离：每个营地实例持有等级、位置、已调整布局与状态，进存档。
- 离开场景后仍可升级；需支持跨场景资源输送、军队输送、出征等军团战略级命令接入（复用现有模块 15 军令/政令、押运与粮道体系）。
- 升级/资源扣除走权威事务，跨场景操作幂等。
- 实现口径：
  - 营地事实源为 `FoodLedgerSystem`（level/capacity/baseCapacity/garrisonCapacity/position/sceneId/stock/维护字段，随 `warState.logistics.foodLedger` 存档）；蓝图实例在 `storyState.blueprintInstances`；两者按 campId 绑定，跨场景读同一账本。
  - 跨场景升级：`CampFoundationFlow.requestCampUpgrade({campId})` 可在任意场景对任意玩家营地调用（军团面板「营地」页、命令 `camp.upgrade` / `camp.upgrade.dispatch` / `camp.upgrade.emergency` / `camp.upgrade.autoRoute` / `camp.transport.route` / `camp.transport.manual` / `camp.transport.manualUpgrade`）；蓝图实例保留营地所属 `sceneId` 与 `center`（中心优先 S02 选址 site.world、次营地仓 position/existing.center），不在当前场景时 `BlueprintRuntimeService` 返回 deferred，回场景按持久化实例投影重建。
  - 军团战略命令接入：模块 15 军团军令「运输」打开军团面板「营地」页进行营地资源调度；`SceneArmyOrderFlow._executeTransport` 对 `target.campId/targetCampId` 直接走营地账本单趟运输（保留既有 ConvoySystem 实体押运通道）；出征（move/attack/ambush/assault/siege/raid）、驻守、扎营命令维持原有模块 15 入口，可跨场景对任意营地/军团使用；营地升级/驻军/粮账是这些命令的全局资源与补给底座（`deliverFromCamp` 补给顺序与营地/城池仓绑定，`FoodLedgerSystem.listCamps` 提供跨场景营地清单）。
  - 升级与运输扣费/入账均带确定性或 boot-nonce operationId，崩溃重进不重复扣/加；读档通过 `_ensureCampLevelFlags` / `_reconcileBlueprintCampInstance` / `_reconcileStoryLevelUpgrade` 幂等对账。

---

## 7. 经济循环（已拍板 2026-12-23）

> 定位：ARPG + 轻 SLG；沿用模块 9 的「受控通胀 + 粮草硬约束 / 铜钱软约束」双轨，
> 营地升级作为中期主要资源回收口；把例行运输自动化，把偶发危机留给玩家。

### 7.1 资源角色（不新增资源种类）

- **粮草（硬约束）**：不可购买，产出/缴获/截获/城池产出；主要回收口 = 驻军粮耗、出征、部分升级。
- **铜钱（软约束）**：可通胀；主要回收口 = 招募、NPC 工钱、升级、维护。
- **物资（木柴/铁矿/铁锭/皮革/箭矢/装备等）**：战斗掉落/采集/矿点自动运输/工位加工；
  主要回收口 = **营地升级**、装备耐久、箭矢消耗、设施维修。
- 蓝图 `需要资源` 只引用现有物品 id，不新增资源种类；材料以本地稳定可产出的物资为主。

### 7.2 三层经济流量

1. **个人层（ARPG）**：战斗掉落/采集/任务奖励直接进背包；回营地进仓库/粮账；不强迫为材料专门刷图。
2. **营地层（轻经营，自动为主）**：日结维护 + 自动生产（设定目标库存/持续配方后民夫自动上岗、
   脚夫自动搬运、产物入仓）；玩家只处理异常（缺料/仓满/被袭/升级决策）。
3. **战略层（跨场景）**：城镇税收/产粮 → 运输队按路线送往指定营地；营地→前线输送军队/粮草；
   粮道可能被劫/断，属于偶发危机（复用模块 2/9 押运与粮道规则）。

### 7.3 维护与回收口（全部接入）

- **营地维护只扣驻军粮草**（不扣工位工钱/设施维护费）。实现：`FoodLedgerSystem.settleCampUpkeep` 逐日幂等（`upkeepSettledDay`），`due = max(level × foodPerLevel, floor(garrisonCapacity/100) × foodPerGarrison100)`，只核玩家营地，缺粮扣到 0 并发出 `camp.upkeepShort`；在 `settleDay` 内自动调用。
- 模块 9 既有消耗**一期全部接入**：装备耐久（`EquipmentSystem.consumeDurability` 接入 `CombatSystem` 出手/受击扣减）、箭矢消耗（`AmmoService` 接入 `CombatSystem` 远程攻击前扣箭）、军饷（征兵/购马/购马具/训练骑兵及围城后勤检查消费 `currency.copper`，工位配方工钱走 `ProductionSystem`）、粮草腐损（军团 `storageSpoilPerDay` + 军营梯度损耗 `settleCampSpoil`）、维修（`EquipmentRepairService` / `ToolRepairService` / 营地栅栏与 S10 工事维修消耗材料）全部生效。
- 升级消耗是 L2/L3 的一次性大额回收口；跨场景运输有成本/风险（运费、遇袭损耗），不是免费瞬移：单趟运输/自动循环运输按 `transportAmbushChance`（默认 6%）触发遇袭，按 `transportAmbushLossRatio`（默认 25%，每堆至少留 1）损耗货物，事件 `camp.transportAmbushed`；一键调度/紧急调拨/单趟均按缺口总量扣运费（基础 20 + 每单位 2 铜钱，优先玩家背包铜钱，其次营地仓铜钱、粮草兜底）。

### 7.4 升级扣费与跨场景调度

- **升级资源从营地本地仓库/粮账扣除**（不扣玩家背包）。
- 仓库不足时：升级面板显示缺口，并提供 **「一键调度运输」** 入口（系统生成运输/采购单，
  不要求玩家逐趟手动搬）。
- **三种运输自动化档位都要有**：
  1. 手动下达每一趟：军团面板「营地」页「单趟」按钮 / `requestCampManualTransportForUpgrade` / 命令 `camp.transport.manualUpgrade`（按缺口从源营地现有库存装车，有多少运多少，扣运费+遇袭风险；不自动升级，补满后点升级）；
  2. 设定自动循环路线（自动往返）：`registerAutoTransportRoute` / `setupCampUpgradeAutoRoute`（营地页「自动运输」按缺口自动生成源→目标路线，按秒节流循环补运，扣运费+遇袭风险，随存档 `storyState.campTransportRoutes`）；
  3. 系统一键调度：升级面板/军团面板「一键调度」(`requestCampUpgradeTransport`)，系统直接补足缺口并扣运费后完成升级。
- **紧急远程直调**：玩家军队濒临饿死（断粮/饥饿临界）或**士气 < 50** 时，**自动弹窗提示**，
  允许**远程直接调拨**升级所需资源，并**直接扣除运费**。实现：`_checkEmergencyUpgradePrompt` 每帧检查（默认 60 秒冷却），满足时自动打开营建面板并提示运费；`requestCampUpgradeEmergencyRemote` 补足缺口、扣运费、完成升级（军队已濒饿时剧情自动升级缺资源亦可自动补齐）。
- 跨场景升级不依赖玩家在场，离线/切换场景不阻塞升级结果落地；扣除走权威事务、幂等。

### 7.5 升级节奏与资源量级

- **S01**：纯个人生存小循环（火堆/食物/庇护所），不接入营地经济。
- **S02**：扎营落 L1；战后「营地交接」升 L2，门槛用张角给的粮草/铜钱 + 战利品即可覆盖，
  不需额外刷材料；L2 后工位/仓库解锁，支撑「营务上手」。
- **L2 → L3：中期目标**（不是后期长期目标）；玩家在后续战役中边打边攒，
  借城池税收/运输线补齐；L3 解锁骑兵训练、更大容量与防御，作为战役支点。
- 升级收益必须可直接感知：容量、驻军、解锁建筑/配方/兵种/防御数值。

### 7.6 数值与配置定稿（2026-12-23）

- 升级资源：L1 无消耗；L2 木料 10 + 铁料 8 + 粮草 40；L3 木料 300 + 铁料 150 + 粮草 300（写于 `building-blueprints.json`，均为现有物品 id）。
- 容量：L1 粮草 500/驻军 50；L2 粮草基础 750 + 粮仓 500=1250、驻军 0 + 2 营房×100 + 营帐 100=300；L3 粮草基础 1000 + 2 粮仓×500=2000、驻军 4 营房×100 + 营帐 100=500。
- 维护：`logistics.campUpkeep = { foodPerLevel: 10, foodPerGarrison100: 5 }`，按日结算只扣营地粮草，逐仓幂等。
- 运费：`computeCampTransportFee(missingTotal) = ceil(transportFeeBase + missingTotal × transportFeePerUnit)`，默认 `transportFeeBase=20`、`transportFeePerUnit=2`；扣缴顺序 玩家背包铜钱 → 营地仓铜钱 → 营地粮草兜底（紧急调拨不因运费不足阻断升级）。
- 跨场景运输风险：`transportAmbushChance=0.06`、`transportAmbushLossRatio=0.25`（每堆至少保留 1 件）；单趟/自动路线遇袭按比例损耗已装车货物并发出 `camp.transportAmbushed` 事件与节流提示。
- 紧急调拨阈值：`emergencyMoraleThreshold=50`，军队 `supply.state ∈ {empty, collapse}` 或 `supply.starved === true` 或 `morale < 50` 触发；弹窗冷却 `emergencyPromptCooldownMs=60000`。
- 演出：`performanceMs=2400`（2.4 秒，面板显示升级中，S02 分组按 ≤220ms 间隔错开生成，不阻塞行动）。
- 自动循环路线配置：军团面板「营地」页对每个营地显示「单趟/自动运输/紧急调拨」按钮（单趟/自动要求存在其他持有缺口资源的玩家营地作为源）；`setupCampUpgradeAutoRoute` 自动选择第一个有缺口资源的其他玩家营地作为源，并把源→目标与缺口条目登记为持久路线；也可用命令 `camp.transport.route` 显式指定 `sourceCampId/targetCampId/entries`。
- 运输结算边界：轻 SLG 抽象为粮账即时结算（不生成实体押运队等待），成本/风险由运费与遇袭损耗表达；营地容量与源营地库存仍是硬约束，未改变既有实体运输车/ConvoySystem 押运通道。
- 以上配置统一落在 `example/sanguo_zhangjiao/game.project.json` 的 `logistics.campUpgrade`（`S02ArmyRescueFlow` 构造时读取并合并，缺省用代码默认值）；蓝图数值落在 `config/building-blueprints.json`。

---

## 8. 实现清单（全部完成）

- [x] 建筑蓝图资产类型（编辑器 + 数据 schema + 资源校验/读写）。
- [x] 现有营地相关模板迁移为建筑蓝图（`tpl_*` 营地模板移除，`building-blueprints.json` 覆盖营地 L1/L2/L3、城池、要塞、关隘、桥、箭塔建筑）。
- [x] 营地实例等级化：L1/L2/L3 蓝图内容、落位、升级增量替换、检查点与读档对账。
- [x] 升级 UI 入口与 2~4 秒演出（营建面板升级行 + 军团面板「营地」页 + 演出计时与分批生成）。
- [x] S02 扎营 L1 → 营地交接 L2（蓝图单一来源）；S10 维持固定工位并结算 L2。
- [x] 跨场景升级与战略命令接线（跨场景营地管理、运输三档、紧急弹窗、军令运输接入、命令路由）。
- [x] 经济数值与维护：营地维护只扣驻军粮草、模块 9 既有消耗全部接入、跨场景运输运费/遇袭风险。
- [x] 蓝图 effects 消费：解锁工位/后勤/骑兵训练/选址外形；fenceDefaults/staff/requires 运行时消费。
- [x] 单元测试：`BuildingBlueprints.test.js`、`BlueprintRuntimeService.test.js`、`FoodLedgerCampBlueprint.test.js`。

---

## 9. 实现落点（2026-12-23）

- 建筑蓝图内核：`src/core/blueprint/BuildingBlueprints.js`（类型、等级、需要资源、容量、只读注册表与类型+等级查询）。
- 建筑蓝图数据：`example/sanguo_zhangjiao/config/building-blueprints.json`（营地 L1/L2/L3、城池、要塞、关隘、桥、箭塔建筑），
  经 `game.project.json` 的 `buildingBlueprints.$ref` 注入运行时。
- 编辑器：`EditorDataManager` 增加建筑蓝图读写/增删改；`scene-workflow.html` 左侧新增「建筑蓝图」分组
  （可编辑属性：名称/蓝图类型/等级/需要资源，并可编辑布局内容写回蓝图文件）；旧军事类场景模板已迁出场景模板。
- 营地等级：`CampFoundationFlow` 增加蓝图查询、升级快照、一键升级（本地仓库扣费）、一键调度运输、
  紧急远程调拨（扣运费）、剧情自动升级（S02 营地交接 L1→L2）、固定工位结算（S10 四件套完成等价 L2）、
  自动循环运输路线、手动单趟运输；启动面板 `CampBuildPanel` 增加营地等级/升级行。
- 剧情与模板：`TPL-S02-camp.json` 的 L2 建筑/人员/营帐改由 `s02CampL2`/`s02BarracksTentBuilt` 门控，
  L3 增补粮仓与营房；`commands.json` 增 `story.s02.camp.level2` / `story.s02.camp.level3` 事务。
- 经济：`FoodLedgerSystem` 支持蓝图 `baseCapacity`、读档补齐容量字段、`settleCampUpkeep` 日维护（只扣驻军粮草），
  并在 `settleDay` 内逐仓幂等执行；模块 9 既有消耗（耐久/箭矢/工钱/腐损等）保持接入。
- 跨场景：升级以 campId 为键操作粮账（任意场景可调用），命令路由 `camp.upgrade` / `camp.upgrade.dispatch` /
  `camp.upgrade.emergency` / `camp.transport.route` / `camp.transport.manual` 已接入 `SanguoDomainCommandFacade`。
- §2.2 运行时按蓝图实例化：新增 `src/core/blueprint/BlueprintRuntimeService.js`（蓝图内容投影为运行时 placement、
  实例状态持久化到 `storyState.blueprintInstances`、升级差分保留未变 live 实体/移除消失项/新增项落位、
  锚点被占螺旋搜索最近空闲点并持久化偏移、场景无关稳定 ID 与 `skipObjectKeys` 对比叠加、跨场景 defer）；`ScenePlacementRuntime`
  增加 `upsertProjectionPlacements` / `removeProjectionPlacements`；`SanguoWorldRuntimeCoordinator.mergeSceneTemplatePlacements`
  合并活动蓝图实例并按 `getDeclaredPlacementIds()` 跳过模板同名对象（模板坐标仅加块偏移，选址组级偏移统一平移）；
  命令路由 `blueprint.instantiate` / `blueprint.upgrade` / `blueprint.remove`。
- S02 蓝图单一来源：`blueprint.camp.l1/l2/l3` 补齐稳定 `placementId` 映射与 L2/L3 建筑（弓箭坊/第二营房/箭塔/粮仓/训练场/土垒等），
  `TPL-S02-camp.json` 精简为剧情专属物（储物箱/采矿点/民夫/监狱与官署 NPC），`CampFoundationFlow` 在 `blueprintContentMode='blueprint'`
  下按蓝图实例化/差分升级并保留模板等级事实门（`story.s02.camp.level2/level3`）；旧营帐施工入口在蓝图模式关闭；
  `getCampCenter` 读档优先恢复选址营心；容量统计按 placementId 去重（修复粮仓/营房双计）。
- 经济与运输：`FoodLedgerSystem` 增加 `settleCampUpkeep` 日维护与 `baseCapacity/garrisonCapacity/listCamps`；
  `CampFoundationFlow` 增加单趟运输补齐升级（`requestCampManualTransportForUpgrade`）、运输遇袭风险（`_resolveTransportAmbush`/`camp.transportAmbushed`）、
  运输幂等键 boot nonce；`LegionPanel` 营地页增加「单趟」档位；`S02ArmyRescueFlow` 从 `logistics.campUpgrade` 读取配置并处理
  `manual` 动作；`game.project.json` 增补 `logistics.campUpgrade` 数值；命令路由增补 `camp.upgrade.autoRoute` /
  `camp.transport.manualUpgrade`。
- 编辑器增强：蓝图属性弹窗保存前用当前工程 `library.items` 校验需要资源 id 存在性；蓝图复制/等级链切换/属性条/深链保持可用。
