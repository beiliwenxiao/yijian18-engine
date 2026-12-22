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

// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { WorldMapEditor } from './WorldMapEditor.js';

function makeEditor() {
  const editor = new WorldMapEditor(null, {
    gameId: 'test',
    canonicalSession: { sourceUri: 'example/test/game.project.json' }
  });
  const region = {
    id: 'region.test',
    name: '测试',
    mapType: 'terrainGrid',
    chunkWidth: 100,
    chunkHeight: 100,
    cols: 2,
    rows: 2,
    grid: [
      [{ terrain: 'plain', sceneId: 'S01' }, { terrain: 'forest' }],
      [{ terrain: 'plain' }, { terrain: 'forest' }]
    ]
  };
  editor.region = region;
  editor.draftWorldMap = { entrySceneId: null, regions: [structuredClone(region)] };
  editor._draftIndex = { getCell: () => null, getFootprint: () => null };
  editor._buildDraftIndex = vi.fn(() => ({ getCell: () => null, getFootprint: () => null }));
  editor._prepareMainlandCellReplacements = vi.fn(() => []);
  editor._commitMainlandCellReplacements = vi.fn();
  editor._paintMainlandMinimapCells = vi.fn();
  editor._requestMainlandViewportSync = vi.fn();
  editor._showToast = vi.fn();
  return editor;
}

function control(tagName, className, attrs = {}) {
  const el = document.createElement(tagName);
  el.className = className;
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'r' || key === 'c') el.dataset[key] = String(value);
    else el[key] = value;
  }
  return el;
}

function poiSelect(r, c, value) {
  const el = document.createElement('select');
  el.className = 'wme-poi-select';
  el.dataset.r = String(r);
  el.dataset.c = String(c);
  el.append(new Option('无', ''), new Option('关隘', 'pass'), new Option('渡口', 'ferry'));
  el.value = value;
  return el;
}

function terrainSelect(r, c, value) {
  const el = document.createElement('select');
  el.className = 'wme-terrain-select';
  el.dataset.r = String(r);
  el.dataset.c = String(c);
  for (const terrain of ['mountain', 'yellowRiver', 'forest', 'plain']) {
    el.append(new Option(terrain, terrain));
  }
  el.value = value;
  return el;
}

describe('WorldMapEditor 地图格编辑（路网/落点只读）', () => {
  it('改地形时保留既有的 road/poi 声明', () => {
    const editor = makeEditor();
    editor.region.grid[1][1] = { terrain: 'forest', road: true, poi: 'ferry' };
    const terrain = terrainSelect(1, 1, 'plain');
    editor._handleMainlandCellChange({ target: terrain });
    expect(editor.region.grid[1][1]).toEqual({ terrain: 'plain', road: true, poi: 'ferry' });
  });

  it('sceneGrid 不承载 terrain/road/poi（写回时剥离）', () => {
    const editor = makeEditor();
    const sceneGridEditor = makeEditor();
    sceneGridEditor.region.mapType = 'sceneGrid';
    sceneGridEditor.region.grid = [[{ sceneId: 'S01', road: true, poi: 'pass' }, null]];
    sceneGridEditor.draftWorldMap.regions[0].mapType = 'sceneGrid';
    sceneGridEditor.draftWorldMap.regions[0].grid = [[{ sceneId: 'S01', road: true, poi: 'pass' }, null]];

    const select = document.createElement('select');
    select.className = 'wme-scene-select';
    select.dataset.r = '0';
    select.dataset.c = '0';
    select.append(new Option('(空)', ''), new Option('S01', 'S01'), new Option('S02', 'S02'));
    select.value = 'S02';
    sceneGridEditor._handleMainlandCellChange({ target: select });
    expect(sceneGridEditor.region.grid[0][0]).toBe('S02');
    expect(editor.region.mapType).toBe('terrainGrid');
  });

  it('浮层只提供地形/场景编辑，路网与落点仅只读展示', () => {
    const editor = makeEditor();
    const html = editor._buildCellEditControls(0, 0, editor.region, {
      terrain: 'plain',
      road: true,
      poi: 'ferry',
      sceneId: 'S01',
      isCoverage: false
    });
    expect(html).toContain('wme-terrain-select');
    expect(html).toContain('wme-scene-select');
    expect(html).not.toContain('wme-road-toggle');
    expect(html).not.toContain('wme-poi-select');
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('只读');
  });

  it('旧的道路格/POI 控件不再触发区域写回', () => {
    const editor = makeEditor();
    const before = structuredClone(editor.region.grid[0][0]);
    editor._handleMainlandCellChange({ target: poiSelect(0, 0, 'pass') });
    expect(editor.region.grid[0][0]).toEqual(before);

    const toggle = control('input', 'wme-road-toggle', { r: 0, c: 0, checked: true });
    editor._handleMainlandCellChange({ target: toggle });
    expect(editor.region.grid[0][0]).toEqual(before);
  });
});

describe('WorldMapEditor 路网图层只读降级', () => {
  it('挂载的路网图层为只读，工具栏不提供连线/删除/补全邻接按钮', () => {
    const editor = makeEditor();
    const gridEl = document.createElement('div');
    const layer = editor._syncRoadLayer(gridEl, editor.region, { thumbW: 100, thumbH: 60, labelH: 0, gap: 0 });
    expect(layer.readOnly).toBe(true);
    expect(layer.onChange).toBe(null);

    const html = editor._buildHTML();
    expect(html).toContain('wme-road-layer-toggle');
    expect(html).not.toContain('wme-road-mode');
    expect(html).not.toContain('wme-road-derive');
    expect(html).toContain('只读');
  });
});

describe('WorldMapEditor 底图整图/目录双模式', () => {
  it('网格线默认显示，按格数生成单条 SVG path', () => {
    const editor = makeEditor();
    expect(editor._gridVisible).toBe(true);
    const svg = editor._buildGridLinesSvg({ cols: 3, rows: 2 }, 128, 72);
    expect(svg).toContain('class="wme-grid-lines"');
    expect(svg).toContain('M128.5 0V144');
    expect(svg).toContain('M256.5 0V144');
    expect(svg).toContain('M0 72.5H384');
    expect(svg).toContain('pointer-events:none');
  });
  it('悬停浮层锚点按网格起点 + row/col × 128×72 推算，与格子 DOM 矩形同源', () => {
    const editor = makeEditor();
    const grid = document.createElement('div');
    grid.className = 'wme-grid';
    grid.getBoundingClientRect = () => ({ left: 100, top: 50, right: 2660, bottom: 1490, width: 2560, height: 1440 });
    const host = document.createElement('div');
    host.appendChild(grid);
    editor._el = host;
    editor._mainlandMetrics = { thumbW: 128, thumbH: 72, labelH: 0, cellH: 72 };
    expect(editor._cellDisplayRect(5, 6))
      .toEqual({ left: 868, top: 410, right: 996, bottom: 482, width: 128, height: 72 });
    expect(editor._cellDisplayRect(0, 0))
      .toEqual({ left: 100, top: 50, right: 228, bottom: 122, width: 128, height: 72 });
    editor._el = null;
    expect(editor._cellDisplayRect(0, 0)).toBe(null);
  });

  it('整图模式按 region 格数裁剪出每格源矩形', () => {
    const editor = makeEditor();
    const image = { naturalWidth: 2560, naturalHeight: 1440 };
    editor._backgroundImages = { get: path => (path === 'assets/images/big_map_3.jpg' ? image : null) };
    const region = { ...editor.region, cols: 20, rows: 20, backgroundImage: 'assets/images/big_map_3.jpg' };
    expect(editor._backgroundSourceAt(region, 5, 7))
      .toEqual({ image, sx: 7 * 128, sy: 5 * 72, sw: 128, sh: 72 });
  });

  it('目录模式按 tile_rNN_cNN.jpg 取单格图；缺失返回 null', () => {
    const editor = makeEditor();
    const image = { naturalWidth: 128, naturalHeight: 72 };
    const seen = [];
    editor._backgroundImages = {
      get: path => {
        seen.push(path);
        return path.endsWith('tile_r06_c08.jpg') ? image : null;
      }
    };
    const region = { ...editor.region, cols: 20, rows: 20, backgroundImage: 'fixtures/tiles_20x20' };
    expect(editor._backgroundSourceAt(region, 5, 7))
      .toEqual({ image, sx: 0, sy: 0, sw: 128, sh: 72 });
    expect(seen[0]).toBe('fixtures/tiles_20x20/tile_r06_c08.jpg');
    expect(editor._backgroundSourceAt(region, 0, 0)).toBe(null);
  });
});

describe('WorldMapEditor sceneID 搬移', () => {
  /** 3×3 地形图；_buildDraftIndex 真实校验 sceneId 唯一，便于验证搬移不会被 duplicateSceneLocation 拦下。 */
  const makeMovableEditor = () => {
    const editor = new WorldMapEditor(null, {
      gameId: 'test',
      canonicalSession: { sourceUri: 'example/test/game.project.json' }
    });
    const region = {
      id: 'region.test',
      name: '测试',
      mapType: 'terrainGrid',
      chunkWidth: 100,
      chunkHeight: 100,
      cols: 3,
      rows: 3,
      grid: [
        [{ terrain: 'plain', sceneId: 'S01' }, { terrain: 'forest' }, { terrain: 'plain' }],
        [{ terrain: 'plain' }, { terrain: 'forest' }, { terrain: 'plain' }],
        [{ terrain: 'plain' }, { terrain: 'plain' }, { terrain: 'plain' }]
      ]
    };
    editor.region = region;
    editor.draftWorldMap = { entrySceneId: null, regions: [structuredClone(region)] };
    const buildIndex = worldMap => {
      const target = worldMap.regions.find(item => item.id === 'region.test');
      const locations = new Map();
      target.grid.forEach((cells, row) => cells.forEach((cell, col) => {
        const sceneId = cell && typeof cell === 'object' ? cell.sceneId : cell;
        if (!sceneId) return;
        if (locations.has(sceneId)) throw new TypeError(`sceneId 只能定位一次: ${sceneId}`);
        locations.set(sceneId, { row, col });
      }));
      return {
        getCell: (regionId, row, col) => {
          const cell = target.grid[row]?.[col];
          const sceneId = cell && typeof cell === 'object' ? cell.sceneId : cell;
          return sceneId ? { sceneId, isAnchor: true } : null;
        },
        findScene: sceneId => (locations.has(sceneId)
          ? { sceneId, regionId: 'region.test', ...locations.get(sceneId) }
          : null),
        getFootprint: sceneId => {
          const at = locations.get(sceneId);
          return at ? { top: at.row, left: at.col, bottom: at.row + 1, right: at.col + 1 } : null;
        }
      };
    };
    editor._draftIndex = buildIndex(editor.draftWorldMap);
    editor._buildDraftIndex = vi.fn(buildIndex);
    editor._prepareMainlandCellReplacements = vi.fn(() => []);
    editor._commitMainlandCellReplacements = vi.fn();
    editor._paintMainlandMinimapCells = vi.fn();
    editor._requestMainlandViewportSync = vi.fn();
    editor._showToast = vi.fn();
    return editor;
  };

  const sceneSelect = (row, col, value) => {
    const select = document.createElement('select');
    select.className = 'wme-scene-select';
    select.dataset.r = String(row);
    select.dataset.c = String(col);
    select.append(new Option('（无场景 anchor）', ''), new Option('S01', 'S01'));
    select.value = value;
    return select;
  };

  it('搬到新格时清空旧格 anchor，提示旧位置，草稿与界面一致', () => {
    const editor = makeMovableEditor();
    editor._handleMainlandCellChange({ target: sceneSelect(2, 2, 'S01') });

    // 旧格真正变成「无」：terrain 保留、sceneId 去掉
    expect(editor.region.grid[0][0]).toEqual({ terrain: 'plain' });
    expect(editor.region.grid[2][2]).toEqual({ terrain: 'plain', sceneId: 'S01' });
    // 写入共享草稿的数据同样如此（保存/导出直接取这里）
    const draftGrid = editor.draftWorldMap.regions[0].grid;
    expect(draftGrid[0][0]).toEqual({ terrain: 'plain' });
    expect(draftGrid[2][2]).toEqual({ terrain: 'plain', sceneId: 'S01' });
    expect(editor._showToast).toHaveBeenCalledWith('sceneID S01 更新：已清空原位置 (0, 0)');
    expect(editor._showToast.mock.calls.some(([, type]) => type === 'error')).toBe(false);
  });

  it('原地重设不清空旧格，也不报错', () => {
    const editor = makeMovableEditor();
    editor._handleMainlandCellChange({ target: sceneSelect(0, 0, 'S01') });

    expect(editor.region.grid[0][0]).toEqual({ terrain: 'plain', sceneId: 'S01' });
    expect(editor._showToast).toHaveBeenCalledWith('sceneID S01 更新');
    expect(editor._showToast.mock.calls.some(([, type]) => type === 'error')).toBe(false);
  });
});
