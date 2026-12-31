/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { HudIconPainter } from './HudIconPainter.js';
import { SUPPLY_LANE_LABELS } from '../systems/ArmyProject.js';
import { buildSelectionBarButtons } from './WorldMapCommandController.js';
import { isWorldMapBackgroundFile, normalizeWorldMapBackgroundPath, resolveWorldMapBackgroundTilePath } from '../core/world/WorldMapBackground.js';

/** 据点类型中文名（抽屉列表/详情用）。 */
const NODE_KIND_LABELS = Object.freeze({
  city: '城池',
  pass: '关隘',
  bridge: '桥梁',
  ferry: '渡口',
  junction: '岔口',
  camp: '军营',
  granary: '粮仓',
  field: '田地',
  banditLair: '贼寨',
  village: '村落'
});
/** 围城阶段文案（与军团浮层一致）。 */
const SIEGE_PHASE_LABELS = Object.freeze({
  approach: '兵临城下',
  wall: '拆城墙',
  wallBreached: '城墙已破',
  firstLanding: '先登攻墙',
  gate: '攻城门',
  city: '城内巷战'
});
const RESOURCE_SHORT_LABELS = Object.freeze({ food: '粮', coin: '钱', wood: '木', iron: '铁' });
/** 大地图右上角资源栏顺序与数值字段（小图标 + 数字）。 */
const MAP_RESOURCE_BAR_ITEMS = Object.freeze([
  Object.freeze({ key: 'food', field: 'food' }),
  Object.freeze({ key: 'copper', field: 'copper' }),
  Object.freeze({ key: 'merit', field: 'merit' }),
  Object.freeze({ key: 'reserve', field: 'reserve' })
]);
const MAP_RESERVE_DEFAULT_BREAKDOWN = Object.freeze([
  Object.freeze({ key: 'devout_villager', label: '虔诚的村民' }),
  Object.freeze({ key: 'devout_citizen', label: '虔诚的市民' }),
  Object.freeze({ key: 'farmer', label: '种田农民' }),
  Object.freeze({ key: 'artisan', label: '手工工匠' })
]);

/** 千分位格式化（确定性实现，不依赖运行环境 locale）。 */
function formatMapResourceCount(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 按像素宽度折行（中文逐字友好，英文短词随字符自然折行）。 */
function wrapMapTooltipText(ctx, text, maxWidth) {
  const str = String(text || '');
  if (!str) return [];
  const lines = [];
  let line = '';
  for (const ch of str) {
    const next = line + ch;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = ch;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** 资源栏小图标（纯色+描边轻量矢量画法，无渐变分配，手绘金棕轮廓风格统一）。 */
function drawMapResourceIcon(ctx, key, cx, cy, size) {
  const k = size / 22;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (key === 'food') {
    // 粮袋：袋口折边 + 袋身 + 绑绳 + 禾苗纹
    ctx.beginPath();
    ctx.moveTo(-3.2, -9.6);
    ctx.lineTo(3.2, -9.6);
    ctx.lineTo(4.7, -4.6);
    ctx.lineTo(-4.7, -4.6);
    ctx.closePath();
    ctx.fillStyle = '#cfa14c';
    ctx.fill();
    ctx.strokeStyle = '#4a3210';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-4.8, -4.6);
    ctx.quadraticCurveTo(-10.4, -1.4, -8.7, 5.2);
    ctx.quadraticCurveTo(-6.5, 9.8, 0, 9.8);
    ctx.quadraticCurveTo(6.5, 9.8, 8.7, 5.2);
    ctx.quadraticCurveTo(10.4, -1.4, 4.8, -4.6);
    ctx.closePath();
    ctx.fillStyle = '#ecc56c';
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-5.3, -4.2);
    ctx.lineTo(5.3, -4.2);
    ctx.strokeStyle = '#8a3a26';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-5.5, -0.4);
    ctx.quadraticCurveTo(-6.6, 3.0, -4.2, 6.2);
    ctx.strokeStyle = 'rgba(255, 248, 216, 0.72)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, 6.4);
    ctx.lineTo(0, 0.4);
    ctx.moveTo(0, 3.8);
    ctx.quadraticCurveTo(-3.4, 3.1, -3.4, 0.2);
    ctx.moveTo(0, 3.8);
    ctx.quadraticCurveTo(3.4, 3.1, 3.4, 0.2);
    ctx.strokeStyle = '#8a5a18';
    ctx.lineWidth = 1.3;
    ctx.stroke();
  } else if (key === 'copper') {
    // 方孔圆铜钱
    ctx.beginPath();
    ctx.arc(0, 0, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#eab94e';
    ctx.fill();
    ctx.strokeStyle = '#4a3410';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 6.9, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(122, 80, 22, 0.6)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.fillStyle = '#2b2014';
    ctx.fillRect(-2.7, -2.7, 5.4, 5.4);
    ctx.strokeStyle = '#4a3410';
    ctx.lineWidth = 1;
    ctx.strokeRect(-2.7, -2.7, 5.4, 5.4);
    ctx.fillStyle = '#7a5016';
    for (const dx of [-4.8, 4.8]) {
      ctx.beginPath();
      ctx.arc(dx, 0, 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (key === 'merit') {
    // 军功勋章：红绶带 + 金星圆章
    ctx.beginPath();
    ctx.moveTo(-5.6, -10);
    ctx.lineTo(5.6, -10);
    ctx.lineTo(3.8, -3.4);
    ctx.lineTo(-3.8, -3.4);
    ctx.closePath();
    ctx.fillStyle = '#b53328';
    ctx.fill();
    ctx.strokeStyle = '#4a1812';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -9.6);
    ctx.lineTo(0, -4.2);
    ctx.strokeStyle = '#f2cf7a';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 3, 7.4, 0, Math.PI * 2);
    ctx.fillStyle = '#f2c552';
    ctx.fill();
    ctx.strokeStyle = '#5a3c10';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 === 0 ? 4.7 : 2.0;
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const px = Math.cos(a) * r;
      const py = 3 + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#fff4c8';
    ctx.fill();
    ctx.strokeStyle = '#8a5a14';
    ctx.lineWidth = 0.55;
    ctx.stroke();
  } else {
    // 预备兵：头巾民夫/信众半身像
    ctx.beginPath();
    ctx.moveTo(-8.8, 9.6);
    ctx.quadraticCurveTo(-8.8, 3.4, 0, 2.6);
    ctx.quadraticCurveTo(8.8, 3.4, 8.8, 9.6);
    ctx.closePath();
    ctx.fillStyle = '#c49a52';
    ctx.fill();
    ctx.strokeStyle = '#3f2d14';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -3.4, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = '#e8c47e';
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-4.3, -4.6);
    ctx.quadraticCurveTo(0, -5.7, 4.3, -4.6);
    ctx.strokeStyle = '#c93b2b';
    ctx.lineWidth = 1.9;
    ctx.stroke();
  }
  ctx.restore();
}

/** 组装资源说明浮窗模型：标题、单位属性、介绍描述与附加属性/兵源明细行。 */
function buildMapResourceTooltipModel(key, data) {
  const source = data && typeof data === 'object' ? data : {};
  if (key === 'food') {
    const breakdown = Array.isArray(source.foodBreakdown) && source.foodBreakdown.length > 0
      ? source.foodBreakdown
      : [
          { label: '城池官仓', count: 0 },
          { label: '营地粮仓', count: 0 },
          { label: '通用仓存粮', count: 0 },
          { label: '军团随身粮袋', count: 0 },
          { label: '车队存粮', count: 0 },
          { label: '背包粮食', count: 0 }
        ];
    return {
      title: '粮食',
      unit: '斗',
      countText: formatMapResourceCount(source.food),
      desc: '我方当前掌握的粮食总储备，为下方各来源存粮之和（按容器去重、不重复计数）。1 斗 = 10 人日步兵口粮（步兵 0.1 斗/人·日、骑兵 0.2 斗/人·日），行军与作战通过补给链从这些来源调粮。',
      sectionTitle: '粮食来源',
      extra: breakdown.map(item => ({
        label: String(item?.label || item?.key || '来源'),
        value: `${formatMapResourceCount(item?.count)} 斗`
      }))
    };
  }
  if (key === 'copper') {
    const breakdown = Array.isArray(source.copperBreakdown) && source.copperBreakdown.length > 0
      ? source.copperBreakdown
      : [
          { label: '随身钱袋', count: source.copper },
          { label: '运货车存饷', count: 0 },
          { label: '通用仓存饷', count: 0 }
        ];
    return {
      title: '军饷',
      unit: '铜钱',
      countText: formatMapResourceCount(source.copper),
      desc: '用于发放军饷、招募士卒、采买粮草器械与维持军政开销的钱财。铜钱存放在随身钱袋与随行运货车中（运货车每格可装 1000 钱 = 1 贯），下方列出各项军饷来源。',
      sectionTitle: '军饷来源',
      extra: breakdown.map(item => ({
        label: String(item?.label || item?.key || '来源'),
        value: `${formatMapResourceCount(item?.count)} 铜钱`
      }))
    };
  }
  if (key === 'merit') {
    return {
      title: '军功',
      unit: '点',
      countText: formatMapResourceCount(source.merit),
      desc: '征战破敌、平定贼寇与完成军政要务所积累的功勋。军功可用于晋升军职、提升统兵权限与加官进爵。',
      extra: [
        { label: '获取途径', value: '战功 · 任务 · 军政功绩' }
      ]
    };
  }
  const rawBreakdown = Array.isArray(source.reserveBreakdown) && source.reserveBreakdown.length > 0
    ? source.reserveBreakdown
    : MAP_RESERVE_DEFAULT_BREAKDOWN.map(item => ({ ...item, count: 0 }));
  return {
    title: '预备兵',
    unit: '人',
    countText: formatMapResourceCount(source.reserve),
    desc: '可征募入伍的民间后备人力兵源池。虔诚的村民、虔诚的市民、种田农民、手工工匠等追随与归附的人口都属于预备兵，征兵时从此池征募转为正式士卒。',
    sectionTitle: '兵源明细',
    extra: rawBreakdown.map(item => ({
      label: String(item?.label || item?.key || '兵源'),
      value: `${formatMapResourceCount(item?.count)} 人`
    }))
  };
}
/** 标记圆点半径（10px 方便鼠标点击与手指点按）。 */
const MARKER_RADIUS = 10;
/** 十字标识绘制尺寸（屏幕像素）。 */
const CROSSHAIR_ARM = 16;
const CROSSHAIR_RING = 7;
const TERRAIN_COLORS = Object.freeze({
  mountain: '#6f6b63',
  forest: '#3f6b3a',
  yellowRiver: '#3f6f9a',
  plain: '#8a7a4e'
});
const SCENE_NO_TERRAIN_COLOR = '#57503f';
const EMPTY_CELL_COLOR = '#1c1a17';
const GRID_LINE_COLOR = 'rgba(0, 0, 0, 0.28)';
const PLAYER_COLOR = '#59d96b';
const CITY_FACTION_COLORS = Object.freeze({
  yellow_turban: '#d9a521',
  han_government: '#4a6f9a'
});
const CITY_DEFAULT_COLOR = '#cfcfcf';
/** 通行状态色（逻辑层派生结果的表现映射；面板不做任何通行判定）。 */
const ROUTE_EDGE_LINE_COLORS = Object.freeze({
  passable: 'rgba(120, 220, 130, 0.55)',
  hostile: 'rgba(226, 96, 80, 0.8)',
  closed: 'rgba(235, 170, 70, 0.8)',
  terrain: 'rgba(150, 145, 135, 0.6)',
  invalid: 'rgba(200, 90, 200, 0.8)'
});
/** 路面类型示意色（与 WorldRouteLayer.ROAD_TYPE_LINE_COLORS 同源；现实地图式示意）。 */
const ROAD_TYPE_LINE_COLORS = Object.freeze({
  stone: 'rgba(214, 210, 198, 0.85)',
  dirt: 'rgba(196, 154, 82, 0.85)',
  mud: 'rgba(140, 106, 66, 0.85)',
  mountain: 'rgba(122, 138, 150, 0.85)'
});
const NODE_KIND_GLYPHS = Object.freeze({
  city: '城',
  pass: '关',
  bridge: '桥',
  ferry: '渡',
  junction: '岔',
  camp: '营',
  granary: '仓',
  field: '田',
  banditLair: '匪',
  village: '村'
});
const terrainColor = terrain => TERRAIN_COLORS[terrain] || null;

/** 快照残影粗粒度指令中文映射（只显示最后已知类型，不泄露目的地/路线细节）。 */
const SNAPSHOT_ORDER_LABELS = Object.freeze({
  move: '行军', march: '行军', attack: '进攻', assault: '攻城', siege: '围城', raid: '劫掠',
  ambush: '埋伏', camp: '扎营', defend: '驻守', hold: '驻守', garrison: '驻守',
  retreat: '撤退', transport: '运输'
});

/**
 * 纯函数：填充战略墨雾像素缓冲（供离屏 canvas 与 Node 纯测试共用）。
 * 未探索格（explored[i]===0）写 rgba(unexploredColor, unexploredMapAlpha)；
 * 已探索格（explored[i]===1）写 rgba(0,0,0,0) 全透明，保证通行色底图 100% 不被压暗（D11）。
 */
export function fillStrategicFogImageData(data, explored, size, color, unexploredMapAlpha) {
  if (!data || !explored || !(size > 0)) return false;
  const rgb = Array.isArray(color) ? color : [10, 14, 22];
  const alphaByte = Math.max(0, Math.min(255, Math.round((Number(unexploredMapAlpha) || 0) * 255)));
  const count = Math.min(size, explored.length, Math.floor(data.length / 4));
  for (let i = 0; i < count; i += 1) {
    const offset = i * 4;
    if (explored[i] === 0) {
      data[offset] = rgb[0] | 0;
      data[offset + 1] = rgb[1] | 0;
      data[offset + 2] = rgb[2] | 0;
      data[offset + 3] = alphaByte;
    } else {
      data[offset] = 0;
      data[offset + 1] = 0;
      data[offset + 2] = 0;
      data[offset + 3] = 0;
    }
  }
  return true;
}

export const PAD = 24;
export const HEADER_H = 54;
export const DEPLOY_SLOT_LABELS = Object.freeze({ front: '前', mid: '中', rear: '后' });

/**
 * WorldMapRenderer - 大地图绘制表现层（B3-12 残余，从 WorldMapPanel 抽出的 canvas 绘制实现）。
 *
 * 只负责绘制与静态底图离屏缓存构建；面板状态、数据刷新、布局矩形、命中判定与输入交互
 * 仍归 WorldMapPanel。本类通过构造注入的 `panel` 引用读写其既有字段与辅助方法，
 * WorldMapPanel 保留同名方法薄委托以兼容外部调用与既有测试。
 */
export class WorldMapRenderer {
  /** @param {WorldMapPanel} panel 大地图面板宿主（读写其状态字段与布局/数据方法） */
  constructor(panel) {
    this.panel = panel;
    // 战略墨雾离屏缓存（cols×rows，1 格 1 texel，仅 exploredRevision/配置变化时重刷像素）
    this._fogCanvas = null;
    this._fogCtx = null;
    this._fogImageData = null;
    this._fogWidth = 0;
    this._fogHeight = 0;
    this._fogKey = '';
    this._fogExploredRef = null;
  }

  _resolveFogSystem() {
    const host = this.panel;
    return typeof host?._getFogSystem === 'function' ? host._getFogSystem() : null;
  }

  _isPointExplored(wx, wy) {
    const fog = this._resolveFogSystem();
    return fog && typeof fog.isExplored === 'function' ? fog.isExplored(wx, wy) : true;
  }

  _isOwnArmy(host, army) {
    if (typeof host?._isOwnArmyMarker === 'function') return host._isOwnArmyMarker(army);
    const pf = host?._providers?.getPlayerFactionId?.();
    return pf == null ? true : String(army?.factionId || '') === String(pf);
  }

  _isOwnSiteFog(host, node) {
    const pf = host?._providers?.getPlayerFactionId?.();
    return pf != null && String(node?.factionId || '') === String(pf);
  }

  _ensureFogOffscreen(cols, rows) {
    if (this._fogCanvas && this._fogWidth === cols && this._fogHeight === rows && this._fogImageData) {
      return true;
    }
    const canCreateDom = typeof document !== 'undefined' && typeof document.createElement === 'function';
    const canCreateOffscreen = typeof OffscreenCanvas !== 'undefined';
    if (!this._fogCanvas && !canCreateDom && !canCreateOffscreen) return false;
    const canvas = this._fogCanvas || (canCreateDom ? document.createElement('canvas') : new OffscreenCanvas(cols, rows));
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    this._fogCanvas = canvas;
    this._fogCtx = ctx;
    this._fogWidth = cols;
    this._fogHeight = rows;
    this._fogImageData = typeof ctx.createImageData === 'function'
      ? ctx.createImageData(cols, rows)
      : ctx.getImageData(0, 0, cols, rows);
    this._fogKey = '';
    this._fogExploredRef = null;
    return Boolean(this._fogImageData);
  }

  _syncFogCanvas(snapshot) {
    const cols = snapshot?.cols;
    const rows = snapshot?.rows;
    if (!(cols > 0 && rows > 0) || !snapshot.explored) return null;
    if (!this._ensureFogOffscreen(cols, rows)) return null;
    const key = `${snapshot.exploredRevision}|${snapshot.unexploredMapAlpha}|${(snapshot.unexploredColor || []).join(',')}`;
    if (key !== this._fogKey || snapshot.explored !== this._fogExploredRef) {
      fillStrategicFogImageData(
        this._fogImageData.data,
        snapshot.explored,
        cols * rows,
        snapshot.unexploredColor,
        snapshot.unexploredMapAlpha
      );
      this._fogCtx.putImageData(this._fogImageData, 0, 0);
      this._fogKey = key;
      this._fogExploredRef = snapshot.explored;
    }
    return this._fogCanvas;
  }

  /** 单次 9 参 drawImage 把墨雾布映射到目标屏幕矩形（普通 source-over，不用 filter/destination-out）。 */
  _blitFogCanvas(ctx, snapshot, screenLeft, screenTop, screenRight, screenBottom) {
    if (!(screenRight > screenLeft && screenBottom > screenTop)) return false;
    const canvas = this._syncFogCanvas(snapshot);
    if (!canvas) return false;
    ctx.save();
    try {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        canvas,
        0, 0, snapshot.cols, snapshot.rows,
        screenLeft, screenTop, screenRight - screenLeft, screenBottom - screenTop
      );
      return true;
    } finally {
      ctx.restore();
    }
  }

  /** 主地图墨雾：在底图/通行色/网格/场景文字之后、路线/粮道/图标/旗子之前画一次。 */
  _renderStrategicFogLayer(ctx) {
    const host = this.panel;
    const fog = this._resolveFogSystem();
    if (!fog || typeof fog.getExploredFogSnapshot !== 'function') return;
    const snapshot = fog.getExploredFogSnapshot();
    if (!snapshot) return;
    const { originX, originY, cellSize, cols, rows } = snapshot;
    const tlMap = host.worldToMap(originX, originY);
    const brMap = host.worldToMap(originX + cols * cellSize, originY + rows * cellSize);
    const tl = host.mapToScreen(tlMap.x, tlMap.y);
    const br = host.mapToScreen(brMap.x, brMap.y);
    this._blitFogCanvas(ctx, snapshot, tl.x, tl.y, br.x, br.y);
  }

  /** snapshot 残影旗：只取 view.x/y 换算屏幕位置，不画路线/交战环/绿点/选中圈。 */
  _renderSnapshotArmyFlag(ctx, host, army, view) {
    const screen = host._markerScreen({ x: view.x, y: view.y });
    if (!host._inViewport(screen.x, screen.y, 24)) return;
    const fog = this._resolveFogSystem();
    const prefix = String(fog?.config?.strategic?.showStaleCountPrefix ?? '~');
    const color = CITY_FACTION_COLORS[army.factionId] || CITY_DEFAULT_COLOR;
    const name = String(army.name || army.id || '');
    const count = Math.max(0, Math.floor(Number(view.aliveCount) || 0));
    const flagText = `${name} ${prefix}${count}${view.isStale ? '·旧' : ''}`;

    ctx.save();
    try {
      ctx.globalAlpha = view.isStale ? 0.35 : 0.62;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y + 4);
      ctx.lineTo(screen.x, screen.y - 15);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y - 15);
      ctx.lineTo(screen.x + 11, screen.y - 11);
      ctx.lineTo(screen.x, screen.y - 7);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#d8d0be';
      ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(flagText, screen.x + 13, screen.y - 11);
      // 最后已知位置锚点：3px 空心灰圆点（不画红环/绿点）
      ctx.strokeStyle = 'rgba(205, 205, 205, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 3, 0, Math.PI * 2);
      ctx.stroke();
    } finally {
      ctx.restore();
    }
  }

  render(ctx) {
    const host = this.panel;
    if (!host.visible) return;
    ctx.save();
    if (host.alpha < 1) ctx.globalAlpha = host.alpha;

    // 遮罩
    ctx.fillStyle = 'rgba(6, 5, 4, 0.78)';
    ctx.fillRect(host.x, host.y, host.width, host.height);

    const panel = host._panelRect();
    ctx.fillStyle = 'rgba(24, 20, 15, 0.96)';
    this._roundRect(ctx, panel.x, panel.y, panel.w, panel.h, 0);
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 2;
    this._roundRect(ctx, panel.x, panel.y, panel.w, panel.h, 0);
    ctx.stroke();

    // 标题
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 20px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('大地图', panel.x + PAD, panel.y + HEADER_H / 2 + 2);

    this._renderButtons(ctx, panel);
    this._renderZoomBadge(ctx, panel);
    // 军团位置/路线逐帧变化（战略刻），每帧重取；不做任何通行计算。
    host._refreshArmies();
    this._renderMap(ctx);
    this._renderResourceTooltip(ctx);
    // 鹰眼小地图 + 位置标签（地图视口内浮层；指令环/浮层/弹窗仍在其上）
    this._renderMinimap(ctx);
    this._renderLocationBadge(ctx);
    this._renderSelectionBar(ctx);
    this._renderCommandRing(ctx);
    this._renderMarchDrag(ctx);
    // 军团详情浮层（点军团旗打开）盖在指令环之上
    this._renderArmyOverlay(ctx);
    // 底部 66px 功能栏 + 右侧覆盖式抽屉（抽屉在小地图/地图之上、模态弹窗之下）
    this._renderBottomBar(ctx, panel);
    this._renderDrawer(ctx);
    // 右上角资源栏（军粮/军饷/军功/预备兵）与说明浮窗（盖在地图/抽屉之上）
    this._renderMapResources(ctx, panel);
    this._renderMapResourceTooltip(ctx, panel);
    this._renderEncounter(ctx, panel);
    // 移动命令十字选点 + 提示浮条（2026-12-06；盖在全部地图元素之上）
    this._renderMoveCrosshair(ctx);
    // 摇杆圆形目标框（最顶层；仅摇杆操作时绘制，鼠标操作直接显示系统鼠标）
    this._renderPadTargetPointer(ctx);

    ctx.restore();
  }

/** 摇杆操作的圆形目标框光标（代替系统鼠标箭头，由左摇杆控制位置）。 */
  _renderPadTargetPointer(ctx) {
    const host = this.panel;
    if (!host || !host.visible || host._padPointerActive !== true || !host._padPointer) return;
    const p = host._padPointer;
    const pressed = !!host._press || !!host._marchDrag;
    const r = pressed ? 9 : 12;
    ctx.save();
    ctx.strokeStyle = 'rgba(12, 18, 24, 0.85)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#8fe3ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#8fe3ff';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

/** 十字标识与提示浮条绘制（盖在地图与图例之上）。 */
  _renderMoveCrosshair(ctx) {
    const host = this.panel;
    const now = host._now();
    if (host._mapToast && now >= host._mapToast.until) host._mapToast = null;
    if (!host._crosshair && !host._mapToast) return;
    ctx.save();

    if (host._crosshair) {
      const crosshair = host._crosshair;
      const map = host.worldToMap(crosshair.world.x, crosshair.world.y);
      const screen = host.mapToScreen(map.x, map.y);
      const view = host._viewport;
      ctx.save();
      ctx.beginPath();
      ctx.rect(view.left, view.top, view.width, view.height);
      ctx.clip();
      // 光晕圈 + 十字臂 + 中心环（金色，行军选点视觉）
      ctx.strokeStyle = 'rgba(255, 224, 138, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, CROSSHAIR_RING + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#ffe08a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(screen.x - CROSSHAIR_ARM, screen.y);
      ctx.lineTo(screen.x - CROSSHAIR_RING, screen.y);
      ctx.moveTo(screen.x + CROSSHAIR_RING, screen.y);
      ctx.lineTo(screen.x + CROSSHAIR_ARM, screen.y);
      ctx.moveTo(screen.x, screen.y - CROSSHAIR_ARM);
      ctx.lineTo(screen.x, screen.y - CROSSHAIR_RING);
      ctx.moveTo(screen.x, screen.y + CROSSHAIR_RING);
      ctx.lineTo(screen.x, screen.y + CROSSHAIR_ARM);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, CROSSHAIR_RING, 0, Math.PI * 2);
      ctx.stroke();
      // 目标世界坐标（军师视角读数）
      ctx.fillStyle = 'rgba(255, 236, 190, 0.9)';
      ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(crosshair.world.x)}, ${Math.round(crosshair.world.y)}`,
        screen.x + CROSSHAIR_ARM + 6, screen.y - CROSSHAIR_ARM - 2);
      ctx.restore();

      // 底部操作提示（按最近输入方案给词；勘探选点提示统一引用 resolveArmyCommandHint('survey')）
      const isSurvey = crosshair.orderKey === 'survey';
      const suffix = crosshair.scheme === 'pad'
        ? '左摇杆移动标识　A 确认　B 取消'
        : crosshair.scheme === 'touch'
          ? '点击位置确认'
          : '移动鼠标选择位置　右键确认　Esc 取消';
      const hint = isSurvey ? `勘探选区（需粮草）：${suffix}` : (crosshair.scheme === 'pad'
        ? '左摇杆移动标识　A 确认　B 取消'
        : crosshair.scheme === 'touch' ? '点击位置确认移动' : '移动鼠标选择位置　右键确认　Esc 取消');
      host._drawMapHint(ctx, hint);
    }

    if (host._mapToast) {
      host._drawMapHint(ctx, host._mapToast.text, 'rgba(226, 96, 80, 0.92)');
    }
    ctx.restore();
  }

/** 军团详情浮层：主将/兵力构成/指令/粮道/姿态士气 + 下达指令入口。 */
  _renderArmyOverlay(ctx) {
    const host = this.panel;
    host._overlayRects = [];
    const overlay = host._overlay;
    if (!overlay) return;
    const army = host._armies.find(entry => entry.id === overlay.armyId) || null;
    if (!army) {
      host._overlay = null;
      return;
    }
    // 模块 C 情报脱敏：_fogView 为 null（模块 C 未开启）或 mode==='live' 己方时保持原展示口径
    const view = army._fogView || null;
    if (view && view.mode === 'hidden') {
      host._overlay = null;
      return;
    }
    const isSnapshotView = Boolean(view && view.mode === 'snapshot');
    const isOwnArmy = this._isOwnArmy(host, army);
    const fogSys = this._resolveFogSystem();
    const showEnemyHiddenCount = fogSys?.config?.strategic?.showEnemyHiddenCount === true;
    const hideEnemyHiddenCount = view != null && !isOwnArmy && !showEnemyHiddenCount;
    const isEnemyLiveGated = Boolean(view && view.mode === 'live' && !isOwnArmy);
    const staleCountPrefix = String(fogSys?.config?.strategic?.showStaleCountPrefix ?? '~');
    const summary = host._armySummaryFor(army.id);
    const rect = host._overlayRect();
    ctx.save();
    ctx.fillStyle = 'rgba(24, 20, 15, 0.96)';
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 2;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 15px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillText(String(summary?.name || army.name || army.id), rect.x + 14, rect.y + 20, rect.w - 64);
    // 关闭按钮（红底 ✕）
    const closeRect = { x: rect.x + rect.w - 30, y: rect.y + 8, w: 22, h: 22 };
    ctx.fillStyle = 'rgba(120, 40, 40, 0.85)';
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.stroke();
    ctx.fillStyle = '#ffe9e9';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('✕', closeRect.x + closeRect.w / 2, closeRect.y + closeRect.h / 2 + 1);
    host._overlayRects.push({ type: 'close', x: closeRect.x, y: closeRect.y, w: closeRect.w, h: closeRect.h });
    ctx.textAlign = 'left';

    const rowLeft = rect.x + 14;
    const rowWidth = rect.w - 28;
    let cursorY = rect.y + 46;
    const drawRow = (label, value, valueColor = '#d6dbe8') => {
      ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(240, 217, 168, 0.85)';
      ctx.fillText(label, rowLeft, cursorY);
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = valueColor;
      ctx.fillText(String(value), rowLeft + labelWidth + 6, cursorY, Math.max(40, rowWidth - labelWidth - 6));
      cursorY += 22;
    };

    if (isSnapshotView) {
      ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e8c766';
      ctx.textAlign = 'left';
      ctx.fillText('情报残影 · 位置为最后侦察位置，非实时', rowLeft, rect.y + 35, rowWidth);
    }
    drawRow('主将：', isSnapshotView ? (summary?.commanderText || army.name || '不明') : (summary?.commanderText || '——'));
    const alive = Number(army.aliveCount) || 0;
    const dead = Number(army.deadCount) || 0;
    const hidden = Math.max(0, Math.floor(Number(army.hiddenCount) || 0));
    const capacity = Number(summary?.capacity);
    const rosterText = isSnapshotView
      ? `约 ${staleCountPrefix}${Math.max(0, Math.floor(Number(view?.aliveCount ?? alive) || 0))} 人（最后侦察于 ${Math.max(0, Math.floor(Number(view?.ageSeconds) || 0))} 秒前）`
      : ((Number.isFinite(capacity) && capacity > 0
        ? `存活 ${alive} · 阵亡 ${dead} / 编制 ${capacity}`
        : `存活 ${alive} · 阵亡 ${dead}`)
        + (hidden > 0 && !hideEnemyHiddenCount ? ` · 伏兵 ${hidden} 隐匿` : ''));
    drawRow('兵力：', rosterText, alive > 0 && !isSnapshotView ? '#d6dbe8' : '#e28b7c');
    const units = Array.isArray(summary?.units) ? summary.units : [];
    if (isSnapshotView) {
      drawRow('构成：', '情报不足');
    } else if (units.length > 0) {
      drawRow('构成：', units.slice(0, 3).map(unit => `${unit.label} ×${unit.count}`).join(' · '));
    }
    const snapshotOrderLabel = SNAPSHOT_ORDER_LABELS[view?.orderKind] || view?.orderKind || '不明';
    drawRow('指令：', isSnapshotView ? `最后已知：${snapshotOrderLabel}` : host._armyOrderText(army), '#8fd6a1');
    // 粮道行（畅通/受威胁/被切断 + 存粮可支天数；账本未跟踪显示 ——）
    const lane = summary?.supplyLane || null;
    const supplyDays = summary?.supplyDays;
    let laneText = '——';
    if (summary?.hasOwnCamp) {
      // 自建仓补粮不受粮道切断影响（20 文档 §4.2），明确告知玩家反制手段
      laneText = '自建仓补粮（不受断道影响） · 反制：焚仓/截车';
      if (supplyDays != null && Number.isFinite(Number(supplyDays))) {
        laneText += ` · 存粮可支 ${Math.max(0, Math.round(Number(supplyDays) * 10) / 10)} 日`;
      }
    } else if (lane?.status) {
      laneText = SUPPLY_LANE_LABELS[lane.status] || String(lane.status);
      if (lane.viaNodeName) laneText += `（经 ${lane.viaNodeName}）`;
      const days = supplyDays != null ? Number(supplyDays) : null;
      if (days != null && Number.isFinite(days)) laneText += ` · 存粮可支 ${Math.max(0, Math.round(days * 10) / 10)} 日`;
      else if (days != null) laneText += ' · 存粮充足';
    }
    const laneColor = summary?.hasOwnCamp ? '#e8c766'
      : (lane?.status === 'open' ? '#8fd6a1'
        : (lane?.status === 'threatened' ? '#e8c766'
          : (lane?.status === 'cut' ? '#e28b7c' : '#8b93a7')));
    const displayLaneText = isSnapshotView
      ? '粮道未侦察'
      : (isEnemyLiveGated && lane?.status
        ? `${SUPPLY_LANE_LABELS[lane.status] || lane.status}${lane.viaNodeName ? `（经 ${lane.viaNodeName}）` : ''} · 存粮不明`
        : laneText);
    drawRow('粮道：', displayLaneText, (isEnemyLiveGated && lane?.status) ? '#e8c766' : laneColor);
    const morale = Number(army.morale);
    drawRow('姿态：',
      isSnapshotView
        ? (view?.isStale ? '旧情报 · 位置非实时' : '最后已知位置（非实时）')
        : `${summary?.stanceLabel || '——'} · 士气 ${Number.isFinite(morale) ? Math.round(morale) : '—'}`,
      !isSnapshotView && Number.isFinite(morale) && morale <= 30 ? '#e28b7c' : '#d6dbe8');

    // 围城状态（模块 17：无回合限制 + 城墙/城门/先登/粮道状态）
    if (army.siege) {
      const startDay = Math.max(1, Number(army.siege.startDay) || 1);
      const currentDay = Math.max(1, Number(summary?.day) || startDay);
      const elapsed = Math.max(0, currentDay - startDay);
      const phaseLabels = {
        approach: '兵临城下', wall: '拆城墙', wallBreached: '城墙已破',
        firstLanding: '先登攻墙', gate: '攻城门', city: '城内巷战'
      };
      const phase = phaseLabels[army.siege.phase] || '围城';
      const supply = army.siege.supply || null;
      const supplyFlag = supply && supply.aborted ? ' · 后勤断绝' : (supply?.hasRoute === false ? ' · 粮道断' : '');
      drawRow('围城：', `第 ${elapsed + 1} 日 · ${phase}${supplyFlag}${army.siege.intervened === true ? '（介入中）' : ''}`,
        army.siege.intervened === true ? '#e8c766' : (supply?.aborted ? '#e28b7c' : '#e2a85c'));
      const report = Array.isArray(army.siege.report) ? army.siege.report : [];
      const lastLine = report[report.length - 1];
      if (lastLine) drawRow('战报：', typeof lastLine === 'string' ? lastLine : (lastLine.text || ''), '#c9bfa8');
      const interveneW = 120;
      const interveneH = 28;
      const interveneX = rect.x + 14;
      const interveneY = rect.y + rect.h - interveneH - 12;
      ctx.fillStyle = 'rgba(112, 62, 40, 0.95)';
      this._roundRect(ctx, interveneX, interveneY, interveneW, interveneH, 6);
      ctx.fill();
      ctx.strokeStyle = '#c46a4a';
      ctx.lineWidth = 1.5;
      this._roundRect(ctx, interveneX, interveneY, interveneW, interveneH, 6);
      ctx.stroke();
      ctx.fillStyle = '#ffe9d9';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('亲自介入', interveneX + interveneW / 2, interveneY + interveneH / 2 + 1);
      ctx.textAlign = 'left';
      host._overlayRects.push({ type: 'siegeIntervene', x: interveneX, y: interveneY, w: interveneW, h: interveneH, unitId: army.id });
      ctx.restore();
      return;
    }

    // 下达指令按钮 → 收浮层并打开该军团指令环（残影浮层不提供指令入口）
    if (isSnapshotView) {
      ctx.restore();
      return;
    }
    const buttonW = 120;
    const buttonH = 28;
    const buttonX = rect.x + 14;
    const buttonY = rect.y + rect.h - buttonH - 12;
    ctx.fillStyle = 'rgba(70, 58, 40, 0.95)';
    this._roundRect(ctx, buttonX, buttonY, buttonW, buttonH, 6);
    ctx.fill();
    ctx.strokeStyle = '#a98a52';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, buttonX, buttonY, buttonW, buttonH, 6);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('下达指令', buttonX + buttonW / 2, buttonY + buttonH / 2 + 1);
    ctx.textAlign = 'left';
    host._overlayRects.push({ type: 'order', x: buttonX, y: buttonY, w: buttonW, h: buttonH });
    ctx.restore();
  }

  _renderButtons(ctx, panel) {
    const host = this.panel;
    const rects = host._buttonRects();
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [name, rect] of Object.entries(rects)) {
      const active = name === 'grid' && host._showGrid;
      ctx.fillStyle = active ? 'rgba(120, 96, 48, 0.98)' : 'rgba(60, 50, 38, 0.95)';
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.fill();
      ctx.strokeStyle = active ? '#f0d9a8' : '#8B7355';
      ctx.lineWidth = 1.5;
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.stroke();
      ctx.fillStyle = active ? '#fff4d6' : '#f0d9a8';
      ctx.fillText(rect.label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 1);
    }
  }

  _renderMap(ctx) {
    const host = this.panel;
    const region = host._region();
    if (!region || !Array.isArray(region.coverage) || region.coverage.length === 0) {
      ctx.fillStyle = 'rgba(240, 217, 168, 0.7)';
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('暂无可显示的世界地图', host._viewport.left + host._viewport.width / 2,
        host._viewport.top + host._viewport.height / 2);
      return;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(host._viewport.left, host._viewport.top, host._viewport.width, host._viewport.height);
    ctx.clip();

    const cache = host._staticCanvas;
    if (cache) {
      // 缓存始终是 1 倍图；按当前缩放做源裁剪 + 目标缩放，避免每帧重画整张 2560×1440。
      const zoom = host._zoom;
      const origin = host.mapToScreen(0, 0);
      const dstLeft = Math.max(host._viewport.left, origin.x);
      const dstTop = Math.max(host._viewport.top, origin.y);
      const dstRight = Math.min(host._viewport.left + host._viewport.width, origin.x + cache.width * zoom);
      const dstBottom = Math.min(host._viewport.top + host._viewport.height, origin.y + cache.height * zoom);
      const w = dstRight - dstLeft;
      const h = dstBottom - dstTop;
      if (w > 0 && h > 0) {
        ctx.drawImage(
          cache,
          (dstLeft - origin.x) / zoom,
          (dstTop - origin.y) / zoom,
          w / zoom,
          h / zoom,
          dstLeft,
          dstTop,
          w,
          h
        );
      }
    }

    // 通行色叠加（WorldRouteLayer 派生投影，面板只读快照，不做通行判定）
    this._renderPassability(ctx);
    // 格间网格线：默认显示，1px 细线，不影响命中与拖拽
    this._renderGridLines(ctx, region);

    // 场景锚点标签
    const currentScene = host._currentSceneId();
    const cityScenes = new Set(host._cities.map(city => city.sceneId));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '11px system-ui, sans-serif';
    for (const anchor of region.cells || []) {
      if (!anchor || !anchor.loadable) continue;
      const center = host.worldToMap(
        anchor.offset.x + anchor.worldWidth / 2,
        anchor.offset.y + anchor.worldHeight / 2
      );
      const screen = host.mapToScreen(center.x, center.y);
      if (!host._inViewport(screen.x, screen.y, 24)) continue;
      const isCurrent = anchor.sceneId === currentScene;
      ctx.fillStyle = isCurrent ? '#ffe9b0' : 'rgba(255, 255, 255, 0.55)';
      ctx.fillText(anchor.sceneId, screen.x, screen.y + (cityScenes.has(anchor.sceneId) ? 16 : 0));
    }

    // 城池（有 worldLogic 时由逻辑节点标记接管，避免同一位置双图元互抢命中）
    for (const city of (host._logicNodes.length === 0 ? host._cities : [])) {
      if (!this._isPointExplored(city.x, city.y)) continue;
      const map = host.worldToMap(city.x, city.y);
      const screen = host.mapToScreen(map.x, map.y);
      if (!host._inViewport(screen.x, screen.y, 40)) continue;
      const color = CITY_FACTION_COLORS[city.factionId] || CITY_DEFAULT_COLOR;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // 旗杆
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y);
      ctx.lineTo(screen.x, screen.y - 22);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y - 22);
      ctx.lineTo(screen.x + 9, screen.y - 18);
      ctx.lineTo(screen.x, screen.y - 14);
      ctx.closePath();
      ctx.fill();
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f7e9c6';
      ctx.textAlign = 'left';
      ctx.fillText(city.name, screen.x + 13, screen.y - 18);
      ctx.textAlign = 'center';
      ctx.font = '11px system-ui, sans-serif';
    }

    // 战略墨雾：盖在底图/通行色/场景文字之上，路线/粮道/站点/旗子之下（已探索区 alpha=0 完全透明）
    this._renderStrategicFogLayer(ctx);

    // 军团路线与旗子、逻辑节点标记（粮道线压在旗子之下、路线之上）
    this._renderArmyRoutes(ctx);
    this._renderSupplyLanes(ctx);
    // 勘探经济 M2：已探明矿点/产业标记位于战略迷雾与道路之上、军团实时旗标之下（军团最上层可读）
    this._renderResourceMapMarkers(ctx);
    this._renderArmyFlags(ctx);
    this._renderLogicMarkers(ctx);
    this._renderNpcMarkers(ctx);

    // 玩家
    const player = host._playerWorldPosition();
    if (player) {
      const map = host.worldToMap(player.x, player.y);
      const screen = host.mapToScreen(map.x, map.y);
      const pulse = (Math.sin(Date.now() / 380) + 1) / 2;
      ctx.strokeStyle = `rgba(89, 217, 107, ${0.25 + pulse * 0.35})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 14 + pulse * 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = PLAYER_COLOR;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();
  }

/**
   * 通行关系表达：只画编辑器配置的路径边线（worldLogic 边的只读投影），
   * 格子底色着色已移除——大地图保持整体图观感，通行状态由配置线条表达。
   * 路面类型着色（map-scene-mapping-design.md §2.3）：可通行（passable）时按
   * roadType 用现实地图式示意色；异常状态（敌情/封路/地形）优先警示色。
   */
  _renderPassability(ctx) {
    const host = this.panel;
    host._refreshPreview();
    const preview = host._preview;
    if (!preview) return;
    for (const edge of preview.edges || []) {
      if (!edge?.fromPosition || !edge?.toPosition) continue;
      const a = host._markerScreen(edge.fromPosition);
      const b = host._markerScreen(edge.toPosition);
      const roadColor = edge.status === 'passable' && edge.roadType
        ? ROAD_TYPE_LINE_COLORS[edge.roadType] || null
        : null;
      ctx.save();
      ctx.setLineDash([5, 6]);
      ctx.strokeStyle = roadColor
        || ROUTE_EDGE_LINE_COLORS[edge.status]
        || 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }
  }

/** 行军路线虚线 + 终点圈。 */
  _renderArmyRoutes(ctx) {
    const host = this.panel;
    const nodeById = new Map(host._logicNodes.map(node => [node.id, node]));
    for (const army of host._armies) {
      // 非己方 snapshot/hidden 一律不画行军路线（己方 _fogView 恒为 live）
      const view = army._fogView || null;
      if (view && view.mode !== 'live') continue;
      const route = army.route;
      if (!route) continue;
      const points = Array.isArray(route.points) && route.points.length > 1
        ? route.points
        : (route.nodeIds || []).map(id => nodeById.get(String(id))).filter(Boolean);
      if (points.length < 2) continue;
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = host._selected?.id === army.id
        ? '#ffe9b0'
        : 'rgba(240, 217, 168, 0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const first = host._markerScreen(points[0]);
      ctx.moveTo(first.x, first.y);
      for (let index = 1; index < points.length; index += 1) {
        const point = host._markerScreen(points[index]);
        ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
      ctx.restore();

      const last = host._markerScreen(points[points.length - 1]);
      ctx.strokeStyle = '#ffe9b0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(last.x, last.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

/**
   * 粮道线（粮道二期 B）：军团 → 补给点路径按三态着色——
   * open 实线绿 / threatened 虚线黄 / cut 红虚线（路径被断）或军团红环（无路径）。
   * 数据全部来自 getArmySummary 摘要（supplyLane.status + supplyPathNodes），面板哑渲染。
   */
  _renderSupplyLanes(ctx) {
    const host = this.panel;
    for (const army of host._armies) {
      // 粮道线起点会直接暴露军团实时位置：非 live 一律不画
      const view = army._fogView || null;
      if (view && view.mode !== 'live') continue;
      const summary = host._armySummaryFor(army.id);
      const lane = summary?.supplyLane;
      if (!lane?.status) continue;
      const start = host._markerScreen(army);
      if (!host._inViewport(start.x, start.y, 220)) continue;
      const color = lane.status === 'open' ? '#59d96b'
        : lane.status === 'threatened' ? '#ffb84d'
        : '#e05040';
      const pathNodes = Array.isArray(summary.supplyPathNodes) ? summary.supplyPathNodes : [];
      if (pathNodes.length > 0) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash(lane.status === 'open' ? [] : [6, 4]);
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        for (const node of pathNodes) {
          const point = host._markerScreen(node);
          ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      } else if (lane.status === 'cut') {
        // 无补给点或路径不通：军团位置画红色警示环（不给假路径）
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(start.x, start.y, 15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

/** 军团旗子（位置来自 armyStates，已由逻辑层权威维护）+ 兵力数字 + 状态角标。 */
  /** 勘探经济 M2：已探明矿点/产业情报标记（屏幕像素恒定大小，不随 _zoom 缩没；未探明绝不画）。 */
  _renderResourceMapMarkers(ctx) {
    const host = this.panel;
    const markers = host._providers?.getResourceMapMarkers?.();
    if (!Array.isArray(markers) || markers.length === 0) return;
    ctx.save();
    for (const m of markers) {
      if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
      const screen = host._markerScreen(m);
      if (!host._inViewport(screen.x, screen.y, 24)) continue;
      const selected = host._resourceInfoMarker?.id === m.id;
      ctx.globalAlpha = m.depleted ? 0.45 : 1;
      ctx.save();
      ctx.translate(screen.x, screen.y);
      if (m.resourceType === 'iron') {
        ctx.fillStyle = '#9b8b7a';
        ctx.strokeStyle = m.tier === 'rich' ? '#d8b24a' : '#3b332c';
        ctx.lineWidth = m.tier === 'rich' ? 2.2 : 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(7, 0);
        ctx.lineTo(0, 7);
        ctx.lineTo(-7, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = '#6f9e5b';
        ctx.strokeStyle = '#263d1e';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (m.mode === 'city') {
        ctx.strokeStyle = m.tier === 'rich' ? '#d8b24a' : '#d6c7a1';
        ctx.lineWidth = 1;
        ctx.strokeRect(-8.5, -8.5, 17, 17);
      }
      if (m.depleted) {
        ctx.strokeStyle = '#e8797f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-7, 7);
        ctx.lineTo(7, -7);
        ctx.stroke();
      }
      if (selected) {
        ctx.strokeStyle = '#ffe08a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  _renderResourceTooltip(ctx) {
    const host = this.panel;
    const m = host._resourceInfoMarker;
    if (!m) return;
    const lines = [m.label || '已探明资源点'];
    if (m.mode === 'direct') {
      lines.push(m.depleted ? '当前余量：0（矿脉已采空）' : `当前余量：${m.remaining ?? '—'}（野外直采矿，可手采或派民夫）`);
    } else {
      lines.push(m.baseYieldPerDay != null
        ? `产业情报：基础日产约 ${m.baseYieldPerDay}（产出归城池日结，不可地面手挖）`
        : '辖区产业情报点（产出归城池日结，需控制、调拨或采购）');
    }
    lines.push(m.guardCount > 0 ? '有守军情报，需实地确认' : '当前无已登记守军情报');
    lines.push(`所属场景：${m.sceneId || '—'} · 已探明揭示`);

    ctx.save();
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'top';
    let maxW = 0;
    for (const line of lines) maxW = Math.max(maxW, ctx.measureText(line).width);
    const pad = 10;
    const lineH = 17;
    const boxW = Math.min(host._viewport.width - 24, maxW + pad * 2);
    const boxH = lines.length * lineH + pad * 2 - 3;
    const bx = host._viewport.left + 12;
    const by = host._viewport.top + host._viewport.height - boxH - 48;
    ctx.fillStyle = 'rgba(18, 15, 12, 0.92)';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = 'rgba(201, 162, 39, 0.65)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillStyle = i === 0 ? '#f0d9a8' : '#e5dfd3';
      ctx.fillText(lines[i], bx + pad, by + pad + i * lineH, boxW - pad * 2);
    }
    ctx.restore();
  }

  _renderArmyFlags(ctx) {
    const host = this.panel;
    for (const army of host._armies) {
      const view = army._fogView || null;
      if (view && view.mode === 'hidden') continue;
      if (view && view.mode === 'snapshot') {
        this._renderSnapshotArmyFlag(ctx, host, army, view);
        continue;
      }
      const screen = host._markerScreen(army);
      if (!host._inViewport(screen.x, screen.y, 24)) continue;
      const summary = host._armySummaryFor(army.id);
      const color = CITY_FACTION_COLORS[army.factionId] || CITY_DEFAULT_COLOR;
      const selected = host._selected?.id === army.id;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y + 4);
      ctx.lineTo(screen.x, screen.y - 15);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y - 15);
      ctx.lineTo(screen.x + 11, screen.y - 11);
      ctx.lineTo(screen.x, screen.y - 7);
      ctx.closePath();
      ctx.fill();
      const alive = Number(army.aliveCount) || 0;
      const flagName = String(summary?.name || army.name || army.id);
      const flagText = alive > 0 ? `${flagName} ×${alive}` : flagName;
      ctx.fillStyle = selected ? '#fff4d8' : '#e8d5ab';
      ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(flagText, screen.x + 13, screen.y - 11);
      ctx.textAlign = 'center';
      // 状态角标：交战红环（待决遭遇）> 驻守绿点（无执行中指令）；行军沿用路线虚线
      const engaging = army.order?.pendingEncounter != null;
      const executing = army.order?.state === 'executing';
      if (engaging) {
        ctx.strokeStyle = '#e05040';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 13, 0, Math.PI * 2);
        ctx.stroke();
      } else if (!executing && alive > 0) {
        ctx.fillStyle = '#59d96b';
        ctx.beginPath();
        ctx.arc(screen.x - 9, screen.y + 6, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (selected) {
        ctx.strokeStyle = '#ffe9b0';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 12, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

/** 四类逻辑标记：城 / 关 / 桥 / 渡（另有岔路、营寨、粮仓、粮田）。 */
  _renderLogicMarkers(ctx) {
    const host = this.panel;
    if (host._logicNodes.length === 0) return;
    for (const node of host._logicNodes) {
      // 未探索静态站点不画图标、名称与势力色块（D11）；已探索常显且归属色实时
      if (!this._isPointExplored(node.x, node.y)) continue;
      const screen = host._markerScreen(node);
      if (!host._inViewport(screen.x, screen.y, 24)) continue;
      const color = CITY_FACTION_COLORS[node.factionId] || CITY_DEFAULT_COLOR;
      const half = 8;
      ctx.fillStyle = 'rgba(20, 16, 12, 0.85)';
      ctx.fillRect(screen.x - half, screen.y - half, half * 2, half * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(screen.x - half, screen.y - half, half * 2, half * 2);
      ctx.fillStyle = color;
      ctx.font = 'bold 9px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(NODE_KIND_GLYPHS[node.kind] || '·', screen.x, screen.y + 1);
      ctx.fillStyle = '#f7e9c6';
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(node.name || '', screen.x + half + 3, screen.y - 2);
      // 补给点存量小字（粮道二期 B）：非己方且不在战略视野内的站点库存属军事机密，不显示实时粮存量
      const fog = this._resolveFogSystem();
      const hideStock = fog && !this._isOwnSiteFog(host, node)
        && typeof fog.isPointUnderStrategicVision === 'function'
        && !fog.isPointUnderStrategicVision(node.x, node.y);
      const stock = hideStock ? null : (host._providers.getSupplyStock?.(node.id) || null);
      if (stock?.food != null) {
        ctx.fillStyle = stock.food > 0 ? 'rgba(240, 217, 168, 0.85)' : 'rgba(224, 80, 64, 0.9)';
        ctx.font = '9px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillText(
          stock.capacity != null ? `粮 ${stock.food}/${stock.capacity}` : `粮 ${stock.food}`,
          screen.x + half + 3,
          screen.y + 10
        );
      }
      ctx.textAlign = 'center';
    }
  }

/** 建筑 NPC 标记：已解锁实心可点，未解锁置灰（点击由宿主给「先到实地」提示）。 */
  _renderNpcMarkers(ctx) {
    const host = this.panel;
    for (const npc of host._npcs) {
      const screen = host._markerScreen(npc);
      if (!host._inViewport(screen.x, screen.y, 30)) continue;
      const color = npc.unlocked ? '#ffe9b0' : 'rgba(240, 217, 168, 0.28)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.stroke();
      if (npc.unlocked) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = color;
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(npc.name || '', screen.x + 13, screen.y - 2);
      ctx.textAlign = 'center';
    }
  }

/** 拖旗行军预览（模块 15 · M15-4）：从军团旗到目标的虚线 + 落点环。 */
  _renderMarchDrag(ctx) {
    const host = this.panel;
    const drag = host._marchDrag;
    if (!drag?.marker || !drag.target) return;
    const from = host._markerScreen(drag.marker);
    const map = host.worldToMap(drag.target.x, drag.target.y);
    const to = host.mapToScreen(map.x, map.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(host._viewport.left, host._viewport.top, host._viewport.width, host._viewport.height);
    ctx.clip();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = '#ffe08a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(to.x, to.y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffe08a';
    ctx.font = 'bold 11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('拖令行军', to.x, to.y - 14);
    ctx.restore();
  }

  _renderCommandRing(ctx) {
    const host = this.panel;
    if (host._ring.visible) host._ring.render(ctx);
    if (!host._pendingOrder) return;
    // 待选目标提示（纯提示文案，不参与任何通行判定）
    const view = host._viewport;
    ctx.save();
    ctx.fillStyle = 'rgba(24, 20, 15, 0.86)';
    this._roundRect(ctx, view.left + view.width / 2 - 130, view.top + 8, 260, 26, 6);
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1;
    this._roundRect(ctx, view.left + view.width / 2 - 130, view.top + 8, 260, 26, 6);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.font = '13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('点击目标地点下达指令', view.left + view.width / 2, view.top + 21);
    ctx.restore();
  }

/**
   * 遭遇确认框（撞见时弹，不是判定后直接结算）。
   * 纯展示 + 命中表：后果说明与置灰只读 `encounter.available`，不做任何结算。
   */
  _renderEncounter(ctx, panel) {
    const host = this.panel;
    const encounter = host._providers.getPendingEncounter?.() || null;
    host._encounterRects = [];
    if (!encounter) return;

    const cardW = Math.min(580, Math.max(360, panel.w - 96));
    const cardH = 272;
    const cardX = panel.x + (panel.w - cardW) / 2;
    const cardY = panel.y + (panel.h - cardH) / 2;

    ctx.save();
    ctx.fillStyle = 'rgba(6, 5, 4, 0.58)';
    ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
    ctx.fillStyle = 'rgba(30, 25, 18, 0.98)';
    this._roundRect(ctx, cardX, cardY, cardW, cardH, 12);
    ctx.fill();
    ctx.strokeStyle = '#c9a15a';
    ctx.lineWidth = 2;
    this._roundRect(ctx, cardX, cardY, cardW, cardH, 12);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 20px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillText('遭遇敌军', cardX + 20, cardY + 30);

    const kindLabel = encounter.kind === 'city'
      ? '攻城'
      : (encounter.kind === 'pass' ? '关隘' : (encounter.kind === 'banditLair' ? '剿匪' : '野战'));
    const node = (host._logicNodes || []).find(entry => entry && entry.id === encounter.nodeId);
    const targetName = node?.name ? ` · ${node.name}` : '';
    ctx.fillStyle = '#c9bfa8';
    ctx.font = '13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillText(`${kindLabel}${targetName} · ${encounter.unitId || ''}`, cardX + 20, cardY + 56);

    // 超时倒计时（到点由场景层默认撤退；这里只画剩余量）
    const total = Math.max(1, Number(encounter.expiresAt) - Number(encounter.createdAt) || 8000);
    const ratio = Math.max(0, Math.min(1, (Number(encounter.remainingMs) || 0) / total));
    const barW = cardW - 40;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(cardX + 20, cardY + 70, barW, 6);
    ctx.fillStyle = ratio < 0.3 ? '#d64a3c' : '#c9a15a';
    ctx.fillRect(cardX + 20, cardY + 70, barW * ratio, 6);

    const options = [
      { choice: 'ambush', label: '埋伏', hint: '先手 · 消耗 1 刻 · 攻方加成' },
      { choice: 'detour', label: '绕道', hint: '不战 · 不耗刻 · 改走替代路线' },
      { choice: 'fight', label: '战斗', hint: '公式结算 · 败则强制撤退' },
      { choice: 'retreat', label: '撤退', hint: '不战 · 消耗 1 刻 · 士气与位置代价' }
    ];
    const buttonW = (cardW - 60) / 2;
    const buttonH = 52;
    options.forEach((option, index) => {
      const x = cardX + 20 + (index % 2) * (buttonW + 20);
      const y = cardY + 96 + Math.floor(index / 2) * (buttonH + 14);
      const enabled = encounter.available?.[option.choice] !== false;
      ctx.fillStyle = enabled ? 'rgba(70, 58, 40, 0.95)' : 'rgba(52, 48, 42, 0.6)';
      this._roundRect(ctx, x, y, buttonW, buttonH, 8);
      ctx.fill();
      ctx.strokeStyle = enabled ? '#a98a52' : 'rgba(120, 112, 100, 0.5)';
      ctx.lineWidth = 1.5;
      this._roundRect(ctx, x, y, buttonW, buttonH, 8);
      ctx.stroke();
      ctx.fillStyle = enabled ? '#f0d9a8' : 'rgba(190, 182, 165, 0.45)';
      ctx.font = 'bold 15px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillText(option.label, x + 14, y + 18);
      ctx.fillStyle = enabled ? '#c9bfa8' : 'rgba(190, 182, 165, 0.35)';
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillText(enabled ? option.hint : '当前不可用', x + 14, y + 38);
      host._encounterRects.push({ x, y, w: buttonW, h: buttonH, choice: option.choice, enabled });
    });

    ctx.restore();
  }

/** 顶栏缩放胶囊：`缩放 100% · 视野 45%`（放在「全」按钮左侧）。 */
  /** 右上角资源栏：粮食、军饷、军功、预备兵横排（小图标 + 数字），位于顶栏缩放角标左侧。 */
  _renderMapResources(ctx, panel) {
    const host = this.panel;
    host._mapResourceRects = [];
    let data = null;
    try {
      data = host._providers.getMapResources?.() || null;
    } catch {
      data = null;
    }
    this._lastMapResourceData = data;

    // 缩放角标左缘：与 _renderZoomBadge 同口径（文本宽 + 左右各 10 + 间距 8 + 与资源栏间距 10）
    const allRect = host._buttonRects()?.all || null;
    let rightLimit = panel.x + panel.w - PAD;
    if (host._baseMapWidth > 0 && allRect) {
      const badgeText = `缩放 ${Math.round(host._zoom * 100)}% · 视野 ${Math.round(host._visibleAreaRatio() * 100)}%`;
      ctx.save();
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      const badgeW = Math.ceil(ctx.measureText(badgeText).width + 20);
      ctx.restore();
      rightLimit = allRect.x - 8 - badgeW - 10;
    } else if (allRect) {
      rightLimit = allRect.x - 10;
    }

    ctx.save();
    ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const h = 30;
    const y = panel.y + (HEADER_H - h) / 2;
    const gap = 6;
    const items = MAP_RESOURCE_BAR_ITEMS.map(item => {
      const text = formatMapResourceCount(data?.[item.field]);
      const w = Math.max(80, Math.ceil(8 + 22 + 6 + ctx.measureText(text).width + 10));
      return { ...item, text, w };
    });
    const totalW = items.reduce((sum, item) => sum + item.w, 0) + gap * (items.length - 1);
    let cursorX = Math.max(panel.x + 120, rightLimit - totalW);
    const rects = [];

    for (const item of items) {
      const isHover = host._mapResourceHoverKey === item.key;
      const isPinned = host._mapResourcePinnedKey === item.key;
      const highlighted = isHover || isPinned;
      ctx.fillStyle = highlighted ? 'rgba(92, 74, 42, 0.96)' : 'rgba(38, 32, 24, 0.94)';
      this._roundRect(ctx, cursorX, y, item.w, h, 6);
      ctx.fill();
      ctx.strokeStyle = highlighted ? '#f0d9a8' : (isPinned ? '#e6c07a' : 'rgba(160, 130, 86, 0.75)');
      ctx.lineWidth = highlighted || isPinned ? 1.4 : 1;
      this._roundRect(ctx, cursorX, y, item.w, h, 6);
      ctx.stroke();

      drawMapResourceIcon(ctx, item.key, cursorX + 8 + 11, y + h / 2 + 0.5, 21);

      ctx.fillStyle = '#ffefc6';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.text, cursorX + 8 + 22 + 6, y + h / 2 + 0.5);

      rects.push({ key: item.key, x: cursorX, y, w: item.w, h });
      cursorX += item.w + gap;
    }
    host._mapResourceRects = rects;
    ctx.restore();
  }

  /** 资源说明浮窗：鼠标停留或点击固定时展示标题、当前值、单位属性、介绍描述与兵源明细。 */
  _renderMapResourceTooltip(ctx, panel) {
    const host = this.panel;
    const activeKey = host._mapResourceHoverKey || host._mapResourcePinnedKey;
    if (!activeKey) return;
    const model = buildMapResourceTooltipModel(activeKey, this._lastMapResourceData);

    ctx.save();
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    const boxW = 312;
    const pad = 13;
    const innerW = boxW - pad * 2;
    const descLines = wrapMapTooltipText(ctx, model.desc, innerW);
    const extra = model.extra || [];

    // 预计算总高度，确保底板一次画准
    const boxH = 12
      + 22 // 标题行
      + 27 // 单位标签行
      + 11 // 分隔线与间距
      + descLines.length * 18
      + (extra.length > 0 || model.sectionTitle ? 10 : 0)
      + (model.sectionTitle ? 20 : 0)
      + extra.length * 20
      + 8 + 16 + 12; // 底部提示

    const rects = Array.isArray(host._mapResourceRects) ? host._mapResourceRects : [];
    const anchor = rects.find(r => r.key === activeKey) || null;
    const rawX = anchor ? (anchor.x + anchor.w - boxW) : (panel.x + panel.w - boxW - 240);
    const bx = Math.max(panel.x + 10, Math.min(panel.x + panel.w - boxW - 10, rawX));
    const by = panel.y + HEADER_H + 4;

    this._roundRect(ctx, bx, by, boxW, boxH, 8);
    ctx.fillStyle = 'rgba(22, 18, 13, 0.96)';
    ctx.fill();
    ctx.strokeStyle = '#c49a52';
    ctx.lineWidth = 1.4;
    this._roundRect(ctx, bx, by, boxW, boxH, 8);
    ctx.stroke();

    let cy = by + 12;
    // 标题 + 右侧当前数值（带单位）
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.font = 'bold 15px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.fillText(model.title, bx + pad, cy + 2);
    ctx.textAlign = 'right';
    ctx.font = 'bold 14px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#ffd86b';
    ctx.fillText(`${model.countText} ${model.unit}`, bx + boxW - pad, cy + 3);
    cy += 22;

    // 单位属性小标签
    const unitText = `单位：${model.unit}`;
    ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
    const tagW = Math.ceil(ctx.measureText(unitText).width + 16);
    this._roundRect(ctx, bx + pad, cy, tagW, 21, 5);
    ctx.fillStyle = 'rgba(143, 214, 161, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(143, 214, 161, 0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#8fd6a1';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(unitText, bx + pad + 8, cy + 10.5);
    cy += 27;

    // 分隔线
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx + pad, cy + 0.5);
    ctx.lineTo(bx + boxW - pad, cy + 0.5);
    ctx.stroke();
    cy += 11;

    // 介绍描述
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#e5dfd3';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (const line of descLines) {
      ctx.fillText(line, bx + pad, cy);
      cy += 18;
    }

    if (extra.length > 0 || model.sectionTitle) cy += 10;
    if (model.sectionTitle) {
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#c9a86a';
      ctx.fillText(model.sectionTitle, bx + pad, cy + 2);
      cy += 20;
    }
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    for (const row of extra) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#cdbd9b';
      ctx.fillText(row.label, bx + pad, cy);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f4e2b8';
      ctx.fillText(row.value, bx + boxW - pad, cy, innerW - 110);
      cy += 20;
    }

    // 底部交互提示
    cy += 8;
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#9a8b70';
    ctx.textAlign = 'left';
    ctx.fillText('悬停查看 · 点击图标固定 / 取消固定', bx + pad, cy);
    ctx.restore();
  }

  _renderZoomBadge(ctx, panel) {
    const host = this.panel;
    if (!(host._baseMapWidth > 0)) return;
    const allRect = host._buttonRects().all;
    if (!allRect) return;
    const text = `缩放 ${Math.round(host._zoom * 100)}% · 视野 ${Math.round(host._visibleAreaRatio() * 100)}%`;
    ctx.save();
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    const padX = 10;
    const h = 22;
    const w = Math.ceil(ctx.measureText(text).width + padX * 2);
    const x = allRect.x - 8 - w;
    const y = allRect.y + (allRect.h - h) / 2;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = 'rgba(60, 50, 38, 0.7)';
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
    ctx.restore();
  }

/** 位置标签（视口左上）：最近地标名 + 视野占比。 */
  _renderLocationBadge(ctx) {
    const host = this.panel;
    if (!(host._baseMapWidth > 0)) return;
    const view = host._viewport;
    const centerWorld = host._screenToWorld(view.left + view.width / 2, view.top + view.height / 2);
    let name = '';
    if (centerWorld) {
      let best = null;
      let bestDist = Infinity;
      const consider = (list) => {
        for (const entry of Array.isArray(list) ? list : []) {
          if (!entry) continue;
          const ex = Number(entry.x);
          const ey = Number(entry.y);
          if (!Number.isFinite(ex) || !Number.isFinite(ey)) continue;
          const d = (ex - centerWorld.x) ** 2 + (ey - centerWorld.y) ** 2;
          if (d < bestDist) { bestDist = d; best = entry; }
        }
      };
      consider(host._logicNodes);
      consider(host._cities);
      name = best?.name ? String(best.name) : '';
    }
    const text = `${name || '当前区域'}周边 · 视野 ${Math.round(host._visibleAreaRatio() * 100)}%`;
    ctx.save();
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    const dot = 6;
    const padX = 9;
    const gap = 6;
    const h = 22;
    const w = Math.ceil(padX * 2 + dot + gap + ctx.measureText(text).width);
    const x = view.left + 12;
    const y = view.top + 12;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = 'rgba(20, 17, 12, 0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.8)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, x, y, w, h, h / 2);
    ctx.stroke();
    ctx.fillStyle = '#ffe9b0';
    ctx.beginPath();
    ctx.arc(x + padX + dot / 2, y + h / 2, dot / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f0d9a8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX + dot + gap, y + h / 2 + 0.5);
    ctx.restore();
  }

/** 右下鹰眼小地图：全图缩略 + 据点/军团/玩家点位 + 金色视野框 + 折叠钮。 */
  _renderMinimap(ctx) {
    const host = this.panel;
    if (!(host._baseMapWidth > 0)) return;
    const rect = host._minimapRect();
    ctx.save();
    if (host._minimapCollapsed) {
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.fillStyle = 'rgba(20, 15, 10, 0.90)';
      ctx.fill();
      ctx.strokeStyle = '#8B7355';
      ctx.lineWidth = 2;
      this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
      ctx.stroke();
      ctx.fillStyle = '#f0d9a8';
      ctx.font = 'bold 14px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('图', rect.x + rect.w / 2, rect.y + rect.h / 2 + 1);
      ctx.restore();
      return;
    }

    // 背板 + 圆角裁剪
    ctx.save();
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
    ctx.fillStyle = 'rgba(20, 15, 10, 0.90)';
    ctx.fill();
    ctx.clip();

    // 全图缩略底图（复用静态地图缓存，cover 裁剪）
    const cache = host._staticCanvas;
    const cw = cache ? (cache.width || 0) : 0;
    const ch = cache ? (cache.height || 0) : 0;
    if (cw > 0 && ch > 0) {
      const scale = Math.max(rect.w / cw, rect.h / ch);
      const sw = rect.w / scale;
      const sh = rect.h / scale;
      ctx.drawImage(cache, (cw - sw) / 2, (ch - sh) / 2, sw, sh, rect.x, rect.y, rect.w, rect.h);
    }
    ctx.fillStyle = 'rgba(10, 8, 6, 0.22)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    // 世界坐标 → 小地图像素
    const toMini = (wx, wy) => {
      const map = host.worldToMap(wx, wy);
      return {
        x: rect.x + (map.x / Math.max(1, host._mapWidth)) * rect.w,
        y: rect.y + (map.y / Math.max(1, host._mapHeight)) * rect.h
      };
    };
    const insideRect = p => p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
    const drawSite = (entry) => {
      if (!entry) return;
      const wx = Number(entry.x);
      const wy = Number(entry.y);
      if (!Number.isFinite(wx) || !Number.isFinite(wy)) return;
      if (!this._isPointExplored(wx, wy)) return; // 未探索站点不在鹰眼显示
      const p = toMini(wx, wy);
      if (!insideRect(p)) return;
      ctx.fillStyle = CITY_FACTION_COLORS[entry.factionId] || CITY_DEFAULT_COLOR;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - 2, p.y - 2, 4, 4);
    };
    // 鹰眼底图后叠战略墨雾（在站点与军团圆点之下，已探索区 alpha=0 不影响站点色块）
    const fog = this._resolveFogSystem();
    const miniFogSnapshot = fog && typeof fog.getExploredFogSnapshot === 'function'
      ? fog.getExploredFogSnapshot()
      : null;
    if (miniFogSnapshot) {
      const { originX, originY, cellSize, cols, rows } = miniFogSnapshot;
      const mTl = toMini(originX, originY);
      const mBr = toMini(originX + cols * cellSize, originY + rows * cellSize);
      this._blitFogCanvas(ctx, miniFogSnapshot, mTl.x, mTl.y, mBr.x, mBr.y);
    }

    for (const node of host._logicNodes) drawSite(node);
    for (const city of (host._logicNodes.length === 0 ? host._cities : [])) drawSite(city);

    const playerFaction = host._providers.getPlayerFactionId?.() || null;
    for (const army of host._armies) {
      const view = army._fogView || null;
      if (view && view.mode === 'hidden') continue;
      if (view && view.mode === 'snapshot') {
        // 残影圆点只用快照坐标（view.x/y），低透明不画 selected 圈
        const sp = toMini(view.x, view.y);
        if (!insideRect(sp)) continue;
        ctx.save();
        try {
          ctx.globalAlpha = view.isStale ? 0.25 : 0.45;
          ctx.fillStyle = CITY_FACTION_COLORS[army.factionId] || '#8b93a7';
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(200, 200, 200, 0.8)';
          ctx.lineWidth = 1;
          ctx.stroke();
        } finally {
          ctx.restore();
        }
        continue;
      }
      const p = toMini(army.x, army.y);
      if (!insideRect(p)) continue;
      const own = playerFaction != null && String(army.factionId || '') === String(playerFaction);
      const selected = host._selected?.id === army.id;
      ctx.fillStyle = own ? '#e8c25a' : (CITY_FACTION_COLORS[army.factionId] || '#5b8fc9');
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? 3 : 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (selected) {
        ctx.strokeStyle = '#ffe9b0';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const player = host._playerWorldPosition();
    if (player) {
      const p = toMini(player.x, player.y);
      if (insideRect(p)) {
        ctx.fillStyle = '#59d96b';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 当前视野框：金色 + 10% 填充 + 左上/右下角标
    if (host._mapWidth > 0 && host._mapHeight > 0) {
      const rx = rect.x + (host._scrollX / host._mapWidth) * rect.w;
      const ry = rect.y + (host._scrollY / host._mapHeight) * rect.h;
      const rw = (host._viewport.width / host._mapWidth) * rect.w;
      const rh = (host._viewport.height / host._mapHeight) * rect.h;
      const left = Math.max(rect.x, Math.min(rect.x + rect.w, rx));
      const top = Math.max(rect.y, Math.min(rect.y + rect.h, ry));
      const right = Math.max(rect.x, Math.min(rect.x + rect.w, rx + rw));
      const bottom = Math.max(rect.y, Math.min(rect.y + rect.h, ry + rh));
      const vw = Math.max(2, right - left);
      const vh = Math.max(2, bottom - top);
      ctx.fillStyle = 'rgba(255, 233, 176, 0.10)';
      ctx.fillRect(left, top, vw, vh);
      ctx.strokeStyle = '#ffe9b0';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(left + 0.75, top + 0.75, Math.max(1, vw - 1.5), Math.max(1, vh - 1.5));
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(left, top + 7);
      ctx.lineTo(left, top);
      ctx.lineTo(left + 7, top);
      ctx.moveTo(right, bottom - 7);
      ctx.lineTo(right, bottom);
      ctx.lineTo(right - 7, bottom);
      ctx.stroke();
    }
    ctx.restore();

    // 外框描边
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 6);
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 左上标题「全图」
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 10px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 3;
    ctx.fillText('全图', rect.x + 8, rect.y + 6);
    ctx.shadowBlur = 0;

    // 右上折叠钮 ▾
    const btn = host._minimapToggleRect();
    this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 4);
    ctx.fillStyle = 'rgba(20, 15, 10, 0.9)';
    ctx.fill();
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1;
    this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 4);
    ctx.stroke();
    ctx.fillStyle = '#f0d9a8';
    ctx.font = 'bold 11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('▾', btn.x + btn.w / 2, btn.y + btn.h / 2 + 1);
    ctx.restore();
  }

  _renderBottomBar(ctx, panel) {
    const host = this.panel;
    const bar = host._bottomBarRect();
    ctx.save();
    ctx.fillStyle = 'rgba(16, 13, 10, 0.92)';
    ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bar.x + PAD, bar.y + 0.5);
    ctx.lineTo(bar.x + bar.w - PAD, bar.y + 0.5);
    ctx.stroke();

    const rects = host._barButtonRects();
    for (const rect of rects) {
      const active = host._activeDrawer === rect.key;
      // 与 ARPG IconButton 同一套外观：直角方钮、暗底 rgba(40,40,40,0.85)、2px #888 边、HudIconPainter 矢量图标 + 底部 Arial 标签
      ctx.fillStyle = rect.disabled ? 'rgba(40, 40, 40, 0.55)'
        : (active ? 'rgba(80, 68, 46, 0.95)' : 'rgba(40, 40, 40, 0.85)');
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeStyle = rect.disabled ? 'rgba(120, 120, 120, 0.6)' : (active ? '#ffd479' : '#888');
      ctx.lineWidth = 2;
      ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      // 图标定位/尺寸与 IconButton._renderStaticChrome 一致（cy - h*0.12, 边长 h*0.62）
      ctx.save();
      if (rect.disabled) ctx.globalAlpha = 0.35;
      HudIconPainter.draw(ctx, rect.icon, cx, cy - rect.h * 0.12, Math.floor(rect.h * 0.62));
      ctx.restore();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${Math.floor(rect.h * 0.22)}px Arial`;
      ctx.fillStyle = rect.disabled ? 'rgba(221, 221, 221, 0.4)' : '#dddddd';
      ctx.fillText(rect.label, cx, cy + rect.h * 0.3);

      if (rect.disabled) {
        // 顶部「建设中」条（P1 置灰不可点、不响应）
        ctx.fillStyle = 'rgba(96, 52, 36, 0.95)';
        ctx.fillRect(rect.x + 1, rect.y + 1, rect.w - 2, 13);
        ctx.fillStyle = '#f0c9a8';
        ctx.font = 'bold 8.5px system-ui, "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('建设中', cx, rect.y + 7.5);
      } else {
        const badge = host._barBadge(rect.key);
        if (badge > 0) {
          const bx = rect.x + rect.w - 5;
          const by = rect.y + 6;
          ctx.beginPath();
          ctx.arc(bx, by, 7, 0, Math.PI * 2);
          ctx.fillStyle = rect.key === 'army' ? '#e8c25a' : '#c9442f';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = rect.key === 'army' ? '#1c1710' : '#fff3e0';
          ctx.font = 'bold 9px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badge > 9 ? '9+' : String(badge), bx, by + 0.5);
        }
      }
    }
    this._renderLegend(ctx, panel, rects);
    ctx.restore();
  }

/** 底栏右侧：地形图例 + 操作提示（空间不足时自动让位不画）。 */
  _renderLegend(ctx, panel, barButtons = null) {
    const host = this.panel;
    const bar = host._bottomBarRect();
    const buttons = Array.isArray(barButtons) ? barButtons : host._barButtonRects();
    const lastButton = buttons[buttons.length - 1] || null;
    const buttonsEnd = lastButton ? lastButton.x + lastButton.w : panel.x + PAD;
    const items = [
      { color: TERRAIN_COLORS.mountain, label: '山脉' },
      { color: TERRAIN_COLORS.forest, label: '森林' },
      { color: TERRAIN_COLORS.yellowRiver, label: '河流' },
      { color: TERRAIN_COLORS.plain, label: '平原' }
      // 通行状态格子底色已移除：通行关系由编辑器配置的路径边线表达，图例不再列出五态色块
    ];
    const hint = 'M / ESC 关闭地图 → 回到当前 ARPG 场景 · 拖动查看 · 滚轮/＋－缩放';
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'middle';
    let legendW = 0;
    for (const item of items) legendW += 20 + ctx.measureText(item.label).width + 18;
    legendW = Math.max(0, legendW - 18);
    const hintW = ctx.measureText(hint).width;
    const blockW = Math.max(legendW, hintW);
    const right = bar.x + bar.w - PAD;
    const x0 = right - blockW;
    if (x0 < buttonsEnd + 16) return;
    let x = x0;
    const legendY = bar.y + 23;
    ctx.textAlign = 'left';
    for (const item of items) {
      ctx.fillStyle = item.color;
      ctx.fillRect(x, legendY - 6, 14, 12);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, legendY - 6, 14, 12);
      ctx.fillStyle = '#cbb98f';
      ctx.fillText(item.label, x + 20, legendY);
      x += 20 + ctx.measureText(item.label).width + 18;
    }
    ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
    ctx.textAlign = 'right';
    ctx.fillText(hint, right, bar.y + 46);
  }

/** 右侧覆盖式抽屉：标题/关闭钮/可滚内容/滚动条/底提示（内容只读投影）。 */
  _renderDrawer(ctx) {
    const host = this.panel;
    host._drawerRects = [];
    const kind = host._activeDrawer;
    if (!kind) return;
    const rect = host._drawerRect();
    // 军团抽屉（P1 迁移）：保持当前抽屉外框尺寸，内容整体复用 ARPG 层 LegionPanel
    if (kind === 'army') {
      const armyPanel = host._hostedLegionPanel();
      if (armyPanel) {
        ctx.save();
        armyPanel.renderHosted(ctx, { x: rect.x, y: rect.y, width: rect.w, height: rect.h });
        ctx.restore();
        return;
      }
    }
    const meta = host._drawerMeta(kind);
    const status = host._drawerStatusText(kind);
    const scrollTop = Math.max(0, host._drawerScrollTop);
    ctx.save();

    // 背板 + 阴影 + 金边
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.fillStyle = 'rgba(24, 20, 15, 0.955)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
    ctx.stroke();

    // 标题 + 状态 + 关闭钮
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 15px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.fillText(meta.title, rect.x + 14, rect.y + 20);
    const closeRect = { x: rect.x + rect.w - 14 - 22, y: rect.y + 9, w: 22, h: 22 };
    if (status) {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#c9bfa8';
      ctx.textAlign = 'right';
      ctx.fillText(status, closeRect.x - 8, rect.y + 21, Math.max(40, closeRect.x - 8 - rect.x - 86));
    }
    ctx.fillStyle = 'rgba(120, 40, 40, 0.85)';
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 4);
    ctx.stroke();
    ctx.fillStyle = '#ffe9e9';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✕', closeRect.x + closeRect.w / 2, closeRect.y + closeRect.h / 2 + 1);
    host._drawerRects.push({ type: 'item', ...closeRect, action: 'close' });

    // 标题分隔线
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rect.x + 12, rect.y + 43.5);
    ctx.lineTo(rect.x + rect.w - 12, rect.y + 43.5);
    ctx.stroke();

    const clipTop = rect.y + 46;
    const clipBottom = rect.y + rect.h - 24;
    const startY = rect.y + 54 - scrollTop;
    const area = {
      x: rect.x + 14,
      w: rect.w - 28 - 6,
      top: startY,
      clipTop,
      clipBottom
    };
    const register = (x, y, w, h, action, extra = {}) => {
      if (y + h < clipTop || y > clipBottom) return;
      host._drawerRects.push({ type: 'item', x, y, w, h, action, ...extra });
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x + 1, clipTop, rect.w - 2, Math.max(1, clipBottom - clipTop));
    ctx.clip();

    let endY = startY;
    if (kind === 'army') endY = this._drawArmyUnavailableContent(ctx, area);
    else if (kind === 'site') endY = this._drawSiteDrawerContent(ctx, area, register);
    else if (kind === 'military') endY = this._drawMilitaryDrawerContent(ctx, area, register);
    else if (kind === 'personnel') endY = this._drawPersonnelDrawerContent(ctx, area, register);
    else if (kind === 'system') endY = this._drawSystemDrawerContent(ctx, area, register);
    ctx.restore();

    // 滚动高度统计与夹紧（下一帧生效，单帧误差可接受）
    const contentHeight = Math.max(0, endY - startY);
    const viewHeight = Math.max(1, clipBottom - clipTop);
    host._drawerMaxScroll = Math.max(0, contentHeight - viewHeight + 4);
    if (host._drawerScrollTop > host._drawerMaxScroll) host._drawerScrollTop = host._drawerMaxScroll;

    // 滚动条
    if (host._drawerMaxScroll > 0) {
      const trackX = rect.x + rect.w - 8;
      const trackY = clipTop + 4;
      const trackH = Math.max(10, viewHeight - 8);
      const thumbH = Math.max(18, Math.round(trackH * Math.min(1, viewHeight / Math.max(viewHeight, contentHeight))));
      const thumbY = trackY + Math.round((trackH - thumbH) * Math.min(1, host._drawerScrollTop / host._drawerMaxScroll));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      this._roundRect(ctx, trackX, trackY, 3, trackH, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(240, 217, 168, 0.5)';
      this._roundRect(ctx, trackX, thumbY, 3, thumbH, 2);
      ctx.fill();
    }

    // 底部提示
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.7)';
    ctx.fillText(meta.hint, rect.x + 14, rect.y + rect.h - 13, rect.w - 28);
    ctx.restore();
  }

/** 抽屉内小按钮（暗底金边，与军团浮层按钮同观感）。 */
  _drawDrawerButton(ctx, x, y, w, h, label, active = false) {
    this._roundRect(ctx, x, y, w, h, 6);
    ctx.fillStyle = active ? 'rgba(70, 58, 40, 0.95)' : 'rgba(48, 40, 30, 0.95)';
    ctx.fill();
    ctx.strokeStyle = active ? '#ffe9b0' : '#a98a52';
    ctx.lineWidth = 1.3;
    this._roundRect(ctx, x, y, w, h, 6);
    ctx.stroke();
    ctx.fillStyle = active ? '#fff4d6' : '#f0d9a8';
    ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 0.5, Math.max(10, w - 8));
  }

/** 军团抽屉降级态（场景未装配 ARPG 军团面板时）：只提示不可用，不再展示占位假数据。 */
  _drawArmyUnavailableContent(ctx, area) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
    ctx.fillText('军团面板暂不可用', area.x, area.top + 16, area.w);
    return area.top + 40;
  }

/** 据点抽屉：己方据点列表 + 选中详情（等级/民心/耐久/库存/日产出）+ 定位。 */
  _drawSiteDrawerContent(ctx, area, register) {
    const host = this.panel;
    let y = area.top;
    const x = area.x;
    const w = area.w;
    const sites = host._ownSites();
    if (sites.length === 0) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
      ctx.fillText('暂无己方据点', x, y + 16, w);
      return y + 40;
    }
    if (!sites.some(site => String(site.id) === String(host._siteSelectedId))) {
      host._siteSelectedId = String(sites[0].id);
    }
    const getStock = site => {
      try {
        return host._providers.getSupplyStock?.(site.id) || null;
      } catch {
        return null;
      }
    };
    const stockText = stock => {
      if (!stock || !Number.isFinite(Number(stock.food))) return '粮 ——';
      const food = Math.max(0, Math.floor(Number(stock.food)));
      const cap = Number(stock.capacity);
      return Number.isFinite(cap) && cap > 0 ? `粮 ${food}/${Math.round(cap)}` : `粮 ${food}`;
    };

    const rowH = 44;
    for (const site of sites) {
      const selected = String(site.id) === String(host._siteSelectedId);
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.fillStyle = selected ? 'rgba(70, 58, 40, 0.95)' : 'rgba(40, 34, 26, 0.92)';
      ctx.fill();
      ctx.strokeStyle = selected ? '#ffe9b0' : 'rgba(139, 115, 85, 0.65)';
      ctx.lineWidth = selected ? 1.5 : 1;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.stroke();

      this._roundRect(ctx, x + 8, y + 9, 26, 26, 5);
      ctx.fillStyle = 'rgba(60, 50, 38, 0.95)';
      ctx.fill();
      ctx.strokeStyle = '#a98a52';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x + 8, y + 9, 26, 26, 5);
      ctx.stroke();
      ctx.fillStyle = '#f0d9a8';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(NODE_KIND_GLYPHS[site.kind] || '点', x + 21, y + 22.5);

      ctx.textAlign = 'left';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(String(site.name || site.id), x + 42, y + 15, Math.max(40, w - 42 - 80));
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
      ctx.fillText(`${NODE_KIND_LABELS[site.kind] || '据点'} · 己方`, x + 42, y + 31, Math.max(40, w - 42 - 80));

      ctx.textAlign = 'right';
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e8c25a';
      ctx.fillText(stockText(getStock(site)), x + w - 8, y + 22, 74);

      register(x, y, w, rowH, 'siteRow', { id: site.id });
      y += rowH + 6;
    }

    y += 4;
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + w, y + 0.5);
    ctx.stroke();
    y += 12;

    // 选中据点详情
    const site = sites.find(entry => String(entry.id) === String(host._siteSelectedId)) || sites[0];
    const stock = getStock(site);
    const states = host._cityStates();
    const state = states.find(entry => site.refId != null && String(entry?.id) === String(site.refId))
      || states.find(entry => String(entry?.nodeId) === String(site.id))
      || states.find(entry => String(entry?.id) === String(site.id))
      || null;
    const rows = [];
    rows.push(['类型', NODE_KIND_LABELS[site.kind] || '据点']);
    rows.push(['归属', '己方']);
    if (stock && Number.isFinite(Number(stock.food))) {
      rows.push(['粮草库存', stockText(stock).replace(/^粮 /, '')]);
    } else if (state?.resources && Number.isFinite(Number(state.resources.food))) {
      rows.push(['粮草库存', String(Math.max(0, Math.floor(Number(state.resources.food))))]);
    } else {
      rows.push(['粮草库存', '——']);
    }
    if (state) {
      if (Number.isFinite(Number(state.buildingLevel))) {
        rows.push(['治所等级', `Lv.${Math.floor(Number(state.buildingLevel))}`]);
      }
      if (Number.isFinite(Number(state.morale))) rows.push(['民心', String(Math.floor(Number(state.morale)))]);
      if (Number.isFinite(Number(state.damageRatio))) {
        rows.push(['耐久', `${Math.round((1 - Number(state.damageRatio)) * 100)}%`]);
      }
      const res = state.resources && typeof state.resources === 'object' ? state.resources : null;
      if (res) {
        if (Number.isFinite(Number(res.coin))) rows.push(['铜钱', String(Math.floor(Number(res.coin)))]);
        if (Number.isFinite(Number(res.wood))) rows.push(['木材', String(Math.floor(Number(res.wood)))]);
        if (Number.isFinite(Number(res.iron))) rows.push(['铁料', String(Math.floor(Number(res.iron)))]);
      }
      const prod = state.production && typeof state.production === 'object' ? state.production : null;
      if (prod) {
        const parts = Object.entries(prod)
          .filter(([, value]) => Number.isFinite(Number(value)) && Number(value) !== 0)
          .map(([key, value]) => `${RESOURCE_SHORT_LABELS[key] || key} ${Number(value) >= 0 ? '+' : ''}${Math.round(Number(value))}`);
        if (parts.length > 0) rows.push(['日产出', parts.join(' · ')]);
      }
      let hinterlandSummary = null;
      try { hinterlandSummary = host._providers.getCityHinterlandSummary?.(state.id) || null; } catch { hinterlandSummary = null; }
      if (hinterlandSummary) {
        if (Number.isFinite(Number(hinterlandSummary.dailyFoodUpkeep))) {
          rows.push(['人口日耗', `-${Math.floor(hinterlandSummary.dailyFoodUpkeep)} 粮${hinterlandSummary.foodDays != null ? `（余粮约支 ${hinterlandSummary.foodDays} 天）` : ''}`]);
        }
        if (hinterlandSummary.hinterlandText) rows.push(['辖区产业', hinterlandSummary.hinterlandText]);
      }
      if (state.destroyed === true) rows.push(['状态', '已摧毁']);
      else if (state.breached === true) rows.push(['状态', '关隘已破']);
      else if (state.active === false) rows.push(['状态', '已剿灭']);
    }
    const detailH = 46 + rows.length * 20 + 42;
    this._roundRect(ctx, x, y, w, detailH, 8);
    ctx.fillStyle = 'rgba(40, 34, 26, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.65)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, x, y, w, detailH, 8);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 14px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.fillText(String(site.name || site.id), x + 12, y + 20, Math.max(40, w - 96));
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8fd6a1';
    ctx.fillText('己方', x + w - 12, y + 20);

    let rowY = y + 45;
    ctx.textAlign = 'left';
    for (const [label, value] of rows) {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(240, 217, 168, 0.85)';
      ctx.fillText(label, x + 12, rowY);
      ctx.fillStyle = '#d6dbe8';
      ctx.fillText(String(value), x + 74, rowY, Math.max(20, w - 86));
      rowY += 20;
    }
    const btnW = 84;
    const btnH = 26;
    const btnX = x + w - 12 - btnW;
    const btnY = y + detailH - btnH - 8;
    this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '地图定位');
    register(btnX, btnY, btnW, btnH, 'locateNode', { id: site.id });
    y += detailH + 10;
    return y;
  }

/** 军务抽屉：战报入口 / 待决遭遇 / 围城 / 粮道告警（点击定位地图）。 */
  _drawMilitaryDrawerContent(ctx, area, register) {
    const host = this.panel;
    let y = area.top;
    const x = area.x;
    const w = area.w;
    const armies = host._ownArmies();
    const encounter = host._providers.getPendingEncounter?.() || null;
    const sieges = armies.filter(army => army.siege);
    const supplyAlerts = [];
    for (const army of armies) {
      const summary = host._armySummaryFor(army.id);
      const lane = summary?.supplyLane || null;
      if (lane?.status === 'threatened' || lane?.status === 'cut') {
        supplyAlerts.push({ army, summary, lane });
      }
    }
    const drawSection = (title, countText) => {
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.textAlign = 'left';
      ctx.fillText(title, x, y + 8);
      if (countText) {
        ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
        ctx.textAlign = 'right';
        ctx.fillText(countText, x + w, y + 8);
      }
      y += 22;
    };
    const drawEmpty = text => {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 8, w);
      y += 26;
    };

    // 战报
    drawSection('战报', '历史');
    const reportBtnH = 30;
    this._drawDrawerButton(ctx, x, y, w, reportBtnH, '打开历史战报');
    register(x, y, w, reportBtnH, 'openPanel', { kind: 'battleReport' });
    y += reportBtnH + 12;

    // 待决遭遇
    drawSection('待决遭遇', String(encounter ? 1 : 0));
    if (encounter) {
      const kindLabel = encounter.kind === 'city' ? '攻城'
        : (encounter.kind === 'pass' ? '关隘' : (encounter.kind === 'banditLair' ? '剿匪' : '野战'));
      const node = host._logicNodes.find(entry => String(entry.id) === String(encounter.nodeId));
      const cardH = 52;
      this._roundRect(ctx, x, y, w, cardH, 6);
      ctx.fillStyle = 'rgba(64, 44, 30, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(196, 106, 74, 0.8)';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x, y, w, cardH, 6);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(`${kindLabel}${node?.name ? ` · ${node.name}` : ''}`, x + 10, y + 16, Math.max(30, w - 76));
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2b79a';
      ctx.fillText(`军团 ${encounter.unitId || '——'} · 等待应对`, x + 10, y + 34, Math.max(30, w - 76));
      const btnW = 56;
      const btnH = 24;
      const btnX = x + w - 8 - btnW;
      const btnY = y + (cardH - btnH) / 2;
      this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '处理');
      register(btnX, btnY, btnW, btnH, 'openEncounter');
      y += cardH + 10;
    } else {
      drawEmpty('当前无待决遭遇');
    }
    y += 4;

    // 围城
    drawSection('围城', String(sieges.length));
    if (sieges.length === 0) drawEmpty('当前无进行中的围城');
    for (const army of sieges) {
      const summary = host._armySummaryFor(army.id);
      const startDay = Math.max(1, Number(army.siege.startDay) || 1);
      const currentDay = Math.max(1, Number(summary?.day) || startDay);
      const elapsed = Math.max(0, currentDay - startDay);
      const phase = SIEGE_PHASE_LABELS[army.siege.phase] || '围城';
      const rowH = 42;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.fillStyle = 'rgba(40, 34, 26, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(139, 115, 85, 0.65)';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(String(summary?.name || army.name || army.id), x + 10, y + 14, Math.max(30, w - 66));
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2a85c';
      ctx.fillText(`第 ${elapsed + 1} 日 · ${phase}`, x + 10, y + 30, Math.max(30, w - 66));
      const btnW = 48;
      const btnH = 24;
      const btnX = x + w - 8 - btnW;
      const btnY = y + (rowH - btnH) / 2;
      this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '定位');
      register(btnX, btnY, btnW, btnH, 'locateArmy', { id: army.id });
      y += rowH + 8;
    }
    y += 4;

    // 粮道告警
    drawSection('粮道告警', String(supplyAlerts.length));
    if (supplyAlerts.length === 0) drawEmpty('粮道畅通，暂无告警');
    for (const { army, summary, lane } of supplyAlerts) {
      const rowH = 46;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.fillStyle = 'rgba(56, 38, 28, 0.92)';
      ctx.fill();
      ctx.strokeStyle = lane.status === 'cut' ? 'rgba(214, 74, 60, 0.8)' : 'rgba(196, 154, 82, 0.7)';
      ctx.lineWidth = 1;
      this._roundRect(ctx, x, y, w, rowH, 6);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      const laneLabel = SUPPLY_LANE_LABELS[lane.status] || lane.status;
      ctx.fillText(`${summary?.name || army.name || army.id} · ${summary?.hasOwnCamp ? `${laneLabel}·自建仓免断道` : laneLabel}`,
        x + 10, y + 15, Math.max(30, w - 66));
      const rawDays = summary?.supplyDays;
      const dayText = rawDays != null && Number.isFinite(Number(rawDays))
        ? `存粮可支 ${Math.max(0, Math.round(Number(rawDays) * 10) / 10)} 日`
        : '存粮情况未知';
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = lane.status === 'cut' ? '#e28b7c' : '#e8c766';
      ctx.fillText(dayText, x + 10, y + 32, Math.max(30, w - 66));
      const btnW = 48;
      const btnH = 24;
      const btnX = x + w - 8 - btnW;
      const btnY = y + (rowH - btnH) / 2;
      this._drawDrawerButton(ctx, btnX, btnY, btnW, btnH, '定位');
      register(btnX, btnY, btnW, btnH, 'locateArmy', { id: army.id });
      y += rowH + 8;
    }
    y += 4;
    return y;
  }

/** 人事抽屉：将领名册 + 快捷入口（军团/亲卫/图鉴/战报）。 */
  _drawPersonnelDrawerContent(ctx, area, register) {
    const host = this.panel;
    let y = area.top;
    const x = area.x;
    const w = area.w;
    let generals = [];
    try {
      const raw = host._providers.getLegionGenerals?.();
      generals = Array.isArray(raw) ? raw.filter(entry => entry && entry.name) : [];
    } catch {
      generals = [];
    }
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.textAlign = 'left';
    ctx.fillText('将领', x, y + 8);
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.8)';
    ctx.textAlign = 'right';
    ctx.fillText(String(generals.length), x + w, y + 8);
    y += 22;
    if (generals.length === 0) {
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
      ctx.textAlign = 'left';
      ctx.fillText('暂未获取到将领名册，明细在军团面板查看', x, y + 8, w);
      y += 28;
    } else {
      for (const general of generals) {
        const rowH = 30;
        this._roundRect(ctx, x, y, w, rowH, 6);
        ctx.fillStyle = 'rgba(40, 34, 26, 0.92)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(139, 115, 85, 0.5)';
        ctx.lineWidth = 1;
        this._roundRect(ctx, x, y, w, rowH, 6);
        ctx.stroke();
        ctx.fillStyle = '#e8c25a';
        ctx.beginPath();
        ctx.arc(x + 14, y + rowH / 2, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#f0d9a8';
        ctx.fillText(String(general.name), x + 26, y + rowH / 2 + 0.5, Math.max(30, w - 76));
        ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = 'rgba(203, 185, 143, 0.75)';
        ctx.textAlign = 'right';
        ctx.fillText('将领', x + w - 10, y + rowH / 2 + 0.5);
        y += rowH + 6;
      }
    }
    y += 10;
    ctx.strokeStyle = 'rgba(139, 115, 85, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + w, y + 0.5);
    ctx.stroke();
    y += 12;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f0d9a8';
    ctx.fillText('快捷入口', x, y + 8);
    y += 22;
    const entries = [
      { label: '军团面板（将领 / 名册 / 俘虏）', kind: 'legion' },
      { label: '亲卫队', kind: 'companion' },
      { label: '英雄图鉴', kind: 'handbook' },
      { label: '战报记录', kind: 'battleReport' }
    ];
    for (const entry of entries) {
      const bh = 34;
      this._drawDrawerButton(ctx, x, y, w, bh, entry.label);
      register(x, y, w, bh, 'openPanel', { kind: entry.kind });
      y += bh + 8;
    }
    return y;
  }

/** 系统抽屉：战报/系统菜单/返回 ARPG 场景。 */
  _drawSystemDrawerContent(ctx, area, register) {
    let y = area.top;
    const x = area.x;
    const w = area.w;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.75)';
    ctx.fillText('存档 / 设置 / 返回当前 ARPG 场景', x, y + 8, w);
    y += 24;
    const entries = [
      { label: '战报记录', kind: 'battleReport' },
      { label: '系统菜单（存读档 / 设置）', kind: 'system' }
    ];
    for (const entry of entries) {
      const bh = 38;
      this._drawDrawerButton(ctx, x, y, w, bh, entry.label);
      register(x, y, w, bh, 'openPanel', { kind: entry.kind });
      y += bh + 10;
    }
    const bh = 38;
    this._drawDrawerButton(ctx, x, y, w, bh, '返回 ARPG 场景', true);
    register(x, y, w, bh, 'closeMap');
    y += bh + 14;
    ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(203, 185, 143, 0.6)';
    ctx.fillText('按 M / ESC 也可关闭大地图回到当前场景', x, y + 8, w);
    y += 24;
    return y;
  }

  _drawSelectionButton(ctx, def, active = false) {
    this._roundRect(ctx, def.x, def.y, def.w, def.h, 5);
    ctx.fillStyle = def.disabled ? 'rgba(46, 44, 40, 0.8)'
      : (active ? 'rgba(90, 74, 48, 0.98)' : 'rgba(48, 40, 30, 0.95)');
    ctx.fill();
    ctx.strokeStyle = def.disabled ? 'rgba(120, 112, 100, 0.5)' : (active ? '#ffe9b0' : '#a98a52');
    ctx.lineWidth = 1.2;
    this._roundRect(ctx, def.x, def.y, def.w, def.h, 5);
    ctx.stroke();
    ctx.fillStyle = def.disabled ? 'rgba(190, 182, 165, 0.45)' : '#f0d9a8';
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.label, def.x + def.w / 2, def.y + def.h / 2 + 0.5, Math.max(10, def.w - 6));
  }

/** 多选紧凑条：C 迷你条（默认 42px）/ A 单位卡带（展开 66px）+ 批量动作按钮。 */
  _renderSelectionBar(ctx) {
    const host = this.panel;
    host._selectionRects = [];
    if (!host._selection || host._selection.size === 0) return;
    const markers = host._selectedArmyMarkers();
    if (markers.length === 0) return;
    const rect = host._selectionBarRect();
    const expanded = host._selectionExpanded;
    const totalAlive = markers.reduce((sum, army) => sum + (Number(army.aliveCount) || 0), 0);
    const moraleValues = markers.map(army => Number(army.morale)).filter(Number.isFinite);
    const avgMorale = moraleValues.length
      ? Math.round(moraleValues.reduce((sum, value) => sum + value, 0) / moraleValues.length)
      : null;
    const warningCount = markers.filter(army => {
      const lane = host._armySummaryFor(army.id)?.supplyLane?.status;
      return lane === 'threatened' || lane === 'cut';
    }).length;
    const summaryRest = `总兵力 ${totalAlive}`
      + (avgMorale != null ? ` · 均士气 ${avgMorale}` : '')
      + (warningCount > 0 ? ` · 粮道告警 ${warningCount}` : '');
    const actionable = markers.some(army => !army.siege);

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8);
    ctx.fillStyle = 'rgba(24, 20, 15, 0.94)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#8B7355';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8);
    ctx.stroke();

    // 左侧数量徽标
    const cy = rect.y + rect.h / 2;
    ctx.beginPath();
    ctx.arc(rect.x + 23, cy, 13, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(90, 74, 48, 0.95)';
    ctx.fill();
    ctx.strokeStyle = '#e8c25a';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffe9b0';
    ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(markers.length), rect.x + 23, cy + 0.5);

    // 右侧动作按钮（右对齐，绘制顺序：行军/驻守/撤退/部署▾/清空/收起|详情；标签由军令目录派生）
    const btnDefs = buildSelectionBarButtons(expanded, actionable);
    const btnH = 26;
    const btnGap = 6;
    const btnY = rect.y + (rect.h - btnH) / 2;
    let cursor = rect.x + rect.w - 10;
    const buttonRects = [];
    for (const def of btnDefs) {
      const bx = cursor - def.w;
      buttonRects.push({ ...def, x: bx, y: btnY, w: def.w, h: btnH });
      cursor = bx - btnGap;
    }
    buttonRects.reverse();
    const buttonsStart = buttonRects[0]?.x ?? (rect.x + rect.w);
    const textX = rect.x + 44;

    if (!expanded) {
      // C 款迷你条：单行摘要
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      const lead = `已选 ${markers.length} 支`;
      ctx.fillText(lead, textX, cy + 0.5);
      const leadW = ctx.measureText(lead).width;
      const restMax = Math.max(1, buttonsStart - 10 - (textX + leadW + 10));
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#c9bfa8';
      ctx.fillText(summaryRest, textX + leadW + 10, cy + 1, restMax);
    } else {
      // A 款单位卡带：左侧两行摘要 + 军团卡（尽宽显示，超出在右侧军团抽屉查看）
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0d9a8';
      ctx.fillText(`已选 ${markers.length} 支军团`, textX, rect.y + 22, 104);
      ctx.font = '10.5px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#c9bfa8';
      ctx.fillText(summaryRest, textX, rect.y + 42, 104);

      const cardsX = rect.x + 154;
      const gap = 6;
      const avail = Math.max(0, buttonsStart - 12 - cardsX);
      const cardH = 50;
      const cardY = rect.y + 8;
      const shown = Math.min(markers.length, Math.max(0, Math.floor((avail + gap) / (140 + gap))));
      if (shown > 0) {
        const cardW = Math.min(176, Math.floor((avail - gap * (shown - 1)) / shown));
        for (let i = 0; i < shown; i += 1) {
          const army = markers[i];
          const summary = host._armySummaryFor(army.id);
          const cardX = cardsX + i * (cardW + gap);
          this._roundRect(ctx, cardX, cardY, cardW, cardH, 6);
          ctx.fillStyle = 'rgba(44, 37, 28, 0.95)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(169, 138, 82, 0.75)';
          ctx.lineWidth = 1;
          this._roundRect(ctx, cardX, cardY, cardW, cardH, 6);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cardX + 14, cardY + 15, 8, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(120, 96, 48, 0.98)';
          ctx.fill();
          ctx.strokeStyle = '#e8c25a';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#ffe9b0';
          ctx.font = 'bold 9px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(i + 1), cardX + 14, cardY + 15.5);

          const alive = Number(army.aliveCount) || 0;
          const capacity = Number(summary?.capacity);
          const troopText = Number.isFinite(capacity) && capacity > 0
            ? `${alive}/${Math.round(capacity)}`
            : String(alive);
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          const troopW = ctx.measureText(troopText).width;
          ctx.textAlign = 'left';
          ctx.font = 'bold 11.5px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = '#f0d9a8';
          ctx.fillText(String(summary?.name || army.name || army.id), cardX + 27, cardY + 14,
            Math.max(20, cardW - 34 - troopW - 4));
          ctx.textAlign = 'right';
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = 'rgba(232, 232, 232, 0.9)';
          ctx.fillText(troopText, cardX + cardW - 6, cardY + 14);

          const laneStatus = summary?.supplyLane?.status || null;
          let orderText = host._armyOrderText(army);
          if (laneStatus === 'cut') orderText += ' · 粮道断';
          else if (laneStatus === 'threatened') orderText += ' · 粮道受胁';
          ctx.textAlign = 'left';
          ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
          ctx.fillStyle = laneStatus === 'cut' ? '#e28b7c'
            : (laneStatus === 'threatened' ? '#e8c766' : (army.order ? '#8fd6a1' : '#a89f8e'));
          ctx.fillText(orderText, cardX + 27, cardY + 32, Math.max(20, cardW - 34));

          const moraleValue = Number(army.morale);
          if (Number.isFinite(moraleValue)) {
            const morale = Math.max(0, Math.min(100, moraleValue));
            const barW = Math.max(20, cardW - 34);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
            ctx.fillRect(cardX + 27, cardY + 42, barW, 4);
            ctx.fillStyle = morale >= 60 ? '#6fbf73' : (morale >= 30 ? '#e8c766' : '#d64a3c');
            ctx.fillRect(cardX + 27, cardY + 42, Math.max(2, barW * morale / 100), 4);
          }
          host._selectionRects.push({
            type: 'item', x: cardX, y: cardY, w: cardW, h: cardH, action: 'selCard', id: army.id
          });
        }
      }
    }

    // 动作按钮
    for (const def of buttonRects) {
      const active = def.action === 'deployToggle' && host._deployMenuOpen;
      this._drawSelectionButton(ctx, def, active);
      if (def.disabled) continue;
      const entry = { type: 'item', x: def.x, y: def.y, w: def.w, h: def.h, action: def.action };
      if (def.key) entry.key = def.key;
      host._selectionRects.push(entry);
    }

    // 部署子弹层（前/中/后）
    const deployRect = buttonRects.find(item => item.action === 'deployToggle');
    if (host._deployMenuOpen && deployRect && actionable) {
      const itemH = 28;
      const menuW = 74;
      const menuX = deployRect.x + deployRect.w - menuW;
      const menuY = deployRect.y - itemH * 3 - 8;
      this._roundRect(ctx, menuX, menuY, menuW, itemH * 3 + 8, 6);
      ctx.fillStyle = 'rgba(24, 20, 15, 0.97)';
      ctx.fill();
      ctx.strokeStyle = '#8B7355';
      ctx.lineWidth = 1.2;
      this._roundRect(ctx, menuX, menuY, menuW, itemH * 3 + 8, 6);
      ctx.stroke();
      for (let i = 0; i < 3; i += 1) {
        const slot = ['front', 'mid', 'rear'][i];
        const itemY = menuY + 4 + i * itemH;
        this._roundRect(ctx, menuX + 4, itemY, menuW - 8, itemH - 2, 4);
        ctx.fillStyle = 'rgba(48, 40, 30, 0.95)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(169, 138, 82, 0.7)';
        ctx.lineWidth = 1;
        this._roundRect(ctx, menuX + 4, itemY, menuW - 8, itemH - 2, 4);
        ctx.stroke();
        ctx.fillStyle = '#f0d9a8';
        ctx.font = 'bold 12px system-ui, "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`部署·${DEPLOY_SLOT_LABELS[slot]}`, menuX + menuW / 2, itemY + (itemH - 2) / 2 + 0.5, menuW - 16);
        host._selectionRects.push({
          type: 'item', x: menuX + 4, y: itemY, w: menuW - 8, h: itemH - 2, action: 'deploy', slot
        });
      }
    }

    ctx.restore();
  }

/** 格间网格线：只画视口内的线，1px、半透明，不拦截任何输入。 */
  _renderGridLines(ctx, region) {
    const host = this.panel;
    if (!host._showGrid) return;
    const cellW = host._cellWidth;
    const cellH = host._cellHeight;
    if (!(cellW > 0) || !(cellH > 0)) return;
    const origin = host.mapToScreen(0, 0);
    const view = host._viewport;
    const left = view.left;
    const top = view.top;
    const right = left + view.width;
    const bottom = top + view.height;
    const mapRight = origin.x + region.cols * cellW;
    const mapBottom = origin.y + region.rows * cellH;
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.lineWidth = 1;
    const colFrom = Math.max(1, Math.floor((left - origin.x) / cellW));
    const colTo = Math.min(region.cols - 1, Math.ceil((right - origin.x) / cellW));
    for (let col = colFrom; col <= colTo; col += 1) {
      const x = Math.round(origin.x + col * cellW) + 0.5;
      ctx.moveTo(x, Math.max(top, origin.y));
      ctx.lineTo(x, Math.min(bottom, mapBottom));
    }
    const rowFrom = Math.max(1, Math.floor((top - origin.y) / cellH));
    const rowTo = Math.min(region.rows - 1, Math.ceil((bottom - origin.y) / cellH));
    for (let row = rowFrom; row <= rowTo; row += 1) {
      const y = Math.round(origin.y + row * cellH) + 0.5;
      ctx.moveTo(Math.max(left, origin.x), y);
      ctx.lineTo(Math.min(right, mapRight), y);
    }
    ctx.stroke();
    ctx.restore();
  }

  _rebuildStaticCache() {
    const host = this.panel;
    if (typeof document === 'undefined') return;
    const region = host._region();
    host._applyRegionMetrics();
    if (!region || host._baseMapWidth <= 0 || host._baseMapHeight <= 0) {
      host._staticCanvas = null;
      host._staticSignature = '';
      return;
    }
    // 缓存固定按 1 倍图构建；缩放只影响绘制时的目标尺寸。
    const background = normalizeWorldMapBackgroundPath(region.backgroundImage);
    const hasAtlas = isWorldMapBackgroundFile(background);
    const signature = `${region.id}:${region.rows}x${region.cols}:${Math.round(host._baseMapWidth)}x${Math.round(host._baseMapHeight)}:${background}`;
    if (signature === host._staticSignature && host._staticCanvas) return;
    // 只有最后一次构建的等待者能触发重绘，避免旧缓存的回调重复重建。
    const buildToken = ++host._staticBuildToken;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(host._baseMapWidth));
    canvas.height = Math.max(1, Math.round(host._baseMapHeight));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      host._staticCanvas = null;
      return;
    }
    ctx.fillStyle = EMPTY_CELL_COLOR;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cellW = host._baseCellWidth;
    const cellH = host._baseCellHeight;
    // 底图先全部登记加载；加载完成后按同一签名重绘一次，避免逐格重复重建。
    const backgroundCache = host._backgroundImages();
    const tilePaths = background
      ? (hasAtlas
        ? [background]
        : (region.coverage || []).map(cell => (
          resolveWorldMapBackgroundTilePath(background, cell?.row, cell?.col)
        )))
      : [];
    if (tilePaths.length > 0) {
      backgroundCache.ensure(tilePaths, () => {
        if (buildToken !== host._staticBuildToken) return;
        host._staticSignature = '';
        this._rebuildStaticCache();
        host._clampScroll();
      });
    }

    const atlas = hasAtlas ? backgroundCache.get(background) : null;
    if (atlas) {
      // 整图模式：一次 drawImage 铺满 2560×1440 缓存。
      ctx.drawImage(atlas, 0, 0, canvas.width, canvas.height);
    } else {
      for (const cell of region.coverage) {
        if (!cell) continue;
        const tile = hasAtlas
          ? null
          : backgroundCache.get(resolveWorldMapBackgroundTilePath(background, cell.row, cell.col));
        if (tile) {
          ctx.drawImage(tile, cell.col * cellW, cell.row * cellH, cellW, cellH);
          continue;
        }
        const color = terrainColor(cell.terrain)
          || (cell.sceneId ? SCENE_NO_TERRAIN_COLOR : EMPTY_CELL_COLOR);
        ctx.fillStyle = color;
        ctx.fillRect(cell.col * cellW, cell.row * cellH, cellW + 0.5, cellH + 0.5);
      }
    }

    // 网格线：跟随 _showGrid 开关烘焙（切换开关时静态缓存会失效重建）
    if (host._showGrid) {
      ctx.strokeStyle = GRID_LINE_COLOR;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let col = 0; col <= region.cols; col++) {
        const x = Math.round(col * cellW) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
      }
      for (let row = 0; row <= region.rows; row++) {
        const y = Math.round(row * cellH) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
      }
      ctx.stroke();
    }

    // 场景 footprint 描边已移除：M 键大地图保持「整体图」观感；
    // 场景位置由锚点标签/城池/玩家/军团标记表达，选中反馈走实时层（指令环）。

    host._staticCanvas = canvas;
    host._staticSignature = signature;
  }

  _roundRect(ctx, x, y, w, h, radius) {
    const r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }
}
