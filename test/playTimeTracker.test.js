import { describe, it, expect } from 'vitest';
import { PlayTimeTracker, formatPlayTimeDuration, formatPlayTimeLabel } from '../src/systems/PlayTimeTracker.js';

describe('PlayTimeTracker 真实游玩时长累计与格式化', () => {
  it('格式化：游戏时间：xx小时xx分钟xx秒', () => {
    expect(formatPlayTimeDuration(0)).toBe('0小时0分钟0秒');
    expect(formatPlayTimeDuration(65)).toBe('0小时1分钟5秒');
    expect(formatPlayTimeDuration(3661)).toBe('1小时1分钟1秒');
    expect(formatPlayTimeDuration(359999.9)).toBe('99小时59分钟59秒');
    expect(formatPlayTimeLabel(7325)).toBe('游戏时间：2小时2分钟5秒');
    expect(formatPlayTimeLabel(-10)).toBe('游戏时间：0小时0分钟0秒');
  });

  it('按单调墙钟真实经过秒数累加，不受游戏内 deltaTime 缩放影响', () => {
    let ms = 1000;
    const tracker = new PlayTimeTracker({ initialSeconds: 10, now: () => ms });
    tracker.tick(); // 首帧建基准
    ms += 500; // +0.5s（不到整数秒向下取整 10）
    expect(tracker.tick()).toBe(10);
    ms += 600; // 累计 +1.1s → 11 秒
    expect(tracker.tick()).toBe(11);
    expect(tracker.getPreciseSeconds()).toBeCloseTo(11.1, 5);
  });

  it('菜单暂停、切后台、异常大间隔（休眠/读档加载）均不累计；切回后从当前时刻继续计', () => {
    let ms = 0;
    const tracker = new PlayTimeTracker({ initialSeconds: 100, now: () => ms });
    tracker.tick();

    ms += 10000; // 暂停菜单停留 10 秒
    tracker.tick({ isPaused: true });
    expect(tracker.getSeconds()).toBe(100);

    ms += 20000; // 切后台 20 秒
    tracker.tick({ hidden: true });
    expect(tracker.getSeconds()).toBe(100);

    ms += 3600000; // 电脑休眠 1 小时（单帧间隔 > 1s 上限，丢弃）
    tracker.tick();
    expect(tracker.getSeconds()).toBe(100);

    ms += 800; // 正常游玩 0.8 秒
    expect(tracker.tick()).toBe(100);
    ms += 500;
    expect(tracker.tick()).toBe(101);
  });

  it('读档恢复 setSeconds 重置累计值并清空基准：不把退出存档到读档之间的墙钟间隔算进去', () => {
    let ms = 1000;
    const tracker = new PlayTimeTracker({ initialSeconds: 50, now: () => ms });
    tracker.tick();
    for (let i = 0; i < 4; i += 1) {
      ms += 500; // 正常 0.5s 帧间隔（<= maxFrameDeltaSeconds=1s）累计 2 秒
      tracker.tick();
    }
    expect(tracker.getSeconds()).toBe(52);

    ms += 3600 * 1000; // 现实中过了 1 小时才读档
    expect(tracker.setSeconds(725)).toBe(725);
    // setSeconds 后首次 tick 只建基准（即便这一刻已经过了很久也不累加）
    ms += 50000;
    expect(tracker.tick()).toBe(725);
    ms += 900; // 正常 0.9s 帧间隔（<= 1s 上限）累计 1.8 秒
    tracker.tick();
    ms += 900;
    expect(tracker.tick()).toBe(726);
  });
});
