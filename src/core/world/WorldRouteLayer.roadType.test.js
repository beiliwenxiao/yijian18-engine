import { describe, it, expect } from 'vitest';
import {
  ROUTE_ROAD_TYPES,
  ROAD_TYPE_DEFAULT_MARCH,
  ROAD_TYPE_LINE_COLORS,
  resolveEdgeMarch,
  validateWorldLogic,
  WorldRouteLayer
} from './WorldRouteLayer.js';

function logicWith(edges = [], roads = []) {
  return {
    nodes: [
      { id: 'city.a', kind: 'city', name: '甲', position: { x: 0, y: 0 } },
      { id: 'city.b', kind: 'city', name: '乙', position: { x: 500, y: 0 } }
    ],
    edges,
    roads
  };
}

describe('路面类型与行军参数（map-scene-mapping-design.md §5-③ 路径双形态）', () => {
  it('ROUTE_ROAD_TYPES 四类路面 + 默认行军参数表 + 示意色齐备', () => {
    expect(ROUTE_ROAD_TYPES).toEqual(['stone', 'dirt', 'mud', 'mountain']);
    expect(ROAD_TYPE_DEFAULT_MARCH.mountain).toEqual({ foodScale: 1.5, casualtyRisk: 0.08 });
    expect(Object.keys(ROAD_TYPE_LINE_COLORS)).toEqual([...ROUTE_ROAD_TYPES]);
  });

  it('resolveEdgeMarch：roadType 缺省 = 中性默认；四类路面各取默认参数', () => {
    expect(resolveEdgeMarch({ id: 'e1', mode: 'road' })).toEqual({ foodScale: 1, casualtyRisk: 0, roadType: null });
    expect(resolveEdgeMarch({ id: 'e2', mode: 'road', roadType: 'stone' }).foodScale).toBe(1);
    expect(resolveEdgeMarch({ id: 'e3', mode: 'road', roadType: 'dirt' })).toEqual({ foodScale: 1.1, casualtyRisk: 0.01, roadType: 'dirt' });
    expect(resolveEdgeMarch({ id: 'e4', mode: 'road', roadType: 'mud' })).toEqual({ foodScale: 1.3, casualtyRisk: 0.04, roadType: 'mud' });
    expect(resolveEdgeMarch({ id: 'e5', mode: 'mountainPath', roadType: 'mountain' })).toEqual({ foodScale: 1.5, casualtyRisk: 0.08, roadType: 'mountain' });
  });

  it('resolveEdgeMarch：edge.march 逐边覆盖路面默认；非法值回退默认', () => {
    expect(resolveEdgeMarch({ id: 'e1', mode: 'road', roadType: 'stone', march: { foodScale: 2.2, casualtyRisk: 0.15 } }))
      .toEqual({ foodScale: 2.2, casualtyRisk: 0.15, roadType: 'stone' });
    // 只覆盖一项时另一项取路面默认
    expect(resolveEdgeMarch({ id: 'e2', mode: 'road', roadType: 'mud', march: { foodScale: 1.8 } }))
      .toEqual({ foodScale: 1.8, casualtyRisk: 0.04, roadType: 'mud' });
    // 非法 march 值：foodScale 负数回退默认；casualtyRisk 越界钳制到 [0,1]（保存期由校验器拦截）
    expect(resolveEdgeMarch({ id: 'e3', mode: 'road', roadType: 'stone', march: { foodScale: -1, casualtyRisk: 3 } }))
      .toEqual({ foodScale: 1, casualtyRisk: 1, roadType: 'stone' });
    // 非陆行形态（ferry/waterway）不吃路面默认表
    expect(resolveEdgeMarch({ id: 'e4', mode: 'ferry', roadType: 'dirt' }))
      .toEqual({ foodScale: 1, casualtyRisk: 0, roadType: 'dirt' });
    // 未知 roadType 视为缺省
    expect(resolveEdgeMarch({ id: 'e5', mode: 'road', roadType: 'lava' }).roadType).toBeNull();
  });

  it('validateWorldLogic：roadType 枚举、march 数值域、roads 端点/段链校验', () => {
    const result = validateWorldLogic(logicWith(
      [
        { id: 'e.badType', from: 'city.a', to: 'city.b', mode: 'road', roadType: 'lava' },
        { id: 'e.badMarch', from: 'city.a', to: 'city.b', mode: 'road', march: { foodScale: -2, casualtyRisk: 1.5 } }
      ],
      [
        { id: 'road.ok', from: 'city.a', to: 'city.b', roadType: 'mountain', march: { foodScale: 1.5, casualtyRisk: 0.08 }, segments: ['roadseg.x'] },
        { id: 'road.missingFrom', from: 'city.nope', to: 'city.b' },
        { id: 'road.badType', from: 'city.a', to: 'city.b', roadType: 'gravel' },
        { id: 'road.badSegments', from: 'city.a', to: 'city.b', segments: 'roadseg.x' }
      ]
    ));
    const codes = result.errors.map(error => `${error.code}:${error.id || ''}`);
    expect(codes).toContain('unknownRoadType:e.badType');
    expect(codes).toContain('marchFoodScaleInvalid:e.badMarch');
    expect(codes).toContain('marchCasualtyRiskInvalid:e.badMarch');
    expect(codes).toContain('roadFromUnknown:road.missingFrom');
    expect(codes).toContain('unknownRoadType:road.badType');
    expect(codes).toContain('roadSegmentsInvalid:road.badSegments');
    expect(codes).not.toContain('duplicateRoadId:');
  });

  it('WorldRouteLayer 保留 roads 引用并提供 getRoad；buildEdgeLines 输出 roadType/march', () => {
    const layer = new WorldRouteLayer({
      logic: logicWith(
        [{ id: 'e1', from: 'city.a', to: 'city.b', mode: 'road', roadType: 'mud' }],
        [{ id: 'road.main', from: 'city.a', to: 'city.b', roadType: 'mountain', segments: ['roadseg.1'] }]
      )
    });
    expect(layer.getRoad('road.main')).toMatchObject({ id: 'road.main', roadType: 'mountain' });
    expect(layer.getRoad('road.nope')).toBeNull();

    const lines = layer.buildEdgeLines();
    expect(lines[0].roadType).toBe('mud');
    expect(lines[0].march).toEqual({ foodScale: 1.3, casualtyRisk: 0.04, roadType: 'mud' });
  });
});
