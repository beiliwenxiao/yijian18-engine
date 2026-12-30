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
 * TimeSystem - 游戏时间系统
 *
 * 时间段：dawn(凌晨), earlyMorning(清晨), morning(上午), noon(中午),
 *         afternoon(下午), dusk(黄昏), night(夜晚), lateNight(深夜)
 * 每个时间段有 darknessOpacity、tintColor。
 * 时间自动推进，段与段之间平滑过渡。
 * 可通过触发器 setTime 跳转到指定时间段。
 */
export class TimeSystem {
  static PERIODS = ['dawn', 'earlyMorning', 'morning', 'noon', 'afternoon', 'dusk', 'night', 'lateNight'];

  static PERIOD_NAMES = {
    dawn: '凌晨', earlyMorning: '清晨', morning: '上午', noon: '中午',
    afternoon: '下午', dusk: '黄昏', night: '夜晚', lateNight: '深夜'
  };

  static DEFAULTS = {
    // darknessOpacity 是唯一全屏黑暗强度：黄昏/凌晨轻微，夜晚/深夜很深。
    dawn:         { duration: 60, darknessOpacity: 0.25, tintColor: 'rgba(80,60,120,0.2)' },
    earlyMorning: { duration: 60, darknessOpacity: 0,    tintColor: 'rgba(255,200,100,0.1)' },
    morning:      { duration: 60, darknessOpacity: 0,    tintColor: 'rgba(0,0,0,0)' },
    noon:         { duration: 60, darknessOpacity: 0,    tintColor: 'rgba(0,0,0,0)' },
    afternoon:    { duration: 60, darknessOpacity: 0,    tintColor: 'rgba(255,180,50,0.05)' },
    dusk:         { duration: 60, darknessOpacity: 0.25, tintColor: 'rgba(255,100,50,0.15)' },
    night:        { duration: 60, darknessOpacity: 0.65, tintColor: 'rgba(20,20,80,0.3)' },
    lateNight:    { duration: 60, darknessOpacity: 0.65, tintColor: 'rgba(10,10,40,0.4)' }
  };

  constructor(config = {}) {
    this.enabled = config.enabled !== false;
    this.paused = false;
    // 模块 21：叙事时钟——光照时段可自然流动到深夜，但到深夜末尾停住不自动跨经济日（跨日只能扎营/过夜/剧情显式推进）
    this.noAutoDayAdvance = config.noAutoDayAdvance === true;

    // 从配置加载各时间段参数
    this.periods = {};
    for (const p of TimeSystem.PERIODS) {
      this.periods[p] = { ...TimeSystem.DEFAULTS[p], ...(config.periods?.[p] || {}) };
    }

    // 计算总周期
    this.cycleDuration = 0;
    for (const p of TimeSystem.PERIODS) this.cycleDuration += this.periods[p].duration;

    // 当前时间（秒，0 ~ cycleDuration）与从 1 开始的游戏日。
    this.elapsed = Number.isFinite(config.startTime) ? Number(config.startTime) : 0;
    this.currentDay = Math.max(1, Math.floor(Number(config.currentDay) || 1));

    // 过渡缓存
    this._currentDarknessOpacity = 0;
    this._currentTintColor = 'rgba(0,0,0,0)';
    this._update(0); // 初始化
  }

  /** 获取当前时间段名 */
  getCurrentPeriod() {
    return this._getPeriodAt(this.elapsed).name;
  }

  /** 获取当前时间段内进度 0~1 */
  getProgress() {
    const info = this._getPeriodAt(this.elapsed);
    return info.progress;
  }

  /**
   * 获取当前黑暗蒙版透明度；表现配置与时间段插值是唯一事实源。
   */
  getDarknessOpacity() {
    if (!this.enabled) return 0;
    return Math.max(0, Math.min(1, this._currentDarknessOpacity));
  }

  /** 当前是否存在需要参与 atmosphere 合成的时间覆盖层。 */
  hasAtmosphereOverlay() {
    if (!this.enabled) return false;
    return this.getDarknessOpacity() > 0.01 || this._parseRgba(this._currentTintColor)[3] > 0.001;
  }

  /** 获取当前色调 */
  getTintColor() { return this._currentTintColor; }

  /** 获取当前游戏日（从 1 开始）。 */
  getCurrentDay() { return this.currentDay; }

  /** 设置游戏日；用于从 StoryState/存档恢复。 */
  setCurrentDay(day) {
    const normalized = Math.max(1, Math.floor(Number(day) || 1));
    const changed = normalized !== this.currentDay;
    this.currentDay = normalized;
    return changed;
  }

  /** 显式推进游戏日；休息、章节推进等玩法可复用。 */
  advanceDays(days = 1) {
    const amount = Math.max(0, Math.floor(Number(days) || 0));
    this.currentDay += amount;
    return this.currentDay;
  }

  /** 手动跳转到某时间段开头；暂停状态下也允许显式修改。 */
  setTimePeriod(period) {
    let offset = 0;
    for (const p of TimeSystem.PERIODS) {
      if (p === period) {
        this.elapsed = offset;
        this._update(0);
        return true;
      }
      offset += this.periods[p].duration;
    }
    return false;
  }

  /** 暂停/继续 */
  setPaused(v) { this.paused = v; }

  update(deltaTime) {
    if (!this.enabled || this.paused) return;
    this._update(deltaTime);
  }

  _update(deltaTime) {
    const duration = Math.max(0.001, this.cycleDuration);
    const total = this.elapsed + (Number(deltaTime) || 0);
    if (this.noAutoDayAdvance && total >= duration) {
      // 停在深夜末尾不自动跨日；经济日只由显式 setCurrentDay/advanceDays/扎营推进改变
      this.elapsed = Math.max(0, duration - 0.001);
    } else {
      const crossedDays = Math.floor(total / duration);
      this.elapsed = ((total % duration) + duration) % duration;
      if (crossedDays > 0) this.currentDay += crossedDays;
      else if (crossedDays < 0) this.currentDay = Math.max(1, this.currentDay + crossedDays);
    }

    // 当前时间段和下一个时间段的 lerp
    const info = this._getPeriodAt(this.elapsed);
    const curDef = this.periods[info.name];
    const nextIdx = (TimeSystem.PERIODS.indexOf(info.name) + 1) % TimeSystem.PERIODS.length;
    const nextDef = this.periods[TimeSystem.PERIODS[nextIdx]];

    // 在当前段后 80% 开始向下一段过渡（20% 过渡区）
    const transStart = 0.8;
    let t = 0;
    if (info.progress > transStart) {
      t = (info.progress - transStart) / (1 - transStart);
    }

    this._currentDarknessOpacity = this._lerp(curDef.darknessOpacity, nextDef.darknessOpacity, t);
    this._currentTintColor = this._lerpColor(curDef.tintColor, nextDef.tintColor, t);
  }

  _getPeriodAt(elapsed) {
    let offset = 0;
    for (const p of TimeSystem.PERIODS) {
      const dur = this.periods[p].duration;
      if (elapsed < offset + dur) {
        return { name: p, progress: (elapsed - offset) / dur };
      }
      offset += dur;
    }
    return { name: TimeSystem.PERIODS[0], progress: 0 };
  }

  _lerp(a, b, t) { return a + (b - a) * t; }

  _lerpColor(c1, c2, t) {
    const p1 = this._parseRgba(c1);
    const p2 = this._parseRgba(c2);
    const r = Math.round(this._lerp(p1[0], p2[0], t));
    const g = Math.round(this._lerp(p1[1], p2[1], t));
    const b = Math.round(this._lerp(p1[2], p2[2], t));
    const a = this._lerp(p1[3], p2[3], t).toFixed(3);
    return `rgba(${r},${g},${b},${a})`;
  }

  _parseRgba(str) {
    const m = (str || '').match(/[\d.]+/g);
    if (!m || m.length < 4) return [0, 0, 0, 0];
    return [parseFloat(m[0]), parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])];
  }

  serialize() {
    return {
      enabled: this.enabled,
      paused: this.paused,
      currentDay: this.currentDay,
      elapsed: this.elapsed
    };
  }

  /** 纯校验并构造昼夜恢复草稿，不修改当前运行态。 */
  validateSerialized(data = {}) {
    const errors = [];
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      errors.push({ code: 'invalidTimeState', path: '', message: '昼夜状态必须是对象' });
    } else {
      if (typeof data.enabled !== 'boolean') {
        errors.push({ code: 'invalidTimeEnabled', path: 'enabled', message: '昼夜启用状态必须是布尔值' });
      }
      if (typeof data.paused !== 'boolean') {
        errors.push({ code: 'invalidTimePaused', path: 'paused', message: '昼夜暂停状态必须是布尔值' });
      }
      if (!Number.isInteger(data.currentDay) || data.currentDay < 1) {
        errors.push({ code: 'invalidTimeDay', path: 'currentDay', message: '昼夜日期必须是从 1 开始的整数' });
      }
      const duration = Number.isFinite(this.cycleDuration) && this.cycleDuration > 0
        ? this.cycleDuration
        : 0.001;
      if (!Number.isFinite(data.elapsed) || data.elapsed < 0 || data.elapsed >= duration) {
        errors.push({ code: 'invalidTimeElapsed', path: 'elapsed', message: '昼夜经过时间超出当前周期范围' });
      }
    }
    if (errors.length > 0) return { ok: false, errors };
    return {
      ok: true,
      errors: [],
      draft: {
        enabled: data.enabled,
        paused: data.paused,
        currentDay: data.currentDay,
        elapsed: data.elapsed
      }
    };
  }

  deserialize(data = {}) {
    const prepared = this.validateSerialized(data);
    if (!prepared.ok) return false;
    const before = {
      enabled: this.enabled,
      paused: this.paused,
      currentDay: this.currentDay,
      elapsed: this.elapsed,
      darknessOpacity: this._currentDarknessOpacity,
      tintColor: this._currentTintColor
    };
    try {
      this.enabled = prepared.draft.enabled;
      this.paused = prepared.draft.paused;
      this.currentDay = prepared.draft.currentDay;
      this.elapsed = prepared.draft.elapsed;
      this._update(0);
      return true;
    } catch (_) {
      this.enabled = before.enabled;
      this.paused = before.paused;
      this.currentDay = before.currentDay;
      this.elapsed = before.elapsed;
      this._currentDarknessOpacity = before.darknessOpacity;
      this._currentTintColor = before.tintColor;
      return false;
    }
  }

  /** 渲染时间系统的明暗/色调层（屏幕坐标，可绘制到独立 atmosphere Canvas）。 */
  render(ctx, width, height) {
    if (!this.enabled) return false;
    let rendered = false;

    const darknessOpacity = this.getDarknessOpacity();
    if (darknessOpacity > 0.01) {
      ctx.save();
      ctx.globalAlpha = darknessOpacity;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      rendered = true;
    }

    // 色调与黑暗透明度独立：无黑幕的时间段仍可保留环境色。
    if (this._currentTintColor && this._currentTintColor !== 'rgba(0,0,0,0)') {
      ctx.save();
      ctx.fillStyle = this._currentTintColor;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      rendered = true;
    }
    return rendered;
  }
}

export default TimeSystem;
