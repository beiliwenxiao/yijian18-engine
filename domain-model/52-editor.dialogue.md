# 对话编辑器（editor.dialogue）

> 层：编辑器层｜对话定义（dialogues[]）的节点图编辑，与跨对话接线的总览校验

## 1. 领域定义

本上下文回答「一段对话如何被写进工程、如何看出它接进了剧情网」。核心是编辑 `dialogues[]` 定义（节点图 + 选项分支 + 对话框演出配置）交给运行时装配，并提供对话链视图：每个对话一张卡片，展示启动来源、监听它的 dialogueChoice/dialogueEnd 触发器与去向对话，断线红/黄高亮——沉淀自 2026-11-03 乞讨链断链事故（跨 dialogues/triggers/quests 三文件手工接线漏一环静默不可见，见 [DialogueChainView.js](file:///d:/yijian18-engine/editor/DialogueChainView.js#L13-L23) 头注释）。

**负责**：对话的增删改查与节点/选项编辑、演出配置与启用停用、从旧数据 DialogueData.json 非破坏导入、对话 id 改名的引用级联、链视图接线校验（镜像引擎规则）、经共享规范会话的保存。

**不负责**：对话的运行时播放（DialogueSystem/DialogueBox，归 narrative）；触发器与任务本身的编辑（editor.quest 的 TriggerEditor/QuestWizardEditor）；对话图引用校验的权威执行（在 GameLoader 装配期由引擎完成，编辑器只做镜像提示）；对话没有预览/试听功能——确认实际效果须进游戏。

**上游与下游**：上游是 editor.infra（共享 CanonicalEditorSession 与保存事务链；GameEditor 把本编辑器作为页签嵌入）。无代码下游；它生产的 `dialogues[]` 由 narrative 消费（GameLoader 装配进 DialogueSystem）。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 对话定义 | dialogues[] 条目：id/title/scene/startNode/nodes/presentation/enabled | [DialogueGraphEditor.js](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L13-L27) 头注释即数据契约 | `project/dialogues.json` |
| 对话节点 | 单跳 nextNode 或 choices 分支；入口节点由 startNode 指定 | [DialogueGraphEditor.js](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L544-L592) 节点卡片 | `nodes{ nodeId: node }` |
| 选项 choice | choices[] 条目；choice.id 是 dialogueChoice 触发器按 choiceId 过滤的关联键 | [DialogueSystem.js](file:///d:/yijian18-engine/src/systems/DialogueSystem.js#L301-L312) 派发 dialogueChoice 事件 | `nodes.*.choices[]` |
| 对话链（wiring） | 跨对话接线模型：启动来源/监听触发器/去向 + 问题清单；纯函数派生、只读 | [DialogueChainView.js](file:///d:/yijian18-engine/editor/DialogueChainView.js#L83-L216) | 读 dialogues+triggers+quests |
| 孤儿对话 | 无任何启动来源且未声明 runtimeStarted，永远不会触发 | [DefinitionRepository.js](file:///d:/yijian18-engine/src/core/DefinitionRepository.js#L193-L196)（编辑器镜像同规则） | 校验告警 |
| 悬空引用 | startNode/nextNode/choice.nextNode 指向不存在节点；触发器监听不存在的对话 | [DialogueChainView.js](file:///d:/yijian18-engine/editor/DialogueChainView.js#L161-L173) | 校验错误 |
| 演出配置 presentation | boxType 四型（narration/portrait/halfBody/fullBody）+ 三套美术路径 | [DialogueGraphEditor.js](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L737-L754) | `dialogue.presentation` |
| 启用停用 enabled | enabled:false 的对话装配时直接跳过，不进 DialogueSystem | [GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L358) | `dialogue.enabled` |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 对话定义集合 | DialogueGraphEditor.dialogues（工程 dialogues[] 的工作副本，经共享会话 patch 提交） | id 唯一；id 改名必须级联全部引用点（triggers/quests/scenarios）；保存前 choice.if/do 的 JSON 必须可解析 | [save](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L74-L116)、[引用点扫描](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L201-L259)、[JSON 守卫](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L822-L832) |
| 单条对话定义 | dialogue 条目 | startNode 指向存在的节点；节点引用闭合；删除节点前级联清空指向它的引用；等于默认值的字段不落盘 | [_commitDetail](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L691-L798)、[级联清理](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L672-L688) |
| 接线模型 | buildDialogueWiring 产物（值对象） | 只读派生自 dialogues/triggers/quests，不回写数据 | [DialogueChainView.js](file:///d:/yijian18-engine/editor/DialogueChainView.js#L83-L216) |

## 4. 领域事件与命令

**无领域事件**：编辑器不接入事件总线，不发布也不消费领域事件；与外界的交互只有方法调用、保存结果对象与 toast/状态栏提示。

对外入口：

| 入口 | 说明 |
|---|---|
| DialogueGraphEditor：`init` / `save` / `importLegacy` / `selectById` | selectById 是 deep-link 定位入口（任务向导「🔗 对话图编辑」跳转，[QuestWizardEditor.js](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L545)）；save 返回 `{ok, committed, status, code}` |
| DialogueChainView：`render(model)` / `setFilter`；导出 `buildDialogueWiring` / `collectActionSteps` | collectActionSteps 展开 branch 分支容器，与引擎触发器 _runSteps 同构（[L44-L57](file:///d:/yijian18-engine/editor/DialogueChainView.js#L44-L57)） |

保存命令链（本上下文的唯一对外写命令）：编辑器只 patch 共享工作副本——`canonicalSession.patch('dialogues', …)`（id 级联时再 patch 'triggers'/'quests'，[L83-L88](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L83-L88)）→ `canonicalSession.save()` → editor.infra 的 [EditorSceneCommandService.save](file:///d:/yijian18-engine/editor/EditorSceneCommandService.js#L234)（完整候选校验）→ [CanonicalTransactionClient](file:///d:/yijian18-engine/editor/CanonicalTransactionClient.js#L28-L47) POST `/api/canonical-transaction` 磁盘事务提交，一次 save 多分片落盘。

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| narrative | 创作 | 生产 dialogues[] 定义；运行时由 GameLoader 装配（enabled:false 跳过，[GameLoader.js](file:///d:/yijian18-engine/src/core/GameLoader.js#L352-L378)）进 DialogueSystem。编辑器反向读取 triggers/quests 做引用标注（[_questReferenceLabels](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L177-L193)）与改名级联；链视图消费 dialogueChoice/dialogueEnd 触发器语义 |
| engine.kernel | 上游 / 下游 | 对话图引用校验的权威在 GameLoader 装配期：[validateDialogueGraph](file:///d:/yijian18-engine/src/core/DefinitionRepository.js#L172-L228) 悬空引用/choiceId 不存在为错误阻断装配，孤儿对话/未过滤选项为告警（[不阻断运行](file:///d:/yijian18-engine/src/core/GameLoader.js#L653-L659)）。编辑器不 import 该模块，靠链视图镜像其规则 |
| editor.infra | 上游 / 下游 | 双向依赖：本编辑器消费共享会话（[EditorShared._canonicalEditorSession](file:///d:/yijian18-engine/editor/EditorShared.js#L502-L513)）与保存事务链；editor.infra 的 GameEditor 又以 dialogue-editor 页签嵌入本编辑器并注入会话（[EditorInteraction.js](file:///d:/yijian18-engine/editor/EditorInteraction.js#L258-L267)），兼有宿主性质 |
| editor.quest | 上游 / 下游 | 任务向导 dialogue 步骤的 deep-link 跳到本编辑器 selectById（[QuestWizardEditor.js](file:///d:/yijian18-engine/editor/QuestWizardEditor.js#L983)）；反向无依赖 |

## 6. 数据契约

**定义（工程文件）**：`dialogues[]`（工程顶层键，分片 `project/dialogues.json`，现为 58 条）。条目结构：

- 对话级：`id`、`title`、`scene`（旧导入数据还有 `act`）、`enabled`（缺省启用，false 时装配跳过）、`startNode`、`nodes`、`presentation`、`runtimeStarted`（引擎代码直启豁免孤儿告警）、`flowGroupId`/`sceneEventId`（兼容双轨，编辑器不产出）。
- 节点级：`speaker`、`portrait`、`text`、`voice`（可选，进节点自动播旁白配音，[DialogueBox.js](file:///d:/yijian18-engine/src/ui/DialogueBox.js#L832-L852) 消费）、`nextNode`（无选项时单跳）或 `choices[]`：`{id, text, nextNode, if?, do?}`。
- 无 Canonical Schema——结构契约由 DialogueSystem.registerDialogue 与 DefinitionRepository.validateDialogueGraph 约定，contexts.json 未登记对话规范模型。
- `choice.if`/`choice.do`：编辑器可填（ExpressionEngine 条件/动作序列），但运行时当前无消费方——选项副作用的实际执行路径是 dialogueChoice 触发器（when.params.id/choiceId 过滤 → do 动作链）。填写它们不影响运行时。

**运行时状态**：对话无权威服务段；对话会话投影、history、completedDialogues 作为 `data.game.dialogue` 随存档采集树入档（归 narrative，编辑器不读写）。

**创作文档**：列表（启用/场景筛选、任务引用标注）+ 节点卡片表单 + 链视图三个面；所有「等于默认值」的字段保存时删除（presentation 全默认、enabled 勾选、voice 留空、scene 留空），保持 JSON 干净。

## 7. 扩展点

**新增节点级字段**（如配音之外的新属性）：三处成对改——[节点卡片表单](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L544-L592)、[表单写回 _commitDetail](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L691-L798)（注意默认值剥离）、运行时消费方（DialogueSystem/DialogueBox）。

**新增对话框演出类型**：扩 boxType 白名单两处——编辑器下拉（[L510-L511](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L510-L511)）与 DialogueBox 渲染分支；对话级美术路径字段同步加进 presentation 表单与写回。

**新增接线校验规则或启动来源类型**：必须双端同步——编辑器侧 [buildDialogueWiring](file:///d:/yijian18-engine/editor/DialogueChainView.js#L83-L216)（sources 收集 + issues 判定）与引擎侧 [collectDialogueStartSources + validateDialogueGraph](file:///d:/yijian18-engine/src/core/DefinitionRepository.js#L136-L161)；模块头注释明确「改一边必须改另一边」。改动后跑 DialogueChainView.test.js 与 DialogueGraphEditor.cascade.test.js。

**新增对话**：列表新增（[_addDialogue](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L800-L810)）或 [importLegacy](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L122-L158) 从 DialogueData.json 批量导入（非破坏合并：只追加/覆盖同 id，不写旧文件）。

## 8. 不变式与红线

- 校验规则双端镜像：编辑器链视图与引擎加载期校验是同一套规则的两份实现，改一边必须改另一边，否则「编辑器所见」与「装配结果」漂移。
- id 改名必须级联：有引用时确认后同步更新全部引用点并一并提交对应分片；无级联检查的删除对话（[_deleteDialogue](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L812-L819) 只 splice）会留下悬空监听——靠链视图与加载期校验兜底暴露。
- 节点删除前级联清空指向它的 nextNode/choice.nextNode，防悬空引用。
- 保存前 JSON 语法守卫：choice.if/do 任一不可解析即拒绝保存（invalidJson）。
- 数据只经共享 CanonicalEditorSession patch 提交（[_load](file:///d:/yijian18-engine/editor/DialogueGraphEditor.js#L62-L72) 缺会话直接抛 TypeError），编辑器不私有读写工程文件。
- 校验分两层：保存时 editor.infra 做完整候选校验（schema 与引用闭合）；对话图引用校验的权威在 GameLoader 装配期（错误阻断、告警不阻断）。
- enabled:false 是停用不是删除——定义仍在分片中，链视图与引用标注照常可见。

## 9. 相关规格与规则文档

- [quest-center-design.md](file:///d:/yijian18-engine/.trae/rules-archive/quest-center-design.md)：P6 指出对话图编辑器是「编辑器四段割裂」之一；3.2 节 Quest v2 的 dialogue 步骤（dialogueId）是任务向导 deep-link 本编辑器的契约来源。
- [s02-rescue-campaign-design.md](file:///d:/yijian18-engine/.trae/rules-archive/s02-rescue-campaign-design.md)：第 5/6 节的对话清单与 dialogueChoice 触发器接线（跨 dialogues/triggers/quests 三文件）正是对话链视图针对的事故场景（乞讨链断链）。
- [s01-s02-story-revision.md](file:///d:/yijian18-engine/.trae/rules-archive/s01-s02-story-revision.md)：对话文案层改写清单（dialogue.s02.prologue/awakening 等），机制不动——改文案走本编辑器。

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
