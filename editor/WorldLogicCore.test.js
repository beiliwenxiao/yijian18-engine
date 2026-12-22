/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, expect, it, vi } from 'vitest';
import { WorldLogicDocument } from './WorldLogicDocument.js';
import {
  createGridLogicViewTransform,
  createPlaneLogicViewTransform,
  fitPlaneLogicViewTransform
} from './WorldLogicViewTransform.js';
import {
  connectRoadCells,
  deleteRoadEdge,
  deriveRoadEdges,
  deriveRoadEdgesForCell,
  setCellPoi,
  setCellRoad
} from './WorldMapRoadNetwork.js';
import {
  commitWorldLogicSave,
  prepareWorldLogicSave,
  reconcileWorldLogicWithScenes
} from './WorldLogicSaveService.js';

function makeLogic() {
  return {
    nodes: [
      { id: 'n.a', kind: 'city', name: '甲城', position: { x: 100, y: 100 }, ownerFactionId: 'yellow_turban' },
      { id: 'n.b', kind: 'bridge', name: '桥', position: { x: 800, y: 100 }, ownerFactionId: 'han_government' },
      { id: 'n.c', kind: 'city', name: '丙城', position: { x: 1500, y: 100 }, ownerFactionId: 'yellow_turban' }
    ],
    edges: [
      { id: 'e.ab', from: 'n.a', to: 'n.b', mode: 'road', cost: 2 },
      { id: 'e.bc', from: 'n.b', to: 'n.c', mode: 'bridge', weight: 3, crossingNodeId: 'n.b' }
    ]
  };
}

describe('WorldLogicDocument · 无 DOM 数据层', () => {
  it('拖节点/改边/改条件写回并触发 onChange 变更描述', () => {
    const changes = [];
    const doc = new WorldLogicDocument({
      logic: makeLogic(),
      factions: ['han_government', 'yellow_turban'],
      moverFactionId: 'yellow_turban',
      onChange: (logic, change) => changes.push(change)
    });
    expect(doc.isDirty()).toBe(false);

    expect(doc.moveNode('n.a', { x: 240, y: 360 })).toBe(true);
    expect(doc.getLogic().nodes.find(node => node.id === 'n.a').position).toEqual({ x: 240, y: 360 });
    expect(doc.isDirty()).toBe(true);
    expect(changes[0]).toMatchObject({ type: 'node:moved', nodeId: 'n.a' });

    doc.updateEdge('e.bc', { cost: 9 });
    let edge = doc.getLogic().edges.find(item => item.id === 'e.bc');
    expect(edge.cost).toBe(9);
    expect(edge.weight).toBeUndefined();

    doc.updateEdgeConditions('e.bc', { blockedUntilDay: 6 });
    edge = doc.getLogic().edges.find(item => item.id === 'e.bc');
    expect(edge.crossingNodeId).toBeUndefined();
    expect(edge.conditions).toMatchObject({ crossingNodeId: 'n.b', blockedUntilDay: 6 });
  });

  it('新建/删除节点与边：id 冲突拒绝、删节点级联删边', () => {
    const doc = new WorldLogicDocument({ logic: makeLogic() });
    expect(doc.addNode({ id: 'node.camp.1', kind: 'camp', name: '营', position: { x: 400, y: 400 } }).ok).toBe(true);
    expect(doc.addNode({ id: 'node.camp.1', kind: 'camp', position: { x: 0, y: 0 } }).code).toBe('duplicateNodeId');

    const added = doc.addEdge({ fromId: 'n.a', toId: 'node.camp.1' });
    expect(added.ok).toBe(true);
    expect(doc.getLogic().edges.find(item => item.id === added.id).cost).toBe(424);

    const removed = doc.removeNode('node.camp.1');
    expect(removed.removedEdges).toContain(added.id);
    expect(doc.getLogic().edges.some(item => item.id === added.id)).toBe(false);
  });

  it('previewRoute 只读求路并给出不可达原因', () => {
    const doc = new WorldLogicDocument({
      logic: makeLogic(),
      factions: ['han_government', 'yellow_turban'],
      moverFactionId: 'yellow_turban'
    });
    expect(doc.previewRoute('n.a', 'n.c')).toMatchObject({ ok: false, code: 'passBlocked' });
    const logic = makeLogic();
    logic.nodes.push({ id: 'n.d', kind: 'city', name: '孤城', position: { x: 100, y: 500 } });
    logic.edges.push({
      id: 'e.da', from: 'n.d', to: 'n.a', mode: 'mountainPath', cost: 1,
      conditions: { terrainBlocked: true }
    });
    const doc2 = new WorldLogicDocument({ logic });
    expect(doc2.previewRoute('n.d', 'n.a')).toMatchObject({ ok: false, code: 'terrainBlocked' });
  });

  it('差异采纳写人工层并刷新差异；单类全部采纳可用', () => {
    const doc = new WorldLogicDocument({
      logic: makeLogic(),
      autoLayer: {
        revision: 3,
        nodes: [{ id: 'ferry.c', kind: 'ferry', name: '丙渡', position: { x: 1500, y: 100 } }],
        edges: []
      }
    });
    expect(doc.getDiff().categories.autoOnly.some(entry => entry.key === 'node:auto:ferry.c')).toBe(true);
    const result = doc.adoptDiffEntry('node:auto:ferry.c');
    expect(result.ok).toBe(true);
    expect(doc.getLogic().nodes.find(node => node.id === 'ferry.c')).toMatchObject({
      source: 'manual',
      autoRevision: 3
    });

    const provider = vi.fn(() => ({ revision: 5, nodes: [], edges: [] }));
    const doc2 = new WorldLogicDocument({
      logic: makeLogic(),
      autoLayer: { revision: 1, nodes: [], edges: [] },
      autoLayerProvider: provider
    });
    doc2.rebuildAutoLayer();
    expect(provider).toHaveBeenCalledTimes(1);
    expect(doc2.getDiff().autoRevision).toBe(5);
  });

  it('setLogic 重置脏标记并保留扩展字段', () => {
    const doc = new WorldLogicDocument({ logic: makeLogic() });
    doc.moveNode('n.a', { x: 1, y: 2 });
    expect(doc.isDirty()).toBe(true);
    const next = makeLogic();
    next.nodes[1].source = 'auto';
    next.nodes[1].autoRevision = 4;
    doc.setLogic(next);
    expect(doc.isDirty()).toBe(false);
    expect(doc.getLogic().nodes.find(node => node.id === 'n.b')).toMatchObject({ source: 'auto', autoRevision: 4 });
  });
});

describe('WorldLogicViewTransform · 世界坐标与像素互转', () => {
  const region = { chunkWidth: 1280, chunkHeight: 720, cols: 2, rows: 1 };

  it('grid 变换按缩略图网格投影，标签/间隙/越界返回 null', () => {
    const transform = createGridLogicViewTransform({
      region,
      metrics: { thumbW: 256, thumbH: 144, labelH: 20, gap: 2 }
    });
    expect(transform.worldToPixel({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(transform.worldToPixel({ x: 1920, y: 360 })).toEqual({ x: 386, y: 72 });
    expect(transform.pixelToWorld(386, 72)).toEqual({ x: 1920, y: 360 });
    expect(transform.pixelToWorld(257, 10)).toBeNull();
    expect(transform.worldToPixel({ x: -1, y: 0 })).toBeNull();
    expect(transform.worldToPixel({ x: 2561, y: 0 })).toBeNull();
  });

  it('grid 变换尊重 labelH/gap 为 0（不再回退成默认 20/2）', () => {
    const transform = createGridLogicViewTransform({
      region: { chunkWidth: 1280, chunkHeight: 720, cols: 1, rows: 1 },
      metrics: { thumbW: 128, thumbH: 72, labelH: 0, gap: 0 }
    });
    expect(transform.worldToPixel({ x: 640, y: 360 })).toEqual({ x: 64, y: 36 });
    expect(transform.pixelToWorld(64, 36)).toEqual({ x: 640, y: 360 });
  });

  it('plane 变换缩放平移互逆；fit 把包围盒适配视口居中', () => {
    const plane = createPlaneLogicViewTransform({ scale: 0.5, offsetX: 10, offsetY: 20 });
    expect(plane.worldToPixel({ x: 100, y: 200 })).toEqual({ x: 60, y: 120 });
    expect(plane.pixelToWorld(60, 120)).toEqual({ x: 100, y: 200 });

    const fit = fitPlaneLogicViewTransform({
      worldBounds: { minX: 0, minY: 0, maxX: 2560, maxY: 720 },
      viewport: { width: 1000, height: 600 },
      padding: 0
    });
    expect(fit.scale).toBeCloseTo(0.390625);
    expect(fit.worldToPixel({ x: 0, y: 0 })).toEqual({ x: 0, y: 159.375 });
    expect(fit.worldToPixel({ x: 1280, y: 360 })).toEqual({ x: 500, y: 300 });
  });
});

describe('WorldMapRoadNetwork · Region 路网 CRUD', () => {
  function makeRegion() {
    return {
      id: 'region.test',
      mapType: 'terrainGrid',
      cols: 2,
      rows: 2,
      grid: [
        [{ terrain: 'plain', road: true }, { terrain: 'forest', road: true }],
        [{ terrain: 'plain' }, { terrain: 'forest', road: true }]
      ]
    };
  }

  it('连线校验正交相邻 / 道路格 / 重复', () => {
    const region = makeRegion();
    expect(connectRoadCells(region, [0, 0], [1, 1]).code).toBe('notAdjacent');
    expect(connectRoadCells(region, [0, 0], [1, 0]).code).toBe('notRoadCell');
    expect(connectRoadCells(region, [0, 0], [0, 1]).ok).toBe(true);
    expect(connectRoadCells(region, [0, 0], [0, 1]).code).toBe('duplicate');
    expect(region.roadEdges).toEqual([[[0, 0], [0, 1]]]);
  });

  it('补全只补缺不删除既有边；按索引删除', () => {
    const region = makeRegion();
    region.roadEdges = [[[0, 0], [1, 1]]];
    expect(deriveRoadEdges(region)).toBe(2);
    expect(region.roadEdges).toHaveLength(3);
    expect(deriveRoadEdges(region)).toBe(0);
    expect(deriveRoadEdgesForCell(region, 0, 1)).toBe(0);

    expect(deleteRoadEdge(region, 0)).toBe(true);
    expect(region.roadEdges).toHaveLength(2);
    expect(deleteRoadEdge(region, 9)).toBe(false);
  });

  it('格道路标记与 POI 写入校验；sceneGrid 不支持', () => {
    const region = makeRegion();
    expect(setCellRoad(region, 1, 0, true)).toEqual({ ok: true, changed: true });
    expect(region.grid[1][0].road).toBe(true);
    expect(setCellRoad(region, 1, 0, true)).toEqual({ ok: true, changed: false });

    expect(setCellPoi(region, 0, 0, 'ferry')).toEqual({ ok: true, changed: true });
    expect(region.grid[0][0].poi).toBe('ferry');
    expect(setCellPoi(region, 0, 0, '').changed).toBe(true);
    expect(region.grid[0][0].poi).toBeUndefined();
    expect(setCellPoi(region, 0, 0, 'bridge').code).toBe('invalidPoi');

    const sceneGridRegion = { ...makeRegion(), mapType: 'sceneGrid' };
    expect(setCellRoad(sceneGridRegion, 0, 0, true).code).toBe('sceneGridUnsupported');
  });
});

describe('WorldLogicSaveService · 对账 / 校验 / 提交', () => {
  function makeLogicForSave() {
    return {
      nodes: [{
        id: 'n.a', kind: 'city', name: '甲城',
        position: { x: 100, y: 100 },
        ref: { sceneId: 'S01', anchorId: 'a1' }
      }],
      edges: []
    };
  }

  it('场景锚点存在时以锚点为准回写节点并刷新基线', () => {
    const worldIndex = { getOffset: () => ({ x: 0, y: 0 }) };
    const sceneDataById = new Map([['S01', {
      layers: [{ objects: [{ type: 'anchor', anchorId: 'a1', x: 300, y: 400 }] }]
    }]]);
    const result = reconcileWorldLogicWithScenes({
      logic: makeLogicForSave(),
      worldIndex,
      sceneDataById
    });
    expect(result.conflicts).toEqual([]);
    expect(result.reconciliation.nodeWrites).toHaveLength(1);
    expect(result.logic.nodes[0].position).toEqual({ x: 300, y: 400 });
    expect(result.logic.syncBaselines).toEqual({ 'n.a': { x: 300, y: 400 } });

    const empty = reconcileWorldLogicWithScenes({
      logic: makeLogicForSave(),
      worldIndex,
      sceneDataById: new Map()
    });
    expect(empty.reconciliation).toBeNull();
    expect(empty.logic.syncBaselines).toBeUndefined();
  });

  it('结构非法时校验失败并返回 errors', () => {
    const prepared = prepareWorldLogicSave({
      logic: { nodes: [], edges: [{ id: 'e1', from: 'missing', to: 'x', mode: 'road', cost: 1 }] }
    });
    expect(prepared.ok).toBe(false);
    expect(prepared.code).toBe('invalidWorldLogic');
    expect(prepared.errors.length).toBeGreaterThan(0);
  });

  it('提交按 worldMap → worldLogic 顺序 patch 后 save', async () => {
    const patches = [];
    const canonicalSession = {
      patch: (path, value) => patches.push({ path, value }),
      save: async () => ({ ok: true, committed: true })
    };
    const worldMap = { entrySceneId: 'S01', regions: [] };
    const result = await commitWorldLogicSave({
      canonicalSession,
      logic: makeLogicForSave(),
      worldMap
    });
    expect(result).toMatchObject({ ok: true, committed: true });
    expect(patches.map(item => item.path)).toEqual(['worldMap', 'worldLogic']);
    expect(result.prepared.ok).toBe(true);
  });

  it('校验不通过时不 patch 也不 save', async () => {
    const patches = [];
    const save = vi.fn(async () => ({ ok: true, committed: true }));
    const result = await commitWorldLogicSave({
      canonicalSession: { patch: (path, value) => patches.push({ path, value }), save },
      logic: { nodes: [], edges: [] }
    });
    expect(result).toMatchObject({ ok: false, committed: false, status: 'rejected', code: 'invalidWorldLogic' });
    expect(patches).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('WorldLogicDocument · 全局路与分区字段', () => {
  it('全局路 CRUD：自动 id、端点/自环/只读 id 校验、可改段链与删除', () => {
    const doc = new WorldLogicDocument({ logic: makeLogic() });
    const added = doc.addRoad({ fromId: 'n.a', toId: 'n.c' });
    expect(added.ok).toBe(true);
    expect(added.id).toBe('road.n.a.n.c');
    expect(doc.getRoad(added.id)).toMatchObject({ from: 'n.a', to: 'n.c', roadType: 'dirt' });

    expect(doc.addRoad({ fromId: 'n.a', toId: 'n.a' }).code).toBe('roadSelfLoop');
    expect(doc.addRoad({ fromId: 'n.a', toId: 'missing' }).code).toBe('endpointMissing');
    expect(doc.updateRoad(added.id, { id: 'road.other' }).code).toBe('roadIdReadonly');
    expect(doc.updateRoad(added.id, { roadType: 'mountain', segments: ['roadseg.a'] }).ok).toBe(true);
    expect(doc.getLogic().roads[0]).toMatchObject({ roadType: 'mountain', segments: ['roadseg.a'] });
    expect(doc.updateRoad(added.id, { to: 'n.a' }).code).toBe('roadSelfLoop');
    expect(doc.removeRoad(added.id).ok).toBe(true);
    expect(doc.getLogic().roads).toHaveLength(0);
  });

  it('批量改节点与批量删除：一次变更并级联清理关联边', () => {
    const doc = new WorldLogicDocument({ logic: makeLogic() });
    const updated = doc.updateNodes(['n.a', 'n.c'], { kind: 'camp', ownerFactionId: 'han_government' });
    expect(updated).toMatchObject({ ok: true, changed: 4 });
    expect(doc.getLogic().nodes.find(node => node.id === 'n.a'))
      .toMatchObject({ kind: 'camp', ownerFactionId: 'han_government' });
    expect(doc.getLogic().nodes.find(node => node.id === 'n.c'))
      .toMatchObject({ kind: 'camp', ownerFactionId: 'han_government' });
    expect(doc.updateNodes(['n.a'], { kind: 'not-a-kind' }).code).toBe('unknownNodeKind');

    const removed = doc.removeNodes(['n.a', 'n.c']);
    expect(removed.ok).toBe(true);
    expect(removed.removedNodeIds).toEqual(['n.a', 'n.c']);
    expect(removed.removedEdges).toEqual(['e.ab', 'e.bc']);
    expect(doc.getLogic().nodes.map(node => node.id)).toEqual(['n.b']);
    expect(doc.getLogic().edges).toHaveLength(0);
  });

  it('分区字段可写可删，非法结构拒绝；markDirty 恢复脏标记', () => {
    const doc = new WorldLogicDocument({ logic: makeLogic() });
    expect(doc.updateSection('combat', { baseStrength: 120 }).ok).toBe(true);
    expect(doc.getLogic().combat).toEqual({ baseStrength: 120 });
    expect(doc.updateSection('combat', null).ok).toBe(true);
    expect(doc.getLogic().combat).toBeUndefined();
    expect(doc.updateSection('unknown', {}).code).toBe('unknownSection');
    expect(doc.updateSection('tariff', [1, 2]).code).toBe('invalidSection');

    doc.setLogic(makeLogic());
    expect(doc.isDirty()).toBe(false);
    doc.markDirty();
    expect(doc.isDirty()).toBe(true);
  });
});
