# 编辑器基础设施（editor.infra）

> 层：编辑器层｜规范文档模型、编辑会话与事务客户端、内容校验、编辑器文件接口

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
### 模块清单（38 个，11,738 行）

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
| [SanguoZhangjiaoContentPolicy.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/config/SanguoZhangjiaoContentPolicy.js) | 100 |  |  | canonical 场景 ID |
| [CanonicalSceneAdapters.js](file:///D:/yijian18-engine/src/core/scene/CanonicalSceneAdapters.js) | 133 | FetchDiskSceneAdapter, LocalStorageSceneCacheAdapter, MemorySceneCacheAdapter | readProject, readSceneOrder, readScene, get, keys, set, delete, markIneligible | 基于 fetch 的只读磁盘适配器；响应正文留给 CanonicalCandidatePipeline 解析 |
| [CanonicalSceneRepository.js](file:///D:/yijian18-engine/src/core/scene/CanonicalSceneRepository.js) | 415 | CanonicalSceneRepositorySnapshot, CanonicalSceneRepository | has, hasRecord, getScene, getRecord, forget, getProvenance, snapshot, forgetScene … | has 表示 ID 属于当前磁盘 closure，不代表正文已经读取 |
| [CanonicalSceneValidation.js](file:///D:/yijian18-engine/src/core/scene/CanonicalSceneValidation.js) | 165 | CanonicalSceneValidator | validateProject, validateSceneOrder, validateScene | 为场景仓库提供统一 parse/schema/canonicalize 管线与跨文档约束 |
| [CandidateRuleValidator.js](file:///D:/yijian18-engine/src/core/validation/CandidateRuleValidator.js) | 782 | CandidateRuleValidator | validateSchema, validateReferences, validateBusinessRules | 完整候选的 schema/reference/business-rule 聚合器 |
| [CanonicalCandidatePipeline.js](file:///D:/yijian18-engine/src/core/validation/CanonicalCandidatePipeline.js) | 245 | CanonicalCandidatePipeline | createBlankTemplate, processToSnapshot, process | Canonical 候选固定管线 |
| [ContentOperationResult.js](file:///D:/yijian18-engine/src/core/validation/ContentOperationResult.js) | 108 |  |  |  |
| [ContentSchemas.js](file:///D:/yijian18-engine/src/core/validation/ContentSchemas.js) | 496 |  | validate | 内容配置 Schema 定义 |
| [ContentValidator.js](file:///D:/yijian18-engine/src/core/validation/ContentValidator.js) | 571 | ContentValidator | registerSchema, registerSchemas, getSchema, parseJson, validate, validateList, validateVersion, applyDefaults … | 内容配置校验器 |
| [index.js](file:///D:/yijian18-engine/src/core/validation/index.js) | 65 |  |  | core/validation/index.js |
| [SharedAtlasCatalogValidator.js](file:///D:/yijian18-engine/src/core/validation/SharedAtlasCatalogValidator.js) | 168 |  |  | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [ValidationError.js](file:///D:/yijian18-engine/src/core/validation/ValidationError.js) | 169 |  |  | 统一校验错误结构 |
| [AtomicDiskAdapter.js](file:///D:/yijian18-engine/src/dev/AtomicDiskAdapter.js) | 346 | AtomicDiskAdapter | initialize, commit, commitPrepared | Node/Vite 开发宿主的 canonical 磁盘事务适配器 |
| [ContentEncodingGuard.js](file:///D:/yijian18-engine/src/dev/ContentEncodingGuard.js) | 63 |  |  | ContentEncodingGuard - 内容文本写入前的乱码防线（2026-11-24） |
| [ContentExtensionGate.js](file:///D:/yijian18-engine/src/dev/ContentExtensionGate.js) | 110 | ContentExtensionGate | captureJavaScriptSnapshot, inspect, verifyRestart | 为 schema/capability/ActionDescriptor 已可表达的内容变更提供 JSON-only 门禁 |
| [EditorFileApiPlugin.js](file:///D:/yijian18-engine/src/dev/EditorFileApiPlugin.js) | 714 |  |  | 合并后的 canonical project → 主文件内容（剥离分片字段，保留 shards 声明） |
| [JavaScriptAuditGate.js](file:///D:/yijian18-engine/src/dev/JavaScriptAuditGate.js) | 419 |  |  | 引擎平台基础设施判定 |
| [LibraryItemImageTransaction.js](file:///D:/yijian18-engine/src/dev/LibraryItemImageTransaction.js) | 219 |  |  | 在同一次磁盘事务中提交 library、Asset Manifest 与可选 PNG 导入 |
| [SceneAudioAssetTransaction.js](file:///D:/yijian18-engine/src/dev/SceneAudioAssetTransaction.js) | 232 |  |  | 音频登记事务 |
| [SceneImageAssetTransaction.js](file:///D:/yijian18-engine/src/dev/SceneImageAssetTransaction.js) | 201 |  |  | 「导入即登记」事务 |
| [sharedAtlasTransaction.js](file:///D:/yijian18-engine/src/dev/sharedAtlasTransaction.js) | 435 |  |  | 准备共享图集 catalog + Manifest 的原子 change set；不写磁盘 |
| [SkeletonAssetTransaction.js](file:///D:/yijian18-engine/src/dev/SkeletonAssetTransaction.js) | 255 |  |  | 骨骼资产「保存即登记」事务 |
| [SkeletonBindService.js](file:///D:/yijian18-engine/src/dev/SkeletonBindService.js) | 289 |  |  | SkeletonBindService.js —— 骨骼动画编辑器「🧷 绑骨」的服务端内核 |
| [SkeletonSpineExporter.js](file:///D:/yijian18-engine/src/dev/SkeletonSpineExporter.js) | 428 |  |  | SkeletonSpineExporter.js - 骨骼资产导出为 Spine JSON（3.8 格式）+ 图集描述 |

### 代码依赖（按 import 计数）

- 上游：「场景编辑器」(12)、「引擎内核与注册表」(9)、「内容库编辑器」(8)、「大地图与行军」(7)、「UI 框架」(6)、「任务、触发、教程与对话」(3)、「任务、触发与教程编排编辑器」(3)、「对话编辑器」(3)、「资源与清单」(2)、「动画与骨骼」(2)、「物品、背包与掉落」(1)、「存档与快照」(1)、「表现配置、特效与音频」(1)、「研发工具」(1)、「输入与平台适配」(1)
- 下游：「引擎内核与注册表」(10)、「场景编辑器」(5)、「大地图与行军」(4)、「研发工具」(3)、「资源与清单」(2)、「表现配置、特效与音频」(2)、「UI 框架」(2)、「任务、触发与教程编排编辑器」(2)、「存档与快照」(1)、「世界、地形与移动」(1)、「动画与骨骼」(1)、「命令、事务与事件总线」(1)、「物品、背包与掉落」(1)、「内容库编辑器」(1)

### 事件字面量（启发式提取）

- 发布：无
- 监听：`add`、`close`、`data`、`end`
<!-- AUTO-INVENTORY:END -->
