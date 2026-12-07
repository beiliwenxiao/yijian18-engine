# 将领装备与背包优化 · 任务清单

> 规格：[spec.md](./spec.md) · 里程碑 M1 → M2 → M3 顺序执行，每批完成回报。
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

## M3 将领随身背包（2026-12-07 设计定稿，待执行）

> 规格 §6。用户裁定 D5~D7：主角背包为中转站、界面同屏上下、物品自动回主角背包。

| # | 任务 | 文件 | 状态 |
|---|------|------|------|
| M3-1 | 将领入列即补齐「装备栏 + 8 格随身背包」：一个幂等入口，在来投武将入列、孩童入列、读档补扫三处调用；普通信众士兵不补 | [S02RitualFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02RitualFlow.js) `_enlistBeliever` 调用点与 `_sweepUnenlistedRecruits`、[EntityFactory.js](file:///d:/yijian18-engine/src/ecs/EntityFactory.js) | 待执行 |
| M3-2 | 存档回填覆盖全部将领：将领存档段按实体 id 回填到每个将领层实体（现仅回填张角） | [BaseGameSceneSetup.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/scenes/BaseGameSceneSetup.js)、[S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js) `_ensureZhangjiaoEntity` | 待执行 |
| M3-3 | 物品去向：将领卸下先进随身包，放不下回主角背包并提示；阵亡、离队时随身物品回主角背包（主角背包也满则暂留并提示）。实施时先勘察将领阵亡与离队的统一出口 | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js) `_prepareUnequip`、将领阵亡/离队出口 | 待执行 |
| M3-4 | 界面同屏上下：选中将领时背包区上方显示 8 格随身包、下方为主角背包；两区拖拽互传；随身包标题旁「全部收进主背包」 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)、[InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js)、[ScenePanelLayout.js](file:///d:/yijian18-engine/src/core/scene/ScenePanelLayout.js) | 待执行 |
| M3-5 | 补齐装备栏后的核对：装备加成对按敌人定义生成的将领是否生效；左区装备格能否正常穿脱；其他系统是否对带装备栏的敌方单位有特殊处理 | [PlayerInfoPanel.js](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js)、[SceneEquipmentFlow.js](file:///d:/yijian18-engine/src/core/scene/SceneEquipmentFlow.js) | 待执行 |

## 回归关注面（用户要求验证时执行）

- PlayerSkeletonStateMapper.test.js（武器槽位联动 31 例）
- EquipmentComponent.tool.test.js / EquipmentDurability.test.js
- ItemLifecycleService.test.js / .property.test.js（equip/unequip/transfer 事务）
- GatheringSystem 相关采集测试
