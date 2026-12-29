/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * FogOfWarGrid.js
 * 单个 region 的探索/可见网格（纯逻辑、零 DOM/Canvas 依赖）。
 * - explored：持久化掩码（0 未探索 / 1 已探索），只增不减（clearExplored 除外）
 * - visible：当前可见掩码（每 tick 重算，不入档）
 * - baselineExplored：本次激活/恢复稳定后的探索基线（仅运行时，用于判定「首次新探索」事件，防止旧档全亮误发事件）
 * - displayAlpha：渲染插值透明度（0~255，仅运行时；渲染层凭 displayRevision 更新像素）
 */

export const CELL_UNEXPLORED = 0;
export const CELL_EXPLORED = 1;
export const CELL_VISIBLE = 2;

const finite = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

export class FogOfWarGrid {
  /**
   * @param {{regionId:string, originX?:number, originY?:number, cellSize?:number, cols?:number, rows?:number, width?:number, height?:number}} options
   */
  constructor(options = {}) {
    this.regionId = String(options.regionId || '');
    this.cellSize = Math.max(16, Math.round(finite(options.cellSize, 64)));
    this.originX = finite(options.originX, 0);
    this.originY = finite(options.originY, 0);
    const width = finite(options.width, this.cellSize);
    const height = finite(options.height, this.cellSize);
    this.cols = Math.max(1, Math.round(finite(options.cols, Math.ceil(width / this.cellSize))));
    this.rows = Math.max(1, Math.round(finite(options.rows, Math.ceil(height / this.cellSize))));
    this.size = this.cols * this.rows;

    this.explored = new Uint8Array(this.size);
    this.visible = new Uint8Array(this.size);
    this.nextVisible = new Uint8Array(this.size);
    this.baselineExplored = new Uint8Array(this.size);
    this.displayAlpha = new Uint8ClampedArray(this.size);

    this.exploredRevision = 1;
    this.visionRevision = 1;
    this.displayRevision = 1;
  }

  /**
   * 按世界包围盒创建网格。bounds 支持 { left, top, right, bottom } 或 { x, y, width, height }。
   */
  static createForBounds({ regionId, bounds = {}, cellSize = 64 } = {}) {
    const size = Math.max(16, Math.round(finite(cellSize, 64)));
    const left = Number.isFinite(bounds.left) ? bounds.left : finite(bounds.x, 0);
    const top = Number.isFinite(bounds.top) ? bounds.top : finite(bounds.y, 0);
    const right = Number.isFinite(bounds.right) ? bounds.right : left + finite(bounds.width, 1280);
    const bottom = Number.isFinite(bounds.bottom) ? bounds.bottom : top + finite(bounds.height, 720);
    const originX = Math.floor(left / size) * size;
    const originY = Math.floor(top / size) * size;
    const cols = Math.max(1, Math.ceil((right - originX) / size));
    const rows = Math.max(1, Math.ceil((bottom - originY) / size));
    return new FogOfWarGrid({ regionId, originX, originY, cellSize: size, cols, rows });
  }

  /** 判断网格参数是否与给定参数完全一致（存档网格尺寸匹配校验用）。 */
  matchesMeta(meta) {
    if (!meta || typeof meta !== 'object') return false;
    return Number(meta.originX) === this.originX
      && Number(meta.originY) === this.originY
      && Number(meta.cellSize) === this.cellSize
      && Number(meta.cols) === this.cols
      && Number(meta.rows) === this.rows;
  }

  toMeta() {
    return {
      originX: this.originX,
      originY: this.originY,
      cellSize: this.cellSize,
      cols: this.cols,
      rows: this.rows
    };
  }

  cellCenterX(col) {
    return this.originX + (col + 0.5) * this.cellSize;
  }

  cellCenterY(row) {
    return this.originY + (row + 0.5) * this.cellSize;
  }

  /** 世界坐标转格子下标，越界返回 -1。 */
  indexAt(wx, wy) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return -1;
    const col = Math.floor((wx - this.originX) / this.cellSize);
    const row = Math.floor((wy - this.originY) / this.cellSize);
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return -1;
    return row * this.cols + col;
  }

  isExploredAt(wx, wy) {
    const idx = this.indexAt(wx, wy);
    return idx >= 0 ? this.explored[idx] === 1 : false;
  }

  isVisibleAt(wx, wy) {
    const idx = this.indexAt(wx, wy);
    return idx >= 0 ? this.visible[idx] === 1 : false;
  }

  getStateAt(wx, wy) {
    const idx = this.indexAt(wx, wy);
    if (idx < 0) return CELL_UNEXPLORED;
    return this.visible[idx] === 1 ? CELL_VISIBLE : (this.explored[idx] === 1 ? CELL_EXPLORED : CELL_UNEXPLORED);
  }

  /**
   * 内部通用：把世界圆/椭圆 (cx, cy, rx=r, ry=ry) 覆盖的格中心所在格写入 target 数组 1，返回是否有写入。
   * 默认 ry=r 退化为精确圆（与原圆形盖章逐像素一致）；ry<r 用于斜45度投影的横宽竖扁地面椭圆。
   */
  _stampInto(target, cx, cy, r, ry = r) {
    const radiusY = Number.isFinite(ry) && ry > 0 ? ry : r;
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) return false;
    const rx2 = r * r;
    const ry2 = radiusY * radiusY;
    const cell = this.cellSize;
    const ox = this.originX;
    const oy = this.originY;
    const colMin = Math.max(0, Math.floor((cx - r - ox) / cell));
    const colMax = Math.min(this.cols - 1, Math.floor((cx + r - ox) / cell));
    const rowMin = Math.max(0, Math.floor((cy - radiusY - oy) / cell));
    const rowMax = Math.min(this.rows - 1, Math.floor((cy + radiusY - oy) / cell));
    if (colMin > colMax || rowMin > rowMax) return false;

    let changed = false;
    for (let row = rowMin; row <= rowMax; row += 1) {
      const centerY = oy + (row + 0.5) * cell;
      const dy = centerY - cy;
      const dy2 = dy * dy;
      if (dy2 > ry2) continue;
      const halfSpan = (radiusY === r)
        ? (Math.sqrt(Math.max(0, rx2 - dy2)) + 1e-7)
        : (r * Math.sqrt(Math.max(0, 1 - dy2 / ry2)) + 1e-7);
      const cStart = Math.max(colMin, Math.ceil((cx - halfSpan - ox) / cell - 0.5));
      const cEnd = Math.min(colMax, Math.floor((cx + halfSpan - ox) / cell - 0.5));
      if (cStart > cEnd) continue;
      const rowOffset = row * this.cols;
      for (let col = cStart; col <= cEnd; col += 1) {
        const idx = rowOffset + col;
        if (target[idx] === 0) {
          target[idx] = 1;
          changed = true;
        }
      }
    }
    return changed;
  }

  /**
   * 按一组局部视野源重算 visible 并同步推进 explored。
   * viewer 可带可选 ry（纵向半轴，斜45度椭圆用）；未给或非正数时 ry=radius（正圆）。
   * @param {Array<{x:number, y:number, radius:number, ry?:number}>} viewers
   * @returns {{visionChanged:boolean, exploredChanged:boolean}}
   */
  recomputeVisible(viewers = []) {
    this.nextVisible.fill(0);
    let exploredChanged = false;
    if (Array.isArray(viewers)) {
      for (let index = 0; index < viewers.length; index += 1) {
        const viewer = viewers[index];
        if (!viewer) continue;
        const x = Number(viewer.x);
        const y = Number(viewer.y);
        const radius = Number(viewer.radius);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius <= 0) continue;
        const ryRaw = Number(viewer.ry);
        const ry = Number.isFinite(ryRaw) && ryRaw > 0 ? ryRaw : radius;
        this._stampInto(this.nextVisible, x, y, radius, ry);
        if (this._stampInto(this.explored, x, y, radius, ry)) exploredChanged = true;
      }
    }

    let visionChanged = false;
    for (let index = 0; index < this.size; index += 1) {
      if (this.visible[index] !== this.nextVisible[index]) {
        this.visible[index] = this.nextVisible[index];
        visionChanged = true;
      }
    }
    if (exploredChanged) this.exploredRevision += 1;
    if (visionChanged) this.visionRevision += 1;
    return { visionChanged, exploredChanged };
  }

  /** 永久揭开指定世界圆的探索掩码（不动 visible，由下次重算刷新）。返回是否有新增探索格。 */
  revealAreaExplored(cx, cy, radius) {
    const changed = this._stampInto(this.explored, cx, cy, radius);
    if (changed) this.exploredRevision += 1;
    return changed;
  }

  revealAllExplored() {
    const hadZero = this.explored.includes(0);
    if (hadZero) {
      this.explored.fill(1);
      this.exploredRevision += 1;
    }
    return hadZero;
  }

  clearExplored() {
    const hadOne = this.explored.includes(1);
    this.explored.fill(0);
    this.baselineExplored.fill(0);
    if (hadOne) this.exploredRevision += 1;
    return hadOne;
  }

  /** 直接载入解码后的探索掩码（长度必须等于网格 size）。 */
  loadExplored(data) {
    if (!(data instanceof Uint8Array) || data.length !== this.size) return false;
    this.explored.set(data);
    this.exploredRevision += 1;
    return true;
  }

  /**
   * 记录当前探索基线：只有「基线之后才新变为已探索」的格子才算本局首次新探索，
   * 防止旧档默认全探索或读档恢复时把既有探索误判为新发现。
   */
  captureBaseline() {
    this.baselineExplored.set(this.explored);
  }

  /**
   * 判断命名圆区域 (cx, cy, radius) 内是否存在基线之后新探索的格子。
   */
  hasNewlyExploredInCircle(cx, cy, radius) {
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(radius) || radius <= 0) return false;
    const r2 = radius * radius;
    const cell = this.cellSize;
    const ox = this.originX;
    const oy = this.originY;
    const colMin = Math.max(0, Math.floor((cx - radius - ox) / cell));
    const colMax = Math.min(this.cols - 1, Math.floor((cx + radius - ox) / cell));
    const rowMin = Math.max(0, Math.floor((cy - radius - oy) / cell));
    const rowMax = Math.min(this.rows - 1, Math.floor((cy + radius - oy) / cell));
    for (let row = rowMin; row <= rowMax; row += 1) {
      const dy = oy + (row + 0.5) * cell - cy;
      const dy2 = dy * dy;
      if (dy2 > r2) continue;
      const halfSpan = Math.sqrt(r2 - dy2) + 1e-7;
      const cStart = Math.max(colMin, Math.ceil((cx - halfSpan - ox) / cell - 0.5));
      const cEnd = Math.min(colMax, Math.floor((cx + halfSpan - ox) / cell - 0.5));
      const rowOffset = row * this.cols;
      for (let col = cStart; col <= cEnd; col += 1) {
        const idx = rowOffset + col;
        if (this.explored[idx] === 1 && this.baselineExplored[idx] === 0) return true;
      }
    }
    return false;
  }

  /**
   * 推进渲染透明度插值；返回本次是否修改了像素透明度（用于 displayRevision 收敛判定）。
   */
  updateDisplayAlpha({ unexploredAlpha = 0.94, exploredAlpha = 0.48, fadeStep = 0.35, snap = false } = {}) {
    const fullU = Math.max(0, Math.min(255, Math.round(unexploredAlpha * 255)));
    const fullE = Math.max(0, Math.min(255, Math.round(exploredAlpha * 255)));
    const step = Math.max(0.01, Math.min(1, fadeStep));
    let changed = false;
    for (let index = 0; index < this.size; index += 1) {
      const target = this.visible[index] === 1 ? 0 : (this.explored[index] === 1 ? fullE : fullU);
      const current = this.displayAlpha[index];
      if (current === target) continue;
      if (snap || step >= 1) {
        this.displayAlpha[index] = target;
      } else {
        const next = current + (target - current) * step;
        // 收敛吸附，避免 Uint8 四舍五入造成差 1 长时间抖动
        this.displayAlpha[index] = Math.abs(target - next) < 1 ? target : next;
      }
      changed = true;
    }
    if (changed) this.displayRevision += 1;
    return changed;
  }
}
