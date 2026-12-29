# 02 模块 B：局部战场三态战争迷雾（里程碑 M1 视觉信息层 + M2 战术规则层）

> 范围：玩家身处其中的场景主画面（Canvas 2D 管线）、实体附属表现、技能预警与特效、场景小地图 `Minimap`（含展开态）。
> 不包含：世界大地图 `WorldMapPanel`（归模块 C `03` 文档）与 Three.js 3D 画面（见 §7 边界）。

---

## 1. 视野源收集规则（局部 `visible` 网格）

多源取**并集**（覆盖到的格子 `visible = 1`，不做亮度叠加）。收集器每次 tick 重新构建轻量列表（池化复用 `{ x, y, radius }` 对象数组，避免每 100ms 分配大量对象）。

| 来源 | 坐标与半径 | 启用条件 | 备注 |
|---|---|---|---|
| 玩家主角 | `player.entity` 的 `transform.position`；`local.playerRadius`（默认 760） | 主角实体存活且未处于「特殊剧情昏迷隐藏」状态（`playerSpecialFaint` 期间若主角被收走，由大旗接管视野；若昏迷但躺在原地，保留一半半径 `playerRadius * 0.5` 或由配置决定，首版定为**躺在原地照常提供视野**，实现最简单且不黑屏） | 始终存在（只要 `mode !== 'off'`） |
| 主将大旗 | `MainBannerSystem` 维护的大旗世界坐标（实现时核对 `MainBannerSystem` 的位置 getter 或旗实体 transform）；`local.bannerRadius`（默认 960） | 大旗已立起且存活/未收纳；大旗处于「跟随主角」状态时其位置即主角附近，自然合并 | 呼应「大旗所在即军势所在」，插旗推进即开图 |
| 友方静态建筑 / 哨塔 / 营地 | 建筑 placement/实体的 `x, y`；`local.structureRadius`（默认 700） | 归属阵营 `factionId` 与玩家阵营相同（`playerFactionId`），或中立友方营地（由场景配置标签 `providesVision: true` 显式声明） | 扫描场景 placement 列表用缓存，仅建筑增删或归属变化时重扫，不每帧遍历全场景实体 |
| 临时视野源 `tempViewers` | 固定坐标 `(x,y)` 或跟随实体 `entityId`（每 tick 解析一次坐标）；`radius` 由 `fogOfWar.command` 指定 | 未到期（`remainingSeconds > 0`）且未被移除；`target` 含 `'local'` 或 `'both'` | `revealArea(mode:'reveal')` 内部也是注册一个带 `durationSeconds` 的临时视野源，统一走同一通道 |

**斜 45 度地面椭圆视野（2026-12-30 调整）**：地面上的视野在斜 45 度视角下投影为横宽竖扁的椭圆而非正圆。所有局部视野源（玩家、主将大旗、友方建筑、局部临时视野源）在网格盖章时统一使用椭圆半轴 `rx = 视野半径(radius)`、`ry = rx × local.visionEllipseYRatio`（默认 `0.7071 ≈ sin45°`；设 `1` 恢复正圆，设 `0.6` 对齐营火地面光罩的纵向压扁比），`visible` 与 `explored` 同步按椭圆推进。因此主画面雾布、小地图雾、暗区敌人和伏兵显形、tactical 伏兵暴露区（暴露椭圆两轴同步乘 `factor`）与 `bypassAmbush` 全亮区都保持同一椭圆几何。`meleeSenseRadius` 近身物理警觉距离与战略大地图情报圈（`strategic.*Radius`）仍保持正圆不变；命名探索区域 `exploreAreas` 与 `revealArea(mode:'explored')` 显式区域半径仍为正圆。

**明确不作为局部视野源的项**：
- 普通己方小兵个体（D4）。
- 相机本身 / 自由指挥镜头中心（D10）：镜头拉到离主角 1000px 外时，屏幕里照样盖迷雾（未探索区全黑、已探索区暗色），只有主角/大旗/建筑实际照亮的地方才清晰。**但穿透标记与 `taskMarkers` 小地图指引仍正常显示**，方便玩家在自由镜头下指挥己方单位向目标移动。

---

## 2. 更新节流与立即刷新条件

`FogOfWarSystem.update(dt)` 每帧被调用，但局部网格重算受控：
1. 距离上次重算时间 `< 1 / updateHz`（默认 0.1s）且**未发生立即刷新事件** → 不重算网格，仅跳过（`displayAlpha` 也只在重算 tick 推进插值，10Hz 插值 + `drawImage` 双线性平滑已足够顺滑，人眼无感）。
2. 到达 10Hz 周期时，比较上次记录的各持久视野源坐标签名（量化到 `cellSize * 0.25` 即 16px 格），若签名未变且视野源数量未变 → 跳过重算（玩家站立不动时 `visible` 零开销）。**注意**：`visible` 不动时 `displayAlpha` 若已收敛到目标值也跳过像素写入（靠 `displayRevision` 不递增表达）。
3. **立即重算（`requestImmediateRefresh`）**无视 10Hz 间隔与位移阈值，下一行代码或当帧同步重算，用于：
   - 场景初始化 / 读档 `restoreState` 完成；
   - `onAmbushReleased` 伏兵解除埋伏（`ArmyCommandSystem.js:587` 回调，保证伏兵跳出瞬间立即显形）；
   - `fogOfWar.command` 执行 `revealArea` / `addTempViewer` / `removeTempViewer` / `setGlobalReveal` / `setMode`（剧情揭开迷雾当帧就要亮，不能等 100ms 让玩家看出延迟）。

---

## 3. 主画面渲染管线接入（`SceneRenderPipeline.js`）

### 3.1 挂载位置与原因（实查行号锚点）

`src/core/scene/SceneRenderPipeline.js` 当前结构：
- `WORLD_PHASE_NAMES`（L23-26）：`['renderBackground', 'renderGroundMarkers', 'renderPickups', 'renderWorldObjects', 'renderWorldEffects']`。
- 默认 `worldLayers`（L97-103）共 5 项，渲染循环在 L345-358：`ctx.save()` → `ctx.translate(-viewBounds.left, -viewBounds.top)`（未来叠加 `camera-zoom-arpg-slg` 的 `scale(zoom, zoom)`）→ 依次执行 `worldLayers` → `ctx.restore()`。
- `screenLayers[0]`（L104-120）是大气/夜色时间蒙版，且 L362 硬编码 `this.screenLayers[0](scene, ctx)`。

**接入方案**：
1. `WORLD_PHASE_NAMES` 数组末尾追加 `'renderFogOfWar'`，使 `frameProfile` 能单独统计本层耗时（新增第 6 个相位名，不影响前 5 个相位名对齐）。
2. 默认 `worldLayers` 数组末尾追加第 6 项 `(scene, ctx) => this._renderFogOfWar(ctx)`。
3. `_renderFogOfWar(ctx)` 内职责顺序：
   - 短路：场景未开启 `fogOfWar`（或 debug override 为 `'off'`）→ 直接 return，零开销。
   - 调 `FogOfWarRenderer.drawWorldFog(ctx, viewBounds)`：取 `this._viewBounds`（L347 已缓存，且与 `ctx` 的世界变换一致），按 9 参 `drawImage` 把离屏雾布对应区域画到世界矩形。
   - 紧接着在同一个回调内调用 `this._renderFogPiercingMarkers(ctx)` 画**穿透迷雾的任务指引光圈**（见 §4.3）。因为仍在 `worldLayers` 内部，世界坐标系一致，无需手算屏幕坐标，且数量少、开销极低。

**放在 `worldLayers` 末尾的四个收益**：
- 自动继承 `ctx` 的世界平移与缩放变换，天然兼容 0.5x~2.0x 缩放和 V 键自由镜头（D10），不需要额外做 `worldToScreen` 换算。
- 位于 `renderBackground`（地面）、`renderGroundMarkers`（地面标记）、`renderPickupItems`（掉落物本体）、`renderWorldObjects`（实体、树木、建筑、阴影）以及 `_renderWorldEffects`（世界层特效）**之后**，一张雾布就能盖住所有这些世界层内容。
- 不触碰 `screenLayers` 顺序，不影响 `screenLayers[0]` 大气层硬编码和 `UI_CHROME_HIDDEN_SCREEN_LAYERS` 名单。
- 屏幕层里的 `tutorialSystem.render`（L128）、任务追踪 HUD（L135）、`mainBannerSystem.render`（L133 大旗指挥圈）、按钮组、小地图全部在 `ctx.restore()` 之后绘制，**天然位于迷雾层之上、完全不被迷雾压暗**。

### 3.2 `FogOfWarRenderer` 离屏雾布与柔边数学

- 离屏 canvas 尺寸 = `cols × rows`（默认 400×225，与网格 1 格对应 1 texel）；持有 `ImageData(cols, rows)` 复用，不每帧 `new`。
- 像素填充规则（仅当 `displayRevision` 变化时执行）：
  - 读 `displayAlpha[i]`（0~255），写入 `data[4i] = colorR`、`data[4i+1] = colorG`、`data[4i+2] = colorB`、`data[4i+3] = displayAlpha[i]`。
  - 若只是局部区域变化可传 `dirtyRect` 给 `putImageData(imageData, 0, 0, dirtyX, dirtyY, dirtyW, dirtyH)`（可选优化；400×225 全图 `putImageData` 在 10Hz 下开销也极小）。
- 每帧绘制（`drawWorldFog`）：
  - 计算 `viewBounds` 覆盖的源格范围并**向外扩 1 格**（防双线性采样在源矩形边缘外溢半 texel 导致边界露亮线）：
    - `sx0 = max(0, floor((viewBounds.left - originX) / cellSize) - 1)`
    - `sy0 = max(0, floor((viewBounds.top - originY) / cellSize) - 1)`
    - `sx1 = min(cols, ceil((viewBounds.right - originX) / cellSize) + 1)`
    - `sy1 = min(rows, ceil((viewBounds.bottom - originY) / cellSize) + 1)`
  - 若 `sx1 <= sx0 || sy1 <= sy0`（镜头在 region 网格外）→ 用纯色 `fillStyle = rgba(color, unexploredAlpha)` 画满 `viewBounds` 兜底（地图外恒为未探索墨黑，不露白底）。
  - 否则 `ctx.save()` → 确保 `ctx.imageSmoothingEnabled = true` → 一次 9 参 `drawImage(fogCanvas, sx0, sy0, sx1 - sx0, sy1 - sy0, originX + sx0 * cellSize, originY + sy0 * cellSize, (sx1 - sx0) * cellSize, (sy1 - sy0) * cellSize)` → `ctx.restore()`（恢复平滑标志与任何外部状态）。
  - **柔边原理**：texel 中心对应世界坐标 `originX + (col + 0.5) * cellSize`，因此相邻格透明度在格中心间距（64px）内自然线性过渡，视野边缘自带 64px 宽平滑羽化，无马赛克方块感，也无需逐格算圆角多边形。

### 3.3 三条 Canvas 性能红线（严禁违反）

1. **禁止逐格 `ctx.fillRect` 画迷雾**：会产生几百次 draw call 和生硬方块锯齿。
2. **禁止每帧使用 `ctx.filter = 'blur(...)'` 或 CSS filter 做羽化**：在手机、Capacitor Android、小游戏宿主（`HostBackendDefaults` 小游戏强制回退 Canvas2D）上性能极差且部分宿主不支持；低分辨率 canvas 双线性放大即为零成本羽化。
3. **禁止在主画布上用 `globalCompositeOperation = 'destination-out'` 擦洞**：会把已绘制好的地形、树木和角色一起擦成透明露出网页背景！雾像素 alpha 只允许在离屏 `FogOfWarRenderer` 的 ImageData 里计算，主画布永远只做普通源覆盖（`source-over`）`drawImage`。

---

## 4. 显式信息门控与穿透标记清单

> 核心认知：**「已探索不可见」雾是半透明的（alpha ≈ 0.48），半透明雾盖不住高对比血条、红圈、伤害飘字与发光特效**。因此除了雾布本身，必须在各绘制入口做显式 `isVisible` / `isEnemyEntityRenderable` 判断。

### 4.1 门控清单（精确到现有文件/锚点）

| 元素 | 位置锚点（2026-12-29 实查） | 门控规则 | 豁免/保护规则 |
|---|---|---|---|
| **场景敌方实体本体（及挂在实体渲染内的血条/名字）** | `SceneRenderPipeline.js` L474 `if (!this._isEntityVisible(entity)) continue;` 与 `_isEntityVisible(entity)` 定义处（L802） | 在 `_isEntityVisible` 内追加：若 `fogOfWar.isEnemyEntityRenderable(entity)` 为 `false` → 返回 `false` | **玩家本人、己方/同盟单位、尸体（可配：尸体在未探索区不画，已探索区保留——推荐非己方尸体也跟随 `visible` 显示，避免已探索区满地留尸体而活着的怪反而看不见的怪异感，统一只按 `isEnemyEntityRenderable` 判定非己方尸体）**；任务关键 NPC（`entity.questCritical === true` 或 `entityTags` 含剧情保护标记，见 §4.3）可配置豁免，但首版默认**活体任务 NPC 在不可见格也不显示本体、只保留穿透任务光圈与小地图任务标记**（防止未探索深处老远看见 NPC 模型剧透） |
| **独立于实体队列绘制的头顶血条 / 名字 / 信息标签** | `EntityRenderer2D.js`（若其内部自绘血条名字，随 `_isEntityVisible` 已剔除则自动不画）、`SceneHudUpdater.js` / `CombatPresentation.js`（屏幕层血条/280px 名字门控处） | 凡不走 `_isEntityVisible` 的独立血条/名字循环，绘制前补一次 `isEnemyEntityRenderable(entity)` 判断；非敌方目标检查 `isVisible(x, y)` | **玩家自身血条、玩家已锁定且处于可见状态的目标血条**永不隐藏（目标一旦离开视野自动隐藏）；M1 实现时先 grep 血条与名字实际绘制函数确认挂载点，不盲改 |
| **Boss / 敌方技能预警 telegraph** | `SceneRenderPipeline.js:1074` 注释锚点（「Boss 攻击预警（telegraph）：世界坐标虚线框，与玩家技能指示器同通道」）及 telegraph 数据生成处 | 来源 `entity`（或 telegraph 携带的 `ownerId/sourceEntity`）不可见（`!isEnemyEntityRenderable(source)`）→ 不绘制该预警框；若无来源实体则按预警中心 `isVisible(x, y)` 判定 | 玩家自身技能指示器、己方单位预警**始终正常绘制**；M2 配合敌方索敌守卫后，不可见敌人在未显形前不会进入对玩家出手流程，杜绝「看不见人却踩中红圈」 |
| **地面掉落物光晕** | `SceneRenderPipeline.js:122` `_renderGlowHalos(ctx)`（屏幕层大气之后） | 光晕中心世界坐标 `!isVisible(wx, wy)`（且 `local.glowInExplored === false`）→ 跳过该光晕 | 掉落物本体在 `renderPickupItems` 里，建议同时按 `isVisible` 过滤（探索过的空地上不残留「幽灵装备」贴图，捡起来却没了——**掉落物本体与名字统一只在 `isVisible` 时画**，避免玩家看见暗色雾里有个装备捡不到） |
| **掉落物名字文字** | 现有「280px 距离门控」绘制处（见 project_memory 170 行规则） | 在 280px 距离判断旁并列 `isVisible(item.x, item.y)` | 仅当前可见掉落物显示名字 |
| **世界/屏幕层战斗特效与伤害飘字** | `screenLayers` 内 `skillEffects.render`（L123）、`combatEffects.render`（L125）、`floatingTextManager.render`（L126） | 在渲染入口或数据源侧按特效/飘字绑定的世界锚点过滤：锚点 `!isVisible(wx, wy)` → 不画 | **玩家自身受到的伤害/治疗飘字豁免**（即使来源在雾里，玩家挨打必须有数值反馈）；己方可见单位施放的技能特效豁免 |
| **空间交互提示（E 键提示 / 可交互描边）** | `SceneWorldInteraction` / `EntityInspectAdapter` 相关候选 | **逻辑候选照常计算**（D7），仅当目标点 `isVisible` 为 true 时显示头顶提示图标；若玩家在已探索不可见区走到可互动物旁，交互提示可在玩家 200px 近身圈内豁免显示（保证玩家贴着箱子不会被雾挡住提示） | 交互动作本身不受迷雾拦截 |

**关于 `_isEntityVisible` 门控是否会影响游戏逻辑的重要说明**：
- `_isEntityVisible` 仅用于 L471-482 构建**渲染排序队列 `_entityQueueItems`**，不参与 ECS 更新、碰撞、移动或 AI。因此把它加上迷雾过滤只影响「画不画」，绝不影响「逻辑存不存在」。
- 「玩家会不会在雾里撞到隐形敌人？」：普通敌人在 `visible` 格立即显形，玩家能看见任何即将贴身（碰撞距离几十 px）的非伏兵敌人；伏兵虽然在暴露半径外不显形，但其暴露半径（如 `760 * 0.3 = 228px` 或空地 `418px`）**远大于碰撞半径（几十 px）**，玩家还没碰到伏兵，伏兵早已进入暴露距离显形。逻辑自洽无「撞隐形人」问题。

### 4.2 静态树木/植被的遮挡小提示

- 玩家躲进树林边缘时，不做「树叶半透明」或复杂 LOS 遮挡（首版明确不做视线遮挡 raycast），圆形视野内的敌人照常显示（代表主角拨开了近处枝叶观察）；树林的核心战术作用体现在**敌方伏兵的 `ambushRevealFactorForest` 低暴露系数**上。这样把「树林隐蔽」价值集中在伏兵机制上，规则简单、策划一句话能跟玩家讲明白。

### 4.3 穿透迷雾标记（`_renderFogPiercingMarkers`）实现契约

在世界层 `_renderFogOfWar` 画完雾布之后立即执行（同一世界坐标系）：

1. **任务金色指引光圈**：读取与 `_renderGroundMarkers` 相同的任务地面标记数据源（实现 M1 时读 `_renderGroundMarkers` 函数体确认其 provider，抽出纯数据查询或调用其单标记绘制函数，不复制业务逻辑），对**当前激活且已解锁追踪**的任务目标光圈重绘一次（未探索、已探索、可见区均可画，雾区内透明度取原值即可保证醒目）。非追踪状态/未接取任务的目标不穿透（防剧透全图所有任务）。
2. **已激活传送点光圈**：当 `local.teleportMarkerPierce !== false` 时，仅对「已解锁/已激活」传送点补画光圈；**必须读取与现有传送点抑制相同的 `isCombatActive`（`scene.combatSystem?.isInCombat?.()`）状态，战斗激活时一律不画**（遵守 project_memory 第 58 条战斗传送点抑制裁定，不允许迷雾穿透功能把战斗中隐藏传送点的规则破坏掉）。未激活传送点在 `isExplored` 为 true 时才正常显示。
3. **屏幕边缘方向指引（可选，首版可不做新 UI）**：首版不新造屏幕边缘箭头组件，靠「穿透金色地面光圈 + 小地图 `taskMarkers` 常显 + 现有任务追踪面板」已足够指引玩家找到任务点；若后续策划反馈还需要屏幕外箭头，作为独立小增强追加。

---

## 5. 伏兵显形与敌方索敌守卫规则（里程碑 M2 战术层）

> 仅在 `mode === 'tactical'` 时启用本节规则；`visual` 与 `off` 完全跳过本节，保证对现有战斗 AI 零回归。

### 5.1 伏兵显形判定（`isEnemyEntityRenderable(entity)` 完整判定树）

1. `!config.enabled || mode === 'off' || debugOverride === 'off'` → `true`。
2. 实体不存在或无位置 → `true`（不拦截异常实体原有渲染流程）。
3. 实体阵营为玩家阵营或同盟（非敌方）→ `true`（己方单位在大雾里自己的兵当然看得见，由己方单位提供的视野外情形极少；若想严格按格，己方小兵在 `visible` 外仍显示自己，符合 ARPG 直觉）。注意：己方实体若完全离主角/大旗十万八千里（例如另一张地图上的驻守兵投射到本场景外）本来就不在场景里，不受此影响。
4. 敌方非伏兵（`!isAmbushEntity(entity)`）→ 返回 `isVisible(pos.x, pos.y)`（受 debug `'allExplored'` override 时恒 true）。
5. 敌方伏兵（`isAmbushEntity(entity)` 为 true）：
   - 取所有当前激活局部视野源 `{ x, y, radius }`，若存在任一视野源满足 `dist²((pos), (viewer)) <= (viewer.radius * factor)²` → `true`；
   - `factor` 取值：先判定伏兵 `pos` 是否处于「树林隐蔽区」——是则 `local.ambushRevealFactorForest`（默认 0.3），否则 `local.ambushRevealFactorOpen`（默认 0.55）；
   - 全部视野源都不满足 → `false`（即使伏兵恰好站在主角的 `visible` 网格覆盖边缘内，只要还在暴露半径外，就保持潜伏不显示）。
6. `isAmbushEntity(entity)` 判定口径（兼容项目两种存储）：`entity.getComponent?.('commandState')?.stance === 'ambush'`（对齐 `ArmyCommandSystem.js:2394` 读法）或 `entity.command?.stance === 'ambush'` / `entity.commandState?.stance === 'ambush'`（对齐 `ArmyCommandSystem.js:562, 741` 的 `command.stance` 形态）。实现 M2 时先读 `ArmyCommandSystem.applyAmbush`（L1287-1315）确认写入的确切字段，统一收敛在这一个函数里判断。

### 5.2 树林隐蔽区判定（与现有伏兵容量同源）

- 实查锚点：`src/systems/ArmyProject.js:84` `resolveAmbushCapacity(trees)`；`src/core/scene/SceneArmyOrderFlow.js` 计算 `group.hidden` 的地方（M2 实现时读该函数确认 `group.hidden` 是按什么范围/树林对象聚合出来的）。
- **统一原则**：「能产出伏兵容量的树林」就是「给伏兵提供 `forest` 隐蔽系数的区域」。M2 实现时优先抽取/复用现有判定伏兵所在树林的逻辑（例如判断 entity 当前所在树林区域或距某 tree 对象 < 树冠半径），由场景或 `ArmyCommandSystem` 提供一个轻量查询钩子（如 `isPositionInAmbushCover(x, y)` 或注入 `isForestAt(wx, wy)` 回调），`FogOfWarSystem` 不自己另搞一套树林碰撞判定。若该位置无任何树林信息则按空地系数处理。

### 5.3 `releaseAmbush` 即时刷新接线

- `ArmyCommandSystem` 已有回调钩子 `this.onAmbushReleased?.({ armyId, entity, reason, count: released })`（L587），事件载荷含 `armyId`、`reason`（`'damaged'` / `'engaged'` 等）与 `count`。
- M2 装配处（`SceneGameplaySystemAssembler` 或场景装配文件）在不覆盖原有 `onAmbushReleased` 业务处理的前提下（**用链式包裹 `const prev = sys.onAmbushReleased; sys.onAmbushReleased = (p) => { prev?.(p); fogOfWar?.requestImmediateRefresh('ambushReleased'); }`**），确保原有逻辑与迷雾即时刷新都执行，且不受回调赋值先后顺序影响。
- `releaseAmbush` 把单位 `stance` 从 `'ambush'` 改掉后，`isAmbushEntity` 立即为 false，重算后只要它在 `visible` 格内就会立刻显形；若它跑出 `visible` 格但仍处于玩家近处暴露半径内呢？按 D9 口径：**一旦脱离埋伏（非 `ambush` 态）就按普通敌人规则走 `visible` 网格**——为确保玩家在身边打出来的伏兵不会「解除埋伏后因还在 `visible` 边缘外而再次消失」，补一条清晰规则：**因 `damaged` / `engaged` 解除埋伏的单位，附带一个持续 `6` 秒（可配常量）的「已被惊动」标记（存在单位上的轻量标记或 FogOfWarSystem 内的短时 Set），该期间忽略 `visible` 格限制直接可见（除非它跑出了玩家屏幕 1.5 倍半径外——简单起见首版定为：解除埋伏后 6 秒内只要在 `viewBounds` 内就强制可见）**。这样避免「怪跳出来打我，我跑出一步它又在雾里隐身」的灵异体验，且实现极简。

### 5.4 敌方被动索敌视野守卫（`isEnemyUnitPerceivable`）

- **作用位置**：敌方 AI 选择玩家/己方单位为攻击目标的地方（M2 实现前先 Grep/Read 确认：主角与敌方 `aggroRadius` 索敌在 `ArmyCommandSystem` 与单体 AI/Combat 索敌里的具体入口，例如 `ArmyCommandSystem.js` 的 `aggroRadius` 过滤处与 `CombatSystem`/`AISystem` 的目标搜索循环）。**只加在「敌方 AI 搜寻新目标」的过滤条件里**，不改 `CombatTargetSelector` 中玩家主动攻击的判定（除非玩家主动点击了可见敌人——可见敌人在 UI 上已经选得中了）。
- **判定公式（定稿）**：`isEnemyUnitPerceivable(attacker, target)` 在 `tactical` 模式下返回：
  - `isVisible(attacker.x, attacker.y) || dist(attacker, target) <= meleeSenseRadius`
  - 其中 `meleeSenseRadius` 默认 `140` px（近身听声/察觉圈，常量或配置项）。
- **人话解释与对称闭环**：
  - **敌人在明处（你能看见它，`isVisible(attacker) === true`）**：它照常可以索敌攻击你——不会出现「你站在视距边缘白嫖敌人、敌人站着不还手」的信息不对等漏洞。
  - **敌人在暗处（你看不见它，`isVisible(attacker) === false`）**：它不能从黑雾里远程狙击你，只有当你贴近到它 140px 近身圈时才允许它索敌。
  - **闭环保证**：主角 `visible` 半径（默认 760px）远大于 140px，只要你走近到能激怒它的距离，早已先进入你的 `visible` 视野把它照亮（使 `isVisible(attacker)` 变为 true），敌人便立即恢复完整索敌与射程开火，绝不会站着挨打。
- **边界**：已生成的投射物（箭矢/法术弹道）在飞行途中即使目标进入雾区也不销毁；正在进行的近战攻击动作不强行打断。

---

## 6. 场景小地图 `Minimap.js` 接入（里程碑 M1）

实查锚点：
- 小地图离屏缓存：`_computeRenderSignature()`（L586-634）与 `render(ctx)`（L642 起，注释明确「10Hz 离屏缓存 + 每帧单次 blit」，`_renderCache` 离屏 canvas 尺寸随展开态变化 L647-652，主帧只 `drawImage(this._renderCache, ...)` L674）。
- 数据源字段：`enemyMarkers`（L608，元素含 `{ x, y, relation, general }`，`relation` 取值 `'self' | 'ally' | 'neutral' | 'hostile'`）、`taskMarkers`（L618）、`npcPositions`（L626）。
- 底图绘制：`render` 的离屏重绘段内 `ctx.drawImage(...)` 绘制 `_bgImageCache` / `_belowDecoCache` / `_groundDecoCache`（L451、468、476、480、483）。

**接入步骤**：
1. 通过 `minimap.fogOfWarProvider = () => scene/context 的 FogOfWarSystem`（在场景装配处一次性注入，找不到时返回 null 表示无迷雾，兼容编辑器预览等无场景环境）。
2. `_computeRenderSignature()` 末尾混入 `fogSys?.visionRevision | 0`（以及 debug override 版本号，可将 override 版本并入 `visionRevision`）。当玩家不动且迷雾 `visible` 也未变化时，签名不变 → 小地图离屏缓存不重绘，**维持现有零重绘优化**。
3. 在 `_renderCache` 离屏重绘流程中：
   - 画完地形底图（`_bgImageCache` / deco 缓存）之后、画任何标记之前，若迷雾激活，从 `FogOfWarRenderer` 取（或借用）局部雾布，按当前 `_sourceX / _sourceY / _sourceW / _sourceH` 映射的世界范围计算源格矩形，`ctx.drawImage(fogCanvas, ...)` **一次调用**叠在小地图底图上（小地图缓存每 100ms 最多重绘一次，多这一次 drawImage 成本几乎为 0）。
     - 注意：`FogOfWarRenderer` 的主雾布 ImageData 只在 `displayRevision` 变化时更新，小地图直接复用同一张 `fogCanvas` 源即可，无需为小地图再建第二张雾布！
   - `enemyMarkers` 绘制循环：
     - `relation === 'self' || relation === 'ally'` → **照常绘制**（己方/友军位置常显）。
     - `relation === 'hostile' || relation === 'neutral'` → 仅当 `fogSys.isVisible(marker.x, marker.y)` 为 true 时绘制（小地图敌点标记粒度不带 entity 引用，统一按所在格 `visible` 判定，简单高效；若 marker 附带可选 `entity` 引用则优先调 `isEnemyEntityRenderable` 让伏兵红点也遵守暴露规则——**推荐支持可选 `marker.entity` 或 `marker.entityId` 关联**，由场景层组装 markers 处传入，这样小地图上的伏兵红点不会比场上模型更早暴露！未传时退化为 `isVisible`）。
   - `taskMarkers`：**不过滤**，任务标记穿透常显（D6）。
   - `npcPositions`：仅当 `isVisible(p.x, p.y)` 时绘制普通 NPC 点（防止探索过的村子人走了还留点）；任务 NPC 已由 `taskMarkers` 穿透保证。
4. 展开态（`minimap.expanded === true`）：`SceneRenderPipeline` L162/L174 都调用同一个 `minimap.render(ctx)`，内部共用 `_renderCache` 重绘逻辑，**自动同时生效，无需额外代码**。若展开态有独立的非缓存绘制分支（M1 实现时通读 L642-860 确认），则同样补上 `enemyMarkers` 过滤与雾布叠加。

---

## 7. 性能预算与 2D/3D 边界

### 7.1 2D 模式性能预算（桌面与手机同结构）

| 项目 | 频率 | 估算开销 | 说明 |
|---|---|---|---|
| 主画面雾层绘制 | 每帧 1 次 `drawImage`（9 参源矩形裁剪） | ≈ 0.01 ~ 0.03 ms | GPU/Skia 贴图 blit，随 `imageSmoothingEnabled` 缩放 |
| 穿透任务光圈补画 | 每帧数次弧线绘制 | ≈ 0.01 ms | 仅当前追踪的少量任务目标 |
| 实体队列门控 | 每帧每个非己方实体 1 次数组下标直查 | ≈ 0.01 ~ 0.03 ms（百级实体） | 纯整型运算，零分配；剔除了不可见实体反而**省下**它们的排序、绘制、骨骼与血条开销，迷雾区外越卡的场景减负越明显 |
| 局部网格重算 + ImageData 像素更新 | 10Hz 且仅签名变化或插值未收敛时 | ≈ 0.2 ~ 0.5 ms / 次（摊每帧 < 0.05 ms） | 静止期 `displayRevision` 收敛后完全不执行像素写入 |
| 小地图 | 主帧仍是原有 1 次 `drawImage(_renderCache)` | **主帧零新增开销** | 10Hz 离屏重绘多 1 次 drawImage 与少量红点判断 |

### 7.2 3D 场景边界（首版明确不做）

- 项目存在 Three.js 后端（`src/rendering/backends/EntityView3D` 等，`example/sanguo_zhangjiao_3d`），Three.js 画面渲染在 WebGL Canvas 上，若 WebGL Canvas 独立于 2D 主画布，2D `FogOfWarRenderer` 盖不住它。
- **首版约定**：模块 B 与 C 仅针对 **Canvas2D 后端**（`Canvas2DBackend`，含小游戏强制回退路径）。3D 场景下 `SceneRenderPipeline` 不走本 2D 雾层（或 3D 宿主下 `FogOfWarRenderer` 检测后端非 2D 直接跳过），仅允许模块 C 的 HTML/2D UI 层（`WorldMapPanel`）正常工作。
- 后续若要在 3D 场景支持战争迷雾，独立立项用 Three.js `DataTexture` 做地面雾贴花 + 实体 `mesh.visible` 按 `isEnemyEntityRenderable` 同步即可，查询 API 已在本规格预留，无需改 `FogOfWarSystem` 核心。
