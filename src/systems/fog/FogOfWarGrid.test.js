/**
 * FogOfWarGrid.test.js
 * 战争迷雾网格：三态转换、圆形盖章边界与裁剪、版本号递增规则、探索基线与透明度插值收敛。
 */

import { describe, it, expect } from 'vitest';
import { FogOfWarGrid, CELL_UNEXPLORED, CELL_EXPLORED, CELL_VISIBLE } from './FogOfWarGrid.js';

describe('FogOfWarGrid', () => {
  it('createForBounds 向下对齐 cellSize 并完整覆盖世界包围盒', () => {
    const grid = FogOfWarGrid.createForBounds({
      regionId: 'r1',
      bounds: { left: 10, top: 70, right: 1290, bottom: 800 },
      cellSize: 64
    });
    expect(grid.originX).toBe(0);
    expect(grid.originY).toBe(64);
    expect(grid.cols).toBe(Math.ceil(1290 / 64));
    expect(grid.rows).toBe(Math.ceil((800 - 64) / 64));
    expect(grid.originX).toBeLessThanOrEqual(10);
    expect(grid.originX + grid.cols * 64).toBeGreaterThanOrEqual(1290);
    expect(grid.originY + grid.rows * 64).toBeGreaterThanOrEqual(800);
    expect(grid.size).toBe(grid.cols * grid.rows);
  });

  it('圆形盖章只覆盖半径内格中心，越界裁剪不越界串行写入', () => {
    const grid = FogOfWarGrid.createForBounds({
      regionId: 'r1',
      bounds: { left: 0, top: 0, right: 20 * 64, bottom: 12 * 64 },
      cellSize: 64
    });
    // 圆心取格 (4,4) 的中心 (288,288)，半径 70：轴向相邻格距 64 覆盖，对角格距 90.5 不覆盖
    grid.recomputeVisible([{ x: 288, y: 288, radius: 70 }]);
    expect(grid.isVisibleAt(4 * 64 + 32, 4 * 64 + 32)).toBe(true);
    expect(grid.isVisibleAt(5 * 64 + 32, 4 * 64 + 32)).toBe(true);
    expect(grid.isVisibleAt(3 * 64 + 32, 4 * 64 + 32)).toBe(true);
    expect(grid.isVisibleAt(6 * 64 + 32, 4 * 64 + 32)).toBe(false);
    expect(grid.isVisibleAt(5 * 64 + 32, 5 * 64 + 32)).toBe(false);

    // 负半轴外圆心不得抛错或写坏数组结构
    const beforeSize = grid.size;
    grid.recomputeVisible([{ x: -10, y: -10, radius: 80 }, { x: 99999, y: 99999, radius: 50 }]);
    expect(grid.explored.length).toBe(beforeSize);
    expect(grid.visible.length).toBe(beforeSize);
  });

  it('椭圆视野盖章（rx=radius, ry=rx*ratio）：横向半径不变，纵向按半轴压缩，explored 同步椭圆', () => {
    const grid = new FogOfWarGrid({ regionId: 'r1', originX: 0, originY: 0, cellSize: 64, cols: 20, rows: 20 });
    // 中心 (672,672) 为格 (10,10) 中心；rx=160, ry=96（ratio=0.6）
    grid.recomputeVisible([{ x: 672, y: 672, radius: 160, ry: 96 }]);

    // 横向：dx=128(<160) 亮，dx=192(>160) 灭
    expect(grid.isVisibleAt(800, 672)).toBe(true);
    expect(grid.isVisibleAt(864, 672)).toBe(false);
    // 纵向内侧：dy=±64(<96) 亮
    expect(grid.isVisibleAt(672, 736)).toBe(true);
    expect(grid.isVisibleAt(672, 608)).toBe(true);
    // 纵向在正圆内(128<160)但在椭圆外(128>96)：visible 与 explored 都不盖
    expect(grid.isVisibleAt(672, 800)).toBe(false);
    expect(grid.isExploredAt(672, 800)).toBe(false);
    expect(grid.isVisibleAt(672, 544)).toBe(false);
    // 斜向圆内椭圆外：dx=64,dy=128（圆距平方 20480<25600，椭圆 0.16+1.78>1）不盖
    expect(grid.isVisibleAt(736, 800)).toBe(false);
    // 已盖椭圆点 explored 同步为 1
    expect(grid.isExploredAt(800, 672)).toBe(true);
    expect(grid.isExploredAt(672, 736)).toBe(true);

    // 对照：不带 ry 的旧视野源仍按正圆盖章（(672,800) dy=128 在圆内为 true）
    grid.recomputeVisible([{ x: 672, y: 672, radius: 160 }]);
    expect(grid.isVisibleAt(672, 800)).toBe(true);
  });

  it('三态转换 0 → 2 → 1：离开视野后保持已探索但不可见', () => {
    const grid = new FogOfWarGrid({ regionId: 'r1', originX: 0, originY: 0, cellSize: 64, cols: 20, rows: 20 });
    const px = 5 * 64 + 32;
    const py = 5 * 64 + 32;
    expect(grid.getStateAt(px, py)).toBe(CELL_UNEXPLORED);
    expect(grid.isExploredAt(px, py)).toBe(false);
    expect(grid.isVisibleAt(px, py)).toBe(false);

    grid.recomputeVisible([{ x: px, y: py, radius: 100 }]);
    expect(grid.getStateAt(px, py)).toBe(CELL_VISIBLE);
    expect(grid.isExploredAt(px, py)).toBe(true);

    grid.recomputeVisible([{ x: 15 * 64 + 32, y: 15 * 64 + 32, radius: 60 }]);
    expect(grid.getStateAt(px, py)).toBe(CELL_EXPLORED);
    expect(grid.isExploredAt(px, py)).toBe(true);
    expect(grid.isVisibleAt(px, py)).toBe(false);
    // 越界查询恒为未探索
    expect(grid.getStateAt(-100, 10)).toBe(CELL_UNEXPLORED);
    expect(grid.isVisibleAt(99999, 10)).toBe(false);
  });

  it('版本号只在真实变化时递增，静止视野重复重算不递增', () => {
    const grid = new FogOfWarGrid({ regionId: 'r1', originX: 0, originY: 0, cellSize: 64, cols: 20, rows: 20 });
    const viewers = [{ x: 320, y: 320, radius: 100 }];

    grid.recomputeVisible(viewers);
    const v1 = grid.visionRevision;
    const e1 = grid.exploredRevision;

    grid.recomputeVisible(viewers);
    expect(grid.visionRevision).toBe(v1);
    expect(grid.exploredRevision).toBe(e1);

    // 视野移到相邻已探索重叠区域：visible 变了但 explored 可能新增少量格，两者各自独立判断
    grid.recomputeVisible([{ x: 700, y: 700, radius: 50 }]);
    expect(grid.visionRevision).toBeGreaterThan(v1);

    grid.revealAllExplored();
    const e2 = grid.exploredRevision;
    expect(e2).toBeGreaterThan(e1);
    grid.revealAreaExplored(500, 500, 200);
    expect(grid.exploredRevision).toBe(e2);
  });

  it('baselineExplored 只把基线之后新探索的格子识别为新探索', () => {
    const grid = new FogOfWarGrid({ regionId: 'r1', originX: 0, originY: 0, cellSize: 64, cols: 20, rows: 20 });
    // 先把 (2,2) 附近标为已探索并设为基线
    grid.recomputeVisible([{ x: 2 * 64 + 32, y: 2 * 64 + 32, radius: 80 }]);
    grid.captureBaseline();
    expect(grid.hasNewlyExploredInCircle(2 * 64 + 32, 2 * 64 + 32, 80)).toBe(false);

    // 再往新位置探索，基线外区域被判定为新探索
    grid.recomputeVisible([{ x: 10 * 64 + 32, y: 10 * 64 + 32, radius: 80 }]);
    expect(grid.hasNewlyExploredInCircle(10 * 64 + 32, 10 * 64 + 32, 80)).toBe(true);
    expect(grid.hasNewlyExploredInCircle(2 * 64 + 32, 2 * 64 + 32, 60)).toBe(false);
  });

  it('updateDisplayAlpha 插值平滑趋近并最终收敛，snap 立即到位', () => {
    const grid = new FogOfWarGrid({ regionId: 'r1', originX: 0, originY: 0, cellSize: 64, cols: 4, rows: 4 });
    const params = { unexploredAlpha: 0.94, exploredAlpha: 0.48, fadeStep: 0.35, snap: true };
    expect(grid.updateDisplayAlpha(params)).toBe(true);
    expect(grid.displayAlpha[0]).toBe(Math.round(0.94 * 255));
    expect(grid.updateDisplayAlpha(params)).toBe(false);

    // 点亮全图后切回平滑插值，应逐步降到 0 并最终收敛不再变化
    grid.recomputeVisible([{ x: 128, y: 128, radius: 300 }]);
    grid.updateDisplayAlpha({ ...params, fadeStep: 0.35, snap: false });
    let guard = 0;
    while (grid.updateDisplayAlpha({ ...params, fadeStep: 0.35, snap: false }) && guard < 100) {
      guard += 1;
    }
    expect(guard).toBeLessThan(100);
    for (let i = 0; i < grid.size; i += 1) expect(grid.displayAlpha[i]).toBe(0);
  });

  it('revealAreaExplored 永久揭开指定区域而不改变当前 visible', () => {
    const grid = new FogOfWarGrid({ regionId: 'r1', originX: 0, originY: 0, cellSize: 64, cols: 20, rows: 20 });
    const cx = 8 * 64 + 32;
    const cy = 8 * 64 + 32;
    expect(grid.revealAreaExplored(cx, cy, 80)).toBe(true);
    expect(grid.isExploredAt(cx, cy)).toBe(true);
    expect(grid.isVisibleAt(cx, cy)).toBe(false);
    expect(grid.getStateAt(cx, cy)).toBe(CELL_EXPLORED);

    grid.clearExplored();
    expect(grid.isExploredAt(cx, cy)).toBe(false);
  });
});
