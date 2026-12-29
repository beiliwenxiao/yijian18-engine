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

import { InputHints } from '../input/InputHints.js';

/**
 * PC 功能按钮 → 布局 JSON（UILayout.desktop.json）`hotkey` 字段的运行时绑定表。
 * 组件 id 与 UI 编辑器「PC UI」页签一致：属性栏改热键 → 保存布局 → 运行时按新键注册并同步按钮提示。
 */
const LAYOUT_HOTKEY_BINDINGS = [
  { componentId: 'pc-attack', action: 'attack', hotkeyId: 'layout_hotkey_pc_attack', handler: 'performAttack', cooldown: 250 },
  { componentId: 'pc-jump', action: 'jump', hotkeyId: 'layout_hotkey_pc_jump', handler: 'performJump', cooldown: 300 },
  { componentId: 'pc-block', action: 'block', hotkeyId: 'layout_hotkey_pc_block', handler: 'activateBlock', cooldown: 250 },
  { componentId: 'pc-flight', action: 'flight', hotkeyId: 'layout_hotkey_pc_flight', handler: 'enterFlightAim', cooldown: 300 },
  { componentId: 'pc-throw', action: 'throw', hotkeyId: 'layout_hotkey_pc_throw', handler: 'enterThrowAim', cooldown: 300 },
  { componentId: 'pc-dodge', action: 'dodge', hotkeyId: 'perform_dodge', handler: 'performDodge', cooldown: 300 },
  { componentId: 'pc-sit', action: 'sit', hotkeyId: 'layout_hotkey_pc_sit', handler: 'cyclePlayerPosture', cooldown: 300 },
  { componentId: 'pc-lie', action: 'roll', hotkeyId: 'layout_hotkey_pc_lie', handler: 'performGroundRoll', cooldown: 300 },
  { componentId: 'pc-bag', action: 'bag', hotkeyId: 'toggle_inventory', handler: 'toggleBackpack', cooldown: 300 },
  {
    componentId: 'pc-army', action: 'army', hotkeyId: 'toggle_army_command',
    handler: 'toggleArmyCommand', cooldown: 300, gate: 'canToggleArmyCommand'
    // 手柄 LS 不再直通该热键：SceneArmyCommandInputFlow 区分短按（军队模式）/长按（指挥条）
  },
  {
    // 军团：开关军团列表面板（默认 G；布局 JSON 的 pc-legion.hotkey 可覆盖）
    componentId: 'pc-legion', action: 'legion', hotkeyId: 'toggle_legion_panel',
    handler: 'toggleArmyList', cooldown: 300
  },
  {
    // 任务总览：默认 J；与左上角任务追踪共用 TaskGraph 投影
    componentId: 'pc-quest', action: 'quest', hotkeyId: 'toggle_quest_journal',
    handler: 'toggleTaskJournal', cooldown: 300
  },
  {
    componentId: 'pc-settings', action: 'settings', hotkeyId: 'toggle_system_settings',
    handler: 'toggleSettings', cooldown: 300,
    // 手柄 Start（settings 虚拟键）同上
    extraKeys: ['settings']
  },
  {
    // 自由指挥镜头：默认 V；布局放 pc-camera-mode 组件并配 hotkey 可覆盖按键并同步提示文案
    componentId: 'pc-camera-mode', action: 'camera_mode',
    hotkeyId: 'toggle_command_camera', handler: 'toggleCommandCamera',
    cooldown: 250, gate: 'canToggleCommandCamera'
  }
];

/**
 * 编辑器热键文本 → InputManager 键名（空串表示显式无键盘热键）。
 * 支持中文常见写法：空格 / Esc / Ctrl / Shift；字母统一小写（InputManager 按键名也为小写）。
 * @param {string} raw
 * @returns {string}
 */
export function normalizeLayoutHotkey(raw) {
  // 容忍「F键 / 空格键」这类中文写法
  const text = String(raw ?? '').trim().replace(/\s*键$/, '').trim();
  if (!text) return '';
  if (text === ' ' || text === '空格') return 'space';
  const key = text.toLowerCase();
  if (key === 'space' || key === 'spacebar') return 'space';
  if (key === 'esc' || key === 'escape') return 'escape';
  if (key === 'ctrl' || key === 'control') return 'ctrl';
  if (key === 'shift') return 'shift';
  if (key === 'alt' || key === 'option') return 'alt';
  if (key === 'tab') return 'tab';
  if (key === 'enter' || key === 'return') return 'enter';
  // 鼠标按键不作为键盘热键注册（PC 普攻默认走鼠标左键，按钮提示由 InputHints 提供）
  if (/^鼠标/.test(text) || key === 'mouseleft' || key === 'mouseright') return '';
  if (/^[a-z0-9]$/.test(key)) return key;
  // F1-F12 在 InputManager 里保留大写（如 'F1'）
  const fn = /^f([1-9]|1[0-2])$/.exec(key);
  if (fn) return `F${fn[1]}`;
  return '';
}

/** 统一注册场景级热键、手柄连接订阅和手柄配置。 */
export class SceneInputBindings {
  constructor({
    inputManager,
    resourceScope,
    configUrl = 'config/gamepad.json',
    toggleBackpack,
    toggleSettings,
    toggleWorldMap,
    toggleCommandCamera,
    canToggleCommandCamera,
    toggleArmyCommand,
    toggleArmyList,
    toggleBattleReport,
    canToggleArmyCommand,
    performDodge,
    performAttack,
    performJump,
    toggleSitPosture,
    toggleLiePosture,
    cyclePlayerPosture,
    performGroundRoll,
    activateBlock,
    enterFlightAim,
    enterThrowAim,
    setLayoutJumpKey,
    togglePerformance,
    onGamepadConnected,
    onGamepadDisconnected,
    logger
  } = {}) {
    if (!inputManager) throw new TypeError('SceneInputBindings requires inputManager');
    if (!resourceScope) throw new TypeError('SceneInputBindings requires resourceScope');
    this.inputManager = inputManager;
    this.resourceScope = resourceScope;
    this.configUrl = configUrl;
    this.toggleBackpack = toggleBackpack;
    this.toggleSettings = toggleSettings;
    this.toggleWorldMap = toggleWorldMap;
    this.toggleCommandCamera = typeof toggleCommandCamera === 'function' ? toggleCommandCamera : null;
    this.canToggleCommandCamera = typeof canToggleCommandCamera === 'function' ? canToggleCommandCamera : () => true;
    this.toggleArmyCommand = toggleArmyCommand;
    /** 军团列表面板开关（军团按钮/G 热键；场景未装配军团列表时 no-op）。 */
    this.toggleArmyList = typeof toggleArmyList === 'function' ? toggleArmyList : null;
    /** 任务总览开关（任务按钮/J 热键）。 */
    this.toggleTaskJournal = typeof toggleTaskJournal === 'function' ? toggleTaskJournal : null;
    /** 历史战报开关（K 热键；独立战报存储只读面板，模块 17）。 */
    this.toggleBattleReport = typeof toggleBattleReport === 'function' ? toggleBattleReport : null;
    /** 军团层入口门控（无己方城/营地时返回 false）；缺省放行。 */
    this.canToggleArmyCommand = typeof canToggleArmyCommand === 'function' ? canToggleArmyCommand : () => true;
    this.performDodge = performDodge;
    this.performAttack = performAttack;
    this.performJump = performJump;
    /** 坐/躺姿态切换（PC Z/X 与布局热键共用；场景未提供时为空操作）。 */
    this.toggleSitPosture = toggleSitPosture;
    this.toggleLiePosture = toggleLiePosture;
    this.cyclePlayerPosture = typeof cyclePlayerPosture === 'function'
      ? cyclePlayerPosture
      : (typeof toggleSitPosture === 'function' ? toggleSitPosture : null);
    this.performGroundRoll = typeof performGroundRoll === 'function'
      ? performGroundRoll
      : (typeof toggleLiePosture === 'function' ? toggleLiePosture : null);
    this.activateBlock = activateBlock;
    this.enterFlightAim = enterFlightAim;
    this.enterThrowAim = enterThrowAim;
    /** 布局热键改动跳跃键时回调场景（供跳跃按住蓄力/攀爬跳离读取同一按键）。 */
    this.setLayoutJumpKey = setLayoutJumpKey;
    this.togglePerformance = togglePerformance;
    this.onGamepadConnected = onGamepadConnected;
    this.onGamepadDisconnected = onGamepadDisconnected;
    this.logger = logger;
    this._registered = false;
    this._configLoadStarted = false;
  }

  register() {
    if (this._registered) return this;
    this._registered = true;

    const toggleBackpack = () => this.toggleBackpack?.();
    // 背包：PC 只保留 B（C/V 已移除）；布局 JSON 的 pc-bag.hotkey 可覆盖
    this.inputManager.registerHotkey('toggle_inventory', ['b', 'B'], toggleBackpack, { cooldown: 300 });
    this.inputManager.registerHotkey(
      'toggle_system_settings', ['escape', 'Escape', 'settings'], () => this.toggleSettings?.(), { cooldown: 300 });
    // 大地图：PC 热键 M（小地图右上角「M」按钮等效入口）
    this.inputManager.registerHotkey(
      'toggle_world_map', ['m', 'M'], () => this.toggleWorldMap?.(), { cooldown: 250 });
    // 自由指挥镜头：PC 热键 V（锁定跟随 ↔ 自由平移镜头显式切换）；提示文案经 InputHints 与热键同源
    InputHints.merge({ camera_mode: { pc: { key: 'V', kind: 'key' }, android: '双指缩放 / 小地图定位' } });
    this.inputManager.registerHotkey(
      'toggle_command_camera', ['v', 'V'],
      () => { if (this.canToggleCommandCamera()) this.toggleCommandCamera?.(); }, { cooldown: 250 });
    // 亲卫队操作条开关：PC 热键 F（手柄 LS 长按由 SceneArmyCommandInputFlow 识别并直接调 toggleArmyCommandHud）；
    // 无队员时同样可打开（面板空态）
    this.inputManager.registerHotkey(
      'toggle_army_command', ['f', 'F'],
      () => { if (this.canToggleArmyCommand()) this.toggleArmyCommand?.(); }, { cooldown: 300 });
    // 军团列表面板：PC 热键 G（布局 JSON 的 pc-legion.hotkey 可覆盖）
    this.inputManager.registerHotkey(
      'toggle_legion_panel', ['g', 'G'], () => this.toggleArmyList?.(), { cooldown: 300 });
    this.inputManager.registerHotkey(
      'toggle_quest_journal', ['j', 'J'], () => this.toggleTaskJournal?.(), { cooldown: 300 });
    // 历史战报面板：PC 热键 K（只读独立战报存储）
    this.inputManager.registerHotkey(
      'toggle_battle_report', ['k', 'K'], () => this.toggleBattleReport?.(), { cooldown: 300 });
    // 闪避：PC 热键 R，闪向鼠标方向 3 个身位（手柄 B/触屏按钮走各自输入链）
    this.inputManager.registerHotkey(
      'perform_dodge', ['r', 'R'], () => this.performDodge?.(), { cooldown: 300 });
    // 跳跃/格挡/轻功/投掷默认键：布局 JSON（pc-*.hotkey）可覆盖，applyLayoutHotkeys 重注册
    this.inputManager.registerHotkey(
      'layout_hotkey_pc_jump', ['space'], () => this.performJump?.(), { cooldown: 300 });
    this.inputManager.registerHotkey(
      'layout_hotkey_pc_block', ['q'], () => this.activateBlock?.(), { cooldown: 250 });
    this.inputManager.registerHotkey(
      'layout_hotkey_pc_flight', ['ctrl'], () => this.enterFlightAim?.(), { cooldown: 300 });
    this.inputManager.registerHotkey(
      'layout_hotkey_pc_throw', ['shift'], () => this.enterThrowAim?.(), { cooldown: 300 });
    // 姿态循环：PC 默认 Z（布局 JSON 的 pc-sit.hotkey 可覆盖）；X 键躺下已取消（pc-lie 按钮改作打滚、无默认热键）
    this.inputManager.unregisterHotkey('layout_hotkey_pc_lie');
    this.inputManager.registerHotkey(
      'layout_hotkey_pc_sit', ['z'], () => this.cyclePlayerPosture?.(), { cooldown: 300 });
    this.inputManager.registerHotkey(
      'toggle_performance', ['p', 'P'], () => this.togglePerformance?.(), { cooldown: 300 });

    const gamepad = this.inputManager.gamepad;
    if (gamepad) {
      const offConnect = gamepad.onConnect((info) => this.onGamepadConnected?.(info));
      const offDisconnect = gamepad.onDisconnect((info) => this.onGamepadDisconnected?.(info));
      this.resourceScope.track(offConnect);
      this.resourceScope.track(offDisconnect);
    }

    this.loadGamepadConfig();
    return this;
  }

  /**
   * 以 UI 编辑器布局为准重注册 PC 功能按钮热键（ScenePanelLayout.applyUILayout 加载完布局后调用）。
   *
   * 语义：
   * - 组件不存在或没有 hotkey 字段 → 保留代码默认绑定（Android 布局没有 pc-* 条目，天然走默认）；
   * - hotkey 为空串 → 该按钮显式无键盘热键（解绑默认）；
   * - hotkey 有值 → 解绑默认并按新键注册，同时把同一文本写进 InputHints（按钮提示/教程文案同步）。
   * @param {{getHotkey:Function}} loader - UILayoutLoader
   */
  applyLayoutHotkeys(loader) {
    if (!loader || typeof loader.getHotkey !== 'function') return;
    for (const binding of LAYOUT_HOTKEY_BINDINGS) {
      const raw = loader.getHotkey(binding.componentId);
      if (raw === undefined) continue;
      this.inputManager.unregisterHotkey(binding.hotkeyId);
      const text = String(raw).trim();
      const key = normalizeLayoutHotkey(text);
      if (!key) {
        // 显式无键盘热键：仅保留手柄虚拟键（army/settings 的重注册路径）
        if (binding.extraKeys?.length) {
          this.inputManager.registerHotkey(
            binding.hotkeyId,
            binding.extraKeys,
            () => this._runLayoutHotkeyHandler(binding),
            { cooldown: binding.cooldown }
          );
        }
        continue;
      }
      // 提示文案与真实按键同源：有热键时覆盖 InputHints 的 PC 键名（手柄方案仍按手柄绑定反查）
      InputHints.merge({ [binding.action]: { pc: { key: text, kind: 'key' } } });
      if (binding.componentId === 'pc-jump') this.setLayoutJumpKey?.(key);
      this.inputManager.registerHotkey(
        binding.hotkeyId,
        [key, ...(binding.extraKeys || [])],
        () => this._runLayoutHotkeyHandler(binding),
        { cooldown: binding.cooldown }
      );
    }
  }

  _runLayoutHotkeyHandler(binding) {
    if (binding.gate && this[binding.gate]() !== true) return;
    this[binding.handler]?.();
  }

  loadGamepadConfig() {
    const gamepad = this.inputManager.gamepad;
    if (!gamepad || this._configLoadStarted) return Promise.resolve(null);
    this._configLoadStarted = true;
    const guard = (callback) => this.resourceScope.guard(callback);

    return fetch(this.configUrl)
      .then(guard((response) => response.ok ? response.json() : null))
      .then(guard((config) => {
        if (!config) return null;
        gamepad.applyConfig(config);
        if (typeof this.logger === 'function') this.logger();
        else this.logger?.log?.();
        return config;
      }))
      .catch(guard(() => null));
  }
}

export default SceneInputBindings;
