/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ZoneFXPresets } from './ZoneFXPresets.js';
import { ZoneFXRenderer } from './ZoneFXRenderer.js';

/** 记录调用的 mock 2d 上下文（渐变/图案返回桩对象） */
function createMockCtx() {
  const calls = [];
  const record = (name) => (...args) => { calls.push({ name, args }); };
  return {
    calls,
    save: record('save'),
    restore: record('restore'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    closePath: record('closePath'),
    rect: record('rect'),
    arc: record('arc'),
    ellipse: record('ellipse'),
    clip: record('clip'),
    fill: record('fill'),
    stroke: record('stroke'),
    fillRect: record('fillRect'),
    translate: record('translate'),
    scale: record('scale'),
    rotate: record('rotate'),
    setLineDash: record('setLineDash'),
    createLinearGradient: (...args) => {
      calls.push({ name: 'createLinearGradient', args });
      return { addColorStop: record('addColorStop') };
    },
    createRadialGradient: (...args) => {
      calls.push({ name: 'createRadialGradient', args });
      return { addColorStop: record('addColorStop') };
    },
    createPattern: (...args) => {
      calls.push({ name: 'createPattern', args });
      return { __pattern: true };
    },
    drawImage: record('drawImage'),
    globalAlpha: 1,
    fillStyle: null,
    strokeStyle: null,
    lineWidth: 1,
    lineDashOffset: 0
  };
}

const POLY = { shapeType: 'polygon', points: [[0, 0], [100, 0], [100, 50]] };

describe('ZoneFXPresets 注册表', () => {
  it('内置预设已注册且可查询', () => {
    expect(ZoneFXPresets.get('river')).not.toBeNull();
    expect(ZoneFXPresets.get('waterStill')).not.toBeNull();
    expect(ZoneFXPresets.get('nope')).toBeNull();
    const ids = ZoneFXPresets.list().map((p) => p.id);
    expect(ids).toContain('river');
    expect(ids).toContain('waterStill');
  });

  it('getDefaults 覆盖全部 schema 字段并应用 defaultOverrides', () => {
    const defaults = ZoneFXPresets.getDefaults('river');
    for (const field of ZoneFXPresets.get('river').schema) {
      expect(defaults).toHaveProperty(field.key, field.default);
    }
    const still = ZoneFXPresets.getDefaults('waterStill');
    expect(still.speed).toBe(6);
    expect(still.streaks).toBeUndefined(); // 高光条纹功能已移除（2026-11-26 用户裁定太丑）
  });

  it('coerceParams 数字钳制与 densityRow 收敛', () => {
    const p = ZoneFXPresets.coerceParams('river', { alpha: 5, speed: -20, sparkles: 'bad', rippleShore: '1,200' });
    expect(p.alpha).toBe(1);
    expect(p.speed).toBe(0);
    // foam checkbox 已随泡沫贴图化移除（2026-11-26）：非 schema 字段不收敛、原样透传
    expect(p.foam).toBeUndefined();
    expect(p.sparkles).toBe(14);  // 非法数字回退默认
    expect(p.rippleShore).toBe('1,100'); // densityRow 密度钳到 0-100
    expect(p.streaks).toBeUndefined(); // 已移除的参数不进 params
  });

  it('coerceParams 未知预设返回空对象', () => {
    expect(ZoneFXPresets.coerceParams('nope', { a: 1 })).toEqual({});
  });

  it('coerceField 类型矫正：数字钳制 / checkbox / 颜色透传 / 未知键 null', () => {
    expect(ZoneFXPresets.coerceField('river', 'speed', '80')).toBe(80);
    expect(ZoneFXPresets.coerceField('river', 'speed', 999)).toBe(200);
    expect(ZoneFXPresets.coerceField('river', 'speed', 'abc')).toBe(36);
    // shoreFade 是 river 现存的 checkbox 字段（foam 已移除，查询返回 null）
    expect(ZoneFXPresets.coerceField('river', 'shoreFade', 'true')).toBe(true);
    expect(ZoneFXPresets.coerceField('river', 'shoreFade', 0)).toBe(false);
    expect(ZoneFXPresets.coerceField('river', 'foam', 'true')).toBeNull();
    expect(ZoneFXPresets.coerceField('river', 'tint', '#112233')).toBe('#112233');
    expect(ZoneFXPresets.coerceField('river', 'nope', 1)).toBeNull();
  });

  it('自定义预设可注册并可查询（渲染器扩展位）', () => {
    const spy = { calls: 0 };
    expect(ZoneFXPresets.register({
      id: 'testFx',
      name: '测试预设',
      schema: [{ key: 'strength', label: '强度', type: 'number', min: 0, max: 1, step: 0.1, default: 0.5 }],
      render: () => { spy.calls++; }
    })).toBe(true);
    expect(ZoneFXPresets.get('testFx').name).toBe('测试预设');
    expect(ZoneFXPresets.getDefaults('testFx').strength).toBe(0.5);
    expect(spy.calls).toBe(0);
  });
});

describe('ZoneFXRenderer', () => {
  beforeEach(() => {
    ZoneFXPresets.register({
      id: 'spyFx',
      name: '计数预设',
      schema: [],
      render: (ctx) => { ctx.calls.push({ name: 'spyRender' }); }
    });
  });

  it('renderShapes 只渲染带 fx 的 shape，屏外剔除', () => {
    const ctx = createMockCtx();
    const shapes = [
      { shapeType: 'polygon', points: [[10, 10], [60, 10], [60, 60]], fx: { preset: 'spyFx' } },
      { shapeType: 'polygon', points: [[900, 900], [960, 900], [960, 960]], fx: { preset: 'spyFx' } },
      { shapeType: 'polygon', points: [[20, 20], [70, 20], [70, 70]] },  // 无 fx
      { type: 'ref', fx: { preset: 'spyFx' } }                            // 非 shape 结构不画
    ];
    const renderer = new ZoneFXRenderer({ now: () => 1.5 });
    renderer.renderShapes(ctx, shapes, { left: 0, top: 0, right: 400, bottom: 400 });
    const renders = ctx.calls.filter((c) => c.name === 'spyRender');
    expect(renders.length).toBe(1);
  });

  it('无 viewBounds 时不剔除', () => {
    const ctx = createMockCtx();
    const shapes = [
      { shapeType: 'polygon', points: [[900, 900], [960, 900], [960, 960]], fx: { preset: 'spyFx' } }
    ];
    new ZoneFXRenderer().renderShapes(ctx, shapes);
    expect(ctx.calls.some((c) => c.name === 'spyRender')).toBe(true);
  });

  it('未知预设静默跳过不抛错', () => {
    const ctx = createMockCtx();
    expect(() => {
      new ZoneFXRenderer().renderShape(ctx, { ...POLY, fx: { preset: 'ghost', params: {} } });
    }).not.toThrow();
    expect(ctx.calls.some((c) => c.name === 'spyRender')).toBe(false);
  });

  it('river 预设（程序化水面）：底色渐变 + 湿边/浸润 + 星点 + 泡沫虚线兜底（pattern 缺失时静默降级）', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, { ...POLY, fx: { preset: 'river', params: { distort: 0 } } });
    expect(ctx.calls.some((c) => c.name === 'clip')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'createLinearGradient')).toBe(true);
    // 条纹已按用户裁定移除（水面纯底色+星点）：无 ellipse；星点走 arc+fillRect
    expect(ctx.calls.filter((c) => c.name === 'ellipse').length).toBe(0);
    expect(ctx.calls.some((c) => c.name === 'arc')).toBe(true);
    // 岸线羽化（默认开）：向外浸润 3 层 + 向内湿边 3 层；泡沫贴图未就绪 → 流动虚线兜底 1 stroke
    expect(ctx.calls.filter((c) => c.name === 'stroke').length).toBe(7);
    expect(ctx.calls.some((c) => c.name === 'setLineDash')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'fill')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'restore')).toBe(true);
  });

  it('river 预设 rippleShore 关闭无泡沫、shoreFade=false 无羽化描边', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, {
      ...POLY,
      fx: { preset: 'river', params: { rippleShore: '0,0', shoreFade: false } }
    });
    // 浸润/湿边/泡沫虚线全部关闭：零 stroke、零虚线；星点（arc）照常
    expect(ctx.calls.some((c) => c.name === 'stroke')).toBe(false);
    expect(ctx.calls.some((c) => c.name === 'setLineDash')).toBe(false);
    expect(ctx.calls.some((c) => c.name === 'arc')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'createLinearGradient')).toBe(true);
  });

  it('同一 ctx 的 pattern 按 variant 缓存（多次渲染不重复 createPattern）', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({ now: () => 0 });
    const shape = { ...POLY, fx: { preset: 'river' } };
    renderer.renderShape(ctx, shape);
    const first = ctx.calls.filter((c) => c.name === 'createPattern').length;
    renderer.renderShape(ctx, shape);
    const total = ctx.calls.filter((c) => c.name === 'createPattern').length;
    expect(total).toBe(first);
  });

  it('sceneHasFX 门控：可见层 fx shape 才为 true', () => {
    expect(ZoneFXRenderer.sceneHasFX([
      { visible: true, objects: [{ type: 'shape', fx: { preset: 'river' } }] }
    ])).toBe(true);
    expect(ZoneFXRenderer.sceneHasFX([
      { visible: false, objects: [{ type: 'shape', fx: { preset: 'river' } }] }
    ])).toBe(false);
    expect(ZoneFXRenderer.sceneHasFX([
      { visible: true, objects: [{ type: 'shape' }, { type: 'ref' }] }
    ])).toBe(false);
    expect(ZoneFXRenderer.sceneHasFX(null)).toBe(false);
  });
});

describe('TrailBuffer 痕迹（M2 水滩/沙滩）', () => {
  /** 可注入的离屏表面工厂：记录式 mock ctx（jsdom 无 2d 上下文时真实工厂会降级） */
  function createFakeSurfaceFactory() {
    const surfaces = [];
    const create = (w, h) => {
      const calls = [];
      const record = (name) => (...args) => { calls.push({ name, args }); };
      const ctx = {
        calls,
        save: record('save'), restore: record('restore'),
        beginPath: record('beginPath'), arc: record('arc'), ellipse: record('ellipse'),
        rect: record('rect'), moveTo: record('moveTo'), lineTo: record('lineTo'), closePath: record('closePath'),
        clip: record('clip'), fill: record('fill'), stroke: record('stroke'),
        fillRect: record('fillRect'), clearRect: record('clearRect'),
        drawImage: record('drawImage'),
        translate: record('translate'), rotate: record('rotate'), scale: record('scale'),
        setLineDash: record('setLineDash'),
        createRadialGradient: (...args) => {
          calls.push({ name: 'createRadialGradient', args });
          return { addColorStop: record('addColorStop') };
        },
        createLinearGradient: (...args) => {
          calls.push({ name: 'createLinearGradient', args });
          return { addColorStop: record('addColorStop') };
        },
        createPattern: (...args) => {
          calls.push({ name: 'createPattern', args });
          return { __pattern: true };
        },
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: null, strokeStyle: null, lineWidth: 1, lineDashOffset: 0
      };
      const surface = {
        canvas: { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) },
        ctx,
        calls
      };
      surfaces.push(surface);
      return surface;
    };
    return { surfaces, create };
  }

  /** 最小实体桩：只提供 transform.position（脚点）与 id */
  function makeEntity(id, x, y) {
    return {
      id,
      getComponent(name) {
        return name === 'transform' ? { position: { x, y } } : null;
      }
    };
  }

  // 三角形 (0,0)(100,0)(100,50)：(50,25) 在内、(72,25) 在内、(20,40) 在外
  const TRAIL_POLY = { shapeType: 'polygon', points: [[0, 0], [100, 0], [100, 50]] };
  const trailShape = (params) => ({ ...TRAIL_POLY, fx: { preset: 'waterTrail', params } });

  it('coerceParams/coerceField 对 select（trailMode）按 options 收敛', () => {
    const p = ZoneFXPresets.coerceParams('waterTrail', { trailMode: 'bogus' });
    expect(p.trailMode).toBe('ripple');
    expect(ZoneFXPresets.coerceParams('sandTrail', {}).trailMode).toBe('press');
    expect(ZoneFXPresets.coerceField('waterTrail', 'trailMode', 'footprint')).toBe('footprint');
    expect(ZoneFXPresets.coerceField('waterTrail', 'trailMode', 'bogus')).toBe('ripple');
    expect(ZoneFXPresets.coerceField('river', 'trailMode', 'ripple')).toBeNull(); // 非本 schema 字段
  });

  it('非 trail 预设盖印无操作（river 不创建痕迹缓存）', () => {
    const factory = createFakeSurfaceFactory();
    const renderer = new ZoneFXRenderer({ now: () => 0, createSurface: factory.create });
    const shape = { ...TRAIL_POLY, fx: { preset: 'river' } };
    renderer.stampTrailShape(shape, [makeEntity('p1', 50, 25)]);
    renderer.stampTrailAt(shape, 50, 25);
    expect(factory.surfaces.length).toBe(0);
  });

  it('命中盖印：区域外/多边形外零成本，命中才创建缓存（分辨率减半）', () => {
    const factory = createFakeSurfaceFactory();
    const renderer = new ZoneFXRenderer({ now: () => 0, createSurface: factory.create });
    const shape = trailShape({});
    // 多边形外（包围盒内）
    renderer.stampTrailAt(shape, 20, 40);
    expect(factory.surfaces.length).toBe(0);
    // 区域外（包围盒外）
    renderer.stampTrailAt(shape, 500, 500);
    expect(factory.surfaces.length).toBe(0);
    // 命中：创建缓存，100×50 包围盒按 0.5 分辨率 → 50×25
    renderer.stampTrailAt(shape, 50, 25);
    expect(factory.surfaces.length).toBe(1);
    expect(factory.surfaces[0].canvas.width).toBe(50);
    expect(factory.surfaces[0].canvas.height).toBe(25);
    // 涟漪图样（斜 45° 椭圆，2026-11-25 裁定）：柔心径向渐变圆 1 个 + 双环椭圆 2 个
    const c = factory.surfaces[0].calls;
    expect(c.some((call) => call.name === 'createRadialGradient')).toBe(true);
    expect(c.filter((call) => call.name === 'arc').length).toBe(1);
    expect(c.filter((call) => call.name === 'ellipse').length).toBe(2);
  });

  it('间距门控：同一行走者走出 trailSpacing 才盖下一印', () => {
    const factory = createFakeSurfaceFactory();
    const renderer = new ZoneFXRenderer({ now: () => 0, createSurface: factory.create });
    const shape = trailShape({});
    renderer.stampTrailAt(shape, 50, 25, 'w1');
    const afterFirst = factory.surfaces[0].calls.filter((c) => c.name === 'arc').length;
    // 距离 5 < 默认间距 14：不重复盖印
    renderer.stampTrailAt(shape, 55, 25, 'w1');
    const afterNear = factory.surfaces[0].calls.filter((c) => c.name === 'arc').length;
    expect(afterNear).toBe(afterFirst);
    // 距离 22 ≥ 14：盖第二印
    renderer.stampTrailAt(shape, 72, 25, 'w1');
    const afterFar = factory.surfaces[0].calls.filter((c) => c.name === 'arc').length;
    expect(afterFar).toBe(afterFirst * 2);
    // 不同行走者同点位独立盖印
    renderer.stampTrailAt(shape, 50, 25, 'w2');
    const afterW2 = factory.surfaces[0].calls.filter((c) => c.name === 'arc').length;
    expect(afterW2).toBe(afterFirst * 3);
  });

  it('stampTrailShape：实体脚点盖印、死亡实体跳过', () => {
    const factory = createFakeSurfaceFactory();
    const renderer = new ZoneFXRenderer({ now: () => 0, createSurface: factory.create });
    const shape = trailShape({});
    renderer.stampTrailShape(shape, [
      makeEntity('p1', 50, 25),
      { ...makeEntity('p2', 60, 25), isDead: true },
      { getComponent: () => null }
    ]);
    const stamps = factory.surfaces[0].calls.filter((c) => c.name === 'createRadialGradient').length;
    expect(stamps).toBe(1); // 只有 p1 盖印
  });

  it('composite：预设渲染把痕迹缓存贴回主画布（裁剪到 shape），衰减按墙钟降频推进', () => {
    const factory = createFakeSurfaceFactory();
    let t = 0;
    const renderer = new ZoneFXRenderer({ now: () => t, createSurface: factory.create });
    const ctx = createMockCtx();
    const shape = trailShape({});
    renderer.stampTrailAt(shape, 50, 25);
    renderer.renderShape(ctx, shape);
    // 主画布：drawImage（softEdge 回贴 + 痕迹缓存贴回）
    expect(ctx.calls.some((c) => c.name === 'drawImage')).toBe(true);
    // 水滩底（river 渲染函数）：softEdge 默认开 → 底色渐变画进离屏内容层（surfaces[1]）
    expect(factory.surfaces.length).toBeGreaterThanOrEqual(2);
    expect(factory.surfaces[1].calls.some((c) => c.name === 'createLinearGradient')).toBe(true);
    // 衰减：时间推进 1s（≥ FADE_INTERVAL 0.12）→ 下次渲染先补最多 4 步 destination-out
    t = 1;
    renderer.renderShape(ctx, shape);
    const fadeFills = factory.surfaces[0].calls.filter((c) => c.name === 'fillRect').length;
    expect(fadeFills).toBeGreaterThanOrEqual(4);
    expect(factory.surfaces[0].ctx.globalCompositeOperation).toBe('destination-out');
  });

  it('sandTrail：沙色平涂底（softEdge 下画进离屏）无焦散 pattern + 痕迹 composite', () => {
    const factory = createFakeSurfaceFactory();
    const renderer = new ZoneFXRenderer({ now: () => 0, createSurface: factory.create });
    const ctx = createMockCtx();
    const shape = { ...TRAIL_POLY, fx: { preset: 'sandTrail' } };
    renderer.stampTrailAt(shape, 50, 25);
    renderer.renderShape(ctx, shape);
    // 沙滩底：渐变平涂（softEdge 默认开 → 画进离屏内容层），不用焦散贴图
    expect(factory.surfaces[1].calls.some((c) => c.name === 'createLinearGradient')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'createPattern')).toBe(false);
    expect(ctx.calls.some((c) => c.name === 'drawImage')).toBe(true);
    // 压痕图样：椭圆填充（画在痕迹缓存 surfaces[0]）
    expect(factory.surfaces[0].calls.some((c) => c.name === 'ellipse')).toBe(true);
  });

  it('痕迹缓存随离屏视口冻结：剔除时不 composite、不衰减', () => {
    const factory = createFakeSurfaceFactory();
    let t = 0;
    const renderer = new ZoneFXRenderer({ now: () => t, createSurface: factory.create });
    const shape = trailShape({});
    renderer.stampTrailAt(shape, 50, 25);
    t = 5;
    // 区域在视口外：renderShapes 剔除 → composite 不发生
    renderer.renderShapes(createMockCtx(), [shape], { left: 900, top: 900, right: 1200, bottom: 1200 });
    const fadeFills = factory.surfaces[0].calls.filter((c) => c.name === 'fillRect').length;
    expect(fadeFills).toBe(0);
  });

  it('缓存条目回收：超过上限时淘汰最久未活动条目（防泄漏）', () => {
    const factory = createFakeSurfaceFactory();
    const renderer = new ZoneFXRenderer({ now: () => 0, createSurface: factory.create });
    for (let i = 0; i < 40; i++) {
      const shape = { shapeType: 'polygon', points: [[i * 200, 0], [i * 200 + 100, 0], [i * 200 + 100, 50]], fx: { preset: 'waterTrail' } };
      renderer.stampTrailAt(shape, i * 200 + 50, 25);
    }
    expect(renderer._trails._entries.size).toBeLessThanOrEqual(32);
  });
});

describe('M4 预设库（熔岩/雾区/光柱/传送门/符文/雨涟漪/四季色温）', () => {
  const M4_IDS = ['lava', 'fogZone', 'lightBeam', 'portal', 'rune', 'rainRipple', 'seasonTint'];
  /** 带 pattern 桩的 helpers（模拟烘焙贴图就绪） */
  const patternHelpers = { pattern: () => ({ __pattern: true }), trails: null };
  /** pattern 缺席的 helpers（jsdom 无 2d 上下文的降级路径） */
  const bareHelpers = { pattern: () => null, trails: null };

  const render = (id, params, time = 1.0, helpers = bareHelpers, ctx = createMockCtx()) => {
    const preset = ZoneFXPresets.get(id);
    preset.render(ctx, POLY, ZoneFXPresets.coerceParams(id, params), time, helpers);
    return ctx;
  };
  const count = (ctx, name) => ctx.calls.filter((c) => c.name === name).length;

  it('七个 M4 预设已注册且可查询', () => {
    const ids = ZoneFXPresets.list().map((p) => p.id);
    for (const id of M4_IDS) {
      expect(ZoneFXPresets.get(id)).not.toBeNull();
      expect(ids).toContain(id);
    }
  });

  it('getDefaults 覆盖全 schema 字段；select 默认值生效', () => {
    for (const id of M4_IDS) {
      const preset = ZoneFXPresets.get(id);
      const defaults = ZoneFXPresets.getDefaults(id);
      for (const field of preset.schema) {
        expect(defaults).toHaveProperty(field.key);
      }
    }
    expect(ZoneFXPresets.getDefaults('seasonTint').season).toBe('spring');
    expect(ZoneFXPresets.getDefaults('lava').embers).toBe(8);
  });

  it('coerceField select 收敛（season）；coerceParams 数字钳制', () => {
    expect(ZoneFXPresets.coerceField('seasonTint', 'season', 'autumn')).toBe('autumn');
    expect(ZoneFXPresets.coerceField('seasonTint', 'season', 'bogus')).toBe('spring');
    const lava = ZoneFXPresets.coerceParams('lava', { embers: 999, speed: -5 });
    expect(lava.embers).toBe(16);
    expect(lava.speed).toBe(0);
    const ripple = ZoneFXPresets.coerceParams('rainRipple', { rate: 99 });
    expect(ripple.rate).toBe(12);
  });

  it('renderLava 分层：地壳底色 + 裂纹贴图滚动 + 热斑脉动 + 边缘辉光', () => {
    const ctx = render('lava', {}, 1.0, patternHelpers);
    expect(count(ctx, 'createLinearGradient')).toBe(1);          // 地壳渐变
    expect(count(ctx, 'translate')).toBeGreaterThanOrEqual(1);   // 裂纹贴图平移
    expect(count(ctx, 'createRadialGradient')).toBe(8);          // 8 个热斑
    expect(count(ctx, 'ellipse')).toBe(8);
    expect(count(ctx, 'stroke')).toBe(2);                        // 辉光双描边
  });

  it('renderFogZone：贴图缺席时底色降级照常，贴图在场时两层视差', () => {
    const bare = render('fogZone', {}, 1.0, bareHelpers);
    expect(count(bare, 'fillRect')).toBe(1);                     // 雾色底
    const withPattern = render('fogZone', {}, 1.0, patternHelpers);
    expect(count(withPattern, 'fillRect')).toBe(3);              // 底 + 两层雾团
    expect(count(withPattern, 'translate')).toBe(2);
  });

  it('renderLightBeam：加法混合 + 每柱一条渐变光带', () => {
    const ctx = render('lightBeam', {}, 1.0, bareHelpers);
    expect(ctx.globalCompositeOperation).toBe('lighter');
    expect(count(ctx, 'createLinearGradient')).toBe(3);
    expect(count(ctx, 'fillRect')).toBe(3);
    expect(count(ctx, 'rotate')).toBe(3);
  });

  it('renderPortal：核心辉光 + 旋涡虚线环 + 边缘光环', () => {
    const ctx = render('portal', {}, 1.0, bareHelpers);
    expect(count(ctx, 'createRadialGradient')).toBe(1);
    expect(count(ctx, 'setLineDash')).toBe(6);                   // 3 环 × (设 + 清)
    expect(count(ctx, 'arc')).toBe(6);                           // 核心 1 + 环 3 + 边缘 2
  });

  it('renderRuneCircle：主环/虚线环 + 12 刻痕 + 中心脉动（不依赖字体）', () => {
    const ctx = render('rune', {}, 1.0, bareHelpers);
    expect(count(ctx, 'stroke')).toBe(14);                       // 主环 + 虚线环 + 12 刻痕
    expect(count(ctx, 'arc')).toBe(15);                          // 主环 + 虚线环 + 12 刻痕节点 + 中心辉光
    const off = createMockCtx();
    render('rune', {}, 2.0, bareHelpers, off);
    // 虚线环随时间游走（旋转语义）
    expect(off.calls.find((c) => c.name === 'setLineDash')).toBeDefined();
  });

  it('renderRainRipple：槽位 = 频率×3 封顶 24，扩散环椭圆压扁', () => {
    const ctx = render('rainRipple', {}, 1.0, bareHelpers);
    expect(count(ctx, 'ellipse')).toBe(8);                       // rate 2.5 × 3 = 8 槽
    const capped = render('rainRipple', { rate: 12 }, 1.0, bareHelpers);
    expect(count(capped, 'ellipse')).toBe(24);                   // 上限封顶
  });

  it('renderSeasonTint：季节调色板 + 自定义色透传 + 流光带', () => {
    const ctx = render('seasonTint', { season: 'autumn' }, 1.0, bareHelpers);
    expect(count(ctx, 'createLinearGradient')).toBe(2);          // 色温罩 + 流光带
    expect(count(ctx, 'fillRect')).toBe(2);
    const custom = render('seasonTint', { season: 'winter', tint: '#112233', light: false }, 1.0, bareHelpers);
    // 自定义 tint：两个色标都是合法色串（lo 为 _shade 派生的 rgb() 格式），且无流光带
    const stops = custom.calls.filter((c) => c.name === 'addColorStop').map((c) => c.args[1]);
    expect(stops.every((c) => typeof c === 'string' && (/^#/.test(c) || /^rgb\(/.test(c)))).toBe(true);
    expect(count(custom, 'fillRect')).toBe(1);
  });
});

describe('岸线羽化与离屏软边（河流边缘软化）', () => {
  /** 记录式 mock ctx（含 clearRect；供 SoftEdge 离屏/主画布共用） */
  function createRecordCtx() {
    const calls = [];
    const record = (name) => (...args) => { calls.push({ name, args }); };
    return {
      calls,
      save: record('save'), restore: record('restore'),
      beginPath: record('beginPath'), moveTo: record('moveTo'), lineTo: record('lineTo'),
      closePath: record('closePath'), clip: record('clip'), fill: record('fill'),
      stroke: record('stroke'), fillRect: record('fillRect'), clearRect: record('clearRect'),
      arc: record('arc'), ellipse: record('ellipse'),
      translate: record('translate'), scale: record('scale'), rotate: record('rotate'),
      drawImage: record('drawImage'), setLineDash: record('setLineDash'),
      createLinearGradient: (...args) => {
        calls.push({ name: 'createLinearGradient', args });
        return { addColorStop: record('addColorStop') };
      },
      createRadialGradient: (...args) => {
        calls.push({ name: 'createRadialGradient', args });
        return { addColorStop: record('addColorStop') };
      },
      createPattern: (...args) => {
        calls.push({ name: 'createPattern', args });
        return { __pattern: true };
      },
      globalAlpha: 1, globalCompositeOperation: 'source-over',
      fillStyle: null, strokeStyle: null, lineWidth: 1, lineDashOffset: 0
    };
  }

  /** 可注入离屏表面工厂：每个表面 = 独立记录 ctx */
  function createFakeSurfaceFactory() {
    const surfaces = [];
    return {
      surfaces,
      create(w, h) {
        const ctx = createRecordCtx();
        const surface = {
          canvas: { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) },
          ctx,
          calls: ctx.calls
        };
        surfaces.push(surface);
        return surface;
      }
    };
  }

  it('schema 默认值：岸线羽化/离屏软边默认开（自动软化）', () => {
    expect(ZoneFXPresets.getDefaults('river').shoreFade).toBe(true);
    expect(ZoneFXPresets.getDefaults('river').softEdge).toBe(true);
    expect(ZoneFXPresets.getDefaults('river').edgeFade).toBe(14);
    expect(ZoneFXPresets.getDefaults('waterTrail').shoreFade).toBe(false);
    expect(ZoneFXPresets.getDefaults('waterTrail').softEdge).toBe(true);
    expect(ZoneFXPresets.getDefaults('sandTrail').shoreFade).toBe(true);
    expect(ZoneFXPresets.getDefaults('sandTrail').softEdge).toBe(true);
  });

  it('softEdge：底色+焦散射进离屏 → destination-in 羽化 mask → 回贴主画布', () => {
    const factory = createFakeSurfaceFactory();
    const ctx = createRecordCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2, createSurface: factory.create });
    renderer.renderShape(ctx, { ...POLY, fx: { preset: 'river', params: { softEdge: true, foam: false, distort: 0 } } });

    // 两个离屏表面：[0]=内容层，[1]=羽化 mask（POLY bbox 100×50 + 边距 32×2 → 82×57@0.5）
    expect(factory.surfaces.length).toBe(2);
    const content = factory.surfaces[0];
    const mask = factory.surfaces[1];
    expect(content.canvas.width).toBe(82);
    expect(content.canvas.height).toBe(57);
    // 内容层：世界坐标直画（scale+translate 换算）、底色渐变、清屏与 mask 合成
    //（焦散/贴图平铺层已移除——星点画在主画布 clip 内，泡沫画在 clip 外）
    expect(content.calls).toContainEqual({ name: 'clearRect', args: [0, 0, 82, 57] });
    expect(content.calls).toContainEqual({ name: 'scale', args: [0.5, 0.5] });
    // translate(-offsetX,-offsetY)：offsetX = bb.x - margin = -32 → 画布内平移 (+32,+32)
    expect(content.calls).toContainEqual({ name: 'translate', args: [32, 32] });
    expect(content.calls.some((c) => c.name === 'createLinearGradient')).toBe(true);
    expect(content.calls.some((c) => c.name === 'createPattern')).toBe(false);
    expect(content.ctx.globalCompositeOperation).toBe('destination-in');
    expect(content.calls.some((c) => c.name === 'drawImage')).toBe(true);
    // mask 烘焙：shape 填充 + 4 层外扩羽化描边 + 2 层内缘柔化（destination-out）
    expect(mask.calls.filter((c) => c.name === 'fill').length).toBe(1);
    expect(mask.calls.filter((c) => c.name === 'stroke').length).toBe(6);
    expect(mask.ctx.globalCompositeOperation).toBe('destination-out');
    // 主画布：无条纹椭圆（水面纯底色+星点）+ 星点 arc/fill + 泡沫虚线兜底 1 stroke + 回贴 blit
    expect(ctx.calls.filter((c) => c.name === 'ellipse').length).toBe(0);
    expect(ctx.calls.filter((c) => c.name === 'stroke').length).toBe(1);
    expect(ctx.calls.some((c) => c.name === 'arc')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'fill')).toBe(true);
    const blit = ctx.calls.find((c) => c.name === 'drawImage');
    expect(blit.args[1]).toBe(-32);
    expect(blit.args[2]).toBe(-32);
    expect(blit.args[3]).toBe(164);
    expect(blit.args[4]).toBe(114);
  });

  it('离屏不可用（jsdom 等）回落普通路径：clip + 浸润/湿边描边照常，无回贴', () => {
    const ctx = createRecordCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2, createSurface: () => null });
    renderer.renderShape(ctx, { ...POLY, fx: { preset: 'river', params: { softEdge: true, distort: 0 } } });
    expect(ctx.calls.some((c) => c.name === 'clip')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'drawImage')).toBe(false);
    // 浸润 3 + 湿边 3 + 泡沫贴图未就绪的流动虚线兜底 1（rippleShore 默认开）
    expect(ctx.calls.filter((c) => c.name === 'stroke').length).toBe(7);
  });

  it('条目签名与上限：同 shape 复用、edgeFade 变化重建、超 8 条淘汰', () => {
    const factory = createFakeSurfaceFactory();
    const ctx = createRecordCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2, createSurface: factory.create });
    const shape = { ...POLY, fx: { preset: 'river', params: { softEdge: true } } };
    renderer.renderShape(ctx, shape);
    renderer.renderShape(ctx, shape);
    expect(factory.surfaces.length).toBe(2);   // 签名不变：内容+mask 各一份复用
    renderer.renderShape(ctx, { ...shape, fx: { preset: 'river', params: { softEdge: true, edgeFade: 20 } } });
    expect(factory.surfaces.length).toBe(4);   // 签名变化：重建内容+mask
    for (let i = 0; i < 12; i++) {
      const other = {
        shapeType: 'polygon',
        points: [[i * 300, 0], [i * 300 + 100, 0], [i * 300 + 100, 50]],
        fx: { preset: 'river', params: { softEdge: true } }
      };
      renderer.renderShape(ctx, other);
    }
    expect(renderer._soft._entries.size).toBeLessThanOrEqual(8);
  });
});

describe('粒子水面与贴图浪花（用户裁定：水面纯底色+星点，泡沫恢复贴图帧动画）', () => {
  /** 桩图片（naturalWidth/Height 供贴图扩展分支 pattern 尺寸计算） */
  const WATER_IMG = { naturalWidth: 128, naturalHeight: 128 };
  const FOAM_IMG = { naturalWidth: 96, naturalHeight: 48 };

  it('schema：水面贴图/波纹粒子已移除，浪花贴图 id 为代码内约定（非 schema 字段）', () => {
    const defaults = ZoneFXPresets.getDefaults('river');
    expect(defaults).not.toHaveProperty('waterTexture');
    expect(defaults).not.toHaveProperty('ripples');
    // 泡沫贴图 id/帧数硬编码在 _stampFoamEdge（s01.vfx.foamEdgeStrip + 12 帧），不是配置字段
    expect(defaults).not.toHaveProperty('foamTexture');
    expect(defaults).not.toHaveProperty('foamFrames');
    expect(defaults.foamWidth).toBe(28);
    // 贴图扩展位：显式传参仍可用（渲染分支保留）
    expect(ZoneFXPresets.coerceParams('river', { waterTexture: 42 }).waterTexture).toBe(42);
  });

  it('水面贴图分支（可选扩展）：显式传 waterTexture 时贴图 pattern 生效', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({
      now: () => 2,
      getImage: (id) => (id === 's01.vfx.waterRippleTile' ? WATER_IMG : null)
    });
    renderer.renderShape(ctx, {
      ...POLY,
      fx: { preset: 'river', params: { waterTexture: 's01.vfx.waterRippleTile' } }
    });
    // 只有水面贴图 pattern（双层视差同 id 同 ctx → 缓存收敛 1 次）
    const patterns = ctx.calls.filter((c) => c.name === 'createPattern');
    expect(patterns.length).toBe(1);
    expect(patterns[0].args[0]).toBe(WATER_IMG);
    expect(patterns[0].args[1]).toBe('repeat');
    // 浪花贴图未解析 → 虚线兜底
    expect(ctx.calls.some((c) => c.name === 'setLineDash')).toBe(true);
  });

  it('默认无贴图：无焦散/贴图平铺层，无条纹椭圆（星点承担水面细节）', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, { ...POLY, fx: { preset: 'river', params: {} } });
    expect(ctx.calls.some((c) => c.name === 'createPattern')).toBe(false); // 无贴图/焦散平铺
    expect(ctx.calls.some((c) => c.name === 'createLinearGradient')).toBe(true); // 底色渐变
    // 条纹已按用户裁定移除（2026-11-26 水面纯底色+星点）：ellipse 归零，星点走 arc
    expect(ctx.calls.filter((c) => c.name === 'ellipse').length).toBe(0);
    expect(ctx.calls.some((c) => c.name === 'arc')).toBe(true);
  });

  it('浪花贴图沿岸 stamping：按切向旋转的 drawImage 序列，帧动画轮播', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({
      now: () => 2,
      getImage: (id) => (id.startsWith('s01.vfx.foamEdgeStrip') ? FOAM_IMG : null)
    });
    renderer.renderShape(ctx, { ...POLY, fx: { preset: 'river', params: {} } });
    // POLY 周界 ≈ 261.8px：条宽 56×密度间距（0.9×条宽+5~30px 随机）→ 约 3~5 个 stamp
    const stamps = ctx.calls.filter((c) => c.name === 'drawImage');
    expect(stamps.length).toBeGreaterThanOrEqual(3);
    expect(stamps.length).toBeLessThanOrEqual(12);
    expect(ctx.calls.some((c) => c.name === 'rotate')).toBe(true);       // 贴岸切向旋转
    expect(ctx.calls.some((c) => c.name === 'setLineDash')).toBe(false); // 无虚线（贴图就绪）
  });

  it('浪花贴图未就绪：回落流动虚线（不空转）', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, { ...POLY, fx: { preset: 'river', params: {} } });
    expect(ctx.calls.some((c) => c.name === 'setLineDash')).toBe(true);
    expect(ctx.calls.some((c) => c.name === 'drawImage')).toBe(false);
  });

  it('foamPath 周界采样：polygon 有采样（含质心）、ellipse 返回 null（无泡沫）', () => {
    const renderer = new ZoneFXRenderer({ now: () => 0 });
    const path = renderer._helpers.foamPath(POLY, 8);
    expect(path.samples.length).toBeGreaterThan(20);
    expect(path.total).toBeCloseTo(100 + 50 + Math.hypot(100, 50), 1);
    expect(path.centroid).toBeDefined();
    const ellipse = { shapeType: 'ellipse', x: 0, y: 0, radiusX: 50, radiusY: 25 };
    expect(renderer._helpers.foamPath(ellipse, 8)).toBeNull();
  });

  it('sparkles：水面闪光星点（圆点呼吸 + 高闪展开十字星）', () => {
    const ctx = createMockCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, {
      ...POLY,
      fx: { preset: 'river', params: { foam: false, shoreFade: false } }
    });
    // 14 槽位按相位呼吸（sin>0.08 可见），固定种子 + 固定时间 → 数量确定
    const arcs = ctx.calls.filter((c) => c.name === 'arc').length;
    expect(arcs).toBeGreaterThanOrEqual(4);
    expect(ctx.calls.some((c) => c.name === 'fillRect')).toBe(true); // 高闪十字星横竖臂
    // sparkles: 0 → 无闪光
    const off = createMockCtx();
    renderer.renderShape(off, {
      ...POLY,
      fx: { preset: 'river', params: { streaks: 0, foam: false, shoreFade: false, sparkles: 0 } }
    });
    expect(off.calls.some((c) => c.name === 'arc')).toBe(false);
  });
});

describe('河底折射扭曲（快照源 = 相机设备像素，2026-11-24 坐标系修复）', () => {
  /** 通用记录 ctx：任意方法调用入 calls，属性赋值可读写（供离屏 softEdge 路径复用） */
  function createRecordingCtx() {
    const calls = [];
    const target = { calls };
    const factoryReturn = {
      createLinearGradient: () => ({ addColorStop: (...args) => calls.push({ name: 'addColorStop', args }) }),
      createRadialGradient: () => ({ addColorStop: (...args) => calls.push({ name: 'addColorStop', args }) }),
      createPattern: () => ({ __pattern: true })
    };
    return new Proxy(target, {
      get(obj, prop) {
        if (prop === 'calls') return obj.calls;
        if (prop in factoryReturn) return factoryReturn[prop];
        if (prop in obj) return obj[prop];
        return (...args) => { obj.calls.push({ name: String(prop), args }); };
      },
      set(obj, prop, value) { obj[prop] = value; return true; }
    });
  }

  /** 带相机矩阵 + 主画布 + 离屏画布桩的 ctx（distort 需要 canvas/getTransform/document） */
  function createCameraCtx({ matrix = { a: 2, b: 0, c: 0, d: 2, e: 300, f: 200 }, width = 1280, height = 720 } = {}) {
    const createdCanvases = [];
    const offCalls = [];
    const offCtx = createRecordingCtx();
    offCtx.calls = offCalls;
    const ctx = createRecordingCtx();
    ctx.canvas = { width, height };
    ctx.getTransform = () => matrix;
    // 离屏画布桩：softEdge 等路径经 document.createElement('canvas') 建离屏。
    // createdCanvases[0] = 河底扭曲的快照缓冲（renderRiver 中 distort 最先执行），
    // 其后创建的是 softEdge 内容层/mask（回贴 blit 需从条带断言中排除）。
    globalThis.document = {
      createElement: () => {
        const canvas = { width: 0, height: 0, getContext: () => offCtx };
        createdCanvases.push(canvas);
        return canvas;
      }
    };
    return { ctx, createdCanvases, offCalls };
  }

  afterEach(() => {
    delete globalThis.document;
  });

  it('行条 S 型波位移：条内线性剪切（边界位移连续、幅度 ≤ distort）、取源覆盖 ±amp、只扭河底', () => {
    const { ctx, createdCanvases, offCalls } = createCameraCtx();
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, {
      ...POLY,
      fx: { preset: 'river', params: { streaks: 0, sparkles: 0, foam: false, distort: 4 } }
    });
    // 相机 a=2 d=2 e=300 f=200：bbox(0,0,100,50) → 设备 (300,200,200,100)
    // 左右各多抓 ceil(4·2)+1 = 9 设备 px 供位移取源（1:1 回贴，不拉伸）
    const snapshot = offCalls.find((c) => c.name === 'drawImage' && c.args[0] === ctx.canvas);
    expect(snapshot.args.slice(1, 9)).toEqual([291, 200, 218, 100, 0, 0, 218, 100]);
    const snapshotCanvas = createdCanvases[0];
    const AMP = 4;
    const strips = [];
    ctx.calls.forEach((c, i) => {
      if (c.name === 'drawImage' && c.args[0] === snapshotCanvas) {
        strips.push({ call: c, transform: ctx.calls[i - 1] });
      }
    });
    expect(strips.length).toBe(7);   // 100 设备行 /（8 世界 px × 2 = 16 行一条）→ 7 条
    let coveredRows = 0;
    for (const { call, transform } of strips) {
      const [, , sy0, , sh, dx0, dy0, dw, dh] = call.args;
      expect(transform.name).toBe('transform');
      const [a, b, k, d, e, f] = transform.args;
      expect([a, b, d, f]).toEqual([1, 0, 1, 0]);   // 纯水平剪切：x' = x + k·y + e
      // 条顶/条底位移 = 场值，幅度 ≤ distort；相邻条在公共边界取同一位移（连续，无条带边界）
      expect(Math.abs(e + k * dy0)).toBeLessThanOrEqual(AMP);
      expect(Math.abs(e + k * (dy0 + dh))).toBeLessThanOrEqual(AMP);
      // 源/目标逐设备行 1:1 对应（worldY0 = 0）
      expect(sh).toBe(dh * 2);
      expect(dy0).toBe(sy0 / 2);
      coveredRows += sh;
      // 取源覆盖：三角形在该条的跨度 [sy0+0.5, 100]（POLY 斜边 x = 2y）在 ±amp 位移下全程有源
      expect(dx0).toBeLessThanOrEqual(sy0 + 0.5 - AMP);
      expect(dx0 + dw).toBeGreaterThanOrEqual(100 + AMP);
    }
    expect(coveredRows).toBe(100);   // 行条首尾相接铺满可见设备行
    // 只扭河底：水色走常规路径画一次，主画布无行带矩形裁剪（分带叠加 = 带重叠处叠出条纹线）
    expect(ctx.calls.some((c) => c.name === 'rect')).toBe(false);
  });

  it('快照离屏画布显式设尺寸：可见区超过 document.createElement 缺省的 300×150 时整幅回贴', () => {
    // 大河道：bbox(0,0,300,400) × 相机 2 倍 → 设备 600×800（纵向裁到画布 720）
    // 根因回归：旧实现从不给离屏画布设宽高 → 快照只剩左上角 300×150，其余行条源矩形
    // 越界回贴落空（河底不扭；水色分带画时带重叠处叠加成条纹线）
    const { ctx, createdCanvases, offCalls } = createCameraCtx({ matrix: { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 } });
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, {
      shapeType: 'polygon',
      points: [[0, 0], [300, 0], [300, 400]],
      fx: { preset: 'river', params: { streaks: 0, sparkles: 0, foam: false, distort: 4 } }
    });
    // 左缘贴画布（余量被裁）；右缘多抓 ceil(4·2)+1 = 9
    const snapshot = offCalls.find((c) => c.name === 'drawImage' && c.args[0] === ctx.canvas);
    expect(snapshot.args.slice(1, 9)).toEqual([0, 0, 609, 720, 0, 0, 609, 720]);
    const snapshotCanvas = createdCanvases[0];
    expect(snapshotCanvas.width).toBeGreaterThanOrEqual(609);   // 缺省 300 宽不够
    expect(snapshotCanvas.height).toBeGreaterThanOrEqual(720);  // 缺省 150 高不够
    // 每条行条的源矩形都落在快照画布内
    const strips = ctx.calls.filter((c) => c.name === 'drawImage' && c.args[0] === snapshotCanvas);
    expect(strips.length).toBeGreaterThan(0);
    for (const strip of strips) {
      const [, sx, sy, sw, sh] = strip.args;
      expect(sx).toBeGreaterThanOrEqual(0);
      expect(sy).toBeGreaterThanOrEqual(0);
      expect(sx + sw).toBeLessThanOrEqual(snapshotCanvas.width);
      expect(sy + sh).toBeLessThanOrEqual(snapshotCanvas.height);
    }
  });

  it('河道部分出画：快照与画布求交（越画部分被裁），行条源/目标逐设备行对齐', () => {
    // 相机平移 (-20, -20)：bbox(0,0,100,50) → 设备 (-20,-20,100,50)
    // 左侧与上侧各越画 20px → 可见设备区 (0,0,80,30)
    const { ctx, createdCanvases, offCalls } = createCameraCtx({ matrix: { a: 1, b: 0, c: 0, d: 1, e: -20, f: -20 } });
    const renderer = new ZoneFXRenderer({ now: () => 2 });
    renderer.renderShape(ctx, {
      ...POLY,
      fx: { preset: 'river', params: { streaks: 0, sparkles: 0, foam: false, distort: 2 } }
    });
    const snapshot = offCalls.find((c) => c.name === 'drawImage' && c.args[0] === ctx.canvas);
    expect(snapshot.args.slice(1, 5)).toEqual([0, 0, 83, 30]);   // 右缘多抓 ceil(2·1)+1 = 3 供位移取源
    const snapshotCanvas = createdCanvases[0];
    const strips = ctx.calls.filter((c) => c.name === 'drawImage' && c.args[0] === snapshotCanvas);
    expect(strips.length).toBeGreaterThan(0);
    for (const strip of strips) {
      const [, sx0, sy0, sw, sh, dx0, dy0, dw] = strip.args;
      expect(sx0).toBeGreaterThanOrEqual(0);      // 带源在快照内
      expect(sx0 + sw).toBeLessThanOrEqual(83);
      expect(sy0).toBeGreaterThanOrEqual(0);
      expect(sy0 + sh).toBeLessThanOrEqual(30);
      expect(dy0).toBe(20 + sy0);                 // 可见区世界顶（device 0 = world 20）
      // 取源覆盖：三角形该条跨度左缘 2y（条内首行中心 y = dy0 + 0.5）外扩 amp
      expect(dx0).toBeLessThanOrEqual(2 * dy0 + 1 - 2);
      expect(dx0 + dw).toBeGreaterThanOrEqual(100 + 2);
    }
  });
});
