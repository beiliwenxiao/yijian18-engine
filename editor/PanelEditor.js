/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

/**
 * PanelEditor.js - 面板编辑器
 *
 * 可视化编辑游戏 UI 面板（属性面板、装备面板、背包面板等）的内部组成部件。
 * 每个面板是一个 tab，支持新增/修改/删除面板。
 * 面板内的每个部件（标题、装备槽、属性行、物品格子等）都可以：
 *   - 调整名称、位置、大小
 *   - 修改属性（颜色、字体、边框等）
 *   - 拖拽移动、缩放手柄调整大小
 *
 * 保存为 config/PanelLayout.json，游戏运行时由面板组件读取并应用。
 */

import { replaceCanonicalFile } from './CanonicalTransactionClient.js';
import {
  createCompanionPanelDefaultDefinition,
  migrateCompanionPanelDefinition
} from '../src/ui/CompanionListPanel.js';
import { COMPANION_STANCES } from '../src/systems/CompanionSquadSystem.js';
import { ARMY_FORMATIONS } from '../src/systems/UnitCombatModifiers.js';

// 旧三面板定义仅保留作为历史参考；实际回退默认值使用下方的统一背包定义。
const LEGACY_DEFAULT_PANELS = [
  {
    id: 'playerInfoPanel',
    name: '属性面板',
    width: 320,
    height: 300,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    borderColor: '#4a9eff',
    borderWidth: 2,
    parts: [
      { id: 'title', type: 'text', label: '标题', x: 15, y: 15, width: 290, height: 24, text: '属性', fontSize: 18, fontWeight: 'bold', color: '#4a9eff', align: 'left' },
      { id: 'separator1', type: 'line', label: '分隔线', x: 15, y: 40, width: 290, height: 1, color: '#4a9eff' },
      { id: 'className', type: 'text', label: '角色名', x: 15, y: 50, width: 290, height: 20, text: '{className}', fontSize: 16, fontWeight: 'bold', color: '#ffffff', align: 'left' },
      { id: 'classLabel', type: 'text', label: '职业标签', x: 15, y: 75, width: 40, height: 18, text: '职业:', fontSize: 14, color: '#aaaaaa', align: 'left' },
      { id: 'classValue', type: 'text', label: '职业值', x: 65, y: 75, width: 80, height: 18, text: '{class}', fontSize: 14, fontWeight: 'bold', color: '#ff6b6b', align: 'left' },
      { id: 'levelLabel', type: 'text', label: '等级标签', x: 165, y: 75, width: 40, height: 18, text: '等级:', fontSize: 14, color: '#aaaaaa', align: 'left' },
      { id: 'levelValue', type: 'text', label: '等级值', x: 205, y: 75, width: 40, height: 18, text: '{level}', fontSize: 14, color: '#ffffff', align: 'left' },
      { id: 'attrTitle', type: 'text', label: '属性标题', x: 15, y: 105, width: 40, height: 18, text: '属性', fontSize: 14, fontWeight: 'bold', color: '#4a9eff', align: 'left' },
      { id: 'attrAllocBtn', type: 'button', label: '加点按钮', x: 65, y: 96, width: 24, height: 16, text: '+', fontSize: 12, color: '#ffffff', bgColor: '#2a5a8f', borderColor: '#4a9eff' },
      { id: 'attrHP', type: 'attr-row', label: '生命', x: 15, y: 125, width: 270, height: 20, attrLabel: '生命', attrColor: '#ff4444', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrMP', type: 'attr-row', label: '怒气', x: 15, y: 145, width: 270, height: 20, attrLabel: '怒气', attrColor: '#e08c3a', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrAttack', type: 'attr-row', label: '攻击', x: 15, y: 165, width: 270, height: 20, attrLabel: '攻击', attrColor: '#ffaa00', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrDefense', type: 'attr-row', label: '护甲', x: 15, y: 185, width: 270, height: 20, attrLabel: '护甲', attrColor: '#00aaff', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrStamina', type: 'attr-row', label: '体力', x: 15, y: 205, width: 270, height: 20, attrLabel: '体力', attrColor: '#51cf66', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrSpeed', type: 'attr-row', label: '速度', x: 15, y: 225, width: 270, height: 20, attrLabel: '速度', attrColor: '#c9a3ff', labelColor: '#aaaaaa', fontSize: 13 }
    ]
  },
  {
    id: 'equipmentPanel',
    name: '装备面板',
    width: 260,
    height: 330,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    borderColor: '#4a9eff',
    borderWidth: 2,
    parts: [
      { id: 'title', type: 'text', label: '标题', x: 15, y: 15, width: 230, height: 24, text: '装备', fontSize: 18, fontWeight: 'bold', color: '#4a9eff', align: 'left' },
      { id: 'separator1', type: 'line', label: '分隔线', x: 15, y: 40, width: 230, height: 1, color: '#4a9eff' },
      { id: 'slot_accessory', type: 'equip-slot', label: '饰品', x: 35, y: 55, width: 50, height: 50, slotType: 'accessory', slotLabel: '饰品', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_helmet', type: 'equip-slot', label: '头盔', x: 105, y: 55, width: 50, height: 50, slotType: 'helmet', slotLabel: '头盔', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_necklace', type: 'equip-slot', label: '项链', x: 175, y: 55, width: 50, height: 50, slotType: 'necklace', slotLabel: '项链', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_mainhand', type: 'equip-slot', label: '主手', x: 35, y: 115, width: 50, height: 50, slotType: 'mainhand', slotLabel: '主手武器', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_armor', type: 'equip-slot', label: '胸甲', x: 105, y: 115, width: 50, height: 50, slotType: 'armor', slotLabel: '胸甲', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_offhand', type: 'equip-slot', label: '副手', x: 175, y: 115, width: 50, height: 50, slotType: 'offhand', slotLabel: '副手武器', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_ring1', type: 'equip-slot', label: '戒指1', x: 35, y: 175, width: 50, height: 50, slotType: 'ring1', slotLabel: '戒指', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_belt', type: 'equip-slot', label: '腰带', x: 105, y: 175, width: 50, height: 50, slotType: 'belt', slotLabel: '腰带', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_ring2', type: 'equip-slot', label: '戒指2', x: 175, y: 175, width: 50, height: 50, slotType: 'ring2', slotLabel: '戒指', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_instrument', type: 'equip-slot', label: '器械', x: 35, y: 235, width: 50, height: 50, slotType: 'instrument', slotLabel: '器械', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_boots', type: 'equip-slot', label: '鞋子', x: 105, y: 235, width: 50, height: 50, slotType: 'boots', slotLabel: '鞋子', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'slot_mount', type: 'equip-slot', label: '坐骑', x: 175, y: 235, width: 50, height: 50, slotType: 'mount', slotLabel: '坐骑', slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' }
    ]
  },
  {
    id: 'inventoryPanel',
    name: '背包面板',
    width: 360,
    height: 340,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    borderColor: '#666666',
    borderWidth: 2,
    parts: [
      { id: 'title', type: 'text', label: '标题', x: 20, y: 12, width: 100, height: 20, text: '背包', fontSize: 16, fontWeight: 'bold', color: '#ffffff', align: 'left' },
      { id: 'slotCount', type: 'text', label: '槽位数', x: 250, y: 14, width: 100, height: 16, text: '0/30', fontSize: 12, color: '#cccccc', align: 'right' },
      { id: 'filterAll', type: 'button', label: '全部', x: 20, y: 45, width: 60, height: 25, text: '全部', fontSize: 11, color: '#ffffff', bgColor: 'rgba(100,150,255,0.8)', borderColor: '#6496ff' },
      { id: 'filterEquip', type: 'button', label: '装备', x: 90, y: 45, width: 60, height: 25, text: '装备', fontSize: 11, color: '#ffffff', bgColor: 'rgba(100,100,100,0.5)', borderColor: '#888888' },
      { id: 'filterConsume', type: 'button', label: '消耗品', x: 160, y: 45, width: 60, height: 25, text: '消耗品', fontSize: 11, color: '#ffffff', bgColor: 'rgba(100,100,100,0.5)', borderColor: '#888888' },
      { id: 'filterMaterial', type: 'button', label: '材料', x: 230, y: 45, width: 60, height: 25, text: '材料', fontSize: 11, color: '#ffffff', bgColor: 'rgba(100,100,100,0.5)', borderColor: '#888888' },
      { id: 'filterQuest', type: 'button', label: '任务', x: 300, y: 45, width: 60, height: 25, text: '任务', fontSize: 11, color: '#ffffff', bgColor: 'rgba(100,100,100,0.5)', borderColor: '#888888' },
      { id: 'slotGrid', type: 'slot-grid', label: '物品格子', x: 20, y: 80, width: 330, height: 220, cols: 6, rows: 4, slotSize: 50, slotPadding: 5, slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666666' },
      { id: 'scrollbar', type: 'scrollbar', label: '滚动条', x: 344, y: 80, width: 8, height: 220, trackColor: 'rgba(255,255,255,0.12)', thumbColor: 'rgba(180,180,180,0.8)' },
      { id: 'goldRow', type: 'text', label: '金币', x: 16, y: 344, width: 120, height: 20, text: '💰 0 金币', fontSize: 13, fontWeight: 'bold', color: '#FFD700', align: 'left' }
    ]
  }
];

// 默认统一背包定义：外框由 UIEditor 编辑，部件按 section 在组合面板中分区渲染。
const DEFAULT_PANELS = [
  {
    id: 'backpackPanel', name: '背包', width: 983, height: 440,
    backgroundColor: 'rgba(0, 0, 0, 0.88)', borderColor: '#c49a52', borderWidth: 2,
    parts: [
      { id: 'className', section: 'character', type: 'text', label: '角色名', x: 20, y: 48, width: 150, height: 22, text: '{className}', fontSize: 16, fontWeight: 'bold', color: '#ffffff', align: 'left' },
      { id: 'classLabel', section: 'character', type: 'text', label: '职业标签', x: 20, y: 78, width: 40, height: 18, text: '职业:', fontSize: 14, color: '#aaaaaa', align: 'left' },
      { id: 'classValue', section: 'character', type: 'text', label: '职业值', x: 65, y: 78, width: 80, height: 18, text: '{class}', fontSize: 14, fontWeight: 'bold', color: '#ff6b6b', align: 'left' },
      { id: 'levelLabel', section: 'character', type: 'text', label: '等级标签', x: 20, y: 102, width: 40, height: 18, text: '等级:', fontSize: 14, color: '#aaaaaa', align: 'left' },
      { id: 'levelValue', section: 'character', type: 'text', label: '等级值', x: 65, y: 102, width: 40, height: 18, text: '{level}', fontSize: 14, color: '#ffffff', align: 'left' },
      { id: 'attrTitle', section: 'character', type: 'text', label: '派生属性标题', x: 20, y: 130, width: 110, height: 18, text: '派生属性', fontSize: 14, fontWeight: 'bold', color: '#4a9eff', align: 'left' },
      { id: 'attrHP', section: 'character', type: 'attr-row', label: '生命', x: 20, y: 150, width: 140, height: 20, attrLabel: '生命', attrColor: '#ff4444', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrMP', section: 'character', type: 'attr-row', label: '怒气', x: 20, y: 170, width: 140, height: 20, attrLabel: '怒气', attrColor: '#e08c3a', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrAttack', section: 'character', type: 'attr-row', label: '攻击', x: 20, y: 190, width: 140, height: 20, attrLabel: '攻击', attrColor: '#ffaa00', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrDefense', section: 'character', type: 'attr-row', label: '护甲', x: 20, y: 210, width: 140, height: 20, attrLabel: '护甲', attrColor: '#00aaff', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrStamina', section: 'character', type: 'attr-row', label: '体力', x: 20, y: 230, width: 140, height: 20, attrLabel: '体力', attrColor: '#51cf66', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrSpeed', section: 'character', type: 'attr-row', label: '速度', x: 20, y: 250, width: 140, height: 20, attrLabel: '速度', attrColor: '#c9a3ff', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrMightRatio', section: 'character', type: 'attr-row', label: '力量/敏捷', x: 20, y: 270, width: 140, height: 20, attrLabel: '力量/敏捷', attrColor: '#9be36b', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrCoreTitle', section: 'character', type: 'text', label: '个人属性标题', x: 20, y: 300, width: 110, height: 18, text: '个人属性', fontSize: 14, fontWeight: 'bold', color: '#4a9eff', align: 'left' },
      { id: 'attrMight', section: 'character', type: 'attr-row', label: '武力', x: 20, y: 320, width: 140, height: 20, attrLabel: '武力', attrColor: '#ff6b6b', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrConstitution', section: 'character', type: 'attr-row', label: '体质', x: 20, y: 340, width: 140, height: 20, attrLabel: '体质', attrColor: '#e3c46b', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrLeadership', section: 'character', type: 'attr-row', label: '统御', x: 20, y: 360, width: 140, height: 20, attrLabel: '统御', attrColor: '#ffd166', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrIntelligence', section: 'character', type: 'attr-row', label: '谋略', x: 20, y: 380, width: 140, height: 20, attrLabel: '谋略', attrColor: '#c46be3', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'attrPolitics', section: 'character', type: 'attr-row', label: '政治', x: 20, y: 400, width: 140, height: 20, attrLabel: '政治', attrColor: '#8fa8ff', labelColor: '#aaaaaa', fontSize: 13 },
      { id: 'characterPortrait', section: 'character', type: 'portrait', label: '角色立绘', x: 175, y: 48, width: 155, height: 372, bgColor: 'rgba(18,24,32,0.55)', borderColor: 'rgba(196,154,82,0.5)' },
      { id: 'slot_accessory', section: 'character', type: 'equip-slot', label: '饰品', x: 350, y: 60, width: 50, height: 50, slotType: 'accessory', slotLabel: '饰品' },
      { id: 'slot_helmet', section: 'character', type: 'equip-slot', label: '头盔', x: 405, y: 60, width: 50, height: 50, slotType: 'helmet', slotLabel: '头盔' },
      { id: 'slot_necklace', section: 'character', type: 'equip-slot', label: '项链', x: 460, y: 60, width: 50, height: 50, slotType: 'necklace', slotLabel: '项链' },
      { id: 'slot_mainhand', section: 'character', type: 'equip-slot', label: '主手', x: 350, y: 115, width: 50, height: 50, slotType: 'mainhand', slotLabel: '主手' },
      { id: 'slot_armor', section: 'character', type: 'equip-slot', label: '胸甲', x: 405, y: 115, width: 50, height: 50, slotType: 'armor', slotLabel: '胸甲' },
      { id: 'slot_offhand', section: 'character', type: 'equip-slot', label: '副手', x: 460, y: 115, width: 50, height: 50, slotType: 'offhand', slotLabel: '副手' },
      { id: 'slot_ring1', section: 'character', type: 'equip-slot', label: '戒指1', x: 350, y: 170, width: 50, height: 50, slotType: 'ring1', slotLabel: '戒指' },
      { id: 'slot_belt', section: 'character', type: 'equip-slot', label: '腰带', x: 405, y: 170, width: 50, height: 50, slotType: 'belt', slotLabel: '腰带' },
      { id: 'slot_ring2', section: 'character', type: 'equip-slot', label: '戒指2', x: 460, y: 170, width: 50, height: 50, slotType: 'ring2', slotLabel: '戒指' },
      { id: 'slot_trinket1', section: 'character', type: 'equip-slot', label: '饰品1', x: 350, y: 225, width: 50, height: 50, slotType: 'trinket1', slotLabel: '饰品' },
      { id: 'slot_pants', section: 'character', type: 'equip-slot', label: '裤子', x: 405, y: 225, width: 50, height: 50, slotType: 'pants', slotLabel: '裤子' },
      { id: 'slot_trinket2', section: 'character', type: 'equip-slot', label: '饰品2', x: 460, y: 225, width: 50, height: 50, slotType: 'trinket2', slotLabel: '饰品' },
      { id: 'slot_instrument', section: 'character', type: 'equip-slot', label: '器械', x: 350, y: 280, width: 50, height: 50, slotType: 'instrument', slotLabel: '器械' },
      { id: 'slot_boots', section: 'character', type: 'equip-slot', label: '鞋子', x: 405, y: 280, width: 50, height: 50, slotType: 'boots', slotLabel: '鞋子' },
      { id: 'slot_mount', section: 'character', type: 'equip-slot', label: '坐骑', x: 460, y: 280, width: 50, height: 50, slotType: 'mount', slotLabel: '坐骑' },
      { id: 'bagTitle', section: 'inventory', type: 'text', label: '背包标题', x: 545, y: 14, width: 160, height: 24, text: '背包', fontSize: 18, fontWeight: 'bold', color: '#4a9eff', align: 'left' },
      { id: 'bagSlotCount', section: 'inventory', type: 'text', label: '槽位数', x: 767, y: 17, width: 130, height: 16, text: '0/30', fontSize: 12, color: '#cccccc', align: 'right' },
      { id: 'bagSeparator', section: 'inventory', type: 'line', label: '背包分隔线', x: 544, y: 42, width: 426, height: 1, color: '#4a9eff' },
      { id: 'filterAll', section: 'inventory', type: 'button', label: '全部', x: 905, y: 63, width: 60, height: 26, text: '全部', fontSize: 11 },
      { id: 'filterEquip', section: 'inventory', type: 'button', label: '装备', x: 905, y: 103, width: 60, height: 26, text: '装备', fontSize: 11 },
      { id: 'filterConsume', section: 'inventory', type: 'button', label: '消耗品', x: 905, y: 145, width: 60, height: 26, text: '消耗品', fontSize: 11 },
      { id: 'filterMaterial', section: 'inventory', type: 'button', label: '材料', x: 905, y: 183, width: 60, height: 26, text: '材料', fontSize: 11 },
      { id: 'filterQuest', section: 'inventory', type: 'button', label: '任务', x: 905, y: 224, width: 60, height: 26, text: '任务', fontSize: 11 },
      { id: 'slotGrid', section: 'inventory', type: 'slot-grid', label: '物品格子', x: 545, y: 62, width: 330, height: 270, cols: 6, rows: 5, slotSize: 50, slotPadding: 5 },
      { id: 'scrollbar', section: 'inventory', type: 'scrollbar', label: '滚动条', x: 885, y: 62, width: 10, height: 260 },
      { id: 'bagGoldRow', section: 'inventory', type: 'text', label: '金币', x: 615, y: 350, width: 180, height: 20, text: '💰 0 金币', fontSize: 13, fontWeight: 'bold', color: '#FFD700', align: 'left' },
      { id: 'closeButton', type: 'button', label: '关闭按钮', x: 945, y: 8, width: 30, height: 26, text: '✕', fontSize: 13, color: '#ffe9e9', bgColor: 'rgba(120, 40, 40, 0.85)', borderColor: 'rgba(196, 154, 82, 0.8)' }
    ]
  },
  {
    // 玩家 HUD 面板：内部件（头像/昵称/血条/蓝条）按 parts 单独编辑，运行时按 type 消费
    // （部件缺失 = 游戏内隐藏该部件）；底板圆角为面板级字段。位置/大小在 UI 编辑器 hud-panel 条目。
    id: 'hudPanel', name: '玩家HUD', width: 230, height: 78,
    backgroundColor: 'rgba(0, 0, 0, 0.45)', borderColor: 'rgba(255, 255, 255, 0.25)', borderWidth: 1,
    cornerRadius: 8,
    parts: [
      { id: 'avatar', type: 'hud-avatar', label: '头像', x: 8, y: 11, width: 56, height: 56, ringColor: '#d4af37', ringWidth: 2 },
      { id: 'name', type: 'hud-name', label: '昵称', x: 72, y: 8, width: 140, height: 16, color: '#ffffff', fontSize: 14, fontWeight: 'bold' },
      { id: 'hpBar', type: 'hud-hp', label: '血条', x: 72, y: 30, width: 140, height: 14, fillColor: '', backgroundColor: '#3a0000', borderColor: '#000000' },
      { id: 'mpBar', type: 'hud-mp', label: '蓝条', x: 72, y: 50, width: 140, height: 14, fillColor: '#2288ff', backgroundColor: '#00163a', borderColor: '#000000' }
    ]
  },
  // 指挥面板：标题/状态行/五档指令/七档阵型/士气/曾经拥有/亲卫格/滚动条均为独立部件。
  // 默认定义与旧配置迁移共用 src/ui/CompanionListPanel.js 的同一套公式。
  createCompanionPanelDefaultDefinition()
];

// 玩家 HUD 面板（运行时 PlayerStatusHUD 消费；编辑器提供选择/恢复入口）
const HUD_PANEL_ID = 'hudPanel';

// 部件类型注册表（用于新增部件时的选项）
const PART_TYPES = {
  'text': { label: '文本', defaults: { text: '文本', fontSize: 14, color: '#ffffff', align: 'left', fontWeight: 'normal' } },
  'line': { label: '分隔线', defaults: { color: '#4a9eff' } },
  'panel': { label: '面板块', defaults: { bgColor: '#1a2f55', borderColor: '#3a4a7e' } },
  'button': { label: '按钮', defaults: { text: '按钮', fontSize: 12, color: '#ffffff', bgColor: '#3a4a7e', borderColor: '#666' } },
  'equip-slot': { label: '装备槽', defaults: { slotType: 'accessory', slotLabel: '装备槽', slotBgColor: 'rgba(30,30,30,0.9)', slotBorderColor: '#555' } },
  'slot-grid': { label: '物品格子', defaults: { cols: 6, rows: 4, slotSize: 50, slotPadding: 5, slotBgColor: 'rgba(50,50,50,0.8)', slotBorderColor: '#666' } },
  'attr-row': { label: '属性行', defaults: { attrLabel: '属性', attrColor: '#ffffff', labelColor: '#aaaaaa', fontSize: 13 } },
  'scrollbar': { label: '滚动条', defaults: { trackColor: 'rgba(255,255,255,0.1)', thumbColor: 'rgba(255,255,255,0.4)' } },
  'icon': { label: '图标', defaults: { icon: '⚔️', fontSize: 24 } },
  'progress-bar': { label: '进度条', defaults: { fillColor: '#4CAF50', bgColor: '#333', borderColor: '#666', value: 0.7 } },
  'image': { label: '图片', defaults: { src: '', imageMode: 'contain' } },
  // 角色立绘：运行时由场景把玩家实体（含装备外观）实时画进该矩形，编辑器只画占位框
  'portrait': { label: '角色立绘', defaults: { bgColor: 'rgba(18,24,32,0.55)', borderColor: 'rgba(196,154,82,0.5)' } },
  // 玩家 HUD 面板专属部件：运行时 PlayerStatusHUD 按 type 消费（部件缺失 = 隐藏该元素）
  'hud-avatar': { label: 'HUD头像', defaults: { ringColor: '#d4af37', ringWidth: 2 } },
  'hud-name': { label: 'HUD昵称', defaults: { color: '#ffffff', fontSize: 14, fontWeight: 'bold' } },
  'hud-hp': { label: 'HUD血条', defaults: { fillColor: '', backgroundColor: '#3a0000', borderColor: '#000000' } },
  'hud-mp': { label: 'HUD蓝条', defaults: { fillColor: '#2288ff', backgroundColor: '#00163a', borderColor: '#000000' } },
  // 独立亲卫列表面板专属部件：运行时 CompanionListPanel 按 type 消费（缺失 = 内置默认观感）
  'player-cell': { label: '主将格', defaults: { bgColor: 'rgba(38, 48, 78, 0.75)', borderColor: '#c49a52', selectedBgColor: 'rgba(74, 58, 29, 0.9)', selectedBorderColor: '#ffe785' } },
  'member-cell': { label: '将领格', defaults: { columns: 3, bgColor: 'rgba(26, 47, 85, 0.6)', borderColor: 'rgba(196, 154, 82, 0.45)', selectedBgColor: 'rgba(74, 58, 29, 0.9)', selectedBorderColor: '#ffe785' } },
  // 指挥面板专属：每个按钮都是独立部件，可单独改文字/位置/尺寸/四态配色。
  'command-button': { label: '指令按钮', defaults: { text: '指令', command: 'escort', fontSize: 11, color: '#b9c4dd', bgColor: '#233055', borderColor: '#3a4a7e', activeBgColor: '#4a3a1d', activeBorderColor: '#c9a227', activeTextColor: '#f0d27a', lockedBgColor: '#2a2a2a', lockedBorderColor: '#2a2a2a', lockedTextColor: '#777777', cornerRadius: 4 } },
  'formation-button': { label: '阵型按钮', defaults: { text: '阵型', formation: 'square', fontSize: 11, color: '#b9c4dd', bgColor: '#233055', borderColor: '#3a4a7e', activeBgColor: '#4a3a1d', activeBorderColor: '#c9a227', activeTextColor: '#f0d27a', cornerRadius: 4 } },
  'former-tab': { label: '曾经拥有标签', defaults: { text: '曾经拥有', fontSize: 11, color: '#b9c4dd', bgColor: '#233055', borderColor: '#3a4a7e', activeBgColor: '#4a3a1d', activeBorderColor: '#c9a227', activeTextColor: '#f0d27a', cornerRadius: 4 } },
  'morale': { label: '士气文本', defaults: { text: '士气', fontSize: 11, fontWeight: 'normal', color: '#9aa7c2', lockedColor: '#e0a53c', align: 'right' } }
};

export class PanelEditor {
  /**
   * @param {HTMLElement} container - 编辑器挂载容器
   * @param {Object} options
   * @param {string} [options.gameId='sanguo_zhangjiao']
   */
  constructor(container, options = {}) {
    this.container = container;
    this.gameId = options.gameId || 'sanguo_zhangjiao';
    this.configPath = `example/${this.gameId}/config/PanelLayout.json`;

    // 面板列表
    this.panels = JSON.parse(JSON.stringify(DEFAULT_PANELS));
    // 当前选中的面板 tab 索引
    this.activePanelIndex = 0;
    // 当前选中的主部件（用于属性编辑/单部件缩放）
    this.selectedPartId = null;
    // 多选集合；单选时也保持与 selectedPartId 同步。
    this.selectedPartIds = new Set();
    // 拖拽状态（单选/多选移动、框选或面板缩放）
    this._dragState = null;
    // 方向键按住状态：每个方向独立计时，支持斜向微调。
    this._arrowKeyHolds = new Map();
    this._arrowHistorySnapshot = null;
    this._arrowHistoryChanged = false;
    // 与场景编辑器一致的快照历史：仅保存真实布局数据，不保存选中/拖拽临时状态。
    this.undoStack = [];
    this.redoStack = [];
    this.maxHistorySize = 50;
    // 画布缩放
    this.scale = 1;

    // 显隐/锁定为编辑器状态：按 gameId 存 localStorage，不写入 PanelLayout.json
    this._editorStateKey = `yijian18.pe.editorState.${this.gameId}`;
    // 编辑器里删除过的内置面板 id：避免下次加载被「补齐默认面板」重新加回
    this._removedPanelIds = new Set();

    this._initialized = false;
  }

  /** 获取当前激活的面板 */
  get activePanel() {
    return this.panels[this.activePanelIndex] || null;
  }

  // ─── 显隐/锁定状态持久化（localStorage，与 UI 编辑器同模式） ─────────────

  /** 读取原始编辑器状态记录；无法解析时返回 null。 */
  _readEditorState() {
    try {
      const state = JSON.parse(localStorage.getItem(this._editorStateKey) || 'null');
      return state && typeof state === 'object' ? state : null;
    } catch (e) {
      return null;
    }
  }

  /** 把持久化状态应用到当前面板部件的 editorHidden/editorLocked（存储为唯一事实来源）。 */
  _applyEditorState(state = this._readEditorState()) {
    const panelState = state?.panels;
    if (!panelState || typeof panelState !== 'object') return;
    for (const panel of this.panels) {
      const partsState = panelState[panel.id];
      for (const part of panel.parts || []) {
        delete part.editorHidden;
        delete part.editorLocked;
        const flags = partsState?.[part.id];
        if (!flags) continue;
        if (flags.hidden === true) part.editorHidden = true;
        if (flags.locked === true) part.editorLocked = true;
      }
    }
  }

  /** 写入部件显隐/锁定 + 已删除内置面板记录。 */
  _saveEditorState() {
    const panels = {};
    for (const panel of this.panels) {
      const partsState = {};
      for (const part of panel.parts || []) {
        if (part.editorHidden !== true && part.editorLocked !== true) continue;
        partsState[part.id] = {
          ...(part.editorHidden === true ? { hidden: true } : {}),
          ...(part.editorLocked === true ? { locked: true } : {})
        };
      }
      panels[panel.id] = partsState;
    }
    const state = { panels, removedPanels: [...this._removedPanelIds] };
    try {
      localStorage.setItem(this._editorStateKey, JSON.stringify(state));
    } catch (e) {
      // 隐私模式/存储满等情况忽略：显隐锁定降级为本次会话有效
    }
  }

  _createHistorySnapshot() {
    return JSON.stringify({ panels: this.panels, activePanelIndex: this.activePanelIndex });
  }

  _commitHistorySnapshot(snapshot) {
    if (!snapshot || snapshot === this._createHistorySnapshot()) return false;
    this.undoStack.push(snapshot);
    if (this.undoStack.length > this.maxHistorySize) this.undoStack.shift();
    this.redoStack = [];
    this._updateHistoryButtons();
    return true;
  }

  /** 保存当前变更前的状态；调用方应确保后续确实会修改布局。 */
  saveHistory() {
    this.undoStack.push(this._createHistorySnapshot());
    if (this.undoStack.length > this.maxHistorySize) this.undoStack.shift();
    this.redoStack = [];
    this._updateHistoryButtons();
    return true;
  }

  resetHistory() {
    this.undoStack = [];
    this.redoStack = [];
    this._updateHistoryButtons();
  }

  _restoreHistorySnapshot(snapshot) {
    const state = JSON.parse(snapshot);
    this.panels = state.panels;
    this.activePanelIndex = Math.max(0, Math.min(state.activePanelIndex || 0, this.panels.length - 1));
    this._dragState = null;
    this._clearArrowKeyHolds(false);
    this._clearSelection();
    // 显隐/锁定不参与撤销历史，恢复后仍以持久化状态为准
    this._applyEditorState();
    this._render();
  }

  undo() {
    if (this.undoStack.length === 0) return;
    this.redoStack.push(this._createHistorySnapshot());
    this._restoreHistorySnapshot(this.undoStack.pop());
    this._showToast('↶ 已撤销');
  }

  redo() {
    if (this.redoStack.length === 0) return;
    this.undoStack.push(this._createHistorySnapshot());
    this._restoreHistorySnapshot(this.redoStack.pop());
    this._showToast('↷ 已重做');
  }

  _updateHistoryButtons() {
    const undoButton = this.container?.querySelector('#pe-undo');
    const redoButton = this.container?.querySelector('#pe-redo');
    if (undoButton) undoButton.disabled = this.undoStack.length === 0;
    if (redoButton) redoButton.disabled = this.redoStack.length === 0;
  }

  /** 初始化 */
  async init() {
    if (this._initialized) return;
    this._initialized = true;
    const editorState = this._readEditorState();
    this._removedPanelIds = new Set(Array.isArray(editorState?.removedPanels) ? editorState.removedPanels : []);
    await this._loadFromFile();
    this._applyEditorState(editorState);
    this.resetHistory();
    this._buildUI();
    this._render();
  }

  /** 从文件加载 */
  async _loadFromFile() {
    try {
      const res = await fetch('/api/read-file?path=' + encodeURIComponent(this.configPath));
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok && data.content) {
        const parsed = JSON.parse(data.content);
        if (Array.isArray(parsed.panels) && parsed.panels.length > 0) {
          // 以文件为准，并补齐默认面板中文件缺失的项（如「亲卫队操作」管理面板）；
          // 编辑器里主动删除过的内置面板不再补回
          const savedIds = new Set(parsed.panels.map(panel => panel?.id).filter(Boolean));
          const missing = DEFAULT_PANELS
            .filter(definition => !savedIds.has(definition.id) && !this._removedPanelIds.has(definition.id))
            .map(definition => JSON.parse(JSON.stringify(definition)));
          this.panels = [...parsed.panels, ...missing];
        }
        // 旧指挥面板只存了 commandBar/stats 等容器级部件；首次打开拆成独立元素。
        // partSchemaVersion=2 后不再自动补件，用户删除的元素保持删除。
        for (const panel of this.panels) migrateCompanionPanelDefinition(panel);
      }
    } catch (e) {
      console.warn('PanelEditor: 加载配置失败，使用默认值', e);
    }
  }

  /** 保存到文件（显隐/锁定为编辑器状态，落盘前剥离） */
  async save() {
    const sanitizePanel = panel => ({
      ...panel,
      parts: (panel.parts || []).map(({ editorHidden, editorLocked, ...rest }) => rest)
    });
    const content = JSON.stringify({ panels: this.panels.map(sanitizePanel) }, null, 2);
    try {
      await replaceCanonicalFile(this.configPath, content);
      this._showToast('✅ 已保存到 ' + this.configPath);
      // 通知运行中的游戏热重载面板观感（ScenePanelLayout 监听，免刷新页面）
      window.dispatchEvent(new CustomEvent('yijian18:ui-layout-changed', {
        detail: { sources: ['panellayout'] }
      }));
    } catch (e) {
      this._showToast('❌ 保存失败: ' + e.message, true);
    }
  }

  /** 构建 UI */
  _buildUI() {
    this.container.innerHTML = `
      <div class="pe-root">
        <div class="pe-toolbar">
          <div class="pe-tab-actions">
            <button id="pe-save" class="primary">💾 保存</button>
            <button id="pe-undo" title="撤销 (Ctrl/⌘+Z)">↶ 撤销</button>
            <button id="pe-redo" title="重做 (Ctrl/⌘+Shift+Z 或 Ctrl+Y)">↷ 重做</button>
            <button id="pe-add-panel" title="新增面板">＋面板</button>
          </div>
          <div class="pe-tabs" id="pe-tabs"></div>
        </div>
        <div class="pe-main">
          <div class="pe-list" id="pe-list">
            <h4>部件列表</h4>
            <div id="pe-list-items"></div>
          </div>
          <div class="pe-resizer" id="pe-resizer-left" title="拖动调整部件列表宽度"></div>
          <div class="pe-canvas-wrap">
            <div class="pe-canvas-toolbar">
              <button id="pe-add-part">＋部件</button>
              <button id="pe-del-part">🗑️ 删除部件</button>
              <button id="pe-dup-part">📋 复制部件</button>
              <span class="pe-zoom-info" id="pe-zoom-info">100%</span>
            </div>
            <div class="pe-canvas-container" id="pe-canvas-container">
              <canvas id="pe-canvas"></canvas>
            </div>
          </div>
          <div class="pe-resizer" id="pe-resizer-right" title="拖动调整属性面板宽度"></div>
          <div class="pe-props" id="pe-props">
            <h4>属性</h4>
            <div class="pe-prop-empty">选择一个部件</div>
          </div>
        </div>
        <div class="pe-status" id="pe-status"></div>
      </div>
    `;
    this._injectStyles();
    this._bindEvents();
  }


  /** 注入样式 */
  _injectStyles() {
    if (document.getElementById('pe-styles')) return;
    const style = document.createElement('style');
    style.id = 'pe-styles';
    style.textContent = `
      .pe-root { display:flex; flex-direction:column; height:100%; background:#0d1326; color:#fff; }
      .pe-toolbar { display:flex; align-items:center; padding:8px 16px; background:#16213e; border-bottom:1px solid #2a3a5e; flex-wrap:wrap; gap:8px; }
      .pe-tabs { display:flex; gap:4px; flex-wrap:wrap; }
      .pe-tabs .pe-tab { padding:6px 14px; background:#3a4a7e; border:none; border-radius:4px 4px 0 0; color:#fff; cursor:pointer; font-size:12px; position:relative; }
      .pe-tabs .pe-tab.active { background:#4CAF50; color:#000; }
      .pe-tabs .pe-tab .pe-tab-close { position:absolute; top:2px; right:4px; font-size:10px; color:#f88; cursor:pointer; display:none; }
      .pe-tabs .pe-tab:hover .pe-tab-close { display:inline; }
      .pe-tab-actions button { padding:6px 12px; background:#3a4a7e; border:none; border-radius:4px; color:#fff; cursor:pointer; font-size:12px; }
      .pe-tab-actions button.primary { background:#4CAF50; color:#000; font-weight:bold; }
      .pe-tab-actions button:disabled { opacity:0.45; cursor:not-allowed; }
      .pe-main { flex:1; display:flex; overflow:hidden; }
      .pe-list { width:210px; min-width:210px; background:#111a30; border-right:1px solid #2a3a5e; padding:12px 10px; overflow-y:auto; }
      .pe-list h4 { color:#4CAF50; margin-bottom:8px; }
      .pe-list-empty { color:#778; font-size:12px; padding:6px 2px; }
      .pe-list-item { display:flex; align-items:center; gap:3px; padding:3px 4px; margin:1px 0; border-radius:3px; cursor:pointer; font-size:12px; background:#16213e; }
      .pe-list-item:hover { background:#1d2a49; }
      .pe-list-item.selected { background:#3a4a2a; outline:1px solid #4CAF50; }
      .pe-list-item.hidden { opacity:0.5; }
      .pe-list-btn { flex-shrink:0; width:22px; height:20px; padding:0; font-size:11px; background:#2a3a5e; border:1px solid #5574ad; border-radius:3px; cursor:pointer; color:#fff; line-height:1; }
      .pe-list-btn.visibility.off { background:#3a3a3a; border-color:#666; opacity:0.8; }
      .pe-list-btn.lock.on { background:#5a2a2a; border-color:#c0504a; }
      .pe-list-name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#cfe3ff; }
      .pe-list-type { flex-shrink:0; color:#667; font-size:10px; }
      .pe-resizer { flex-shrink:0; width:6px; cursor:col-resize; background:#16213e; }
      .pe-resizer:hover, .pe-resizer.active { background:#4CAF50; }
      .pe-canvas-wrap { flex:1; display:flex; flex-direction:column; overflow:hidden; }
      .pe-canvas-toolbar { display:flex; gap:8px; padding:6px 12px; background:#111a30; border-bottom:1px solid #2a3a5e; align-items:center; }
      .pe-canvas-toolbar button { padding:4px 10px; background:#3a4a7e; border:none; border-radius:3px; color:#fff; cursor:pointer; font-size:12px; }
      .pe-canvas-toolbar button:hover { background:#4a5a9e; }
      .pe-zoom-info { font-size:11px; color:#8aa; margin-left:auto; }
      .pe-canvas-container { flex:1; overflow:auto; background:#070b18; padding:20px; }
      .pe-canvas-container canvas { border:1px solid #4CAF50; cursor:default; }
      .pe-props { width:280px; background:#111a30; border-left:1px solid #2a3a5e; padding:14px; overflow-y:auto; }
      .pe-props h4 { color:#4CAF50; margin-bottom:10px; }
      .pe-prop-empty { color:#778; font-size:13px; }
      .pe-prop-hint { font-size:11px; color:#7a8ca8; line-height:1.5; margin-top:4px; }
      .pe-prop-button { margin-top:8px; width:100%; padding:6px 10px; background:#3a4a7e; border:none; border-radius:4px; color:#fff; cursor:pointer; font-size:12px; }
      .pe-prop-button:hover { background:#4a5a9e; }
      .pe-prop-row input:disabled { opacity:0.6; cursor:not-allowed; }
      .pe-prop-section { margin-bottom:12px; border-bottom:1px solid #2a3a5e; padding-bottom:8px; }
      .pe-prop-section-title { font-size:11px; color:#6a8; margin-bottom:6px; text-transform:uppercase; }
      .pe-prop-row { display:flex; align-items:center; margin-bottom:6px; gap:6px; }
      .pe-prop-row label { width:60px; font-size:11px; color:#9ab; flex-shrink:0; }
      .pe-prop-row input, .pe-prop-row select { flex:1; background:#0a1020; border:1px solid #2a3a5e; color:#fff; padding:4px 6px; border-radius:3px; font-size:12px; min-width:0; }
      .pe-prop-row input[type="color"] { width:32px; height:24px; padding:0; border:none; }
      .pe-status { padding:6px 16px; font-size:12px; color:#8aa; background:#0a1020; min-height:24px; }
      .pe-toast { position:fixed; top:20px; right:20px; padding:10px 16px; background:#333; border:1px solid #4CAF50; border-radius:6px; color:#fff; font-size:13px; z-index:9999; transition:opacity 0.3s; }
      .pe-toast.error { border-color:#f44; }
      .pe-layer-menu { position:fixed; z-index:10000; min-width:100px; background:#16213e; border:1px solid #5574ad; border-radius:4px; box-shadow:0 6px 18px rgba(0,0,0,0.55); overflow:hidden; padding:3px 0; }
      .pe-layer-menu button { display:block; width:100%; padding:6px 16px; background:none; border:none; color:#cfe3ff; font-size:12px; text-align:left; cursor:pointer; }
      .pe-layer-menu button:hover { background:#3a4a7e; color:#fff; }
    `;
    document.head.appendChild(style);
  }

  /** 绑定事件 */
  _bindEvents() {
    // 保存
    const saveButton = this.container.querySelector('#pe-save');
    saveButton.addEventListener('click', async () => {
      saveButton.disabled = true;
      try {
        await this.save();
      } finally {
        saveButton.disabled = false;
      }
    });
    this.container.querySelector('#pe-undo').addEventListener('click', () => this.undo());
    this.container.querySelector('#pe-redo').addEventListener('click', () => this.redo());
    // 新增面板
    this.container.querySelector('#pe-add-panel').addEventListener('click', () => this._addPanel());
    // 新增部件
    this.container.querySelector('#pe-add-part').addEventListener('click', () => this._addPart());
    // 删除部件
    this.container.querySelector('#pe-del-part').addEventListener('click', () => this._deletePart());
    // 复制部件
    this.container.querySelector('#pe-dup-part').addEventListener('click', () => this._duplicatePart());
    // 左右面板宽度拖拽
    this._setupResizer(this.container.querySelector('#pe-resizer-left'), this.container.querySelector('#pe-list'), 160, 400);
    this._setupResizer(this.container.querySelector('#pe-resizer-right'), this.container.querySelector('#pe-props'), 220, 440);

    // Canvas 交互
    const canvas = this.container.querySelector('#pe-canvas');
    canvas.addEventListener('mousedown', (e) => this._onMouseDown(e));
    canvas.addEventListener('mousemove', (e) => this._onMouseMove(e));
    // 右键：命中部件弹出层次菜单（置顶/上一层/下一层/置底）
    canvas.addEventListener('contextmenu', (e) => this._onCanvasContextMenu(e));
    // 方向键微调：非表单输入焦点下由编辑器消费，防止页面滚动。
    this._onKeyDownBound = (e) => this._onKeyDown(e);
    this._onKeyUpBound = (e) => this._onKeyUp(e);
    this._onWindowBlurBound = () => this._clearArrowKeyHolds();
    window.addEventListener('keydown', this._onKeyDownBound);
    window.addEventListener('keyup', this._onKeyUpBound);
    window.addEventListener('blur', this._onWindowBlurBound);
    // mouseup 和拖拽中的 mousemove 绑在 window（见 _onMouseDown）
  }

  /** 渲染整个编辑器 */
  _render() {
    this._renderTabs();
    this._renderPartList();
    this._renderCanvas();
    this._renderProps();
    this._updateHistoryButtons();
  }

  /** 渲染左侧部件列表（显隐 👁 / 锁定 🔒，与 UI 编辑器控件列表同模式） */
  _renderPartList() {
    const listEl = this.container.querySelector('#pe-list-items');
    if (!listEl) return;
    const panel = this.activePanel;
    if (!panel) {
      listEl.innerHTML = '<div class="pe-list-empty">无面板</div>';
      return;
    }
    listEl.innerHTML = panel.parts.map(part => {
      const hidden = part.editorHidden === true;
      const locked = part.editorLocked === true;
      const selected = this.selectedPartIds.has(part.id);
      return `
        <div class="pe-list-item${selected ? ' selected' : ''}${hidden ? ' hidden' : ''}" data-list-part="${part.id}">
          <button class="pe-list-btn visibility${hidden ? ' off' : ''}" data-list-action="visibility" title="${hidden ? '在编辑器中显示' : '在编辑器中隐藏'}">${hidden ? '🚫' : '👁'}</button>
          <button class="pe-list-btn lock${locked ? ' on' : ''}" data-list-action="lock" title="${locked ? '已锁定，点击解锁' : '未锁定，点击锁定'}">${locked ? '🔒' : '🔓'}</button>
          <span class="pe-list-name" title="${part.id}">${part.label || part.id}</span>
          <span class="pe-list-type">${part.type}</span>
        </div>`;
    }).join('');

    listEl.querySelectorAll('.pe-list-item').forEach(item => {
      item.addEventListener('click', (e) => {
        const part = panel.parts.find(candidate => candidate.id === item.dataset.listPart);
        if (!part) return;
        const action = e.target.closest('[data-list-action]')?.dataset.listAction;
        if (action === 'visibility') {
          part.editorHidden = part.editorHidden !== true;
          if (part.editorHidden) {
            this.selectedPartIds.delete(part.id);
            if (this.selectedPartId === part.id) {
              this.selectedPartId = this._getSelectedParts().slice(-1)[0]?.id || null;
            }
          }
          this._saveEditorState();
        } else if (action === 'lock') {
          part.editorLocked = part.editorLocked !== true;
          this._saveEditorState();
        } else {
          this._setSelection([part], part.id);
        }
        this._render();
      });
    });
  }

  /** 左右面板宽度拖拽（仿场景编辑器 resizer） */
  _setupResizer(resizer, panelEl, minWidth, maxWidth) {
    if (!resizer || !panelEl) return;
    let startX = 0;
    let startWidth = 0;
    const onMouseDown = (e) => {
      e.preventDefault();
      startX = e.clientX;
      startWidth = panelEl.offsetWidth;
      resizer.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };
    const onMouseMove = (e) => {
      const side = resizer.id === 'pe-resizer-left' ? 'left' : 'right';
      const dx = e.clientX - startX;
      const width = Math.max(minWidth, Math.min(maxWidth, side === 'left' ? startWidth + dx : startWidth - dx));
      panelEl.style.width = `${width}px`;
      panelEl.style.minWidth = `${width}px`;
    };
    const onMouseUp = () => {
      resizer.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
    resizer.addEventListener('mousedown', onMouseDown);
  }

  /** 渲染面板 tab 栏 */
  _renderTabs() {
    const tabsEl = this.container.querySelector('#pe-tabs');
    tabsEl.innerHTML = this.panels.map((p, i) => `
      <button class="pe-tab ${i === this.activePanelIndex ? 'active' : ''}" data-index="${i}">
        ${p.name}
        <span class="pe-tab-close" data-close="${i}">×</span>
      </button>
    `).join('');

    // Tab 点击
    tabsEl.querySelectorAll('.pe-tab').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (e.target.classList.contains('pe-tab-close')) return;
        this.activePanelIndex = parseInt(btn.dataset.index);
        this._clearSelection();
        this._render();
      });
    });
    // Tab 关闭(删除面板)
    tabsEl.querySelectorAll('.pe-tab-close').forEach(span => {
      span.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(span.dataset.close);
        this._deletePanel(idx);
      });
    });
  }


  /** 渲染 Canvas 预览 */
  _renderCanvas() {
    const panel = this.activePanel;
    if (!panel) return;

    const canvas = this.container.querySelector('#pe-canvas');

    // 固定 100% 大小，不自动缩放，超出容器靠滚动
    this.scale = 1;

    const cw = panel.width;
    const ch = panel.height;
    canvas.width = cw;
    canvas.height = ch;
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.scale(this.scale, this.scale);

    // 面板背景（玩家HUD 走下方专属圆角底板，其余方角）
    if (panel.id !== HUD_PANEL_ID) {
      ctx.fillStyle = panel.backgroundColor || 'rgba(0,0,0,0.85)';
      ctx.fillRect(0, 0, panel.width, panel.height);
      ctx.strokeStyle = panel.borderColor || '#4a9eff';
      ctx.lineWidth = panel.borderWidth || 2;
      ctx.strokeRect(0, 0, panel.width, panel.height);
    }

    // 玩家 HUD 面板：圆角底板（部件——头像/昵称/血条/蓝条——由通用部件循环渲染，可单独选中编辑）
    if (panel.id === HUD_PANEL_ID) {
      this._renderHudBasePlate(ctx, panel);
    }

    // 渲染所有部件（编辑器中隐藏的部件跳过；显隐/锁定仅编辑态，不写入 JSON）
    for (const part of panel.parts) {
      if (part.editorHidden === true) continue;
      this._renderPart(ctx, part, panel);
    }
    // 指挥面板动态示例：状态行/士气需要显示数值；标题和其他文本已由通用 text 绘制。
    if (panel.id === 'companionListPanel') this._renderCompanionDynamicPreview(ctx, panel);

    // 面板边缘拖拽手柄（右边/下边/右下角）
    const edgeSize = 6;
    ctx.fillStyle = 'rgba(76,175,80,0.5)';
    // 右边缘
    ctx.fillRect(panel.width - edgeSize, 0, edgeSize, panel.height);
    // 下边缘
    ctx.fillRect(0, panel.height - edgeSize, panel.width, edgeSize);
    // 右下角（更明显）
    ctx.fillStyle = '#4CAF50';
    ctx.fillRect(panel.width - 10, panel.height - 10, 10, 10);

    // 选中部件框（多选时逐个显示，单选才显示缩放手柄）
    const selectedParts = this._getSelectedParts();
    if (selectedParts.length > 0) {
      ctx.strokeStyle = '#ff0';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      for (const part of selectedParts) {
        ctx.strokeRect(part.x - 1, part.y - 1, part.width + 2, part.height + 2);
      }
      ctx.setLineDash([]);
      if (selectedParts.length === 1) {
        const sel = selectedParts[0];
        ctx.fillStyle = '#ff0';
        ctx.fillRect(sel.x + sel.width - 4, sel.y + sel.height - 4, 8, 8);
      }
    }

    // 鼠标左键在空白区按住拖动时显示虚线框选区域。
    if (this._dragState?.mode === 'marquee') {
      const rect = this._getMarqueeRect(this._dragState);
      ctx.fillStyle = 'rgba(76, 175, 80, 0.12)';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = '#4CAF50';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
      ctx.setLineDash([]);
    }

    ctx.restore();
    this.container.querySelector('#pe-zoom-info').textContent = '100%';
  }

  /**
   * 玩家 HUD 面板底板预览：圆角底板（配色/圆角随表单）。
   * 内部件（头像/昵称/血条/蓝条）走通用部件渲染，可单独选中/拖拽/改属性。
   */
  _renderHudBasePlate(ctx, panel) {
    const radius = Math.max(0, Number(panel.cornerRadius) || 0) || 8;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, panel.width, panel.height, radius);
    ctx.fillStyle = panel.backgroundColor || 'rgba(0, 0, 0, 0.45)';
    ctx.fill();
    ctx.strokeStyle = panel.borderColor || 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = Number.isFinite(panel.borderWidth) ? panel.borderWidth : 1;
    ctx.stroke();
    ctx.restore();
  }

  /** HUD 预览辅助：画单条（边框 + 底 + 填充 + 数值文字，与运行时 HealthBar/ManaBar 同款）。 */
  _drawPreviewBar(ctx, x, y, width, height, pct, text, bgColor, borderColor, fillColor) {
    const border = 2;
    const pad = 2;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = border;
    ctx.strokeRect(x, y, width, height);
    const innerX = x + border + pad;
    const innerY = y + border + pad;
    const innerW = Math.max(0, width - (border + pad) * 2);
    const innerH = Math.max(0, height - (border + pad) * 2);
    ctx.fillStyle = bgColor;
    ctx.fillRect(innerX, innerY, innerW, innerH);
    ctx.fillStyle = fillColor;
    ctx.fillRect(innerX, innerY, innerW * pct, innerH);
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 3;
    ctx.fillText(text, x + width / 2, y + height / 2);
    ctx.shadowBlur = 0;
  }

  /** 渲染单个部件（panel 用于面板专属预览语义，如亲卫队状态行示例数字）。 */
  _renderPart(ctx, part, panel = null) {
    const { x, y, width, height } = part;

    switch (part.type) {
      case 'text': {
        // stats 的动态数值在 _renderCompanionDynamicPreview 中绘制，避免重复文字。
        if (panel?.id === 'companionListPanel' && (part.id === 'stats' || part.role === 'stats')) break;
        ctx.fillStyle = part.color || '#ffffff';
        ctx.font = `${part.fontWeight || 'normal'} ${part.fontSize || 14}px Arial`;
        ctx.textAlign = part.align || 'left';
        ctx.textBaseline = 'top';
        const tx = part.align === 'center' ? x + width / 2 : part.align === 'right' ? x + width : x;
        ctx.fillText(part.text || '', tx, y);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        break;
      }

      case 'line':
        ctx.strokeStyle = part.color || '#4a9eff';
        ctx.lineWidth = height || 1;
        ctx.beginPath();
        ctx.moveTo(x, y + height / 2);
        ctx.lineTo(x + width, y + height / 2);
        ctx.stroke();
        break;

      case 'panel': {
        ctx.fillStyle = part.bgColor || '#1a2f55';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = part.borderColor || '#3a4a7e';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, width, height);
        if (part.label) {
          ctx.fillStyle = 'rgba(255,255,255,0.6)';
          ctx.font = '10px Arial';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(part.label, x + 4, y + 4);
          ctx.textAlign = 'left';
        }
        break;
      }

      case 'button': {
        ctx.fillStyle = part.bgColor || '#3a4a7e';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = part.borderColor || '#666';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, width, height);
        ctx.fillStyle = part.color || '#ffffff';
        ctx.font = `${part.fontSize || 12}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(part.text || '', x + width / 2, y + height / 2);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        break;
      }

      case 'equip-slot':
        ctx.fillStyle = part.slotBgColor || 'rgba(30,30,30,0.9)';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = part.slotBorderColor || '#555';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x, y, width, height);
        // 槽位名称
        ctx.fillStyle = '#888';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(part.slotLabel || '', x + width / 2, y + height / 2);
        ctx.textAlign = 'left';
        break;

      case 'slot-grid': {
        const cols = part.cols || 6;
        const rows = part.rows || 4;
        const sz = part.slotSize || 50;
        const pad = part.slotPadding || 5;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const sx = x + c * (sz + pad);
            const sy = y + r * (sz + pad);
            ctx.fillStyle = part.slotBgColor || 'rgba(50,50,50,0.8)';
            ctx.fillRect(sx, sy, sz, sz);
            ctx.strokeStyle = part.slotBorderColor || '#666';
            ctx.lineWidth = 1;
            ctx.strokeRect(sx, sy, sz, sz);
          }
        }
        break;
      }

      case 'attr-row':
        ctx.fillStyle = part.labelColor || '#aaaaaa';
        ctx.font = `${part.fontSize || 13}px Arial`;
        ctx.textBaseline = 'top';
        ctx.fillText(`${part.attrLabel || ''}:`, x, y);
        ctx.fillStyle = part.attrColor || '#ffffff';
        ctx.fillText('999/999', x + 60, y);
        break;

      case 'scrollbar':
        ctx.fillStyle = part.trackColor || 'rgba(255,255,255,0.1)';
        ctx.fillRect(x, y, width, height);
        ctx.fillStyle = part.thumbColor || 'rgba(255,255,255,0.4)';
        ctx.fillRect(x, y, width, height * 0.4);
        break;

      case 'command-button':
      case 'formation-button':
      case 'former-tab':
        this._renderStateButtonPreview(ctx, part);
        break;

      case 'morale': {
        ctx.fillStyle = part.color || '#9aa7c2';
        ctx.font = `${part.fontWeight || 'normal'} ${part.fontSize || 11}px Arial`;
        ctx.textAlign = part.align || 'right';
        ctx.textBaseline = 'middle';
        const mx = part.align === 'left' ? x : part.align === 'center' ? x + width / 2 : x + width;
        ctx.fillText(`${part.text || '士气'} 85`, mx, y + height / 2 + 0.5);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        break;
      }

      case 'icon':
        ctx.font = `${part.fontSize || 24}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(part.icon || '⚔️', x + width / 2, y + height / 2);
        ctx.textAlign = 'left';
        break;

      case 'progress-bar':
        ctx.fillStyle = part.bgColor || '#333';
        ctx.fillRect(x, y, width, height);
        ctx.fillStyle = part.fillColor || '#4CAF50';
        ctx.fillRect(x, y, width, height * (part.value || 0.5));
        ctx.strokeStyle = part.borderColor || '#666';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, width, height);
        break;

      case 'image':
        // 图片占位：深色底 + 虚线框 + 名称（运行时按 imageMode 绘制实际资源）
        ctx.fillStyle = 'rgba(20, 20, 20, 0.6)';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = '#8B7355';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(x, y, width, height);
        ctx.setLineDash([]);
        ctx.fillStyle = '#8B7355';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(part.label || '图片', x + width / 2, y + height / 2);
        ctx.textAlign = 'left';
        break;

      case 'portrait':
        // 角色立绘占位：运行时由场景渲染玩家实时外观（含装备），编辑器只示意范围
        ctx.fillStyle = part.bgColor || 'rgba(18,24,32,0.55)';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = part.borderColor || 'rgba(74,158,255,0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, width, height);
        ctx.fillStyle = 'rgba(150,180,210,0.45)';
        ctx.beginPath();
        ctx.arc(x + width / 2, y + height * 0.18, Math.min(width, height) * 0.09, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x + width * 0.32, y + height * 0.82);
        ctx.lineTo(x + width * 0.36, y + height * 0.3);
        ctx.lineTo(x + width * 0.64, y + height * 0.3);
        ctx.lineTo(x + width * 0.68, y + height * 0.82);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(190, 210, 235, 0.8)';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(part.label || '角色立绘', x + width / 2, y + height - 6);
        ctx.textAlign = 'left';
        break;

      case 'hud-avatar': {
        // HUD 头像：圆形裁剪 + 金边环（与运行时 PlayerStatusHUD 同款画法）
        const size = Math.min(width, height);
        const cx = x + width / 2;
        const cy = y + height / 2;
        const ringWidth = Math.max(0, Number.isFinite(part.ringWidth) ? part.ringWidth : 2);
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.fillStyle = '#444';
        ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
        ctx.restore();
        if (ringWidth > 0) {
          ctx.beginPath();
          ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
          ctx.strokeStyle = part.ringColor || '#d4af37';
          ctx.lineWidth = ringWidth;
          ctx.stroke();
        }
        break;
      }

      case 'hud-name': {
        // HUD 昵称：示例文本，颜色/字号/字重随部件属性
        ctx.fillStyle = part.color || '#ffffff';
        ctx.font = `${part.fontWeight === 'normal' ? 'normal' : (part.fontWeight || 'bold')} ${Math.max(8, Number(part.fontSize) || 14)}px Arial`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
        ctx.shadowBlur = 3;
        ctx.fillText('玩家', x, y + height / 2);
        ctx.shadowBlur = 0;
        break;
      }

      case 'hud-hp': {
        // HUD 血条：采样 70%，固定色优先，否则按血量自动变色
        const hpPct = 0.7;
        const fill = String(part.fillColor || '').trim()
          || (hpPct > 0.5 ? '#00ff00' : hpPct > 0.25 ? '#ffff00' : '#ff0000');
        this._drawPreviewBar(ctx, x, y, width, height, hpPct, '70/100',
          part.backgroundColor || '#3a0000', part.borderColor || '#000000', fill);
        break;
      }

      case 'hud-mp': {
        // HUD 蓝条：采样 50%
        this._drawPreviewBar(ctx, x, y, width, height, 0.5, '50/100',
          part.backgroundColor || '#00163a', part.borderColor || '#000000', part.fillColor || '#2288ff');
        break;
      }

      case 'member-cell': {
        // 亲卫格预览：本体格 + 按「每行亲卫数」平铺的淡化示意格（列间距 6px，与 CompanionListPanel 同构）。
        // 运行时格宽以部件宽度为上限；列数在面板宽度内放不下时按可用宽度等比收窄（格高同比例），
        // 这里按同一公式预览，保证编辑器所见 = 游戏内所得。部件框仍是单个格子的编辑对象。
        const columns = Math.max(1, Math.min(10, Math.round(Number(part.columns) || 3)));
        const panelWidth = Number(panel?.width) || 0;
        const availableWidth = panelWidth > 0 ? Math.max(12, panelWidth - 4 - x) : width;
        const fitWidth = Math.floor((availableWidth - 6 * (columns - 1)) / columns);
        const previewWidth = Math.max(12, Math.min(width, Math.max(12, fitWidth)));
        const previewHeight = previewWidth < width
          ? Math.max(40, Math.round(height * previewWidth / width))
          : height;
        const drawCell = (cx, cy, cw, ch, ghost) => {
          ctx.globalAlpha = ghost ? 0.4 : 1;
          ctx.fillStyle = part.bgColor || 'rgba(26, 47, 85, 0.6)';
          ctx.fillRect(cx, cy, cw, ch);
          ctx.strokeStyle = part.borderColor || 'rgba(196, 154, 82, 0.45)';
          ctx.lineWidth = 1;
          ctx.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
          // 头像方块（上，占格宽）
          const avatarSize = Math.max(8, cw - 4);
          ctx.fillStyle = '#233055';
          ctx.fillRect(cx + 2, cy + 2, avatarSize, avatarSize);
          ctx.fillStyle = '#ffd166';
          ctx.font = `bold ${Math.max(10, Math.round(avatarSize * 0.5))}px Arial`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('卫', cx + 2 + avatarSize / 2, cy + 2 + avatarSize / 2);
          // 名字（居中，头像下）
          ctx.fillStyle = '#e8eef7';
          ctx.font = '11px Arial';
          ctx.textBaseline = 'top';
          ctx.fillText('亲卫', cx + cw / 2, cy + avatarSize + 4);
          // 底部血条
          const barY = cy + ch - 6;
          const barWidth = Math.max(4, cw - 4);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
          ctx.fillRect(cx + 2, barY, barWidth, 4);
          ctx.fillStyle = '#4caf50';
          ctx.fillRect(cx + 2, barY, Math.max(0, barWidth * 0.8), 4);
        };
        drawCell(x, y, previewWidth, previewHeight, false);
        // 示意平铺：其余列 + 下一行（第 1 格为编辑本体）
        for (let col = 1; col < columns; col += 1) {
          drawCell(x + col * (previewWidth + 6), y, previewWidth, previewHeight, true);
        }
        drawCell(x, y + previewHeight + 6, previewWidth, previewHeight, true);
        ctx.globalAlpha = 1;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        break;
      }

      case 'player-cell': {
        // 主将格预览：金边横排卡（头像方块 + 主将名 + 血条），与亲卫格视觉区分
        ctx.fillStyle = part.bgColor || 'rgba(38, 48, 78, 0.75)';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = part.borderColor || '#c49a52';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
        const commanderAvatar = Math.max(8, height - 12);
        ctx.fillStyle = '#233055';
        ctx.fillRect(x + 6, y + 6, commanderAvatar, commanderAvatar);
        ctx.fillStyle = '#ffd166';
        ctx.font = `bold ${Math.max(10, Math.round(commanderAvatar * 0.5))}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('将', x + 6 + commanderAvatar / 2, y + height / 2);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#ffe9b8';
        ctx.font = 'bold 12px Arial';
        ctx.fillText('主将', x + commanderAvatar + 14, y + 9);
        const commanderBarY = y + height - 16;
        const commanderBarWidth = Math.max(8, width - commanderAvatar - 26);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.fillRect(x + commanderAvatar + 14, commanderBarY, commanderBarWidth, 4);
        ctx.fillStyle = '#4caf50';
        ctx.fillRect(x + commanderAvatar + 14, commanderBarY, Math.max(0, commanderBarWidth * 0.8), 4);
        ctx.textBaseline = 'alphabetic';
        break;
      }

      default:
        // 未知类型画占位框
        ctx.strokeStyle = '#f88';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(x, y, width, height);
        ctx.setLineDash([]);
        ctx.fillStyle = '#f88';
        ctx.font = '10px Arial';
        ctx.fillText(part.type, x + 2, y + 12);
    }
  }


  /** 指令/阵型/标签按钮预览：第一个指令、第一个阵型和「曾经拥有」显示选中态，便于辨认配色。 */
  _renderStateButtonPreview(ctx, part) {
    const active = part.type === 'former-tab'
      ? false
      : part.type === 'command-button'
        ? part.command === 'escort'
        : part.formation === 'square';
    const bg = active
      ? (part.activeBgColor || '#4a3a1d')
      : (part.bgColor || '#233055');
    const border = active
      ? (part.activeBorderColor || '#c9a227')
      : (part.borderColor || '#3a4a7e');
    const color = active
      ? (part.activeTextColor || '#f0d27a')
      : (part.color || '#b9c4dd');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(part.x, part.y, part.width, part.height, Math.max(0, Number(part.cornerRadius) || 4));
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = active ? 2 : 1;
    ctx.stroke();
    ctx.fillStyle = color;
    const configured = Number(part.fontSize) || 11;
    const autoSize = part.type === 'formation-button'
      ? Math.min(configured, part.width / Math.max(1, String(part.text || '').length) * 1.15)
      : configured;
    ctx.font = `${part.fontWeight || 'normal'} ${Math.max(8, Math.round(autoSize))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(part.text || '', part.x + part.width / 2, part.y + part.height / 2 + 0.5);
    ctx.restore();
  }

  /** 状态行示例数值：只画动态文本，位置/字号/颜色/对齐完全取 stats 部件。 */
  _renderCompanionDynamicPreview(ctx, panel) {
    const stats = panel.parts.find(part => part.type === 'text'
      && (part.id === 'stats' || part.role === 'stats'));
    if (!stats || stats.editorHidden === true) return;
    const text = `${stats.text || '兵力'} 9/100`;
    ctx.save();
    ctx.fillStyle = stats.color || '#c9a227';
    ctx.font = `${stats.fontWeight || 'bold'} ${Number(stats.fontSize) || 12}px Arial`;
    ctx.textBaseline = 'middle';
    const align = stats.align || 'left';
    ctx.textAlign = align;
    const tx = align === 'center'
      ? stats.x + stats.width / 2
      : align === 'right' ? stats.x + stats.width : stats.x;
    ctx.fillText(text, tx, stats.y + stats.height / 2 + 0.5);
    ctx.restore();
  }

  /** 渲染属性面板 */
  _renderProps() {
    const propsEl = this.container.querySelector('#pe-props');
    const panel = this.activePanel;

    const selectedParts = this._getSelectedParts();
    if (panel && selectedParts.length > 1) {
      propsEl.innerHTML = `
        <h4>已选择 ${selectedParts.length} 个部件</h4>
        <div class="pe-prop-empty">拖动任一已选部件可整体移动。方向键单按移动 1px；按住 1/2/3 秒后分别以 10/50/100px 每秒移动。</div>
      `;
      return;
    }

    if (!this.selectedPartId || !panel) {
      // 显示面板属性
      if (panel) {
        propsEl.innerHTML = `
          <h4>面板属性</h4>
          <div class="pe-prop-section">
            <div class="pe-prop-section-title">基本</div>
            <div class="pe-prop-row"><label>ID</label><input type="text" data-panel-key="id" value="${panel.id}"></div>
            <div class="pe-prop-row"><label>名称</label><input type="text" data-panel-key="name" value="${panel.name}"></div>
            <div class="pe-prop-row"><label>宽度</label><input type="number" data-panel-key="width" value="${panel.width}"></div>
            <div class="pe-prop-row"><label>高度</label><input type="number" data-panel-key="height" value="${panel.height}"></div>
            <div class="pe-prop-hint">此处的宽高比就是背包的内外框比例，UI 编辑器只能等比缩放它。</div>
          </div>
          <div class="pe-prop-section">
            <div class="pe-prop-section-title">样式</div>
            <div class="pe-prop-row"><label>背景色</label><input type="text" data-panel-key="backgroundColor" value="${panel.backgroundColor || ''}"></div>
            <div class="pe-prop-row"><label>边框色</label><input type="${/^#[0-9a-fA-F]{6}$/.test(panel.borderColor || '') ? 'color' : 'text'}" data-panel-key="borderColor" value="${panel.borderColor || '#4a9eff'}"></div>
            <div class="pe-prop-row"><label>边框宽</label><input type="number" data-panel-key="borderWidth" value="${panel.borderWidth || 2}" step="1"></div>
          </div>
          <div class="pe-prop-section">
            <div class="pe-prop-section-title">部件列表 (${panel.parts.length})</div>
            ${panel.parts.map(p => `<div style="font-size:11px;color:#aaa;padding:2px 0;cursor:pointer;" data-select-part="${p.id}">• ${p.label || p.id} <span style="color:#666">(${p.type})</span></div>`).join('')}
          </div>
          ${panel.id === HUD_PANEL_ID ? `
          <div class="pe-prop-section">
            <div class="pe-prop-section-title">玩家HUD（运行时联动）</div>
            <div class="pe-prop-hint">底板配色在上方「样式」区；头像/昵称/血条/蓝条为独立部件——在画布或左侧列表单独选中拖拽、改属性，删除某部件 = 游戏内隐藏该元素（部件按类型被运行时消费）。血条填充色留空 = 按血量自动红黄绿。面板位置/大小在 UI 编辑器「玩家HUD面板」条目。</div>
            <div class="pe-prop-row"><label>底板圆角</label><input type="number" data-panel-key="cornerRadius" value="${panel.cornerRadius ?? 8}" step="1" min="0"></div>
            <button type="button" class="pe-prop-button" id="pe-hud-reset">↺ 恢复默认样式</button>
          </div>` : ''}
          ${panel.id === 'companionListPanel' ? `
          <div class="pe-prop-section">
            <div class="pe-prop-section-title">指挥面板（运行时联动）</div>
            <div class="pe-prop-hint">标题、兵力状态、士气、五档指令、七档阵型、曾经拥有、关闭钮、亲卫格与滚动条均可单独选中编辑。删除部件 = 游戏内隐藏该元素；指令/阵型按钮的“执行指令/执行阵型”决定点击行为。</div>
            <button type="button" class="pe-prop-button" id="pe-companion-fill">＋ 补齐缺失内置部件</button>
          </div>` : ''}
        `;
        // 面板属性输入
        propsEl.querySelectorAll('[data-panel-key]').forEach(input => {
          input.addEventListener('change', () => {
            const key = input.dataset.panelKey;
            let val = input.value;
            if (['width', 'height', 'borderWidth', 'cornerRadius', 'avatarRingWidth', 'nameFontSize'].includes(key)) {
              val = parseInt(val) || 0;
            }
            if (panel[key] === val) return;
            const snapshot = this._createHistorySnapshot();
            panel[key] = val;
            this._commitHistorySnapshot(snapshot);
            this._renderTabs();
            this._renderCanvas();
          });
        });
        // 部件列表点击选中
        propsEl.querySelectorAll('[data-select-part]').forEach(el => {
          el.addEventListener('click', () => {
            const part = panel.parts.find(p => p.id === el.dataset.selectPart);
            this._setSelection(part ? [part] : []);
            this._renderCanvas();
            this._renderProps();
          });
        });
        propsEl.querySelector('#pe-hud-reset')?.addEventListener('click', () => this._resetHudPanel());
        propsEl.querySelector('#pe-companion-fill')?.addEventListener('click', () => this._fillCompanionParts());
      } else {
        propsEl.innerHTML = '<h4>属性</h4><div class="pe-prop-empty">无面板</div>';
      }
      return;
    }

    // 部件属性
    const part = panel.parts.find(p => p.id === this.selectedPartId);
    if (!part) {
      propsEl.innerHTML = '<h4>属性</h4><div class="pe-prop-empty">部件未找到</div>';
      return;
    }

    const typeInfo = PART_TYPES[part.type] || { label: part.type };
    let html = `<h4>部件属性</h4>`;
    html += `<div class="pe-prop-section"><div class="pe-prop-section-title">基本</div>`;
    html += `<div class="pe-prop-row"><label>ID</label><input type="text" data-part-key="id" value="${part.id}"></div>`;
    html += `<div class="pe-prop-row"><label>名称</label><input type="text" data-part-key="label" value="${part.label || ''}"></div>`;
    html += `<div class="pe-prop-row"><label>类型</label><select data-part-key="type">${Object.entries(PART_TYPES).map(([k, v]) => `<option value="${k}" ${k === part.type ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>`;
    html += `<div class="pe-prop-row"><label>区域</label><select data-part-key="section"><option value="" ${!part.section ? 'selected' : ''}>通用</option><option value="character" ${part.section === 'character' ? 'selected' : ''}>角色/装备</option><option value="inventory" ${part.section === 'inventory' ? 'selected' : ''}>背包物品</option></select></div>`;
    html += `</div>`;

    if (panel.id === 'companionListPanel' && (part.id === 'stats' || part.role === 'stats')) {
      html += `<div class="pe-prop-section"><div class="pe-prop-hint">状态行只编辑“兵力”前缀、字体与位置；运行时自动追加 现有兵力/可统兵。标题“指挥”是独立文本部件，士气也是独立部件。</div></div>`;
    }

    html += `<div class="pe-prop-section"><div class="pe-prop-section-title">位置/大小</div>`;
    html += `<div class="pe-prop-row"><label>X</label><input type="number" data-part-key="x" value="${part.x}"></div>`;
    html += `<div class="pe-prop-row"><label>Y</label><input type="number" data-part-key="y" value="${part.y}"></div>`;
    html += `<div class="pe-prop-row"><label>宽度</label><input type="number" data-part-key="width" value="${part.width}"></div>`;
    html += `<div class="pe-prop-row"><label>高度</label><input type="number" data-part-key="height" value="${part.height}"></div>`;
    html += `</div>`;

    // 按类型显示额外属性
    html += `<div class="pe-prop-section"><div class="pe-prop-section-title">类型属性</div>`;
    html += this._buildTypeProps(part);
    html += `</div>`;

    propsEl.innerHTML = html;

    // 绑定输入事件
    propsEl.querySelectorAll('[data-part-key]').forEach(input => {
      input.addEventListener('change', () => {
        const key = input.dataset.partKey;
        let val = input.value;
        // 数值字段
        if (['x', 'y', 'width', 'height', 'fontSize', 'cols', 'columns', 'rows', 'slotSize', 'slotPadding', 'borderWidth', 'value', 'ringWidth', 'cornerRadius'].includes(key)) {
          val = parseFloat(val) || 0;
        }
        if (part[key] === val) return;
        const snapshot = this._createHistorySnapshot();
        if (key === 'id') {
          // 同步主选中项与多选集合中的 id。
          this.selectedPartIds.delete(this.selectedPartId);
          this.selectedPartIds.add(val);
          this.selectedPartId = val;
        }
        if (key === 'type') {
          // 类型切换后补齐新类型缺失的默认字段（不覆盖已有同名字段）。
          const defaults = PART_TYPES[val]?.defaults || {};
          for (const [defaultKey, defaultValue] of Object.entries(defaults)) {
            if (part[defaultKey] === undefined) part[defaultKey] = defaultValue;
          }
        }
        part[key] = val;
        this._commitHistorySnapshot(snapshot);
        this._renderCanvas();
        if (key === 'type') {
          this._renderProps();
          this._renderPartList();
        }
      });
    });
  }

  /** 根据部件类型生成额外属性表单 */
  _buildTypeProps(part) {
    let html = '';
    switch (part.type) {
      case 'text':
        html += this._propRow('text', '文本', part.text || '', 'text');
        html += this._propRow('fontSize', '字号', part.fontSize || 14, 'number');
        html += this._propRow('fontWeight', '粗体', part.fontWeight || 'normal', 'select', ['normal', 'bold']);
        html += this._propRow('color', '颜色', part.color || '#ffffff', 'color');
        html += this._propRow('align', '对齐', part.align || 'left', 'select', ['left', 'center', 'right']);
        break;
      case 'line':
        html += this._propRow('color', '颜色', part.color || '#4a9eff', 'color');
        break;
      case 'panel':
        html += this._propRow('bgColor', '背景色', part.bgColor || '#1a2f55', 'color');
        html += this._propRow('borderColor', '边框色', part.borderColor || '#3a4a7e', 'color');
        break;
      case 'button':
        html += this._propRow('text', '文本', part.text || '', 'text');
        html += this._propRow('fontSize', '字号', part.fontSize || 12, 'number');
        html += this._propRow('color', '文字色', part.color || '#ffffff', 'color');
        html += this._propRow('bgColor', '背景色', part.bgColor || '#3a4a7e', 'color');
        html += this._propRow('borderColor', '边框色', part.borderColor || '#666', 'color');
        break;
      case 'equip-slot':
        html += this._propRow('slotType', '槽类型', part.slotType || '', 'text');
        html += this._propRow('slotLabel', '槽名', part.slotLabel || '', 'text');
        html += this._propRow('slotBgColor', '背景', part.slotBgColor || 'rgba(30,30,30,0.9)', 'text');
        html += this._propRow('slotBorderColor', '边框', part.slotBorderColor || '#555', 'color');
        break;
      case 'slot-grid':
        html += this._propRow('cols', '列数', part.cols || 6, 'number');
        html += this._propRow('rows', '行数', part.rows || 4, 'number');
        html += this._propRow('slotSize', '格子大小', part.slotSize || 50, 'number');
        html += this._propRow('slotPadding', '间距', part.slotPadding || 5, 'number');
        html += this._propRow('slotBgColor', '格子背景', part.slotBgColor || '', 'text');
        html += this._propRow('slotBorderColor', '格子边框', part.slotBorderColor || '#666', 'color');
        break;
      case 'attr-row':
        html += this._propRow('attrLabel', '属性名', part.attrLabel || '', 'text');
        html += this._propRow('attrColor', '值颜色', part.attrColor || '#ffffff', 'color');
        html += this._propRow('labelColor', '标签色', part.labelColor || '#aaaaaa', 'color');
        html += this._propRow('fontSize', '字号', part.fontSize || 13, 'number');
        break;
      case 'scrollbar':
        html += this._propRow('trackColor', '轨道色', part.trackColor || '', 'text');
        html += this._propRow('thumbColor', '滑块色', part.thumbColor || '', 'text');
        break;
      case 'command-button':
        html += this._propRow('command', '执行指令', part.command || 'escort', 'select',
          COMPANION_STANCES.map(item => ({ value: item.key, label: `${item.label}（${item.key}）` })));
        html += this._propRow('text', '显示文字', part.text || '', 'text');
        html += this._buttonStyleProps(part, true);
        break;
      case 'formation-button':
        html += this._propRow('formation', '执行阵型', part.formation || 'square', 'select',
          ARMY_FORMATIONS.map(item => ({ value: item.key, label: `${item.label}（${item.key}）` })));
        html += this._propRow('text', '显示文字', part.text || '', 'text');
        html += this._buttonStyleProps(part, false);
        break;
      case 'former-tab':
        html += this._propRow('text', '显示文字', part.text || '曾经拥有', 'text');
        html += this._buttonStyleProps(part, false);
        break;
      case 'morale':
        html += this._propRow('text', '数值前缀', part.text ?? '士气', 'text');
        html += this._propRow('fontSize', '字号', part.fontSize || 11, 'number');
        html += this._propRow('fontWeight', '粗体', part.fontWeight || 'normal', 'select', ['normal', 'bold']);
        html += this._propRow('color', '正常颜色', part.color || '#9aa7c2', 'text');
        html += this._propRow('lockedColor', '士气锁定色', part.lockedColor || '#e0a53c', 'text');
        html += this._propRow('align', '对齐', part.align || 'right', 'select', ['left', 'center', 'right']);
        break;
      case 'icon':
        html += this._propRow('icon', '图标', part.icon || '', 'text');
        html += this._propRow('fontSize', '大小', part.fontSize || 24, 'number');
        break;
      case 'progress-bar':
        html += this._propRow('fillColor', '填充色', part.fillColor || '#4CAF50', 'color');
        html += this._propRow('bgColor', '背景色', part.bgColor || '#333', 'color');
        html += this._propRow('borderColor', '边框色', part.borderColor || '#666', 'color');
        html += this._propRow('value', '进度(0~1)', part.value || 0.5, 'number');
        break;
      case 'portrait':
        html += this._propRow('bgColor', '背景色', part.bgColor || 'rgba(18,24,32,0.55)', 'text');
        html += this._propRow('borderColor', '边框色', part.borderColor || 'rgba(74,158,255,0.45)', 'text');
        break;
      case 'hud-avatar':
        html += this._propRow('ringColor', '金边色', part.ringColor || '#d4af37', 'color');
        html += this._propRow('ringWidth', '金边宽', part.ringWidth ?? 2, 'number');
        break;
      case 'hud-name':
        html += this._propRow('color', '颜色', part.color || '#ffffff', 'color');
        html += this._propRow('fontSize', '字号', part.fontSize || 14, 'number');
        html += this._propRow('fontWeight', '粗体', part.fontWeight || 'bold', 'select', ['normal', 'bold']);
        break;
      case 'hud-hp':
        html += this._propRow('fillColor', '填充色(空=自动)', part.fillColor || '', 'text');
        html += this._propRow('backgroundColor', '底色', part.backgroundColor || '#3a0000', 'color');
        html += this._propRow('borderColor', '边框色', part.borderColor || '#000000', 'color');
        break;
      case 'hud-mp':
        html += this._propRow('fillColor', '填充色', part.fillColor || '#2288ff', 'color');
        html += this._propRow('backgroundColor', '底色', part.backgroundColor || '#00163a', 'color');
        html += this._propRow('borderColor', '边框色', part.borderColor || '#000000', 'color');
        break;
      case 'member-cell':
        // 每行亲卫数：运行时网格列数（1~10），格宽为上限，放不下时按可用宽度等比收窄
        html += this._propRow('columns', '每行亲卫数', String(part.columns || 3), 'select',
          ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
        html += this._propRow('bgColor', '底色', part.bgColor || 'rgba(26, 47, 85, 0.6)', 'text');
        html += this._propRow('borderColor', '边框色', part.borderColor || 'rgba(196, 154, 82, 0.45)', 'text');
        html += this._propRow('selectedBgColor', '选中底色', part.selectedBgColor || 'rgba(74, 58, 29, 0.9)', 'text');
        html += this._propRow('selectedBorderColor', '选中边框色', part.selectedBorderColor || '#ffe785', 'text');
        break;
      case 'player-cell':
        html += this._propRow('bgColor', '底色', part.bgColor || 'rgba(38, 48, 78, 0.75)', 'text');
        html += this._propRow('borderColor', '边框色(金边)', part.borderColor || '#c49a52', 'text');
        html += this._propRow('selectedBgColor', '选中底色', part.selectedBgColor || 'rgba(74, 58, 29, 0.9)', 'text');
        html += this._propRow('selectedBorderColor', '选中边框色', part.selectedBorderColor || '#ffe785', 'text');
        break;
    }
    return html;
  }

  /** 指挥面板状态按钮的通用外观属性；includeLocked 仅五档指令存在禁用态。 */
  _buttonStyleProps(part, includeLocked) {
    let html = '';
    html += this._propRow('fontSize', '字号', part.fontSize || 11, 'number');
    html += this._propRow('fontWeight', '粗体', part.fontWeight || 'normal', 'select', ['normal', 'bold']);
    html += this._propRow('cornerRadius', '圆角', part.cornerRadius ?? 4, 'number');
    html += this._propRow('color', '文字色', part.color || '#b9c4dd', 'text');
    html += this._propRow('bgColor', '背景色', part.bgColor || '#233055', 'text');
    html += this._propRow('borderColor', '边框色', part.borderColor || '#3a4a7e', 'text');
    html += this._propRow('hoverBgColor', '悬停底色(空=默认)', part.hoverBgColor || '', 'text');
    html += this._propRow('activeTextColor', '选中文字色', part.activeTextColor || '#f0d27a', 'text');
    html += this._propRow('activeBgColor', '选中底色', part.activeBgColor || '#4a3a1d', 'text');
    html += this._propRow('activeBorderColor', '选中边框色', part.activeBorderColor || '#c9a227', 'text');
    if (includeLocked) {
      html += this._propRow('lockedTextColor', '禁用文字色', part.lockedTextColor || '#777777', 'text');
      html += this._propRow('lockedBgColor', '禁用底色', part.lockedBgColor || '#2a2a2a', 'text');
      html += this._propRow('lockedBorderColor', '禁用边框色', part.lockedBorderColor || '#2a2a2a', 'text');
    }
    return html;
  }

  /** 生成属性行 HTML */
  _propRow(key, label, value, type, options) {
    if (type === 'select') {
      const opts = (options || []).map(option => {
        const optionValue = typeof option === 'object' ? option.value : option;
        const optionLabel = typeof option === 'object' ? option.label : option;
        return `<option value="${optionValue}" ${optionValue === value ? 'selected' : ''}>${optionLabel}</option>`;
      }).join('');
      return `<div class="pe-prop-row"><label>${label}</label><select data-part-key="${key}">${opts}</select></div>`;
    }
    if (type === 'color') {
      return `<div class="pe-prop-row"><label>${label}</label><input type="color" data-part-key="${key}" value="${value}"><input type="text" data-part-key="${key}" value="${value}" style="width:80px"></div>`;
    }
    return `<div class="pe-prop-row"><label>${label}</label><input type="${type}" data-part-key="${key}" value="${value}" ${type === 'number' ? 'step="1"' : ''}></div>`;
  }


  // ─── 交互：鼠标事件 ─────────────────────────────────────

  _getSelectedParts() {
    const panel = this.activePanel;
    if (!panel || this.selectedPartIds.size === 0) return [];
    return panel.parts.filter(part => this.selectedPartIds.has(part.id));
  }

  _setSelection(parts, primaryId = null) {
    const selected = parts || [];
    this.selectedPartIds = new Set(selected.map(part => part.id));
    this.selectedPartId = primaryId && this.selectedPartIds.has(primaryId)
      ? primaryId
      : (selected[selected.length - 1]?.id || null);
  }

  _clearSelection() {
    this.selectedPartIds.clear();
    this.selectedPartId = null;
  }

  _getMarqueeRect(state) {
    const x = Math.min(state.startX, state.currentX);
    const y = Math.min(state.startY, state.currentY);
    return {
      x,
      y,
      width: Math.abs(state.currentX - state.startX),
      height: Math.abs(state.currentY - state.startY)
    };
  }

  _getPartsInRect(rect) {
    const panel = this.activePanel;
    if (!panel) return [];
    return panel.parts.filter(part =>
      part.editorLocked !== true &&
      part.x < rect.x + rect.width &&
      part.x + part.width > rect.x &&
      part.y < rect.y + rect.height &&
      part.y + part.height > rect.y
    );
  }

  _isEditableTarget(target) {
    return target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target?.isContentEditable;
  }

  _moveSelectedParts(deltaX, deltaY) {
    const selectedParts = this._getSelectedParts();
    if (selectedParts.length === 0) return false;
    let moved = false;
    for (const part of selectedParts) {
      if (part.editorLocked === true) continue;
      part.x = Math.round(part.x + deltaX);
      part.y = Math.round(part.y + deltaY);
      moved = true;
    }
    if (moved) this._renderCanvas();
    return moved;
  }

  _onKeyDown(e) {
    const modifier = e.ctrlKey || e.metaKey;
    const lowerKey = e.key.toLowerCase();
    if (modifier && !this._isEditableTarget(e.target)) {
      if (lowerKey === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (lowerKey === 'y') {
        e.preventDefault();
        this.redo();
        return;
      }
    }

    if (this._isEditableTarget(e.target)) return;
    const direction = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1]
    }[e.key];
    if (!direction || this._getSelectedParts().length === 0) return;

    e.preventDefault();
    if (this._arrowKeyHolds.has(e.key)) return;

    if (this._arrowKeyHolds.size === 0) {
      this._arrowHistorySnapshot = this._createHistorySnapshot();
      this._arrowHistoryChanged = false;
    }
    const [dx, dy] = direction;
    // 首次按下立即精确移动 1px。
    this._arrowHistoryChanged = this._moveSelectedParts(dx, dy) || this._arrowHistoryChanged;
    const startedAt = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = performance.now() - startedAt;
      if (elapsed < 1000) return;
      // 每 100ms 移动一次，依次对应 10 / 50 / 100 px/s。
      const pixelsPerTick = elapsed >= 3000 ? 10 : (elapsed >= 2000 ? 5 : 1);
      this._arrowHistoryChanged = this._moveSelectedParts(dx * pixelsPerTick, dy * pixelsPerTick) || this._arrowHistoryChanged;
    }, 100);
    this._arrowKeyHolds.set(e.key, timer);
  }

  _onKeyUp(e) {
    const timer = this._arrowKeyHolds.get(e.key);
    if (timer === undefined) return;
    window.clearInterval(timer);
    this._arrowKeyHolds.delete(e.key);
    if (this._arrowKeyHolds.size === 0) {
      if (this._arrowHistoryChanged) this._commitHistorySnapshot(this._arrowHistorySnapshot);
      this._arrowHistorySnapshot = null;
      this._arrowHistoryChanged = false;
      this._renderProps();
    }
  }

  _clearArrowKeyHolds(commitHistory = true) {
    for (const timer of this._arrowKeyHolds.values()) {
      window.clearInterval(timer);
    }
    this._arrowKeyHolds.clear();
    if (commitHistory && this._arrowHistoryChanged) {
      this._commitHistorySnapshot(this._arrowHistorySnapshot);
    }
    this._arrowHistorySnapshot = null;
    this._arrowHistoryChanged = false;
  }

  _canvasXY(e) {
    const canvas = this.container.querySelector('#pe-canvas');
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / this.scale,
      y: (e.clientY - rect.top) / this.scale
    };
  }

  _getPartAt(x, y) {
    const panel = this.activePanel;
    if (!panel) return null;
    // 从后往前（上层优先）；锁定的部件不响应画布命中（仍可在左侧列表选中）
    for (let i = panel.parts.length - 1; i >= 0; i--) {
      const p = panel.parts[i];
      if (p.editorLocked === true) continue;
      if (x >= p.x && x <= p.x + p.width && y >= p.y && y <= p.y + p.height) {
        return p;
      }
    }
    return null;
  }

  /**
   * 画布右键：命中部件弹出层次菜单（置顶/上一层/下一层/置底）。
   * 未选中该部件时先切换为单选（与左键选中同语义）；空白处右键不弹菜单。
   */
  _onCanvasContextMenu(e) {
    e.preventDefault();
    this._hideLayerMenu();
    const { x, y } = this._canvasXY(e);
    const hit = this._getPartAt(x, y);
    if (!hit) return;
    if (!this.selectedPartIds.has(hit.id)) {
      this._setSelection([hit], hit.id);
      this._renderCanvas();
      this._renderProps();
      this._renderPartList();
    }
    const menu = document.createElement('div');
    menu.className = 'pe-layer-menu';
    for (const [label, mode] of [['置顶', 'to-front'], ['上一层', 'forward'], ['下一层', 'backward'], ['置底', 'to-back']]) {
      const button = document.createElement('button');
      button.textContent = label;
      button.addEventListener('click', () => {
        this._hideLayerMenu();
        this._reorderSelectedParts(mode);
      });
      menu.appendChild(button);
    }
    document.body.appendChild(menu);
    // 先量尺寸再定位，贴视口边缘时向内夹紧防溢出
    const menuRect = menu.getBoundingClientRect();
    menu.style.left = Math.min(e.clientX, window.innerWidth - menuRect.width - 6) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - menuRect.height - 6) + 'px';
    this._layerMenu = menu;
    // 点击菜单外关闭（捕获阶段，避免编辑器画布 mousedown 抢先处理）
    this._onLayerMenuOutsideBound = (event) => {
      if (this._layerMenu && !this._layerMenu.contains(event.target)) this._hideLayerMenu();
    };
    document.addEventListener('mousedown', this._onLayerMenuOutsideBound, true);
  }

  /** 关闭层次右键菜单并卸载外部点击监听。 */
  _hideLayerMenu() {
    if (!this._layerMenu) return;
    this._layerMenu.remove();
    this._layerMenu = null;
    document.removeEventListener('mousedown', this._onLayerMenuOutsideBound, true);
    this._onLayerMenuOutsideBound = null;
  }

  /**
   * 层次调整（多选整体移动，保持选中件相对顺序）：
   * parts 数组序 = 绘制层次（末尾在最上层），与左侧部件列表顺序、运行时渲染序一致。
   * 无实际变化时不提交历史（保留 undo 栈干净），只提示。
   * @param {'to-front'|'forward'|'backward'|'to-back'} mode
   */
  _reorderSelectedParts(mode) {
    const panel = this.activePanel;
    if (!panel || this.selectedPartIds.size === 0) return;
    const parts = panel.parts;
    const isSelected = part => this.selectedPartIds.has(part.id);
    const snapshot = this._createHistorySnapshot();
    let next;
    if (mode === 'to-front' || mode === 'to-back') {
      const selected = parts.filter(isSelected);
      const others = parts.filter(part => !isSelected(part));
      next = mode === 'to-front' ? [...others, ...selected] : [...selected, ...others];
    } else {
      // 逐格位移：从端点侧开始处理，选中块整体移动一格（相邻同选件不互踩）
      next = parts.slice();
      if (mode === 'forward') {
        for (let i = next.length - 2; i >= 0; i--) {
          if (isSelected(next[i]) && !isSelected(next[i + 1])) {
            [next[i], next[i + 1]] = [next[i + 1], next[i]];
          }
        }
      } else {
        for (let i = 1; i < next.length; i++) {
          if (isSelected(next[i]) && !isSelected(next[i - 1])) {
            [next[i], next[i - 1]] = [next[i - 1], next[i]];
          }
        }
      }
    }
    const changed = next.some((part, index) => part !== parts[index]);
    if (!changed) {
      this._showToast(mode === 'forward' ? '已是最上层' : mode === 'backward' ? '已是最下层' : '层次无变化');
      return;
    }
    panel.parts = next;
    this._commitHistorySnapshot(snapshot);
    this._renderCanvas();
    this._renderPartList();
    this._saveEditorState();
  }

  _isOnResizeHandle(part, x, y) {
    if (!part) return false;
    const hx = part.x + part.width;
    const hy = part.y + part.height;
    return Math.abs(x - hx) < 8 && Math.abs(y - hy) < 8;
  }

  _onMouseDown(e) {
    if (e.button !== 0) return;
    const { x, y } = this._canvasXY(e);
    const panel = this.activePanel;
    if (!panel) return;

    const edgeThreshold = 8;
    const onRight = Math.abs(x - panel.width) < edgeThreshold && y >= 0 && y <= panel.height;
    const onBottom = Math.abs(y - panel.height) < edgeThreshold && x >= 0 && x <= panel.width;
    if (onRight || onBottom) {
      let mode = 'panel-resize-both';
      if (onRight && !onBottom) mode = 'panel-resize-right';
      else if (onBottom && !onRight) mode = 'panel-resize-bottom';
      this._dragState = {
        mode, startX: x, startY: y, startW: panel.width, startH: panel.height,
        historySnapshot: this._createHistorySnapshot()
      };
      this._clearSelection();
      this._renderProps();
      this._startGlobalDrag(e);
      return;
    }

    const selectedParts = this._getSelectedParts();
    const singleSelectedPart = selectedParts.length === 1 ? selectedParts[0] : null;
    if (singleSelectedPart && this._isOnResizeHandle(singleSelectedPart, x, y)) {
      this._dragState = {
        mode: 'resize', part: singleSelectedPart, startX: x, startY: y,
        startW: singleSelectedPart.width, startH: singleSelectedPart.height,
        historySnapshot: this._createHistorySnapshot()
      };
      this._startGlobalDrag(e);
      return;
    }

    const hit = this._getPartAt(x, y);
    if (hit) {
      if (e.ctrlKey || e.metaKey) {
        const next = this._getSelectedParts();
        const existingIndex = next.findIndex(part => part.id === hit.id);
        if (existingIndex >= 0) next.splice(existingIndex, 1);
        else next.push(hit);
        this._setSelection(next, hit.id);
        this._renderCanvas();
        this._renderProps();
        return;
      }
      if (!this.selectedPartIds.has(hit.id)) {
        this._setSelection([hit], hit.id);
      }
      const partsToMove = this._getSelectedParts();
      this._dragState = {
        mode: 'move-selection',
        startX: x,
        startY: y,
        positions: partsToMove.map(part => ({ part, x: part.x, y: part.y })),
        historySnapshot: this._createHistorySnapshot()
      };
      this._renderCanvas();
      this._renderProps();
      this._startGlobalDrag(e);
      return;
    }

    // 在空白区按住左键拖出虚线选框；按住 Ctrl/⌘/Shift 时叠加已有选择。
    this._dragState = {
      mode: 'marquee', startX: x, startY: y, currentX: x, currentY: y,
      additive: e.ctrlKey || e.metaKey || e.shiftKey
    };
    this._startGlobalDrag(e);
  }

  /** 开始拖拽时绑定全局 mousemove/mouseup，确保鼠标移出 canvas 也能跟踪 */
  _startGlobalDrag(e) {
    e.preventDefault();
    const onMove = (ev) => this._onGlobalMouseMove(ev);
    const onUp = (ev) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      this._onMouseUp(ev);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  /** 全局拖拽 mousemove：用 canvas 的 boundingRect 换算坐标 */
  _onGlobalMouseMove(e) {
    if (!this._dragState) return;
    const canvas = this.container.querySelector('#pe-canvas');
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / this.scale;
    const y = (e.clientY - rect.top) / this.scale;
    const panel = this.activePanel;
    if (!panel) return;
    const ds = this._dragState;

    if (ds.mode === 'marquee') {
      ds.currentX = x;
      ds.currentY = y;
      this._renderCanvas();
    } else if (ds.mode === 'move-selection') {
      const dx = Math.round(x - ds.startX);
      const dy = Math.round(y - ds.startY);
      for (const position of ds.positions) {
        position.part.x = position.x + dx;
        position.part.y = position.y + dy;
      }
      this._renderCanvas();
    } else if (ds.mode === 'resize') {
      ds.part.width = Math.max(10, Math.round(ds.startW + (x - ds.startX)));
      ds.part.height = Math.max(10, Math.round(ds.startH + (y - ds.startY)));
      this._renderCanvas();
    } else if (ds.mode === 'panel-resize-right') {
      panel.width = Math.max(100, Math.round(ds.startW + (x - ds.startX)));
      this._renderCanvas();
    } else if (ds.mode === 'panel-resize-bottom') {
      panel.height = Math.max(100, Math.round(ds.startH + (y - ds.startY)));
      this._renderCanvas();
    } else if (ds.mode === 'panel-resize-both') {
      panel.width = Math.max(100, Math.round(ds.startW + (x - ds.startX)));
      panel.height = Math.max(100, Math.round(ds.startH + (y - ds.startY)));
      this._renderCanvas();
    }
  }

  _onMouseMove(e) {
    if (this._dragState) return;
    const { x, y } = this._canvasXY(e);
    const panel = this.activePanel;
    if (!panel) return;
    const canvas = this.container.querySelector('#pe-canvas');
    const edgeThreshold = 8;
    const onRight = Math.abs(x - panel.width) < edgeThreshold && y >= 0 && y <= panel.height;
    const onBottom = Math.abs(y - panel.height) < edgeThreshold && x >= 0 && x <= panel.width;
    if (onRight && onBottom) canvas.style.cursor = 'nwse-resize';
    else if (onRight) canvas.style.cursor = 'ew-resize';
    else if (onBottom) canvas.style.cursor = 'ns-resize';
    else canvas.style.cursor = this._getPartAt(x, y) ? 'move' : 'crosshair';
  }

  _onMouseUp(e) {
    const ds = this._dragState;
    if (!ds) return;
    this._dragState = null;

    if (ds.mode === 'marquee') {
      const rect = this._getMarqueeRect(ds);
      if (rect.width > 2 && rect.height > 2) {
        const inRect = this._getPartsInRect(rect);
        const selected = ds.additive
          ? [...new Map([...this._getSelectedParts(), ...inRect].map(part => [part.id, part])).values()]
          : inRect;
        this._setSelection(selected);
      } else if (!ds.additive) {
        this._clearSelection();
      }
    }

    if (ds.historySnapshot) this._commitHistorySnapshot(ds.historySnapshot);
    this._renderCanvas();
    this._renderProps();
  }

  _onWheel(e) {
    // 固定100%，不支持缩放，滚轮留给容器自身滚动
  }

  // ─── 面板管理 ─────────────────────────────────────────

  _addPanel() {
    const id = 'panel_' + Date.now();
    const snapshot = this._createHistorySnapshot();
    this.panels.push({
      id,
      name: '新面板',
      width: 300,
      height: 400,
      backgroundColor: 'rgba(0, 0, 0, 0.85)',
      borderColor: '#4a9eff',
      borderWidth: 2,
      parts: [
        { id: 'title', type: 'text', label: '标题', x: 15, y: 15, width: 270, height: 24, text: '新面板', fontSize: 18, fontWeight: 'bold', color: '#4a9eff', align: 'left' }
      ]
    });
    this.activePanelIndex = this.panels.length - 1;
    this._clearSelection();
    this._commitHistorySnapshot(snapshot);
    this._render();
  }

  _deletePanel(idx) {
    if (this.panels.length <= 1) {
      this._showToast('至少保留一个面板', true);
      return;
    }
    const panel = this.panels[idx];
    if (!confirm(`确认删除面板「${panel.name}」？`)) return;
    const snapshot = this._createHistorySnapshot();
    this.panels.splice(idx, 1);
    // 内置面板记录删除，避免下次加载「补齐默认面板」又加回来
    if (DEFAULT_PANELS.some(definition => definition.id === panel.id)) {
      this._removedPanelIds.add(panel.id);
    }
    if (this.activePanelIndex >= this.panels.length) {
      this.activePanelIndex = this.panels.length - 1;
    }
    this._clearSelection();
    this._commitHistorySnapshot(snapshot);
    this._saveEditorState();
    this._render();
  }

  /** 把「玩家HUD」面板样式字段恢复为默认观感（底板/金边/昵称/双条）。 */
  _resetHudPanel() {
    const index = this.panels.findIndex(panel => panel.id === HUD_PANEL_ID);
    const definition = DEFAULT_PANELS.find(panel => panel.id === HUD_PANEL_ID);
    if (index < 0 || !definition) return;
    const snapshot = this._createHistorySnapshot();
    this.panels[index] = JSON.parse(JSON.stringify(definition));
    this._clearSelection();
    this._commitHistorySnapshot(snapshot);
    this._applyEditorState();
    this._saveEditorState();
    this._render();
    this._showToast('已恢复「玩家HUD」默认样式');
  }

  /** 补回指挥面板缺失的内置部件；已存在的同 ID 部件保持用户调整后的坐标与样式。 */
  _fillCompanionParts() {
    const panel = this.activePanel;
    if (!panel || panel.id !== 'companionListPanel') return;
    const snapshot = this._createHistorySnapshot();
    // 迁移函数对 v2 直接早退，因此先临时降版本；它只补缺失项，不覆盖已有项。
    const version = panel.partSchemaVersion;
    panel.partSchemaVersion = 1;
    migrateCompanionPanelDefinition(panel, { preserveLayout: true });
    if (version != null && Number(version) > 2) panel.partSchemaVersion = version;
    this._commitHistorySnapshot(snapshot);
    this._render();
    this._showToast('已补齐缺失的内置部件；已有部件未覆盖');
  }

  // ─── 部件管理 ─────────────────────────────────────────

  _addPart() {
    const panel = this.activePanel;
    if (!panel) return;

    // 弹出类型选择
    const typeKeys = Object.keys(PART_TYPES);
    const choice = prompt(
      '选择部件类型（输入序号）：\n' +
      typeKeys.map((k, i) => `${i + 1}. ${PART_TYPES[k].label} (${k})`).join('\n'),
      '1'
    );
    if (!choice) return;
    const idx = parseInt(choice) - 1;
    if (idx < 0 || idx >= typeKeys.length) return;

    const typeKey = typeKeys[idx];
    const defaults = PART_TYPES[typeKey].defaults;
    const partId = typeKey + '_' + Date.now();
    const newPart = {
      id: partId,
      section: panel.id === 'companionListPanel' ? '' : 'inventory',
      type: typeKey,
      label: PART_TYPES[typeKey].label,
      x: 20,
      y: 20,
      width: typeKey === 'slot-grid' ? 330 : typeKey === 'portrait' ? 155 : typeKey === 'line' ? 270 : 80,
      height: typeKey === 'slot-grid' ? 220 : typeKey === 'portrait' ? 372 : typeKey === 'line' ? 2 : 30,
      ...defaults
    };
    const snapshot = this._createHistorySnapshot();
    panel.parts.push(newPart);
    this._setSelection([newPart], partId);
    this._commitHistorySnapshot(snapshot);
    this._render();
  }

  _deletePart() {
    const panel = this.activePanel;
    const selectedParts = this._getSelectedParts();
    if (!panel || selectedParts.length === 0) return;
    const selectedIds = new Set(selectedParts.map(part => part.id));
    const snapshot = this._createHistorySnapshot();
    panel.parts = panel.parts.filter(part => !selectedIds.has(part.id));
    this._clearSelection();
    this._commitHistorySnapshot(snapshot);
    this._saveEditorState();
    this._render();
  }

  _duplicatePart() {
    const panel = this.activePanel;
    if (!panel || !this.selectedPartId) return;
    const src = panel.parts.find(p => p.id === this.selectedPartId);
    if (!src) return;
    const dup = JSON.parse(JSON.stringify(src));
    dup.id = src.id + '_copy_' + Date.now();
    dup.label = (src.label || '') + ' (副本)';
    dup.x += 15;
    dup.y += 15;
    const snapshot = this._createHistorySnapshot();
    panel.parts.push(dup);
    this._setSelection([dup], dup.id);
    this._commitHistorySnapshot(snapshot);
    this._render();
  }

  // ─── Toast 提示 ────────────────────────────────────────

  _showToast(msg, isError = false) {
    const existing = document.querySelector('.pe-toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.className = 'pe-toast' + (isError ? ' error' : '');
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 2500);
  }
}

export default PanelEditor;
