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

import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { extractWorldLogic } from './WorldMapExtractor.js';
import { validateWorldLogic } from './WorldRouteLayer.js';

const CHUNK_W = 1280;
const CHUNK_H = 720;

/** 造一个最小 project：1 个 region + worldLocations（城池）+ roadEdges。 */
function makeProject({ cells = [], locations = [], roadEdges = [], chunkWidth = CHUNK_W, chunkHeight = CHUNK_H } = {}) {
  return {
    worldMap: {
      regions: [{
        id: 'mainland',
        mapType: 'terrainGrid',
        chunkWidth,
        chunkHeight,
        grid: cells,
        roadEdges
      }]
    },
    worldLocations: locations.map(item => ({ kind: 'city', ...item }))
  };
}

const plain = (extra = {}) => ({ terrain: 'plain', ...extra });

describe('WorldMapExtractor 读取顺序（cityStates → city → cell.poi → 关隘/渡口 → roadEdges → 边）', () => {
  it('cityStates 生成 city 节点：id/ref/位置取格中心/faction', () => {
    const project = makeProject({
      cells: [
        [plain(), plain()],
        [plain(), plain({ sceneId: 'S09' })]
      ],
      locations: [{ id: 'city.s09_camp', name: '广宗营地', factionId: 'yellow_turban' }]
    });
    const { nodes, edges } = extractWorldLogic(project);
    expect(nodes).toEqual([{
      id: 'city.s09',
      name: '广宗营地',
      kind: 'city',
      ref: { id: 'city.s09_camp' },
      position: { x: 1 * CHUNK_W + CHUNK_W / 2, y: 1 * CHUNK_H + CHUNK_H / 2 },
      source: 'auto',
      ownerFactionId: 'yellow_turban'
    }]);
    expect(edges).toEqual([]);
  });

  it('城市找不到承载格只记 gap，不猜位置', () => {
    const project = makeProject({
      cells: [[plain()]],
      locations: [{ id: 'city.s99_none', name: '不存在' }]
    });
    const { nodes, gaps } = extractWorldLogic(project);
    expect(nodes).toEqual([]);
    expect(gaps.map(gap => gap.code)).toContain('cityWithoutCell');
  });

  it('cell.poi 生成关隘/渡口节点：位置取格上边中点', () => {
    const project = makeProject({
      cells: [
        [plain({ poi: 'pass' }), plain({ poi: 'ferry' }), plain({ poi: 'unknown' })]
      ]
    });
    const { nodes } = extractWorldLogic(project);
    expect(nodes.map(node => [node.id, node.kind, node.position])).toEqual([
      ['pass.mainland.r0c0', 'pass', { x: CHUNK_W / 2, y: 0 }],
      ['ferry.mainland.r0c1', 'ferry', { x: CHUNK_W + CHUNK_W / 2, y: 0 }]
    ]);
  });

  it('无道路标记不出边：只有 cell.road 而没有 roadEdges 时零边并记 gap', () => {
    const project = makeProject({
      cells: [[plain({ road: true, sceneId: 'S01' }), plain({ road: true, sceneId: 'S02' })]],
      locations: [
        { id: 'city.s01_camp', name: '甲' },
        { id: 'city.s02_camp', name: '乙' }
      ]
    });
    const { edges, gaps } = extractWorldLogic(project);
    expect(edges).toEqual([]);
    expect(gaps.map(gap => gap.code)).toContain('noRoadEdges');
  });

  it('roadEdges 两端都能落名才出边，端点无法落名记 gap', () => {
    const project = makeProject({
      cells: [[plain({ sceneId: 'S01' }), plain({ sceneId: 'S02' }), plain()]],
      locations: [
        { id: 'city.s01_camp', name: '甲' },
        { id: 'city.s02_camp', name: '乙' }
      ],
      roadEdges: [
        [[0, 0], [0, 1]],
        [[0, 1], [0, 2]]
      ]
    });
    const { edges, gaps } = extractWorldLogic(project);
    expect(edges).toHaveLength(1);
    expect(edges[0].id).toBe('edge.city.s01__city.s02');
    expect(edges[0].mode).toBe('road');
    expect(edges[0].cost).toBe(CHUNK_W);
    expect(edges[0].source).toBe('auto');
    expect(gaps.filter(gap => gap.code === 'roadEdgeEndpointUnresolved')).toHaveLength(1);
  });

  it('渡口相邻的边标 ferry 并在 conditions 里带上 crossingNodeId', () => {
    const project = makeProject({
      cells: [[plain({ sceneId: 'S01' }), plain({ poi: 'ferry' })]],
      locations: [{ id: 'city.s01_camp', name: '甲' }],
      roadEdges: [[[0, 0], [0, 1]]]
    });
    const { edges } = extractWorldLogic(project);
    expect(edges[0].mode).toBe('ferry');
    expect(edges[0].conditions).toEqual({ crossingNodeId: 'ferry.mainland.r0c1' });
  });

  it('岔路按 roadEdges 度数 ≥3 结构推导（落点在格左上角），可开关', () => {
    const project = makeProject({
      cells: [
        [plain({ sceneId: 'S01', road: true }), plain({ road: true }), plain({ sceneId: 'S02', road: true })],
        [plain(), plain({ sceneId: 'S03', road: true }), plain()]
      ],
      locations: [
        { id: 'city.s01_camp', name: '甲' },
        { id: 'city.s02_camp', name: '乙' },
        { id: 'city.s03_camp', name: '丙' }
      ],
      roadEdges: [
        [[0, 0], [0, 1]],
        [[0, 1], [0, 2]],
        [[0, 1], [1, 1]]
      ]
    });
    const withJunction = extractWorldLogic(project);
    const junction = withJunction.nodes.find(node => node.kind === 'junction');
    expect(junction.id).toBe('junction.mainland.r0c1');
    expect(junction.position).toEqual({ x: CHUNK_W, y: 0 });
    expect(withJunction.edges).toHaveLength(3);

    const withoutJunction = extractWorldLogic(project, { deriveJunctions: false });
    expect(withoutJunction.nodes.map(node => node.kind)).not.toContain('junction');
    expect(withoutJunction.edges).toHaveLength(0);
  });

  it('多 region 的格坐标互不覆盖，roadEdges 只在所属 region 内解析', () => {
    const project = {
      worldMap: {
        regions: [
          {
            id: 'a', mapType: 'terrainGrid', chunkWidth: CHUNK_W, chunkHeight: CHUNK_H,
            grid: [[plain({ sceneId: 'S01' }), plain({ sceneId: 'S02' })]],
            roadEdges: [[[0, 0], [0, 1]]]
          },
          {
            id: 'b', mapType: 'terrainGrid', chunkWidth: CHUNK_W, chunkHeight: CHUNK_H,
            grid: [[plain({ sceneId: 'S11' }), plain({ sceneId: 'S12' })]],
            roadEdges: [[[0, 0], [0, 1]]]
          }
        ]
      },
      worldLocations: [
        { id: 'city.s01_camp', kind: 'city', name: '甲' },
        { id: 'city.s02_camp', kind: 'city', name: '乙' },
        { id: 'city.s11_camp', kind: 'city', name: '丙' },
        { id: 'city.s12_camp', kind: 'city', name: '丁' }
      ]
    };
    const { nodes, edges, gaps } = extractWorldLogic(project, { revision: 3 });
    expect(nodes.map(node => node.id).sort()).toEqual(['city.s01', 'city.s02', 'city.s11', 'city.s12']);
    expect(edges).toHaveLength(2);
    expect(gaps).toEqual([]);
    expect(extractWorldLogic(project, { revision: 3 }).revision).toBe(3);
  });
});

describe('示例工程 worldLocations / worldLogic（B 方案）', () => {
  const project = JSON.parse(fs.readFileSync('example/sanguo_zhangjiao/game.project.json', 'utf8'));

  it('worldLocations 覆盖 8 城池 + 10 据点，旧 variables.cityStates 已迁移移除', () => {
    expect(project.variables.cityStates).toBeUndefined();
    expect(Array.isArray(project.worldLocations)).toBe(true);
    expect(project.worldLocations.filter(item => item.kind === 'city')).toHaveLength(8);
    expect(project.worldLocations.filter(item => item.kind !== 'city')).toHaveLength(10);
    expect(Array.isArray(project.variables.locationStates)).toBe(true);
    expect(project.variables.locationStates).toHaveLength(project.worldLocations.length);
  });

  it('worldLogic 由城池 + 据点 + 任务场景 + 路网生成且结构合法', () => {
    const logic = project.worldLogic;
    const knownFactions = new Set();
    for (const location of project.worldLocations) {
      if (location.factionId != null) knownFactions.add(String(location.factionId));
      if (location.ownerFactionId != null) knownFactions.add(String(location.ownerFactionId));
    }
    for (const node of logic.nodes) {
      if (node.ownerFactionId != null) knownFactions.add(String(node.ownerFactionId));
    }
    const result = validateWorldLogic(logic, { knownFactions });
    expect(result.errors).toEqual([]);
    expect(logic.nodes.some(node => node.id === 'city.s11')).toBe(true);
    expect(logic.nodes.some(node => node.id === 'city.s12')).toBe(true);
    expect(logic.nodes.some(node => node.id === 'quest.s01')).toBe(true);
    expect(logic.edges.length).toBeGreaterThan(20);
  });

  it('extractWorldLogic（自动层）只从 worldLocations 城池 + cell.poi + roadEdges 推导', () => {
    const auto = extractWorldLogic(project);
    expect(auto.nodes.filter(node => node.kind === 'city')).toHaveLength(8);
    expect(auto.nodes.every(node => node.source === 'auto')).toBe(true);
    expect(auto.edges.every(edge => edge.source === 'auto')).toBe(true);
  });
});
