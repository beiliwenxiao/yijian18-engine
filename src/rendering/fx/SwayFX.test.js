/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { SwayFXPresets, SwayFXRenderer } from './SwayFX.js';
import { WeatherSystem } from '../../systems/WeatherSystem.js';

/** 记录调用的 mock 2d 上下文（对齐 ZoneFX.test.js 的记录式 mock） */
function createMockCtx() {
  const calls = [];
  const record = (name) => (...args) => { calls.push({ name, args }); };
  return {
    calls,
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    transform: record('transform'),
    drawImage: record('drawImage')
  };
}

/** 构造固定时间源的渲染器（now 返回指定秒） */
function createRenderer(nowSeconds, wind = null) {
  const renderer = new SwayFXRenderer({ now: () => nowSeconds });
  renderer.setWind(wind);
  return renderer;
}

/** 选一个 sin(2πt + phase) = 1 的时间点（freq=1Hz、gust=0 时弯曲量恰为满幅） */
function timeAtSinePeak(phase, freq = 1) {
  return (Math.PI / 2 - phase) / (freq * Math.PI * 2);
}

describe('SwayFXPresets 注册表', () => {
  it('内置预设已注册且可查询，未知预设返回 null', () => {
    expect(SwayFXPresets.get('swayGrass')).not.toBeNull();
    expect(SwayFXPresets.get('swayTree')).not.toBeNull();
    expect(SwayFXPresets.get('swaySkeleton')).not.toBeNull();
    expect(SwayFXPresets.get('nope')).toBeNull();
    const ids = SwayFXPresets.list().map((p) => p.id);
    expect(ids).toContain('swayGrass');
    expect(ids).toContain('swayBush');
    expect(ids).toContain('swayTree');
    expect(ids).toContain('swaySkeleton');
  });

  it('getDefaults 覆盖全部 schema 字段并应用 defaultOverrides', () => {
    const grass = SwayFXPresets.get('swayGrass');
    const defaults = SwayFXPresets.getDefaults('swayGrass');
    for (const field of grass.schema) {
      expect(defaults).toHaveProperty(field.key);  // 全字段覆盖（值可被 defaultOverrides 覆盖）
    }
    expect(defaults.amplitude).toBe(2.5);
    const tree = SwayFXPresets.getDefaults('swayTree');
    expect(tree.segments).toBe(6);
    expect(tree.amplitude).toBe(9);
    // 整株档位 schema 不含分段字段
    expect(grass.schema.some((f) => f.key === 'segments')).toBe(false);
    expect(SwayFXPresets.get('swayTree').schema.some((f) => f.key === 'segments')).toBe(true);
  });

  it('coerceParams 数字钳制与非法值回退默认', () => {
    const p = SwayFXPresets.coerceParams('swayTree', {
      amplitude: 999, frequency: 'bad', gust: -5, segments: 0
    });
    expect(p.amplitude).toBe(30);       // 超上限钳制
    expect(p.frequency).toBe(0.7);      // 非法数字回退默认
    expect(p.gust).toBe(0);             // 低于下限钳制
    expect(p.segments).toBe(2);         // 低于下限钳制
  });

  it('coerceParams 未知预设返回空对象', () => {
    expect(SwayFXPresets.coerceParams('nope', { a: 1 })).toEqual({});
  });

  it('coerceField 类型矫正：数字钳制 / 解析 / 回退默认 / 未知键 null', () => {
    expect(SwayFXPresets.coerceField('swayTree', 'amplitude', '12')).toBe(12);
    expect(SwayFXPresets.coerceField('swayTree', 'amplitude', 500)).toBe(30);
    expect(SwayFXPresets.coerceField('swayTree', 'amplitude', 'abc')).toBe(9);
    expect(SwayFXPresets.coerceField('swayGrass', 'frequency', 10)).toBe(4);
    expect(SwayFXPresets.coerceField('swayGrass', 'nope', 1)).toBeNull();
    expect(SwayFXPresets.coerceField('nope', 'amplitude', 1)).toBeNull();
  });

  it('自定义预设可注册并可查询（渲染器扩展位）', () => {
    expect(SwayFXPresets.register({
      id: 'testSway',
      name: '测试摆动',
      mode: 'whole',
      schema: [{ key: 'amplitude', label: '摆幅(px)', type: 'number', min: 0, max: 5, step: 1, default: 2 }]
    })).toBe(true);
    expect(SwayFXPresets.get('testSway')).not.toBeNull();
    expect(SwayFXPresets.getDefaults('testSway').amplitude).toBe(2);
  });
});

describe('相位派生与门控', () => {
  it('phaseFor 确定性：同 key 恒定、异 key 散布、落在 [0, 2π)', () => {
    const a1 = SwayFXRenderer.phaseFor('tree-1');
    const a2 = SwayFXRenderer.phaseFor('tree-1');
    expect(a1).toBe(a2);
    const b = SwayFXRenderer.phaseFor('tree-2');
    expect(a1).not.toBe(b);
    expect(a1).toBeGreaterThanOrEqual(0);
    expect(a1).toBeLessThan(Math.PI * 2);
  });

  it('sceneHasSway 门控：可见层声明为真 / 隐藏层与无声明为假', () => {
    expect(SwayFXRenderer.sceneHasSway(null)).toBe(false);
    expect(SwayFXRenderer.sceneHasSway([])).toBe(false);
    expect(SwayFXRenderer.sceneHasSway([{ visible: true, objects: [{ type: 'deco' }] }])).toBe(false);
    expect(SwayFXRenderer.sceneHasSway([
      { visible: true, objects: [{ type: 'deco', sway: { preset: 'swayGrass' } }] }
    ])).toBe(true);
    expect(SwayFXRenderer.sceneHasSway([
      { visible: false, objects: [{ type: 'deco', sway: { preset: 'swayGrass' } }] }
    ])).toBe(false);
  });
});

describe('SwayFXRenderer 整株摆动（sin skew）', () => {
  let ctx;
  beforeEach(() => { ctx = createMockCtx(); });

  it('声明无效返回 false（调用方直绘），有效返回 true', () => {
    const renderer = createRenderer(0);
    const drawFn = () => {};
    expect(renderer.render(ctx, { x: 0, y: 0, w: 32, h: 40, key: 'k', sway: {} }, drawFn)).toBe(false);
    expect(renderer.render(ctx, { x: 0, y: 0, w: 32, h: 40, key: 'k', sway: { preset: 'nope' } }, drawFn)).toBe(false);
    expect(renderer.render(ctx, {
      x: 0, y: 0, w: 32, h: 40, key: 'k', sway: { preset: 'swayGrass' }
    }, drawFn)).toBe(true);
  });

  it('sin skew 包裹：save/translate/transform/drawFn/restore，剪切系数 = -bend/h', () => {
    const phase = SwayFXRenderer.phaseFor('k1');
    const t = timeAtSinePeak(phase);
    const renderer = createRenderer(t, { strength: 1, dirX: 1 });
    const drawCalls = [];
    const sway = { preset: 'swayGrass', params: { amplitude: 8, frequency: 1, gust: 0 } };
    const handled = renderer.render(ctx, { x: 100, y: 200, w: 32, h: 40, key: 'k1', sway }, (g) => {
      drawCalls.push(g);
    });
    expect(handled).toBe(true);
    // 满风 + sin 峰值：bend = amplitude × 1（基线 0.22 + 0.78×1）
    const bend = 8;
    expect(ctx.calls.some((c) => c.name === 'save')).toBe(true);
    expect(ctx.calls).toContainEqual({ name: 'translate', args: [100, 200] });
    expect(ctx.calls).toContainEqual({ name: 'transform', args: [1, 0, -bend / 40, 1, 0, 0] });
    expect(drawCalls.length).toBe(1);
    expect(drawCalls[0]).toBe(ctx);
    expect(ctx.calls.some((c) => c.name === 'restore')).toBe(true);
  });

  it('风强调制：无风保留 22% 基线，半风 61%，风向翻转符号', () => {
    const phase = SwayFXRenderer.phaseFor('k2');
    const t = timeAtSinePeak(phase);
    const sway = { preset: 'swayGrass', params: { amplitude: 10, frequency: 1, gust: 0 } };
    const shearOf = (wind) => {
      const c = createMockCtx();
      createRenderer(t, wind).render(c, { x: 0, y: 0, w: 32, h: 50, key: 'k2', sway }, () => {});
      return c.calls.find((call) => call.name === 'transform').args[2];
    };
    expect(shearOf(null)).toBeCloseTo(-10 * 0.22 / 50, 10);          // 无风：22% 基线
    expect(shearOf({ strength: 0, dirX: 1 })).toBeCloseTo(-10 * 0.22 / 50, 10);
    expect(shearOf({ strength: 0.5, dirX: 1 })).toBeCloseTo(-10 * 0.61 / 50, 10);
    expect(shearOf({ strength: 1, dirX: 1 })).toBeCloseTo(-10 / 50, 10);
    expect(shearOf({ strength: 1, dirX: -1 })).toBeCloseTo(10 / 50, 10);  // 风向翻转
    // setWind 非法值收敛：超 1 钳制、负值钳 0、缺省无风
    expect(shearOf({ strength: 5, dirX: 1 })).toBeCloseTo(-10 / 50, 10);
    expect(shearOf({ strength: -1, dirX: 1 })).toBeCloseTo(-10 * 0.22 / 50, 10);
  });
});

describe('SwayFXRenderer 分段弯曲（树冠条带）', () => {
  const IMG = { __img: true };
  const SRC = { sx: 10, sy: 20, sw: 64, sh: 128 };
  let phase;
  let peak;
  beforeAll(() => {
    phase = SwayFXRenderer.phaseFor('tree-9');
    peak = timeAtSinePeak(phase);
  });

  const renderSegmented = (ctx, wind = { strength: 1, dirX: 1 }) => {
    const renderer = createRenderer(peak, wind);
    return renderer.render(ctx, {
      x: 100, y: 200, w: 64, h: 128, key: 'tree-9',
      sway: { preset: 'swayTree', params: { amplitude: 9, frequency: 1, gust: 0, segments: 6 } },
      img: IMG, ...SRC
    }, null);
  };

  it('切 N 条横带：N 次 drawImage，源矩形按带切分，顶部偏移最大、底部接近固定', () => {
    const ctx = createMockCtx();
    expect(renderSegmented(ctx)).toBe(true);
    const draws = ctx.calls.filter((c) => c.name === 'drawImage');
    expect(draws.length).toBe(6);
    const bend = 9;
    let previousShift = Infinity;
    for (let i = 0; i < 6; i++) {
      const args = draws[i].args;
      // 源矩形：自顶向下逐带切分
      expect(args[0]).toBe(IMG);
      expect(args[1]).toBe(SRC.sx);
      expect(args[2]).toBeCloseTo(SRC.sy + (SRC.sh / 6) * i, 10);
      expect(args[3]).toBe(SRC.sw);
      expect(args[4]).toBeCloseTo(SRC.sh / 6, 10);
      // 目标：脚底锚定（y=200, h=128），水平偏移 = bend × ((n-i-0.5)/n)^1.6（顶部最大）
      const expectedShift = bend * Math.pow((6 - i - 0.5) / 6, 1.6);
      expect(args[5]).toBeCloseTo(100 - 32 + expectedShift, 10);
      expect(args[6]).toBeCloseTo(200 - 128 + (128 / 6) * i, 10);
      expect(args[7]).toBe(64);
      expect(args[8]).toBeCloseTo(128 / 6, 10);
      // 偏移自顶向下单调递减（底部固定、顶部最大）
      expect(expectedShift).toBeLessThan(previousShift);
      previousShift = expectedShift;
    }
  });

  it('每帧分段名额 15：超额装饰自动回退整株降级', () => {
    const ctx = createMockCtx();
    const renderer = createRenderer(peak, { strength: 1, dirX: 1 });
    renderer.beginFrame();
    for (let i = 0; i < 16; i++) {
      renderer.render(ctx, {
        x: 100, y: 200, w: 64, h: 128, key: `tree-${i}`,
        sway: { preset: 'swayTree', params: { amplitude: 9, frequency: 1, gust: 0, segments: 6 } },
        img: IMG, ...SRC
      }, null);
    }
    const draws = ctx.calls.filter((c) => c.name === 'drawImage');
    // 前 15 棵分段（15×6）+ 第 16 棵整株降级（1 次全图 drawImage）
    expect(draws.length).toBe(15 * 6 + 1);
    const last = draws[draws.length - 1].args;
    expect(last[1]).toBe(SRC.sx);
    expect(last[2]).toBe(SRC.sy);
    expect(last[3]).toBe(SRC.sw);
    expect(last[4]).toBe(SRC.sh);
    expect(last[5]).toBe(-32);   // 整株降级 drawFn 的局部坐标（无条带偏移）
    expect(last[6]).toBe(-128);
  });

  it('beginFrame 重置名额；无图像源时 segment 降级整株', () => {
    const ctx = createMockCtx();
    const renderer = createRenderer(peak, { strength: 1, dirX: 1 });
    const sway = { preset: 'swayTree', params: { amplitude: 9, frequency: 1, gust: 0 } };
    // 缺 img：整株降级（drawFn 由调用方提供，此处 spy）
    let drawFnCalls = 0;
    renderer.render(ctx, { x: 0, y: 0, w: 64, h: 128, key: 't', sway }, () => { drawFnCalls++; });
    expect(drawFnCalls).toBe(1);
    expect(ctx.calls.filter((c) => c.name === 'drawImage').length).toBe(0);
    // beginFrame 后分段名额恢复
    renderer.beginFrame();
    renderer.render(ctx, { x: 0, y: 0, w: 64, h: 128, key: 't2', sway, img: IMG, ...SRC }, null);
    expect(ctx.calls.filter((c) => c.name === 'drawImage').length).toBe(6);
  });
});

describe('WeatherSystem 风态接口（M3 摆动联动）', () => {
  it('晴天无风，大风归一化为 1，微风 ≈ 0.333', () => {
    const weather = new WeatherSystem({ default: 'clear' });
    weather.update(0.016, {});
    expect(weather.getWindState().strength).toBe(0);
    expect(weather.getWindState().dirX).toBe(1);

    weather.setWeather('wind', { immediate: true });
    weather.update(0.016, {});
    expect(weather.getWindState().strength).toBeCloseTo(1, 10);

    weather.setWeather('breeze', { immediate: true });
    weather.update(0.016, {});
    expect(weather.getWindState().strength).toBeCloseTo(40 / 120, 10);
  });

  it('天气过渡期风强在当前/目标之间平滑插值', () => {
    const weather = new WeatherSystem({ default: 'breeze', transitionSpeed: 0 });
    weather.update(0.016, {});
    weather.setWeather('wind');  // 非 immediate：transitionProgress 停在 0（speed=0）
    weather.update(0.016, {});
    expect(weather.getWindState().strength).toBeCloseTo(40 / 120, 10);  // 仍是微风
    weather.transitionProgress = 0.5;  // 手动推进到过渡中点
    weather.update(0.016, {});
    const mid = (40 + (120 - 40) * 0.5) / 120;
    expect(weather.getWindState().strength).toBeCloseTo(mid, 10);
  });
});
