# 对话编辑器（editor.dialogue）

> 层：编辑器层｜对话图与对话链的可视化编辑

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
### 模块清单（3 个，1,223 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [dialogue-editor.html](file:///D:/yijian18-engine/editor/dialogue-editor.html) | — |  |  | 网页入口页面 |
| [DialogueChainView.js](file:///D:/yijian18-engine/editor/DialogueChainView.js) | 365 | DialogueChainView | render, setFilter | DialogueChainView - 对话链视图（方案 3，2026-11-03 乞讨链断链事故沉淀） |
| [DialogueGraphEditor.js](file:///D:/yijian18-engine/editor/DialogueGraphEditor.js) | 858 | DialogueGraphEditor | init, save, importLegacy, selectById | DialogueGraphEditor - 对话图编辑器（P3-1） |

### 代码依赖（按 import 计数）

- 上游：无
- 下游：「编辑器基础设施」(3)
<!-- AUTO-INVENTORY:END -->
