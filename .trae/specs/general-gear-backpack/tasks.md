# 将领装备与背包优化 · 任务清单

> 规格：[spec.md](./spec.md) · 里程碑 M1 → M2 → M3 → M4 顺序执行，每批完成回报。
> 按工作约定：不自动 commit、不主动跑测试（用户明确要求时才验证）。

## M1 生活装备栏位（4 槽）+ 工具显示收敛（2026-12-07 完成）

| # | 任务 | 文件 | 状态 |
|---|------|------|------|
| M1-1 | EquipmentComponent 新增 skinning/logging/mining/fishing 4 槽；validTypes：生活槽仅收匹配 toolType 的 tool，mainhand 移除 'tool' | [EquipmentComponent.js](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js) | ✅ 导出 LIFE_SKILL_SLOTS/TOOL_SLOT_BY_TYPE 单源；recalculateBonusStats 跳过生活槽（D2） |
| M1-2 | resolveSlot：subType=tool 按 toolType → 生活槽映射（skinningKnife→skinning、axe→logging、pickaxe→mining、fishingRod→fishing；未知 toolType 不解析） | [SceneEquipmentFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js) | ✅ SLOT_MAP.tool 删除；shovel 等未映射 toolType 返回空串=不可装备 |
| M1-3 | 背包工具不进显示链：collectInventoryWeaponKeys 跳过 subType=tool（bagKeys/ownedKeys 同步收敛，战斗自动上手不再拔工具） | [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js) | ✅ WEAPON_CARRY 不动；_handToolOverride 采集手持不动 |
| M1-4 | 生活槽装备计入 ownedKeys：resolveWeaponInventory 补读 4 个生活槽（装备后未持握挂收纳位） | [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js) | ✅ 与已装备主手同语义 |
| M1-5 | 采集查找顺序：生活槽（按 toolType 对应槽）→ 主手 → 背包 | [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js) `_findTool` | ✅ 主手保留兜底（旧档 mainhand 工具兼容）；持有即可用语义不变 |
| M1-6 | 装备栏分组：新增「生活装备」行 4 格 + equipSlotPositions 注册 + tooltip「生活装备不提供战斗加成」标注 | [PlayerInfoPanel.js](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js) | ✅ 三条渲染路径：数据驱动（PanelLayout 4 个 equip-slot part，立绘下方 y=405 行）/renderHorizontal/fallback 均含分组标题；手柄导航 equipSlotPositions 驱动自动覆盖 |
| M1-7 | 存档兼容核对：旧档 mainhand 工具照常加载有效；exportRuntimeState/loadEquipment 泛化覆盖新槽 | EquipmentComponent 出入档链路 | ✅ 泛化遍历自动覆盖；断言更新：EquipmentComponent.tool.test.js 重写为生活槽新语义（mainhand 拒绝 tool/logging 接受/stats 豁免/旧档兼容） |

## M2 将领独立背包

| # | 任务 | 文件 | 要点 |
|---|------|------|------|
| M2-1 | 勘察：读档后将领实体 inventory 恢复链路（storyState/实体快照/补位蓝图），缺口记录后补链 | [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js)、[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js) `_spawnCompanionMember` | 先勘察再动，不预设结论 |

## M2 将领独立背包（2026-12-07 完成）

| # | 任务 | 文件 | 状态 |
|---|------|------|------|
| M2-1 | 勘察：读档后将领实体 inventory 恢复链路（storyState/实体快照/补位蓝图），缺口记录后补链 | [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js)、[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js) `_spawnCompanionMember` | ✅ 勘察结论：快照 player 段只覆盖当前操控实体，未附身时张角背包不入档、读档重建即丢。补链=快照增 `generals` 段（getLegionGenerals 非操控将领的 inventory/ledger/equipment）→ _applyValidatedSaveState 暂存 `scene._savedGeneralsState` → _ensureZhangjiaoEntity 重建后按 entityId 回填（覆盖默认 outfit，旧档无段跳过）。补位士兵（createEnemy）无 inventory 组件，不涉 |
| M2-2 | 背包区跟随选中：_applyDisplayEntity 同步 inventoryContent.setEntity（将领无 inventory 回主角兜底）；背包区标题动态「XX 的背包」 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)、[InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js) | ✅ 切换复位滚动/悬停/选中；标题走 renderCustomTextParts 新模板 `{inventoryOwner}`（PanelLayout 自定义 text 部件固定「背包」会盖掉动态 title——已改模板） |
| M2-3 | 意图注入 inventoryId：_forwardIntent 对 equip/use/drop/repair 注入背包区实体 `${id}:inventory`（主角背包不注入=零回归） | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ D4 口径：显示谁就从谁扣；equip 保留 targetId 注入 |
| M2-4 | 命令侧扣减源：_prepareEquip/_prepareUse/_prepareDrop 支持 payload.inventoryId（resolveInventory 解析，失败回 actor 背包） | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js) | ✅ 改在 _prepare 统一解析（五命令全覆盖），未注入行为零回归 |
| M2-5 | 卸下归属：_prepareUnequip 回填 target 的背包优先（无 inventory 回 actor 兜底） | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js) | ✅ 预检/快照/回滚/commit 全走 backfillInventory |
| M2-6 | 转移动作：物品操作菜单加「转移」（主角↔将领，复用 item.transfer；单将领直传） | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ _getMenuActions 动态生成「转移给XX」/「转移给主角」（getTransferTargets 场景注入=有 inventory 的入编将领）；_activateMenuAction 处理 transfer: 前缀走 item.transfer 权威链 |
| M2-7 | 手柄导航：背包区/装备格焦点链覆盖生活槽与将领背包切换 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ 既有结构自动覆盖：equipSlotPositions 驱动装备格导航（生活槽 2×2 自动纳入）、_setInventoryFocus clamp 防越界、背包切换复位滚动/选中 |

## M3 将领随身背包（2026-12-07 完成）

> 规格 §6。用户裁定 D5~D7：主角背包为中转站、界面同屏上下、物品自动回主角背包。

| # | 任务 | 文件 | 状态 |
|---|------|------|------|
| M3-1 | 将领入列即补齐「装备栏 + 8 格随身背包」：`_ensureGeneralLoadout` 幂等入口（BEGGAR/HERO 前缀门控，普通信众不补），接线在 `_enlistBeliever`——来投武将、孩童入列、读档补扫三处调用点自动覆盖 | [S02RitualFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js) | ✅ 已有组件只扩容（ensureSlotCapacity）不重建；张角/主角走 createPlayer 已有两组件，入口对其零影响 |
| M3-2 | 存档回填覆盖全部将领：`_ensureGeneralLoadout` 内按 `scene._savedGeneralsState` entityId 回填随身背包/账本/装备；张角回填已在 `_ensureZhangjiaoEntity`（M2-1） | 同上 | ✅ entityId 稳定性已核实：PlacementSpawner 敌人/士兵实体 `id: placement.id`（L564/L582），placementId 跨存档稳定；旧档无 generals 段自然跳过 |
| M3-3 | 物品去向（D7）：①卸下——`_prepareUnequip` 候选回退（将领随身包 → 主角背包 → 都满失败物品留身上）；②阵亡——`_recoverFallenGenerals` 每帧扫描将领层倒地/阵亡转变 → batchAdd 回主角背包 + 屏幕提示，放不下暂留（主角自己死亡走专属复活链不回收） | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js)、[S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) | ✅ 离队出口当前不存在（将领无离队机制），`_recoverFallenGenerals` 注释注明扩展入口 |
| M3-4 | 界面同屏上下：选中将领 → 上方随身包 strip（单行 8 格、无过滤器、标题「XX 的随身包」）+ 下方主背包常驻主角背包（M2「主区切将领背包」由 strip 取代）；主背包区下移压缩、可见行数自适应；物品菜单双向转移分流（随身包→主角 / 主角→将领）；「全部收进主背包」按钮（strip 标题行右侧，空包禁用态） | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)、[InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js) | ✅ 意图链 `_forwardIntent(sourcePanel)` D4 口径（strip 意图从随身包扣）；**拖拽互传未做**——InventoryPanel 无拖拽基建（renderDraggedItem 空 stub）且左键按下沿即时触发，真拖拽需重设计点击语义，本轮菜单转移+按钮覆盖流转 |
| M3-5 | 补齐装备栏后的核对：装备加成对按敌人定义生成的将领是否生效；左区装备格能否正常穿脱；其他系统对带装备栏敌方单位的处理 | [PlayerInfoPanel.js](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js)、[SceneEquipmentFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js) | ✅ 静态核对（未运行）：将领生成的敌人有 StatsComponent，recalculateBonusStats 链路可用；`_resolveEquipTarget` 支持任意实体 id（M1/M2 链）；PlayerInfoPanel.setCompanionEntity 已渲染无装备将领（现补组件自然显示）；装备组件空槽对敌对 AI/战斗结算无副作用（slots 全 null）。运行时行为待用户游戏内验证 |

## M4 拖拽互传（2026-12-08 完成：鼠标、触屏与手柄）

> 规格 §7。用户裁定 D8~D12：按住拖动，命中格子按格位、未命中格子按区域；联动装备栏；整组转移；支持安卓触屏；手柄先出设计。
> 按工作约定未运行测试与游戏内验证，以下均为代码实现结论。

| # | 任务 | 文件 | 状态 |
|---|------|------|------|
| M4-1 | 格位级原子事务：移到指定格、两格互换，含预检、快照与回滚 | [InventoryTransactionService.js](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js) | ✅ 新增 `addToSlot`、`moveToSlot` 两个操作及预检；预检判定放置、合并或互换，提交与预检不符即原位回滚；快照按槽位位置保存 |
| M4-2 | 物品命令链接入：格子到格子的移动、合并、互换，以及装备槽到背包格子 | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js) | ✅ 新增 `item.moveToSlot`；`item.unequip` 支持 `toInventoryId` 与 `toSlotIndex`，格子被占用时在该背包自动找位，放不下再按 D7 转下一个背包并提示 |
| M4-3 | 拖拽状态：按下、起拖、落下判定、取消；桌面左键即时动作改为松开时触发 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)、[InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js) | ✅ 落点按「装备槽 → 背包格子 → 背包区域 → 装备区 → 取消」判定；关闭背包、切换将领、打开菜单时取消 |
| M4-4 | 输入接线：面板松开事件转发；触屏按下、移动、松开走同一指针路径；拖拽时阻止页面滚动 | [ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js)、index.html | ✅ 触屏与鼠标共用同一条路径，起拖阈值触屏 12px、桌面 6px；起拖时取消长按；随身包补上松开检测，触屏短按打开菜单；画布加 `touch-action: none` |
| M4-5 | 表现：物品图标跟随指针、来源格半透明、目标格与区域高亮、不可放置提示 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ 来源格压暗；目标格或区域绿色为可放、红色为不可放并标「无法放置」；落下失败时在通知栏提示原因 |
| M4-6 | 手柄抓取模式（规格 §7.3） | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ Y 抓起，左摇杆移动焦点，A/X/Y 放下，B/RS 放弃；抓取复用拖拽的落下判定与高亮；焦点移动补上随身包（主背包上边界进出）；焦点在不能放置的位置时按放下不生效 |

## M5 菜单取消转移 + 将领背包/用户背包拆分布局（2026-12-11）

> 规格 §8。按工作约定未运行测试与游戏内验证，以下均为代码实现结论（仅 `node --check` 通过）。

| # | 任务 | 文件 | 状态 |
|---|------|------|------|
| M5-1 | 物品操作菜单取消「转移给XX / 转移给主角」：拖拽、手柄抓取、「全部收进主背包」保留 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ 删除 `_getMenuActions` 转移分支与 `_activateMenuAction` 的 `transfer:` 分支；`getTransferTargets` 选项及场景注入一并移除 |
| M5-2 | 将领随身背包 8 → 10 格 | [S02RitualFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js) | ✅ `GENERAL_INVENTORY_SLOTS = 10`；`_ensureGeneralLoadout` 每次调用先做槽位扩容，读档后自动补齐 |
| M5-3 | 操控将领时上下拆分：上方将领背包（5 列×2 行），下方用户背包（5×3，其余滚动） | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)、[ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js)、[InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js)、[BackpackSplitLayout.js](file:///d:/yijian18-engine/src/ui/BackpackSplitLayout.js) | ✅ 场景注入 `getUserBagEntity`（主角本体）；`resolveBackpackSplitLayout` 推导拆分布局（网格上方部件不动、网格下移压缩、滚动条与网格下方部件跟随）；将领背包与用户背包同列对齐 |
| M5-4 | 拆分态下的物品语义核对 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ 用户背包意图注入本体 `inventoryId`；「全部收进主背包」目标为下方背包；药水快捷键 `useItem` 路由到被操控将领背包；切换操控实体时取消拖拽、将领背包收起时手柄焦点回主背包 |
| M5-5 | UI 编辑器单独编辑将领背包与用户背包（同一面板加「状态」开关，规格 §8.4） | [PanelEditor.js](file:///d:/yijian18-engine/editor/PanelEditor.js)、[BackpackSplitLayout.js](file:///d:/yijian18-engine/src/ui/BackpackSplitLayout.js) | ✅ 背包面板画布工具栏加「默认 / 选中将领时」状态开关；切到「选中将领时」自动补齐将领背包三部件（格子 / 标题 / 按钮，可拖动改属性）；该状态下用户背包部件的位置/大小/列数行数写入 `whenGeneral`（「恢复自动位置」清除）；未调整的部件按共享推导实时排列；「区域」下拉新增「将领背包」 |
## M6 全队共用一个背包（2026-12-12 实现）

> 规格 §9。用户裁定：参考骑砍取消随身包，将领只有装备栏；每名在册将领为队伍背包提供 8 格（普通信众士兵不算）；
> 格数减少时物品保留，超额期间只限制新增物品。按工作约定未运行测试与游戏内验证，以下均为代码实现结论（仅 `node --check` 通过）。

| # | 任务 | 文件 | 状态 |
|---|------|------|------|
| M6-1 | 队伍背包格数：主角自身格数为基数 + 在册将领×8（`GENERAL_BAG_SLOTS`，实体 `bagSlots` 可覆盖）；`TeamBagFlow.syncCapacity` 每 1s 幂等同步（将领入列加格、阵亡减格）；入列/附身/恢复操控时立即 `syncHolders` | [TeamBagFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/TeamBagFlow.js)（新）、[S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) | ✅ `InventoryComponent` 新增 `capacitySlots`（格数，与物理格数分离）：`setCapacitySlots` 收敛物理格数到 max(格数, 已用物品最高格)、`hasFreeCapacity`/`isOverCapacity`/`ensurePhysicalSlot`（无空格时补一个超额格）；移除物品后 `_fitPhysicalSlots` 裁掉末尾空格 |
| M6-2 | 超额状态：物品保留、格子标红、只限制新增物品 | [InventoryTransactionService.js](file:///d:/yijian18-engine/src/systems/InventoryTransactionService.js)、[ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js)、[LootSystem.js](file:///d:/yijian18-engine/src/systems/LootSystem.js)、[TriggerActions.js](file:///d:/yijian18-engine/src/systems/TriggerActions.js)、[DownedDropService.js](file:///d:/yijian18-engine/src/systems/DownedDropService.js)、[InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js) | ✅ `previewAdd`/`previewBatchAdd` 格数用满后空格不接收（仍可堆叠）；`internal: true` 标记内部搬动（卸下装备、换装放回、回收）不受限；`previewMoveToSlot` 跨背包放入受限、互换不受限；拾取/奖励发放/遗失物资取回走 `limitByCapacity: true`；计数显示「已用/格数」超额标红、超出格数的格子红框 |
| M6-3 | 背包归属：操控将领时拾取/快捷用药/任务物品判断读写队伍背包 | [TeamBagFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/TeamBagFlow.js)（新）、[S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js)、[BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | ✅ `TeamBagFlow.syncHolders`：主角本体（isProtagonistBody）与当前操控实体持有同一个队伍背包实例，其余实体移除引用——「按主角本体读」与「按操控实体读」两条既有路径汇到同一实例；将领阵亡回收改用队伍背包（只回收装备） |
| M6-4 | 旧存档迁移：将领随身包里的物品读档时并入队伍背包 | [TeamBagFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/TeamBagFlow.js)（新）、[S02RitualFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js) | ✅ `absorbLegacyInventory`（实体自带随身背包并入后移除组件；张角创建/将领入列时调用）+ `mergeLegacyState`（旧档 generals 段的 inventory/ledger 经定义解析并入，物品保留可能直接超额）；将领入列不再创建随身背包（`_ensureGeneralLoadout` 只补装备栏） |
| M6-5 | 界面与编辑器：移除随身包、两背包上下布局、「全部收进」按钮、编辑器「选中将领时」状态开关 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)、[ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js)、[PanelEditor.js](file:///d:/yijian18-engine/editor/PanelEditor.js) | ✅ `personalContent`/拆分布局/收进按钮整体移除（背包区单队伍背包，`_forwardIntent` 不再区分发起面板，手柄焦点回归单背包）；`getUserBagEntity` 注入移除；[PanelEditor.js](file:///d:/yijian18-engine/editor/PanelEditor.js) 恢复到 M5 之前的状态（状态开关代码未保留）；[BackpackSplitLayout.js](file:///d:/yijian18-engine/src/ui/BackpackSplitLayout.js) 删除；存档 generals 段只导出装备（`exportSlots` 快照加长兜底保留） |

## 回归关注面（用户要求验证时执行）

- PlayerSkeletonStateMapper.test.js（武器槽位联动 31 例）
- EquipmentComponent.tool.test.js / EquipmentDurability.test.js
- ItemLifecycleService.test.js / .property.test.js（equip/unequip/transfer 事务）
- GatheringSystem 相关采集测试
