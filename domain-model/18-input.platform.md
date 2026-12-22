# 输入与平台适配（input.platform）

> 层：引擎平台层｜把键鼠、手柄、触屏的原始输入归一为按键状态、路由事件与操作意图，并承载按下即跳与方向瞄准的输入状态机

## 1. 领域定义

同一个玩家操作在键盘鼠标、手柄、触屏上的物理表达完全不同。本上下文把它们归一成三类产物，交给场景和各玩法系统消费：可以轮询的按键与指针状态、按优先级分发的输入事件、手柄多帧手势产生的意图。

**负责**

- 原始输入采集：把键盘、鼠标、触摸的浏览器事件转成按键状态、指针状态与触点表：[InputManager](file:///d:/yijian18-engine/src/core/InputManager.js)。手柄每帧轮询成按钮与摇杆状态：[GamepadManager](file:///d:/yijian18-engine/src/core/input/GamepadManager.js)。指针状态同时记录本帧的按下沿（`clicked`）与松开沿（`released`），以及「本次按压是否被 UI 消费」的跨帧标记（`pressHandled`），供 release-based 手势使用（右键/键盘 V/手柄 LB/触屏长按的战场指挥轮盘即走此链路，见「军团与大地图战争」）。
- 输入路由：设备状态转成统一输入事件（InputEvent），按固定优先级分发给处理者，一个事件最多被消费一次：[InputActionRouter](file:///d:/yijian18-engine/src/core/input/InputActionRouter.js)。
- 输入帧编排：每帧的轮询、模态接管判断、手柄手势、路由分发与帧末清空的先后顺序：[SceneInputFlow](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js)。
- 手柄语义手势：把「按住瞄准、松开释放」「长按弹出轮盘」这类多帧操作转成意图：[GamepadCombatController](file:///d:/yijian18-engine/src/core/input/GamepadCombatController.js)。
- 跳跃输入状态机：按下即跳、空中跳出、大跳升级、二段跳、空中轻推：[AirAimController](file:///d:/yijian18-engine/src/core/scene/AirAimController.js)。
- 方向瞄准态：技能、轻功、投掷释放前的预览几何，三端共用：[SceneAimController](file:///d:/yijian18-engine/src/core/scene/SceneAimController.js)。
- 触屏适配：虚拟摇杆、屏幕按钮、按住拖动瞄准、页面旋转后的坐标修正，即 `src/platform/touch/` 下的三个模块。
- 按键配置与操作提示：场景级热键注册、手柄配置加载、按输入方案取提示文案：[SceneInputBindings](file:///d:/yijian18-engine/src/core/scene/SceneInputBindings.js)、[InputHints](file:///d:/yijian18-engine/src/core/input/InputHints.js)。

**不负责**

- 输入的业务结果。攻击是否命中归「战斗与技能」，跳跃与移动的实际位移归「世界、地形与移动」。本上下文只产出按键状态、事件、意图和回调请求。
- 界面内部对输入的响应。面板、弹窗如何处理按键与摇杆归「UI 框架」，本上下文只提供处理者槽位和摇杆导航读取器。
- 界面布局。按钮位置与 `UILayout.*.json` 归「UI 框架」，本上下文只读取其中的热键字段，并把布局应用到触屏按钮上。
- 跳跃事件的发送。`jump.*` 触发器事件在「场景运行时」的装配器里发出，见第 4 节。

**上游与下游**

- 上游：「引擎内核与注册表」（日志与平台判定）、「UI 框架」（布局加载器的矩形计算）、「角色、NPC 与实体生命周期」（`PlayerStronghold`，仅触控核心的回退判定使用）。
- 下游：向路由注册处理者、轮询按键状态或读取提示文案的各个上下文，见第 5 节。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 归一化键名 | 浏览器按键经 `keyMap` 映射后的稳定名称。字母键取物理键位，不受大小写写法和输入法影响；例如 `w`、`W`、`ArrowUp` 都是 `up` | [keyMap](file:///d:/yijian18-engine/src/core/InputManager.js#L77-L109)、[_normalizeKeyboardKey](file:///d:/yijian18-engine/src/core/InputManager.js#L201-L210) | 运行时对象 |
| 虚拟键（virtual key） | 与键盘同名的键，但来源可以不是键盘：手柄按钮经绑定表映射、触屏摇杆派发的合成键盘事件、脚本入队的事件。查询方式与键盘相同 | [getVirtualKeys](file:///d:/yijian18-engine/src/core/input/GamepadManager.js#L368-L394)、[pressKey](file:///d:/yijian18-engine/src/platform/touch/TouchControlsCore.js#L67-L72) | 手柄绑定表、运行时对象 |
| 手柄专用动作 | 绑定值是 `attack`、`skillRelease`、`skillSwitch`、`flight`、`throw` 或 `block` 时，不转成虚拟键，由手柄战斗控制器解释 | [GAMEPAD_SPECIAL_ACTIONS](file:///d:/yijian18-engine/src/core/input/GamepadManager.js#L49-L52) | `config/gamepad.json` |
| 意图（intent） | 手柄多帧手势的归一化结果，例如按住后释放的攻击、格挡开始、闪避。场景读取后必须消费 | [IntentType](file:///d:/yijian18-engine/src/core/input/GamepadCombatController.js#L52-L64) | 运行时对象 |
| 输入事件（InputEvent） | 一帧内待分发的一次输入：按键按下、指针按下、指针抬起、指针移动、滚轮。带有设备来源、修饰键、屏幕坐标与世界坐标 | [InputEvent](file:///d:/yijian18-engine/src/core/input/InputEvent.js#L62-L95) | 运行时对象 |
| 输入设备（InputDevice） | 事件的来源，取值 `keyboard`、`mouse`、`touch`、`virtual` | [InputDevice](file:///d:/yijian18-engine/src/core/input/InputEvent.js#L21-L26) | 运行时对象 |
| 处理者槽位（InputHandler） | 事件分发使用的九个优先级槽位，例如 `modalUI`、`aiming`、`pickup`、`attack`、`move` | [InputHandler](file:///d:/yijian18-engine/src/core/input/InputEvent.js#L48-L58) | 运行时对象 |
| 消费（consume） | 处理者返回 true 即占有该事件，之后的处理者不再看到它。每个事件最多被消费一次 | [consume](file:///d:/yijian18-engine/src/core/input/InputEvent.js#L110-L115)、[dispatch](file:///d:/yijian18-engine/src/core/input/InputActionRouter.js#L273-L322) | 运行时对象 |
| 处理者约束 | 路由内置的按键与修饰键规则：攻击只响应鼠标左键，移动只响应右键，轻功需要 Ctrl，投掷需要 Shift。键盘事件只受修饰键约束 | [HANDLER_CONSTRAINTS](file:///d:/yijian18-engine/src/core/input/InputActionRouter.js#L57-L63) | 运行时对象 |
| 热键（hotkey） | 在 InputManager 上注册的「键名到回调」条目，带冷却时间，可以注销后重新注册 | [registerHotkey](file:///d:/yijian18-engine/src/core/InputManager.js#L842-L863) | 运行时对象 |
| 布局热键 | UI 编辑器中 PC 按钮组件的 `hotkey` 字段。保存后运行时按它重新注册热键，并把同样的文字写进提示文案 | [LAYOUT_HOTKEY_BINDINGS](file:///d:/yijian18-engine/src/core/scene/SceneInputBindings.js#L13-L40) | `UILayout.desktop.json`，归「UI 框架」 |
| 输入方案（scheme） | 提示文案使用的设备版本：`pc`、`android`、`gamepad`。移动端固定为触屏，桌面按最后使用的设备切换 | [scheme](file:///d:/yijian18-engine/src/core/input/InputHints.js#L204-L216) | `config/InputHints.json` |
| 提示动作 | 操作提示中的一个操作名称，例如 `jump`、`pickup`。只用于取文案，不参与输入分发 | [DEFAULT_ACTIONS](file:///d:/yijian18-engine/src/core/input/InputHints.js#L53-L94) | `config/InputHints.json` 的 `actions` |
| 按住型提示（hold） | 提示动作上的可选布尔标记：`pc.kind` 为 `key` 时生成「长按 X 键」，手柄经 `padKey` 反查绑定后生成「长按手柄 LB 键」，触屏用 `android` 原文（如「长按指挥按钮」） | [phrase](file:///d:/yijian18-engine/src/core/input/InputHints.js#L244-L268) | `config/InputHints.json` |
| 世界输入阻断 | 本帧输入已被模态界面或物品弹窗接管。此时世界动作不应驱动玩家；已接管的模态可以选择继续允许移动 | [isWorldInputBlocked](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js#L212-L222) | 运行时对象 |
| 虚拟摇杆 | 屏幕左下角的触屏热区。手指按下的位置作为中心，位移超过死区后按 45° 扇区换算成方向键组合，再派发合成键盘事件 | [updateDirection](file:///d:/yijian18-engine/src/platform/touch/VirtualJoystickCore.js#L57-L77) | 运行时对象 |
| 空中瞄准控制器 | 跳跃期间的输入状态机。它跟踪一次腾空，决定何时起跳、跳出、升级大跳、二段跳和轻推，自己不执行位移 | [AirAimController](file:///d:/yijian18-engine/src/core/scene/AirAimController.js#L31-L61) | 运行时对象 |
| 方向瞄准态 | 技能、轻功、投掷释放前的预览状态，保存方向、射程比例和是否在射程内 | [SceneAimController](file:///d:/yijian18-engine/src/core/scene/SceneAimController.js#L40-L53) | 运行时对象 |

「动作」一词在三处含义不同，需要区分：手柄绑定表里的值叫动作标记；提示文案的键名叫提示动作；布局热键表的 `action` 字段把 PC 按钮组件、提示动作和场景处理方法连在一起。引擎没有集中的输入动作注册表，一个操作是否生效取决于各系统实际读取的键名。

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 设备状态 | InputManager | 按下沿、释放沿与点击标记只在本帧有效，帧末由 `update()` 清空；手柄状态与键盘状态分开存放，查询时取并集；手柄一帧只轮询一次 | [update](file:///d:/yijian18-engine/src/core/InputManager.js#L927-L946)、[pollGamepads](file:///d:/yijian18-engine/src/core/InputManager.js#L589-L617) |
| 手柄快照 | GamepadManager | 摇杆读数先扣静息偏置，再过死区，然后重标定到 0 到 1；断开连接后清空全部状态，重连时重新校准 | [poll](file:///d:/yijian18-engine/src/core/input/GamepadManager.js#L156-L192)、[_readSticks](file:///d:/yijian18-engine/src/core/input/GamepadManager.js#L250-L261) |
| 路由 | InputActionRouter | 每个场景运行时一个。处理者只能挂在九个槽位之一；同一槽位内按注册顺序尝试；处理者抛错只记警告，不影响后面的分发 | [GameSceneRuntime](file:///d:/yijian18-engine/src/core/scene/GameSceneRuntime.js#L94-L103)、[dispatch](file:///d:/yijian18-engine/src/core/input/InputActionRouter.js#L273-L322) |
| 输入帧 | SceneInputFlow | 每帧只编排一次，重复调用 `beforeFrame` 返回空数组；模态或弹窗接管本帧时，取消手柄战斗的瞬态；销毁时逆序注销自己注册的全部处理者 | [beforeFrame](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js#L168-L209)、[dispose](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js#L249-L263) |
| 手柄战斗手势 | GamepadCombatController | 意图列表每帧重建，处理完必须消费；按住中的攻击在释放沿才产出意图；按住期间失去了按住状态而没有收到释放沿时，只清除状态，不补发攻击 | [update](file:///d:/yijian18-engine/src/core/input/GamepadCombatController.js#L111-L143)、[_processAttack](file:///d:/yijian18-engine/src/core/input/GamepadCombatController.js#L258-L295) |
| 腾空跟踪 | AirAimController | 同一时刻只跟踪一次腾空。起跳永远是原地跳，方向在滞空中生效；每次腾空的二段跳限一次，每段的大跳升级限一次；落地或被阻断即结束跟踪 | [update](file:///d:/yijian18-engine/src/core/scene/AirAimController.js#L100-L156) |
| 瞄准态 | SceneAimController | 射程比例封顶 1.5；确认时只有在射程内才触发释放，随后无论是否释放都退出瞄准态 | [_commit](file:///d:/yijian18-engine/src/core/scene/SceneAimController.js#L117-L131)、[confirm](file:///d:/yijian18-engine/src/core/scene/SceneAimController.js#L150-L168) |
| 按键配置 | SceneInputBindings | 构造时必须提供 InputManager 与资源作用域，否则抛错；`register` 只生效一次；手柄配置只加载一次 | [constructor](file:///d:/yijian18-engine/src/core/scene/SceneInputBindings.js#L72-L126)、[loadGamepadConfig](file:///d:/yijian18-engine/src/core/scene/SceneInputBindings.js#L225-L241) |
| 提示文案 | InputHints（全局单例） | 未定义的动作名原样返回；手柄按键名按当前绑定表反查，所以改了绑定后提示自动跟随 | [_padKey](file:///d:/yijian18-engine/src/core/input/InputHints.js#L299-L314) |
| 触屏瞄准 | `createSkillAimTouchCore` 返回的对象 | 同一时刻只跟踪一根瞄准手指，按触点标识匹配；按下时落点在玩家自身；拖动距离超过瞄准半径后松手视为取消 | [SkillAimTouchCore](file:///d:/yijian18-engine/src/platform/touch/SkillAimTouchCore.js#L97-L258) |

## 4. 领域事件与命令

- 发布的领域事件：本上下文的模块都不经过事件总线发送事件。与跳跃有关的触发器事件由空中瞄准控制器的回调触发，发送位置在「场景运行时」的装配器里：[SceneGameplaySystemAssembler](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L184-L234)。共四个：`jump.big`（大跳升级，附带实体与距离）、`jump.double`（二段跳）、`jump.landed`（落地）、`jump.relocate.landed`（二段跳落地，附带起点与终点）。在示例游戏的 JSON 配置中没有检索到这四个事件的订阅方。
- 消费的领域事件：触控核心监听三个窗口自定义事件，用来同步触屏按钮的显示：[TouchControlsCore](file:///d:/yijian18-engine/src/platform/touch/TouchControlsCore.js#L43-L50)。`yijian18:onboarding-ui` 携带各按钮的显示、可用与高亮状态；`yijian18:ui-layout-changed` 与 `yijian18:debug-panel-toggled` 触发按钮布局的重新应用（[监听位置](file:///d:/yijian18-engine/src/platform/touch/TouchControlsCore.js#L397-L402)）。其中 `yijian18:onboarding-ui` 与 `yijian18:debug-panel-toggled` 由场景面板布局发出。
- 其它对外通知：这些是订阅或回调，不是事件字符串。手柄连接与断开的订阅（`onConnect`、`onDisconnect`）；输入方案变化的订阅（`onSchemeChanged`）；路由每分发完一个事件后的调试回调（`onEvent`）。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 轮询设备状态（InputManager） | `isKeyDown`、`isKeyPressed`、`isKeyReleased`、`getKeysPressed`、`getMoveAxis`、`isMouseClicked`、`getMouseButton`、`isMouseReleased`、`getMouseReleasedButton`、`isMousePressHandled`、`getMousePosition`、`getMouseWorldPosition`、`isTouchDevice` | `isKeyPressed` 只在本帧按下时为真；`isMouseReleased`/`getMouseReleasedButton` 只在本帧松开时为真；`isMousePressHandled` 跨帧保持到下一次按下。多数系统直接调用这些方法，不经过路由 |
| 手势与坐标（InputManager） | `isTouchHoldActive`、`getTouchHoldMs`、`getTouchPoints`、`toLogicalPointer`、`consumeWheelDelta`、`setPointerTransform`、`setCameraPosition`、`setBackend` | 触屏长按、多指手势、窗口 client 坐标→逻辑坐标（触屏按钮复用）、滚轮累计、指针坐标修正、屏幕到世界的坐标换算 |
| 热键与手柄（InputManager） | `registerHotkey`、`unregisterHotkey`、`pollGamepads`、`isGamepadConnected`、`setGamepadEnabled`、`vibrate` | `pollGamepads` 必须在帧首、读取任何按键之前调用 |
| 事件入队（InputActionRouter） | `enqueue`、`enqueueKey`、`enqueueInteract` | 虚拟按钮与脚本生成事件。交互请求统一经 `enqueueInteract`，与键盘 E 键产生相同的事件 |
| 注册处理者 | `InputActionRouter.register`，或 `GameSceneRuntime.registerInputHandler` | 两者的参数相同，都返回注销函数 |
| 输入帧（SceneInputFlow） | `registerDefaults`、`beforeFrame`、`afterSystems`、`flush`、`releaseFrame`、`isWorldInputBlocked`、`isMovementInputBlocked`、`dispose` | 场景在帧首、系统更新之后、帧末依次调用 |
| 按键配置（SceneInputBindings） | `register`、`applyLayoutHotkeys`、`loadGamepadConfig` | 注册场景级热键，按布局重新注册热键，加载手柄配置 |
| 跳跃输入（AirAimController） | `update`、`canSteer`、`steerTowardsPointer`，以及 `setPressJumpCallback`、`setLaunchCallback`、`setBigJumpCallback`、`setAirRedirectCallback`、`setSteerCallback` | `update` 由帧管线每帧调用。控制器只通过回调提出请求 |
| 瞄准态（SceneAimController） | `enter`、`cancel`、`aimAtWorldPoint`、`aimByDirection`、`confirm`、`getPreviewIndex` | 由场景的技能动作模块创建和驱动 |
| 提示文案（InputHints） | `key`、`phrase`、`format`、`formatHtml`、`load`、`merge`、`setInputManager`、`setScheme`、`onSchemeChanged` | 全局单例 |
| 手柄手势（GamepadCombatController） | `update`、`getIntent`、`hasIntent`、`consumeIntents`、`cancelTransientState` | 意图类型中的 `flight`、`jump`、`throw` 目前没有产生入口：对应的两个处理方法没有被 `update` 调用 |
| 触屏 | `createTouchControlsCore`、`createSkillAimTouchCore`、`setupVirtualJoystick` | 由示例游戏的入口页创建触控核心，后两个由触控核心在内部使用 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| scene.runtime | 宿主 | 场景运行时创建并持有路由，在优先输入阶段调用路由分发，帧末清帧；帧管线每帧驱动空中瞄准控制器；装配器把控制器的五个回调接到跳跃系统，并发送 `jump.*` 事件 |
| world.scene | 上游 / 下游 | 空中瞄准控制器的回调由跳跃系统执行（`launchJump`、`extendJumpTo`、`relocateJump`、`steerJump`）；移动系统读取 `getMoveAxis` 作为移动输入；空间交互与实体点选使用输入事件类型 |
| combat | 上游 / 下游 | 技能动作模块使用 SceneAimController；战斗动作模块把手柄意图转成攻击、技能、格挡与闪避 |
| ui.framework | 上游 / 下游 | 界面使用本上下文的处理者槽位、摇杆导航读取器、手柄按键常量和提示文案；本上下文使用界面布局加载器的矩形计算，并读取布局中的热键字段；场景面板布局发出触屏按钮依赖的窗口事件 |
| engine.kernel | 上游 / 下游 | 本上下文使用内核的日志与平台判定；内核的 GameEngine 创建 InputManager，在帧首轮询手柄，在帧末清帧 |
| character | 上游 | 触控核心在场景没有提供军团入口判定时，回退使用 `sceneHasPlayerStronghold` |
| narrative、game.story | 下游 | 触发器动作与触发器绑定读取提示文案和输入事件类型；剧情场景的基类创建输入帧编排和按键配置 |
| items、logistics、production、progression、network.social、world.map、editor.infra、editor.quest | 下游 | 自动清单统计到这些上下文导入了本上下文的模块，具体用法没有逐一核对 |

## 6. 数据契约

- 定义：本上下文没有规范模型，拥有两份工程配置。两份文件都由场景在运行时用 fetch 读取；文件不存在时沿用代码内置的默认值。
  - `example/sanguo_zhangjiao/config/gamepad.json`：顶层有三个字段。`bindings` 是「按钮索引到动作标记」的表，索引遵循 W3C 标准手柄布局（`PadButton`），空串表示不绑定；`deadzone` 是摇杆死区；`triggerThreshold` 是扳机视为按下的阈值。加载时覆盖到默认绑定之上，没有列出的按钮保持默认。加载时不校验动作标记。
  - `example/sanguo_zhangjiao/config/InputHints.json`：顶层只有 `actions`，键是提示动作名。每个动作可以带这些字段：`pc`（含 `key` 与 `kind`，`kind` 为 `key` 时生成「按某键」，为 `raw` 时生成「点击某控件」）、`android`（触屏控件名）、`padKey`（用来反查按钮的动作标记）、`padFixed`（固定部件名，如右摇杆）、`padKind`、`padFallback`（手柄上未绑定时显示的文字）、`hold`（布尔：按住型操作，PC 生成「长按 X 键」、手柄生成「长按手柄 LB 键」；如 `armyWheel`）。加载时按动作名浅合并到内置默认表之上。
  - 本上下文读取但不拥有的字段：`UILayout.desktop.json` 中 `pc-*` 组件的 `hotkey`，以及 `UILayout.mobile.json` 的 `components`。两者都归「UI 框架」。
- 运行时状态：全部是内存状态，不写入存档，模块中没有序列化方法。主要包括：InputManager 的按键表、指针状态、触点表、滚轮累计量与热键表；GamepadManager 的按钮、摇杆与静息偏置；路由的待分发队列；输入帧的模态与弹窗接管标记；空中瞄准控制器的跟踪字段；手柄战斗控制器的意图与当前技能索引；提示文案记录的「最后使用的输入设备」。
- 创作文档：由编辑器的 UIEditor 编辑，UIEditor 归「UI 框架」上下文。「提示文案」页编辑三套输入方案的文案，保存到 `config/InputHints.json`（[UIEditor](file:///d:/yijian18-engine/editor/UIEditor.js#L703-L736)）。手柄绑定编辑器的可选项来自 `BINDABLE_ACTIONS`，保存时写回 `config/gamepad.json`（[UIEditor](file:///d:/yijian18-engine/editor/UIEditor.js#L2957-L3013)）。PC 热键在 UI 编辑器的「PC UI」页签中修改组件的 `hotkey` 字段。

## 7. 扩展点

新增一个输入动作，并把它绑定到键鼠、手柄和触屏。可以参照 `pc-legion`（打开军团列表）和 `pc-sit`（坐下）这两个现有条目。

1. 场景提供处理方法。创建 SceneInputBindings 时把方法作为回调传入，示例游戏的传参位置在 [BaseGameSceneSetup](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L1332-L1376)。
2. 键鼠绑定。在 [LAYOUT_HOTKEY_BINDINGS](file:///d:/yijian18-engine/src/core/scene/SceneInputBindings.js#L13-L40) 中增加一条，写明 PC 按钮组件 id、提示动作名、热键 id、处理方法名和冷却毫秒数。然后在 [register](file:///d:/yijian18-engine/src/core/scene/SceneInputBindings.js#L128-L177) 中为它注册默认键。这样按键可以在 UI 编辑器中修改，修改后提示文案自动同步。不需要改键的动作可以只在 `register` 中调用 `registerHotkey`。
3. 需要参与优先级判定时，走输入路由。把键名加进 [DEFAULT_KEYS](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js#L16)，否则路由不会为这个键生成输入事件。然后在 [registerDefaults](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js#L80-L166) 中选一个合适的槽位注册处理者。
4. 手柄绑定。在 [BINDABLE_ACTIONS](file:///d:/yijian18-engine/src/core/input/Xbox360Profile.js#L130-L145) 中增加动作标记，需要默认绑定时再在 `DEFAULT_BINDINGS` 中给出。动作标记会自动成为虚拟键，可以用 `isKeyDown` 读取，也可以作为热键的键名。如果动作需要「按住再松开」这类多帧手势，做法不同：把标记加入 `GAMEPAD_SPECIAL_ACTIONS`，在 GamepadCombatController 中增加意图类型，并在场景的战斗动作模块中处理这种意图。
5. 触屏绑定。在入口页的 `#touch-controls` 下增加一个按钮，用 `data-act`、`data-action`、`data-skill`、`data-potion` 或 `data-key` 标明它的行为，并在[触控核心的按钮分发](file:///d:/yijian18-engine/src/platform/touch/TouchControlsCore.js#L160-L239)中接入。还要在 [domIds](file:///d:/yijian18-engine/src/platform/touch/TouchControlsCore.js#L260-L284) 中登记「组件 id 到元素 id」的对应关系，否则按钮不显示，也不能在 UI 编辑器中摆放。现有的三种接法是：直接调用场景方法、经 `enqueueSceneInteract` 进入路由、用 `tapKey` 派发合成按键。
6. 提示文案。在 [DEFAULT_ACTIONS](file:///d:/yijian18-engine/src/core/input/InputHints.js#L53-L94) 中增加提示动作，或者在 UIEditor 的「提示文案」页中覆盖。
7. 校验。没有集中的校验入口。路由只对「未知的槽位名」和「缺少处理函数」给出警告。键名或动作标记写错时不会报错，只是没有系统读取它。

## 8. 不变式与红线

- 一个输入事件只能被一个处理者消费。拾取的判定顺序必须排在攻击之前，这个顺序写在优先级数组里，不依赖接线时的调用顺序：[HANDLER_PRIORITY](file:///d:/yijian18-engine/src/core/input/InputActionRouter.js#L30-L40)。
- 路由的采集与分发必须在 InputManager 清帧之前完成，否则读不到本帧的按下状态。GameEngine 路径的顺序是：帧首轮询手柄，场景处理输入，帧末清帧：[GameEngine.update](file:///d:/yijian18-engine/src/core/GameEngine.js#L269-L295)。
- 手柄一帧只轮询一次。重复轮询会清空本帧的按下沿与释放沿；帧守卫在帧末重置：[pollGamepads](file:///d:/yijian18-engine/src/core/InputManager.js#L589-L617)。
- 手柄状态不写进键盘的按键表，查询时取两者的并集。只查键盘的按下沿时不受手柄影响：[isKeyboardKeyPressed](file:///d:/yijian18-engine/src/core/InputManager.js#L531-L552)。
- 手柄战斗的意图不能延后执行。轮盘停住世界或玩家动作被锁定时，当前帧的意图直接丢弃，不留到之后的帧：[SceneCombatActions](file:///d:/yijian18-engine/src/core/scene/SceneCombatActions.js#L615-L629)。
- 空中瞄准控制器只提出请求，不执行位移。回调的结果不是成功时，状态机不推进，例如起跳被拒绝就不会进入跟踪：[_beginPress](file:///d:/yijian18-engine/src/core/scene/AirAimController.js#L196-L212)。
- 轻推按时间积分：每帧的混合比等于强度乘以帧时长；右键或触点的单次推送使用固定的混合比：[_steerByAxis](file:///d:/yijian18-engine/src/core/scene/AirAimController.js#L268-L275)。
- 方向瞄准在射程外确认时不释放，并退出瞄准态：[confirm](file:///d:/yijian18-engine/src/core/scene/SceneAimController.js#L150-L168)。
- 界面的方向导航只认左摇杆，十字键不参与方向判定。摇杆读取是边沿触发，首次读取只采集基线，避免弹窗打开的瞬间误触发：[UiNavStickReader](file:///d:/yijian18-engine/src/core/input/UiNavStickReader.js#L13-L77)。
- 触摸在 InputManager 中等价于鼠标左键。触点按下时必须同时写入按下沿的按钮值，否则指针事件会带着无效的按钮值，被交互与拾取的左键过滤拒绝：[handleTouchStart](file:///d:/yijian18-engine/src/core/InputManager.js#L381-L405)。
- 指针坐标按画布的逻辑尺寸换算，设备像素比不参与输入语义。页面被旋转或缩放时，通过坐标变换钩子修正：[updateMousePosition](file:///d:/yijian18-engine/src/core/InputManager.js#L354-L376)、[setPointerTransform](file:///d:/yijian18-engine/src/core/InputManager.js#L135-L137)。
- 鼠标按下沿与松开沿（`clicked`/`clickedButton`、`released`/`releasedButton`）都只在本帧有效，帧末 `update()` 清空；「本次按压被 UI 消费」的 `pressHandled` 跨帧保持到下一次按下（`markMouseClickHandled` 在仍有按键按住时写入），供 release-based 松手判定跳过世界点击：[handleMouseUp](file:///d:/yijian18-engine/src/core/InputManager.js#L330-L345)、[markMouseClickHandled](file:///d:/yijian18-engine/src/core/InputManager.js#L800-L816)。
- 手柄默认绑定：`X=技能选择`（短按顺切 / 按住弹技能轮盘，**方向选择用左摇杆**——X 由右拇指按住，右摇杆够不到）、`LB=战场指挥轮盘`（`armyWheel` 虚拟键，由 `SceneArmyCommandInputFlow` 读取，不进 `GAMEPAD_SPECIAL_ACTIONS`）、`LS=armyCommand`（指挥条开关）、A 保留交互 `e`；按住 LB 期间 `SceneCombatActions` 传 `shoulderOverride=true`，RB 释放技能与 X 技能选择/轮盘暂停。
- InputManager 的监听器绑定在 window 与画布上，场景销毁时必须调用 `destroy()`，否则场景重入会累积输入处理器：[initEventListeners](file:///d:/yijian18-engine/src/core/InputManager.js#L151-L194)、[destroy](file:///d:/yijian18-engine/src/core/InputManager.js#L972-L995)。
- 窗口失焦，或者指针在画布外释放时，必须解除按住状态，避免拖拽状态卡死：[releasePointerState](file:///d:/yijian18-engine/src/core/InputManager.js#L312-L324)。

## 9. 相关规格与规则文档

- [air-aim-jump-design.md](file:///d:/yijian18-engine/.trae/rules-archive/air-aim-jump-design.md)：按下即跳的状态机（第 3 节）、时序与距离参数（第 4 节）、轻推原语（第 6 节）、事件输出（第 9 节）。本上下文只负责其中的输入部分，跳跃位移的原语归「世界、地形与移动」。下面三处以代码为准：轻推强度的默认值是 1.6，文档写的是 1.2；起跳时代码没有发出 `jump.performed`，只向教程流程提交通知；跳出后的任何方向输入都会轻推，不限于同向输入。

<!-- AUTO-INVENTORY:START -->
### 模块清单（16 个，5,293 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [GamepadCombatController.js](file:///d:/yijian18-engine/src/core/input/GamepadCombatController.js) | 536 | GamepadCombatController | update, consumeIntents, hasIntent, getIntent, isWheelOpen, isAttackHolding, isSkillHolding, attackDirection … | GamepadCombatController - 手柄战斗操作控制器 |
| [GamepadManager.js](file:///d:/yijian18-engine/src/core/input/GamepadManager.js) | 496 | GamepadManager | isSupported, isConnected, onConnect, onDisconnect, poll, getButtonHoldDuration, recalibrateSticks, isButtonDown … | GamepadManager - 手柄输入管理器（Gamepad API） |
| [index.js](file:///d:/yijian18-engine/src/core/input/index.js) | 49 |  |  | core/input/index.js |
| [InputActionRouter.js](file:///d:/yijian18-engine/src/core/input/InputActionRouter.js) | 374 | InputActionRouter | setCamera, register, clearHandlers, clearAll, enqueue, enqueueInteract, enqueueKey, collect … | 统一输入路由 |
| [InputEvent.js](file:///d:/yijian18-engine/src/core/input/InputEvent.js) | 144 | InputEvent | isConsumed, consume, isLeftDown, isRightDown, isKey, describe | 统一输入事件 |
| [InputHints.js](file:///d:/yijian18-engine/src/core/input/InputHints.js) | 326 | InputHintsRegistry | onSchemeChanged, setInputManager, getActions, getDefaultActions, load, merge, setScheme, notifyMouseOrKeyboard … | InputHints - 按输入方案分版本的操作提示文案（框架级） |
| [SceneInputFlow.js](file:///d:/yijian18-engine/src/core/input/SceneInputFlow.js) | 294 | SceneInputFlow | registerDefaults, beforeFrame, isWorldInputBlocked, isMovementInputBlocked, afterSystems, flush, releaseFrame, dispose | 帧输入编排 |
| [UiNavStickReader.js](file:///d:/yijian18-engine/src/core/input/UiNavStickReader.js) | 81 | UiNavStickReader | reset, read | UI 方向导航统一读取器（手柄侧） |
| [Xbox360Profile.js](file:///d:/yijian18-engine/src/core/input/Xbox360Profile.js) | 221 |  |  | Xbox 360（以及所有遵循 W3C "standard" 映射的兼容手柄）的按键档案 |
| [InputManager.js](file:///d:/yijian18-engine/src/core/InputManager.js) | 1046 | InputManager |  | 触摸位移超过该值（逻辑像素）视为滑动，取消长按资格 |
| [AirAimController.js](file:///d:/yijian18-engine/src/core/scene/AirAimController.js) | 328 | AirAimController | setPressJumpCallback, setLaunchCallback, setBigJumpCallback, setAirRedirectCallback, setSteerCallback, setPointerJumpCallback, update, canSteer … | AirAimController - 按下即跳控制器（v3 |
| [SceneAimController.js](file:///d:/yijian18-engine/src/core/scene/SceneAimController.js) | 172 | SceneAimController | isAiming, enter, cancel, aimAtWorldPoint, aimByDirection, getPreviewIndex, confirm | SceneAimController - 三端统一的方向瞄准（框架级） |
| [SceneInputBindings.js](file:///d:/yijian18-engine/src/core/scene/SceneInputBindings.js) | 259 | SceneInputBindings | register, applyLayoutHotkeys, loadGamepadConfig | PC 功能按钮 → 布局 JSON（UILayout.desktop.json）`hotkey` 字段的运行时绑定表 |
| [SkillAimTouchCore.js](file:///d:/yijian18-engine/src/platform/touch/SkillAimTouchCore.js) | 300 |  |  | 触屏技能瞄准核心 |
| [TouchControlsCore.js](file:///d:/yijian18-engine/src/platform/touch/TouchControlsCore.js) | 491 |  |  | 触控核心 |
| [VirtualJoystickCore.js](file:///d:/yijian18-engine/src/platform/touch/VirtualJoystickCore.js) | 176 |  |  | 左下角虚拟摇杆 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(4)、「渲染」(1)、「角色、NPC 与实体生命周期」(1)、「UI 框架」(1)
- 下游：「任务、触发、教程与对话」(12)、「三国张角剧情场景流程」(11)、「UI 框架」(10)、「世界、地形与移动」(8)、「战斗与技能」(7)、「军团与大地图战争」(5)、「物品、背包与掉落」(5)、「场景运行时」(4)、「军需、运输与遭遇」(3)、「采集与生产锻造」(3)、「联机、同步与社交」(2)、「建设与城镇治理」(2)、「角色成长」(2)、「引擎内核与注册表」(1)、「角色、NPC 与实体生命周期」(1)、「表现配置、特效与音频」(1)、「大地图与行军」(1)、「编辑器基础设施」(1)、「任务、触发与教程编排编辑器」(1)

### 内容数据
- 数据文件：config/InputHints.json（actions: object{42}）、config/gamepad.json（bindings: object{17}, deadzone: number, triggerThreshold: number）
<!-- AUTO-INVENTORY:END -->
