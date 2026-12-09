# 研发工具（tooling）

> 层：研发工具｜资产生成、内容审计、探针脚本，以及领域模型的提取脚本与查看页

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
### 模块清单（125 个，25,025 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [DomainModelViewer.js](file:///D:/yijian18-engine/domain-model/DomainModelViewer.js) | 302 |  |  | DomainModelViewer - 领域模型网页查看器 |
| [index.html](file:///D:/yijian18-engine/domain-model/index.html) | — |  |  | 网页入口页面 |
| [analyze-player-skeleton-systems.mjs](file:///D:/yijian18-engine/scripts/analyze-player-skeleton-systems.mjs) | 94 |  |  | analyze-player-skeleton-systems.mjs —— 判定 player.json 每个剪辑轨道属于哪套坐标系 |
| [apply-7head-proportion.mjs](file:///D:/yijian18-engine/scripts/apply-7head-proportion.mjs) | 252 |  |  | apply-7head-proportion.mjs —— 玩家骨骼 → 7 头身 + 脚贴地（先只动 idle_down） |
| [apply-directional-presets.mjs](file:///D:/yijian18-engine/scripts/apply-directional-presets.mjs) | 64 |  |  | apply-directional-presets.mjs —— 把对角线行走动作预设合入 player.json（A 方案 8 向接线） |
| [apply-form-template.mjs](file:///D:/yijian18-engine/scripts/apply-form-template.mjs) | 408 |  |  | apply-form-template.mjs —— 生成 7 形态（down/side/up/SE/SW/NE/NW）的部位挂点模板 |
| [audit-assets.mjs](file:///D:/yijian18-engine/scripts/audit-assets.mjs) | 60 |  |  | 资产审计 |
| [audit-form-template.mjs](file:///D:/yijian18-engine/scripts/audit-form-template.mjs) | 133 |  |  | audit-form-template.mjs —— 校验形态模板的解剖合理性（只读） |
| [audit-player-skeleton-clips.mjs](file:///D:/yijian18-engine/scripts/audit-player-skeleton-clips.mjs) | 59 |  |  | audit-player-skeleton-clips.mjs —— 审计 player.json |
| [audit-s02-m35.mjs](file:///D:/yijian18-engine/scripts/audit-s02-m35.mjs) | 160 |  |  | S02 M3.5 数据审计 |
| [audit-trigger-branch-when.mjs](file:///D:/yijian18-engine/scripts/audit-trigger-branch-when.mjs) | 35 |  |  | Temp/scan-branch-when.mjs —— 扫描 triggers.json |
| [bind-player-leg-slots.mjs](file:///D:/yijian18-engine/scripts/bind-player-leg-slots.mjs) | 53 |  |  | 为 player.json 绑定腿部部件槽位（大腿×2/小腿×2，幂等） |
| [calibrate-player-arm-anchors.mjs](file:///D:/yijian18-engine/scripts/calibrate-player-arm-anchors.mjs) | 58 |  |  | 手臂部件重绘（generate-player-arm-parts.mjs，关节在画布中心）后的锚点校准（幂等） |
| [check-player-sheet-frames.mjs](file:///D:/yijian18-engine/scripts/check-player-sheet-frames.mjs) | 52 |  |  | 校验 refugee-girl.png 各帧非透明像素数 |
| [check-skeleton-assembly.mjs](file:///D:/yijian18-engine/scripts/check-skeleton-assembly.mjs) | 153 |  |  | check-skeleton-assembly.mjs —— 装配自洽性数值校验（只读） |
| [compare-skeleton-versions.mjs](file:///D:/yijian18-engine/scripts/compare-skeleton-versions.mjs) | 143 |  |  | compare-skeleton-versions.mjs —— 同一渲染器渲染两份 player.json，输出上下对照图 |
| [diff-skeleton-render.mjs](file:///D:/yijian18-engine/scripts/diff-skeleton-render.mjs) | 125 |  |  | diff-skeleton-render.mjs —— 逐帧像素对比两份 player.json 的渲染结果（只读） |
| [diff-triggers-head-worktree.mjs](file:///D:/yijian18-engine/scripts/diff-triggers-head-worktree.mjs) | 57 |  |  | diff-triggers-head-worktree.mjs —— HEAD vs 工作区 triggers.json 差异分析 |
| [export-skeleton-spine.mjs](file:///D:/yijian18-engine/scripts/export-skeleton-spine.mjs) | 158 |  |  | export-skeleton-spine.mjs —— 把骨骼资产导出为 Spine JSON（3.8）+ 图集（PNG + .atlas） |
| [extract-domain-model.mjs](file:///D:/yijian18-engine/scripts/extract-domain-model.mjs) | 561 |  |  | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [find-missing-manifest-images.mjs](file:///D:/yijian18-engine/scripts/find-missing-manifest-images.mjs) | 30 |  |  | 找出 manifest 登记了但 git 未追踪的图片 = 必须入库的缺失图 |
| [gen-apple-thicket.mjs](file:///D:/yijian18-engine/scripts/gen-apple-thicket.mjs) | 138 |  |  | 画一个带描边与高光的实心椭圆 |
| [gen-bed-sleeping.mjs](file:///D:/yijian18-engine/scripts/gen-bed-sleeping.mjs) | 110 |  |  | 程序化生成「被窝」过夜贴图（165×82 |
| [gen-chibi-skeleton.mjs](file:///D:/yijian18-engine/scripts/gen-chibi-skeleton.mjs) | 348 |  |  | 颜色 |
| [gen-combat-sfx.mjs](file:///D:/yijian18-engine/scripts/gen-combat-sfx.mjs) | 170 | Synth | add, noise, tone, rich, render | 程序化生成战斗/技能/移动音效（9 个，Ogg Vorbis mono） |
| [gen-dialogue-portraits.mjs](file:///D:/yijian18-engine/scripts/gen-dialogue-portraits.mjs) | 450 |  |  | 参数化头像绘制 |
| [gen-fx-water-textures.mjs](file:///D:/yijian18-engine/scripts/gen-fx-water-textures.mjs) | 793 |  |  | 确定性伪随机（纹理结果跨次生成一致） |
| [gen-light-item-icons.mjs](file:///D:/yijian18-engine/scripts/gen-light-item-icons.mjs) | 156 |  |  | 火焰泪滴形（外焰橙 + 内焰黄） |
| [gen-player-girl-001.mjs](file:///D:/yijian18-engine/scripts/gen-player-girl-001.mjs) | 734 |  |  | head 三态 |
| [gen-player-sheet.mjs](file:///D:/yijian18-engine/scripts/gen-player-sheet.mjs) | 420 |  |  | 破烂布边 |
| [gen-player-skeleton.mjs](file:///D:/yijian18-engine/scripts/gen-player-skeleton.mjs) | 314 |  |  | 关键帧工具 |
| [gen-rabbit-skeleton.mjs](file:///D:/yijian18-engine/scripts/gen-rabbit-skeleton.mjs) | 418 |  |  | 身体 |
| [gen-refugee-skeletons.mjs](file:///D:/yijian18-engine/scripts/gen-refugee-skeletons.mjs) | 456 |  |  | 挖透明（锯齿底摆/破洞用） |
| [gen-s01-bgm.mjs](file:///D:/yijian18-engine/scripts/gen-s01-bgm.mjs) | 246 |  |  | 程序化生成 S01（寒风荒野）20 秒 BGM |
| [gen-s02-potions.mjs](file:///D:/yijian18-engine/scripts/gen-s02-potions.mjs) | 72 |  |  | S02 张角开场赠礼药瓶图标（2026-12-01 用户裁定 |
| [gen-s02-relief-tables.mjs](file:///D:/yijian18-engine/scripts/gen-s02-relief-tables.mjs) | 131 |  |  | S02 发放长桌素材生成（用户 2026-12-01 裁定 |
| [gen-s02-straw-bed.mjs](file:///D:/yijian18-engine/scripts/gen-s02-straw-bed.mjs) | 186 |  |  | 程序化生成 S02「稻草铺」（主角躺卧的干草铺） |
| [gen-s02-village-props.mjs](file:///D:/yijian18-engine/scripts/gen-s02-village-props.mjs) | 99 |  |  | S02 破村庄素材处理管线（M3.5） |
| [gen-s02-zhangjiao-gear.mjs](file:///D:/yijian18-engine/scripts/gen-s02-zhangjiao-gear.mjs) | 88 |  |  | 大贤良师（附身张角）全身装备图标（2026-12-01 用户裁定 |
| [gen-skeleton-demo-orb.mjs](file:///D:/yijian18-engine/scripts/gen-skeleton-demo-orb.mjs) | 88 |  |  | 程序化生成「骨骼动画 demo 序列帧」小图（64×32 PNG，两帧 32×32 脉冲光球） |
| [gen-skill-icons.mjs](file:///D:/yijian18-engine/scripts/gen-skill-icons.mjs) | 201 |  |  | 深色圆底 + 径向渐变，作为图标底 |
| [gen-skirt-girl-chibi-skeleton.mjs](file:///D:/yijian18-engine/scripts/gen-skirt-girl-chibi-skeleton.mjs) | 855 |  |  | 逐行梯形填充（衣服/裙摆的锥形轮廓） |
| [gen-skirt-girl-skeleton.mjs](file:///D:/yijian18-engine/scripts/gen-skirt-girl-skeleton.mjs) | 535 |  |  | 逐行梯形填充（衣服/裙摆的锥形轮廓） |
| [gen-weapon-part-images.mjs](file:///D:/yijian18-engine/scripts/gen-weapon-part-images.mjs) | 83 |  |  | 64×64 SVG 画布包装 |
| [gen-wolf-fang-icon.mjs](file:///D:/yijian18-engine/scripts/gen-wolf-fang-icon.mjs) | 127 |  |  | 程序化生成「狼牙」物品图标（64×64 像素风弯月獠牙） |
| [gen-wolf-hide-armor-parts.mjs](file:///D:/yijian18-engine/scripts/gen-wolf-hide-armor-parts.mjs) | 267 |  |  | 确定性伪随机（皮毛斑点纹理位置），种子固定 → 重复生成结果一致 |
| [gen-wolf-skeleton.mjs](file:///D:/yijian18-engine/scripts/gen-wolf-skeleton.mjs) | 253 |  |  | 生成狼骨骼资产 wolf.json（v2 |
| [gen-zhangjiao-portrait.mjs](file:///D:/yijian18-engine/scripts/gen-zhangjiao-portrait.mjs) | 200 |  |  | 程序化生成「张角」对话头像（128×128 像素风 |
| [gen-zhangjiao-skeleton.mjs](file:///D:/yijian18-engine/scripts/gen-zhangjiao-skeleton.mjs) | 719 |  |  | 解码 PNG（RGBA/RGB 非交错），用于预览合成时读取部件图 |
| [generate-anim-presets.mjs](file:///D:/yijian18-engine/scripts/generate-anim-presets.mjs) | 308 |  |  | 生成动作模板（animation presets）到 assets/skeletons/anim-presets/ |
| [generate-construction-worker.mjs](file:///D:/yijian18-engine/scripts/generate-construction-worker.mjs) | 209 |  |  | 生成「建筑工人作业」4 帧雪碧图（抡锤敲击 |
| [generate-creature-siege-parts.mjs](file:///D:/yijian18-engine/scripts/generate-creature-siege-parts.mjs) | 579 |  |  | 生成狼/马/骑手/攻城器械（冲车/投石车/井阑）部件图 + 玩家护甲部件图， |
| [generate-player-arm-parts.mjs](file:///D:/yijian18-engine/scripts/generate-player-arm-parts.mjs) | 74 |  |  | 生成玩家角色手臂部件图（上臂×2 / 前臂×2） |
| [generate-player-leg-parts.mjs](file:///D:/yijian18-engine/scripts/generate-player-leg-parts.mjs) | 78 |  |  | 生成玩家角色腿部部件图（大腿×2 / 小腿×2） |
| [generate-skeleton-templates.mjs](file:///D:/yijian18-engine/scripts/generate-skeleton-templates.mjs) | 236 |  |  | 生成 9 个骨架模板（tpl.*）到 assets/skeletons/templates/ |
| [inspect-player-forms.mjs](file:///D:/yijian18-engine/scripts/inspect-player-forms.mjs) | 190 |  |  | inspect-player-forms.mjs —— 逐形态逐槽位量测 player.json 的实际投影（诊断用，只读） |
| [inspect-player-parts.mjs](file:///D:/yijian18-engine/scripts/inspect-player-parts.mjs) | 59 |  |  | 打印玩家部件图的内容包围盒与主色（供重绘脚本对齐轮廓/配色） |
| [inspect-skeleton-consistency.mjs](file:///D:/yijian18-engine/scripts/inspect-skeleton-consistency.mjs) | 150 |  |  | inspect-skeleton-consistency.mjs —— 对比「静息(rest)姿势」与「各剪辑实际姿势」是否同构 |
| [inspect-skeleton-frames.mjs](file:///D:/yijian18-engine/scripts/inspect-skeleton-frames.mjs) | 143 |  |  | inspect-skeleton-frames.mjs —— 渲染 player.json 的若干动画帧与形态对照图（只读） |
| [inspect-skeleton-proportions.mjs](file:///D:/yijian18-engine/scripts/inspect-skeleton-proportions.mjs) | 218 |  |  | inspect-skeleton-proportions.mjs —— player.json 骨架投影实测（真人比例对照） |
| [migrate-root-bone.mjs](file:///D:/yijian18-engine/scripts/migrate-root-bone.mjs) | 155 |  |  | migrate-root-bone.mjs —— 骨骼结构迁移 |
| [migrateRuntimeImages.mjs](file:///D:/yijian18-engine/scripts/migrateRuntimeImages.mjs) | 225 |  |  | 缺少或损坏的 PNG 必须重新生成 |
| [normalize-player-skeleton-space.mjs](file:///D:/yijian18-engine/scripts/normalize-player-skeleton-space.mjs) | 182 |  |  | normalize-player-skeleton-space.mjs —— player.json 局部坐标归一化（一次性迁移脚本） |
| [preview-idle.mjs](file:///D:/yijian18-engine/scripts/preview-idle.mjs) | 73 |  |  | 临时 |
| [preview-walk.mjs](file:///D:/yijian18-engine/scripts/preview-walk.mjs) | 73 |  |  | 临时 |
| [probe-climb-animation.mjs](file:///D:/yijian18-engine/scripts/probe-climb-animation.mjs) | 178 |  |  | probe-climb-animation.mjs —— 攀爬动画链路实机探针（定位「攀爬没用 climb_back」） |
| [probe-entity-draw-micro.mjs](file:///D:/yijian18-engine/scripts/probe-entity-draw-micro.mjs) | 101 |  |  | probe-entity-draw-micro.mjs —— 实体绘制微基线（有头 Chrome，GPU 加速） |
| [probe-frame-profile.mjs](file:///D:/yijian18-engine/scripts/probe-frame-profile.mjs) | 109 |  |  | probe-frame-profile.mjs —— 帧性能基线采样 |
| [probe-gamepad-input.mjs](file:///D:/yijian18-engine/scripts/probe-gamepad-input.mjs) | 204 |  |  | probe-gamepad-input.mjs —— 手柄输入链路实机探针（虚拟手柄注入） |
| [probe-longframe-console.mjs](file:///D:/yijian18-engine/scripts/probe-longframe-console.mjs) | 75 |  |  | probe-longframe-console.mjs —— 抓取游戏自打的长帧日志（有头 Chrome） |
| [probe-s01-e2e-wolf-and-jump.mjs](file:///D:/yijian18-engine/scripts/probe-s01-e2e-wolf-and-jump.mjs) | 164 |  |  | probe-s01-e2e-wolf-and-jump.mjs —— S01 两处缺陷修复的端到端验证 |
| [probe-s01-quest-wolf-steps.mjs](file:///D:/yijian18-engine/scripts/probe-s01-quest-wolf-steps.mjs) | 114 |  |  | probe-s01-quest-wolf-steps.mjs —— 验证狼群战任务步骤接入后的编译与推进 |
| [probe-s01-river-geometry.mjs](file:///D:/yijian18-engine/scripts/probe-s01-river-geometry.mjs) | 120 |  |  | probe-s01-river-geometry.mjs —— S01 河道跳跃落点几何诊断（现象②定案） |
| [probe-s01-walkable-coverage.mjs](file:///D:/yijian18-engine/scripts/probe-s01-walkable-coverage.mjs) | 74 |  |  | probe-s01-walkable-coverage.mjs —— 核实 S01 可落脚区对跳跃路径的覆盖（紧凑输出） |
| [probe-s01-wolf-and-jump.mjs](file:///D:/yijian18-engine/scripts/probe-s01-wolf-and-jump.mjs) | 244 |  |  | probe-s01-wolf-and-jump.mjs —— S01 两处玩法缺陷的运行时证据采集（v5 收口） |
| [probe-s01-wolf-region-reach.mjs](file:///D:/yijian18-engine/scripts/probe-s01-wolf-region-reach.mjs) | 111 |  |  | probe-s01-wolf-region-reach.mjs —— 狼群领地在 S01 的可达性检测（BFS 版） |
| [probe-s02-beg-branches.mjs](file:///D:/yijian18-engine/scripts/probe-s02-beg-branches.mjs) | 208 |  |  | probe-s02-beg-branches.mjs —— S02 荒村乞讨链「选项分支」实机探针（常驻回归） |
| [probe-s02-beg-give-adults.mjs](file:///D:/yijian18-engine/scripts/probe-s02-beg-give-adults.mjs) | 208 |  |  | probe-s02-beg-give-adults.mjs —— S02 大人乞讨「给食物」分支实机探针（常驻回归） |
| [probe-s02-debug.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug.mjs) | 78 |  |  | probe-s02-debug.mjs —— S02 招募/possess 时序诊断 |
| [probe-s02-debug10.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug10.mjs) | 80 |  |  | probe-s02-debug10.mjs —— 复刻 mission-chain 的 interval 环境，抓提前附身完整调用栈 |
| [probe-s02-debug11.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug11.mjs) | 77 |  |  | probe-s02-debug11.mjs —— 补丁 _selectBranch/_executeAction， |
| [probe-s02-debug2.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug2.mjs) | 104 |  |  | probe-s02-debug2.mjs —— 抓 possessCommander 调用栈 + 玩家实体 id 轨迹 |
| [probe-s02-debug3.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug3.mjs) | 93 |  |  | probe-s02-debug3.mjs —— waveCleared 链路诊断 |
| [probe-s02-debug4.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug4.mjs) | 91 |  |  | probe-s02-debug4.mjs —— farewell 链卡点定位 |
| [probe-s02-debug5.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug5.mjs) | 93 |  |  | probe-s02-debug5.mjs —— 复刻主探针 C→D 段，抓 farewell 链逐步日志与账本 |
| [probe-s02-debug6.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug6.mjs) | 100 |  |  | probe-s02-debug6.mjs —— farewell 链逐步动作追踪（_executeAction 猴补丁） |
| [probe-s02-debug7.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug7.mjs) | 91 |  |  | probe-s02-debug7.mjs —— 隔离测试 farewell 施粥链 |
| [probe-s02-debug8.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug8.mjs) | 94 |  |  | probe-s02-debug8.mjs —— 裸进 S02 玩家身份逐秒快照（定位提前附身时机） |
| [probe-s02-debug9.mjs](file:///D:/yijian18-engine/scripts/probe-s02-debug9.mjs) | 84 |  |  | probe-s02-debug9.mjs —— 进村即附身根因定位 |
| [probe-s02-idcheck.mjs](file:///D:/yijian18-engine/scripts/probe-s02-idcheck.mjs) | 61 |  |  | probe-s02-idcheck.mjs —— 开局玩家实体 id 快照（S01 阶段 + S02 进入后） |
| [probe-s02-mission-chain.mjs](file:///D:/yijian18-engine/scripts/probe-s02-mission-chain.mjs) | 412 |  |  | probe-s02-mission-chain.mjs —— S02 M3.5 系列任务实机走链探针 |
| [probe-s02-screenshot.mjs](file:///D:/yijian18-engine/scripts/probe-s02-screenshot.mjs) | 63 |  |  | probe-s02-screenshot.mjs —— S02 新场景截图（供人工目检） |
| [probe-soul-revive-gamepad.mjs](file:///D:/yijian18-engine/scripts/probe-soul-revive-gamepad.mjs) | 153 |  |  | probe-soul-revive-gamepad.mjs —— 灵魂复活弹窗手柄焦点/摇杆切换实机探针 |
| [redraw-player-parts.mjs](file:///D:/yijian18-engine/scripts/redraw-player-parts.mjs) | 271 |  |  | 在现有部件图基础上精绘（保留内容 bbox 与配色体系 → 绑定/挂点数据零改动） |
| [register-weapon-parts.mjs](file:///D:/yijian18-engine/scripts/register-weapon-parts.mjs) | 67 |  |  | 向 assets.json 登记 4 张程序化生成的武器部件图（插入在 weapon-spear 条目之后，CRLF 兼容） |
| [render-hud-icons.mjs](file:///D:/yijian18-engine/scripts/render-hud-icons.mjs) | 61 |  |  | 将 HudIconPainter 的全部内置图标渲染为 PNG 图片资产 |
| [render-player-forms.mjs](file:///D:/yijian18-engine/scripts/render-player-forms.mjs) | 126 |  |  | render-player-forms.mjs —— 渲染 7 形态并排对照图（只读） |
| [runJavaScriptAudit.mjs](file:///D:/yijian18-engine/scripts/runJavaScriptAudit.mjs) | 7 |  |  |  |
| [scan-mainline-chain.mjs](file:///D:/yijian18-engine/scripts/scan-mainline-chain.mjs) | 93 |  |  | 主线链静态完整性扫描（S03-S14） |
| [build-female-hero-assets.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/build-female-hero-assets.mjs) | 283 |  |  | build-female-hero-assets.mjs —— 把 Female Hero 像素素材接成整帧角色资产 |
| [build-female-skeleton-assets.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/build-female-skeleton-assets.mjs) | 778 |  |  | build-female-skeleton-assets.mjs —— 由 Female Hero 站立帧切片出 7 头身骨骼版角色（路线 A） |
| [build-humanoid-skeleton.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/build-humanoid-skeleton.mjs) | 881 |  |  | build-humanoid-skeleton.mjs —— 规范人形骨骼模板 + 配套人形部件图生成 |
| [build-lpc-frame-assets.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/build-lpc-frame-assets.mjs) | 242 |  |  | build-lpc-frame-assets.mjs —— LPC 整帧角色素材接入（切片 → 帧表 → 整帧骨架资产） |
| [inspect-skeleton-fit.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/inspect-skeleton-fit.mjs) | 174 |  |  | inspect-skeleton-fit.mjs —— 玩家骨架全剪辑贴合度检查（只读，不写盘） |
| [sheet-partition.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/lib/sheet-partition.mjs) | 253 |  |  | sheet-partition.mjs —— 按骨段分区 + 行式图集打包（纯函数，无写盘副作用） |
| [migrate-player-to-humanoid.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/migrate-player-to-humanoid.mjs) | 911 |  |  | migrate-player-to-humanoid.mjs —— 旧 player 骨架（12 骨简化树）→ 规范人形骨架（15+1 骨）全量迁移 |
| [rebuild-player-legs.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/rebuild-player-legs.mjs) | 226 |  |  | rebuild-player-legs.mjs —— 用「脚落点 + 骨长」重建腿部三节轨（idle / walk / jump） |
| [verify-lpc-ground-align.mjs](file:///D:/yijian18-engine/scripts/skeleton-pipeline/verify-lpc-ground-align.mjs) | 84 |  |  | verify-lpc-ground-align.mjs —— 整帧角色「脚底 vs 锚点（地平线）」几何自检 |
| [slice-skirt-girl-art.mjs](file:///D:/yijian18-engine/scripts/slice-skirt-girl-art.mjs) | 583 |  |  | slice-skirt-girl-art - 短裙女真美术切片管线 |
| [smoke-3d-boot.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-boot.mjs) | 51 |  |  | 启动快速探针 |
| [smoke-3d-codecheck.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-codecheck.mjs) | 28 |  |  | 验证浏览器中运行的 activateStep 是否包含追认逻辑 |
| [smoke-3d-combat-diag.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-combat-diag.mjs) | 167 |  |  | 战斗定向诊断 |
| [smoke-3d-death-diag.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-death-diag.mjs) | 86 |  |  | 死亡处理诊断 |
| [smoke-3d-diag.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-diag.mjs) | 120 |  |  | 定向诊断 |
| [smoke-3d-kill-diag.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-kill-diag.mjs) | 94 |  |  | 精确定位 |
| [smoke-3d-loot-diag.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-loot-diag.mjs) | 76 |  |  | 掉落拾取验证 |
| [smoke-3d-loot2-diag.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-loot2-diag.mjs) | 73 |  |  | 走上掉落物验证自动拾取 |
| [smoke-3d-m2m3.mjs](file:///D:/yijian18-engine/scripts/smoke-3d-m2m3.mjs) | 403 |  |  | M2/M3 实机冒烟 |
| [split-game-project-shards.mjs](file:///D:/yijian18-engine/scripts/split-game-project-shards.mjs) | 80 |  |  | Copyright (c) 2026 Liu Xiao (beiliwenxiao) |
| [standardize-skeleton-actions.mjs](file:///D:/yijian18-engine/scripts/standardize-skeleton-actions.mjs) | 163 |  |  | 过滤轨道 |
| [tmp-parts-montage.mjs](file:///D:/yijian18-engine/scripts/tmp-parts-montage.mjs) | 60 |  |  | 临时调试 |
| [tmp-probe-front-arm.mjs](file:///D:/yijian18-engine/scripts/tmp-probe-front-arm.mjs) | 126 |  |  | 临时探针 |
| [tune-armor-slot-offsets.mjs](file:///D:/yijian18-engine/scripts/tune-armor-slot-offsets.mjs) | 157 |  |  | alpha 内容包围盒 + 图片尺寸 |
| [verify-s01-quest-compile.mjs](file:///D:/yijian18-engine/scripts/verify-s01-quest-compile.mjs) | 75 |  |  | verify-s01-quest-compile.mjs —— 校验 S01 任务链接入狼群战步骤后的编译产物 |
| [verify-triggers-branch-validation.mjs](file:///D:/yijian18-engine/scripts/verify-triggers-branch-validation.mjs) | 76 |  |  | verify-triggers-branch-validation.mjs —— triggers branch 校验修复的离线验证 |

### 代码依赖（按 import 计数）

- 上游：「动画与骨骼」(53)、「编辑器基础设施」(3)、「任务、触发、教程与对话」(2)
- 下游：「编辑器基础设施」(1)

### 事件字面量（启发式提取）

- 发布：无
- 监听：`console`、`pageerror`、`response`
<!-- AUTO-INVENTORY:END -->
