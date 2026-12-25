# 实体点选与信息弹窗系统（Entity Selection & Inspect）

> v1.1（2026-12-06 决策点已拍板）· 状态：实施中
> 定位：玩家**认识游戏世界和操作游戏世界**的工具——点中即选中，选中即了解。
> 拍板记录：D1=并存不抢；D2=固定侧栏（右上角）；D3=常驻让位。

## 1. 需求（用户原话归纳）

1. 选中入口：
   - PC：鼠标左键点中物体；
   - 安卓：手指点中物品；
   - 手柄（摇杆状态）：右摇杆光标移动到物体上，按 A 键。
2. 选中表现：被选中物体脚下显示**绿色椭圆选中框**。
3. 信息弹窗：物品、NPC、怪物、敌人、Boss、矿点、木材点等所有可交互物体，弹窗显示
   **名称、类型、属性、描述**等条目；**没有对应信息则不显示对应条目，有则显示**。

## 2. 现状勘察（证据）

| 能力 | 现状 | 证据落点 |
|------|------|----------|
| 输入路由 | 固定优先级 MODAL_UI→PANEL_UI→AIMING→FLIGHT→THROW→PICKUP→SKILL→ATTACK→MOVE；一个事件最多一个消费者 | [InputActionRouter.js](file:///d:/yijian18-engine/src/core/input/InputActionRouter.js) L30-L63 |
| 场景输入编排 | `registerDefaults` 注册各通道 handler（trigger 绑定→营地→拾取→NPC 对话顺序） | [SceneInputFlow.js](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js) L75-L155 |
| 点击命中实体先例 | NPC 点击命中：sprite 包围盒 + 10px 容差 + 脚下 20px 偏置 | [SceneNpcInteractionFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneNpcInteractionFlow.js) L107-L115 `_isClickedNpc` |
| 掉落物命中口径 | 点击点 40px 内有可拾取物即命中 | [SceneWorldInteraction.js](file:///d:/yijian18-engine/src/core/scene/SceneWorldInteraction.js) L205-L226 `shouldYieldToNearPickup` |
| 触屏 | 触点统一转 POINTER_DOWN 进路由；虚拟按钮转 E/虚拟键 | [TouchControlsCore.js](file:///d:/yijian18-engine/src/platform/touch/TouchControlsCore.js) |
| 手柄绑定 | **A 键已映射 'e'（拾取/交互/确认对话）**；X 同 'e'；RT=攻击（按住+右摇杆方向瞄准）；RS='escape' | [Xbox360Profile.js](file:///d:/yijian18-engine/src/core/input/Xbox360Profile.js) L105-L123 |
| 右摇杆原始数据 | `gamepad.rightStick {x,y,magnitude}` 已采集，**尚无屏幕光标系统** | [GamepadManager.js](file:/d:/yijian18-engine/src/core/input/GamepadManager.js) L91,L260 |
| 坐标转换 | `Camera.worldToScreen / screenToWorld` | [Camera.js](file:///d:/yijian18-engine/src/rendering/Camera.js) L169-L182 |
| 椭圆渲染先例 | `GroundMarkerRenderer.renderGlowEllipse`（地面标记光晕椭圆，世界空间）；攻击前摇椭圆指示 | [SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js) L899-L952 |
| 世界空间渲染挂点 | ground markers 段 / world effects 段（相机变换内） | [SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js) L57,L954 |
| 弹窗体系 | `UIElement` 基类 canvas 绘制（ItemGainedPopup / NotificationSystem 先例，zIndex 分层） | [ItemGainedPopup.js](file:///d:/yijian18-engine/src/ui/ItemGainedPopup.js) |
| 实体元数据 | `entity.name`、`NameComponent`（名字条）、`entity.type`、`entity.tags`、`StatsComponent`、`NpcComponent`（npcId/dialogueId/shopId）、`ResourceNodeComponent`（resourceType/itemId/剩余量）、物品（ItemRuntimeFactory）、放置物（ScenePlacementRuntime.placements） | [EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js) L654,L700,L731,L793 等 |
| 元数据缺口 | **无统一「类型归类」与「描述」来源**，各实体类型字段分散——需聚合适配器 | — |

## 3. 设计

### 3.1 系统组成（4 个新文件 + 3 处接线）

| 模块 | 落点 | 职责 |
|------|------|------|
| `SceneEntitySelection` | `src/core/scene/SceneEntitySelection.js` | 选中状态机；`pickEntityAt(world)` 命中检测；选中/取消/换选；发事件 |
| `EntityInspectAdapter` | `src/core/scene/EntityInspectAdapter.js` | 实体 → `{ name, typeLabel, attrs[], description }` 纯函数聚合；缺项返回 null（条目不显示） |
| `EntityInspectPanel` | `src/ui/EntityInspectPanel.js`（extends UIElement） | canvas 信息弹窗：名称/类型/属性行/描述条目化渲染 |
| 选中椭圆渲染 | 并入 `SceneEntitySelection.render(ctx)` | 绿色椭圆脚下框（+手柄悬停白色预选框），挂 `SceneRenderPipeline` ground markers 段 |

接线点：
- **SceneInputFlow.registerDefaults**：新增 `scene-entity-select` handler（PICKUP 通道，注册在 trigger 绑定**之前**，观察者语义见 3.3）。
- **SceneGameplaySystemAssembler**：构造并注入 selection / inspectPanel（getNpcs 同款 getter 注入）。
- **SceneRenderPipeline**：ground markers 段追加 `selection.render(ctx)`（世界空间）。
- 弹窗挂载：走 HUD/UIElement 层（与 ItemGainedPopup 同挂法）。

### 3.2 命中检测 `pickEntityAt(world)`

单一实现，PC 左键 / 触屏手指 / 手柄光标三种入口共用：

| 优先级 | 目标集合 | 命中几何 |
|--------|----------|----------|
| 1 | 掉落物/装备物（pickupItems/equipmentItems） | 点击点 40px 半径（同 shouldYieldToNearPickup 口径） |
| 2 | NPC（getNpcs） | sprite 包围盒 + 10px 侧向容差 + 脚下 20px 偏置（同 _isClickedNpc 口径） |
| 3 | 敌人/怪物/Boss（scene.entities 按 type/tags 过滤） | sprite 包围盒 ×scale + 10px 容差，脚下偏置同 NPC |
| 4 | 资源节点（矿点/木材点/草药，ResourceNodeComponent） | 同上 |
| 5 | prop / 编辑器放置物（placements） | 同上 |
| 6 | 建筑/载具/锚点 | footprint 或 sprite 包围盒 |

- 包围盒来自 `sprite.width/height × scale`；无 sprite 的放置物用 meta 尺寸/footprint。
- 命中多个时取**距点击点最近**者。
- 玩家自己不可选中。

### 3.3 选中语义（与既有交互并存，决策点 D1）

- `scene-entity-select` handler 为**观察者**：命中实体 → 更新选中 + 弹窗，**返回 false 不消费**，
  既有链路（对话 / 拾取 / 触发器 / 右键移动）照常运行——点 NPC = 选中+弹窗+照常对话。
- 点空地 → 取消选中并关弹窗（不消费）。
- 手柄：光标悬停实体上按 A → 选中（**消费**，防止同时触发 E 交互）；光标未悬停 → A 照常 'e'。
- 事件输出（策划编排用）：`entity.selected {entity, info}`、`entity.deselected {entity}`。

### 3.4 绿色椭圆选中框

- 世界空间绘制在选中实体**脚下**（阴影层附近，Y-sort 之前），不影响遮挡关系。
- 绘制：椭圆描边（2px 实线）+ 轻微呼吸动画（缩放 0.95~1.05）；绿色 `#3cc46a` 系（与引擎「跌绿」约定一致）。
- 手柄光标悬停预选：白色细椭圆（透明度 0.5），辅助定位 A 键目标；PC/触屏不做悬停预选。
- 椭圆横向半径 = max(sprite 宽/2 + 8, 18)，纵向半径 = 横向 × 0.42（俯视透视比例）。
- 中心对齐（2026-12-26 用户裁定）：① 实体有碰撞心（`collision` 组件）→ 选框中心对准碰撞心（脚点 + `collision.offsetX/offsetY`）；② 无碰撞心 → 对准该实体实际绘制的贴地阴影中心（`ShadowRenderer.resolveEntityShadowGround` 与渲染 pass 同源，含光照/点光源/姿态过渡/`shadowProfile` 的 radius/scale/liftPx/shiftPx 调整；阴影光照引用由 `SceneRenderPipeline._assembleShadowLighting` 挂到 `scene._shadowLightingRuntime`）；③ 无阴影实体（`shadowProfile.ground=false` 或无 sprite）兜底用脚点。

### 3.5 信息弹窗（EntityInspectPanel）

- UIElement canvas 绘制（同 ItemGainedPopup 体系，zIndex 260 档）。
- 定位（D2，2026-12-06 用户两轮改定）：**UI 编辑器可编辑**——PC UI / Android UI 页签新增
  「属性弹窗」（`entity-inspect` 条目，kind panel，位置宽高可拖拽；矩形底边=堆叠锚点），
  运行时经 `UILayoutLoader.getRect` 逐帧惰性读取（保存热重载/分辨率变化自动跟随）；
  **无条目时回退运行时默认**：水平居中（宽 320）、底边锚定 `logicalHeight - 100`
  （底部控制栏上方 8px），高度自适应**向上生长**；拾取弹窗（ItemGainedPopup）或交互
  选择窗（InteractionChoiceView）**可见时底边抬到其顶边上方**（取槽位底边与弹窗顶边
  较小者，同屏垂直堆叠零遮挡）；换选时内容刷新，选中消失（死亡/移除）即关闭。
- 关闭路径：点击空地 / ESC 键 / 手柄 RS / 换选新目标 / 选中实体被移除。
- 条目化渲染（**缺条目不渲染该行**）：
  1. 名称（加粗，NameComponent 颜色沿用）
  2. 类型徽章（中文标签）
  3. 属性行列表（`key  value` 逐行）
  4. 描述（多行自动折行）
- 底部操作提示条沿用 InputHints（如「RS 关闭」），无操作则不显示。

### 3.6 元数据聚合（EntityInspectAdapter）

类型归类表（entity.type + tags + 组件 → 中文标签）：

| 判定 | 标签 |
|------|------|
| pickup/equipment items | 物品 / 装备 |
| entity.type='npc' | NPC |
| 敌人 + isBoss 标记 | Boss |
| 敌人（敌对阵营） | 敌人 |
| 敌人（其他） | 怪物 |
| ResourceNodeComponent.resourceType | 矿点 / 木材点 / 草药（按 resourceType 映射） |
| entity.type='prop' | 静物 |
| 建筑/载具/锚点 | 建筑 / 载具 / 锚点 |
| 编辑器放置物 | 按放置物 meta 类型映射，缺省「物件」 |

属性行聚合（有则显示）：
- 战斗实体（StatsComponent）：等级、生命、攻击、防御；
- 资源节点：资源类型、剩余数量、可采集；
- 物品：数量、稀有度、装备属性（攻击/防御加成）；
- NPC：对话/商店可交互标记、所属；
- 放置物：placement meta 携带的展示字段。

描述来源：实体数据/meta/library 定义中的 description 字段，逐类型适配；无则不显示。

### 3.7 手柄右摇杆光标（决策点 D3，已拍板：常驻让位）

- **光标复用引擎既有右摇杆虚拟准星**（勘察修正：InputManager `_updateGamepadCursor` 已存在
  ——右摇杆推动时驱动 `mouse` 绕屏心，半径 `gamepadCursorRadius`（默认 150px），
  `isGamepadCursorActive()` 标记激活），**不新建光标系统**；范围沿用准星半径，后续可通过
  调大 `inputManager.gamepadCursorRadius` 扩展点选距离。
- **RT 让位**：RT 按住进入攻击瞄准（`GamepadCombatController.isAiming`）期间悬停计算冻结、
  准星隐藏；松开恢复。
- A 键悬停选中：A（PadButton 0）按下沿 + 光标悬停实体 + 非瞄准 → 选中并**消费**该帧 'e'
  事件（A/X 均映射 'e'，按 A 特判：X 保持交互语义）；光标未悬停时 A 照常 'e' 交互。
- ESC / RS 关闭：RS 绑定 'escape' 虚拟键，与 PC ESC 共用 toggleSettings 热键链——优先级
  **关选中 → 关大地图 → 系统菜单**。
- 触屏/PC 完全不感知光标。

### 3.8 物品右键选中与两段信息（2026-12-26 用户裁定）

- **触发**：PC 右键（`PointerButton.RIGHT`）点中物品（`pickupItems`/`equipmentItems` 成员或 `loot`/`item` 类实体，命中沿用 `pickEntityAt` 的 Tier 0 40px 圆）。`SceneInputFlow` 的 `scene-entity-select` 观察者约束放宽为 `[LEFT, RIGHT]`；右键命中物品时由 `SceneEntitySelection._handleRightClickTarget` 返回 `true` 消费事件（`InputActionRouter._syncLegacyHandled` → `InputManager.markMouseClickHandled`，`clicked=false`、`pressHandled=true`），因此**不会弹出军队控制轮盘**（`SceneArmyCommandInputFlow` 读不到未消费的右键按压，不会开始长按计时）、不会落移动指令、**不会播放右键移动圆圈动画**（`SceneFramePipeline` 的右键反馈门控 `!isMouseClickHandled()` 不成立）、不触发拾取。
- **首次选中（任意目标统一两段式）**：`select()` 对物品/NPC/小兵/Boss/建筑等一律**不调用 `onSelect`**（不立刻弹 EntityInspectPanel），只显示目标上方（屏幕空间浮层，锚定贴图顶边）的紧凑浮层：
  - 普通目标（物品、无 stats 的 NPC、资源点、静物等）：**名称条**（深底圆角 + 绿色描边 + 指向三角）；
  - **战斗单位**（带 `stats` 且 `maxHp > 0`、`hp` 有效：小兵/敌人/Boss/可攻击建筑等）：**名称 + 血条**（`_renderNameHealthChip`；血条按 `stats.hp/maxHp` 实时绘制，敌对按 `FactionRules.isHostileFaction` 判红 `#e05252`、友方/己方绿 `#4cc76b`）；`entity.selected` 事件附加 `combatUnit: true`、`item: true`（物品）。
- **在已选中的任意目标上再次右键**：消费本次右键（取消右键移动圆圈动画与移动功能；`_handleRightClickTarget` 命中 `selectedEntity === hit` → 返回 `true`），切换 `_detailVisible` 展开/收起**具体信息卡**（`EntityInspectAdapter.inspect` 聚合的名称/类型徽章/属性行/描述；缺项不渲染；发 `entity.inspectToggle { entity, expanded }` 事件）。`EntityInspectAdapter` 对 NPC/敌对NPC 也在称号/交互行前合并 `statsAttrs`（等级/生命/攻击/防御，有值才显示）。**已选中的营门除外**（`hit.campGate === true` 返回 `false` 不消费，保留 `SceneArmyCommandInputFlow` 的右键开门/关门轮盘）。
- **右键未选中的非物品**：返回 `false` 不消费不选中（照常右键移动/长按指挥轮盘）。
- **战斗状态不能选中物品**：`scene.combatSystem.isInCombat() === true` 时右键点物品返回 `false` 不消费不选中（右键按常规流程处理）；`select()` 对物品同样拦截；已选中物品进入战斗后 `update()` 自动取消选中；手柄悬停预选也不落在物品上。战斗中非物品（NPC/小兵/Boss/建筑）仍可选中与查看血条/详情。
- **选中目标存活判定**：`_isEntityPresent` 对物品查 `pickupItems`/`equipmentItems`/`entityStore.all` 列表成员资格与 `picked` 标记（物品不进 `entityStore._byId`），对其余实体查 `entityStore.getById(id) === entity`；被拾取/移出列表/死亡移除即取消选中。
- **左键**：保持观察者语义（`handleInput` 返回 `false` 不消费，拾取/对话等照常）；左键点物品或非物品选中均走同一「紧凑浮层（名称/血条），不立刻弹属性面板」分支；空地点左键取消选中。
- **边界**：`armyCommandInput.active`（轮盘/选点）或 `armyMode`、攻击瞄准（`_aimController.isAiming`/`gamepadCombat.isAiming`）、对话/世界输入被模态阻断时 `_handleRightClickTarget` 返回 `false` 不抢右键（右键可取消选点/瞄准）。
- **绘制**：`SceneEntitySelection.renderScreen`（屏幕空间、modalLayers 顶层）先画选中目标浮层（名称条/名称+血条/具体信息卡），再画手柄准星；`SceneWorldPresentation._renderPickupList` 对已选中物品跳过原有白字名称，避免双层重名。

## 4. 决策点（已拍板，2026-12-06）

| # | 决策 | 取值 |
|---|------|------|
| D1 | 点击可对话 NPC / 掉落物时，选中与既有交互的关系 | **并存不抢**——选中+弹窗总是生效且不消费点击；对话/拾取/触发器照常 |
| D2 | 弹窗定位与关闭方式 | **UI 编辑器可编辑 + 垂直堆叠**（2026-12-06 用户三轮改定，原定右上角侧栏）——PC UI/Android UI 页签「属性弹窗」条目编辑位置宽高；无条目回退正中偏下默认槽位；拾取弹窗/交互选择窗可见时叠到其顶边上方；关闭路径不变（点空地 / ESC / RS / 换选 / 选中实体死亡） |
| D3 | 手柄右摇杆光标与攻击瞄准共存 | **常驻让位**——右摇杆平时移光标；RT 按住冻结隐藏让位攻击瞄准；RS 取消选中 |

## 5. 里程碑（已全部实施）

| 里程碑 | 内容 | 状态 |
|--------|------|------|
| M1 | 设计定稿 | ✅ 2026-12-06 |
| M2 | SceneEntitySelection + pickEntityAt + 绿色椭圆框（PC/触屏）+ 输入接线 | ✅ |
| M3 | EntityInspectAdapter + EntityInspectPanel（信息弹窗全条目） | ✅ |
| M4 | 手柄右摇杆光标复用 + A 悬停选中 + ESC/RS 关闭链 | ✅ |

## 6. 不变式（零回归承诺）

1. 既有输入路由顺序与消费者行为不变（对话/拾取/触发器/移动全部照常——观察者永不消费）。
2. 触屏与 PC 共用 POINTER_DOWN 链路，不新增平台分支（手柄光标独立）。
3. 弹窗为非模态 UIElement，不阻断世界输入（不改 isWorldInputBlocked 语义）。
4. 不改手柄默认绑定表（A='e' 保持，光标态下 A 的优先级在路由内解决；X 交互语义不变）。

## 7. 实施记录（2026-12-06）

| 文件 | 改动 |
|------|------|
| [SceneEntitySelection.js](file:///d:/yijian18-engine/src/core/scene/SceneEntitySelection.js)（新） | 选中状态机：handleInput 观察者（POINTER_DOWN 点选 / 'e' 手柄 A 特判）、pickEntityAt 五层命中（掉落物 40px 圆 → NPC → 敌人 → 资源节点 → 静物/放置物，同 _isClickedNpc/shouldYieldToNearPickup 口径）、renderGround 绿框+悬停白框、renderScreen 手柄准星、handleCancelKey |
| [EntityInspectAdapter.js](file:///d:/yijian18-engine/src/core/scene/EntityInspectAdapter.js)（新） | 元数据聚合：类型归类（物品/NPC/敌对NPC/Boss/敌人/中立生物/友军/怪物/木材点/铁矿点/石矿点/草药点/食物点/静物/建筑/载具/锚点/召唤物/尸体）、属性行（stats/资源/物品/NPC 交互）、描述（定义/实体字段），缺项返回 null |
| [EntityInspectPanel.js](file:///d:/yijian18-engine/src/ui/EntityInspectPanel.js)（新） | 右上角固定侧栏 UIElement：名称/类型徽章/属性行/描述折行，逐帧经注入 inspect 刷新（动态属性保持最新），缺条目不渲染 |
| [SceneInputFlow.js](file:///d:/yijian18-engine/src/core/scene/../input/SceneInputFlow.js) | +entitySelection/getEntitySelection 参数；PICKUP 通道最前注册 `scene-entity-select` 观察者 |
| [SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js) | _renderGroundMarkers 尾部挂 renderGround（世界空间椭圆）；modalLayers 追加 entityInspectPanel + entitySelectCursor 两层 |
| [SceneHudUpdater.js](file:///d:/yijian18-engine/src/core/scene/SceneHudUpdater.js) | +getEntitySelection getter；update() 每帧驱动 selection.update（悬停刷新+存活校验） |
| [ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js) | composeHud 创建 scene.entityInspectPanel（inspect 经 selection 惰性注入）+ uiClickHandler 注册（防点击穿透误取消） |
| [BaseGameSceneBehaviors.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneBehaviors.js) | 导入两个新类；_ensureEntitySelection/_ensureInspectAdapter 懒工厂；输入流与 HUD 更新器接线；gamepadCombat 动态读取防装配时序 |
| [BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js) | toggleSettings 热键链插入 handleCancelKey（ESC/RS：关选中 → 关大地图 → 系统菜单） |

实施期勘察修正：①手柄光标复用既有右摇杆虚拟准星（InputManager._updateGamepadCursor，
150px 绕屏心），非新建系统；②NPC 命中并入 entityStore.all 清扫（type 分层），无需独立
getNpcs 注入；③ESC/RS 走 toggleSettings 热键优先级链（'escape' 原本直开系统菜单，
改为先关选中）。

增补（2026-12-06 用户三轮改定后）：弹窗位置接入 UI 编辑器——[UIEditor.js](file:///d:/yijian18-engine/editor/UIEditor.js)
DEFAULT_COMPONENTS desktop/mobile 预设新增 `entity-inspect`「属性弹窗」条目（kind panel，
desktop y=420/mobile y=300，矩形底边=logicalHeight-100 对齐运行时默认；mobile 按
preserveExactComponents 补齐规则自动进入旧布局文件）；[EntityInspectPanel](file:///d:/yijian18-engine/src/ui/EntityInspectPanel.js)
支持 `setLayoutRectProvider`（编辑器槽位逐帧读取 + 宽度动态化，下限 220）；位置权威级：
编辑器条目 > 运行时默认；堆叠让位在两种来源下都生效（底边取槽位与可见弹窗顶边较小者）。
