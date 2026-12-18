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
 * 贴边自动推断阈值（设计画布像素）：组件某边的设计间距 ≤ 此值且不大于对侧间距时，
 * 该边吸附到画面边缘（保留设计间距 × scale）。只对遗留默认锚点（topleft/缺失）生效。
 */
export const UI_EDGE_SNAP_DESIGN_PX = 80;

/**
 * 解析单轴锚点取值（2026-12-07 用户裁定「四边 UI 自动贴边 + 只缩不放」）。
 * @param {'x'|'y'} axis - x=水平（left/right），y=垂直（top/bottom）
 * @param {string|undefined} anchor - 组件 anchor 字段（topleft 为遗留默认值=未指定）
 * @returns {'low'|'high'|'center'|'auto'} low=起点边吸附 / high=终点边吸附 / center=居中带 / auto=按间距推断
 */
function resolveAnchorSide(axis, anchor) {
  if (typeof anchor !== 'string') return 'auto';
  const normalized = anchor.toLowerCase();
  if (normalized === 'topleft') return 'auto'; // 遗留默认值，视为未指定
  if (axis === 'x') {
    if (normalized.endsWith('left')) return 'low';
    if (normalized.endsWith('right')) return 'high';
  } else {
    if (normalized.startsWith('top')) return 'low';
    if (normalized.startsWith('bottom')) return 'high';
  }
  return 'center';
}

/** 单边吸附：起点边（left/top）保留设计间距；终点边（right/bottom）保留设计间距并从容器端回推。 */
function snapEdgeToContainer(lowSide, gapLow, gapHigh, startCoord, size, containerSize, scale) {
  if (lowSide === 'low') return gapLow * scale;
  if (lowSide === 'high') return containerSize - size - gapHigh * scale;
  // 自动推断：设计态即贴边（间距小且不大于对侧）→ 吸附；否则保持居中层坐标
  if (gapLow <= UI_EDGE_SNAP_DESIGN_PX && gapLow <= gapHigh) return gapLow * scale;
  if (gapHigh <= UI_EDGE_SNAP_DESIGN_PX && gapHigh < gapLow) {
    return containerSize - size - gapHigh * scale;
  }
  return startCoord;
}

/**
 * UI 矩形统一计算（只缩不放 + 四边贴边，UILayoutLoader/触屏 DOM 按钮/登录页共用）：
 *  - scale = min(1, 容器/设计画布)：页面小于画布整体等比缩小，大于画布保持设计尺寸；
 *  - 基准位 = 居中层（offset + 设计坐标 × scale）；
 *  - 锚点解析：显式锚点（topright/bottomleft/center 等 8 值）按边保留设计间距（×scale）
 *    或居中带；遗留 topleft/缺失按设计间距 ≤ UI_EDGE_SNAP_DESIGN_PX 自动推断贴边，
 *    其余轴保持居中带——四边 UI 贴到画面边缘，中部 UI（弹窗/对话）居中不漂移。
 * @param {Object} component - { xPct, yPct, wPct, hPct, anchor? }
 * @param {{width?:number,height?:number}|null} canvas - 布局画布设计尺寸（缺省回退容器尺寸）
 * @param {number} containerW - 容器宽（逻辑像素）
 * @param {number} containerH - 容器高（逻辑像素）
 * @returns {{x:number,y:number,width:number,height:number,scale:number}}
 */
export function computeUiLayoutRect(component, canvas, containerW, containerH) {
  const designWidth = Number(canvas?.width) || containerW;
  const designHeight = Number(canvas?.height) || containerH;
  const xPct = Number(component?.xPct) || 0;
  const yPct = Number(component?.yPct) || 0;
  const wPct = Number(component?.wPct) || 0;
  const hPct = Number(component?.hPct) || 0;
  const scale = Math.min(1, containerW / designWidth, containerH / designHeight) || 1;
  const width = wPct * designWidth * scale;
  const height = hPct * designHeight * scale;
  const offsetX = (containerW - designWidth * scale) / 2;
  const offsetY = (containerH - designHeight * scale) / 2;
  const anchor = typeof component?.anchor === 'string' ? component.anchor : '';
  const x = snapEdgeToContainer(
    resolveAnchorSide('x', anchor),
    xPct * designWidth,
    (1 - xPct - wPct) * designWidth,
    offsetX + xPct * designWidth * scale,
    width,
    containerW,
    scale
  );
  const y = snapEdgeToContainer(
    resolveAnchorSide('y', anchor),
    yPct * designHeight,
    (1 - yPct - hPct) * designHeight,
    offsetY + yPct * designHeight * scale,
    height,
    containerH,
    scale
  );
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    scale
  };
}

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
   * 取布局组件的原始条目（含编辑器写入的内容字段，如 text / barColor / showText）。
   * @param {string} id
   * @returns {Object|null}
   */
  getComponent(id) {
    return this._map[id] || null;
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
    const component = this._map[id] || {};
    // 整层 UI 统一矩形计算（只缩不放 + 四边贴边吸附），与触屏 DOM 按钮/登录页共用同一语义
    const result = computeUiLayoutRect(p, this.layout?.canvas || null, containerW, containerH);
    for (const field of TEXT_LAYOUT_FIELDS) {
      if (Number.isFinite(p[field])) result[field] = p[field];
    }
    return result;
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
