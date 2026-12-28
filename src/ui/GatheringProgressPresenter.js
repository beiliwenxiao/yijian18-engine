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

/**
 * GatheringProgressPresenter - 世界空间头顶动作进度表现。
 * 默认消费 GatheringSystem 事件，也允许其他短时动作使用独立 owner；只读表现不持有业务状态。
 */
export class GatheringProgressPresenter {
  constructor({ width = 168, height = 9, offsetY = 18 } = {}) {
    this.width = Math.max(20, Number(width) || 84);
    this.height = Math.max(4, Number(height) || 9);
    this.offsetY = Math.max(0, Number(offsetY) || 18);
    this.actor = null;
    this.owner = null;
    this.progress = 0;
    this.visible = false;
    /** 可选作业插图卡片描述 { width, height, render(ctx, x, y, w, h) }（缺省不绘制，采集等旧调用零变化）。 */
    this.banner = null;
  }

  handleEvent(event, data = {}, actor = null, owner = 'gathering') {
    const normalizedOwner = owner || 'gathering';
    if (event === 'started') {
      this.owner = normalizedOwner;
      this.actor = actor || null;
      this.progress = Math.max(0, Math.min(1, Number(data.progress) || 0));
      this.visible = Boolean(this.actor);
      this.banner = data?.banner || null;
      return this.visible;
    }
    if (event === 'progress') {
      if (this.owner !== normalizedOwner) return false;
      this.actor = actor || this.actor;
      this.progress = Math.max(0, Math.min(1, Number(data.progress) || 0));
      this.visible = Boolean(this.actor);
      this.banner = data?.banner || null;
      return this.visible;
    }
    if ((event === 'completed' || event === 'interrupted') && this.owner === normalizedOwner) {
      this.clear();
    }
    return false;
  }

  render(ctx, viewport = null) {
    if (!this.visible) return false;
    // 屏幕空间：水平居中、垂直居中（屏幕上下正中间）
    const width = Math.max(1, Number(viewport?.width) || 0);
    const height = Math.max(1, Number(viewport?.height) || 0);
    if (!width || !height) return false;
    const left = width / 2 - this.width / 2;
    const top = height / 2 - this.height / 2;
    const fillWidth = Math.max(0, (this.width - 2) * this.progress);

    ctx.save();
    const banner = this.banner;
    if (banner && typeof banner.render === 'function') {
      const bw = Math.max(80, Number(banner.width) || 240);
      const bh = Math.max(60, Number(banner.height) || 140);
      const bx = Math.round(width / 2 - bw / 2);
      const by = Math.round(top - bh - 14);
      ctx.fillStyle = 'rgba(12, 10, 8, 0.92)';
      ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
      ctx.strokeStyle = '#c49a52';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
      banner.render(ctx, bx, by, bw, bh);
    }
    ctx.fillStyle = 'rgba(12, 10, 8, 0.88)';
    ctx.fillRect(left - 2, top - 2, this.width + 4, this.height + 4);
    ctx.fillStyle = '#362f25';
    ctx.fillRect(left, top, this.width, this.height);
    if (fillWidth > 0) {
      ctx.fillStyle = this.progress >= 1 ? '#e5c45b' : '#7fc45b';
      ctx.fillRect(left + 1, top + 1, fillWidth, this.height - 2);
    }
    ctx.strokeStyle = '#ead89a';
    ctx.lineWidth = 1;
    ctx.strokeRect(left - 0.5, top - 0.5, this.width + 1, this.height + 1);
    ctx.restore();
    return true;
  }

  clear() {
    this.actor = null;
    this.owner = null;
    this.progress = 0;
    this.visible = false;
    this.banner = null;
  }

  dispose() {
    this.clear();
  }
}

export default GatheringProgressPresenter;