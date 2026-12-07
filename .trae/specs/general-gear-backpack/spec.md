# 将领装备与背包优化（生活装备栏位 + 将领独立背包）

> 状态：M1~M4 已实施（2026-12-08，M4 拖拽互传含鼠标、触屏与手柄，见 §7）
> 来源：用户两项诉求——①破旧斧头/旧剥皮刀未装备却显示背挂/腰挂，观感奇怪；
> ②装备栏与背包操作/UI 更合理，将领要有自己的背包栏位。
> 用户裁定：工具未装备时不展示；装备新增剥皮/伐木/采矿/钓鱼 4 个生活栏位；
> 将领采用独立背包结构。

## 0. 现状勘察（实证）

| 项 | 现状 | 落点 |
|----|------|------|
| 工具显示 | `collectInventoryWeaponKeys` 不区分 tool，背包工具计入 `ownedKeys` → 未装备也背挂（axe）/腰挂（skinningKnife）；战斗自动上手 `bagKeys` 含工具（主手空进战斗会拔出斧头/剥皮刀） | [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js#L84-L94) `WEAPON_CARRY` |
| 工具装备 | `subType: tool` 可装 mainhand（validTypes 含 'tool'），提供攻击词条与外观 | [EquipmentComponent.js](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js#L154-L170) |
| 工具使用 | 持有即可用：`_findTool` 查找顺序 主手 → 背包；采集临时手持 `_handToolOverride`（不装备也有功能） | [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js#L360-L368) |
| 将领实体 | 张角走 `createPlayer` 创建，**已自带 inventory(24)/equipment 组件**；亲卫士兵走 `createEnemy`，无 inventory（不涉及本需求——背包面板只选将领） | [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L1744-L1760) `_ensureZhangjiaoEntity` |
| 将领装备 | 选中将领（CompanionListPanel 将领层 → `selectCompanion`）穿装备：物品从 **actor（主角）背包**扣、`targetId` 注入穿到将领；卸下回 **actor 背包** | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js#L337-L345) `_forwardIntent`、[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L589-L594) `_resolveEquipTarget` |
| 将领背包 | **无**——背包区永远显示主角背包（`inventoryContent.setEntity(主角)`），将领个人物品无处安放 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js#L121-L129) `setEntity` |
| 转移命令 | `item.transfer` 已有，`_resolveInventory` 支持 `${entityId}:inventory` 解析任意实体背包 | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L727-L768)、[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L2720-L2733) |

**关键缺口**：物品命令（equip/use/drop/repair）的扣减源固定 = actor 的背包。
将领独立背包后，「在将领背包页点装备」会去主角背包找 itemId → `itemMissing`。
这是模块 2 的核心改动点。

## 1. 总规则（一句话口径）

- **物品进出始终作用于「背包区当前显示的背包」**（选中将领 = 将领背包，未选中 = 主角背包）；
- **装备穿脱作用于「左侧展示的角色」**（选中将领穿装备穿到将领身上）；
- **工具是生活装备**：进对应生活槽，不再占主手；未装备不显示，装备后按武器收纳位显示。

## 2. 模块 M1：生活装备栏位（4 槽）+ 工具显示收敛

### 2.1 装备槽扩展

`EquipmentComponent.slots` 新增 4 槽（追加，不重排既有槽位）：

| 槽位 key | 生活技能 | 对应 toolType | 收纳显示位（沿用骨架既有槽） |
|----------|----------|---------------|------------------------------|
| `skinning` | 剥皮 | `skinningKnife` | 腰挂（weapon-skinningKnife-waist） |
| `logging` | 伐木 | `axe` | 背挂（weapon-axe-back） |
| `mining` | 采矿 | `pickaxe` | 背挂（新增骨架槽时生效，缺槽=隐藏，零回归语义） |
| `fishing` | 钓鱼 | `fishingRod`（物品定义后续补） | 预留 |

- `isValidEquipmentForSlot`：4 个生活槽仅收 `subType === 'tool'` 且 toolType 匹配；
  **mainhand 的 validTypes 移除 `'tool'`**（工具不再占主手——决策点 D1）。
- `SceneEquipmentFlow.resolveSlot`：`subType === 'tool'` 按 toolType → 生活槽映射解析，
  映射表缺失的 toolType（如 shovel）回退原逻辑（不装备，背包持有即可用）。
- 存档零回归：`exportRuntimeState`/`loadEquipment` 遍历 `slots` 键自动覆盖新槽；
  旧存档无新槽键 = null；旧档 mainhand 上已装的工具照常加载（有效显示+功能），
  卸下后只能装回对应生活槽。

### 2.2 显示收敛（用户裁定第①半）

| 行为 | 改动 | 落点 |
|------|------|------|
| 未装备不显示 | `collectInventoryWeaponKeys` 跳过 `subType === 'tool'` → 背包工具不进 bagKeys/ownedKeys，不再背挂/腰挂；战斗自动上手不再拔工具 | PlayerSkeletonStateMapper `collectInventoryWeaponKeys` |
| 装备后显示 | `resolveWeaponInventory` 把 4 个生活槽装备的 weaponKey 计入 `ownedKeys`（未持握挂收纳位，与已装备主手同语义） | PlayerSkeletonStateMapper `resolveWeaponInventory` |
| 采集临时手持 | 不变：`_handToolOverride` 采集开始设置、结束清除（未装备也显示手持） | GatheringSystem（零改动） |
| 采集工具查找 | `_findTool` 顺序调整为：对应生活槽 → 主手 → 背包（生活槽优先） | GatheringSystem `_findTool` |

### 2.3 生活槽属性（决策点 D2/D3）

- **D2 战斗属性**：推荐生活槽装备的 `stats`（如旧剥皮刀 attack+5）**不计入** bonusStats
  （`recalculateBonusStats` 跳过 4 个生活槽）——生活槽 = 功能 + 外观，避免白嫖战斗属性；
  tooltip 属性展示不变（只展示不生效需 tooltip 标注「生活装备：不提供战斗加成」）。
- **D3 采集速度**：本版生活槽不提供额外采集加速（持有/装备功能一致，装备收益 = 外观 +
  随身栏位）；后续如需「装备工具采集更快」走物品 gatherBonus 词条扩展，不在本版。

### 2.4 UI：装备栏分组

- PlayerInfoPanel 装备槽布局新增「生活装备」分组行（4 格：剥皮/伐木/采矿/钓鱼），
  与既有 3 列战斗装备网格并排；`equipSlotPositions` 注册新槽位（命中/手柄导航/tooltip 复用既有链）。
- PanelLayout 兼容：UI 编辑器未配置生活槽部件时回退运行时默认布局（既有部件零回归）。
- 分组标题「战斗装备 / 生活装备」文本部件（自定义 text 部件可覆盖）。

## 3. 模块 M2：将领独立背包

### 3.1 UI 跟随

- `BackpackPanel._applyDisplayEntity`：同步 `inventoryContent.setEntity(展示实体)`——
  选中将领 = 将领背包，未选中 = 主角背包；将领无 inventory 组件时回主角背包兜底。
- 归属标识：背包区标题动态化「XX 的背包」（NameComponent/实体 name；槽位计数照旧）。

### 3.2 扣减源与回填归属（核心）

- **意图注入**：`BackpackPanel._forwardIntent` 对 `item.equip/use/drop/repair` 注入
  `inventoryId`（背包区当前实体的 `${id}:inventory`；主角/未注入时不带 = 既有行为零回归）。
- **命令侧**：`ItemLifecycleService` 的 `_prepareEquip/_prepareUse/_prepareDrop` 支持
  `payload.inventoryId` 经 `resolveInventory` 解析扣减源，未注入/解析失败回 actor 背包。
- **卸下归属**：`_prepareUnequip` 回填目标改为「装备归属者（target）的背包优先，
  无 inventory 组件回 actor 背包兜底」——将领装备卸下回将领背包，容量不足走既有
  `inventoryFull` 反馈。
- 附身期间 actor = 张角：inventoryId 与 actor 同实体，规则自洽无需特判。

### 3.3 转移流转

- 物品操作菜单（BackpackPanel `_getMenuActions`）新增「转移」动作：
  - 主角背包区：转移给 → 已入编将领列表（多将领时子选，本期单将领直传）；
  - 将领背包区：转移给 → 主角。
  - 走既有 `item.transfer`（sourceId = 当前背包 id，targetId = 对方背包 id），
    容量不足 `cargoCapacityFull` 反馈照旧。
- 装备将领两条路都通：①物品转移进将领背包后在将领页点装备（从将领背包扣）；
  ②主角背包直接点装备（targetId 注入，从主角背包扣）。

### 3.4 存档与重建（勘察点）

- 将领（createPlayer 链）inventory 出档：复用角色组件既有序列化链路；
  **待勘察**：读档后附身实体/入编武将的 inventory 是否已随 storyState/实体快照恢复，
  缺口在 `_spawnCompanionMember` 蓝图重建链补 `inventory` 序列化（蓝图扩展）。
- 实施里程碑内先勘察再补链，不预设结论。

## 4. 里程碑拆分

| 里程碑 | 内容 | 验收 |
|--------|------|------|
| M1 | 2.1 槽位扩展 + 2.2 显示收敛 + 2.4 装备栏分组 | 未装备工具不显示；装备生活槽显示收纳位；采集功能不回归 |
| M2 | 3.1~3.4 将领独立背包 | 选中将领显示其背包；物品进出/卸下归属正确；转移可用 |
| M3 | 6.2~6.4 将领随身背包 | 所有将领都有装备栏与 8 格随身背包；随身包与主角背包同屏、可拖拽互传；物品去向符合 D7 |

依赖顺序：M1 先行（槽位结构是 M2 装备 UI 的地基），完成并验证后再进 M2。

## 5. 决策点记录

| # | 决策 | 取值 | 理由 |
|---|------|------|------|
| D1 | mainhand 是否仍收工具 | 不收（工具进对应生活槽） | 用户裁定「工具=生活装备放生活栏位」；主手回归纯战斗 |
| D2 | 生活槽 stats 是否计入战斗加成 | 不计入（推荐） | 生活槽 = 功能+外观，防白嫖战斗属性；tooltip 标注 |
| D3 | 生活槽采集加速 | 本版不加成（推荐） | 持有即可用语义不变，装备收益 = 外观+栏位；加速走后续词条 |
| D4 | 扣减源规则 | 背包区显示谁就从谁扣 | 一条规则覆盖装备/使用/丢弃/修复，UI 无需区分场景 |
| D5 | 随身背包与主角背包的关系 | 主角背包为中转站，随身包可双向转移 | 用户裁定；参考火焰纹章「随身格 + 共用仓库」 |
| D6 | 选中将领后的背包区 | 同屏上下：随身包在上、主角背包在下 | 用户裁定 |
| D7 | 卸下 / 阵亡 / 离队时的物品去向 | 自动回主角背包并提示，不丢失 | 用户裁定 |
| D8 | 拖拽语义 | 按住拖动；松开时命中格子按格位处理，未命中格子按背包区域处理 | 用户裁定（方案二 + 区域兜底） |
| D9 | 装备栏联动 | 物品拖到装备槽即装备，已装备物品拖到背包即卸下 | 用户裁定 |
| D10 | 拖拽转移数量 | 整组转移 | 用户裁定 |
| D11 | 安卓触屏 | 与鼠标同语义：按住拖动、松开落下 | 用户裁定 |
| D12 | 手柄 | 不做拖拽，设计「抓取模式」操作 | 用户要求先出设计（§7.3） |

## 6. 模块 M3：将领随身背包（2026-12-07 第三轮，待执行）

> 来源：用户反馈「其他将领的背包并没有出现」，并要求参考其他游戏的背包方案、
> 明确将领 8 格背包与主角背包的关系。可参考的做法：

| 游戏 | 做法 | 可借鉴的点 |
|------|------|-----------|
| 火焰纹章 | 每人随身 5 格，全队共用一个仓库 | 随身有限、仓库充足 |
| 战场兄弟 | 每个佣兵有装备位和少量随身格，队伍共用一个仓库 | 战斗中只能用自己的随身物品 |
| 骑马与砍杀 | 主角背包是中转站，同伴各有物品，通过交换互传 | 以主角背包为中心管理同伴装备 |
| 博德之门、冰风谷 | 每人独立背包，拖拽互换，没有共用仓库 | 队员之间直接拖拽转移 |
| 龙腾世纪：起源、神界：原罪 2 | 全队只有一个背包，只有装备归个人 | 界面最简单，但没有个人物品 |
| 三国志系列 | 全势力共用道具库，每个武将只能持有 1 件 | 适合道具很少的游戏 |

### 6.1 原因（读代码结论，未在游戏内实测）

| 项 | 事实 | 落点 |
|----|------|------|
| 只有张角有背包 | 装备栏与背包组件只在创建玩家角色时挂上；张角走这条链并指定 8 格 | [EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js#L296-L304)、[S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js#L1787) |
| 其他将领两样都没有 | 廖化、裴元绍、黄巾小信众按敌人定义生成，没有装备栏，也没有背包 | [S02RitualFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js#L77-L79) |
| 背包区回退 | 将领没有背包时，背包区回退显示主角背包，标题仍是「背包」 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js#L167-L169) `_applyDisplayEntity` |
| 连带影响 | 转移动作只列出有背包的将领；给这些将领穿装备会因缺少装备栏失败；存档读回时只有张角的背包被恢复 | [ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js#L225)、[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js#L611-L612) `_prepareEquip`、[BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js#L727-L745) |

### 6.2 规则定案

- **主角背包是队伍的总背包（中转站）**：拾取、奖励、购买一律先进主角背包，现状不变。
- **将领的 8 格是随身包**：只放带在身上的东西，例如备用装备和战斗中要用的消耗品。
- **进入将领层就有**：张角、黄巾小信众、来投武将统一补齐「装备栏 + 8 格随身背包」；
  普通信众士兵不补。
- **双向转移**：随身包与主角背包随时互转，沿用 `item.transfer`。
- **物品去向（D7）**：将领卸下装备先进本人随身包；随身包放不下、将领阵亡或离队时，
  自动转回主角背包并提示；主角背包也放不下时不丢弃，物品暂留在该将领身上并提示。
- **扣减口径沿用 D4**：在哪个背包里操作物品，就从哪个背包扣；装备穿到左侧当前展示的角色身上。

### 6.3 界面（同屏上下）

| 状态 | 背包区 |
|------|--------|
| 未选中将领 | 与现状一致，只显示主角背包 |
| 选中将领 | 上方一条「XX 的随身包」8 格，下方是主角背包 |

- 两个区域之间拖拽即转移；容量不足沿用既有提示。
- 随身包标题旁提供「全部收进主背包」按钮。
- 物品操作菜单保留「转移给XX / 转移给主角」。
- 背包面板新增随身包分区，运行时默认放在背包区顶部，可在面板编辑器中调整。

### 6.4 实施顺序

| # | 任务 | 要点 |
|---|------|------|
| M3-1 | 将领补齐装备栏与随身背包 | 一个幂等入口；来投武将、孩童入列、读档补扫三处调用 |
| M3-2 | 存档回填覆盖全部将领 | 存档的将领段按实体 id 回填到每个将领，不再只回填张角 |
| M3-3 | 物品去向 | 卸下时随身包放不下则回主角背包；阵亡、离队时回收随身物品 |
| M3-4 | 界面同屏上下 | 随身包分区、两区拖拽互传、「全部收进主背包」 |
| M3-5 | 补齐装备栏后的核对 | 装备加成对按敌人定义生成的将领是否生效；左区装备格能否正常穿脱 |

## 7. 模块 M4：拖拽互传（2026-12-07 第四轮，鼠标、触屏与手柄均已实施）

> 用户裁定 D8~D12：按住拖动，松开时命中格子按格位处理、未命中格子按背包区域处理；
> 联动装备栏；整组转移；支持安卓触屏；手柄先出操作设计。

### 7.1 语义定案

**起拖**（桌面鼠标与安卓触屏同语义）

- 在有物品的格子上按下并移动超过阈值即起拖：桌面 6px，触屏 12px。物品图标跟随指针，来源格变半透明。
- 按下后未超过阈值就松开，就是普通点击，行为与现状一致：桌面左键装备或使用、右键打开菜单；触屏短按点击、长按 1 秒查看说明。
- 因此桌面左键的即时动作要从「按下时」改为「松开且未拖动时」触发。
- 起拖后取消触屏的长按计时；拖拽过程中不弹出物品菜单。

**落下**（松开时按以下顺序判定）

| 松开位置 | 结果 |
|----------|------|
| 某个装备槽 | 背包物品装备到该槽，类型不符则取消并提示；已装备物品不支持槽与槽之间拖动，取消 |
| 装备区但未命中槽 | 背包物品按常规装备规则自动选择槽位 |
| 某个背包的格子 | 空格：整组移到该格；同类且可堆叠：合并，放不下的部分留在原处；不同物品：两格互换，可以跨背包 |
| 某个背包区域但未命中格子 | 整组转入该背包，自动找空位或合并，沿用现有转移操作 |
| 其他位置或面板外 | 取消，物品不动 |

**装备栏联动**：把已装备的物品拖到任一背包区域即卸下并放入该背包，拖到格子则落到该格。目标放不下时按 D7 转到另一个背包并提示，两边都放不下则取消并提示。

**数量**：整组转移；拆分数量继续用右键菜单。

**取消与失败**：拖拽过程中关闭背包、切换选中将领或打开菜单，一律取消。目标放不下时物品留在原处并提示。

### 7.2 实现落点（2026-12-07 实施记录）

- **格位级事务**（[InventoryTransactionService.js](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js)）：
  新增 `addToSlot`（放入指定格）与 `moveToSlot`（指定格到指定格）两个操作，各有对应的预检。
  `moveToSlot` 由预检判定放置、合并或互换，提交结果与预检不符即原位回滚；跨背包时资源类物品
  受目标背包资源容量约束。回滚快照按槽位位置保存，玩家整理过的背包回滚后不乱位。
- **命令链**（[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js)）：
  新增 `item.moveToSlot`；`item.unequip` 增加 `toInventoryId`（松开时所在的背包）与
  `toSlotIndex`（命中的格子），仍走原有的预检、快照与回滚。装备沿用 `item.equip`，
  按区域转移沿用 `item.transfer`。
- **拖拽状态**（[BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)）：
  按下登记、移动超过阈值起拖、松开落下。桌面左键的装备、使用和快捷卸下改为「松开且未拖动」时触发。
- **输入**（[ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js)）：
  每帧检测到按键未按下而面板仍有按下登记时，转发松开。触屏与鼠标走同一条指针路径；
  画布加了 `touch-action: none`，拖动时浏览器不滚动页面。

**实施时补充的三条细则**

| 情况 | 处理 |
|------|------|
| 已装备物品拖到已被占用的格子 | 卸下并放入该背包的空位；该背包放不下再按 D7 转到另一个背包。不与格子里的物品交换装备 |
| 目标格是同类物品但已堆满 | 取消并提示「目标格已堆满」，物品留在原处 |
| 拖到某物品但该物品无法装备 | 落点显示红色与「无法放置」，松开后提示「该物品无法装备」 |

**已知限制**：主背包格子较多需要滚动时，拖拽中不会自动滚动，只能落到当前可见的格子或背包区域。

### 7.3 手柄操作设计（2026-12-08 已实施）

现有基础：左摇杆在装备区、背包区、物品菜单之间移动焦点；物品菜单里已有「转移给XX / 转移给主角」。

- **保留现有路径**：焦点移到物品，按确认键打开菜单，选择「转移给…」。不需要学习，但每次转移要按四到五次键。
- **新增抓取模式**，与拖拽对应：
  1. 焦点在物品格上时按抓取键，抓起该格物品；格子高亮，顶部提示「已抓起：物品名」。
  2. 用左摇杆移动焦点：在背包内逐格移动；移出背包上下边界时，在随身包、主背包、装备区之间切换。
  3. 按确认键放下，语义与拖拽相同：焦点在格子按格位处理，在装备槽则装备。
  4. 按取消键放弃，物品不动。
- **装备槽到背包**：焦点在已装备的槽位上按抓取键，移到背包区按确认键，即卸下到该背包；放不下时按 D7 回退。
- 手柄的焦点总是落在格子或槽位上，不需要「按区域落下」。

**按键**（核对过占用：游戏内 Y 是跳跃，背包菜单里 Y、LB、RB 都没有用途）

| 按键 | 作用 |
|------|------|
| Y | 抓起焦点格的物品；抓着时再按一次也是放下 |
| 左摇杆 | 移动焦点 |
| A 或 X | 放下 |
| B 或 RS | 放弃抓取，物品不动；不关闭背包 |

**焦点移动的补充规则**（未抓取时同样适用，这样手柄才能选中随身包里的物品）

- 主背包最上面一行再往上：有随身包时进入随身包，没有时进入装备区里距离最近的槽位。
- 随身包最下面一行再往下：进入主背包。
- 背包最左一列再往左：进入装备区，与原有规则一致。

**其他细则**：焦点停在不能放置的位置时按放下不生效，物品仍在手里，落点显示红色；抓取期间不弹出装备槽的说明框。
