/**
 * WorldMapFog.test.js
 * M3 模块 C 战略大地图 UI 情报迷雾测试（编写落盘，不自动执行）：
 * - WorldMapRenderer：墨雾像素 alpha（已探索=0、未探索=unexploredMapAlpha）、单次 drawImage、
 *   站点未探索不画图标、四處 _armies 循环（路线/粮道/旗子/鹰眼）按 _fogView 过滤、残影只取 view.x/y、详情脱敏；
 * - WorldMapPanel：_refreshArmies 不改 marker.x/y 而附 _fogView、失去 live 自动解锁且只提示一次、
 *   点选/循环/外部跳转过滤残影与隐藏军团、attack 菜单与目标点击拦截（残影 false、固定已探索城池 true）；
 * - WorldMapHitTest.findMarker 可选 canHit 谓词（不传参保持原行为）。
 *
 * 全部使用原型桩 + 轻量 mock ctx，Node 环境无 document 依赖。
 */

import { describe, it, expect, vi } from 'vitest';
import { WorldMapRenderer, fillStrategicFogImageData } from './WorldMapRenderer.js';
import { WorldMapPanel } from './WorldMapPanel.js';
import { findMarker } from './WorldMapHitTest.js';
import { FogOfWarSystem } from '../systems/fog/FogOfWarSystem.js';

function createMockCtx() {
  const calls = { drawImage: [], fillText: [], fillRect: [], arc: [], ellipse: [], stroke: 0, fill: 0, lineTo: [] };
  const stack = [];
  const state = { _alpha: 1, _comp: 'source-over', _filter: 'none' };
  return {
    calls,
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'middle', lineDash: [],
    get globalAlpha() { return state._alpha; },
    set globalAlpha(v) { state._alpha = v; },
    get globalCompositeOperation() { return state._comp; },
    set globalCompositeOperation(v) { state._comp = v; },
    get filter() { return state._filter; },
    set filter(v) { state._filter = v; },
    save() { stack.push({ ...state }); },
    restore() { const s = stack.pop(); if (s) { state._alpha = s._alpha; state._comp = s._comp; state._filter = s._filter; } },
    beginPath() {}, closePath() {}, moveTo() {}, lineTo(x, y) { calls.lineTo.push([x, y]); },
    arcTo() {}, roundRect() {},
    quadraticCurveTo() {}, rect() {}, clip() {}, translate() {}, scale() {}, rotate() {}, setLineDash() {},
    fill() { calls.fill += 1; }, stroke() { calls.stroke += 1; },
    arc(x, y, r) { calls.arc.push({ x, y, r }); },
    ellipse(x, y, rx, ry) { calls.ellipse.push({ x, y, rx, ry }); },
    fillRect(x, y, w, h) { calls.fillRect.push({ x, y, w, h }); },
    strokeRect() {},
    fillText(text, x, y) { calls.fillText.push(String(text)); },
    measureText(text) { return { width: String(text).length * 7 }; },
    drawImage(...args) { calls.drawImage.push(args); },
    createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; },
    putImageData() {}
  };
}

function createFogSystemForTests() {
  const state = { armies: [] };
  const fog = new FogOfWarSystem({
    projectConfig: {
      enabled: true,
      mode: 'visual',
      cellSize: 64,
      strategic: {
        enabled: true,
        playerIntelRadius: 100,
        bannerIntelRadius: 100,
        armyIntelRadius: 100,
        structureIntelRadius: 100,
        updateHz: 5,
        intelFreshSeconds: 60,
        intelStaleSeconds: 240,
        unexploredMapAlpha: 0.75,
        showStaleCountPrefix: '~'
      }
    },
    getPlayerEntity: () => ({
      type: 'player', factionId: 'pf', faction: 'pf',
      getComponent: name => (name === 'transform' ? { position: { x: 0, y: 0 } } : null)
    })
  });
  fog.activateRegion('main', { left: 0, top: 0, right: 6400, bottom: 6400 });
  fog.setStrategicIntelContext(() => ({
    playerFactionId: 'pf',
    armies: state.armies,
    structures: [],
    banners: []
  }));
  return { fog, state };
}

function createPanelStub(fog) {
  const panel = Object.create(WorldMapPanel.prototype);
  const player = { id: 'p-army', factionId: 'pf', position: { x: 50, y: 50 }, roster: { unitIds: ['a', 'b'], dead: [] }, scouting: { hiddenCount: 2 } };
  const enemy = { id: 'e-army', factionId: 'bandit', position: { x: 80, y: 60 }, roster: { unitIds: Array.from({ length: 30 }, (_, i) => `u${i}`), dead: [] }, route: { points: [{ x: 80, y: 60 }, { x: 120, y: 120 }] }, order: { type: 'move' } };
  panel._providers = {
    getPlayerFactionId: () => 'pf',
    getArmyStates: () => [player, enemy],
    getArmySummary: () => ({ name: '敌军', supplyLane: { status: 'open' }, supplyDays: 9, units: [] }),
    getSupplyStock: () => ({ food: 500 })
  };
  panel._armies = [];
  panel._logicNodes = [];
  panel._cities = [];
  panel._npcs = [];
  panel._selection = new Set();
  panel._selected = null;
  panel._overlay = null;
  panel._selectionExpanded = false;
  panel._pendingBatchOrder = null;
  panel._deployMenuOpen = false;
  panel._awaitTargetOrder = null;
  panel._pendingOrder = null;
  panel._mapWidth = 6400;
  panel._mapHeight = 6400;
  panel._baseMapWidth = 6400;
  panel._mapToast = null;
  panel._viewport = { left: 0, top: 0, width: 1280, height: 720 };
  panel.visible = true;
  panel._ring = { visible: false, close: vi.fn(), open: vi.fn(), activeTab: 'orders', hitTest: () => null, setActiveTab: vi.fn(), setTabs: vi.fn() };
  panel._refreshCities = () => {};
  panel._refreshLogicNodes = () => {};
  panel._refreshNpcs = () => {};
  panel._rebuildStaticCache = () => {};
  panel._clampScroll = () => {};
  panel._previewDirty = false;
  panel._showMapToast = vi.fn();
  panel.onCommand = vi.fn(() => ({ ok: true }));
  panel.onCancelOrder = vi.fn();
  panel.fogOfWarProvider = fog ? () => fog : null;
  panel.worldToMap = (x, y) => ({ x, y });
  panel.mapToScreen = (x, y) => ({ x, y });
  panel._inViewport = () => true;
  panel._minimapHitAt = () => null;
  panel._drawerHitAt = () => null;
  panel._selectionBarHitAt = () => null;
  panel._overlayRect = () => ({ x: 20, y: 20, w: 320, h: 256 });
  panel._armyOrderText = army => (army.order?.type === 'move' ? '行军' : '待命');
  panel._renderer = new WorldMapRenderer(panel);
  return { panel, player, enemy };
}

describe('WorldMapRenderer 模块 C 墨雾与脱敏', () => {
  it('fillStrategicFogImageData：未探索格 alpha=round(0.75*255)、已探索格 alpha=0', () => {
    const explored = new Uint8Array([0, 1, 1, 0]);
    const data = new Uint8ClampedArray(16);
    fillStrategicFogImageData(data, explored, 4, [10, 14, 22], 0.75);
    expect(data[3]).toBe(Math.round(0.75 * 255));
    expect(data[0]).toBe(10);
    expect(data[4 + 3]).toBe(0);  // 第 2 格已探索完全透明
    expect(data[8 + 3]).toBe(0);  // 第 3 格已探索
    expect(data[12 + 3]).toBe(Math.round(0.75 * 255));
  });

  it('_renderStrategicFogLayer 每帧仅 1 次 9 参 drawImage，不碰 filter/destination-out，off 不画', () => {
    const { fog } = createFogSystemForTests();
    const panel = { worldToMap: (x, y) => ({ x, y }), mapToScreen: (x, y) => ({ x, y }), _getFogSystem: () => fog };
    const renderer = new WorldMapRenderer(panel);
    // 预置离屏 canvas 桩（绕过 Node 无 document）
    const fogCtx = { createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn() };
    renderer._fogCanvas = { width: 0, height: 0, getContext: () => fogCtx };
    renderer._fogCtx = fogCtx;
    renderer._fogWidth = -1; // 强制按当前网格尺寸重建 ImageData

    const ctx = createMockCtx();
    renderer._renderStrategicFogLayer(ctx);
    expect(ctx.calls.drawImage.length).toBe(1);
    expect(ctx.calls.drawImage[0].length).toBe(9);
    expect(fogCtx.putImageData.mock.calls.length).toBe(1); // 像素已同步写入

    // exploredRevision 未变再画一帧：不重写像素但照画 1 次 drawImage
    renderer._renderStrategicFogLayer(ctx);
    expect(ctx.calls.drawImage.length).toBe(2);
    expect(fogCtx.putImageData.mock.calls.length).toBe(1);
    expect(ctx.filter).toBe('none');
    expect(ctx.globalCompositeOperation).toBe('source-over');
  });

  it('四处 _armies 循环：残影/隐藏不画路线与粮道，旗子与残影位置严格用 view.x/y', () => {
    const { fog } = createFogSystemForTests();
    // 先用 (100,100) 点亮快照再拉开距离制造 snapshot（手动构造 _fogView 即可测纯渲染规则）
    const view = { mode: 'snapshot', x: 200, y: 300, aliveCount: 88, isStale: false, orderKind: 'move' };
    const hiddenView = { mode: 'hidden', x: 500, y: 500, aliveCount: 10 };
    const panel = {
      _logicNodes: [],
      _armies: [
        { id: 'snap', kind: 'army', name: '山贼', factionId: 'bandit', x: 9999, y: 9999, aliveCount: 500, route: { points: [{ x: 9999, y: 9999 }, { x: 9990, y: 9990 }] }, order: { pendingEncounter: {} }, _fogView: view },
        { id: 'hid', kind: 'army', name: '隐军', factionId: 'bandit', x: 1111, y: 1111, aliveCount: 100, route: { points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }, _fogView: hiddenView }
      ],
      _selected: null,
      _armySummaryFor: () => ({ name: '山贼', supplyLane: { status: 'open' }, supplyPathNodes: [{ x: 0, y: 0 }] }),
      worldToMap: (x, y) => ({ x, y }),
      mapToScreen: (x, y) => ({ x, y }),
      _inViewport: () => true,
      _getFogSystem: () => fog
    };
    const renderer = new WorldMapRenderer(panel);
    panel._markerScreen = m => ({ x: m.x, y: m.y });

    const routeCtx = createMockCtx();
    renderer._renderArmyRoutes(routeCtx);
    expect(routeCtx.calls.lineTo.length).toBe(0); // 残影与隐藏都不画路线
    expect(routeCtx.calls.arc.length).toBe(0);    // 也不画终点圈

    const laneCtx = createMockCtx();
    renderer._renderSupplyLanes(laneCtx);
    expect(laneCtx.calls.lineTo.length).toBe(0);  // 残影与隐藏不泄露粮道线

    const flagCtx = createMockCtx();
    renderer._renderArmyFlags(flagCtx);
    // 只有 snapshot 旗被画：文字含 ~88（不带实时 500），位置在 view (200,300) 附近而非 9999
    expect(flagCtx.calls.fillText.length).toBe(1);
    expect(flagCtx.calls.fillText[0]).toContain('~88');
    expect(flagCtx.calls.fillText[0]).not.toContain('500');
    expect(flagCtx.calls.fillText[0]).not.toContain('伏兵');
    // 绘制的是 view 坐标附近的旗面与文字，绝无 9999 坐标绘制
    expect(flagCtx.calls.arc.every(a => a.x < 1000)).toBe(true);
    expect(flagCtx.calls.arc.some(a => Math.abs(a.x - 200) <= 4 && Math.abs(a.y - 300) <= 4 && a.r === 3)).toBe(true); // 3px 灰锚点
    expect(flagCtx.calls.arc.some(a => a.r === 13)).toBe(false); // 不画交战红环(13px)
  });

  it('未探索静态节点与旧城池图标不绘制，探索后绘制且归属色实时', () => {
    let explored = false;
    const fakeFog = {
      isExplored: () => explored
    };
    const panel = {
      _logicNodes: [{ id: 'c1', kind: 'city', name: '洛阳', factionId: 'han_government', x: 300, y: 300 }],
      _cities: [],
      _providers: { getSupplyStock: () => ({ food: 999 }) },
      _markerScreen: m => ({ x: m.x, y: m.y }),
      _inViewport: () => true,
      _getFogSystem: () => fakeFog
    };
    const renderer = new WorldMapRenderer(panel);
    const ctx1 = createMockCtx();
    renderer._renderLogicMarkers(ctx1);
    expect(ctx1.calls.fillRect.length).toBe(0);
    expect(ctx1.calls.fillText.length).toBe(0);

    explored = true;
    const ctx2 = createMockCtx();
    renderer._renderLogicMarkers(ctx2);
    expect(ctx2.calls.fillRect.length).toBeGreaterThanOrEqual(1);
    expect(ctx2.calls.fillText.some(t => t.includes('洛阳'))).toBe(true);
  });

  it('详情卡脱敏：敌方 live 隐去伏兵隐匿与可支天数，残影显示约数与「情报残影」且无下达指令按钮', () => {
    const fog = { config: { strategic: { showEnemyHiddenCount: false, showStaleCountPrefix: '~' } } };
    const panel = {
      _armies: [],
      _overlay: { armyId: 'e1' },
      _overlayRects: [],
      _overlayRect: () => ({ x: 10, y: 10, w: 320, h: 300 }),
      _armySummaryFor: () => ({
        name: '黄巾军', commanderText: '张梁', capacity: 200, units: [{ label: '刀兵', count: 100 }],
        stanceLabel: '进攻', supplyLane: { status: 'open' }, supplyDays: 12
      }),
      _armyOrderText: () => '行军 → 某地',
      _getFogSystem: () => fog,
      _isOwnArmyMarker: m => m.factionId === 'pf'
    };
    const renderer = new WorldMapRenderer(panel);

    // 1) 敌方 live
    const liveArmy = {
      id: 'e1', name: '黄巾军', factionId: 'bandit', x: 10, y: 10, aliveCount: 80, deadCount: 20, hiddenCount: 15,
      order: { type: 'move' },
      _fogView: { mode: 'live', x: 10, y: 10, aliveCount: 80, isStale: false, canAttack: true, showDetails: true }
    };
    panel._armies = [liveArmy];
    const liveCtx = createMockCtx();
    renderer._renderArmyOverlay(liveCtx);
    const liveText = liveCtx.calls.fillText.join('|');
    expect(liveText).not.toContain('伏兵 15 隐匿');
    expect(liveText).toContain('存粮不明');
    expect(liveText).not.toContain('存粮可支 12');
    expect(liveText).toContain('下达指令');

    // 开启 showEnemyHiddenCount 后恢复显示
    fog.config.strategic.showEnemyHiddenCount = true;
    const liveCtx2 = createMockCtx();
    renderer._renderArmyOverlay(liveCtx2);
    expect(liveCtx2.calls.fillText.join('|')).toContain('伏兵 15 隐匿');
    fog.config.strategic.showEnemyHiddenCount = false;

    // 2) 敌方 snapshot 残影
    const snapArmy = {
      ...liveArmy, x: 8888, aliveCount: 999,
      _fogView: { mode: 'snapshot', x: 100, y: 100, aliveCount: 66, ageSeconds: 70, orderKind: 'move', isStale: true, canAttack: false, showDetails: false }
    };
    panel._armies = [snapArmy];
    panel._overlayRects = [];
    const snapCtx = createMockCtx();
    renderer._renderArmyOverlay(snapCtx);
    const snapText = snapCtx.calls.fillText.join('|');
    expect(snapText).toContain('情报残影');
    expect(snapText).toContain('~66');
    expect(snapText).toContain('最后侦察于 70 秒前');
    expect(snapText).not.toContain('999');
    expect(snapText).not.toContain('伏兵');
    expect(snapText).toContain('情报不足');
    expect(snapText).toContain('最后已知：行军');
    expect(snapText).toContain('粮道未侦察');
    expect(snapText).not.toContain('下达指令');
    expect(panel._overlayRects.some(r => r.type === 'order')).toBe(false);

    // 3) 己方（_fogView live）保留全部信息与指令按钮
    const ownArmy = {
      ...liveArmy, id: 'o1', factionId: 'pf', hiddenCount: 5,
      _fogView: { mode: 'live', x: 10, y: 10, aliveCount: 80, isStale: false, canAttack: true, showDetails: true }
    };
    panel._overlay = { armyId: 'o1' };
    panel._armies = [ownArmy];
    panel._overlayRects = [];
    const ownCtx = createMockCtx();
    renderer._renderArmyOverlay(ownCtx);
    const ownText = ownCtx.calls.fillText.join('|');
    expect(ownText).toContain('伏兵 5 隐匿');
    expect(ownText).toContain('存粮可支 12');
    expect(ownText).toContain('下达指令');
  });
});

describe('WorldMapPanel 与 WorldMapHitTest 情报交互收口', () => {
  it('_refreshArmies 保留 marker 真实 x/y 并挂 _fogView；选中敌军从 live 变非 live 自动解锁且只提示一次', () => {
    const { fog, state } = createFogSystemForTests();
    // 主角在 (0,0) 战略情报半径 100；敌军初始在 (60,60) 距主角 <100 实时可见
    const enemyState = { id: 'e-live', kind: 'army', factionId: 'bandit', position: { x: 60, y: 60 }, roster: { unitIds: ['1', '2'] } };
    state.armies = [enemyState];
    const { panel } = createPanelStub(fog);
    panel._providers.getArmyStates = () => [enemyState];

    panel._refreshArmies();
    expect(panel._armies.length).toBe(1);
    const liveMarker = panel._armies[0];
    expect(liveMarker._fogView?.mode).toBe('live');
    panel._selected = liveMarker; // 玩家正选中该敌军查看

    // 敌军移动到远处 (3000,3000) 脱离战略视野（由于已探索过该点且刚侦察到，应变为 snapshot 冻结旧坐标）
    enemyState.position.x = 3000;
    enemyState.position.y = 3000;
    panel._refreshArmies();

    const snapMarker = panel._armies[0];
    expect(snapMarker._fogView?.mode).toBe('snapshot');
    expect(snapMarker._fogView.x).toBe(60);      // 冻结最后侦察坐标
    expect(snapMarker._fogView.y).toBe(60);
    expect(snapMarker.x).toBe(3000);              // marker 真实坐标绝不被覆盖
    expect(snapMarker.y).toBe(3000);
    expect(panel._selected).toBe(null);           // 自动取消选中/解锁
    expect(panel._showMapToast).toHaveBeenCalledTimes(1);
    expect(panel._showMapToast.mock.calls[0][0]).toContain('目标脱离侦察');

    // 再次刷新（敌军仍 snapshot）：不重复弹提示
    panel._refreshArmies();
    expect(panel._showMapToast).toHaveBeenCalledTimes(1);
  });

  it('_markerAt / findMarker(canHit) / _cycleArmyMarker / selectMarkerById 均过滤残影、隐藏与未探索站点', () => {
    const fog = {
      isStrategicActive: () => true,
      isExplored: (x) => x < 1000
    };
    const { panel } = createPanelStub(fog);
    panel._armies = [
      { id: 'own', kind: 'army', factionId: 'pf', x: 50, y: 50, _fogView: { mode: 'live' } },
      { id: 'snap', kind: 'army', factionId: 'bandit', x: 9000, y: 9000, _fogView: { mode: 'snapshot', x: 200, y: 200 } },
      { id: 'hid', kind: 'army', factionId: 'bandit', x: 300, y: 50, _fogView: { mode: 'hidden' } },
      { id: 'live', kind: 'army', factionId: 'bandit', x: 400, y: 50, _fogView: { mode: 'live' } }
    ];
    panel._logicNodes = [
      { id: 'n-unexplored', kind: 'city', x: 2000, y: 50 }, // x>=1000 未探索
      { id: 'n-explored', kind: 'city', x: 500, y: 50 }
    ];
    panel._cities = [];
    panel._npcs = [];
    panel._refreshArmies = () => {}; // 冻结本用例手工准备的数据，避免 selectMarkerById 触发 provider 重刷

    // 点残影 snapshot 坐标处 → 点不到 snap（附近只有别的非重叠标记）
    expect(panel._markerAt(200, 200)).toBe(null);
    // 点真实 x/y（9000,9000）也点不到（且超视野测试半径仅比距离）
    expect(panel._markerAt(400, 50)?.id).toBe('live');
    expect(panel._markerAt(2000, 50)).toBe(null); // 未探索站点不可点

    // findMarker 直接传 canHit 与 不传参对比（同用残影显示坐标投影作对照）
    const markers = panel._armies;
    const projectView = m => ({
      x: m._fogView?.mode === 'snapshot' ? m._fogView.x : m.x,
      y: m._fogView?.mode === 'snapshot' ? m._fogView.y : m.y
    });
    expect(findMarker(markers, projectView, 200, 200, 20)).not.toBe(null); // 不传 canHit：旧行为可命中残影投影点
    const hitViaPredicate = findMarker(markers, projectView, 200, 200, 20, {
      canHit: m => panel._isMarkerFogClickable(m)
    });
    expect(hitViaPredicate).toBe(null);

    // LB/RB 循环只在 own / live 之间轮转（4 个里只留 own 与 live 两个）
    const cycledIds = new Set();
    for (let i = 0; i < 6; i += 1) {
      panel._cycleArmyMarker(1);
      if (panel._selected) cycledIds.add(panel._selected.id);
    }
    expect(cycledIds.has('snap')).toBe(false);
    expect(cycledIds.has('hid')).toBe(false);
    expect(cycledIds.has('own') || cycledIds.has('live')).toBe(true);

    // selectMarkerById 不允许跳到隐藏敌军位置
    expect(panel.selectMarkerById('army', 'hid')).toBe(false);
    expect(panel.selectMarkerById('army', 'live')).toBe(true);
  });

  it('attack 目标判定：残影不可 attack 且菜单不生成 attack 项；已探索固定城池允许 attack；残影点击消费被拦截', () => {
    const fog = {
      isStrategicActive: () => true,
      isExplored: (x) => x < 1000,
      config: { enabled: true, strategic: { enabled: true } }
    };
    const { panel } = createPanelStub(fog);
    const snapMarker = { id: 'e-snap', kind: 'army', factionId: 'bandit', x: 800, y: 800, _fogView: { mode: 'snapshot', x: 500, y: 500, canAttack: false } };
    const liveMarker = { id: 'e-live', kind: 'army', factionId: 'bandit', x: 300, y: 300, _fogView: { mode: 'live', x: 300, y: 300, canAttack: true } };
    const exploredCity = { id: 'city1', kind: 'city', x: 600, y: 600 };
    const unexploredCity = { id: 'city2', kind: 'city', x: 2000, y: 2000 };

    expect(panel._isAttackOrderTargetAllowed(snapMarker)).toBe(false);
    expect(panel._isAttackOrderTargetAllowed(liveMarker)).toBe(true);
    expect(panel._isAttackOrderTargetAllowed(exploredCity)).toBe(true);
    expect(panel._isAttackOrderTargetAllowed(unexploredCity)).toBe(false);

    // 指令环菜单项生成过滤
    const fakeTabs = [{ key: 'expedition', items: [{ key: 'move' }, { key: 'attack' }] }];
    const filteredSnap = panel._filterAttackMenuItems(fakeTabs, snapMarker);
    expect(filteredSnap[0].items.some(i => i.key === 'attack')).toBe(false);
    const keptCity = panel._filterAttackMenuItems(fakeTabs, exploredCity);
    expect(keptCity[0].items.some(i => i.key === 'attack')).toBe(true);

    // 外部「出征→攻击」beginTargetOrder 链（LegionPanel 与 S02 军令共用此入口）
    panel._armies = [snapMarker, liveMarker];
    panel._logicNodes = [exploredCity];
    panel._visibleSetup = true;
    // 直接设置 _awaitTargetOrder 模拟已打开大地图并处于 attack 待选目标态
    panel._awaitTargetOrder = { unitId: 'own-1', order: 'attack', label: '攻击' };
    panel._handleMarkerClick(snapMarker); // 对残影下 attack → 被拦
    expect(panel.onCommand).not.toHaveBeenCalled();
    expect(panel._awaitTargetOrder).not.toBe(null); // 保持选目标态供改选其他目标

    panel._handleMarkerClick(liveMarker); // 对实时可见敌军下 attack → 放行
    expect(panel.onCommand).toHaveBeenCalledTimes(1);
    expect(panel.onCommand.mock.calls[0][0].key).toBe('attack');
    expect(panel._awaitTargetOrder).toBe(null);

    // 固定已探索城池允许 attack（绕过 _fogView.canAttack）
    panel._awaitTargetOrder = { unitId: 'own-1', order: 'attack', label: '攻击' };
    panel._handleMarkerClick(exploredCity);
    expect(panel.onCommand).toHaveBeenCalledTimes(2);

    // 未探索固定站点不允许锁定 attack
    panel._awaitTargetOrder = { unitId: 'own-1', order: 'attack', label: '攻击' };
    panel._handleMarkerClick(unexploredCity);
    expect(panel.onCommand).toHaveBeenCalledTimes(2);
  });

  it('模块 C 未开启（fog 为 null）时面板与命中完全保持原行为', () => {
    const { panel } = createPanelStub(null);
    panel._providers.getArmyStates = () => [
      { id: 'any', factionId: 'bandit', position: { x: 300, y: 300 }, roster: { unitIds: ['1'] } }
    ];
    panel._refreshArmies();
    expect(panel._armies[0]._fogView).toBe(null);
    expect(panel._markerAt(300, 300)?.id).toBe('any');
    expect(panel._isAttackOrderTargetAllowed({ id: 'x', kind: 'army', factionId: 'bandit' })).toBe(true);
  });
});
