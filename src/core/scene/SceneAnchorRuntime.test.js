import { describe, it, expect, beforeEach } from 'vitest';
import { SceneAnchorRuntime } from './SceneAnchorRuntime.js';
import { EntityFactory } from '../../ecs/EntityFactory.js';
import { SceneEntityStore } from './SceneEntityStore.js';

/** 投影后的锚点对象（projector 会注入 sceneId 等元数据） */
function anchorOf(anchorId, x, y, { kind = 'city', sceneId = 'S09', name = '' } = {}) {
  return { id: `obj.${anchorId}`, anchorId, kind, name: name || anchorId, type: 'anchor', x, y, sceneId };
}

describe('SceneAnchorRuntime（场景锚点实体同步，map-scene-mapping-design.md §5-①）', () => {
  let factory;
  let store;
  let runtime;

  beforeEach(() => {
    factory = new EntityFactory();
    store = new SceneEntityStore();
    runtime = new SceneAnchorRuntime({ entityFactory: factory, entityStore: store });
  });

  it('syncAnchors 新增创建隐形实体：id=anchorId、noRender、位置为世界坐标', () => {
    const result = runtime.syncAnchors([anchorOf('anchor.s09.city', 320, 480)]);

    expect(result).toEqual({ added: 1, updated: 0, removed: 0 });
    const entity = store.getById('anchor.s09.city');
    expect(entity).toBeTruthy();
    expect(entity.type).toBe('sceneAnchor');
    expect(entity.noRender).toBe(true);
    expect(entity.anchorKind).toBe('city');
    expect(entity.getComponent('transform').position).toMatchObject({ x: 320, y: 480 });
  });

  it('重复 sync 幂等：同 id 更新位置（added 不累计），移位后坐标跟随', () => {
    runtime.syncAnchors([anchorOf('anchor.a', 100, 200)]);
    const result = runtime.syncAnchors([anchorOf('anchor.a', 150, 260)]);

    expect(result).toEqual({ added: 0, updated: 1, removed: 0 });
    expect(store.getById('anchor.a').getComponent('transform').position).toMatchObject({ x: 150, y: 260 });
    // 实体仓库不产生重复项
    expect(store.all.filter(entity => entity.id === 'anchor.a')).toHaveLength(1);
  });

  it('集合里消失的锚点被移除；chunk 卸载 clearScene 清空该场景', () => {
    runtime.syncAnchors([anchorOf('anchor.a', 1, 1), anchorOf('anchor.b', 2, 2)]);
    runtime.syncAnchors([anchorOf('anchor.a', 1, 1)]);

    expect(store.getById('anchor.b')).toBeNull();
    expect(store.getById('anchor.a')).toBeTruthy();

    const removed = runtime.clearScene('S09');
    expect(removed).toBe(1);
    expect(store.getById('anchor.a')).toBeNull();
    expect(runtime.getAnchors()).toEqual([]);
  });

  it('跨场景分组：不同 sceneId 各自 diff，互不干扰', () => {
    const s09 = anchorOf('anchor.s09.city', 10, 10, { sceneId: 'S09' });
    const s03 = anchorOf('anchor.s03.city', 20, 20, { sceneId: 'S03' });
    runtime.syncAnchors([s09, s03]);
    // 全量集合语义（真实调用方 flatMap 所有已加载 chunk）：S03 锚点移位不影响 S09
    runtime.syncAnchors([s09, anchorOf('anchor.s03.city', 22, 22, { sceneId: 'S03' })]);

    expect(runtime.getAnchorsByScene('S09').map(entity => entity.id)).toEqual(['anchor.s09.city']);
    expect(runtime.getAnchorsByScene('S03').map(entity => entity.id)).toEqual(['anchor.s03.city']);
    expect(runtime.getAnchor('anchor.s09.city').anchorSceneId).toBe('S09');
    expect(runtime.getAnchor('anchor.s03.city').getComponent('transform').position).toMatchObject({ x: 22, y: 22 });

    // 清掉 S09 不影响 S03
    runtime.clearScene('S09');
    expect(runtime.getAnchor('anchor.s03.city')).toBeTruthy();
    expect(runtime.getAnchor('anchor.s09.city')).toBeNull();
  });

  it('集合缺失整个场景时清掉该场景全部锚点（chunk 卸载语义）', () => {
    runtime.syncAnchors([
      anchorOf('anchor.a', 1, 1, { sceneId: 'S09' }),
      anchorOf('anchor.b', 2, 2, { sceneId: 'S03' })
    ]);
    // S09 chunk 已卸载：下次全量集合只有 S03
    const result = runtime.syncAnchors([anchorOf('anchor.b', 2, 2, { sceneId: 'S03' })]);
    expect(result).toEqual({ added: 0, updated: 0, removed: 1 });
    expect(store.getById('anchor.a')).toBeNull();
    expect(store.getById('anchor.b')).toBeTruthy();
  });

  it('缺 anchorId 的锚点被跳过，不产生实体', () => {
    const result = runtime.syncAnchors([{ type: 'anchor', x: 5, y: 5, sceneId: 'S09' }, { anchorId: '', x: 6, y: 6 }]);
    expect(result).toEqual({ added: 0, updated: 0, removed: 0 });
    expect(store.all).toHaveLength(0);
  });

  it('dispose 清空全部场景锚点', () => {
    runtime.syncAnchors([
      anchorOf('anchor.a', 1, 1, { sceneId: 'S09' }),
      anchorOf('anchor.b', 2, 2, { sceneId: 'S03' })
    ]);
    runtime.dispose();
    expect(store.all).toHaveLength(0);
    expect(runtime.getAnchors()).toEqual([]);
  });
});
