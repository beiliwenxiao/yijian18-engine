---
inclusion: always
---

# 客户定制要求

## 项目定制规范

### 第一工程原则（2026-12-04 用户定稿，最重要的规则）
- **所有功能和架构，都要优先考虑执行效率，其次代码结构要优雅**——功能/架构/实现的取舍以执行效率为第一判据（帧预算、热路径零分配、缓存复用；「Canvas 2D 离屏缓存禁忌」「美术资源/阴影性能红线」等都属于这条原则的落地面）；效率达标后才追求代码结构优雅。两者冲突时效率优先，不得为了代码美观牺牲运行时性能

### 代码风格
- 使用 ES6+ 语法
- 类名使用 PascalCase
- 方法和变量使用 camelCase
- 常量使用 UPPER_SNAKE_CASE
- 文件名使用 PascalCase（类文件）或 camelCase（工具文件）

### 架构要求
- 采用 ECS（Entity-Component-System）架构
- 保持模块化和可扩展性
- 核心系统与游戏逻辑分离
- 使用依赖注入模式

### 性能要求
- 目标帧率：60 FPS
- 支持至少 100 个同时在线玩家
- 资源加载使用懒加载策略
- 优化渲染性能，减少重绘

#### Canvas 2D 离屏缓存禁忌（长帧根因约定）
- **禁止「视口级离屏缓存 + 每帧整屏 blit」**：把一整张视口大小（视口 + 外扩余量）
  的离屏 Canvas 每帧 source-over 到主画布，等于每帧多刷一遍全屏像素
  （2x DPR 背板下 1280×720 视口 ≈ 3.7M 像素），直接把帧时间顶过 33ms。
  根因是这类画布绝大多数像素全透明，但 source-over 仍逐像素混合。
- 离屏缓存只用于「内容与画布尺寸固定」的场景层（地面/背景/图集切片），
  且缓存尺寸要贴合实际内容包围盒，不要按视口开。
- 视口相关、需要随相机移动的静态层（树影等），改为**按对象逐个绘制**
  （一次小 drawImage），成本与可见对象数线性相关，不产生整屏 overdraw，
  也没有「相机移动半屏就重烘焙一次」的周期性抖动。
- Canvas 2D 是延迟光栅：主画布的绘制命令先录制成 display list，
  光栅化在 flush 点才发生。**帧内耗时的归属会随 flush 点漂移**
  （同一段成本可能这帧记在 build 段、下帧记在 draw 段），
  所以定位长帧要看「这一帧多画了什么」，不能只看热点落在哪个函数。
- 逐帧新建渐变、逐帧 `ctx.shadowBlur`、`globalCompositeOperation='multiply'`
  与 `willReadFrequently` 一律视为性能杀手（见 美术资源 / 阴影实现约定）。

### 测试要求
- 核心功能必须有单元测试
- 测试覆盖率目标：80%+
- 使用 Vitest 作为测试框架
- 提供独立的测试页面用于功能验证
- 所有测试用的 .html 文件统一放在 test 文件夹中管理
- 项目根目录只保留 index.html 主入口文件

### 文档要求
- 每个模块必须有 README.md
- 复杂函数需要 JSDoc 注释
- 保持实现总结文档更新
- API 变更需要记录
- 所有 .md 文档统一放在 docs 文件夹中管理
- 项目根目录只保留 README.md 文件

### 领域模型文档（2026-12-09）
- 领域模型在仓库根目录 `domain-model/`：`00-overview.md` 是总览与上下文地图；每个领域上下文一份 `NN-上下文id.md`（34 个上下文，文末的自动清单段由脚本生成，不要手改）；划分规则在 `contexts.json`。
- **开发或修改功能前，先读 `00-overview.md` 定位所属上下文，再读对应上下文文档**（领域定义、统一语言、数据契约、领域关联、扩展点），按模型落地，不要凭记忆猜测系统归属。
- **新增、修改或优化功能时必须核对领域模型是否一致**：逐项对照所属上下文的领域定义、统一语言、数据契约与领域关联；发现实现与模型不一致、或模型本身有歧义/缺口时，**立即停下来向用户说明不一致点、可选处理方案与影响，由用户确认后再动手**——不得自行按代码现状改写模型，也不得凭猜测直接实现。
- 代码或划分变化后：`node scripts/extract-domain-model.mjs` 检查清单是否过期（退出码 1 表示有差异），`node scripts/extract-domain-model.mjs --write` 更新清单、各文档自动清单段与网页数据；网页浏览入口是 `domain-model/index.html`。

### 网络通信
- 使用 WebSocket 进行实时通信
- 支持断线重连机制
- 消息格式使用 JSON
- 实现心跳检测

### 游戏特性
- 支持多场景切换
- 角色创建和选择系统
- 实时战斗系统
- 背包和装备系统
- 社交和组队功能

## 骨骼动画变换语义

- **`bone.length` 是纯视觉属性**：只决定编辑器骨条画多长，**不进任何变换矩阵**，
  不影响挂图尺寸、不影响子骨位置（与 Spine 一致）。编辑器里拖「骨骼自身方向末端黄点」
  才是改长度；沿骨条拖 8 手柄改的是 `scaleX/scaleY`（骨架比例），不是长度。
- **挂图默认不跟随骨骼缩放**：`slot.follow` 缺省 `noScale`——渲染时挂图只取骨骼的
  位置与旋转，不乘骨骼世界缩放（等价 Unity「骨骼缩放=顶点变形、贴图尺寸独立」）。
  需要 squash & stretch 的挂件显式设 `follow='bone'`。
- **编辑器装配模式（setup）的拖拽语义**：移动/旋转/缩放/微移/IK/数值改骨骼静止姿态时，
  绑定挂图随骨骼一起移动（不做世界固定补偿）；拖图片只移动图片自身（调该方向挂点偏移）。
  画布点选时图片像素优先于「被选中骨骼」的骨身/隐形旋转圈，拖骨骼用可见关节环/长度柄、
  `Alt` 穿透或「仅骨架」模式——避免选中骨骼后无法拖动被它覆盖的肢体。
- **骨骼继承模式** `bone.inherit`（Spine Transform Mode 等价，决定本骨骼如何继承父级）：
  `normal`（全继承，缺省）/ `noScale`（继承位移+旋转，不继承父级缩放）/
  `noRotation`（继承位移+缩放，不继承父级旋转）/ `translationOnly`（只继承父级位移）。
- 编辑器预览、命中、拖拽与运行时 `SkeletonRenderer` 必须同一口径：挂图绘制尺寸与挂点
  偏移的度量单位都按 follow 取缩放系数（`editor/SkeletonEditorGeometry.js` 是共用内核）。
- 现有骨骼资产的 `scaleX/scaleY` 全为 1 或缺省，因此上述语义切换对存量内容零影响。

### 生活工具装备位与拾取自动装备（事务语义）

- **生活工具只能进入对应生活槽（skinning/logging/mining/fishing），禁止主手/副手及其余战斗槽**。
  判定统一走 `resolveLifeToolSlot`（同时识别 `subType:'tool'`、`toolType`、数组/对象两种
  `capabilities` 声明），不能只看 `subType`；`SceneEquipmentFlow.resolveSlot`、
  `EquipmentComponent.isValidEquipmentForSlot`、`ItemLifecycleService._prepareEquip` 同一口径。
  未映射生活技能的工具（如 shovel）只放背包，不可穿戴；采集只查生活槽与背包，不再查主手。
- 旧档/旧默认配置里已在主手等非法槽的工具，由 `EquipmentSystem.normalizeEquippedLifeTools`
  在背包恢复后迁移：空生活槽则归位，否则退回背包（内部搬动可扩格，禁止销毁），并按装备
  加成差量修正属性；不要保留“旧主手工具仍生效”的兼容分支。
- 拾取剥皮刀/斧头/矿镐/钓竿时，对应生活槽为空则自动穿上；**自动装备必须发生在
  `ItemLifecycleService._preparePickup` 的提交事务内**，与背包入库、地面扣除同成败，
  不能在 `finalize`（权威封账后的表现阶段）再改背包和装备。
- **空槽 `EquipmentSystem.equipItem` 返回 `null`（被替换的旧装备），不代表失败**；
  成功判定必须是 `equipment.getEquipment(slot) === equipItem`。曾误把 `null` 当失败，
  导致装备槽已穿上、背包未扣除，表现为“拾取一个变两个”。
- 扣除必须按本次入库的来源格 `slotIndex` 提交背包 `remove` 事务，
  不能只按 `item.id` 全背包扫描；多份同名/不同 `instanceId` 时禁止猜测来源。
- 已自动装备的拾取条目在 `picked` / `item.picked` 上带 `autoEquipped/equippedSlot`，
  `SceneItemGainedFlow` 不得再把它放入“立即装备”队列；内容 trigger 只在
  `onEquipmentChanged` 收尾回调 fire 一次，不要同时再订阅 `item.equipped` 重复 fire。

### 跳跃落地与地形碰撞（落地帧语义）

- **滞空期实体不参与地形碰撞**（`SceneTerrainCollision.resolveEntities` 跳过 `jumpSystem.isJumping` 的实体），
  跳跃因此可以跨越水面（跳石过河）。
- **落地帧的 `previous` 是「跳跃前的旧位置」**，不是跳跃起点——滞空期刻意不更新已解算位置记忆。
  用它做兜底回退会把玩家传送回出发点（实测弹回 418px），这是"明明跳过去了却被弹回来"的根因。
- **落地帧的三条规则**（`src/core/scene/SceneTerrainCollision.js` + `src/systems/JumpSystem.js`）：
  1. 落点落在阻挡 shape 内 → 沿跳跃方向回溯到最后一个「不在任何阻挡 shape 内」的点（`_findLastWalkableAlongJump`）；
  2. 跳过 `pushedBackToWalkable` 兜底分支（同样依赖跳跃前的旧位置）；
  3. 穿墙判定（`_crossedPolygon`）的起点用**跳跃起点**且落地帧跳过——跳跃本就允许跨过水面。
- JumpSystem 落地时把 `startPos` + 跳跃方向写入 `_lastLanding`（`getLastLanding`/`clearLastLanding`），
  仅对落地那一帧有效，用毕即清。

### 任务链与空间触发点的引导一致性

- **空间触发（`enter` 绑定）本身不引导玩家**：绑定只在玩家真的踏进区域时才点火。
  若该区域不在任务链的行走路径上（或与路径反向），内容就等于不存在——玩家永远看不到，
  且不会有任何报错（表现为"事件不发生"）。
- 凡是靠"踏入某区域"推进的玩法，任务链必须同时具备：
  1. **对应的任务步骤**（objective 用该玩法产出的事实做 target）；
  2. **mapTarget 引导**（指向该区域 id，供小地图/目标箭头标记）。
- 判定方法：区域相对出生点的方位 + 任务链 mapTarget 序列要对得上；
  路径可达性用 `scripts/probe-s01-wolf-region-reach.mjs`（BFS）验证。
- **可重复制作不要切到另一条不发布任务事实的命令**：首次与后续制作应共用同一可重复事务
  （保留业务前置、去掉“仅首次”条件），否则首次 `state.transaction` 通知漏消费后，
  `commit.fact` 任务目标无法靠再次制作补完成。
- **玩家操作的 operationId 禁止固定字符串或读档后会归零的纯序号**：失败结果同样进入
  OperationLedger 并按同 ID 重放。流程协调器使用构造时生成的 `sequenceBootNonce`
  拼接每次操作（如 `s01:recipe:<nonce>:<recipe>:<seq>`）。
- **任务事实触发不要锁死单个资源节点 `nodeId`**：`gathering.completed` 的 `when.params` 只按
  `itemId` 匹配（如 `resource.wolf_hide`），不限定 `nodeId`。绑死某个尸体/节点 ID 时，玩家
  剥了同类其他狼尸（如狼群尸体）虽拿到狼皮，任务事实也不提交，任务永久卡在「剥下狼皮」。
  提交时机由触发器 `if`（前置事实已成立 + 本事实未提交）把关，保证任务目标节点已激活。
- **任务目标必须有引导或显式声明原地**：需要跑图的目标写 `mapTargets`（sceneId + targetId），
  原地目标（对话/战斗内/过场）标 `inPlace: true`；`auditQuestGuidance` 会列出缺引导、
  自证式目标、重复事实生产者与仅 `sceneEnter` 接取的任务（编辑器保存时输出非阻断提示）。
- **达标型目标用 `objectiveType: "state.condition"` + `when` 表达式**（支持 `and/or/not/atLeast`
  与 `story.` 路径读取）：四项达两项这类门槛写在 quests.json，不要再写 JS 轮询或代码内阈值；
  任务图在节点激活与事件到达时求值，完成事件统一为 `task.objectiveCompleted`，
  后续编排触发器由任务编译器自动挂到该事件。
- **任务接取前置用 `accept.if` 表达式**（与 `accept.when` 同时满足才接取）：章节门/入营门
  写进任务数据，避免"进场景即接"和"一次接三条"；表达式引擎读 `storyState`/`questState`。
- **对话中途的状态切换（附身/换将等）用「对话分段 + dialogueEnd 事件步骤接播」表达**
  （2026-12-21 S02 开场裁定：第一句对话不切张角、播完再切）：把整段对话按切换点拆成
  两段 dialogue（前段末节点不带 nextNode 自然收尾），切换动作写成 quest 事件步骤
  `eventMatcher: dialogueEnd(前段)` → `steps: [切换命令, startDialogue(后段)]`；后续
  objective 的 dialogueEnd 匹配**后段 id**。该事件步骤必须 **`once: false`**——
  TriggerSystem 的 firedOnce 会随存档持久化，`once: true` 时读档重放（reconcile 重播
  前段）后再也接不上后段，链路永久卡死；前段只会被 once 的开场步骤或 reconcile 启动，
  dialogueEnd 不会重复点火，`once: false` 无重入风险。嵌套 `startDialogue` 同时是
  对话启动来源（DefinitionRepository 收集器已递归 quest 事件步骤嵌套 steps），新拆出的
  后段对话不会报孤儿告警。

### 方向形态（正面/侧面/背面/斜前/斜后）

- 角色外观按 **7 个形态**组织（左右两侧靠整体 flipX 镜像复用同一套图）：
  `down` 正面基准 / `side` 侧面 / `up` 背面 / `SE` 斜前右 / `SW` 斜前左 / `NE` 斜后右 / `NW` 斜后左。
- **遮挡可按方向反转（形态级 z 覆盖，2026-12-19）**：`slot.attachment.directionOffsets[form].z`
  显式给出时该形态按覆盖值参与槽位排序，缺该字段回退全局 `slot.z`。运行时
  `parseSkeletonAsset` 产出 `getSlotOrder(formKey)`（懒构建按形态缓存，无覆盖资产零开销），
  `SkeletonRenderer.render` 与骨骼编辑器预览都按它取绘制顺序。典型用途：腰挂刀
  `down.z=22` 藏在裙子（23/27/30）后、背面/侧面保持 31 亮在裙前——正面背面遮挡相反
  就这样配；侧面左右位置由 side 形态偏移 x 决定（flipX 镜像自动换边）。编辑器槽位
  检查器 z 序字段方向感知：正面写基准，非正面写该形态覆盖（清空回退基准）。
- **遮挡可按动作切换（动作级 z 覆盖，2026-12-19）**：`clip.slotZ = { slotId: z }`——
  该剪辑播放时对应槽位改挂到此层，覆盖范围**只限本剪辑**。有效 z 优先级 =
  剪辑级（`clip.slotZ`）→ 形态级（`directionOffsets[form].z`）→ 全局 `slot.z`；
  `getSlotOrder(formKey, clipId)` 缓存键扩为 `形态|剪辑`（clipId=当前实际剪辑名，
  已是解析回退后的名字，NW 斜后采集回退 `gather_up` 时覆盖自动生效）。典型用途：
  背面采集 `gather_up`/`gather_NE` 把 4 条手臂+手持剥皮刀 slotZ 全压 0——手臂伸向
  远侧被头/腿/裙/躯干盖住，正面/侧面/斜前采集不动。**形态级会误伤同方向其他动作**
  （攀爬/攻击/挖矿/钓鱼的手臂也要朝远侧），「只在特定动作里被身体挡住」必须用动作级。
  手持剥皮刀全局 z（girl-002 34 / player 27）亮在裙前、低于前臂一格（手握感）；
  导出 Spine 时 `clip.slotZ` 记 report.lossy（Spine 无按动画改 z 序等价物）。
- **共享定义在 `src/animation/SkeletonDirection.js`**：形态键集合、显示名、朝向→形态映射
  （`resolveDirectionKey`）、斜向头部显隐表（`SKELETON_HEAD_SLOT_PLAN`）、斜向剪辑回退表。
  运行时状态映射器与编辑器预览共用同一份，不要各自维护副本。
- **每形态可配两类数据**（存 `attachment.directionOffsets[形态键]`）：
  偏移 `x/y/rot` + **形态图** `assetId/width/height`（不同形态用不同部件图）。
  未配置该形态 → 逐字段回退顶层，即「沿用正面基准图」，运行时与编辑器预览同口径。
- **形态图 `width/height` 是绘制矩形的世界尺寸，必须与图片逻辑画布口径（px÷4）一致**：
  图片改分辨率/画布（如 chest-side/chest-up 从 104×80 改为 128×128 = 32×32 逻辑×4）后，
  必须同步 `width/height`（26×20 → 32×32）与 manifest `bounds`；否则渲染仍按旧矩形绘制，
  内容占比被压缩 → 角色躯干明显变小、挤扁。
- **骨骼方向静止覆盖**（`bone.directionOffsets[形态键]`，字段 `x/y/rot/scaleX/scaleY` 可缺省回退顶层）：
  编辑器非正面预览下改骨骼（拖拽/旋转/缩放/数值/微移/IK/贴地）只写该形态覆盖，正面基准不动；
  运行时 `SkeletonRenderer` 将形态键传给 `SkeletonComponent.getWorldPose(formKey)`，
  `createRestLocalPose(skeleton, formKey)` 应用覆盖（`sideL` 未配回退 `side`）。无此字段的存量资产零影响。
- 编辑器：工具条 7 个方向按钮；槽位检查器「形态图」区（部件图下拉 + 绘制宽高 + 置空回基准）。
- 斜向专属动画剪辑命名 `walk_SE` / `idle_SW` 等；缺失时回退正/背剪辑
  （`SKELETON_DIAGONAL_FALLBACK`，与附件形态回退是两套语义，不要混用）。
- **动画模式方向 = 编辑目标（2026-12-18 用户裁定）**：骨骼编辑器动画模式下切方向按钮
  联动切到该方向的剪辑变体（`idle_down` ↔ `idle_side` ↔ `idle_up`）——正/侧/背是
  **独立剪辑、独立调整**，不允许互相关联；缺失的正/侧/背变体自动创建 = **深拷贝正面剪辑**
  （先默认与正面动作一样）；斜向缺失不自动建（运行时按回退链）。单方向动作族（无任何
  方向变体）不联动（方向由镜像/帧表表达）。实现：`SkeletonEditor._switchToDirectionClip`。

### 骨骼局部坐标系（单一来源约定）

- **剪辑关键帧的 x/y 是绝对局部值**（`SkeletonPose.sampleClip` 采样时整列替换 rest，
  缺该字段才回退 rest）。因此 `bones` 的 rest 坐标必须与所有剪辑键值**同源**，
  否则「该剪辑缺某骨轨道」的骨骼会落到另一套坐标系 → 实机人物变形。
- 资产上以 `meta.coordinateSpace: 'canonical-v1'` 标记归一化后的坐标系版本；
  迁移脚本 `scripts/normalize-player-skeleton-space.mjs` 幂等（已是该版本则跳过）。
- 历史教训：同一资产曾并存三套局部坐标（旧 rest 系 / gen 原设计系 / 现行系），
  且「骨骼左右语义交换」只翻了部分轨道的 x 符号。**改 bones 布局后必须重新标定
  依赖旧布局的形态偏移**，否则侧/背形态腿会悬空（实测 12~26px）。
- **判定坐标系归属要看动画实际表现，不能只看单帧数值**：用
  `scripts/audit-player-skeleton-clips.mjs`（逐剪辑首帧世界坐标对比）与
  `scripts/diff-skeleton-render.mjs`（逐帧像素差）交叉验证。
- **装配挪骨后剪辑关键帧的旧钉子**（2026-12-19 实锤）：剪辑 x/y 键是绝对局部值，
  骨骼 rest 挪位后仍钉在旧锚点的键不会跟着走——动画播放时该骨骼连同挂图整体
  偏离父关节（forearmR/L 曾钉在旧 (0,17)，偏 2.2~4.5px，表现为「骨骼与图片脱节」）。
  修复路径：编辑器「⤵ 装配→全部动作」按钮（基线存 `meta.restBaseline`，跨保存/撤销
  一致），或离线脚本按「最近锚点守卫」重对齐（`scripts/rebase-arm-forearm-pins.mjs`
  范式：只平移距旧锚点更近的键，rot 是姿态值不动）。

### 立绘骨架资产（2026-11-21 改造：单一骨架 + 大图 + 渲染缩放）

- **立绘与实体共用同一份骨架资产**（`EntityRenderer2D._getPortraitSkeletonEntry` 直接挂
  `live.skeletonId`，无派生文件）：立绘放大 = 渲染按框尺寸等比缩放（`SkeletonRenderer.render`
  的 width/height 已按框适配）。旧 `{skeletonId}-portrait` ×4 派生约定已废弃
  （`player-portrait.json` 478KB 冗余拷贝 + manifest 条目 + gen 脚本均已删除）。
- **部件图 4× 大图口径**：`assets/images/**/parts/` 下全部 character-part 图已程序化
  nearest ×4（214 张，manifest bounds/grid 同步实际尺寸）。**布局只看附件声明尺寸**
  （渲染 drawImage 大图到声明矩形），世界渲染逐像素不变；立绘框内放大即高清——
  美术重绘真 4× 高清图时直接替换 PNG，零代码改动。
- **附件绘制尺寸必须显式声明，不许依赖图片原尺寸隐式回退**：width=0 的附件渲染回退
  图片原尺寸——图片升级（或换图尺寸变化）就会布局爆炸。player.json / player-girl-001.json /
  player-humanoid.json 的全部零尺寸附件已按图片口径回填（102 处）；新增骨架同样规则。
- **装备覆盖件口径**：防具槽位**骨架附件已显式声明 width/height 时以骨架附件为准**，
  Mapper 不再写入物品 skeletonPart 的声明宽高（物品的 64×64 是通用画布口径，各骨架
  部件图实际世界尺寸不同：如 player-girl-002 胸甲 37×32 / 裙 51×54）；仅当附件无尺寸
  （empty 槽位）时才用物品声明宽高兜底。世界渲染与立绘（`stripAllSlotOverrideDimensions()`
  剥离覆盖宽高后沿附件口径）因此同口径——否则会出现「背包立绘正确、实机装备偏大」的根因。
- **骨骼实体的立绘兜底禁用精灵/外观层**：`EntityRenderer2D.renderPortrait` 对有
  skeleton 组件的实体，骨架资产与立绘图都未就绪时返回 false（调用方画占位剪影）——
  精灵帧图/外观层是世界拼装语义，直接画进 UI 立绘框必然错位。
- **世界首帧渲染预热立绘资产**（`_portraitWarmed` WeakSet）：实体骨架 ID 在世界渲染时
  即触发懒加载，打开背包立绘首帧即为骨骼动画，免兜底闪现。
- **统一骨骼头像（2026-12-19 用户裁定：低帧率动画 + 骨骼头像优先）**：HUD 头像/对话框/
  旁白头像共用 `EntityRenderer2D.renderAvatar`（场景门面 `renderCharacterAvatar`）。
  复用立绘骨架实例；头区取景 = `SkeletonRenderer.render` 可选 `collectBounds` 收集的
  头槽（`AVATAR_HEAD_SLOT_PATTERN`：head/hair/helmet 等 id 前缀）绘制 AABB，不同模型
  头身比/帽子自适应，不逐资产配裁剪框。性能：离屏快照 + 120ms 时间桶低帧率动画，
  命中帧一次 drawImage；换帽 ≤1 桶生效，身体装备不触发重渲染；快照按「实体+头部像素
  目标分桶」缓存，无头槽（非人形）标 noHead 不再重试，部件图未就绪清键下桶重试。
  优先级：**节点显式 portrait（路径 / 未解析到实体的键）> 骨骼头像 > 对话级
  presentation.portraitImage / dialogueAvatar 静态图 > 手绘兜底**（对话级默认静态图
  不阻塞骨骼头像——demo 所有对话都配了 portraitImage，若当作显式配置骨骼头像永远不出）。
  **portrait 键可解析到说话者实体时同走骨骼优先（2026-12-21 用户裁定：张角对话用张角
  骨骼动画头像）**：`DialogueBox` 经 `getEntityByPortraitKey`（ScenePanelLayout 注入
  `scene.resolveDialoguePortraitEntity`，demo 实现在 BaseGameScenePresentation）把键
  （如 `zhangjiao`）解析到带骨架组件的实体——与 `player` 键同为「谁在说话」的默认头像
  标记（explicit=false），PortraitsConfig 静态图降级为骨骼失败后的回退；键未解析到
  实体（未附身/跨场景未重建）回退显式静态行为，且这种来源**不串实体 dialogueAvatar
  链**（speakerKey 标记，否则骨骼失败瞬间会画出别人的头像）。取景等级
  `renderAvatar(options.crop)`：**HUD/方形对话头像 = 'head' 脖子以上**（底线钳到颈骨
  +6，HUD 不做圆圈裁剪、金边环只在静态兜底路径画）；**halfBody 对话窗口 = 'halfBody'
  半身**（底线钳到髋骨 +4）；**fullBody 对话窗口 = 'fullBody' 全身**；半身/全身
  `fit:'containBottom'` contain 底对齐，骨骼优先、静态图回退。裁切线读骨骼世界姿态
  （`worldPose.get('neck'/'hips')`，骨名缺省按比例线回退）。
- **骨骼头像快照两遍渲染（2026-12-19 实测坑）**：**部件实际内容普遍超出 meta 声明框**
  （girl-002 头顶设计 y=-126.7 而 meta.height=96，脚底锚定按 meta 映射会把头顶裁出画布、
  blit 采到空白——renderAvatar 返回 true 但头像透明）。必须两遍：先测量渲染
  （collectBounds 收集全部槽位包围盒，设计坐标与画布尺寸/裁剪无关），再按「头部像素
  目标（rect.height×1.2）÷ 头部包围盒」定比例、按内容包围盒定画布（脚底以上高度 =
  **-minY** 而非 maxY——脚部附件不落到 y=0）。**blit 源坐标必须加脚底锚点偏移**
  （x += canvasW/2、y += canvasH，漏加则源矩形为负采到空白；x 曾因头部恰在体轴上
  碰巧≈0 未暴露）。**反向坑：附件声明绘制矩形也普遍大于实际像素内容**（大画布小
  图形/透明边——girl-002 头槽声明框 76 宽 vs 实际可见头 ~19 设计宽），按声明框取景
  人物显小。collectBounds 的 info 带附件源矩形，调用方按源图 alpha 不透明包围盒
  细化（`_getAttachmentOpaqueFractions` 按附件终身缓存，探针画布仅首次读像素）。
  **narration 无头像区（2026-12-20 用户裁定：旁白不显示头像，仅对话取景）；带立绘形态
  （portrait/halfBody/fullBody）下 speaker=旁白 的节点由 `DialogueBox._effectiveBoxType`
  强制按 narration 取景（2026-12-21 用户裁定：旁白不要头像）——面板/布局/配色均按
  narration 口径，无头像区、整宽文本**；NPC 对话传交互实体（骨骼 NPC 自动受益）。
  失败（无骨架组件/资产未就绪/无头槽）返回 false，调用方回退各自静态图链。

### 形态偏移模板（美术摆位依据）

- 模板生成 `scripts/apply-form-template.mjs`，输出
  `assets/skeletons/presets/player.form-template.json`（含逐槽位逐形态的偏移与真人比例参照）。
- 推导模型：部位在形态 F 下的目标内容中心
  `x = 体轴 + 横向偏移·cos(θF) + 前后深度·sin(θF)`，`y` 取正面形态的解剖高度。
  θF：down 0° / side 90° / up 180° / SE·SW 45° / NE·NW 135°。
  横向偏移由**正面形态渲染实测**反推（不是魔数）；前后深度是解剖表（头 +2、背挂点 −4）。
- 派生效果：side 四肢横向投影收拢到体轴（双腿重叠）；up 横向整体镜像（背面左右互换）；
  斜向介于两者之间。头/发三态槽位（headSide/headBack/hairSide/hairBack）共用同一 landmark，只换图。
- **左向朝向由实体级 `sprite.flipX` 整体镜像**（`PlayerSkeletonStateMapper.isMirroredFacing`），
  故 SW 与 SE、NW 与 NE 的偏移数值相同，数据里不要再翻一次 x。
- 形态图在运行时只有两档：**精确匹配该形态 → 回顶层基准图**（`resolveAttachmentOffset`
  无中间级回退）。需要基准形态图的形态（NE/NW 斜后视用背面图）由模板生成时
  **显式继承写入** `directionOffsets.assetId`（`apply-form-template.mjs`）——
  推导用图与运行时渲染图必须同源，否则偏移按 A 图解、画面画 B 图。
  头部三态槽位例外：斜向换图靠 `SKELETON_HEAD_SLOT_PLAN` 显隐切换，不走 assetId。
- 换图后只需微调偏移：求解式已把图 pivot 差自动吸收
  （`挂点偏移 = R⁻¹(目标内容中心 − 骨世界位姿 − R·内容中心偏移)`）。

### 真人比例（7.5 头身）参照

- 模板文件 `humanProportionReference` 段给出 landmark 表（占身高比例，脚底=0、头顶=1）：
  眼 93% / 颏 87% / 肩 82% / 胸 72% / 脐 60% / 髋 48% / 膝 28.5% / 踝 4% /
  肘 63% / 腕 48.5%；肩宽约 2 头宽，腿长占 47%。
- 当前 player.json 部件图是 **Q 版（约 4.5~5 头身、头偏高、腿偏短）**，
  与真人比例的差距由美术重绘部件图消除，脚本不改部件图本身。
  实测差距用 `scripts/audit-form-template.mjs` 复核。

### transform 约束（挂件跟随挂件）

- 数据在 `doc.constraints`：
  `{ type:'transform', slot, target, mix, offsetX, offsetY, offsetRot, followRotation }`。
- 求解内核 `src/animation/SkeletonConstraint.js`（运行时渲染器与编辑器预览共用同一份）。
- 渲染/预览都是**两遍**：先算所有槽位锚点 → 应用约束 → 绘制（跟随者要先拿到目标锚点）。
- 校验器要求约束引用的槽位存在；Spine 侧无「附件跟随附件」等价物，导出时记有损。
- **编辑器可编辑（闭环）**：槽位检查器「跟随约束」区块（添加/改目标/mix/偏移/朝向跟随/删除），
  纯函数助手在 `editor/SkeletonEditorConstraints.js`；画布画 跟随者→目标 虚线 gizmo
  （端点=约束修正后最终锚点，选中高亮）；槽位改名/删除自动同步/清理约束引用（防悬挂）。

### 曲线烘焙（运行时查表）

- `src/animation/SkeletonBake.js`：按固定步长（默认 20ms）预采样成 Float32Array 表，运行时查表 + 线性插值。
- 烘焙取值**必须复用引擎自己的 `sampleClip`**（别另写一份插值，语义会漂移）。
- 字段名坑：局部姿势对象是 `sx/sy`，烘焙表列名是 `scaleX/scaleY`（写错会静默失效）。

### 时间轴曲线编辑器（贝塞尔手柄 / 按属性分轨）

- **数据**：关键帧键可带 `in:{x,y}` / `out:{x,y}`（Unity 切线约定，两切线都按正向时间表达；
  x∈[0,1] 保证时间单调，y 允许 ±2 overshoot 做预备/跟随）与 `hold:true`（该键→下一键阶跃）。
  「按属性分轨」= x/y/rot/scaleX/scaleY 各自独立成曲线，键字段非 null 即该属性有键。
- **段插值单一来源 = `SkeletonCurve.segmentProgress`**（hold → 贝塞尔 → 命名缓动 → 线性）：
  `SkeletonPose.sampleField` 与编辑器曲线面板（折线经 `sampleNumericCurve`）都复用它，
  **禁止另写插值**——编辑器预览必须=运行时表现。
- `parseSkeletonAsset` 保留合法 `in/out/hold`（非数值/半残对象剥离，静默丢弃不报错；
  越界 x 钳制回 [0,1]——保留手柄方向意图并保证求解器单调域，源头报错由校验器负责）；
  `SkeletonAssetValidator` 校验控制点必须是 {x,y} 数值且 x∈[0,1]。
- 编辑器纯函数在 `editor/SkeletonEditorCurve.js`（分轨提取/控制点几何/拖拽写回/预设/折线采样，
  配 SkeletonEditorCurve.test.js）；UI 是时间轴工具条「📈 曲线」面板：属性 chips 分轨切换 +
  手柄拖拽 + 键值垂直拖拽 + 缓动预设（线性/缓入/缓出/缓入缓出/保持/清除）。
- **符号坑**：in 侧 y 与 out 侧相反——out.y=(pointV−a.v)/delta，in.y=(b.v−pointV)/delta
  （控制点公式 p2 = B − in·(span,delta) 反解所致，写反了拖拽方向会镜像跳变）。
- **水平段坑**：delta≈0 时 y 无效果（整段斜率恒 0），拖拽只改 x、保留原 y。
- 拖拽结束/预设应用后要 `parseSkeletonAsset` 重建运行时（曲线手柄进采样）+ `_markDirty()`；
  撤销走既有延迟提交 `_pushHistory`（拖拽首次移动才压栈）。

### 骨骼导出（Spine 格式）

- 导出器 `src/dev/SkeletonSpineExporter.js`（纯函数）+ `scripts/export-skeleton-spine.mjs`
  （离线脚本：sharp 合成图集 + 落盘 + 报告）。
- 输出 **Spine 3.8 格式**（兼容性最广：spine-canvas / Spine Unity / cocos-spine）。
- 映射要点：Spine transform ↔ 本引擎 `inherit`；**Spine 时间轴是相对 setup 的增量/比例**
  （导出必须转差值/比值）；缺省帧在本引擎是「取下一有效值」的阶跃，导出要补阶跃关键帧；
  **曲线段语义对齐 `segmentProgress`（hold → 贝塞尔 → 命名缓动 → 线性）**：
  hold → "stepped"；`out/in` 手柄 → curve 数组 `[out.x, out.y, 1-in.x, 1-in.y]` 1:1 无损
  （两端同为段归一化控制点，缺省侧补 1/3）；ease 作用于**结束于本键**的段（A→B 取
  B.ease||A.ease），写在 Spine A 键的 curve 上——Spine curve 描述「本键→下一键」段，
  旧实现写在 B 键行导致缓动晚一段生效（已修）；末键无后继段不写 curve（循环回绕另有 lossy）。
- **方向形态 → 一形态一个 skin**（skin 名 = 形态键），目标端按方向 `setSkin` 切换。
- 有损项必须写进 `export-report.json`（`report.lossy`）：`inherit=noRotation`、`slot.follow=noScale`
  （Spine 附件天然跟随骨骼缩放）、sequence 附件、循环回绕插值、transform 约束。

### IK 约束

- **IK 求解器在 `src/animation/SkeletonIk.js`（纯函数）**：两类——`aim` 链式朝向 IK
  （根骨对齐目标方向、链内相对偏角保持，等价 Spine IK constraint）与 `twoBone` 位置 IK
  （CCD 迭代，链末端原点命中目标，等价 Unity TwoBoneIK；对任意局部偏移都收敛）。
- **IK 数据不进资产 JSON**：编辑器侧是工具态（`SkeletonEditor._ikTool`），拖目标点实时求解
  并**直接写回 FK**（动画模式打 rot 关键帧 / 装配模式写静止姿态）——即「用 IK 摆姿势并烘焙
  成 FK」，导出与运行时不残留 IK。运行时侧是实体本地约束
  （`SkeletonComponent.setIkConstraints/setIkTarget`），目标点用骨骼资产坐标系。
- **骨链必须是连续父子链**（`resolveIkChain` 校验），非法链整条约束被安全忽略。
- IK 求解改写的是**局部 rot**，因此任何导出格式都只需处理 FK 关键帧。

## 开发流程
1. 功能开发前先更新 spec 文档
2. 实现功能并编写测试
3. 创建独立测试页面验证
4. 更新相关文档
5. 提交代码前运行所有测试

## 注意事项
- 避免使用全局变量
- 及时清理事件监听器
- 注意内存泄漏问题
- 保持代码简洁可读

## 修复失败测试的判定顺序
改测试前必须先判定失败根因，按序核查三种可能，禁止直接改断言凑绿：
1. **功能本身不存在或已被删除**——先查被测数据/接口是否还在（如引用的事务定义、任务步骤 id 是否被内容迭代删掉）；不存在则测试应改为自持数据或删除该用例，而不是硬凑。
2. **功能已被修改演进**——先跑探针/实际调用拿当前真实行为，确认是合法演进（如数据修齐、格式升级）后，按新语义更新断言与 golden 快照；若是被测代码的 bug（如漏登记 schema、行为与设计不符），修被测代码而非测试。
3. **测试自身错误**——漏 import（vi 等）、环境声明缺失（浏览器侧模块需 `// @vitest-environment jsdom`）、断言引用了错误的字段/元素（如 Component 用 `type` 不是 `name`）、超时余量不足。
判定依据必须来自实际验证（打印实际值、查数据源、读实现），不凭猜测改期望值。

## 调试模式
- BaseGameScene 有 `this.debugMode` 属性（默认 false）
- 开启方式：控制台执行 `sceneManager.getCurrentScene().debugMode = true`
- 右键移动的绿色落点光圈是正式功能，始终显示，不受 debugMode 影响
- 新增调试功能时，遵循同样模式：正式功能始终显示，调试信息用 `if (this.debugMode)` 包裹

## Kiro新版本函数有变化，使用以下方法
- fsWrite: parameters required: ["path", "text"]
- fsAppend: parameters required: ["path", "text"]

## 美术资源

- 缺图时默认自动生成并接入，不要询问、不要留代码色块或兜底圆点、不要以"美术待补"跳过。
- 先复用：已在 `assets/manifests/assets.json` 或 `assets/images/` 中的资源直接引用其稳定 ID，同一内容不重复建 ID、不重复生成。
- 生成格式优先手写 SVG，放 `assets/images/<场景或分类>/`，文件名 kebab-case；不放大低分辨率图冒充高清。
- 世界物件 pivot 用脚底中心 `{x:0.5,y:1}`，UI 图标用居中；尺寸和配色对齐同类已有资源与 `config/presentation.json` 的 `palette`。
- 必须在 Manifest 登记：`assetId` 与 `imageId` 同值，命名 `<场景或域>.<类别>.<名称>`，生成图 `status: ai-generated`。
- 内容定义（items / resourceNodes / enemies / npcs 等）写稳定 `imageId` 加 sprite 尺寸；场景 JSON 只引用 ID，禁止硬编码图片路径。
- 若某类对象的渲染路径还不消费稳定 ID，先把"稳定 imageId 优先 → 已有手绘或代码样式 → 通用兜底"补进框架渲染器并让放置点预载图片，再接内容；不在 Demo 另写图片解析。
- 稳定 ID 必须贯穿整条链路：拾取、奖励、装备和存档在复制物品字段时都要带上 `imageId/assetId`，否则同一物品在地面有图、进背包却退回手绘或首字占位。
- 生成图是可替换的临时资产：换正式美术时保留原 ID 和场景引用，只替换文件；图片只属表现层，不作业务事实源。
- 完整流程见 `yijian18-game-demo-development-plan.md` 第 15.1 节。

## 用户约束
- 用中文回答
- 当前工作区禁止发起任何子代理请求：不得调用 `context-gatherer`、`introspect`、`general-task-execution`、`semantic_reviewer` 或其他子代理；不得为调查、确认 Kiro 行为、代码分析或实现任务请求子代理审批。必须直接使用已提供的工具完成工作。
- 执行task时，当完成一个小任务后，继续往后执行，拥有所有权限。
- 描述工作项时使用开发计划中的正式阶段和小节名称（例如“P4.5 载具、运输和攻城”），不得使用仅存在于对话摘要中的“TASK 13”等临时编号；需要细分时在正式名称后补充具体功能名。
- 不要主动创建新的文档和总结。
- 所有功能，优先使用和复用已有系统的功能。
- 不要每次都写文档。除非我要求，否则不要写文档。
- 可以创建测试页面。
- 调试完成后，如果要删除调试信息，要先询问我是否同意删除。不要自动删除。
- 如果框架有功能，则优先使用框架功能，如果框架没有功能，则自己实现，并且将功能添加到框架中。
- 在zhangjiao的demo中，装备栏 就是指 PlayerInfoPanel
- 允许（并且应该）根据每次对话中新学到的知识，主动更新 `.trae/rules/` 与 `.trae/rules-archive/` 下已有的规则/设计文档，无需再询问。这是"不要主动写文档"的例外。
  - 适用：修正与代码不一致的描述（如快捷键、API 签名、字段名、文件路径）、补充新踩到的坑与其根因、记录新加入框架的通用能力。
  - 边界：只更新**已存在**的规则/归档文档；新建规则文件仍需先征得同意。不把一次性的调试过程、任务进度、完成总结写进去。
  - 要求：写根因和约定，不写变更日志；改完在回复里说明改了哪个文件的哪一条。
- 规则加载边界（2026-12-14 用户定稿）：`.trae/rules/` 只保留 `project_rules.md` 与 `testing-policy.md`；其余专项设计文档归档在 `.trae/rules-archive/`，不作为规则自动加载。仅当任务涉及对应模块且需要其中的设计约定时，按需 Read 对应文档，禁止每次会话或每个任务全量读取；更新这些文档时继续留在归档目录，不要移回 `.trae/rules/`。
- fsWrite 单次传大文本时会失败，要用分段写入。
- 终端操作优先使用简短、可读且单一用途的命令；避免长串 inline Node/PowerShell 脚本、复杂嵌套引号和多重命令链。需要组合校验时，拆为可以独立观察输出的短命令。
- 任一工具操作或实现步骤卡住超过 60 秒时，立即停止等待并改用另一种更小粒度或不同工具的方式；同一目标连续尝试三次仍卡住时，自动停止该目标并在回复中说明阻断，不继续无限重试。
- 修改功能时，不要管 desktop 内的文件，因为那是打包为 exe 用的。
- 修改完成后，不得自动运行 diagnostics、`node --check`、Vitest 或其他测试、构建命令（`npm run build` / `vite build`），也不得自动启动开发服务或其他服务。只有用户在当前请求中明确要求“验证”“检查”或“测试”时，才执行其指定范围内的命令；未明确范围时先询问，不擅自扩大为全量测试、构建或启动服务。不要添加临时文件做测试；有错误我会自行提交错误问题或错误日志。
- 任何修改，都不要兼容错误，不要隐藏错误，不要兼容多版本。而是从根本上去解决错误。所有逻辑不通，或者解决不了的，一定要把问题抛出来，让我来分析和选择方案解决。
- 当缺少工具时，直接告诉我需要安装什么




## 存档迁移（导入/导出）

- 登录菜单提供「导出存档 / 导入存档」按钮（仅 index 登录场景，游戏进行中隐藏）：经
  `SaveTransferCore`（src/platform/save/）把 `yijian18_saves` 的 snapshots+snapshots_meta
  全部记录打包为版本化 JSON 信封（type=yijian18-save-transfer）下载；导入时校验信封
  类型与 gameId、键前缀强校验（跨 gameId 记录静默跳过）、put 覆盖同 key，完成后刷新
  「继续游戏」按钮态。
- 底层能力在 `IndexedDBAdapter.exportAllRecords / importRecords`（框架级，供其他入口
  复用）；localStorage 后端不支持迁移。
- 用途：存档按「浏览器 profile + 源」隔离（Chrome / Trae 内置预览 / 桌面壳各自独立，
  互不可见），迁移进度 = Chrome 导出 → 目标环境导入。
- File 导入带 window.confirm 覆盖确认；传入信封对象的程序化调用（验证/脚本迁移）跳过
  确认直接执行。

## 生产包黑屏排查顺序

Android/WebView 壳里出现「DOM UI 正常、画布全黑、不闪退」时，先怀疑生产构建降级产物里的作用域 bug，不要先怀疑 WebView 或资源路径：

1. 用生产构建（`vite preview` 或等价静态服务）在桌面 Chromium 复现，并对照 dev server；dev 正常、生产黑屏基本即可锁定降级产物。
2. 看 console 首个 `ReferenceError: xx is not defined`；用未压缩构建（`--minify false --sourcemap`）拿到真实变量名与行号，再回源码定位。
3. 常见根因：默认参数里的可选链调用 `a?.b?.(...)` 被 esbuild 按 `target: es2018` 降级成引用作用域外临时变量；改为函数体内取值即可。

注：把构建 `target` 提到 `es2020` 可避开该类降级 bug，但会抬高 WebView 版本门槛，**未采纳**。

## 跨 chunk 传送与逐帧流式更新的互斥（2026-12-21 实锤）

- `ChunkNavigator.prepareTarget` 在导航目标位置调用 `WorldStreamingManager.update` 时，
  `AFTER_SCENE` 帧钩子会用玩家**旧位置**再调一次 update；目标 chunk 不同 →
  `_cancelPending()` 取消导航加载，`prepareTarget` 返回 ok:false，表现为
  `trg_*_travel_*` 的 `targetPrepareFailed`（游走/回程时偶发，不是资源缺失）。
- 约定：**导航准备期间必须暂停逐帧流式更新**——`DataDrivenPrologueScene._streamingNavigationActive`
  置位后 `getPosition` 返回 null，导航 prepare 结束再复位；不要在 `prepareTarget` 里裸调 update。
- `targetPrepareFailed` 的触发器日志必须带底层原因：`CanonicalStateTransactionService`
  已透传 travel 失败的 `error.message/details`，不要只抛笼统 code，否则无法区分
  「被取消 / 缺资源 / 区块非法」。

## 战斗资源条与 Boss 状态 HUD（2026-12-18 用户裁定）

- **怒气条（橘红 #ff5a1f）/ 体力条（橙黄 #ffc02d）不再显示在任何实体头顶**（玩家/将领/NPC/怪物/Boss 一律如此），`EntityRenderer2D` 不画头顶资源条。
- 玩家的怒气条/体力条由 `src/ui/PlayerResourceBars.js` 渲染：UI 编辑器有独立条目 `rage-bar`（怒气条）/ `stamina-bar`（体力条），**位置、宽高与内容（`text` 显示文字 / `barColor` 条颜色 / `showText` 是否显示数值）均在 UI 布局 JSON 中可编辑**，运行时经 `ScenePanelLayout._resolveResourceBarLayout` 逐帧读取；无布局条目时回退底部按钮条左侧/右侧上方动态锚点（`_resolveBottomBarBounds` 取「底部控制栏可见技能槽包围盒（`BottomControlBar.getButtonsBounds`）+ PC 功能按钮」）。
- Boss 的**血条与技能条**由 `src/ui/BossStatusHud.js` 渲染在**物品信息框（EntityInspectPanel）同槽位**（屏幕顶部 E 键提示条下方 `INSPECT_PANEL_TOP_Y`，水平居中，属性信息弹窗可见时向下让位），面板宽度 = 逻辑宽 50%（接近半屏）；内容含 BOSS 徽章、名称、等级、大幅血条与技能/普攻条（数据源 `entity.attackActionCountdowns`，回退普攻冷却）。Boss 头顶只保留名字，不再画血条与倒计时条。
- 显示目标：选中的 Boss 优先，否则取最近的存活 Boss；仅在交战中 / Boss 进入攻击编排 / 玩家进入 `BOSS_HUD_SHOW_RANGE`（720px）时显示。
- 怒气条/体力条**仅在数值增加或消耗（值变化）时显示**，变化后保留 3 秒（`REVEAL_DURATION_MS`）再隐藏，其余时间隐藏；切换玩家实体重置跟踪基线不闪现（2026-12-18 用户裁定）。
- 两个 HUD 分别挂在 `SceneRenderPipeline.screenLayers`（`renderPlayerResourceBars` 紧随 `renderBottomControlBar`、`renderBossStatusHud` 紧随 `renderPlayerHud`），`screenLayerNames` 必须同步插入同名占位、`UI_CHROME_HIDDEN_SCREEN_LAYERS` 同步登记（「关闭游戏界面」一并隐藏）。

### 输入键名归一化（InputManager.keyMap 坑）

- `InputManager.isKeyPressed(key)` 的 key 是 `keyMap` **归一化后的虚拟键**，不是原始按键名：
  `W/↑ → 'up'`、`S/↓ → 'down'`、`A/← → 'left'`、`D/→ → 'right'`、空格 → `'space'`、Escape → `'escape'`、Enter → `'enter'`。
  写 `'w'` / `'s'` / `'arrowup'` / `'arrowdown'` / `'a'` / `'d'` 永远返回 false（模态菜单上下/左右选择失效的根因）。
- 模态面板的键盘方向选择一律读 `'up'/'down'/'left'/'right'`（同键自动兼容 WASD 与方向键），再叠加手柄摇杆；不要另写原始键名分支。

### 营地选址内容落位与 2.5D 栅栏（2026-12-22 用户裁定）

- **营地模板坐标语义**：`TPL-S02-camp.json` 的 placements 已是宿主场景局部坐标（营心 = `meta.campAnchor` 624,404，相对营心 = 坐标 − campAnchor）；`SanguoWorldRuntimeCoordinator.mergeSceneTemplatePlacements` 只加宿主块偏移、**不再加 `campAnchor`**，选址平移由组级偏移 `delta = site.world − (campAnchor + 块偏移)` 叠加，净落点 = 相对营心坐标 + `site.world`，与建筑蓝图实例（蓝图坐标 − 蓝图锚点 + `site.world`）同口径。重复加 `campAnchor` 会把模板剩余剧情物推离营心 `(+624,+404)`，与蓝图建筑/交互区错位（2026-12-23 蓝图单一来源改造修正）。**营地蓝图通用（2026-12-23 用户裁定）**：稳定 `placementId` 用场景无关命名（如 `camp-smithy`/`camp-granary`，= 蓝图对象 id），`hostScene` 限制已删除——placement id 本就按场景作用域隔离，同一蓝图在任意野外场景实例化复用同一稳定 ID（触发器/任务 mapTarget/工位锚点 `stationViews` 全部引用场景无关 ID）；未声明 placementId 的对象才用 `bp:<instanceId>:<key>`。任务/固定工位已建成的建筑（S10 四件套的营火/箭塔）通过实例 `skipObjectKeys`（对比叠加）跳过蓝图重复生成，升级差分同样按 skip 过滤。
- **组级偏移注册时机**：`_confirmCampSite` 必须在选点确认当下用显式营址调用 `_applyCampSiteOffset({ world })`——`storyState.s02Camp.site` 要等施工完成 `handleCampCompleted` 才落库，旧调用读到空 site 会清空全部组级偏移，`_runBatches` 把营寨建筑立回原锚点。落成后再按持久化 site 幂等对齐一次。
- **粮账营地标跟随实际营址**：`registerFieldCamp` 要把世界坐标 `position` 与 `sceneId` 传给 `FoodLedgerSystem.registerCamp`；大地图营地标/押运目标读 `camps.get(id).position`，不同步会永远停在 `game.project.json` 初始锚点（世界系）。`upgradeCamp` 的局部兜底坐标也要按块偏移转世界后再登记。
- **营地大小**：S02 `campRadius: 780`（原 260 的 3 倍），选址尺寸档 540/660/780（`CampSitePanel`），栅栏成圈半径走 `site.radius`（贴合地形自动降档后写实际生效的 `appliedRadius`）。模板内「必须有的建筑」须全部落在最小档椭圆内（`isInsideCampRadius` 判定：x/r、y/(r·0.6)）；地形贴合硬约束按放置物实际占用（锚点 + 占地外扩）落在最终环内校验。
- **2.5D 栅栏**：静态件设 `transform.groundAlign = true` → `EntityRenderer2D` 用剪切变换（`transform(cos, sin, 0, 1)`，|cos| 钳到 `GROUND_ALIGN_MIN_COS=0.35` 防侧向塌线）让底边沿地面切线倾斜、立面保持竖直；**整图旋转会让侧向栅栏躺倒**。栅栏图非透明内容只占 0.89 宽，绘制宽按段长×1.15 让相邻段轻叠不露缝（碰撞仍按段长）。**厚度（2026-12-23）**：单层平面贴图像纸片，运行时 groundAlign 分支与蓝图编辑器预览统一调用 `src/core/blueprint/FenceSpriteDraw.js`（`drawFenceSpriteThickness`/`drawFenceSprite`），按贴图 alpha 剪影挤出暗色侧壁（2026-12-24 用户裁定：**不要亮色顶边/白线**，否则像厚纸壳）：栅栏 `FENCE_SPRITE_EXTRUDE_RATIO=0.12`，挤出方向按 `resolveFenceExtrudeLean(angle, xAxis)` 沿墙面法线朝观察者倾斜（`drawFenceSprite`/`drawFenceSpriteThickness` 的 `leanRatio`，编辑器预览与 `EntityRenderer2D` groundAlign 分支同传）；建筑 `drawIsoBuildingSprite` 右下挤出（`BUILDING_SPRITE_BOTTOM_RATIO=0.09`、`LEAN_RATIO=0.5`），编辑器 `SceneEditorCanvas` ref 建筑与运行时 `EntityRenderer2D` building 实体（非 groundAlign）共用；构建剪影时剔除 alpha<56 的软组织阴影，扣掉原轮廓后只露出外侧厚度，离屏按「贴图+参数」缓存；不要只在编辑器或运行时单边改厚度公式，保证预览=落成。
- **场景编辑器营地模板**：`editor/config/scene-templates.json` 的 `tpl_camp_circle_large/circle_medium/square_medium/hexagon_medium/octagon_large` 提供五种形状/尺寸的标准营地骨架（`meta.campShape/campRadius` + `营栅环` 示意多边形，由 `buildRingVertices` 生成）。
- **据点类斜 45° 2.5D（2026-12-24）**：框架层 `BlueprintFenceGeometry.js` 提供 `projectIso45/unprojectIso45`（先还原地面 y/Y_SCALE 再旋 45° 并压回 0.6，面积保持）；8 个营型预设由轴向原始轮廓经 `projectIso45` 统一旋成菱形（`buildNormalizedFencePresetVertices`），默认门位由边中点相对质心的屏幕角度选出（单门朝左下 135°，双门朝左下+右下 135°/45°，`FENCE_PRESET_DEFAULT_GATES` 与蓝图 `ringTemplate.gates` 同源）。营地 L1/L2/L3 蓝图的 `ringTemplate` 与场内布局、S02 六个 `S02-zone-camp-*` 交互区、`TPL-S02-camp.json` placement 均绕各自 authored 锚点按 `T*0.88` 旋转后，再按 `ISO45_PRESET_SHRINK=0.7` 与布局/交互区同步收拢（总缩放 0.88×0.70，campRadius 仍 780、三档 540/660/780 不变；蓝图锚点 780,480；S02 锚点 624,404，`CAMP_CONTENT_ANCHOR` 与 `CAMP_DEPART_ZONE_LOCAL_CENTER=455.87,561.85` 同步）；要塞/城池**不再手摆墙段建筑**，改为营地式程序化城垣环：`scene.meta.campAnchor/campRadius`（fortress 640,360/R=400；city 640,370/R=420）+ `fenceDefaults = { style:'cityWallSmall', gateCount:1, shapes:[{ id:'city_wall', label:'堡墙/城垣', preset:'square', ringTemplate }] }`，墙段由 `BlueprintFencePreview` 用 `cityWallSmall`（`DEFAULT_FENCE_STYLES` 新增：city.structure.wall，120×72，段长112，厚22）groundAlign 真贴图绘制，门位默认左下边，角楼移到菱形四顶点、门楼移到左下门边中点；`BlueprintFencePreview.buildInitialFenceDraft` 仅 `blueprintType==='camp'` 自动补齐 8 种营型，非营地据点只保留自己声明的形状；pass 布局按 `T*0.9` 旋转。建筑素材同步改为斜 45° 3/4 视角：city 四件与 `s09/city-prison.png`、`pass/pass-tower.png` 原位重绘；营地建筑改用新增 `assets/images/s02/camp-*.png`（manifest `s02.structure.camp*` 资产、`library.json` `building.s02.*` 的 imageId 已切到新资产）；`building.city.wallSide` 尺寸改为 140×96（footprint 104×50）。改营型/城防布局或换建筑图时必须保持「投影/门位/菱形边朝向/iso 3/4 图」四处一致。**营地可扎营几何约束（2026-12-24 修复无法扎营）**：L1/L2/L3 场内布局统一按 `T*0.88*0.70` 变换（L2 曾漏变换导致建筑落在环外、660/540 档必报 `placementsOutside`）；偃月营南侧内弧必须位于营心外（不能穿过营心，否则营心与南侧建筑落在环外）；`_resolveBlueprintObjectExtent` 的占地外扩按**地面 footprint**（半宽取 `footprint.width/w`，否则定义宽 64；半深取 `footprint.depth/h`，否则 32，再乘 `Y_SCALE`），不能用建筑精灵屏幕高度（立面朝上，后排建筑立面本就高出北侧栅栏）；`resolveTerrainFittedRing` 硬校验锚点 + 地面占地九点（`_getCampSiteRequiredPoints`）全部位于最终环内并留 6px 净空。**栅栏环选中信息（2026-12-24）**：蓝图编辑选择模式下点击栅栏墙段/营门可视区域即选中环（`editor.fenceSelection = { kind:'blueprintFence' }`，虚线高亮），右侧「选中对象」经 `BlueprintFencePreview.getFenceSelectionInfo()` 显示组成（墙段数+营门数=共 N 块）、每块血量（`DEFAULT_FENCE_STYLES[*].maxHp` 单一来源：wood120/barricade180/wall300/stone420/cityWall600/cityWallSmall480，S02 同值）、总血量（块数×每块血量）、段长/厚度/营门尺寸，并提示近战需先击破栅栏/营门才能攻入营地；编辑顶点/切营型/切材质时经 notifyChange 实时刷新，点空白处或选择其他对象清除。
- **栅栏环几何单一来源与蓝图真贴图/多营型环编辑（2026-12-24 迁移）**：环几何内核（buildRingVertices/planRingSegments/defaultGateEdges/ringTemplate 序列化与展开/带门位重排的插删点/材质视觉常量/营型标准预设 `FENCE_SHAPE_PRESET_LIST`/地形贴合 `resolveTerrainFittedRing` 等）在框架层 `src/core/blueprint/BlueprintFenceGeometry.js`，运行时 `CampFenceRing.js` re-export、S02 `fence.styles` 直接 spread 视觉常量、`EntityRenderer2D` 共用 GROUND_ALIGN_MIN_COS——禁止另写几何或 groundAlign 换算。**门件宽度必须封顶**：`planRingSegments` 对门位边只在中点居中放一扇标准宽门（`max(96, 段长×1.6)`，不超过边长），门两侧剩余边段按段长拆成普通栅栏段——禁止整条边（如方营/偃月营的整条南墙）当作一扇门渲染，否则贴图被拉成巨门。**营型轮廓与门样式差异化**（2026-12-24）：8 种标准预设各自有可辨轮廓（圆营 16 边近圆 / 方营近正方 / 直营窄长条 / 六角营尖角六边 / 八边营大倒角八角 / 六花营外凸六瓣 / 偃月营内凹新月 / 重垒方营四角角台台阶形），默认门位由 `FENCE_PRESET_DEFAULT_GATES` 登记（直营、重垒方营各 2 门），门宽/门高按 `resolveFencePresetGateVisual(preset)` 的 `gateLengthFactor/gateHeightScale` 缩放；运行时栅栏状态（`storyState.s02Camp.fence.preset`）与营地选址规划需带 `preset`，编辑器预览/选址 ghost/运行时成圈/缺口修补共用同一解析，新增营型或改门样式必须同步这四处。**栅栏材质表**（2026-12-24）统一在 `DEFAULT_FENCE_STYLES`：`wood` 木栅栏 / `barricade` 拒马 / `wall` 土垒（专属 `s10.construction.earthRampart` 满宽连续夯土版筑墙图，可无缝拼接，不再复用木栅栏图）/ `stone` 石垒（`s10.construction.stoneRampart` 满宽错缝干砌块石墙图，可无缝拼接）/ `cityWall` 城墙（复用 `city.structure.wall` 垛口城墙图）；编辑器材质下拉由该表动态生成，S02 运行时 `fence.styles` spread 同源字段，要塞/城池/关隘蓝图复用这些材质键（fortress/city 城垣环用新增 `cityWallSmall`（名称「城墙·小」，复用 `city.structure.wall` 图，120×72、段长112、厚22），pass 用 `cityWall`；S02 `fence.styles` 同步登记 `cityWallSmall`（480HP）保持编辑器预览=运行时解析）。**营型归入蓝图**：营地关卡形状由各等级蓝图 `fenceDefaults.shapes[]` 定义（每项 `{ id, label, preset?, ringTemplate:{vertices,gates}, style?, gateCount? }`，同等级多形状内嵌同一条蓝图，仍禁止同类型同等级多条蓝图）；`effects.siteShapes` 与顶层 `fenceDefaults.ringTemplate` 已废弃，`CampFenceRing` 不再保留 `CAMP_SITE_TEMPLATES` 硬编码。蓝图编辑器 `editor/BlueprintFencePreview.js` 用真贴图（groundAlign 剪切同源、底边对齐，经 `FenceSpriteDraw` 加暗色侧厚）画栅栏，并经 `editor.canvasInteraction` 钩子（SceneEditorInteraction 的 mouse/key 优先询问，返回 true 才消费）支持环编辑：草稿存 `sceneData.meta.campFenceShapes = { activeShapeId, shapes:[{ id, label, preset, vertices, gates }] }`（顶栏固定展示全部 8 种标准营型：圆营/方营/直营/六角营/八边营/六花营/偃月营/重垒方营，蓝图 `fenceDefaults.shapes` 缺失的预设按 `campAnchor/campRadius` 自动补齐展示并在保存时写回；不提供新增/复制/重命名/删除营型入口；只在蓝图编辑挂载 overlays + canvasInteraction，模板/普通场景清空），保存时逐营型经 `serializeFenceRingTemplate` 写回归一化 `fenceDefaults.shapes` 并删掉落盘副本的 campFenceShapes 临时键。修改前 `saveHistory()` 才能正确 undo（SceneEditorHistory.undo 直接弹栈赋给 sceneData），读取草稿一律走最新 sceneData 不缓存引用（undo/redo 会整体替换 sceneData）。
- **营地栅栏 `fence.built` 与蓝图营型成圈（2026-12-23 根修 / 2026-12-24 营型迁移）**：三处写 fence（`_buildCampSiteFence`/`_buildFenceRing`/`_applyFenceAdjustment`）必须带 `built: true`（漏写会导致开关门/破口修理/「重成圈」面板/读档按 fence.vertices 恢复全部失效）。读档 `reconcileCampBuild` 对已有合法 vertices+gates 但缺 `built` 的旧档补写 `built: true` 后按原顶点恢复，不覆盖玩家调整。初次成圈/选址统一按蓝图 `fenceDefaults.shapes` 所选 `shapeId` 的 `ringTemplate` 展开（`_campSiteVertices`/`_campSiteRingPlan`/`_resolveInitialRing` 同一解析），模板非法显式返回 `fenceTemplateInvalid`（不静默换形状掩盖配置错误）。`confirmCampSite` 把最终 `vertices/gates/appliedRadius/shapeId/terrainFit` 写入 `storyState.s02Camp.site`，`_buildCampSiteFence` 优先直接消费 `site.vertices/gates`（预览=落成，不在建圈时二次拟合）；旧档 `site.shape` 按同名/同 preset 映射营型，找不到回退首个营型。成圈后 `storyState.s02Camp.fence.vertices` 是唯一事实源，升降级不重置玩家顶点。
- **营地地形自适应营形（方案 B，2026-12-24）**：选址面板「贴合地形」开关默认开；`CampFoundationFlow._resolveCampSitePlan` 是 ghost 预览/面板快照/确认共用的唯一解析：按所选营型模板用框架层 `resolveTerrainFittedRing` 沿周向射线（36 条）采样地形可建边界（`SceneTerrainCollision.isPositionBlocked` + 水体多边形，覆盖阻挡/水/树/水池），预留 `TERRAIN_FIT_MARGIN=20` 径向收缩为合法星形简单多边形，并硬校验蓝图全部放置物锚点 + 地面占地外扩九点（`_getCampSiteRequiredPoints`：地面 footprint，不按精灵屏幕高度）位于环内；尺寸放不下按 780→660→540 自动降档，面板状态行与选址标签必须显式提示（不得静默降档），最小档仍失败显式判非法。**判非法也必须能看见范围**：`placementsOutside`/`gateInvalid` 失败结果保留已拟合 `vertices`，`_resolveCampSitePlan` 失败时写入 `plan.vertices`（无拟合环回退模板环），`_drawCampSiteGhost` 非法态按红色虚线照常绘制该环，不能因失败返回空顶点导致范围虚线消失。门数保持、门位优先原模板方向，被挡则重选可用边；保留环缘近水源（`waterNearRadius`）与可建校验；暂不支持整体旋转。选址期按营心/营型/档位缓存，只在选址模式计算，建圈消费最终 `vertices/gates` 不二次拟合。
- **营地营门统一由环生成，不再摆内圈 `camp-gate`**：L1/L2/L3 营地蓝图布局不声明 `camp-gate` 放置物，营门只由环上 gate 边程序化生成（`camp-fence-gate-e<edgeIndex>`）。主营门世界坐标统一走 `CampFoundationFlow.getPrimaryGateWorldPosition()`（边中点、排除 breaches、取最靠南；未建成返回 null）；S02 启程区 `S02-zone-camp-depart` 的 targetOffsets 与 `departNow()` 130px 距离判定都锚定该坐标（经 `onFenceUpdated` 回调同步），不要再写死 `(600, 528)`。
- **营地交互区随选址平移**：`S02-zone-camp-{forge,workshop,recruit,granary,depart,banner}` 这些区域对象在 S02.json 里是固定坐标，走 `SceneTriggerBindingSystem.setTargetOffsets(targetId → {x,y})` 叠加目标几何偏移（与 placements 组级偏移同 delta；区域几何与 placement 均为世界系、块偏移相消）。偏移后交互命中框/提示/任务标记（`SceneHudUpdater._resolveTaskMarkerPosition` 优先 `resolveBindingAnchor`）一并跟随；无 site 时传 null 清除。不要改 S02.json 的 zone 坐标（旧档/选址前仍按原地交互）。

### 营门开/关两态与蓝图建筑内容库校验（2026-12-25）

- **营门两态贴图**：内容库 `fenceStyles` 每条材质有 `imageId`（墙段）/`gateImageId`（营门关）/`gateOpenImageId`（营门开），关/开贴图同画布（默认营门 `s12.structure.yamenGate`/`yamenGateOpen` 180×110；城墙材质 `city.structure.gateArch`/`gateArchOpen` 200×88）。解析走 `mergeFenceStyles` ← `resolveFenceVisualSpec` 同源；`mergeFenceStyles` 在条目覆盖了 `gateImageId` 却未给 `gateOpenImageId` 时会清掉旧开门图（避免关/开贴图错配）。运行时 `CampFoundationFlow._spawnFenceSegmentEntity` 记录门实体 `campGateClosedImageId/campGateOpenImageId` 并预热开门图，`_setGateOpen` 直接切 `sprite.spriteSheet`；缺独立开门图才退回旋门+半透明兜底。编辑器顶栏「营门预览：开/关」仅预览不落盘。
- **蓝图建筑必须在内容库中**：蓝图布局所有 `type:'ref'` 对象的 `kind:'building'` 必须在 `library.buildings`、`kind:'item'` 必须在 `library.items`；`validateBlueprintDefinition(raw, { buildingIds, itemIds })` 对缺失引用报错，编辑器属性弹窗、顶栏/列表告警与蓝图保存落盘前共用该校验并阻断保存。新增蓝图建筑/物品或新增蓝图必须先有内容库定义，不允许裸 ref。
- **营地栅栏绕行引导（2026-12-26）**：小兵跟随/回营若与目标被栅栏环隔开且直线被启用碰撞体阻断，由 `CampFoundationFlow.resolveFenceNavigationRoute` + 纯函数 `resolveCampFenceNavigationRoute`（CampFenceRing）按开放营门给完整路点（外扩 36px 环外折线→门外站位 30px→穿门洞→门内站位；环内出营对称），`ArmyCommandSystem.setFenceNavigationProvider` + 每实体 `_fenceRoute` 路点下标消费（18px 到达推进，回同侧/直线通即清空）；全关门不引导；新增门/栅栏寻路逻辑必须同步此路线，禁止只给单个远点让贪心避障硬顶。性能红线：栅栏绕行输入（环节点/碰撞体/开放门/签名/共享路线表）必须缓存于 `CampFoundationFlow._fenceNavCache` 且仅栅栏/营门变更时失效；`resolveFenceNavigationRoute` 带 `state` 且签名未变时必须直接复用不重算；纯函数 `resolveCampFenceNavigationRoute` 必须接收 `routeCache` 与 `routeBudget`（环外→环内按「方向+最近外扩环节点」共享，同批小兵只有第一个算路线，其余直接沿用上一名小兵路径；SC1 式寻路分片：每帧最多新算 `FENCE_NAV_ROUTE_BUDGET_PER_FRAME=2` 条路线，缓存命中不扣预算，超额本帧回退局部避障下帧再算）；严禁在每帧每单位热路径重复构建碰撞数组或全量路线计算（否则 `armyCommandStances` 长帧）
- **营门右键开关菜单（2026-12-26）**：游戏中左键选中营门实体（`campGate === true`）后点右键打开 `ArmyCommandWheel` 的 `gate` 页（开门/关门两项，当前态绿框高亮；快速右键停驻待选，按住拖动松开可直选）；执行走 `CampFoundationFlow.setCampGateOpen(entity, open)`（与 E 键交互共用碰撞/贴图/持久化/检查点链路，幂等）；选中营门时右键消费点击不落移动指令。
- **栅栏必须完全阻挡（2026-12-26）**：栅栏段/营门的动态碰撞多边形（世界坐标 `segmentColliderPolygon`）必须能自动补挂：`_applyFenceCollider` 按显式地形实例（`setDynamicCollider({ terrain })`）注册，`update` 每帧 `_syncFenceColliders` 校验并在地形缺失/切块重建/失效后整环补注册；营门开关碰撞必须带完整 shape（`enabled:true` 无 shape 不会恢复碰撞）；`SceneTerrainCollision.resolveShape` 对 polygon/path 先判 `_crossedPolygon` 跨体回退再推出，禁止薄墙被单帧穿过。
- **营地营型细长轮廓与双朝向门（2026-12-25）**：直营按屏幕轮廓定义为细长六边梭形（±1.15×±0.35，两端收尖、上下平行直墙），偃月营为细长新月（双角上翘、底弧外凸、内凹弧在营心上方；14 点，圆/方等仍走轴向 raw+`projectIso45`）；两者用 `screenOutlineRaw`（`unprojectIso45` 反推 raw）突破 iso45 后轴向矩形 bbox 纵横比被 `Y_SCALE` 锁死的问题。所有营地标准营型默认 2 门（左下 135° + 右下 45° 方向最近边，`FENCE_PRESET_GATE_COUNTS` 全 2）；L1/L2/L3 营地蓝图 `fenceDefaults.gateCount=2` 且 8 个营型 `ringTemplate.gates` 全量同步双门；城池/要塞 `city_wall` 城垣保持单门，编辑器重置标准环/补齐营型按当前门数截断预设双门。改营型轮廓必须复核 540 最小档 L1/L2/L3 建筑占地净空（≥6px）。

## 模块 15 军令/政令与输入约定（2026-12-22）

- **右键长按轮盘松开必须消费**：`SceneArmyCommandInputFlow._updateWheel` 在结算前无条件 `markMouseClickHandled()`（含圆心取消）；轮盘被模态打断 `_cancel()` 无条件标记；否则 `MovementSystem.handleClickMovement` 会把长按松开当短按右键让玩家走一步。
- **军令/政令三层**：`ARMY_STRATEGIC_COMMANDS` 一级 4 项（出征含二级 move/attack/ambush/assault/siege/raid / 驻守 / 运输 / 扎营）；造车/购马/购马具/造箭塔/征兵/训练骑兵只在营地面板（CampBuildPanel 政令页，营地内可执行）。
- **军令目录单一配置**：九条军令（key / 中文名 / 开放 / requiresTarget / executor / persistent / targeting / mapRing / stance / hint）与拒绝码提示表唯一来源在 `src/systems/ArmyCommandCatalog.js`；`ArmyOrderSystem.ARMY_ORDER_TYPES` 与缺省 `armyOrders.orders`、`ArmyProject` 的 `ARMY_STRATEGIC_COMMANDS` / `ARMY_EXPEDITION_COMMANDS`、大地图指令环与多选条（`mapRing:false` 不在环上列出，如运输）、军团面板按钮、`S02ArmyRescueFlow._issueArmyCommand` 的中文名 / 目标点选判定 / 屏显提示全部从目录派生；新增或调整军令只改目录，不要在 UI 或场景硬编码军令清单、中文名、目标分支或失败文案。
- **强攻/围城/劫掠**：`assault` 抵达敌城/关后 `mode='assault'` 单回合结算（延后宽限给介入弹窗）；`siege` 保持按日围城 + `formation='encircle'` 分散阵型；`raid` 只对 `village` 节点且仅 raid 军令触发，`warState.villageRaids[nodeId].untilDay` 冷却。
- **营地营建实例 site 基础名取 `definitionId` 后缀**（`construction.camp.arrow_tower` → `site.camp.arrow_tower:n`），不能用 `buildable.key`（camelCase 与 construction.sites 白名单不符会 `invalidSite`，箭塔/训练场均踩此坑）。
- **训练骑兵**：完成时同步 实体/组件/`ArmyCommandSystem.units` 的 unitClass 与后勤名册 `{soldier, cavalry}`（骑兵 2.4 倍日耗）；仅 `resolveUnitClass==='melee'` 可训练。
- **轮盘二级页返回（2026-12-29 修订）**：`ArmyCommandWheel` 子页**按住**右键/LB/V 时指针回中心死区只取消高亮、仍留在本级；在中心**松开**触发键才经 `release` 退回上级并保持打开进入 `_wheelLatched` 停驻态；在 `_wheelLatched` 停驻态（右键已松开过一次）下鼠标/摇杆再次进入中心死区会直接经 `backToParent()` 退回上级一层（`_latchedCenterArmed` 防连跳，须先离开死区才允许再次触发；再按右键/LB/V 立即切回按住模式）。触屏由松手 `touchEnd` 中心释放退回上级。一级页中心释放为取消。
- **语义化意图与军队模式（M15-1/M15-2）**：`resolveIntentAt` 是唯一意图判定（orderIntent/executeIntentForUnits/悬停预览/军旗光标共用）；悬停预览只在 `hasSquadSelection()` 时显示（无选中右键仍是玩家点地移动）。手柄 LS 短按=军队模式、长按=指挥条（`toggle_army_command` 热键不再含 `armyCommand`，由 `SceneArmyCommandInputFlow._trackArmyButton` 区分）；军队模式经场景 `handleModalInput` 调 `handleArmyModeModalInput` 吞世界输入，右摇杆节流 140ms 在质心前方 240px 喂 `orderMove`，松手 `setStance('hold')` 停步。

## 主将大旗与军阵 HUD 约定（2026-12-24 用户裁定）

- **军阵血条队伍名**：`FormationHud` 血条前用中文队伍名（`FORMATION_TIER_LABELS`：3×3→伍、3×3+1→什、4×4/5×5→队、百人大队→队（不得再写百人队）、曲、部）；底板宽度按 `measureText(label)` 自适应（不得写死 68/88）。
- **将领/主将队伍血条（2026-12-24 裁定）**：有将领的队伍（`squad.commander` 或存活成员里有将领层 `getLegionGenerals` / isBoss / isGeneral / tags boss）队伍名前冠将领名（`张梁队 25/25`、`张角部 1000/1000`）。玩家主将（type player，不在 NPC 军阵编制）绑定 `MAIN_GENERAL_TEAM_RANGE`（600px）内最近的己方队伍（优先无将领的普通己方队伍），其队伍血条冠主将名。**自身血条门控** `FormationHud.getGeneralOverheadInfo(entity)` → EntityRenderer2D 的 `getFormationOverheadInfo`（BaseGameScenePresentation 注入）：主将/将领所在队伍有已显示队伍血条（满编高层池或存活 ≥ `FORMATION_TEAM_MIN_3X3`=9）时 `hideOwnBar=true` 隐藏自身名字+血条；队伍无法组成 3×3（<9 人，该队伍池徽章也不画）或没有绑定队伍时 `hideOwnBar=false`，自身血条显示但头顶名称只显示人名，**不拼接编制后缀**（不得出现「女骑士伍」「张角伍」这种；2026-12-26 用户裁定）。Boss 仍只走顶部 BossStatusHud，不恢复头顶血条。
- **主将大旗美术与体型**：`war.main-banner.soldier`（`assets/images/war/main-banner-soldier.png`，132×160，一名黄巾小兵双手扛旗杆、杆顶立红底金边大旗；小兵体型与普通小兵一致约 40×52）为 `MainBannerSystem` 默认图（2026-12-25 用户裁定：不要马车，改为小兵扛旗）；该实体运行时创建，不经 PlacementSpawner 预载，必须经 `_ensureBannerImageLoaded` 按 Manifest 懒加载；不要覆盖共用的 `s09.flag.warrior`。**大旗阴影只算扛旗小兵、不算旗面**（2026-12-26 用户裁定）：`ShadowRenderer` 的 `shadowProfile.bodyWidth/bodyHeight` 显式指定阴影体型（世界像素、不乘 sprite.scale；缺省回退 sprite 宽高×scale），基础贴地影与点光长影、以及 `resolveEntityShadowGround` 同源生效；`_createBanner` 给大旗设 `bodyWidth:40, bodyHeight:52`（配置 `bannerShadowBodyWidth/bannerShadowBodyHeight`），不得按 132×160 精灵尺寸算阴影。
- **主将大旗就是小兵（2026-12-26 用户裁定）**：大旗不再有单独的右键菜单/跟随-停留模式/高速转身冲刺；它与其它小兵共用 `ArmyCommandSystem` 姿态机——拥有 `movement` 组件（`bannerSpeed` 90 = 普通小兵基准，`movement.speed × 姿态倍率` 正常跑位）与 `commandState`，经 `registerMainBannerUnit` 入列（`formationIndex: 9999` 落队尾旗手位）：跟随将领 `escort` 走跟随阵位、原地防守 `hold` 守驻点、移动目标/扎营收拢/撤退/逃跑/阵型变形（`_reformFormation`）与其它小兵一致；但无 `combat` 组件，`_updateUnitStance` 对 `isMainBanner` 单位不索敌/不追击/不攻击，不参与施工（`startConstruction` 过滤）与担架搬运（`_updateRescueMission` 过滤）。**不占军队人数**：不挂 `squadMember`（不进名册/兵力池/队伍编制/战略 roster），`NpcSquadSystem.isCombatNpc` 排除 `isMainBanner`（入了 `commandState` 也不编入 NpcSquad 队伍池），`ArmyCommandSystem.getUnitCount/getAliveUnitCount` 不计大旗。新建时初始落位仍在主将背后 `clamp(spread+32, 96, 160)`（3~5 身位，朝向取移动速度方向/`sprite.direction`，取不到回退背离最近敌军）；主将阵亡倒旗时从姿态机注销并停速，主将复活重新立起时重新入列并按当前军团档位归位。大旗无右键专属流程（`SceneArmyCommandInputFlow` 右键不再探测大旗，`ArmyCommandWheel` 无 `banner` 页）；死亡必定掉落「XXX的主将大旗」。
- **主将大旗不可攻击 → 倒旗夺旗（2026-12-25 用户裁定）**：主将未阵亡/未重伤时大旗不可被攻击（`FormationTargetRules.isRearTargetLocked` 返回锁定，`CombatSystem.performAttack/applyDamage` 拦截，AI/军团索敌跳过）；主将阵亡或重伤（`isDead/isDying/isDowned`）时 `_fallBanner` 将大旗斜倒（`transform.rotation = π/2`）、解除锁定并可被攻击，同时发 `bannerCaptured`「夺旗」战报里程碑并触发 `onBannerCaptured` 回调（对方达成夺旗奖励）。已倒下的旗冻结原主将身份，切控到别人不会重新立起；同一主将复活时 `_raiseBanner` 重新立起。大旗被毁后走 `mainBannerLost` 并**必定掉落**地面物品「XXX的主将大旗」（`MainBannerSystem._dropBannerTrophy` → 物品定义 `item.main_banner_trophy` + 实例 `mutable.customName`，tags: `militaryMerit/sellable/tradeable`，可作为军功上交、商店出售或卖给他人；入包/入档保留自定义名）。
- **死亡与切控规则（2026-12-25 用户裁定）**：主角本体死亡（无论当前操控谁）立刻结束游戏 → 进入结局 `died-in-chaos`「死于乱世」（`BaseGameSceneSetup.triggerPlayerDeathEnding` → `EndingFlowCoordinator.commitEndingById`；结局页带 `prompt` 提示与 `loadLatestSave`「读取最新存档」按钮，经 `AutoSaveCore.loadLatestAutoSave` 读取最新自动/手动存档）。玩家切控其他非主角武将时，其血量归零只触发**重伤退出战斗**（`CombatSystem.onControlledGeneralDownedCallback` / `onPlayerDeathCallback` 非主角分支：`isDowned=true, battleWounded=true, isDying=true, isDead=false`，`HeroControlService` 交回主角并提示「重伤退出战斗」），不判死、不触发结束/掉落。既有复活体系（`PlayerSoulRespawn`/`PlayerDeathCountdown`/`revivePlayer`/剧情 `specialFaint`）代码保留，但主角正常死亡不再自动走灵魂复活。
- **指挥笼罩（2026-12-25 用户裁定，2026-12-26 椭圆化）**：站立大旗为圆心、**与营地半径一样大**、形状为**斜 45° 2.5D 椭圆**（非正圆）范围内的小兵才算受旗帜指挥。半径动态取营地实际半径（`MainBannerSystem._resolveCommandRadius`：`scene.campFoundation.getCampRadius()` → `campRadius`，无营地系统回退 `commandRadius`，缺省 780）；椭圆参数唯一来源 `BlueprintFenceGeometry.ISO45_CAMP_ELLIPSE`（圆营预设原始椭圆 `(1, 0.66)` 经 `projectIso45` + `ISO45_PRESET_SHRINK=0.7` 得到的归一化像椭圆 `{a≈0.738, b≈0.438, rotation, cos, sin}`，与 `buildNormalizedFencePresetVertices('circle')` 同源），`getCommandAuraForEntity/getCommandRangeInfo` 返回 `{ radius, ellipse }`，`ArmyCommandSystem.isInCommandRange` 按 `(u/(a·R))²+(v/(b·R))² ≤ 1`（u/v 为投影到椭圆长短轴的坐标；无 ellipse 的旧提供器回退正圆距离）判定，`MainBannerSystem.render` 用 `ctx.ellipse(cx, cy, a·R, b·R, rotation)` 画同一椭圆（不再用 `ctx.arc` 正圆）。`ArmyCommandSystem` 经 `setCommandBannerProvider` 读取 `MainBannerSystem.getCommandAuraForEntity`：指挥范围内才享受阵型战斗加成（范围外 `getCombatProfile().formation` 回退 `square` 1.0），`assault/advance/charge` 单位超出范围不再脱队追击而是收拢回旗下；倒旗后指挥笼罩失效。**光圈清晰度（2026-12-26 用户裁定）**：`MainBannerSystem.render` 指挥范围圈 = 连续柔光垫底 + 亮金虚线主圈（普通态 alpha 0.18/0.70、线宽 5/2，指挥态 0.30/0.95、线宽 8/3），保证在亮地面/草地上也清晰可辨；禁止用 `ctx.shadowBlur` 做发光（性能红线）。大旗已无选中态，不再绘制选中金环/模式标签。

### 选中目标浮层、血条与右键两段信息（2026-12-26 用户裁定）

- **右键点物品 = 选中物品并消费本次右键**：`SceneInputFlow` 的 `scene-entity-select`（PICKUP 通道，约束放宽为 `[LEFT, RIGHT]`）把右键事件交给 `SceneEntitySelection.handleInput`；命中物品（`pickupItems`/`equipmentItems` 成员或 `loot`/`item` 类实体，Tier 0 40px 圆）时 `_handleRightClickTarget` 返回 `true` 消费（`InputActionRouter._syncLegacyHandled` 同步 `InputManager.markMouseClickHandled` → `clicked=false`、`pressHandled=true`），从而**不会弹出军队控制轮盘**（`SceneArmyCommandInputFlow._trackPress` 读不到未消费按压，不记录长按）、不落右键移动指令、**不播右键移动圆圈动画**（`SceneFramePipeline` 门控 `!isMouseClickHandled()`）、不触发拾取。
- **已选中目标再次右键 = 消费右键并切换详细信息**：`_handleRightClickTarget` 命中 `selectedEntity === hit`（物品/NPC/小兵/Boss/栅栏等任意已选中目标；**已选中的营门 `campGate===true` 除外**，返回 `false` 保留右键开门/关门轮盘）→ 消费本次右键（取消右键移动圆圈动画与移动）、切换 `_detailVisible` 展开/收起**具体信息卡**（`EntityInspectAdapter.inspect` 的名称/类型/属性/描述，缺项不渲染；发 `entity.inspectToggle { entity, expanded }`）。右键未选中的非物品返回 `false` 不消费（照常移动/指挥）。
- **首次选中（任意目标统一两段式，不立刻弹属性面板）**：`select()` 对物品/NPC/小兵/Boss/建筑等一律**不调用 `onSelect`**（不弹 EntityInspectPanel），只在目标上方显示紧凑浮层：普通目标=名称条；**战斗单位**（带 `stats` 且 `maxHp>0`、`hp` 有效：小兵/敌人/Boss/可攻击建筑如栅栏营门）=**名称 + 血条**（`_renderNameHealthChip`，按 `stats.hp/maxHp` 实时绘制；敌对用 `FactionRules.isHostileFaction` 判红 `#e05252`，友方/己方绿 `#4cc76b`）；`entity.selected` 事件带 `combatUnit: true` / `item: true`。`EntityInspectAdapter` 对 NPC/敌对NPC 也合并 `statsAttrs`（等级/生命/攻击/防御）。
- **战斗状态下不能选中物品**：`scene.combatSystem.isInCombat() === true` 时右键点物品返回 `false` 不消费不选中；`select()` 对物品也拦截；已选中物品进入战斗 `update()` 自动取消；手柄悬停预选不落物品。战斗中非物品仍可选中并显示血条/详情。
- **选中目标存活判定**：物品不进 `entityStore._byId`，`_isEntityPresent` 按 `pickupItems`/`equipmentItems`/`entityStore.all` 列表成员资格 + `picked` 标记判定；其余实体查 `entityStore.getById(id)===entity`；被拾取/移出/死亡即取消选中；`SceneWorldPresentation._renderPickupList` 对已选中物品跳过原先的常驻白字名称避免双层重名。
- **左键观察者**：仍返回 `false` 不消费（拾取/对话/攻击照常），选中同样走紧凑浮层分支；空地点左键取消选中。
- **边界**：`armyCommandInput.active`（轮盘/选点）或 `armyMode`、攻击瞄准（`_aimController.isAiming`/`gamepadCombat.isAiming`）、对话/世界输入被模态阻断时不抢右键（返回 `false` 交回既有流程，右键可取消选点/瞄准）。

## 版权信息

所有新增或修改的源文件、框架文件、主要入口文件和 Demo 业务文件必须包含以下版权头；已有完整版权头不得重复添加，已有简化版权头应在该文件被修改时统一为完整模板：

```text
/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/
```

适用约定：

- JavaScript/TypeScript 等支持块注释的源文件直接使用上述块注释；HTML 使用等价的 `<!-- ... -->` 注释包裹；CSS 使用块注释；Markdown 使用 HTML 注释，不能破坏 YAML front matter。
- JSON、纯数据配置和其他不允许注释的格式不得插入非法注释；保持其合法语法，并由文件所属模块或相邻可注释入口承载版权信息，不得为版权头破坏配置解析。
- 版权头必须位于源文件最前方（带 BOM 的文件保留 BOM 后紧接版权头）；不得删除、缩写或改写版权归属、作者、邮箱、日期、博客和仓库地址。
- 新建文件和每次修改文件时都要检查版权头；本规则适用于引擎 `src/`、编辑器、Demo 入口/场景/系统以及其他项目源代码，`desktop/` 打包产物不参与功能修改，但新增或修改时仍不得产生无版权头源文件。

## 大地图编辑器与「据点与路径」编辑器分工（2026-12-22 定稿）

- **`world-map-editor.html`（WorldMapEditor）只负责 worldMap**：Region 网格/地形/场景 anchor/底图/结构编辑与保存对账；逻辑路径（WorldLogicEditor `readOnly:true`）与路网（WorldMapRoadLayer `readOnly:true`）在本页只读叠加，只保留三视图、行军方、通行状态着色与路线预览；不再提供节点拖拽/连线/删除、差异采纳、路网连线/删除/补全邻接，也不再提供 `cell.road` / `cell.poi` 编辑控件（浮层只读展示并提示去新编辑器修改）。保存仍同批提交 worldMap + worldLogic，并复用 `prepareWorldLogicSave`。
- **`world-logic-editor.html`（WorldLogicGraphEditor）是 worldLogic 与路网的唯一写入口**：节点/边/全局路（`worldLogic.roads[]`）CRUD、分区字段（`combat/tariff/trace/siege/raid` JSON）、`worldMap.regions[].roadEdges` / `cell.road` / `cell.poi` 路网工具、校验/路线/自动层差异抽屉、撤销重做与快捷键。
- **无 DOM 核心分工**：`WorldLogicDocument`（节点/边/全局路/分区/求路/差异/校验）、`WorldMapRoadNetwork`（路网 CRUD）、`WorldLogicSaveService`（场景锚点对账/校验/提交，`worldMap` 可选同批）、`WorldLogicViewTransform`（网格态/平面态坐标变换）。编辑器不得另写通行判定/快照，也不得从旧页绕过这些模块写数据。
- 路网工具语义沿用旧约定：开启道路格自动补相邻道路边、关闭不自动删边；「补全邻接」只补缺不覆盖；`cell.poi` 仅 pass/ferry；sceneGrid 区域不可编辑路网/落点。
- 交互约定：Ctrl/⌘ + 点击列表或画布据点进入多选，右侧出现批量改类别/阵营与批量删除（`WorldLogicDocument.updateNodes/removeNodes` 单次 `_touch` 一条历史）；拖拽/放置按住 Shift 吸附 1/8 块网格；画布标签按屏幕矩形做避让（选中优先，随缩放放大自然展开）。

### 地点统一模型（B 方案，2026-12-22 用户裁定）

- **静态/运行时两层**：`game.project.json.worldLocations` 统一配置城池（kind=city，nodeId 如 `city.s09`、id 保留 `city.s09_guangzong_camp`）与据点（粮仓/屯田/贼寨/村落/关隘/渡口/桥/岔路/营寨），字段含 sceneId 或 regionId+cell、anchor、factionId、config（业务参数如 banditLair/loot/tollRate）；运行时状态统一进 blackboard `locationStates` 数组（按 location.id 对应，经 `mergeLocationStates` 合并静态字段，进存档）。**每条 `locationStates` 必须带 `schemaVersion`（`LOCATION_STATE_SCHEMA` 必填，新据点默认 1、旧城池保留 1/2）**；`defaultLocationState` 与迁移统一补 1，漏写会让 `game.project.json` 校验失败。旧 `variables.cityStates` 已移除；旧存档由 `migrateLegacyBlackboardLocations` 迁移。
- **拓扑生成**：`buildWorldLogicFromLocations`（`src/core/world/WorldLocations.js`）按「城池 + 据点清单 + 任务 mapTargets/scenes + region.roadEdges」重建 `worldLogic.nodes/edges`；路网端点缺节点自动推导岔路，孤立地点/孤立连通块按最近距离自动补边保证自动寻路可达；节点不存运行时状态。离线重建用 `node scripts/migrate-world-locations.mjs`。
- **动态据点状态**：`locationStates` 字段如桥 `destroyed/broken`、渡口 `boats`（0/available:false/noBoat 即无船）、关隘 `breached` + `breachedByFaction`、贼寨 `active`、村落 `lootedUntilDay`；`WorldRouteLayer.evaluateEdgePassability` 经 `getLocationState` 读取，阻断记 `siteBlocked:<nodeId>:<reason>`，关隘破洞对可行方免控制方限制。运行时写入状态后需 `worldRouteLayer.invalidate()` 刷新快照。
- **临时扎营**：`SceneArmyOrderFlow._syncCampVirtualNode` 用 `WorldRouteLayer.upsertVirtualNode` 挂 `camp.<armyId>` 虚拟节点并自动连最近静态逻辑节点，改其他军令或军团消失后移除；不写回工程数据。**虚拟节点必须在 `_executeCamp` 成功时创建并记录**（`_campVirtualNodes`）：camp 军令在 `_executeCamp` 本刻即 completed、`state.order` 被清空（`tick` 早于 `_applyOrderStances`），若只在 `state.order.type==='camp'` 时创建会被立即移除。
- **寻路语义（有路优先、无路直达）**：`_planWorldRoute` 优先走 `WorldRouteLayer.shortestPath`；起点/终点不在路网或路径不可达时返回 `direct:true` 的直线兜底路线（`WorldMarchExecutor._executeDirect` 推进），不再拒绝军令；路网只作自动寻路引导，不是唯一通行限制。
- **新编辑器体验**：画布支持 Region `backgroundImage`（整图/切图目录，与游戏内大地图同源）底图开关；左侧「城池 / 据点」页签管理 worldLocations 静态列表与 locationStates 初始状态，支持按城池+据点+任务场景重新生成路径；勾选「路网」默认切到「道路格」工具（可切换连线/删边/关隘/渡口/清落点/补全邻接）并显示编辑提示。

## 世界流式场景归属与战斗/军阵分池约定（2026-12-24 实锤）

- **放置实体必须带归属场景 `entity.sceneId`**：`PlacementSpawner` 生成实体时写入 `instance.sceneId`。世界九宫格流式会同时保留相邻 chunk 的实体（例如 S11 场景内可同时存在 S11 与 S12 实体），任何「只应消费当前场景」的系统不得直接使用 `entityStore.all`，必须按 `!entity.sceneId || entity.sceneId === currentSceneId` 过滤（`S03S14BattleCoordinator.getEntities` 已按此过滤）。
- **会战参战实体按当前场景收口**：`BattlefieldRuntimeSystem.start` 的 `battleParticipant` 候选必须来自当前场景；否则相邻场景同阵营参战单位会被激活 `battleFormation` AI 并攻击当前场景单位（曾表现为 S12 汉军击杀 S11 张梁救援卫兵）。
- **军阵编制池按场景隔离**：`NpcSquadSystem._groupKey` 为 `faction|scene|template`（`split('|')[0]` 仍是纯阵营 sideKey，后排锁定/阵破判定口径不变）；`_findOpenCommanderSquad` 同时要求同场景，避免跨场景同模板敌人共用共享 HP 池而在击杀时互相波及（S11 刺客 vs S12 汉军）。
- **奖励类事务 `allowPartial`**：`state.transaction.inventory.allowPartial: true` 表示奖励入包「尽力放入、放不下的丢弃」，容量不足（含满到 0 件）不判事务失败；奖励事务统一显式写该字段，避免奖励容量满反过来阻断主线剧情/离场触发器。
