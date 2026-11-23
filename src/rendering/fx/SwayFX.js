/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

/**
 * SwayFX - 物体摆动特效（树/草随风轻摆，M3）
 *
 * 设计（scene-visual-fx 设计文档 §M3）：
 *   - 数据层：deco/slice 装饰物或实体上的 `sway` 声明：`{ preset, params }`；
 *   - 三档实现（preset.mode 区分，编辑器与游戏共用同一渲染实现）：
 *       whole    整株 sin skew：脚底锚定 transform 剪切（真连续形变，1 次 drawImage）；
 *       segment  分段弯曲：横切 N 条水平条带渐进偏移（底部固定、顶部偏移最大，
 *                二次权重近似弯曲曲线；设计稿草拟的"竖条"无法表达随高度弯曲，
 *                实施时修正为横条）；限视口最近 15 棵，超额回退整株降级；
 *       bone     骨骼（顶部偏移）：整株 skew 包裹在轻微幅度下与顶部骨骼偏移
 *                视觉等效（脚底不动、头部偏移最大），避免侵入骨架姿态系统；
 *   - 幅度/频率联 WeatherSystem 风强（setWind 注入；无风保留基线微动让场景有生命感）；
 *   - 按实体/装饰物 id 派生相位（FNV-1a），避免整片森林齐摆；
 *   - 零逐像素计算、不用 ctx.filter（Canvas2D 主路径全兼容），分段弯曲只是
 *     N 次 drawImage（源矩形切片），满足「视口 20 摆动物帧耗时增量 ≤2ms」预算。
 */

/** 每帧分段弯曲名额（设计文档：限视口最近 15 棵，超额回退整株降级） */
const MAX_SEGMENT_PER_FRAME = 15;
/** 无风基线摆幅比例：晴天（strength=0）保留 22% 微动，场景不显死板 */
const WIND_BASELINE = 0.22;
/** 风强归一化上限：weatherDefs 中最大 windX（'wind' 大风 = 120） */
const WIND_NORMALIZATION = 120;

function _defaultNow() {
  return typeof performance !== 'undefined' && performance.now
    ? performance.now() / 1000
    : Date.now() / 1000;
}

/* ------------------------------------------------------------------ */
/* SwayFXPresets - 预设注册表（API 与 ZoneFXPresets 同款，schema 驱动）  */
/* ------------------------------------------------------------------ */

/** 基础参数 schema（整株/骨骼档位）；分段档位额外带 segments 字段 */
function _makeSchema(withSegments) {
  const fields = [
    { key: 'amplitude', label: '摆幅(px)', type: 'number', min: 0, max: 30, step: 0.5, default: 4 },
    { key: 'frequency', label: '频率(Hz)', type: 'number', min: 0.1, max: 4, step: 0.1, default: 1 },
    { key: 'gust', label: '阵风感', type: 'number', min: 0, max: 1, step: 0.05, default: 0.3 }
  ];
  if (withSegments) {
    fields.push({ key: 'segments', label: '弯曲分段', type: 'number', min: 2, max: 12, step: 1, default: 6 });
  }
  return Object.freeze(fields);
}

/** 内置预设（mode 区分三档实现；defaultOverrides 覆盖 schema 默认值） */
const BUILTIN_PRESETS = Object.freeze([
  { id: 'swayGrass', name: '草丛摆动', mode: 'whole', schema: _makeSchema(false),
    defaultOverrides: { amplitude: 2.5, frequency: 1.6, gust: 0.35 } },
  { id: 'swayBush', name: '灌木摆动', mode: 'whole', schema: _makeSchema(false),
    defaultOverrides: { amplitude: 4, frequency: 1.1, gust: 0.3 } },
  { id: 'swayTree', name: '树冠摆动', mode: 'segment', schema: _makeSchema(true),
    defaultOverrides: { amplitude: 9, frequency: 0.7, gust: 0.25, segments: 6 } },
  { id: 'swaySkeleton', name: '骨骼摆动', mode: 'bone', schema: _makeSchema(false),
    defaultOverrides: { amplitude: 3, frequency: 0.9, gust: 0.3 } }
]);

const _presets = new Map();
for (const preset of BUILTIN_PRESETS) _presets.set(preset.id, preset);

function _findField(preset, key) {
  return preset?.schema?.find(field => field.key === key) || null;
}

/** 单字段矫正：数字钳制（非法回退默认）/ checkbox 收敛 / select 收敛 / 未知键 null */
function _coerceFieldBySchema(field, value, fallback) {
  if (!field) return null;
  const fb = fallback === undefined ? field.default : fallback;
  if (field.type === 'number') {
    const num = typeof value === 'number' ? value : parseFloat(value);
    if (!Number.isFinite(num)) return fb;
    return Math.max(field.min, Math.min(field.max, num));
  }
  if (field.type === 'checkbox') {
    return value === true || value === 1 || value === 'true' || value === '1';
  }
  if (field.type === 'select') {
    const options = field.options || [];
    const hit = options.find(([val]) => val === value);
    return hit ? hit[0] : fb;
  }
  // color 等字符串型：透传字符串，其余回退默认
  return typeof value === 'string' && value.length > 0 ? value : fb;
}

export const SwayFXPresets = {
  /** 注册自定义预设（扩展位）：{ id, name, mode, schema, defaultOverrides? } */
  register(def) {
    if (!def || typeof def.id !== 'string' || !def.id) return false;
    if (!_presets.has(def.id)) _presets.set(def.id, def);
    return true;
  },
  get(id) {
    return _presets.get(id) || null;
  },
  /** 预设清单（编辑器下拉用）：[{ id, name, mode }] */
  list() {
    return [..._presets.values()].map(p => ({ id: p.id, name: p.name, mode: p.mode }));
  },
  /** 全字段默认值（schema 默认 + defaultOverrides 覆盖） */
  getDefaults(id) {
    const preset = _presets.get(id);
    if (!preset) return {};
    const defaults = {};
    for (const field of preset.schema || []) defaults[field.key] = field.default;
    if (preset.defaultOverrides) Object.assign(defaults, preset.defaultOverrides);
    return defaults;
  },
  /** 参数矫正：缺省补默认、非法值收敛（运行时兜底，编辑器写入已保证干净） */
  coerceParams(id, raw) {
    const defaults = this.getDefaults(id);
    if (!raw || typeof raw !== 'object') return defaults;
    const preset = _presets.get(id);
    const params = { ...defaults };
    for (const [key, value] of Object.entries(raw)) {
      // 回退基准用 effective default（含 defaultOverrides），而非 schema 字段默认
      const coerced = _coerceFieldBySchema(_findField(preset, key), value, params[key]);
      if (coerced !== null) params[key] = coerced;
    }
    return params;
  },
  /** 单字段矫正（编辑器写入路径）：未知键返回 null */
  coerceField(id, key, value) {
    const preset = _presets.get(id);
    if (!preset) return null;
    const field = _findField(preset, key);
    if (!field) return null;
    return _coerceFieldBySchema(field, value, this.getDefaults(id)[key]);
  }
};

/* ------------------------------------------------------------------ */
/* SwayFXRenderer - 摆动渲染器（脚底锚定 transform 包裹 + 分段条带）      */
/* ------------------------------------------------------------------ */

/** FNV-1a 哈希 → 相位（0..2π）：同 id 恒定、异 id 均匀散布，避免整片齐摆 */
function _phaseFor(key) {
  const str = String(key ?? '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash / 4294967296) * Math.PI * 2;
}

export class SwayFXRenderer {
  /**
   * @param {Object} [options]
   * @param {() => number} [options.now] - 秒为单位的时间源（默认 performance.now/1000）
   */
  constructor(options = {}) {
    this._now = typeof options.now === 'function' ? options.now : _defaultNow;
    /** 风态（每帧由调用方 setWind 注入）：strength 0..1 归一化风强，dirX 风向 ±1 */
    this._wind = { strength: 0, dirX: 1 };
    /** 分段弯曲每帧名额（beginFrame 重置；超额回退整株降级） */
    this._segmentSlots = MAX_SEGMENT_PER_FRAME;
  }

  /** 注入风态：strength 缺省/非法按无风处理，dirX 只取符号 */
  setWind(wind) {
    const strength = Number(wind?.strength);
    this._wind.strength = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0;
    this._wind.dirX = Number(wind?.dirX) < 0 ? -1 : 1;
  }

  /** 每帧开头重置分段名额（地形队列 / 编辑器画布渲染入口处调用） */
  beginFrame() {
    this._segmentSlots = MAX_SEGMENT_PER_FRAME;
  }

  /**
   * 摆动渲染统一入口：解析 sway 声明并按 preset.mode 分流。
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} opts { x, y, w, h, key, sway, img?, sx?, sy?, sw?, sh? }
   *   - x/y：脚底中心锚点（世界坐标）；w/h：绘制尺寸
   *   - key：相位源（实体/装饰物 id）
   *   - sway：{ preset, params } 声明
   *   - img/sx/sy/sw/sh：分段弯曲所需的图像与源矩形（缺省时 segment 降级整株）
   * @param {Function} [drawFn] - 整株模式的绘制回调（在已应用摆动 transform 的
   *   局部坐标系内执行：x ∈ [-w/2, w/2]，y ∈ [-h, 0]，即脚底为原点）
   * @returns {boolean} 是否接管了渲染（声明无效返回 false，调用方走直绘）
   */
  render(ctx, opts, drawFn = null) {
    const sway = opts?.sway;
    const preset = SwayFXPresets.get(sway?.preset);
    if (!preset) return false;
    const params = SwayFXPresets.coerceParams(preset.id, sway.params);
    const bend = this._bend(params, opts.key);

    if (preset.mode === 'segment' && opts.img) {
      this._drawSegmented(ctx, opts, params, bend);
      return true;
    }
    // 整株（whole）与骨骼（bone）同款包裹：segment 缺图像时也降级到此
    this._drawWhole(ctx, opts, bend, drawFn);
    return true;
  }

  /**
   * 弯曲量（px）：sin 主摆 × 阵风调制 × 摆幅 × 风强调制 × 风向。
   * 风强调制 = WIND_BASELINE + (1-WIND_BASELINE)×strength：晴天保留微动。
   */
  _bend(params, key) {
    const phase = _phaseFor(key);
    const t = this._now();
    const gust = 1 + params.gust * Math.sin(t * params.frequency * 0.37 + phase * 1.7);
    const sway = Math.sin(t * params.frequency * Math.PI * 2 + phase) * gust;
    return sway * params.amplitude
      * (WIND_BASELINE + (1 - WIND_BASELINE) * this._wind.strength)
      * this._wind.dirX;
  }

  /** 整株 sin skew：脚底 translate 后做水平剪切，顶部偏移 bend px、脚底不动 */
  _drawWhole(ctx, opts, bend, drawFn) {
    const { x, y, w, h } = opts;
    ctx.save();
    ctx.translate(x, y);
    // transform(1,0,shear,1,0,0)：x' = x + shear·y；局部顶端 y=-h → 顶端偏移 -shear·h
    if (h > 0 && bend !== 0) ctx.transform(1, 0, -bend / h, 1, 0, 0);
    if (typeof drawFn === 'function') drawFn(ctx);
    ctx.restore();
  }

  /** 分段弯曲：横切 N 条水平条带，渐进水平偏移（底部固定、顶部权重最大） */
  _drawSegmented(ctx, opts, params, bend) {
    const { img, sx, sy, sw, sh, x, y, w, h } = opts;
    if (!img || w <= 0 || h <= 0 || sh <= 0) return;
    if (this._segmentSlots <= 0) {
      // 名额耗尽：回退整株降级（仍摆动，只是成本更低）
      this._drawWhole(ctx, opts, bend, (g) => g.drawImage(img, sx, sy, sw, sh, -w / 2, -h, w, h));
      return;
    }
    this._segmentSlots--;
    const n = Math.max(2, Math.round(params.segments || 6));
    const bandH = h / n;
    const srcBandH = sh / n;
    for (let i = 0; i < n; i++) {
      // 条带 i 自顶向下：i=0 顶部（偏移最大），底部条带接近固定
      const weight = Math.pow((n - i - 0.5) / n, 1.6);
      ctx.drawImage(
        img,
        sx, sy + srcBandH * i, sw, srcBandH,
        x - w / 2 + bend * weight, y - h + bandH * i, w, bandH
      );
    }
  }
}

/** 静态相位派生（外部需要预览相位或测试用） */
SwayFXRenderer.phaseFor = _phaseFor;

/**
 * 场景图层中是否存在可见层的摆动声明（编辑器预览循环门控，同 sceneHasFX 模式）。
 * @param {Array<{visible:boolean, objects:Array}>} layers
 */
SwayFXRenderer.sceneHasSway = function sceneHasSway(layers) {
  if (!Array.isArray(layers)) return false;
  for (const layer of layers) {
    if (!layer || layer.visible === false) continue;
    const objects = layer.objects;
    if (!Array.isArray(objects)) continue;
    for (const obj of objects) {
      if (obj && obj.sway?.preset) return true;
    }
  }
  return false;
};

export default SwayFXRenderer;
