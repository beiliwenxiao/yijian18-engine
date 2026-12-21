/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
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
  MIN_VERTEX_SPACING
} from './CampFenceRing.js';
import { SquadNavigationCache, CollisionShapeProbe } from '../../../src/systems/SquadNavigationCache.js';
import { WaterSourceResolver } from '../../../src/core/scene/WaterSourceResolver.js';
import { InventoryComponent } from '../../../src/ecs/components/InventoryComponent.js';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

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
    resolveCampCenterFallback = null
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
    /** 营心回退提供器（宿主注入）：position 运行态丢失（读档）时兜底——程序化栅栏/对账用。 */
    this._resolveCampCenterFallback = typeof resolveCampCenterFallback === 'function' ? resolveCampCenterFallback : null;
    this.buildables = Array.isArray(buildables)
      ? buildables.filter(entry => entry?.key && entry?.definitionId)
      : [];
    this.fenceConfig = fence && typeof fence === 'object' ? fence : null;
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
    const result = ledger.registerCamp({
      campId,
      level,
      stock: null,
      // V3：营归玩家（ownerArmyId 优先，不靠 faction 判定）——归属军团 = companionRule.armyId
      ownerArmyId: this._getPlayerArmyId?.() || null,
      ownerFactionId: 'player',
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
    // M4：制皮架子工位随扎营播种（结构仅数据；视觉为 S02-camp-tanning-rack placement，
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
    const shape = CampFoundationFlow.CAMP_SITE_SHAPES.includes(site?.shape) ? site.shape : 'circle';
    const radius = Math.max(140, Math.min(this.campRadius, Number(site?.radius) || 660));
    const styleKey = this.fenceConfig?.styles?.wood ? 'wood' : Object.keys(this.fenceConfig?.styles || {})[0];
    if (!styleKey) return { ok: false, code: 'fenceStyleUnavailable' };
    const vertices = buildRingVertices({ shape, center, radius });
    const fenceState = {
      style: styleKey,
      vertices: vertices.map(entry => [entry[0], entry[1]]),
      gates: [this._defaultGateEdge(vertices)]
    };
    this._clearFenceEntities();
    this._spawnFenceEntities(fenceState);
    this._setCampState({ fence: cloneData(fenceState) });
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
    return { ok: true, center, shape, radius };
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
    this.registerFieldCamp(this.position, { level: 2 });
    scene._showScreenTip?.('军营营帐立起：庇护所升格为帅帐，营地粮草容量随之提升。', {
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

  /** 营地中心（世界坐标）：粮账登记位置优先 → 宿主回退（读档）→ 玩家脚下兜底。 */
  getCampCenter() {
    if (this.position) return this.position;
    const fallback = this._resolveCampCenterFallback?.();
    if (fallback && Number.isFinite(fallback.x) && Number.isFinite(fallback.y)) return { ...fallback };
    const transform = this.scene.playerEntity?.getComponent?.('transform');
    return transform?.position ? { x: transform.position.x, y: transform.position.y } : { x: 0, y: 0 };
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
      fence
    };
  }

  _fenceSnapshot(campState) {
    const config = this.fenceConfig;
    if (!config) return null;
    const built = campState.fence?.built === true;
    const adjusting = this.buildMode?.kind === 'fence-adjust';
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    const styles = Object.entries(config.styles || {}).map(([key, style]) => {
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
    if (!this.fenceConfig?.styles?.[styleKey]) return { ok: false, code: 'styleUnknown' };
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

  /** 扎营选址外形选项（与面板 chips 同序）。 */
  static CAMP_SITE_SHAPES = ['circle', 'square', 'hexagon', 'octagon'];

  /**
   * 进入营地选址模式：外形三选（圆/方/正六/正八）+ 尺寸档位 → 虚线半透明 ghost
   * 随指针移动 → 左键钉住 → 面板「确认扎营」→ 宿主转局部走 campArmy。
   * 扎营前置（s02RevoltConfirmed 门控）由宿主把守，这里只挡重复模式与已立营地。
   */
  startCampSiteSelection({ source = 'command' } = {}) {
    if (this.buildMode) return { ok: false, code: 'buildModeBusy' };
    if (this.isCampReady() === true) return { ok: true, status: 'blocked', code: 'campAlreadyLaid' };
    this.buildMode = { kind: 'camp-site', shape: 'circle', radius: Math.min(660, this.campRadius), pinned: null, source };
    return { ok: true };
  }

  /** 调整选址草稿（面板外形/尺寸 chips 回调；仅选址模式生效）。 */
  setCampSiteDraft({ shape, radius } = {}) {
    if (this.buildMode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    if (CampFoundationFlow.CAMP_SITE_SHAPES.includes(shape)) this.buildMode.shape = shape;
    if (Number.isFinite(Number(radius))) {
      this.buildMode.radius = Math.max(140, Math.min(this.campRadius, Number(radius)));
    }
    this.buildMode._validity = null;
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
    return buildRingVertices({
      shape: this.buildMode.shape,
      center,
      radius: this.buildMode.radius
    });
  }

  /**
   * 选址合法性（结果按营心缓存）：①营缘近水源——外形顶点/边中点到最近水源
   * （semanticRole water shape，世界系）≤ waterNearRadius；②覆盖区采样（顶点/边中点）
   * 不落入阻挡碰撞多边形。reason 直接用于面板状态行与 tip。
   */
  _validateCampSite(center) {
    const mode = this.buildMode;
    const cached = mode?._validity;
    if (cached && cached.centerX === center.x && cached.centerY === center.y) return cached;
    let validity;
    const sources = WaterSourceResolver.fromScene(this.scene);
    if (sources.length === 0) {
      validity = { ok: false, reason: '场景内没有可用水源', waterPoint: null };
    } else {
      const vertices = this._campSiteVertices(center);
      const samples = [];
      for (let index = 0; index < vertices.length; index += 1) {
        const [ax, ay] = vertices[index];
        const [bx, by] = vertices[(index + 1) % vertices.length];
        samples.push([ax, ay], [(ax + bx) / 2, (ay + by) / 2]);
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
      if (nearestDistance > this.waterNearRadius) {
        validity = {
          ok: false,
          reason: `离水源太远：营缘需在水源 ${this.waterNearRadius}px 内（当前 ${Math.round(nearestDistance)}px）`,
          waterPoint: nearestWater?.point || null,
          waterDistance: nearestDistance
        };
      } else {
        const shapes = this.scene._terrainBinding?.getCollisionShapes?.() || [];
        const blockedShape = shapes.find(shape => samples.some(([sx, sy]) => this._pointInPolygon(sx, sy, shape?.points || [])));
        validity = blockedShape
          ? { ok: false, reason: '营地压住了障碍物，换个位置', waterPoint: nearestWater?.point || null, waterDistance: nearestDistance }
          : { ok: true, reason: null, waterPoint: nearestWater?.point || null, waterDistance: nearestDistance };
      }
    }
    if (mode) mode._validity = { ...validity, centerX: center.x, centerY: center.y };
    return validity;
  }

  /**
   * 确认扎营选址（面板「确认扎营」回调）：营心取钉住点（未钉住随指针）；
   * 校验通过返回落点（世界坐标）与外形/半径——宿主转局部坐标走 campArmy，
   * 营寨内容平移与程序化栅栏由 M3 按 campState.site 消费。
   */
  confirmCampSite() {
    const mode = this.buildMode;
    if (mode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    const center = this.getCampSiteCenter();
    if (!center) return { ok: true, status: 'blocked', code: 'pointerUnavailable' };
    const validity = this._validateCampSite(center);
    if (validity.ok !== true) {
      this.scene._showScreenTip?.(validity.reason, { title: '营址不当' });
      return { ok: true, status: 'blocked', code: 'invalidSite', reason: validity.reason };
    }
    this.buildMode = null;
    this._campSiteChoice = { world: { ...center }, shape: mode.shape, radius: mode.radius, source: mode.source };
    return { ok: true, world: { ...center }, shape: mode.shape, radius: mode.radius, source: mode.source };
  }

  /** 取消选址模式（面板「取消」/世界右键/关闭面板）。 */
  cancelCampSite() {
    if (this.buildMode?.kind !== 'camp-site') return { ok: false, code: 'notSelecting' };
    this.buildMode = null;
    return { ok: true };
  }

  /** 选址面板快照（CampSitePanel 数据源；未在选址模式返回 null）。 */
  getCampSiteSnapshot() {
    const mode = this.buildMode;
    if (mode?.kind !== 'camp-site') return null;
    const center = this.getCampSiteCenter();
    const validity = center
      ? this._validateCampSite(center)
      : { ok: false, reason: '将鼠标移入场景以预览营址', waterPoint: null };
    return {
      shape: mode.shape,
      radius: mode.radius,
      pinned: mode.pinned != null,
      valid: validity.ok === true,
      reason: validity.reason,
      waterDistance: validity.waterDistance,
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

  /** 成圈默认门位边：取边中点最靠南（y 最大）的一条——朝向既有营门/入口方向。 */
  _defaultGateEdge(vertices) {
    if (!Array.isArray(vertices) || vertices.length < 2) return 0;
    let best = 0;
    let bestY = -Infinity;
    for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
      const [ax, ay] = vertices[edgeIndex];
      const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
      const midY = (ay + by) / 2;
      if (midY > bestY) {
        bestY = midY;
        best = edgeIndex;
      }
    }
    return best;
  }

  /** 成圈确认（栅栏环一次成圈，不走 ConstructionSystem——材料直接扣，段即时立起）。 */
  _buildFenceRing(styleKey, shape, radius) {
    const scene = this.scene;
    const style = this.fenceConfig?.styles?.[styleKey];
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
      style: styleKey,
      vertices: vertices.map(entry => [entry[0], entry[1]]),
      gates
    };
    this._clearFenceEntities();
    this._spawnFenceEntities(fenceState);
    this._setCampState({
      fence: cloneData(fenceState),
      lastCheckpointId: 'checkpoint.camp.fenceBuilt'
    });
    scene._showScreenTip?.(
      `${style.name}成圈：${this._fenceEntityCount()} 段栅栏与营门已经立起（圈上留有营门）。`,
      { title: '栅栏成圈' }
    );
    void this._requestCheckpoint('checkpoint.camp.fenceBuilt').catch(error => {
      console.warn('[CampFoundationFlow] 栅栏成圈检查点失败', error);
    });
    return { ok: true };
  }

  _chargeMaterials(costs, purpose) {
    const scene = this.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const transactions = scene.inventoryTransactions;
    if (!inventory || !transactions) return { ok: false, code: 'inventoryUnavailable' };
    const operationId = `camp:fence:${purpose}:${++this._fenceOpSequence}`;
    return transactions.commit({
      type: 'batchRemove',
      inventory,
      entries: (Array.isArray(costs) ? costs : []).map(entry => ({
        itemId: entry.itemId,
        quantity: entry.quantity
      })),
      allowPartial: false,
      operationId
    });
  }

  /** 栅栏调整确认：校验草稿顶点 → 重建段实体与碰撞 → storyState → 检查点。 */
  _applyFenceAdjustment() {
    const scene = this.scene;
    const mode = this.buildMode;
    if (mode?.kind !== 'fence-adjust') return { ok: false, code: 'notAdjusting' };
    const fenceState = {
      style: mode.styleKey,
      vertices: mode.vertices.map(entry => [entry[0], entry[1]]),
      gates: [...(mode.gateEdges || [])]
    };
    this._clearFenceEntities();
    this._spawnFenceEntities(fenceState);
    this._setCampState({
      fence: cloneData(fenceState),
      lastCheckpointId: 'checkpoint.camp.fenceAdjusted'
    });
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
    const style = this.fenceConfig?.styles?.[fenceState?.style];
    if (!style) return;
    const plan = planRingSegments({
      vertices: fenceState.vertices || [],
      segmentLength: style.segmentLength,
      gateEdges: fenceState.gates || []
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
      const entity = this._spawnFenceSegmentEntity(segId, gate, style, 'gate');
      if (entity && openSet.has(segId)) this._setGateOpen(entity, segId, true);
    }
    // 角柱件暂不生成（无专属小图，段端点搭接已视觉连续）；plan.vertexPosts 保留供后续补图使用
    void sceneId;
  }

  _fenceEntityCount() {
    return this._fenceEntities.length;
  }

  _spawnFenceSegmentEntity(id, segment, style, pieceKind) {
    const scene = this.scene;
    const entity = scene.entityFactory?.createBuilding?.({
      id,
      name: pieceKind === 'gate' ? '营门' : style.name,
      buildingType: pieceKind === 'gate' ? 'gate' : 'wall',
      position: { x: segment.x, y: segment.y },
      maxHp: style.maxHp,
      team: 'friendly',
      colliderRadius: 0,
      imageId: pieceKind === 'gate' ? (this.fenceConfig?.gateImageId || style.imageId) : style.imageId,
      // 2.5D 栅栏视觉衔接：栅栏图非透明内容只占约 0.89 宽，按段长×1.15 绘制让相邻段
      // 边缘轻叠、环上不露缝（碰撞多边形仍按段长，不受视觉展宽影响）。
      width: Math.max(24, Math.round(segment.length * (pieceKind === 'gate' ? 1 : 1.15))),
      height: pieceKind === 'gate' ? Math.max(48, Math.round(style.height * 1.1)) : style.height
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
    if (pieceKind === 'gate') entity.campGate = true;
    scene.entityStore?.add?.(entity);
    // 阻挡：terrain 动态碰撞多边形（与 placement 碰撞同通道；jumpBlock 拦跳跃翻越）
    const points = segmentColliderPolygon(segment, style.thickness || 10);
    try {
      scene._terrainBinding?.setDynamicCollider?.({
        id,
        sceneId: scene.currentSceneId,
        mode: 'block',
        jumpBlock: true,
        shape: { id, type: 'shape', shapeType: 'polygon', jumpBlock: true, points }
      });
    } catch (error) {
      console.warn('[CampFoundationFlow] 栅栏碰撞注册失败', id, error);
    }
    this._fenceEntities.push({ entity, colliderId: id, segId: id });
    return entity;
  }

  /** 清空栅栏段/角柱实体并注销动态碰撞（重建/拆环前置）。 */
  _clearFenceEntities() {
    const scene = this.scene;
    for (const { entity, colliderId } of this._fenceEntities) {
      if (colliderId) {
        try {
          scene._terrainBinding?.setDynamicCollider?.({
            sceneId: scene.currentSceneId, id: colliderId, enabled: false
          });
        } catch (error) { /* best-effort collider removal */ }
      }
      if (entity) {
        scene.entityStore?.remove?.(entity);
        try { entity?.destroy?.(); } catch (error) { /* best-effort lifecycle cleanup */ }
      }
    }
    this._fenceEntities = [];
  }

  /** 读档/进场对账：栅栏环与营地建筑实体缺失则重建（幂等，S02 帧钩子首帧调用）。 */
  reconcileCampBuild() {
    if (this._campBuildReconciled) return;
    const scene = this.scene;
    if (scene.currentSceneId !== 'S02') return;
    this._campBuildReconciled = true;
    const fence = this._campState()?.fence;
    if (fence?.built === true) {
      this._spawnFenceEntities(fence, { breaches: fence.breaches, gateOpen: fence.gateOpen });
    } else if (this.isCampReady() === true) {
      // 旧档兜底（2026-12-11 M3）：固定营栅 placement 已废弃——旧档营已立但 fence
      // 状态缺失时按选址/锚位程序化补圈（幂等，walls 事实随圈提交）
      this._buildCampSiteFence();
    }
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
      const plan = planRingSegments({
        vertices, segmentLength: this.fenceConfig?.styles?.[mode.styleKey]?.segmentLength || 96,
        gateEdges: [this._defaultGateEdge(vertices)]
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
      const plan = planRingSegments({
        vertices: mode.vertices,
        segmentLength: this.fenceConfig?.styles?.[mode.styleKey]?.segmentLength || 96,
        gateEdges: mode.gateEdges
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
   * 扎营选址 ghost：虚线外形轮廓 + 半透明填充（绿=合法/红=非法，2026-12-11 需求），
   * 中心十字与钉住标记、最近水源指示虚线与水点标记、半径读数。
   */
  _drawCampSiteGhost(ctx, camera, center, mode, validity) {
    const valid = validity?.ok === true;
    const outline = valid ? 'rgba(143, 214, 161, 0.95)' : 'rgba(232, 70, 58, 0.95)';
    const fill = valid ? 'rgba(143, 214, 161, 0.14)' : 'rgba(232, 70, 58, 0.12)';
    const toScreen = point => camera.worldToScreen(point.x, point.y);
    const vertices = this._campSiteVertices(center);
    ctx.save();
    // 半透明填充 + 虚线轮廓（世界多边形逐顶点投影）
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
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // 水源指示虚线（营心 → 最近水点）+ 水点标记
    const waterPoint = validity?.waterPoint;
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
    // 中心十字 + 钉住标记 + 半径读数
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
      const label = mode.pinned ? `已钉住 · 半径 ${mode.radius}` : `半径 ${mode.radius}`;
      ctx.fillText(label, centerScreen.x, centerScreen.y - mode.radius * 0.6 - 12);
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

  _drawRingDraft(ctx, camera, plan, { draft, vertices, selectedVertex, gateEdges }) {
    const toScreen = point => camera.worldToScreen(point.x, point.y);
    // 段刻度线（连续视觉预览）
    ctx.lineWidth = 4;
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
      ctx.strokeStyle = draft ? 'rgba(201, 162, 39, 0.75)' : 'rgba(240, 208, 128, 0.9)';
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
    for (const gate of plan.gates) {
      const screen = toScreen(gate);
      if (!screen) continue;
      ctx.strokeStyle = 'rgba(143, 199, 255, 0.95)';
      ctx.lineWidth = 5;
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
      ctx.fillStyle = 'rgba(240, 208, 128, 0.9)';
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 3.5, 0, Math.PI * 2);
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
        try {
          scene._terrainBinding?.setDynamicCollider?.({
            sceneId: scene.currentSceneId, id: entry.colliderId, enabled: false
          });
        } catch (error) { /* best-effort collider removal */ }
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
    // 栅栏修理（受损段）与缺口修补（摧毁段按记录几何寻址）
    for (const entry of this._fenceEntities) {
      const building = entry.entity?.getComponent?.('building');
      if (entry.entity?.campGate === true || building?.destroyed === true) continue;
      if (!(Number(building?.hp) < Number(building?.maxHp))) continue;
      const position = entry.entity.getComponent?.('transform')?.position;
      consider(entry.entity, position, 'repairSegment', 'E 修理(木×2)', { segId: entry.segId });
    }
    for (const breach of this._fenceBreachGeometries()) {
      consider(null, breach, 'repairBreach', 'E 修补缺口(木×6)', { breach });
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

  /** 营门开/关：开门=碰撞关闭+门扇旋开演出（无开门专属图，旋门表意）；关门还原。 */
  _setGateOpen(entity, segId, open) {
    const scene = this.scene;
    const transform = entity?.getComponent?.('transform');
    if (transform) {
      if (open === true) {
        if (!Number.isFinite(entity._campGateClosedRotation)) {
          entity._campGateClosedRotation = transform.rotation;
        }
        transform.setRotation(entity._campGateClosedRotation + Math.PI * 0.39);
        const sprite = entity.getComponent?.('sprite');
        if (sprite) sprite.alpha = 0.75;
      } else if (Number.isFinite(entity._campGateClosedRotation)) {
        transform.setRotation(entity._campGateClosedRotation);
        const sprite = entity.getComponent?.('sprite');
        if (sprite) sprite.alpha = 1;
      }
    }
    try {
      scene._terrainBinding?.setDynamicCollider?.({
        sceneId: scene.currentSceneId, id: segId, enabled: open !== true
      });
    } catch (error) { /* best-effort collider toggle */ }
  }

  _toggleGate({ segId, gate }) {
    const scene = this.scene;
    const fenceState = this._campState()?.fence;
    if (fenceState?.built !== true) return false;
    const openSet = this._gateOpenSet();
    const opening = !openSet.has(segId);
    if (opening) openSet.add(segId); else openSet.delete(segId);
    this._setGateOpen(gate?.entity, segId, opening);
    this._setCampState({ fence: { ...cloneData(fenceState), gateOpen: [...openSet] } });
    scene._showScreenTip?.(
      opening ? '营门开启：友军可通行（敌军亦可闯入门洞）。' : '营门关闭：门洞重新阻断。',
      { title: opening ? '开门' : '关门' }
    );
    void this._requestCheckpoint('checkpoint.camp.gateToggled').catch(() => {});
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
    const style = this.fenceConfig?.styles?.[fenceState.style];
    if (!style) return [];
    const breaches = Array.isArray(fenceState.breaches) ? fenceState.breaches : [];
    if (breaches.length === 0) return [];
    const plan = planRingSegments({
      vertices: fenceState.vertices || [],
      segmentLength: style.segmentLength,
      gateEdges: fenceState.gates || []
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
    const entry = this._fenceEntities.find(item => item.segId === segId);
    const building = entry?.entity?.getComponent?.('building');
    if (!entry || !building) return false;
    const costs = this.fenceConfig?.repairCosts?.damaged
      || [{ itemId: 'resource.wood', quantity: 2 }];
    const charge = this._chargeMaterials(costs, `repair:${segId}`);
    if (charge?.ok !== true) {
      scene._showScreenTip?.('材料不足，无法修理。', { title: '栅栏修理' });
      return true;
    }
    building.hp = building.maxHp;
    scene._showScreenTip?.('工事已修复如新。', { title: '栅栏修理' });
    void this._requestCheckpoint('checkpoint.camp.fenceRepaired').catch(() => {});
    return true;
  }

  _repairBreach(breach) {
    const scene = this.scene;
    const fenceState = this._campState()?.fence;
    const style = this.fenceConfig?.styles?.[fenceState?.style];
    if (!fenceState || !style) return false;
    const costs = this.fenceConfig?.repairCosts?.destroyed
      || [{ itemId: 'resource.wood', quantity: 6 }];
    const charge = this._chargeMaterials(costs, `rebuild:${breach.segId}`);
    if (charge?.ok !== true) {
      scene._showScreenTip?.('材料不足，无法修补缺口。', { title: '缺口修补' });
      return true;
    }
    const pieceKind = String(breach.segId).startsWith('camp-fence-gate-') ? 'gate' : 'wall';
    const entity = this._spawnFenceSegmentEntity(breach.segId, breach, style, pieceKind);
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
      if (!String(entity?.placementId || '').startsWith('S02-npc-worker')) continue;
      if (assigned.has(entity.id)) continue;
      if (this._workerWalks.has(entity.id)) continue;
      workers.push(entity);
    }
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
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    if (!ledger?.registerCamp || !this.campId) return;
    const logistics = this.logisticsConfig || {};
    const granaryBonus = Math.max(0, Math.floor(Number(logistics.granaryCapacityBonus) || 500));
    const perBarracks = Math.max(0, Math.floor(Number(logistics.garrisonPerBarracks) || 100));
    const campState = this._campState() || {};
    let granaryCount = this._placementAlive('S02-building-granary') ? 1 : 0;
    let barracksCount = 0;
    for (const info of Object.values(campState.buildings || {})) {
      if (info?.destroyed === true) continue;
      if (info?.key === 'granary') granaryCount += 1;
      if (info?.key === 'barracks') barracksCount += 1;
    }
    const level = ledger.getCamp?.(this.campId)?.level || 1;
    ledger.registerCamp({
      campId: this.campId,
      level,
      stock: null,
      ownerArmyId: this._getPlayerArmyId?.() || null,
      ownerFactionId: 'player',
      extraCapacity: granaryCount * granaryBonus,
      garrisonCapacity: barracksCount * perBarracks + (level >= 2 ? perBarracks : 0)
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
