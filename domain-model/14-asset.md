# 资源与清单（asset）

> 层：引擎平台层｜资产清单的结构定义、稳定 ID 索引与按需加载、共享图集登记和场景资源依赖计算

## 1. 领域定义

解决的问题是让内容定义和场景文件不必知道资源文件在哪里。内容与场景只引用稳定 ID（stable ID），本上下文维护稳定 ID 到文件路径和加载方式的对应关系，并在运行时缓存加载结果。资产清单（Asset Manifest）是这份对应关系的定义，资源管理器（AssetManager）是它在运行时的索引与缓存。

**负责**

- 清单条目和整份清单的结构定义，以及跨条目的校验规则：[AssetManifestSchemas.js](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js)。
- 稳定 ID 索引、按稳定 ID 的按需加载、图片、视频和骨骼资产的内存缓存、换肤时的路径改写、加载进度：[AssetManager.js](file:///d:/yijian18-engine/src/core/AssetManager.js)。
- 共享图集定义的只读查询（AtlasRegistry）和图集配置文件 [atlases.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/atlases.json)。
- 计算一个场景块依赖哪些稳定 ID 的纯函数（SceneAssetCollector）。
- 用代码绘制占位图的生成器（PlaceholderAssets），以及批量加载失败时使用的降级图。

**不负责**

- 写入清单文件和图集文件。写入由编辑器文件接口中的资源事务完成，归「编辑器基础设施」，发起方是场景编辑器、内容库编辑器和骨骼编辑器。
- 骨骼 JSON 的解析和骨骼资产的结构，归「动画与骨骼」。本上下文只取回 JSON，调用解析函数并缓存结果。
- 音频的播放、音量和循环策略，归「表现配置、特效与音频」。登记清单时，音频条目被转交给音频管理器（AudioManager）。
- 场景块何时预加载资源。准备块资源的函数写在示例场景里，归「三国张角剧情场景流程」；块加载的调度归「场景运行时」。

**上游与下游**

- 上游：日志模块和规范模型版本常量来自「引擎内核与注册表」，校验器的字段类型与错误码来自「编辑器基础设施」，音频管理器来自「表现配置、特效与音频」，骨骼解析函数来自「动画与骨骼」，覆盖合并函数来自「世界、地形与移动」。
- 下游：引擎启动时创建资源管理器；实体工厂按清单条目决定是否给实体挂骨骼组件；渲染器、状态栏和全景面板按稳定 ID 取图片或骨骼资产；场景编辑器和大地图编辑器查询图集登记。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 稳定 ID（stable ID） | 内容和场景引用资源时使用的标识符，不是文件路径。每个条目有 `assetId`；图片、图集和骨骼条目另有与它相同的 `imageId`，两个 ID 都能查到同一条目 | [registerManifest](file:///d:/yijian18-engine/src/core/AssetManager.js#L201-L209)、[validate](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L153-L166) | 清单条目的 `assetId`、`imageId` |
| 资产清单（Asset Manifest） | 全部清单条目组成的数组，外层带 `schemaVersion` 和 `gameId`；主工程文件通过 `$ref` 指向清单文件 | [ASSET_MANIFEST_SCHEMA](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L111-L126) | [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L10-L12) 的 `assetManifest` |
| 清单条目（manifest entry） | 对一份资源的描述：稳定 ID、分类、用途标签、源文件、2D 与 3D 运行时信息、锚点、尺寸、状态和修订号 | [ASSET_MANIFEST_ENTRY_SCHEMA](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L80-L109) | 清单 `assets` 数组的一项 |
| runtime2D | 2D 运行时如何取得这份资源：文件路径 `path` 加模式 `mode`。模式有五种：`image` 是普通图片，`atlas` 是图集整图，`skeleton` 是骨骼 JSON，`video` 是视频，`audio` 是音频 | [ASSET_RUNTIME_2D_SCHEMA](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L34-L46) | 条目的 `runtime2D` |
| runtime3D | 同一份资源在 3D 后端的呈现方式。`billboard` 和 `sprite` 复用 2D 图，要求 `sourceAssetId` 指向条目自身；`model` 另行给出模型文件的 `path` | [ASSET_RUNTIME_3D_SCHEMA](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L48-L59) | 条目的 `runtime3D` |
| 用途标签（usage） | 条目上的字符串数组，例如场景 ID、`login`、`combat`。场景块预加载时，按场景 ID 和场景命名空间匹配这些标签 | [collectManifestUsageAssetIds](file:///d:/yijian18-engine/src/core/scene/SceneAssetCollector.js#L80-L92) | 条目的 `usage` |
| 运行时描述符（descriptor） | 稳定 ID 解析后的可加载形式，包含缓存键、类型、URL 和原条目 | [resolveManifestAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L261-L286) | 运行时对象 |
| 缓存键（key） | 加载结果在缓存里的名字，取 `imageId`，没有则取 `assetId`；用另一个 ID 查询时经别名表映射到它 | [registerManifest](file:///d:/yijian18-engine/src/core/AssetManager.js#L203-L208)、[loadImage](file:///d:/yijian18-engine/src/core/AssetManager.js#L555-L557) | 运行时对象 |
| 在途请求（inflight） | 同一份资源尚未完成的加载 Promise；再次请求时直接复用，不重复下载 | [loadAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L426-L442) | 运行时对象 |
| 加载批次（load batch） | 一次 `loadAll` 或 `loadAssets` 的进度统计，包括已完成数、总数、进度值和是否正在加载；多个批次重叠时合并计数 | [AssetManager.js](file:///d:/yijian18-engine/src/core/AssetManager.js#L522-L547) | 运行时对象，不写入存档 |
| 皮肤根（skinRoot） | 换肤用的目录前缀，例如 `assets_001/`；启用后，资源路径中的 `assets/` 一段被替换成它 | [activateSkin](file:///d:/yijian18-engine/src/core/AssetManager.js#L93-L100)、[resolveAssetPath](file:///d:/yijian18-engine/src/core/AssetManager.js#L169-L183) | 启动参数，不是工程文件 |
| 共享图集（shared atlas） | 游戏级的一张大图和它的切片表，是图集定义的事实源；场景文件里的 `atlases` 只用于读取旧场景 | [setSources](file:///d:/yijian18-engine/src/core/scene/AtlasRegistry.js#L22-L38) | `config/atlases.json` |
| 切片（slice） | 图集内的一个矩形区域，由 `sx`、`sy`、`sw`、`sh` 确定；可以带碰撞开关 `collide` 和碰撞椭圆半径 | [atlases.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/atlases.json#L20-L29) | 图集条目 `slices` 中以切片键为名的一项 |
| 场景资源 ID 集合 | 一个场景块真正依赖的稳定 ID 集合。场景文件里的 `imageAssets` 只是编辑器使用的路径映射，不作为加载清单 | [collectSceneAssetIds](file:///d:/yijian18-engine/src/core/scene/SceneAssetCollector.js#L62-L78) | 运行时对象 |
| 占位资产（placeholder asset）与降级图 | 占位资产是用代码在画布上画出的角色、敌人、技能图标、界面元素和粒子贴图，按类别、名称和尺寸缓存，它们的键是旧式键，不是稳定 ID。降级图是批量加载队列中某张图片失败时生成的 64×64 红色画布，上面写有 Missing Asset | [PlaceholderAssets.js](file:///d:/yijian18-engine/src/core/PlaceholderAssets.js#L17-L20)、[createFallbackImage](file:///d:/yijian18-engine/src/core/AssetManager.js#L383-L401) | 运行时对象 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 稳定资源索引与缓存 | AssetManager | 一个条目可以由 `assetId` 和 `imageId` 两个 ID 查到，两个 ID 归一到同一个缓存键；同一个「类型加缓存键」的并发加载只发出一次请求；视频不进入预加载队列 | [registerManifest](file:///d:/yijian18-engine/src/core/AssetManager.js#L192-L248)、[loadAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L409-L452) |
| 加载进度 | AssetManager 的批次计数 | 进度只统计当前真实批次：第一个批次开始时计数清零，所有批次结束后加载状态为 false；某个进度监听器抛错不影响其他监听器 | [_beginLoadBatch](file:///d:/yijian18-engine/src/core/AssetManager.js#L510-L547) |
| 骨骼资产缓存 | AssetManager 的 `skeletonAssets` | 骨骼 JSON 解析成功，并且它引用的全部图片加载完成后，资产才对外发布；加载失败的键被记下，清除骨骼缓存之前不再重试 | [loadSkeletonAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L767-L790) |
| 占位图生成器 | PlaceholderAssets | 类别、名称和尺寸都相同的时候，返回同一张画布；生成过程只绘图，没有网络请求 | [createAnimatedEnemySprite](file:///d:/yijian18-engine/src/core/PlaceholderAssets.js#L745-L824) |
| 共享图集登记 | AtlasRegistry | 共享图集按 ID 去重后先登记；场景自带的旧图集只在 ID 没被占用时登记，不能覆盖共享定义 | [setSources](file:///d:/yijian18-engine/src/core/scene/AtlasRegistry.js#L22-L38) |
| 资产清单 | 清单文档，模型 id 为 `assetManifest` | `assetId` 唯一，`imageId` 唯一；图片、图集和骨骼条目必须有 `imageId`，且等于 `assetId`；3D 回退和占位替换的引用必须指向清单内已有的条目 | [validate](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L127-L247) |
| 场景资源 ID 集合 | `collectSceneAssetIds` 返回的集合 | 只收录稳定 ID 字段上非空的字符串值；函数不读取文件，也不触发加载 | [collectStableFields](file:///d:/yijian18-engine/src/core/scene/SceneAssetCollector.js#L29-L47) |

## 4. 领域事件与命令

- 发布的领域事件：没有。本上下文的模块里没有向事件总线发送事件的代码，加载进度通过回调通知，见下表。
- 消费的领域事件：没有。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 登记清单 | `registerManifest(manifest, options)` | 默认只建立稳定 ID 索引并登记音频条目，不发起图片请求；选项 `enqueueImages` 为 true 时，图片才进入批量加载队列。返回登记的条目数、建立的索引数和入队数 |
| 解析与查询 | `getManifestEntry`、`resolveManifestAsset`、`getAsset`、`getImage`、`getVideo`、`getSkeletonAsset`、`hasImage` | 图片、视频和骨骼资产没有加载时，取用方法会发起补载，并在本次调用返回 null |
| 加载 | `loadAsset`、`loadAssets`、`loadAll` | `loadAssets` 按稳定 ID 列表并行加载。参数 `required` 默认为 true，遇到清单里没有的 ID 时抛错 |
| 进度订阅 | `onLoadProgress`、`getLoadSnapshot` | 监听器收到冻结的进度快照；`onLoadProgress` 返回用于注销的函数 |
| 换肤 | `setSkinRoot`、静态方法 `activateSkin`、`resolveStartupSkin`、`skinPath` | 皮肤根在启动时确定：先看地址栏参数，再看本地存储，最后由工程配置兜底 |
| 缓存维护 | `remove`、`clear`、`clearSkeletonAssets` | `remove` 同时作废同一个键的在途请求和失败记录，编辑器覆盖图片之后靠它重新加载；骨骼缓存由 `clearSkeletonAssets` 单独清除 |
| 旧接口 | `addImage`、`addAudio`、`addSpriteSheet`、`registerAsset`、`getSpriteSheet`、`getAudio`、`loadPlaceholderAssets` | 批量队列和占位图加载。示例工程启动时仍会调用 `loadPlaceholderAssets` |
| 图集查询 | `setSources`、`getAll`、`getAtlas`、`getSlice`、`findAtlasBySliceKey`、`isShared` | AtlasRegistry 的只读查询，没有写入方法 |
| 场景依赖计算 | `collectSceneAssetIds`、`collectManifestUsageAssetIds` | 纯函数，返回稳定 ID 集合 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 引擎内核与注册表 | 上游 / 下游 | 资源管理器使用它的日志模块。GameEngine 创建 AssetManager，并在批量队列不为空时调用 `loadAll`：[GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L157-L194)。游戏加载协调器把工程的 `assetManifest` 交给 `registerManifest`：[SanguoGameLoaderCoordinator.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L177-L189) |
| 编辑器基础设施 | 上游 / 下游 | 清单模型文件引用内容校验器中的字段类型、错误码和错误构造函数，因此在代码上依赖它。反过来，内容校验器登记了本上下文的全部清单模型：[ContentSchemas.js](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L468-L484) |
| 编辑器基础设施 | 创作 | 编辑器文件接口下的各类资源事务读取、校验并写回清单文件和图集文件，见第 6 节 |
| 场景编辑器 | 创作 | 导入图片时调用图片登记事务；保存场景之前，把场景中尚未登记的图片稳定 ID 批量补登记：[SceneEditorAssets.js](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L182-L233)。编辑器用 AtlasRegistry 建立当前场景的图集投影：[SceneEditor.js](file:///d:/yijian18-engine/editor/SceneEditor.js#L796-L812) |
| 内容库编辑器 | 创作 | 编辑器的图片目录按稳定 ID 只读索引清单条目：[ManifestImageCatalog.js](file:///d:/yijian18-engine/editor/ManifestImageCatalog.js#L30-L40)。物品图片替换时，内容库和清单在同一次磁盘事务中提交 |
| 骨骼编辑器 | 创作 | 保存时调用骨骼事务，在写入骨骼 JSON 的同时新增或更新清单中模式为 `skeleton` 的条目 |
| 世界、地形与移动 | 上游 / 下游 | 场景资源收集借用放置物生成器的 `mergeOverrides`，把内容库定义和场景覆盖合并后再取稳定 ID。地形用 AtlasRegistry 把场景对象的 `atlasId` 加 `sliceKey`，或者旧式的 `decoKey`，解析为图集源矩形：[Scene1Terrain.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/Scene1Terrain.js#L659-L682) |
| 大地图与行军 | 上游 / 下游 | 大地图编辑器生成缩略图时，用 AtlasRegistry 合并共享图集和场景自带的图集：[WorldMapEditor.js](file:///d:/yijian18-engine/editor/WorldMapEditor.js#L2482-L2490) |
| 三国张角剧情场景流程 | 上游 / 下游 | 示例场景的块资源准备函数合并三类来源后调用 `loadAssets`：场景引用的稳定 ID、按用途标签匹配到的清单条目、全部共享图集。计算依赖的函数在本上下文，合并规则在示例场景：[DataDrivenPrologueScene.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/DataDrivenPrologueScene.js#L262-L314) |
| 动画与骨骼 | 上游 / 下游 | 加载骨骼 JSON 时调用它的 `parseSkeletonAsset`。骨骼渲染器渲染时调用 `getSkeletonAsset`，没有命中缓存就触发加载：[SkeletonRenderer.js](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js#L67-L75) |
| ECS 内核 | 上游 / 下游 | 实体工厂通过注入的清单读取函数判断稳定 ID 是否指向骨骼资产，是则给实体挂骨骼组件：[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L73-L89) |
| 渲染、UI 框架 | 上游 / 下游 | 实体渲染器预热立绘用的骨骼资产，状态栏头像按稳定 ID 取运行时描述符：[EntityRenderer2D.js](file:///d:/yijian18-engine/src/rendering/EntityRenderer2D.js)、[PlayerStatusHUD.js](file:///d:/yijian18-engine/src/ui/PlayerStatusHUD.js#L133-L142) |
| 表现配置、特效与音频 | 上游 / 下游 | AssetManager 持有一个 AudioManager，登记清单时音频条目按 `audio.kind` 登记为音效或音乐：[registerManifest](file:///d:/yijian18-engine/src/core/AssetManager.js#L216-L229)。全景面板按清单条目的模式区分视频和图片，并按需加载：[PanoramaOverlay.js](file:///d:/yijian18-engine/src/ui/PanoramaOverlay.js) |
| 联机、同步与社交 | 上游 / 下游 | 登录菜单用静态方法 `skinPath` 改写登录背景图片的路径：[LoginMenuCore.js](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js) |
| 持有内容库定义的各玩法上下文 | 共享内核 | 内容定义通过稳定 ID 引用资源。字段名的约定由场景资源收集固定下来：字段名等于 `imageId`、`assetId`、`atlasId`，或者以 `ImageId`、`AssetId`、`AtlasId` 结尾。新增引用字段时必须遵守这个命名，否则不会被识别为资源依赖 |

## 6. 数据契约

- 定义：
  - 规范模型都定义在 [AssetManifestSchemas.js](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js)，并由内容校验器统一登记。
  - `ASSET_MANIFEST_SCHEMA`（模型 id 为 `assetManifest`）：`schemaVersion` 是整数，`gameId` 是字符串，`assets` 是条目数组。它的 `validate` 方法负责跨条目的规则。
  - `ASSET_MANIFEST_ENTRY_SCHEMA`（`assetManifestEntry`）：必填 `assetId`、`category`、`usage`（字符串数组）、`sourceFile`、`runtime2D`、`status`、`revision`（不小于 1 的整数）。`status` 取 `placeholder`、`ai-generated`、`third-party-approved` 或 `final`。可选 `imageId`、`runtime3D`、`pivot`、`bounds`、`animations`、`license`、`author`、`owner`、`targetPhase`、`replacesPlaceholderId`。
  - `ASSET_RUNTIME_2D_SCHEMA`（`assetRuntime2D`）：`path` 必填，`mode` 取 `image`、`atlas`、`skeleton`、`video` 或 `audio`。
  - `ASSET_RUNTIME_3D_SCHEMA`（`assetRuntime3D`）：`mode` 取 `billboard`、`sprite` 或 `model`。`model` 必须提供 `path`；另外两种必须提供 `sourceAssetId`，并且它等于条目自身的 `assetId`。
  - `ASSET_LICENSE_SCHEMA`（`assetLicense`）：`status` 取 `unverified`、`approved` 或 `original`，`name` 和 `commercialUse` 必填，`sourceUrl` 和 `attribution` 可选。授权、作者和所有者都是可选的元数据，缺少时不会阻止内容加载。
  - 同一文件还定义了锚点模型 `ASSET_PIVOT_SCHEMA`（`x`、`y` 取值在 0 到 1 之间）和尺寸模型 `ASSET_BOUNDS_SCHEMA`（`width`、`height`）。
  - 清单文件 [assets.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/manifests/assets.json)：顶层是 `schemaVersion`、`gameId`、`assets`。示例：[图片条目](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/manifests/assets.json#L5-L35)、[骨骼条目](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/manifests/assets.json#L6750-L6776)、[音频条目](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/manifests/assets.json#L20574-L20584)。
  - 图集文件 [atlases.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/atlases.json)：顶层是 `schemaVersion`（固定为 1）和 `atlases` 数组。每个图集包含 `id`、`assetId`、`imageId`（三者必须相等）、`name`、`path`、`width`、`height` 和 `slices`。`slices` 以切片键为名，每项包含 `name`、`sx`、`sy`、`sw`、`sh`，可选 `collide`、`colliderRadiusX`、`colliderRadiusY`。当前有两张图集：`mountain_landscape`（9 个切片）和 `s01_images`（1 个切片）。
  - 主工程文件的 [extensions.atlases](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L16-L34) 通过 `$ref` 指向图集文件，`requiredReferences` 列出运行时必须存在的图集和切片。
  - 清单校验和登记代码还读取条目上的 `audio` 块（`kind` 取 `music` 或 `sfx`，`loop`，`volume` 取 0 到 1），它不在条目模型的字段表里。
- 运行时状态：
  - AssetManager 上的内存状态：`images`、`videos`、`audio`、`skeletonAssets`、`spriteSheets` 五个缓存，稳定 ID 索引 `manifestEntries`，别名表 `manifestAliases`，在途请求表，加载失败的键集合，以及批次计数。另有 PlaceholderAssets 的画布缓存 `cache`。
  - 这些状态都不写入存档。
- 创作文档：
  - 清单文件和图集文件只能通过编辑器文件接口的资源事务提交。通用的保存接口遇到这两个路径时返回 409：[EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L637-L651)。
  - `/api/asset-transaction`：对应共享图集事务。它校验图集文件，核对 `requiredReferences` 和场景引用，把图集同步为清单里模式为 `atlas` 的条目，然后把两份文件作为一次事务提交：[sharedAtlasTransaction.js](file:///d:/yijian18-engine/src/dev/sharedAtlasTransaction.js#L314-L432)。
  - `/api/scene-image-asset-transaction`：图片必须已经放在项目的 `assets/images/` 目录下，尺寸以服务端读取的 PNG 文件头为准。已有的条目只更新路径、尺寸和修订号；新建条目的 `status` 为 `placeholder`：[SceneImageAssetTransaction.js](file:///d:/yijian18-engine/src/dev/SceneImageAssetTransaction.js#L75-L198)。
  - `/api/library-item-image-transaction`：内容库和清单在同一次磁盘事务中提交，只允许替换模式为 `image` 的条目：[LibraryItemImageTransaction.js](file:///d:/yijian18-engine/src/dev/LibraryItemImageTransaction.js#L87-L118)。
  - `/api/skeleton-asset-transaction`：写入骨骼 JSON 并同步清单。附件引用的图片必须已经登记为图片条目：[SkeletonAssetTransaction.js](file:///d:/yijian18-engine/src/dev/SkeletonAssetTransaction.js#L40-L60)。
  - `/api/scene-audio-asset-transaction`：音频文件必须位于项目的 `assets/audio/` 目录下：[SceneAudioAssetTransaction.js](file:///d:/yijian18-engine/src/dev/SceneAudioAssetTransaction.js#L39-L60)。
  - 浏览器端的提交入口是编辑器里的各个命令服务，例如 [SharedAtlasCommandService.js](file:///d:/yijian18-engine/editor/SharedAtlasCommandService.js#L18-L24)。研发工具下的资源生成脚本也会直接更新清单文件，见第 9 节。

## 7. 扩展点

新增一张图片资源：

1. 把图片放进示例项目的 `assets/images/` 目录下。场景图片事务只接受这个目录下的 PNG 文件。
2. 给它起一个稳定 ID，按「场景或域.类别.名称」命名。在清单的 `assets` 数组里新增条目，`assetId` 和 `imageId` 填同一个值，`runtime2D` 填文件路径和 `mode: image`，`runtime3D` 通常写成 `billboard` 模式并让 `sourceAssetId` 指向自身。
3. 其余必填字段是 `category`、`usage`、`sourceFile`、`pivot`、`bounds`、`animations`、`targetPhase`、`status` 和 `revision`。通过编辑器导入图片时，图片登记事务会生成这些字段。
4. 在内容定义或场景对象里用稳定 ID 引用这张图片。引用字段的名称必须是 `imageId`、`assetId`、`atlasId` 之一，或者以 `ImageId`、`AssetId`、`AtlasId` 结尾，这样才能被场景资源收集识别：[isStableAssetField](file:///d:/yijian18-engine/src/core/scene/SceneAssetCollector.js#L29-L32)。放置物引用的内容库定义和它身上的覆盖也会被扫描。
5. 校验清单的方法是 `createContentValidator().validate(manifest, 'assetManifest')`。场景块用 `loadAssets` 加载时，要求每个稳定 ID 都在清单里，否则加载抛错。

新增其他类型的资源：

- 骨骼资源：条目的 `runtime2D.mode` 写 `skeleton`，`path` 指向骨骼 JSON。附件引用的图片必须已经登记为图片条目。骨架模板不登记到清单里。
- 音频资源：条目的 `runtime2D.mode` 写 `audio`，文件放在 `assets/audio/` 下，条目带 `audio` 块。音频条目不要求 `imageId`，也不要求 3D 信息。
- 一种新的资源模式：依次修改以下位置：[ASSET_RUNTIME_2D_SCHEMA](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L38-L44) 的枚举，[registerManifest](file:///d:/yijian18-engine/src/core/AssetManager.js#L214-L245) 的描述符登记，[resolveManifestAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L261-L286) 的类型和地址，[loadAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L430-L436) 的加载分支，[collectManifestUsageAssetIds](file:///d:/yijian18-engine/src/core/scene/SceneAssetCollector.js#L85) 的可预加载模式，以及清单 `validate` 中按模式区分的规则。

新增一张图集：

1. 把图集图片放在项目的 `assets/images/` 或 `assets/atlases/` 目录下。
2. 在图集文件的 `atlases` 数组里新增一项。`id`、`assetId`、`imageId` 三者相等，并符合稳定标识符的写法。为每个切片填写 `name`、`sx`、`sy`、`sw`、`sh`。需要碰撞的切片，再加 `collide`、`colliderRadiusX` 和 `colliderRadiusY`。
3. 运行时必须存在的图集和切片，写进主工程文件的 `extensions.atlases.requiredReferences`。事务会逐项核对。
4. 在场景编辑器里点击「保存图集」，或者调用共享图集命令服务，提交到 `/api/asset-transaction`。事务用 [validateSharedAtlasCatalog](file:///d:/yijian18-engine/src/core/validation/SharedAtlasCatalogValidator.js#L25-L165) 检查版本号、ID、尺寸、切片是否超出图集范围等规则，然后同步清单。
5. 场景对象用 `type: slice` 加 `atlasId` 和 `sliceKey` 引用切片。只有 `decoKey` 的旧数据，按切片键反查所在的图集。

## 8. 不变式与红线

- 稳定 ID 不当作地址使用。解析函数的注释写明「不把 ID 当作 URL」：[resolveManifestAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L255-L261)。工程规则同时要求场景 JSON 只引用 ID，不写图片路径。
- 图片、图集和骨骼条目的 `imageId` 必须存在，并且等于 `assetId`：[validate](file:///d:/yijian18-engine/src/data/schema/AssetManifestSchemas.js#L153-L166)。
- 预加载不扫描整份清单。`registerManifest` 默认只建立索引；`loadAssets` 的注释要求不扫描也不加载整个清单；场景文件的 `imageAssets` 不作为「全部加载」的清单。视频不进入预加载队列，只在取用或显式加载时才下载：[registerManifest](file:///d:/yijian18-engine/src/core/AssetManager.js#L237-L238)。音频条目不建立图片描述符，也不进入预加载队列。
- 换肤只在启动时设置一次，不支持运行中切换：[setSkinRoot](file:///d:/yijian18-engine/src/core/AssetManager.js#L76-L86)。皮肤目录里缺少某张图时，回退到默认目录重试一次：[loadImage](file:///d:/yijian18-engine/src/core/AssetManager.js#L581-L589)。
- 调用 `clear` 之后，之前已经在加载中的图片即使完成也不会写入缓存：加载开始时记下代次，完成时代次不一致就拒绝：[loadImage](file:///d:/yijian18-engine/src/core/AssetManager.js#L562-L579)。
- 按稳定 ID 加载时，`required` 默认为 true。清单里没有的 ID 会让加载抛错，不会静默返回：[loadAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L409-L415)。取用图片时如果图片还没有加载，本次返回 null 并发起补载；已知加载失败的键不再重复尝试，也不重复告警：[getImage](file:///d:/yijian18-engine/src/core/AssetManager.js#L628-L657)。
- 骨骼资产要等它引用的全部图片加载完成之后才对外发布，避免第一次渲染时缺少部件图：[loadSkeletonAsset](file:///d:/yijian18-engine/src/core/AssetManager.js#L765-L783)。
- 图片下载完成后立即调用 `decode()` 预先解码。注释说明这是为了避免第一次绘制时同步解码造成 40 毫秒以上的卡顿：[_predecodeImage](file:///d:/yijian18-engine/src/core/AssetManager.js#L575-L577)。
- 共享图集是事实源。场景自带的 `atlases` 只用于读取旧场景，不能覆盖同 ID 的共享定义：[AtlasRegistry.js](file:///d:/yijian18-engine/src/core/scene/AtlasRegistry.js#L13-L16)。
- 清单文件和图集文件只能通过专用的事务提交，通用的保存接口会拒绝写入这两个路径：[EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L646-L651)。
- 工程规则的「美术资源」一节要求：缺少图片时默认自动生成并登记，不保留代码色块；`assetId` 与 `imageId` 同值；生成图的 `status` 写 `ai-generated`；生成图是可以替换的临时资源，更换正式美术时保留原 ID。

## 9. 相关规格与规则文档

- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「美术资源」一节规定稳定 ID 的命名和登记要求（`assetId` 与 `imageId` 同值，内容定义写 `imageId`，场景只引用 ID）；「立绘骨架资产」一节提到部件图放大后要同步更新清单中的尺寸。
- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md)：第 3.6 节说明示例骨骼资产在清单中的登记方式，以及生成脚本如何重复更新清单而不产生重复条目。
- [equipment-visual-slot-design.md](file:///d:/yijian18-engine/.trae/rules-archive/equipment-visual-slot-design.md)：第 3 节说明装备部件图由脚本生成，并更新到清单。
- [scene-visual-fx-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-visual-fx-design.md)：第 3 节说明水面纹理如何登记到清单，以及图片解析回调的注入方式。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 4 节说明物品没有专属贴图时留空 `imageId`，有了贴图再补清单条目。
- `.trae/specs` 目录下没有专门讨论资源清单或图集的规格文档。

<!-- AUTO-INVENTORY:START -->
### 模块清单（5 个，2,816 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AssetManager.js](file:///D:/yijian18-engine/src/core/AssetManager.js) | 1114 | AssetManager |  | 资源管理器 |
| [PlaceholderAssets.js](file:///D:/yijian18-engine/src/core/PlaceholderAssets.js) | 1284 | PlaceholderAssets |  | 占位符资源生成器 |
| [AtlasRegistry.js](file:///D:/yijian18-engine/src/core/scene/AtlasRegistry.js) | 67 | AtlasRegistry | setSources, getAll, getAtlas, getSlice, findAtlasBySliceKey, isShared | 共享图集定义的只读解析投影 |
| [SceneAssetCollector.js](file:///D:/yijian18-engine/src/core/scene/SceneAssetCollector.js) | 93 |  |  | 收集一个 canonical chunk 真正依赖的稳定图片 ID |
| [AssetManifestSchemas.js](file:///D:/yijian18-engine/src/data/schema/AssetManifestSchemas.js) | 258 |  | validate | video |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(2)、「编辑器基础设施」(2)、「表现配置、特效与音频」(1)、「动画与骨骼」(1)、「世界、地形与移动」(1)
- 下游：「引擎内核与注册表」(2)、「编辑器基础设施」(2)、「三国张角剧情场景流程」(2)、「联机、同步与社交」(1)、「场景编辑器」(1)、「大地图与行军」(1)、「世界、地形与移动」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `assetLicense`（ASSET_LICENSE_SCHEMA） | `status*`(enum(unverified\|approved\|original))、`name*`(string)、`sourceUrl`(string)、`attribution`(string)、`commercialUse*`(boolean) |
| `assetRuntime2D`（ASSET_RUNTIME_2D_SCHEMA） | `path*`(string)、`mode*`(enum(image\|atlas\|skeleton\|video\|audio)) |
| `assetRuntime3D`（ASSET_RUNTIME_3D_SCHEMA） | `mode*`(enum(billboard\|sprite\|model))、`path`(string)、`sourceAssetId`(string) |
| `assetManifestEntry`（ASSET_MANIFEST_ENTRY_SCHEMA） | `assetId*`(string)、`imageId`(string)、`category*`(string)、`usage*`(array)、`sourceFile*`(string)、`runtime2D*`(object)、`runtime3D`(object)、`pivot`(object)、`bounds`(object)、`animations`(array)、`license`(object)、`author`(string)、`owner`(string)、`targetPhase`(string)、`status*`(enum(placeholder\|ai-generated\|third-party-approved\|final))、`replacesPlaceholderId`(string)、`revision*`(integer) |
| `assetManifest`（ASSET_MANIFEST_SCHEMA） | `schemaVersion*`(integer)、`gameId*`(string)、`assets*`(array) |

### 内容数据
- 工程字段：assetManifest（object{1}）、extensions（object{3}）
- 数据文件：config/atlases.json（schemaVersion: number, atlases: array[2]）
<!-- AUTO-INVENTORY:END -->
