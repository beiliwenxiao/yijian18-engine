/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-23
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import {
  MIN_VERTEX_COUNT,
  MIN_VERTEX_SPACING,
  MIN_SITE_RADIUS,
  GROUND_ALIGN_MIN_COS,
  DEFAULT_FENCE_GATE_LIMIT,
  validateVertices,
  planRingSegments,
  defaultGateEdges,
  resolveFenceVisualSpec,
  resolveRingTemplateVertices,
  resolveRingTemplateGates,
  buildFencePresetVertices,
  getFencePresetLabel,
  getFencePresetDefaultGates,
  resolveFencePresetGateVisual,
  FENCE_SHAPE_PRESET_LIST,
  mergeFenceStyles,
  moveRingVertex,
  insertRingVertex,
  removeRingVertex,
  pickRingVertex,
  pickRingEdge
} from '../src/core/blueprint/BlueprintFenceGeometry.js';
import { drawFenceSprite, resolveFenceExtrudeLean } from '../src/core/blueprint/FenceSpriteDraw.js';

/**
 * BlueprintFencePreview - 蓝图编辑器栅栏真贴图预览与多营型环编辑（2026-12-24）
 *
 * 栅栏环本体不进蓝图布局（运行时扎营程序化生成），但编辑器必须「看到真栅栏、并能改栅栏」：
 * - 真贴图绘制：材质贴图与门贴图经 Manifest 懒加载，绘制严格复用运行时 EntityRenderer2D
 *   的 groundAlign 剪切变换与段宽展宽（墙段 ×1.15、门 ×1、门高 ×1.1 且 ≥48），段/门离散化与
 *   运行时共用 BlueprintFenceGeometry.planRingSegments（预览 = 落成表现）。
 * - 多营型：蓝图 `fenceDefaults.shapes[]` 可定义多种营型（同等级多形状），编辑器工作草稿挂在
 *   `editor.sceneData.meta.campFenceShapes = { activeShapeId, shapes: [{ id, label, preset, vertices, gates }] }`
 *   （局部坐标，随 sceneData 进撤销/重做快照；undo/redo 会整体替换 sceneData，故每次读取均走最新
 *   sceneData，不缓存草稿对象引用；历史快照统一在修改前 saveHistory() 以匹配弹栈语义）。
 * - 保存时由 scene-workflow.html 把各营型草稿经 serializeFenceRingTemplate 转成归一化
 *   `fenceDefaults.shapes[]`，并从落盘 scene.meta 中删掉临时草稿键 `campFenceShapes`。
 *
 * 交互规则与游戏内栅栏调整模式一致（编辑态 + 选择模式 V 下生效；非编辑态只画真贴图不拦截鼠标）：
 * - 拖拽顶点移动（间距约束按最小玩家选址半径 540 折算，保证任意选址尺寸落成后间距 ≥24px）；
 * - 点击边中点附近切换该边门位（1..gateLimit 门，至少保留 1 门，满额提示先取消一门）；
 * - 点击边非中点处在点击位置插入顶点（gates 边下标同步重排）；
 * - 选中顶点按 Delete/Backspace 删除（gates 边下标按合并边同步重排），Escape 取消选中。
 */

/** Manifest 贴图缓存（跨蓝图切换复用已解码 Image；模块级，键为 imageId）。 */
const IMAGE_CACHE = new Map();

/**
 * 供材质下拉/外部展示材质选项（工程内容库 fenceStyles 优先，内置 DEFAULT_FENCE_STYLES 兜底；
 * 换美术资源 / 新增材质只在内容库「栅栏材质」里编辑）。
 * @param {Array<{id:string, name?:string}>|Object<string,{name?:string}>|null} [styles] - 内容库 fenceStyles 数组或材质表
 * @returns {Array<{key:string, label:string}>}
 */
export function getBlueprintFenceStyleOptions(styles = null) {
  const merged = mergeFenceStyles(styles);
  return Object.entries(merged).map(([key, style]) => ({ key, label: style?.name || key }));
}

/** 蓝图是否启用栅栏环预览/编辑：营地蓝图默认启用，其他类型需已配置 fenceDefaults 才启用。 */
export function supportsBlueprintFence(bp) {
  return Boolean(bp && (bp.blueprintType === 'camp' || (bp.fenceDefaults && typeof bp.fenceDefaults === 'object')));
}

function isFinitePoint(point) {
  return Boolean(point)
    && point.x !== null && point.x !== '' && Number.isFinite(Number(point.x))
    && point.y !== null && point.y !== '' && Number.isFinite(Number(point.y));
}

function sanitizeDraftGates(gates, vertexCount, gateLimit, fallbackVertices, gateCount) {
  const limit = Math.max(1, Number(gateLimit) || DEFAULT_FENCE_GATE_LIMIT);
  const result = [];
  for (const raw of Array.isArray(gates) ? gates : []) {
    const num = Number(raw);
    if (!Number.isInteger(num) || num < 0 || num >= vertexCount || result.includes(num)) continue;
    result.push(num);
    if (result.length >= limit) break;
  }
  return result.length > 0
    ? result.sort((a, b) => a - b)
    : defaultGateEdges(fallbackVertices, gateCount, { gateLimit: limit });
}

function normalizeDraftShape(raw, gateLimit, fallbackGateCount) {
  if (!raw || typeof raw !== 'object') return null;
  if (validateVertices(raw.vertices) !== null) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  if (!id) return null;
  const vertices = raw.vertices.map(entry => [Number(entry[0]), Number(entry[1])]);
  const gates = sanitizeDraftGates(
    raw.gates,
    vertices.length,
    gateLimit,
    vertices,
    Math.max(1, Number(raw.gateCount || fallbackGateCount || 1))
  );
  const shape = {
    id,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : id,
    preset: typeof raw.preset === 'string' && raw.preset.trim() ? raw.preset.trim() : null,
    vertices,
    gates
  };
  if (typeof raw.style === 'string' && raw.style.trim()) shape.style = raw.style.trim();
  if (raw.gateCount != null && Number.isFinite(Number(raw.gateCount))) {
    shape.gateCount = Math.max(1, Number(raw.gateCount));
  }
  return shape;
}

/**
 * 从蓝图属性推导初始化草稿（纯函数，不改 sceneData）：
 * 优先复用 sceneData.meta.campFenceShapes 中已有合法草稿；否则按 `fenceDefaults.shapes[]`
 * 逐个展开 ringTemplate 为局部顶点；模板非法/缺失时按预设生成标准环并标记 templateInvalid 提示修复。
 * 无任何 shapes（老数据/非营地）时按标准圆环生成默认营型。
 * @returns {{draft:{activeShapeId:string, shapes:Array}|null, templateInvalid:boolean}}
 */
export function buildInitialFenceDraft(bp, sceneData, { gateLimit = DEFAULT_FENCE_GATE_LIMIT } = {}) {
  if (!supportsBlueprintFence(bp)) return { draft: null, templateInvalid: false };
  const meta = sceneData?.meta && typeof sceneData.meta === 'object' ? sceneData.meta : (bp?.scene?.meta || {});
  const fallbackGateCount = Math.max(1, Math.floor(Number(bp?.fenceDefaults?.gateCount) || 1));
  const existing = meta.campFenceShapes;
  if (existing && typeof existing === 'object' && Array.isArray(existing.shapes)) {
    const shapes = existing.shapes
      .map(entry => normalizeDraftShape(entry, gateLimit, fallbackGateCount))
      .filter(Boolean);
    if (shapes.length > 0) {
      const activeShapeId = shapes.some(entry => entry.id === existing.activeShapeId)
        ? existing.activeShapeId
        : shapes[0].id;
      return { draft: { activeShapeId, shapes }, templateInvalid: false };
    }
  }
  const anchor = meta.campAnchor;
  const radiusNum = Number(meta.campRadius);
  if (!isFinitePoint(anchor) || !(radiusNum >= 60)) {
    return { draft: null, templateInvalid: false };
  }
  const center = { x: Number(anchor.x), y: Number(anchor.y) };
  const radius = radiusNum;
  const sourceShapes = Array.isArray(bp?.fenceDefaults?.shapes) ? bp.fenceDefaults.shapes : [];
  let templateInvalid = false;
  const shapes = [];
  for (const source of sourceShapes) {
    if (!source || typeof source.id !== 'string' || !source.id.trim()) continue;
    const id = source.id.trim();
    const label = typeof source.label === 'string' && source.label.trim() ? source.label.trim() : id;
    const preset = typeof source.preset === 'string' && source.preset.trim() ? source.preset.trim() : null;
    const shapeGateCount = Math.max(1, Number(source.gateCount || fallbackGateCount || 1));
    let vertices = null;
    let gates = [];
    if (source.ringTemplate && typeof source.ringTemplate === 'object') {
      vertices = resolveRingTemplateVertices(source.ringTemplate, { center, radius });
      if (vertices) {
        const templateGates = resolveRingTemplateGates(source.ringTemplate, vertices.length, { gateLimit });
        gates = templateGates.length > 0
          ? templateGates
          : defaultGateEdges(vertices, shapeGateCount, { gateLimit });
      }
    }
    if (!vertices) {
      templateInvalid = true;
      vertices = buildFencePresetVertices(preset || 'circle', { center, radius });
      gates = defaultGateEdges(vertices, shapeGateCount, { gateLimit });
    }
    if (vertices.length < MIN_VERTEX_COUNT || validateVertices(vertices) !== null) continue;
    const shape = { id, label, preset, vertices: vertices.map(entry => [...entry]), gates };
    if (typeof source.style === 'string' && source.style.trim()) shape.style = source.style.trim();
    if (source.gateCount != null && Number.isFinite(Number(source.gateCount))) shape.gateCount = shapeGateCount;
    shapes.push(shape);
  }
  // 营地固定展示全部标准营型：蓝图未定义的预设按 campAnchor/campRadius 自动补齐（保存时一并写回蓝图）；
  // 要塞/城池/关隘等非营地据点只使用蓝图自己声明城垣形状，不自动补 8 种营型。
  if (bp?.blueprintType === 'camp') {
    const covered = new Set();
    for (const shape of shapes) {
      if (shape.id) covered.add(shape.id);
      if (shape.preset) covered.add(shape.preset);
    }
    for (const preset of FENCE_SHAPE_PRESET_LIST) {
      if (covered.has(preset.id)) continue;
      const vertices = buildFencePresetVertices(preset.id, { center, radius });
      if (vertices.length < MIN_VERTEX_COUNT || validateVertices(vertices) !== null) continue;
      const presetGates = getFencePresetDefaultGates(preset.id)
        .filter(edge => Number.isInteger(edge) && edge >= 0 && edge < vertices.length)
        .slice(0, Math.min(gateLimit, fallbackGateCount));
      shapes.push({
        id: preset.id,
        label: getFencePresetLabel(preset.id),
        preset: preset.id,
        vertices,
        gates: presetGates.length > 0
          ? [...new Set(presetGates)].sort((a, b) => a - b)
          : defaultGateEdges(vertices, fallbackGateCount, { gateLimit })
      });
    }
  }
  if (shapes.length === 0) return { draft: null, templateInvalid };
  return {
    draft: { activeShapeId: shapes[0].id, shapes },
    templateInvalid
  };
}

/**
 * 创建蓝图栅栏真贴图预览 + 多营型环编辑控制器。
 * 用法：蓝图编辑时 `editor.canvasOverlays = [controller.overlay]`、
 * `editor.canvasInteraction = controller`；模板/普通场景编辑把两者清空（或置 null）。
 *
 * @param {Object} deps
 * @param {() => Object|null} deps.getBlueprint - 当前正在编辑的蓝图（非蓝图编辑返回 null）
 * @param {() => Object} deps.getEditor - 当前 SceneEditor 实例获取器（undo/redo 后 sceneData 会换引用）
 * @param {() => void} [deps.onChange] - 草稿/编辑态/营型切换变化回调（宿主刷新顶栏属性条）
 */
export function createBlueprintFenceEditor({ getBlueprint, getEditor, onChange, getFenceStyles } = {}) {
  let editMode = true;
  let styleDraft = null;
  let selectedVertex = -1;
  let drag = null;
  /** 营门预览开/关（仅编辑器画布预览态，不写入蓝图；运行时由 E 键开关门切换 gateImageId/gateOpenImageId）。 */
  let gatePreviewOpen = false;

  const currentEditor = (fallback = null) => (
    (typeof getEditor === 'function' && getEditor()) || fallback || null
  );
  const currentBlueprint = () => (typeof getBlueprint === 'function' ? getBlueprint() : null) || null;
  /**
   * 当前工程栅栏材质来源：宿主注入 getFenceStyles（内容库 fenceStyles 数组/表）优先，
   * 缺省读编辑器内容库缓存（SceneEditorAssets._contentLib.fenceStyles），最后内置默认兜底。
   */
  const resolveStyleLibrary = (editor = null) => {
    if (typeof getFenceStyles === 'function') {
      const styles = getFenceStyles();
      if (styles && typeof styles === 'object') return styles;
    }
    const ed = editor || currentEditor();
    return ed?.assets?._contentLib?.fenceStyles || null;
  };
  const resolveSpecFor = (styleKey, editor = null) => resolveFenceVisualSpec(styleKey, resolveStyleLibrary(editor));
  const notifyChange = () => {
    if (typeof onChange === 'function') onChange();
    const ed = currentEditor();
    // 选中栅栏环时，右侧「选中对象」面板的块数/总血量随草稿编辑实时刷新
    if (ed?.fenceSelection?.kind === 'blueprintFence') ed.ui?.updateObjectProperties?.();
  };
  const toast = (message, type = 'warn') => {
    const ed = currentEditor();
    if (ed?.ui?.showToast) ed.ui.showToast(message, type);
  };

  const minSpacingFor = (meta) => {
    const baseRadius = Math.max(60, Number(meta?.campRadius) || 780);
    return MIN_VERTEX_SPACING * Math.max(1, baseRadius / MIN_SITE_RADIUS);
  };

  const readDraft = (editor) => {
    const draft = editor?.sceneData?.meta?.campFenceShapes;
    if (!draft || typeof draft !== 'object' || !Array.isArray(draft.shapes) || draft.shapes.length === 0) return null;
    const shapes = draft.shapes.filter(entry => entry && typeof entry.id === 'string' && entry.id);
    if (shapes.length === 0) return null;
    const active = shapes.find(entry => entry.id === draft.activeShapeId) || shapes[0];
    return { draft, shapes, active };
  };

  const activeGateLimit = (shape = null, editor = currentEditor()) => resolveSpecFor(
    shape?.style || styleDraft || currentBlueprint()?.fenceDefaults?.style || 'wood',
    editor
  ).gateLimit;

  const readRing = (editor) => {
    const data = readDraft(editor);
    if (!data?.active || validateVertices(data.active.vertices) !== null) return null;
    const gateLimit = activeGateLimit(data.active);
    const fallbackGateCount = Math.max(1, Number(data.active.gateCount || currentBlueprint()?.fenceDefaults?.gateCount || 1));
    const gates = sanitizeDraftGates(
      data.active.gates,
      data.active.vertices.length,
      gateLimit,
      data.active.vertices,
      fallbackGateCount
    );
    return {
      ring: data.active,
      shape: data.active,
      vertices: data.active.vertices,
      gates,
      draft: data.draft,
      shapes: data.shapes
    };
  };

  /** 按当前草稿解析栅栏规划（段/门/材质视觉），供绘制、命中与选中信息共用同一口径。 */
  const resolvePlanFor = (editor, data) => {
    const bp = currentBlueprint();
    const shape = data.shape;
    const spec = resolveSpecFor(shape.style || styleDraft || bp?.fenceDefaults?.style || 'wood', editor);
    const gateLimit = spec.gateLimit;
    const gateVisual = resolveFencePresetGateVisual(shape.preset || shape.id);
    const validGates = data.gates
      .filter(edge => Number.isInteger(edge) && edge >= 0 && edge < data.vertices.length)
      .slice(0, gateLimit);
    const plan = planRingSegments({
      vertices: data.vertices,
      segmentLength: spec.segmentLength,
      gateEdges: validGates,
      gateLength: spec.segmentLength * gateVisual.gateLengthFactor
    });
    return { bp, shape, spec, gateLimit, gateVisual, validGates, plan };
  };

  /** 点击命中栅栏墙体/营门可视区域（按 groundAlign 剪切逆变换回局部矩形，不含底边手柄线）。 */
  const hitFenceBand = (editor, data, pos) => {
    if (!editor || !data || !pos) return false;
    const { spec, gateVisual, plan } = resolvePlanFor(editor, data);
    if (plan.error) return false;
    const vpScale = editor.viewport?.scale || 1;
    const tolerance = 5 / vpScale;
    const hitItem = (item, isGate) => {
      const w = Math.max(24, Math.round(item.length * (isGate ? 1 : 1.15)));
      const h = isGate
        ? Math.max(48, Math.round(spec.height * 1.1 * gateVisual.gateHeightScale))
        : spec.height;
      const cos = Math.cos(item.angle);
      const sin = Math.sin(item.angle);
      const xAxis = (cos >= 0 ? 1 : -1) * Math.max(Math.abs(cos), GROUND_ALIGN_MIN_COS);
      const lx = (pos.x - item.x) / xAxis;
      const ly = (pos.y - item.y) - sin * lx;
      return Math.abs(lx) <= w / 2 + tolerance && ly <= tolerance && ly >= -h - tolerance;
    };
    return plan.segments.some(item => hitItem(item, false)) || plan.gates.some(item => hitItem(item, true));
  };

  const selectFenceRing = (editor) => {
    if (!editor) return;
    editor.selectedObjects = [];
    editor.fenceSelection = { kind: 'blueprintFence' };
    editor.ui?.updateObjectProperties?.();
    editor.render?.();
  };

  const clearFenceRingSelection = (editor) => {
    if (!editor || !editor.fenceSelection) return;
    editor.fenceSelection = null;
    editor.ui?.updateObjectProperties?.();
  };

  const getImage = (editor, imageId) => {
    if (!imageId) return null;
    const cached = IMAGE_CACHE.get(imageId);
    if (cached?.status === 'ready') {
      if (!editor.loadedImages?.has(imageId)) editor.loadedImages?.set(imageId, cached.image);
      return cached.image;
    }
    if (cached) return null; // loading / error 不重复发起请求
    const local = editor.loadedImages?.get?.(imageId);
    if (local && local.complete !== false && (local.naturalWidth === undefined || local.naturalWidth > 0)) {
      IMAGE_CACHE.set(imageId, { status: 'ready', image: local });
      return local;
    }
    IMAGE_CACHE.set(imageId, { status: 'loading' });
    Promise.resolve(editor.assets?.getManifestImageEntry?.(imageId))
      .then((result) => {
        if (!result?.url) {
          IMAGE_CACHE.set(imageId, { status: 'error' });
          console.warn('[BlueprintFencePreview] Manifest 未找到栅栏贴图', imageId);
          currentEditor()?.render?.();
          return;
        }
        const img = new Image();
        img.onload = () => {
          IMAGE_CACHE.set(imageId, { status: 'ready', image: img });
          const ed = currentEditor();
          if (ed) {
            ed.loadedImages?.set(imageId, img);
            if (typeof getBlueprint !== 'function' || getBlueprint()) ed.render?.();
          }
        };
        img.onerror = () => {
          IMAGE_CACHE.set(imageId, { status: 'error' });
          console.warn('[BlueprintFencePreview] 栅栏贴图加载失败', imageId, result.url);
          currentEditor()?.render?.();
        };
        img.src = result.url;
      })
      .catch((error) => {
        IMAGE_CACHE.set(imageId, { status: 'error' });
        console.warn('[BlueprintFencePreview] 栅栏贴图资源解析失败', imageId, error);
        currentEditor()?.render?.();
      });
    return null;
  };

  const isHandleActive = (editor) => (
    editMode
    && supportsBlueprintFence(currentBlueprint())
    && editor?.interaction?.mode === 'select'
    && !editor?.interaction?.isLinking
  );

  const drawGateBadge = (ctx, gate, topY, vpScale, open = false) => {
    const w = 22 / vpScale;
    const h = 15 / vpScale;
    ctx.save();
    ctx.fillStyle = 'rgba(26, 78, 122, 0.92)';
    ctx.strokeStyle = 'rgba(143, 199, 255, 0.95)';
    ctx.lineWidth = 1.2 / vpScale;
    ctx.beginPath();
    ctx.roundRect(gate.x - w / 2, topY - h - 6 / vpScale, w, h, 4 / vpScale);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#d8eeff';
    ctx.font = `${10 / vpScale}px Microsoft YaHei, Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(open ? '开' : '关', gate.x, topY - h / 2 - 6 / vpScale + 0.5 / vpScale);
    ctx.restore();
  };

  const drawBanner = (ctx, lines, x, y, vpScale) => {
    ctx.save();
    ctx.font = `${11 / vpScale}px Microsoft YaHei, Arial`;
    const widths = lines.map(line => ctx.measureText(line).width);
    const boxW = Math.max(...widths, 1) + 16 / vpScale;
    const lineH = 16 / vpScale;
    const boxH = lines.length * lineH + 8 / vpScale;
    ctx.fillStyle = 'rgba(12, 22, 38, 0.84)';
    ctx.strokeStyle = 'rgba(240, 208, 128, 0.45)';
    ctx.lineWidth = 1 / vpScale;
    ctx.beginPath();
    ctx.roundRect(x - boxW / 2, y - boxH, boxW, boxH, 5 / vpScale);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(240, 208, 128, 0.96)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    lines.forEach((line, index) => {
      ctx.fillText(line, x, y - boxH + 4 / vpScale + index * lineH);
    });
    ctx.restore();
  };

  /**
   * 绘制单段栅栏/营门真贴图（统一 Y-sort 队列与 overlay 门徽共用）：
   * groundAlign 剪切变换与展宽和运行时 EntityRenderer2D 完全一致；贴图未就绪画虚线段占位。
   */
  const drawFenceItem = (ctx, editor, item, spec, gateVisual, w, h) => {
    const vpScale = editor.viewport?.scale || 1;
    const imageId = item.isGate
      ? ((gatePreviewOpen && spec.gateOpenImageId) ? spec.gateOpenImageId : spec.gateImageId)
      : spec.imageId;
    const img = getImage(editor, imageId);
    if (img) {
      const cos = Math.cos(item.angle);
      const sin = Math.sin(item.angle);
      const xAxis = (cos >= 0 ? 1 : -1) * Math.max(Math.abs(cos), GROUND_ALIGN_MIN_COS);
      ctx.save();
      ctx.translate(item.x, item.y);
      ctx.transform(xAxis, sin, 0, 1, 0, 0);
      drawFenceSprite(ctx, img, {
        width: w,
        height: h,
        leanRatio: resolveFenceExtrudeLean(item.angle, xAxis)
      });
      ctx.restore();
      return;
    }
    const state = IMAGE_CACHE.get(imageId)?.status;
    const half = item.length / 2;
    const dx = Math.cos(item.angle) * half;
    const dy = Math.sin(item.angle) * half;
    ctx.save();
    ctx.strokeStyle = state === 'error' ? 'rgba(255, 107, 107, 0.9)' : 'rgba(240, 208, 128, 0.45)';
    ctx.lineWidth = 2 / vpScale;
    ctx.setLineDash([6 / vpScale, 4 / vpScale]);
    ctx.beginPath();
    ctx.moveTo(item.x - dx, item.y - dy);
    ctx.lineTo(item.x + dx, item.y + dy);
    ctx.stroke();
    ctx.restore();
  };

  /**
   * 收集栅栏段/门渲染项（统一 Y-sort 队列，方案 A）：
   * 基线 y = 段底边（与布局对象脚底 obj.y 同口径），绘制闭包复用 overlay 真贴图实现。
   * SceneEditorCanvas 把这些项与贴环布局对象合并按 y 升序绘制——编辑器预览遮挡 = 运行时落成表现。
   * @returns {{items:Array<{y:number,isGate:boolean,draw:Function}>, bounds:{minX,minY,maxX,maxY}}|null}
   */
  const collectRenderItems = (editor) => {
    if (!editor || !supportsBlueprintFence(currentBlueprint()) || !editor.sceneData) return null;
    const data = readRing(editor);
    if (!data) return null;
    const { spec, gateVisual, plan } = resolvePlanFor(editor, data);
    if (plan.error) return null;
    const items = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const merged = [
      ...plan.segments.map(segment => ({ ...segment, isGate: false })),
      ...plan.gates.map(gate => ({ ...gate, isGate: true }))
    ];
    for (const item of merged) {
      const w = Math.max(24, Math.round(item.length * (item.isGate ? 1 : 1.15)));
      const h = item.isGate
        ? Math.max(48, Math.round(spec.height * 1.1 * gateVisual.gateHeightScale))
        : spec.height;
      minX = Math.min(minX, item.x - w / 2);
      maxX = Math.max(maxX, item.x + w / 2);
      minY = Math.min(minY, item.y - h);
      maxY = Math.max(maxY, item.y);
      items.push({
        y: item.y,
        isGate: item.isGate,
        draw: (ctx) => drawFenceItem(ctx, editor, item, spec, gateVisual, w, h)
      });
    }
    if (items.length === 0) return null;
    return { items, bounds: { minX, minY, maxX, maxY } };
  };

  const overlay = (ctx, editorArg) => {
    const editor = currentEditor(editorArg);
    const bp = currentBlueprint();
    if (!editor || !supportsBlueprintFence(bp) || !editor.sceneData) return;
    const meta = editor.sceneData.meta || {};
    const anchor = meta.campAnchor;
    const radius = Number(meta.campRadius);
    if (!isFinitePoint(anchor) || !(radius >= 60)) return;
    const data = readRing(editor);
    if (!data) return;
    const { vertices, gates, shape, shapes } = data;

    const spec = resolveSpecFor(shape.style || styleDraft || bp.fenceDefaults?.style || 'wood', editor);
    const gateLimit = spec.gateLimit;
    const gateVisual = resolveFencePresetGateVisual(shape.preset || shape.id);
    const validGates = gates.filter(edge => Number.isInteger(edge) && edge >= 0 && edge < vertices.length).slice(0, gateLimit);
    const plan = planRingSegments({
      vertices,
      segmentLength: spec.segmentLength,
      gateEdges: validGates,
      gateLength: spec.segmentLength * gateVisual.gateLengthFactor
    });
    const vpScale = editor.viewport?.scale || 1;
    ctx.save();

    if (plan.error) {
      drawBanner(ctx, ['栅栏草稿顶点无效（间距过近）'], Number(anchor.x), Number(anchor.y) - radius, vpScale);
      ctx.restore();
      return;
    }

    // 墙段与门件真贴图已由 SceneEditorCanvas 统一 Y-sort 队列绘制（getRenderItems，
    // 与贴环布局对象按 y 交错遮挡，预览 = 运行时落成表现）；overlay 只补编辑 UI。
    for (const gate of plan.gates) {
      const h = Math.max(48, Math.round(spec.height * 1.1 * gateVisual.gateHeightScale));
      drawGateBadge(ctx, gate, gate.y - h, vpScale, gatePreviewOpen);
    }

    // 选中栅栏环高亮（右侧「选中对象」显示组成块数/每块血量/总血量）
    if (editor.fenceSelection?.kind === 'blueprintFence') {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 215, 110, 0.92)';
      ctx.lineWidth = 2 / vpScale;
      ctx.setLineDash([8 / vpScale, 5 / vpScale]);
      ctx.beginPath();
      vertices.forEach(([vx, vy], index) => {
        if (index === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      });
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 营心十字
    ctx.strokeStyle = 'rgba(240, 208, 128, 0.75)';
    ctx.lineWidth = 1.4 / vpScale;
    ctx.beginPath();
    ctx.moveTo(Number(anchor.x) - 8 / vpScale, Number(anchor.y));
    ctx.lineTo(Number(anchor.x) + 8 / vpScale, Number(anchor.y));
    ctx.moveTo(Number(anchor.x), Number(anchor.y) - 8 / vpScale);
    ctx.lineTo(Number(anchor.x), Number(anchor.y) + 8 / vpScale);
    ctx.stroke();

    const handlesActive = isHandleActive(editor);
    if (handlesActive) {
      const hasValidSelection = selectedVertex >= 0 && selectedVertex < vertices.length;
      // 非门位边中点的小加号提示（点击中点附近切门，点击边其余位置插点）
      ctx.fillStyle = 'rgba(207, 227, 255, 0.6)';
      for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
        if (validGates.includes(edgeIndex)) continue;
        const [ax, ay] = vertices[edgeIndex];
        const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
        ctx.beginPath();
        ctx.arc((ax + bx) / 2, (ay + by) / 2, 2.5 / vpScale, 0, Math.PI * 2);
        ctx.fill();
      }
      // 顶点手柄
      for (let index = 0; index < vertices.length; index += 1) {
        const [vx, vy] = vertices[index];
        const isSel = hasValidSelection && index === selectedVertex;
        ctx.beginPath();
        ctx.arc(vx, vy, (isSel ? 7 : 5.5) / vpScale, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? '#ff9f43' : 'rgba(245, 215, 110, 0.95)';
        ctx.fill();
        ctx.lineWidth = 1.5 / vpScale;
        ctx.strokeStyle = isSel ? '#ffffff' : 'rgba(40, 28, 8, 0.9)';
        ctx.stroke();
      }
    }

    const topVertex = vertices.reduce((top, entry) => (entry[1] < top[1] ? entry : top), vertices[0]);
    const shapeIndex = Math.max(0, shapes.findIndex(entry => entry.id === shape.id));
    const line1 = `营型：${shape.label || shape.id}（${shapeIndex + 1}/${shapes.length}）· ${spec.name} · ${plan.segments.length}段 + ${plan.gates.length}门（随选址半径等比缩放）`;
    const line2 = handlesActive
      ? '选择模式：拖顶点｜点边中点切门｜点边插点｜选中点 Delete 删'
      : (editMode ? '手柄编辑已开（切到选择模式 V 后拖拽顶点）' : '栅栏手柄已关（点顶栏「栅栏手柄」开启编辑）');
    drawBanner(ctx, [line1, line2], Number(anchor.x), topVertex[1] - 10 / vpScale, vpScale);
    ctx.restore();
  };

  /**
   * 光标下是否命中可编辑的布局放置物（ref，如贴环的城门楼/角楼/营房）：
   * 贴环建筑优先于栅栏环的边/墙体带命中——点击建筑本身不会被栅栏抢走选中
   * （显式顶点手柄仍最高优先：拖顶点是栅栏编辑的直接操作）。
   */
  const layoutObjectAt = (editor, pos) => {
    const interaction = editor?.interactionModule;
    if (!interaction || typeof interaction.getObjectAt !== 'function' || !pos) return null;
    const hit = interaction.getObjectAt(pos.x, pos.y);
    return hit && hit.type === 'ref' ? hit : null;
  };

  const handleMouseDown = (e, pos) => {
    const editor = currentEditor();
    if (!editor || e?.button !== 0 || !pos) return false;
    if (!supportsBlueprintFence(currentBlueprint())) return false;
    const selectMode = editor.interaction?.mode === 'select' && !editor.interaction?.isLinking;
    if (!selectMode) return false;
    const data = readRing(editor);
    if (!data) return false;
    const handlesActive = isHandleActive(editor);
    if (!handlesActive) {
      // 栅栏手柄关闭时：点击栅栏墙体/营门仍可选中栅栏环查看右侧信息；
      // 点在贴环布局对象（建筑/角楼）上时让位，交回常规对象选择命中。
      if (hitFenceBand(editor, data, pos)) {
        if (layoutObjectAt(editor, pos)) {
          if (editor.fenceSelection?.kind === 'blueprintFence') clearFenceRingSelection(editor);
          return false;
        }
        selectFenceRing(editor);
        return true;
      }
      if (editor.fenceSelection?.kind === 'blueprintFence') clearFenceRingSelection(editor);
      return false;
    }
    const { vertices, gates, shape, draft } = data;
    const meta = editor.sceneData.meta;
    const vpScale = editor.viewport?.scale || 1;
    const gateLimit = activeGateLimit(shape);

    const vertexIndex = pickRingVertex(vertices, pos.x, pos.y, 11 / vpScale);
    if (vertexIndex >= 0) {
      selectedVertex = vertexIndex;
      drag = { type: 'vertex', index: vertexIndex, saved: false };
      // 防止拖到画布/容器外松开导致拖拽悬挂（window 捕获兜底；容器内正常 mouseup 已清 drag 时不重复处理）
      if (typeof window !== 'undefined') {
        const onWindowMouseUp = (evt) => {
          window.removeEventListener('mouseup', onWindowMouseUp, true);
          if (drag) handleMouseUp(evt);
        };
        window.addEventListener('mouseup', onWindowMouseUp, true);
      }
      editor.render?.();
      return true;
    }

    // 布局对象优先于栅栏边/墙体带：点击城门楼/角楼等贴环建筑时不被栅栏抢走选中
    if (layoutObjectAt(editor, pos)) {
      if (selectedVertex !== -1) {
        selectedVertex = -1;
        editor.render?.();
      }
      return false;
    }

    const edgeIndex = pickRingEdge(vertices, pos.x, pos.y, 10 / vpScale);
    if (edgeIndex < 0) {
      // 点击栅栏墙体（底边线以外的可视区域）→ 选中栅栏环；否则视为空白点击清除选中
      if (hitFenceBand(editor, data, pos)) {
        selectFenceRing(editor);
        return true;
      }
      if (selectedVertex !== -1) {
        selectedVertex = -1;
        editor.render?.();
      }
      if (editor.fenceSelection?.kind === 'blueprintFence') clearFenceRingSelection(editor);
      return false;
    }

    const [ax, ay] = vertices[edgeIndex];
    const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
    const nearMidpoint = Math.hypot(pos.x - (ax + bx) / 2, pos.y - (ay + by) / 2) <= 15 / vpScale;
    if (nearMidpoint) {
      const nextGates = new Set(gates);
      if (nextGates.has(edgeIndex)) {
        if (nextGates.size <= 1) {
          toast('每座营地至少保留 1 处营门。');
          return true;
        }
        nextGates.delete(edgeIndex);
      } else if (nextGates.size >= gateLimit) {
        toast(`每环最多 ${gateLimit} 处营门，请先点击已有门位边取消一门。`);
        return true;
      } else {
        nextGates.add(edgeIndex);
      }
      editor.history?.saveHistory?.(); // 修改前快照：undo 直接弹栈恢复修改前状态
      shape.gates = [...nextGates].sort((a, b) => a - b);
      draft.activeShapeId = shape.id;
      editor.render?.();
      notifyChange();
      return true;
    }

    const inserted = insertRingVertex(vertices, edgeIndex, pos.x, pos.y, gates, {
      minSpacing: minSpacingFor(meta),
      gateLimit
    });
    if (!inserted) {
      toast('新顶点离相邻顶点过近（需保证缩放到最小选址半径后间距仍达标）。');
      return true;
    }
    editor.history?.saveHistory?.();
    shape.vertices = inserted.vertices;
    shape.gates = inserted.gates;
    draft.activeShapeId = shape.id;
    selectedVertex = edgeIndex + 1;
    editor.render?.();
    notifyChange();
    return true;
  };

  const handleMouseMove = (e, pos) => {
    const editor = currentEditor();
    if (drag?.type === 'vertex') {
      const data = readRing(editor);
      if (!data || !pos) return true;
      const meta = editor.sceneData.meta;
      const next = moveRingVertex(data.vertices, drag.index, pos.x, pos.y, { minSpacing: minSpacingFor(meta) });
      if (next) {
        const prev = data.vertices[drag.index];
        if (Math.abs(prev[0] - next[drag.index][0]) > 1e-6 || Math.abs(prev[1] - next[drag.index][1]) > 1e-6) {
          if (!drag.saved) {
            editor.history?.saveHistory?.(); // 首次实际位移前保存拖动前快照（整次拖拽只占一步撤销）
            drag.saved = true;
          }
          data.shape.vertices = next;
          data.draft.activeShapeId = data.shape.id;
          editor.render?.();
        }
      }
      return true;
    }
    if (editor?.interaction?.isDragging || !pos) return false;
    const canvas = e?.target;
    if (isHandleActive(editor)) {
      if (canvas?.style) {
        const data = readRing(editor);
        const vpScale = editor.viewport?.scale || 1;
        if (data) {
          const vi = pickRingVertex(data.vertices, pos.x, pos.y, 11 / vpScale);
          const onObject = vi < 0 && Boolean(layoutObjectAt(editor, pos));
          const ei = vi < 0 && !onObject ? pickRingEdge(data.vertices, pos.x, pos.y, 10 / vpScale) : -1;
          canvas.style.cursor = vi >= 0 ? 'grab' : (ei >= 0 ? 'pointer' : '');
        }
      }
      return false;
    }
    if (editor?.interaction?.mode === 'select' && !editor.interaction?.isLinking && supportsBlueprintFence(currentBlueprint())) {
      const data = readRing(editor);
      if (data && hitFenceBand(editor, data, pos)) {
        if (canvas?.style) canvas.style.cursor = layoutObjectAt(editor, pos) ? '' : 'pointer';
        return false;
      }
    }
    if (canvas?.style && (canvas.style.cursor === 'grab' || canvas.style.cursor === 'pointer')) canvas.style.cursor = '';
    return false;
  };

  const handleMouseUp = (e) => {
    if (!drag) return false;
    const wasMoved = drag.saved;
    drag = null;
    const editor = currentEditor();
    if (e?.target?.style) e.target.style.cursor = '';
    editor?.render?.();
    if (wasMoved) notifyChange();
    return true;
  };

  const handleKeyDown = (e) => {
    if (!editMode || e?.ctrlKey || e?.metaKey || e?.altKey) return false;
    if (!supportsBlueprintFence(currentBlueprint())) return false;
    if (e.key !== 'Delete' && e.key !== 'Backspace' && e.key !== 'Escape') return false;
    if (selectedVertex < 0) return false;
    if (e.key === 'Escape') {
      selectedVertex = -1;
      currentEditor()?.render?.();
      return true;
    }
    e.preventDefault?.();
    controller.deleteSelectedVertex();
    return true;
  };

  const resolveDraftContext = (editor) => {
    const meta = editor?.sceneData?.meta || {};
    const anchor = meta.campAnchor;
    const radius = Number(meta.campRadius);
    if (!isFinitePoint(anchor) || !(radius >= 60)) return null;
    return { center: { x: Number(anchor.x), y: Number(anchor.y) }, radius };
  };

  const controller = {
    overlay,
    /**
     * 栅栏段/门统一渲染项（方案 A）：SceneEditorCanvas 每帧调用，与贴环布局对象
     * 合并按 y 升序绘制（画家算法），编辑器预览遮挡与运行时 worldDepth Y-sort 同口径。
     */
    getRenderItems: editor => collectRenderItems(editor),
    /** 材质下拉选项：内容库 fenceStyles（叠加内置默认）实时生成，换图/新增材质无需改代码。 */
    getStyleOptions: () => getBlueprintFenceStyleOptions(resolveStyleLibrary(currentEditor())),
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleKeyDown,

    isEditMode: () => editMode,
    setEditMode(flag) {
      editMode = flag === true;
      if (!editMode) { selectedVertex = -1; drag = null; }
      currentEditor()?.render?.();
      notifyChange();
    },

    getStyle: () => styleDraft || currentBlueprint()?.fenceDefaults?.style || 'wood',
    setStyle(styleKey) {
      if (typeof styleKey !== 'string' || !styleKey.trim()) return;
      styleDraft = styleKey.trim();
      currentEditor()?.render?.();
      notifyChange();
    },

    /** 营门预览开/关（画布按材质 gateImageId / gateOpenImageId 切换，仅预览不落盘）。 */
    getGatePreviewOpen: () => gatePreviewOpen,
    setGatePreviewOpen(flag) {
      const next = flag === true;
      if (gatePreviewOpen === next) return;
      gatePreviewOpen = next;
      currentEditor()?.render?.();
      notifyChange();
    },

    /** 当前草稿营型列表摘要（顶栏营型选择器/保存用）。 */
    getShapes() {
      const data = readDraft(currentEditor());
      if (!data) return [];
      return data.shapes.map(shape => ({
        id: shape.id,
        label: shape.label || shape.id,
        preset: shape.preset || null,
        gates: Array.isArray(shape.gates) ? shape.gates.length : 0
      }));
    },
    getActiveShapeId() {
      const data = readDraft(currentEditor());
      return data?.active?.id || null;
    },
    getActiveShape() {
      const data = readDraft(currentEditor());
      return data?.active ? { ...data.active, vertices: data.active.vertices.map(entry => [...entry]), gates: [...(data.active.gates || [])] } : null;
    },
    /**
     * 右侧「选中对象」栅栏环信息（选中栅栏时由 SceneEditorUI 调用）：
     * 组成 = 按当前环草稿规划的墙段数 + 营门数；每块血量 = 当前材质 maxHp（运行时每段/每门同值）；
     * 总血量 = 块数 × 每块血量；切换营型/材质/插删顶点后实时变化。
     */
    getFenceSelectionInfo() {
      const editor = currentEditor();
      const bp = currentBlueprint();
      if (!editor || !supportsBlueprintFence(bp)) return null;
      const data = readRing(editor);
      if (!data) return null;
      const { bp: blueprint, shape, spec, plan } = resolvePlanFor(editor, data);
      if (plan.error) return null;
      const wallCount = plan.segments.length;
      const gateCount = plan.gates.length;
      const pieceCount = wallCount + gateCount;
      const pieceHp = Number(spec.maxHp) > 0 ? Number(spec.maxHp) : 0;
      const gateVisual = resolveFencePresetGateVisual(shape.preset || shape.id);
      return {
        blueprintName: blueprint?.name || '',
        shapeLabel: shape.label || shape.id || '',
        presetLabel: getFencePresetLabel(shape.preset || shape.id),
        styleName: spec.name || spec.styleKey,
        styleKey: spec.styleKey,
        imageId: spec.imageId || '',
        gateImageId: spec.gateImageId || '',
        gateOpenImageId: spec.gateOpenImageId || '',
        wallCount,
        gateCount,
        pieceCount,
        pieceHp,
        totalHp: pieceCount * pieceHp,
        segmentLength: spec.segmentLength,
        thickness: spec.thickness,
        gateWidth: Math.round(spec.segmentLength * gateVisual.gateLengthFactor),
        gateHeight: Math.round(spec.height * 1.1 * gateVisual.gateHeightScale)
      };
    },
    /** 保存用：当前全部营型草稿深拷贝（vertices 为蓝图局部坐标，由宿主归一化成 ringTemplate）。 */
    getDraftShapes() {
      const data = readDraft(currentEditor());
      if (!data) return [];
      return data.shapes.map(shape => {
        const output = {
          id: shape.id,
          label: shape.label || shape.id,
          vertices: shape.vertices.map(entry => [Number(entry[0]), Number(entry[1])]),
          gates: Array.isArray(shape.gates) ? shape.gates.map(Number) : []
        };
        if (shape.preset) output.preset = shape.preset;
        if (shape.style) output.style = shape.style;
        if (shape.gateCount != null) output.gateCount = Number(shape.gateCount);
        return output;
      });
    },
    setActiveShape(shapeId) {
      const editor = currentEditor();
      const data = readDraft(editor);
      if (!editor || !data) return { ok: false, code: 'noDraft' };
      if (!data.shapes.some(entry => entry.id === shapeId)) return { ok: false, code: 'shapeUnknown' };
      data.draft.activeShapeId = shapeId;
      selectedVertex = -1;
      drag = null;
      editor.render?.();
      notifyChange();
      return { ok: true };
    },

    /**
     * 载入蓝图时初始化画布栅栏草稿（从 bp.fenceDefaults 干净重建，不沿用上一个蓝图的未存草稿）。
     * 直接写入传入的 sceneData.meta（在 loadScene 前调用，草稿随初始状态进入编辑器，不落盘临时键）。
     */
    prepareDraft(bp, sceneData) {
      if (!sceneData || typeof sceneData !== 'object') return sceneData;
      sceneData.meta = sceneData.meta && typeof sceneData.meta === 'object' ? { ...sceneData.meta } : {};
      styleDraft = bp?.fenceDefaults?.style || 'wood';
      selectedVertex = -1;
      drag = null;
      gatePreviewOpen = false;
      const currentEd = currentEditor();
      if (currentEd?.fenceSelection) currentEd.fenceSelection = null;
      delete sceneData.meta.campFenceRing;
      delete sceneData.meta.campFenceShapes;
      const { draft, templateInvalid } = buildInitialFenceDraft(bp, sceneData);
      if (draft && Array.isArray(draft.shapes) && draft.shapes.length > 0) {
        sceneData.meta.campFenceShapes = draft;
      }
      if (templateInvalid) {
        console.warn('[BlueprintFencePreview] 蓝图 ringTemplate 非法，已按预设生成标准环草稿供修复', bp?.id);
        setTimeout(() => {
          toast('原蓝图营型环模板无效，画布已载入标准环草稿供修复（保存后覆盖）。');
        }, 150);
      }
      return sceneData;
    },

    /** 属性弹窗修改了 campAnchor/campRadius/fenceDefaults 后同步画布草稿（仅在编辑该蓝图时调用）。 */
    reloadDraftFromBlueprint(bp, { gateCount = null } = {}) {
      const editor = currentEditor();
      if (!editor?.sceneData || !bp) return;
      editor.history?.saveHistory?.();
      editor.sceneData.meta = { ...(editor.sceneData.meta || {}) };
      const savedMeta = bp.scene?.meta || {};
      if (isFinitePoint(savedMeta.campAnchor)) {
        editor.sceneData.meta.campAnchor = { x: Number(savedMeta.campAnchor.x), y: Number(savedMeta.campAnchor.y) };
      }
      if (Number(savedMeta.campRadius) > 0) editor.sceneData.meta.campRadius = Number(savedMeta.campRadius);
      this.prepareDraft(bp, editor.sceneData);
      const nextGateCount = gateCount != null && Number.isFinite(Number(gateCount)) && Number(gateCount) >= 1
        ? Math.floor(Number(gateCount))
        : null;
      const draft = editor.sceneData.meta.campFenceShapes;
      if (nextGateCount != null && draft && Array.isArray(draft.shapes)) {
        for (const shape of draft.shapes) {
          if (!shape || validateVertices(shape.vertices) !== null) continue;
          shape.gates = defaultGateEdges(shape.vertices, nextGateCount, { gateLimit: activeGateLimit(shape) });
        }
      }
      editor.render?.();
      notifyChange();
    },

    /** 按当前营型 preset/campRadius 重建标准环草稿（覆盖当前营型自定义顶点，可撤销）。 */
    resetStandardRing() {
      const editor = currentEditor();
      if (!editor?.sceneData) return { ok: false, code: 'noEditor' };
      const data = readRing(editor);
      if (!data) {
        toast('当前蓝图缺少有效的营型草稿，无法重置标准环。');
        return { ok: false, code: 'draftMissing' };
      }
      const context = resolveDraftContext(editor);
      if (!context) {
        toast('当前蓝图缺少有效的 campAnchor/campRadius，无法生成标准环。');
        return { ok: false, code: 'campMetaMissing' };
      }
      const shape = data.shape;
      const preset = shape.preset || shape.id || 'circle';
      const vertices = buildFencePresetVertices(preset, context);
      if (vertices.length < MIN_VERTEX_COUNT) {
        toast('当前营型缺少可用的标准预设，无法重置。');
        return { ok: false, code: 'presetUnknown' };
      }
      const gateLimit = activeGateLimit(shape);
      const gateCount = Math.max(1, Math.floor(Number(
        data.gates.length || shape.gateCount || currentBlueprint()?.fenceDefaults?.gateCount || 1
      )));
      // 预设双门（左下+右下）按当前环门数截断：营地（2 门）取双朝向，城垣（1 门）保持单门
      const presetGates = getFencePresetDefaultGates(preset)
        .filter(edge => Number.isInteger(edge) && edge >= 0 && edge < vertices.length)
        .slice(0, Math.min(gateLimit, gateCount));
      const gates = presetGates.length > 0
        ? [...new Set(presetGates)].sort((a, b) => a - b)
        : defaultGateEdges(vertices, gateCount, { gateLimit });
      editor.history?.saveHistory?.();
      shape.preset = preset;
      shape.vertices = vertices;
      shape.gates = gates;
      selectedVertex = -1;
      drag = null;
      editor.render?.();
      notifyChange();
      toast('已重置当前营型为标准环草稿（点保存后写入蓝图）。', 'info');
      return { ok: true };
    },

    /** 删除当前选中顶点（供 Delete 快捷键与顶栏按钮共用）。 */
    deleteSelectedVertex() {
      const editor = currentEditor();
      if (!editor?.sceneData) return { ok: false, code: 'noEditor' };
      const data = readRing(editor);
      if (!data || selectedVertex < 0 || selectedVertex >= data.vertices.length) {
        toast('请先点击选中一个栅栏顶点，再按 Delete 删除。');
        return { ok: false, code: 'noVertexSelected' };
      }
      if (data.vertices.length <= MIN_VERTEX_COUNT) {
        toast(`至少保留 ${MIN_VERTEX_COUNT} 个顶点，无法继续删除。`);
        return { ok: false, code: 'tooFewVertices' };
      }
      const removed = removeRingVertex(data.vertices, selectedVertex, data.gates, {
        minSpacing: minSpacingFor(editor.sceneData.meta),
        gateLimit: activeGateLimit(data.shape)
      });
      if (!removed) {
        toast('删除后相邻顶点会过近，无法删除该顶点。');
        return { ok: false, code: 'vertexTooClose' };
      }
      editor.history?.saveHistory?.();
      data.shape.vertices = removed.vertices;
      data.shape.gates = removed.gates;
      data.draft.activeShapeId = data.shape.id;
      selectedVertex = -1;
      editor.render?.();
      notifyChange();
      return { ok: true };
    }
  };

  return controller;
}
