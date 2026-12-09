# 输入与平台适配（input.platform）

> 层：引擎平台层｜键鼠、手柄、触屏输入采集，输入动作路由与空中瞄准控制

> 状态：语义层待编写，推进顺序见 00-overview.md 第 7 节；文末的清单段已由脚本生成。

## 1. 领域定义

（待编写）

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|

## 4. 领域事件与命令

（待编写）

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|

## 6. 数据契约

（待编写）

## 7. 扩展点

（待编写）

## 8. 不变式与红线

（待编写）

## 9. 相关规格与规则文档

（待编写）

<!-- AUTO-INVENTORY:START -->
### 模块清单（16 个，5,093 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [GamepadCombatController.js](file:///D:/yijian18-engine/src/core/input/GamepadCombatController.js) | 533 | GamepadCombatController | update, consumeIntents, hasIntent, getIntent, isWheelOpen, isAttackHolding, isSkillHolding, attackDirection … | GamepadCombatController - 手柄战斗操作控制器 |
| [GamepadManager.js](file:///D:/yijian18-engine/src/core/input/GamepadManager.js) | 496 | GamepadManager | isSupported, isConnected, onConnect, onDisconnect, poll, getButtonHoldDuration, recalibrateSticks, isButtonDown … | GamepadManager - 手柄输入管理器（Gamepad API） |
| [index.js](file:///D:/yijian18-engine/src/core/input/index.js) | 49 |  |  | core/input/index.js |
| [InputActionRouter.js](file:///D:/yijian18-engine/src/core/input/InputActionRouter.js) | 374 | InputActionRouter | setCamera, register, clearHandlers, clearAll, enqueue, enqueueInteract, enqueueKey, collect … | 统一输入路由 |
| [InputEvent.js](file:///D:/yijian18-engine/src/core/input/InputEvent.js) | 144 | InputEvent | isConsumed, consume, isLeftDown, isRightDown, isKey, describe | 统一输入事件 |
| [InputHints.js](file:///D:/yijian18-engine/src/core/input/InputHints.js) | 321 | InputHintsRegistry | onSchemeChanged, setInputManager, getActions, getDefaultActions, load, merge, setScheme, notifyMouseOrKeyboard … | InputHints - 按输入方案分版本的操作提示文案（框架级） |
| [SceneInputFlow.js](file:///D:/yijian18-engine/src/core/input/SceneInputFlow.js) | 294 | SceneInputFlow | registerDefaults, beforeFrame, isWorldInputBlocked, isMovementInputBlocked, afterSystems, flush, releaseFrame, dispose | 帧输入编排 |
| [UiNavStickReader.js](file:///D:/yijian18-engine/src/core/input/UiNavStickReader.js) | 81 | UiNavStickReader | reset, read | UI 方向导航统一读取器（手柄侧） |
| [Xbox360Profile.js](file:///D:/yijian18-engine/src/core/input/Xbox360Profile.js) | 217 |  |  | Xbox 360（以及所有遵循 W3C "standard" 映射的兼容手柄）的按键档案 |
| [InputManager.js](file:///D:/yijian18-engine/src/core/InputManager.js) | 997 | InputManager |  | 触摸位移超过该值（逻辑像素）视为滑动，取消长按资格 |
| [AirAimController.js](file:///D:/yijian18-engine/src/core/scene/AirAimController.js) | 289 | AirAimController | setPressJumpCallback, setLaunchCallback, setBigJumpCallback, setAirRedirectCallback, setSteerCallback, update, canSteer, steerTowardsPointer … | AirAimController - 按下即跳控制器（v3 |
| [SceneAimController.js](file:///D:/yijian18-engine/src/core/scene/SceneAimController.js) | 172 | SceneAimController | isAiming, enter, cancel, aimAtWorldPoint, aimByDirection, getPreviewIndex, confirm | SceneAimController - 三端统一的方向瞄准（框架级） |
| [SceneInputBindings.js](file:///D:/yijian18-engine/src/core/scene/SceneInputBindings.js) | 245 | SceneInputBindings | register, applyLayoutHotkeys, loadGamepadConfig | PC 功能按钮 → 布局 JSON（UILayout.desktop.json）`hotkey` 字段的运行时绑定表 |
| [SkillAimTouchCore.js](file:///D:/yijian18-engine/src/platform/touch/SkillAimTouchCore.js) | 300 |  |  | 触屏技能瞄准核心 |
| [TouchControlsCore.js](file:///D:/yijian18-engine/src/platform/touch/TouchControlsCore.js) | 405 |  |  | 触控核心 |
| [VirtualJoystickCore.js](file:///D:/yijian18-engine/src/platform/touch/VirtualJoystickCore.js) | 176 |  |  | 左下角虚拟摇杆 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(4)、「渲染」(1)、「角色、NPC 与实体生命周期」(1)、「UI 框架」(1)
- 下游：「任务、触发、教程与对话」(12)、「三国张角剧情场景流程」(11)、「UI 框架」(10)、「世界、地形与移动」(8)、「战斗与技能」(7)、「物品、背包与掉落」(5)、「场景运行时」(4)、「军需、运输与遭遇」(3)、「采集与生产锻造」(3)、「联机、同步与社交」(2)、「角色成长」(2)、「引擎内核与注册表」(1)、「角色、NPC 与实体生命周期」(1)、「表现配置、特效与音频」(1)、「大地图与行军」(1)、「编辑器基础设施」(1)、「任务、触发与教程编排编辑器」(1)

### 内容数据
- 数据文件：config/InputHints.json（actions: object{40}）、config/gamepad.json（bindings: object{17}, deadzone: number, triggerThreshold: number）
<!-- AUTO-INVENTORY:END -->
