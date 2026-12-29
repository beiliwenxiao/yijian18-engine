/**
 * MinimapFog.test.js
 * 小地图局部战争迷雾（M1）独立用例文件（不改动现有 Minimap 测试）：
 * - visionRevision 混入离屏缓存签名（不变不重算签名、变化即变）；
 * - 普通态与展开态共用 _drawContents 路径，在底图后叠雾布；
 * - hostile / neutral 红点仅在可见时显示，self / ally 与 taskMarkers 穿透，npcPositions 仅可见显示；
 * - 未注入 provider 或 mode='off' 时行为与原来完全一致。
 */

import { describe, it, expect, vi } from 'vitest';
import { Minimap } from './Minimap.js';
import { FogOfWarRenderer } from '../rendering/FogOfWarRenderer.js';

function createMockCtx() {
  const arcs = [];
  const drawImageCalls = [];
  const ctx = {
    arcs,
    drawImageCalls,
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    font: '',
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    rect() {},
    clip() {},
    stroke() {},
    fill() {},
    arc(x, y, r) { arcs.push({ x, y, r }); },
    ellipse() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    translate() {},
    scale() {},
    drawImage(...args) { drawImageCalls.push(args); },
    createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; },
    putImageData() {}
  };
  return ctx;
}

function createMinimapStub(fog = null, { expanded = false, fogRenderer = null } = {}) {
  const mini = Object.create(Minimap.prototype);
  mini.x = 0;
  mini.y = 0;
  mini.width = 200;
  mini.height = 160;
  mini.alpha = 1;
  mini.expanded = expanded;
  mini.padding = 8;
  mini.markerSize = 4;
  mini.backgroundColor = '#111';
  mini.borderColor = '#333';
  mini.borderWidth = 1;
  mini.taskMarkerColor = '#ffd54f';
  mini.npcColor = '#4cd964';
  mini.enemyColor = '#ff4d4f';
  mini.selfColor = '#ffffff';
  mini.allyColor = '#4cd964';
  mini.neutralColor = '#f5d142';
  mini._cacheVersion = 1;
  mini._builtVersion = 1;
  mini._sourceX = 0;
  mini._sourceY = 0;
  mini._sourceW = 100;
  mini._sourceH = 100;
  mini._drawW = 180;
  mini._drawH = 140;
  mini._worldMinX = 0;
  mini._worldMinY = 0;
  mini._worldMaxX = 1280;
  mini._worldMaxY = 1280;
  mini._mapCache = { fake: 'terrain-canvas' };
  mini._renderTransform = {
    offsetX: 8,
    offsetY: 10,
    scaleX: 180 / 1280,
    scaleY: 140 / 1280,
    clipLeft: 8,
    clipTop: 10,
    clipRight: 188,
    clipBottom: 150
  };
  mini.playerPosition = { x: 320, y: 320 };
  mini.viewBounds = { left: 0, top: 0, right: 200, bottom: 200 };
  mini.enemyMarkers = [];
  mini.npcPositions = [];
  mini.taskMarkers = [];
  mini._worldProviders = null;
  mini._worldMarkerHits = [];
  mini.fogOfWarProvider = fog ? () => fog : null;
  mini.fogOfWarRenderer = fogRenderer;
  mini._localFogRenderer = null;
  return mini;
}

function createFakeFog({ visionRevision = 7, visibleFn = () => true } = {}) {
  const alpha = new Uint8ClampedArray(4).fill(200);
  return {
    activeGrid: { visionRevision },
    getVisionRevision: vi.fn(() => visionRevision),
    isLocalActive: () => true,
    isVisible: vi.fn((x, y) => visibleFn(x, y)),
    isEnemyEntityRenderable: vi.fn(entity => visibleFn(entity.x, entity.y)),
    getLocalFogSnapshot: () => ({
      displayAlpha: alpha,
      cols: 2,
      rows: 2,
      originX: 0,
      originY: 0,
      cellSize: 640,
      displayRevision: 1,
      unexploredColor: [10, 14, 22],
      unexploredAlpha: 0.94
    })
  };
}

describe('Minimap 局部战争迷雾', () => {
  it('_computeRenderSignature 混入 visionRevision：未变时稳定，变化时改变', () => {
    const fog = createFakeFog({ visionRevision: 10 });
    const mini = createMinimapStub(fog);
    mini.enemyMarkers = [{ x: 100, y: 100, relation: 'hostile', general: false }];
    const a = mini._computeRenderSignature();
    const b = mini._computeRenderSignature();
    expect(a).toBe(b);

    fog.activeGrid.visionRevision = 11;
    fog.getVisionRevision.mockReturnValue(11);
    const c = mini._computeRenderSignature();
    expect(c).not.toBe(a);

    // 关闭迷雾后签名回到无雾口径
    mini.fogOfWarProvider = null;
    const offSig = mini._computeRenderSignature();
    expect(typeof offSig).toBe('number');
  });

  it('enemyMarkers：暗区 hostile/neutral 不画，self/ally 常显；hostile 带 entity 时优先走 isEnemyEntityRenderable', () => {
    // 只有 x < 600 可见
    const fog = createFakeFog({ visibleFn: (x) => x < 600 });
    const mini = createMinimapStub(fog);
    const hiddenHostileEntity = { type: 'enemy', x: 1000, y: 1000 };
    const visibleHostileEntity = { type: 'enemy', x: 200, y: 200 };
    mini.enemyMarkers = [
      { x: 1000, y: 100, relation: 'hostile', entity: hiddenHostileEntity },
      { x: 200, y: 200, relation: 'hostile', entity: visibleHostileEntity },
      { x: 1000, y: 300, relation: 'neutral' },
      { x: 200, y: 300, relation: 'neutral' },
      { x: 1050, y: 400, relation: 'ally' },
      { x: 1050, y: 500, relation: 'self' }
    ];

    const ctx = createMockCtx();
    mini._renderEnemyMarkers(ctx);
    // 共 6 个 marker，暗区 hostile 和 neutral 被剔除，剩 4 个
    expect(ctx.arcs.length).toBe(4);
    expect(fog.isEnemyEntityRenderable).toHaveBeenCalledWith(hiddenHostileEntity);
    expect(fog.isEnemyEntityRenderable).toHaveBeenCalledWith(visibleHostileEntity);
    // 确认 x≈1000 映射坐标对应的 hostile(100)/neutral(300) 没被画，而 ally(400)/self(500) 被画
    const drawnWorldY = ctx.arcs.map(a => Math.round((a.y - 10) / (140 / 1280)));
    expect(drawnWorldY).toEqual(expect.arrayContaining([200, 300, 400, 500]));
    expect(drawnWorldY).not.toContain(1000);
  });

  it('npcPositions 仅 isVisible 显示；taskMarkers 未探索区仍绘制穿透', () => {
    const fog = createFakeFog({ visibleFn: (x) => x < 600 });
    const mini = createMinimapStub(fog);
    mini.npcPositions = [{ x: 1100, y: 1100 }, { x: 200, y: 200 }];
    mini.taskMarkers = [{ x: 1150, y: 1150 }]; // 未探索/不可见区任务目标

    const npcCtx = createMockCtx();
    mini._renderNPCMarkers(npcCtx);
    expect(npcCtx.arcs.length).toBe(1);

    const taskCtx = createMockCtx();
    mini._renderTaskMarkers(taskCtx);
    expect(taskCtx.arcs.length).toBe(1);
  });

  it('off 或未注入 provider 时红点与 NPC 不做任何过滤', () => {
    const offFog = { isLocalActive: () => false, isVisible: () => false };
    const mini = createMinimapStub(offFog);
    mini.enemyMarkers = [{ x: 1000, y: 100, relation: 'hostile' }];
    mini.npcPositions = [{ x: 1000, y: 200 }];
    const ctx = createMockCtx();
    mini._renderEnemyMarkers(ctx);
    mini._renderNPCMarkers(ctx);
    expect(ctx.arcs.length).toBe(2);
  });

  it('_drawContents 在底图 drawImage 之后、标记之前叠一次雾布，普通态与展开态共用该路径', () => {
    const fog = createFakeFog();
    for (const expanded of [false, true]) {
      const order = [];
      const fogRenderer = {
        drawFogToContext: vi.fn(() => { order.push('fog'); return true; })
      };
      const mini = createMinimapStub(fog, { expanded, fogRenderer });
      // 让展开态的 _renderWorldMapEntities 在空 provider 下安静短路
      mini._worldProviders = null;
      mini._renderWorldMapEntities = () => { order.push('worldEntities'); };
      mini._renderViewBounds = () => {};
      mini._renderEnemyMarkers = () => { order.push('enemyMarkers'); };
      mini._renderMapButton = () => {};
      mini._renderToggleButton = () => {};
      mini._renderPlayerMarker = () => {};

      const ctx = createMockCtx();
      const baseDrawImage = ctx.drawImage;
      ctx.drawImage = (...args) => {
        if (args[0] === mini._mapCache) order.push('terrain');
        baseDrawImage(...args);
      };

      mini._drawContents(ctx);
      expect(fogRenderer.drawFogToContext).toHaveBeenCalledTimes(1);
      expect(order.indexOf('fog')).toBeGreaterThan(order.indexOf('terrain'));
      expect(order.indexOf('fog')).toBeLessThan(order.indexOf('enemyMarkers'));
      // 雾布源参数为完整世界包围盒，目标矩形为内框偏移，source 为 getLocalFogSnapshot 的返回
      const call = fogRenderer.drawFogToContext.mock.calls[0];
      expect(call[1]).toEqual({ left: 0, top: 0, right: 1280, bottom: 1280 });
      expect(call[2].width).toBe(mini._drawW);
      expect(call[3]).toMatchObject({ cols: 2, rows: 2, cellSize: 640 });
    }
  });

  it('FogOfWarRenderer 真实离屏绘制与 Minimap 集成（注入带 createCanvas 的共享雾布渲染器）', () => {
    const fogRenderer = new FogOfWarRenderer({
      createCanvas: () => {
        const c = { width: 0, height: 0 };
        c.getContext = () => createMockCtx();
        return c;
      }
    });
    const activeFog = createFakeFog({ visibleFn: () => true });
    const withFog = createMinimapStub(activeFog, { fogRenderer });
    const ctx = createMockCtx();
    withFog._renderLocalFog(ctx, 8, 10);
    expect(ctx.drawImageCalls.length).toBe(1); // 雾布 1 次 drawImage
    expect(ctx.drawImageCalls[0].length).toBe(9);

    // off 或未注入 provider 时 _renderLocalFog 完全短路
    const offMini = createMinimapStub(null, { fogRenderer });
    const offCtx = createMockCtx();
    offMini._renderLocalFog(offCtx, 8, 10);
    expect(offCtx.drawImageCalls.length).toBe(0);
  });
});
