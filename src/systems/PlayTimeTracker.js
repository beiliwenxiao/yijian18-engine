/**
 * PlayTimeTracker - 真实游玩时长累计与格式化（纯逻辑、可测）
 *
 * 口径：
 * - 使用单调墙钟（performance.now）统计「实际游玩经过的真实秒数」，而非游戏内历法日、也不受 deltaTime 缩放/暂停（timeSystem.paused）影响；
 * - 场景暂停菜单（isPaused）、浏览器切后台（document.hidden）、单帧间隔过大（切后台/系统休眠/读档加载 > maxFrameDeltaSeconds）均不累计；
 * - 读档恢复时调用 setSeconds 重置累计值并清空时间基准，避免把「退出游戏到重新读档之间」的现实墙钟间隔误算进去。
 */

function toFiniteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 格式化为「X小时Y分钟Z秒」（不带前导零，整数秒向下取整）。 */
export function formatPlayTimeDuration(seconds = 0) {
  const total = Math.max(0, Math.floor(toFiniteNumber(seconds, 0)));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}小时${m}分钟${s}秒`;
}

/** 格式化为存档卡片/提示文案「游戏时间：X小时Y分钟Z秒」。 */
export function formatPlayTimeLabel(seconds = 0) {
  return `游戏时间：${formatPlayTimeDuration(seconds)}`;
}

export class PlayTimeTracker {
  constructor({ initialSeconds = 0, now = null, maxFrameDeltaSeconds = 1 } = {}) {
    this.maxFrameDeltaSeconds = Math.max(0.05, toFiniteNumber(maxFrameDeltaSeconds, 1));
    this._now = typeof now === 'function'
      ? now
      : () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
    this._secondsFloat = Math.max(0, toFiniteNumber(initialSeconds, 0));
    this._lastMs = null;
  }

  getSeconds() {
    return Math.max(0, Math.floor(this._secondsFloat));
  }

  getPreciseSeconds() {
    return Math.max(0, this._secondsFloat);
  }

  /** 恢复/设定累计秒数（读档或回滚快照恢复时调用），重置帧基准防止跨时段跳变累加。 */
  setSeconds(seconds = 0) {
    this._secondsFloat = Math.max(0, toFiniteNumber(seconds, 0));
    this._lastMs = null;
    return this.getSeconds();
  }

  /**
   * 每帧调用（仅场景活跃且未游戏暂停时）：
   * 首帧只建立基准；暂停/切后台或间隔异常（> maxFrameDeltaSeconds）只更新基准不累计时长。
   */
  tick({ isPaused = false, hidden = false } = {}) {
    const t = this._now();
    if (this._lastMs == null) {
      this._lastMs = t;
      return this.getSeconds();
    }
    const rawDt = (t - this._lastMs) / 1000;
    this._lastMs = t;
    if (!isPaused && !hidden && rawDt > 0 && rawDt <= this.maxFrameDeltaSeconds) {
      this._secondsFloat += rawDt;
    }
    return this.getSeconds();
  }
}

export default PlayTimeTracker;
