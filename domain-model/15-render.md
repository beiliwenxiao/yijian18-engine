# 渲染（render）

> 层：引擎平台层｜渲染后端抽象（2D/3D）、相机、精灵与分层组件，以及实体、阴影、遮挡渐隐、粒子的基础绘制

## 1. 领域定义

把实体的外观状态（精灵组件、变换、分层）画到画布上，并回答三个问题：用哪个后端画、从哪个视角画、按什么顺序画。

**负责**

- 渲染后端的抽象与选择：[IRenderBackend.js](file:///d:/yijian18-engine/src/rendering/backends/IRenderBackend.js#L40-L54) 规定后端必须实现的方法，[pickBackend.js](file:///d:/yijian18-engine/src/rendering/backends/pickBackend.js#L55-L79) 按配置创建 Canvas 2D 或 three.js 后端。
- 相机：视野范围、跟随目标、世界坐标与屏幕坐标互算，以及 2D、3D 两种相机适配器。
- 实体的外观状态：[SpriteComponent.js](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L29-L100) 保存图集、帧动画、朝向、翻转、透明度和外观叠层；[LayerComponent.js](file:///d:/yijian18-engine/src/ecs/components/LayerComponent.js#L43-L54) 保存世界层、楼层和同层内的微调值。
- 基础绘制器：实体（含骨骼转发、外观叠层、头顶 UI、立绘）、贴地阴影、遮挡渐隐、粒子、形状、武器。
- 画布缩放：逻辑分辨率与物理像素的分离。

**不负责**

- 每帧的渲染编排，包括世界层、屏幕层、模态层的顺序和深度排序队列的组装。这部分归「场景运行时」的 SceneRenderPipeline，由它调用本上下文的绘制器。
- 骨骼的姿态采样与剪辑选择：归「动画与骨骼」。本上下文只把「播放动作」的请求转发给骨骼组件。
- 区域特效、光晕、点击反馈、技能特效：归「表现配置、特效与音频」。
- 地形、地面装饰和形状的数据：归「世界、地形与移动」。本上下文只提供画形状的 ShapeRenderer。

**两条渲染路径**

1. 引擎后端路径：GameEngine（归「引擎内核与注册表」）初始化时调用 `pickBackend` 创建后端，每帧依次调用 `beginFrame`、场景渲染、`endFrame`：[GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L313-L333)。Canvas2DBackend 内部自带一个 RenderSystem，RenderSystem 再把每个实体交给 SpriteRenderer；ThreeBackend 用 EntityView3D 把实体映射成 three.js 对象。
2. 示例游戏路径：`example/sanguo_zhangjiao/index.html` 不经过 GameEngine 和渲染后端。它自己创建 CanvasDisplayScaler，相机实例取自 IsometricRenderer，实际绘制由「场景运行时」的 SceneRenderPipeline 驱动 EntityRenderer2D、ShadowRenderer、OcclusionFadeController 和 ParticleSystem 完成：[SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js#L375-L548)。RenderSystem、SpriteRenderer 和两个后端在这条路径上不参与。

**上游与下游**

- 上游（本上下文 import 的模块）：ECS 内核的组件基类；动画与骨骼的 SkeletonRenderer、SkeletonComponent、PlayerSkeletonStateMapper；引擎内核的日志与宿主识别；表现层的摆动特效渲染器；物品上下文的 ItemSpriteRenderer。资源管理器通过构造函数注入，没有直接 import。
- 下游（import 本上下文的模块，按文末清单统计）：场景运行时、示例游戏的剧情场景流程、表现层、ECS 内核、世界与地形、引擎内核、场景编辑器、输入与平台适配，以及效果与状态、任务与剧情、物品、角色各一个模块。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 渲染后端（Render Backend） | 把绘制落到某种图形接口上的实现。本引擎有两种：Canvas 2D 与 three.js（WebGL） | [IRenderBackend.js](file:///d:/yijian18-engine/src/rendering/backends/IRenderBackend.js#L55-L65) | 运行时对象 |
| 渲染管线（Render Pipeline） | 每帧按固定顺序调用各绘制层的编排者，不属于本上下文。引擎后端路径由 GameEngine 驱动，示例游戏路径是 SceneRenderPipeline | [GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L313-L333)、[SceneRenderPipeline.js](file:///d:/yijian18-engine/src/core/scene/SceneRenderPipeline.js#L285-L373) | 运行时对象 |
| 渲染系统（RenderSystem） | Canvas 2D 后端内部的通用实体绘制器：剔除、按世界层分桶、排序，再逐个交给 SpriteRenderer。它不是示例游戏使用的渲染管线 | [RenderSystem.js](file:///d:/yijian18-engine/src/rendering/RenderSystem.js#L416-L456) | 运行时对象 |
| 绘制器（Renderer） | 只画某一类对象、不做编排的类，例如 EntityRenderer2D、ShadowRenderer、SpriteRenderer | `src/rendering/` 下的各个渲染器类 | 运行时对象 |
| 相机（Camera） | 一个表示视野的矩形：`position` 是视野中心，`width`、`height` 是逻辑尺寸。负责坐标互算与可见性判断 | [Camera.js](file:///d:/yijian18-engine/src/rendering/Camera.js#L29-L53) | 运行时对象 |
| 相机适配器（Camera Adapter） | 统一 2D、3D 相机对外接口的包装，业务层只调用 ICameraAdapter | [ICameraAdapter.js](file:///d:/yijian18-engine/src/rendering/backends/ICameraAdapter.js#L33-L103) | 运行时对象 |
| 等距渲染器（IsometricRenderer） | 提供 2:1 菱形格子的坐标换算、等距网格绘制、按深度排序和剔除，并持有一个相机。示例游戏的主流程只使用它持有的相机 | [IsometricRenderer.js](file:///d:/yijian18-engine/src/rendering/IsometricRenderer.js#L29-L77) | 运行时对象 |
| 世界层（worldLayer） | 实体在世界中的绘制分组，取值为 ground、decal、entity、aerial、effect。实体没有挂分层组件时按 entity 处理 | [LayerComponent.js](file:///d:/yijian18-engine/src/ecs/components/LayerComponent.js#L28-L34) | 运行时对象 |
| 楼层（floorId） | 实体所在的地图楼层。RenderSystem 只画当前楼层；跨楼层透明度为 0 时，其它楼层的实体被剔除 | [RenderSystem.js](file:///d:/yijian18-engine/src/rendering/RenderSystem.js#L464-L497) | 运行时对象 |
| 层租约（Layer Lease） | 临时切换世界层的凭据。多个系统嵌套切层时各自持有令牌，只能释放自己的那一层 | [LayerComponent.js](file:///d:/yijian18-engine/src/ecs/components/LayerComponent.js#L62-L83) | 运行时对象 |
| 深度排序（Y-Sort） | 按脚底的地面深度从小到大绘制：y 越大的物体越晚画，因此能挡住它后面的物体 | [RenderSystem.js](file:///d:/yijian18-engine/src/rendering/RenderSystem.js#L440-L453) | 运行时对象 |
| 精灵（Sprite） | 实体的外观状态：用哪张图、画多大、朝向、翻转、透明度 | [SpriteComponent.js](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L29-L100) | 运行时对象 |
| 帧动画（Animation） | 按名称登记在精灵组件里的一段帧序列：帧下标数组、帧率、是否循环 | [addAnimation](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L134-L141) | 运行时对象 |
| 方向图集 | 一种精灵图格式：图集按列分帧、按行分方向，行号由朝向决定，列号由行走帧决定 | [getAnimatedFrame](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L250-L254) | 运行时对象 |
| 外观叠层（Appearance Layer） | 叠在精灵上面的一组图片，例如装备和职业轮廓。每层只记录资源 ID、尺寸、偏移和透明度 | [setAppearanceLayers](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L106-L120) | 运行时对象 |
| 骨骼转发 | 骨骼实体不播放帧动画。调用 `playAnimation` 时，精灵组件改为调用骨骼组件的 `playClip` | [playAnimation](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L148-L169) | 运行时对象 |
| 代码立绘（Render Style） | 没有贴图时用 Canvas 绘图代码画出的造型，按样式键登记 | [NpcRenderStyles.js](file:///d:/yijian18-engine/src/rendering/NpcRenderStyles.js#L776-L787) | 内容定义的 `renderStyle` 字段，归「角色、NPC 与实体生命周期」 |
| 遮挡渐隐（Occlusion Fade） | 大物件挡住玩家时，物件逐渐变透明，不再遮挡后恢复 | [OcclusionFade.js](file:///d:/yijian18-engine/src/rendering/OcclusionFade.js#L52-L72) | 运行时对象 |
| 点光源（Point Light） | 只影响阴影的方向、长度和浓淡的光源，不产生画面光照 | [resolveLighting](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L176-L201) | 场景的 `lighting` 配置，归「世界、地形与移动」 |
| 粒子（Particle） | 带位置、速度、寿命和形状的小图元，由对象池管理 | [Particle.js](file:///d:/yijian18-engine/src/rendering/Particle.js#L29-L49) | 运行时对象 |
| 逻辑分辨率 | 游戏代码使用的坐标尺寸。它与画布物理像素的比例由缩放器决定 | [CanvasDisplayScaler.js](file:///d:/yijian18-engine/src/core/CanvasDisplayScaler.js#L35-L69) | 运行时对象 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 渲染后端 | IRenderBackend 的子类实例 | `mode` 只能是 `2d` 或 `3d`；`init`、`resize`、`renderEntities`、`getHUDContext` 必须由子类实现，基类实现被调用时直接抛错；HUD 的 2D 上下文在 2D 后端是主画布，在 3D 后端是覆盖在主画布上的另一张画布 | [IRenderBackend.js](file:///d:/yijian18-engine/src/rendering/backends/IRenderBackend.js#L73-L76)、[ThreeBackend.js](file:///d:/yijian18-engine/src/rendering/backends/ThreeBackend.js#L161-L185) |
| 后端配置 | `parseBackendConfig` 的返回值 | 合并优先级固定：默认值、宿主默认值、调用方配置、URL 参数依次覆盖；非法字段被丢弃；解析时固定本次使用的宿主 | [BackendConfig.js](file:///d:/yijian18-engine/src/rendering/backends/BackendConfig.js#L183-L198) |
| 相机 | Camera | `position` 始终是视野中心；`worldToScreen` 与 `screenToWorld` 互为逆运算；只有 `setBounds` 会把相机限制在边界内，`setPosition` 与 `move` 不限制 | [Camera.js](file:///d:/yijian18-engine/src/rendering/Camera.js#L69-L98)、[Camera.js](file:///d:/yijian18-engine/src/rendering/Camera.js#L169-L187) |
| 精灵状态 | SpriteComponent | 同一动画正在播放且没有要求强制时，重复调用 `playAnimation` 不重置帧；骨骼实体不推进帧动画 | [SpriteComponent.js](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L148-L179) |
| 分层状态 | LayerComponent | `worldLayer` 只能是五个合法值之一，非法值回落为 entity；释放租约后，`worldLayer` 等于剩余最后一个租约的层，没有租约时回到初始层 | [LayerComponent.js](file:///d:/yijian18-engine/src/ecs/components/LayerComponent.js#L43-L54)、[LayerComponent.js](file:///d:/yijian18-engine/src/ecs/components/LayerComponent.js#L62-L83) |
| 实体绘制器 | EntityRenderer2D | 绘制位置是实体的脚底；图片或骨骼资产未就绪时不画占位色块；同一实体的头顶名字与血条在内容不变时只绘制一次 | [EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L634-L722)、[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L925-L999) |
| 阴影 | ShadowRenderer | 每个实体每帧最多两次 `drawImage`（点光长影与贴地影）；软椭圆贴图只烘焙一次；灵魂状态的实体不投影 | [ShadowRenderer.js](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L329-L346)、[ShadowRenderer.js](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L453-L583) |
| 遮挡渐隐 | OcclusionFadeController | 跟踪表的键必须是稳定对象（实体或队列项）；透明度回到不透明且未被遮挡的条目自动移出跟踪表 | [OcclusionFade.js](file:///d:/yijian18-engine/src/rendering/OcclusionFade.js#L52-L72) |
| 粒子 | ParticleSystem | 活跃粒子数不超过 `maxParticles`；失活的粒子归还对象池；标记为 `worldDepth` 的粒子只由深度排序队列绘制 | [ParticleSystem.js](file:///d:/yijian18-engine/src/rendering/ParticleSystem.js#L53-L80)、[ParticleSystem.js](file:///d:/yijian18-engine/src/rendering/ParticleSystem.js#L224-L229) |
| 武器 | WeaponRenderer | 同一时刻最多一把武器处于投掷状态；两次投掷之间有冷却；回收或拾取武器时会解除目标的 `pinnedByWeapon` 标记 | [WeaponRenderer.js](file:///d:/yijian18-engine/src/rendering/WeaponRenderer.js#L177-L200)、[WeaponRenderer.js](file:///d:/yijian18-engine/src/rendering/WeaponRenderer.js#L802-L867) |
| 3D 实体视图 | ThreeBackend 的 `entityViews` | 每个仍在实体列表中的活动实体对应一个视图；实体从列表中消失后，视图被移除 | [ThreeBackend.js](file:///d:/yijian18-engine/src/rendering/backends/ThreeBackend.js#L241-L285) |

## 4. 领域事件与命令

- 发布的领域事件：无。本上下文的模块没有事件发送代码。`ParticleSystem.emit` 是发射粒子，不是领域事件。
- 消费的领域事件：无。绘制器的状态全部由宿主每帧调用方法或直接写字段来驱动。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 选择与配置后端 | `parseBackendConfig`、`parseUrlParams`、`pickBackend` | 合并配置并创建后端实例；URL 参数可以覆盖 mode、debug、hud、camera、pitch、yaw |
| 后端生命周期 | `init`、`resize`、`dispose`、`beginFrame`、`endFrame`、`renderEntities`、`renderParticles`、`renderEffects`、`getHUDContext`、`setMapData`、`setCurrentFloor` | GameEngine 每帧调用的接口，由具体后端实现 |
| 相机 | `setTarget`、`update`、`beginSmoothFollow`、`setBounds`、`setPosition`、`move`、`worldToScreen`、`screenToWorld`、`isPointVisible`、`isRectVisible`、`getViewBounds` | 3D 相机适配器另外提供 `setAngle`、`setDistance`、`pan` |
| 精灵外观（SpriteComponent） | `playAnimation(name, force)`、`setWalking`、`setDirectionFromVelocity`、`setAppearanceLayers`、`clearAppearanceLayers`、`setFlipX`、`setFlipY`、`setAlpha`、`setTint`、`show`、`hide` | 其它系统改变实体外观的统一入口 |
| 世界层（LayerComponent） | `acquireLayer`、`releaseLayer`、`pushLayer`、`popLayer`、`setFloor` | `pushLayer` 与 `popLayer` 是前两个方法的兼容别名 |
| 实体绘制（EntityRenderer2D） | `render`、`renderEntity`、`renderPortrait`、`drawConstructionWorker`、`clearCaches` | `renderEntity` 是 `render` 的别名；`renderPortrait` 供属性面板在立绘框内画角色 |
| 阴影（ShadowRenderer） | `renderEntityShadows`、`computeShadowParams`、`resolveLighting` | 光照配置由调用方传入 |
| 遮挡渐隐（OcclusionFadeController） | `update`、`alphaFor` | `update` 必须在深度排序之后调用 |
| 粒子（ParticleSystem） | `emit`、`emitBurst`、`createEmitter`、`updateEmitter`、`update`、`render`、`collectDepthSorted`、`clear` | 发射、更新与绘制分开，由宿主分别调用 |
| 形状（ShapeRenderer） | `render`、`getBBox`、`buildPath` | 三个静态方法，编辑器与游戏共用 |
| 代码立绘 | `getNpcRenderStyle`、`registerNpcRenderStyle` | 按样式键查找或登记绘制函数 |
| 武器 | `WeaponRenderer` 的 `throwWeapon`、`retrieveWeapon`、`update`、`updateMouseAngle`、`renderThrownWeapon`；`EnemyWeaponRenderer` 的 `startAttack`、`update`、`render` | 投掷与攻击动画 |
| 画布缩放（CanvasDisplayScaler） | `resize`、`beginFrame` | 窗口变化时调用 `resize`，每帧绘制前调用 `beginFrame` |
| 通用渲染系统（RenderSystem） | `render`、`setLayerOrder`、`setCurrentFloor`、`setElevationScale`、`setDebugMode`、`addBackgroundItem`、`addUIItem` | 只在 Canvas 2D 后端与通用的 GameScene 中使用 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| ecs | 共享内核 | SpriteComponent 与 LayerComponent 继承 ECS 的组件基类，以 `sprite`、`layer` 类型登记在实体上；实体工厂为可视实体创建这两个组件。代码上双方互相 import |
| animation | 上游 / 下游 | EntityRenderer2D 依赖骨骼渲染器、骨骼组件和状态映射器来画骨骼实体与立绘：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L13-L16) |
| animation | 防腐层 | `SpriteComponent.playAnimation` 把系统侧「播放动作」的请求转发给骨骼组件的 `playClip`，调用方不需要判断实体是骨骼还是序列帧 |
| scene.runtime | 宿主 | SceneRenderPipeline 创建并驱动 ShadowRenderer 与 OcclusionFadeController，并通过场景的 `renderEntity` 调用 EntityRenderer2D；系统装配器创建两个武器渲染器；帧管线每帧更新它们 |
| engine.kernel | 宿主 | GameEngine 调用 `pickBackend` 创建后端，并在每帧调用后端接口 |
| engine.kernel | 上游 / 下游 | 本上下文使用引擎内核的日志，以及运行宿主识别（PlatformProfile） |
| world.scene | 上游 / 下游 | 示例游戏的地形用 ShapeRenderer 画形状、用 ShadowRenderer 画树影；飞行系统与攀爬系统在动作期间用层租约把玩家切到 aerial 层：[ClimbSystem.js](file:///d:/yijian18-engine/src/systems/ClimbSystem.js#L464-L479) |
| presentation | 上游 / 下游 | 双向依赖。EntityRenderer2D 依赖表现层的摆动特效渲染器；技能特效等模块读取相机视野并向粒子系统发射粒子 |
| items | 上游 / 下游 | EntityRenderer2D 在掉落物没有图片时，调用物品上下文 ItemSpriteRenderer 的手绘画法 |
| asset | 上游 / 下游 | 各绘制器通过注入的资源管理器取图片与骨骼资产，例如 `getAsset`、`getImage`、`resolveManifestAsset`、`getSkeletonAsset`；没有直接 import |
| input.platform | 上游 / 下游 | 输入系统用相机的 `screenToWorld` 换算指针的世界坐标；3D 模式下改用后端的拾取器 |
| ui.framework | 上游 / 下游 | 玩家信息面板通过场景注入的立绘回调使用 `EntityRenderer2D.renderPortrait`，没有直接 import |
| editor.scene | 上游 / 下游 | 场景编辑器的画布与交互模块使用 ShapeRenderer，使编辑器与游戏画出的形状一致 |

## 6. 数据契约

- 定义：本上下文没有规范模型，也不拥有工程文件的顶层键。绘制时读取的已定义字段都来自其它上下文。
  - 内容定义中的 `renderStyle`（代码立绘的样式键）、`shadow` 块、`glow` 块、精灵尺寸和 `imageId`，归「角色、NPC 与实体生命周期」和「物品、背包与掉落」等上下文。实体生成时，`shadow` 块被复制为实体的 `shadowProfile`：[PlacementSpawner.js](file:///d:/yijian18-engine/src/core/scene/PlacementSpawner.js#L504)。
  - 场景的 `lighting` 配置包含 `directionX`、`directionY`、`elevation`、`strength` 和 `pointLights`（每项有 `x`、`y`、`radius`、`strength`），由 [resolveLighting](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L176-L201) 解析，缺省值见 [ShadowRenderer.js](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L136-L142)。这份数据归「世界、地形与移动」。
- 运行时状态：都只存在于内存中。本上下文没有序列化方法，这些状态不写入存档。
  - 后端配置：`mode`（`2d`、`3d`、`auto`）、`debug`、`hud`（`main`、`overlay`、`auto`）、`three`（`camera`、`pitchDeg`、`yawDeg`、`shadows`）、`layers`（`order`、`crossFloorAlpha`），默认值见 [BackendConfig.js](file:///d:/yijian18-engine/src/rendering/backends/BackendConfig.js#L23-L37)。
  - 精灵组件：`spriteSheet`、`currentAnimation`、`frame`、`frameTime`、`animations`、`width`、`height`、`offsetX`、`offsetY`、`flipX`、`flipY`、`alpha`、`tint`、`direction`、`isWalking`、`walkFrame`、`appearanceLayers`、`visible`，以及骨骼转发用的 `isSkeleton`、`skeletonDelegate`。
  - 分层组件：`worldLayer`、`floorId`、`renderOrder`，以及租约表 `_layerLeases` 和初始层 `_originalWorldLayer`。
  - 相机：`position`、`width`、`height`、`bounds`、`target`、`externalControl`、`smoothFollow`。
  - 武器：`weaponCooldown`、`attackAnimation`、`mouseMovement`、`thrownWeapon`、`stunned`；敌人武器渲染器用 `attackAnimations` 按实体 id 保存攻击动画状态。
  - 粒子系统：`particles` 与 `particlePool` 两个数组。每个粒子带有 `renderLayer`（`effects` 或 `worldDepth`）和 `sortY`。
- 创作文档：没有。本上下文没有对应的编辑器。与显示有关的字段（`renderStyle`、`shadow`、`glow`、精灵尺寸）在内容库或场景编辑器中编辑，见各自的上下文文档。

## 7. 扩展点

新增一种代码立绘样式：

1. 在 [NpcRenderStyles.js](file:///d:/yijian18-engine/src/rendering/NpcRenderStyles.js#L776-L787) 中写一个 `draw(ctx, x, y, scale)` 函数，`(x, y)` 是实体的脚底。把函数登记到 `NPC_RENDER_STYLES`，或者在运行时调用 `registerNpcRenderStyle(key, drawFn)`。
2. 在内容定义中写 `renderStyle: 样式键`。实体没有贴图时，实体绘制器会按样式键查找绘制函数：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L700-L706)。
3. 没有校验环节。样式键写错不会报错，实体会退回色块或掉落物的画法。

新增一种精灵图格式：

1. 在 SpriteComponent 中增加开关字段，在 `update` 中推进帧，并给出取当前帧的方法。
2. 在 [EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L634-L697) 的判断链中增加绘制分支。现有顺序是：骨骼、静态单图、方向图集、九宫格方向图、序列帧、兜底。新分支要放在合适的优先级上。
3. 需要在 3D 后端显示时，还要修改 EntityView3D 中取贴图和更新 UV 的逻辑。

新增一个世界层：

1. 在 [LayerComponent.js](file:///d:/yijian18-engine/src/ecs/components/LayerComponent.js#L28-L34) 的 `WORLD_LAYERS` 中加值。
2. 修改 [RenderSystem.js](file:///d:/yijian18-engine/src/rendering/RenderSystem.js#L421-L453)：分桶对象与「哪些层参与深度排序」的判断都写死了五个层名。层顺序可以用 `setLayerOrder` 或后端配置的 `layers.order` 调整。
3. 在 [EntityView3D.js](file:///d:/yijian18-engine/src/rendering/backends/EntityView3D.js#L319-L323) 的层名到渲染顺序的对应表中加值。
4. 世界层只在引擎后端路径上生效。示例游戏路径的渲染管线不读取分层组件。

新增一种粒子形态：

1. 在 [Particle.js](file:///d:/yijian18-engine/src/rendering/Particle.js#L107-L183) 的 `render` 中增加 `shape` 分支，并在构造函数和 `reset` 中处理默认值。现有的形态有 circle、streak、ripple、star。
2. 需要和实体做前后遮挡的粒子，在发射配置中写 `renderLayer: 'worldDepth'` 和 `sortY`。这类粒子会加入场景的深度排序队列：[ParticleSystem.js](file:///d:/yijian18-engine/src/rendering/ParticleSystem.js#L238-L265)。其余粒子由 `ParticleSystem.render` 在特效层一次画完。

新增一种武器外观：

1. 在 [WeaponRenderer.js](file:///d:/yijian18-engine/src/rendering/WeaponRenderer.js#L24-L43) 或 [EnemyWeaponRenderer.js](file:///d:/yijian18-engine/src/rendering/EnemyWeaponRenderer.js#L23-L63) 的 `weaponConfigs` 中增加配置。前者的键是物品 id，后者按敌人模板 id 或名称关键字匹配。
2. 敌人武器目前按 `templateId` 或实体名称中的关键字选择配置：[EnemyWeaponRenderer.js](file:///d:/yijian18-engine/src/rendering/EnemyWeaponRenderer.js#L74-L91)。新增一类敌人时，需要在名称关键字中登记，否则使用 default 配置。

新增一个渲染后端：

1. 新建类并继承 IRenderBackend，实现必选方法：[IRenderBackend.js](file:///d:/yijian18-engine/src/rendering/backends/IRenderBackend.js#L40-L54)。相机、拾取、粒子分别实现 ICameraAdapter、IPicker、IParticleRenderer 接口。
2. 在 [pickBackend.js](file:///d:/yijian18-engine/src/rendering/backends/pickBackend.js#L55-L79) 中增加选择分支。
3. 后端没有注册表。ThreeBackend 用动态 import 加载，主包因此不包含 three.js。

调整单个实体的阴影：

在内容定义或放置物覆盖中写 `shadow` 块，生成时它成为实体的 `shadowProfile`。可用的字段有 `ground`、`radius`、`scale`、`liftPx`、`shiftPx`、`long`、`longShiftPx`、`longLiftPx`：[ShadowRenderer.js](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L498-L570)。

调整头顶名字与血条的显示规则：

实体绘制器通过构造选项取得判断回调 `isPlayerInCombat`、`isEntitySelected`、`isGeneralUnit`、`isHostileUnit`，由宿主场景提供数据源：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L42-L58)。

## 8. 不变式与红线

- 业务层只依赖渲染后端与相机适配器的接口，不直接引用具体实现：[IRenderBackend.js](file:///d:/yijian18-engine/src/rendering/backends/IRenderBackend.js#L13-L22)。
- 后端选择规则：`mode` 为 `2d` 时直接使用 Canvas 2D；运行宿主是微信小游戏时不加载 three.js；`mode` 为 `3d` 而 three.js 加载失败时回退 Canvas 2D；`auto` 只在检测到 WebGL 时尝试 three.js：[pickBackend.js](file:///d:/yijian18-engine/src/rendering/backends/pickBackend.js#L55-L79)。
- 显式指定 `3d` 时不做 WebGL 预检。ThreeBackend 初始化时如果 WebGL 不可用，或者只有软件渲染，会直接抛错：[ThreeBackend.js](file:///d:/yijian18-engine/src/rendering/backends/ThreeBackend.js#L68-L79)。
- Canvas 2D 是所有平台的主路径，three.js 只在 PC 端作为发布特性。宿主默认值只改变初始选择，调用方配置与 URL 参数仍可覆盖：[BackendConfig.js](file:///d:/yijian18-engine/src/rendering/backends/BackendConfig.js#L43-L60)。
- 解析后的配置固定了本次使用的宿主，后端选择不得再读取全局的宿主状态：[BackendConfig.js](file:///d:/yijian18-engine/src/rendering/backends/BackendConfig.js#L195-L197)。
- 帧动画的去重条件是「动画名不同，或者要求强制」。外部系统每帧写 `currentAnimation` 时，打断一个正在循环的剪辑必须传 `force = true`，否则请求被忽略：[SpriteComponent.js](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L159-L168)。
- 骨骼实体恢复行走时必须清掉 `isStopping`，否则它会一直停在停止状态，状态映射器持续播放待机剪辑：[SpriteComponent.js](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L260-L279)。
- 图片或骨骼资产未就绪时不画彩色占位块，避免角色出现前闪现方框：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L711-L715)。
- 实体以脚底为绘制锚点，y 坐标就是地面线；静态实体旋转时以底边中点为轴：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L323-L330)。
- 阴影全部画在深度排序队列之前，这样影子贴在地面上，并被树冠和角色正确遮挡。软椭圆贴图与卵形贴图只在第一次绘制时烘焙一次，之后每个实体每帧只做 `drawImage`：[ShadowRenderer.js](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L13-L29)。
- 自定义阴影半径覆盖的是贴地基准尺寸，跳跃时的缩小系数和坐、躺姿态的系数必须乘回去，否则跳跃和姿态变化时影子大小不变：[ShadowRenderer.js](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js#L507-L516)。
- 遮挡重判每 100 毫秒一次，透明度每秒变化 0.5。跟踪表的键必须是稳定对象，控制器自己不做清理：[OcclusionFade.js](file:///d:/yijian18-engine/src/rendering/OcclusionFade.js#L14-L29)。
- 粒子系统更新时用双指针压缩数组，不逐个删除元素：[ParticleSystem.js](file:///d:/yijian18-engine/src/rendering/ParticleSystem.js#L197-L217)。
- 普通单位的头顶名字与血条先画进一张小位图，之后每帧只做一次 `drawImage`。位图的失效键是「名字、血量、最大血量、颜色、是否显示名字、是否敌对」，键不变时不重绘：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L915-L936)。
- NPC 头顶名称带所属势力后缀（`FACTION_LABELS`：yellow_turban=黄巾军、han_government=官军、player_faction=自建势力；未映射的 factionId 不显示），后缀拼进缓存键，归属翻转自动重绘。血条色敌对恒红（`isHostileUnit` = `isHostileFaction(playerEntity, entity)`，操控实体即玩家方参照——操控将领由 switchGeneral 归一 ally），其余按血量绿→黄→红：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L19-L22)、[_resolveHealthBarColor](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js#L1012-L1022)。
- 相机的 `followSpeed` 与 `deadzone` 字段目前不参与 `update`。跟随只有两种：即时跟随，以及由 `beginSmoothFollow` 开启的平滑追赶：[Camera.js](file:///d:/yijian18-engine/src/rendering/Camera.js#L134-L161)。
- 项目规则禁止「视口大小的离屏画布加每帧整屏拷贝」。离屏缓存只用于内容和尺寸固定的场景层，并且要贴合内容的包围盒。
- 项目规则把逐帧新建渐变、逐帧设置 `shadowBlur`、在主画布上使用 multiply 混合列为性能问题。本上下文有三处现存写法与此不一致：SpriteRenderer 在 `tint` 有值时把混合模式设为 multiply，画名字时设置了 `shadowBlur`（[SpriteRenderer.js](file:///d:/yijian18-engine/src/rendering/SpriteRenderer.js#L83-L86)、[SpriteRenderer.js](file:///d:/yijian18-engine/src/rendering/SpriteRenderer.js#L169-L173)）；火焰粒子每个粒子每帧新建一个径向渐变（[Particle.js](file:///d:/yijian18-engine/src/rendering/Particle.js#L156-L168)）。这些是现状，新代码不要照搬。
- ShapeRenderer 的边缘淡化使用 destination-out。按 scene-visual-fx-design.md 的记录，这会擦掉主画布上已有的内容：[ShapeRenderer.js](file:///d:/yijian18-engine/src/rendering/ShapeRenderer.js#L237-L256)。

## 9. 相关规格与规则文档

- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「Canvas 2D 离屏缓存禁忌」一节约束离屏缓存的用法；「立绘骨架资产」一节规定 `EntityRenderer2D.renderPortrait` 的行为，包括立绘与实体共用骨架资产、骨骼实体不用精灵图兜底；「美术资源」一节要求渲染路径按「稳定图片 ID 优先、代码样式其次、通用兜底」的顺序取图。
- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md)：第 1 节说明系统侧的触发入口是 `sprite.playAnimation(动作)`，骨骼实体由精灵组件转发；第 3.2 节的「循环 hold 打断必须 force」解释了 `playAnimation` 的去重条件。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 1 节与第 3 节说明 `ShadowRenderer.resolveLighting` 如何接收点光源，以及阴影绘制与光晕绘制的分工。光晕本身归「表现配置、特效与音频」。
- [scene-visual-fx-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-visual-fx-design.md)：第 5 节说明实体绘制器通过 `getWind` 取得风的状态，并为声明了 `entity.sway` 的实体包裹精灵与外观层；第 3 节提到区域特效的描边不能使用 ShapeRenderer 的边缘淡化，原因见第 8 节。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 17 节中「头顶元素门控」「头顶 UI 收敛」两行记录了实体绘制器头顶名字与血条的显示规则。

<!-- AUTO-INVENTORY:START -->
### 模块清单（33 个，9,850 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [CanvasDisplayScaler.js](file:///d:/yijian18-engine/src/core/CanvasDisplayScaler.js) | 83 | CanvasDisplayScaler | resize, beginFrame | 分离逻辑坐标与物理 backing |
| [LayerComponent.js](file:///d:/yijian18-engine/src/ecs/components/LayerComponent.js) | 113 | LayerComponent<Component> | acquireLayer, releaseLayer, pushLayer, popLayer, setFloor | 世界渲染分层组件 |
| [SpriteComponent.js](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js) | 385 | SpriteComponent<Component> | setAppearanceLayers, clearAppearanceLayers, addAnimation, playAnimation, update, getCurrentFrame, getAnimatedFrame, setWalking … | 精灵组件 - 管理实体的精灵图和动画状态 |
| [BackendConfig.js](file:///d:/yijian18-engine/src/rendering/backends/BackendConfig.js) | 238 |  |  | 渲染后端配置与 URL 参数解析 |
| [Camera2DAdapter.js](file:///d:/yijian18-engine/src/rendering/backends/Camera2DAdapter.js) | 117 | Camera2DAdapter<ICameraAdapter> | setSize, width, height, setTarget, update, setBounds, worldToScreen, screenToWorld … | 2D 后端的相机适配器 |
| [Camera3DAdapter.js](file:///d:/yijian18-engine/src/rendering/backends/Camera3DAdapter.js) | 221 | Camera3DAdapter<ICameraAdapter> | setSize, setTarget, update, setBounds, worldToScreen, screenToWorld, isVisible, setAngle … | three.js 的相机适配器 |
| [Canvas2DBackend.js](file:///d:/yijian18-engine/src/rendering/backends/Canvas2DBackend.js) | 178 | Canvas2DBackend<IRenderBackend> | init, resize, dispose, beginFrame, endFrame, renderEntities, renderParticles, renderEffects … | Canvas 2D 渲染后端 |
| [EntityView3D.js](file:///d:/yijian18-engine/src/rendering/backends/EntityView3D.js) | 360 |  |  | 把 ECS 实体映射为 three.js Object3D |
| [ICameraAdapter.js](file:///d:/yijian18-engine/src/rendering/backends/ICameraAdapter.js) | 106 | ICameraAdapter | setTarget, update, setBounds, worldToScreen, screenToWorld, isVisible, setAngle | 相机适配器接口 |
| [IParticleRenderer.js](file:///d:/yijian18-engine/src/rendering/backends/IParticleRenderer.js) | 41 | IParticleRenderer | render, upload, dispose | 粒子渲染器接口 |
| [IPicker.js](file:///d:/yijian18-engine/src/rendering/backends/IPicker.js) | 47 | IPicker | pickGround, pickEntity | 鼠标/触摸拾取接口 |
| [IRenderBackend.js](file:///d:/yijian18-engine/src/rendering/backends/IRenderBackend.js) | 169 | IRenderBackend | init, resize, dispose, beginFrame, endFrame, renderEntities, renderParticles, renderEffects … | 渲染后端抽象基类（接口约定 + 默认实现占位） |
| [ParticleRenderer2D.js](file:///d:/yijian18-engine/src/rendering/backends/ParticleRenderer2D.js) | 52 | ParticleRenderer2D<IParticleRenderer> | setContext, render | Canvas 2D 后端的粒子渲染器 |
| [ParticleRenderer3D.js](file:///d:/yijian18-engine/src/rendering/backends/ParticleRenderer3D.js) | 114 | ParticleRenderer3D<IParticleRenderer> | render, dispose | three.js 粒子渲染器（M5 骨架 |
| [pickBackend.js](file:///d:/yijian18-engine/src/rendering/backends/pickBackend.js) | 92 |  |  | 根据 BackendConfig 选择并构造具体渲染后端实例 |
| [Picker2D.js](file:///d:/yijian18-engine/src/rendering/backends/Picker2D.js) | 79 | Picker2D<IPicker> | pickGround, pickEntity | Canvas 2D 后端的拾取器 |
| [Picker3D.js](file:///d:/yijian18-engine/src/rendering/backends/Picker3D.js) | 65 | Picker3D<IPicker> | pickGround, pickEntity | three.js Raycaster 实现的拾取 |
| [ThreeBackend.js](file:///d:/yijian18-engine/src/rendering/backends/ThreeBackend.js) | 370 | ThreeBackend<IRenderBackend> | init, resize, dispose, beginFrame, endFrame, renderEntities, renderParticles, renderEffects … | three.js 渲染后端（M5 骨架） |
| [Transform3DAdapter.js](file:///d:/yijian18-engine/src/rendering/backends/Transform3DAdapter.js) | 59 |  |  | TransformComponent → three.js 坐标适配器 |
| [Camera.js](file:///d:/yijian18-engine/src/rendering/Camera.js) | 246 | Camera | beginSmoothFollow, setPosition, move, setBounds, clampToBounds, setTarget, update, worldToScreen … | 相机类 - 管理游戏视野和坐标转换 |
| [EnemyWeaponRenderer.js](file:///d:/yijian18-engine/src/rendering/EnemyWeaponRenderer.js) | 428 | EnemyWeaponRenderer | getWeaponConfig, startAttack, update, render, renderIdleWeapon, renderBiteAnimation, drawJaw, renderSlashAnimation … | 敌人武器渲染器 - 负责渲染敌人的攻击动画 |
| [EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js) | 1477 | EntityRenderer2D | renderPortrait, renderAvatar, render, renderEntity, drawConstructionWorker, clearCaches | NPC 头顶所属势力显示名（2026-12-10 用户裁定②；映射外 factionId 不显示） |
| [index.js](file:///d:/yijian18-engine/src/rendering/index.js) | 28 |  |  | Rendering module exports |
| [IsometricRenderer.js](file:///d:/yijian18-engine/src/rendering/IsometricRenderer.js) | 407 | IsometricRenderer | getCamera, update, applyCameraTransform, gridToScreen, screenToGrid, calculateDepth, sortByDepth, cullEntities … | 统一渲染系统 - 整合等距视角和原有渲染功能 |
| [NpcRenderStyles.js](file:///d:/yijian18-engine/src/rendering/NpcRenderStyles.js) | 800 |  |  | NPC 内置代码立绘渲染样式库 |
| [OcclusionFade.js](file:///d:/yijian18-engine/src/rendering/OcclusionFade.js) | 96 | OcclusionFadeController | alphaFor | OcclusionFadeController - 大物件遮挡玩家时的渐隐渲染控制器（ARPG 通用体验） |
| [Particle.js](file:///d:/yijian18-engine/src/rendering/Particle.js) | 210 | Particle | update, render, reset | Particle - 粒子类 |
| [ParticleSystem.js](file:///d:/yijian18-engine/src/rendering/ParticleSystem.js) | 293 | ParticleSystem | initializePool, getParticleFromPool, returnParticleToPool, emit, emitBurst, createEmitter, updateEmitter, update … | ParticleSystem - 粒子系统 |
| [RenderSystem.js](file:///d:/yijian18-engine/src/rendering/RenderSystem.js) | 637 | RenderSystem | setDebugMode, setElevationScale, setLayerOrder, setCurrentFloor, getCamera, update, render, clear … | 渲染系统 - 负责渲染所有可见实体 |
| [ShadowRenderer.js](file:///d:/yijian18-engine/src/rendering/ShadowRenderer.js) | 658 | ShadowRenderer | resolveLighting, computeShadowParams, drawConeShadow, drawShadow, resolveEntityShadowGround, renderEntityShadows | ShadowRenderer.js - 参数化贴地椭圆阴影渲染器（框架级） |
| [ShapeRenderer.js](file:///d:/yijian18-engine/src/rendering/ShapeRenderer.js) | 306 | ShapeRenderer | getBBox, buildPath, render | ShapeRenderer - 统一形状渲染器（编辑器 / 游戏共用） |
| [SpriteRenderer.js](file:///d:/yijian18-engine/src/rendering/SpriteRenderer.js) | 351 | SpriteRenderer | setElevationScale, setDebugMode, render, renderName, renderSprite, renderPlaceholder, renderDebug, batchRender | 精灵渲染器 - 负责渲染精灵图和动画 |
| [WeaponRenderer.js](file:///d:/yijian18-engine/src/rendering/WeaponRenderer.js) | 1024 | WeaponRenderer | update, autoRecoverWeapon, updateMouseAngle, normalizeAngle, getSwipeDamageMultiplier, isWeaponReady, canAutoAttack, recordAttack … | 武器渲染器 - 负责渲染玩家的主手和副手武器，并处理攻击动画 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(5)、「动画与骨骼」(5)、「ECS 内核」(3)、「表现配置、特效与音频」(3)、「建设与城镇治理」(2)、「物品、背包与掉落」(1)
- 下游：「三国张角剧情场景流程」(10)、「场景运行时」(9)、「表现配置、特效与音频」(5)、「世界、地形与移动」(4)、「ECS 内核」(4)、「引擎内核与注册表」(2)、「场景编辑器」(2)、「输入与平台适配」(1)、「效果与状态」(1)、「任务、触发、教程与对话」(1)、「物品、背包与掉落」(1)、「角色、NPC 与实体生命周期」(1)
<!-- AUTO-INVENTORY:END -->
