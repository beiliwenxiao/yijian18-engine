# 场景编辑器（editor.scene）

> 层：编辑器层｜场景数据（图层、形状、放置物、事件绑定）的可视化编辑与保存链路：画布复用游戏渲染实现做到所见即运行时所得，写盘统一经 canonical 校验与文件事务

## 1. 领域定义

本上下文回答三个问题：策划如何在一张画布上摆出场景数据的全部内容（地形形状、图片、装饰、放置物、逻辑对象、空间触发绑定、剧情路径）；画布上的每个标记与游戏运行时的渲染、碰撞、交互如何对应；编辑结果如何安全地写回分片工程文件。它是「世界、地形与移动」的创作侧——那边消费场景数据，这边生产场景数据。

**负责**

- 编辑宿主：[SceneEditor](file:///d:/yijian18-engine/editor/SceneEditor.js#L86-L200) 聚合六个子模块（图层、历史、事件筛选、UI、画布、交互）与资源模块，持有唯一的场景文档 `sceneData`。
- 画布渲染：[SceneEditorCanvas](file:///d:/yijian18-engine/editor/SceneEditorCanvas.js#L34-L43) 复用游戏的 ShapeRenderer、ZoneFXRenderer、SwayFXRenderer 绘制形状与特效；逻辑对象（触发器、放置物、锚点等）用编辑期标记绘制。
- 保存链路：[EditorSceneCommandService](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L207-L227) 是六类场景命令的唯一提交链——候选整体校验后组装文件变更，经 editor.infra 的事务客户端写盘。
- 加载与导出：[SceneDataLoader](file:///d:/yijian18-engine/editor/SceneDataLoader.js#L92-L97) 提供 legacy 预设基底与共享图集/图片配置缓存；[SceneDataExporter](file:///d:/yijian18-engine/editor/SceneDataExporter.js#L40-L45) 从旧预设生成可编辑数据并支持文件下载。
- 资产：[SceneEditorAssets](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L62-L91) 导入图片并登记 Manifest、维护共享图集草稿、解析内容库放置物预览、资产审计。
- 辅助模块：图层管理（SceneEditorLayers）、撤销/重做（SceneEditorHistory）、事件筛选（SceneEditorEventFilter）、音频面板（[AudioAssetPanel](file:///d:/yijian18-engine/editor/AudioAssetPanel.js#L55-L74)）。

**不负责**

- 触发器、任务、教程定义本身的编辑归「任务、触发与教程编排编辑器」：本编辑器只摆放空间绑定并经事件筛选条跳转定义。
- 内容库定义的主编辑器归「内容库编辑器」；本编辑器承载单条定义的快捷编辑（[showContentDefinitionEditor](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L2518-L2518)），保存仍走同一 canonical 会话。
- 规范文档模型、编辑会话、事务客户端与文件 API 归「编辑器基础设施」。
- 大地图编辑器归「大地图与行军」；本编辑器只消费世界索引作只读投影（场景位置、九宫格邻居、派生底色）。
- 运行时对场景数据的解释（地形分拣、放置生成）归「世界、地形与移动」。

**上游与下游**

- 代码上游：editor.infra（页面上下文与事务）、presentation（特效渲染器与表现规格）、world.scene（对象选择器、覆盖合并）、narrative（触发器目录与任务编译）、world.map（世界索引）、engine.kernel（分片工程）。
- 下游：editor.infra 的页面装配 import 本上下文组件；world.map 的大地图编辑器也复用本上下文。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 场景数据 | 一个场景的编辑器文档：顶层是图层数组与元信息（与 31-world.scene 的定义一致） | [SceneEditor.sceneData](file:///d:/yijian18-engine/editor/SceneEditor.js#L118-L127) | `assets/scenes/<场景id>.json` |
| 逻辑对象 | region/spawn/portal/npc/anchor/roadSegment/trigger/buffZone 等编辑期标记，运行时由系统实例化而非直接绘制 | [_renderLogicObject](file:///d:/yijian18-engine/editor/SceneEditorCanvas.js#L762-L763) | 图层对象 |
| 空间绑定 | 图层中 `type:'trigger'` 的对象：场景位置与 Trigger 定义（triggerId）的连接点 | [rebuild](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js#L124-L173) | 图层对象 |
| 放置物（ref） | `type:'ref'` 的对象，只存 kind/ref/x/y/group，明细在内容库定义 | [_addContentPlacement](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L1436-L1472) | 图层对象 |
| 编辑器专用状态 | 对象上的 `editor` 命名空间（visible/locked），只影响编辑器交互，不参与运行时对象语义 | [setObjectEditorState](file:///d:/yijian18-engine/editor/SceneEditorLayers.js#L71-L77) | 场景对象的 `editor` 字段 |
| 共享图集草稿 | 共享图集编辑的内存态，按项目路径分区；磁盘提交成功前不替换权威缓存，完整定义不注入场景正文 | [SceneEditor.sharedAtlasDrafts](file:///d:/yijian18-engine/editor/SceneEditor.js#L136-L142) | 编辑器内存态 |
| 候选（candidate） | documentService 的共享工作副本；感知 schema 的编辑器直接改它，只上报受影响根路径，保存前仍整体校验 | [_prepare](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L244-L258) | editor.infra 内存态 |
| 事件筛选 | 按 Trigger/绑定过滤画布可见对象；聚焦模式解析动作 selector 的关联闭包并压暗或隔离无关对象 | [_recomputeProjection](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js#L376-L434) | 编辑器状态，不写场景 JSON |
| 聚焦闭包 | 参与某流程的对象集合：binding 目标加 do[] 动作 selector 递归解析 | [_resolveRelatedObjects](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js#L521-L542) | 编辑器状态 |
| 任务分组投影 | 步骤 target 事实等于 Trigger do[] 提交的 definitionId 时，把 Trigger 归属任务步骤 | [_rebuildQuestGroups](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js#L441-L504) | 编辑器状态 |
| 世界位置投影 | 当前场景在大地图中的 region/row/col 只读投影，不进 sceneData、历史与保存 | [setWorldMapLocation](file:///d:/yijian18-engine/editor/SceneEditor.js#L320-L341) | 编辑器只读 |
| 大地图底色 | region.backgroundImage 本格裁剪的伪图层；显隐开关写入 sceneData 并随场景保存（运行时同样生效） | [setWorldMapBase](file:///d:/yijian18-engine/editor/SceneEditor.js#L348-L371) | 场景数据 `worldMapBase` |
| legacy 预设 | scene-presets.json 描述的旧场景基底（序章至第六幕），只兜底没有 canonical 文档的场景 | [loadScene](file:///d:/yijian18-engine/editor/SceneDataLoader.js#L159-L181) | `editor/config/*.json` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 场景文档 | SceneEditor（sceneData） | canonical 加载/导入无损：defaults、图层规范化与图片合并只作用于新建空白草稿；历史快照与保存都作用于同一份文档 | [loadScene](file:///d:/yijian18-engine/editor/SceneEditor.js#L622-L656) |
| 编辑器历史 | SceneEditorHistory | 撤销/重做以整个 sceneData 的 JSON 串为快照；新动作清空 redo 栈；上限默认 50；保存必须由持久化处理器确认磁盘提交才算成功 | [saveHistory](file:///d:/yijian18-engine/editor/SceneEditorHistory.js#L37-L42)、[save](file:///d:/yijian18-engine/editor/SceneEditorHistory.js#L91-L148) |
| 图层集合 | SceneEditorLayers | 标准四层只在空白草稿补齐；对象可编辑 = 图层可见未锁且未被筛选隐藏；批量深度排序以隐藏/锁定对象为固定锚点，绝不跨越改写它们 | [normalizeLayers](file:///d:/yijian18-engine/editor/SceneEditorLayers.js#L633-L675)、[batchSetDepth](file:///d:/yijian18-engine/editor/SceneEditorLayers.js#L272-L336) |
| 事件筛选状态 | SceneEditorEventFilter | 筛选状态不进场景数据与历史，切场景/撤销后重建；临时隐藏与 canonical enabled=false 拥有最终显隐优先级，闭包与背景层不得重新加入 | [reset](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js#L110-L122)、[_recomputeProjection](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js#L376-L434) |
| 共享图集草稿 | SceneEditor | 草稿按项目路径分区，项目切换递增 epoch 使迟到回调失效；图片缓存无项目命名空间，真实切换时必须清空 | [activateSharedAtlasProject](file:///d:/yijian18-engine/editor/SceneEditor.js#L720-L742) |
| 场景命令 | EditorSceneCommandService | 同一 projectPath 的命令串行排队；先整体校验后写盘，写盘成功才提交内存，内存提交失败回退磁盘快照重建并降级告警 | [execute](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L236-L243)、[_execute](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L378-L433) |
| 音频资产 | AudioAssetPanel | 登记/改名/轨道切换走 `/api/scene-audio-asset-transaction` 事务；改名级联场景 audio.bgm、audio.events、触发器 playSound/playBgm 三处引用 | [_renameReferences](file:///d:/yijian18-engine/editor/AudioAssetPanel.js#L532-L579) |

## 4. 领域事件与命令

### 发布的领域事件

编辑器内部不用触发器事件，事实通过回调与浏览器事件传递：

| 通道 | 语义 | 位置 |
|---|---|---|
| `onSceneChange(sceneData)` | 保存正文，宿主必须返回 `{ok, committed}` | [SceneEditorHistory.save](file:///d:/yijian18-engine/editor/SceneEditorHistory.js#L91-L148) |
| `onSceneMetaChange(meta)` | 名称/重命名等元数据事务（正文与 `_scene_order.json` 必须同事务） | [handleSceneMetaChange](file:///d:/yijian18-engine/editor/scene-workflow.html#L378-L381) |
| `editor-canonical-committed` CustomEvent | 磁盘提交后的通知（缓存/HMR 同步消费） | [EditorShared.js](file:///d:/yijian18-engine/editor/EditorShared.js#L482-L482) |

### 消费的领域事件

没有。宿主通过构造参数注入数据读取器（getProjectDefinitions、getContentLibrary 等）与持久化回调。

### 对外命令与入口方法

| 入口 | 方法 | 说明 |
|---|---|---|
| 六类场景命令（EditorSceneCommandService） | `create`、`update`、`rename`、`delete`、`import`、`save` | 全部汇入 [execute](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L236-L243) 串行队列 |
| 整体校验 | `EditorCanonicalCandidateValidator.validateAndCanonicalize` | project schema、sceneOrder、scenes closure、场景 schema、世界索引、配置消费聚合 | 
| 加载 | `SceneDataLoader.loadScene`、`createEmptyScene`；页面按磁盘 canonical → committed 快照 → legacy 预设三层回退合并 | [loadRenderableSceneDocument](file:///d:/yijian18-engine/editor/scene-workflow.html#L654-L693) |
| 保存辅助 | `SceneEditorHistory.exportJSON`/`importJSON`；`SceneDataExporter.downloadScene` | 纯序列化导出，不清理不舍入 |
| 资产 | `SceneEditorAssets.addImageAsset`、`saveImages`、`syncSceneImageAssetsToManifest`、`runAssetAudit` | 导入即登记 Manifest；保存前兜底同步未登记条目 |
| 音频 | `AudioAssetPanel.scanDisk`/`registerDisk`/`setKind`/`saveEventMapping` | 事件音效映射写工程 `audio.events` |
| 图层 | `SceneEditorLayers.addLayer`/`deleteLayer`/`moveLayerUp`/`moveSelectedObjectToActiveLayer`/`batchOffset`/`deduplicateObjects` | 全部走历史快照 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| world.scene | 创作 | 产出场景数据；编辑器热同步经区块热替换与放置点重建更新运行中的场景（见 31-world.scene 第 6 节）。编辑器也 import 其对象选择器、覆盖合并与放置实例上限 |
| editor.infra | 上游 / 下游 | 页面上下文、canonical 文档模型、编辑会话与事务客户端来自对方；对方的页面装配又 import 本上下文的组件（双向但职责不重叠） |
| world.map | 上游 / 下游 | 场景编辑器读 ProjectWorldIndex 定位大地图格、算九宫格邻居并裁剪派生底色；大地图编辑器复用本上下文的画布与交互 |
| presentation | 上游 / 下游 | 画布复用 ZoneFXRenderer/SwayFXRenderer/ShapeRenderer（所见即运行时）；PresentationProfile 决定编辑器默认分辨率与网格尺寸 |
| narrative | 上游 / 下游 | 触发器目录摘要与 QuestRuntime 编译出的虚拟触发器投影进事件筛选条（[trg_task.* 编译触发器](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js#L181-L202)） |
| engine.kernel | 上游 / 下游 | 分片工程路由 splitShardedProject、CanonicalSceneValidator、AtlasRegistry、ProjectWorldIndex |
| editor.library | 上游 / 下游 | 放置物预览按内容库定义解析；内容库在他处提交后清空本编辑器缓存并刷新预览（[invalidateContentLibrary](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L608-L608)） |
| editor.quest | 上游 / 下游 | scene-workflow 页签承载对方的 TriggerEditor/BehaviorEditor |
| combat、items、asset、render | 上游 | ref 面板的战役流程校验、放置物按物品/敌人定义与图集清单解析预览 |

## 6. 数据契约

### 定义（场景文件与保存链路）

```
game.project.json
  scenes: [{ id, name, width, height, worldMap, previewOnly, productionState }]   保留字段，不拆分片
assets/scenes/_scene_order.json
  { order: [场景id], scenes: { 场景id: { name, type } } }                          与场景正文同事务更新
assets/scenes/<场景id>.json
  id/name/width/height/backgroundColor、layers[]、paths、terrain、imageAssets、
  audio { bgm, fadeIn }、worldMapBase { visible }、gameplay { battleId, battleFlow }
  对象类型：shape、image、fill、deco、slice、ref、spawn、trigger、region、portal、
            npc、anchor、roadSegment、buffZone、effectZone、ellipse、circle
```

保存链路（save 命令为例）：

```
画布/属性面板/拖放 → sceneData（每次操作压入历史快照）
  保存按钮 → SceneEditorHistory.save → onSceneChange（scene-workflow.html）
  → EditorSceneCommandService.save：候选整体校验（含地形三态互斥规范化
    enforceTerrainFlagMutex）→ _changesFor 组装文件变更
    （分片主文件 + _scene_order.json + assets/scenes/<id>.json，按 shards 声明路由）
  → commitCanonicalChanges（editor.infra 文件事务）→ documentService.commit
  → 缓存适配器同步（失败降级为 committed-with-degradation）→ notifier 通知
```

- 校验聚合在 [validateAndCanonicalize](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L147-L203)：project schema、sceneOrder 与 scenes 的 ID 闭包、逐场景 schema、ProjectWorldIndex 世界索引、配置消费证明；任何一步失败整体拒绝，磁盘不写。
- 删除与重命名是引用安全操作：删除前全工程查找引用（[findReferences](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L84-L102)），重命名按已登记的场景引用字段级联改写（[rewriteReferences](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L66-L82)）。
- 共享图集与图片配置独立于场景正文：图集走 atlas 事务（editor.infra），图片配置经 `/api/save-file` 写 `editor/config/images.json`（[saveImages](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L3423-L3443)）；场景模板是非 canonical 文件，同样走 `/api/save-file`（[saveTemplatesToFile](file:///d:/yijian18-engine/editor/scene-workflow.html#L261-L288)）。

### 运行时状态

没有。编辑器的候选、草稿、历史与筛选状态都是内存态；`editor` 对象命名空间随场景落盘但不参与运行时语义。

### 创作文档

sceneData 即创作文档。画布与游戏共用同一份数据与渲染实现：shape 的 fx/摆动声明、剧情路径、任务门角标在编辑器画布上所见即运行时（[共用渲染器](file:///d:/yijian18-engine/editor/SceneEditorCanvas.js#L19-L24)）；唯一已知例外是物品光晕与夜色蒙版不预览（见 item-glow-light-design.md 5.3 节）。

## 7. 扩展点

新增一类场景对象（逻辑对象）：

1. [SceneEditorAssets._addLogicObject](file:///d:/yijian18-engine/editor/SceneEditorAssets.js#L1254-L1428) 增加 kind 分支（初始字段）并放入逻辑层 `layer_logic`。
2. [SceneEditorCanvas._renderObject](file:///d:/yijian18-engine/editor/SceneEditorCanvas.js#L547-L599) 分派新类型，在 `_renderLogicObject` 画标记。
3. [SceneEditorInteraction.getObjectAt](file:///d:/yijian18-engine/editor/SceneEditorInteraction.js#L69-L157) 增加命中检测分支。
4. SceneEditorUI.updateObjectProperties 增加 `_buildXxxProperties` 属性面板分支。
5. 需要进入运行时投影的，按 31-world.scene 第 7 节在 LoadedChunk 分拣与消费侧同步扩展。

新增一类 ref 放置物 kind：画布标记颜色/图标登记在 [_renderRefObject](file:///d:/yijian18-engine/editor/SceneEditorCanvas.js#L606-L616)，运行时注册表按 31-world.scene 第 7 节的 REGISTRY_KEYS 链路登记。

新增 shape 特效或摆动预设：在 presentation 侧 `ZoneFXPresets.register` / SwayFX 注册表登记；编辑器表单按 schema 自动出现（[_buildShapeProperties](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L3401-L3460)），无需改编辑器代码。

新增编辑器入口：scene-workflow.html 已承载「场景编辑 / 事件触发器 / 行为编辑器」三个页签（[tabs](file:///d:/yijian18-engine/editor/scene-workflow.html#L91-L97)）与「按钮写法/物体写法」弹层，新工具挂 tab 或 tab-extra。

校验扩展：场景 schema 在 editor.infra 的 CanonicalSceneValidator；场景聚合规则在本上下文的 EditorCanonicalCandidateValidator；运行时语义校验（引用闭合）在 GameLoader。

## 8. 不变式与红线

- canonical 加载与导入无损：对已存在的场景文档不做 defaults 合并、图层规范化或旧类型迁移（[_migrateShapes](file:///d:/yijian18-engine/editor/SceneEditor.js#L887-L887) 与 mergeDecorationsToLayer 是留存的兼容工具，仓库内无调用点）。
- 保存以磁盘确认为准：持久化处理器返回 `ok && committed` 之外一律视为失败并保留错误码，不静默吞错（[SceneEditorHistory.save](file:///d:/yijian18-engine/editor/SceneEditorHistory.js#L106-L148)）。
- 同一 projectPath 的命令串行执行；名称等元数据事务与正文保存互斥（提交期间禁用保存按钮）。
- 地形三态互斥（climbable > collide > walkable）在保存时兜底强制，编辑期 UI 已互斥（[enforceTerrainFlagMutex](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L122-L133)）。
- 场景 ID 必须是安全稳定 ID；重命名级联改写全部登记引用，删除前有残留引用即拒绝。
- 共享图集草稿与 SceneDataLoader 权威缓存隔离；完整图集定义不注入场景正文（[getAtlasRegistry](file:///d:/yijian18-engine/editor/SceneEditor.js#L796-L812)）。
- 事件筛选与隐藏标记不改变数据：筛选状态不入场景 JSON，对象 `editor` 命名空间只服务编辑器交互。
- 稳定 imageId 贯穿：图片导入即登记 Manifest，保存前 syncSceneImageAssetsToManifest 兜底，保证保存的场景不引用运行时解析不到的图片。
- 历史快照是整个 sceneData 的 JSON 串，大场景下每次操作都有一次全量序列化成本——不要在高频路径（如逐帧拖拽）内调用 saveHistory，拖拽类交互在结束帧压栈。
- 画布上的逻辑标记是编辑期可视化，运行时不绘制；不要让编辑器标记字段泄漏成运行时语义。

## 9. 相关规格与规则文档

- [scene-path-library-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-path-library-design.md)：第 3 节定义剧情路径的编辑器三件套（场景信息面板 [updateScenePathsPanel](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L461-L461)、画布折线、交互顶点编辑），点序即行进序。
- [scene-visual-fx-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-visual-fx-design.md)：第 3 节 SceneEditorUI 的 fx 预设表单（schema 驱动、参数偏离默认值才落盘）、第 4 节画布痕迹预览（李萨如虚拟行走点）、第 5 节摆动预览共用渲染器；编辑器画布永远走 Canvas2D 实现（第 8.2 节）。
- [air-aim-jump-design.md](file:///d:/yijian18-engine/.trae/rules-archive/air-aim-jump-design.md)：第 0 节 jumpBlock 数据链——shape 面板「可碰撞」下的「可阻挡跳跃」勾选（[SceneEditorUI.js](file:///d:/yijian18-engine/editor/SceneEditorUI.js#L3393-L3399) 的三态互斥勾选组）。
- [npc-patrol-boss-wolf-design.md](file:///d:/yijian18-engine/.trae/rules-archive/npc-patrol-boss-wolf-design.md)：第 5.2 节编辑器 AI 区块——enemy ref 面板的警戒/追击/回家输入与巡逻路线（复用多边形顶点机制，开放路径）。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：第 12.4 节场景编辑器 army 类别——army placement 属性面板与画布整队标记（[headcount 示意圈](file:///d:/yijian18-engine/editor/SceneEditorCanvas.js#L705-L723)）。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 5.3 节明确编辑器画布不渲染光晕与夜色蒙版，实际效果须进游戏确认。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「领域模型文档」是本套文档的维护约定；「美术资源」要求稳定 imageId 贯穿（本上下文的导入与兜底同步即是落地面）；「Canvas 2D 离屏缓存禁忌」约束画布热路径。
- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：第 3.6 节任务编辑器落在 scene-workflow 页签体系，事件筛选条的任务分组投影按其编译契约（trg_${questId}_event_${stepId}）反查。



<!-- AUTO-INVENTORY:START -->
### 模块清单（13 个，17,202 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AudioAssetPanel.js](file:///d:/yijian18-engine/editor/AudioAssetPanel.js) | 583 | AudioAssetPanel | getAudioAssetOptions, render, setKind, scanDisk, registerDisk, renderEventMapping, saveEventMapping | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [EditorSceneCommandService.js](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js) | 477 | EditorCanonicalCandidateValidator, EditorSceneCommandService | validateAndCanonicalize, create, update, rename, delete, import, save, execute | 项目写入统一入口 |
| [scene-workflow.html](file:///d:/yijian18-engine/editor/scene-workflow.html) | — |  |  | 网页入口页面 |
| [SceneDataExporter.js](file:///d:/yijian18-engine/editor/SceneDataExporter.js) | 373 | SceneDataExporter | exportPrologueScene, exportToJSON, downloadScene | SceneDataExporter - 场景数据导出工具 |
| [SceneDataLoader.js](file:///d:/yijian18-engine/editor/SceneDataLoader.js) | 656 | SceneDataLoader | getGlobalAtlases, loadScene1Terrain, getPresetScenes, loadScene, createEmptyScene, loadAct1Scene, loadAct2Scene, loadAct3Scene … | SceneDataLoader - 场景数据加载器 |
| [SceneEditor.js](file:///d:/yijian18-engine/editor/SceneEditor.js) | 947 | SceneEditor | getProjectDefinitions, getProjectQuests, getProjectTriggers, getProjectTutorials, getProjectTrigger, getTriggerSummary, refreshTriggerReferences, getBattleDefinitions … | SceneEditor - 场景编辑器主入口 |
| [SceneEditorAssets.js](file:///d:/yijian18-engine/editor/SceneEditorAssets.js) | 4234 | SceneEditorAssets | syncSceneImageAssetsToManifest, getItemTypeOptions, getManifestImageOptions, getManifestImageEntry, isContentDefinitionIdAvailable, discardContentDefinition, resolvePlacementVisual, loadPlacementVisualImages … | 资源路径归一化 |
| [SceneEditorCanvas.js](file:///d:/yijian18-engine/editor/SceneEditorCanvas.js) | 2055 | SceneEditorCanvas | render | fx 预览共用渲染器实例（编辑器画布与游戏共用 ZoneFXPresets，所见即运行时所得） |
| [SceneEditorEventFilter.js](file:///d:/yijian18-engine/editor/SceneEditorEventFilter.js) | 935 | SceneEditorEventFilter | reset, rebuild, getState, getEvents, isFiltering, isObjectVisible, filterObjects, isObjectDimmed … | 纯背景层（地面/底图） |
| [SceneEditorHistory.js](file:///d:/yijian18-engine/editor/SceneEditorHistory.js) | 197 | SceneEditorHistory | setMaxSize, saveHistory, undo, redo, reset, save, exportJSON, importJSON … | SceneEditorHistory - 场景编辑器撤销/重做/导入导出模块 |
| [SceneEditorInteraction.js](file:///d:/yijian18-engine/editor/SceneEditorInteraction.js) | 1905 | SceneEditorInteraction | getLinkTargetKeys, getPreferredLinkTargetKey, matchesLinkTarget, screenToScene, getObjectAt, getSkillRangeWorldPoints, getRangeHandleAt, getPolygonWorldPoints … | SceneEditorInteraction - 场景编辑器交互模块 |
| [SceneEditorLayers.js](file:///d:/yijian18-engine/editor/SceneEditorLayers.js) | 726 | SceneEditorLayers | getObjectLayer, getObjectEditorState, isObjectEditorVisible, isObjectEditorLocked, isObjectVisible, isObjectVisibleFor, isObjectEditable, isObjectEditableFor … | SceneEditorLayers - 场景编辑器图层管理模块 |
| [SceneEditorUI.js](file:///d:/yijian18-engine/editor/SceneEditorUI.js) | 4114 | SceneEditorUI | initUI, refreshWorldMapLocation, refreshBattleFlowFields, refreshSceneAudioFields, auditionSceneBgm, updateScenePathsPanel, addScenePath, deleteScenePath … | 支持「数量」批量刷出的 placement 类型 |

### 代码依赖（按 import 计数）

- 上游：「编辑器基础设施」(5)、「表现配置、特效与音频」(5)、「世界、地形与移动」(5)、「任务、触发、教程与对话」(3)、「大地图与行军」(2)、「引擎内核与注册表」(2)、「战斗与技能」(2)、「内容库编辑器」(2)、「渲染」(2)、「资源与清单」(1)、「建设与城镇治理」(1)、「任务、触发与教程编排编辑器」(1)
- 下游：「编辑器基础设施」(12)、「大地图与行军」(2)
<!-- AUTO-INVENTORY:END -->
