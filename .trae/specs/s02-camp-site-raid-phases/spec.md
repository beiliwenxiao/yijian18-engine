# S02 营地选址 + 围剿两阶段 设计规格

> 状态：M1~M5 全量完成（2026-12-12，决策点全部按推荐值拍板，未做测试——按规则等待用户明确要求）
> 需求来源：2026-12-11 用户需求
> 关联：camp-building-plan.md（M1/M2 营建）、military-supply-strategy/10-s02-quest-rework.md
>
> M5 实施记录（任务链文案与收尾）：
> - camp objective 标题 →「到营旗处选定营址扎营（营缘须近水源；第一波战斗后先立营寨）」（[quests.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/quests.json)）；campComplete 事件标题同步。
> - **overnight.done 迁移**：campComplete 不再同帧提交——`_beginDayAssault`（夜袭全灭→天亮）提交 `story.s02.overnight.done`（「当夜已过」=夜袭战全灭），提交链 overnight→nightCleared→phase=day。
> - revolt-win-tip 补「营缘须靠近水源（村中水井或村南小溪）」（[triggers.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/triggers.json)）。
> - raidVictory 目标标题改两阶段口径「夜袭撑过、斩傅燮县兵退却，或兵败转移」。
> - [dialogues.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/dialogues.json) prepare 对话（teach/tip 节点）改选址+两阶段口径；debrief 胜/败两版文案兼容新语义（「傅燮退了/没占到便宜」）无需改。
>
> M4 实施记录（围剿两阶段重构）：
> - **战斗结构**（[S02BattleFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02BattleFlow.js)）：守城号令 → `_enterNight`（setTimePeriod('night') + phase fact）→ 夜袭 500（pool 500/cap 100/死1补1/无 boss，先头 100 placement 一次性入场）→ 池尽 `_beginDayAssault`（setTimePeriod('morning') + nightCleared fact + phase=day + **傅燮+8 护兵开场登场**）→ 决战 1000（pool 1000/cap 100，先头由补员直刷）；**胜利唯一出口=斩傅燮**（D3-A 池尽不判胜——决战池尽傅燮未死时只清 reserve，傅燮与护兵死战）；`_victory` 文案改「县兵退却」口径；`_maybeSpawnBoss`（500 阈值）废弃。
> - **阶段事实**（[commands.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/commands.json)）：`story.s02.raid.phase`（payload.phase 传值 night/day）+ `story.s02.raid.nightCleared`（天亮钩子，策划编排用）；`raid.prepare` 补 `s02RaidPhase:'night'` 初始值。
> - **进度直写**：`_syncRaidProgress`（1s 节流 + 阶段切换 force）把 `s02RaidPhase/s02RaidDefeated/s02RaidBossSpawned` 直写 storyState——补齐旧版缺口（defeated 战斗中从不回写，读档进度恒 0）。
> - **读档恢复**：`resumeRaid` 按 `s02RaidPhase` 重建会话；reserve 公式 `total − defeated`（修复旧版 reserve:0 恢复导致池永不耗尽的隐患）；旧档无 phase → day 决战段迁移（D9-A）；day 段恢复重放 `_spawnBoss`。
> - **文案**（[dialogues.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/dialogues.json)）：raidStart/raidAssist 改夜袭口径（夜袭今夜、傅燮天亮压境）；失败出口双线不对称与 raidAssist 一次选择全程有效均沿用不变。
>
> M3 实施记录：
> - **模板场景**：[TPL-S02-camp.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/scenes/TPL-S02-camp.json)（新）——S02 营寨四组 17 个 placements 迁入（buildings 11 / decor 3 / staff 2 / tent 1，坐标 = 原 −(624,404)，**原点=营地中心**），`meta.campAnchor` 标注宿主锚；20 段固定营栅废弃不迁。sceneType 'camp'，id/group/spawnWhen 全部不变（存档账本零迁移）。
> - **四类编辑器模板**：[scene-templates.json](file:///d:/yijian18-engine/editor/config/scene-templates.json) + tpl_camp/tpl_city/tpl_fortress/tpl_pass（category military，D6-A：不扩展运行时枚举）。
> - **项目登记**：[game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json) + 独立 worldMap 'tpl-camp'（1x1 sceneGrid，S01-C01 同模式——编辑器可编辑、运行时不可达，不进 _scene_order）；[内容策略](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/SanguoZhangjiaoContentPolicy.js) 新增 `TPL-*` 模板场景白名单（数据场景合法类别，不进 previewScenes，currentSceneId/unlockedScenes 仍 strict canonical）。
> - **模板实例化**：[SanguoWorldRuntimeCoordinator](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoWorldRuntimeCoordinator.js) `SCENE_CAMP_TEMPLATES` + `loadCampTemplate`（fetch 预取幂等，D5b-A）+ `mergeSceneTemplatePlacements`（宿主块偏移一次投影拼接，sceneId 标宿主——spawnWhen/组偏移/流式 rebuild 全照常）；[DataDrivenPrologueScene.onProjection](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js) 接线（先 `prepareCampSiteProjection` 注册组偏移再合并——读档 spawnLoadedChunks 早于 update 首帧的时序修正）；模板未就绪 promise resolve 后 `refreshCampTemplateProjection` 重投影兜底。
> - **程序化栅栏**（D4-A）：[CampFoundationFlow._buildCampSiteFence](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js)——扎营落成按选址外形/半径一次成圈（不扣材料、wood、默认南门），walls 事实随圈提交；batch 2（8s 固定营栅）删除；`getCampCenter` 加宿主回退链（读档 position 丢失→authored 锚）；reconcileCampBuild 旧档补圈（camp 已立 fence 缺失→补圈，幂等）。
>
> M2 实施记录：
> - 选址模式：[CampFoundationFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js) `camp-site` 建造模式（start/setDraft/confirm/cancel/snapshot）；合法性=营缘近水源（`waterNearRadius` 默认 120，顶点+边中点采样）+ 覆盖区不入阻挡碰撞；结果按营心缓存；`handleCampCompleted` 把 `site {world, shape, radius, source}` 并入 `storyState.s02Camp.site`。
> - ghost 渲染：虚线轮廓+半透明填充（绿合法/红非法）+ 中心十字/钉住标记 + 水源指示虚线（M1 resolver 的最近点）。
> - 面板：[CampSitePanel.js](file:///d:/yijian18-engine/src/ui/CampSitePanel.js)（新）——外形四选（圆/方/六/八，buildRingVertices 扩展正多边形）+ 尺寸三档（180/220/260）+ 状态行 + 确认/取消；快照逐帧投影，非选址态自动隐藏。
> - **2026-12-23 更新**：营型模板三选（圆形营/方形营/八边营，chips 带形状图标；六边形不再开放）+ 尺寸三档改 540/660/780（营地蓝图规格）；选址 ghost 升级栅栏环段级预览（蓝图 fenceDefaults 材质段长+门数，见 camp-blueprint spec 2.2）。
> - 双入口：① [trg_s02_camp_banner](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/triggers.json) 令旗交互 → `s02.camp.select {source:'banner'}`（固定坐标 army.camp 废弃）；② [S02ArmyRescueFlow](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) 军团指令 camp 分支 → `enterCampSiteSelection({source:'command'})`；确认回调 `_confirmCampSite` 世界→局部归一走 campArmy（契约不变）。
> - 组级偏移（D5c-A 提前落地）：[ScenePlacementRuntime](file:///d:/yijian18-engine/src/core/scene/ScenePlacementRuntime.js) `setGroupOffset(group, delta)` 注册表 + [PlacementSpawner](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js) `groupOffsetResolver` 钩子（selector.offset 显式平移并存）——显式 spawn / 触发器 spawnPlacements / 流式 rebuild 三条路径统一平移；rebuild 落位校验改 `_expectedSpawnPosition`（投影坐标+组偏移）防误判回滚。S02 宿主注册四组（camp-buildings/decor/staff/tent），delta = 选定营心 − authored 锚(624,404)+块偏移；读档 `_reconcileCampSiteOffset` 按 `s02Camp.site` 重放，旧档无 site=原位零回归。
>
> M1 实施记录：
> - [WaterSourceResolver.js](file:///d:/yijian18-engine/src/core/scene/WaterSourceResolver.js)：`fromScene(scene)` 动态扫描 `semanticRole:"water"` shape（与跳跃路径探针同策略，无缓存零失效问题），`distanceTo` / `nearestSource` 返回世界系距离与最近点（按 terrain.worldOffset 投影）；polygon 直取 points，rect/椭圆边界近似；包围盒预剔除。
> - [S02.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/scenes/S02.json) layer_fill 新增两水体（与 S01 河道同口径 `collide:true, walkable:false, jumpBlock:false`）：`S02-well-water` 井口泉眼（(758,410)~(822,450)，营旗东侧征召官以南，井台美术占位待补）、`S02-stream-south` 村南小溪（x300~600, y690~720，避开营门出口通道 x623~733 与官军东西向进攻路径）。
> - 实测设计事实：水面 shape 默认不阻挡（`isCollidable = !!obj.collide`），S01 河道靠 `collide:true` 阻挡——两处水体已带 collide:true（不能走进水里），但离营门/官军路径远，无寻路风险。

## 0. 需求原文归纳

1. **扎营选址**：扎营时玩家选择营地地点，范围要求离水源较近（场景内有水源：河流/小溪/水井/涌泉等；S02 新增一个水井）。
2. **选址交互**：先选营地外形（方形/圆形/多边形等）→ 虚线 + 半透明显示营地大概样子 → 可移动虚线营地 → 移动好后点确认 → 实现扎营效果。
3. **双入口一致**：营旗下交互扎营、军团扎营按钮扎营，都走同一套选址流程。
4. **营地模板**：扎营时的营地模板新建一个「营地」场景类型，方便修改；同时新建 城池、要塞、关隘 三个场景类型模板。
5. **围剿两阶段**：第二波围剿改为——扎营后天黑，500 县兵夜袭；打完 500 县兵后天亮，傅燮带 1000 县兵攻击；傅燮被击败后县兵退却。
6. **当夜 = 夜袭**：扎营后的「当夜」按 500 县兵夜袭来设计（替代原 overnight 瞬时过夜）。
7. **文案修正**：camp objective「指挥全军扎营」描述改为与令旗入口一致。

## 1. 现状勘察结论（实现依赖的事实）

| 项 | 现状 | 落点文件 |
|----|------|----------|
| 选址 ghost 基建 | M2 `fence-place`：外形三选（circle/square/polygon）+ 虚线环预览 + 指针跟随 + 点击确认；`anchor`：半透明底座 ghost + 红绿合法性 | [CampFoundationFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/CampFoundationFlow.js) L119/L1224-L1330 |
| 昼夜系统 | TimeSystem 8 时段 + darknessOpacity 全屏蒙版 + `setTimePeriod` 显式跳转；S02 时间脚本化（S01S02SceneFlow 暂停推进、显式设段） | [TimeSystem.js](file:///d:/yijian18-engine/src/systems/TimeSystem.js) |
| 水源表达 | shape `semanticRole: "water"` + fx 预设 river/waterStill/waterTrail（S01 河道先例）；S02 当前无任何水体 | [S01.json L807](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/scenes/S01.json) |
| 水体碰撞 | `terrain.waterPatches` 恒为空数组（sanguo 未填充），行走/跳跃不撞水面 | Scene1Terrain.js L216 |
| 营地内容 | S02-camp-buildings canonical 放置组（固定坐标 authored in S02.json），spawn 无偏移参数；walls 批次 8 秒后 20 段营栅 | [S02ArmyRescueFlow.js L127-L139](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) |
| 扎营入口 | ① 令旗交互 `S02-zone-camp-banner` → `army.camp(624,404)` 固定坐标；② 军团指令面板 camp 按钮 → 军团质心 | triggers.json L3883 / S02ArmyRescueFlow.js L701 |
| 围剿战斗 | 单阶段：池 1000 / 同屏 100 / 死 1 补 1；累计破 500 傅燮登场（8 护兵）；斩将即停补员余部溃散；池尽亦判胜 | [S02BattleFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02BattleFlow.js) |
| 场景模板 | 编辑器 scene-templates.json 仅 空白/户外/室内/战场；sceneType 仅 worldChunk/standalone | [scene-templates.json](file:///d:/yijian18-engine/editor/config/scene-templates.json) |
| 任务链 camp 目标 | 「指挥全军扎营（第一波战斗后先立营寨）」target story.s02.camp.laid | quests.json L901-L907 |

## 2. 里程碑划分（按依赖顺序）

| 里程碑 | 内容 | 依赖 |
|--------|------|------|
| M1 | 水源体系 + S02 水井 | 无 |
| M2 | 营地选址交互（camp-site 模式） | M1 |
| M3 | 营地模板场景类型 + 城池/要塞/关隘 + 模板实例化 | M2（落地时序衔接） |
| M4 | 围剿两阶段重构（夜袭 500 → 天亮决战 1000+傅燮） | 无（可与 M1~M3 并行） |
| M5 | 任务链文案与收尾 | M2/M3/M4 |

一次只做一个里程碑，完成并通过后再进下一个。

---

## 3. M1 · 水源体系 + S02 水井

### 3.1 水源数据契约

- **shape 水源**：场景图层中 `semanticRole === "water"` 的 shape（沿用 S01 河道先例），fx 预设 river（流动）/ waterStill（静水）负责渲染。
- **放置物水源（水井）**：水井 = 井台 placement（视觉+碰撞）+ 井口小水面 shape（waterStill + semanticRole water）。后续小溪/涌泉均按「shape 或 placement 声明 water 语义」纳入，不需要新类型系统。

### 3.2 水源查询 API（新增 WaterSourceResolver 或并入 SceneTerrainBinding）

- 场景加载时扫描 layers 构建 `waterSources[]`（多边形顶点 + 包围盒），缓存；场景流式替换时重扫（与 `_jumpPathProbe` 同策略，动态读当前 chunk）。
- API：`distanceToWater(point)`（点在水内=0，否则到多边形边界最近距离）、`findNearestWater(point)`（最近水源引用，供 ghost 画指示线）。
- O(N×边数) 逐边点距即可（场景水体数 ≤ 十几个，无需空间索引）。

### 3.3 S02 水井

- `S02-well` placement：井台图（现有资产库检索无井图则先占位/新绘，见决策 D7）+ 碰撞。
- `S02-well-water` shape：小圆/多边形 waterStill + semanticRole water。
- 位置：村落生活区一侧（远离营旗原位与官军入口），具体坐标落实现时定。
- S02 场景可再补一段小溪（决策 D7 选项内定），保证选址有 ≥2 处候选水源区。

### 决策点 D7（水源口径与水井资产）

- **D7a 水源判定**：A) 扫 `semanticRole === "water"`（推荐，S01 先例、编辑器已有语义字段）；B) 场景配置手工 waterSources 数组。
- **D7b 水井图**：A) 新绘井台图；B) 暂用现有道具图占位（推荐先 B 后补美术）。
- **D7c S02 水体数量**：A) 仅水井；B) 水井 + 一段小溪（推荐 B，选址有取舍）。

---

## 4. M2 · 营地选址交互（camp-site 模式）

### 4.1 交互流（双入口同一模式）

```
令旗交互 / 军团指令camp按钮
   → enterCampSiteSelection({armyId, source})     （两个入口收敛到同一模式）
   → 选址面板：外形三选（圆形/方形/正多边形）+ 尺寸档位
   → ghost：虚线外形轮廓 + 半透明填充，随指针移动
       绿 = 合法（近水源/无阻挡/在场景内）
       红 = 非法（附原因 tip：离水源过远 / 压住障碍）
   → 面板「确认扎营」→ campArmy(选中点局部坐标) → 士兵施工（沿用 startConstruction('camp')）
   → 施工完成 armyCampLaid → 按所选外形/半径立栅栏 + 模板内容落地（M3）
   → 面板「取消」/ESC 退出，不落任何事实
```

### 4.2 实现落点

| 项 | 落点 |
|----|------|
| 新 buildMode | CampFoundationFlow `buildMode.kind: 'camp-site'`：{shape, radius, source}；复用 `_fenceDraftVertices` 生成外形顶点 |
| ghost 渲染 | renderWorldOverlay 增 camp-site 分支：虚线轮廓（`setLineDash`）+ `fillStyle` 半透明填充 + 合法红绿（照 `_drawGhostBuilding` 的 valid 配色）+ 最近水源指示线 |
| 合法性 | ① `distanceToWater(营地边缘最近点) ≤ waterNearRadius`（默认 120，可配）；② 外形覆盖区无阻挡/占位（复用 isPlacementValid 采样扩展到环带+内部网格）；③ 全程在场景可行走区内 |
| 确认 | `confirmCampSite()` → 校验通过 → campArmy({x,y} 局部坐标)——**campArmy 位置契约不变**（局部系），选址点由世界系归一（`_worldToSceneLocal`） |
| 入口改造 | ① 触发器 trg_s02_camp_banner：`army.camp` 固定坐标参数废弃，改 `s02.camp.select`（scenario command）进入选址模式；② S02ArmyRescueFlow camp 指令分支（L701）：扎营门控保留，改为进入选址模式而非直接施工 |
| 面板 | 选址面板（外形/尺寸/确认/取消），样式对齐 CampBuildPanel 模态；快照/操作直连 CampFoundationFlow |
| 存档 | 选中的营地中心 + 外形 + 半径写入营地账本（camp ledger / storyState），读档重建营寨按此重放（M3 模板实例化的锚点） |

### 决策点 D4（栅栏来源）

- A) **程序化成圈（推荐）**：确认后按所选外形/半径由 `planRingSegments` 自动成圈（替换现有「8 秒后 20 段固定营栅」演出；段数随周长自然变化）；土垒/木栅默认材质可配。
- B) 保留模板固定栅栏（外形选择只决定围墙内建筑排布，栅栏不跟外形）——外形选择意义打折。

### 决策点 D8（外形选项集）

- A) **首版三选 + 档位（推荐）**：圆形/方形/正多边形（预设正六/八边形）+ 半径档（180/220/260）；多边形顶点级调整沿 M2 fence-adjust 后置迭代。
- B) 首版即上顶点编辑（选址模式内嵌 fence-adjust 全套）——范围大，建议二期。

---

## 5. M3 · 营地模板场景类型 + 城池/要塞/关隘

### 5.1 四个新场景模板（编辑器）

scene-templates.json 新增（category: military）：

| 模板 id | 名称 | 骨架要点 |
|---------|------|----------|
| tpl_camp | 营地 | 户外 terrain + 营寨示例图层（栅栏/营门/帐区/水缘标注）+ 模板锚点说明 |
| tpl_city | 城池 | 户外 terrain + 城墙环/城门/街巷示例 |
| tpl_fortress | 要塞 | 户外 terrain + 高墙/箭塔/隘口示例 |
| tpl_pass | 关隘 | 户外 terrain + 两山夹峙/关楼/拒马示例 |

- 新建场景选择器（scene-workflow.html）读模板表自动出现，无需额外接线。
- **决策 D6**：sceneType 枚举是否同步扩展（worldChunk/standalone + camp/city/fortress/pass）？A) 仅模板 category 区分（推荐，运行时行为分流暂无需求）；B) 扩展枚举并接入 scene-workflow 过滤器（为后续大地图分类预埋）。

### 5.2 营地模板实例化（运行时）

- **模板场景**：S02 新增 `assets/scenes/TPL-S02-camp.json`（场景类型=营地），内容 = 现 S02-camp-buildings 组的营寨内容（营门/三件套/建筑/装饰）**整体迁移**，坐标系以「模板原点 = 营地中心」authoring。
- **实例化**：CampFoundationFlow 新增模板实例化链——
  1. 读模板场景 placements（编辑器导出管线或运行时直读 JSON，见 D5c）；
  2. 逐项平移 `offset = campCenter − 模板锚`；
  3. 经 ScenePlacementRuntime 以 **spawn selector 新增 `offset` 参数**（或专用 `spawnTemplate(templateId, center)` API）生成；
  4. spawnWhen 事实门沿用（story.s02.camp.laid / camp.walls 分批）；tombstone 幂等沿用。
- **canonical 兼容**：原 S02-camp-buildings 组从 S02.json 迁出后，旧存档账本里的组名不再匹配——迁移需做账本别名兼容（旧组名 → 模板组名映射）或保留空组声明。旧档读档恢复：按存档营地中心（若旧档无中心，回退原固定坐标 624,404 重放，行为与现状一致）。

### 决策点 D5（模板机制与管线）

- **D5a 模板内容来源**：A) **模板场景实例化（推荐，用户点名「营地场景类型」）**：TPL-S02-camp.json 为唯一内容源；B) 轻量保底：不建模板场景，仅给 spawn selector 加 offset，内容仍在 S02.json 分组（编辑体验无改善）。
- **D5b 模板读取时机**：A) 运行时直读模板场景 JSON（与流式场景加载同管线，推荐——改模板即生效）；B) 编辑器导出期合并进宿主场景（编译期，改模板需重导出）。
- **D5c 偏移注入层**：A) ScenePlacementRuntime.spawn selector 加 `offset`（通用能力，其他场景复用，推荐）；B) 仅 CampFoundationFlow 内部逐 placement 改坐标（局部改动，但不通用）。

---

## 6. M4 · 围剿两阶段重构（夜袭 500 → 天亮决战 1000+傅燮）

### 6.1 战斗结构（S02BattleFlow）

```
守城号令确认（raidStart 对话 begin，沿用玩家开战权）
   → 【天黑】setTimePeriod('night') + tip「入夜——县尉残部引官军夜袭！」
   → Phase NIGHT 夜袭：500 县兵（pool 500 / 同屏 100 / 死1补1，无 boss）
   → 夜袭全灭（pool exhausted）
   → 【天亮】过渡 tip + setTimePeriod('earlyMorning'/'morning')
   → Phase DAY 决战：傅燮 + 8 护兵开场登场（不再 500 阈值）+ 1000 县兵（pool 1000 / cap 100）
   → 傅燮阵亡 → 县兵退却（清场 + tip）→ 落 raid.repealed / raid.resolved（任务链不变）
```

### 6.2 关键语义

| 项 | 设计 |
|----|------|
| 夜袭兵力 | pool 500 / 同屏 100 / 死 1 补 1（与决战同补员机制，BattlePoolReserve 复用）；无 boss、无大纛 |
| 决战兵力 | pool 1000 / 同屏 100；傅燮 + 8 护兵 Phase 开始即登场（bossThreshold 机制废弃） |
| 胜利判定 | **斩傅燮 = 胜**（「傅燮被击败后，县兵退却」）；斩将即停补员、余部退却清场（沿用 _clearRaidField） |
| 池尽语义 | 决战 1000 尽没而傅燮未死：见决策 D3（推荐 A：池尽不判胜，傅燮死战不退，必须斩将） |
| 失败出口 | 沿用双线不对称：joined 主角昏迷=战场救回继续；joined 张角阵亡=出师未捷结局；independent 主角昏迷=判负（raid.defeat）——夜袭/决战两阶段同口径 |
| raidAssist | independent 一次选择（助战/不助战）全程有效（夜袭+决战同一 assist 事实） |
| 时间脚本 | S02 时间本就暂停脚本化；天黑/天亮由 S02BattleFlow 内聚驱动（不走触发器数据，战斗编排不外泄）；天黑期间时间不自动推进（night 段时长拉长或 paused） |
| 存档/读档 | storyState 增 `s02RaidPhase: 'night'|'day'`；resumeRaid 按 phase 重建会话（night=继续夜袭池；day=傅燮已在场）；旧档无 phase 字段 → 按 day 迁移（旧档 bossThreshold 已过 500 的语义最接近决战段），见决策 D9 |
| 阶段事实 | 可选落 `story.s02.raid.nightCleared`（策划编排用，夜袭过 → 天亮的钩子）；胜利/失败事实沿用 repealed/defeat/resolved 不变 |

### 决策点 D3（池尽 vs 斩将）

- A) **必须斩将（推荐）**：池尽不判胜——傅燮死战不退，玩家必须斩将才触发退却；符合需求原文「傅燮被击败后，县兵退却」。
- B) 池尽即胜：1000 尽没判傅燮随溃兵退走——斩将压力弱化。

### 决策点 D9（旧档迁移）

- A) 旧档 raid 进行中 → 按 day 决战段恢复（推荐：最接近旧 bossThreshold 已过语义，实现最小）。
- B) 旧档按 night 重开夜袭（战斗从头再来一遍）。

### 决策点 D2（夜袭难度参数）

夜袭 500 vs 我方（joined: 20 信众+80 黄巾+亲卫 / independent: 20 卫兵±援军）——数值沿用 RAID_SCALE（pool 500/cap 100），首版不再单独调参；夜袭 AI 是否「夜战视野衰减」之类表现增强默认不做（后续表现迭代项）。

---

## 7. M5 · 任务链文案与收尾

| 项 | 现状 | 修改 |
|----|------|------|
| camp objective 标题 | 「指挥全军扎营（第一波战斗后先立营寨）」 | 「到营旗处选定营址扎营（第一波战斗后先立营寨）」 |
| revolt-win-tip | 「……全军就地扎营——到营地中央的令旗处插旗立寨」 | 保留（令旗交互即选址入口），补一句「营址须近水源」 |
| overnight 事实 | campComplete 事件同帧落 camp.laid + overnight.done | overnight.done 语义改为「夜袭已过（当夜=夜袭战）」——在夜袭全灭→天亮时提交；campComplete 只落 camp.laid（M4 联动） |
| 扎营完成 tip | 「营寨已立。张角有话对你说……」 | 保留；天黑夜袭 tip 由 M4 战斗流发出 |

## 8. 验收要点（各里程碑完成后逐项核对）

- M1：S02 场景可见水井（+可选小溪）；waterSources 扫描数量正确；distanceToWater 对水面内/外点位返回 0/正值。
- M2：令旗交互与军团 camp 按钮都进选址模式；ghost 虚线+半透明+红绿反馈正确；非法位置确认被拒；确认后施工落点=选中点；取消无副作用。
- M3：编辑器能新建 营地/城池/要塞/关隘 四类场景；TPL-S02-camp 内容在选中点正确偏移落地；读档恢复营寨位置一致；旧档不炸。
- M4：号令后天黑→夜袭 500→全灭→天亮→傅燮+1000→斩将退却全链通；夜袭中存读档恢复正确；双线失败出口行为不变。
- M5：文案与实际入口一致；overnight.done 时机=夜袭过。

## 9. 决策点汇总（待拍板后进实现）

| # | 决策 | 选项 | 建议 |
|---|------|------|------|
| D3 | 决战池尽语义 | A 必须斩将 / B 池尽即胜 | A |
| D2 | 夜袭参数 | 沿用 RAID_SCALE 首版不调 | 沿用 |
| D4 | 栅栏来源 | A 程序化成圈 / B 模板固定栅栏 | A |
| D5a | 模板机制 | A 模板场景实例化 / B canonical+offset 保底 | A |
| D5b | 模板读取时机 | A 运行时直读 / B 导出期合并 | A |
| D5c | 偏移注入层 | A spawn selector 加 offset / B flow 内部改坐标 | A |
| D6 | sceneType 枚举 | A 仅模板 category / B 扩展枚举 | A |
| D7a | 水源判定 | A semanticRole 扫描 / B 手工配置 | A |
| D7b | 水井图 | A 新绘 / B 占位 | B（先占位后补美术） |
| D7c | S02 水体数量 | A 仅水井 / B 水井+小溪 | B |
| D8 | 外形选项集 | A 三选+档位 / B 首版顶点编辑 | A |
| D9 | 旧档迁移 | A 按 day 恢复 / B 按 night 重开 | A |
