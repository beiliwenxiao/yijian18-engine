# 将领装备与背包优化（生活装备栏位 + 将领独立背包）

> 状态：设计定稿 · 2026-12-07 用户裁定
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

依赖顺序：M1 先行（槽位结构是 M2 装备 UI 的地基），完成并验证后再进 M2。

## 5. 决策点记录

| # | 决策 | 取值 | 理由 |
|---|------|------|------|
| D1 | mainhand 是否仍收工具 | 不收（工具进对应生活槽） | 用户裁定「工具=生活装备放生活栏位」；主手回归纯战斗 |
| D2 | 生活槽 stats 是否计入战斗加成 | 不计入（推荐） | 生活槽 = 功能+外观，防白嫖战斗属性；tooltip 标注 |
| D3 | 生活槽采集加速 | 本版不加成（推荐） | 持有即可用语义不变，装备收益 = 外观+栏位；加速走后续词条 |
| D4 | 扣减源规则 | 背包区显示谁就从谁扣 | 一条规则覆盖装备/使用/丢弃/修复，UI 无需区分场景 |
