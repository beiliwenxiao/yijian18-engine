# 场景编辑器（editor.scene）

> 层：编辑器层｜场景地形、图层、放置物与事件筛选的可视化编辑及场景数据导入导出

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
### 模块清单（13 个，16,861 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AudioAssetPanel.js](file:///D:/yijian18-engine/editor/AudioAssetPanel.js) | 583 | AudioAssetPanel | getAudioAssetOptions, render, setKind, scanDisk, registerDisk, renderEventMapping, saveEventMapping | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [EditorSceneCommandService.js](file:///D:/yijian18-engine/editor/EditorSceneCommandService.js) | 477 | EditorCanonicalCandidateValidator, EditorSceneCommandService | validateAndCanonicalize, create, update, rename, delete, import, save, execute | 项目写入统一入口 |
| [scene-workflow.html](file:///D:/yijian18-engine/editor/scene-workflow.html) | — |  |  | 网页入口页面 |
| [SceneDataExporter.js](file:///D:/yijian18-engine/editor/SceneDataExporter.js) | 373 | SceneDataExporter | exportPrologueScene, exportToJSON, downloadScene | SceneDataExporter - 场景数据导出工具 |
| [SceneDataLoader.js](file:///D:/yijian18-engine/editor/SceneDataLoader.js) | 656 | SceneDataLoader | getGlobalAtlases, loadScene1Terrain, getPresetScenes, loadScene, createEmptyScene, loadAct1Scene, loadAct2Scene, loadAct3Scene … | SceneDataLoader - 场景数据加载器 |
| [SceneEditor.js](file:///D:/yijian18-engine/editor/SceneEditor.js) | 947 | SceneEditor | getProjectDefinitions, getProjectQuests, getProjectTriggers, getProjectTutorials, getProjectTrigger, getTriggerSummary, refreshTriggerReferences, getBattleDefinitions … | SceneEditor - 场景编辑器主入口 |
| [SceneEditorAssets.js](file:///D:/yijian18-engine/editor/SceneEditorAssets.js) | 4186 | SceneEditorAssets | syncSceneImageAssetsToManifest, getItemTypeOptions, getManifestImageOptions, getManifestImageEntry, isContentDefinitionIdAvailable, discardContentDefinition, resolvePlacementVisual, loadPlacementVisualImages … | 资源路径归一化 |
| [SceneEditorCanvas.js](file:///D:/yijian18-engine/editor/SceneEditorCanvas.js) | 1977 | SceneEditorCanvas | render | fx 预览共用渲染器实例（编辑器画布与游戏共用 ZoneFXPresets，所见即运行时所得） |
| [SceneEditorEventFilter.js](file:///D:/yijian18-engine/editor/SceneEditorEventFilter.js) | 927 | SceneEditorEventFilter | reset, rebuild, getState, getEvents, isFiltering, isObjectVisible, filterObjects, isObjectDimmed … | 纯背景层（地面/底图） |
| [SceneEditorHistory.js](file:///D:/yijian18-engine/editor/SceneEditorHistory.js) | 197 | SceneEditorHistory | setMaxSize, saveHistory, undo, redo, reset, save, exportJSON, importJSON … | SceneEditorHistory - 场景编辑器撤销/重做/导入导出模块 |
| [SceneEditorInteraction.js](file:///D:/yijian18-engine/editor/SceneEditorInteraction.js) | 1896 | SceneEditorInteraction | getLinkTargetKeys, getPreferredLinkTargetKey, matchesLinkTarget, screenToScene, getObjectAt, getSkillRangeWorldPoints, getRangeHandleAt, getPolygonWorldPoints … | SceneEditorInteraction - 场景编辑器交互模块 |
| [SceneEditorLayers.js](file:///D:/yijian18-engine/editor/SceneEditorLayers.js) | 726 | SceneEditorLayers | getObjectLayer, getObjectEditorState, isObjectEditorVisible, isObjectEditorLocked, isObjectVisible, isObjectVisibleFor, isObjectEditable, isObjectEditableFor … | SceneEditorLayers - 场景编辑器图层管理模块 |
| [SceneEditorUI.js](file:///D:/yijian18-engine/editor/SceneEditorUI.js) | 3916 | SceneEditorUI | initUI, refreshWorldMapLocation, refreshBattleFlowFields, refreshSceneAudioFields, auditionSceneBgm, updateScenePathsPanel, addScenePath, deleteScenePath … | 支持「数量」批量刷出的 placement 类型 |

### 代码依赖（按 import 计数）

- 上游：「编辑器基础设施」(5)、「表现配置、特效与音频」(5)、「世界、地形与移动」(5)、「任务、触发、教程与对话」(3)、「大地图与行军」(2)、「引擎内核与注册表」(2)、「战斗与技能」(2)、「内容库编辑器」(2)、「渲染」(2)、「资源与清单」(1)、「任务、触发与教程编排编辑器」(1)
- 下游：「编辑器基础设施」(12)、「大地图与行军」(2)
<!-- AUTO-INVENTORY:END -->
