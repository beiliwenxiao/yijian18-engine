# 动画与骨骼（animation）

> 层：引擎平台层｜骨骼动画、动作×方向抽象、状态映射与序列帧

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
### 模块清单（16 个，3,956 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [AnimationActionResolver.js](file:///D:/yijian18-engine/src/animation/AnimationActionResolver.js) | 128 |  |  | AnimationActionResolver - 动作×方向统一解析器（骨骼动画与序列帧共用） |
| [PlayerLpcFrameMapper.js](file:///D:/yijian18-engine/src/animation/PlayerLpcFrameMapper.js) | 189 |  |  | PlayerLpcFrameMapper —— 整帧角色模式的状态映射器（LPC 素材） |
| [PlayerSkeletonStateMapper.js](file:///D:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js) | 530 |  |  | PlayerSkeletonStateMapper - 玩家骨骼状态映射器（完整全身骨骼方案） |
| [SkeletonAsset.js](file:///D:/yijian18-engine/src/animation/SkeletonAsset.js) | 323 |  |  | SkeletonAsset.js - 骨骼动画资产解析 |
| [SkeletonBake.js](file:///D:/yijian18-engine/src/animation/SkeletonBake.js) | 121 |  |  | SkeletonBake.js - 动画曲线预烘焙（运行时查表采样） |
| [SkeletonConstraint.js](file:///D:/yijian18-engine/src/animation/SkeletonConstraint.js) | 74 |  |  | SkeletonConstraint.js - transform 约束求解（挂件跟随挂件） |
| [SkeletonCurve.js](file:///D:/yijian18-engine/src/animation/SkeletonCurve.js) | 227 |  |  | SkeletonCurve.js - 动画曲线采样核心（纯函数，与 DOM 解耦） |
| [SkeletonDirection.js](file:///D:/yijian18-engine/src/animation/SkeletonDirection.js) | 128 |  |  | SkeletonDirection.js - 角色方向形态的共享定义 |
| [SkeletonIk.js](file:///D:/yijian18-engine/src/animation/SkeletonIk.js) | 249 |  |  | SkeletonIk.js - IK 约束求解（纯函数，与 DOM 解耦） |
| [SkeletonJumpClip.js](file:///D:/yijian18-engine/src/animation/SkeletonJumpClip.js) | 70 |  |  | SkeletonJumpClip.js —— 跳跃剪辑命名解析（部件模式） |
| [SkeletonPartResolver.js](file:///D:/yijian18-engine/src/animation/SkeletonPartResolver.js) | 125 |  |  | SkeletonPartResolver - 骨骼部件解析器 |
| [SkeletonPose.js](file:///D:/yijian18-engine/src/animation/SkeletonPose.js) | 323 |  |  | SkeletonPose.js - 骨骼姿态采样与变换组合（纯函数，与 DOM 解耦） |
| [SkeletonAssetValidator.js](file:///D:/yijian18-engine/src/core/validation/SkeletonAssetValidator.js) | 322 |  |  | SkeletonAssetValidator - 骨骼资产 JSON 校验器（不读文件系统） |
| [SkeletonComponent.js](file:///D:/yijian18-engine/src/ecs/components/SkeletonComponent.js) | 432 | SkeletonComponent<Component> | setSkeletonAsset, playClip, pause, resume, update, getWorldPose, setIkConstraints, getIkConstraints … | SkeletonComponent.js - 骨骼动画组件 |
| [AnimationManager.js](file:///D:/yijian18-engine/src/rendering/AnimationManager.js) | 349 | Animation, AnimationManager, AnimationStateMachine | initDefaultAnimations, registerAnimationTemplate, getAnimationTemplate, applyAnimationTemplate, createAnimation, update, updateAll, initDefaultTransitions … | 动画管理器 - 管理精灵动画和动画状态机 |
| [SkeletonRenderer.js](file:///D:/yijian18-engine/src/rendering/SkeletonRenderer.js) | 366 | SkeletonRenderer | clearCaches, render | SkeletonRenderer.js - 骨骼动画 Canvas 2D 渲染器 |

### 代码依赖（按 import 计数）

- 上游：「装备与强化」(1)、「编辑器基础设施」(1)、「ECS 内核」(1)
- 下游：「研发工具」(53)、「骨骼编辑器」(10)、「渲染」(4)、「编辑器基础设施」(2)、「ECS 内核」(2)、「三国张角剧情场景流程」(2)、「资源与清单」(1)、「采集与生产锻造」(1)、「世界、地形与移动」(1)
<!-- AUTO-INVENTORY:END -->
