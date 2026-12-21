# 编辑器基础设施（editor.infra）

> 层：编辑器层｜规范文档模型与编辑会话、事务客户端、编辑器文件接口（含各类资产事务）与内容校验管线，是全部编辑器页面共用的创作底座

## 1. 领域定义

为五个编辑器上下文（场景、对话、任务编排、内容库、骨骼）提供同一条创作链路：**打开工程文档 → 内存编辑出候选 → 候选管线校验 → 原子落盘为定义 → WebSocket 热同步**。校验器同时被引擎装配链复用，保证「编辑器保存的 = GameLoader 加载的」。

**负责**

- 规范文档模型（CanonicalDocumentModel）与按项目单例的服务（CanonicalDocumentService）、编辑会话（CanonicalEditorSession）、字段表单投影（SchemaFieldEditor）与浏览器端事务提交原语（CanonicalTransactionClient），见 [CanonicalDocumentModel.js](file:///d:/yijian18-engine/editor/CanonicalDocumentModel.js#L77-L154)。
- 编辑器文件接口与磁盘事务：[EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L233-L710)（Vite dev server 中间件，8 个 `/api/*` 端点 + canonical 热同步）、[AtomicDiskAdapter.js](file:///d:/yijian18-engine/src/dev/AtomicDiskAdapter.js#L87-L344)（journal 原子提交）。
- 内容校验器与候选管线：[ContentValidator.js](file:///d:/yijian18-engine/src/core/validation/ContentValidator.js#L42-L52)、[CandidateRuleValidator.js](file:///d:/yijian18-engine/src/core/validation/CandidateRuleValidator.js#L124-L130)、[CanonicalCandidatePipeline.js](file:///d:/yijian18-engine/src/core/validation/CanonicalCandidatePipeline.js#L39-L44)；场景侧的 [CanonicalSceneValidation.js](file:///d:/yijian18-engine/src/core/scene/CanonicalSceneValidation.js#L36-L72)、只读场景仓库 [CanonicalSceneRepository.js](file:///d:/yijian18-engine/src/core/scene/CanonicalSceneRepository.js#L95-L108) 与磁盘适配器。
- 各类资产事务（「导入即登记」）：共享图集、场景图片、场景音频、内容库物品图片、骨骼资产，以及绑骨服务端内核与 Spine 导出器，均在 `src/dev/`。
- 编辑器页面组合根与交互编排：[EditorShared.js](file:///d:/yijian18-engine/editor/EditorShared.js#L390-L426)（EditorPageContext、统一导航、页面注册表）、[EditorDataManager.js](file:///d:/yijian18-engine/editor/EditorDataManager.js#L13-L22)（游戏列表与编辑器配置加载）、EditorInteraction 三层（仅协调 DOM，canonical 持久化始终委托命令服务）与三个 HTML 入口（index 跳转、游戏列表、系统编辑器页）。
- 编辑器自有配置数据（`editor/config/*.json`：场景模板、预设、默认值、图片表等）与项目内容策略 [SanguoZhangjiaoContentPolicy.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/SanguoZhangjiaoContentPolicy.js#L64-L94)。

**不负责**

- 各编辑器的领域界面（场景画布、对话图、任务向导、内容库列表、骨骼时间轴）归 editor.scene / editor.dialogue / editor.quest / editor.library / editor.skeleton；它们的命令服务（EditorSceneCommandService、SharedAtlasCommandService）按划分也归各自上下文，本上下文的会话以 `commandService` 注入方式使用它们。
- 工程文档自身的规范模型（`GAME_PROJECT_SCHEMA` 等 4 个，定义在 [CanonicalSchemas.js](file:///d:/yijian18-engine/src/data/schema/CanonicalSchemas.js)，归 engine.kernel）；本上下文只负责把它们注册进校验器并执行校验。
- 存档文档（SDD）与运行时状态采集归 save；编辑器的 canonical 文档与存档是两份独立文档。
- Asset Manifest 的结构定义归 asset；骨骼资产结构校验（SkeletonAssetValidator）归 animation。

**上游与下游**

- 上游：import engine.kernel（规范模型、分片合并、配置消费登记、世界索引）与各编辑器上下文的命令服务/子编辑器模块。
- 下游：GameLoader 装配链用 `createContentValidator` 与候选管线做工程校验（engine.kernel 是最重的下游）；五个编辑器上下文全部 import 会话与事务原语；world.map（WorldMapEditor 用场景仓库）、game.story（运行时用场景仓库读 canonical 场景）、ui.framework（UIEditor/PanelEditor 用 `replaceCanonicalFile`）也依赖本上下文。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 规范文档模型（CanonicalDocumentModel） | 单一打开项目的内存编辑状态：冻结的已提交文档 + 工作副本 + 脏路径 + 撤销栈（上限 100） | [CanonicalDocumentModel.js](file:///d:/yijian18-engine/editor/CanonicalDocumentModel.js#L77-L154) | 内存 |
| 候选（candidate） | patch 后、尚未通过校验落盘的工作副本；`getCandidate()` 每次返回克隆 | CanonicalDocumentModel `getCandidate` | 内存 |
| 已提交快照（committed snapshot） | `commitSnapshot` 后冻结的 `originalCanonical`，撤销历史随之清空 | [commitSnapshot](file:///d:/yijian18-engine/editor/CanonicalDocumentModel.js#L131-L140) | 内存 |
| 编辑会话（CanonicalEditorSession） | 配置/场景编辑器的共享绑定：只存 rootPath（默认 `project`）与 SchemaFieldEditor 投影，文档、undo 与提交均归共享服务 | [CanonicalEditorSession.js](file:///d:/yijian18-engine/editor/CanonicalEditorSession.js#L18-L34) | 内存 |
| 事务客户端（CanonicalTransactionClient） | 浏览器端提交原语：canonical 文件反查所属项目，POST `/api/canonical-transaction` | [CanonicalTransactionClient.js](file:///d:/yijian18-engine/editor/CanonicalTransactionClient.js#L17-L53) | 事务请求 |
| canonical 闭包（closure） | 项目主文件 + 分片 + `_scene_order.json` + 全部场景文档的聚合，schemaId `canonicalProjectClosure` | [EditorShared.js](file:///d:/yijian18-engine/editor/EditorShared.js#L454-L473) | 编辑器内存聚合 |
| 候选管线（CanonicalCandidatePipeline） | 固定七阶段：read → parse → defaults → schema → reference → businessRule → canonicalize；任一阶段失败即整体失败并返回上次成功值 | [CanonicalCandidatePipeline.js](file:///d:/yijian18-engine/src/core/validation/CanonicalCandidatePipeline.js#L104-L241) | 校验结果 |
| 规范化（canonicalize） | 校验通过后按 schema 补默认值并输出「序列化→解析→再序列化」稳定的 JSON；事务落盘内容一律用它重写 | [ContentValidator.js](file:///d:/yijian18-engine/src/core/validation/ContentValidator.js#L529-L565) | 磁盘 JSON |
| 内容校验器（ContentValidator） | 轻量 schema（`id` + `fields` + 可选 `validate`）注册表，带 parseJson/validate/applyDefaults/canonicalize | [ContentValidator.js](file:///d:/yijian18-engine/src/core/validation/ContentValidator.js#L73-L89) | 无 |
| 内容策略（contentPolicy） | 项目专属的整文档校验函数（如战役 ID、legacy 内容拒绝），由游戏侧装配经 GameLoader 注入为 projectValidators | [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L64-L109) | 无 |
| 配置消费证明（consumption proof） | `consumptionRequirements` 声明的配置路径必须能被标准消费登记投影，保存链上强制执行 | SchemaFieldEditor `proveConsumption` | 无 |
| 编辑器文件接口（EditorFileApiPlugin） | dev server 中间件：canonical/资产事务端点、普通文件读写与 canonical 热同步 | [EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L390-L710) | HTTP `/api/*` |
| 原子磁盘事务（AtomicDiskAdapter） | 仓库级互斥锁内：备份 → temp+fsync → journal(prepared) → rename → journal(committed)；journal 从 prepared 线性化为 committed 的时刻是唯一 commit point | [AtomicDiskAdapter.js](file:///d:/yijian18-engine/src/dev/AtomicDiskAdapter.js#L171-L285) | `.canonical-transactions/` |
| 资产事务（`/api/*-transaction`） | 「导入即登记」：素材文件落盘与 Asset Manifest upsert 在同一次 change set 中原子完成 | src/dev 各 prepare 函数 | Manifest |
| 乱码防线（ContentEncodingGuard） | 含 U+FFFD 替换符的 utf8 JSON 拒绝落盘，挡住「读-存循环逐次损坏」 | [ContentEncodingGuard.js](file:///d:/yijian18-engine/src/dev/ContentEncodingGuard.js#L49-L61) | 无 |
| 编辑器自有配置（editor/config/） | 场景模板、预设、默认值等非 canonical 数据；是编辑器交互层唯一允许经 `/api/save-file` 直写的目标 | [JavaScriptAuditGate.js](file:///d:/yijian18-engine/src/dev/JavaScriptAuditGate.js#L231-L243) | `editor/config/*.json` |
| 热同步（canonical commit 通知） | 磁盘提交后按文件 mtime:size 去重，经 Vite WebSocket 推送 `yijian18:canonical-scene-commit` / `yijian18:canonical-project-commit` | [EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L247-L250) | WS 消息 |

校验与审计是两件事：校验器管数据内容（能否落盘）；[JavaScriptAuditGate](file:///d:/yijian18-engine/src/dev/JavaScriptAuditGate.js#L81-L100) 与 [ContentExtensionGate](file:///d:/yijian18-engine/src/dev/ContentExtensionGate.js#L53-L102) 管代码边界（编辑器交互层不得绕过命令服务直写 canonical、内容变更只能进 canonical JSON 或已登记资源）。

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 项目编辑状态 | CanonicalDocumentModel（经 CanonicalDocumentService 按项目 URI 单例） | 同一时刻同一项目只有一个模型，重开须同 schemaId；`originalCanonical` 深冻结；patch 产生撤销条目并记脏路径；提交快照清空历史与脏标记 | [CanonicalDocumentService.js](file:///d:/yijian18-engine/editor/CanonicalDocumentService.js#L26-L37) |
| 编辑会话绑定 | CanonicalEditorSession | 只保存 rootPath 与字段投影；save 只提交脏根路径；专用事务提交后必须 `acceptExternalProjectCommit` 回读合并快照，避免普通保存覆写 Manifest 关联改动 | [CanonicalEditorSession.js](file:///d:/yijian18-engine/editor/CanonicalEditorSession.js#L61-L82) |
| 候选校验结果 | CanonicalCandidatePipeline 的 process 结果 | 七阶段未全部通过则 `canonical/saveable` 不为 true，失败返回上次成功值；成功结果才可提交 | [CanonicalCandidatePipeline.js](file:///d:/yijian18-engine/src/core/validation/CanonicalCandidatePipeline.js#L200-L240) |
| 磁盘事务 change set | AtomicDiskAdapter | change set 路径不得重复；create 目标不得已存在、replace 目标必须存在；utf8 内容必须是合法 JSON 且无替换符；失败回滚全部 originals | [AtomicDiskAdapter.js](file:///d:/yijian18-engine/src/dev/AtomicDiskAdapter.js#L126-L169) |
| canonical 场景仓库快照 | CanonicalSceneRepositorySnapshot | 快照冻结；`has` 只表示 ID 属于当前磁盘闭包、不代表正文已读；场景列表与项目 gameId 一致、order 与 scenes 互相闭合 | [CanonicalSceneRepository.js](file:///d:/yijian18-engine/src/core/scene/CanonicalSceneRepository.js#L48-L92) |
| 资产事务准备结果 | 各 prepare 函数的产出 | prepare 只产出 change set 不写磁盘；写盘统一由 `adapter.commitPrepared` 在仓库锁内完成，校验与提交之间不被并发改写 | [AtomicDiskAdapter.js](file:///d:/yijian18-engine/src/dev/AtomicDiskAdapter.js#L111-L120) |

## 4. 领域事件与命令

### 发布的领域事件

- 本上下文不向领域事件总线发布事件。两处通知不走事件总线：dev 宿主经 WebSocket 推送 `yijian18:canonical-scene-commit` 与 `yijian18:canonical-project-commit`（[EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L247-L250)，运行时侧 DataDrivenPrologueScene 监听做场景/工程热重载）；编辑器侧命令服务 notifier 转发为 DOM CustomEvent `editor-canonical-committed`（[EditorShared.js](file:///d:/yijian18-engine/editor/EditorShared.js#L482)、[EditorInteractionBase.js](file:///d:/yijian18-engine/editor/EditorInteractionBase.js#L390)，仓库内当前没有监听者）。

### 消费的领域事件

- 不订阅领域事件总线。自动清单中出现的 `add`/`change` 是 Vite watcher 文件事件、`data`/`end`/`close` 是 Node 请求流回调，均为宿主环境回调而非领域事件。

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| 文档编辑（CanonicalDocumentModel） | `patch`、`patchMany`、`replaceWorkingCopy`、`undo`、`redo`、`commitSnapshot`、`discardWorkingCopy`、`getCandidate`、`getCommittedSnapshot` | path patch 是全部编辑器共用的唯一写入口 |
| 会话（CanonicalEditorSession） | `patch`、`patchMany`、`replace`、`remove`、`describe`、`save`、`acceptExternalProjectCommit` | save 把脏根路径交给命令服务；外部提交回读 |
| 字段投影（SchemaFieldEditor） | `getValue`、`describe`、`setNull`、`remove`、`append`、`move`、`setStableAssetId`、`proveConsumption`、`render` | assetId 与 imageId 强制同值写入 |
| 事务提交（CanonicalTransactionClient） | `commitCanonicalChanges`、`replaceCanonicalFile`、`projectPathForCanonicalFile` | UIEditor/PanelEditor/LibraryEditor 用它写 canonical 配置文件 |
| 页面组合根（EditorPageContext） | `init`、`setCurrentGame`、`getSceneDocuments`、`getPlacementOptions`、`withGameParams` | 各 HTML 页面的统一入口与游戏参数包装 |
| dev 宿主端点（EditorFileApiPlugin） | `/api/canonical-transaction`、`/api/asset-transaction`、`/api/scene-image-asset-transaction`、`/api/scene-audio-asset-transaction`、`/api/skeleton-asset-transaction`、`/api/library-item-image-transaction`、`/api/skeleton-bind`、`/api/save-file`、`/api/read-file`、`/api/list-files`、`/api/file-size` | canonical 项目/场景/分片只能走第一个；save-file 对 canonical 与共享图集路径返回 409 |
| 磁盘事务（AtomicDiskAdapter） | `initialize`、`commit`、`commitPrepared` | 启动恢复未完成 journal |
| 校验查询 | `CanonicalSceneValidator.validateProject/validateSceneOrder/validateScene`、`validateSharedAtlasCatalog`、`ContentExtensionGate.inspect/verifyRestart`、`JavaScriptAuditGate.auditTrackedJavaScript` | 供仓库、事务与审计脚本调用 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| editor.scene / editor.library / editor.quest / editor.dialogue / editor.skeleton | 宿主 | EditorPageContext 与 EditorInteraction 系列是页面组合根：打开项目、创建共享会话并注入各子编辑器；同时它们 import 本上下文的文档模型与事务原语（上游/下游双向） |
| engine.kernel | 上游 / 下游 | 本上下文把 CanonicalSchemas/AssetManifestSchemas/PresentationProfileSchemas 注册进校验器，并用分片合并与配置消费登记做校验；反向 GameLoader 用 `createContentValidator` 与候选管线完成装配前校验，是本上下文最大的下游 |
| world.map | 上游 / 下游 | WorldMapEditor 用本上下文的 CanonicalSceneRepository + FetchDiskSceneAdapter + LocalStorageSceneCacheAdapter 读取与缓存场景 |
| game.story | 上游 / 下游 | 运行时侧 SanguoWorldRuntimeCoordinator 用同一场景仓库只读磁盘 canonical 场景；游戏装配经 loaderConfig.contentPolicy 注入本上下文的 SanguoZhangjiaoContentPolicy；其 DataDrivenPrologueScene 消费 dev 宿主的热同步通知（领域事件关系，载体为 WebSocket） |
| asset | 上游 / 下游 | 资产事务与校验器注册 AssetManifestSchemas（模型定义归 asset）；「导入即登记」事务写出的 Manifest 即运行时 AssetManager 的输入 |
| 全部玩法上下文 | 创作（间接） | 本上下文把各编辑器的候选经校验、规范化并原子落盘为工程定义（game.project.json、分片、场景文档），但不持有任何玩法语义 |

## 6. 数据契约

### 定义

编辑器读写、但结构语义归其它上下文的工程数据（保存链路在本上下文）：

- [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json) 主文件与 `project/` 分片（分片字段不得同时写入主文件）。
- `assets/scenes/_scene_order.json` 与 `assets/scenes/<场景ID>.json`；场景 ID 必须匹配 `S01-S14`、`SXX-CNN` 或大地图走廊块 `s_行_列`（[SanguoZhangjiaoContentPolicy.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/SanguoZhangjiaoContentPolicy.js#L16-L18)）。
- `config/*.json`（UILayout/InputHints/gamepad/PanelLayout 等）：canonical 可写但无场景 schema，提交内容原样落盘；共享图集 `config/atlases.json` 例外，走专用事务。
- `assets/manifests/assets.json`（Asset Manifest）、`assets/skeletons/*.json`、`assets/images|audio/*`：只允许经对应资产事务提交。

### 运行时状态

- 编辑器内存：CanonicalDocumentModel 的 `originalCanonical`/`workingCopy`/`dirtyPaths`/撤销栈；CanonicalSceneRepositorySnapshot（revision、diskRevision、ids、listProvenance，全部冻结）。
- 浏览器 localStorage：自定义游戏列表与场景缓存（LocalStorageSceneCacheAdapter，带 provenance 与不合格标记）。
- 磁盘 `.canonical-transactions/` journal：事务期间存在，成功后清理，启动时恢复未完成事务。
- dev 宿主内存：热同步去重基线（文件 mtime:size），服务启动时以磁盘现状为基线防止误报。

### 创作文档

- 编辑器聚合 `{ project, sceneOrder, scenes }` 由 [EditorShared.js](file:///d:/yijian18-engine/editor/EditorShared.js#L454-L473) 读盘装配（分片经 `mergeShardedProject` 合并）；会话 patch 的 path 以 `project.` 为根。
- path 语法：`/a/b`（RFC6901 JSON Pointer）与 `a[0].b` 两种；`__proto__` 等危险段直接抛错（[CanonicalDocumentModel.js](file:///d:/yijian18-engine/editor/CanonicalDocumentModel.js#L38-L44)）。
- 事务请求 `{ projectPath, changes: [{ operation: replace/create/rename/delete, path, from, content, encoding }] }`，响应 `{ ok, committed, transactionId, degraded, warnings }`；utf8 change 的 content 在提交前会被管线规范化 JSON 重写。
- 校验/提交结果统一为 ContentOperationResult：`{ ok, committed, value, errors[{code,path,message,phase,category,source,line,column,fallback}], phase, canonical, saveable }`（[ContentOperationResult.js](file:///d:/yijian18-engine/src/core/validation/ContentOperationResult.js#L62-L96)）。

## 7. 扩展点

1. 新增一类内容校验：把 schema 加入 [ContentSchemas.js](file:///d:/yijian18-engine/src/core/validation/ContentSchemas.js#L468-L484) 的 `CONTENT_SCHEMAS`（会同时服务编辑器保存与 GameLoader 装配）；跨字段业务规则注入 `CandidateRuleValidator` 构造参数 `businessRuleValidators`（[CandidateRuleValidator.js](file:///d:/yijian18-engine/src/core/validation/CandidateRuleValidator.js#L125-L130)）或扩展其三个聚合方法；项目专属策略实现 `validateProject(project)` 并经 GameLoader 的 `contentPolicy` 注入。
2. 新增一个资产事务：写一个 `prepare*` 纯函数（校验候选、产出 change set、不写盘），再在 [EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L390-L422) 的 `configureServer` 中加一个 POST 分支，经 `adapter.commitPrepared(prepare)` 提交；参照 SceneImageAssetTransaction。
3. 新增一类 schema 表单控件：在 [SchemaFieldEditor.js](file:///d:/yijian18-engine/editor/SchemaFieldEditor.js#L51-L60) 的 `semanticControl` 加字段名/规则模式，并在 `render` 的 build 中加对应控件分支；引用候选经会话的 `catalogs` 注入 `referenceValues`。
4. 新增 canonical 可写目录：同步扩展 EditorFileApiPlugin 的 `isCanonicalPath`/`isSharedAtlasAssetPath`（[EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L82-L99)）与 [CanonicalTransactionClient.js](file:///d:/yijian18-engine/editor/CanonicalTransactionClient.js#L17-L26) 的目录标记。
5. 热同步范围：扩展 [EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L249-L250) 的 `canonicalSceneId` 正则即可让新命名的场景文件触发 WS 通知。

## 8. 不变式与红线

- canonical 项目/场景/分片只能经 `/api/canonical-transaction` 提交，共享图集 catalog 与 Manifest 只能经 `/api/asset-transaction`；`/api/save-file` 对这些路径一律 409（[EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L637-L651)）。
- 校验先于写入：磁盘提交前对「主文件+分片+场景列表+全部场景文档」跑完整候选校验，未通过返回 422 不落盘；落盘内容一律替换为管线规范化后的 JSON。
- 校验失败不替换当前已加载内容（ContentValidator 设计原则）：管线失败返回上次成功值。
- 磁盘提交原子：journal `prepared → committed` 的 durable 写入是唯一 commit point；失败回滚 originals；启动时恢复未完成事务；utf8 内容必须是合法 JSON。
- 编辑器交互层不得直写 canonical：审计规则 `editor-command-service-bypass` 只豁免 `editor/config/` 自有配置（如场景模板写回，[EditorInteractionScene.js](file:///d:/yijian18-engine/editor/EditorInteractionScene.js#L663-L690)）。
- assetId 与 imageId 必须保持相同值：SchemaFieldEditor 写入时校验、共享图集校验器要求与图集 ID 同值。
- 乱码防线：含 U+FFFD 的 utf8 JSON 在 save-file 与磁盘事务双通道拒绝落盘；HTTP 请求体必须按 Buffer 聚合后一次性解码，禁止逐 chunk 拼接（2026-11-24 内容库乱码根因）。
- SchemaFieldEditor 只向共享模型提交 path patch，不持有第二份文档或历史；SchemaFieldEditor 与编辑器共用同一 schema registry，「编辑器所见 = 运行时所得」。
- 路径安全：文档 path 禁止 `__proto__` 段；所有磁盘读写经 `resolveInside`/`ensureInside` 越权检查；请求体上限 22MB。

## 9. 相关规格与规则文档

- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「领域模型文档」一节（开发前先读上下文文档、`contexts.json` 维护方式）是本上下文文档存在的依据；「版权信息」一节要求 `src/dev` 与 `editor` 源文件携带版权头。
- [single-authority-save-document-migration.md](file:///d:/yijian18-engine/.trae/rules-archive/single-authority-save-document-migration.md)：§3.4「明确不做的事」写明不动编辑器写盘的 canonical 数据——本上下文的规范文档模型与存档 SDD 是两份文档，未来才考虑同构。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：§2.2 记载的编辑器保存链路「保存统一 fetch POST /api/save-file」已过期——canonical 工程文件现在必须走 `/api/canonical-transaction`（save-file 409 拦截）；其 P6「编辑器四段割裂」所述的多页面拼装正是由本上下文的页面组合根承载。
- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md)：§3.5 的骨骼方向配置校验告警（SkeletonAssetValidator warnings）经本上下文的 `/api/skeleton-asset-transaction` 保存链路随保存返回。

<!-- AUTO-INVENTORY:START -->
### 模块清单（39 个，11,804 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [CanonicalDocumentModel.js](file:///D:/yijian18-engine/editor/CanonicalDocumentModel.js) | 157 | CanonicalDocumentModel | patch, patchMany, replaceWorkingCopy, undo, redo, commitSnapshot, discardWorkingCopy, getCandidate … | 单一打开项目的 canonical 编辑状态；所有编辑器共享 path patch 与历史 |
| [CanonicalDocumentService.js](file:///D:/yijian18-engine/editor/CanonicalDocumentService.js) | 66 | CanonicalDocumentService | openProject, getProject, requireProject, patch, patchMany, undo, redo, commit … | 由编辑器组合根创建；按项目 URI 保证同一时刻只有一个 CanonicalDocumentModel |
| [CanonicalEditorSession.js](file:///D:/yijian18-engine/editor/CanonicalEditorSession.js) | 92 | CanonicalEditorSession | model, getValue, describe, patch, patchMany, replace, remove, undo … | 配置/场景编辑器共享绑定 |
| [CanonicalTransactionClient.js](file:///D:/yijian18-engine/editor/CanonicalTransactionClient.js) | 61 |  |  | 项目内 canonical 资源目录 |
| [EditorDataManager.js](file:///D:/yijian18-engine/editor/EditorDataManager.js) | 917 | EditorDataManager | init, getAllGames, getBuiltinGames, getCustomGames, loadCustomGames, saveCustomGames, createGame, updateGame … | EditorDataManager - 游戏编辑器数据管理器 |
| [EditorInteraction.js](file:///D:/yijian18-engine/editor/EditorInteraction.js) | 326 | GameEditor<EditorInteractionScene> |  | 仅协调 DOM 交互和编辑器模块；canonical 持久化始终委托 command service |
| [EditorInteractionBase.js](file:///D:/yijian18-engine/editor/EditorInteractionBase.js) | 419 | EditorInteractionBase |  | 在任何项目异步加载前同步推进共享图集活动上下文，封闭 A→B→A 迟到回调窗口 |
| [EditorInteractionScene.js](file:///D:/yijian18-engine/editor/EditorInteractionScene.js) | 949 | EditorInteractionScene<EditorInteractionBase> |  | 场景列表变化后同步已打开的事件/触发器控件 |
| [EditorShared.js](file:///D:/yijian18-engine/editor/EditorShared.js) | 629 | EditorPageContext | init, setCurrentGame, getSceneDocuments, getPlacementOptions, getGameId, getGameName, withGameParams | EditorShared - 编辑器多页面共享模块 |
| [game-list.html](file:///D:/yijian18-engine/editor/game-list.html) | — |  |  | 网页入口页面 |
| [index.html](file:///D:/yijian18-engine/editor/index.html) | — |  |  | 网页入口页面 |
| [SchemaFieldEditor.js](file:///D:/yijian18-engine/editor/SchemaFieldEditor.js) | 278 | SchemaFieldEditor | getValue, describe, patch, patchMany, setNull, remove, append, move … | 从运行时 ContentValidator 的同一 schema registry 生成无损字段模型 |
| [system-editor.html](file:///D:/yijian18-engine/editor/system-editor.html) | — |  |  | 网页入口页面 |
| [SystemEditor.js](file:///D:/yijian18-engine/editor/SystemEditor.js) | 716 | SystemEditor | init | SystemEditor - 系统编辑器 |
| [SanguoZhangjiaoContentPolicy.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/SanguoZhangjiaoContentPolicy.js) | 105 |  |  | canonical 场景 ID |
| [CanonicalSceneAdapters.js](file:///D:/yijian18-engine/src/core/scene/CanonicalSceneAdapters.js) | 133 | FetchDiskSceneAdapter, LocalStorageSceneCacheAdapter, MemorySceneCacheAdapter | readProject, readSceneOrder, readScene, get, keys, set, delete, markIneligible | 基于 fetch 的只读磁盘适配器；响应正文留给 CanonicalCandidatePipeline 解析 |
| [CanonicalSceneRepository.js](file:///D:/yijian18-engine/src/core/scene/CanonicalSceneRepository.js) | 415 | CanonicalSceneRepositorySnapshot, CanonicalSceneRepository | has, hasRecord, getScene, getRecord, forget, getProvenance, snapshot, forgetScene … | has 表示 ID 属于当前磁盘 closure，不代表正文已经读取 |
| [CanonicalSceneValidation.js](file:///D:/yijian18-engine/src/core/scene/CanonicalSceneValidation.js) | 165 | CanonicalSceneValidator | validateProject, validateSceneOrder, validateScene | 为场景仓库提供统一 parse/schema/canonicalize 管线与跨文档约束 |
| [CandidateRuleValidator.js](file:///D:/yijian18-engine/src/core/validation/CandidateRuleValidator.js) | 782 | CandidateRuleValidator | validateSchema, validateReferences, validateBusinessRules | 完整候选的 schema/reference/business-rule 聚合器 |
| [CanonicalCandidatePipeline.js](file:///D:/yijian18-engine/src/core/validation/CanonicalCandidatePipeline.js) | 245 | CanonicalCandidatePipeline | createBlankTemplate, processToSnapshot, process | Canonical 候选固定管线 |
| [ContentOperationResult.js](file:///D:/yijian18-engine/src/core/validation/ContentOperationResult.js) | 108 |  |  |  |
| [ContentSchemas.js](file:///D:/yijian18-engine/src/core/validation/ContentSchemas.js) | 498 |  | validate | 内容配置 Schema 定义 |
| [ContentValidator.js](file:///D:/yijian18-engine/src/core/validation/ContentValidator.js) | 571 | ContentValidator | registerSchema, registerSchemas, getSchema, parseJson, validate, validateList, validateVersion, applyDefaults … | 内容配置校验器 |
| [index.js](file:///D:/yijian18-engine/src/core/validation/index.js) | 65 |  |  | core/validation/index.js |
| [SharedAtlasCatalogValidator.js](file:///D:/yijian18-engine/src/core/validation/SharedAtlasCatalogValidator.js) | 168 |  |  | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [ValidationError.js](file:///D:/yijian18-engine/src/core/validation/ValidationError.js) | 169 |  |  | 统一校验错误结构 |
| [AtomicDiskAdapter.js](file:///D:/yijian18-engine/src/dev/AtomicDiskAdapter.js) | 346 | AtomicDiskAdapter | initialize, commit, commitPrepared | Node/Vite 开发宿主的 canonical 磁盘事务适配器 |
| [ContentEncodingGuard.js](file:///D:/yijian18-engine/src/dev/ContentEncodingGuard.js) | 65 |  |  | ContentEncodingGuard - 内容文本写入前的乱码防线（2026-11-24） |
| [ContentExtensionGate.js](file:///D:/yijian18-engine/src/dev/ContentExtensionGate.js) | 110 | ContentExtensionGate | captureJavaScriptSnapshot, inspect, verifyRestart | 为 schema/capability/ActionDescriptor 已可表达的内容变更提供 JSON-only 门禁 |
| [EditorFileApiPlugin.js](file:///D:/yijian18-engine/src/dev/EditorFileApiPlugin.js) | 720 |  |  | 合并后的 canonical project → 主文件内容（剥离分片字段，保留 shards 声明） |
| [JavaScriptAuditGate.js](file:///D:/yijian18-engine/src/dev/JavaScriptAuditGate.js) | 419 |  |  | 引擎平台基础设施判定 |
| [LibraryItemImageTransaction.js](file:///D:/yijian18-engine/src/dev/LibraryItemImageTransaction.js) | 219 |  |  | 在同一次磁盘事务中提交 library、Asset Manifest 与可选 PNG 导入 |
| [SceneAudioAssetTransaction.js](file:///D:/yijian18-engine/src/dev/SceneAudioAssetTransaction.js) | 232 |  |  | 音频登记事务 |
| [SceneImageAssetTransaction.js](file:///D:/yijian18-engine/src/dev/SceneImageAssetTransaction.js) | 201 |  |  | 「导入即登记」事务 |
| [sharedAtlasTransaction.js](file:///D:/yijian18-engine/src/dev/sharedAtlasTransaction.js) | 435 |  |  | 准备共享图集 catalog + Manifest 的原子 change set；不写磁盘 |
| [SkeletonAssetTransaction.js](file:///D:/yijian18-engine/src/dev/SkeletonAssetTransaction.js) | 255 |  |  | 骨骼资产「保存即登记」事务 |
| [SkeletonBindService.js](file:///D:/yijian18-engine/src/dev/SkeletonBindService.js) | 289 |  |  | SkeletonBindService.js —— 骨骼动画编辑器「🧷 绑骨」的服务端内核 |
| [SkeletonSpineExporter.js](file:///D:/yijian18-engine/src/dev/SkeletonSpineExporter.js) | 447 |  |  | SkeletonSpineExporter.js - 骨骼资产导出为 Spine JSON（3.8 格式）+ 图集描述 |
| [VersionHtmlPlugin.js](file:///D:/yijian18-engine/src/dev/VersionHtmlPlugin.js) | 32 |  |  | 版本号唯一来源 |

### 代码依赖（按 import 计数）

- 上游：「场景编辑器」(12)、「引擎内核与注册表」(10)、「内容库编辑器」(8)、「大地图与行军」(7)、「UI 框架」(6)、「任务、触发、教程与对话」(3)、「任务、触发与教程编排编辑器」(3)、「对话编辑器」(3)、「资源与清单」(2)、「动画与骨骼」(2)、「物品、背包与掉落」(1)、「表现配置、特效与音频」(1)、「研发工具」(1)、「输入与平台适配」(1)
- 下游：「引擎内核与注册表」(11)、「场景编辑器」(5)、「大地图与行军」(4)、「研发工具」(3)、「资源与清单」(2)、「表现配置、特效与音频」(2)、「UI 框架」(2)、「任务、触发与教程编排编辑器」(2)、「世界、地形与移动」(1)、「动画与骨骼」(1)、「命令、事务与事件总线」(1)、「物品、背包与掉落」(1)、「内容库编辑器」(1)、「三国张角剧情场景流程」(1)

### 事件字面量（启发式提取）

- 发布：无
- 监听：`add`、`close`、`data`、`end`
<!-- AUTO-INVENTORY:END -->
