# 内容库编辑器（editor.library）

> 层：编辑器层｜内容库条目编辑（library 分片）、图片清单索引、图片与共享图集事务提交、切图与「物体写法」参考页

## 1. 领域定义

解决的问题是让策划在一个页面集中维护「内容库」——工程文档 `library` 分片下的全局定义。库与实例分离：场景对象只存 `{kind, ref: 库id}` 引用，明细都在库定义里。同时维护与定义绑定的图片事实：图片路径映射只存在于资产清单，替换图片（含导入 PNG）必须与 library、清单在同一次磁盘事务中提交。

**负责**

- 条目编辑：[LibraryEditor.js](file:///d:/yijian18-engine/editor/LibraryEditor.js#L35-L148) 的 `CATEGORIES` 提供 15 个编辑分类；「物品与装备」聚合 items+equipment、「NPC」聚合 npcs+enemies 两个 library 键（列表合并展示，数据不合并）。含类型筛选、新增模板、删除与缩略图列表。
- 战斗技能分类（combatSkills）是特例：数据源是 [config/skills.json](file:///d:/yijian18-engine/editor/LibraryEditor.js#L520-L563)（主工程 `skills` 的 `$ref` 外部文件），整文件原子替换，不走 library 补丁。
- 图片目录：[ManifestImageCatalog.js](file:///d:/yijian18-engine/editor/ManifestImageCatalog.js#L60-L83) 把清单条目投影为稳定图片选项（缩略图、预览 URL、status），只读；业务定义仍只存 imageId/assetId。
- 图片事务：[LibraryItemImageCommandService.js](file:///d:/yijian18-engine/editor/LibraryItemImageCommandService.js#L37-L62) 是浏览器端唯一提交口，POST `/api/library-item-image-transaction`，按工程路径排队串行。
- 共享图集事务：[SharedAtlasCommandService.js](file:///d:/yijian18-engine/editor/SharedAtlasCommandService.js#L18-L42) POST `/api/asset-transaction`；本上下文只提供提交服务，图集切片的画布编辑在场景编辑器。
- 切图工具 [ImageSlicer.js](file:///d:/yijian18-engine/editor/ImageSlicer.js#L13-L24)（自动检测边界、网格分割、手动调整，导出 slice_config.json）与只读参考页 item-reference.html。

**不负责**

- 服务端事务与文件接口（`src/dev/` 下的 EditorFileApiPlugin 与各事务模块）、规范模型、内容校验器、SchemaFieldEditor——归「编辑器基础设施」。
- 场景内的「资源库·内容」就地定义与放置、共享图集切片画布——归「场景编辑器」（SceneEditorAssets），两边读写同一份 project.library。
- 定义被消费后的运行时行为，归各玩法上下文。

**上游与下游**

- 上游：editor.infra——编辑会话与保存经共享 [CanonicalEditorSession](file:///d:/yijian18-engine/editor/CanonicalEditorSession.js#L61-L82) 与 [CanonicalTransactionClient](file:///d:/yijian18-engine/editor/CanonicalTransactionClient.js#L43-L60) 提交；战斗技能整文件替换也走它的 `replaceCanonicalFile`。
- 下游：editor.infra（EditorShared 与 EditorInteraction 家族创建 ImageSlicer、SharedAtlasCommandService）与 editor.scene（保存图集、物体写法弹窗），见第 5 节。

对总览初稿的修正：本上下文还包括战斗技能（config/skills.json）的编辑与 item-reference.html 参考页；共享图集在本上下文只提交、不编辑。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 内容库（library） | 工程文档 library 字段；示例游戏 22 个顶层键，本编辑器维护其中 16 个数组键（combatSkills 除外） | [CATEGORIES](file:///d:/yijian18-engine/editor/LibraryEditor.js#L35-L148) | [project/library.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/library.json#L2-L1858) |
| 分类与分节（category / section） | 编辑器导航分类；合并分类（sections）聚合多个 library 键，条目按引用反查归属分节 | [_current](file:///d:/yijian18-engine/editor/LibraryEditor.js#L475-L485)、[_sectionOf](file:///d:/yijian18-engine/editor/LibraryEditor.js#L491-L497) | library 顶层键 |
| 条目（entry） | 库数组中的一项，`id` 为库主键，场景对象与触发器按 id 引用；id/name 单独编辑，其余字段进「专属属性（JSON）」 | [_addEntry](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3479-L3510)、[STABLE_ID_PATTERN](file:///d:/yijian18-engine/editor/LibraryEditor.js#L207-L210) | library 键数组的一项 |
| npcType | npcs/enemies 两个分节的统一类型门面（ally_npc、enemy、*_boss），按 isBoss 与 imageId 路径段幂等推导，随保存落盘 | [NPC_TYPES](file:///d:/yijian18-engine/editor/LibraryEditor.js#L166-L173)、[deriveNpcType](file:///d:/yijian18-engine/editor/LibraryEditor.js#L186-L204) | 条目的 `npcType` |
| 草稿 ID | 新增条目的临时 id（`draft.items.N`、`xxx_时间戳`），保存前必须改成稳定 ID，否则被校验拒绝 | [_nextItemDraftId](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3470-L3478) | 不落盘 |
| 稳定图片选项 | 清单条目投影出的图片下拉项（imageId、path、url、status、mode）；skeleton 模式条目也可作为 imageId 绑定 | [buildManifestImageOptions](file:///d:/yijian18-engine/editor/ManifestImageCatalog.js#L60-L83) | 运行时对象，不落盘 |
| 图片更新（imageUpdate） | 待提交的清单路径改写（existingPath）或 PNG 导入（importPng，1B~15MB），随保存进图片事务 | [_queueImagePathUpdate](file:///d:/yijian18-engine/editor/LibraryEditor.js#L1755-L1818) | 请求体 `imageUpdates[]` |
| 图片事务 | library + 资产清单 + 可选 PNG 在同一次磁盘事务提交；只允许替换 `mode: image` 的条目 | [LibraryItemImageCommandService](file:///d:/yijian18-engine/editor/LibraryItemImageCommandService.js#L64-L104) | `/api/library-item-image-transaction` |
| 共享图集事务 | 共享图集 catalog 的唯一提交通道，服务端校验并同步清单 | [SharedAtlasCommandService](file:///d:/yijian18-engine/editor/SharedAtlasCommandService.js#L30-L42) | `/api/asset-transaction` |
| 战斗技能（combatSkills） | 编辑器分类名与其数据源同名的 library 键无关；唯一事实源是 config/skills.json 的 `skills[]` | [_saveSkillsOnly](file:///d:/yijian18-engine/editor/LibraryEditor.js#L551-L563) | [config/skills.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/config/skills.json) |
| 物体写法 | 只读参考页：按 7 类列出库 id/类型/名称，点击复制，供触发器与事务引用 | [item-reference.html](file:///d:/yijian18-engine/editor/item-reference.html#L44-L48) | 只读加载工程 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 内容库编辑会话 | LibraryEditor | library 引用取自共享 canonical 会话；保存时 `patch('library')` 后 `session.save()`；图片事务成功后必须 `acceptExternalProjectCommit` 接收服务端返回的完整工程快照，防止后续普通保存用旧候选覆写清单关联改动 | [_load](file:///d:/yijian18-engine/editor/LibraryEditor.js#L298-L315)、[save](file:///d:/yijian18-engine/editor/LibraryEditor.js#L357-L444)、[_acceptImageTransaction](file:///d:/yijian18-engine/editor/LibraryEditor.js#L451-L461) |
| 条目 | library 数组元素 | id 是稳定 ID 且在本分类内唯一、不留草稿前缀；物品 imageId 与 assetId 同值双写；专属属性 JSON 保存前实时校验 | [_validateDetailJson](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3033-L3072)、[imageId 双写](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3178-L3183) |
| 待提交图片更新表 | `_pendingImageUpdates` | 一个 imageId 一条更新；骨骼（mode=skeleton）条目禁止替换；importPng 只接受 PNG 且不超过 15MB；保存成功后清空 | [_queueImportedPng](file:///d:/yijian18-engine/editor/LibraryEditor.js#L1755-L1818)、[_clearPendingImageUpdates](file:///d:/yijian18-engine/editor/LibraryEditor.js#L463-L467) |
| 图片选项目录 | `_manifestImageOptions` | 按 imageId 去重并按字典序排序；同一条目的 assetId/imageId 归一到同一选项 | [_ensureManifestImageOptions](file:///d:/yijian18-engine/editor/LibraryEditor.js#L317-L342) |
| 战斗技能文档 | `config/skills.json` 文档 | 顶层 `version`、`description`、`skills[]`；保存前 JSON 自校验；编辑器内技能 ID 稳定唯一、名称非空 | [_saveSkillsOnly](file:///d:/yijian18-engine/editor/LibraryEditor.js#L551-L563)、[_validateSkills](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3125-L3140) |
| 切图配置 | ImageSlicer 的 `slices` | 每个切片含 name/x/y/w/h/type/collide；导出附带整图宽高；可导入回填 | [exportConfig](file:///d:/yijian18-engine/editor/ImageSlicer.js#L915-L942) |

## 4. 领域事件与命令

- 发布的领域事件：没有。本上下文的模块不向事件总线发事件。
- 消费的领域事件：没有。
- 宿主回调：保存成功后调用 `options.onLibraryCommitted`，通知宿主（场景编辑器）失效其内容库缓存，使场景内组合物品预览与本次保存一致（[save](file:///d:/yijian18-engine/editor/LibraryEditor.js#L427-L428)）；canonical 提交后的 `editor-canonical-committed` DOM 事件由 editor.infra 的命令服务派发。

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 编辑器生命周期 | `LibraryEditor.init` / `save` | init 依次加载共享候选、skills.json、清单选项并渲染；save 返回 `{ok, committed, status, code}`，校验失败拒发请求 |
| 图片事务 | `LibraryItemImageCommandService.save(projectPath, {library, imageUpdates})` | 同一工程路径的提交串行排队（Promise 链）；请求体经 structuredClone 快照 |
| 共享图集事务 | `SharedAtlasCommandService.save(projectPath, catalog)` | 服务端负责校验 catalog、同步 Manifest 并同事务提交 |
| 清单投影 | `buildManifestImageOptions`、`indexManifestEntries`、`resolveManifestImageUrl`、`manifestProjectRoot`、`normalizeManifestProjectPath` | ManifestImageCatalog 纯函数，只读 |
| 切图工具 | `loadImage`、`autoDetectSlices`、`gridSlice`、`exportConfig`、`importConfig` | 导出为 JSON 文件下载 |
| 参考页 | item-reference.html | 被「物体写法」弹窗以 iframe 内嵌（[openItemReferenceModal](file:///d:/yijian18-engine/editor/EditorShared.js#L283-L298)） |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 编辑器基础设施 | 上游 / 下游 | LibraryEditor import 它的 `replaceCanonicalFile`（上游）；保存经共享 CanonicalEditorSession/命令服务提交，跨条目校验由其 contentValidator 完成。反向它也消费本上下文：[EditorShared](file:///d:/yijian18-engine/editor/EditorShared.js#L495-L513) 创建 SharedAtlasCommandService 并暴露 `_sharedAtlasCommands`；旧的全功能宿主 EditorInteraction 家族创建 ImageSlicer |
| 场景编辑器 | 下游（消费） | scene-workflow.html 把 `saveSharedAtlasCatalog` 注入场景编辑器的「保存图集」（[scene-workflow.html](file:///d:/yijian18-engine/editor/scene-workflow.html#L498-L501)）；「物体写法」按钮以 iframe 内嵌 item-reference.html；场景编辑器「资源库·内容」与 LibraryEditor 共写同一份 project.library |
| asset | 共享内核 | 图片引用遵守稳定 ID 约定（imageId 与 assetId 同值）；ManifestImageCatalog 只读索引 asset 上下文的事实源（清单条目），预览 URL 解析不改数据 |
| items、装备与强化、采集与生产锻造、character、war.army 等玩法上下文 | 创作 | 本编辑器生产 items/equipment/npcs/enemies/resourceNodes/shops/vehicles/buildings/players/classes/gatherSkills/craftSkills/talents/unitTypes/formations/heroes 等定义，玩法运行时按 id 经注册表消费 |
| 任务、触发、教程与对话（narrative） | 创作（间接） | 触发器与事务定义引用库 id；item-reference.html 与 library-editor.html 的「动作目录」子页（托管 editor.quest 的 BehaviorEditor，编辑 triggerCatalog.actions）服务这条引用链 |
| engine.kernel | 上游 | library 分片的结构由 GAME_PROJECT_LIBRARY_SCHEMA 与候选管线校验；本编辑器只负责录入，标准注册类别清单见 10-engine.kernel |

## 6. 数据契约

- 定义：
  - `project/library.json`（主工程 `library` 的分片）是条目事实源。结构由 `GAME_PROJECT_LIBRARY_SCHEMA` 约束（16 个可选数组字段，见 10-engine.kernel 第 6 节）；本编辑器维护的键与分节的对应关系写在 [CATEGORIES](file:///d:/yijian18-engine/editor/LibraryEditor.js#L35-L148)。示例库中 `armies`、`players`、`skeletonParts` 等键不在本编辑器分类里（armies 在场景编辑器编辑）。
  - 战斗技能的事实源是 [config/skills.json](file:///d:/yijian18-engine/editor/LibraryEditor.js#L521)：顶层 `{version: 1, description, skills[]}`，经主工程 `skills` 的 `$ref` 进入运行时；library.json 里的 `combatSkills` 键是空数组，编辑器不写它。
  - 图片路径映射只存在于清单（`assets/manifests/assets.json`）条目的 `runtime2D.path`；事务只允许替换 `mode: image` 且 `assetId === imageId` 的唯一条目，导入路径必须是 `assets/images/` 下的 `.png` 相对路径（[getStableManifestEntry](file:///d:/yijian18-engine/src/dev/LibraryItemImageTransaction.js#L87-L97)）。
- 运行时状态：编辑器内存态——清单选项缓存、待提交图片更新表、skills 草稿、营火组合图层编辑状态等，均不落盘、不入存档。
- 创作文档（编辑与保存链路）：
  - 页面接线：[library-editor.html](file:///d:/yijian18-engine/editor/library-editor.html#L59-L73) 用页面共享的 `EditorPageContext` 创建 CanonicalEditorSession（rootPath `project`）后构造 LibraryEditor；「动作目录」子页托管 BehaviorEditor（editor.quest）。
  - 普通保存：`_commitDetail` 把表单写回条目 → 编辑器校验（JSON 语法、条目 ID、物品类型与图片、技能 ID）→ 无待提交图片更新时 `session.patch('library')` + `session.save()`，经命令服务走 `/api/canonical-transaction`。
  - 图片保存：有待提交图片更新时改走 `imageCommandService.save`（POST `/api/library-item-image-transaction`，请求体 `{projectPath, library, imageUpdates[]}`）；服务端合并磁盘分片后 canonicalize 校验，原子写回工程、清单与可选 PNG，返回 `{ok, committed, project, manifest}`（[服务端处理](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L541-L570)）；编辑器收 `acceptExternalProjectCommit` 并用返回的 manifest 重建图片目录。
  - 通用保存接口 `/api/save-file` 遇清单与图集路径返回 409，只能走专用事务（[EditorFileApiPlugin.js](file:///d:/yijian18-engine/src/dev/EditorFileApiPlugin.js#L637-L651)）。
  - 共享图集保存：POST `/api/asset-transaction`，契约见 14-asset.md 第 6 节。
  - 战斗技能保存：先（如挂了图片映射）走图片事务，再整文件替换 skills.json（`replaceCanonicalFile`），不进 canonical 会话。

## 7. 扩展点

新增一类内容库条目的编辑支持，按顺序改：

1. [CATEGORIES](file:///d:/yijian18-engine/editor/LibraryEditor.js#L35-L148) 加一项：`key` 对应 library 顶层键，`tpl`（或合并分类的 `tpls`）给新增模板——列表、新增按钮、类型筛选与通用 JSON 编辑自动生效。
2. 需要结构化表单时，在 [_renderDetail](file:///d:/yijian18-engine/editor/LibraryEditor.js#L801-L849) 与 [_commitDetail](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3142-L3190) 按 `activeCategory` 加 `_renderXxxDetail` / `_commitXxxDetail` 分支（参照物品/NPC/装备）；不需要则自动落入「专属属性（JSON）」文本域，输入时红框实时校验。
3. 编辑器校验：加进 `_validateDetailJson` 或新建 `_validateXxx`；多条目校验参照 `_validateItemLibrary` 的「方案一」——只阻塞当前编辑条目，其它问题条目不阻塞保存、列表标 ⚠（[_itemProblems](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3080-L3122)）。服务端结构校验由 canonical 会话的 ContentValidator 负责：新 library 键默认放行，要纳入校验需在 schema 声明（editor.infra / engine.kernel）。
4. 图片：模板带 `imageId` 即自动获得图片选择区（下拉带缩略图、路径映射、尺寸读取）与列表缩略图；新物品类型在 [ITEM_TYPE_LABELS](file:///d:/yijian18-engine/editor/LibraryEditor.js#L211-L222) 补标签，无图分类在 `LIST_THUMB_ICONS` 补占位图标。
5. 运行时消费端：要在 `gameLoader.getRegistry(类别)` 取只读注册表，需把键加入 Registry 的 `STANDARD_REGISTRY_KINDS`（见 10-engine.kernel）；引用图片时遵守稳定 ID 字段命名。

## 8. 不变式与红线

- 条目 `id` 必须匹配稳定 ID 且在分类内唯一，草稿 ID（`draft.items.*`、时间戳 id）不允许保存（[_validateDetailJson](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3053-L3070)）。
- 业务定义只保存稳定 imageId/assetId，不写图片路径；路径映射只属于清单，改路径必须走图片事务（编辑器把路径改动排队为 imageUpdate，[_queueImagePathUpdate](file:///d:/yijian18-engine/editor/LibraryEditor.js#L1755-L1776)）。
- 图片事务是 library、清单、PNG 的原子提交；返回后必须 `acceptExternalProjectCommit` 同步会话，否则下一次普通保存会覆盖事务带来的清单改动（[CanonicalEditorSession](file:///d:/yijian18-engine/editor/CanonicalEditorSession.js#L61-L75) 注释明示此契约）。
- 骨骼资产（`mode: skeleton`）不能在物品编辑器里替换图片，只能在骨骼编辑器维护（[_loadLibraryImageDims](file:///d:/yijian18-engine/editor/LibraryEditor.js#L1763-L1766) 处拦截）。
- 清单与图集文件不接受通用保存接口写入（409），只能走 `/api/library-item-image-transaction` 与 `/api/asset-transaction`。
- 所有提交都走事务客户端（canonical-transaction）；skills.json 整文件替换前自校验 JSON，解析失败不落盘。
- 物品校验的「方案一」：坏物品不卡全量保存——只有当前编辑条目阻塞，其它问题条目保存后附加警告并在列表标 ⚠（[_validateItemLibrary](file:///d:/yijian18-engine/editor/LibraryEditor.js#L3098-L3122)）。

## 9. 相关规格与规则文档

- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「美术资源」一节规定稳定 ID 登记要求（assetId 与 imageId 同值、内容定义写 imageId、场景只引用 ID、生成图 `status: ai-generated`），是图片目录与图片事务的上游约定。
- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md)：第 3.6 节说明 skirt-girl 参考资产的清单登记方式（character-part 分类、runtime2D.mode: skeleton——正是图片目录里 skeleton 模式条目的来源）。
- [equipment-visual-slot-design.md](file:///d:/yijian18-engine/.trae/rules-archive/equipment-visual-slot-design.md)：第 2.3 节定义物品 `skeletonPart` 视觉块——本编辑器物品面板的「立绘部件图」选择器是它的所见即所得事实源（覆盖 JSON 域同名键）。
- [item-glow-light-design.md](file:///d:/yijian18-engine/.trae/rules-archive/item-glow-light-design.md)：第 6 节提到物品类型标签 `light` 加入两处 ITEM_TYPE_LABELS（其一在本文件）。
- [army-command-design.md](file:///d:/yijian18-engine/.trae/rules-archive/army-command-design.md)：§12.4 裁定「军队」类别加在场景编辑器而非本编辑器；§13② 裁定军团主将名在内容库「武将/NPC」页修改（即本编辑器的 heroes/npcs 分类）。
- `.trae/specs` 目录下没有专门讨论内容库编辑器的规格文档。

<!-- AUTO-INVENTORY:START -->
### 模块清单（7 个，4,835 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [ImageSlicer.js](file:///d:/yijian18-engine/editor/ImageSlicer.js) | 1015 | ImageSlicer | loadImage, fitToContainer, zoom, render, renderSlices, renderDrawPreview, addSlice, getSliceAt … | ImageSlicer - 图片分割工具 |
| [item-reference.html](file:///d:/yijian18-engine/editor/item-reference.html) | — |  |  | 网页入口页面 |
| [library-editor.html](file:///d:/yijian18-engine/editor/library-editor.html) | — |  |  | 网页入口页面 |
| [LibraryEditor.js](file:///d:/yijian18-engine/editor/LibraryEditor.js) | 3542 | LibraryEditor | init, save | LibraryEditor - 内容库编辑器（P2-2） |
| [LibraryItemImageCommandService.js](file:///d:/yijian18-engine/editor/LibraryItemImageCommandService.js) | 108 | LibraryItemImageCommandService | save | 内容库物品图片的唯一浏览器提交服务 |
| [ManifestImageCatalog.js](file:///d:/yijian18-engine/editor/ManifestImageCatalog.js) | 84 |  |  | 规范化 canonical game.project.json 路径，供编辑器 Manifest 目录共享使用 |
| [SharedAtlasCommandService.js](file:///d:/yijian18-engine/editor/SharedAtlasCommandService.js) | 86 | SharedAtlasCommandService | save | 当前游戏共享图集 catalog 的唯一浏览器提交服务 |

### 代码依赖（按 import 计数）

- 上游：「编辑器基础设施」(1)
- 下游：「编辑器基础设施」(8)、「场景编辑器」(2)
<!-- AUTO-INVENTORY:END -->
