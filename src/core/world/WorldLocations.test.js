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

import { describe, expect, it } from 'vitest';
import {
  buildWorldLogicFromLocations,
  defaultLocationState,
  findLocationState,
  mergeLocationStates,
  migrateLegacyBlackboardLocations,
  migrateLegacyProjectToLocations,
  normalizeWorldLocations,
  validateWorldLocations
} from './WorldLocations.js';

const CHUNK_W = 1280;
const CHUNK_H = 720;

function makeProject({ locations = [], roadEdges = [] } = {}) {
  return {
    worldMap: {
      regions: [{
        id: 'mainland',
        mapType: 'terrainGrid',
        chunkWidth: CHUNK_W,
        chunkHeight: CHUNK_H,
        rows: 3,
        cols: 3,
        grid: [
          [{ terrain: 'plain', sceneId: 'S01' }, { terrain: 'plain', poi: 'ferry' }, { terrain: 'plain' }],
          [{ terrain: 'plain' }, { terrain: 'plain', sceneId: 'S02' }, { terrain: 'plain' }],
          [{ terrain: 'plain' }, { terrain: 'plain', sceneId: 'S04' }, { terrain: 'plain' }]
        ],
        roadEdges
      }]
    },
    worldLocations: locations
  };
}

describe('WorldLocations · 静态定义归一与校验', () => {
  it('normalizeWorldLocations 过滤非法条目并补名称', () => {
    const result = normalizeWorldLocations([
      { id: 'city.a', kind: 'city', name: '甲城', config: { level: 1 } },
      { id: 'bridge.b', kind: 'bridge', config: 'bad' },
      { id: 'bad', kind: '' },
      { kind: 'city', name: '缺 id' },
      null
    ]);
    expect(result.map(item => item.id)).toEqual(['city.a', 'bridge.b']);
    expect(result[1].name).toBe('bridge.b');
    expect(result[1].config).toBeUndefined();
  });

  it('validateWorldLocations 报重复 id / 未知类别 / 缺名称，缺锚点与重复格给 warning', () => {
    const duplicate = validateWorldLocations([
      { id: 'city.a', kind: 'city', name: '甲' },
      { id: 'city.a', kind: 'city', name: '乙' }
    ]);
    expect(duplicate.ok).toBe(false);
    expect(duplicate.errors.map(error => error.code)).toContain('duplicateLocationId');
    expect(duplicate.warnings.map(warning => warning.code)).toContain('cityWithoutAnchor');

    const invalid = validateWorldLocations([
      { id: 'x', kind: 'unknown', name: '' },
      { id: 'site.a', kind: 'bridge', name: '桥', regionId: 'mainland', cell: [0, 1] },
      { id: 'site.b', kind: 'ferry', name: '渡', regionId: 'mainland', cell: [0, 1] }
    ]);
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.map(error => error.code)).toEqual(
      expect.arrayContaining(['unknownLocationKind', 'locationNameMissing'])
    );
    expect(invalid.warnings.map(warning => warning.code)).toContain('duplicateLocationCell');

    expect(validateWorldLocations('bad').errors[0].code).toBe('locationsMissing');
  });

  it('defaultLocationState 返回各类据点默认动态字段与 schemaVersion', () => {
    expect(defaultLocationState('bridge')).toEqual({ schemaVersion: 1, destroyed: false });
    expect(defaultLocationState('ferry')).toEqual({ schemaVersion: 1, boats: 1 });
    expect(defaultLocationState('pass')).toEqual({ schemaVersion: 1, breached: false });
    expect(defaultLocationState('unknown')).toEqual({ schemaVersion: 1 });
  });
});

describe('WorldLocations · 运行时状态合并', () => {
  const project = {
    worldLocations: [
      {
        id: 'city.a',
        kind: 'city',
        name: '广宗粥棚营地',
        mapName: '广宗',
        factionId: 'han_government',
        sceneId: 'S09',
        config: { level: 3 }
      },
      { id: 'bridge.b', kind: 'bridge', name: '颍川桥', regionId: 'mainland', cell: [0, 1] }
    ]
  };

  it('静态字段 + 默认状态 + 运行时覆盖，名称取 location.name 而非 mapName', () => {
    const merged = mergeLocationStates(project, [
      { id: 'city.a', resources: { coin: 20 }, morale: 60, factionId: 'yellow_turban' }
    ]);
    const city = merged.find(entry => entry.id === 'city.a');
    expect(city).toMatchObject({
      name: '广宗粥棚营地',
      mapName: '广宗',
      factionId: 'yellow_turban',
      resources: { coin: 20 },
      morale: 60,
      config: { level: 3 }
    });
    const bridge = merged.find(entry => entry.id === 'bridge.b');
    expect(bridge).toMatchObject({ name: '颍川桥', destroyed: false, cell: [0, 1] });
  });

  it('未在静态定义登记的运行时条目保留（不静默丢弃）', () => {
    const merged = mergeLocationStates(project, {
      'legacy.extra': { name: '旧渡口', boats: 0 }
    });
    const extra = merged.find(entry => entry.id === 'legacy.extra');
    expect(extra).toMatchObject({ name: '旧渡口', boats: 0 });
    expect(merged.map(entry => entry.id)).toEqual(expect.arrayContaining(['city.a', 'bridge.b', 'legacy.extra']));
  });

  it('findLocationState 支持数组与对象两种形态', () => {
    expect(findLocationState([{ id: 'a', x: 1 }], 'a')).toEqual({ id: 'a', x: 1 });
    expect(findLocationState({ a: { x: 2 } }, 'a')).toEqual({ x: 2 });
    expect(findLocationState(null, 'a')).toBeNull();
    expect(findLocationState([{ id: 'a' }], 'b')).toBeNull();
  });
});

describe('WorldLocations · 拓扑生成', () => {
  it('城池 + 据点 + 任务场景 + 路网生成节点/边，敌关/离岛自动补边连通', () => {
    const project = makeProject({
      locations: [
        {
          id: 'city.s01_camp', kind: 'city', name: '甲城营地', mapName: '甲城',
          sceneId: 'S01', factionId: 'han_government'
        },
        {
          id: 'city.s02_camp', kind: 'city', name: '乙城',
          sceneId: 'S02', factionId: 'yellow_turban'
        },
        { id: 'ferry.r0c1', kind: 'ferry', name: '渡口', regionId: 'mainland', cell: [0, 1] },
        {
          id: 'pass.gate', kind: 'pass', name: '关隘', regionId: 'mainland', cell: [1, 0],
          factionId: 'han_government', config: { level: 2, tollRate: 0.05 }
        }
      ],
      roadEdges: [[[0, 0], [0, 1]], [[0, 1], [1, 1]]]
    });
    const quests = [{ id: 'q.s04', steps: [{ mapTargets: [{ sceneId: 'S04' }] }] }];
    const { nodes, edges, gaps } = buildWorldLogicFromLocations({ project, quests });

    const byId = new Map(nodes.map(node => [node.id, node]));
    expect(gaps).toEqual([]);
    expect(byId.get('city.s01')).toMatchObject({
      kind: 'city',
      name: '甲城',
      position: { x: CHUNK_W / 2, y: CHUNK_H / 2 },
      sceneId: 'S01',
      ownerFactionId: 'han_government',
      ref: { id: 'city.s01_camp' }
    });
    expect(byId.get('ferry.r0c1')).toMatchObject({ kind: 'ferry', position: { x: CHUNK_W + CHUNK_W / 2, y: 0 } });
    expect(byId.get('pass.gate')).toMatchObject({ level: 2, tollRate: 0.05, ownerFactionId: 'han_government' });
    // 节点不携带运行时默认状态
    expect(byId.get('ferry.r0c1').boats).toBeUndefined();
    expect(byId.get('pass.gate').breached).toBeUndefined();
    // 任务引用的场景格没有地点 → 生成任务据点
    expect(byId.get('quest.s04')).toMatchObject({
      kind: 'camp',
      sceneId: 'S04',
      questSite: true,
      position: { x: CHUNK_W + CHUNK_W / 2, y: 2 * CHUNK_H + CHUNK_H / 2 }
    });

    // 路网边：渡口端点自动标 ferry + crossingNodeId
    const ferryEdge = edges.find(edge => edge.from === 'city.s01' && edge.to === 'ferry.r0c1');
    expect(ferryEdge).toMatchObject({ mode: 'ferry', conditions: { crossingNodeId: 'ferry.r0c1' } });
    // 孤立据点与任务据点自动补边连通
    const autoEdges = edges.filter(edge => edge.autoAttached === true);
    expect(autoEdges.length).toBeGreaterThanOrEqual(2);
    expect(edges.some(edge => edge.from === 'pass.gate' || edge.to === 'pass.gate')).toBe(true);
    expect(edges.some(edge => edge.from === 'quest.s04' || edge.to === 'quest.s04')).toBe(true);
  });

  it('无 roadEdges 记 gap，仍按最近距离自动补边', () => {
    const project = makeProject({
      locations: [
        { id: 'city.s01_camp', kind: 'city', name: '甲', sceneId: 'S01' },
        { id: 'city.s02_camp', kind: 'city', name: '乙', sceneId: 'S02' }
      ]
    });
    const { nodes, edges, gaps } = buildWorldLogicFromLocations({ project });
    expect(nodes.map(node => node.id)).toEqual(['city.s01', 'city.s02']);
    expect(gaps.map(gap => gap.code)).toContain('noRoadEdges');
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ from: 'city.s01', to: 'city.s02', autoAttached: true });
  });

  it('roadEdges 端点缺地点时推导岔路节点保证落地', () => {
    const project = makeProject({
      locations: [{ id: 'city.s01_camp', kind: 'city', name: '甲', sceneId: 'S01' }],
      roadEdges: [[[0, 0], [0, 1]]]
    });
    const { nodes, edges, gaps } = buildWorldLogicFromLocations({ project });
    const junction = nodes.find(node => node.id === 'junction.mainland.r0c1');
    expect(junction).toMatchObject({ kind: 'junction', position: { x: CHUNK_W, y: 0 } });
    expect(gaps).toEqual([]);
    expect(edges.some(edge => edge.from === 'city.s01' && edge.to === 'junction.mainland.r0c1')).toBe(true);
  });

  it('地点缺锚点时记 gap 且不生成节点；重复节点 id 记 gap', () => {
    const project = makeProject({
      locations: [
        { id: 'city.unknown', kind: 'city', name: '无锚点' },
        { id: 'bridge.a', kind: 'bridge', name: '桥', position: { x: 100, y: 100 } },
        { id: 'bridge.a', kind: 'bridge', name: '桥重复', position: { x: 200, y: 100 } }
      ]
    });
    const { nodes, gaps } = buildWorldLogicFromLocations({ project });
    expect(nodes.map(node => node.id)).toEqual(['bridge.a']);
    expect(gaps.map(gap => gap.code)).toEqual(
      expect.arrayContaining(['locationWithoutAnchor', 'duplicateNodeId'])
    );
  });
});

describe('WorldLocations · 旧数据迁移', () => {
  function makeLegacyProject() {
    return {
      scenes: [],
      worldMap: {
        regions: [{
          id: 'mainland',
          mapType: 'terrainGrid',
          chunkWidth: CHUNK_W,
          chunkHeight: CHUNK_H,
          rows: 1,
          cols: 3,
          grid: [[
            { terrain: 'plain', sceneId: 'S01' },
            { terrain: 'plain' },
            { terrain: 'plain' }
          ]],
          roadEdges: []
        }]
      },
      variables: {
        cityStates: [{
          id: 'city.s01_camp',
          name: '广宗营地',
          factionId: 'han_government',
          sceneId: 'S01',
          resources: { coin: 10, food: 20 },
          buildingLevel: 2
        }]
      },
      worldLogic: {
        nodes: [
          {
            id: 'city.s01', kind: 'city', name: '广宗', position: { x: 640, y: 360 },
            ownerFactionId: 'han_government', ref: { id: 'city.s01_camp' }
          },
          {
            id: 'pass.test', kind: 'pass', name: '测试关', position: { x: 1920, y: 360 },
            ownerFactionId: 'han_government', level: 1, tollRate: 0.05
          }
        ],
        edges: []
      }
    };
  }

  it('migrateLegacyProjectToLocations 把 cityStates + 旧节点转为 worldLocations + locationStates 并重建拓扑', () => {
    const project = makeLegacyProject();
    const result = migrateLegacyProjectToLocations(project);
    expect(result.migrated).toBe(true);
    expect(project.variables.cityStates).toBeUndefined();
    expect(project.worldLocations.map(location => location.id)).toEqual(
      expect.arrayContaining(['city.s01_camp', 'pass.test'])
    );
    const city = project.worldLocations.find(location => location.id === 'city.s01_camp');
    expect(city).toMatchObject({
      kind: 'city', name: '广宗营地', mapName: '广宗', sceneId: 'S01', nodeId: 'city.s01'
    });
    const pass = project.worldLocations.find(location => location.id === 'pass.test');
    expect(pass).toMatchObject({
      kind: 'pass', cell: [0, 1], regionId: 'mainland', config: { level: 1, tollRate: 0.05 }
    });

    const cityState = project.variables.locationStates.find(entry => entry.id === 'city.s01_camp');
    expect(cityState).toMatchObject({ resources: { coin: 10, food: 20 }, buildingLevel: 2 });
    const passState = project.variables.locationStates.find(entry => entry.id === 'pass.test');
    expect(passState).toMatchObject({ breached: false });

    expect(project.worldLogic.nodes.map(node => node.id)).toEqual(
      expect.arrayContaining(['city.s01', 'pass.test'])
    );
    expect(project.worldLogic.edges.length).toBeGreaterThanOrEqual(1);

    // 幂等：已有 worldLocations 时只重建拓扑
    const again = migrateLegacyProjectToLocations(project);
    expect(again.migrated).toBe(false);
    expect(project.variables.cityStates).toBeUndefined();
  });

  it('migrateLegacyBlackboardLocations 迁移旧档 cityStates，并在已有 locationStates 时清理旧键', () => {
    const project = {
      worldLocations: [
        { id: 'city.a', kind: 'city', name: '甲城', factionId: 'han_government', sceneId: 'S01' },
        { id: 'bridge.b', kind: 'bridge', name: '桥', regionId: 'mainland', cell: [0, 1] }
      ]
    };
    const legacyVars = {
      storyState: { currentSceneId: 'S01' },
      cityStates: [{ id: 'city.a', resources: { coin: 5 } }]
    };
    const migrated = migrateLegacyBlackboardLocations(project, legacyVars);
    expect(migrated.cityStates).toBeUndefined();
    expect(migrated.storyState).toEqual({ currentSceneId: 'S01' });
    const city = migrated.locationStates.find(entry => entry.id === 'city.a');
    expect(city).toMatchObject({ name: '甲城', factionId: 'han_government', resources: { coin: 5 } });
    const bridge = migrated.locationStates.find(entry => entry.id === 'bridge.b');
    expect(bridge).toMatchObject({ destroyed: false });

    const bothVars = {
      locationStates: [{ id: 'city.a', resources: { coin: 9 } }],
      cityStates: [{ id: 'city.a', resources: { coin: 1 } }]
    };
    const merged = migrateLegacyBlackboardLocations(project, bothVars);
    expect(merged.cityStates).toBeUndefined();
    expect(merged.locationStates.find(entry => entry.id === 'city.a').resources).toEqual({ coin: 9 });
  });

  it('migrateLegacyBlackboardLocations：工程无 worldLocations 时走旧工程迁移分支', () => {
    const project = makeLegacyProject();
    const migrated = migrateLegacyBlackboardLocations(project, project.variables);
    expect(migrated.cityStates).toBeUndefined();
    const cityState = migrated.locationStates.find(entry => entry.id === 'city.s01_camp');
    expect(cityState).toMatchObject({ name: '广宗营地', resources: { coin: 10, food: 20 } });
  });

  it('migrateLegacyBlackboardLocations：无旧键且无静态定义时原样返回', () => {
    const vars = { storyState: {} };
    const migrated = migrateLegacyBlackboardLocations({}, vars);
    expect(migrated).toBe(vars);
  });
});
