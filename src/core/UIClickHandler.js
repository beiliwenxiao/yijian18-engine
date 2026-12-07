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

/**
 * UIClickHandler - UI 点击事件处理器
 *
 * 负责管理所有 UI 元素的点击检测，按 z-index 优先级处理点击事件，
 * 并决定是否阻止事件传播到游戏世界层。
 * 另承载弹窗面板拖拽通道（2026-12-01：按住标题拖动、释放缓存位置）。
 *
 * @class UIClickHandler
 */
import { PanelPositionStore } from './PanelPositionStore.js';

class UIClickHandler {
  /**
   * 创建 UIClickHandler 实例
   */
  constructor() {
    /**
     * UI 元素列表
     * @type {Array<UIElement>}
     * @private
     */
    this.uiElements = [];

    /**
     * 按 z-index 排序的 UI 元素列表
     * @type {Array<UIElement>}
     * @private
     */
    this.sortedElements = [];

    /**
     * 是否需要重新排序
     * @type {boolean}
     * @private
     */
    this.needsSort = false;

    /**
     * 「关闭游戏界面」门控（系统菜单勾选，2026-12-07）：true 时跳过全部 UI 点击/
     * 悬停命中，让输入直达世界层（截图模式下游戏功能不受影响）。
     * @type {boolean}
     */
    this.uiChromeHidden = false;

    /**
     * 面板拖拽进行中状态（{element, offsetX, offsetY}）；null=空闲。
     * 由 handleTitleBarPress 启动、handlePanelDragMove 推进、handlePanelDragRelease 结束。
     * @type {{element: UIElement, offsetX: number, offsetY: number}|null}
     * @private
     */
    this._panelDrag = null;
  }

  /**
   * 面板拖拽启动检测（鼠标按下沿，先于 handleClick）：命中最高层可见面板的
   * 标题拖动区即开始拖拽并返回 true（该次按下被标题消费，不再派发面板点击）。
   * @param {number} x - 鼠标 X（Canvas 坐标）
   * @param {number} y - 鼠标 Y（Canvas 坐标）
   * @returns {boolean} 是否启动了拖拽
   */
  handleTitleBarPress(x, y) {
    if (this.uiChromeHidden === true) return false;
    if (this.needsSort) this.sortElements();
    for (const element of this.sortedElements) {
      if (!element.visible || element.draggable !== true) continue;
      const rect = typeof element.getTitleBarRect === 'function' ? element.getTitleBarRect() : null;
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) continue;
      // 控件优先于拖动：按下点命中面板内按钮（关闭钮/指令钮等）时不启动拖拽，
      // 交给 handleClick 派发点击——否则按 X 会被拖拽通道吞掉（面板关不掉）。
      if (typeof element.isInteractiveAt === 'function' && element.isInteractiveAt(x, y)) continue;
      this._panelDrag = { element, offsetX: x - element.x, offsetY: y - element.y };
      return true;
    }
    return false;
  }

  /** 当前被拖动的面板（拖动进行中供布局流让位）；空闲返回 null。 */
  getDraggedPanel() {
    return this._panelDrag?.element || null;
  }

  /**
   * 面板拖拽推进（每帧，按住中）：移动面板并做屏幕内 clamp（标题带至少 40px 留在视口）。
   * @param {number} x - 鼠标 X
   * @param {number} y - 鼠标 Y
   * @param {{width:number, height:number}} [viewport] - 逻辑视口尺寸（用于 clamp）
   * @returns {boolean} 本帧是否拖动了面板
   */
  handlePanelDragMove(x, y, viewport = null) {
    const drag = this._panelDrag;
    if (!drag) return false;
    const element = drag.element;
    // 拖拽中面板被关闭（ESC/快捷键）：立即结束拖拽，不再移动
    if (element.visible !== true) {
      this._panelDrag = null;
      return false;
    }
    let nextX = x - drag.offsetX;
    let nextY = y - drag.offsetY;
    if (viewport && Number.isFinite(viewport.width) && Number.isFinite(viewport.height)) {
      const minX = 40 - element.width;
      const maxX = viewport.width - 40;
      const minY = 0;
      const maxY = viewport.height - 24;
      nextX = Math.min(maxX, Math.max(minX, nextX));
      nextY = Math.min(maxY, Math.max(minY, nextY));
    }
    element.x = nextX;
    element.y = nextY;
    return true;
  }

  /**
   * 面板拖拽释放（左键抬起沿）：结束拖拽并返回被拖动的面板（调用方负责位置持久化）。
   * @returns {UIElement|null} 释放的面板；未在拖拽中返回 null
   */
  handlePanelDragRelease() {
    const drag = this._panelDrag;
    this._panelDrag = null;
    return drag ? drag.element : null;
  }

  /** 是否有面板拖拽进行中。 */
  isPanelDragging() {
    return this._panelDrag !== null;
  }

  /**
   * 注册 UI 元素到点击处理器
   * 
   * @param {UIElement} element - 要注册的 UI 元素
   * @throws {Error} 如果 element 为 null 或 undefined
   */
  registerElement(element) {
    if (!element) {
      throw new Error('UIClickHandler: Cannot register null or undefined element');
    }

    // 避免重复注册
    if (this.uiElements.includes(element)) {
      console.warn('UIClickHandler: Element already registered, skipping');
      return;
    }

    this.uiElements.push(element);
    this.needsSort = true;
    // 可拖面板注册即恢复缓存位置（2026-12-01 用户裁定：面板位置释放拖动时缓存）；
    // 缓存写入侧已做视口 clamp，这里直接应用（无缓存保持装配默认位）。
    if (element.draggable === true && element.panelId) {
      const cached = PanelPositionStore.get(element.panelId);
      if (cached) {
        element.x = cached.x;
        element.y = cached.y;
      }
    }
  }

  /**
   * 从点击处理器中注销 UI 元素
   * 
   * @param {UIElement} element - 要注销的 UI 元素
   * @returns {boolean} 是否成功注销
   */
  unregisterElement(element) {
    const index = this.uiElements.indexOf(element);
    if (index > -1) {
      this.uiElements.splice(index, 1);
      this.needsSort = true;
      return true;
    }
    return false;
  }

  /**
   * 按 z-index 从高到低排序 UI 元素
   * z-index 越大的元素越优先处理（显示在最上层）
   * 
   * @private
   */
  sortElements() {
    this.sortedElements = [...this.uiElements].sort((a, b) => {
      const zIndexA = a.zIndex || 0;
      const zIndexB = b.zIndex || 0;
      return zIndexB - zIndexA; // 降序排列
    });
    this.needsSort = false;
  }

  /**
   * 处理点击事件
   * 按 z-index 从高到低检查每个可见的 UI 元素，
   * 一旦有元素处理了点击，立即返回 true 阻止事件传播
   * 
   * @param {number} x - 点击 X 坐标（Canvas 坐标系）
   * @param {number} y - 点击 Y 坐标（Canvas 坐标系）
   * @param {string} button - 鼠标按钮（'left' 或 'right'）
   * @returns {boolean} 是否有 UI 元素处理了该点击
   */
  handleClick(x, y, button = 'left') {
    // 「关闭游戏界面」生效时：全部 UI 隐藏，点击不命中任何面板（穿透到世界层）
    if (this.uiChromeHidden === true) return false;
    // 如果需要，重新排序
    if (this.needsSort) {
      this.sortElements();
    }

    // 按 z-index 从高到低检查每个可见的 UI 元素
    for (const element of this.sortedElements) {
      // 跳过不可见的元素（性能优化）
      if (!element.visible) {
        continue;
      }

      // 检查点击是否在元素范围内
      if (this.hitTest(element, x, y)) {
        // 让元素处理点击
        const handled = element.handleMouseClick 
          ? element.handleMouseClick(x, y, button)
          : true; // 如果元素没有 handleMouseClick 方法，默认认为已处理

        if (handled) {
          return true; // 事件已被处理，阻止传播
        }
      }
    }

    return false; // 没有 UI 元素处理该点击
  }

  /**
   * 碰撞检测 - 检查点击位置是否在 UI 元素范围内
   * 使用矩形碰撞检测（AABB - Axis-Aligned Bounding Box）
   * 
   * @param {UIElement} element - UI 元素
   * @param {number} x - 点击 X 坐标
   * @param {number} y - 点击 Y 坐标
   * @returns {boolean} 是否命中
   */
  hitTest(element, x, y) {
    // 检查元素是否有必要的属性
    if (typeof element.x !== 'number' || 
        typeof element.y !== 'number' ||
        typeof element.width !== 'number' ||
        typeof element.height !== 'number') {
      console.warn('UIClickHandler: Element missing required properties (x, y, width, height)');
      return false;
    }

    // AABB 碰撞检测
    return x >= element.x &&
           x <= element.x + element.width &&
           y >= element.y &&
           y <= element.y + element.height;
  }

  /**
   * 检查指定位置是否有任何可见的 UI 元素
   * 用于快速判断某个位置是否被 UI 占用
   * 
   * @param {number} x - X 坐标
   * @param {number} y - Y 坐标
   * @returns {boolean} 是否有 UI 元素在该位置
   */
  isUIAtPosition(x, y) {
    // 「关闭游戏界面」生效时：无 UI 占位（世界交互直通）
    if (this.uiChromeHidden === true) return false;
    // 如果需要，重新排序
    if (this.needsSort) {
      this.sortElements();
    }

    // 检查是否有可见的 UI 元素在该位置
    for (const element of this.sortedElements) {
      if (!element.visible) {
        continue;
      }

      if (this.hitTest(element, x, y)) {
        return true;
      }
    }

    return false;
  }

  /**
   * 获取当前注册的 UI 元素数量
   * 
   * @returns {number} UI 元素数量
   */
  getElementCount() {
    return this.uiElements.length;
  }

  /**
   * 清除所有注册的 UI 元素
   */
  clear() {
    this.uiElements = [];
    this.sortedElements = [];
    this.needsSort = false;
  }
}

export default UIClickHandler;
