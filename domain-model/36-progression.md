# 角色成长（progression）

> 层：游戏玩法层｜属性、职业、技能树、天赋与成长图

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
### 模块清单（27 个，10,433 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [S09ClassSelectionFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/S09ClassSelectionFlow.js) | 543 | S09ClassSelectionCoordinator<SceneFlowCoordinator> | openEnlistmentDialogue, selectClass, showConfirmation, getConfirmationLayout, updateConfirmationHover, handleConfirmationInput, updateConfirmation, confirmSelection … | 定职前置 |
| [SanguoExperienceFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js) | 224 | SanguoExperienceFlow<SceneFlowCoordinator> | getAttributePointsState, getAvailableAttributePoints, getAllocatedAttribute, restoreAllocatedAttributes, allocateAttributePoint, handleEnemyKilled | ARPG 击杀经验流 |
| [SanguoProgressionPresentationCoordinator.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoProgressionPresentationCoordinator.js) | 105 | SanguoProgressionPresentationCoordinator<SceneFlowCoordinator> |  | 《三国张角传》的成长表现装配 |
| [SanguoProgressionStatsFlow.js](file:///D:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoProgressionStatsFlow.js) | 132 | SanguoProgressionStatsFlow<SceneFlowCoordinator> | installProgressionStatsProjection, projectProgressionStats | 成长效果 → 战斗属性投影层 |
| [AttributeSystem.js](file:///D:/yijian18-engine/src/systems/AttributeSystem.js) | 494 | AttributeData, AttributeEffectCalculator, AttributeSystem | getAttribute, setAttribute, addAttribute, getAllAttributes, resetAttributes, addAvailablePoints, calculateStrengthEffects, calculateAgilityEffects … | 属性点分配系统 - 管理角色的五大属性点分配和效果计算 |
| [ClassSystem.js](file:///D:/yijian18-engine/src/systems/ClassSystem.js) | 861 | ClassData, SpecializationData, ClassSystem | initializeClasses, getClassData, getAllClasses, selectClass, restoreClass, clearClass, syncClassSource, getCharacterClass … | 职业系统 - 管理职业选择、技能树和兵种特化 |
| [AllocationRules.js](file:///D:/yijian18-engine/src/systems/progression/AllocationRules.js) | 194 |  |  | 节点分配与撤销的纯规则校验，不修改任何状态 |
| [GraphDefinition.js](file:///D:/yijian18-engine/src/systems/progression/GraphDefinition.js) | 310 | GraphDefinition | getNode, getAllNodes, size, getNeighbors, getNodesByRegion, getNodesByKind, getChoiceGroupNodes, validate … | 成长图定义（只读） |
| [index.js](file:///D:/yijian18-engine/src/systems/progression/index.js) | 50 |  |  | progression/index.js |
| [LegacyProgressionAdapter.js](file:///D:/yijian18-engine/src/systems/progression/LegacyProgressionAdapter.js) | 420 | LegacyProgressionAdapter | effectResolver, registerGraphs, resolveGraphId, learnSkill, learnTalent, canLearnSkill, canLearnTalent, resetSkillTree … | 旧 API 适配器 |
| [LegacyTreeConverter.js](file:///D:/yijian18-engine/src/systems/progression/LegacyTreeConverter.js) | 189 |  |  | 把旧版硬编码的 SkillTree / TalentTree 节点转换为 GraphDefinition 配置 |
| [NodeDefinition.js](file:///D:/yijian18-engine/src/systems/progression/NodeDefinition.js) | 186 | NodeDefinition | isStart, getEffectsAtRank, getCostsAtRank, validate, toJSON | 成长节点定义（只读） |
| [PointLedger.js](file:///D:/yijian18-engine/src/systems/progression/PointLedger.js) | 177 | PointLedger | grant, grantAll, getAvailable, getSpent, canAfford, spend, refund, serialize … | 成长点数账本 |
| [ProficiencySystem.js](file:///D:/yijian18-engine/src/systems/progression/ProficiencySystem.js) | 274 | ProficiencySystem | getDefinition, getState, gainExperience, serialize, validateSerialized, deserialize | 独立于成长点池的熟练度系统 |
| [ProgressionGraphSystem.js](file:///D:/yijian18-engine/src/systems/progression/ProgressionGraphSystem.js) | 701 | ProgressionGraphSystem | setProfile, isGraphEnabled, registerGraph, registerGraphs, getGraph, getAllGraphs, getGraphsByMode, getState … | 统一成长图系统（S3 内核） |
| [ProgressionProfile.js](file:///D:/yijian18-engine/src/systems/progression/ProgressionProfile.js) | 228 | ProgressionProfile | isEnabled, isPrimary, getEnabledModes, getMode, getPointAliases, getUnlockCondition, getTabOrder, validate … | 成长系统的项目级配置 |
| [ProgressionState.js](file:///D:/yijian18-engine/src/systems/progression/ProgressionState.js) | 158 | ProgressionState | ensureGraph, getRank, setRank, getAllocations, getAllocatedIds, clearGraph, clone, replaceWith … | 角色成长状态 |
| [ProgressManager.js](file:///D:/yijian18-engine/src/systems/ProgressManager.js) | 337 | ProgressManager |  | 进度管理器 |
| [SkillTreeSystem.js](file:///D:/yijian18-engine/src/systems/SkillTreeSystem.js) | 949 | SkillTreeNode, SkillTreeSystem, SkillTree | canLearn, learn, reset, getCurrentEffects, projectCharacterState, initializeSkillTrees, createWarriorSkillTree, createStrategistSkillTree … | 技能树系统 - 管理技能树数据结构、技能点分配和技能解锁 |
| [TalentSystem.js](file:///D:/yijian18-engine/src/systems/TalentSystem.js) | 995 | TalentNode, TalentTree, TalentSystem | canLearn, learn, reset, getCurrentEffects, getNextLevelEffects, getNode, getAllNodes, getNodesByType … | 天赋系统 - 管理角色天赋的解锁、效果计算和重置 |
| [AttributePanel.js](file:///D:/yijian18-engine/src/ui/AttributePanel.js) | 465 | AttributePanel | createPanel, createAttributeItems, createAttributeItem, bindEvents, show, hide, updateDisplay, allocateAttribute … | 属性分配面板UI组件 |
| [GraphViewport.js](file:///D:/yijian18-engine/src/ui/progression/GraphViewport.js) | 258 | GraphViewport | invalidate, setSize, zoomBy, setScale, panBy, reset, toScreen, toGraph … | 成长图视口 |
| [index.js](file:///D:/yijian18-engine/src/ui/progression/index.js) | 20 |  |  | ui/progression/index.js |
| [ProgressionPanel.js](file:///D:/yijian18-engine/src/ui/progression/ProgressionPanel.js) | 659 | ProgressionPanel<UIElement> | onStateChanged, graphOrigin, show, hide, switchTab, getTabRects, getViewportRect, isPointInViewport … | 统一「角色成长」面板 |
| [ProgressionViewModel.js](file:///D:/yijian18-engine/src/ui/progression/ProgressionViewModel.js) | 271 | ProgressionViewModel | profile, setCharacter, getTabs, setActiveTab, getActiveGraphId, getActiveGraphView, getNodeDetail, allocate … | 成长系统 UI 视图模型 |
| [SkillTreePanel.js](file:///D:/yijian18-engine/src/ui/SkillTreePanel.js) | 544 | SkillTreePanel<UIElement> | updateSkillTree, show, hide, toggle, handleClick, handleMouseMove, getNodeAtPosition, handleNodeClick … | 技能树面板 |
| [TalentPanel.js](file:///D:/yijian18-engine/src/ui/TalentPanel.js) | 689 | TalentPanel<UIElement> | updateTalentTree, setCharacter, show, hide, toggle, handleClick, handleMouseMove, getNodeAtPosition … | 天赋面板UI组件 - 显示天赋树界面，支持天赋学习和重置 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(9)、「效果与状态」(8)、「任务、触发、教程与对话」(4)、「UI 框架」(3)、「输入与平台适配」(2)、「军团与大地图战争」(1)
- 下游：「场景运行时」(9)、「三国张角剧情场景流程」(4)、「UI 框架」(3)、「引擎内核与注册表」(2)

### 事件字面量（启发式提取）

- 发布：`classSelected`
- 监听：无

### 内容数据
- 工程字段：progression（object{12}）
- 内容库 `talents`（0 条）：空
- 内容库 `classes`（0 条）：空
<!-- AUTO-INVENTORY:END -->
