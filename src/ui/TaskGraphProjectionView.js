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

/** TaskGraphSystem 的只读玩家任务投影；不持有任务状态、不发命令。 */
import { HudCanvasCache } from './HudCanvasCache.js';

const BODY_FONT_SIZE = 15;
const HEADER_FONT_SIZE = 17;
const LINE_HEIGHT = 23;
const HEADER_HEIGHT = 38;
const FOOTER_PAD = 8;
const PADDING_X = 12;
const TOGGLE_W = 50;
const TOGGLE_H = 22;
const SCROLLBAR_W = 8;
const SCROLLBAR_GAP = 6;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/** 超宽文本截断加省略号（仅离屏缓存重绘时执行，热路径零开销；避免 maxWidth 横向压扁汉字）。 */
function drawFittedText(c, text, x, y, maxWidth) {
  const str = String(text ?? '');
  if (maxWidth <= 0) return;
  if (c.measureText && typeof c.measureText === 'function') {
    const measured = c.measureText(str)?.width;
    if (Number.isFinite(measured) && measured > maxWidth) {
      const ellipsis = '…';
      let end = str.length;
      while (end > 1) {
        end -= 1;
        const candidate = str.slice(0, end) + ellipsis;
        if ((c.measureText(candidate)?.width || 0) <= maxWidth) {
          c.fillText(candidate, x, y);
          return;
        }
      }
    }
  }
  c.fillText(str, x, y, Math.max(1, maxWidth));
}

function fillRoundRect(c, x, y, w, h, r) {
  c.beginPath();
  if (typeof c.roundRect === 'function') c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
}

/** TaskGraphSystem 的只读玩家任务投影；不持有任务状态、不发命令。 */
export class TaskGraphProjectionView {
  constructor({ getTaskGraph = () => null, getActorId = () => null } = {}) {
    this.getTaskGraph = getTaskGraph;
    this.getActorId = getActorId;
    this.visible = true;
    /** 展开/收缩状态：true=只显示「任务追踪」标题栏与「展开」按钮。 */
    this.collapsed = false;
    /** 内容滚动偏移（像素）。 */
    this.scrollOffset = 0;
    /** 可选计数行提供器：() => string|null——返回文本时在任务行尾追加一行
     *  （玩法级实时计数，如「施粥 N · 发剑 M · 已招募 K/cap」）；null 不渲染。
     *  文本进 cacheKey，数字变化自动重绘，无需手动失效。 */
    this.getCounterLine = null;
    // 任务框静态内容缓存：行内容不变时每帧只 blit（fillText/stroke 不逐帧执行）
    this._cache = new HudCanvasCache();
    /** 最近一次渲染的实际框矩形（供滚轮/点击命中，框高随内容或收缩变化）。 */
    this._boxRect = null;
    /** 最近一次渲染的交互几何（展开按钮、滚动条轨道/滑块与滚动范围）。 */
    this._geom = null;
    this._dragThumb = null;
  }

  /** 注入计数行提供器（场景装配期调用一次；传 null 关闭计数行）。 */
  setCounterLineProvider(provider) {
    this.getCounterLine = typeof provider === 'function' ? provider : null;
  }

  _toggleCollapsed() {
    this.collapsed = !this.collapsed;
    this.scrollOffset = 0;
    this._dragThumb = null;
  }

  /**
   * 每帧输入驱动（在相机缩放消费滚轮之前调用）：
   * 处理「展开/收缩」按钮点击、滚动条拖动与悬停滚轮滚动；滚动时消费滚轮避免触发镜头缩放。
   * @param {Object} inputManager
   * @param {{blocked?:boolean}} [options] blocked=true（其他模态 UI 或截图模式）时不开启新交互
   */
  updateInput(inputManager, { blocked = false } = {}) {
    if (!inputManager) return false;
    const geom = this._geom;
    const box = this._boxRect;
    if (!this.visible || !geom || !box) {
      this._dragThumb = null;
      return false;
    }

    const mx = Number(inputManager.mouse?.x);
    const my = Number(inputManager.mouse?.y);
    const inToggle = Number.isFinite(mx) && Number.isFinite(my)
      && mx >= geom.toggleX && mx <= geom.toggleX + TOGGLE_W
      && my >= geom.toggleY && my <= geom.toggleY + TOGGLE_H;
    const inBox = Number.isFinite(mx) && Number.isFinite(my)
      && mx >= box.x && mx <= box.x + box.width && my >= box.y && my <= box.y + box.height;
    const inTrack = geom.hasScrollbar && Number.isFinite(mx) && Number.isFinite(my)
      && mx >= geom.trackX - 6 && mx <= geom.trackX + SCROLLBAR_W + 4
      && my >= geom.trackY && my <= geom.trackY + geom.trackH;

    // 滚动条拖动推进（按住左键期间持续跟手）
    if (this._dragThumb) {
      if (!blocked && inputManager.isMouseButtonDown?.(0) === true && geom.maxScroll > 0) {
        const travel = Math.max(1, geom.trackH - geom.thumbH);
        const ratio = clamp((my - geom.trackY - this._dragThumb.offsetY) / travel, 0, 1);
        this.scrollOffset = ratio * geom.maxScroll;
        inputManager.markMouseClickHandled?.();
        return true;
      }
      this._dragThumb = null;
    }

    if (blocked) return false;

    if (inputManager.isMouseClicked?.() && !inputManager.isMouseClickHandled?.()) {
      if (inToggle) {
        this._toggleCollapsed();
        inputManager.markMouseClickHandled?.();
        return true;
      }
      if (inTrack && geom.maxScroll > 0) {
        // 点击轨道空白处：滑块中心跳到点击位置并立即进入拖拽
        const thumbTopAtPoint = clamp(my - geom.trackY - geom.thumbH / 2, 0, Math.max(0, geom.trackH - geom.thumbH));
        const travel = Math.max(1, geom.trackH - geom.thumbH);
        this.scrollOffset = (thumbTopAtPoint / travel) * geom.maxScroll;
        this._dragThumb = { offsetY: geom.thumbH / 2 };
        inputManager.markMouseClickHandled?.();
        return true;
      }
      if (inBox) {
        inputManager.markMouseClickHandled?.();
        return true;
      }
    }

    // 鼠标悬停任务框滚轮滚动：消费滚轮，避免下方相机缩放抢走
    const wheelY = Number(inputManager.wheelDelta?.y) || 0;
    if (wheelY !== 0 && inBox && !this.collapsed && geom.maxScroll > 0) {
      this.scrollOffset = clamp(this.scrollOffset + wheelY * 0.6, 0, geom.maxScroll);
      inputManager.consumeWheelDelta?.();
      return true;
    }
    return false;
  }

  /**
   * 在 ScenePanelLayout 提供的正式屏幕 HUD 矩形内绘制当前玩家任务。
   * @param {CanvasRenderingContext2D} ctx
   * @param {{x:number,y:number,width:number,height:number}} rect
   */
  render(ctx, rect) {
    if (!this.visible || !ctx || !rect) {
      this._boxRect = null;
      this._geom = null;
      return false;
    }
    const { x, y, width, height } = rect;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      this._boxRect = null;
      this._geom = null;
      return false;
    }

    const tasks = this.getTaskGraph?.()?.getProjection?.(this.getActorId?.() || null) || [];
    if (tasks.length === 0) {
      this._boxRect = null;
      this._geom = null;
      return false;
    }

    const lines = [];
    for (const task of tasks) {
      lines.push({ text: task.title, accent: true, progress: null, completed: false });
      for (const node of (task.nodes || [])) {
        const requiredCount = Math.max(1, Math.floor(Number(node.requiredCount) || 1));
        const currentCount = Math.min(requiredCount, Math.max(0, Math.floor(Number(node.currentCount) || 0)));
        lines.push({
          text: `• ${node.label || node.nodeId}`,
          accent: false,
          // 仅计数型目标（requiredCount > 1）显示 x/y；requiredCount=1 的剧情步只靠完成变绿反馈
          progress: node.isObjective && requiredCount > 1 ? `${currentCount}/${requiredCount}` : null,
          completed: currentCount >= requiredCount
        });
        if (node.description && currentCount < requiredCount) {
          lines.push({ text: `  ${node.description}`, accent: false, progress: null, completed: false });
        }
      }
    }
    // 计数行（可选钩子）：玩法级实时计数，位于任务行尾
    const counterText = this.getCounterLine?.() || null;
    if (counterText) lines.push({ text: String(counterText), accent: false, progress: null, completed: false });

    const fontSize = BODY_FONT_SIZE;
    const lineHeight = LINE_HEIGHT;
    const contentH = lines.length * lineHeight;
    // 展开时框高贴合内容且不超过布局矩形高度（超出部分用下拉滚动条查看）；收缩时只占标题栏高度。
    const boxHeight = this.collapsed
      ? HEADER_HEIGHT
      : Math.min(height, Math.max(HEADER_HEIGHT + FOOTER_PAD + lineHeight, Math.ceil(HEADER_HEIGHT + FOOTER_PAD + contentH)));
    const viewportH = this.collapsed ? 0 : Math.max(0, boxHeight - HEADER_HEIGHT - FOOTER_PAD);
    const maxScroll = viewportH > 0 ? Math.max(0, contentH - viewportH) : 0;
    this.scrollOffset = clamp(this.scrollOffset, 0, maxScroll);

    const hasScrollbar = maxScroll > 0;
    const scrollbarReserve = hasScrollbar ? SCROLLBAR_W + SCROLLBAR_GAP + 4 : 0;
    const maxTextWidth = Math.max(1, width - PADDING_X * 2 - scrollbarReserve - 2);
    const toggleX = x + width - PADDING_X - TOGGLE_W;
    const toggleY = y + (HEADER_HEIGHT - TOGGLE_H) / 2;

    const trackX = x + width - PADDING_X - SCROLLBAR_W;
    const trackY = y + HEADER_HEIGHT;
    const trackH = viewportH;
    const thumbH = hasScrollbar ? Math.max(26, Math.min(trackH, Math.round(trackH * (viewportH / Math.max(1, contentH))))) : 0;
    const thumbTravel = Math.max(0, trackH - thumbH);
    const thumbY = trackY + (maxScroll > 0 ? Math.round(thumbTravel * (this.scrollOffset / maxScroll)) : 0);

    // 保存命中几何供 updateInput 使用
    this._boxRect = { x, y, width, height: boxHeight };
    this._geom = {
      toggleX, toggleY,
      trackX, trackY, trackH,
      thumbH, thumbY,
      hasScrollbar, maxScroll
    };

    const scrollPx = Math.round(this.scrollOffset);
    const startIndex = this.collapsed ? 0 : Math.max(0, Math.floor(scrollPx / lineHeight));
    const endIndex = this.collapsed ? -1 : Math.min(lines.length - 1, Math.ceil((scrollPx + viewportH) / lineHeight));
    const visibleSlice = startIndex <= endIndex ? lines.slice(startIndex, endIndex + 1) : [];
    const toggleLabel = this.collapsed ? '展开' : '收缩';

    // 静态内容缓存：可见行文本/进度/滚动偏移/尺寸不变时每帧只 blit 一次
    const drawContent = (c, ox, oy) => {
      c.save();
      fillRoundRect(c, ox, oy, width, boxHeight, 5);
      c.fillStyle = 'rgba(10, 16, 30, 0.82)';
      c.fill();
      c.strokeStyle = '#c49a52';
      c.lineWidth = 1;
      c.stroke();

      // 标题行 + 展开/收缩按钮
      c.textBaseline = 'middle';
      c.font = `bold ${HEADER_FONT_SIZE}px Microsoft YaHei, Arial`;
      c.fillStyle = '#f0d080';
      c.textAlign = 'left';
      c.fillText('任务追踪', ox + PADDING_X, oy + HEADER_HEIGHT / 2);
      c.beginPath();
      c.strokeStyle = 'rgba(196, 154, 82, 0.4)';
      c.moveTo(ox + PADDING_X, oy + HEADER_HEIGHT - 0.5);
      c.lineTo(ox + width - PADDING_X, oy + HEADER_HEIGHT - 0.5);
      c.stroke();

      const btnX = ox + width - PADDING_X - TOGGLE_W;
      const btnY = oy + (HEADER_HEIGHT - TOGGLE_H) / 2;
      fillRoundRect(c, btnX, btnY, TOGGLE_W, TOGGLE_H, 4);
      c.fillStyle = 'rgba(196, 154, 82, 0.24)';
      c.fill();
      c.strokeStyle = '#c49a52';
      c.lineWidth = 1;
      c.stroke();
      c.font = '14px Microsoft YaHei, Arial';
      c.fillStyle = '#f0d080';
      c.textAlign = 'center';
      c.fillText(toggleLabel, btnX + TOGGLE_W / 2, btnY + TOGGLE_H / 2);

      // 滚动条轨道（滑块在主画布实时绘制，拖动滑块无需重烘焙文字）
      if (hasScrollbar) {
        c.fillStyle = 'rgba(255, 255, 255, 0.12)';
        c.fillRect(ox + width - PADDING_X - SCROLLBAR_W, oy + HEADER_HEIGHT, SCROLLBAR_W, trackH);
      }

      if (!this.collapsed && visibleSlice.length > 0) {
        c.save();
        c.beginPath();
        c.rect(ox + PADDING_X - 2, oy + HEADER_HEIGHT, width - PADDING_X * 2, viewportH);
        c.clip();
        c.textAlign = 'left';
        visibleSlice.forEach((line, offset) => {
          const index = startIndex + offset;
          const baselineY = oy + HEADER_HEIGHT + (index * lineHeight - scrollPx) + lineHeight / 2;
          const progressWidth = line.progress ? Math.max(36, fontSize * 2.8) : 0;
          c.fillStyle = line.accent ? '#f0d080' : (line.completed ? '#8fd6a1' : '#d6dbe8');
          c.font = `${fontSize}px Microsoft YaHei, Arial`;
          c.textAlign = 'left';
          drawFittedText(c, line.text, ox + PADDING_X, baselineY, maxTextWidth - progressWidth);
          if (line.progress) {
            c.fillStyle = line.completed ? '#8fd6a1' : '#f0d080';
            c.textAlign = 'right';
            c.fillText(line.progress, ox + width - PADDING_X - scrollbarReserve, baselineY);
          }
        });
        c.restore();
      }
      c.restore();
    };
    const cacheKey = `task|${Math.round(width)}x${Math.round(boxHeight)}|fs${fontSize}|col${this.collapsed ? 1 : 0}|sc${scrollPx}|` +
      visibleSlice.map(line =>
        `${line.completed ? 1 : 0}${line.accent ? 1 : 0}|${line.text}|${line.progress || ''}`
      ).join(';');
    const cached = this._cache.get(cacheKey, width, boxHeight, c => drawContent(c, 0, 0));
    if (cached) ctx.drawImage(cached, x, y, width, boxHeight);
    else drawContent(ctx, x, y);

    // 下拉滚动条滑块（实时绘制在主画布上）
    if (hasScrollbar) {
      ctx.save();
      ctx.fillStyle = '#c49a52';
      fillRoundRect(ctx, trackX, thumbY, SCROLLBAR_W, thumbH, 3);
      ctx.fill();
      ctx.restore();
    }
    return true;
  }
}

export default TaskGraphProjectionView;
