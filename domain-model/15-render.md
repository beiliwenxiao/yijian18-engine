# 渲染（render）

> 层：引擎平台层｜渲染后端（2D/3D）、相机、精灵与粒子等基础绘制能力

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
### 模块清单（33 个，9,405 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [CanvasDisplayScaler.js](file:///D:/yijian18-engine/src/core/CanvasDisplayScaler.js) | 83 | CanvasDisplayScaler | resize, beginFrame | 分离逻辑坐标与物理 backing |
| [LayerComponent.js](file:///D:/yijian18-engine/src/ecs/components/LayerComponent.js) | 113 | LayerComponent<Component> | acquireLayer, releaseLayer, pushLayer, popLayer, setFloor | 世界渲染分层组件 |
| [SpriteComponent.js](file:///D:/yijian18-engine/src/ecs/components/SpriteComponent.js) | 385 | SpriteComponent<Component> | setAppearanceLayers, clearAppearanceLayers, addAnimation, playAnimation, update, getCurrentFrame, getAnimatedFrame, setWalking … | 精灵组件 - 管理实体的精灵图和动画状态 |
| [BackendConfig.js](file:///D:/yijian18-engine/src/rendering/backends/BackendConfig.js) | 238 |  |  | 渲染后端配置与 URL 参数解析 |
| [Camera2DAdapter.js](file:///D:/yijian18-engine/src/rendering/backends/Camera2DAdapter.js) | 117 | Camera2DAdapter<ICameraAdapter> | setSize, width, height, setTarget, update, setBounds, worldToScreen, screenToWorld … | 2D 后端的相机适配器 |
| [Camera3DAdapter.js](file:///D:/yijian18-engine/src/rendering/backends/Camera3DAdapter.js) | 221 | Camera3DAdapter<ICameraAdapter> | setSize, setTarget, update, setBounds, worldToScreen, screenToWorld, isVisible, setAngle … | three.js 的相机适配器 |
| [Canvas2DBackend.js](file:///D:/yijian18-engine/src/rendering/backends/Canvas2DBackend.js) | 178 | Canvas2DBackend<IRenderBackend> | init, resize, dispose, beginFrame, endFrame, renderEntities, renderParticles, renderEffects … | Canvas 2D 渲染后端 |
| [EntityView3D.js](file:///D:/yijian18-engine/src/rendering/backends/EntityView3D.js) | 360 |  |  | 把 ECS 实体映射为 three.js Object3D |
| [ICameraAdapter.js](file:///D:/yijian18-engine/src/rendering/backends/ICameraAdapter.js) | 106 | ICameraAdapter | setTarget, update, setBounds, worldToScreen, screenToWorld, isVisible, setAngle | 相机适配器接口 |
| [IParticleRenderer.js](file:///D:/yijian18-engine/src/rendering/backends/IParticleRenderer.js) | 41 | IParticleRenderer | render, upload, dispose | 粒子渲染器接口 |
| [IPicker.js](file:///D:/yijian18-engine/src/rendering/backends/IPicker.js) | 47 | IPicker | pickGround, pickEntity | 鼠标/触摸拾取接口 |
| [IRenderBackend.js](file:///D:/yijian18-engine/src/rendering/backends/IRenderBackend.js) | 169 | IRenderBackend | init, resize, dispose, beginFrame, endFrame, renderEntities, renderParticles, renderEffects … | 渲染后端抽象基类（接口约定 + 默认实现占位） |
| [ParticleRenderer2D.js](file:///D:/yijian18-engine/src/rendering/backends/ParticleRenderer2D.js) | 52 | ParticleRenderer2D<IParticleRenderer> | setContext, render | Canvas 2D 后端的粒子渲染器 |
| [ParticleRenderer3D.js](file:///D:/yijian18-engine/src/rendering/backends/ParticleRenderer3D.js) | 114 | ParticleRenderer3D<IParticleRenderer> | render, dispose | three.js 粒子渲染器（M5 骨架 |
| [pickBackend.js](file:///D:/yijian18-engine/src/rendering/backends/pickBackend.js) | 92 |  |  | 根据 BackendConfig 选择并构造具体渲染后端实例 |
| [Picker2D.js](file:///D:/yijian18-engine/src/rendering/backends/Picker2D.js) | 79 | Picker2D<IPicker> | pickGround, pickEntity | Canvas 2D 后端的拾取器 |
| [Picker3D.js](file:///D:/yijian18-engine/src/rendering/backends/Picker3D.js) | 65 | Picker3D<IPicker> | pickGround, pickEntity | three.js Raycaster 实现的拾取 |
| [ThreeBackend.js](file:///D:/yijian18-engine/src/rendering/backends/ThreeBackend.js) | 370 | ThreeBackend<IRenderBackend> | init, resize, dispose, beginFrame, endFrame, renderEntities, renderParticles, renderEffects … | three.js 渲染后端（M5 骨架） |
| [Transform3DAdapter.js](file:///D:/yijian18-engine/src/rendering/backends/Transform3DAdapter.js) | 59 |  |  | TransformComponent → three.js 坐标适配器 |
| [Camera.js](file:///D:/yijian18-engine/src/rendering/Camera.js) | 246 | Camera | beginSmoothFollow, setPosition, move, setBounds, clampToBounds, setTarget, update, worldToScreen … | 相机类 - 管理游戏视野和坐标转换 |
| [EnemyWeaponRenderer.js](file:///D:/yijian18-engine/src/rendering/EnemyWeaponRenderer.js) | 428 | EnemyWeaponRenderer | getWeaponConfig, startAttack, update, render, renderIdleWeapon, renderBiteAnimation, drawJaw, renderSlashAnimation … | 敌人武器渲染器 - 负责渲染敌人的攻击动画 |
| [EntityRenderer2D.js](file:///D:/yijian18-engine/src/rendering/EntityRenderer2D.js) | 1103 | EntityRenderer2D | renderPortrait, render, renderEntity, drawConstructionWorker, clearCaches | NPC 头顶攻击倒计时条几何 |
| [index.js](file:///D:/yijian18-engine/src/rendering/index.js) | 28 |  |  | Rendering module exports |
| [IsometricRenderer.js](file:///D:/yijian18-engine/src/rendering/IsometricRenderer.js) | 407 | IsometricRenderer | getCamera, update, applyCameraTransform, gridToScreen, screenToGrid, calculateDepth, sortByDepth, cullEntities … | 统一渲染系统 - 整合等距视角和原有渲染功能 |
| [NpcRenderStyles.js](file:///D:/yijian18-engine/src/rendering/NpcRenderStyles.js) | 800 |  |  | NPC 内置代码立绘渲染样式库 |
| [OcclusionFade.js](file:///D:/yijian18-engine/src/rendering/OcclusionFade.js) | 96 | OcclusionFadeController | alphaFor | OcclusionFadeController - 大物件遮挡玩家时的渐隐渲染控制器（ARPG 通用体验） |
| [Particle.js](file:///D:/yijian18-engine/src/rendering/Particle.js) | 210 | Particle | update, render, reset | Particle - 粒子类 |
| [ParticleSystem.js](file:///D:/yijian18-engine/src/rendering/ParticleSystem.js) | 293 | ParticleSystem | initializePool, getParticleFromPool, returnParticleToPool, emit, emitBurst, createEmitter, updateEmitter, update … | ParticleSystem - 粒子系统 |
| [RenderSystem.js](file:///D:/yijian18-engine/src/rendering/RenderSystem.js) | 637 | RenderSystem | setDebugMode, setElevationScale, setLayerOrder, setCurrentFloor, getCamera, update, render, clear … | 渲染系统 - 负责渲染所有可见实体 |
| [ShadowRenderer.js](file:///D:/yijian18-engine/src/rendering/ShadowRenderer.js) | 587 | ShadowRenderer | resolveLighting, computeShadowParams, drawConeShadow, drawShadow, renderEntityShadows | ShadowRenderer.js - 参数化贴地椭圆阴影渲染器（框架级） |
| [ShapeRenderer.js](file:///D:/yijian18-engine/src/rendering/ShapeRenderer.js) | 306 | ShapeRenderer | getBBox, buildPath, render | ShapeRenderer - 统一形状渲染器（编辑器 / 游戏共用） |
| [SpriteRenderer.js](file:///D:/yijian18-engine/src/rendering/SpriteRenderer.js) | 351 | SpriteRenderer | setElevationScale, setDebugMode, render, renderName, renderSprite, renderPlaceholder, renderDebug, batchRender | 精灵渲染器 - 负责渲染精灵图和动画 |
| [WeaponRenderer.js](file:///D:/yijian18-engine/src/rendering/WeaponRenderer.js) | 1024 | WeaponRenderer | update, autoRecoverWeapon, updateMouseAngle, normalizeAngle, getSwipeDamageMultiplier, isWeaponReady, canAutoAttack, recordAttack … | 武器渲染器 - 负责渲染玩家的主手和副手武器，并处理攻击动画 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(5)、「动画与骨骼」(4)、「ECS 内核」(3)、「表现配置、特效与音频」(3)、「物品、背包与掉落」(1)
- 下游：「三国张角剧情场景流程」(10)、「场景运行时」(9)、「表现配置、特效与音频」(5)、「ECS 内核」(4)、「世界、地形与移动」(3)、「引擎内核与注册表」(2)、「场景编辑器」(2)、「输入与平台适配」(1)、「效果与状态」(1)、「任务、触发、教程与对话」(1)、「物品、背包与掉落」(1)、「角色、NPC 与实体生命周期」(1)
<!-- AUTO-INVENTORY:END -->
