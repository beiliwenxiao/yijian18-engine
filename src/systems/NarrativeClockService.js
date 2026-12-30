import { toCalendarDay, describeCalendarDay, resolveHarvestWindow } from './FoodLedgerSystem.js';

/**
 * NarrativeClockService - 叙事农时时钟（模块 21）
 *
 * 规则：
 * 1. 只有显式推进（扎营/过夜休息、剧情/任务 advanceDays、指定耗时日程行动）才推进经济日 day；
 *    现实秒光照流动与自由探索、<100 人小股机动均不跨经济日。
 * 2. 跨 N 日必须逐日循环结算 N 次（onDaySettle 每次落盘新 day 后执行当日粮草/城耗/草料/仓储/资源再生），
 *    不允许「三日后只结一次账」。
 * 3. 入睡时段门：需进入黄昏/夜晚（sleepAllowedPeriods）方可过夜；白天可通过 passToDusk（只推日内时段到黄昏、不推经济日）后入睡。
 */
export class NarrativeClockService {
  constructor({ config = null, getDay, applyDayAndSettle, onFinishDay = null, now = null } = {}) {
    this.config = config || {};
    this.getDay = typeof getDay === 'function' ? getDay : () => 1;
    this.applyDayAndSettle = applyDayAndSettle;
    this.onFinishDay = onFinishDay;
    this.now = typeof now === 'function' ? now : (() => Date.now());
    this.appliedOperations = new Set();
    this._running = false;
  }

  _regrowConfig() {
    return this.config.resourceRegrow || {};
  }

  getCalendarInfo(day = null) {
    const d = Math.max(1, Math.floor(Number(day != null ? day : this.getDay()) || 1));
    const calDay = toCalendarDay(d, this.config);
    const info = describeCalendarDay(calDay, this.config);
    const window = resolveHarvestWindow(calDay, this.config);
    return { day: d, calendarDay: calDay, ...info, harvestWindow: window };
  }

  canSleep(periodName = 'morning') {
    const allowed = this._regrowConfig().sleepAllowedPeriods || ['dusk', 'night', 'lateNight'];
    const p = String(periodName || '');
    return allowed.includes(p)
      ? { ok: true }
      : { ok: false, code: 'tooEarlyToSleep', period: p, message: '天色尚早，精力正旺，无法入睡（可先歇息到黄昏，再行过夜）' };
  }

  async advanceDays({ days = 1, reason = 'advance', operationId = null, targetPeriod = 'morning', allowSameDay = false } = {}) {
    const opKey = operationId != null ? String(operationId) : null;
    if (opKey && this.appliedOperations.has(opKey)) {
      return { ok: true, idempotent: true, operationId: opKey, day: this.getDay() };
    }
    if (this._running) return { ok: false, code: 'timeAdvanceInProgress' };
    const maxDays = Math.max(1, Math.min(3600, Number(this.config.maxAdvanceDays || 720)));
    const count = Math.max(0, Math.min(maxDays, Math.floor(Number(days) || 0)));
    if (count <= 0 && !allowSameDay) return { ok: false, code: 'invalidDays' };

    this._running = true;
    const startDay = Math.max(1, Math.floor(Number(this.getDay()) || 1));
    let current = startDay;
    try {
      for (let i = 0; i < count; i += 1) {
        current += 1;
        await this.applyDayAndSettle(current, { reason, index: i + 1, total: count, operationId: opKey });
      }
      if (count === 0 && allowSameDay) {
        await this.applyDayAndSettle(current, { reason, index: 0, total: 0, operationId: opKey, sameDayOnly: true });
      }
      if (this.onFinishDay) await this.onFinishDay({ fromDay: startDay, toDay: current, reason, targetPeriod, operationId: opKey });
    } finally {
      this._running = false;
    }
    if (opKey) this.appliedOperations.add(opKey);
    if (this.appliedOperations.size > 1000) {
      this.appliedOperations = new Set([...this.appliedOperations].slice(-500));
    }
    return {
      ok: true,
      idempotent: false,
      reason,
      fromDay: startDay,
      day: current,
      daysAdvanced: current - startDay,
      calendar: this.getCalendarInfo(current)
    };
  }

  /** 剧情钥匙：跳到指定收获窗口起点（已在窗口内则保持今天，不重复跨日）。 */
  async advanceToHarvest({ kind = 'autumn', operationId = null } = {}) {
    const info = this.getCalendarInfo();
    const agri = this.config.agriculture || {};
    const dpm = Math.max(1, Number(agri.daysPerMonth || 30));
    const mps = Math.max(1, Number(agri.monthsPerSeason || 3));
    const yearLength = dpm * mps * 4;
    const win = kind === 'spring' ? (agri.springHarvest || { fromDay: 75 }) : (agri.autumnHarvest || { fromDay: 225 });
    const targetCycleDay = Number(win.fromDay || 1);
    const inYear = ((info.calendarDay - 1) % yearLength) + 1;
    if (inYear >= targetCycleDay && inYear <= Number(win.toDay || targetCycleDay)) {
      return { ok: true, alreadyInWindow: true, day: info.day, calendar: info };
    }
    const yearOffset = inYear > targetCycleDay ? 1 : 0;
    const targetCalDay = (Math.floor((info.calendarDay - 1) / yearLength) + yearOffset) * yearLength + targetCycleDay;
    const startCalDay = Number(agri.startCalendarDay || 91);
    const targetStoryDay = targetCalDay - startCalDay + 1;
    const delta = Math.max(0, targetStoryDay - info.day);
    if (delta <= 0) return { ok: true, alreadyInWindow: false, day: info.day, calendar: info };
    return this.advanceDays({ days: delta, reason: `harvest:${kind}`, operationId });
  }

  serialize() {
    return { appliedOperations: [...this.appliedOperations].slice(-500) };
  }

  restore(snapshot = {}) {
    this.appliedOperations = new Set((snapshot?.appliedOperations || []).map(String));
    return { ok: true };
  }
}

export default NarrativeClockService;
