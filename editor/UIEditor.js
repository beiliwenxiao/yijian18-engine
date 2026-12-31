/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { replaceCanonicalFile } from './CanonicalTransactionClient.js';

/**
 * UIEditor - 界面 UI 编辑器
 *
 * 可视化编辑游戏 UI 组件（按钮、面板、摇杆等）的位置和大小，
 * 分 PC、Android 游戏 UI 与 PC/Android 登录页面四套布局，保存为 JSON 配置文件：
 *   - config/UILayout.desktop.json
 *   - config/UILayout.mobile.json
 *   - config/LoginLayout.desktop.json
 *   - config/LoginLayout.mobile.json
 *
 * 保存通过 Vite dev server 的 /api/save-file 写入实际文件。
 * 游戏入口运行时根据平台加载对应 JSON 动态应用布局。
 */

// 各平台默认组件定义（与游戏实际 UI 对齐）
// 坐标系：以“逻辑画布”左上角为原点；锚点说明见各组件 anchor 字段
const DEFAULT_COMPONENTS = {
  desktop: {
    // 画布逻辑尺寸（仅用于编辑器预览参考）
    canvas: { width: 1280, height: 720 },
    components: [
      // 右侧 Canvas HUD：Android/PC 共用稳定 ID，运行时按当前平台布局加载。
      { id: 'minimap', label: '小地图', x: 1120, y: 10, width: 150, height: 150, anchor: 'topleft', kind: 'panel' },
      { id: 'timeWeatherBadge', label: '时间/天气', x: 10, y: 70, width: 116, height: 76, fontSize: 0, textOffsetX: 0, textOffsetY: 0, anchor: 'topleft', kind: 'panel' },
      { id: 'combatStateBadge', label: '战斗/灵魂状态', x: 10, y: 150, width: 115, height: 30, fontSize: 0, textOffsetX: 0, textOffsetY: 0, anchor: 'topleft', kind: 'panel' },
      // 军团面板：资源行/军团单行/将领卡/详情（右侧资源读数与军团徽章已并入面板，2026-12-12 用户裁定）
      { id: 'legionPanel', label: '军团面板', x: 886, y: 141, width: 380, height: 306, anchor: 'topleft', kind: 'panel' },
      { id: 'taskTracker', label: '任务追踪', x: 56, y: 190, width: 340, height: 210, anchor: 'topleft', kind: 'panel' },
      { id: 'hud-panel', label: '玩家HUD面板', x: 10, y: 10, width: 230, height: 78, anchor: 'topleft', kind: 'panel' },
      // 统一背包外框（属性、装备和物品栏的内部部件由 PanelEditor 编辑）
      { id: 'backpackPanel', label: '背包', x: 140, y: 140, width: 1072, height: 440, anchor: 'topleft', kind: 'panel' },
      // 亲卫队列表面板：合并面板（命令条/状态行/成员网格），内部观感在面板编辑器「亲卫队面板」编辑；
      // 运行时位置与宽高优先用此处矩形（无条目时跟随背包左侧）；宽高可自由拖拽，
      // 面板内部部件按面板编辑器设计坐标等比映射到实际大小。
      { id: 'companionListPanel', label: '军团指挥条', x: 38, y: 141, width: 311, height: 560, anchor: 'topleft', kind: 'panel' },
      // 底部控制栏拆分为独立小控件（2药水/5技能；血球/蓝球已下线，血量蓝量由左上角玩家 HUD 面板承载）
      { id: 'pc-potion1', label: '红瓶', x: 482, y: 640, width: 40, height: 40, anchor: 'topleft', kind: 'button' },
      { id: 'pc-potion2', label: '蓝瓶', x: 528, y: 640, width: 40, height: 40, anchor: 'topleft', kind: 'button' },
      { id: 'pc-skill1', label: '技能1', x: 574, y: 640, width: 40, height: 40, anchor: 'topleft', kind: 'button' },
      { id: 'pc-skill2', label: '技能2', x: 620, y: 640, width: 40, height: 40, anchor: 'topleft', kind: 'button' },
      { id: 'pc-skill3', label: '技能3', x: 666, y: 640, width: 40, height: 40, anchor: 'topleft', kind: 'button' },
      { id: 'pc-skill4', label: '技能4', x: 712, y: 640, width: 40, height: 40, anchor: 'topleft', kind: 'button' },
      { id: 'pc-skill5', label: '技能5', x: 758, y: 640, width: 40, height: 40, anchor: 'topleft', kind: 'button' },
      // 攻击 / 格挡 / 跳跃 / 轻功 / 投掷 / 闪避（hotkey=PC 键盘热键，属性栏可改；留空=无键盘热键）
      { id: 'pc-attack', label: '攻击', x: 610, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: '' },
      { id: 'pc-block', label: '格挡', x: 666, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'Q' },
      { id: 'pc-jump', label: '跳跃', x: 722, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: '空格' },
      { id: 'pc-flight', label: '轻功', x: 778, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'Ctrl' },
      { id: 'pc-throw', label: '投掷', x: 834, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'Shift' },
      { id: 'pc-dodge', label: '闪避', x: 796, y: 610, width: 40, height: 40, anchor: 'topleft', kind: 'button', hotkey: 'R' },
      // 动作循环（蹲→爬→坐→躺→站，PC Z，属性栏可改键）+ 打滚按钮（无默认热键）
      { id: 'pc-sit', label: '动作', x: 1058, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'Z' },
      { id: 'pc-lie', label: '打滚', x: 1114, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: '' },
      // 统一背包入口 + 军队 + 军团 + 系统设置
      { id: 'pc-bag', label: '背包', x: 890, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'B' },
      // 亲卫队：开关亲卫队面板（合并面板），排在系统设置前面
      { id: 'pc-army', label: '指挥', x: 946, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'F' },
      // 军团：开关军团列表面板（默认 G，属性栏可改键），排在系统设置前面
      { id: 'pc-legion', label: '军团', x: 1058, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'G' },
      { id: 'pc-quest', label: '任务', x: 1114, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'J' },
      { id: 'pc-settings', label: '系统设置', x: 1170, y: 640, width: 50, height: 50, anchor: 'topleft', kind: 'button', hotkey: 'Esc' },
      // 对话框四种演出形态（运行时按对话 presentation.boxType 选用对应矩形）；
      // kind 'panel'：外框只拖位置大小（宽高比锁定到面板编辑器 dialogue-* 面板），内部部件在面板体系编辑
      { id: 'dialogue-narration', label: '旁白对话', x: 190, y: 520, width: 900, height: 150, anchor: 'topleft', kind: 'panel' },
      { id: 'dialogue-portrait', label: '头像对话', x: 290, y: 245, width: 700, height: 230, anchor: 'topleft', kind: 'panel' },
      { id: 'dialogue-halfbody', label: '半身对话', x: 290, y: 300, width: 700, height: 300, anchor: 'topleft', kind: 'panel' },
      { id: 'dialogue-fullbody', label: '全身对话', x: 120, y: 280, width: 700, height: 230, anchor: 'topleft', kind: 'panel' },
      // 对话选项弹窗（与文本框拆分的独立 UI）
      { id: 'dialogue-choices', label: '选项弹窗', x: 430, y: 490, width: 420, height: 120, anchor: 'topleft', kind: 'dialogue' },
      // 实体属性弹窗（点选物体：名称/类型/属性/描述；矩形=默认槽位，底边为堆叠锚点）
      { id: 'entity-inspect', label: '属性弹窗', x: 480, y: 420, width: 320, height: 200, anchor: 'topleft', kind: 'panel' },
      // 玩家怒气/体力条（HUD）：UI 中可编辑位置、大小与内容（显示文字/条颜色/显示数值）
      { id: 'rage-bar', label: '怒气条', uiType: 'resourcebar', text: '怒气', barColor: '#ff5a1f', showText: true, x: 412, y: 580, width: 186, height: 20, anchor: 'topleft', kind: 'panel' },
      { id: 'stamina-bar', label: '体力条', uiType: 'resourcebar', text: '体力', barColor: '#ffc02d', showText: true, x: 690, y: 580, width: 186, height: 20, anchor: 'topleft', kind: 'panel' }
    ]
  },
  mobile: {
    canvas: { width: 1280, height: 600 },
    components: [
      { id: 'minimap', label: '小地图', x: 1120, y: 10, width: 150, height: 150, anchor: 'topleft', kind: 'panel' },
      { id: 'timeWeatherBadge', label: '时间/天气', x: 10, y: 70, width: 156, height: 71, fontSize: 0, textOffsetX: 0, textOffsetY: 0, anchor: 'topleft', kind: 'panel' },
      { id: 'combatStateBadge', label: '战斗/灵魂状态', x: 10, y: 145, width: 153, height: 34, fontSize: 0, textOffsetX: 0, textOffsetY: 0, anchor: 'topleft', kind: 'panel' },
      // 军团面板（Android）：资源行/军团单行/将领卡/详情（同 PC 稳定 ID）
      { id: 'legionPanel', label: '军团面板', x: 890, y: 116, width: 380, height: 306, anchor: 'topleft', kind: 'panel' },
      { id: 'taskTracker', label: '任务追踪', x: 22, y: 184, width: 340, height: 190, anchor: 'topleft', kind: 'panel' },
      { id: 'backpackPanel', label: '背包', x: 100, y: 150, width: 1152, height: 475, anchor: 'topleft', kind: 'panel' },
      // 亲卫队列表面板（Android）：内部观感在面板编辑器「亲卫队面板」编辑，运行时位置/宽高优先用此处矩形；
      // 宽高可自由拖拽，内部部件等比映射到实际大小
      { id: 'companionListPanel', label: '军团指挥条', x: 25, y: 29, width: 268, height: 529, anchor: 'topleft', kind: 'panel' },
      { id: 'joystick', label: '摇杆区', x: 0, y: 270, width: 384, height: 330, anchor: 'topleft', kind: 'zone' },
      { id: 'hud-panel', label: '玩家HUD面板', x: 10, y: 10, width: 230, height: 78, anchor: 'topleft', kind: 'panel' },
      { id: 'act-attack', label: '攻击', x: 1126, y: 510, width: 78, height: 78, anchor: 'topleft', kind: 'button' },
      { id: 'act-block', label: '格挡', x: 1126, y: 544, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'act-dodge', label: '闪避', x: 1141, y: 504, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'act-skill3', label: '技能3', x: 1102, y: 452, width: 62, height: 62, anchor: 'topleft', kind: 'button' },
      { id: 'act-skill4', label: '技能4', x: 1062, y: 386, width: 62, height: 62, anchor: 'topleft', kind: 'button' },
      { id: 'act-skill5', label: '技能5', x: 986, y: 380, width: 62, height: 62, anchor: 'topleft', kind: 'button' },
      { id: 'act-flight', label: '轻功', x: 956, y: 476, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'act-jump', label: '跳跃', x: 956, y: 544, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'act-interact', label: '交互', x: 1176, y: 544, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'act-throw', label: '投掷', x: 1244, y: 544, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'act-axe', label: '采集', x: 1312, y: 544, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'act-map', label: '大地图', x: 345, y: 516, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-hp', label: '红瓶', x: 19, y: 528, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-mp', label: '蓝瓶', x: 83, y: 527, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-bag', label: '背包', x: 147, y: 527, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      // 指挥 → 军团 → 任务 → 设置：与 Android 实际底部栏顺序一致
      { id: 'hb-army', label: '指挥', x: 219, y: 527, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-legion', label: '军团', x: 283, y: 527, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-quest', label: '任务', x: 347, y: 527, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-settings', label: '系统设置', x: 411, y: 530, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-skill6', label: '回血', x: 475, y: 532, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-skill7', label: '打坐', x: 539, y: 531, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      // 动作循环 + 打滚（触屏点按）
      { id: 'hb-sit', label: '动作', x: 1020, y: 470, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      { id: 'hb-lie', label: '打滚', x: 1020, y: 540, width: 56, height: 56, anchor: 'topleft', kind: 'button' },
      // 对话框四种演出形态（kind 'panel'：外框只拖位置，内部部件在面板体系编辑）
      { id: 'dialogue-narration', label: '旁白对话', x: 190, y: 430, width: 900, height: 140, anchor: 'topleft', kind: 'panel' },
      { id: 'dialogue-portrait', label: '头像对话', x: 390, y: 280, width: 500, height: 170, anchor: 'topleft', kind: 'panel' },
      { id: 'dialogue-halfbody', label: '半身对话', x: 340, y: 260, width: 600, height: 260, anchor: 'topleft', kind: 'panel' },
      { id: 'dialogue-fullbody', label: '全身对话', x: 190, y: 220, width: 600, height: 200, anchor: 'topleft', kind: 'panel' },
      // 对话选项弹窗（与文本框拆分的独立 UI）
      { id: 'dialogue-choices', label: '选项弹窗', x: 430, y: 380, width: 420, height: 110, anchor: 'topleft', kind: 'dialogue' },
      // 实体属性弹窗（矩形=默认槽位，底边为堆叠锚点；Android 与 PC 同 ID）
      { id: 'entity-inspect', label: '属性弹窗', x: 480, y: 300, width: 320, height: 200, anchor: 'topleft', kind: 'panel' },
      // 玩家怒气/体力条（HUD）：位置、大小与内容（显示文字/条颜色/显示数值）均可编辑
      { id: 'rage-bar', label: '怒气条', uiType: 'resourcebar', text: '怒气', barColor: '#ff5a1f', showText: true, x: 400, y: 470, width: 186, height: 20, anchor: 'topleft', kind: 'panel' },
      { id: 'stamina-bar', label: '体力条', uiType: 'resourcebar', text: '体力', barColor: '#ffc02d', showText: true, x: 620, y: 470, width: 186, height: 20, anchor: 'topleft', kind: 'panel' }
    ]
  },
  login: {
    canvas: { width: 1280, height: 720 },
    components: [
      { id: 'login-panel', label: '登录布局容器', x: 460, y: 263, width: 460, height: 266, anchor: 'topleft', kind: 'login-panel' },
      { id: 'login-title', label: '标题', x: 280, y: 80, width: 720, height: 56, anchor: 'topleft', kind: 'login-title' },
      { id: 'login-subtitle', label: '副标题', x: 360, y: 155, width: 560, height: 32, anchor: 'topleft', kind: 'login-subtitle' },
      { id: 'login-description', label: '文字描述', x: 400, y: 200, width: 480, height: 34, anchor: 'topleft', kind: 'login-description' },
      { id: 'login-actions', label: '主操作区', x: 570, y: 297, width: 230, height: 162, anchor: 'topleft', kind: 'login-actions' }
    ]
  }
};

const EDITABLE_LAYOUT_PLATFORMS = ['desktop', 'mobile', 'loginDesktop', 'loginMobile'];
const LOGIN_LAYOUT_PLATFORMS = new Set(['loginDesktop', 'loginMobile']);
const BADGE_TEXT_LAYOUT_IDS = new Set(['timeWeatherBadge', 'combatStateBadge']);
const BADGE_TEXT_LAYOUT_FIELDS = ['fontSize', 'textOffsetX', 'textOffsetY'];
const PANEL_LAYOUT_PLATFORMS = new Set(['desktop', 'mobile']);
const MOBILE_TOUCH_BUTTON_IDS = new Set([
  'act-attack', 'act-block', 'act-dodge', 'act-skill3', 'act-skill4', 'act-skill5',
  'act-flight', 'act-jump', 'act-interact', 'act-throw', 'act-axe', 'act-map',
  'hb-hp', 'hb-mp', 'hb-bag', 'hb-army', 'hb-legion', 'hb-quest', 'hb-settings', 'hb-skill6', 'hb-skill7', 'hb-sit', 'hb-lie'
]);
// 允许在编辑器中删除的内置控件 id：玩家 HUD 面板（独立面板，运行时按条目存在与否整体显示）。
const DELETABLE_COMPONENT_IDS = new Set(['hud-panel']);
// PC 功能按钮热键（与 SceneInputBindings.LAYOUT_HOTKEY_BINDINGS 对应）：
// 属性栏「热键」写入布局 JSON，运行时按此注册真实按键并同步按钮提示；Android 布局不提供该字段。
const PC_HOTKEY_COMPONENT_IDS = new Set([
  'pc-attack', 'pc-jump', 'pc-block', 'pc-flight', 'pc-throw', 'pc-dodge', 'pc-bag', 'pc-army', 'pc-legion', 'pc-quest', 'pc-settings',
  'pc-sit', 'pc-lie'
]);
// ─── 快捷控件类型体系（uiType 是类型主键；旧数据缺失时按 id/kind 推断） ───────
// kind 决定运行时消费方式：button=可点击热区，component=纯展示/绑定型控件。
const UI_COMPONENT_TYPES = {
  button: {
    label: '快捷按键', short: '按键', badge: '⌨️', kind: 'button',
    defaults: { width: 56, height: 56 },
    fields: ['label', 'icon', 'imageId', 'skillId', 'action', 'hotkey']
  },
  avatar: {
    label: '头像', short: '头像', badge: '🙂', kind: 'component',
    defaults: { width: 56, height: 56 },
    fields: ['label', 'imageId', 'icon', 'frameColor']
  },
  healthbar: {
    label: '血条', short: '血条', badge: '❤️', kind: 'component',
    defaults: { width: 140, height: 14 },
    fields: ['label', 'value', 'valueMax', 'barColor', 'showText']
  },
  manabar: {
    label: '蓝条', short: '蓝条', badge: '🔷', kind: 'component',
    defaults: { width: 140, height: 14 },
    fields: ['label', 'value', 'valueMax', 'barColor', 'showText']
  },
  resourcebar: {
    label: '资源条', short: '资源条', badge: '🔶', kind: 'panel',
    defaults: { width: 186, height: 20 },
    fields: ['label', 'text', 'barColor', 'showText']
  },
  skill: {
    label: '技能位', short: '技能', badge: '⚡', kind: 'component',
    defaults: { width: 56, height: 56 },
    fields: ['label', 'skillId', 'icon', 'imageId', 'cooldownMask']
  },
  deco: {
    label: '装饰/图片', short: '装饰', badge: '🖼️', kind: 'component',
    defaults: { width: 64, height: 64 },
    fields: ['label', 'imageId', 'icon']
  }
};

// 字段定义：属性面板按类型 fields 顺序动态生成，避免每种类型写一套 DOM。
const UI_COMPONENT_FIELD_DEFS = {
  label: { label: '名称', type: 'text' },
  icon: { label: '图标（emoji/短文本）', type: 'text', hint: '≤4 字符优先作为图标；图片请填 imageId' },
  imageId: { label: '图片 imageId', type: 'image', hint: '来自 assets.json 的图片资源 id' },
  skillId: { label: '绑定技能', type: 'skill', hint: '来自 config/skills.json' },
  action: { label: '按键行为 id', type: 'text', hint: '运行时可识别的行为标识（如 attack / jump / bag）' },
  hotkey: {
    label: '热键',
    type: 'text',
    hint: 'PC 键盘热键（如 R / F / Q / 空格 / Esc / Ctrl / Shift），运行时按此注册并同步按钮提示；留空=该按钮无键盘热键'
  },
  text: { label: '显示文字', type: 'text', hint: '资源条左侧显示的文字（如 怒气 / 体力）' },
  value: { label: '当前值', type: 'number', min: 0 },
  valueMax: { label: '最大值', type: 'number', min: 1 },
  barColor: { label: '条颜色', type: 'color' },
  showText: { label: '显示数值', type: 'checkbox' },
  frameColor: { label: '边框颜色', type: 'color' },
  cooldownMask: { label: '显示冷却遮罩', type: 'checkbox' }
};

/** 组件类型解析：显式 uiType 优先，其次按 kind/id 推断（保证旧布局零迁移）。 */
function resolveComponentType(component) {
  if (component?.uiType && UI_COMPONENT_TYPES[component.uiType]) return component.uiType;
  const id = String(component?.id || '');
  if (component?.kind === 'button') return /skill/i.test(id) ? 'skill' : 'button';
  // 面板类固定按装饰类型处理：避免 id 里恰好含 hp/mp（如 companionListPanel 的 "mp"）
  // 被误判成血条/蓝条，属性栏出现无关字段。
  if (component?.kind === 'panel') return 'deco';
  if (/avatar|portrait/i.test(id)) return 'avatar';
  if (/hp|health|blood/i.test(id)) return 'healthbar';
  if (/mp|mana/i.test(id)) return 'manabar';
  return 'deco';
}

const EDITABLE_PANEL_PART_IDS = new Set(['bagTitle', 'bagSeparator']);
// 外框不锁比例的面板：hudPanel 的宽高与面板编辑器参考尺寸独立。
// 亲卫列表（companionListPanel）保持面板宽高比（与背包同规则），可等比缩放且控制框贴合预览。
const ASPECT_FREE_PANEL_IDS = new Set(['hudPanel']);
/** 亲卫队列表面板（companionListPanel）：可修改大小但保持面板编辑器宽高比（同背包），
 *  旧「尺寸锁」已移除（2026-11-21 用户裁定：亲卫队列表面板必须可改大小）。 */
const PANEL_PART_MIN_SIZE = 16;
const PANEL_LINE_HIT_HEIGHT = 8;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function layoutFileName(platform) {
  if (platform === 'desktop') return 'UILayout.desktop.json';
  if (platform === 'mobile') return 'UILayout.mobile.json';
  return platform === 'loginMobile' ? 'LoginLayout.mobile.json' : 'LoginLayout.desktop.json';
}

export class UIEditor {
  /**
   * @param {HTMLElement} container - 编辑器挂载容器
   * @param {Object} options
   * @param {string} [options.gameId='sanguo_zhangjiao']
   */
  constructor(container, options = {}) {
    this.container = container;
    this.gameId = options.gameId || 'sanguo_zhangjiao';
    // 配置文件相对仓库根目录的路径
    this.configBase = `example/${this.gameId}/config/`;

    this.platform = 'mobile'; // 当前编辑平台
    this.layouts = {
      desktop: this._cloneDefault('desktop'),
      mobile: this._cloneDefault('mobile'),
      loginDesktop: this._cloneDefault('loginDesktop'),
      loginMobile: this._cloneDefault('loginMobile')
    };
    this.selectedId = null;
    // 多选集合（与面板编辑器同模式）：selectedId 为主选中项，属性面板跟随它
    this.selectedIds = new Set();
    this.selectedPanelPart = null;
    this.scale = 1; // 预览缩放

    // 与场景/面板编辑器一致的快照历史：后退(撤销)/前进(重做)仅保存布局数据。
    this.undoStack = [];
    this.redoStack = [];
    this.maxHistorySize = 50;
    // 属性输入连续编辑期间的历史快照（focus 捕获、change 提交）
    this._propHistorySnapshot = null;

    // 显隐/锁定为编辑器状态：按 gameId 存 localStorage，不写入布局 JSON 污染运行时配置
    this._editorStateKey = `yijian18.uie.editorState.${this.gameId}`;
    // 编辑器中删除掉的内置控件 id（按平台记）：避免 _mergeLayout 每次加载又把默认定义补回来
    this._removedComponentIds = {};
    this._dragState = null;
    // 方向键按住状态：每个方向独立计时，支持斜向微调（与面板编辑器同模式）
    this._arrowKeyHolds = new Map();
    this._arrowHistorySnapshot = null;
    this._arrowHistoryChanged = false;
    this._initialized = false;
    this._loginBackgroundImage = '';
    this._panelLayoutDocument = null;
    this._panelLayouts = {};
    this._onboardingUiDocument = null;
    // 快捷控件的数据来源：技能表 config/skills.json、图片表 assets/manifests/assets.json（均为现有配置）
    this._skillCatalog = [];
    this._imageCatalog = [];
    this._componentFilter = 'all';

    // 手柄绑定编辑器数据（与 Xbox360Profile.DEFAULT_BINDINGS 同构）
    this._defaultGamepadBindings = null; // 异步加载
    this._gamepadBindings = {};
    this._gamepadDeadzone = 0.22;
    this._gamepadTriggerThreshold = 0.5;
    this._gamepadMeta = null; // { PadButton, PAD_BUTTON_LABELS, BINDABLE_ACTIONS, ... }
  }

  _cloneDefault(platform) {
    const defaultPlatform = LOGIN_LAYOUT_PLATFORMS.has(platform) ? 'login' : platform;
    return JSON.parse(JSON.stringify(DEFAULT_COMPONENTS[defaultPlatform]));
  }

  _getRemovedComponentSet(platform) {
    if (!this._removedComponentIds[platform]) this._removedComponentIds[platform] = new Set();
    return this._removedComponentIds[platform];
  }

  /** 该控件是否允许在编辑器中删除：HUD 玩家状态子部件 / 快捷自建控件 / 安卓触屏按钮。 */
  _isDeletableComponent(component) {
    if (!component) return false;
    if (DELETABLE_COMPONENT_IDS.has(component.id)) return true;
    if (/^quick-/.test(component.id)) return true;
    return this.platform === 'mobile'
      && component.kind === 'button'
      && MOBILE_TOUCH_BUTTON_IDS.has(component.id);
  }

  /** 删除选中的可删除控件（HUD 子部件 / 快捷自建控件 / 安卓触屏按钮）。 */
  _deleteSelectedComponent() {
    const layout = this.layouts[this.platform];
    if (!layout || !Array.isArray(layout.components)) return;
    const comp = layout.components.find(candidate => candidate.id === this.selectedId);
    if (!comp) {
      this._setStatus('请先选择要删除的控件', true);
      return;
    }
    if (!this._isDeletableComponent(comp)) {
      this._setStatus(`控件 ${comp.id} 是布局稳定件（小地图/背包/任务等由运行时代码消费），不支持删除`, true);
      return;
    }
    if (!confirm(`删除控件「${comp.label || comp.id}」（${comp.id}）？保存后运行时按删除后的布局显示。`)) return;
    const snapshot = this._createHistorySnapshot();
    layout.components.splice(layout.components.indexOf(comp), 1);
    // 内置默认件记录删除（快捷自建件不在默认表里，无需记录）
    if (!/^quick-/.test(comp.id)) {
      this._getRemovedComponentSet(this.platform).add(comp.id);
      this._saveEditorState();
    }
    this._clearComponentSelection();
    this._commitHistorySnapshot(snapshot);
    if (DELETABLE_COMPONENT_IDS.has(comp.id)) {
      this._setStatus(`已删除 ${comp.label || comp.id}（未保存）：游戏内不再显示玩家 HUD，可从左侧「＋ 添加 HUD 部件」加回`);
    } else {
      this._setStatus(`已删除控件：${comp.id}（未保存）`);
    }
    this._render();
  }

  /** 工具栏删除按钮的可用状态跟随当前选中件。 */
  _updateDeleteButtonState() {
    const button = this.container.querySelector('#uie-delete-comp');
    if (!button) return;
    const isLayoutPlatform = EDITABLE_LAYOUT_PLATFORMS.includes(this.platform);
    const comp = isLayoutPlatform
      ? this._getLayoutComponents().find(candidate => candidate.id === this.selectedId)
      : null;
    button.hidden = !isLayoutPlatform;
    button.disabled = !comp || !this._isDeletableComponent(comp);
  }

  /** HUD 部件添加区：PC/安卓页签显示，列出布局中缺失的 hud-* 部件。 */
  _updateHudAddControls() {
    const block = this.container.querySelector('#uie-hud-add-block');
    const selector = this.container.querySelector('#uie-hud-add-type');
    if (!block || !selector) return;
    const supportsHud = this.platform === 'desktop' || this.platform === 'mobile';
    block.hidden = !supportsHud;
    if (!supportsHud) return;

    const existingIds = new Set(this._getLayoutComponents().map(component => component.id));
    const defaults = DEFAULT_COMPONENTS[this.platform]?.components || [];
    const missing = [...DELETABLE_COMPONENT_IDS].filter(id => !existingIds.has(id));
    selector.innerHTML = missing.length
      ? missing.map(id => {
        const template = defaults.find(component => component.id === id);
        return `<option value="${escapeHtml(id)}">${escapeHtml(template?.label || id)}（${id}）</option>`;
      }).join('')
      : '<option value="">HUD 部件已齐全</option>';
    this.container.querySelector('#uie-hud-add').disabled = missing.length === 0;
  }

  /** 把删除/缺失的 HUD 部件按默认定义加回布局（运行时按条目存在性渲染）。 */
  _addHudComponent() {
    if (this.platform !== 'desktop' && this.platform !== 'mobile') return;
    const componentId = String(this.container.querySelector('#uie-hud-add-type')?.value || '');
    const template = (DEFAULT_COMPONENTS[this.platform]?.components || [])
      .find(component => component.id === componentId);
    if (!template) return;
    const layout = this.layouts[this.platform];
    if (layout.components.some(component => component.id === componentId)) {
      this._setStatus(`HUD 部件已存在：${componentId}`, true);
      return;
    }
    const snapshot = this._createHistorySnapshot();
    const added = layout.components[layout.components.push(JSON.parse(JSON.stringify(template))) - 1];
    // 加回的内置件不再视为「已删除」（否则下次加载会被删除记录过滤掉）
    this._getRemovedComponentSet(this.platform).delete(added.id);
    this._saveEditorState();
    this._setComponentSelection([added], added.id);
    this.selectedPanelPart = null;
    this._commitHistorySnapshot(snapshot);
    this._setStatus(`已添加 HUD 部件：${added.label || added.id}（未保存），拖到目标位置后保存`);
    this._render();
  }

  // ─── 显示深度调整（右键菜单：上移/下移/置顶/置底，仿场景编辑器） ─────────

  /**
   * 调整部件显示深度。components 数组顺序即绘制顺序（越靠后越在上层）：
   * up=上移一层（更靠上）、down=下移一层、top=置顶、bottom=置底。
   */
  _moveComponentOrder(comp, mode) {
    const components = this._getLayoutComponents();
    const from = components.indexOf(comp);
    if (from < 0) return;
    let to = from;
    if (mode === 'up') to = Math.min(components.length - 1, from + 1);
    else if (mode === 'down') to = Math.max(0, from - 1);
    else if (mode === 'top') to = components.length - 1;
    else if (mode === 'bottom') to = 0;
    if (to === from) return;
    const snapshot = this._createHistorySnapshot();
    components.splice(from, 1);
    components.splice(to, 0, comp);
    this._commitHistorySnapshot(snapshot);
    this._setStatus(`已调整 ${comp.id} 显示深度（未保存）`);
    this._render();
  }

  /** 右键菜单：深度调整（上移/下移/置顶/置底）+ 可删件的删除入口。 */
  _showComponentContextMenu(e, comp) {
    this.removeContextMenu();
    const components = this._getLayoutComponents();
    const index = components.indexOf(comp);
    if (index < 0) return;
    e.preventDefault();
    // 右键即选中该部件，属性面板跟随（_render 不影响挂在 body 上的菜单本身）
    this._setComponentSelection([comp], comp.id);
    this._render();
    const menu = document.createElement('div');
    menu.id = 'uie-context-menu';
    menu.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;background:#16213e;border:1px solid #3a4a7e;border-radius:4px;padding:4px 0;z-index:99999;box-shadow:0 4px 12px rgba(0,0,0,0.4);font-size:13px;min-width:170px;`;
    const items = [
      { label: '↑ 上移一层（更靠上）', disabled: index >= components.length - 1, action: () => this._moveComponentOrder(comp, 'up') },
      { label: '↓ 下移一层（更靠下）', disabled: index <= 0, action: () => this._moveComponentOrder(comp, 'down') },
      { separator: true },
      { label: '⤒ 置顶', disabled: index >= components.length - 1, action: () => this._moveComponentOrder(comp, 'top') },
      { label: '⤓ 置底', disabled: index <= 0, action: () => this._moveComponentOrder(comp, 'bottom') }
    ];
    if (this._isDeletableComponent(comp)) {
      items.push({ separator: true });
      items.push({ label: '🗑 删除控件', action: () => this._deleteSelectedComponent() });
    }

    for (const item of items) {
      if (item.separator) {
        const sep = document.createElement('div');
        sep.style.cssText = 'height:1px;background:#3a4a7e;margin:4px 0;';
        menu.appendChild(sep);
        continue;
      }
      const el = document.createElement('div');
      el.textContent = item.label;
      el.style.cssText = `padding:6px 16px;cursor:${item.disabled ? 'default' : 'pointer'};color:${item.disabled ? '#666' : '#fff'};white-space:nowrap;`;
      if (!item.disabled) {
        el.addEventListener('mouseenter', () => { el.style.background = '#3a4a7e'; });
        el.addEventListener('mouseleave', () => { el.style.background = 'transparent'; });
        el.addEventListener('click', () => {
          item.action();
          this.removeContextMenu();
        });
      }
      menu.appendChild(el);
    }

    document.body.appendChild(menu);
    // 视口溢出翻转（与场景编辑器右键菜单同款）
    const menuRect = menu.getBoundingClientRect();
    let menuX = e.clientX;
    let menuY = e.clientY;
    if (menuX + menuRect.width > window.innerWidth - 4) {
      menuX = Math.max(4, menuX - menuRect.width);
    }
    if (menuY + menuRect.height > window.innerHeight - 4) {
      menuY = Math.max(4, menuY - menuRect.height);
    }
    menu.style.left = `${menuX}px`;
    menu.style.top = `${menuY}px`;

    this._contextMenuCloser = (ev) => {
      if (!menu.contains(ev.target)) this.removeContextMenu();
    };
    setTimeout(() => {
      document.addEventListener('mousedown', this._contextMenuCloser);
    }, 0);
  }

  removeContextMenu() {
    document.getElementById('uie-context-menu')?.remove();
    if (this._contextMenuCloser) {
      document.removeEventListener('mousedown', this._contextMenuCloser);
      this._contextMenuCloser = null;
    }
  }

  // ─── 显隐/锁定状态持久化（localStorage，按 gameId+平台隔离） ─────────────

  /** 从 localStorage 还原各平台控件的 editorHidden/editorLocked + 已删除内置控件记录。 */
  _loadEditorState() {
    let state = null;
    try {
      state = JSON.parse(localStorage.getItem(this._editorStateKey) || 'null');
    } catch (e) {
      return;
    }
    if (!state || typeof state !== 'object') return;
    for (const platform of EDITABLE_LAYOUT_PLATFORMS) {
      const platformState = state[platform];
      const layout = this.layouts[platform];
      if (!platformState || !Array.isArray(layout?.components)) continue;
      for (const comp of layout.components) {
        // 持久化状态为唯一事实来源：先清空再从存储还原（避免快照历史带回旧标记）
        delete comp.editorHidden;
        delete comp.editorLocked;
        const flags = platformState[comp.id];
        if (!flags) continue;
        if (flags.hidden === true) comp.editorHidden = true;
        if (flags.locked === true) comp.editorLocked = true;
      }
    }
    const removedMap = state.removedComponents;
    if (removedMap && typeof removedMap === 'object') {
      for (const platform of EDITABLE_LAYOUT_PLATFORMS) {
        const ids = removedMap[platform];
        if (Array.isArray(ids)) this._removedComponentIds[platform] = new Set(ids);
      }
    }
  }

  /** 把各平台控件的 editorHidden/editorLocked + 已删除内置控件记录写入 localStorage。 */
  _saveEditorState() {
    const state = { removedComponents: {} };
    for (const platform of EDITABLE_LAYOUT_PLATFORMS) {
      const platformState = {};
      for (const comp of this.layouts[platform]?.components || []) {
        if (comp.editorHidden !== true && comp.editorLocked !== true) continue;
        platformState[comp.id] = {
          ...(comp.editorHidden === true ? { hidden: true } : {}),
          ...(comp.editorLocked === true ? { locked: true } : {})
        };
      }
      state[platform] = platformState;
      const removedIds = this._removedComponentIds[platform];
      if (removedIds?.size) state.removedComponents[platform] = [...removedIds];
    }
    try {
      localStorage.setItem(this._editorStateKey, JSON.stringify(state));
    } catch (e) {
      // 隐私模式/存储满等情况忽略：显隐锁定降级为本次会话有效
    }
  }

  // ─── 快照历史（后退=撤销 / 前进=重做，与场景/面板编辑器同模式） ───────────

  _createHistorySnapshot() {
    return JSON.stringify({ layouts: this.layouts });
  }

  _commitHistorySnapshot(snapshot) {
    if (!snapshot || snapshot === this._createHistorySnapshot()) return false;
    this.undoStack.push(snapshot);
    if (this.undoStack.length > this.maxHistorySize) this.undoStack.shift();
    this.redoStack = [];
    this._updateHistoryButtons();
    return true;
  }

  saveHistory() {
    this.undoStack.push(this._createHistorySnapshot());
    if (this.undoStack.length > this.maxHistorySize) this.undoStack.shift();
    this.redoStack = [];
    this._updateHistoryButtons();
  }

  _restoreHistorySnapshot(snapshot) {
    const state = JSON.parse(snapshot);
    this.layouts = state.layouts;
    this._clearArrowKeyHolds(false);
    this.selectedId = null;
    this.selectedIds.clear();
    this.selectedPanelPart = null;
    this._dragState = null;
    // 显隐/锁定不参与撤销历史，恢复后仍以持久化状态为准
    this._loadEditorState();
    this._render();
  }

  undo() {
    if (this.undoStack.length === 0) return;
    this.redoStack.push(this._createHistorySnapshot());
    this._restoreHistorySnapshot(this.undoStack.pop());
    this._setStatus('↶ 已后退');
  }

  redo() {
    if (this.redoStack.length === 0) return;
    this.undoStack.push(this._createHistorySnapshot());
    this._restoreHistorySnapshot(this.redoStack.pop());
    this._setStatus('↷ 已前进');
  }

  _updateHistoryButtons() {
    const undoButton = this.container?.querySelector('#uie-undo');
    const redoButton = this.container?.querySelector('#uie-redo');
    if (undoButton) undoButton.disabled = this.undoStack.length === 0;
    if (redoButton) redoButton.disabled = this.redoStack.length === 0;
  }

  /** Ctrl+Z 后退 / Ctrl+Y 或 Ctrl+Shift+Z 前进（输入框焦点时交给浏览器原生行为）。 */
  _bindHistoryShortcuts() {
    this._onHistoryKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement || target?.isContentEditable) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if (key === 'y') {
        e.preventDefault();
        this.redo();
      }
    };
    document.addEventListener('keydown', this._onHistoryKeyDown);
  }

  /** 初始化（首次显示时调用） */
  async init() {
    if (this._initialized) return;
    this._initialized = true;
    this._buildUI();
    await this._loadFromFiles();
    this._loadEditorState();
    await this._loadLoginAppearanceConfig();
    await this._loadPanelLayout();
    // 面板的内外框比例由面板编辑器维护，这里先把历史数据规范到该比例
    this._normalizePanelAspects();
    await this._loadGamepadConfig();
    await this._loadHintsConfig();
    await this._loadOnboardingUiConfig();
    await this._loadEditorCatalogs();
    this._render();
  }

  /**
   * 从项目配置读取登录页外观（同一套数据：game.project.json → system.login，
   * 系统编辑器「登录界面」页签为另一配置入口）。同时驱动舞台登录页预览背景。
   */
  async _loadLoginAppearanceConfig() {
    this._loginBackgroundImage = '';
    this._loginAppearance = null;
    this._loginAppearanceDirty = false;
    try {
      const projectFile = `example/${this.gameId}/game.project.json`;
      const response = await fetch('/api/read-file?path=' + encodeURIComponent(projectFile));
      if (!response.ok) return;
      const data = await response.json();
      if (!data || !data.ok || !data.content) return;
      const project = JSON.parse(data.content);
      const login = project?.system?.login;
      if (!login || typeof login !== 'object') return;
      // 编辑用克隆；保存时重读最新文件、只替换 system.login 子对象后写回，不覆盖其他入口的改动
      this._loginAppearance = structuredClone(login);
      if (!this._loginAppearance.menuAlign) {
        this._loginAppearance.menuAlign = { vertical: 'middle', horizontal: 'center' };
      }
      for (const key of ['titleAlign', 'subtitleAlign']) {
        if (!this._loginAppearance.menuAlign[key]) {
          this._loginAppearance.menuAlign[key] = this._loginAppearance.menuAlign.horizontal;
        }
      }
      const imagePath = typeof this._loginAppearance.backgroundImage === 'string' ? this._loginAppearance.backgroundImage : '';
      if (imagePath.trim()) {
        const normalizedPath = imagePath.trim().replace(/\\/g, '/').replace(/^(\.\.\/)+/, '');
        this._loginBackgroundImage = normalizedPath.startsWith('assets/')
          ? `../example/${this.gameId}/${normalizedPath}`
          : normalizedPath;
      }
    } catch (e) {
      console.warn('UIEditor: 登录页外观配置加载失败', e);
    }
  }

  /** 登录页外观区块（登录页签专属）：文字内容 / 继续游戏区块对齐 / 背景与样式。 */
  _renderLoginAppearanceSection() {
    const lg = this._loginAppearance;
    if (!lg) return '';
    const ma = lg.menuAlign || {};
    const alignOptions = (pairs, current) => pairs
      .map(([value, text]) => `<option value="${value}"${value === current ? ' selected' : ''}>${text}</option>`).join('');
    const horizontalPairs = [['left', '左'], ['center', '中'], ['right', '右']];
    const textField = (field, label, placeholder) =>
      `<div class="uie-prop-row"><label>${label}</label><input type="text" data-login-field="${field}" value="${escapeHtml(String(lg[field] ?? ''))}"${placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : ''}></div>`;
    const colorField = (field, label) =>
      `<div class="uie-prop-row"><label>${label}</label><input type="text" data-login-field="${field}" value="${escapeHtml(String(lg[field] ?? ''))}" placeholder="#rrggbb 或 rgba(...)"></div>`;
    return `
      <h4 style="margin-top:14px">登录页外观</h4>
      ${textField('title', '标题')}
      ${textField('subtitle', '副标题')}
      <div class="uie-prop-row"><label>文字描述</label><textarea data-login-field="description" rows="3">${escapeHtml(String(lg.description ?? ''))}</textarea></div>
      <div class="uie-prop-row"><label>显示描述</label><input type="checkbox" data-login-field="showDescription"${lg.showDescription !== false ? ' checked' : ''}></div>
      ${textField('backgroundImage', '背景图URL', 'assets/images/login-bg.jpg')}
      ${colorField('backgroundColor', '背景色')}
      ${colorField('panelColor', '面板色')}
      ${colorField('titleColor', '标题色')}
      ${colorField('textColor', '文字色')}
      ${colorField('buttonColor', '按钮色')}
      <div class="uie-prop-row"><label>竖直对齐</label><select data-login-align="vertical">${alignOptions([['top', '上'], ['middle', '中'], ['bottom', '下']], ma.vertical)}</select></div>
      <div class="uie-prop-row"><label>左右对齐</label><select data-login-align="horizontal">${alignOptions(horizontalPairs, ma.horizontal)}</select></div>
      <div class="uie-prop-row"><label>标题对齐</label><select data-login-align="titleAlign">${alignOptions(horizontalPairs, ma.titleAlign || ma.horizontal)}</select></div>
      <div class="uie-prop-row"><label>副标题对齐</label><select data-login-align="subtitleAlign">${alignOptions(horizontalPairs, ma.subtitleAlign || ma.horizontal)}</select></div>
      <div class="uie-prop-empty" style="margin-top:6px">与系统编辑器共用同一套数据（game.project.json → system.login）；布局组件坐标在此舞台编辑，对齐方式决定登录组合的排布。</div>
    `;
  }

  /** 绑定登录页外观输入；任何修改标脏，保存时经 _saveLoginAppearance 写回。 */
  _bindLoginAppearanceInputs(scope) {
    const lg = this._loginAppearance;
    if (!lg) return;
    lg.menuAlign = lg.menuAlign || {};
    scope.querySelectorAll('[data-login-field]').forEach(input => {
      const key = input.dataset.loginField;
      if (key === 'showDescription') {
        input.addEventListener('change', () => {
          lg.showDescription = input.checked;
          this._loginAppearanceDirty = true;
        });
      } else if (key === 'backgroundImage') {
        // 背景图失焦即刷新舞台预览（与运行时同一归一化规则）
        input.addEventListener('change', () => {
          const value = String(input.value || '').trim();
          lg.backgroundImage = value;
          this._loginAppearanceDirty = true;
          const normalized = value.replace(/\\/g, '/').replace(/^(\.\.\/)+/, '');
          this._loginBackgroundImage = normalized.startsWith('assets/')
            ? `../example/${this.gameId}/${normalized}`
            : normalized;
          this._render();
        });
      } else {
        input.addEventListener('change', () => {
          lg[key] = input.value;
          this._loginAppearanceDirty = true;
        });
      }
    });
    scope.querySelectorAll('[data-login-align]').forEach(select => {
      select.addEventListener('change', () => {
        lg.menuAlign[select.dataset.loginAlign] = select.value;
        this._loginAppearanceDirty = true;
      });
    });
  }

  /** 写回 game.project.json 的 system.login（保存时点重读最新文件，只替换 login 子对象）。 */
  async _saveLoginAppearance() {
    if (!this._loginAppearance) throw new Error('登录页外观配置尚未加载');
    if (!this._loginAppearanceDirty) return false;
    const projectFile = `example/${this.gameId}/game.project.json`;
    const response = await fetch('/api/read-file?path=' + encodeURIComponent(projectFile));
    if (!response.ok) throw new Error('game.project.json 读取失败');
    const data = await response.json();
    if (!data || !data.ok || !data.content) throw new Error('game.project.json 不可读');
    const project = JSON.parse(data.content);
    project.system = project.system || {};
    project.system.login = structuredClone(this._loginAppearance);
    await replaceCanonicalFile(projectFile, JSON.stringify(project, null, 2));
    this._loginAppearanceDirty = false;
    return true;
  }

  /**
   * 加载操作提示文案表（内置默认 + config/InputHints.json 覆盖）。
   * 文案表由框架的 InputHints 提供，编辑器只做展示与写回，避免两处维护默认值。
   */
  async _loadHintsConfig() {
    try {
      const mod = await import('../src/core/input/InputHints.js');
      this._inputHints = mod.InputHints;
      this._hintDefaults = this._inputHints.getDefaultActions();
      // 先叠加项目已保存的覆盖，再取全量表
      const file = this.configBase + 'InputHints.json';
      try {
        const res = await fetch('/api/read-file?path=' + encodeURIComponent(file));
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok && data.content) {
            const parsed = JSON.parse(data.content);
            this._inputHints.merge(parsed && parsed.actions ? parsed.actions : parsed);
          }
        }
      } catch (e) {
        // 没有覆盖文件，用默认表
      }
      this._hintActions = this._inputHints.getActions();
    } catch (e) {
      console.warn('UIEditor: InputHints 加载失败，提示文案编辑器不可用', e);
      this._inputHints = null;
      this._hintActions = null;
    }
  }

  /** 保存提示文案覆盖到 config/InputHints.json */
  async _saveHintsConfig() {
    if (!this._hintActions) throw new Error('提示文案配置尚未加载');
    const file = this.configBase + 'InputHints.json';
    const content = JSON.stringify({ actions: this._hintActions }, null, 2);
    await replaceCanonicalFile(file, content);
    return true;
  }

  /**
   * 三套方案下该动作的短语预览。
   * 把编辑中的文案表和手柄绑定灌进 InputHints 再强制方案取值，
   * 保证预览与游戏内实际显示完全同源。
   * @private
   */
  _previewHint(action, scheme) {
    if (!this._inputHints) return '';
    const hints = this._inputHints;
    hints.merge(this._hintActions);
    hints.setInputManager({
      gamepad: { isConnected: () => true, bindings: this._gamepadBindings }
    });
    hints.setScheme(scheme);
    const text = hints.phrase(action);
    hints.setScheme(null);
    return text;
  }

  /**
   * 取组件被锁定的宽高比（来自面板编辑器的面板尺寸）。
   * @param {Object} comp - UI 布局组件
   * @returns {number|null} 宽/高比，无约束时返回 null
   */
  _getLockedAspect(comp) {
    if (!comp || ASPECT_FREE_PANEL_IDS.has(comp.id)) return null;
    const panel = comp && this._panelLayouts ? this._panelLayouts[comp.id] : null;
    if (!panel || !panel.width || !panel.height) return null;
    return panel.width / panel.height;
  }

  /**
   * 把面板类组件的尺寸规范到面板编辑器定义的比例。
   * 取放大方向（面积不缩小），符合"等比时尽量最大化"。
   */
  _normalizePanelAspects() {
    for (const platform of EDITABLE_LAYOUT_PLATFORMS) {
      const layout = this.layouts[platform];
      if (!layout || !Array.isArray(layout.components)) continue;
      for (const comp of layout.components) {
        const aspect = this._getLockedAspect(comp);
        if (!aspect) continue;
        const byWidth = comp.width;
        const byHeight = Math.round(comp.height * aspect);
        const width = Math.max(byWidth, byHeight);
        comp.width = width;
        comp.height = Math.round(width / aspect);
      }
    }
  }

  /** 加载并保留完整面板布局文档，映射项与 panels[] 共用同一对象引用。 */
  async _loadPanelLayout() {
    this._panelLayoutDocument = null;
    this._panelLayouts = {};
    try {
      const file = this.configBase + 'PanelLayout.json';
      const res = await fetch('/api/read-file?path=' + encodeURIComponent(file));
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok && data.content) {
        const parsed = JSON.parse(data.content);
        if (parsed && Array.isArray(parsed.panels)) {
          this._panelLayoutDocument = parsed;
          for (const panel of parsed.panels) {
            this._panelLayouts[panel.id] = panel;
          }
        }
      }
    } catch (e) {
      console.warn('UIEditor: PanelLayout 加载失败，面板子部件编辑不可用', e);
    }
  }

  /** 从 JSON 文件加载已保存布局（覆盖默认值）。旧 LoginLayout.json 仅兼容为 PC 登录布局回退。 */
  async _loadFromFiles() {
    for (const platform of EDITABLE_LAYOUT_PLATFORMS) {
      const fileNames = [layoutFileName(platform)];
      if (platform === 'loginDesktop') fileNames.push('LoginLayout.json');
      for (const fileName of fileNames) {
        const file = this.configBase + fileName;
        try {
          const res = await fetch('/api/read-file?path=' + encodeURIComponent(file));
          if (!res.ok) continue;
          const data = await res.json();
          if (!data?.ok || !data.content) continue;
          const parsed = JSON.parse(data.content);
          // 合并：以文件为准，但保留默认组件中文件缺失的项（编辑器中删除过的内置件除外）
          this.layouts[platform] = this._mergeLayout(this._cloneDefault(platform), parsed, {
            preserveExactComponents: platform === 'mobile',
            removedIds: this._getRemovedComponentSet(platform)
          });
          break;
        } catch (e) {
          console.warn('UIEditor: 加载布局失败', platform, e);
        }
      }
    }
  }

  /** 合并已存布局到默认结构（优先用百分比还原到当前编辑器画布像素） */
  _mergeLayout(base, saved, { preserveExactComponents = false, removedIds = null } = {}) {
    if (!saved || !Array.isArray(saved.components)) return base;
    if (saved.canvas) base.canvas = saved.canvas;
    const cw = base.canvas.width;
    const ch = base.canvas.height;
    const savedMap = new Map(saved.components
      .filter(component => component && typeof component.id === 'string' && component.id)
      .map(component => [component.id, component]));
    const restoreComponent = (template, source) => {
      const component = { ...template, ...source };
      if (source.xPct !== undefined) {
        component.x = Math.round(source.xPct * cw);
        component.y = Math.round(source.yPct * ch);
        component.width = Math.round(source.wPct * cw);
        component.height = Math.round(source.hPct * ch);
      } else {
        component.x = source.x;
        component.y = source.y;
        component.width = source.width;
        component.height = source.height;
      }
      for (const field of BADGE_TEXT_LAYOUT_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(source, field)) continue;
        const value = Number(source[field]);
        if (Number.isFinite(value)) component[field] = value;
      }
      return component;
    };

    if (preserveExactComponents) {
      const defaultsById = new Map(base.components.map(component => [component.id, component]));
      base.components = [...savedMap.values()].map(component => restoreComponent(
        defaultsById.get(component.id) || {},
        component
      ));
      // 稳定面板条目补齐（kind panel 的内置默认件缺失时补回——新内置面板在旧布局文件中出现）；
      // 编辑器中显式删除过的（removedIds）不补
      const afterIds = new Set(base.components.map(component => component.id));
      for (const template of DEFAULT_COMPONENTS.mobile?.components || []) {
        if (template.kind !== 'panel') continue;
        if (afterIds.has(template.id) || removedIds?.has(template.id)) continue;
        base.components.push(JSON.parse(JSON.stringify(template)));
      }
      return base;
    }

    for (const comp of base.components) {
      const savedComponent = savedMap.get(comp.id);
      if (!savedComponent) continue;
      Object.assign(comp, restoreComponent(comp, savedComponent));
    }
    // 编辑器中删除过的内置控件不再从默认定义补回（恢复默认时会清掉删除记录）
    if (removedIds?.size) {
      base.components = base.components.filter(component => !removedIds.has(component.id));
    }
    return base;
  }

  /** 构建编辑器 DOM 结构 */
  _buildUI() {
    this.container.innerHTML = `
      <div class="uie-root">
        <div class="uie-toolbar">
          <button id="uie-save" class="primary">💾 保存到文件</button>
          <div class="uie-platform-switch">
            <button data-platform="mobile" class="active">📱 Android UI</button>
            <button data-platform="desktop">🖥️ PC UI</button>
            <button data-platform="loginDesktop">🖥️ PC UI 登录页面</button>
            <button data-platform="loginMobile">📱 Android UI 登录页面</button>
            <button data-platform="gamepad">🎮 手柄按键配置</button>
            <button data-platform="hints">💬 按键提示文案</button>
            <button data-platform="onboarding">🪜 按键引导显示</button>
          </div>
          <div class="uie-actions">
            <div class="uie-mobile-button-actions" id="uie-mobile-button-actions" hidden>
              <select id="uie-mobile-button-template" aria-label="选择要添加的 Android 按钮"></select>
              <button id="uie-mobile-button-add" type="button">＋ 添加按钮</button>
            </div>
            <button id="uie-delete-comp" title="删除选中的可删除控件（HUD 子部件/自建控件/安卓触屏按钮）" hidden>🗑 删除控件</button>
            <button id="uie-undo" title="后退/撤销 (Ctrl+Z)">↶ 后退</button>
            <button id="uie-redo" title="前进/重做 (Ctrl+Y)">↷ 前进</button>
            <button id="uie-reset">恢复默认</button>
          </div>
        </div>
        <div class="uie-main">
          <div class="uie-list" id="uie-list">
            <h4>控件列表</h4>
            <div class="uie-list-tools">
              <select id="uie-component-filter" title="按类型筛选控件列表">
                <option value="all">全部类型</option>
                ${Object.entries(UI_COMPONENT_TYPES).map(([type, def]) =>
                  `<option value="${type}">${def.badge} ${def.label}</option>`).join('')}
              </select>
            </div>
            <div class="uie-list-items" id="uie-list-items"></div>
            <div class="uie-add-comp">
              <select id="uie-add-type" title="新控件的类型">
                ${Object.entries(UI_COMPONENT_TYPES).map(([type, def]) =>
                  `<option value="${type}">${def.badge} ${def.label}</option>`).join('')}
              </select>
              <input id="uie-add-label" type="text" placeholder="名称（可空）">
              <button id="uie-add-comp" type="button">＋ 新增控件</button>
            </div>
            <div class="uie-add-comp" id="uie-hud-add-block" hidden>
              <select id="uie-hud-add-type" title="选择要添加回的 HUD 部件（玩家HUD面板）"></select>
              <button id="uie-hud-add" type="button">＋ 添加 HUD 部件</button>
            </div>
            <h4 class="uie-skill-title">技能列表 <span id="uie-skill-count"></span></h4>
            <div class="uie-skill-tools">
              <input id="uie-skill-search" type="text" placeholder="搜索技能 / id">
            </div>
            <div class="uie-skill-list" id="uie-skill-list"></div>
          </div>
          <div class="uie-resizer" id="uie-resizer-left" title="拖动调整控件列表宽度"></div>
          <div class="uie-stage-wrap">
            <div class="uie-stage" id="uie-stage"></div>
          </div>
          <div class="uie-resizer" id="uie-resizer-right" title="拖动调整属性面板宽度"></div>
          <div class="uie-props" id="uie-props">
            <h4>属性</h4>
            <div class="uie-prop-empty">选择一个组件</div>
          </div>
        </div>
        <div class="uie-status" id="uie-status"></div>
        <div class="uie-save-feedback" id="uie-save-feedback" role="status" aria-live="polite"></div>
      </div>
    `;
    this._injectStyles();

    // 平台切换
    this.container.querySelectorAll('.uie-platform-switch button').forEach(btn => {
      btn.addEventListener('click', () => {
        this.platform = btn.dataset.platform;
        this.container.querySelectorAll('.uie-platform-switch button')
          .forEach(b => b.classList.toggle('active', b === btn));
        this._clearArrowKeyHolds(false);
        this.selectedId = null;
        this.selectedIds.clear();
        this.selectedPanelPart = null;
        this._render();
      });
    });

    this.container.querySelector('#uie-mobile-button-add').addEventListener('click', () => this._addMobileTouchButton());
    this.container.querySelector('#uie-delete-comp').addEventListener('click', () => this._deleteSelectedComponent());
    this.container.querySelector('#uie-hud-add').addEventListener('click', () => this._addHudComponent());
    this.container.querySelector('#uie-component-filter').addEventListener('change', (e) => {
      this._componentFilter = e.target.value || 'all';
      this._renderComponentList();
    });
    this.container.querySelector('#uie-add-comp').addEventListener('click', () => this._addQuickComponent());
    this.container.querySelector('#uie-skill-search').addEventListener('input', () => this._renderSkillList());
    this.container.querySelector('#uie-undo').addEventListener('click', () => this.undo());
    this.container.querySelector('#uie-redo').addEventListener('click', () => this.redo());
    this._bindHistoryShortcuts();
    this._bindArrowKeys();
    this._updateHistoryButtons();
    this._setupResizer(this.container.querySelector('#uie-resizer-left'), this.container.querySelector('#uie-list'), 160, 420);
    this._setupResizer(this.container.querySelector('#uie-resizer-right'), this.container.querySelector('#uie-props'), 200, 440);
    // 空白区按下拖动 = 框选多选（与面板编辑器同交互）；部件自身的 mousedown 会冒泡，处理函数里排除
    this.container.querySelector('#uie-stage').addEventListener('mousedown', (e) => this._onStageMouseDown(e));

    this.container.querySelector('#uie-save').addEventListener('click', async () => {
      try {
        await this.save();
      } catch (error) {
        const message = `保存失败：${error?.message || String(error)}`;
        this._setStatus(message, true);
        this._showSaveFeedback(message, true);
      }
    });
    this.container.querySelector('#uie-reset').addEventListener('click', () => {
      if (this.platform === 'onboarding') {
        if (this._onboardingUiDocument && confirm('恢复 S01 引导显示规则为当前文件重载前状态？(未保存)')) {
          void this._loadOnboardingUiConfig().then(() => this._render());
        }
        return;
      }
      if (this.platform === 'hints') {
        if (this._hintDefaults && confirm('恢复提示文案为默认？(未保存)')) {
          this._hintActions = JSON.parse(JSON.stringify(this._hintDefaults));
          this._render();
        }
        return;
      }
      if (this.platform === 'gamepad') {
        if (confirm('恢复手柄绑定为默认？(未保存)')) {
          this._gamepadBindings = { ...this._defaultGamepadBindings };
          this._gamepadDeadzone = 0.22;
          this._gamepadTriggerThreshold = 0.5;
          this._render();
        }
        return;
      }
      if (confirm('恢复当前平台为默认布局？(未保存)')) {
        const snapshot = this._createHistorySnapshot();
        this.layouts[this.platform] = this._cloneDefault(this.platform);
        this._clearArrowKeyHolds(false);
        // 恢复默认 = 默认控件全部找回，清掉本平台的删除记录
        this._removedComponentIds[this.platform] = new Set();
        this._saveEditorState();
        this.selectedId = null;
        this.selectedIds.clear();
        this.selectedPanelPart = null;
        this._saveEditorState(); // 当前平台显隐/锁定一并复位
        this._commitHistorySnapshot(snapshot);
        this._render();
      }
    });
  }

  _mobileButtonTemplates() {
    return DEFAULT_COMPONENTS.mobile.components
      .filter(component => component.kind === 'button' && MOBILE_TOUCH_BUTTON_IDS.has(component.id));
  }

  _updateMobileButtonControls() {
    const controls = this.container.querySelector('#uie-mobile-button-actions');
    const selector = this.container.querySelector('#uie-mobile-button-template');
    if (!controls || !selector) return;

    const isMobile = this.platform === 'mobile';
    controls.hidden = !isMobile;
    if (!isMobile) return;

    const layout = this.layouts.mobile;
    const existingIds = new Set(layout?.components?.map(component => component.id) || []);
    const missing = this._mobileButtonTemplates().filter(component => !existingIds.has(component.id));
    selector.innerHTML = missing.length
      ? missing.map(component => `<option value="${escapeHtml(component.id)}">${escapeHtml(component.label)}（${escapeHtml(component.id)}）</option>`).join('')
      : '<option value="">没有可添加的 Android 按钮</option>';
    const addButton = this.container.querySelector('#uie-mobile-button-add');
    if (addButton) addButton.disabled = missing.length === 0;
  }

  _addMobileTouchButton() {
    if (this.platform !== 'mobile') return;
    const selector = this.container.querySelector('#uie-mobile-button-template');
    const componentId = String(selector?.value || '');
    const template = this._mobileButtonTemplates().find(component => component.id === componentId);
    if (!template) {
      this._setStatus('没有可添加的 Android 按钮', true);
      return;
    }
    const layout = this.layouts.mobile;
    if (layout.components.some(component => component.id === componentId)) {
      this._setStatus(`Android 按钮已存在：${componentId}`, true);
      return;
    }
    const snapshot = this._createHistorySnapshot();
    const added = layout.components[layout.components.push(structuredClone(template)) - 1];
    // 重新加回的内置按钮不再视为「已删除」（否则下次加载会被删除记录过滤掉）
    this._getRemovedComponentSet('mobile').delete(added.id);
    this._saveEditorState();
    this._setComponentSelection([added], added.id);
    this.selectedPanelPart = null;
    this._commitHistorySnapshot(snapshot);
    this._setStatus(`已添加 Android 按钮：${template.label}（未保存）`);
    this._render();
  }

  // ─── 快捷控件：类型 / 新增 / 技能绑定 ───────────────────────────────────

  /** 按类型创建快捷控件（id 派生 quick-<type>-<n>，稳定唯一），返回新组件。 */
  _createQuickComponent(layout, type, label, extra = {}) {
    const def = UI_COMPONENT_TYPES[type];
    let index = 1;
    let id = '';
    do {
      id = `quick-${type}-${index++}`;
    } while (layout.components.some(component => component.id === id));
    const component = {
      id,
      label: label || def.label,
      kind: def.kind,
      uiType: type,
      anchor: 'topleft',
      x: Math.max(0, Math.round((layout.canvas.width - def.defaults.width) / 2)),
      y: Math.max(0, Math.round((layout.canvas.height - def.defaults.height) / 2)),
      width: def.defaults.width,
      height: def.defaults.height,
      ...(type === 'healthbar' ? { value: 100, valueMax: 100, barColor: '#e74c3c', showText: false } : {}),
      ...(type === 'manabar' ? { value: 100, valueMax: 100, barColor: '#3d8bfd', showText: false } : {}),
      ...(type === 'avatar' ? { frameColor: '#c9a227' } : {}),
      ...extra
    };
    layout.components.push(component);
    return component;
  }

  /** 左下「＋ 新增控件」：类型来自下拉，名称可空。 */
  _addQuickComponent() {
    const layout = this.layouts[this.platform];
    if (!layout || !Array.isArray(layout.components)) {
      this._setStatus('当前页签不支持新增控件', true);
      return;
    }
    const type = this.container.querySelector('#uie-add-type')?.value || 'button';
    const def = UI_COMPONENT_TYPES[type];
    if (!def) return;
    const labelInput = this.container.querySelector('#uie-add-label');
    const label = String(labelInput?.value || '').trim();
    const snapshot = this._createHistorySnapshot();
    let extra = {};
    if (type === 'skill' && this._skillCatalog[0]) {
      extra = {
        skillId: this._skillCatalog[0].id,
        ...(this._skillCatalog[0].icon ? { icon: this._skillCatalog[0].icon } : {})
      };
    }
    const component = this._createQuickComponent(layout, type, label, extra);
    this._setComponentSelection([component], component.id);
    this.selectedPanelPart = null;
    if (labelInput) labelInput.value = '';
    this._commitHistorySnapshot(snapshot);
    this._setStatus(`已新增${def.label}：${component.id}（未保存）`);
    this._render();
  }

  /**
   * 切换控件类型：几何/名称/图标/imageId 等通用属性保留；
   * 目标类型不支持的专属字段丢弃（可点「后退」撤销）。
   */
  _changeComponentType(component, nextType) {
    const def = UI_COMPONENT_TYPES[nextType];
    if (!component || !def) return;
    if (resolveComponentType(component) === nextType && component.uiType === nextType) return;
    const snapshot = this._createHistorySnapshot();
    component.uiType = nextType;
    component.kind = def.kind;
    if (!Number.isFinite(component.width) || component.width <= 0) component.width = def.defaults.width;
    if (!Number.isFinite(component.height) || component.height <= 0) component.height = def.defaults.height;
    if (nextType === 'healthbar' || nextType === 'manabar') {
      if (!Number.isFinite(component.valueMax)) {
        component.valueMax = 100;
        component.value = Number.isFinite(component.value) ? component.value : 100;
      }
      if (!component.barColor) component.barColor = nextType === 'healthbar' ? '#e74c3c' : '#3d8bfd';
    }
    if (nextType === 'resourcebar') {
      if (typeof component.text !== 'string') component.text = '';
      if (!component.barColor) component.barColor = '#ff5a1f';
      if (typeof component.showText !== 'boolean') component.showText = true;
    }
    const keep = new Set(def.fields);
    for (const key of ['skillId', 'action', 'text', 'value', 'valueMax', 'barColor', 'showText', 'frameColor', 'cooldownMask']) {
      if (!keep.has(key)) delete component[key];
    }
    this._commitHistorySnapshot(snapshot);
    this._setStatus(`控件 ${component.id} 类型改为${def.label}（未保存）`);
    this._render();
  }

  _findSkill(skillId) {
    return this._skillCatalog.find(skill => skill.id === skillId) || null;
  }

  /**
   * 点击技能列表：选中控件支持 skillId 则绑定；否则新建技能位并绑定。
   */
  _assignSkillToSelected(skillId) {
    const skill = this._findSkill(skillId);
    const layout = this.layouts[this.platform];
    if (!skill || !layout) return;
    const component = layout.components.find(candidate => candidate.id === this.selectedId);
    const type = component ? resolveComponentType(component) : null;
    const supportsSkill = type && UI_COMPONENT_TYPES[type].fields.includes('skillId');
    const snapshot = this._createHistorySnapshot();
    if (component && supportsSkill) {
      component.skillId = skillId;
      if (!component.icon && skill.icon) component.icon = skill.icon;
      this._commitHistorySnapshot(snapshot);
      this._setStatus(`已把技能「${skill.name}」绑定到 ${component.id}（未保存）`);
      this._render();
      return;
    }
    const created = this._createQuickComponent(layout, 'skill', skill.name, {
      skillId,
      ...(skill.icon ? { icon: skill.icon } : {})
    });
    this._setComponentSelection([created], created.id);
    this.selectedPanelPart = null;
    this._commitHistorySnapshot(snapshot);
    this._setStatus(`已新建技能位并绑定「${skill.name}」：${created.id}（未保存）`);
    this._render();
  }

  /** 技能列表：数据来自 config/skills.json；图片来自 assets.json 的 imageId。 */
  _renderSkillList() {
    const listEl = this.container.querySelector('#uie-skill-list');
    const countEl = this.container.querySelector('#uie-skill-count');
    if (!listEl) return;
    if (!EDITABLE_LAYOUT_PLATFORMS.includes(this.platform)) {
      listEl.innerHTML = '';
      if (countEl) countEl.textContent = '';
      return;
    }
    if (countEl) countEl.textContent = `(${this._skillCatalog.length})`;
    if (!this._skillCatalog.length) {
      listEl.innerHTML = '<div class="uie-list-empty">未读到 config/skills.json</div>';
      return;
    }
    const keyword = String(this.container.querySelector('#uie-skill-search')?.value || '').trim().toLowerCase();
    const skills = this._skillCatalog.filter(skill =>
      !keyword || skill.name.toLowerCase().includes(keyword) || skill.id.toLowerCase().includes(keyword));
    if (!skills.length) {
      listEl.innerHTML = '<div class="uie-list-empty">没有匹配的技能</div>';
      return;
    }
    listEl.innerHTML = skills.map(skill => {
      const iconText = skill.icon && skill.icon.length <= 4 ? skill.icon : '⚡';
      return `
        <div class="uie-skill-item" data-skill-id="${escapeHtml(skill.id)}" title="点击绑定到选中控件；未选中则新建技能位">
          <span class="uie-skill-icon">${escapeHtml(iconText)}</span>
          <span class="uie-skill-name">${escapeHtml(skill.name)}</span>
          <span class="uie-skill-id">${escapeHtml(skill.id)}</span>
        </div>`;
    }).join('');
    listEl.querySelectorAll('.uie-skill-item').forEach(item => {
      item.addEventListener('click', () => this._assignSkillToSelected(item.dataset.skillId));
    });
  }

  /** 读取技能表与图片表（项目现有配置）；失败只降级为空列表，不阻塞编辑器。 */
  async _loadEditorCatalogs() {
    this._skillCatalog = [];
    this._imageCatalog = [];
    try {
      const res = await fetch('/api/read-file?path=' + encodeURIComponent(this.configBase + 'skills.json'));
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && data.content) {
          const doc = JSON.parse(data.content);
          this._skillCatalog = (Array.isArray(doc?.skills) ? doc.skills : [])
            .map(skill => ({
              id: String(skill?.id || ''),
              name: String(skill?.name || skill?.id || ''),
              icon: typeof skill?.icon === 'string' ? skill.icon : ''
            }))
            .filter(skill => skill.id);
        }
      }
    } catch (e) {
      console.warn('UIEditor: config/skills.json 加载失败', e);
    }
    try {
      const manifestFile = `example/${this.gameId}/assets/manifests/assets.json`;
      const res = await fetch('/api/read-file?path=' + encodeURIComponent(manifestFile));
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && data.content) {
          const doc = JSON.parse(data.content);
          const assets = (Array.isArray(doc?.assets) ? doc.assets : []).filter(asset => asset?.imageId);
          const uiAssets = assets.filter(asset => /^ui/i.test(String(asset.category || '')));
          const source = uiAssets.length ? uiAssets : assets;
          this._imageCatalog = [...new Set(source.map(asset => String(asset.imageId)))].slice(0, 500);
        }
      }
    } catch (e) {
      console.warn('UIEditor: assets.json 加载失败', e);
    }
  }

  // ─── 左右面板宽度拖拽（左列表 / 右属性，仿场景编辑器 resizer） ───────────

  _setupResizer(resizer, panel, minWidth, maxWidth) {
    if (!resizer || !panel) return;
    let startX = 0;
    let startWidth = 0;
    const onMouseDown = (e) => {
      e.preventDefault();
      startX = e.clientX;
      startWidth = panel.offsetWidth;
      resizer.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };
    const onMouseMove = (e) => {
      // 左侧分隔条向右拖=加宽，右侧分隔条向右拖=收窄
      const side = resizer.id === 'uie-resizer-left' ? 'left' : 'right';
      const dx = e.clientX - startX;
      const width = Math.max(minWidth, Math.min(maxWidth, side === 'left' ? startWidth + dx : startWidth - dx));
      panel.style.width = `${width}px`;
      panel.style.minWidth = `${width}px`;
    };
    const onMouseUp = () => {
      resizer.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      // 宽度变化影响舞台适配缩放，松手后重排一次
      this._render();
    };
    resizer.addEventListener('mousedown', onMouseDown);
  }

  // ─── 左侧控件列表（显隐 👁 / 锁定 🔒，仿场景编辑器图层列表） ───────────

  /** 渲染当前平台的控件列表；显隐/锁定为编辑器状态，不写入布局 JSON。 */
  _renderComponentList() {
    const listEl = this.container.querySelector('#uie-list-items');
    if (!listEl) return;
    const layout = this.layouts[this.platform];
    if (!layout || !Array.isArray(layout.components)) {
      listEl.innerHTML = '<div class="uie-list-empty">当前标签无控件列表</div>';
      return;
    }
    listEl.innerHTML = layout.components
      .map((comp, index) => ({ comp, depth: index }))
      .filter(({ comp }) => this._componentFilter === 'all' || resolveComponentType(comp) === this._componentFilter)
      .map(({ comp, depth }) => {
        const hidden = comp.editorHidden === true;
        const locked = comp.editorLocked === true;
        const selected = this.selectedIds.has(comp.id);
        const typeDef = UI_COMPONENT_TYPES[resolveComponentType(comp)];
        return `
        <div class="uie-list-item${selected ? ' selected' : ''}${hidden ? ' hidden' : ''}" data-list-id="${escapeHtml(comp.id)}" title="右键：上移/下移/置顶/置底">
          <span class="uie-list-depth" title="显示深度（数组顺序即绘制顺序，数字越大越在上层）">${depth}</span>
          <button class="uie-list-btn visibility${hidden ? ' off' : ''}" data-list-action="visibility" title="${hidden ? '在编辑器中显示' : '在编辑器中隐藏'}">${hidden ? '🚫' : '👁'}</button>
          <button class="uie-list-btn lock${locked ? ' on' : ''}" data-list-action="lock" title="${locked ? '已锁定，点击解锁' : '未锁定，点击锁定'}">${locked ? '🔒' : '🔓'}</button>
          <span class="uie-list-type" title="类型：${typeDef.label}">${typeDef.badge}</span>
          <span class="uie-list-name" title="${escapeHtml(comp.id)}">${escapeHtml(comp.label || comp.id)}</span>
          <span class="uie-list-id">${escapeHtml(comp.id)}</span>
        </div>`;
      }).join('');

    listEl.querySelectorAll('.uie-list-item').forEach(item => {
      const itemComp = layout.components.find(candidate => candidate.id === item.dataset.listId);
      item.addEventListener('contextmenu', (e) => {
        if (itemComp) this._showComponentContextMenu(e, itemComp);
      });
      item.addEventListener('click', (e) => {
        const comp = layout.components.find(candidate => candidate.id === item.dataset.listId);
        if (!comp) return;
        const action = e.target.closest('[data-list-action]')?.dataset.listAction;
        if (action === 'visibility') {
          comp.editorHidden = comp.editorHidden !== true;
          if (comp.editorHidden && this.selectedIds.has(comp.id)) {
            this.selectedIds.delete(comp.id);
            if (this.selectedId === comp.id) {
              this.selectedId = this._getSelectedComponents()[0]?.id || null;
            }
          }
          this._saveEditorState();
        } else if (action === 'lock') {
          comp.editorLocked = comp.editorLocked !== true;
          this._saveEditorState();
        } else {
          this._setComponentSelection([comp], comp.id);
          this.selectedPanelPart = null;
        }
        this._render();
      });
    });
  }

  _injectStyles() {
    if (document.getElementById('uie-styles')) return;
    const style = document.createElement('style');
    style.id = 'uie-styles';
    style.textContent = `
      .uie-root { position:relative; display:flex; flex-direction:column; height:100%; background:#0d1326; color:#fff; }
      .uie-toolbar { display:flex; justify-content:space-between; align-items:center; padding:10px 16px; background:#16213e; border-bottom:1px solid #2a3a5e; }
      .uie-toolbar > button.primary { padding:8px 14px; margin-right:16px; background:#4CAF50; border:none; border-radius:4px; color:#000; font-weight:bold; cursor:pointer; flex-shrink:0; }
      .uie-toolbar > button.primary:hover { filter:brightness(1.1); }
      .uie-toolbar > button.primary:disabled { opacity:0.45; cursor:not-allowed; }
      .uie-platform-switch button { padding:8px 14px; margin-right:8px; background:#3a4a7e; border:none; border-radius:4px; color:#fff; cursor:pointer; }
      .uie-platform-switch button.active { background:#4CAF50; color:#000; }
      .uie-actions { display:flex; align-items:center; gap:8px; }
      .uie-actions button { padding:8px 14px; margin-left:0; background:#3a4a7e; border:none; border-radius:4px; color:#fff; cursor:pointer; }
      .uie-actions button:disabled { opacity:0.45; cursor:not-allowed; }
      .uie-actions button.primary { background:#4CAF50; color:#000; font-weight:bold; }
      .uie-mobile-button-actions { display:flex; align-items:center; gap:6px; padding-right:8px; border-right:1px solid #41547e; }
      .uie-mobile-button-actions select { max-width:180px; background:#0a1020; border:1px solid #2a3a5e; border-radius:4px; color:#fff; padding:7px; }
      .uie-main { flex:1; display:flex; overflow:hidden; }
      .uie-list { width:220px; min-width:220px; background:#111a30; border-right:1px solid #2a3a5e; padding:12px 10px; overflow-y:auto; }
      .uie-list h4 { color:#4CAF50; margin-bottom:8px; }
      .uie-list-empty { color:#778; font-size:12px; padding:6px 2px; }
      .uie-list-item { display:flex; align-items:center; gap:3px; padding:3px 4px; margin:1px 0; border-radius:3px; cursor:pointer; font-size:12px; background:#16213e; }
      .uie-list-item:hover { background:#1d2a49; }
      .uie-list-item.selected { background:#3a4a2a; outline:1px solid #4CAF50; }
      .uie-list-item.hidden { opacity:0.5; }
      .uie-list-depth { flex-shrink:0; width:18px; text-align:center; color:#7d92c4; font-size:10px; line-height:20px; }
      .uie-list-item.selected .uie-list-depth { color:#cfe3ff; }
      .uie-list-btn { flex-shrink:0; width:22px; height:20px; padding:0; font-size:11px; background:#2a3a5e; border:1px solid #5574ad; border-radius:3px; cursor:pointer; color:#fff; line-height:1; }
      .uie-list-btn.visibility.off { background:#3a3a3a; border-color:#666; opacity:0.8; }
      .uie-list-btn.lock.on { background:#5a2a2a; border-color:#c0504a; }
      .uie-list-name { flex-shrink:0; max-width:96px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#cfe3ff; }
      .uie-list-id { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#667; font-size:10px; text-align:right; }
      /* 快捷控件：类型筛选、新增区、技能列表 */
      .uie-list-tools { margin-bottom:6px; }
      .uie-list-tools select, .uie-add-comp select, .uie-add-comp input, .uie-skill-tools input { width:100%; box-sizing:border-box; background:#0a1020; border:1px solid #2a3a5e; border-radius:4px; color:#fff; padding:5px; font-size:12px; }
      .uie-list-type { flex-shrink:0; font-size:11px; }
      .uie-add-comp { display:flex; flex-direction:column; gap:5px; margin:10px 0 4px; padding-top:8px; border-top:1px dashed #2a3a5e; }
      .uie-add-comp button { padding:6px; background:#3a4a7e; border:none; border-radius:4px; color:#fff; cursor:pointer; font-size:12px; }
      .uie-add-comp button:hover { background:#4a5f9e; }
      .uie-skill-title { margin-top:12px; }
      .uie-skill-title span { color:#778; font-size:11px; font-weight:normal; }
      .uie-skill-tools { margin-bottom:4px; }
      .uie-skill-list { max-height:220px; overflow-y:auto; }
      .uie-skill-item { display:flex; align-items:center; gap:5px; padding:3px 4px; margin:1px 0; border-radius:3px; cursor:pointer; font-size:12px; background:#141d33; }
      .uie-skill-item:hover { background:#1d2a49; }
      .uie-skill-icon { flex-shrink:0; width:16px; text-align:center; }
      .uie-skill-name { flex-shrink:0; max-width:96px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#dbe7ff; }
      .uie-skill-id { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#667; font-size:10px; text-align:right; }
      .uie-resizer { flex-shrink:0; width:6px; cursor:col-resize; background:#16213e; }
      .uie-resizer:hover, .uie-resizer.active { background:#4CAF50; }
      .uie-stage-wrap { flex:1; display:flex; align-items:center; justify-content:center; overflow:auto; padding:20px; background:#070b18; }
      .uie-stage { position:relative; background:#1a2238; border:2px solid #4CAF50; box-shadow:0 0 30px rgba(0,0,0,0.6); }
      .uie-stage.login-stage { background-color:#211613; background-image:none; background-position:center; background-size:cover; background-repeat:no-repeat; }
      .uie-stage.no-bg { background-image:none !important; }
      .uie-comp { position:absolute; box-sizing:border-box; border:1.5px solid rgba(120,180,255,0.8); background:rgba(80,140,255,0.18); color:#cfe3ff; font-size:11px; display:flex; align-items:center; justify-content:center; cursor:move; user-select:none; overflow:hidden; }
      .uie-comp.zone { border-style:dashed; background:rgba(255,200,80,0.12); border-color:rgba(255,200,80,0.7); color:#ffe7a8; }
      .uie-comp.button, .uie-comp[data-ui-type="button"], .uie-comp[data-ui-type="skill"] { border-radius:50%; }
      /* 快捷控件预览：圆形统一由上一行按 uiType 决定；血条/蓝条保持底色条 */
      .uie-comp.quick-avatar { border-radius:50%; }
      .uie-comp.quick-bar { background:rgba(0,0,0,0.45); border-radius:3px; }
      .uie-comp.quick-bar.healthbar { border-color:rgba(231,76,60,0.9); }
      .uie-comp.quick-bar.manabar { border-color:rgba(61,139,253,0.9); }
      .uie-comp.quick-resourcebar { display:flex; align-items:center; gap:3px; padding:1px 2px; box-sizing:border-box; background:rgba(0,0,0,0.28); border:1px solid rgba(255,255,255,0.25); color:#fff; overflow:hidden; }
      .uie-comp.quick-resourcebar .res-preview-text { flex:none; white-space:nowrap; font-weight:bold; color:#fff; text-shadow:0 1px 2px #000; }
      .uie-comp.quick-resourcebar .res-preview-bar { flex:1; height:62%; border:1px solid rgba(0,0,0,0.85); }
      .uie-comp.login-panel { border:1.5px dashed rgba(231,199,120,0.7); border-radius:12px; background:transparent; color:#f0d997; box-shadow:none; }
      .uie-comp.login-title { border-color:rgba(231,199,120,0.8); background:rgba(25,15,8,0.25); color:#f0d997; font-size:13px; font-weight:bold; }
      .uie-comp.login-subtitle, .uie-comp.login-description { border-color:rgba(255,255,255,0.5); background:rgba(0,0,0,0.2); color:#eee; }
      .uie-comp.login-actions { display:grid; grid-template-rows:repeat(3, 1fr); gap:10px; padding:0; border:0; background:transparent; overflow:visible; }
      /* 对话框四种演出形态预览：深色底 + 棕金边框，模拟游戏内对话框 */
      .uie-comp.dialogue { display:block; background:rgba(10,8,4,0.88); border:2px solid #8B7355; border-radius:4px; color:#e8d9b0; text-align:left; padding:4px 8px; overflow:hidden; }
      .uie-comp.dialogue.selected { border-color:#ff5; }
      .uie-comp.dialogue .dlg-preview-title { font-weight:bold; font-size:12px; color:#FFD700; margin-bottom:3px; }
      .uie-comp.dialogue[data-id$="narration"] .dlg-preview-title { color:#9fb3c8; }
      .uie-comp.dialogue .dlg-preview-body { display:flex; gap:6px; height:calc(100% - 20px); }
      .uie-comp.dialogue .dlg-preview-avatar { width:26%; min-width:34px; height:100%; border:1px dashed #8B7355; border-radius:4px; display:flex; align-items:center; justify-content:center; font-size:10px; color:#8B7355; flex:none; }
      .uie-comp.dialogue .dlg-preview-lines { flex:1; display:flex; flex-direction:column; gap:4px; justify-content:flex-start; }
      .uie-comp.dialogue .dlg-preview-line { height:7px; border-radius:3px; background:rgba(232,217,176,0.35); }
      .uie-comp.dialogue[data-id$="narration"] .dlg-preview-avatar { display:none; }
      .uie-comp.dialogue .dlg-preview-choice-bar { flex:1; display:flex; align-items:center; padding:0 8px; border:1px solid rgba(90,140,220,0.7); border-radius:4px; background:rgba(74,144,226,0.55); color:#fff; font-size:11px; }
      .uie-login-preview-action { display:flex; align-items:center; justify-content:center; border:1px solid rgba(255,255,255,0.18); border-radius:6px; background:#4b6728; color:#fff; font-size:12px; pointer-events:none; }
      .uie-comp.selected { border-color:#ff5; background:rgba(255,255,100,0.25); z-index:10; }
      .uie-comp .uie-handle { position:absolute; z-index:12; right:-5px; bottom:-5px; width:12px; height:12px; background:#ff5; border:1px solid #000; cursor:nwse-resize; }
      .uie-marquee { position:absolute; z-index:30; border:1px dashed #4CAF50; background:rgba(76,175,80,0.12); pointer-events:none; }
      .uie-panel-part-frame { position:absolute; z-index:6; box-sizing:border-box; border:1px dashed rgba(255,220,80,0.95); background:rgba(255,220,80,0.08); cursor:move; pointer-events:auto; overflow:visible; }
      .uie-panel-part-frame.line { background:rgba(255,145,70,0.1); border-color:rgba(255,160,80,0.98); }
      .uie-panel-part-frame.selected { z-index:11; border-color:#7dffad; background:rgba(80,255,145,0.16); box-shadow:0 0 0 1px rgba(0,0,0,0.65), 0 0 8px rgba(80,255,145,0.7); }
      .uie-panel-part-handle { position:absolute; right:-5px; bottom:-5px; width:10px; height:10px; box-sizing:border-box; border:1px solid #06150c; background:#7dffad; cursor:nwse-resize; opacity:0; pointer-events:none; }
      .uie-panel-part-frame.selected .uie-panel-part-handle { opacity:1; pointer-events:auto; }
      .uie-panel-part-meta { margin:0 0 12px; padding:8px; border:1px solid #2a3a5e; border-radius:4px; background:#0a1020; color:#8fa7bf; font-size:11px; line-height:1.6; }
      .uie-prop-row select { flex:1; background:#0a1020; border:1px solid #2a3a5e; color:#fff; padding:5px; border-radius:3px; min-width:0; }
      .uie-prop-row input[type="text"] { min-width:0; }
      .uie-props { width:240px; background:#111a30; border-left:1px solid #2a3a5e; padding:14px; overflow-y:auto; }
      .uie-props h4 { color:#4CAF50; margin-bottom:10px; }
      .uie-prop-empty { color:#778; font-size:13px; }
      .uie-prop-row { display:flex; align-items:center; margin-bottom:8px; }
      .uie-prop-row label { width:50px; font-size:12px; color:#9ab; }
      .uie-prop-row input { flex:1; background:#0a1020; border:1px solid #2a3a5e; color:#fff; padding:5px; border-radius:3px; width:60px; }
      .uie-prop-row select { flex:1; min-width:0; background:#0a1020; border:1px solid #2a3a5e; color:#fff; padding:5px; border-radius:3px; font-size:12px; }
      .uie-prop-row input[type="checkbox"] { flex:0 0 auto; width:auto; }
      .uie-prop-name { font-weight:bold; color:#fff; margin-bottom:12px; font-size:14px; }
      .uie-status { padding:6px 16px; font-size:12px; color:#8aa; background:#0a1020; min-height:24px; }
      .uie-save-feedback { position:absolute; z-index:100; top:64px; left:50%; max-width:min(640px, calc(100% - 48px)); padding:12px 20px; border:1px solid #63d471; border-radius:6px; background:rgba(18,72,38,0.96); color:#eaffee; font-size:14px; font-weight:bold; text-align:center; box-shadow:0 8px 28px rgba(0,0,0,0.45); opacity:0; pointer-events:none; transform:translate(-50%, -12px); transition:opacity 160ms ease, transform 160ms ease; }
      .uie-save-feedback.visible { opacity:1; transform:translate(-50%, 0); }
      .uie-save-feedback.error { border-color:#ff7777; background:rgba(105,28,35,0.97); color:#fff1f1; }
    `;
    document.head.appendChild(style);
  }

  /**
   * 复刻 BackpackPanel 的内容缩放与居中规则。
   * UILayout 只定义外框，PanelLayout 始终保留自己的设计坐标。
   */
  _getPanelContentTransform(comp, panelDef) {
    const panelWidth = Number(panelDef?.width);
    const panelHeight = Number(panelDef?.height);
    const componentWidth = Number(comp?.width);
    const componentHeight = Number(comp?.height);
    if (!(panelWidth > 0) || !(panelHeight > 0) || !(componentWidth > 0) || !(componentHeight > 0)) {
      return {
        contentScale: 1,
        frameWidth: Math.max(0, componentWidth || 0),
        frameHeight: Math.max(0, componentHeight || 0),
        offsetX: 0,
        offsetY: 0
      };
    }

    const contentScale = Math.min(componentWidth / panelWidth, componentHeight / panelHeight);
    const frameWidth = Math.round(panelWidth * contentScale);
    const frameHeight = Math.round(panelHeight * contentScale);
    return {
      contentScale,
      frameWidth,
      frameHeight,
      offsetX: Math.round((componentWidth - frameWidth) / 2),
      offsetY: Math.round((componentHeight - frameHeight) / 2)
    };
  }

  _getSelectedPanelPart() {
    const selection = this.selectedPanelPart;
    if (!selection) return null;
    const panelDef = this._panelLayouts?.[selection.panelId];
    const part = panelDef?.parts?.find(candidate => candidate.id === selection.partId);
    return panelDef && part ? { panelDef, part } : null;
  }

  /** 把共用 PanelLayout 子部件投影成当前平台可交互的虚线框。 */
  _appendEditablePanelParts(element, comp, panelDef) {
    if (!PANEL_LAYOUT_PLATFORMS.has(this.platform) || !Array.isArray(panelDef?.parts)) return;
    const transform = this._getPanelContentTransform(comp, panelDef);

    for (const part of panelDef.parts) {
      if (part.section !== 'inventory' || !EDITABLE_PANEL_PART_IDS.has(part.id)) continue;
      const actualLeft = (transform.offsetX + part.x * transform.contentScale) * this.scale;
      const actualTop = (transform.offsetY + part.y * transform.contentScale) * this.scale;
      const actualWidth = Math.max(1, part.width * transform.contentScale * this.scale);
      const actualHeight = Math.max(1, part.height * transform.contentScale * this.scale);
      const frameHeight = part.type === 'line'
        ? Math.max(PANEL_LINE_HIT_HEIGHT, actualHeight)
        : actualHeight;

      const frame = document.createElement('div');
      frame.className = `uie-panel-part-frame ${part.type || ''}`;
      if (this.selectedPanelPart?.panelId === comp.id && this.selectedPanelPart?.partId === part.id) {
        frame.classList.add('selected');
      }
      frame.style.left = `${actualLeft}px`;
      frame.style.top = `${actualTop - (frameHeight - actualHeight) / 2}px`;
      frame.style.width = `${actualWidth}px`;
      frame.style.height = `${frameHeight}px`;
      frame.dataset.panelId = comp.id;
      frame.dataset.partId = part.id;
      frame.title = `${part.label || part.id}（${part.id}，PC/Android 共用）`;
      frame.addEventListener('mousedown', event => {
        this._startPanelPartDrag(event, comp, panelDef, part, 'move');
      });

      const handle = document.createElement('div');
      handle.className = 'uie-panel-part-handle';
      handle.title = '缩放 PanelLayout 子部件';
      handle.addEventListener('mousedown', event => {
        this._startPanelPartDrag(event, comp, panelDef, part, 'resize');
      });
      frame.appendChild(handle);
      element.appendChild(frame);
    }
  }

  /**
   * 布局类页签显示左侧控件列表与左右分隔条；非布局页签
   * （手柄按键配置 / 按键提示文案 / 按键引导显示）隐藏并清空列表。
   * 判定只看 platform id，页签显示名改名不影响命中。
   */
  _setLayoutPanelsVisible(active) {
    const listPanel = this.container.querySelector('#uie-list');
    const leftResizer = this.container.querySelector('#uie-resizer-left');
    const rightResizer = this.container.querySelector('#uie-resizer-right');
    if (listPanel) listPanel.style.display = active ? '' : 'none';
    if (leftResizer) leftResizer.style.display = active ? '' : 'none';
    if (rightResizer) rightResizer.style.display = active ? '' : 'none';
    if (!active) {
      const items = this.container.querySelector('#uie-list-items');
      if (items) items.innerHTML = '';
    }
  }

  /** 渲染当前平台的舞台和组件 */
  _render() {
    this._updateMobileButtonControls();
    // 控件列表/左右分隔条仅在布局类页签显示：按 platform id 判定（不依赖页签显示名，改名不影响）
    const layoutEditorActive = EDITABLE_LAYOUT_PLATFORMS.includes(this.platform);
    this._setLayoutPanelsVisible(layoutEditorActive);
    if (this.platform === 'hints') {
      this._renderHintsEditor();
      return;
    }
    if (this.platform === 'gamepad') {
      this._renderGamepadEditor();
      return;
    }
    if (this.platform === 'onboarding') {
      this._renderOnboardingEditor();
      return;
    }
    this._renderStage();
    this._renderProps();
    this._updateDeleteButtonState();
    this._updateHudAddControls();
  }

  /**
   * 只重建舞台与控件/技能列表，不动属性面板 DOM——
   * 供数字属性提交、方向键微调等需要保留输入焦点的场景使用。
   */
  _renderStage() {
    const layout = this.layouts[this.platform];
    const stage = this.container.querySelector('#uie-stage');
    if (!stage) return;
    this._renderComponentList();
    this._renderSkillList();
    const isLoginPreview = LOGIN_LAYOUT_PLATFORMS.has(this.platform);
    stage.classList.toggle('login-stage', isLoginPreview);
    stage.classList.toggle('no-bg', this.platform === 'gamepad' || this.platform === 'hints');
    const safeLoginBackground = isLoginPreview
      ? this._loginBackgroundImage.replace(/["'()]/g, '')
      : '';
    stage.style.backgroundImage = safeLoginBackground ? `url("${safeLoginBackground}")` : '';

    // 计算预览缩放（适配舞台容器宽度）
    const wrap = this.container.querySelector('.uie-stage-wrap');
    // 布局画布需要居中展示
    if (wrap) wrap.style.alignItems = 'center';
    const maxW = (wrap.clientWidth || 800) - 40;
    const maxH = (wrap.clientHeight || 500) - 40;
    const cw = layout.canvas.width;
    const ch = layout.canvas.height;
    this.scale = Math.min(maxW / cw, maxH / ch, 1);

    stage.style.width = (cw * this.scale) + 'px';
    stage.style.height = (ch * this.scale) + 'px';
    stage.innerHTML = '';

    for (const comp of layout.components) {
      // 编辑器中隐藏的组件跳过渲染（仅编辑态，不写入布局 JSON）
      if (comp.editorHidden === true) continue;
      const el = document.createElement('div');
      el.className = 'uie-comp ' + (comp.kind || '');
      // 快捷控件按 uiType 加预览样式（不改变运行时 kind 语义）
      const uiType = resolveComponentType(comp);
      el.dataset.uiType = uiType;
      if (uiType === 'avatar') el.classList.add('quick-avatar');
      else if (uiType === 'healthbar' || uiType === 'manabar') el.classList.add('quick-bar', uiType);
      else if (uiType === 'resourcebar') el.classList.add('quick-resourcebar');
      if (this.selectedIds.has(comp.id)) el.classList.add('selected');
      el.style.left = (comp.x * this.scale) + 'px';
      el.style.top = (comp.y * this.scale) + 'px';
      el.style.width = (comp.width * this.scale) + 'px';
      el.style.height = (comp.height * this.scale) + 'px';
      el.dataset.id = comp.id;

      // 面板类型：用 canvas 绘制真实预览
      const panelDef = this._panelLayouts && this._panelLayouts[comp.id];
      if (comp.kind === 'panel' && panelDef) {
        el.textContent = '';
        el.style.background = 'none';
        el.style.border = this.selectedIds.has(comp.id) ? '2px solid #ff5' : '1px solid rgba(76,175,80,0.4)';
        el.style.overflow = 'hidden';
        const cvs = document.createElement('canvas');
        const canvasWidth = Math.round(comp.width * this.scale);
        const canvasHeight = Math.round(comp.height * this.scale);
        cvs.width = canvasWidth;
        cvs.height = canvasHeight;
        cvs.style.width = '100%';
        cvs.style.height = '100%';
        cvs.style.pointerEvents = 'none';
        this._drawPanelPreview(cvs, panelDef, comp);
        el.appendChild(cvs);
        this._appendEditablePanelParts(el, comp, panelDef);
      } else if (LOGIN_LAYOUT_PLATFORMS.has(this.platform) && comp.kind === 'login-actions') {
        el.textContent = '';
        for (const label of ['开始游戏', '读取存档', '退出游戏']) {
          const action = document.createElement('span');
          action.className = 'uie-login-preview-action';
          action.textContent = label;
          el.appendChild(action);
        }
      } else if (comp.kind === 'dialogue') {
        // 对话框预览：标题 + 头像/立绘占位 + 文本行示意；选项弹窗为两条选择按钮条
        el.textContent = '';
        const title = document.createElement('div');
        title.className = 'dlg-preview-title';
        title.textContent = comp.label;
        el.appendChild(title);
        const body = document.createElement('div');
        body.className = 'dlg-preview-body';
        if (comp.id === 'dialogue-choices') {
          for (let i = 0; i < 2; i++) {
            const choiceBar = document.createElement('div');
            choiceBar.className = 'dlg-preview-choice-bar';
            choiceBar.textContent = `选项 ${i + 1}`;
            body.appendChild(choiceBar);
          }
        } else {
          if (comp.id !== 'dialogue-narration') {
            const avatar = document.createElement('div');
            avatar.className = 'dlg-preview-avatar';
            avatar.textContent = comp.id === 'dialogue-portrait' ? '头像' : '立绘';
            body.appendChild(avatar);
          }
          const lines = document.createElement('div');
          lines.className = 'dlg-preview-lines';
          for (let i = 0; i < 3; i++) {
            const line = document.createElement('div');
            line.className = 'dlg-preview-line';
            line.style.width = i === 2 ? '62%' : '94%';
            lines.appendChild(line);
          }
          body.appendChild(lines);
        }
        el.appendChild(body);
      } else if (uiType === 'resourcebar') {
        // 资源条（怒气/体力）：预览 显示文字 + 配色条，与运行时条目字段同源
        el.textContent = '';
        const labelEl = document.createElement('span');
        labelEl.className = 'res-preview-text';
        labelEl.textContent = comp.text || '';
        labelEl.style.fontSize = Math.max(8, Math.round(comp.height * 0.7 * this.scale)) + 'px';
        const barEl = document.createElement('span');
        barEl.className = 'res-preview-bar';
        barEl.style.background = comp.barColor || '#ff5a1f';
        el.appendChild(labelEl);
        el.appendChild(barEl);
      } else {
        el.textContent = comp.label;
      }

      // 拖拽
      el.addEventListener('mousedown', (e) => this._startDrag(e, comp, 'move'));
      // 右键：显示深度菜单（上移/下移/置顶/置底/删除）
      el.addEventListener('contextmenu', (e) => this._showComponentContextMenu(e, comp));

      // 缩放手柄：仅单选部件显示（多选/未选中不显示，避免歧义）
      if (this.selectedIds.size === 1 && this.selectedId === comp.id) {
        const handle = document.createElement('div');
        handle.className = 'uie-handle';
        handle.addEventListener('mousedown', (e) => { e.stopPropagation(); this._startDrag(e, comp, 'resize'); });
        el.appendChild(handle);
      }

      stage.appendChild(el);
    }
  }

  // ─── 多选（与面板编辑器同模式）：Ctrl/⌘+点击增减、空白拖动框选、整组移动 ───

  _getLayoutComponents() {
    return this.layouts[this.platform]?.components || [];
  }

  /** 当前多选集合对应的组件对象（跳过编辑器中隐藏的部件）。 */
  _getSelectedComponents() {
    if (this.selectedIds.size === 0) return [];
    return this._getLayoutComponents().filter(comp =>
      this.selectedIds.has(comp.id) && comp.editorHidden !== true);
  }

  _setComponentSelection(components, primaryId = null) {
    const selected = components || [];
    this.selectedIds = new Set(selected.map(comp => comp.id));
    this.selectedId = primaryId && this.selectedIds.has(primaryId)
      ? primaryId
      : (selected[selected.length - 1]?.id || null);
  }

  _clearComponentSelection() {
    this.selectedIds.clear();
    this.selectedId = null;
  }

  // ─── 方向键微调（与面板编辑器同模式）：首次 1px，按住 1s 后加速 ───────────

  _bindArrowKeys() {
    this._onArrowKeyDownBound = (e) => this._onArrowKeyDown(e);
    this._onArrowKeyUpBound = (e) => this._onArrowKeyUp(e);
    this._onWindowBlurBound = () => this._clearArrowKeyHolds();
    window.addEventListener('keydown', this._onArrowKeyDownBound);
    window.addEventListener('keyup', this._onArrowKeyUpBound);
    window.addEventListener('blur', this._onWindowBlurBound);
  }

  /** 整组平移选中部件（跳过锁定）；有移动时只重建舞台，返回是否发生移动。 */
  _moveSelectedComponents(deltaX, deltaY) {
    const selectedParts = this._getSelectedComponents();
    if (selectedParts.length === 0) return false;
    let moved = false;
    for (const component of selectedParts) {
      if (component.editorLocked === true) continue;
      component.x = Math.round(component.x + deltaX);
      component.y = Math.round(component.y + deltaY);
      moved = true;
    }
    if (moved) this._renderStage();
    return moved;
  }

  _onArrowKeyDown(e) {
    // 输入框/下拉聚焦时交给浏览器原生行为（光标移动、下拉切换）
    const target = e.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      || target instanceof HTMLSelectElement || target?.isContentEditable) return;
    const direction = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1]
    }[e.key];
    if (!direction || this._getSelectedComponents().length === 0) return;
    e.preventDefault();
    if (this._arrowKeyHolds.has(e.key)) return;

    if (this._arrowKeyHolds.size === 0) {
      this._arrowHistorySnapshot = this._createHistorySnapshot();
      this._arrowHistoryChanged = false;
    }
    const [dx, dy] = direction;
    // 首次按下立即精确移动 1px
    this._arrowHistoryChanged = this._moveSelectedComponents(dx, dy) || this._arrowHistoryChanged;
    const startedAt = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = performance.now() - startedAt;
      if (elapsed < 1000) return;
      // 每 100ms 移动一次，依次对应 10 / 50 / 100 px/s
      const pixelsPerTick = elapsed >= 3000 ? 10 : (elapsed >= 2000 ? 5 : 1);
      this._arrowHistoryChanged = this._moveSelectedComponents(dx * pixelsPerTick, dy * pixelsPerTick)
        || this._arrowHistoryChanged;
    }, 100);
    this._arrowKeyHolds.set(e.key, timer);
  }

  _onArrowKeyUp(e) {
    const timer = this._arrowKeyHolds.get(e.key);
    if (timer === undefined) return;
    window.clearInterval(timer);
    this._arrowKeyHolds.delete(e.key);
    if (this._arrowKeyHolds.size === 0) {
      if (this._arrowHistoryChanged) this._commitHistorySnapshot(this._arrowHistorySnapshot);
      this._arrowHistorySnapshot = null;
      this._arrowHistoryChanged = false;
      this._renderProps(); // 松开后同步属性面板里的 x/y 数字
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

  /**
   * 舞台空白区按下：拖出虚线框选区，松开时选中矩形相交的所有部件
   * （跳过隐藏/锁定部件；Ctrl/⌘/Shift 叠加已有选择；单击空白清空选择）。
   */
  _onStageMouseDown(e) {
    if (e.button !== 0) return;
    if (!EDITABLE_LAYOUT_PLATFORMS.includes(this.platform)) return;
    if (e.target.closest?.('.uie-comp')) return; // 部件命中走 _startDrag/_startPanelPartDrag
    const stage = this.container.querySelector('#uie-stage');
    if (!stage) return;
    e.preventDefault();
    this.selectedPanelPart = null;
    this._dragState = {
      target: 'marquee',
      additive: e.ctrlKey || e.metaKey || e.shiftKey,
      baseline: this._getSelectedComponents()
    };
    const marquee = document.createElement('div');
    marquee.className = 'uie-marquee';
    stage.appendChild(marquee);
    const ds = this._dragState;

    const toStageXY = (event) => {
      const rect = stage.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) / this.scale,
        y: (event.clientY - rect.top) / this.scale
      };
    };
    const start = toStageXY(e);
    ds.startX = start.x;
    ds.startY = start.y;

    const onMove = (event) => {
      if (this._dragState !== ds) return;
      const current = toStageXY(event);
      ds.currentX = current.x;
      ds.currentY = current.y;
      marquee.style.left = (Math.min(ds.startX, current.x) * this.scale) + 'px';
      marquee.style.top = (Math.min(ds.startY, current.y) * this.scale) + 'px';
      marquee.style.width = (Math.abs(current.x - ds.startX) * this.scale) + 'px';
      marquee.style.height = (Math.abs(current.y - ds.startY) * this.scale) + 'px';
    };
    const onUp = (event) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      marquee.remove();
      if (this._dragState !== ds) return;
      this._dragState = null;
      const end = toStageXY(event);
      const rect = {
        x: Math.min(ds.startX, end.x),
        y: Math.min(ds.startY, end.y),
        width: Math.abs(end.x - ds.startX),
        height: Math.abs(end.y - ds.startY)
      };
      if (rect.width > 2 && rect.height > 2) {
        const inRect = this._getLayoutComponents().filter(comp =>
          comp.editorHidden !== true &&
          comp.editorLocked !== true &&
          comp.x < rect.x + rect.width &&
          comp.x + comp.width > rect.x &&
          comp.y < rect.y + rect.height &&
          comp.y + comp.height > rect.y
        );
        const selected = ds.additive
          ? [...new Map([...ds.baseline, ...inRect].map(comp => [comp.id, comp])).values()]
          : inRect;
        this._setComponentSelection(selected);
        if (selected.length > 1) {
          this._setStatus(`已框选 ${selected.length} 个部件：拖动任意选中部件整组移动（Ctrl/⌘+点击可增减）`);
        }
      } else if (!ds.additive) {
        this._clearComponentSelection();
      }
      this._render();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  _startDrag(e, comp, mode) {
    // 锁定的组件仅可选中，不可拖动/缩放（左侧列表解锁后恢复）
    if (comp.editorLocked === true) {
      this._setComponentSelection([comp], comp.id);
      this.selectedPanelPart = null;
      this._render();
      this._setStatus('组件已锁定：仅可选中，在左侧列表解锁后才能拖动/缩放', true);
      return;
    }
    e.preventDefault();
    this.selectedPanelPart = null;

    // Ctrl/⌘ + 点击：把部件加入/移出多选集合（不启动拖拽）
    if (e.ctrlKey || e.metaKey) {
      const next = this._getLayoutComponents().filter(candidate => this.selectedIds.has(candidate.id));
      const index = next.findIndex(candidate => candidate.id === comp.id);
      if (index >= 0) next.splice(index, 1);
      else next.push(comp);
      this._setComponentSelection(next, comp.id);
      this._render();
      return;
    }

    // 命中未选中部件 → 重置为单选；命中已选中部件 → 保持整组选择一起拖动
    if (!this.selectedIds.has(comp.id)) {
      this._setComponentSelection([comp], comp.id);
    } else {
      this.selectedId = comp.id; // 主选中项跟随命中的部件（属性面板/删除按钮跟随）
    }
    const movingParts = this._getSelectedComponents().filter(candidate => candidate.editorLocked !== true);
    const multiMove = movingParts.length > 1 && mode === 'move';
    this._dragState = {
      target: 'component',
      mode: multiMove ? 'move-selection' : mode,
      comp,
      positions: movingParts.map(candidate => ({ comp: candidate, x: candidate.x, y: candidate.y })),
      historySnapshot: this._createHistorySnapshot(),
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: comp.x,
      startY: comp.y,
      startW: comp.width,
      startH: comp.height
    };
    const ds = this._dragState;
    const onMove = event => this._onDragMove(event);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      this._commitHistorySnapshot(ds.historySnapshot);
      if (this._dragState === ds) this._dragState = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    this._render();
  }

  _startPanelPartDrag(e, comp, panelDef, part, mode) {
    e.preventDefault();
    e.stopPropagation();
    const transform = this._getPanelContentTransform(comp, panelDef);
    this._clearComponentSelection();
    this.selectedPanelPart = { panelId: comp.id, partId: part.id };
    this._dragState = {
      target: 'panelPart',
      mode,
      comp,
      panelDef,
      part,
      editorScale: this.scale,
      contentScale: transform.contentScale,
      historySnapshot: this._createHistorySnapshot(),
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: part.x,
      startY: part.y,
      startW: part.width,
      startH: part.height
    };
    const ds = this._dragState;
    const onMove = event => this._onDragMove(event);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      this._commitHistorySnapshot(ds.historySnapshot);
      if (this._dragState === ds) this._dragState = null;
      this._setStatus(`PanelLayout.${part.id} 已修改，PC/Android 将共用此内部坐标（未保存）`);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    this._render();
  }

  _onDragMove(e) {
    if (!this._dragState) return;
    const ds = this._dragState;

    if (ds.target === 'panelPart') {
      const interactionScale = Math.max(0.0001, ds.editorScale * ds.contentScale);
      const dx = (e.clientX - ds.startMouseX) / interactionScale;
      const dy = (e.clientY - ds.startMouseY) / interactionScale;
      const panelWidth = Number(ds.panelDef.width) || 0;
      const panelHeight = Number(ds.panelDef.height) || 0;

      if (ds.mode === 'move') {
        const maxX = Math.max(0, panelWidth - ds.startW);
        const maxY = Math.max(0, panelHeight - ds.startH);
        ds.part.x = Math.min(maxX, Math.max(0, Math.round(ds.startX + dx)));
        ds.part.y = Math.min(maxY, Math.max(0, Math.round(ds.startY + dy)));
      } else {
        const availableWidth = Math.max(1, panelWidth - ds.startX);
        const availableHeight = Math.max(1, panelHeight - ds.startY);
        const requestedMinWidth = ds.part.type === 'line' ? 1 : PANEL_PART_MIN_SIZE;
        const requestedMinHeight = ds.part.type === 'line' ? 1 : PANEL_PART_MIN_SIZE;
        const minWidth = Math.min(requestedMinWidth, availableWidth);
        const minHeight = Math.min(requestedMinHeight, availableHeight);
        ds.part.width = Math.min(
          availableWidth,
          Math.max(minWidth, Math.round(ds.startW + dx))
        );
        ds.part.height = Math.min(
          availableHeight,
          Math.max(minHeight, Math.round(ds.startH + dy))
        );
      }
      this._render();
      return;
    }

    const dx = (e.clientX - ds.startMouseX) / this.scale;
    const dy = (e.clientY - ds.startMouseY) / this.scale;
    if (ds.mode === 'move-selection') {
      // 多选整组移动：每个部件从各自的起始位置加同一偏移（面板编辑器同款）
      const offsetX = Math.round(dx);
      const offsetY = Math.round(dy);
      for (const position of ds.positions) {
        position.comp.x = position.x + offsetX;
        position.comp.y = position.y + offsetY;
      }
      this._render();
      return;
    }
    if (ds.mode === 'move') {
      ds.comp.x = Math.round(ds.startX + dx);
      ds.comp.y = Math.round(ds.startY + dy);
    } else {
      const aspect = this._getLockedAspect(ds.comp);
      if (aspect) {
        // 面板只允许等比缩放：取水平/垂直中更大的推进量，既跟手又保持比例
        const scale = Math.max((ds.startW + dx) / ds.startW, (ds.startH + dy) / ds.startH);
        const width = Math.max(16, Math.round(ds.startW * scale));
        ds.comp.width = width;
        ds.comp.height = Math.max(16, Math.round(width / aspect));
      } else {
        ds.comp.width = Math.max(16, Math.round(ds.startW + dx));
        ds.comp.height = Math.max(16, Math.round(ds.startH + dy));
      }
    }
    this._render();
  }

  _updatePanelPartNumber(panelDef, part, key, rawValue) {
    if (!Number.isFinite(rawValue)) return;
    const value = Math.round(rawValue);
    const panelWidth = Number(panelDef.width) || 0;
    const panelHeight = Number(panelDef.height) || 0;
    const minSize = part.type === 'line' ? 1 : PANEL_PART_MIN_SIZE;

    if (key === 'x') {
      part.x = Math.min(Math.max(0, panelWidth - part.width), Math.max(0, value));
    } else if (key === 'y') {
      part.y = Math.min(Math.max(0, panelHeight - part.height), Math.max(0, value));
    } else if (key === 'width') {
      const available = Math.max(1, panelWidth - part.x);
      part.width = Math.min(available, Math.max(Math.min(minSize, available), value));
    } else if (key === 'height') {
      const available = Math.max(1, panelHeight - part.y);
      part.height = Math.min(available, Math.max(Math.min(minSize, available), value));
    } else if (key === 'fontSize') {
      part.fontSize = Math.max(1, value);
    }
  }

  _renderPanelPartProps(props, panelDef, part) {
    const numberFields = [
      { key: 'x', label: 'x' },
      { key: 'y', label: 'y' },
      { key: 'width', label: 'width' },
      { key: 'height', label: 'height' }
    ];
    if (part.type === 'text') numberFields.push({ key: 'fontSize', label: '字号' });
    const alignOptions = ['left', 'center', 'right']
      .map(value => `<option value="${value}"${part.align === value ? ' selected' : ''}>${value}</option>`)
      .join('');

    props.innerHTML = `
      <h4>PanelLayout 属性</h4>
      <div class="uie-prop-name">${escapeHtml(part.label || part.id)} <span style="color:#778;font-size:11px">(${escapeHtml(part.id)})</span></div>
      <div class="uie-panel-part-meta">
        面板：${escapeHtml(panelDef.id)}<br>
        section：${escapeHtml(part.section)}<br>
        type：${escapeHtml(part.type)}
      </div>
      <div class="uie-prop-row">
        <label>名称</label>
        <input type="text" data-part-text="label" value="${escapeHtml(part.label || '')}">
      </div>
      ${numberFields.map(({ key, label }) => `
        <div class="uie-prop-row">
          <label>${label}</label>
          <input type="number" data-part-number="${key}" value="${Number.isFinite(part[key]) ? part[key] : 0}" min="${key === 'fontSize' || key === 'width' || key === 'height' ? 1 : 0}">
        </div>
      `).join('')}
      ${part.type === 'text' ? `
        <div class="uie-prop-row">
          <label>文本</label>
          <input type="text" data-part-text="text" value="${escapeHtml(part.text || '')}">
        </div>
        <div class="uie-prop-row">
          <label>字重</label>
          <input type="text" data-part-text="fontWeight" value="${escapeHtml(part.fontWeight || 'normal')}">
        </div>
        <div class="uie-prop-row">
          <label>颜色</label>
          <input type="text" data-part-text="color" value="${escapeHtml(part.color || '#ffffff')}">
        </div>
        <div class="uie-prop-row">
          <label>对齐</label>
          <select data-part-select="align">${alignOptions}</select>
        </div>
      ` : `
        <div class="uie-prop-row">
          <label>颜色</label>
          <input type="text" data-part-text="color" value="${escapeHtml(part.color || '#4a9eff')}">
        </div>
      `}
      <div class="uie-prop-empty" style="margin-top:10px;line-height:1.6">
        此部件使用 PanelLayout 的 ${panelDef.width}×${panelDef.height} 内部坐标；PC 与 Android 只投影不同外框，保存后两端共用本次修改。分隔线虚线框会扩大命中高度，但不会改写真实 height。
      </div>
    `;

    // 历史：编辑前快照（focus）→ 提交入栈（change）
    const snapshotOnFocus = input => {
      input.addEventListener('focus', () => {
        this._propHistorySnapshot = this._createHistorySnapshot();
      });
    };
    const commitOnChange = input => {
      input.addEventListener('change', () => {
        this._commitHistorySnapshot(this._propHistorySnapshot);
        this._propHistorySnapshot = null;
      });
    };
    props.querySelectorAll('input[data-part-number]').forEach(input => {
      snapshotOnFocus(input);
      input.addEventListener('change', () => {
        this._updatePanelPartNumber(panelDef, part, input.dataset.partNumber, Number(input.value));
        this._setStatus(`PanelLayout.${part.id} 属性已修改（未保存）`);
        this._commitHistorySnapshot(this._propHistorySnapshot);
        this._propHistorySnapshot = null;
        this._renderStage(); // 只重建舞台：失焦提交后不重建属性面板，切焦点不被打断
      });
    });
    props.querySelectorAll('input[data-part-text]').forEach(input => {
      snapshotOnFocus(input);
      commitOnChange(input);
      input.addEventListener('change', () => {
        part[input.dataset.partText] = input.value;
        this._setStatus(`PanelLayout.${part.id} 属性已修改（未保存）`);
        this._render();
      });
    });
    props.querySelectorAll('select[data-part-select]').forEach(input => {
      snapshotOnFocus(input);
      commitOnChange(input);
      input.addEventListener('change', () => {
        part[input.dataset.partSelect] = input.value;
        this._setStatus(`PanelLayout.${part.id} 属性已修改（未保存）`);
        this._render();
      });
    });
  }

  _renderProps() {
    const props = this.container.querySelector('#uie-props');
    const layout = this.layouts[this.platform];
    const selectedPanelPart = this._getSelectedPanelPart();
    if (selectedPanelPart && PANEL_LAYOUT_PLATFORMS.has(this.platform)) {
      this._renderPanelPartProps(props, selectedPanelPart.panelDef, selectedPanelPart.part);
      return;
    }

    const comp = layout.components.find(c => c.id === this.selectedId);
    if (!comp) {
      const loginSection = this._renderLoginAppearanceSection();
      props.innerHTML = `<h4>属性</h4><div class="uie-prop-empty">选择一个组件或背包内部虚线框</div>${loginSection}`;
      if (loginSection) this._bindLoginAppearanceInputs(props);
      return;
    }
    const type = resolveComponentType(comp);
    const typeDef = UI_COMPONENT_TYPES[type];
    const geometryFields = ['x', 'y', 'width', 'height'];
    const badgeFields = BADGE_TEXT_LAYOUT_IDS.has(comp.id) ? BADGE_TEXT_LAYOUT_FIELDS : [];
    // 热键字段只在 PC UI 页签、且是该按钮确实有运行时绑定时显示（Android/面板不出现死字段）
    const typeFields = typeDef.fields.filter(key => {
      if (geometryFields.includes(key) || badgeFields.includes(key)) return false;
      if (key === 'hotkey') return this.platform === 'desktop' && PC_HOTKEY_COMPONENT_IDS.has(comp.id);
      return true;
    });
    props.innerHTML = `
      <h4>属性</h4>
      <div class="uie-prop-name">${escapeHtml(comp.label || comp.id)} <span style="color:#778;font-size:11px">(${escapeHtml(comp.id)})</span></div>
      <div class="uie-prop-row">
        <label>类型</label>
        <select data-component-type>
          ${Object.entries(UI_COMPONENT_TYPES).map(([key, def]) =>
            `<option value="${key}"${key === type ? ' selected' : ''}>${def.badge} ${def.label}</option>`).join('')}
        </select>
      </div>
      ${geometryFields.map(key => `
        <div class="uie-prop-row">
          <label>${key}</label>
          <input type="number" data-k="${key}" value="${Number.isFinite(comp[key]) ? comp[key] : 0}">
        </div>
      `).join('')}
      ${badgeFields.map(key => `
        <div class="uie-prop-row" title="${key === 'fontSize' ? '0 表示按徽章尺寸自动计算' : '文字相对徽章默认位置的偏移'}">
          <label>${key === 'fontSize' ? '字号' : (key === 'textOffsetX' ? '文字 X' : '文字 Y')}</label>
          <input type="number" data-k="${key}" value="${Number.isFinite(comp[key]) ? comp[key] : 0}"${key === 'fontSize' ? ' min="0"' : ''}>
        </div>
      `).join('')}
      ${typeFields.map(key => this._renderPropFieldRow(comp, key)).join('')}
      ${badgeFields.length
        ? '<div class="uie-prop-empty" style="margin-top:6px">字号设为 0 时沿用运行时自动字号；文字 X/Y 只移动框内文字，不改变徽章位置。</div>'
        : ''}
      ${this._getLockedAspect(comp)
        ? '<div class="uie-prop-empty" style="margin-top:6px">比例由面板编辑器维护，仅支持等比缩放（改宽或高会自动联动）。</div>'
        : ''}
      <div class="uie-prop-empty" style="margin-top:10px">类型：${typeDef.label} · 画布: ${layout.canvas.width}×${layout.canvas.height}</div>
      <datalist id="uie-image-id-options">
        ${this._imageCatalog.map(imageId => `<option value="${escapeHtml(imageId)}"></option>`).join('')}
      </datalist>
      ${LOGIN_LAYOUT_PLATFORMS.has(this.platform) ? this._renderLoginAppearanceSection() : ''}
    `;

    if (LOGIN_LAYOUT_PLATFORMS.has(this.platform)) this._bindLoginAppearanceInputs(props);
    props.querySelector('[data-component-type]')?.addEventListener('change', (e) => {
      this._commitHistorySnapshot(this._propHistorySnapshot);
      this._propHistorySnapshot = null;
      this._changeComponentType(comp, e.target.value);
    });

    props.querySelectorAll('input[data-k], select[data-k]').forEach(input => {
      const key = input.dataset.k;
      const fieldDef = UI_COMPONENT_FIELD_DEFS[key] || { type: 'number' };
      const isNumber = fieldDef.type === 'number';
      // 等比锁定的面板：宽改高（或反之）联动时，直接同步兄弟输入框显示（不动焦点）
      const syncSibling = (siblingKey, value) => {
        const sibling = props.querySelector(`input[data-k="${siblingKey}"]`);
        if (sibling && document.activeElement !== sibling) sibling.value = value;
      };
      const applyValue = () => {
        const aspect = this._getLockedAspect(comp);
        if (isNumber) {
          const v = Number(input.value);
          if (!Number.isFinite(v)) return;
          if (aspect && key === 'width') {
            comp.width = v;
            comp.height = Math.max(16, Math.round(v / aspect));
            syncSibling('height', comp.height);
          } else if (aspect && key === 'height') {
            comp.height = v;
            comp.width = Math.max(16, Math.round(v * aspect));
            syncSibling('width', comp.width);
          } else {
            comp[key] = key === 'fontSize' ? Math.max(0, v) : v;
          }
          return;
        }
        if (fieldDef.type === 'checkbox') {
          comp[key] = input.checked === true;
          return;
        }
        comp[key] = input.value;
        // 绑定技能时若图标为空，自动带出技能自带图标
        if (key === 'skillId' && input.value && !comp.icon) {
          const icon = this._findSkill(input.value)?.icon;
          if (icon) comp.icon = icon;
        }
      };
      // 历史：focus 捕获编辑前快照，change（提交/失焦）入栈
      input.addEventListener('focus', () => {
        this._propHistorySnapshot = this._createHistorySnapshot();
      });
      if (isNumber) {
        // 数字字段：输入过程不应用、不重建（保持焦点）；失焦/回车后才执行修改。
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') input.blur();
        });
        input.addEventListener('change', () => {
          if (input.value.trim() === '' || !Number.isFinite(Number(input.value))) {
            // 未输完/清空的中间态不提交，还原为当前值
            input.value = Number.isFinite(comp[key]) ? comp[key] : 0;
            return;
          }
          if (!this._propHistorySnapshot) this._propHistorySnapshot = this._createHistorySnapshot();
          applyValue();
          this._commitHistorySnapshot(this._propHistorySnapshot);
          this._propHistorySnapshot = null;
          this._renderStage(); // 只重建舞台，属性面板 DOM 不动 → 焦点保持
        });
        return;
      }
      input.addEventListener('input', () => {
        if (!this._propHistorySnapshot) this._propHistorySnapshot = this._createHistorySnapshot();
        applyValue();
      });
      input.addEventListener('change', () => {
        if (!this._propHistorySnapshot) this._propHistorySnapshot = this._createHistorySnapshot();
        applyValue();
        this._commitHistorySnapshot(this._propHistorySnapshot);
        this._propHistorySnapshot = null;
        this._render();
      });
    });
  }

  /** 属性面板的单字段行（按字段类型渲染 text/number/color/checkbox/select/image）。 */
  _renderPropFieldRow(comp, key) {
    const def = UI_COMPONENT_FIELD_DEFS[key];
    if (!def) return '';
    const raw = comp[key];
    const hint = def.hint ? ` title="${escapeHtml(def.hint)}"` : '';
    if (def.type === 'number') {
      const value = Number.isFinite(raw) ? raw : (key === 'valueMax' ? 100 : 0);
      return `<div class="uie-prop-row"${hint}><label>${def.label}</label>
        <input type="number" data-k="${key}" value="${value}"${def.min !== undefined ? ` min="${def.min}"` : ''}></div>`;
    }
    if (def.type === 'checkbox') {
      return `<div class="uie-prop-row"${hint}><label>${def.label}</label>
        <input type="checkbox" data-k="${key}"${raw === true ? ' checked' : ''}></div>`;
    }
    if (def.type === 'color') {
      return `<div class="uie-prop-row"${hint}><label>${def.label}</label>
        <input type="color" data-k="${key}" value="${escapeHtml(raw || '#ffffff')}"></div>`;
    }
    if (def.type === 'image') {
      return `<div class="uie-prop-row"${hint}><label>${def.label}</label>
        <input type="text" data-k="${key}" list="uie-image-id-options" value="${escapeHtml(raw || '')}" placeholder="选择或填写 imageId"></div>`;
    }
    if (def.type === 'skill') {
      const options = ['<option value="">（未绑定）</option>'].concat(
        this._skillCatalog.map(skill =>
          `<option value="${escapeHtml(skill.id)}"${skill.id === raw ? ' selected' : ''}>${escapeHtml(skill.name)}（${escapeHtml(skill.id)}）</option>`)
      );
      return `<div class="uie-prop-row"${hint}><label>${def.label}</label>
        <select data-k="${key}">${options.join('')}</select></div>`;
    }
    return `<div class="uie-prop-row"${hint}><label>${def.label}</label>
      <input type="text" data-k="${key}" value="${escapeHtml(raw ?? '')}"></div>`;
  }

  _setStatus(msg, isError = false) {
    const el = this.container.querySelector('#uie-status');
    if (el) {
      el.textContent = msg;
      el.style.color = isError ? '#ff8888' : '#9edb9e';
    }
  }

  /** 显示醒目但不阻塞编辑流程的保存结果。 */
  _showSaveFeedback(msg, isError = false) {
    const el = this.container.querySelector('#uie-save-feedback');
    if (!el) return;
    clearTimeout(this._saveFeedbackTimer);
    el.textContent = `${isError ? '❌' : '✅'} ${msg}`;
    el.classList.toggle('error', isError);
    el.classList.add('visible');
    this._saveFeedbackTimer = setTimeout(() => {
      el.classList.remove('visible');
    }, isError ? 5000 : 2800);
  }

  /** 读取独立的渐进 UI 规则；布局文件只描述位置，本文件只描述何时显示。 */
  async _loadOnboardingUiConfig() {
    const file = this.configBase + 'OnboardingUI.json';
    const res = await fetch('/api/read-file?path=' + encodeURIComponent(file));
    if (!res.ok) throw new Error(`无法读取 ${file}: HTTP ${res.status}`);
    const data = await res.json();
    if (data?.ok !== true || !data.content) throw new Error(data?.error || `${file} 没有可编辑内容`);
    const configDoc = JSON.parse(data.content);
    if (!Array.isArray(configDoc?.controlledComponentIds) || !Array.isArray(configDoc?.rules)) {
      throw new TypeError('OnboardingUI.json 必须包含 controlledComponentIds 和 rules 数组');
    }
    this._onboardingUiDocument = configDoc;
    return configDoc;
  }

  async _saveOnboardingUiConfig() {
    if (!this._onboardingUiDocument) throw new Error('OnboardingUI 配置尚未加载');
    const file = this.configBase + 'OnboardingUI.json';
    const content = JSON.stringify(this._onboardingUiDocument, null, 2);
    await replaceCanonicalFile(file, content);
    return true;
  }

  _getOnboardingComponentOptions() {
    const components = [
      ...DEFAULT_COMPONENTS.desktop.components,
      ...DEFAULT_COMPONENTS.mobile.components
    ];
    const labels = new Map(components.map(component => [component.id, component.label]));
    for (const componentId of this._onboardingUiDocument?.controlledComponentIds || []) {
      if (!labels.has(componentId)) labels.set(componentId, '配置中的稳定组件');
    }
    return [...labels.entries()].map(([id, label]) => ({ id, label }));
  }

  /** 渲染独立 OnboardingUI 规则表，不把教程条件复制进 PC/Android 布局。 */
  _renderOnboardingEditor() {
    const stage = this.container.querySelector('#uie-stage');
    const props = this.container.querySelector('#uie-props');
    if (!stage || !props) return;
    const wrap = this.container.querySelector('.uie-stage-wrap');
    if (wrap) wrap.style.alignItems = 'flex-start';
    stage.style.width = '1120px';
    stage.style.height = 'auto';
    stage.style.minHeight = '400px';
    stage.style.overflow = 'auto';
    stage.style.padding = '16px 20px 24px';
    stage.style.display = 'block';
    stage.classList.remove('login-stage', 'no-bg');
    stage.style.backgroundImage = '';

    const document = this._onboardingUiDocument;
    if (!document) {
      stage.innerHTML = '<div style="padding:40px;color:#ff8888;text-align:center;">OnboardingUI.json 加载失败，无法编辑引导显示规则</div>';
      props.innerHTML = '';
      return;
    }

    const options = this._getOnboardingComponentOptions();
    const componentSelect = (field, selectedIds = []) => `
      <select data-onboarding-components="${field}" multiple size="5" style="width:100%;min-width:190px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;padding:4px;border-radius:3px;">
        ${options.map(option => `<option value="${escapeHtml(option.id)}"${selectedIds.includes(option.id) ? ' selected' : ''}>${escapeHtml(option.label)} (${escapeHtml(option.id)})</option>`).join('')}
      </select>`;
    const inputStyle = 'width:100%;min-width:120px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;padding:6px 8px;border-radius:3px;font-size:12px;';
    const componentIds = document.controlledComponentIds || [];
    let html = `
      <h3 style="color:#8fc7ff;margin:0 0 10px">S01 渐进 UI 显示与按钮提示</h3>
      <p style="color:#9ab;font-size:12px;line-height:1.7;margin:0 0 14px;">
        规则由已提交的教程/剧情事实只读投影到 Canvas、Android DOM 与微信 Canvas。布局仍在 PC/Android 标签维护；本页不创建第二份任务进度。
      </p>
      <p style="color:#778;font-size:11px;margin:0 0 14px;">受控稳定组件：${componentIds.map(id => `<code style="color:#8fc">${escapeHtml(id)}</code>`).join('、')}</p>
      <div style="overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px;line-height:1.45;">
        <thead><tr style="border-bottom:1px solid #2a3a5e;color:#4CAF50;vertical-align:bottom;">
          <th style="text-align:left;padding:8px;width:135px;">规则 ID / 场景</th>
          <th style="text-align:left;padding:8px;width:145px;">触发条件</th>
          <th style="text-align:left;padding:8px;min-width:190px;">显示组件</th>
          <th style="text-align:left;padding:8px;min-width:190px;">可用组件</th>
          <th style="text-align:left;padding:8px;min-width:190px;">高亮组件 / 提示动作</th>
          <th style="padding:8px;"></th>
        </tr></thead><tbody>`;
    document.rules.forEach((rule, index) => {
      const when = rule.when || { type: 'always' };
      const conditionValue = when.type === 'storyPath' ? (when.path || '') : (when.tutorialId || '');
      const conditionPlaceholder = when.type === 'storyPath'
        ? 'Story 路径，例如 s01Survival.xxx'
        : (when.type === 'always' ? '可留空（始终显示）' : '教程 ID，例如 s01.attack');
      const highlights = rule.highlightComponentIds || (rule.highlightComponentId ? [rule.highlightComponentId] : []);
      html += `<tr data-onboarding-rule="${index}" style="border-bottom:1px solid #1a2540;vertical-align:top;">
        <td style="padding:8px;"><input data-onboarding-text="id" value="${escapeHtml(rule.id || '')}" style="${inputStyle}"><input data-onboarding-text="sceneIds" value="${escapeHtml((rule.scope?.sceneIds || []).join(', '))}" placeholder="S01, S02" style="${inputStyle};margin-top:6px"></td>
        <td style="padding:8px;"><select data-onboarding-when style="${inputStyle}">${['always', 'tutorialCurrent', 'tutorialCompleted', 'storyPath'].map(type => `<option value="${type}"${when.type === type ? ' selected' : ''}>${type}</option>`).join('')}</select><input data-onboarding-text="conditionValue" value="${escapeHtml(conditionValue)}" placeholder="${conditionPlaceholder}" style="${inputStyle};margin-top:6px;"><input data-onboarding-text="conditionEquals" value="${escapeHtml(Object.prototype.hasOwnProperty.call(when, 'equals') ? String(when.equals) : '')}" placeholder="storyPath equals（可选）" style="${inputStyle};margin-top:6px"></td>
        <td style="padding:8px;">${componentSelect('revealComponentIds', rule.revealComponentIds || [])}</td>
        <td style="padding:8px;">${componentSelect('enabledComponentIds', rule.enabledComponentIds || [])}</td>
        <td style="padding:8px;">${componentSelect('highlightComponentIds', highlights)}<input data-onboarding-text="hintAction" value="${escapeHtml(rule.hintAction || '')}" placeholder="InputHints action，例如 interact" style="${inputStyle};margin-top:6px"></td>
        <td style="padding:8px;"><button type="button" data-onboarding-delete style="background:#713540;color:#fff;border:0;border-radius:3px;padding:6px 8px;cursor:pointer;">删除</button></td>
      </tr>`;
    });
    html += '</tbody></table></div><button id="uie-onboarding-add" type="button" style="margin-top:14px;background:#3a4a7e;color:#fff;border:0;border-radius:4px;padding:8px 12px;cursor:pointer;">＋ 添加规则</button>';
    stage.innerHTML = html;

    const readSelectedIds = element => [...element.selectedOptions].map(option => option.value);
    const updateRule = element => {
      const row = element.closest('[data-onboarding-rule]');
      const index = Number(row?.dataset.onboardingRule);
      const rule = document.rules[index];
      if (!rule) return;
      if (element.dataset.onboardingComponents) {
        rule[element.dataset.onboardingComponents] = readSelectedIds(element);
        if (element.dataset.onboardingComponents === 'highlightComponentIds') delete rule.highlightComponentId;
      } else if (element.dataset.onboardingWhen) {
        rule.when ||= {};
        rule.when.type = element.value;
      } else {
        const field = element.dataset.onboardingText;
        if (field === 'id' || field === 'hintAction') rule[field] = element.value.trim();
        if (field === 'sceneIds') rule.scope = { ...(rule.scope || {}), sceneIds: element.value.split(',').map(value => value.trim()).filter(Boolean) };
        if (field === 'conditionValue') {
          rule.when ||= { type: 'always' };
          // 引导式：在 always 下填写教程 ID/路径，自动升级为教程完成条件，避免填了被静默丢弃
          if (rule.when.type === 'always' && element.value.trim()) {
            rule.when.type = 'tutorialCompleted';
            const whenSelect = row?.querySelector('[data-onboarding-when]');
            if (whenSelect) whenSelect.value = 'tutorialCompleted';
            this._setStatus('检测到教程 ID，条件已自动切换为 tutorialCompleted（教程完成后显示）；记得「💾 保存到文件」');
          }
          if (rule.when.type === 'storyPath') rule.when.path = element.value.trim();
          else if (rule.when.type !== 'always') rule.when.tutorialId = element.value.trim();
        }
        if (field === 'conditionEquals') {
          rule.when ||= { type: 'always' };
          const rawValue = element.value.trim();
          if (!rawValue) {
            delete rule.when.equals;
          } else {
            try {
              rule.when.equals = JSON.parse(rawValue);
            } catch {
              rule.when.equals = rawValue;
            }
          }
        }
      }
      // 就地同步输入框提示文字，不整表重绘（避免滚动/焦点丢失被误认为页面刷新）
      const whenType = rule.when?.type || 'always';
      const conditionValueInput = row?.querySelector('[data-onboarding-text="conditionValue"]');
      if (conditionValueInput) {
        conditionValueInput.placeholder = whenType === 'storyPath'
          ? 'Story 路径，例如 s01Survival.xxx'
          : (whenType === 'always' ? '可留空（始终显示）' : '教程 ID，例如 s01.attack');
      }
      this._setStatus('OnboardingUI 规则已修改，记得点「💾 保存到文件」');
    };
    stage.querySelectorAll('[data-onboarding-text], [data-onboarding-when], [data-onboarding-components]').forEach(element => {
      element.addEventListener('change', () => updateRule(element));
    });
    stage.querySelectorAll('[data-onboarding-delete]').forEach(button => {
      button.addEventListener('click', () => {
        const index = Number(button.closest('[data-onboarding-rule]')?.dataset.onboardingRule);
        document.rules.splice(index, 1);
        this._setStatus('已删除 OnboardingUI 规则（未保存）');
        this._renderOnboardingEditor();
      });
    });
    stage.querySelector('#uie-onboarding-add')?.addEventListener('click', () => {
      document.rules.push({
        id: `s01-ui-rule-${document.rules.length + 1}`,
        scope: { sceneIds: ['S01'] },
        when: { type: 'always' },
        revealComponentIds: [],
        enabledComponentIds: [],
        highlightComponentIds: [],
        hintAction: ''
      });
      this._setStatus('已添加 OnboardingUI 规则（未保存）');
      this._renderOnboardingEditor();
    });
    props.innerHTML = `<h4>引导规则</h4><div class="uie-prop-empty" style="line-height:1.7">多选组件时按住 Ctrl 或 Shift。<br><br>条件只读取 SceneTutorialFlow 与已提交 StoryState；<code style="color:#8fc">hintAction</code> 必须使用 InputHints 中的动作 ID。<br><br>保存位置：<br><code style="color:#8aa">${this.configBase}OnboardingUI.json</code></div>`;
  }

  /** 保存当前完整 PanelLayout 文档，避免只写回可编辑白名单而丢失其他部件。 */
  async _savePanelLayout() {
    if (!this._panelLayoutDocument) throw new Error('PanelLayout 配置尚未加载');
    const file = this.configBase + 'PanelLayout.json';
    const content = JSON.stringify(this._panelLayoutDocument, null, 2);
    await replaceCanonicalFile(file, content);
    return true;
  }

  /** 保存 PC、Android 游戏 UI、共用 PanelLayout 与两套登录页面布局。 */
  async save() {
    if (this._saveInFlight) return;
    this._saveInFlight = true;
    const saveButton = this.container.querySelector('#uie-save');
    const previousButtonText = saveButton?.textContent || '💾 保存到文件';
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.textContent = '保存中…';
    }
    this._setStatus('正在保存布局、PanelLayout、手柄绑定、提示文案和引导规则…');

    const saved = [];
    const failures = [];
    const savePart = async (label, operation) => {
      try {
        await operation();
        saved.push(label);
      } catch (error) {
        failures.push({ label, message: error?.message || String(error) });
      }
    };

    try {
      await savePart('手柄绑定', () => this._saveGamepadConfig());
      await savePart('提示文案', () => this._saveHintsConfig());
      if (this._loginAppearance) {
        await savePart('登录页外观', () => this._saveLoginAppearance());
      }
      if (this._onboardingUiDocument) {
        await savePart('OnboardingUI.json', () => this._saveOnboardingUiConfig());
      }
      if (this._panelLayoutDocument) {
        await savePart('PanelLayout.json', () => this._savePanelLayout());
      }

      for (const platform of EDITABLE_LAYOUT_PLATFORMS) {
        const fileName = layoutFileName(platform);
        const file = this.configBase + fileName;
        const layout = this.layouts[platform];
        const cw = layout.canvas.width;
        const ch = layout.canvas.height;
        // 删除记录与当前布局对账：撤销删除后再保存时，已恢复的内置件不再视为已删除
        const removedIds = this._getRemovedComponentSet(platform);
        if (removedIds.size) {
          const existingIds = new Set(layout.components.map(c => c.id));
          for (const removedId of [...removedIds]) {
            if (existingIds.has(removedId)) removedIds.delete(removedId);
          }
          this._saveEditorState();
        }
        const out = {
          ...(LOGIN_LAYOUT_PLATFORMS.has(platform) ? { version: 1 } : {}),
          canvas: layout.canvas,
          components: layout.components.map(c => ({
            id: c.id,
            label: c.label,
            kind: c.kind,
            anchor: c.anchor || 'topleft',
            x: c.x,
            y: c.y,
            width: c.width,
            height: c.height,
            ...(BADGE_TEXT_LAYOUT_IDS.has(c.id) ? {
              fontSize: Number.isFinite(c.fontSize) ? c.fontSize : 0,
              textOffsetX: Number.isFinite(c.textOffsetX) ? c.textOffsetX : 0,
              textOffsetY: Number.isFinite(c.textOffsetY) ? c.textOffsetY : 0
            } : {}),
            // 快捷控件字段：仅在存在时写出，旧布局保存后不新增任何键
            ...(c.uiType ? { uiType: c.uiType } : {}),
            ...(typeof c.icon === 'string' && c.icon ? { icon: c.icon } : {}),
            ...(typeof c.imageId === 'string' && c.imageId ? { imageId: c.imageId } : {}),
            ...(typeof c.skillId === 'string' && c.skillId ? { skillId: c.skillId } : {}),
            ...(typeof c.action === 'string' && c.action ? { action: c.action } : {}),
            // PC 功能按钮热键：即使留空也显式写空串（区分「显式无热键」与旧布局未启用热键字段）
            ...(platform === 'desktop' && PC_HOTKEY_COMPONENT_IDS.has(c.id)
              ? { hotkey: typeof c.hotkey === 'string' ? c.hotkey.trim() : '' }
              : (typeof c.hotkey === 'string' && c.hotkey.trim() ? { hotkey: c.hotkey.trim() } : {})),
            ...(Number.isFinite(c.value) ? { value: c.value } : {}),
            ...(Number.isFinite(c.valueMax) ? { valueMax: c.valueMax } : {}),
            ...(typeof c.text === 'string' ? { text: c.text } : {}),
            ...(typeof c.barColor === 'string' && c.barColor ? { barColor: c.barColor } : {}),
            ...(typeof c.frameColor === 'string' && c.frameColor ? { frameColor: c.frameColor } : {}),
            ...(typeof c.showText === 'boolean' ? { showText: c.showText } : {}),
            ...(c.cooldownMask === true ? { cooldownMask: true } : {}),
            xPct: +(c.x / cw).toFixed(5),
            yPct: +(c.y / ch).toFixed(5),
            wPct: +(c.width / cw).toFixed(5),
            hPct: +(c.height / ch).toFixed(5)
          }))
        };
        const content = JSON.stringify(out, null, 2);
        await savePart(fileName, async () => {
          await replaceCanonicalFile(file, content);
        });
      }

      if (failures.length > 0) {
        const detail = failures.map(item => `${item.label}: ${item.message}`).join('；');
        const message = `部分文件保存失败（已成功 ${saved.length} 项）：${detail}`;
        this._setStatus(message, true);
        this._showSaveFeedback(message, true);
        return;
      }

      const message = `保存成功，共写入 ${saved.length} 项到 ${this.configBase}`;
      this._setStatus(`✅ ${message}`);
      this._showSaveFeedback(message);
      // 通知运行中的游戏热重载布局（ScenePanelLayout/TouchControlsCore 监听，免刷新页面）
      window.dispatchEvent(new CustomEvent('yijian18:ui-layout-changed', {
        detail: { sources: ['uilayout', 'panellayout'] }
      }));
    } finally {
      this._saveInFlight = false;
      if (saveButton) {
        saveButton.disabled = false;
        saveButton.textContent = previousButtonText;
      }
    }
  }

  /**
   * 在 Canvas 上绘制面板真实预览。
   * 变换与 BackpackPanel._applyScaledLayout() 一致：等比缩放后在 UILayout 外框中居中。
   * @param {HTMLCanvasElement} cvs
   * @param {Object} panelDef - 面板定义（来自 PanelLayout.json）
   * @param {Object} comp - 当前平台 UILayout 外框
   */
  _drawPanelPreview(cvs, panelDef, comp) {
    const ctx = cvs.getContext('2d');
    ctx.clearRect(0, 0, cvs.width, cvs.height);

    const transform = this._getPanelContentTransform(comp, panelDef);
    ctx.save();
    ctx.scale(this.scale, this.scale);
    ctx.translate(transform.offsetX, transform.offsetY);
    ctx.scale(transform.contentScale, transform.contentScale);

    ctx.fillStyle = panelDef.backgroundColor || 'rgba(0,0,0,0.85)';
    ctx.fillRect(0, 0, panelDef.width, panelDef.height);
    ctx.strokeStyle = panelDef.borderColor || '#4a9eff';
    ctx.lineWidth = panelDef.borderWidth || 2;
    ctx.strokeRect(0, 0, panelDef.width, panelDef.height);

    for (const part of panelDef.parts || []) {
      const { x, y, width, height } = part;
      switch (part.type) {
        case 'text':
          ctx.fillStyle = part.color || '#ffffff';
          ctx.font = `${part.fontWeight || 'normal'} ${part.fontSize || 14}px Arial`;
          ctx.textAlign = part.align || 'left';
          ctx.textBaseline = 'top';
          const tx = part.align === 'center' ? x + width / 2 : part.align === 'right' ? x + width : x;
          ctx.fillText(part.text || '', tx, y);
          ctx.textAlign = 'left';
          break;
        case 'line':
          ctx.strokeStyle = part.color || '#4a9eff';
          ctx.lineWidth = height || 1;
          ctx.beginPath();
          ctx.moveTo(x, y + height / 2);
          ctx.lineTo(x + width, y + height / 2);
          ctx.stroke();
          break;
        case 'button':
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
          break;
        case 'equip-slot':
          ctx.fillStyle = part.slotBgColor || 'rgba(30,30,30,0.9)';
          ctx.fillRect(x, y, width, height);
          ctx.strokeStyle = part.slotBorderColor || '#555';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x, y, width, height);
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
              const gx = x + c * (sz + pad);
              const gy = y + r * (sz + pad);
              ctx.fillStyle = part.slotBgColor || 'rgba(50,50,50,0.8)';
              ctx.fillRect(gx, gy, sz, sz);
              ctx.strokeStyle = part.slotBorderColor || '#666';
              ctx.lineWidth = 1;
              ctx.strokeRect(gx, gy, sz, sz);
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
        case 'player-cell': {
          // 主将格预览：金边横排卡（头像方块 + 主将名 + 血条），与亲卫格视觉区分
          ctx.fillStyle = part.bgColor || 'rgba(38, 48, 78, 0.75)';
          ctx.fillRect(x, y, width, height);
          ctx.strokeStyle = part.borderColor || '#c49a52';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x, y, width, height);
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
        case 'member-cell': {
          // 亲卫格预览：竖排头像方块 + 居中名字 + 底部血条（与游戏内两列网格单元格同构）
          ctx.fillStyle = part.bgColor || 'rgba(26, 47, 85, 0.6)';
          ctx.fillRect(x, y, width, height);
          ctx.strokeStyle = part.borderColor || 'rgba(196, 154, 82, 0.45)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x, y, width, height);
          const memberAvatar = Math.max(8, width - 4);
          ctx.fillStyle = '#233055';
          ctx.fillRect(x + 2, y + 2, memberAvatar, memberAvatar);
          ctx.fillStyle = '#ffd166';
          ctx.font = `bold ${Math.max(10, Math.round(memberAvatar * 0.5))}px Arial`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('卫', x + 2 + memberAvatar / 2, y + 2 + memberAvatar / 2);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillStyle = '#e8eef7';
          ctx.font = '11px Arial';
          ctx.fillText('亲卫', x + width / 2, y + memberAvatar + 4);
          const memberBarY = y + height - 6;
          const memberBarWidth = Math.max(4, width - 4);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
          ctx.fillRect(x + 2, memberBarY, memberBarWidth, 4);
          ctx.fillStyle = '#4caf50';
          ctx.fillRect(x + 2, memberBarY, Math.max(0, memberBarWidth * 0.8), 4);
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
          ctx.fillRect(x, y, width * (part.value || 0.5), height);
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
          ctx.strokeStyle = part.borderColor || 'rgba(196,154,82,0.5)';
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
      }
    }
    ctx.restore();
  }

  // ═══════════════════════════════════════════════════════════════════
  // 手柄绑定编辑器
  // ═══════════════════════════════════════════════════════════════════

  /** 加载手柄绑定配置（从 config/gamepad.json）和 Xbox360Profile 元数据 */
  async _loadGamepadConfig() {
    // 动态 import Xbox360Profile（编辑器不在 src 下，用相对路径）
    try {
      const mod = await import('../src/core/input/Xbox360Profile.js');
      this._gamepadMeta = {
        PadButton: mod.PadButton,
        PAD_BUTTON_LABELS: mod.PAD_BUTTON_LABELS,
        BINDABLE_ACTIONS: mod.BINDABLE_ACTIONS,
        ACTION_LABELS: mod.ACTION_LABELS,
        DEFAULT_BINDINGS: mod.DEFAULT_BINDINGS,
        ATTACK_ACTION: mod.ATTACK_ACTION,
        NONE_ACTION: mod.NONE_ACTION,
        BINDING_DESCRIPTIONS: mod.BINDING_DESCRIPTIONS
      };
      this._defaultGamepadBindings = { ...mod.DEFAULT_BINDINGS };
      this._gamepadBindings = { ...mod.DEFAULT_BINDINGS };
    } catch (e) {
      console.warn('UIEditor: 无法加载 Xbox360Profile，手柄编辑器不可用', e);
      return;
    }

    // 尝试加载已保存的配置
    const file = this.configBase + 'gamepad.json';
    try {
      const res = await fetch('/api/read-file?path=' + encodeURIComponent(file));
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok && data.content) {
          const cfg = JSON.parse(data.content);
          if (cfg.bindings) {
            for (const [k, v] of Object.entries(cfg.bindings)) {
              this._gamepadBindings[Number(k)] = v;
            }
          }
          if (cfg.deadzone != null) this._gamepadDeadzone = cfg.deadzone;
          if (cfg.triggerThreshold != null) this._gamepadTriggerThreshold = cfg.triggerThreshold;
        }
      }
    } catch (e) {
      // 无配置文件，用默认绑定
    }
  }

  /** 保存手柄绑定配置到 config/gamepad.json */
  async _saveGamepadConfig() {
    if (!this._gamepadMeta) throw new Error('手柄配置尚未加载');
    const file = this.configBase + 'gamepad.json';
    const cfg = {
      bindings: this._gamepadBindings,
      deadzone: this._gamepadDeadzone,
      triggerThreshold: this._gamepadTriggerThreshold
    };
    const content = JSON.stringify(cfg, null, 2);
    await replaceCanonicalFile(file, content);
    return true;
  }

  /** 渲染操作提示文案编辑界面（pc / android / gamepad 三套） */
  _renderHintsEditor() {
    const stage = this.container.querySelector('#uie-stage');
    const props = this.container.querySelector('#uie-props');
    if (!stage || !props) return;

    // 文案表格很长，取消垂直居中避免内容被裁切到容器外
    const wrap = this.container.querySelector('.uie-stage-wrap');
    if (wrap) wrap.style.alignItems = 'flex-start';

    if (!this._hintActions) {
      stage.innerHTML = '<div style="padding:40px;color:#ff8888;text-align:center;">InputHints 加载失败，提示文案编辑器不可用</div>';
      props.innerHTML = '';
      return;
    }

    stage.style.width = '980px';
    stage.style.height = 'auto';
    stage.style.minHeight = '400px';
    stage.style.overflow = 'auto';
    stage.style.padding = '12px 20px 20px';
    stage.style.display = 'block';

    // 手柄列用绑定动作下拉：文案跟随绑定，不写死按钮名
    const bindable = (this._gamepadMeta && this._gamepadMeta.BINDABLE_ACTIONS) || [];

    let html = `
      <h3 style="color:#8fc7ff;margin:0 0 16px">操作提示文案（三套输入方案）</h3>
      <p style="color:#778;font-size:12px;margin-bottom:16px;">
        游戏里的提示、教程、按钮角标都从这里取文案。写一份模板如
        <code style="color:#8fc">{bag}打开背包</code>，运行时按玩家当前设备替换。
        手柄列选的是"绑定动作"，实际按钮名由手柄绑定表反查，改绑定后提示自动跟着变。
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:12px;line-height:2.2;">
        <thead>
          <tr style="border-bottom:1px solid #2a3a5e;">
            <th style="text-align:left;padding:10px 8px;color:#4CAF50;width:110px;">动作</th>
            <th style="text-align:left;padding:10px 8px;color:#4CAF50;width:120px;">PC 按键</th>
            <th style="text-align:left;padding:10px 8px;color:#4CAF50;width:90px;">PC 句式</th>
            <th style="text-align:left;padding:10px 8px;color:#4CAF50;width:130px;">Android 控件</th>
            <th style="text-align:left;padding:10px 8px;color:#4CAF50;width:150px;">手柄绑定动作</th>
            <th style="text-align:left;padding:10px 8px;color:#4CAF50;">预览（键鼠 / 触屏 / 手柄）</th>
          </tr>
        </thead>
        <tbody>
    `;

    const inputStyle = 'width:100%;background:#0a1020;color:#fff;border:1px solid #2a3a5e;padding:6px 8px;border-radius:3px;font-size:12px;';

    for (const [action, def] of Object.entries(this._hintActions)) {
      const pcKey = (def.pc && def.pc.key) || '';
      const pcKind = (def.pc && def.pc.kind) || 'key';
      const android = def.android || '';
      const padKey = def.padKey || '';
      const padFixed = def.padFixed || '';

      let padCell;
      if (padFixed) {
        // 摇杆等固定部件不参与绑定反查
        padCell = `<span style="color:#8aa;">固定：${padFixed}</span>`;
      } else {
        let options = `<option value="">（未绑定）</option>`;
        for (const a of bindable) {
          if (!a.value) continue;
          const sel = a.value === padKey ? 'selected' : '';
          options += `<option value="${a.value}" ${sel}>${a.label}（${a.value}）</option>`;
        }
        padCell = `<select data-hint-pad="${action}" style="${inputStyle}">${options}</select>`;
      }

      const preview = [
        this._previewHint(action, 'pc'),
        this._previewHint(action, 'android'),
        this._previewHint(action, 'gamepad')
      ].join(' / ');

      html += `
        <tr style="border-bottom:1px solid #1a2540;">
          <td style="padding:10px 8px;font-weight:bold;color:#cfe3ff;">${action}</td>
          <td style="padding:10px 8px;">
            <input type="text" data-hint-pckey="${action}" value="${pcKey}" style="${inputStyle}">
          </td>
          <td style="padding:10px 8px;">
            <select data-hint-pckind="${action}" style="${inputStyle}">
              <option value="key" ${pcKind === 'key' ? 'selected' : ''}>按X键</option>
              <option value="raw" ${pcKind === 'raw' ? 'selected' : ''}>点击X</option>
            </select>
          </td>
          <td style="padding:10px 8px;">
            <input type="text" data-hint-android="${action}" value="${android}" style="${inputStyle}">
          </td>
          <td style="padding:10px 8px;">${padCell}</td>
          <td style="padding:10px 8px;color:#9fb;">${preview}</td>
        </tr>
      `;
    }

    html += '</tbody></table>';
    stage.innerHTML = html;

    const onEdit = () => {
      this._renderHintsEditor();
      this._setStatus('提示文案已修改，记得点「💾 保存到文件」');
    };

    stage.querySelectorAll('input[data-hint-pckey]').forEach(el => {
      el.addEventListener('change', () => {
        const action = el.dataset.hintPckey;
        this._hintActions[action].pc = { ...(this._hintActions[action].pc || {}), key: el.value };
        onEdit();
      });
    });
    stage.querySelectorAll('select[data-hint-pckind]').forEach(el => {
      el.addEventListener('change', () => {
        const action = el.dataset.hintPckind;
        this._hintActions[action].pc = { ...(this._hintActions[action].pc || {}), kind: el.value };
        onEdit();
      });
    });
    stage.querySelectorAll('input[data-hint-android]').forEach(el => {
      el.addEventListener('change', () => {
        this._hintActions[el.dataset.hintAndroid].android = el.value;
        onEdit();
      });
    });
    stage.querySelectorAll('select[data-hint-pad]').forEach(el => {
      el.addEventListener('change', () => {
        this._hintActions[el.dataset.hintPad].padKey = el.value;
        onEdit();
      });
    });

    props.innerHTML = `
      <h4>提示文案</h4>
      <div class="uie-prop-empty" style="line-height:1.7">
        占位符两种写法：<br>
        <code style="color:#8fc">{bag}</code> → 完整短语（含按/点击）<br>
        <code style="color:#8fc">{key:bag}</code> → 只要按键名<br><br>
        Android 控件名若本身带动作词（如"点击地面"），不会再叠加"点击"。<br><br>
        保存位置：<br><code style="color:#8aa">${this.configBase}InputHints.json</code>
      </div>
    `;
  }

  /** 渲染手柄绑定编辑界面 */
  _renderGamepadEditor() {
    const stage = this.container.querySelector('#uie-stage');
    const props = this.container.querySelector('#uie-props');
    if (!stage || !props) return;

    // 表格长列表，取消垂直居中
    const wrap = this.container.querySelector('.uie-stage-wrap');
    if (wrap) wrap.style.alignItems = 'flex-start';

    if (!this._gamepadMeta) {
      stage.innerHTML = '<div style="padding:40px;color:#ff8888;text-align:center;">Xbox360Profile 加载失败，手柄编辑器不可用</div>';
      props.innerHTML = '';
      return;
    }

    const { PadButton, PAD_BUTTON_LABELS, BINDABLE_ACTIONS, ACTION_LABELS, ATTACK_ACTION, NONE_ACTION } = this._gamepadMeta;

    // 舞台：手柄按键绑定列表（表格形式，每行一个按钮 + 下拉选择动作）
    stage.style.width = '600px';
    stage.style.height = 'auto';
    stage.style.minHeight = '400px';
    stage.style.overflow = 'auto';
    stage.style.padding = '20px';
    stage.style.display = 'block';

    const buttonIndices = Object.keys(PadButton).map(k => PadButton[k]).filter(v => typeof v === 'number');

    let html = `
      <h3 style="color:#8fc7ff;margin:0 0 16px">Xbox 360 手柄按键绑定</h3>
      <p style="color:#778;font-size:12px;margin-bottom:16px;">为每个手柄按钮选择对应的游戏动作。左摇杆固定为移动、右摇杆固定为瞄准，不可更改。</p>
      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="border-bottom:1px solid #2a3a5e;">
            <th style="text-align:left;padding:8px;color:#4CAF50;width:100px;">按钮</th>
            <th style="text-align:left;padding:8px;color:#4CAF50;">绑定动作</th>
            <th style="text-align:left;padding:8px;color:#4CAF50;width:100px;">默认</th>
          </tr>
        </thead>
        <tbody>
    `;

    for (const idx of buttonIndices) {
      if (idx === PadButton.GUIDE) continue; // Guide 键大多驱动不上报，不让用户绑
      const btnLabel = PAD_BUTTON_LABELS[idx] || `按钮${idx}`;
      const currentAction = this._gamepadBindings[idx] != null ? this._gamepadBindings[idx] : NONE_ACTION;
      const defaultAction = this._defaultGamepadBindings[idx] != null ? this._defaultGamepadBindings[idx] : NONE_ACTION;
      const defaultLabel = ACTION_LABELS[defaultAction] || (defaultAction === ATTACK_ACTION ? '攻击' : '—');

      // 按分组渲染 options
      const groups = {};
      for (const a of BINDABLE_ACTIONS) {
        if (!groups[a.group]) groups[a.group] = [];
        groups[a.group].push(a);
      }

      let options = '';
      for (const [groupName, actions] of Object.entries(groups)) {
        options += `<optgroup label="${groupName}">`;
        for (const a of actions) {
          const sel = a.value === currentAction ? 'selected' : '';
          options += `<option value="${a.value}" ${sel}>${a.label}</option>`;
        }
        options += '</optgroup>';
      }

      const isDefault = currentAction === defaultAction;
      const rowColor = isDefault ? '' : 'background:rgba(76,175,80,0.08);';

      html += `
        <tr style="border-bottom:1px solid #1a2540;${rowColor}">
          <td style="padding:6px 8px;font-weight:bold;color:#cfe3ff;">${btnLabel}</td>
          <td style="padding:6px 8px;">
            <select data-btn="${idx}" style="width:100%;background:#0a1020;color:#fff;border:1px solid #2a3a5e;padding:5px;border-radius:3px;">
              ${options}
            </select>
          </td>
          <td style="padding:6px 8px;color:#556;font-size:11px;">${defaultLabel}</td>
        </tr>
      `;
    }

    html += '</tbody></table>';
    stage.innerHTML = html;

    // 绑定下拉事件
    stage.querySelectorAll('select[data-btn]').forEach(sel => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.btn);
        this._gamepadBindings[idx] = sel.value;
        this._setStatus('已修改（未保存）');
      });
    });

    // 右侧属性面板：死区 + 扳机阈值
    props.innerHTML = `
      <h4 style="color:#4CAF50;">手柄参数</h4>
      <div class="uie-prop-row">
        <label style="width:80px;">摇杆死区</label>
        <input type="number" id="gp-deadzone" value="${this._gamepadDeadzone}" step="0.01" min="0" max="0.5" style="width:70px;background:#0a1020;border:1px solid #2a3a5e;color:#fff;padding:5px;border-radius:3px;">
      </div>
      <div class="uie-prop-empty" style="margin-bottom:8px;font-size:11px;">推荐 0.15~0.3，越大松手回归越灵敏</div>
      <div class="uie-prop-row">
        <label style="width:80px;">扳机阈值</label>
        <input type="number" id="gp-trigger" value="${this._gamepadTriggerThreshold}" step="0.05" min="0.1" max="0.9" style="width:70px;background:#0a1020;border:1px solid #2a3a5e;color:#fff;padding:5px;border-radius:3px;">
      </div>
      <div class="uie-prop-empty" style="margin-bottom:16px;font-size:11px;">LT/RT 超过此值视为按下</div>
      <div style="border-top:1px solid #2a3a5e;padding-top:12px;margin-top:12px;">
        <h4 style="color:#778;font-size:12px;">固定映射（不可更改）</h4>
        <p style="color:#556;font-size:11px;line-height:1.6;">
          左摇杆 → 移动（模拟量）<br>
          右摇杆 → 瞄准准星<br>
          十字键 → 方向移动（数字）
        </p>
      </div>
    `;

    const dzInput = props.querySelector('#gp-deadzone');
    const tgInput = props.querySelector('#gp-trigger');
    if (dzInput) dzInput.addEventListener('input', () => {
      const v = parseFloat(dzInput.value);
      if (!isNaN(v) && v >= 0 && v <= 0.5) this._gamepadDeadzone = v;
    });
    if (tgInput) tgInput.addEventListener('input', () => {
      const v = parseFloat(tgInput.value);
      if (!isNaN(v) && v >= 0.1 && v <= 0.9) this._gamepadTriggerThreshold = v;
    });
  }
}
export default UIEditor;
