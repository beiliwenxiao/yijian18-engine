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

import { isInsideCampRadius } from './CampFenceRing.js';
import { SquadNavigationCache, CollisionShapeProbe } from '../../../src/systems/SquadNavigationCache.js';
import { CampUpgradeTransportFlow } from './CampUpgradeTransportFlow.js';
import { retireLegacyS02MineProp, LEGACY_S02_MINE_PLACEMENT_ID } from '../../../src/systems/VeinLedgerService.js';
import { CampVeinPorterFlow } from './CampVeinPorterFlow.js';
import { CampFenceFortificationFlow } from './CampFenceFortificationFlow.js';
import { CampSitePlacementFlow } from './CampSitePlacementFlow.js';
import { CampProductionStashFlow } from './CampProductionStashFlow.js';
import { CampInteractTowerFlow } from './CampInteractTowerFlow.js';
import { CampLifecycleBlueprintFlow } from './CampLifecycleBlueprintFlow.js';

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
    // 勘探经济 M1/M3：旧虚空脚夫已停用；民夫真矿外勤子模块实例（M3 注入）与旧假矿清理幂等标记
    this._campVeinPorterFlow = null;
    this._legacyMineRetiredDone = false;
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
      multiSourceDispatchEnabled: true,
      emergencyReliefResource: 'food',
      ...(campUpgradeConfig && typeof campUpgradeConfig === 'object' ? campUpgradeConfig : {})
    };
    if (this.campUpgradeConfig.emergencyReliefResource !== 'food') {
      console.warn('[CampFoundationFlow] emergencyReliefResource 仅允许 food（D4-A），已强制回退 food');
      this.campUpgradeConfig.emergencyReliefResource = 'food';
    }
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
    // B3-13 子模块：营地升级与粮草运输（状态字段仍在本实例，原方法保留薄委托）
    this.upgradeTransport = new CampUpgradeTransportFlow(this);
    // B3-13 子模块：栅栏与城门防御工事（状态字段仍在本实例，原方法保留薄委托）
    this.fenceFortification = new CampFenceFortificationFlow(this);
    // B3-13 子模块：营址放置与预览绘制（状态字段仍在本实例，原方法保留薄委托）
    this.sitePlacement = new CampSitePlacementFlow(this);
      // B3-13 子模块：工位生产与仓库 + 交互与箭塔 + 生命周期与蓝图门槛（状态留本实例，原方法保留薄委托）
    this.productionStash = new CampProductionStashFlow(this);
    this.interactTower = new CampInteractTowerFlow(this);
    this.campLifecycle = new CampLifecycleBlueprintFlow(this);
  }

  // ─── 建筑蓝图 / 营地等级升级（L1/L2/L3） ─────────────────────────────────

  /** 解析建筑蓝图来源并缓存只读注册表（不修改源数据）。 */
  _getBlueprintRegistry(...args) { return this.upgradeTransport._getBlueprintRegistry(...args); }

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
  _campUpgradeCostState(...args) { return this.upgradeTransport._campUpgradeCostState(...args); }

  /** 紧急调拨资格：军团断粮/濒饿或士气低于阈值（缺省 50）。 */
  isCampUpgradeEmergencyEligible(...args) { return this.upgradeTransport.isCampUpgradeEmergencyEligible(...args); }

  /** 远程调拨/一键调度的运费（铜钱）：基础 + 每缺 1 单位加价。 */
  computeCampTransportFee(...args) { return this.upgradeTransport.computeCampTransportFee(...args); }

  /**
   * 扣运费（铜钱）：优先玩家背包 currency.copper，其次营地仓 copper，最后可用粮草抵扣。
   * 紧急调拨不因费用不足阻断升级（尽量扣，返回实际扣缴）。
   */
  _chargeCampTransportFee(...args) { return this.upgradeTransport._chargeCampTransportFee(...args); }

  /**
   * 某营地升级快照（CampBuildPanel 升级行数据源）。
   * @param {{campId?:string}} [options]
   */
  getCampUpgradeSnapshot(...args) { return this.upgradeTransport.getCampUpgradeSnapshot(...args); }

  /**
   * 请求营地升级到下一等级（一键确认）。
   * 资源从营地本地仓库/粮账扣除；缺资源时可选择一键调度运输或紧急远程直调（扣运费）。
   * 跨场景可调用（campId 指向任意玩家营地；蓝图与粮账为全局持久事实）。
   * @param {{campId?:string, storyAuto?:boolean, emergencyRemote?:boolean, dispatchTransport?:boolean, silent?:boolean}} [options]
   */
  requestCampUpgrade(...args) { return this.upgradeTransport.requestCampUpgrade(...args); }

  /** 一键调度运输升级缺口：扣运费并补足缺口后立刻完成升级。 */
  requestCampUpgradeTransport(...args) { return this.upgradeTransport.requestCampUpgradeTransport(...args); }

  /** 紧急调粮（D4-A：仅限断粮/低士气军团的军粮保命直补，拒绝建材）。 */
  requestCampUpgradeEmergencyRemote(...args) { return this.upgradeTransport.requestCampUpgradeEmergencyRemote(...args); }

  /** D4-A 多源真库存凑货一键调度（本方其他营地 + 己方非围城城池）。 */
  dispatchCampUpgradeFromSources(...args) { return this.upgradeTransport.dispatchCampUpgradeFromSources(...args); }

  /** D4-A 紧急军粮调拨（补目标军团随身粮账 food）。 */
  requestEmergencyFoodRelief(...args) { return this.upgradeTransport.requestEmergencyFoodRelief(...args); }

  /** 城池 → 营地 单趟调运（真扣城库、运费、遇袭损耗、入营仓）。 */
  requestCityToCampTransport(...args) { return this.upgradeTransport.requestCityToCampTransport(...args); }

  /** 向己方城池采购资源并运抵目标营地（扣个人铜钱/军饷、货款入城金库）。 */
  requestCityPurchaseForCamp(...args) { return this.upgradeTransport.requestCityPurchaseForCamp(...args); }

  /** 抢修辖区产业（扣背包材料后清除产业损毁/剧情标记）。 */
  requestHinterlandSiteRepair(...args) { return this.upgradeTransport.requestHinterlandSiteRepair(...args); }

  /** 为下一等级升级缺口设置自动循环运输路线（其他玩家营地 → 目标营地，缺货自动补运）。 */
  setupCampUpgradeAutoRoute(...args) { return this.upgradeTransport.setupCampUpgradeAutoRoute(...args); }

  /** 蓝图等级内容落地：提交事实、退场替换件、按等级差分批 spawn（2~4 秒演出）。 */
  _applyLevelContent(...args) { return this.upgradeTransport._applyLevelContent(...args); }

  // ─── 升级演出（播放位置 = 营地中心；可配 performanceImage 图片，缺省内置动效） ───

  /** 演出锚点解析：S02 选址世界坐标 → 粮账营地坐标 → 营心回退（与蓝图实例中心同口径）。 */
  _resolveCampPerformanceCenter(...args) { return this.campLifecycle._resolveCampPerformanceCenter(...args); }

  /**
   * 开启升级演出窗口：记录播放锚点（营地中心）与时长。
   * @param {string} campId - 营地 id
   * @param {number} level - 目标等级（演出展示用）
   * @param {number} [performanceMs] - 演出时长，缺省读 campUpgradeConfig.performanceMs
   */
  _beginUpgradePerformance(...args) { return this.upgradeTransport._beginUpgradePerformance(...args); }

  /**
   * 升级演出状态（公开读取）：
   * @returns {{active:boolean, campId?:string, level?:number, center?:{x,y}, progress?:number, imageId?:string|null}}
   *          progress 0→1；imageId 来自 campUpgradeConfig.performanceImage（可换美术图）。
   */
  getCampUpgradePerformance(...args) { return this.upgradeTransport.getCampUpgradePerformance(...args); }

  /**
   * 绘制升级演出（renderWorldOverlay 调用；锚点 = 营地中心，2.5D 地面椭圆环）：
   * 配置 performanceImage 时按图片播放（放大淡出），缺省播放内置金环扩散 + 尘土升腾动画。
   * 纯 canvas 原语（无逐帧渐变/shadowBlur），开销与可见元素数线性。
   */
  _drawUpgradePerformance(...args) { return this.upgradeTransport._drawUpgradePerformance(...args); }

  /** 取运行时蓝图实例化服务（由 SanguoWorldRuntimeCoordinator 注入）。 */
  _getBlueprintRuntimeService(...args) { return this.upgradeTransport._getBlueprintRuntimeService(...args); }

  /**
   * 营地蓝图内容同步（§2.2）：blueprint 模式下按当前等级实例化/升级到场景；
   * template 模式（S02 等）仍由模板事实门驱动，不重复生成。
   */
  _syncCampBlueprintInstance(...args) { return this.upgradeTransport._syncCampBlueprintInstance(...args); }

  /** 任务建成键 → 蓝图 skipObjectKeys（无映射命中返回 null，不产生空 skip）。 */
  _resolveBlueprintSkipKeys(...args) { return this.upgradeTransport._resolveBlueprintSkipKeys(...args); }

  /**
   * 按蓝图等级直接设定某营地等级并套用对应蓝图布局（固定工位等已付材料后的结算入口；不扣资源）。
   * 用于 S10 四件套工事完成后营地直接套用 L2 蓝图布局（对比叠加：任务已建成的对象不重复生成）。
   * @param {string} campId - 营地 id（跨场景可用）
   * @param {number} level - 目标蓝图等级
   * @param {{silent?:boolean, taskBuiltKeys?:string[]}} [options]
   *        taskBuiltKeys：任务/固定工位已建成的建筑键（campfire/arrowTower 等），映射为蓝图 skip 对象。
   */
  applyCampLevelByBlueprint(...args) { return this.upgradeTransport.applyCampLevelByBlueprint(...args); }

  /** 营地等级事实初始化（读档/进场景时补齐老档缺失的 s02CampL2/L3 字段，模板 false 门依赖）。 */
  _ensureCampLevelFlags(...args) { return this.upgradeTransport._ensureCampLevelFlags(...args); }

  /** 蓝图模式营地实例对账：读档/旧档缺失 blueprintInstances 时按粮账等级补实例化（幂等一次）。 */
  _reconcileBlueprintCampInstance(...args) { return this.upgradeTransport._reconcileBlueprintCampInstance(...args); }

  /** 剧情自动升级对账（S02 战后营地交接 → L2；幂等）。 */
  _reconcileStoryLevelUpgrade(...args) { return this.upgradeTransport._reconcileStoryLevelUpgrade(...args); }

  /** 紧急升级弹窗提示：军团濒饿或士气 < 50 且升级有缺口时自动打开营地面板。 */
  _checkEmergencyUpgradePrompt(...args) { return this.upgradeTransport._checkEmergencyUpgradePrompt(...args); }

  /** 自动循环运输路线登记（轻 SLG 的自动运输档位：无路由时可配置源营地→目标营地）。 */
  registerAutoTransportRoute(...args) { return this.upgradeTransport.registerAutoTransportRoute(...args); }

  _loadAutoTransportRoutes(...args) { return this.upgradeTransport._loadAutoTransportRoutes(...args); }

  _persistAutoTransportRoutes(...args) { return this.upgradeTransport._persistAutoTransportRoutes(...args); }

  /** 运输操作幂等键（含 boot nonce，读档重进不撞旧账本）。 */
  _transportOperationId(...args) { return this.upgradeTransport._transportOperationId(...args); }

  /**
   * 跨场景运输遇袭判定（运费之外的风险成本）：按配置概率损失部分货物
   * （每堆至少保留 1 件；数量为 1 的堆不掉）。返回实际送达/损失清单。
   */
  _resolveTransportAmbush(...args) { return this.upgradeTransport._resolveTransportAmbush(...args); }

  _notifyTransportAmbush(...args) { return this.upgradeTransport._notifyTransportAmbush(...args); }

  /** 手动单趟运输（源营地→目标营地，扣运费；遇袭按概率损耗；成功即到账，便于跨场景战略调度）。 */
  requestCampManualTransport(...args) { return this.upgradeTransport.requestCampManualTransport(...args); }

  /**
   * 手动单趟运输补齐升级缺口（升级面板「单趟运输」档位）：
   * 从源营地现有库存按缺口逐项装车（有多少运多少），运费/遇袭走同一运输通道；
   * 不自动升级——补满后由玩家点击「升级」。
   */
  requestCampManualTransportForUpgrade(...args) { return this.upgradeTransport.requestCampManualTransportForUpgrade(...args); }

  /** 自动循环运输推进（节流 1s；源营地→目标营地转移，扣运费，遇袭风险；缺货静默等待）。 */
  _processAutoTransportRoutes(...args) { return this.upgradeTransport._processAutoTransportRoutes(...args); }

  // ─── M1：营地落地 ────────────────────────────────────────────────────────

  /**
   * 营地落成 → 军营粮草容器入库（幂等；权威库在 FoodLedgerSystem 的营账上）。
   * @param {{x:number,y:number}|null} pos - 营地中心（世界坐标）
   * @param {{level?:number}} [options] - 营地等级（庇护所=1，军营营帐=2）
   */
  registerFieldCamp(...args) { return this.campLifecycle.registerFieldCamp(...args); }

  /**
   * 军团扎营命令完工入口（onConstructionComplete('camp') 分支委托）。
   * 全军 hold/营地中心归属 ArmyCommandSystem 施工链，这里只做落成编排。
   * @param {{x:number,y:number}} builtPos - 营地落成点
   */
  handleCampCompleted(...args) { return this.campLifecycle.handleCampCompleted(...args); }

  /**
   * 程序化栅栏（2026-12-11 D4-A）：扎营落成按选址外形/半径一次成圈（不扣材料——
   * 扎营是剧情演出而非玩家营建），wood 材质、默认南门；营心=site.world（选址）
   * → getCampCenter 回退链（读档补圈落回 authored 锚）。幂等：fence.built 后跳过。
   * walls 事实随栅栏提交（固定营栅 placement 已废弃，流式不会再刷 20 段）。
   */
  _buildCampSiteFence(...args) { return this.fenceFortification._buildCampSiteFence(...args); }

  /** 立起批次：批内 退场→事实→spawn 顺序执行；批次间按 delayMs 演出间隔错开。 */  _runBatches(...args) { return this.campLifecycle._runBatches(...args); }

  _runBatch(...args) { return this.campLifecycle._runBatch(...args); }

  /** 剧情事实提交（state.transaction；幂等由事务 when 门与 operationId 账本共同保证）。 */
  _submitFact(...args) { return this.campLifecycle._submitFact(...args); }

  // ─── M1：庇护所 → 军营营帐升级链 ─────────────────────────────────────────

  /**
   * 升级入口（construction.command construction.start.s02 路由到此）：
   * 前置校验 → ConstructionSystem.start 材料托管开工；工期由场景 construction ticker 推进。
   * @param {{siteId?:string, definitionId?:string}} [params] - 触发器透传（以配置为准）
   */
  startBarracksTentUpgrade(...args) { return this.campLifecycle.startBarracksTentUpgrade(...args); }

  /**
   * 施工终态结算（场景 construction ticker 在 update(dt) 产出 terminal 后委托）。
   * - 军营营帐（site.s02.barracks_tent）：事实 → tombstone 小庇护所 → spawn 营帐 → 营地升 2 级 → 检查点；
   * - 营地营建（site.camp.*）：storyState 位置 → spawn 建筑实体 → 检查点；
   * 检查点失败按 S10 施工终态同款整体回滚（材料/施工/剧情状态）。
   * @param {Array} terminalResults - ConstructionSystem.update 返回的终态数组
   * @param {Object|null} rollback - 场景 ticker 在终态前捕获的回滚快照
   * @returns {boolean} 是否消费了本流管理的终态
   */
  handleCampConstructionTerminal(...args) { return this.campLifecycle.handleCampConstructionTerminal(...args); }

  /** 营帐升级终态结算（M1 逻辑原样内聚）。 */
  _settleBarracksTent(...args) { return this.campLifecycle._settleBarracksTent(...args); }

  /** 检查点保存（失败由调用方回滚；S10 施工终态同款）。 */
  _requestCheckpoint(...args) { return this.campLifecycle._requestCheckpoint(...args); }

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

  /** 全军撤退的大营目标点（世界坐标）：营地落成/有营心时返回营心，未扎营返回 null。 */
  getRetreatCampPosition() {
    if (!this.position && !this._campState()?.site?.world && !this._campState()?.campId) return null;
    const center = this.getCampCenter();
    return center && Number.isFinite(center.x) && Number.isFinite(center.y)
      ? { x: center.x, y: center.y } : null;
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
  getPanelSnapshot(...args) { return this.interactTower.getPanelSnapshot(...args); }

  /**
   * 解析当前生效的栅栏材质表（编辑器预览/内容库/运行时同源，2026-12-25 栅栏材质资产化）：
   * 内置 DEFAULT_FENCE_STYLES ← 工程内容库 `library.fenceStyles`（换美术/尺寸/血量只改内容库）
   * ← 本流 fenceConfig.styles（场景数值覆盖：costs 等）。内容库/配置引用变化时重建缓存。
   */
  _resolveFenceStyles(...args) { return this.fenceFortification._resolveFenceStyles(...args); }

  _fenceSnapshot(...args) { return this.fenceFortification._fenceSnapshot(...args); }

  _buildModeHint(...args) { return this.interactTower._buildModeHint(...args); }

  /** 打开/关闭营建面板（军营营帐交互入口路由到此）。 */
  toggleBuildPanel(...args) { return this.interactTower.toggleBuildPanel(...args); }

  /** 进入单体建筑选址模式（面板「选址」回调）。 */
  startBuildPlacement(...args) { return this.sitePlacement.startBuildPlacement(...args); }

  /** 进入栅栏成圈模式（面板「成圈」回调；材质由 styleKey 指定）。 */
  startFencePlacement(...args) { return this.interactTower.startFencePlacement(...args); }

  /** 调整成圈预设参数（面板形状/半径控件回调；仅在成圈模式生效）。 */
  setFenceDraft(...args) { return this.interactTower.setFenceDraft(...args); }

  /** 进入栅栏调整模式（面板「调整布局」回调）。 */
  enterFenceAdjust(...args) { return this.interactTower.enterFenceAdjust(...args); }

  /** 完成/取消建造模式（面板按钮回调）。 */
  confirmBuildMode(...args) { return this.sitePlacement.confirmBuildMode(...args); }

  cancelBuildMode(...args) { return this.sitePlacement.cancelBuildMode(...args); }

  // ─── 营地选址模式（2026-12-11：扎营双入口统一——令旗交互 / 军团指令 camp 按钮） ───

  /**
   * 进入营地选址模式（2026-12-24 蓝图营型）：营型清单来自当前蓝图 fenceDefaults.shapes，
   * 默认「贴合地形」开、尺寸档默认中（660）；左键钉住 → 确认扎营。
   * 扎营前置（s02RevoltConfirmed 门控）由宿主把守，这里只挡重复模式与已立营地。
   */
  startCampSiteSelection(...args) { return this.sitePlacement.startCampSiteSelection(...args); }

  /** 当前等级蓝图的营型列表（fenceDefaults.shapes，规范化后）。 */
  _getBlueprintFenceShapes(...args) { return this.fenceFortification._getBlueprintFenceShapes(...args); }

  /** 按 id 查找蓝图营型；显式指定 id 找不到返回 null（由调用方显式报错，不静默换形状）。 */
  _resolveBlueprintFenceShape(...args) { return this.fenceFortification._resolveBlueprintFenceShape(...args); }

  /** 旧档 site.shape → 蓝图营型 id（找不到同名/同预设时回退首个营型；已建成栅栏顶点不受影响）。 */
  _resolveLegacySiteShapeId(...args) { return this.campLifecycle._resolveLegacySiteShapeId(...args); }

  /** 营型模板清单（面板 chips 数据源；含归一化轮廓顶点供小图标绘制；按蓝图对象缓存）。 */
  getCampSiteTemplates(...args) { return this.sitePlacement.getCampSiteTemplates(...args); }

  /** 蓝图 fenceDefaults.style（或营型覆盖 style）解析为可用栅栏材质键。 */
  _resolveBlueprintFenceStyleKey(...args) { return this.fenceFortification._resolveBlueprintFenceStyleKey(...args); }

  /** 调整选址草稿（面板营型/尺寸/贴合地形回调；仅选址模式生效）。 */
  setCampSiteDraft(...args) { return this.sitePlacement.setCampSiteDraft(...args); }

  /** 选址模式当前营心（钉住点优先；缺省吸附 10px 网格跟随指针，世界坐标）。 */
  getCampSiteCenter(...args) { return this.sitePlacement.getCampSiteCenter(...args); }

  _campSiteVertices(...args) { return this.sitePlacement._campSiteVertices(...args); }

  /** 地形自适应采样上下文：复用 SceneTerrainCollision 站立/阻挡判定（含树木/水池）+ 水体多边形。 */
  _getCampTerrainContext(...args) { return this.sitePlacement._getCampTerrainContext(...args); }

  /**
   * 蓝图放置物的地面占地外扩（半宽 + 半纵深；底部中心锚点口径）：
   * 只按地面 footprint 判定是否落在栅栏环内——建筑精灵的立面高度朝屏幕上方延伸，
   * 后排建筑立面天然会高出/盖过北侧栅栏，不能把屏幕高度当作必须落在环内的占位。
   */
  _resolveBlueprintObjectExtent(...args) { return this.sitePlacement._resolveBlueprintObjectExtent(...args); }

  /** 蓝图布局所有需落位放置物的相对占位点（相对营心，按蓝图对象缓存）：锚点 + 地面占地外扩九点。 */
  _getCampSiteRequiredSpecs(...args) { return this.sitePlacement._getCampSiteRequiredSpecs(...args); }

  _getCampSiteRequiredPoints(...args) { return this.sitePlacement._getCampSiteRequiredPoints(...args); }

  /** 选址合法性的水源距离 + 阻挡校验（terrainFit 用可建谓词，否则沿用碰撞多边形采样）。 */
  _applyCampSiteValidity(...args) { return this.sitePlacement._applyCampSiteValidity(...args); }

  /**
   * 选址规划解析（ghost 预览 / 面板快照 / 确认共用同一份结果，预览=落成）：
   * - 关闭贴合地形：严格按所选蓝图营型 ringTemplate 等比展开；
   * - 开启贴合地形：按地形采样径向裁切，尺寸放不下时自动降档（780→660→540）并标记 downgraded。
   */
  _resolveCampSitePlan(...args) { return this.sitePlacement._resolveCampSitePlan(...args); }

  /** 选址合法性（ghost 钉住/确认共用）：返回完整规划（含 vertices/gates/降档信息与合法性）。 */
  _validateCampSite(...args) { return this.sitePlacement._validateCampSite(...args); }

  /**
   * 确认扎营选址（面板「确认扎营」回调）：营心取钉住点（未钉住随指针）；
   * 校验通过返回落点（世界坐标）与最终环顶点/门位/生效半径——宿主转局部坐标走 campArmy，
   * 营寨内容平移与程序化栅栏由 M3 按 campState.site 消费（顶点即最终事实，建圈不再重算）。
   */
  confirmCampSite(...args) { return this.sitePlacement.confirmCampSite(...args); }

  /** 取消选址模式（面板「取消」/世界右键/关闭面板）。 */
  cancelCampSite(...args) { return this.sitePlacement.cancelCampSite(...args); }

  /** 选址面板快照（CampSitePanel 数据源；未在选址模式返回 null）。 */
  getCampSiteSnapshot(...args) { return this.sitePlacement.getCampSiteSnapshot(...args); }

  /**
   * 选址合法性（M2 三重校验）：营地半径内 + 未落在阻挡碰撞多边形内 + 不与既有营地
   * 建筑锚点过近（三件套/已建实体间距 ≥ 64px）。walkable 校验不做（场景 walkable
   * 数据非全覆盖，误拒风险大于收益；碰撞多边形命中已排除主要不可落点）。
   */
  isPlacementValid(...args) { return this.sitePlacement.isPlacementValid(...args); }

  _pointInPolygon(...args) { return this.sitePlacement._pointInPolygon(...args); }

  /** 世界坐标吸附（10px 网格步进）。 */
  _snapToGrid(...args) { return this.sitePlacement._snapToGrid(...args); }

  /**
   * 确认单体建筑落点（选址模式世界左键回调）：storyState 记位 → ConstructionSystem.start
   * 材料托管开工 → 检查点。实例 site `site.camp.<key>:<n>` 支持同类多栋。
   */
  _confirmAnchorPlacement(...args) { return this.sitePlacement._confirmAnchorPlacement(...args); }

  /** 营地建筑实体（S10 工事实体同款：definition.imageId + 配置尺寸 + BuildingComponent）。 */
  _spawnCampBuildingEntity(...args) { return this.campLifecycle._spawnCampBuildingEntity(...args); }

  /** 读档/进场对账：completed 的 site.camp.* 结构按 storyState 位置补实体（幂等）。 */
  _ensureCampBuildEntities(...args) { return this.campLifecycle._ensureCampBuildEntities(...args); }

  // ─── M2：栅栏环 ─────────────────────────────────────────────────────────

  /** 成圈模式草稿顶点（ghost 预览用；未在成圈模式时返回 null）。 */
  _fenceDraftVertices(...args) { return this.fenceFortification._fenceDraftVertices(...args); }

  // ─── 蓝图 effects 运行时消费 ────────────────────────────────────────────────

  _blueprintEffects(...args) { return this.campLifecycle._blueprintEffects(...args); }

  /** 营地蓝图是否解锁某工位（只在营地已就绪且该工位属于营地蓝图工位集合时生效）。 */
  isBlueprintStationUnlocked(...args) { return this.campLifecycle.isBlueprintStationUnlocked(...args); }

  /** 营地蓝图是否开放骑兵训练（无蓝图数据时回退旧行为允许）。 */
  isBlueprintCavalryTrainingAllowed(...args) { return this.campLifecycle.isBlueprintCavalryTrainingAllowed(...args); }

  /** 营地蓝图是否解锁自动运输/脚夫后勤（无蓝图数据时回退旧行为允许）。 */
  isBlueprintLogisticsAllowed(...args) { return this.campLifecycle.isBlueprintLogisticsAllowed(...args); }

  /** 安装 productionSystem.resolveStation 蓝图工位门（惰性一次；不影响非营地工位）。 */
  _ensureBlueprintEffectsGate(...args) { return this.campLifecycle._ensureBlueprintEffectsGate(...args); }

  /** 当前等级蓝图声明的默认人员/岗位配置（供岗位分配与 UI/后续系统读取）。 */
  getCampBlueprintStaff(...args) { return this.campLifecycle.getCampBlueprintStaff(...args); }

  /** 当前等级蓝图某岗位人数上限（蓝图未定义 staff 时返回 null=不限制旧行为）。 */
  getCampBlueprintStaffCount(...args) { return this.campLifecycle.getCampBlueprintStaffCount(...args); }

  /** 取当前等级蓝图的默认栅栏/营门配置（缺省 null）。 */
  _getBlueprintFenceDefaults(...args) { return this.fenceFortification._getBlueprintFenceDefaults(...args); }

  /** 成圈默认门位边（框架内核 BlueprintFenceGeometry，南门基准）：朝向既有营门/入口方向。 */
  _defaultGateEdge(...args) { return this.fenceFortification._defaultGateEdge(...args); }

  /** 多营门默认门位：南门为基准，按边数均匀分布（受 fenceConfig.gateLimit 限制）。 */
  _defaultGateEdges(...args) { return this.fenceFortification._defaultGateEdges(...args); }

  _notifyFenceUpdated(...args) { return this.fenceFortification._notifyFenceUpdated(...args); }

  /**
   * 初次成圈环解析（旧档无选址最终顶点 / 关闭贴合地形回退路径）：
   * 按蓝图 `fenceDefaults.shapes` 中选中营型的 ringTemplate 等比展开顶点与门位；
   * 营型缺失或展开非法显式返回 fenceTemplateInvalid（不静默换形状掩盖配置错误）。
   */
  _resolveInitialRing(...args) { return this.fenceFortification._resolveInitialRing(...args); }

  /**
   * 主营门世界坐标（营地「即刻启程」交互与距离判定唯一口径）：
   * 由 fence.vertices + fence.gates 边中点直接计算（不依赖实体是否已生成），排除 breaches 中
   * 已破口的营门（全破时退回全部营门），取最靠南（y 最大）的一处。未建成/无有效门返回 null。
   */
  getPrimaryGateWorldPosition(...args) { return this.fenceFortification.getPrimaryGateWorldPosition(...args); }

  /** 升级后按蓝图默认栅栏材质切换外观（保留玩家调整过的顶点与门位，不重围栅栏圈）。 */
  _applyBlueprintFenceDefaults(...args) { return this.fenceFortification._applyBlueprintFenceDefaults(...args); }

  /** 成圈确认（栅栏环一次成圈，不走 ConstructionSystem——材料直接扣，段即时立起）。 */
  _buildFenceRing(...args) { return this.fenceFortification._buildFenceRing(...args); }

  /** 成本条目分类：currency.*（铜钱等）走战略物资账本，其余材料走背包物品。 */
  _isLedgerCostEntry(...args) { return this.productionStash._isLedgerCostEntry(...args); }

  /** 栅栏修复成本：配置优先（S02ArmyRescueFlow.fence.repairCosts），缺省兜底含铜钱+木材。 */
  _fenceRepairCosts(...args) { return this.fenceFortification._fenceRepairCosts(...args); }

  /** 修复成本短标签（交互提示与缺料提示共用）：木×2·铜钱×10。 */
  _fenceRepairCostLabel(...args) { return this.fenceFortification._fenceRepairCostLabel(...args); }

  /** 战后才可修复栅栏：夜袭/战斗进行中不提供修理交互，避免边打边无限补墙。 */
  _canRepairFence(...args) { return this.fenceFortification._canRepairFence(...args); }

  _chargeMaterials(...args) { return this.productionStash._chargeMaterials(...args); }

  /** 栅栏调整确认：校验草稿顶点 → 重建段实体与碰撞 → storyState → 检查点。 */
  _applyFenceAdjustment(...args) { return this.fenceFortification._applyFenceAdjustment(...args); }

  /** 调整模式世界左键：顶点拾取/选中移动/边上加点/门位切换。 */
  _handleFenceAdjustClick(...args) { return this.fenceFortification._handleFenceAdjustClick(...args); }

  /** 调整模式世界右键：删除选中顶点（自由多边形剪枝）。 */
  _handleFenceAdjustRightClick(...args) { return this.fenceFortification._handleFenceAdjustRightClick(...args); }

  /** 栅栏段/营门实体与动态碰撞（外观连续：段按边方向旋转绘制，端点落在折线上）。 */
  _spawnFenceEntities(...args) { return this.fenceFortification._spawnFenceEntities(...args); }

  _fenceEntityCount(...args) { return this.fenceFortification._fenceEntityCount(...args); }

  _spawnFenceSegmentEntity(...args) { return this.fenceFortification._spawnFenceSegmentEntity(...args); }

  /** 解析当前可用地形实例（优先当前场景块，否则首个已加载地形——碰撞解算对全部已加载地形生效）。 */
  _resolveFenceTerrain(...args) { return this.fenceFortification._resolveFenceTerrain(...args); }

  /** 注册/摘除单段栅栏或营门的动态碰撞（世界坐标 → 目标地形局部坐标；返回是否成功）。 */
  _applyFenceCollider(...args) { return this.fenceFortification._applyFenceCollider(...args); }

  /** 整环碰撞补注册（首次注册失败 / 流式切块重建 / 地形实例替换后恢复）。 */
  _registerAllFenceColliders(...args) { return this.fenceFortification._registerAllFenceColliders(...args); }

  /** 每帧轻量校验：栅栏碰撞体是否仍挂在当前地形（地形重建/失效则整环补注册）。 */
  _syncFenceColliders(...args) { return this.fenceFortification._syncFenceColliders(...args); }

  /** 清空栅栏段/角柱实体并注销动态碰撞（重建/拆环前置）。 */
  _clearFenceEntities(...args) { return this.fenceFortification._clearFenceEntities(...args); }

  /** 读档/进场对账：栅栏环与营地建筑实体缺失则重建（幂等，S02 帧钩子首帧调用）。 */
  reconcileCampBuild(...args) { return this.campLifecycle.reconcileCampBuild(...args); }

  /** 注册/恢复营地箭塔射击运行态（派驻弓箭手与读档对账共用）。 */
  _registerTowerRuntime(...args) { return this.interactTower._registerTowerRuntime(...args); }
  autoGarrisonTowers(...args) { return this.interactTower.autoGarrisonTowers(...args); }

  // ─── 帧驱动：输入处理 + 对账 ─────────────────────────────────────────────

  /**
   * 帧更新（S02 协调器 update 委托）：首帧营建对账 + 工事/生产/后勤推进。
   * 建造模式世界输入在 handleWorldInput（AFTER_SCENE 帧钩子驱动，输入清帧前）。
   */
  update(...args) { return this.campLifecycle.update(...args); }
  _restorePlayerTowerRange(...args) { return this.interactTower._restorePlayerTowerRange(...args); }

  /**
   * 建造模式世界输入（左键确认/钉住营心，右键取消/删点）。
   * 必须由 AFTER_SCENE 帧钩子驱动（小地图刷新后、inputFlow.flush 清帧前）——
   * 旧调用点在 updateAfterBase（super.update 之后），mouse.clicked 已被清帧，
   * 世界点击永远不可见（表现为虚线框在但左键/右键无响应）。
   */
  handleWorldInput(...args) { return this.sitePlacement.handleWorldInput(...args); }

  // ─── 世界叠加渲染：建造模式 ghost ────────────────────────────────────────

  /**
   * 世界叠加渲染（SceneRenderPipeline screenLayers 注册）：选址 ghost（锚点圈/建筑底座）、
   * 栅栏成圈预览（虚线环+段刻度+门位标记）、调整模式（顶点/选中/门位高亮）。
   */
  renderWorldOverlay(...args) { return this.sitePlacement.renderWorldOverlay(...args); }

  /**
   * 选址预览的栅栏环规划：按计划样式段长离散化 + 计划最终门位（与成圈消费同一 vertices/gates）。
   */
  _campSiteRingPlan(...args) { return this.sitePlacement._campSiteRingPlan(...args); }

  /**
   * 扎营选址 ghost（2026-12-24 蓝图营型 + 地形贴合）：
   * 地面虚线外框（当前营型/尺寸最终环，绿=合法/红=非法）为主，叠加半透明填充、
   * 弱化栅栏段刻度与蓝色门位；地形贴合时叠加原模板淡色虚影对比；保留水源指示与降档/门数标注。
   */
  _drawCampSiteGhost(...args) { return this.sitePlacement._drawCampSiteGhost(...args); }

  _drawCampRadius(...args) { return this.interactTower._drawCampRadius(...args); }

  _drawGhostBuilding(...args) { return this.sitePlacement._drawGhostBuilding(...args); }

  _drawRingDraft(...args) { return this.sitePlacement._drawRingDraft(...args); }

  // ─── M3：防御工事（敌人攻栅结算 / 营门开关 / 箭塔乘降派驻 / 栅栏修理） ────

  /**
   * 摧毁工事推进（update 每帧扫描）：栅栏段/营门毁 → 碰撞摘除（防线缺口）+ 缺口记账；
   * 营地建筑毁 → 箭塔停射/弹员、玩家下塔、结构耐久镜像归零、实体退场。变更即检查点。
   */
  _processDestroyedDefenses(...args) { return this.fenceFortification._processDestroyedDefenses(...args); }

  /** 营地建筑摧毁：箭塔停射、乘员弹离（玩家下塔还原射程）、结构镜像归零、实体退场。 */
  _destroyCampBuilding(...args) { return this.campLifecycle._destroyCampBuilding(...args); }

  /**
   * E 键交互入口（SceneInputFlow 'scene-camp-interact' 注册；空间触发绑定未消费时兜底）。
   * 动态生成的工事不进触发器绑定表，交互由本流就近寻址（56px）。
   */
  handleInteract(...args) { return this.interactTower.handleInteract(...args); }

  /** 最近可交互工事（56px 内）：营门开关 / 箭塔乘降派驻 / 栅栏修理与缺口修补。 */
  _findCampInteractTarget(...args) { return this.interactTower._findCampInteractTarget(...args); }

  _executeCampInteract(...args) { return this.interactTower._executeCampInteract(...args); }

  /** 开门态集合（storyState.fence.gateOpen 的 Set 投影）。 */
  _gateOpenSet(...args) { return this.fenceFortification._gateOpenSet(...args); }

  /**
   * 营门开/关：开门=关闭碰撞 + 切换开门贴图（材质 gateImageId ↔ gateOpenImageId），关门还原关门贴图；
   * 无独立开门贴图（缺省/与关门图相同）时保留旋门+半透明表意兜底。
   */
  _setGateOpen(...args) { return this.fenceFortification._setGateOpen(...args); }

  /** 选中营门右键菜单入口：把指定门实体设为目标开/关态（幂等；提示与检查点同 E 键交互）。 */
  setCampGateOpen(...args) { return this.fenceFortification.setCampGateOpen(...args); }

  _findFenceEntryByEntity(...args) { return this.fenceFortification._findFenceEntryByEntity(...args); }

  /** 指定营门实体当前是否处于开门态（世界右键菜单/选中状态同步用）。 */
  isCampGateOpen(...args) { return this.fenceFortification.isCampGateOpen(...args); }

  /** 栅栏绕行输入缓存（colliders/gates/vertices/signature）：仅栅栏或营门状态变化时重建。 */
  _getFenceNavigationCache(...args) { return this.fenceFortification._getFenceNavigationCache(...args); }

  /**
   * 栅栏绕行路线（小兵跟随/回营/出营用）：单位与目标分处栅栏环内外、直线被已启用栅栏/关门
   * 碰撞体阻断时，按开放营门返回绕行路点列表（环外绕行 → 门外/门内站位 → 穿门洞）；
   * 同侧或直线可通返回 null。传入 state 且栅栏状态签名未变时返回 { reuse:true }，
   * 调用方继续消费已缓存路点，避免每帧重算整条绕行路线（性能关键）。
   */
  resolveFenceNavigationRoute(...args) { return this.fenceFortification.resolveFenceNavigationRoute(...args); }

  _applyGateOpenChange(...args) { return this.fenceFortification._applyGateOpenChange(...args); }

  _toggleGate(...args) { return this.fenceFortification._toggleGate(...args); }

  /** 玩家上塔：operator 席位载具化 + 塔顶射程加成（×1.5，下塔还原）。 */
  _mountTower(...args) { return this.interactTower._mountTower(...args); }

  _dismountTower(...args) { return this.interactTower._dismountTower(...args); }

  /** 派驻弓箭手：最近远程军团兵登上 archer-1 席（塔毁弹员=兵折）+ 注册自动射击运行态。 */
  _garrisonTower(...args) { return this.interactTower._garrisonTower(...args); }

  /** 缺口几何（当前顶点重新离散化寻址；顶点未调整时与摧毁前一致，调整即修复全部缺口）。 */
  _fenceBreachGeometries(...args) { return this.fenceFortification._fenceBreachGeometries(...args); }

  _repairSegment(...args) { return this.fenceFortification._repairSegment(...args); }

  _repairBreach(...args) { return this.fenceFortification._repairBreach(...args); }

  /** 交互提示（世界叠加层）：标签贴在工事头顶。 */
  _drawInteractPrompt(...args) { return this.interactTower._drawInteractPrompt(...args); }

  // ─── M4：岗位系统 + 工位自动生产（民夫自动上岗） ─────────────────────────

  /**
   * 营地工位注册表：全部 completed 结构的 stations（含剧情播种的铁匠铺/工坊/制皮架
   * 与营地建造的弓箭坊）。工位站位来源：营地建筑实体 → stationViews 放置物 → 营地中心。
   */
  _campStations(...args) { return this.productionStash._campStations(...args); }

  /** 工位放置物站位（stationViews：siteId → placementId）。 */
  _stationViewPosition(...args) { return this.productionStash._stationViewPosition(...args); }

  /** 空闲民夫池：placementId 前缀 S02-npc-worker 且未被派岗/不在走路中（存活校验兜底）。 */
  _freeWorkers(...args) { return this.productionStash._freeWorkers(...args); }

  _takeWorker(...args) { return this.productionStash._takeWorker(...args); }

  /** 撤岗：民夫走回出生锚点（读档/建筑摧毁/工单取消）。 */
  _releaseWorker(...args) { return this.productionStash._releaseWorker(...args); }

  /**
   * 民夫走向目标（M7 碰撞寻路）：射线 + 边缘绕行（terrain 碰撞多边形含栅栏段动态碰撞为
   * 阻挡）——走可达路径自然过营门/城门门洞；被隔断且无门洞时**原地等待**（仅当
   * 阻挡形状集合变化时重寻路，门开/缺口出现即恢复），不穿墙；开阔地（无阻挡）直线短路直达。
   */
  _walkWorkerTo(...args) { return this.productionStash._walkWorkerTo(...args); }

  /** 当前阻挡集合签名（形状对象身份有序指纹）：营门开关/缺口/栅栏重建/建筑摧毁/
   * 流式切 chunk 都会改变碰撞形状集合，签名随之变化；寻路缓存随之失效。 */
  _walkNavSignature(...args) { return this.productionStash._walkNavSignature(...args); }

  /**
   * 队伍寻路（射线 + 边缘绕行 + 格子缓存，替代 A*）：
   * 10 人一队为最小区块，同目标格的后续民夫经格子缓存复用同一走向；阻挡=terrain 碰撞
   * 多边形（含 placement 动态碰撞与栅栏段），阻挡集合变化即缓存失效。
   */
  _findWalkPath(...args) { return this.productionStash._findWalkPath(...args); }

  /** 走路推进（update 每帧）：航点逐段行走；等待态仅在阻挡环境变化时重寻路。 */
  _updateWorkerWalks(...args) { return this.productionStash._updateWorkerWalks(...args); }

  /** 民夫就位：先派岗（工位占用即生效），再走路到工位旁站位（到达即停在岗）。 */
  _stationWorkerAt(...args) { return this.productionStash._stationWorkerAt(...args); }

  /**
   * 营地工位自动生产推进（update 每帧）：
   * ① 就绪工单收集——craft.production.<recipeId> 事务入库 + commitOutput（玩家/NPC 工单同链）；
   * ② 空岗派工——空闲民夫 + 材料工钱可支付的配方自动开工（characterId=民夫 id，
   *    熟练度按基线 0；玩家在岗优先：pending 存在即跳过，不抢占）。
   */
  _updateCampProduction(...args) { return this.productionStash._updateCampProduction(...args); }

  /**
   * 就绪工单收集（M4）：productionSystem 工期走 assembler 帧钩子推进，ready 后由场景侧
   * 提交 craft.production.<recipeId> 事务入库（玩家背包），成功后 commitOutput 结算；
   * 失败保持 ready 由下一帧重试（S01S02SceneFlow._collectProduction 同款语义）。
   */
  // ─── M7：战争避难（开战全员回火堆边，战息自动复产） ──────────────────────

  /** 战争态口径：S02 围剿突袭激活（battle.raid.active）；其余场景恒 false。 */
  _isWarTime(...args) { return this.productionStash._isWarTime(...args); }

  /** 全部民夫实体（含被派岗/走路中的）。 */
  _allWorkers(...args) { return this.productionStash._allWorkers(...args); }

  /** 避难散点：火堆周围环布（campfire placement 优先，营地中心兜底）。 */
  _shelterPositions(...args) { return this.productionStash._shelterPositions(...args); }

  /**
   * 战争态沿检测（update 每帧）：开战→清派岗/中断矿线，民夫全员走火堆边散点躲避
   * （在产工单不取消——材料照托、工期照推，民夫离岗即「不再工作」）；战息→清脚夫
   * 指派，自动派工/矿线天然重启复产。
   */
  _processWarState(...args) { return this.productionStash._processWarState(...args); }

  // ─── M7：营地仓库（产物直入仓库 + 粮仓 UI 切换为仓库存取） ────────────────

  _campStashId(...args) { return this.productionStash._campStashId(...args); }

  /**
   * 营地仓库（M7 + 2026-12-07 用户裁定）：持久物品容器——存入物资**暂定无限制**
   * （任何物品皆可堆、容量 999 槽 practically unlimited；可玩度优先，不做容量/种类
   * 管理复杂度）；campId 落定后惰性注册。
   */
  _ensureCampStash(...args) { return this.productionStash._ensureCampStash(...args); }

  _countStashItem(...args) { return this.productionStash._countStashItem(...args); }

  /**
   * 就绪工单收集（M7 改造）：产物直入营地仓库（batchAdd 容器），全部入仓后
   * commitOutput({ok:true}) 结算（材料已在 start 托管扣除，不再走
   * craft.production.* 背包事务）；仓满保持 ready 重试并提示扩建（仓库容量固定
   * 12 槽，堆叠共享空间）。S01 玩家手工制造链（背包入包）不受影响。
   */
  _collectCampReadyProduction(...args) { return this.productionStash._collectCampReadyProduction(...args); }

  // ─── M5：后勤容量（粮仓扩容/营房驻军） + 脚夫运输 + 粮仓存取 ─────────────

  _placementAlive(...args) { return this.productionStash._placementAlive(...args); }

  _placementPositionById(...args) { return this.productionStash._placementPositionById(...args); }

  /**
   * 后勤容量对账（营建变更即调）：粮仓数×500 入 camp.capacity（registerCamp 幂等合并，
   * 存量保留）；营房数×100 + 帅帐 100 入 garrisonCapacity（驻军容量数据事实源，
   * 征召/日结消费方后续接线；统兵上限唯一口径仍在 CompanionSquadSystem 不动）。
   */
  _syncCampCapacity(...args) { return this.productionStash._syncCampCapacity(...args); }

  /**
   * 后勤容量对账（支持任意 campId + 显式 level 覆盖；蓝图声明基础粮草/驻军上限）。
   * 粮仓/营房仍按存活数量叠加（模板固定营房 + 手动营建建筑都计入）。
   */
  _syncCampCapacityFor(...args) { return this.productionStash._syncCampCapacityFor(...args); }

  /**
   * 脚夫运输循环（M5 决策 6 + M6 走路清偿）：矿点→营地往返，民夫直线行走到矿点
   * （M6 位置积分演出）→ 停留采矿 → 走回营地 → grant 入账走 addCampStock（幂等
   * operationId，容量满则本轮白跑提示扩建粮仓）；脚夫与工位民夫共用民夫池。
   */
  _updateCampLogistics(...args) { return this.productionStash._updateCampLogistics(...args); }

  /** 勘探经济 M3：懒装配民夫外勤采矿子模块（首次装配时自动从 storyState 恢复配额与在途负重）。 */
  _ensureCampVeinPorterFlow() {
    if (!this._campVeinPorterFlow) {
      this._campVeinPorterFlow = new CampVeinPorterFlow(this);
    }
    return this._campVeinPorterFlow;
  }

  /** 勘探经济 M3：民夫外勤采矿帧推进。 */
  _updateCampVeinPorters(deltaTime = 0) {
    this._ensureCampVeinPorterFlow()?.update?.(deltaTime);
  }

  /** 勘探经济 M1：旧档/当前档 S02 假矿摆件幂等墓碑清理（不抛 placementNotFound）。 */
  _retireLegacyMineProp() {
    const placements = this.scene?.context?.services?.placements || this.scene?.placements || null;
    if (!placements) return { ok: false, code: 'placementsUnavailable' };
    if (this._legacyMineRetiredDone
      && placements.pendingPlacementStates?.get?.(LEGACY_S02_MINE_PLACEMENT_ID)?.removed === true) {
      return { ok: true, alreadyRetired: true };
    }
    const result = retireLegacyS02MineProp(placements);
    if (result?.ok) this._legacyMineRetiredDone = true;
    return result;
  }

  /** 勘探经济 M3：外勤采掘快照（供面板只读渲染，0.5s 节流缓存）。 */
  getCampVeinWorkSnapshot(campId = null) {
    return this._ensureCampVeinPorterFlow().getSnapshot(campId);
  }

  /** 勘探经济 M3：调整外勤采掘人数（命令 camp.veinPorter.adjust 入口）。 */
  adjustCampVeinPorter(params = {}) {
    return this._ensureCampVeinPorterFlow().adjust(params || {});
  }

  /** 勘探经济 M3：存档捕获前写入 storyState.campPorterInTransit（不丢在途负重）。 */
  _captureCampPorters() {
    return this._ensureCampVeinPorterFlow().captureInTransit();
  }

  /** 勘探经济 M3：读档恢复后重建外勤民夫在途负重与离线结算。 */
  _restoreCampPorters() {
    return this._ensureCampVeinPorterFlow().restoreFromBlackboard({ force: true });
  }

  /** 勘探经济 M2：落营初勘回调（由场景 ResourceSurveyFlow 接管，未装配时 no-op）。 */
  _onCampInitialProspectCompleted(campId = null, worldPos = null) {
    const surveyFlow = this.scene?.resourceSurveyFlow || this.scene?.context?.services?.resourceSurvey || null;
    if (!surveyFlow?.commitCampInitialProspect) return null;
    return surveyFlow.commitCampInitialProspect(campId || this.campId, { worldPos: worldPos || this.getCampCenter() });
  }

  /**
   * 粮仓存取 UI（M7 切换为营地仓库）：左=玩家背包、右=营地仓库物品容器
   * （粮食/木材/铁矿/铁锭/成品皆可堆，12 槽进存档链）；转移走 item.transfer
   * 权威链（S01 储物箱同款）。军营存粮数字账存取保留军团面板粮草条既有入口。
   */
  _buildCampStashSnapshot(...args) { return this.productionStash._buildCampStashSnapshot(...args); }

  openCampStorage(...args) { return this.productionStash.openCampStorage(...args); }

  _handleCampStashCommand(...args) { return this.productionStash._handleCampStashCommand(...args); }
}

export default CampFoundationFlow;
