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

// 登录菜单核心：新档档案/项目配置与登录布局/系统菜单/登录手柄导航/启动菜单。抽取自 example/sanguo_zhangjiao/index.html，跨模块状态经 shell 宿主读写。
import { PlatformProfile } from '../../core/PlatformProfile.js';
import { GamepadManager } from '../../core/input/GamepadManager.js';
import { PadButton, SETTINGS_ACTION } from '../../core/input/Xbox360Profile.js';
import { AssetManager } from '../../core/AssetManager.js';
import { computeUiLayoutRect } from '../../ui/UILayoutLoader.js';

export function createLoginMenuCore(shell) {
const loginScreen = document.getElementById('login-screen');
const loginPanel = document.getElementById('login-panel');
const loginTitle = document.getElementById('login-title');
const loginSubtitle = document.getElementById('login-subtitle');
const loginDescription = document.getElementById('login-description');
const loginMessage = document.getElementById('login-message');

let newGameProfileOpener = null;
const NEW_GAME_DEFAULT_NICKNAME = '柔弱女子';

const newGameProfileModal = document.getElementById('new-game-profile-modal');
const newGameProfileConfirm = document.getElementById('new-game-profile-confirm');
const newGameProfileCancel = document.getElementById('new-game-profile-cancel');
const newGameProfileClose = document.getElementById('new-game-profile-close');
const newGameNickname = document.getElementById('new-game-nickname');
const newGameGenderFemale = document.getElementById('new-game-gender-female');
const newGameGenderMale = document.getElementById('new-game-gender-male');
const newGameGenderNote = document.getElementById('new-game-gender-note');

function applyNewGameProfile() {
    const nickname = newGameNickname.value.trim().slice(0, 16) || NEW_GAME_DEFAULT_NICKNAME;
    newGameNickname.value = nickname;
    shell.SelectedCharacterStore.set({ ...shell.SelectedCharacterStore.get(), name: nickname, gender: 'female' });
    return nickname;
}

newGameGenderFemale.addEventListener('change', () => {
    if (!newGameGenderFemale.checked) return;
    newGameGenderNote.textContent = '';
});
newGameGenderMale.addEventListener('change', () => {
    if (!newGameGenderMale.checked) return;
    newGameGenderFemale.checked = true;
    newGameGenderNote.textContent = '当前没有男角色的图片，只能选择女角色。';
});

function isNewGameProfileOpen() {
    return !newGameProfileModal.classList.contains('hidden');
}

function openNewGameProfile() {
    if (!newGameNickname.value.trim()) newGameNickname.value = NEW_GAME_DEFAULT_NICKNAME;
    newGameGenderFemale.checked = true;
    newGameGenderNote.textContent = '';
    newGameProfileOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    newGameProfileModal.classList.remove('hidden');
    newGameProfileModal.setAttribute('aria-hidden', 'false');
    menuPadIndex = 0;
    requestAnimationFrame(() => newGameNickname.focus());
}

function closeNewGameProfile({ restoreFocus = true } = {}) {
    const opener = newGameProfileOpener;
    newGameProfileModal.classList.add('hidden');
    newGameProfileModal.setAttribute('aria-hidden', 'true');
    newGameProfileOpener = null;
    menuPadIndex = 0;
    // 焦点不得留在 aria-hidden 弹窗内（无障碍警告）：关闭后统一移回可见的安全位置
    if (newGameProfileModal.contains(document.activeElement)) {
        refocusAfterModalClose(opener, restoreFocus);
        return;
    }
    if (restoreFocus && opener?.isConnected && !loginScreen.classList.contains('hidden')) opener.focus();
}

/** 弹窗关闭兜底：优先还原触发者（可见时），否则落到当前场景第一个可见的菜单动作按钮。 */
function refocusAfterModalClose(opener, restoreFocus) {
    if (restoreFocus && opener?.isConnected && !loginScreen.classList.contains('hidden')
      && opener.offsetParent !== null) {
        opener.focus();
        return;
    }
    focusFirstMenuAction();
}

/** 把焦点落到当前可见的第一个菜单动作按钮（按场景分列后登录/游戏内各不相同）。 */
function focusFirstMenuAction() {
    const fallback = Array.from(loginScreen.querySelectorAll('.login-action'))
        .find(button => button.offsetParent !== null && !button.disabled);
    (fallback || document.getElementById('login-start'))?.focus();
}

async function confirmNewGameProfile() {
    applyNewGameProfile();
    closeNewGameProfile({ restoreFocus: false });
    setLoginMessage('请选择手动存档栏位。');
    await shell.renderSaveSlots('new');
}

async function loadProjectConfig() {
    if (shell.projectConfig) return shell.projectConfig;
    try {
        const response = await fetch('game.project.json');
        if (response.ok) shell.projectConfig = await response.json();
    } catch (error) {
        console.warn('读取项目配置失败，使用登录页默认值', error);
    }
    return shell.projectConfig || {};
}

// 登录按钮统一 70% 半透明：hex(#rgb/#rrggbb) 转 rgba，其余格式（rgba/hsl 等已含透明度的写法）原样透传。
const LOGIN_BUTTON_BACKGROUND_ALPHA = 0.7;

function toTranslucentButtonBackground(color) {
    const value = String(color).trim();
    const hex = value.replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
        return `rgba(${parseInt(hex.slice(0, 2), 16)},${parseInt(hex.slice(2, 4), 16)},${parseInt(hex.slice(4, 6), 16)},${LOGIN_BUTTON_BACKGROUND_ALPHA})`;
    }
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
        return `rgba(${parseInt(hex[0] + hex[0], 16)},${parseInt(hex[1] + hex[1], 16)},${parseInt(hex[2] + hex[2], 16)},${LOGIN_BUTTON_BACKGROUND_ALPHA})`;
    }
    return value;
}

function applyLoginConfig(config = {}) {
    if (config.title) loginTitle.textContent = config.title;
    if (config.subtitle) loginSubtitle.textContent = config.subtitle;
    if (config.description) loginDescription.textContent = config.description;
    const showDescription = config.showDescription ?? config.showText ?? true;
    loginScreen.classList.toggle('text-hidden', showDescription === false);
    if (config.backgroundColor) loginScreen.style.backgroundColor = config.backgroundColor;
    if (config.backgroundImage) {
        const safeUrl = String(config.backgroundImage).replace(/["'()]/g, '');
        // 直连 DOM 的路径也走皮肤重写（setSkinRoot 启动期已置定模块级活动皮肤根）
        loginScreen.style.backgroundImage = `url("${AssetManager.skinPath(safeUrl)}")`;
    } else {
        loginScreen.style.backgroundImage = 'none';
    }
    if (config.textColor) {
        loginPanel.style.color = config.textColor;
        loginDescription.style.color = config.textColor;
    }
    if (config.titleColor) loginTitle.style.color = config.titleColor;
    loginPanel.style.removeProperty('background');
    if (config.panelColor) loginPanel.style.setProperty('--login-panel-color', config.panelColor);
    else loginPanel.style.removeProperty('--login-panel-color');
    if (config.buttonColor) {
        const buttonBackground = toTranslucentButtonBackground(config.buttonColor);
        document.querySelectorAll('.login-action').forEach(button => { button.style.background = buttonBackground; });
    }
}

// 登录页独立布局：PC 与 Android 分别由 UI 编辑器保存，
// 不与游戏内 PC/Android HUD 布局混用。
const LOGIN_LAYOUT_FILES = Object.freeze({
    desktop: 'LoginLayout.desktop.json',
    mobile: 'LoginLayout.mobile.json'
});
const LEGACY_LOGIN_LAYOUT_FILE = 'LoginLayout.json';
const loginLayouts = new Map();
/** 登录页组合涉及的元素（容器 + 文字组 + 继续游戏区块 + 登录提示）；打开系统菜单时统一还原内联样式。 */
const LOGIN_COMPOSITION_IDS = ['login-panel', 'login-title', 'login-subtitle', 'login-description', 'login-actions', 'login-message'];
/** applyLoginMenuAlign 写入的内联样式属性（与 clearLoginLayout 的还原项一一对应）。 */
const LOGIN_COMPOSITION_PROPERTIES = ['position', 'left', 'top', 'width', 'padding', 'margin', 'transition', 'text-align'];
/** UI 编辑器登录页布局未提供部件宽度时的回退设计宽度：文字组 / 继续游戏区块（同 .login-action）。 */
const LOGIN_TEXT_DESIGN_WIDTH = 480;
const LOGIN_BLOCK_DESIGN_WIDTH = 230;
/** 区块贴边对齐时保留的画面边距（设计像素，随 UI 缩放）。 */
const LOGIN_MENU_EDGE_MARGIN = 40;
/** 标题 / 副标题 / 区块共用的左右对齐取值。 */
const LOGIN_ALIGN_HORIZONTAL = ['left', 'center', 'right'];
/** 「继续游戏区块排列」合法取值（系统编辑器四行单选）；缺省或非法值回退居中。 */
const LOGIN_MENU_ALIGN = Object.freeze({
    vertical: ['top', 'middle', 'bottom'],
    horizontal: LOGIN_ALIGN_HORIZONTAL,
    titleAlign: LOGIN_ALIGN_HORIZONTAL,
    subtitleAlign: LOGIN_ALIGN_HORIZONTAL
});

function getLoginLayoutPlatform() {
    return PlatformProfile.isMobile ? 'mobile' : 'desktop';
}

async function loadLoginLayout(platform) {
    const cached = loginLayouts.get(platform);
    if (cached) return cached;
    const fileNames = [LOGIN_LAYOUT_FILES[platform], LEGACY_LOGIN_LAYOUT_FILE];
    for (const fileName of fileNames) {
        try {
            const response = await fetch(`config/${fileName}`);
            if (!response.ok) continue;
            const loaded = await response.json();
            if (!Array.isArray(loaded?.components)) continue;
            loginLayouts.set(platform, loaded);
            return loaded;
        } catch (_error) {
            // 文件不存在或读取失败时继续尝试兼容布局；都没有时按默认宽度排版（见 applyLoginMenuAlign）。
        }
    }
    return null;
}

function clearLoginLayout() {
    // 用户裁定：游戏内系统菜单不要登录页背景（标题图/遮罩残留），只留弹窗
    loginScreen.style.removeProperty('background-color');
    loginScreen.style.removeProperty('background-image');
    // 登录页组合的内联排版全部还原（系统菜单回 CSS 居中小面板）。不含 display：
    // .login-actions 的 display:grid 同时是游戏内系统菜单按钮的显示来源，不能清。
    for (const id of LOGIN_COMPOSITION_IDS) {
        const element = document.getElementById(id);
        if (!element) continue;
        for (const property of LOGIN_COMPOSITION_PROPERTIES) {
            element.style.removeProperty(property);
        }
    }
}

function getLoginMenuAlign() {
    const menuAlign = shell.projectConfig?.system?.login?.menuAlign;
    const pick = (axis, fallback) => (LOGIN_MENU_ALIGN[axis].includes(menuAlign?.[axis]) ? menuAlign[axis] : fallback);
    const horizontal = pick('horizontal', 'center');
    return {
        vertical: pick('vertical', 'middle'),
        horizontal,
        // 标题/副标题未单独配置时跟随区块的左右对齐
        titleAlign: pick('titleAlign', horizontal),
        subtitleAlign: pick('subtitleAlign', horizontal)
    };
}

/**
 * 登录页组合排版（2026-12-07 用户裁定）：标题/副标题/文字描述排在「继续游戏区块」正上方，
 * 区块按系统编辑器「继续游戏区块排列」对齐画面（竖直 上/中/下 × 左右 左/中/右），
 * 标题/副标题可各自选择左/中/右对齐（未配置时跟随区块），文字描述与区块共享对齐边。
 * 宽度取 UI 编辑器登录页布局的设计宽度 × scale（只缩不放，
 * 与游戏内 UI 同一套缩放），高度随内容自然撑开；元素本身不再按布局坐标逐个定位。
 */
function applyLoginMenuAlign(loginLayout, width, height) {
    const componentMap = new Map((loginLayout?.components || []).map(component => [component.id, component]));
    // 复用 UI 布局的统一缩放：整幅画布组件求出的 scale 即登录页缩放比
    const scale = computeUiLayoutRect({ wPct: 1, hPct: 1 }, loginLayout?.canvas || null, width, height).scale;
    const designWidth = id => Number(componentMap.get(id)?.width) || 0;
    const textWidth = Math.max(
        designWidth('login-title'), designWidth('login-subtitle'), designWidth('login-description')
    ) || LOGIN_TEXT_DESIGN_WIDTH;
    const blockWidth = designWidth('login-actions') || LOGIN_BLOCK_DESIGN_WIDTH;
    const align = getLoginMenuAlign();
    const columnWidth = Math.round(Math.max(textWidth, blockWidth) * scale);
    const margin = Math.round(LOGIN_MENU_EDGE_MARGIN * scale);

    // 横向：组合框贴齐对齐边；文字组占满组合框宽度，靠 text-align 各自对齐
    loginPanel.style.position = 'absolute';
    loginPanel.style.margin = '0';
    loginPanel.style.padding = '0';
    loginPanel.style.width = `${columnWidth}px`;
    // 容器自带 width 过渡：排版期间关闭，保证下方高度测量基于最终宽度
    loginPanel.style.transition = 'none';
    loginPanel.style.left = `${Math.round(align.horizontal === 'left' ? margin
        : align.horizontal === 'right' ? width - columnWidth - margin
            : (width - columnWidth) / 2)}px`;
    const actions = document.getElementById('login-actions');
    // 标题/副标题各自对齐；文字描述与登录提示跟随区块的左右对齐
    const textAlignById = {
        'login-title': align.titleAlign,
        'login-subtitle': align.subtitleAlign,
        'login-description': align.horizontal,
        'login-message': align.horizontal
    };
    for (const [id, textAlign] of Object.entries(textAlignById)) {
        const element = document.getElementById(id);
        if (element) element.style.textAlign = textAlign;
    }
    actions.style.display = 'grid';
    actions.style.width = `${Math.round(blockWidth * scale)}px`;
    actions.style.marginLeft = align.horizontal === 'right' ? 'auto' : '0';
    actions.style.marginRight = align.horizontal === 'left' ? '0' : 'auto';

    // 纵向：区块本身对齐上/中/下，文字组悬于其上方；组合整体夹在画面边距与页脚之间
    const blockHeight = actions.offsetHeight;
    const blockTop = align.vertical === 'top' ? margin
        : align.vertical === 'bottom' ? height - margin - blockHeight
            : (height - blockHeight) / 2;
    const footer = document.getElementById('login-footer');
    const footerTop = footer?.getClientRects().length
        ? footer.getBoundingClientRect().top - loginScreen.getBoundingClientRect().top
        : height;
    const maxTop = Math.max(margin, Math.min(height - margin, footerTop - margin) - loginPanel.offsetHeight);
    loginPanel.style.top = `${Math.round(Math.min(Math.max(blockTop - actions.offsetTop, margin), maxTop))}px`;
}

/** 应用登录页组合排版；游戏内系统菜单回退 CSS 居中小面板。独立存档弹窗不参与登录页布局。 */
async function applyLoginLayout() {
    if (loginScreen.classList.contains('in-game')) {
        clearLoginLayout();
        return false;
    }
    const loginLayout = await loadLoginLayout(getLoginLayoutPlatform());
    applyLoginMenuAlign(
        loginLayout,
        loginScreen.clientWidth || window.innerWidth,
        loginScreen.clientHeight || window.innerHeight
    );
    return true;
}

// 系统菜单打开/关闭时，自动在响应式布局与编辑器登录布局之间切换。
const refreshLoginLayout = () => { void applyLoginLayout(); };
new MutationObserver(refreshLoginLayout)
    .observe(loginPanel, { attributes: true, attributeFilter: ['class'] });
new MutationObserver(refreshLoginLayout)
    .observe(loginScreen, { attributes: true, attributeFilter: ['class'] });

function setLoginMessage(message = '') {
    loginMessage.textContent = message;
    if (!shell.savePickerModal.classList.contains('hidden')) shell.savePickerMessage.textContent = message;
}

async function openSystemMenu() {
    shell.closeSavePicker({ restoreFocus: false });
    // 用户裁定：开启/关闭系统菜单与存档列表不再触发自动存档（节奏=每 5 分钟定时 + 每次场景切换）
    if (shell.gameStarted) {
        shell.scene?.pause?.();
        loginScreen.classList.add('in-game');
    } else {
        loginScreen.classList.remove('in-game');
    }
    // 存储读取失败不得中断菜单初始化（否则登录界面残缺），仅禁用「继续游戏」并给出提示。
    try {
        await shell.refreshContinueGameAction();
    } catch (error) {
        console.error('读取存档列表失败', error);
        const continueButton = document.getElementById('login-continue');
        if (continueButton) {
            continueButton.disabled = true;
            continueButton.title = '存档列表读取失败';
        }
    }
    setLoginMessage('');
    // 打开时 Start 正处于按下状态（menuStartWasDown=true）：松开前不会被误判为
    // "再按关闭"；关闭由下一次 START 按下边沿触发，与按压时长无关。
    menuPadArmed = true;
    menuStartWasDown = true;
    menuPadCancelHandled = false;
    menuPadDirection = 0;
    menuPadIndex = 0;
    menuPadLastStepAt = 0;
    loginScreen.classList.remove('hidden');
    // 游戏内「开始游戏/继续游戏」已按场景隐藏，焦点落到第一个可见可用选项
    focusFirstMenuAction();
    resumeLoginGamepadPolling();
}

function closeSystemMenu() {
    if (!shell.gameStarted) return;
    pauseLoginGamepadPolling();
    shell.closeSavePicker({ restoreFocus: false });
    loginScreen.classList.add('hidden');
    loginScreen.classList.remove('in-game');
    shell.scene?.resume?.();
    shell.lastTime = performance.now();
}

async function exitGame() {
    await shell.autoSaveCurrentGame({ reason: 'exit' });
    const app = globalThis.Capacitor?.Plugins?.App;
    if (app?.exitApp) {
        app.exitApp();
        return;
    }
    window.close();
    setLoginMessage('浏览器不允许网页主动关闭，请关闭当前标签页。');
}

document.getElementById('login-start').addEventListener('click', () => {
    setLoginMessage('请设置昵称与性别。');
    openNewGameProfile();
});

// 读取存档（2026-12-20 修复：登录菜单的「读取存档」按钮此前从未接线，点击无反应，
// 表现为「没有存档」——存档数据本身完好，弹窗内核的 continue 模式一直都在）
document.getElementById('login-read-save').addEventListener('click', async () => {
    setLoginMessage('请选择要读取的存档栏位。');
    await shell.renderSaveSlots('continue');
});

document.getElementById('login-return-game').addEventListener('click', closeSystemMenu);

newGameProfileConfirm.addEventListener('click', confirmNewGameProfile);
newGameProfileCancel.addEventListener('click', () => closeNewGameProfile());
newGameProfileClose.addEventListener('click', () => closeNewGameProfile());
newGameProfileModal.addEventListener('click', event => {
    if (event.target === newGameProfileModal) closeNewGameProfile();
});
newGameNickname.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
        event.preventDefault();
        confirmNewGameProfile();
    }
});

document.getElementById('login-exit').addEventListener('click', exitGame);
document.getElementById('login-close').addEventListener('click', closeSystemMenu);
window.addEventListener('keydown', event => {
    if (loginScreen.classList.contains('hidden')) return;
    if (shell.isOverwriteConfirmationOpen()) {
        if (event.key === 'Escape') {
            event.preventDefault();
            shell.settleOverwriteConfirmation(false);
        } else if (event.key === 'Tab') {
            event.preventDefault();
            const buttons = [shell.overwriteConfirmAccept, shell.overwriteConfirmCancel];
            const currentIndex = buttons.indexOf(document.activeElement);
            const step = event.shiftKey ? -1 : 1;
            const nextIndex = (currentIndex + step + buttons.length) % buttons.length;
            buttons[nextIndex].focus();
        }
        return;
    }
    if (event.key !== 'Escape') return;
    if (isNewGameProfileOpen()) {
        event.preventDefault();
        closeNewGameProfile();
        return;
    }
    if (shell.isSavePickerOpen()) {
        event.preventDefault();
        shell.closeSavePicker();
        return;
    }
    if (loginScreen.classList.contains('in-game')) {
        event.preventDefault();
        closeSystemMenu();
    }
});

// 登录层不依赖活动场景，但复用正式 GamepadManager、Xbox360Profile 与项目绑定配置。
let menuPadArmed = false;
let menuPadCancelHandled = false; // cancel（B/RS）「按住即触发一次」标记：松开前不重复触发
let menuStartWasDown = false;     // START 上帧状态：菜单打开时按住 Start，松开前不误判"再按关闭"
let menuPadLastStepAt = 0;        // 摇杆步进冷却：防真机摇杆死区边缘抖动导致焦点乱跳
let menuPadDirection = 0;
let menuPadIndex = 0;
let loginGamepadManager = null;
let loginGamepadRafId = null;
let loginGamepadGeneration = 0;
let loginGamepadPollingRequested = false;
let loginGamepadInitPromise = null;
let loginGamepadActionButtons = { confirm: [], cancel: [], settings: [] };

function refreshLoginGamepadActionButtons() {
    const bindings = loginGamepadManager?.getBindings?.() || {};
    const findButtons = action => Object.entries(bindings)
        .filter(([, boundAction]) => boundAction === action)
        .map(([index]) => Number(index))
        .filter(Number.isInteger);
    loginGamepadActionButtons = {
        confirm: findButtons('e'),
        cancel: findButtons('escape'),
        settings: findButtons(SETTINGS_ACTION)
    };
}

function resetLoginGamepadNavigation() {
    menuPadArmed = false;
    menuPadDirection = 0;
}

function isAnyMenuButtonDown(indices) {
    return indices.some(index => loginGamepadManager?.isButtonDown(index));
}

function isAnyMenuButtonPressed(indices) {
    return indices.some(index => loginGamepadManager?.isButtonPressed(index));
}

// 菜单按钮集缓存（2026-12-04）：手柄轮询每帧 querySelectorAll('.login-action') +
// offsetParent 读取（强制布局）——菜单结构变化频率极低，按 250ms 降频重建，帧内复用。
let menuActionButtons = [];
let menuActionCacheAt = 0;
function getMenuActionButtons() {
    const now = performance.now();
    if (now - menuActionCacheAt < 250) return menuActionButtons;
    menuActionCacheAt = now;
    menuActionButtons = Array.from(loginScreen.querySelectorAll('.login-action'))
        .filter(button => button.offsetParent !== null && !button.disabled && button.isConnected);
    return menuActionButtons;
}

function scheduleLoginGamepadPoll() {
    if (!loginGamepadPollingRequested || !loginGamepadManager || loginGamepadRafId !== null) return;
    const generation = loginGamepadGeneration;
    loginGamepadRafId = requestAnimationFrame(() => pollLoginGamepad(generation));
}

function pollLoginGamepad(generation) {
    loginGamepadRafId = null;
    if (generation !== loginGamepadGeneration || !loginGamepadPollingRequested || !loginGamepadManager) return;

    const connected = loginGamepadManager.poll();
    if (!loginScreen.classList.contains('hidden') && connected) {
        // START 纯开关：菜单可见时再按下的边沿 → 关闭最上层（与按压时长完全无关）。
        // 打开由游戏输入侧负责（scene 运行时 toggle），打开后 scene 已 pause，
        // 所以"再按关闭"必须在这里处理。
        const startDown = loginGamepadManager.isButtonDown(PadButton.START);
        const startPressedEdge = startDown && !menuStartWasDown;
        menuStartWasDown = startDown;

        const move = loginGamepadManager.getMoveVector();
        const direction = move.y < 0 ? -1 : (move.y > 0 ? 1 : 0);
        const isConfirmingOverwrite = shell.isOverwriteConfirmationOpen();
        const isEditingProfile = !isConfirmingOverwrite && isNewGameProfileOpen();
        const isPickingSave = !isConfirmingOverwrite && shell.saveSlotsElement.classList.contains('visible');
        const active = isConfirmingOverwrite
            ? [shell.overwriteConfirmAccept, shell.overwriteConfirmCancel]
            : isPickingSave
                ? [shell.saveSlotConfirm]
                : isEditingProfile
                    ? [newGameProfileConfirm, newGameProfileCancel]
                    : getMenuActionButtons();

        // 菜单可见即武装：不存在"摇杆偏转/瞬断导致 armed 无法恢复"的死锁，
        // 摇杆随时可用（防误触由 START 边沿语义与步进冷却保证）。
        menuPadArmed = true;

        if (startPressedEdge) {
            // 再按 START：关最上层（确认弹窗 → 存档弹窗 → 系统菜单）
            menuPadCancelHandled = false;
            if (isConfirmingOverwrite) shell.settleOverwriteConfirmation(false);
            else if (isPickingSave) shell.closeSavePicker();
            else if (isEditingProfile) closeNewGameProfile();
            else if (loginScreen.classList.contains('in-game')) closeSystemMenu();
        } else {
            if (active.length > 0) menuPadIndex = Math.min(menuPadIndex, active.length - 1);
            else menuPadIndex = 0;

            // 摇杆离散步进 + 冷却：死区边缘抖动不会导致焦点乱跳
            const stepReady = performance.now() - menuPadLastStepAt > 180;
            if (stepReady && direction && direction !== menuPadDirection) {
                if (isPickingSave) {
                    const options = shell.getSavePickerEntries().filter(entry => !entry.disabled);
                    if (options.length > 0) {
                        const currentIndex = options.findIndex(entry => entry.value === shell.getSelectedSaveValue());
                        const baseIndex = currentIndex >= 0 ? currentIndex : 0;
                        const nextIndex = (baseIndex + direction + options.length) % options.length;
                        const nextEntry = options[nextIndex];
                        if (nextEntry) {
                            shell.selectSaveEntry(nextEntry.value, { focus: true });
                            menuPadLastStepAt = performance.now();
                        }
                    }
                } else if (active.length) {
                    menuPadIndex = (menuPadIndex + direction + active.length) % active.length;
                    active[menuPadIndex].focus();
                    menuPadLastStepAt = performance.now();
                }
            }

            if (isAnyMenuButtonPressed(loginGamepadActionButtons.confirm)) {
                if (isConfirmingOverwrite) active[menuPadIndex]?.click();
                else if (isPickingSave) shell.handleSavePickerConfirm();
                else active[menuPadIndex]?.click();
            }

            // cancel（B/RS）「按住即触发一次」：poll 空窗期的按下-释放不会错过
            const cancelHeld = loginGamepadManager.isButtonDown(PadButton.B)
                || isAnyMenuButtonDown(loginGamepadActionButtons.cancel);
            const cancelPressed = cancelHeld && !menuPadCancelHandled;
            if (cancelPressed) {
                menuPadCancelHandled = true;
                if (isConfirmingOverwrite) shell.settleOverwriteConfirmation(false);
                else if (isPickingSave) shell.closeSavePicker();
                else if (isEditingProfile) closeNewGameProfile();
                else if (loginScreen.classList.contains('in-game')) closeSystemMenu();
            } else if (!cancelHeld) {
                menuPadCancelHandled = false; // 松开即重置，下次按住可再次触发
            }
        }
        menuPadDirection = direction;
    } else {
        resetLoginGamepadNavigation();
    }
    scheduleLoginGamepadPoll();
}

async function initializeLoginGamepad() {
    if (loginGamepadManager) return loginGamepadManager;
    if (loginGamepadInitPromise) return loginGamepadInitPromise;
    const generation = loginGamepadGeneration;
    const manager = new GamepadManager();
    const pending = (async () => {
        try {
            const response = await fetch('./config/gamepad.json');
            if (response.ok) manager.applyConfig(await response.json());
            else console.warn('登录页手柄配置加载失败', { status: response.status });
        } catch (error) {
            console.warn('登录页手柄配置加载失败，沿用框架默认绑定', error);
        }
        if (generation !== loginGamepadGeneration) {
            manager.destroy();
            return null;
        }
        loginGamepadManager = manager;
        refreshLoginGamepadActionButtons();
        scheduleLoginGamepadPoll();
        return manager;
    })();
    loginGamepadInitPromise = pending;
    try {
        return await pending;
    } finally {
        if (loginGamepadInitPromise === pending) loginGamepadInitPromise = null;
    }
}

function resumeLoginGamepadPolling() {
    loginGamepadPollingRequested = true;
    if (!loginGamepadManager) void initializeLoginGamepad();
    else scheduleLoginGamepadPoll();
}

function pauseLoginGamepadPolling() {
    loginGamepadPollingRequested = false;
    if (loginGamepadRafId !== null) cancelAnimationFrame(loginGamepadRafId);
    loginGamepadRafId = null;
    resetLoginGamepadNavigation();
}

function destroyLoginGamepad() {
    loginGamepadGeneration += 1;
    pauseLoginGamepadPolling();
    loginGamepadManager?.destroy();
    loginGamepadManager = null;
    loginGamepadActionButtons = { confirm: [], cancel: [], settings: [] };
}

void initializeLoginGamepad();
globalThis.__openSystemMenu = openSystemMenu;
window.addEventListener('pagehide', () => {
    destroyLoginGamepad();
    void shell.autoSaveCurrentGame({ reason: 'pagehide' });
});
window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    if (!loginScreen.classList.contains('hidden')) resumeLoginGamepadPolling();
    else void initializeLoginGamepad();
});

async function bootGameMenu() {
    const project = await loadProjectConfig();
    // 换肤：登录页先于游戏 boot 渲染，此处按 URL/localStorage > 项目默认（system.assetSkin）提前置定活动皮肤根
    const startupSkin = AssetManager.resolveStartupSkin() ?? project.system?.assetSkin;
    if (startupSkin) AssetManager.activateSkin(startupSkin);
    applyLoginConfig(project.system?.login || {});
    await applyLoginLayout();
    const rawCommand = sessionStorage.getItem('yijian18:boot-command');
    if (rawCommand) {
        sessionStorage.removeItem('yijian18:boot-command');
        try {
            const command = JSON.parse(rawCommand);
            if (command.mode === 'new' && command.profile) {
                shell.SelectedCharacterStore.set(command.profile);
            }
            const selection = command.selection || { kind: 'manual', index: command.slotIndex || 1 };
            shell.startGameFromSelection(command.mode, selection);
            return;
        } catch (_error) { /* 回到登录界面 */ }
    }
    shell.loadingScreen.style.display = 'none';
    openSystemMenu();

    // 页面加载完成后显示 login-actions
    requestAnimationFrame(() => {
        const loginActions = document.querySelector('.login-actions');
        if (loginActions) {
            loginActions.style.display = 'grid';
            requestAnimationFrame(() => {
                loginActions.style.opacity = '1';
            });
        }
    });
}

    function armMenuPadNavigation() {
        menuPadArmed = true;
        menuPadDirection = 0;
        menuPadIndex = 0;
    }

    function resetMenuPadIndex() {
        menuPadIndex = 0;
    }

    return {
        loginScreen,
        loginMessage,
        setLoginMessage,
        loadProjectConfig,
        applyLoginLayout,
        openSystemMenu,
        armMenuPadNavigation,
        resetMenuPadIndex,
        pauseLoginGamepadPolling,
        bootGameMenu
    };
}
