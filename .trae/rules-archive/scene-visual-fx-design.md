# 场景视觉特效系统设计（Scene Visual FX：区域"着色器"）

> 状态：M1、M2、M3 已实施 · M4 预设库已实施 · 2026-11-23
> 需求：①多边形区域对背景执行美术/动画效果（流水/河流、路过留痕的水滩、沙滩）；
> ②物体本身的美术/动画效果（树/草自动轻微摆动）；③其他可扩展效果。
> 分期：M1 区域效果框架+水面（已实施）；M2 TrailBuffer 痕迹（已实施）；
> M3 物体摆动+风联动（已实施）；M4 预设库 Canvas2D 七预设（已实施）；
> ThreeBackend GLSL 增强（可选，后置）。

## 1. 总体架构：效果声明与实现分离（双轨）

核心约束：Canvas2D 是移动端主路径（weapp 固定 2D / capacitor 默认 2D），没有 fragment
shader。因此不做"直接写 GLSL"单轨，而是三层分离：

| 层 | 内容 |
|---|---|
| 数据层 | shape / placement 上的 `fx` 声明：`{ preset, params }`（策划编辑的唯一入口） |
| 预设层 | [ZoneFXPresets](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXPresets.js) 注册表：每预设声明参数 schema（编辑器表单）+ canvas2d 实现（必须）+ glsl 实现（可选增强） |
| 渲染层 | [ZoneFXRenderer](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer.js) 按后端分流；Canvas2D = 伪着色器（clip + 烘焙 pattern 平移 + 混合），GLSL = 真 fragment shader（后置） |

同一份场景数据两端成立；编辑器画布与游戏地形**共用同一渲染实现**（所见即运行时所得）。

## 2. 数据模型

```jsonc
// 地形 shape：河流（可与 collide/walkable 同用，互不影响）
{ "type": "shape", "shapeType": "polygon", "points": [[...]],
  "fx": { "preset": "river", "params": { "speed": 40, "tint": "#3a7bd5" } } }
```

- 参数只在**偏离默认值时落盘**（编辑器写入时剥默认值），运行时 `coerceParams` 兜底；
  保持场景 JSON 干净。
- fx shape 不进静态烘焙缓存（逐帧动画走 `_fxShapes` 动态层）；碰撞/可落脚语义照常。

## 3. M1 实施落点（区域效果框架 + 水面）

| 模块 | 改动 |
|------|------|
| ZoneFXPresets（新） | 预设注册表 + `river`/`waterStill`（同渲染函数不同默认值）；焦散纹理**确定性烘焙**（种子随机 + 3×3 环绕绘制保证可平铺，径向渐变柔边不用 ctx.filter）；`coerceParams`/`coerceField` 参数矫正 |
| ZoneFXRenderer（新） | `renderShapes`（type 守卫 + 视口剔除 + 时间驱动）/`renderShape`/`sceneHasFX`（预览循环门控）；pattern 按 ctx×variant 缓存 |
| Scene1Terrain | 收集 `obj.fx?.preset` → `_fxShapes`；fx-only shape 不进 `_editorShapes`（`&& !obj.fx`）；烘焙三处排除 fx（bounds/build/fallback）；`renderGround(ctx, viewBounds)` 末尾 `_renderZoneFX` 动态层 |
| SceneWorldPresentation | `terrain.renderGround(ctx, bounds)` 传入相机视口 |
| SceneEditorUI | shape 属性面板「特效」分组：预设下拉 + schema 驱动参数表单；`fx.` 前缀属性分支（对齐 `effect.` 模式） |
| SceneEditorCanvas | `_renderShapeEditor` 后 fx 动态预览；`_ensureFxPreviewLoop` 受限 rAF 循环（~30fps，`sceneHasFX` 门控零开销） |

### 水面动态参数体系重组（2026-11-26 用户裁定，下文历史行按此理解）

水面动态效果统一为 **9 项 densityRow（勾选 + 密度 0-100）清单**，一行一项：
**岸边泡沫**（沿岸 stamping，效果不变；密度映射沿岸间距 0→1.5×条宽稀疏、100→0.5×条宽稠密）／**中心浪花**（foamRapidStrip）／**环形涟漪**（foamRingStrip）／**碎泡簇**（foamSpeckleStrip）——三者改为**水域内随机位置出现**（原浪花序列组不再贴岸）；**弧线组／透光斑／菱形浪网／同心涟漪弧／波光碎线**（waterRipple1..5，原 5 种水波）。
- 每项密度 = 同时存在的水波实例数（0~12，RIPPLE_MAX_INSTANCES）；未勾选/密度 0 = 该项不出现
- 已删除参数：`foam`（开关并入勾选）、`foamTexture`（贴图固定/并入清单）、`foamFrames`、`ripples`（总量）、`rippleKinds`、`rippleTexture`
- 保留参数：`foamWidth`（范围=离岸偏移）/`foamSize`（大小=条高）/`foamAlpha`/`foamInterval`/`foamSkipSides`（无泡沫侧）——只作用于岸边泡沫
- 实现表单类型 **densityRow**（一行 = 勾选 + 数量输入），存储 'on,qty' 逗号分隔，coerce 收敛；`multiselect` 同批加入（复选框组、空值=关闭语义）

### river 预设渲染分层（Canvas2D）



```
A 基础色调：沿流向深浅渐变（tint ± shade）
B/C 焦散两层视差滚动：烘焙纹理 pattern 平移（贴图采样，零逐像素计算），
    层 2 反向 1.6 倍速 + 0.35rad 角偏 + 1.35 尺度；scale 经 ctx.scale 补偿
D ~~高光条纹~~：**已移除**（2026-11-26 用户裁定"太丑了"——沿流向扫过的椭圆光斑观感差；streaks 参数与绘制一并删除）
E 边缘泡沫：实线弱描边定边 + 流动虚线浪花（"加法"描边——
    禁用 ShapeRenderer edgeFade 的 destination-out，会擦掉主画布已有内容）
```

### 河流边缘软化（M4.5 增补，2026-11-23）

问题：clip 把半透明水色严格裁在多边形边界上，边缘一刀切断，与背景美术没有
过渡带（用户反馈"边缘生硬"）。

| 方案 | 实现 | 参数 |
|---|---|---|
| A 岸线羽化（轻量） | **向内湿边**（clip 内 3 层深水色递减描边——描边只显示内半，岸线自然变深）+ **向外浸润**（无 clip 3 层外扩描边，水色向岸上渐隐）；纯 stroke 零新增内存 | `shoreFade`（默认 true）/ `edgeFade` 带宽 |
| B 离屏真软边（**默认开，自动软化**） | 复用 M2 离屏管线：底色+湿边+水面层画进**离屏区域缓存**（0.5 分辨率 + bbox 外扩边距）→ [SoftEdge](file:///d:/yijian18-engine/src/rendering/fx/SoftEdge.js) 预烘焙**羽化 mask**（shape 填充 + 4 层递减 alpha 外扩描边 + 2 层 destination-out 内缘柔化 = **双向过渡**）→ 回贴主画布；水色主体在边缘渐隐，消除"1px 全浓度硬切" | `softEdge`（默认 true）/ `edgeFade` 默认 14 |

> 方案 A 的浸润描边只是边界外附加低 alpha 晕，水色主体在边界处仍全浓度（阶梯感）；
> B 让水色本体经 mask 渐隐才是真软边——2026-11-23 用户反馈"边缘线条太硬，不能自动
> 软化吗"后 B 转为默认开启（jsdom/无 2d 自动回落 A+直绘，零额外配置）。

- 星点画主画布 clip 内；岸边泡沫 2026-11-26 终态改画 clip 外（允许越岸，见 foam 行）；softEdge 时浸润由 mask 外扩替代、
  湿边随底色移入离屏。
- destination-in 只作用于**离屏缓存**（主画布禁用约束不适用，与 M2 同口径）；
  离屏不可用（jsdom 等）回落普通路径静默降级。
- 护栏：条目上限 8、签名（包围盒尺寸+羽化宽）变化原地重建（痕迹清空语义）、
  shape 引用替换按 lastUsed 淘汰。
- 适用面：river / waterStill / waterTrail / sandTrail（sandTrail 默认开岸线羽化）；
  编辑器参数表单 schema 驱动自动出现，零编辑器改动。

### 真实贴图质感（M4.6 增补，2026-11-23；**2026-11-24 河流改为纯粒子方案**）

用户裁定：河流类效果**去掉贴图**（`waterTexture` 从 river schema 移除），动态全部
由波纹粒子承担——贴图/焦散的"图案匀速平移"是"不像水"的根源。贴图渲染分支保留为
可选扩展位（显式传参数时生效）。泡沫 stamping（`foamTexture`）保留（观感可接受）。

用户反馈：程序化水色平铺 + 虚线泡沫「全是线条」，不真实。解法 = **资产贴图**：

| 参数 | 语义 | 兜底 |
|---|---|---|
| `waterTexture`（**已从 schema 移除**，2026-11-24 用户裁定河流纯粒子） | ~~水面纹理流动~~——渲染分支保留为可选扩展位（显式传参生效） | 默认无贴图：底色渐变 + 闪光星点（波纹粒子亦已移除） |
| `distort`（number，river 默认 7、waterTrail 3，0=关）+ `distortSpeed`（number） | **河底折射扭曲**（用户裁定"河道下的图片按 S 型曲线扭动，不是竖直块的摆动"）：主画布河道区域快照到离屏 → 按 8 世界 px 行条**水平位移回贴**（三频 sin 位移场，只随世界 y + 时间变化；条内线性剪切逼近，无可见条带边界）——扭的是河道区域下的图片（在任何水色绘制**之前**执行），水体自身不扭、画一次；clip 裁到 shape 内；零逐像素（快照 1 次 + 每条 1 次 drawImage）；离屏/无 2d 静默跳过。实现与根因见下文「河底折射扭曲」条目 | 离屏创建失败 → 跳过 |
| `foam`（checkbox，默认 true）+ `foamTexture`（**select 下拉**，2026-11-25 用户反馈"单图地址参数过时"——浪花已是序列帧组，改为列出内置序列组的友好名称：虚线（不用贴图）/岸边泡沫/中心浪花/环形涟漪/碎泡簇，各 12 帧；自定义序列罕见不做路径输入）+ 固定 12 帧（foamFrames 参数移除——每组缺帧自动截断，无需手填） | **沿岸浪花贴图 stamping + 同一朵浪花的循环**（2026-11-25 用户裁定终态：**12 帧 = 同一布局的连续相位帧**——gen 脚本同 seed 同布局、仅涌起包络 swell（sin 半周期，涨大展开→收缩消散）与破碎度 breakup（后 60% 相位碎泡散开/变淡）随相位变化；运行时**按帧序循环**播放，每条浪花按沿岸槽位错相（相邻槽错 5 帧，gcd(5,12)=1 全相位覆盖；漂移回绕时槽位不变、错相不跳）——不再随机换牌/镜像）。**间距与分段**（2026-11-26 用户裁定"太连贯了不真实，应该有间隔"）：随机间隔 **5~30px**（2026-11-26 用户裁定"间隔随机改为 5-30"，原 10-100 太大；条宽基础间距由密度驱动：0→1.5×条宽稀疏、100→0.5×条宽稠密）；**无泡沫侧 foamSkipSides**（multiselect 复选框组：上/下/左/右，默认全不勾）——勾选侧的岸线段不显示泡沫；侧别判定 **2026-11-26 用户裁定收紧为角度精确匹配**：外法向与该侧基准方向的夹角 **≤5°** 才隐藏（勾"上"只隐藏水平段，倾斜段仍显示——主轴判定太宽泛会整段误伤）；基准方向（屏幕坐标 y 向下）：0=右、±π=左、+π/2=下、−π/2=上；尺寸随机 0.55~1.05、图片浪头团 4~7.5px + 实心核收敛（±r×0.55/0.22）+ 碎泡 55 颗）；**泡沫贴岸、允许越岸出画**（2026-11-26 用户裁定终态："泡沫的位置不要变，但泡沫允许出现在河道边缘外。这样就不存在截断的问题"——岸边泡沫绘制从 clip 内移到 clip 外（renderRiver restore 后调 _drawFoamEdge，softEdge 与普通路径同口径），大条外半越岸自然铺在岸上、不再被裁出整齐直边；离岸偏移回到 (0.6+frac×0.5)×泡沫宽纯公式；历史"内向偏移恒 ≥ 条半高+8"下限方案废弃——治标不治本，clip 截断才是根因）。**连续漂移与插值 + 闭环弧长**（2026-11-25/26 用户两次反馈跳动）：①沿岸漂移 time 直接驱动（步进量化即跳动）；②采样点位置/切向角线性插值（离散采样阶梯是跳动主因，闭环末段从最后采样点插回起点）；③**闭环弧长漂移 + 参数绑逻辑条索引**（2026-11-26"10 秒后严重跳帧"根因——旧版 `offset = time*px % spacing` 每个回绕周期（spacing/pxPerStep ≈ 10~13s）逻辑弧长整体跳一个 spacing，绑 floor(s/spacing) 的参数与物理位置错位一格 = 全局花纹瞬间跳变；现 `s0 = time*px % total` 闭环恒等吸收回绕、stamps = (s0 + k×spacing) % total 连续平移、参数 hash(k) 恒定——漂移/回绕/绕圈全无跳变）；④亮度错相绑 k（绑 s 会绕圈跳相位）；⑤帧间交叉淡化（整帧替换的形态突变即跳动）：浪花条沿多边形周界闭环排布、按局部切向旋转贴岸（内向侧由**多边形绕向**统一判定——质心逐点判断对凹多边形不可靠），相位随时间沿岸连续漂移（闭环弧长）。**形态图抗锯齿**（2026-11-25 用户反馈"浪花边缘锯齿"）：gen 脚本 3× 超采样绘制 + alpha 加权盒式降采样（预乘口径，透明区不拖灰边）——边缘自带 ~1px 平滑带；绘制端 save/restore 内显式 `imageSmoothingQuality='high'`（浪花是柔边特效非像素画本体，缩放/旋转不吃锯齿）。**边缘渐隐**（2026-11-25 用户反馈"边缘是方的像被切断"）：浪花条是**单张 stamping 不平铺**——不使用 3×3 环绕写入（环绕会让图形贴边切一半、对侧冒半块），四周 8px 渐隐带（alpha 线性衰减到 0）+ 大浪头两端内缩 12px，图形在贴图边界自然淡出 | 贴图未就绪/ellipse 等非多边形 → 回落流动虚线 |
| `foamWidth`（number，默认 28，范围 8~96） | **泡沫范围**（px）：离岸偏移范围基准（泡沫带离岸多远；2026-11-26 用户裁定拆分——不再影响贴图大小） | — |
| `foamSize`（number，默认 22，范围 6~64，2026-11-26 新增） | **泡沫大小**（px）：浪花条绘制高度（贴图尺寸），宽按图片宽高比推导；条内随机缩放 0.55~1.05 基于此 | 旧场景未存 → 回退 foamWidth |
| `foamAlpha`（number，默认 0.9，范围 0.05~1，2026-11-25 新增） | **泡沫浓度**——与水色 alpha 解耦（白色泡沫本就该比水色实；此前绑死 `p.alpha`，S01 水色 0.3 → 泡沫仅 0.36，用户反馈"泡沫不够明显"）；缺省回退按水色 ×1.6 且保底 0.55。亮度波动幅度同步收敛（0.85±0.15）、泡沫团尺寸下限抬高（0.75~1.5） | 非法/缺省 → 回退换算 |
| `ripples`（number，默认 8，0=关）+ `rippleTexture`（**select 下拉**：关闭/水面波纹组，2026-11-25 与浪花参数同款整改）+ `rippleKinds`（**multiselect 复选框组**，2026-11-26 用户需求"增加单个效果的列表便于调试、能多选最好"——弧线组/透光斑/菱形浪网/同心涟漪弧/波光碎线，默认全选；存储逗号分隔组号、coerce 收敛合法子集、等于默认值不落盘；单选某项 = 只散布该种水波单独看效果） | **水面波纹 stamping——事件式随机出现**（2026-11-25 用户需求"随机出现在河流或水塘之中"；终态机制：每个实例随机位置**淡入 → 播放帧动画 → 淡出 → 换随机新位置重生**（RIPPLE_LIFE 4s，淡入/淡出各占 22%，轮次参与位置 seed → 每轮换位置/组/旋转/缩放（旋转 **±0.35rad 微摆**——全周随机会打散贴图长轴朝向，斜 45° 扁椭圆方向统一才有贴地透视感）；实例错相 lifeOffset 不齐起齐落；位置用 `_rowSpanX` 行跨度做形状内检测失败重试）——不是固定位置一直呼吸）：5 种水波图 × **12 帧**相位循环（gen 脚本第 6 组：`fx-ripple-1..5.png` = 波纹弧线组/透光水斑/菱形浪网/同心涟漪弧/波光碎线，`s01.vfx.waterRipple1..5` + `.f1..f11`；相位驱动——弧线 wobble 起伏流动、斑块呼吸、同心弧双弧错相扩散（ring 模式）、碎线错相闪烁）；组内帧序循环（槽位错相 ×5，gcd(5,12)=1 全相位覆盖）；探测 `{rippleTexture}1..5`（各组缺帧截断）+ 探测缓存 60 帧过期（捕捉懒加载完成）；stamp alpha 0.42×淡入淡出包络（水波是水面微妙纹理，抢眼即突兀）；画在 renderSurfaceDetail 最底层（softEdge 与普通路径都生效） | 图未就绪 → 跳过 |
| 浪花资产组（2026-11-25 参考吉卜力风溪流图扩充为 **4 种 × 12 帧**） | `fx-foam-edge`（**岸边泡沫**沿岸条 96×48 → `s01.vfx.foamEdgeStrip`）／`fx-foam-rapid`（**中心浪花**·河道湍流蜿蜒浪线 128×64，蜿蜒相位随帧连续位移 → `s01.vfx.foamRapidStrip`）／`fx-foam-ring`（**环形涟漪**·双环错相扩散、环从中心出生扩散变薄变淡 128×128 → `s01.vfx.foamRingStrip`；**运行时帧节奏 = 播放间隔 ×3 减速**（RIPPLE_DEFS slow 字段，2026-11-26 用户裁定环形涟漪扩散慢——其他水波动画不受影响）；**水平扁椭圆**——纵横比 0.55、长轴沿 x 轴平躺（2026-11-26 用户裁定：斜 45° 长轴看起来"竖着的"方向反了；椭圆归一化距离场实现））／`fx-foam-speckle`（**碎泡簇**·气泡团呼吸 64×64 → `s01.vfx.foamSpeckleStrip`）——每种 12 帧同一朵浪花相位循环，`foamTexture` 任选其一（image 参数填 assetId） | 缺帧自动截断 |
| `foamInterval`（number，秒/步，默认 0.1，范围 0.05~1，2026-11-25 新增） | **播放间隔**（用户裁定可调——嫌 0.1s 节奏太快）：形态帧切换（岸边泡沫 + 全部 8 项水波动画——2026-11-26 用户裁定"所有动画的播放频率都按播放间隔设置来播放"）与沿岸漂移步进共用节奏，调大即变慢 | 非法/缺省 → 0.1（下限 0.033） |

- 贴图解析：`ZoneFXRenderer.setImageResolver(id => image)`——游戏侧 Scene1Terrain 注入
  `getLoadedImage`（manifest assetId），编辑器注入懒加载（`SceneEditorAssets.
  getManifestImageEntry` → Image → editor.loadedImages，未就绪预览降级程序化，与
  游戏缺图行为一致）。
- 默认纹理程序化生成（手绘风格）：[gen-fx-water-textures.mjs](file:///d:/yijian18-engine/scripts/gen-fx-water-textures.mjs)
  —— 128×128 可平铺水面（整周期波形 + 行固定保证平铺）与 96×48 浪花沿岸条
  （高斯泡沫带 + 浪头弧 + 气泡），manifest 幂等登记（category environment-image）。
- 编辑器：fx 表单 `image` 参数 = **地址输入框 + 32×32 缩略图 + 点击大图预览**
  （用户裁定：不要下拉列表——窄面板里路径列表撑坏布局）。输入框显示图片路径、
  可粘贴路径修改（change 时反查 manifest imageId：路径/id 精确或唯一后缀命中；
  找不到原样存储，运行时缺图降级程序化）；缩略图经 manifest 懒加载回填，
  点击弹全屏浮层看原图（pixelated 保持像素画锐利，点击关闭）；
  存储值仍是稳定 imageId，场景 JSON 保持干净。
- **纹理二版（对照参考图重画，2026-11-23）**：用户反馈首版纹理太规整（均匀横线）、
  浪花太细。对照吉卜力式手绘水体参考重画——水面纹理 = 深浅水色斑（水底透视）+
  弯曲断续波纹弧线（粗细渐变、首尾淡出、±30° 散布）+ 稀疏泡沫网点；浪花条 =
  大小悬殊的成团泡沫块 + 碎泡连缀成网 + 底缘软雾。全部元素 3×3 环绕绘制保证平铺。
- **`sparkles` 闪光星点**（number 0~24 默认 14）：水面随机闪烁高光——圆点呼吸 +
  高闪展开十字星；固定种子位置稳定、相位错开不齐闪。程序化绘制（主画布 clip 内）。
- **ref/resourceNode 摆动**（2026-11-24 用户诉求）：resourceNode 类 ref 面板加「摆动」组，
  存 `overrides.sway`（随 spawn 合并进库定义 `{...libraryDef, ...overrides}` →
  [EntityFactory.createResourceNode](file:///d:/yijian18-engine/src/ecs/EntityFactory.js)
  透传 `entity.sway`）；`_buildSwayProperties(obj, pathPrefix)` 参数化支持两种数据路径
  （deco/slice 直存 obj.sway / ref 存 overrides.sway）；编辑器画布对 ref 不做摆动预览
  （运行时生效）。
- **架构回摆**（2026-11-24 用户最终裁定）：①**波纹粒子移除**——红圈反馈河面上的白色
  弧线（波纹粒子）要去掉，水面 = 底色渐变 + 闪光星点；②**泡沫恢复贴图帧动画**——
  浪花沿岸恢复 stamping（内向法向贴岸 + 步进漂移；**2026-11-25 终态**：
  同一朵浪花 12 帧相位循环 + 槽位错相，资产扩为 4 种 × 12 帧，见上表），去掉粒子版
  （`_drawFoamShoreParticles` 删除）；`ripples`/`foamLife` 参数移除，
  `foamTexture`/`foamFrames`/`foamWidth` 恢复；贴图未就绪回落流动虚线。
- **河底折射扭曲**（2026-11-24 用户裁定"河道下的图片按 S 型曲线扭动，类似摆动"；
  扭动对象是**河道区域下的图片，不是河道区域本身**）：`_warpBed`——主画布（此刻 =
  河底/背景 + 编辑器静态填充 paintUnder）的包围盒可见设备区快照到离屏（左右各多抓
  amp 供位移取源，1:1 回贴不拉伸）→ clip 到 shape 内按 8 世界 px 行条水平位移回贴
  （三频 sin 位移场 `_warpPhase`，只随世界 y + 时间变化；条内 `ctx.transform(1,0,k,1,c,0)`
  线性剪切逼近，条边界位移连续、曲率误差 < 0.05px，无可见条带边界）；每条只回贴
  「该条设备行与 shape 相交的列段 ± amp」。**水色/岸线/泡沫在扭曲之后走常规路径画
  一次**。`distort`（px）/`distortSpeed` 控制强度与速度；离屏/2d 不可用或相机非轴对齐
  静默跳过。
  - **离屏画布必须显式设宽高**：`document.createElement('canvas')` 缺省 300×150。曾因
    快照画布从不设尺寸，只有河道包围盒左上角 300×150 设备像素被扭（"只有上部扭"），
    其余区域回贴落空；水色随行带分带画时，带重叠处叠两层 → 每 5px 一条横线（"条纹"
    的真因）。测试桩画布要校验尺寸，否则测不出来。
  - **不要用"分带叠水色 / 逐带明暗调制"让扭曲可读**：平坦水面上的明暗带就是条纹线
    （用户三次否决）。扭曲的可读性来自河底特征（岸线、地物）被扭成 S 曲线。
- **河流纯粒子架构定案**（2026-11-24 用户裁定"去掉贴图，全部用粒子"）：水面动态
  （波纹粒子 + 闪光星点）与岸线浪花（沿岸浪花弧粒子）**全部程序化**，贴图/焦散
  平铺层与浪花 stamping 全部移除（贴图渲染分支保留为可选扩展位）；水体色彩由
  renderWaterBase 底色渐变承担。gen 脚本保留（纹理仍生成，river 预设不再引用）。
  贴图扩展分支 = 双层视差（主层匀速 + 副层反向 0.6 倍速/角偏/放大 1.4×），显式
  传 waterTexture 参数时生效。

## 4. M2 实施落点（TrailBuffer 痕迹：水滩/沙滩）

| 模块 | 改动 |
|------|------|
| TrailBuffer（新） | [TrailFXManager](file:///d:/yijian18-engine/src/rendering/fx/TrailBuffer.js)（每 ZoneFXRenderer 一份）+ TrailBuffer（每区域一张 offscreen 痕迹缓存）；`pointInShape`/`pointInPolygon` 轻量几何（渲染层自带，不反向依赖碰撞模块）；`createSurface` 可注入（测试用记录式 mock） |
| ZoneFXPresets | 新增 `waterTrail`（静水底+涟漪/脚印）/ `sandTrail`（沙色平涂底+压痕）预设；TRAIL_SCHEMA（trailMode 为 `select` 新表单类型）；coerceParams/coerceField 支持 select 收敛 |
| ZoneFXRenderer | helpers.trails 注入管理器；`stampTrailShape`（游戏侧：实体批喂单区域）/`stampTrailAt`（编辑器虚拟行走点）；dispose 同步释放痕迹缓存 |
| Scene1Terrain | `updateTrailFX(entities)`：把 `_fxShapes` 逐个喂给 stampTrailShape |
| SceneTerrainBinding | `checkTerrainCollision()` 尾部（resolveTerrains 后实体位置定稿）→ `terrain.updateTrailFX?.(scene.entities)` |
| SceneEditorUI | fx 表单新增 select 分支（痕迹样式下拉） |
| SceneEditorCanvas | `_stampTrailPreview`：李萨如轨迹虚拟行走点持续盖印，所见即消退节奏 |

### 痕迹数据流（Canvas2D）

```
实体每帧（地形碰撞解算后）：
  bbox 粗筛（未触碰区域零成本、不建缓存）→ pointInShape 命中 →
  间距门控（同一实体走出 trailSpacing 才盖下一印，原地不刷印）→
  盖印进离屏缓存（涟漪=柔心+双环 / 湿痕=偏亮椭圆 / 压痕=偏暗椭圆；
  2026-11-25 用户裁定：一律**斜 45° 椭圆**（TILT_45 倾斜 + 0.55 纵横比），不要正圆）
预设渲染每帧：
  composite = 衰减推进（墙钟降频）→ clip(shape) → drawImage 缓存回主画布
```

### 性能要点

- 缓存分辨率 0.5、单边 ≤768px（超长区域自动再降）；destination-out 只作用于
  **离屏缓存**（主画布禁用约束不适用）；衰减 8Hz 步进（≈每 3-4 帧）；
- 视口剔除使 renderShape 不被调用 → 缓存自然冻结（离屏视口不更新）；
- 缓存条目上限 32，超出淘汰最久未活动条目（突发加载/场景重载防泄漏）；
- 编辑器拖顶点改变包围盒 → 缓存原地重建（痕迹清空，语义正确）；
- trailFade 语义：线性感知的"消退时间"（每步 destination-out alpha =
  3×间隔/trailFade，trailFade 秒后剩余 ≈ e^-3）。

## 5. M3 实施落点（物体摆动 + 风联动）

| 模块 | 改动 |
|------|------|
| SwayFX（新） | [SwayFXPresets](file:///d:/yijian18-engine/src/rendering/fx/SwayFX.js) 注册表（swayGrass/swayBush/swayTree/swaySkeleton，mode 区分三档，schema 驱动编辑器表单与 coerceParams/coerceField 矫正，非法值回退 effective default 含 defaultOverrides）+ SwayFXRenderer（setWind 风态注入 / phaseFor FNV-1a 相位派生 / beginFrame 分段名额 / render 统一入口）；now 可注入（测试与暂停） |
| WeatherSystem | `getWindState()`：windX 按归一化上限 120 压到 0..1，过渡期在当前/目标天气间线性插值平滑（避免切换瞬间摆幅跳变）；每帧 update 内重算一次，渲染侧读引用零分配 |
| SceneRenderPipeline | renderWorldObjects 解析 `context.systems.weather || scene.weatherSystem` → windState 作第 4 参下发 `terrain.collectDecorations(queue, ctx, viewBounds, wind)`（缺省不传，向后兼容） |
| Scene1Terrain | 编辑器 deco/slice 透传 `sway`/`phaseKey`（对象 id 派生相位）；有 sway 的装饰物**退出地面烘焙缓存**改走 Y-sort 动态队列（`collectDecorations` 入队条件放宽为 `collide || sway`）；`_renderDecoration` 按三档分流；分段名额=视口内 segment 装饰按到视口中心距离最近 15 棵（池化候选零分配），超额整株降级 |
| EntityRenderer2D | `options.getWind` 注入风源（同 getRenderOffset 注入模式）；`entity.sway` 声明 → 脚底锚定 skew 包裹 `_renderSprite`+外观层（drawFn 传局部坐标）；EntityFactory.createProp 透传 `data.sway` |
| SceneEditorCanvas | 摆动预览共用渲染器（固定微风 strength 0.35）；`_renderDecoObject`/`_renderSliceObject` 脚底锚点（底边中心）走同一渲染实现；预览循环门控扩展 `SwayFXRenderer.sceneHasSway` |
| SceneEditorUI | deco/slice 属性面板「摆动」组：预设下拉 + schema 参数表单；`sway.` 属性分支（对齐 `fx.` 模式，等于默认值不落盘） |

### 三档实现（Canvas2D）

```
whole/bone 整株：脚底 translate + ctx.transform(1,0,-bend/h,1,0,0) 水平剪切
            （顶部偏移 bend、脚底不动，真连续形变，1 次 drawImage）
segment  分段：横切 N 条水平条带渐进偏移（底部固定、顶部 ((n-i-0.5)/n)^1.6 权重
            × bend，二次权重近似弯曲曲线）——设计稿草拟的"竖条"整体平移无法表达
            随高度弯曲，实施时修正为横条；N 次 drawImage（源矩形切片，零逐像素）
bone     骨骼：整株 skew 包裹在轻微幅度下与"顶部骨骼偏移"视觉等效（脚底不动、
            头部偏移最大），避免侵入骨架姿态系统
```

弯曲量 = `sin(t·freq·2π + phase) × (1 + gust·sin(慢速阵风)) × amplitude ×
(0.22 + 0.78×风强) × dirX` —— 无风保留 22% 基线微动（场景有生命感）；phase 由
实体/装饰物 id FNV-1a 派生，避免整片森林齐摆。

### 性能

- 整株 = 1 次 transform + 1 次 drawImage；分段 = N(≤12) 次 drawImage × 15 棵上限；
- 风态每帧 WeatherSystem.update 内计算一次，管线只传引用；名额分配池化零分配；
- 视口 20 摆动物帧耗时增量远低于 ≤2ms 预算（每物数次 drawImage，无逐像素计算）。

## 6. 性能护栏（决策评审定案）

1. 视口裁剪：包围盒外扩 64px（泡沫/星点溢出量），屏外零开销；
2. 零逐像素计算、不用 ctx.filter——全部 clip + 贴图平移 + 混合；烘焙只在首次渲染；
3. pattern 按 (ctx, variant) 缓存，CanvasPattern 不跨 ctx 缓存（兼容性优先）；
4. 验收预算：典型场景（视口 3 水区 + 20 摆动物）帧耗时增量 ≤2ms（M3 已落地，
   摆动路径每物仅数次 drawImage，实测远低于预算）；
5. 编辑器预览循环 ~30fps 且 sceneHasFX/sceneHasSway 门控；无 fx/摆动场景零循环。

## 7. 后续分期要点

- **M4 预设库（已实施，2026-11-23）**：熔岩 `lava` / 雾区 `fogZone` / 光柱 `lightBeam` /
  传送门 `portal` / 符文法阵 `rune` / 雨涟漪 `rainRipple` / 四季色温 `seasonTint`——
  预设即代码注册（`ZoneFXPresets.register`），框架零改动；烘焙纹理新增 lava 裂纹 /
  fog 雾团两个变体（`createPattern` 按 variant 路由，确定性种子 + 3×3 环绕无缝平铺）；
  零逐像素、不用 ctx.filter，光柱用 'lighter' 加法混合（destination-out 仍禁用）；
  符文刻痕为程序化径向短线（不依赖字体，weapp 安全）；雨涟漪槽位 = 频率×3 封顶 24；
  四季色温 tint 留空跟随季节调色板（spring/summer/autumn/winter）。
- **ThreeBackend GLSL 增强**：可选后置（非主路径），方案见 §8（待排期）。

## 8. GLSL 增强方案（ThreeBackend 双轨，可选后置）

> 定位：Canvas2D 伪着色器是全平台主路径；GLSL 是 **three.js 后端（PC 发布特性）下的
> 像素级增强**，不是替代。宿主约束不变——weapp/capacitor 固定 2D 后端，永远走不到
> 这条链路；WebGL 探测失败（ThreeBackend.probeWebGL）时整个 3D 后端都不可用，
> 无需在 fx 层重复兜底。

### 8.1 核心原则

1. **同一份 fx 声明两端成立**：`shape.fx = { preset, params }` 不变；预设定义扩展可选
   `glsl` 字段，Canvas2D `render` 永远保留（兜底 + 编辑器画布唯一实现）；
2. **Canvas2D 始终兜底**：预设无 glsl 实现 / shader 编译失败 / 运行时异常 → 该区域
   回落 Canvas2D 实现的单帧烘焙纹理（静态近似贴在 mesh 上），绝不出白块；
3. **一套烘焙两端复用**：Canvas2D 已有的确定性烘焙纹理（焦散/裂纹/雾团）直接作为
   THREE.CanvasTexture 上传，GLSL 采样同一张贴图——所见即所得在两端保持一致。

### 8.2 双轨分流机制

```
ZoneFXPresets.register({
  id: 'river', ...,
  render: renderRiver,                    // Canvas2D（现有，唯一编辑器实现）
  glsl: {                                 // 可选：three.js 后端增强（无则用烘焙纹理兜底）
    fragment: RIVER_FRAG,                 // fragment 源码（ShaderLib 提供）
    uniforms: { uSpeed: 'speed', ... }    // schema key → uniform 名映射（自动类型化）
    blend: 'alpha' | 'additive'           // 混合模式（映射 transparent + blending）
  }
})
```

| 分流点 | 行为 |
|---|---|
| 编辑器画布（SceneEditorCanvas） | **永远 Canvas2D**（编辑器所见 = 2D 基准；GLSL 只增强 3D 运行时） |
| 2D 后端运行时（ZoneFXRenderer） | **永远 Canvas2D**（现有路径零改动） |
| 3D 后端运行时 | ZoneFXRenderer3D 按 preset.glsl 分流：有 → ShaderMaterial；无 → Canvas2D 单帧烘焙纹理兜底；trail 类无兜底语义 → 该区域不渲染（console.warn 一次） |

### 8.3 新模块与接线

| 模块 | 职责 |
|---|---|
| [ZoneFXShaderLib.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXShaderLib.js)（新） | GLSL 源码字符串库：公共顶点着色器 + 噪声函数库（hash/valueNoise/fbm，各预设 fragment 复用）+ 每预设 fragment |
| [ZoneFXRenderer3D.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFXRenderer3D.js)（新） | 3D 区域特效管理器：shape → THREE.ShapeGeometry mesh（注册进 three 场景 `effect` 层）；params → uniforms 矫正复用 coerceParams；时间 uniform 每帧更新；dispose 释放 geometry/material/texture |
| ThreeBackend | `init` 时按需创建 ZoneFXRenderer3D（场景无 fx 时不创建，零开销）；新增 `setZoneFXShapes(shapes)` 供地形投影提交（与 Scene1Terrain._fxShapes 同源）；beginFrame/endFrame 之间 update(time) |
| 场景侧 | Scene1Terrain 已收集 `_fxShapes`——3D 场景装配时把同一份数据交给 backend（数据层天然双端共享，无第二份收集逻辑） |

### 8.4 统一 shader 契约

- **顶点着色器统一**：passthrough + 输出局部 UV（以 shape 包围盒归一化，fragment 按位置采样）；
- **uniform 命名约定**：`uTime`(float) / `uTint`(vec3，hex→rgb 归一) / `uAlpha` /
  `uSpeed` / `uScale` / `uAngleDir`(vec2，度→方向向量) / `uParams`(vec4，预设扩展槽)；
  schema → uniform 映射由 glsl.uniforms 声明，未映射的 schema 参数进 uParams；
- **WebGL1 (GLES2) 兼容**：`precision mediump float`；不用 glsl3 特性（weapp 构建虽然
  桩掉 ThreeBackend，但 shader 保持低版本写法以兼容低端 PC WebGL1）；
- **多边形形状**：ShaderMaterial 不做 shape clip——fragment 内按「包围盒归一化 UV +
  CPU 传入的 SDF（可 FlatPacked 数组）或直接用 ShapeGeometry 三角化（顶点在多边形内，
  边界像素由几何裁剪）」——采用后者（几何裁剪足够，避免 SDF 复杂度）。

### 8.5 各预设 GLSL 实现要点与收益

| 预设 | GLSL 算法 | 收益（相对 Canvas2D） | 兜底 |
|---|---|---|---|
| river / waterStill | 两层程序化焦散（value noise 干涉，uv·dir·time 流动，第二层反向 1.6×），替代贴图平移 | 像素级焦散干涉更细腻、无平铺缝 | 烘焙焦散 CanvasTexture |
| lava | fbm 噪声阈值化出连续裂纹网络（窄亮脉 + 宽暗带）+ emissive 热斑 | 裂纹真连续、尺度无限缩放 | 烘焙裂纹 CanvasTexture |
| fogZone | 2-3 层噪声雾（视差速度不同）+ 呼吸调制 | 无平铺重复感 | 烘焙雾团 CanvasTexture |
| lightBeam | 轴向衰减光带（沿倾斜轴距离衰减 + 边缘柔化）+ additive | 光柱边缘真柔化 | Canvas2D 单帧烘焙 |
| portal | 极坐标旋涡：`swirl = atan(y,x) + r·k − time·speed`，SDF 圆环 + 发光核 | 旋涡真连续螺旋 | Canvas2D 单帧烘焙 |
| rune | SDF 圆环 + 程序化刻痕（极坐标等分短线）+ 脉动 | 抗锯齿平滑（相对 canvas 笔画） | Canvas2D 单帧烘焙 |
| rainRipple | 多槽位扩散环 SDF（GPU 上环数无成本） | 环数量上限解除 | Canvas2D 单帧烘焙 |
| seasonTint | 简单色温 mix + 斜向流光带 | 收益低，可最后做 | Canvas2D 单帧烘焙 |
| waterTrail / sandTrail | 痕迹=动态累积缓冲：WebGLRenderTarget 每帧 multiply 衰减 + 盖印（等效 TrailBuffer） | 与 2D 等效的动态痕迹 | **初版 3D 下不渲染**（warn 一次），G3 再补 RTT |
| sway（M3） | 变换类非像素类：3D 侧不走 shader——装饰物 mesh 顶点动画或 Object3D 轻微倾斜（与 sin skew 等效） | — | 3D 侧暂不摆动（静态），G3 补顶点动画 |

### 8.6 性能护栏

1. 每个可见 fx 区域 = 1 个 draw call（mesh 合批不做——区域数量少、shader 各异）；
2. 屏外区域 mesh.visible=false（ThreeBackend 已有相机剔除口径可复用）；
3. uniforms 每帧只更新 uTime，其余创建时定型；纹理复用 Canvas2D 烘焙（零重复烘焙）；
4. shader 编译失败：console.warn 一次 + 永久回落烘焙纹理兜底（不逐帧重试）；
5. 验收预算沿 §6：3D 端视口 fx 区域帧耗时增量 ≤2ms（draw call 数量个位数，天然达标）。

### 8.7 分期（待排期）

| 期 | 内容 | 验收 |
|---|---|---|
| G1 | 框架打通：ShaderLib + Renderer3D + river 单预设 GLSL（2D 兜底链路同时验证） | 3D 场景河流与 2D 视觉一致且更细腻；无 glsl 预设走烘焙兜底 |
| G2 | 预设矩阵：lava/fog/beam/portal/rune/ripple/season 逐个补 glsl 字段 | 每预设 3D 端可看、编译失败回落不炸 |
| G3 | 动态类：trail RTT 累积缓冲 + sway 顶点动画 | 3D 端痕迹/摆动与 2D 等效 |

## 9. 验证

- [ZoneFX.test.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFX.test.js) 22 例：
  M1 的 13 例（注册表查询/默认值合并/defaultOverrides/数字钳制/checkbox 收敛/
  coerceField 类型矫正/自定义预设扩展位/屏外剔除/type 守卫/未知预设静默/
  river 分层断言（clip+渐变+12 椭圆+双描边）/foam 关闭/pattern 缓存/
  sceneHasFX 门控）+ M2 的 9 例（select 矫正/非 trail 预设零操作/命中盖印与
  分辨率减半/间距门控/实体脚点盖印跳过死亡/composite+墙钟降频衰减/sandTrail
  无 pattern/离屏视口冻结/缓存条目回收）。
- 全量回归 2742/2745：3 个失败均为干净 HEAD 可复现的存量问题（golden 快照 +
  FlightSystem.elevation×2），与本改动无关。
- jsdom 无 2d 上下文时痕迹缓存静默降级（水面/沙滩底照常渲染）——测试即此路径。
- [SwayFX.test.js](file:///d:/yijian18-engine/src/rendering/fx/SwayFX.test.js) 16 例（M3）：
  注册表查询/未知预设 null、getDefaults 覆盖 schema+defaultOverrides、coerceParams
  钳制与回退（effective default）、coerceField 矫正、自定义预设扩展位、phaseFor
  确定性（同 key 恒定）、sceneHasSway 门控（含隐藏图层）、整株 sin skew 断言
  （save/translate/transform 剪切系数 = -bend/h + drawFn 局部坐标）、风强调制
  （无风 22% 基线 / 半风 61% / 满风全幅 / dirX 翻转 / 非法风值收敛）、分段条带
  断言（N 次 drawImage、源矩形切分、顶部偏移最大单调递减）、分段名额 15 超额
  整株降级、beginFrame 重置、无图像源降级；WeatherSystem 风态（晴 0 / 大风 1 /
  微风 ≈0.333 / 过渡期插值）。
- M4 预设 10 例（[ZoneFX.test.js](file:///d:/yijian18-engine/src/rendering/fx/ZoneFX.test.js)
  追加「M4 预设库」分组）：七预设注册/全字段默认值/season select 收敛/数字钳制/
  分层断言（lava 底色+裂纹贴图+8 热斑+辉光双描边 / fog 贴图缺席降级与双层视差 /
  lightBeam 加法混合+每柱一渐变 / portal 核心+3 虚线旋涡环+边缘光环 / rune 12 刻痕
  不依赖字体 / rainRipple 槽位封顶 24 / seasonTint 调色板与自定义色透传）。
  **注：按用户要求本批用例未自动执行**，随时可用
  `npx vitest run src/rendering/fx/ZoneFX.test.js` 验证。
- 河流边缘软化 4 例（岸线羽化默认值 / softEdge 离屏合成断言：内容层 scale+translate+
  底色+焦散+destination-in+回贴 blit 坐标 / 离屏缺失回落普通路径 / 条目签名重建与
  上限淘汰）+ river 分层断言同步更新（stroke 2→8：浸润 3 + 湿边 3 + 泡沫 2）——
  同样未自动执行。
- 真实贴图 4 例（贴图 schema 默认值与收敛 / 水面贴图替代焦散 createPattern 收敛 1 次 /
  浪花沿岸 stamping 数量与旋转、虚线被替代 / foamPath 周界采样与 ellipse 兜底）——
  未自动执行。**2026-11-24 纯粒子裁定后同步**：waterTexture 移出 schema（默认断言
  not.toHaveProperty）、水面贴图用例改为显式传参验证可选分支、默认无贴图断言
  （无 createPattern、纯粒子 ellipse）、softEdge 内容层无焦散断言、ripple/sparkle
  粒子用例（旧分层断言加 ripples:0 隔离）。
