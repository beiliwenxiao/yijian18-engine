/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { Logger } from './Logger.js';
import { GamepadManager } from './input/GamepadManager.js';
import { InputHints } from './input/InputHints.js';

/** 触摸位移超过该值（逻辑像素）视为滑动，取消长按资格 */
const TOUCH_MOVE_CANCEL_PX = 24;

/**
 * 输入管理器
 * 统一处理键盘、鼠标、手柄输入
 */
export class InputManager {
    constructor(canvas) {
        this.canvas = canvas;
        
        // 键盘状态缓存
        this.keys = new Map();
        this.keysPressed = new Map(); // 本帧按下的键
        this.keysReleased = new Map(); // 本帧释放的键
        
        // 手柄状态（独立存放，查询时与键盘取或；不写进 keys 以免干扰键盘的按下/释放判定）
        this.gamepad = new GamepadManager();
        this._padDown = new Set();
        this._padPressed = new Set();
        this._padReleased = new Set();
        this._padMouseButtons = new Set();   // 手柄注入的虚拟鼠标按键
        this._padCursorActive = false;       // 本帧准星是否由右摇杆控制
        this._padPolledThisFrame = false;    // 帧守卫：本帧是否已轮询手柄
        
        // 手柄虚拟准星：以画面中心（≈玩家所在处，相机跟随）为原点，右摇杆偏移出瞄准点
        this.gamepadCursorRadius = 150;
        this.gamepadEnabled = true;
        
        // 鼠标状态
        this.mouse = {
            x: 0,
            y: 0,
            worldX: 0,
            worldY: 0,
            isDown: false,
            button: -1,
            buttons: new Set(),  // 当前按住的所有按键（支持同时按住左右键）
            clicked: false,
            clickedButton: -1,    // 本次按下沿的按钮；mouseup 先于游戏帧时仍可正确识别右键
            released: false,
            releasedButton: -1,   // 本次松开沿的按钮（release-based 手势：右键松开才执行军令，见 M15）
            handled: false,  // 标记点击事件是否已被处理（用于 UI 点击阻止）
            pressHandled: false, // 本次按住期间是否被 UI 消费过（按住--松开跨帧，handled 帧末会清）
            isTouch: false,  // 最近一次指针按下是否来自触屏（供 InputActionRouter 标记设备）
            dragged: false   // 本次按下后是否移动超过点击阈值（区分点击与拖动）
        };

        // 滚轮累计量：面板每帧 consumeWheelDelta() 取走；帧末 update() 清空，避免跨帧串味。
        this.wheelDelta = { x: 0, y: 0 };

        // 触摸长按状态：记录按住起点（时间+位置），供 UI 长按手势判定（如技能槽长按装配）。
        // 位移超过 TOUCH_MOVE_CANCEL_PX 视为滑动，取消长按资格。
        this.touch = {
            startedAt: 0,
            startX: 0,
            startY: 0,
            moved: false,
            // 当前所有触点的逻辑坐标（identifier → {x,y}），供双指缩放等手势读取。
            points: new Map()
        };
        
        // 键位映射
        this.keyMap = {
            // 移动键
            'w': 'up',
            'W': 'up',
            'ArrowUp': 'up',
            's': 'down',
            'S': 'down',
            'ArrowDown': 'down',
            'a': 'left',
            'A': 'left',
            'ArrowLeft': 'left',
            'd': 'right',
            'D': 'right',
            'ArrowRight': 'right',
            
            // 技能键
            '1': 'skill1',
            '2': 'skill2',
            '3': 'skill3',
            '4': 'skill4',
            '5': 'skill5',
            '6': 'skill6',
            '7': 'skill7',
            
            // 其他功能键
            ' ': 'space',
            'Escape': 'escape',
            'Enter': 'enter',
            'Shift': 'shift',
            'Control': 'ctrl',
            'Tab': 'tab',
            // 注意：m, h, r 等字母键不需要映射，直接使用原始键名
        };
        
        // 相机偏移（用于坐标转换）
        this.cameraX = 0;
        this.cameraY = 0;
        this.cameraZoom = 1;
        
        // 快捷键注册表
        // Map<key, Array<{ id, callback, cooldown, lastTriggerTime }>>
        this.hotkeys = new Map();
        
        // 指针坐标变换钩子（用于页面被 CSS 旋转/缩放时修正触摸与鼠标坐标）
        // 形如 (clientX, clientY) => ({ x, y })，返回 Canvas 像素坐标；返回 null 则走默认 rect 计算
        this.pointerTransform = null;

        // 触屏设备判定（构造时一次）：安卓/平板战斗瞄准走触屏分支（软锁定+手指控制）
        this._isTouchDevice = (typeof window !== 'undefined'
          && (('ontouchstart' in window) || (navigator.maxTouchPoints > 0))) || false;

        // 初始化事件监听
        this.initEventListeners();
    }

    /**
     * 设置指针坐标变换钩子
     * @param {Function|null} fn - (clientX, clientY) => ({x, y}) | null
     */
    setPointerTransform(fn) {
        this.pointerTransform = (typeof fn === 'function') ? fn : null;
    }

    /**
     * 当前环境是否触屏设备（安卓/平板）。构造时判定一次；
     * 供战斗瞄准等系统区分触屏与键鼠行为（触屏无方向操作时启用软锁定）。
     * @returns {boolean}
     */
    isTouchDevice() {
        return this._isTouchDevice === true;
    }

    /**
     * 初始化事件监听器
     */
    initEventListeners() {
        // 保存稳定监听引用，确保 destroy() 能精确解除，场景重入不会累积输入处理器。
        this._eventHandlers = {
            keydown: (e) => this.handleKeyDown(e),
            keyup: (e) => this.handleKeyUp(e),
            mousedown: (e) => this.handleMouseDown(e),
            mouseup: (e) => this.handleMouseUp(e),
            mousemove: (e) => this.handleMouseMove(e),
            wheel: (e) => this.handleWheel(e),
            contextmenu: (e) => e.preventDefault(),
            touchstart: (e) => this.handleTouchStart(e),
            touchend: (e) => this.handleTouchEnd(e),
            touchmove: (e) => this.handleTouchMove(e),
            // 系统手势/来电等会取消触摸；按抬针处理，避免触点表残留导致双指状态卡死。
            touchcancel: (e) => this.handleTouchEnd(e),
            // 指针在画布外释放/窗口失焦时也必须解除按住，避免拖拽状态卡死。
            windowMouseUp: (e) => {
                if ((e.buttons || 0) === 0) {
                    this.releasePointerState({ keepClick: e.target === this.canvas });
                }
            },
            windowBlur: () => this.releasePointerState({ keepClick: false })
        };

        window.addEventListener('keydown', this._eventHandlers.keydown);
        window.addEventListener('keyup', this._eventHandlers.keyup);
        window.addEventListener('mouseup', this._eventHandlers.windowMouseUp);
        window.addEventListener('blur', this._eventHandlers.windowBlur);
        
        Logger.log('InputManager: 键盘事件监听器已绑定到 window');
        
        this.canvas.addEventListener('mousedown', this._eventHandlers.mousedown);
        this.canvas.addEventListener('mouseup', this._eventHandlers.mouseup);
        this.canvas.addEventListener('mousemove', this._eventHandlers.mousemove);
        this.canvas.addEventListener('wheel', this._eventHandlers.wheel, { passive: true });
        this.canvas.addEventListener('contextmenu', this._eventHandlers.contextmenu);
        // 世界触摸必须拦截浏览器滚动、缩放与合成鼠标事件；处理器会调用 preventDefault()，因此不能注册为 passive。
        this.canvas.addEventListener('touchstart', this._eventHandlers.touchstart, { passive: false });
        this.canvas.addEventListener('touchend', this._eventHandlers.touchend, { passive: false });
        this.canvas.addEventListener('touchmove', this._eventHandlers.touchmove, { passive: false });
        this.canvas.addEventListener('touchcancel', this._eventHandlers.touchcancel, { passive: false });
        
        Logger.log('InputManager: Event listeners initialized');
    }

    /**
     * 将物理字母键归一化为稳定小写虚拟键。
     * KeyboardEvent.key 会受 Caps Lock、Shift、键盘布局和输入法组合状态影响；
     * 游戏操作优先使用 code，修饰键语义仍由独立状态表达。
     */
    _normalizeKeyboardKey(event) {
        const key = event?.key || '';
        const code = event?.code || '';
        const physicalLetter = /^Key[A-Z]$/.test(code)
            ? code.slice(3).toLowerCase()
            : null;
        const canonicalKey = physicalLetter
            || (/^[A-Za-z]$/.test(key) ? key.toLowerCase() : key);
        return this.keyMap[canonicalKey] || canonicalKey;
    }

    /**
     * 处理键盘按下事件
     */
    handleKeyDown(event) {
        const key = event.key;
        const isDebugPanelKey = key === '`' || event.code === 'Backquote';
        // 反引号单独归一化；字母键统一使用物理 code，避免 Caps Lock/输入法改变操作键。
        const mappedKey = isDebugPanelKey ? '`' : this._normalizeKeyboardKey(event);
        const wasDown = this.keys.get(mappedKey) === true;
        
        // 如果键已经按下，不重复触发
        if (!wasDown) {
            this.keysPressed.set(mappedKey, true);
        }
        
        this.keys.set(mappedKey, true);

        // 键盘输入 → 切回 PC 方案
        InputHints.notifyMouseOrKeyboard();

        // 调试面板快捷键诊断：确认浏览器事件是否到达 InputManager，以及是否写入本帧按下状态
        if (isDebugPanelKey) {
            Logger.log('[InputManager][DebugPanel] 收到反引号 keydown', {
                key,
                code: event.code,
                repeat: event.repeat,
                mappedKey,
                wasDown,
                pressedThisFrame: this.keysPressed.get(mappedKey) === true,
                activeElement: document.activeElement?.tagName || null
            });
        }
        
        // 阻止游戏快捷键的浏览器默认行为。
        // F1 不再被游戏占用，完整交回系统/浏览器帮助。
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Tab'].includes(key) || isDebugPanelKey) {
            event.preventDefault();
            if (isDebugPanelKey) {
                Logger.log('[InputManager][DebugPanel] 已阻止反引号键默认行为', {
                    defaultPrevented: event.defaultPrevented
                });
            }
        }
    }

    /**
     * 处理键盘释放事件
     */
    handleKeyUp(event) {
        const key = event.key;
        const isDebugPanelKey = key === '`' || key === '~' || event.code === 'Backquote';
        const mappedKey = isDebugPanelKey ? '`' : this._normalizeKeyboardKey(event);
        
        this.keys.set(mappedKey, false);
        this.keysReleased.set(mappedKey, true);
    }

    /**
     * 处理鼠标按下事件
     */
    handleMouseDown(event) {
        if (event.button === 1 && event.cancelable !== false) event.preventDefault?.();
        this.updateMousePosition(event);
        this.mouse.isTouch = false;
        this.mouse.isDown = true;
        this.mouse.button = event.button;
        this.mouse.clickedButton = event.button;
        this.mouse.buttons.add(event.button);
        this.mouse.clicked = true;
        this.mouse.pressHandled = false;
        this.mouse.dragged = false;
        this.mouse.downX = this.mouse.x;
        this.mouse.downY = this.mouse.y;
        this.mouse.ctrlKey = event.ctrlKey;
        // 鼠标点击 → 切回 PC 方案（手柄插着但玩家改用鼠标了）
        InputHints.notifyMouseOrKeyboard();
    }

    /**
     * 处理滚轮事件（只累计，由面板按帧消费）
     */
    handleWheel(event) {
        const scale = event.deltaMode === 1 ? 16 : (event.deltaMode === 2 ? 400 : 1);
        this.wheelDelta.x += (Number(event.deltaX) || 0) * scale;
        this.wheelDelta.y += (Number(event.deltaY) || 0) * scale;
    }

    /**
     * 取走本帧累计的滚轮量（同一帧只应有一个消费者）
     * @returns {{x:number, y:number}}
     */
    consumeWheelDelta() {
        const delta = { x: this.wheelDelta.x, y: this.wheelDelta.y };
        this.wheelDelta.x = 0;
        this.wheelDelta.y = 0;
        return delta;
    }

    /**
     * 解除按住状态（画布外释放或窗口失焦）。
     * keepClick=true 时保留本帧的 clicked 标记，供轮询型 UI 处理"快速点击"。
     */
    releasePointerState({ keepClick = true } = {}) {
        this.mouse.isDown = false;
        this.mouse.button = -1;
        this.mouse.buttons.delete(0);
        this.mouse.buttons.delete(2);
        this.touch.startedAt = 0;
        if (!keepClick) {
            this.mouse.clicked = false;
            this.mouse.clickedButton = -1;
            this.mouse.dragged = false;
            this.touch.points?.clear();
        }
    }

    /**
     * 处理鼠标释放事件
     */
    handleMouseUp(event) {
        this.updateMousePosition(event);
        this.mouse.released = true;
        this.mouse.releasedButton = event.button;
        this.mouse.buttons.delete(event.button);
        this.mouse.isDown = this.mouse.buttons.size > 0;
        // button 仍指向剩余按住的按键（若有），否则置为 -1
        this.mouse.button = this.mouse.buttons.size > 0
            ? Array.from(this.mouse.buttons)[this.mouse.buttons.size - 1]
            : -1;
    }

    /**
     * 处理鼠标移动事件
     */
    handleMouseMove(event) {
        this.updateMousePosition(event);
        if (this.mouse.isDown && !this.mouse.dragged) {
            const dx = this.mouse.x - (this.mouse.downX ?? this.mouse.x);
            const dy = this.mouse.y - (this.mouse.downY ?? this.mouse.y);
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this.mouse.dragged = true;
        }
    }

    /**
     * 更新鼠标位置
     */
    updateMousePosition(event) {
        if (this.pointerTransform) {
            const p = this.pointerTransform(event.clientX, event.clientY);
            if (p) {
                this.mouse.x = p.x;
                this.mouse.y = p.y;
                this.mouse.worldX = this.mouse.x / this.cameraZoom + this.cameraX;
                this.mouse.worldY = this.mouse.y / this.cameraZoom + this.cameraY;
                return;
            }
        }
        const rect = this.canvas.getBoundingClientRect();
        
        // CSS 像素始终映射到项目逻辑坐标；DPR backing 只提升清晰度，不参与输入语义。
        const logicalWidth = Number(this.canvas.logicalWidth) || this.canvas.width;
        const logicalHeight = Number(this.canvas.logicalHeight) || this.canvas.height;
        this.mouse.x = (event.clientX - rect.left) / rect.width * logicalWidth;
        this.mouse.y = (event.clientY - rect.top) / rect.height * logicalHeight;
        
        // 转换为游戏世界坐标
        this.mouse.worldX = this.mouse.x / this.cameraZoom + this.cameraX;
        this.mouse.worldY = this.mouse.y / this.cameraZoom + this.cameraY;
    }

    /**
     * 处理触摸开始事件
     */
    handleTouchStart(event) {
        event.preventDefault();
        this._syncTouchPoints(event.touches);
        if (event.touches.length > 0) {
            const touch = event.touches[0];
            this.updateTouchPosition(touch);
            this.mouse.isTouch = true;
            this.mouse.isDown = true;
            this.mouse.clicked = true;
            this.mouse.clickedButton = 0;
            this.mouse.dragged = false;
            this.mouse.downX = this.mouse.x;
            this.mouse.downY = this.mouse.y;
            // 触摸等价于左键按下，记入 buttons，保证 isMouseButtonDown(0) 生效；
            // clickedButton 必须同步置 0：getMouseButton 在 clicked 期间返回它，
            // 漏设会让 POINTER_DOWN 带 button=-1，被交互/拾取的左键过滤全部拒收。
            this.mouse.button = 0;
            this.mouse.buttons.add(0);
            // 记录长按起点（时间 + 逻辑坐标），供 isTouchHoldActive 判定
            this.touch.startedAt = performance.now();
            this.touch.startX = this.mouse.x;
            this.touch.startY = this.mouse.y;
            this.touch.moved = false;
        }
    }

    /**
     * 处理触摸结束事件
     */
    handleTouchEnd(event) {
        event.preventDefault();
        this._syncTouchPoints(event.touches);
        // 双指抬起一指时仍保持按住：否则剩余手指的单指拖动基准会被清掉，手势切换会跳变。
        if (event.touches && event.touches.length > 0) {
            this.updateTouchPosition(event.touches[0]);
            this.mouse.isDown = true;
            this.mouse.buttons.add(0);
            this.mouse.button = 0;
            // 已经发生过多指手势，长按资格作废
            this.touch.startedAt = 0;
            this.touch.moved = true;
            return;
        }
        this.mouse.isDown = false;
        // 释放左键
        this.mouse.buttons.delete(0);
        this.mouse.button = -1;
        // 清除长按起点：按住链路终止
        this.touch.startedAt = 0;
    }

    /**
     * 处理触摸移动事件
     */
    handleTouchMove(event) {
        event.preventDefault();
        this._syncTouchPoints(event.touches);
        if (event.touches.length > 0) {
            const touch = event.touches[0];
            this.updateTouchPosition(touch);
            // 位移超阈值视为滑动，取消长按资格（保持已记录的起点供 hold 时长计算）
            if (this.touch.startedAt > 0 && !this.touch.moved) {
                const dx = this.mouse.x - this.touch.startX;
                const dy = this.mouse.y - this.touch.startY;
                if ((dx * dx + dy * dy) > TOUCH_MOVE_CANCEL_PX * TOUCH_MOVE_CANCEL_PX) {
                    this.touch.moved = true;
                    this.mouse.dragged = true;
                }
            }
        }
    }

    /**
     * 触摸是否仍在按住（且未滑动）——UI 长按手势的挂起判定依据。
     * @returns {boolean}
     */
    isTouchHoldActive() {
        return this.mouse.isTouch === true
            && this.mouse.isDown === true
            && this.touch.startedAt > 0
            && this.touch.moved === false;
    }

    /**
     * 当前触摸按住时长（毫秒）。未按住/已滑动时返回 0。
     * @returns {number}
     */
    getTouchHoldMs() {
        return this.isTouchHoldActive() ? performance.now() - this.touch.startedAt : 0;
    }

    /**
     * 按当前 TouchList 重建触点表（identifier 稳定，顺序按插入序）。
     * @param {TouchList|Array} touches
     */
    _syncTouchPoints(touches) {
        if (!this.touch.points) this.touch.points = new Map();
        const next = new Map();
        for (const touch of Array.from(touches || [])) {
            const point = this._touchToLogical(touch);
            if (point) next.set(touch.identifier ?? next.size, point);
        }
        this.touch.points = next;
    }

    /**
     * 当前所有触点的逻辑坐标（多指手势用；单指时长度为 1）。
     * @returns {Array<{x:number,y:number}>}
     */
    getTouchPoints() {
        return this.touch.points ? [...this.touch.points.values()] : [];
    }

    /**
     * 触点 client 坐标 → 项目逻辑坐标。
     * @param {Touch} touch
     * @returns {{x:number,y:number}|null}
     */
    _touchToLogical(touch) {
        if (this.pointerTransform) {
            const p = this.pointerTransform(touch.clientX, touch.clientY);
            if (p) return { x: p.x, y: p.y };
        }
        const rect = this.canvas.getBoundingClientRect();
        const logicalWidth = Number(this.canvas.logicalWidth) || this.canvas.width;
        const logicalHeight = Number(this.canvas.logicalHeight) || this.canvas.height;
        if (rect.width <= 0 || rect.height <= 0) return null;
        return {
            x: (touch.clientX - rect.left) / rect.width * logicalWidth,
            y: (touch.clientY - rect.top) / rect.height * logicalHeight
        };
    }

    /**
     * 更新触摸位置
     */
    updateTouchPosition(touch) {
        const point = this._touchToLogical(touch);
        if (!point) return;
        this.mouse.x = point.x;
        this.mouse.y = point.y;
        this.mouse.worldX = this.mouse.x / this.cameraZoom + this.cameraX;
        this.mouse.worldY = this.mouse.y / this.cameraZoom + this.cameraY;
    }

    /**
     * 把窗口 client 坐标换算为项目逻辑坐标（DOM 侧触屏控件复用画布同一套缩放/变换）。
     * @param {number} clientX
     * @param {number} clientY
     * @returns {{x:number, y:number}|null}
     */
    toLogicalPointer(clientX, clientY) {
        return this._touchToLogical({ clientX, clientY });
    }

    /**
     * 检查键是否按下（键盘或手柄）
     * @param {string} key - 键名
     * @returns {boolean}
     */
    isKeyDown(key) {
        return this.keys.get(key) === true || this._padDown.has(key);
    }

    /**
     * 检查纯键盘按键是否在本帧按下，不合并手柄虚拟键。
     * 模态 UI 需要区分键盘确认键与物理手柄按钮时使用。
     * @param {string} key - 归一化后的键名
     * @returns {boolean}
     */
    isKeyboardKeyPressed(key) {
        return this.keysPressed.get(key) === true;
    }

    /**
     * 检查键是否在本帧按下（键盘或手柄）
     * @param {string} key - 键名
     * @returns {boolean}
     */
    isKeyPressed(key) {
        return this.isKeyboardKeyPressed(key) || this._padPressed.has(key);
    }

    /**
     * 检查是否有任意键在本帧按下
     * @returns {boolean}
     */
    isAnyKeyPressed() {
        return this.keysPressed.size > 0 || this._padPressed.size > 0;
    }

    /**
     * 检查键是否在本帧释放（键盘或手柄）
     * @param {string} key - 键名
     * @returns {boolean}
     */
    isKeyReleased(key) {
        return this.keysReleased.get(key) === true || this._padReleased.has(key);
    }

    /**
     * 获取本帧按下的所有键（含手柄）
     * @returns {Array<string>}
     */
    getKeysPressed() {
        const keys = new Set(this.keysPressed.keys());
        for (const k of this._padPressed) keys.add(k);
        return Array.from(keys);
    }

    // ─── 手柄 ───────────────────────────────────────────

    /**
     * 帧首轮询手柄并注入虚拟键 / 虚拟准星。
     * 必须在任何 isKeyDown/isKeyPressed 读取之前调用（GameEngine.update 开头），
     * 否则本帧读到的是上一帧的手柄状态。
     * @returns {boolean} 本帧是否有可用手柄
     */
    pollGamepads() {
        if (!this.gamepadEnabled || !this.gamepad) return false;
        // 帧守卫：一帧只真正轮询一次。GameEngine 路径与场景 update 可能都会调，
        // 重复 poll 会用刚写入的状态做对比，导致本帧 pressed/released 被清空。
        // 守卫在帧末 update() 重置。
        if (this._padPolledThisFrame) return this.isGamepadConnected();
        this._padPolledThisFrame = true;

        const active = this.gamepad.poll();
        this._padDown.clear();
        this._padPressed.clear();
        this._padReleased.clear();
        this._padMouseButtons.clear();
        this._padCursorActive = false;
        if (!active) return false;

        const vk = this.gamepad.getVirtualKeys();
        for (const k of vk.down) this._padDown.add(k);
        for (const k of vk.pressed) this._padPressed.add(k);
        for (const k of vk.released) this._padReleased.add(k);

        // 手柄有按钮活动 → 切到手柄方案
        if (this.gamepad.buttonsPressed.size > 0 || this.gamepad.leftStick.magnitude > 0.3) {
          InputHints.notifyGamepad();
        }

        this._updateGamepadCursor();
        return true;
    }

    /**
     * 右摇杆驱动虚拟准星位置（供瞄准预览使用，不直接触发攻击）。
     * 准星原点取画面中心：相机跟随玩家，中心即玩家位置，无需知道玩家实体。
     * 攻击/技能/轻功/投掷的释放由 GamepadCombatController 意图驱动，不再注入虚拟鼠标。
     * @private
     */
    _updateGamepadCursor() {
        const aim = this.gamepad.getAimVector();
        if (aim.magnitude > 0) {
            const logicalWidth = Number(this.canvas?.logicalWidth) || Number(this.canvas?.width) || 0;
            const logicalHeight = Number(this.canvas?.logicalHeight) || Number(this.canvas?.height) || 0;
            const cx = logicalWidth / 2;
            const cy = logicalHeight / 2;
            this.mouse.x = cx + aim.x * this.gamepadCursorRadius;
            this.mouse.y = cy + aim.y * this.gamepadCursorRadius;
            this.mouse.worldX = this.mouse.x / this.cameraZoom + this.cameraX;
            this.mouse.worldY = this.mouse.y / this.cameraZoom + this.cameraY;
            this._padCursorActive = true;
        }
        // 手柄战斗操作不再注入虚拟鼠标按键，全部由 GamepadCombatController 产出意图
    }

    /** 是否有手柄连接 */
    isGamepadConnected() {
        return !!this.gamepad && this.gamepad.isConnected();
    }

    /** 手柄信息（无手柄返回 null） */
    getGamepadInfo() {
        return this.gamepad ? this.gamepad.info : null;
    }

    /** 本帧准星是否由手柄右摇杆控制（供 UI 画准星） */
    isGamepadCursorActive() {
        return this._padCursorActive;
    }

    /** 启用/禁用手柄输入 */
    setGamepadEnabled(enabled) {
        this.gamepadEnabled = !!enabled;
        if (!this.gamepadEnabled) {
            this._padDown.clear();
            this._padPressed.clear();
            this._padReleased.clear();
            this._padMouseButtons.clear();
            this._padCursorActive = false;
        }
    }

    /**
     * 移动输入向量。手柄左摇杆可给出模拟量（轻推慢走），键盘 WASD/方向键为 ±1。
     * 十字键不参与移动（仅 UI 列表导航与药水快捷键）。
     * MovementSystem 优先用它，取不到再退回逐键判断。
     * @returns {{x:number, y:number, magnitude:number}}
     */
    getMoveAxis() {
        // 手柄优先：摇杆有输入时用模拟量
        if (this.gamepad && this.gamepad.isConnected()) {
            const mv = this.gamepad.getMoveVector();
            if (mv.magnitude > 0) return mv;
        }

        let x = 0, y = 0;
        if (this.keys.get('left') === true) x -= 1;
        if (this.keys.get('right') === true) x += 1;
        if (this.keys.get('up') === true) y -= 1;
        if (this.keys.get('down') === true) y += 1;
        if (x === 0 && y === 0) return { x: 0, y: 0, magnitude: 0 };

        const mag = Math.hypot(x, y);
        return { x: x / mag, y: y / mag, magnitude: 1 };
    }

    /**
     * 手柄震动（不支持的平台静默忽略）
     * @param {number} [duration=200]
     * @param {number} [strong=0.6]
     * @param {number} [weak=0.3]
     */
    vibrate(duration, strong, weak) {
        if (this.gamepad) return this.gamepad.vibrate(duration, strong, weak);
        return Promise.resolve(false);
    }

    /**
     * 获取鼠标屏幕坐标
     * @returns {{x: number, y: number}}
     */
    getMousePosition() {
        return { x: this.mouse.x, y: this.mouse.y };
    }

    /**
     * 获取鼠标世界坐标
     * 优先使用 backend.picker.pickGround（3D 真实反投影），否则回退到 cameraX/Y 偏移
     * @returns {{x: number, y: number}}
     */
    getMouseWorldPosition() {
        // 只在 3D 模式下使用 picker（3D 需要光线投射做屏幕→地面的反投影）
        // 2D 模式下直接使用 InputManager 通过 setCameraPosition 维护的 worldX/worldY，
        // 避免 backend 内部相机与游戏实际相机不同步导致坐标错误
        if (this._backend && this._backend.mode === '3d' && this._backend.picker && typeof this._backend.picker.pickGround === 'function') {
            const ground = this._backend.picker.pickGround(this.mouse.x, this.mouse.y);
            if (ground) {
                return { x: ground.x, y: ground.z };
            }
        }
        return { x: this.mouse.worldX, y: this.mouse.worldY };
    }

    /**
     * 设置当前渲染后端（由 GameEngine 注入，用于 picker 坐标转换）
     * @param {import('../rendering/backends/IRenderBackend.js').IRenderBackend} backend
     */
    setBackend(backend) {
        this._backend = backend;
    }

    /**
     * 检查鼠标是否点击
     * @returns {boolean}
     */
    isMouseClicked() {
        return this.mouse.clicked;
    }

    /**
     * 检查是否是Ctrl+鼠标左键点击
     * @returns {boolean}
     */
    isCtrlClick() {
        return this.mouse.clicked && this.mouse.ctrlKey && this.getMouseButton() === 0;
    }

    /**
     * 检查鼠标是否按下
     * @returns {boolean}
     */
    isMouseDown() {
        return this.mouse.isDown || this._padMouseButtons.size > 0;
    }

    /**
     * 检查指定鼠标按键是否按住
     * @param {number} button - 0=左键, 1=中键, 2=右键
     * @returns {boolean}
     */
    isMouseButtonDown(button) {
        return this.mouse.buttons.has(button) || this._padMouseButtons.has(button);
    }

    /**
     * 获取鼠标按钮
     * @returns {number} 0=左键, 1=中键, 2=右键
     */
    getMouseButton() {
        // 点击沿在 mouseup 后仍保留它最初的按钮，避免右键被下一帧误判为左键。
        return this.mouse.clicked ? this.mouse.clickedButton : this.mouse.button;
    }

    /**
     * 本帧是否有鼠标按键松开（同帧内可被多个消费者查询，帧末 update() 清除）。
     * 用于 release-based 手势：右键按住不立刻执行，松开时按按住时长区分短按/长按轮盘。
     * @returns {boolean}
     */
    isMouseReleased() {
        return this.mouse.released;
    }

    /**
     * 本帧松开的鼠标按键（配合 isMouseReleased 使用）
     * @returns {number} 0=左键, 1=中键, 2=右键, -1=无
     */
    getMouseReleasedButton() {
        return this.mouse.releasedButton;
    }

    /**
     * 标记鼠标点击已被处理
     * 用于 UI 点击阻止功能，当 UI 处理了点击事件后调用此方法
     * 防止点击事件传播到游戏世界层（如移动系统）
     */
    markMouseClickHandled() {
        this.mouse.handled = true;
        this.mouse.clicked = false;  // 清除点击状态
        // 按住中的这次按压被 UI 消费：标记持续到松开，供 release-based 松手判定跳过（见 isMousePressHandled）
        if (this.mouse.buttons.size > 0) this.mouse.pressHandled = true;
    }

    /**
     * 本次按住期间是否被 UI 消费过（跨帧有效，直到下次按下）。
     * 用于 release-based 手势：按下帧被 UI 吞掉时，松开帧不得再当作世界点击。
     * @returns {boolean}
     */
    isMousePressHandled() {
        return this.mouse.pressHandled === true;
    }

    /**
     * 检查鼠标点击是否已被处理
     * @returns {boolean} 如果点击已被 UI 处理则返回 true
     */
    isMouseClickHandled() {
        return this.mouse.handled;
    }

    /**
     * 设置相机位置（用于坐标转换）
     * @param {number} x - 相机X坐标
     * @param {number} y - 相机Y坐标
     */
    setCameraPosition(x, y, zoom = 1) {
        this.cameraX = x;
        this.cameraY = y;
        this.cameraZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
        // 相机移动或缩放后同步刷新缓存的鼠标世界坐标（供 getMouseWorldPosition 立即读取）
        this.mouse.worldX = this.mouse.x / this.cameraZoom + this.cameraX;
        this.mouse.worldY = this.mouse.y / this.cameraZoom + this.cameraY;
    }

    /**
     * 屏幕坐标转世界坐标
     * @param {number} screenX - 屏幕X坐标
     * @param {number} screenY - 屏幕Y坐标
     * @returns {{x: number, y: number}}
     */
    screenToWorld(screenX, screenY) {
        return {
            x: screenX / this.cameraZoom + this.cameraX,
            y: screenY / this.cameraZoom + this.cameraY
        };
    }

    /**
     * 世界坐标转屏幕坐标
     * @param {number} worldX - 世界X坐标
     * @param {number} worldY - 世界Y坐标
     * @returns {{x: number, y: number}}
     */
    worldToScreen(worldX, worldY) {
        return {
            x: (worldX - this.cameraX) * this.cameraZoom,
            y: (worldY - this.cameraY) * this.cameraZoom
        };
    }

    /**
     * 注册快捷键
     * @param {string} id - 快捷键唯一标识
     * @param {string|string[]} keys - 键名或键名数组（任一触发）
     * @param {Function} callback - 触发回调
     * @param {Object} options - 配置选项
     * @param {number} options.cooldown - 冷却时间（毫秒），默认300
     * @param {boolean} options.onPress - 是否在按下瞬间触发（默认true），false则在持续按住时触发
     */
    registerHotkey(id, keys, callback, options = {}) {
        const keyArray = Array.isArray(keys) ? keys : [keys];
        const cooldown = options.cooldown ?? 300;
        const onPress = options.onPress ?? true;
        // 修饰键要求：只有键盘上对应修饰键处于按下状态时热键才生效。
        // 用于把已被系统/浏览器占用的单键（如 F1）改成组合键。
        const modifiers = {
            ctrl: options.ctrl === true,
            shift: options.shift === true,
            alt: options.alt === true
        };
        
        const hotkeyData = { id, callback, cooldown, lastTriggerTime: 0, onPress, modifiers };
        
        for (const key of keyArray) {
            const mappedKey = this.keyMap[key] || key;
            if (!this.hotkeys.has(mappedKey)) {
                this.hotkeys.set(mappedKey, []);
            }
            this.hotkeys.get(mappedKey).push(hotkeyData);
        }
    }

    /**
     * 注销快捷键
     * @param {string} id - 快捷键唯一标识
     */
    /**
     * 校验热键要求的修饰键是否满足。
     * 只看键盘状态，避免手柄映射出的同名虚拟键（如轻功用的 ctrl）造成误触发。
     * @param {{ctrl:boolean, shift:boolean, alt:boolean}} [modifiers]
     * @returns {boolean}
     */
    _modifiersSatisfied(modifiers) {
        if (!modifiers) return true;
        if (modifiers.ctrl && this.keys.get('ctrl') !== true) return false;
        if (modifiers.shift && this.keys.get('shift') !== true) return false;
        if (modifiers.alt && this.keys.get('Alt') !== true) return false;
        return true;
    }

    unregisterHotkey(id) {
        for (const [key, handlers] of this.hotkeys) {
            const filtered = handlers.filter(h => h.id !== id);
            if (filtered.length === 0) {
                this.hotkeys.delete(key);
            } else {
                this.hotkeys.set(key, filtered);
            }
        }
    }

    /**
     * 清除所有快捷键
     */
    clearHotkeys() {
        this.hotkeys.clear();
    }

    /**
     * 处理快捷键（每帧调用）
     * @private
     */
    processHotkeys() {
        const now = Date.now();
        
        for (const [key, handlers] of this.hotkeys) {
            for (const handler of handlers) {
                const shouldTrigger = handler.onPress 
                    ? this.isKeyPressed(key)
                    : this.isKeyDown(key);
                
                if (shouldTrigger && !this._modifiersSatisfied(handler.modifiers)) continue;
                
                if (shouldTrigger && (now - handler.lastTriggerTime >= handler.cooldown)) {
                    handler.lastTriggerTime = now;
                    handler.callback(key);
                }
            }
        }
    }

    /**
     * 更新输入状态（每帧调用）
     */
    update() {
        // 处理注册的快捷键
        this.processHotkeys();
        
        // 清除本帧的按键状态
        this.keysPressed.clear();
        this.keysReleased.clear();
        
        // 清除鼠标点击状态
        this.mouse.clicked = false;
        this.mouse.clickedButton = -1;
        this.mouse.released = false;
        this.mouse.releasedButton = -1;
        this.mouse.handled = false;  // 重置处理标记

        // 未被面板消费的滚轮量不跨帧保留
        this.wheelDelta.x = 0;
        this.wheelDelta.y = 0;
        
        // 重置手柄帧守卫：下一帧允许再次真正轮询
        this._padPolledThisFrame = false;
    }

    /**
     * 清除所有输入状态
     */
    clear() {
        this.keys.clear();
        this.keysPressed.clear();
        this.keysReleased.clear();
        this.mouse.clicked = false;
        this.mouse.clickedButton = -1;
        this.mouse.released = false;
        this.mouse.releasedButton = -1;
        this.mouse.pressHandled = false;
        this.mouse.isDown = false;
        this.mouse.button = -1;
        this.mouse.buttons.clear();
        this.wheelDelta.x = 0;
        this.wheelDelta.y = 0;
        this._padDown.clear();
        this._padPressed.clear();
        this._padReleased.clear();
        this._padMouseButtons.clear();
        this._padCursorActive = false;
    }

    /**
     * 销毁输入管理器
     */
    destroy() {
        const handlers = this._eventHandlers;
        if (handlers) {
            window.removeEventListener('keydown', handlers.keydown);
            window.removeEventListener('keyup', handlers.keyup);
            window.removeEventListener('mouseup', handlers.windowMouseUp);
            window.removeEventListener('blur', handlers.windowBlur);
            this.canvas.removeEventListener('mousedown', handlers.mousedown);
            this.canvas.removeEventListener('mouseup', handlers.mouseup);
            this.canvas.removeEventListener('mousemove', handlers.mousemove);
            this.canvas.removeEventListener('wheel', handlers.wheel);
            this.canvas.removeEventListener('contextmenu', handlers.contextmenu);
            this.canvas.removeEventListener('touchstart', handlers.touchstart);
            this.canvas.removeEventListener('touchend', handlers.touchend);
            this.canvas.removeEventListener('touchmove', handlers.touchmove);
            this.canvas.removeEventListener('touchcancel', handlers.touchcancel);
            this._eventHandlers = null;
        }
        
        this.gamepad?.destroy?.();
        this.clear();
        this.clearHotkeys();
        Logger.log('InputManager: Destroyed');
    }
}
