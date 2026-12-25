/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * SceneStatusBadgesView - 小地图侧资源读数与军团徽章（框架级只读 HUD 视图）
 *
 * 两个独立元素，矩形由 ScenePanelLayout._screenHudRects 提供（UI 编辑器可覆盖）：
 * - 资源读数行（小地图左侧）：`军粮: N   军饷: N`——数据经 getSupplies 提供器
 *   （典型实现 = 玩家 inventory.getItemCount）；
 * - 军团徽章（小地图下方）：`{label} · {unit} ×N`——数据经 getArmyBadge 提供器
 *   （典型实现 = 按 armyId 统计存活编制成员），count<=0 整块隐藏。
 *
 * 与 TaskGraphProjectionView 同款约定：只读投影、不持有业务状态、providers 注入，
 * 未注入提供器的场景自然整块不渲染（零回归）。
 */

const BADGE_STYLE = Object.freeze({
  background: 'rgba(10, 16, 30, 0.82)',
  border: '#c49a52',
  label: '#f0d080',
  value: '#d6dbe8',
  accent: '#8fd6a1'
});

export class SceneStatusBadgesView {
  constructor({ getSupplies = null, getArmyBadge = null, onBadgeClick = null } = {}) {
    /** () => {food:number, copper:number}|null——资源读数（粮草/饷钱计数） */
    this.getSupplies = typeof getSupplies === 'function' ? getSupplies : null;
    /** () => {label:string, unit:string, count:number}|null——军团徽章 */
    this.getArmyBadge = typeof getArmyBadge === 'function' ? getArmyBadge : null;
    /** 军团徽章左键回调（点徽章 = 打开军团详情面板） */
    this.onBadgeClick = typeof onBadgeClick === 'function' ? onBadgeClick : null;
    /** 每帧缓存的实际渲染矩形（UIClickHandler 命中判定读 x/y/width/height getter）。 */
    this._lastSupplyRect = null;
    this._lastArmyRect = null;
  }

  /** 徽章可点击契约：命中区域 = 军团徽章矩形（随布局每帧刷新）。 */
  get x() { return this._lastArmyRect?.x ?? 0; }
  get y() { return this._lastArmyRect?.y ?? 0; }
  get width() { return this._lastArmyRect?.width ?? 0; }
  get height() { return this._lastArmyRect?.height ?? 0; }
  get visible() {
    return Boolean(this._lastSupplyRect || (this.getArmyBadge && this._lastArmyRect));
  }

  /** 左键点击军团徽章 = 打开军团详情面板（命中判定由 UIClickHandler 按 getter 矩形完成）。 */
  handleMouseClick(x, y, button = 'left') {
    if (button !== 'left') return false;
    const rect = this._lastArmyRect;
    if (!rect || !this.getArmyBadge) return false;
    if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) return false;
    if (this.getArmyBadge() == null) return false;
    this.onBadgeClick?.();
    return true;
  }

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {{supplyRect?: {x,y,width,height}|null, armyRect?: {x,y,width,height}|null}} rects
   * @returns {boolean} 是否绘制了任一元素
   */
  render(ctx, { supplyRect = null, armyRect = null } = {}) {
    this._lastSupplyRect = supplyRect && this._validRect(supplyRect) ? supplyRect : null;
    this._lastArmyRect = armyRect && this._validRect(armyRect) ? armyRect : null;
    if (!ctx) return false;
    let drawn = false;
    if (supplyRect && this.getSupplies) drawn = this._renderSupplies(ctx, supplyRect) || drawn;
    if (armyRect && this.getArmyBadge) drawn = this._renderArmyBadge(ctx, armyRect) || drawn;
    return drawn;
  }

  _renderSupplies(ctx, rect) {
    const supplies = this.getSupplies();
    if (!supplies || !this._validRect(rect)) return false;
    const food = Math.max(0, Math.floor(Number(supplies.food) || 0));
    const copper = Math.max(0, Math.floor(Number(supplies.copper) || 0));
    const merit = Math.max(0, Math.floor(Number(supplies.merit) || 0));
    this._panel(ctx, rect, (c, ox, oy, w, h, fontSize) => {
      const baselineY = oy + h / 2;
      c.textBaseline = 'middle';
      c.font = `${fontSize}px Microsoft YaHei, Arial`;
      c.textAlign = 'left';
      const second = ox + w * 0.36;
      const third = ox + w * 0.70;
      c.fillStyle = BADGE_STYLE.label;
      c.fillText('军粮', ox + 10, baselineY);
      c.fillStyle = BADGE_STYLE.value;
      c.fillText(`${food}`, ox + 10 + fontSize * 1.9, baselineY);
      c.fillStyle = BADGE_STYLE.label;
      c.fillText('军饷', second, baselineY);
      c.fillStyle = BADGE_STYLE.value;
      c.fillText(`${copper}`, second + fontSize * 1.9, baselineY);
      c.fillStyle = BADGE_STYLE.label;
      c.fillText('军功', third, baselineY);
      c.fillStyle = BADGE_STYLE.value;
      c.fillText(`${merit}`, third + fontSize * 1.9, baselineY);
    });
    return true;
  }

  _renderArmyBadge(ctx, rect) {
    const badge = this.getArmyBadge();
    if (!badge || !this._validRect(rect)) return false;
    const count = Math.max(0, Math.floor(Number(badge.count) || 0));
    if (count <= 0) return false;
    const label = String(badge.label || '军团');
    const unit = String(badge.unit || '士兵');
    this._panel(ctx, rect, (c, ox, oy, w, h, fontSize) => {
      const baselineY = oy + h / 2;
      c.textBaseline = 'middle';
      // 小旗帜图标（旗杆 + 三角旗）+ 军团名 + 兵力
      const flagX = ox + 8;
      const flagTop = baselineY - fontSize * 0.55;
      c.strokeStyle = BADGE_STYLE.label;
      c.lineWidth = 1.3;
      c.beginPath();
      c.moveTo(flagX, flagTop + fontSize * 1.15);
      c.lineTo(flagX, flagTop);
      c.stroke();
      c.fillStyle = BADGE_STYLE.label;
      c.beginPath();
      c.moveTo(flagX, flagTop);
      c.lineTo(flagX + fontSize * 0.62, flagTop + fontSize * 0.28);
      c.lineTo(flagX, flagTop + fontSize * 0.55);
      c.closePath();
      c.fill();
      c.font = `${fontSize}px Microsoft YaHei, Arial`;
      c.textAlign = 'left';
      c.fillStyle = BADGE_STYLE.label;
      const labelX = flagX + fontSize * 0.95;
      c.fillText(label, labelX, baselineY, Math.max(1, w - (labelX - ox) - 10 - fontSize * 3.6));
      c.textAlign = 'right';
      c.fillStyle = BADGE_STYLE.accent;
      c.fillText(`${unit} ×${count}`, ox + w - 10, baselineY);
    });
    return true;
  }

  _panel(ctx, rect, drawInner) {
    const { x, y, width, height } = rect;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 5);
    ctx.fillStyle = BADGE_STYLE.background;
    ctx.fill();
    ctx.strokeStyle = BADGE_STYLE.border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.clip();
    const fontSize = Math.max(11, Math.min(14, Math.round(height * 0.44)));
    drawInner(ctx, x, y, width, height, fontSize);
    ctx.restore();
  }

  _validRect(rect) {
    const { x, y, width, height } = rect || {};
    return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
  }
}

export default SceneStatusBadgesView;
