# 存档与快照（save）

> 层：引擎平台层｜存档服务、快照管理、检查点、存储适配与资源存档范围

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
### 模块清单（14 个，3,505 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [CanonicalSnapshot.js](file:///D:/yijian18-engine/src/core/CanonicalSnapshot.js) | 149 | RuntimeConfigSnapshot, CanonicalSnapshot | fromProject, getDefinitions | Canonical project 中具有稳定 ID、可由仓库查询的定义集合 |
| [AuthoritySnapshotService.js](file:///D:/yijian18-engine/src/core/command/AuthoritySnapshotService.js) | 160 | AuthoritySnapshotService | registerService, capture, validate, restore, asSnapshotProvider | AuthoritySnapshot 聚合器；通知日志不参与业务状态恢复 |
| [SceneGameplaySnapshotRuntime.js](file:///D:/yijian18-engine/src/core/scene/SceneGameplaySnapshotRuntime.js) | 239 | SceneGameplaySnapshotRuntime | capture, validate, restoreFoundations, restoreActors | 为场景通用玩法系统提供稳定快照字段、纯校验和分阶段恢复 |
| [SceneResourceScope.js](file:///D:/yijian18-engine/src/core/scene/SceneResourceScope.js) | 125 | SceneResourceScope | setTimeout, clearTimeout, listen, guard, trackDisposer, add, track, createToken … | 统一管理场景定时器、监听器、清理函数和异步任务有效期 |
| [IndexedDBAdapter.js](file:///D:/yijian18-engine/src/core/snapshot/IndexedDBAdapter.js) | 217 | IndexedDBAdapter | init, saveAsync, loadAsync, removeAsync, listAllSlots | IndexedDB 快照存储适配器 |
| [LocalStorageAdapter.js](file:///D:/yijian18-engine/src/core/snapshot/LocalStorageAdapter.js) | 169 | LocalStorageAdapter | readRaw, writeRaw, save, load, has, remove, getInfo | 快照存储适配器 |
| [SaveGameService.js](file:///D:/yijian18-engine/src/core/snapshot/SaveGameService.js) | 421 | SaveGameService | ready, isUsingIndexedDB, slotId, autoSlotId, setAutoSaveExecutor, requestAutoSave, setCheckpointLoadExecutor, loadCheckpoint … | 多栏位存档服务 |
| [SddProjection.js](file:///D:/yijian18-engine/src/core/snapshot/SddProjection.js) | 131 |  |  | YiJian18-Engine - SDD v3 projection (legacy snapshot ⇄ single document) |
| [SddSaveWiring.js](file:///D:/yijian18-engine/src/core/snapshot/SddSaveWiring.js) | 91 |  |  | YiJian18-Engine - SDD save wiring（documentProjector / snapshotTransformer 工厂） |
| [SddStore.js](file:///D:/yijian18-engine/src/core/snapshot/SddStore.js) | 203 | SddStore | revision, document, getNode, patchNode, subscribe, validate, toJSON, fromJSON | YiJian18-Engine - Single authoritative Save Data Document store |
| [SnapshotManager.js](file:///D:/yijian18-engine/src/core/snapshot/SnapshotManager.js) | 373 | SnapshotManager | register, unregister, getKeys, capture, validate, migrate, restore, save … | 原子检查点 |
| [AutoSaveCore.js](file:///D:/yijian18-engine/src/platform/save/AutoSaveCore.js) | 317 |  |  | 触发器静止窗口（ms） |
| [SavePickerCore.js](file:///D:/yijian18-engine/src/platform/save/SavePickerCore.js) | 645 |  |  | 自动档与手动档统一按保存时间挑选，继续游戏始终恢复最近有效进度 |
| [SaveStorageCore.js](file:///D:/yijian18-engine/src/platform/save/SaveStorageCore.js) | 265 |  |  | 生成不依赖主画布的保底缩略图，保证每个磁盘存档目录始终有图片文件 |

### 代码依赖（按 import 计数）

- 上游：「编辑器基础设施」(1)、「命令、事务与事件总线」(1)、「引擎内核与注册表」(1)
- 下游：「场景运行时」(8)、「任务、触发、教程与对话」(6)、「命令、事务与事件总线」(4)、「引擎内核与注册表」(3)、「三国张角剧情场景流程」(2)、「世界、地形与移动」(1)、「编辑器基础设施」(1)

### 规范模型（`src/data/schema`，`*` 为必填）

| 模型 | 字段 |
|---|---|
| `checkpointPlayer`（CHECKPOINT_PLAYER_SCHEMA） | `entityId*`(string)、`position*`(object)、`classId*`(string)、`health*`(integer)、`maxHealth*`(integer)、`inventory*`(object)、`tools*`(array) |
| `checkpoint`（CHECKPOINT_SCHEMA） | `schemaVersion*`(integer)、`checkpointId*`(string)、`campaignId*`(string)、`createdAt*`(integer)、`currentSceneId*`(string)、`player*`(object)、`storyState*`(object)、`sceneDynamicState*`(object)、`resourceNodes*`(array)、`fieldStructures*`(array)、`vehicles*`(array)、`cityStates*`(array)、`warState*`(object)、`progressionState*`(object)、`appliedBattleResultIds*`(array)、`endingState*`(object) |
<!-- AUTO-INVENTORY:END -->
