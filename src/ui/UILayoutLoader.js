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

import { PlatformProfile } from '../core/PlatformProfile.js';

const TEXT_LAYOUT_FIELDS = ['fontSize', 'textOffsetX', 'textOffsetY'];

/**
 * UILayoutLoader - UI 布局加载器（框架级）
 *
 * 加载 UI 编辑器保存的布局 JSON（UILayout.desktop.json / UILayout.mobile.json），
 * 按平台选择，对外提供"按组件 id 取百分比布局"的能力。
 *
 * 布局以百分比(0~1)存储，与分辨率无关：
 *   - DOM 按钮：left = xPct × 容器宽，top = yPct × 容器高
 *   - Canvas 面板：x = xPct × logicalWidth，width = wPct × logicalWidth
 *
 * 用法：
 *   const loader = new UILayoutLoader({ basePath: 'config/' });
 *   await loader.load();                  // 按当前平台加载
 *   const rect = loader.getPct('act-attack'); // { xPct, yPct, wPct, hPct } | null
 */
export class UILayoutLoader {
  /**
   * @param {Object} options
   * @param {string} [options.basePath='config/'] - JSON 所在目录(相对游戏入口)
   * @param {string} [options.platform] - 强制平台，不传则用 PlatformProfile
   */
  constructor(options = {}) {
    this.basePath = options.basePath || 'config/';
    this.platform = options.platform || PlatformProfile.platform;
    this.layout = null;        // 已加载的布局对象
    this._map = {};            // id -> component
    this.loaded = false;
  }

  /** 当前平台对应的文件名 */
  _fileName() {
    return this.platform === 'mobile' ? 'UILayout.mobile.json' : 'UILayout.desktop.json';
  }

  /**
   * 加载布局 JSON。失败(文件不存在等)时静默，getPct 返回 null，调用方用默认布局。
   * @returns {Promise<boolean>} 是否成功加载
   */
  async load() {
    const url = this.basePath + this._fileName();
    try {
      const res = await fetch(url);
      if (!res.ok) { this.loaded = false; return false; }
      const data = await res.json();
      this.layout = data;
      this._map = {};
      if (data && Array.isArray(data.components)) {
        for (const c of data.components) this._map[c.id] = c;
      }
      this.loaded = true;
      return true;
    } catch (e) {
      console.warn('UILayoutLoader: 加载布局失败', url, e);
      this.loaded = false;
      return false;
    }
  }

  /**
   * 取组件的百分比布局及可选文字布局参数。
   * @param {string} id
   * @returns {{xPct:number,yPct:number,wPct:number,hPct:number,fontSize?:number,textOffsetX?:number,textOffsetY?:number}|null}
   */
  getPct(id) {
    const c = this._map[id];
    if (!c || c.xPct === undefined) return null;
    const result = { xPct: c.xPct, yPct: c.yPct, wPct: c.wPct, hPct: c.hPct };
    for (const field of TEXT_LAYOUT_FIELDS) {
      if (Number.isFinite(c[field])) result[field] = c[field];
    }
    return result;
  }

  /**
   * 取按钮组件的热键配置（UI 编辑器属性栏「热键」，PC UI 布局使用）。
   * 返回 undefined 表示布局未提供该字段（运行时保留代码默认绑定）；
   * 返回空串表示显式无键盘热键（解绑默认）。
   * @param {string} id
   * @returns {string|undefined}
   */
  getHotkey(id) {
    const c = this._map[id];
    if (!c) return undefined;
    if (!Object.prototype.hasOwnProperty.call(c, 'hotkey')) return undefined;
    return typeof c.hotkey === 'string' ? c.hotkey.trim() : '';
  }

  /**
   * 取组件在给定容器尺寸下的像素矩形，并保留不随容器缩放的文字参数。
   * @param {string} id
   * @param {number} containerW
   * @param {number} containerH
   * @returns {{x:number,y:number,width:number,height:number,fontSize?:number,textOffsetX?:number,textOffsetY?:number}|null}
   */
  getRect(id, containerW, containerH) {
    const p = this.getPct(id);
    if (!p) return null;
    const ui = this.getUiScale(containerW, containerH);
    // 整层 UI 按布局画布等比缩放并居中：窗口比例变化时只整体缩小，不出现单边挤压
    const result = ui
      ? {
        x: Math.round(ui.offsetX + p.xPct * ui.designWidth * ui.scale),
        y: Math.round(ui.offsetY + p.yPct * ui.designHeight * ui.scale),
        width: Math.round(p.wPct * ui.designWidth * ui.scale),
        height: Math.round(p.hPct * ui.designHeight * ui.scale)
      }
      : {
        x: Math.round(p.xPct * containerW),
        y: Math.round(p.yPct * containerH),
        width: Math.round(p.wPct * containerW),
        height: Math.round(p.hPct * containerH)
      };
    for (const field of TEXT_LAYOUT_FIELDS) {
      if (Number.isFinite(p[field])) result[field] = p[field];
    }
    return result;
  }

  /**
   * UI 统一缩放参数（整层 UI 按布局画布等比缩放并居中）。
   * 无画布定义时返回 null，调用方回退到按百分比逐轴映射。
   * @param {number} containerW
   * @param {number} containerH
   * @returns {{scale:number, designWidth:number, designHeight:number, offsetX:number, offsetY:number}|null}
   */
  getUiScale(containerW, containerH) {
    const designWidth = Number(this.layout?.canvas?.width);
    const designHeight = Number(this.layout?.canvas?.height);
    if (!(designWidth > 0) || !(designHeight > 0) || !(containerW > 0) || !(containerH > 0)) return null;
    const scale = Math.min(containerW / designWidth, containerH / designHeight);
    return {
      scale,
      designWidth,
      designHeight,
      offsetX: (containerW - designWidth * scale) / 2,
      offsetY: (containerH - designHeight * scale) / 2
    };
  }

  /**
   * 把布局应用到一个 DOM 元素(用 CSS 绝对定位 left/top/width/height)
   * @param {string} id
   * @param {HTMLElement} el
   * @param {number} containerW
   * @param {number} containerH
   */
  applyToDom(id, el, containerW, containerH) {
    const r = this.getRect(id, containerW, containerH);
    if (!r || !el) return false;
    el.style.position = 'absolute';
    el.style.left = r.x + 'px';
    el.style.top = r.y + 'px';
    el.style.width = r.width + 'px';
    el.style.height = r.height + 'px';
    // 清除可能冲突的 right/bottom 定位
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    return true;
  }

  /**
   * 把布局应用到一个 Canvas UI 元素(设置 x/y/width/height 属性)
   * @param {string} id
   * @param {Object} uiElement - 含 x/y/width/height 的对象
   * @param {number} logicalW
   * @param {number} logicalH
   */
  applyToCanvasPanel(id, uiElement, logicalW, logicalH) {
    const r = this.getRect(id, logicalW, logicalH);
    if (!r || !uiElement) return false;
    uiElement.x = r.x;
    uiElement.y = r.y;
    uiElement.width = r.width;
    uiElement.height = r.height;
    return true;
  }
}

export default UILayoutLoader;
