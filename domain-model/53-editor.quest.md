# 任务、触发与教程编排编辑器（editor.quest）

> 层：编辑器层｜任务向导、触发器与剧情编排、教程面板、行为与状态事务编辑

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
### 模块清单（16 个，7,628 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [BehaviorEditor.js](file:///D:/yijian18-engine/editor/BehaviorEditor.js) | 580 | BehaviorEditor | init, refresh, invalidateUsageIndex, save | 项目行为目录编辑器 |
| [quest-editor.html](file:///D:/yijian18-engine/editor/quest-editor.html) | — |  |  | 网页入口页面 |
| [QuestEditor.js](file:///D:/yijian18-engine/editor/QuestEditor.js) | 242 | QuestEditor | model, fields, sourceUri, canUndo, canRedo, list, select, definition … | QuestDefinition 的薄编辑适配器 |
| [QuestSceneConditionSync.js](file:///D:/yijian18-engine/editor/QuestSceneConditionSync.js) | 334 |  |  | QuestSceneConditionSync - 任务步骤顺序 ⇄ 场景出生条件（spawnWhen）联动 |
| [QuestWizardEditor.js](file:///D:/yijian18-engine/editor/QuestWizardEditor.js) | 1516 | QuestWizardEditor | init, save | QuestWizardEditor - 任务中心制任务向导（编辑 project.quests[]，Quest v2 Schema） |
| [StateTransactionEditor.js](file:///D:/yijian18-engine/editor/StateTransactionEditor.js) | 621 | StateTransactionEditor | init, save | 表单可编辑的字段；出现其它字段（variants/delayed/selector 等高级语义）时锁定表单、仅 JSON 模式 |
| [storyline-editor.html](file:///D:/yijian18-engine/editor/storyline-editor.html) | — |  |  | 网页入口页面 |
| [transaction-editor.html](file:///D:/yijian18-engine/editor/transaction-editor.html) | — |  |  | 网页入口页面 |
| [TriggerEditor.js](file:///D:/yijian18-engine/editor/TriggerEditor.js) | 2174 | TriggerEditor | init, save, getTriggers, getTriggerById, selectById, refresh, refreshSceneList | TriggerEditor - 事件（触发器）编辑器 |
| [TriggerFlowAnalyzer.js](file:///D:/yijian18-engine/editor/TriggerFlowAnalyzer.js) | 189 |  |  |  |
| [TriggerInteractionPanel.js](file:///D:/yijian18-engine/editor/TriggerInteractionPanel.js) | 428 | TriggerInteractionPanel | render, injectStyles | TriggerInteractionPanel - 交互注册表视图（TriggerEditor 的「交互」页签） |
| [TriggerProjectIndex.js](file:///D:/yijian18-engine/editor/TriggerProjectIndex.js) | 114 | TriggerProjectIndex | getTrigger, getTutorial, compareTriggers, getBindingsForTrigger, getSceneProjection | TriggerProjectIndex - 纯 Trigger 视角的只读编辑器投影 |
| [TriggerStorylinePanel.js](file:///D:/yijian18-engine/editor/TriggerStorylinePanel.js) | 810 | TriggerStorylinePanel | render, revealTrigger, openButtonHelp, injectStyles | TriggerStorylinePanel - 剧情线总览（Trigger 链视图） |
| [TriggerTracePanel.js](file:///D:/yijian18-engine/editor/TriggerTracePanel.js) | 300 | TriggerTracePanel | pushTrace, pushTraces, clear, latestResultByTrigger, toggle, show, hide | TriggerTracePanel - Trigger 执行轨迹面板 |
| [tutorial-editor.html](file:///D:/yijian18-engine/editor/tutorial-editor.html) | — |  |  | 网页入口页面 |
| [TutorialEditorPanel.js](file:///D:/yijian18-engine/editor/TutorialEditorPanel.js) | 320 | TutorialEditorPanel | render, commit, create, validate | Tutorial 详情编辑器；只管理本定义与 steps[]（全 Trigger 化，不再有 FlowGroup 归属） |

### 代码依赖（按 import 计数）

- 上游：「任务、触发、教程与对话」(11)、「编辑器基础设施」(2)、「输入与平台适配」(1)
- 下游：「编辑器基础设施」(3)、「场景编辑器」(1)
<!-- AUTO-INVENTORY:END -->
