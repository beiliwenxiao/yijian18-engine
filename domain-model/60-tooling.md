# 研发工具（tooling）

> 层：研发工具｜领域模型体系（提取脚本与查看页）、程序化资产生成与清单登记、内容审计与一次性迁移、实机探针——全部只服务开发流程，不参与游戏运行时

## 1. 领域定义

解决的问题是：改工程数据、造占位资产、核对内容、采集运行时证据、维护领域模型文档这一类工作必须动盘，但既不属于任何运行时系统，也不适合走编辑器界面。它们统一落在仓库根目录的命令行脚本（`scripts/`）与领域模型查看页（`domain-model/`），用 node 直接运行，产物是工程数据文件或研发报告，运行时一律不加载。

**负责**

- 领域模型体系：清单层提取器 [extract-domain-model.mjs](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L14-L21)（静态扫描源码与内容数据，生成 inventory.json、刷新各文档自动清单段并生成网页数据）；划分规则文档 contexts.json（手维护）；网页查看器 [DomainModelViewer.js](file:///d:/yijian18-engine/domain-model/DomainModelViewer.js#L13-L21) 与 [index.html](file:///d:/yijian18-engine/domain-model/index.html#L87-L101)。
- 工程数据的一次性迁移：[split-game-project-shards.mjs](file:///d:/yijian18-engine/scripts/split-game-project-shards.mjs#L9-L12) 把 game.project.json 的大字段切分为 project/ 分片（已执行，幂等防重入）。
- 程序化资产生成：部件图、图标、头像、水面纹理、音效与 BGM、骨骼 JSON、骨架模板与动作预设；产物直接落盘并幂等登记清单。
- 清单登记与对位校准：register-weapon-parts.mjs、migrateRuntimeImages.mjs、tune-armor-slot-offsets.mjs。
- 内容审计与静态完整性扫描：只读核对清单登记、引用闭合、任务图出边、触发器 when 错位。
- 实机探针与性能基线：驱动真实 Chrome 复现玩法链路、注入虚拟手柄、采样帧耗时。
- 版权头审计门的命令行包装 [runJavaScriptAudit.mjs](file:///d:/yijian18-engine/scripts/runJavaScriptAudit.mjs#L1-L6)。

**不负责**

- 单元测试与独立测试页面（Vitest 与 test/ 目录）。探针采集的是实机证据，不是测试框架的替代。
- 运行时行为。被游戏加载的代码不归本上下文；运行时不 import 脚本（唯一例外见第 5 节）。
- 编辑器界面与编辑器文件接口。数据经编辑器写入归编辑器层；脚本绕过文件接口直接改盘只是另一条写盘通道，数据归属不变。
- 资产的运行时加载与缓存，归「资源与清单」。

**上游与下游**

- 上游：骨骼类脚本 import 动画模块（解析、采样、校验）保证「脚本数学 = 渲染器数学」；审计门与 Spine 导出调用 src/dev 的工具；任务编译校验调用 quest 运行时；提取器动态 import 分片合并模块。
- 下游：几乎没有。唯一反向依赖是编辑器骨架绑定向导复用切片管线里的纯函数库（见第 5 节）。

对总览初稿的修正：初稿概括为「资产生成、内容审计、探针脚本，以及领域模型的提取脚本与查看页」，方向正确；补充两点——本上下文还包括一次性数据迁移与清单登记校准；且领域模型体系自身的数据（contexts.json、inventory.json、domain-model.json）是本上下文拥有并维护的定义数据，不是运行时定义。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 研发脚本 | 用 node 命令行运行的独立工具；文件头块注释就是用途与用法说明，提取器取其首句作清单「说明」列 | scripts/ 下 kebab-case 的 .mjs | 各自产物 |
| 清单层 | 提取器静态扫描生成的模块、依赖、事件字面量与内容统计，人工不修改 | [extract-domain-model.mjs](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L14-L21) | inventory.json、各文档的自动清单段 |
| 语义层 | 自动标记之外手写的第 1–9 节 | 各上下文文档 | NN-上下文id.md |
| 划分规则 | 每个上下文声明的路径、规范模型与内容数据；按声明顺序做 glob 首个命中 | [expand 与 globToRegExp](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L70-L84) | contexts.json |
| 自动清单段 | 两个 HTML 注释标记之间、由脚本整体替换的清单切片 | [inject](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L355-L359) | 各文档标记之间 |
| 网页查看器 | 渲染文档 Markdown 子集的只读页面，支持按层分组、搜索高亮与 #上下文id 定位 | [renderMarkdown](file:///d:/yijian18-engine/domain-model/DomainModelViewer.js#L129-L183) | domain-model.json |
| 幂等登记 | 生成脚本重跑不产生重复清单条目、不冲掉人工改动 | 各 gen- 脚本 | assets/manifests/assets.json |
| 真美术保护标记 | 占位生成脚本检测到该标记即整脚本跳过，防止重跑把真美术冲回占位默认 | [gen-skirt-girl-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-skirt-girl-skeleton.mjs#L40-L47) | skirt-girl/parts/.real-art |
| 实机探针 | Playwright 或 puppeteer 驱动真实浏览器采集运行时证据的脚本，前置本地 dev server | probe-、smoke- 前缀脚本 | 标准输出、Temp 预览图 |
| 一次性迁移 | 已执行过的迁移靠自检幂等防重入 | [split-game-project-shards.mjs](file:///d:/yijian18-engine/scripts/split-game-project-shards.mjs#L25-L28)；normalize-player-skeleton-space.mjs 以 meta.coordinateSpace 标记跳过 | 工程与骨架 JSON |
| 对位校准 | 按渲染器同款变换链反算槽位偏移并写回骨架 JSON，换美术后重跑即重新对位 | [tune-armor-slot-offsets.mjs](file:///d:/yijian18-engine/scripts/tune-armor-slot-offsets.mjs#L13-L25) | 骨架 JSON |

## 3. 实体、值对象与聚合

对脚本体上下文，聚合按脚本组描述；「聚合根」是约束该组行为的核心脚本或规则文件。

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 领域模型清单 | extract-domain-model.mjs | 清单只由脚本再生；检查模式发现差异时报告并退出码 1；只有 --write 才落盘；缺文档的上下文在 --write 时才生成骨架 | [检查与写入分支](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L545-L557)、[骨架生成](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L475-L483) |
| 划分规则 | contexts.json | 每个模块与规范模型恰好归属一个上下文；调整后重跑 --write 应零「未归属」 | [contexts.json](file:///d:/yijian18-engine/domain-model/contexts.json#L516-L524) |
| 生成脚本集 | 各 gen-／generate-／build- 脚本 | 幂等（重跑结果一致）；写盘前后做 JSON 自校验；真美术保护优先于占位生成 | scripts/ |
| 校准与迁移脚本集 | tune-／apply-／migrate-／bind-／calibrate- 脚本 | 复用引擎模块求值，不复制渲染数学；一次性迁移带坐标版本等幂等标记 | scripts/、scripts/skeleton-pipeline/ |
| 审计脚本集 | audit-／check-／scan-／verify- 脚本 | 只读工程数据，只向标准输出或报告文件写结果；发现问题置非零退出码 | scripts/ |
| 探针脚本集 | probe-／smoke- 脚本 | 只采集证据不改工程数据；浏览器事件（pageerror 等）不是领域事件 | scripts/ |
| 查看页 | DomainModelViewer.js | 只读渲染；数据文件缺失时提示先运行提取脚本的 --write | [mountDomainModelViewer](file:///d:/yijian18-engine/domain-model/DomainModelViewer.js#L220-L230) |

## 4. 领域事件与命令

- 发布的领域事件：没有。脚本不接事件总线。
- 消费的领域事件：没有。自动清单段里「监听：console、pageerror、response」是提取启发式把探针注册的浏览器事件当成了领域事件，属已知误报。
- 对外命令：脚本没有方法级入口，对外接口是命令行参数。

| 入口 | 调用 | 说明 |
|---|---|---|
| 检查清单过期 | `node scripts/extract-domain-model.mjs` | 与现有清单比较并报告差异，不写文件；退出码 1 表示有差异 |
| 更新清单 | `node scripts/extract-domain-model.mjs --write` | 写 inventory.json，刷新各文档自动清单段与网页数据 |
| 切分工程分片 | `node scripts/split-game-project-shards.mjs` | 一次性迁移；已有 shards 声明即退出 |
| 图片迁移 | `node scripts/migrateRuntimeImages.mjs --plan|--convert|--apply` | 三段式：先出计划再执行（[参数约定](file:///d:/yijian18-engine/scripts/migrateRuntimeImages.mjs#L17-L18)） |
| 防具对位 | `node scripts/tune-armor-slot-offsets.mjs [骨架] [--apply]` | 不带 --apply 只打印结果 |
| Spine 导出 | `node scripts/export-skeleton-spine.mjs <projectRoot> <skeletonFile> [outDir]` | 输出 Spine 3.8 JSON、合成图集与有损项报告 |
| 版权审计 | `node scripts/runJavaScriptAudit.mjs` | 输出 JSON 报告，退出码随结果 |
| 实机探针 | `node scripts/probe-*.mjs`、`node scripts/smoke-*.mjs` | 前置本地 dev server（多数 3000 端口，3D 冒烟 3457，见 [smoke-3d-boot.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-boot.mjs#L1-L4)）；帧画像探针可传采样窗口与场景 id |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| 动画与骨骼 | 上游 / 下游 | 骨骼类脚本 import 它的解析、采样与校验模块，保证脚本数学与渲染器一致（[tune-armor-slot-offsets.mjs](file:///d:/yijian18-engine/scripts/tune-armor-slot-offsets.mjs#L31-L32)）。自动清单统计上游 import 计数 53，是本上下文最重的一条依赖 |
| 编辑器基础设施 | 上游 / 下游 | 版权审计门调用 src/dev/JavaScriptAuditGate；Spine 导出调用 src/dev/SkeletonSpineExporter（[export-skeleton-spine.mjs](file:///d:/yijian18-engine/scripts/export-skeleton-spine.mjs#L41-L43)）；骨架校验脚本调用 src/core/validation。下游一条：编辑器骨架绑定向导复用切片管线纯函数库 [SkeletonBindService.js](file:///d:/yijian18-engine/src/dev/SkeletonBindService.js#L27)，即自动清单里的下游 editor.infra(1) |
| 任务、触发、教程与对话 | 上游 / 下游 | 任务编译的离线校验直接调用 quest 运行时与事实目录：[verify-s01-quest-compile.mjs](file:///d:/yijian18-engine/scripts/verify-s01-quest-compile.mjs#L23-L24) |
| 引擎内核与注册表 | 上游 | 提取器动态 import 分片合并模块读取整份工程：[extract-domain-model.mjs](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L220-L222)；因是动态 import，未进入自动清单的依赖统计 |
| 资源与清单 | 创作 | 生成脚本按清单条目结构幂等登记资产（文本锚点插入，[register-weapon-parts.mjs](file:///d:/yijian18-engine/scripts/register-weapon-parts.mjs#L13-L22)）；审计脚本反向核对清单（[audit-assets.mjs](file:///d:/yijian18-engine/scripts/audit-assets.mjs#L1-L8)） |
| 各玩法上下文 | 创作、审计 | 生成脚本产出的定义与资产被玩法上下文消费；审计与扫描脚本只读它们拥有的内容数据核对引用闭合：[audit-s02-m35.mjs](file:///d:/yijian18-engine/scripts/audit-s02-m35.mjs#L13-L22)、[scan-mainline-chain.mjs](file:///d:/yijian18-engine/scripts/scan-mainline-chain.mjs#L1-L6)；探针针对 S01/S02 剧情链采集实机证据 |
| 编辑器层各上下文 | 边界 | 脚本与编辑器是改盘的两条平行通道：编辑器走文件接口事务（清单与图集在编辑器侧仅限专用事务），脚本直接改盘不受此限，但必须幂等并自校验 |

## 6. 数据契约

- 定义（脚本读写的工程数据）：
  - 资产清单 assets/manifests/assets.json：生成脚本幂等 upsert 条目；登记类脚本做锚点插入并在写盘后 JSON 自校验（[register-weapon-parts.mjs](file:///d:/yijian18-engine/scripts/register-weapon-parts.mjs#L63-L66)）。
  - 骨骼资产 JSON 与部件 PNG（assets/skeletons、assets/images/）：生成脚本同时写图片、JSON 与清单三处并保持一致，资产 ID 与文件名同构（[gen-skirt-girl-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-skirt-girl-skeleton.mjs#L13-L30) 的命名即契约）；真美术切片管线复切部件并校正枢轴（[slice-skirt-girl-art.mjs](file:///d:/yijian18-engine/scripts/slice-skirt-girl-art.mjs#L13-L29)）。
  - 骨架模板与动作预设（assets/skeletons/templates、anim-presets）：模板经骨架校验器校验后落盘（[generate-skeleton-templates.mjs](file:///d:/yijian18-engine/scripts/generate-skeleton-templates.mjs#L31)）；使用即深拷贝，与模板无数据关联（[generate-anim-presets.mjs](file:///d:/yijian18-engine/scripts/generate-anim-presets.mjs#L13-L23)）。
  - 工程文档 game.project.json 与 project/ 分片：一次性切分，落盘前做键序无关的深度一致校验（[split-game-project-shards.mjs](file:///d:/yijian18-engine/scripts/split-game-project-shards.mjs#L59-L76)）。
  - 内容数据 project/*.json 与 assets/scenes/*.json：审计与扫描只读。
  - 划分上本上下文不声明规范模型与内容数据键（contexts.json 的 tooling 条目无 schemas/content），只按路径拥有文件。
- 运行时状态：没有。脚本不接触存档，不产生运行时读取的内存状态；探针只读运行中的页面。
- 创作文档（本上下文自己的产物）：
  - inventory.json：版本、生成时间、统计、各上下文模块与依赖、注册表快照、内容数据、未归属清单与警告；两格缩进、基本类型数组压行（[stringify](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L52-L57)）。
  - domain-model.json：网页数据 `{generatedAt, docs[]}`，每个 doc 带文件名、编号、层、名称、摘要与整份 Markdown 全文（[viewerDocs](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L495-L509)）。
  - 各文档的自动清单段；探针与审计的证据（标准输出、Temp 预览图、.trae/missing-manifest-images.txt，见 [find-missing-manifest-images.mjs](file:///d:/yijian18-engine/scripts/find-missing-manifest-images.mjs#L26-L29)）。

## 7. 扩展点

新增一个研发脚本：

1. 放在 scripts/ 下（骨骼域脚本放 scripts/skeleton-pipeline/），文件名 kebab-case，顶部块注释写用途与用法——提取器取首句作清单说明（[pickSummary](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L86-L102)）。
2. 用 `node scripts/<名称>.mjs` 运行；package.json 的 scripts 只覆盖 dev/build/preview/test，研发脚本不进 npm scripts。
3. 写工程文件的脚本必须幂等，并在写盘前后做 JSON 自校验；需要引擎数学时 import 引擎模块复用实现，不复制一份（对位校准先例）。
4. 源文件带完整版权头（审计门拦截缺失）；完成后重跑提取脚本 --write 让清单收录。

领域模型如何随代码更新：

- 改了代码、内容数据或 contexts.json 之后：先 `node scripts/extract-domain-model.mjs` 检查（退出码 1 = 有差异），再 `--write` 更新 inventory.json、各文档自动清单段与网页数据。
- 调整划分：编辑 contexts.json 的 paths（支持 `{a,b}` 展开与 `**`）后执行 --write；脚本会列出未归属的模块与规范模型，应为零。
- 新增上下文：contexts.json 加条目后 --write 自动生成编号文档骨架（层起始号加层内序：引擎 10、玩法 30、编辑器 50、研发工具 60，[DOC_BASE](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs#L332)）；骨架只有占位节，语义层人工编写。

## 8. 不变式与红线

- 脚本不参与运行时：运行时代码不 import scripts/。唯一例外是 sheet-partition.mjs——无写盘副作用的纯函数库，被编辑器绑定向导复用；新增反向依赖前先确认这一性质不变。
- 脚本不发布也不订阅领域事件，不写存档。
- 写盘类脚本必须幂等，且真美术保护标记存在时不得覆盖真美术。
- 自动清单段两个标记之间的内容由脚本整体替换，人工一个字符都不改；语义层写在标记之外。
- 清单层的可信度有边界：事件字面量按调用上下文启发式识别（DOM 噪声事件已剔除但仍可能误报，如探针的 pageerror）；公开方法按两格缩进的方法签名识别，个别遗漏或混入。语义结论以语义层与源码为准。
- 提取器只生成清单层；领域定义、关联、不变式等语义内容永远人工维护。
- 实机探针与审计脚本只在被明确要求时运行（测试执行策略）；探针不改工程数据。

## 9. 相关规格与规则文档

- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「领域模型文档」一节即本上下文提取脚本的运行约定；「美术资源」一节规定生成图登记（ai-generated、幂等）是生成脚本的落盘契约；「骨骼局部坐标系」一节引用 normalize-player-skeleton-space.mjs 与 audit-player-skeleton-clips / diff-skeleton-render 的交叉验证方法；「形态偏移模板」「真人比例」分别指向 apply-form-template.mjs 与 audit-form-template.mjs；「骨骼导出（Spine 格式）」指向 export-skeleton-spine.mjs；「任务链与空间触发点的引导一致性」指向 probe-s01-wolf-region-reach.mjs；「修复失败测试的判定顺序」要求先跑探针取实际行为。
- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md) 第 3.6 节：gen-skirt-girl-skeleton.mjs 是「程序化占位美术 + JSON + manifest 幂等 upsert」的参考实现，与 .real-art 保护标记配套。
- [equipment-visual-slot-design.md](file:///d:/yijian18-engine/.trae/rules-archive/equipment-visual-slot-design.md) 第 3、4 节：gen-wolf-hide-armor-parts.mjs 生成装备部件图并登记清单；tune-armor-slot-offsets.mjs 承担「换美术一键重新对位」（dry-run / --apply）；gen-player-girl-001.mjs 生成骨架专属装备皮。
- [scene-visual-fx-design.md](file:///d:/yijian18-engine/.trae/rules-archive/scene-visual-fx-design.md) 第 3 节：gen-fx-water-textures.mjs 生成水面默认纹理与「12 帧同一朵浪花的相位循环」帧约定（[帧约定注释](file:///d:/yijian18-engine/scripts/gen-fx-water-textures.mjs#L6-L20)）。
- [testing-policy.md](file:///d:/yijian18-engine/.trae/rules/testing-policy.md)：探针与审计脚本禁止主动运行，仅在明确要求时执行。

<!-- AUTO-INVENTORY:START -->
### 模块清单（133 个，25,771 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [DomainModelViewer.js](file:///d:/yijian18-engine/domain-model/DomainModelViewer.js) | 306 |  |  | DomainModelViewer - 领域模型网页查看器 |
| [index.html](file:///d:/yijian18-engine/domain-model/index.html) | — |  |  | 网页入口页面 |
| [analyze-player-skeleton-systems.mjs](file:///d:/yijian18-engine/scripts/analyze-player-skeleton-systems.mjs) | 94 |  |  | analyze-player-skeleton-systems.mjs —— 判定 player.json 每个剪辑轨道属于哪套坐标系 |
| [apply-7head-proportion.mjs](file:///d:/yijian18-engine/scripts/apply-7head-proportion.mjs) | 252 |  |  | apply-7head-proportion.mjs —— 玩家骨骼 → 7 头身 + 脚贴地（先只动 idle_down） |
| [apply-directional-presets.mjs](file:///d:/yijian18-engine/scripts/apply-directional-presets.mjs) | 64 |  |  | apply-directional-presets.mjs —— 把对角线行走动作预设合入 player.json（A 方案 8 向接线） |
| [apply-form-template.mjs](file:///d:/yijian18-engine/scripts/apply-form-template.mjs) | 408 |  |  | apply-form-template.mjs —— 生成 7 形态（down/side/up/SE/SW/NE/NW）的部位挂点模板 |
| [audit-assets.mjs](file:///d:/yijian18-engine/scripts/audit-assets.mjs) | 60 |  |  | 资产审计 |
| [audit-form-template.mjs](file:///d:/yijian18-engine/scripts/audit-form-template.mjs) | 133 |  |  | audit-form-template.mjs —— 校验形态模板的解剖合理性（只读） |
| [audit-player-skeleton-clips.mjs](file:///d:/yijian18-engine/scripts/audit-player-skeleton-clips.mjs) | 66 |  |  | audit-player-skeleton-clips.mjs —— 审计骨架资产 |
| [audit-s02-m35.mjs](file:///d:/yijian18-engine/scripts/audit-s02-m35.mjs) | 160 |  |  | S02 M3.5 数据审计 |
| [audit-trigger-branch-when.mjs](file:///d:/yijian18-engine/scripts/audit-trigger-branch-when.mjs) | 35 |  |  | Temp/scan-branch-when.mjs —— 扫描 triggers.json |
| [bind-player-leg-slots.mjs](file:///d:/yijian18-engine/scripts/bind-player-leg-slots.mjs) | 53 |  |  | 为 player.json 绑定腿部部件槽位（大腿×2/小腿×2，幂等） |
| [calibrate-player-arm-anchors.mjs](file:///d:/yijian18-engine/scripts/calibrate-player-arm-anchors.mjs) | 58 |  |  | 手臂部件重绘（generate-player-arm-parts.mjs，关节在画布中心）后的锚点校准（幂等） |
| [check-player-sheet-frames.mjs](file:///d:/yijian18-engine/scripts/check-player-sheet-frames.mjs) | 52 |  |  | 校验 refugee-girl.png 各帧非透明像素数 |
| [check-skeleton-assembly.mjs](file:///d:/yijian18-engine/scripts/check-skeleton-assembly.mjs) | 153 |  |  | check-skeleton-assembly.mjs —— 装配自洽性数值校验（只读） |
| [compare-skeleton-versions.mjs](file:///d:/yijian18-engine/scripts/compare-skeleton-versions.mjs) | 143 |  |  | compare-skeleton-versions.mjs —— 同一渲染器渲染两份 player.json，输出上下对照图 |
| [diff-skeleton-render.mjs](file:///d:/yijian18-engine/scripts/diff-skeleton-render.mjs) | 125 |  |  | diff-skeleton-render.mjs —— 逐帧像素对比两份 player.json 的渲染结果（只读） |
| [diff-triggers-head-worktree.mjs](file:///d:/yijian18-engine/scripts/diff-triggers-head-worktree.mjs) | 57 |  |  | diff-triggers-head-worktree.mjs —— HEAD vs 工作区 triggers.json 差异分析 |
| [export-skeleton-spine.mjs](file:///d:/yijian18-engine/scripts/export-skeleton-spine.mjs) | 158 |  |  | export-skeleton-spine.mjs —— 把骨骼资产导出为 Spine JSON（3.8）+ 图集（PNG + .atlas） |
| [extract-domain-model.mjs](file:///d:/yijian18-engine/scripts/extract-domain-model.mjs) | 568 |  |  | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [find-missing-manifest-images.mjs](file:///d:/yijian18-engine/scripts/find-missing-manifest-images.mjs) | 30 |  |  | 找出 manifest 登记了但 git 未追踪的图片 = 必须入库的缺失图 |
| [fix-back-view-arm-sides.mjs](file:///d:/yijian18-engine/scripts/fix-back-view-arm-sides.mjs) | 58 |  |  | 背面系剪辑上臂左右锚点互换修复（2026-12-19 用户实锤「行走背后手交叉」） |
| [gen-apple-thicket.mjs](file:///d:/yijian18-engine/scripts/gen-apple-thicket.mjs) | 138 |  |  | 画一个带描边与高光的实心椭圆 |
| [gen-bed-sleeping.mjs](file:///d:/yijian18-engine/scripts/gen-bed-sleeping.mjs) | 110 |  |  | 程序化生成「被窝」过夜贴图（165×82 |
| [gen-chibi-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-chibi-skeleton.mjs) | 348 |  |  | 颜色 |
| [gen-combat-sfx.mjs](file:///d:/yijian18-engine/scripts/gen-combat-sfx.mjs) | 170 | Synth | add, noise, tone, rich, render | 程序化生成战斗/技能/移动音效（9 个，Ogg Vorbis mono） |
| [gen-dialogue-portraits.mjs](file:///d:/yijian18-engine/scripts/gen-dialogue-portraits.mjs) | 450 |  |  | 参数化头像绘制 |
| [gen-fx-water-textures.mjs](file:///d:/yijian18-engine/scripts/gen-fx-water-textures.mjs) | 793 |  |  | 确定性伪随机（纹理结果跨次生成一致） |
| [gen-light-item-icons.mjs](file:///d:/yijian18-engine/scripts/gen-light-item-icons.mjs) | 156 |  |  | 火焰泪滴形（外焰橙 + 内焰黄） |
| [gen-player-girl-001.mjs](file:///d:/yijian18-engine/scripts/gen-player-girl-001.mjs) | 734 |  |  | head 三态 |
| [gen-player-sheet.mjs](file:///d:/yijian18-engine/scripts/gen-player-sheet.mjs) | 420 |  |  | 破烂布边 |
| [gen-player-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-player-skeleton.mjs) | 314 |  |  | 关键帧工具 |
| [gen-rabbit-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-rabbit-skeleton.mjs) | 418 |  |  | 身体 |
| [gen-refugee-skeletons.mjs](file:///d:/yijian18-engine/scripts/gen-refugee-skeletons.mjs) | 456 |  |  | 挖透明（锯齿底摆/破洞用） |
| [gen-s01-bgm.mjs](file:///d:/yijian18-engine/scripts/gen-s01-bgm.mjs) | 246 |  |  | 程序化生成 S01（寒风荒野）20 秒 BGM |
| [gen-s02-potions.mjs](file:///d:/yijian18-engine/scripts/gen-s02-potions.mjs) | 72 |  |  | S02 张角开场赠礼药瓶图标（2026-12-01 用户裁定 |
| [gen-s02-relief-tables.mjs](file:///d:/yijian18-engine/scripts/gen-s02-relief-tables.mjs) | 131 |  |  | S02 发放长桌素材生成（用户 2026-12-01 裁定 |
| [gen-s02-straw-bed.mjs](file:///d:/yijian18-engine/scripts/gen-s02-straw-bed.mjs) | 186 |  |  | 程序化生成 S02「稻草铺」（主角躺卧的干草铺） |
| [gen-s02-village-props.mjs](file:///d:/yijian18-engine/scripts/gen-s02-village-props.mjs) | 99 |  |  | S02 破村庄素材处理管线（M3.5） |
| [gen-s02-zhangjiao-gear.mjs](file:///d:/yijian18-engine/scripts/gen-s02-zhangjiao-gear.mjs) | 88 |  |  | 大贤良师（附身张角）全身装备图标（2026-12-01 用户裁定 |
| [gen-skeleton-demo-orb.mjs](file:///d:/yijian18-engine/scripts/gen-skeleton-demo-orb.mjs) | 88 |  |  | 程序化生成「骨骼动画 demo 序列帧」小图（64×32 PNG，两帧 32×32 脉冲光球） |
| [gen-skill-icons.mjs](file:///d:/yijian18-engine/scripts/gen-skill-icons.mjs) | 201 |  |  | 深色圆底 + 径向渐变，作为图标底 |
| [gen-skirt-girl-chibi-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-skirt-girl-chibi-skeleton.mjs) | 855 |  |  | 逐行梯形填充（衣服/裙摆的锥形轮廓） |
| [gen-skirt-girl-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-skirt-girl-skeleton.mjs) | 535 |  |  | 逐行梯形填充（衣服/裙摆的锥形轮廓） |
| [gen-weapon-part-images.mjs](file:///d:/yijian18-engine/scripts/gen-weapon-part-images.mjs) | 83 |  |  | 64×64 SVG 画布包装 |
| [gen-wolf-fang-icon.mjs](file:///d:/yijian18-engine/scripts/gen-wolf-fang-icon.mjs) | 127 |  |  | 程序化生成「狼牙」物品图标（64×64 像素风弯月獠牙） |
| [gen-wolf-hide-armor-parts.mjs](file:///d:/yijian18-engine/scripts/gen-wolf-hide-armor-parts.mjs) | 267 |  |  | 确定性伪随机（皮毛斑点纹理位置），种子固定 → 重复生成结果一致 |
| [gen-wolf-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-wolf-skeleton.mjs) | 253 |  |  | 生成狼骨骼资产 wolf.json（v2 |
| [gen-zhangjiao-portrait.mjs](file:///d:/yijian18-engine/scripts/gen-zhangjiao-portrait.mjs) | 200 |  |  | 程序化生成「张角」对话头像（128×128 像素风 |
| [gen-zhangjiao-skeleton.mjs](file:///d:/yijian18-engine/scripts/gen-zhangjiao-skeleton.mjs) | 719 |  |  | 解码 PNG（RGBA/RGB 非交错），用于预览合成时读取部件图 |
| [generate-anim-presets.mjs](file:///d:/yijian18-engine/scripts/generate-anim-presets.mjs) | 308 |  |  | 生成动作模板（animation presets）到 assets/skeletons/anim-presets/ |
| [generate-construction-worker.mjs](file:///d:/yijian18-engine/scripts/generate-construction-worker.mjs) | 209 |  |  | 生成「建筑工人作业」4 帧雪碧图（抡锤敲击 |
| [generate-creature-siege-parts.mjs](file:///d:/yijian18-engine/scripts/generate-creature-siege-parts.mjs) | 579 |  |  | 生成狼/马/骑手/攻城器械（冲车/投石车/井阑）部件图 + 玩家护甲部件图， |
| [generate-girl-002-forearm-fist.mjs](file:///d:/yijian18-engine/scripts/generate-girl-002-forearm-fist.mjs) | 102 |  |  | 前臂加手（微微握拳） |
| [generate-player-arm-parts.mjs](file:///d:/yijian18-engine/scripts/generate-player-arm-parts.mjs) | 74 |  |  | 生成玩家角色手臂部件图（上臂×2 / 前臂×2） |
| [generate-player-leg-parts.mjs](file:///d:/yijian18-engine/scripts/generate-player-leg-parts.mjs) | 78 |  |  | 生成玩家角色腿部部件图（大腿×2 / 小腿×2） |
| [generate-skeleton-templates.mjs](file:///d:/yijian18-engine/scripts/generate-skeleton-templates.mjs) | 236 |  |  | 生成 9 个骨架模板（tpl.*）到 assets/skeletons/templates/ |
| [generate-wolf-hide-skirt-side.mjs](file:///d:/yijian18-engine/scripts/generate-wolf-hide-skirt-side.mjs) | 117 |  |  | 生成狼皮裙的侧面部件图（player.parts.wolf-hide-skirt-side） |
| [generate-wolf-hide-vest-side.mjs](file:///d:/yijian18-engine/scripts/generate-wolf-hide-vest-side.mjs) | 141 |  |  | 生成狼皮背心的侧面部件图（player.parts.wolf-hide-vest-side） |
| [inspect-player-forms.mjs](file:///d:/yijian18-engine/scripts/inspect-player-forms.mjs) | 190 |  |  | inspect-player-forms.mjs —— 逐形态逐槽位量测 player.json 的实际投影（诊断用，只读） |
| [inspect-player-parts.mjs](file:///d:/yijian18-engine/scripts/inspect-player-parts.mjs) | 59 |  |  | 打印玩家部件图的内容包围盒与主色（供重绘脚本对齐轮廓/配色） |
| [inspect-skeleton-consistency.mjs](file:///d:/yijian18-engine/scripts/inspect-skeleton-consistency.mjs) | 150 |  |  | inspect-skeleton-consistency.mjs —— 对比「静息(rest)姿势」与「各剪辑实际姿势」是否同构 |
| [inspect-skeleton-frames.mjs](file:///d:/yijian18-engine/scripts/inspect-skeleton-frames.mjs) | 143 |  |  | inspect-skeleton-frames.mjs —— 渲染 player.json 的若干动画帧与形态对照图（只读） |
| [inspect-skeleton-proportions.mjs](file:///d:/yijian18-engine/scripts/inspect-skeleton-proportions.mjs) | 218 |  |  | inspect-skeleton-proportions.mjs —— player.json 骨架投影实测（真人比例对照） |
| [migrate-root-bone.mjs](file:///d:/yijian18-engine/scripts/migrate-root-bone.mjs) | 155 |  |  | migrate-root-bone.mjs —— 骨骼结构迁移 |
| [migrate-world-locations.mjs](file:///d:/yijian18-engine/scripts/migrate-world-locations.mjs) | 57 |  |  | 迁移/重生成 worldLocations + locationStates + worldLogic（B 方案） |
| [migrateRuntimeImages.mjs](file:///d:/yijian18-engine/scripts/migrateRuntimeImages.mjs) | 225 |  |  | 缺少或损坏的 PNG 必须重新生成 |
| [normalize-player-skeleton-space.mjs](file:///d:/yijian18-engine/scripts/normalize-player-skeleton-space.mjs) | 182 |  |  | normalize-player-skeleton-space.mjs —— player.json 局部坐标归一化（一次性迁移脚本） |
| [preview-idle.mjs](file:///d:/yijian18-engine/scripts/preview-idle.mjs) | 73 |  |  | 临时 |
| [preview-walk.mjs](file:///d:/yijian18-engine/scripts/preview-walk.mjs) | 73 |  |  | 临时 |
| [probe-climb-animation.mjs](file:///d:/yijian18-engine/scripts/probe-climb-animation.mjs) | 178 |  |  | probe-climb-animation.mjs —— 攀爬动画链路实机探针（定位「攀爬没用 climb_back」） |
| [probe-entity-draw-micro.mjs](file:///d:/yijian18-engine/scripts/probe-entity-draw-micro.mjs) | 101 |  |  | probe-entity-draw-micro.mjs —— 实体绘制微基线（有头 Chrome，GPU 加速） |
| [probe-frame-profile.mjs](file:///d:/yijian18-engine/scripts/probe-frame-profile.mjs) | 109 |  |  | probe-frame-profile.mjs —— 帧性能基线采样 |
| [probe-gamepad-input.mjs](file:///d:/yijian18-engine/scripts/probe-gamepad-input.mjs) | 204 |  |  | probe-gamepad-input.mjs —— 手柄输入链路实机探针（虚拟手柄注入） |
| [probe-longframe-console.mjs](file:///d:/yijian18-engine/scripts/probe-longframe-console.mjs) | 75 |  |  | probe-longframe-console.mjs —— 抓取游戏自打的长帧日志（有头 Chrome） |
| [probe-s01-e2e-wolf-and-jump.mjs](file:///d:/yijian18-engine/scripts/probe-s01-e2e-wolf-and-jump.mjs) | 164 |  |  | probe-s01-e2e-wolf-and-jump.mjs —— S01 两处缺陷修复的端到端验证 |
| [probe-s01-quest-wolf-steps.mjs](file:///d:/yijian18-engine/scripts/probe-s01-quest-wolf-steps.mjs) | 114 |  |  | probe-s01-quest-wolf-steps.mjs —— 验证狼群战任务步骤接入后的编译与推进 |
| [probe-s01-river-geometry.mjs](file:///d:/yijian18-engine/scripts/probe-s01-river-geometry.mjs) | 120 |  |  | probe-s01-river-geometry.mjs —— S01 河道跳跃落点几何诊断（现象②定案） |
| [probe-s01-walkable-coverage.mjs](file:///d:/yijian18-engine/scripts/probe-s01-walkable-coverage.mjs) | 74 |  |  | probe-s01-walkable-coverage.mjs —— 核实 S01 可落脚区对跳跃路径的覆盖（紧凑输出） |
| [probe-s01-wolf-and-jump.mjs](file:///d:/yijian18-engine/scripts/probe-s01-wolf-and-jump.mjs) | 244 |  |  | probe-s01-wolf-and-jump.mjs —— S01 两处玩法缺陷的运行时证据采集（v5 收口） |
| [probe-s01-wolf-region-reach.mjs](file:///d:/yijian18-engine/scripts/probe-s01-wolf-region-reach.mjs) | 111 |  |  | probe-s01-wolf-region-reach.mjs —— 狼群领地在 S01 的可达性检测（BFS 版） |
| [probe-s02-beg-branches.mjs](file:///d:/yijian18-engine/scripts/probe-s02-beg-branches.mjs) | 208 |  |  | probe-s02-beg-branches.mjs —— S02 荒村乞讨链「选项分支」实机探针（常驻回归） |
| [probe-s02-beg-give-adults.mjs](file:///d:/yijian18-engine/scripts/probe-s02-beg-give-adults.mjs) | 208 |  |  | probe-s02-beg-give-adults.mjs —— S02 大人乞讨「给食物」分支实机探针（常驻回归） |
| [probe-s02-debug.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug.mjs) | 78 |  |  | probe-s02-debug.mjs —— S02 招募/possess 时序诊断 |
| [probe-s02-debug10.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug10.mjs) | 80 |  |  | probe-s02-debug10.mjs —— 复刻 mission-chain 的 interval 环境，抓提前附身完整调用栈 |
| [probe-s02-debug11.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug11.mjs) | 77 |  |  | probe-s02-debug11.mjs —— 补丁 _selectBranch/_executeAction， |
| [probe-s02-debug2.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug2.mjs) | 104 |  |  | probe-s02-debug2.mjs —— 抓 possessCommander 调用栈 + 玩家实体 id 轨迹 |
| [probe-s02-debug3.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug3.mjs) | 93 |  |  | probe-s02-debug3.mjs —— waveCleared 链路诊断 |
| [probe-s02-debug4.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug4.mjs) | 91 |  |  | probe-s02-debug4.mjs —— farewell 链卡点定位 |
| [probe-s02-debug5.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug5.mjs) | 93 |  |  | probe-s02-debug5.mjs —— 复刻主探针 C→D 段，抓 farewell 链逐步日志与账本 |
| [probe-s02-debug6.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug6.mjs) | 100 |  |  | probe-s02-debug6.mjs —— farewell 链逐步动作追踪（_executeAction 猴补丁） |
| [probe-s02-debug7.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug7.mjs) | 91 |  |  | probe-s02-debug7.mjs —— 隔离测试 farewell 施粥链 |
| [probe-s02-debug8.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug8.mjs) | 94 |  |  | probe-s02-debug8.mjs —— 裸进 S02 玩家身份逐秒快照（定位提前附身时机） |
| [probe-s02-debug9.mjs](file:///d:/yijian18-engine/scripts/probe-s02-debug9.mjs) | 84 |  |  | probe-s02-debug9.mjs —— 进村即附身根因定位 |
| [probe-s02-idcheck.mjs](file:///d:/yijian18-engine/scripts/probe-s02-idcheck.mjs) | 61 |  |  | probe-s02-idcheck.mjs —— 开局玩家实体 id 快照（S01 阶段 + S02 进入后） |
| [probe-s02-mission-chain.mjs](file:///d:/yijian18-engine/scripts/probe-s02-mission-chain.mjs) | 412 |  |  | probe-s02-mission-chain.mjs —— S02 M3.5 系列任务实机走链探针 |
| [probe-s02-screenshot.mjs](file:///d:/yijian18-engine/scripts/probe-s02-screenshot.mjs) | 63 |  |  | probe-s02-screenshot.mjs —— S02 新场景截图（供人工目检） |
| [probe-soul-revive-gamepad.mjs](file:///d:/yijian18-engine/scripts/probe-soul-revive-gamepad.mjs) | 153 |  |  | probe-soul-revive-gamepad.mjs —— 灵魂复活弹窗手柄焦点/摇杆切换实机探针 |
| [rebase-arm-forearm-pins.mjs](file:///d:/yijian18-engine/scripts/rebase-arm-forearm-pins.mjs) | 67 |  |  | 前臂关键帧旧装配钉子重对齐（2026-12-19） |
| [rebase-girl-002-clip-keys.mjs](file:///d:/yijian18-engine/scripts/rebase-girl-002-clip-keys.mjs) | 83 |  |  | 关键帧重对齐（关节接头修复） |
| [redraw-player-parts.mjs](file:///d:/yijian18-engine/scripts/redraw-player-parts.mjs) | 271 |  |  | 在现有部件图基础上精绘（保留内容 bbox 与配色体系 → 绑定/挂点数据零改动） |
| [register-weapon-parts.mjs](file:///d:/yijian18-engine/scripts/register-weapon-parts.mjs) | 67 |  |  | 向 assets.json 登记 4 张程序化生成的武器部件图（插入在 weapon-spear 条目之后，CRLF 兼容） |
| [render-hud-icons.mjs](file:///d:/yijian18-engine/scripts/render-hud-icons.mjs) | 61 |  |  | 将 HudIconPainter 的全部内置图标渲染为 PNG 图片资产 |
| [render-player-forms.mjs](file:///d:/yijian18-engine/scripts/render-player-forms.mjs) | 126 |  |  | render-player-forms.mjs —— 渲染 7 形态并排对照图（只读） |
| [runJavaScriptAudit.mjs](file:///d:/yijian18-engine/scripts/runJavaScriptAudit.mjs) | 7 |  |  |  |
| [scan-mainline-chain.mjs](file:///d:/yijian18-engine/scripts/scan-mainline-chain.mjs) | 93 |  |  | 主线链静态完整性扫描（S03-S14） |
| [build-female-hero-assets.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/build-female-hero-assets.mjs) | 283 |  |  | build-female-hero-assets.mjs —— 把 Female Hero 像素素材接成整帧角色资产 |
| [build-female-skeleton-assets.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/build-female-skeleton-assets.mjs) | 778 |  |  | build-female-skeleton-assets.mjs —— 由 Female Hero 站立帧切片出 7 头身骨骼版角色（路线 A） |
| [build-humanoid-skeleton.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/build-humanoid-skeleton.mjs) | 881 |  |  | build-humanoid-skeleton.mjs —— 规范人形骨骼模板 + 配套人形部件图生成 |
| [build-lpc-frame-assets.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/build-lpc-frame-assets.mjs) | 242 |  |  | build-lpc-frame-assets.mjs —— LPC 整帧角色素材接入（切片 → 帧表 → 整帧骨架资产） |
| [inspect-skeleton-fit.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/inspect-skeleton-fit.mjs) | 174 |  |  | inspect-skeleton-fit.mjs —— 玩家骨架全剪辑贴合度检查（只读，不写盘） |
| [sheet-partition.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/lib/sheet-partition.mjs) | 253 |  |  | sheet-partition.mjs —— 按骨段分区 + 行式图集打包（纯函数，无写盘副作用） |
| [migrate-player-to-humanoid.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/migrate-player-to-humanoid.mjs) | 911 |  |  | migrate-player-to-humanoid.mjs —— 旧 player 骨架（12 骨简化树）→ 规范人形骨架（15+1 骨）全量迁移 |
| [rebuild-player-legs.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/rebuild-player-legs.mjs) | 226 |  |  | rebuild-player-legs.mjs —— 用「脚落点 + 骨长」重建腿部三节轨（idle / walk / jump） |
| [verify-lpc-ground-align.mjs](file:///d:/yijian18-engine/scripts/skeleton-pipeline/verify-lpc-ground-align.mjs) | 84 |  |  | verify-lpc-ground-align.mjs —— 整帧角色「脚底 vs 锚点（地平线）」几何自检 |
| [slice-skirt-girl-art.mjs](file:///d:/yijian18-engine/scripts/slice-skirt-girl-art.mjs) | 583 |  |  | slice-skirt-girl-art - 短裙女真美术切片管线 |
| [smoke-3d-boot.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-boot.mjs) | 51 |  |  | 启动快速探针 |
| [smoke-3d-codecheck.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-codecheck.mjs) | 28 |  |  | 验证浏览器中运行的 activateStep 是否包含追认逻辑 |
| [smoke-3d-combat-diag.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-combat-diag.mjs) | 167 |  |  | 战斗定向诊断 |
| [smoke-3d-death-diag.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-death-diag.mjs) | 86 |  |  | 死亡处理诊断 |
| [smoke-3d-diag.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-diag.mjs) | 120 |  |  | 定向诊断 |
| [smoke-3d-kill-diag.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-kill-diag.mjs) | 94 |  |  | 精确定位 |
| [smoke-3d-loot-diag.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-loot-diag.mjs) | 76 |  |  | 掉落拾取验证 |
| [smoke-3d-loot2-diag.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-loot2-diag.mjs) | 73 |  |  | 走上掉落物验证自动拾取 |
| [smoke-3d-m2m3.mjs](file:///d:/yijian18-engine/scripts/smoke-3d-m2m3.mjs) | 403 |  |  | M2/M3 实机冒烟 |
| [split-game-project-shards.mjs](file:///d:/yijian18-engine/scripts/split-game-project-shards.mjs) | 80 |  |  | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [standardize-skeleton-actions.mjs](file:///d:/yijian18-engine/scripts/standardize-skeleton-actions.mjs) | 163 |  |  | 过滤轨道 |
| [sync-version.mjs](file:///d:/yijian18-engine/scripts/sync-version.mjs) | 103 |  |  | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [tmp-parts-montage.mjs](file:///d:/yijian18-engine/scripts/tmp-parts-montage.mjs) | 60 |  |  | 临时调试 |
| [tmp-probe-front-arm.mjs](file:///d:/yijian18-engine/scripts/tmp-probe-front-arm.mjs) | 126 |  |  | 临时探针 |
| [tune-armor-slot-offsets.mjs](file:///d:/yijian18-engine/scripts/tune-armor-slot-offsets.mjs) | 157 |  |  | alpha 内容包围盒 + 图片尺寸 |
| [verify-s01-quest-compile.mjs](file:///d:/yijian18-engine/scripts/verify-s01-quest-compile.mjs) | 75 |  |  | verify-s01-quest-compile.mjs —— 校验 S01 任务链接入狼群战步骤后的编译产物 |
| [verify-triggers-branch-validation.mjs](file:///d:/yijian18-engine/scripts/verify-triggers-branch-validation.mjs) | 76 |  |  | verify-triggers-branch-validation.mjs —— triggers branch 校验修复的离线验证 |

### 代码依赖（按 import 计数）

- 上游：「动画与骨骼」(53)、「编辑器基础设施」(3)、「任务、触发、教程与对话」(2)、「大地图与行军」(1)
- 下游：「编辑器基础设施」(1)

### 事件字面量（启发式提取）

- 发布：无
- 监听：`console`、`pageerror`、`response`
<!-- AUTO-INVENTORY:END -->
