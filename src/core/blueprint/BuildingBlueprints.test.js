import { describe, it, expect } from 'vitest';
import {
  normalizeBlueprintConfig,
  normalizeRequiredResources,
  resolveBlueprintCosts,
  evaluateBlueprintRequires,
  validateBlueprintDefinition,
  BuildingBlueprintRegistry
} from './BuildingBlueprints.js';

function campBlueprint(overrides = {}) {
  return {
    id: 'blueprint.camp.l1',
    name: '行军营地',
    description: '测试营地蓝图',
    blueprintType: 'camp',
    level: 1,
    requiredResources: [{ itemId: 'resource.wood', quantity: 10 }],
    capacity: { food: 500, garrison: 50 },
    effects: { siteShapes: ['circle', 'square'], unlockedStations: ['station.tannery'] },
    fenceDefaults: { style: 'wood', gateCount: 1 },
    staff: [{ role: 'worker', count: 2 }],
    requires: [],
    scene: { meta: { campAnchor: { x: 0, y: 0 } }, layers: [] },
    ...overrides
  };
}

describe('BuildingBlueprints 数据模型', () => {
  it('归一化配置并按类型/等级排序，忽略重复 id', () => {
    const config = normalizeBlueprintConfig({
      blueprints: [
        campBlueprint({ id: 'bp.l2', name: '军营', level: 2 }),
        campBlueprint({ id: 'bp.l1' }),
        campBlueprint({ id: 'bp.l1' })
      ]
    });
    expect(config.blueprints.map(entry => entry.id)).toEqual(['bp.l1', 'bp.l2']);
    const registry = new BuildingBlueprintRegistry(config);
    expect(registry.getByTypeLevel('camp', 2)?.name).toBe('军营');
    expect(registry.getNext('camp', 1)?.id).toBe('bp.l2');
    expect(registry.getNext('camp', 2)).toBeNull();
    expect(registry.getMaxLevel('camp')).toBe(2);
  });

  it('需要资源支持对象/数组并映射到营地资源键', () => {
    expect(normalizeRequiredResources({ 'resource.wood': 10, 'resource.iron': 4 })).toEqual([
      { itemId: 'resource.wood', quantity: 10 },
      { itemId: 'resource.iron', quantity: 4 }
    ]);
    expect(resolveBlueprintCosts([
      { itemId: 'resource.wood', quantity: 10 },
      { itemId: 'currency.copper', quantity: 20 }
    ])).toEqual([
      { itemId: 'resource.wood', key: 'wood', quantity: 10 },
      { itemId: 'currency.copper', key: 'copper', quantity: 20 }
    ]);
  });

  it('归一化 fenceDefaults / staff / requires 并求值前置条件', () => {
    const config = normalizeBlueprintConfig({
      blueprints: [campBlueprint({
        fenceDefaults: { style: 'wall', gateCount: 2 },
        staff: { worker: 3, guard: 1 },
        requires: [
          { path: 'story.s02CampHandover', op: 'in', value: ['joined', 'independent'] },
          { path: 'resourceScore', op: 'gte', value: 10 },
          { path: 'flag', op: 'exists', value: true }
        ]
      })]
    });
    const bp = config.blueprints[0];
    expect(bp.fenceDefaults).toMatchObject({ style: 'wall', gateCount: 2 });
    expect(bp.staff).toEqual([{ role: 'worker', count: 3 }, { role: 'guard', count: 1 }]);
    expect(evaluateBlueprintRequires(bp.requires, {
      s02CampHandover: 'joined',
      resourceScore: 12,
      flag: true
    }).every(entry => entry.met)).toBe(true);
    expect(evaluateBlueprintRequires(bp.requires, {
      s02CampHandover: 'pending',
      resourceScore: 12,
      flag: true
    }).some(entry => entry.met === false)).toBe(true);
  });

  it('蓝图校验：重复等级/非法资源/缺锚点报错，等级断档为警告', () => {
    const existing = [campBlueprint({ id: 'bp.l1' }), campBlueprint({ id: 'bp.l3', level: 3 })];
    const duplicate = validateBlueprintDefinition(campBlueprint({ id: 'bp.other', level: 1 }), {
      existing,
      currentId: 'bp.other'
    });
    expect(duplicate.ok).toBe(false);
    expect(duplicate.errors.some(error => error.includes('同类型同等级'))).toBe(true);

    const invalid = validateBlueprintDefinition(campBlueprint({
      id: 'bad id!',
      level: 2,
      requiredResources: [{ itemId: 'resource.not_exist', quantity: 0 }],
      scene: { layers: [], meta: {} }
    }), { existing: [], currentId: 'bad id!' });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(2);

    const ok = validateBlueprintDefinition(campBlueprint({ id: 'bp.l2', level: 2 }), {
      existing: [campBlueprint({ id: 'bp.l1' })],
      currentId: 'bp.l2'
    });
    expect(ok.ok).toBe(true);
    expect(ok.warnings).toEqual([]);
  });

  it('蓝图校验：布局 ref 必须都在内容库中（建筑库/物品库）', () => {
    const scene = {
      meta: { campAnchor: { x: 0, y: 0 } },
      layers: [
        {
          id: 'layer_placement',
          objects: [
            { type: 'ref', kind: 'building', id: 'o1', ref: 'building.s02.smithy', x: 0, y: 0 },
            { type: 'ref', kind: 'building', id: 'o2', ref: 'building.s02.missing', x: 10, y: 0 },
            { type: 'ref', kind: 'item', id: 'o3', ref: 'story.s01.campfire', x: 20, y: 0 },
            { type: 'ref', kind: 'item', id: 'o4', ref: 'item.missing', x: 30, y: 0 }
          ]
        }
      ]
    };
    const invalid = validateBlueprintDefinition(campBlueprint({ id: 'bp.refs', scene }), {
      existing: [],
      currentId: 'bp.refs',
      buildingIds: new Set(['building.s02.smithy']),
      itemIds: new Set(['story.s01.campfire'])
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toContain('蓝图引用的建筑不存在于内容库：building.s02.missing');
    expect(invalid.errors).toContain('蓝图引用的物品不存在于内容库：item.missing');

    const ok = validateBlueprintDefinition(campBlueprint({
      id: 'bp.refs',
      scene: {
        meta: { campAnchor: { x: 0, y: 0 } },
        layers: [
          {
            id: 'layer_placement',
            objects: [{ type: 'ref', kind: 'building', id: 'o1', ref: 'building.s02.smithy', x: 0, y: 0 }]
          }
        ]
      }
    }), {
      existing: [],
      currentId: 'bp.refs',
      buildingIds: new Set(['building.s02.smithy']),
      itemIds: new Set(['resource.wood'])
    });
    expect(ok.ok).toBe(true);
  });
});
