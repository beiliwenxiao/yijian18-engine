# M1 · 资源数据契约、矿藏权威账本与旧假矿退役

> 所属总纲：[spec.md](spec.md) · 本模块只定数据与账本契约，不依赖远勘 UI 或城池日结即可独立实现与测试。
> 覆盖里程碑：**M1（资源数据契约、账本与假矿退役）**。

---

## 0. M1 落地实施记录（2026-12-30，本轮未运行任何测试）

### 0.1 已交付文件与落点
- **`src/systems/VeinLedgerService.js`（新建纯逻辑服务）**：实现 §4 全部只读查询（`getRemaining` / `getInitialRemaining` / `isDepleted` / `isProspected` / `getDepositsInCircle`）、`revealDeposits`、`revealAndRefresh`（揭示后调用 `placements.spawn({ placementIds })` 精确重评 `spawnWhen` 并 `alignEntityNode`，不发剧情事件）、`consumeVein`（支持显式 `operationId` 与 `{ autoOperationKeyPrefix }` 同事务自增 `storyState.veinAutoSeq` 并返回 `nextSeq`）、`refundVein`、`alignEntityNode`、`getResourceSiteState`（只读，保留 M4 `appliedStoryTags` / `appliedOps` 字段不覆盖）、`alignLoadedProspectedEntities`、`executeCommand`（`resource.revealVeins` / `resource.grantVeinReport`，永不抛裸异常）、静态与实例 `validateProject` / `validateResourceDeposits` 全量契约校验、`retireLegacyS02MineProp` 幂等墓碑清理。
  - **幂等持久化定稿选型**：按 §3.2 允许的备选方案将幂等键写入 **`storyState.veinOperations`（有界保留最近 2000 条）**，与 `veins` 余量、`veinAutoSeq` 在**同一次 `commitStoryState` 原子事务**内提交、随黑板原生序列化进存档；比借用 `foodLedger.appliedOperations`（序列化时截断 `slice(-500)`、与运输操作抢额度）更严格一致，且不依赖粮账序列化时机。只写路径采用不可变浅拷贝（`writeFactByPathImmutable` 只克隆路径节点并拦截 `__proto__`/`constructor`/`prototype`），绝不动 `storyState` 其它子树引用（因此 §8 `getResourceMapMarkers` 可用引用比较做 O(1) 脏检查缓存）。
  - `getDepositsInCircle(sceneId, x, y, radius, opts)` 的 `x/y` 统一为**世界坐标**（与 M2 §4.1「入口转 `(worldX, worldY)` 后从场景分桶过滤」一致），按 `sceneId` 预分桶遍历，`sceneId` 为空时跨全部场景分桶；`worldX/worldY` 通过 `getWorldPosition(deposit)` 读取（内部缓存 `{x,y}` 冻结对象，`getSceneOffset` 按场景缓存偏移，`refreshWorldOffsets()` 在 `worldIndex` 就绪时清缓存重建）。
- **`ScenePlacementRuntime.js` 极薄挂钩**：构造新增可选 `onResourceNodeAttached`（未注入零行为变化），在 `_handleSpawn`（`applyPendingPlacementState` 未被墓碑拦截后、场景 `onSpawn` 之后）与 `applyPendingToExisting` 调用——统一覆盖「新 spawn（含 `placements.spawn({ placementIds })`、流式 chunk spawn）+ 读档恢复 + `applyPendingToExisting`」全部实体入口。
  - **实查结论（重要）**：§6.3 问到的既有刷新入口是 `placements.spawn({ placementIds })`。`DataDrivenPrologueScene._schedulePlacementReassessment` 里调的是无参 `placements.spawn()`，而 `PlacementSpawner.placementMatches` 在 `hasCriterion === false` 时返回 `false`（无选择条件不匹配任何 placement），因此本项目**精确刷新指定矿点必须传 `{ placementIds }`（或 `{ group: 'prospect-veins' }`）**；`spawn` 内部 `alreadySpawned` → `shouldSpawn`（墓碑优先于 `spawnWhen`）→ `mergeOverrides(overrides.remaining)` 顺序安全且幂等。S01 枯木的 `axeFound` 显形实际是 `state.transaction` 事务 `afterCommitted` 加恢复窗 `spawn({ group })` 驱动。
- **`library.json`**：新增 `node.iron_vein_rich`（180/ yield 6 / 2.4s）与 `node.iron_vein_poor`（45 / yield 4 / 2.2s），补齐 schema 必填的 `guardUnitIds: []`、`riskEvents: []`、`damageRatio: 0`，`refreshMode: 'none'`、`refreshDays: 0`、`requiredToolType: 'pickaxe'`、`imageId: 's05.resource.ironOre'`；`node.s05_iron_ore` 未改任何字段。
- **`config/resource-deposits.json` + `game.project.json`**：顶层新增 `"resourceDeposits": { "$ref": "config/resource-deposits.json" }`（`GameLoader._resolveNode` 原生支持 `config/...` 相对 `$ref`）。`prospecting` 含 `initialRadius 1000 / surveyRadius 900 / surveySeconds 10 / surveyFoodCost 5 / interruptRadiusFactor 1.5 / leashHintRadius 2200 / maxPorterDistance 3600 / porterMineSeconds 8 / porterUnreachableGiveUpSeconds 45`。目录共 15 条：10 条野外 `direct` 铁矿（S02×2、S03×2（贫+富）、S04×1、S05×2（贫+富，避开 S05 剧情矿 `S05-iron-ore`）、S07×1、S10×1（富）、S12×1（富））与 5 条 `mode:'city'` 矿场情报点。
  - **场景 placement 落点**：10 条 `direct` placement 插入各场景 `assets/scenes/Sxx.json` 既有 `layer_placement.objects` 末尾（保留 canonical 局部坐标 `x,y` 与目录 `deposit.x/y` 严格相等，`group: 'prospect-veins'`、无 `count`、非 story `spawnMode`、精确 `spawnWhen`）。全部点经脚本预检距既有建筑/单位/出生点净空 ≥131px，静态校验 `validateResourceDeposits` 在真实 `library` / `hinterlandSites` / `placementsByScene` 上 **0 错误 0 警告**。M5 可在此数据层继续扩充地质矿带。
  - **与 M4 `hinterlandSites` 衔接（§0.3 预留项已回填）**：5 个 `mine` 矿场 `hinterlandSites.depositId` 分别回填为对应 `mode:'city'` 目录项 `id`（`intel-S03-yingchuan-mine` 等，`siteId` 与 `hinterlandSites.id` 严格互指，`placementId: null, nodeRef: null` 不生成手采矿节点）；农田与林场保持 `depositId: null` 天然可见。同时补齐这 5 个产业 `localX/localY`（与目录 `x/y` 一致，全部位于场景 1280×720 局部范围内），并把 S05 矿场原先超出局部场景范围的 `localX: 3050, localY: 1420` 修正为 `1050, 210`。
- **S02 假矿与虚空矿线退役**：
  - `TPL-S02-camp.json` 保留 `S02-camp-mine-point` canonical 条目，`spawnWhen` 改为 `{ blackboardKey: 'storyState', path: 'retiredProps.s02CampMinePoint', equals: true }`（无任何代码置 true）。
  - 幂等旧档清理经 `retireLegacyS02MineProp` 挂在 `CampLifecycleBlueprintFlow.update`（`reconcileCampBuild()` 旁），委托在 `CampFoundationFlow._retireLegacyMineProp`（带 `_legacyMineRetiredDone` + `removed:true` O(1) 短路；已有 `removed:true` 墓碑且无 live 实体时零副作用；canonical 缺失返回 `ok:true, skipped` 不抛 `placementNotFound`）。
  - `S02ArmyRescueFlow.logistics.minePoint` 保持 `null`（`game.project.json` 无 `minePoint` 覆盖）；`CampProductionStashFlow._updateCampLogistics(deltaTime)` 旧虚空脚夫循环整体退役删除，改为薄委托 `host._updateCampVeinPorters?.(deltaTime)`（供 M3 真矿外勤挂载），`_porter` / `_porterPhase` / `_porterSequence` 字段保留仅作旧档兼容。工位 `unlocksLogistics` 蓝图效果不变。

### 0.2 命令与测试
- `SanguoDomainCommandFacade` `scenario.command` 路由登记 `resource.revealVeins` / `resource.grantVeinReport`（传 `operationId`），`SceneGameplaySystemAssembler` 场景命令总线登记 `resource.revealVeins`；`DataDrivenPrologueScene._getVeinLedgerService()` 懒装配单例并写 `context.services.veinLedger` / `scene.veinLedgerService` / `gameLoader.veinLedgerService`，`restoreSaveState` 后调 `refreshWorldOffsets()`。
- 新增单测 `src/systems/VeinLedgerService.test.js`（覆盖 §7.2 全部 7 类 + `overrides.remaining` + `veinAutoSeq` 自增 + 原型键防护 + 真 `ScenePlacementRuntime` 集成揭示显形/采空不复活/假矿幂等清理 + 世界坐标分桶换算）。本轮**未运行测试**，仅通过 `node --check` 与 JSON 解析及目录静态校验。
- §8 验收第 4 条核对：本批 **未修改** `GatheringSystem.js`、`CityAdministrationService.js`（M4 已提交的 `CityAdministrationService` 改动不在 M1 范围）。

---

## 1. 设计目标与边界

1. 建立统一的「静态矿点目录 + 黑板权威储量账本 + 黑板勘探揭示事实」三层数据模型，使**玩家在场手采、民夫离屏外勤、读档恢复、跨场景流式加载**读到的是同一份矿藏余量。
2. 新增通用可采集矿节点（真铁矿贴图、`ResourceNodeComponent`），与 S05 剧情矿 `node.s05_iron_ore` 完全隔离。
3. 退役 S02 营地塌方摆设矿与固定 45 秒虚空脚夫加铁，并安全处理已存在该假矿的旧存档（绝不报 `placementNotFound`、绝不让旧矿复活）。
4. 本里程碑**不接新 UI 主流程**（勘探按钮 M2 才做），但必须交付可供 M2/M3 直接调用的 `VeinLedgerService` 纯逻辑接口与幂等事务。

---

## 2. 静态定义层

### 2.1 通用矿节点定义（`library.resourceNodes`）

**不改**现有 `node.s05_iron_ore`（S05 矿场剧情与 S12 场景直接引用）的任何字段、`id` 或刷新参数。在 `project/library.json` `resourceNodes` 中新增以下独立条目（图片资产复用已存在的 `s05.resource.ironOre` / 石材贴图）：

| 字段 | `node.iron_vein_rich`（富铁矿脉） | `node.iron_vein_poor`（贫铁矿脉） |
|---|---|---|
| `schemaVersion` | `1` | `1` |
| `name` | `富铁矿脉` | `贫铁矿脉` |
| `resourceType` | `iron` | `iron` |
| `itemId` | `resource.iron` | `resource.iron` |
| `remaining` / `maxRemaining` | `180`（建议区间 120~240） | `45`（建议区间 30~60） |
| `yieldPerGather` | `6` | `4` |
| `gatherDuration` | `2.4` | `2.2` |
| `interactionRadius` | `76` | `76` |
| `requiredToolType` | `pickaxe` | `pickaxe` |
| `refreshMode` | `none` | `none` |
| `refreshDays` | `0` | `0` |
| `imageId` | `s05.resource.ironOre` | `s05.resource.ironOre` |
| `sprite` | `{ "width": 72, "height": 64, "isStatic": true }` | `{ "width": 56, "height": 56, "isStatic": true }` |

> 首期只落地以上两个铁矿节点。石料/铜矿不放进首期契约，避免在未补齐物品与配方前产生悬空 `itemId`。

> 首期**只用铁作为战略矿示例**（`resource.iron` 与 `library.items` 已有，工位配方 `iron_ingot` 等全链路现成）。铜矿若后续要加，先补 `resource.copper` 物品与配方再立项，不在本规格里悬空引用。

### 2.2 场景矿点 placement 写法（强约束）

勘探矿以普通场景 placement 声明在各场景 JSON `layers[].objects[]`（或流式区块 placement 集）中，示例：

```json
{
  "id": "dep-S03-iron-01",
  "type": "ref",
  "kind": "resourceNode",
  "ref": "node.iron_vein_poor",
  "group": "prospect-veins",
  "x": 1420,
  "y": 980,
  "tags": ["resource", "iron", "prospectVein"],
  "spawnWhen": {
    "blackboardKey": "storyState",
    "path": "prospected.S03.iron01",
    "equals": true
  }
}
```

**校验规则（写入 `CandidateRuleValidator` 或 `VeinLedgerService.validateProject` 静态校验，防策划填错）：**
1. **禁止 `spawnMode: "story"`**：`ScenePlacementRuntime.shouldSpawn` 对 story 模式忽略 `spawnWhen`，会导致矿未勘探就全部刷出。必须缺省或为非 story 模式。
2. **`mode: 'direct'` 勘探矿的 `spawnWhen` 必须严格等于** `{ blackboardKey: "storyState", path: "prospected." + entry.factPath, equals: true }`：placement 的 `spawnWhen.path` 必须与 `resourceDeposits` 对应条目的 `factPath` 完全一致，防止目录说未探明、场景却常显。`mode: 'city'` 条目无 `placementId`，不参与本 placement 校验。
3. **路径段安全**：`factPath` 按 `.` 拆段后每段必须非空且**不能含 `.` 以外的分隔歧义**（placement `id` 本身若含 `.` 也不直接放进 `path` 拼接，统一使用 `factPath` 字段显式声明路径，如 `S03.iron01`）。`id` 推荐统一用连字符命名（`dep-S03-iron-01`）。
4. **一个 placement 对应至多一个目录项**：`resourceDeposits` 中 `placementId` 与 `sceneId + placementId` 均唯一；`placementId` 不带 `count` 派生（勘探矿**禁用 `count > 1` 模板派生 id**，保证 `storyState.veins[placementId]` 与墓碑键永远一一对应，避开 memory 中派生 id tombstone 反查坑）。
5. **位置不得与营地建筑/营火重叠**：静态校验时对已知 `worldLocations` 营地锚点/蓝图中心偏移半径（建议 ≥260px，在栅栏圈外）做重叠警告（`warnings`，不阻断特殊矿区剧情摆放，但提示策划）。

### 2.3 地质资源点静态目录 `resourceDeposits`

存放位置：`example/sanguo_zhangjiao/config/resource-deposits.json`，在 `game.project.json` 中以引用方式注入（沿用 `buildingBlueprints.$ref` 或 `resourceDeposits.$ref` 现有 loader 引用机制，键名 `resourceDeposits`）。

**作用**：给初勘、远勘、大地图标记提供**不需要实例化实体就能查询**的轻量空间目录（纯静态配置，启动时读一次并建场景索引 Map）。

```json
{
  "schemaVersion": 1,
  "prospecting": {
    "initialRadius": 1000,
    "surveyRadius": 900,
    "surveySeconds": 10,
    "surveyFoodCost": 5,
    "interruptRadiusFactor": 1.5,
    "leashHintRadius": 2200
  },
  "deposits": [
    {
      "id": "vein-S03-iron01",
      "sceneId": "S03",
      "placementId": "dep-S03-iron-01",
      "nodeRef": "node.iron_vein_poor",
      "kind": "mine",
      "resourceType": "iron",
      "resourceKey": "iron",
      "itemId": "resource.iron",
      "tier": "poor",
      "x": 1420,
      "y": 980,
      "factPath": "S03.iron01",
      "mode": "direct",
      "siteId": null,
      "guardUnitIds": [],
      "hintSector": "NW",
      "hintText": "西北方向的山麓岩层里，似有铁脉延伸。"
    },
    {
      "id": "vein-S05-rich-01",
      "sceneId": "S05",
      "placementId": null,
      "nodeRef": null,
      "kind": "mine",
      "resourceType": "iron",
      "resourceKey": "iron",
      "itemId": "resource.iron",
      "tier": "rich",
      "x": 3050,
      "y": 1420,
      "factPath": "S05.ironRich01",
      "mode": "city",
      "siteId": "site-S05-wancheng-mine",
      "guardUnitIds": ["S05-vein-bandit-1", "S05-vein-bandit-2"],
      "hintSector": "SE",
      "hintText": "东南群山铁矿气息极重，恐有匪徒盘踞。"
    }
  ]
}
```

**字段契约**：
- `resourceType`：沿用 `ResourceNodeComponent.resourceType`（如 `iron` / `wood` / `herb` / `food`）。
- `resourceKey`：营地账本短键（`iron` / `wood` / `food` 等），必须与 `FoodLedgerSystem` / `BuildingBlueprints` 的账本键规范化结果一致。
- `itemId`：对应资源在 `library.items` 中真实存在的物品 id（如 `resource.iron`）。`mode: 'direct'` 时必须与 `nodeRef` 对应 `library.resourceNodes[].itemId` 严格相等；`mode: 'city'` 时 `nodeRef` 为 `null`，`itemId` 只需在 `library.items` 中存在（校验器强校验）。
- `tier`：`'rich' | 'poor' | 'common'`，用于初勘线索文案与 UI 图标区分，不参与随机。
- `mode`：`'direct' | 'city'`，两种供给通道**从数据结构上物理隔离**：
  - `'direct'`（野外直采矿）：**必须**有非空 `placementId` 与 `nodeRef`（对应场景内 `kind: "resourceNode"` 矿节点），`siteId` 必须为 `null`。供玩家手采与民夫外勤扣 `veins` 储量，城池日结**不包含**它们。
  - `'city'`（辖区产业情报点）：**必须**满足 `placementId === null`、`nodeRef === null`、`siteId` 非空（指向 `cityAdmin.hinterlandSites[].id`）。它代表一座“矿场/农庄/林场据点”的位置与情报；远勘/初勘揭示它后在大地图点亮该产业图标并开放情报查看，**不在地面刷出可按 E 白挖的重复矿节点**。它的产出只走 M4 城池日结，玩家想要铁只能「控制该产业让城池产矿后调拨」或「交易/领用」。普通守卫/矿场建筑若需在场景中出现，用独立的建筑/敌人 placement 表达，不挂 `resourceNode`。
- 普通常见地表资源（枯木/野果/草药）如果要纳入初勘，可在 `deposits` 中以 `kind: 'flora'`、`tier: 'common'`、`nodeRef` 指向现有 `node.dry_wood` / `node.wild_herb` 登记（配独立 placementId 与 `factPath`），**不改 S01 生存教学原有的枯木组**。

---

## 3. 黑板运行时状态契约（全部自动进存档）

以下键均放在 `gameLoader.blackboard` 顶层键 `storyState` 内（读写沿用 `gameLoader.blackboard.get('storyState')` / `.set('storyState', next)` 不可变或事务更新方式，不另开新顶层黑板键，保证现有 `campaignContent` authority 捕获/恢复零改动）：

### 3.1 `storyState.prospected` —— 勘探揭示事实

- 仅对 `mode: 'direct'` 且带 `placementId` 的矿点驱动场景实体 `spawnWhen` 显形；`mode: 'city'` 的产业情报点同样写 `prospected` 事实，但只供地图图标与情报解锁查询，不生成 `resourceNode` 实体。

```json
{
  "prospected": {
    "S03": { "iron01": true }
  }
}
```
- 与 placement `spawnWhen.path = "prospected.S03.iron01"` 直接对应。
- 值为 `true` 即永久揭示（矿点采空下架由墓碑负责，揭示事实不删除，供地图显示“此处曾有/现有矿点”）。

### 3.2 `storyState.veins` —— 矿藏余量权威账本

```json
{
  "veins": {
    "dep-S03-iron-01": {
      "depositId": "vein-S03-iron01",
      "remaining": 37,
      "initialRemaining": 45,
      "depleted": false,
      "mode": "direct",
      "siteId": null,
      "lastOperationId": "vein:consume:dep-S03-iron-01:42",
      "updatedDay": 4
    }
  }
}
```
- **懒初始化**：条目不存在时，以对应 `resourceDeposits` 项的 `nodeRef` 在 `library.resourceNodes` 中的 `remaining`（若 placement 有 `overrides.remaining` 则以 `overrides.remaining` 为准，记为 `initialRemaining`）为初始值。首次读取或首次扣减时才写入黑板，避免开局为全图上万个点预写空对象。
- `remaining` 单调不增（本方案战略矿 `refreshMode: "none"`，不做回血式刷新）；`remaining <= 0` 时 `depleted: true`。
- 同键**幂等**：以确定性 `operationId` 写入 `appliedOperations` 幂等集合（复用引擎既有幂等键集合或独立有界 `Set`——注意：**幂等集合若独立存放必须随存档序列化**，否则读档重放会双扣！推荐复用 `FoodLedgerSystem` 已有的 `appliedOperations` 持久化机制或将其持久化到 `storyState.veinOperations` 有界队列/集合，上限保留最近 2000 条防止无限膨胀）。**实现时优先复用 `FoodLedgerSystem.appliedOperations`（它已随粮账序列化），接口为 `foodLedgerSystem` 暴露的幂等登记/检查方法；若该类只私有维护 Set，则给 `FoodLedgerSystem` 增加一个通用的 `hasAppliedOperation(key)` / 在 `takeFromCamp` 同类内部方法中登记，严禁另造不持久化的内存 Set 做跨会话幂等。**

### 3.3 `storyState.surveyAreas` —— 区域远勘完成记录（防重复扣费）

```json
{
  "surveyAreas": {
    "survey-S03-3-2": {
      "regionId": "S03",
      "gridX": 3,
      "gridY": 2,
      "completedDay": 5,
      "totalDepositsInArea": 3,
      "revealedCountAtCompletion": 3
    }
  }
}
```
- 区域网格键：以目标点 `(x, y)` 向下取整划分固定网格（建议格宽 = `surveyRadius`，即 900px；key = `${sceneId}:${floor(x/surveyRadius)}:${floor(y/surveyRadius)}`，作为普通对象键读取不经过 `spawnWhen` 分段，含 `:` 完全安全）。
- 判定“该区域已探明”：区域内（以目标圆心 `surveyRadius` 半径实际圈住的全部 `deposits`）所有条目在 `storyState.prospected` 中均已为 `true`。不只看历史 `surveyAreas` 标记，而是每次实算覆盖——**全图矿点通常每区域只有 0~6 条，遍历 `deposits` 按场景分桶的数组 O(k) 即可**，避免“格子记录了完成，但策划后续加了一个新矿点导致永远探不到”的问题。`surveyAreas` 仅用于 UI 显示“已于第 N 日探明”。

### 3.4 `storyState.resourceSites` —— 辖区产业运行状态（M1 先定义键与默认值，M4 消费）

```json
{
  "resourceSites": {
    "site-S05-wancheng-mine": {
      "ownerFactionId": "han_government",
      "damageRatio": 0,
      "hostCityId": "city.s05_wancheng"
    }
  }
}
```
- `resourceSites` 只存 `hinterlandSites` 中的城池产业状态（`mode: 'city'`），其供给模式静态固定为 `city`，不在 `resourceSites` 中冗余存 `mode`。
- M1 只落默认读取函数 `getResourceSiteState(siteId)`（未写入 `storyState.resourceSites` 时返回按静态 `hinterlandSites` 推导的缺省值），不在 M1 改城池产出公式。

---

## 4. 权威账本服务 `VeinLedgerService`（纯逻辑，M1 交付）

**落点定稿**：`src/systems/VeinLedgerService.js`（与 `FoodLedgerSystem` 同级）。纯 JS 领域服务，无 DOM / Canvas 依赖，所有外部状态经构造参数注入函数读写，便于脱离场景直接单测。

### 4.1 构造与只读查询

```js
new VeinLedgerService({
  getStoryState: () => gameLoader.blackboard.get('storyState'),
  commitStoryState: (nextStoryState) => gameLoader.blackboard.set('storyState', nextStoryState),
  getDepositByPlacementId: (placementId) => depositByPlacementId.get(placementId) || null,
  getDepositById: (depositId) => depositById.get(depositId) || null,
  getNodeBase: (nodeRef) => resourceNodeRegistry.get(nodeRef), // library.resourceNodes 定义
  foodLedger: foodLedgerSystem, // 仅借用其持久化幂等键能力，不做营仓出入库
  getCurrentDay: () => Number(timeSystem?.getCurrentDay?.() || storyState?.day || 1)
});
```

**只读方法（热路径零深拷贝，返回只读视图或值，不返回内部可变引用）：**
- `getRemaining(placementId) -> number`：优先读 `storyState.veins[placementId].remaining`；未初始化则返回静态初始 `remaining`（不写黑板）。
- `isDepleted(placementId) -> boolean`：`getRemaining(placementId) <= 0`。
- `getInitialRemaining(placementId) -> number`：静态初始储量（含 placement `overrides.remaining`）。
- `isProspected(depositId) -> boolean`：按目录项 `factPath` 分段读 `storyState.prospected`（支持 `direct` 与 `city` 两类目录条目）。
- `getDepositsInCircle(sceneId, x, y, radius, { onlyUnprospected = false } = {}) -> Array`：从该 `sceneId` 的预分桶数组过滤，只返回 `deposit` 引用列表（每次查询分配一次小数组，调用频率极低，仅限面板/勘探完成时）。

### 4.2 揭示写入（M2 调用，M1 实现并单测）

`revealDeposits(depositIds, { operationId }) -> { ok, revealedIds, newlyRevealedIds, changed }`
1. 全量校验 `operationId` 非空且未消费（若已消费直接返回 `{ ok:true, idempotent:true }`，`revealedIds` 按当时相同参数语义返回已揭示集合）。
2. 深拷贝 `storyState`（黑板提交要求不可变新对象；勘探一次只写少量嵌套键）→ 对每个 `depositId` 按 `factPath` 各段创建/置 `true` → 同步初始化对应 `storyState.veins[placementId]` 条目（若不存在）→ 登记 `operationId` 到持久幂等集合 → 一次 `commitStoryState(next)` 原子提交。
3. 返回 `newlyRevealedIds`（本次之前 `prospected` 不为 true 的条目），供远勘事件 payload 只报告“新发现”的矿。

### 4.3 储量扣减（M3 手采与民夫外勤共用唯一入口，仅服务 `mode: 'direct'`）

`consumeVein(placementId, requestedAmount, { operationId }) -> { ok, code?, accepted, remaining, depleted, idempotent? }`

- **物理隔离保证“一点一账”**：`consumeVein` 只接受 `mode === 'direct'` 且有 `placementId` 的野外矿点；`mode === 'city'` 的辖区产业不进入本函数、也不存在对应的手采矿实体。这样从数据结构上彻底杜绝“同一座矿既被玩家/民夫采走余量、又向城池仓库日结发放一份”的双份产出。
- **纯账本扣减**：本函数只扣 `storyState.veins` 余量，不直接操作背包或营仓（背包/营仓由各自调用方在同一事务边界内处理）；返回真实扣到的 `accepted`（余量不足时取 `min(requestedAmount, remaining)`）。
- 执行顺序：
  1. 目录存在且 `mode === 'direct'` 且 `placementId` 非空，否则返回 `{ ok:false, code:'veinNotDirectMine', accepted:0 }`（不改数据、不记幂等键）。
  2. `operationId` 非空且命中持久幂等集合 → 返回 `{ ok:true, idempotent:true, accepted:0, remaining:当前剩余, depleted }`。**调用方看到 `idempotent === true` 严禁再次发货**。
  3. 计算 `amount = Math.min(Math.max(0, Math.floor(Number(requestedAmount) || 0)), getRemaining(placementId))`。若 `amount <= 0` → 返回 `{ ok:false, code:'veinDepleted', accepted:0, remaining:0, depleted:true }`（不写黑板、不记幂等键）。
  4. 计算 `nextRemaining = remaining - amount`，构造新 `storyState` 写入 `veins[placementId]`（含 `remaining`、`initialRemaining`、`depleted: nextRemaining <= 0`、`mode: 'direct'`、`siteId: null`、`lastOperationId`、`updatedDay`）并登记幂等键，一次 `commitStoryState` 原子提交。
  5. 若本次扣减导致 `depleted === true`，调用注入回调 `onVeinDepleted?.(placementId)`：当前场景存在该 placement 时执行 `tombstonePlacement(placementId, { reason: 'resourceNodeDepleted' })` 立即下架并写永久墓碑；不在当前加载场景时不报错，`storyState.veins.depleted` 已是权威依据，下次该 placement 进入 `shouldSpawn` / 实体挂载对账时由 §4.4 对齐函数直接拦截或墓碑化。

### 4.4 与场景实体 `ResourceNodeComponent` 的对齐（只减不增、绝不复活）

由于流式加载/存档恢复时 placement 生成出的实体自带库默认 `remaining` 或旧 `pendingResourceNodeStates`，必须在实体生成后执行一次**账本对齐**：
- 挂钩点：`ScenePlacementRuntime.applyPendingToExisting(values)` 末尾（或 placement spawn 完成回调，选一个统一覆盖“新 spawn + 读档恢复”的点）调用注入的可选钩子 `onResourceNodeAttached?.(entity, placementId)`。
- 对齐函数（放 `VeinLedgerService.alignEntityNode(entity, placementId)`）：
  - 非目录内 `direct` 矿点 → 直接 return（S01 枯木等旧节点**完全不受影响**）。
  - 目录内 `direct` 矿点：取 `ledgerRemaining = getRemaining(placementId)`、`node = entity.getComponent('resourceNode')`。
  - 若 `ledgerRemaining <= 0`：设 `node.remaining = 0; node.depleted = true`，并调 `tombstonePlacement(placementId, { reason: 'resourceNodeDepleted' })` 立即下架（此时 `_findPlacement` 能查到当前场景 placement，必成功）。
  - 否则：若 `node.remaining > ledgerRemaining`（旧实体状态比账本高，例如账本已被离屏民夫扣过）→ 令 `node.remaining = ledgerRemaining`、`node.depleted = false`；若 `node.remaining < ledgerRemaining`（例如 live 实体刚被手采、账本尚未提交的瞬间）→ **不擅自加回去**，以较小者为准并回写账本差额（防御性兜底，正常流程手采 policy 同事务提交不会发生）。
  - 该钩子仅在实体生成/恢复时执行一次，**不在每帧 update 跑**，零热路径开销。

---

## 5. 任务系统与触发器对账事实的最小支撑

- 本模块提供两个可复用命令/触发器动作（注册进项目命令或 `state.transaction` 可达路径，供任务奖励、剧情赠送勘探情报、调试使用）：
  - `resource.revealVeins`（params: `{ depositIds: string[], operationId?: string }`）：直接揭示指定矿点（用于剧情直接告知矿脉位置的任务奖励，或策划特定支线）。`operationId` 未传时由命令调用方提供确定性 id（触发器调用须配稳定 id，如同 `state.transaction` 要求）。
  - `resource.grantVeinReport`（params: `{ sceneId, centerX, centerY, radius }`）：揭示范围内 `direct` 矿点，返回揭示数量。
- 所有命令失败返回 `{ ok:false, code }`，不抛裸异常打断触发器序列；UI 提示统一中文。

---

## 6. S02 旧假矿与虚空脚夫线退役方案（含旧档安全处理）

### 6.1 为什么不能直接删 `TPL-S02-camp.json` 里的 `S02-camp-mine-point` 条目

实查 `ScenePlacementRuntime.tombstonePlacement`（[L403-L408](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js#L403-L408)）：
- 先 `this._findPlacement(placementId)`，找不到 canonical placement 就返回 `{ ok:false, code:'placementNotFound' }`，**墓碑写不进去**。
- 如果旧存档里已经刷出了 `S02-camp-mine-point` 实体或 `pendingPlacementStates` 记录，而策划把 JSON 条目物理删掉，旧实体/脏记录就失去了 canonical 签名对账依据。
- 另外，`TPL-S02-camp.json` 是 `S02-camp-buildings` 模板组的一部分，`CampFoundationFlow` 在 `blueprintContentMode === 'blueprint'` 下还走 `BlueprintRuntimeService` 投影叠加（见 [camp-blueprint/spec.md](../camp-blueprint/spec.md) §9 L333-342），删条目还可能引起模板投影对比差异。

### 6.2 推荐退役步骤（零残留、可验证）

1. **保留 canonical 条目但永久关闭 `spawnWhen`**：在 [TPL-S02-camp.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/scenes/TPL-S02-camp.json#L28-L40) 将 `S02-camp-mine-point` 的 `spawnWhen` 改为：
   ```json
   {
     "spawnWhen": { "blackboardKey": "storyState", "path": "retiredProps.s02CampMinePoint", "equals": true }
   }
   ```
   `storyState.retiredProps.s02CampMinePoint` 永远不被任何代码置为 `true`。canonical placement 依然存在于定义表（`_findPlacement` 找得到、签名稳定），但常规生成永远不再发生。
2. **旧档已生成实例清理（墓碑化）**：在 S02 场景对账/加载收敛处（与蓝图实例对账同一时机，`CampFoundationFlow` 对账或 `SanguoWorldRuntimeCoordinator` 场景状态对账钩子内）执行一次**幂等**清理：
   - 对 `S02-camp-mine-point`：若存在 live 实体（`findLivePlacementValue('S02-camp-mine-point')` 非空），或 `pendingPlacementStates` 中无 `removed:true` 记录且此前未清理过 → 调 `placements.tombstonePlacement('S02-camp-mine-point', { reason: 'retiredPlaceholderMine' })`。
   - 注意 `tombstonePlacement` 每次重复调用都会覆写 `pendingPlacementStates` 但内容相同（幂等），写个简单判断 `pendingPlacementStates.get(id)?.removed === true` 则跳过即可，O(1)。
3. **停掉虚空脚夫矿线**：
   - 删除/清空 [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L192-L198) 默认 `logistics.minePoint` 配置（置为 `null`，`S02ArmyRescueFlow` 合并配置时不再塞默认 minePoint；`game.project.json` 若覆写了 `logistics.minePoint` 也同步置 `null`）。
   - [CampProductionStashFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampProductionStashFlow.js#L583) 的脚夫矿线入口（`_updatePorter` 或对应方法，方法名以现场定义为准）在 `minePoint` 为空时立即早退；同时将默认行为改为：即使旧档内存里残留 `minePoint` 字段，也**不再执行无 `placementId` 绑定的虚空 `addCampStock`**（M3 会直接重写为绑定真实 `direct` 矿点的外勤逻辑，M1 先把旧虚空循环彻底关掉）。
   - `_porter` / `_porterPhase` 状态字段在 M1 保留（避免旧档序列化字段缺失引发解析异常），但不再推进虚空计时；M3 迁移到新的 `campVeinAssignments` 结构时再清理死状态。
4. **蓝图 `unlocksLogistics` 语义不变**：`blueprint.camp.l2` 的 `effects.unlocksLogistics: true` 仍保留，但在 M3 之前它只代表解锁既有营地↔营地运输能力，**不再自动产生铁**。UI 上在 M1 临时把相关提示中“自动采矿”字样去掉（若有硬编码提示），待 M3 改成“民夫外勤采矿（需先探明并绑定矿点）”。

### 6.3 旧档兼容验收口径

- 旧档在 S02 已扎营且升了 L2：读档进入后不再出现 `S02-camp-mine-point` 塌方摆设；若旧实体已生成，同帧对账墓碑化下架；矿藏账 `storyState.veins` 缺省为空 `{}` 不报错。
- 旧档读档前后再进出 S02、触发一次流式 chunk 卸载与重载：塌方假矿**不复活**。
- 未勘探的新 `dep-*` 矿点：在 `spawnWhen` 对应事实未置 `true` 时，即使在视口内也不生成实体、不可点选采集；触发揭示事务写 `storyState.prospected` 后，当前场景内的该节点按 `PlacementSpawner` / `ScenePlacementRuntime` 既有重检机制刷出（实施时核实运行时黑板变更后触发 placement 重扫的现成调用，如 `refreshSpawnConditions` 或下一次流式/同步 tick——**M1 必须实查确认 `spawnWhen` 在 `storyState` 运行中被 `blackboard.set` 修改后由哪个现有方法触发重评**：S01 `axeFound` 是在触发器里通过何种 action 触发 placement 重扫的，直接复用同一个刷新入口，不要只写黑板不调刷新导致矿“事实已亮但人站在旁边看不到”！）。

> **M1 接线强制要求（运行中揭示后必须立即显形）**：写黑板 `prospected` 只是改了持久事实，`spawnWhen` 重评需要触发 placement 刷新。实施 M1 时必须对照 S01 斧子任务使枯木（`s01Survival.axeFound`）显形的既有触发器/调用链，在 `VeinLedgerService` 外层包装一个 `revealAndRefresh(depositIds, { operationId, placementsRuntime })`：先调 `revealDeposits` 原子提交黑板，再调用 `placementsRuntime` 现有的 spawn 同步/条件重评方法立即补齐新生成节点，最后对新出现实体执行 `alignEntityNode`。禁止自己 `new PlacementSpawner` 或手写实例化实体。

---

## 7. M1 改动文件预估与测试要求

### 7.1 改动范围（实现时以最小必要文件为准）

| 文件 | 改动性质 | 要点 |
|---|---|---|
| `example/sanguo_zhangjiao/project/library.json` | 新增数据 | 新增 `node.iron_vein_rich`、`node.iron_vein_poor`（不动 `node.s05_iron_ore` 与其他旧节点） |
| `example/sanguo_zhangjiao/config/resource-deposits.json` | 新建配置 | `prospecting` 默认参数与 `deposits` 静态目录（M1 先放少量验证点） |
| `example/sanguo_zhangjiao/game.project.json` | 配置引用 | 注入 `resourceDeposits` 引用（沿用现有 `$ref` 模式） |
| `src/systems/VeinLedgerService.js` | 新建纯逻辑服务 | §4 全部查询/揭示/扣减/对齐函数与目录静态校验函数；**不碰 DOM/场景全局单例** |
| `src/core/scene/ScenePlacementRuntime.js` | 极薄挂钩（可选参数） | 在 `applyPendingToExisting` 后调用注入的 `onResourceNodeAttached`（未注入时零行为变化，向后兼容全部现有测试） |
| `example/sanguo_zhangjiao/assets/scenes/TPL-S02-camp.json` | 改 `spawnWhen` | `S02-camp-mine-point` 改永不触发门，保留 canonical 条目供旧档墓碑 |
| `example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js` | 去默认假矿配置 | `logistics.minePoint` 默认置 `null` |
| `example/sanguo_zhangjiao/systems/CampProductionStashFlow.js` | 关虚空循环 | `minePoint` 空早退 + 旧路径停止虚空 `addCampStock`（待 M3 替换为真矿外勤） |
| 旧档对账落点（如 `CampLifecycleBlueprintFlow` 或 `CampFoundationFlow` 对账段） | 幂等墓碑清理 | 清理 `S02-camp-mine-point` live/未墓碑状态 |

### 7.2 M1 单元测试清单（实现 M1 时编写；本轮记录阶段不运行）

新建 `src/systems/VeinLedgerService.test.js`（或对应路径）：
1. 懒初始化：`getRemaining` 未写黑板时返回库默认 `remaining`；首次 `consumeVein` 后正确写入 `storyState.veins` 并持久化 `operationId`。
2. 幂等防重放：同一 `operationId` 第二次调 `consumeVein` 返回 `idempotent:true, accepted:0`，`remaining` 不变，调用方不重复入仓。
3. 余量夹紧与采空：请求 10 只剩 4 → `accepted=4, remaining=0, depleted=true` 并触发 `onVeinDepleted`；余量 0 时再采返回 `ok:false` 且不写黑板。
4. 揭示原子性与路径安全：`revealDeposits` 一次写对嵌套 `prospected.S03.iron01 = true`；重复揭示幂等且 `newlyRevealedIds` 第二次为空；`factPath` 含非法空段校验报错。
5. 目录契约校验：拒绝 `mode:'direct'` 缺 `placementId`、拒绝 `mode:'city'` 非空 `placementId`、拒绝 `itemId` 与 `nodeRef.itemId` 不一致、拒绝非 `direct` 矿进入 `consumeVein`。
6. `alignEntityNode`：live 节点 `remaining` 高于账本时向下对齐；账本为 0 时置 `depleted` 并调墓碑；非目录节点不触碰。
7. 旧假矿清理：模拟旧档存在 `S02-camp-mine-point` live 实体与 canonical placement，执行对账后产生 `removed:true` 墓碑、live 实体销毁，再次执行幂等无副作用。

---

## 8. M1 验收标准

1. 新通用铁矿节点在内容库中合法（不触发 `ContentValidationError`，`assets.json` 引用均为已存在资产），`requiredToolType: 'pickaxe'` 手采走通 `GatheringSystem`（此步只验证基础节点可采，账本 policy 在 M3 接线）。
2. 配好 `spawnWhen` 的矿点在 `prospected` 未置 true 时不出现；置 true 并调既有 placement 刷新后正常出现。
3. S02 新旧档都不再刷出 `S02-camp-mine-point`，不再有任何脚夫每 45 秒自动加 `iron` 的日志或账变；旧档原位置实体被墓碑清理且重进/切 chunk 后不复活。
4. 源码 `src/` 中未修改 `GatheringSystem.js`、`CityAdministrationService.js`；`git diff` 不含无关重构。
