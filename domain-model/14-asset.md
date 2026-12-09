# 资源与清单（asset）

> 层：引擎平台层｜资源加载、资产清单（manifest）与图集登记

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
