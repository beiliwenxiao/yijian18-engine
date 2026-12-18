# 骨骼编辑器（editor.skeleton）

> 层：编辑器层｜骨骼资产 JSON 的可视化创作工具：骨骼与槽位装配、方向形态图、关键帧与曲线动画、动作×方向覆盖呈现；保存经骨骼事务原子落盘并同步资产清单

## 1. 领域定义

骨骼编辑器是「动作×方向」抽象（见 animation 上下文）的创作工具，独立网页入口 [skeleton-editor.html](file:///d:/yijian18-engine/editor/skeleton-editor.html)。它把骨骼资产 JSON 当作创作文档直接编辑——骨骼、槽位与附件、方向形态图、剪辑轨道与关键帧、贝塞尔曲线、transform 约束——产出运行时可解析、采样、绘制的骨架资产。

**负责**

- 骨骼 JSON 文档（authoring 形态）的全部结构编辑，[编辑模型](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L13-L21)：doc 为创作文档，预览与 gizmo 复用运行时同一套采样代码。
- 两套编辑模型：装配模式（编辑所有动画共用的静止姿态与挂点绑定，时间轴区变为绑定清单）与动画模式（骨骼驱动图片、拖拽实时打关键帧）。
- 「所见即运行时所得」的呈现：动作覆盖条（按动作×方向展示实现与回退链）、绑定清单缺向提示、方向预览与镜像预览。
- 保存链路：本地校验后经 /api/skeleton-asset-transaction 原子事务落盘并同步资产清单。
- 配套创作能力：骨架模板（tpl.*）、动作模板（anim-presets）、绑骨（源图点关节服务端切图）、方向图批量导入、图片导入与登记。

**不负责**

- 骨骼 JSON 的结构定义与校验规则，归 animation（parseSkeletonAsset、SkeletonAssetValidator 只是本上下文的上游）。
- 事务端点与磁盘提交，归 editor.infra（src/dev 的 EditorFileApiPlugin、SkeletonAssetTransaction、SkeletonBindService）。
- 内容库 skeletonParts 部件定义的编辑，归内容库编辑器；本编辑器只读部件库并引用已登记图片。
- 运行时把骨架挂到实体、状态到动作的映射，归 ECS 内核与 animation。

**上游与下游**

- 代码上游只有 animation（10 处 import，见文末清单）。
- 领域下游是 animation（产出其消费的资产定义）与 asset（经事务同步清单条目）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 骨骼文档（doc） | 编辑中的 authoring 形态骨骼 JSON，聚合根；所有面板读改它 | 构造函数 [this.doc](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L96-L97) | 骨骼资产 JSON |
| 运行时产物（runtime） | doc 经 parseSkeletonAsset 的解析产物，预览与 gizmo 只读采样用；每次文档变更后重建 | [_afterDocChange](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L955) | 内存对象 |
| 装配模式 / 动画模式 | setup=编辑静止姿态与绑定（底部无帧概念）；animate=骨骼带动图片、拖拽实时打关键帧 | [_setEditMode](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L4506-L4519) | 会话态 editMode，不入 JSON |
| 绑定清单 | 装配模式的「骨骼→挂件」清单，每块挂件标注 A 方案最少方向集覆盖度（方向 5/5 或 缺 side/up/SE/NE） | [_renderSetupBindings](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L7069-L7137) | 无（渲染 doc.slots） |
| 动作覆盖条 | 当前动作「通用+7 形态」徽章：亮绿=有实现（点击直达）、灰=回退链命中、暗红=完全缺失；骨骼模式与帧模式各一条 | [_renderActionCoverage](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L1409-L1453) | 无（由剪辑名集合推导） |
| 形态图（directionOffsets） | 附件按形态键配置的专属图与绘制尺寸；批量导入按 `部件-方向.png` 后缀自动写入 | [_importDirectionForms](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L5230-L5286) | `attachment.directionOffsets` |
| 绑骨 | 会话态：源图上逐骨点关节 → 服务端切图生成槽位与图集，零手工切图 | [_generateBoundParts](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L5494)（[提交 /api/skeleton-bind](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L5519)） | 产物即新 slots，写回骨骼 JSON |
| IK 工具 | 编辑器工具态：拖目标点实时求解、直接写回 FK（动画模式打 rot 关键帧、装配模式改静止姿态），资产不残留 IK | [IK 工具](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L2907-L2946) | 工具态 `_ikTool`，不入 JSON |
| 动作模板（preset） | 按骨架拓扑分组的剪辑预设；套用=按骨名匹配深拷贝写入轨道，「存为预设」走事务 presets 通道 | [_applyPreset](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L5984-L6023) | `assets/skeletons/anim-presets/` |
| 骨架模板（tpl.*） | 引擎内置骨架起点（humanoid/wolf/horse/mounted/攻城械）；编辑保存写回 templates/，不动清单 | [SKELETON_TEMPLATES](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L82-L85) | `assets/skeletons/templates/` |
| 延迟提交撤销栈 | 操作开始前压快照、下次 push/flush 比对结算；空操作不占撤销步；拖拽首次移动才压栈 | [SkeletonEditorHistory](file:///d:/yijian18-engine/editor/SkeletonEditorHistory.js#L30-L120) | 内存栈（50 步） |
| 关键帧 upsert | 打关键帧=补全完整姿态快照+继承同轨前帧缓动；半字段键会让缺省字段整段跳变 | [upsertKey](file:///d:/yijian18-engine/editor/SkeletonEditorKeyframes.js#L42-L72) | `clips[].tracks[].keys` |
| 骨骼事务 | 保存端点 /api/skeleton-asset-transaction：校验→落盘→清单 upsert；浏览器侧串行队列 | [saveSkeleton](file:///d:/yijian18-engine/editor/SkeletonEditorCommandService.js#L34-L42) | 事务产物（editor.infra） |
| 会话态 | 不写入骨骼 JSON 的编辑器本地状态：选择、编辑模式、方向预览、隐藏/锁定、显示模式、IK、绑骨、撤销栈 | 构造函数 [L116-L185](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L116-L185) | 无 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 骨骼文档 | this.doc（authoring JSON） | 一次只编辑一份；skeletonId 保存后锁定（文件名即 ID）；剪辑名唯一；换文档必须清空撤销栈，防跨文档恢复 | [_adoptDoc](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L845-L871)、[_newDoc](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L875-L901) |
| 运行时产物 | this.runtime（parseSkeletonAsset 返回值） | 只读、可由 doc 整体重建；编辑一律写 doc 再重建，gizmo 不直接改 runtime | [_afterDocChange](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L955) |
| 关键帧轨道 | clip.tracks[] | 键按 t 升序；新键补全完整姿态快照；缓动属于帧自身，未显式指定不覆盖；循环剪辑可补尾帧 | [SkeletonEditorKeyframes.js](file:///d:/yijian18-engine/editor/SkeletonEditorKeyframes.js#L42-L97) |
| 曲线分轨 | 键上的 in/out 手柄与 hold | 手柄语义与运行时 SkeletonCurve 严格一致（Unity 切线约定）；折线采样复用引擎 sampleNumericCurve，不另写插值 | [SkeletonEditorCurve.js](file:///d:/yijian18-engine/editor/SkeletonEditorCurve.js#L13-L39) |
| transform 约束 | doc.constraints[] | 每槽最多一条跟随约束；槽位改名同步改写 slot/target 引用、删除槽位清理引用，无悬挂引用 | [SkeletonEditorConstraints.js](file:///d:/yijian18-engine/editor/SkeletonEditorConstraints.js#L75-L153) |
| 撤销栈 | SkeletonEditorHistory | 延迟提交；拖拽首次移动才压栈（[_ensureDragHistory](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L994-L999)）；提交时清空 redo 栈 | [SkeletonEditorHistory.js](file:///d:/yijian18-engine/editor/SkeletonEditorHistory.js#L62-L120) |
| 图片库/部件库投影 | imageCatalog / partCatalog | 按清单 image 模式条目与内容库 skeletonParts 构建，编辑器只读；附件引用的图片必须先在这里登记 | [_loadManifest](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L712-L740) |

## 4. 领域事件与命令

- 发布的领域事件：无内部事件总线事件。浏览器侧派发窗口事件 `yijian18:ui-layout-changed`：保存成功后 detail.sources 为 `skeleton`（带 skeletonIds），图片落盘后为 `skeleton-image`（带 imageIds），由 ui.framework 的 ScenePanelLayout 清骨架资产与图片缓存，让运行中的游戏热更新（[保存](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L8034-L8038)、[图片导入](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L5187-L5191)）。
- 消费的领域事件：无。

对外命令（全部走 HTTP，端点与磁盘提交在 editor.infra）：

| 入口 | 方法 | 说明 |
|---|---|---|
| 保存骨骼 | [saveSkeleton](file:///d:/yijian18-engine/editor/SkeletonEditorCommandService.js#L34-L42) | POST /api/skeleton-asset-transaction；串行队列，同一时刻只有一个磁盘事务 |
| 保存动作预设 | [savePreset](file:///d:/yijian18-engine/editor/SkeletonEditorCommandService.js#L88-L117) | 同一端点的 presets 通道，写 anim-presets/，不动清单 |
| 读清单 / 内容库 / 骨骼文档 | [fetchManifest](file:///d:/yijian18-engine/editor/SkeletonEditorCommandService.js#L67-L71)、[fetchLibrary](file:///d:/yijian18-engine/editor/SkeletonEditorCommandService.js#L74-L78)、[fetchSkeletonDocument](file:///d:/yijian18-engine/editor/SkeletonEditorCommandService.js#L81-L85) | 启动装载与切换资产 |
| 导入图片 | [_saveImageFile](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L5151-L5197) | /api/save-file 落盘 PNG + /api/scene-image-asset-transaction 登记 image 条目 |
| 服务端切图 | /api/skeleton-bind | 绑骨生成槽位与图集 |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 动画与骨骼 | 上游 / 下游、创作 | import 解析、采样、约束、IK、方向形态与校验共 10 处，预览与运行时同一套代码；保存产出 animation 消费的骨骼资产定义。动作×方向命名与回退链共用 stripFormSuffix + SKELETON_DIAGONAL_FALLBACK，无两处漂移 |
| 资源与清单 | 创作 | 保存事务在写骨骼 JSON 的同时 upsert 清单条目（mode=skeleton、bounds=设计尺寸、pivot=脚底中心）；启动时按清单条目列出可编辑骨架与图片库 |
| 编辑器基础设施 | 上游 / 下游 | 事务端点与磁盘提交在 src/dev（EditorFileApiPlugin、SkeletonAssetTransaction、SkeletonBindService），本上下文只发 HTTP 不 import，领域上是共用基础设施 |
| 内容库编辑器 | 上游 / 下游 | 部件库投影读内容库 skeletonParts 定义；本编辑器导入的图片落盘 assets/images/characters/ 并登记清单，反向供内容库与物品引用 |
| UI 框架 | 领域事件 | 保存/换图后派发 yijian18:ui-layout-changed，ScenePanelLayout 清骨骼资产与图片缓存实现热更新 |

## 6. 数据契约

**定义**

骨骼资产 JSON（bones/slots/attachment/directionOffsets/clips/tracks/keys 含 in-out-hold/constraints/meta，权威结构见 16-animation 第 6 节），本编辑器是它唯一的可视化创作入口。清单条目 `runtime2D.mode='skeleton'` 由保存事务自动同步，不需要手工登记；骨架模板写 templates/ 不登记清单。编辑器另有三个旁支产物：动作模板 JSON（anim-presets/，轻量校验：预设 ID 稳定、剪辑名非空、时长为正、键时间单调不越界）、绑骨生成的图集与部件图（assets/images/characters/）、新骨架自模板深拷贝（[_newFromTemplate](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L810-L842)）。

**运行时状态**

编辑器无存档。会话态（选择、编辑模式、方向预览、隐藏/锁定、IK、绑骨、撤销栈、曲线面板）全部内存态；dirty 标志控制保存按钮与切换确认；预览时钟由 [requestAnimationFrame 主循环](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L8049-L8070) 推进。

**创作文档与保存链路**

```
画布拖拽 / 表单 → 改 doc（_markDirty + 延迟提交撤销栈）→ _afterDocChange 重建 runtime
保存 [_save](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L7993-L8045)：
  ① 本地 validateSkeletonAsset（errors 拒绝保存；warnings 照常保存，首条进 toast、明细进 console）
  ② saveSkeleton（串行队列）POST /api/skeleton-asset-transaction
  ③ [prepareSkeletonAssetTransaction](file:///d:/yijian18-engine/src/dev/SkeletonAssetTransaction.js#L61-L120)（editor.infra）：
     再次校验 → 检查附件引用的图片已登记为 image 模式 → 骨骼 JSON 落盘
     （已有条目沿用其路径，新资产按 ID 派生）→ 清单 upsert（revision+1，usage/status 保留）
  ④ committed 后本地登记新条目 + 派发热更事件
```

- 附件引用检查两端各做一次（本地校验与事务内）；图片必须先经 /api/scene-image-asset-transaction 登记为 image 模式，方向图批量导入已内置「落盘+登记」两步。
- 模板（tpl.*）保存走同一端点的 template 通道：写回 templates/、跳过附件检查与清单 upsert（模板独立性原则）。
- 编辑器里的整帧资产（meta.frameMode）同一套编辑面：序列帧面板按方向帧表编辑（[帧图与挂点切换](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L2773-L2790)），覆盖条按 dirs 键判定。

## 7. 扩展点

**新增关键帧属性**（例：加 shearX）

1. 运行时先行：SkeletonPose 的采样与 SkeletonCurve 的插值支持新字段，编辑器预览才有效。
2. [upsertKey](file:///d:/yijian18-engine/editor/SkeletonEditorKeyframes.js#L42-L72) 补全新字段的缺省值（保持「完整姿态快照」不变式）。
3. [CURVE_PROPERTIES](file:///d:/yijian18-engine/editor/SkeletonEditorCurve.js#L33-L39) 增属性分轨，曲线面板自动出现。
4. SkeletonAssetValidator 增校验；检查器与画布 gizmo（[_draw](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L2188) 加分支 + 拖拽 kind + 命中测试）按需加入口。

**新增表单控件 / 检查器区块**：[_renderInspector](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L6467) 里加行内模板与 change 监听 → 写 doc → _markDirty → 重建 runtime。纯逻辑抽成 SkeletonEditorXxx.js（无 DOM、配测试）是既有惯例，现有六个：Geometry/Curve/Ik/Constraints/Keyframes/History。

**新增资产事务**：EditorFileApiPlugin（editor.infra）注册端点 + SkeletonEditorCommandService 增方法并保持串行队列语义。

**新增方向后缀别名**：SkeletonDirection.js 单源改形态键集合 + [_parseDirectionFormName](file:///d:/yijian18-engine/editor/SkeletonEditor.js#L5201-L5214) 的别名表同步（back=up 先例）。

## 8. 不变式与红线

- 编辑器所见=运行时所得：预览用 parseSkeletonAsset+evaluateSkeletonPose，挂点与跟随缩放几何共用 [SkeletonEditorGeometry](file:///d:/yijian18-engine/editor/SkeletonEditorGeometry.js#L13-L20)（与 SkeletonRenderer 同口径，length 纯视觉不进变换矩阵），曲线采样复用引擎 sampleNumericCurve——任何编辑语义不得在编辑器另写一份插值或几何。
- 打关键帧必须补全完整姿态快照；缓动属于帧自身，upsert 未显式指定时保留原值，否则会把动作预设的 easeInOut 静默抹掉。
- 保存必须先过 SkeletonAssetValidator，errors 非空拒绝保存；附件引用未登记 image 条目时事务拒绝——「先登记图片、再保存骨骼」的顺序不可绕过。
- 保存事务浏览器侧串行，避免并发覆盖同一份骨骼 JSON。
- IK、隐藏/锁定、方向预览、绑骨关节、撤销栈都是会话态，绝不写入骨骼 JSON；IK 结果必须烘焙成 FK（rot 关键帧或静止姿态），资产与导出都不残留 IK。
- 模板独立性：tpl.* 的保存写回 templates/、不动清单、不影响已创建资产；「新建自模板」是深拷贝，与模板无数据关联。
- 换文档（资产/模板）必须 reset 撤销栈，否则 Ctrl+Z 会把上一个资产的快照恢复进当前编辑器。
- 保存与图片落盘成功后必须派发热更事件，否则运行中的游戏继续用旧缓存。
- 方向图批量导入只改图片 ID 与绘制尺寸，保留已有 x/y/rot 手工微调；写入的图片 ID 归一为主干+方向后缀，同一张图不产生两个 ID。

## 9. 相关规格与规则文档

- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md) 第 3.5 节：骨骼编辑器可视化的权威功能记录（剪辑两级分组、动作覆盖条、实现标识、帧面板挂点切换、序列帧路径可改、方向图批量导入、绑定清单缺向提示、左系免镜像语义）；第 3.6 节 skirt-girl 是批量导入与缺向提示的验收素材。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「骨骼动画变换语义」（length 纯视觉、follow 缺省 noScale、inherit 四模式）、「方向形态」与「骨骼局部坐标系」、「transform 约束」、「时间轴曲线编辑器」（in/out/hold 数据与符号坑）、「IK 约束」（工具态烘焙 FK）、「骨骼导出」各节是本编辑器必须遵守的硬规则。
- [16-animation.md](file:///d:/yijian18-engine/domain-model/16-animation.md) 第 6 节：骨骼 JSON 的权威结构与校验规则（本文档不重复抄录）；第 6 节创作文档段与本节保存链路互为印证。
- [14-asset.md](file:///d:/yijian18-engine/domain-model/14-asset.md) 第 6 节：/api/skeleton-asset-transaction 在资产事务族中的位置（图片先行登记的约定）。

<!-- AUTO-INVENTORY:START -->
### 模块清单（9 个，9,319 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [skeleton-editor.html](file:///D:/yijian18-engine/editor/skeleton-editor.html) | — |  |  | 网页入口页面 |
| [SkeletonEditor.js](file:///D:/yijian18-engine/editor/SkeletonEditor.js) | 8404 | SkeletonEditor | selectedBone, selectedSlot, init | SkeletonEditor - 骨骼动画编辑器（独立页面） |
| [SkeletonEditorCommandService.js](file:///D:/yijian18-engine/editor/SkeletonEditorCommandService.js) | 121 | SkeletonEditorCommandService | saveSkeleton, fetchManifest, fetchLibrary, fetchSkeletonDocument, savePreset | SkeletonEditorCommandService - 骨骼动画编辑器的浏览器提交服务 |
| [SkeletonEditorConstraints.js](file:///D:/yijian18-engine/editor/SkeletonEditorConstraints.js) | 154 |  |  | SkeletonEditorConstraints.js - transform 约束（挂件跟随挂件）编辑助手（纯函数） |
| [SkeletonEditorCurve.js](file:///D:/yijian18-engine/editor/SkeletonEditorCurve.js) | 259 |  |  | SkeletonEditorCurve - 时间轴曲线编辑器纯函数助手（贝塞尔手柄 / 按属性分轨） |
| [SkeletonEditorGeometry.js](file:///D:/yijian18-engine/editor/SkeletonEditorGeometry.js) | 86 |  |  | SkeletonEditorGeometry.js - 骨骼编辑器画布几何纯函数 |
| [SkeletonEditorHistory.js](file:///D:/yijian18-engine/editor/SkeletonEditorHistory.js) | 122 | SkeletonEditorHistory | undoDepth, redoDepth, hasPending, push, flush, undo, redo, reset | SkeletonEditorHistory - 骨骼编辑器撤销/重做栈 |
| [SkeletonEditorIk.js](file:///D:/yijian18-engine/editor/SkeletonEditorIk.js) | 74 |  |  | SkeletonEditorIk.js - 骨骼编辑器 IK 工具的可测内核（无 DOM 依赖） |
| [SkeletonEditorKeyframes.js](file:///D:/yijian18-engine/editor/SkeletonEditorKeyframes.js) | 99 |  |  | SkeletonEditorKeyframes - 骨骼关键帧的纯逻辑（upsert / 缓动语义） |

### 代码依赖（按 import 计数）

- 上游：「动画与骨骼」(10)
- 下游：无
<!-- AUTO-INVENTORY:END -->
