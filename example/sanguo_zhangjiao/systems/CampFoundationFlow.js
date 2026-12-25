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

/**
 * CampFoundationFlow - 营地落地/营建通用编排（camp-building-plan.md M1/M2）
 *
 * M1 · 军团扎营命令（ArmyCommandSystem 'camp'）完工后的编排：
 * ① 粮账登记营地（FoodLedgerSystem.registerCamp，军随营走）；
 * ② 按批立起营寨建筑：每批 = 提交剧情事实（state.transaction）→ spawn placement 组
 *    （spawnWhen 门控过滤，alreadySpawned 幂等可重入；读档后流式生成走同一事实门）；
 * ③ fire 营地落成剧情事件（armyCampLaid）。
 * M1 · 「庇护所 → 军营营帐」升级链（ConstructionSystem 施工）：
 * 交互施工点 → 材料托管开工 → 工期推进（场景 ticker）→ 完工结算：
 * 提交事实 → tombstone 小庇护所 → spawn 军营营帐 → 营地升级 registerCamp(level+1) → 检查点。
 *
 * M2 · 营建面板 + 施工基建（锚点吸附，决策点 1）：
 * - 单体建筑（弓箭坊/营房/粮仓/箭塔）：营建面板选建筑 → 世界内锚点吸附选址（营地半径内
 *   网格步进 + 阻挡/占用校验）→ ConstructionSystem.start 材料托管 → 工期 → 完工在锚点
 *   spawn 建筑实体（EntityFactory.createBuilding，S10 工事实体同款）→ 检查点。
 *   实例 site（site.camp.<key>:<n>）支持同类多栋（营房容量线性累加，决策点 5）。
 * - 栅栏环（决策点 2）：一次成圈（形状三选 circle/square/polygon × 材质）+ 调整模式
 *   （顶点移动/加点/删点、门位边切换）；顶点序列为唯一事实源，段由 CampFenceRing 离散化
 *   生成（视觉连续），存档只存顶点+材质+门位。段实体 = BuildingComponent(wall) +
 *   terrain 动态碰撞多边形（阻挡行走/跳跃）；营门 = 门位边替代件。
 *
 * 场景差异全部走配置：campId、批次表、营帐升级参数、可建清单、栅栏材质表。
 * S02 为首个接入方。
 */

import {
  buildRingVertices,
  planRingSegments,
  pickVertex,
  pickEdge,
  moveVertex,
  addVertexOnEdge,
  removeVertex,
  segmentColliderPolygon,
  isInsideCampRadius,
  defaultGateEdges,
  validateVertices,
  resolveCampFenceNavigationRoute,
  MIN_VERTEX_SPACING
} from './CampFenceRing.js';
import {
  DEFAULT_FENCE_GATE_LIMIT,
  CAMP_SITE_RADIUS_TIERS,
  TERRAIN_FIT_MARGIN,
  Y_SCALE,
  resolveRingTemplateVertices,
  resolveRingTemplateGates,
  resolveTerrainFittedRing,
  resolveFencePresetGateVisual,
  mergeFenceStyles
} from '../../../src/core/blueprint/BlueprintFenceGeometry.js';
import { SquadNavigationCache, CollisionShapeProbe } from '../../../src/systems/SquadNavigationCache.js';
import { WaterSourceResolver } from '../../../src/core/scene/WaterSourceResolver.js';
import { SceneTerrainCollision } from '../../../src/core/scene/SceneTerrainCollision.js';
import { InventoryComponent } from '../../../src/ecs/components/InventoryComponent.js';
import { createBlueprintRegistry, resolveBlueprintCosts, evaluateBlueprintRequires } from '../../../src/core/blueprint/BuildingBlueprints.js';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

/** SC1 式寻路分片预算：每帧最多新算几条栅栏绕行路线（缓存命中不耗预算）。 */
const FENCE_NAV_ROUTE_BUDGET_PER_FRAME = 2;

/**
 * 固定工位/任务建成建筑 ↔ 蓝图对象去重映射（对比叠加）：
 * 任务流程已经把这类建筑建出来的，蓝图布局套用时跳过同名对象，不重复生成；
 * 键 = 任务/工位建筑键（S10 四件套 siteKey），值 = 蓝图对象键（blueprintObjectKey）。
 */
const TASK_BUILT_BLUEPRINT_SKIP_KEYS = Object.freeze({
  campfire: ['camp-fire'],
  arrowTower: ['camp-arrow-tower-1']
});

export class CampFoundationFlow {
  /**
   * @param {Object} options
   * @param {Object} options.scene - 游戏场景
   * @param {string} options.defaultCampId - 粮账营地 id（camp.s02.field）
   * @param {Function} [options.getPlayerArmyId] - 营地归属军团 id 提供器
   * @param {Function} [options.ensurePlayerArmy] - 玩家军团入粮草账本（营地 ownerArmyId 指向它）
   * @param {Function} [options.onCampRegistered] - 营地 id/坐标回写宿主（(campId, position)）
   * @param {string} [options.campLaidEvent] - 落成剧情事件名（armyCampLaid）
   * @param {{text:string,title:string}} [options.campLaidTip] - 落成提示
   * @param {Array<{fact:string, groups:string[], delayMs?:number, tombstones?:Array<{id:string,reason:string}>}>} [options.batches]
   *        立起批次：按序执行，delayMs>0 经 scene.resourceScope.setTimeout 延后（演出批次）；
   *        每批先 tombstones 退场（幂等），再提交 fact，再 spawn groups（spawnWhen 过滤）。
   * @param {{siteId:string, definitionId:string, shelterPlacementId:string, tentGroup:string,
   *          tentFact:string, campLaidFact:string, builtFactKey:string}} [options.tentUpgrade]
   *        庇护所→军营营帐升级链参数；缺省关闭升级入口。
   * @param {string} [options.campLaidFact] - M2 营建总门（storyState 键，缺省 s02CampLaid）
   * @param {number} [options.campRadius] - 营建选址半径（2.5D 椭圆，缺省 260）
   * @param {number} [options.waterNearRadius] - 扎营选址水源约束（营缘到最近水源距离上限，缺省 120）
   * @param {Array<Object>} [options.buildables] - 单体建筑清单：
   *        {key, definitionId, name, buildingType, width, height, footprint, colliderRadius, controllable, anchorOffset}
   * @param {Object} [options.fence] - 栅栏配置：
   *        {styles:{[key]:{name,imageId,width,height,segmentLength,maxHp,thickness,costs:[{itemId,quantity}]}},
   *         defaultRadius, gateLimit, colliderThickness}
   * @param {Function} [options.onFenceUpdated] - 栅栏状态变更通知（供宿主同步门位交互区等外部投影）
   */
  constructor({
    scene,
    defaultCampId = '',
    getPlayerArmyId = null,
    ensurePlayerArmy = null,
    onCampRegistered = null,
    campLaidEvent = 'armyCampLaid',
    campLaidTip = null,
    batches = [],
    tentUpgrade = null,
    campLaidFact = 's02CampLaid',
    campRadius = 260,
    waterNearRadius = 120,
    buildables = [],
    fence = null,
    stationViews = null,
    logistics = null,
    resolveCampCenterFallback = null,
    blueprints = null,
    storyLevelUpgrade = null,
    levelContent = null,
    campUpgradeConfig = null,
    blueprintContentMode = null,
    campTransportRng = null,
    onFenceUpdated = null
  } = {}) {
    if (!scene) throw new TypeError('CampFoundationFlow requires scene');
    this.scene = scene;
    this.defaultCampId = defaultCampId;
    this._getPlayerArmyId = typeof getPlayerArmyId === 'function' ? getPlayerArmyId : null;
    this._ensurePlayerArmy = typeof ensurePlayerArmy === 'function' ? ensurePlayerArmy : null;
    this._onCampRegistered = typeof onCampRegistered === 'function' ? onCampRegistered : null;
    this.campLaidEvent = campLaidEvent;
    this.campLaidTip = campLaidTip;
    this.batches = Array.isArray(batches) ? batches : [];
    this.tentUpgrade = tentUpgrade || null;
    // M2 营建
    this.campLaidFact = campLaidFact;
    this.campRadius = Math.max(120, Number(campRadius) || 260);
    // 扎营选址水源约束（2026-12-11 营地选址）：营缘到最近水源（semanticRole water shape）距离上限
    this.waterNearRadius = Math.max(40, Number(waterNearRadius) || 120);
    /** 扎营选址结果（confirmCampSite 落定；handleCampCompleted 时并入 campState.site 供 M3 消费）。 */
    this._campSiteChoice = null;
    /** 扎营选址规划缓存（key=营心|营型|所选档|贴合开关；切换模式/草稿时清空）。 */
    this._campSitePlanCache = new Map();
    /** 蓝图放置物相对营心占位点缓存（蓝图对象 → [[dx,dy]...]，含锚点与占地外扩）。 */
    this._campRequiredSpecCache = new WeakMap();
    /** 蓝图营型清单缓存（蓝图对象 → 面板 chips 数据）。 */
    this._campSiteTemplatesCache = new WeakMap();
    /** 营心回退提供器（宿主注入）：position 运行态丢失（读档）时兜底——程序化栅栏/对账用。 */
    this._resolveCampCenterFallback = typeof resolveCampCenterFallback === 'function' ? resolveCampCenterFallback : null;
    this.buildables = Array.isArray(buildables)
      ? buildables.filter(entry => entry?.key && entry?.definitionId)
      : [];
    this.fenceConfig = fence && typeof fence === 'object' ? fence : null;
    // 栅栏材质表解析缓存（内置默认 ← 工程内容库 fenceStyles ← fenceConfig.styles 数值覆盖）
    this._fenceStylesCache = null;
    this._fenceStylesLibraryRef = undefined;
    this._fenceStylesConfigRef = undefined;
    // M4 工位视觉映射：siteId → 工位放置物 placementId（虚拟工位/剧情建筑的站位来源）
    this.stationViews = stationViews && typeof stationViews === 'object' ? stationViews : {};
    // M5 后勤：粮仓扩容/营房驻军容量参数 + 脚夫运输路线（矿点→营地）
    this.logisticsConfig = logistics && typeof logistics === 'object' ? logistics : null;
    this._factSequence = 0;
    /** 粮账营地 id（registerFieldCamp 落定后非空）。 */
    this.campId = null;
    /** 营地中心世界坐标（供营建选址/栅栏成圈围绕）。 */
    this.position = null;
    /** M2 建造模式：null | {kind:'anchor', key} | {kind:'fence-place', styleKey, shape, radius}
     *                | {kind:'fence-adjust', selectedVertex} */
    this.buildMode = null;
    /** 营地建筑实体（siteId → entity）与栅栏段实体（重建用）。 */
    this._campBuildingEntities = new Map();
    this._fenceEntities = [];
    /** 当前挂载栅栏动态碰撞的地形实例（切块重建/失效时 _syncFenceColliders 自动整环补注册） */
    this._fenceColliderTerrain = null;
    /** 栅栏绕行路线输入缓存（colliders/gates/vertices/signature）：栅栏增删或营门开关时失效 */
    this._fenceNavCache = null;
    this._campBuildReconciled = false;
    this._fenceOpSequence = 0;
    // M3 防御工事：箭塔射击运行态（siteId → ArmyCommandSystem tower 引用）与
    // 最近可交互工事（E 键提示/执行目标，update 逐帧重算）
    this._towerRuntimes = new Map();
    this._campInteractTarget = null;
    // M4 岗位与自动生产：stationId → 派岗民夫实体 / 民夫出生锚点 / 节流提示
    this._workerAssignments = new Map();
    this._workerAnchors = new Map();
    this._autoCraftTipOnce = new Set();
    this._productionCollectInFlight = false;
    this._productionSequence = 0;
    // M5 后勤运行态：脚夫运输循环 + 粮仓存取视图
    this._logisticsClock = 0;
    this._porter = null;
    this._porterPhase = 'idle';
    this._porterNextAt = 0;
    this._porterSequence = 0;
    this._campStorageViewActive = false;
    // M6：民夫走路寻路（flow 内位置积分——createNPC 无 movement 组件，瞬移演出清偿）
    this._workerWalks = new Map();
    // M7：队伍寻路（10 人区块 + 射线边缘绕行 + 格子缓存，替代逐人 A*）+ 战争避难态 + 营地仓库
    this._squadNavigation = new SquadNavigationCache({
      cellSize: 24,
      probeStep: 18,
      maxSteps: 120,
      maxEntries: 2048
    });
    // 阻挡查询器：碰撞形状扁平化 + 包围盒快拒 + 形状集合签名（缓存失效依据）
    this._collisionProbe = new CollisionShapeProbe(
      () => this.scene._terrainBinding?.getCollisionShapes?.() || []
    );
    this._warState = null;
    this._wartimeSheltered = false;
    this._campStashRegistered = false;
    this._stashFullTipShown = false;
    // 建筑蓝图与营地等级升级（2026-12-23 规格）
    this._blueprintSource = blueprints || null;
    this._blueprintSourceCache = null;
    this._blueprintRegistry = null;
    this.storyLevelUpgrade = storyLevelUpgrade && typeof storyLevelUpgrade === 'object' ? storyLevelUpgrade : null;
    this._levelContent = levelContent && typeof levelContent === 'object' ? levelContent : {};
    // 营地内容驱动模式：'template' = 场景模板事实门（S02）；'blueprint' = 运行时按建筑蓝图实例化。
    // 'auto'（缺省）：配置了模板等级内容/剧情升级则沿用模板，否则按蓝图实例化。
    const hasTemplateContent = Boolean(storyLevelUpgrade) || Object.keys(this._levelContent).length > 0;
    this._blueprintContentMode = blueprintContentMode === 'blueprint' || blueprintContentMode === 'template'
      ? blueprintContentMode
      : (hasTemplateContent ? 'template' : 'blueprint');
    this.campUpgradeConfig = {
      transportFeeBase: 20,
      transportFeePerUnit: 2,
      emergencyMoraleThreshold: 50,
      performanceMs: 2400,
      emergencyPromptCooldownMs: 60000,
      // 跨场景运输风险（不是免费瞬移）：押运途中按概率遇袭并按比例损失货物
      transportAmbushChance: 0.06,
      transportAmbushLossRatio: 0.25,
      ...(campUpgradeConfig && typeof campUpgradeConfig === 'object' ? campUpgradeConfig : {})
    };
    this._campTransportRng = typeof campTransportRng === 'function' ? campTransportRng : (() => Math.random());
    this._onFenceUpdated = typeof onFenceUpdated === 'function' ? onFenceUpdated : null;
    this._campUpgradeBusy = false;
    this._campUpgradeSequence = 0;
    this._blueprintInstanceReconciled = false;
    this._blueprintEffectsGateInstalled = false;
    this._campUpgradePerformingUntil = 0;
    /** 升级演出状态：{campId, level, center, durationMs, startedAt}（播放锚点 = 营地中心）。 */
    this._campUpgradePerformance = null;
    this._storyUpgradeAttempted = false;
    this._lastEmergencyPromptAt = 0;
    this._autoTransportRoutes = [];
    this._autoTransportRoutesLoaded = false;
    this._autoTransportClock = 0;
    this._transportSequence = 0;
    // 读档/重进后流程序号归零：运输账本幂等键必须拼 boot nonce，避免撞旧账本
    this._transportNonce = `${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
    this._lastTransportAmbushTipAt = 0;
  }

  // ─── 建筑蓝图 / 营地等级升级（L1/L2/L3） ─────────────────────────────────

  /** 解析建筑蓝图来源并缓存只读注册表（不修改源数据）。 */
  _getBlueprintRegistry() {
    let source = typeof this._blueprintSource === 'function' ? this._blueprintSource() : this._blueprintSource;
    if (!source) {
      const project = this.scene.gameLoader?.project || null;
      source = project?.buildingBlueprints || project?.blueprints || null;
    }
    if (!source) return null;
    if (this._blueprintSourceCache === source && this._blueprintRegistry) return this._blueprintRegistry;
    this._blueprintSourceCache = source;
    this._blueprintRegistry = createBlueprintRegistry(source);
    return this._blueprintRegistry;
  }

  /** 按等级取营地蓝图（缺 Blueprint 数据时返回 null，调用方回退旧数值公式）。 */
  getCampBlueprint(level = 1) {
    const registry = this._getBlueprintRegistry();
    return registry ? registry.getByTypeLevel('camp', level) : null;
  }

  /** 读取某营地当前等级（粮账为唯一持久事实源；缺省 1）。 */
  getCampLevel(campId = null) {
    const ledger = this.scene.foodLedgerSystem;
    const id = campId || this.campId;
    if (!ledger || !id) return 1;
    return Math.max(1, Math.floor(Number(ledger.getCamp?.(id)?.level) || 1));
  }

  /** 当前营地实例 id（缺省用本流绑定 campId）。 */
  _resolveCampId(campId = null) {
    return String(campId || this.campId || this.defaultCampId || '');
  }

  /** 营地仓库/粮账资源持有量（资源键与蓝图 cost.key 同源）。 */
  _campResourceHave(camp, key) {
    const stock = camp?.stock && typeof camp.stock === 'object' ? camp.stock : {};
    return Math.max(0, Math.floor(Number(stock[key]) || 0));
  }

  /** 升级消耗与缺口（按蓝图 requiredResources 逐项对照营地仓）。 */
  _campUpgradeCostState(camp, blueprint) {
    const costs = resolveBlueprintCosts(blueprint?.requiredResources).map(entry => {
      const have = this._campResourceHave(camp, entry.key);
      return { ...entry, have, missing: Math.max(0, entry.quantity - have) };
    });
    const missingTotal = costs.reduce((sum, entry) => sum + entry.missing, 0);
    return { costs, missingTotal };
  }

  /** 紧急调拨资格：军团断粮/濒饿或士气低于阈值（缺省 50）。 */
  isCampUpgradeEmergencyEligible(campId = null) {
    const ledger = this.scene.foodLedgerSystem;
    const id = this._resolveCampId(campId);
    const camp = ledger?.getCamp?.(id) || null;
    const armyId = camp?.ownerArmyId || this._getPlayerArmyId?.() || null;
    const army = armyId && ledger?.getArmy ? ledger.getArmy(armyId) : null;
    if (!army) return false;
    const state = String(army.supply?.state || '');
    const starved = army.supply?.starved === true || state === 'empty' || state === 'collapse';
    const morale = Number(army.morale);
    const lowMorale = Number.isFinite(morale) && morale < Number(this.campUpgradeConfig.emergencyMoraleThreshold);
    return starved || lowMorale;
  }

  /** 远程调拨/一键调度的运费（铜钱）：基础 + 每缺 1 单位加价。 */
  computeCampTransportFee(missingTotal = 0) {
    const base = Math.max(0, Math.floor(Number(this.campUpgradeConfig.transportFeeBase) || 0));
    const perUnit = Math.max(0, Number(this.campUpgradeConfig.transportFeePerUnit) || 0);
    return Math.max(0, Math.ceil(base + Math.max(0, Number(missingTotal) || 0) * perUnit));
  }

  /**
   * 扣运费（铜钱）：优先玩家背包 currency.copper，其次营地仓 copper，最后可用粮草抵扣。
   * 紧急调拨不因费用不足阻断升级（尽量扣，返回实际扣缴）。
   */
  _chargeCampTransportFee(fee, campId, operationId = null) {
    let remaining = Math.max(0, Math.floor(Number(fee) || 0));
    if (remaining <= 0) return { ok: true, paid: 0, source: 'none' };
    const ledger = this.scene.foodLedgerSystem;
    if (operationId && ledger?.appliedOperations?.has?.(operationId)) {
      return { ok: true, paid: 0, source: 'idempotent', idempotent: true };
    }
    let paid = 0;
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    if (inventory?.removeItem) {
      const removed = Math.max(0, Math.floor(Number(inventory.removeItem('currency.copper', remaining)) || 0));
      paid += removed;
      remaining -= removed;
    }
    const id = this._resolveCampId(campId);
    if (remaining > 0 && ledger?.takeFromCamp) {
      const camp = ledger.getCamp?.(id);
      const copper = Math.max(0, Math.floor(Number(camp?.stock?.copper) || 0));
      if (copper > 0) {
        const take = Math.min(copper, remaining);
        const taken = ledger.takeFromCamp({
          campId: id,
          entries: { copper: take },
          operationId: operationId ? `${operationId}:copper` : null
        });
        if (taken?.ok === true) {
          paid += take;
          remaining -= take;
        }
      }
    }
    if (remaining > 0 && ledger?.takeFromCamp) {
      const camp = ledger.getCamp?.(id);
      const food = Math.max(0, Math.floor(Number(camp?.stock?.food) || 0));
      if (food > 0) {
        const take = Math.min(food, remaining);
        const taken = ledger.takeFromCamp({
          campId: id,
          entries: { food: take },
          operationId: operationId ? `${operationId}:food` : null
        });
        if (taken?.ok === true) {
          paid += take;
          remaining -= take;
        }
      }
    }
    return { ok: true, paid, shortfall: remaining, source: paid > 0 ? 'deducted' : 'none' };
  }

  /**
   * 某营地升级快照（CampBuildPanel 升级行数据源）。
   * @param {{campId?:string}} [options]
   */
  getCampUpgradeSnapshot({ campId = null } = {}) {
    const ledger = this.scene.foodLedgerSystem;
    const id = this._resolveCampId(campId);
    if (!ledger?.getCamp || !id) return null;
    const camp = ledger.getCamp(id);
    if (!camp) return null;
    const level = Math.max(1, Math.floor(Number(camp.level) || 1));
    const registry = this._getBlueprintRegistry();
    const next = registry ? registry.getNext('camp', level) : null;
    const maxLevel = registry ? registry.getMaxLevel('camp') : level;
    const { costs, missingTotal } = next
      ? this._campUpgradeCostState(camp, next)
      : { costs: [], missingTotal: 0 };
    const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const requirements = next ? evaluateBlueprintRequires(next.requires, story) : [];
    const requirementsMet = requirements.every(entry => entry.met === true);
    const requirementErrors = requirements.filter(entry => entry.met !== true);
    const fee = missingTotal > 0 ? this.computeCampTransportFee(missingTotal) : 0;
    const emergencyEligible = missingTotal > 0 && this.isCampUpgradeEmergencyEligible(id);
    // 自动循环运输路线可用性：存在其他玩家营地持有本次缺口资源（跨营地自动补运）
    let autoRouteSourceId = null;
    if (next && missingTotal > 0 && Array.isArray(ledger.listCamps)) {
      const others = ledger.listCamps({ ownerFactionId: 'player' }).filter(other => other?.campId && other.campId !== id);
      for (const other of others) {
        const hasMissing = costs.some(entry => entry.missing > 0 && (Number(other.stock?.[entry.key]) || 0) > 0);
        if (hasMissing) {
          autoRouteSourceId = other.campId;
          break;
        }
      }
    }
    const performingUntil = Number(this._campUpgradePerformingUntil) || 0;
    return {
      campId: id,
      campReady: this.isCampReady(),
      level,
      maxLevel,
      nextLevel: next?.level ?? null,
      nextName: next?.name || null,
      nextBlueprintId: next?.id || null,
      costs,
      missingTotal,
      requirements,
      requirementsMet,
      requirementErrors,
      canUpgrade: Boolean(next) && missingTotal === 0 && requirementsMet && this._campUpgradeBusy !== true,
      canDispatch: Boolean(next) && missingTotal > 0 && requirementsMet && this._campUpgradeBusy !== true,
      emergencyEligible,
      autoRouteAvailable: Boolean(autoRouteSourceId),
      autoRouteSourceId,
      transportFee: fee,
      canEmergencyTransfer: emergencyEligible && this._campUpgradeBusy !== true,
      canAutoRoute: Boolean(autoRouteSourceId) && this._campUpgradeBusy !== true,
      manualTransportAvailable: Boolean(autoRouteSourceId),
      canManualTransport: Boolean(autoRouteSourceId) && requirementsMet && this._campUpgradeBusy !== true,
      performing: performingUntil > Date.now(),
      busy: this._campUpgradeBusy === true,
      hint: !next
        ? '营地已达最高等级'
        : (!requirementsMet
          ? `前置条件未满足：${requirementErrors.map(entry => `${entry.path}${entry.op === 'equals' ? '=' : entry.op}${Array.isArray(entry.value) ? entry.value.join('/') : entry.value}`).join('；')}`
          : (missingTotal > 0
            ? `仓库缺口：${costs.filter(entry => entry.missing > 0).map(entry => `${entry.itemId.replace(/^resource\./, '').replace(/^currency\./, '')} ${entry.missing}`).join('、')}`
            : (this._campUpgradeBusy ? '升级处理中…' : null)))
    };
  }

  /**
   * 请求营地升级到下一等级（一键确认）。
   * 资源从营地本地仓库/粮账扣除；缺资源时可选择一键调度运输或紧急远程直调（扣运费）。
   * 跨场景可调用（campId 指向任意玩家营地；蓝图与粮账为全局持久事实）。
   * @param {{campId?:string, storyAuto?:boolean, emergencyRemote?:boolean, dispatchTransport?:boolean, silent?:boolean}} [options]
   */
  async requestCampUpgrade({
    campId = null,
    storyAuto = false,
    emergencyRemote = false,
    dispatchTransport = false,
    silent = false
  } = {}) {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    const id = this._resolveCampId(campId);
    if (!ledger?.getCamp || !id) return { ok: false, code: 'campUnavailable' };
    if (this._campUpgradeBusy === true) return { ok: false, code: 'campUpgradeBusy' };
    const camp = ledger.getCamp(id);
    if (!camp) return { ok: false, code: 'unknownCamp' };
    const level = Math.max(1, Math.floor(Number(camp.level) || 1));
    const registry = this._getBlueprintRegistry();
    const next = registry ? registry.getNext('camp', level) : null;
    if (!next) {
      if (!silent) scene._showScreenTip?.('营地已达最高等级。', { title: '营地等级' });
      return { ok: false, code: 'maxCampLevel', level };
    }
    const { costs, missingTotal } = this._campUpgradeCostState(camp, next);
    const requirements = evaluateBlueprintRequires(next.requires, scene.gameLoader?.blackboard?.get?.('storyState') || {});
    const unmetRequirements = requirements.filter(entry => entry.met !== true);
    if (unmetRequirements.length > 0 && storyAuto !== true) {
      if (!silent) {
        scene._showScreenTip?.(
          `升级前置条件未满足：${unmetRequirements.map(entry => entry.path).join('、')}`,
          { title: '营地升级' }
        );
      }
      return { ok: false, code: 'campUpgradeRequirementUnmet', level, nextLevel: next.level, requirements: unmetRequirements };
    }
    const emergencyEligible = this.isCampUpgradeEmergencyEligible(id);
    const useRemote = emergencyRemote === true || (emergencyEligible && (storyAuto === true || dispatchTransport === true));
    const useDispatch = dispatchTransport === true && !useRemote;
    if (missingTotal > 0 && !useRemote && !useDispatch && !storyAuto) {
      if (!silent) {
        scene._showScreenTip?.(
          `升级营地需要：${costs.filter(entry => entry.missing > 0).map(entry => `${entry.itemId.replace(/^resource\./, '')}×${entry.missing}`).join('、')}。可一键调度运输${emergencyEligible ? '或紧急远程调拨' : ''}。`,
          { title: '营地仓库不足' }
        );
      }
      return { ok: false, code: 'campUpgradeResourcesMissing', level, nextLevel: next.level, costs, missingTotal };
    }
    this._campUpgradeBusy = true;
    const upgradeOperationId = `camp-upgrade-cost:${id}:${level}->${next.level}`;
    const feeOperationId = `camp-upgrade-fee:${id}:${level}->${next.level}`;
    try {
      let paidFee = 0;
      let remoteFilled = 0;
      const deductEntries = {};
      if (missingTotal > 0 && (useRemote || useDispatch)) {
        if (useRemote) {
          const fee = this.computeCampTransportFee(missingTotal);
          const charged = this._chargeCampTransportFee(fee, id, feeOperationId);
          paidFee = charged.paid;
          remoteFilled = missingTotal;
        } else {
          // 一键调度运输：按缺口生成运输/采购单，直接扣运费并把缺口补入（不要求逐趟手搬）。
          const fee = this.computeCampTransportFee(missingTotal);
          const charged = this._chargeCampTransportFee(fee, id, feeOperationId);
          paidFee = charged.paid;
          remoteFilled = missingTotal;
        }
        // 本地已有部分照常扣除；缺口部分由调拨补足。
        for (const entry of costs) {
          const take = Math.min(entry.have, entry.quantity);
          if (take > 0) deductEntries[entry.key] = (deductEntries[entry.key] || 0) + take;
        }
      } else if (missingTotal > 0 && storyAuto) {
        // 剧情自动升级：本地有多少扣多少，缺口由剧情补给兜底（不阻断剧情节奏）。
        for (const entry of costs) {
          const take = Math.min(entry.have, entry.quantity);
          if (take > 0) deductEntries[entry.key] = (deductEntries[entry.key] || 0) + take;
        }
      } else {
        for (const entry of costs) {
          deductEntries[entry.key] = (deductEntries[entry.key] || 0) + entry.quantity;
        }
      }
      if (Object.keys(deductEntries).length > 0) {
        // 升级扣费使用确定性 operationId（campId + 等级跃迁）：崩溃/重进重试时不重复扣资源。
        const taken = ledger.takeFromCamp({ campId: id, entries: deductEntries, operationId: upgradeOperationId });
        if (taken?.ok !== true) {
          // 资源在并发中变化：回退（运费已扣仍提示，不静默吞账）
          if (paidFee > 0) ledger.addCampStock({ campId: id, entries: { copper: paidFee }, operationId: `${upgradeOperationId}:feeRefund` });
          return { ok: false, code: taken?.code || 'campUpgradeDeductFailed', detail: taken };
        }
      }
      // 远程/调度补足的部分直接由调拨覆盖本次消耗，不再入仓转一圈；本地部分已在上面扣除。
      // 等级落地（粮账为持久事实源）
      const baseCapacity = next.capacity?.food != null ? Math.floor(Number(next.capacity.food)) : null;
      ledger.registerCamp({
        campId: id,
        level: next.level,
        stock: null,
        ownerArmyId: camp.ownerArmyId != null ? camp.ownerArmyId : (this._getPlayerArmyId?.() || null),
        ownerFactionId: camp.ownerFactionId || 'player',
        extraCapacity: camp.extraCapacity != null ? camp.extraCapacity : null,
        garrisonCapacity: null,
        baseCapacity
      });
      this._syncCampCapacityFor(id, { level: next.level });
      // 蓝图内容落地：事实/退场/分组生成（S02 由 levelContent 配置驱动）
      // S02 模板等级内容只作用于 S02 主营地（固定 defaultCampId，不随跨场景升级漂移）；
      // 跨场景升级其他营地（如 S10）不触发 S02 事实门，只做蓝图实例/等级/容量结算。
      const templateCampId = this.defaultCampId || 'camp.s02.field';
      const content = id === templateCampId ? (this._levelContent?.[String(next.level)] || null) : null;
      if (content) {
        await this._applyLevelContent(id, next.level, content, { storyAuto, silent });
      } else {
        // 蓝图纯实例路径（跨场景/无模板内容）：演出窗口同样按营地中心锚点播放
        this._beginUpgradePerformance(id, next.level);
      }
      if (this._blueprintContentMode === 'blueprint') {
        await this._syncCampBlueprintInstance(id, next.level, { silent }).catch(error => {
          console.warn('[CampFoundationFlow] 营地蓝图实例升级失败', error);
        });
        this._syncCampCapacityFor(id, { level: next.level });
      }
      if (id === templateCampId) this._applyBlueprintFenceDefaults(next.level);
      // 跨场景升级其他营地不改变本流绑定的主营地（S02 营建面板/升级行继续按主营地取数）
      if (!this.campId || id === templateCampId) this.campId = id;
      if (!silent) {
        const suffix = paidFee > 0 ? `（${useRemote ? '紧急远程调拨' : '一键调度运输'}运费 ${paidFee} 铜钱）` : '';
        scene._showScreenTip?.(`营地升级为「${next.name}」，等级 L${next.level}。${suffix}`, { title: '营地升级' });
      }
      try { scene.gameLoader?.triggerSystem?.fire?.('camp.levelUp', { campId: id, level: next.level }); } catch (error) { /* 忽略 */ }
      void this._requestCheckpoint('checkpoint.camp.upgraded').catch(error => {
        console.warn('[CampFoundationFlow] 升级检查点失败（重进场景按等级/事实对账）', error);
      });
      return { ok: true, campId: id, previousLevel: level, level: next.level, blueprintId: next.id, paidFee, remoteFilled };
    } finally {
      this._campUpgradeBusy = false;
    }
  }

  /** 一键调度运输升级缺口：扣运费并补足缺口后立刻完成升级。 */
  requestCampUpgradeTransport({ campId = null } = {}) {
    return this.requestCampUpgrade({ campId, dispatchTransport: true });
  }

  /** 紧急远程直接调拨：扣运费并补足缺口升级（军队濒饿/士气<50 时可用）。 */
  requestCampUpgradeEmergencyRemote({ campId = null } = {}) {
    return this.requestCampUpgrade({ campId, emergencyRemote: true });
  }

  /** 为下一等级升级缺口设置自动循环运输路线（其他玩家营地 → 目标营地，缺货自动补运）。 */
  setupCampUpgradeAutoRoute({ campId = null, sourceCampId = null } = {}) {
    const scene = this.scene;
    const snapshot = this.getCampUpgradeSnapshot({ campId });
    if (!snapshot) return { ok: false, code: 'campUnavailable' };
    if (!snapshot.nextLevel) return { ok: false, code: 'maxCampLevel' };
    if (snapshot.missingTotal <= 0) {
      scene._showScreenTip?.('当前营地仓库已满足升级资源，无需调度运输。', { title: '自动运输' });
      return { ok: false, code: 'noMissingResources' };
    }
    const source = sourceCampId || snapshot.autoRouteSourceId;
    if (!source) {
      scene._showScreenTip?.('没有其他营地持有本次升级缺口资源，无法设置自动运输路线。', { title: '自动运输' });
      return { ok: false, code: 'noTransportSource' };
    }
    const entries = {};
    for (const entry of snapshot.costs || []) {
      if (entry.missing > 0) entries[entry.key] = (entries[entry.key] || 0) + entry.missing;
    }
    if (Object.keys(entries).length === 0) return { ok: false, code: 'noMissingResources' };
    const result = this.registerAutoTransportRoute({
      sourceCampId: source,
      targetCampId: snapshot.campId,
      entries
    });
    if (result?.ok === true) {
      scene._showScreenTip?.(
        `已设置自动运输路线：${source} → ${snapshot.campId}，缺口资源将自动往返补运（扣运费）。`,
        { title: '自动运输' }
      );
    }
    return result;
  }

  /** 蓝图等级内容落地：提交事实、退场替换件、按等级差分批 spawn（2~4 秒演出）。 */
  async _applyLevelContent(campId, level, content, { silent = false } = {}) {
    const scene = this.scene;
    const placements = scene.context?.services?.placements;
    const performanceMs = Math.max(0, Math.floor(Number(content.performanceMs ?? this.campUpgradeConfig.performanceMs) || 0));
    if (performanceMs > 0) this._beginUpgradePerformance(campId, level, performanceMs);
    for (const tombstone of Array.isArray(content.tombstones) ? content.tombstones : []) {
      const id = typeof tombstone === 'string' ? tombstone : tombstone?.id;
      if (!id) continue;
      try {
        await Promise.resolve(placements?.tombstonePlacement?.(id, {
          reason: tombstone?.reason || `campLevel${level}`
        }));
      } catch (error) {
        console.warn('[CampFoundationFlow] 升级退场失败', id, error);
      }
    }
    for (const fact of Array.isArray(content.facts) ? content.facts : (content.fact ? [content.fact] : [])) {
      if (!fact) continue;
      try {
        const result = await this._submitFact(fact);
        if (result?.ok === false && result?.code !== 'preconditionFailed') {
          console.warn('[CampFoundationFlow] 升级事实提交失败', fact, result?.code);
        }
      } catch (error) {
        console.warn('[CampFoundationFlow] 升级事实提交异常', fact, error);
      }
    }
    const groups = Array.isArray(content.groups) ? content.groups : [];
    const staggerMs = groups.length > 1 ? Math.min(220, Math.floor(performanceMs / Math.max(1, groups.length))) : 0;
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index];
      const spawn = () => Promise.resolve(placements?.spawn?.({ group })).catch(error => {
        console.warn('[CampFoundationFlow] 升级分组生成失败', group, error);
      });
      if (staggerMs > 0 && scene.resourceScope?.setTimeout) {
        scene.resourceScope.setTimeout(() => { void spawn(); }, index * staggerMs);
      } else {
        await spawn();
      }
    }
    // 内容生成后按新等级重算容量（粮仓/营房存活数计入）
    const syncCapacity = () => this._syncCampCapacityFor(campId, { level });
    const syncDelay = Math.max(0, (groups.length - 1) * staggerMs + 120);
    if (syncDelay > 0 && scene.resourceScope?.setTimeout) {
      scene.resourceScope.setTimeout(syncCapacity, syncDelay);
    } else {
      syncCapacity();
    }
    if (!silent) scene.gameLoader?.triggerSystem?.fire?.('camp.levelContent', { campId, level });
  }

  // ─── 升级演出（播放位置 = 营地中心；可配 performanceImage 图片，缺省内置动效） ───

  /** 演出锚点解析：S02 选址世界坐标 → 粮账营地坐标 → 营心回退（与蓝图实例中心同口径）。 */
  _resolveCampPerformanceCenter(campId = null) {
    const id = this._resolveCampId(campId);
    const camp = this.scene.foodLedgerSystem?.getCamp?.(id) || null;
    const site = id === (this.defaultCampId || 'camp.s02.field') ? (this._campState()?.site || null) : null;
    if (site?.world && Number.isFinite(Number(site.world.x)) && Number.isFinite(Number(site.world.y))) {
      return { x: Number(site.world.x), y: Number(site.world.y) };
    }
    if (camp?.position && Number.isFinite(Number(camp.position.x)) && Number.isFinite(Number(camp.position.y))) {
      return { x: Number(camp.position.x), y: Number(camp.position.y) };
    }
    const fallback = this.getCampCenter();
    return fallback && Number.isFinite(Number(fallback.x)) && Number.isFinite(Number(fallback.y))
      ? { x: Number(fallback.x), y: Number(fallback.y) }
      : null;
  }

  /**
   * 开启升级演出窗口：记录播放锚点（营地中心）与时长。
   * @param {string} campId - 营地 id
   * @param {number} level - 目标等级（演出展示用）
   * @param {number} [performanceMs] - 演出时长，缺省读 campUpgradeConfig.performanceMs
   */
  _beginUpgradePerformance(campId, level, performanceMs = null) {
    const ms = Math.max(0, Math.floor(Number(performanceMs ?? this.campUpgradeConfig.performanceMs) || 0));
    if (ms <= 0) return null;
    this._campUpgradePerformingUntil = Date.now() + ms;
    this._campUpgradePerformance = {
      campId: this._resolveCampId(campId),
      level: Math.max(1, Math.floor(Number(level) || 1)),
      center: this._resolveCampPerformanceCenter(campId),
      durationMs: ms,
      startedAt: Date.now()
    };
    return this._campUpgradePerformance;
  }

  /**
   * 升级演出状态（公开读取）：
   * @returns {{active:boolean, campId?:string, level?:number, center?:{x,y}, progress?:number, imageId?:string|null}}
   *          progress 0→1；imageId 来自 campUpgradeConfig.performanceImage（可换美术图）。
   */
  getCampUpgradePerformance() {
    const until = Number(this._campUpgradePerformingUntil) || 0;
    const now = Date.now();
    if (until <= now) return { active: false };
    const info = this._campUpgradePerformance || null;
    const durationMs = Math.max(1, Number(info?.durationMs) || 1);
    const elapsed = Math.min(durationMs, Math.max(0, now - (Number(info?.startedAt) || (now - durationMs))));
    return {
      active: true,
      campId: info?.campId || null,
      level: info?.level || null,
      center: info?.center || this._resolveCampPerformanceCenter(info?.campId),
      progress: Math.min(1, Math.max(0, elapsed / durationMs)),
      imageId: this.campUpgradeConfig.performanceImage || null
    };
  }

  /**
   * 绘制升级演出（renderWorldOverlay 调用；锚点 = 营地中心，2.5D 地面椭圆环）：
   * 配置 performanceImage 时按图片播放（放大淡出），缺省播放内置金环扩散 + 尘土升腾动画。
   * 纯 canvas 原语（无逐帧渐变/shadowBlur），开销与可见元素数线性。
   */
  _drawUpgradePerformance(ctx, camera, performance) {
    const center = performance?.center;
    if (!center) return;
    const screen = camera.worldToScreen?.(center.x, center.y);
    if (!screen) return;
    const progress = Math.min(1, Math.max(0, Number(performance?.progress) || 0));
    const imageId = performance?.imageId;
    const image = imageId ? this.scene.assetManager?.getImage?.(imageId) : null;
    if (image) {
      const size = 96 + 64 * progress;
      ctx.globalAlpha = Math.max(0, 1 - progress * 0.9);
      ctx.drawImage(image, screen.x - size / 2, screen.y - size * 0.75, size, size);
      ctx.globalAlpha = 1;
      return;
    }
    for (let ring = 0; ring < 2; ring += 1) {
      const phase = Math.min(1, Math.max(0, progress * 1.4 - ring * 0.35));
      if (phase <= 0 || phase >= 1) continue;
      const radius = 18 + 90 * phase;
      ctx.strokeStyle = `rgba(240, 208, 128, ${((1 - phase) * 0.85).toFixed(3)})`;
      ctx.lineWidth = 3 - 1.5 * phase;
      ctx.beginPath();
      ctx.ellipse(screen.x, screen.y, radius, radius * 0.6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let puff = 0; puff < 5; puff += 1) {
      const phase = (progress * 1.6 + puff * 0.23) % 1;
      const px = screen.x + Math.sin(puff * 2.4 + progress * 6) * (14 + 26 * phase);
      const py = screen.y - 10 - 64 * phase;
      ctx.fillStyle = `rgba(214, 196, 156, ${((1 - phase) * 0.55).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, 3 + 4 * phase, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** 取运行时蓝图实例化服务（由 SanguoWorldRuntimeCoordinator 注入）。 */
  _getBlueprintRuntimeService() {
    const scene = this.scene;
    return scene.sanguoWorldRuntimeCoordinator?.blueprintRuntimeService
      || scene.blueprintRuntimeService
      || null;
  }

  /**
   * 营地蓝图内容同步（§2.2）：blueprint 模式下按当前等级实例化/升级到场景；
   * template 模式（S02 等）仍由模板事实门驱动，不重复生成。
   */
  async _syncCampBlueprintInstance(campId, level, { silent = false, skipObjectKeys = null } = {}) {
    if (this._blueprintContentMode !== 'blueprint') {
      return { ok: true, skipped: true, reason: 'templateMode' };
    }
    const service = this._getBlueprintRuntimeService();
    if (!service) return { ok: false, code: 'blueprintRuntimeUnavailable' };
    const id = this._resolveCampId(campId);
    if (!id) return { ok: false, code: 'campUnavailable' };
    const instanceId = `camp:${id}`;
    const ledger = this.scene.foodLedgerSystem;
    const camp = ledger?.getCamp?.(id) || null;
    const existing = service.getInstance(instanceId);
    const templateCampId = this.defaultCampId || 'camp.s02.field';
    const currentSceneId = this.scene.currentSceneId || null;
    // 实例所属场景 = 营地所属场景（跨场景升级 S02/S10 营地时不得把实例搬去当前场景）。
    const targetSceneId = existing?.sceneId || camp?.sceneId || currentSceneId || null;
    const site = id === templateCampId ? (this._campState()?.site || null) : null;
    const hasSiteWorld = site?.world && Number.isFinite(Number(site.world.x)) && Number.isFinite(Number(site.world.y));
    const hasCampPosition = camp?.position && Number.isFinite(Number(camp.position.x)) && Number.isFinite(Number(camp.position.y));
    let center = null;
    if (hasSiteWorld) center = { x: Number(site.world.x), y: Number(site.world.y) };
    else if (hasCampPosition) center = { x: Number(camp.position.x), y: Number(camp.position.y) };
    else if (existing?.center && Number.isFinite(Number(existing.center.x)) && Number.isFinite(Number(existing.center.y))) {
      center = { x: Number(existing.center.x), y: Number(existing.center.y) };
    } else if (!targetSceneId || targetSceneId === currentSceneId) {
      center = this.getCampCenter();
    }
    if (existing) {
      return service.upgradeInstance({
        instanceId,
        toLevel: level,
        center,
        sceneId: targetSceneId,
        spawn: true,
        skipObjectKeys
      });
    }
    if (!center) return { ok: false, code: 'campCenterUnavailable' };
    return service.instantiate({
      blueprintType: 'camp',
      level,
      instanceId,
      sceneId: targetSceneId,
      center,
      spawn: true,
      skipObjectKeys
    });
  }

  /** 任务建成键 → 蓝图 skipObjectKeys（无映射命中返回 null，不产生空 skip）。 */
  _resolveBlueprintSkipKeys(taskBuiltKeys = null) {
    if (!Array.isArray(taskBuiltKeys) || taskBuiltKeys.length === 0) return null;
    const skip = new Set();
    for (const key of taskBuiltKeys) {
      for (const objectKey of TASK_BUILT_BLUEPRINT_SKIP_KEYS[key] || []) skip.add(objectKey);
    }
    return skip.size > 0 ? [...skip] : null;
  }

  /**
   * 按蓝图等级直接设定某营地等级并套用对应蓝图布局（固定工位等已付材料后的结算入口；不扣资源）。
   * 用于 S10 四件套工事完成后营地直接套用 L2 蓝图布局（对比叠加：任务已建成的对象不重复生成）。
   * @param {string} campId - 营地 id（跨场景可用）
   * @param {number} level - 目标蓝图等级
   * @param {{silent?:boolean, taskBuiltKeys?:string[]}} [options]
   *        taskBuiltKeys：任务/固定工位已建成的建筑键（campfire/arrowTower 等），映射为蓝图 skip 对象。
   */
  applyCampLevelByBlueprint(campId, level, { silent = false, taskBuiltKeys = null } = {}) {
    const ledger = this.scene.foodLedgerSystem;
    const id = this._resolveCampId(campId);
    if (!ledger?.getCamp || !id) return { ok: false, code: 'campUnavailable' };
    const camp = ledger.getCamp(id);
    if (!camp) return { ok: false, code: 'unknownCamp' };
    const targetLevel = Math.max(1, Math.floor(Number(level) || 1));
    const blueprint = this.getCampBlueprint(targetLevel);
    ledger.registerCamp({
      campId: id,
      level: targetLevel,
      stock: null,
      ownerArmyId: camp.ownerArmyId != null ? camp.ownerArmyId : (this._getPlayerArmyId?.() || null),
      ownerFactionId: camp.ownerFactionId || 'player',
      extraCapacity: null,
      garrisonCapacity: null,
      baseCapacity: blueprint?.capacity?.food != null ? Math.floor(Number(blueprint.capacity.food)) : null
    });
    this._syncCampCapacityFor(id, { level: targetLevel });
    // 直接套用对应等级蓝图布局（对比叠加）：任务/固定工位已建成的对象记入实例 skip，
    // 其余蓝图对象全部落位；跨场景（实例不在当前场景）由服务 deferred，读档对账补齐。
    if (this._blueprintContentMode === 'blueprint') {
      const skipObjectKeys = this._resolveBlueprintSkipKeys(taskBuiltKeys);
      this._beginUpgradePerformance(id, targetLevel);
      void this._syncCampBlueprintInstance(id, targetLevel, { silent, skipObjectKeys }).then(() => {
        this._syncCampCapacityFor(id, { level: targetLevel });
      }).catch(error => {
        console.warn('[CampFoundationFlow] 营地蓝图布局套用失败', error);
      });
    }
    if (!silent) {
      this.scene._showScreenTip?.(`营地按蓝图达到「${blueprint?.name || `L${targetLevel}`}」（L${targetLevel}）。`, { title: '营地等级' });
    }
    return { ok: true, campId: id, level: targetLevel, blueprintId: blueprint?.id || null };
  }

  /** 营地等级事实初始化（读档/进场景时补齐老档缺失的 s02CampL2/L3 字段，模板 false 门依赖）。 */
  _ensureCampLevelFlags() {
    if (this._campLevelFlagsInitialized === true) return;
    const scene = this.scene;
    const blackboard = scene.gameLoader?.blackboard;
    const story = blackboard?.get?.('storyState') || null;
    if (!blackboard || !story) return;
    if (story.s02CampLaid !== true) return;
    this._campLevelFlagsInitialized = true;
    if (story.s02CampL2 !== undefined && story.s02CampL3 !== undefined) return;
    blackboard.set('storyState', {
      ...story,
      s02CampL2: story.s02CampL2 === true,
      s02CampL3: story.s02CampL3 === true
    });
  }

  /** 蓝图模式营地实例对账：读档/旧档缺失 blueprintInstances 时按粮账等级补实例化（幂等一次）。 */
  _reconcileBlueprintCampInstance() {
    if (this._blueprintContentMode !== 'blueprint' || this._blueprintInstanceReconciled === true) return;
    const scene = this.scene;
    const service = this._getBlueprintRuntimeService();
    if (!service) return;
    const id = this._resolveCampId(null);
    const camp = scene.foodLedgerSystem?.getCamp?.(id);
    if (!camp || this.isCampReady() !== true) return;
    const currentSceneId = scene.currentSceneId || null;
    if (camp.sceneId && currentSceneId && camp.sceneId !== currentSceneId) return;
    this._blueprintInstanceReconciled = true;
    if (service.getInstance(`camp:${id}`)) return;
    void this._syncCampBlueprintInstance(id, Math.max(1, Math.floor(Number(camp.level) || 1))).catch(error => {
      console.warn('[CampFoundationFlow] 营地蓝图实例对账失败', error);
    });
  }

  /** 剧情自动升级对账（S02 战后营地交接 → L2；幂等）。 */
  _reconcileStoryLevelUpgrade() {
    const cfg = this.storyLevelUpgrade;
    if (!cfg || this._campUpgradeBusy === true) return;
    const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    const values = Array.isArray(cfg.values) ? cfg.values : [cfg.value ?? true];
    const matched = values.includes(story[cfg.factKey]);
    if (!matched) return;
    const campId = cfg.campId || this._resolveCampId(null);
    const ledger = this.scene.foodLedgerSystem;
    if (!ledger?.getCamp?.(campId)) return;
    const currentLevel = this.getCampLevel(campId);
    const targetLevel = Math.max(1, Math.floor(Number(cfg.toLevel) || 2));
    const content = this._levelContent?.[String(targetLevel)] || null;
    const verifyFact = content?.verifyFact ? story[content.verifyFact] === true : true;
    // 旧“庇护所→营帐”单独施工链可能已把粮账等级推到 2 但未执行 L2 模板内容；
    // 交接对账需同时核对等级与等级事实，缺内容时仅补内容（不重复扣费/不跳到 L3）。
    if (currentLevel >= targetLevel) {
      if (verifyFact || !content) {
        this._storyUpgradeAttempted = true;
        return;
      }
      if (this._storyUpgradeAttempted === true) return;
      this._storyUpgradeAttempted = true;
      void this._applyLevelContent(campId, targetLevel, content, { silent: false }).then(() => {
        this._syncCampCapacityFor(campId, { level: targetLevel });
      }).catch(error => {
        this._storyUpgradeAttempted = false;
        console.warn('[CampFoundationFlow] 剧情等级内容补落失败', error);
      });
      return;
    }
    if (this._storyUpgradeAttempted === true) return;
    this._storyUpgradeAttempted = true;
    void Promise.resolve(this.requestCampUpgrade({
      campId,
      storyAuto: true,
      silent: false
    })).then(result => {
      if (result?.ok !== true) this._storyUpgradeAttempted = false;
    }).catch(() => { this._storyUpgradeAttempted = false; });
  }

  /** 紧急升级弹窗提示：军团濒饿或士气 < 50 且升级有缺口时自动打开营地面板。 */
  _checkEmergencyUpgradePrompt() {
    const now = Date.now();
    const cooldown = Math.max(0, Number(this.campUpgradeConfig.emergencyPromptCooldownMs) || 60000);
    if (now - this._lastEmergencyPromptAt < cooldown) return;
    const ledger = this.scene.foodLedgerSystem;
    if (!ledger?.getCamp) return;
    const campId = this._resolveCampId(null);
    const camp = ledger.getCamp(campId);
    if (!camp) return;
    const snapshot = this.getCampUpgradeSnapshot({ campId });
    if (!snapshot?.emergencyEligible) return;
    this._lastEmergencyPromptAt = now;
    const panel = this.scene.context?.ui?.campBuild;
    if (panel?.open && panel.visible !== true) {
      panel.open();
      this.scene._showScreenTip?.(
        `军情紧急：军团粮草/士气告急，可远程直接调拨营地升级物资（运费 ${snapshot.transportFee} 铜钱）。`,
        { title: '紧急调拨' }
      );
    }
  }

  /** 自动循环运输路线登记（轻 SLG 的自动运输档位：无路由时可配置源营地→目标营地）。 */
  registerAutoTransportRoute(route = {}) {
    const targetCampId = String(route.targetCampId || route.campId || this.campId || '').trim();
    const sourceCampId = String(route.sourceCampId || '').trim();
    if (!targetCampId || !sourceCampId || sourceCampId === targetCampId) {
      return { ok: false, code: 'invalidTransportRoute' };
    }
    const entries = route.entries && typeof route.entries === 'object'
      ? Object.fromEntries(Object.entries(route.entries)
        .map(([key, amount]) => [key, Math.max(0, Math.floor(Number(amount) || 0))])
        .filter(([, amount]) => amount > 0))
      : null;
    if (!entries || Object.keys(entries).length === 0) return { ok: false, code: 'entriesRequired' };
    this._loadAutoTransportRoutes();
    const existing = this._autoTransportRoutes.find(item => item.targetCampId === targetCampId && item.sourceCampId === sourceCampId);
    if (existing) Object.assign(existing, { entries, enabled: route.enabled !== false });
    else this._autoTransportRoutes.push({ sourceCampId, targetCampId, entries, enabled: route.enabled !== false });
    this._persistAutoTransportRoutes();
    return { ok: true, route: { sourceCampId, targetCampId, entries } };
  }

  _loadAutoTransportRoutes() {
    if (this._autoTransportRoutesLoaded === true) return;
    this._autoTransportRoutesLoaded = true;
    const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    if (Array.isArray(story.campTransportRoutes)) {
      this._autoTransportRoutes = story.campTransportRoutes.map(route => ({
        sourceCampId: String(route.sourceCampId || ''),
        targetCampId: String(route.targetCampId || ''),
        entries: { ...(route.entries || {}) },
        enabled: route.enabled !== false
      })).filter(route => route.sourceCampId && route.targetCampId);
    }
  }

  _persistAutoTransportRoutes() {
    const blackboard = this.scene.gameLoader?.blackboard;
    if (!blackboard?.set) return;
    const story = blackboard.get('storyState') || {};
    blackboard.set('storyState', {
      ...story,
      campTransportRoutes: this._autoTransportRoutes.map(route => ({
        sourceCampId: route.sourceCampId,
        targetCampId: route.targetCampId,
        entries: { ...(route.entries || {}) },
        enabled: route.enabled !== false
      }))
    });
  }

  /** 运输操作幂等键（含 boot nonce，读档重进不撞旧账本）。 */
  _transportOperationId(kind, detail = '') {
    this._transportSequence += 1;
    return `camp-transport:${kind}:${detail}:${this._transportNonce}:${this._transportSequence}`;
  }

  /**
   * 跨场景运输遇袭判定（运费之外的风险成本）：按配置概率损失部分货物
   * （每堆至少保留 1 件；数量为 1 的堆不掉）。返回实际送达/损失清单。
   */
  _resolveTransportAmbush(entries = {}) {
    const normalized = {};
    for (const [key, amount] of Object.entries(entries && typeof entries === 'object' ? entries : {})) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty > 0) normalized[key] = qty;
    }
    const chance = Math.max(0, Math.min(1, Number(this.campUpgradeConfig.transportAmbushChance) || 0));
    const empty = { ambushed: false, entries: normalized, lost: {}, lostTotal: 0 };
    if (Object.keys(normalized).length === 0 || chance <= 0) return empty;
    const roll = Math.max(0, Math.min(1, Number(this._campTransportRng()) || 0));
    if (roll >= chance) return empty;
    const ratio = Math.max(0, Math.min(1, Number(this.campUpgradeConfig.transportAmbushLossRatio) || 0));
    const delivered = {};
    const lost = {};
    let lostTotal = 0;
    for (const [key, qty] of Object.entries(normalized)) {
      const loss = Math.min(qty - 1, Math.max(0, Math.floor(qty * ratio)));
      if (loss > 0) {
        lost[key] = loss;
        lostTotal += loss;
      }
      const remain = qty - loss;
      if (remain > 0) delivered[key] = remain;
    }
    return { ambushed: true, entries: delivered, lost, lostTotal };
  }

  _notifyTransportAmbush({ sourceCampId, targetCampId, lost = {} } = {}) {
    const desc = Object.entries(lost).map(([key, qty]) => `${key}×${qty}`).join('、');
    if (!desc) return;
    this.scene.gameLoader?.triggerSystem?.fire?.('camp.transportAmbushed', {
      sourceCampId, targetCampId, lost: { ...lost }
    });
    const now = Date.now();
    if (now - this._lastTransportAmbushTipAt < 4000) return;
    this._lastTransportAmbushTipAt = now;
    this.scene._showScreenTip?.(
      `运输队途中遇袭：货物损失 ${desc}（已送达剩余部分，运费照扣）。`,
      { title: '粮道遇袭' }
    );
  }

  /** 手动单趟运输（源营地→目标营地，扣运费；遇袭按概率损耗；成功即到账，便于跨场景战略调度）。 */
  requestCampManualTransport({ sourceCampId = null, targetCampId = null, entries = null } = {}) {
    const ledger = this.scene.foodLedgerSystem;
    const from = String(sourceCampId || '').trim();
    const to = String(targetCampId || this._resolveCampId(null) || '').trim();
    if (!ledger?.takeFromCamp || !ledger?.addCampStock) return { ok: false, code: 'campLedgerUnavailable' };
    if (!from || !to || from === to) return { ok: false, code: 'invalidTransportRoute' };
    const normalized = {};
    for (const [key, amount] of Object.entries(entries && typeof entries === 'object' ? entries : {})) {
      const qty = Math.max(0, Math.floor(Number(amount) || 0));
      if (qty > 0) normalized[key] = qty;
    }
    if (Object.keys(normalized).length === 0) return { ok: false, code: 'entriesRequired' };
    if (!ledger.getCamp?.(from) || !ledger.getCamp?.(to)) return { ok: false, code: 'unknownCamp' };
    const total = Object.values(normalized).reduce((sum, value) => sum + value, 0);
    const fee = this.computeCampTransportFee(total);
    const taken = ledger.takeFromCamp({
      campId: from,
      entries: normalized,
      operationId: this._transportOperationId('manual-take', `${from}->${to}`)
    });
    if (taken?.ok !== true) return { ok: false, code: taken?.code || 'insufficientCampStock' };
    const ambush = this._resolveTransportAmbush(normalized);
    const hasDelivered = Object.keys(ambush.entries).length > 0;
    const added = hasDelivered
      ? ledger.addCampStock({
        campId: to,
        entries: ambush.entries,
        operationId: this._transportOperationId('manual-add', `${from}->${to}`)
      })
      : { ok: true };
    if (added?.ok !== true) {
      ledger.addCampStock({
        campId: from,
        entries: normalized,
        operationId: this._transportOperationId('manual-refund', `${from}->${to}`)
      });
      return { ok: false, code: added?.code || 'campCapacityExceeded' };
    }
    const charged = fee > 0 ? this._chargeCampTransportFee(fee, to) : { paid: 0 };
    if (ambush.ambushed) this._notifyTransportAmbush({ sourceCampId: from, targetCampId: to, lost: ambush.lost });
    return {
      ok: true,
      sourceCampId: from,
      targetCampId: to,
      entries: normalized,
      delivered: ambush.entries,
      lost: ambush.lost,
      ambushed: ambush.ambushed,
      fee: charged.paid || 0
    };
  }

  /**
   * 手动单趟运输补齐升级缺口（升级面板「单趟运输」档位）：
   * 从源营地现有库存按缺口逐项装车（有多少运多少），运费/遇袭走同一运输通道；
   * 不自动升级——补满后由玩家点击「升级」。
   */
  requestCampManualTransportForUpgrade({ campId = null, sourceCampId = null } = {}) {
    const scene = this.scene;
    const snapshot = this.getCampUpgradeSnapshot({ campId });
    if (!snapshot) return { ok: false, code: 'campUnavailable' };
    if (!snapshot.nextLevel) return { ok: false, code: 'maxCampLevel' };
    if (snapshot.missingTotal <= 0) {
      scene._showScreenTip?.('当前营地仓库已满足升级资源，可直接升级。', { title: '单趟运输' });
      return { ok: false, code: 'noMissingResources' };
    }
    const source = sourceCampId || snapshot.autoRouteSourceId;
    if (!source) {
      scene._showScreenTip?.('没有其他营地持有本次升级缺口资源。', { title: '单趟运输' });
      return { ok: false, code: 'noTransportSource' };
    }
    const sourceCamp = scene.foodLedgerSystem?.getCamp?.(source);
    if (!sourceCamp) return { ok: false, code: 'unknownCamp' };
    const entries = {};
    for (const entry of snapshot.costs || []) {
      if (!(entry.missing > 0)) continue;
      const have = Math.max(0, Math.floor(Number(sourceCamp.stock?.[entry.key]) || 0));
      const take = Math.min(entry.missing, have);
      if (take > 0) entries[entry.key] = take;
    }
    if (Object.keys(entries).length === 0) {
      scene._showScreenTip?.('源营地没有本次升级缺口资源。', { title: '单趟运输' });
      return { ok: false, code: 'noTransportSourceStock' };
    }
    const result = this.requestCampManualTransport({
      sourceCampId: source,
      targetCampId: snapshot.campId,
      entries
    });
    if (result?.ok === true) {
      const lostDesc = result.ambushed
        ? `，途中遇袭损失 ${Object.entries(result.lost || {}).map(([key, qty]) => `${key}×${qty}`).join('、')}`
        : '';
      scene._showScreenTip?.(
        `已从 ${source} 单趟运输至 ${snapshot.campId}：${Object.entries(entries).map(([key, qty]) => `${key}×${qty}`).join('、')}${lostDesc}（运费 ${result.fee || 0} 铜钱）。`,
        { title: '单趟运输' }
      );
    }
    return result;
  }

  /** 自动循环运输推进（节流 1s；源营地→目标营地转移，扣运费，遇袭风险；缺货静默等待）。 */
  _processAutoTransportRoutes(deltaTime = 0) {
    this._loadAutoTransportRoutes();
    if (!Array.isArray(this._autoTransportRoutes) || this._autoTransportRoutes.length === 0) return;
    this._autoTransportClock += Math.max(0, Number(deltaTime) || 0);
    if (this._autoTransportClock < 1000) return;
    this._autoTransportClock = 0;
    const ledger = this.scene.foodLedgerSystem;
    if (!ledger?.takeFromCamp || !ledger?.addCampStock) return;
    for (const route of this._autoTransportRoutes) {
      if (route.enabled === false) continue;
      const source = ledger.getCamp?.(route.sourceCampId);
      const target = ledger.getCamp?.(route.targetCampId);
      if (!source || !target) continue;
      const entries = {};
      for (const [key, want] of Object.entries(route.entries || {})) {
        const have = Math.max(0, Math.floor(Number(source.stock?.[key]) || 0));
        const take = Math.min(have, Math.max(0, Math.floor(Number(want) || 0)));
        if (take > 0) entries[key] = take;
      }
      if (Object.keys(entries).length === 0) continue;
      const total = Object.values(entries).reduce((sum, value) => sum + value, 0);
      const fee = this.computeCampTransportFee(total);
      const taken = ledger.takeFromCamp({
        campId: route.sourceCampId,
        entries,
        operationId: this._transportOperationId('auto-take', `${route.sourceCampId}->${route.targetCampId}`)
      });
      if (taken?.ok !== true) continue;
      const ambush = this._resolveTransportAmbush(entries);
      const hasDelivered = Object.keys(ambush.entries).length > 0;
      const added = hasDelivered
        ? ledger.addCampStock({
          campId: route.targetCampId,
          entries: ambush.entries,
          operationId: this._transportOperationId('auto-add', `${route.sourceCampId}->${route.targetCampId}`)
        })
        : { ok: true };
      if (added?.ok !== true) {
        // 目标仓满：退回源营地（避免吞货）
        ledger.addCampStock({
          campId: route.sourceCampId,
          entries,
          operationId: this._transportOperationId('auto-refund', `${route.sourceCampId}->${route.targetCampId}`)
        });
        continue;
      }
      if (fee > 0) this._chargeCampTransportFee(fee, route.targetCampId);
      if (ambush.ambushed) {
        this._notifyTransportAmbush({ sourceCampId: route.sourceCampId, targetCampId: route.targetCampId, lost: ambush.lost });
      }
    }
  }

  // ─── M1：营地落地 ────────────────────────────────────────────────────────

  /**
   * 营地落成 → 军营粮草容器入库（幂等；权威库在 FoodLedgerSystem 的营账上）。
   * @param {{x:number,y:number}|null} pos - 营地中心（世界坐标）
   * @param {{level?:number}} [options] - 营地等级（庇护所=1，军营营帐=2）
   */
  registerFieldCamp(pos = null, { level = 1 } = {}) {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    if (!ledger?.registerCamp) return null;
    const campId = this.campId || this.defaultCampId;
    const hasPos = pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y));
    const blueprint = this.getCampBlueprint(level);
    const result = ledger.registerCamp({
      campId,
      level,
      stock: null,
      // V3：营归玩家（ownerArmyId 优先，不靠 faction 判定）——归属军团 = companionRule.armyId
      ownerArmyId: this._getPlayerArmyId?.() || null,
      ownerFactionId: 'player',
      // 建筑蓝图声明的基础粮草上限（缺省回退旧线性公式）
      baseCapacity: blueprint?.capacity?.food != null ? Math.floor(Number(blueprint.capacity.food)) : null,
      // 营地落点（世界坐标）同步进粮账：大地图营地标与押运目标跟随实际选址营心，
      // 不再钉死在 game.project.json 的初始锚点。
      position: hasPos ? { x: Number(pos.x), y: Number(pos.y) } : null,
      sceneId: scene.currentSceneId || null
    });
    this.campId = campId;
    if (hasPos) {
      this.position = { x: Number(pos.x), y: Number(pos.y) };
    }
    // 营地 id/坐标回写宿主（S02 军粮转运等读 _campSupplyCampId 的既有消费方零改动）
    this._onCampRegistered?.(campId, this.position);
    // 营地归属军团必须同时进粮草账本，否则粮仓转运/粮草条军团段一律 armyUnavailable
    this._ensurePlayerArmy?.();
    scene.syncCampContainers?.();
    scene.syncWarLogisticsState?.();
    return result;
  }

  /**
   * 军团扎营命令完工入口（onConstructionComplete('camp') 分支委托）。
   * 全军 hold/营地中心归属 ArmyCommandSystem 施工链，这里只做落成编排。
   * @param {{x:number,y:number}} builtPos - 营地落成点
   */
  handleCampCompleted(builtPos) {
    const scene = this.scene;
    this.registerFieldCamp(builtPos);
    // 扎营选址并入营地状态（2026-12-11 选址）：世界营心+外形+半径随 storyState.s02Camp.site
    // 持久化——M3 模板实例化/程序化栅栏的唯一锚点；读档重放按此重立。
    if (this._campSiteChoice) {
      this._setCampState({ site: cloneData(this._campSiteChoice) });
    }
    // 营地等级事实初始化（模板 spawnWhen 的 false 门需要显式字段存在）
    try {
      const blackboard = scene.gameLoader?.blackboard;
      const story = blackboard?.get?.('storyState') || null;
      if (blackboard && story && story.s02CampL2 === undefined) {
        blackboard.set('storyState', { ...story, s02CampL2: false, s02CampL3: false });
      }
    } catch (error) { /* 忽略 */ }
    // M4：制皮架子工位随扎营播种（结构仅数据；视觉为 camp-tanning-rack placement，
    // 工位解析走 structures→stations 既有约定，与 upgradeCamp 播种铁匠铺同款）
    try {
      scene.constructionSystem?.seedStructures?.([
        { siteId: 'site.s02.tannery', definitionId: 'construction.camp.tannery' }
      ]);
    } catch (error) {
      console.warn('[CampFoundationFlow] 制皮工位播种失败', error);
    }
    // M5：营地容量对账（剧情粮仓计入粮仓数；帅帐 level 提升驻军容量）
    this._syncCampCapacity();
    // 程序化栅栏（2026-12-11 D4-A）：按选址外形/半径成圈，替代「8 秒后 20 段固定营栅」演出；
    // walls 事实随栅栏提交（账本链保留，固定营栅 placement 已从场景废弃）
    this._buildCampSiteFence();
    if (this.campLaidTip) {
      scene._showScreenTip?.(this.campLaidTip.text, { title: this.campLaidTip.title });
    }
    // 主动扎营落成 = 一次过夜休整：结算随军俘虏招降（同日幂等）。
    const recruited = scene.prisonerSystem?.recruitOvernight?.({
      armyId: scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.()
    });
    if (recruited?.ok === true && Number(recruited.processed) > 0) {
      scene._showScreenTip?.(
        `俘虏招降：成功 ${recruited.recruited} 人，逃跑 ${recruited.escaped} 人，剩余 ${recruited.remaining} 人。`,
        { title: '过夜招降' }
      );
    } else if (recruited?.code === 'legionFull') {
      scene._showScreenTip?.(recruited.message || '当前已达领兵上限，无法招降。', { title: '俘虏' });
    } else if (recruited?.code === 'insufficientResources') {
      scene._showScreenTip?.('军粮或军饷不足，今夜无法招降俘虏。', { title: '俘虏' });
    }
    this._runBatches();
    if (this._blueprintContentMode === 'blueprint') {
      void this._syncCampBlueprintInstance(this.campId, 1).catch(error => {
        console.warn('[CampFoundationFlow] 营地蓝图实例化失败', error);
      });
    }
    try {
      scene.gameLoader?.triggerSystem?.fire?.(this.campLaidEvent, { x: builtPos?.x, y: builtPos?.y });
    } catch (error) {
      console.warn(`[CampFoundationFlow] ${this.campLaidEvent} fire failed`, error?.message || error);
    }
  }

  /**
   * 程序化栅栏（2026-12-11 D4-A）：扎营落成按选址外形/半径一次成圈（不扣材料——
   * 扎营是剧情演出而非玩家营建），wood 材质、默认南门；营心=site.world（选址）
   * → getCampCenter 回退链（读档补圈落回 authored 锚）。幂等：fence.built 后跳过。
   * walls 事实随栅栏提交（固定营栅 placement 已废弃，流式不会再刷 20 段）。
   */
  _buildCampSiteFence() {
    const fence = this._campState()?.fence;
    if (fence?.built === true) return { ok: true, idempotent: true };
    const site = this._campState()?.site || null;
    const center = (site?.world && Number.isFinite(site.world.x) && Number.isFinite(site.world.y))
      ? { x: site.world.x, y: site.world.y }
      : this.getCampCenter();
    const radius = Math.max(140, Math.min(this.campRadius, Number(site?.radius) || 660));
    const level = Math.max(1, this.getCampLevel());
    const shapeId = this._resolveLegacySiteShapeId(level, site);
    const shape = this._resolveBlueprintFenceShape(level, shapeId);
    const styleKey = this._resolveBlueprintFenceStyleKey(level, shape);
    if (!styleKey) return { ok: false, code: 'fenceStyleUnavailable' };
    let ring;
    // 选址已产出最终环顶点（贴合地形/预览=落成）：直接消费，不在建圈时二次计算；
    // 旧档/无 vertices 的 site 走蓝图营型模板展开路径。
    const persistedVertices = Array.isArray(site?.vertices) ? site.vertices : null;
    if (persistedVertices && persistedVertices.length >= 3 && validateVertices(persistedVertices) === null) {
      const gateLimit = Math.max(1, Number(this.fenceConfig?.gateLimit) || DEFAULT_FENCE_GATE_LIMIT);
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
          : this._defaultGateEdges(
            persistedVertices,
            Math.max(1, Number(shape?.gateCount || this._getBlueprintFenceDefaults(level)?.gateCount || 1))
          )
      };
    } else {
      ring = this._resolveInitialRing(level, { shapeId, center, radius });
    }
    if (!ring.ok) {
      console.error('[CampFoundationFlow] 蓝图营型无法展开为合法栅栏环', { level, center, radius, shapeId });
      this.scene._showScreenTip?.(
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
    this._clearFenceEntities();
    this._spawnFenceEntities(fenceState);
    this._setCampState({ fence: cloneData(fenceState) });
    this._notifyFenceUpdated();
    void this._submitFact('story.s02.camp.walls').catch(error => {
      console.warn('[CampFoundationFlow] walls 事实提交失败', error?.message || error);
    });
    void this._requestCheckpoint('checkpoint.camp.fenceBuilt').catch(error => {
      console.warn('[CampFoundationFlow] 程序化栅栏检查点失败', error);
    });
    this.scene._showScreenTip?.(
      `营栅成圈：${this._fenceEntityCount()} 段栅栏与营门已经立起（圈上留有营门）。`,
      { title: '扎营' }
    );
    return { ok: true, center, shapeId, radius };
  }

  /** 立起批次：批内 退场→事实→spawn 顺序执行；批次间按 delayMs 演出间隔错开。 */  _runBatches() {
    for (const batch of this.batches) {
      const delayMs = Math.max(0, Math.floor(Number(batch?.delayMs) || 0));
      if (delayMs > 0) {
        this.scene.resourceScope?.setTimeout?.(() => {
          void this._runBatch(batch).catch(error => {
            console.warn('[CampFoundationFlow] 批次立起失败', batch?.fact, error);
          });
        }, delayMs);
      } else {
        void this._runBatch(batch).catch(error => {
          console.warn('[CampFoundationFlow] 批次立起失败', batch?.fact, error);
        });
      }
    }
  }

  async _runBatch(batch) {
    if (!batch?.fact) return;
    const placements = this.scene.context?.services?.placements;
    for (const tombstone of Array.isArray(batch.tombstones) ? batch.tombstones : []) {
      // 幂等退场：读档重入 placementNotFound 安全（S02 施粥桌退场同款）
      Promise.resolve(placements?.tombstonePlacement?.(tombstone.id, { reason: tombstone.reason }))
        .catch(() => {});
    }
    await this._submitFact(batch.fact);
    for (const group of Array.isArray(batch.groups) ? batch.groups : []) {
      await Promise.resolve(placements?.spawn?.({ group })).catch(error => {
        console.warn('[CampFoundationFlow] placement spawn failed', group, error);
      });
    }
  }

  /** 剧情事实提交（state.transaction；幂等由事务 when 门与 operationId 账本共同保证）。 */
  async _submitFact(definitionId) {
    const gateway = this.scene.sceneRuntime?.commandGateway;
    const actorRef = this.scene.playerEntity?.id;
    if (!gateway || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    return gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:${definitionId}:campfoundation:${++this._factSequence}`,
      payload: { definitionId }
    });
  }

  // ─── M1：庇护所 → 军营营帐升级链 ─────────────────────────────────────────

  /**
   * 升级入口（construction.command construction.start.s02 路由到此）：
   * 前置校验 → ConstructionSystem.start 材料托管开工；工期由场景 construction ticker 推进。
   * @param {{siteId?:string, definitionId?:string}} [params] - 触发器透传（以配置为准）
   */
  startBarracksTentUpgrade(params = {}) {
    const scene = this.scene;
    const config = this.tentUpgrade;
    if (!config) return { ok: false, code: 'tentUpgradeUnavailable' };
    // 蓝图内容模式：S02 营地 L1→L2 由战后「营地交接」一键升级（蓝图增量替换）推进，
    // 旧「小庇护所单独施工升营帐」会绕过蓝图差分并留下无实体营帐事实，入口统一关闭。
    if (this._blueprintContentMode === 'blueprint') {
      scene._showScreenTip?.('军营升级由战后营地交接统一推进，无需单独搭建营帐。', { title: '营地升级' });
      return { ok: true, status: 'blocked', code: 'campUpgradeByBlueprint' };
    }
    const construction = scene.constructionSystem;
    if (!construction) return { ok: false, code: 'constructionUnavailable' };
    const blackboard = scene.gameLoader?.blackboard;
    const story = blackboard?.get?.('storyState') || {};
    if (story[config.campLaidFact] !== true) {
      scene._showScreenTip?.('先完成扎营，营寨立起后才能升级营帐。', { title: '营寨未立' });
      return { ok: true, status: 'blocked', code: 'campNotLaid' };
    }
    if (story[config.builtFactKey] === true) {
      scene._showScreenTip?.('军营营帐已经立起。', { title: '营帐已升级' });
      return { ok: true, status: 'blocked', code: 'tentAlreadyBuilt' };
    }
    const siteId = config.siteId;
    if (construction.getStructure(siteId)) {
      scene._showScreenTip?.('军营营帐已经立起。', { title: '营帐已升级' });
      return { ok: true, status: 'blocked', code: 'tentAlreadyBuilt' };
    }
    const existing = construction.getPending(siteId);
    if (existing?.status === 'active') {
      // M6：再次交互=取消施工（材料全额退款，幂等；refundPending 走 retryRefund）——
      // 清偿 M1 遗留「无取消入口」；误触代价仅工期（材料不损失）
      const cancelResult = construction.cancel(siteId, 'playerCancelled');
      if (cancelResult?.ok === true) {
        scene._showScreenTip?.('营帐施工已取消，托管材料全额退回背包。', { title: '施工取消' });
        void this._requestCheckpoint('checkpoint.s02.barracksTentCancelled').catch(error => {
          console.warn('[CampFoundationFlow] 营帐取消检查点失败', error);
        });
        return { ok: true, status: 'cancelled', code: 'tentCancelled' };
      }
      scene._showScreenTip?.(
        `营帐施工进度 ${Math.floor(existing.progress * 100)}%，暂时无法取消（${cancelResult?.code || 'unknown'}）。`,
        { title: '正在施工' }
      );
      return { ok: true, status: 'blocked', code: 'tentConstructionActive', progress: existing.progress };
    }
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const attempt = Math.max(0, Math.floor(Number(story.s02Camp?.tentAttempts) || 0)) + 1;
    const operationId = `construction:s02:barracksTent:${attempt}`;
    const result = construction.start({
      characterId: scene.playerEntity?.id,
      inventory,
      definitionId: config.definitionId,
      siteId,
      operationId,
      context: { sceneId: scene.currentSceneId }
    });
    if (!result?.ok) {
      const messages = {
        materialsRequired: `材料不足：缺少 ${result.itemId} × ${result.quantity}。材料未扣除。`,
        proficiencyRequired: `营建熟练度不足：需要 ${result.required} 级，当前 ${result.actual} 级。材料未扣除。`,
        toolRequired: '缺少施工所需工具。材料未扣除。',
        toolReserved: '工具正在另一处施工中使用。材料未扣除。',
        invalidSite: '此处不允许升级营帐。材料未扣除。',
        siteOccupied: '军营营帐已经立起。'
      };
      scene._showScreenTip?.(
        messages[result.code] || `施工未开始：${result.code || 'unknown'}。材料未扣除。`,
        { title: '前置不足' }
      );
      return result;
    }
    if (blackboard) {
      blackboard.set('storyState', {
        ...story,
        s02Camp: { ...(story.s02Camp || {}), tentAttempts: attempt },
        lastCheckpointId: 'checkpoint.s02.barracksTentStart'
      });
    }
    scene._showScreenTip?.(
      `开始搭建军营营帐，预计 ${Math.ceil(result.duration)} 秒完成。`,
      { title: '升级营帐' }
    );
    return result;
  }

  /**
   * 施工终态结算（场景 construction ticker 在 update(dt) 产出 terminal 后委托）。
   * - 军营营帐（site.s02.barracks_tent）：事实 → tombstone 小庇护所 → spawn 营帐 → 营地升 2 级 → 检查点；
   * - 营地营建（site.camp.*）：storyState 位置 → spawn 建筑实体 → 检查点；
   * 检查点失败按 S10 施工终态同款整体回滚（材料/施工/剧情状态）。
   * @param {Array} terminalResults - ConstructionSystem.update 返回的终态数组
   * @param {Object|null} rollback - 场景 ticker 在终态前捕获的回滚快照
   * @returns {boolean} 是否消费了本流管理的终态
   */
  async handleCampConstructionTerminal(terminalResults, rollback = null) {
    if (!Array.isArray(terminalResults) || terminalResults.length === 0) return false;
    const scene = this.scene;
    const tentResult = this.tentUpgrade
      ? terminalResults.find(entry => (entry?.structure?.siteId || entry?.siteId) === this.tentUpgrade.siteId)
      : null;
    const buildResults = terminalResults.filter(entry => {
      const siteId = entry?.structure?.siteId || entry?.siteId || '';
      return typeof siteId === 'string' && siteId.startsWith('site.camp.')
        && entry?.status === 'completed';
    });
    if (!tentResult && buildResults.length === 0) return false;
    scene._constructionCheckpointBusy = true;
    let consumed = false;
    try {
      if (tentResult) {
        consumed = (await this._settleBarracksTent(tentResult, rollback)) || consumed;
      }
      if (buildResults.length > 0) {
        for (const result of buildResults) {
          const siteId = result?.structure?.siteId || result?.siteId;
          const info = this._campState()?.buildings?.[siteId];
          if (!info) continue;
          this._spawnCampBuildingEntity(siteId, info);
        }
        // M5：粮仓/营房落成 → 容量对账（粮仓+500 存储上限、营房+100 驻军容量）
        this._syncCampCapacity();
        scene._showScreenTip?.('营建完工，工事已经立起。', { title: '营建完成' });
        await this._requestCheckpoint('checkpoint.camp.buildingBuilt');
        consumed = true;
      }
      return consumed;
    } catch (error) {
      // 检查点/结算失败：材料、施工、剧情状态整体回滚（S10 施工终态同款）
      scene.s10ConstructionCoordinator?._restoreConstructionRollback?.(
        rollback, [`${tentResult?.operationId || ''}:refund`]
      );
      scene._showScreenTip?.(`营建结算失败：${error?.message || error}，材料与施工状态已回滚。`, {
        title: '保存失败'
      });
      return true;
    } finally {
      scene._constructionCheckpointBusy = false;
    }
  }

  /** 营帐升级终态结算（M1 逻辑原样内聚）。 */
  async _settleBarracksTent(result, rollback) {
    const scene = this.scene;
    const config = this.tentUpgrade;
    if (result?.status === 'refundPending') {
      scene._showScreenTip?.('施工已取消，但背包暂时无法容纳退回材料。清理空间后再次交互。', {
        title: '材料等待退回'
      });
      return true;
    }
    if (result?.status !== 'completed') {
      scene._showScreenTip?.(`营帐施工中断：${result?.code || 'cancelled'}。托管材料已退回。`, {
        title: '施工中断'
      });
      return true;
    }
    const factResult = await this._submitFact(config.tentFact);
    if (factResult?.ok !== true && factResult?.code !== 'preconditionFailed') {
      // 事实提交失败：材料/施工/剧情状态整体回滚（庇护所保持原样）
      scene.s10ConstructionCoordinator?._restoreConstructionRollback?.(
        rollback, [`${result.operationId}:refund`]
      );
      scene._showScreenTip?.(`营帐结算失败：${factResult?.code || 'unknown'}。材料与施工状态已回滚。`, {
        title: '结算失败'
      });
      return true;
    }
    // 外观换装：tombstone 先入存档链（随本次检查点落盘），spawn 幂等可重入
    await Promise.resolve(
      scene.context?.services?.placements?.tombstonePlacement?.(
        config.shelterPlacementId, { reason: 'barracksTentUpgraded' }
      )
    ).catch(error => {
      console.warn('[CampFoundationFlow] 庇护所退场失败（事实已提交，读档可对账）', error);
    });
    await Promise.resolve(
      scene.context?.services?.placements?.spawn?.({ group: config.tentGroup })
    ).catch(error => {
      console.warn('[CampFoundationFlow] 军营营帐生成失败（事实已提交，读档可对账）', error);
    });
    // 营地等级统一由建筑蓝图升级链（S02：战后营地交接）推进；旧营帐施工不再直接把
    // 粮账等级跳到 L2，仅完成营帐外观/事实切换，避免与 L2 模板内容门控错位。
    this._syncCampCapacityFor(this.campId || this.defaultCampId, {});
    scene._showScreenTip?.('军营营帐立起：庇护所升格为帅帐。', {
      title: '营帐落成'
    });
    await this._requestCheckpoint('checkpoint.s02.barracksTentBuilt');
    return true;
  }

  /** 检查点保存（失败由调用方回滚；S10 施工终态同款）。 */
  async _requestCheckpoint(checkpointId) {
    const saved = await this.scene.requestAutoSave?.({
      reason: 'checkpoint',
      checkpointId,
      sceneId: this.scene.currentSceneId
    });
    if (!saved?.ok) throw new Error(saved?.message || saved?.errors?.[0]?.message || 'checkpointFailed');
  }

  // ─── M2：营地营建（锚点吸附 + 栅栏环） ───────────────────────────────────

  /** storyState.s02Camp 只读写 helper（缺省补空结构）。 */
  _campState() {
    return this.scene.gameLoader?.blackboard?.get?.('storyState')?.s02Camp || null;
  }

  _setCampState(patch) {
    const blackboard = this.scene.gameLoader?.blackboard;
    if (!blackboard) return;
    const story = blackboard.get('storyState') || {};
    blackboard.set('storyState', {
      ...story,
      s02Camp: { ...(story.s02Camp || {}), ...patch },
      lastCheckpointId: patch.lastCheckpointId || story.lastCheckpointId
    });
  }

  /** 营地中心（世界坐标）：粮账登记位置优先 → 选址营心（读档）→ 宿主回退 → 玩家脚下兜底。 */
  getCampCenter() {
    if (this.position) return this.position;
    const siteWorld = this._campState()?.site?.world;
    if (siteWorld && Number.isFinite(Number(siteWorld.x)) && Number.isFinite(Number(siteWorld.y))) {
      return { x: Number(siteWorld.x), y: Number(siteWorld.y) };
    }
    const fallback = this._resolveCampCenterFallback?.();
    if (fallback && Number.isFinite(fallback.x) && Number.isFinite(fallback.y)) return { ...fallback };
    const transform = this.scene.playerEntity?.getComponent?.('transform');
    return transform?.position ? { x: transform.position.x, y: transform.position.y } : { x: 0, y: 0 };
  }

  /**
   * 营地半径（世界像素）：已选址/落成取实际生效半径（site.radius，含地形降档；施工中取已确认选址），
   * 否则取配置上限 campRadius。主将大旗影响范围等「与营地半径同大」的口径统一读此方法。
   */
  getCampRadius() {
    const site = this._campState()?.site || null;
    const chosen = Number(site?.radius ?? this._campSiteChoice?.radius);
    if (Number.isFinite(chosen) && chosen > 0) return chosen;
    return this.campRadius;
  }

  /** 营建总门：扎营完成（面板入口与选址校验共用）。 */
  isCampReady() {
    const story = this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
    return story[this.campLaidFact] === true;
  }

  /** 玩家是否身处营地范围内（政令页可用性判定：需营地内整备）。 */
  isPlayerInCamp() {
    if (this.isCampReady() !== true) return false;
    const playerPos = this.scene.playerEntity?.getComponent?.('transform')?.position;
    if (!playerPos) return false;
    return isInsideCampRadius({ x: playerPos.x, y: playerPos.y }, this.getCampCenter(), this.campRadius) === true;
  }

  /** 已建成（施工结构存在）的营地建筑计数：key = buildables.key（政令页已拥有计数）。 */
  countCompletedCampBuildings(key) {
    const buildings = this._campState()?.buildings || {};
    const construction = this.scene.constructionSystem;
    let count = 0;
    for (const [siteId, info] of Object.entries(buildings)) {
      if (info?.key !== key) continue;
      if (construction?.getStructure?.(siteId)) count += 1;
    }
    // 蓝图实例内容（如 L3 大营的训练场/箭塔）同样计入已拥有建筑：
    // 按 blueprintObjectKey 归一化匹配 buildable.key（camp-training-ground ↔ trainingGround），
    // 营帐对象（camp-barracks-tent）不计入 barracks。
    const normalizedKey = String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!normalizedKey) return count;
    try {
      const instanceId = `camp:${this.campId || this.defaultCampId || 'camp.s02.field'}`;
      const runtimePlacements = this.scene.context?.services?.placements?.getPlacements?.() || [];
      for (const placement of runtimePlacements) {
        if (placement?.blueprintInstanceId !== instanceId) continue;
        const objectKey = String(placement.blueprintObjectKey || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!objectKey || !objectKey.includes(normalizedKey)) continue;
        if (normalizedKey === 'barracks' && objectKey.includes('tent')) continue;
        count += 1;
      }
    } catch (error) { /* 运行时 placements 不可用时仅按营建账本计数 */ }
    return count;
  }

  /**
   * 营建面板数据快照（逐帧投影；CampBuildPanel 数据源）。
   * 建筑行含材料缺口预览与施工进度；栅栏区含材质/形状/半径与调整态。
   */
  getPanelSnapshot() {
    const scene = this.scene;
    const construction = scene.constructionSystem;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const campState = this._campState() || {};
    // viaDecree 的建筑（如营地箭塔）入口已迁至政令页，不在营建页列表重复出现
    const buildings = this.buildables.filter(buildable => buildable.viaDecree !== true).map(buildable => {
      const definition = construction?.getDefinition?.(buildable.definitionId) || null;
      const instances = Object.keys(campState.buildings || {})
        .filter(siteId => campState.buildings[siteId]?.key === buildable.key);
      const pendingSiteId = instances.find(siteId => construction?.getPending?.(siteId)?.status === 'active')
        || (this.buildMode?.kind === 'anchor' && this.buildMode.key === buildable.key
          ? 'placement' : null);
      const pending = pendingSiteId && pendingSiteId !== 'placement'
        ? construction?.getPending?.(pendingSiteId) : null;
      const costs = Array.isArray(definition?.costs) ? definition.costs.map(entry => ({
        itemId: entry.itemId,
        quantity: entry.quantity,
        owned: Math.max(0, Math.floor(Number(inventory?.getItemCount?.(entry.itemId)) || 0))
      })) : [];
      const missing = costs.some(entry => entry.owned < entry.quantity);
      return {
        key: buildable.key,
        name: definition?.name || buildable.name || buildable.key,
        costs,
        duration: Math.ceil(Number(definition?.duration) || 0),
        instances: instances.length,
        pendingProgress: pending ? pending.progress : null,
        disabled: missing === true || pending != null || this.buildMode != null,
        disabledReason: missing ? '材料不足' : (pending ? '施工中' : '')
      };
    });
    const fence = this._fenceSnapshot(campState);
    return {
      campReady: this.isCampReady(),
      buildMode: this.buildMode ? {
        kind: this.buildMode.kind,
        hint: this._buildModeHint()
      } : null,
      buildings,
      fence,
      campUpgrade: this.getCampUpgradeSnapshot({ campId: this.campId })
    };
  }

  /**
   * 解析当前生效的栅栏材质表（编辑器预览/内容库/运行时同源，2026-12-25 栅栏材质资产化）：
   * 内置 DEFAULT_FENCE_STYLES ← 工程内容库 `library.fenceStyles`（换美术/尺寸/血量只改内容库）
   * ← 本流 fenceConfig.styles（场景数值覆盖：costs 等）。内容库/配置引用变化时重建缓存。
   */
  _resolveFenceStyles() {
    const libraryStyles = this.scene.gameLoader?.project?.library?.fenceStyles || null;
    const runtimeStyles = this.fenceConfig?.styles || null;
    if (this._fenceStylesCache
      && this._fenceStylesLibraryRef === libraryStyles
      && this._fenceStylesConfigRef === runtimeStyles) {
      return this._fenceStylesCache;
    }
    this._fenceStylesLibraryRef = libraryStyles;
    this._fenceStylesConfigRef = runtimeStyles;
    this._fenceStylesCache = mergeFenceStyles(libraryStyles, runtimeStyles);
    return this._fenceStylesCache;
  }

  _fenceSnapshot(campState) {
    const config = this.fenceConfig;
    if (!config) return null;
    const built = campState.fence?.built === true;
    const adjusting = this.buildMode?.kind === 'fence-adjust';
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    const styles = Object.entries(this._resolveFenceStyles()).map(([key, style]) => {
      const costs = Array.isArray(style.costs) ? style.costs.map(entry => ({
        itemId: entry.itemId,
        quantity: entry.quantity,
        owned: Math.max(0, Math.floor(Number(inventory?.getItemCount?.(entry.itemId)) || 0))
      })) : [];
      const missing = costs.some(entry => entry.owned < entry.quantity);
      return { key, name: style.name, costs, missing };
    });
    const placing = this.buildMode?.kind === 'fence-place';
    const vertices = built ? (campState.fence.vertices || []) : this._fenceDraftVertices();
    return {
      styles,
      shape: this.buildMode?.kind === 'fence-place' ? this.buildMode.shape : 'circle',
      radius: this.buildMode?.kind === 'fence-place' ? this.buildMode.radius : Number(config.defaultRadius) || 220,
      built,
      placing,
      adjusting,
      gateCount: Array.isArray(campState.fence?.gates) ? campState.fence.gates.length : 0,
      gateLimit: Math.max(1, Number(config.gateLimit) || 2),
      vertexCount: vertices.length,
      selectedVertex: adjusting ? this.buildMode.selectedVertex : -1,
      hint: adjusting
        ? '左键点顶点选中→再点空地移动；点边上加点；点门位边切换营门；点空白取消选中。'
        : (placing ? '预览环随营地中心确定，左键世界确认开工，面板「取消」退出。' : null)
    };
  }

  _buildModeHint() {
    if (this.buildMode?.kind === 'anchor') {
      const buildable = this.buildables.find(entry => entry.key === this.buildMode.key);
      return `左键世界落点确认「${buildable?.name || this.buildMode.key}」位置（营地范围内自动吸附），面板「取消」退出。`;
    }
    if (this.buildMode?.kind === 'fence-place') return '左键世界确认按当前参数成圈，面板「取消」退出。';
    if (this.buildMode?.kind === 'fence-adjust') return '调整栅栏环顶点与门位，完成后点「完成调整」。';
    return '';
  }

  /** 打开/关闭营建面板（军营营帐交互入口路由到此）。 */
  toggleBuildPanel() {
    const panel = this.scene.context?.ui?.campBuild;
    if (!panel) {
      this.scene._showScreenTip?.('营建面板尚未装配。', { title: '营建' });
      return { ok: false, code: 'panelUnavailable' };
    }
    if (panel.visible === false && this.isCampReady() !== true) {
      this.scene._showScreenTip?.('先完成扎营，才能开始营建。', { title: '营寨未立' });
      return { ok: true, status: 'blocked', code: 'campNotLaid' };
    }
    panel.toggle();
    return { ok: true, visible: panel.visible };
  }

  /** 进入单体建筑选址模式（面板「选址」回调）。 */
  startBuildPlacement(key) {
    if (this.buildMode) return { ok: false, code: 'buildModeBusy' };
    const buildable = this.buildables.find(entry => entry.key === key);
    if (!buildable) return { ok: false, code: 'buildableUnknown' };
    this.buildMode = { kind: 'anchor', key };
    return { ok: true };
  }

  /** 进入栅栏成圈模式（面板「成圈」回调；材质由 styleKey 指定）。 */
  startFencePlacement(styleKey, { shape = 'circle', radius = null } = {}) {
    if (this.buildMode) return { ok: false, code: 'buildModeBusy' };
    if (!this._resolveFenceStyles()?.[styleKey]) return { ok: false, code: 'styleUnknown' };
    this.buildMode = {
      kind: 'fence-place',
      styleKey,
      shape: shape === 'square' ? 'square' : 'circle',
      radius: Math.max(80, Math.min(this.campRadius, Number(radius) || Number(this.fenceConfig.defaultRadius) || 220))
    };
    return { ok: true };
  }

  /** 调整成圈预设参数（面板形状/半径控件回调；仅在成圈模式生效）。 */
  setFenceDraft({ shape, radius } = {}) {
    if (this.buildMode?.kind !== 'fence-place') return { ok: false, code: 'notPlacing' };
    if (shape === 'circle' || shape === 'square') this.buildMode.shape = shape;
    if (Number.isFinite(Number(radius))) {
      this.buildMode.radius = Math.max(80, Math.min(this.campRadius, Number(radius)));
    }
    return { ok: true };
  }

  /** 进入栅栏调整模式（面板「调整布局」回调）。 */
  enterFenceAdjust() {
    if (this.buildMode) return { ok: false, code: 'buildModeBusy' };
    const fence = this._campState()?.fence;
    if (fence?.built !== true || !Array.isArray(fence.vertices)) {
      this.scene._showScreenTip?.('先成圈栅栏，才能调整布局。', { title: '栅栏' });
      return { ok: true, status: 'blocked', code: 'fenceNotBuilt' };
    }
    // 调整在草稿顶点上做，完成时一次性重建段实体与碰撞
    this.buildMode = {
      kind: 'fence-adjust',
      styleKey: fence.style,
      preset: fence.preset || this._campState()?.site?.shapeId || null,
      vertices: fence.vertices.map(entry => [...entry]),
      gateEdges: [...(fence.gates || [])],
      selectedVertex: -1
    };
    return { ok: true };
  }

  /** 完成/取消建造模式（面板按钮回调）。 */
  confirmBuildMode() {
    const mode = this.buildMode;
    if (!mode) return { ok: false, code: 'notInBuildMode' };
    if (mode.kind === 'fence-place') {
      const result = this._buildFenceRing(mode.styleKey, mode.shape, mode.radius);
      if (result?.ok === true) this.buildMode = null;
      return result;
    }
    if (mode.kind === 'fence-adjust') {
      const result = this._applyFenceAdjustment();
      if (result?.ok === true) this.buildMode = null;
      return result;
    }
    // anchor 模式：确认在世界点击时完成，面板按钮只退出
    this.buildMode = null;
    return { ok: true, cancelled: true };
  }

  cancelBuildMode() {
    this.buildMode = null;
    return { ok: true };
  }

  // ─── 营地选址模式（2026-12-11：扎营双入口统一——令旗交互 / 军团指令 camp 按钮） ───

  /**
   * 进入营地选址模式（2026-12-24 蓝图营型）：营型清单来自当前蓝图 fenceDefaults.shapes，
   * 默认「贴合地形」开、尺寸档默认中（660）；左键钉住 → 确认扎营。
   * 扎营前置（s02RevoltConfirmed 门控）由宿主把守，这里只挡重复模式与已立营地。
   */
  startCampSiteSelection({ source = 'command' } = {}) {
    if (this.buildMode) return { ok: false, code: 'buildModeBusy' };
    if (this.isCampReady() === true) return { ok: true, status: 'blocked', code: 'campAlreadyLaid' };
    const shapes = this.getCampSiteTemplates(Math.max(1, this.getCampLevel()));
    if (shapes.length === 0) {
      this.scene._showScreenTip?.('当前营地蓝图未定义营型（fenceDefaults.shapes），无法选址。', { title: '选址不可用' });
      return { ok: false, code: 'campShapesUnavailable' };
    }
    this._campSitePlanCache.clear();
    this.buildMode = {
      kind: 'camp-site',
      shapeId: shapes[0].id,
      radius: Math.min(660, this.campRadius),
      terrainFit: true,
      pinned: null,
      source
    };
    return { ok: true };
  }

  /** 当前等级蓝图的营型列表（fenceDefaults.shapes，规范化后）。 */
  _getBlueprintFenceShapes(level = null) {
    const defaults = this._getBlueprintFenceDefaults(level != null ? level : Math.max(1, this.getCampLevel()));
    const shapes = Array.isArray(defaults?.shapes) ? defaults.shapes : [];
    return shapes.filter(shape => (
      shape && typeof shape.id === 'string' && shape.id
      && shape.ringTemplate && typeof shape.ringTemplate === 'object'
    ));
  }

  /** 按 id 查找蓝图营型；显式指定 id 找不到返回 null（由调用方显式报错，不静默换形状）。 */
  _resolveBlueprintFenceShape(level, shapeId) {
    const shapes = this._getBlueprintFenceShapes(level);
    if (shapes.length === 0) return null;
    if (shapeId) return shapes.find(shape => shape.id === shapeId) || null;
    return shapes[0];
  }

  /** 旧档 site.shape → 蓝图营型 id（找不到同名/同预设时回退首个营型；已建成栅栏顶点不受影响）。 */
  _resolveLegacySiteShapeId(level, site) {
    const shapes = this._getBlueprintFenceShapes(level);
    if (shapes.length === 0) return null;
    const raw = typeof site?.shapeId === 'string' && site.shapeId
      ? site.shapeId
      : (typeof site?.shape === 'string' ? site.shape : '');
    const matched = raw
      ? shapes.find(shape => shape.id === raw || shape.preset === raw)
      : null;
    return matched?.id || shapes[0].id;
  }

  /** 营型模板清单（面板 chips 数据源；含归一化轮廓顶点供小图标绘制；按蓝图对象缓存）。 */
  getCampSiteTemplates(level = null) {
    const resolvedLevel = level != null ? level : Math.max(1, this.getCampLevel());
    const blueprint = this.getCampBlueprint(resolvedLevel);
    if (blueprint && this._campSiteTemplatesCache.has(blueprint)) {
      return this._campSiteTemplatesCache.get(blueprint);
    }
    const templates = this._getBlueprintFenceShapes(resolvedLevel).map(shape => ({
      id: shape.id,
      label: shape.label || shape.id,
      vertices: Array.isArray(shape.ringTemplate?.vertices)
        ? shape.ringTemplate.vertices
          .filter(entry => Array.isArray(entry) && Number.isFinite(Number(entry[0])) && Number.isFinite(Number(entry[1])))
          .map(entry => [Number(entry[0]), Number(entry[1])])
        : []
    }));
    if (blueprint) this._campSiteTemplatesCache.set(blueprint, templates);
    return templates;
  }

  /** 蓝图 fenceDefaults.style（或营型覆盖 style）解析为可用栅栏材质键。 */
  _resolveBlueprintFenceStyleKey(level = 1, shape = null) {
    const fenceDefaults = this._getBlueprintFenceDefaults(level);
    const candidate = shape?.style || fenceDefaults?.style;
    const styles = this._resolveFenceStyles();
    const preferredStyle = candidate && styles?.[candidate] ? candidate : null;
    return preferredStyle || (styles?.wood ? 'wood' : Object.keys(styles || {})[0]);
  }

  /** 调整选址草稿（面板营型/尺寸/贴合地形回调；仅选址模式生效）。 */
  setCampSiteDraft({ shapeId, radius, terrainFit } = {}) {
    if (this.buildMode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    const mode = this.buildMode;
    if (typeof shapeId === 'string' && shapeId) {
      const shapes = this._getBlueprintFenceShapes(Math.max(1, this.getCampLevel()));
      if (shapes.some(shape => shape.id === shapeId)) mode.shapeId = shapeId;
    }
    if (Number.isFinite(Number(radius))) {
      mode.radius = Math.max(140, Math.min(this.campRadius, Number(radius)));
    }
    if (typeof terrainFit === 'boolean') mode.terrainFit = terrainFit;
    this._campSitePlanCache.clear();
    return { ok: true };
  }

  /** 选址模式当前营心（钉住点优先；缺省吸附 10px 网格跟随指针，世界坐标）。 */
  getCampSiteCenter() {
    if (this.buildMode?.kind !== 'camp-site') return null;
    if (this.buildMode.pinned) return { ...this.buildMode.pinned };
    const mouse = this.scene.inputManager?.mouse;
    const camera = this.scene.camera;
    const world = mouse && camera?.screenToWorld ? camera.screenToWorld(mouse.x, mouse.y) : null;
    return world ? this._snapToGrid(world.x, world.y) : null;
  }

  _campSiteVertices(center) {
    return this._resolveCampSitePlan(center)?.vertices || [];
  }

  /** 地形自适应采样上下文：复用 SceneTerrainCollision 站立/阻挡判定（含树木/水池）+ 水体多边形。 */
  _getCampTerrainContext() {
    const scene = this.scene;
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
        if (this._pointInPolygon(x, y, waterSources[index].points)) return false;
      }
      for (let index = 0; index < terrainList.length; index += 1) {
        if (collision.isPositionBlocked(terrainList[index], x, y, { entityRadius: 0 })) return false;
      }
      return true;
    };
    return { terrains: terrainList, waterSources, sampleBuildable };
  }

  /**
   * 蓝图放置物的地面占地外扩（半宽 + 半纵深；底部中心锚点口径）：
   * 只按地面 footprint 判定是否落在栅栏环内——建筑精灵的立面高度朝屏幕上方延伸，
   * 后排建筑立面天然会高出/盖过北侧栅栏，不能把屏幕高度当作必须落在环内的占位。
   */
  _resolveBlueprintObjectExtent(obj) {
    const kind = obj?.kind || 'item';
    const registryKey = kind === 'building' ? 'buildings' : (kind === 'item' ? 'items' : null);
    let definition = null;
    try {
      const registry = registryKey ? this.scene.gameLoader?.getRegistry?.(registryKey) : null;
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

  /** 蓝图布局所有需落位放置物的相对占位点（相对营心，按蓝图对象缓存）：锚点 + 地面占地外扩九点。 */
  _getCampSiteRequiredSpecs(blueprint) {
    if (!blueprint || typeof blueprint !== 'object') return [];
    if (this._campRequiredSpecCache.has(blueprint)) return this._campRequiredSpecCache.get(blueprint);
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
          const extent = this._resolveBlueprintObjectExtent(obj);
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
    this._campRequiredSpecCache.set(blueprint, specs);
    return specs;
  }

  _getCampSiteRequiredPoints(level, center) {
    const blueprint = this.getCampBlueprint(level);
    const specs = this._getCampSiteRequiredSpecs(blueprint);
    return specs.map(([dx, dy]) => ({ x: center.x + dx, y: center.y + dy }));
  }

  /** 选址合法性的水源距离 + 阻挡校验（terrainFit 用可建谓词，否则沿用碰撞多边形采样）。 */
  _applyCampSiteValidity(plan, vertices, sampleBuildable = null) {
    const samples = [];
    for (let index = 0; index < vertices.length; index += 1) {
      const [ax, ay] = vertices[index];
      const [bx, by] = vertices[(index + 1) % vertices.length];
      samples.push([ax, ay], [(ax + bx) / 2, (ay + by) / 2]);
    }
    const sources = WaterSourceResolver.fromScene(this.scene);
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
    if (nearestDistance > this.waterNearRadius) {
      plan.ok = false;
      plan.code = 'waterTooFar';
      plan.reason = `离水源太远：营缘需在水源 ${this.waterNearRadius}px 内（当前 ${Math.round(nearestDistance)}px）`;
      return plan;
    }
    let blocked = false;
    if (typeof sampleBuildable === 'function') {
      blocked = samples.some(([sx, sy]) => !sampleBuildable(sx, sy));
    } else {
      const shapes = this.scene._terrainBinding?.getCollisionShapes?.() || [];
      blocked = shapes.some(shape => samples.some(([sx, sy]) => this._pointInPolygon(sx, sy, shape?.points || [])));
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
    const mode = this.buildMode;
    if (mode?.kind !== 'camp-site' || !center) {
      return { ok: false, code: 'notSelecting', reason: '未在选址模式', vertices: [], gates: [], requestedRadius: 0, appliedRadius: 0, downgraded: false, terrainFit: false, shapeId: null, shape: null, shapeLabel: '', templateVertices: [], styleKey: 'wood', waterPoint: null, waterDistance: null };
    }
    const level = Math.max(1, this.getCampLevel());
    const cacheKey = `${center.x},${center.y}|${mode.shapeId}|${mode.radius}|${mode.terrainFit === true ? 1 : 0}|${level}`;
    if (this._campSitePlanCache.has(cacheKey)) return this._campSitePlanCache.get(cacheKey);
    const defaults = this._getBlueprintFenceDefaults(level);
    const shape = this._resolveBlueprintFenceShape(level, mode.shapeId);
    const requestedRadius = Math.max(140, Math.min(this.campRadius, Number(mode.radius) || 660));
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
      styleKey: this._resolveBlueprintFenceStyleKey(level, shape),
      waterPoint: null,
      waterDistance: null
    };
    const remember = () => {
      if (this._campSitePlanCache.size > 256) this._campSitePlanCache.clear();
      this._campSitePlanCache.set(cacheKey, plan);
      return plan;
    };
    if (!shape || !shape.ringTemplate) {
      plan.code = 'campShapesUnavailable';
      plan.reason = '当前等级蓝图未定义可用营型（fenceDefaults.shapes）';
      return remember();
    }
    const gateLimit = Math.max(1, Number(this.fenceConfig?.gateLimit) || DEFAULT_FENCE_GATE_LIMIT);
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
      const terrain = this._getCampTerrainContext();
      sampleBuildable = terrain.sampleBuildable;
      const candidates = [requestedRadius];
      for (const tier of CAMP_SITE_RADIUS_TIERS) {
        if (tier < requestedRadius - 1e-6 && tier <= this.campRadius && !candidates.includes(tier)) candidates.push(tier);
      }
      candidates.sort((a, b) => b - a);
      const requiredPoints = this._getCampSiteRequiredPoints(level, center);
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
      gates = templateGates.length > 0 ? templateGates : this._defaultGateEdges(templateVertices, gateCount);
    }
    plan.vertices = vertices;
    plan.gates = gates;
    plan.appliedRadius = appliedRadius;
    plan.downgraded = appliedRadius < requestedRadius - 1e-6;
    this._applyCampSiteValidity(plan, vertices, sampleBuildable);
    return remember();
  }

  /** 选址合法性（ghost 钉住/确认共用）：返回完整规划（含 vertices/gates/降档信息与合法性）。 */
  _validateCampSite(center) {
    return this._resolveCampSitePlan(center);
  }

  /**
   * 确认扎营选址（面板「确认扎营」回调）：营心取钉住点（未钉住随指针）；
   * 校验通过返回落点（世界坐标）与最终环顶点/门位/生效半径——宿主转局部坐标走 campArmy，
   * 营寨内容平移与程序化栅栏由 M3 按 campState.site 消费（顶点即最终事实，建圈不再重算）。
   */
  confirmCampSite() {
    const mode = this.buildMode;
    if (mode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    const center = this.getCampSiteCenter();
    if (!center) return { ok: true, status: 'blocked', code: 'pointerUnavailable' };
    const plan = this._resolveCampSitePlan(center);
    if (plan.ok !== true) {
      this.scene._showScreenTip?.(plan.reason, { title: '营址不当' });
      return { ok: true, status: 'blocked', code: 'invalidSite', reason: plan.reason };
    }
    this.buildMode = null;
    this._campSiteChoice = {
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
    if (this.buildMode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    this.buildMode = null;
    this._campSitePlanCache.clear();
    return { ok: true };
  }

  /** 选址面板快照（CampSitePanel 数据源；未在选址模式返回 null）。 */
  getCampSiteSnapshot() {
    const mode = this.buildMode;
    if (mode?.kind !== 'camp-site') return null;
    const center = this.getCampSiteCenter();
    const plan = center ? this._resolveCampSitePlan(center) : null;
    const downgradeText = plan?.downgraded
      ? `地形受限，尺寸已自动由 ${plan.requestedRadius} 降为 ${plan.appliedRadius}（可关闭贴合地形改用原尺寸）`
      : '';
    return {
      shapeId: mode.shapeId,
      templates: this.getCampSiteTemplates(Math.max(1, this.getCampLevel())),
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
      hint: mode.pinned
        ? '营心已钉住（左键解除）。确认后全军开拔扎营。'
        : '移动鼠标预览营址；左键世界钉住营心，右键取消。营缘要靠近水源（水井/溪流）。'
    };
  }

  /**
   * 选址合法性（M2 三重校验）：营地半径内 + 未落在阻挡碰撞多边形内 + 不与既有营地
   * 建筑锚点过近（三件套/已建实体间距 ≥ 64px）。walkable 校验不做（场景 walkable
   * 数据非全覆盖，误拒风险大于收益；碰撞多边形命中已排除主要不可落点）。
   */
  isPlacementValid(x, y) {
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return false;
    const center = this.getCampCenter();
    if (isInsideCampRadius({ x, y }, center, this.campRadius) !== true) return false;
    const shapes = this.scene._terrainBinding?.getCollisionShapes?.() || [];
    const blocked = shapes.some(shape => this._pointInPolygon(Number(x), Number(y), shape?.points || []));
    if (blocked) return false;
    const occupied = [
      ...this._campBuildingEntities.values(),
      ...this._fenceEntities.map(entry => entry?.entity)
    ].map(entity => entity?.getComponent?.('transform')?.position)
      .filter(Boolean);
    return !occupied.some(position => Math.hypot(position.x - x, position.y - y) < 64);
  }

  _pointInPolygon(x, y, points) {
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
    return { x: Math.round(Number(x) / 10) * 10, y: Math.round(Number(y) / 10) * 10 };
  }

  /**
   * 确认单体建筑落点（选址模式世界左键回调）：storyState 记位 → ConstructionSystem.start
   * 材料托管开工 → 检查点。实例 site `site.camp.<key>:<n>` 支持同类多栋。
   */
  _confirmAnchorPlacement(x, y) {
    const scene = this.scene;
    const mode = this.buildMode;
    if (mode?.kind !== 'anchor') return { ok: false, code: 'notPlacing' };
    const buildable = this.buildables.find(entry => entry.key === mode.key);
    const construction = scene.constructionSystem;
    if (!buildable || !construction) return { ok: false, code: 'buildableUnknown' };
    const point = this._snapToGrid(x, y);
    if (this.isPlacementValid(point.x, point.y) !== true) {
      scene._showScreenTip?.('此处不可营建：需在营地范围内、避开障碍与既有建筑。', { title: '选址无效' });
      return { ok: true, status: 'blocked', code: 'placementInvalid' };
    }
    const campState = this._campState() || {};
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
    this._setCampState({ buildings: nextBuildings });
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const operationId = `construction:camp:${buildable.key}:${instanceCount + 1}`;
    const result = construction.start({
      characterId: scene.playerEntity?.id,
      inventory,
      definitionId: buildable.definitionId,
      siteId,
      operationId,
      context: { sceneId: scene.currentSceneId }
    });
    if (!result?.ok) {
      // 开工失败：撤销 storyState 位置记录（材料未扣）
      this._setCampState({ buildings: campState.buildings || {} });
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
    scene._showScreenTip?.(
      `${buildable.name || '建筑'}开工，预计 ${Math.ceil(result.duration)} 秒完成。`,
      { title: '营建开工' }
    );
    void this._requestCheckpoint('checkpoint.camp.buildingStarted').catch(error => {
      console.warn('[CampFoundationFlow] 营建开工检查点失败', error);
    });
    return { ok: true, siteId };
  }

  /** 营地建筑实体（S10 工事实体同款：definition.imageId + 配置尺寸 + BuildingComponent）。 */
  _spawnCampBuildingEntity(siteId, info) {
    const scene = this.scene;
    if (this._campBuildingEntities.has(siteId) && scene.entityStore?.all?.includes(this._campBuildingEntities.get(siteId))) {
      return this._campBuildingEntities.get(siteId);
    }
    const buildable = this.buildables.find(entry => entry.key === info?.key);
    const definition = scene.constructionSystem?.getDefinition?.(
      buildable?.definitionId || ''
    );
    const structure = scene.constructionSystem?.getStructure?.(siteId);
    if (!buildable || !definition) return null;
    const existing = this._campBuildingEntities.get(siteId);
    if (existing) {
      scene.entityStore?.remove?.(existing);
      try { existing?.destroy?.(); } catch (error) { /* best-effort */ }
    }
    const entity = scene.entityFactory?.createBuilding?.({
      id: `camp-building-${siteId.replace(/[.:]/g, '-')}`,
      name: definition.name,
      buildingType: buildable.buildingType || 'generic',
      position: { x: Number(info?.x) || 0, y: Number(info?.y) || 0 },
      maxHp: structure?.maxDurability || definition.maxDurability,
      hp: structure?.durability ?? structure?.maxDurability ?? definition.maxDurability,
      team: 'friendly',
      footprint: buildable.footprint || null,
      colliderRadius: buildable.colliderRadius || 0,
      controllable: buildable.controllable === true,
      imageId: definition.imageId,
      width: buildable.width || 96,
      height: buildable.height || 96
    });
    if (entity) {
      entity.tags = ['campBuilding', 'friendly'];
      entity.campSiteId = siteId;
      // M3 防御工事标记：敌方索敌目标池；箭塔（controllable）另标记 + 登记有人建筑席位
      entity.campDefense = true;
      if (buildable.controllable === true) entity.campTower = true;
      // M4 生产工位标记：E 制作入口（工位配方选择 UI）
      entity.campStationId = buildable.stationId || null;
      // M5 后勤标记：粮仓存取入口
      entity.campGranary = buildable.granary === true;
      scene.entityStore?.add?.(entity);
      this._campBuildingEntities.set(siteId, entity);
      if (buildable.controllable === true && scene.mannedStructureAdapter) {
        scene.mannedStructureAdapter.registerStructure(entity, {
          vehicleType: 'mannedStructure:campTower',
          seats: [
            { id: 'operator', role: 'gunner', offset: [0, -40] },
            { id: 'archer-1', role: 'gunner', offset: [0, -22] }
          ]
        });
      }
    }
    return entity;
  }

  /** 读档/进场对账：completed 的 site.camp.* 结构按 storyState 位置补实体（幂等）。 */
  _ensureCampBuildEntities() {
    const scene = this.scene;
    const construction = scene.constructionSystem;
    if (!construction || scene.currentSceneId !== 'S02') return;
    const buildings = this._campState()?.buildings || {};
    for (const structure of construction.getStructures()) {
      if (typeof structure?.siteId !== 'string' || !structure.siteId.startsWith('site.camp.')) continue;
      if (structure.status !== 'completed') continue;
      const info = buildings[structure.siteId];
      if (!info) continue;
      this._spawnCampBuildingEntity(structure.siteId, info);
    }
  }

  // ─── M2：栅栏环 ─────────────────────────────────────────────────────────

  /** 成圈模式草稿顶点（ghost 预览用；未在成圈模式时返回 null）。 */
  _fenceDraftVertices() {
    if (this.buildMode?.kind !== 'fence-place') return [];
    return buildRingVertices({
      shape: this.buildMode.shape,
      center: this.getCampCenter(),
      radius: this.buildMode.radius
    });
  }

  // ─── 蓝图 effects 运行时消费 ────────────────────────────────────────────────

  _blueprintEffects(level = null) {
    const targetLevel = Math.max(1, Math.floor(Number(level != null ? level : this.getCampLevel()) || 1));
    const effects = this.getCampBlueprint(targetLevel)?.effects;
    return effects && typeof effects === 'object' ? effects : null;
  }

  /** 营地蓝图是否解锁某工位（只在营地已就绪且该工位属于营地蓝图工位集合时生效）。 */
  isBlueprintStationUnlocked(stationId, level = null) {
    if (!stationId) return true;
    if (this.isCampReady() !== true) return true;
    const registry = this._getBlueprintRegistry();
    if (!registry) return true;
    const campBlueprints = registry.listByType('camp');
    const universe = new Set();
    for (const blueprint of campBlueprints) {
      const list = blueprint?.effects?.unlockedStations;
      if (Array.isArray(list)) for (const id of list) universe.add(String(id));
    }
    if (!universe.has(String(stationId))) return true;
    const effects = this._blueprintEffects(level);
    if (!effects || !Array.isArray(effects.unlockedStations)) return false;
    return effects.unlockedStations.includes(String(stationId));
  }

  /** 营地蓝图是否开放骑兵训练（无蓝图数据时回退旧行为允许）。 */
  isBlueprintCavalryTrainingAllowed(level = null) {
    if (this.isCampReady() !== true) return true;
    const effects = this._blueprintEffects(level);
    if (!effects) return true;
    return effects.cavalryTraining === true;
  }

  /** 营地蓝图是否解锁自动运输/脚夫后勤（无蓝图数据时回退旧行为允许）。 */
  isBlueprintLogisticsAllowed(level = null) {
    if (this.isCampReady() !== true) return true;
    const effects = this._blueprintEffects(level);
    if (!effects) return true;
    return effects.unlocksLogistics === true;
  }

  /** 安装 productionSystem.resolveStation 蓝图工位门（惰性一次；不影响非营地工位）。 */
  _ensureBlueprintEffectsGate() {
    if (this._blueprintEffectsGateInstalled === true) return;
    const production = this.scene.productionSystem;
    if (!production || typeof production.resolveStation !== 'function') return;
    if (production.__campBlueprintStationGate === true) {
      this._blueprintEffectsGateInstalled = true;
      return;
    }
    const previous = production.resolveStation;
    production.resolveStation = (stationId, options) => {
      if (this.isBlueprintStationUnlocked(stationId) !== true) {
        return { ok: false, code: 'blueprintStationLocked', stationId };
      }
      return previous.call(production, stationId, options);
    };
    production.__campBlueprintStationGate = true;
    this._blueprintEffectsGateInstalled = true;
  }

  /** 当前等级蓝图声明的默认人员/岗位配置（供岗位分配与 UI/后续系统读取）。 */
  getCampBlueprintStaff(level = 1) {
    const blueprint = this.getCampBlueprint(Math.max(1, Math.floor(Number(level) || 1)));
    return Array.isArray(blueprint?.staff) ? blueprint.staff.map(entry => ({ ...entry })) : [];
  }

  /** 当前等级蓝图某岗位人数上限（蓝图未定义 staff 时返回 null=不限制旧行为）。 */
  getCampBlueprintStaffCount(role, level = null) {
    const blueprint = this.getCampBlueprint(Math.max(1, Math.floor(Number(level != null ? level : this.getCampLevel()) || 1)));
    if (!blueprint || !Array.isArray(blueprint.staff) || blueprint.staff.length === 0) return null;
    const entry = blueprint.staff.find(item => item.role === role);
    return entry ? Math.max(0, Math.floor(Number(entry.count) || 0)) : 0;
  }

  /** 取当前等级蓝图的默认栅栏/营门配置（缺省 null）。 */
  _getBlueprintFenceDefaults(level = 1) {
    const blueprint = this.getCampBlueprint(Math.max(1, Math.floor(Number(level) || 1)));
    const defaults = blueprint?.fenceDefaults;
    return defaults && typeof defaults === 'object' ? defaults : null;
  }

  /** 成圈默认门位边（框架内核 BlueprintFenceGeometry，南门基准）：朝向既有营门/入口方向。 */
  _defaultGateEdge(vertices) {
    return defaultGateEdges(vertices, 1)[0];
  }

  /** 多营门默认门位：南门为基准，按边数均匀分布（受 fenceConfig.gateLimit 限制）。 */
  _defaultGateEdges(vertices, count = 1) {
    return defaultGateEdges(vertices, count, { gateLimit: Math.max(1, Number(this.fenceConfig?.gateLimit) || 2) });
  }

  _notifyFenceUpdated() {
    try {
      this._onFenceUpdated?.();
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
    const defaults = this._getBlueprintFenceDefaults(level);
    const gateLimit = Math.max(1, Number(this.fenceConfig?.gateLimit) || DEFAULT_FENCE_GATE_LIMIT);
    const shape = this._resolveBlueprintFenceShape(level, shapeId || this._resolveLegacySiteShapeId(level, null));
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
    const gates = templateGates.length > 0 ? templateGates : this._defaultGateEdges(vertices, gateCount);
    return { ok: true, vertices, gates };
  }

  /**
   * 主营门世界坐标（营地「即刻启程」交互与距离判定唯一口径）：
   * 由 fence.vertices + fence.gates 边中点直接计算（不依赖实体是否已生成），排除 breaches 中
   * 已破口的营门（全破时退回全部营门），取最靠南（y 最大）的一处。未建成/无有效门返回 null。
   */
  getPrimaryGateWorldPosition() {
    const fence = this._campState()?.fence;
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
    const fence = this._campState()?.fence;
    if (!fence || fence.built !== true) return { ok: false, skipped: true };
    const defaults = this._getBlueprintFenceDefaults(level);
    const styleKey = defaults?.style;
    if (!styleKey || !this._resolveFenceStyles()?.[styleKey] || fence.style === styleKey) {
      return { ok: true, changed: false };
    }
    const nextFence = { ...fence, style: styleKey };
    this._clearFenceEntities();
    this._spawnFenceEntities(nextFence);
    this._setCampState({ fence: cloneData(nextFence) });
    this._notifyFenceUpdated();
    return { ok: true, changed: true, style: styleKey };
  }

  /** 成圈确认（栅栏环一次成圈，不走 ConstructionSystem——材料直接扣，段即时立起）。 */
  _buildFenceRing(styleKey, shape, radius) {
    const scene = this.scene;
    const style = this._resolveFenceStyles()?.[styleKey];
    if (!style) return { ok: false, code: 'styleUnknown' };
    const vertices = buildRingVertices({ shape, center: this.getCampCenter(), radius });
    const gates = [this._defaultGateEdge(vertices)];
    const chargeResult = this._chargeMaterials(style.costs, 'build');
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
    this._clearFenceEntities();
    this._spawnFenceEntities(fenceState);
    this._setCampState({
      fence: cloneData(fenceState),
      lastCheckpointId: 'checkpoint.camp.fenceBuilt'
    });
    this._notifyFenceUpdated();
    scene._showScreenTip?.(
      `${style.name}成圈：${this._fenceEntityCount()} 段栅栏与营门已经立起（圈上留有营门）。`,
      { title: '栅栏成圈' }
    );
    void this._requestCheckpoint('checkpoint.camp.fenceBuilt').catch(error => {
      console.warn('[CampFoundationFlow] 栅栏成圈检查点失败', error);
    });
    return { ok: true };
  }

  /** 成本条目分类：currency.*（铜钱等）走战略物资账本，其余材料走背包物品。 */
  _isLedgerCostEntry(entry) {
    return String(entry?.itemId || '').startsWith('currency.');
  }

  /** 栅栏修复成本：配置优先（S02ArmyRescueFlow.fence.repairCosts），缺省兜底含铜钱+木材。 */
  _fenceRepairCosts(kind) {
    const configured = this.fenceConfig?.repairCosts?.[kind];
    if (Array.isArray(configured) && configured.length > 0) return configured;
    return kind === 'destroyed'
      ? [{ itemId: 'resource.wood', quantity: 6 }, { itemId: 'currency.copper', quantity: 30 }]
      : [{ itemId: 'resource.wood', quantity: 2 }, { itemId: 'currency.copper', quantity: 10 }];
  }

  /** 修复成本短标签（交互提示与缺料提示共用）：木×2·铜钱×10。 */
  _fenceRepairCostLabel(costs) {
    const labels = { 'resource.wood': '木', 'resource.iron': '铁', 'currency.copper': '铜钱' };
    return (Array.isArray(costs) ? costs : [])
      .map(entry => `${labels[entry.itemId] || entry.itemId}×${Math.max(0, Math.floor(Number(entry.quantity) || 0))}`)
      .join('·');
  }

  /** 战后才可修复栅栏：夜袭/战斗进行中不提供修理交互，避免边打边无限补墙。 */
  _canRepairFence() {
    if (this._isWarTime() === true) return false;
    return this.scene.combatSystem?.isInCombat?.() !== true;
  }

  _chargeMaterials(costs, purpose) {
    const scene = this.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const transactions = scene.inventoryTransactions;
    if (!inventory || !transactions) return { ok: false, code: 'inventoryUnavailable' };
    const list = (Array.isArray(costs) ? costs : [])
      .filter(entry => entry?.itemId && Math.floor(Number(entry.quantity) || 0) > 0)
      .map(entry => ({ itemId: entry.itemId, quantity: Math.floor(Number(entry.quantity) || 0) }));
    if (list.length === 0) return { ok: true, code: null, accepted: 0, entries: [] };
    // 预检：账本战略物资（铜钱等）与背包材料分别计数，缺料直接返回缺哪项/缺多少
    for (const entry of list) {
      const have = this._isLedgerCostEntry(entry)
        ? Number(inventory.getLedgerCount?.(entry.itemId)) || 0
        : Number(inventory.getItemCount?.(entry.itemId)) || 0;
      if (have < entry.quantity) {
        return { ok: false, code: 'insufficientItems', itemId: entry.itemId, quantity: entry.quantity, missing: entry.quantity - have };
      }
    }
    const baseOperationId = `camp:fence:${purpose}:${++this._fenceOpSequence}`;
    const ledgerEntries = list.filter(entry => this._isLedgerCostEntry(entry));
    const itemEntries = list.filter(entry => !this._isLedgerCostEntry(entry));
    if (ledgerEntries.length > 0) {
      const ledgerResult = transactions.commit({
        type: 'ledgerRemove',
        inventory,
        entries: ledgerEntries,
        operationId: `${baseOperationId}:ledger`
      });
      if (ledgerResult?.ok !== true) return ledgerResult;
    }
    if (itemEntries.length > 0) {
      const itemsResult = transactions.commit({
        type: 'batchRemove',
        inventory,
        entries: itemEntries,
        allowPartial: false,
        operationId: `${baseOperationId}:items`
      });
      if (itemsResult?.ok !== true) {
        // 背包材料扣除失败：退回已扣的账本物资，保证整笔成本原子性
        if (ledgerEntries.length > 0) {
          transactions.commit({
            type: 'ledgerAdd',
            inventory,
            entries: ledgerEntries,
            operationId: `${baseOperationId}:refund`
          });
        }
        return itemsResult;
      }
    }
    return { ok: true, code: null, accepted: list.length, entries: list };
  }

  /** 栅栏调整确认：校验草稿顶点 → 重建段实体与碰撞 → storyState → 检查点。 */
  _applyFenceAdjustment() {
    const scene = this.scene;
    const mode = this.buildMode;
    if (mode?.kind !== 'fence-adjust') return { ok: false, code: 'notAdjusting' };
    const fenceState = {
      built: true,
      style: mode.styleKey,
      preset: mode.preset || null,
      vertices: mode.vertices.map(entry => [entry[0], entry[1]]),
      gates: [...(mode.gateEdges || [])]
    };
    this._clearFenceEntities();
    this._spawnFenceEntities(fenceState);
    this._setCampState({
      fence: cloneData(fenceState),
      lastCheckpointId: 'checkpoint.camp.fenceAdjusted'
    });
    this._notifyFenceUpdated();
    scene._showScreenTip?.('栅栏布局已调整并立起。', { title: '栅栏调整' });
    void this._requestCheckpoint('checkpoint.camp.fenceAdjusted').catch(error => {
      console.warn('[CampFoundationFlow] 栅栏调整检查点失败', error);
    });
    return { ok: true };
  }

  /** 调整模式世界左键：顶点拾取/选中移动/边上加点/门位切换。 */
  _handleFenceAdjustClick(worldX, worldY) {
    const mode = this.buildMode;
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
        this.scene._showScreenTip?.('顶点已移动，栅栏将沿新折线重排。', { title: '栅栏调整' });
      } else {
        this.scene._showScreenTip?.('该位置会使栅栏段过短或重叠，换个更远的位置。', { title: '位置无效' });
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
    const gateLimit = Math.max(1, Number(this.fenceConfig?.gateLimit) || 2);
    if (Math.hypot(worldX - midX, worldY - midY) <= MIN_VERTEX_SPACING) {
      const gates = new Set(mode.gateEdges || []);
      if (gates.has(edgeIndex)) gates.delete(edgeIndex);
      else if (gates.size >= gateLimit) {
        this.scene._showScreenTip?.(`每环最多 ${gateLimit} 处营门。`, { title: '栅栏调整' });
        return;
      } else gates.add(edgeIndex);
      mode.gateEdges = [...gates];
      this.scene._showScreenTip?.(gates.has(edgeIndex) ? '该边已设为营门位。' : '该边已恢复为栅栏段。', {
        title: '栅栏调整'
      });
      return;
    }
    const added = addVertexOnEdge(vertices, edgeIndex, worldX, worldY);
    if (added) {
      mode.vertices = added;
      this.scene._showScreenTip?.('已在边上加入新顶点（自由多边形）。', { title: '栅栏调整' });
    }
  }

  /** 调整模式世界右键：删除选中顶点（自由多边形剪枝）。 */
  _handleFenceAdjustRightClick() {
    const mode = this.buildMode;
    if (mode?.kind !== 'fence-adjust' || mode.selectedVertex < 0) return;
    const remaining = removeVertex(mode.vertices, mode.selectedVertex);
    if (remaining) {
      mode.vertices = remaining;
      mode.selectedVertex = -1;
      this.scene._showScreenTip?.('顶点已删除，环仍闭合。', { title: '栅栏调整' });
    } else {
      this.scene._showScreenTip?.('至少保留三个顶点，无法继续删除。', { title: '栅栏调整' });
    }
  }

  /** 栅栏段/营门实体与动态碰撞（外观连续：段按边方向旋转绘制，端点落在折线上）。 */
  _spawnFenceEntities(fenceState, { breaches = [], gateOpen = [] } = {}) {
    const scene = this.scene;
    const style = this._resolveFenceStyles()?.[fenceState?.style];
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
      this._spawnFenceSegmentEntity(segId, segment, style, 'wall');
    }
    for (const gate of plan.gates) {
      const segId = `camp-fence-gate-e${gate.edgeIndex}`;
      if (breachSet.has(segId)) continue;
      const entity = this._spawnFenceSegmentEntity(segId, gate, style, 'gate', gateVisual);
      if (entity && openSet.has(segId)) this._setGateOpen(entity, segId, true);
    }
    // 角柱件暂不生成（无专属小图，段端点搭接已视觉连续）；plan.vertexPosts 保留供后续补图使用
    void sceneId;
  }

  _fenceEntityCount() {
    return this._fenceEntities.length;
  }

  _spawnFenceSegmentEntity(id, segment, style, pieceKind, gateVisual = null) {
    const scene = this.scene;
    const gateHeightScale = pieceKind === 'gate'
      ? Math.max(0.5, Number(gateVisual?.gateHeightScale) || 1)
      : 1;
    // 门两态贴图（材质 gateImageId/gateOpenImageId，内容库 fenceStyles 可编辑）：
    // 关门态优先级：材质 gateImageId（城墙材质=城门门洞）→ 营地栅栏配置 gateImageId → 材质段贴图；
    // 开门态：材质 gateOpenImageId → 营地栅栏配置 gateOpenImageId（缺省时 _setGateOpen 回退旋门表意）。
    const gateClosedImageId = style.gateImageId || this.fenceConfig?.gateImageId || style.imageId;
    const gateOpenImageId = style.gateOpenImageId || this.fenceConfig?.gateOpenImageId || '';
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
    this._fenceEntities.push(entry);
    this._fenceNavCache = null;
    if (this._applyFenceCollider(entry, true)) {
      this._fenceColliderTerrain = this._resolveFenceTerrain();
    } else {
      this._fenceColliderTerrain = null;
    }
    return entity;
  }

  /** 解析当前可用地形实例（优先当前场景块，否则首个已加载地形——碰撞解算对全部已加载地形生效）。 */
  _resolveFenceTerrain() {
    const scene = this.scene;
    const terrains = scene._terrains?.length ? scene._terrains : (scene.terrain ? [scene.terrain] : []);
    if (terrains.length === 0) return null;
    return terrains.find(candidate => !scene.currentSceneId || candidate?._editorSceneId === scene.currentSceneId)
      || terrains[0] || null;
  }

  /** 注册/摘除单段栅栏或营门的动态碰撞（世界坐标 → 目标地形局部坐标；返回是否成功）。 */
  _applyFenceCollider(entry, enabled = true) {
    if (!entry?.colliderId || !Array.isArray(entry.colliderWorldPoints)) return false;
    const scene = this.scene;
    const terrain = this._resolveFenceTerrain();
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
    const terrain = this._resolveFenceTerrain();
    if (!terrain) return false;
    let allOk = true;
    for (const entry of this._fenceEntities) {
      if (this._applyFenceCollider(entry, entry.colliderEnabled !== false) !== true) allOk = false;
    }
    this._fenceColliderTerrain = allOk ? terrain : null;
    return allOk;
  }

  /** 每帧轻量校验：栅栏碰撞体是否仍挂在当前地形（地形重建/失效则整环补注册）。 */
  _syncFenceColliders() {
    if (this._fenceEntities.length === 0) { this._fenceColliderTerrain = null; return; }
    const terrain = this._resolveFenceTerrain();
    if (!terrain) return;
    let needsSync = this._fenceColliderTerrain !== terrain;
    if (!needsSync) {
      const probe = this._fenceEntities.find(entry => entry.colliderEnabled !== false);
      if (probe) {
        const marker = `dynamic:${probe.colliderId}`;
        const shapes = terrain._collisionShapes || [];
        needsSync = !shapes.some(shape => shape?.__dynamicColliderId === marker);
      }
    }
    if (needsSync) this._registerAllFenceColliders();
  }

  /** 清空栅栏段/角柱实体并注销动态碰撞（重建/拆环前置）。 */
  _clearFenceEntities() {
    const scene = this.scene;
    for (const entry of this._fenceEntities) {
      const { entity, colliderId } = entry;
      if (colliderId) this._applyFenceCollider(entry, false);
      if (entity) {
        scene.entityStore?.remove?.(entity);
        try { entity?.destroy?.(); } catch (error) { /* best-effort lifecycle cleanup */ }
      }
    }
    this._fenceEntities = [];
    this._fenceColliderTerrain = null;
    this._fenceNavCache = null;
  }

  /** 读档/进场对账：栅栏环与营地建筑实体缺失则重建（幂等，S02 帧钩子首帧调用）。 */
  reconcileCampBuild() {
    if (this._campBuildReconciled) return;
    const scene = this.scene;
    if (scene.currentSceneId !== 'S02') return;
    this._campBuildReconciled = true;
    let fence = this._campState()?.fence;
    // 旧档迁移（2026-12-23 built:true 根修）：此前成圈代码漏写 built，但存档里已有合法顶点+门位——
    // 按既有顶点恢复 built:true 与实体，避免读档把玩家调整过的环覆盖成默认圆环。
    if (fence && fence.built !== true
      && Array.isArray(fence.vertices) && fence.vertices.length >= 3
      && validateVertices(fence.vertices) === null
      && Array.isArray(fence.gates) && fence.gates.length > 0) {
      fence = { ...cloneData(fence), built: true };
      this._setCampState({ fence });
    }
    if (fence?.built === true) {
      this._spawnFenceEntities(fence, { breaches: fence.breaches, gateOpen: fence.gateOpen });
    } else if (this.isCampReady() === true) {
      // 旧档兜底（2026-12-11 M3）：固定营栅 placement 已废弃——旧档营已立但 fence
      // 状态缺失时按选址/锚位程序化补圈（幂等，walls 事实随圈提交）
      this._buildCampSiteFence();
    }
    this._notifyFenceUpdated();
    this._ensureCampBuildEntities();
    // M3：驻守箭塔恢复自动射击（弓箭手乘员为运行时实体不入档，射击运行态按 garrison 事实重建）
    const buildings = this._campState()?.buildings || {};
    for (const [siteId, info] of Object.entries(buildings)) {
      if (info?.garrison !== true || info?.destroyed === true) continue;
      this._registerTowerRuntime(siteId, info);
    }
    // M5：读档容量对账（粮仓/营房数 → camp.capacity/garrisonCapacity）
    this._syncCampCapacity();
  }

  /** 注册/恢复营地箭塔射击运行态（派驻弓箭手与读档对账共用）。 */
  _registerTowerRuntime(siteId, info) {
    const scene = this.scene;
    if (this._towerRuntimes.has(siteId)) return this._towerRuntimes.get(siteId);
    const buildable = this.buildables.find(entry => entry.key === info?.key);
    const system = scene.armyCommandFlow?.system;
    if (!buildable?.towerCombat || !system?.registerTower) return null;
    const tower = system.registerTower({ x: Number(info?.x) || 0, y: Number(info?.y) || 0 }, {
      key: 'tower',
      attackRange: buildable.towerCombat.attackRange,
      attackDamage: buildable.towerCombat.attackDamage,
      attackInterval: buildable.towerCombat.attackInterval
    });
    if (tower) this._towerRuntimes.set(siteId, tower);
    return tower || null;
  }

  // ─── 帧驱动：输入处理 + 对账 ─────────────────────────────────────────────

  /**
   * 帧更新（S02 协调器 update 委托）：首帧营建对账 + 工事/生产/后勤推进。
   * 建造模式世界输入在 handleWorldInput（AFTER_SCENE 帧钩子驱动，输入清帧前）。
   */
  update(deltaTime = 0) {
    // debugMode 长帧日志子段探针（与 updateBeforeBase 同款：只在帧画像采样帧记账）
    const profile = this.scene.debugMode === true && this.scene._framePerformanceProfile?.current
      ? this.scene._framePerformanceProfile.current
      : null;
    let probeAt = profile ? performance.now() : 0;
    const mark = key => {
      if (!profile) return;
      const now = performance.now();
      profile[key] = now - probeAt;
      probeAt = now;
    };
    this.reconcileCampBuild();
    this._syncFenceColliders();
    // SC1 式寻路分片：每帧刷新新路线计算预算（共享缓存命中不消耗预算）
    if (this._fenceNavCache?.routeBudget) {
      this._fenceNavCache.routeBudget.remaining = FENCE_NAV_ROUTE_BUDGET_PER_FRAME;
    }
    mark('campReconcileBuild');
    // M3：摧毁工事推进（缺口/弹员/停射）+ 最近可交互工事计算（建造模式中暂停交互）
    this._processDestroyedDefenses();
    mark('campDestroyedDefenses');
    this._campInteractTarget = this.buildMode ? null : this._findCampInteractTarget();
    mark('campInteractTarget');
    // M7：战争态沿检测（开战→民夫全员避难；战息→自动复产）
    this._processWarState();
    mark('campWarState');
    // M4：营地工位自动生产（就绪工单收集 + 空岗派民夫自动开工）
    this._updateCampProduction();
    mark('campProduction');
    // M5：脚夫运输循环（矿点→营地）+ 后勤容量对账
    this._logisticsClock += Math.max(0, Number(deltaTime) || 0);
    this._updateWorkerWalks(deltaTime);
    mark('campWorkerWalks');
    this._updateCampLogistics();
    mark('campLogistics');
    // 建筑蓝图营地等级：剧情自动升级（S02 营地交接 L1→L2）+ 自动循环运输 + 紧急调拨提示
    this._ensureCampLevelFlags();
    this._ensureBlueprintEffectsGate();
    this._reconcileBlueprintCampInstance();
    this._reconcileStoryLevelUpgrade();
    this._processAutoTransportRoutes(deltaTime);
    this._checkEmergencyUpgradePrompt();
    mark('campLevel');
  }

  /**
   * 建造模式世界输入（左键确认/钉住营心，右键取消/删点）。
   * 必须由 AFTER_SCENE 帧钩子驱动（小地图刷新后、inputFlow.flush 清帧前）——
   * 旧调用点在 updateAfterBase（super.update 之后），mouse.clicked 已被清帧，
   * 世界点击永远不可见（表现为虚线框在但左键/右键无响应）。
   */
  handleWorldInput() {
    const scene = this.scene;
    const mode = this.buildMode;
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
        if (this.isPlacementValid(world.x, world.y)) {
          this._confirmAnchorPlacement(world.x, world.y);
          if (this.buildMode?.kind === 'anchor') this.buildMode = null;
        } else {
          scene._showScreenTip?.('此处不可营建：需在营地范围内、避开障碍与既有建筑。', { title: '选址无效' });
        }
        return;
      }
      if (mode.kind === 'fence-place') {
        consumeClick();
        this.confirmBuildMode();
        return;
      }
      if (mode.kind === 'camp-site') {
        consumeClick();
        // 左键：钉住/解除钉住营心（钉住后 ghost 不再跟随鼠标；非法位置不钉并提示原因）
        if (mode.pinned) {
          mode.pinned = null;
          mode._validity = null;
        } else {
          const center = this.getCampSiteCenter();
          const validity = center ? this._validateCampSite(center) : null;
          if (validity?.ok === true) mode.pinned = { ...center };
          else scene._showScreenTip?.(validity?.reason || '此处不宜扎营。', { title: '营址不当' });
        }
        return;
      }
      if (mode.kind === 'fence-adjust') {
        consumeClick();
        this._handleFenceAdjustClick(world.x, world.y);
        return;
      }
    }
    if (mouse.clicked === true && mouse.clickedButton === 2) {
      consumeClick();
      if (mode.kind === 'fence-adjust') this._handleFenceAdjustRightClick();
      else this.cancelBuildMode();
    }
  }

  // ─── 世界叠加渲染：建造模式 ghost ────────────────────────────────────────

  /**
   * 世界叠加渲染（SceneRenderPipeline screenLayers 注册）：选址 ghost（锚点圈/建筑底座）、
   * 栅栏成圈预览（虚线环+段刻度+门位标记）、调整模式（顶点/选中/门位高亮）。
   */
  renderWorldOverlay(ctx) {
    const scene = this.scene;
    const mode = this.buildMode;
    if (!ctx) return;
    const camera = scene.camera;
    if (!camera?.worldToScreen) return;
    ctx.save();
    // 升级演出：演出窗口内按营地中心锚点播放图片/动画（与建造模式 ghost 叠加渲染）
    const upgradePerformance = this.getCampUpgradePerformance();
    if (upgradePerformance?.active === true) this._drawUpgradePerformance(ctx, camera, upgradePerformance);
    // M3：建造模式外的工事交互提示（E 开门/上塔/修理…）
    if (!mode) {
      if (this._campInteractTarget) this._drawInteractPrompt(ctx, camera, this._campInteractTarget);
      ctx.restore();
      return;
    }
    const center = this.getCampCenter();
    if (mode.kind === 'anchor') {
      const buildable = this.buildables.find(entry => entry.key === mode.key);
      const mouse = scene.inputManager?.mouse;
      const world = mouse && camera.screenToWorld ? camera.screenToWorld(mouse.x, mouse.y) : null;
      const point = world ? this._snapToGrid(world.x, world.y) : center;
      const valid = this.isPlacementValid(point.x, point.y);
      this._drawCampRadius(ctx, camera, center);
      this._drawGhostBuilding(ctx, camera, point, buildable, valid);
    } else if (mode.kind === 'fence-place') {
      const vertices = this._fenceDraftVertices();
      const placeSegmentLength = this._resolveFenceStyles()?.[mode.styleKey]?.segmentLength || 96;
      const placeVisual = resolveFencePresetGateVisual(mode.shape);
      const plan = planRingSegments({
        vertices, segmentLength: placeSegmentLength,
        gateEdges: [this._defaultGateEdge(vertices)],
        gateLength: placeSegmentLength * placeVisual.gateLengthFactor
      });
      this._drawCampRadius(ctx, camera, center);
      this._drawRingDraft(ctx, camera, plan, { draft: true, selectedVertex: -1 });
    } else if (mode.kind === 'camp-site') {
      const siteCenter = this.getCampSiteCenter();
      if (siteCenter) {
        const validity = this._validateCampSite(siteCenter);
        this._drawCampSiteGhost(ctx, camera, siteCenter, mode, validity);
      }
    } else if (mode.kind === 'fence-adjust') {
      const adjustSegmentLength = this._resolveFenceStyles()?.[mode.styleKey]?.segmentLength || 96;
      const adjustVisual = resolveFencePresetGateVisual(mode.preset);
      const plan = planRingSegments({
        vertices: mode.vertices,
        segmentLength: adjustSegmentLength,
        gateEdges: mode.gateEdges,
        gateLength: adjustSegmentLength * adjustVisual.gateLengthFactor
      });
      this._drawRingDraft(ctx, camera, plan, {
        draft: false,
        vertices: mode.vertices,
        selectedVertex: mode.selectedVertex,
        gateEdges: mode.gateEdges
      });
    }
    ctx.restore();
  }

  /**
   * 选址预览的栅栏环规划：按计划样式段长离散化 + 计划最终门位（与成圈消费同一 vertices/gates）。
   */
  _campSiteRingPlan(plan) {
    const vertices = Array.isArray(plan?.vertices) ? plan.vertices : [];
    const styles = this._resolveFenceStyles();
    const style = styles?.[plan?.styleKey]
      || styles?.[this._resolveBlueprintFenceStyleKey(this.getCampLevel())];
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
    const valid = plan?.ok === true;
    const fill = valid ? 'rgba(143, 214, 161, 0.12)' : 'rgba(232, 70, 58, 0.12)';
    const toScreen = point => camera.worldToScreen(point.x, point.y);
    const vertices = Array.isArray(plan?.vertices) ? plan.vertices : [];
    const hasRing = vertices.length >= 3;
    const ringPlan = hasRing ? this._campSiteRingPlan(plan) : null;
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
        this._drawRingDraft(ctx, camera, ringPlan, { draft: true, subtle: true });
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
      if (gateCount > 0) parts.push(`${gateCount} 门`);
      if (plan?.downgraded) parts.push(`地形受限已降档（原 ${plan.requestedRadius}）`);
      else if (plan?.terrainFit) parts.push('贴合地形');
      const label = `${mode.pinned ? '已钉住 · ' : ''}${parts.join(' · ')}`;
      ctx.fillText(label, centerScreen.x, centerScreen.y - appliedRadius * 0.6 - 12);
      ctx.textAlign = 'left';
    }
    ctx.restore();
  }

  _drawCampRadius(ctx, camera, center) {
    const screen = camera.worldToScreen(center.x, center.y);
    if (!screen) return;
    const rx = this.campRadius;
    const ry = this.campRadius * 0.6;
    ctx.strokeStyle = 'rgba(201, 162, 39, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.ellipse(screen.x, screen.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  _drawGhostBuilding(ctx, camera, point, buildable, valid) {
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

  // ─── M3：防御工事（敌人攻栅结算 / 营门开关 / 箭塔乘降派驻 / 栅栏修理） ────

  /**
   * 摧毁工事推进（update 每帧扫描）：栅栏段/营门毁 → 碰撞摘除（防线缺口）+ 缺口记账；
   * 营地建筑毁 → 箭塔停射/弹员、玩家下塔、结构耐久镜像归零、实体退场。变更即检查点。
   */
  _processDestroyedDefenses() {
    const scene = this.scene;
    const fenceState = this._campState()?.fence;
    let fenceChanged = false;
    if (fenceState?.built === true) {
      const breachIds = new Set(Array.isArray(fenceState.breaches) ? fenceState.breaches : []);
      for (const entry of [...this._fenceEntities]) {
        const building = entry.entity?.getComponent?.('building');
        if (building?.destroyed !== true) continue;
        // 缺口：摘除动态碰撞（敌我可通行）+ 实体退场 + 缺口记账（E 修补可重建）
        entry.colliderEnabled = false;
        this._fenceNavCache = null;
        this._applyFenceCollider(entry, false);
        scene.entityStore?.remove?.(entry.entity);
        try { entry.entity?.destroy?.(); } catch (error) { /* best-effort lifecycle cleanup */ }
        this._fenceEntities = this._fenceEntities.filter(item => item !== entry);
        breachIds.add(entry.segId);
        fenceChanged = true;
      }
      if (fenceChanged) {
        this._setCampState({ fence: { ...cloneData(fenceState), breaches: [...breachIds] } });
        scene._showScreenTip?.('工事被破坏，防线上出现缺口！', { title: '防线告急' });
      }
    }
    let buildingsChanged = false;
    for (const [siteId, entity] of [...this._campBuildingEntities]) {
      const building = entity?.getComponent?.('building');
      if (building?.destroyed !== true) continue;
      this._destroyCampBuilding(siteId, entity);
      buildingsChanged = true;
    }
    if (fenceChanged || buildingsChanged) {
      void this._requestCheckpoint('checkpoint.camp.defenseDestroyed').catch(error => {
        console.warn('[CampFoundationFlow] 工事损毁检查点失败', error);
      });
    }
  }

  /** 营地建筑摧毁：箭塔停射、乘员弹离（玩家下塔还原射程）、结构镜像归零、实体退场。 */
  _destroyCampBuilding(siteId, entity) {
    const scene = this.scene;
    const info = this._campState()?.buildings?.[siteId];
    // 箭塔：注销射击运行态
    const towerRuntime = this._towerRuntimes.get(siteId);
    if (towerRuntime) {
      scene.armyCommandFlow?.system?.unregisterTower?.(towerRuntime);
      this._towerRuntimes.delete(siteId);
    }
    // 乘员弹离：载具摧毁弹员链（弓箭手乘员）+ 玩家显式下塔（还原射程加成）
    try {
      const rider = scene.playerEntity?.getComponent?.('rider');
      if (rider?.vehicleId === entity?.id) {
        scene.vehicleSystem?.dismount?.(scene.playerEntity);
        this._restorePlayerTowerRange();
      }
    } catch (error) { /* best-effort eject */ }
    scene.mannedStructureAdapter?.syncStructure?.(entity);
    scene.mannedStructureAdapter?.unregisterStructure?.(entity);
    // 结构镜像：营建账本耐久归零（ProductionSystem 工位随耐久≤0 不可用）
    scene.constructionSystem?.synchronizeStructure?.({ siteId, durability: 0, destroyed: true });
    // M4：该建筑工位的在产工单取消退款 + 民夫撤岗回原位
    const definition = scene.constructionSystem?.getDefinition?.(
      this.buildables.find(entry => entry.key === info?.key)?.definitionId || ''
    );
    for (const stationDef of definition?.stations || []) {
      if (scene.productionSystem?.pending?.has?.(stationDef.id)) {
        scene.productionSystem?.cancel?.(stationDef.id, 'structureDestroyed');
      }
      this._releaseWorker(stationDef.id);
    }
    const buildings = { ...(this._campState()?.buildings || {}) };
    if (buildings[siteId]) buildings[siteId] = { ...buildings[siteId], destroyed: true, garrison: false };
    this._setCampState({ buildings });
    // M5：建筑摧毁 → 容量回落（粮仓/营房数减少）
    this._syncCampCapacity();
    scene._showScreenTip?.(`${info?.name || '营地建筑'}被摧毁！`, { title: '防线告急' });
    scene.entityStore?.remove?.(entity);
    try { entity?.destroy?.(); } catch (error) { /* best-effort lifecycle cleanup */ }
    this._campBuildingEntities.delete(siteId);
  }

  /**
   * E 键交互入口（SceneInputFlow 'scene-camp-interact' 注册；空间触发绑定未消费时兜底）。
   * 动态生成的工事不进触发器绑定表，交互由本流就近寻址（56px）。
   */
  handleInteract(event) {
    if (String(event?.key || '').toLowerCase() !== 'e') return false;
    const target = this._campInteractTarget;
    if (!target) return false;
    return this._executeCampInteract(target);
  }

  /** 最近可交互工事（56px 内）：营门开关 / 箭塔乘降派驻 / 栅栏修理与缺口修补。 */
  _findCampInteractTarget() {
    const scene = this.scene;
    const player = scene.playerEntity?.getComponent?.('transform')?.position;
    if (!player) return null;
    let best = null;
    let bestDistance = 56;
    const consider = (entity, position, action, label, payload) => {
      if (!position) return;
      const distance = Math.hypot(position.x - player.x, position.y - player.y);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = { entity, action, label, payload: payload || null };
      }
    };
    // 营门开关（未摧毁）
    const openSet = this._gateOpenSet();
    for (const entry of this._fenceEntities) {
      const building = entry.entity?.getComponent?.('building');
      if (entry.entity?.campGate !== true || building?.destroyed === true) continue;
      const position = entry.entity.getComponent?.('transform')?.position;
      consider(entry.entity, position, 'toggleGate',
        openSet.has(entry.segId) ? 'E 关门' : 'E 开门',
        { segId: entry.segId, gate: entry });
    }
    // 箭塔乘降/派驻（未摧毁；玩家在塔上=下塔，有驻守=上塔，空塔=派驻）
    const playerRiderVehicleId = scene.playerEntity?.getComponent?.('rider')?.vehicleId || null;
    for (const [siteId, entity] of this._campBuildingEntities) {
      if (entity?.campTower !== true) continue;
      const building = entity.getComponent?.('building');
      if (building?.destroyed === true) continue;
      const info = this._campState()?.buildings?.[siteId];
      const position = entity.getComponent?.('transform')?.position;
      if (playerRiderVehicleId === entity.id) {
        consider(entity, position, 'dismountTower', 'E 下塔', { siteId });
      } else if (info?.garrison === true) {
        consider(entity, position, 'mountTower', 'E 上塔', { siteId });
      } else {
        consider(entity, position, 'garrisonTower', 'E 派驻弓箭手', { siteId });
      }
    }
    // M4 生产工位（E 制作 → 配方选择 UI；弓箭坊等营地生产建筑）
    for (const entity of this._campBuildingEntities.values()) {
      const stationId = entity?.campStationId;
      if (!stationId) continue;
      const building = entity.getComponent?.('building');
      if (building?.destroyed === true) continue;
      const position = entity.getComponent?.('transform')?.position;
      consider(entity, position, 'openStation', 'E 制作', { stationId });
    }
    // M5/M7 后勤入口（E 存取物资——营地仓库：粮食/木材/铁矿/铁锭/成品皆可堆）
    for (const entity of this._campBuildingEntities.values()) {
      if (entity?.campGranary !== true) continue;
      const building = entity.getComponent?.('building');
      if (building?.destroyed === true) continue;
      const position = entity.getComponent?.('transform')?.position;
      consider(entity, position, 'openStorage', 'E 存取物资', {});
    }
    // 栅栏修理（受损段）与缺口修补（摧毁段按记录几何寻址）：仅战斗结束后可修，消耗铜钱+材料
    if (this._canRepairFence()) {
      const damagedLabel = `E 修理(${this._fenceRepairCostLabel(this._fenceRepairCosts('damaged'))})`;
      for (const entry of this._fenceEntities) {
        const building = entry.entity?.getComponent?.('building');
        if (building?.destroyed === true) continue;
        if (!(Number(building?.hp) < Number(building?.maxHp))) continue;
        const position = entry.entity.getComponent?.('transform')?.position;
        consider(entry.entity, position, 'repairSegment', damagedLabel, { segId: entry.segId });
      }
      const destroyedLabel = `E 修补缺口(${this._fenceRepairCostLabel(this._fenceRepairCosts('destroyed'))})`;
      for (const breach of this._fenceBreachGeometries()) {
        consider(null, breach, 'repairBreach', destroyedLabel, { breach });
      }
    }
    return best;
  }

  _executeCampInteract(target) {
    if (target.action === 'toggleGate') return this._toggleGate(target.payload);
    if (target.action === 'dismountTower') return this._dismountTower();
    if (target.action === 'mountTower') return this._mountTower(target.payload.siteId);
    if (target.action === 'garrisonTower') return this._garrisonTower(target.payload.siteId);
    if (target.action === 'repairSegment') return this._repairSegment(target.payload.segId);
    if (target.action === 'repairBreach') return this._repairBreach(target.payload.breach);
    if (target.action === 'openStation') {
      // M4：打开工位配方选择 UI（复用 S01 制皮架同款 recipeSelectionView）
      const opened = this.scene._s01s02Coordinator?.openRecipeSelection?.(target.payload.stationId);
      if (opened?.ok !== true) {
        this.scene._showScreenTip?.('配方界面暂不可用。', { title: '营地生产' });
      }
      return true;
    }
    if (target.action === 'openStorage') {
      // M5：打开粮仓存取转运 UI（军团粮草↔军营存粮）
      this.openCampStorage();
      return true;
    }
    return false;
  }

  /** 开门态集合（storyState.fence.gateOpen 的 Set 投影）。 */
  _gateOpenSet() {
    const fenceState = this._campState()?.fence;
    return new Set(Array.isArray(fenceState?.gateOpen) ? fenceState.gateOpen : []);
  }

  /**
   * 营门开/关：开门=关闭碰撞 + 切换开门贴图（材质 gateImageId ↔ gateOpenImageId），关门还原关门贴图；
   * 无独立开门贴图（缺省/与关门图相同）时保留旋门+半透明表意兜底。
   */
  _setGateOpen(entity, segId, open) {
    const scene = this.scene;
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
    this._fenceNavCache = null;
    const entry = this._fenceEntities.find(item => item.entity === entity || item.segId === segId);
    if (entry) {
      entry.colliderEnabled = open !== true;
      if (this._applyFenceCollider(entry, open !== true) !== true) this._fenceColliderTerrain = null;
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
    const fenceState = this._campState()?.fence;
    if (fenceState?.built !== true) return { ok: false, code: 'fenceNotBuilt' };
    const entry = this._findFenceEntryByEntity(entity);
    if (!entry?.entity || entry.entity.campGate !== true) return { ok: false, code: 'gateNotFound' };
    const openSet = this._gateOpenSet();
    const targetOpen = open === true;
    if (openSet.has(entry.segId) === targetOpen) {
      this.scene._showScreenTip?.(targetOpen ? '营门已经开启。' : '营门已经关闭。', { title: '营门' });
      return { ok: true, idempotent: true, open: targetOpen };
    }
    this._applyGateOpenChange(entry, openSet, targetOpen);
    return { ok: true, open: targetOpen };
  }

  _findFenceEntryByEntity(entity) {
    if (!entity) return null;
    return this._fenceEntities.find(entry => (
      entry.entity === entity || (entity.id != null && entry.segId === entity.id)
    )) || null;
  }

  /** 指定营门实体当前是否处于开门态（世界右键菜单/选中状态同步用）。 */
  isCampGateOpen(entity) {
    const entry = this._findFenceEntryByEntity(entity);
    if (!entry) return false;
    return this._gateOpenSet().has(entry.segId);
  }

  /** 栅栏绕行输入缓存（colliders/gates/vertices/signature）：仅栅栏或营门状态变化时重建。 */
  _getFenceNavigationCache() {
    if (this._fenceNavCache) return this._fenceNavCache;
    const fence = this._campState()?.fence;
    if (fence?.built !== true || !Array.isArray(fence.vertices) || fence.vertices.length < 3) return null;
    const colliders = [];
    const gates = [];
    for (const entry of this._fenceEntities) {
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
    this._fenceNavCache = cache;
    return cache;
  }

  /**
   * 栅栏绕行路线（小兵跟随/回营/出营用）：单位与目标分处栅栏环内外、直线被已启用栅栏/关门
   * 碰撞体阻断时，按开放营门返回绕行路点列表（环外绕行 → 门外/门内站位 → 穿门洞）；
   * 同侧或直线可通返回 null。传入 state 且栅栏状态签名未变时返回 { reuse:true }，
   * 调用方继续消费已缓存路点，避免每帧重算整条绕行路线（性能关键）。
   */
  resolveFenceNavigationRoute(from, to, state = null) {
    if (!from || !to) return null;
    const cache = this._getFenceNavigationCache();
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
    const scene = this.scene;
    const fenceState = this._campState()?.fence;
    if (fenceState?.built !== true) return false;
    if (opening) openSet.add(entry.segId); else openSet.delete(entry.segId);
    this._setGateOpen(entry.entity, entry.segId, opening);
    this._setCampState({ fence: { ...cloneData(fenceState), gateOpen: [...openSet] } });
    scene._showScreenTip?.(
      opening ? '营门开启：友军可通行（敌军亦可闯入门洞）。' : '营门关闭：门洞重新阻断。',
      { title: opening ? '开门' : '关门' }
    );
    void this._requestCheckpoint('checkpoint.camp.gateToggled').catch(() => {});
    return true;
  }

  _toggleGate({ segId, gate }) {
    const fenceState = this._campState()?.fence;
    if (fenceState?.built !== true) return false;
    const entry = gate || this._fenceEntities.find(item => item.segId === segId);
    if (!entry?.entity) return false;
    const openSet = this._gateOpenSet();
    const opening = !openSet.has(segId);
    this._applyGateOpenChange(entry, openSet, opening);
    return true;
  }

  /** 玩家上塔：operator 席位载具化 + 塔顶射程加成（×1.5，下塔还原）。 */
  _mountTower(siteId) {
    const scene = this.scene;
    const entity = this._campBuildingEntities.get(siteId);
    const player = scene.playerEntity;
    if (!entity || !player) return false;
    const mounted = scene.mannedStructureAdapter?.mount?.(player, entity, 'operator');
    if (mounted !== true) {
      scene._showScreenTip?.('无法上塔。', { title: '箭塔' });
      return true;
    }
    const combat = player.getComponent?.('combat');
    if (combat && combat._campTowerRangeOriginal == null) {
      combat._campTowerRangeOriginal = Number(combat.attackRange) || 0;
      combat.attackRange = Math.round(combat._campTowerRangeOriginal * 1.5);
    }
    scene._showScreenTip?.('登上箭塔：视野与射程获得加成（E 下塔）。', { title: '箭塔' });
    return true;
  }

  _dismountTower() {
    const scene = this.scene;
    scene.vehicleSystem?.dismount?.(scene.playerEntity);
    const combat = scene.playerEntity?.getComponent?.('combat');
    if (combat && combat._campTowerRangeOriginal != null) {
      combat.attackRange = combat._campTowerRangeOriginal;
      delete combat._campTowerRangeOriginal;
    }
    scene._showScreenTip?.('已下塔。', { title: '箭塔' });
    return true;
  }

  /** 派驻弓箭手：最近远程军团兵登上 archer-1 席（塔毁弹员=兵折）+ 注册自动射击运行态。 */
  _garrisonTower(siteId) {
    const scene = this.scene;
    const entity = this._campBuildingEntities.get(siteId);
    const system = scene.armyCommandFlow?.system;
    if (!entity || !system) return false;
    const towerPos = entity.getComponent?.('transform')?.position;
    let bestUnit = null;
    let bestDistance = Infinity;
    for (const unit of system.units.values()) {
      const candidate = unit?.entity;
      if (!candidate || candidate.isDead === true || candidate.isDying === true) continue;
      if (candidate.hasComponent?.('rider')) continue;
      // 弓箭手口径：远程兵种（攻击距离 ≥ 80，resolveUnitClass 同源阈值）
      if (!(Number(candidate.getComponent?.('combat')?.attackRange) >= 80)) continue;
      const position = candidate.getComponent?.('transform')?.position;
      if (!position || !towerPos) continue;
      const distance = Math.hypot(position.x - towerPos.x, position.y - towerPos.y);
      if (distance < bestDistance) { bestDistance = distance; bestUnit = candidate; }
    }
    if (!bestUnit) {
      scene._showScreenTip?.('军团里没有可派驻的弓箭手（远程兵种）。', { title: '箭塔' });
      return true;
    }
    const mounted = scene.mannedStructureAdapter?.mount?.(bestUnit, entity, 'archer-1');
    if (mounted !== true) {
      scene._showScreenTip?.('弓箭手上塔失败。', { title: '箭塔' });
      return true;
    }
    const campState = this._campState() || {};
    const info = campState.buildings?.[siteId];
    if (info) {
      const buildings = { ...(campState.buildings || {}) };
      buildings[siteId] = { ...info, garrison: true };
      this._setCampState({ buildings });
      this._registerTowerRuntime(siteId, info);
    }
    scene._showScreenTip?.('弓箭手登塔驻守：塔将自动警戒射击（塔毁则兵折）。', { title: '箭塔' });
    void this._requestCheckpoint('checkpoint.camp.towerGarrisoned').catch(() => {});
    return true;
  }

  /** 缺口几何（当前顶点重新离散化寻址；顶点未调整时与摧毁前一致，调整即修复全部缺口）。 */
  _fenceBreachGeometries() {
    const fenceState = this._campState()?.fence;
    if (fenceState?.built !== true) return [];
    const style = this._resolveFenceStyles()?.[fenceState.style];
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
    const scene = this.scene;
    if (!this._canRepairFence()) {
      scene._showScreenTip?.('战斗结束后才能修复栅栏。', { title: '栅栏修理' });
      return true;
    }
    const entry = this._fenceEntities.find(item => item.segId === segId);
    const building = entry?.entity?.getComponent?.('building');
    if (!entry || !building) return false;
    const costs = this._fenceRepairCosts('damaged');
    const charge = this._chargeMaterials(costs, `repair:${segId}`);
    if (charge?.ok !== true) {
      const costLabel = this._fenceRepairCostLabel(costs);
      const missingName = { 'resource.wood': '木材', 'resource.iron': '铁料', 'currency.copper': '铜钱' }[charge?.itemId] || charge?.itemId || '';
      const missingText = missingName && charge?.missing ? `，差 ${missingName}×${charge.missing}` : '';
      scene._showScreenTip?.(`资源不足，无法修理（需要 ${costLabel}${missingText}）。`, { title: '栅栏修理' });
      return true;
    }
    building.hp = building.maxHp;
    scene._showScreenTip?.('工事已修复如新。', { title: '栅栏修理' });
    void this._requestCheckpoint('checkpoint.camp.fenceRepaired').catch(() => {});
    return true;
  }

  _repairBreach(breach) {
    const scene = this.scene;
    if (!this._canRepairFence()) {
      scene._showScreenTip?.('战斗结束后才能修复栅栏。', { title: '缺口修补' });
      return true;
    }
    const fenceState = this._campState()?.fence;
    const style = this._resolveFenceStyles()?.[fenceState?.style];
    if (!fenceState || !style) return false;
    const costs = this._fenceRepairCosts('destroyed');
    const charge = this._chargeMaterials(costs, `rebuild:${breach.segId}`);
    if (charge?.ok !== true) {
      const costLabel = this._fenceRepairCostLabel(costs);
      const missingName = { 'resource.wood': '木材', 'resource.iron': '铁料', 'currency.copper': '铜钱' }[charge?.itemId] || charge?.itemId || '';
      const missingText = missingName && charge?.missing ? `，差 ${missingName}×${charge.missing}` : '';
      scene._showScreenTip?.(`资源不足，无法修补缺口（需要 ${costLabel}${missingText}）。`, { title: '缺口修补' });
      return true;
    }
    const pieceKind = String(breach.segId).startsWith('camp-fence-gate-') ? 'gate' : 'wall';
    const entity = this._spawnFenceSegmentEntity(
      breach.segId, breach, style, pieceKind,
      pieceKind === 'gate' ? resolveFencePresetGateVisual(fenceState?.preset) : null
    );
    if (entity) {
      const breaches = new Set(Array.isArray(fenceState.breaches) ? fenceState.breaches : []);
      breaches.delete(breach.segId);
      this._setCampState({ fence: { ...cloneData(fenceState), breaches: [...breaches] } });
      scene._showScreenTip?.('缺口已重新垒起，防线恢复完整。', { title: '缺口修补' });
      void this._requestCheckpoint('checkpoint.camp.breachRepaired').catch(() => {});
    }
    return true;
  }

  /** 交互提示（世界叠加层）：标签贴在工事头顶。 */
  _drawInteractPrompt(ctx, camera, target) {
    const position = target.entity?.getComponent?.('transform')?.position
      || target.payload?.breach;
    if (!position) return;
    const screen = camera.worldToScreen(position.x, position.y);
    if (!screen) return;
    const label = String(target.label || '');
    ctx.font = 'bold 13px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const width = ctx.measureText(label).width + 12;
    ctx.fillStyle = 'rgba(8, 10, 24, 0.82)';
    ctx.fillRect(screen.x - width / 2, screen.y - 68, width, 22);
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    ctx.strokeRect(screen.x - width / 2, screen.y - 68, width, 22);
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText(label, screen.x, screen.y - 50);
    ctx.textAlign = 'left';
  }

  // ─── M4：岗位系统 + 工位自动生产（民夫自动上岗） ─────────────────────────

  /**
   * 营地工位注册表：全部 completed 结构的 stations（含剧情播种的铁匠铺/工坊/制皮架
   * 与营地建造的弓箭坊）。工位站位来源：营地建筑实体 → stationViews 放置物 → 营地中心。
   */
  _campStations() {
    const scene = this.scene;
    const construction = scene.constructionSystem;
    if (!construction) return [];
    const stations = [];
    for (const structure of construction.getStructures()) {
      if (structure.status !== 'completed') continue;
      const definition = construction.getDefinition(structure.definitionId);
      if (!Array.isArray(definition?.stations) || definition.stations.length === 0) continue;
      const position = this._campBuildingEntities.get(structure.siteId)
        ?.getComponent?.('transform')?.position
        || this._stationViewPosition(structure.siteId)
        || this.getCampCenter();
      stations.push({ siteId: structure.siteId, definition, structure, position });
    }
    return stations;
  }

  /** 工位放置物站位（stationViews：siteId → placementId）。 */
  _stationViewPosition(siteId) {
    const placementId = this.stationViews[siteId];
    if (!placementId) return null;
    const value = this.scene.context?.services?.placements?.findLivePlacementValue?.(placementId);
    const position = value?.getComponent?.('transform')?.position;
    return position ? { x: position.x, y: position.y } : null;
  }

  /** 空闲民夫池：placementId 前缀 S02-npc-worker 且未被派岗/不在走路中（存活校验兜底）。 */
  _freeWorkers() {
    const scene = this.scene;
    const assigned = new Set([...this._workerAssignments.values()].map(entity => entity?.id));
    const workers = [];
    for (const entity of scene.entityStore?.all || []) {
      if (entity?.type !== 'npc') continue;
      const placementId = String(entity?.placementId || '');
      const isTemplateWorker = placementId.startsWith('S02-npc-worker');
      const isBlueprintWorker = placementId.startsWith('bp:') && /worker/i.test(placementId);
      if (!isTemplateWorker && !isBlueprintWorker) continue;
      if (assigned.has(entity.id)) continue;
      if (this._workerWalks.has(entity.id)) continue;
      workers.push(entity);
    }
    // 蓝图 staff 岗位配置：民夫岗位数按当前等级蓝图限制（未配置 staff 时沿用旧行为）
    const workerLimit = this.getCampBlueprintStaffCount('worker');
    if (workerLimit != null) return workers.slice(0, workerLimit);
    return workers;
  }

  _takeWorker() {
    return this._freeWorkers()[0] || null;
  }

  /** 撤岗：民夫走回出生锚点（读档/建筑摧毁/工单取消）。 */
  _releaseWorker(stationKey) {
    const worker = this._workerAssignments.get(stationKey);
    if (!worker) return;
    this._workerAssignments.delete(stationKey);
    const anchor = this._workerAnchors.get(worker.id);
    if (anchor) this._walkWorkerTo(worker, anchor);
    this._workerAnchors.delete(worker.id);
  }

  /**
   * 民夫走向目标（M7 碰撞寻路）：射线 + 边缘绕行（terrain 碰撞多边形含栅栏段动态碰撞为
   * 阻挡）——走可达路径自然过营门/城门门洞；被隔断且无门洞时**原地等待**（仅当
   * 阻挡形状集合变化时重寻路，门开/缺口出现即恢复），不穿墙；开阔地（无阻挡）直线短路直达。
   */
  _walkWorkerTo(entity, target, { speed = 70, onArrive = null } = {}) {
    if (!entity || !target) return;
    const transform = entity.getComponent?.('transform');
    if (!transform?.position) return;
    const from = { x: transform.position.x, y: transform.position.y };
    this._workerWalks.delete(entity.id);
    if (!Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.y))) return;
    if (Math.hypot(target.x - from.x, target.y - from.y) < 6) {
      onArrive?.();
      return;
    }
    const waypoints = this._findWalkPath(from, target);
    if (waypoints.length === 0) {
      // 不可达：等待环境变化（营门开关/缺口/栅栏重建/切 chunk）再重寻路，不穿墙
      this._workerWalks.set(entity.id, {
        entity,
        waypoints: [],
        index: 0,
        speed,
        onArrive,
        retryAt: this._logisticsClock + 2,
        retrySignature: this._walkNavSignature(),
        retryTarget: { x: Number(target.x), y: Number(target.y) }
      });
      return;
    }
    this._workerWalks.set(entity.id, { entity, waypoints, index: 0, speed, onArrive });
  }

  /** 当前阻挡集合签名（形状对象身份有序指纹）：营门开关/缺口/栅栏重建/建筑摧毁/
   * 流式切 chunk 都会改变碰撞形状集合，签名随之变化；寻路缓存随之失效。 */
  _walkNavSignature() {
    return this._collisionProbe.signature();
  }

  /**
   * 队伍寻路（射线 + 边缘绕行 + 格子缓存，替代 A*）：
   * 10 人一队为最小区块，同目标格的后续民夫经格子缓存复用同一走向；阻挡=terrain 碰撞
   * 多边形（含 placement 动态碰撞与栅栏段），阻挡集合变化即缓存失效。
   */
  _findWalkPath(from, target) {
    const signature = this._collisionProbe.signature();
    const probe = this._collisionProbe;
    const result = this._squadNavigation.resolveRoute({
      start: { x: Number(from?.x), y: Number(from?.y) },
      goal: { x: Number(target?.x), y: Number(target?.y) },
      isBlocked: (x, y) => probe.isBlocked(x, y),
      signature
    });
    return Array.isArray(result?.waypoints) ? result.waypoints : [];
  }

  /** 走路推进（update 每帧）：航点逐段行走；等待态仅在阻挡环境变化时重寻路。 */
  _updateWorkerWalks(deltaTime = 0) {
    if (this._workerWalks.size === 0) return;
    const clock = this._logisticsClock;
    const step = Math.max(0, Number(deltaTime) || 0);
    let navSignature = null;
    for (const walk of [...this._workerWalks.values()]) {
      const transform = walk.entity?.getComponent?.('transform');
      if (!transform?.position) {
        this._workerWalks.delete(walk.entity?.id);
        continue;
      }
      if (!walk.waypoints || walk.waypoints.length === 0) {
        // 不可达等待态：仅当阻挡集合变化（营门开启/缺口出现/栅栏重建/切 chunk）才重寻路；
        // 环境未变时绕行结果确定失败，重复寻路只会制造长帧。
        if (clock < walk.retryAt) continue;
        if (navSignature === null) navSignature = this._walkNavSignature();
        if (walk.retrySignature === navSignature) {
          walk.retryAt = clock + 2;
          continue;
        }
        const waypoints = this._findWalkPath(transform.position, walk.retryTarget);
        if (waypoints.length > 0) {
          walk.waypoints = waypoints;
          walk.index = 0;
        } else {
          walk.retrySignature = navSignature;
          walk.retryAt = clock + 2;
        }
        continue;
      }
      if (step <= 0) continue;
      if (walk.index >= walk.waypoints.length) {
        this._workerWalks.delete(walk.entity.id);
        walk.onArrive?.();
        continue;
      }
      const target = walk.waypoints[walk.index];
      const dx = target.x - transform.position.x;
      const dy = target.y - transform.position.y;
      const distance = Math.hypot(dx, dy);
      const move = walk.speed * step;
      if (distance <= move) {
        transform.position.x = target.x;
        transform.position.y = target.y;
        walk.index += 1;
        if (walk.index >= walk.waypoints.length) {
          this._workerWalks.delete(walk.entity.id);
          walk.onArrive?.();
        }
      } else {
        transform.position.x += (dx / distance) * move;
        transform.position.y += (dy / distance) * move;
      }
    }
  }

  /** 民夫就位：先派岗（工位占用即生效），再走路到工位旁站位（到达即停在岗）。 */
  _stationWorkerAt(stationKey, worker, position) {
    if (!worker) return;
    this._workerAssignments.set(stationKey, worker);
    if (!position) return;
    const transform = worker.getComponent?.('transform');
    if (transform?.position && !this._workerAnchors.has(worker.id)) {
      this._workerAnchors.set(worker.id, { x: transform.position.x, y: transform.position.y });
    }
    this._walkWorkerTo(worker, { x: position.x + 26, y: position.y + 18 });
  }

  /**
   * 营地工位自动生产推进（update 每帧）：
   * ① 就绪工单收集——craft.production.<recipeId> 事务入库 + commitOutput（玩家/NPC 工单同链）；
   * ② 空岗派工——空闲民夫 + 材料工钱可支付的配方自动开工（characterId=民夫 id，
   *    熟练度按基线 0；玩家在岗优先：pending 存在即跳过，不抢占）。
   */
  _updateCampProduction() {
    const scene = this.scene;
    const production = scene.productionSystem;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    if (!production || !inventory) return;
    // M7：战争避难期不派工不走路（在产工单照常推进——民夫离岗演出）
    if (this._wartimeSheltered === true) return;
    void this._collectCampReadyProduction();
    for (const station of this._campStations()) {
      for (const stationDef of station.definition.stations || []) {
        if (!Array.isArray(stationDef.recipes) || stationDef.recipes.length === 0) continue;
        const stationKey = stationDef.id;
        const pending = production.pending.get(stationKey);
        if (pending) {
          // 工位占用中（玩家或民夫的工单）：确保民夫在岗演出
          if (!this._workerAssignments.has(stationKey) && pending.characterId !== scene.playerEntity?.id) {
            const worker = this._takeWorker();
            if (worker) this._stationWorkerAt(stationKey, worker, station.position);
          }
          continue;
        }
        const worker = this._takeWorker();
        if (!worker) continue;
        let started = null;
        for (const recipeId of stationDef.recipes) {
          // 实体产物（vehicle.*，如运输车）：只由玩家在工位亲手制造，民夫不自动派工
          const outputId = production.getRecipe(recipeId)?.outputs?.[0]?.itemId || '';
          if (String(outputId).startsWith('vehicle.')) continue;
          const attempt = production.start({
            characterId: worker.id,
            inventory,
            stationId: stationKey,
            recipeId,
            operationId: `camp:auto:${stationKey}:${++this._productionSequence}`
          });
          if (attempt?.ok === true) {
            started = attempt;
            break;
          }
        }
        if (started?.ok === true) {
          this._stationWorkerAt(stationKey, worker, station.position);
        } else if (!this._autoCraftTipOnce.has(stationKey)) {
          // 材料工钱不足：民夫留在原地歇工（每工位提示一次，不刷屏）
          this._autoCraftTipOnce.add(stationKey);
          scene._showScreenTip?.(
            `${stationDef.name || '工位'}缺少材料或工钱，民夫暂时歇工。`,
            { title: '营地生产' }
          );
        }
      }
    }
  }

  /**
   * 就绪工单收集（M4）：productionSystem 工期走 assembler 帧钩子推进，ready 后由场景侧
   * 提交 craft.production.<recipeId> 事务入库（玩家背包），成功后 commitOutput 结算；
   * 失败保持 ready 由下一帧重试（S01S02SceneFlow._collectProduction 同款语义）。
   */
  // ─── M7：战争避难（开战全员回火堆边，战息自动复产） ──────────────────────

  /** 战争态口径：S02 围剿突袭激活（battle.raid.active）；其余场景恒 false。 */
  _isWarTime() {
    return this.scene.s02ArmyRescueCoordinator?.battle?.raid?.active === true;
  }

  /** 全部民夫实体（含被派岗/走路中的）。 */
  _allWorkers() {
    const scene = this.scene;
    const workers = [];
    for (const entity of scene.entityStore?.all || []) {
      if (entity?.type !== 'npc') continue;
      if (!String(entity?.placementId || '').startsWith('S02-npc-worker')) continue;
      workers.push(entity);
    }
    return workers;
  }

  /** 避难散点：火堆周围环布（campfire placement 优先，营地中心兜底）。 */
  _shelterPositions() {
    const config = this.logisticsConfig?.shelterPoint;
    const center = (config?.placementId && this._placementPositionById(config.placementId))
      || this.getCampCenter();
    return [0, 1, 2].map(index => {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / 3;
      return { x: center.x + Math.cos(angle) * 30, y: center.y + Math.sin(angle) * 30 * 0.6 };
    });
  }

  /**
   * 战争态沿检测（update 每帧）：开战→清派岗/中断矿线，民夫全员走火堆边散点躲避
   * （在产工单不取消——材料照托、工期照推，民夫离岗即「不再工作」）；战息→清脚夫
   * 指派，自动派工/矿线天然重启复产。
   */
  _processWarState() {
    const wartime = this._isWarTime();
    if (this._warState === wartime) return;
    const wasSheltered = this._wartimeSheltered;
    this._warState = wartime;
    const scene = this.scene;
    if (wartime) {
      this._wartimeSheltered = true;
      // 脚夫先行解散回民夫池（战后由矿线自动重新指派）
      this._porter = null;
      this._porterPhase = 'idle';
      this._workerAssignments.clear();
      const shelter = this._shelterPositions();
      let index = 0;
      for (const worker of this._allWorkers()) {
        this._walkWorkerTo(worker, shelter[index % shelter.length]);
        index += 1;
      }
      scene._showScreenTip?.('战争打响：民夫放下活计，回火堆边躲避。', { title: '营地避难' });
      return;
    }
    if (wasSheltered) {
      this._wartimeSheltered = false;
      scene._showScreenTip?.('战事平息：民夫各回工位，营地恢复生产。', { title: '营地复产' });
    }
  }

  // ─── M7：营地仓库（产物直入仓库 + 粮仓 UI 切换为仓库存取） ────────────────

  _campStashId() {
    return `camp-stash:${this.campId}`;
  }

  /**
   * 营地仓库（M7 + 2026-12-07 用户裁定）：持久物品容器——存入物资**暂定无限制**
   * （任何物品皆可堆、容量 999 槽 practically unlimited；可玩度优先，不做容量/种类
   * 管理复杂度）；campId 落定后惰性注册。
   */
  _ensureCampStash() {
    const scene = this.scene;
    const registry = scene.context?.services?.containerInventories;
    if (!registry || !this.campId) return null;
    const id = this._campStashId();
    let stash = registry.resolve?.(id);
    if (!stash) {
      try {
        stash = registry.register(id, new InventoryComponent({ maxSlots: 999 }));
        this._campStashRegistered = true;
      } catch (error) {
        console.warn('[CampFoundationFlow] 营地仓库注册失败', error);
        return null;
      }
    }
    return stash;
  }

  _countStashItem(stash, itemId) {
    return (stash?.exportItems?.() || [])
      .filter(stack => stack?.item?.id === itemId)
      .reduce((sum, stack) => sum + Math.max(0, Math.floor(Number(stack?.quantity) || 0)), 0);
  }

  /**
   * 就绪工单收集（M7 改造）：产物直入营地仓库（batchAdd 容器），全部入仓后
   * commitOutput({ok:true}) 结算（材料已在 start 托管扣除，不再走
   * craft.production.* 背包事务）；仓满保持 ready 重试并提示扩建（仓库容量固定
   * 12 槽，堆叠共享空间）。S01 玩家手工制造链（背包入包）不受影响。
   */
  async _collectCampReadyProduction() {
    const scene = this.scene;
    const production = scene.productionSystem;
    if (!production || this._productionCollectInFlight) return;
    const readyEntry = [...production.pending.entries()]
      .find(([, pending]) => pending?.status === 'ready');
    if (!readyEntry) return;
    const [stationId, pending] = readyEntry;
    const stash = this._ensureCampStash();
    if (!stash) return;
    this._productionCollectInFlight = true;
    try {
      // 实体产物（vehicle.*，如运输车）：不进背包/营地仓库事务——材料已在开工时托管
      // 扣除，这里直接生成运输车实体（玩家旁生成、跟随模式）；生成失败保持 ready 重试。
      const vehicleOutput = (Array.isArray(pending.recipe?.outputs) ? pending.recipe.outputs : [])
        .find(output => String(output?.itemId || '').startsWith('vehicle.')) || null;
      if (vehicleOutput) {
        const spawned = scene.s02ArmyRescueCoordinator?.playerConvoy?.spawnCart?.({ position: null, mode: 'follow' });
        if (spawned?.ok !== true) return;
        production.commitOutput(stationId, { ok: true });
        scene._showScreenTip?.('运输车造成：停在工位旁（跟随模式）。', { title: '营地生产' });
        return;
      }
      const itemRegistry = scene.gameLoader?.getRegistry?.('items');
      const outputs = Array.isArray(pending.recipe?.outputs) ? pending.recipe.outputs
        : (Array.isArray(pending.outputs) ? pending.outputs : []);
      const settled = [];
      let full = false;
      for (const output of outputs) {
        const itemId = output.itemId;
        const quantity = Math.max(1, Math.floor(Number(output.quantity) || 1));
        const definition = itemRegistry?.get?.(itemId);
        if (!definition) continue;
        const before = this._countStashItem(stash, itemId);
        stash.addItem(definition, quantity);
        const after = this._countStashItem(stash, itemId);
        const added = after - before;
        if (added > 0) settled.push(`${definition.name || itemId}×${added}`);
        if (added < quantity) full = true;
      }
      if (settled.length === 0 && outputs.length > 0 && full) {
        // 仓库已满：保持 ready，下帧重试（堆叠空位出现即续入）
        if (!this._stashFullTipShown) {
          this._stashFullTipShown = true;
          scene._showScreenTip?.('营地仓库已满，产物暂存工位——清出空间后自动续入。', {
            title: '仓库已满'
          });
        }
        return;
      }
      const committed = production.commitOutput(stationId, { ok: true });
      if (committed?.ok === true) {
        scene._showScreenTip?.(
          `${settled.join('、') || '产物'}已入营地仓库。`,
          { title: '营地生产' }
        );
      }
    } catch (error) {
      console.warn('[CampFoundationFlow] 营地生产结算异常', error);
    } finally {
      this._productionCollectInFlight = false;
    }
  }

  // ─── M5：后勤容量（粮仓扩容/营房驻军） + 脚夫运输 + 粮仓存取 ─────────────

  _placementAlive(placementId) {
    return Boolean(this.scene.context?.services?.placements?.findLivePlacementValue?.(placementId));
  }

  _placementPositionById(placementId) {
    const value = this.scene.context?.services?.placements?.findLivePlacementValue?.(placementId);
    const position = value?.getComponent?.('transform')?.position;
    return position ? { x: position.x, y: position.y } : null;
  }

  /**
   * 后勤容量对账（营建变更即调）：粮仓数×500 入 camp.capacity（registerCamp 幂等合并，
   * 存量保留）；营房数×100 + 帅帐 100 入 garrisonCapacity（驻军容量数据事实源，
   * 征召/日结消费方后续接线；统兵上限唯一口径仍在 CompanionSquadSystem 不动）。
   */
  _syncCampCapacity() {
    return this._syncCampCapacityFor(this.campId, {});
  }

  /**
   * 后勤容量对账（支持任意 campId + 显式 level 覆盖；蓝图声明基础粮草/驻军上限）。
   * 粮仓/营房仍按存活数量叠加（模板固定营房 + 手动营建建筑都计入）。
   */
  _syncCampCapacityFor(campId = null, { level: explicitLevel = null } = {}) {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    const id = this._resolveCampId(campId);
    if (!ledger?.registerCamp || !id) return;
    const existing = ledger.getCamp?.(id) || null;
    if (!existing) return;
    const level = Math.max(1, Math.floor(Number(explicitLevel || existing.level) || 1));
    const logistics = this.logisticsConfig || {};
    const granaryBonus = Math.max(0, Math.floor(Number(logistics.granaryCapacityBonus) || 500));
    const perBarracks = Math.max(0, Math.floor(Number(logistics.garrisonPerBarracks) || 100));
    const templateCampId = this.defaultCampId || 'camp.s02.field';
    const isTemplateCamp = id === templateCampId;
    const campState = isTemplateCamp ? (this._campState() || {}) : {};
    // 固定 S02 placement 只属于 S02 主营地；跨场景升级其他营地时不能借当前场景实体计数。
    // 蓝图稳定 placementId（场景无关命名，如 camp-granary/camp-barracks）；跨场景升级
    // 其他营地时不能借当前场景实体计数，仅 S02 主营地走固定 ID 计数。
    const fixedGranaryIds = isTemplateCamp ? ['camp-granary', 'camp-granary-2'] : [];
    const fixedBarracksIds = isTemplateCamp ? ['camp-barracks', 'camp-barracks-2', 'camp-barracks-3', 'camp-barracks-4'] : [];
    // 同一放置点会被固定 ID 与蓝图实例两条路径同时看见（S02 蓝图稳定 placementId 与
    // 固定 ID 同名），按 placementId 去重，避免粮仓/营房容量双计。
    const countedIds = new Set();
    const tally = (placementId, alive) => {
      if (!alive || !placementId || countedIds.has(placementId)) return 0;
      countedIds.add(placementId);
      return 1;
    };
    let granaryCount = fixedGranaryIds.reduce((sum, placementId) => sum + tally(placementId, this._placementAlive(placementId)), 0);
    let barracksCount = fixedBarracksIds.reduce((sum, placementId) => sum + tally(placementId, this._placementAlive(placementId)), 0);
    for (const info of Object.values(campState.buildings || {})) {
      if (info?.destroyed === true) continue;
      if (info?.key === 'granary') granaryCount += 1;
      if (info?.key === 'barracks') barracksCount += 1;
    }
    // 蓝图实例化内容（§2.2）：按 blueprintObjectKey 统计粮仓/营房（营帐不计入营房）。
    // 跨场景（实例不在当前场景投影里）回退读蓝图定义本身计数，保证升级当下容量即正确。
    try {
      const instanceId = `camp:${id}`;
      const runtimePlacements = scene.context?.services?.placements?.getPlacements?.() || [];
      let sawRuntimePlacement = false;
      for (const placement of runtimePlacements) {
        if (placement?.blueprintInstanceId !== instanceId) continue;
        sawRuntimePlacement = true;
        const objectKey = String(placement.blueprintObjectKey || '');
        const placementId = placement?.id ? String(placement.id) : null;
        if (/granary/i.test(objectKey)) granaryCount += tally(placementId, true);
        else if (/barracks/i.test(objectKey) && !/tent/i.test(objectKey)) barracksCount += tally(placementId, true);
      }
      if (!sawRuntimePlacement && granaryCount === 0 && barracksCount === 0) {
        const instance = this._getBlueprintRuntimeService()?.getInstance?.(instanceId);
        const registry = this._getBlueprintRegistry();
        const capacityBlueprint = instance
          ? registry?.get?.(instance.blueprintId)
          : this.getCampBlueprint(level);
        for (const layer of capacityBlueprint?.scene?.layers || []) {
          if (!layer || layer.hidden === true || layer.visible === false) continue;
          for (const object of layer.objects || []) {
            if (!object || (object.type !== 'ref' && object.type !== 'spawn')) continue;
            const key = `${object.key || object.id || ''}`;
            if (/granary/i.test(key)) granaryCount += 1;
            else if (/barracks/i.test(key) && !/tent/i.test(key)) barracksCount += 1;
          }
        }
      }
    } catch (error) { /* 运行时 placements 不可用时回退静态计数 */ }
    const blueprint = this.getCampBlueprint(level);
    const baseCapacity = blueprint?.capacity?.food != null ? Math.floor(Number(blueprint.capacity.food)) : null;
    const baseGarrison = blueprint?.capacity?.garrison != null
      ? Math.max(0, Math.floor(Number(blueprint.capacity.garrison)))
      : 0;
    const tentBonus = blueprint ? (level >= 2 ? perBarracks : 0) : (level >= 2 ? perBarracks : 0);
    ledger.registerCamp({
      campId: id,
      level,
      stock: null,
      ownerArmyId: existing.ownerArmyId != null ? existing.ownerArmyId : (this._getPlayerArmyId?.() || null),
      ownerFactionId: existing.ownerFactionId || 'player',
      extraCapacity: granaryCount * granaryBonus,
      garrisonCapacity: baseGarrison + barracksCount * perBarracks + tentBonus,
      baseCapacity
    });
    scene.syncCampContainers?.();
  }

  /**
   * 脚夫运输循环（M5 决策 6 + M6 走路清偿）：矿点→营地往返，民夫直线行走到矿点
   * （M6 位置积分演出）→ 停留采矿 → 走回营地 → grant 入账走 addCampStock（幂等
   * operationId，容量满则本轮白跑提示扩建粮仓）；脚夫与工位民夫共用民夫池。
   */
  _updateCampLogistics() {
    const scene = this.scene;
    // 蓝图 effects.unlocksLogistics：未解锁自动运输时脚夫停运
    if (this.isBlueprintLogisticsAllowed() !== true) return;
    // M7：战争避难期脚夫停运（矿线战后自动重启）
    if (this._wartimeSheltered === true) return;
    const minePoint = this.logisticsConfig?.minePoint;
    if (!minePoint?.placementId) return;
    const clock = this._logisticsClock;
    const minePosition = this._placementPositionById(minePoint.placementId);
    if (!minePosition) return;
    const walkToMine = worker => {
      this._walkWorkerTo(worker, { x: minePosition.x + 24, y: minePosition.y + 20 }, {
        onArrive: () => {
          this._porterPhase = 'mining';
          this._porterNextAt = this._logisticsClock + Math.max(2, Number(minePoint.dwellSeconds) || 6);
        }
      });
    };
    if (!this._porter || !scene.entityStore?.all?.includes(this._porter)) {
      const worker = this._takeWorker();
      if (!worker) return;
      this._porter = worker;
      this._porterPhase = 'walkingToMine';
      walkToMine(worker);
      return;
    }
    const porterTransform = this._porter?.getComponent?.('transform');
    if (!porterTransform?.position) return;
    const campSpot = this.getCampCenter();
    const resourceLabels = { food: '军粮', wood: '木料', iron: '铁料' };
    if (this._porterPhase === 'mining' && clock >= this._porterNextAt) {
      // 采矿完毕：满载走回营地
      this._porterPhase = 'walkingToCamp';
      this._walkWorkerTo(this._porter, { x: campSpot.x + 40, y: campSpot.y + 30 }, {
        onArrive: () => {
          this._porterPhase = 'returning';
          this._porterNextAt = this._logisticsClock + 2;
        }
      });
      return;
    }
    if (this._porterPhase === 'returning' && clock >= this._porterNextAt) {
      // 卸货入营账（幂等；容量满则本轮白跑——提示扩建粮仓），随即再赴矿点
      const resource = String(minePoint.resource || 'iron');
      const perTrip = Math.max(1, Math.floor(Number(minePoint.perTrip) || 4));
      const grant = scene.foodLedgerSystem?.addCampStock?.({
        campId: this.campId,
        entries: { [resource]: perTrip },
        operationId: `camp:porter:${this.campId}:${++this._porterSequence}`
      });
      if (grant?.ok === true) {
        scene.floatingTextManager?.addText?.(
          campSpot.x + 40, campSpot.y - 20,
          `+${resourceLabels[resource] || resource}×${perTrip}`, '#8fd6a1'
        );
        scene.syncWarLogisticsState?.();
      } else if (grant?.code === 'campCapacityExceeded') {
        scene.floatingTextManager?.addText?.(campSpot.x + 40, campSpot.y - 20, '营地已满', '#e8797f');
      }
      this._porterPhase = 'walkingToMine';
      walkToMine(this._porter);
    }
  }

  /**
   * 粮仓存取 UI（M7 切换为营地仓库）：左=玩家背包、右=营地仓库物品容器
   * （粮食/木材/铁矿/铁锭/成品皆可堆，12 槽进存档链）；转移走 item.transfer
   * 权威链（S01 储物箱同款）。军营存粮数字账存取保留军团面板粮草条既有入口。
   */
  _buildCampStashSnapshot({ direction = null, statusMessage = '', statusType = 'info' } = {}) {
    const stash = this._ensureCampStash();
    const summarize = items => (items || []).map(stack => ({
      itemId: stack?.item?.id || '',
      name: stack?.item?.name || stack?.item?.id || '未知物品',
      imageId: stack?.item?.imageId || stack?.item?.assetId || null,
      quantity: Math.max(0, Math.floor(Number(stack?.quantity) || 0))
    })).filter(entry => entry.itemId && entry.quantity > 0);
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    return {
      title: '营地仓库',
      storageLabel: '仓库',
      direction: direction || this.scene.cargoTransferView?.direction || 'toCargo',
      inventory: {
        items: summarize(inventory?.exportItems?.()),
        usedSlots: inventory?.getUsedSlotCount?.() || 0,
        maxSlots: inventory?.capacitySlots ?? inventory?.maxSlots ?? 0
      },
      cargo: {
        items: summarize(stash?.exportItems?.()),
        total: stash?.getUsedSlotCount?.() || 0,
        capacity: stash?.maxSlots || 0
      },
      statusMessage,
      statusType
    };
  }

  openCampStorage() {
    const scene = this.scene;
    const stash = this._ensureCampStash();
    if (!stash || !scene.cargoTransferView) {
      scene._showScreenTip?.('仓库尚未启用（先完成扎营）。', { title: '营地仓库' });
      return { ok: false, code: 'storageUnavailable' };
    }
    this._campStorageViewActive = true;
    scene.cargoTransferView.onCommand = command => this._handleCampStashCommand(command);
    scene.cargoTransferView.open(this._buildCampStashSnapshot());
    return { ok: true };
  }

  _handleCampStashCommand(command = {}) {
    const scene = this.scene;
    const view = scene.cargoTransferView;
    const stashId = this._campStashId();
    if (!view?.visible || !this._campStorageViewActive) return false;
    if (command.type === 'close') {
      this._campStorageViewActive = false;
      view.close();
      return true;
    }
    if (command.type !== 'transfer') return true;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const playerSource = `${scene.playerEntity?.id}:inventory`;
    const direction = command.direction === 'toInventory' ? 'toInventory' : 'toCargo';
    const quantity = Math.max(1, Math.floor(Number(command.quantity) || 1));
    const sourceId = direction === 'toCargo' ? playerSource : stashId;
    const targetId = direction === 'toCargo' ? stashId : playerSource;
    if (!inventory) return false;
    void Promise.resolve(scene.submitItemIntent('item.transfer', {
      sourceId,
      targetId,
      itemId: command.itemId,
      quantity,
      checkpointId: 'checkpoint.camp.stashTransfer',
      context: { sceneId: scene.currentSceneId, containerId: stashId, direction }
    }, { operationId: scene.context?.services?.containerInventories?.nextOperationId?.(stashId) }))
      .then(result => {
        if (this._campStorageViewActive && view.visible) {
          view.setSnapshot(this._buildCampStashSnapshot({
            direction,
            statusMessage: result?.ok ? `已转移 ${result.value?.accepted || quantity} 件物品。` : (result?.code || '转移失败，状态未改变。'),
            statusType: result?.ok ? 'success' : 'error'
          }));
        }
      })
      .catch(error => {
        console.warn('[CampFoundationFlow] 仓库转移失败', error);
      });
    return true;
  }
}

export default CampFoundationFlow;
