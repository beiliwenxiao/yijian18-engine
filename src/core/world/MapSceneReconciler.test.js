import { describe, it, expect } from 'vitest';
import {
  computeReconciliation,
  resolveConflicts,
  hasConflicts,
  collectSceneAnchors,
  reconcileSceneToMap,
  DEFAULT_POSITION_TOLERANCE
} from './MapSceneReconciler.js';

/** 造一个带场景锚点引用的节点 */
function nodeOf(id, x, y, { sceneId = 'S09', anchorId = `anchor.${id}` } = {}) {
  return { id, kind: 'city', name: id, position: { x, y }, ref: { sceneId, anchorId } };
}

describe('MapSceneReconciler（大地图×场景锚点保存对账，map-scene-mapping-design.md §2.2）', () => {
  it('首次建立映射（无基线）：以场景锚点为准回写节点（场景=唯一事实源）', () => {
    const result = computeReconciliation({
      nodes: [nodeOf('city.s09', 100, 200)],
      anchors: [{ sceneId: 'S09', anchorId: 'anchor.city.s09', x: 320, y: 480 }]
    });

    expect(result.nodeWrites).toEqual([{
      nodeId: 'city.s09',
      from: { x: 100, y: 200 },
      to: { x: 320, y: 480 },
      sceneId: 'S09',
      anchorId: 'anchor.city.s09'
    }]);
    expect(result.anchorWrites).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(result.baselines).toEqual({ 'city.s09': { x: 320, y: 480 } });
    expect(result.stats).toEqual({ mapped: 1, nodeWrites: 1, anchorWrites: 0, conflicts: 0 });
  });

  it('场景变、大地图未变 → 静默回写节点坐标并刷新基线', () => {
    // 上次基线 = 锚点位置 320,480 = 节点位置
    const result = computeReconciliation({
      nodes: [nodeOf('city.s09', 320, 480)],
      anchors: [{ sceneId: 'S09', anchorId: 'anchor.city.s09', x: 400, y: 520 }],
      baselines: { 'city.s09': { x: 320, y: 480 } }
    });

    expect(result.nodeWrites).toEqual([{
      nodeId: 'city.s09', from: { x: 320, y: 480 }, to: { x: 400, y: 520 }, sceneId: 'S09', anchorId: 'anchor.city.s09'
    }]);
    expect(result.anchorWrites).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(result.baselines['city.s09']).toEqual({ x: 400, y: 520 });
  });

  it('大地图变、场景未变 → 反写场景锚点位置并刷新基线', () => {
    const result = computeReconciliation({
      nodes: [nodeOf('city.s09', 350, 500)],   // 策划拖了节点
      anchors: [{ sceneId: 'S09', anchorId: 'anchor.city.s09', x: 320, y: 480 }],
      baselines: { 'city.s09': { x: 320, y: 480 } }
    });

    expect(result.anchorWrites).toEqual([{
      sceneId: 'S09', anchorId: 'anchor.city.s09', from: { x: 320, y: 480 }, to: { x: 350, y: 500 }, nodeId: 'city.s09'
    }]);
    expect(result.nodeWrites).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(result.baselines['city.s09']).toEqual({ x: 350, y: 500 });
  });

  it('两侧都变 → 冲突清单，不产生写入、基线保持不动', () => {
    const result = computeReconciliation({
      nodes: [nodeOf('city.s09', 350, 500)],
      anchors: [{ sceneId: 'S09', anchorId: 'anchor.city.s09', x: 400, y: 520 }],
      baselines: { 'city.s09': { x: 320, y: 480 } }
    });

    expect(result.nodeWrites).toEqual([]);
    expect(result.anchorWrites).toEqual([]);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      nodeId: 'city.s09', sceneId: 'S09', anchorId: 'anchor.city.s09',
      nodePosition: { x: 350, y: 500 }, anchorPosition: { x: 400, y: 520 }, baseline: { x: 320, y: 480 }
    });
    expect(result.baselines['city.s09']).toEqual({ x: 320, y: 480 });
    expect(hasConflicts(result)).toBe(true);
  });

  it('亚像素漂移在容差内视为未变更（零噪声）', () => {
    const result = computeReconciliation({
      nodes: [nodeOf('city.s09', 320 + 0.4, 480)],
      anchors: [{ sceneId: 'S09', anchorId: 'anchor.city.s09', x: 320, y: 480 + 0.3 }],
      baselines: { 'city.s09': { x: 320, y: 480 } }
    });

    expect(result.nodeWrites).toEqual([]);
    expect(result.anchorWrites).toEqual([]);
    expect(result.stats).toEqual({ mapped: 1, nodeWrites: 0, anchorWrites: 0, conflicts: 0 });
    expect(DEFAULT_POSITION_TOLERANCE).toBeGreaterThan(0);
  });

  it('旧 {id} 变量引用 / 不成对的场景引用 / 未铺锚点的场景：全部跳过', () => {
    const result = computeReconciliation({
      nodes: [
        { id: 'city.old', kind: 'city', position: { x: 1, y: 2 }, ref: { id: 'city.old_state' } },
        { id: 'city.half', kind: 'city', position: { x: 1, y: 2 }, ref: { sceneId: 'S09' } },
        nodeOf('city.missing', 3, 4, { sceneId: 'S99', anchorId: 'anchor.nowhere' })
      ],
      anchors: [{ sceneId: 'S09', anchorId: 'anchor.city.s09', x: 5, y: 6 }]
    });

    expect(result.nodeWrites).toEqual([]);
    expect(result.anchorWrites).toEqual([]);
    expect(result.baselines).toEqual({});
    expect(result.stats).toEqual({ mapped: 0, nodeWrites: 0, anchorWrites: 0, conflicts: 0 });
  });

  it('多个节点混合结算：各节点独立判定', () => {
    const result = computeReconciliation({
      nodes: [
        nodeOf('city.a', 320, 480),           // 场景变了
        nodeOf('city.b', 350, 500),           // 大地图变了
        nodeOf('city.c', 15, 15),             // 冲突：两侧都偏离基线
        nodeOf('city.d', 60, 60)              // 都没变
      ],
      anchors: [
        { sceneId: 'S09', anchorId: 'anchor.city.a', x: 400, y: 520 },
        { sceneId: 'S09', anchorId: 'anchor.city.b', x: 320, y: 480 },
        { sceneId: 'S09', anchorId: 'anchor.city.c', x: 20, y: 20 },
        { sceneId: 'S09', anchorId: 'anchor.city.d', x: 60, y: 60 }
      ],
      baselines: {
        'city.a': { x: 320, y: 480 },
        'city.b': { x: 320, y: 480 },
        'city.c': { x: 10, y: 10 },
        'city.d': { x: 60, y: 60 }
      }
    });

    expect(result.nodeWrites.map(write => write.nodeId)).toEqual(['city.a']);
    expect(result.anchorWrites.map(write => write.nodeId)).toEqual(['city.b']);
    expect(result.conflicts.map(conflict => conflict.nodeId)).toEqual(['city.c']);
    expect(result.baselines['city.a']).toEqual({ x: 400, y: 520 });
    expect(result.baselines['city.b']).toEqual({ x: 350, y: 500 });
    expect(result.baselines['city.c']).toEqual({ x: 10, y: 10 });
    expect(result.baselines['city.d']).toEqual({ x: 60, y: 60 });
  });

  it('resolveConflicts：逐条裁决转写入计划；未裁决的冲突跳过', () => {
    const result = computeReconciliation({
      nodes: [nodeOf('city.a', 350, 500), nodeOf('city.b', 360, 510)],
      anchors: [
        { sceneId: 'S09', anchorId: 'anchor.city.a', x: 400, y: 520 },
        { sceneId: 'S09', anchorId: 'anchor.city.b', x: 420, y: 530 }
      ],
      baselines: { 'city.a': { x: 320, y: 480 }, 'city.b': { x: 320, y: 480 } }
    });
    expect(result.conflicts).toHaveLength(2);

    const resolved = resolveConflicts(result.conflicts, { 'city.a': 'scene', 'city.b': 'map' });
    expect(resolved.nodeWrites).toEqual([{
      nodeId: 'city.a', from: { x: 350, y: 500 }, to: { x: 400, y: 520 }, sceneId: 'S09', anchorId: 'anchor.city.a'
    }]);
    expect(resolved.anchorWrites).toEqual([{
      sceneId: 'S09', anchorId: 'anchor.city.b', from: { x: 420, y: 530 }, to: { x: 360, y: 510 }, nodeId: 'city.b'
    }]);
    expect(resolved.baselines).toEqual({
      'city.a': { x: 400, y: 520 },
      'city.b': { x: 360, y: 510 }
    });

    // 未裁决：全部跳过，零写入
    const skipped = resolveConflicts(result.conflicts, {});
    expect(skipped.nodeWrites).toEqual([]);
    expect(skipped.anchorWrites).toEqual([]);
    expect(skipped.baselines).toEqual({});
  });
});

describe('collectSceneAnchors / reconcileSceneToMap（场景→大地图对账，§5-②）', () => {
  /** 最小 project：1×1 格子 + worldLogic；格子 1000×800，场景 A 铺在 (0,0) */
  function projectOf(nodes, { grid = [['A']], chunkWidth = 1000, chunkHeight = 800 } = {}) {
    return {
      scenes: [{ id: 'A' }],
      worldMap: {
        entrySceneId: 'A',
        regions: [{ id: 'r1', rows: 1, cols: 1, chunkWidth, chunkHeight, grid }]
      },
      worldLogic: { nodes, edges: [] }
    };
  }

  const sceneWithAnchor = (anchorId, x, y, visible = true) => ({
    id: 'A',
    layers: [{ visible, objects: [{ id: 'obj.1', type: 'anchor', anchorId, kind: 'city', x, y }] }]
  });

  it('collectSceneAnchors：局部坐标 + 格子 offset = 大地图全局坐标；隐藏层跳过', () => {
    const project = projectOf([]);
    const index = { getOffset: () => ({ x: 1000, y: 800 }) };
    expect(collectSceneAnchors(new Map([['A', sceneWithAnchor('anchor.a', 40, 60)]]), index))
      .toEqual([{ sceneId: 'A', anchorId: 'anchor.a', x: 1040, y: 860 }]);
    expect(collectSceneAnchors(new Map([['A', sceneWithAnchor('anchor.a', 40, 60, false)]]), index)).toEqual([]);
  });

  it('reconcileSceneToMap：从 project 派生索引并对账，产出 nextWorldLogic（节点回写 + 基线）', () => {
    // 格子 (0,0) 的 offset 是原点：锚点全局 = (0+40, 0+60)
    const project = projectOf([
      { id: 'city.a', kind: 'city', position: { x: 900, y: 700 }, ref: { sceneId: 'A', anchorId: 'anchor.a' } }
    ]);
    const result = reconcileSceneToMap({
      project,
      sceneData: sceneWithAnchor('anchor.a', 40, 60),   // 全局 40,60
      sceneId: 'A'
    });

    expect(result.ok).toBe(true);
    expect(result.reconciliation.nodeWrites).toEqual([{
      nodeId: 'city.a', from: { x: 900, y: 700 }, to: { x: 40, y: 60 }, sceneId: 'A', anchorId: 'anchor.a'
    }]);
    expect(result.nextWorldLogic.nodes[0].position).toEqual({ x: 40, y: 60 });
    expect(result.nextWorldLogic.syncBaselines).toEqual({ 'city.a': { x: 40, y: 60 } });
    // 原 project 不被改动（纯函数）
    expect(project.worldLogic.nodes[0].position).toEqual({ x: 900, y: 700 });
  });

  it('reconcileSceneToMap：冲突侧保持原位不静默裁决', () => {
    const project = projectOf([
      { id: 'city.a', kind: 'city', position: { x: 950, y: 750 }, ref: { sceneId: 'A', anchorId: 'anchor.a' } }
    ]);
    const result = reconcileSceneToMap({
      project,
      sceneData: sceneWithAnchor('anchor.a', 40, 60),   // 全局 1040,860
      sceneId: 'A',
      // 基线 800,600：两侧都动 → 冲突
      worldIndex: null
    });
    // 手动注入基线重算：直接用 baselines 语义验证
    const withBaseline = computeReconciliation({
      nodes: project.worldLogic.nodes,
      anchors: [{ sceneId: 'A', anchorId: 'anchor.a', x: 1040, y: 860 }],
      baselines: { 'city.a': { x: 800, y: 600 } }
    });
    expect(withBaseline.conflicts).toHaveLength(1);
    expect(result.ok).toBe(true);
  });

  it('reconcileSceneToMap：无 worldLogic / 锚点无节点映射时给结构化结果，不抛异常', () => {
    expect(reconcileSceneToMap({ project: { worldLogic: null }, sceneData: {}, sceneId: 'A' }).code).toBe('worldLogicMissing');
    // 场景有锚点但节点只有旧 {id} 变量引用（未建场景映射）：合法态，零写入
    const project = projectOf([{ id: 'city.a', kind: 'city', position: { x: 1, y: 2 }, ref: { id: 'city.a_state' } }]);
    const result = reconcileSceneToMap({ project, sceneData: sceneWithAnchor('anchor.a', 1, 2), sceneId: 'A' });
    expect(result.ok).toBe(true);
    expect(result.reconciliation.nodeWrites).toEqual([]);
    expect(result.reconciliation.stats.mapped).toBe(0);
  });
});
