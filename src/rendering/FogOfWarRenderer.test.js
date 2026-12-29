/**
 * FogOfWarRenderer.test.js
 * 局部战争迷雾离屏雾布渲染器测试（M1）：
 * - ImageData 仅在 displayRevision 变化或 displayAlpha 缓冲替换时重写；
 * - 主画布 drawWorldFog 每帧仅 1 次 9 参 drawImage、源矩形外扩 1 格并 clamp、双线性平滑开启后还原；
 * - 严禁 destination-out / ctx.filter / 逐格 fillRect；镜头完全在网格外时纯色兜底；
 * - 小地图 drawFogToContext 复用同一张雾布 canvas。
 */

import { describe, it, expect } from 'vitest';
import { FogOfWarRenderer } from './FogOfWarRenderer.js';

function createMockContext() {
  const stack = [];
  const state = {
    _globalAlpha: 1,
    _fillStyle: '#000',
    _strokeStyle: '#000',
    _globalCompositeOperation: 'source-over',
    _imageSmoothingEnabled: false,
    _filter: 'none'
  };
  const calls = {
    drawImage: [],
    fillRect: [],
    putImageData: [],
    filterWrites: [],
    compositeWrites: []
  };
  const ctx = {
    calls,
    get globalAlpha() { return state._globalAlpha; },
    set globalAlpha(v) { state._globalAlpha = v; },
    get fillStyle() { return state._fillStyle; },
    set fillStyle(v) { state._fillStyle = v; },
    get strokeStyle() { return state._strokeStyle; },
    set strokeStyle(v) { state._strokeStyle = v; },
    get globalCompositeOperation() { return state._globalCompositeOperation; },
    set globalCompositeOperation(v) { calls.compositeWrites.push(v); state._globalCompositeOperation = v; },
    get imageSmoothingEnabled() { return state._imageSmoothingEnabled; },
    set imageSmoothingEnabled(v) { state._imageSmoothingEnabled = v; },
    get filter() { return state._filter; },
    set filter(v) { calls.filterWrites.push(v); state._filter = v; },
    save() {
      stack.push({ ...state });
    },
    restore() {
      const prev = stack.pop();
      if (!prev) return;
      // 直接恢复底层字段，不把恢复动作误记为外部 composite/filter 写入
      state._globalAlpha = prev._globalAlpha;
      state._fillStyle = prev._fillStyle;
      state._strokeStyle = prev._strokeStyle;
      state._globalCompositeOperation = prev._globalCompositeOperation;
      state._imageSmoothingEnabled = prev._imageSmoothingEnabled;
      state._filter = prev._filter;
    },
    createImageData(w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    },
    getImageData(x, y, w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    },
    putImageData(...args) {
      calls.putImageData.push({ args, smoothingAtCall: state._imageSmoothingEnabled });
    },
    drawImage(...args) {
      calls.drawImage.push({ args, smoothingAtCall: state._imageSmoothingEnabled, compositeAtCall: state._globalCompositeOperation });
    },
    fillRect(...args) {
      calls.fillRect.push({ args, fillStyleAtCall: state._fillStyle });
    },
    beginPath() {},
    rect() {},
    clip() {},
    ellipse() {},
    arc() {},
    stroke() {},
    fill() {},
    translate() {},
    scale() {},
    createRadialGradient() { return { addColorStop() {} }; }
  };
  return ctx;
}

function createCanvasHarness() {
  const created = [];
  return {
    created,
    createCanvas: () => {
      const ctx = createMockContext();
      const canvas = { width: 0, height: 0, _ctx: ctx, getContext: () => ctx };
      created.push(canvas);
      return canvas;
    }
  };
}

function makeSnapshot(overrides = {}) {
  const cols = overrides.cols ?? 20;
  const rows = overrides.rows ?? 20;
  const displayAlpha = overrides.displayAlpha || new Uint8ClampedArray(cols * rows).fill(240);
  return {
    cols,
    rows,
    originX: overrides.originX ?? 0,
    originY: overrides.originY ?? 0,
    cellSize: overrides.cellSize ?? 64,
    displayAlpha,
    displayRevision: overrides.displayRevision ?? 1,
    unexploredColor: overrides.unexploredColor || [10, 14, 22],
    unexploredAlpha: overrides.unexploredAlpha ?? 0.94
  };
}

describe('FogOfWarRenderer 离屏雾布', () => {
  it('displayRevision 未变不重写像素；displayRevision 或 displayAlpha 引用变化才 putImageData', () => {
    const harness = createCanvasHarness();
    const renderer = new FogOfWarRenderer({ createCanvas: harness.createCanvas });
    const snap = makeSnapshot({ displayRevision: 3 });

    expect(renderer.drawWorldFog(createMockContext(), { left: 0, top: 0, right: 640, bottom: 640 }, snap)).toBe(true);
    const fogCanvas = harness.created[0];
    expect(harness.created.length).toBe(1);
    expect(fogCanvas.width).toBe(20);
    expect(fogCanvas.height).toBe(20);
    expect(fogCanvas._ctx.calls.putImageData.length).toBe(1);

    // 同 displayRevision 同 displayAlpha：完全不写像素
    renderer.drawWorldFog(createMockContext(), { left: 0, top: 0, right: 640, bottom: 640 }, snap);
    renderer.drawWorldFog(createMockContext(), { left: 64, top: 64, right: 700, bottom: 700 }, snap);
    expect(fogCanvas._ctx.calls.putImageData.length).toBe(1);

    // 像素内容校验：RGB 取 unexploredColor，A 取 displayAlpha
    const imageData = fogCanvas._ctx.calls.putImageData[0].args[0];
    expect(imageData.data[0]).toBe(10);
    expect(imageData.data[1]).toBe(14);
    expect(imageData.data[2]).toBe(22);
    expect(imageData.data[3]).toBe(240);

    // 同一 revision 但 displayAlpha 被替换（例如读档重建了网格）：仍然重写
    const replacement = new Uint8ClampedArray(20 * 20).fill(100);
    renderer.drawWorldFog(createMockContext(), { left: 0, top: 0, right: 640, bottom: 640 }, {
      ...snap,
      displayAlpha: replacement
    });
    expect(fogCanvas._ctx.calls.putImageData.length).toBe(2);

    // revision 递增时重写
    snap.displayAlpha.fill(50);
    snap.displayRevision = 4;
    renderer.drawWorldFog(createMockContext(), { left: 0, top: 0, right: 640, bottom: 640 }, snap);
    expect(fogCanvas._ctx.calls.putImageData.length).toBe(3);
  });

  it('drawWorldFog 每帧只画 1 次 9 参 drawImage，源矩形外扩 1 格并正确对齐世界矩形', () => {
    const harness = createCanvasHarness();
    const renderer = new FogOfWarRenderer({ createCanvas: harness.createCanvas });
    const snap = makeSnapshot();

    // 内部视图（不触网格边缘）：left=192(第3格) → 外扩到第2格(sx=2, sx1=8)，世界目标从 128 起共 6 格 384px
    const ctx = createMockContext();
    ctx.imageSmoothingEnabled = false;
    renderer.drawWorldFog(ctx, { left: 192, top: 192, right: 448, bottom: 448 }, snap);
    expect(ctx.calls.drawImage.length).toBe(1);
    const item = ctx.calls.drawImage[0];
    expect(item.args.length).toBe(9);
    expect(item.args[0]).toBe(harness.created[0]);
    expect(item.args.slice(1)).toEqual([2, 2, 6, 6, 128, 128, 384, 384]);
    expect(item.smoothingAtCall).toBe(true);
    expect(item.compositeAtCall).toBe('source-over');
    // 退出后恢复外部状态
    expect(ctx.imageSmoothingEnabled).toBe(false);
    expect(ctx.globalCompositeOperation).toBe('source-over');

    // 触左/上边界 clamp 到 0
    const edgeCtx = createMockContext();
    renderer.drawWorldFog(edgeCtx, { left: 64, top: 64, right: 320, bottom: 320 }, snap);
    expect(edgeCtx.calls.drawImage[0].args.slice(1)).toEqual([0, 0, 6, 6, 0, 0, 384, 384]);

    // 三条红线核查：未触碰 composite、未设置 filter、无逐格 fillRect
    expect(ctx.calls.filterWrites.length).toBe(0);
    expect(ctx.calls.compositeWrites.length).toBe(0);
    expect(ctx.calls.fillRect.length).toBe(0);
    expect(edgeCtx.calls.fillRect.length).toBe(0);
  });

  it('源矩形越界右/下方向 clamp 到 cols/rows', () => {
    const harness = createCanvasHarness();
    const renderer = new FogOfWarRenderer({ createCanvas: harness.createCanvas });
    const snap = makeSnapshot({ cols: 10, rows: 8, cellSize: 64 });
    const ctx = createMockContext();
    // cols=10, rows=8 → 网格世界右下 (640, 512)；view right=640 → ceil(10)+1=11 clamp 到 10
    renderer.drawWorldFog(ctx, { left: 512, top: 384, right: 640, bottom: 512 }, snap);
    const args = ctx.calls.drawImage[0].args;
    // sx0 = floor(512/64)-1 = 7，sx1 = 10 → sw=3；sy0 = floor(384/64)-1 = 5，sy1 = 8 → sh=3
    expect(args.slice(1)).toEqual([7, 5, 3, 3, 448, 320, 192, 192]);
  });

  it('viewBounds 完全在网格外时不越界 drawImage，以未探索纯色兜底', () => {
    const harness = createCanvasHarness();
    const renderer = new FogOfWarRenderer({ createCanvas: harness.createCanvas });
    const snap = makeSnapshot({ unexploredColor: [8, 12, 20], unexploredAlpha: 0.9 });
    const ctx = createMockContext();
    const ok = renderer.drawWorldFog(ctx, { left: -5000, top: -5000, right: -4000, bottom: -4000 }, snap);
    expect(ok).toBe(true);
    expect(ctx.calls.drawImage.length).toBe(0);
    expect(ctx.calls.fillRect.length).toBe(1);
    expect(ctx.calls.fillRect[0].args).toEqual([-5000, -5000, 1000, 1000]);
    expect(ctx.calls.fillRect[0].fillStyleAtCall).toBe('rgba(8, 12, 20, 0.9)');
    expect(ctx.calls.filterWrites.length).toBe(0);
    expect(ctx.calls.compositeWrites.length).toBe(0);
  });

  it('小地图 drawFogToContext 与主画面复用同一张雾布 canvas 且部分重叠映射精确', () => {
    const harness = createCanvasHarness();
    const renderer = new FogOfWarRenderer({ createCanvas: harness.createCanvas });
    const snap = makeSnapshot({ cols: 20, rows: 20, cellSize: 64 });
    const worldCtx = createMockContext();
    renderer.drawWorldFog(worldCtx, { left: 0, top: 0, right: 640, bottom: 640 }, snap);
    expect(harness.created.length).toBe(1);

    // 源宽高均为 704px（11 格，其中 10 格与网格相交）→ dst 220×220px，每格恰好映射 20px：
    // 相交区 [0, 640] 对应源格 [0, 10]，目标偏移 dx=20、dy=20、宽高 dw=dh=200
    const miniCtx = createMockContext();
    renderer.drawFogToContext(
      miniCtx,
      { left: -64, top: -64, right: 640, bottom: 640 },
      { x: 0, y: 0, width: 220, height: 220 },
      snap
    );
    expect(harness.created.length).toBe(1); // 未新建第二张雾布
    expect(miniCtx.calls.drawImage.length).toBe(1);
    const args = miniCtx.calls.drawImage[0].args;
    expect(args[0]).toBe(harness.created[0]);
    expect(args.slice(1, 5)).toEqual([0, 0, 10, 10]);
    expect(args[5]).toBeCloseTo(20);
    expect(args[6]).toBeCloseTo(20);
    expect(args[7]).toBeCloseTo(200);
    expect(args[8]).toBeCloseTo(200);
    expect(miniCtx.calls.filterWrites.length).toBe(0);
    expect(miniCtx.calls.compositeWrites.length).toBe(0);
  });

  it('支持直接传入带 getLocalFogSnapshot 的 FogOfWarSystem 形态对象', () => {
    const harness = createCanvasHarness();
    const renderer = new FogOfWarRenderer({ createCanvas: harness.createCanvas });
    const snap = makeSnapshot();
    const source = { getLocalFogSnapshot: () => snap };
    const ctx = createMockContext();
    renderer.drawWorldFog(ctx, { left: 0, top: 0, right: 128, bottom: 128 }, source);
    expect(ctx.calls.drawImage.length).toBe(1);
  });
});
