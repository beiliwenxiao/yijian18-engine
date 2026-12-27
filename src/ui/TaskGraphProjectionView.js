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

export class TaskGraphProjectionView {
  constructor({ getTaskGraph = () => null, getActorId = () => null } = {}) {
    this.getTaskGraph = getTaskGraph;
    this.getActorId = getActorId;
    this.visible = true;
    /** 可选计数行提供器：() => string|null——返回文本时在任务行尾追加一行
     *  （玩法级实时计数，如「施粥 N · 发剑 M · 已招募 K/cap」）；null 不渲染。
     *  文本进 cacheKey，数字变化自动重绘，无需手动失效。 */
    this.getCounterLine = null;
    // 任务框静态内容缓存：行内容不变时每帧只 blit（fillText/stroke 不逐帧执行）
    this._cache = new HudCanvasCache();
  }

  /** 注入计数行提供器（场景装配期调用一次；传 null 关闭计数行）。 */
  setCounterLineProvider(provider) {
    this.getCounterLine = typeof provider === 'function' ? provider : null;
  }

  /**
   * 在 ScenePanelLayout 提供的正式屏幕 HUD 矩形内绘制当前玩家任务。
   * @param {CanvasRenderingContext2D} ctx
   * @param {{x:number,y:number,width:number,height:number}} rect
   */
  render(ctx, rect) {
    if (!this.visible || !ctx || !rect) return false;
    const { x, y, width, height } = rect;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return false;

    const tasks = this.getTaskGraph?.()?.getProjection?.(this.getActorId?.() || null) || [];
    if (tasks.length === 0) return false;

    const lines = [{ text: '任务追踪', accent: true, strong: true, progress: null }];
    for (const task of tasks.slice(0, 3)) {
      const taskRequiredCount = Math.max(0, Math.floor(Number(task.requiredCount) || 0));
      const taskCurrentCount = Math.min(taskRequiredCount, Math.max(0, Math.floor(Number(task.currentCount) || 0)));
      // 任务标题行不显示总步数计数——多目标剧情链的 x/N 总进度是噪声，总览留给任务面板
      lines.push({
        text: task.title,
        accent: true,
        strong: false,
        progress: null,
        completed: taskRequiredCount > 0 && taskCurrentCount >= taskRequiredCount
      });
      for (const node of task.nodes.slice(0, 3)) {
        const requiredCount = Math.max(1, Math.floor(Number(node.requiredCount) || 1));
        const currentCount = Math.min(requiredCount, Math.max(0, Math.floor(Number(node.currentCount) || 0)));
        lines.push({
          text: `• ${node.label || node.nodeId}`,
          accent: false,
          strong: false,
          // 仅计数型目标（requiredCount > 1）显示 x/y；requiredCount=1 的剧情步只靠完成变绿反馈
          progress: node.isObjective && requiredCount > 1 ? `${currentCount}/${requiredCount}` : null,
          completed: currentCount >= requiredCount
        });
        if (node.description && currentCount < requiredCount) {
          lines.push({ text: `  ${node.description}`, accent: false, strong: false, progress: null, completed: false });
        }
      }
    }
    // 计数行（可选钩子）：玩法级实时计数，位于任务行尾
    const counterText = this.getCounterLine?.() || null;
    if (counterText) lines.push({ text: String(counterText), accent: false, strong: false, progress: null });

    const paddingX = Math.max(8, Math.min(14, Math.round(width * 0.04)));
    const paddingY = Math.max(6, Math.min(12, Math.round(height / 14)));
    const lineHeight = Math.max(16, Math.min(22, Math.round(height / 7)));
    const maxLines = Math.max(1, Math.floor((height - paddingY * 2) / lineHeight));
    const contentLines = Math.min(lines.length, maxLines);
    const visibleLines = lines.slice(0, contentLines);
    // 框高贴合内容，不留空行；不超过布局矩形高度。
    const boxHeight = Math.min(height, paddingY * 2 + contentLines * lineHeight);
    const fontSize = Math.max(11, Math.min(15, Math.round(lineHeight * 0.68)));
    const maxTextWidth = Math.max(1, width - paddingX * 2);

    // 静态内容缓存：行文本/进度/完成态/尺寸不变时每帧只 blit 一次
    const drawContent = (c, ox, oy) => {
      c.save();
      c.beginPath();
      c.roundRect(ox, oy, width, boxHeight, 5);
      c.clip();
      c.fillStyle = 'rgba(10, 16, 30, 0.82)';
      c.fillRect(ox, oy, width, boxHeight);
      c.strokeStyle = '#c49a52';
      c.lineWidth = 1;
      c.stroke();
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      visibleLines.forEach((line, index) => {
        const baselineY = oy + paddingY + lineHeight * (index + 0.5);
        const progressWidth = line.progress ? Math.max(34, fontSize * 3.2) : 0;
        c.fillStyle = line.accent ? '#f0d080' : '#d6dbe8';
        c.font = `${line.strong ? 'bold ' : ''}${fontSize}px Microsoft YaHei, Arial`;
        c.textAlign = 'left';
        c.fillText(line.text, ox + paddingX, baselineY, Math.max(1, maxTextWidth - progressWidth));
        if (line.progress) {
          c.fillStyle = line.completed ? '#8fd6a1' : '#f0d080';
          c.textAlign = 'right';
          c.fillText(line.progress, ox + width - paddingX, baselineY, progressWidth);
        }
      });
      c.restore();
    };
    const cacheKey = `task|${Math.round(width)}x${Math.round(boxHeight)}|fs${fontSize}` +
      `|${lines.map(line =>
        `${line.completed ? 1 : 0}${line.strong ? 1 : 0}${line.accent ? 1 : 0}|${line.text}|${line.progress || ''}`
      ).join(';')}`;
    const cached = this._cache.get(cacheKey, width, boxHeight, c => drawContent(c, 0, 0));
    if (cached) {
      ctx.drawImage(cached, x, y, width, boxHeight);
      return true;
    }
    drawContent(ctx, x, y);
    return true;
  }
}

export default TaskGraphProjectionView;
