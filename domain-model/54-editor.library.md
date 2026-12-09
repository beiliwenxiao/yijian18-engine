# 内容库编辑器（editor.library）

> 层：编辑器层｜内容库（物品、NPC 等）、图片清单、共享图集与切图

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
### 模块清单（7 个，4,835 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [ImageSlicer.js](file:///D:/yijian18-engine/editor/ImageSlicer.js) | 1015 | ImageSlicer | loadImage, fitToContainer, zoom, render, renderSlices, renderDrawPreview, addSlice, getSliceAt … | ImageSlicer - 图片分割工具 |
| [item-reference.html](file:///D:/yijian18-engine/editor/item-reference.html) | — |  |  | 网页入口页面 |
| [library-editor.html](file:///D:/yijian18-engine/editor/library-editor.html) | — |  |  | 网页入口页面 |
| [LibraryEditor.js](file:///D:/yijian18-engine/editor/LibraryEditor.js) | 3542 | LibraryEditor | init, save | LibraryEditor - 内容库编辑器（P2-2） |
| [LibraryItemImageCommandService.js](file:///D:/yijian18-engine/editor/LibraryItemImageCommandService.js) | 108 | LibraryItemImageCommandService | save | 内容库物品图片的唯一浏览器提交服务 |
| [ManifestImageCatalog.js](file:///D:/yijian18-engine/editor/ManifestImageCatalog.js) | 84 |  |  | 规范化 canonical game.project.json 路径，供编辑器 Manifest 目录共享使用 |
| [SharedAtlasCommandService.js](file:///D:/yijian18-engine/editor/SharedAtlasCommandService.js) | 86 | SharedAtlasCommandService | save | 当前游戏共享图集 catalog 的唯一浏览器提交服务 |

### 代码依赖（按 import 计数）

- 上游：「编辑器基础设施」(1)
- 下游：「编辑器基础设施」(8)、「场景编辑器」(2)
<!-- AUTO-INVENTORY:END -->
