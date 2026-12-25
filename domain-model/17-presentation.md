# 表现配置、特效与音频（presentation）

> 层：引擎平台层｜表现档案的数据契约，以及建立在渲染能力之上的音频管理、提示呈现、HUD 投影与具体特效

## 1. 领域定义

本上下文回答三件事：游戏按什么视觉规格呈现（表现档案），领域状态与已发生的事实如何变成玩家看到的提示、标记和特效（表现层），以及如何发声（音频）。贯穿全部模块的约定是：表现层只读取定义数据、系统状态和已提交的回调，不拥有动作计时、库存或任何领域状态。

**负责**

- 表现档案（PresentationProfile）：逻辑分辨率、世界网格、相机跟随、角色显示与碰撞尺寸、调色板的默认值、归一化与规范模型，见 [PresentationProfile.js](file:///d:/yijian18-engine/src/core/PresentationProfile.js#L28-L75) 与 [PresentationProfileSchemas.js](file:///d:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js#L95-L132)。
- 音频：AudioManager 负责音效与音乐两类音频的注册、播放、音量、开关与设置持久化；SceneBgmDirector 按场景声明切换背景音乐。
- 提示与 HUD 投影：屏幕提示与回调提示（SceneHintPresenter）、HUD 逐帧更新（SceneHudUpdater）、渐进 UI 投影（OnboardingUiProjection）、小地图侧的资源读数与军团徽章（SceneStatusBadgesView；框架级视图保留，S02 场景不再注入 providers——军团信息与资源读数已整块并入军团面板）、淡黑过渡（FadeOverlayTransition）、全景与过场播放层（PanoramaOverlay）。
- 世界内的具体表现：掉落物与地面背景（SceneWorldPresentation）、瞄准预览（SceneAimPresentation 与 AimPreviewRenderer）、点击光圈（ClickFeedbackRenderer）、事件目标闪光（EventTargetFlash）、地面标记（GroundMarkerRenderer）、物品光晕（LightGlowRenderer）、工作台动作呈现（WorldActionPresentation）、伤害飘字与受击闪烁（CombatEffects）、技能粒子与抛射物（SkillEffects）。
- 区域特效与物体摆动：预设库与渲染器（ZoneFXPresets、ZoneFXRenderer）、痕迹缓存（TrailBuffer）、软边合成（SoftEdge）、摆动（SwayFX）。


**不负责**

- 基础绘制能力。精灵、阴影、遮挡淡出、粒子系统（ParticleSystem）和形状路径（ShapeRenderer）归「渲染」上下文。本上下文的特效都建在它们之上，例如 CombatEffects 与 SkillEffects 的粒子系统由外部传入。
- 特效何时触发。伤害结算、技能施放、跳跃、采集等领域逻辑归战斗、世界、效果等上下文，由它们调用本上下文的特效入口；触发器动作 `panorama.command` 的定义归「任务、触发、教程与对话」上下文。
- 何时调用绘制。光晕与地面标记由渲染管线的屏幕层调用，点击光圈由世界交互模块调用，区域特效与摆动由场景地形驱动，这些调用点分别归渲染上下文和「世界、地形与移动」上下文。
- UI 控件本身。面板、小地图、对话框归「UI 框架」，SceneHudUpdater 只是把系统状态逐帧推给它们。
- 音频资源的登记与解析，归「资源与清单」上下文。
- 示例游戏的音频编排代码：S09 场景的专属音频导演（S09AudioDirector）与战斗、技能、移动音效协调器（SanguoCombatSfxCoordinator）。它们位于 `example/sanguo_zhangjiao/systems/`，归「三国张角剧情场景流程」。

**上游与下游**

- 上游（代码依赖）：渲染（ShapeRenderer、ItemSpriteRenderer、EntityRenderer2D）、引擎内核（Logger、ObjectPool）、输入与平台适配（InputHints，提示文案按输入方案格式化）、世界（SceneSpatialGeometry，任务标记定位）。
- 下游：示例游戏的场景代码、场景运行时的系统装配、场景编辑器（读取预设 schema 生成参数表单）、渲染管线、战斗系统。
- 两个音频编排模块归「三国张角剧情场景流程」上下文；它们消费的音频键名是项目内容，不是引擎通用约定。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 表现档案（PresentationProfile） | 项目级视觉规格：逻辑分辨率与缩放模式、世界网格、相机跟随与死区、玩家与单位的显示尺寸、脚印、碰撞半径与椭圆、移动端最小字号、调色板 | [normalizePresentationProfile](file:///d:/yijian18-engine/src/core/PresentationProfile.js#L55-L75) | [presentation.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/presentation.json)，由工程文件的 `presentation` 字段引用 |
| 表现规范模型 | 表现档案的结构定义，一个主模型加十个子模型；字段白名单，未知字段校验失败 | [PRESENTATION_PROFILE_SCHEMA](file:///d:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js#L95-L124)、[PRESENTATION_PROFILE_SCHEMAS](file:///d:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js#L126-L132) | 经 [ContentSchemas.js](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L483) 汇总注册 |
| 音频条目（cue） | 一条已登记的音频，分音效（sound）与音乐（music）两类，以字符串键名索引 | [AudioManager.js](file:///d:/yijian18-engine/src/core/AudioManager.js#L180-L219) 的 `sounds` 与 `music` 两张表 | 资源清单中 `runtime2D.mode` 为 `audio` 的条目 |
| 路径型背景音乐 | 场景的 `audio.bgm` 写成相对路径时不需要清单登记，导演按需注册一次，键名为 `path:` 加相对路径 | [SceneBgmDirector.js](file:///d:/yijian18-engine/src/core/scene/SceneBgmDirector.js#L54-L86) | 场景 JSON 顶层 `audio` |
| 事件音效映射 | 一类游戏事件到音频条目的对应关系，含音量与音高抖动；技能按名称关键字规则匹配；由示例游戏的战斗音效协调器应用，该模块归「三国张角剧情场景流程」 | [DEFAULT_EVENT_CUES](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoCombatSfxCoordinator.js#L33-L48) | 工程文件顶层 `audio.events` |
| 屏幕提示（screen request） | 屏幕上方的一次性提示，带所有者、优先级、排队过期时间与隐藏回调 | [showScreen](file:///d:/yijian18-engine/src/core/scene/SceneHintPresenter.js#L59-L73) | 运行时对象，不入档 |
| 回调提示（hint） | 绑定显示与隐藏回调的持续提示，例如交互提示；屏幕提示显示期间暂不呈现 | [showHint](file:///d:/yijian18-engine/src/core/scene/SceneHintPresenter.js#L93-L102) | 运行时对象，不入档 |
| 区域特效声明（fx） | 写在场景形状上的 `{ preset, params }`，声明该区域使用哪个预设及参数 | [ZoneFXRenderer.renderShapes](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js#L181-L190) | 场景 JSON 中 shape 对象的 `fx` 字段 |
| 区域特效预设（preset） | 一个区域效果的定义：标识、名称、参数 schema、渲染函数，可选的默认值覆盖；内置十一个 | [ZoneFXPresets.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXPresets.js#L1366-L1416) | 代码注册 |
| 痕迹缓存（TrailBuffer） | 每个带痕迹特效的区域一张降分辨率离屏画布，记录实体经过留下的印迹并随时间衰减 | [TrailFXManager](file:///d:/yijian18-engine/src/rendering/fx/TrailBuffer.js#L226-L291) | 运行时离屏画布 |
| 软边合成（SoftEdge） | 把区域底色画进离屏画布，再用羽化遮罩裁出内外双向过渡带后贴回主画布 | [SoftEdgeManager.composite](file:///d:/yijian18-engine/src/rendering/fx/SoftEdge.js#L71-L96) | 运行时离屏画布 |
| 摆动声明（sway）与摆动预设 | 物体上的 `{ preset, params }` 声明；预设的 `mode` 分整株、分段、骨骼三档实现，内置四个预设 | [SwayFXPresets](file:///d:/yijian18-engine/src/rendering/fx/SwayFX.js#L94-L138)、[render](file:///d:/yijian18-engine/src/rendering/fx/SwayFX.js#L192-L206) | 装饰物或切片对象的 `sway`、放置物的 `overrides.sway` |
| 物品发光（glow） | 物品定义上的发光块：颜色、半径、强度、闪烁方式、光心偏移；半径大于 0 才发光 | [LightGlowRenderer.normalize](file:///d:/yijian18-engine/src/rendering/LightGlowRenderer.js#L55-L66) | 物品定义的 `glow`、放置物的 `overrides.glow` |
| 瞄准预览（preview） | 技能、远程攻击、投掷、轻功的落点状态：目标点、是否在射程内、颜色 | [SceneAimPresentation.set](file:///d:/yijian18-engine/src/core/scene/SceneAimPresentation.js#L34-L68) | 运行时对象 |
| 渐进 UI 投影 | 由渐进 UI 定义和故事状态派生的每个受控组件的可见、启用、高亮状态 | [_buildProjection](file:///d:/yijian18-engine/src/core/scene/OnboardingUiProjection.js#L89-L123) | 定义文件 `config/OnboardingUI.json` |
| 淡黑过渡（FadeOverlayTransition） | 由场景的更新与渲染驱动的黑屏淡出、回调、淡入流程，自身不持有场景或渲染循环 | [FadeOverlayTransition.js](file:///d:/yijian18-engine/src/core/scene/FadeOverlayTransition.js#L35-L74) | 运行时对象 |
| 角色光晕半径 | 角色自身柔光圆的半径，同时是近战默认射程的计算基准 | [CharacterGlow.js](file:///d:/yijian18-engine/src/core/CharacterGlow.js#L24-L48) | 代码常量 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 表现档案 | normalizePresentationProfile | 缺失或非法的字段一律回退默认值；缩放模式只能是 fit、stretch、window 之一；方向数只能是 4 或 8；尺寸类数值必须大于 0；默认档案对象不可修改 | [PresentationProfile.js](file:///d:/yijian18-engine/src/core/PresentationProfile.js#L55-L75)、[validate](file:///d:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js#L108-L123) |
| 音频库 | AudioManager | 同一时刻只有一首背景音乐，重复请求正在播放的曲目不再操作；实际音量等于条目基础音量、轨道音量、主音量三者的乘积；音效优先走 Web Audio，解码或播放失败回退 HTMLAudio；关闭音乐时记住曲目，重新开启后续播 | [playSound](file:///d:/yijian18-engine/src/core/AudioManager.js#L229-L285)、[playMusic](file:///d:/yijian18-engine/src/core/AudioManager.js#L378-L421) |
| 场景背景音乐所有权 | SceneBgmDirector | 只回收自己启动的曲子；场景未声明或音频条目未登记时只做释放，不触碰其他导演正在播放的音乐 | [syncScene](file:///d:/yijian18-engine/src/core/scene/SceneBgmDirector.js#L54-L86)、[_releaseIfOwned](file:///d:/yijian18-engine/src/core/scene/SceneBgmDirector.js#L88-L96) |
| 屏幕提示 | SceneHintPresenter | 同一时刻只有一个屏幕提示可见；所有者为 `tutorial` 的请求优先级最高且排队永不过期；队列最多 24 条，普通请求默认 6 秒过期；过期淘汰与读档清空都不调用隐藏回调 | [SceneHintPresenter.js](file:///d:/yijian18-engine/src/core/scene/SceneHintPresenter.js#L143-L162)、[_enqueueScreen](file:///d:/yijian18-engine/src/core/scene/SceneHintPresenter.js#L203-L225)、[clearForRestore](file:///d:/yijian18-engine/src/core/scene/SceneHintPresenter.js#L117-L128) |
| HUD 投影 | SceneHudUpdater | 只依赖注入的取值函数；任务标记的目标集不变时复用上次的解析结果（1 秒过期）；敌方标记对象原地复用；物品获得弹窗的倒计时不受界面节流影响 | [SceneHudUpdater.js](file:///d:/yijian18-engine/src/core/scene/SceneHudUpdater.js#L129-L149)、[_updateTaskMarkers](file:///d:/yijian18-engine/src/core/scene/SceneHudUpdater.js#L178-L240) |
| 区域特效渲染器 | ZoneFXRenderer | 每个实例独占一份痕迹管理器与一份软边管理器；只处理类型为 `shape` 且带 `fx.preset` 的对象；参数在每次渲染前都按 schema 矫正 | [ZoneFXRenderer.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js#L93-L110)、[renderShape](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js#L198-L205) |
| 痕迹缓存 | TrailFXManager | 每个区域一张缓存，分辨率不超过一半且单边不超过 768 像素；缓存条目最多 32 个；同一行走者走出间距阈值才盖下一印；视口外的区域不推进衰减 | [TrailBuffer.js](file:///d:/yijian18-engine/src/rendering/fx/TrailBuffer.js#L26-L35)、[stamp](file:///d:/yijian18-engine/src/rendering/fx/TrailBuffer.js#L251-L278) |
| 战斗飘字与受击闪烁 | CombatEffects | 伤害数字与闪烁效果都从对象池取用，初始与最大数量分别为 100 与 500、50 与 200；到期归还对象池 | [CombatEffects.js](file:///d:/yijian18-engine/src/rendering/CombatEffects.js#L33-L80) |
| 淡黑过渡 | FadeOverlayTransition | 同一时刻只有一次过渡；用递增的版本号作废过期的回调结果；被新的过渡取代、被取消、作用域释放都按取消结算 | [FadeOverlayTransition.js](file:///d:/yijian18-engine/src/core/scene/FadeOverlayTransition.js#L35-L55)、[_isCurrent](file:///d:/yijian18-engine/src/core/scene/FadeOverlayTransition.js#L132-L134) |
| 全景播放层 | PanoramaOverlay | 状态在空闲、加载、播放、关闭之间流转；新播放立即结算旧的播放；加载用令牌防止过期结果生效；可见期间消费输入 | [PanoramaOverlay.js](file:///d:/yijian18-engine/src/ui/PanoramaOverlay.js#L63-L120) |
| 渐进 UI 投影 | OnboardingUiProjection | 投影只由定义与故事状态计算，运行时不保存进度；受控组件编号唯一，规则只能引用已声明的组件 | [_buildProjection](file:///d:/yijian18-engine/src/core/scene/OnboardingUiProjection.js#L89-L123)、[_validateDefinition](file:///d:/yijian18-engine/src/core/scene/OnboardingUiProjection.js#L163-L185) |

## 4. 领域事件与命令

本上下文不向事件总线发送任何字符串事件，对外的通知方式是回调与 Promise。

- 发布的通知：
  - SceneHintPresenter 把屏幕提示交给页面全局函数 `window.__ddShowTips(title, text)` 与 `window.__ddHideTips()`，示例游戏在 [index.html](file:///d:/yijian18-engine/example/sanguo_zhangjiao/index.html#L1527-L1528) 中定义这两个函数；回调提示经 `setCallbacks` 注册的显示、隐藏回调通知；屏幕提示被隐藏时调用请求自带的 `onHidden`。
  - [FadeOverlayTransition.start](file:///d:/yijian18-engine/src/core/scene/FadeOverlayTransition.js#L35-L55) 返回的 Promise 在完成时解析为 `{cancelled: false, value}`，取消时解析为 `{cancelled: true, reason}`，`reason` 取值 superseded、cancelled、disposed。
  - [PanoramaOverlay.show](file:///d:/yijian18-engine/src/ui/PanoramaOverlay.js#L63-L87) 返回的 Promise 解析为 `{ok, reason}`，`reason` 取值 closed、skipped、timeout、ended、replaced、loadFailed、noAsset、disposed，加载失败与缺少资源时 `ok` 为 false。
  - OnboardingUiProjection 在投影结果变化时调用 `onProjection(projection)`。
- 消费的事件：
  - 示例游戏的战斗音效协调器（归「三国张角剧情场景流程」）通过监听注册消费其他上下文的事实，不使用字符串事件名：`combatSystem.addDamageListener`、`combatSystem.addSkillCastListener`、`jumpSystem.addJumpListener`、`jumpSystem.addLandListener`、`meleeAttackSystem.onAttackPerformed`，见 [_install](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoCombatSfxCoordinator.js#L69-L98)。
  - WorldActionPresentation 的 [handleEvent](file:///d:/yijian18-engine/src/core/scene/WorldActionPresentation.js#L38-L77) 接收方法级事件名 `started`、`progress`、`completed`、`interrupted`，负载为锚点实体、输入与产出的稳定资源 ID、进度。除单元测试外，仓库内没有找到调用它的业务代码。
  - 触发器动作 `panorama.command` 在 [TriggerActions.js](file:///d:/yijian18-engine/src/systems/TriggerActions.js#L127) 调用场景的全景播放入口。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 音频注册与播放（AudioManager） | `addSound`、`addMusic`、`playSound`、`stopSound`、`playMusic`、`stopMusic`、`setMusicEnabled`、`setSoundEnabled`、`setMasterVolume`、`setSoundVolume`、`setMusicVolume`、`setMuted`、`clear` | `playSound` 支持 `volume`、`loop`、`pitchJitter` 三个选项 |
| 背景音乐（SceneBgmDirector） | `syncScene`、`dispose` | 场景切换与读档恢复时调用 |
| 提示（SceneHintPresenter） | `showScreen`、`hideScreen`、`showHint`、`hideHint`、`setCallbacks`、`clearForRestore`、`dispose` | 示例游戏经 [BaseGameScenePresentation.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameScenePresentation.js#L101-L105) 转调 |
| HUD（SceneHudUpdater） | `update` | 内部依次更新冷却、对话框、面板、小地图与实体点选 |
| 瞄准预览（SceneAimPresentation） | `set`、`clear`、`render` | 技能索引为负数时表示远程攻击、投掷、轻功 |
| 特效（CombatEffects、SkillEffects） | `createDamageNumber`、`createFlashEffect`、`createHealEffect`、`createCriticalEffect`、`createBlockEffect`、`createDodgeEffect`、`createSkillEffect`、`createCatapultProjectile` | `createSkillEffect` 按技能 ID 分派，未知 ID 回退默认特效并告警 |
| 世界引导（EventTargetFlash） | `spawn`、`prune`、`reset`、`render` | 同一 `eventId` 只闪一次 |
| 过渡与全景 | `FadeOverlayTransition.start`、`PanoramaOverlay.show`、`hide`、`update`、`handleInput`、`render` | 都由场景的更新与渲染驱动 |
| 渐进 UI（OnboardingUiProjection） | `load`、`refresh`、`getProjection`、`dismissComponent` | `dismissComponent` 熄灭一次教学高亮 |
| 预设注册表 | `ZoneFXPresets.register`、`SwayFXPresets.register` | 两者的 `get`、`list`、`getDefaults`、`coerceParams`、`coerceField` 同构 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 渲染 | 上游 / 下游 | 本上下文依赖渲染的形状路径、掉落物手绘画法与实体标签距离常量；渲染一侧又反过来使用本上下文的纯绘制组件：渲染管线调用光晕与地面标记，实体渲染器使用摆动渲染器，世界交互使用点击光圈。两个上下文存在双向代码依赖 |
| 引擎内核与注册表 | 上游 / 下游 | 依赖日志与对象池；表现规范模型经内容校验模块汇总后参与校验 |
| 资源与清单 | 上游 / 下游 | AssetManager 持有唯一的 AudioManager，并在读取资源清单时把其中的音频条目登记进 AudioManager，见 [AssetManager.js](file:///d:/yijian18-engine/src/core/AssetManager.js#L216-L228) |
| 场景运行时 | 宿主 | 系统装配器创建战斗特效、技能特效与世界动作表现并投影到场景上下文，见 [SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L359) 与 [同文件](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L800-L805) |
| 世界、地形与移动 | 上游 / 下游 | 场景地形持有区域特效与摆动渲染器，收集带声明的形状与装饰物并在绘制地面时调用，见 [Scene1Terrain.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js#L1627-L1641)；地形碰撞解算后触发痕迹盖印，见 [SceneTerrainBinding.js](file:///d:/yijian18-engine/src/core/scene/SceneTerrainBinding.js#L163)；任务标记定位借用场景空间几何 |
| 场景编辑器 | 创作 | 编辑器在形状、装饰物、放置物上写入 `fx` 与 `sway` 声明，并按预设 schema 自动生成参数表单，见 [SceneEditorUI.js](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L3405-L3411) 与 [摆动表单](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L3477-L3483)；预设 schema 是双方共用的契约，编辑器画布与运行时使用同一份渲染实现 |
| 战斗与技能 | 上游 / 下游 | 战斗系统调用技能特效、战斗飘字与瞄准预览；本上下文只提供音频库；示例游戏的战斗音效协调器（归「三国张角剧情场景流程」）订阅战斗系统的伤害、施法与挥砍通知；角色光晕半径同时是近战默认射程的计算基准 |
| 输入与平台适配 | 上游 / 下游 | 提示文案与全景层的跳过按键提示按当前输入方案格式化；输入方案切换时，已显示的提示按原始模板重新格式化 |
| UI 框架 | 上游 / 下游 | SceneHudUpdater 通过注入的取值函数取得面板、小地图与对话框并逐帧更新；徽章视图与全景层放在 `src/ui` 目录，但归属本上下文 |
| 任务、触发、教程与对话 | 上游 / 下游 | 触发器动作 `panorama.command` 调用场景的全景播放入口；屏幕提示为所有者 `tutorial` 保留最高优先级；渐进 UI 投影读取教程完成状态，高亮熄灭经钩子交给宿主写入故事状态 |
| 三国张角剧情场景流程 | 上游 / 下游 | 示例游戏的场景代码创建提示、HUD、世界表现、闪光、过渡、全景等对象，并在 [SanguoSceneLifecycleCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoSceneLifecycleCoordinator.js#L79-L113) 创建三个音频编排对象；事件音效映射写在示例工程的工程文件里 |

## 6. 数据契约

- 定义：
  - 表现档案：[presentation.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/presentation.json) 的顶层结构为 `schemaVersion`、`id`、`visualStyle`、`logicalResolution`（宽、高、缩放模式）、`world`（每世界单位像素数、网格大小、瓦片宽高）、`camera`（跟随速度、死区）、`actors`（方向数，以及 `player` 与 `unit` 两档各自的 `visual`、`footprint`、`colliderRadius`，可选 `collisionOffset` 与 `collisionEllipse`）、`ui`（移动端最小字号）、`palette`。示例工程的工程文件用 `presentation` 字段以引用方式指向它，见 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L13-L15)；场景数据只有内联对象才能覆盖它，见 [BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L170-L177)。
  - 音频：资源清单条目以 `runtime2D.mode` 为 `audio`、`runtime2D.path` 给出文件；`audio.kind` 为 `sfx` 时登记为音效，否则登记为音乐；`audio.volume` 与 `audio.loop` 可选。场景 JSON 顶层 `audio` 可声明 `bgm`（相对路径或清单资产 ID）与 `fadeIn`。工程文件顶层 `audio.events` 逐键覆盖事件音效映射，每项含 `id`、`volume`、`pitchJitter`，技能项另含 `rules`（`match` 正则、`id`、`volume`）与 `default`，见 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L3085)。
  - 特效声明：场景形状的 `fx: { preset, params }`；装饰物、切片对象或实体的 `sway: { preset, params }`，放置物写 `overrides.sway`；物品定义的 `glow: { color, radius, intensity, flicker, yOffset }`。参数只在偏离默认值时落盘，运行时由 `coerceParams` 补齐。
  - [AudioConfig.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/data/AudioConfig.json) 的顶层结构为 `schemaVersion`、`music`、`sfx`、`sceneMusic` 与 `notes`。目前三张表都是空的；`src` 目录下没有读取它的代码，只有场景编辑器的资产审计读取它并与磁盘音频文件比对，见 [SceneEditorAssets.js](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L1683-L1698)。
- 规范模型：[PRESENTATION_PROFILE_SCHEMA](file:///d:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js#L95-L124) 的 id 为 `presentationProfile`，要求 `schemaVersion` 为 1 到当前版本的整数、`id` 非空，`logicalResolution`、`world`、`camera`、`actors`、`ui`、`palette` 必填，`visualStyle` 可选；`palette` 的值必须是字符串。自带的 `validate` 方法再检查九个数值路径大于 0。各子模型均不允许未知字段，新增字段必须先进模型。
- 运行时状态：只有音频设置会持久化，写入本地存储键 `yijian18-audio-settings-v1`，内容是音乐与音效的开关及音量，不属于存档。其余表现状态都是瞬态。渐进 UI 的高亮熄灭事实经 `onDismissComponent` 钩子交给宿主写入故事状态的 `onboardingDismissed`，随存档保存。
- 创作文档：表现档案没有编辑器，直接修改 JSON 文件；`visualStyle` 与 `palette` 是自由结构的对象，模型只校验类型。

## 7. 扩展点

新增一种表现配置项：

1. 在 [PresentationProfileSchemas.js](file:///d:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js#L19-L93) 对应子模型的 `fields` 中声明字段。子模型不允许未知字段，不声明则校验失败。
2. 在 [PresentationProfile.js](file:///d:/yijian18-engine/src/core/PresentationProfile.js#L28-L75) 的默认档案中给出默认值，并在归一化函数中补上回退逻辑。
3. 在 `config/presentation.json` 中写入取值，消费方从场景的 `presentationProfile` 读取。
4. 校验入口是模型的 `validate` 方法；新增的数值字段如需保证大于 0，要把路径加进它的检查列表。

新增一类特效或提示：

1. 区域特效：调用 `ZoneFXPresets.register({ id, name, schema, render, defaultOverrides })`，内置预设直接写在该文件末尾的注册段。`render` 的签名是 `(ctx, shape, params, time, helpers)`；`helpers` 提供纹理、贴图、痕迹、软边与沿岸采样。schema 支持 `number`、`checkbox`、`select`、`multiselect`、`densityRow`、`image`，其余类型按字符串透传。编辑器表单由 schema 自动生成，不需要改编辑器代码；场景数据只写 `shape.fx`。
2. 物体摆动：调用 `SwayFXPresets.register`，结构与区域预设相同，另需给出 `mode`。
3. 屏幕提示：调用 `SceneHintPresenter.showScreen(text, { owner, title, persist, queueTtlMs, onHidden })`。所有者为 `tutorial` 时自动获得最高优先级。
4. 世界内引导：在目标位置调用 `EventTargetFlash.spawn`，或复用 `GroundMarkerRenderer.renderGlowEllipse` 与 `AimPreviewRenderer` 的虚线绘制。后两者与光晕的调用点在渲染上下文，新增绘制通道需要修改渲染管线。

新增一条音频：

1. 在资源清单中登记条目：`assetId`、`runtime2D.mode` 为 `audio`、`runtime2D.path`、`audio.kind`、`audio.volume`、`audio.loop`。AssetManager 读取清单时自动完成登记，不需要手写注册代码。
2. 战斗、技能、跳跃、落地类事件音效：在工程文件 `audio.events` 中修改对应键的映射；新增事件类型时，在 [SanguoCombatSfxCoordinator._install](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoCombatSfxCoordinator.js#L69-L98) 中增加订阅（该模块归「三国张角剧情场景流程」上下文）。
3. 背景音乐：在场景 JSON 顶层写 `audio.bgm`，两种写法都支持。场景专属的环境循环音与反馈音，参照 [S09AudioDirector](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09AudioDirector.js#L13-L23) 定义音频清单并交给场景导演。

## 8. 不变式与红线

- 特效热路径禁止逐像素计算，禁止使用 `ctx.filter`。区域特效只允许裁剪、贴图平移与混合，纹理只在首次使用时烘焙一次，见 [ZoneFXRenderer.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js#L16-L18)。
- 预设内不得使用形状渲染器的边缘羽化选项，擦除类合成会抹掉主画布已有内容；擦除类与保留类合成操作只允许作用于离屏画布，见 [ZoneFXPresets.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXPresets.js#L16-L17) 与 [TrailBuffer.js](file:///d:/yijian18-engine/src/rendering/fx/TrailBuffer.js#L194-L204)。
- 屏外的区域特效不绘制：形状包围盒外扩 64 像素后与视口求交，见 [isInView](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js#L238-L246)。纹理图案按画布上下文缓存，不跨上下文复用。
- 痕迹衰减按 0.12 秒步进，单次最多推进四步；软边缓存条目最多 8 个，羽化宽度限制在 2 到 32 像素，见 [SoftEdge.js](file:///d:/yijian18-engine/src/rendering/fx/SoftEdge.js#L28-L33)。
- 摆动的分段弯曲每帧最多 15 个名额，超额的物体退回整株剪切；相位由对象 ID 哈希得到，避免整片同时摆动，见 [SwayFX.js](file:///d:/yijian18-engine/src/rendering/fx/SwayFX.js#L24-L29)。
- 光晕贴图缓存最多 48 条，半径按 4 像素取整作为缓存键；归一化结果按发光块对象缓存，强度限制在 0.05 到 1 之间，见 [LightGlowRenderer.js](file:///d:/yijian18-engine/src/rendering/LightGlowRenderer.js#L24-L33)。地面标记的渐变按颜色烘焙成 256 像素精灵，每帧只做一次贴图。
- 事件目标闪光最多同时 64 个；点击光圈存活 0.8 秒；伤害数字存活 1.5 秒。
- 屏幕提示的排队过期与读档清空属于表现淘汰，不得触发隐藏回调，避免陈旧提示推进剧情状态，见 [clearForRestore](file:///d:/yijian18-engine/src/core/scene/SceneHintPresenter.js#L113-L128)。
- 静音或关闭音效开关时，`playSound` 直接返回；关闭音乐只淡出曲目并记住它，不等同于静音。
- 表现层不得拥有领域状态：WorldActionPresentation 只消费事件与稳定资源 ID；OnboardingUiProjection 不保存进度；FadeOverlayTransition 与 PanoramaOverlay 不持有场景或渲染循环。
- 角色光晕半径与近战射程只在一处定义，近战默认射程等于光晕半径加 10 像素，见 [CharacterGlow.js](file:///d:/yijian18-engine/src/core/CharacterGlow.js#L13-L28)。

## 9. 相关规格与规则文档

- [scene-visual-fx-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-visual-fx-design.md)：第 1 节是区域特效的三层分离与数据模型，第 3 节到第 5 节分别是水面、痕迹、摆动的实施落点与参数，第 6 节是性能护栏。三维后端的增强方案属于后续分期，尚未实施。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 2 节是物品发光块的字段与默认值，第 3 节是光晕与阴影点光源的渲染顺序，第 5 节是策划调参入口。光晕与点光源的收集代码归渲染上下文。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：第一工程原则、Canvas 2D 离屏缓存禁忌、美术资源约定。
- [air-aim-jump-design.md](file:///d:/yijian18-engine/.trae/rules-archive/air-aim-jump-design.md)：第 7 节表现层；起跳与落地通知由战斗音效协调器消费为跳跃与落地音效。

<!-- AUTO-INVENTORY:START -->
### 模块清单（26 个，8,194 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AudioManager.js](file:///d:/yijian18-engine/src/core/AudioManager.js) | 647 | AudioManager |  | 音频设置持久化键（音乐/音效开关与音量，跨会话保留） |
| [CharacterGlow.js](file:///d:/yijian18-engine/src/core/CharacterGlow.js) | 50 |  |  | 角色自身光晕半径 + 近战射程推导的唯一权威实现 |
| [PresentationProfile.js](file:///d:/yijian18-engine/src/core/PresentationProfile.js) | 78 |  |  |  |
| [FadeOverlayTransition.js](file:///d:/yijian18-engine/src/core/scene/FadeOverlayTransition.js) | 148 | FadeOverlayTransition | start, update, render, cancel | 由场景 update/render 驱动的淡黑覆盖层，不持有场景或渲染循环 |
| [OnboardingUiProjection.js](file:///d:/yijian18-engine/src/core/scene/OnboardingUiProjection.js) | 189 | OnboardingUiProjection | load, refresh, getProjection, dismissComponent, dispose | OnboardingUiProjection - 由已提交领域事实派生的渐进 UI 状态 |
| [SceneAimPresentation.js](file:///d:/yijian18-engine/src/core/scene/SceneAimPresentation.js) | 121 | SceneAimPresentation | set, clear, render | SceneAimPresentation - 统一技能、轻功和投掷的瞄准预览状态 |
| [SceneBgmDirector.js](file:///d:/yijian18-engine/src/core/scene/SceneBgmDirector.js) | 106 | SceneBgmDirector |  | SceneBgmDirector - 数据驱动的场景背景音乐编排器 |
| [SceneHintPresenter.js](file:///d:/yijian18-engine/src/core/scene/SceneHintPresenter.js) | 293 | SceneHintPresenter | showScreen, hideScreen, setCallbacks, showHint, hideHint, clearForRestore, dispose | 统一拥有场景屏幕提示与回调提示 |
| [SceneHudUpdater.js](file:///d:/yijian18-engine/src/core/scene/SceneHudUpdater.js) | 337 | SceneHudUpdater | updateCooldowns, updateDialogue, updatePanels, updateMinimap, update | 小地图圆点阵营关系（2026-12-03 用户裁定 |
| [SceneWorldPresentation.js](file:///d:/yijian18-engine/src/core/scene/SceneWorldPresentation.js) | 183 | SceneWorldPresentation | renderBackground, renderPickupItems, renderFlightShadow | 通用世界背景、掉落物和战斗空间表现 |
| [WorldActionPresentation.js](file:///d:/yijian18-engine/src/core/scene/WorldActionPresentation.js) | 193 | WorldActionPresentation | handleEvent, update, getSortY, render, dispose | 短时世界动作的纯表现层 |
| [PresentationProfileSchemas.js](file:///d:/yijian18-engine/src/data/schema/PresentationProfileSchemas.js) | 133 |  | validate | window |
| [AimPreviewRenderer.js](file:///d:/yijian18-engine/src/rendering/AimPreviewRenderer.js) | 154 | AimPreviewRenderer | render, renderRange, renderTarget | AimPreviewRenderer - 技能/动作瞄准预览虚线框（框架级，纯绘制） |
| [ClickFeedbackRenderer.js](file:///d:/yijian18-engine/src/rendering/ClickFeedbackRenderer.js) | 107 | ClickFeedbackRenderer | createRing, prune, renderWorldRings | ClickFeedbackRenderer - 点击反馈光圈（框架级） |
| [CombatEffects.js](file:///d:/yijian18-engine/src/rendering/CombatEffects.js) | 448 | CombatEffects | createDamageNumber, updateDamageNumbers, renderDamageNumbers, createFlashEffect, updateFlashEffects, applyFlashEffect, resetFlashEffect, createHealEffect … | CombatEffects - 战斗特效管理器 |
| [EventTargetFlash.js](file:///d:/yijian18-engine/src/rendering/EventTargetFlash.js) | 148 | EventTargetFlash | spawn, prune, reset, render | EventTargetFlash - 事件目标世界空间闪烁光（框架级） |
| [SoftEdge.js](file:///d:/yijian18-engine/src/rendering/fx/SoftEdge.js) | 190 | SoftEdgeManager | composite, dispose | SoftEdge - 区域特效软边管理器（M4.5 河流边缘软化 · 方案 B） |
| [SwayFX.js](file:///d:/yijian18-engine/src/rendering/fx/SwayFX.js) | 279 | SwayFXRenderer | register, get, list, getDefaults, coerceParams, coerceField, setWind, beginFrame … | SwayFX - 物体摆动特效（树/草随风轻摆，M3） |
| [TrailBuffer.js](file:///d:/yijian18-engine/src/rendering/fx/TrailBuffer.js) | 361 | TrailBuffer, TrailFXManager | matches, stamp, fade, composite, dispose | TrailBuffer - 区域痕迹缓存（水滩涟漪/湿痕、沙滩压痕的 Canvas2D 实现） |
| [ZoneFXPresets.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXPresets.js) | 1527 |  | createPattern, get, list, getDefaults, coerceParams, coerceField | ZoneFXPresets - 区域视觉特效预设注册表（Canvas2D 程序化"着色器"） |
| [ZoneFXRenderer.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js) | 311 | ZoneFXRenderer | setImageResolver, renderShapes, isInView, sceneHasFX, stampTrailShape, stampTrailAt, dispose | ZoneFXRenderer - 区域视觉特效渲染器（区域"着色器"统一入口） |
| [GroundMarkerRenderer.js](file:///d:/yijian18-engine/src/rendering/GroundMarkerRenderer.js) | 105 | GroundMarkerRenderer | renderGlowEllipse | GroundMarkerRenderer - 地面发光标记（框架级） |
| [LightGlowRenderer.js](file:///d:/yijian18-engine/src/rendering/LightGlowRenderer.js) | 239 | LightGlowRenderer | normalize, normalizeCached, normalizeColor, flickerFactor, draw, paintGradientGlow, getGlowSprite | LightGlowRenderer - 物品点光晕渲染器（框架级，纯绘制无状态） |
| [SkillEffects.js](file:///d:/yijian18-engine/src/rendering/SkillEffects.js) | 1279 | SkillEffects | update, updateProjectile, render, createSkillEffect, createSlashEffect, createHeavySlashEffect, createChargeEffect, createShieldEffect … | 技能特效系统 - 为不同技能创建粒子特效 |
| [PanoramaOverlay.js](file:///d:/yijian18-engine/src/ui/PanoramaOverlay.js) | 402 | PanoramaOverlay | visible, show, hide, update, handleInput, render, dispose | 全景 / 过场播放层（全屏覆盖，独立于场景实体） |
| [SceneStatusBadgesView.js](file:///d:/yijian18-engine/src/ui/SceneStatusBadgesView.js) | 166 | SceneStatusBadgesView | x, y, width, height, visible, handleMouseClick, render | SceneStatusBadgesView - 小地图侧资源读数与军团徽章（框架级只读 HUD 视图） |

### 代码依赖（按 import 计数）

- 上游：「渲染」(5)、「引擎内核与注册表」(3)、「编辑器基础设施」(2)、「世界、地形与移动」(1)、「物品、背包与掉落」(1)、「输入与平台适配」(1)
- 下游：「三国张角剧情场景流程」(15)、「场景运行时」(11)、「场景编辑器」(5)、「世界、地形与移动」(4)、「渲染」(3)、「战斗与技能」(2)、「资源与清单」(1)、「编辑器基础设施」(1)

### 内容数据
- 工程字段：presentation（object{1}）、audio（object{1}）
- 数据文件：config/presentation.json（schemaVersion: number, id: string, visualStyle: object{3}, logicalResolution: object{3}, world: object{4}, camera: object{2}, actors: object{3}, ui: object{1}, palette: object{8}）、data/AudioConfig.json（schemaVersion: number, music: object{0}, sfx: object{0}, sceneMusic: object{0}, notes: object{2}）
<!-- AUTO-INVENTORY:END -->
