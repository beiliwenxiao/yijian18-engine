# 任务拆分与里程碑计划（M0 ~ M4）

> 当前进度锚点（2026-12-29 更新）：**战争迷雾 M0～M4 全部里程碑编码闭环，且已按用户「运行测试并修复」指令完成测试与修复，全部相关测试通过**。
> - **测试与提交状态**：迷雾全套 12 个测试文件 **100 用例全过**；扩展回归（大地图/小地图/AI/DefinitionRepository/TriggerSystem/CandidateRuleValidator 等）20 个文件 **232 用例全过**（其后 FogOfWarTriggerContract 另增 2 个真实分片工程校验用例亦全过）；三国内容门禁套件 **65 用例全过**；编辑器 `editor/TriggerInteractionPanel.test.js` **6 用例全过**。所有改动留在工作区未 commit，并行会话改动原样保留未回滚（其他修改代码备份于 `C:\Users\alex\AppData\Local\Temp\yijian18-fog-priority-backup-20261229-152606`）。
> - **斜 45 度椭圆局部视野（2026-12-30 用户要求调整）**：局部视野源（玩家、主将大旗、建筑、局部临时视野源）在 `_collectLocalViewers` 统一附带 `ry = radius × local.visionEllipseYRatio`（默认 **`0.7071` ≈ sin45°**，横宽竖扁椭圆；设 `1` 恢复正圆，设 `0.6` 对齐营火地面光罩）。`FogOfWarGrid.recomputeVisible` 支持可选 `ry`（`_stampInto` 第 5 参，未给 `ry` 走原精确圆公式），`visible` 与 `explored` 同步椭圆；tactical 伏兵暴露判定与 `_isInBypassAmbushViewer` 按椭圆 `(dx/rx)²+(dy/ry)² ≤ 1` 判定。`meleeSenseRadius`、战略情报圈、`revealArea(mode:'explored')` 与 `exploreAreas` 仍保持正圆；`visionEllipseYRatio` 已登记 `game.project.json` 与 `CandidateRuleValidator`（(0,1]）。
> - **本轮测试修出的 3 处生产 bug（已修复并有测试覆盖）**：
  1. 存档中已存在的 region 记录若尺寸不符或 RLE 损坏，`activateRegion`/`restoreState` 原会落到 `clearExplored()` 黑雾清空玩家探索；已改为按规格安全降级为 `revealAllExplored()`（仅从未进入的新 region 才全 0）。
  2. `restoreState` 末尾的静默战略对齐原来会跑 `_runStrategicIntelTick` 把 1200px 情报圈写进刚恢复的 `explored`，破坏读档前后探索掩码逐格一致；`_runStrategicIntelTick` 新增 `writeExplored` 参数，读档传 `{ emitEdge:false, writeExplored:false }` 只对齐快照不改探索掩码。
  3. `getStrategicMarkerView`（UI 逐帧查询）先于 5Hz tick 写入的即时情报快照未同步写 `explored`，导致敌军下一帧脱离视野时因 `!isExplored(snap.x,snap.y)` 立即自判 `hidden` 丢失残影；已在 live 写快照处兜底盖章该点（仅未探索时写一次）。
  另：灰度示例触发器 `trg_fog_s58_first_explore_demo` 的 `when.params` 补 `"regionId": "mainland"`（满足 `04` §2.1 `required: ['regionId','areaId']` 的编辑器表单校验，运行时 payload `regionId` 同为 `'mainland'` 可正常匹配）。
> - **M4 已实现关键契约与接口（后续维护直接用）**：
  1. `FogOfWarSystem` M4 接口：`executeCommand(params, ctx)`（6 种 `operation`：`revealArea`/`addTempViewer`/`removeTempViewer`/`setGlobalReveal`/`setMode`/`resetExplored`；参数非法恒同步返回 `false`；`setMode` 参数键为 **`fogMode`** 不与 `revealArea.mode` 冲突；「等待持续结束」参数键为 **`waitForCompletion`**，不用 `await`）；常量 `FOG_OF_WAR_EVENT_ENEMY_SPOTTED = 'fogOfWar.enemySpotted'`（与已有 `FOG_OF_WAR_EVENT_AREA_FIRST_EXPLORED` 并列导出）。临时源 Promise 存于 `_tempViewerWaiters`（`viewerId -> Set<resolve>`）：到期、手动 `removeTempViewer`、`configure` 清 local 源、`deactivateRegion`、`restoreState`（读档视为临时源已播完）、`dispose` 均统一 `resolve(true)` 结算，绝不悬挂。`bypassAmbush` 源在 `isEnemyEntityRenderable` 伏兵分支直接返回 `true`（仅 `target !== 'strategic'` 未到期源）。
  2. 事件发射：`enemySpotted` 走独立内部队列 `_enemySpottedEventQueue`（与对外 `drainEnemySpottedEdges()` 读取的 `_enemySpottedPending` 分离，**不争抢消费**，保持 M3 测试与外部调试接口原语义）；`update(dt)` 末尾 `_flushEnemySpottedEvents()` 按 `_spotCooldowns`（`unitId -> elapsedSeconds`，默认 `spotCooldownSeconds: 30` 逻辑秒）与 `isStrategicActive()` 过滤发射 payload `{ unitId, x, y, factionId }`；军团从 `context.armies` 消失时清理冷却；`restoreState` 用 `emitEdge:false` 静默对齐不发射。`areaFirstExplored` 先写 `completedAreaIds` 再 `onEvent`（payload `{ regionId, areaId, x, y }`），`resetExplored` 清 `explored`/`baselineExplored`/当前 region `completedAreaIds`（`clearIntel !== false` 时清情报 Map）且本次重算 `emitEvents:false` 防当场自触发。`setGlobalReveal` 默认 `writeExplored:false` 不污染持久 `explored` 也不发区域事件，`enabled:false` 当帧恢复。
  3. 触发器登记：`fogOfWar.command` 是 **legacy 动作**（放 `CORE_ACTIONS` + `STANDARD_ACTION_LABELS` + `CORE_ACTION_PARAMS` + `DEFAULT_TRIGGER_ACTION_IDS`；**切勿加进 `ActionDescriptorRegistry.js` 的 `STANDARD_ACTION_DESCRIPTORS`**，否则 `TriggerSystem._executeAction` 会改走 `commandAdapter.execute` 而非 `TriggerActions` 处理函数）。事件已登记 `TriggerCatalog` 四表，并在 `SanguoGameLoaderCoordinator.js` `triggerWhenApplicationEventTypes` 加入 `fogOfWar.areaFirstExplored`/`fogOfWar.enemySpotted`（供任务目标/FlowGroup 消费，框架 `dispatchedViaTriggerFire` 防双触发）；`CandidateRuleValidator` 自动经 `DEFAULT_TRIGGER_ACTION_IDS` 认动作引用。
  4. `DebugTools`：`F9` 空闲已接入（仅 `this.enabled` 为 true 生效），新增 `cycleFogOfWarDebug()` 循环 `normal → allExplored → off → normal`，走 `setDebugOverride` + `requestImmediateRefresh` + `_showScreenTip`（「[Debug] 迷雾：全亮预览（不写入探索存档）」等中文提示）；日志改 `F3-F9`、调试面板帮助文本补 `F9`。
  5. 灰度配置（2026-12-30 按用户「把默认配置改成开启」更新）：`game.project.json` `system.fogOfWar` 现已**全局默认开启 `enabled:true, mode:'tactical'`**（全场景默认启用战术迷雾，可用 `fogOfWar.command { operation:'setMode', fogMode:'off' }` 单场景临时关雾、场景 JSON 顶层 `fogOfWar` 覆盖，或改回 `enabled:false, mode:'off'` 恢复全默认关闭）；`s_5_8` 额外自带 `exploreAreas` 与演示触发器。`assets/scenes/s_5_8.json`（林间小径，mainland row 5 col 8，worldLeft 10240 worldTop 3600）顶层加 `fogOfWar: { enabled: true, mode: 'tactical', exploreAreas: [fog_s58_stump_glade(11260,3900,r120), fog_s58_east_thicket(11420,3700,r110)] }`（离开该 chunk `currentSceneId` 切走即自动关雾）；`project/triggers.json`（已确认无并行脏块）末尾**纯追加** `trg_fog_s58_first_explore_demo`（`once:true`，`when: fogOfWar.areaFirstExplored` 过滤 `areaId: fog_s58_stump_glade` → `showTip` → `fogOfWar.command` `revealArea` `mode:'reveal'` `durationSeconds:6` `waitForCompletion:true` → 结束提示 `showTip`），未删改任何现有触发器。全仓 Grep 确认无测试硬编码动作/事件 ID 快照需同步；`domain-model/` 派生文档（`scripts/extract-domain-model.mjs` 手工生成物，无测试校验）未重跑生成。
> - **M3 已实现关键契约与接口（后续维护直接用）**：
  - `FogOfWarSystem` 战略接口：`isStrategicActive()`（`enabled && mode!=='off' && strategic.enabled!==false && debugOverride!=='off' && activeGrid`）、`getExploredFogSnapshot()`（返回 `{ explored, cols, rows, originX, originY, cellSize, exploredRevision, unexploredMapAlpha, unexploredColor } | null`，全亮 override 也返回 null）、`setStrategicIntelContext(fn)`（注入 `{ playerFactionId, armies, structures, banners }`）、`getStrategicMarkerView(army, playerFactionId)`（返回按 unitId 缓存复用的只读对象 `{ mode:'live'|'snapshot'|'hidden', x, y, aliveCount, orderKind, isStale, canAttack, showDetails, ageSeconds, factionId }`——调用方只读，测试对比需浅拷贝）、`isPointUnderStrategicVision(wx, wy)`、`drainEnemySpottedEdges()`。
  - **战略视野源口径决策（理由记录）**：战略情报 tick（5Hz，`strategic.updateHz`）用 `activeGrid.revealAreaExplored` 把战略情报圈永久写进 `explored`（**不写 `visible`**），否则 `playerIntelRadius(1200)` 大于局部 `playerRadius(760)` 时 760~1200px 区间永远未探索，残影会被 `!isExplored` 立即判成 `hidden` 且大地图墨雾不随侦察散开。情报源范围：主角 `playerIntelRadius` + `context.banners` `bannerIntelRadius` + 己方 `kind∈{city,pass,camp}` 建筑 `structureIntelRadius` + 存活己方 `ArmyState` 整体 `armyIntelRadius` + `target∈{strategic,both}` 未到期 `_tempViewers`（普通局部视野源不自动充当战略源，除 `both` 临时源）。`WorldMapPanel._ownArmies` 在 `playerFactionId==null` 时把全部军团当己方，`_isOwnArmyForIntel` 与此保持一致。
  - 情报存档：`_intelSnapshots`（Map）替代了 M0 占位 `_savedIntelSnapshots`；`serializeState` 输出 `intelSnapshots[unitId]` 含 `{ x, y, factionId, aliveCount, orderKind, ageSeconds }`，`restoreState` 折算 `updatedAtSeconds = elapsedSeconds - age`。
  - 渲染与 UI 落点：
    - `SceneFogOfWarAssembly.js`：`ensureStrategicContextWiring(scene, fog)`（复用 `worldMapPanel._providers` 同口径数据注入 `setStrategicIntelContext`，并给 `worldMapPanel.fogOfWarProvider` 注入惰性函数）。
    - `WorldMapRenderer.js`：墨雾离屏 canvas 按 `exploredRevision`/配置 key 刷像素，在 `_renderMap` 底图/通行色/场景文字之后、所有路线/粮道/图标/旗子之前 `_renderStrategicFogLayer` 一次 9 参 `drawImage`；纯函数 `fillStrategicFogImageData` 已导出供 Node 测试；站点/旧城池图标按 `isExplored` 过滤、非己方非战略视野内站点库存小字隐藏；四处 `_armies`（路线、粮道、旗子、鹰眼圆点）全部按 `_fogView` 过滤，残影旗与残影圆点只用 `view.x/y` 且 `globalAlpha` 淡化、无路线/交战环/绿点/选中圈；详情卡对非己方 `live` 隐藏「伏兵 N 隐匿」（除非 `showEnemyHiddenCount=true`）与存粮天数（改「存粮不明」），对 `snapshot` 显示 `~` 约数、最后侦察秒数、`情报不足`、`最后已知：...`、`粮道未侦察` 且不画「下达指令」按钮；**并行会话 `hasOwnCamp` 粮道行改动原样保留未动**。
    - `WorldMapPanel.js`：`_getFogSystem()`（未激活返回 null，所有读取处 `_fogView=null` 走原行为，旧测试零影响）、`_refreshArmies` 不改 `marker.x/y` 只挂 `_fogView` 并在选中/多选/浮层敌军失去 `live` 时清理且单次 `_showMapToast('目标脱离侦察，已丢失锁定')`；`_markerAt` 走 `WorldMapHitTest.findMarker` 新增可选第 6 参 `{ canHit }`；`selectMarkerById`、`_cycleArmyMarker`、`openArmyRing`、`_focusMarker`、`_handleMarkerClick` 都过滤非 live 非己方；`_filterAttackMenuItems` 在选中目标不可 attack 时去掉页签 `attack` 项；`_handleMarkerClick` 对 `_awaitTargetOrder`/`_pendingBatchOrder`/`_pendingOrder` 三处统一用 `_canTargetMarkerForOrder` 拦截（这样不改 `M` 脏文件 `LegionPanel.js`/`S02ArmyCommandFlow.js` 也能拦住外部「出征→攻击」），固定已探索站点允许 attack。
    - `src/ui` 下无展示敌方守军数字的 `CityPanel`（据点抽屉 `_drawSiteDrawerContent` 仅展示 `_ownSites()` 己方），故城池守军脱敏无额外文件改动。
  - 已落盘未运行测试（全部 Node 无 DOM 兼容）：M0~M2 原有 + `src/systems/fog/FogOfWarStrategic.test.js`、`src/ui/WorldMapFog.test.js`。

---

## 0. 全程执行纪律（优先级最高，覆盖一切默认习惯）

1. **严格串行**：一次只做一个里程碑，顺序固定 **M0 → M1 → M2 → M3 → M4**。前一项完成并回报后再进入下一项，不一次性铺开多个里程碑的代码改动。当前用户仅批准「记录方案」，**未得到用户明确开工指示前不写任何实现代码**。
2. **禁止主动测试（2026-11-23 / 2026-11-27 用户定稿，强约束）**：
   - 每个里程碑**要编写**对应的测试用例文件并落盘（纳入工程测试资产），但**改完代码后绝不自行运行** `vitest`、`npm test`、`npm run test:*`、`build`、`.trae/verify/` 探针/全链脚本或浏览器自动化验证。
   - 只有用户当次明确说「测试 / 验证 / 跑一下」时才执行对应测试；失败则修，修完短回报（仍不自动跑下一轮以外的多余验证）。
   - 里程碑完成后**改完直接短回报**，不停留在「等待验证」状态，也不使用 `NotifyUser` 请求审核。
3. **禁止自动 commit / push**：所有改动留在工作区由用户自行提交（用户规则：提交要收费）。只有用户明确说 commit 时才提交。
4. **并行工作区保护（不得覆盖他人改动）**：
   - 开始每个里程碑前，先运行 `git status --short` 与必要的 `git diff -- <目标文件>`，核对目标文件当前是否已有未提交改动及其归属。
   - **2026-12-29 实查已处于 `M`（修改未提交）状态的相关文件预警**：`src/rendering/EntityRenderer2D.js`、`src/core/scene/SceneArmyCommandFlow.js`、`src/core/scene/SceneArmyCommandInputFlow.js`、`src/core/scene/SceneGameplaySystemAssembler.js`、`src/rendering/ShadowRenderer.js`、`src/systems/CombatDamageResolver.js`、`src/ui/ArmyCommandWheel.js`、`src/systems/items/ItemRuntimeFactory.js`、`example/sanguo_zhangjiao/project/triggers.json`、`example/sanguo_zhangjiao/systems/S02BattleFlow.js`、`example/sanguo_zhangjiao/systems/S02GeneralRosterFlow.js` 等。
   - 上述文件若在你的目标里程碑内，**只能在现有内容之上做最小编辑，严禁 checkout 回滚或用旧快照覆盖**；若共享文件改动与其他会话交错在同一 hunk、硬拆会破坏可运行性，按用户规则把该文件整体归入后序里程碑提交范围，并在前序说明中注明装配/接线随后序落地。
5. **里程碑回报格式**：短回报列出——本里程碑完成内容、各决策点最终取值与理由、是否推翻 D1~D16 某项（若有，写明「事后推翻的改动面大小」并回写 `spec.md` 决策表）、未执行测试的说明（遵守禁止主动测试规则）、遗留问题（如有，单独记录不混入其他改动）。

---

## M0：数据契约、纯逻辑网格核心、RLE 存档编解码与配置校验（✅ 已完成编码，测试未运行）

- **目标**：把地基打牢且零画面副作用。所有项目默认 `mode: 'off'`，本里程碑合入后现有游戏运行行为 100% 不变。
- **M0 实查结论与接线移交 M1 的事项**：
  1. `SaveStorageCore.js` 无字段白名单；存档采用 `SnapshotManager` providers 结构（`snapshot.data.<key>`）。因此 M0 未改任何存档文件（也避开了并行脏文件 `BaseGameSceneSetup.js`），而是实现了 `asSnapshotProvider()` 并在测试中通过真实 `SnapshotManager` 验证 JSON 往返不丢字段。
  2. 因 `SnapshotManager.restore` 对 `undefined` 段跳过回调，**M1 挂载场景实例时必须补上两条接线**：① 注册快照 provider（`sceneRuntime.registerSnapshotProvider('fogOfWar', fog.asSnapshotProvider())` 或把薄接线挂在场景读档处，注意避免 M1 同时自动 restore 与手动 restore 冲突）；② 在场景读档入口用 `hasOwnProperty(data, 'fogOfWar')` 精确判断旧档缺段并调用一次 `fog.restoreState(hasFogSection ? data.fogOfWar : null)`（详见 `04` §4 精确判据）。
  3. `M4` 命令参数中「等待持续结束」的参数名确定为 **`waitForCompletion`**（不用 `await`），原因见 `04` §1。
- **前置依赖**：无。开工前先 `git status` 确认 `CandidateRuleValidator.js` 与存档相关文件无冲突。

### 交付文件
- **新增**：
  - `src/systems/fog/FogOfWarGrid.js`（网格三张数组、圆形查找表盖章、版本号维护、命名区域圆包含查询）
  - `src/systems/fog/fogOfWarCodec.js`（`Uint8Array` ↔ `rle-u16le-b64` 纯函数编解码，Base64 分块 8192 字节防栈溢出）
  - `src/systems/fog/FogOfWarSystem.js`（初版骨架：配置合并 `configure`、region 生命周期 `activateRegion`、探索掩码读写、`update(dt)` 节流骨架、`serializeState/restoreState`、旧档默认全 `explored=1` 迁移、`recomputeNow`）
- **修改**：
  - `src/core/validation/CandidateRuleValidator.js`（在 `validateBusinessRules` 的 `weather` 校验块后按 `if (fog !== undefined)` 追加 `system.fogOfWar` 可选校验，规则见 `04` §3）
  - 存档序列化/反序列化白名单所在文件（实现前先 Grep `SaveStorageCore.js` 确认字段白名单位置，登记 `fogOfWar` 字段；无白名单则只在收集快照处附加该字段）

### 测试用例设计（编写落盘，**不自动执行**）
- `src/systems/fog/FogOfWarGrid.test.js`：
  - 圆形盖章只覆盖半径内格中心；边缘半径边界精确；超 region 边界不越界写坏相邻行。
  - `visible` 重算 `.fill(0)` 后重盖不影响已写入的 `explored`（走到过的地方暗下来后 `isExplored` 仍为 true、`isVisible` 为 false，三态 0→2→1 转换正确）。
  - `exploredRevision` 仅在 `0→1` 变化时递增，`visionRevision` 仅在 `visible` 位变化时递增；网格内存无越界。
- `src/systems/fog/fogOfWarCodec.test.js`：
  - 全 0、全 1、交替条纹、单像素洞、连续长度 > 65535 的超长跑程拆分后编码解码逐字节相等。
  - 损坏 base64 / 解码长度与 `cols*rows` 不符时安全降级返回全 1（或抛给上层捕获降级为全 1），不崩溃。
- `src/systems/fog/FogOfWarSystem.save.test.js`：
  - 旧档无 `fogOfWar` 字段恢复后当前 region `isExplored` 全 true 且不发射任何 `areaFirstExplored`。
  - 新档部分探索 → `serializeState` → 模拟读档 `restoreState` → 已探索集合完全一致，`completedAreaIds` 恢复且不补发事件。
  - 尺寸不一致的旧 region 记录降级为全 1 并保留读档流程不抛错。

### 验收口径
- 未开启迷雾时系统短路，不创建网格；旧档恢复默认全探索；存档往返数据无损；逻辑层文件无 `document`/`canvas` 引用。

---

## M1：模块 B 视觉与信息层（局部三态雾渲染、穿透标记、小地图接入与显式门控）（✅ 已完成编码，测试未运行）

- **目标**：在测试场景配置 `fogOfWar: { enabled: true, mode: 'visual' }` 即可看到完整三态迷雾效果，未探索区黑雾盖住地形与敌人，已探索暗区只露地形不露活敌，小地图同步盖雾且隐藏暗区红点，任务金色光圈穿透常显。`mode: 'visual'` 不启用 AI 索敌守卫与伏兵特殊显形，战斗逻辑保持原样。
- **前置依赖**：M0 完成。注意 `EntityRenderer2D.js`、`SceneGameplaySystemAssembler.js` 的并行脏文件检查。

### 交付文件
- **新增**：
  - `src/rendering/FogOfWarRenderer.js`（离屏 `cols×rows` canvas + 复用 `ImageData`，按 `displayRevision` 刷像素，9 参 `drawImage` 外扩 1 格源矩形与世界矩形绘制）
- **修改**：
  - `src/core/scene/SceneRenderPipeline.js`：
    - `WORLD_PHASE_NAMES`（L23-26）追加 `'renderFogOfWar'`；默认 `worldLayers`（L97-103）末尾追加 `_renderFogOfWar`。
    - `_renderFogOfWar` 内画雾布 + `_renderFogPiercingMarkers`（任务追踪金圈补画；已激活传送点按 `teleportMarkerPierce` 且非 `isCombatActive` 战斗抑制状态补画）。
    - `_isEntityVisible`（L802 定义，L474 调用）接入 `isEnemyEntityRenderable`（非敌对阵营/无位置保持原逻辑）。尸体、任务 NPC 按 `02` §4.1 口径处理。
    - 屏幕层 `_renderGlowHalos`（L122）、`skillEffects`（L123）、`combatEffects`（L125）、`floatingTextManager`（L126）及 L1074 telegraph 处按 `02` §4.1 加显式锚点/来源可见性门控（玩家自身相关豁免）。
  - `src/ui/Minimap.js`：
    - 注入 `fogOfWarProvider`；`_computeRenderSignature`（L586）混入 `visionRevision`；离屏重绘段在底图后叠雾布，在 `enemyMarkers`/`npcPositions` 绘制循环按 `02` §6 过滤，`taskMarkers` 不过滤；确认展开态走同一离屏缓存路径。
  - `SceneGameplaySystemAssembler.js` 或场景帧更新装配处：创建/挂载 `FogOfWarSystem` 与 `FogOfWarRenderer` 实例，接入场景逻辑帧 `update(dt)`（对齐 `WeatherSystem` 在场景更新循环里的接入方式），`minimap` 与实体血条/名字独立绘制处通过 `context.systems.fogOfWar` 获取查询入口。
  - 独立血条/名字绘制文件（`EntityRenderer2D.js` / `SceneHudUpdater.js` / `CombatPresentation.js`，**先 Grep 血条与名字实际绘制循环再精准改一处**，避开并行修改的非相关函数块）。

### 测试用例设计（编写落盘，**不自动执行**）
- `src/rendering/FogOfWarRenderer.test.js`（mock `ctx` 与最小 canvas stub）：
  - 静止且 `displayRevision` 未变时不调用 `putImageData`；`displayRevision` 变化时才重写像素。
  - `drawWorldFog` 每帧仅调用 **1 次** `drawImage`，源矩形正确外扩 1 格并 clamp 到 `[0, cols/rows]`，目标世界矩形与源格对齐；`ctx.filter` 从未被设置、`globalCompositeOperation` 始终为默认 `source-over`。
  - `viewBounds` 完全在网格外时走纯色兜底不越界。
- 实体与特效门控纯逻辑测试（可对 `_isEntityVisible` 用假 scene/pipeline 实例测）：
  - `mode: 'visual'` 下 `visible` 格敌人通过、已探索不可见格敌人被剔除、主角与己方单位恒通过、NPC/任务光圈豁免项正确。
- 小地图过滤逻辑测试（若已有 `Minimap.test.js` 则增量追加用例，不覆盖原测试）：
  - `hostile` 且 `!isVisible` 的红点不画，`self`/`ally` 常画，`taskMarkers` 在未探索区仍画；`visionRevision` 不变时缓存签名不变。

### 验收口径
- `mode` 为 `'off'`（默认）时主画面与小地图完全保持原样；切 `'visual'` 后三态雾清晰、柔边自然、拉缩放/平移相机不漏雾；任务光圈与传送点穿透规则生效。

---

## M2：模块 B 战术规则层（伏兵暴露显形与敌方被动索敌视野守卫）（✅ 已完成编码，测试未运行）

- **目标**：在 `mode: 'tactical'` 下让伏兵真正「藏于林、露于近」，解除埋伏当帧亮出，黑雾外敌人不能远程白嫖玩家；`off`/`visual` 下保持零 AI 改动。
- **前置依赖**：M1 完成。
- **M2 遗留问题（单独记录，未混入本次改动）**：
  1. 既有 `example/sanguo_zhangjiao/systems/S02ArmyCommandFlow.js` 的 `_issueAmbush` 调用 `host._countSceneTrees()`，而 `S02ArmyRescueFlow._countSceneTrees` 又委托回 `this.armyOrderCommands._countSceneTrees(...)`（即 `S02ArmyCommandFlow` 实例上不存在的方法），旧链直接调用会抛 TypeError。这属于既有伏兵指令链问题，未在本次 M2 擅自改动；`FogOfWarSystem` 的 `isForestAt` 不依赖该链，改由 `createSceneForestAtQuery` 从场景 `terrain.decorations` 树木（`swayTree`/树木命名）与 `treeCoverPoints`/`scene.isForestAt` 覆盖钩子构建。
  2. 敌方普通野怪若不在 `ArmyCommandSystem.units` 名册内但带 `commandState.stance === 'ambush'`，其受击/近身解除埋伏仍遵循原 `ArmyCommandSystem` 注册范围；一旦原系统触发 `releaseAmbush` → `onAmbushReleased`，迷雾链式回调必定当帧刷新并写入 6 逻辑秒防闪烁窗口。

### 交付文件
- **修改**：
  - `src/systems/fog/FogOfWarSystem.js`（实现完整的 `isEnemyEntityRenderable` 伏兵分支、临时「已被惊动」标记、树林系数查询钩子 `isForestAt` 注入、`isEnemyUnitPerceivable` 简化对称公式）
  - `src/systems/ArmyCommandSystem.js` 或场景装配器（核对 `applyAmbush` 写入的 `stance` 字段与 `group.hidden` 计算源；用链式包裹接入 `onAmbushReleased`（L587）触发 `requestImmediateRefresh` 与「已被惊动」标记，保留原回调逻辑）
  - 敌方 AI 被动索敌入口文件（**M2 开工先 Grep 定位敌方搜寻 `player` / 己方单位的循环**，确认只在敌方对非己方目标索敌处挂 `isEnemyUnitPerceivable` 守卫，不动玩家主动选目标）
- **配置**：`01` 文档 `local.ambushRevealFactorOpen` / `ambushRevealFactorForest` 参数已在 M0 配置契约中，本步接入判定。

### 测试用例设计（编写落盘，**不自动执行**）
- `src/systems/fog/FogOfWarTactical.test.js`：
  - `tactical` 下树林伏兵在 `0.3 * R` 内显形、`0.3 * R` 外即使处于 `visible` 格也隐藏；空地伏兵按 `0.55 * R` 判定。
  - `visual` / `off` 模式下伏兵与普通敌人一样按 `isVisible` 显形（验证向后兼容）。
  - 模拟 `releaseAmbush` 将 `stance` 改为非 `ambush` 后触发刷新：单位立即按普通敌人显形；刚解除埋伏的「已被惊动」单位在视野内 6 秒窗口内不因贴边闪烁而反复隐身（模拟玩家小步移动）。
  - `isEnemyUnitPerceivable`：暗处攻击者对远处目标返回 false、对 140px 内目标返回 true；攻击方一旦被 `isVisible` 照亮立即恢复索敌（对称无白嫖）。
  - `onAmbushReleased` 链式包裹不吞掉原有回调（原回调计数仍正确 +1）。

### 验收口径
- 战术模式下远距离看树林不暴露伏兵位置与红点，贴近搜索到暴露圈才显形；伏兵一受击/接敌解除埋伏即现形开打；暗处弓兵不隔雾超远狙击，玩家照亮敌人后敌人立即正常反击。

---

## M3：模块 C 战略大地图情报迷雾（墨雾 + 情报快照 + 路线/粮道/详情/鹰眼/命中收口）（✅ 已完成编码，测试未运行）

- **目标**：世界大地图 `WorldMapPanel` 未探索区盖墨雾、探索后常显山川城池与通行色底图；非己方野外军团按 `live → snapshot → hidden` 呈现；敌军路线虚线、实时粮道线、「伏兵 N 隐匿」与实时粮道库存彻底收口；残影不可被 `attack` 锁定；己方部队、逻辑遭遇与固定城攻坚令完全不受限。
- **前置依赖**：M0 的 `explored` 与 `FogOfWarSystem` 已完成（M3 按里程碑串行规则在 M2 之后执行，但不依赖 M2 战斗守卫代码）。

### 交付文件
- **修改**：
  - `src/systems/fog/FogOfWarSystem.js`：增加战略情报视野源收集（5Hz）、`ArmyIntelSnapshot` Map 生命周期维护、`getStrategicMarkerView(army, playerFactionId)` 状态机、`elapsed` 逻辑时钟随 `update(dt)` 推进（暂停不走）、情报快照的 `serializeState/restoreState` 与 `enemySpotted` 内部跳变沿检测接口（事件发射动作留到 M4 或内部钩子预留——**为避免 M3 提前动 `TriggerCatalog` 造成跨里程碑交叉，`enemySpotted` 的事件发射统一在 M4 接**，M3 只把 `ArmyIntelSnapshot` 状态机与对外查询做完）。
  - `src/ui/WorldMapPanel.js`：
    - `_refreshArmies`（L1145-1185）附加 `_fogView` 预计算视图（**不改 `marker.x/y`**），追加非 `live` 非己方选中项自动清理与单次提示（复用 L1180-1184 重置字段）。
    - 点选/候选/点击目标解析段（L318、L1222、L1354、L2049 等按实读确认）过滤非 `live` 非己方军团；右键/指令输入对非 `live` 活体敌军不生成 `attack`（固定城池不受影响）。
  - `src/ui/WorldMapRenderer.js`：
    - 新增战略墨雾离屏 canvas（按 `exploredRevision` 更新）并在底图之后、所有路线与图标之前一次 `drawImage`。
    - 未探索静态站点不画图标/名称（站点绘制处加 `isExplored` 守卫，`strategic.enabled=false` 恒 true）。
    - **四处 `_armies` 循环**（`_renderArmyRoutes` L556、`_renderSupplyLanes` L595、`_renderArmyFlags` L635、鹰眼军团点 L1038）按 `03` §4.2 表逐一改造。
    - 详情卡 `L273-295` 按 `03` §5.2 表脱敏（`showEnemyHiddenCount` 默认 false、快照兵力 `~` 前缀、非 live 隐藏实时粮道状态与天数）。
    - 鹰眼小地图底图后叠墨雾，未探索站点不画。
  - `src/ui/WorldMapHitTest.js`（若命中过滤适合放这里，用可选参数保证旧测试不传参行为不变）。
  - 玩家军令 UI 输入侧（若 `attack` 菜单项生成在 `WorldMapCommandController.js` / `ArmyCommandWheel.js` / `SceneArmyCommandInputFlow.js` 中——先读代码定位，且注意 `SceneArmyCommandInputFlow.js` 与 `ArmyCommandWheel.js` 是并行脏文件，最小化改动）。

### 测试用例设计（编写落盘，**不自动执行**）
- `src/systems/fog/FogOfWarStrategic.test.js`：
  - `live` 时坐标与兵力实时跟随 `army`；脱离战略视野后变 `snapshot` 且坐标冻结在最后已知点；超过 `intelFreshSeconds` 置 `isStale=true`；超过 `intelStaleSeconds` 变 `hidden`。
  - 从未被侦察到的敌军初始即 `hidden`；旧档默认全 `explored` 但快照为空时野外敌军初始 `hidden`、靠近战略视野源后变 `live`。
  - 快照点位于未探索区时强制 `hidden`；暂停（`update` 不调用）时 `elapsed` 不前进、快照不变老。
  - 情报快照存档存 `ageSeconds`，恢复后倒计时续算正确（不受系统时钟基准影响）。
- `WorldMap` 情报投影测试（面板视图模型与渲染 mock ctx）：
  - 残影绘制坐标取 `view.x/y` 而非实时 `army.x/y`；残影不画 `route`、不画 `supplyLane` 线、不显示 `伏兵 N 隐匿`。
  - 已探索区墨雾像素 alpha 全为 0（通行色底图不受污染）；未探索站点图标不绘制，探索后绘制且归属色实时更新。
  - `snapshot`/`hidden` 非己方军团不被点选命中；原选中敌军从 `live` 变为 `snapshot` 时自动移出 `_selection` 且只提示一次；`attack` 菜单项对残影不生成、对固定城池正常生成。

### 验收口径
- 大地图未探索区山川大势隐约可见，探索后通行色清晰；敌军只能被「看见」在侦察范围内，离开后留「约数兵力」灰旗残影，超时消失；己方军团与攻打已知城池体验与现状一致；无圈扇、无新军令弹窗。

---

## M4：任务触发器接入（`fogOfWar.command` + 两个事件）、Debug 热键与示例场景灰度配置（✅ 已完成编码，测试未运行）

- **目标**：策划可通过触发器表单完整编排迷雾揭开/限时侦察/模式切换，并监听「首次探索命名区域」与「军团进入情报视野」事件驱动任务、对话、教程；提供不污染存档的 `F9` 调试开关；在测试/野外示例区域安全灰度开启，不冲击 S02 主线教程。
- **前置依赖**：M0~M3 全部完成。

### 交付文件
- **修改**：
  - `src/systems/TriggerActions.js`：`DEFAULT_TRIGGER_ACTION_IDS`（L54-63）加 `'fogOfWar.command'`；`registerDefaultActions` 注册处理函数（委托给 `FogOfWarSystem.executeCommand(p, ctx)` 或薄 switch；当 `params.waitForCompletion === true` 时返回 `Promise`，否则立即返回 `true`/`false`）。
  - `src/systems/TriggerCatalog.js`：
    - 动作：`CORE_ACTION_PARAMS['fogOfWar.command']`（注意 `setMode` 用 `fogMode` 参数名避免与 `revealArea.mode` 冲突）+ `STANDARD_ACTION_LABELS`（或对齐 `scenario.command` 所在的目录注册段）补齐目录项。
    - 事件：在 `CORE_EVENT_PARAMS`、`CORE_EVENT_IDENTITIES`、`EVENT_SOURCES`、`CORE_EVENTS` **四表同步登记** `fogOfWar.areaFirstExplored` 与 `fogOfWar.enemySpotted`（字段与 required 见 `04` §2）。
  - `src/systems/fog/FogOfWarSystem.js`：实现 `executeCommand` 全部 6 种 `operation`、动作 Promise 计时器与场景销毁清理、两个事件的实际发射（区域检查仅扫未完成 `exploreAreas` 且先发后写保护——先写 `completedAreaIds` 再发事件；`enemySpotted` 冷却 Map 管理）。
  - `src/core/DebugTools.js`：接入 `F9` 循环切换 `normal → allExplored → off → normal`（仅 `this.enabled` 时生效），更新 L113 日志与 L293 快捷键说明文本（写明 F3-F9），`allExplored` 只改运行时渲染 override **绝不写 `explored` 持久数组与 `completedAreaIds`**。
  - 编辑器相关 catalog 快照/测试清单若存在硬编码动作数量或事件枚举清单（M4 实现时 Grep `'panorama.command'` 全仓库测试，找出所有列出内置动作/事件 ID 的断言文件），同步把新 ID 补进测试预期——**不通过修改生产逻辑去迎合漏改，而是把新契约如实登记**。
  - **示例灰度配置（保守原则）**：
    - 在 `example/sanguo_zhangjiao` 中**不修改 S02 主线施粥招兵/大旗教程的现有触发逻辑与 `triggers.json` 并行脏块**（`triggers.json` 当前就是并行脏文件！）。
    - 优先选择一个独立野外测试/支线场景或独立的区域配置示例，配置 `fogOfWar: { enabled: true, mode: 'tactical' }` 与 1~2 个 `exploreAreas` 命名探索区域 + 对应 `areaFirstExplored` 触发器示例（配对话提示与 `fogOfWar.command` 揭开敌营外围地形演示）。
    - 若要接入 S02 主线或现有 `triggers.json`，先 `git diff example/sanguo_zhangjiao/project/triggers.json` 确认并行改动块，只在无冲突的新增条目处追加；若无法避开交错 hunk，单独向用户报告由用户决定挂载点，不强行覆盖他人改动。

### 测试用例设计（编写落盘，**不自动执行**）
- `src/systems/fog/FogOfWarCommand.test.js`：
  - `revealArea` `explored` 与 `reveal` 两种模式区别（后者期间连 `ambush` 伏兵也显形，到期 `visible` 收回但 `explored` 保留；`explored` 期间伏兵不额外暴露）。
  - `waitForCompletion: false`（默认）立即返回 true 且后台到期移除临时源；`waitForCompletion: true` 返回 Promise，在到期前不 resolve、到期后 resolve(true)；场景销毁清理悬挂 Promise 并 resolve。
  - `addTempViewer` 跟随实体与手动 `removeTempViewer`（幂等）；`setGlobalReveal` 默认不污染 `explored` 持久位，`writeExplored: true` 才写；`setMode` 在场景重进后恢复默认；`resetExplored` 清理对应 region 的 `completedAreaIds`。
  - 参数缺 `radius` 或 `radius <= 0` 返回 false。
- `src/systems/fog/FogOfWarEvents.test.js`：
  - 踏入 `exploreAreas` 圆内第一格即触发一次 `areaFirstExplored`（带正确 `areaId/regionId/x/y`），继续深入同区域不再发；读档后不再发；`resetExplored` 后可再次触发。
  - 未配置在 `exploreAreas` 的普通格子探索不发事件。
  - `enemySpotted` 只在 `hidden/snapshot → live` 边沿触发，持续 `live` 不发，`spotCooldownSeconds` 内来回进出不重发。
- `TriggerCatalog` 与 `CandidateRuleValidator` 测试：
  - 新动作与两事件在四表中齐全、`paramsSchema` 合法、`fogMode` 与 `mode` 枚举互不污染。
  - `CandidateRuleValidator` 对未配置 `fogOfWar` 的候选零报错，对非法 `mode` / 重复 `exploreAreas.id` 正确返回校验错误码。

### 验收口径
- 策划不碰代码即可在触发器里配「踏入指定山谷（`areaId`）→ 弹对话 → 限时照亮敌营 X 秒（结束后变暗色已探索地貌）→ 后续任务节点」完整链路；`F9` 三档切换即时生效且绝不污染存档探索记录。

---

## 附：新会话接手速查锚点

- **当前状态**：方案已记录（`spec.md` + `01`~`04` + `tasks.md`），用户明确「先记录方案，先不要编码」。**停在文档阶段，等待用户下达开工指令。**
- **用户拍板项**：做 **B + C**（D1）；先记录不编码。
- **按推荐值预填、用户未单独拍板的项**（若用户后续改口，优先改 `spec.md` D 表与对应配置默认值）：
  - D3：已探索不可见区不显示活体敌人与残影，任务目标穿透。
  - D4：普通士兵不提供局部独立视野（视野源 = 主角 + 大旗 + 友方静态建筑 + 临时源）。
- **开工第一步**：用户说开始实现后，从 **M0** 做起 → 先 `git status --short` 查脏文件 → 先 Grep 确认 `SaveStorageCore.js` 字段白名单与 `game.project.json` 的 `system` 容器现状 → 只改 M0 范围文件 → 写代码与测试文件但**不运行测试、不 commit** → 短回报。
