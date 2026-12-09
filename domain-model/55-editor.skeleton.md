# 骨骼编辑器（editor.skeleton）

> 层：编辑器层｜骨骼、槽位、关键帧、曲线与 IK 的可视化编辑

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
### 模块清单（9 个，8,989 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [skeleton-editor.html](file:///D:/yijian18-engine/editor/skeleton-editor.html) | — |  |  | 网页入口页面 |
| [SkeletonEditor.js](file:///D:/yijian18-engine/editor/SkeletonEditor.js) | 8074 | SkeletonEditor | selectedBone, selectedSlot, init | SkeletonEditor - 骨骼动画编辑器（独立页面） |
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
