/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 ************************************************************/

/**
 * 编辑器栅栏统一 Y-sort（方案 A）渲染顺序回归：
 * - SceneEditorCanvas.render：贴环 ref 对象与栅栏段合并按 y 升序绘制（同 y 对象在前），
 *   与运行时 worldDepth Y-sort 同口径——南墙压住墙内南建筑、墙内北建筑压住北墙。
 * - BlueprintFencePreview.getRenderItems：段/门渲染项基线 y = 段底边，bounds 覆盖全环。
 */

import { describe, it, beforeEach, vi } from 'vitest';
import assert from 'node:assert/strict';

// 建筑绘制走 drawIsoBuildingSprite（离屏合成，drawImage 收到的是离屏 canvas 无法辨识）——
// mock 成直接以 img.__tag 记录，让建筑/栅栏的绘制序可断言。
vi.mock('../src/core/blueprint/FenceSpriteDraw.js', () => ({
  drawIsoBuildingSprite: (ctx, img, rect) => ctx.drawImage({ __tag: img?.__tag }, rect?.x ?? 0, rect?.y ?? 0),
  drawFenceSprite: () => {},
  resolveFenceExtrudeLean: () => 0
}));

/** 记录绘制调用的 2D context 桩（所有方法 no-op，drawImage 记录参数供断言） */
function makeRecordingCtx(log) {
  const target = {
    canvas: { width: 800, height: 600 },
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    lineDashOffset: 0,
    imageSmoothingEnabled: true,
    globalCompositeOperation: 'source-over'
  };
  return new Proxy(target, {
    get(store, prop) {
      if (prop === 'measureText') return () => ({ width: 0 });
      if (prop === 'drawImage') {
        return (...args) => log.push(`img:${args[0]?.__tag || args[0]?.id || `anon(args=${args.length})`}`);
      }
      if (typeof prop === 'string' && !(prop in store)) {
        store[prop] = (..._args) => log.push(`ctx:${prop}`);
        return store[prop];
      }
      return store[prop];
    },
    set(store, prop, value) {
      store[prop] = value;
      return true;
    }
  });
}

function makeImage(tag) {
  const img = { width: 160, height: 96, naturalWidth: 160, naturalHeight: 96 };
  img.__tag = tag;
  return img;
}

/** 最小 editor 桩：只提供 render() 用到的成员 */
function makeEditor({ layers, fenceItems }) {
  const buildingVisuals = {
    'fortress-barracks-north': { image: makeImage('building-north'), bounds: { x: 380, y: 200, width: 128, height: 96 } },
    'fortress-barracks-south': { image: makeImage('building-south'), bounds: { x: 380, y: 380, width: 128, height: 96 } }
  };
  const editor = {
    viewport: { offsetX: 0, offsetY: 0, scale: 1 },
    sceneData: {
      width: 1280,
      height: 720,
      backgroundColor: '#3a3a30',
      layers,
      paths: []
    },
    loadedImages: new Map(),
    assets: {
      resolvePlacementVisual: obj => buildingVisuals[obj.id] || null
    },
    layers: { isObjectVisible: () => true, isObjectEditorVisible: () => true, isObjectVisibleFor: () => true },
    eventFilter: { isObjectDimmed: () => false, questGateByPlacement: null },
    options: { showGrid: false, showBackground: false },
    isWorldMapBaseVisible: () => false,
    showNeighbors: false,
    neighborScenes: [],
    canvasOverlays: [],
    // 方案 A 注入点：栅栏段渲染项（北段 y=200、南段 y=560）
    getFenceRenderItems: () => fenceItems,
    selectedObjects: [],
    presentationProfile: { actors: { player: {} } }
  };
  return editor;
}

const REF_NORTH = { type: 'ref', kind: 'building', id: 'fortress-barracks-north', ref: 'building.s02.barracks', x: 444, y: 296, name: '北营房' };
const REF_SOUTH = { type: 'ref', kind: 'building', id: 'fortress-barracks-south', ref: 'building.s02.barracks', x: 444, y: 476, name: '南营房' };

function makeFenceItems() {
  return {
    items: [
      { y: 200, isGate: false, draw: ctx => ctx.drawImage({ __tag: 'fence-north' }, 0, 0) },
      { y: 560, isGate: false, draw: ctx => ctx.drawImage({ __tag: 'fence-south' }, 0, 0) }
    ],
    bounds: { minX: 320, minY: 120, maxX: 960, maxY: 560 }
  };
}

async function loadCanvasModule() {
  // node 环境无 DOM：给 SceneEditorCanvas 一个最小 document 桩
  if (!globalThis.document) {
    const canvasStubs = new Map();
    globalThis.document = {
      getElementById: id => {
        if (!canvasStubs.has(id)) canvasStubs.set(id, { width: 800, height: 600, style: {}, getContext: () => makeRecordingCtx([]) });
        return canvasStubs.get(id);
      },
      createElement: () => ({ width: 0, height: 0, getContext: () => makeRecordingCtx([]) })
    };
  }
  return import('../editor/SceneEditorCanvas.js');
}

describe('编辑器栅栏统一 Y-sort（方案 A）', () => {
  it('render：贴环建筑与栅栏段合并按 y 升序绘制（北墙→北建筑→南建筑→南墙）', async () => {
    const { SceneEditorCanvas } = await loadCanvasModule();
    const log = [];
    const ctx = makeRecordingCtx(log);
    const canvasStub = { width: 800, height: 600, style: {}, getContext: () => ctx };
    globalThis.document.getElementById = id => (id === 'editor-canvas' || id === 'editor-overlay' ? canvasStub : null);

    const layers = [{ id: 'layer_placement', visible: true, objects: [REF_SOUTH, REF_NORTH] }];
    const editor = makeEditor({ layers, fenceItems: makeFenceItems() });
    const canvas = new SceneEditorCanvas(editor);
    canvas.render();

    const drawOrder = log.filter(entry => entry.startsWith('img:') || entry.startsWith('fence:'));
    if (process.env.DEBUG_FENCE_SORT) console.log('完整调用序：', log.join(' | '));
    assert.deepEqual(drawOrder, [
      'img:fence-north',
      'img:building-north',
      'img:building-south',
      'img:fence-south'
    ], `实际绘制序：${drawOrder.join(' → ')}；完整调用序：${log.slice(0, 30).join(' | ')}`);
  });

  it('render：同 y 平局时栅栏先画、对象后画压上（城门楼盖住门洞）', async () => {
    const { SceneEditorCanvas } = await loadCanvasModule();
    const log = [];
    const ctx = makeRecordingCtx(log);
    const canvasStub = { width: 800, height: 600, style: {}, getContext: () => ctx };
    globalThis.document.getElementById = id => (id === 'editor-canvas' || id === 'editor-overlay' ? canvasStub : null);

    const layers = [{ id: 'layer_placement', visible: true, objects: [REF_SOUTH] }];
    const editor = makeEditor({
      layers,
      fenceItems: {
        items: [{ y: 476, isGate: false, draw: c => c.drawImage({ __tag: 'fence-tie' }, 0, 0) }],
        bounds: { minX: 320, minY: 380, maxX: 960, maxY: 476 }
      }
    });
    const canvas = new SceneEditorCanvas(editor);
    canvas.render();

    const drawOrder = log.filter(entry => entry.startsWith('img:'));
    assert.deepEqual(drawOrder, ['img:fence-tie', 'img:building-south'], `实际绘制序：${drawOrder.join(' → ')}`);
  });

  it('render：无栅栏注入或 ref 不贴环时保持原图层序绘制（行为不变）', async () => {
    const { SceneEditorCanvas } = await loadCanvasModule();
    const log = [];
    const ctx = makeRecordingCtx(log);
    const canvasStub = { width: 800, height: 600, style: {}, getContext: () => ctx };
    globalThis.document.getElementById = id => (id === 'editor-canvas' || id === 'editor-overlay' ? canvasStub : null);

    // editor.getFenceRenderItems 未注入 → 走原路径
    const layers = [{ id: 'layer_placement', visible: true, objects: [REF_SOUTH, REF_NORTH] }];
    const editor = makeEditor({ layers, fenceItems: null });
    delete editor.getFenceRenderItems;
    const canvas = new SceneEditorCanvas(editor);
    canvas.render();
    let drawOrder = log.filter(entry => entry.startsWith('img:'));
    assert.deepEqual(drawOrder, ['img:building-south', 'img:building-north'], `实际绘制序：${drawOrder.join(' → ')}`);

    // 栅栏在远处（bounds 不相交）→ 对象照常即时绘制保持图层序；栅栏段仍经统一队列正常绘制
    const log2 = [];
    const ctx2 = makeRecordingCtx(log2);
    const canvasStub2 = { width: 800, height: 600, style: {}, getContext: () => ctx2 };
    globalThis.document.getElementById = id => (id === 'editor-canvas' || id === 'editor-overlay' ? canvasStub2 : null);
    const editor2 = makeEditor({
      layers,
      fenceItems: { items: [{ y: 2000, isGate: false, draw: c => c.drawImage({ __tag: 'fence-far' }, 0, 0) }], bounds: { minX: 5000, minY: 1900, maxX: 5600, maxY: 2000 } }
    });
    const canvas2 = new SceneEditorCanvas(editor2);
    canvas2.render();
    drawOrder = log2.filter(entry => entry.startsWith('img:'));
    assert.deepEqual(drawOrder, ['img:building-south', 'img:building-north', 'img:fence-far'], `实际绘制序：${drawOrder.join(' → ')}`);
  });

  it('getRenderItems：段/门渲染项基线 = 段底边，bounds 覆盖全环', async () => {
    const { createBlueprintFenceEditor } = await import('../editor/BlueprintFencePreview.js');
    const { buildFencePresetVertices, DEFAULT_FENCE_STYLES } = await import('../src/core/blueprint/BlueprintFenceGeometry.js');
    const wallStyle = DEFAULT_FENCE_STYLES.wood;
    const center = { x: 640, y: 360 };
    const vertices = buildFencePresetVertices('square', { center, radius: 300 });
    const blueprint = {
      id: 'blueprint.camp.test',
      blueprintType: 'camp',
      fenceDefaults: { style: 'wood', gateCount: 1 }
    };
    const editor = {
      viewport: { scale: 1 },
      sceneData: {
        meta: {
          campAnchor: { ...center },
          campRadius: 300,
          campFenceShapes: { activeShapeId: 'square', shapes: [{ id: 'square', label: '方营', preset: 'square', vertices, gates: [0] }] }
        }
      },
      loadedImages: new Map(),
      assets: {
        getManifestImageEntry: () => Promise.resolve({ url: 'memory://fake' })
      },
      render: () => {},
      ui: {}
    };
    // 预置贴图缓存命中：editor.loadedImages 提供真实尺寸的桩 Image
    editor.loadedImages.set(wallStyle.imageId, makeImage(wallStyle.imageId));
    const controller = createBlueprintFenceEditor({
      getBlueprint: () => blueprint,
      getEditor: () => editor
    });
    const result = controller.getRenderItems(editor);
    assert.ok(result, '应返回渲染项集合');
    assert.ok(Array.isArray(result.items) && result.items.length >= 4, `至少 4 段，实际 ${result.items?.length}`);
    const expectedHeights = result.items.map(item => item.y);
    assert.ok(Math.min(...expectedHeights) >= result.bounds.minY, '渲染项 y 不小于环 bounds 顶');
    assert.ok(Math.max(...expectedHeights) <= result.bounds.maxY, '渲染项 y 不超过环 bounds 底');
    for (const item of result.items) {
      assert.equal(typeof item.draw, 'function', '每项携带绘制闭包');
      assert.ok(Number.isFinite(item.y), '基线 y 为有限数');
    }
  });

  it('城墙材质门贴图 = 城门门洞（关/开），其他材质用默认营门（关/开）', async () => {
    const {
      resolveFenceVisualSpec,
      DEFAULT_FENCE_STYLES,
      DEFAULT_FENCE_GATE_IMAGE_ID,
      DEFAULT_FENCE_GATE_OPEN_IMAGE_ID
    } = await import('../src/core/blueprint/BlueprintFenceGeometry.js');
    assert.equal(resolveFenceVisualSpec('cityWall').gateImageId, 'city.structure.gateArch');
    assert.equal(resolveFenceVisualSpec('cityWall').gateOpenImageId, 'city.structure.gateArchOpen');
    assert.equal(resolveFenceVisualSpec('cityWallSmall').gateImageId, 'city.structure.gateArch');
    assert.equal(resolveFenceVisualSpec('cityWallSmall').gateOpenImageId, 'city.structure.gateArchOpen');
    assert.equal(DEFAULT_FENCE_STYLES.cityWall.gateImageId, 'city.structure.gateArch');
    assert.equal(DEFAULT_FENCE_STYLES.cityWall.gateOpenImageId, 'city.structure.gateArchOpen');
    assert.equal(resolveFenceVisualSpec('wood').gateImageId, DEFAULT_FENCE_GATE_IMAGE_ID);
    assert.equal(resolveFenceVisualSpec('wood').gateOpenImageId, DEFAULT_FENCE_GATE_OPEN_IMAGE_ID);
    assert.equal(resolveFenceVisualSpec('stone').gateImageId, DEFAULT_FENCE_GATE_IMAGE_ID);
    assert.equal(resolveFenceVisualSpec('stone').gateOpenImageId, DEFAULT_FENCE_GATE_OPEN_IMAGE_ID);
    // 显式传参 gateImageId 仍可覆盖材质默认；未同时给 gateOpenImageId 时回退关门图（运行时旋门兜底）
    const customGate = resolveFenceVisualSpec('cityWallSmall', null, { gateImageId: 'custom.gate' });
    assert.equal(customGate.gateImageId, 'custom.gate');
    assert.equal(customGate.gateOpenImageId, 'custom.gate');
    assert.equal(
      resolveFenceVisualSpec('cityWallSmall', null, {
        gateImageId: 'custom.gate',
        gateOpenImageId: 'custom.gateOpen'
      }).gateOpenImageId,
      'custom.gateOpen'
    );
  });

  it('营门预览开关：默认关闭态，切换只重绘图不落盘；选中信息带关/开贴图', async () => {
    const { createBlueprintFenceEditor } = await import('../editor/BlueprintFencePreview.js');
    const { buildFencePresetVertices } = await import('../src/core/blueprint/BlueprintFenceGeometry.js');
    const center = { x: 640, y: 360 };
    const vertices = buildFencePresetVertices('square', { center, radius: 300 });
    const blueprint = {
      id: 'blueprint.camp.preview',
      blueprintType: 'camp',
      fenceDefaults: { style: 'wood', gateCount: 1, shapes: [] }
    };
    let renders = 0;
    const editor = {
      viewport: { scale: 1 },
      sceneData: {
        meta: {
          campAnchor: { ...center },
          campRadius: 300,
          campFenceShapes: { activeShapeId: 'square', shapes: [{ id: 'square', label: '方营', preset: 'square', vertices, gates: [0] }] }
        }
      },
      loadedImages: new Map(),
      assets: { getManifestImageEntry: () => Promise.resolve({ url: 'memory://fake' }) },
      ui: { updateObjectProperties: () => {} },
      render: () => { renders += 1; }
    };
    const controller = createBlueprintFenceEditor({
      getBlueprint: () => blueprint,
      getEditor: () => editor
    });
    assert.equal(controller.getGatePreviewOpen(), false, '默认按关门态预览');
    controller.setGatePreviewOpen(true);
    assert.equal(controller.getGatePreviewOpen(), true);
    assert.ok(renders > 0, '切换营门预览应触发画布重绘');
    const info = controller.getFenceSelectionInfo();
    assert.equal(info.gateImageId, 's12.structure.yamenGate');
    assert.equal(info.gateOpenImageId, 's12.structure.yamenGateOpen');
    controller.prepareDraft(blueprint, editor.sceneData);
    assert.equal(controller.getGatePreviewOpen(), false, '重新载入蓝图恢复关门预览');
  });

  it('点击命中：贴环布局对象（角楼/门楼）优先于栅栏环拦截', async () => {
    const { createBlueprintFenceEditor } = await import('../editor/BlueprintFencePreview.js');
    const { buildFencePresetVertices } = await import('../src/core/blueprint/BlueprintFenceGeometry.js');
    const center = { x: 640, y: 360 };
    const vertices = buildFencePresetVertices('square', { center, radius: 300 });
    const blueprint = {
      id: 'blueprint.fortress.test',
      blueprintType: 'fortress',
      fenceDefaults: { style: 'cityWallSmall', gateCount: 1, shapes: [] }
    };
    // 角楼脚点压在环边（西南边中点附近），模拟被栅栏挡住的位置
    const corner = [vertices[2][0] * 0.75 + vertices[3][0] * 0.25, vertices[2][1] * 0.75 + vertices[3][1] * 0.25];
    const towerRef = { type: 'ref', kind: 'building', id: 'fortress-tower-sw', x: corner[0], y: corner[1] };
    let hitObject = towerRef;
    const editor = {
      viewport: { scale: 1 },
      sceneData: {
        meta: {
          campAnchor: { ...center },
          campRadius: 300,
          campFenceShapes: { activeShapeId: 'square', shapes: [{ id: 'square', label: '城垣', preset: 'square', vertices, gates: [0] }] }
        }
      },
      loadedImages: new Map(),
      assets: { getManifestImageEntry: () => Promise.resolve({ url: 'memory://fake' }) },
      sceneDataLayers: [],
      interaction: { mode: 'select', isLinking: false },
      interactionModule: { getObjectAt: () => hitObject },
      selectedObjects: [],
      fenceSelection: null,
      ui: { updateObjectProperties: () => {} },
      render: () => {}
    };
    const controller = createBlueprintFenceEditor({
      getBlueprint: () => blueprint,
      getEditor: () => editor
    });
    // 栅栏手柄关：点在贴环角楼上 → 不消费事件（交回常规对象选择）
    controller.setEditMode(false);
    const onTower = controller.handleMouseDown({ button: 0 }, { x: corner[0], y: corner[1] - 30 });
    assert.equal(onTower, false, '点在贴环角楼上不应被栅栏拦截');
    assert.notEqual(editor.fenceSelection?.kind, 'blueprintFence', '不应选中栅栏环');
    // 同一位置没有布局对象时 → 命中栅栏墙体带，选中栅栏环
    hitObject = null;
    const onFence = controller.handleMouseDown({ button: 0 }, { x: corner[0], y: corner[1] - 30 });
    assert.equal(onFence, true, '点空栅栏墙身应选中栅栏环');
    assert.equal(editor.fenceSelection?.kind, 'blueprintFence');
  });

  it('mergeFenceStyles：内容库 fenceStyles 覆盖内置美术，运行时仅叠加 costs，自定义材质可解析', async () => {
    const {
      mergeFenceStyles,
      resolveFenceVisualSpec,
      DEFAULT_FENCE_STYLES
    } = await import('../src/core/blueprint/BlueprintFenceGeometry.js');
    const libraryStyles = [
      {
        id: 'wood',
        name: '木栅栏（换图）',
        imageId: 'custom.wall.new',
        gateImageId: 'custom.gate.new',
        gateOpenImageId: 'custom.gate.open.new',
        width: 160,
        height: 112,
        segmentLength: 120,
        thickness: 14,
        maxHp: 200
      },
      {
        id: 'palaceWall',
        name: '宫墙',
        imageId: 'city.structure.wall',
        gateImageId: 'city.structure.gateArch',
        gateOpenImageId: 'city.structure.gateArchOpen',
        width: 180,
        height: 110,
        segmentLength: 150,
        thickness: 30,
        maxHp: 900
      },
      {
        id: 'gateOnly',
        name: '仅配关门图',
        imageId: 's10.construction.simpleWall',
        gateImageId: 'custom.gate.only',
        width: 150,
        height: 100,
        segmentLength: 110,
        thickness: 12,
        maxHp: 100
      }
    ];
    const runtimeOverrides = {
      wood: { costs: [{ itemId: 'resource.wood', quantity: 24 }] },
      cityWall: { maxHp: 650 }
    };
    const merged = mergeFenceStyles(libraryStyles, runtimeOverrides);
    // 内容库覆盖内置默认（imageId/name/尺寸/血量）
    assert.equal(merged.wood.imageId, 'custom.wall.new');
    assert.equal(merged.wood.gateImageId, 'custom.gate.new');
    assert.equal(merged.wood.gateOpenImageId, 'custom.gate.open.new');
    assert.equal(merged.wood.name, '木栅栏（换图）');
    assert.equal(merged.wood.width, 160);
    assert.equal(merged.wood.height, 112);
    // 运行时覆盖水印不影响贴图字段，并保留附加字段 costs
    assert.deepEqual(merged.wood.costs, [{ itemId: 'resource.wood', quantity: 24 }]);
    // 仅给数值覆盖的材质不清空内置/内容库贴图字段（含开门贴图）
    assert.equal(merged.cityWall.maxHp, 650);
    assert.equal(merged.cityWall.imageId, DEFAULT_FENCE_STYLES.cityWall.imageId);
    assert.equal(merged.cityWall.gateImageId, DEFAULT_FENCE_STYLES.cityWall.gateImageId);
    assert.equal(merged.cityWall.gateOpenImageId, DEFAULT_FENCE_STYLES.cityWall.gateOpenImageId);
    // 内容库新增的自定义材质进入合并表，并可由 resolveFenceVisualSpec 解析
    assert.ok(merged.palaceWall, '自定义材质应进入合并表');
    const customSpec = resolveFenceVisualSpec('palaceWall', libraryStyles);
    assert.equal(customSpec.styleKey, 'palaceWall');
    assert.equal(customSpec.name, '宫墙');
    assert.equal(customSpec.imageId, 'city.structure.wall');
    assert.equal(customSpec.gateImageId, 'city.structure.gateArch');
    assert.equal(customSpec.gateOpenImageId, 'city.structure.gateArchOpen');
    assert.equal(customSpec.segmentLength, 150);
    assert.equal(customSpec.maxHp, 900);
    // 仅覆盖 gateImageId 未给 gateOpenImageId：不沿用内置开门图，开门态回退关门图（运行时旋门兜底）
    const gateOnlySpec = resolveFenceVisualSpec('gateOnly', libraryStyles);
    assert.equal(gateOnlySpec.gateImageId, 'custom.gate.only');
    assert.equal(gateOnlySpec.gateOpenImageId, 'custom.gate.only');
    // 未声明材质回退 wood（wood 已由内容库覆盖）
    const fallback = resolveFenceVisualSpec('notExist', libraryStyles);
    assert.equal(fallback.styleKey, 'wood');
    assert.equal(fallback.imageId, 'custom.wall.new');
  });

  it('getBlueprintFenceStyleOptions：下拉选项来自内容库 fenceStyles（含自定义材质、内置兜底）', async () => {
    const { getBlueprintFenceStyleOptions } = await import('../editor/BlueprintFencePreview.js');
    const options = getBlueprintFenceStyleOptions([
      { id: 'wood', name: '木栅栏' },
      { id: 'palaceWall', name: '宫墙' }
    ]);
    const keys = options.map(option => option.key);
    assert.ok(keys.includes('wood'), '内容库材质在选项中');
    assert.ok(keys.includes('palaceWall'), '自定义材质在选项中');
    assert.ok(keys.includes('cityWallSmall'), '内置材质兜底仍在选项中');
    assert.equal(options.find(option => option.key === 'palaceWall').label, '宫墙');
    // 无内容库时仍能列出内置材质
    const fallbackOptions = getBlueprintFenceStyleOptions(null);
    assert.ok(fallbackOptions.length >= 6);
  });

  it('营地标准预设：直营细长六边梭、偃月营细长新月，全部标准营型默认左下+右下双门', async () => {
    const {
      buildNormalizedFencePresetVertices,
      FENCE_PRESET_DEFAULT_GATES,
      FENCE_SHAPE_PRESET_LIST
    } = await import('../src/core/blueprint/BlueprintFenceGeometry.js');
    const bbox = (verts) => {
      const xs = verts.map(entry => entry[0]);
      const ys = verts.map(entry => entry[1]);
      return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    };
    const straight = buildNormalizedFencePresetVertices('straight');
    assert.equal(straight.length, 6, '直营为两端收尖的细长六边形');
    const straightBox = bbox(straight);
    assert.ok(straightBox.width / straightBox.height > 3, `直营应更细长（当前宽高比 ${straightBox.width.toFixed(2)}/${straightBox.height.toFixed(2)}）`);
    const yanyue = buildNormalizedFencePresetVertices('yanyue');
    assert.ok(yanyue.length >= 12, '偃月营为多段新弧（新月轮廓）');
    const yanyueBox = bbox(yanyue);
    assert.ok(yanyueBox.width / yanyueBox.height > 2.4, `偃月营应更细长如月亮（当前宽高比 ${yanyueBox.width.toFixed(2)}/${yanyueBox.height.toFixed(2)}）`);
    for (const preset of FENCE_SHAPE_PRESET_LIST) {
      const gates = FENCE_PRESET_DEFAULT_GATES[preset.id];
      assert.equal(gates.length, 2, `${preset.id} 默认应有左下和右下两个营门`);
      assert.equal(new Set(gates).size, 2, `${preset.id} 两个营门应落在不同边`);
    }
  });

  it('营地栅栏门洞引导：环外小兵沿外围绕行开放营门进环；同侧或关门返回 null', async () => {
    const {
      buildNormalizedFencePresetVertices,
      planRingSegments,
      FENCE_PRESET_DEFAULT_GATES
    } = await import('../src/core/blueprint/BlueprintFenceGeometry.js');
    const {
      segmentColliderPolygon,
      isPointInFenceRing,
      resolveCampFenceNavigationRoute
    } = await import('../example/sanguo_zhangjiao/systems/CampFenceRing.js');
    const vertices = buildNormalizedFencePresetVertices('square').map(([x, y]) => [x * 540, y * 540]);
    const gateEdge = FENCE_PRESET_DEFAULT_GATES.square[0];
    const plan = planRingSegments({
      vertices,
      segmentLength: 110,
      gateEdges: [gateEdge],
      gateLength: 110 * 1.8
    });
    const colliders = plan.segments.map(segment => segmentColliderPolygon(segment, 12));
    const gates = plan.gates.map(gate => ({ segId: 'gate', x: gate.x, y: gate.y, angle: gate.angle }));
    const from = { x: 0, y: -540 };
    const to = { x: 0, y: 0 };
    const route = resolveCampFenceNavigationRoute({ from, to, vertices, gates, colliders });
    assert.ok(route && route.points.length >= 3, '跨环引导应给出绕行+穿门路点');
    const last = route.points[route.points.length - 1];
    assert.equal(isPointInFenceRing(vertices, last.x, last.y), true, '终点站位应在栅栏环内');
    // 同侧不绕门
    assert.equal(resolveCampFenceNavigationRoute({
      from, to: { x: 0, y: -600 }, vertices, gates, colliders
    }), null);
    // 无开放营门（全关）不给出引导
    assert.equal(resolveCampFenceNavigationRoute({
      from, to, vertices, gates: [], colliders
    }), null);
  });
});
