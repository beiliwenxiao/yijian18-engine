# 一剑十八年引擎(YiJian18-Engine) - 跨平台2D/3D ECS 游戏引擎

一剑十八年引擎(YiJian18-Engine)-跨平台 2D/3D ECS 游戏引擎。
采用 Entity-Component-System (ECS) 架构设计。
采用TareCode CN开发，使用GLM 5.3 Flash,DeepSeek 4.1 Flash,Kimi K3等模型(早期用过Kiro)
核心系统与游戏逻辑完全分离，支持 Canvas 2D 和 three.js 3D 双渲染后端，
支持魂系动作RPG游戏，并留有多人在线游戏的后续可能。

取名故事：2008年我主程的第一款游戏《铁血英雄》上线，当时在凤天工作室。
后来因为各种原因，转战电商行业，直到2026年，仍然在做电商相关的工作(小程序：值得爱生活服务)。
这中间，正好是十八年。作为一个大龄程序员(2026年45岁)，职业生涯已经见底，却无任何可以拿出手的作品。
而我曾经的同事，却有不少大神级作品。
（比如：<a href="https://goframe.org/" target="_blank">高性能Go 语言开发框架 GoFrame</a>    <a href="https://www.workerman.net" target="_blank">高性能PHP应用容器 WorkerMan</a> ）
再加上AI的方便，正好做做以前想做而没空做的项目。游戏正是其中一项。
年轻时划出一剑，转眼已经过了十八年。于是取名一剑十八年。
![闻箫工作室](example/sanguo_zhangjiao/assets/images/闻箫工作室.png)

闻箫工作室 官方QQ群:58607027

友情QQ群：独立游戏开发交流群:486982803

![游戏截图](example/sanguo_zhangjiao/assets/images/game_01.png)

![地图编辑器](editor/map_editor.png)
![地图编辑器截图](example/sanguo_zhangjiao/assets/images/editor_01.png)
![地图编辑器截图](example/sanguo_zhangjiao/assets/images/editor_02.png)
![地图编辑器截图](example/sanguo_zhangjiao/assets/images/editor_03.png)

感谢元宝！
有大量图片由元宝AI生成。

感谢以下图片来源：

图片来源：<a href="https://itch.io/profile/elie-automata" target="_blank">https://itch.io/profile/elie-automata</a>
<a href="https://elie-automata.itch.io/female-hero-free-2d-pixel-art-knight/comments" target="_blank">https://elie-automata.itch.io/female-hero-free-2d-pixel-art-knight/comments</a>

图片来源：<a href="https://opengameart.org" target="_blank">https://opengameart.org</a>

<a href="https://opengameart.org/content/2d-lost-garden-zelda-style-tiles-resized-to-32x32-with-additions" target="_blank">https://opengameart.org/content/2d-lost-garden-zelda-style-tiles-resized-to-32x32-with-additions</a>

图标来源：<a href="https://ravenmore.itch.io" target="_blank">ravenmore.itch.io</a>

> 上述示例美术资源及示例游戏的音乐资源仅用于功能演示，**不在本仓库的开源范围内**，具体见文末「开源范围声明」。



## ✨ v0.0.6 更新亮点

- **属性与战斗体系**：力量/敏捷等六项核心属性合并重做、武力与力敏比例、怒气替代法力与技能四档分级、护甲承伤乘区与 T4 终结技，配套存档属性迁移。
- **俘虏与武将闭环**：骑砍式俘虏系统（押送/赎金/换旗/俘虏图鉴）、武将角色化与全场景切控、军团兵力口径统一。
- **军团指挥**：亲卫队编组与姿态、右键长按轮盘/手柄改键/触屏选点、NPC 百人大队编制与寻路站位优化；S02 营地选址与围剿两阶段流程。
- **装备与背包**：全队共用背包、装备拖拽与切将刷新、生活工具限定生活槽与拾取自动装备（含装备后视觉上身、武器手持/背挂/腰挂）。
- **骨骼动画与角色**：动作×方向 7 形态、形态级/动作级 z 遮挡、骨骼编辑器剪辑列表与曲线/约束工具、统一骨骼头像（HUD/对话/旁白取景分级）、新默认玩家外观 player-girl-002。
- **任务叙述与存档**：任务条件目标表达式与接取前置、任务链引导校验、开场对话拆段与对话历史精简、存档导入/导出迁移及存档膨胀/卡顿修复。
- **界面与跨平台**：怒气/体力条与 Boss 状态 HUD 改版、军团/俘虏/任务面板与移动端触屏入口、菜单方向键输入修复；Canvas 2D / three.js 3D 双渲染后端。
- **军需与战报（12 月）**：军功体系（战斗结算 / 账本 / 兑换 / 战旗实物）、统一战报与历史战报、军阵池化战斗与旗手 / 主将大旗 / 围城状态机、营地蓝图与 8 种营型（斜 45° 2.5D 栅栏环）、据点与路径独立编辑器与地点统一模型。
- **版本工程**：版本号唯一来源统一为 `package.json`，HTML 构建期注入、README 由同步脚本维护。

## 📜 历史版本亮点

### v0.0.5 更新亮点

- **骨骼动画升级**：动作×方向抽象（动作主键 + 方向次键），支持骨骼剪辑与整帧序列双实现；新增骨骼编辑器，可视化装配、方向覆盖提示与批量方向图导入。
- **装备上身视觉**：武器手持/背挂/腰挂、防具槽位、装备部件图与一键对位脚本，换装下一帧自动生效。
- **军团指挥**：亲卫队编组/姿态/语义化右键指令、命令达成倒计时；S02 救援与围剿战全流程。
- **剧情与任务工作台**：任务、剧情线、教程、对话、状态事务编辑器，策划数据驱动编排。
- **世界地图**：九宫格流式加载、大地图/中地图、军团与路线标记。
- **战斗与生活动作**：受击 hurt、格挡姿势、坐下/躺下（Z/X）与起身过渡；坐躺姿势会同步改变贴地椭圆阴影与营火长影宽度。
- **跨平台**：Canvas 2D / three.js 3D 双渲染后端，PC、手柄与 Android 触屏输入。

### v0.0.4 更新亮点

- **任务系统重构**：事件日志（EventJournal）全局 eventId 与幂等边界、任务图（TaskGraphSystem）实例/节点/并行分支、TaskGraphEditor 与任务工作台（目标种类登记与下拉、对话/教程内嵌、剧情线平级页面）。
- **任务引导**：任务目标 `mapTargets` 驱动世界信标与小地图标记，信标按场景过滤并支持粒子引导。
- **军队与战斗操作**：类 RTS 军队操作栏（武将/全军/左中右前后军与五档指令）在 PC、手柄与 Android 打通；手柄辅助瞄准、Android 扇形瞄准与任务点触控触发。
- **生存玩法**：灵魂状态自由移动与篝火复活倒计时、Y 键蓄力弹跳（左摇杆控制落点）、庇护所过夜与狼群追逐流程、篝火重复添柴与烤肉/制皮计时动画、天气随时间渐变与区域暂停。
- **场景与编辑器**：场景物体预览改用稳定资源图、碰撞椭圆可调、编辑器拆分为多页面并新增行为编辑器、图层联动与交互范围可编辑、加载进度与卡顿优化、SVG 转 PNG。
- **教学与工程**：教学高亮首次触发自动熄灭并随存档持久化；平台核心抽离、权威 RNG 注入、JavaScript 审计与例外治理、`game.project.json` 分片与测试清理。

### v0.0.3 更新亮点

- **新策划案内容重做**：按新策划案重构数据驱动序章与多场景内容，删除旧兼容场景并按新章节重排任务链。
- **P4.5 载具、运输和攻城**：实现载具、运输与攻城玩法并完成配套重构。
- **场景与资源补全**：补充草药、枯木、斧头等资源图与场景说明图，方便后续替换正式美术。
- **工程整理**：拆分过大文件、优化数据驱动序章与配置结构、恢复原有视窗效果。

### v0.0.2 更新亮点

- **存档与登录**：登录页（继续游戏/新建游戏/读档/手动存档）、3 栏位轮换自动存档、新建角色昵称与性别独立弹窗、Android 登录页、存档缩略图与漂浮提示。
- **数据化与编辑器**：6 幕剧情数据化、对话编辑器、场景编辑器资源库与图集切片管理、多边形节点编辑、特效多边形与地形可落脚选项、面板编辑器选框多选。
- **操作与输入**：360box 手柄接入与布局优化（轻按 Y 跳跃/移动跳跃、左摇杆只管移动、LB 暂停）、手柄技能虚线、PC 操作自动切换。
- **界面与系统**：属性/装备/背包合并为背包面板、拾取物品序列弹窗、成长与天赋盘、背包置顶与等比缩放。
- **跨平台与工程**：微信小游戏、Android 打包、Electron 壳、引擎模块化升级与多系统成长、`BaseGameScene` 重构。

### v0.0.1 更新亮点

- **初始版本**：ECS 架构与基础引擎系统、地图编辑器重构与数据化/网络化架构文档、示例《三国张角传》序章基础流程。

## 🎮 立即开始

### 快速启动

1. 克隆项目
当前可用版本是v0.0.6
   ```bash
   git clone -b v0.0.6 --single-branch --depth 1 https://gitee.com/coderaaa/yijian18-engine.git

   或 
   
   git clone -b v0.0.6 --single-branch --depth 1 https://github.com/beiliwenxiao/yijian18-engine.git

   cd yijian18-engine
   ```

2. 安装依赖
   ```bash
   npm install
   ```

3. 启动开发服务器
   ```bash
   npm run dev
   ```

4. 打开浏览器访问示例项目
   ```
   http://localhost:3000/example/sanguo_zhangjiao/index.html
   ```

### 运行 Demo 项目

三国张角序章 Demo 位于 `example/sanguo_zhangjiao/` 目录。

**方式一：Vite 开发服务器（推荐）**

```bash
npm run dev
```

然后访问：`http://localhost:3000/example/sanguo_zhangjiao/index.html`

**方式二：直接打开文件**

直接在浏览器中打开 `example/sanguo_zhangjiao/index.html`（部分功能可能受限于跨域策略）

### 渲染后端说明

- **正式示例** `example/sanguo_zhangjiao/index.html`（数据驱动剧情场景）固定使用 **Canvas 2D**，不经过 `GameEngine`，URL 的 `mode` 参数不生效。
- `?mode=2d|3d|auto` 仅适用于基于 `GameEngine` 的旧引擎演示壳与 3D 实验示例 `example/sanguo_zhangjiao_3d/`（three.js 后端目前为基础示例，`auto` 在 WebGL 可用时优先 3D）。
- 两条入口栈的边界见 `domain-model/10-engine.kernel.md`。

### 网络层说明

当前 `src/network/` 仅提供 `MockWebSocket` 与客户端接口预留（`GameEngine` 中网络管理器初始化默认跳过），真实 WebSocket 服务端与联机玩法尚未实现；单机流程不依赖网络。

### 建议开启浏览器硬件加速

1. 地址栏输入 `chrome://settings/system`
2. 打开「**使用硬件加速模式（如果可用）**」（Use graphics acceleration when available）
3. 按提示**重启 Chrome**（必须重启才生效）
4. 回到 `chrome://gpu` 复查：应变为 `Hardware accelerated`

## 📖 项目介绍

本项目是一个通用的 HTML5 游戏引擎框架，采用 ECS 架构设计，核心系统与游戏逻辑分离。

### 引擎特性

- **ECS 架构**：Entity-Component-System 高性能游戏架构
- **模块化设计**：核心系统与业务逻辑完全分离
- **双渲染后端**：支持 Canvas 2D 和 three.js 3D 渲染
- **可扩展性**：易于添加新系统和组件

### 示例项目

`example/sanguo_zhangjiao/` 是基于本引擎开发的完整游戏示例
![游戏预览](example/sanguo_zhangjiao/assets/images/003.png)

## 🏗️ 项目结构

```
.
├── src/                       # 引擎框架（核心）
│   ├── core/                  # 核心引擎
│   │   ├── GameEngine.js      # 游戏引擎
│   │   ├── InputManager.js    # 输入管理
│   │   ├── SceneManager.js    # 场景管理
│   │   ├── AssetManager.js    # 资源管理
│   │   ├── AudioManager.js    # 音频管理
│   │   ├── GameLoader.js      # 数据驱动装配器
│   │   ├── Blackboard.js      # 全局变量黑板
│   │   ├── WorldStreamingManager.js # 九宫格流式加载
│   │   ├── LoadedChunk.js     # 地图块管理
│   │   ├── Registry.js        # 通用定义注册表
│   │   ├── RNG.js             # 可注入种子随机数
│   │   ├── PerformanceMonitor.js
│   │   ├── ObjectPool.js      # 对象池
│   │   └── ...
│   ├── animation/             # 骨骼/整帧动画映射与动作×方向解析
│   ├── platform/              # 平台适配（Android 触屏、微信小游戏）
│   ├── ecs/                   # ECS 架构
│   │   ├── Entity.js
│   │   ├── Component.js
│   │   ├── EntityFactory.js
│   │   └── components/        # 组件定义
│   ├── systems/               # 游戏系统
│   │   ├── CombatSystem.js
│   │   ├── MovementSystem.js
│   │   ├── EquipmentSystem.js
│   │   ├── DialogueSystem.js
│   │   ├── TriggerSystem.js   # 触发器系统（数据驱动事件）
│   │   ├── ExpressionEngine.js # DSL 条件求值
│   │   ├── TriggerActions.js  # 动作注册表
│   │   ├── VehicleSystem.js   # 载具驾乘系统
│   │   ├── TutorialSystem.js
│   │   ├── QuestSystem.js
│   │   ├── resolvers/         # 纯函数结算器
│   │   │   ├── CombatResolver.js
│   │   │   ├── LootResolver.js
│   │   │   └── QuestResolver.js
│   │   └── ...（30+ 系统）
│   ├── rendering/             # 渲染系统
│   │   ├── backends/          # 双渲染后端
│   │   │   ├── Canvas2DBackend.js
│   │   │   ├── ThreeBackend.js
│   │   │   └── ...
│   │   ├── Camera.js
│   │   ├── ShapeRenderer.js   # 统一形状渲染器
│   │   ├── WorldTerrainRenderer.js # 全局地形渲染（空间索引）
│   │   ├── RenderSystem.js
│   │   ├── ParticleSystem.js
│   │   └── ...
│   ├── ui/                    # UI 组件
│   │   ├── DialogueBox.js
│   │   ├── InventoryPanel.js
│   │   ├── PlayerInfoPanel.js
│   │   ├── DebugPanel.js      # 调试面板
│   │   ├── PanelLayoutLoader.js # 面板布局加载器
│   │   ├── UILayoutLoader.js  # UI 布局加载器
│   │   ├── SkillTreePanel.js
│   │   └── ...（25+ 组件）
│   ├── scenes/                # 通用场景
│   │   ├── LoginScene.js
│   │   ├── CharacterScene.js
│   │   └── GameScene.js
│   ├── data/                  # 数据层
│   └── network/               # 网络通信
│       ├── NetworkManager.js
│       ├── WebSocketClient.js
│       └── MockWebSocket.js
├── editor/                    # 地图/UI/面板编辑器
│   ├── index.html             # 编辑器入口
│   ├── SceneEditor.js         # 场景编辑器主入口
│   ├── SceneEditorUI.js       # UI 模块
│   ├── SceneEditorCanvas.js   # 渲染模块
│   ├── SceneEditorInteraction.js # 交互模块
│   ├── PanelEditor.js         # 面板编辑器（新）
│   ├── UIEditor.js            # UI 布局编辑器
│   ├── TriggerEditor.js       # 事件/触发器编辑器
│   ├── DialogueGraphEditor.js # 对话图编辑器
│   ├── QuestEditor.js         # 任务编辑器
│   ├── SkeletonEditor.js      # 骨骼/动画编辑器
│   ├── WorldLogicEditor.js    # 剧情线/世界逻辑编辑器
│   ├── TutorialEditorPanel.js # 教程编辑器
│   ├── StateTransactionEditor.js # 状态事务编辑器
│   ├── LibraryEditor.js       # 内容库编辑器
│   ├── WorldMapEditor.js      # 世界地图编辑器
│   └── config/                # 编辑器配置
├── example/                   # 示例项目
│   └── sanguo_zhangjiao/      # 三国张角序章
│       ├── index.html         # 入口文件
│       ├── assets/            # 资源文件
│       ├── scenes/            # 场景（数据驱动）
│       ├── config/            # 运行时配置
│       │   ├── PanelLayout.json    # 面板布局
│       │   ├── UILayout.desktop.json
│       │   └── UILayout.mobile.json
│       ├── game.project.json  # 工程数据源（触发器/对话/任务/库）
│       ├── project/           # 内容库/任务/对话/触发器/军队定义
│       ├── data/              # 剧情数据
│       └── entities/          # 实体定义
├── test/                      # 测试文件
├── docs/                      # 项目文档
└── package.json
```

## 🎯 核心系统

### 引擎核心

| 系统 | 说明 |
|------|------|
| GameEngine | 游戏引擎核心，管理游戏循环 |
| InputManager | 统一输入处理（键盘、鼠标、触摸） |
| SceneManager | 场景管理与切换 |
| AssetManager | 资源加载与管理 |
| AudioManager | 音频播放与管理 |
| GameLoader | 数据驱动装配器（读 game.project.json 装配所有系统） |
| Blackboard | 全局变量黑板（触发器/条件的状态容器） |
| WorldStreamingManager | 九宫格流式加载管理器 |
| LoadedChunk | 地图块实例化/状态持久化 |
| Registry | 通用定义注册表（NPC/敌人/物品/装备等） |
| PerformanceMonitor | 性能监控 |
| ObjectPool | 对象池，减少 GC 压力 |

### 游戏系统

| 系统 | 说明 |
|------|------|
| TriggerSystem | 触发器系统（数据驱动：条件→动作，支持启用/停用） |
| ExpressionEngine | DSL 条件求值（JSON 表达式） |
| CombatSystem | 战斗系统 |
| MovementSystem | 移动系统 |
| EquipmentSystem | 装备系统 |
| DialogueSystem | 对话系统 |
| VehicleSystem | 载具驾乘系统（上下车/席位/intent路由） |
| TutorialSystem | 教程系统 |
| QuestSystem | 任务系统 |
| ClassSystem | 职业系统 |
| SkillTreeSystem | 技能树系统 |
| ShopSystem | 商店系统 |
| AISystem | AI 行为系统 |
| ... | 更多系统（30+） |

### 渲染系统

| 系统 | 说明 |
|------|------|
| RenderSystem | 渲染系统（视锥剔除、批量渲染） |
| Canvas2DBackend | Canvas 2D 渲染后端 |
| ThreeBackend | three.js 3D 渲染后端 |
| ShapeRenderer | 统一形状渲染器（5种形状 + 5种填充 + 边缘淡化） |
| WorldTerrainRenderer | 全局地形渲染（空间网格索引 + 视口裁剪） |
| ParticleSystem | 粒子系统 |
| CombatEffects | 战斗特效 |
| SkillEffects | 技能特效 |

### UI 组件

| 组件 | 说明 |
|------|------|
| DialogueBox | 对话框 |
| InventoryPanel | 背包面板（数据驱动布局） |
| PlayerInfoPanel | 属性/装备面板（数据驱动布局） |
| BottomControlBar | 底部控制栏（血球/蓝球/技能槽，已原子化拆分） |
| DebugPanel | 调试面板（帧率/属性/敌人/触发器/跳转） |
| PanelLayoutLoader | 面板布局加载器（读 PanelLayout.json） |
| UILayoutLoader | UI 布局加载器（读 UILayout.json） |
| SkillTreePanel | 技能树面板 |
| ShopPanel | 商店面板 |
| ... | 更多组件 |

## 🎮 控制方式

### 键盘

| 按键 | 功能 |
|------|------|
| W/A/S/D 或 方向键 | 移动 |
| 空格 | 跳跃（按住大跳 / 滞空再按二段跳） |
| Z | 坐下 / 起身 |
| X | 躺下 / 起身 |
| 鼠标左键 | 攻击 |
| 鼠标右键 | 移动 / 选择目标 |
| E | 拾取 / 交互 |
| Q | 格挡 |
| R | 闪避 |
| Ctrl | 轻功瞄准 |
| Shift | 投掷瞄准 |
| 1 / 2 | 红瓶 / 蓝瓶 |
| 3-7 | 技能 / 回血 / 打坐 |
| B | 背包 |
| F | 亲卫队面板 |
| M | 大地图 |
| Esc | 系统设置 |
| `（反引号） | 切换调试面板 |

### 鼠标

- 左键点击物品：拾取
- 左键点击空白：攻击
- 右键点击：移动到目标位置

### 手柄 / 触屏

- 手柄：左摇杆移动、RT 攻击、RB 技能、LT 格挡、B 投掷、Y 跳跃/长按轻功、LB 技能轮盘、Start 系统菜单、LS 亲卫队。
- 触屏：左侧虚拟摇杆 + 右侧动作按钮 + 底部快捷栏；HUD 布局可在 UI 编辑器中调整。

## 🐞 调试面板

按 **`** 键（反引号，键盘左上角）打开/关闭调试面板。

调试面板显示：
- **FPS**：实时帧率
- **玩家位置**：世界坐标 X, Y
- **当前幕**：幕数 + 标题
- **玩家属性**：HP/MP/攻击/防御/速度/等级
- **敌人情况**：当前存活敌人数
- **触发器状态**：总计/待触发/最近触发的触发器 ID

调试面板操作：
- **上一事件 / 下一事件**：浏览待触发的触发器列表
- **执行事件**：强制触发当前选中的触发器
- **跳过事件**：标记当前触发器为已触发（跳过）
- **跳转到指定幕**：下拉选择 1-6 幕，立即切换

也可通过触发器动作 `toggleDebug` 在编辑器中配置自动开启。

## 🗺️ 编辑器

编辑器位于 `editor/` 目录，通过 `http://localhost:3000/editor/` 访问（先进入游戏列表选择工程）。

### 编辑器页面

| 分组 | 页面 | 功能 |
|------|------|------|
| 场景世界 | 场景 | 地图绘制、形状/图集/装饰物/逻辑对象、多图层、事件触发器、行为编辑器 |
| 场景世界 | 大地图 | 大地图网格分配场景、军团/路线/缩略图 |
| 剧情创作 | 任务 | 任务步骤、目标、奖励与条件编排 |
| 剧情创作 | 剧情 | 剧情线总览与章节编排 |
| 剧情创作 | 教程 | 新手引导步骤与提示 |
| 剧情创作 | 对话 | 对话节点图（分支/条件/动作） |
| 剧情创作 | 状态事务 | 剧情事实/状态变更的可视化编辑 |
| 资产系统 | UI | PC / Android UI 布局与按键提示 |
| 资产系统 | 面板 | 背包/属性/亲卫队等面板内部部件 |
| 资产系统 | 内容库 | 玩家/NPC/敌人/物品/装备/技能/军队等定义 |
| 资产系统 | 系统 | 游戏加载页、系统配置 |
| 资产系统 | 骨骼 | 骨骼装配、动作×方向剪辑、方向覆盖与序列帧 |

### 面板编辑器（新）

可视化编辑游戏 UI 面板的内部组成部件：

- 每个面板是一个 **Tab**（可新增/修改/删除）
- 面板内每个部件（标题/装备槽/属性行/物品格子/按钮/滚动条等）都可以：
  - 拖拽调整位置
  - 缩放手柄调整大小
  - 右侧属性面板修改名称、颜色、字体等
- 面板边缘可拖拽调整面板整体大小
- 保存到 `config/PanelLayout.json`，游戏运行时自动读取

支持的部件类型：文本、分隔线、按钮、装备槽、物品格子、属性行、滚动条、图标、进度条、图片。

### 事件编辑器（触发器）

数据驱动的游戏流程控制：

- **触发器结构**：`when`（事件类型）→ `if`（条件）→ `do`（动作序列）
- **事件类型**：sceneEnter / kill / dialogueEnd / itemPickup / equipItem / classSelected / waveCleared / timer / sceneComplete 等
- **动作类型**：setVar / showTip / startDialogue / giveReward / heal / promptSwitch / spawnGroup / toggleDebug 等
- **启用/停用**：每个触发器可单独启用或停用，方便调试测试不同效果
- 所有幕切换都通过触发器 `promptSwitch` 动作实现（按 N 键确认切幕）

### 场景编辑器增强

- **全选/复制/粘贴**：工具栏按钮（避免浏览器热键冲突）
- **全局图集共享**：所有场景自动可用全部图集资源
- **通用场景渲染**：任何幕（Act1-6）在编辑器中创建场景后，游戏自动加载渲染

## 🌍 大地图流式系统

支持无缝大地图（九宫格流式加载）：

- **WorldStreamingManager**：玩家周围 3×3 格加载，远离 >2 格卸载
- **LoadedChunk**：管理每个地图块的实体/状态，支持持久化（回头怪不复活）
- **WorldTerrainRenderer**：全局地形按视口裁剪渲染，空间网格索引加速
- **世界坐标统一**：相机/实体/碰撞全部使用世界坐标

## 📚 文档

- [快速启动指南](docs/QUICK_START_ECS.md)
- [游戏核心架构](docs/GAME_CORE_ARCHITECTURE.md)
- [ECS 快速入门](docs/QUICK_START_ECS.md)
- [引擎特性](docs/ENGINE_FEATURES.md)
- [性能优化指南](docs/PERFORMANCE_OPTIMIZATION_GUIDE.md)
- [故障排除](docs/TROUBLESHOOTING.md)

## 🔧 开发

### 环境要求

- Node.js 14+
- npm 或 yarn

### 常用命令

```bash
npm install          # 安装依赖
npm run dev          # 启动 Vite 开发服务器
npm run build        # 构建生产版本
npm test             # 运行单元测试（Vitest）
```

### 代码规范

- 使用 ES6+ 语法
- 类名使用 PascalCase
- 方法和变量使用 camelCase
- 常量使用 UPPER_SNAKE_CASE
- 遵循 ECS 架构

## 🚀 性能

### 目标

- FPS: 60（稳定）
- 实体数量: 100+
- 内存使用: < 100MB

### 优化措施

- 视锥剔除：只渲染可见实体
- 对象池：减少 GC 压力
- 批量渲染：提高渲染效率
- 离屏 Canvas：缓存静态内容

## 🤝 贡献

欢迎贡献代码！

1. Fork 项目
2. 创建特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 开启 Pull Request

## 📄 许可证

本项目采用 MIT 许可证 - 查看 [LICENSE](LICENSE) 文件了解详情。

### 开源范围声明

- 本仓库以 MIT 许可证开源的内容包括：引擎框架源代码（`src/`）、编辑器源代码（`editor/`）、示例工程的数据与配置（`example/sanguo_zhangjiao/` 下的 JSON、JS 逻辑、配置与脚本）、文档与工具脚本。
- **示例游戏《三国张角传》的美术资源（图片、骨骼贴图、UI 素材、图标、地图/背景图等）和音乐资源（背景音乐、音效等）不在开源范围内**，版权归闻箫工作室或各自原作者所有，仅随示例用于功能演示，不得直接提取用于商业项目。
- 示例中使用的第三方素材（见文首「感谢以下图片来源」）遵循其原始发布页的授权条款；商用前请自行联系原作者获取授权或替换为自有资源。
- 如需将本引擎用于自己的项目，请替换示例中的美术与音乐资源，或自行取得相应授权；引擎代码本身不受此限制。

### 使用的技术

- HTML5 Canvas / three.js - 游戏渲染
- ES6+ JavaScript - 现代 JavaScript
- ECS 架构 - 高性能游戏架构
- Vite - 构建工具
- Vitest - 单元测试框架
- WebSocket - 多人在线通信

---

项目状态: 活跃开发中
当前版本: 0.0.6
开源范围: 引擎代码与示例数据；示例游戏的美术资源、音乐资源不在开源范围内
