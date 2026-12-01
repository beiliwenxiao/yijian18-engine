/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-02-10
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * UI元素基类
 * 所有UI组件的基础类，定义位置、尺寸、可见性等基本属性
 */
export class UIElement {
  /**
   * @param {Object} options - UI元素配置
   * @param {number} options.x - X坐标
   * @param {number} options.y - Y坐标
   * @param {number} options.width - 宽度
   * @param {number} options.height - 高度
   * @param {boolean} [options.visible=true] - 是否可见
   * @param {number} [options.zIndex=0] - 渲染层级
   */
  constructor(options = {}) {
    this.x = options.x || 0;
    this.y = options.y || 0;
    this.width = options.width || 100;
    this.height = options.height || 50;
    this.visible = options.visible !== undefined ? options.visible : true;
    this.zIndex = options.zIndex || 0;
    this.alpha = options.alpha !== undefined ? options.alpha : 1.0;
    // 面板拖动（2026-12-01 用户裁定：所有弹窗面板按住标题可拖动，释放缓存位置）：
    // draggable=true 的面板由 UIClickHandler 拖拽通道接管标题区按下；panelId 是
    // 位置缓存键（localStorage 即时缓存 + 存档 uiPanels 段持久化）。
    this.draggable = options.draggable === true;
    this.panelId = options.panelId || null;
    this.titleBarHeight = Number.isFinite(options.titleBarHeight) ? options.titleBarHeight : 30;
  }

  /**
   * 标题拖动区矩形（默认 = 面板顶部 titleBarHeight 高的整条，排除右上角关闭钮
   * 角落 44×36）。标题带布局特殊的面板可覆写返回自定义矩形。
   * @returns {{x:number, y:number, width:number, height:number}}
   */
  getTitleBarRect() {
    return {
      x: this.x,
      y: this.y,
      width: Math.max(0, this.width - 44),
      height: this.titleBarHeight
    };
  }

  /**
   * 更新UI元素
   * @param {number} deltaTime - 帧间隔时间（毫秒）
   */
  update(deltaTime) {
    // 子类实现具体更新逻辑
  }

  /**
   * 渲染UI元素
   * @param {CanvasRenderingContext2D} ctx - Canvas渲染上下文
   */
  render(ctx) {
    // 子类实现具体渲染逻辑
  }

  /**
   * 显示UI元素
   */
  show() {
    this.visible = true;
  }

  /**
   * 隐藏UI元素
   */
  hide() {
    this.visible = false;
  }

  /**
   * 切换UI元素显示状态
   */
  toggle() {
    this.visible = !this.visible;
  }

  /**
   * 设置位置
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   */
  setPosition(x, y) {
    this.x = x;
    this.y = y;
  }

  /**
   * 设置尺寸
   * @param {number} width - 宽度
   * @param {number} height - 高度
   */
  setSize(width, height) {
    this.width = width;
    this.height = height;
  }

  /**
   * 检查点是否在UI元素内
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @returns {boolean}
   */
  containsPoint(x, y) {
    return x >= this.x && x <= this.x + this.width &&
           y >= this.y && y <= this.y + this.height;
  }

  /**
   * 检查点是否在元素内部
   * 这是 containsPoint 的别名方法，用于与 UIClickHandler 接口保持一致
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @returns {boolean}
   */
  isPointInside(x, y) {
    return this.containsPoint(x, y);
  }

  /**
   * 处理鼠标点击事件
   * 默认实现：如果点击在元素范围内，就认为已处理
   * 子类可以重写此方法以实现更复杂的点击处理逻辑
   * 
   * @param {number} x - 点击 X 坐标
   * @param {number} y - 点击 Y 坐标
   * @param {string} button - 鼠标按钮（'left' 或 'right'）
   * @returns {boolean} 是否处理了该点击（true 表示阻止事件传播）
   */
  handleMouseClick(x, y, button = 'left') {
    // 默认实现：如果点击在元素范围内，就认为已处理
    // 这样可以阻止点击穿透到游戏世界层
    return this.isPointInside(x, y);
  }
}
