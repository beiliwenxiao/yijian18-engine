# `configureSharedSystems` 专项解耦方案（SceneGameplaySystemAssembler）

> 文档状态：方案待拍板（本轮只出方案，未改 `SceneGameplaySystemAssembler.js` 代码）
> 编写日期：2026-12-28
> 目标文件：[SceneGameplaySystemAssembler.js](../../../src/core/scene/SceneGameplaySystemAssembler.js)
> 方法位置：`configureSharedSystems(config = {})`，当前位于 L1089–L3147（共 **2059 行**，同步方法 `async: false`）

---

## 一、现状量化与为什么不能「直接平移」

用 AST 对该函数做全量扫描后得到精确结构：

- **函数体量**：2059 行，函数体顶层语句 **111 条**（含 `const/let`、多个巨型 `if` 块、给 `scene` 挂方法的表达式、注册表字面量、结尾 `return Object.freeze(...)`）。
- **闭包局部变量**：顶层 `let/const` 声明了 **55 个局部变量**（`proficiencySystem`、`constructionSystem`、`armyOrderSystem`、`prisonerSystem`、`foodLedgerSystem` 等），跨语句互相闭包引用。
- **`this` 绑定**：函数体内 `this` 出现 **42 次**，大量出现在回调箭头函数内（指向装配器实例 `SceneGameplaySystemAssembler`）。

与首批拆分的关系：首批已把「部分命令注册与业务动作」拆成了 4 个 Flow（`SceneBanditLairFlow`、`SceneMilitaryMeritFlow`、`SceneConvoyFlow`、`SceneCampLogisticsFlow`），但**实例化参数构造、大段内联回调闭包、服务挂载与投影注册表**仍留在 `configureSharedSystems` 原处，所以它依然有 2059 行。

### 直接按职责剪切为什么会翻车（4 个真实代码证据）

1. **跨块闭包 + TDZ（暂时性死区）顺序陷阱**
   - `foodLedgerSystem` 直到 **L1659** 才声明，但前面的 `if (convoyConfig)`（L1166–1216）里的回调闭包已经引用了它；
   - 建造定义注册结果 `registered` 在 **L1121** 声明，却被 **700 多行之后** 的俘虏系统块使用。
   - 结论：**切分后绝不能按主观理解调换「初始化先后顺序」**，否则会把原本「运行时才读取」的闭包提前成「初始化时读取」，直接触发 `ReferenceError: Cannot access before initialization`。

2. **巨型单块的外部依赖面极宽（参数爆炸）**
   - **俘虏块**（S56，L1841–2440）：单个 `if (battleSettlementConfig)` 就有 **600 行**，内部引用了 **13 个**外部局部变量（`battleSettlementConfig`、`cityAdministrationService`、`prisonerSystem`、`clockNow`、`defaultGetDay`、`scene`、`companionSystem`、`armyOrderSystem`、`foodLedgerSystem`、`armyOrderFlow`、`registered`、`reputationSystem` 等）。
   - **军令块**（S38，L1302–1633）：单个 `if (armyOrderConfig)` 达 **332 行**。
   - **命令注册表**（S101，L2764–3043）：`const registrations = [...]` 达 **280 行**，引用了 **24 个**外部局部变量。
   - 若拆成 `setupPrisoner(a, b, c, ...13 个参数)` 或 `buildRegistrations(...24 个参数)`，不仅难写难读，还极易漏传、错传。

3. **`this` 在普通函数外置后指向丢失**
   - 原回调箭头函数里的 `this` 指向 `SceneGameplaySystemAssembler`（比如 `this._convoyFlow`、`this._register...`）。
   - 直接剪切到 `export function xxx()` 里而不改 `this`，ES Module 严格模式下回调执行时 `this === undefined`，运行时立刻炸。

4. **存在现成「门面组合 + 薄委托」覆盖不到的场景**
   - 这个函数不是类实例的方法集合，而是**一个局部变量交织的构建过程**（创建对象 → 把对象传进后面另一个对象的构造参数 → 回调闭包串接）。因此不能用之前 `CombatSystem` 的「薄委托 + 方法搬运」模式，必须换用「共享上下文容器」模式。

---

## 二、推荐方案：「`ctx` 容器化 → 按原语句顺序切片外置 → 内部二级细分」三步法

**核心原则**：**不改变任何语句的执行先后顺序、不改变任何回调的触发时机**，先消灭「55 个局部变量闭包耦合」，再把连续语句段原样搬进外部模块。

### 前置保护网（已实测确认）

- 基线测试（2026-12-28 实测全绿）：
  - `test/sceneGameplaySystemAssembler.wiring.test.js`（6 例）
  - `test/sceneGameplaySystemAssembler.prisoner.test.js`（27 例，真实实例化装配并驱动俘虏命令回调）
  - 合计 **33 个测试全部通过**，可真实覆盖本函数装配出的系统端口与回调行为。
- 与并行会话「命令层收敛」（`.trae/specs/military-supply-strategy/19-command-layer-convergence.md`）的边界约定：
  - **军令回调与军令命令注册段（S36–S38 的 332 行军令块、`this._registerArmyOrderCommands`、S101 注册表里的军令项）属于并行会话敏感区**。
  - 因此推荐**第一批先拆与命令层无关的 10 个切片（约 1600 行）**，军令敏感段在第一阶段只做原地的 `ctx` 化保留在原函数里（或等并行会话合入后第二批再外置），**零冲突先行**。

---

### Step 1：在原函数内部做 `ctx` 容器化（原地等价变换）

在 `configureSharedSystems` 顶部建立共享上下文容器：

```js
const ctx = {
  scene,
  config,
  assembler: this
};
```

然后**通过 AST 作用域链分析**（不是全文正则盲替）做三类机械替换：

1. **局部变量容器化**：55 个顶层 `let/const x = ...` 改为 `ctx.x = ...`（删除局部变量声明）；所有引用到这些顶层变量的标识符（**排除内层函数形参/局部变量同名遮蔽的情况**，以作用域链解析结果为准）替换为 `ctx.x`。
   - 例如：L1121 `const registered = ...` → `ctx.registered = ...`；L1841 块内的 `registered` → `ctx.registered`。
2. **`this` 显式化**：函数体内全部 42 处 `ThisExpression` 替换为 `ctx.assembler`（例如 `this._armyLogisticsAdapter = armyLogisticsAdapter` → `ctx.assembler._armyLogisticsAdapter = ctx.armyLogisticsAdapter`）。
3. **`scene` / `config` 处理**：`scene`、`config` 也可统一走 `ctx.scene`、`ctx.config`（或在每个切片函数首行 `const { scene, config, assembler } = ctx;` 做局部解构——见 Step 2 细节）。

**为什么必须先做这一步**：一旦所有跨块状态和 `this` 都挂到了 `ctx` 上，后续把任意连续语句段剪到外部函数 `function block(ctx)` 时，**不需要传 13 个或 24 个参数**，`ctx.xxx` 在哪里都指向同一个值，闭包和 TDZ 语义也完全不改变。

---

### Step 2：按原始语句顺序外置为切片模块（零重排）

新建目录 `src/core/scene/assembly/`，按下面 **12 个连续区间** 把语句**原封不动**外置（每个文件导出 `configureXxx(ctx)`）。

> **防止局部解构引发 TDZ 的关键细节**：切片函数内**不要**在顶部写 `const { scene, foodLedgerSystem, ... } = ctx;` 一次性解构——因为像 `S23` 那样的闭包虽然声明在前、但引用的是后段才赋值的 `ctx.foodLedgerSystem`，顶部一次性解构会把「延迟读取 `ctx.foodLedgerSystem`」变成「切片开始执行时立即读取 `ctx.foodLedgerSystem`（此时为 `undefined`）」，依然踩 TDZ！
> **正确做法**：切片函数内只保留 `const scene = ctx.scene, config = ctx.config, assembler = ctx.assembler;`（这三个在入口必有值），**其它业务变量一律保持 `ctx.xxx` 成员访问形式**。这样闭包里写的就是 `ctx.foodLedgerSystem`，永远跟原闭包一样在调用时实时读取！

每个切片函数开头只加两行辅助引用（可选）：
`const { scene, config, assembler } = ctx;`（内部 `ctx.assembler` 若被替换成了 `assembler` 也可以，统一规范：切片内 `ctx.assembler` 保留或替换为 `assembler` 均可，因为它们都是入口即赋值的常量引用）。

#### 切片映射总表（严格按 S0 → S110 原始顺序调用）

| 顺序 | 模块文件（`src/core/scene/assembly/`） | 函数名 | 覆盖原语句 / 行号 | 主要内容与写回 `ctx` 的字段 | 与并行会话冲突风险 |
|---|---|---|---|---|---|
| 1 | `coreProgressionAssembly.js` | `configureCoreProgression(ctx)` | S0–S17（L1090–1146） | 守卫 `effectResolver`（无则返回 `false` 让宿主提前 `return null`）、熟练度 `proficiencySystem`、职业 `classSystem`、采集/背包效果配置、建造 `constructionSystem` 与 `registered`、`productionSystem` 与配方挂载。写入 `ctx.proficiencySystem/classSystem/constructionSystem/registered/productionSystem` 等 | **无** |
| 2 | `supplyConvoyAssembly.js` | `configureSupplyAndConvoy(ctx)` | S18–S25（L1147–1217） | 粮草补给 `supplySystem`、押运 `convoySystem` 实例化与 S23 押运闭包配置。写入 `ctx.supplySystem/convoySystem` | **无** |
| 3 | `companionControlAssembly.js` | `configureCompanionAndHeroControl(ctx)` | S26–S35（L1218–1295） | 亲卫 `companionSystem`/`companionFlow` 配置回调、主将操控 `heroControl` 与 `scene.switchControlledGeneral`、`scene.getLegionGenerals`、`onFramePhase` 注册 | **无** |
| — | （第一阶段保留在宿主 `ctx` 形态） | — | S36–S38（L1296–1633，约 338 行） | 军令 `armyOrderSystem`/`armyOrderFlow` 实例化与 332 行军令 `if` 回调。**第一阶段原地保留 `ctx` 化代码**，等命令层收敛合入后第二批外置为 `armyOrderAssembly.js` | **敏感，暂缓** |
| 4 | `warLogisticsAssembly.js` | `configureWarLogistics(ctx)` | S39–S47（L1638–1775；其中 `armyLogisticsAdapter` 依赖 `armyOrderSystem`，通过 `ctx.armyOrderSystem` 读取即可，因第一阶段军令块已在原函数内先执行并写入 `ctx.armyOrderSystem`） | 时钟辅助 `clockNow`/`defaultGetDay`、`warAdapters`、`armyLogisticsAdapter`、粮草账本 `foodLedgerSystem`（115 行 `if` 块）。写入 `ctx.clockNow/defaultGetDay/warAdapters/armyLogisticsAdapter/foodLedgerSystem` | **无**（只通过 `ctx` 读军令引用） |
| 5 | `citySettlementAssembly.js` | `configureCityAndSettlement(ctx)` | S48–S55（L1776–1839） | 城治 `cityAdministrationService`、声望 `reputationSystem`、战后结算 `battleSettlementService` 及战后结算回调闭包 | **无** |
| 6 | `prisonerAssembly.js` | `configurePrisonerModule(ctx)` | S56–S57（L1840–2441） | `prisonerSystem` 声明与 **600 行**俘虏回调块（外部 13 个依赖全部通过 `ctx.xxx` 读取，零参数传递问题）。写入 `ctx.prisonerSystem` | **无**（只读 `ctx.armyOrderSystem` 等引用，不搬军令代码） |
| 7 | `battleEntryMeritAssembly.js` | `configureBattleEntryAndMerit(ctx)` | S58–S67（L2442–2529） | 战斗入场 `battleEntryService`、军功 `militaryMeritSystem` 与 52 行战报结算监听、`scene` 上 6 个服务字段回写挂载 | **无** |
| 8 | `cityInteractionAssembly.js` | `configureCityInteractionCallbacks(ctx)` | S68–S75（L2532–2670） | `scene.syncCityFaction`（43 行）、`scene.resolveVisitedPrisonCity`（70 行）、调用 `ctx.assembler._registerWarLogisticsCommands`、军需快照提供者注册 | 低（调用现有注册方法不改其内部） |
| 9 | `downedDropVehicleAssembly.js` | `configureDownedDropAndVehicles(ctx)` | S76–S93（L2671–2741） | 倒地掉落 `downedDropService`、载具 `vehicleSystem`/`moveIntentRouter`/`vehicleLogisticsSystem`/`mannedStructureAdapter`，以及 L2730–2740 的 `scene` 字段投影 | **无** |
| — | （宿主内 `ctx` 小过渡） | — | S94–S100 中涉军令的 1 行 + S101 涉军令项 | `sharedSystems`/`facade` 与 `abilityPlan`、命令注册总表：若 S101 涉命令层收敛，**第一阶段可将 S94–S101 整块原地 `ctx` 化保留**（约 302 行），或仅外置 `sharedSystems/facade` 后原样执行 `registrations` | **敏感部分暂缓** |
| 10 | `projectionSnapshotAssembly.js` | `buildAssemblyResult(ctx)` | S94–S106 与 S107–S110（未并入上面时执行） | 若在第一阶段外置非军令部分：`fields`/`projections` 投影循环、战报与生产快照注册；结尾 `return Object.freeze({...})` 的计算表达式移到此函数返回，宿主 `configureSharedSystems` 直接 `return buildAssemblyResult(ctx);` | 低 |

> **最简落地建议（零冲突且改动最干净的版本）**：
> 第一批把 **不敏感的连续段（1、2、3、4、5、6、7、8、9 共 9 个切片，约 1300+ 行）** 外置；把 `S0–S2`（`scene/config` 守卫）、`S36–S38`（军令 332 行）与 `S94–S101`（注册表段）以 `ctx` 化形态留在宿主函数原位置；`S102–S110`（投影与快照段）外置为第 10 个切片 `configureProjectionsAndSnapshots(ctx)`（返回冻结对象给宿主 `return`）。
> 这样原 `configureSharedSystems` 仍严格按原顺序执行所有语句，**预计把 `SceneGameplaySystemAssembler.js` 从 4505 行降到约 2850 行（本函数从 2059 行降到约 400 行纯编排）**；等并行会话命令层收敛完成后，第二批再把剩余军令段外置，本函数最终只剩约 **45 行**（连 5 行 `ctx` 初始化 + 12 行顺序函数调用 + return）。

#### 切片模块内部规范

- 每个切片模块**不 import** `SceneGameplaySystemAssembler.js`（严禁反向循环依赖）；
- 顶部 import 按切片内自由标识符按需复制自原文件（只 import 本切片用到的 `ProficiencySystem`、`PrisonerSystem` 等符号）；
- 所有跨切片传递的数据一律通过 `ctx.<key>` 读取/写回（例如俘虏切片用 `ctx.prisonerSystem = prisonerSystem;` 回写），原方法需要的局部变量名在末尾汇总从 `ctx` 取或返回值透传。

---

### Step 3：超大切片内部的二级细分（可选，放在第一步稳定后另做）

只对三个超大切片在其**模块文件内部**做进一步可读性整理（**不跨文件改变调用时机**）：
1. `prisonerAssembly.js`（约 620 行）：把 600 行 `if` 块内按职责拆成同文件私有函数（如 `buildExecutePort(ctx)`、`buildReleasePort(ctx)`、`buildCityTransferPort(ctx)`），由 `configurePrisonerModule` 原条件 `if (ctx.battleSettlementConfig)` 内调用；
2. `armyOrderAssembly.js`（第二批外置后）：按军令动作/遭遇/匪寨回调拆私有构建函数，或与并行会话的命令层收敛产物直接对接；
3. `commandRegistrationsAssembly.js`（第二批外置后）：把 280 行 `registrations` 字面量按域拆成几个数组段再拼接（顺序不变）。

---

## 三、明确不在本次重构里改动的历史逻辑疑点（保持现状）

1. **俘虏系统挂在战后结算配置条件下**：`prisonerSystem` 的装配写在 `if (battleSettlementConfig)`（S56）里面，若项目不配战后结算，俘虏系统不会初始化。这是历史逻辑耦合，**本次重构严格保留原条件不变**；是否要独立成 `prisonerConfig` 条件，需你后续单独拍板。
2. **多通道重复挂载**：服务实例同时写到 `scene.xxx`、`sharedSystems`、`facade`（挂到 `scene.context.services.sharedGameplay`）以及 `projections` 投影里，外部读取点很多，保持全部原样。

---

## 四、自动化实施步骤与逐批验收标准

1. **执行窗口确认**：
   - 第一批（上面建议的 10 个非军令切片）无需等并行会话，可直接做（完全不搬动军令 `if` 块和命令注册表）；
   - 第二批（军令 332 行块与注册表外置）**必须等并行会话的 `19-command-layer-convergence` 合入并测试通过后**再动手。
2. **工具化 AST 迁移（禁止手工大段剪切）**：
   - 用 acorn 解析 `configureSharedSystems`，建立完整作用域链（区分同名局部遮蔽参数），只对解析到函数顶层 `VariableDeclarator` 的 `Identifier` 做 `ctx.` 前缀改写；
   - 42 处 `ThisExpression` 精确替换为 `ctx.assembler`；
   - 按语句下标区间切片搬运，`this` 与 `import` 按上表规则处理；
   - **写盘前硬性自检**（任一不通过则不写任何文件）：
     a) 每个输出文件 `acorn.parse` 语法通过；
     b) 全作用域「未绑定标识符」检查为 0；
     c) 切片文件零 `CampFoundationFlow` / `SceneGameplaySystemAssembler` 反向 import；
     d) 调用顺序校验：宿主里 12 个切片函数调用顺序与原 S 区间行号严格递增。
3. **分批测试验收（每外置 2–3 个切片跑一次）**：
   ```bash
   npx vitest run test/sceneGameplaySystemAssembler.wiring.test.js test/sceneGameplaySystemAssembler.prisoner.test.js src/core/M1Content.test.js
   ```
   - 基线：前两个文件当前 **33/33 通过**，每次复跑必须保持全绿。
4. **全部完成后**：跑一次 `npm run test:all`（注：当前仓库里并行会话的轮盘测试是否已绿以届时复跑结果为准），再做一次 `npm run build` 验证生产打包。

---

## 五、第一批实施记录（2026-12-29 已实施并通过保护网测试）

- **完成状态**：第一批非军令切片外置已落地，未触碰并行会话正在收敛的命令层逻辑文本结构。
- **实施中对原计划的一处重要修正（实践验证更安全的做法）**：
  - 实施时发现若保留段（军令块 S33–S38 与注册表段 S94–S101）仍用原局部变量名、并在段前用 `let { x } = ctx` 从 `ctx` 解构桥接，会引入「**局部快照与 `ctx` 引用不同步 / TDZ**」问题（例如保留段 1 早于 `battleSettlementService` 赋值执行，解构拿到的是当时的 `undefined` 快照，后续切片写入 `ctx.battleSettlementService` 无法更新该局部绑定）。
  - **实际采用做法**：保留段**继续原地保留在 `configureSharedSystems` 内不搬移、不改变执行顺序**，但与外置切片一样统一改为通过 `ctx.xxx` 读写共享变量、`ctx.assembler.xxx` 访问装配器成员。所有地方共享同一个 `ctx` 属性引用，闭包延迟读取与原顶层 `let/const` 绑定完全等价，且零 `let` 重复声明冲突。
- **外置产物**：新建 `src/core/scene/assembly/` 目录，包含 10 个切片模块（`coreProgressionAssembly`、`supplyConvoyAssembly`、`companionControlAssembly`、`warLogisticsAssembly`、`citySettlementAssembly`、`prisonerAssembly`、`battleEntryMeritAssembly`、`cityInteractionAssembly`、`downedDropVehicleAssembly`、`projectionSnapshotAssembly`）+ 纯函数模块 `productionSnapshotProvider.js`（从原类外部抽出，`SceneGameplaySystemAssembler.js` 用 `export ... from` 原样重导出，外部导入接口不变；切片内相对 import 已按真实文件路径深度重算）。
- **瘦身结果**：`SceneGameplaySystemAssembler.js` 由 4505 行降至 **3106 行**；`configureSharedSystems` 由 2059 行降至 **668 行**（剩余主要为原地保留的军令 332 行块与命令注册表段，已全部 `ctx` 化）。
- **测试结果**：`sceneGameplaySystemAssembler.wiring.test.js`（6/6）、`sceneGameplaySystemAssembler.prisoner.test.js`（27/27）、`M1Content.test.js`（7/7）全部通过；切片内未绑定标识符为 0。
- **顺带发现的原代码自带作用域隐患（本次原样保留未改业务，待用户拍板）**：
  1. 原 L2581（现位于 `cityInteractionAssembly.js` 的 `scene.resolveVisitedPrisonCity` 回调中）表达式 `prisonerSystem?.config?.playerFactionId || prisonerConfig?.playerFactionId || 'yellow_turban'` 引用的 `prisonerConfig` 原声明在俘虏 `if` 块内部，块外不可见；平时靠前段短路未触发，一旦前段为空会抛 `ReferenceError: prisonerConfig is not defined`。建议改为读取 `config.prisoners?.playerFactionId`（需用户确认后修）。
  2. 原 L4366 / L4374（宿主装配器后续方法内，不在 `configureSharedSystems` 区间）引用了未在该作用域声明的 `companionSystem?.getArmyId?.()`（可选链不能避免未声明标识符抛 `ReferenceError`），执行到该行时会报错。
