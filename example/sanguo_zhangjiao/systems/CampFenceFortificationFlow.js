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

import { buildRingVertices, planRingSegments, pickVertex, pickEdge, moveVertex, addVertexOnEdge, removeVertex, segmentColliderPolygon, defaultGateEdges, validateVertices, resolveCampFenceNavigationRoute, MIN_VERTEX_SPACING } from './CampFenceRing.js';
import { DEFAULT_FENCE_GATE_LIMIT, resolveRingTemplateVertices, resolveRingTemplateGates, resolveFencePresetGateVisual, mergeFenceStyles } from '../../../src/core/blueprint/BlueprintFenceGeometry.js';

export const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));
/** SC1 式寻路分片预算：每帧最多新算几条栅栏绕行路线（缓存命中不耗预算）。 */
export const FENCE_NAV_ROUTE_BUDGET_PER_FRAME = 2;

/**
 * CampFenceFortificationFlow - 营地栅栏与城门防御工事子模块（B3-13 从 CampFoundationFlow 抽出）。
 *
 * 覆盖：栅栏样式与蓝图形状/默认门边/初始圈解析、初始营地成圈铺设、蓝图栅栏默认铺设、
 * 栅栏实体生成/清理与碰撞体注册/同步/寻路绕行缓存、城门开关（碰撞与状态同步）与主门位置、
 * 栅栏调整交互（左键加节点/右键删点）、围栏草稿顶点与面板快照、破口几何与分段修复/破口修复、损毁防御处理。
 * 状态字段（_fenceEntities、_fenceStylesCache、_fenceNavCache 等）全部保留在宿主 CampFoundationFlow：
 * 本类通过注入的 `host` 引用读写宿主字段并调回宿主既有方法，原类保留同名薄委托以兼容全部外部与内部调用。
 */
export class CampFenceFortificationFlow {
  /** @param {CampFoundationFlow} host 营地基础 Flow 宿主 */
  constructor(host) {
    this.host = host;
  }

  /**
   * 程序化栅栏（2026-12-11 D4-A）：扎营落成按选址外形/半径一次成圈（不扣材料——
   * 扎营是剧情演出而非玩家营建），wood 材质、默认南门；营心=site.world（选址）
   * → getCampCenter 回退链（读档补圈落回 authored 锚）。幂等：fence.built 后跳过。
   * walls 事实随栅栏提交（固定营栅 placement 已废弃，流式不会再刷 20 段）。
   */
  _buildCampSiteFence() {
    const host = this.host;
    const fence = host._campState()?.fence;
    if (fence?.built === true) return { ok: true, idempotent: true };
    const site = host._campState()?.site || null;
    const center = (site?.world && Number.isFinite(site.world.x) && Number.isFinite(site.world.y))
      ? { x: site.world.x, y: site.world.y }
      : host.getCampCenter();
    const radius = Math.max(140, Math.min(host.campRadius, Number(site?.radius) || 660));
    const level = Math.max(1, host.getCampLevel());
    const shapeId = host._resolveLegacySiteShapeId(level, site);
    const shape = host._resolveBlueprintFenceShape(level, shapeId);
    const styleKey = host._resolveBlueprintFenceStyleKey(level, shape);
    if (!styleKey) return { ok: false, code: 'fenceStyleUnavailable' };
    let ring;
    // 选址已产出最终环顶点（贴合地形/预览=落成）：直接消费，不在建圈时二次计算；
    // 旧档/无 vertices 的 site 走蓝图营型模板展开路径。
    const persistedVertices = Array.isArray(site?.vertices) ? site.vertices : null;
    if (persistedVertices && persistedVertices.length >= 3 && validateVertices(persistedVertices) === null) {
      const gateLimit = Math.max(1, Number(host.fenceConfig?.gateLimit) || DEFAULT_FENCE_GATE_LIMIT);
      const rawGates = Array.isArray(site?.gates) ? site.gates : [];
      const gates = rawGates
        .map(Number)
        .filter((edge, index) => Number.isInteger(edge) && edge >= 0 && edge < persistedVertices.length && rawGates.indexOf(edge) === index)
        .slice(0, gateLimit);
      ring = {
        ok: true,
        vertices: persistedVertices.map(entry => [Number(entry[0]), Number(entry[1])]),
        gates: gates.length > 0
          ? gates
          : host._defaultGateEdges(
            persistedVertices,
            Math.max(1, Number(shape?.gateCount || host._getBlueprintFenceDefaults(level)?.gateCount || 1))
          )
      };
    } else {
      ring = host._resolveInitialRing(level, { shapeId, center, radius });
    }
    if (!ring.ok) {
      console.error('[CampFoundationFlow] 蓝图营型无法展开为合法栅栏环', { level, center, radius, shapeId });
      host.scene._showScreenTip?.(
        ring.error || '蓝图营型环模板无效（顶点过少或间距过近），栅栏未生成——请检查蓝图 fenceDefaults.shapes。',
        { title: '栅栏模板错误' }
      );
      return { ok: false, code: ring.code, error: ring.error };
    }
    const vertices = ring.vertices;
    const fenceState = {
      built: true,
      style: styleKey,
      preset: shape?.preset || shapeId || null,
      vertices: vertices.map(entry => [entry[0], entry[1]]),
      gates: ring.gates
    };
    host._clearFenceEntities();
    host._spawnFenceEntities(fenceState);
    host._setCampState({ fence: cloneData(fenceState) });
    host._notifyFenceUpdated();
    void host._submitFact('story.s02.camp.walls').catch(error => {
      console.warn('[CampFoundationFlow] walls 事实提交失败', error?.message || error);
    });
    void host._requestCheckpoint('checkpoint.camp.fenceBuilt').catch(error => {
      console.warn('[CampFoundationFlow] 程序化栅栏检查点失败', error);
    });
    host.scene._showScreenTip?.(
      `营栅成圈：${host._fenceEntityCount()} 段栅栏与营门已经立起（圈上留有营门）。`,
      { title: '扎营' }
    );
    return { ok: true, center, shapeId, radius };
  }

  /**
   * 解析当前生效的栅栏材质表（编辑器预览/内容库/运行时同源，2026-12-25 栅栏材质资产化）：
   * 内置 DEFAULT_FENCE_STYLES ← 工程内容库 `library.fenceStyles`（换美术/尺寸/血量只改内容库）
   * ← 本流 fenceConfig.styles（场景数值覆盖：costs 等）。内容库/配置引用变化时重建缓存。
   */
  _resolveFenceStyles() {
    const host = this.host;
    const libraryStyles = host.scene.gameLoader?.project?.library?.fenceStyles || null;
    const runtimeStyles = host.fenceConfig?.styles || null;
    if (host._fenceStylesCache
      && host._fenceStylesLibraryRef === libraryStyles
      && host._fenceStylesConfigRef === runtimeStyles) {
      return host._fenceStylesCache;
    }
    host._fenceStylesLibraryRef = libraryStyles;
    host._fenceStylesConfigRef = runtimeStyles;
    host._fenceStylesCache = mergeFenceStyles(libraryStyles, runtimeStyles);
    return host._fenceStylesCache;
  }

  _fenceSnapshot(campState) {
    const host = this.host;
    const config = host.fenceConfig;
    if (!config) return null;
    const built = campState.fence?.built === true;
    const adjusting = host.buildMode?.kind === 'fence-adjust';
    const inventory = host.scene.playerEntity?.getComponent?.('inventory');
    const styles = Object.entries(host._resolveFenceStyles()).map(([key, style]) => {
      const costs = Array.isArray(style.costs) ? style.costs.map(entry => ({
        itemId: entry.itemId,
        quantity: entry.quantity,
        owned: Math.max(0, Math.floor(Number(inventory?.getItemCount?.(entry.itemId)) || 0))
      })) : [];
      const missing = costs.some(entry => entry.owned < entry.quantity);
      return { key, name: style.name, costs, missing };
    });
    const placing = host.buildMode?.kind === 'fence-place';
    const vertices = built ? (campState.fence.vertices || []) : host._fenceDraftVertices();
    return {
      styles,
      shape: host.buildMode?.kind === 'fence-place' ? host.buildMode.shape : 'circle',
      radius: host.buildMode?.kind === 'fence-place' ? host.buildMode.radius : Number(config.defaultRadius) || 220,
      built,
      placing,
      adjusting,
      gateCount: Array.isArray(campState.fence?.gates) ? campState.fence.gates.length : 0,
      gateLimit: Math.max(1, Number(config.gateLimit) || 2),
      vertexCount: vertices.length,
      selectedVertex: adjusting ? host.buildMode.selectedVertex : -1,
      hint: adjusting
        ? '左键点顶点选中→再点空地移动；点边上加点；点门位边切换营门；点空白取消选中。'
        : (placing ? '预览环随营地中心确定，左键世界确认开工，面板「取消」退出。' : null)
    };
  }

  /** 当前等级蓝图的营型列表（fenceDefaults.shapes，规范化后）。 */
  _getBlueprintFenceShapes(level = null) {
    const host = this.host;
    const defaults = host._getBlueprintFenceDefaults(level != null ? level : Math.max(1, host.getCampLevel()));
    const shapes = Array.isArray(defaults?.shapes) ? defaults.shapes : [];
    return shapes.filter(shape => (
      shape && typeof shape.id === 'string' && shape.id
      && shape.ringTemplate && typeof shape.ringTemplate === 'object'
    ));
  }

  /** 按 id 查找蓝图营型；显式指定 id 找不到返回 null（由调用方显式报错，不静默换形状）。 */
  _resolveBlueprintFenceShape(level, shapeId) {
    const host = this.host;
    const shapes = host._getBlueprintFenceShapes(level);
    if (shapes.length === 0) return null;
    if (shapeId) return shapes.find(shape => shape.id === shapeId) || null;
    return shapes[0];
  }

  /** 蓝图 fenceDefaults.style（或营型覆盖 style）解析为可用栅栏材质键。 */
  _resolveBlueprintFenceStyleKey(level = 1, shape = null) {
    const host = this.host;
    const fenceDefaults = host._getBlueprintFenceDefaults(level);
    const candidate = shape?.style || fenceDefaults?.style;
    const styles = host._resolveFenceStyles();
    const preferredStyle = candidate && styles?.[candidate] ? candidate : null;
    return preferredStyle || (styles?.wood ? 'wood' : Object.keys(styles || {})[0]);
  }

  /** 成圈模式草稿顶点（ghost 预览用；未在成圈模式时返回 null）。 */
  _fenceDraftVertices() {
    const host = this.host;
    if (host.buildMode?.kind !== 'fence-place') return [];
    return buildRingVertices({
      shape: host.buildMode.shape,
      center: host.getCampCenter(),
      radius: host.buildMode.radius
    });
  }

  /** 取当前等级蓝图的默认栅栏/营门配置（缺省 null）。 */
  _getBlueprintFenceDefaults(level = 1) {
    const host = this.host;
    const blueprint = host.getCampBlueprint(Math.max(1, Math.floor(Number(level) || 1)));
    const defaults = blueprint?.fenceDefaults;
    return defaults && typeof defaults === 'object' ? defaults : null;
  }

  /** 成圈默认门位边（框架内核 BlueprintFenceGeometry，南门基准）：朝向既有营门/入口方向。 */
  _defaultGateEdge(vertices) {
    const host = this.host;
    return defaultGateEdges(vertices, 1)[0];
  }

  /** 多营门默认门位：南门为基准，按边数均匀分布（受 fenceConfig.gateLimit 限制）。 */
  _defaultGateEdges(vertices, count = 1) {
    const host = this.host;
    return defaultGateEdges(vertices, count, { gateLimit: Math.max(1, Number(host.fenceConfig?.gateLimit) || 2) });
  }

  _notifyFenceUpdated() {
    const host = this.host;
    try {
      host._onFenceUpdated?.();
    } catch (error) {
      console.warn('[CampFoundationFlow] onFenceUpdated 回调失败', error);
    }
  }

  /**
   * 初次成圈环解析（旧档无选址最终顶点 / 关闭贴合地形回退路径）：
   * 按蓝图 `fenceDefaults.shapes` 中选中营型的 ringTemplate 等比展开顶点与门位；
   * 营型缺失或展开非法显式返回 fenceTemplateInvalid（不静默换形状掩盖配置错误）。
   */
  _resolveInitialRing(level, { shapeId = null, center, radius } = {}) {
    const host = this.host;
    const defaults = host._getBlueprintFenceDefaults(level);
    const gateLimit = Math.max(1, Number(host.fenceConfig?.gateLimit) || DEFAULT_FENCE_GATE_LIMIT);
    const shape = host._resolveBlueprintFenceShape(level, shapeId || host._resolveLegacySiteShapeId(level, null));
    const ringTemplate = shape?.ringTemplate && typeof shape.ringTemplate === 'object' ? shape.ringTemplate : null;
    if (!ringTemplate) {
      return { ok: false, code: 'fenceTemplateInvalid', error: '蓝图没有可用的营型环模板（fenceDefaults.shapes）' };
    }
    const vertices = resolveRingTemplateVertices(ringTemplate, { center, radius });
    if (!vertices || validateVertices(vertices) !== null) {
      return { ok: false, code: 'fenceTemplateInvalid', error: '营型环模板展开后顶点不足或间距小于 MIN_VERTEX_SPACING' };
    }
    const templateGates = resolveRingTemplateGates(ringTemplate, vertices.length, { gateLimit });
    const gateCount = Math.max(1, Number(shape.gateCount || defaults?.gateCount || 1));
    const gates = templateGates.length > 0 ? templateGates : host._defaultGateEdges(vertices, gateCount);
    return { ok: true, vertices, gates };
  }

  /**
   * 主营门世界坐标（营地「即刻启程」交互与距离判定唯一口径）：
   * 由 fence.vertices + fence.gates 边中点直接计算（不依赖实体是否已生成），排除 breaches 中
   * 已破口的营门（全破时退回全部营门），取最靠南（y 最大）的一处。未建成/无有效门返回 null。
   */
  getPrimaryGateWorldPosition() {
    const host = this.host;
    const fence = host._campState()?.fence;
    const vertices = Array.isArray(fence?.vertices) ? fence.vertices : null;
    if (!fence || !vertices || vertices.length < 3 || !Array.isArray(fence.gates) || fence.gates.length === 0) {
      return null;
    }
    const breaches = new Set(Array.isArray(fence.breaches) ? fence.breaches : []);
    const candidates = [];
    for (const raw of fence.gates) {
      const edgeIndex = Number(raw);
      if (!Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= vertices.length) continue;
      const a = vertices[edgeIndex];
      const b = vertices[(edgeIndex + 1) % vertices.length];
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      const x = (Number(a[0]) + Number(b[0])) / 2;
      const y = (Number(a[1]) + Number(b[1])) / 2;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      candidates.push({ edgeIndex, x, y, breached: breaches.has(`camp-fence-gate-e${edgeIndex}`) });
    }
    if (candidates.length === 0) return null;
    const intact = candidates.filter(entry => !entry.breached);
    const pool = intact.length > 0 ? intact : candidates;
    const primary = pool.reduce((best, entry) => (entry.y > best.y ? entry : best), pool[0]);
    return { x: primary.x, y: primary.y, edgeIndex: primary.edgeIndex };
  }

  /** 升级后按蓝图默认栅栏材质切换外观（保留玩家调整过的顶点与门位，不重围栅栏圈）。 */
  _applyBlueprintFenceDefaults(level = 1) {
    const host = this.host;
    const fence = host._campState()?.fence;
    if (!fence || fence.built !== true) return { ok: false, skipped: true };
    const defaults = host._getBlueprintFenceDefaults(level);
    const styleKey = defaults?.style;
    if (!styleKey || !host._resolveFenceStyles()?.[styleKey] || fence.style === styleKey) {
      return { ok: true, changed: false };
    }
    const nextFence = { ...fence, style: styleKey };
    host._clearFenceEntities();
    host._spawnFenceEntities(nextFence);
    host._setCampState({ fence: cloneData(nextFence) });
    host._notifyFenceUpdated();
    return { ok: true, changed: true, style: styleKey };
  }

  /** 成圈确认（栅栏环一次成圈，不走 ConstructionSystem——材料直接扣，段即时立起）。 */
  _buildFenceRing(styleKey, shape, radius) {
    const host = this.host;
    const scene = host.scene;
    const style = host._resolveFenceStyles()?.[styleKey];
    if (!style) return { ok: false, code: 'styleUnknown' };
    const vertices = buildRingVertices({ shape, center: host.getCampCenter(), radius });
    const gates = [host._defaultGateEdge(vertices)];
    const chargeResult = host._chargeMaterials(style.costs, 'build');
    if (chargeResult?.ok !== true) {
      scene._showScreenTip?.(
        `材料不足：缺少 ${chargeResult?.itemId || '材料'} × ${chargeResult?.missing || chargeResult?.quantity || '?'}。栅栏未开工。`,
        { title: '前置不足' }
      );
      return { ok: true, status: 'blocked', code: 'materialsRequired' };
    }
    const fenceState = {
      built: true,
      style: styleKey,
      preset: shape,
      vertices: vertices.map(entry => [entry[0], entry[1]]),
      gates
    };
    host._clearFenceEntities();
    host._spawnFenceEntities(fenceState);
    host._setCampState({
      fence: cloneData(fenceState),
      lastCheckpointId: 'checkpoint.camp.fenceBuilt'
    });
    host._notifyFenceUpdated();
    scene._showScreenTip?.(
      `${style.name}成圈：${host._fenceEntityCount()} 段栅栏与营门已经立起（圈上留有营门）。`,
      { title: '栅栏成圈' }
    );
    void host._requestCheckpoint('checkpoint.camp.fenceBuilt').catch(error => {
      console.warn('[CampFoundationFlow] 栅栏成圈检查点失败', error);
    });
    return { ok: true };
  }

  /** 栅栏修复成本：配置优先（S02ArmyRescueFlow.fence.repairCosts），缺省兜底含铜钱+木材。 */
  _fenceRepairCosts(kind) {
    const host = this.host;
    const configured = host.fenceConfig?.repairCosts?.[kind];
    if (Array.isArray(configured) && configured.length > 0) return configured;
    return kind === 'destroyed'
      ? [{ itemId: 'resource.wood', quantity: 6 }, { itemId: 'currency.copper', quantity: 30 }]
      : [{ itemId: 'resource.wood', quantity: 2 }, { itemId: 'currency.copper', quantity: 10 }];
  }

  /** 修复成本短标签（交互提示与缺料提示共用）：木×2·铜钱×10。 */
  _fenceRepairCostLabel(costs) {
    const host = this.host;
    const labels = { 'resource.wood': '木', 'resource.iron': '铁', 'currency.copper': '铜钱' };
    return (Array.isArray(costs) ? costs : [])
      .map(entry => `${labels[entry.itemId] || entry.itemId}×${Math.max(0, Math.floor(Number(entry.quantity) || 0))}`)
      .join('·');
  }

  /** 战后才可修复栅栏：夜袭/战斗进行中不提供修理交互，避免边打边无限补墙。 */
  _canRepairFence() {
    const host = this.host;
    if (host._isWarTime() === true) return false;
    return host.scene.combatSystem?.isInCombat?.() !== true;
  }

  /** 栅栏调整确认：校验草稿顶点 → 重建段实体与碰撞 → storyState → 检查点。 */
  _applyFenceAdjustment() {
    const host = this.host;
    const scene = host.scene;
    const mode = host.buildMode;
    if (mode?.kind !== 'fence-adjust') return { ok: false, code: 'notAdjusting' };
    const fenceState = {
      built: true,
      style: mode.styleKey,
      preset: mode.preset || null,
      vertices: mode.vertices.map(entry => [entry[0], entry[1]]),
      gates: [...(mode.gateEdges || [])]
    };
    host._clearFenceEntities();
    host._spawnFenceEntities(fenceState);
    host._setCampState({
      fence: cloneData(fenceState),
      lastCheckpointId: 'checkpoint.camp.fenceAdjusted'
    });
    host._notifyFenceUpdated();
    scene._showScreenTip?.('栅栏布局已调整并立起。', { title: '栅栏调整' });
    void host._requestCheckpoint('checkpoint.camp.fenceAdjusted').catch(error => {
      console.warn('[CampFoundationFlow] 栅栏调整检查点失败', error);
    });
    return { ok: true };
  }

  /** 调整模式世界左键：顶点拾取/选中移动/边上加点/门位切换。 */
  _handleFenceAdjustClick(worldX, worldY) {
    const host = this.host;
    const mode = host.buildMode;
    if (mode?.kind !== 'fence-adjust') return;
    const vertices = mode.vertices;
    const tolerance = 22;
    const vertexIndex = pickVertex(vertices, worldX, worldY, tolerance);
    if (vertexIndex >= 0) {
      // 选中顶点：已选中再次点中同一点视为取消选中
      mode.selectedVertex = mode.selectedVertex === vertexIndex ? -1 : vertexIndex;
      return;
    }
    if (mode.selectedVertex >= 0) {
      // 已有选中顶点：移动到点击处（非法位置保持选中，便于重试）
      const moved = moveVertex(vertices, mode.selectedVertex, worldX, worldY);
      if (moved) {
        mode.vertices = moved;
        mode.selectedVertex = -1;
        host.scene._showScreenTip?.('顶点已移动，栅栏将沿新折线重排。', { title: '栅栏调整' });
      } else {
        host.scene._showScreenTip?.('该位置会使栅栏段过短或重叠，换个更远的位置。', { title: '位置无效' });
      }
      return;
    }
    const edgeIndex = pickEdge(vertices, worldX, worldY, 16);
    if (edgeIndex < 0) return;
    // 边操作：距边中点近的点击切门位，靠近端点的点击加点
    const [ax, ay] = vertices[edgeIndex];
    const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
    const midX = (ax + bx) / 2;
    const midY = (ay + by) / 2;
    const gateLimit = Math.max(1, Number(host.fenceConfig?.gateLimit) || 2);
    if (Math.hypot(worldX - midX, worldY - midY) <= MIN_VERTEX_SPACING) {
      const gates = new Set(mode.gateEdges || []);
      if (gates.has(edgeIndex)) gates.delete(edgeIndex);
      else if (gates.size >= gateLimit) {
        host.scene._showScreenTip?.(`每环最多 ${gateLimit} 处营门。`, { title: '栅栏调整' });
        return;
      } else gates.add(edgeIndex);
      mode.gateEdges = [...gates];
      host.scene._showScreenTip?.(gates.has(edgeIndex) ? '该边已设为营门位。' : '该边已恢复为栅栏段。', {
        title: '栅栏调整'
      });
      return;
    }
    const added = addVertexOnEdge(vertices, edgeIndex, worldX, worldY);
    if (added) {
      mode.vertices = added;
      host.scene._showScreenTip?.('已在边上加入新顶点（自由多边形）。', { title: '栅栏调整' });
    }
  }

  /** 调整模式世界右键：删除选中顶点（自由多边形剪枝）。 */
  _handleFenceAdjustRightClick() {
    const host = this.host;
    const mode = host.buildMode;
    if (mode?.kind !== 'fence-adjust' || mode.selectedVertex < 0) return;
    const remaining = removeVertex(mode.vertices, mode.selectedVertex);
    if (remaining) {
      mode.vertices = remaining;
      mode.selectedVertex = -1;
      host.scene._showScreenTip?.('顶点已删除，环仍闭合。', { title: '栅栏调整' });
    } else {
      host.scene._showScreenTip?.('至少保留三个顶点，无法继续删除。', { title: '栅栏调整' });
    }
  }

  /** 栅栏段/营门实体与动态碰撞（外观连续：段按边方向旋转绘制，端点落在折线上）。 */
  _spawnFenceEntities(fenceState, { breaches = [], gateOpen = [] } = {}) {
    const host = this.host;
    const scene = host.scene;
    const style = host._resolveFenceStyles()?.[fenceState?.style];
    if (!style) return;
    const gateVisual = resolveFencePresetGateVisual(fenceState?.preset);
    const plan = planRingSegments({
      vertices: fenceState.vertices || [],
      segmentLength: style.segmentLength,
      gateEdges: fenceState.gates || [],
      gateLength: style.segmentLength * gateVisual.gateLengthFactor
    });
    if (plan.error) {
      console.warn('[CampFoundationFlow] 栅栏环规划失败', plan.error);
      return;
    }
    const sceneId = scene.currentSceneId;
    // 缺口/开门态由调用方显式传入：成圈/调整为全新环（无缺口、门全关），
    // 读档对账传 storyState 记录（缺口不重建、开门态还原）
    const breachSet = new Set(Array.isArray(breaches) ? breaches : []);
    const openSet = new Set(Array.isArray(gateOpen) ? gateOpen : []);
    for (const segment of plan.segments) {
      const segId = `camp-fence-seg-e${segment.edgeIndex}-p${segment.pieceIndex}`;
      if (breachSet.has(segId)) continue;
      host._spawnFenceSegmentEntity(segId, segment, style, 'wall');
    }
    for (const gate of plan.gates) {
      const segId = `camp-fence-gate-e${gate.edgeIndex}`;
      if (breachSet.has(segId)) continue;
      const entity = host._spawnFenceSegmentEntity(segId, gate, style, 'gate', gateVisual);
      if (entity && openSet.has(segId)) host._setGateOpen(entity, segId, true);
    }
    // 角柱件暂不生成（无专属小图，段端点搭接已视觉连续）；plan.vertexPosts 保留供后续补图使用
    void sceneId;
  }

  _fenceEntityCount() {
    const host = this.host;
    return host._fenceEntities.length;
  }

  _spawnFenceSegmentEntity(id, segment, style, pieceKind, gateVisual = null) {
    const host = this.host;
    const scene = host.scene;
    const gateHeightScale = pieceKind === 'gate'
      ? Math.max(0.5, Number(gateVisual?.gateHeightScale) || 1)
      : 1;
    // 门两态贴图（材质 gateImageId/gateOpenImageId，内容库 fenceStyles 可编辑）：
    // 关门态优先级：材质 gateImageId（城墙材质=城门门洞）→ 营地栅栏配置 gateImageId → 材质段贴图；
    // 开门态：材质 gateOpenImageId → 营地栅栏配置 gateOpenImageId（缺省时 _setGateOpen 回退旋门表意）。
    const gateClosedImageId = style.gateImageId || host.fenceConfig?.gateImageId || style.imageId;
    const gateOpenImageId = style.gateOpenImageId || host.fenceConfig?.gateOpenImageId || '';
    const entity = scene.entityFactory?.createBuilding?.({
      id,
      name: pieceKind === 'gate' ? '营门' : style.name,
      buildingType: pieceKind === 'gate' ? 'gate' : 'wall',
      position: { x: segment.x, y: segment.y },
      maxHp: style.maxHp,
      team: 'friendly',
      colliderRadius: 0,
      imageId: pieceKind === 'gate' ? gateClosedImageId : style.imageId,
      // 2.5D 栅栏视觉衔接：栅栏图非透明内容只占约 0.89 宽，按段长×1.15 绘制让相邻段
      // 边缘轻叠、环上不露缝（碰撞多边形仍按段长，不受视觉展宽影响）。
      width: Math.max(24, Math.round(segment.length * (pieceKind === 'gate' ? 1 : 1.15))),
      height: pieceKind === 'gate' ? Math.max(48, Math.round(style.height * 1.1 * gateHeightScale)) : style.height
    });
    if (!entity) return null;
    const transform = entity.getComponent?.('transform');
    transform?.setRotation?.(segment.angle);
    // 2.5D 地面贴合：底边沿环切线倾斜、立面保持竖直（EntityRenderer2D groundAlign 剪切，
    // 整图旋转会让侧向栅栏躺倒）；rotation 仍保存方向角供拾取/工具共用。
    if (transform) transform.groundAlign = true;
    entity.tags = ['campFence', 'friendly'];
    // M3 防御工事标记：敌方索敌目标池（FactionRules.campDefense 规则）+ 营门加权破口
    entity.campDefense = true;
    if (pieceKind === 'gate') {
      entity.campGate = true;
      entity.campGateClosedImageId = gateClosedImageId;
      entity.campGateOpenImageId = gateOpenImageId;
      // 开门贴图预热：E 键开门直接切图，不停留贴图懒加载空帧（AssetManager 按 Manifest 按需加载）
      if (gateOpenImageId && gateOpenImageId !== gateClosedImageId) {
        scene.assetManager?.getImage?.(gateOpenImageId);
      }
      // 营门与城门楼同脚底 y 时门楼应压住门洞（编辑器同口径：同 y 栅栏先画、对象后画）：
      // 门件排序基线微提前，让同点位的门楼/建筑实体后绘制盖在门洞之上。
      entity.sortYOffset = -0.5;
    }
    scene.entityStore?.add?.(entity);
    // 阻挡：terrain 动态碰撞多边形（与 placement 碰撞同通道；jumpBlock 拦跳跃翻越）。
    // 段多边形是世界坐标（site.world 起算）；注册统一走 _applyFenceCollider（按目标地形
    // worldOffset 转局部再投影一次）。地形未就绪或流式切块重建后，update 的 _syncFenceColliders
    // 会自动整环补注册——避免一次注册失败后整环永久无碰撞（小兵穿栅栏）。
    const points = segmentColliderPolygon(segment, style.thickness || 10);
    const entry = {
      entity,
      colliderId: id,
      segId: id,
      colliderWorldPoints: points,
      colliderEnabled: true,
      segmentCenter: { x: segment.x, y: segment.y },
      segmentAngle: segment.angle
    };
    host._fenceEntities.push(entry);
    host._fenceNavCache = null;
    if (host._applyFenceCollider(entry, true)) {
      host._fenceColliderTerrain = host._resolveFenceTerrain();
    } else {
      host._fenceColliderTerrain = null;
    }
    return entity;
  }

  /** 解析当前可用地形实例（优先当前场景块，否则首个已加载地形——碰撞解算对全部已加载地形生效）。 */
  _resolveFenceTerrain() {
    const host = this.host;
    const scene = host.scene;
    const terrains = scene._terrains?.length ? scene._terrains : (scene.terrain ? [scene.terrain] : []);
    if (terrains.length === 0) return null;
    return terrains.find(candidate => !scene.currentSceneId || candidate?._editorSceneId === scene.currentSceneId)
      || terrains[0] || null;
  }

  /** 注册/摘除单段栅栏或营门的动态碰撞（世界坐标 → 目标地形局部坐标；返回是否成功）。 */
  _applyFenceCollider(entry, enabled = true) {
    const host = this.host;
    if (!entry?.colliderId || !Array.isArray(entry.colliderWorldPoints)) return false;
    const scene = host.scene;
    const terrain = host._resolveFenceTerrain();
    if (!terrain) return false;
    const offsetX = Number(terrain.worldOffset?.x) || 0;
    const offsetY = Number(terrain.worldOffset?.y) || 0;
    const localPoints = entry.colliderWorldPoints.map(([x, y]) => [x - offsetX, y - offsetY]);
    try {
      return scene._terrainBinding?.setDynamicCollider?.({
        id: entry.colliderId,
        terrain,
        sceneId: terrain._editorSceneId || scene.currentSceneId,
        mode: 'block',
        jumpBlock: true,
        enabled,
        shape: { id: entry.colliderId, type: 'shape', shapeType: 'polygon', jumpBlock: true, points: localPoints }
      }) === true;
    } catch (error) {
      console.warn('[CampFoundationFlow] 栅栏碰撞注册失败', entry.colliderId, error);
      return false;
    }
  }

  /** 整环碰撞补注册（首次注册失败 / 流式切块重建 / 地形实例替换后恢复）。 */
  _registerAllFenceColliders() {
    const host = this.host;
    const terrain = host._resolveFenceTerrain();
    if (!terrain) return false;
    let allOk = true;
    for (const entry of host._fenceEntities) {
      if (host._applyFenceCollider(entry, entry.colliderEnabled !== false) !== true) allOk = false;
    }
    host._fenceColliderTerrain = allOk ? terrain : null;
    return allOk;
  }

  /** 每帧轻量校验：栅栏碰撞体是否仍挂在当前地形（地形重建/失效则整环补注册）。 */
  _syncFenceColliders() {
    const host = this.host;
    if (host._fenceEntities.length === 0) { host._fenceColliderTerrain = null; return; }
    const terrain = host._resolveFenceTerrain();
    if (!terrain) return;
    let needsSync = host._fenceColliderTerrain !== terrain;
    if (!needsSync) {
      const probe = host._fenceEntities.find(entry => entry.colliderEnabled !== false);
      if (probe) {
        const marker = `dynamic:${probe.colliderId}`;
        const shapes = terrain._collisionShapes || [];
        needsSync = !shapes.some(shape => shape?.__dynamicColliderId === marker);
      }
    }
    if (needsSync) host._registerAllFenceColliders();
  }

  /** 清空栅栏段/角柱实体并注销动态碰撞（重建/拆环前置）。 */
  _clearFenceEntities() {
    const host = this.host;
    const scene = host.scene;
    for (const entry of host._fenceEntities) {
      const { entity, colliderId } = entry;
      if (colliderId) host._applyFenceCollider(entry, false);
      if (entity) {
        scene.entityStore?.remove?.(entity);
        try { entity?.destroy?.(); } catch (error) { /* best-effort lifecycle cleanup */ }
      }
    }
    host._fenceEntities = [];
    host._fenceColliderTerrain = null;
    host._fenceNavCache = null;
  }

  /**
   * 摧毁工事推进（update 每帧扫描）：栅栏段/营门毁 → 碰撞摘除（防线缺口）+ 缺口记账；
   * 营地建筑毁 → 箭塔停射/弹员、玩家下塔、结构耐久镜像归零、实体退场。变更即检查点。
   */
  _processDestroyedDefenses() {
    const host = this.host;
    const scene = host.scene;
    const fenceState = host._campState()?.fence;
    let fenceChanged = false;
    if (fenceState?.built === true) {
      const breachIds = new Set(Array.isArray(fenceState.breaches) ? fenceState.breaches : []);
      for (const entry of [...host._fenceEntities]) {
        const building = entry.entity?.getComponent?.('building');
        if (building?.destroyed !== true) continue;
        // 缺口：摘除动态碰撞（敌我可通行）+ 实体退场 + 缺口记账（E 修补可重建）
        entry.colliderEnabled = false;
        host._fenceNavCache = null;
        host._applyFenceCollider(entry, false);
        scene.entityStore?.remove?.(entry.entity);
        try { entry.entity?.destroy?.(); } catch (error) { /* best-effort lifecycle cleanup */ }
        host._fenceEntities = host._fenceEntities.filter(item => item !== entry);
        breachIds.add(entry.segId);
        fenceChanged = true;
      }
      if (fenceChanged) {
        host._setCampState({ fence: { ...cloneData(fenceState), breaches: [...breachIds] } });
        scene._showScreenTip?.('工事被破坏，防线上出现缺口！', { title: '防线告急' });
      }
    }
    let buildingsChanged = false;
    for (const [siteId, entity] of [...host._campBuildingEntities]) {
      const building = entity?.getComponent?.('building');
      if (building?.destroyed !== true) continue;
      host._destroyCampBuilding(siteId, entity);
      buildingsChanged = true;
    }
    if (fenceChanged || buildingsChanged) {
      void host._requestCheckpoint('checkpoint.camp.defenseDestroyed').catch(error => {
        console.warn('[CampFoundationFlow] 工事损毁检查点失败', error);
      });
    }
  }

  /** 开门态集合（storyState.fence.gateOpen 的 Set 投影）。 */
  _gateOpenSet() {
    const host = this.host;
    const fenceState = host._campState()?.fence;
    return new Set(Array.isArray(fenceState?.gateOpen) ? fenceState.gateOpen : []);
  }

  /**
   * 营门开/关：开门=关闭碰撞 + 切换开门贴图（材质 gateImageId ↔ gateOpenImageId），关门还原关门贴图；
   * 无独立开门贴图（缺省/与关门图相同）时保留旋门+半透明表意兜底。
   */
  _setGateOpen(entity, segId, open) {
    const host = this.host;
    const scene = host.scene;
    const transform = entity?.getComponent?.('transform');
    const sprite = entity?.getComponent?.('sprite');
    const closedImageId = typeof entity?.campGateClosedImageId === 'string' ? entity.campGateClosedImageId : '';
    const openImageId = typeof entity?.campGateOpenImageId === 'string' ? entity.campGateOpenImageId : '';
    const hasOpenImage = Boolean(sprite && closedImageId && openImageId && openImageId !== closedImageId);
    if (hasOpenImage) {
      const targetImageId = open === true ? openImageId : closedImageId;
      if (sprite.spriteSheet !== targetImageId) sprite.spriteSheet = targetImageId;
      sprite.alpha = 1;
      // 若此前走过旋门兜底，还原方向角并清掉兜底标记
      if (Number.isFinite(entity._campGateClosedRotation)) {
        transform?.setRotation?.(entity._campGateClosedRotation);
        delete entity._campGateClosedRotation;
      }
    } else if (transform) {
      if (open === true) {
        if (!Number.isFinite(entity._campGateClosedRotation)) {
          entity._campGateClosedRotation = transform.rotation;
        }
        transform.setRotation(entity._campGateClosedRotation + Math.PI * 0.39);
        if (sprite) sprite.alpha = 0.75;
      } else if (Number.isFinite(entity._campGateClosedRotation)) {
        transform.setRotation(entity._campGateClosedRotation);
        delete entity._campGateClosedRotation;
        if (sprite) sprite.alpha = 1;
      }
    }
    // 营门碰撞随开门/关门切换：关门必须重新带回完整多边形形状（只传 enabled:true 无 shape 不会恢复碰撞）
    host._fenceNavCache = null;
    const entry = host._fenceEntities.find(item => item.entity === entity || item.segId === segId);
    if (entry) {
      entry.colliderEnabled = open !== true;
      if (host._applyFenceCollider(entry, open !== true) !== true) host._fenceColliderTerrain = null;
    } else {
      try {
        scene._terrainBinding?.setDynamicCollider?.({
          sceneId: scene.currentSceneId, id: segId, enabled: open !== true
        });
      } catch (error) { /* best-effort collider toggle */ }
    }
  }

  /** 选中营门右键菜单入口：把指定门实体设为目标开/关态（幂等；提示与检查点同 E 键交互）。 */
  setCampGateOpen(entity, open) {
    const host = this.host;
    const fenceState = host._campState()?.fence;
    if (fenceState?.built !== true) return { ok: false, code: 'fenceNotBuilt' };
    const entry = host._findFenceEntryByEntity(entity);
    if (!entry?.entity || entry.entity.campGate !== true) return { ok: false, code: 'gateNotFound' };
    const openSet = host._gateOpenSet();
    const targetOpen = open === true;
    if (openSet.has(entry.segId) === targetOpen) {
      host.scene._showScreenTip?.(targetOpen ? '营门已经开启。' : '营门已经关闭。', { title: '营门' });
      return { ok: true, idempotent: true, open: targetOpen };
    }
    host._applyGateOpenChange(entry, openSet, targetOpen);
    return { ok: true, open: targetOpen };
  }

  _findFenceEntryByEntity(entity) {
    const host = this.host;
    if (!entity) return null;
    return host._fenceEntities.find(entry => (
      entry.entity === entity || (entity.id != null && entry.segId === entity.id)
    )) || null;
  }

  /** 指定营门实体当前是否处于开门态（世界右键菜单/选中状态同步用）。 */
  isCampGateOpen(entity) {
    const host = this.host;
    const entry = host._findFenceEntryByEntity(entity);
    if (!entry) return false;
    return host._gateOpenSet().has(entry.segId);
  }

  /** 栅栏绕行输入缓存（colliders/gates/vertices/signature）：仅栅栏或营门状态变化时重建。 */
  _getFenceNavigationCache() {
    const host = this.host;
    if (host._fenceNavCache) return host._fenceNavCache;
    const fence = host._campState()?.fence;
    if (fence?.built !== true || !Array.isArray(fence.vertices) || fence.vertices.length < 3) return null;
    const colliders = [];
    const gates = [];
    for (const entry of host._fenceEntities) {
      if (Array.isArray(entry.colliderWorldPoints) && entry.colliderEnabled !== false) {
        colliders.push(entry.colliderWorldPoints);
      }
      if (entry.entity?.campGate === true && entry.colliderEnabled === false
        && entry.segmentCenter && Number.isFinite(entry.segmentAngle)) {
        gates.push({
          segId: entry.segId,
          x: entry.segmentCenter.x,
          y: entry.segmentCenter.y,
          angle: entry.segmentAngle
        });
      }
    }
    if (colliders.length === 0) return null;
    const cache = {
      vertices: fence.vertices,
      colliders,
      gates,
      /** 多小兵共享路线缓存（按方向+最近环节点）：同批聚在环外同侧的小兵只有第一个计算路线 */
      routes: new Map(),
      /** SC1 式每帧新路线计算预算（缓存命中不扣） */
      routeBudget: { remaining: FENCE_NAV_ROUTE_BUDGET_PER_FRAME },
      signature: `${fence.vertices.length}|${gates.map(gate => gate.segId).join(',')}|${colliders.length}`
    };
    host._fenceNavCache = cache;
    return cache;
  }

  /**
   * 栅栏绕行路线（小兵跟随/回营/出营用）：单位与目标分处栅栏环内外、直线被已启用栅栏/关门
   * 碰撞体阻断时，按开放营门返回绕行路点列表（环外绕行 → 门外/门内站位 → 穿门洞）；
   * 同侧或直线可通返回 null。传入 state 且栅栏状态签名未变时返回 { reuse:true }，
   * 调用方继续消费已缓存路点，避免每帧重算整条绕行路线（性能关键）。
   */
  resolveFenceNavigationRoute(from, to, state = null) {
    const host = this.host;
    if (!from || !to) return null;
    const cache = host._getFenceNavigationCache();
    if (!cache) return null;
    if (state && state.signature === cache.signature) {
      return { reuse: true, signature: cache.signature };
    }
    const route = resolveCampFenceNavigationRoute({
      from,
      to,
      vertices: cache.vertices,
      gates: cache.gates,
      colliders: cache.colliders,
      routeCache: cache.routes,
      routeBudget: cache.routeBudget
    });
    if (!route || !Array.isArray(route.points) || route.points.length === 0) return null;
    return {
      points: route.points,
      gateSegId: route.gateSegId || null,
      signature: cache.signature
    };
  }

  _applyGateOpenChange(entry, openSet, opening) {
    const host = this.host;
    const scene = host.scene;
    const fenceState = host._campState()?.fence;
    if (fenceState?.built !== true) return false;
    if (opening) openSet.add(entry.segId); else openSet.delete(entry.segId);
    host._setGateOpen(entry.entity, entry.segId, opening);
    host._setCampState({ fence: { ...cloneData(fenceState), gateOpen: [...openSet] } });
    scene._showScreenTip?.(
      opening ? '营门开启：友军可通行（敌军亦可闯入门洞）。' : '营门关闭：门洞重新阻断。',
      { title: opening ? '开门' : '关门' }
    );
    void host._requestCheckpoint('checkpoint.camp.gateToggled').catch(() => {});
    return true;
  }

  _toggleGate({ segId, gate }) {
    const host = this.host;
    const fenceState = host._campState()?.fence;
    if (fenceState?.built !== true) return false;
    const entry = gate || host._fenceEntities.find(item => item.segId === segId);
    if (!entry?.entity) return false;
    const openSet = host._gateOpenSet();
    const opening = !openSet.has(segId);
    host._applyGateOpenChange(entry, openSet, opening);
    return true;
  }

  /** 缺口几何（当前顶点重新离散化寻址；顶点未调整时与摧毁前一致，调整即修复全部缺口）。 */
  _fenceBreachGeometries() {
    const host = this.host;
    const fenceState = host._campState()?.fence;
    if (fenceState?.built !== true) return [];
    const style = host._resolveFenceStyles()?.[fenceState.style];
    if (!style) return [];
    const breaches = Array.isArray(fenceState.breaches) ? fenceState.breaches : [];
    if (breaches.length === 0) return [];
    const breachGateVisual = resolveFencePresetGateVisual(fenceState?.preset);
    const plan = planRingSegments({
      vertices: fenceState.vertices || [],
      segmentLength: style.segmentLength,
      gateEdges: fenceState.gates || [],
      gateLength: style.segmentLength * breachGateVisual.gateLengthFactor
    });
    const byId = new Map();
    for (const segment of plan.segments) {
      byId.set(`camp-fence-seg-e${segment.edgeIndex}-p${segment.pieceIndex}`, segment);
    }
    for (const gate of plan.gates) {
      byId.set(`camp-fence-gate-e${gate.edgeIndex}`, gate);
    }
    return breaches
      .map(segId => {
        const segment = byId.get(segId);
        return segment ? { segId, ...segment } : null;
      })
      .filter(Boolean);
  }

  _repairSegment(segId) {
    const host = this.host;
    const scene = host.scene;
    if (!host._canRepairFence()) {
      scene._showScreenTip?.('战斗结束后才能修复栅栏。', { title: '栅栏修理' });
      return true;
    }
    const entry = host._fenceEntities.find(item => item.segId === segId);
    const building = entry?.entity?.getComponent?.('building');
    if (!entry || !building) return false;
    const costs = host._fenceRepairCosts('damaged');
    const charge = host._chargeMaterials(costs, `repair:${segId}`);
    if (charge?.ok !== true) {
      const costLabel = host._fenceRepairCostLabel(costs);
      const missingName = { 'resource.wood': '木材', 'resource.iron': '铁料', 'currency.copper': '铜钱' }[charge?.itemId] || charge?.itemId || '';
      const missingText = missingName && charge?.missing ? `，差 ${missingName}×${charge.missing}` : '';
      scene._showScreenTip?.(`资源不足，无法修理（需要 ${costLabel}${missingText}）。`, { title: '栅栏修理' });
      return true;
    }
    building.hp = building.maxHp;
    scene._showScreenTip?.('工事已修复如新。', { title: '栅栏修理' });
    void host._requestCheckpoint('checkpoint.camp.fenceRepaired').catch(() => {});
    return true;
  }

  _repairBreach(breach) {
    const host = this.host;
    const scene = host.scene;
    if (!host._canRepairFence()) {
      scene._showScreenTip?.('战斗结束后才能修复栅栏。', { title: '缺口修补' });
      return true;
    }
    const fenceState = host._campState()?.fence;
    const style = host._resolveFenceStyles()?.[fenceState?.style];
    if (!fenceState || !style) return false;
    const costs = host._fenceRepairCosts('destroyed');
    const charge = host._chargeMaterials(costs, `rebuild:${breach.segId}`);
    if (charge?.ok !== true) {
      const costLabel = host._fenceRepairCostLabel(costs);
      const missingName = { 'resource.wood': '木材', 'resource.iron': '铁料', 'currency.copper': '铜钱' }[charge?.itemId] || charge?.itemId || '';
      const missingText = missingName && charge?.missing ? `，差 ${missingName}×${charge.missing}` : '';
      scene._showScreenTip?.(`资源不足，无法修补缺口（需要 ${costLabel}${missingText}）。`, { title: '缺口修补' });
      return true;
    }
    const pieceKind = String(breach.segId).startsWith('camp-fence-gate-') ? 'gate' : 'wall';
    const entity = host._spawnFenceSegmentEntity(
      breach.segId, breach, style, pieceKind,
      pieceKind === 'gate' ? resolveFencePresetGateVisual(fenceState?.preset) : null
    );
    if (entity) {
      const breaches = new Set(Array.isArray(fenceState.breaches) ? fenceState.breaches : []);
      breaches.delete(breach.segId);
      host._setCampState({ fence: { ...cloneData(fenceState), breaches: [...breaches] } });
      scene._showScreenTip?.('缺口已重新垒起，防线恢复完整。', { title: '缺口修补' });
      void host._requestCheckpoint('checkpoint.camp.breachRepaired').catch(() => {});
    }
    return true;
  }
}
