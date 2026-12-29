# 建筑蓝图与营地等级 设计规格

> 状态：需求与决策已拍板（2026-12-23）；本文档全部章节已实现并落地（实现落点见第 9 节）。
> 经济循环已拍板（见第 7 节）；数值与配置已定稿（见第 7.6 节）。
> 定位：ARPG + 轻 SLG 融合；建筑蓝图是场景编辑器的独立资产类型，营地等级是蓝图按类型+等级的成长链。
> **修订说明（2026-12-30，勘探经济 M4 已落地 / D4-A 拍板生效）**：第 7.4 节中「一键调度直接补足缺口」与「紧急远程直调补升级建材」两条已被 **D4-A** 正式推翻并在 M4 落地（详见 `.trae/specs/resource-prospecting-economy/04-city-hinterland-economy.md` §6 与 §0）：① 一键调度改为从本方其他营地+己方非围城城池多源真库存凑货入仓，满足全部需求才升级，凑不齐只入实货不虚空补；② 单趟/自动循环源扩展为 `camp` + `city` 双源并真实扣源；③ 紧急调拨改名「紧急调粮」仅限军队断粮或士气 < 50 时向该军团随身粮账直补 `food`，建材严禁直补；④ 第 7.6 节新增 `logistics.campUpgrade.multiSourceDispatchEnabled: true` 与 `emergencyReliefResource: 'food'`（加载强制校验为 food）；⑤ S02 旧虚空脚夫矿线已由 `S02ArmyRescueFlow.logistics.minePoint = null` 停用（45s→iron:4 不再入仓），`S02-camp-mine-point` 视觉摆件留待勘探经济 M1 清理。下方历史段落保留原文备查。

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
- **不允许**同一等级多条蓝图条目（轻 SLG 边界，保持线性等级）；同一等级单条营地蓝图内允许通过 `fenceDefaults.shapes` 定义多种营型形状（2026-12-24 方案，见第 10 节，待实现）。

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

> 2026-12-24 方案调整（已确认、待实现，详见第 10 节）：营地栅栏形状改由蓝图 `fenceDefaults.shapes`
> 定义（同等级多种形状内嵌同一条蓝图），玩家选址时在底部显示所选形状/尺寸的虚线外框；本节下述
> `effects.siteShapes` / 固定三选 / 顶层 `ringTemplate` 为现行实现，待第 10 节落地后替换。

- 创建营地：按落位点 + 选址外形/半径实例化当前等级蓝图，剧情附加内容留在宿主场景层。
- **扎营选址交互（2026-12-23 用户裁定）**：营型模板三选（圆形营/方形营/八边营，chips 带形状小图标，
  模板清单由 `CampFenceRing.CAMP_SITE_TEMPLATES` 按蓝图 `effects.siteShapes` 过滤派生）+ 尺寸三档
  （小/中/大）；**六边形不再开放**（`buildRingVertices` 的 hexagon 几何保留）。选址 ghost 升级为
  **栅栏环段级预览**：按蓝图 `fenceDefaults` 的材质段长与门数画段位刻度+门位蓝标
  （`_campSiteRingPlan` 与 `_buildCampSiteFence` 同一解析，预览=落成表现），半透明填充保留绿/红
  合法性，半径读数附门数。门数/材质仍由蓝图 `fenceDefaults` 派生（蓝图为先）。
  - **归一化环模板（2026-12-23 方案 B 裁定）**：蓝图 `fenceDefaults.ringTemplate`（结构
    `{ vertices: [[u, v]...], gates: [edgeIndex...] }`，`u=(x-anchor.x)/baseRadius`、
    `v=(y-anchor.y)/baseRadius` 同除 `baseRadius` 保持 2.5D 纵横比）存在且有效时，选址 ghost 与初次成圈
    共用同一份模板顶点：按 `(siteCenter.x + u*siteRadius, siteCenter.y + v*siteRadius)` 等比展开，
    门位取 `ringTemplate.gates`（合法边下标，1..gateLimit），不再按 `campShape` 重生成正多边形；
    无 `ringTemplate` 时照旧 `buildRingVertices(site.shape)` + `defaultGateEdges(gateCount)`。
    模板展开后若顶点数 `<3`、间距 `<MIN_VERTEX_SPACING` 或坐标非有限，初次成圈显式返回
    `{ ok:false, code:'fenceTemplateInvalid' }` 并提示报错（不静默换形状掩盖配置错误）。
  - **`fence.built` 事实源根修（2026-12-23）**：三处写入 `fence` 状态的路径（`_buildCampSiteFence` 初次成圈、
    `_buildFenceRing` 营建成圈、`_applyFenceAdjustment` 调整确认）统一写 `built: true`，否则开关门/破口修理/
    面板「重成圈」与读档 `reconcileCampBuild` 按 `fence.vertices` 恢复全部失效。旧档迁移：`reconcileCampBuild`
    遇到已持久化合法 `vertices`+`gates` 但缺 `built` 的存档时补写 `built: true` 并按原顶点生成实体（不重置玩家环）。成圈后
    `storyState.s02Camp.fence.vertices` 仍是唯一事实源，升降级不重置玩家已调整环（`ringTemplate` 只在初次成圈消费）。
  - **营地营门统一口径（2026-12-23 裁定「移除并统一营门口径」）**：L1/L2/L3 营地蓝图布局移除内圈 `camp-gate`
    放置物，营门只由栅栏环门位边程序化生成（`camp-fence-gate-e<edgeIndex>`）。主营门位置唯一解析入口为
    `CampFoundationFlow.getPrimaryGateWorldPosition()`（由 `fence.vertices` + `fence.gates` 边中点计算，
    排除 `fence.breaches` 中已破口营门，取最靠南 y 最大者；未建成/无门返回 `null`）。S02「即刻启程」交互区
    `S02-zone-camp-depart` 的目标偏移锚定到该主门坐标（其余交互区仍按营心 `delta` 平移），`departNow()`
    距离判定（半径 130px）也读取同一主门坐标，不再使用写死的 `(600, 528)`；无可用主门返回 `{ ok:false, code:'gateNotBuilt' }`。
- 升级：选择同类型下一等级蓝图做**增量/替换**——旧建筑退场或被替换项替换，新建筑按蓝图锚点落位，其余已有建筑与玩家手动调整保留。
- 升降级不重置已调整的栅栏环与建筑位置；锚点被占时自动挪到最近空闲合法点。
- 同一套蓝图定义可服务多个营地实例（跨场景实例独立持有等级与状态）。
- 实现口径（`BlueprintRuntimeService`）：实例状态存 `storyState.blueprintInstances`（`instanceId/blueprintId/level/sceneId/center/positionDeltas/skipObjectKeys`）；坐标 = 蓝图对象坐标 +（实例中心 − 蓝图锚点）+ 偏移；差分按忽略蓝图元数据的 placement 签名判断保留/替换/移除/新增；**实例所属场景固定为营地所属场景**，跨场景升级只更新持久化与当前场景投影（不在当前场景时 deferred，回到场景按投影重建）。**营地蓝图通用（2026-12-23 用户裁定）**：稳定 `placementId` 为场景无关命名（`camp-*`，= 蓝图对象 id），任意野外场景实例化复用同一稳定 ID（placement id 按场景作用域隔离），`hostScene` 限制已删除；任务/固定工位已建成的建筑经实例 `skipObjectKeys` **对比叠加**跳过生成，升级差分按 skip 过滤。S02 建筑/装饰/营帐布局由 `blueprint.camp.l1/l2/l3` 单一来源提供，`TPL-S02-camp.json` 只保留剧情专属物（储物箱/采矿点/民夫/监狱与官署 NPC）；模板合并时按 `getDeclaredPlacementIds()` 跳过蓝图已声明同名对象。

### 2.3 编辑器

> 2026-12-24 方案调整（已确认、待实现，详见第 10 节）：蓝图编辑器栅栏编辑由单环升级为多营型（形状）管理，
> 每个营型独立编辑环模板，保存到 `fenceDefaults.shapes`。

- 场景编辑器新增「建筑蓝图」文档类型与入口；现有营地相关模板条目迁入该类型（`editor/config/scene-templates.json` 只保留通用场景模板 blank/outdoor/indoor/battlefield）。
- 蓝图编辑器与场景摆放共用图层/放置物能力；蓝图坐标原点固定为营地中心（`meta.campAnchor` 语义）。
- 编辑器需能编辑：名称、蓝图类型、等级、需要资源、内容布局、容量/效果字段。
- 已实现项：左侧按类型分组的蓝图列表（等级、校验告警、属性/复制/删除）、属性弹窗（ID/名称/类型/等级/描述/基础粮草与驻军/可用外形/解锁工位/解锁后勤/骑兵训练/锚点/默认半径/默认外形/默认栅栏材质/默认营门数/人员岗位/前置条件/需要资源）、保存前校验（同类型同等级唯一、资源 id 对照工程物品库、营地锚点必填、等级链断档警告）、顶部蓝图属性条（属性/布局统计/告警/等级链前后切换/复制）、`?blueprint=<id>` 深链定位、蓝图内容布局直接写回 `config/building-blueprints.json`。
- **栅栏真贴图预览与环编辑（2026-12-23 用户裁定方案 B「真贴图+环编辑」，取代原纯金线示意层）**：
  - 挂载与边界：只在 `editBuildingBlueprint` 挂载（`SceneEditor.canvasOverlays` 绘制回调 +
    `editor.canvasInteraction` 交互处理器两个通用扩展点，后者在 `SceneEditorInteraction` 的
    mousedown/move/up/keydown 中优先询问，返回 `true` 才消费事件）；模板/普通场景编辑清空两者。
    仅 `blueprintType === 'camp'` 或已配置 `fenceDefaults` 的蓝图启用栅栏环（避免给带 campAnchor 的非营地蓝图强加栅栏）。
  - 真贴图绘制：按材质视觉参数（`resolveFenceVisualSpec`，视觉常量 `DEFAULT_FENCE_STYLES` /
    `DEFAULT_FENCE_GATE_IMAGE_ID` 与运行时 `S02ArmyRescueFlow` fence 配置同源，运行时直接 spread 这些常量）
    调 `planRingSegments` 离散化，墙段用 `style.imageId`、门件用 `gateImageId`，严格复用运行时
    `EntityRenderer2D` 的 `groundAlign` 剪切公式（`GROUND_ALIGN_MIN_COS` 同常量、底边中点对齐、
    `xAxis=(cos>=0?1:-1)*max(|cos|,0.35)`、`drawImage(img,-w/2,-h,w,h)`，墙段宽 `max(24,round(len*1.15))`、
    门宽 `max(24,round(len))`、门高 `max(48,round(h*1.1))`）。贴图经 `editor.assets.getManifestImageEntry`
    异步加载后写入 `editor.loadedImages` 并触发重绘，未就绪帧只画极细加载虚线，加载完即真贴图。
  - **门贴图与层叠/命中（2026-12-24 修正）**：门贴图按材质解析——`resolveFenceVisualSpec` 优先显式 `gateImageId`，
    其次材质自身 `gateImageId`（`cityWall`/`cityWallSmall` 用 `city.structure.gateArch` 石砌城门门洞，与城墙同色系；
    其余材质回退 `DEFAULT_FENCE_GATE_IMAGE_ID`），运行时 `_spawnFenceSegmentEntity` 同顺序（`style.gateImageId` →
    `fenceConfig.gateImageId` → `style.imageId`）。贴环布局对象（ref）与栅栏段/门合并按 y 升序绘制，同 y 时栅栏先画、
    对象后画（城门楼压住城门门洞；运行时门件实体 `sortYOffset = -0.5` 同口径）。点击命中：贴环 ref 放置物优先于栅栏
    边/墙体带命中（显式顶点手柄仍最高优先），点角楼/门楼不再被栅栏环抢走选中。
  - **栅栏材质资产化（2026-12-25）**：栅栏材质迁入工程内容库 `library.fenceStyles`（`id/name/imageId/gateImageId/gateOpenImageId/width/height/segmentLength/thickness/maxHp`，初始 6 套与内置默认一致）；内容库新增「栅栏材质」分类（场景编辑器「资源库·内容」Tab 与独立「内容库」页 `LibraryEditor` 双入口：墙段+营门关/开三缩略图、三个 Manifest 静态贴图选择器+72px 预览与尺寸/段长/厚度/血量字段、保存前校验图片已登记与数值为正；场景 Tab 不可拖入场景、点击弹窗编辑，内容库页为结构化详情面板），换美术直接改内容库即可。解析统一走 `mergeFenceStyles(libraryStyles, runtimeOverrides)`：内置 `DEFAULT_FENCE_STYLES` ← 内容库 `fenceStyles` ← 运行时 `fenceConfig.styles`（S02 只保留 `costs` 覆盖，不再 spread 视觉常量）；编辑器顶栏材质下拉由内容库实时生成（可新增自定义材质 id），运行时 `CampFoundationFlow._resolveFenceStyles()` 与编辑器 `resolveFenceVisualSpec` 同源。
  - **营型细长轮廓与双朝向门（2026-12-25）**：直营改为屏幕轮廓定义的细长六边梭形（归一化 ±1.15 × ±0.35，两端收尖、上下平行直墙，宽高比 3.29）；偃月营改为细长新月（14 点：双角上翘、底弧外凸、内凹弧在营心上方不切营心，宽高比 2.58；两门分列左下/右下外弧段边 2、5）；两者经 `screenOutlineRaw`（`unprojectIso45` 反推）定义 raw 坐标，绕过 ground 轴向矩形在斜 45° 投影后 bbox 纵横比被 `Y_SCALE` 锁死的问题。两类新轮廓在 540 最小档对 L1/L2/L3 蓝图建筑占地净空 ≥16px（直营 25.9px、偃月营 16.2px）。全部 8 种营地标准预设默认双门（左下 135° + 右下 45°），`FENCE_PRESET_GATE_COUNTS` 全 2；L1/L2/L3 蓝图 `fenceDefaults.gateCount=2`、24 个营型 `ringTemplate.gates` 同步双门；编辑器「重置标准环」/补齐缺失营型按当前环门数截断预设双门（城垣单门不受影响）。
  - **营门开/关两态（2026-12-25）**：每个材质配关门 `gateImageId` 与开门 `gateOpenImageId`（默认营门 `s12.structure.yamenGate`/`s12.structure.yamenGateOpen` 180×110；城墙材质城门门洞 `city.structure.gateArch`/`city.structure.gateArchOpen` 200×88，关/开同画布）。运行时 `_spawnFenceSegmentEntity` 记录 `campGateClosedImageId/campGateOpenImageId` 并预热开门贴图（免首次开门空帧），`_setGateOpen` 切换 `sprite.spriteSheet`（无独立开门图时保留旋门+半透明兜底），碰撞开关不变、`fence.gateOpen` 持久化与读档还原沿用；蓝图编辑器顶栏「营门预览：关/开」切换画布预览贴图与门徽（关/开），仅预览不落盘，新载入蓝图重置为关门态。
  - **栅栏门洞绕行引导（2026-12-26）**：小兵跟随/回营/出营时若与目标分处栅栏环内外且直线被已启用栅栏/关门碰撞体阻断，`CampFoundationFlow.resolveFenceNavigationRoute` 调纯函数 `resolveCampFenceNavigationRoute`（CampFenceRing）：环外→环内沿径向外扩 36px 的环外折线绕行到最近可通行开放营门外侧站位（30px）→穿门洞到内侧站位；环内→环外对称（门内→门外）；按路线穿墙检测优先清除、总路程最短选门；另支持环外同侧被栅栏隔开时沿外扩环外围绕行；返回路点数组 + 签名（开放门 id/碰撞体数变化即失效）。`ArmyCommandSystem` 注入 `setFenceNavigationProvider`，`_moveTowards` 对每单位缓存 `_fenceRoute` 路点下标，18px 内推进下一点，回到目标同侧/直线可通即清缓存回直线目标；全关门或无开放门不引导（小兵被关在门外属预期，可通过右键菜单开门放行）。性能（2026-12-26 修复长帧）：`CampFoundationFlow._getFenceNavigationCache` 缓存环节点/碰撞体/开放门/签名/共享路线表（仅栅栏增删、营门开关、缺口产生时失效），`resolveFenceNavigationRoute(from, to, state)` 在 `state.signature` 未变时直接返回 `{ reuse:true }`，单位沿已缓存路点消费、每帧不再重算整条环外绕行；纯函数 `resolveCampFenceNavigationRoute` 额外接收 `routeCache`，环外→环内按「方向 + 最近外扩环节点」共享路线：同批聚集在环外同侧的小兵只有第一个计算，后续直接沿用上一名小兵的路点（仅按自身位置裁掉 8px 内重合首点，缓存命中不扫描碰撞体），环外同侧绕行按起点/终点环节点缓存；直到单位走完路线回到目标同侧、或栅栏/营门状态签名变化（需重新计算路径）才失效。碰撞检测加包围盒快速拒绝，外扩环绕行段跳过逐段扫描。SC1 式寻路分片（2026-12-26）：`cache.routeBudget` 每帧在 `CampFoundationFlow.update` 重置为 `FENCE_NAV_ROUTE_BUDGET_PER_FRAME`（2 条新路线/帧），缓存未命中新算路线才消耗预算，超额本帧返回 null 先走局部避障、下帧继续；缓存命中/单位路点游标消费不耗预算，避免一帧内多名小兵同时首次寻路造成长帧。
  - **营门右键开关菜单（2026-12-26）**：游戏状态下左键点选营门（`SceneEntitySelection.selectedEntity.campGate === true`）后右键打开「营门」轮盘（`ArmyCommandWheel` 新增 `gate` 页：上「开门」/ 下「关门」，当前态绿框高亮；快速点选右键停驻待选，也可按住右键拖向选项松开直接执行），点击选项调用 `CampFoundationFlow.setCampGateOpen(entity, open)`（幂等，同 E 键交互的碰撞/贴图/`fence.gateOpen`/提示/检查点链路）；选中有营门时右键不落玩家/军团移动指令。`CampFoundationFlow.isCampGateOpen(entity)` 供菜单同步当前态。
  - **栅栏全阻挡（2026-12-26）**：栅栏段/营门碰撞多边形条目持久化在 `_fenceEntities[].colliderWorldPoints/colliderEnabled`，统一由 `_applyFenceCollider` 注册到解析出的地形实例（`setDynamicCollider` 支持显式 `terrain` 入参）；`CampFoundationFlow.update` 每帧 `_syncFenceColliders` 校验，首次注册失败、流式切块卸载/重建或地形实例替换后自动整环补注册；营门开门摘除碰撞、关门必须带完整多边形 shape 重新注册（修复关→开后只传 `enabled:true` 不恢复碰撞导致可穿门）；`SceneTerrainCollision.resolveShape` 对 polygon/path 先判单帧跨越（`_crossedPolygon` 命中即退回上一帧位置）再推出，杜绝薄墙在人群分离/大步长/高速下被单帧穿过的漏洞。
  - **蓝图建筑内容库校验（2026-12-25）**：蓝图布局中所有 `type:'ref'` 对象（`kind:'building'` 对照 `library.buildings`、`kind:'item'` 对照 `library.items`）必须存在于内容库；`validateBlueprintDefinition(raw, { existing, itemIds, buildingIds, currentId })` 对缺失引用报错，编辑器属性弹窗校验、顶栏/列表告警与蓝图保存（`onSceneChange` 落盘前）共用同一校验并阻断保存。当前全部蓝图引用（15 建筑 + 4 物品）均已核对在内容库中。
  - **2.5D 厚度（2026-12-23）**：平面贴图单层竖立像纸片——运行时 `EntityRenderer2D` 的 `groundAlign` 分支与
    编辑器预览统一调用框架层 `src/core/blueprint/FenceSpriteDraw.js`：按贴图 alpha 剪影向下挤出约 8.5% 贴图高度
    的暗色侧厚（底边基线不动，镂空处/底边露出暗色厚度面），剪影按贴图对象缓存为离屏画布（每张只生成一次，
    逐帧多一次 drawImage）；正贴图绘制顺序与视觉不变。无 DOM 或贴图未就绪时跳过挤出，退回平面绘制。
  - 编辑方式：顶栏「编辑栅栏手柄」开关（默认开）控制是否接管环手柄交互，非编辑态只画真贴图不影响摆放建筑。
    编辑态下（交互规则与游戏内栅栏调整模式一致）：拖拽顶点移动；点边中点附近切换该边门位（1..`gateLimit`=2 门，
    至少保留 1 门，满额提示先取消一门）；点边非中点处在点击位置插入顶点；选中顶点按 `Delete/Backspace` 删点
    （至少保留 3 顶点，删点/插点同步重排 `gates` 边下标防止门位串边）；顶栏提供材质下拉（即时换贴图与段长）与
    「重置标准环」按钮（按 `meta.campShape/campRadius/campAnchor` + `gateCount` 重建）。
    顶点最小间距按画布 `minGap = MIN_VERTEX_SPACING * max(1, campRadius/540)` 约束，保证模板缩放到最小玩家选址半径
    `540` 后仍满足运行时 24px 间距。
  - 草稿与持久化：画布工作草稿存 `sceneData.meta.campFenceRing = { vertices, gates }`（局部坐标，围绕
    `meta.campAnchor`），随编辑器 `sceneData` 进撤销/重做快照（修改前 `saveHistory()`；草稿读取一律走
    当前 `editor.sceneData` 不缓存引用，兼容 undo/redo 整体替换 `sceneData`）。保存（`onSceneChange`）时深拷贝
    `sceneData`，从草稿经 `serializeFenceRingTemplate` 生成归一化 `fenceDefaults.ringTemplate`，并删除落盘副本的
    `meta.campFenceRing` 临时键（画布内草稿保留，可继续编辑），连同材质 `style` 与 `gateCount=gates.length`
    一并 `upsertBuildingBlueprint` 写回 `config/building-blueprints.json`。属性弹窗保存时保留已有
    `ringTemplate`；若弹窗修改了 `gateCount` 则按当前环顶点重算 `ringTemplate.gates = defaultGateEdges(...)`，
    若修改了 `campAnchor/campRadius/campShape` 且正在编辑该蓝图则同步重建画布草稿。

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
- 蓝图效果：营型模板三选（圆/方/八边形，六边形不开放）；解锁 `station.tannery` 制皮工位；默认木栅栏×1 门；人员 worker×2。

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

> **修订注（2026-12-30 D4-A，已落地）**：本节第 3 档「系统直接补足缺口」与「紧急远程直调补建材」已废止（`remoteFilled` 不再使用）；现行行为为 `dispatchCampUpgradeFromSources`（多源真库存凑货）与 `requestEmergencyFoodRelief`（仅限军粮保命直补入军团随身粮），按钮文案「一键调度」「紧急调粮」。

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

---

## 10. 营地栅栏形状归入建筑蓝图（2026-12-24 方案已确认，待实现）

> 状态：已于 2026-12-24 实现。以下记录已落地契约与决策；第 2.2/2.3 节上述固定三选/顶层 `ringTemplate`
> 描述为 2026-12-23 历史实现，以本节为准。

### 10.1 背景与现行问题

- 现行选址面板的「圆/方/八边」三选来自 `CampFenceRing.CAMP_SITE_TEMPLATES` 硬编码，蓝图只用
  `effects.siteShapes` 做过滤——形状不在蓝图里，运行时另存一套。
- `CampFoundationFlow._campSiteVertices` 只要蓝图有 `fenceDefaults.ringTemplate` 就优先展开它，
  忽略玩家所选 `shape`：L1/L2 三个 chip 实际显示同一圆环；L3 未配 `ringTemplate` 又临时按
  `buildRingVertices` 生成正多边形，蓝图与落成形状口径不一致。
- 校验规定同类型同等级只能有一条蓝图（`validateBlueprintDefinition`），因此「同等级多形状」必须
  内嵌在同一条蓝图里，不能拆成多条蓝图。

### 10.2 已确认决策

1. **每级默认形状按历史营制配置（2026-12-24 修订：每级蓝图固定包含全部 8 种标准营型）**：
   - 标准营型全集：圆营、方营、直营、六角营、八边营、六花营、偃月营、重垒方营。
   - 三条营地蓝图（L1/L2/L3）的 `fenceDefaults.shapes` 均配置全部 8 种营型，各等级原有主推营型排在前列（作为默认选中项）：L1 圆营/方营/八边营在前，L2 方营/直营/六花营在前，L3 重垒方营/八门营（`octagon`）/偃月营在前。
   - 编辑器读取蓝图时对缺失的标准预设自动按 `campAnchor/campRadius` 补齐展示（`FENCE_SHAPE_PRESET_LIST` 全量），保存时一并写回 `fenceDefaults.shapes`；不提供新增/复制/重命名/删除营型入口。
   - 名称只是显示名，实际轮廓全部由 `ringTemplate` 显式顶点决定，编辑器可拖点改成任意形状。
2. **选址预览保留段级预览**：地面显示当前形状/尺寸的**虚线外框**为主，保留低透明度填充、
   弱化段刻度与蓝色门位标记（推荐方案）。
3. **形状只做外观、段数、门位差异**：第一阶段不带驻防/耗材等数值加成，避免引入数值平衡。
   2026-12-24 修订（方案 B 差异化）：8 种预设轮廓重画为可辨形状（16 边近圆 / 近正方 / 窄长条 /
   尖角六边 / 大倒角八角 / 外凸六瓣 / 内凹新月 / 四角角台重垒方营），并按预设增加门样式增强：
   `FENCE_PRESET_DEFAULT_GATES`（2026-12-25 用户裁定「所有营地都要有左下和右下两个朝向」：全部标准营型统一 2 门，分别落在左下 135° 与右下 45° 方向最近边；L1/L2/L3 营地蓝图 `fenceDefaults.gateCount=2` 且 8 个营型 `ringTemplate.gates` 同步为双门；城池/要塞 `city_wall` 城垣保持单门）与
   `resolveFencePresetGateVisual`（门宽 `segmentLength×gateLengthFactor`、门高 `style.height×1.1×gateHeightScale`）；
   门件宽度仍以 `planRingSegments` 在门位边居中放置并拆分剩余边段（防止整条长边拉成巨门），
   栅栏状态与选址规划持久化 `preset` 供预览/落成/缺口修补共用。
   2026-12-24 斜 45° 2.5D 追加：预设原始轴向轮廓经 `projectIso45` 统一旋成菱形并整体缩 0.70（`ISO45_PRESET_SHRINK`），
   门位默认朝左下+右下；营地蓝图布局、S02 营地交互区与 `TPL-S02-camp` 绕 anchored 锚点按 `T*0.88` 旋转后再同步收 0.70（总缩放 0.88×0.70）；
   营地 L1/L2/L3 布局统一按该变换落盘（L2 曾漏变换导致 660/540 档必报无法扎营），偃月营内弧须位于营心外南侧（不得穿过营心），
   边界建筑按 540 档最小净空微调；地形贴合对放置物的占位校验只按地面 footprint（半宽 + 半深×`Y_SCALE`，缺 footprint 时宽 64/深 32），不按精灵屏幕高度；
   要塞/城池改为营地式程序化城垣环（`cityWallSmall` 材质 + square 菱形环，campRadius fortress 400 / city 420，墙段由 fence overlay 绘制，角楼/门楼对齐环顶点/左下门边），pass 按 `T*0.9` 旋转；
   建筑素材统一为斜 45° 3/4 视角（city/pass/prison 原位重绘，营地建筑使用 `s02.structure.camp*` 新资产）。
   贴图体积厚度（2026-12-24 用户裁定去白线）：`FenceSpriteDraw` 只挤出暗色侧壁（栅栏 12% 并按边法线倾斜、建筑右下 9%），
   不再绘制亮色顶边；剔除低 alpha 阴影，原轮廓扣空；编辑器 ref 建筑与运行时 building 实体共用。
   栅栏选中信息（2026-12-24）：蓝图编辑选择模式下点击栅栏墙体/营门选中环，右侧「选中对象」显示墙段数+营门数=总块数、
   每块血量（材质 `maxHp`）、总血量（块数×每块血量）、段长/厚度/营门尺寸与「近战先拆栅栏」提示，编辑实时刷新。
4. **尺寸档沿用**：玩家仍可选 540 / 660 / 780 三档，蓝图模板随选址半径等比缩放。

### 10.3 蓝图数据契约

`fenceDefaults` 从「单环模板」升级为「默认值 + 形状列表」：

```json
"fenceDefaults": {
  "style": "wood",
  "gateCount": 1,
  "shapes": [
    {
      "id": "circle",
      "label": "圆营",
      "preset": "circle",
      "ringTemplate": { "vertices": [[u, v], ...], "gates": [5] },
      "style": "wood",
      "gateCount": 1
    }
  ]
}
```

- `ringTemplate`：沿用归一化约定（`u=(x-anchor.x)/baseRadius`、`v=(y-anchor.y)/baseRadius`，含 2.5D
  纵压缩），按选址半径等比展开。
- `id`：蓝图内唯一，写入选址结果 `site.shapeId`；`label`：面板/编辑器显示名。
- `style` / `gateCount`：形状可选覆盖，缺省继承 `fenceDefaults` 顶层默认值。
- `preset`：仅编辑器「重置标准环」/生成初始模板用的预设类型，不参与运行时逻辑。
- **移除 `effects.siteShapes`**：可用形状直接由 `fenceDefaults.shapes` 定义，不再保留过滤链。
- **移除顶层 `fenceDefaults.ringTemplate`**：所有形状归入 `shapes`，避免双事实源。
- `meta.campShape` 不再作为运行时形状来源；`meta.campRadius` 保留为蓝图基准半径/归一化尺度。

### 10.4 运行时选址与虚线外框

- 面板：`getCampSiteSnapshot` 的 `templates` 改由当前蓝图 `fenceDefaults.shapes` 派生（`id/label/轮廓`），
  `CampSitePanel` 不再写死三种/依赖 `FALLBACK_TEMPLATES`；每个 chip 的小图标直接用该形状
  `ringTemplate` 归一化顶点缩小绘制；形状数超过 3 时自动换行/排布。
- 选择状态与持久化：`buildMode.shapeId`、`_campSiteChoice.shapeId`、`campState.site.shapeId`；
  旧档 `site.shape`（circle/square/octagon）映射到同名 `shapeId`，找不到则回退至当前蓝图首个形状；
  已建成营地的 `fence.vertices/gates` 仍为唯一事实源，不因迁移重围栅栏。
- 环解析：`_campSiteVertices` / `_resolveInitialRing` / `_campSiteRingPlan` 统一按所选 shape 的
  `ringTemplate` + `gates` 展开；无对应 shape 或展开非法时显式返回 `fenceTemplateInvalid`
  （不静默换形状）。`_applyBlueprintFenceDefaults` 升级时仍只切换外观材质、不重置已有栅栏顶点。
- 选址 ghost（`_drawCampSiteGhost`）：
  - 按所选形状模板 + 当前尺寸半径画闭合**虚线外框**（`setLineDash([10,6])`、`lineWidth=2`）；
    合法绿色、非法红色；内部保留低透明度填充；
  - 虚线外框压在最上层，保留蓝色门位标记；现有金色栅栏段刻度弱化为辅助；中心十字/钉住标记/
    最近水源虚线保持；
  - 文字标注：`{形状名} · 半径 {radius} · {gateCount} 门`（钉住时前缀「已钉住 ·」）。
- 升级不重置已建成栅栏（沿用现行约定）；新等级的形状集合只影响之后的新扎营/未成圈选址。

### 10.5 蓝图编辑器

- 顶栏增加营型选择器（列出 `fenceDefaults.shapes` 全部营型，当前编辑形状高亮）；不提供新增/复制/
  重命名/删除营型入口，营型集合固定由蓝图 `fenceDefaults.shapes` 决定（营型不足时直接改蓝图数据）。
- 画布草稿由 `meta.campFenceRing` 改为 `meta.campFenceShapes = { activeShapeId, shapes: [...] }`
  （仍随 `sceneData` 进撤销/重做，修改前 `saveHistory()`，读取取最新 `sceneData` 不缓存引用）；
  每个形状独立拖动顶点/插删点/切门位，沿用现有环编辑几何；「重置标准环」作用于当前形状。
- 保存时对每个形状经 `serializeFenceRingTemplate` 归一化写回 `fenceDefaults.shapes`，落盘副本删除
  `meta.campFenceShapes`；`style/gateCount` 为蓝图默认值，形状可单独覆盖。
- 属性弹窗移除「可用外形（`effects.siteShapes`）」输入，展示营型列表摘要；`gateCount` 改动时按当前
  选中形状环顶点重算其 `ringTemplate.gates`。

### 10.6 数据迁移与影响面

- `config/building-blueprints.json`：
  - L1/L2/L3 三条营地的 `fenceDefaults.shapes` 均配置全部 8 种标准营型（各自原有主推营型保持前列），并删除 `effects.siteShapes` 与顶层 `ringTemplate`。
- `src/core/blueprint/BuildingBlueprints.js`：`normalizeFenceDefaults`/校验支持 `shapes`（至少 1 个、
  形状 id 唯一、`ringTemplate` 合法、`gates` 在范围内且不超 `gateLimit`、`style/gateCount` 类型校验），
  移除 `effects.siteShapes` 校验。
- `src/core/blueprint/BlueprintFenceGeometry.js`：补充标准形状预设生成/归一化辅助，供编辑器与迁移共用。
- `CampFoundationFlow.js`、`CampSitePanel.js`、`CampFenceRing.js`（运行时形状选择移除
  `CAMP_SITE_TEMPLATES` 依赖）、`editor/BlueprintFencePreview.js`、`editor/scene-workflow.html` 按上述改造。
- 规则文档 `.trae/rules/project_rules.md` 的营地栅栏段在实现完成后同步更新。

### 10.7 历史参考（设计依据摘要）

- 汉代野战营垒以堑壕/围墙为主体，山地缺土则木栅或车垒，形状依地形不固定；卫青漠北曾扎圆形营；
  《六韬》载营垒设施有天罗、武落、行马（鹿角/拒马）、蒺藜；居延/肩水金关等边塞坞院为矩形夯土、
  设门道与楼橹。
- 《武经总要》《武编》等总结营盘形状：方营、直营、锐营、三角营、圆营、六花营（六出之花、中军居中）、
  偃月营（半圆）等，按面积换算边长/直径/圆周——作为游戏营型模板库与默认形状命名依据。

---

## 11. 营地地形自适应营形（方案 B，2026-12-24 已确认，待实现）

> 状态：已于 2026-12-24 与第 10 节同批实现（蓝图多形状 + 虚线外框 + 贴合地形）。

### 11.1 已确认决策

1. **采用方案 B（蓝图模板 + 地形自适应裁切）**：以当前等级蓝图 `fenceDefaults.shapes` 所选形状为底稿，
   按实际地形障碍做径向裁切/贴合，不生成脱离蓝图的随机形状。
2. **「贴合地形」开关**：选址面板增加开关，**默认开启**；关闭时严格按蓝图模板形状落圈。开关状态进入
   `buildMode` 与选址快照，玩家可随时切换预览，不影响已建成营地。
3. **尺寸自动降档**：开启贴地形时按玩家所选尺寸档优先尝试，放不下则自动尝试更小一档（780→660→540）；
   **必须显式提示**（面板状态行 + 选址标签显示「地形受限，已自动降为…」，不得静默降档）；
   最小档仍放不下则判非法并给出具体原因。
4. **暂不允许整体旋转**：模板朝向固定，不引入旋转参数；营地建筑布局与主门朝向语义不变，只做径向收缩/裁切。
5. **地形阻挡口径**：复用 `SceneTerrainCollision` 的阻挡语义——阻挡 shape + 水体 + 树木 + 水池
   （与 `isPositionBlocked` 同口径，并叠加水体多边形判定），并保留现有「营缘需在水源 `waterNearRadius` 内」
   约束；蓝图放置物按布局规则落在最小档椭圆内，栅栏环本身受地形可建边界与放置物包含硬约束约束
   （不额外强制 `isInsideCampRadius` 椭圆，以便 L2/L3 放大的营型可包住全部布局）。

### 11.2 实现契约

- **纯几何内核放框架层**：`src/core/blueprint/BlueprintFenceGeometry.js` 新增地形贴合解析函数
  （输入归一化模板、营心、所选半径、蓝图放置物占位、可建点谓词/朝外净空；输出
  `{ vertices, gates, appliedRadius, downgraded, reason }`），不依赖 Demo 场景；Demo `CampFoundationFlow`
  用 `scene._terrainCollision`（阻挡/水体/树/水池）+ `WaterSourceResolver` 适配谓词注入。
- **采样与贴合**：
  - 以营心为原点做极坐标射线采样（`TERRAIN_FIT_ANGLE_COUNT=36` 条；径向步进
    `TERRAIN_FIT_RADIAL_STEP=24px`），求每条射线上可落栅栏的最大半径 `r(θ)`；
  - 预留栅栏厚度与安全边距（`TERRAIN_FIT_MARGIN`），沿用 2.5D `Y_SCALE=0.6` 口径；
  - 将所选形状模板的归一化顶点按方向收缩到地形允许半径内；简化/合并顶点为合法简单多边形
    （顶点数 ≥3、相邻间距 ≥ `MIN_VERTEX_SPACING`、不自交）；采用从中心径向裁切保证星形简单多边形。
- **硬约束**（不满足则判非法，不静默换形状/挪建筑）：
  - **必须包住蓝图放置物**：蓝图布局内需落位的放置物锚点 + 地面 footprint 外扩九点（半宽取 `footprint.width/w` 或缺省定义宽，半深取 `footprint.depth/h` 或缺省 32，屏幕纵向乘 `Y_SCALE`；不按建筑精灵屏幕高度）+ 安全边距必须全部位于最终环内；
    若地形收缩切到放置物，该尺寸档不可用，降档后仍不可用则提示「此处地形不足以容纳营地建筑/布局」；
    失败时仍保留已拟合环（`resolveTerrainFittedRing` 失败返回 `vertices`，无则回退模板环到 `plan.vertices`），
    选址 ghost 在非法状态下仍绘制红色虚线范围，便于玩家看清边界并挪位；
  - **门位**：保持形状声明的门数；优先保留原模板门位方向对应的合法边，被地形/水体挡住或门外无通行空间时
    改选其他可用边；无合法门位则无效；
  - **水源与边界**：拟合后的环缘顶点/边中点仍需满足 `waterNearRadius`；不得越过地形可建边界（障碍/水/树/水池）；
  - **中心可建**：营心必须可站立；最小尺寸仍不足则提示原因。
- **尺寸降档语义**：
  - 固定三档 `780 / 660 / 540`；从玩家所选档位向下逐档尝试（选 660 只试 660→540，选 540 不再降档）；
  - `buildMode.radius` 记录玩家所选档（preferred），`buildMode.appliedRadius` 记录地形贴合实际生效半径；
    快照与标签同时可读；确认扎营时 `site.radius` 写入实际生效半径，并保留 `requestedRadius` 供 UI 说明；
  - 提示示例：「地形受限，尺寸已自动由 780 降为 660（可关闭贴合地形改用原尺寸）」。
- **预览=落成**：
  - 开启贴地形时 `_drawCampSiteGhost` 虚线外框直接画拟合后的 `vertices/gates`（可叠加原模板淡色虚影对比）；
  - `confirmCampSite` 将最终 `vertices/gates/appliedRadius/shapeId/terrainFit` 一并写入 `_campSiteChoice` 与 `site`；
  - `_buildCampSiteFence` 优先直接消费 `site.vertices/gates`，不在建圈时二次拟合（避免预览与落成偏差）；
    关闭贴地形时按第 10 节纯模板路径处理。
- **性能与缓存**：
  - 仅在营地选址模式计算；按「营心 + shapeId + 所选档 + 地形版本/场景引用」缓存并节流鼠标移动，
    不逐帧全量采样；只依据当前已加载地形 chunk（流式场景限制），不额外开辟全图采样。
- **范围限制**：蓝图编辑器不感知运行时地形，仍只保存标准形状模板；地形贴合结果只属于营地实例数据，
  不写回蓝图配置。

### 11.3 影响面

- `src/core/blueprint/BlueprintFenceGeometry.js`：新增地形贴合纯函数（射线采样、模板径向收缩、简化、门位重选）。
- `CampFoundationFlow.js`：地形谓词适配/采样缓存/降档与提示/开关状态/预览与确认持久化；
  `_buildCampSiteFence` 消费选址最终顶点。
- `CampSitePanel.js`：增加「贴合地形」开关 chip 与降档提示状态行。
- `CampFenceRing.js`：几何内核只读复用，无需改动碰撞/渲染。
- 规则文档 `.trae/rules/project_rules.md` 营地栅栏段在实现完成后同步补充地形贴合口径。
