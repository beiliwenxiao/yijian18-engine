/**
 * FogOfWarSystem.save.test.js
 * FogOfWarSystem 存档往返、SnapshotManager provider 透传、切区恢复、旧档默认全探索
 * 以及 CandidateRuleValidator 对 system.fogOfWar 的可选校验。
 */

import { describe, it, expect, vi } from 'vitest';
import { FogOfWarSystem } from './FogOfWarSystem.js';
import { SnapshotManager } from '../../core/snapshot/SnapshotManager.js';
import { CandidateRuleValidator } from '../../core/validation/CandidateRuleValidator.js';
import { ValidationCode } from '../../core/validation/ValidationError.js';

const BOUNDS_R1 = { left: 0, top: 0, right: 1280, bottom: 768 };

describe('FogOfWarSystem 存档与旧档兼容', () => {
  it('新游戏默认未探索；旧档 restoreState(null) 默认全探索且不补发探索事件', () => {
    const onEvent = vi.fn();
    const freshSys = new FogOfWarSystem({
      projectConfig: {
        enabled: true,
        mode: 'tactical',
        exploreAreas: [{ id: 'valley', x: 960, y: 352, radius: 100 }]
      },
      onEvent
    });
    freshSys.activateRegion('r1', BOUNDS_R1);
    expect(freshSys.isExplored(640, 352)).toBe(false);
    expect(onEvent).not.toHaveBeenCalled();

    const legacySys = new FogOfWarSystem({
      projectConfig: {
        enabled: true,
        mode: 'tactical',
        exploreAreas: [{ id: 'valley', x: 960, y: 352, radius: 100 }]
      },
      onEvent
    });
    // 模拟读档但旧档没有 fogOfWar 段
    legacySys.restoreState(null);
    legacySys.activateRegion('r1', BOUNDS_R1);
    expect(legacySys.isExplored(640, 352)).toBe(true);
    expect(legacySys.isExplored(1200, 700)).toBe(true);
    expect(legacySys.completedAreaIds.size).toBe(0);
    expect(legacySys.serializeState().completedAreaIds).toEqual([]);
    // 旧档全亮恢复后即使有临时视野更新，也绝不补发命名区域首次探索事件
    legacySys.registerViewerProvider(() => [{ x: 960, y: 352, radius: 200 }]);
    legacySys.recomputeNow({ snap: true, emitEvents: true });
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('探索状态序列化 JSON 往返后恢复一致，且不补发已完成区域事件', () => {
    const onEvent = vi.fn();
    const sys = new FogOfWarSystem({
      projectConfig: {
        enabled: true,
        mode: 'tactical',
        exploreAreas: [{ id: 'valley', x: 960, y: 352, radius: 100 }]
      },
      onEvent
    });
    sys.activateRegion('r1', BOUNDS_R1);

    const home = { x: 224, y: 352 };
    sys.registerViewerProvider(() => [{ x: home.x, y: home.y, radius: 150 }]);
    sys.recomputeNow({ snap: true, emitEvents: true });

    // 探索命名区域触发一次事件
    home.x = 896;
    home.y = 352;
    sys.update(0.2);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenLastCalledWith('fogOfWar.areaFirstExplored', {
      regionId: 'r1',
      areaId: 'valley',
      x: 960,
      y: 352
    });

    // 继续深入不重复触发
    home.x = 920;
    sys.update(0.2);
    expect(onEvent).toHaveBeenCalledTimes(1);

    const saved = JSON.parse(JSON.stringify(sys.serializeState()));
    expect(saved.version).toBe(1);
    expect(saved.regions.r1.encoding).toBe('rle-u16le-b64');
    expect(saved.completedAreaIds).toContain('valley');

    // 路径 A：先 restoreState 再 activateRegion
    const nextA = new FogOfWarSystem({ projectConfig: { enabled: true, mode: 'tactical', exploreAreas: sys.config.exploreAreas } });
    nextA.restoreState(saved);
    nextA.activateRegion('r1', BOUNDS_R1);
    expect(nextA.isExplored(896, 352)).toBe(true);
    expect(nextA.isExplored(1248, 700)).toBe(false);
    expect(nextA.completedAreaIds.has('valley')).toBe(true);

    // 路径 B：先 activateRegion 再 restoreState
    const nextB = new FogOfWarSystem({ projectConfig: { enabled: true, mode: 'tactical' } });
    nextB.activateRegion('r1', BOUNDS_R1);
    nextB.restoreState(saved);
    expect(nextB.isExplored(896, 352)).toBe(true);
    expect(nextB.isExplored(1248, 700)).toBe(false);
    expect(nextB.completedAreaIds.has('valley')).toBe(true);
  });

  it('切离 region 再切回保留探索掩码，且非激活 region 存档不丢失', () => {
    const sys = new FogOfWarSystem({ projectConfig: { enabled: true, mode: 'tactical' } });
    const home = { x: 224, y: 352 };
    sys.activateRegion('r1', BOUNDS_R1);
    sys.registerViewerProvider(() => [{ x: home.x, y: home.y, radius: 120 }]);
    sys.recomputeNow();

    // 切到全新 region 前先把视野源落点移走（模拟跨入新区落点不同），避免新区初始点亮把旧坐标立即盖亮
    home.x = 1200;
    sys.activateRegion('r2', BOUNDS_R1);
    sys.recomputeNow({ snap: true, emitEvents: false });
    expect(sys.isExplored(224, 352)).toBe(false); // r2 上未走过 (224,352)
    expect(sys.isExplored(1200, 352)).toBe(true);
    const s1 = sys.serializeState();
    expect(s1.regions.r1).toBeDefined();
    expect(s1.regions.r2).toBeDefined();

    sys.activateRegion('r1', BOUNDS_R1);
    expect(sys.isExplored(224, 352)).toBe(true); // 切回 r1 保留旧探索掩码
    expect(sys.isExplored(800, 700)).toBe(false);
  });

  it('网格尺寸不一致或数据损坏时安全降级为全探索而不抛错', () => {
    const sys = new FogOfWarSystem({ projectConfig: { enabled: true, mode: 'tactical' } });
    sys.restoreState({
      version: 1,
      regions: {
        r1: {
          originX: 0, originY: 0, cellSize: 32, cols: 999, rows: 999,
          encoding: 'rle-u16le-b64',
          data: 'AAAA'
        }
      }
    });
    expect(() => sys.activateRegion('r1', BOUNDS_R1)).not.toThrow();
    expect(sys.isExplored(640, 352)).toBe(true);

    // 不支持版本号也走安全降级，绝不阻断读档
    sys.restoreState({ version: 999, regions: {} });
    expect(sys.serializeState().version).toBe(1);
  });

  it('通过真实 SnapshotManager 注册 provider 完成 JSON 往返恢复（验证无白名单丢字段）', () => {
    const fog1 = new FogOfWarSystem({ projectConfig: { enabled: true, mode: 'tactical' } });
    fog1.activateRegion('r1', BOUNDS_R1);
    fog1.registerViewerProvider(() => [{ x: 288, y: 288, radius: 100 }]);
    fog1.recomputeNow();

    const sm1 = new SnapshotManager();
    sm1.register('fogOfWar', fog1.asSnapshotProvider());
    const captured = sm1.capture({ label: 'fog-test' });
    expect(captured.ok).toBe(true);
    expect(captured.snapshot.data.fogOfWar).toBeDefined();

    // 模拟真实落盘 JSON.stringify → 文件读取 JSON.parse
    const diskSnapshot = JSON.parse(JSON.stringify(captured.snapshot));

    // 新实例：旧式缺段分支（data.fogOfWar 缺失）应由场景读档入口显式传 null
    const fogLegacy = new FogOfWarSystem({ projectConfig: { enabled: true, mode: 'tactical' } });
    const smLegacy = new SnapshotManager();
    smLegacy.register('fogOfWar', fogLegacy.asSnapshotProvider());
    fogLegacy.restoreState(diskSnapshot.data.fogOfWar ?? null); // 此处 diskSnapshot 有该段，走正常恢复
    fogLegacy.activateRegion('r1', BOUNDS_R1);
    expect(fogLegacy.isExplored(288, 288)).toBe(true);
    expect(fogLegacy.isExplored(1200, 700)).toBe(false);

    // 新实例：由 SnapshotManager.restore 驱动恢复（先注册并激活场景前完成 restore）
    const fog2 = new FogOfWarSystem({ projectConfig: { enabled: true, mode: 'tactical' } });
    const sm2 = new SnapshotManager();
    sm2.register('fogOfWar', fog2.asSnapshotProvider());
    const result = sm2.restore(diskSnapshot);
    expect(result.ok).toBe(true);
    fog2.activateRegion('r1', BOUNDS_R1);
    expect(fog2.isExplored(288, 288)).toBe(true);
    expect(fog2.isExplored(1200, 700)).toBe(false);

    // 旧档 snapshot.data 中无 fogOfWar 段时 SnapshotManager 跳过该 provider，调用方补传 null 走默认全探索
    delete diskSnapshot.data.fogOfWar;
    expect(sm2.validate(diskSnapshot).ok).toBe(true); // required:false 不强制存在
  });
});

describe('CandidateRuleValidator 对 system.fogOfWar 的可选校验', () => {
  const validator = new CandidateRuleValidator({ contentValidator: {} });
  const run = candidate => validator.validateBusinessRules(candidate);
  const fogErrors = candidate => run(candidate).filter(error => String(error.path).startsWith('system.fogOfWar'));

  it('未配置 fogOfWar 的候选完全跳过且零报错', () => {
    expect(run({})).toHaveLength(0);
    expect(fogErrors({ system: { weather: { default: 'clear', transitionSpeed: 1 } } })).toHaveLength(0);
  });

  it('合法最小配置与部分覆盖字段通过校验', () => {
    expect(fogErrors({
      system: {
        fogOfWar: {
          enabled: true,
          mode: 'tactical',
          local: { playerRadius: 500 },
          strategic: { intelFreshSeconds: 30, intelStaleSeconds: 120 },
          exploreAreas: [{ id: 'area_a', x: 100, y: 200, radius: 80 }]
        }
      }
    })).toHaveLength(0);
  });

  it('非法 mode、cellSize、透明度、半径与探索区域参数报对应错误码', () => {
    const errors = fogErrors({
      system: {
        fogOfWar: {
          mode: 'black',
          cellSize: 4,
          local: { exploredAlpha: 1.5, playerRadius: -10 },
          exploreAreas: [
            { id: 'dup', x: 10, y: 20, radius: 0 },
            { id: 'dup', x: 30, y: 40, radius: 50 },
            { id: '', x: 10, y: 20, radius: 50 }
          ]
        }
      }
    });
    const byPath = (suffix, code) => errors.some(e => e.path.endsWith(suffix) && e.code === code);
    expect(byPath('system.fogOfWar.mode', ValidationCode.OUT_OF_RANGE)).toBe(true);
    expect(byPath('system.fogOfWar.cellSize', ValidationCode.OUT_OF_RANGE)).toBe(true);
    expect(byPath('system.fogOfWar.local.exploredAlpha', ValidationCode.OUT_OF_RANGE)).toBe(true);
    expect(byPath('system.fogOfWar.local.playerRadius', ValidationCode.OUT_OF_RANGE)).toBe(true);
    expect(byPath('exploreAreas[0].radius', ValidationCode.OUT_OF_RANGE)).toBe(true);
    expect(errors.some(e => e.code === ValidationCode.DUPLICATE_ID)).toBe(true);
    expect(byPath('exploreAreas[2].id', ValidationCode.MISSING_FIELD)).toBe(true);
  });

  it('战略情报保鲜期大于寿命期时提示配置错误', () => {
    const errors = fogErrors({
      system: { fogOfWar: { strategic: { intelFreshSeconds: 300, intelStaleSeconds: 60 } } }
    });
    expect(errors.some(e => e.path === 'system.fogOfWar.strategic.intelFreshSeconds' && e.code === ValidationCode.OUT_OF_RANGE)).toBe(true);
  });
});
