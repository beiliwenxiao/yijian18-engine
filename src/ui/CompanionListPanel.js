/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-18
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

import { UIElement } from './UIElement.js';
import { COMPANION_STANCES } from '../systems/CompanionSquadSystem.js';
import { ARMY_FORMATIONS, resolveFormationCombat } from '../systems/UnitCombatModifiers.js';

/** 阵型条 UI 档位：过滤 uiHidden 阵型（三路纵队=任务专用，2026-12-12 用户裁定）；
 *  点击/hover 遍历的都是渲染登记的按钮表，任务仍可直接 setFormation('three_lanes')。 */
const UI_FORMATIONS = ARMY_FORMATIONS.filter(item => !item.uiHidden);

/** 亲卫网格默认列数（member-cell.columns 未配置时每行三个头像图标） */
const GRID_COLS = 3;
/** 每行亲卫数可选范围（面板编辑器下拉 1~10） */
const GRID_COLS_MIN = 1;
const GRID_COLS_MAX = 10;
/** 网格左右留白 / 列间距（设计像素） */
const GRID_PADDING = 7;
const GRID_GAP = 6;
/** 列数增多放不下时的格宽/格高下限（极端配置仍可看出列数） */
const GRID_CELL_MIN_WIDTH = 12;
const GRID_CELL_MIN_HEIGHT = 40;
/** 统计行高度（军衔/亲卫x/y/士气信息带，设计像素） */
const STATS_HEIGHT = 16;
/** 名字行高（网格格内） */
const NAME_ROW_HEIGHT = 13;
/** 血条高度（网格格内） */
const HP_BAR_HEIGHT = 4;
/** 命令条高度（五档按钮单排，设计像素） */
const COMMAND_HEIGHT = 26;
/** 阵型条高度（四阵型按钮单排，设计像素；注入军团系统时渲染） */
const FORMATION_HEIGHT = 22;
/** 倒地闪烁呼吸频率 */
const DOWNED_PULSE_SPEED = 0.12;

const STANCE_BG = '#233055';
const STANCE_BG_ACTIVE = '#4a3a1d';
const STANCE_BG_LOCKED = '#2a2a2a';
const STANCE_TEXT = '#b9c4dd';
const STANCE_TEXT_ACTIVE = '#f0d27a';
const STANCE_TEXT_LOCKED = '#777777';
const GOLD = '#c9a227';

/** 指挥面板部件结构版本：v2 起指令/阵型/士气/标签全部是独立部件，删除即隐藏。 */
export const COMPANION_PANEL_PART_SCHEMA = 2;
const COMMAND_BUTTON_GAP = 3;
const FORMATION_BUTTON_GAP = 3;

const COMMAND_BUTTON_STYLE = Object.freeze({
  fontSize: 11,
  color: STANCE_TEXT,
  bgColor: STANCE_BG,
  borderColor: '#3a4a7e',
  activeBgColor: STANCE_BG_ACTIVE,
  activeBorderColor: GOLD,
  activeTextColor: STANCE_TEXT_ACTIVE,
  lockedBgColor: STANCE_BG_LOCKED,
  lockedBorderColor: '#2a2a2a',
  lockedTextColor: STANCE_TEXT_LOCKED,
  cornerRadius: 4
});

const FORMATION_BUTTON_STYLE = Object.freeze({
  ...COMMAND_BUTTON_STYLE,
  fontSize: 10
});

const roundLayout = value => Math.round((Number(value) || 0) * 100) / 100;
const numberOr = (value, fallback) => {
  if (value == null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

function makeCommandButtonPart(stance, rect, template = null) {
  return {
    id: `command_${stance.key}`,
    role: 'command',
    type: 'command-button',
    label: `指令·${stance.label}`,
    x: roundLayout(rect.x),
    y: roundLayout(rect.y),
    width: roundLayout(rect.width),
    height: roundLayout(rect.height),
    command: stance.key,
    text: stance.label,
    fontSize: Number(template?.fontSize) || COMMAND_BUTTON_STYLE.fontSize,
    color: template?.color || template?.textColor || COMMAND_BUTTON_STYLE.color,
    bgColor: template?.bgColor || COMMAND_BUTTON_STYLE.bgColor,
    borderColor: template?.borderColor || COMMAND_BUTTON_STYLE.borderColor,
    activeBgColor: template?.activeBgColor || COMMAND_BUTTON_STYLE.activeBgColor,
    activeBorderColor: template?.activeBorderColor || COMMAND_BUTTON_STYLE.activeBorderColor,
    activeTextColor: template?.activeTextColor || COMMAND_BUTTON_STYLE.activeTextColor,
    lockedBgColor: template?.lockedBgColor || COMMAND_BUTTON_STYLE.lockedBgColor,
    lockedBorderColor: template?.lockedBorderColor || COMMAND_BUTTON_STYLE.lockedBorderColor,
    lockedTextColor: template?.lockedTextColor || COMMAND_BUTTON_STYLE.lockedTextColor,
    cornerRadius: Number(template?.cornerRadius) || COMMAND_BUTTON_STYLE.cornerRadius
  };
}

function makeFormationButtonPart(formation, rect, template = null) {
  return {
    id: `formation_${formation.key}`,
    role: 'formation',
    type: 'formation-button',
    label: `阵型·${formation.label}`,
    x: roundLayout(rect.x),
    y: roundLayout(rect.y),
    width: roundLayout(rect.width),
    height: roundLayout(rect.height),
    formation: formation.key,
    text: formation.label,
    fontSize: Number(template?.fontSize) || FORMATION_BUTTON_STYLE.fontSize,
    color: template?.color || FORMATION_BUTTON_STYLE.color,
    bgColor: template?.bgColor || FORMATION_BUTTON_STYLE.bgColor,
    borderColor: template?.borderColor || FORMATION_BUTTON_STYLE.borderColor,
    activeBgColor: template?.activeBgColor || FORMATION_BUTTON_STYLE.activeBgColor,
    activeBorderColor: template?.activeBorderColor || FORMATION_BUTTON_STYLE.activeBorderColor,
    activeTextColor: template?.activeTextColor || FORMATION_BUTTON_STYLE.activeTextColor,
    cornerRadius: Number(template?.cornerRadius) || FORMATION_BUTTON_STYLE.cornerRadius
  };
}

/**
 * 把 v1 指挥面板迁移成「每个可见元素都是独立部件」的 v2 结构。
 * 只在面板编辑器加载时调用并随保存落盘；v2 不再补缺失部件，因此用户删除后不会复活。
 * 迁移会保留旧配置的视觉位置：五档指令拆分原命令条、阵型条按旧公式派生，
 * 网格/滚动条 y 对齐旧运行时被阵型条让位后的实际位置。
 */
export function migrateCompanionPanelDefinition(panel, options = {}) {
  if (!panel || (panel.id != null && panel.id !== 'companionListPanel')
    || Number(panel.partSchemaVersion || 0) >= COMPANION_PANEL_PART_SCHEMA) return panel;
  const preserveLayout = options.preserveLayout === true;
  const parts = Array.isArray(panel.parts) ? panel.parts : [];
  panel.parts = parts;
  const partById = id => parts.find(part => part?.id === id) || null;
  const hasType = type => parts.some(part => part?.type === type);

  // 状态行：旧运行时取第一个 text 部件（通常 id=stats）。
  let stats = partById('stats') || parts.find(part => part?.role === 'stats')
    || parts.find(part => part.type === 'text'
      && part.id !== 'title' && part.role !== 'title'
      && String(part.text || '').trim() !== '指挥') || null;
  if (!stats) {
    stats = {
      id: 'stats', role: 'stats', type: 'text', label: '状态行', x: 44, y: 16, width: 120, height: 13,
      text: '兵力', fontSize: 12, fontWeight: 'bold', color: GOLD, align: 'left'
    };
    parts.push(stats);
  } else if (stats.id !== 'stats' && !partById('stats')) {
    stats.id = 'stats';
    if (!stats.label) stats.label = '状态行';
  }
  stats.role = 'stats';

  // 面板标题：复用用户已经手工添加的「指挥」文本；没有则补一个并给状态行让位。
  let title = partById('title') || parts.find(part => part?.role === 'title')
    || parts.find(part => part.type === 'text' && part !== stats && String(part.text || '').trim() === '指挥')
    || null;
  if (!title) {
    const sx = numberOr(stats.x, 6);
    const sy = numberOr(stats.y, 36);
    const sh = numberOr(stats.height, 16);
    const placeBeforeStats = sx >= 39;
    title = {
      id: 'title', role: 'title', type: 'text', label: '面板标题',
      x: roundLayout(placeBeforeStats ? sx - 39 : sx), y: sy, width: 34, height: sh,
      text: '指挥', fontSize: Number(stats.fontSize) || 12,
      fontWeight: 'bold', color: '#f0d27a', align: 'left'
    };
    if (!placeBeforeStats) {
      stats.x = roundLayout(sx + 34);
      stats.width = Math.max(40, numberOr(stats.width, 160) - 34);
    }
    parts.push(title);
  } else if (title.id !== 'title' && !partById('title')) {
    title.id = 'title';
    if (!title.label || title.label === '文本') title.label = '面板标题';
  }
  title.role = 'title';

  // 五档指令：原 commandBar 是均分容器，拆成五个绝对坐标按钮。
  const commandBar = partById('commandBar');
  const hasAnyCommand = parts.some(part => part?.type === 'command-button');
  const commandIndex = commandBar ? parts.indexOf(commandBar) : -1;
  const fallbackCommandY = Math.max(4, ...parts
    .filter(part => ['text', 'morale', 'former-tab', 'closeButton'].includes(part?.type)
      || part?.id === 'closeButton')
    .map(part => numberOr(part.y, 0) + numberOr(part.height, 0) + 8));
  const barX = numberOr(commandBar?.x, 9);
  const barY = numberOr(commandBar?.y, fallbackCommandY);
  const barWidth = numberOr(commandBar?.width, Math.max(120, numberOr(panel.width, 390) - 108)) || 282;
  const barHeight = numberOr(commandBar?.height, 35) || 35;
  const commandWidth = (barWidth - COMMAND_BUTTON_GAP * (COMPANION_STANCES.length - 1))
    / COMPANION_STANCES.length;
  const generatedCommands = [];
  const existingCommand = parts.find(part => part?.type === 'command-button') || null;
  COMPANION_STANCES.forEach((stance, index) => {
    const id = `command_${stance.key}`;
    if (parts.some(part => (part?.type === 'command-button' || part?.role === 'command')
      && (part.command === stance.key || part.id === id))) return;
    const existingIndex = COMPANION_STANCES.findIndex(item => item.key === existingCommand?.command);
    const templateWidth = numberOr(existingCommand?.width, Math.floor(commandWidth));
    const button = makeCommandButtonPart(stance, preserveLayout && existingCommand && existingIndex >= 0 ? {
      x: numberOr(existingCommand.x, barX) + (index - existingIndex) * (templateWidth + COMMAND_BUTTON_GAP),
      y: numberOr(existingCommand.y, barY),
      width: templateWidth,
      height: numberOr(existingCommand.height, barHeight)
    } : {
      x: barX + index * (commandWidth + COMMAND_BUTTON_GAP),
      y: barY,
      width: Math.floor(commandWidth),
      height: barHeight
    }, preserveLayout && existingCommand ? existingCommand : commandBar);
    if (commandBar?.editorHidden === true) button.editorHidden = true;
    if (commandBar?.editorLocked === true) button.editorLocked = true;
    generatedCommands.push(button);
  });
  // 容器只在没有任何独立指令按钮时移除；补件时保留它也没有运行时消费者，统一清理。
  if (commandBar) parts.splice(commandIndex, 1);
  if (generatedCommands.length > 0 && !hasAnyCommand) {
    const insertAt = commandIndex >= 0 ? Math.min(commandIndex, parts.length) : parts.length;
    parts.splice(insertAt, 0, ...generatedCommands);
  } else if (generatedCommands.length > 0) {
    parts.push(...generatedCommands);
  }

  // 七档阵型：旧运行时从命令条矩形派生；迁移后每个按钮独立。
  const formationY = barY + barHeight + 2;
  const formationHeight = 22;
  const formationWidth = (barWidth - FORMATION_BUTTON_GAP * (UI_FORMATIONS.length - 1))
    / UI_FORMATIONS.length;
  const generatedFormations = [];
  const existingFormation = parts.find(part => part?.type === 'formation-button') || null;
  const existingFormationIndex = UI_FORMATIONS.findIndex(item => item.key === existingFormation?.formation);
  const templateFormationWidth = numberOr(existingFormation?.width, Math.floor(formationWidth));
  UI_FORMATIONS.forEach((formation, index) => {
    const id = `formation_${formation.key}`;
    if (parts.some(part => (part?.type === 'formation-button' || part?.role === 'formation')
      && (part.formation === formation.key || part.id === id))) return;
    const useTemplate = preserveLayout && existingFormation && existingFormationIndex >= 0;
    const button = makeFormationButtonPart(formation, useTemplate ? {
      x: numberOr(existingFormation.x, barX)
        + (index - existingFormationIndex) * (templateFormationWidth + FORMATION_BUTTON_GAP),
      y: numberOr(existingFormation.y, formationY),
      width: templateFormationWidth,
      height: numberOr(existingFormation.height, formationHeight)
    } : {
      x: barX + index * (formationWidth + FORMATION_BUTTON_GAP),
      y: formationY,
      width: Math.floor(formationWidth),
      height: formationHeight
    }, useTemplate ? existingFormation : commandBar);
    if (commandBar?.editorHidden === true) button.editorHidden = true;
    if (commandBar?.editorLocked === true) button.editorLocked = true;
    generatedFormations.push(button);
  });
  parts.push(...generatedFormations);

  // 关闭按钮与「曾经拥有」标签。
  const close = partById('closeButton') || parts.find(part => part?.role === 'closeButton') || null;
  if (close) close.role = 'closeButton';
  if (!close) {
    const panelWidth = numberOr(panel.width, 390);
    const newClose = {
      id: 'closeButton', role: 'closeButton', type: 'button', label: '关闭按钮',
      x: Math.max(4, panelWidth - 41), y: 6, width: 30, height: 30, text: '✕', fontSize: 12,
      color: '#ffe9e9', bgColor: 'rgba(120, 40, 40, 0.85)', borderColor: 'rgba(196, 154, 82, 0.8)'
    };
    parts.push(newClose);
  }
  const closeX = numberOr(close?.x, Math.max(4, numberOr(panel.width, 390) - 41));
  const closeY = numberOr(close?.y, 6);
  const closeHeight = Number(close?.height) || 30;
  const formerWidth = 64;
  const formerHeight = 22;
  if (!partById('formerTab') && !hasType('former-tab')) {
    const former = {
      id: 'formerTab', role: 'former-tab', type: 'former-tab', label: '曾经拥有标签',
      x: roundLayout(closeX - formerWidth - 6),
      y: roundLayout(closeY + Math.max(0, (closeHeight - formerHeight) / 2)),
      width: formerWidth, height: formerHeight, text: '曾经拥有',
      fontSize: 11, color: STANCE_TEXT, bgColor: STANCE_BG, borderColor: '#3a4a7e',
      activeBgColor: STANCE_BG_ACTIVE, activeBorderColor: GOLD,
      activeTextColor: STANCE_TEXT_ACTIVE, cornerRadius: 4
    };
    if (close?.editorHidden === true) former.editorHidden = true;
    if (close?.editorLocked === true) former.editorLocked = true;
    parts.push(former);
  }

  // 士气：右对齐到「曾经拥有」标签左侧；没有标签时避开关闭钮。
  if (!partById('morale') && !hasType('morale')) {
    const former = partById('formerTab') || parts.find(part => part.type === 'former-tab');
    const moraleRight = former ? Number(former.x) : closeX - 6;
    const moraleY = Number(stats.y) || 16;
    const moraleHeight = Number(stats.height) || 13;
    const moraleWidth = 70;
    parts.push({
      id: 'morale', role: 'morale', type: 'morale', label: '士气值',
      x: roundLayout(moraleRight - 6 - moraleWidth), y: moraleY,
      width: moraleWidth, height: moraleHeight, text: '士气',
      fontSize: 11, color: '#9aa7c2', lockedColor: '#e0a53c', align: 'right'
    });
  }

  // 首次迁移把旧运行时被阵型条下推的网格顶固化；主动补件时不覆盖用户已有坐标。
  if (!preserveLayout) {
    const memberCell = partById('member-cell') || parts.find(part => part.type === 'member-cell');
    const gridTop = Math.max(numberOr(memberCell?.y, 93), formationY + formationHeight + 4);
    if (memberCell) memberCell.y = roundLayout(gridTop);
    const scrollbar = partById('scrollbar') || parts.find(part => part.type === 'scrollbar');
    if (scrollbar) {
      scrollbar.y = roundLayout(gridTop);
      scrollbar.height = Math.max(40, numberOr(panel.height, 442) - gridTop - 2);
    }
  }

  // 成员格/滚动条：首次迁移缺失时补齐；主动“补齐缺失部件”时也只加不改。
  if (!(partById('memberCell') || parts.some(part => part?.type === 'member-cell'))) {
    const top = preserveLayout
      ? Math.max(numberOr(panel.height, 442) * 0.22, formationY + formationHeight + 4)
      : Math.max(93, formationY + formationHeight + 4);
    parts.push({
      id: 'memberCell', role: 'member-cell', type: 'member-cell', label: '亲卫格',
      x: 11, y: roundLayout(top), width: 50, height: 66, columns: 5,
      bgColor: 'rgba(26, 47, 85, 0.6)', borderColor: 'rgba(196, 154, 82, 0.45)',
      selectedBgColor: 'rgba(74, 58, 29, 0.9)', selectedBorderColor: '#ffe785'
    });
  }
  if (!(partById('scrollbar') || parts.some(part => part?.type === 'scrollbar'))) {
    const panelHeight = numberOr(panel.height, 442);
    const top = preserveLayout ? Math.max(93, formationY + formationHeight + 4) : gridTopFallback(panel, formationY, formationHeight);
    parts.push({
      id: 'scrollbar', role: 'scrollbar', type: 'scrollbar', label: '滚动条',
      x: Math.max(20, numberOr(panel.width, 390) - 99), y: roundLayout(top),
      width: 10, height: Math.max(40, panelHeight - top - 2),
      trackColor: 'rgba(26, 47, 85, 0.6)', thumbColor: 'rgba(201, 162, 39, 0.55)'
    });
  }

  panel.partSchemaVersion = COMPANION_PANEL_PART_SCHEMA;
  return panel;
}

function gridTopFallback(panel, formationY, formationHeight) {
  const existing = (Array.isArray(panel.parts) ? panel.parts : [])
    .find(part => part?.type === 'member-cell');
  return Math.max(numberOr(existing?.y, 93), formationY + formationHeight + 4);
}

/** 指挥面板默认设计（390×442，与当前策划调整后的布局同构）。 */
export function createCompanionPanelDefaultDefinition() {
  return migrateCompanionPanelDefinition({
    id: 'companionListPanel',
    name: '指挥面板',
    width: 390,
    height: 442,
    backgroundColor: 'rgba(0, 0, 0, 0.88)',
    borderColor: '#c49a52',
    borderWidth: 2,
    parts: [
      { id: 'title', type: 'text', label: '面板标题', x: 15, y: 15, width: 34, height: 16, text: '指挥', fontSize: 14, color: '#ffffff', align: 'left', fontWeight: 'normal' },
      { id: 'stats', type: 'text', label: '状态行', x: 54, y: 16, width: 102, height: 13, text: '兵力', fontSize: 14, fontWeight: 'bold', color: GOLD, align: 'left' },
      { id: 'commandBar', type: 'panel', label: '命令条（五档指令）', x: 9, y: 48, width: 282, height: 35, bgColor: '#1a2f55', borderColor: '#3a4a7e' },
      { id: 'memberCell', type: 'member-cell', label: '亲卫格', x: 11, y: 93, width: 50, height: 66, columns: 5, bgColor: 'rgba(26, 47, 85, 0.6)', borderColor: 'rgba(196, 154, 82, 0.45)', selectedBgColor: 'rgba(74, 58, 29, 0.9)', selectedBorderColor: '#ffe785' },
      { id: 'closeButton', type: 'button', label: '关闭按钮', x: 349, y: 6, width: 30, height: 30, text: '✕', fontSize: 12, color: '#ffe9e9', bgColor: 'rgba(120, 40, 40, 0.85)', borderColor: 'rgba(196, 154, 82, 0.8)' },
      { id: 'scrollbar', type: 'scrollbar', label: '滚动条', x: 291, y: 93, width: 10, height: 347, trackColor: 'rgba(26, 47, 85, 0.6)', thumbColor: 'rgba(201, 162, 39, 0.55)' }
    ]
  });
}

/**
 * 军团指挥条面板（CompanionListPanel：指挥条 + 状态行 + 将领层）
 * - 命令条：五档指令按钮（跟随/进攻/防守/冲锋/撤退，全员一档——点击 = system.setStance，
 *   由 SceneCompanionSquadFlow 整军应用；PC 1-5 快捷键由其接线）；注入 CompanionSquadSystem 时渲染。
 * - 阵型条：八阵型站位按钮（方阵/横阵/锋矢/鹤翼/鱼鳞/圆阵/雁行/三路纵队，2026-12-08——点击 = system.setFormation，
 *   由 SceneCompanionSquadFlow 转发 ArmyCommandSystem：切阵即整队变形走向新阵位 + 战斗加成）；
 *   矩形派生自 commandBar 部件（同宽紧随其下），无独立部件定义。
 * - 状态行：军衔 + 兵力 总兵力/可统兵（在册 + 后备 / (统率+官职)×50）+ 士气。
 * - 将领层：将领头像格列表（本期张角一人，结构按将领列表预留）；点击将领 = onSelect
 *   （背包左区随之显示该将领的装备/属性）；点空白 = 取消选中。
 *
 * 数据来源：
 * - 将领实体 getCompanionEntities（scene.getLegionGenerals），玩家 getPlayer（当前操控实体也是将领）；
 * - 军团状态 system（CompanionSquadSystem：五档/士气/军衔/容量），可选；
 * - 军团存活/统兵上限 getCompanionStats（{count, capacity, alive}）；
 * - 选中状态唯一事实源 getSelected/onSelect（BackpackPanel.selectedCompanionEntity）。
 *
 * 可见性由 SceneCompanionSquadFlow 统一驱动（有军团时显示 / 指挥条按钮手动开关；与背包解绑）。
 * 观感由面板编辑器「亲卫列表」面板管理（PanelLayout.companionListPanel，
 * applyPanelDefinition 消费 commandBar/stats/member-cell/scrollbar/closeButton 部件；
 * 无定义时走内置默认）。
 */
export class CompanionListPanel extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 20,
      y: options.y || 20,
      width: options.width || 132,
      height: options.height || 520,
      visible: options.visible || false,
      // 弹窗层：与背包（250）同档，略低保证背包浮层（物品菜单）在上
      zIndex: options.zIndex || 249,
      draggable: true,
      panelId: 'companionList',
      titleBarHeight: 30
    });

    this.backgroundColor = options.backgroundColor || 'rgba(0, 0, 0, 0.88)';
    this.borderColor = options.borderColor || '#c49a52';
    this.borderWidth = options.borderWidth || 2;

    /** 名册：unitIds → 实体仓库 */
    this._companionProvider = typeof options.getCompanionEntities === 'function'
      ? options.getCompanionEntities
      : null;
    this._getPlayer = typeof options.getPlayer === 'function' ? options.getPlayer : null;
    /** 军团状态（CompanionSquadSystem：五档/士气/军衔/容量/成员状态）；缺席 = 隐藏命令条 */
    this.system = options.system || null;
    /** 亲卫总数/上限（CompanionSquadSystem 缺席场景的兜底口径） */
    this._getCompanionStats = typeof options.getCompanionStats === 'function'
      ? options.getCompanionStats
      : null;
    /** 选中状态唯一事实源（BackpackPanel.selectedCompanionEntity） */
    this._getSelected = typeof options.getSelected === 'function' ? options.getSelected : null;
    // 选中回写（scene → backpackPanel.selectCompanion）
    // 将领格点击=切换操控该将领（2026-12-10 用户裁定）：回调返回 true 表示已切换
    // （面板保持打开，装备展示随操控切换）；返回 false 回落选中查看装备语义。
    this._onControlGeneral = options.onControlGeneral || null;
    this._onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;
    /** 资产管理器读取回调（成员头像 avatarImageId → Manifest 懒解析图片） */
    this._getAssetManager = typeof options.getAssetManager === 'function'
      ? options.getAssetManager
      : null;
    /** 关闭按钮回调（场景流借此记录手动收起，自动显示不抢回） */
    this._onClose = typeof options.onClose === 'function' ? options.onClose : null;
    /**
     * 「曾经拥有」标签（右上角）：用过但已离开或已故的将领。他们是数据记录而不是实体
     * （记录：{key, name, title, reason:'deceased'|'left', story, avatarImageId}）。
     * 缺省不注入 = 标签不显示，行为与此前一致。
     */
    this._getFormerGenerals = typeof options.getFormerGenerals === 'function'
      ? options.getFormerGenerals
      : null;
    /** 「曾经拥有」选中状态读取：(record|null)（事实源在 BackpackPanel.selectedFormerGeneral） */
    this._getSelectedFormer = typeof options.getSelectedFormerGeneral === 'function'
      ? options.getSelectedFormerGeneral
      : null;
    /** 「曾经拥有」选中回写：(record|null) => void */
    this._onSelectFormer = typeof options.onSelectFormerGeneral === 'function'
      ? options.onSelectFormerGeneral
      : null;
    /** 当前标签：'current' 现任（缺省）| 'former' 曾经拥有 */
    this._tab = 'current';
    /** 曾经拥有列表的网格替身（无组件，只有名字与头像） */
    this._formerEntries = [];
    /** 每帧记录的标签命中矩形（面板绝对坐标） */
    this._formerTabRect = null;

    this._player = null;
    this._companions = [];
    this._companionStats = null;
    this._cells = [];
    this._commandButtons = [];
    this._formationButtons = [];
    /** 阵型按钮 hover（提示框数据源；handleMouseMove 记录，render 尾部绘制） */
    this._formationHovered = null;
    this._hovered = null;
    /** 关闭按钮 hover（参考背包面板同款） */
    this._closeHovered = false;
    /** 滚动单位 = 网格行（一行三格） */
    this._scroll = 0;
    /** 倒地闪烁呼吸相位 */
    this._pulse = 0;
    /** 面板编辑器定义（PanelLayout.companionListPanel）；null = 内置默认观感 */
    this._panelDefinition = null;
  }

  /**
   * 应用面板编辑器定义（PanelLayout.companionListPanel）。
   * 面板级字段（backgroundColor/borderColor/borderWidth）直接套用外框观感；
   * 外框宽度随定义生效（面板编辑器所见 = 游戏内所得；位置仍由布局流跟随背包驱动），
   * 高度由布局流对齐背包面板（_syncCompanionListHeight），部件按设计坐标等比映射。
   * 部件按 type/id 消费（部件设计坐标 → 实际面板等比映射，配置即游戏内所见）：
   * - commandBar   = 命令条（五档指令按钮行，x/y/width/height + 底色）
   * - text         = 状态行（「军衔/亲卫 x/y/士气」文本前缀/颜色/字号/位置，y 为面板内绝对坐标）
   * - member-cell  = 亲卫格（x/y/宽高/配色 + columns 每行亲卫数 1~10，网格按此平铺到容量）
   * - scrollbar    = 滚动条（x/宽/轨道色/滑块色）
   * - closeButton  = 关闭按钮（参考背包面板同款）
   * 部件缺失或无定义时对应项走内置默认。
   * @param {Object|null} def - { width, height, backgroundColor, borderColor, borderWidth, parts[] }
   */
  applyPanelDefinition(def) {
    this._panelDefinition = def && typeof def === 'object' ? def : null;
    // 旧 JSON 在运行时使用迁移副本，不改写 loader 持有的原始配置（热重载比较仍以磁盘为准）。
    if (this._panelDefinition && !this._hasIndependentPartLayout()) {
      this._panelDefinition = migrateCompanionPanelDefinition(
        JSON.parse(JSON.stringify(this._panelDefinition)));
    }
    if (this._panelDefinition) {
      this.backgroundColor = this._panelDefinition.backgroundColor ?? this.backgroundColor;
      this.borderColor = this._panelDefinition.borderColor ?? this.borderColor;
      this.borderWidth = this._panelDefinition.borderWidth ?? this.borderWidth;
      // 外框宽度跟随面板编辑器定义（多列布局需要更宽面板时所见即所得）
      if (Number(this._panelDefinition.width) > 0) this.width = Number(this._panelDefinition.width);
    }
  }

  /**
   * 设计坐标 → 实际内容框的等比映射（与背包同规则：取最小比例 + 居中留白）。
   * 外框来自 UI 编辑器百分比；窗口/画布比例与外框比例不一致时只等比缩放，不横向/纵向压缩。
   * @returns {{scale:number, offsetX:number, offsetY:number, width:number, height:number}}
   */
  _panelFrame() {
    const def = this._panelDefinition;
    const designWidth = Number(def?.width);
    const designHeight = Number(def?.height);
    if (!(designWidth > 0) || !(designHeight > 0)) {
      return { scale: 1, offsetX: 0, offsetY: 0, width: this.width, height: this.height };
    }
    // 等比映射只缩不放（2026-12-07 用户裁定）：外框大于面板设计尺寸时保持原始大小
    const scale = Math.min(1, this.width / designWidth, this.height / designHeight) || 1;
    const width = Math.round(designWidth * scale);
    const height = Math.round(designHeight * scale);
    return {
      scale,
      offsetX: Math.round((this.width - width) / 2),
      offsetY: Math.round((this.height - height) / 2),
      width,
      height
    };
  }

  /** 命中判定按内容框（等比缩放后的实际面板），外框多出的居中留白不算面板。 */
  containsPoint(x, y) {
    const frame = this._panelFrame();
    const fx = this.x + frame.offsetX;
    const fy = this.y + frame.offsetY;
    return x >= fx && x <= fx + frame.width && y >= fy && y <= fy + frame.height;
  }

  _parts() {
    return Array.isArray(this._panelDefinition?.parts) ? this._panelDefinition.parts : [];
  }

  /** v2：每个指令/阵型/文本/标签都是独立部件；缺失即删除，不再由容器派生。 */
  _hasIndependentPartLayout() {
    return Number(this._panelDefinition?.partSchemaVersion || 0) >= COMPANION_PANEL_PART_SCHEMA;
  }

  _findPart(type) {
    return this._parts().find(item => item?.type === type) || null;
  }

  _findPartById(id) {
    return this._parts().find(item => item?.id === id) || null;
  }

  /** 状态行专用文本；v2 只认 stats，避免删除后把标题/其他文案误当兵力行。 */
  _statsPart() {
    const exact = this._parts().find(part => part?.type === 'text'
      && (part.id === 'stats' || part.role === 'stats')) || null;
    if (exact) return exact;
    if (this._hasIndependentPartLayout()) return null;
    return this._parts().find(part => part?.type === 'text') || null;
  }

  /** 设计坐标矩形 → 面板绝对坐标（含等比缩放与居中偏移）。 */
  _partAbsoluteRect(part, fallback = null) {
    if (!part) return fallback;
    const frame = this._panelFrame();
    return {
      x: this.x + frame.offsetX + numberOr(part.x, 0) * frame.scale,
      y: this.y + frame.offsetY + numberOr(part.y, 0) * frame.scale,
      width: Math.max(2, numberOr(part.width, 40) * frame.scale),
      height: Math.max(2, numberOr(part.height, 22) * frame.scale),
      part
    };
  }

  /** 文本对齐：left/center/right，超出宽度不强制裁剪（保持 Canvas 原生文本行为）。 */
  _fillPartText(ctx, text, rect, part, centerY) {
    const align = part?.align || 'left';
    ctx.textAlign = align;
    const tx = align === 'center'
      ? rect.x + rect.width / 2
      : align === 'right' ? rect.x + rect.width : rect.x;
    ctx.fillText(String(text ?? ''), tx, centerY);
    ctx.textAlign = 'left';
  }

  /** 普通 text 部件：stats 与 title 之外的自定义文案也在此实际绘制。 */
  _drawStaticTexts(ctx) {
    const stats = this._statsPart();
    const frame = this._panelFrame();
    for (const part of this._parts()) {
      if (part?.type !== 'text' || part === stats || part.id === 'stats') continue;
      const rect = this._partAbsoluteRect(part);
      const fontSize = Math.max(8, Math.round(numberOr(part.fontSize, 14) * frame.scale));
      ctx.save();
      ctx.font = `${part.fontWeight || 'normal'} ${fontSize}px Arial`;
      ctx.fillStyle = part.color || '#ffffff';
      ctx.textBaseline = 'top';
      this._fillPartText(ctx, part.text || '', rect, part, rect.y);
      ctx.restore();
    }
  }

  _drawMorale(ctx, snapshot) {
    const part = this._moralePart();
    // v2 删除 = 隐藏；旧配置没有部件时保留右上角默认。
    if (!part && this._hasIndependentPartLayout()) return;
    const frame = this._panelFrame();
    let rect;
    if (part) {
      rect = this._partAbsoluteRect(part);
    } else {
      const status = this._statusRowRect();
      const close = this._closeButtonRect();
      const right = close
        ? close.x - 6
        : frame.offsetX + frame.width - 8;
      rect = {
        x: this.x + right - 90,
        y: status.y,
        width: 90,
        height: status.height,
        part: null
      };
    }
    const locked = snapshot.moraleLocked === true;
    const color = locked
      ? (part?.lockedColor || '#e0a53c')
      : (part?.color || '#9aa7c2');
    const fontSize = Math.max(8, Math.round(numberOr(part?.fontSize, 11) * frame.scale));
    ctx.save();
    ctx.font = `${part?.fontWeight || 'normal'} ${fontSize}px Arial`;
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    const prefix = part?.text != null ? String(part.text) : '士气';
    this._fillPartText(ctx, `${prefix} ${Math.round(snapshot.morale)}`, rect, part || { align: 'right' },
      rect.y + rect.height / 2 + 0.5);
    ctx.restore();
  }

  /**
   * 旧版命令条矩形（仅无 partSchemaVersion 的配置/无定义时使用）。
   * 坐标为面板绝对系；v2 的五档指令直接读各自部件，不再使用此容器。
   */
  _commandBarRect() {
    const part = this._findPartById('commandBar');
    const frame = this._panelFrame();
    if (part) {
      return {
        x: this.x + frame.offsetX + numberOr(part.x, 4) * frame.scale,
        y: this.y + frame.offsetY + numberOr(part.y, 4) * frame.scale,
        width: Math.max(40, numberOr(part.width, 182) * frame.scale),
        height: Math.max(14, numberOr(part.height, COMMAND_HEIGHT) * frame.scale),
        part
      };
    }
    const closeRect = this._closeButtonRect();
    return {
      x: this.x + frame.offsetX + 4,
      y: this.y + frame.offsetY + 4,
      width: Math.max(40, frame.width - 8 - (closeRect?.width || 0) - 6),
      height: Math.max(14, COMMAND_HEIGHT * frame.scale),
      part: null
    };
  }

  /** 五档指令的独立命中/绘制矩形；v2 全部删除后返回空表。 */
  _commandButtonRects() {
    const independent = this._parts().filter(part => part?.type === 'command-button');
    if (independent.length > 0) {
      return independent.map(part => ({
        key: part.command || part.id.replace(/^command_/, ''),
        label: part.text ?? COMPANION_STANCES.find(item => item.key === part.command)?.label ?? '',
        ...this._partAbsoluteRect(part)
      }));
    }
    if (this._hasIndependentPartLayout()) return [];
    const bar = this._commandBarRect();
    const buttonWidth = (bar.width - COMMAND_BUTTON_GAP * (COMPANION_STANCES.length - 1))
      / COMPANION_STANCES.length;
    return COMPANION_STANCES.map((stance, index) => ({
      key: stance.key,
      label: stance.label,
      x: bar.x + index * (buttonWidth + COMMAND_BUTTON_GAP),
      y: bar.y,
      width: Math.floor(buttonWidth),
      height: bar.height,
      part: bar.part
    }));
  }

  /** 七档阵型的独立命中/绘制矩形；旧配置从命令条派生。 */
  _formationButtonRects() {
    const independent = this._parts().filter(part => part?.type === 'formation-button');
    if (independent.length > 0) {
      return independent.map(part => ({
        key: part.formation || part.id.replace(/^formation_/, ''),
        label: part.text ?? UI_FORMATIONS.find(item => item.key === part.formation)?.label ?? '',
        ...this._partAbsoluteRect(part)
      }));
    }
    if (this._hasIndependentPartLayout()) return [];
    const bar = this._commandBarRect();
    const y = bar.y + bar.height + 2;
    const height = Math.max(14, FORMATION_HEIGHT * this._panelFrame().scale);
    const buttonWidth = (bar.width - FORMATION_BUTTON_GAP * (UI_FORMATIONS.length - 1))
      / UI_FORMATIONS.length;
    return UI_FORMATIONS.map((formation, index) => ({
      key: formation.key,
      label: formation.label,
      x: bar.x + index * (buttonWidth + FORMATION_BUTTON_GAP),
      y,
      width: Math.floor(buttonWidth),
      height,
      part: bar.part
    }));
  }

  /** 状态行样式（x/y 为相对内容框坐标映射）；部件删除后返回 null。 */
  _statsStyle() {
    const part = this._statsPart();
    if (!part) {
      // 完全没有 PanelLayout 定义时保留内置默认；v2 中删除 stats 则返回 null（隐藏）。
      if (this._panelDefinition) return null;
      const frame = this._panelFrame();
      const status = this._statusRowRect();
      return {
        text: '兵力', color: GOLD, fontSize: Math.max(8, Math.round(12 * frame.scale)),
        fontWeight: 'bold', align: 'left', width: 140 * frame.scale,
        x: frame.offsetX + 8 * frame.scale, y: status.y - this.y
      };
    }
    const frame = this._panelFrame();
    return {
      text: String(part.text ?? '兵力'),
      color: part.color || GOLD,
      fontSize: Math.max(8, Math.round(numberOr(part.fontSize, 12) * frame.scale)),
      fontWeight: part.fontWeight || 'bold',
      align: part.align || 'left',
      width: Math.max(1, numberOr(part.width, 120) * frame.scale),
      x: frame.offsetX + numberOr(part.x, 8) * frame.scale,
      y: frame.offsetY + numberOr(part.y, 5) * frame.scale
    };
  }

  /** 状态行矩形（仅用于标题拖动区；不再反向决定网格位置）。 */
  _statusRowRect() {
    const part = this._statsPart();
    const frame = this._panelFrame();
    if (part) {
      return {
        y: this.y + frame.offsetY + numberOr(part.y, 5) * frame.scale,
        height: Math.max(STATS_HEIGHT, numberOr(part.height, STATS_HEIGHT) * frame.scale)
      };
    }
    if (!this._hasIndependentPartLayout()) {
      const commandBar = this._commandBarRect();
      const barsBelow = commandBar.height + 2 + (this.system ? FORMATION_HEIGHT + 2 : 0);
      return { y: commandBar.y + barsBelow, height: STATS_HEIGHT };
    }
    return { y: this.y + frame.offsetY + 4 * frame.scale, height: STATS_HEIGHT };
  }

  /** 旧版阵型条整体矩形（仅旧配置的网格让位计算使用）。 */
  _formationBarRect() {
    const buttons = this._formationButtonRects();
    if (buttons.length > 0) {
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      return {
        x: first.x,
        y: first.y,
        width: last.x + last.width - first.x,
        height: Math.max(...buttons.map(button => button.height)),
        part: first.part || null
      };
    }
    const bar = this._commandBarRect();
    return {
      x: bar.x,
      y: bar.y + bar.height + 2,
      width: bar.width,
      height: Math.max(14, FORMATION_HEIGHT * this._panelFrame().scale),
      part: bar.part
    };
  }

  /** 亲卫格配色；无定义返回 null = 内置默认。 */
  _cellStyle() {
    const part = this._findPart('member-cell');
    if (!part) return null;
    return {
      bgColor: part.bgColor || 'rgba(26, 47, 85, 0.6)',
      borderColor: part.borderColor || 'rgba(196, 154, 82, 0.45)',
      selectedBgColor: part.selectedBgColor || 'rgba(74, 58, 29, 0.9)',
      selectedBorderColor: part.selectedBorderColor || '#ffe785',
      emptyBgColor: part.emptyBgColor || 'rgba(26, 47, 85, 0.45)'
    };
  }

  /** 滚动条样式（x/y/宽/高/轨道色/滑块色）；无定义返回 null = 内置默认。 */
  _scrollbarStyle() {
    const part = this._findPart('scrollbar');
    if (!part) return null;
    const frame = this._panelFrame();
    return {
      x: Number.isFinite(Number(part.x)) ? frame.offsetX + numberOr(part.x, 0) * frame.scale : null,
      y: Number.isFinite(Number(part.y)) ? frame.offsetY + numberOr(part.y, 0) * frame.scale : null,
      width: Math.max(3, Math.round(numberOr(part.width, 5) * frame.scale)),
      height: Number.isFinite(Number(part.height)) ? Math.max(8, numberOr(part.height, 220) * frame.scale) : null,
      trackColor: part.trackColor || 'rgba(26, 47, 85, 0.6)',
      thumbColor: part.thumbColor || 'rgba(201, 162, 39, 0.55)'
    };
  }

  /** 士气部件；v2 删除后不画，旧配置返回 null 走右上角默认。 */
  _moralePart() {
    return this._findPartById('morale') || this._findPart('morale')
      || this._parts().find(part => part?.role === 'morale') || null;
  }

  /**
   * 关闭按钮矩形（相对面板；closeButton 部件优先，缺省右上角缺省位）。
   * 参考 BackpackPanel 同款（PanelLayout closeButton 部件 / 右上角缺省）。
   */
  _closeButtonRect() {
    const part = this._findPartById('closeButton')
      || this._parts().find(item => item?.role === 'closeButton') || null;
    const frame = this._panelFrame();
    if (part) {
      return {
        x: frame.offsetX + numberOr(part.x, 0) * frame.scale,
        y: frame.offsetY + numberOr(part.y, 0) * frame.scale,
        width: Math.max(14, numberOr(part.width, 22) * frame.scale),
        height: Math.max(14, numberOr(part.height, 22) * frame.scale),
        part
      };
    }
    // v2 删除关闭按钮 = 隐藏，不再回退到右上角内置按钮。
    if (this._hasIndependentPartLayout()) return null;
    return {
      x: frame.offsetX + frame.width - 28,
      y: frame.offsetY + 5,
      width: 22,
      height: 22,
      part: null
    };
  }

  /** 关闭按钮命中检测（面板绝对坐标）。 */
  _isCloseButtonHit(x, y) {
    const rect = this._closeButtonRect();
    if (!rect) return false;
    const px = this.x + rect.x;
    const py = this.y + rect.y;
    return x >= px && x <= px + rect.width && y >= py && y <= py + rect.height;
  }

  /**
   * 标题拖动区覆写（2026-12-01 面板拖动）：本面板没有标题文字，缺省的「顶部 30px」
   * 落在内容框上方的居中留白里——玩家自然会去抓的「军衔/兵力」状态行反而不在拖动区。
   * 可抓区域 = 内容框顶部到状态行下沿（整宽，关闭按钮除外）；命令条五档按钮在状态行之下。
   */
  getTitleBarRect() {
    const frame = this._panelFrame();
    const status = this._statusRowRect();
    const close = this._closeButtonRect();
    const top = this.y + frame.offsetY;
    const right = close ? this.x + close.x : this.x + frame.offsetX + frame.width;
    return {
      x: this.x + frame.offsetX,
      y: top,
      width: Math.max(0, right - (this.x + frame.offsetX)),
      height: Math.max(16, status.y + status.height - top)
    };
  }

  /** 拖动启动前的控件命中（UIClickHandler.handleTitleBarPress）：关闭按钮、曾经拥有标签与命令条/阵型条按钮不进入拖拽。 */
  isInteractiveAt(x, y) {
    if (this._isCloseButtonHit(x, y)) return true;
    if (this._isFormerTabHit(x, y)) return true;
    return this._commandButtons.some(command => (
      x >= command.x && x <= command.x + command.width
      && y >= command.y && y <= command.y + command.height
    )) || this._formationButtons.some(formation => (
      x >= formation.x && x <= formation.x + formation.width
      && y >= formation.y && y <= formation.y + formation.height
    ));
  }

  /** 关闭按钮绘制（参考背包面板：红底 ✕，hover 高亮；文本/配色随 closeButton 部件）。 */
  _drawCloseButton(ctx) {
    const rect = this._closeButtonRect();
    if (!rect) return;
    const part = rect.part || {};
    const px = this.x + rect.x;
    const py = this.y + rect.y;
    ctx.save();
    ctx.fillStyle = this._closeHovered === true
      ? 'rgba(200, 62, 52, 0.95)'
      : String(part.bgColor || 'rgba(120, 40, 40, 0.85)');
    ctx.beginPath();
    ctx.roundRect(px, py, rect.width, rect.height, 4);
    ctx.fill();
    ctx.strokeStyle = String(part.borderColor || 'rgba(196, 154, 82, 0.8)');
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = String(part.color || '#ffe9e9');
    ctx.font = `bold ${Math.max(10, Math.round((Number(part.fontSize) || 12) * this._panelFrame().scale))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(part.text || '✕'), px + rect.width / 2, py + rect.height / 2 + 1);
    ctx.restore();
  }

  /** 跟随背包面板定位：贴在背包左侧，留 6px 间距；左缘不足时夹到 4px。 */
  followPanel(panel) {
    if (!panel) return;
    this.height = panel.height;
    this.y = panel.y;
    this.x = Math.max(4, Math.round(panel.x - this.width - 6));
  }

  update() {
    if (!this.visible) return;
    this._refreshEntries();
    // 选中的亲卫已离队/被清理 → 回写 null（回主将展示）
    const selected = this._readSelected();
    if (selected && !this._companions.some(entity => entity === selected)) {
      this._onSelect?.(null);
    }
    // 「曾经拥有」的选中只在曾经拥有标签下成立：切回现任即取消
    if (this._tab !== 'former' && this._getSelectedFormer?.()) this._onSelectFormer?.(null);
    this._clampScroll();
  }

  /** 容量（system 口径优先，缺席回退 getCompanionStats/名册长度）。 */
  _capacity() {
    if (this.system?.getCapacity) return Math.max(0, this.system.getCapacity());
    const stats = this._companionStats;
    if (stats?.capacity != null) return Math.max(0, Number(stats.capacity) || 0);
    return this._companions.length;
  }

  /** 军团快照（system 缺席返回 null）。 */
  _snapshot() {
    return this.system?.getSnapshot?.() || null;
  }

  render(ctx) {
    if (!this.visible) return;
    this._pulse += DOWNED_PULSE_SPEED;

    // 外框画在等比内容框上（与背包一致）：外框比例与面板设计不一致时居中留白，内容不压缩
    const frame = this._panelFrame();
    const frameX = this.x + frame.offsetX;
    const frameY = this.y + frame.offsetY;
    const frameBottom = frameY + frame.height;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(frameX, frameY, frame.width, frame.height, 6);
    ctx.fillStyle = this.backgroundColor;
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.stroke();
    ctx.restore();

    const snapshot = this._snapshot();
    const cellStyle = this._cellStyle();
    const statsStyle = this._statsStyle();
    const scrollbarStyle = this._scrollbarStyle();
    const gridTop = this._gridTop();
    const maxScroll = this._maxScroll();
    const visibleRows = this._visibleRows();
    const startRow = Math.min(this._scroll, maxScroll);
    this._cells = [];

    // 普通文本（标题/策划新增文案）先画，状态行与士气随后按动态数据覆盖各自部件。
    this._drawStaticTexts(ctx);

    // 命令条：五档指令（注入 CompanionSquadSystem 时渲染；点击 = setStance）
    if (this.system) {
      this._drawCommandBar(ctx, snapshot);
      this._drawFormationBar(ctx);
    } else {
      this._commandButtons = [];
      this._formationButtons = [];
    }

    // 状态行：兵力 总兵力/可统兵。标题已拆为独立 text 部件，不再硬编码「指挥」前缀。
    if (statsStyle) {
      const prefix = statsStyle.text;
      const squad = this.system;
      let statusText;
      if (squad?.getTroops && squad?.getCommandCap) {
        statusText = `${prefix} ${squad.getTroops()}/${squad.getCommandCap()}`;
      } else {
        const rosterCount = snapshot?.memberCount ?? this._companionStats?.count ?? 0;
        const strengthUsed = Number.isFinite(Number(this._companionStats?.alive))
          ? Math.max(0, Math.floor(Number(this._companionStats.alive)))
          : rosterCount;
        statusText = `${prefix} ${strengthUsed}`;
      }
      const part = this._statsPart();
      const rect = part
        ? this._partAbsoluteRect(part)
        : {
            x: this.x + statsStyle.x,
            y: this.y + statsStyle.y,
            width: statsStyle.width,
            height: STATS_HEIGHT * frame.scale
          };
      const centerY = rect.y + rect.height / 2 + 0.5;
      ctx.font = `${statsStyle.fontWeight} ${statsStyle.fontSize}px Arial`;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = statsStyle.color;
      if (!this._panelDefinition) {
        // 无 PanelLayout 的纯内置兜底：保留旧版「指挥 + 兵力」拼接。
        ctx.fillStyle = '#f0d27a';
        ctx.fillText('指挥', rect.x, centerY);
        const titleWidth = ctx.measureText('指挥').width + 8;
        ctx.fillStyle = statsStyle.color;
        ctx.fillText(statusText, rect.x + titleWidth, centerY);
      } else {
        this._fillPartText(ctx, statusText, rect, part, centerY);
      }
      ctx.textBaseline = 'alphabetic';
    }

    if (snapshot) this._drawMorale(ctx, snapshot);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 「曾经拥有」标签（右上角，关闭按钮左侧）：切换 现任 / 曾经拥有 两个列表
    this._drawFormerTab(ctx);

    // 将领层（每行 columns 个头像格：只画将领，不画空槽；滚动窗口）。
    // 曾经拥有标签下列的是已离开 / 已故的将领：无实体的记录替身，头像置灰。
    const grid = this._gridMetrics();
    const columns = grid.columns;
    const listed = this._listedEntries();
    const slotCount = listed.length;
    // member-cell 缺失时 _visibleRows=0：循环不绘制任何格子，滚动条也不会出现。
    ctx.save();
    ctx.beginPath();
    ctx.rect(frameX + 2, gridTop, frame.width - 4, Math.max(0, frameBottom - gridTop - 2));
    ctx.clip();
    for (let row = 0; row < visibleRows; row += 1) {
      for (let col = 0; col < columns; col += 1) {
        const index = (startRow + row) * columns + col;
        if (index >= slotCount) break;
        const entry = listed[index] || null;
        const former = entry?.former || null;
        const cell = {
          entity: entry,
          isPlayer: false,
          former,
          selected: former ? this._getSelectedFormer?.()?.key === former.key : false,
          x: grid.startX + col * (grid.cellWidth + GRID_GAP),
          y: gridTop + row * grid.rowHeight + 2,
          width: grid.cellWidth,
          height: grid.cellHeight
        };
        if (entry) this._cells.push(cell);
        this._drawGridCell(ctx, cell, cellStyle, null);
      }
    }

    ctx.restore();

    // 滚动条（独立于网格裁剪：可拖到面板任意位置，y/height 优先用部件配置）
    if (maxScroll > 0 && (!!this._findPart('scrollbar') || !this._hasIndependentPartLayout())) {
      const trackWidth = scrollbarStyle?.width || 5;
      const trackX = scrollbarStyle?.x != null
        ? this.x + scrollbarStyle.x
        : frameX + frame.width - trackWidth - 2;
      const trackY = scrollbarStyle?.y != null ? this.y + scrollbarStyle.y : gridTop;
      const trackH = scrollbarStyle?.height != null
        ? scrollbarStyle.height
        : Math.max(0, frameBottom - gridTop - 2);
      ctx.fillStyle = scrollbarStyle?.trackColor || 'rgba(26, 47, 85, 0.6)';
      ctx.fillRect(trackX, trackY, trackWidth, trackH);
      const thumbHeight = Math.max(14, trackH * (visibleRows / (visibleRows + maxScroll)));
      const thumbY = trackY + Math.max(0, trackH - thumbHeight) * (startRow / maxScroll);
      ctx.fillStyle = scrollbarStyle?.thumbColor || 'rgba(201, 162, 39, 0.55)';
      ctx.fillRect(trackX, thumbY, trackWidth, thumbHeight);
    }

    // 曾经拥有为空时的占位提示
    if (this._tab === 'former' && listed.length === 0) {
      ctx.fillStyle = STANCE_TEXT_LOCKED;
      ctx.font = `${Math.max(9, Math.round(11 * frame.scale))}px Arial`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('（暂无）', frameX + 8, gridTop + 10);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }

    // 关闭按钮（参考背包面板：右上角红底 ✕，clip 外绘制）
    this._drawCloseButton(ctx);
    // 阵型按钮 hover 提示（最上层浮框）
    this._drawFormationTooltip(ctx);
  }

  /** 命令条：五档指令按钮（在 commandBar 部件矩形内均分；记录命中矩形供点击测试）。 */
  _drawCommandBar(ctx, snapshot) {
    this._commandButtons = this._commandButtonRects();
    for (const button of this._commandButtons) {
      const active = snapshot?.stance === button.key;
      const locked = this.system.isStanceLocked?.(button.key) === true;
      this._drawStateButton(ctx, button, {
        active,
        locked,
        defaultBg: STANCE_BG,
        defaultBorder: button.part?.borderColor || '#3a4a7e',
        defaultText: STANCE_TEXT,
        activeBg: STANCE_BG_ACTIVE,
        activeBorder: GOLD,
        activeText: STANCE_TEXT_ACTIVE,
        lockedBg: STANCE_BG_LOCKED,
        lockedBorder: '#2a2a2a',
        lockedText: STANCE_TEXT_LOCKED,
        fontSize: 11,
        // 四字档位名（跟随将领/全军进攻/原地防守/骑兵冲锋/全军撤退）自适应字号，避免溢出按钮
        autoFit: true
      });
    }
  }

  /** 通用状态按钮：普通/选中/锁定/悬停四态均支持部件配色。 */
  _drawStateButton(ctx, button, options) {
    const part = button.part || {};
    const label = button.label ?? part.text ?? '';
    const active = options.active === true;
    const locked = options.locked === true;
    const hovered = options.hovered === true;
    const scale = this._panelFrame().scale;
    const radius = Math.max(0, numberOr(part.cornerRadius, 4) * scale);
    let fill = part.bgColor || options.defaultBg;
    let stroke = part.borderColor || options.defaultBorder;
    let textColor = part.color || options.defaultText;
    if (active) {
      fill = part.activeBgColor || options.activeBg;
      stroke = part.activeBorderColor || options.activeBorder;
      textColor = part.activeTextColor || options.activeText;
    }
    if (locked) {
      fill = part.lockedBgColor || options.lockedBg;
      stroke = part.lockedBorderColor || options.lockedBorder;
      textColor = part.lockedTextColor || options.lockedText;
    } else if (hovered && !active) {
      fill = part.hoverBgColor || 'rgba(35, 48, 85, 0.9)';
    }
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(button.x, button.y, button.width, button.height, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = active ? Math.max(1, scale) : 1;
      ctx.stroke();
    }
    const configuredSize = numberOr(part.fontSize, options.fontSize || 11);
    const designWidth = button.width / Math.max(0.0001, scale);
    const autoSize = options.autoFit === true
      ? Math.min(configuredSize, designWidth / Math.max(1, String(label).length) * 1.15)
      : configuredSize;
    ctx.font = `${part.fontWeight || 'normal'} ${Math.max(8, Math.round(autoSize * scale))}px Arial`;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, button.x + button.width / 2, button.y + button.height / 2 + 0.5);
    ctx.restore();
  }

  /** 阵型条：八阵型站位按钮（方阵/横阵/锋矢/鹤翼/鱼鳞/圆阵/雁行/三路纵队；紧随命令条下方，点击 = setFormation——
   *  切换即整队变形，士兵走向新阵位）。 */
  _drawFormationBar(ctx) {
    this._formationButtons = this._formationButtonRects();
    const current = this.system.getFormation?.() || 'square';
    for (const button of this._formationButtons) {
      this._drawStateButton(ctx, button, {
        active: current === button.key,
        hovered: this._formationHovered?.key === button.key,
        defaultBg: STANCE_BG,
        defaultBorder: button.part?.borderColor || '#3a4a7e',
        defaultText: STANCE_TEXT,
        activeBg: STANCE_BG_ACTIVE,
        activeBorder: GOLD,
        activeText: STANCE_TEXT_ACTIVE,
        fontSize: 11,
        autoFit: true
      });
    }
  }

  /** 阵型按钮 hover 提示框：名称 + 攻防倍率（加成表实时取）+ 定位说明。 */
  _drawFormationTooltip(ctx) {
    // 按键匹配当前帧按钮矩形（面板拖动中提示框随按钮走，不滞后）
    const hover = this._formationButtons.find(btn => btn.key === this._formationHovered?.key) || null;
    if (!hover) return;
    const formation = UI_FORMATIONS.find(item => item.key === hover.key);
    if (!formation) return;
    const combat = resolveFormationCombat(formation.key);
    const modifiers = [];
    if (Number(combat.attack) !== 1) modifiers.push(`攻击 ×${combat.attack}`);
    if (Number(combat.defense) !== 1) modifiers.push(`防御 ×${combat.defense}`);
    const lines = [
      `${formation.label}　${modifiers.length > 0 ? modifiers.join('　') : '无额外加成'}`,
      String(formation.tip || '')
    ].filter(line => line.length > 0);

    ctx.save();
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    const lineHeight = 15;
    const width = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 14;
    const height = lines.length * lineHeight + 8;
    // 位置：按钮上方优先，越面板顶则改下方；水平随按钮居中并夹进面板
    const frame = this._panelFrame();
    let x = hover.x + hover.width / 2 - width / 2;
    x = Math.min(Math.max(x, this.x + 4), this.x + this.width - width - 4);
    let y = hover.y - height - 6;
    if (y < this.y + frame.offsetY + 2) y = hover.y + hover.height + 6;
    ctx.fillStyle = 'rgba(12, 14, 24, 0.94)';
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 4);
    ctx.fill();
    ctx.stroke();
    lines.forEach((line, index) => {
      ctx.fillStyle = index === 0 ? '#f0d27a' : '#b9c4dd';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(line, x + width / 2, y + 5 + lineHeight * index + lineHeight / 2);
    });
    ctx.restore();
  }

  handleMouseMove(x, y) {
    if (!this.visible) return;
    this._closeHovered = this._isCloseButtonHit(x, y);
    this._formationHovered = this._formationButtons.find(formation => (
      x >= formation.x && x <= formation.x + formation.width
      && y >= formation.y && y <= formation.y + formation.height
    )) || null;
    this._hovered = this.containsPoint(x, y)
      ? this._cells.find(entry =>
          x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height
        )?.entity || null
      : null;
  }

  /** 取消亲卫选中（选框回写 null，背包左区回主将展示）；已未选中时幂等不写。 */
  clearSelection() {
    if (this._readSelected()) this._onSelect?.(null);
  }

  handleMouseClick(x, y, button = 'left') {
    if (!this.visible || button !== 'left') return false;
    if (!this.containsPoint(x, y)) return false;
    // 关闭按钮优先（参考背包面板：点 ✕ 收起面板，回调记录手动收起）；收起同时取消选中
    if (this._isCloseButtonHit(x, y)) {
      this.visible = false;
      this.clearSelection();
      this._onSelectFormer?.(null);
      this._onClose?.();
      return true;
    }
    // 「曾经拥有」标签：切换 现任 / 曾经拥有 两个列表；切换时清掉另一侧的选中
    if (this._isFormerTabHit(x, y)) {
      this._tab = this._tab === 'former' ? 'current' : 'former';
      if (this._tab === 'former') this.clearSelection();
      else this._onSelectFormer?.(null);
      this._scroll = 0;
      return true;
    }
    // 命令条优先：五档指令点击 = setStance；其后阵型条 = setFormation
    for (const command of this._commandButtons) {
      if (x >= command.x && x <= command.x + command.width
        && y >= command.y && y <= command.y + command.height) {
        this.system?.setStance?.(command.key);
        return true;
      }
    }
    for (const formation of this._formationButtons) {
      if (x >= formation.x && x <= formation.x + formation.width
        && y >= formation.y && y <= formation.y + formation.height) {
        this.system?.setFormation?.(formation.key);
        return true;
      }
    }
    // v2 删除亲卫格后，面板空白点击只消费事件，不再选中/取消将领。
    if (this._hasIndependentPartLayout() && !this._findPart('member-cell')) return true;
    // 军团摘要行已移除（军团信息收敛到「军团」按钮的军团列表 + 详情面板）
    const cell = this._cells.find(entry =>
      x >= entry.x && x <= entry.x + entry.width && y >= entry.y && y <= entry.y + entry.height);
    // 点空白/空槽 = 取消选中（主将格已移除，这里是唯一的取消选中入口）
    if (this._tab === 'former') {
      this._onSelectFormer?.(cell ? cell.former : null);
    } else {
      const target = cell ? cell.entity : null;
      // 点击将领格=切换操控该将领（2026-12-10 用户裁定）；切换失败（门禁/空槽）回落查看装备
      if (target && this._onControlGeneral?.(target) === true) return true;
      this._onSelect?.(target);
    }
    return true;
  }

  /** 滚轮滚动亲卫网格（调用方保证指针在面板内）。返回是否消费。 */
  handleWheel(deltaY) {
    if (this.visible === false) return false;
    return this._scrollBy(Number(deltaY) > 0 ? 1 : -1);
  }

  /**
   * 模态输入（背包打开期间由场景协调器转发）：滚轮滚动成员列表 + 点击选中/指令。
   * 返回是否消费了本帧输入；未消费时背包面板继续处理。
   */
  handleInput({ inputManager = null } = {}) {
    if (!this.visible || !inputManager) return false;
    let consumed = false;
    if (this._maxScroll() > 0) {
      const pointer = inputManager.getMousePosition?.();
      if (pointer && this.containsPoint(pointer.x, pointer.y)) {
        const wheel = inputManager.consumeWheelDelta?.();
        if (wheel?.y) {
          this._scrollBy(wheel.y > 0 ? 1 : -1);
          consumed = true;
        }
      }
    }
    if (inputManager.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      const point = inputManager.getMousePosition?.() || { x: 0, y: 0 };
      if (this.handleMouseClick(point.x, point.y)) {
        inputManager.markMouseClickHandled?.();
        consumed = true;
      }
    }
    return consumed;
  }

  _readSelected() {
    const selected = this._getSelected?.() || null;
    const player = this._getPlayer?.() || null;
    return selected && selected !== player ? selected : null;
  }

  /** 刷新将领层数据（将领列表 + 军团兵力统计）。 */
  _refreshEntries() {
    let entities = [];
    try {
      entities = this._companionProvider?.() || [];
    } catch (error) {
      entities = [];
    }
    // 将领层：当前操控实体（附身张角时即张角）也是将领之一——选中它 = 背包回主将展示
    this._player = this._getPlayer?.() || null;
    this._companions = (Array.isArray(entities) ? entities : [])
      .map(entry => entry?.entity || entry)
      .filter(Boolean);
    try {
      this._companionStats = this._getCompanionStats?.() || null;
    } catch (error) {
      this._companionStats = null;
    }
    // 曾经拥有：数据记录 → 网格替身（无组件；isDead 让头像与名字置灰）
    let records = [];
    try {
      records = this._getFormerGenerals?.() || [];
    } catch (error) {
      records = [];
    }
    this._formerEntries = (Array.isArray(records) ? records : [])
      .filter(record => record?.key)
      .map(record => ({
        key: String(record.key),
        name: String(record.name || '将领'),
        avatarImageId: record.avatarImageId || null,
        isDead: true,
        former: record,
        getComponent: () => null
      }));
  }

  /** 网格当前列出的条目：现任 = 将领实体；曾经拥有 = 记录替身（带 former 记录）。 */
  _listedEntries() {
    return this._tab === 'former' ? this._formerEntries : this._companions;
  }

  /** 「曾经拥有」标签矩形；v2 删除部件后返回 null。 */
  _formerTabButtonRect() {
    const part = this._findPartById('formerTab') || this._findPart('former-tab')
      || this._parts().find(item => item?.role === 'former-tab') || null;
    if (part) return this._partAbsoluteRect(part);
    if (this._hasIndependentPartLayout()) return null;
    const frame = this._panelFrame();
    const close = this._closeButtonRect();
    if (!close) return null;
    const width = Math.max(52, Math.round(64 * frame.scale));
    const height = Math.max(16, Math.round(22 * frame.scale));
    return {
      x: this.x + close.x - width - 6,
      y: this.y + close.y + Math.max(0, Math.round((close.height - height) / 2)),
      width,
      height,
      part: null
    };
  }

  /** 标签命中：只在注入了「曾经拥有」数据源且部件存在时生效。 */
  _isFormerTabHit(x, y) {
    const rect = this._formerTabRect;
    if (!this._getFormerGenerals || !rect) return false;
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  /** 标签绘制（现任 = 常态；曾经拥有 = 选中态）。 */
  _drawFormerTab(ctx) {
    this._formerTabRect = null;
    if (!this._getFormerGenerals) return;
    const rect = this._formerTabButtonRect();
    if (!rect) return;
    this._formerTabRect = rect;
    const active = this._tab === 'former';
    this._drawStateButton(ctx, rect, {
      active,
      defaultBg: STANCE_BG,
      defaultBorder: rect.part?.borderColor || '#3a4a7e',
      defaultText: STANCE_TEXT,
      activeBg: STANCE_BG_ACTIVE,
      activeBorder: GOLD,
      activeText: STANCE_TEXT_ACTIVE,
      fontSize: 11
    });
  }

  // ---- 布局度量 ----

  /** 亲卫网格顶部 y（member-cell 部件 y 为绝对坐标；缺省=状态行下 4px）。
   *  注入军团系统时网格不低于阵型条下缘（阵型条由命令条下方让位）。 */
  _gridTop() {
    const part = this._findPart('member-cell');
    const frame = this._panelFrame();
    if (!part && this._hasIndependentPartLayout()) {
      // 成员格已删除：返回内容框底部，调用方据此把网格/滚动窗口高度算为 0。
      return this.y + frame.offsetY + frame.height;
    }
    // v2：member-cell.y 是最终网格顶，不再被阵型条强制下推（允许自由摆位）。
    if (part && this._hasIndependentPartLayout()) {
      return this.y + frame.offsetY + numberOr(part.y, 92) * frame.scale;
    }
    let top;
    if (part) {
      top = this.y + frame.offsetY + numberOr(part.y, 92) * frame.scale;
    } else {
      const statusRect = this._statusRowRect();
      top = statusRect.y + statusRect.height + 4;
    }
    if (this.system) {
      const formationBar = this._formationBarRect();
      top = Math.max(top, formationBar.y + formationBar.height + 4);
    }
    return top;
  }

  /** 每行亲卫数（member-cell.columns，面板编辑器下拉 1~10；缺省 3）。 */
  _gridColumns() {
    const raw = Number(this._findPart('member-cell')?.columns);
    if (!Number.isFinite(raw) || raw <= 0) return GRID_COLS;
    return Math.max(GRID_COLS_MIN, Math.min(GRID_COLS_MAX, Math.round(raw)));
  }

  /**
   * 亲卫网格度量：列数/格宽/格高/行高/起始 x。
   * 列数由 member-cell.columns 配置；格宽以部件宽度为上限——
   * 列数在当前面板宽度里放不下时按可用宽度收窄（格高同比例），保证配置的列数可见。
   * 无 member-cell 部件时按面板宽度推导（右缘留出滚动条窄轨）。
   */
  _gridMetrics() {
    const columns = this._gridColumns();
    const gapTotal = GRID_GAP * (columns - 1);
    const part = this._findPart('member-cell');
    const frame = this._panelFrame();
    const startX = part
      ? this.x + frame.offsetX + numberOr(part.x, GRID_PADDING) * frame.scale
      : this.x + GRID_PADDING;
    // 可用宽度：从首列起点到内容框右缘（留 4px 边距）
    const availableWidth = Math.max(GRID_CELL_MIN_WIDTH,
      this.x + frame.offsetX + frame.width - 4 - startX);
    const fitWidth = Math.floor((availableWidth - gapTotal) / columns);
    if (part) {
      const configuredWidth = Math.max(24, Math.round(numberOr(part.width, 56) * frame.scale));
      const configuredHeight = Math.max(GRID_CELL_MIN_HEIGHT, Math.round(numberOr(part.height, 81) * frame.scale));
      const cellWidth = Math.max(GRID_CELL_MIN_WIDTH, Math.min(configuredWidth, Math.max(GRID_CELL_MIN_WIDTH, fitWidth)));
      const cellHeight = cellWidth < configuredWidth
        ? Math.max(GRID_CELL_MIN_HEIGHT, Math.round(configuredHeight * cellWidth / configuredWidth))
        : configuredHeight;
      return { columns, cellWidth, cellHeight, rowHeight: cellHeight + GRID_GAP, startX };
    }
    const cellWidth = Math.max(GRID_CELL_MIN_WIDTH, fitWidth);
    const cellHeight = cellWidth + NAME_ROW_HEIGHT + HP_BAR_HEIGHT + 8;
    return { columns, cellWidth, cellHeight, rowHeight: cellHeight + GRID_GAP, startX };
  }

  /** 状态行之下的网格可视行数（按内容框底部计算）。 */
  _visibleRows() {
    if (this._hasIndependentPartLayout() && !this._findPart('member-cell')) return 0;
    const frame = this._panelFrame();
    const bottom = this.y + frame.offsetY + frame.height;
    const available = bottom - this._gridTop() - 2;
    return Math.max(1, Math.floor(available / this._gridMetrics().rowHeight));
  }

  /** 总行数 = ceil(列出条目数 / 每行格数)（将领层只画将领，不画空槽）。 */
  _totalRows() {
    return Math.max(1, Math.ceil(this._listedEntries().length / this._gridColumns()));
  }

  _maxScroll() {
    if (this._visibleRows() <= 0) return 0;
    return Math.max(0, this._totalRows() - this._visibleRows());
  }

  _clampScroll() {
    this._scroll = Math.max(0, Math.min(this._maxScroll(), Math.floor(Number(this._scroll) || 0)));
  }

  /** 滚动亲卫网格（正=向下，单位=行）；返回是否发生滚动。 */
  _scrollBy(delta) {
    const before = this._scroll;
    this._scroll = Math.max(0, Math.min(this._maxScroll(), before + Math.sign(Number(delta) || 0)));
    return this._scroll !== before;
  }

  /** 实体头像解析：avatarImageId → AssetManager 懒加载（未就绪返回 null，下帧自然显示）。 */
  _resolveAvatarImage(entity) {
    const imageId = String(entity?.avatarImageId || '').trim();
    if (!imageId) return null;
    const assetManager = this._getAssetManager?.() || null;
    if (!assetManager?.getImage) return null;
    const img = assetManager.getImage(imageId);
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** 头像绘制（cover 裁剪居中；无图回退名字首字，阵亡置灰）。 */
  _drawAvatar(ctx, entity, label, x, y, size, dead) {
    ctx.fillStyle = dead ? '#3a3a3a' : '#233055';
    ctx.fillRect(x, y, size, size);
    const avatarImage = this._resolveAvatarImage(entity);
    if (avatarImage) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, size, size);
      ctx.clip();
      if (dead) ctx.globalAlpha *= 0.4;
      const scale = Math.max(size / avatarImage.naturalWidth, size / avatarImage.naturalHeight);
      const drawWidth = avatarImage.naturalWidth * scale;
      const drawHeight = avatarImage.naturalHeight * scale;
      ctx.drawImage(
        avatarImage,
        x + (size - drawWidth) / 2,
        y + (size - drawHeight) / 2,
        drawWidth, drawHeight
      );
      ctx.restore();
    } else {
      ctx.fillStyle = dead ? '#888888' : '#ffd166';
      ctx.font = `bold ${Math.max(10, Math.round(size * 0.5))}px Arial`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label.charAt(0), x + size / 2, y + size / 2);
    }
  }

  /** 血条绘制（格内底部）。 */
  _drawHpBar(ctx, stats, x, y, width, height, dead) {
    const hpRatio = stats && Number(stats.maxHp) > 0
      ? Math.max(0, Math.min(1, Number(stats.hp) / Number(stats.maxHp)))
      : 1;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = dead
      ? '#666666'
      : hpRatio > 0.5 ? '#4caf50' : hpRatio > 0.25 ? '#ffb300' : '#e53935';
    ctx.fillRect(x, y, Math.max(0, width * hpRatio), height);
  }

  /**
   * 亲卫格（网格单格）：上头像方块、下名字、底部血条；军团状态合并
   * （倒地闪烁/阵亡置灰来自 CompanionSquadSystem 快照），空容量槽画淡格。
   */
  _drawGridCell(ctx, cell, cellStyle = null, memberState = null) {
    const stats = cell.entity?.getComponent?.('stats') || null;
    const nameComponent = cell.entity?.getComponent?.('name');
    const rawName = nameComponent?.name || nameComponent?.displayName || cell.entity?.name || '';
    const label = String(rawName).trim() || '将领';
    // 曾经拥有里的条目没有实体：选中态由记录 key 判定（cell.selected）
    const selected = cell.selected === true
      || (cell.entity ? this._readSelected() === cell.entity : false);
    const hovered = this._hovered === cell.entity;
    // 军团状态优先（倒地/阵亡），实体字段兜底
    const state = memberState?.state
      || (cell.entity?.isDead === true ? 'dead'
        : cell.entity?.isDowned === true ? 'downed' : 'active');
    const dead = state === 'dead';
    const downed = state === 'downed';

    if (!cell.entity) {
      // 空容量槽：淡格（军团补位语义）
      ctx.fillStyle = cellStyle?.emptyBgColor || 'rgba(26, 47, 85, 0.45)';
      ctx.beginPath();
      ctx.roundRect(cell.x, cell.y, cell.width, cell.height, 4);
      ctx.fill();
      ctx.strokeStyle = cellStyle?.borderColor || 'rgba(196, 154, 82, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      return;
    }

    ctx.fillStyle = selected
      ? (cellStyle?.selectedBgColor || 'rgba(74, 58, 29, 0.9)')
      : hovered ? 'rgba(35, 48, 85, 0.9)' : (cellStyle?.bgColor || 'rgba(26, 47, 85, 0.6)');
    ctx.beginPath();
    ctx.roundRect(cell.x, cell.y, cell.width, cell.height, 4);
    ctx.fill();
    ctx.strokeStyle = selected
      ? (cellStyle?.selectedBorderColor || '#ffe785')
      : (cellStyle?.borderColor || 'rgba(196, 154, 82, 0.45)');
    ctx.lineWidth = selected ? 2 : 1;
    ctx.stroke();

    // 头像方块（内容库 avatar 图，首字兜底）
    const avatarSize = cell.width - 4;
    this._drawAvatar(ctx, cell.entity, label, cell.x + 2, cell.y + 2, avatarSize, dead);

    // 名字（居中单行截断；字号随格宽缩放）
    ctx.fillStyle = dead ? '#777777' : '#e8eef7';
    ctx.font = `${Math.max(8, Math.round(cell.width * 11 / 64))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(label.slice(0, 4), cell.x + cell.width / 2, cell.y + avatarSize + 4);

    // 底部血条（军团快照 hpRatio 优先：快照给比例值时以 hp/1 表达）
    const memberStats = Number.isFinite(Number(memberState?.hpRatio))
      ? { hp: Number(memberState.hpRatio), maxHp: 1 }
      : stats;
    const hpHeight = Math.max(2, Math.round(HP_BAR_HEIGHT * this._panelFrame().scale));
    this._drawHpBar(ctx, memberStats, cell.x + 2, cell.y + cell.height - hpHeight - 2,
      cell.width - 4, hpHeight, dead);

    // 倒地闪烁（红罩呼吸，与原操作 HUD 同款）
    if (downed) {
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.35 * Math.abs(Math.sin(this._pulse * 2));
      ctx.fillStyle = '#ff6b5a';
      ctx.beginPath();
      ctx.roundRect(cell.x, cell.y, cell.width, cell.height, 4);
      ctx.fill();
      ctx.restore();
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

export default CompanionListPanel;
