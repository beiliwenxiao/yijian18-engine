# 将领装备与背包优化 · 任务清单

> 规格：[spec.md](./spec.md) · 里程碑 M1 → M2 顺序执行，每批完成回报。
> 按工作约定：不自动 commit、不主动跑测试（用户明确要求时才验证）。

## M1 生活装备栏位（4 槽）+ 工具显示收敛

| # | 任务 | 文件 | 要点 |
|---|------|------|------|
| M1-1 | EquipmentComponent 新增 skinning/logging/mining/fishing 4 槽；validTypes：生活槽仅收匹配 toolType 的 tool，mainhand 移除 'tool' | [EquipmentComponent.js](file:///d:/yijian18-engine/src/ecs/components/EquipmentComponent.js) | 槽位追加不重排；recalculateBonusStats 跳过生活槽（D2） |
| M1-2 | resolveSlot：subType=tool 按 toolType → 生活槽映射（skinningKnife→skinning、axe→logging、pickaxe→mining、fishingRod→fishing；未知 toolType 不解析） | [SceneEquipmentFlow.js](file:///d:/yijian18-engine/src/systems/SceneEquipmentFlow.js) | 保留装备校验链（isValidEquipmentForSlot） |
| M1-3 | 背包工具不进显示链：collectInventoryWeaponKeys 跳过 subType=tool（bagKeys/ownedKeys 同步收敛，战斗自动上手不再拔工具） | [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js) | WEAPON_CARRY 不动；_handToolOverride 采集手持不动 |
| M1-4 | 生活槽装备计入 ownedKeys：resolveWeaponInventory 补读 4 个生活槽（装备后未持握挂收纳位） | [PlayerSkeletonStateMapper.js](file:///d:/yijian18-engine/src/animation/PlayerSkeletonStateMapper.js) | 与已装备主手同语义 |
| M1-5 | 采集查找顺序：生活槽（按 toolType 对应槽）→ 主手 → 背包 | [GatheringSystem.js](file:///d:/yijian18-engine/src/systems/GatheringSystem.js) `_findTool` | 持有即可用语义不变 |
| M1-6 | 装备栏分组：新增「生活装备」行 4 格 + equipSlotPositions 注册 + tooltip「生活装备不提供战斗加成」标注 | [PlayerInfoPanel.js](file:///d:/yijian18-engine/src/ui/PlayerInfoPanel.js) | PanelLayout 缺配置回退默认布局；手柄导航覆盖新格 |
| M1-7 | 存档兼容核对：旧档 mainhand 工具照常加载有效；exportRuntimeState/loadEquipment 泛化覆盖新槽 | EquipmentComponent 出入档链路 | 只核对不改断言 |

## M2 将领独立背包

| # | 任务 | 文件 | 要点 |
|---|------|------|------|
| M2-1 | 勘察：读档后将领实体 inventory 恢复链路（storyState/实体快照/补位蓝图），缺口记录后补链 | [S02ArmyRescueFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S02ArmyRescueFlow.js)、[SceneGameplaySystemAssembler.js](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js) `_spawnCompanionMember` | 先勘察再动，不预设结论 |
| M2-2 | 背包区跟随选中：_applyDisplayEntity 同步 inventoryContent.setEntity（将领无 inventory 回主角兜底）；背包区标题动态「XX 的背包」 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js)、[InventoryPanel.js](file:///d:/yijian18-engine/src/ui/InventoryPanel.js) | 槽位计数/滚动状态随切换复位 |
| M2-3 | 意图注入 inventoryId：_forwardIntent 对 equip/use/drop/repair 注入背包区实体 `${id}:inventory`（主角背包不注入=零回归） | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | D4 口径：显示谁就从谁扣 |
| M2-4 | 命令侧扣减源：_prepareEquip/_prepareUse/_prepareDrop 支持 payload.inventoryId（resolveInventory 解析，失败回 actor 背包） | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js) | 未注入行为零回归 |
| M2-5 | 卸下归属：_prepareUnequip 回填 target 的背包优先（无 inventory 回 actor 兜底） | [ItemLifecycleService.js](file:///d:/yijian18-engine/src/systems/ItemLifecycleService.js) | 容量不足走既有 inventoryFull 反馈 |
| M2-6 | 转移动作：物品操作菜单加「转移」（主角↔将领，复用 item.transfer；单将领直传） | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) `_getMenuActions`/`_activateMenuAction` | 多将领列表结构预留 |
| M2-7 | 手柄导航：背包区/装备格焦点链覆盖生活槽与将领背包切换 | [BackpackPanel.js](file:///d:/yijian18-engine/src/ui/BackpackPanel.js) | resetGamepadFocus 复位含新区域 |

## 回归关注面（用户要求验证时执行）

- PlayerSkeletonStateMapper.test.js（武器槽位联动 31 例）
- EquipmentComponent.tool.test.js / EquipmentDurability.test.js
- ItemLifecycleService.test.js / .property.test.js（equip/unequip/transfer 事务）
- GatheringSystem 相关采集测试
