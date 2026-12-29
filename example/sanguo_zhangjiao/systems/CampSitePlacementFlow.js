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

import { planRingSegments, isInsideCampRadius, validateVertices, MIN_VERTEX_SPACING } from './CampFenceRing.js';
import { DEFAULT_FENCE_GATE_LIMIT, CAMP_SITE_RADIUS_TIERS, TERRAIN_FIT_MARGIN, Y_SCALE, resolveRingTemplateVertices, resolveRingTemplateGates, resolveTerrainFittedRing, resolveFencePresetGateVisual } from '../../../src/core/blueprint/BlueprintFenceGeometry.js';
import { WaterSourceResolver } from '../../../src/core/scene/WaterSourceResolver.js';
import { SceneTerrainCollision } from '../../../src/core/scene/SceneTerrainCollision.js';

/**
 * CampSitePlacementFlow - 营址放置与预览绘制子模块（B3-13 从 CampFoundationFlow 抽出）。
 *
 * 覆盖：建造模式入口与确认/取消、扎营选址模板与草稿调整、营址规划（环模板/贴合地形/门位计算）与合法性校验、
 * 选址确认与取消、面板快照投影、锚点放置校验与确认、世界层建造输入与幽灵/虚线环预览绘制。
 * 状态字段（buildMode、_campSiteChoice、_campSitePlanCache 等）全部保留在宿主 CampFoundationFlow：
 * 本类通过注入的 `host` 引用读写宿主字段并调回宿主既有方法，原类保留同名薄委托以兼容全部外部与内部调用。
 */
export class CampSitePlacementFlow {
  /** @param {CampFoundationFlow} host 营地基础 Flow 宿主 */
  constructor(host) {
    this.host = host;
  }

  /** 进入单体建筑选址模式（面板「选址」回调）。 */
  startBuildPlacement(key) {
    const host = this.host;
    if (host.buildMode) return { ok: false, code: 'buildModeBusy' };
    const buildable = host.buildables.find(entry => entry.key === key);
    if (!buildable) return { ok: false, code: 'buildableUnknown' };
    host.buildMode = { kind: 'anchor', key };
    return { ok: true };
  }

  /** 完成/取消建造模式（面板按钮回调）。 */
  confirmBuildMode() {
    const host = this.host;
    const mode = host.buildMode;
    if (!mode) return { ok: false, code: 'notInBuildMode' };
    if (mode.kind === 'fence-place') {
      const result = host._buildFenceRing(mode.styleKey, mode.shape, mode.radius);
      if (result?.ok === true) host.buildMode = null;
      return result;
    }
    if (mode.kind === 'fence-adjust') {
      const result = host._applyFenceAdjustment();
      if (result?.ok === true) host.buildMode = null;
      return result;
    }
    // anchor 模式：确认在世界点击时完成，面板按钮只退出
    host.buildMode = null;
    return { ok: true, cancelled: true };
  }

  cancelBuildMode() {
    const host = this.host;
    host.buildMode = null;
    return { ok: true };
  }

  /**
   * 进入营地选址模式（2026-12-24 蓝图营型）：营型清单来自当前蓝图 fenceDefaults.shapes，
   * 默认「贴合地形」开、尺寸档默认中（660）；左键钉住 → 确认扎营。
   * 扎营前置（s02RevoltConfirmed 门控）由宿主把守，这里只挡重复模式与已立营地。
   */
  startCampSiteSelection({ source = 'command' } = {}) {
    const host = this.host;
    if (host.buildMode) return { ok: false, code: 'buildModeBusy' };
    if (host.isCampReady() === true) return { ok: true, status: 'blocked', code: 'campAlreadyLaid' };
    const shapes = host.getCampSiteTemplates(Math.max(1, host.getCampLevel()));
    if (shapes.length === 0) {
      host.scene._showScreenTip?.('当前营地蓝图未定义营型（fenceDefaults.shapes），无法选址。', { title: '选址不可用' });
      return { ok: false, code: 'campShapesUnavailable' };
    }
    host._campSitePlanCache.clear();
    host.buildMode = {
      kind: 'camp-site',
      siteStep: 'params', // 多步骤弹窗：params=样式+大小定位置，gate=选营门方位直接扎营
      shapeId: shapes[0].id,
      radius: Math.min(660, host.campRadius),
      terrainFit: true,
      gateDirection: 'south',
      pinned: null,
      source
    };
    return { ok: true };
  }

  /** 营型模板清单（面板 chips 数据源；含归一化轮廓顶点供小图标绘制；按蓝图对象缓存）。 */
  getCampSiteTemplates(level = null) {
    const host = this.host;
    const resolvedLevel = level != null ? level : Math.max(1, host.getCampLevel());
    const blueprint = host.getCampBlueprint(resolvedLevel);
    if (blueprint && host._campSiteTemplatesCache.has(blueprint)) {
      return host._campSiteTemplatesCache.get(blueprint);
    }
    const templates = host._getBlueprintFenceShapes(resolvedLevel).map(shape => ({
      id: shape.id,
      label: shape.label || shape.id,
      vertices: Array.isArray(shape.ringTemplate?.vertices)
        ? shape.ringTemplate.vertices
          .filter(entry => Array.isArray(entry) && Number.isFinite(Number(entry[0])) && Number.isFinite(Number(entry[1])))
          .map(entry => [Number(entry[0]), Number(entry[1])])
        : []
    }));
    if (blueprint) host._campSiteTemplatesCache.set(blueprint, templates);
    return templates;
  }

  /** 调整选址草稿（面板营型/尺寸/贴合地形回调；仅选址模式生效）。 */
  setCampSiteDraft({ shapeId, radius, terrainFit, gateDirection, backToParams } = {}) {
    const host = this.host;
    if (host.buildMode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    const mode = host.buildMode;
    if (typeof shapeId === 'string' && shapeId) {
      const shapes = host._getBlueprintFenceShapes(Math.max(1, host.getCampLevel()));
      if (shapes.some(shape => shape.id === shapeId)) mode.shapeId = shapeId;
    }
    if (Number.isFinite(Number(radius))) {
      mode.radius = Math.max(140, Math.min(host.campRadius, Number(radius)));
    }
    if (typeof terrainFit === 'boolean') mode.terrainFit = terrainFit;
    if (['south', 'east', 'north', 'west'].includes(gateDirection)) {
      mode.gateDirection = gateDirection;
    }
    if (backToParams === true) {
      // 「上一步」：回到第 1 个弹窗（样式+大小），解除位置锁定让虚影重新跟随鼠标
      mode.siteStep = 'params';
      mode.pinned = null;
    }
    host._campSitePlanCache.clear();
    return { ok: true };
  }

  /** 选址模式当前营心（钉住点优先；缺省吸附 10px 网格跟随指针，世界坐标）。 */
  getCampSiteCenter() {
    const host = this.host;
    if (host.buildMode?.kind !== 'camp-site') return null;
    if (host.buildMode.pinned) return { ...host.buildMode.pinned };
    const mouse = host.scene.inputManager?.mouse;
    const camera = host.scene.camera;
    const world = mouse && camera?.screenToWorld ? camera.screenToWorld(mouse.x, mouse.y) : null;
    return world ? host._snapToGrid(world.x, world.y) : null;
  }

  _campSiteVertices(center) {
    const host = this.host;
    return host._resolveCampSitePlan(center)?.vertices || [];
  }

  /** 地形自适应采样上下文：复用 SceneTerrainCollision 站立/阻挡判定（含树木/水池）+ 水体多边形。 */
  _getCampTerrainContext() {
    const host = this.host;
    const scene = host.scene;
    const terrainList = scene._terrains instanceof Map
      ? [...scene._terrains.values()]
      : (Array.isArray(scene._terrains) ? [...scene._terrains] : []);
    if (scene.terrain && !terrainList.includes(scene.terrain)) terrainList.push(scene.terrain);
    let collision = scene._terrainCollision;
    if (!collision) {
      collision = new SceneTerrainCollision({ entityRadius: 12 });
      scene._terrainCollision = collision;
    }
    const waterSources = WaterSourceResolver.collectWaterSources(terrainList);
    const sampleBuildable = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      for (let index = 0; index < waterSources.length; index += 1) {
        if (host._pointInPolygon(x, y, waterSources[index].points)) return false;
      }
      for (let index = 0; index < terrainList.length; index += 1) {
        if (collision.isPositionBlocked(terrainList[index], x, y, { entityRadius: 0 })) return false;
      }
      return true;
    };
    return { terrains: terrainList, waterSources, sampleBuildable };
  }

  /** 蓝图布局所有需落位放置物的相对占位点（相对营心，按蓝图对象缓存）：锚点 + 地面占地外扩九点。 */
  _getCampSiteRequiredSpecs(blueprint) {
    const host = this.host;
    if (!blueprint || typeof blueprint !== 'object') return [];
    if (host._campRequiredSpecCache.has(blueprint)) return host._campRequiredSpecCache.get(blueprint);
    const anchor = blueprint.scene?.meta?.campAnchor || blueprint.meta?.campAnchor || null;
    const ax = Number(anchor?.x);
    const ay = Number(anchor?.y);
    const specs = [];
    if (Number.isFinite(ax) && Number.isFinite(ay)) {
      const layers = Array.isArray(blueprint.scene?.layers) ? blueprint.scene.layers : [];
      for (const layer of layers) {
        for (const obj of (Array.isArray(layer?.objects) ? layer.objects : [])) {
          if (!obj || !Number.isFinite(Number(obj.x)) || !Number.isFinite(Number(obj.y))) continue;
          if (obj.type && obj.type !== 'ref') continue;
          if (!obj.type && !obj.placementId) continue;
          const dx = Number(obj.x) - ax;
          const dy = Number(obj.y) - ay;
          const extent = host._resolveBlueprintObjectExtent(obj);
          const hw = extent.halfWidth;
          const hh = extent.halfDepth * Y_SCALE;
          specs.push(
            [dx, dy],
            [dx - hw, dy],
            [dx + hw, dy],
            [dx, dy - hh],
            [dx, dy + hh],
            [dx - hw, dy - hh],
            [dx + hw, dy - hh],
            [dx - hw, dy + hh],
            [dx + hw, dy + hh]
          );
        }
      }
    }
    host._campRequiredSpecCache.set(blueprint, specs);
    return specs;
  }

  _getCampSiteRequiredPoints(level, center) {
    const host = this.host;
    const blueprint = host.getCampBlueprint(level);
    const specs = host._getCampSiteRequiredSpecs(blueprint);
    return specs.map(([dx, dy]) => ({ x: center.x + dx, y: center.y + dy }));
  }

  /**
   * 蓝图放置物的地面占地外扩（半宽 + 半纵深；底部中心锚点口径）：
   * 只按地面 footprint 判定是否落在栅栏环内——建筑精灵的立面高度朝屏幕上方延伸，
   * 后排建筑立面天然会高出/盖过北侧栅栏，不能把屏幕高度当作必须落在环内的占位。
   */
  _resolveBlueprintObjectExtent(obj) {
    const host = this.host;
    const kind = obj?.kind || 'item';
    const registryKey = kind === 'building' ? 'buildings' : (kind === 'item' ? 'items' : null);
    let definition = null;
    try {
      const registry = registryKey ? host.scene.gameLoader?.getRegistry?.(registryKey) : null;
      definition = registry?.get?.(obj?.ref) ?? registry?.[obj?.ref] ?? null;
    } catch (error) {
      definition = null;
    }
    const positive = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0);
    const footprintWidth = positive(definition?.footprint?.width) || positive(definition?.footprint?.w);
    const width = Math.max(positive(definition?.width), positive(definition?.sprite?.width));
    const footprintDepth = positive(definition?.footprint?.depth) || positive(definition?.footprint?.h);
    return {
      halfWidth: (footprintWidth > 0 ? footprintWidth : (width > 0 ? width : 64)) / 2,
      halfDepth: (footprintDepth > 0 ? footprintDepth : 32) / 2
    };
  }

  /** 选址合法性的水源距离 + 阻挡校验（terrainFit 用可建谓词，否则沿用碰撞多边形采样）。 */
  _applyCampSiteValidity(plan, vertices, sampleBuildable = null) {
    const host = this.host;
    const samples = [];
    for (let index = 0; index < vertices.length; index += 1) {
      const [ax, ay] = vertices[index];
      const [bx, by] = vertices[(index + 1) % vertices.length];
      samples.push([ax, ay], [(ax + bx) / 2, (ay + by) / 2]);
    }
    const sources = WaterSourceResolver.fromScene(host.scene);
    if (sources.length === 0) {
      plan.ok = false;
      plan.code = 'noWaterSource';
      plan.reason = '场景内没有可用水源';
      return plan;
    }
    let nearestWater = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const [sx, sy] of samples) {
      const near = WaterSourceResolver.nearestSource(sources, sx, sy);
      if (near && near.distance < nearestDistance) {
        nearestDistance = near.distance;
        nearestWater = near;
      }
    }
    plan.waterPoint = nearestWater?.point || null;
    plan.waterDistance = nearestDistance;
    if (nearestDistance > host.waterNearRadius) {
      plan.ok = false;
      plan.code = 'waterTooFar';
      plan.reason = `离水源太远：营缘需在水源 ${host.waterNearRadius}px 内（当前 ${Math.round(nearestDistance)}px）`;
      return plan;
    }
    let blocked = false;
    if (typeof sampleBuildable === 'function') {
      blocked = samples.some(([sx, sy]) => !sampleBuildable(sx, sy));
    } else {
      const shapes = host.scene._terrainBinding?.getCollisionShapes?.() || [];
      blocked = shapes.some(shape => samples.some(([sx, sy]) => host._pointInPolygon(sx, sy, shape?.points || [])));
    }
    if (blocked) {
      plan.ok = false;
      plan.code = 'terrainBlocked';
      plan.reason = '营地压住了障碍物，换个位置';
      return plan;
    }
    plan.ok = true;
    plan.code = null;
    plan.reason = null;
    return plan;
  }

  /**
   * 选址规划解析（ghost 预览 / 面板快照 / 确认共用同一份结果，预览=落成）：
   * - 关闭贴合地形：严格按所选蓝图营型 ringTemplate 等比展开；
   * - 开启贴合地形：按地形采样径向裁切，尺寸放不下时自动降档（780→660→540）并标记 downgraded。
   */
  _resolveCampSitePlan(center) {
    const host = this.host;
    const mode = host.buildMode;
    if (mode?.kind !== 'camp-site' || !center) {
      return { ok: false, code: 'notSelecting', reason: '未在选址模式', vertices: [], gates: [], requestedRadius: 0, appliedRadius: 0, downgraded: false, terrainFit: false, shapeId: null, shape: null, shapeLabel: '', templateVertices: [], styleKey: 'wood', waterPoint: null, waterDistance: null };
    }
    const level = Math.max(1, host.getCampLevel());
    const cacheKey = `${center.x},${center.y}|${mode.shapeId}|${mode.radius}|${mode.terrainFit === true ? 1 : 0}|${mode.gateDirection || 'default'}|${level}`;
    if (host._campSitePlanCache.has(cacheKey)) return host._campSitePlanCache.get(cacheKey);
    const defaults = host._getBlueprintFenceDefaults(level);
    const shape = host._resolveBlueprintFenceShape(level, mode.shapeId);
    const requestedRadius = Math.max(140, Math.min(host.campRadius, Number(mode.radius) || 660));
    const plan = {
      ok: false,
      code: null,
      reason: null,
      centerX: center.x,
      centerY: center.y,
      shapeId: shape?.id || mode.shapeId || null,
      shape,
      preset: shape?.preset || shape?.id || null,
      shapeLabel: shape?.label || shape?.id || String(mode.shapeId || ''),
      terrainFit: mode.terrainFit === true,
      requestedRadius,
      appliedRadius: requestedRadius,
      downgraded: false,
      vertices: [],
      gates: [],
      templateVertices: [],
      styleKey: host._resolveBlueprintFenceStyleKey(level, shape),
      waterPoint: null,
      waterDistance: null
    };
    const remember = () => {
      if (host._campSitePlanCache.size > 256) host._campSitePlanCache.clear();
      host._campSitePlanCache.set(cacheKey, plan);
      return plan;
    };
    if (!shape || !shape.ringTemplate) {
      plan.code = 'campShapesUnavailable';
      plan.reason = '当前等级蓝图未定义可用营型（fenceDefaults.shapes）';
      return remember();
    }
    const gateLimit = Math.max(1, Number(host.fenceConfig?.gateLimit) || DEFAULT_FENCE_GATE_LIMIT);
    const gateCount = Math.max(1, Number(shape.gateCount || defaults?.gateCount || 1));
    const template = shape.ringTemplate;
    const templateVertices = resolveRingTemplateVertices(template, { center, radius: requestedRadius });
    if (!templateVertices || validateVertices(templateVertices) !== null) {
      plan.code = 'fenceTemplateInvalid';
      plan.reason = '蓝图营型环模板无效（顶点过少或间距过近）';
      return remember();
    }
    plan.templateVertices = templateVertices;
    let vertices = null;
    let gates = null;
    let appliedRadius = requestedRadius;
    let sampleBuildable = null;
    if (plan.terrainFit) {
      const terrain = host._getCampTerrainContext();
      sampleBuildable = terrain.sampleBuildable;
      const candidates = [requestedRadius];
      for (const tier of CAMP_SITE_RADIUS_TIERS) {
        if (tier < requestedRadius - 1e-6 && tier <= host.campRadius && !candidates.includes(tier)) candidates.push(tier);
      }
      candidates.sort((a, b) => b - a);
      const requiredPoints = host._getCampSiteRequiredPoints(level, center);
      let lastFailure = null;
      let previewVertices = null;
      for (const candidateRadius of candidates) {
        const fit = resolveTerrainFittedRing({
          template,
          center,
          radius: candidateRadius,
          requiredPoints,
          gateCount,
          gateLimit,
          sampleBuildable,
          margin: TERRAIN_FIT_MARGIN,
          minSpacing: MIN_VERTEX_SPACING
        });
        if (fit.ok) {
          vertices = fit.vertices;
          gates = fit.gates;
          appliedRadius = candidateRadius;
          lastFailure = null;
          break;
        }
        lastFailure = fit;
        if (!previewVertices && Array.isArray(fit.vertices) && fit.vertices.length >= 3) {
          previewVertices = fit.vertices;
        }
      }
      if (!vertices) {
        plan.code = lastFailure?.code || 'terrainFitFailed';
        plan.reason = lastFailure?.reason || '当前地形无法容纳所选营型';
        // 判非法时仍保留拟合环（没有则回退模板环）用于 ghost 虚线预览，方便玩家看到范围调整位置。
        plan.vertices = previewVertices || templateVertices;
        return remember();
      }
    } else {
      const templateGates = resolveRingTemplateGates(template, templateVertices.length, { gateLimit });
      vertices = templateVertices;
      gates = templateGates.length > 0 ? templateGates : host._defaultGateEdges(templateVertices, gateCount);
    }
    // 多步骤弹窗：按所选营门方位指定对应边开门（地面虚影蓝标与最终落地 gates 完全一致）
    const directedGate = this._resolveGateEdgeByDirection(vertices, center, mode.gateDirection);
    if (Number.isInteger(directedGate)) gates = [directedGate];
    plan.vertices = vertices;
    plan.gates = gates;
    plan.appliedRadius = appliedRadius;
    plan.downgraded = appliedRadius < requestedRadius - 1e-6;
    host._applyCampSiteValidity(plan, vertices, sampleBuildable);
    return remember();
  }

  /**
   * 按目标方位（south/east/north/west）求最接近该方向的环边下标（与 planRingSegments 的 gateEdges 同口径）。
   * 屏幕坐标 y 向下为南、向上为北；返回边下标整数，顶点不足时返回 null。
   */
  _resolveGateEdgeByDirection(vertices, center, direction) {
    const vectors = {
      south: { x: 0, y: 1 },
      east: { x: 1, y: 0 },
      north: { x: 0, y: -1 },
      west: { x: -1, y: 0 }
    };
    const target = vectors[direction];
    if (!target || !Array.isArray(vertices) || vertices.length < 3 || !center) return null;
    const count = vertices.length;
    let bestIndex = null;
    let bestScore = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const p1 = vertices[i];
      const p2 = vertices[(i + 1) % count];
      const mx = (Number(p1?.[0]) + Number(p2?.[0])) / 2 - Number(center.x);
      const my = (Number(p1?.[1]) + Number(p2?.[1])) / 2 - Number(center.y);
      const len = Math.hypot(mx, my) || 1;
      const score = (mx / len) * target.x + (my / len) * target.y;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  /** 选址合法性（ghost 钉住/确认共用）：返回完整规划（含 vertices/gates/降档信息与合法性）。 */
  _validateCampSite(center) {
    const host = this.host;
    return host._resolveCampSitePlan(center);
  }

  /**
   * 确认扎营选址（面板「确认扎营」回调）：营心取钉住点（未钉住随指针）；
   * 校验通过返回落点（世界坐标）与最终环顶点/门位/生效半径——宿主转局部坐标走 campArmy，
   * 营寨内容平移与程序化栅栏由 M3 按 campState.site 消费（顶点即最终事实，建圈不再重算）。
   */
  confirmCampSite() {
    const host = this.host;
    const mode = host.buildMode;
    if (mode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    const center = host.getCampSiteCenter();
    if (!center) return { ok: true, status: 'blocked', code: 'pointerUnavailable' };
    const plan = host._resolveCampSitePlan(center);
    if (plan.ok !== true) {
      host.scene._showScreenTip?.(plan.reason, { title: '营址不当' });
      return { ok: true, status: 'blocked', code: 'invalidSite', reason: plan.reason };
    }
    host.buildMode = null;
    host._campSiteChoice = {
      world: { ...center },
      shapeId: plan.shapeId,
      radius: plan.appliedRadius,
      requestedRadius: plan.requestedRadius,
      terrainFit: plan.terrainFit === true,
      vertices: plan.vertices.map(entry => [entry[0], entry[1]]),
      gates: [...plan.gates],
      source: mode.source
    };
    return {
      ok: true,
      world: { ...center },
      shapeId: plan.shapeId,
      radius: plan.appliedRadius,
      requestedRadius: plan.requestedRadius,
      terrainFit: plan.terrainFit === true,
      vertices: plan.vertices.map(entry => [entry[0], entry[1]]),
      gates: [...plan.gates],
      source: mode.source
    };
  }

  /** 取消选址模式（面板「取消」/世界右键/关闭面板）。 */
  cancelCampSite() {
    const host = this.host;
    if (host.buildMode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    host.buildMode = null;
    host._campSitePlanCache.clear();
    return { ok: true };
  }

  /** 选址面板快照（CampSitePanel 数据源；未在选址模式返回 null）。 */
  getCampSiteSnapshot() {
    const host = this.host;
    const mode = host.buildMode;
    if (mode?.kind !== 'camp-site') return null;
    const center = host.getCampSiteCenter();
    const plan = center ? host._resolveCampSitePlan(center) : null;
    const downgradeText = plan?.downgraded
      ? `地形受限，尺寸已自动由 ${plan.requestedRadius} 降为 ${plan.appliedRadius}（可关闭贴合地形改用原尺寸）`
      : '';
    const step = mode.siteStep === 'gate' ? 'gate' : 'params';
    const dirLabels = { south: '南门（向下）', east: '东门（向右）', north: '北门（向上）', west: '西门（向左）' };
    const sceneId = host.scene?.currentSceneId || null;
    const offset = sceneId ? (host.scene?._worldLoadResult?.worldIndex?.getOffset?.(sceneId) || host.scene?._worldIndex?.getOffset?.(sceneId) || { x: 0, y: 0 }) : { x: 0, y: 0 };
    const surveyPoint = center ? {
      sceneId,
      worldX: Number(center.x),
      worldY: Number(center.y),
      localX: Number(center.x) - (offset.x || 0),
      localY: Number(center.y) - (offset.y || 0)
    } : null;
    return {
      step,
      sceneId,
      surveyPoint,
      gateDirection: mode.gateDirection || 'south',
      gateLabel: dirLabels[mode.gateDirection] || dirLabels.south,
      shapeId: mode.shapeId,
      templates: host.getCampSiteTemplates(Math.max(1, host.getCampLevel())),
      radius: mode.radius,
      requestedRadius: mode.radius,
      appliedRadius: plan?.appliedRadius ?? mode.radius,
      downgraded: plan?.downgraded === true,
      terrainFit: mode.terrainFit !== false,
      pinned: mode.pinned != null,
      valid: plan ? plan.ok === true : false,
      reason: plan ? plan.reason : '将鼠标移入场景以预览营址',
      downgradeText,
      waterDistance: plan?.waterDistance,
      hint: step === 'gate'
        ? '点选营门方位后直接扎营建设（悬停可预览门位）'
        : '选好样式与小中大后，左键点击地面虚影处确定位置'
    };
  }

  /**
   * 选址合法性（M2 三重校验）：营地半径内 + 未落在阻挡碰撞多边形内 + 不与既有营地
   * 建筑锚点过近（三件套/已建实体间距 ≥ 64px）。walkable 校验不做（场景 walkable
   * 数据非全覆盖，误拒风险大于收益；碰撞多边形命中已排除主要不可落点）。
   */
  isPlacementValid(x, y) {
    const host = this.host;
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return false;
    const center = host.getCampCenter();
    if (isInsideCampRadius({ x, y }, center, host.campRadius) !== true) return false;
    const shapes = host.scene._terrainBinding?.getCollisionShapes?.() || [];
    const blocked = shapes.some(shape => host._pointInPolygon(Number(x), Number(y), shape?.points || []));
    if (blocked) return false;
    const occupied = [
      ...host._campBuildingEntities.values(),
      ...host._fenceEntities.map(entry => entry?.entity)
    ].map(entity => entity?.getComponent?.('transform')?.position)
      .filter(Boolean);
    return !occupied.some(position => Math.hypot(position.x - x, position.y - y) < 64);
  }

  _pointInPolygon(x, y, points) {
    const host = this.host;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
      const xi = Number(points[i]?.[0] ?? points[i]?.x);
      const yi = Number(points[i]?.[1] ?? points[i]?.y);
      const xj = Number(points[j]?.[0] ?? points[j]?.x);
      const yj = Number(points[j]?.[1] ?? points[j]?.y);
      if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
      const intersects = ((yi > y) !== (yj > y))
        && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || Number.EPSILON) + xi);
      if (intersects) inside = !inside;
    }
    return inside;
  }

  /** 世界坐标吸附（10px 网格步进）。 */
  _snapToGrid(x, y) {
    const host = this.host;
    return { x: Math.round(Number(x) / 10) * 10, y: Math.round(Number(y) / 10) * 10 };
  }

  /**
   * 确认单体建筑落点（选址模式世界左键回调）：storyState 记位 → ConstructionSystem.start
   * 材料托管开工 → 检查点。实例 site `site.camp.<key>:<n>` 支持同类多栋。
   */
  _confirmAnchorPlacement(x, y) {
    const host = this.host;
    const scene = host.scene;
    const mode = host.buildMode;
    if (mode?.kind !== 'anchor') return { ok: false, code: 'notPlacing' };
    const buildable = host.buildables.find(entry => entry.key === mode.key);
    const construction = scene.constructionSystem;
    if (!buildable || !construction) return { ok: false, code: 'buildableUnknown' };
    const point = host._snapToGrid(x, y);
    if (host.isPlacementValid(point.x, point.y) !== true) {
      scene._showScreenTip?.('此处不可营建：需在营地范围内、避开障碍与既有建筑。', { title: '选址无效' });
      return { ok: true, status: 'blocked', code: 'placementInvalid' };
    }
    const campState = host._campState() || {};
    const instanceCount = Object.keys(campState.buildings || {})
      .filter(siteId => campState.buildings[siteId]?.key === buildable.key)
      .reduce((max, siteId) => Math.max(max, Number(siteId.split(':').pop()) || 0), 0);
    // 实例 site 基础名取 definitionId 后缀（construction.camp.arrow_tower → site.camp.arrow_tower），
    // 与 game.project.json construction.sites 白名单（validateSite）逐字匹配；
    // 不能直接用 buildable.key（camelCase：arrowTower/trainingGround 与白名单 snake_case 不符会 invalidSite）。
    const siteBaseKey = String(buildable.definitionId || '').startsWith('construction.camp.')
      ? String(buildable.definitionId).slice('construction.camp.'.length)
      : buildable.key;
    const siteId = `site.camp.${siteBaseKey}:${instanceCount + 1}`;
    const story = scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const nextBuildings = {
      ...(campState.buildings || {}),
      [siteId]: { key: buildable.key, x: point.x, y: point.y, name: buildable.name }
    };
    host._setCampState({ buildings: nextBuildings });
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const operationId = `construction:camp:${buildable.key}:${instanceCount + 1}`;
    // 战前「修 2 座箭塔」任务：木材/铁料优先由营地仓库支取（背包补足，缺口由战前调配补齐），工期加急到 12 秒。
    const questArrowTower = buildable.key === 'arrowTower'
      && scene.currentSceneId === 'S02'
      && story.s02ArrowTowersBuilt !== true;
    let sourceInventory = inventory;
    if (questArrowTower) {
      const stash = host._ensureCampStash?.();
      const towerDef = construction.getDefinition?.(buildable.definitionId) || null;
      if (stash) {
        const defs = host.scene.gameLoader?.getRegistry?.('items');
        for (const cost of towerDef?.costs || []) {
          const needed = Math.max(0, Number(cost.quantity) || 0);
          let inStash = Math.max(0, Number(stash.getItemCount?.(cost.itemId)) || 0);
          if (inStash < needed) {
            const bagHave = Math.max(0, Number(inventory?.getItemCount?.(cost.itemId)) || 0);
            const fromBag = Math.min(needed - inStash, bagHave);
            if (fromBag > 0 && inventory?.removeItem) {
              const taken = inventory.removeItem(cost.itemId, fromBag);
              const def = defs?.get?.(cost.itemId) || { id: cost.itemId, name: cost.itemId, maxStack: 99 };
              stash.addItem(def, taken);
              inStash += taken;
            }
          }
          if (inStash < needed) {
            const def = defs?.get?.(cost.itemId) || { id: cost.itemId, name: cost.itemId, maxStack: 99 };
            stash.addItem(def, needed - inStash);
          }
        }
        sourceInventory = stash;
      }
    }
    const result = construction.start({
      characterId: scene.playerEntity?.id,
      inventory: sourceInventory,
      definitionId: buildable.definitionId,
      siteId,
      operationId,
      context: { sceneId: scene.currentSceneId }
    });
    if (!result?.ok) {
      // 开工失败：撤销 storyState 位置记录（材料未扣）
      host._setCampState({ buildings: campState.buildings || {} });
      const messages = {
        materialsRequired: `材料不足：缺少 ${result.itemId} × ${result.quantity}。`,
        proficiencyRequired: `营建熟练度不足：需要 ${result.required} 级。`,
        invalidSite: '此处不允许营建该建筑。',
        siteOccupied: '该工位已在施工或已建成。'
      };
      scene._showScreenTip?.(messages[result.code] || `施工未开始：${result.code || 'unknown'}。`, {
        title: '前置不足'
      });
      return result;
    }
    if (questArrowTower) {
      const pending = construction.getPending?.(siteId);
      if (pending) pending.duration = Math.min(Number(pending.duration) || 12, 12);
      result.duration = Math.min(Number(result.duration) || 12, 12);
    }
    scene._showScreenTip?.(
      `${buildable.name || '建筑'}开工，预计 ${Math.ceil(result.duration)} 秒完成。`,
      { title: '营建开工' }
    );
    void host._requestCheckpoint('checkpoint.camp.buildingStarted').catch(error => {
      console.warn('[CampFoundationFlow] 营建开工检查点失败', error);
    });
    return { ok: true, siteId };
  }

  /**
   * 建造模式世界输入（左键确认/钉住营心，右键取消/删点）。
   * 必须由 AFTER_SCENE 帧钩子驱动（小地图刷新后、inputFlow.flush 清帧前）——
   * 旧调用点在 updateAfterBase（super.update 之后），mouse.clicked 已被清帧，
   * 世界点击永远不可见（表现为虚线框在但左键/右键无响应）。
   */
  handleWorldInput() {
    const host = this.host;
    const scene = host.scene;
    const mode = host.buildMode;
    if (!mode) return;
    const input = scene.inputManager;
    const camera = scene.camera;
    if (!input?.mouse || !camera?.screenToWorld) return;
    const mouse = input.mouse;
    // 面板矩形内的点击不参与世界交互（面板自行消费）——营建面板与扎营选址面板同规
    const insidePanel = element => element?.visible === true
      && mouse.x >= element.x && mouse.x <= element.x + element.width
      && mouse.y >= element.y && mouse.y <= element.y + element.height;
    if (insidePanel(scene.context?.ui?.campBuild) || insidePanel(scene.context?.ui?.campSite)) {
      return;
    }
    const world = camera.screenToWorld(mouse.x, mouse.y);
    if (!world) return;
    // 世界点击边沿消费：建造模式下世界点击只处理一次（按住不放不会连发），
    // 消费后同帧其他世界层消费者不再看到该点击（建造模式下无其他世界交互）。
    const consumeClick = () => {
      mouse.clicked = false;
      mouse.clickedButton = -1;
    };
    if (mouse.clicked === true && mouse.clickedButton === 0 && mouse.dragged !== true) {
      if (mode.kind === 'anchor') {
        consumeClick();
        if (host.isPlacementValid(world.x, world.y)) {
          host._confirmAnchorPlacement(world.x, world.y);
          if (host.buildMode?.kind === 'anchor') host.buildMode = null;
        } else {
          scene._showScreenTip?.('此处不可营建：需在营地范围内、避开障碍与既有建筑。', { title: '选址无效' });
        }
        return;
      }
      if (mode.kind === 'fence-place') {
        consumeClick();
        host.confirmBuildMode();
        return;
      }
      if (mode.kind === 'camp-site') {
        consumeClick();
        // 多步骤弹窗第 1 步：左键点击地面 → 锁定合法位置并切到第 2 个弹窗（营门位置选择）；
        // 第 2 步虚影已固定在锁定位置，地面点击只提示不挪动位置（改位置请点「上一步」）。
        if (mode.siteStep !== 'gate') {
          const point = host._snapToGrid(world.x, world.y);
          const validity = point ? host._validateCampSite(point) : null;
          if (validity?.ok === true) {
            mode.pinned = { ...point };
            mode.siteStep = 'gate';
            mode._validity = null;
            host._campSitePlanCache.clear();
          } else {
            scene._showScreenTip?.(validity?.reason || '此处不宜扎营。', { title: '营址不当' });
          }
        } else {
          scene._showScreenTip?.('位置已确定，请在弹窗点选营门方位（点「上一步」可重新选位置）。', { title: '选择营门位置' });
        }
        return;
      }
      if (mode.kind === 'fence-adjust') {
        consumeClick();
        host._handleFenceAdjustClick(world.x, world.y);
        return;
      }
    }
    if (mouse.clicked === true && mouse.clickedButton === 2) {
      consumeClick();
      if (mode.kind === 'fence-adjust') host._handleFenceAdjustRightClick();
      else host.cancelBuildMode();
    }
  }

  /**
   * 世界叠加渲染（SceneRenderPipeline screenLayers 注册）：选址 ghost（锚点圈/建筑底座）、
   * 栅栏成圈预览（虚线环+段刻度+门位标记）、调整模式（顶点/选中/门位高亮）。
   */
  renderWorldOverlay(ctx) {
    const host = this.host;
    const scene = host.scene;
    const mode = host.buildMode;
    if (!ctx) return;
    const camera = scene.camera;
    if (!camera?.worldToScreen) return;
    ctx.save();
    // 升级演出：演出窗口内按营地中心锚点播放图片/动画（与建造模式 ghost 叠加渲染）
    const upgradePerformance = host.getCampUpgradePerformance();
    if (upgradePerformance?.active === true) host._drawUpgradePerformance(ctx, camera, upgradePerformance);
    // M3：建造模式外的工事交互提示（E 开门/上塔/修理…）
    if (!mode) {
      // 营地施工中的建筑（如战前箭塔）：在工地上绘制抡锤工人动图
      const pendingMap = host.scene.constructionSystem?.pending;
      if (pendingMap?.size && scene.entityRenderer2D?.drawConstructionWorker) {
        const campBuildings = host._campState()?.buildings || {};
        const scratch = this._campWorkerFxScratch || (this._campWorkerFxScratch = { x: 0, y: 0, scale: 1.3, progress: 0 });
        for (const [siteId, pending] of pendingMap) {
          if (pending?.status !== 'active' || !String(siteId).startsWith('site.camp.')) continue;
          const info = campBuildings[siteId];
          if (!info) continue;
          const screen = camera.worldToScreen(Number(info.x) + 24, Number(info.y) + 12);
          if (!screen) continue;
          scratch.x = screen.x;
          scratch.y = screen.y;
          scratch.progress = Number(pending.progress) || 0;
          scratch.startedAtMs = 0;
          scene.entityRenderer2D.drawConstructionWorker(ctx, scratch);
        }
      }
      if (host._campInteractTarget) host._drawInteractPrompt(ctx, camera, host._campInteractTarget);
      ctx.restore();
      return;
    }
    const center = host.getCampCenter();
    if (mode.kind === 'anchor') {
      const buildable = host.buildables.find(entry => entry.key === mode.key);
      const mouse = scene.inputManager?.mouse;
      const world = mouse && camera.screenToWorld ? camera.screenToWorld(mouse.x, mouse.y) : null;
      const point = world ? host._snapToGrid(world.x, world.y) : center;
      const valid = host.isPlacementValid(point.x, point.y);
      host._drawCampRadius(ctx, camera, center);
      host._drawGhostBuilding(ctx, camera, point, buildable, valid);
    } else if (mode.kind === 'fence-place') {
      const vertices = host._fenceDraftVertices();
      const placeSegmentLength = host._resolveFenceStyles()?.[mode.styleKey]?.segmentLength || 96;
      const placeVisual = resolveFencePresetGateVisual(mode.shape);
      const plan = planRingSegments({
        vertices, segmentLength: placeSegmentLength,
        gateEdges: [host._defaultGateEdge(vertices)],
        gateLength: placeSegmentLength * placeVisual.gateLengthFactor
      });
      host._drawCampRadius(ctx, camera, center);
      host._drawRingDraft(ctx, camera, plan, { draft: true, selectedVertex: -1 });
    } else if (mode.kind === 'camp-site') {
      const siteCenter = host.getCampSiteCenter();
      if (siteCenter) {
        const validity = host._validateCampSite(siteCenter);
        host._drawCampSiteGhost(ctx, camera, siteCenter, mode, validity);
        this._drawCampSiteProspectHints(ctx, camera, siteCenter, validity, mode);
      }
    } else if (mode.kind === 'fence-adjust') {
      const adjustSegmentLength = host._resolveFenceStyles()?.[mode.styleKey]?.segmentLength || 96;
      const adjustVisual = resolveFencePresetGateVisual(mode.preset);
      const plan = planRingSegments({
        vertices: mode.vertices,
        segmentLength: adjustSegmentLength,
        gateEdges: mode.gateEdges,
        gateLength: adjustSegmentLength * adjustVisual.gateLengthFactor
      });
      host._drawRingDraft(ctx, camera, plan, {
        draft: false,
        vertices: mode.vertices,
        selectedVertex: mode.selectedVertex,
        gateEdges: mode.gateEdges
      });
    }
    ctx.restore();
  }

  /**
   * 勘探经济 M2：在地面选址预览圈边缘按矿点方位画轻量指示点（只读节流缓存，不新建 overlay 层）。
   * 富矿金、贫矿灰褐、产业情报青蓝、木草绿；屏幕像素恒定半径。
   */
  _drawCampSiteProspectHints(ctx, camera, siteCenter, plan, mode) {
    const host = this.host;
    const surveyFlow = host.scene?.resourceSurveyFlow || host.scene?._getResourceSurveyFlow?.() || null;
    if (!surveyFlow?.getCachedWorldSurveyPreview) return;
    const preview = surveyFlow.getCachedWorldSurveyPreview(Number(siteCenter.x), Number(siteCenter.y));
    const markers = preview?.groundMarkers || [];
    if (markers.length === 0) return;
    const ringRadius = Number(plan?.appliedRadius) || Number(mode?.radius) || 540;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.font = 'bold 10px Microsoft YaHei, Arial';
    for (const m of markers) {
      const dx = Number(m.x) - Number(siteCenter.x);
      const dy = Number(m.y) - Number(siteCenter.y);
      const len = Math.hypot(dx, dy) || 1;
      const px = Number(siteCenter.x) + (dx / len) * ringRadius;
      const py = Number(siteCenter.y) + (dy / len) * ringRadius;
      const screen = camera.worldToScreen(px, py);
      if (!screen) continue;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = m.mode === 'city'
        ? '#7ec8e3'
        : (m.resourceType === 'iron' ? (m.tier === 'rich' ? '#d8b24a' : '#9b8b7a') : '#6f9e5b');
      ctx.fill();
      ctx.strokeStyle = '#1d1914';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#f5ecd6';
      const tag = m.mode === 'city' ? '产' : (m.tier === 'rich' ? '富' : (m.resourceType === 'iron' ? '铁' : '木'));
      ctx.fillText(tag, screen.x, screen.y - 8);
    }
    ctx.restore();
  }

  /**
   * 选址预览的栅栏环规划：按计划样式段长离散化 + 计划最终门位（与成圈消费同一 vertices/gates）。
   */
  _campSiteRingPlan(plan) {
    const host = this.host;
    const vertices = Array.isArray(plan?.vertices) ? plan.vertices : [];
    const styles = host._resolveFenceStyles();
    const style = styles?.[plan?.styleKey]
      || styles?.[host._resolveBlueprintFenceStyleKey(host.getCampLevel())];
    const siteSegmentLength = style?.segmentLength || 96;
    const siteVisual = resolveFencePresetGateVisual(plan?.preset);
    return planRingSegments({
      vertices,
      segmentLength: siteSegmentLength,
      gateEdges: Array.isArray(plan?.gates) ? plan.gates : [],
      gateLength: siteSegmentLength * siteVisual.gateLengthFactor
    });
  }

  /**
   * 扎营选址 ghost（2026-12-24 蓝图营型 + 地形贴合）：
   * 地面虚线外框（当前营型/尺寸最终环，绿=合法/红=非法）为主，叠加半透明填充、
   * 弱化栅栏段刻度与蓝色门位；地形贴合时叠加原模板淡色虚影对比；保留水源指示与降档/门数标注。
   */
  _drawCampSiteGhost(ctx, camera, center, mode, plan) {
    const host = this.host;
    const valid = plan?.ok === true;
    const fill = valid ? 'rgba(143, 214, 161, 0.12)' : 'rgba(232, 70, 58, 0.12)';
    const toScreen = point => camera.worldToScreen(point.x, point.y);
    const vertices = Array.isArray(plan?.vertices) ? plan.vertices : [];
    const hasRing = vertices.length >= 3;
    const ringPlan = hasRing ? host._campSiteRingPlan(plan) : null;
    ctx.save();

    const traceRing = (ring, strokeStyle, lineWidth, dash) => {
      ctx.beginPath();
      let first = null;
      for (let index = 0; index < ring.length; index += 1) {
        const screen = toScreen({ x: ring[index][0], y: ring[index][1] });
        if (!screen) continue;
        if (!first) first = screen;
        if (index === 0) ctx.moveTo(screen.x, screen.y);
        else ctx.lineTo(screen.x, screen.y);
      }
      if (!first) return null;
      ctx.closePath();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth || 2;
      if (Array.isArray(dash) && dash.length > 0) ctx.setLineDash(dash);
      else ctx.setLineDash([]);
      ctx.stroke();
      ctx.setLineDash([]);
      return first;
    };

    if (hasRing) {
      // 地形贴合时叠加原模板淡色虚影（对比裁切前后）
      const templateVertices = Array.isArray(plan?.templateVertices) ? plan.templateVertices : [];
      const ringDiffers = templateVertices.length >= 3 && (
        templateVertices.length !== vertices.length
        || templateVertices.some((entry, index) => (
          Math.abs(Number(entry[0]) - Number(vertices[index][0])) > 0.5
          || Math.abs(Number(entry[1]) - Number(vertices[index][1])) > 0.5
        ))
      );
      if (plan?.terrainFit && ringDiffers) {
        traceRing(templateVertices, 'rgba(240, 208, 128, 0.26)', 1.2, [5, 5]);
      }
      // 半透明填充（合法性着色）
      ctx.beginPath();
      let firstScreen = null;
      for (let index = 0; index < vertices.length; index += 1) {
        const screen = toScreen({ x: vertices[index][0], y: vertices[index][1] });
        if (!screen) continue;
        if (!firstScreen) firstScreen = screen;
        if (index === 0) ctx.moveTo(screen.x, screen.y);
        else ctx.lineTo(screen.x, screen.y);
      }
      if (firstScreen) {
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      // 弱化段刻度 + 门位蓝标
      if (ringPlan?.error == null && ringPlan?.segments?.length) {
        host._drawRingDraft(ctx, camera, ringPlan, { draft: true, subtle: true });
      }
      // 地面虚线外框（主）：压在最上层，保证形状/尺寸一眼可读
      traceRing(
        vertices,
        valid ? 'rgba(143, 214, 161, 0.95)' : 'rgba(232, 70, 58, 0.95)',
        2,
        [10, 6]
      );
    }

    // 水源指示虚线（营心 → 最近水点）+ 水点标记
    const waterPoint = plan?.waterPoint;
    if (waterPoint) {
      const centerScreen = toScreen(center);
      const waterScreen = toScreen(waterPoint);
      if (centerScreen && waterScreen) {
        ctx.strokeStyle = 'rgba(201, 162, 39, 0.6)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.moveTo(centerScreen.x, centerScreen.y);
        ctx.lineTo(waterScreen.x, waterScreen.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(waterScreen.x, waterScreen.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // 中心十字 + 钉住标记 + 形状/尺寸/门数标注（降档显式提示）
    const centerScreen = toScreen(center);
    if (centerScreen) {
      ctx.strokeStyle = valid ? 'rgba(240, 208, 128, 0.95)' : 'rgba(232, 70, 58, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(centerScreen.x - 10, centerScreen.y);
      ctx.lineTo(centerScreen.x + 10, centerScreen.y);
      ctx.moveTo(centerScreen.x, centerScreen.y - 10);
      ctx.lineTo(centerScreen.x, centerScreen.y + 10);
      ctx.stroke();
      if (mode.pinned) {
        ctx.fillStyle = 'rgba(240, 208, 128, 0.95)';
        ctx.beginPath();
        ctx.arc(centerScreen.x, centerScreen.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = '12px Microsoft YaHei, Arial';
      ctx.fillStyle = valid ? 'rgba(240, 208, 128, 0.95)' : 'rgba(232, 70, 58, 0.95)';
      ctx.textAlign = 'center';
      const gateCount = ringPlan?.error == null && Array.isArray(ringPlan?.gates) ? ringPlan.gates.length : 0;
      const appliedRadius = plan?.appliedRadius ?? mode.radius;
      const parts = [];
      if (plan?.shapeLabel) parts.push(plan.shapeLabel);
      parts.push(`半径 ${appliedRadius}`);
      if (mode.siteStep === 'gate') {
        parts.push('已定位 · 选营门位置');
      } else if (gateCount > 0) {
        parts.push(`${gateCount} 门`);
      }
      if (plan?.downgraded) parts.push(`地形受限已降档（原 ${plan.requestedRadius}）`);
      else if (plan?.terrainFit) parts.push('贴合地形');
      const label = `${mode.siteStep === 'gate' ? '' : (mode.pinned ? '已定位 · ' : '')}${parts.join(' · ')}`;
      ctx.fillText(label, centerScreen.x, centerScreen.y - appliedRadius * 0.6 - 12);
      ctx.textAlign = 'left';

      // 第 2 步选门位时：在环四周标出东/南/西/北对应边位置，当前选中门向亮金高亮，悬停预览同步高亮
      if (mode.siteStep === 'gate' && hasRing) {
        const dirMeta = [
          { key: 'south', label: '南门' },
          { key: 'east', label: '东门' },
          { key: 'north', label: '北门' },
          { key: 'west', label: '西门' }
        ];
        ctx.textAlign = 'center';
        for (const item of dirMeta) {
          const edge = this._resolveGateEdgeByDirection(vertices, center, item.key);
          if (!Number.isInteger(edge)) continue;
          const p1 = vertices[edge];
          const p2 = vertices[(edge + 1) % vertices.length];
          const midWorld = { x: (Number(p1[0]) + Number(p2[0])) / 2, y: (Number(p1[1]) + Number(p2[1])) / 2 };
          const midScreen = toScreen(midWorld);
          if (!midScreen || !centerScreen) continue;
          const dx = midScreen.x - centerScreen.x;
          const dy = midScreen.y - centerScreen.y;
          const len = Math.hypot(dx, dy) || 1;
          const active = (mode.gateDirection || 'south') === item.key;
          const labelPos = { x: midScreen.x + (dx / len) * 26, y: midScreen.y + (dy / len) * 26 };
          ctx.font = active ? 'bold 15px Microsoft YaHei, Arial' : '12px Microsoft YaHei, Arial';
          ctx.fillStyle = active ? '#ffd966' : 'rgba(230, 236, 245, 0.82)';
          ctx.fillText(active ? `【${item.label}】` : item.label, labelPos.x, labelPos.y);
        }
        ctx.textAlign = 'left';
      }
    }
    ctx.restore();
  }

  _drawGhostBuilding(ctx, camera, point, buildable, valid) {
    const host = this.host;
    const screen = camera.worldToScreen(point.x, point.y);
    if (!screen) return;
    const width = Math.max(24, Number(buildable?.width) || 96);
    const height = Math.max(24, Number(buildable?.height) || 96);
    ctx.strokeStyle = valid ? 'rgba(143, 214, 161, 0.95)' : 'rgba(232, 70, 58, 0.95)';
    ctx.fillStyle = valid ? 'rgba(143, 214, 161, 0.16)' : 'rgba(232, 70, 58, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(screen.x - width / 2, screen.y - height / 2, width, height, 6);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 6, 0, Math.PI * 2);
    ctx.stroke();
  }

  _drawRingDraft(ctx, camera, plan, { draft, vertices, selectedVertex, gateEdges, subtle }) {
    const host = this.host;
    const toScreen = point => camera.worldToScreen(point.x, point.y);
    const soft = subtle === true;
    // 段刻度线（连续视觉预览；选址 ghost 下弱化为辅助）
    ctx.lineWidth = soft ? 2.5 : 4;
    ctx.lineCap = 'round';
    for (const segment of plan.segments) {
      const [ax, ay] = [
        segment.x - Math.cos(segment.angle) * segment.length / 2,
        segment.y - Math.sin(segment.angle) * segment.length / 2
      ];
      const [bx, by] = [
        segment.x + Math.cos(segment.angle) * segment.length / 2,
        segment.y + Math.sin(segment.angle) * segment.length / 2
      ];
      const start = toScreen({ x: ax, y: ay });
      const end = toScreen({ x: bx, y: by });
      if (!start || !end) continue;
      ctx.strokeStyle = draft
        ? (soft ? 'rgba(201, 162, 39, 0.4)' : 'rgba(201, 162, 39, 0.75)')
        : 'rgba(240, 208, 128, 0.9)';
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
    for (const gate of plan.gates) {
      const screen = toScreen(gate);
      if (!screen) continue;
      ctx.strokeStyle = soft ? 'rgba(143, 199, 255, 0.85)' : 'rgba(143, 199, 255, 0.95)';
      ctx.lineWidth = soft ? 3.5 : 5;
      const half = gate.length / 2;
      const start = toScreen({ x: gate.x - Math.cos(gate.angle) * half, y: gate.y - Math.sin(gate.angle) * half });
      const end = toScreen({ x: gate.x + Math.cos(gate.angle) * half, y: gate.y + Math.sin(gate.angle) * half });
      if (start && end) {
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
      }
    }
    const vertexList = Array.isArray(vertices) ? vertices : [];
    for (const post of plan.vertexPosts) {
      const screen = toScreen(post);
      if (!screen) continue;
      ctx.fillStyle = soft ? 'rgba(240, 208, 128, 0.45)' : 'rgba(240, 208, 128, 0.9)';
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, soft ? 2.5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (draft !== true) {
      for (const [index, entry] of vertexList.entries()) {
        const screen = toScreen({ x: entry[0], y: entry[1] });
        if (!screen) continue;
        const selected = index === selectedVertex;
        ctx.fillStyle = selected ? 'rgba(240, 210, 122, 1)' : 'rgba(143, 214, 161, 0.9)';
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, selected ? 7 : 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(10, 16, 30, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }
}
