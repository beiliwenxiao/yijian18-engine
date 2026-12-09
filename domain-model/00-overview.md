# 领域模型总览与上下文地图

> 状态：第 1 批（提取脚本、上下文划分、总览）已交付，上下文划分待确认；各上下文文档在确认后分批编写。
> 范围：引擎（`src`）、游戏（`example/sanguo_zhangjiao`）、编辑器（`editor`），另含研发脚本（`scripts`）。

## 1. 这套文档解决什么问题

给后续开发提供「先看模型，再读代码」的入口。它回答四类问题：

- 某个功能、物品或数据归哪个领域上下文管，边界在哪里。
- 一个术语在代码里指什么（例如 quest、taskGraph、trigger、tutorial 的区别）。
- 一个上下文的数据契约是什么：策划数据、存档状态、编辑器文档三者如何对应。
- 它和其他上下文有什么关联，新增内容时应该从哪里下手。

阅读顺序：先读本页找到上下文，再只读该上下文的一份文档。每份上下文文档是自包含的，不需要通读全部。

## 2. 两层模型与维护方式

| 层 | 来源 | 内容 | 如何保持最新 |
|---|---|---|---|
| 清单层 | [extract-domain-model.mjs](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs) 生成 | 模块、类型、公开方法、上下文之间的 import 依赖、事件字面量、命令常量、规范模型、触发目录、内容数据 | 重新运行脚本 |
| 语义层 | 手写 | 领域定义、统一语言、实体与聚合、不变式、领域关联、数据契约、扩展点 | 人工维护 |

- 划分规则在 [contexts.json](file:///d:/yijian18-engine/domain-model/contexts.json)：每个上下文声明自己拥有的路径、规范模型和内容数据。
- 全量清单在 [inventory.json](file:///d:/yijian18-engine/domain-model/inventory.json)；各上下文文档末尾的自动清单段是同一份数据按上下文的切片。
- 自动清单段位于两个独占一行的 HTML 注释标记之间，起标记写作「AUTO-INVENTORY:START」，止标记写作「AUTO-INVENTORY:END」。标记之间不要手改；标记之外的内容才是语义层。
- 网页版：首页的「打开领域模型」按钮进入 `domain-model/index.html`，左侧按层列出各上下文，支持搜索，并可用 `#上下文id` 直接定位。页面与页面数据放在独立文件夹 `domain-model/`，数据文件 `domain-model/domain-model.json` 由脚本在更新清单时一并生成。

| 操作 | 命令 | 行为 |
|---|---|---|
| 检查清单是否过期 | `node scripts/extract-domain-model.mjs` | 与现有清单比较并报告差异，不写文件；有差异时退出码为 1 |
| 更新清单 | `node scripts/extract-domain-model.mjs --write` | 写入 `inventory.json`，刷新各文档的自动清单段 |
| 调整划分 | 编辑 `contexts.json` 后执行 `--write` | 脚本会列出未归属的模块和规范模型，应为零 |
| 浏览网页版 | 首页「打开领域模型」按钮，或访问 `/domain-model/index.html` | 只读浏览，内容与各文档一致；文档或清单变化后需执行一次 `--write` 才会同步 |

提取方式与可信度：

| 内容 | 方式 | 可信度 |
|---|---|---|
| 模块、类型、公开方法、import 依赖 | 静态解析源码 | 准确；公开方法按两格缩进的方法签名识别，个别会遗漏或混入 |
| 规范模型、触发目录、标准动作描述符 | 直接读取源模块（`src/data/schema`、`TriggerCatalog`、`ActionDescriptorRegistry`） | 精确 |
| 工程字段、内容库条目 | 读取 `game.project.json` 及其分片 | 精确 |
| 事件字面量 | 按调用上下文里的字符串字面量识别 | 启发式，可能有遗漏或误报，仅作线索 |

## 3. 术语约定

| 术语 | 含义 |
|---|---|
| 上下文 | 一组内聚的领域概念，连同实现它们的代码、拥有的数据、创作这些数据的编辑工具。文档中「上下文」即限界上下文（Bounded Context） |
| 层 | 上下文的分组：引擎平台层（通用能力）、游戏玩法层（这个游戏特有的规则）、编辑器层（创作工具）、研发工具 |
| 定义 | 策划在编辑器里创作、保存在工程文件中的数据，运行时只读 |
| 运行时状态 | 游戏运行中产生、会写入存档的数据 |
| 创作文档 | 编辑器编辑过程中的数据形态，保存时导出为定义 |
| 规范模型 | `src/data/schema` 中带 `id` 与 `fields` 的结构定义（Canonical Schema），是定义、存档、集成三方共用的数据契约 |
| 上游 / 下游 | A 的代码 import 了 B，则 B 是 A 的上游，A 是 B 的下游。这是代码依赖方向；领域关联另见第 5 节 |
| 统一语言 | 上下文内每个术语只对应一个含义，并指向确定的代码与数据落点 |

本项目的领域模型有三个固定视角，每个上下文文档都按这三者描述数据：

```
编辑器（创作文档） ──保存/导出──▶ 定义（工程文件与分片） ──加载──▶ 运行时状态（系统与存档）
        ▲                                                              │
        └──────────────── 编辑器读取运行时结果用于预览 ◀────────────────┘
```

## 4. 上下文地图

共 34 个上下文。定义是依据目录结构、文件名和文件头注释写的初稿，各上下文文档编写时会读实现再校正。

### 4.1 引擎平台层（14 个）

| 编号 | 上下文 | 领域定义（初稿） |
|---|---|---|
| 10 | 引擎内核与注册表 `engine.kernel` | 引擎启动与工程文档加载、通用工具（日志、对象池、随机数、计时）、内容定义注册表；规范模型文件归属此处 |
| 11 | 场景运行时 `scene.runtime` | 场景生命周期、帧更新与渲染管线、系统装配、区块流式加载、场景切换；玩法系统寄宿在这里运行 |
| 12 | ECS 内核 `ecs` | Entity、Component、System 抽象与实体工厂，其余上下文的组件都建在它之上 |
| 13 | 命令、事务与事件总线 `command.transaction` | 所有写操作的统一通道：命令网关、本地权威适配、操作账本、提交后通知、投影与状态版本、状态事务、外部集成边界 |
| 14 | 资源与清单 `asset` | 资产清单（manifest）的结构定义、资源加载、图集登记、场景资源收集 |
| 15 | 渲染 `render` | 2D/3D 渲染后端、相机适配、精灵/阴影/遮挡淡出/粒子等基础绘制 |
| 16 | 动画与骨骼 `animation` | 骨骼资产、姿态采样、动作与方向的解析、状态映射器、序列帧 |
| 17 | 表现配置、特效与音频 `presentation` | 表现档案、区域特效、点击反馈、拖尾、提示呈现、HUD 更新、BGM 与音效 |
| 18 | 输入与平台适配 `input.platform` | 键鼠、手柄、触屏采集，输入动作路由，虚拟摇杆，空中瞄准控制 |
| 19 | UI 框架 `ui.framework` | 面板系统、布局加载、桌面与移动策略、通用控件、HUD 绘制缓存 |
| 20 | 存档与快照 `save` | 存档服务、快照管理、存储适配、检查点、存档范围 |
| 21 | 联机、同步与社交 `network.social` | WebSocket 传输、玩家同步，以及好友、公会、队伍、聊天、PVP、声望 |
| 22 | AI 与行为 `ai` | AI 系统、黑板、拾取行为 |
| 23 | 效果与状态 `effects` | 状态效果、元素、战斗修正管线、修正叠加、区域效果 |

### 4.2 游戏玩法层（13 个）

| 编号 | 上下文 | 领域定义（初稿） |
|---|---|---|
| 30 | 角色、NPC 与实体生命周期 `character` | 玩家与 NPC 实体、阵营规则、属性、交互与查看、死亡倒计时、魂魄复活 |
| 31 | 世界、地形与移动 `world.scene` | 地形碰撞、可落脚与可阻挡跳跃、移动/寻路/跳跃/攀爬/飞行、放置物、空间查询与选取、天气与时间 |
| 32 | 大地图与行军 `world.map` | 世界地图单元格与区域、地图与场景映射、路线图层、行军执行、世界逻辑；含大地图编辑器 |
| 33 | 物品、背包与掉落 `items` | 物品定义与实例状态、背包与容器、掉落与尸体、拾取、商店、倒地掉落 |
| 34 | 装备与强化 `equipment` | 装备槽与穿脱、强化、修理、工具状态 |
| 35 | 采集与生产锻造 `production` | 资源节点（含风险事件与产出区间）、采集、配方、生产锻造 |
| 36 | 角色成长 `progression` | 属性、职业、技能树、天赋、成长图与成长点账本 |
| 37 | 战斗与技能 `combat` | 技能与能力、近战与战斗结算、会战运行时（阵型、地形、规模）、战役入口与结算 |
| 38 | 军团与大地图战争 `war.army` | 兵种、英雄、阵型、军衔、军团编制、军令、同伴小队、城战状态 |
| 39 | 军需、运输与遭遇 `logistics` | 军需补给、粮草账本、运输队与货损、载具、关税与遭遇、围攻状态、救援 |
| 40 | 建设与城镇治理 `town` | 营建施工、建筑、建筑 NPC、营地设施、城镇治理 |
| 41 | 任务、触发、教程与对话 `narrative` | 编排中枢：任务图、触发器、教程、对话、流程组、场景事件、结局、条件表达式 |
| 42 | 三国张角剧情场景流程 `game.story` | 示例游戏的场景基类，以及 S01–S14 各场景的编排代码 |

### 4.3 编辑器层（6 个）与研发工具（1 个）

| 编号 | 上下文 | 领域定义（初稿） |
|---|---|---|
| 50 | 编辑器基础设施 `editor.infra` | 规范文档模型、编辑会话、事务客户端、编辑器文件接口、内容校验、各类资产事务 |
| 51 | 场景编辑器 `editor.scene` | 场景地形、图层、放置物、事件筛选的可视化编辑，场景数据导入导出 |
| 52 | 对话编辑器 `editor.dialogue` | 对话图与对话链的可视化编辑 |
| 53 | 任务、触发与教程编排编辑器 `editor.quest` | 任务向导、触发器与剧情编排、教程面板、行为与状态事务编辑 |
| 54 | 内容库编辑器 `editor.library` | 内容库条目、图片清单、共享图集、切图 |
| 55 | 骨骼编辑器 `editor.skeleton` | 骨骼、槽位、关键帧、曲线、IK 的可视化编辑 |
| 60 | 研发工具 `tooling` | 资产生成、内容审计、探针脚本，以及领域模型的提取脚本与查看页 |

### 4.4 领域关联总图（初稿）

```
编辑器层    editor.scene ──创作──▶ world.scene        editor.library ──创作──▶ items / equipment / production / character / war.army
           editor.quest  ──创作──▶ narrative         editor.dialogue ─创作──▶ narrative
           editor.skeleton ─创作──▶ animation         大地图 / UI 编辑器并入 world.map、ui.framework
                └──────────── 共用 editor.infra（规范文档、事务、校验）与 contexts.json 的划分 ────────────┘

玩法层     narrative（编排中枢：触发器 → 命令 → 领域系统 → 事实事件 → 任务图）
               │
     ┌─────────┼──────────┬──────────────┬───────────────┬───────────────┬──────────────┐
  character   items ⇄ equipment ⇄ production   combat ⇄ effects   war.army ⇄ logistics ⇄ town
     └─────────────── world.scene（地形 / 移动 / 空间）──────── world.map（大地图 / 行军）──────┘

平台层     scene.runtime（宿主，装配各玩法系统）
           command.transaction（写操作统一通道）   save（存档与检查点）   ecs   render   animation   asset
           presentation   input.platform   ui.framework   network.social   ai
```

玩法上下文几乎都通过 `scene.runtime` 寄宿、通过 `command.transaction` 写状态，上图省略了这两条公共依赖；每个上下文实际的上游与下游见其文档的自动清单段。

## 5. 领域关联的类型

各上下文文档的「领域关联」一节统一使用下表的关系类型。

| 类型 | 含义 | 示例 |
|---|---|---|
| 上游 / 下游 | 一方产出定义或事实，另一方消费。箭头指向供给方 | items → equipment（装备引用物品定义） |
| 领域事件 | 一方发布事实事件，另一方订阅。属于发布订阅解耦，不产生代码依赖 | combat 发布 `enemy.killed`，narrative 订阅 |
| 共享内核 | 双方共同维护同一份数据契约 | 规范模型同时约束定义、存档与集成 |
| 防腐层 | 一方用适配器隔离另一方的模型，避免对方的概念渗入 | `LegacyProgressionAdapter`、`WarLogisticsAdapters`、`CommandAdapter` |
| 宿主 | 一方为另一方提供运行环境与装配 | scene.runtime 装配各玩法系统 |
| 创作 | 编辑器上下文为玩法上下文生产定义 | editor.quest → narrative |
| 事务通道 | 一方通过命令与事务上下文执行写操作 | 各玩法系统 → command.transaction |

## 6. 上下文文档模板

每个上下文一份文档，文件名为「编号-上下文 id.md」，例如 `33-items.md`。自动清单段由脚本追加在文末，无需手写。标记以下的小节为语义层，按此模板编写。

```markdown
# <上下文名称>（<id>）

> 层：<层>｜一句话定义

## 1. 领域定义
解决什么问题；负责什么、不负责什么；上游与下游。

## 2. 统一语言
| 术语 | 含义 | 代码落点 | 数据落点 |

## 3. 实体、值对象与聚合
| 聚合 | 聚合根 | 关键不变式 | 落点 |

## 4. 领域事件与命令
发布的领域事件、消费的领域事件、对外命令。

## 5. 领域关联
| 对方上下文 | 关系类型 | 说明 |

## 6. 数据契约
定义（工程文件中的结构）、运行时状态（存档中的结构）、创作文档（编辑器如何编辑）。

## 7. 扩展点
如何新增一类内容：要改哪些文件、编辑器在哪里、校验在哪里。

## 8. 不变式与红线
必须始终成立的规则，以及性能等方面的硬约束。

## 9. 相关规格与规则文档
链接到 .trae/rules、.trae/specs 中的相关文档。
```

## 7. 推进顺序

| 批次 | 内容 | 状态 |
|---|---|---|
| 第 1 批 | 提取脚本、上下文划分、本总览 | 已交付，待确认划分 |
| 第 2 批 | 引擎平台层 14 份：先写 ecs、scene.runtime、command.transaction、save，再写其余 | 未开始 |
| 第 3 批 | 游戏玩法层 13 份：character → world.scene → items → equipment → production → progression → combat → war.army → logistics → town → world.map → narrative → game.story | 未开始 |
| 第 4 批 | 编辑器层 6 份与研发工具 1 份 | 未开始 |

每批完成后单独回报；写某份文档时如发现文件归属有误，直接改 `contexts.json` 并重新提取。

## 8. 待确认事项

1. **上下文数量与合并方式**：现为 34 个。其中三处取舍需要确认：联机与社交合并为一个上下文；「效果与状态」从战斗中单列；示例游戏的剧情流程单列为 `game.story`，不并入 `narrative`。
2. **编辑器的归属方式**：大地图编辑器并入 `world.map`，UI 编辑器并入 `ui.framework`，其余编辑器各自成上下文。另一种做法是所有编辑器都并入被创作的玩法上下文，编辑器层只保留基础设施。
3. **按文件名归属的条目**：少数文件只依据文件名和文件头注释划分，尚未读实现确认，例如 `SceneGroupClearObserver`、`EventSystem`、`DungeonSystem`、`MannedStructureAdapter`、`SystemEditor`。编写对应上下文文档时会逐个核对。

## 9. 提取统计（自动生成，勿手改）

<!-- AUTO-INVENTORY:START -->
| 上下文 | 层 | 模块数 | 行数 | 上游（代码依赖） |
|---|---|---:|---:|---|
| [引擎内核与注册表](file:///D:/yijian18-engine/domain-model/10-engine.kernel.md)（`engine.kernel`） | 引擎平台层 | 22 | 8,031 | narrative(12)、editor.infra(10)、items(4)、command.transaction(4)、save(3)、scene.runtime(3) |
| [场景运行时](file:///D:/yijian18-engine/domain-model/11-scene.runtime.md)（`scene.runtime`） | 引擎平台层 | 26 | 10,815 | world.scene(23)、narrative(18)、combat(15)、logistics(15)、character(13)、engine.kernel(13) |
| [ECS 内核](file:///D:/yijian18-engine/domain-model/12-ecs.md)（`ecs`） | 引擎平台层 | 6 | 1,521 | logistics(5)、character(4)、render(4)、combat(2)、world.scene(2)、items(2) |
| [命令、事务与事件总线](file:///D:/yijian18-engine/domain-model/13-command.transaction.md)（`command.transaction`） | 引擎平台层 | 25 | 3,970 | save(4)、engine.kernel(2)、editor.infra(1)、narrative(1) |
| [资源与清单](file:///D:/yijian18-engine/domain-model/14-asset.md)（`asset`） | 引擎平台层 | 5 | 2,816 | engine.kernel(2)、editor.infra(2)、presentation(1)、animation(1)、world.scene(1) |
| [渲染](file:///D:/yijian18-engine/domain-model/15-render.md)（`render`） | 引擎平台层 | 33 | 9,405 | engine.kernel(5)、animation(4)、ecs(3)、presentation(3)、items(1) |
| [动画与骨骼](file:///D:/yijian18-engine/domain-model/16-animation.md)（`animation`） | 引擎平台层 | 16 | 3,956 | equipment(1)、editor.infra(1)、ecs(1) |
| [表现配置、特效与音频](file:///D:/yijian18-engine/domain-model/17-presentation.md)（`presentation`） | 引擎平台层 | 28 | 8,358 | render(5)、engine.kernel(3)、editor.infra(2)、world.scene(1)、items(1)、input.platform(1) |
| [输入与平台适配](file:///D:/yijian18-engine/domain-model/18-input.platform.md)（`input.platform`） | 引擎平台层 | 16 | 5,093 | engine.kernel(4)、render(1)、character(1)、ui.framework(1) |
| [UI 框架](file:///D:/yijian18-engine/domain-model/19-ui.framework.md)（`ui.framework`） | 引擎平台层 | 28 | 14,120 | input.platform(10)、narrative(7)、combat(6)、engine.kernel(4)、world.map(4)、items(4) |
| [存档与快照](file:///D:/yijian18-engine/domain-model/20-save.md)（`save`） | 引擎平台层 | 14 | 3,505 | editor.infra(1)、command.transaction(1)、engine.kernel(1) |
| [联机、同步与社交](file:///D:/yijian18-engine/domain-model/21-network.social.md)（`network.social`） | 引擎平台层 | 16 | 9,006 | engine.kernel(7)、input.platform(2)、asset(1)、ui.framework(1)、scene.runtime(1) |
| [AI 与行为](file:///D:/yijian18-engine/domain-model/22-ai.md)（`ai`） | 引擎平台层 | 4 | 1,228 | ecs(1)、engine.kernel(1)、character(1)、combat(1) |
| [效果与状态](file:///D:/yijian18-engine/domain-model/23-effects.md)（`effects`） | 引擎平台层 | 15 | 3,812 | engine.kernel(5)、ui.framework(2)、ecs(1)、world.scene(1)、render(1)、combat(1) |
| [角色、NPC 与实体生命周期](file:///D:/yijian18-engine/domain-model/30-character.md)（`character`） | 游戏玩法层 | 27 | 7,637 | engine.kernel(7)、ui.framework(7)、ecs(5)、world.scene(2)、input.platform(1)、scene.runtime(1) |
| [世界、地形与移动](file:///D:/yijian18-engine/domain-model/31-world.scene.md)（`world.scene`） | 游戏玩法层 | 34 | 15,726 | engine.kernel(10)、input.platform(8)、presentation(4)、ecs(3)、render(3)、war.army(2) |
| [大地图与行军](file:///D:/yijian18-engine/domain-model/32-world.map.md)（`world.map`） | 游戏玩法层 | 20 | 12,918 | world.scene(6)、ui.framework(4)、editor.infra(4)、narrative(3)、war.army(2)、editor.scene(2) |
| [物品、背包与掉落](file:///D:/yijian18-engine/domain-model/33-items.md)（`items`） | 游戏玩法层 | 26 | 10,746 | ui.framework(7)、ecs(5)、input.platform(5)、engine.kernel(3)、equipment(2)、character(2) |
| [装备与强化](file:///D:/yijian18-engine/domain-model/34-equipment.md)（`equipment`） | 游戏玩法层 | 9 | 3,515 | engine.kernel(4)、ui.framework(3)、ecs(1) |
| [采集与生产锻造](file:///D:/yijian18-engine/domain-model/35-production.md)（`production`） | 游戏玩法层 | 7 | 1,810 | input.platform(3)、ecs(1)、engine.kernel(1)、animation(1)、equipment(1)、ui.framework(1) |
| [角色成长](file:///D:/yijian18-engine/domain-model/36-progression.md)（`progression`） | 游戏玩法层 | 27 | 10,433 | engine.kernel(9)、effects(8)、narrative(4)、ui.framework(3)、input.platform(2)、war.army(1) |
| [战斗与技能](file:///D:/yijian18-engine/domain-model/37-combat.md)（`combat`） | 游戏玩法层 | 34 | 13,868 | ui.framework(9)、engine.kernel(8)、input.platform(7)、war.army(3)、presentation(2)、effects(2) |
| [军团与大地图战争](file:///D:/yijian18-engine/domain-model/38-war.army.md)（`war.army`） | 游戏玩法层 | 16 | 8,727 | scene.runtime(3)、effects(3)、ecs(2)、engine.kernel(2)、ui.framework(2)、logistics(1) |
| [军需、运输与遭遇](file:///D:/yijian18-engine/domain-model/39-logistics.md)（`logistics`） | 游戏玩法层 | 23 | 7,686 | ui.framework(3)、input.platform(3)、ecs(2)、items(1)、ai(1)、character(1) |
| [建设与城镇治理](file:///D:/yijian18-engine/domain-model/40-town.md)（`town`） | 游戏玩法层 | 9 | 5,395 | ui.framework(2)、ecs(1)、war.army(1)、world.scene(1)、items(1) |
| [任务、触发、教程与对话](file:///D:/yijian18-engine/domain-model/41-narrative.md)（`narrative`） | 游戏玩法层 | 58 | 17,561 | input.platform(12)、engine.kernel(9)、save(6)、command.transaction(6)、ui.framework(5)、world.scene(4) |
| [三国张角剧情场景流程](file:///D:/yijian18-engine/domain-model/42-game.story.md)（`game.story`） | 游戏玩法层 | 24 | 18,424 | narrative(33)、scene.runtime(28)、combat(22)、presentation(18)、ui.framework(18)、character(18) |
| [编辑器基础设施](file:///D:/yijian18-engine/domain-model/50-editor.infra.md)（`editor.infra`） | 编辑器层 | 38 | 11,738 | editor.scene(12)、engine.kernel(9)、editor.library(8)、world.map(7)、ui.framework(6)、narrative(3) |
| [场景编辑器](file:///D:/yijian18-engine/domain-model/51-editor.scene.md)（`editor.scene`） | 编辑器层 | 13 | 16,861 | editor.infra(5)、presentation(5)、world.scene(5)、narrative(3)、world.map(2)、engine.kernel(2) |
| [对话编辑器](file:///D:/yijian18-engine/domain-model/52-editor.dialogue.md)（`editor.dialogue`） | 编辑器层 | 3 | 1,223 |  |
| [任务、触发与教程编排编辑器](file:///D:/yijian18-engine/domain-model/53-editor.quest.md)（`editor.quest`） | 编辑器层 | 16 | 7,628 | narrative(11)、editor.infra(2)、input.platform(1) |
| [内容库编辑器](file:///D:/yijian18-engine/domain-model/54-editor.library.md)（`editor.library`） | 编辑器层 | 7 | 4,835 | editor.infra(1) |
| [骨骼编辑器](file:///D:/yijian18-engine/domain-model/55-editor.skeleton.md)（`editor.skeleton`） | 编辑器层 | 9 | 8,989 | animation(10) |
| [研发工具](file:///D:/yijian18-engine/domain-model/60-tooling.md)（`tooling`） | 研发工具 | 125 | 25,025 | animation(53)、editor.infra(3)、narrative(2) |

- 共 34 个上下文、779 个模块、296,381 行（不含测试）。
- 未归属模块：无。
- 未归属规范模型：无。
<!-- AUTO-INVENTORY:END -->
