import { describe, it, expect, beforeEach } from 'vitest';
import { BlueprintRuntimeService } from './BlueprintRuntimeService.js';

function makeBlueprints() {
  return {
    blueprints: [
      {
        id: 'blueprint.camp.l1',
        name: 'L1',
        blueprintType: 'camp',
        level: 1,
        requiredResources: [],
        scene: {
          meta: { campAnchor: { x: 0, y: 0 } },
          layers: [{
            id: 'layer',
            objects: [
              { id: 'fire', type: 'ref', kind: 'item', ref: 'item.fire', x: 0, y: 0 },
              { id: 'shelter', type: 'ref', kind: 'item', ref: 'item.shelter', x: 20, y: 0 }
            ]
          }]
        }
      },
      {
        id: 'blueprint.camp.l2',
        name: 'L2',
        blueprintType: 'camp',
        level: 2,
        requiredResources: [],
        scene: {
          meta: { campAnchor: { x: 0, y: 0 } },
          layers: [{
            id: 'layer',
            objects: [
              { id: 'fire', type: 'ref', kind: 'item', ref: 'item.fire', x: 0, y: 0 },
              { id: 'smithy', type: 'ref', kind: 'building', ref: 'building.smithy', x: 40, y: 0 }
            ]
          }]
        }
      }
    ]
  };
}

function createFakeBlackboard() {
  const state = { storyState: {} };
  return {
    state,
    get(key) { return state[key]; },
    set(key, value) { state[key] = value; }
  };
}

function createFakeRuntime() {
  return {
    placements: [],
    spawnedIds: [],
    removedIds: [],
    getPlacements() { return this.placements; },
    upsertProjectionPlacements(incoming = [], { replaceIds = [] } = {}) {
      const changedIds = [];
      const addedIds = [];
      const replacedIds = [];
      const forced = new Set((replaceIds || []).map(String));
      for (const placement of incoming) {
        const index = this.placements.findIndex(item => String(item.id) === String(placement.id));
        if (index < 0) {
          this.placements.push(placement);
          addedIds.push(placement.id);
          changedIds.push(placement.id);
          continue;
        }
        if (!forced.has(String(placement.id)) && JSON.stringify(this.placements[index]) === JSON.stringify(placement)) continue;
        this.placements[index] = placement;
        replacedIds.push(placement.id);
        changedIds.push(placement.id);
      }
      return { ok: true, addedIds, replacedIds, changedIds };
    },
    removeProjectionPlacements(ids = []) {
      const set = new Set((ids || []).map(String));
      const before = this.placements.length;
      this.placements = this.placements.filter(item => !set.has(String(item.id)));
      const removedIds = [...set];
      this.removedIds.push(...removedIds);
      return { ok: true, removedIds, removed: before - this.placements.length };
    },
    async spawn(selector = {}) {
      const ids = selector.placementIds || [];
      this.spawnedIds.push(...ids);
      return { ok: true, counts: { total: ids.length }, errors: [] };
    }
  };
}

describe('BlueprintRuntimeService 运行时按蓝图实例化', () => {
  let service;
  let blackboard;
  let runtime;

  beforeEach(() => {
    blackboard = createFakeBlackboard();
    runtime = createFakeRuntime();
    service = new BlueprintRuntimeService({
      getBlueprints: () => makeBlueprints(),
      getPlacementRuntime: () => runtime,
      getBlackboard: () => blackboard,
      getCurrentSceneId: () => 'S02',
      minSpacing: 42
    });
  });

  it('instantiate：按蓝图锚点投影到实例中心并持久化实例与放置点', async () => {
    const result = await service.instantiate({
      blueprintType: 'camp',
      level: 1,
      instanceId: 'camp:test',
      sceneId: 'S02',
      center: { x: 100, y: 100 }
    });
    expect(result.ok).toBe(true);
    expect(result.placements).toHaveLength(2);
    const fire = result.placements.find(entry => entry.blueprintObjectKey === 'fire');
    expect(fire.x).toBe(100);
    expect(fire.y).toBe(100);
    expect(fire.id).toBe('bp:camp:test:fire');
    expect(runtime.placements.map(entry => entry.id).sort()).toEqual(['bp:camp:test:fire', 'bp:camp:test:shelter']);
    expect(runtime.spawnedIds.sort()).toEqual(['bp:camp:test:fire', 'bp:camp:test:shelter']);
    const persisted = blackboard.get('storyState').blueprintInstances;
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ instanceId: 'camp:test', level: 1, sceneId: 'S02' });
  });

  it('instantiate：锚点被已有 placement 占用时自动挪位并持久化偏移', async () => {
    runtime.placements.push({ id: 'existing', sceneId: 'S02', x: 100, y: 100 });
    const result = await service.instantiate({
      blueprintType: 'camp',
      level: 1,
      instanceId: 'camp:collide',
      sceneId: 'S02',
      center: { x: 100, y: 100 }
    });
    expect(result.ok).toBe(true);
    const fire = result.placements.find(entry => entry.blueprintObjectKey === 'fire');
    expect(Math.hypot(fire.x - 100, fire.y - 100)).toBeGreaterThanOrEqual(42);
    const instance = service.getInstance('camp:collide');
    expect(instance.positionDeltas.fire).toBeDefined();
    // 重建投影（merge）使用持久化后的位置
    const merged = service.mergeInstancePlacementsForScene('S02', []);
    const mergedFire = merged.find(entry => entry.id === 'bp:camp:collide:fire');
    expect(mergedFire.x).toBe(fire.x);
    expect(mergedFire.y).toBe(fire.y);
  });

  it('upgradeInstance：保留未变项、移除消失项、生成新增项', async () => {
    await service.instantiate({
      blueprintType: 'camp',
      level: 1,
      instanceId: 'camp:up',
      sceneId: 'S02',
      center: { x: 200, y: 200 }
    });
    runtime.spawnedIds = [];
    runtime.removedIds = [];
    const upgraded = await service.upgradeInstance({ instanceId: 'camp:up', toLevel: 2 });
    expect(upgraded.ok).toBe(true);
    expect(upgraded.previousLevel).toBe(1);
    expect(upgraded.level).toBe(2);
    expect(upgraded.keptIds).toContain('bp:camp:up:fire');
    expect(upgraded.addedIds).toContain('bp:camp:up:smithy');
    expect(upgraded.removedIds).toContain('bp:camp:up:shelter');
    expect(runtime.removedIds).toContain('bp:camp:up:shelter');
    // 未变的 fire 不重新生成
    expect(runtime.spawnedIds).toContain('bp:camp:up:smithy');
    expect(runtime.spawnedIds).not.toContain('bp:camp:up:fire');
    const ids = runtime.placements.map(entry => entry.id).sort();
    expect(ids).toEqual(['bp:camp:up:fire', 'bp:camp:up:smithy']);
    expect(service.getInstance('camp:up').level).toBe(2);
  });

  it('mergeInstancePlacementsForScene：将活动实例并入场景投影，removeInstance 清理', async () => {
    await service.instantiate({
      blueprintType: 'camp',
      level: 1,
      instanceId: 'camp:merge',
      sceneId: 'S02',
      center: { x: 300, y: 300 }
    });
    const merged = service.mergeInstancePlacementsForScene('S02', [{ id: 'base', sceneId: 'S02', x: 1, y: 1 }]);
    expect(merged.map(entry => entry.id)).toContain('base');
    expect(merged.map(entry => entry.id)).toContain('bp:camp:merge:fire');
    expect(service.mergeInstancePlacementsForScene('S09', [])).toEqual([]);
    const removed = await service.removeInstance({ instanceId: 'camp:merge' });
    expect(removed.ok).toBe(true);
    expect(removed.removedIds).toContain('bp:camp:merge:fire');
    expect(service.getInstance('camp:merge')).toBeNull();
  });
});
