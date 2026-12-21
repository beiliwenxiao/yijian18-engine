# 动画与骨骼（animation）

> 层：引擎平台层｜把「实体状态加朝向」解析为骨骼剪辑或整帧帧表并采样绘制；动作是主键、方向是次键

## 1. 领域定义

游戏系统只需要表达「播放 attack」「这个实体在行走、朝左」，不需要知道角色是用骨骼剪辑、整帧帧表还是序列帧实现的，也不需要知道某个动作在某个朝向下有没有专属美术。本上下文负责这条链路上的资产解析、动作与方向的解析、状态到动作的映射、姿态采样与骨骼绘制。

**负责**

- 骨骼资产 JSON 的解析与校验：[parseSkeletonAsset](file:///d:/yijian18-engine/src/animation/SkeletonAsset.js#L178-L320) 只做宽松归一化，[validateSkeletonAsset](file:///d:/yijian18-engine/src/core/validation/SkeletonAssetValidator.js#L42-L286) 做严格校验。
- 动作与朝向到剪辑的解析和回退链：[AnimationActionResolver.js](file:///d:/yijian18-engine/src/animation/AnimationActionResolver.js)、[SkeletonDirection.js](file:///d:/yijian18-engine/src/animation/SkeletonDirection.js)、[SkeletonJumpClip.js](file:///d:/yijian18-engine/src/animation/SkeletonJumpClip.js)。
- 实体状态到动作的映射：部件骨骼用 [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L271-L529)，整帧帧表用 [PlayerLpcFrameMapper.js](file:///d:/yijian18-engine/src/animation/PlayerLpcFrameMapper.js#L72-L186)。
- 姿态采样、曲线插值、预烘焙、挂件跟随约束、IK 求解：SkeletonPose、SkeletonCurve、SkeletonBake、SkeletonConstraint、SkeletonIk。
- 骨骼组件与绘制：[SkeletonComponent.js](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js) 与 [SkeletonRenderer.js](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js)。
- 装备上身的槽位联动：武器手持或收纳、防具换图，都写在部件骨骼的状态映射器里，按槽位 ID 的命名约定识别。

**不负责**

- 骨骼 JSON 的加载、缓存和清单登记，归「资源与清单」：AssetManager 发现清单条目的 `runtime2D.mode` 为 `skeleton` 就拉取 JSON，再交给本上下文解析。
- 把骨骼组件挂到实体上，以及运行时在骨骼与序列帧之间切换，归「ECS 内核」的 EntityFactory。
- 序列帧的逐帧播放和图集行列取帧，归「渲染」的 SpriteComponent。本上下文不处理序列帧播放。
- 骨骼资产的编辑、保存和 Spine 导出，归「骨骼编辑器」与「编辑器基础设施」。
- 实体状态本身的含义（何时受击、何时在跳跃），归各玩法上下文。本上下文只读取这些状态。

**上游与下游**

- 上游：本上下文只 import 三个外部模块，分别是 ECS 内核的组件基类 Component、装备与强化的 EquipmentComponent（只取生活技能槽常量）、编辑器基础设施的 ValidationError（校验错误码）。
- 下游：渲染、ECS 内核、资源与清单、世界地形与移动、采集与生产锻造、骨骼编辑器、编辑器基础设施、研发脚本，以及示例游戏的剧情流程。

**一帧内的流程**

1. 实体更新时，[SkeletonComponent.update](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L134-L184) 先推进组件时钟，再调用状态映射器决定当前剪辑，然后推进剪辑时间和槽位序列帧的帧游标。
2. 绘制时渲染器调用 [getWorldPose](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L193-L209)：组件采样局部姿态，组合成世界变换，有 IK 约束时再求解一次，结果缓存到下次姿态变脏为止。
3. [SkeletonRenderer.render](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js#L67-L204) 用世界姿态算出每个槽位的挂点，应用挂件跟随约束，然后按绘制顺序把附件画出来。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 动作（action） | 系统侧请求播放的名字，是动作与方向这组键的主键，例如 walk、attack、hurt。动作本身不绑定任何实现 | 各系统调用 `sprite.playAnimation(动作)` | 没有独立数据，体现在剪辑名或帧表名上 |
| 剪辑（clip） | 一个动作在某种实现下的具体数据。骨骼资产里是若干骨骼轨道加关键帧，以及时长和循环标志；整帧资产里是按方向组织的帧矩形列表加帧率 | parseSkeletonAsset 产出的 `clips` | 骨骼资产 JSON 的 `clips` 数组与 `meta.clipFrames` |
| 朝向（direction） | 实体的 8 个朝向字符串：up、down、left、right 与 down-left、down-right、up-left、up-right。保存在 `sprite.direction` | [resolveDirectionKey](file:///d:/yijian18-engine/src/animation/SkeletonDirection.js#L97-L106) | 运行时状态，归渲染上下文 |
| 形态键（form key） | 朝向归并后的外观形态，共 7 个：down、side、up、SE、SW、NE、NW。left 与 right 都归为 side。多方向剪辑命名为「动作_形态键」 | [SKELETON_DIRECTION_KEYS](file:///d:/yijian18-engine/src/animation/SkeletonDirection.js#L29) | 剪辑名后缀、`directionOffsets` 的键 |
| sideL | 第 8 个形态键，只用于附件形态：left 朝向可以配左侧专属图，从而不需要镜像 | [resolveAttachmentFormKey](file:///d:/yijian18-engine/src/animation/SkeletonDirection.js#L124-L127) | `directionOffsets.sideL` |
| 回退链 | 动作在给定形态下找剪辑的固定顺序：先找精确形态，斜向找不到时回退到正面或背面，再找不带方向的裸动作名，都没有则返回 null | [resolveActionClip](file:///d:/yijian18-engine/src/animation/AnimationActionResolver.js#L80-L95) | 由资产实际提供了哪些剪辑决定 |
| 部件骨骼实现 | 角色由多块部件图挂在骨骼上组成，按状态切换骨骼剪辑。资产没有 `meta.frameMode` 时使用 | PlayerSkeletonStateMapper | 骨骼资产的 `bones`、`slots`、`clips` |
| 整帧帧表实现 | 角色是一张整图的一帧，按状态切换帧矩形列表。资产 `meta.frameMode` 为 true 时使用，由状态映射器自动分流 | PlayerLpcFrameMapper | 骨骼资产的 `meta.clipFrames` 与一个 sequence 类型的槽位 |
| 序列帧实现 | 不挂骨骼组件时的实现：精灵的动画表加图集行列。本上下文不参与 | SpriteComponent 的 `animations` 与 `directionRowMap` | 运行时状态，归渲染上下文 |
| 骨骼（bone） | 一根骨骼的静止姿态：父骨骼、局部位置、旋转、缩放、继承模式。`length` 只决定编辑器里骨条画多长 | parseSkeletonAsset 的 `bones` | `bones` 数组 |
| 槽位（slot）与附件（attachment） | 槽位把一张图挂到某根骨骼上并给出绘制顺序 z；附件说明画什么（empty、image、slice、sequence），以及相对骨骼的偏移和绘制尺寸 | parseSkeletonAsset 的 `slots` | `slots` 数组 |
| 方向形态覆盖（directionOffsets） | 附件按形态键给出的覆盖：偏移、旋转、翻转，以及该形态专用的图片和绘制尺寸。没有配置的字段回退到附件顶层值 | [resolveAttachmentOffset](file:///d:/yijian18-engine/src/animation/SkeletonAsset.js#L129-L133) | `attachment.directionOffsets` |
| 挂点 | 附件的绘制位置：骨骼的世界位置加附件偏移。图片以这个点为中心绘制，因此约定图片中心就是挂点 | [_attachmentAnchor](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js#L217-L228) | 附件的 `x`、`y`、`rot` |
| 轨道（track）与关键帧（key） | 轨道是剪辑里属于一根骨骼的一条时间曲线。每个键带时间，以及 x、y、rot、scaleX、scaleY 中被打了帧的字段，可以附带缓动、贝塞尔手柄或保持标志 | [sampleClip](file:///d:/yijian18-engine/src/animation/SkeletonPose.js#L103-L131) | `clips[].tracks[].keys` |
| 状态映射器（state mapper） | 每帧把实体状态和朝向映射为动作并选出剪辑的函数，作为骨骼组件的 stateHook 运行 | createPlayerSkeletonStateMapper、createPlayerLpcFrameMapper | 运行时对象 |
| 离散动作保持（mapperHold） | 外部系统播放了非连续剪辑后，映射器暂停接管：循环剪辑保持到下一次外部切换，非循环剪辑播完后回到连续状态 | [保持逻辑](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L404-L436) | 运行时状态 |
| 槽位覆盖层（slotOverrides） | 每个实体私有的槽位状态，例如头部三态的可见性、武器是否手持、当前帧表。共享资产只读，运行时状态只写在这里 | [setSlotOverride](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L334-L363) | 运行时状态 |
| 转身过渡 | 朝向变化时，各槽位按自己的延迟和淡化时间从旧形态交叉过渡到新形态。没有配置时瞬间切换 | [syncDirectionTransition](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L288-L309) | `slots[].turnDelayMs`、`turnFadeMs` |
| 烘焙表（baked clip） | 剪辑按固定步长预先采样成的浮点数组表。运行时只做一次查表加线性插值，不再逐帧扫描关键帧和求解贝塞尔 | [bakeClip](file:///d:/yijian18-engine/src/animation/SkeletonBake.js#L43-L82) | 运行时状态，按剪辑缓存在组件内 |
| 动画管理器（AnimationManager） | 面向序列帧的动画模板与状态机工具类，与骨骼链路无关。仓库里只有模块导出和一个测试页引用，没有接入运行时 | [AnimationManager.js](file:///d:/yijian18-engine/src/rendering/AnimationManager.js#L53-L189) | 无 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 骨骼资产 | parseSkeletonAsset 的返回对象，含 `bones`、`boneOrder`、`slots`、`clips`、`constraints`、`meta`、`defaultClip` | 解析不修改入参，产物全部是新对象；`bones` 为空时返回 null；槽位按 z 升序排列；`meta` 的自定义字段原样保留；同一稳定 ID 的产物全局只有一份，所有实体共享且只读 | [parseSkeletonAsset](file:///d:/yijian18-engine/src/animation/SkeletonAsset.js#L178-L320) |
| 动作与方向的解析 | AnimationActionResolver，纯函数 | 同一动作加同一朝向，在骨骼剪辑和整帧帧表两种实现下走同一条回退链；返回的 `dirKey` 始终是朝向对应的形态键，即使命中的是回退剪辑 | [AnimationActionResolver.js](file:///d:/yijian18-engine/src/animation/AnimationActionResolver.js#L52-L120) |
| 骨骼组件 | SkeletonComponent，组件类型 `skeleton` | 运行时状态只写入槽位覆盖层；合并附件按覆盖层对象缓存，覆盖层变化即失效；世界姿态只在变脏时重算；更换资产时清空覆盖层、烘焙表和转身过渡 | [SkeletonComponent.js](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L33-L99)、[resolveSlotAttachment](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L400-L410) |
| 状态映射器 | createPlayerSkeletonStateMapper 返回的 stateHook 闭包 | 连续状态按固定优先级选出唯一的目标剪辑，解析不到时回退 `defaultClip`；只有外部触发的剪辑才进入离散动作保持；武器和防具的覆盖只在装备签名变化时写入 | [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L271-L529) |
| 姿态求值 | SkeletonPose 与 SkeletonCurve | 段内插值只有一个来源 `segmentProgress`；rot 永远按最短路径插值；没有轨道或两端都缺省的字段回退静止姿态；世界变换按父骨骼先于子骨骼的顺序组合 | [segmentProgress](file:///d:/yijian18-engine/src/animation/SkeletonCurve.js#L118-L131)、[composeWorldTransforms](file:///d:/yijian18-engine/src/animation/SkeletonPose.js#L221-L230) |
| 骨骼绘制 | SkeletonRenderer | 先算出全部槽位的挂点并应用挂件跟随约束，再按顺序绘制；图片未就绪的槽位本帧跳过，且不写入缓存 | [render](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js#L67-L204) |
| 资产校验 | validateSkeletonAsset | `errors` 非空时 `ok` 为 false 且 `value` 为 null；`warnings` 不影响 `ok` | [SkeletonAssetValidator.js](file:///d:/yijian18-engine/src/core/validation/SkeletonAssetValidator.js#L42-L286) |

## 4. 领域事件与命令

- 发布的领域事件：无。本上下文的模块没有事件发送代码，动作切换和剪辑播完都不发事件。
- 消费的领域事件：无。玩法系统通过写实体字段把状态通知给本上下文，不走事件。

状态映射器读取的实体字段都是松散字段，由其他上下文写入：

| 字段 | 写入方 | 映射器用它决定什么 |
|---|---|---|
| `sprite.direction`、`isWalking`、`isStopping` | 移动相关系统 | 待机或行走，以及选择哪个形态的剪辑 |
| `_jumping` | JumpSystem | 播放跳跃剪辑，播完后停在末帧直到落地 |
| `_climbing` | ClimbSystem | 播放攀爬剪辑 climb_back |
| `_hurtAt` | CombatSystem | 受击时间戳，在 hurt 剪辑时长内保持受击动作 |
| `_blocking` | CombatSystem | 播放格挡剪辑 |
| `_weaponDrawn` | CombatSystem | 是否处于战斗态，决定武器是手持还是收纳 |
| `_handToolOverride` | GatheringSystem | 强制手持的生活工具 |
| `_posture`、`_postureStandFrom`、`_postureWakeOnMove` | 剧情流程 | 坐、躺、起身过渡，以及行走时自动起身 |
| `isDead`、`isDying`、`isSoulState` | 战斗与剧情流程 | 死亡剪辑和灵魂剪辑 |

对外命令与入口方法：

| 入口 | 方法 | 说明 |
|---|---|---|
| 触发动作 | `SpriteComponent.playAnimation(动作, force)` | 骨骼实体会转发为 [playClip](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L107-L128)；资产里没有该剪辑时回退默认剪辑，`force` 为 true 时从头重播 |
| 动作与方向解析 | `resolveActionClip`、`resolveDiscreteClip`、`hasClip`、`stripFormSuffix` | 依次用于连续状态选片、离散动作选片、探测剪辑是否存在、从剪辑名还原动作主键 |
| 跳跃剪辑解析 | `resolveJumpClipName`、`resolveEntityJumpClipName`、`isJumpClipName` | 资产有分形态的跳跃剪辑时由映射器按朝向选择，否则由 JumpSystem 在起跳时外部播放通用的 jump |
| 骨骼组件 | `playClip`、`pause`、`resume`、`setSlotOverride`、`setSlotFrames`、`getWorldPose`、`setIkConstraints`、`setIkTarget` | 播放控制、写入槽位覆盖、切换序列帧表、取世界姿态、运行时 IK |
| 状态映射 | `createPlayerSkeletonStateMapper`、`createPlayerLpcFrameMapper` | 返回每帧调用的 stateHook，由 EntityFactory 挂到骨骼组件上；整帧资产由前者内部分流到后者 |
| 资产 | `parseSkeletonAsset`、`validateSkeletonAsset` | 宽松归一化与严格校验；校验返回 `ok`、`errors`、`warnings`、`value` |
| 姿态工具 | `evaluateSkeletonPose`、`bakeClip`、`sampleBakedClip`、`applyTransformConstraints`、`applyIkConstraints`、`evaluatePoseWithIk` | 供组件、渲染器和编辑器预览使用 |
| 绘制 | `SkeletonRenderer.render`、`clearCaches` | 由 EntityRenderer2D 调用；资源热重载后清空缓存 |
| 装备视觉 | `weaponKeyOf`、`resolveItemVisual` | 读取物品的 `skeletonPart` 绑定；GatheringSystem 也使用 `weaponKeyOf` |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| ECS 内核 | 上游 / 下游 | 骨骼组件继承 ECS 内核的 Component 基类；反过来 EntityFactory 创建骨骼组件、挂状态映射器，并提供动画实现的切换入口 `setAnimationModeForEntity` |
| 资源与清单 | 上游 / 下游 | AssetManager 按清单条目拉取骨骼 JSON，调用本上下文的 parseSkeletonAsset，并按稳定 ID 缓存；加载失败的条目不会重复请求 |
| 渲染 | 上游 / 下游 | SpriteComponent 把 playAnimation 转发给骨骼组件，并提供朝向、行走、停止、翻转等状态供映射器读取；EntityRenderer2D 持有 SkeletonRenderer，并在立绘中用一个代理实体再运行一份状态映射器 |
| 装备与强化 | 上游 / 下游 | 状态映射器读取装备组件和背包组件，按物品的 `skeletonPart` 绑定驱动武器和防具槽位；它还引用了装备组件的生活技能槽常量，因此本上下文在代码上依赖装备与强化 |
| 世界、地形与移动 | 上游 / 下游 | JumpSystem 用 resolveEntityJumpClipName 决定是否外部播放跳跃剪辑；JumpSystem 与 ClimbSystem 写入 `_jumping` 和 `_climbing` |
| 战斗与技能 | 上游 / 下游 | CombatSystem 写入 `_hurtAt`、`_blocking`、`_weaponDrawn`、`isDying`，并用 playAnimation 触发攻击和死亡动作。双方没有 import 依赖，只通过实体字段关联 |
| 采集与生产锻造 | 上游 / 下游 | GatheringSystem 用 weaponKeyOf 取得工具标识，并写入 `_handToolOverride` |
| 三国张角剧情场景流程 | 上游 / 下游 | 剧情流程用 resolveActionClip 和 hasClip 判断资产是否提供某个动作，再调用 playAnimation |
| 骨骼编辑器 | 创作 | 编辑骨骼、槽位、关键帧、曲线和约束，保存前调用 validateSkeletonAsset；编辑器预览与运行时共用解析、姿态、约束、IK 和方向形态的定义 |
| 编辑器基础设施 | 上游 / 下游 | 校验器使用编辑器基础设施的错误码工具；SkeletonAssetTransaction 调用 validateSkeletonAsset 后写入 JSON 并同步清单；Spine 导出器使用 parseSkeletonAsset 和形态键定义 |
| 研发工具 | 上游 / 下游 | `scripts` 下的生成、审计和对位脚本使用本上下文的解析与采样函数来生成和检查骨骼 JSON |

## 6. 数据契约

**定义**

本上下文没有规范模型，也没有在 `src/data/schema` 登记骨骼资产的 schema。骨骼资产是独立的 JSON 文件，示例游戏放在 `example/sanguo_zhangjiao/assets/skeletons/`，由资源清单条目的 `runtime2D.mode` 为 `skeleton` 和 `runtime2D.path` 指向。文件顶层结构如下，取值来自 [skirt-girl.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/skeletons/skirt-girl.json)，该文件有 9 根骨骼、8 个槽位和 30 个剪辑：

```
{
  "schemaVersion": 1,
  "skeletonId": "skeleton.skirt-girl",
  "meta": { "width": 64, "height": 76 },
  "defaultClip": "idle_down",
  "bones": [{ "id": "hips", "parent": "root", "x": 0, "y": -30, "rot": 0, "scaleX": 1, "scaleY": 1, "length": 12 }],
  "slots": [{ "id": "torsoSlot", "bone": "torso", "z": 4, "turnDelayMs": 40, "turnFadeMs": 90,
    "attachment": { "type": "image", "assetId": "skirt-girl.parts.torso-front", "x": 0, "y": 0, "rot": 0, "width": 64, "height": 80,
      "directionOffsets": { "side": { "assetId": "skirt-girl.parts.torso-side", "x": 0, "y": 0, "rot": 0, "width": 64, "height": 80 } } } }],
  "constraints": [],
  "clips": [{ "name": "idle_down", "durationMs": 1400, "loop": true,
    "tracks": [{ "bone": "torso", "keys": [{ "t": 0, "rot": -1, "ease": "linear" }, { "t": 467, "rot": 1, "ease": "easeInOut" }] }] }]
}
```

| 字段 | 取值 | 说明 |
|---|---|---|
| `meta` | `width`、`height`，可以带自定义扩展字段 | 设计尺寸。根骨骼原点在脚底中心，y 轴向下；渲染时按高度等比缩放到实体尺寸 |
| `defaultClip` | 剪辑名 | 解析不到剪辑时的回退；缺省取第一个剪辑 |
| `bones[].inherit` | normal、noScale、noRotation、translationOnly | 本骨骼如何继承父骨骼的位移、旋转和缩放，缺省 normal |
| `slots[].follow`、`followMix` | noScale 或 bone；0 到 1 | 挂图是否跟随骨骼缩放，以及跟随的比例，缺省不跟随 |
| `attachment.type` | empty、image、slice、sequence | empty 以外必须提供 `assetId`；slice 必须提供 `sw`、`sh`；sequence 必须提供非空的 `frames` 和正数 `fps` |
| `attachment.directionOffsets` | 形态键到覆盖项 | 键必须是 8 个形态键之一，未知形态键只产生警告；数值字段给了就必须是数字 |
| `slots[].turnDelayMs`、`turnFadeMs` | 非负数 | 转身过渡的延迟和淡化时长 |
| `clips[]` | `name`、`durationMs`、`loop`、`tracks` | 剪辑名必须唯一；`durationMs` 必须为正数，整帧资产的剪辑可以为空 |
| 关键帧键 | `t` 必填 | `t` 单调不减且不超过剪辑时长；`ease` 取 linear 或 easeInOut；`in`、`out` 是贝塞尔手柄，x 在 0 到 1 之间；`hold` 为 true 表示保持本键的值到下一键 |
| `constraints[]` | `type` 为 transform | 跟随槽位 `slot` 和目标槽位 `target` 必须存在；`mix` 控制跟随比例 |

整帧资产在 `meta` 中扩展，以 [player-lpc.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/assets/skeletons/player-lpc.json#L4-L11) 为例：`frameMode` 为 true，`frameAssetId` 指向帧图，`clipFrames` 的键是剪辑名，每项包含 `fps`、`action` 和 `dirs`，`dirs` 按 up、left、down、right 四个方向给出帧矩形数组。这类资产的骨架只有一根 root 骨骼和一个名为 frame 的 sequence 类型槽位，`clips` 里的剪辑没有轨道。

**运行时状态**

- 骨骼组件上的 `currentClip`、`clipTime`、`playing`、`speed`、`slotFrameState`、`slotOverrides`、`ikConstraints`、转身过渡状态和烘焙表缓存。
- 状态映射器闭包内的守卫：上一帧的剪辑名、离散动作保持标记、上一帧的形态键、武器和防具的装备签名。
- 这些状态都不写入存档。骨骼组件和状态映射器没有序列化方法，读档后由状态映射器按实体状态重新推导。

**创作文档**

- 骨骼编辑器直接编辑骨骼 JSON 文档。保存时由 [prepareSkeletonAssetTransaction](file:///d:/yijian18-engine/src/dev/SkeletonAssetTransaction.js#L61-L188) 处理：先调用 validateSkeletonAsset，再检查附件图片已在资源清单登记为 image 模式，然后把文档写入 `assets/skeletons/` 并同步清单条目。
- 骨架模板以 `tpl.` 开头，写入 `assets/skeletons/templates/`，不登记清单，也不检查附件引用。
- 动作预设写入 `assets/skeletons/anim-presets/`，只做轻量校验：预设 ID 是稳定标识符，剪辑名非空，时长为正数，关键帧时间单调且不越界。

## 7. 扩展点

**为一个动作新增方向变体**

1. 在骨骼编辑器里新增剪辑并命名为「动作_形态键」，例如 attack_side。单方向动作直接使用动作名。命名就是运行时的解析约定，不需要修改代码。
2. 整帧资产则在 `meta.clipFrames` 中增加同名条目，并在 `dirs` 下给出各方向的帧矩形。
3. 保存时的校验在 validateSkeletonAsset 中：检查剪辑名唯一、轨道引用的骨骼存在、关键帧时间单调且不越界。附件用到新图片时，要先在资源清单登记为 image 模式。
4. 连续状态的动作名由状态映射器写死，包括 idle、walk、death、soul、climb_back、hurt、block、sit、lie、stand_from_sit、stand_from_lie 和 jump。离散动作由各系统用 playAnimation 触发，进入保持时按当时的朝向自动选用方向变体。

**新增一种「实体状态到动作」的映射**

以部件骨骼为例，整帧资产需要时在 PlayerLpcFrameMapper 中做同样的修改：

1. 确认表达这个状态的实体字段由哪个系统写入。
2. 在 [连续状态分支](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L443-L491) 中按优先级插入判断，用 resolveActionClip 解析剪辑。剪辑缺失时解析结果为空，自动落到后面的状态。
3. 如果这个剪辑也可能被外部系统直接播放，把剪辑名加入 [MAPPER_CLIPS](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L39-L45)，否则外部播放时它会被当作离散动作而进入保持。
4. 整帧映射器中把新剪辑名加入可接管的范围，即 CONTINUOUS_CLIPS 或 managed 的判断，否则映射器不会切换到它。
5. 需要按时长保持的行为，例如受击和起身过渡，参考现有 hurtActive 与 standClip 的写法。

**为一个形态配置专属图**

在附件的 `directionOffsets` 下按形态键添加 `assetId`、`width`、`height`。希望左侧朝向不镜像时有两种做法：配置 sideL，或者给 SW、NW 配置与 SE、NE 不同的图。

**新增一个骨骼资产**

1. 准备 JSON 文件，可以复制 `assets/skeletons/templates/` 下的骨架模板作为起点。`skeletonId` 就是稳定 ID，只能包含字母、数字、点、下划线和短横线，并以字母开头。
2. 在资源清单登记条目：`runtime2D.mode` 为 skeleton，`runtime2D.path` 指向 JSON。通过骨骼编辑器保存时，清单条目由保存事务自动同步。
3. 在内容库把角色的 `skeletonId` 或 `imageId` 指向这个稳定 ID，EntityFactory 据此给实体挂骨骼组件。运行时更换模型调用 `setSkeletonForEntity`。

**运行时 IK**

通过 `setIkConstraints` 写入实体本地的约束：类型为 aim 或 twoBone，骨骼列表必须是从根到末端的连续父子链，目标点使用骨骼资产的坐标系。目标点每帧变化时调用 `setIkTarget`。IK 数据不写入资产 JSON。仓库内除测试外目前没有调用这两个方法的代码。

## 8. 不变式与红线

- 共享资产只读：parseSkeletonAsset 的产物被同一骨架的所有实体共用，运行时状态只能写入槽位覆盖层。直接改写附件会让多个实体互相覆盖，[SkeletonComponent.js](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js#L45-L50)。
- 更换骨骼资产时必须同时重建状态映射器，否则新资产的帧表不生效，[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L119-L125)。
- 对处于循环保持中的实体发送同名播放请求时必须带 force。playAnimation 有同名去重的判断，不带 force 的请求会被忽略，[SpriteComponent.js](file:///d:/yijian18-engine/src/ecs/components/SpriteComponent.js#L148-L157)。
- 离散动作保持期间不跟随转向：进入保持时按当时的朝向解析一次方向变体，连续状态则每帧跟随朝向。
- 镜像规则：left、down-left、up-left 这三个朝向默认整体水平镜像。资产声明 `meta.noMirrorFacing` 为 true 时不镜像。槽位配置了 sideL 专属图，或者 SW、NW 的图与 SE、NE 不同时，该槽位在整体镜像之上再反向翻转一次。只配置偏移而不换图的形态不享受这个处理，[形态合并](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js#L244-L257)。
- 头部和头发槽位按形态显隐：正面用 Front 槽，侧面用 Side 槽，背面和斜后用 Back 槽。资产缺少对应的专用槽位时，回退为保留正面槽位，[resolveHeadSlotVisibility](file:///d:/yijian18-engine/src/animation/SkeletonDirection.js#L78-L89)。
- 剪辑关键帧的 x、y 是绝对的局部值：采样时某字段两端的键都没有值才回退静止姿态。因此骨骼的静止坐标必须与所有剪辑的键值在同一坐标系内，否则人物会变形。
- 循环剪辑在末键之后到剪辑时长之间与首键插值，非循环剪辑停在末键。角度插值归一化到正负 180 度以内，更大的转动需要用多个关键帧分段表达，[wrapAngleDelta](file:///d:/yijian18-engine/src/animation/SkeletonCurve.js#L140-L143)。
- 段内插值只有一个来源：运行时采样和编辑器曲线面板都必须复用 segmentProgress，不能另写一份插值，否则编辑器预览与运行时表现不一致，[SkeletonCurve.js](file:///d:/yijian18-engine/src/animation/SkeletonCurve.js#L106-L131)。
- 烘焙必须复用引擎自己的 sampleClip 取值。烘焙表的列名是 `scaleX`、`scaleY`，而局部姿态对象的字段名是 `sx`、`sy`，[SkeletonBake.js](file:///d:/yijian18-engine/src/animation/SkeletonBake.js#L112-L116)。
- 附件的绘制尺寸必须显式声明：`width`、`height` 没有声明时回退为图片原尺寸，图片尺寸一变布局就会错位，[SkeletonRenderer.js](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js#L173-L174)。
- 覆盖层的写入是持久合并，值为 undefined 的字段不会清除旧值。整帧映射器因此每次都显式写回 `loop` 和 `keepFrameRatio`，否则跳跃之后所有动作都只播放一轮就停在末帧，[PlayerLpcFrameMapper.js](file:///d:/yijian18-engine/src/animation/PlayerLpcFrameMapper.js#L169-L184)。
- 渲染热路径不能有分配：渲染器复用挂点数组和按附件对象的缓存，组件的世界变换表跨帧复用，消费方必须在当帧读完。资源热重载后要调用 `clearCaches`，[SkeletonRenderer.js](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js#L40-L61)。
- 组件的时钟在暂停播放时也会推进，转身过渡的完成不依赖剪辑是否正在播放。

## 9. 相关规格与规则文档

- [animation-action-direction-abstraction.md](file:///d:/yijian18-engine/.trae/rules-archive/animation-action-direction-abstraction.md)：本上下文的权威设计。第 2 节是抽象模型与回退链，第 3.1 节是解析器接口，第 3.2 节和第 3.3 节是两种状态映射器，第 3.4 节是动画实现的切换，第 3.5 节和第 3.6 节是编辑器呈现与示例资产。
- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：其中「骨骼动画变换语义」「方向形态」「骨骼局部坐标系」「transform 约束」「曲线烘焙」「时间轴曲线编辑器」「骨骼导出」「IK 约束」「立绘骨架资产」「形态偏移模板」各节是本上下文要遵守的硬规则。
- [equipment-visual-slot-design.md](file:///d:/yijian18-engine/.trae/rules-archive/equipment-visual-slot-design.md)：装备上身的槽位命名约定、物品的 `skeletonPart` 绑定，以及骨架级的装备皮 `meta.armorSkinByAsset`。

<!-- AUTO-INVENTORY:START -->
### 模块清单（16 个，4,145 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AnimationActionResolver.js](file:///d:/yijian18-engine/src/animation/AnimationActionResolver.js) | 128 |  |  | AnimationActionResolver - 动作×方向统一解析器（骨骼动画与序列帧共用） |
| [PlayerLpcFrameMapper.js](file:///d:/yijian18-engine/src/animation/PlayerLpcFrameMapper.js) | 189 |  |  | PlayerLpcFrameMapper —— 整帧角色模式的状态映射器（LPC 素材） |
| [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js) | 540 |  |  | PlayerSkeletonStateMapper - 玩家骨骼状态映射器（完整全身骨骼方案） |
| [SkeletonAsset.js](file:///d:/yijian18-engine/src/animation/SkeletonAsset.js) | 407 |  |  | SkeletonAsset.js - 骨骼动画资产解析 |
| [SkeletonBake.js](file:///d:/yijian18-engine/src/animation/SkeletonBake.js) | 121 |  |  | SkeletonBake.js - 动画曲线预烘焙（运行时查表采样） |
| [SkeletonConstraint.js](file:///d:/yijian18-engine/src/animation/SkeletonConstraint.js) | 74 |  |  | SkeletonConstraint.js - transform 约束求解（挂件跟随挂件） |
| [SkeletonCurve.js](file:///d:/yijian18-engine/src/animation/SkeletonCurve.js) | 227 |  |  | SkeletonCurve.js - 动画曲线采样核心（纯函数，与 DOM 解耦） |
| [SkeletonDirection.js](file:///d:/yijian18-engine/src/animation/SkeletonDirection.js) | 128 |  |  | SkeletonDirection.js - 角色方向形态的共享定义 |
| [SkeletonIk.js](file:///d:/yijian18-engine/src/animation/SkeletonIk.js) | 249 |  |  | SkeletonIk.js - IK 约束求解（纯函数，与 DOM 解耦） |
| [SkeletonJumpClip.js](file:///d:/yijian18-engine/src/animation/SkeletonJumpClip.js) | 70 |  |  | SkeletonJumpClip.js —— 跳跃剪辑命名解析（部件模式） |
| [SkeletonPartResolver.js](file:///d:/yijian18-engine/src/animation/SkeletonPartResolver.js) | 125 |  |  | SkeletonPartResolver - 骨骼部件解析器 |
| [SkeletonPose.js](file:///d:/yijian18-engine/src/animation/SkeletonPose.js) | 348 |  |  | SkeletonPose.js - 骨骼姿态采样与变换组合（纯函数，与 DOM 解耦） |
| [SkeletonAssetValidator.js](file:///d:/yijian18-engine/src/core/validation/SkeletonAssetValidator.js) | 325 |  |  | SkeletonAssetValidator - 骨骼资产 JSON 校验器（不读文件系统） |
| [SkeletonComponent.js](file:///d:/yijian18-engine/src/ecs/components/SkeletonComponent.js) | 463 | SkeletonComponent<Component> | setSkeletonAsset, playClip, pause, resume, update, getWorldPose, setIkConstraints, getIkConstraints … | SkeletonComponent.js - 骨骼动画组件 |
| [AnimationManager.js](file:///d:/yijian18-engine/src/rendering/AnimationManager.js) | 349 | Animation, AnimationManager, AnimationStateMachine | initDefaultAnimations, registerAnimationTemplate, getAnimationTemplate, applyAnimationTemplate, createAnimation, update, updateAll, initDefaultTransitions … | 动画管理器 - 管理精灵动画和动画状态机 |
| [SkeletonRenderer.js](file:///d:/yijian18-engine/src/rendering/SkeletonRenderer.js) | 402 | SkeletonRenderer | clearCaches, render | SkeletonRenderer.js - 骨骼动画 Canvas 2D 渲染器 |

### 代码依赖（按 import 计数）

- 上游：「装备与强化」(1)、「编辑器基础设施」(1)、「ECS 内核」(1)
- 下游：「研发工具」(53)、「骨骼编辑器」(10)、「渲染」(5)、「编辑器基础设施」(2)、「ECS 内核」(2)、「三国张角剧情场景流程」(2)、「资源与清单」(1)、「采集与生产锻造」(1)、「世界、地形与移动」(1)
<!-- AUTO-INVENTORY:END -->
