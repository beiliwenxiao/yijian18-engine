<!--
/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-26
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/
-->

# 游戏程序审查与优化方案（2026-12-26）

> 状态：审查完成（两轮，共 27 项），按 B0→B1→B2→B3 分步执行
> 原则：执行效率优先；不自动 commit、不主动跑测试（沿用项目规则）；每批改动以 Read/Grep 自查
> 范围：`src/` 引擎框架、`example/sanguo_zhangjiao/` 示例游戏、`editor/`、构建配置与文档

---

## 一、决策记录（推进前拍板）

| # | 决策点 | 最终取值 | 理由 |
|---|---|---|---|
| D1 | 军令「运输」占位 | **解禁军团面板入口**：`ARMY_STRATEGIC_COMMANDS.transport` 去掉 `disabled`，走既有 `S02ArmyRescueFlow._issueArmyCommand('transport')` 打开营地运输调度页；**大地图指令环暂不列出运输**（地图环无目标点选 UX，直接下发 `unit.order` 会报 `transportTargetRequired`） | `armyOrders.orders` 数据、`SceneArmyOrderFlow._executeTransport`、`requestCampManualTransport` 均已就绪，只差 UI 入口 |
| D2 | 政令「工坊器械」占位 | **移除占位行与执行分支**；扩展记录保留在 `15-command-input-simplification.md` §8.6 / M15-7 | 本期不做（spec 明确），置灰按钮对玩家只有困惑 |
| D3 | 战斗身份 `support` | **以 M6 v4.4 定稿为准：仅 `takeover` 受理将令**（`support` / `observe` 一律无将令）；`BattleEntryService` 三身份不受影响。只修正 `ArmyOrderSystem` 的 `TODO(M6)` 过期注释 | M6 任务表 §E6 已写明「support 身份不放开将令」；原 TODO 注释与定稿矛盾，会被误读为遗漏 |
| D4 | `battleWin` / `battleLose` 空壳 | **保留内置契约**（`DEFAULT_TRIGGER_ACTION_IDS` / `TriggerCatalog` / 领域模型已登记），不删除；修正「待实现」误导注释，标注为旧战斗目标兼容动作（当前 Demo 数据未引用、无消费方），新内容改用 `battle.command` / 战报 | 删除会牵动领域模型与契约校验，收益低风险高 |
| D5 | 军饷与铜钱同账本 | **保留合并逻辑**：本作 `currency.copper` 的 `ledgerLabel` 即「军饷」，是同一账本。代码默认值对齐为 `armyPayPerMerit=50`、`armyPayItemId='currency.copper'`；示例数据移除冗余 `armyPayPerMerit/armyPayItemId` 键 | 原数据两键与 `copperPerMerit=50/currency.copper` 重复，且代码默认 10/`currency.army_pay` 与示例不一致 |
| D6 | 热路径三项（21~23） | **节流 + 复用**，不改可见行为：`syncArmies`/`_applyOrderStances` 200ms 节流（首帧立即执行）；`ArmyCommandSystem` 复用 Map、`_marchUnits` 单数组循环 | 保持行为等价的同时消除每帧全场景扫描与多次数组分配 |
| D7 | 提交与测试 | 不自动 commit；不主动运行 vitest/build/浏览器验证；改动后仅静态自查 | 项目规则 |

---

## 二、审查结论总表（27 项）

### B0 立即修正（低风险）

- [x] **6. 生产构建漏 5 个编辑器页面** — `vite.config.js` `rollupOptions.input` 已补 `quest-editor / storyline-editor / tutorial-editor / transaction-editor / world-logic-editor`
- [x] **9. 用户可见占位文案** — `LegionPanel.js` 空态改为 `背包中没有可处置的主将大旗（战旗）。`
- [x] **18. 军饷配置歧义** — 按 D5：`MilitaryMeritSystem` 默认对齐 50 / `currency.copper`；`SceneGameplaySystemAssembler` 兜底 itemId 对齐；`game.project.json.militaryMerit.exchange` 删冗余 `armyPayPerMerit`、`armyPayItemId`
- [x] **19. 军令口径过期** — `ArmyOrderSystem.js` 头部改为「军令（一级 4 项 + 出征二级 6 项）」；`ArmyProject` / `ArmyOrderSystem` 运输注释同步
- [x] **17. 文档漂移** — `README.md` 渲染模式说明与主 Demo 实际入口对齐、v0.0.6 亮点补 12 月新增；`START_HERE.md` 按现存入口重写；根门户 `openDemo` 去掉无效的 `mode=auto` 参数与 `setMode`
- [x] **21. `syncArmies` 每帧全场景扫描** — `SceneArmyOrderFlow.update` 按 200ms 节流（累加器初值=间隔，首帧必同步）；`syncArmies()` 直接调用语义不变
- [x] **22. `_applyOrderStances` 每帧遍历+拷贝** — 并入同一节流；改用 `system.states.values()` 直接迭代；`_campVirtualNodes.keys()` 直接迭代避免展开拷贝
- [x] **23. `ArmyCommandSystem` 每帧分配** — `_squadTargetCache` 复用 `.clear()`；`_marchUnits()` 改为单数组 for 循环（去掉 `[...]/.filter/.map` 三份数组）

### B1 接通 / 清理占位

- [x] **1. 军令「运输」解禁** — 按 D1：`ArmyProject.js` 去掉 `disabled: true`；`WorldMapPanel._ringTabs()` 过滤 `transport`；同步 `WorldMapPanel` / `LegionPanel` / `S02ArmyRescueFlow` / `ArmyOrderSystem` 注释
- [x] **2. `support` 身份口径** — 按 D3：`ArmyOrderSystem` 头部与 `ARMY_BATTLE_ORDERS` 注释改为 M6 v4.4 定稿口径（仅 takeover 受理将令）；旧 TODO(M6) 误导注释已删除（2026-12-27 核对代码确认，修正此前「不删」误记）
- [x] **3. 工坊器械占位** — 按 D2：`S02ArmyRescueFlow.getDecreeSnapshot()` 移除 `siegeWorkshop` 行与 `executeDecreeAction` 分支；`CampBuildPanel` 注释同步
- [x] **4. `battleWin` / `battleLose` 空壳** — 按 D4：修正 `TriggerActions.js` 顶部与动作段注释，不改契约与实现
- [x] **5. spec 遗留待办与验收欠账** — 本方案文档记录遗留项；`m3/m4/m5 tasks.md` 不动历史勾选，本文件作为跟踪锚点

### B2 测试与事务补强

- [x] **24. 军功 / 战报补单测** — 新增 `src/systems/MilitaryMeritSystem.test.js`（结算基准/档位/scale/败退/报表口径、幂等、单向兑换与失败不扣款、个人无限购、军队等级+批次限量、献旗/售旗与幂等、serialize/restore、纯函数）与 `src/systems/BattleReportSystem.test.js`（时长/id/摘要纯函数、战略会话里程碑与 meritMetrics 累计、onFinalized 落库前回调与异常隔离、伤亡与侧栏更新、即时战报击杀分档与换代、周期判定、reportRefs、存储失败容错）
- [x] **25. 军功发奖事务口径** — 实现为「先全量静态预校验（类型/参数/物品定义/召唤类必须末位）+ 已发资源/物品/营地库存回滚」；残余：同一召唤 grant 多件发放中途失败时已生成项无通用回收接口（当前数据单件单发，未暴露），注释已说明
- [x] **26. 营地库存 operationId 确定性** — `purchase→applyGrants` 透传 `operationId`；`_applyMeritGrants` 内营地加/回滚 operationId 改为 `${opBase}:camp:${key}:add|rollback`，移除 `Date.now()/Math.random()`
- [x] **16. 测试运行器收口** — `package.json` 新增 `test:all`（`vitest run` + 3 个 node:test 文件）；历史套件不迁移

### B3 结构拆分与治理（按文件族逐个，需单独立项）

- [x] **10. `SceneGameplaySystemAssembler` 拆分（首批完成）** — 已拆出 4 个 Flow（装配器由约 5167 行降至 4398 行，只保留 create→inject→dispose 与既有命令编排）：① `SceneBanditLairFlow`（守军补员 / 日切劫掠 / 劫掠结算 / 剿灭奖励 / 野外盗匪小队，10 例单测）；② `SceneMilitaryMeritFlow`（merit.* 命令 / executeMilitaryMeritCommand / 兑换与战旗 / applyGrants 发放与回滚，9 例单测）；③ `SceneConvoyFlow`（convoy.* 命令 / army.escortConvoy 闭环 / 押运到达检测 / 载具生成与落点校验，5 例单测）；④ `SceneCampLogisticsFlow`（军营易失容器同步与解析 / camp.register / camp.transfer，3 例单测）。残余：configureSharedSystems 内仍内联遭遇/围城/押送等业务回调，后续可按同范式继续拆
- [x] **11. `CombatSystem` 拆分（首批完成）** — 已拆出 2 个模块：① 表现层 `CombatPresentation`（render / 技能范围指示器与形状绘制 / Boss 预警 / 伤害飘字生成与渲染 / 目标高亮与目标框 / 战场态势 / 爆炸·切割·武器特效 / 受击闪烁与动作 / worldToScreen，966 行，7 例单测）；② 技能效果求解 `CombatSkillResolver`（applySkillEffects / applyAOESkillEffects / applyAOEDamage / resolveSkillAoeOptions / applyLinearPathDamage / applyFlamePalmDamage / calculateSkillDamage，556 行，12 例单测）。`CombatSystem` 保留同名薄委托兼容既有调用方与外部 spy。③ 伤害落地与死亡结算已抽离（2026-12-27 方向一 C）：新增 `src/systems/CombatDamageResolver.js`（约 600 行，18 个方法：`_applyBuildingDamage` / `applyDamage`（含 finalize/rollback 延迟闭包）/ `triggerDeathEffect` / `checkDeath` / `handleDeath` / `spawnLoot` / `generateLoot` / `_retainCorpse` / `handlePlayerDeath` / `revivePlayer` / `removeDeadEntity` / `getDeadEntities` / `getAliveEntities` / `_noteMeritKill` / `_noteCommanderSlain` / `_notifyKill` 及回调 setter，怒气常量与共享 `fxRng` 由本模块导出），`CombatSystem` 由 3349 行降至 2850 行。④ 目标选择与查询已抽离（2026-12-27 方向一 C 续批）：新增 `src/systems/CombatTargetSelector.js`（305 行，9 个方法：`handleTargetSelection` / `findEnemyAtPosition` / `selectTarget` / `clearTarget` / `getSelectedTarget` / `autoSelectNearestEnemy` / `isInRange` / `isTargetDead` / `findNearestEnemy`），`CombatSystem` 进一步降至约 2651 行。⑤ 普攻执行与武器碰撞已抽离（2026-12-27 续批）：新增 `CombatAttackResolver`（普攻出手/弹药消耗/受击后仰/突进扑击位移/击飞弹道/扑击击退/普攻文案，474 行；共享常量 `FACING_VECTORS` / `DEFAULT_FACING` / `RAGE_START` 由此导出）与 `CombatWeaponCollision`（武器挥砍碰撞检测/刀尖位置/碰撞击退，286 行），`CombatSystem` 进一步降至约 2063 行（累计较拆分前 4741 行减负约 2680 行、降幅约 56%）。`CombatSystem` 至此已完成表现、技能效果求解、伤害与死亡掉落、目标选择、普攻与武器碰撞六层拆分；剩余主体为技能施放入口（`handleSkillInput` / `tryUseSkill*`）、冷却与护盾/狂暴等被动辅助、大战场与士气 AI（耦合较高，后续再拆需先出专项方案）
- [x] **12. `WorldMapPanel` 4263 行 + 军令目录单一配置（首批完成）** — ① 新增军令目录单一配置 `src/systems/ArmyCommandCatalog.js`（key / 中文名 / 开放 / requiresTarget / executor / persistent / targeting / mapRing / stance / hint + 拒绝码提示表）：`ArmyOrderSystem.ARMY_ORDER_TYPES` 与 `DEFAULT_ARMY_ORDER_CONFIG.orders`、`ArmyProject.ARMY_STRATEGIC_COMMANDS` / `ARMY_EXPEDITION_COMMANDS`、`WorldMapPanel` 指令环页签与多选条按钮标签/失败文案、`S02ArmyRescueFlow._issueArmyCommand` 的中文名/目标点选判定/屏显提示全部由目录派生；大地图不列运输改为目录 `mapRing:false` 标记；配 `ArmyCommandCatalog.test.js`。② 世界地图分层首批：命中判定纯函数层 `src/ui/WorldMapHitTest.js`（顶栏按钮/底栏/多选条/抽屉/小地图/浮层/遭遇/最近标记）与指令环/多选条展示定义+动作解析 `src/ui/WorldMapCommandController.js`（`buildWorldMapRingTabs` / `buildWorldMapExpeditionTabs` / `resolveRingHitAction` / `buildSelectionBarButtons` / `buildBatchOrderPayload`），`WorldMapPanel` 原方法保留薄委托；配 `WorldMapHitTest.test.js`、`WorldMapCommandController.test.js`。③ 绘制层已抽离（2026-12-27 方向一 A）：新增 `src/ui/WorldMapRenderer.js`（承接 `render`、`_renderMap`、`_renderDrawer`、`_renderMinimap`、`_renderBottomBar`、`_renderSelectionBar`、`_renderCommandRing` 等 31 个 canvas 绘制方法及专属绘制常量，共享常量 `PAD`/`HEADER_H`/`DEPLOY_SLOT_LABELS` 由本模块导出），`WorldMapPanel` 仅保留状态/布局/输入/数据逻辑与 31 个同名薄委托（4437 → 约 2330 行）。后续如需继续，可把布局几何/输入流与状态逻辑进一步解耦
- [ ] **13. Demo 单体拆分（进行中，`S02ArmyRescueCoordinator` 两批共 4 模块完成）** — ① 首批（2026-12-27）：`S02ZhangjiaoRetinue`（张角随从实体/装备/技能装配，3 方法）与 `S02GeneralRosterFlow`（将领名册/招募实体补生成/附体切换，6 方法）；② 次批（2026-12-27）：`S02CampDecreeProduction`（政令面板快照/执行分发/军备与骑兵训练/征兵，19 方法，736 行，军令目录 `ArmyCommandCatalog` 与军备常量同源保留）与 `S02ArmyCommandFlow`（军令下达 `_issueArmyCommand`/行军 `marchArmy`/扎营 `campArmy`/伏击与游斗姿态，16 方法，564 行）。全部状态字段留宿主、原类保留同名薄委托（含 `_` 私有方法以兼容 `s02ZhangjiaoSkills.test.js` / `s02ArmyPossession.test.js`），`S02ArmyRescueFlow.js` 由 3673 行降至约 2166 行（累计减负约 41%）。剩余后续：S02 残余伤病救援/粮草补给/剧情任务编排（可再评估是否继续切）；③ `CampFoundationFlow` 首族「升级与粮草运输」已拆出（2026-12-27）：新增 `CampUpgradeTransportFlow`（31 方法，约 1038 行，承接升级蓝图注册表/费用与紧急升级/升级申请/等级演出与蓝图实例对账/剧情等级同步/自动运输路线持久化与推进/手动运输与劫掠提示），状态字段全留宿主、31 个薄委托原类齐全（含 `_` 私有方法与 async 签名），`CampFoundationFlow.js` 由 4966 行降至约 4099 行。剩余后续：④ `CampFoundationFlow` 第二族「栅栏与城门工事」已拆出（2026-12-27）：新增 `CampFenceFortificationFlow`（42 方法，约 987 行，承接样式/形状/默认门边/成圈铺设、实体与碰撞体注册同步、寻路绕行缓存、城门开关与主门位置、调整交互与草稿顶点、破口修复与损毁防御处理），42 个薄委托原类齐全，共享 `cloneData` 与 `FENCE_NAV_ROUTE_BUDGET_PER_FRAME` 由新模块导出，`CampFoundationFlow.js` 进一步降至约 3334 行（累计较 4967 行减负约 1630 行、33%）。⑤ `CampFoundationFlow` 第三族「营址放置与预览绘制」已拆出（2026-12-27）：新增 `CampSitePlacementFlow`（28 个搬迁方法 + 门向选边辅助，约 1073 行，承接建造模式确认/取消、选址模板与草稿、环规划/贴合地形/合法性校验、位置输入 `handleWorldInput`、世界叠加与虚影绘制），28 个薄委托原类齐全，`CampFoundationFlow.js` 进一步降至约 2524 行（累计较 4967 行减负约 2440 行、约 49%）。⑥ 扎营选址交互同步改版为「多步骤向导弹窗」（2026-12-27 用户定稿）：第 1 个弹窗贴近下方按钮位置（`CampSitePanel` 默认锚点 320,430）弹出，营型样式与「小/中/大」同时可选（含贴合地形开关），地面实时显示虚影环，左键点击合法地面位置后锁定营心并关闭第 1 步；随后弹出第 2 个弹窗「选择营门位置」（南/东/西/北十字罗盘按钮，地面四周标注方位并高亮当前门向），点选营门方位后弹窗自动消失并直接复用 `confirmCampSite → _confirmCampSite → campArmy` 落营建设到成功（支持 × 取消、第 2 步「上一步」退回第 1 步重选位置、落地受阻自动退回第 1 步）。剩余后续：`CampFoundationFlow` 余下工位仓库与编制门槛族；游戏本体入口 `example/sanguo_zhangjiao/index.html`(2421，非根目录 359 行门户) 内联 JS/CSS 外置
- [x] **14. legacy 清理（标注阶段）** — `AttributePanel` / `EnhancementPanel` / `GuildSystem` 文件头已标 `@legacy`（旧 GameScene / 3D 实验 demo 使用，正式示例未接入）；移入 legacy/ 或删除待单独确认（旧 3D demo 仍引用）
- [x] **15. 仓库卫生** — 已完成（用户批准）：33 个探针/诊断脚本归档到 `scripts/archive/`、`.kiro_old/`（48 个跟踪文件）移除、根目录 `debug-s01-wolf-and-river-jump.md` 移入 `docs/`、`.trae-html-share-packages/` 加入 `.gitignore`（并忽略归档目录新增 `probe-s02-debug*` / `tmp-*`）
- [x] **7. 真实 WebSocket** — `README.md` 增「网络层说明」：`src/network/` 仅 MockWebSocket + 客户端接口预留，`GameEngine` 初始化默认跳过，单机流程不依赖网络
- [x] **8 / 20. 双栈与模式说明** — 已在 B0 文档项处理（README 渲染后端/网络层说明、START_HERE 入口重写、根门户去 `mode=auto`）；引擎入口栈说明以 `domain-model/10-engine.kernel.md` 为准

### 核验通过项（无需整改，记录）

- 18 条任务（S01–S14）场景 / 对话 / 教程 / mapTarget / 奖励物品引用全部可解析
- 军功商店 18 个个人物品 + 11 个军备条目 `itemId` 全部存在于 `library.json`（87 项，id 唯一）
- 59 条对话 `nextNode` / `startNode` 引用完整
- `armyOrders.orders` 的 `transport` 配置齐全（执行器/requiresTarget/executor）
- `triggerCatalog.json` 为项目扩展目录，框架 `TriggerCatalog` 合并内置动作，`giveReward`/`task.command` 不在项目目录属正常

---

## 三、验收口径（按批）

- **B0**：`npm run build` 产物应包含 `rollupOptions.input` 全部 18 个入口 html（`main` + 16 个编辑器相关页 + `domain-model`；本次不代跑构建，仅静态核对 input 列表一致，尚未实际验证打包产物）；文案/配置项替换处用 Grep 复核无旧串残留；性能改动后 `SceneArmyOrderFlow.update(0)` 首帧仍触发 `syncArmies` + `_persist`（测试语义保持）
- **B1**：`ARMY_STRATEGIC_COMMANDS` 运输无 `disabled`；`WorldMapPanel` 指令环 orders 项不含 transport；政令快照行不含 `siegeWorkshop`
- **B2**：新增测试文件存在且覆盖上述路径；`_applyMeritGrants` 无 `Date.now()/Math.random()` 生成的 operationId
- **B3**：逐个文件族拆分，每族独立提交与回归（待排期）

### 验证记录（2026-12-26 · `npm run test:all` 首次全量）

- vitest：273 文件 3249 例，首轮 11 例失败；其中 5 例属新增 `MilitaryMeritSystem.test.js`，暴露真实缺陷：`exchangeMerit / purchase / turnInTrophy / sellTrophy` 幂等重放返回 `{ ok:true, idempotent:true, ...stored }` 被 stored 里的 `idempotent:false` 覆盖 → 已修正为先展开 stored 再置 `idempotent: true`，复跑 `MilitaryMeritSystem.test.js` 15/15 通过
- `BattleReportSystem.test.js` 10/10 通过；`npm run test:node`（3 个 node:test 套件）33/33 通过
- 首轮另外 6 例存量失败（5 个既有测试文件，与本次改动无关）已按现行语义修正并复跑通过（2026-12-26）：
  - `editor/QuestSceneConditionSync.test.js`：S02-revolt-county 已被 `task.s02.rescue` 的 `revoltVictory` mapTarget 引用，不再属 ambient 孤儿；断言改为仅 captain 在 ambient 且 county 进入 links
  - `test/gameEditorDataDrivenArchitecturePreservation.property.test.js`：golden 夹具 `scenarioTriggerIds.S02` 删除已从 S02.json 清除的重复 trigger 项（recruit_yellow / recruit_guard 各一条）
  - `src/ui/LegionPanel.test.js` ×2：面板页签已从 3 个增至 5 个（军团/俘虏/营地/军功/图鉴），焦点索引与页签数断言同步
  - `src/ui/WorldMapPanel.test.js`：网格默认已改为关闭，断言改为默认 false 再验证两次切换
  - `src/core/scene/SceneEntitySelection.test.js`：血条 spy 断言补 `ctx` 首参；boss 夹具的 `isBoss` 改放 `extra` 以实际写入实体（原顶层字段被 makeEntity 丢弃导致类型徽章显示「敌人」）
- **全量复跑通过（2026-12-26）**：`npm run test:all` 退出码 0 —— vitest 273/273 文件、3249/3249 用例全绿（629.31s）；node:test 33/33 通过
- **B3-10 拆分批次单测（定向复跑）**：`SceneBanditLairFlow` 10/10、`SceneMilitaryMeritFlow` 9/9、`SceneConvoyFlow` 5/5、`SceneCampLogisticsFlow` 3/3；`test/sceneGameplaySystemAssembler.wiring.test.js` 6/6 通过
- **B3-11 表现层拆分单测（定向复跑）**：`CombatPresentation` 7/7、`EnemySkillDirector` 22/22、`WolfSkillsCombat` 5/5 通过
- **B3-11 技能效果求解拆分单测（定向复跑）**：`CombatSkillResolver` 12/12、`EnemySkillDirector` 22/22、`WolfSkillsCombat` 5/5 通过

---

## 四、关联文档

- 军需体系总纲：`military-supply-strategy/spec.md`、`tasks.md`、`decisions.md`
- M6 任务表：`military-supply-strategy/m6-implementation/tasks.md`
- 模块 15 命令简化：`military-supply-strategy/15-command-input-simplification.md`（M15-7 工坊器械本期不做）
- 模块 18 军功：`military-supply-strategy/18-military-merit.md`
- 模块 17 战报：`military-supply-strategy/17-battle-report-standards.md`
