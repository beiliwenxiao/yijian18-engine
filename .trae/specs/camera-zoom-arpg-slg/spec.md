# 相机缩放（ARPG ↔ 战术 SLG）与战略大地图衔接设计规格

> 状态：M1~M4 已实现（未跑测试，待实测） · 2026-12-29
> 范围：本文件仅为设计规格，不包含实现代码，未修改任何 src 文件。
> 核心结论：放大（至 2.0x）天然更省；战术缩小（至 0.5x，手机 0.6x）在「视野按 `loadedCoverage` 钳制 + 0.85x 以下表现降级」下可稳定支撑；战略全图不在主场景硬拉，交由已有 `WorldMapPanel`（方案 A）承接。逻辑模拟（AI/战斗/移动/碰撞）零改动。

---

## 1. 已拍板决策记录

| # | 决策点 | 最终取值 | 理由 | 事后推翻的改动面 |
|---|--------|----------|------|------------------|
| D1 | 战略全图承接方式 | **方案 A**：主场景只做战术缩放；缩至下限触底继续缩小、或显式入口，切换到已有 `WorldMapPanel`；不扩流式、不在主场景实例化全图实体 | 流式只加载玩家周围 3×3 chunk；为看全图扩 5×5/7×7 会让场景加载、placement 实体、AI/碰撞模拟与地面离屏缓存成倍膨胀，且缩到 0.3x 角色只剩十几像素无可读性。`WorldMapPanel` 已有底图缓存、军团/城池/势力标记、`_zoom` 与捏合缩放 | **小**：推翻只需把「缩至下限继续缩小」的回调改指别处（如主场景内嵌投影层），或放开流式范围；M1~M3 的相机与降级成果完全不受影响 |
| D2 | 连续缩放开放范围 | 桌面（非 `isMobileLayout`）：**0.5x ~ 2.0x**；手机（`scene.isMobileLayout === true`）：**0.6x ~ 2.0x**；滚轮指数缩放 + 平滑趋近 | 默认 chunk 1280×720 时，0.5x 对应视野 2560×1440，半宽 1280、半高 720 恰好等于玩家相邻一格已加载余量（配合 M2 的 coverage 钳制可严格保证不越界）；手机下限 0.6x 将可见面积增幅从 4.0 倍压到 2.78 倍 | **极小**：只改上下限常量与每帧 clamp，不改公式与结构 |
| D3 | ARPG 跟随 ↔ SLG 自由镜头切换 | **滚轮只调远近 + 显式切换「自由指挥镜头」**。锁定跟随时滚轮缩放相机始终跟玩家；显式切到自由指挥后镜头脱离玩家平移；切回时平滑拉回玩家。默认热键 **`V`**（代码与 `UILayout.desktop.json` 均未占用），支持 `LAYOUT_HOTKEY_BINDINGS` 风格可配与 `InputHints` 文案同步 | 避免玩家拉远看风景时镜头误脱离角色；`F` 已被亲卫队操作条占用、`M` 已被世界地图占用，不抢现有键；提示文案与真实按键同源，满足「按钮写法与 UI 编辑器提示文本匹配」规则 | **极小**：切换入口就是单个 `toggleCommandCamera()` 方法，改热键/按钮只动注册表与提示配置 |

### 1.1 随决策一并锁定的派生取值（无需再拍板，实现按此执行）

| 项 | 取值 | 说明 |
|----|------|------|
| 战术降级（L2）启用阈值 | `zoom < 0.85` 启用，回升到 `zoom >= 0.88` 退出（迟滞 0.03） | 防止滚轮在阈值附近来回开关表现导致闪烁 |
| 装饰 LOD 阈值 | `zoom < 0.65` 跳过小型纯装饰，回升 `>= 0.68` 恢复 | 独立迟滞，只影响表现不影响碰撞/采集实体 |
| 平滑缩放手感 | `zoom` 每帧按 `1 - exp(-k*dt)` 趋近 `targetZoom`（建议 k≈18，约 0.1s 收敛），锚点优先鼠标位置 | 缩放过程中 `viewBounds` 连续变化，所有按 `viewBounds` 剔除的层自动跟随 |
| 功能归属 | 引擎相机/输入表现层能力（同 M 键大地图），**默认全量开放，不走任务系统触发** | 若后续策划要求「某任务后解锁 SLG 视角」，由任务系统改一个全局变量/黑板键，相机初始化读取即可，不反向耦合任务逻辑 |

---

## 2. 现状勘察结论（2026-12-29 实查代码）

### 2.1 对旧规格结论的两处修正

1. **`InputManager` 已有完整滚轮通道**（旧 `world-map-overlay` 规格「没有 wheel 通道」结论已过时）：
   - `src/core/InputManager.js:162,188` 在 canvas 监听 `wheel`（`{ passive: true }`）。
   - `handleWheel`（L295-299）累计进 `wheelDelta` 并按 `deltaMode` 换算。
   - `consumeWheelDelta()`（L305-310）取走并清零，注释明确：**「同一帧只应有一个消费者」**。
2. **`WorldMapPanel` 已实现缩放与捏合**（旧规格「首版不做缩放」已过时）：
   - 已有 `_setZoom(nextZoom, anchor)`（`src/ui/WorldMapPanel.js:1037`）支持「以锚点为中心缩放、锚点下内容不动」；`_zoomLimits()`（L1024）计算合法区间。
   - `open()`（L254-296）每次会重置 `_zoom = 1` 并调用 `_centerOnPlayer()`（L1067-1074）。
   - `_centerOnPlayer` 公式：`map = worldToMap(wx, wy)` → `_scrollX = map.x - _viewport.width/2`、`_scrollY = map.y - _viewport.height/2` → `_clampScroll()`。衔接时复用同一公式即可把任意世界坐标放到视口中心。

### 2.2 渲染与坐标链路（为什么改 Camera 一处即可带动全局）

- 主渲染为世界层 + 屏幕层两段（`src/core/scene/SceneRenderPipeline.js:343-358`）：
  - 清屏后 `ctx.save()` → `viewBounds = camera.getViewBounds()` → `ctx.translate(-viewBounds.left, -viewBounds.top)` → 跑 5 个 `worldLayers` → `ctx.restore()`。
  - `worldLayers`：`renderBackground`、`_renderGroundMarkers`、`renderPickupItems`、`renderWorldObjects`、`_renderWorldEffects`。
  - 屏幕层（含大气/夜色 `screenLayers[0]`、HUD、小地图、指令环等）在 `ctx.restore()` 后按逻辑像素绘制，**天然不受 `scale` 影响**。
- 裁剪高度统一：
  - `SceneRenderPipeline` 把 `viewBounds` 存为 `this._viewBounds`（L346-347），传给树影（L430）、实体阴影（L433-436）、地形装饰收集 `collectDecorations`（L466）、粒子深度收集（L467），实体循环走 `this._isEntityVisible(entity)`（L474）。
  - 背景层 `SceneWorldPresentation` 用 `camera.getViewBounds()` 做底色 `fillRect`、世界底图与按 chunk 相交 `renderGround(ctx, bounds)`（`src/core/scene/SceneWorldPresentation.js:30-50`）。
  - 结论：**只要 `getViewBounds()` 返回缩放后的世界视野矩形，剔除与地面绘制自动正确，无需逐层改判断。**
- 坐标转换入口集中：
  - 世界→屏幕：血条/飘字（`CombatPresentation`）、编队 HUD（`FormationHud`）、军令线（`SceneArmyCommandFlow`）、主旗标记（`MainBannerSystem`）均调 `camera.worldToScreen`。
  - 屏幕→世界：点击寻路（`MovementSystem.js:804`）、点选/悬停（`SceneEntitySelection.js:414,428`）、军令输入（`SceneArmyCommandInputFlow.js:1312-1315` 优先 `camera.screenToWorld`）均走相机。
  - `context.camera` 分组结构为 `{ instance, renderer }`（`GameSceneContext.js:18,111`），`SceneRenderPipeline` 用 `context.camera.instance`（`Camera` 实例）；部分输入链拿 `Camera`，部分拿 `Camera2DAdapter`。**因此 zoom 挂在 `Camera` 上，`Camera2DAdapter` 读写同一 `native.zoom`**，两条链路自动一致。
- 现成可复用工具：
  - `SceneCameraBounds.clamp(camera, bounds)`（`src/core/scene/SceneCameraBounds.js:18-36`）：按视野半宽半高把 `camera.position` 夹在 `bounds` 内，注释明确「不拥有跟随时机，只夹紧最终位置」。只需把 L26-27 的半宽半高改为按 zoom 计算（或改用 `getViewBounds()` 宽高），即可用于自由镜头不越界钳制。
  - `WorldStreamingManager.getActiveNineGridCoverage()`（`src/core/WorldStreamingManager.js:197-242`）返回 `{ regionId, rects, envelope }`：
    - **注意字段结构**：`envelope` 是 `{ left, top, right, bottom }`（**没有 `width/height` 字段**）；`rects` 元素带 `left/top/right/bottom/width/height`。
    - `loadedCoverage` 已挂到 `context.world.loadedCoverage`（`SceneStreamingRuntime.js:493-501`）并已传给大气运行时（`SceneRenderPipeline.js:116`）。

### 2.3 输入与快捷键避让事实

- `InputManager.keyMap`（L80-94）把 `WASD` 与方向键全部映射为 `'up/down/left/right'` 角色移动；空格为跳跃、`Q` 格挡、`Ctrl` 飞行、`Shift` 投掷、`R` 闪避。
- `SceneInputBindings` 已占用热键：`B`(背包)、`Esc`(设置)、`M`(大地图)、`F`(亲卫队操作条)、`G`(军团列表)、`J`(任务)、`K`(战报)、`R`(闪避)、`P`(性能面板)，及 `Q/空格/Ctrl/Shift/Z/X` 动作键；布局 JSON（`UILayout.desktop.json`）无 `V`。
- `SceneArmyCommandInputFlow` 已有复杂的鼠标/触屏手势（框选、右键长按 L283、触屏放置、拖拽指令线），自由指挥镜头的平移手势**不得抢占左键点击与右键既有手势**。

---

## 3. 核心数学与边界证明

### 3.1 缩放公式（`Camera`）

设 `zoom`（当前值，默认 1）、屏幕逻辑宽高 `width/height`、相机中心 `position(x, y)`：

```
viewW = width / zoom
viewH = height / zoom

worldToScreen(wx, wy):
  x = (wx - position.x) * zoom + width / 2
  y = (wy - position.y) * zoom + height / 2

screenToWorld(sx, sy):
  x = (sx - width / 2) / zoom + position.x
  y = (sy - height / 2) / zoom + position.y

getViewBounds():
  left   = position.x - viewW / 2
  right  = position.x + viewW / 2
  top    = position.y - viewH / 2
  bottom = position.y + viewH / 2
```

`SceneRenderPipeline` 世界层变换等价替换（与旧 `translate(-viewBounds.left, -viewBounds.top)` 在 `zoom=1` 时逐像素一致）：

```
ctx.translate(scene.logicalWidth / 2, scene.logicalHeight / 2)
ctx.scale(zoom, zoom)
ctx.translate(-camera.position.x, -camera.position.y)
```

（若渲染相机 `position` 与 `viewBounds` 中心存在偏移，用 `-viewBounds.left - (viewW/2 - width/(2*zoom))` 不如直接采用：`ctx.scale(zoom, zoom); ctx.translate(-viewBounds.left, -viewBounds.top)`。因 `viewBounds.left = pos.x - width/(2*zoom)`，`scale(zoom)` 后平移 `(-viewBounds.left, -viewBounds.top)` 恰好把视野左上角映射到屏幕 `(0,0)`，二者严格等价，**推荐后者改动最小**。）

### 3.2 0.5x 不越界的条件与自由镜头平移陷阱

- 九宫格以玩家所在 chunk `(col, row)` 为中心，上下左右各扩 1 个已加载 chunk。
- 当相机跟随玩家（`position == 玩家位置`）且玩家在所在 chunk 内任意位置时，向左已加载余量 = `chunkWidth + inChunkX >= chunkWidth`，向右余量 = `2*chunkWidth - inChunkX >= chunkWidth`。
- 因此**视野半宽 `<= chunkWidth`、半高 `<= chunkHeight`** 时，无论玩家站在中心 chunk 哪个位置，`viewBounds` 都不越出 3×3 已加载区。代入 `width=1280, chunkWidth=1280`：`zoom >= 1280/(2*1280) = 0.5`。
- **动态下限公式**（适配非标准 chunk 尺寸的 region）：

```
safeMinZoom = max(platformMinZoom, logicalWidth / (2 * chunkWidth), logicalHeight / (2 * chunkHeight))
```

  - 默认 1280×720 下，桌面 `platformMinZoom=0.5` 算得 `max(0.5, 0.5, 0.5) = 0.5`；手机 `0.6`。
  - 若某 region 配置 `chunkHeight=540`，则自动抬为 `720/(2*540)=0.667`，保证任何 region 下视野不越界。
- **自由镜头平移陷阱（必须靠 M2 钳制解决）**：一旦镜头中心偏离玩家，`|camera.position - player.position|` 会直接吃掉相邻 chunk 余量。例如 0.5x 下镜头左移 600px，视野左边缘就超出已加载区。**不能只限制 `zoom >= 0.5`，还必须限制自由镜头的最终位置**（见 M2 的 coverage 钳制）。

---

## 4. 分模块设计（按依赖顺序实施）

### M1 — 相机缩放核心与全链路坐标一致

**改动文件与要点**

| 文件 | 改动点 |
|------|--------|
| `src/rendering/Camera.js` | 新增 `zoom = 1`、`targetZoom = 1`、`zoomSpeed = 18`、`setZoomTarget(z, anchorScreen = null)`、`setZoomImmediate(z)`。`update(dt)` 中先做平滑趋近（锚点补偿见下），再执行原跟随逻辑。`worldToScreen` / `screenToWorld` / `getViewBounds` 按 §3.1 改；`isPointVisible`（L196）、`isRectVisible`（L216）、`clampToBounds`（L103，若启用）统一改用 `this.width / this.zoom`、`this.height / this.zoom` 计算半宽半高（保持 `margin` 为世界像素语义） |
| `src/rendering/backends/Camera2DAdapter.js` | 增加 `get zoom()` / `set zoom(v)` 代理 `native`；`worldToScreen` 中 elevation 屏幕偏移改为 `screen.y - elevation * this.kIso * this.native.zoom`（L86）；`isVisible` 已走 `native.isPointVisible` 自动生效；`screenToWorld` 走 `native.screenToWorld` 自动生效 |
| `src/core/scene/SceneRenderPipeline.js` | L348 改为 `ctx.scale(zoom, zoom)` 后接 `ctx.translate(-viewBounds.left, -viewBounds.top)`（`zoom = camera.zoom \|\| 1`）；`this._viewBounds` 照旧记录缩放后的世界矩形供所有 pass 使用 |
| `src/core/scene/SceneCameraBounds.js` | L26-27 的 `halfWidth/halfHeight` 改为基于缩放后视野尺寸（若传入对象有 `getViewBounds` 优先取其宽高，否则 `camera.width / (camera.zoom \|\| 1)`） |

**以鼠标为锚点的平滑缩放（SLG 手感关键）**
- 滚轮缩放瞬间不直接跳 `zoom`，只改 `targetZoom`；为保证缩放动画期间鼠标下的世界点不漂移，记录缩放锚点屏幕坐标 `(ax, ay)` 与对应的固定世界坐标 `W`（缩放前由 `screenToWorld(ax, ay)` 算出）。
- 每帧更新 `zoom` 后调整相机中心，使 `screenToWorld(ax, ay)` 仍等于 `W`（推导：`position.x = W.x - (ax - width/2)/zoom`，`y` 同理）。锁跟随玩家时锚点补偿仅作用于 `position` 当帧，随后被 `update` 的跟随覆写回玩家——**锁定跟随期间锚点恒为屏幕中心**（跟随目标不动点），自由镜头期间锚点为鼠标光标。这一规则既简单又能严格避免跟随抖动。

**滚轮消费与模态共存**
- 主场景消费滚轮的唯一位置：世界输入未被模态层吞掉的帧（参照 `world-map-overlay` 的 `handleModalInput` / `_modalConsumed` 机制：背包、对话、`WorldMapPanel`、设置面板打开或正在消费滚轮时，主场景**不调用** `consumeWheelDelta()`）。
- 遵守「同一帧只有一个消费者」：`WorldMapPanel` 打开时由面板消费（实施时核对 `WorldMapPanel.handleInput` 的滚轮消费点，确保主场景在其之后不抢调）；面板关闭/未打开且世界输入活跃时由相机缩放消费。
- 键盘快捷键补充：`[` / `]` 或 `-` / `=` 不作为首版必须项（避免误碰），首版滚轮 + 双指捏合即可。

**触摸捏合**
- `InputManager` 已维护当前触点 `mouse.points: Map(identifier → {x, y})`（`src/core/InputManager.js:76`）与逻辑坐标换算。
- 自由镜头/锁定跟随下，当触点数为 2 且世界输入活跃时：计算双指间距比值更新 `targetZoom`，中点作为锚点；捏合期间抑制单指点击寻路/点选（复用军令输入流或移动输入里已有的触摸拖动阈值思路，抬起后短时不触发 tap）。

**M1 验收标准**
1. `zoom=1` 时所有坐标转换、剔除与地面绘制结果与改动前完全一致。
2. `zoom ∈ {0.5, 0.6, 0.85, 1.5, 2.0}` 下：点击地面寻路落点、点选敌人/物件、框选坐标、`worldToScreen` 画的血条与军令线位置全部吻合（转换自洽）。
3. 背包 / 对话 / `WorldMapPanel` 打开时滚轮不改变主场景 `zoom` / `targetZoom`。
4. 手机布局（`isMobileLayout=true`）`targetZoom` 最小值被夹到 `safeMinZoom`（默认 ≥0.6），桌面夹到 0.5。

---

### M2 — 显式「自由指挥镜头」与已加载区钳制

**模式状态与切换语义**
- 相机新增独立标志 `commandCameraControl`（不复用 `externalControl`，因为飞行系统也用 `externalControl`，避免切回时把飞行状态错误清掉）：`Camera.update(dt)` 开头改为 `if (!this.target || this.externalControl || this.commandCameraControl) { ...平滑缩放部分仍执行... return; }`（平滑缩放逻辑放在 return 之前，保证自由镜头下滚轮缩放依然平滑）。
- `enterCommandCamera()`（进入自由指挥）：
  1. `commandCameraControl = true`，`zoom` 若高于当前战术舒适值不强制改（保持玩家当前 zoom），若处于近距离特写也不强制拉远，避免打断观察。
  2. 记录 `_savedFollowTarget`（原 target），不销毁 `target` 引用本身；镜头位置保持当前位置起步（不跳变）。
- `exitCommandCamera({ smooth = true } = {})`（返回 ARPG 跟随）：
  1. `commandCameraControl = false`；
  2. 若 `smooth` 为 true 调 `camera.beginSmoothFollow(0.15)`（现有方法，`Camera.js:59`：接近目标后自动恢复即时跟随），若 false 直接吸附回 target。
- 自动退出兜底（防止镜头卡死远离玩家）：
  - 打开对话、过场剧情锁定玩家、玩家死亡重生/复活传送、跨 chunk 场景切换/传送时，强制 `exitCommandCamera({ smooth: false })` 并恢复 `zoom = 1`（场景切换后 chunk 尺寸可能变化，重置最稳）。
  - 按 `V` 或再次点击切换按钮关闭；按 `M` 打开世界大地图再关闭时**不自动改变自由镜头开关**（返回主场景后镜头回到玩家视野内见 M4）。

**自由镜头平移手段（严格避让现有输入）**

| 平台 | 平移方式 | 不冲突保证 |
|------|----------|------------|
| PC | **按住鼠标中键（button === 1）拖拽**；以及**小地图点击/拖动定位**（自由镜头下改设 `camera.position` 而非移动玩家，调用处加一个分支） | `WASD`、方向键、`Space`、右键长按军令手势、左键点选/寻路全部保持原义不动 |
| 手机/触屏 | **单指按住拖动屏幕空处平移镜头**（位移 > 6 逻辑像素判定为 pan，本次抬起不触发点选/寻路）；双指捏合缩放 | 只在 `commandCameraControl === true` 时启用该单指平移分支；跟随时维持原有点击/摇杆逻辑 |

- 平移位移换算：屏幕位移 `(dxScreen, dyScreen)` → 世界位移 `(-dxScreen / zoom, -dyScreen / zoom)`，保证鼠标抓住的地面点跟着手走。

**不越界钳制（保证永不看到未加载空气）**
- 每帧在相机位置更新完成后、渲染之前执行：
  1. 取 `coverage = context.world.loadedCoverage`；若无 `coverage`（非流式单场景），退回 `camera.bounds` 或世界边界，或无界（单场景原逻辑不限制相机，`clampToBounds` 本就未启用，保持现状）。
  2. 有 `coverage` 且 `envelope` 非空时，构造 `bounds = { left: envelope.left, top: envelope.top, width: envelope.right - envelope.left, height: envelope.bottom - envelope.top }`，调用 `SceneCameraBounds.clamp(camera, bounds)`。
  3. 若当前缩放后的 `viewW > bounds.width` 或 `viewH > bounds.height`（理论上已被 `safeMinZoom` 防止，双保险），`clamp` 内的 `Math.min(halfW, width/2)` 分支已保证居中不发散；同时钳制视野四角不得跨出非凸 `rects`（九宫格裁边后实际为矩形，首版用 `envelope` 即可，若 `rects.length` 与满格数不等时保守以「视野中心所在 rect」的外包再夹紧）。
- 玩家继续移动触发九宫格迁移时，`coverage.envelope` 每帧重取，镜头边界自动跟着平移，无需监听流式事件。

**大地图指针呈现规则（用户指定）**：鼠标操作时直接显示系统鼠标（`canvas.style.cursor` 恢复保存原值，不画面板自绘光标）；摇杆操作时隐藏系统鼠标（`cursor = 'none'` 仅在切换时写 DOM，`close()` 强制恢复原 cursor），由 `WorldMapRenderer._renderPadTargetPointer` 在最顶层绘制**圆形目标框**（青色圆环+中心点，按压时半径 12→9），**左摇杆控制目标框移动**（原「左摇杆左右推切军团」让位移除，切军团保留 LB/RB 与方向键左右；目标框钳制在面板范围内，速度 740px/s×推杆分量）。手柄 A 键兼任左键并入局部 `down`（目标框坐标作为本帧 `mouse`），完整复用原有按下/松开 `_press` 点击、拖图、拖令结算链。切回鼠标判据：真实鼠标左键点击，或手柄摇杆未推时 `rawMouse` 位移 >2.5px（排除右摇杆改写 `mouse` 的假位移）。

**手柄右摇杆方向约定**：**上推（`y < 0`）= 缩小（画面变小/视野拉远）、下推（`y > 0`）= 放大（画面变大/视野拉近）**，与滚轮下滚缩小、上滚放大同向。战略大地图 `WorldMapPanel` 内右摇杆完全空闲，已接入 `_handlePadStickZoom`（垂直分量主导 `|y|≥0.4 且 |y|>|x|` 防斜推误触，模拟量连续缩放 `exp(y*2.4*dt)`）：到 4x 上限继续下推时进入**回中式二段确认**（第 1 次弹提示「已到最大缩放，松开摇杆再下推一次返回 ARPG」，一直推着不放不切换；摇杆回中 `<0.25` 后再下推一次立即返回 ARPG `minZoom`）。

**主场景手柄缩放（用户已拍板）**：因主场景右摇杆默认承担手柄战斗瞄准/攻击方向，采用修饰键避让——**按住方向键 ←（`PadButton.DPAD_LEFT = 14`，当前 `NONE_ACTION` 无虚拟键绑定）+ 右摇杆**：上推缩小、下推放大（`exp(y*2.4*dtSec)`，以屏幕中心为缩放锚点 `setZoomTarget(next, null)`）。缩到 `minZoom` 后继续上推走**回中式二段确认**：首次弹提示「已到最小视野，右摇杆回中后再上推一次进入战略大地图」，一直推不回中不切；右摇杆回中（`<0.25`）后再上推一次立即进大地图。松开 D-Pad ← 即恢复纯瞄准。同时 `Camera._updateZoom` 增加秒/毫秒 `deltaTime` 自适应换算（`rawDt > 1` 视为毫秒除以 1000），确保平滑收敛速率稳定。

**快捷键与 UI 提示**
- `SceneInputBindings` 新增热键 `toggle_command_camera`，默认 `['v', 'V']`，`cooldown: 250`，回调 `scene.toggleCommandCamera?.()`；若玩家正在对话/动作锁定中，与 `toggleWorldMap` 一致拒绝进入。**（补充已落地）** 已纳入 `LAYOUT_HOTKEY_BINDINGS`（组件 id `pc-camera-mode`、action `camera_mode`），支持 UI 编辑器布局热键覆盖并自动 `InputHints.merge` 同步提示；主动切换自由镜头时通过 `_showScreenTip` 弹出模式提示，文案经 `InputHints.phrase('camera_mode')` 与当前生效按键同源。
- 若后续加进 `UILayout` 布局热键表，按 `LAYOUT_HOTKEY_BINDINGS` 同款 `hotkeyId / action` 注册，并用 `InputHints.merge` 同步按钮提示文本；**不手写按钮热键文字**。

**M2 验收标准**
1. 跟随时按 `V` 进入自由镜头，角色自动移动/战斗时镜头不再跟随；再按 `V` 平滑拉回玩家并恢复即时跟随。
2. 0.5x 下用中键任意方向拖到极限，屏幕四角始终位于 `loadedCoverage` 覆盖区内，无露底色/无装饰空洞；放开拖拽后位置稳定不抖动。
3. 自由镜头下按 `WASD`/方向键只移动角色、不平移镜头；中键拖拽不平移触发攻击/寻路。
4. 飞行中（`externalControl=true`）进入/退出自由镜头，不破坏 `externalControl` 原值；传送/剧情锁定时自动退出自由镜头并回玩家。

---

### M3 — 战术缩放表现降级（L2 LOD 与屏幕层可读性）

> **实施修正注记（2026-12-29，已按此落地）**：
> 1. 实查 `Scene1Terrain.collectDecorations`：非碰撞且无 sway 的小花小草已烘焙进 `_groundDecoCache`（整图单次 blit），不在动态队列中；带 sway 装饰退出烘焙进动态队列，直接跳过会导致装饰消失。故原「跳过小型装饰项」修正为 **sway 分段弯曲降级**：`swayLowLod`（0.65/0.68 迟滞）下 `_swaySegmentAllowed` 置为空 Set（非 null），全部走既有「整株降级」静态绘制分支（装饰照常显示，省掉分段弯曲路径计算与候选收集）。
> 2. 实查 `EntityRenderer2D`：已有 `_renderOverheadCache` 位图缓存（每帧一次 drawImage、零 fillText）与 `_isRecentlyDamaged`（普通单位受击窗口才显血条、名字仅玩家/将领常显的既有裁定）。为避免重复造轮子与破坏既有裁定，**不改动血条显隐与伤害飘字抽样**；本模块实改项为：**L2 跳过逐棵树影 + 光晕/点光源上限 32→8 + sway 分段弯曲降级**，迟滞标志统一挂在 `Camera` 上（`tacticalLod` 0.85/0.88、`swayLowLod` 0.65/0.68）。
> 3. 世界层内 `lineWidth` 单位本为世界像素，随 `ctx.scale(zoom)` 缩放即为屏幕像素等比缩放，无需 `1/zoom` 补偿。

**设计原则**：降级只改「画什么、画多少」，不改实体数据、碰撞、AI 感知和战斗数值；所有阈值带迟滞，当前生效档位存在 `SceneRenderPipeline` 或轻量表现状态对象上（每帧一次比较，零额外分配）。

| 降级项 | 触发条件（进入 / 退出迟滞） | 具体规则 | 预期收益 |
|--------|----------------------------|----------|----------|
| 小型地形装饰 LOD | `zoom < 0.65` 进 / `>= 0.68` 出 | `terrain.collectDecorations` 收集时跳过声明 `lodMinZoom`（默认小型草/花/碎石类填 0.65）的装饰项；树、岩石、建筑、工作台、资源节点**不跳过**（体积大或涉及交互可读性） | 减少 drawImage 次数与 Y-sort 队列长度（队列是 `queue.sort` O(n log n)，队列短了排序和后续闭包绘制双省） |
| 树影 | `zoom < 0.85` 进 / `>= 0.88` 出 | `SceneRenderPipeline` L430 调用 `terrain.renderTreeShadows` 前判断当前档位，L2 档跳过（实体阴影 `renderEntityShadows` 保留，成本低且有单位定位作用） | 直接砍掉代码注释标明的「逐棵绘制、无视口级离屏缓存」热点 |
| 动态光晕/点光源上限 | `zoom < 0.85` 生效 | L2 档内收集 glow 光源时上限由 32 降为 8（沿用 `MAX_GLOW_SOURCES` 截断逻辑，优先玩家附近光源） | 控制屏幕层大气/光晕叠加 pass 的像素填充开销 |
| 个体血条与伤害飘字 | `zoom < 0.85` 进 / `>= 0.88` 出 | 普通非选中敌方单位不画常驻血条，改为选中/悬停/受击后 1.5s 内显示（或细化为 1~2px 阵营色短线）；普通非玩家伤害飘字合并或按 50% 概率抽样省略（暴击与玩家相关全保留）。**血条绘制若在世界层，线宽按 `1/zoom` 补偿；建议维持现状所在层仅改尺寸补偿** | 控制 `fillText` 与大量小矩形绘制，同时缓解缩小时文字重叠 |
| 选中圈 / 地面标记线宽 | 始终 | 世界层内使用固定像素观感的描边，`ctx.lineWidth = baseWidth / zoom`；圆圈半径保持世界尺寸（圈住单位本体） | 缩小时线宽变粗盖画面、放大时线宽过细的问题同时解决 |

**M3 实施时核对清单（静态易漏点）**
- `_renderGroundMarkers`、`_renderWorldEffects`、`particleSystem.collectDepthSorted` 内若有以「屏幕像素」为语义的偏移/字号/线宽，按 `1/zoom` 补偿或确认视觉可接受。
- `Camera2DAdapter.worldToScreen` 的 elevation 已在 M1 乘 zoom，核对依赖它的头顶图标（任务标记 `TaskMarkerBeacon` 等）在缩放后不错位。
- `OcclusionFade` 以世界距离计算，确认在自由镜头下不依赖「玩家必须在屏幕中心」的假设（代码按 `playerEntity` 位置计算，理论无关）。
- 大气/夜色（`SceneCampfireService` 的 `renderAtmosphere`）已接收 `runtime.viewBounds` 与 `runtime.loadedCoverage`，核对光源屏幕坐标换算是否使用 `camera.worldToScreen` 或同步乘了 zoom。

**M3 验收标准**
1. 0.5x 满屏军团/树林场景下，开启降级前后对比 `frameProfile`（`worldQueueLength`、`worldQueueDraw`、`shadowTree`、`renderScreenUi` 等已有埋点）能明显看到 `shadowTree` 归零、`worldQueueLength` 下降。
2. 缩放跨越 0.85 上下往复抖动时，档位不闪烁（迟滞生效）。
3. 所有被隐藏的小型装饰仍为纯视觉装饰，不影响碰撞、采集与任务触发计数。

---

### M4 — 战略大地图（`WorldMapPanel`）方案 A 衔接

**进入战略层的路径（两个入口汇到同一函数 `openStrategicMapFromCamera()`）**
1. 主场景世界输入活跃、且缩放已到达下限 `minZoom`（`targetZoom` 已被夹在下限）时，**进入二段轻确认**：第 1 次下滚只弹出屏幕提示「已到最小视野，再向下滚一次进入战略大地图」，间隔 ≥250ms 后第 2 次下滚立即进入（2.4s 无续动或上滚放大自动取消提示态；250ms 最小间隔防触控板连发自动连跳）。
   - 若怕误触，可只保留显式入口；首版建议「滚轮触底继续下滚累计超阈值 + 热键 `M` 原有入口」并存，滚轮触发设冷却。
2. 原有 `M` 键 / 小地图入口照常打开 `WorldMapPanel`，行为增强为「继承主场景当前相机中心」（若处于锁定跟随则相机中心即玩家中心，效果与现状 `_centerOnPlayer()` 完全一致，向后兼容）。

**落点衔接（从主场景 → 大地图）**
- 打开前先取 `centerWorld = { x: camera.position.x, y: camera.position.y }`（注意主场景 `position.y` 是地面深度 z，与 `WorldMapPanel.worldToMap` 使用的全局世界 y 一致）。
- 给 `WorldMapPanel` 增加可选方法 `openAtWorld(worldX, worldY, zoomValue = null)`（不改动原 `open()` 签名，原 `open()` 内部改为 `this.openAtWorld(null, null, null)`）：
  1. 先执行现有 `open()` 的全部刷新与 `_centerOnPlayer()`；
  2. 若传入了合法 `zoomValue`，调用面板现成的 `this._setZoom(clampedZoom, viewportCenter)`（它自带合法区间夹紧与锚点不动逻辑），**（2026-12-29 用户裁定修订）默认以最大放大视觉 `limits.max` 起步**（`zoomValue = 'max'`），避免默认 `_zoom=1` 比例尺（`scale=0.1`，1 屏幕像素对应 10 世界像素）相对 ARPG 0.5x 比例尺（1 屏幕像素对应 2 世界像素）突然缩小约 5 倍的跳变；`_zoom = max = 4` 时比例尺为 `0.4`（1 像素对应 2.5 世界像素），与 ARPG 最接近。进入后**继续缩小**才让 `_zoom` 从 `max` 向 `min` 平滑拉远到全局视野；
  3. 若传入合法 `worldX/worldY`：按 `_centerOnPlayer` 同式换算 `map = this.worldToMap(worldX, worldY)`，写 `_scrollX/_scrollY` 后 `_clampScroll()`（复用私有字段或抽一个 `_centerOnWorldPoint(wx, wy)` 小方法供 `_centerOnPlayer` 与它共用，消除重复公式）。

**返回衔接（从大地图 → 主场景）**

**缩放直接返回 ARPG（已补充落地）**：在大地图内通过滚轮放大、面板「放大」按钮或双指捏合将 `_zoom` 放大到上限（4x）后，进入二段轻确认：第 1 次触顶放大只弹提示、不切换，间隔 ≥250ms 且未超过 2.4s（`CROSSHAIR_TOAST_MS` 提示时长）的第 2 次放大立即关闭并触发切换（缩小或超时自动取消提示态）→ 面板置 `returnToActionRequested = true` 并关闭（到顶时 `_showMapToast` 提示「已到最大缩放，再放大一次返回 ARPG 战斗视角」）。主场景关闭沿检测到该标志时：恢复锁定跟随玩家（退出自由镜头）、`camera.setZoomTarget(minZoom, null)` 平滑恢复到 **ARPG 最缩小视野下限 `minZoom`（桌面 0.5x / 手机 0.6x）**——与「大地图以最大视觉 `limits.max` 起步」互为镜像对称，主场景在大地图期间本就停在该缩放值，返回第一帧无跳变，之后滚轮放大才逐步拉近到 1.0x~2.0x。提示「已回到 ARPG 战斗视角（滚轮放大可继续拉近）」。普通关闭（M / Esc / ×）走下方原有规则：
- `WorldMapPanel` 关闭（M / Esc / ×）后回到主场景：
  - 若关闭前主场景处于**锁定跟随**：主场景相机本来就在玩家身上，零处理。
  - 若关闭前主场景处于**自由指挥镜头**：把主场景 `camera.position` 设置回「玩家位置 + 原自由镜头相对偏移（限制在 `loadedCoverage` 允许的安全范围内）」或直接落回玩家；推荐**落回玩家位置并平滑跟随开启前的视野状态**，同时保证落点经过 M2 的 `SceneCameraBounds.clamp`（仍在九宫格覆盖内）。
  - 在 `WorldMapPanel` 上点击远方城市/军团执行的是面板已有的战略操作（选中标记、指令环、行军等），**不触发主场景相机瞬移到远方**（远方 chunk 未加载，瞬移过去只会看到空地）。

**输入恢复与共存**
- `WorldMapPanel` 打开期间走现有模态输入路由（`handleModalInput` → `_modalConsumed`），主场景不消费滚轮、不响应 `V` 切换自由镜头、不更新相机跟随位置（世界模拟是否暂停保持现状，不动）。
- 关闭后恢复主场景滚轮消费，下一帧起生效（避免关面板那一帧的滚轮余量误改主场景 `targetZoom`，可在关面板时调一次 `inputManager.consumeWheelDelta()` 清掉残余）。

**M4 验收标准**
1. 主场景把镜头缩到 0.5x、或自由镜头平移到非玩家位置后按 `M`（或触底续滚）打开大地图：大地图视口中心落在主场景相机中心对应的世界点（非 region 边缘时误差在一个像素内，边缘处夹紧到地图边界）。
2. 关闭大地图后：原锁定跟随模式镜头在玩家身上；原自由镜头模式镜头回到玩家安全位置，且不会出现未加载底色。
3. 在大地图上对军团下指令、拖动、缩放 `_zoom` 等功能全部保持现状可用，关闭后角色操作与任务状态无异常。

---

## 5. 性能预算与风险汇总

- **像素填充恒定**：backbuffer 始终为逻辑分辨率（1280×720），`ctx.scale` 只改变 drawImage 采样与目标矩形映射，不增加离屏缓冲面积；禁止为缩放新建「大画布再缩小」的离屏渲染（内存与带宽会按 `1/zoom²` 爆炸）。
- **放大（>1x）**：视野矩形变小 → `viewBounds` 剔除量增大 → 装饰/实体/阴影/粒子全部变少，性能单调向好。
- **缩小（0.5~0.85x）**：视野面积最多 4 倍，但受三重保护：① 地面走整图缓存 blit 目标更小；② M3 砍掉树影、小型装饰、常驻个体血条与超限光晕；③ 九宫格覆盖经 M2 钳制后不会把未加载区域纳入视野。
- **流式与模拟零膨胀**：全程不修改 `WorldStreamingManager` 的加载半径、不改 `WorldStreamingManager.update` 的中心（仍由玩家位置驱动）、不改实体实例化策略与 AI 模拟频率。

---

## 6. 实施里程碑顺序与边界

| 顺序 | 模块 | 可独立交付原因 | 预估涉及文件（均在现有文件上改，不新增框架文件） |
|------|------|----------------|--------------------------------------------------|
| 1 | M1 相机缩放核心 | 缩放与输入转换自洽即可独立使用，锁定跟随时越界已由 `safeMinZoom` 数学保证 | `Camera.js`、`Camera2DAdapter.js`、`SceneRenderPipeline.js`、主场景滚轮消费接线处（实施时定位到具体 SceneInputFlow / 帧管线） |
| 2 | M2 自由指挥镜头 | 依赖 M1 的平滑 `zoom` 与 `getViewBounds`，复用 `SceneCameraBounds` 完成覆盖钳制 | `Camera.js`、`SceneCameraBounds.js`、`SceneInputBindings.js`、小地图定位/触摸输入接线处 |
| 3 | M3 战术表现降级 | 纯表现层开关，独立于 M2（即使不做自由镜头，手动滚轮缩到 0.5x 也受益） | `SceneRenderPipeline.js`、地形装饰收集处（`collectDecorations` 实现文件） |
| 4 | M4 战略层衔接 | 依赖前三项提供的相机状态，闭环方案 A 全局视野 | `WorldMapPanel.js`、主场景大地图打开/关闭调用处（`toggleWorldMap` 相关生命周期协调处） |

> 测试与验证约定：按项目规则，每个模块改完先核实写入并短回报；不主动运行测试/全链验证，仅在用户明确要求时执行对应模块测试。
