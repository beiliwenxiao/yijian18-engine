# 表现配置、特效与音频（presentation）

> 层：引擎平台层｜表现档案（PresentationProfile）、场景特效、提示呈现与音频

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
### 模块清单（28 个，8,358 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [S09AudioDirector.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S09AudioDirector.js) | 87 | S09AudioDirector | syncScene, enter, playFeedback, leave, dispose | S09 音频编排器 |
| [SanguoCombatSfxCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoCombatSfxCoordinator.js) | 167 | SanguoCombatSfxCoordinator | dispose | SanguoCombatSfxCoordinator - 战斗/技能/移动音效反馈协调器 |
| [AudioManager.js](file:///D:/yijian18-engine/src/core/AudioManager.js) | 647 | AudioManager |  | 音频设置持久化键（音乐/音效开关与音量，跨会话保留） |
| [CharacterGlow.js](file:///D:/yijian18-engine/src/core/CharacterGlow.js) | 50 |  |  | 角色自身光晕半径 + 近战射程推导的唯一权威实现 |
| [PresentationProfile.js](file:///D:/yijian18-engine/src/core/PresentationProfile.js) | 78 |  |  |  |
| [FadeOverlayTransition.js](file:///D:/yijian18-engine/src/core/scene/FadeOverlayTransition.js) | 148 | FadeOverlayTransition | start, update, render, cancel | 由场景 update/render 驱动的淡黑覆盖层，不持有场景或渲染循环 |
| [OnboardingUiProjection.js](file:///D:/yijian18-engine/src/core/scene/OnboardingUiProjection.js) | 189 | OnboardingUiProjection | load, refresh, getProjection, dismissComponent, dispose | OnboardingUiProjection - 由已提交领域事实派生的渐进 UI 状态 |
| [SceneAimPresentation.js](file:///D:/yijian18-engine/src/core/scene/SceneAimPresentation.js) | 121 | SceneAimPresentation | set, clear, render | SceneAimPresentation - 统一技能、轻功和投掷的瞄准预览状态 |
| [SceneBgmDirector.js](file:///D:/yijian18-engine/src/core/scene/SceneBgmDirector.js) | 106 | SceneBgmDirector |  | SceneBgmDirector - 数据驱动的场景背景音乐编排器 |
| [SceneHintPresenter.js](file:///D:/yijian18-engine/src/core/scene/SceneHintPresenter.js) | 293 | SceneHintPresenter | showScreen, hideScreen, setCallbacks, showHint, hideHint, clearForRestore, dispose | 统一拥有场景屏幕提示与回调提示 |
| [SceneHudUpdater.js](file:///D:/yijian18-engine/src/core/scene/SceneHudUpdater.js) | 330 | SceneHudUpdater | updateCooldowns, updateDialogue, updatePanels, updateMinimap, update | 小地图圆点阵营关系（2026-12-03 用户裁定 |
| [SceneWorldPresentation.js](file:///D:/yijian18-engine/src/core/scene/SceneWorldPresentation.js) | 144 | SceneWorldPresentation | renderBackground, renderPickupItems, renderFlightShadow | 通用世界背景、掉落物和战斗空间表现 |
| [WorldActionPresentation.js](file:///D:/yijian18-engine/src/core/scene/WorldActionPresentation.js) | 193 | WorldActionPresentation | handleEvent, update, getSortY, render, dispose | 短时世界动作的纯表现层 |
| [PresentationProfileSchemas.js](file:///D:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js) | 133 |  | validate | window |
| [AimPreviewRenderer.js](file:///D:/yijian18-engine/src/rendering/AimPreviewRenderer.js) | 154 | AimPreviewRenderer | render, renderRange, renderTarget | AimPreviewRenderer - 技能/动作瞄准预览虚线框（框架级，纯绘制） |
| [ClickFeedbackRenderer.js](file:///D:/yijian18-engine/src/rendering/ClickFeedbackRenderer.js) | 107 | ClickFeedbackRenderer | createRing, prune, renderWorldRings | ClickFeedbackRenderer - 点击反馈光圈（框架级） |
| [CombatEffects.js](file:///D:/yijian18-engine/src/rendering/CombatEffects.js) | 448 | CombatEffects | createDamageNumber, updateDamageNumbers, renderDamageNumbers, createFlashEffect, updateFlashEffects, applyFlashEffect, resetFlashEffect, createHealEffect … | CombatEffects - 战斗特效管理器 |
| [EventTargetFlash.js](file:///D:/yijian18-engine/src/rendering/EventTargetFlash.js) | 148 | EventTargetFlash | spawn, prune, reset, render | EventTargetFlash - 事件目标世界空间闪烁光（框架级） |
| [SoftEdge.js](file:///D:/yijian18-engine/src/rendering/fx/SoftEdge.js) | 190 | SoftEdgeManager | composite, dispose | SoftEdge - 区域特效软边管理器（M4.5 河流边缘软化 · 方案 B） |
| [SwayFX.js](file:///D:/yijian18-engine/src/rendering/fx/SwayFX.js) | 279 | SwayFXRenderer | register, get, list, getDefaults, coerceParams, coerceField, setWind, beginFrame … | SwayFX - 物体摆动特效（树/草随风轻摆，M3） |
| [TrailBuffer.js](file:///D:/yijian18-engine/src/rendering/fx/TrailBuffer.js) | 361 | TrailBuffer, TrailFXManager | matches, stamp, fade, composite, dispose | TrailBuffer - 区域痕迹缓存（水滩涟漪/湿痕、沙滩压痕的 Canvas2D 实现） |
| [ZoneFXPresets.js](file:///D:/yijian18-engine/src/rendering/fx/ZoneFXPresets.js) | 1527 |  | createPattern, get, list, getDefaults, coerceParams, coerceField | ZoneFXPresets - 区域视觉特效预设注册表（Canvas2D 程序化"着色器"） |
| [ZoneFXRenderer.js](file:///D:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js) | 311 | ZoneFXRenderer | setImageResolver, renderShapes, isInView, sceneHasFX, stampTrailShape, stampTrailAt, dispose | ZoneFXRenderer - 区域视觉特效渲染器（区域"着色器"统一入口） |
| [GroundMarkerRenderer.js](file:///D:/yijian18-engine/src/rendering/GroundMarkerRenderer.js) | 105 | GroundMarkerRenderer | renderGlowEllipse | GroundMarkerRenderer - 地面发光标记（框架级） |
| [LightGlowRenderer.js](file:///D:/yijian18-engine/src/rendering/LightGlowRenderer.js) | 239 | LightGlowRenderer | normalize, normalizeCached, normalizeColor, flickerFactor, draw, paintGradientGlow, getGlowSprite | LightGlowRenderer - 物品点光晕渲染器（框架级，纯绘制无状态） |
| [SkillEffects.js](file:///D:/yijian18-engine/src/rendering/SkillEffects.js) | 1235 | SkillEffects | update, updateProjectile, render, createSkillEffect, createSlashEffect, createHeavySlashEffect, createChargeEffect, createShieldEffect … | 技能特效系统 - 为不同技能创建粒子特效 |
| [PanoramaOverlay.js](file:///D:/yijian18-engine/src/ui/PanoramaOverlay.js) | 402 | PanoramaOverlay | visible, show, hide, update, handleInput, render, dispose | 全景 / 过场播放层（全屏覆盖，独立于场景实体） |
| [SceneStatusBadgesView.js](file:///D:/yijian18-engine/src/ui/SceneStatusBadgesView.js) | 166 | SceneStatusBadgesView | x, y, width, height, visible, handleMouseClick, render | SceneStatusBadgesView - 小地图侧资源读数与军团徽章（框架级只读 HUD 视图） |

### 代码依赖（按 import 计数）

- 上游：「渲染」(5)、「引擎内核与注册表」(3)、「编辑器基础设施」(2)、「世界、地形与移动」(1)、「物品、背包与掉落」(1)、「输入与平台适配」(1)
- 下游：「三国张角剧情场景流程」(18)、「场景运行时」(11)、「场景编辑器」(5)、「世界、地形与移动」(4)、「渲染」(3)、「战斗与技能」(2)、「资源与清单」(1)、「编辑器基础设施」(1)

### 内容数据
- 工程字段：presentation（object{1}）、audio（object{1}）
- 数据文件：config/presentation.json（schemaVersion: number, id: string, visualStyle: object{3}, logicalResolution: object{3}, world: object{4}, camera: object{2}, actors: object{3}, ui: object{1}, palette: object{8}）、data/AudioConfig.json（schemaVersion: number, music: object{0}, sfx: object{0}, sceneMusic: object{0}, notes: object{2}）
<!-- AUTO-INVENTORY:END -->
